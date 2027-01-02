'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const TrialRequest = require('../models/TrialRequest');
const CampaignOffer = require('../models/CampaignOffer');
const AdminAuditLog = require('../models/AdminAuditLog');
const trialsRouter = require('../routes/trials');
const offersRouter = require('../routes/offers');

function makeChain(val) {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    limit: () => q,
    lean: async () => val,
    then: (res, rej) => Promise.resolve(val).then(res, rej),
  };
  return q;
}

function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/trials', trialsRouter);
  app.use('/api/offers', offersRouter);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function requestJson(port, method, urlPath, { body, token, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : '';
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') });
          } catch {
            resolve({ status: res.statusCode, body: { raw } });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('GET /api/offers/active filters geo-targeted offers by country and boosts country match over global offer', async () => {
  const origFind = CampaignOffer.find;
  const seededOffers = [
    {
      _id: new mongoose.Types.ObjectId(),
      slug: 'global-welcome',
      status: 'active',
      titleAr: 'عرض عالمي',
      showAnnouncementBar: true,
      showInMobileApp: true,
      priority: 50,
      targetCountries: [],
      discountPercent: 10,
      bonusSessions: 0,
    },
    {
      _id: new mongoose.Types.ObjectId(),
      slug: 'uae-first-month',
      status: 'active',
      titleAr: 'عرض خاص للإمارات',
      showAnnouncementBar: true,
      showInMobileApp: true,
      priority: 20,
      targetCountries: ['AE', 'SA'],
      discountPercent: 25,
      bonusSessions: 2,
      promoCode: 'UAE25',
    },
  ];
  CampaignOffer.find = () => makeChain(seededOffers);

  const { server, port } = await startApp();
  try {
    // Visitor from AE gets AE offer FIRST (higher than global even though global priority=50)
    const aeRes = await requestJson(port, 'GET', '/api/offers/active?country=AE');
    assert.equal(aeRes.status, 200);
    assert.equal(aeRes.body.detectedCountry, 'AE');
    assert.equal(aeRes.body.offers.length, 2);
    assert.equal(aeRes.body.offers[0].slug, 'uae-first-month');
    assert.equal(aeRes.body.announcementBar.slug, 'uae-first-month');
    assert.equal(aeRes.body.geoOffer.slug, 'uae-first-month');
    assert.equal(aeRes.body.geoOffer.discountPercent, 25);
    assert.equal(aeRes.body.geoOffer.bonusSessions, 2);

    // Visitor from EG does NOT see the AE/SA-only offer
    const egRes = await requestJson(port, 'GET', '/api/offers/active?country=EG');
    assert.equal(egRes.status, 200);
    assert.equal(egRes.body.offers.length, 1);
    assert.equal(egRes.body.offers[0].slug, 'global-welcome');
    assert.equal(egRes.body.announcementBar.slug, 'global-welcome');
  } finally {
    server.close();
    CampaignOffer.find = origFind;
  }
});

test('Closing CRM follow-up saves hesitationReason, closingStage, nextFollowUpAt and Closing ROI aggregates teacher/country/campaign conversion', async () => {
  const adminId = new mongoose.Types.ObjectId();
  const teacherA = new mongoose.Types.ObjectId();
  const teacherB = new mongoose.Types.ObjectId();
  const trialId = new mongoose.Types.ObjectId();
  const adminToken = generateAccessToken({
    _id: String(adminId),
    email: 'admin@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });

  const origUserFindById = User.findById;
  const origTrialFindByIdAndUpdate = TrialRequest.findByIdAndUpdate;
  const origTrialFind = TrialRequest.find;
  const origAuditCreate = AdminAuditLog.create;

  let lastUpdateDoc = null;
  User.findById = (id) => makeChain(
    String(id) === String(adminId)
      ? { _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 }
      : null
  );
  AdminAuditLog.create = async (d) => d;

  TrialRequest.findByIdAndUpdate = (_id, update) => {
    lastUpdateDoc = update;
    return makeChain({
      _id: trialId,
      status: 'completed',
      closingFollowUpCount: 2,
      lastClosingFollowUpAt: new Date(),
      closingFollowUpNote: update.$set?.closingFollowUpNote || '',
      closingStage: update.$set?.closingStage || '',
      hesitationReason: update.$set?.hesitationReason || '',
      nextFollowUpAt: update.$set?.nextFollowUpAt || null,
      closingHistory: update.$push?.closingHistory?.$each || [],
    });
  };

  const now = Date.now();
  const seededTrials = [
    {
      _id: new mongoose.Types.ObjectId(),
      status: 'completed',
      bookingStage: 'completed',
      country: 'الإمارات',
      interestedCountryCode: 'AE',
      assignedTeacher: { _id: teacherA, personalInfo: { fullName: 'الشيخ عمر' } },
      paidConvertedAt: new Date(now - 2 * 3600000),
      paidAmountMinor: 25000,
      paidCurrency: 'AED',
      utmSource: 'meta',
      utmCampaign: 'uae_ramadan',
      assessment: { evaluatedAt: new Date(now - 10 * 3600000) },
      createdAt: new Date(now - 20 * 3600000),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      status: 'completed',
      bookingStage: 'completed',
      country: 'الإمارات',
      interestedCountryCode: 'AE',
      assignedTeacher: { _id: teacherB, personalInfo: { fullName: 'الشيخ خالد' } },
      paidConvertedAt: null,
      hesitationReason: 'price',
      closingStage: 'hesitant',
      nextFollowUpAt: new Date(now - 3600000), // overdue
      utmSource: 'meta',
      utmCampaign: 'uae_ramadan',
      assessment: { evaluatedAt: new Date(now - 30 * 3600000) }, // urgent >= 24h
      createdAt: new Date(now - 40 * 3600000),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      status: 'pending',
      bookingStage: 'contact_captured',
      country: 'السعودية',
      interestedCountryCode: 'SA',
      hesitationReason: 'schedule',
      utmSource: 'tiktok',
      utmCampaign: 'sa_kids',
      createdAt: new Date(now - 5 * 3600000),
    },
  ];
  TrialRequest.find = () => makeChain(seededTrials);

  const { server, port } = await startApp();
  try {
    const nextIso = new Date(now + 24 * 3600000).toISOString();
    const crmRes = await requestJson(port, 'POST', `/api/trials/admin/${trialId}/closing-followup`, {
      token: adminToken,
      body: {
        closingStage: 'hesitant',
        hesitationReason: 'price',
        note: 'العميل يريد عرض باقة الإخوة',
        nextFollowUpAt: nextIso,
      },
    });
    assert.equal(crmRes.status, 200);
    assert.equal(crmRes.body.closingStage, 'hesitant');
    assert.equal(crmRes.body.hesitationReason, 'price');
    assert.equal(lastUpdateDoc.$set.hesitationReason, 'price');

    const roiRes = await requestJson(port, 'GET', '/api/trials/admin/closing-roi?days=30', {
      token: adminToken,
    });
    assert.equal(roiRes.status, 200);
    assert.equal(roiRes.body.summary.totalTrials, 3);
    assert.equal(roiRes.body.summary.incompleteLeads, 1);
    assert.equal(roiRes.body.summary.completed, 2);
    assert.equal(roiRes.body.summary.paidConverted, 1);
    assert.equal(roiRes.body.summary.completedToPaidRate, 50);
    assert.equal(roiRes.body.summary.urgentRescueCount, 1);
    assert.equal(roiRes.body.summary.overdueFollowUpsCount, 1);
    assert.equal(roiRes.body.summary.revenueByCurrency[0].currency, 'AED');
    assert.equal(roiRes.body.summary.revenueByCurrency[0].totalMajor, 250);
    assert.equal(roiRes.body.byTeacher[0].teacherName, 'الشيخ عمر');
    assert.equal(roiRes.body.byTeacher[0].conversionRate, 100);
    assert.equal(roiRes.body.byCountry[0].country, 'AE');
    assert.equal(roiRes.body.byCampaign[0].campaign, 'uae_ramadan');
    assert.ok(roiRes.body.hesitationBreakdown.some((h) => h.reason === 'price' && h.count === 1));
  } finally {
    server.close();
    User.findById = origUserFindById;
    TrialRequest.findByIdAndUpdate = origTrialFindByIdAndUpdate;
    TrialRequest.find = origTrialFind;
    AdminAuditLog.create = origAuditCreate;
  }
});
