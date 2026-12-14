'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || 'test-livekit-key';
process.env.LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || 'test-livekit-secret-0123456789abcdef';
process.env.LIVEKIT_URL = process.env.LIVEKIT_URL || 'wss://example.livekit.cloud';

const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const LiveSession = require('../models/LiveSession');
const TeacherTask = require('../models/TeacherTask');
const TrialRequest = require('../models/TrialRequest');
const StudentSubscription = require('../models/StudentSubscription');
const Notification = require('../models/Notification');
const { generateAccessToken } = require('../middleware/auth');

mongoose.connection.readyState = 1;

function makeQuery(value, populatedValue) {
  let populated = false;
  const pick = () => (populated && populatedValue !== undefined ? populatedValue : value);
  const q = {
    select() { return q; },
    populate() { populated = true; return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(pick()); },
    then(resolve, reject) { return Promise.resolve(pick()).then(resolve, reject); },
    catch(reject) { return Promise.resolve(pick()).catch(reject); },
  };
  return q;
}

const oid = () => new mongoose.Types.ObjectId().toString();
const guardianId = oid();
const coGuardianId = oid();
const strangerGuardianId = oid();
const minorChildId = oid();
const adultChildId = oid();
const teacherUserId = oid();
const teacherProfileId = oid();
const openSessionId = oid();
const futureSessionId = oid();
const adultOpenSessionId = oid();
const openRoomId = 'session_sprint1_open_room';
const futureRoomId = 'session_sprint1_future_room';
const adultOpenRoomId = 'session_sprint1_adult_open_room';

const guardianUser = { _id: guardianId, id: guardianId, name: 'أبو عمر', role: 'guardian', isActive: true };
const coGuardianUser = { _id: coGuardianId, id: coGuardianId, name: 'أم عمر', role: 'guardian', isActive: true };
const strangerGuardianUser = { _id: strangerGuardianId, id: strangerGuardianId, name: 'ولي أمر غير مرتبط', role: 'guardian', isActive: true };

const minorChild = {
  _id: minorChildId, id: minorChildId, name: 'عمر الصغير',
  email: `child.${guardianId}.abc123@family.wahywanamaa.local`,
  role: 'student', isActive: true, isManagedChild: true, managedByGuardian: guardianId,
  childLoginCode: 'WN-KID-ABC123', age: 8, gender: 'male',
  avatarPreset: 'rocket', currentLevel: 'beginner', preferredTrack: 'kids_foundation', circle: null,
};
const adultChild = {
  _id: adultChildId, id: adultChildId, name: 'يوسف البالغ',
  email: 'youssef.adult@example.com',
  role: 'student', isActive: true, isManagedChild: false, managedByGuardian: null,
  childLoginCode: null, age: 22, gender: 'male',
  avatarPreset: '', currentLevel: 'intermediate', preferredTrack: 'memorization', circle: null,
};

const usersById = new Map([
  [guardianId, guardianUser],
  [coGuardianId, coGuardianUser],
  [strangerGuardianId, strangerGuardianUser],
  [minorChildId, minorChild],
  [adultChildId, adultChild],
]);

const stubs = [];
function patch(target, key, impl) {
  stubs.push({ target, key, original: target[key] });
  target[key] = impl;
}

let server = null;
let baseUrl = '';
let liveSessionDoc = null;

