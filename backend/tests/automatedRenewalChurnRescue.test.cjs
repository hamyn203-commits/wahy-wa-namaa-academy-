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
const StudentSubscription = require('../models/StudentSubscription');
const Guardian = require('../models/Guardian');
const User = require('../models/User');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');
const {
  canAutoRenewSubscription,
  buildRenewalAlertContent,
} = require('../services/subscriptionRenewal');
const { processSubscriptionChurnRescue48h } = require('../services/scheduler');
const subscriptionsRouter = require('../routes/subscriptions');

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

describe('Automated Subscription Renewal & Churn Rescue Loop', () => {
  let server;
  let baseUrl;
  let auditLogs = [];

  const adminId = oid();
  const studentId = oid();
  const teacherId = oid();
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
    originals.subFind = StudentSubscription.find;
    originals.subFindOne = StudentSubscription.findOne;
    originals.subFindById = StudentSubscription.findById;
    originals.subCreate = StudentSubscription.create;
    originals.subDistinct = StudentSubscription.distinct;
    originals.subUpdateOne = StudentSubscription.updateOne;
    originals.guardianFind = Guardian.find;
    originals.guardianFindOne = Guardian.findOne;
    originals.userFindById = User.findById;
    originals.auditCreate = AdminAuditLog.create;
    originals.notifCreate = Notification.create;

    const app = express();
    app.use(express.json());
    app.use('/api/subscriptions', subscriptionsRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    StudentSubscription.find = originals.subFind;
    StudentSubscription.findOne = originals.subFindOne;
    StudentSubscription.findById = originals.subFindById;
    StudentSubscription.create = originals.subCreate;
    StudentSubscription.distinct = originals.subDistinct;
    StudentSubscription.updateOne = originals.subUpdateOne;
    Guardian.find = originals.guardianFind;
    Guardian.findOne = originals.guardianFindOne;
    User.findById = originals.userFindById;
    AdminAuditLog.create = originals.auditCreate;
    Notification.create = originals.notifCreate;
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
    Notification.create = async (doc) => ({ _id: oid(), ...doc });
    Guardian.find = () => chainable([]);
    Guardian.findOne = () => chainable(null);
    User.findById = () => chainable(null);
    StudentSubscription.find = () => chainable([]);
    StudentSubscription.findOne = () => chainable(null);
    StudentSubscription.findById = () => chainable(null);
    StudentSubscription.distinct = async () => [];
    StudentSubscription.updateOne = async () => ({ modifiedCount: 1 });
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

  it('builds formatted Arabic renewal messages & WhatsApp links for low_balance, completed, and churn_48h stages', () => {
    const privateSub = {
      _id: oid(),
      planKey: 'private',
      status: 'active',
      sessionsRemaining: 2,
      sessionCount: 8,
      preferredTeacher: teacherId,
      circle: null,
      pricingSnapshot: { nameAr: 'الباقة الفردية الخاصة' },
    };
    assert.equal(canAutoRenewSubscription(privateSub), true);
    assert.equal(canAutoRenewSubscription({ ...privateSub, planKey: 'focused', circle: null }), false);
    assert.equal(canAutoRenewSubscription({ ...privateSub, planKey: 'focused', circle: oid() }), true);

    const lowMsg = buildRenewalAlertContent({
      subscription: privateSub,
      studentName: 'عمر خالد',
      guardianName: 'أبو عمر',
      hasGuardian: true,
      teacherName: 'الشيخ أحمد',
      stage: 'low_balance',
      phone: '01012345678',
    });
    assert.ok(lowMsg.whatsappMessage.includes('متبقّي 2 حصص'));
    assert.ok(lowMsg.whatsappMessage.includes('https://wahywanamaa.com/ar/guardian/dashboard'));
    assert.ok(lowMsg.whatsappLink.startsWith('https://wa.me/201012345678?text='));

    const churnMsg = buildRenewalAlertContent({
      subscription: { ...privateSub, status: 'completed', sessionsRemaining: 0 },
      studentName: 'عمر خالد',
      teacherName: 'الشيخ أحمد',
      stage: 'churn_48h',
      phone: '+966551234567',
    });
    assert.ok(churnMsg.whatsappMessage.includes('48 ساعة'));
    assert.ok(churnMsg.whatsappLink.startsWith('https://wa.me/966551234567?text='));
  });

  it('allows private 1-on-1 subscriptions to renew without a circle and defaults sessionCount to source package', async () => {
    const sourceId = oid();
    let createdPayload = null;
    let findOneCalls = 0;

    StudentSubscription.findOne = () => {
      findOneCalls += 1;
      if (findOneCalls === 1) {
        return chainable({
          _id: sourceId,
          student: studentId,
          planKey: 'private',
          section: 'men_children',
          sessionCount: 8,
          sessionsRemaining: 2,
          status: 'active',
          countryCode: 'EG',
          preferredTeacher: teacherId,
          circle: null,
        });
      }
      return chainable(null);
    };

    StudentSubscription.create = async (data) => {
      createdPayload = { _id: oid(), ...data };
      return createdPayload;
    };

    const res = await requestJson('POST', `/api/subscriptions/${sourceId}/renew`, {
      token: studentToken,
      body: {},
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.renewal, true);
    assert.equal(createdPayload.sessionCount, 8);
    assert.equal(createdPayload.preferredTeacher, teacherId);
    assert.equal(createdPayload.circle, null);
    assert.equal(createdPayload.renewalOf, sourceId);
  });

  it('returns prioritized Renewal Rescue queue for admins, excludes renewed subs, and blocks students (403)', async () => {
    const forbidden = await requestJson('GET', '/api/subscriptions/admin/renewal-rescue', {
      token: studentToken,
    });
    assert.equal(forbidden.status, 403);

    const subCompletedId = oid();
    const subLowId = oid();
    const subAlreadyRenewedId = oid();
    const st1 = oid();
    const st2 = oid();

    let findCalls = 0;
    StudentSubscription.find = () => {
      findCalls += 1;
      if (findCalls === 1) {
        return chainable([
          {
            _id: subCompletedId,
            planKey: 'private',
            section: 'men_children',
            status: 'completed',
            sessionCount: 8,
            sessionsUsed: 8,
            sessionsRemaining: 0,
            currency: 'EGP',
            totalAmountMinor: 80000,
            completedAt: new Date(Date.now() - 50 * 3600 * 1000),
            preferredTeacher: { personalInfo: { fullName: 'الشيخ يوسف' } },
            student: { _id: st1, name: 'عمر', phone: '+201011112222', email: 'omar@example.com' },
            renewalReminders: {},
          },
          {
            _id: subLowId,
            planKey: 'focused',
            section: 'ladies',
            status: 'active',
            sessionCount: 8,
            sessionsUsed: 6,
            sessionsRemaining: 2,
            currency: 'USD',
            totalAmountMinor: 5000,
            preferredTeacher: { personalInfo: { fullName: 'المعلمة سارة' } },
            circle: { _id: oid(), name: 'حلقة النور', code: 'NR-1' },
            student: { _id: st2, name: 'مريم', phone: '+966501112233', email: 'mariam@example.com' },
            renewalReminders: {},
          },
          {
            _id: subAlreadyRenewedId,
            planKey: 'private',
            section: 'men_children',
            status: 'active',
            sessionCount: 8,
            sessionsRemaining: 1,
            currency: 'EGP',
            totalAmountMinor: 80000,
            student: { _id: oid(), name: 'مجدد بالفعل', phone: '+201099998888' },
          },
        ]);
      }
      return chainable([]);
    };

    StudentSubscription.distinct = async () => [subAlreadyRenewedId];

    const res = await requestJson('GET', '/api/subscriptions/admin/renewal-rescue');
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 2);
    assert.equal(res.body.summary.totalAtRisk, 2);
    assert.equal(res.body.summary.completedUnrenewed, 1);
    assert.equal(res.body.summary.lowBalance, 1);
    assert.equal(res.body.summary.atRiskRevenueEgp, 800);
    assert.equal(res.body.summary.atRiskRevenueUsd, 50);
    assert.ok(res.body.items[0].whatsappLink.startsWith('https://wa.me/201011112222?text='));
  });

  it('nudges an at-risk subscriber via POST /api/subscriptions/admin/:id/nudge-renewal and writes audit log', async () => {
    const subId = oid();
    let saved = false;
    const mockSub = {
      _id: subId,
      planKey: 'private',
      status: 'completed',
      sessionCount: 8,
      sessionsRemaining: 0,
      completedAt: new Date(Date.now() - 52 * 3600 * 1000),
      student: { _id: studentId, name: 'يوسف', phone: '+201055556666', email: 'youssef@example.com' },
      preferredTeacher: { personalInfo: { fullName: 'الشيخ كريم' } },
      renewalReminders: { adminNudgeCount: 0 },
      save: async function save() { saved = true; return this; },
    };

    StudentSubscription.findById = () => chainable(mockSub);

    const res = await requestJson('POST', `/api/subscriptions/admin/${subId}/nudge-renewal`, { body: {} });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.stage, 'churn_48h');
    assert.equal(saved, true);
    assert.equal(mockSub.renewalReminders.adminNudgeCount, 1);
    assert.ok(res.body.whatsappLink.startsWith('https://wa.me/201055556666?text='));
    assert.ok(auditLogs.some((a) => a.action === 'subscription.renewal.nudged'));
  });

  it('runs processSubscriptionChurnRescue48h and stamps churn48hSent for unrenewed completed subscriptions', async () => {
    const subId = oid();
    let stamped = false;

    StudentSubscription.find = () => chainable([
      {
        _id: subId,
        planKey: 'private',
        status: 'completed',
        sessionCount: 8,
        sessionsRemaining: 0,
        completedAt: new Date(Date.now() - 50 * 3600 * 1000),
        student: { _id: studentId, name: 'بلال', phone: '+201077778888', email: 'bilal@example.com' },
        preferredTeacher: { personalInfo: { fullName: 'الشيخ عمر' } },
      },
    ]);
    StudentSubscription.findOne = () => chainable(null);
    StudentSubscription.updateOne = async (filter, update) => {
      if (String(filter._id) === subId && update?.$set?.['renewalReminders.churn48hSent'] === true) {
        stamped = true;
      }
      return { modifiedCount: 1 };
    };

    const count = await processSubscriptionChurnRescue48h();
    assert.equal(count, 1);
    assert.equal(stamped, true);
  });
});
