'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const app = require('../app');
const { generateAccessToken } = require('../middleware/auth');
const PricingConfig = require('../models/PricingConfig');
const Teacher = require('../models/Teacher');
const AdminAuditLog = require('../models/AdminAuditLog');
const {
  validateAndNormalizePricingPayload,
  setPricingOverridesForMemory,
  invalidatePricingCache,
} = require('../services/pricingConfigService');
const { quoteSubscription, publicPlanCatalog } = require('../config/subscriptionPlans');
const { REGIONAL_TIERS } = require('../config/geoPricing');

function chainQuery(value) {
  const promise = Promise.resolve(value);
  const query = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: () => promise,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return query;
}

test('Dynamic pricing overrides apply cleanly to quoteSubscription and publicPlanCatalog, then restore defaults on reset', () => {
  try {
    invalidatePricingCache();
    const baseline = quoteSubscription({ planKey: 'private', sessionCount: 8, countryCode: 'EG' });
    assert.equal(baseline.pricePerSessionMinor, REGIONAL_TIERS.EG.packPricesMinor.private[8]);

    // Apply custom EG override + 10% seasonal discount
    setPricingOverridesForMemory({
      regions: {
        EG: {
          packPricesMinor: {
            private: { 4: 10000, 8: 9000, 12: 8000, 24: 7000 },
          },
          seasonalDiscountPercent: 10,
          seasonalBadge: { ar: 'خصم رمضان 10%', en: 'Ramadan 10% Off' },
        },
      },
    });

    const overridden = quoteSubscription({ planKey: 'private', sessionCount: 8, countryCode: 'EG' });
    assert.equal(overridden.pricePerSessionMinor, 8100, '9000 * 0.90 = 8100 minor units');
    assert.equal(overridden.totalAmountMinor, 8100 * 8);

    const catalog = publicPlanCatalog({ countryCode: 'EG' });
    assert.equal(catalog.seasonalDiscountPercent, 10);
    assert.equal(catalog.seasonalBadge.ar, 'خصم رمضان 10%');

    // GCC unaffected when only EG is overridden
    const gccQuote = quoteSubscription({ planKey: 'private', sessionCount: 8, countryCode: 'SA' });
    assert.equal(gccQuote.pricePerSessionMinor, REGIONAL_TIERS.GCC.packPricesMinor.private[8]);
  } finally {
    invalidatePricingCache();
  }
});

