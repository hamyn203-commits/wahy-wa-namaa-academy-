'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-wave8-family-delivery-productivity-12345';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const Guardian = require('../models/Guardian');
const chatService = require('../services/chatService');
const sessionReportDelivery = require('../services/sessionReportDelivery');

// Require routes BEFORE mutating mongoose.connection.readyState
const sessionsRouter = require('../routes/sessions');
const circlesRouter = require('../routes/circles');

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
      Authorization: `Bearer ${token}`,
      Origin: 'http://localhost:5173',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Wave 8: POST /sessions/:id/report auto-delivers in-app card to guardian_teacher chat and PUT /circles/:id enforces teacher edit scope', async (t) => {
  const teacherUserId = oid();
  const otherTeacherUserId = oid();
  const teacherId = oid();
  const otherTeacherId = oid();
  const studentId = oid();
  const guardianUserId = oid();
  const sessionId = oid();
  const circleId = oid();

  const teacherToken = generateAccessToken({ id: String(teacherUserId), role: 'teacher' });
  const otherTeacherToken = generateAccessToken({ id: String(otherTeacherUserId), role: 'teacher' });

  const teacherDoc = {
    _id: teacherId,
    user: teacherUserId,
    status: 'approved',
    isVerified: true,
    personalInfo: { fullName: 'الشيخ حسام' },
  };
  const otherTeacherDoc = {
    _id: otherTeacherId,
    user: otherTeacherUserId,
    status: 'approved',
    isVerified: true,
    personalInfo: { fullName: 'معلم آخر' },
  };

  const sessionDoc = {
    _id: sessionId,
    teacher: teacherId,
    student: studentId,
    type: 'regular',
    status: 'completed',
    scheduledAt: new Date(Date.now() - 3600 * 1000),
    duration: 60,
    studentReports: [],
    attendance: [{ student: studentId, status: 'attended' }],
    __v: 0,
    async save() { return this; },
  };

  const circleDoc = {
    _id: circleId,
    teacher: teacherId,
    name: 'حلقة النور',
    currentSurah: 'سورة الملك',
    notes: 'مراجعة أسبوعية',
    capacity: 6,
    students: [studentId],
    status: 'active',
    async save() { return this; },
  };

  const publishedCards = [];

  const origReadyState = mongoose.connection.readyState;
  const origUserFindById = User.findById;
  const origTeacherFindOne = Teacher.findOne;
  const origTeacherFindById = Teacher.findById;
  const origSessionFindById = Session.findById;
  const origSessionUpdateOne = Session.updateOne;
  const origSessionExists = Session.exists;
  const origCircleFindById = GroupCircle.findById;
  const origGuardianFind = Guardian.find;
  const origGuardianFindOne = Guardian.findOne;
  const origPublishCard = chatService.publishAutomatedConversationCard;
  const origClaimDelivery = sessionReportDelivery.claimSessionReportDelivery;
  const origSettleDelivery = sessionReportDelivery.settleSessionReportDelivery;

  t.after(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { value: origReadyState, configurable: true });
    User.findById = origUserFindById;
    Teacher.findOne = origTeacherFindOne;
    Teacher.findById = origTeacherFindById;
    Session.findById = origSessionFindById;
    Session.updateOne = origSessionUpdateOne;
    Session.exists = origSessionExists;
    GroupCircle.findById = origCircleFindById;
    Guardian.find = origGuardianFind;
    Guardian.findOne = origGuardianFindOne;
    chatService.publishAutomatedConversationCard = origPublishCard;
    sessionReportDelivery.claimSessionReportDelivery = origClaimDelivery;
    sessionReportDelivery.settleSessionReportDelivery = origSettleDelivery;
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
    if (sid === String(studentId)) {
      return chainable({ _id: studentId, name: 'عمر خالد', phone: '', whatsappPhone: '' });
    }
    return chainable(null);
  };

  Teacher.findOne = (q) => {
    if (q?.user && String(q.user) === String(teacherUserId)) return chainable(teacherDoc);
    if (q?.user && String(q.user) === String(otherTeacherUserId)) return chainable(otherTeacherDoc);
    return chainable(null);
  };
  Teacher.findById = (id) => {
    if (String(id) === String(teacherId)) return chainable(teacherDoc);
    return chainable(null);
  };
  Session.findById = (id) => (String(id) === String(sessionId) ? chainable(sessionDoc) : chainable(null));
  Session.updateOne = async (filter, update) => {
    if (String(filter._id) !== String(sessionId)) return { modifiedCount: 0 };
    if (Number.isInteger(filter.__v) && Number(sessionDoc.__v || 0) !== filter.__v) {
      return { modifiedCount: 0 };
    }
    const reportMatch = filter.studentReports?.$elemMatch;
    if (reportMatch) {
      const entry = sessionDoc.studentReports.find((item) => (
        String(item.student) === String(reportMatch.student)
        && item.reportVersion === reportMatch.reportVersion
      ));
      if (!entry) return { modifiedCount: 0 };
      for (const [path, value] of Object.entries(update.$set || {})) {
        const field = path.match(/^studentReports\.\$\.(.+)$/)?.[1];
        if (field) entry[field] = value;
      }
    } else {
      sessionDoc.studentReports = update.$set.studentReports;
    }
    sessionDoc.__v = Number(sessionDoc.__v || 0) + Number(update.$inc?.__v || 0);
    return { modifiedCount: 1 };
  };
  Session.exists = async (filter) => {
    const reportMatch = filter.studentReports?.$elemMatch;
    return reportMatch && String(filter._id) === String(sessionId)
      && sessionDoc.studentReports.some((item) => (
        String(item.student) === String(reportMatch.student)
        && item.reportVersion === reportMatch.reportVersion
      ))
      ? { _id: sessionId }
      : null;
  };
  GroupCircle.findById = (id) => (String(id) === String(circleId) ? chainable(circleDoc) : chainable(null));
  Guardian.find = () => chainable([{ _id: oid(), user: guardianUserId }]);
  Guardian.findOne = () => chainable(null);
  sessionReportDelivery.claimSessionReportDelivery = async () => ({
    acquired: true,
    claimToken: 'wave8-test-claim',
    record: { _id: 'wave8-test-delivery' },
  });
  sessionReportDelivery.settleSessionReportDelivery = async () => true;

  chatService.publishAutomatedConversationCard = async (payload) => {
    publishedCards.push(payload);
    return { _id: oid(), ...payload };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/sessions', sessionsRouter);
  app.use('/api/circles', circlesRouter);

  const server = app.listen(0);
  t.after(() => server.close());
  const { port } = server.address();

  // 1) POST /api/sessions/:id/report delivers structured report card to guardian_teacher chat
  const repRes = await apiJson(port, 'POST', `/api/sessions/${sessionId}/report`, teacherToken, {
    studentId: String(studentId),
    memorizationScore: 9,
    tajweedScore: 8,
    surahRecited: 'سورة الملك',
    fromAyah: 1,
    toAyah: 10,
    nextHomework: 'مراجعة الآيات 1-10',
    notes: 'أداء ممتاز وهادئ',
  });

  assert.equal(repRes.status, 200, JSON.stringify(repRes.json));
  assert.equal(repRes.json.success, true);
  assert.equal(repRes.json.dispatchSummary[0].deliveredToGuardianChat, true);
  assert.equal(publishedCards.length, 1);
  assert.equal(publishedCards[0].guardianUserId, String(guardianUserId));
  assert.equal(publishedCards[0].studentId, String(studentId));
  assert.equal(publishedCards[0].kind, 'session_summary');
  assert.match(publishedCards[0].text, /سورة الملك/);
  assert.doesNotMatch(JSON.stringify(repRes.json), /whatsappPhone|email/i);

  // 2) PUT /api/circles/:id allows assigned teacher to update name/currentSurah/notes
  const okCircleRes = await apiJson(port, 'PUT', `/api/circles/${circleId}`, teacherToken, {
    name: 'حلقة النور المتقدمة',
    currentSurah: 'سورة القلم',
    notes: 'تركيز على المد المتصل',
  });
  assert.equal(okCircleRes.status, 200);
  assert.equal(circleDoc.name, 'حلقة النور المتقدمة');
  assert.equal(circleDoc.currentSurah, 'سورة القلم');

  // 3) PUT /api/circles/:id blocks structural fields from teacher
  const badFieldRes = await apiJson(port, 'PUT', `/api/circles/${circleId}`, teacherToken, {
    capacity: 15,
  });
  assert.equal(badFieldRes.status, 403);
  assert.equal(badFieldRes.json.code, 'TEACHER_CIRCLE_STRUCTURAL_EDIT_FORBIDDEN');

  // 4) PUT /api/circles/:id blocks unassigned teacher
  const wrongTeacherCircleRes = await apiJson(port, 'PUT', `/api/circles/${circleId}`, otherTeacherToken, {
    notes: 'حذف',
  });
  assert.equal(wrongTeacherCircleRes.status, 403);
});
