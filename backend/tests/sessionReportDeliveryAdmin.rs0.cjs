'use strict';

// The admin HTTP scenarios sign short-lived tokens with an in-process test
// secret inside this disposable script; no real JWT secret or .env is read.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'us025-report-delivery-rs0-access-secret-0123456789abcdef';
process.env.JWT_REFRESH_SECRET = 'us025-report-delivery-rs0-refresh-secret-0123456789abcdef';

/**
 * US-025 — real MongoDB replica-set proof for the report-delivery admin workflow.
 *
 * Explicit run only (the filename does not end in `.test.cjs`, so plain
 * `npm test` does not discover it):
 *
 *   node backend/tests/sessionReportDeliveryAdmin.rs0.cjs \
 *     "mongodb://127.0.0.1:27017/wahy_us025_delivery_test_<unique>?replicaSet=rs0&directConnection=true"
 *   RS0_TEST_MONGODB_URI=... node backend/tests/sessionReportDeliveryAdmin.rs0.cjs
 *
 * Safety: the database name must match the run-scoped allow-list pattern
 * `wahy_us025_delivery_(test|rs0)_<unique suffix >= 8 chars>`, `wahy_playwright`
 * and generic shared databases are refused, the server must be a writable
 * replica-set primary, an existing/non-empty target database is refused, no
 * `.env` is read, WhatsApp is stubbed (no external sends), and ONLY this
 * script's validated fresh disposable database is dropped at the end.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');
const { MongoClient } = require('mongodb');

const User = require('../models/User');
const Session = require('../models/Session');
const SessionReportDelivery = require('../models/SessionReportDelivery');
const AdminAuditLog = require('../models/AdminAuditLog');
const whatsapp = require('../services/whatsapp');
const { generateAccessToken } = require('../middleware/auth');
const adminReportDeliveriesRouter = require('../routes/adminReportDeliveries');
const {
  createReportContentFingerprint,
  createReportFingerprint,
} = require('../services/sessionReportDelivery');
const {
  createSessionReportDeliveryAuditRef,
  decodeSessionReportDeliveryToken,
} = require('../services/sessionReportDeliveryAdmin');

const DELIVERY_TEST_DB_PATTERN = /^wahy_us025_delivery_(?:test|rs0)_[a-z0-9][a-z0-9_-]{7,}$/;
const uri = process.argv[2] || process.env.RS0_TEST_MONGODB_URI || '';
const databaseName = decodeURIComponent(String(uri).split('?')[0].split('/').pop() || '');
if (
  !uri
  || !/^mongodb(\+srv)?:\/\//i.test(uri)
  || databaseName.length > 63
  || !DELIVERY_TEST_DB_PATTERN.test(databaseName)
  || /^wahy_playwright$/i.test(databaseName)
) {
  console.error(
    'Refusing to run: pass a unique disposable URI matching wahy_us025_delivery_(test|rs0)_<unique-suffix>=8+ chars; shared/test generic and wahy_playwright databases are refused.'
  );
  process.exit(2);
}

const FIXED_PHONE = '+201001234567';
const FIXED_LAST_ATTEMPT = new Date('2026-12-01T10:00:00.000Z');
let sequence = 0;

const oid = () => new mongoose.Types.ObjectId();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createUser(role, label) {
  sequence += 1;
  return User.create({
    name: `US-025 ${label} ${sequence}`,
    email: `us025.${label}.${Date.now()}.${sequence}@example.test`,
    phone: `+20100${String(sequence).padStart(6, '0')}`,
    whatsappPhone: role === 'student' ? FIXED_PHONE : undefined,
    password: 'Us025TestPass123!',
    role,
    ...(role === 'student' ? { age: 21, gender: 'male' } : {}),
    isActive: true,
  });
}

async function createDeliveryFixture({
  label,
  status,
  attempts = 1,
  lastError = '',
  lastAttemptAt = FIXED_LAST_ATTEMPT,
  delivery = {},
  anchorId,
  legacyReport = false,
  extraNewerReport = false,
}) {
  const student = await createUser('student', `student-${label}`);
  const sessionId = oid();
  const report = {
    student: student._id,
    memorizationScore: 9,
    tajweedScore: 8,
    surahRecited: 'Al-Mulk',
    fromAyah: 1,
    toAyah: 10,
    nextHomework: `Homework ${label}`,
    notes: `Note ${label}`,
    sentToWhatsApp: false,
  };
  report.reportVersion = legacyReport
    ? ''
    : createReportContentFingerprint({ sessionId, studentId: student._id, report });
  const reports = [report];
  if (extraNewerReport) {
    const newer = {
      student: student._id,
      memorizationScore: 10,
      tajweedScore: 9,
      surahRecited: 'An-Naba',
      fromAyah: 1,
      toAyah: 5,
      nextHomework: 'Newer homework',
      notes: 'Newer report after teacher edit',
      sentToWhatsApp: false,
    };
    newer.reportVersion = createReportContentFingerprint({ sessionId, studentId: student._id, report: newer });
    reports.push(newer);
  }
  const session = await Session.create({
    _id: sessionId,
    teacher: anchorId,
    student: student._id,
    type: 'regular',
    status: 'completed',
    scheduledAt: new Date('2026-12-01T09:00:00.000Z'),
    duration: 60,
    studentReports: reports,
  });
  const fingerprint = createReportFingerprint({
    sessionId,
    studentId: student._id,
    report,
    recipientPhone: FIXED_PHONE,
  });
  const id = `session_report_${String(sessionId)}_${String(student._id)}_${fingerprint}`;
  const record = await SessionReportDelivery.create({
    _id: id,
    session: sessionId,
    student: student._id,
    fingerprint,
    status,
    attempts,
    provider: status === 'sent' ? 'seeded-provider' : '',
    providerMessageId: '',
    lastError,
    lastAttemptAt,
    ...(status === 'sending' ? { claimToken: 'us025-claim-secret-sending-fixture' } : {}),
    ...(status === 'sent' ? { sentAt: new Date('2026-12-01T09:30:00.000Z') } : {}),
    ...delivery,
  });
  return { student, session, delivery: record, id, fingerprint, report };
}

// Mongoose starts autoIndex collection creation as soon as it connects. That
// would make a brand-new disposable database look "existing" to the safety
// guard. Preflight with a plain driver connection first; only then connect
// Mongoose and start creating collections/indexes.
async function assertFreshDatabaseBeforeMongooseConnect() {
  const preflight = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await preflight.connect();
  try {
    const databases = await preflight.db('admin').command({ listDatabases: 1, nameOnly: true });
    if ((databases.databases || []).some((entry) => entry.name === databaseName)) {
      const error = new Error(`Refusing to run: target database already exists: ${databaseName}`);
      error.code = 'DISPOSABLE_DB_EXISTS';
      throw error;
    }
  } finally {
    await preflight.close().catch(() => {});
  }
}

async function main() {
  let exitCode = 0;
  let ownsDatabase = false;
  try {
    await assertFreshDatabaseBeforeMongooseConnect();
  } catch (error) {
    console.error(error?.code === 'DISPOSABLE_DB_EXISTS'
      ? error.message
      : `Could not preflight MongoDB: ${error?.message || error}`);
    process.exitCode = error?.code === 'DISPOSABLE_DB_EXISTS' ? 2 : 1;
    return;
  }
  const connected = await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 })
    .then(() => true)
    .catch((error) => {
      console.error('Could not connect to MongoDB:', error.message);
      exitCode = 1;
      return false;
    });
  if (!connected) {
    process.exitCode = exitCode;
    return;
  }

  const originalSend = whatsapp.sendSessionReport;
  let server = null;
  let sendCalls = [];
  let sendMode = 'success';
  let sendGate = null;

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName, 'This test needs a replica set (transactions are required)');
    assert.ok(hello.isWritablePrimary, 'This test needs the replica-set primary');
    assert.equal(
      mongoose.connection.name,
      databaseName,
      'connected database name must match the validated disposable URI database'
    );

    ownsDatabase = true;
    console.log(`Connected to replica set ${hello.setName}, fresh disposable database ${databaseName}`);

    whatsapp.sendSessionReport = async (...args) => {
      sendCalls.push(args);
      if (sendGate) {
        const gate = sendGate;
        gate.entered();
        await gate.promise;
      }
      if (sendMode === 'ambiguous') {
        return {
          success: false,
          deliveryUnknown: true,
          provider: 'us025-test-provider',
          reason: 'Ambiguous test provider outcome',
        };
      }
      return {
        success: true,
        provider: 'us025-test-provider',
        data: { messages: [{ id: `us025-msg-${sendCalls.length}` }] },
      };
    };

    const admin = await createUser('admin', 'admin');
    const studentActor = await createUser('student', 'student-actor');
    const adminToken = generateAccessToken(admin);
    const studentToken = generateAccessToken(studentActor);

    const sendingStale = await createDeliveryFixture({
      label: 'sending-stale',
      status: 'sending',
      attempts: 1,
      lastAttemptAt: new Date(Date.now() - 60 * 60 * 1000),
      delivery: { claimToken: 'us025-claim-secret-stale-sending' },
      anchorId: admin._id,
    });
    const sendingFresh = await createDeliveryFixture({
      label: 'sending-fresh',
      status: 'sending',
      attempts: 1,
      lastAttemptAt: new Date(),
      delivery: { claimToken: 'us025-claim-secret-fresh-sending' },
      anchorId: admin._id,
    });
    const unknownConfirm = await createDeliveryFixture({
      label: 'unknown-confirm',
      status: 'unknown',
      attempts: 2,
      lastAttemptAt: new Date('2026-12-01T11:00:00.000Z'),
      lastError: 'provider timeout Authorization: Bearer us025-hidden-provider-token phone +201001234567 token=us025-hidden-query-token',
      anchorId: admin._id,
    });
    const unknownRetry = await createDeliveryFixture({
      label: 'unknown-retry',
      status: 'unknown',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T11:05:00.000Z'),
      lastError: 'Ambiguous provider timeout',
      anchorId: admin._id,
    });
    const unknownRace = await createDeliveryFixture({
      label: 'unknown-race',
      status: 'unknown',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T11:10:00.000Z'),
      lastError: 'Conflicting admin decision race fixture',
      anchorId: admin._id,
    });
    const unknownAuditFail = await createDeliveryFixture({
      label: 'unknown-audit-fail',
      status: 'unknown',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T11:15:00.000Z'),
      lastError: 'Audit rollback confirm fixture',
      anchorId: admin._id,
    });
    const failedRetry = await createDeliveryFixture({
      label: 'failed-retry',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:00:00.000Z'),
      lastError: 'WhatsApp rejected recipient',
      anchorId: admin._id,
    });
    const failedRace = await createDeliveryFixture({
      label: 'failed-race',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:05:00.000Z'),
      lastError: 'Overlapping retry fixture',
      anchorId: admin._id,
    });
    const failedAuditFail = await createDeliveryFixture({
      label: 'failed-audit-fail',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:10:00.000Z'),
      lastError: 'Temporary manual retry failure fixture',
      anchorId: admin._id,
    });
    const failedEditRace = await createDeliveryFixture({
      label: 'failed-edit-race',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:15:00.000Z'),
      lastError: 'Report edited during retry claim fixture',
      anchorId: admin._id,
    });
    const failedLegacy = await createDeliveryFixture({
      label: 'failed-legacy',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:20:00.000Z'),
      lastError: 'Legacy versionless report marker fixture',
      anchorId: admin._id,
      legacyReport: true,
      extraNewerReport: true,
    });
    const sent = await createDeliveryFixture({
      label: 'sent',
      status: 'sent',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T09:30:00.000Z'),
      anchorId: admin._id,
    });

    const fixtures = [
      sendingStale,
      sendingFresh,
      unknownConfirm,
      unknownRetry,
      unknownRace,
      unknownAuditFail,
      failedRetry,
      failedRace,
      failedAuditFail,
      failedEditRace,
      failedLegacy,
      sent,
    ];

    const app = express();
    app.use(express.json());
    app.use('/api/admin/report-deliveries', adminReportDeliveriesRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    async function api(method, urlPath, { token, body } = {}) {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const response = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { parsed = null; }
      return { status: response.status, body: parsed, text };
    }

    const readDelivery = (fixture) => SessionReportDelivery.findById(fixture.id).lean();
    const auditRefFor = (fixture) => createSessionReportDeliveryAuditRef(fixture.id);
    const auditsFor = (fixture) => AdminAuditLog.find({
      entityType: 'session-report-delivery',
      entityId: auditRefFor(fixture),
    }).lean();
    const assertNoLeak = (label, payload, fixtureList = fixtures) => {
      const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
      for (const fixture of fixtureList) {
        assert.equal(text.includes(fixture.fingerprint), false, `${label}: leaked stored fingerprint`);
        assert.equal(text.includes(fixture.id), false, `${label}: leaked raw internal delivery id`);
      }
      assert.equal(text.includes('claimToken'), false, `${label}: leaked claimToken key`);
      assert.equal(text.includes('fingerprint'), false, `${label}: leaked fingerprint key`);
      assert.equal(text.includes(FIXED_PHONE), false, `${label}: leaked recipient phone`);
    };

    const tokensByInternalId = new Map();
    const tokenFor = (fixture) => {
      const token = tokensByInternalId.get(fixture.id);
      if (!token) throw new Error('Token not found for fixture');
      return token;
    };

    // ── 1. Authorization: no token / student token are refused before any read or write.
    const noToken = await api('GET', '/api/admin/report-deliveries');
    assert.equal(noToken.status, 401, noToken.text);
    const studentList = await api('GET', '/api/admin/report-deliveries', { token: studentToken });
    assert.equal(studentList.status, 403, studentList.text);
    const studentAction = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent('any-token')}/confirm-delivered`, {
      token: studentToken,
      body: { reason: 'Non-admin must not confirm deliveries' },
    });
    assert.equal(studentAction.status, 403, studentAction.text);
    assert.equal((await readDelivery(unknownConfirm)).status, 'unknown');
    assert.equal(await auditsFor(unknownConfirm).then((rows) => rows.length), 0);

    // ── 2. Admin listing: attention states only, opaque tokens, redacted, filtered and bounded; read-only.
    const listResponse = await api('GET', '/api/admin/report-deliveries', { token: adminToken });
    assert.equal(listResponse.status, 200, listResponse.text);
    assert.equal(listResponse.body.success, true);
    assert.equal(listResponse.body.deliveries.length, 11);
    assert.deepEqual(listResponse.body.counts, { sending: 2, unknown: 4, failed: 5, total: 11 });
    assert.deepEqual(listResponse.body.pagination, { page: 1, limit: 25, total: 11, pages: 1, hasMore: false });
    assertNoLeak('listing', listResponse.body);
    assert.equal(listResponse.text.includes('us025-hidden-provider-token'), false);
    assert.equal(listResponse.text.includes('us025-hidden-query-token'), false);
    assert.equal(listResponse.text.includes('us025-claim-secret-stale-sending'), false);
    assert.equal(listResponse.text.includes('us025-claim-secret-fresh-sending'), false);

    for (const row of listResponse.body.deliveries) {
      assert.equal(Object.prototype.hasOwnProperty.call(row, 'id'), false);
      assert.match(row.token, /^srd1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      const internalId = decodeSessionReportDeliveryToken(row.token);
      assert.equal(tokensByInternalId.has(internalId), false);
      tokensByInternalId.set(internalId, row.token);
    }
    assert.equal(tokensByInternalId.has(sent.id), false);
    assert.equal(tokensByInternalId.size, 11);

    const rowFor = (fixture) => listResponse.body.deliveries.find((row) => row.token === tokenFor(fixture));
    const unknownRow = rowFor(unknownConfirm);
    assert.ok(unknownRow, 'unknown delivery must be listed');
    assert.equal(unknownRow.status, 'unknown');
    assert.equal(unknownRow.attempts, 2);
    assert.equal(unknownRow.session.id, String(unknownConfirm.session._id));
    assert.equal(unknownRow.session.status, 'completed');
    assert.equal(unknownRow.student.id, String(unknownConfirm.student._id));
    assert.equal(unknownRow.student.name, unknownConfirm.student.name);
    assert.ok(unknownRow.createdAt);
    assert.ok(unknownRow.lastAttemptAt);
    assert.match(unknownRow.lastError, /\[REDACTED/);
    assert.deepEqual(unknownRow.actions, {
      canRetry: true,
      retryRequiresDuplicateConfirmation: true,
      canConfirmDelivered: true,
      canRecoverStale: false,
      recoverStaleRequiresDuplicateConfirmation: false,
    });

    const sendingStaleRow = rowFor(sendingStale);
    assert.equal(sendingStaleRow.status, 'sending');
    assert.equal(sendingStaleRow.staleClaim, true);
    assert.equal(sendingStaleRow.claimInFlight, false);
    assert.equal(sendingStaleRow.actions.canRecoverStale, true);
    assert.equal(sendingStaleRow.actions.recoverStaleRequiresDuplicateConfirmation, true);
    const sendingFreshRow = rowFor(sendingFresh);
    assert.equal(sendingFreshRow.status, 'sending');
    assert.equal(sendingFreshRow.staleClaim, false);
    assert.equal(sendingFreshRow.claimInFlight, true);
    assert.equal(sendingFreshRow.actions.canRecoverStale, false);

    // Tampered tokens and raw internal ids are rejected with no writes or sends.
    const validParts = tokenFor(unknownRetry).split('.');
    const tamperedToken = `${validParts[0]}.${validParts[1]}.${validParts[2]}.${validParts[3][0] === 'A' ? 'B' : 'A'}${validParts[3].slice(1)}`;
    const tamperedResponse = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tamperedToken)}/retry`, {
      token: adminToken,
      body: { reason: 'Tampered token must be rejected' },
    });
    assert.equal(tamperedResponse.status, 400, tamperedResponse.text);
    assert.equal(tamperedResponse.body.code, 'INVALID_DELIVERY_TOKEN');
    const rawIdResponse = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(unknownRetry.id)}/retry`, {
      token: adminToken,
      body: { reason: 'Raw internal id must be rejected' },
    });
    assert.equal(rawIdResponse.status, 400, rawIdResponse.text);
    assert.equal(rawIdResponse.body.code, 'INVALID_DELIVERY_TOKEN');

    const failedPage = await api('GET', '/api/admin/report-deliveries?status=failed&limit=2&page=2', { token: adminToken });
    assert.equal(failedPage.status, 200, failedPage.text);
    assert.equal(failedPage.body.deliveries.length, 2);
    assert.ok(failedPage.body.deliveries.every((row) => row.status === 'failed'));
    assert.deepEqual(failedPage.body.pagination, { page: 2, limit: 2, total: 5, pages: 3, hasMore: true });
    assert.deepEqual(failedPage.body.filters, { statuses: ['failed'], sessionId: null, studentId: null });
    assert.deepEqual(failedPage.body.counts, { sending: 2, unknown: 4, failed: 5, total: 11 });
    assertNoLeak('failed page', failedPage.body);

    const bySession = await api('GET', `/api/admin/report-deliveries?session=${String(unknownRetry.session._id)}`, { token: adminToken });
    assert.equal(bySession.status, 200, bySession.text);
    assert.equal(bySession.body.deliveries.length, 1);
    assert.equal(decodeSessionReportDeliveryToken(bySession.body.deliveries[0].token), unknownRetry.id);
    assert.deepEqual(bySession.body.counts, { sending: 0, unknown: 1, failed: 0, total: 1 });

    const byStudent = await api('GET', `/api/admin/report-deliveries?student=${String(failedRetry.student._id)}`, { token: adminToken });
    assert.equal(byStudent.status, 200, byStudent.text);
    assert.equal(byStudent.body.deliveries.length, 1);
    assert.equal(decodeSessionReportDeliveryToken(byStudent.body.deliveries[0].token), failedRetry.id);

    for (const [query, code] of [
      ['status=sent', 'INVALID_DELIVERY_STATUS'],
      ['limit=101', 'INVALID_PAGINATION'],
      ['page=0', 'INVALID_PAGINATION'],
      ['session=not-an-object-id', 'INVALID_SESSION_ID'],
      ['student=123456789012', 'INVALID_STUDENT_ID'],
    ]) {
      const invalid = await api('GET', `/api/admin/report-deliveries?${query}`, { token: adminToken });
      assert.equal(invalid.status, 400, `${query}: ${invalid.text}`);
      assert.equal(invalid.body.code, code, query);
    }

    // Listing never claimed, settled or sent anything.
    assert.equal((await readDelivery(sendingStale)).status, 'sending', 'listing must not rewrite stale sending claims');
    assert.equal((await readDelivery(sendingFresh)).status, 'sending');
    assert.equal((await readDelivery(unknownConfirm)).status, 'unknown');
    assert.equal((await readDelivery(unknownRetry)).status, 'unknown');
    assert.equal((await readDelivery(failedRetry)).status, 'failed');
    assert.equal(sendCalls.length, 0);
    assert.equal(await AdminAuditLog.countDocuments({ entityType: 'session-report-delivery' }), 0);

    // ── 3. Failed delivery: audited manual retry sends once, updates marker/__v, refuses repeats.
    const retryFailed = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedRetry))}/retry`, {
      token: adminToken,
      body: { reason: 'Provider outage resolved; admin approved resend' },
    });
    assert.equal(retryFailed.status, 200, retryFailed.text);
    assert.equal(retryFailed.body.success, true);
    assert.equal(retryFailed.body.action, 'retry');
    assert.equal(retryFailed.body.previousStatus, 'failed');
    assert.equal(retryFailed.body.newStatus, 'sent');
    assert.equal(retryFailed.body.delivery.status, 'sent');
    assert.equal(retryFailed.body.delivery.attempts, 2);
    assert.equal(retryFailed.body.delivery.provider, 'us025-test-provider');
    assert.equal(retryFailed.body.reportMarkedDelivered, true);
    assert.ok(Array.isArray(retryFailed.body.auditIds) && retryFailed.body.auditIds.length === 2);
    assert.equal(decodeSessionReportDeliveryToken(retryFailed.body.delivery.token), failedRetry.id);
    assertNoLeak('retry response', retryFailed.body);
    assert.equal(sendCalls.length, 1);
    assert.equal(sendCalls[0][3], FIXED_PHONE, 'retry should resolve the same recipient phone used for the fingerprint');
    assert.equal(sendCalls[0][2].surahRecited, 'Al-Mulk');
    assert.equal(sendCalls[0][2].notes, 'Note failed-retry');

    const failedAfter = await readDelivery(failedRetry);
    assert.equal(failedAfter.status, 'sent');
    assert.equal(failedAfter.attempts, 2);
    assert.equal(failedAfter.claimToken, undefined);
    assert.equal(failedAfter.provider, 'us025-test-provider');
    assert.equal(failedAfter.providerMessageId, 'us025-msg-1');
    assert.ok(failedAfter.sentAt instanceof Date);
    const failedSessionAfter = await Session.findById(failedRetry.session._id).lean();
    assert.equal(failedSessionAfter.__v, 1, 'admin marker update must match the normal route __v increment');
    assert.equal(failedSessionAfter.studentReports[0].sentToWhatsApp, true);
    assert.ok(failedSessionAfter.studentReports[0].sentAt instanceof Date);

    const retryAudits = await auditsFor(failedRetry);
    assert.equal(retryAudits.length, 2);
    const retryStarted = retryAudits.find((entry) => entry.action === 'report-delivery.manual-retry-started');
    const retrySettled = retryAudits.find((entry) => entry.action === 'report-delivery.manual-retry-settled');
    assert.ok(retryStarted && retrySettled);
    for (const entry of [retryStarted, retrySettled]) {
      assert.equal(String(entry.actor), String(admin._id));
      assert.ok(entry.createdAt instanceof Date);
      assert.equal(entry.reason, 'Provider outage resolved; admin approved resend');
      assert.equal(entry.entityId, auditRefFor(failedRetry));
      assert.equal(entry.metadata.deliveryRef, auditRefFor(failedRetry));
      assertNoLeak('retry audit', entry);
    }
    assert.equal(retryStarted.before.status, 'failed');
    assert.equal(retryStarted.after.status, 'sending');
    assert.equal(retryStarted.metadata.previousStatus, 'failed');
    assert.equal(retryStarted.metadata.newStatus, 'sending');
    assert.equal(retryStarted.metadata.duplicateRiskConfirmed, false);
    assert.equal(retrySettled.before.status, 'sending');
    assert.equal(retrySettled.after.status, 'sent');
    assert.equal(retrySettled.metadata.previousStatus, 'failed');
    assert.equal(retrySettled.metadata.newStatus, 'sent');
    assert.equal(retrySettled.metadata.reportMarkedDelivered, true);

    const repeatRetry = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedRetry))}/retry`, {
      token: adminToken,
      body: { reason: 'Repeated click after the delivery was confirmed sent' },
    });
    assert.equal(repeatRetry.status, 409, repeatRetry.text);
    assert.equal(repeatRetry.body.code, 'DELIVERY_ALREADY_SENT');
    assert.equal(sendCalls.length, 1, 'repeat retry of a sent delivery must not send again');
    assert.equal((await auditsFor(failedRetry)).length, 2);

    const sendingRetry = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingFresh))}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting to retry a delivery that is still sending' },
    });
    assert.equal(sendingRetry.status, 409, sendingRetry.text);
    assert.equal(sendingRetry.body.code, 'DELIVERY_IN_FLIGHT');
    assert.equal(sendCalls.length, 1);

    // ── 4. Unknown delivery: unsafe retry refused; explicit confirmed retry audited.
    const unsafeUnknown = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRetry))}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting a resend without accepting duplicate risk' },
    });
    assert.equal(unsafeUnknown.status, 400, unsafeUnknown.text);
    assert.equal(unsafeUnknown.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    const stringFlagUnknown = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRetry))}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting a resend with a non-boolean confirmation', confirmPossibleDuplicate: 'true' },
    });
    assert.equal(stringFlagUnknown.status, 400, stringFlagUnknown.text);
    assert.equal(stringFlagUnknown.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    const missingReason = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRetry))}/retry`, {
      token: adminToken,
      body: { confirmPossibleDuplicate: true },
    });
    assert.equal(missingReason.status, 400, missingReason.text);
    assert.equal(missingReason.body.code, 'REASON_REQUIRED');
    const failedNoReason = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedAuditFail))}/retry`, {
      token: adminToken,
      body: {},
    });
    assert.equal(failedNoReason.status, 400, failedNoReason.text);
    assert.equal(failedNoReason.body.code, 'REASON_REQUIRED');
    assert.equal(sendCalls.length, 1);
    const unknownStill = await readDelivery(unknownRetry);
    assert.equal(unknownStill.status, 'unknown');
    assert.equal(unknownStill.attempts, 1);
    assert.equal((await auditsFor(unknownRetry)).length, 0);

    sendMode = 'ambiguous';
    const explicitUnknownRetry = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRetry))}/retry`, {
      token: adminToken,
      body: {
        reason: 'Recipient asked for another copy; duplicate risk accepted',
        confirmPossibleDuplicate: true,
      },
    });
    assert.equal(explicitUnknownRetry.status, 200, explicitUnknownRetry.text);
    assert.equal(explicitUnknownRetry.body.previousStatus, 'unknown');
    assert.equal(explicitUnknownRetry.body.newStatus, 'unknown');
    assert.equal(explicitUnknownRetry.body.delivery.status, 'unknown');
    assert.equal(explicitUnknownRetry.body.delivery.attempts, 2);
    assert.equal(sendCalls.length, 2);
    assertNoLeak('unknown retry response', explicitUnknownRetry.body);

    const unknownAfterAmbiguous = await readDelivery(unknownRetry);
    assert.equal(unknownAfterAmbiguous.status, 'unknown');
    assert.equal(unknownAfterAmbiguous.attempts, 2);
    assert.equal(unknownAfterAmbiguous.claimToken, undefined);
    const unknownAudits = await auditsFor(unknownRetry);
    assert.equal(unknownAudits.length, 2);
    const unknownStarted = unknownAudits.find((entry) => entry.action === 'report-delivery.manual-retry-started');
    const unknownSettled = unknownAudits.find((entry) => entry.action === 'report-delivery.manual-retry-settled');
    assert.ok(unknownStarted && unknownSettled);
    assert.equal(unknownStarted.metadata.duplicateRiskConfirmed, true);
    assert.equal(unknownStarted.metadata.previousStatus, 'unknown');
    assert.equal(unknownSettled.after.status, 'unknown');
    assert.equal(unknownSettled.metadata.duplicateRiskConfirmed, true);
    assert.equal(String(unknownStarted.actor), String(admin._id));

    const refusedAfterAmbiguous = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRetry))}/retry`, {
      token: adminToken,
      body: { reason: 'Retrying ambiguous outcome without confirmation' },
    });
    assert.equal(refusedAfterAmbiguous.status, 400, refusedAfterAmbiguous.text);
    assert.equal(refusedAfterAmbiguous.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    assert.equal(sendCalls.length, 2);

    sendMode = 'success';
    const confirmedUnknownRetry = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRetry))}/retry`, {
      token: adminToken,
      body: {
        reason: 'Recipient explicitly confirmed the first message never arrived',
        confirmPossibleDuplicate: true,
      },
    });
    assert.equal(confirmedUnknownRetry.status, 200, confirmedUnknownRetry.text);
    assert.equal(confirmedUnknownRetry.body.previousStatus, 'unknown');
    assert.equal(confirmedUnknownRetry.body.newStatus, 'sent');
    assert.equal(confirmedUnknownRetry.body.delivery.status, 'sent');
    assert.equal(confirmedUnknownRetry.body.delivery.attempts, 3);
    assert.equal(sendCalls.length, 3);
    assert.equal((await readDelivery(unknownRetry)).status, 'sent');
    assert.equal((await Session.findById(unknownRetry.session._id).lean()).__v, 1);
    assert.equal((await auditsFor(unknownRetry)).length, 4);

    // ── 5. Unknown delivery: explicit confirm-delivered is audited and never calls WhatsApp.
    const confirmResponse = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownConfirm))}/confirm-delivered`, {
      token: adminToken,
      body: { reason: 'Guardian confirmed the report was received' },
    });
    assert.equal(confirmResponse.status, 200, confirmResponse.text);
    assert.equal(confirmResponse.body.success, true);
    assert.equal(confirmResponse.body.action, 'confirm-delivered');
    assert.equal(confirmResponse.body.previousStatus, 'unknown');
    assert.equal(confirmResponse.body.newStatus, 'sent');
    assert.equal(confirmResponse.body.delivery.status, 'sent');
    assert.equal(confirmResponse.body.delivery.attempts, 2);
    assert.ok(confirmResponse.body.delivery.sentAt);
    assertNoLeak('confirm response', confirmResponse.body);
    assert.equal(sendCalls.length, 3, 'confirm-delivered must never send a WhatsApp message');

    const confirmedDoc = await readDelivery(unknownConfirm);
    assert.equal(confirmedDoc.status, 'sent');
    assert.equal(confirmedDoc.attempts, 2, 'manual confirmation must not increment attempts');
    assert.ok(confirmedDoc.sentAt instanceof Date);
    const confirmedSession = await Session.findById(unknownConfirm.session._id).lean();
    assert.equal(confirmedSession.__v, 1);
    assert.equal(confirmedSession.studentReports[0].sentToWhatsApp, true);
    const confirmAudit = (await auditsFor(unknownConfirm)).find((entry) => entry.action === 'report-delivery.confirm-delivered');
    assert.ok(confirmAudit);
    assert.equal(String(confirmAudit.actor), String(admin._id));
    assert.ok(confirmAudit.createdAt instanceof Date);
    assert.equal(confirmAudit.before.status, 'unknown');
    assert.equal(confirmAudit.after.status, 'sent');
    assert.equal(confirmAudit.metadata.previousStatus, 'unknown');
    assert.equal(confirmAudit.metadata.newStatus, 'sent');
    assert.equal(confirmAudit.metadata.manualConfirmation, true);
    assert.equal(confirmAudit.reason, 'Guardian confirmed the report was received');
    assertNoLeak('confirm audit', confirmAudit);

    const repeatConfirm = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownConfirm))}/confirm-delivered`, {
      token: adminToken,
      body: { reason: 'Repeated confirmation after delivery was already marked sent' },
    });
    assert.equal(repeatConfirm.status, 409, repeatConfirm.text);
    assert.equal(repeatConfirm.body.code, 'DELIVERY_ALREADY_SENT');
    assert.equal((await auditsFor(unknownConfirm)).length, 1);
    const retryConfirmed = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownConfirm))}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting to resend after manual confirmation' },
    });
    assert.equal(retryConfirmed.status, 409, retryConfirmed.text);
    assert.equal(retryConfirmed.body.code, 'DELIVERY_ALREADY_SENT');
    assert.equal(sendCalls.length, 3);

    // ── 6. Stale sending recovery: fresh sending refused; stale recovery -> unknown (audited, no send), then confirm works.
    const freshRecover = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingFresh))}/recover-stale`, {
      token: adminToken,
      body: { reason: 'Premature stale recovery attempt', confirmPossibleDuplicate: true },
    });
    assert.equal(freshRecover.status, 409, freshRecover.text);
    assert.equal(freshRecover.body.code, 'DELIVERY_NOT_STALE');

    const unconfirmedRecover = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingStale))}/recover-stale`, {
      token: adminToken,
      body: { reason: 'Stale recovery without duplicate-risk acknowledgement' },
    });
    assert.equal(unconfirmedRecover.status, 400, unconfirmedRecover.text);
    assert.equal(unconfirmedRecover.body.code, 'STALE_RECOVERY_CONFIRMATION_REQUIRED');
    const stringRecover = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingStale))}/recover-stale`, {
      token: adminToken,
      body: { reason: 'Stale recovery with string confirmation', confirmPossibleDuplicate: 'true' },
    });
    assert.equal(stringRecover.status, 400, stringRecover.text);
    assert.equal(stringRecover.body.code, 'STALE_RECOVERY_CONFIRMATION_REQUIRED');

    const staleRecovered = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingStale))}/recover-stale`, {
      token: adminToken,
      body: {
        reason: 'Provider dashboard checked; stale claim must be moved to unknown',
        confirmPossibleDuplicate: true,
      },
    });
    assert.equal(staleRecovered.status, 200, staleRecovered.text);
    assert.equal(staleRecovered.body.action, 'recover-stale');
    assert.equal(staleRecovered.body.previousStatus, 'sending');
    assert.equal(staleRecovered.body.newStatus, 'unknown');
    assert.equal(staleRecovered.body.delivery.status, 'unknown');
    assert.equal(staleRecovered.body.delivery.attempts, 1);
    assert.equal(sendCalls.length, 3, 'stale recovery must never call the provider');
    assertNoLeak('stale recovery response', staleRecovered.body);
    const staleRecoveredDoc = await readDelivery(sendingStale);
    assert.equal(staleRecoveredDoc.status, 'unknown');
    assert.equal(staleRecoveredDoc.attempts, 1);
    assert.equal(staleRecoveredDoc.claimToken, undefined);
    assert.match(staleRecoveredDoc.lastError, /stale in-flight window/);
    const staleAudit = (await auditsFor(sendingStale)).find((entry) => entry.action === 'report-delivery.stale-recovered');
    assert.ok(staleAudit);
    assert.equal(staleAudit.before.status, 'sending');
    assert.equal(staleAudit.after.status, 'unknown');
    assert.equal(staleAudit.metadata.previousStatus, 'sending');
    assert.equal(staleAudit.metadata.newStatus, 'unknown');
    assert.equal(staleAudit.metadata.duplicateRiskConfirmed, true);
    assert.equal(String(staleAudit.actor), String(admin._id));
    assert.ok(staleAudit.createdAt instanceof Date);
    assertNoLeak('stale recovery audit', staleAudit);

    const retryRecoveredWithoutFlag = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingStale))}/retry`, {
      token: adminToken,
      body: { reason: 'Trying unknown retry without explicit confirmation' },
    });
    assert.equal(retryRecoveredWithoutFlag.status, 400, retryRecoveredWithoutFlag.text);
    assert.equal(retryRecoveredWithoutFlag.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    assert.equal(sendCalls.length, 3);

    const confirmRecovered = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(sendingStale))}/confirm-delivered`, {
      token: adminToken,
      body: { reason: 'Recipient confirmed receipt of the original report' },
    });
    assert.equal(confirmRecovered.status, 200, confirmRecovered.text);
    assert.equal(confirmRecovered.body.newStatus, 'sent');
    assert.equal(confirmRecovered.body.delivery.attempts, 1);
    assert.equal((await readDelivery(sendingStale)).status, 'sent');
    const recoveredSession = await Session.findById(sendingStale.session._id).lean();
    assert.equal(recoveredSession.__v, 1);
    assert.equal(recoveredSession.studentReports[0].sentToWhatsApp, true);
    assert.equal(sendCalls.length, 3);
    assert.equal((await auditsFor(sendingStale)).length, 2);

    // ── 7. Report edit during retry claim: re-check after claim aborts with 409 + audit, no send.
    const originalFindOneAndUpdate = SessionReportDelivery.findOneAndUpdate;
    let editRaceArmed = false;
    SessionReportDelivery.findOneAndUpdate = async function wrappedFindOneAndUpdate(filter, update, options) {
      const result = await originalFindOneAndUpdate.call(this, filter, update, options);
      if (editRaceArmed && result && String(filter?._id) === String(failedEditRace.id)) {
        editRaceArmed = false;
        await Session.updateOne(
          { _id: failedEditRace.session._id },
          {
            $set: {
              'studentReports.0.notes': 'Edited by teacher while admin retry claimed',
              'studentReports.0.reportVersion': 'teacher-edited-version-after-claim',
            },
            $inc: { __v: 1 },
          }
        );
      }
      return result;
    };
    let editRaceResponse;
    try {
      editRaceArmed = true;
      editRaceResponse = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedEditRace))}/retry`, {
        token: adminToken,
        body: { reason: 'Retry while teacher edits the report after pre-resolution' },
      });
    } finally {
      SessionReportDelivery.findOneAndUpdate = originalFindOneAndUpdate;
      editRaceArmed = false;
    }
    assert.equal(editRaceResponse.status, 409, editRaceResponse.text);
    assert.equal(editRaceResponse.body.code, 'DELIVERY_SOURCE_MISMATCH');
    assert.equal(sendCalls.length, 3, 'superseded report must never reach the provider');
    const editRaceDoc = await readDelivery(failedEditRace);
    assert.equal(editRaceDoc.status, 'failed');
    assert.equal(editRaceDoc.attempts, 1);
    assert.equal(editRaceDoc.claimToken, undefined);
    assert.equal(editRaceDoc.lastError, 'Report edited during retry claim fixture');
    const editRaceSession = await Session.findById(failedEditRace.session._id).lean();
    assert.equal(editRaceSession.studentReports[0].sentToWhatsApp, false);
    assert.equal(editRaceSession.studentReports[0].notes, 'Edited by teacher while admin retry claimed');
    const editRaceAudits = await auditsFor(failedEditRace);
    assert.equal(editRaceAudits.length, 2);
    const editStarted = editRaceAudits.find((entry) => entry.action === 'report-delivery.manual-retry-started');
    const editAborted = editRaceAudits.find((entry) => entry.action === 'report-delivery.manual-retry-aborted');
    assert.ok(editStarted && editAborted);
    assert.equal(editRaceAudits.some((entry) => entry.action === 'report-delivery.manual-retry-settled'), false);
    assert.equal(editAborted.before.status, 'sending');
    assert.equal(editAborted.after.status, 'failed');
    assert.equal(editAborted.metadata.rejection, 'DELIVERY_SOURCE_MISMATCH');
    assert.equal(editAborted.metadata.newStatus, 'failed');
    assert.equal(String(editAborted.actor), String(admin._id));
    assertNoLeak('edit race audit', editAborted);

    // ── 8. Truly overlapping Promise.all retry race: one atomic claim, one provider send, one 409.
    let releaseGate;
    let signalEntered;
    const gatePromise = new Promise((resolve) => { releaseGate = resolve; });
    const entered = new Promise((resolve) => { signalEntered = resolve; });
    sendGate = { promise: gatePromise, entered: signalEntered };
    const sendsBeforeRace = sendCalls.length;
    const overlappingRetries = Promise.all([
      api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedRace))}/retry`, {
        token: adminToken,
        body: { reason: 'Overlapping retry request A' },
      }),
      api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedRace))}/retry`, {
        token: adminToken,
        body: { reason: 'Overlapping retry request B' },
      }),
    ]);
    await Promise.race([
      entered,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for overlapping retry send')), 5000)),
    ]);
    await sleep(150);
    releaseGate();
    const raceResults = await overlappingRetries;
    sendGate = null;
    const raceSuccesses = raceResults.filter((result) => result.status === 200);
    const raceRefusals = raceResults.filter((result) => result.status === 409);
    assert.equal(raceSuccesses.length, 1, JSON.stringify(raceResults.map((result) => ({ status: result.status, body: result.body }))));
    assert.equal(raceRefusals.length, 1, JSON.stringify(raceResults.map((result) => ({ status: result.status, body: result.body }))));
    assert.ok(
      ['DELIVERY_IN_FLIGHT', 'DELIVERY_STATE_CONFLICT', 'DELIVERY_ALREADY_SENT'].includes(raceRefusals[0].body?.code),
      JSON.stringify(raceRefusals[0].body)
    );
    assert.equal(raceSuccesses[0].body.newStatus, 'sent');
    assert.equal(sendCalls.length, sendsBeforeRace + 1, 'overlapping retries must call the WhatsApp sender exactly once');
    const raceDocAfter = await readDelivery(failedRace);
    assert.equal(raceDocAfter.status, 'sent');
    assert.equal(raceDocAfter.attempts, 2);
    assert.equal((await auditsFor(failedRace)).length, 2);
    assert.equal((await Session.findById(failedRace.session._id).lean()).__v, 1);

    // ── 9. Overlapping confirm-delivered vs retry on the same unknown: exactly one decision wins coherently.
    const sendsBeforeDecisionRace = sendCalls.length;
    const [confirmRaceResult, retryRaceResult] = await Promise.all([
      api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRace))}/confirm-delivered`, {
        token: adminToken,
        body: { reason: 'Concurrent confirm-delivered decision' },
      }),
      api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownRace))}/retry`, {
        token: adminToken,
        body: { reason: 'Concurrent explicit retry decision', confirmPossibleDuplicate: true },
      }),
    ]);
    const decisionStatuses = [confirmRaceResult.status, retryRaceResult.status].sort((a, b) => a - b);
    assert.deepEqual(decisionStatuses, [200, 409], JSON.stringify({ confirm: confirmRaceResult.body, retry: retryRaceResult.body }));
    const confirmWon = confirmRaceResult.status === 200;
    const decisionLoser = confirmWon ? retryRaceResult : confirmRaceResult;
    assert.ok(
      ['DELIVERY_ALREADY_SENT', 'DELIVERY_IN_FLIGHT', 'DELIVERY_STATE_CONFLICT'].includes(decisionLoser.body?.code),
      JSON.stringify(decisionLoser.body)
    );
    const unknownRaceAfter = await readDelivery(unknownRace);
    assert.equal(unknownRaceAfter.status, 'sent');
    const decisionAudits = await auditsFor(unknownRace);
    const decisionActions = decisionAudits.map((entry) => entry.action).sort();
    if (confirmWon) {
      assert.equal(unknownRaceAfter.attempts, 1);
      assert.equal(sendCalls.length, sendsBeforeDecisionRace, 'confirm winning the race must not send');
      assert.deepEqual(decisionActions, ['report-delivery.confirm-delivered']);
    } else {
      assert.equal(retryRaceResult.body.newStatus, 'sent');
      assert.equal(unknownRaceAfter.attempts, 2);
      assert.equal(sendCalls.length, sendsBeforeDecisionRace + 1, 'retry winning the race must send exactly once');
      assert.deepEqual(decisionActions, ['report-delivery.manual-retry-settled', 'report-delivery.manual-retry-started'].sort());
    }
    assert.equal((await Session.findById(unknownRace.session._id).lean()).__v, 1);

    // ── 10. Injected audit failure on real rs0: transactions roll back claim/confirm + marker with no send.
    const originalAuditCreate = AdminAuditLog.create;
    AdminAuditLog.create = async () => { throw new Error('US-025 injected rs0 audit outage'); };
    try {
      const sendsBeforeAuditFailure = sendCalls.length;
      const failedAuditRetry = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedAuditFail))}/retry`, {
        token: adminToken,
        body: { reason: 'Retry that must roll back when audit insert fails' },
      });
      assert.equal(failedAuditRetry.status, 500, failedAuditRetry.text);
      assert.equal(failedAuditRetry.body.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(sendCalls.length, sendsBeforeAuditFailure, 'audit failure must prevent any provider send');
      const failedAuditDoc = await readDelivery(failedAuditFail);
      assert.equal(failedAuditDoc.status, 'failed');
      assert.equal(failedAuditDoc.attempts, 1);
      assert.ok(!failedAuditDoc.claimToken);
      assert.equal(failedAuditDoc.lastError, 'Temporary manual retry failure fixture');
      const failedAuditSession = await Session.findById(failedAuditFail.session._id).lean();
      assert.equal(failedAuditSession.__v, 0);
      assert.equal(failedAuditSession.studentReports[0].sentToWhatsApp, false);
      assert.equal((await auditsFor(failedAuditFail)).length, 0);

      const confirmAuditFailure = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(unknownAuditFail))}/confirm-delivered`, {
        token: adminToken,
        body: { reason: 'Confirmation that must roll back when audit insert fails' },
      });
      assert.equal(confirmAuditFailure.status, 500, confirmAuditFailure.text);
      assert.equal(confirmAuditFailure.body.code, 'AUDIT_LOG_REQUIRED');
      assert.equal(sendCalls.length, sendsBeforeAuditFailure);
      const unknownAuditDoc = await readDelivery(unknownAuditFail);
      assert.equal(unknownAuditDoc.status, 'unknown');
      assert.equal(unknownAuditDoc.attempts, 1);
      assert.equal(unknownAuditDoc.sentAt, undefined);
      const unknownAuditSession = await Session.findById(unknownAuditFail.session._id).lean();
      assert.equal(unknownAuditSession.__v, 0);
      assert.equal(unknownAuditSession.studentReports[0].sentToWhatsApp, false);
      assert.equal((await auditsFor(unknownAuditFail)).length, 0);
    } finally {
      AdminAuditLog.create = originalAuditCreate;
    }

    // ── 11. Legacy versionless marker update touches only the versionless row, never a newer versioned row.
    const legacySessionBefore = await Session.findById(failedLegacy.session._id).lean();
    assert.equal(legacySessionBefore.__v, 0);
    assert.equal(legacySessionBefore.studentReports.length, 2);
    assert.equal(legacySessionBefore.studentReports[0].reportVersion, '');
    assert.ok(legacySessionBefore.studentReports[1].reportVersion);

    const sendsBeforeLegacy = sendCalls.length;
    const legacyRetry = await api('POST', `/api/admin/report-deliveries/${encodeURIComponent(tokenFor(failedLegacy))}/retry`, {
      token: adminToken,
      body: { reason: 'Resend approved for legacy versionless report row' },
    });
    assert.equal(legacyRetry.status, 200, legacyRetry.text);
    assert.equal(legacyRetry.body.newStatus, 'sent');
    assert.equal(legacyRetry.body.reportMarkedDelivered, true);
    assert.equal(sendCalls.length, sendsBeforeLegacy + 1);
    assert.equal(sendCalls[sendCalls.length - 1][2].notes, 'Note failed-legacy');
    const legacySessionAfter = await Session.findById(failedLegacy.session._id).lean();
    assert.equal(legacySessionAfter.__v, 1);
    assert.equal(legacySessionAfter.studentReports[0].reportVersion, '', 'legacy row must not be rewritten to a new version');
    assert.equal(legacySessionAfter.studentReports[0].sentToWhatsApp, true);
    assert.ok(legacySessionAfter.studentReports[0].sentAt instanceof Date);
    assert.equal(legacySessionAfter.studentReports[1].reportVersion, legacySessionBefore.studentReports[1].reportVersion);
    assert.equal(legacySessionAfter.studentReports[1].sentToWhatsApp, false, 'legacy marker update must not overwrite a newer report row');
    assert.equal(legacySessionAfter.studentReports[1].sentAt, undefined);

    // ── 12. Final read-only listing: only remaining attention rows, unchanged by the listing itself.
    const sendsBeforeFinalList = sendCalls.length;
    const finalList = await api('GET', '/api/admin/report-deliveries', { token: adminToken });
    assert.equal(finalList.status, 200, finalList.text);
    assert.deepEqual(finalList.body.counts, { sending: 1, unknown: 1, failed: 2, total: 4 });
    assert.equal(finalList.body.deliveries.length, 4);
    assertNoLeak('final listing', finalList.body);
    const finalTokens = new Map(finalList.body.deliveries.map((row) => [decodeSessionReportDeliveryToken(row.token), row]));
    assert.ok(finalTokens.has(sendingFresh.id));
    assert.ok(finalTokens.has(unknownAuditFail.id));
    assert.ok(finalTokens.has(failedAuditFail.id));
    assert.ok(finalTokens.has(failedEditRace.id));
    assert.equal(finalTokens.has(sent.id), false);
    assert.equal(finalTokens.get(sendingFresh.id).status, 'sending');
    assert.equal(finalTokens.get(sendingFresh.id).actions.canRecoverStale, false);
    assert.equal(finalTokens.get(unknownAuditFail.id).status, 'unknown');
    assert.equal(finalTokens.get(failedAuditFail.id).status, 'failed');
    assert.equal(finalTokens.get(failedEditRace.id).status, 'failed');
    assert.equal(sendCalls.length, sendsBeforeFinalList);

    console.log('PASS scenario 1 — admin authorization (401/403), opaque encrypted tokens, tamper rejection and redacted/filtered/bounded read-only listing');
    console.log('PASS scenario 2 — unknown retry confirmation, audited failed/unknown retries, overlapping Promise.all retry + confirm-vs-retry races, repeat/duplicate guards and marker __v increments');
    console.log('PASS scenario 3 — report-edit-vs-retry re-check aborts with 409 + aborted audit (no send/stale content); real transaction audit rollback leaves no claim/confirm/marker changes');
    console.log('PASS scenario 4 — stale sending recovery is explicit/audited/no-send; legacy versionless marker guard never overwrites a newer versioned report row');
  } catch (error) {
    console.error('RS0 US-025 TEST FAILED:', error?.stack || error?.message || error);
    exitCode = 1;
  } finally {
    whatsapp.sendSessionReport = originalSend;
    if (server) {
      await new Promise((resolve) => server.close(resolve)).catch(() => {});
    }
    try {
      if (ownsDatabase && mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName) {
        await mongoose.connection.dropDatabase();
      }
    } catch (error) {
      console.error('Could not drop disposable test database:', error?.message || error);
    }
    await mongoose.disconnect().catch(() => {});
    process.exitCode = exitCode;
  }
}

main();
