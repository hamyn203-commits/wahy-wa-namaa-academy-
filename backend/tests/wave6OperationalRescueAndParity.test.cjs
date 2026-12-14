'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-wave6-operational-rescue-parity-12345';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const Guardian = require('../models/Guardian');
const Notification = require('../models/Notification');

// Require routes BEFORE mutating mongoose.connection.readyState
const sessionsRouter = require('../routes/sessions');
const teacherDashboardRouter = require('../routes/teacherDashboard');
const trialsRouter = require('../routes/trials');

function oid() {
  return new mongoose.Types.ObjectId();
}

function chainable(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

async function apiJson(port, method, urlPath, token, body) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Origin: 'http://localhost:5173',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Wave 6 backend: 1-on-1 no-show workflow, studentRsvp, accepted reschedule with circle guard, vacationConflicts, and trial vacation enforcement', async (t) => {
  const teacherUserId = oid();
  const otherTeacherUserId = oid();
  const teacherId = oid();
  const otherTeacherId = oid();
  const studentId = oid();
  const eligibleSessionId = oid();
  const tooEarlySessionId = oid();
  const excusedSessionId = oid();
  const groupSessionId = oid();
  const upcomingAcceptedId = oid();

  const teacherToken = generateAccessToken({ id: String(teacherUserId), role: 'teacher' });
  const otherTeacherToken = generateAccessToken({ id: String(otherTeacherUserId), role: 'teacher' });

  const now = Date.now();
  const futureAcceptedDate = new Date(now + 4 * 24 * 60 * 60 * 1000);
  const futureDateIso = futureAcceptedDate.toISOString().slice(0, 10);

  // Pick a future Monday at 17:00 Africa/Cairo (at least 4 days ahead) for reschedule test
  const futureMonday = new Date(now + 3 * 24 * 60 * 60 * 1000);
  while (futureMonday.getUTCDay() !== 1) {
    futureMonday.setUTCDate(futureMonday.getUTCDate() + 1);
  }
  const mondayDateStr = futureMonday.toISOString().slice(0, 10);

  const teacherDoc = {
    _id: teacherId,
    user: teacherUserId,
    status: 'approved',
    isVerified: true,
    personalInfo: { fullName: 'الشيخ حسام', gender: 'male' },
    availabilityTimezone: 'Africa/Cairo',
    availability: [
      { day: 'sunday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
      { day: 'monday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
      { day: 'tuesday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
      { day: 'wednesday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
      { day: 'thursday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
      { day: 'friday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
      { day: 'saturday', slots: [{ startTime: '14:00', endTime: '22:00' }] },
    ],
    availabilityRules: {
      bufferMinutes: 15,
      minNoticeHours: 2,
      maxDailySessions: 3,
      autoAcceptReturning: false,
      vacationMode: { enabled: false, from: '', to: '', reason: '' },
    },
    availabilityOverrides: [],
    async save() { return this; },
  };

  const otherTeacherDoc = {
    _id: otherTeacherId,
    user: otherTeacherUserId,
    status: 'approved',
    isVerified: true,
    personalInfo: { fullName: 'معلم آخر', gender: 'male' },
  };

  const sessionMap = new Map();
  const makeSessionDoc = (props) => ({
    ...props,
    toObject() {
      const copy = { ...this };
      delete copy.toObject;
      delete copy.save;
      return copy;
    },
    async save() {
      return this;
    },
  });

  // Eligible for no-show (started 25m ago)
  sessionMap.set(String(eligibleSessionId), makeSessionDoc({
    _id: eligibleSessionId,
    teacher: teacherId,
    student: { _id: studentId, name: 'عمر خالد' },
    type: 'regular',
    status: 'accepted',
    scheduledAt: new Date(now - 25 * 60 * 1000),
    duration: 60,
    timezone: 'Africa/Cairo',
    attendance: [{ student: studentId, status: 'confirmed' }],
  }));

  // Too early for no-show (started 5m ago)
  sessionMap.set(String(tooEarlySessionId), makeSessionDoc({
    _id: tooEarlySessionId,
    teacher: teacherId,
    student: studentId,
    type: 'regular',
    status: 'accepted',
    scheduledAt: new Date(now - 5 * 60 * 1000),
    duration: 60,
    timezone: 'Africa/Cairo',
    attendance: [],
  }));

  // Already excused by student
  sessionMap.set(String(excusedSessionId), makeSessionDoc({
    _id: excusedSessionId,
    teacher: teacherId,
    student: studentId,
    type: 'regular',
    status: 'accepted',
    scheduledAt: new Date(now - 30 * 60 * 1000),
    duration: 60,
    timezone: 'Africa/Cairo',
    attendance: [{ student: studentId, status: 'excused', excuseReason: 'مرض' }],
  }));

  // Group circle session (must reject 1-on-1 no-show)
  sessionMap.set(String(groupSessionId), makeSessionDoc({
    _id: groupSessionId,
    teacher: teacherId,
    type: 'group_circle',
    status: 'accepted',
    scheduledAt: new Date(now - 30 * 60 * 1000),
    duration: 60,
    timezone: 'Africa/Cairo',
    attendance: [{ student: studentId, status: 'pending' }],
  }));

  // Future accepted 1-on-1 session (for accepted-session reschedule & vacation conflict detection)
  sessionMap.set(String(upcomingAcceptedId), makeSessionDoc({
    _id: upcomingAcceptedId,
    teacher: teacherId,
    student: { _id: studentId, name: 'عمر خالد' },
    type: 'regular',
    status: 'accepted',
    scheduledAt: futureAcceptedDate,
    duration: 60,
    timezone: 'Africa/Cairo',
    attendance: [{ student: studentId, status: 'confirmed' }],
  }));

  const createdSessions = [];

  const origReadyState = mongoose.connection.readyState;
  const origUserFindById = User.findById;
  const origTeacherFindOne = Teacher.findOne;
  const origSessionFind = Session.find;
  const origSessionFindOne = Session.findOne;
  const origSessionCount = Session.countDocuments;
  const origSessionCreate = Session.create;
  const origCircleFind = GroupCircle.find;
  const origGuardianFind = Guardian.find;
  const origNotifCreate = Notification.create;
  const origNotifSave = Notification.prototype.save;

  t.after(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { value: origReadyState, configurable: true });
    User.findById = origUserFindById;
    Teacher.findOne = origTeacherFindOne;
    Session.find = origSessionFind;
    Session.findOne = origSessionFindOne;
    Session.countDocuments = origSessionCount;
    Session.create = origSessionCreate;
    GroupCircle.find = origCircleFind;
    Guardian.find = origGuardianFind;
    Notification.create = origNotifCreate;
    Notification.prototype.save = origNotifSave;
  });

  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

  User.findById = (id) => {
    const sid = String(id || '');
    if (sid === String(teacherUserId)) {
      return chainable({ _id: teacherUserId, name: 'الشيخ حسام', role: 'teacher', isActive: true, tokenVersion: 0 });
    }
    if (sid === String(otherTeacherUserId)) {
      return chainable({ _id: otherTeacherUserId, name: 'معلم آخر', role: 'teacher', isActive: true, tokenVersion: 0 });
    }
    return chainable(null);
  };

  Teacher.findOne = (query) => {
    if (query?.user && String(query.user) === String(teacherUserId)) return chainable(teacherDoc);
    if (query?.user && String(query.user) === String(otherTeacherUserId)) return chainable(otherTeacherDoc);
    if (query?._id && String(query._id) === String(teacherId)) return chainable(teacherDoc);
    return chainable(null);
  };

  Session.findOne = (query) => {
    const sid = String(query?._id || '');
    const doc = sessionMap.get(sid);
    if (!doc) return chainable(null);
    if (query?.teacher && String(query.teacher) !== String(doc.teacher)) return chainable(null);
    return chainable(doc);
  };

  Session.find = (query) => {
    let rows = Array.from(sessionMap.values());
    if (query?._id?.$ne) {
      rows = rows.filter((r) => String(r._id) !== String(query._id.$ne));
    }
    if (query?.teacher) {
      rows = rows.filter((r) => String(r.teacher) === String(query.teacher));
    }
    if (query?.status?.$in) {
      rows = rows.filter((r) => query.status.$in.includes(r.status));
    } else if (typeof query?.status === 'string') {
      rows = rows.filter((r) => r.status === query.status);
    }
    if (query?.scheduledAt?.$gte) {
      const minMs = new Date(query.scheduledAt.$gte).getTime();
      rows = rows.filter((r) => new Date(r.scheduledAt).getTime() >= minMs);
    }
    return chainable(rows);
  };

  Session.countDocuments = async () => sessionMap.size;
  Session.create = async (payload) => {
    const doc = makeSessionDoc({ _id: oid(), ...payload });
    createdSessions.push(doc);
    sessionMap.set(String(doc._id), doc);
    return doc;
  };

  // Active GroupCircle on Monday 17:00-18:00 Africa/Cairo
  GroupCircle.find = () => chainable([
    {
      _id: oid(),
      name: 'حلقة الإتقان',
      timezone: 'Africa/Cairo',
      schedule: [{ day: 'monday', startTime: '17:00', endTime: '18:00' }],
    },
  ]);

  Guardian.find = () => chainable([]);
  Notification.create = async (doc) => ({ _id: oid(), ...doc });
  Notification.prototype.save = async function saveStub() {
    await this.validate();
    return this;
  };

  const app = express();
  app.use(express.json());
  app.use('/api/sessions', sessionsRouter);
  app.use('/api/teachers/dashboard', teacherDashboardRouter);
  app.use('/api/trials', trialsRouter);

  const server = app.listen(0);
  t.after(() => server.close());
  const { port } = server.address();

  // 1) GET /api/sessions/my-sessions derives studentRsvp + lifecycle flags
  const myRes = await apiJson(port, 'GET', '/api/sessions/my-sessions?status=accepted', teacherToken);
  assert.equal(myRes.status, 200);
  const eligibleRow = myRes.json.sessions.find((s) => String(s._id) === String(eligibleSessionId));
  assert.equal(eligibleRow.studentRsvp?.status, 'confirmed');
  assert.equal(eligibleRow.lifecycle?.canMarkNoShow, true);

  const upcomingRow = myRes.json.sessions.find((s) => String(s._id) === String(upcomingAcceptedId));
  assert.equal(upcomingRow.lifecycle?.canReschedule, true);
  assert.equal(upcomingRow.lifecycle?.canMarkNoShow, false);

  // 2) POST /:id/no-show enforces ownership, 1-on-1 only, grace window, and excused guard
  const wrongTeacherRes = await apiJson(port, 'POST', `/api/sessions/${eligibleSessionId}/no-show`, otherTeacherToken, {});
  assert.equal(wrongTeacherRes.status, 404);

  const groupRes = await apiJson(port, 'POST', `/api/sessions/${groupSessionId}/no-show`, teacherToken, {});
  assert.equal(groupRes.status, 400);
  assert.equal(groupRes.json.code, 'ONE_ON_ONE_NO_SHOW_ONLY');

  const earlyRes = await apiJson(port, 'POST', `/api/sessions/${tooEarlySessionId}/no-show`, teacherToken, {});
  assert.equal(earlyRes.status, 409);
  assert.equal(earlyRes.json.code, 'NO_SHOW_TOO_EARLY');

  const excusedRes = await apiJson(port, 'POST', `/api/sessions/${excusedSessionId}/no-show`, teacherToken, {});
  assert.equal(excusedRes.status, 409);
  assert.equal(excusedRes.json.code, 'SESSION_ALREADY_EXCUSED');

  // 3) POST /:id/no-show happy path + idempotency
  const okNoShow = await apiJson(port, 'POST', `/api/sessions/${eligibleSessionId}/no-show`, teacherToken, {
    reason: 'انتظرت 20 دقيقة ولم ينضم الطالب',
  });
  assert.equal(okNoShow.status, 200);
  assert.equal(okNoShow.json.success, true);
  assert.equal(okNoShow.json.bookingLockReleased, true);
  assert.equal(sessionMap.get(String(eligibleSessionId)).status, 'no-show');

  const replayNoShow = await apiJson(port, 'POST', `/api/sessions/${eligibleSessionId}/no-show`, teacherToken, {});
  assert.equal(replayNoShow.status, 200);
  assert.equal(replayNoShow.json.alreadyMarked, true);

  // 4) PUT /:id/respond (reschedule on accepted 1-on-1) blocks GroupCircle conflict (Monday 17:00)
  const circleConflictRes = await apiJson(port, 'PUT', `/api/sessions/${upcomingAcceptedId}/respond`, teacherToken, {
    action: 'reschedule',
    rescheduledDate: `${mondayDateStr}T17:00`,
    rescheduleTimezone: 'Africa/Cairo',
  });
  assert.equal(circleConflictRes.status, 409);
  assert.equal(circleConflictRes.json.code, 'TEACHER_CIRCLE_CONFLICT');

  // 5) PUT /:id/respond (reschedule on accepted 1-on-1) succeeds on clean Monday 19:00 slot
  const cleanRescheduleRes = await apiJson(port, 'PUT', `/api/sessions/${upcomingAcceptedId}/respond`, teacherToken, {
    action: 'reschedule',
    rescheduledDate: `${mondayDateStr}T19:00`,
    rescheduleTimezone: 'Africa/Cairo',
  });
  assert.equal(cleanRescheduleRes.status, 200);
  assert.equal(cleanRescheduleRes.json.success, true);
  assert.equal(sessionMap.get(String(upcomingAcceptedId)).status, 'cancelled');
  assert.equal(createdSessions.length, 1);
  assert.equal(createdSessions[0].status, 'pending');

  // 6) PUT /api/teachers/dashboard/availability with vacationMode overlapping a scheduled session returns vacationConflicts (zero PII)
  const vacFrom = new Date(now).toISOString().slice(0, 10);
  const vacTo = new Date(now + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const availRes = await apiJson(port, 'PUT', '/api/teachers/dashboard/availability', teacherToken, {
    availability: teacherDoc.availability,
    timezone: 'Africa/Cairo',
    rules: {
      ...teacherDoc.availabilityRules,
      vacationMode: { enabled: true, from: vacFrom, to: vacTo, reason: 'إجازة سفر' },
    },
    overrides: [],
  });
  assert.equal(availRes.status, 200);
  assert.ok(Array.isArray(availRes.json.vacationConflicts));
  assert.ok(availRes.json.vacationConflicts.length >= 1, 'Expected overlapping session in vacationConflicts');
  const serializedConflicts = JSON.stringify(availRes.json.vacationConflicts);
  assert.doesNotMatch(serializedConflicts, /email|phone|whatsapp/i);

  // 7) Direct trial booking to teacher on vacation (without scheduledAt) MUST NOT silently book during vacation!
  const trialVacRes = await apiJson(port, 'POST', '/api/trials', null, {
    studentName: 'سارة علي',
    age: 12,
    gender: 'male',
    guardianName: 'علي محمد',
    whatsappPhone: '+201001234567',
    preferredTrack: 'memorization',
    teacherId: String(teacherId),
    preferredDate: futureDateIso,
    preferredTimeSlot: 'evening',
  });
  assert.equal(trialVacRes.status, 409);
  assert.equal(trialVacRes.json.code, 'TEACHER_ON_VACATION');
});
