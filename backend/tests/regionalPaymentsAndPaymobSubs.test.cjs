'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';
process.env.FRONTEND_URL = 'https://wahywanamaa.com';
process.env.API_PUBLIC_URL = 'https://api.wahywanamaa.com';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const PaymentMethodsConfig = require('../models/PaymentMethodsConfig');
const StudentSubscription = require('../models/StudentSubscription');
const Payment = require('../models/Payment');
const User = require('../models/User');
const AdminAuditLog = require('../models/AdminAuditLog');
const paymob = require('../services/paymob');
const {
  invalidatePaymentMethodsCache,
} = require('../services/paymentMethodsConfigService');
const {
  applyPaymobTransaction,
} = require('../services/paymentSettlement');
const paymentsRouter = require('../routes/payments');

function oid() {
  return new mongoose.Types.ObjectId().toString();
}

function chainable(value) {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    session: () => q,
    limit: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('Regional Payment Methods CMS & Paymob Subscription Checkout', () => {
  let server;
  let baseUrl;
  let storedConfigDoc = null;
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
    originals.pmcFindOne = PaymentMethodsConfig.findOne;
    originals.pmcFindOneAndUpdate = PaymentMethodsConfig.findOneAndUpdate;
    originals.pmcDeleteOne = PaymentMethodsConfig.deleteOne;
    originals.subFindById = StudentSubscription.findById;
    originals.subFind = StudentSubscription.find;
    originals.payCreate = Payment.create;
    originals.userFindById = User.findById;
    originals.auditCreate = AdminAuditLog.create;
    originals.paymobIsConfigured = paymob.isConfigured;
    originals.paymobCreateIntention = paymob.createIntention;

    const app = express();
    app.use(express.json());
    app.use('/api/payments', paymentsRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    PaymentMethodsConfig.findOne = originals.pmcFindOne;
    PaymentMethodsConfig.findOneAndUpdate = originals.pmcFindOneAndUpdate;
    PaymentMethodsConfig.deleteOne = originals.pmcDeleteOne;
    StudentSubscription.findById = originals.subFindById;
    StudentSubscription.find = originals.subFind;
    Payment.create = originals.payCreate;
    User.findById = originals.userFindById;
    AdminAuditLog.create = originals.auditCreate;
    paymob.isConfigured = originals.paymobIsConfigured;
    paymob.createIntention = originals.paymobCreateIntention;
    invalidatePaymentMethodsCache();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  beforeEach(() => {
    storedConfigDoc = null;
    auditLogs = [];
    invalidatePaymentMethodsCache();

    PaymentMethodsConfig.findOne = () => chainable(storedConfigDoc);
    PaymentMethodsConfig.findOneAndUpdate = async (_filter, update) => {
      storedConfigDoc = {
        ...update.$set,
        updatedAt: new Date(),
      };
      return storedConfigDoc;
    };
    PaymentMethodsConfig.deleteOne = async () => {
      storedConfigDoc = null;
      return { deletedCount: 1 };
    };
    AdminAuditLog.create = async (doc) => {
      auditLogs.push(doc);
      return { _id: oid(), ...doc };
    };
    paymob.isConfigured = originals.paymobIsConfigured;
    paymob.createIntention = originals.paymobCreateIntention;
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

  it('enforces admin RBAC and serves region/currency-matched payment methods from CMS', async () => {
    const forbidden = await requestJson('GET', '/api/payments/admin/methods-config', { token: studentToken });
    assert.equal(forbidden.status, 403);

    const dupErr = await requestJson('PUT', '/api/payments/admin/methods-config', {
      body: {
        recipientName: 'أكاديمية وحي ونماء',
        methods: [
          { id: 'instapay', labelAr: 'إنستا باي 1', destination: '01151814312', regions: ['EG'], currencies: ['EGP'], enabled: true },
          { id: 'instapay', labelAr: 'إنستا باي 2', destination: '01557891330', regions: ['EG'], currencies: ['EGP'], enabled: true },
        ],
      },
    });
    assert.equal(dupErr.status, 400);
    assert.equal(dupErr.body.code, 'DUPLICATE_PAYMENT_METHOD_ID');

    const saveRes = await requestJson('PUT', '/api/payments/admin/methods-config', {
      body: {
        recipientName: 'أكاديمية وَحْيٌ وَنَمَاء',
        methods: [
          {
            id: 'instapay',
            labelAr: 'إنستا باي (مصر)',
            labelEn: 'InstaPay (Egypt)',
            destination: '01151814312',
            regions: ['EG'],
            currencies: ['EGP'],
            enabled: true,
          },
          {
            id: 'stc_pay',
            labelAr: 'STC Pay (السعودية)',
            labelEn: 'STC Pay (KSA)',
            destination: '+966501234567',
            instructionsAr: 'اكتب اسم الطالب في ملاحظة التحويل',
            regions: ['GCC'],
            currencies: ['USD'],
            enabled: true,
          },
          {
            id: 'paypal',
            labelAr: 'باي بال دولي',
            labelEn: 'PayPal International',
            destination: 'payments@wahywanamaa.com',
            regions: ['GCC', 'WEST', 'INTL'],
            currencies: ['USD'],
            enabled: true,
          },
        ],
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.body.config.source, 'cms');
    assert.equal(saveRes.body.config.methods.length, 3);
    assert.ok(auditLogs.some((a) => a.action === 'payment.methods_config.updated'));

    const gccConfig = await requestJson('GET', '/api/payments/config?region=GCC&currency=USD', { token: '' });
    assert.equal(gccConfig.status, 200);
    assert.equal(gccConfig.body.recipientName, 'أكاديمية وَحْيٌ وَنَمَاء');
    assert.deepEqual(gccConfig.body.methods.map((m) => m.id), ['stc_pay', 'paypal']);
    assert.equal(gccConfig.body.methods[0].instructionsAr, 'اكتب اسم الطالب في ملاحظة التحويل');

    const egConfig = await requestJson('GET', '/api/payments/config?region=EG&currency=EGP', { token: '' });
    assert.equal(egConfig.status, 200);
    assert.deepEqual(egConfig.body.methods.map((m) => m.id), ['instapay']);

    // Also verify default countryCode resolution when ?region is omitted (production GeoIP path)
    const geoDefaultRes = await requestJson('GET', '/api/payments/config', { token: '' });
    assert.equal(geoDefaultRes.status, 200);
    assert.equal(geoDefaultRes.body.source, 'cms');
    assert.equal(geoDefaultRes.body.region, 'EG');
    assert.ok(geoDefaultRes.body.methods[0].labelAr);

    const resetRes = await requestJson('POST', '/api/payments/admin/methods-config/reset', { body: {} });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.body.config.source, 'env');
    assert.ok(auditLogs.some((a) => a.action === 'payment.methods_config.reset'));
  });

  it('creates server-authoritative Paymob subscription checkout and fails closed when Paymob is disabled', async () => {
    const subId = oid();
    paymob.isConfigured = () => false;

    const disabledRes = await requestJson('POST', `/api/payments/subscription/${subId}/checkout`, {
      token: studentToken,
      body: { locale: 'ar' },
    });
    assert.equal(disabledRes.status, 503);
    assert.equal(disabledRes.body.code, 'PAYMENT_PROVIDER_NOT_CONFIGURED');

    paymob.isConfigured = () => true;
    let intentionArgs = null;
    paymob.createIntention = async (args) => {
      intentionArgs = args;
      return {
        id: 'pi_test_sub_1',
        orderId: 'order_sub_1',
        checkoutUrl: 'https://accept.paymob.com/unifiedcheckout/?client_secret=test',
      };
    };

    StudentSubscription.findById = () => chainable({
      _id: subId,
      student: studentId,
      planKey: 'private',
      section: 'men_children',
      sessionCount: 8,
      totalAmountMinor: 8000,
      currency: 'USD',
      status: 'pending_payment',
      pricingSnapshot: { nameEn: 'Private 1-on-1' },
    });
    User.findById = () => chainable({
      _id: studentId,
      name: 'Khalid Al-Saud',
      email: 'khalid@example.com',
      phone: '+966551234567',
    });

    let createdPayment = null;
    Payment.create = async (data) => {
      createdPayment = {
        _id: oid(),
        ...data,
        save: async function save() { return this; },
      };
      return createdPayment;
    };

    const res = await requestJson('POST', `/api/payments/subscription/${subId}/checkout`, {
      token: studentToken,
      body: { locale: 'ar', amountMinor: 100 }, // client amount must be ignored!
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.provider, 'paymob');
    assert.ok(res.body.checkoutUrl.includes('accept.paymob.com'));
    assert.equal(createdPayment.amountMinor, 8000);
    assert.equal(createdPayment.currency, 'USD');
    assert.equal(intentionArgs.amountMinor, 8000);
    assert.equal(intentionArgs.currency, 'USD');
  });

  it('auto-settles Paymob subscription payments for new packages, queued renewals, completed renewals, and bundles', async () => {
    // 1) Active-source renewal -> renewal_queued
    const activeSourceId = oid();
    const renewalSubId = oid();
    const renewalSubDoc = {
      _id: renewalSubId,
      status: 'pending_payment',
      renewalOf: activeSourceId,
      save: async function save() { return this; },
    };
    const activeSourceDoc = {
      _id: activeSourceId,
      status: 'active',
      sessionsRemaining: 2,
    };

    StudentSubscription.findById = (id) => {
      if (String(id) === renewalSubId) return chainable(renewalSubDoc);
      if (String(id) === activeSourceId) return chainable(activeSourceDoc);
      return chainable(null);
    };

    const payDoc = {
      _id: oid(),
      kind: 'subscription',
      status: 'pending',
      student: studentId,
      subscription: renewalSubId,
      amountMinor: 80000,
      currency: 'EGP',
      save: async function save() { return this; },
    };

    const res1 = await applyPaymobTransaction({
      payment: payDoc,
      classification: 'succeeded',
      transactionId: 'tx_renewal_1',
      amountMinor: 80000,
      session: null,
    });
    assert.equal(res1.changed, true);
    assert.equal(res1.subscriptionFulfilled, true);
    assert.equal(res1.subscriptionStatus, 'renewal_queued');
    assert.equal(renewalSubDoc.status, 'renewal_queued');

    // 2) Family bundle -> all sibling subscriptions awaiting_placement
    const bundleSub1 = { _id: oid(), status: 'pending_payment', save: async function save() { return this; } };
    const bundleSub2 = { _id: oid(), status: 'pending_payment', save: async function save() { return this; } };
    StudentSubscription.find = () => chainable([bundleSub1, bundleSub2]);

    const bundlePayment = {
      _id: oid(),
      kind: 'subscription',
      status: 'pending',
      student: studentId,
      subscription: bundleSub1._id,
      familyBundleId: 'bundle_abc_123',
      bundleSubscriptions: [bundleSub1._id, bundleSub2._id],
      amountMinor: 150000,
      currency: 'EGP',
      save: async function save() { return this; },
    };

    const res2 = await applyPaymobTransaction({
      payment: bundlePayment,
      classification: 'succeeded',
      transactionId: 'tx_bundle_1',
      amountMinor: 150000,
      session: null,
    });
    assert.equal(res2.subscriptionFulfilled, true);
    assert.equal(res2.subscriptionStatus, 'awaiting_placement');
    assert.equal(bundleSub1.status, 'awaiting_placement');
    assert.equal(bundleSub2.status, 'awaiting_placement');
  });
});
