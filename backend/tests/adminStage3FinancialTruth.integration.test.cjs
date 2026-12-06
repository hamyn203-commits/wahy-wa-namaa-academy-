'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_stage3_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Payment = require('../models/Payment');
const Teacher = require('../models/Teacher');
const TeacherLedger = require('../models/TeacherLedger');
const Session = require('../models/Session');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Guardian = require('../models/Guardian');
const GuardianInvitation = require('../models/GuardianInvitation');
const ContactMessage = require('../models/ContactMessage');
const SupportMessage = require('../models/SupportMessage');
const LiveSession = require('../models/LiveSession');
const TrialRequest = require('../models/TrialRequest');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');

const adminRouter = require('../routes/admin');
const financeRouter = require('../routes/finance');
const paymentsRouter = require('../routes/payments');
const cronRouter = require('../routes/cron');
const { buildOperationalDigest, sendDailyDigest } = require('../services/opsDigest');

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

const adminId = oid();
const adminToken = generateAccessToken({
  _id: adminId,
  email: 'admin-stage3@wahy.test',
  role: 'admin',
  refreshTokenVersion: 0,
});

describe('Stage 3 — net revenue truth, reconciliation, receipts, ops digest', () => {
  let server;
  let baseUrl;
  const originals = [];

  function patch(obj, prop, fn) {
    originals.push([obj, prop, obj[prop]]);
    obj[prop] = fn;
  }

  function restoreAll() {
    while (originals.length > 0) {
      const [obj, prop, original] = originals.pop();
      obj[prop] = original;
    }
  }

  async function request(method, path, { body, token = adminToken } = {}) {
    const headers = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json, text };
  }

  function stubAdminUser(role = 'admin', id = adminId) {
    patch(User, 'findById', (lookupId) => {
      if (String(lookupId) === String(id)) {
        return chainable({
          _id: id,
          role,
          isActive: true,
          refreshTokenVersion: 0,
          email: 'admin-stage3@wahy.test',
        });
      }
      return chainable(null);
    });
  }

  /** Every model the command-center touches, answered without a database. */
  function stubCommandCenterModels({ revenueRows = [] } = {}) {
    const countModels = [
      User, Teacher, Session, Course, Enrollment, GroupCircle, StudentSubscription,
      ContactMessage, GuardianInvitation, SupportMessage, LiveSession, TrialRequest,
      Payment, TeacherLedger, AdminAuditLog,
    ];
    for (const Model of countModels) {
      patch(Model, 'countDocuments', async () => 0);
    }
    patch(Teacher, 'find', () => chainable([]));
    patch(Session, 'find', () => chainable([]));
    patch(LiveSession, 'find', () => chainable([]));
    patch(LiveSession, 'findOne', () => chainable(null));
    patch(TeacherLedger, 'findOne', () => chainable(null));
    patch(AdminAuditLog, 'find', () => chainable([]));
    patch(Session, 'aggregate', async () => [{ totalMinutes: 0, totalEarnings: 0 }]);
    patch(Payment, 'aggregate', async () => revenueRows);
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/finance', financeRouter);
    app.use('/api/payments', paymentsRouter);
    app.use('/api/cron', cronRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => restoreAll());

  /* --------------------------------------------------- Task 0: net revenue */

  describe('Task 0 — one truthful net revenue everywhere', () => {
    // 200.00 collected, 50.00 refunded → 150.00 net (15000 minor).
    const revenueRow = { _id: 'EGP', grossMinor: 20000, refundedMinor: 5000, netMinor: 15000 };

    it('admin stats reports the net figure after refunds', async () => {
      stubAdminUser();
      stubCommandCenterModels({ revenueRows: [revenueRow] });

      const res = await request('GET', '/api/admin/stats');

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.revenueByCurrency.EGP, 150, 'net revenue must be 150 EGP, not 200');
      assert.equal(res.json.grossRevenueByCurrency.EGP, 200);
      assert.equal(res.json.refundedByCurrency.EGP, 50);
    });

    it('finance overview reports the net figure after refunds', async () => {
      stubAdminUser();
      patch(Session, 'aggregate', async () => ([{ totals: [{ totalCompletedSessions: 3 }], attendees: [] }]));
      patch(Payment, 'aggregate', async () => [
        { _id: 'EGP', grossMinor: 20000, refundedMinor: 5000, netMinor: 15000 },
      ]);
      patch(TeacherLedger, 'aggregate', async () => []);
      patch(TeacherLedger, 'find', () => chainable([]));

      const res = await request('GET', '/api/finance/admin/overview');

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.revenue.EGP, 150, 'revenue is net of refunds');
      assert.equal(res.json.grossCollected.EGP, 200);
      assert.equal(res.json.totalRefunded.EGP, 50);
      assert.equal(res.json.netCollected.EGP, 150);
    });

    it('manual payments summary keeps the un-refunded remainder of a partial refund', async () => {
      stubAdminUser();
      const paymentId = oid();
      const payment = {
        _id: paymentId,
        kind: 'subscription',
        status: 'partially_refunded',
        amountMinor: 20000,
        refundedAmountMinor: 5000,
        currency: 'EGP',
        provider: 'manual',
        createdAt: new Date(),
        student: { _id: oid(), name: 'طالب', email: 'kid@example.test' },
        course: null,
        subscription: oid(),
        manual: { method: 'instapay', transferReference: 'TRX-1' },
        refunds: [{ amountMinor: 5000 }],
      };
      patch(Payment, 'find', () => chainable([payment]));
      patch(Payment, 'aggregate', async () => ([
        { _id: { status: 'partially_refunded', currency: 'EGP', method: 'instapay' }, count: 1, totalMinor: 20000, refundedMinor: 5000 },
      ]));
      patch(Payment, 'countDocuments', async () => 1);

      const res = await request('GET', '/api/payments/admin/manual?status=all');

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.summary.amountsMinor.netCollected.EGP, 15000);
      assert.equal(res.json.summary.amountsMinor.refunded.EGP, 5000);
      assert.equal(res.json.summary.amountsMinor.succeeded.EGP, 15000);
      assert.equal(res.json.globalCounts.partially_refunded, 1);
    });
  });

  /* ------------------------------------------------ Task 2A: reconciliation */

  describe('Task 2A — financial reconciliation', () => {
    it('computes the platform margin and detects the three discrepancy classes', async () => {
      stubAdminUser();

      patch(Payment, 'aggregate', async () => ([
        { _id: 'EGP', grossMinor: 100000, refundedMinor: 10000, count: 4 },
      ]));
      patch(TeacherLedger, 'aggregate', async () => ([
        { _id: { currency: 'EGP', type: 'session_earning', status: 'completed', teacher: 't1' }, totalMinor: 30000 },
        { _id: { currency: 'EGP', type: 'deduction', status: 'completed', teacher: 't2' }, totalMinor: 5000 },
        { _id: { currency: 'EGP', type: 'payout', status: 'completed', teacher: 't1' }, totalMinor: 10000 },
      ]));

      const completedSessionId = oid();
      patch(Session, 'find', () => chainable([
        { _id: completedSessionId, type: 'regular', earnings: { amount: 250, status: 'pending' }, scheduledAt: new Date() },
        { _id: oid(), type: 'group_circle', earnings: { amount: 100, status: 'pending' }, scheduledAt: new Date() },
      ]));
      patch(TeacherLedger, 'distinct', async () => []);

      const refundedPaymentId = oid();
      patch(Payment, 'find', () => chainable([
        { _id: refundedPaymentId, subscription: oid(), course: null, currency: 'EGP', refundedAt: new Date() },
      ]));
      patch(StudentSubscription, 'find', () => chainable([{ _id: null }]));
      patch(Enrollment, 'find', () => chainable([]));

      const res = await request('GET', '/api/finance/admin/reconciliation');

      assert.equal(res.status, 200, JSON.stringify(res.json));
      const egp = res.json.currency.EGP;
      assert.equal(egp.payments.grossMinor, 100000);
      assert.equal(egp.payments.refundedMinor, 10000);
      assert.equal(egp.payments.netCollectedMinor, 90000);
      assert.equal(egp.teacherLedger.sessionEarningsMinor, 30000);
      assert.equal(egp.teacherLedger.deductionsMinor, 5000);
      assert.equal(egp.teacherLedger.netTeacherLiabilityMinor, 25000);
      assert.equal(egp.platformNetMarginMinor, 65000);

      assert.equal(res.json.discrepancies.completedSessionsWithoutEarning.count, 2);
      assert.equal(res.json.discrepancies.negativeTeacherWallets.count, 1, 't2 has deductions but no earnings');
      assert.equal(res.json.status, 'attention_required');
      assert.ok(res.json.totalDiscrepancies >= 3);
    });
  });

  /* ------------------------------------------------------ Task 2B: receipt */

  describe('Task 2B — official receipt', () => {
    function stubReceiptPayment() {
      const studentId = oid();
      const payment = {
        _id: oid(),
        kind: 'subscription',
        status: 'partially_refunded',
        amountMinor: 20000,
        refundedAmountMinor: 5000,
        currency: 'EGP',
        settledAt: new Date('2026-12-01T10:00:00Z'),
        createdAt: new Date('2026-12-01T09:00:00Z'),
        updatedAt: new Date('2026-12-02T09:00:00Z'),
        student: { _id: studentId, name: 'عبد الله', email: 'kid@example.test' },
        course: null,
        subscription: { planKey: 'focused', section: 'men_children', sessionCount: 8 },
        manual: { method: 'instapay', transferReference: 'TRX-99', proofReference: '/secret/proof.png' },
        refunds: [{ amountMinor: 5000, refundReference: 'TRX-REF-9', refundedAt: new Date('2026-12-03T09:00:00Z') }],
      };
      patch(Payment, 'findById', () => chainable(payment));
      return { payment, studentId };
    }

    it('lets the admin read a clean receipt with the correct net amount', async () => {
      stubAdminUser();
      stubReceiptPayment();

      const res = await request('GET', `/api/payments/${oid()}/receipt`);

      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.net, 150);
      assert.equal(res.json.total, 200);
      assert.equal(res.json.refunded, 50);
      assert.equal(res.json.refunds.length, 1);
      assert.match(res.json.receiptNumber, /^WN-RCPT-/);
      assert.ok(!res.json.proofReference, 'the receipt must never expose a proof reference');
      assert.ok(!res.text.includes('proofReference'));
      assert.ok(!res.text.includes('/secret/proof.png'));
    });

    it('lets the owning student read their own receipt', async () => {
      const { studentId } = stubReceiptPayment();
      const studentToken = generateAccessToken({
        _id: studentId,
        email: 'kid@example.test',
        role: 'student',
        refreshTokenVersion: 0,
      });
      patch(User, 'findById', () => chainable({
        _id: studentId, role: 'student', isActive: true, refreshTokenVersion: 0, email: 'kid@example.test',
      }));

      const res = await request('GET', `/api/payments/${oid()}/receipt`, { token: studentToken });
      assert.equal(res.status, 200, JSON.stringify(res.json));
    });

    it('lets a formally linked guardian read it, and rejects a stranger with 403', async () => {
      const { studentId } = stubReceiptPayment();
      const guardianId = oid();
      const guardianToken = generateAccessToken({
        _id: guardianId,
        email: 'guardian@example.test',
        role: 'guardian',
        refreshTokenVersion: 0,
      });
      patch(User, 'findById', () => chainable({
        _id: guardianId, role: 'guardian', isActive: true, refreshTokenVersion: 0, email: 'guardian@example.test',
      }));
      patch(Guardian, 'findOne', () => chainable({ _id: oid() }));

      const allowed = await request('GET', `/api/payments/${oid()}/receipt`, { token: guardianToken });
      assert.equal(allowed.status, 200, JSON.stringify(allowed.json));

      restoreAll();
      stubReceiptPayment();
      const strangerId = oid();
      const strangerToken = generateAccessToken({
        _id: strangerId,
        email: 'stranger@example.test',
        role: 'student',
        refreshTokenVersion: 0,
      });
      patch(User, 'findById', () => chainable({
        _id: strangerId, role: 'student', isActive: true, refreshTokenVersion: 0, email: 'stranger@example.test',
      }));

      const denied = await request('GET', `/api/payments/${oid()}/receipt`, { token: strangerToken });
      assert.equal(denied.status, 403, JSON.stringify(denied.json));
      void studentId;
    });
  });

  /* -------------------------------------------------- Task 3: ops digest */

  describe('Task 3 — proactive operational digest', () => {
    function stubDigestSources() {
      const stalePayment = {
        _id: oid(),
        amountMinor: 20000,
        currency: 'EGP',
        createdAt: new Date(Date.now() - 72 * 60 * 60 * 1000),
        manual: { method: 'instapay' },
      };
      patch(Payment, 'find', () => chainable([stalePayment]));
      patch(Payment, 'countDocuments', async () => 1);
      patch(TeacherLedger, 'aggregate', async () => ([
        { _id: { teacher: 't-neg', currency: 'EGP', type: 'deduction', status: 'completed' }, totalMinor: 5000 },
      ]));
      patch(GroupCircle, 'find', () => chainable([
        { _id: oid(), name: 'حلقة ناقصة', students: [oid()], subscriptionPlanKey: 'focused', status: 'active' },
      ]));
      patch(StudentSubscription, 'countDocuments', async () => 2);
      patch(StudentSubscription, 'find', () => chainable([
        { _id: oid(), planKey: 'focused', section: 'men_children', createdAt: new Date(Date.now() - 96 * 3600 * 1000), student: oid(), sessionsRemaining: 1, sessionCount: 8 },
      ]));
      patch(StudentSubscription, 'distinct', async () => []);
    }

    it('detects stale payments, underfilled circles and expiring subscriptions', async () => {
      stubDigestSources();

      const digest = await buildOperationalDigest();

      assert.equal(digest.stalePendingPayments.count, 1);
      assert.equal(digest.stalePendingPayments.items[0].ageHours >= 48, true);
      assert.equal(digest.negativeTeacherWallets.count, 1);
      assert.equal(digest.underfilledCirclesAndStalePlacement.underfilledCircles.count, 1);
      assert.equal(digest.underfilledCirclesAndStalePlacement.stalePlacements.count, 2);
      assert.equal(digest.expiringSubscriptions.count, 1);
      assert.ok(digest.totalAlerts >= 5);
    });

    it('protects the cron endpoint with 401 without a CRON_SECRET', async () => {
      const previous = process.env.CRON_SECRET;
      delete process.env.CRON_SECRET;
      try {
        const res = await request('GET', '/api/cron/daily-ops-digest');
        assert.equal(res.status, 401, JSON.stringify(res.json));
      } finally {
        if (previous !== undefined) process.env.CRON_SECRET = previous;
      }
    });

    it('sends at most one digest per day and reports the real delivery state', async () => {
      stubDigestSources();
      let notificationWrites = 0;
      let dedupeChecks = 0;

      patch(User, 'find', () => chainable([{ _id: adminId, email: 'admin-stage3@wahy.test' }]));
      patch(User, 'findById', () => chainable({
        _id: adminId, role: 'admin', isActive: true, email: 'admin-stage3@wahy.test', preferences: {},
      }));
      patch(Notification, 'findOne', () => { dedupeChecks += 1; return chainable(null); });
      patch(Notification, 'createAndSend', async () => { notificationWrites += 1; return { _id: oid() }; });

      const first = await sendDailyDigest();
      assert.equal(first.sent, true);
      assert.equal(first.digest.totalAlerts >= 5, true);
      assert.equal(notificationWrites, 1, 'one notification per admin');
      assert.equal(dedupeChecks, 1);
      assert.ok(first.delivery, 'the delivery state must be reported honestly');

      patch(Notification, 'findOne', () => { dedupeChecks += 1; return chainable({ _id: oid() }); });
      const second = await sendDailyDigest();
      assert.equal(second.sent, false);
      assert.equal(second.skipped, 'already_sent_today');
      assert.equal(notificationWrites, 1, 'a second cron run must not notify again');
    });

    it('does nothing on a clean day and never fakes an email delivery', async () => {
      patch(Payment, 'find', () => chainable([]));
      patch(Payment, 'countDocuments', async () => 0);
      patch(TeacherLedger, 'aggregate', async () => []);
      patch(GroupCircle, 'find', () => chainable([]));
      patch(StudentSubscription, 'countDocuments', async () => 0);
      patch(StudentSubscription, 'find', () => chainable([]));

      const result = await sendDailyDigest();
      assert.equal(result.digest.totalAlerts, 0);
      assert.equal(result.sent, false);
      assert.equal(result.skipped, 'no_alerts');
    });
  });
});
