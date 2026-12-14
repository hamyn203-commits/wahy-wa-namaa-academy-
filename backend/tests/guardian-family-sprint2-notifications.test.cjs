'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';

const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const TeacherTask = require('../models/TeacherTask');
const TeacherLedger = require('../models/TeacherLedger');
const TrialRequest = require('../models/TrialRequest');
const Notification = require('../models/Notification');
const { notifySessionAccepted } = require('../utils/notify');
const { generateAccessToken } = require('../middleware/auth');

mongoose.connection.readyState = 1;

function makeQuery(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    session() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

const oid = () => new mongoose.Types.ObjectId().toString();
const guardianId = oid();
const minorChildId = oid();
const adultChildId = oid();
const teacherUserId = oid();
const teacherProfileId = oid();
const respondSessionId = oid();
const completeSessionId = oid();
const approveTaskId = oid();
const revisionTaskId = oid();
const groupCircleId = oid();

const guardianUser = { _id: guardianId, id: guardianId, name: 'أبو سارة', role: 'guardian', isActive: true, email: 'parent@example.com' };
const teacherUser = { _id: teacherUserId, id: teacherUserId, name: 'الشيخ محمود', role: 'teacher', isActive: true, email: 'sheikh@example.com' };
const minorChild = {
  _id: minorChildId, id: minorChildId, name: 'سارة الصغيرة',
  email: `child.${guardianId}.xyz@family.wahywanamaa.local`,
  role: 'student', isActive: true, isManagedChild: true, managedByGuardian: guardianId, age: 9,
};
const adultChild = {
  _id: adultChildId, id: adultChildId, name: 'أحمد البالغ',
  email: 'ahmed.adult@example.com',
  role: 'student', isActive: true, isManagedChild: false, age: 23,
};

const usersById = new Map([
  [guardianId, guardianUser],
  [teacherUserId, teacherUser],
  [minorChildId, minorChild],
  [adultChildId, adultChild],
]);

const stubs = [];
const sentNotifications = [];

function patch(target, key, impl) {
  stubs.push({ target, key, original: target[key] });
  target[key] = impl;
}

let server = null;
let baseUrl = '';
let respondSessionDoc = null;
let completeSessionDoc = null;
let approveTaskDoc = null;
let revisionTaskDoc = null;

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
  const teacherProfile = {
    _id: teacherProfileId,
    user: teacherUserId,
    status: 'approved',
    isVerified: true,
    hourlyRate: 100,
    stats: { totalSessions: 0, totalHours: 0 },
  };

  respondSessionDoc = {
    _id: respondSessionId,
    teacher: teacherProfileId,
    student: minorChildId,
    type: 'trial',
    status: 'pending',
    scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    timezone: 'Africa/Cairo',
    duration: 30,
    meetingLink: '',
    async save() { return this; },
  };

  completeSessionDoc = {
    _id: completeSessionId,
    teacher: teacherProfileId,
    student: minorChildId,
    type: 'trial',
    status: 'accepted',
    scheduledAt: new Date(Date.now() - 45 * 60 * 1000),
    timezone: 'Africa/Cairo',
    duration: 30,
    attendance: [{ student: minorChildId, status: 'attended' }],
    earnings: { amount: 0, status: 'pending' },
    async save() { return this; },
  };

  approveTaskDoc = {
    _id: approveTaskId,
    teacher: teacherProfileId,
    student: minorChildId,
    title: 'تسميع سورة الضحى',
    status: 'submitted',
    submissionFile: '',
    teacherFeedback: '',
    teacherFeedbackAudio: 'uploads/teacher-feedback-audio/sample.wav',
    hasTeacherFeedbackAudio: true,
    teacherFeedbackDuration: 18,
    async save() { return this; },
  };

  revisionTaskDoc = {
    _id: revisionTaskId,
    teacher: teacherProfileId,
    student: minorChildId,
    title: 'تسميع سورة التين',
    status: 'submitted',
    submissionFile: '',
    teacherFeedback: '',
    teacherFeedbackAudio: '',
    hasTeacherFeedbackAudio: false,
    teacherFeedbackDuration: 0,
    async save() { return this; },
  };

  patch(User, 'findById', (id) => makeQuery(usersById.get(String(id)) || null));
  patch(User, 'findByIdAndUpdate', () => makeQuery(minorChild));
  patch(Guardian, 'find', (filter = {}) => {
    const sid = String(filter?.children?.$elemMatch?.student || '');
    if ([minorChildId, adultChildId].includes(sid)) return makeQuery([{ user: guardianId }]);
    return makeQuery([]);
  });
  patch(Teacher, 'findOne', () => makeQuery(teacherProfile));
  patch(Teacher, 'findById', () => makeQuery(teacherProfile));
  patch(Teacher, 'findByIdAndUpdate', () => makeQuery(teacherProfile));

  patch(Session, 'find', () => makeQuery([]));
  patch(Session, 'findOne', (filter = {}) => {
    const id = String(filter._id || '');
    if (id === respondSessionId) return makeQuery(respondSessionDoc);
    if (id === completeSessionId) return makeQuery(completeSessionDoc);
    return makeQuery(null);
  });
  patch(Session, 'create', async (doc) => ({ _id: oid(), ...doc, meetingLink: '', async save() { return this; } }));
  patch(GroupCircle, 'findById', (id) => makeQuery(
    String(id) === groupCircleId
      ? { _id: groupCircleId, name: 'حلقة الفجر', status: 'active', teacher: teacherProfileId, subscriptionPlanKey: 'focused', students: [minorChildId], timezone: 'Africa/Cairo', schedule: [] }
      : null,
  ));
  patch(StudentSubscription, 'find', () => makeQuery([{ student: minorChildId }]));
  patch(Session, 'countDocuments', () => Promise.resolve(1));
  patch(Session, 'aggregate', () => Promise.resolve([{ totalMinutes: 30 }]));
  patch(TrialRequest, 'findOneAndUpdate', () => makeQuery(null));
  patch(TeacherLedger, 'findOne', () => makeQuery(null));
  patch(TeacherLedger, 'find', () => makeQuery([]));
  patch(TeacherLedger, 'findOneAndUpdate', () => makeQuery({ _id: oid(), amount: 50 }));
  patch(TeacherLedger, 'create', async (doc) => ({ _id: oid(), ...doc }));

  patch(TeacherTask, 'exists', async () => null);
  patch(TeacherTask, 'create', async (doc) => ({ _id: oid(), ...doc }));
  patch(TeacherTask, 'findOne', (filter = {}) => {
    const id = String(filter._id || '');
    if (id === approveTaskId) return makeQuery(approveTaskDoc);
    if (id === revisionTaskId) return makeQuery(revisionTaskDoc);
    return makeQuery(null);
  });

  patch(Notification, 'createAndSend', async (userId, payload) => {
    const record = { userId: String(userId), ...payload };
    sentNotifications.push(record);
    return { _id: oid(), ...record };
  });

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const { target, key, original } of stubs.reverse()) target[key] = original;
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('notifySessionAccepted appends ?asStudent= and ?child= with localized child name for minor, and omits asStudent for adult', async () => {
  sentNotifications.length = 0;
  const minorSess = { _id: oid(), type: 'regular', scheduledAt: new Date(Date.now() + 7200000), timezone: 'Africa/Cairo' };
  await notifySessionAccepted(minorSess, minorChildId, '/live/room_minor_1');

  const gMinor = sentNotifications.filter((n) => n.userId === guardianId);
  assert.equal(gMinor.length, 1);
  assert.equal(gMinor[0].data.meetingLink, `/live/room_minor_1?asStudent=${minorChildId}`);
  assert.equal(gMinor[0].data.actionUrl, `/guardian/dashboard?child=${minorChildId}`);
  assert.equal(gMinor[0].data.metadata.studentId, minorChildId);
  assert.equal(gMinor[0].data.metadata.sessionId, String(minorSess._id));
  assert.ok(gMinor[0].title.ar.includes('سارة الصغيرة'));
  assert.ok(gMinor[0].title.en.includes('سارة الصغيرة'));
  assert.ok(gMinor[0].message.ar.includes('Africa/Cairo'));
  assert.ok(gMinor[0].message.en.includes('Africa/Cairo'));

  sentNotifications.length = 0;
  const adultSess = { _id: oid(), type: 'regular', scheduledAt: new Date(Date.now() + 7200000), timezone: 'Africa/Cairo' };
  await notifySessionAccepted(adultSess, adultChildId, '/live/room_adult_1');

  const gAdult = sentNotifications.filter((n) => n.userId === guardianId);
  assert.equal(gAdult.length, 1);
  assert.equal(gAdult[0].data.meetingLink, '/live/room_adult_1');
  assert.equal(gAdult[0].data.meetingLink.includes('asStudent='), false);
  assert.equal(gAdult[0].data.actionUrl, `/guardian/dashboard?child=${adultChildId}`);
});

