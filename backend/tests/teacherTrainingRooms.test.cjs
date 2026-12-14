'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'development';
process.env.LIVEKIT_API_KEY = 'qa-training-livekit-key';
process.env.LIVEKIT_API_SECRET = 'qa-training-livekit-secret-abcdefghijklmnopqrstuvwxyz';
process.env.LIVEKIT_URL = 'wss://qa.example.livekit.cloud';

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const LiveSession = require('../models/LiveSession');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');

const originalReadyState = mongoose.connection.readyState;

const oid = () => new mongoose.Types.ObjectId().toString();
const ids = {
  admin: oid(),
  approvedTeacherUser: oid(),
  approvedTeacher: oid(),
  pendingTeacherUser: oid(),
  pendingTeacher: oid(),
  underReviewTeacherUser: oid(),
  underReviewTeacher: oid(),
  rejectedTeacherUser: oid(),
  rejectedTeacher: oid(),
  suspendedTeacherUser: oid(),
  suspendedTeacher: oid(),
  studentUser: oid(),
};

const PASSWORD_PLAIN = 'TrainMe#2026!';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD_PLAIN, 4);

const usersById = {
  [ids.admin]: {
    _id: ids.admin,
    id: ids.admin,
    name: 'مدير الأكاديمية',
    email: 'admin@training.test',
    phone: '+201000000001',
    role: 'admin',
    isActive: true,
    refreshTokenVersion: 0,
    password: PASSWORD_HASH,
  },
  [ids.approvedTeacherUser]: {
    _id: ids.approvedTeacherUser,
    id: ids.approvedTeacherUser,
    name: 'الشيخ أحمد المعتمد',
    email: 'approved@training.test',
    phone: '+201000000002',
    role: 'teacher',
    isActive: true,
    refreshTokenVersion: 0,
    pushToken: 'ExponentPushToken[approved-teacher-qa-token]',
    password: PASSWORD_HASH,
  },
  [ids.pendingTeacherUser]: {
    _id: ids.pendingTeacherUser,
    id: ids.pendingTeacherUser,
    name: 'الشيخ يوسف قيد الاعتماد',
    email: 'pending@training.test',
    phone: '+201000000003',
    role: 'teacher',
    isActive: true,
    refreshTokenVersion: 0,
    password: PASSWORD_HASH,
  },
  [ids.underReviewTeacherUser]: {
    _id: ids.underReviewTeacherUser,
    id: ids.underReviewTeacherUser,
    name: 'الشيخ عمر قيد المراجعة',
    email: 'underreview@training.test',
    phone: '+201000000004',
    role: 'teacher',
    isActive: true,
    refreshTokenVersion: 0,
    password: PASSWORD_HASH,
  },
  [ids.rejectedTeacherUser]: {
    _id: ids.rejectedTeacherUser,
    id: ids.rejectedTeacherUser,
    name: 'معلم مرفوض',
    email: 'rejected@training.test',
    phone: '+201000000005',
    role: 'teacher',
    isActive: true,
    refreshTokenVersion: 0,
    password: PASSWORD_HASH,
  },
  [ids.suspendedTeacherUser]: {
    _id: ids.suspendedTeacherUser,
    id: ids.suspendedTeacherUser,
    name: 'معلم موقوف',
    email: 'suspended@training.test',
    phone: '+201000000006',
    role: 'teacher',
    isActive: true,
    refreshTokenVersion: 0,
    password: PASSWORD_HASH,
  },
  [ids.studentUser]: {
    _id: ids.studentUser,
    id: ids.studentUser,
    name: 'طالب عادي',
    email: 'student@training.test',
    phone: '+201000000007',
    role: 'student',
    isActive: true,
    refreshTokenVersion: 0,
    password: PASSWORD_HASH,
  },
};

