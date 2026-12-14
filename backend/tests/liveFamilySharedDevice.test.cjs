'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'test-lk-key';
process.env.LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || 'test-lk-secret-0123456789abcdef0123';
process.env.LIVEKIT_URL = process.env.LIVEKIT_URL || 'wss://example.livekit.cloud';

const mongoose = require('mongoose');
const app = require('../app');
const liveRouter = require('../routes/live');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const LiveSession = require('../models/LiveSession');
const AdminAuditLog = require('../models/AdminAuditLog');
const { generateAccessToken } = require('../middleware/auth');

mongoose.connection.readyState = 1;
const oid = () => new mongoose.Types.ObjectId().toString();

function makeQ(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(value); },
    then(res, rej) { return Promise.resolve(value).then(res, rej); },
    catch(rej) { return Promise.resolve(value).catch(rej); },
  };
  return q;
}

const guardianId = oid();
const strangerGuardianId = oid();
const teacherUserId = oid();
const teacherId = oid();
const omarId = oid();
const salmaId = oid();
const yusufId = oid();
const fourthKidId = oid();
const thirdPeerId = oid();
const adultKidId = oid();
const sessionId = oid();
const roomId = 'session_family_shared_room_1';

const users = new Map([
  [guardianId, { _id: guardianId, id: guardianId, name: 'أبو عمر', role: 'guardian', isActive: true }],
  [strangerGuardianId, { _id: strangerGuardianId, id: strangerGuardianId, name: 'غريب', role: 'guardian', isActive: true }],
  [teacherUserId, { _id: teacherUserId, id: teacherUserId, name: 'الشيخ محمود', role: 'teacher', isActive: true }],
  [omarId, { _id: omarId, id: omarId, name: 'عمر أحمد', role: 'student', isActive: true, age: 7, isManagedChild: true, managedByGuardian: guardianId, avatarPreset: 'rocket' }],
  [salmaId, { _id: salmaId, id: salmaId, name: 'سلمى أحمد', role: 'student', isActive: true, age: 10, isManagedChild: true, managedByGuardian: guardianId, avatarPreset: 'star' }],
  [yusufId, { _id: yusufId, id: yusufId, name: 'يوسف أحمد', role: 'student', isActive: true, age: 11, isManagedChild: true, managedByGuardian: guardianId, avatarPreset: 'moon' }],
  [fourthKidId, { _id: fourthKidId, id: fourthKidId, name: 'بلال أحمد', role: 'student', isActive: true, age: 6, isManagedChild: true, managedByGuardian: guardianId, avatarPreset: 'book' }],
  [thirdPeerId, { _id: thirdPeerId, id: thirdPeerId, name: 'طارق', role: 'student', isActive: true, age: 9, isManagedChild: false }],
  [adultKidId, { _id: adultKidId, id: adultKidId, name: 'كريم البالغ', role: 'student', isActive: true, age: 20, isManagedChild: false }],
]);

const guardianLinked = [omarId, salmaId, yusufId, fourthKidId, adultKidId];

const bookedSession = {
  _id: sessionId,
  teacher: teacherId,
  student: omarId,
  attendance: [
    { student: omarId, status: 'confirmed' },
    { student: salmaId, status: 'confirmed' },
    { student: yusufId, status: 'confirmed' },
    { student: thirdPeerId, status: 'confirmed' },
    { student: adultKidId, status: 'confirmed' },
  ],
  status: 'accepted',
  type: 'group_circle',
  scheduledAt: new Date(Date.now() + 5 * 60 * 1000),
  duration: 45,
};

let liveDoc;
const sfuCalls = { updates: [], muted: [], removed: [], liveParticipants: [] };
const stubs = [];
function patch(obj, key, fn) {
  stubs.push({ obj, key, orig: obj[key] });
  obj[key] = fn;
}

let server;
let baseUrl;

