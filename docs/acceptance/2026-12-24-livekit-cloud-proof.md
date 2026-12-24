# LiveKit Cloud production acceptance — 2026-12-24

Status: **PASSED — 22/22 checks**. This is the real production acceptance that justifies
`LIVEKIT_E2E_VERIFIED=true`. The earlier loopback-SFU proof remains useful code-path
evidence but is not the basis for the flag.

## What was tested

- Production frontend `https://wahywanamaa.com` and API `https://api.wahywanamaa.com`.
- Production LiveKit Cloud WebSocket: `wss://wahy-wa-namaa-academy-kw2tijek.livekit.cloud/rtc/v1`.
- Two isolated Chromium contexts on the acceptance machine, each logged in through the real
  production login UI: one teacher account and one student account (owner-provided test
  accounts; credentials are not stored in the repository).
- A temporary, owner-authorized `group_circle` session for the student's active community
  circle was created by the admin account for 2026-12-24 11:17 Africa/Cairo
  (session `6b2ce1cfa7d52cedcd02c800`), and the teacher opened the real production LiveRoom
  (`session_9b92c2598553de5269f97c3b8de64677`).
- The teacher joined first and the student joined second. The student requested a recitation
  turn and the teacher granted it through the real classroom seat control
  ("تسليم المايك والدور"). Only then do the student's camera/microphone controls unlock in the
  `group_circle` room; the student enabled both toggles and published media.

## Result (run `cloud-20261224-turn2`, 36.4 s)

- 22/22 checks passed; no failed checks.
- Login via UI reached `/ar/teacher/dashboard` and `/ar/student/dashboard`.
- Both production `POST /api/live/token` calls returned HTTP 200.
- Both browsers had an open LiveKit Cloud WebSocket (`/rtc/v1`) with frames in both directions
  and no socket errors or unexpected closures.
- Both participants rendered the other participant's video tile: attached video, 1280×720,
  non-blank frames and advancing current time (teacher's view of student advanced by 1.85 s;
  student's view of teacher by 1.84 s across the sampling interval).
- Bidirectional video RTP: inbound decoded-frame delta 35 (teacher) and 38 (student); outbound
  encoded-frame delta 74 (teacher) and 37 (student) over the same interval. Audio RTP streams
  were present in both directions for both participants.
- No room errors, failed live API calls, page errors or LiveKit console errors in the final
  run.

Earlier runs against the same room exposed a prerequisite of the real `group_circle` flow:
the student cannot publish camera/microphone until a teacher grants them a recitation turn.
The initial evidence is preserved under `reports/acceptance/livekit/cloud-20261224091142/`.
The final passing evidence is under `reports/acceptance/livekit/cloud-20261224-turn2/`, and
the sanitized, tracked copy is:

- [Sanitized proof JSON](evidence/livekit-cloud-2026-12-24-proof.json)
- [Teacher screenshot](evidence/livekit-cloud-2026-12-24-teacher.png)
- [Student screenshot](evidence/livekit-cloud-2026-12-24-student.png)

## Scope and limits

- Media is **synthetic**: Chromium was launched with fake camera/microphone devices. This
  proves real production signaling, token issuance, LiveKit Cloud SFU routing, WebRTC RTP in
  both directions, UI track attachment and the classroom turn-grant flow. It does **not**
  verify real camera/microphone hardware, physical Android devices, mobile WebViews, TURN/NAT
  behavior on carrier networks, long-session stability or capacity.
- A physical-device interactive acceptance (Android app) remains a separate pending task.
- No credentials, OTP codes, access tokens, cookies or WebSocket query strings are stored in
  the evidence. The tracked proof JSON was scanned for JWT-like and email-like strings (both
  absent). Screenshots show first names only.

## Flag application

`LIVEKIT_E2E_VERIFIED=true` was created in the `wahy-wa-namaa-api` Vercel project environment
for target `production` (type `plain`) via Vercel API on 2026-12-24. Temporary GitHub Actions
run `51557044014` returned create HTTP 201 and verified final value `true`; the temporary
workflow branch was removed. The docs commit that records this proof triggers the API
redeploy needed to expose the flag in `/api/launch-readiness`.

Post-deploy verification (after PR #221 merged at `2826a973`, master CI run `51559659769`
success): `/api/readiness` returned HTTP 200 `ready: true`; `/api/launch-readiness`
returned HTTP 200 `ready: true` with
`requiredFeatures: ['email','manual-payment','livekit']` and `blockers: []`. All three
required features reported `e2eVerified: true`. The manual GitHub **Launch Readiness**
workflow also passed on `2826a97` (run `51560945694`).