const teachersByUserId = {
  [ids.approvedTeacherUser]: {
    _id: ids.approvedTeacher,
    user: ids.approvedTeacherUser,
    status: 'approved',
    isVerified: true,
    personalInfo: { fullName: 'الشيخ أحمد المعتمد' },
  },
  [ids.pendingTeacherUser]: {
    _id: ids.pendingTeacher,
    user: ids.pendingTeacherUser,
    status: 'pending',
    personalInfo: { fullName: 'الشيخ يوسف قيد الاعتماد' },
  },
  [ids.underReviewTeacherUser]: {
    _id: ids.underReviewTeacher,
    user: ids.underReviewTeacherUser,
    status: 'under-review',
    personalInfo: { fullName: 'الشيخ عمر قيد المراجعة' },
  },
  [ids.rejectedTeacherUser]: {
    _id: ids.rejectedTeacher,
    user: ids.rejectedTeacherUser,
    status: 'rejected',
    personalInfo: { fullName: 'معلم مرفوض' },
  },
  [ids.suspendedTeacherUser]: {
    _id: ids.suspendedTeacher,
    user: ids.suspendedTeacherUser,
    status: 'suspended',
    personalInfo: { fullName: 'معلم موقوف' },
  },
};

const liveSessionsByRoomId = new Map();
const auditLogs = [];
const sentNotifications = [];
const activeLessonSessions = [
  {
    _id: oid(),
    teacher: ids.approvedTeacher,
    status: 'accepted',
    scheduledAt: new Date(Date.now() - 5 * 60 * 1000),
    duration: 60,
  },
];

function makeDoc(raw) {
  const doc = {
    _id: raw._id || oid(),
    createdAt: raw.createdAt || new Date(),
    classroomAuditLog: raw.classroomAuditLog || [],
    ...raw,
    markModified() {},
    toObject() {
      const copy = { ...this };
      delete copy.save;
      delete copy.deleteOne;
      delete copy.markModified;
      delete copy.toObject;
      return copy;
    },
    async save() {
      liveSessionsByRoomId.set(this.roomId, this);
      return this;
    },
    async deleteOne() {
      liveSessionsByRoomId.delete(this.roomId);
      return { deletedCount: 1 };
    },
  };
  return doc;
}

function makeQuery(value) {
  const q = {
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(value); },
    catch(fn) { return Promise.resolve(value).catch(fn); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return q;
}

const orig = {
  UserFindById: User.findById,
  UserFindOne: User.findOne,
  UserFind: User.find,
  TeacherFindOne: Teacher.findOne,
  TeacherFindById: Teacher.findById,
  TeacherFind: Teacher.find,
  TeacherUpdateOne: Teacher.updateOne,
  SessionFind: Session.find,
  LiveCreate: LiveSession.create,
  LiveFindOne: LiveSession.findOne,
  LiveFind: LiveSession.find,
  LiveUpdateOne: LiveSession.updateOne,
  AuditCreate: AdminAuditLog.create,
  NotificationInsertMany: Notification.insertMany,
  NotificationCreateAndSend: Notification.createAndSend,
};

User.findById = (id) => makeQuery(usersById[String(id)] || null);
User.findOne = (filter = {}) => {
  const all = Object.values(usersById);
  if (Array.isArray(filter.$or)) {
    const found = all.find((u) =>
      filter.$or.some((cond) =>
        (cond.email && u.email === cond.email) || (cond.phone && u.phone === cond.phone)
      )
    );
    return makeQuery(found || null);
  }
  if (filter.email) {
    return makeQuery(all.find((u) => u.email === filter.email) || null);
  }
  return makeQuery(null);
};
User.find = (filter = {}) => {
  let all = Object.values(usersById);
  if (filter._id && Array.isArray(filter._id.$in)) {
    const idSet = new Set(filter._id.$in.map(String));
    all = all.filter((u) => idSet.has(String(u._id)));
  }
  return makeQuery(all);
};

Teacher.findOne = (filter = {}) => {
  if (filter.user) return makeQuery(teachersByUserId[String(filter.user)] || null);
  return makeQuery(null);
};
Teacher.findById = (id) => {
  const match = Object.values(teachersByUserId).find((t) => String(t._id) === String(id));
  return makeQuery(match || null);
};
Teacher.find = (filter = {}) => {
  let all = Object.values(teachersByUserId);
  if (Array.isArray(filter.$or)) {
    const idSet = new Set();
    for (const cond of filter.$or) {
      if (cond._id && Array.isArray(cond._id.$in)) cond._id.$in.forEach((v) => idSet.add(String(v)));
      if (cond.user && Array.isArray(cond.user.$in)) cond.user.$in.forEach((v) => idSet.add(String(v)));
    }
    all = all.filter((t) => idSet.has(String(t._id)) || idSet.has(String(t.user)));
  }
  if (filter.status && Array.isArray(filter.status.$in)) {
    all = all.filter((t) => filter.status.$in.includes(t.status));
  }
  return makeQuery(all);
};
Teacher.updateOne = async (filter = {}, update = {}) => {
  const target = Object.values(teachersByUserId).find(
    (t) => (filter._id && String(t._id) === String(filter._id)) || (filter.user && String(t.user) === String(filter.user))
  );
  if (!target) return { acknowledged: true, modifiedCount: 0 };
  target.onboardingTraining = target.onboardingTraining || { status: 'not_started', attendedCount: 0 };
  if (update.$inc?.['onboardingTraining.attendedCount']) {
    target.onboardingTraining.attendedCount = Number(target.onboardingTraining.attendedCount || 0) + Number(update.$inc['onboardingTraining.attendedCount']);
  }
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      if (k.startsWith('onboardingTraining.')) {
        const sub = k.slice('onboardingTraining.'.length);
        target.onboardingTraining[sub] = v;
      } else {
        target[k] = v;
      }
    }
  }
  return { acknowledged: true, modifiedCount: 1 };
};
Session.find = () => makeQuery(activeLessonSessions);

