'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';
process.env.DISABLE_RATE_LIMIT = 'true';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const authRouter = require('../routes/auth');
const teachersRouter = require('../routes/teachers');

function oid() {
  return new mongoose.Types.ObjectId().toString();
}

function chainable(value) {
  const q = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('Strict 3-Portal & Cross-Role Isolation (Learner / Teacher / Admin)', () => {
  let server;
  let baseUrl;
  const originals = [];

  const studentId = oid();
  const guardianId = oid();
  const teacherId = oid();
  const adminId = oid();

  const usersByEmail = new Map([
    ['student@wahy.test', {
      _id: studentId,
      name: 'طالب تجريبي',
      email: 'student@wahy.test',
      phone: '+201001112233',
      phoneNormalized: '+201001112233',
      role: 'student',
      isActive: true,
      refreshTokenVersion: 0,
      comparePassword: async (pw) => pw === 'CorrectPass123!',
      save: async function save() { return this; },
      toJSON() { return { _id: this._id, name: this.name, email: this.email, role: this.role, isActive: this.isActive }; },
    }],
    ['guardian@wahy.test', {
      _id: guardianId,
      name: 'ولي أمر تجريبي',
      email: 'guardian@wahy.test',
      phone: '+201002223344',
      phoneNormalized: '+201002223344',
      role: 'guardian',
      isActive: true,
      refreshTokenVersion: 0,
      comparePassword: async (pw) => pw === 'CorrectPass123!',
      save: async function save() { return this; },
      toJSON() { return { _id: this._id, name: this.name, email: this.email, role: this.role, isActive: this.isActive }; },
    }],
    ['teacher@wahy.test', {
      _id: teacherId,
      name: 'الشيخ أحمد',
      email: 'teacher@wahy.test',
      phone: '+201005556677',
      phoneNormalized: '+201005556677',
      role: 'teacher',
      isActive: true,
      refreshTokenVersion: 0,
      comparePassword: async (pw) => pw === 'CorrectPass123!',
      save: async function save() { return this; },
      toJSON() { return { _id: this._id, name: this.name, email: this.email, role: this.role, isActive: this.isActive }; },
    }],
    ['admin@wahy.test', {
      _id: adminId,
      name: 'مدير الأكاديمية',
      email: 'admin@wahy.test',
      phone: '+201009998877',
      phoneNormalized: '+201009998877',
      role: 'admin',
      isActive: true,
      refreshTokenVersion: 0,
      comparePassword: async (pw) => pw === 'CorrectPass123!',
      save: async function save() { return this; },
      toJSON() { return { _id: this._id, name: this.name, email: this.email, role: this.role, isActive: this.isActive }; },
    }],
  ]);

  function patch(obj, prop, fn) {
    originals.push([obj, prop, obj[prop]]);
    obj[prop] = fn;
  }

  function restoreAll() {
    while (originals.length > 0) {
      const [obj, prop, orig] = originals.pop();
      obj[prop] = orig;
    }
  }

  function stubDirectory() {
    patch(User, 'findOne', (query = {}) => {
      if (query.email && typeof query.email === 'string') {
        return chainable(usersByEmail.get(query.email.toLowerCase()) || null);
      }
      // Cross-role phone ownership lookup
      if (query.role?.$in && Array.isArray(query.$or)) {
        const phoneClause = query.$or.find((c) => c.phoneNormalized);
        if (phoneClause?.phoneNormalized) {
          for (const u of usersByEmail.values()) {
            if (query.role.$in.includes(u.role) && u.phoneNormalized === phoneClause.phoneNormalized) {
              return chainable(u);
            }
          }
        }
      }
      return chainable(null);
    });
    patch(User, 'findById', (id) => {
      for (const u of usersByEmail.values()) {
        if (String(u._id) === String(id)) return chainable(u);
      }
      return chainable(null);
    });
    patch(Teacher, 'findOne', (query = {}) => {
      if (String(query.user) === String(teacherId)) {
        return chainable({ _id: oid(), user: teacherId, status: 'approved', isVerified: true });
      }
      return chainable(null);
    });
  }

  async function apiRequest(method, urlPath, { body, headers = {} } = {}) {
    const reqHeaders = { ...headers };
    if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json, headers: res.headers };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
    app.use('/api/teachers', teachersRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => restoreAll());

  it('strictly blocks cross-portal logins BEFORE issuing any JWT or refresh cookie', async () => {
    stubDirectory();

    // 1) Admin trying to sign in via Teacher portal or Teacher App -> 403, NO token!
    const adminOnTeacher = await apiRequest('POST', '/api/auth/login', {
      headers: { 'X-App-Audience': 'teacher' },
      body: { email: 'admin@wahy.test', password: 'CorrectPass123!', portal: 'teacher' },
    });
    assert.equal(adminOnTeacher.status, 403);
    assert.equal(adminOnTeacher.json.accessToken, undefined);
    assert.equal(adminOnTeacher.json.allowedPortal, 'admin');

    // 2) Admin trying to sign in via Learner portal -> 403, NO token!
    const adminOnLearner = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'admin@wahy.test', password: 'CorrectPass123!', portal: 'learner' },
    });
    assert.equal(adminOnLearner.status, 403);
    assert.equal(adminOnLearner.json.accessToken, undefined);
    assert.equal(adminOnLearner.json.code, 'WRONG_PORTAL_ROLE');

    // 3) Teacher trying to sign in via Learner portal or Student App -> 403, NO token!
    const teacherOnLearner = await apiRequest('POST', '/api/auth/login', {
      headers: { 'X-App-Audience': 'learner' },
      body: { email: 'teacher@wahy.test', password: 'CorrectPass123!', portal: 'learner' },
    });
    assert.equal(teacherOnLearner.status, 403);
    assert.equal(teacherOnLearner.json.accessToken, undefined);
    assert.equal(teacherOnLearner.json.allowedPortal, 'teacher');

    // 4) Student trying to sign in via Teacher portal -> 403, NO token!
    const studentOnTeacher = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'student@wahy.test', password: 'CorrectPass123!', portal: 'teacher' },
    });
    assert.equal(studentOnTeacher.status, 403);
    assert.equal(studentOnTeacher.json.accessToken, undefined);
    assert.equal(studentOnTeacher.json.allowedPortal, 'learner');

    // 5) Teacher or Student trying Admin portal -> 403!
    const teacherOnAdmin = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'teacher@wahy.test', password: 'CorrectPass123!', portal: 'admin' },
    });
    assert.equal(teacherOnAdmin.status, 403);
    assert.equal(teacherOnAdmin.json.accessToken, undefined);

    // 6) Correct portals succeed cleanly with tokens!
    const okStudent = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'student@wahy.test', password: 'CorrectPass123!', portal: 'learner' },
    });
    assert.equal(okStudent.status, 200);
    assert.ok(okStudent.json.accessToken);

    const okGuardian = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'guardian@wahy.test', password: 'CorrectPass123!', portal: 'learner' },
    });
    assert.equal(okGuardian.status, 200);
    assert.ok(okGuardian.json.accessToken);

    const okTeacher = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'teacher@wahy.test', password: 'CorrectPass123!', portal: 'teacher' },
    });
    assert.equal(okTeacher.status, 200);
    assert.ok(okTeacher.json.accessToken);

    const okAdmin = await apiRequest('POST', '/api/auth/login', {
      body: { email: 'admin@wahy.test', password: 'CorrectPass123!', portal: 'admin' },
    });
    assert.equal(okAdmin.status, 200);
    assert.ok(okAdmin.json.accessToken);
  });

  it('prevents a teacher or admin from creating a student account using their phone or active session', async () => {
    stubDirectory();

    // A) Teacher enters their teacher phone number on Student Registration -> 409 CROSS_ROLE_PHONE_FORBIDDEN!
    const byTeacherPhone = await apiRequest('POST', '/api/auth/register', {
      body: {
        name: 'حساب مكرر',
        phone: '+201005556677',
        password: 'NewPassword123!',
        role: 'student',
        portal: 'learner',
      },
    });
    assert.equal(byTeacherPhone.status, 409);
    assert.equal(byTeacherPhone.json.code, 'CROSS_ROLE_PHONE_FORBIDDEN');

    // B) Admin enters their admin phone with a brand-new email on Student Registration -> 409 CROSS_ROLE_PHONE_FORBIDDEN!
    const byAdminPhone = await apiRequest('POST', '/api/auth/register', {
      body: {
        name: 'حساب مدير كطالب',
        email: 'fresh-student-alias@example.test',
        phone: '01009998877',
        password: 'NewPassword123!',
        role: 'student',
        portal: 'learner',
      },
    });
    assert.equal(byAdminPhone.status, 409);
    assert.equal(byAdminPhone.json.code, 'CROSS_ROLE_PHONE_FORBIDDEN');

    // C) Signed-in teacher tries to hit POST /api/auth/register -> 403 CROSS_ROLE_REGISTRATION_FORBIDDEN!
    const teacherToken = generateAccessToken({ _id: teacherId, email: 'teacher@wahy.test', role: 'teacher', refreshTokenVersion: 0 });
    const loggedInTeacherReg = await apiRequest('POST', '/api/auth/register', {
      headers: { Authorization: `Bearer ${teacherToken}` },
      body: {
        name: 'طالب من جلسة معلم',
        email: 'another@example.test',
        password: 'NewPassword123!',
        role: 'student',
      },
    });
    assert.equal(loggedInTeacherReg.status, 403);
    assert.equal(loggedInTeacherReg.json.code, 'CROSS_ROLE_REGISTRATION_FORBIDDEN');
  });

  it('blocks a logged-in student or admin from hijacking POST /api/teachers/register without invite', async () => {
    stubDirectory();
    const studentToken = generateAccessToken({ _id: studentId, email: 'student@wahy.test', role: 'student', refreshTokenVersion: 0 });
    const adminToken = generateAccessToken({ _id: adminId, email: 'admin@wahy.test', role: 'admin', refreshTokenVersion: 0 });

    const studentAttempt = await apiRequest('POST', '/api/teachers/register', {
      headers: { Authorization: `Bearer ${studentToken}` },
      body: { personalInfo: JSON.stringify({ fullName: 'طالب يحاول التحول لمعلم' }) },
    });
    assert.equal(studentAttempt.status, 403);
    assert.equal(studentAttempt.json.code, 'CROSS_ROLE_REGISTRATION_FORBIDDEN');

    const adminAttempt = await apiRequest('POST', '/api/teachers/register', {
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { personalInfo: JSON.stringify({ fullName: 'مدير يحاول التحول لمعلم' }) },
    });
    assert.equal(adminAttempt.status, 403);
    assert.equal(adminAttempt.json.code, 'CROSS_ROLE_REGISTRATION_FORBIDDEN');
  });

  it('enforces X-App-Audience isolation on GET /api/auth/me', async () => {
    stubDirectory();
    const adminToken = generateAccessToken({ _id: adminId, email: 'admin@wahy.test', role: 'admin', refreshTokenVersion: 0 });
    const teacherToken = generateAccessToken({ _id: teacherId, email: 'teacher@wahy.test', role: 'teacher', refreshTokenVersion: 0 });

    const adminOnTeacherApp = await apiRequest('GET', '/api/auth/me', {
      headers: { Authorization: `Bearer ${adminToken}`, 'X-App-Audience': 'teacher' },
    });
    assert.equal(adminOnTeacherApp.status, 403);
    assert.equal(adminOnTeacherApp.json.code, 'WRONG_APP_AUDIENCE');

    const teacherOnStudentApp = await apiRequest('GET', '/api/auth/me', {
      headers: { Authorization: `Bearer ${teacherToken}`, 'X-App-Audience': 'learner' },
    });
    assert.equal(teacherOnStudentApp.status, 403);
    assert.equal(teacherOnStudentApp.json.code, 'WRONG_APP_AUDIENCE');

    const teacherOnTeacherApp = await apiRequest('GET', '/api/auth/me', {
      headers: { Authorization: `Bearer ${teacherToken}`, 'X-App-Audience': 'teacher' },
    });
    assert.equal(teacherOnTeacherApp.status, 200);
  });
});
