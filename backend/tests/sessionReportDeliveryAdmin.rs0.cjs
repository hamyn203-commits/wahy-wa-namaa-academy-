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
 *     "mongodb://127.0.0.1:27017/wahy_report_delivery_admin_test_<unique>?replicaSet=rs0&directConnection=true"
 *   RS0_TEST_MONGODB_URI=... node backend/tests/sessionReportDeliveryAdmin.rs0.cjs
 *
 * Safety: the database name must contain test/e2e/playwright, `wahy_playwright`
 * is always refused, the server must be a writable replica-set primary, no
 * `.env` is read, the WhatsApp provider is stubbed (no external sends), and
 * ONLY this script's validated disposable database is dropped at the end.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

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

const uri = process.argv[2] || process.env.RS0_TEST_MONGODB_URI || '';
const databaseName = decodeURIComponent(String(uri).split('?')[0].split('/').pop() || '');
if (
  !uri
  || !/^mongodb(\+srv)?:\/\//i.test(uri)
  || !/^[A-Za-z0-9_-]{1,63}$/.test(databaseName)
  || !/(test|e2e|playwright)/i.test(databaseName)
  || /^wahy_playwright$/i.test(databaseName)
) {
  console.error(
    'Refusing to run: pass a disposable test database URI whose name contains test/e2e/playwright (never wahy_playwright).'
  );
  process.exit(2);
}

const FIXED_PHONE = '+201001234567';
const FIXED_LAST_ATTEMPT = new Date('2026-12-01T10:00:00.000Z');
let sequence = 0;

