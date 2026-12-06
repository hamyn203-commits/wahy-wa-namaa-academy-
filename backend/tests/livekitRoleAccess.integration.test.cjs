'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'development';
process.env.LIVEKIT_API_KEY = 'qa-livekit-key';
process.env.LIVEKIT_API_SECRET = 'qa-livekit-secret-abcdefghijklmnopqrstuvwxyz';
process.env.LIVEKIT_URL = 'wss://qa.example.livekit.cloud';

const { TrackSource } = require('livekit-server-sdk');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const Guardian = require('../models/Guardian');
const LiveSession = require('../models/LiveSession');
const AdminAuditLog = require('../models/AdminAuditLog');

const originalReadyState = mongoose.connection.readyState;

const oid = () => new mongoose.Types.ObjectId().toString();
const ids = {
  teacherUser: oid(),
  teacher: oid(),
  student: oid(),
  student2: oid(),
  lateStudent: oid(),
  guardian: oid(),
  strangerGuardian: oid(),
  admin: oid(),
  session: oid(),
};

const users = {
  teacher: { _id: ids.teacherUser, id: ids.teacherUser, email: 'teacher@example.test', role: 'teacher' },
  student: { _id: ids.student, id: ids.student, email: 'student@example.test', role: 'student' },
  student2: { _id: ids.student2, id: ids.student2, email: 'student2@example.test', role: 'student' },
  lateStudent: { _id: ids.lateStudent, id: ids.lateStudent, email: 'late@example.test', role: 'student' },
  guardian: { _id: ids.guardian, id: ids.guardian, email: 'guardian@example.test', role: 'guardian' },
  strangerGuardian: { _id: ids.strangerGuardian, id: ids.strangerGuardian, email: 'stranger@example.test', role: 'guardian' },
  admin: { _id: ids.admin, id: ids.admin, email: 'admin@example.test', role: 'admin' },
};

const teacherProfile = {
  _id: ids.teacher,
  user: ids.teacherUser,
  status: 'approved',
  isVerified: true,
};

const bookedSession = {
  _id: ids.session,
  teacher: ids.teacher,
  student: ids.student,
  status: 'accepted',
  scheduledAt: new Date().toISOString(),
  duration: 60,
  attendance: [{ student: ids.student2 }, { student: ids.lateStudent }],
  circle: null,
};

const liveSession = {
  _id: oid(),
  roomId: 'qa-room-1',
  session: ids.session,
  title: 'QA Live Room',
  isLive: true,
  classroomState: {},
  classroomAuditLog: [],
};

