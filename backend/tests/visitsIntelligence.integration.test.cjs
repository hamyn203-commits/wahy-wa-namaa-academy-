'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_visits_intel_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const SiteVisit = require('../models/SiteVisit');
const VisitorProfile = require('../models/VisitorProfile');
const IdentityLink = require('../models/IdentityLink');
const GuardianDraft = require('../models/GuardianDraft');
const AdminAuditLog = require('../models/AdminAuditLog');
const TrialRequest = require('../models/TrialRequest');

const analyticsRouter = require('../routes/analytics');
const {
  scoreProfile,
  maskIp,
  hashClickId,
  campaignKeyFrom,
  stageRankForEvent,
  markVisitorSubscribed,
} = require('../services/analyticsIntel');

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

describe('Visits intelligence — batches 1-3', () => {
  let server;
  let baseUrl;
  const originals = [];
  const adminId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-visits@wahy.test',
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

  async function apiRequest(method, urlPath, { body, token = null } = {}) {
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
    return { status: res.status, json, text };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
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

  function stubAdminUser() {
    patch(User, 'findById', (id) => {
      if (String(id) === String(adminId)) {
        return chainable({
          _id: adminId,
          email: 'admin-visits@wahy.test',
          role: 'admin',
          isActive: true,
          refreshTokenVersion: 0,
        });
      }
      return chainable(null);
    });
  }

  function stubProfileWrite() {
    const captured = [];
    patch(VisitorProfile, 'findOneAndUpdate', async (filter, update) => {
      captured.push({ filter, update });
      return {
        _id: new mongoose.Types.ObjectId(),
        visitorId: filter.visitorId,
        pageviews: 1,
        sessions: 1,
        intentCount: 0,
        totalDwellMs: 0,
        stageRank: 1,
        flags: {},
        async save() { return this; },
      };
    });
    // Session accounting is a second, conditional write.
    patch(VisitorProfile, 'updateOne', async () => ({ modifiedCount: 1 }));
    return captured;
  }

  /* ---------------------------------------------------------------- batch 1 */

  describe('Batch 1 — ingestion, privacy and sanitisation', () => {
    it('hashes the ad click id and masks the IP to a /24, and never stores credentials', async () => {
      const created = [];
      patch(SiteVisit, 'create', async (doc) => { created.push(doc); return doc; });
      stubProfileWrite();

      const res = await apiRequest('POST', '/api/analytics/visit', {
        body: {
          visitorId: 'v_test_1',
          sessionId: 's_test_1',
          path: '/plans',
          source: 'facebook',
          medium: 'paid',
          campaign: 'ramadan',
          utm_content: 'video-a',
          fbclid: 'ABC123raw',
          password: 'super-secret',
          otp: '123456',
          dwellMs: 4200,
        },
      });

      assert.equal(res.status, 202);
      const doc = created[0];
      assert.ok(doc, 'a visit row must be written');
      assert.equal(doc.clickIdType, 'fbclid');
      assert.equal(doc.clickIdHash.length, 32, 'click id must be hashed, not stored raw');
      assert.ok(!JSON.stringify(doc).includes('ABC123raw'), 'raw click id must never persist');
      assert.ok(!JSON.stringify(doc).includes('super-secret'));
      assert.ok(!JSON.stringify(doc).includes('123456'));
      assert.equal(doc.utmContent, 'video-a');
      assert.match(doc.ipMasked, /\/24$/, 'ipMasked must be a CIDR /24');
      assert.equal(doc.eventType, 'pageview');
      assert.equal(doc.dwellMs, 4200);
      assert.equal(doc.campaign, 'ramadan');
    });

    it('tracks lead-entry routes internally but ignores admin/live/meeting', async () => {
      const created = [];
      patch(SiteVisit, 'create', async (doc) => { created.push(doc); return doc; });
      stubProfileWrite();

      const trial = await apiRequest('POST', '/api/analytics/visit', {
        body: { visitorId: 'v_lead', sessionId: 's_lead', path: '/free-trial' },
      });
      assert.equal(trial.status, 202);
      assert.equal(created.length, 1, '/free-trial must be tracked internally');

      const ignored = await apiRequest('POST', '/api/analytics/visit', {
        body: { visitorId: 'v_admin', sessionId: 's_admin', path: '/live/room-1' },
      });
      assert.equal(ignored.status, 202);
      assert.equal(ignored.json.ignored, true);
      assert.equal(created.length, 1, '/live must never be tracked');
    });

    it('accepts a batch of intent events and rejects oversized batches', async () => {
      const inserted = [];
      patch(SiteVisit, 'insertMany', async (docs) => { inserted.push(...docs); return docs; });
      stubProfileWrite();

      const ok = await apiRequest('POST', '/api/analytics/event', {
        body: {
          visitorId: 'v_batch',
          sessionId: 's_batch',
          events: [
            { type: 'intent', intent: 'whatsapp_click', path: '/plans' },
            { type: 'heartbeat', path: '/plans', dwellMs: 30000 },
          ],
        },
      });
      assert.equal(ok.status, 202);
      assert.equal(ok.json.accepted, 2);
      assert.equal(inserted.length, 2);
      assert.equal(inserted[0].intent, 'whatsapp_click');
      assert.equal(inserted[1].eventType, 'heartbeat');

      const tooBig = await apiRequest('POST', '/api/analytics/event', {
        body: { visitorId: 'v_batch', events: Array.from({ length: 21 }, () => ({ type: 'heartbeat', path: '/' })) },
      });
      assert.equal(tooBig.status, 400);
      assert.equal(tooBig.json.code, 'BATCH_TOO_LARGE');
    });

    it('captures a guardian draft with adult contact only', async () => {
      const captured = [];
      patch(GuardianDraft, 'findOneAndUpdate', async (filter, update, options) => {
        captured.push({ filter, update, options });
        return update.$set;
      });

      const res = await apiRequest('POST', '/api/analytics/draft', {
        body: {
          visitorId: 'v_draft',
          form: 'free-trial',
          phone: '01012345678',
          whatsapp: '201012345678',
          step: 4,
          hasChildAge: true,
          hasName: true,
          childName: 'must-not-be-stored',
        },
      });

      assert.equal(res.status, 202);
      const saved = captured[0];
      assert.ok(saved, 'draft must be upserted');
      assert.equal(saved.update.$set.phone, '01012345678');
      assert.equal(saved.update.$set.whatsapp, '201012345678');
      assert.ok(!JSON.stringify(saved).includes('must-not-be-stored'), 'child name must never be stored');
      assert.equal(saved.options.upsert, true);
    });

    it('ignores a draft with no reachable adult contact', async () => {
      const res = await apiRequest('POST', '/api/analytics/draft', {
        body: { visitorId: 'v_draft2', form: 'free-trial', phone: '12' },
      });
      assert.equal(res.status, 202);
      assert.equal(res.json.ignored, true);
    });

    it('extends the Clarity/GA block list to lead-entry routes (G14)', () => {
      const source = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'utils', 'analytics.js'), 'utf8');
      assert.match(source, /free-trial/);
      assert.match(source, /manual-payment/);
      assert.match(source, /isPublicMarketingPath/);
    });

    it('excludes tracking beacons from the general and user limiters', () => {
      const appSource = fs.readFileSync(path.resolve(__dirname, '..', 'app.js'), 'utf8');
      const mwSource = fs.readFileSync(path.resolve(__dirname, '..', 'middleware', 'userRateLimit.js'), 'utf8');
      assert.match(appSource, /isAnalyticsIngestPath/);
      assert.match(appSource, /ANALYTICS_INGEST_RATE_LIMIT_MAX \|\| 600/);
      assert.match(mwSource, /analytics\/visit/);
    });
  });

  /* ---------------------------------------------------------------- batch 2 */

  describe('Batch 2 — visitor read model, identity and live board', () => {
    it('reads "live now" from VisitorProfile, not from a truncated event scan', async () => {
      stubAdminUser();
      const since = new Date(Date.now() - 60000);
      patch(VisitorProfile, 'find', (filter) => {
        assert.ok(filter.lastSeenAt.$gte instanceof Date, 'must filter by lastSeenAt');
        return chainable([{
          visitorId: 'v_live_1',
          lastSeenAt: since,
          lastSessionId: 's_live_1',
          lastPath: '/plans',
          pageviews: 4,
          sessions: 1,
          intentCount: 1,
          stageRank: 2,
          country: 'EG',
          campaignKey: 'facebook|paid|ramadan|',
          identity: { name: 'أحمد', phone: '201012345678', confidence: 1, leadType: 'trial', leadId: oid() },
          flags: { isBot: false, botScore: 5, reasons: [] },
        }, {
          visitorId: 'v_bot',
          lastSeenAt: since,
          lastPath: '/',
          pageviews: 30,
          sessions: 9,
          stageRank: 1,
          flags: { isBot: true, botScore: 75, reasons: ['S4:user_agent_automation'] },
        }]);
      });
      patch(SiteVisit, 'countDocuments', async () => 12);
      patch(VisitorProfile, 'countDocuments', async (filter) => (filter?.['flags.isBot'] ? 1 : 2));

      const res = await apiRequest('GET', '/api/analytics/admin/live', { token: adminToken });

      assert.equal(res.status, 200);
      assert.equal(res.json.summary.activeVisitors, 1, 'bots are excluded from the live human count');
      assert.equal(res.json.summary.pageviewsLastWindow, 12);
      assert.equal(res.json.visitors.length, 1);
      assert.equal(res.json.visitors[0].identity.phone, '201012345678');
      assert.equal(res.json.visitors[0].stage, 'pricing');
      assert.equal(res.json.degraded, false);
    });

    it('lists visitors with honest counts and no silent truncation', async () => {
      stubAdminUser();
      patch(VisitorProfile, 'find', () => chainable([{
        visitorId: 'v_list_1',
        pageviews: 6,
        sessions: 3,
        totalDwellMs: 120000,
        lastSeenAt: new Date(),
        stageRank: 3,
        flags: { isBot: false, botScore: 10 },
        identity: { phone: '201012345678', confidence: 0.7, leadType: 'trial', leadId: oid() },
      }]));
      patch(VisitorProfile, 'countDocuments', async () => 37);

      const res = await apiRequest('GET', '/api/analytics/admin/visitors?days=30&page=1&limit=25', { token: adminToken });

      assert.equal(res.status, 200);
      assert.equal(res.json.items.length, 1);
      assert.equal(res.json.total, 37);
      assert.equal(res.json.hasMore, true);
      assert.equal(res.json.counts.total, 111);
      assert.equal(res.json.items[0].flags.isReturning, true);
    });

    it('returns a chronological journey and ignores unknowns', async () => {
      stubAdminUser();
      patch(VisitorProfile, 'findOne', () => chainable({
        visitorId: 'v_journey',
        pageviews: 2,
        sessions: 1,
        stageRank: 2,
        flags: {},
        identity: {},
      }));
      patch(SiteVisit, 'find', () => chainable([
        { createdAt: new Date('2026-12-06T10:01:00Z'), eventType: 'intent', intent: 'plans_view', path: '/plans', dwellMs: 4000 },
        { createdAt: new Date('2026-12-06T10:00:00Z'), eventType: 'pageview', path: '/', dwellMs: 0 },
      ]));
      patch(IdentityLink, 'find', () => chainable([]));

      const res = await apiRequest('GET', '/api/analytics/admin/visitors/v_journey', { token: adminToken });
      assert.equal(res.status, 200);
      assert.equal(res.json.timeline[0].path, '/', 'oldest event first');
      assert.equal(res.json.timeline[1].intent, 'plans_view');
    });

    it('links a lead to its visitor idempotently at confidence 1.0', async () => {
      const { linkVisitToLead } = require('../services/analyticsIntel');
      const linkCalls = [];
      patch(IdentityLink, 'findOneAndUpdate', async (filter, update, options) => {
        linkCalls.push({ filter, update, options });
        return { ...update.$setOnInsert };
      });
      const profile = {
        visitorId: 'v_link',
        stageRank: 2,
        identity: { confidence: 0 },
        async save() { return this; },
      };
      patch(VisitorProfile, 'findOne', () => chainable(profile));
      patch(GuardianDraft, 'updateMany', async () => ({ modifiedCount: 1 }));

      await linkVisitToLead({
        visitorId: 'v_link',
        sessionId: 's_link',
        leadType: 'trial',
        leadId: oid(),
        phone: '01012345678',
        name: 'ولي الأمر',
      });
      await linkVisitToLead({
        visitorId: 'v_link',
        sessionId: 's_link',
        leadType: 'trial',
        leadId: oid(),
        phone: '01012345678',
      });

      assert.equal(linkCalls.length, 2);
      assert.equal(linkCalls[0].options.upsert, true);
      assert.equal(linkCalls[0].update.$setOnInsert.matchedBy, 'payload');
      assert.equal(linkCalls[0].update.$setOnInsert.confidence, 1);
      assert.equal(profile.identity.phone, '201012345678');
      assert.ok(profile.stageRank >= 5, 'a booked trial advances the visitor stage');
    });
  });

  /* ---------------------------------------------------------------- batch 3 */

  describe('Batch 3 — campaigns, IP explorer, export and scoring', () => {
    // Stage 2 added spend + revenue enrichment to the campaign board; without
    // these stubs the endpoint would wait on Mongo and time out.
    function stubCampaignEnrichment() {
      const CampaignSpend = require('../models/CampaignSpend');
      const IdentityLink = require('../models/IdentityLink');
      const Payment = require('../models/Payment');
      patch(CampaignSpend, 'find', () => chainable([]));
      patch(IdentityLink, 'aggregate', async () => []);
      patch(Payment, 'aggregate', async () => []);
    }

    it('builds the campaign board from visitor profiles', async () => {
      stubAdminUser();
      stubCampaignEnrichment();
      patch(VisitorProfile, 'aggregate', async () => [
        { _id: 'facebook|paid|ramadan|video', visitors: 100, returning: 20, pricing: 30, leadStarted: 12, leads: 8, trials: 5, paid: 2, bots: 4 },
        { _id: 'google|cpc|brand|', visitors: 50, returning: 5, pricing: 10, leadStarted: 3, leads: 2, trials: 1, paid: 0, bots: 0 },
      ]);

      const res = await apiRequest('GET', '/api/analytics/admin/campaigns?days=30', { token: adminToken });

      assert.equal(res.status, 200);
      assert.equal(res.json.rows.length, 2);
      assert.equal(res.json.rows[0].source, 'facebook');
      assert.equal(res.json.rows[0].rates.leadRate, 8);
      assert.equal(res.json.rows[0].quality.botShare, 4);
      assert.equal(res.json.totals.visitors, 150);
    });

    it('requires a reason for CSV export and audits it', async () => {
      stubAdminUser();
      stubCampaignEnrichment();
      patch(VisitorProfile, 'aggregate', async () => [
        { _id: 'facebook|paid|ramadan|', visitors: 10, returning: 1, pricing: 2, leadStarted: 1, leads: 1, trials: 0, paid: 0, bots: 0 },
      ]);
      const audits = [];
      patch(AdminAuditLog, 'create', async (payload) => { audits.push(payload); return payload; });

      const missing = await apiRequest('GET', '/api/analytics/admin/campaigns/export.csv?days=30', { token: adminToken });
      assert.equal(missing.status, 400);
      assert.equal(missing.json.code, 'EXPORT_REASON_REQUIRED');

      const ok = await apiRequest(
        'GET',
        '/api/analytics/admin/campaigns/export.csv?days=30&reason=' + encodeURIComponent('تقرير أداء الحملات الأسبوعي'),
        { token: adminToken }
      );
      assert.equal(ok.status, 200);
      assert.match(ok.text, /campaignKey/);
      assert.equal(audits.length, 1);
      assert.equal(audits[0].action, 'analytics.campaigns.exported');
    });

    it('groups repeat IPs without ever exposing a raw address', async () => {
      stubAdminUser();
      patch(SiteVisit, 'aggregate', async () => [
        { _id: 'abcdef123456', ipMasked: '197.45.12.0/24', sessionCount: 8, visitorCount: 6, pageviews: 40, firstSeenAt: new Date(), lastSeenAt: new Date() },
      ]);

      const res = await apiRequest('GET', '/api/analytics/admin/ips?days=7', { token: adminToken });
      assert.equal(res.status, 200);
      assert.equal(res.json.items[0].ipMasked, '197.45.12.0/24');
      assert.equal(res.json.items[0].suspicious, true);
      assert.equal(res.json.items[0].ipHash8, 'abcdef12');
      assert.ok(!('ipHash' in res.json.items[0]), 'the full hash is never returned');
    });

    it('scores automation deterministically with explainable reasons', () => {
      const bot = scoreProfile({
        pageviews: 40, sessions: 9, intentCount: 0, totalDwellMs: 8000,
        userAgentFamily: 'headless', firstSeenAt: new Date(Date.now() - 60000), lastSeenAt: new Date(),
      });
      assert.equal(bot.isBot, true);
      assert.ok(bot.botScore >= 60);
      assert.ok(bot.reasons.some((reason) => reason.startsWith('S4')));

      const human = scoreProfile({
        pageviews: 6, sessions: 3, intentCount: 2, totalDwellMs: 240000,
        userAgentFamily: 'chrome', firstSeenAt: new Date(Date.now() - 86400000), lastSeenAt: new Date(),
      });
      assert.equal(human.isBot, false);
      assert.ok(human.botScore < 35);
    });

    it('masks IPv4 to /24 and IPv6 to /48, and keys campaigns stably', () => {
      assert.equal(maskIp('197.45.12.34'), '197.45.12.0/24');
      assert.equal(maskIp('::ffff:197.45.12.34'), '197.45.12.0/24');
      assert.equal(maskIp('2001:db8:1234:5678::1'), '2001:db8:1234::/48');
      assert.equal(maskIp('unknown'), '');
      assert.equal(campaignKeyFrom({ source: 'Facebook', medium: 'Paid', campaign: 'Ramadan' }), 'facebook|paid|ramadan|');
      assert.equal(hashClickId('fbclid', 'abc').clickIdHash.length, 32);
      assert.equal(hashClickId('unknown_type', 'abc').clickIdHash, '');
    });

    it('advances stageRank to 6 (subscribed) on payment settlement and handles locale-prefixed funnel paths', async () => {
      assert.equal(stageRankForEvent({ path: '/ar/plans', eventType: 'pageview' }), 2);
      assert.equal(stageRankForEvent({ path: '/en/free-trial', eventType: 'pageview' }), 3);
      assert.equal(stageRankForEvent({ path: '/fr/payment/manual', eventType: 'pageview' }), 3);

      const userId = oid();
      const subId = oid();
      let updatedStageUpdate = null;
      let subscribedLinkDoc = null;

      patch(VisitorProfile, 'findOne', () => chainable({ visitorId: 'v_paid_student_1' }));
      patch(IdentityLink, 'findOneAndUpdate', async (filter, update) => {
        subscribedLinkDoc = { filter, update };
        return { _id: oid(), visitorId: 'v_paid_student_1', leadType: 'subscribed', leadId: subId };
      });
      patch(VisitorProfile, 'findOneAndUpdate', async (filter, update) => {
        updatedStageUpdate = { filter, update };
        return { visitorId: filter.visitorId, stageRank: 6 };
      });

      const updated = await markVisitorSubscribed({ userId, subscriptionId: subId });
      assert.ok(updated);
      assert.equal(updated.stageRank, 6);
      assert.equal(subscribedLinkDoc.filter.leadType, 'subscribed');
      assert.equal(updatedStageUpdate.update.$max.stageRank, 6);
    });

    it('enforces last-mile frontend wiring (IP explorer UI, dwell delta clock, locale exclusion, manual payment visitorId, and CTA intents)', () => {
      const rootDir = path.resolve(__dirname, '..', '..');
      const visitsUi = fs.readFileSync(path.join(rootDir, 'src/pages/AdminDashboard/AdminVisitsCenter.jsx'), 'utf8');
      assert.match(visitsUi, /\/api\/analytics\/admin\/ips/);
      assert.ok(!visitsUi.includes('زوار (يمين)'), 'Arabic typo must be removed');
      assert.ok(visitsUi.includes('زوار حقيقيون'));

      const clientAnalytics = fs.readFileSync(path.join(rootDir, 'src/lib/analytics.js'), 'utf8');
      assert.match(clientAnalytics, /consumeDwellDelta/);
      assert.match(clientAnalytics, /INTERNAL_EXCLUDED_PATH_RE/);

      const manualPayUi = fs.readFileSync(path.join(rootDir, 'src/pages/ManualPayment/index.jsx'), 'utf8');
      assert.match(manualPayUi, /getVisitorIdentity\(\)/);

      const heroUi = fs.readFileSync(path.join(rootDir, 'src/pages/NewLandingPage/sections/HeroSection.jsx'), 'utf8');
      assert.match(heroUi, /trackIntent\('trial_cta'/);
    });
  });
});
