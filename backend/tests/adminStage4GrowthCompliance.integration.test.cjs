'use strict';

/**
 * Stage 4 — minor-data governance (Law 151/2020), the WhatsApp attribution
 * bridge, and the two-step free-trial funnel with its early lead draft.
 *
 * The suite runs with no MongoDB: every model entry point it touches is stubbed,
 * exactly like the Stage 1–3 integration suites. `bufferCommands` is disabled so
 * a missed stub fails fast instead of blocking the test for ten seconds.
 */

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_stage4_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const StudentSubscription = require('../models/StudentSubscription');
const Payment = require('../models/Payment');
const Session = require('../models/Session');
const TrialRequest = require('../models/TrialRequest');
const GuardianDraft = require('../models/GuardianDraft');
const SiteVisit = require('../models/SiteVisit');
const VisitorProfile = require('../models/VisitorProfile');
const IdentityLink = require('../models/IdentityLink');
const CampaignSpend = require('../models/CampaignSpend');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');

const adminPeopleRouter = require('../routes/adminPeople');
const guardianRouter = require('../routes/guardian');
const guardiansRouter = require('../routes/guardians');
const trialsRouter = require('../routes/trials');
const analyticsRouter = require('../routes/analytics');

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

/**
 * The routes behave as "database connected" so their real guards and audit
 * ordering are exercised; the actual queries are the stubs below.
 */
function markConnectionOpen() {
  try {
    Object.defineProperty(mongoose.connection, 'readyState', {
      value: 1,
      configurable: true,
      writable: true,
    });
  } catch { /* older mongoose keeps a plain property */ }
  mongoose.connection.readyState = 1;
}

const adminId = oid();
const guardianAId = oid();
const guardianBId = oid();
const studentAId = oid();
const studentBId = oid();
const linkedGuardianRecordId = oid();

function tokenFor(id, role) {
  return generateAccessToken({ _id: id, role, refreshTokenVersion: 0 });
}

const adminToken = tokenFor(adminId, 'admin');
const guardianAToken = tokenFor(guardianAId, 'guardian');
const guardianBToken = tokenFor(guardianBId, 'guardian');

function userDoc({ id, role, name = 'مستخدم', email = '' }) {
  return {
    _id: id,
    role,
    name,
    email,
    isActive: true,
    refreshTokenVersion: 0,
    preferences: {},
  };
}

const studentADoc = {
  _id: studentAId,
  name: 'عبد الله',
  email: 'child-a@family.wahywanamaa.local',
  phone: '+201000000001',
  age: 10,
  gender: 'male',
  enrollmentSection: 'men_children',
  isActive: true,
  createdAt: new Date('2026-01-05T09:00:00Z'),
  privacyConsent: {
    termsAcceptedAt: new Date('2026-01-05T09:30:00Z'),
    parentalConsentVerified: true,
    parentalConsentAt: new Date('2026-01-05T10:00:00Z'),
    parentalConsentMethod: 'guardian_verified',
  },
};