LiveSession.create = async (payload) => {
  // Sparse unique index guard: training rooms must NEVER store session: null
  assert.equal(payload.session, undefined, 'teacher_training LiveSession must omit session (never null)');
  const doc = makeDoc(payload);
  liveSessionsByRoomId.set(doc.roomId, doc);
  return doc;
};

LiveSession.findOne = (filter = {}) => {
  if (filter.roomId) {
    const doc = liveSessionsByRoomId.get(String(filter.roomId)) || null;
    if (doc && filter.kind && doc.kind !== filter.kind) return makeQuery(null);
    return makeQuery(doc);
  }
  return makeQuery(null);
};

LiveSession.find = (filter = {}) => {
  const items = Array.from(liveSessionsByRoomId.values()).filter((doc) => {
    if (filter.kind && doc.kind !== filter.kind) return false;
    if (filter.isLive !== undefined && Boolean(doc.isLive) !== Boolean(filter.isLive)) return false;
    if (filter.endedAt === null && doc.endedAt) return false;
    if (Array.isArray(filter.$or)) {
      const matchedOr = filter.$or.some((cond) => {
        if (cond['training.invitedTeachers.user']) {
          const target = String(cond['training.invitedTeachers.user']);
          return (doc.training?.invitedTeachers || []).some((i) => String(i.user) === target);
        }
        if (cond['training.participants.user']) {
          const target = String(cond['training.participants.user']);
          return (doc.training?.participants || []).some((p) => String(p.user) === target);
        }
        return false;
      });
      if (!matchedOr) return false;
    }
    return true;
  });
  return makeQuery(items);
};

LiveSession.updateOne = async (filter = {}, update = {}) => {
  const doc = filter.roomId
    ? liveSessionsByRoomId.get(String(filter.roomId))
    : Array.from(liveSessionsByRoomId.values()).find((d) => String(d._id) === String(filter._id));
  if (!doc) return { acknowledged: true, modifiedCount: 0 };
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      doc[k] = v;
    }
  }
  return { acknowledged: true, modifiedCount: 1 };
};

AdminAuditLog.create = async (doc) => {
  auditLogs.push(doc);
  return doc;
};
Notification.insertMany = async (docs) => docs;
Notification.createAndSend = async (userId, payload) => {
  sentNotifications.push({ userId: String(userId), ...payload });
  return { _id: oid(), userId, ...payload };
};

delete require.cache[require.resolve('../routes/live')];
const liveRouter = require('../routes/live');
const { generateAccessToken } = require('../middleware/auth');

mongoose.connection.readyState = 1;

function tokenFor(userId) {
  const u = usersById[userId];
  return generateAccessToken({ id: u._id, email: u.email, role: u.role, tv: u.refreshTokenVersion || 0 });
}

