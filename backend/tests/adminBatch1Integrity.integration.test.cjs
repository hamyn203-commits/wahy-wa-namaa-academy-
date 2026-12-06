'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_admin_batch1_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const Payment = require('../models/Payment');
const AdminAuditLog = require('../models/AdminAuditLog');
const TrialRequest = require('../models/TrialRequest');
const objectStorage = require('../services/objectStorage');

const adminRouter = require('../routes/admin');
const paymentsRouter = require('../routes/payments');
const teachersRouter = require('../routes/teachers');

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
    session: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('Admin Audit Batch 1 & v2 Critical Integrity Regressions (C1, H1, H2, M1, M2, Frontend Guards)', () => {
  let server;
  let baseUrl;
  const originals = [];

  const adminId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-batch1@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });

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

  async function apiRequest(method, urlPath, { body, token = adminToken } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/payments', paymentsRouter);
    app.use('/api/teachers', teachersRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => {
    restoreAll();
  });

  function stubAdminUser() {
    patch(User, 'findById', (id) => {
      if (String(id) === String(adminId)) {
        return chainable({
          _id: adminId,
          email: 'admin-batch1@wahy.test',
          role: 'admin',
          isActive: true,
          refreshTokenVersion: 0,
        });
      }
      return chainable(null);
    });
  }

  it('C1: rejects invalid teacher ID, ignores ?force=true in query, and requires reason for body force=true', async () => {
    stubAdminUser();
    const teacherId = oid();
    const teacherUserId = oid();

    const mockSession = {
      async withTransaction(fn) { return fn(); },
      async endSession() {},
    };
    patch(mongoose, 'startSession', async () => mockSession);
    patch(Teacher, 'findById', () => chainable({
      _id: teacherId,
      user: { _id: teacherUserId, name: 'Sheikh Omar', email: 'omar@wahy.test', role: 'teacher' },
      personalInfo: { fullName: 'Sheikh Omar' },
      status: 'approved',
    }));
    patch(GroupCircle, 'find', () => chainable([
      { _id: oid(), teacher: teacherId, students: [oid()], gender: 'male' },
    ]));

    // Invalid ObjectId -> 400 before transaction
    const invalidRes = await apiRequest('DELETE', '/api/admin/teachers/not-a-valid-id');
    assert.equal(invalidRes.status, 400);
    assert.equal(invalidRes.json.code, 'INVALID_TEACHER_ID');

    // Query ?force=true must be ignored -> 409 TEACHER_HAS_ACTIVE_CIRCLES
    const queryForceRes = await apiRequest('DELETE', `/api/admin/teachers/${teacherId}?force=true`);
    assert.equal(queryForceRes.status, 409);
    assert.equal(queryForceRes.json.code, 'TEACHER_HAS_ACTIVE_CIRCLES');

    // Body force=true without reason -> 400 FORCE_DELETE_REASON_REQUIRED
    const noReasonRes = await apiRequest('DELETE', `/api/admin/teachers/${teacherId}`, {
      body: { force: true, reason: '   ' },
    });
    assert.equal(noReasonRes.status, 400);
    assert.equal(noReasonRes.json.code, 'FORCE_DELETE_REASON_REQUIRED');
  });

  it('C1: runs teacher force deletion and AdminAuditLog atomically in one transaction and purges storage only after commit', async () => {
    stubAdminUser();
    const teacherId = oid();
    const teacherUserId = oid();
    const circleId = oid();
    const events = [];

    const mockSession = {
      id: 'tx-c1-ok',
      async withTransaction(fn) {
        events.push('tx:start');
        const out = await fn();
        events.push('tx:commit');
        return out;
      },
      async endSession() {
        events.push('tx:end');
      },
    };

    patch(mongoose, 'startSession', async () => mockSession);
    patch(Teacher, 'findById', () => chainable({
      _id: teacherId,
      user: { _id: teacherUserId, name: 'Sheikh Ali', email: 'ali@wahy.test', role: 'teacher' },
      personalInfo: { fullName: 'Sheikh Ali' },
      media: { profilePhoto: 'teachers/profile-ali.jpg' },
      documents: {},
      storageOwner: { userId: teacherUserId },
      status: 'approved',
    }));
    patch(GroupCircle, 'find', () => chainable([
      { _id: circleId, teacher: teacherId, students: [oid()], gender: 'male' },
    ]));
    patch(User, 'updateMany', async (_f, _u, opts) => {
      assert.equal(opts?.session, mockSession);
      events.push('user:unsetCircle');
      return { acknowledged: true };
    });
    patch(StudentSubscription, 'updateMany', async (_f, _u, opts) => {
      assert.equal(opts?.session, mockSession);
      events.push('sub:updateMany');
      return { acknowledged: true };
    });
    patch(GroupCircle, 'deleteMany', async (_f, opts) => {
      assert.equal(opts?.session, mockSession);
      events.push('circle:deleteMany');
      return { acknowledged: true };
    });
    patch(Session, 'updateMany', async (_f, _u, opts) => {
      assert.equal(opts?.session, mockSession);
      events.push('session:cancel');
      return { acknowledged: true };
    });
    patch(Teacher, 'findByIdAndDelete', async (_id, opts) => {
      assert.equal(opts?.session, mockSession);
      events.push('teacher:delete');
      return { _id: teacherId };
    });
    patch(User, 'deleteOne', async (_f, opts) => {
      assert.equal(opts?.session, mockSession);
      events.push('user:delete');
      return { acknowledged: true };
    });
    patch(AdminAuditLog, 'create', async (docs, opts) => {
      assert.ok(Array.isArray(docs));
      assert.equal(docs[0].action, 'teacher.deleted-by-admin');
      assert.equal(docs[0].reason, 'Resigned per written request');
      assert.equal(opts?.session, mockSession);
      events.push('audit:create');
      return [{ _id: oid(), ...docs[0] }];
    });
    patch(objectStorage, 'deleteOwnedObject', async () => {
      events.push('storage:delete');
      return true;
    });

    const res = await apiRequest('DELETE', `/api/admin/teachers/${teacherId}`, {
      body: { force: true, reason: 'Resigned per written request' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.deletedId, teacherId);

    const commitIdx = events.indexOf('tx:commit');
    const auditIdx = events.indexOf('audit:create');
    assert.ok(auditIdx > -1 && auditIdx < commitIdx, 'AdminAuditLog must be created BEFORE transaction commit');
    const storageIdx = events.indexOf('storage:delete');
    if (storageIdx !== -1) {
      assert.ok(storageIdx > commitIdx, 'Cloud storage purge must only run AFTER transaction commit');
    }
  });

  it('C1: aborts transaction and skips cloud storage deletion if AdminAuditLog.create fails mid-delete', async () => {
    stubAdminUser();
    const teacherId = oid();
    const teacherUserId = oid();
    let aborted = false;
    let storageDeleteCalls = 0;

    const mockSession = {
      async withTransaction(fn) {
        try {
          return await fn();
        } catch (err) {
          aborted = true;
          throw err;
        }
      },
      async endSession() {},
    };

    patch(mongoose, 'startSession', async () => mockSession);
    patch(Teacher, 'findById', () => chainable({
      _id: teacherId,
      user: { _id: teacherUserId, name: 'Sheikh Zaid', email: 'zaid@wahy.test', role: 'teacher' },
      personalInfo: { fullName: 'Sheikh Zaid' },
      media: { profilePhoto: 'teachers/profile-zaid.jpg' },
      documents: {},
      storageOwner: { userId: teacherUserId },
      status: 'approved',
    }));
    patch(GroupCircle, 'find', () => chainable([]));
    patch(StudentSubscription, 'updateMany', async () => ({ acknowledged: true }));
    patch(Session, 'updateMany', async () => ({ acknowledged: true }));
    patch(Teacher, 'findByIdAndDelete', async () => ({ _id: teacherId }));
    patch(User, 'deleteOne', async () => ({ acknowledged: true }));
    patch(AdminAuditLog, 'create', async () => {
      throw new Error('Simulated audit DB crash');
    });
    patch(objectStorage, 'deleteOwnedObject', async () => {
      storageDeleteCalls += 1;
      return true;
    });

    const res = await apiRequest('DELETE', `/api/admin/teachers/${teacherId}`, {
      body: { force: false, reason: 'Cleanup' },
    });

    assert.equal(res.status, 500);
    assert.equal(aborted, true, 'Transaction MUST abort on audit failure');
    assert.equal(storageDeleteCalls, 0, 'Cloud assets MUST NOT be purged when DB transaction aborts');
  });

  it('C1: transfers both GroupCircles and active Sessions when replacementTeacherId is provided in DELETE body', async () => {
    stubAdminUser();
    const teacherId = oid();
    const replacementId = oid();
    const teacherUserId = oid();
    let sessionUpdatePayload = null;
    let circleUpdatePayload = null;

    const mockSession = {
      async withTransaction(fn) { return fn(); },
      async endSession() {},
    };
    patch(mongoose, 'startSession', async () => mockSession);
    patch(Teacher, 'findById', (id) => {
      if (String(id) === String(teacherId)) {
        return chainable({
          _id: teacherId,
          user: { _id: teacherUserId, name: 'Teacher A', email: 'a@wahy.test', role: 'teacher' },
          personalInfo: { fullName: 'Teacher A', gender: 'male' },
          status: 'approved',
        });
      }
      if (String(id) === String(replacementId)) {
        return chainable({
          _id: replacementId,
          personalInfo: { fullName: 'Teacher B', gender: 'male' },
          status: 'approved',
          isVerified: true,
        });
      }
      return chainable(null);
    });
    patch(GroupCircle, 'find', () => chainable([
      { _id: oid(), teacher: teacherId, students: [oid()], gender: 'male', subscriptionSection: 'men' },
    ]));
    patch(GroupCircle, 'updateMany', async (_f, update) => {
      circleUpdatePayload = update;
      return { acknowledged: true };
    });
    patch(Session, 'updateMany', async (_f, update) => {
      sessionUpdatePayload = update;
      return { acknowledged: true };
    });
    patch(StudentSubscription, 'updateMany', async () => ({ acknowledged: true }));
    patch(Teacher, 'findByIdAndDelete', async () => ({ _id: teacherId }));
    patch(User, 'deleteOne', async () => ({ acknowledged: true }));
    patch(AdminAuditLog, 'create', async (docs) => [{ _id: oid(), ...docs[0] }]);

    const res = await apiRequest('DELETE', `/api/admin/teachers/${teacherId}`, {
      body: { replacementTeacherId: replacementId, reason: 'Handover to Teacher B' },
    });

    assert.equal(res.status, 200);
    assert.equal(String(circleUpdatePayload?.$set?.teacher), String(replacementId));
    assert.equal(String(sessionUpdatePayload?.$set?.teacher), String(replacementId));
    assert.equal(sessionUpdatePayload?.$set?.status, undefined, 'Sessions should be transferred, not cancelled');
  });

  it('H1: GET /api/payments/admin/manual applies q search in MongoDB query before limit(150) and in summary aggregate', async () => {
    stubAdminUser();
    const matchedStudentId = oid();
    let capturedFindQuery = null;
    let capturedAggPipeline = null;

    patch(User, 'find', () => chainable([{ _id: matchedStudentId }]));
    patch(Course, 'find', () => chainable([]));
    patch(StudentSubscription, 'find', () => chainable([]));
    patch(Payment, 'find', (query) => {
      capturedFindQuery = query;
      return chainable([]);
    });
    patch(Payment, 'aggregate', async (pipeline) => {
      capturedAggPipeline = pipeline;
      return [];
    });

    const res = await apiRequest('GET', '/api/payments/admin/manual?status=pending&q=REF-2025-OLD');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(capturedFindQuery?.$or), 'Payment.find must receive $or search filter at DB level');
    assert.equal(capturedFindQuery.status, 'pending');
    assert.ok(
      capturedFindQuery.$or.some((clause) => clause['manual.transferReference'] instanceof RegExp),
      'Search query must match transferReference in MongoDB'
    );
    assert.ok(
      capturedFindQuery.$or.some((clause) => clause.student?.$in?.includes(matchedStudentId)),
      'Search query must include resolved student IDs in MongoDB'
    );
    assert.ok(
      Array.isArray(capturedAggPipeline?.[0]?.$match?.$or),
      'Summary aggregation must match the same active search filter'
    );
  });

  it('H2: teacher review logs server-side pre-mutation previousStatus and ignores spoofed req.body.previousStatus', async () => {
    stubAdminUser();
    const teacherId = oid();
    const teacherUserId = oid();
    let loggedAudit = null;

    const teacherDoc = {
      _id: teacherId,
      user: teacherUserId,
      status: 'pending',
      isVerified: false,
      reviewNotes: [],
      reviewChecklist: [],
      personalInfo: { fullName: 'Ustadh Tariq', gender: 'male', country: 'Egypt' },
      media: { recitationVideo: 'https://cdn.wahywanamaa.com/recitation.mp4', profilePhoto: 'https://cdn.wahywanamaa.com/photo.jpg' },
      documents: {},
      async save() { return this; },
    };

    patch(Teacher, 'findById', () => chainable(teacherDoc));
    patch(User, 'findByIdAndUpdate', () => chainable({ _id: teacherUserId, name: 'Ustadh Tariq', email: 'tariq@wahy.test' }));
    patch(AdminAuditLog, 'create', async (doc) => {
      loggedAudit = Array.isArray(doc) ? doc[0] : doc;
      return loggedAudit;
    });

    const res = await apiRequest('PUT', `/api/teachers/admin/${teacherId}/review`, {
      body: {
        action: 'request-changes',
        note: 'Need clearer audio',
        previousStatus: 'approved', // spoofed value that MUST be ignored
      },
    });

    assert.equal(res.status, 200);
    assert.equal(loggedAudit?.metadata?.previousStatus, 'pending', 'Must log actual pre-mutation status, not spoofed body');
    assert.equal(loggedAudit?.metadata?.newStatus, 'under-review');
  });

  it('M1 & M2: /api/admin/stats computes totalHours from real Session.duration and /api/admin/audit returns countDocuments total', async () => {
    stubAdminUser();

    patch(User, 'countDocuments', async () => 12);
    patch(Teacher, 'countDocuments', async () => 4);
    patch(Session, 'countDocuments', async () => 2);
    patch(Course, 'countDocuments', async () => 3);
    patch(Enrollment, 'countDocuments', async () => 8);
    patch(GroupCircle, 'countDocuments', async () => 2);
    patch(TrialRequest, 'countDocuments', async () => 1);
    patch(Session, 'aggregate', async () => [{ _id: null, totalMinutes: 150, totalEarnings: 420 }]);

    const statsRes = await apiRequest('GET', '/api/admin/stats');
    assert.equal(statsRes.status, 200);
    // 150 minutes = 2.5 hours (NOT Math.round(2 * 0.75) = 2)
    assert.equal(statsRes.json.totalHours, 2.5);
    assert.equal(statsRes.json.totalEarnings, 420);

    patch(AdminAuditLog, 'find', () => chainable([{ _id: oid(), action: 'payment.manual.approved' }]));
    patch(AdminAuditLog, 'countDocuments', async () => 4120);

    const auditRes = await apiRequest('GET', '/api/admin/audit?limit=1');
    assert.equal(auditRes.status, 200);
    assert.equal(auditRes.json.entries.length, 1);
    assert.equal(auditRes.json.total, 4120, 'Audit total must come from countDocuments(filter), not entries.length');
  });

  it('Frontend source guards: H10, H11, H12, H13, H14, C3, C4, H3, H4 stay enforced', () => {
    const rootDir = path.resolve(__dirname, '..', '..');
    const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

    const notifBell = read('src/components/NotificationBell.jsx');
    assert.doesNotMatch(notifBell, /from\s+['"]livekit-client['"]/, 'H11: NotificationBell must not statically import livekit-client');
    assert.match(notifBell, /import\(['"]livekit-client['"]\)/, 'H11: NotificationBell must dynamically import livekit-client');

    const adminIndex = read('src/pages/AdminDashboard/index.jsx');
    assert.match(adminIndex, /lazy\(\(\)\s*=>\s*import\(['"]\.\/AdminAnalyticsTab['"]\)\)/, 'H10: AdminAnalyticsTab must be lazy-loaded');
    assert.match(adminIndex, /lazy\(\(\)\s*=>\s*import\(['"]\.\/AdminGrowthTab['"]\)\)/, 'H10: AdminGrowthTab must be lazy-loaded');
    assert.match(adminIndex, /new AbortController\(\)/, 'H4: AdminDashboard load() must guard with AbortController');
    assert.doesNotMatch(adminIndex, /!?\['overview',\s*'people',\s*'sessions',\s*'teachers'\]\.includes\(tab\)/, 'C3/C4: tabError must not be suppressed on core tabs');

    const dossier = read('src/pages/AdminDashboard/TeacherReviewDossier.jsx');
    assert.doesNotMatch(dossier, /isActive:\s*e\.target\.value/, 'H13: isActive checkbox must not use e.target.value');
    assert.match(dossier, /isActive:\s*e\.target\.checked/, 'H13: isActive checkbox must use e.target.checked');

    const adminPayments = read('src/pages/AdminPayments/index.jsx');
    assert.match(adminPayments, /confirmApprove/, 'H12: proof modal approval must require explicit confirmation step');

    const viteConfig = read('vite.config.js');
    assert.doesNotMatch(viteConfig, /return\s+['"]charts['"]/, 'H10: recharts must not be forced into a manualChunk that Rolldown links from vendor');
  });
});