describe('Stage 4 — child data governance, WhatsApp attribution, 2-step trial', () => {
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

  async function request(method, path, { body, token, headers: extraHeaders } = {}) {
    const headers = { ...(extraHeaders || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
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

  /** Every auth lookup and the dossier's student lookup, without a database. */
  function stubUsers({ onStudentLookup } = {}) {
    patch(User, 'findById', (lookupId) => {
      const key = String(lookupId);
      if (key === adminId) return chainable(userDoc({ id: adminId, role: 'admin', name: 'المشرف' }));
      if (key === guardianAId) return chainable(userDoc({ id: guardianAId, role: 'guardian', name: 'ولي الأمر أ' }));
      if (key === guardianBId) return chainable(userDoc({ id: guardianBId, role: 'guardian', name: 'ولي الأمر ب' }));
      if (key === studentAId) {
        if (onStudentLookup) onStudentLookup();
        return chainable(studentADoc);
      }
      return chainable(null);
    });
    patch(User, 'find', () => chainable([]));
  }

  function stubExportModels({ sessions = [], payments = [], guardians = [], subscriptions = [] } = {}) {
    patch(Guardian, 'find', () => chainable(guardians));
    patch(Guardian, 'findOne', (filter) => {
      const requestedGuardian = String(filter?.user || '');
      if (requestedGuardian === guardianAId) {
        return chainable({ _id: linkedGuardianRecordId, children: [] });
      }
      return chainable(null);
    });
    patch(TrialRequest, 'findOne', () => chainable(null));
    patch(StudentSubscription, 'find', () => chainable(subscriptions));
    patch(Payment, 'find', () => chainable(payments));
    patch(Session, 'find', () => chainable(sessions));
    patch(Notification, 'create', async () => ({ _id: oid() }));
  }

  before(async () => {
    // A missed stub must not block on the driver's 10s command buffer.
    mongoose.set('bufferCommands', false);
    markConnectionOpen();

    const app = express();
    app.use(express.json());
    app.use('/api/admin/people', adminPeopleRouter);
    app.use('/api/guardian', guardianRouter);
    app.use('/api/guardians', guardiansRouter);
    app.use('/api/trials', trialsRouter);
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

  /* ------------------------------------------------ 1. admin export + audit */

  describe('1 — admin data export is audited first and fails closed', () => {
    it('writes the audit row BEFORE building the export', async () => {
      const order = [];
      stubUsers({ onStudentLookup: () => order.push('data') });
      stubExportModels();
      patch(AdminAuditLog, 'create', async () => {
        order.push('audit');
        return { _id: oid(), action: 'student.data_export.generated' };
      });

      const res = await request('GET', `/api/admin/people/students/${studentAId}/data-export`, {
        token: adminToken,
      });

      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.schemaVersion, '1.0');
      assert.equal(res.json.legalFramework, 'EG-PDPL-151-2020');
      assert.equal(res.json.student.id, String(studentAId));
      assert.deepEqual(order, ['audit', 'data'], 'the audit row must be written before any data is read');
    });

    it('refuses the export entirely when the audit log cannot be written', async () => {
      stubUsers();
      stubExportModels();
      patch(AdminAuditLog, 'create', async () => {
        throw new Error('audit store unavailable');
      });

      const res = await request('GET', `/api/admin/people/students/${studentAId}/data-export`, {
        token: adminToken,
      });

      assert.equal(res.status, 500, res.text);
      assert.equal(res.json.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(res.json.student, undefined, 'no student payload may leak on an audit failure');
      assert.equal(res.json.schemaVersion, undefined);
    });
  });

  /* --------------------------------- 2. the critical group-circle isolation */

  describe('2 — group_circle export never exposes another child', () => {
    it('keeps only this child\'s attendance and strips internal notes and proof references', async () => {
      stubUsers();
      stubExportModels({
        guardians: [{
          _id: oid(),
          relationship: 'father',
          isActive: true,
          children: [{
            student: studentAId,
            relationship: 'father',
            status: 'active',
            linkedAt: new Date('2026-01-06T08:00:00Z'),
            permissions: { viewProgress: true, viewGrades: false },
            linkMethod: 'admin_verified',
          }],
        }],
        sessions: [{
          _id: oid(),
          type: 'group_circle',
          status: 'completed',
          scheduledAt: new Date('2026-02-01T17:00:00Z'),
          duration: 45,
          adminNotes: 'INTERNAL-NOTE-DO-NOT-LEAK',
          attendance: [
            { student: { _id: studentAId, name: 'عبد الله' }, status: 'present' },
            { student: { _id: studentBId, name: 'سعد' }, status: 'absent' },
          ],
        }],
        payments: [{
          _id: oid(),
          kind: 'subscription',
          status: 'succeeded',
          amountMinor: 20000,
          refundedAmountMinor: 0,
          currency: 'EGP',
          manual: {
            method: 'instapay',
            transferReference: 'TRX-100',
            proofReference: '/private/proof-SECRET.png',
          },
          reviewNotes: 'INTERNAL-REVIEW-NOTE',
          createdAt: new Date('2026-02-01T18:00:00Z'),
          refunds: [],
        }],
      });
      patch(AdminAuditLog, 'create', async () => ({ _id: oid() }));

      const res = await request('GET', `/api/admin/people/students/${studentAId}/data-export`, {
        token: adminToken,
      });

      assert.equal(res.status, 200, res.text);
      assert.equal(res.json.sessions.length, 1);

      const session = res.json.sessions[0];
      assert.equal(session.type, 'group_circle');
      assert.equal(session.attendance.length, 1, 'only this child\'s attendance row may survive');
      assert.equal(session.attendance[0].status, 'present');
      assert.equal(session.attendance[0].student, undefined, 'attendance rows must not carry student ids');
      assert.equal(session.adminNotes, undefined);

      // The sibling child must not appear anywhere in the document — not even an id.
      assert.ok(!res.text.includes(studentBId), 'the other child\'s id leaked into the export');
      assert.ok(!res.text.includes('سعد'), 'the other child\'s name leaked into the export');

      // Internal/secret material.
      assert.ok(!res.text.includes('proof-SECRET'), 'the payment proof reference leaked');
      assert.ok(!res.text.includes('INTERNAL-REVIEW-NOTE'), 'internal review notes leaked');
      assert.ok(!res.text.includes('INTERNAL-NOTE-DO-NOT-LEAK'), 'internal admin notes leaked');
      assert.ok(!res.text.includes('password'), 'credentials leaked');
      assert.ok(!res.text.includes('refreshTokenVersion'), 'session internals leaked');
      assert.ok(!res.text.includes('family.wahywanamaa.local'), 'synthetic managed-child email leaked');
      assert.equal(res.json.student.email, '');

      // The safe receipt fields must survive.
      assert.equal(res.json.payments[0].transferReference, 'TRX-100');
      assert.equal(res.json.payments[0].proofReference, undefined);
    });
  });

  /* ----------------------------------------- 3. guardian authorization 200/403 */

  describe('3 — only a linked guardian may download the child record', () => {
    it('answers 200 for the linked guardian and 403 FORBIDDEN_CHILD_DATA_EXPORT for another', async () => {
      stubUsers();
      stubExportModels({
        guardians: [{
          _id: linkedGuardianRecordId,
          isActive: true,
          children: [{ student: studentAId, status: 'active', permissions: { viewProgress: true } }],
        }],
      });

      const allowed = await request('GET', `/api/guardian/children/${studentAId}/data-export`, {
        token: guardianAToken,
      });
      assert.equal(allowed.status, 200, allowed.text);
      assert.equal(allowed.json.student.id, String(studentAId));

      const denied = await request('GET', `/api/guardian/children/${studentAId}/data-export`, {
        token: guardianBToken,
      });
      assert.equal(denied.status, 403, denied.text);
      assert.equal(denied.json.code, 'FORBIDDEN_CHILD_DATA_EXPORT');
      assert.equal(denied.json.student, undefined);

      // The secondary mount must stay in lock-step with the primary one.
      const deniedMirror = await request('GET', `/api/guardians/children/${studentAId}/data-export`, {
        token: guardianBToken,
      });
      assert.equal(deniedMirror.status, 403, deniedMirror.text);
      assert.equal(deniedMirror.json.code, 'FORBIDDEN_CHILD_DATA_EXPORT');
    });
  });

  /* ------------------------- 4. whatsapp_cta_click attribution + searchability */

  describe('4 — WhatsApp attribution bridge', () => {
    const campaignKey = 'facebook|paid|ramadan-2026|';

    function stubAnalyticsRows() {
      patch(VisitorProfile, 'findOneAndUpdate', async () => ({ _id: oid() }));
      patch(VisitorProfile, 'create', async () => ({ _id: oid() }));
      patch(VisitorProfile, 'updateOne', async () => ({ modifiedCount: 1 }));
      patch(VisitorProfile, 'aggregate', async () => ([{
        _id: campaignKey,
        visitors: 5,
        returning: 1,
        pricing: 2,
        leadStarted: 1,
        leads: 1,
        trials: 0,
        paid: 0,
        bots: 0,
      }]));
      patch(VisitorProfile, 'find', () => chainable([
        { visitorId: 'visitor-wa-1', campaignKey },
      ]));
      patch(VisitorProfile, 'countDocuments', async () => 1);
      patch(CampaignSpend, 'find', () => chainable([]));
      patch(IdentityLink, 'aggregate', async () => []);
    }

    it('stores the click with its waRef and attributes it to the campaign', async () => {
      stubUsers();
      stubAnalyticsRows();
      let storedDocs = [];
      patch(SiteVisit, 'insertMany', async (docs) => {
        storedDocs = docs;
        return docs;
      });
      patch(SiteVisit, 'aggregate', async () => ([{ _id: 'visitor-wa-1', clicks: 3 }]));

      const ingested = await request('POST', '/api/analytics/event', {
        body: {
          visitorId: 'visitor-wa-1',
          sessionId: 'session-wa-1',
          events: [{
            type: 'intent',
            intent: 'whatsapp_cta_click',
            waRef: 'WA-ABC123',
            waSurface: 'plans',
            targetId: 'focused:8',
            path: '/plans',
          }],
        },
      });

      assert.equal(ingested.status, 202, ingested.text);
      assert.equal(ingested.json.accepted, 1);
      assert.equal(storedDocs.length, 1);
      assert.equal(storedDocs[0].intent, 'whatsapp_cta_click');
      assert.equal(storedDocs[0].waRef, 'WA-ABC123');
      assert.equal(storedDocs[0].waSurface, 'plans');

      const campaigns = await request('GET', '/api/analytics/admin/campaigns?days=30', {
        token: adminToken,
      });
      assert.equal(campaigns.status, 200, campaigns.text);
      const row = (campaigns.json.rows || []).find((entry) => entry.campaignKey === campaignKey);
      assert.ok(row, 'the campaign row must exist');
      assert.equal(row.whatsappClicks, 3, 'unique WhatsApp clicks must be attributed to the campaign');
    });

    it('lets the admin find the visitor by pasting the WA- reference', async () => {
      stubUsers();
      stubAnalyticsRows();
      let capturedFilter = null;
      patch(VisitorProfile, 'find', (filter) => {
        capturedFilter = filter;
        return chainable([{
          visitorId: 'visitor-wa-1',
          waRef: 'WA-ABC123',
          campaignKey,
          flags: {},
          identity: {},
        }]);
      });

      const res = await request('GET', '/api/analytics/admin/visitors?days=30&q=WA-ABC123', {
        token: adminToken,
      });

      assert.equal(res.status, 200, res.text);
      const searchGroup = (capturedFilter?.$and || [])
        .find((clause) => Array.isArray(clause?.$or));
      assert.ok(searchGroup, 'the search must build an $or group');
      const waClause = searchGroup.$or.find((clause) => clause.waRef instanceof RegExp);
      assert.ok(waClause, 'the search must match the stored waRef');
      assert.ok(waClause.waRef.test('WA-ABC123'));

      assert.equal(res.json.items[0].waRef, 'WA-ABC123');
      assert.equal(res.json.items[0].campaignKey, campaignKey);
    });
  });

  /* ------------------------------- 5. two-step funnel: draft then conversion */

  describe('5 — step-1 draft is saved safely and marked converted on submit', () => {
    const visitorId = 'visitor-draft-9f3a';

    it('rejects an invalid step-1 payload instead of storing it', async () => {
      patch(GuardianDraft, 'findOneAndUpdate', async () => {
        throw new Error('must not be called for invalid input');
      });

      const missingSection = await request('POST', '/api/trials/draft', {
        body: {
          visitorId,
          studentName: 'عبد الله',
          whatsappPhone: '+201000000001',
        },
      });
      assert.equal(missingSection.status, 400, missingSection.text);
      assert.equal(missingSection.json.code, 'TRIAL_DRAFT_SECTION_INVALID');

      const badPhone = await request('POST', '/api/trials/draft', {
        body: {
          visitorId,
          studentName: 'عبد الله',
          whatsappPhone: '12',
          section: 'men_children',
        },
      });
      assert.equal(badPhone.status, 400, badPhone.text);
      assert.equal(badPhone.json.code, 'TRIAL_DRAFT_WHATSAPP_INVALID');
    });

    it('stores the draft once per visitor and never echoes account information', async () => {
      const calls = [];
      patch(GuardianDraft, 'findOneAndUpdate', async (filter, update, options) => {
        calls.push({ filter, update, options });
        return { _id: oid() };
      });

      const body = {
        visitorId,
        studentName: 'عبد الله',
        whatsappPhone: '+201000000001',
        section: 'men_children',
        locale: 'ar',
        path: '/free-trial',
        utm: { source: 'facebook', medium: 'paid', campaign: 'ramadan-2026' },
      };

      const first = await request('POST', '/api/trials/draft', { body });
      const second = await request('POST', '/api/trials/draft', { body });

      assert.equal(first.status, 202, first.text);
      assert.equal(second.status, 202, second.text);
      assert.deepEqual(first.json, { ok: true, stored: true });
      assert.ok(!first.text.includes('وجود'), 'the response must not hint at an existing account');

      assert.equal(calls.length, 2);
      // Same upsert key → repeated typing can never create a second draft row.
      assert.deepEqual(calls[0].filter, { visitorId, form: 'free-trial' });
      assert.deepEqual(calls[1].filter, calls[0].filter);
      assert.equal(calls[0].options.upsert, true);

      const set = calls[0].update.$set;
      assert.equal(set.studentName, 'عبد الله');
      assert.equal(set.section, 'men_children');
      assert.equal(set.status, 'typing');
      assert.equal(set.utm.campaign, 'ramadan-2026');
    });

    it('marks the draft converted when the final trial request succeeds', async () => {
      const savedTrials = [];
      patch(TrialRequest.prototype, 'save', async function saveStub() {
        savedTrials.push(this);
        return this;
      });
      const conversions = [];
      patch(GuardianDraft, 'updateMany', async (filter, update) => {
        conversions.push({ filter, update });
        return { modifiedCount: 1 };
      });

      const res = await request('POST', '/api/trials', {
        body: {
          studentName: 'عبد الله',
          guardianName: 'أحمد عبد الله',
          whatsappPhone: '+201000000001',
          age: 10,
          gender: 'male',
          track: 'memorization',
          preferredPeriod: 'evening',
          preferredDay: 'tomorrow',
          visitorId,
          sessionId: 'session-wa-1',
        },
      });

      assert.equal(res.status, 201, res.text);
      assert.equal(savedTrials.length, 1);

      assert.equal(conversions.length, 1, 'exactly one conversion update — no duplicate draft rows');
      const { filter, update } = conversions[0];
      assert.equal(filter.form, 'free-trial');
      assert.equal(filter.status.$ne, 'converted');
      assert.ok(filter.$or.some((clause) => clause.visitorId === visitorId),
        'the conversion must match the same visitor whose draft was saved');
      assert.equal(update.$set.status, 'converted');
      assert.equal(String(update.$set.convertedLeadId), String(res.json.trialId));
    });
  });
});
