# Live Classroom Realtime & Moderation Architecture

> Scope: `backend/routes/live.js` · `backend/services/classroomStateService.js` · `src/components/classroom/*`

## 1. Authoritative Capability & Moderation Model

Every classroom permission is enforced **server-side** before and during the session:

1. **Single Capability Function (`computeParticipantCapabilities`)**:
   - Computes `canPublishMic`, `canPublishCamera`, `canScreenShare`, and `canPublishData` from normalized `classroomState` (`controls.micPolicy`, `controls.cameraPolicy`, `controls.chatMode`, `circleQueue.activeReciterId`, `moderation.mutedStudentIds`, `moderation.removedStudentIds`, and `sessionEnded`).
   - Used identically in **both** token issuance (`POST /api/live/token` with 45–90 minute bounded TTL) and live SFU enforcement (`enforceRoomMediaPolicy` via `RoomServiceClient.updateParticipant`).
2. **SFU + Database Roster Union (`collectStudentIdsForPolicy`)**:
   - Combines `bookedSession.student`, `bookedSession.attendance`, `moderation.admittedStudentIds`, `moderation.mutedStudentIds`, **and** live SFU participants from `roomService.listParticipants(roomId)` (`student:<userId>`) so no connected student escapes policy updates.
3. **Unified 9-Route Moderation Gate (`evaluateClassroomModerationGate`)**:
   - Enforces `STUDENT_REMOVED_FROM_ROOM` (`403`) and `ROOM_LOCKED` (`403` for late un-admitted students, while allowing admitted students to reconnect seamlessly) across `/token`, `/rooms/:roomId/state` (`GET` & `PATCH`), `/rooms/:roomId/stream`, `/rooms/:roomId/game-answer`, `/rooms/:roomId/listener-bell`, `/rooms/:roomId/whiteboard-action`, `/rooms/:roomId/mushaf-pointer`, `/rooms/:roomId/hand-raise`, and `/rooms/:roomId/chat`.

---

## 2. In-Memory Coordination Constraint (Single-Instance Contract)

`backend/routes/live.js` maintains three process-local `Map` structures:

| Structure | Purpose | Current Scope |
|---|---|---|
| `roomSseSubscribers` | Connected SSE response streams per `roomId` for real-time state & observer updates | Single Node process |
| `roomWriteQueues` | Per-room FIFO promise mutex (`withRoomStateLock`) preventing lost updates on `classroomState` | Single Node process |
| `observerHeartbeats` | TTL map (`90s`) tracking active silent guardian observers (`observerPresent`) | Single Node process |

### Operational Rule

- **Single-Instance Deployment (Supported Default)**:
  When the backend runs as **1 Node.js instance** (e.g., single container / VM / Railway or Render service with `replicas = 1`), all SSE streams, observer heartbeats, and per-room FIFO write locks share the same memory space and are 100% consistent.
- **Horizontal Scale-Out Requirement (`replicas > 1` or multi-worker cluster)**:
  Running multiple backend replicas without shared coordination will cause:
  1. Intermittent `observerPresent` indicator if the guardian's heartbeat hits Replica A while the teacher's SSE stream is on Replica B.
  2. Concurrent `classroomState` read-modify-write races across replicas (`withRoomStateLock` only serializes writes inside a single process).
  3. Missed SSE broadcasts for participants connected to other replicas.

### Required Migration Path Before Horizontal Scale-Out

Before increasing backend replicas above `1`:

1. **Observer Heartbeats → Redis TTL Keys**:
   Store `SET classroom:observer:<roomId>:<guardianUserId> 1 PX 90000` and check `SCAN` / `SADD` with keyspace expiry so `isObserverPresentInRoom(roomId)` is consistent across all replicas.
2. **Per-Room Write Serialization → Redis Lock or Optimistic Concurrency**:
   Acquire a short-lived distributed lock (`SET classroom:lock:<roomId> <token> NX PX 3000`) or use MongoDB `findOneAndUpdate` with monotonic state version (`classroomState.version`) retry loop.
3. **SSE Broadcast Fan-Out → Redis Pub/Sub**:
   Publish room state patches on channel `classroom:events:<roomId>` so every replica pushes SSE frames to its local `roomSseSubscribers`.

---

## 3. Audit Trail (`AdminAuditLog` + Room Log)

Moderation and classroom policy changes record structured entries in:
- `LiveSession.classroomAuditLog` (bounded to latest 500 room events, accessible via `GET /api/live/rooms/:roomId/audit`), and
- `AdminAuditLog` (`entityType: 'live_session'`, `action: 'classroom.<event>'` with actor, target, IP, user-agent, and before/after metadata), surfaced in the Admin Portal under **Audit Log → Live Classrooms (`غرف الحلقات المباشرة`)**.