async function reqJson(urlPath, actor, { method = 'GET', body, headers: extraHeaders = {} } = {}) {
  const token = generateAccessToken({ _id: actor._id, id: actor._id, role: actor.role, name: actor.name });
  const headers = { Authorization: `Bearer ${token}`, ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

before(async () => {
  liveDoc = {
    _id: oid(),
    roomId,
    session: sessionId,
    title: 'حلقة الإخوة',
    subject: 'quran',
    isLive: true,
    endedAt: null,
    classroomState: {
      controls: { micPolicy: 'reciter_only', cameraPolicy: 'reciter_only', chatMode: 'everyone', allowHandRaise: true },
      circleQueue: { activeReciterId: omarId, activeReciterName: 'عمر أحمد', queue: [] },
      moderation: { admittedStudentIds: [], mutedStudentIds: [], removedStudentIds: [], roomLocked: false },
    },
    markModified() {},
    async save() { return this; },
  };

  patch(User, 'findById', (id) => makeQ(users.get(String(id)) || null));
  patch(User, 'findOne', (f = {}) => makeQ(f._id ? (users.get(String(f._id)) || null) : null));
  patch(User, 'find', (f = {}) => makeQ((f._id?.$in || []).map((id) => users.get(String(id))).filter(Boolean)));

  patch(Teacher, 'findOne', (f = {}) => makeQ(String(f.user) === teacherUserId ? { _id: teacherId, user: teacherUserId, status: 'approved', isVerified: true, personalInfo: { fullName: 'الشيخ محمود' } } : null));
  patch(Teacher, 'findById', (id) => makeQ(String(id) === teacherId ? { _id: teacherId, user: teacherUserId, status: 'approved', isVerified: true, personalInfo: { fullName: 'الشيخ محمود' } } : null));

  patch(Guardian, 'findOne', (f = {}) => {
    if (String(f.user) !== guardianId) return makeQ(null);
    const wanted = f['children.student'] ? String(f['children.student']) : null;
    if (wanted && !guardianLinked.includes(wanted)) return makeQ(null);
    return makeQ({
      _id: 'g-doc',
      user: guardianId,
      isActive: true,
      children: guardianLinked.map((sid) => ({ student: sid, permissions: { viewAttendance: true } })),
    });
  });
  patch(Guardian, 'exists', async (f = {}) => (
    String(f.user) === guardianId && guardianLinked.includes(String(f['children.student']))
      ? { _id: 'g-doc' }
      : null
  ));

  patch(Session, 'findById', (id) => makeQ(String(id) === sessionId ? bookedSession : null));
  patch(LiveSession, 'findOne', (f = {}) => makeQ(f.roomId === roomId || String(f.session) === sessionId ? liveDoc : null));
  patch(AdminAuditLog, 'create', async (d) => ({ _id: oid(), ...d }));

  liveRouter.__setRoomServiceFactoryForTests(() => ({
    listParticipants: async () => sfuCalls.liveParticipants,
    updateParticipant: async (room, identity, opts) => { sfuCalls.updates.push({ room, identity, opts }); },
    getParticipant: async (_room, identity) => ({
      identity,
      tracks: [{ sid: `TR_${identity}`, source: 'MICROPHONE', type: 'AUDIO' }],
    }),
    mutePublishedTrack: async (room, identity, trackSid, muted) => {
      sfuCalls.muted.push({ room, identity, trackSid, muted });
    },
    removeParticipant: async (room, identity) => { sfuCalls.removed.push({ room, identity }); },
  }));

  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  liveRouter.__resetClassroomRuntimeStateForTests();
  for (const { obj, key, orig } of stubs.reverse()) obj[key] = orig;
  if (server) await new Promise((r) => server.close(r));
});

test('POST /api/live/token handles single child, shared 2-sibling family identity, >3 rejection, adult 403, and observer coexistence', async () => {
  const guardian = users.get(guardianId);

  // 1. Single child -> standard student:<id>
  const single = await reqJson('/api/live/token', guardian, {
    method: 'POST', body: { roomName: roomId, mode: 'child_participant', studentId: omarId },
  });
  assert.equal(single.status, 200);
  const singleClaims = jwt.verify(single.json.token, process.env.LIVEKIT_API_SECRET);
  assert.equal(singleClaims.sub, `student:${omarId}`);
  assert.equal(single.json.permissions.isSharedFamilyDevice, false);

  // 2. Two minor siblings -> sorted family:<id1>+<id2>, both admitted, no screen share
  const shared = await reqJson('/api/live/token', guardian, {
    method: 'POST', body: { roomName: roomId, mode: 'child_participant', studentIds: [salmaId, omarId] },
  });
  assert.equal(shared.status, 200);
  const sharedClaims = jwt.verify(shared.json.token, process.env.LIVEKIT_API_SECRET);
  const expectedFamilyId = `family:${[omarId, salmaId].sort().join('+')}`;
  assert.equal(sharedClaims.sub, expectedFamilyId);
  assert.equal(sharedClaims.name, 'سلمى + عمر');
  assert.equal(shared.json.permissions.isSharedFamilyDevice, true);
  assert.equal(shared.json.permissions.sharedChildren.length, 2);
  assert.equal(shared.json.permissions.activeStudentId, salmaId);
  assert.equal(shared.json.permissions.canScreenShare, false);
  assert.equal(shared.json.permissions.canPublishMic, true);
  assert.ok(liveDoc.classroomState.moderation.admittedStudentIds.includes(omarId));
  assert.ok(liveDoc.classroomState.moderation.admittedStudentIds.includes(salmaId));

  // 3. >3 students rejected 400 TOO_MANY_SHARED_STUDENTS
  const tooMany = await reqJson('/api/live/token', guardian, {
    method: 'POST', body: { roomName: roomId, studentIds: [omarId, salmaId, yusufId, fourthKidId] },
  });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.json.code, 'TOO_MANY_SHARED_STUDENTS');

  // 4. Adult child rejected 403 CHILD_PARTICIPANT_ADULT_NOT_ALLOWED
  const withAdult = await reqJson('/api/live/token', guardian, {
    method: 'POST', body: { roomName: roomId, studentIds: [omarId, adultKidId] },
  });
  assert.equal(withAdult.status, 403);
  assert.equal(withAdult.json.code, 'CHILD_PARTICIPANT_ADULT_NOT_ALLOWED');

  // 5. Unlinked guardian rejected 403 CHILD_NOT_LINKED
  const stranger = await reqJson('/api/live/token', users.get(strangerGuardianId), {
    method: 'POST', body: { roomName: roomId, studentIds: [omarId, salmaId] },
  });
  assert.equal(stranger.status, 403);
  assert.equal(stranger.json.code, 'CHILD_NOT_LINKED');

  // 6. Parallel coexistence: guardian silent observer + child independent device
  const observerTok = await reqJson('/api/live/token', guardian, {
    method: 'POST', body: { roomName: roomId },
  });
  assert.equal(observerTok.status, 200);
  const obsClaims = jwt.verify(observerTok.json.token, process.env.LIVEKIT_API_SECRET);
  assert.equal(obsClaims.sub, `guardian:${guardianId}`);
  assert.equal(obsClaims.video.hidden, true);
  assert.equal(obsClaims.video.canPublish, false);

  const kidOwnDevice = await reqJson('/api/live/token', users.get(omarId), {
    method: 'POST', body: { roomName: roomId },
  });
  assert.equal(kidOwnDevice.status, 200);
  const kidClaims = jwt.verify(kidOwnDevice.json.token, process.env.LIVEKIT_API_SECRET);
  assert.equal(kidClaims.sub, `student:${omarId}`);
  assert.notEqual(kidClaims.sub, obsClaims.sub);
});

test('enforceRoomMediaPolicy handles family: union in reciter_only mode and protects active sibling on mute/remove', async () => {
  const familyIdentity = `family:${[omarId, salmaId].sort().join('+')}`;
  const teacher = users.get(teacherUserId);
  sfuCalls.liveParticipants = [
    { identity: familyIdentity },
    { identity: `student:${thirdPeerId}` },
  ];

  // Omar reciting -> family: open, thirdPeer muted
  sfuCalls.updates.length = 0;
  await liveRouter.__enforceRoomMediaPolicyForTests(liveDoc, liveDoc.classroomState, bookedSession);
  const famOnOmar = sfuCalls.updates.find((u) => u.identity === familyIdentity);
  const peerOnOmar = sfuCalls.updates.find((u) => u.identity === `student:${thirdPeerId}`);
  assert.equal(famOnOmar.opts.permission.canPublish, true);
  assert.equal(peerOnOmar.opts.permission.canPublish, false);

  // Switch active reciter to Salma -> family: stays open, thirdPeer stays muted
  liveDoc.classroomState.circleQueue.activeReciterId = salmaId;
  liveDoc.classroomState.controls.activeReciterUserId = salmaId;
  sfuCalls.updates.length = 0;
  await liveRouter.__enforceRoomMediaPolicyForTests(liveDoc, liveDoc.classroomState, bookedSession);
  const famOnSalma = sfuCalls.updates.find((u) => u.identity === familyIdentity);
  const peerOnSalma = sfuCalls.updates.find((u) => u.identity === `student:${thirdPeerId}`);
  assert.equal(famOnSalma.opts.permission.canPublish, true);
  assert.equal(peerOnSalma.opts.permission.canPublish, false);

  // Muting Omar while Salma is reciting must NOT mute family: audio track!
  sfuCalls.muted.length = 0;
  const muteRes = await reqJson(`/api/live/sessions/${roomId}/participants/${omarId}/mute`, teacher, {
    method: 'POST', body: { muted: true },
  });
  assert.equal(muteRes.status, 200);
  assert.equal(sfuCalls.muted.some((m) => m.identity === familyIdentity), false);

  // Removing Omar while Salma is still in room must NOT kick family: device!
  sfuCalls.removed.length = 0;
  const removeRes = await reqJson(`/api/live/sessions/${roomId}/participants/${omarId}/remove`, teacher, {
    method: 'POST', body: { restore: false },
  });
  assert.equal(removeRes.status, 200);
  assert.equal(sfuCalls.removed.some((r) => r.identity === familyIdentity), false);

  // Restore Omar and switch reciter to thirdPeer -> family: is muted, thirdPeer gets mic!
  await reqJson(`/api/live/sessions/${roomId}/participants/${omarId}/remove`, teacher, {
    method: 'POST', body: { restore: true },
  });
  liveDoc.classroomState.circleQueue.activeReciterId = thirdPeerId;
  liveDoc.classroomState.controls.activeReciterUserId = thirdPeerId;
  sfuCalls.updates.length = 0;
  await liveRouter.__enforceRoomMediaPolicyForTests(liveDoc, liveDoc.classroomState, bookedSession);
  const famOnThird = sfuCalls.updates.find((u) => u.identity === familyIdentity);
  const peerOnThird = sfuCalls.updates.find((u) => u.identity === `student:${thirdPeerId}`);
  assert.equal(famOnThird.opts.permission.canPublish, false);
  assert.equal(peerOnThird.opts.permission.canPublish, true);
});

test('GET /state?asStudent=&asStudents= returns union capabilities + sharedChildren, and actions target active child', async () => {
  const guardian = users.get(guardianId);
  // Set Salma as active reciter while active view is Omar -> union keeps canPublishMic=true!
  liveDoc.classroomState.circleQueue.activeReciterId = salmaId;
  liveDoc.classroomState.controls.activeReciterUserId = salmaId;

  const stateRes = await reqJson(
    `/api/live/sessions/${roomId}/state?asStudent=${omarId}&asStudents=${omarId},${salmaId}`,
    guardian
  );
  assert.equal(stateRes.status, 200);
  assert.equal(stateRes.json.permissions.isSharedFamilyDevice, true);
  assert.equal(stateRes.json.permissions.studentId, omarId);
  assert.equal(stateRes.json.permissions.sharedChildren.length, 2);
  assert.equal(stateRes.json.permissions.canPublishMic, true);
  assert.equal(stateRes.json.classroomState.capabilities.canPublishMic, true);

  // Individual action (hand raise) by Omar while Salma is reciting in reciter_only mode
  // must preserve union mic/camera capabilities on the shared device (no mid-recitation cut).
  const handRes = await reqJson(
    `/api/live/sessions/${roomId}/hand-raise?asStudent=${omarId}&asStudents=${omarId},${salmaId}`,
    guardian,
    {
      method: 'POST',
      body: { raised: true },
      headers: { 'X-Child-Participant': omarId, 'X-Shared-Children': `${omarId},${salmaId}` },
    }
  );
  assert.equal(handRes.status, 200);
  assert.equal(handRes.json.inQueue, true);
  assert.ok(liveDoc.classroomState.circleQueue.queue.some((q) => q.studentId === omarId));
  assert.equal(handRes.json.classroomState.capabilities.canPublishMic, true);
  assert.equal(handRes.json.classroomState.capabilities.canPublishCamera, true);
  assert.equal(handRes.json.classroomState.capabilities.canScreenShare, false);

  // Unseated sibling in asStudents must fail closed with 403 CHILD_NOT_IN_SESSION.
  const unseatedRes = await reqJson(
    `/api/live/sessions/${roomId}/hand-raise?asStudent=${omarId}&asStudents=${omarId},${fourthKidId}`,
    guardian,
    { method: 'POST', body: { raised: false }, headers: { 'X-Child-Participant': omarId } }
  );
  assert.equal(unseatedRes.status, 403);
  assert.equal(unseatedRes.json.code, 'CHILD_NOT_IN_SESSION');
});
