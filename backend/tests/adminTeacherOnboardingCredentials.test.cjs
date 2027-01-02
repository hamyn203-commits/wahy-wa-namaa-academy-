'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';
process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const AdminAuditLog = require('../models/AdminAuditLog');
const objectStorage = require('../services/objectStorage');
const {
  normalizeUsername,
  suggestUsernameBase,
  generateReadablePassword,
  buildTeacherCredentialsPayload,
} = require('../services/teacherCredentials');
const adminRouter = require('../routes/admin');
const authRouter = require('../routes/auth');

function oid() {
  return new mongoose.Types.ObjectId().toString();
}

function chainable(value) {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    skip: () => q,
    limit: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('Admin Teacher Onboarding & Automated Credentials Dispatch', () => {
  let server;
  let baseUrl;
  let auditLogs = [];

  const adminId = oid();
  const studentId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });
  const studentToken = generateAccessToken({
    _id: studentId,
    email: 'student@wahy.test',
    role: 'student',
    refreshTokenVersion: 0,
  });

  const originals = {};

  before(async () => {
    originals.userFindOne = User.findOne;
    originals.userFindById = User.findById;
    originals.userCreate = User.create;
    originals.teacherCreate = Teacher.create;
    originals.teacherFindById = Teacher.findById;
    originals.auditCreate = AdminAuditLog.create;
    originals.isOwnedObjectReference = objectStorage.isOwnedObjectReference;

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/auth', authRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.findOne = originals.userFindOne;
    User.findById = originals.userFindById;
    User.create = originals.userCreate;
    Teacher.create = originals.teacherCreate;
    Teacher.findById = originals.teacherFindById;
    AdminAuditLog.create = originals.auditCreate;
    objectStorage.isOwnedObjectReference = originals.isOwnedObjectReference;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  beforeEach(() => {
    auditLogs = [];
    AdminAuditLog.create = async (doc) => {
      auditLogs.push(doc);
      return { _id: oid(), ...doc };
    };
    User.findOne = () => chainable(null);
    User.findById = () => chainable(null);
    User.create = originals.userCreate;
    Teacher.create = originals.teacherCreate;
    Teacher.findById = originals.teacherFindById;
    objectStorage.isOwnedObjectReference = () => true;
  });

  async function requestJson(method, path, { token = adminToken, body } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json };
  }

  it('generates clean usernames, readable passwords, and formatted credential payloads without synthetic email leakage', () => {
    assert.equal(normalizeUsername('  Sh.Ahmed_24  '), 'sh.ahmed_24');
    assert.equal(normalizeUsername('bad@email.com'), '');
    assert.equal(normalizeUsername('ab'), '');

    const suggested = suggestUsernameBase('أحمد محمود علي', '01012345678');
    assert.match(suggested, /^[a-z0-9._-]+$/);
    assert.ok(suggested.endsWith('.678'));

    const pwd = generateReadablePassword();
    assert.match(pwd, /^Wn-[2-9]{4}-[A-HJ-NP-Z][a-hj-np-z][2-9]$/);
    assert.ok(!/[0Oo1lI]/.test(pwd));

    const payload = buildTeacherCredentialsPayload({
      teacherName: 'أحمد محمود',
      username: 'ahmd.mhmwd.678',
      phone: '+201012345678',
      email: 'teacher-phone-201012345678@phone.wahywanamaa.local',
      password: pwd,
      isApproved: true,
      mustChangePassword: true,
    });
    assert.equal(payload.credentialsCard.email, '');
    assert.equal(payload.credentialsCard.loginIdentifier, 'ahmd.mhmwd.678');
    assert.ok(payload.credentialsCard.whatsappMessage.includes('ahmd.mhmwd.678'));
    assert.ok(payload.credentialsCard.whatsappMessage.includes(pwd));
    assert.ok(payload.credentialsCard.whatsappMessage.includes('https://wahywanamaa.com/ar/teacher/login'));
    assert.ok(payload.credentialsCard.whatsappMessage.includes('https://wahywanamaa.com/ar/apps'));
    assert.ok(payload.credentialsCard.whatsappLink.startsWith('https://wa.me/201012345678?text='));
  });

  it('creates teacher with auto-generated username/password, Academy logo avatar, optional Ijazah, and credentialsCard', async () => {
    let createdUserDoc = null;
    let createdTeacherDoc = null;

    User.findOne = () => chainable(null);
    User.create = async (data) => {
      createdUserDoc = { _id: oid(), ...data };
      return createdUserDoc;
    };
    Teacher.create = async (data) => {
      createdTeacherDoc = {
        _id: oid(),
        ...data,
        save: async function save() { return this; },
      };
      return createdTeacherDoc;
    };

    const res = await requestJson('POST', '/api/admin/teachers', {
      body: {
        name: 'أحمد محمود',
        phone: '01012345678',
        gender: 'male',
        country: 'مصر',
        city: 'الجيزة',
        selectedIjazat: [],
        sendCredentials: true,
      },
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.reviewRequired, true);
    assert.equal(createdTeacherDoc.status, 'pending');
    assert.equal(createdTeacherDoc.isVerified, false);
    assert.equal(createdTeacherDoc.media.profilePhoto, '/assets/logo.png');
    assert.equal(createdTeacherDoc.quranInfo.numberOfIjazat, 0);
    assert.equal(createdTeacherDoc.documents.ijazatAvailable, false);
    assert.ok(createdUserDoc.username && createdUserDoc.username.length >= 3);
    assert.equal(createdUserDoc.mustChangePassword, true);
    assert.ok(res.body.credentialsCard.temporaryPassword.startsWith('Wn-'));
    assert.equal(res.body.credentialsCard.username, createdUserDoc.username);
    assert.equal(res.body.credentialsCard.email, '');
    assert.ok(res.body.credentialsCard.whatsappLink.startsWith('https://wa.me/201012345678?text='));
    assert.equal(createdTeacherDoc.credentialsDispatch.sendCount, 1);
    assert.ok(auditLogs.some((a) => a.action === 'teacher.created-by-admin'));
    const auditEntry = auditLogs.find((a) => a.action === 'teacher.created-by-admin');
    assert.equal(auditEntry.metadata.password, undefined);
  });

  it('enforces female photo privacy (Academy logo) while keeping admin-uploaded videos and optional Ijazah selections cleanly', async () => {
    let createdTeacherDoc = null;
    User.findOne = () => chainable(null);
    User.create = async (data) => ({ _id: oid(), ...data });
    Teacher.create = async (data) => {
      createdTeacherDoc = {
        _id: oid(),
        ...data,
        save: async function save() { return this; },
      };
      return createdTeacherDoc;
    };

    const res = await requestJson('POST', '/api/admin/teachers', {
      body: {
        name: 'هاجر وليد',
        phone: '01122334455',
        gender: 'female',
        country: 'مصر',
        city: 'الإسكندرية',
        selectedIjazat: ['رواية حفص عن عاصم', 'متن تحفة الأطفال'],
        sheikhName: 'الشيخ محمد عبد الله',
        uploadedFiles: {
          profilePhoto: '/uploads/teachers/public/ignored-female.jpg',
          introductionVideo: '/uploads/teachers/public/motion-intro.mp4',
          recitationVideo: '/uploads/teachers/public/motion-recitation.mp4',
          ijazat: ['/uploads/private/teachers/ijazah-1.pdf'],
        },
      },
    });

    assert.equal(res.status, 201);
    assert.equal(createdTeacherDoc.media.profilePhoto, '/assets/logo.png');
    assert.equal(createdTeacherDoc.media.introductionVideo, '/uploads/teachers/public/motion-intro.mp4');
    assert.equal(createdTeacherDoc.media.recitationVideo, '/uploads/teachers/public/motion-recitation.mp4');
    assert.equal(createdTeacherDoc.quranInfo.numberOfIjazat, 2);
    assert.equal(createdTeacherDoc.quranInfo.ijazaType, 'رواية حفص عن عاصم، متن تحفة الأطفال');
    assert.equal(createdTeacherDoc.documents.ijazatAvailable, true);
    assert.deepEqual(createdTeacherDoc.documents.ijazat, ['/uploads/private/teachers/ijazah-1.pdf']);
  });

  it('dispatches rotated credentials via POST /api/admin/teachers/:id/dispatch-credentials and blocks non-admins', async () => {
    const teacherId = oid();
    const userId = oid();

    const forbidden = await requestJson('POST', `/api/admin/teachers/${teacherId}/dispatch-credentials`, {
      token: studentToken,
      body: { resetPassword: true },
    });
    assert.equal(forbidden.status, 403);

    let savedUser = false;
    let savedTeacher = false;
    const mockUser = {
      _id: userId,
      name: 'الشيخ طارق',
      username: '',
      email: 'tariq@example.com',
      phone: '+201099887766',
      whatsappPhone: '+201099887766',
      password: 'OldHashedPassword',
      refreshTokenVersion: 2,
      mustChangePassword: false,
      save: async function save() { savedUser = true; return this; },
    };
    const mockTeacher = {
      _id: teacherId,
      user: userId,
      status: 'approved',
      isVerified: true,
      personalInfo: { fullName: 'الشيخ طارق', phone: '+201099887766', whatsapp: '+201099887766' },
      credentialsDispatch: { sendCount: 0 },
      save: async function save() { savedTeacher = true; return this; },
    };

    Teacher.findById = () => chainable(mockTeacher);
    User.findById = () => chainable(mockUser);
    User.findOne = () => chainable(null);

    const res = await requestJson('POST', `/api/admin/teachers/${teacherId}/dispatch-credentials`, {
      body: { resetPassword: true, sendNow: true },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(savedUser, true);
    assert.equal(savedTeacher, true);
    assert.equal(mockUser.refreshTokenVersion, 3);
    assert.equal(mockUser.mustChangePassword, true);
    assert.ok(mockUser.username && mockUser.username.length >= 3);
    assert.ok(res.body.credentialsCard.temporaryPassword.startsWith('Wn-'));
    assert.equal(res.body.credentialsCard.isApproved, true);
    assert.equal(mockTeacher.credentialsDispatch.sendCount, 1);

    const auditEntry = auditLogs.find((a) => a.action === 'teacher.credentials.dispatched');
    assert.ok(auditEntry);
    assert.equal(auditEntry.metadata.rotatedCredentials, true);
    assert.equal(auditEntry.metadata.password, undefined);
  });

  it('allows signing in via username on POST /api/auth/login alongside phone and email', async () => {
    const origUserFind = User.find;
    const origTeacherFindOne = Teacher.findOne;
    const userId = oid();
    let capturedQuery = null;

    const mockUser = {
      _id: userId,
      name: 'الشيخ أحمد',
      username: 'sh.ahmed24',
      email: 'teacher-phone-201012345678@phone.wahywanamaa.local',
      phone: '+201012345678',
      role: 'teacher',
      isActive: true,
      refreshTokenVersion: 0,
      comparePassword: async (candidate) => candidate === 'Wn-4829-Km7',
      save: async function save() { return this; },
      toObject: function toObject() {
        return {
          _id: this._id,
          name: this.name,
          username: this.username,
          email: this.email,
          phone: this.phone,
          role: this.role,
          isActive: this.isActive,
        };
      },
    };

    try {
      User.find = (query) => {
        capturedQuery = query;
        return chainable([mockUser]);
      };
      Teacher.findOne = () => chainable({
        _id: oid(),
        user: userId,
        status: 'approved',
        isVerified: true,
      });

      const res = await requestJson('POST', '/api/auth/login', {
        token: '',
        body: { identifier: 'SH.AHMED24', password: 'Wn-4829-Km7' },
      });

      assert.equal(res.status, 200);
      assert.ok(res.body.accessToken);
      assert.ok(capturedQuery.$or.some((clause) => clause.username === 'sh.ahmed24'));
    } finally {
      User.find = origUserFind;
      Teacher.findOne = origTeacherFindOne;
    }
  });
});
