import { test, expect } from '@playwright/test';
import { accounts, E2E_PASSWORD } from './helpers.js';

const endpoint = 'http://127.0.0.1:4000';

async function apiLogin(request, email) {
  const response = await request.post(`${endpoint}/api/auth/login`, {
    data: { email, password: E2E_PASSWORD },
  });
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  return { headers: { Authorization: `Bearer ${data.accessToken}` }, user: data.user };
}

test('live classroom negative permissions enforce role gates, room lock, moderation, and audit access', async ({
  request,
}) => {
  const admin = await apiLogin(request, 'e2e.admin@example.test');
  const teacher = await apiLogin(request, accounts.teacher);
  const student1 = await apiLogin(request, accounts.bookingStudent);
  const student2 = await apiLogin(request, accounts.postTrialStudent);

  // Unauthenticated access to classroom state/token fails with 401
  expect((await request.post(`${endpoint}/api/live/token`, { data: { roomName: 'any-room' } })).status()).toBe(401);
  expect((await request.get(`${endpoint}/api/live/sessions/any-room/state`)).status()).toBe(401);

  // Admin creates an isolated development classroom room
  const createRoomRes = await request.post(`${endpoint}/api/live/demo-room`, {
    headers: admin.headers,
  });
  expect(createRoomRes.status()).toBe(201);
  const roomData = await createRoomRes.json();
  const roomId = roomData.roomId;
  expect(roomId).toBeTruthy();

  try {
    // 1. Student cannot PATCH classroom state (403)
    const studentPatch = await request.patch(`${endpoint}/api/live/sessions/${roomId}/state`, {
      headers: student1.headers,
      data: { controls: { micPolicy: 'open', cameraPolicy: 'open' } },
    });
    expect(studentPatch.status()).toBe(403);

    // 2. Unassigned student cannot read room state or send chat (403)
    const unassignedState = await request.get(`${endpoint}/api/live/sessions/${roomId}/state`, {
      headers: student2.headers,
    });
    expect(unassignedState.status()).toBe(403);

    const unassignedChat = await request.post(`${endpoint}/api/live/sessions/${roomId}/chat`, {
      headers: student2.headers,
      data: { text: 'رسالة من غير مسجل' },
    });
    expect(unassignedChat.status()).toBe(403);

    // 3. Unassigned teacher cannot hijack another room's state or moderation (403)
    const wrongTeacherPatch = await request.patch(`${endpoint}/api/live/sessions/${roomId}/state`, {
      headers: teacher.headers,
      data: { mushaf: { page: 50 } },
    });
    expect(wrongTeacherPatch.status()).toBe(403);

    const wrongTeacherMute = await request.post(
      `${endpoint}/api/live/sessions/${roomId}/participants/${student1.user._id}/mute`,
      {
        headers: teacher.headers,
        data: { muted: true },
      }
    );
    expect(wrongTeacherMute.status()).toBe(403);

    // 4. Host updates micPolicy, cameraPolicy, and roomLocked -> single source of truth (no cameraAllowed) + audit trail
    const hostPatch = await request.patch(`${endpoint}/api/live/sessions/${roomId}/state`, {
      headers: admin.headers,
      data: {
        controls: { micPolicy: 'reciter_only', cameraPolicy: 'locked', allowHandRaise: false },
        moderation: { roomLocked: true },
      },
    });
    expect(hostPatch.status()).toBe(200);
    const patchedJson = await hostPatch.json();
    expect(patchedJson.classroomState.controls.cameraPolicy).toBe('locked');
    expect('cameraAllowed' in patchedJson.classroomState.controls).toBe(false);
    expect(patchedJson.classroomState.moderation.roomLocked).toBe(true);
    expect(patchedJson.classroomState.circleQueue.queue).toEqual([]);

    // 5. Audit endpoint is strictly admin-only (403 for student & teacher, 200 for admin)
    expect(
      (await request.get(`${endpoint}/api/live/sessions/${roomId}/audit`, { headers: student1.headers })).status()
    ).toBe(403);
    expect(
      (await request.get(`${endpoint}/api/live/sessions/${roomId}/audit`, { headers: teacher.headers })).status()
    ).toBe(403);

    const auditRes = await request.get(`${endpoint}/api/live/sessions/${roomId}/audit`, {
      headers: admin.headers,
    });
    expect(auditRes.status()).toBe(200);
    const auditData = await auditRes.json();
    const actions = auditData.entries.map((entry) => entry.action);
    expect(actions).toContain('mic_policy_changed');
    expect(actions).toContain('camera_policy_changed');
    expect(actions).toContain('room_locked');
  } finally {
    await request.delete(`${endpoint}/api/live/sessions/${roomId}`, { headers: admin.headers });
  }
});