function q(value) {
  const query = {
    select() { return query; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return query;
}

const originalTeacherFindOne = Teacher.findOne;
const originalSessionFindById = Session.findById;
const originalGuardianFindOne = Guardian.findOne;
const originalLiveFindOne = LiveSession.findOne;
const originalLiveUpdateOne = LiveSession.updateOne;
const originalUserFindById = User.findById;
const originalUserFind = User.find;
const originalSessionUpdateOne = Session.updateOne;
const originalAuditCreate = AdminAuditLog.create;
const persistedAuditDocs = [];

Teacher.findOne = (filter = {}) => {
  if (filter.user && String(filter.user) === ids.teacherUser) return q(teacherProfile);
  return q(null);
};

Session.findById = (id) => q(String(id) === ids.session ? bookedSession : null);

Guardian.findOne = (filter = {}) => {
  if (String(filter.user) === ids.guardian) {
    return q({
      user: ids.guardian,
      isActive: true,
      children: [{ student: ids.student }],
    });
  }
  if (String(filter.user) === ids.strangerGuardian) {
    return q({
      user: ids.strangerGuardian,
      isActive: true,
      children: [{ student: oid() }],
    });
  }
  return q(null);
};

LiveSession.findOne = (filter = {}) => q(filter.roomId === liveSession.roomId ? liveSession : null);
LiveSession.updateOne = async () => ({ acknowledged: true, modifiedCount: 1 });
AdminAuditLog.create = async (doc) => {
  persistedAuditDocs.push(doc);
  return doc;
};

// The token route looks up the participant display name. Without this stub the
// query waits on a database that does not exist and the request never returns.
User.findById = (id) => {
  const found = Object.values(users).find((item) => String(item._id) === String(id));
  const value = found ? { _id: found._id, name: found.role + ' qa' } : null;
  const query = {
    select() { return query; },
    lean() { return query; },
    catch() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return query;
};
User.find = () => {
  const query = {
    select() { return query; },
    lean() { return query; },
    catch() { return Promise.resolve([]); },
    then(resolve, reject) { return Promise.resolve([]).then(resolve, reject); },
  };
  return query;
};
Session.updateOne = async () => ({ acknowledged: true, modifiedCount: 0 });

delete require.cache[require.resolve('../routes/live')];
const liveRouter = require('../routes/live');
const { generateAccessToken } = require('../middleware/auth');

// Compile every model used by the live route while disconnected. After that,
// simulate a connected database because all model IO in this test is stubbed.
mongoose.connection.readyState = 1;

async function call(base, user, body) {
  const response = await fetch(base + '/api/live/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + generateAccessToken(user),
    },
    body: JSON.stringify(body),
  });

  return {
    status: response.status,
    data: await response.json().catch(() => ({})),
  };
}

test('LiveKit room permissions are server-derived and fail closed', async (t) => {
  const app = express();
  app.use(express.json());
  app.use('/api/live', liveRouter);

  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));

  t.after(async () => {
    bookedSession.status = 'accepted';
    liveRouter.__resetClassroomRuntimeStateForTests?.();
    await new Promise((resolve) => server.close(resolve));
    Teacher.findOne = originalTeacherFindOne;
    Session.findById = originalSessionFindById;
    Guardian.findOne = originalGuardianFindOne;
    LiveSession.findOne = originalLiveFindOne;
    LiveSession.updateOne = originalLiveUpdateOne;
    AdminAuditLog.create = originalAuditCreate;
    User.findById = originalUserFindById;
    User.find = originalUserFind;
    Session.updateOne = originalSessionUpdateOne;
    mongoose.connection.readyState = originalReadyState;
    delete require.cache[require.resolve('../routes/live')];
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const apiCall = async (method, path, user, body) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + generateAccessToken(user),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return {
      status: response.status,
      data: await response.json().catch(() => ({})),
    };
  };

  const sfuOnlyStudentId = oid();
  const sfuCalls = {
    updateParticipant: [],
    mutePublishedTrack: [],
    removeParticipant: [],
    liveParticipants: [
      { identity: `teacher:${ids.teacherUser}` },
      { identity: `student:${sfuOnlyStudentId}` },
    ],
  };
  liveRouter.__setRoomServiceFactoryForTests(() => ({
    listParticipants: async () => sfuCalls.liveParticipants,
    updateParticipant: async (room, identity, options) => {
      sfuCalls.updateParticipant.push({ room, identity, options });
      return {};
    },
    getParticipant: async (_room, identity) => ({
      identity,
      tracks: [
        { sid: `TR_MIC_${identity}`, source: TrackSource.MICROPHONE, type: 0 },
        { sid: `TR_CAM_${identity}`, source: TrackSource.CAMERA, type: 1 },
      ],
    }),
    mutePublishedTrack: async (room, identity, trackSid, muted) => {
      sfuCalls.mutePublishedTrack.push({ room, identity, trackSid, muted });
      return {};
    },
    removeParticipant: async (room, identity) => {
      sfuCalls.removeParticipant.push({ room, identity });
      return {};
    },
    deleteRoom: async () => ({}),
  }));

  const teacher = await call(base, users.teacher, { roomName: liveSession.roomId });
  assert.equal(teacher.status, 200);
  assert.equal(teacher.data.permissions.role, 'teacher');
  assert.equal(teacher.data.permissions.isHost, true);
  assert.equal(teacher.data.permissions.isObserver, false);
  assert.equal(teacher.data.permissions.canPublish, true);
  // V6: Before guardian joins, host sees observerPresent: false
  assert.equal(teacher.data.classroomState.hostSignals.observerPresent, false);

  const teacherToken = jwt.decode(teacher.data.token);
  assert.equal(teacherToken.video.roomJoin, true);
  assert.equal(teacherToken.video.canPublish, true);
  assert.ok(teacherToken.video.canPublishSources.includes('screen_share'));
  assert.equal(teacherToken.video.canSubscribe, true);
  // V11: Token TTL is 60 minutes (3600s), not 2 hours
  assert.equal(teacherToken.exp - teacherToken.nbf, 3600);

  const student = await call(base, users.student, { roomName: liveSession.roomId });
  assert.equal(student.status, 200);
  assert.equal(student.data.permissions.role, 'student');
  assert.equal(student.data.permissions.isHost, false);
  assert.equal(student.data.permissions.isObserver, false);
  assert.equal(student.data.permissions.canPublish, true);
  assert.equal(student.data.classroomState.hostSignals, undefined);
  const studentToken = jwt.decode(student.data.token);
  assert.deepEqual(studentToken.video.canPublishSources, ['microphone', 'camera']);
  assert.equal(studentToken.exp - studentToken.nbf, 3600);

  // Student 2 also joins before any room lock
  const student2Join = await call(base, users.student2, { roomName: liveSession.roomId });
  assert.equal(student2Join.status, 200);

  const guardian = await call(base, users.guardian, { roomName: liveSession.roomId });
  assert.equal(guardian.status, 200);
  assert.equal(guardian.data.permissions.role, 'guardian');
  assert.equal(guardian.data.permissions.isHost, false);
  assert.equal(guardian.data.permissions.isObserver, true);
  assert.equal(guardian.data.permissions.canPublish, false);
  assert.equal(guardian.data.classroomState.hostSignals, undefined);

  const guardianToken = jwt.decode(guardian.data.token);
  assert.equal(guardianToken.video.roomJoin, true);
  assert.equal(guardianToken.video.canPublish, false);
  assert.equal(guardianToken.video.canSubscribe, true);
  assert.equal(guardianToken.video.hidden, true);
  assert.equal(guardianToken.exp - guardianToken.nbf, 3600);

  // V6: After guardian joins, ONLY host receives hostSignals.observerPresent === true
  const teacherStateAfterGuardian = await apiCall(
    'GET',
    `/api/live/sessions/${liveSession.roomId}/state`,
    users.teacher
  );
  assert.equal(teacherStateAfterGuardian.status, 200);
  assert.equal(teacherStateAfterGuardian.data.classroomState.hostSignals.observerPresent, true);

  const studentStateAfterGuardian = await apiCall(
    'GET',
    `/api/live/sessions/${liveSession.roomId}/state`,
    users.student
  );
  assert.equal(studentStateAfterGuardian.data.classroomState.hostSignals, undefined);

  // V1: Dynamic SFU enforcement when teacher locks camera & restricts mic to active reciter
  sfuCalls.updateParticipant.length = 0;
  const turnAndPolicyPatch = await apiCall(
    'PATCH',
    `/api/live/sessions/${liveSession.roomId}/state`,
    users.teacher,
    {
      circleQueue: { startReciter: { studentId: ids.student, studentName: 'عمر' } },
      controls: { micPolicy: 'reciter_only', cameraPolicy: 'locked' },
    }
  );
  assert.equal(turnAndPolicyPatch.status, 200);

  const s1SfuUpdate = sfuCalls.updateParticipant.find((c) => c.identity === `student:${ids.student}`);
  const s2SfuUpdate = sfuCalls.updateParticipant.find((c) => c.identity === `student:${ids.student2}`);
  assert.ok(s1SfuUpdate, 'SFU updateParticipant called for active reciter');
  assert.equal(s1SfuUpdate.options.permission.canPublish, true);
  assert.deepEqual(s1SfuUpdate.options.permission.canPublishSources, [TrackSource.MICROPHONE]);

  assert.ok(s2SfuUpdate, 'SFU updateParticipant called for non-reciter student');
  assert.equal(s2SfuUpdate.options.permission.canPublish, false);
  assert.deepEqual(s2SfuUpdate.options.permission.canPublishSources, []);

  // collectStudentIdsForPolicy merges live SFU listParticipants even if absent from bookedSession/moderation
  const sfuOnlyUpdate = sfuCalls.updateParticipant.find((c) => c.identity === `student:${sfuOnlyStudentId}`);
  assert.ok(sfuOnlyUpdate, 'SFU updateParticipant called for live SFU-only student via listParticipants');
  assert.equal(sfuOnlyUpdate.options.permission.canPublish, false);
  assert.deepEqual(sfuOnlyUpdate.options.permission.canPublishSources, []);

  // V1: Initial token issued under micPolicy='reciter_only' + cameraPolicy='locked' enforces exact grant!
  const s1ReciterTokenRes = await call(base, users.student, { roomName: liveSession.roomId });
  const s1ReciterJwt = jwt.decode(s1ReciterTokenRes.data.token);
  assert.equal(s1ReciterJwt.video.canPublish, true);
  assert.deepEqual(s1ReciterJwt.video.canPublishSources, ['microphone']);

  const s2NonReciterTokenRes = await call(base, users.student2, { roomName: liveSession.roomId });
  const s2NonReciterJwt = jwt.decode(s2NonReciterTokenRes.data.token);
  assert.equal(s2NonReciterJwt.video.canPublish, false);
  assert.equal(s2NonReciterJwt.video.canPublishSources, undefined);

  // V3: Individual Student Mute mutes published audio track on SFU & revokes mic for that student ONLY
  await apiCall('PATCH', `/api/live/sessions/${liveSession.roomId}/state`, users.teacher, {
    controls: { micPolicy: 'open', cameraPolicy: 'locked' },
  });
  sfuCalls.mutePublishedTrack.length = 0;
  sfuCalls.updateParticipant.length = 0;

  const muteRes = await apiCall(
    'POST',
    `/api/live/sessions/${liveSession.roomId}/participants/${ids.student}/mute`,
    users.teacher,
    { muted: true }
  );
  assert.equal(muteRes.status, 200);
  assert.equal(muteRes.data.muted, true);
  assert.equal(sfuCalls.mutePublishedTrack.length, 1);
  assert.equal(sfuCalls.mutePublishedTrack[0].identity, `student:${ids.student}`);
  assert.equal(sfuCalls.mutePublishedTrack[0].muted, true);

  const mutedS1Perm = sfuCalls.updateParticipant.find((c) => c.identity === `student:${ids.student}`);
  const unmutedS2Perm = sfuCalls.updateParticipant.find((c) => c.identity === `student:${ids.student2}`);
  assert.equal(mutedS1Perm.options.permission.canPublish, false);
  assert.equal(unmutedS2Perm.options.permission.canPublish, true);
  assert.deepEqual(unmutedS2Perm.options.permission.canPublishSources, [TrackSource.MICROPHONE]);

  // Unmute individual student restores mic capability
  const unmuteRes = await apiCall(
    'POST',
    `/api/live/sessions/${liveSession.roomId}/participants/${ids.student}/mute`,
    users.teacher,
    { muted: false }
  );
  assert.equal(unmuteRes.status, 200);
  assert.equal(unmuteRes.data.muted, false);

  // V4: Room Lock blocks latecomer student (403 ROOM_LOCKED) while allowing already-admitted student to reconnect!
  const lockRes = await apiCall(
    'PATCH',
    `/api/live/sessions/${liveSession.roomId}/state`,
    users.teacher,
    { moderation: { roomLocked: true } }
  );
  assert.equal(lockRes.status, 200);
  assert.equal(lockRes.data.classroomState.moderation.roomLocked, true);

  const latecomerBlocked = await call(base, users.lateStudent, { roomName: liveSession.roomId });
  assert.equal(latecomerBlocked.status, 403);
  assert.equal(latecomerBlocked.data.code, 'ROOM_LOCKED');

  for (const [method, path, payload] of [
    ['GET', `/api/live/sessions/${liveSession.roomId}/state`, null],
    ['GET', `/api/live/sessions/${liveSession.roomId}/stream`, null],
    ['POST', `/api/live/sessions/${liveSession.roomId}/chat`, { text: 'late message' }],
    ['POST', `/api/live/sessions/${liveSession.roomId}/whiteboard-action`, { type: 'add_stroke', stroke: { points: [[10, 10], [20, 20]] } }],
  ]) {
    const lateBlockedRoute = await apiCall(method, path, users.lateStudent, payload);
    assert.equal(lateBlockedRoute.status, 403, `Expected 403 ROOM_LOCKED on ${method} ${path}`);
    assert.equal(lateBlockedRoute.data.code, 'ROOM_LOCKED');
  }

  const admittedReconnect = await call(base, users.student, { roomName: liveSession.roomId });
  assert.equal(admittedReconnect.status, 200);

  // Unlock room -> latecomer can now enter
  await apiCall('PATCH', `/api/live/sessions/${liveSession.roomId}/state`, users.teacher, {
    moderation: { roomLocked: false },
  });
  const latecomerAllowedAfterUnlock = await call(base, users.lateStudent, { roomName: liveSession.roomId });
  assert.equal(latecomerAllowedAfterUnlock.status, 200);

  // V3: Individual Student Remove kicks from LiveKit SFU and blocks rejoin/chat with 403 STUDENT_REMOVED_FROM_ROOM
  sfuCalls.removeParticipant.length = 0;
  const removeRes = await apiCall(
    'POST',
    `/api/live/sessions/${liveSession.roomId}/participants/${ids.student2}/remove`,
    users.teacher,
    {}
  );
  assert.equal(removeRes.status, 200);
  assert.equal(removeRes.data.removed, true);
  assert.equal(sfuCalls.removeParticipant.length, 1);
  assert.equal(sfuCalls.removeParticipant[0].identity, `student:${ids.student2}`);

  const removedRejoin = await call(base, users.student2, { roomName: liveSession.roomId });
  assert.equal(removedRejoin.status, 403);
  assert.equal(removedRejoin.data.code, 'STUDENT_REMOVED_FROM_ROOM');

  for (const [method, path, payload] of [
    ['GET', `/api/live/sessions/${liveSession.roomId}/state`, null],
    ['GET', `/api/live/sessions/${liveSession.roomId}/stream`, null],
    ['POST', `/api/live/sessions/${liveSession.roomId}/chat`, { text: 'هل ما زلت داخل الغرفة؟' }],
    ['POST', `/api/live/sessions/${liveSession.roomId}/whiteboard-action`, { type: 'add_stroke', stroke: { points: [[10, 10], [20, 20]] } }],
  ]) {
    const removedBlockedRoute = await apiCall(method, path, users.student2, payload);
    assert.equal(removedBlockedRoute.status, 403, `Expected 403 STUDENT_REMOVED_FROM_ROOM on ${method} ${path}`);
    assert.equal(removedBlockedRoute.data.code, 'STUDENT_REMOVED_FROM_ROOM');
  }

  // Restore removed student -> rejoins cleanly
  const restoreRes = await apiCall(
    'POST',
    `/api/live/sessions/${liveSession.roomId}/participants/${ids.student2}/remove`,
    users.teacher,
    { restore: true }
  );
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.data.removed, false);
  const restoredRejoin = await call(base, users.student2, { roomName: liveSession.roomId });
  assert.equal(restoredRejoin.status, 200);

  // V5: Admin reads immutable audit log containing all permission & moderation events
  const auditRes = await apiCall('GET', `/api/live/sessions/${liveSession.roomId}/audit`, users.admin);
  assert.equal(auditRes.status, 200);
  const loggedActions = auditRes.data.entries.map((e) => e.action);
  for (const expectedAction of [
    'mic_policy_changed',
    'camera_policy_changed',
    'reciter_turn_changed',
    'student_muted',
    'student_unmuted',
    'room_locked',
    'room_unlocked',
    'student_removed',
    'student_restored',
  ]) {
    assert.ok(loggedActions.includes(expectedAction), `Expected audit log to contain ${expectedAction}`);
  }
  assert.ok(persistedAuditDocs.length >= 9, 'Audit events also written to append-only AdminAuditLog');

  const stranger = await call(base, users.strangerGuardian, { roomName: liveSession.roomId });
  assert.equal(stranger.status, 403);

  bookedSession.status = 'pending';
  const pendingStudent = await call(base, users.student, { roomName: liveSession.roomId });
  assert.equal(pendingStudent.status, 403);

  // Server-synced timer: controls.startedAtMs was stamped on host join and persists across PATCH /live
  bookedSession.status = 'accepted';
  const finalHostState = await apiCall('GET', `/api/live/sessions/${liveSession.roomId}/state`, users.teacher);
  assert.equal(finalHostState.status, 200);
  const initialStartedAtMs = finalHostState.data.classroomState.controls.startedAtMs;
  assert.ok(Number.isFinite(initialStartedAtMs) && initialStartedAtMs > 0, 'Expected server startedAtMs > 0');

  const repeatLivePatch = await apiCall(
    'PATCH',
    `/api/live/sessions/${liveSession.roomId}/live`,
    users.teacher,
    { isLive: true }
  );
  assert.equal(repeatLivePatch.status, 200);
  const stateAfterRepeatLive = await apiCall('GET', `/api/live/sessions/${liveSession.roomId}/state`, users.teacher);
  assert.equal(stateAfterRepeatLive.status, 200);
  assert.equal(stateAfterRepeatLive.data.classroomState.controls.startedAtMs, initialStartedAtMs);
});
