'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-wave10b-1234567890';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const TeacherTask = require('../models/TeacherTask');
const Notification = require('../models/Notification');
const Guardian = require('../models/Guardian');
const objectStorage = require('../services/objectStorage');
const aiService = require('../services/aiService');

// Require routes BEFORE mutating mongoose.connection.readyState
const sessionsRouter = require('../routes/sessions');
const teacherDashboardRouter = require('../routes/teacherDashboard');
const aiRouter = require('../routes/ai');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/sessions', sessionsRouter);
  app.use('/api/teachers/dashboard', teacherDashboardRouter);
  app.use('/api/ai', aiRouter);
  return app;
}

function httpJsonRequest(url, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        text: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function request(app, { method = 'GET', path, token, body } = {}) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    if (payload !== undefined) headers['Content-Length'] = Buffer.byteLength(payload);
    // Use node:http rather than global fetch: fetch rejects valid ephemeral
    // loopback ports that are on its "bad port" list (e.g. 6000), which made
    // this test fail randomly in CI depending on the OS-assigned port.
    const res = await httpJsonRequest(`http://127.0.0.1:${port}${path}`, {
      method,
      headers,
      body: payload,
    });
    const text = res.text;
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeQuery(result) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  };
  return q;
}

function stub(obj, key, fn) {
  const original = obj[key];
  obj[key] = fn;
  return () => {
    obj[key] = original;
  };
}