async function reqJson(base, method, path, { token = '', invite = '', body = undefined } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (invite) headers['X-Room-Invite'] = invite;

  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

test('Instant Teacher Onboarding Training Room: creation, eligibility, scoped JWT, sandbox, Practice Host handoff, invite rotation, and termination', async (t) => {
  const app = express();
  app.use(express.json());
  app.use('/api/live', liveRouter);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    User.findById = orig.UserFindById;
    User.findOne = orig.UserFindOne;
    User.find = orig.UserFind;
    Teacher.findOne = orig.TeacherFindOne;
    Teacher.findById = orig.TeacherFindById;
    Teacher.find = orig.TeacherFind;
    Teacher.updateOne = orig.TeacherUpdateOne;
    Session.find = orig.SessionFind;
    LiveSession.create = orig.LiveCreate;
    LiveSession.findOne = orig.LiveFindOne;
    LiveSession.find = orig.LiveFind;
    LiveSession.updateOne = orig.LiveUpdateOne;
    AdminAuditLog.create = orig.AuditCreate;
    Notification.insertMany = orig.NotificationInsertMany;
    Notification.createAndSend = orig.NotificationCreateAndSend;
    mongoose.connection.readyState = originalReadyState;
  });

  const adminToken = tokenFor(ids.admin);
  const approvedToken = tokenFor(ids.approvedTeacherUser);
  const studentToken = tokenFor(ids.studentUser);

  // 1. Non-admin cannot create an instant training room
  const teacherCreate = await reqJson(base, 'POST', '/api/live/training/rooms', {
    token: approvedToken,
    body: { title: 'محاولة غير مصرح بها' },
  });
  assert.equal(teacherCreate.status, 403);

  // 2. Admin creates an instant training room (no pre-scheduled session, inviteHash stripped)
  const created = await reqJson(base, 'POST', '/api/live/training/rooms', {
    token: adminToken,
    body: { title: 'تأهيل دفعة المعلمين الجدد', expiresHours: 6, maxParticipants: 15 },
  });
  assert.equal(created.status, 201);
  assert.match(created.data.roomId, /^training_[a-f0-9]+$/);
  assert.ok(created.data.inviteToken && created.data.inviteToken.length >= 20);
  assert.equal(created.data.room.kind, 'teacher_training');
  assert.equal(created.data.room.training.inviteHash, undefined, 'inviteHash must never leak in API responses');

  const roomId = created.data.roomId;
  const invite1 = created.data.inviteToken;

  // Create a second training room to prove room-scoped JWT isolation
  const created2 = await reqJson(base, 'POST', '/api/live/training/rooms', {
    token: adminToken,
    body: { title: 'غرفة تدريب ثانية' },
  });
  assert.equal(created2.status, 201);
  const room2Id = created2.data.roomId;
  const room2Invite = created2.data.inviteToken;

  // 3. Invite verification endpoint
  const goodInfo = await reqJson(
    base,
    'GET',
    `/api/live/training/invite-info?roomId=${encodeURIComponent(roomId)}&invite=${encodeURIComponent(invite1)}`
  );
  assert.equal(goodInfo.status, 200);
  assert.equal(goodInfo.data.valid, true);
  assert.equal(goodInfo.data.title, 'تأهيل دفعة المعلمين الجدد');

  const badInfo = await reqJson(
    base,
    'GET',
    `/api/live/training/invite-info?roomId=${encodeURIComponent(roomId)}&invite=tampered_token_xyz`
  );
  assert.equal(badInfo.status, 403);

  // 4. Student, rejected teacher, and suspended teacher are strictly rejected
  const studentJoin = await reqJson(base, 'POST', '/api/live/training/join', {
    token: studentToken,
    body: { roomId, invite: invite1 },
  });
  assert.equal(studentJoin.status, 403);
  assert.equal(studentJoin.data.code, 'TRAINING_ROOM_TEACHERS_ONLY');

  const rejectedJoin = await reqJson(base, 'POST', '/api/live/training/join', {
    body: { roomId, invite: invite1, identifier: 'rejected@training.test', password: PASSWORD_PLAIN },
  });
  assert.equal(rejectedJoin.status, 403);
  assert.equal(rejectedJoin.data.code, 'TEACHER_NOT_ELIGIBLE_FOR_TRAINING');

  const suspendedJoin = await reqJson(base, 'POST', '/api/live/training/join', {
    body: { roomId, invite: invite1, identifier: 'suspended@training.test', password: PASSWORD_PLAIN },
  });
  assert.equal(suspendedJoin.status, 403);
  assert.equal(suspendedJoin.data.code, 'TEACHER_NOT_ELIGIBLE_FOR_TRAINING');

  // 5. Pending teacher joins via credentials + valid invite and gets a room-scoped trainingToken
  const pendingJoin = await reqJson(base, 'POST', '/api/live/training/join', {
    body: { roomId, invite: invite1, identifier: 'pending@training.test', password: PASSWORD_PLAIN },
  });
  assert.equal(pendingJoin.status, 200);
  assert.equal(pendingJoin.data.ok, true);
  assert.equal(pendingJoin.data.isSuperHost, false);
  assert.ok(pendingJoin.data.trainingToken);
  assert.equal(pendingJoin.data.user.teacherStatus, 'pending');
  const pendingTrainingToken = pendingJoin.data.trainingToken;

  // Approved teacher joins via standard Bearer token + invite
  const approvedJoin = await reqJson(base, 'POST', '/api/live/training/join', {
    token: approvedToken,
    body: { roomId, invite: invite1 },
  });
  assert.equal(approvedJoin.status, 200);
  assert.equal(approvedJoin.data.user.teacherStatus, 'approved');

  // 6. Room-scoped JWT isolation: pendingTrainingToken for room1 CANNOT open room2
  const crossRoomState = await reqJson(base, 'GET', `/api/live/sessions/${room2Id}/state`, {
    token: pendingTrainingToken,
    invite: room2Invite,
  });
  assert.equal(crossRoomState.status, 403);
  assert.equal(crossRoomState.data.code, 'TRAINING_TOKEN_ROOM_MISMATCH');

  // 7. Pending trainee reads /state BEFORE handoff:
  //    - isHost=false, canEndRoom=false, role='student'
  //    - capabilities.canPublishMic=true (proving trainee is NOT zeroed out by non-host default!)
  const traineeStateBefore = await reqJson(base, 'GET', `/api/live/sessions/${roomId}/state`, {
    token: pendingTrainingToken,
  });
  assert.equal(traineeStateBefore.status, 200);
  assert.equal(traineeStateBefore.data.permissions.isHost, false);
  assert.equal(traineeStateBefore.data.permissions.canEndRoom, false);
  assert.equal(traineeStateBefore.data.permissions.role, 'student');
  assert.equal(traineeStateBefore.data.permissions.isTrainingRoom, true);
  assert.equal(traineeStateBefore.data.classroomState.capabilities.canPublishMic, true);
  assert.equal(traineeStateBefore.data.permissions.canPublishMic, true);

  // Pending trainee can trigger student interactive sandbox (/hand-raise), but CANNOT mutate host /state
  const sandboxHandRaise = await reqJson(base, 'POST', `/api/live/sessions/${roomId}/hand-raise`, {
    token: pendingTrainingToken,
    body: { raised: true },
  });
  assert.equal(sandboxHandRaise.status, 200);

  const traineePatchBlocked = await reqJson(base, 'PATCH', `/api/live/sessions/${roomId}/state`, {
    token: pendingTrainingToken,
    body: { mushaf: { page: 562 } },
  });
  assert.equal(traineePatchBlocked.status, 403);

  // 8. Practice Host handoff: non-admin rejected, Admin succeeds
  const unauthorizedHandoff = await reqJson(base, 'POST', `/api/live/sessions/${roomId}/training/practice-host`, {
    token: approvedToken,
    body: { userId: ids.pendingTeacherUser },
  });
  assert.equal(unauthorizedHandoff.status, 403);

  const handoff = await reqJson(base, 'POST', `/api/live/sessions/${roomId}/training/practice-host`, {
    token: adminToken,
    body: { userId: ids.pendingTeacherUser },
  });
  assert.equal(handoff.status, 200);
  assert.equal(handoff.data.practiceHostId, ids.pendingTeacherUser);

  // Pending teacher now sees isHost=true, isPracticeHost=true, canEndRoom=false
  const traineeStateAfter = await reqJson(base, 'GET', `/api/live/sessions/${roomId}/state`, {
    token: pendingTrainingToken,
  });
  assert.equal(traineeStateAfter.status, 200);
  assert.equal(traineeStateAfter.data.permissions.isHost, true);
  assert.equal(traineeStateAfter.data.permissions.isPracticeHost, true);
  assert.equal(traineeStateAfter.data.permissions.isSuperHost, false);
  assert.equal(traineeStateAfter.data.permissions.canEndRoom, false);

  // Practice Host CAN now control the Mushaf state
  const practiceHostPatch = await reqJson(base, 'PATCH', `/api/live/sessions/${roomId}/state`, {
    token: pendingTrainingToken,
    body: { mushaf: { page: 562 } },
  });
  assert.equal(practiceHostPatch.status, 200);
  assert.equal(practiceHostPatch.data.classroomState.mushaf.page, 562);

  // Practice Host CANNOT end the room via /end OR via PATCH controls.sessionEnded OR remove participants
  const practiceEndAttempt = await reqJson(base, 'POST', `/api/live/sessions/${roomId}/end`, {
    token: pendingTrainingToken,
  });
  assert.equal(practiceEndAttempt.status, 403);

  const practiceRemoveAttempt = await reqJson(
    base,
    'POST',
    `/api/live/sessions/${roomId}/participants/student:${ids.approvedTeacherUser}/remove`,
    { token: pendingTrainingToken }
  );
  assert.equal(practiceRemoveAttempt.status, 403);

  // 9. Admin rotates invite link -> old invite is immediately rejected, new invite works
  const rotated = await reqJson(base, 'POST', `/api/live/sessions/${roomId}/training/rotate-invite`, {
    token: adminToken,
    body: { expiresHours: 4 },
  });
  assert.equal(rotated.status, 200);
  const invite2 = rotated.data.inviteToken;
  assert.notEqual(invite2, invite1);

  const oldInviteRejected = await reqJson(base, 'POST', '/api/live/training/join', {
    body: { roomId, invite: invite1, identifier: 'underreview@training.test', password: PASSWORD_PLAIN },
  });
  assert.equal(oldInviteRejected.status, 403);
  assert.equal(oldInviteRejected.data.code, 'INVALID_TRAINING_INVITE');

  const newInviteAccepted = await reqJson(base, 'POST', '/api/live/training/join', {
    body: { roomId, invite: invite2, identifier: 'underreview@training.test', password: PASSWORD_PLAIN },
  });
  assert.equal(newInviteAccepted.status, 200);
  assert.equal(newInviteAccepted.data.user.teacherStatus, 'under-review');

  // 10. Admin ends the training room -> subsequent /join returns 410 SESSION_ENDED
  const adminEnd = await reqJson(base, 'POST', `/api/live/sessions/${roomId}/end`, {
    token: adminToken,
  });
  assert.equal(adminEnd.status, 200);
  assert.equal(adminEnd.data.sessionEnded, true);

  const joinAfterEnd = await reqJson(base, 'POST', '/api/live/training/join', {
    body: { roomId, invite: invite2, identifier: 'pending@training.test', password: PASSWORD_PLAIN },
  });
  assert.equal(joinAfterEnd.status, 410);
  assert.equal(joinAfterEnd.data.code, 'SESSION_ENDED');

  // 11. Admin Smart Teacher Picker (/training/candidates): RBAC + busy-session radar + zero raw pushToken leak
  const teacherCandDenied = await reqJson(base, 'GET', '/api/live/training/candidates', { token: approvedToken });
  assert.equal(teacherCandDenied.status, 403);

  const candRes = await reqJson(base, 'GET', '/api/live/training/candidates', { token: adminToken });
  assert.equal(candRes.status, 200);
  assert.equal(candRes.data.candidates.length, 3, 'Only approved, pending, under-review teachers returned');
  const approvedCand = candRes.data.candidates.find((c) => c.userId === ids.approvedTeacherUser);
  assert.ok(approvedCand);
  assert.equal(approvedCand.hasPushToken, true);
  assert.equal(approvedCand.pushToken, undefined, 'Raw pushToken must NEVER leak in candidates response');
  assert.equal(approvedCand.isInLiveSessionNow, true, 'Active overlapping lesson flagged');

  // 12. Create room with explicitly picked teacher + startsInMinutes=15 -> sends Push + appears in /my-invites
  sentNotifications.length = 0;
  const summonedRoomRes = await reqJson(base, 'POST', '/api/live/training/rooms', {
    token: adminToken,
    body: {
      title: 'تدريب فوري باستدعاء مباشر',
      startsInMinutes: 15,
      notifyTeacherIds: [ids.approvedTeacherUser],
    },
  });
  assert.equal(summonedRoomRes.status, 201);
  assert.equal(summonedRoomRes.data.notifiedCount, 1);
  assert.equal(summonedRoomRes.data.pushSentCount, 1);
  assert.ok(summonedRoomRes.data.scheduledStartAt);
  assert.equal(sentNotifications.length, 1);
  assert.equal(sentNotifications[0].userId, ids.approvedTeacherUser);
  const summonRoomId = summonedRoomRes.data.roomId;

  // Invited approved teacher sees the live invite on /my-invites (zero inviteHash leak)
  const myInvites = await reqJson(base, 'GET', '/api/live/training/my-invites', { token: approvedToken });
  assert.equal(myInvites.status, 200);
  const foundInv = myInvites.data.invites.find((i) => i.roomId === summonRoomId);
  assert.ok(foundInv);
  assert.equal(foundInv.rsvpStatus, 'pending');
  assert.equal(foundInv.inviteHash, undefined);

  // Explicitly invited approved teacher can RSVP & enter /state with NO ?invite= query string (1-tap Live Banner!)
  const rsvpRes = await reqJson(base, 'POST', `/api/live/sessions/${summonRoomId}/training/rsvp`, {
    token: approvedToken,
    body: { status: 'accepted' },
  });
  assert.equal(rsvpRes.status, 200);
  assert.equal(rsvpRes.data.rsvpStatus, 'accepted');

  const directBannerState = await reqJson(base, 'GET', `/api/live/sessions/${summonRoomId}/state`, {
    token: approvedToken,
  });
  assert.equal(directBannerState.status, 200);
  assert.equal(directBannerState.data.permissions.isTrainingRoom, true);
  assert.ok(
    (directBannerState.data.sessionContext?.roster || []).some(
      (p) => p.userId === ids.approvedTeacherUser
    ),
    '1-tap direct banner entry via GET /state must immediately register teacher attendance'
  );
  const directInvStatus = (directBannerState.data.sessionContext?.invitedTeachers || []).find(
    (i) => i.userId === ids.approvedTeacherUser
  );
  assert.equal(directInvStatus?.joined, true);

  // Uninvited pending teacher CANNOT access without invite token
  const pendingAccessToken = tokenFor(ids.pendingTeacherUser);
  const uninvitedState = await reqJson(base, 'GET', `/api/live/sessions/${summonRoomId}/state`, {
    token: pendingAccessToken,
  });
  assert.equal(uninvitedState.status, 403);

  // 13. In-Room Summon + 60s Reminder Cooldown
  const summonInRoom = await reqJson(base, 'POST', `/api/live/sessions/${summonRoomId}/training/invite-teachers`, {
    token: adminToken,
    body: { teacherIds: [ids.pendingTeacherUser, ids.approvedTeacherUser], remindExisting: true },
  });
  assert.equal(summonInRoom.status, 200);
  assert.equal(summonInRoom.data.notifiedCount, 1, 'Pending teacher summoned; approved teacher skipped by 60s cooldown');
  assert.equal(summonInRoom.data.skippedCooldown, 1);

  // 14. Admin evaluates trainee practical readiness -> persists on Teacher.onboardingTraining
  const teacherEvalDenied = await reqJson(base, 'POST', `/api/live/sessions/${summonRoomId}/training/readiness`, {
    token: approvedToken,
    body: { userId: ids.approvedTeacherUser, status: 'ready' },
  });
  assert.equal(teacherEvalDenied.status, 403);

  const readinessOk = await reqJson(base, 'POST', `/api/live/sessions/${summonRoomId}/training/readiness`, {
    token: adminToken,
    body: { userId: ids.approvedTeacherUser, status: 'ready', note: 'أداء ممتاز على المصحف والسبورة' },
  });
  assert.equal(readinessOk.status, 200);
  assert.equal(teachersByUserId[ids.approvedTeacherUser].onboardingTraining.status, 'ready');
  assert.ok(teachersByUserId[ids.approvedTeacherUser].onboardingTraining.completedAt);
});