test('PUT /api/sessions/:id/respond (accept) sends exactly 1 notification to guardian with zero duplicates', async () => {
  sentNotifications.length = 0;
  const { status, json } = await reqJson(`/api/sessions/${respondSessionId}/respond`, teacherUser, {
    method: 'PUT',
    body: { action: 'accept' },
  });
  assert.equal(status, 200);
  assert.equal(json.success, true);

  const guardianNotifs = sentNotifications.filter((n) => n.userId === guardianId && n.type === 'session-accepted');
  assert.equal(guardianNotifs.length, 1, 'Expected exactly 1 guardian session-accepted notification');
  assert.equal(guardianNotifs[0].data.actionUrl, `/guardian/dashboard?child=${minorChildId}`);
  assert.ok(String(guardianNotifs[0].data.meetingLink || '').includes(`asStudent=${minorChildId}`));
});

test('PUT /api/sessions/:id/complete with assignedHomework notifies guardian with ?child=&tab=homework', async () => {
  sentNotifications.length = 0;
  const { status, json } = await reqJson(`/api/sessions/${completeSessionId}/complete`, teacherUser, {
    method: 'PUT',
    body: {
      evaluation: {
        memorizationScore: 9,
        tajweedScore: 9,
        assignedHomework: [{ type: 'memorization', description: 'حفظ سورة الضحى كاملة مع الغنة' }],
      },
    },
  });
  assert.equal(status, 200);
  assert.equal(json.success, true);

  const hwGuardianNotifs = sentNotifications.filter((n) => n.userId === guardianId && n.type === 'homework-assigned');
  assert.equal(hwGuardianNotifs.length, 1);
  assert.equal(hwGuardianNotifs[0].data.actionUrl, `/guardian/dashboard?child=${minorChildId}&tab=homework`);
  assert.equal(hwGuardianNotifs[0].data.metadata.studentId, minorChildId);
  assert.equal(hwGuardianNotifs[0].data.metadata.sessionId, completeSessionId);
  assert.ok(hwGuardianNotifs[0].title.ar.includes('سارة الصغيرة'));
  assert.ok(hwGuardianNotifs[0].title.en.includes('سارة الصغيرة'));
});