const oid = () => new mongoose.Types.ObjectId();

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
  report.reportVersion = createReportContentFingerprint({
    sessionId,
    studentId: student._id,
    report,
  });
  const session = await Session.create({
    _id: sessionId,
    teacher: anchorId,
    student: student._id,
    type: 'regular',
    status: 'completed',
    scheduledAt: new Date('2026-12-01T09:00:00.000Z'),
    duration: 60,
    studentReports: [report],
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

async function main() {
  let exitCode = 0;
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
    assert.equal(
      mongoose.connection.name,
      databaseName,
      'connected database name must match the validated disposable URI database'
    );
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName, 'This test needs a replica set (transactions are required)');
    assert.ok(hello.isWritablePrimary, 'This test needs the replica-set primary');
    console.log(`Connected to replica set ${hello.setName}, disposable database ${databaseName}`);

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

    // Real users/tokens: protect() verifies the live DB principal, authorize('admin') gates every route.
    const admin = await createUser('admin', 'admin');
    const studentActor = await createUser('student', 'student-actor');
    const adminToken = generateAccessToken(admin);
    const studentToken = generateAccessToken(studentActor);

    const sending = await createDeliveryFixture({
      label: 'sending',
      status: 'sending',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T09:00:00.000Z'),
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
    const failedRetry = await createDeliveryFixture({
      label: 'failed-retry',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:00:00.000Z'),
      lastError: 'WhatsApp rejected recipient',
      anchorId: admin._id,
    });
    const failedConcurrent = await createDeliveryFixture({
      label: 'failed-concurrent',
      status: 'failed',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T10:10:00.000Z'),
      lastError: 'Temporary provider outage',
      anchorId: admin._id,
    });
    const sent = await createDeliveryFixture({
      label: 'sent',
      status: 'sent',
      attempts: 1,
      lastAttemptAt: new Date('2026-12-01T09:30:00.000Z'),
      anchorId: admin._id,
    });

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

    async function readDelivery(fixture) {
      return SessionReportDelivery.findById(fixture.id).lean();
    }

    async function waitForSendCallCount(expected, timeoutMs = 5000) {
      const startedAt = Date.now();
      while (sendCalls.length < expected) {
        if (Date.now() - startedAt > timeoutMs) {
          throw new Error(`Timed out waiting for WhatsApp send call ${expected}; got ${sendCalls.length}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }

    // ── 1. Authorization: no token / student token are refused before any read or write.
    const noToken = await api('GET', '/api/admin/report-deliveries');
    assert.equal(noToken.status, 401, noToken.text);
    const studentList = await api('GET', '/api/admin/report-deliveries', { token: studentToken });
    assert.equal(studentList.status, 403, studentList.text);
    const studentAction = await api('POST', `/api/admin/report-deliveries/${unknownConfirm.id}/confirm-delivered`, {
      token: studentToken,
      body: { reason: 'Non-admin must not confirm deliveries' },
    });
    assert.equal(studentAction.status, 403, studentAction.text);
    assert.equal((await readDelivery(unknownConfirm)).status, 'unknown');
    assert.equal(await AdminAuditLog.countDocuments({ entityId: unknownConfirm.id }), 0);

    // ── 2. Admin listing: attention states only, redacted, filtered and bounded; read-only.
    const listResponse = await api('GET', '/api/admin/report-deliveries', { token: adminToken });
    assert.equal(listResponse.status, 200, listResponse.text);
    assert.equal(listResponse.body.success, true);
    assert.equal(listResponse.body.deliveries.length, 5);
    assert.deepEqual(listResponse.body.counts, { sending: 1, unknown: 2, failed: 2, total: 5 });
    assert.deepEqual(listResponse.body.pagination, { page: 1, limit: 25, total: 5, pages: 1, hasMore: false });
    assert.equal(listResponse.body.deliveries.some((row) => row.id === sent.id), false);
    assert.equal(listResponse.text.includes('claimToken'), false);
    assert.equal(listResponse.text.includes('fingerprint'), false);
    assert.equal(listResponse.text.includes('us025-hidden-provider-token'), false);
    assert.equal(listResponse.text.includes('us025-hidden-query-token'), false);
    assert.equal(listResponse.text.includes('us025-claim-secret-sending-fixture'), false);
    assert.equal(listResponse.text.includes(FIXED_PHONE), false);

    const unknownRow = listResponse.body.deliveries.find((row) => row.id === unknownConfirm.id);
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
    assert.equal(Object.prototype.hasOwnProperty.call(unknownRow, 'claimToken'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(unknownRow, 'fingerprint'), false);
    assert.deepEqual(unknownRow.actions, {
      canRetry: true,
      retryRequiresDuplicateConfirmation: true,
      canConfirmDelivered: true,
    });

    const sendingRow = listResponse.body.deliveries.find((row) => row.id === sending.id);
    assert.equal(sendingRow.status, 'sending');
    assert.equal(sendingRow.staleClaim, true);
    assert.equal(sendingRow.claimInFlight, false);

    const failedPage = await api('GET', '/api/admin/report-deliveries?status=failed&limit=1&page=2', { token: adminToken });
    assert.equal(failedPage.status, 200, failedPage.text);
    assert.equal(failedPage.body.deliveries.length, 1);
    assert.equal(failedPage.body.deliveries[0].status, 'failed');
    assert.deepEqual(failedPage.body.pagination, { page: 2, limit: 1, total: 2, pages: 2, hasMore: false });
    assert.deepEqual(failedPage.body.filters, { statuses: ['failed'], sessionId: null, studentId: null });
    assert.deepEqual(failedPage.body.counts, { sending: 1, unknown: 2, failed: 2, total: 5 });

    const bySession = await api('GET', `/api/admin/report-deliveries?session=${String(unknownRetry.session._id)}`, { token: adminToken });
    assert.equal(bySession.status, 200, bySession.text);
    assert.equal(bySession.body.deliveries.length, 1);
    assert.equal(bySession.body.deliveries[0].id, unknownRetry.id);
    assert.deepEqual(bySession.body.counts, { sending: 0, unknown: 1, failed: 0, total: 1 });

    const byStudent = await api('GET', `/api/admin/report-deliveries?student=${String(failedRetry.student._id)}`, { token: adminToken });
    assert.equal(byStudent.status, 200, byStudent.text);
    assert.equal(byStudent.body.deliveries.length, 1);
    assert.equal(byStudent.body.deliveries[0].id, failedRetry.id);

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
    assert.equal((await readDelivery(sending)).status, 'sending', 'listing must not rewrite stale sending claims');
    assert.equal((await readDelivery(unknownConfirm)).status, 'unknown');
    assert.equal((await readDelivery(unknownRetry)).status, 'unknown');
    assert.equal((await readDelivery(failedRetry)).status, 'failed');
    assert.equal(sendCalls.length, 0);
    assert.equal(await AdminAuditLog.countDocuments({ entityType: 'session-report-delivery' }), 0);

    // ── 3. Unknown delivery: automatic/unsafe retry is refused and nothing is sent or audited.
    const unsafeUnknown = await api('POST', `/api/admin/report-deliveries/${unknownRetry.id}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting a resend without accepting duplicate risk' },
    });
    assert.equal(unsafeUnknown.status, 400, unsafeUnknown.text);
    assert.equal(unsafeUnknown.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    const stringFlagUnknown = await api('POST', `/api/admin/report-deliveries/${unknownRetry.id}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting a resend with a non-boolean confirmation', confirmPossibleDuplicate: 'true' },
    });
    assert.equal(stringFlagUnknown.status, 400, stringFlagUnknown.text);
    assert.equal(stringFlagUnknown.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    const missingReason = await api('POST', `/api/admin/report-deliveries/${unknownRetry.id}/retry`, {
      token: adminToken,
      body: { confirmPossibleDuplicate: true },
    });
    assert.equal(missingReason.status, 400, missingReason.text);
    assert.equal(missingReason.body.code, 'REASON_REQUIRED');
    const failedNoReason = await api('POST', `/api/admin/report-deliveries/${failedRetry.id}/retry`, {
      token: adminToken,
      body: {},
    });
    assert.equal(failedNoReason.status, 400, failedNoReason.text);
    assert.equal(failedNoReason.body.code, 'REASON_REQUIRED');
    assert.equal(sendCalls.length, 0);
    const unknownStill = await readDelivery(unknownRetry);
    assert.equal(unknownStill.status, 'unknown');
    assert.equal(unknownStill.attempts, 1);
    assert.equal(await AdminAuditLog.countDocuments({ entityId: unknownRetry.id }), 0);

    // ── 4. Failed delivery: audited manual retry sends once, updates the report marker, refuses repeats.
    const retryFailed = await api('POST', `/api/admin/report-deliveries/${failedRetry.id}/retry`, {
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
    assert.equal(failedSessionAfter.studentReports[0].sentToWhatsApp, true);
    assert.ok(failedSessionAfter.studentReports[0].sentAt instanceof Date);

    const retryAudits = await AdminAuditLog.find({ entityType: 'session-report-delivery', entityId: failedRetry.id }).lean();
    assert.equal(retryAudits.length, 2);
    const retryStarted = retryAudits.find((entry) => entry.action === 'report-delivery.manual-retry-started');
    const retrySettled = retryAudits.find((entry) => entry.action === 'report-delivery.manual-retry-settled');
    assert.ok(retryStarted && retrySettled);
    for (const entry of [retryStarted, retrySettled]) {
      assert.equal(String(entry.actor), String(admin._id));
      assert.ok(entry.createdAt instanceof Date);
      assert.equal(entry.reason, 'Provider outage resolved; admin approved resend');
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

    const repeatRetry = await api('POST', `/api/admin/report-deliveries/${failedRetry.id}/retry`, {
      token: adminToken,
      body: { reason: 'Repeated click after the delivery was confirmed sent' },
    });
    assert.equal(repeatRetry.status, 409, repeatRetry.text);
    assert.equal(repeatRetry.body.code, 'DELIVERY_ALREADY_SENT');
    assert.equal(sendCalls.length, 1, 'repeat retry of a sent delivery must not send again');
    assert.equal(await AdminAuditLog.countDocuments({ entityId: failedRetry.id }), 2);

    const sendingRetry = await api('POST', `/api/admin/report-deliveries/${sending.id}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting to retry a delivery that is still sending' },
    });
    assert.equal(sendingRetry.status, 409, sendingRetry.text);
    assert.equal(sendingRetry.body.code, 'DELIVERY_IN_FLIGHT');
    assert.equal(sendCalls.length, 1);

    // ── 5. Unknown delivery: explicit confirm-delivered is audited and never calls WhatsApp.
    const confirmResponse = await api('POST', `/api/admin/report-deliveries/${unknownConfirm.id}/confirm-delivered`, {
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
    assert.equal(sendCalls.length, 1, 'confirm-delivered must never send a WhatsApp message');

    const confirmedDoc = await readDelivery(unknownConfirm);
    assert.equal(confirmedDoc.status, 'sent');
    assert.equal(confirmedDoc.attempts, 2, 'manual confirmation must not increment attempts');
    assert.ok(confirmedDoc.sentAt instanceof Date);
    const confirmedSession = await Session.findById(unknownConfirm.session._id).lean();
    assert.equal(confirmedSession.studentReports[0].sentToWhatsApp, true);
    const confirmAudit = await AdminAuditLog.findOne({
      entityType: 'session-report-delivery',
      entityId: unknownConfirm.id,
      action: 'report-delivery.confirm-delivered',
    }).lean();
    assert.ok(confirmAudit);
    assert.equal(String(confirmAudit.actor), String(admin._id));
    assert.ok(confirmAudit.createdAt instanceof Date);
    assert.equal(confirmAudit.before.status, 'unknown');
    assert.equal(confirmAudit.after.status, 'sent');
    assert.equal(confirmAudit.metadata.previousStatus, 'unknown');
    assert.equal(confirmAudit.metadata.newStatus, 'sent');
    assert.equal(confirmAudit.metadata.manualConfirmation, true);
    assert.equal(confirmAudit.reason, 'Guardian confirmed the report was received');

    const repeatConfirm = await api('POST', `/api/admin/report-deliveries/${unknownConfirm.id}/confirm-delivered`, {
      token: adminToken,
      body: { reason: 'Repeated confirmation after delivery was already marked sent' },
    });
    assert.equal(repeatConfirm.status, 409, repeatConfirm.text);
    assert.equal(repeatConfirm.body.code, 'DELIVERY_ALREADY_SENT');
    assert.equal(await AdminAuditLog.countDocuments({ entityId: unknownConfirm.id }), 1);
    const retryConfirmed = await api('POST', `/api/admin/report-deliveries/${unknownConfirm.id}/retry`, {
      token: adminToken,
      body: { reason: 'Attempting to resend after manual confirmation' },
    });
    assert.equal(retryConfirmed.status, 409, retryConfirmed.text);
    assert.equal(retryConfirmed.body.code, 'DELIVERY_ALREADY_SENT');
    assert.equal(sendCalls.length, 1);

    // ── 6. Unknown delivery: explicit duplicate-risk-confirmed retry is audited; ambiguity remains unknown.
    sendMode = 'ambiguous';
    const explicitUnknownRetry = await api('POST', `/api/admin/report-deliveries/${unknownRetry.id}/retry`, {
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

    const unknownAfterAmbiguous = await readDelivery(unknownRetry);
    assert.equal(unknownAfterAmbiguous.status, 'unknown');
    assert.equal(unknownAfterAmbiguous.attempts, 2);
    assert.equal(unknownAfterAmbiguous.claimToken, undefined);
    const unknownAudits = await AdminAuditLog.find({ entityType: 'session-report-delivery', entityId: unknownRetry.id }).lean();
    assert.equal(unknownAudits.length, 2);
    const unknownStarted = unknownAudits.find((entry) => entry.action === 'report-delivery.manual-retry-started');
    const unknownSettled = unknownAudits.find((entry) => entry.action === 'report-delivery.manual-retry-settled');
    assert.ok(unknownStarted && unknownSettled);
    assert.equal(unknownStarted.metadata.duplicateRiskConfirmed, true);
    assert.equal(unknownStarted.metadata.previousStatus, 'unknown');
    assert.equal(unknownSettled.after.status, 'unknown');
    assert.equal(unknownSettled.metadata.duplicateRiskConfirmed, true);
    assert.equal(String(unknownStarted.actor), String(admin._id));

    const refusedAfterAmbiguous = await api('POST', `/api/admin/report-deliveries/${unknownRetry.id}/retry`, {
      token: adminToken,
      body: { reason: 'Retrying ambiguous outcome without confirmation' },
    });
    assert.equal(refusedAfterAmbiguous.status, 400, refusedAfterAmbiguous.text);
    assert.equal(refusedAfterAmbiguous.body.code, 'UNKNOWN_RETRY_CONFIRMATION_REQUIRED');
    assert.equal(sendCalls.length, 2);

    sendMode = 'success';
    const confirmedUnknownRetry = await api('POST', `/api/admin/report-deliveries/${unknownRetry.id}/retry`, {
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
    assert.equal(await AdminAuditLog.countDocuments({ entityId: unknownRetry.id }), 4);

    // ── 7. Concurrent manual retries: one atomic claim, one provider send, second request refused.
    let releaseGate;
    let signalEntered;
    const gatePromise = new Promise((resolve) => { releaseGate = resolve; });
    const entered = new Promise((resolve) => { signalEntered = resolve; });
    sendGate = { promise: gatePromise, entered: signalEntered };

    const firstRetryPromise = api('POST', `/api/admin/report-deliveries/${failedConcurrent.id}/retry`, {
      token: adminToken,
      body: { reason: 'Concurrent manual retry request A' },
    });
    await Promise.race([
      entered,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for the first send to start')), 5000)),
    ]);
    const secondRetry = await api('POST', `/api/admin/report-deliveries/${failedConcurrent.id}/retry`, {
      token: adminToken,
      body: { reason: 'Concurrent manual retry request B' },
    });
    assert.equal(secondRetry.status, 409, secondRetry.text);
    assert.equal(secondRetry.body.code, 'DELIVERY_IN_FLIGHT');
    releaseGate();
    const firstRetry = await firstRetryPromise;
    sendGate = null;
    assert.equal(firstRetry.status, 200, firstRetry.text);
    assert.equal(firstRetry.body.newStatus, 'sent');
    assert.equal(sendCalls.length, 4, 'concurrent retries must call the WhatsApp sender exactly once');

    const concurrentAfter = await readDelivery(failedConcurrent);
    assert.equal(concurrentAfter.status, 'sent');
    assert.equal(concurrentAfter.attempts, 2);
    assert.equal(await AdminAuditLog.countDocuments({ entityId: failedConcurrent.id }), 2);

    // ── 8. Final read-only listing leaves only the untouched in-flight sending record in the attention queue.
    const sendsBeforeFinalList = sendCalls.length;
    const finalList = await api('GET', '/api/admin/report-deliveries', { token: adminToken });
    assert.equal(finalList.status, 200, finalList.text);
    assert.equal(finalList.body.deliveries.length, 1);
    assert.equal(finalList.body.deliveries[0].id, sending.id);
    assert.equal(finalList.body.deliveries[0].status, 'sending');
    assert.deepEqual(finalList.body.counts, { sending: 1, unknown: 0, failed: 0, total: 1 });
    assert.equal(sendCalls.length, sendsBeforeFinalList);

    console.log('PASS scenario 1 — admin authorization (401/403) and redacted, filtered, bounded listing of sending/unknown/failed records (sent excluded, listing read-only)');
    console.log('PASS scenario 2 — unknown retry refused without explicit duplicate confirmation; failed manual retry audited and repeat/concurrent retries never double-send');
    console.log('PASS scenario 3 — manual confirm-delivered and confirmed unknown retry are audited with actor, action, timestamp and previous/new status; report markers updated');
  } catch (error) {
    console.error('RS0 US-025 TEST FAILED:', error?.stack || error?.message || error);
    exitCode = 1;
  } finally {
    whatsapp.sendSessionReport = originalSend;
    if (server) {
      await new Promise((resolve) => server.close(resolve)).catch(() => {});
    }
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName) {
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
