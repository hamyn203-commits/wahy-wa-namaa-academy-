'use strict';

process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT = 'true';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const SiteVisit = require('../models/SiteVisit');
const VisitorProfile = require('../models/VisitorProfile');
const TeacherFunnelSession = require('../models/TeacherFunnelSession');
const AppDownloadEvent = require('../models/AppDownloadEvent');
const AppInstallProfile = require('../models/AppInstallProfile');
const AdminAuditLog = require('../models/AdminAuditLog');
const analyticsRouter = require('../routes/analytics');
const mobileRouter = require('../routes/mobile');
const { classifyAudience, sanitizeIntent, buildAudienceMatch } = require('../services/analyticsIntel');

function oid() {
  return new mongoose.Types.ObjectId().toString();
}

function chainable(value) {
  const q = {
    select: () => q,
    sort: () => q,
    skip: () => q,
    limit: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('Analytics Traffic Hygiene, Geo-Pricing, Behavior Lab & App Big List', () => {
  let server;
  let baseUrl;
  const originals = [];
  const adminId = oid();
  const teacherId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-hygiene@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });
  const teacherToken = generateAccessToken({
    _id: teacherId,
    email: 'teacher-hygiene@wahy.test',
    role: 'teacher',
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

  async function apiRequest(method, urlPath, { body, token = null, headers = {}, redirect = 'manual' } = {}) {
    const reqHeaders = { ...headers };
    if (token) reqHeaders.Authorization = `Bearer ${token}`;
    if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json, text, headers: res.headers };
  }

  function stubUsers() {
    patch(User, 'findById', (id) => {
      const s = String(id);
      if (s === String(adminId)) {
        return chainable({ _id: adminId, name: 'Admin Root', role: 'admin', isActive: true, refreshTokenVersion: 0 });
      }
      if (s === String(teacherId)) {
        return chainable({ _id: teacherId, name: 'الشيخ محمد', role: 'teacher', isActive: true, refreshTokenVersion: 0 });
      }
      return chainable(null);
    });
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/analytics', analyticsRouter);
    app.use('/api/mobile', mobileRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => restoreAll());

  it('classifies external prospects, teacher applicants, teachers, learners, admins, and bots accurately', () => {
    assert.equal(classifyAudience({ path: '/plans' }), 'prospect');
    assert.equal(classifyAudience({ path: '/register/teacher' }), 'teacher_applicant');
    assert.equal(classifyAudience({ path: '/teacher/dashboard' }), 'teacher');
    assert.equal(classifyAudience({ path: '/mobile/teacher-app', platform: 'android' }), 'teacher');
    assert.equal(classifyAudience({ path: '/student/dashboard' }), 'student_guardian');
    assert.equal(classifyAudience({ path: '/plans', reqUser: { role: 'teacher' } }), 'teacher');
    assert.equal(classifyAudience({ path: '/plans', reqUser: { role: 'admin' } }), 'admin');
    assert.equal(classifyAudience({ path: '/', excludedStaff: true }), 'admin');
    assert.equal(classifyAudience({ path: '/', userAgentFamily: 'headless' }), 'bot');
    assert.equal(sanitizeIntent('app_download_click'), 'app_download_click');
    assert.equal(sanitizeIntent('plan_select'), 'plan_select');
    assert.equal(sanitizeIntent('division_portal_cta'), 'division_portal_cta');
    assert.ok(buildAudienceMatch('external').audienceType.$nin.includes('teacher'));
    assert.ok(buildAudienceMatch('external').audienceType.$nin.includes('admin'));
  });

  it('short-circuits staff-excluded browser beacons and tags authenticated teachers cleanly', async () => {
    stubUsers();
    const created = [];
    patch(SiteVisit, 'create', async (doc) => { created.push(doc); return doc; });
    patch(VisitorProfile, 'findOneAndUpdate', async (filter) => ({
      _id: new mongoose.Types.ObjectId(),
      visitorId: filter.visitorId,
      audienceType: 'teacher',
      flags: {},
      async save() { return this; },
    }));
    patch(VisitorProfile, 'updateOne', async () => ({ modifiedCount: 1 }));

    const excluded = await apiRequest('POST', '/api/analytics/visit', {
      headers: { 'X-Analytics-Exclude-Staff': '1' },
      body: { visitorId: 'v_admin_browser', path: '/plans' },
    });
    assert.equal(excluded.status, 202);
    assert.equal(excluded.json.ignored, true);
    assert.equal(excluded.json.reason, 'staff_excluded');
    assert.equal(created.length, 0);

    const teacherVisit = await apiRequest('POST', '/api/analytics/visit', {
      token: teacherToken,
      body: { visitorId: 'v_teacher_browsing', path: '/plans', currency: 'AED' },
    });
    assert.equal(teacherVisit.status, 202);
    assert.equal(created.length, 1);
    assert.equal(created[0].audienceType, 'teacher');
    assert.equal(created[0].currency, 'AED');
  });

  it('enforces pageview-only, non-bot, external-by-default hygiene in GET /admin/overview', async () => {
    stubUsers();
    const capturedMatches = [];
    patch(SiteVisit, 'aggregate', async (pipeline) => {
      capturedMatches.push(pipeline[0]?.$match || {});
      return [];
    });
    patch(SiteVisit, 'countDocuments', async (filter) => {
      capturedMatches.push(filter || {});
      return 0;
    });
    patch(TeacherFunnelSession, 'aggregate', async () => []);

    const res = await apiRequest('GET', '/api/analytics/admin/overview?days=7', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.json.audienceFilter, 'external');
    assert.equal(res.json.hygiene.excludedHeartbeats, true);
    assert.equal(res.json.hygiene.excludedBots, true);
    assert.ok(capturedMatches.length >= 10);
    for (const m of capturedMatches) {
      assert.equal(m.eventType, 'pageview', 'Every overview query MUST filter to pageview only (never heartbeats!)');
      assert.deepEqual(m.isBot, { $ne: true }, 'Every overview query MUST exclude bots');
      assert.ok(m.audienceType?.$nin?.includes('teacher'), 'External overview must exclude teachers');
      assert.ok(m.audienceType?.$nin?.includes('admin'), 'External overview must exclude admins');
    }
  });

  it('accepts scroll and exit events inside POST /api/analytics/event batches', async () => {
    const inserted = [];
    patch(SiteVisit, 'insertMany', async (docs) => { inserted.push(...docs); return docs; });
    patch(VisitorProfile, 'findOneAndUpdate', async (filter) => ({
      _id: new mongoose.Types.ObjectId(),
      visitorId: filter.visitorId,
      flags: {},
      async save() { return this; },
    }));
    patch(VisitorProfile, 'updateOne', async () => ({ modifiedCount: 1 }));

    const res = await apiRequest('POST', '/api/analytics/event', {
      body: {
        visitorId: 'v_scroll_1',
        sessionId: 's_scroll_1',
        events: [
          { type: 'scroll', path: '/plans', scrollDepth: 75 },
          { type: 'intent', intent: 'plan_select', targetId: 'private:12', currency: 'AED', path: '/plans' },
          { type: 'exit', path: '/plans', dwellMs: 28000, scrollDepth: 75, isExit: true },
        ],
      },
    });
    assert.equal(res.status, 202);
    assert.equal(res.json.accepted, 3);
    assert.equal(inserted[0].eventType, 'scroll');
    assert.equal(inserted[0].scrollDepth, 75);
    assert.equal(inserted[1].intent, 'plan_select');
    assert.equal(inserted[1].currency, 'AED');
    assert.equal(inserted[2].eventType, 'exit');
    assert.equal(inserted[2].isExit, true);
  });

  it('returns Country x Pricing Sensitivity Matrix with smart UAE pricing diagnostic alert', async () => {
    stubUsers();
    let aggCall = 0;
    patch(VisitorProfile, 'aggregate', async () => {
      aggCall += 1;
      if (aggCall === 1) {
        return [
          {
            _id: 'AE',
            visitors: 60,
            returning: 10,
            reachedPricing: 30,
            pricingDwellTotal: 900000, // 30s avg
            pricingDwellUsers: 30,
            whatsappReached: 2,
            leadStarted: 2,
            leads: 1,
            trials: 1,
            paid: 0,
            convertedAfterPricing: 3, // 90% pricing drop-off!
            avgScrollDepth: 72,
            currencies: ['AED', 'AED', 'USD'],
          },
          {
            _id: 'SA',
            visitors: 50,
            returning: 12,
            reachedPricing: 20,
            pricingDwellTotal: 500000,
            pricingDwellUsers: 20,
            whatsappReached: 8,
            leadStarted: 10,
            leads: 9,
            trials: 6,
            paid: 2,
            convertedAfterPricing: 12,
            avgScrollDepth: 84,
            currencies: ['SAR', 'SAR'],
          },
        ];
      }
      return [{ _id: 'meta|paid|gulf_ramadan|', visitors: 90 }];
    });

    const res = await apiRequest('GET', '/api/analytics/admin/geo-pricing?days=30', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.json.rows.length, 2);
    assert.equal(res.json.rows[0].country, 'AE');
    assert.equal(res.json.rows[0].pricingDropOffRate, 90);
    assert.equal(res.json.rows[0].topCurrency, 'AED');
    assert.equal(res.json.rows[0].avgPricingDwellSec, 30);
    assert.ok(
      res.json.insights.some((i) => i.country === 'AE' && i.type === 'high_pricing_dropoff'),
      'Must emit high_pricing_dropoff alert for AE'
    );
    assert.ok(
      res.json.insights.some((i) => i.country === 'SA' && i.type === 'top_converter'),
      'Must highlight SA as top_converter'
    );
  });

  it('returns behavior clicks, scroll depth, exit rate, and currency breakdown', async () => {
    stubUsers();
    let visitCall = 0;
    patch(SiteVisit, 'aggregate', async () => {
      visitCall += 1;
      if (visitCall === 1) {
        return [{ intent: 'trial_cta', targetId: 'hero_primary_trial', clicks: 45, uniqueVisitors: 38, samplePath: '/' }];
      }
      return [{ path: '/plans', pageviews: 100, uniqueVisitors: 80, totalDwellMs: 2400000, scrollSum: 5600, scrollCount: 80, exits: 52 }];
    });
    let profCall = 0;
    patch(VisitorProfile, 'aggregate', async () => {
      profCall += 1;
      if (profCall === 1) {
        return [{ total: 200, engaged: 120, pricing: 80, startedOrWa: 25, leads: 15, trials: 10, paid: 4 }];
      }
      return [{ _id: 'AED', visitors: 40, trials: 2, paid: 0, avgPricingDwellMs: 26000 }];
    });

    const res = await apiRequest('GET', '/api/analytics/admin/behavior?days=30', { token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.json.topClicks[0].targetId, 'hero_primary_trial');
    assert.equal(res.json.pagePerformance[0].path, '/plans');
    assert.equal(res.json.pagePerformance[0].avgScrollDepth, 70);
    assert.equal(res.json.pagePerformance[0].exitRate, 52);
    assert.equal(res.json.funnelSteps.length, 7);
    assert.equal(res.json.currencyBreakdown[0].currency, 'AED');
  });

  it('logs APK download clicks non-blockingly and serves dedicated App Big List + CSV export', async () => {
    stubUsers();
    const dlEvents = [];
    patch(AppDownloadEvent, 'create', async (doc) => { dlEvents.push(doc); return doc; });

    const dlRes = await apiRequest('GET', '/api/mobile/download/teacher?src=apps_page&utm_campaign=hire_q1');
    assert.equal(dlRes.status, 302);
    assert.match(dlRes.headers.get('location') || '', /Al-Muallim\.apk/);
    assert.equal(dlEvents.length, 1);
    assert.equal(dlEvents[0].app, 'teacher');
    assert.equal(dlEvents[0].source, 'apps_page');
    assert.equal(dlEvents[0].campaign, 'hire_q1');

    // Mobile app telemetry endpoint (isolated from SiteVisit)
    const upserts = [];
    patch(AppInstallProfile, 'findOneAndUpdate', async (filter, update) => {
      upserts.push({ filter, update });
      return {
        installId: filter.installId,
        openCount: 3,
        activeDays: ['2027-01-02'],
        topScreens: [],
        async save() { return this; },
      };
    });

    const appEventRes = await apiRequest('POST', '/api/analytics/app-event', {
      token: teacherToken,
      body: {
        installId: 'inst_t_device_01',
        app: 'teacher',
        platform: 'android',
        appVersion: '1.0.0',
        osVersion: 'android 14',
        event: 'app_open',
        screen: '/(tabs)/wallet',
      },
    });
    assert.equal(appEventRes.status, 202);
    assert.equal(appEventRes.json.app, 'teacher');
    assert.equal(upserts.length, 1);
    assert.equal(upserts[0].update.$set.userRole, 'teacher');

    // Admin Apps Big List endpoint
    let dlAggCall = 0;
    patch(AppDownloadEvent, 'aggregate', async () => {
      dlAggCall += 1;
      if (dlAggCall === 1) return [{ _id: 'learner', clicks: 120, uniqueDownloaders: 95 }, { _id: 'teacher', clicks: 35, uniqueDownloaders: 30 }];
      if (dlAggCall === 2) return [{ _id: 'learner', clicks: 400 }, { _id: 'teacher', clicks: 90 }];
      return [{ _id: { app: 'learner', source: 'apps_page', country: 'EG' }, clicks: 80 }];
    });
    let instAggCall = 0;
    patch(AppInstallProfile, 'aggregate', async () => {
      instAggCall += 1;
      if (instAggCall === 1) {
        return [
          { _id: 'learner', totalInstalls: 80, newInstallsInWindow: 60, dau: 22, wau: 48, mau: 70, totalOpens: 640, totalScreenViews: 2400, loggedInUsers: 55 },
          { _id: 'teacher', totalInstalls: 25, newInstallsInWindow: 15, dau: 14, wau: 21, mau: 24, totalOpens: 310, totalScreenViews: 1100, loggedInUsers: 25 },
        ];
      }
      if (instAggCall === 2) return [{ _id: { app: 'learner', version: '1.3.0' }, installs: 80 }];
      return [{ _id: { app: 'learner', screen: '/mushaf' }, views: 540, users: 42 }];
    });
    patch(AppInstallProfile, 'find', () => chainable([
      {
        installId: 'inst_t_device_01',
        app: 'teacher',
        platform: 'android',
        appVersion: '1.0.0',
        osVersion: 'android 14',
        country: 'EG',
        userId: teacherId,
        userRole: 'teacher',
        displayName: 'الشيخ محمد',
        openCount: 18,
        screenViewCount: 74,
        activeDays: ['2027-01-01', '2027-01-02'],
        lastScreen: '/(tabs)/wallet',
        firstOpenedAt: new Date(),
        lastOpenedAt: new Date(),
      },
    ]));
    patch(AppInstallProfile, 'countDocuments', async () => 1);
    patch(AdminAuditLog, 'create', async (doc) => doc);

    const appsRes = await apiRequest('GET', '/api/analytics/admin/apps?days=30', { token: adminToken });
    assert.equal(appsRes.status, 200);
    assert.equal(appsRes.json.apps.learner.downloadsWindow, 120);
    assert.equal(appsRes.json.apps.learner.installConversionRate, 50);
    assert.equal(appsRes.json.apps.teacher.dau, 14);
    assert.equal(appsRes.json.bigList.items[0].displayName, 'الشيخ محمد');
    assert.equal(appsRes.json.bigList.items[0].openCount, 18);

    const csvRes = await apiRequest('GET', '/api/analytics/admin/apps/export.csv?app=all', { token: adminToken });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.text, /installId/);
    assert.match(csvRes.text, /inst_t_device_01/);
  });
});
