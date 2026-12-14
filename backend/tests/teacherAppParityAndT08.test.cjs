'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-teacher-app-parity-t08-safe-key-98765';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const TeacherTask = require('../models/TeacherTask');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const MushafProgress = require('../models/MushafProgress');
const Notification = require('../models/Notification');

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
    distinct() { return Promise.resolve(value); },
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
      Authorization: `Bearer ${token}`,
      Origin: 'http://localhost:5173',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Teacher App T08 Parity: safe guardian metadata (zero PII), cross-teacher guardian chat IDOR guard, and Mushaf guardian notifications', async (t) => {
  const teacherAUserId = oid();
  const teacherAId = oid();
  const teacherBUserId = oid();
  const teacherBId = oid();
  const studentAId = oid();
  const studentOtherId = oid();
  const guardianUserId = oid();
  const circleId = oid();
  const guardianConvId = oid();

  const teacherAToken = generateAccessToken({ _id: teacherAUserId, role: 'teacher', name: 'الشيخ أحمد' });

  const studentADoc = {
    _id: studentAId,
    name: 'عمر الصغير',
    avatar: '',
    avatarPreset: 'lion',
    age: 8,
    isManagedChild: true,
    currentLevel: 'beginner',
    preferredTrack: 'kids_foundation',
  };

  const guardianDoc = {
    _id: oid(),
    user: {
      _id: guardianUserId,
      name: 'والد عمر',
    },
    // isActive omitted intentionally to verify `{ $ne: false }` matching
    children: [{ student: studentAId }],
  };

  const sentNotifications = [];
  const savedAnnotations = [];
  const prevReadyState = mongoose.connection.readyState;

  const originals = {
    UserFindById: User.findById,
    TeacherFindOne: Teacher.findOne,
    TeacherFindById: Teacher.findById,
    GuardianFind: Guardian.find,
    GuardianFindOne: Guardian.findOne,
    SessionFind: Session.find,
    SessionExists: Session.exists,
    GroupCircleFind: GroupCircle.find,
    GroupCircleExists: GroupCircle.exists,
    TeacherTaskFind: TeacherTask.find,
    ConversationFindOneAndUpdate: Conversation.findOneAndUpdate,
    ConversationMemberFindOneAndUpdate: ConversationMember.findOneAndUpdate,
    MushafProgressFindOne: MushafProgress.findOne,
    NotificationCreateAndSend: Notification.createAndSend,
  };

  User.findById = (id) => {
    const sid = String(id);
    if (sid === String(teacherAUserId)) {
      return chainable({ _id: teacherAUserId, role: 'teacher', name: 'الشيخ أحمد', isActive: true, preferences: { language: 'ar' } });
    }
    if (sid === String(studentAId)) {
      return chainable({ ...studentADoc, preferences: { notifications: {} } });
    }
    if (sid === String(guardianUserId)) {
      return chainable({ _id: guardianUserId, role: 'guardian', name: 'والد عمر', isActive: true, preferences: { notifications: {} } });
    }
    return chainable(null);
  };

  Teacher.findOne = (filter) => {
    if (String(filter?.user) === String(teacherAUserId)) {
      return chainable({
        _id: teacherAId,
        user: teacherAUserId,
        status: 'approved',
        isVerified: true,
        personalInfo: { fullName: 'الشيخ أحمد' },
      });
    }
    return chainable(null);
  };

  Teacher.findById = (id) => {
    if (String(id) === String(teacherBId)) {
      return chainable({
        _id: teacherBId,
        user: teacherBUserId,
        status: 'approved',
        isVerified: true,
        personalInfo: { fullName: 'معلم آخر' },
      });
    }
    return chainable(null);
  };

  Guardian.find = (filter) => {
    assert.deepEqual(filter.isActive, { $ne: false }, 'Guardian query must tolerate omitted isActive');
    const inList = filter['children.student']?.$in ? filter['children.student'].$in.map(String) : null;
    const elemStudent = filter.children?.$elemMatch?.student ? String(filter.children.$elemMatch.student) : null;
    const directStudent = typeof filter['children.student'] === 'string' || filter['children.student'] instanceof mongoose.Types.ObjectId
      ? String(filter['children.student'])
      : null;

    const matched =
      (inList && inList.includes(String(studentAId)))
      || elemStudent === String(studentAId)
      || directStudent === String(studentAId);

    if (!matched) return chainable([]);
    // Return populated user object for teacherDashboard and user id for notifyGuardiansForStudent
    return chainable([
      {
        ...guardianDoc,
        user: elemStudent ? guardianUserId : guardianDoc.user,
      },
    ]);
  };

  Guardian.findOne = (filter) => {
    assert.deepEqual(filter.isActive, { $ne: false }, 'Guardian.findOne must use isActive: { $ne: false }');
    if (String(filter['children.student']) === String(studentAId)) {
      if (!filter.user || String(filter.user) === String(guardianUserId)) {
        return chainable(guardianDoc);
      }
    }
    return chainable(null);
  };

  Session.find = () =>
    chainable([
      {
        _id: oid(),
        type: 'regular',
        status: 'completed',
        scheduledAt: new Date(Date.now() - 3600 * 1000).toISOString(),
        duration: 45,
        student: { ...studentADoc },
        teacherEvaluation: { memorization: 5, tajweed: 4, surahRecited: 'سورة الملك' },
      },
    ]);

  Session.exists = async (filter) => {
    const owned =
      String(filter?.teacher) === String(teacherAId) &&
      (String(filter?.student) === String(studentAId) ||
        (Array.isArray(filter?.$or) && filter.$or.some((c) => String(c.student || c['attendance.student']) === String(studentAId))));
    return owned ? { _id: oid() } : null;
  };

  GroupCircle.find = () =>
    chainable([
      {
        _id: circleId,
        name: 'حلقة الأشبال',
        status: 'active',
        students: [{ ...studentADoc }],
      },
    ]);

  GroupCircle.exists = async (filter) => {
    if (String(filter?.teacher) === String(teacherAId) && String(filter?.students) === String(studentAId)) {
      return { _id: circleId };
    }
    return null;
  };

  TeacherTask.find = () => chainable([]);

  Conversation.findOneAndUpdate = async (_query, update) => ({
    _id: guardianConvId,
    ...(update?.$setOnInsert || {}),
  });
  ConversationMember.findOneAndUpdate = async () => ({ _id: oid() });

  MushafProgress.findOne = async () => ({
    student: studentAId,
    khatmahJuz: [],
    annotations: savedAnnotations,
    async save() {
      return this;
    },
  });

  Notification.createAndSend = async (userId, payload) => {
    sentNotifications.push({ userId: String(userId), ...payload });
    return { _id: oid(), user: userId, ...payload };
  };

  const teacherDashboardRouter = require('../routes/teacherDashboard');
  const chatRouter = require('../routes/chat');
  const mushafProgressRouter = require('../routes/mushafProgress');

  mongoose.connection.readyState = 1;

  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/teachers/dashboard', teacherDashboardRouter);
  testApp.use('/api/chat', chatRouter);
  testApp.use('/api/mushaf-progress', mushafProgressRouter);

  const server = await new Promise((resolve, reject) => {
    const srv = testApp.listen(0, '127.0.0.1', () => resolve(srv));
    srv.once('error', reject);
  });
  const port = server.address().port;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    mongoose.connection.readyState = prevReadyState;
    User.findById = originals.UserFindById;
    Teacher.findOne = originals.TeacherFindOne;
    Teacher.findById = originals.TeacherFindById;
    Guardian.find = originals.GuardianFind;
    Guardian.findOne = originals.GuardianFindOne;
    Session.find = originals.SessionFind;
    Session.exists = originals.SessionExists;
    GroupCircle.find = originals.GroupCircleFind;
    GroupCircle.exists = originals.GroupCircleExists;
    TeacherTask.find = originals.TeacherTaskFind;
    Conversation.findOneAndUpdate = originals.ConversationFindOneAndUpdate;
    ConversationMember.findOneAndUpdate = originals.ConversationMemberFindOneAndUpdate;
    MushafProgress.findOne = originals.MushafProgressFindOne;
    Notification.createAndSend = originals.NotificationCreateAndSend;
  });

  // 1) /active-students exposes safe isManagedChild + guardian { userId, name } with ZERO PII
  const activeRes = await apiJson(port, 'GET', '/api/teachers/dashboard/active-students', teacherAToken);
  assert.equal(activeRes.status, 200);
  assert.equal(activeRes.json.students.length, 1);
  const st = activeRes.json.students[0];
  assert.equal(st.isManagedChild, true);
  assert.equal(st.avatarPreset, 'lion');
  assert.deepEqual(st.guardian, { userId: String(guardianUserId), name: 'والد عمر' });
  assert.equal(st.email, undefined);
  assert.equal(st.phone, undefined);
  assert.equal(st.guardian.email, undefined);
  assert.equal(st.guardian.phone, undefined);
  assert.equal(st.guardian.whatsappPhone, undefined);

  // 2) /students/:id/summary also exposes safe guardian without PII
  const summaryRes = await apiJson(
    port,
    'GET',
    `/api/teachers/dashboard/students/${studentAId}/summary`,
    teacherAToken
  );
  assert.equal(summaryRes.status, 200);
  assert.equal(summaryRes.json.student.isManagedChild, true);
  assert.deepEqual(summaryRes.json.guardian, { userId: String(guardianUserId), name: 'والد عمر' });
  assert.equal(summaryRes.json.guardian.phone, undefined);
  assert.equal(summaryRes.json.guardian.email, undefined);

  // 3) POST /api/chat/conversations/open (guardian_teacher) resolves teacher from req.user.id
  const openOk = await apiJson(port, 'POST', '/api/chat/conversations/open', teacherAToken, {
    type: 'guardian_teacher',
    studentId: String(studentAId),
    guardianUserId: String(guardianUserId),
  });
  assert.equal(openOk.status, 200);
  assert.equal(openOk.json.conversationId, String(guardianConvId));

  // 4) Passing another teacherId or unowned studentId is rejected (403)
  const openUnowned = await apiJson(port, 'POST', '/api/chat/conversations/open', teacherAToken, {
    type: 'guardian_teacher',
    teacherId: String(teacherBId),
    studentId: String(studentOtherId),
    guardianUserId: String(guardianUserId),
  });
  assert.equal(openUnowned.status, 403);

  // 5) POST /api/mushaf-progress/student/:id/annotations notifies BOTH student and linked guardian
  const annotRes = await apiJson(
    port,
    'POST',
    `/api/mushaf-progress/student/${studentAId}/annotations`,
    teacherAToken,
    {
      surahNumber: 67,
      surahName: 'سورة الملك',
      ayahNumber: 2,
      wordText: 'لِيَبْلُوَكُمْ',
      type: 'tajweed',
      note: 'انتبه للقلقلة في الباء',
    }
  );
  assert.equal(annotRes.status, 201);
  const notifiedUsers = sentNotifications.map((n) => n.userId);
  assert.ok(notifiedUsers.includes(String(studentAId)), 'Student should receive Mushaf annotation notification');
  assert.ok(
    notifiedUsers.includes(String(guardianUserId)),
    'Linked guardian should receive Mushaf annotation notification (T08 Family-First)'
  );
});