async function reqJson(urlPath, user, { method = 'GET', body } = {}) {
  const token = generateAccessToken({ _id: user._id, id: user._id, role: user.role, name: user.name });
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

before(async () => {
  const now = Date.now();
  const makeTeacher = (name, phone) => ({
    _id: teacherProfileId,
    personalInfo: { fullName: name, ...(phone ? { phone } : {}) },
    media: { profilePhoto: '' },
    user: { _id: teacherUserId, name, ...(phone ? { phone } : {}), avatar: '' },
  });

  const openSession = {
    _id: openSessionId, student: minorChildId,
    attendance: [{ student: minorChildId, status: 'confirmed' }],
    status: 'accepted', type: 'regular', scheduledAt: new Date(now + 10 * 60 * 1000), duration: 45,
    circle: { _id: new mongoose.Types.ObjectId(), name: 'حلقة البراعم' },
    teacher: makeTeacher('الشيخ محمود', '+201099999999'),
  };
  const futureSession = {
    _id: futureSessionId, student: adultChildId,
    attendance: [{ student: adultChildId, status: 'pending' }],
    status: 'accepted', type: 'regular', scheduledAt: new Date(now + 4 * 60 * 60 * 1000), duration: 45,
    circle: null, teacher: makeTeacher('الشيخ أحمد', '+201088888888'),
  };
  const adultOpenSession = {
    _id: adultOpenSessionId, student: adultChildId,
    attendance: [{ student: adultChildId, status: 'confirmed' }],
    status: 'accepted', type: 'regular', scheduledAt: new Date(now + 10 * 60 * 1000), duration: 45,
    circle: null, teacher: makeTeacher('الشيخ أحمد'),
  };

  liveSessionDoc = {
    _id: oid(), roomId: openRoomId, session: openSessionId, title: 'حلقة البراعم', isLive: true, endedAt: null,
    classroomState: {
      mushaf: { page: 596, ayahKey: '93:1', displayMode: 'stream' },
      controls: { sessionEnded: false, allowHandRaise: true },
      activeGame: {
        roundId: 'round-1', status: 'active', prompt: 'ما حكم النون الساكنة في (من يعمل)؟',
        options: ['إدغام بغنة', 'إظهار حلقي'], correctAnswer: 'إدغام بغنة', submissions: [],
      },
      engagement: { totalStars: 5, listenerAlerts: [] },
    },
    markModified() {},
    async save() { return this; },
  };
  const adultLiveSessionDoc = {
    _id: oid(), roomId: adultOpenRoomId, session: adultOpenSessionId, title: 'حلقة الكبار',
    isLive: true, endedAt: null, classroomState: { controls: { sessionEnded: false } },
    markModified() {},
    async save() { return this; },
  };

  patch(User, 'findById', (id) => makeQuery(usersById.get(String(id)) || null));
  patch(User, 'findOne', (filter = {}) => makeQuery(filter._id ? (usersById.get(String(filter._id)) || null) : null));
  patch(User, 'find', (filter = {}) => makeQuery((filter._id?.$in || []).map((id) => usersById.get(String(id))).filter(Boolean)));

  patch(Guardian, 'findOne', (filter = {}) => {
    const uid = String(filter.user || '');
    const wantedChild = filter['children.student'] ? String(filter['children.student']) : '';
    const fullPerms = { viewAttendance: true, viewProgress: true, viewGrades: true };
    const configs = {
      [guardianId]: { id: 'g-primary', entries: [[minorChildId, minorChild, 'father'], [adultChildId, adultChild, 'father']] },
      [coGuardianId]: { id: 'g-co', entries: [[minorChildId, minorChild, 'mother']] },
      [strangerGuardianId]: { id: 'g-stranger', entries: [] },
    };
    const cfg = configs[uid];
    if (!cfg) return makeQuery(null, null);
    if (wantedChild && !cfg.entries.some(([id]) => id === wantedChild)) return makeQuery(null, null);
    const raw = { _id: cfg.id, user: uid, isActive: true, children: cfg.entries.map(([id, , rel]) => ({ student: id, relationship: rel, permissions: fullPerms })) };
    const pop = { _id: cfg.id, user: uid, isActive: true, children: cfg.entries.map(([, doc, rel]) => ({ student: doc, relationship: rel, permissions: fullPerms })) };
    return makeQuery(raw, pop);
  });
  patch(Guardian, 'exists', async (filter = {}) => {
    const uid = String(filter.user || '');
    const wanted = String(filter['children.student'] || '');
    if (uid === guardianId && [minorChildId, adultChildId].includes(wanted)) return { _id: 'g-primary' };
    if (uid === coGuardianId && wanted === minorChildId) return { _id: 'g-co' };
    return null;
  });

  patch(Session, 'find', (filter = {}) => makeQuery(filter.status === 'completed' ? [] : [openSession, futureSession]));
  patch(Session, 'findById', (id) => {
    const map = { [openSessionId]: openSession, [futureSessionId]: futureSession, [adultOpenSessionId]: adultOpenSession };
    return makeQuery(map[String(id)] || null);
  });
  patch(LiveSession, 'find', () => makeQuery([
    { session: openSessionId, roomId: openRoomId },
    { session: futureSessionId, roomId: futureRoomId },
  ]));
  patch(LiveSession, 'findOne', (filter = {}) => {
    if (filter.roomId === openRoomId || String(filter.session || '') === openSessionId) return makeQuery(liveSessionDoc);
    if (filter.roomId === adultOpenRoomId || String(filter.session || '') === adultOpenSessionId) return makeQuery(adultLiveSessionDoc);
    return makeQuery(null);
  });
  patch(TeacherTask, 'find', () => makeQuery([]));
  patch(TrialRequest, 'find', () => makeQuery([]));
  patch(StudentSubscription, 'find', () => makeQuery([]));
  patch(Notification, 'create', async (payload) => ({ _id: 'notif-live', ...payload }));
  patch(Notification, 'createAndSend', async (_userId, payload) => ({ _id: 'notif-live', ...payload }));

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const { target, key, original } of stubs.reverse()) target[key] = original;
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('GET /api/guardian/upcoming-sessions returns enriched child metadata, gated roomId, and zero PII leak', async () => {
  const { status, json: body } = await reqJson('/api/guardian/upcoming-sessions', guardianUser);
  assert.equal(status, 200);
  const raw = JSON.stringify(body);
  assert.equal(raw.includes('teacherPhone'), false);
  assert.equal(raw.includes('+201099999999'), false);
  assert.equal(raw.includes('@family.wahywanamaa.local'), false);
  assert.equal(body.sessions.length, 2);

  const openEntry = body.sessions.find((s) => String(s._id) === openSessionId);
  assert.equal(openEntry.roomId, openRoomId);
  assert.equal(openEntry.meetingLink, `/live/${openRoomId}`);
  assert.deepEqual(openEntry.child, {
    id: minorChildId, name: 'عمر الصغير', avatarPreset: 'rocket', isManagedChild: true, age: 8,
  });

  const futureEntry = body.sessions.find((s) => String(s._id) === futureSessionId);
  assert.equal(futureEntry.meetingLink, null);
  assert.equal(futureEntry.roomId, null);
  assert.deepEqual(futureEntry.child, {
    id: adultChildId, name: 'يوسف البالغ', avatarPreset: '', isManagedChild: false, age: 22,
  });
});

test('GET /api/guardian/family-overview returns canManageChild=true for owner and false for non-owner/adult', async () => {
  const owner = await reqJson('/api/guardian/family-overview', guardianUser);
  assert.equal(owner.status, 200);
  assert.equal(JSON.stringify(owner.json).includes('@family.wahywanamaa.local'), false);

  const ownerMinor = owner.json.children.find((c) => String(c.studentId) === minorChildId);
  const ownerAdult = owner.json.children.find((c) => String(c.studentId) === adultChildId);
  assert.equal(ownerMinor.canManageChild, true);
  assert.equal(ownerMinor.childLoginCode, 'WN-KID-ABC123');
  assert.equal(ownerAdult.canManageChild, false);
  assert.equal(ownerAdult.childLoginCode, null);

  const co = await reqJson('/api/guardian/family-overview', coGuardianUser);
  assert.equal(co.status, 200);
  const coMinor = co.json.children.find((c) => String(c.studentId) === minorChildId);
  assert.equal(coMinor.isManagedChild, true);
  assert.equal(coMinor.canManageChild, false);
  assert.equal(coMinor.childLoginCode, null);
});

test('Live classroom ?asStudent= safeguarding covers /state, /listener-bell, /game-answer, and /token', async () => {
  const minorState = await reqJson(`/api/live/sessions/${openRoomId}/state?asStudent=${encodeURIComponent(minorChildId)}`, guardianUser);
  assert.equal(minorState.status, 200);
  assert.equal(minorState.json.permissions.role, 'student');
  assert.equal(minorState.json.permissions.isObserver, false);
  assert.equal(minorState.json.permissions.isChildParticipant, true);
  assert.equal(minorState.json.permissions.studentId, minorChildId);

  const adultState = await reqJson(`/api/live/sessions/${openRoomId}/state?asStudent=${encodeURIComponent(adultChildId)}`, guardianUser);
  assert.equal(adultState.status, 403);
  assert.equal(adultState.json.code, 'CHILD_PARTICIPANT_ADULT_NOT_ALLOWED');

  const strangerState = await reqJson(`/api/live/sessions/${openRoomId}/state?asStudent=${encodeURIComponent(minorChildId)}`, strangerGuardianUser);
  assert.equal(strangerState.status, 403);
  assert.equal(strangerState.json.code, 'CHILD_NOT_LINKED');

  const bell = await reqJson(`/api/live/sessions/${openRoomId}/listener-bell?asStudent=${encodeURIComponent(minorChildId)}`, guardianUser, {
    method: 'POST', body: { page: 596, ayahKey: '93:1', asStudent: minorChildId },
  });
  assert.equal(bell.status, 201);
  assert.equal(bell.json.alert.studentId, minorChildId);

  const game = await reqJson(`/api/live/sessions/${openRoomId}/game-answer?asStudent=${encodeURIComponent(minorChildId)}`, guardianUser, {
    method: 'POST', body: { answer: 'إدغام بغنة', asStudent: minorChildId },
  });
  assert.equal(game.status, 201);
  assert.equal(game.json.submission.isCorrect, true);
  assert.ok(liveSessionDoc.classroomState.activeGame.submissions.some((s) => s.studentId === minorChildId));
  assert.ok((liveSessionDoc.classroomState.engagement.studentStars?.[minorChildId] || 0) > 0);

  const minorTok = await reqJson('/api/live/token', guardianUser, {
    method: 'POST', body: { roomName: openRoomId, mode: 'child_participant', studentId: minorChildId },
  });
  assert.equal(minorTok.status, 200);
  assert.ok(typeof minorTok.json.token === 'string' && minorTok.json.token.length > 20);
  assert.equal(minorTok.json.permissions.isChildParticipant, true);
  assert.equal(minorTok.json.permissions.isObserver, false);
  assert.equal(minorTok.json.permissions.studentId, minorChildId);

  const adultTok = await reqJson('/api/live/token', guardianUser, {
    method: 'POST', body: { roomName: adultOpenRoomId, mode: 'child_participant', studentId: adultChildId },
  });
  assert.equal(adultTok.status, 403);
  assert.equal(adultTok.json.code, 'CHILD_PARTICIPANT_ADULT_NOT_ALLOWED');

  const strangerTok = await reqJson('/api/live/token', strangerGuardianUser, {
    method: 'POST', body: { roomName: openRoomId, mode: 'child_participant', studentId: minorChildId },
  });
  assert.equal(strangerTok.status, 403);
  assert.equal(strangerTok.json.code, 'CHILD_NOT_LINKED');
});