test('validateAndNormalizePricingPayload rejects invalid regions, negative/zero amounts, and >50% discounts', () => {
  assert.equal(validateAndNormalizePricingPayload({ regions: { MARS: {} } }).ok, false);
  assert.equal(validateAndNormalizePricingPayload({
    regions: { EG: { seasonalDiscountPercent: 75 } },
  }).ok, false);
  assert.equal(validateAndNormalizePricingPayload({
    regions: { EG: { packPricesMinor: { private: { 8: 50 } } } },
  }).ok, false);
  assert.equal(validateAndNormalizePricingPayload({
    regions: { EG: { packPricesMinor: { focused: { 4: 2000 } } } },
  }).ok, false, 'focused plan does not allow 4-session pack');

  const valid = validateAndNormalizePricingPayload({
    regions: {
      EG: {
        packPricesMinor: { private: { 4: 9000, 8: 8000, 12: 7200, 24: 6500 } },
        seasonalDiscountPercent: 15,
        seasonalBadge: { ar: 'عرض الصيف', en: 'Summer Deal' },
      },
    },
    auditNote: 'Summer campaign',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.regions.EG.packPricesMinor.private[8], 8000);
  assert.equal(valid.regions.EG.seasonalDiscountPercent, 15);
});

test('Admin Pricing CMS endpoints enforce admin RBAC, persist overrides, reflect in GET /api/subscriptions/plans, and enforce GET /api/teachers?ijazahOnly=true', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function reqJson(method, path, { token, body } = {}) {
    const headers = { Origin: 'https://wahywanamaa.com' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  const originals = {
    pricingFindOne: PricingConfig.findOne,
    pricingFindOneAndUpdate: PricingConfig.findOneAndUpdate,
    pricingDeleteOne: PricingConfig.deleteOne,
    teacherFind: Teacher.find,
    teacherCount: Teacher.countDocuments,
    auditCreate: AdminAuditLog.create,
  };

  let savedDoc = null;
  let capturedTeacherFilter = null;
  const auditActions = [];

  try {
    invalidatePricingCache();
    AdminAuditLog.create = async (doc) => {
      auditActions.push(doc.action);
      return doc;
    };
    PricingConfig.findOne = () => chainQuery(savedDoc);
    PricingConfig.findOneAndUpdate = async (_filter, updateDoc) => {
      savedDoc = {
        _id: '507f1f77bcf86cd799439501',
        key: 'default',
        ...(updateDoc.$set || {}),
        updatedAt: new Date(),
      };
      return savedDoc;
    };
    PricingConfig.deleteOne = async () => {
      savedDoc = null;
      return { deletedCount: 1 };
    };

    const studentToken = generateAccessToken({ id: '507f1f77bcf86cd799439510', email: 's@test.com', role: 'student' });
    const adminToken = generateAccessToken({ id: '507f1f77bcf86cd799439511', email: 'admin@test.com', role: 'admin' });

    // 1. Student blocked from admin pricing CMS
    const denied = await reqJson('GET', '/api/subscriptions/admin/pricing-config', { token: studentToken });
    assert.equal(denied.status, 403);

    // 2. Admin saves EG custom override
    const saveRes = await reqJson('PUT', '/api/subscriptions/admin/pricing-config', {
      token: adminToken,
      body: {
        regions: {
          EG: {
            packPricesMinor: {
              private: { 4: 9500, 8: 8500, 12: 7500, 24: 6500 },
            },
            seasonalDiscountPercent: 20,
            seasonalBadge: { ar: 'خصم خاص 20%', en: '20% Special' },
          },
        },
        auditNote: 'QA test pricing update',
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.data.effective.EG.seasonalDiscountPercent, 20);
    assert.equal(saveRes.data.effective.EG.packPricesMinor.private[8], 6800);

    // 3. Public /api/subscriptions/plans reflects updated live price immediately
    const liveCatalog = await reqJson('GET', '/api/subscriptions/plans?country=EG');
    assert.equal(liveCatalog.status, 200);
    assert.equal(liveCatalog.data.seasonalDiscountPercent, 20);
    const livePrivate = liveCatalog.data.plans.find((p) => p.key === 'private');
    assert.equal(livePrivate.packPricesMinor['8'], 6800);

    // 4. Admin reset restores canonical defaults
    const resetRes = await reqJson('POST', '/api/subscriptions/admin/pricing-config/reset', {
      token: adminToken,
      body: {},
    });
    assert.equal(resetRes.status, 200);
    const restoredCatalog = await reqJson('GET', '/api/subscriptions/plans?country=EG');
    assert.equal(restoredCatalog.data.seasonalDiscountPercent, 0);
    const restoredPrivate = restoredCatalog.data.plans.find((p) => p.key === 'private');
    assert.equal(restoredPrivate.packPricesMinor['8'], REGIONAL_TIERS.EG.packPricesMinor.private[8]);

    // 5. Server-side GET /api/teachers?ijazahOnly=true filter + sanadSummary exposure
    Teacher.find = (filter) => {
      capturedTeacherFilter = filter;
      return chainQuery([
        {
          _id: '507f1f77bcf86cd799439520',
          status: 'approved',
          isVerified: true,
          personalInfo: { fullName: 'الشيخ عبد الرحمن', gender: 'male', age: 42 },
          quranInfo: { specializations: ['ijaza'], ijazaType: 'حفص عن عاصم', ijazatAvailable: true },
          documents: { ijazatAvailable: true },
          careerProfile: {
            ijazahVault: [
              { riwayah: 'رواية حفص عن عاصم', sheikhName: 'الشيخ محمد المقرئ', year: '2018' },
            ],
          },
          user: { _id: '507f1f77bcf86cd799439521', name: 'الشيخ عبد الرحمن', bio: 'مجيز بالسند المتصل' },
        },
      ]);
    };
    Teacher.countDocuments = async () => 1;

    const ijazahRes = await reqJson('GET', '/api/teachers?ijazahOnly=true&search=%D8%B9%D8%A8%D8%AF');
    assert.equal(ijazahRes.status, 200);
    assert.ok(Array.isArray(capturedTeacherFilter.$and), 'Should compose ijazahOnly and search with $and');
    assert.equal(ijazahRes.data.teachers.length, 1);
    assert.equal(ijazahRes.data.teachers[0].sanadSummary[0].riwayah, 'رواية حفص عن عاصم');
    assert.equal(ijazahRes.data.teachers[0].sanadSummary[0].grantedBy, 'الشيخ محمد المقرئ');
    assert.equal(ijazahRes.data.teachers[0].personalInfo.age, undefined, 'Age must stay stripped from public output');
    assert.ok(auditActions.includes('pricing.config.updated'), 'Should record pricing.config.updated audit action');
    assert.ok(auditActions.includes('pricing.config.reset'), 'Should record pricing.config.reset audit action');
  } finally {
    invalidatePricingCache();
    PricingConfig.findOne = originals.pricingFindOne;
    PricingConfig.findOneAndUpdate = originals.pricingFindOneAndUpdate;
    PricingConfig.deleteOne = originals.pricingDeleteOne;
    Teacher.find = originals.teacherFind;
    Teacher.countDocuments = originals.teacherCount;
    AdminAuditLog.create = originals.auditCreate;
    await new Promise((resolve) => server.close(resolve));
  }
});