test('Wave 10B — Fixed recurring weekly series, AI homework recitation analysis, and Tajweed snippet library', async () => {
  const restores = [];
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  const teacherUserId = new mongoose.Types.ObjectId();
  const teacherId = new mongoose.Types.ObjectId();
  const otherTeacherId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const unassignedStudentId = new mongoose.Types.ObjectId();
  const guardianUserId = new mongoose.Types.ObjectId();
  const taskOwnedId = new mongoose.Types.ObjectId();
  const taskNoAudioId = new mongoose.Types.ObjectId();
  const taskOtherId = new mongoose.Types.ObjectId();

  const teacherUserDoc = {
    _id: teacherUserId,
    id: String(teacherUserId),
    name: 'الشيخ حسام',
    role: 'teacher',
    isActive: true,
    isBanned: false,
    tokenVersion: 0,
  };
  const studentUserDoc = {
    _id: studentId,
    id: String(studentId),
    name: 'يوسف الطالب',
    role: 'student',
    isActive: true,
    isBanned: false,
    tokenVersion: 0,
  };
  const unassignedUserDoc = {
    _id: unassignedStudentId,
    id: String(unassignedStudentId),
    name: 'طالب غير مرتبط',
    role: 'student',
    isActive: true,
    isBanned: false,
    tokenVersion: 0,
  };

  const teacherDoc = {
    _id: teacherId,
    user: teacherUserId,
    status: 'approved',
    isVerified: true,
    hourlyRate: 80,
    availabilityTimezone: 'Africa/Cairo',
    personalInfo: { fullName: 'الشيخ حسام' },
    availability: [
      { day: 'sunday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
      { day: 'monday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
      { day: 'tuesday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
      { day: 'wednesday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
      { day: 'thursday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
      { day: 'friday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
      { day: 'saturday', slots: [{ startTime: '08:00', endTime: '22:00' }] },
    ],
    availabilityRules: { bufferMinutes: 10, minNoticeHours: 1, maxDailySessions: 8, vacationMode: { enabled: false } },
    availabilityOverrides: [],
    feedbackSnippets: [],
    async save() {
      // Simulate Mongoose subdocument _id assignment for newly pushed snippets
      this.feedbackSnippets = (this.feedbackSnippets || []).map((sn) => ({
        _id: sn._id || new mongoose.Types.ObjectId(),
        ...sn,
      }));
      return this;
    },
  };

  const savedSessions = [];
  const notificationsSent = [];
  let subSessionsRemaining = 3;

  try {
    Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

    restores.push(stub(User, 'findById', (id) => {
      const sid = String(id);
      if (sid === String(teacherUserId)) return makeQuery(teacherUserDoc);
      if (sid === String(studentId)) return makeQuery(studentUserDoc);
      if (sid === String(unassignedStudentId)) return makeQuery(unassignedUserDoc);
      return makeQuery(null);
    }));

    restores.push(stub(Teacher, 'findOne', (filter) => {
      if (String(filter?.user) === String(teacherUserId)) return makeQuery(teacherDoc);
      return makeQuery(null);
    }));

    restores.push(stub(Session, 'exists', (filter) => {
      if (String(filter?.student) === String(studentId) && String(filter?.teacher) === String(teacherId)) {
        return Promise.resolve({ _id: new mongoose.Types.ObjectId() });
      }
      return Promise.resolve(null);
    }));

    restores.push(stub(StudentSubscription, 'findOne', (filter) => {
      if (String(filter?.student) === String(studentId) && subSessionsRemaining > 0) {
        return makeQuery({
          _id: new mongoose.Types.ObjectId(),
          student: studentId,
          planKey: 'private',
          status: 'active',
          sessionsRemaining: subSessionsRemaining,
          preferredTeacher: teacherId,
        });
      }
      return makeQuery(null);
    }));

    restores.push(stub(Session, 'countDocuments', () => {
      const openCount = savedSessions.filter((s) => ['pending', 'accepted'].includes(s.status)).length;
      return Promise.resolve(openCount);
    }));

    restores.push(stub(Session, 'find', (filter) => {
      if (filter?.seriesId && typeof filter.seriesId !== 'object') {
        const list = savedSessions.filter((s) => (
          String(s.seriesId) === String(filter.seriesId)
          && ['pending', 'accepted'].includes(s.status)
        ));
        return makeQuery(list);
      }
      if (filter?.seriesId && filter.seriesId.$exists) {
        const list = savedSessions
          .filter((s) => s.seriesId && ['pending', 'accepted'].includes(s.status))
          .map((s) => ({
            ...s.toObject(),
            student: { _id: studentId, name: studentUserDoc.name },
          }));
        return makeQuery(list);
      }
      const list = savedSessions.filter((s) => ['pending', 'accepted', 'completed'].includes(s.status));
      return makeQuery(list);
    }));

    restores.push(stub(GroupCircle, 'find', () => makeQuery([])));

    restores.push(stub(Session.prototype, 'save', async function saveSession() {
      await this.validate();
      const idx = savedSessions.findIndex((s) => String(s._id) === String(this._id));
      if (idx >= 0) savedSessions[idx] = this;
      else savedSessions.push(this);
      return this;
    }));

    restores.push(stub(Notification.prototype, 'save', async function saveNotif() {
      await this.validate();
      notificationsSent.push({ user: String(this.user), type: this.type });
      return this;
    }));

    restores.push(stub(Guardian, 'find', () => makeQuery([
      { user: guardianUserId, children: [{ student: studentId }] },
    ])));
    restores.push(stub(Guardian, 'findOne', () => makeQuery(null)));

    restores.push(stub(TeacherTask, 'findById', (id) => {
      const sid = String(id);
      if (sid === String(taskOwnedId)) {
        return makeQuery({
          _id: taskOwnedId,
          teacher: teacherId,
          student: studentId,
          title: 'تسميع سورة الملك',
          status: 'submitted',
          submissionFile: 'private://homework/stu/recitation.wav',
        });
      }
      if (sid === String(taskNoAudioId)) {
        return makeQuery({
          _id: taskNoAudioId,
          teacher: teacherId,
          student: studentId,
          title: 'واجب بدون صوت',
          status: 'pending',
          submissionFile: '',
        });
      }
      if (sid === String(taskOtherId)) {
        return makeQuery({
          _id: taskOtherId,
          teacher: otherTeacherId,
          student: unassignedStudentId,
          title: 'واجب معلم آخر',
          status: 'submitted',
          submissionFile: 'private://homework/other/recitation.wav',
        });
      }
      return makeQuery(null);
    }));

    // Valid minimal RIFF/WAVE magic header buffer
    const wavHeader = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00,
      0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20,
      0x10, 0x00, 0x00, 0x00,
    ]);
    restores.push(stub(objectStorage, 'getPrivateObject', async () => ({
      stream: wavHeader,
      blob: { contentType: 'audio/wav' },
    })));
    restores.push(stub(aiService, 'analyzeRecitation', async () => ({
      overallScore: 92,
      summary: 'تلاوة ممتازة ومخارج واضحة.',
      tajweedNotes: [{ rule: 'الغنة', note: 'أطل الغنة حركتين في الإخفاء' }],
    })));

    const app = createApp();
    const teacherToken = generateAccessToken(teacherUserDoc);
    const studentToken = generateAccessToken(studentUserDoc);

    // 1. Student cannot create recurring series
    const rStudentSeries = await request(app, {
      method: 'POST',
      path: '/api/sessions/recurring-series',
      token: studentToken,
      body: { studentId: String(studentId), daysOfWeek: ['sunday'], time: '18:00', weeks: 4 },
    });
    assert.equal(rStudentSeries.status, 403);

    // 2. Teacher cannot create recurring series for unassigned student
    const rUnassigned = await request(app, {
      method: 'POST',
      path: '/api/sessions/recurring-series',
      token: teacherToken,
      body: { studentId: String(unassignedStudentId), daysOfWeek: ['sunday'], time: '18:00', weeks: 4 },
    });
    assert.equal(rUnassigned.status, 403);
    assert.equal(rUnassigned.json.code, 'TEACHER_STUDENT_SCOPE_FORBIDDEN');

    // 3. Valid recurring series caps automatically to remaining subscription credits (3 of 4 requested weeks)
    const futureStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const rCreate = await request(app, {
      method: 'POST',
      path: '/api/sessions/recurring-series',
      token: teacherToken,
      body: {
        studentId: String(studentId),
        daysOfWeek: ['sunday', 'wednesday'],
        time: '18:00',
        startDate: futureStart,
        weeks: 4,
        duration: 60,
        timezone: 'Africa/Cairo',
      },
    });
    assert.equal(rCreate.status, 201);
    assert.equal(rCreate.json.createdCount, 3);
    assert.equal(rCreate.json.cappedByCredits, true);
    assert.equal(rCreate.json.availableCreditsAfter, 0);
    assert.ok(rCreate.json.seriesId);
    assert.ok(notificationsSent.some((n) => n.user === String(studentId) && n.type === 'session-accepted'));
    assert.ok(notificationsSent.some((n) => n.user === String(guardianUserId) && n.type === 'session-accepted'));

    // 4. Subsequent recurring series attempt while all credits reserved is rejected (409)
    const rExhausted = await request(app, {
      method: 'POST',
      path: '/api/sessions/recurring-series',
      token: teacherToken,
      body: {
        studentId: String(studentId),
        daysOfWeek: ['monday'],
        time: '19:00',
        startDate: futureStart,
        weeks: 2,
      },
    });
    assert.equal(rExhausted.status, 409);
    assert.equal(rExhausted.json.code, 'INSUFFICIENT_SUBSCRIPTION_CREDITS');

    // 5. GET /recurring-series lists the active grouped series
    const rListSeries = await request(app, {
      path: '/api/sessions/recurring-series',
      token: teacherToken,
    });
    assert.equal(rListSeries.status, 200);
    assert.equal(rListSeries.json.series.length, 1);
    assert.equal(rListSeries.json.series[0].upcomingCount, 3);

    // 6. DELETE /recurring-series/:seriesId cancels remaining future sessions
    const rCancel = await request(app, {
      method: 'DELETE',
      path: `/api/sessions/recurring-series/${encodeURIComponent(rCreate.json.seriesId)}`,
      token: teacherToken,
      body: { reason: 'تعديل مواعيد الدراسة' },
    });
    assert.equal(rCancel.status, 200);
    assert.equal(rCancel.json.cancelledCount, 3);

    // 7. Teacher reusable Tajweed feedback snippets CRUD
    const rBadSnip = await request(app, {
      method: 'POST',
      path: '/api/teachers/dashboard/feedback-snippets',
      token: teacherToken,
      body: { title: '', text: '' },
    });
    assert.equal(rBadSnip.status, 400);

    const rAddSnip = await request(app, {
      method: 'POST',
      path: '/api/teachers/dashboard/feedback-snippets',
      token: teacherToken,
      body: {
        title: 'المد المتصل',
        category: 'tajweed',
        text: 'أطل المد المتصل 4 إلى 5 حركات بوضوح.',
      },
    });
    assert.equal(rAddSnip.status, 201);
    assert.equal(rAddSnip.json.snippets.length, 1);
    const snippetId = rAddSnip.json.snippet._id;

    const rGetSnips = await request(app, {
      path: '/api/teachers/dashboard/feedback-snippets',
      token: teacherToken,
    });
    assert.equal(rGetSnips.status, 200);
    assert.equal(rGetSnips.json.snippets.length, 1);

    const rDelSnip = await request(app, {
      method: 'DELETE',
      path: `/api/teachers/dashboard/feedback-snippets/${encodeURIComponent(snippetId)}`,
      token: teacherToken,
    });
    assert.equal(rDelSnip.status, 200);
    assert.equal(rDelSnip.json.snippets.length, 0);

    // 8. AI Homework Recitation Analysis scope & happy path
    const rOtherTask = await request(app, {
      method: 'POST',
      path: '/api/ai/homework-recitation-analyze',
      token: teacherToken,
      body: { taskId: String(taskOtherId), locale: 'ar' },
    });
    assert.equal(rOtherTask.status, 403);
    assert.equal(rOtherTask.json.code, 'TEACHER_TASK_SCOPE_FORBIDDEN');

    const rNoAudio = await request(app, {
      method: 'POST',
      path: '/api/ai/homework-recitation-analyze',
      token: teacherToken,
      body: { taskId: String(taskNoAudioId), locale: 'ar' },
    });
    assert.equal(rNoAudio.status, 400);
    assert.equal(rNoAudio.json.code, 'NO_SUBMISSION_AUDIO');

    const rAnalyzeOk = await request(app, {
      method: 'POST',
      path: '/api/ai/homework-recitation-analyze',
      token: teacherToken,
      body: { taskId: String(taskOwnedId), locale: 'ar' },
    });
    assert.equal(rAnalyzeOk.status, 200);
    assert.equal(rAnalyzeOk.json.success, true);
    assert.equal(rAnalyzeOk.json.report.overallScore, 92);
    assert.ok(rAnalyzeOk.json.suggestedFeedback.includes('92/100'));
  } finally {
    for (const restore of restores.reverse()) restore();
    if (origReadyState) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
    } else {
      delete mongoose.connection.readyState;
    }
  }
});