test('UX & P0 Regression Guards: Practice Host handlers, Hifz Veil anti-spoiler, Mobile WebView end bridge, and Arabic badge stripping', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { pathToFileURL } = require('node:url');
  const repoRoot = path.resolve(__dirname, '../..');

  // 1. Arabic person badge strips em-dash role suffixes & parenthetical status tags cleanly
  const contentMod = await import(
    pathToFileURL(path.join(repoRoot, 'src/components/classroom/classroomQuranContent.js')).href
  );
  assert.deepEqual(contentMod.extractArabicPersonBadge('أ. حسام — مدير الأكاديمية'), {
    initial: 'ح',
    shortName: 'حسام',
  });
  assert.deepEqual(contentMod.extractArabicPersonBadge('الشيخ يوسف (قيد الاعتماد)'), {
    initial: 'ي',
    shortName: 'الشيخ يوسف',
  });

  // 2. SyncedMushaf prevents revealing veiled Hifz words via student pointer
  const mushafSrc = fs.readFileSync(path.join(repoRoot, 'src/components/classroom/SyncedMushaf.jsx'), 'utf8');
  assert.match(mushafSrc, /isVeiledForLearner/);
  assert.doesNotMatch(mushafSrc, /🫣/);

  // 3. LiveRoom P0 guards: student hand toggle uses uiIsHost, Practice Host handlers use canManageRoom,
  //    confirmEndTraining protects Director from accidental end, and WWN_SESSION_ENDED fires before training exit
  const liveRoomSrc = fs.readFileSync(path.join(repoRoot, 'src/pages/LiveRoom/LiveRoom.jsx'), 'utf8');
  assert.match(liveRoomSrc, /if \(isObserver \|\| uiIsHost\) return;/);
  assert.match(liveRoomSrc, /if \(!canManageRoom\) return;/);
  assert.match(liveRoomSrc, /setConfirmEndTraining\(true\)/);
  assert.match(liveRoomSrc, /WWN_TRAINING_TICKET/);
  const webviewBridgeIdx = liveRoomSrc.indexOf("type: 'WWN_SESSION_ENDED'");
  const trainingWrapUpIdx = liveRoomSrc.indexOf("reason: 'ended'");
  assert.ok(webviewBridgeIdx > 0 && trainingWrapUpIdx > webviewBridgeIdx, 'WWN_SESSION_ENDED must post before web training wrap-up');

  // 4. All 9 locales have zero 🫣 missing-glyph emojis
  for (const loc of ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']) {
    const locSrc = fs.readFileSync(path.join(repoRoot, `src/i18n/${loc}.js`), 'utf8');
    assert.doesNotMatch(locSrc, /🫣/, `Found missing-glyph emoji in src/i18n/${loc}.js`);
  }

  // 5. Teacher review dossier serializer must expose onboardingTraining readiness badge data
  const teachersRouteSrc = fs.readFileSync(path.join(repoRoot, 'backend/routes/teachers.js'), 'utf8');
  assert.ok(
    teachersRouteSrc.includes('onboardingTraining: raw.onboardingTraining'),
    'teacherDossierPayload must expose onboardingTraining for TeacherReviewDossier readiness badge'
  );

  // 6. Mobile WebView LiveRoom infinite-loading regression guards (Teacher + Student apps + Web Auth/LiveRoom)
  for (const relPath of [
    'mobile/teacher-app/app/live/[roomId].tsx',
    'mobile/student-app/app/live/[roomId].tsx',
  ]) {
    const src = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
    assert.doesNotMatch(
      src,
      /Promise\.allSettled\(\[\s*Audio\.requestPermissionsAsync/,
      `${relPath} must NOT run Audio/Camera/PermissionsAndroid concurrently (causes Android Activity permission deadlock)`
    );
    assert.match(src, /finally\s*\{[\s\S]*?setReady\(true\)/, `${relPath} must always call setReady(true) in finally`);
    assert.match(src, /onLoadEnd=/, `${relPath} must force-deliver mobile token and clear webLoading on WebView onLoadEnd`);
    assert.match(src, /WWN_ROOM_READY/, `${relPath} must clear loading overlay when web LiveRoom posts WWN_ROOM_READY`);
  }
  const webAuthSrc = fs.readFileSync(path.join(repoRoot, 'src/hooks/useAuth.jsx'), 'utf8');
  assert.match(webAuthSrc, /wwn:mobile-token/, 'Web AuthProvider must re-hydrate user when native WebView injects wwn:mobile-token');
  assert.match(liveRoomSrc, /WWN_ROOM_READY/, 'Web LiveRoom must post WWN_ROOM_READY to native WebView');
  assert.match(liveRoomSrc, /new AbortController\(\)/, 'Web LiveRoom bootstrap must enforce AbortController timeout');
});