test('PATCH /api/teachers/dashboard/tasks/:id notifies guardian with child name, voice note hint, and ?child=&tab=homework', async () => {
  sentNotifications.length = 0;
  const approveRes = await reqJson(`/api/teachers/dashboard/tasks/${approveTaskId}`, teacherUser, {
    method: 'PATCH',
    body: { action: 'approve', teacherFeedback: 'تلاوة جميلة ومخارج متقنة' },
  });
  assert.equal(approveRes.status, 200);

  const gApprove = sentNotifications.find((n) => n.userId === guardianId);
  assert.ok(gApprove);
  assert.ok(gApprove.title.ar.includes('سارة الصغيرة'));
  assert.ok(gApprove.title.en.includes('سارة الصغيرة'));
  assert.ok(gApprove.message.ar.includes('صوتي'));
  assert.ok(gApprove.message.en.toLowerCase().includes('voice'));
  assert.equal(gApprove.data.actionUrl, `/guardian/dashboard?child=${minorChildId}&tab=homework`);
  assert.equal(gApprove.data.metadata.hasAudioFeedback, true);
  assert.equal(gApprove.data.metadata.studentId, minorChildId);

  sentNotifications.length = 0;
  const revRes = await reqJson(`/api/teachers/dashboard/tasks/${revisionTaskId}`, teacherUser, {
    method: 'PATCH',
    body: { action: 'request-revision', teacherFeedback: 'أعد قراءة الآية الأخيرة بتأنٍ' },
  });
  assert.equal(revRes.status, 200);

  const gRev = sentNotifications.find((n) => n.userId === guardianId);
  assert.ok(gRev);
  assert.ok(gRev.title.ar.includes('سارة الصغيرة'));
  assert.ok(gRev.title.en.includes('سارة الصغيرة'));
  assert.equal(gRev.data.actionUrl, `/guardian/dashboard?child=${minorChildId}&tab=homework`);
  assert.equal(gRev.data.metadata.hasAudioFeedback, false);
});

test('POST /api/sessions/group-circle sends exactly 1 guardian notification with zero duplicates', async () => {
  sentNotifications.length = 0;
  const futureIso = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  const { status, json } = await reqJson('/api/sessions/group-circle', teacherUser, {
    method: 'POST',
    body: { circleId: groupCircleId, scheduledAt: futureIso, timezone: 'Africa/Cairo', duration: 45 },
  });
  assert.equal(status, 201);
  assert.equal(json.success, true);

  const guardianNotifs = sentNotifications.filter((n) => n.userId === guardianId && n.type === 'session-accepted');
  assert.equal(guardianNotifs.length, 1, 'Expected exactly 1 guardian session-accepted notification for group circle');
  assert.equal(guardianNotifs[0].data.actionUrl, `/guardian/dashboard?child=${minorChildId}`);
  assert.ok(String(guardianNotifs[0].data.meetingLink || '').includes(`asStudent=${minorChildId}`));
});
