'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';
process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');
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

describe('Admin Teacher Account Access Control, Password Lock & Audited Support Login', () => {
  let server;
  let baseUrl;
  let auditLogs = [];
  let createdNotifications = [];

  const adminId = oid();
  const teacherUserId = oid();
  const teacherId = oid();
  const studentId = oid();

  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });
  const teacherToken = generateAccessToken({
    _id: teacherUserId,
    email: 'teacher@wahy.test',
    role: 'teacher',
    refreshTokenVersion: 0,
  });
  const studentToken = generateAccessToken({
    _id: studentId,
    email: 'student@wahy.test',
    role: 'student',
    refreshTokenVersion: 0,
  });

  const originals = {};
  let adminUserDoc;
  let teacherUserDoc;
  let teacherDoc;

  function requestJson(method, path, { token = adminToken, body = null } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body !== null ? JSON.stringify(body) : null;
      const req = http.request(
        `${baseUrl}${path}`,
        {
          method,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => { raw += c; });
          res.on('end', () => {
            try {
              resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : {} });
            } catch {
              resolve({ status: res.statusCode, body: raw });
            }
          });
        }
      );
      req.on('error', reject);
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  before(async () => {
    originals.userFindById = User.findById;
    originals.userFindOne = User.findOne;
    originals.userFind = User.find;
    originals.teacherFindById = Teacher.findById;
    originals.teacherFindOne = Teacher.findOne;
    originals.auditCreate = AdminAuditLog.create;
    originals.notifCreateAndSend = Notification.createAndSend;

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/auth', authRouter);

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    User.findById = originals.userFindById;
    User.findOne = originals.userFindOne;
    User.find = originals.userFind;
    Teacher.findById = originals.teacherFindById;
    Teacher.findOne = originals.teacherFindOne;
    AdminAuditLog.create = originals.auditCreate;
    Notification.createAndSend = originals.notifCreateAndSend;
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    auditLogs = [];
    createdNotifications = [];

    adminUserDoc = {
      _id: adminId,
      name: 'المدير العام',
      email: 'admin@wahy.test',
      role: 'admin',
      isActive: true,
      refreshTokenVersion: 0,
      preferences: { notifications: { email: false, push: false } },
    };

    teacherUserDoc = {
      _id: teacherUserId,
      name: 'الأستاذة هاجر وليد',
      username: 'hajar.waleed',
      email: 'hajar@wahy.test',
      phone: '+201012345678',
      whatsappPhone: '+201012345678',
      role: 'teacher',
      gender: 'female',
      isActive: true,
      password: 'OldPassword123!',
      mustChangePassword: true,
      passwordChangeLockedByAdmin: false,
      passwordChangedAt: null,
      passwordChangedBy: '',
      refreshTokenVersion: 0,
      sessionsRevokedAt: null,
      failedLoginAttempts: 0,
      lockUntil: null,
      comparePassword: async (candidate) => candidate === teacherUserDoc.password,
      save: async function save() { return this; },
      toJSON: function toJSON() {
        const clone = { ...this };
        delete clone.save;
        delete clone.toJSON;
        delete clone.comparePassword;
        return clone;
      },
    };

    teacherDoc = {
      _id: teacherId,
      user: teacherUserId,
      status: 'approved',
      isVerified: true,
      isPublic: true,
      personalInfo: {
        fullName: 'الأستاذة هاجر وليد',
        gender: 'female',
        phone: '+201012345678',
        whatsapp: '+201012345678',
      },
      credentialsDispatch: null,
      save: async function save() { return this; },
    };

    User.findById = (id) => {
      const key = String(id);
      if (key === String(adminId)) return chainable(adminUserDoc);
      if (key === String(teacherUserId)) return chainable(teacherUserDoc);
      return chainable(null);
    };
    User.findOne = (query) => {
      if (query?.passwordResetToken) return chainable(teacherUserDoc);
      return chainable(null);
    };
    User.find = (query) => {
      if (query?.role === 'admin') return chainable([adminUserDoc]);
      return chainable([]);
    };
    Teacher.findById = (id) => (String(id) === String(teacherId) ? chainable(teacherDoc) : chainable(null));
    Teacher.findOne = (query) => {
      if (query?.user && String(query.user) === String(teacherUserId)) return chainable(teacherDoc);
      return chainable(null);
    };
    AdminAuditLog.create = async (entry) => {
      auditLogs.push(entry);
      return entry;
    };
    Notification.createAndSend = async (userId, payload) => {
      createdNotifications.push({ userId: String(userId), ...payload });
      return payload;
    };
  });

  it('PUT /api/admin/teachers/:id/account-access updates username independently without changing password or revoking sessions', async () => {
    const res = await requestJson('PUT', `/api/admin/teachers/${teacherId}/account-access`, {
      body: {
        username: 'ustadha.hajar',
        passwordAction: 'keep',
        sendCredentials: false,
      },
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(teacherUserDoc.username, 'ustadha.hajar');
    assert.equal(teacherUserDoc.password, 'OldPassword123!');
    assert.equal(teacherUserDoc.refreshTokenVersion, 0);
    assert.equal(res.body.credentialsCard, null);
    assert.ok(auditLogs.some((l) => l.action === 'teacher.account-access.updated'));
  });

  it('PUT /api/admin/teachers/:id/account-access sets a custom password, stamps admin change metadata, and never logs plaintext password', async () => {
    const res = await requestJson('PUT', `/api/admin/teachers/${teacherId}/account-access`, {
      body: {
        username: 'hajar.pro',
        passwordAction: 'custom',
        newPassword: 'AcademyCustom#2027',
        sendCredentials: true,
      },
    });

    assert.equal(res.status, 200);
    assert.equal(teacherUserDoc.username, 'hajar.pro');
    assert.equal(teacherUserDoc.password, 'AcademyCustom#2027');
    assert.equal(teacherUserDoc.passwordChangedBy, 'admin');
    assert.ok(teacherUserDoc.passwordChangedAt instanceof Date);
    assert.equal(teacherUserDoc.refreshTokenVersion, 1);
    assert.equal(res.body.credentialsCard?.temporaryPassword, 'AcademyCustom#2027');
    assert.equal(res.body.credentialsCard?.username, 'hajar.pro');

    const auditEntry = auditLogs.find((l) => l.action === 'teacher.account-access.updated');
    assert.ok(auditEntry);
    assert.equal(JSON.stringify(auditEntry).includes('AcademyCustom#2027'), false);
  });

  it('toggling passwordChangeLockedByAdmin blocks teacher self-change AND email reset with 403 PASSWORD_CHANGE_LOCKED_BY_ADMIN', async () => {
    const lockRes = await requestJson('PUT', `/api/admin/teachers/${teacherId}/account-access`, {
      body: {
        passwordAction: 'keep',
        passwordChangeLockedByAdmin: true,
      },
    });
    assert.equal(lockRes.status, 200);
    assert.equal(teacherUserDoc.passwordChangeLockedByAdmin, true);
    assert.equal(teacherUserDoc.mustChangePassword, false);

    // Teacher tries POST /api/auth/change-password -> 403 blocked!
    const changeAttempt = await requestJson('POST', '/api/auth/change-password', {
      token: teacherToken,
      body: {
        currentPassword: 'OldPassword123!',
        newPassword: 'TeacherSelfNew#99',
      },
    });
    assert.equal(changeAttempt.status, 403);
    assert.equal(changeAttempt.body.code, 'PASSWORD_CHANGE_LOCKED_BY_ADMIN');
    assert.equal(teacherUserDoc.password, 'OldPassword123!');

    // Teacher tries POST /api/auth/reset-password -> 403 blocked!
    const resetAttempt = await requestJson('POST', '/api/auth/reset-password', {
      token: null,
      body: {
        token: 'valid-reset-token-123456',
        newPassword: 'TeacherResetNew#99',
      },
    });
    assert.equal(resetAttempt.status, 403);
    assert.equal(resetAttempt.body.code, 'PASSWORD_CHANGE_LOCKED_BY_ADMIN');
    assert.equal(teacherUserDoc.password, 'OldPassword123!');
  });

  it('when unlocked teacher changes own password, stamps self change metadata and notifies admins without leaking password', async () => {
    teacherUserDoc.passwordChangeLockedByAdmin = false;

    const res = await requestJson('POST', '/api/auth/change-password', {
      token: teacherToken,
      body: {
        currentPassword: 'OldPassword123!',
        newPassword: 'MySecretPersonal#88',
      },
    });

    assert.equal(res.status, 200);
    assert.equal(teacherUserDoc.password, 'MySecretPersonal#88');
    assert.equal(teacherUserDoc.passwordChangedBy, 'self');
    assert.ok(teacherUserDoc.passwordChangedAt instanceof Date);

    // Allow microtask notification promise to settle
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(createdNotifications.length >= 1);
    const adminAlert = createdNotifications[0];
    assert.equal(adminAlert.userId, String(adminId));
    assert.equal(adminAlert.type, 'teacher-update');
    assert.equal(JSON.stringify(adminAlert).includes('MySecretPersonal#88'), false);
  });

  it('POST /api/admin/teachers/:id/impersonate issues audited 45m teacher support JWT, works on /api/auth/me, and rejects abuse', async () => {
    // Non-admin blocked
    const studentDenied = await requestJson('POST', `/api/admin/teachers/${teacherId}/impersonate`, {
      token: studentToken,
    });
    assert.equal(studentDenied.status, 403);

    // Admin enters teacher support session
    const impRes = await requestJson('POST', `/api/admin/teachers/${teacherId}/impersonate`, {
      token: adminToken,
    });
    assert.equal(impRes.status, 200);
    assert.equal(impRes.body.success, true);
    assert.ok(impRes.body.accessToken);
    assert.equal(impRes.body.expiresInSeconds, 2700);
    assert.equal(impRes.body.impersonation.adminId, String(adminId));
    assert.equal(impRes.body.impersonation.teacherId, String(teacherId));
    assert.equal(teacherUserDoc.password, 'OldPassword123!'); // untouched!
    assert.equal(teacherUserDoc.refreshTokenVersion, 0); // untouched!
    assert.ok(auditLogs.some((l) => l.action === 'teacher.support-session.started'));

    const decoded = jwt.decode(impRes.body.accessToken);
    assert.equal(decoded.role, 'teacher');
    assert.equal(decoded.imp.adminId, String(adminId));

    // Verify /api/auth/me recognizes the teacher user + impersonation metadata
    const meRes = await requestJson('GET', '/api/auth/me', {
      token: impRes.body.accessToken,
    });
    assert.equal(meRes.status, 200);
    assert.equal(String(meRes.body.user._id), String(teacherUserId));
    assert.equal(meRes.body.impersonation?.adminId, String(adminId));

    // Rejects deactivated teacher
    teacherUserDoc.isActive = false;
    const deactivatedRes = await requestJson('POST', `/api/admin/teachers/${teacherId}/impersonate`, {
      token: adminToken,
    });
    assert.equal(deactivatedRes.status, 409);
    assert.equal(deactivatedRes.body.code, 'TEACHER_ACCOUNT_DEACTIVATED');

    // Rejects non-teacher role (e.g., if user record were an admin)
    teacherUserDoc.isActive = true;
    teacherUserDoc.role = 'admin';
    const roleForbidden = await requestJson('POST', `/api/admin/teachers/${teacherId}/impersonate`, {
      token: adminToken,
    });
    assert.equal(roleForbidden.status, 403);
    assert.equal(roleForbidden.body.code, 'IMPERSONATION_ROLE_FORBIDDEN');
  });
});
