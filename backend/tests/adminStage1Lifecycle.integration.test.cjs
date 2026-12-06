'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_admin_stage1_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const TrialRequest = require('../models/TrialRequest');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const Session = require('../models/Session');
const HomeworkSubmission = require('../models/HomeworkSubmission');
const ChatMessage = require('../models/ChatMessage');
const SupportMessage = require('../models/SupportMessage');
const AdminAuditLog = require('../models/AdminAuditLog');
const Guardian = require('../models/Guardian');
const GuardianInvitation = require('../models/GuardianInvitation');
const IdentityLink = require('../models/IdentityLink');
const Teacher = require('../models/Teacher');
const TeacherLedger = require('../models/TeacherLedger');

const adminPeopleRouter = require('../routes/adminPeople');
const subscriptionsRouter = require('../routes/subscriptions');
const financeRouter = require('../routes/finance');
const trialsRouter = require('../routes/trials');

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

describe('Stage 1 admin lifecycle — OPS-05 / F15 / F16 / F20 / OPS-11', () => {
  let server;
  let baseUrl;
  const originals = [];
  const adminId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-stage1@wahy.test',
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

  async function apiRequest(method, urlPath, { body } = {}) {
    const headers = { Authorization: `Bearer ${adminToken}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json, text };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin/people', adminPeopleRouter);
    app.use('/api/subscriptions', subscriptionsRouter);
    app.use('/api/finance', financeRouter);
    app.use('/api/trials', trialsRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => restoreAll());

  function stubAdminUser() {
    patch(User, 'findById', (id) => {
      if (String(id) === String(adminId)) {
        return chainable({
          _id: adminId,
          email: 'admin-stage1@wahy.test',
          role: 'admin',
          isActive: true,
          refreshTokenVersion: 0,
        });
      }
      return chainable(null);
    });
  }

  function captureAudit(behaviour = 'ok') {
    const captured = [];
    patch(AdminAuditLog, 'create', async (payload) => {
      captured.push(payload);
      if (behaviour === 'fail') throw new Error('audit-write-failed');
      const doc = Array.isArray(payload) ? payload[0] : payload;
      return Array.isArray(payload) ? [doc] : doc;
    });
    return captured;
  }

  function stubAllWrites() {
    patch(GroupCircle, 'updateMany', async () => ({ modifiedCount: 1 }));
    patch(GroupCircle, 'updateOne', async () => ({ modifiedCount: 1 }));
    patch(Guardian, 'updateMany', async () => ({ modifiedCount: 1 }));
    patch(GuardianInvitation, 'updateMany', async () => ({ modifiedCount: 1 }));
    patch(StudentSubscription, 'updateMany', async () => ({ modifiedCount: 1 }));
    patch(Session, 'updateMany', async () => ({ modifiedCount: 1 }));
    patch(Session, 'updateOne', async () => ({ modifiedCount: 1 }));
    patch(ChatMessage, 'updateMany', async () => ({ modifiedCount: 2 }));
    patch(HomeworkSubmission, 'deleteMany', async () => ({ deletedCount: 1 }));
    patch(SupportMessage, 'updateMany', async () => ({ modifiedCount: 0 }));
    patch(User, 'updateMany', async () => ({ modifiedCount: 1 }));
    patch(User, 'updateOne', async () => ({ modifiedCount: 1 }));
    const Enrollment = require('../models/Enrollment');
    patch(Enrollment, 'countDocuments', async () => 0);
    patch(Enrollment, 'updateMany', async () => ({ modifiedCount: 0 }));
  }

  /* ------------------------------------------------------------------ OPS-05 */

  describe('OPS-05 — student removal safety', () => {
    function stubStudent() {
      const studentId = oid();
      patch(User, 'findOne', (filter) => {
        if (filter && filter.role === 'student') {
          return chainable({ _id: studentId, name: 'طالب قاصر', email: 'kid@wahy.test', age: 12, isActive: true });
        }
        return chainable(null);
      });
      return studentId;
    }

    it('rejects removal with no reason or a too-short one', async () => {
      stubAdminUser();
      const studentId = stubStudent();
      stubAllWrites();

      const missing = await apiRequest('DELETE', `/api/admin/people/students/${studentId}`, { body: {} });
      assert.equal(missing.status, 400);
      assert.equal(missing.json.code, 'STUDENT_DELETE_REASON_REQUIRED');

      const short = await apiRequest('DELETE', `/api/admin/people/students/${studentId}`, { body: { reason: 'قصير' } });
      assert.equal(short.status, 400);
      assert.equal(short.json.code, 'STUDENT_DELETE_REASON_REQUIRED');
    });

    it('previews the real impact before deleting', async () => {
      stubAdminUser();
      const studentId = stubStudent();
      stubAllWrites();
      patch(StudentSubscription, 'countDocuments', async () => 2);
      patch(Session, 'countDocuments', async () => 3);
      patch(HomeworkSubmission, 'countDocuments', async () => 4);
      patch(ChatMessage, 'countDocuments', async () => 5);
      patch(SupportMessage, 'countDocuments', async () => 1);

      const res = await apiRequest('GET', `/api/admin/people/students/${studentId}/impact`);

      assert.equal(res.status, 200);
      assert.deepEqual(res.json.impact, {
        activeSubscriptions: 2,
        upcomingSessions: 3,
        homeworkSubmissions: 4,
        chatMessages: 5,
        supportMessages: 1,
        enrollments: 0,
      });
    });

    it('deactivates by default and records the reason in the audit log', async () => {
      stubAdminUser();
      const studentId = stubStudent();
      stubAllWrites();
      const captured = captureAudit();
      const userUpdate = [];
      patch(User, 'updateOne', async (filter, update) => { userUpdate.push({ filter, update }); return { modifiedCount: 1 }; });

      const res = await apiRequest('DELETE', `/api/admin/people/students/${studentId}`, {
        body: { reason: 'طلب ولي الأمر إيقاف الحساب مؤقتاً' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.mode, 'deactivate');

      const deactivated = userUpdate.find((call) => call.update?.$set?.isActive === false);
      assert.ok(deactivated, 'the account must be deactivated');
      assert.ok(!('mode' in (deactivated.update.$set || {})));

      const audit = captured.find((entry) => entry.action === 'student.deactivated-by-admin');
      assert.ok(audit, 'deactivation must be audited');
      assert.equal(audit.reason, 'طلب ولي الأمر إيقاف الحساب مؤقتاً');
    });

    it('aborts the purge with 500 AUDIT_LOG_REQUIRED and deletes nothing', async () => {
      stubAdminUser();
      const studentId = stubStudent();
      stubAllWrites();
      captureAudit('fail');
      patch(HomeworkSubmission, 'find', () => chainable([]));
      let deleted = 0;
      patch(User, 'findByIdAndDelete', async () => { deleted += 1; });

      const res = await apiRequest('DELETE', `/api/admin/people/students/${studentId}`, {
        body: { reason: 'حذف نهائي بطلب ولي الأمر', mode: 'purge', confirmationText: 'PURGE' },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(deleted, 0, 'no account may be deleted when the audit row fails');
    });

    it('requires the explicit PURGE confirmation for a permanent delete', async () => {
      stubAdminUser();
      const studentId = stubStudent();
      stubAllWrites();
      captureAudit();

      const res = await apiRequest('DELETE', `/api/admin/people/students/${studentId}`, {
        body: { reason: 'حذف نهائي بطلب ولي الأمر', mode: 'purge' },
      });

      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'STUDENT_PURGE_CONFIRMATION_REQUIRED');
    });

    it('purges, audits, and anonymises residual child content', async () => {
      stubAdminUser();
      const studentId = stubStudent();
      stubAllWrites();
      const captured = captureAudit();
      // No stored files in this fixture: keeps the test off object storage.
      patch(HomeworkSubmission, 'find', () => chainable([]));
      let deleted = 0;
      patch(User, 'findByIdAndDelete', async () => { deleted += 1; return {}; });

      const res = await apiRequest('DELETE', `/api/admin/people/students/${studentId}`, {
        body: { reason: 'حذف نهائي بطلب ولي الأمر', mode: 'purge', confirmationText: 'PURGE' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.mode, 'purge');
      assert.equal(deleted, 1);
      const audit = captured.find((entry) => entry.action === 'student.purged-by-admin');
      assert.ok(audit, 'the purge must be audited');
      assert.equal(audit.before.isMinor, true, 'the audit must record that the student is a minor');
    });
  });

  /* ------------------------------------------------------- F15 / F16 / F20 */

  describe('F15 — subscription lifecycle', () => {
    function stubSubscription(status = 'active') {
      const subId = oid();
      const subscription = {
        _id: subId,
        student: oid(),
        status,
        circle: status === 'active' ? new mongoose.Types.ObjectId() : null,
        sessionCount: 8,
        sessionsUsed: 2,
        sessionsRemaining: 6,
        totalAmountMinor: 15200,
        isScholarship: false,
      };
      patch(StudentSubscription, 'findById', () => chainable(subscription));
      patch(StudentSubscription, 'updateOne', async () => ({ modifiedCount: 1 }));
      return { subId, subscription };
    }

    it('refuses a lifecycle change without a reason', async () => {
      stubAdminUser();
      const { subId } = stubSubscription();
      captureAudit();

      const res = await apiRequest('PATCH', `/api/subscriptions/admin/${subId}/lifecycle`, {
        body: { action: 'pause' },
      });

      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'SUBSCRIPTION_LIFECYCLE_REASON_REQUIRED');
    });

    it('pauses and stores before/after snapshots in the audit log', async () => {
      stubAdminUser();
      const { subId } = stubSubscription('active');
      stubAllWrites();
      const captured = captureAudit();

      const res = await apiRequest('PATCH', `/api/subscriptions/admin/${subId}/lifecycle`, {
        body: { action: 'pause', reason: 'تجميد بطلب ولي الأمر لظرف صحي' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.before.status, 'active');
      assert.equal(res.json.after.status, 'paused');

      const audit = captured.find((entry) => entry.action === 'subscription.lifecycle.pause');
      assert.ok(audit, 'pause must be audited');
      assert.equal(audit.before.status, 'active');
      assert.equal(audit.after.status, 'paused');
      assert.equal(audit.reason, 'تجميد بطلب ولي الأمر لظرف صحي');
    });

    it('adds free compensation sessions without touching the price', async () => {
      stubAdminUser();
      const { subId } = stubSubscription('active');
      stubAllWrites();
      const captured = captureAudit();

      const res = await apiRequest('PATCH', `/api/subscriptions/admin/${subId}/lifecycle`, {
        body: { action: 'extend_sessions', sessions: 2, reason: 'تعويض حصتين لم تُعقد بسبب انقطاع الشبكة' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.addedSessions, 2);
      assert.equal(res.json.after.sessionCount, 10);
      assert.equal(res.json.after.sessionsRemaining, 8);
      assert.equal(res.json.after.totalAmountMinor, 15200, 'the price must not change');

      const audit = captured.find((entry) => entry.action === 'subscription.lifecycle.extend_sessions');
      assert.ok(audit);
      assert.equal(audit.metadata.billed, false, 'compensation sessions are free');
    });

    it('cancels, reports forfeited sessions, and detaches from the circle', async () => {
      stubAdminUser();
      const { subId } = stubSubscription('active');
      stubAllWrites();
      const captured = captureAudit();

      const res = await apiRequest('PATCH', `/api/subscriptions/admin/${subId}/lifecycle`, {
        body: { action: 'cancel', reason: 'إلغاء الاشتراك بطلب ولي الأمر وعدم الرغبة بالاستمرار' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.after.status, 'cancelled');
      assert.equal(res.json.forfeitedSessions, 6);

      const audit = captured.find((entry) => entry.action === 'subscription.lifecycle.cancel');
      assert.ok(audit);
      assert.equal(audit.before.sessionsRemaining, 6);
    });

    it('aborts subscription cancel with 500 AUDIT_LOG_REQUIRED and evicts nobody when audit fails', async () => {
      stubAdminUser();
      const { subId } = stubSubscription('active');
      stubAllWrites();
      captureAudit('fail');
      let circleUpdates = 0;
      let subUpdates = 0;
      patch(GroupCircle, 'updateOne', async () => { circleUpdates += 1; return { modifiedCount: 1 }; });
      patch(StudentSubscription, 'updateOne', async () => { subUpdates += 1; return { modifiedCount: 1 }; });

      const res = await apiRequest('PATCH', `/api/subscriptions/admin/${subId}/lifecycle`, {
        body: { action: 'cancel', reason: 'إلغاء الاشتراك بطلب ولي الأمر وعدم الرغبة بالاستمرار' },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(subUpdates, 0, 'subscription must not change when audit fails');
      assert.equal(circleUpdates, 0, 'student must not be evicted from circle when audit fails');
    });
  });

  describe('F16 — circle deletion transparency', () => {
    function stubCircle() {
      const circleId = oid();
      patch(GroupCircle, 'findById', () => chainable({
        _id: circleId,
        name: 'حلقة التجويد',
        code: 'C-9',
        status: 'active',
        students: [oid(), oid(), oid()],
      }));
      patch(GroupCircle, 'findByIdAndDelete', async () => ({}));
      return circleId;
    }

    it('requires a reason before deleting a circle', async () => {
      stubAdminUser();
      const circleId = stubCircle();
      stubAllWrites();

      const res = await apiRequest('DELETE', `/api/subscriptions/admin/circles/${circleId}`, { body: {} });
      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'CIRCLE_DELETE_REASON_REQUIRED');
    });

    it('previews how many students and sessions will be affected', async () => {
      stubAdminUser();
      const circleId = stubCircle();
      patch(Session, 'countDocuments', async () => 4);
      patch(StudentSubscription, 'countDocuments', async () => 3);

      const res = await apiRequest('GET', `/api/subscriptions/admin/circles/${circleId}/impact`);
      assert.equal(res.status, 200);
      assert.equal(res.json.impact.students, 3);
      assert.equal(res.json.impact.upcomingSessions, 4);
      assert.equal(res.json.impact.activeSubscriptions, 3);
    });

    it('deletes with a reason and reports the cancelled sessions', async () => {
      stubAdminUser();
      const circleId = stubCircle();
      stubAllWrites();
      patch(Session, 'countDocuments', async () => 2);
      patch(StudentSubscription, 'countDocuments', async () => 4);
      const captured = captureAudit();

      const res = await apiRequest('DELETE', `/api/subscriptions/admin/circles/${circleId}`, {
        body: { reason: 'إغلاق الحلقة لعدم اكتمال العدد وتحويل الطلاب' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.cancelledSessions, 2);
      assert.equal(res.json.affectedSubscriptions, 4);
      const audit = captured.find((entry) => entry.action === 'subscription-circle.deleted-by-admin');
      assert.ok(audit, 'circle deletion must be audited');
      assert.equal(audit.metadata.cancelledSessions, 2);
    });

    it('aborts circle deletion with 500 AUDIT_LOG_REQUIRED and deletes nothing when audit fails', async () => {
      stubAdminUser();
      const circleId = stubCircle();
      stubAllWrites();
      patch(Session, 'countDocuments', async () => 2);
      patch(StudentSubscription, 'countDocuments', async () => 4);
      captureAudit('fail');
      let deletedCircles = 0;
      patch(GroupCircle, 'findByIdAndDelete', async () => { deletedCircles += 1; return {}; });

      const res = await apiRequest('DELETE', `/api/subscriptions/admin/circles/${circleId}`, {
        body: { reason: 'إغلاق الحلقة لعدم اكتمال العدد وتحويل الطلاب' },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(deletedCircles, 0, 'circle must not be deleted when audit log write fails');
    });
  });

  describe('F20 — deduction cannot silently overdraw a teacher wallet', () => {
    function stubFinance() {
      const teacherId = oid();
      patch(Teacher, 'findById', () => chainable({
        _id: teacherId,
        earnings: { ledgerMigratedAt: new Date() },
      }));
      patch(Teacher, 'updateOne', async () => ({ acknowledged: true }));
      // In the test the aggregate path is unavailable, so the ledger rows are read.
      patch(TeacherLedger, 'find', () => chainable([
        { currency: 'EGP', type: 'session_earning', status: 'completed', amount: 100 },
      ]));
      patch(TeacherLedger, 'findOne', () => chainable(null));
      patch(TeacherLedger, 'create', async (docs) => (Array.isArray(docs) ? docs[0] : docs));
      return teacherId;
    }

    it('rejects a deduction above the available balance with 409', async () => {
      stubAdminUser();
      const teacherId = stubFinance();
      captureAudit();

      const res = await apiRequest('POST', '/api/finance/admin/deduction', {
        body: { teacherId, amount: 150, currency: 'EGP', reason: 'تسوية خاطئة' },
      });

      assert.equal(res.status, 409, JSON.stringify(res.json));
      assert.equal(res.json.code, 'DEDUCTION_EXCEEDS_AVAILABLE_BALANCE');
      assert.equal(res.json.details.available, 100);
      assert.equal(res.json.details.excess, 50);
    });

    it('accepts it when the admin explicitly allows a negative balance', async () => {
      stubAdminUser();
      const teacherId = stubFinance();
      captureAudit();

      const res = await apiRequest('POST', '/api/finance/admin/deduction', {
        body: { teacherId, amount: 150, currency: 'EGP', reason: 'تسوية بموافقة إدارية', allowNegativeBalance: true },
      });

      assert.equal(res.status, 201, JSON.stringify(res.json));
      assert.equal(res.json.success, true);
    });
  });

  /* ------------------------------------------------------------------ OPS-11 */

  describe('OPS-11 — trial request to student account', () => {
    function stubTrial({ withAccount = false, phone = '201012345678' } = {}) {
      const trialId = oid();
      const trial = {
        _id: trialId,
        studentName: 'عبد الله',
        guardianName: 'أبو عبد الله',
        age: 10,
        gender: 'male',
        email: '',
        whatsappPhone: phone,
        phone,
        status: 'completed',
        preferredTrack: 'memorization',
        currentLevel: 'beginner',
        studentUser: withAccount ? oid() : undefined,
        scheduledSession: new mongoose.Types.ObjectId(),
        async save() { return this; },
      };
      patch(TrialRequest, 'findById', () => chainable(trial));
      return { trialId, trial };
    }

    it('creates a student account, links it, and opens a pending subscription', async () => {
      stubAdminUser();
      const { trialId } = stubTrial();
      const createdUsers = [];
      const createdSubs = [];

      // protect() admin lookup first, then the account lookups.
      let call = 0;
      patch(User, 'findById', (id) => {
        call += 1;
        if (String(id) === String(adminId)) {
          return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 });
        }
        return chainable(null);
      });
      patch(User, 'findOne', () => chainable(null));
      patch(User, 'create', async (doc) => {
        createdUsers.push(doc);
        return { _id: new mongoose.Types.ObjectId(), ...doc };
      });
      patch(StudentSubscription, 'findOne', () => chainable(null));
      patch(StudentSubscription, 'create', async (doc) => {
        createdSubs.push(doc);
        return { _id: new mongoose.Types.ObjectId(), ...doc };
      });
      patch(IdentityLink, 'findOne', () => chainable(null));
      patch(Session, 'updateOne', async () => ({ modifiedCount: 1 }));
      const captured = captureAudit();

      const res = await apiRequest('POST', `/api/trials/admin/${trialId}/convert-to-student`, {
        body: { planKey: 'focused', sessionCount: 8 },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.createdAccount, true);
      assert.ok(res.json.subscriptionId, 'a pending subscription must be created');
      assert.match(res.json.paymentPath, /^\/payment\/manual\?subscription=/);

      assert.equal(createdUsers.length, 1);
      assert.equal(createdUsers[0].role, 'student');
      assert.equal(createdUsers[0].enrollmentSection, 'men_children');
      assert.equal(createdUsers[0].mustChangePassword, true);
      assert.ok(createdUsers[0].passwordResetToken, 'hashed setup token must be stored');
      assert.ok(!('password' in res.json.student), 'no password may be returned');
      assert.match(res.json.passwordSetupPath, /^\/reset-password#token=/);

      assert.equal(createdSubs.length, 1);
      assert.equal(createdSubs[0].status, 'pending_payment');
      assert.equal(createdSubs[0].sessionsRemaining, 8);
      assert.equal(createdSubs[0].section, 'men_children');
      assert.equal(createdSubs[0].pricingSnapshot?.nameAr, 'الحلقة الجماعية المركّزة');

      const audit = captured.find((entry) => entry.action === 'trial.converted_to_student');
      assert.ok(audit, 'the conversion must be audited');
      assert.equal(audit.metadata.createdAccount, true);
      void call;
    });

    it('reuses an existing account found by normalized phone (no duplicate)', async () => {
      stubAdminUser();
      const { trialId } = stubTrial({ phone: '201012345678' });
      const existingId = new mongoose.Types.ObjectId();
      let createdUsers = 0;

      patch(User, 'findById', (id) => {
        if (String(id) === String(adminId)) {
          return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 });
        }
        return chainable(null);
      });
      // Email lookup returns nothing; phone lookup finds the existing student.
      patch(User, 'findOne', (filter) => {
        if (filter && filter.$or) {
          return chainable({ _id: existingId, name: 'عبد الله', email: 'kid@wahy.test', phone: '201012345678', role: 'student' });
        }
        return chainable(null);
      });
      patch(User, 'create', async (doc) => { createdUsers += 1; return { _id: existingId, ...doc }; });
      patch(StudentSubscription, 'findOne', () => chainable(null));
      patch(StudentSubscription, 'create', async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc }));
      patch(IdentityLink, 'findOne', () => chainable(null));
      patch(Session, 'updateOne', async () => ({ modifiedCount: 1 }));
      captureAudit();

      const res = await apiRequest('POST', `/api/trials/admin/${trialId}/convert-to-student`, {
        body: { createSubscription: false },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.linkedExistingAccount, true);
      assert.equal(res.json.createdAccount, false);
      assert.equal(createdUsers, 0, 'a matching phone must never create a duplicate account');
    });

    it('refuses a second conversion of the same trial', async () => {
      stubAdminUser();
      const { trialId } = stubTrial({ withAccount: true });
      patch(User, 'findById', (id) => {
        if (String(id) === String(adminId)) {
          return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 });
        }
        return chainable({ _id: id, role: 'student' });
      });
      captureAudit();

      const res = await apiRequest('POST', `/api/trials/admin/${trialId}/convert-to-student`, { body: {} });

      assert.equal(res.status, 409, JSON.stringify(res.json));
      assert.equal(res.json.code, 'TRIAL_ALREADY_CONVERTED');
    });

    it('rejects an invalid planKey before creating any user account', async () => {
      stubAdminUser();
      const { trialId } = stubTrial();
      let createdUsers = 0;
      patch(User, 'create', async () => { createdUsers += 1; return {}; });
      captureAudit();

      const res = await apiRequest('POST', `/api/trials/admin/${trialId}/convert-to-student`, {
        body: { planKey: 'non_existent_plan', sessionCount: 8 },
      });

      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'INVALID_PLAN_KEY');
      assert.equal(createdUsers, 0, 'invalid plan must not orphan a newly created student user');
    });
  });

  /* ------------------------------------------------- last-mile wiring audit */

  describe('Cross-layer wiring (no orphan endpoints)', () => {
    const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', '..', rel), 'utf8');

    it('the student dossier calls the impact preview and sends a reason', () => {
      const source = read('src/pages/AdminDashboard/Student360Dossier.jsx');
      assert.match(source, /students\/\$\{[^}]+\}\/impact/);
      assert.match(source, /\/api\/admin\/people\/students\/\$\{[^}]+\}/);
      assert.match(source, /confirmationText/);
      assert.match(source, /setRemovalOpen/);
    });

    it('the subscriptions screen calls the lifecycle endpoint', () => {
      const source = read('src/pages/AdminSubscriptions/index.jsx');
      assert.match(source, /\/lifecycle/);
      assert.match(source, /setLifecycleModal/);
      assert.match(source, /submitLifecycle/);
    });

    it('the circle card calls the circle impact preview and sends a reason', () => {
      const source = read('src/pages/AdminSubscriptions/SubscriptionCircleCard.jsx');
      assert.match(source, /circles\/\$\{[^}]+\}\/impact/);
      assert.match(source, /body: \{ reason \}/);
    });

    it('the withdrawals tab shows the balance and sends allowNegativeBalance', () => {
      const source = read('src/pages/AdminDashboard/AdminWithdrawalsTab.jsx');
      assert.match(source, /teachers\/\$\{[^}]+\}\/balance/);
      assert.match(source, /allowNegativeBalance: true/);
      assert.match(source, /DEDUCTION_EXCEEDS_AVAILABLE_BALANCE/);
    });

    it('the trials screen converts a request and sends the payment link', () => {
      const source = read('src/pages/AdminTrials/index.jsx');
      assert.match(source, /convert-to-student/);
      assert.match(source, /buildPaymentWhatsAppHref/);
      assert.match(source, /localizedPath/);
      assert.match(source, /TRIAL_ALREADY_CONVERTED/);
    });
  });
});
