'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_admin_stage2_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Payment = require('../models/Payment');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const Session = require('../models/Session');
const SubscriptionUsage = require('../models/SubscriptionUsage');
const TeacherLedger = require('../models/TeacherLedger');
const Enrollment = require('../models/Enrollment');
const AdminAuditLog = require('../models/AdminAuditLog');
const CampaignSpend = require('../models/CampaignSpend');
const VisitorProfile = require('../models/VisitorProfile');
const IdentityLink = require('../models/IdentityLink');

const paymentsRouter = require('../routes/payments');
const adminRouter = require('../routes/admin');
const analyticsRouter = require('../routes/analytics');
const { scoreProfile } = require('../services/analyticsIntel');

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

describe('Stage 2 operations — F03 / OPS-06 / OPS-09 / campaign spend + S6/S7', () => {
  let server;
  let baseUrl;
  const originals = [];
  const adminId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-stage2@wahy.test',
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

  function installTransaction() {
    const state = { started: 0, ran: 0 };
    const session = {
      withTransaction: async (work) => {
        state.ran += 1;
        return work();
      },
      endSession: async () => {},
    };
    patch(mongoose, 'startSession', async () => {
      state.started += 1;
      return session;
    });
    return state;
  }

  function stubAdminUser() {
    patch(User, 'findById', (id) => {
      if (String(id) === String(adminId)) {
        return chainable({
          _id: adminId,
          role: 'admin',
          isActive: true,
          refreshTokenVersion: 0,
          email: 'admin-stage2@wahy.test',
        });
      }
      return chainable(null);
    });
  }

  function captureAudit(behaviour = 'ok') {
    const captured = [];
    patch(AdminAuditLog, 'create', async (payload) => {
      // Inside a transaction Mongoose is called with an ARRAY of docs; normalize
      // so assertions always see the plain entry.
      const doc = Array.isArray(payload) ? payload[0] : payload;
      captured.push(doc);
      if (behaviour === 'fail') throw new Error('audit-write-failed');
      return Array.isArray(payload) ? [doc] : doc;
    });
    return captured;
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/payments', paymentsRouter);
    app.use('/api/admin', adminRouter);
    app.use('/api/analytics', analyticsRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => restoreAll());

  /* ------------------------------------------------------------------- F03 */

  describe('F03 — atomic refund / reversal', () => {
    function stubPayment({ status = 'succeeded', refunded = 0, kind = 'subscription' } = {}) {
      const paymentId = oid();
      const saves = [];
      const payment = {
        _id: paymentId,
        kind,
        status,
        amountMinor: 20000,
        refundedAmountMinor: refunded,
        currency: 'EGP',
        student: oid(),
        subscription: kind === 'subscription' ? oid() : undefined,
        course: kind === 'course_enrollment' ? oid() : undefined,
        refunds: [],
        async save(opts) { saves.push({ status: this.status, refunded: this.refundedAmountMinor, opts }); return this; },
      };
      patch(Payment, 'findById', () => chainable(payment));
      return { paymentId, payment, saves };
    }

    it('rejects a refund without a reference or reason', async () => {
      stubAdminUser();
      const { paymentId } = stubPayment();
      installTransaction();
      captureAudit();

      const noRef = await apiRequest('POST', `/api/payments/admin/${paymentId}/refund`, {
        body: { amount: 50, reason: 'سبب استرداد كافٍ جداً' },
      });
      assert.equal(noRef.status, 400);
      assert.equal(noRef.json.code, 'REFUND_REFERENCE_REQUIRED');

      const noReason = await apiRequest('POST', `/api/payments/admin/${paymentId}/refund`, {
        body: { amount: 50, refundReference: 'TRX-1' },
      });
      assert.equal(noReason.status, 400);
      assert.equal(noReason.json.code, 'REFUND_REASON_REQUIRED');
    });

    it('records a partial refund and keeps the payment open', async () => {
      stubAdminUser();
      const { paymentId, payment, saves } = stubPayment({ refunded: 0 });
      installTransaction();
      const audit = captureAudit();
      patch(StudentSubscription, 'findById', () => chainable(null));

      const res = await apiRequest('POST', `/api/payments/admin/${paymentId}/refund`, {
        body: { amount: 50, refundReference: 'TRX-REF-1', reason: 'استرداد جزئي بطلب ولي الأمر' },
      });

      assert.equal(res.status, 201, JSON.stringify(res.json));
      assert.equal(res.json.refund.status, 'partially_refunded');
      assert.equal(res.json.refund.refundedAmountMinor, 5000);
      assert.equal(res.json.refund.remainingMinor, 15000);
      assert.equal(payment.refunds.length, 1);
      assert.equal(payment.refunds[0].amountMinor, 5000);
      assert.equal(saves.length, 1, 'the payment must be persisted exactly once');

      const entry = audit.find((row) => row.action === 'payment.partially_refunded');
      assert.ok(entry, 'partial refund must be audited');
      assert.equal(entry.before.refundedAmountMinor, 0);
      assert.equal(entry.after.refundedAmountMinor, 5000);
    });

    it('completes a full refund, revokes access, and lands on "refunded"', async () => {
      stubAdminUser();
      const { paymentId, payment } = stubPayment({ refunded: 5000 });
      installTransaction();
      captureAudit();

      const subscriptionId = payment.subscription;
      const subscription = {
        _id: subscriptionId,
        student: oid(),
        circle: new mongoose.Types.ObjectId(),
        sessionsRemaining: 3,
        status: 'active',
      };
      patch(StudentSubscription, 'findById', () => chainable(subscription));
      const subWrites = [];
      patch(StudentSubscription, 'updateOne', async (filter, update) => {
        subWrites.push({ filter, update });
        return { modifiedCount: 1 };
      });
      patch(GroupCircle, 'updateOne', async () => ({ modifiedCount: 1 }));
      patch(User, 'updateOne', async () => ({ modifiedCount: 1 }));
      patch(Session, 'updateMany', async () => ({ modifiedCount: 1 }));

      const res = await apiRequest('POST', `/api/payments/admin/${paymentId}/refund`, {
        body: { refundReference: 'TRX-REF-2', reason: 'استرداد كامل وإلغاء الاشتراك نهائياً' },
      });

      assert.equal(res.status, 201, JSON.stringify(res.json));
      assert.equal(res.json.refund.status, 'refunded');
      assert.equal(res.json.refund.revokeAccess, true);
      assert.equal(res.json.refund.droppedSessions, 3);
      assert.equal(subWrites.length, 1);
      assert.equal(subWrites[0].update.$set.status, 'cancelled');
      assert.equal(payment.status, 'refunded');
      assert.equal(payment.refundedAmountMinor, 20000);
    });

    it('refuses a refund larger than the refundable remainder', async () => {
      stubAdminUser();
      const { paymentId } = stubPayment({ refunded: 15000 });
      installTransaction();
      captureAudit();

      const res = await apiRequest('POST', `/api/payments/admin/${paymentId}/refund`, {
        body: { amount: 100, refundReference: 'TRX-REF-3', reason: 'محاولة استرداد تفوق المتبقي' },
      });

      assert.equal(res.status, 409, JSON.stringify(res.json));
      assert.equal(res.json.code, 'REFUND_EXCEEDS_REMAINING_AMOUNT');
      assert.equal(res.json.details.remainingMinor, 5000);
    });

    it('rolls back completely (0 writes) when the audit row fails', async () => {
      stubAdminUser();
      const { paymentId, saves } = stubPayment({ refunded: 0 });
      installTransaction();
      captureAudit('fail');
      let subWrites = 0;
      patch(StudentSubscription, 'findById', () => chainable({
        _id: oid(), student: oid(), circle: new mongoose.Types.ObjectId(), sessionsRemaining: 2, status: 'active',
      }));
      patch(StudentSubscription, 'updateOne', async () => { subWrites += 1; return { modifiedCount: 1 }; });
      patch(GroupCircle, 'updateOne', async () => { subWrites += 1; return {}; });
      patch(User, 'updateOne', async () => { subWrites += 1; return {}; });
      patch(Session, 'updateMany', async () => { subWrites += 1; return {}; });

      const res = await apiRequest('POST', `/api/payments/admin/${paymentId}/refund`, {
        body: { amount: 50, refundReference: 'TRX-REF-4', reason: 'استرداد سيفشل سجل التدقيق له' },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(saves.length, 0, 'Payment must not be saved when the audit fails');
      assert.equal(subWrites, 0, 'no subscription/circle write may happen when the audit fails');
    });
  });

  /* ---------------------------------------------------------------- OPS-06 */

  describe('OPS-06 — administrative reschedule', () => {
    function stubSession({ status = 'accepted' } = {}) {
      const sessionId = oid();
      const session = {
        _id: sessionId,
        status,
        teacher: oid(),
        student: oid(),
        scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        duration: 60,
      };
      patch(Session, 'findById', () => chainable(session));
      return { sessionId, session };
    }

    it('reschedules, resets both reminders, and audits before/after', async () => {
      stubAdminUser();
      const { sessionId } = stubSession();
      installTransaction();
      const audit = captureAudit();
      patch(Session, 'find', () => chainable([]));
      const writes = [];
      patch(Session, 'updateOne', async (filter, update) => { writes.push(update); return { modifiedCount: 1 }; });

      const next = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reschedule`, {
        body: { scheduledAt: next, duration: 45, reason: 'إعادة جدولة بطلب المعلم لظرف طارئ' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.remindersReset, true);
      assert.equal(writes.length, 1);
      assert.equal(writes[0].$set['reminders.dayBeforeSent'], false);
      assert.equal(writes[0].$set['reminders.halfHourSent'], false);
      assert.equal(writes[0].$set.duration, 45);
      assert.equal(audit.filter((row) => row.action === 'session-control.rescheduled').length, 1);
    });

    it('refuses a slot that collides with another session of the same teacher', async () => {
      stubAdminUser();
      const { sessionId, session } = stubSession();
      installTransaction();
      captureAudit();
      const clashStart = Date.now() + 2 * 24 * 60 * 60 * 1000;
      patch(Session, 'find', () => chainable([
        { _id: oid(), scheduledAt: new Date(clashStart), duration: 60 },
      ]));
      patch(Session, 'updateOne', async () => ({ modifiedCount: 1 }));

      const clashAt = new Date(clashStart + 30 * 60 * 1000).toISOString();
      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reschedule`, {
        body: { scheduledAt: clashAt, reason: 'محاولة جدولة تتعارض مع حصة أخرى' },
      });

      assert.equal(res.status, 409, JSON.stringify(res.json));
      assert.equal(res.json.code, 'TEACHER_SLOT_CONFLICT');
      void session;
    });

    it('rolls back (0 session writes) when the audit fails', async () => {
      stubAdminUser();
      const { sessionId } = stubSession();
      installTransaction();
      captureAudit('fail');
      patch(Session, 'find', () => chainable([]));
      let writes = 0;
      patch(Session, 'updateOne', async () => { writes += 1; return { modifiedCount: 1 }; });

      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reschedule`, {
        body: { scheduledAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(), reason: 'جدولة سيفشل تدقيقها' },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(writes, 0);
    });
  });

  /* ---------------------------------------------------------------- OPS-09 */

  describe('OPS-09 — reversing a wrong completion', () => {
    function stubCompletedSession() {
      const sessionId = oid();
      const session = {
        _id: sessionId,
        status: 'completed',
        teacher: oid(),
        student: oid(),
        duration: 60,
        earnings: { amount: 250, status: 'pending' },
      };
      patch(Session, 'findById', () => chainable(session));
      return { sessionId, session };
    }

    function stubUsages(count = 1) {
      const subscriptionId = oid();
      const usages = Array.from({ length: count }, () => ({ _id: oid(), subscription: subscriptionId, outcome: 'consumed' }));
      patch(SubscriptionUsage, 'find', () => chainable(usages));
      const usageWrites = [];
      patch(SubscriptionUsage, 'updateOne', async (filter, update) => { usageWrites.push(update); return { modifiedCount: 1 }; });
      patch(StudentSubscription, 'findById', () => chainable({
        _id: subscriptionId,
        student: oid(),
        circle: new mongoose.Types.ObjectId(),
        status: 'completed',
        sessionsUsed: 2,
        sessionsRemaining: 0,
        sessionCount: 2,
      }));
      const subWrites = [];
      patch(StudentSubscription, 'updateOne', async (filter, update) => { subWrites.push(update); return { modifiedCount: 1 }; });
      return { subscriptionId, usages, usageWrites, subWrites };
    }

    it('restores the credit and appends exactly one reversal ledger entry', async () => {
      stubAdminUser();
      const { sessionId } = stubCompletedSession();
      installTransaction();
      const audit = captureAudit();
      const { subWrites, usageWrites } = stubUsages(1);

      const earning = { teacher: oid(), amount: 250, currency: 'EGP', attendeesCount: 1 };
      let findOneCalls = 0;
      patch(TeacherLedger, 'findOne', async () => {
        findOneCalls += 1;
        return findOneCalls === 1 ? earning : null;
      });
      const ledgerWrites = [];
      patch(TeacherLedger, 'create', async (docs) => { ledgerWrites.push(docs[0]); return docs; });
      const sessionWrites = [];
      patch(Session, 'updateOne', async (filter, update) => { sessionWrites.push(update); return { modifiedCount: 1 }; });

      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reverse-completion`, {
        body: {
          targetStatus: 'accepted',
          reason: 'أُغلقت الحصة بالخطأ قبل موعدها الفعلي بسبب خلل',
          confirmationText: 'REVERSE',
        },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.reversedSubscriptions, 1);
      assert.equal(res.json.ledgerReversed, true);

      assert.equal(subWrites.length, 1);
      assert.equal(subWrites[0].$set.sessionsUsed, 1);
      assert.equal(subWrites[0].$set.sessionsRemaining, 1);
      assert.equal(subWrites[0].$set.status, 'active');

      assert.equal(usageWrites.length, 1);
      assert.equal(usageWrites[0].$set.outcome, 'reversed');

      assert.equal(ledgerWrites.length, 1);
      assert.equal(ledgerWrites[0].type, 'deduction');
      assert.equal(ledgerWrites[0].amount, 250);
      assert.equal(ledgerWrites[0].idempotencyKey, `reversal:session:${sessionId}`);

      assert.equal(sessionWrites.length, 1);
      assert.equal(sessionWrites[0].$set['earnings.status'], 'cancelled');
      assert.equal(sessionWrites[0].$set.status, 'accepted');

      const entry = audit.find((row) => row.action === 'session-control.completion-reversed');
      assert.ok(entry, 'the reversal must be audited');
      assert.equal(entry.before.status, 'completed');
    });

    it('refuses a second reversal of the same session', async () => {
      stubAdminUser();
      const sessionId = oid();
      patch(Session, 'findById', () => chainable({ _id: sessionId, status: 'accepted', teacher: oid() }));
      installTransaction();
      captureAudit();

      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reverse-completion`, {
        body: {
          targetStatus: 'cancelled',
          reason: 'محاولة عكس ثانية لنفس الحصة بعد نجاح الأولى',
          confirmationText: 'REVERSE',
        },
      });

      assert.equal(res.status, 409, JSON.stringify(res.json));
      assert.equal(res.json.code, 'SESSION_NOT_COMPLETED');
    });

    it('requires the REVERSE confirmation and a long reason', async () => {
      stubAdminUser();
      const { sessionId } = stubCompletedSession();
      installTransaction();
      captureAudit();

      const noConfirm = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reverse-completion`, {
        body: { targetStatus: 'accepted', reason: 'سبب طويل بما يكفي لعكس الإغلاق' },
      });
      assert.equal(noConfirm.status, 400);
      assert.equal(noConfirm.json.code, 'REVERSE_CONFIRMATION_REQUIRED');

      const shortReason = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reverse-completion`, {
        body: { targetStatus: 'accepted', reason: 'قصير', confirmationText: 'REVERSE' },
      });
      assert.equal(shortReason.status, 400);
      assert.equal(shortReason.json.code, 'REVERSE_REASON_REQUIRED');
    });

    it('rolls back (0 credit and 0 ledger writes) when the audit fails', async () => {
      stubAdminUser();
      const { sessionId } = stubCompletedSession();
      installTransaction();
      captureAudit('fail');
      let subWrites = 0;
      let ledgerWrites = 0;
      let sessionWrites = 0;
      patch(SubscriptionUsage, 'find', () => chainable([{ _id: oid(), subscription: oid(), outcome: 'consumed' }]));
      patch(StudentSubscription, 'findById', () => chainable({
        _id: oid(), student: oid(), circle: null, status: 'completed', sessionsUsed: 1, sessionsRemaining: 0,
      }));
      patch(StudentSubscription, 'updateOne', async () => { subWrites += 1; return {}; });
      patch(SubscriptionUsage, 'updateOne', async () => { subWrites += 1; return {}; });
      patch(TeacherLedger, 'findOne', async () => ({ teacher: oid(), amount: 250, currency: 'EGP' }));
      patch(TeacherLedger, 'create', async (docs) => { ledgerWrites += 1; return docs; });
      patch(Session, 'updateOne', async () => { sessionWrites += 1; return {}; });

      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reverse-completion`, {
        body: {
          targetStatus: 'cancelled',
          reason: 'عكس سيفشل سجل التدقيق الخاص به تماماً',
          confirmationText: 'REVERSE',
        },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(subWrites, 0);
      assert.equal(ledgerWrites, 0);
      assert.equal(sessionWrites, 0);
    });

    it('does not inflate credits for compensated excuses and restores private 1-on-1 subscriptions to active', async () => {
      stubAdminUser();
      const { sessionId } = stubCompletedSession();
      installTransaction();
      captureAudit();

      const privateSubId = oid();
      const excusedSubId = oid();
      patch(SubscriptionUsage, 'find', () => chainable([
        { _id: oid(), subscription: privateSubId, outcome: 'consumed' },
        { _id: oid(), subscription: excusedSubId, outcome: 'compensated' },
      ]));
      patch(SubscriptionUsage, 'updateOne', async () => ({ modifiedCount: 1 }));
      patch(StudentSubscription, 'findById', (id) => {
        if (String(id) === String(privateSubId)) {
          return chainable({
            _id: privateSubId,
            student: oid(),
            planKey: 'private',
            circle: null,
            status: 'completed',
            sessionsUsed: 4,
            sessionsRemaining: 0,
            sessionCount: 4,
          });
        }
        return chainable({
          _id: excusedSubId,
          student: oid(),
          planKey: 'focused',
          circle: new mongoose.Types.ObjectId(),
          status: 'active',
          sessionsUsed: 2,
          sessionsRemaining: 6,
          sessionCount: 8,
        });
      });
      const subWrites = [];
      patch(StudentSubscription, 'updateOne', async (filter, update) => { subWrites.push({ filter, update }); return { modifiedCount: 1 }; });
      patch(TeacherLedger, 'findOne', async () => null);
      patch(Session, 'updateOne', async () => ({ modifiedCount: 1 }));

      const res = await apiRequest('POST', `/api/admin/session-control/${sessionId}/reverse-completion`, {
        body: {
          targetStatus: 'accepted',
          reason: 'إعادة فتح الحصة وتصحيح الإغلاق الخاطئ قبل الموعد',
          confirmationText: 'REVERSE',
        },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(subWrites.length, 1, 'only the consumed usage may restore +1 credit (compensated excuse deducted 0)');
      assert.equal(String(subWrites[0].filter._id), String(privateSubId));
      assert.equal(subWrites[0].update.$set.status, 'active', 'private 1-on-1 subscription must restore to active, not awaiting_placement');
      assert.equal(subWrites[0].update.$set.sessionsRemaining, 1);
    });
  });

  /* ------------------------------------------- campaign spend + S6 / S7 */

  describe('Campaign budget → CPL / CAC / ROAS', () => {
    const key = 'google|cpc|summer|ad1';

    function stubCampaignBoard({ revenueCurrency = 'EGP', grossMinor = 30000, refundedMinor = 5000 } = {}) {
      const studentId = oid();
      patch(VisitorProfile, 'aggregate', async () => ([{
        _id: key,
        visitors: 10,
        returning: 3,
        pricing: 5,
        leadStarted: 4,
        leads: 4,
        trials: 3,
        paid: 2,
        bots: 1,
      }]));
      patch(CampaignSpend, 'find', () => chainable([{
        campaignKey: key,
        amountMinor: 10000,
        currency: 'EGP',
        notes: 'حملة الصيف',
      }]));
      patch(IdentityLink, 'aggregate', async () => ([{ _id: { campaignKey: key, studentId } }]));
      patch(Payment, 'aggregate', async () => ([{
        _id: { student: studentId, currency: revenueCurrency },
        grossMinor,
        refundedMinor,
      }]));
      return { studentId };
    }

    it('saves a budget and audits before/after', async () => {
      stubAdminUser();
      installTransaction();
      const audit = captureAudit();
      patch(CampaignSpend, 'findOne', () => chainable(null));
      const writes = [];
      patch(CampaignSpend, 'updateOne', async (filter, update) => { writes.push(update); return { upsertedCount: 1 }; });

      const res = await apiRequest('PUT', '/api/analytics/admin/campaigns/spend', {
        body: { campaignKey: key, amount: 250, currency: 'EGP', notes: 'ميزانية يوليو' },
      });

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(writes.length, 1);
      assert.equal(writes[0].$set.amountMinor, 25000);
      const entry = audit.find((row) => row.action === 'analytics.campaign_spend.updated');
      assert.ok(entry, 'budget changes must be audited');
      assert.equal(entry.before, null);
      assert.equal(entry.after.amountMinor, 25000);
    });

    it('rolls back (0 spend writes) when the audit fails', async () => {
      stubAdminUser();
      installTransaction();
      captureAudit('fail');
      patch(CampaignSpend, 'findOne', () => chainable(null));
      let writes = 0;
      patch(CampaignSpend, 'updateOne', async () => { writes += 1; return {}; });

      const res = await apiRequest('PUT', '/api/analytics/admin/campaigns/spend', {
        body: { campaignKey: key, amount: 100, currency: 'EGP' },
      });

      assert.equal(res.status, 500, JSON.stringify(res.json));
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(writes, 0);
    });

    it('computes CPL, CAC and ROAS net of refunds', async () => {
      stubAdminUser();
      stubCampaignBoard({ revenueCurrency: 'EGP', grossMinor: 30000, refundedMinor: 5000 });

      const res = await apiRequest('GET', '/api/analytics/admin/campaigns?days=30');

      assert.equal(res.status, 200, JSON.stringify(res.json));
      const row = res.json.rows.find((r) => r.campaignKey === key);
      assert.ok(row);
      // spend 10000 minor / 4 leads
      assert.equal(row.cplMinor, 2500);
      // spend 10000 minor / 2 paid
      assert.equal(row.cacMinor, 5000);
      // net revenue = 30000 - 5000 = 25000 → 25000 / 10000
      assert.equal(row.roas, 2.5);
      assert.deepEqual(row.revenueByCurrency, { EGP: 25000 });
    });

    it('refuses ROAS when the spend currency differs from the revenue currency', async () => {
      stubAdminUser();
      stubCampaignBoard({ revenueCurrency: 'USD', grossMinor: 30000, refundedMinor: 0 });

      const res = await apiRequest('GET', '/api/analytics/admin/campaigns?days=30');

      const row = res.json.rows.find((r) => r.campaignKey === key);
      assert.equal(row.roas, null, 'EGP spend and USD revenue must never be combined into one ratio');
      assert.equal(row.roasUnavailableReason, 'currency_mismatch');
      assert.equal(row.cplMinor, 2500, 'unit costs still work in the spend currency');
    });
  });

  describe('S6 / S7 — traffic fraud signals', () => {
    it('flags click_id_replay when one click id is shared by 3+ visitors', () => {
      const flagged = scoreProfile({ pageviews: 1, sessions: 1, userAgentFamily: 'chrome' }, { clickIdReplayVisitors: 3 });
      assert.ok(flagged.reasons.includes('S6:click_id_replay'));
      assert.ok(flagged.botScore >= 30);
    });

    it('does not flag a click id shared by only two visitors', () => {
      const clean = scoreProfile({ pageviews: 1, sessions: 1, userAgentFamily: 'chrome' }, { clickIdReplayVisitors: 2 });
      assert.ok(!clean.reasons.includes('S6:click_id_replay'));
    });

    it('flags rapid_geo_hop for 3 countries inside one hour and marks it suspicious', () => {
      const recentCountries = [
        { country: 'EG', at: new Date(Date.now() - 10 * 60 * 1000) },
        { country: 'SA', at: new Date(Date.now() - 20 * 60 * 1000) },
        { country: 'US', at: new Date(Date.now() - 30 * 60 * 1000) },
      ];
      const flagged = scoreProfile({ pageviews: 1, sessions: 1, userAgentFamily: 'chrome', recentCountries });
      assert.ok(flagged.reasons.includes('S7:rapid_geo_hop'));
      assert.ok(flagged.botScore >= 35, 'geo-hopping must be at least "suspicious"');
    });

    it('ignores countries outside the one-hour window', () => {
      const recentCountries = [
        { country: 'EG', at: new Date(Date.now() - 10 * 60 * 1000) },
        { country: 'SA', at: new Date(Date.now() - 3 * 60 * 60 * 1000) },
        { country: 'US', at: new Date(Date.now() - 4 * 60 * 60 * 1000) },
      ];
      const clean = scoreProfile({ pageviews: 1, sessions: 1, userAgentFamily: 'chrome', recentCountries });
      assert.ok(!clean.reasons.includes('S7:rapid_geo_hop'));
    });
  });

  /* --------------------------------------------------- wiring (source scan) */

  describe('Cross-layer wiring (no orphan endpoints)', () => {
    const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', '..', rel), 'utf8');

    it('the payments screen calls the refund endpoint', () => {
      const source = read('src/pages/AdminPayments/index.jsx');
      assert.match(source, /\/api\/payments\/admin\/\$\{[^}]+\}\/refund/);
      assert.match(source, /confirmationText|confirmText/);
      assert.match(source, /REFUND/);
    });

    it('the session drawer calls reschedule and reverse-completion', () => {
      const source = read('src/pages/AdminDashboard/Session360Drawer.jsx');
      assert.match(source, /session-control\/\$\{[^}]+\}\/reschedule/);
      assert.match(source, /reverse-completion/);
      assert.match(source, /REVERSE/);
    });

    it('the visits center edits the campaign budget and shows unit economics', () => {
      const source = read('src/pages/AdminDashboard/AdminVisitsCenter.jsx');
      assert.match(source, /\/api\/analytics\/admin\/campaigns\/spend/);
      assert.match(source, /cplMinor/);
      assert.match(source, /cacMinor/);
      assert.match(source, /roas/);
    });
  });
});
