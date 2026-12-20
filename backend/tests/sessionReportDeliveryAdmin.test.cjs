'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const SessionReportDelivery = require('../models/SessionReportDelivery');
const Session = require('../models/Session');
const User = require('../models/User');
const AdminAuditLog = require('../models/AdminAuditLog');
const scheduler = require('../services/scheduler');
const whatsapp = require('../services/whatsapp');
const {
  createReportContentFingerprint,
  createReportFingerprint,
} = require('../services/sessionReportDelivery');
const {
  ADMIN_DELIVERY_STATUSES,
  AUDIT_ACTIONS,
  confirmSessionReportDeliveryManually,
  listSessionReportDeliveries,
  retrySessionReportDeliveryManually,
  sanitizeDeliveryError,
} = require('../services/sessionReportDeliveryAdmin');

const PHONE = '+201001234567';
const ADMIN_ID = new mongoose.Types.ObjectId();
const oid = () => new mongoose.Types.ObjectId();
const clone = (value) => {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof mongoose.Types.ObjectId || typeof value.toHexString === 'function') {
    return new mongoose.Types.ObjectId(String(value));
  }
  if (Array.isArray(value)) return value.map(clone);
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = clone(item);
  return out;
};

function chain(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

function listChain(rows) {
  let sortSpec = null;
  let skipCount = 0;
  let limitCount = null;
  const q = {
    sort(spec) { sortSpec = spec; return q; },
    skip(count) { skipCount = Number(count) || 0; return q; },
    limit(count) { limitCount = Number(count); return q; },
    lean() {
      let out = rows.map(clone);
      if (sortSpec) {
        const entries = Object.entries(sortSpec);
        out.sort((left, right) => {
          for (const [key, direction] of entries) {
            const a = left[key];
            const b = right[key];
            let cmp = 0;
            if (a instanceof Date || b instanceof Date) cmp = new Date(a || 0).getTime() - new Date(b || 0).getTime();
            else if (typeof a === 'number' && typeof b === 'number') cmp = a - b;
            else cmp = String(a ?? '').localeCompare(String(b ?? ''));
            if (cmp !== 0) return cmp * (direction < 0 ? -1 : 1);
          }
          return 0;
        });
      }
      if (skipCount) out = out.slice(skipCount);
      if (limitCount !== null) out = out.slice(0, limitCount);
      return Promise.resolve(out);
    },
  };
  return q;
}

function matchesFilter(document, filter) {
  if (!document) return false;
  return Object.entries(filter || {}).every(([key, condition]) => {
    const actual = document[key];
    if (condition && typeof condition === 'object' && !(condition instanceof Date)
      && !condition._bsontype && ('$in' in condition || '$ne' in condition || '$lt' in condition || '$exists' in condition)) {
      if (Array.isArray(condition.$in) && !condition.$in.some((entry) => String(entry) === String(actual))) return false;
      if ('$ne' in condition && String(actual) === String(condition.$ne)) return false;
      if ('$lt' in condition && !(new Date(actual).getTime() < new Date(condition.$lt).getTime())) return false;
      if ('$exists' in condition && ((actual !== undefined) !== Boolean(condition.$exists))) return false;
      return true;
    }
    return String(actual) === String(condition);
  });
}

function applyUpdate(document, update) {
  for (const [key, value] of Object.entries(update.$set || {})) document[key] = clone(value);
  for (const [key, value] of Object.entries(update.$inc || {})) {
    document[key] = Number(document[key] || 0) + Number(value);
  }
  for (const key of Object.keys(update.$unset || {})) delete document[key];
  document.updatedAt = new Date();
}

function reportFor(studentId, overrides = {}) {
  return {
    student: studentId,
    memorizationScore: 9,
    tajweedScore: 8,
    surahRecited: 'Al-Mulk',
    fromAyah: 1,
    toAyah: 10,
    nextHomework: 'Review verses 1-10',
    notes: '',
    sentToWhatsApp: false,
    ...overrides,
  };
}

function makeDeliveryFixture({
  label = 'fixture',
  status = 'failed',
  attempts = 1,
  lastError = '',
  lastAttemptAt = new Date('2026-12-01T10:05:00.000Z'),
  sentToWhatsApp = false,
  withReport = true,
  deliveryOverrides = {},
  reportOverrides = {},
} = {}) {
  const studentId = oid();
  const sessionId = oid();
  const reportEntry = reportFor(studentId, { sentToWhatsApp, ...reportOverrides });
  reportEntry.reportVersion = createReportContentFingerprint({ sessionId, studentId, report: reportEntry });
  const fingerprint = createReportFingerprint({
    sessionId,
    studentId,
    report: reportEntry,
    recipientPhone: PHONE,
  });
  const deliveryId = `session_report_${String(sessionId)}_${String(studentId)}_${fingerprint}`;
  const user = {
    _id: studentId,
    name: `Student ${label}`,
    email: `${label}@example.test`,
    phone: PHONE,
    whatsappPhone: '',
    role: 'student',
    isActive: true,
  };
  const session = {
    _id: sessionId,
    status: 'completed',
    type: 'regular',
    scheduledAt: new Date('2026-12-01T09:00:00.000Z'),
    studentReports: withReport ? [reportEntry] : [],
  };
  const delivery = {
    _id: deliveryId,
    session: sessionId,
    student: studentId,
    fingerprint,
    status,
    attempts,
    provider: '',
    providerMessageId: '',
    lastError,
    lastAttemptAt,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:05:00.000Z'),
    ...(status === 'sending' ? { claimToken: 'claim-token-secret-123' } : {}),
    ...(status === 'sent' ? { sentAt: new Date('2026-12-01T10:06:00.000Z'), provider: 'test-provider' } : {}),
    ...deliveryOverrides,
  };
  return { studentId, sessionId, reportEntry, fingerprint, deliveryId, user, session, delivery };
}

function installWorld(t, fixtures, { auditFail = false, sendHandler, phone = PHONE } = {}) {
  const deliveries = new Map();
  const users = new Map();
  const sessions = new Map();
  for (const fixture of fixtures) {
    deliveries.set(String(fixture.delivery._id), {
      provider: '',
      providerMessageId: '',
      claimToken: '',
      lastError: '',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      updatedAt: new Date('2026-12-01T10:05:00.000Z'),
      ...clone(fixture.delivery),
    });
    users.set(String(fixture.user._id), clone(fixture.user));
    sessions.set(String(fixture.session._id), clone(fixture.session));
  }
  const state = {
    sends: [],
    audits: [],
    sessionUpdates: [],
    sessionUpdateCalls: 0,
    auditCreates: 0,
    findOneAndUpdateCalls: 0,
    deliveryUpdateCalls: 0,
    auditFail,
    phone,
    sendHandler: sendHandler || (async () => ({
      success: true,
      provider: 'test-provider',
      data: { messages: [{ id: 'msg-1' }] },
    })),
  };
  const originals = {
    deliveryFindById: SessionReportDelivery.findById,
    deliveryFind: SessionReportDelivery.find,
    deliveryCountDocuments: SessionReportDelivery.countDocuments,
    deliveryFindOneAndUpdate: SessionReportDelivery.findOneAndUpdate,
    deliveryUpdateOne: SessionReportDelivery.updateOne,
    sessionFindById: Session.findById,
    sessionFind: Session.find,
    sessionUpdateOne: Session.updateOne,
    userFindById: User.findById,
    userFind: User.find,
    auditCreate: AdminAuditLog.create,
    resolvePhone: scheduler.resolveGuardianOrStudentPhone,
    sendSessionReport: whatsapp.sendSessionReport,
  };
  t.after(() => {
    SessionReportDelivery.findById = originals.deliveryFindById;
    SessionReportDelivery.find = originals.deliveryFind;
    SessionReportDelivery.countDocuments = originals.deliveryCountDocuments;
    SessionReportDelivery.findOneAndUpdate = originals.deliveryFindOneAndUpdate;
    SessionReportDelivery.updateOne = originals.deliveryUpdateOne;
    Session.findById = originals.sessionFindById;
    Session.find = originals.sessionFind;
    Session.updateOne = originals.sessionUpdateOne;
    User.findById = originals.userFindById;
    User.find = originals.userFind;
    AdminAuditLog.create = originals.auditCreate;
    scheduler.resolveGuardianOrStudentPhone = originals.resolvePhone;
    whatsapp.sendSessionReport = originals.sendSessionReport;
  });

  SessionReportDelivery.findById = (id) => chain(
    deliveries.has(String(id)) ? clone(deliveries.get(String(id))) : null
  );
  SessionReportDelivery.find = (filter) => listChain(
    [...deliveries.values()].filter((document) => matchesFilter(document, filter))
  );
  SessionReportDelivery.countDocuments = async (filter) => (
    [...deliveries.values()].filter((document) => matchesFilter(document, filter)).length
  );
  SessionReportDelivery.findOneAndUpdate = async (filter, update) => {
    state.findOneAndUpdateCalls += 1;
    const document = [...deliveries.values()].find((entry) => matchesFilter(entry, filter));
    if (!document) return null;
    applyUpdate(document, update);
    return clone(document);
  };
  SessionReportDelivery.updateOne = async (filter, update) => {
    state.deliveryUpdateCalls += 1;
    const document = [...deliveries.values()].find((entry) => matchesFilter(entry, filter));
    if (!document) return { modifiedCount: 0 };
    applyUpdate(document, update);
    return { modifiedCount: 1 };
  };

  Session.findById = (id) => chain(
    sessions.has(String(id)) ? clone(sessions.get(String(id))) : null
  );
  Session.find = (filter) => {
    const ids = filter?._id?.$in;
    const rows = ids
      ? [...sessions.values()].filter((entry) => ids.some((id) => String(id) === String(entry._id)))
      : [...sessions.values()];
    return chain(rows.map(clone));
  };
  Session.updateOne = async (filter, update) => {
    state.sessionUpdateCalls += 1;
    const sessionDoc = sessions.get(String(filter._id));
    if (!sessionDoc) return { modifiedCount: 0 };
    const elemMatch = filter.studentReports?.$elemMatch;
    if (!elemMatch) return { modifiedCount: 0 };
    const reports = Array.isArray(sessionDoc.studentReports) ? sessionDoc.studentReports : [];
    const index = reports.findIndex((entry) => (
      String(entry.student || '') === String(elemMatch.student || '')
      && (elemMatch.reportVersion === undefined
        || String(entry.reportVersion || '') === String(elemMatch.reportVersion || ''))
    ));
    if (index < 0) return { modifiedCount: 0 };
    for (const [path, value] of Object.entries(update.$set || {})) {
      const match = path.match(/^studentReports\.\$\.(.+)$/);
      if (match) reports[index][match[1]] = clone(value);
    }
    for (const path of Object.keys(update.$unset || {})) {
      const match = path.match(/^studentReports\.\$\.(.+)$/);
      if (match) delete reports[index][match[1]];
    }
    state.sessionUpdates.push({ filter: clone(filter), update: clone(update) });
    return { modifiedCount: 1 };
  };

  User.findById = (id) => chain(users.has(String(id)) ? clone(users.get(String(id))) : null);
  User.find = (filter) => {
    const ids = filter?._id?.$in;
    const rows = ids
      ? [...users.values()].filter((entry) => ids.some((id) => String(id) === String(entry._id)))
      : [...users.values()];
    return chain(rows.map(clone));
  };
  AdminAuditLog.create = async (payload) => {
    state.auditCreates += 1;
    if (state.auditFail) throw new Error('injected audit outage');
    const document = Array.isArray(payload) ? payload[0] : payload;
    const entry = {
      ...clone(document),
      _id: new mongoose.Types.ObjectId(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    state.audits.push(entry);
    return Array.isArray(payload) ? [entry] : entry;
  };
  scheduler.resolveGuardianOrStudentPhone = async () => state.phone;
  whatsapp.sendSessionReport = async (...args) => {
    state.sends.push(args);
    return state.sendHandler(...args);
  };

  return {
    state,
    getDelivery(id) {
      const document = deliveries.get(String(id));
      return document ? clone(document) : null;
    },
    getSession(id) {
      const document = sessions.get(String(id));
      return document ? clone(document) : null;
    },
    setAuditFail(value) { state.auditFail = value; },
    setPhone(value) { state.phone = value; },
    setSendHandler(value) { state.sendHandler = value; },
  };
}

async function rejectsWith(promise, status, code) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.status, status, error.stack);
    assert.equal(error.code, code, error.stack);
    return true;
  });
}

test('sanitizeDeliveryError redacts credentials, JWTs, token params, phone numbers and truncates', () => {
  const raw = [
    'POST failed Authorization: Bearer unknown-secret-token',
    'url https://user:pass@example.test/hook?token=query-secret-value&api_key=key_value',
    'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart',
    'recipient +201001234567 error_code=418',
  ].join(' ');
  const sanitized = sanitizeDeliveryError(raw);
  assert.match(sanitized, /\[REDACTED/);
  assert.doesNotMatch(sanitized, /unknown-secret-token|query-secret-value|key_value|signaturepart|201001234567|user:pass/);
  assert.match(sanitized, /error_code=418/);
  assert.equal(sanitizeDeliveryError(''), '');
  assert.equal(sanitizeDeliveryError(null), '');
  const truncated = sanitizeDeliveryError('x'.repeat(900));
  assert.equal(truncated.length, 501);
  assert.ok(truncated.endsWith('…'));
});

test('listSessionReportDeliveries lists attention states, counts, filters, bounded pagination and redacts tokens', async (t) => {
  const sending = makeDeliveryFixture({
    label: 'sending',
    status: 'sending',
    attempts: 1,
    lastAttemptAt: new Date('2026-12-01T09:00:00.000Z'),
    deliveryOverrides: { claimToken: 'claim-token-secret-123' },
  });
  const unknown = makeDeliveryFixture({
    label: 'unknown',
    status: 'unknown',
    attempts: 3,
    lastAttemptAt: new Date('2026-12-01T11:00:00.000Z'),
    lastError: 'provider timed out Authorization: Bearer unknown-secret-token phone +201001234567 token=query-secret-value',
  });
  const failed = makeDeliveryFixture({
    label: 'failed',
    status: 'failed',
    attempts: 2,
    lastAttemptAt: new Date('2026-12-01T10:00:00.000Z'),
    lastError: 'WhatsApp rejected recipient',
  });
  const sent = makeDeliveryFixture({ label: 'sent', status: 'sent' });
  const world = installWorld(t, [sending, unknown, failed, sent]);

  const result = await listSessionReportDeliveries({});
  assert.equal(result.deliveries.length, 3);
  assert.deepEqual(result.filters, { statuses: [...ADMIN_DELIVERY_STATUSES], sessionId: null, studentId: null });
  assert.deepEqual(result.counts, { sending: 1, unknown: 1, failed: 1, total: 3 });
  assert.deepEqual(result.pagination, { page: 1, limit: 25, total: 3, pages: 1, hasMore: false });
  assert.deepEqual(result.deliveries.map((row) => row.status), ['unknown', 'failed', 'sending']);
  assert.equal(result.deliveries.some((row) => row.id === sent.deliveryId), false);

  const byId = new Map(result.deliveries.map((row) => [row.id, row]));
  const unknownRow = byId.get(unknown.deliveryId);
  const sendingRow = byId.get(sending.deliveryId);
  const failedRow = byId.get(failed.deliveryId);

  assert.equal(unknownRow.sessionId, String(unknown.sessionId));
  assert.equal(unknownRow.studentId, String(unknown.studentId));
  assert.equal(unknownRow.session.status, 'completed');
  assert.equal(unknownRow.session.type, 'regular');
  assert.equal(unknownRow.session.scheduledAt, unknown.session.scheduledAt.toISOString());
  assert.deepEqual(unknownRow.student, { id: String(unknown.studentId), name: unknown.user.name });
  assert.equal(unknownRow.attempts, 3);
  assert.match(unknownRow.lastError, /\[REDACTED/);
  assert.doesNotMatch(unknownRow.lastError, /unknown-secret-token|query-secret-value|201001234567/);
  assert.ok(unknownRow.createdAt);
  assert.equal(unknownRow.lastAttemptAt, unknown.delivery.lastAttemptAt.toISOString());
  assert.deepEqual(unknownRow.actions, {
    canRetry: true,
    retryRequiresDuplicateConfirmation: true,
    canConfirmDelivered: true,
  });
  assert.equal(sendingRow.staleClaim, true);
  assert.equal(sendingRow.claimInFlight, false);
  assert.equal(failedRow.actions.retryRequiresDuplicateConfirmation, false);
  assert.equal(failedRow.actions.canConfirmDelivered, false);

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /claim-token-secret-123|claimToken|fingerprint|unknown-secret-token|query-secret-value|201001234567/);
  // Listing must stay read-only: no claim, no status write, no audit, no send.
  assert.equal(world.getDelivery(sending.deliveryId).status, 'sending');
  assert.equal(world.getDelivery(unknown.deliveryId).status, 'unknown');
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.auditCreates, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.state.deliveryUpdateCalls, 0);
  assert.equal(world.state.sessionUpdateCalls, 0);

  const onlyFailed = await listSessionReportDeliveries({ status: 'failed' });
  assert.deepEqual(onlyFailed.deliveries.map((row) => row.status), ['failed']);
  assert.deepEqual(onlyFailed.counts, { sending: 1, unknown: 1, failed: 1, total: 3 });
  assert.equal(onlyFailed.pagination.total, 1);

  const twoStatuses = await listSessionReportDeliveries({ status: 'unknown, failed' });
  assert.deepEqual(twoStatuses.deliveries.map((row) => row.status), ['unknown', 'failed']);
  assert.deepEqual(twoStatuses.filters.statuses, ['unknown', 'failed']);

  const scoped = await listSessionReportDeliveries({ session: String(unknown.sessionId) });
  assert.equal(scoped.deliveries.length, 1);
  assert.equal(scoped.deliveries[0].id, unknown.deliveryId);
  assert.deepEqual(scoped.counts, { sending: 0, unknown: 1, failed: 0, total: 1 });
  assert.equal(scoped.pagination.total, 1);

  const byStudent = await listSessionReportDeliveries({ student: String(failed.studentId) });
  assert.equal(byStudent.deliveries.length, 1);
  assert.equal(byStudent.deliveries[0].id, failed.deliveryId);

  const secondPage = await listSessionReportDeliveries({ page: '2', limit: '1' });
  assert.deepEqual(secondPage.deliveries.map((row) => row.status), ['failed']);
  assert.deepEqual(secondPage.pagination, { page: 2, limit: 1, total: 3, pages: 3, hasMore: true });

  await rejectsWith(listSessionReportDeliveries({ status: 'sent' }), 400, 'INVALID_DELIVERY_STATUS');
  await rejectsWith(listSessionReportDeliveries({ status: { $ne: 'sent' } }), 400, 'INVALID_DELIVERY_STATUS');
  await rejectsWith(listSessionReportDeliveries({ session: 'not-an-object-id' }), 400, 'INVALID_SESSION_ID');
  await rejectsWith(listSessionReportDeliveries({ student: '123456789012' }), 400, 'INVALID_STUDENT_ID');
  await rejectsWith(listSessionReportDeliveries({ limit: '0' }), 400, 'INVALID_PAGINATION');
  await rejectsWith(listSessionReportDeliveries({ limit: '101' }), 400, 'INVALID_PAGINATION');
  await rejectsWith(listSessionReportDeliveries({ page: '0' }), 400, 'INVALID_PAGINATION');
  await rejectsWith(listSessionReportDeliveries({ page: 'abc' }), 400, 'INVALID_PAGINATION');
});

test('unknown deliveries are refused unless confirmPossibleDuplicate is explicitly true, then retried and audited', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'unknown', status: 'unknown', attempts: 2, lastError: 'ambiguous provider result' });
  const world = installWorld(t, [fixture]);
  const id = fixture.deliveryId;
  const reason = 'Recipient confirmed nothing arrived';

  await rejectsWith(
    retrySessionReportDeliveryManually({ id, reason, actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id, reason, confirmPossibleDuplicate: 'true', actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id, reason, confirmPossibleDuplicate: false, actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.getDelivery(id).status, 'unknown');
  assert.equal(world.getDelivery(id).attempts, 2);

  const result = await retrySessionReportDeliveryManually({
    id,
    reason,
    confirmPossibleDuplicate: true,
    actorId: ADMIN_ID,
  });
  assert.equal(result.action, 'retry');
  assert.equal(result.previousStatus, 'unknown');
  assert.equal(result.newStatus, 'sent');
  assert.equal(result.delivery.status, 'sent');
  assert.equal(result.delivery.attempts, 3);
  assert.equal(world.state.sends.length, 1);
  assert.equal(world.getDelivery(id).status, 'sent');
  assert.equal(world.getDelivery(id).attempts, 3);
  assert.equal(world.getDelivery(id).claimToken, undefined);
  assert.equal(world.state.audits.length, 2);
  assert.equal(world.state.audits[0].action, AUDIT_ACTIONS.retryStarted);
  assert.equal(world.state.audits[0].metadata.previousStatus, 'unknown');
  assert.equal(world.state.audits[0].metadata.duplicateRiskConfirmed, true);
  assert.equal(world.state.audits[0].before.status, 'unknown');
  assert.equal(world.state.audits[1].action, AUDIT_ACTIONS.retrySettled);
  assert.equal(world.state.audits[1].metadata.newStatus, 'sent');
  assert.equal(world.state.audits[1].metadata.duplicateRiskConfirmed, true);
});

test('manual retry of a failed delivery sends once, audits before/after, and refuses repeat retries', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'retry-ok', status: 'failed', attempts: 1, lastError: 'temporary provider outage' });
  const world = installWorld(t, [fixture]);
  const id = fixture.deliveryId;
  const req = { user: { id: String(ADMIN_ID) }, method: 'POST', originalUrl: `/api/admin/report-deliveries/${id}/retry` };

  const result = await retrySessionReportDeliveryManually({
    id,
    reason: '  Provider outage resolved; resend approved  ',
    actorId: 'ignored-because-req-wins',
    req,
  });
  assert.equal(result.action, 'retry');
  assert.equal(result.previousStatus, 'failed');
  assert.equal(result.newStatus, 'sent');
  assert.equal(result.delivery.status, 'sent');
  assert.equal(result.delivery.attempts, 2);
  assert.equal(result.delivery.lastError, '');
  assert.equal(result.delivery.provider, 'test-provider');
  assert.equal(result.reportMarkedDelivered, true);
  assert.equal(result.auditIds.length, 2);

  assert.equal(world.state.sends.length, 1);
  const [sendSession, sendStudent, sendReport, sendPhone] = world.state.sends[0];
  assert.equal(String(sendSession._id), String(fixture.sessionId));
  assert.equal(String(sendStudent._id), String(fixture.studentId));
  assert.equal(sendReport.surahRecited, 'Al-Mulk');
  assert.equal(sendReport.memorizationScore, 9);
  assert.equal(sendPhone, PHONE);

  const record = world.getDelivery(id);
  assert.equal(record.status, 'sent');
  assert.equal(record.attempts, 2);
  assert.equal(record.claimToken, undefined);
  assert.equal(record.provider, 'test-provider');
  assert.equal(record.providerMessageId, 'msg-1');
  assert.equal(record.lastError, '');
  assert.ok(record.sentAt instanceof Date);

  const sessionDoc = world.getSession(fixture.sessionId);
  assert.equal(sessionDoc.studentReports[0].sentToWhatsApp, true);
  assert.ok(sessionDoc.studentReports[0].sentAt instanceof Date);

  assert.equal(world.state.audits.length, 2);
  const [started, settled] = world.state.audits;
  assert.equal(started.action, AUDIT_ACTIONS.retryStarted);
  assert.equal(String(started.actor), String(ADMIN_ID));
  assert.equal(started.entityType, 'session-report-delivery');
  assert.equal(started.entityId, id);
  assert.equal(started.reason, 'Provider outage resolved; resend approved');
  assert.equal(started.before.status, 'failed');
  assert.equal(started.before.attempts, 1);
  assert.equal(started.after.status, 'sending');
  assert.equal(started.after.attempts, 2);
  assert.equal(started.metadata.previousStatus, 'failed');
  assert.equal(started.metadata.newStatus, 'sending');
  assert.equal(started.metadata.duplicateRiskConfirmed, false);
  assert.ok(started.createdAt instanceof Date);
  assert.equal(started.request.method, 'POST');
  assert.equal(JSON.stringify(started).includes('claimToken'), false);

  assert.equal(settled.action, AUDIT_ACTIONS.retrySettled);
  assert.equal(settled.before.status, 'sending');
  assert.equal(settled.after.status, 'sent');
  assert.equal(settled.metadata.previousStatus, 'failed');
  assert.equal(settled.metadata.newStatus, 'sent');
  assert.equal(settled.metadata.reportMarkedDelivered, true);
  assert.ok(settled.createdAt instanceof Date);

  await rejectsWith(
    retrySessionReportDeliveryManually({ id, reason: 'Second click after success', actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  assert.equal(world.state.sends.length, 1);
  assert.equal(world.state.audits.length, 2);
  assert.equal(world.getDelivery(id).attempts, 2);
});

test('manual retry refuses sent, in-flight, already-delivered-report, mismatched and reason-less requests without sending', async (t) => {
  const sent = makeDeliveryFixture({ label: 'sent', status: 'sent' });
  const sending = makeDeliveryFixture({ label: 'sending', status: 'sending' });
  const alreadyDelivered = makeDeliveryFixture({ label: 'already-delivered', status: 'failed', sentToWhatsApp: true });
  const mismatch = makeDeliveryFixture({ label: 'mismatch', status: 'failed', withReport: false });
  const world = installWorld(t, [sent, sending, alreadyDelivered, mismatch]);
  const reason = 'Manual resend requested';

  await rejectsWith(
    retrySessionReportDeliveryManually({ id: sent.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id: sending.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_IN_FLIGHT'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id: alreadyDelivered.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'REPORT_ALREADY_DELIVERED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id: mismatch.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_SOURCE_MISMATCH'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id: mismatch.deliveryId, reason: '   ', actorId: ADMIN_ID }),
    400,
    'REASON_REQUIRED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id: mismatch.deliveryId, reason: 'x'.repeat(1001), actorId: ADMIN_ID }),
    400,
    'REASON_TOO_LONG'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ id: 'missing-delivery', reason, actorId: ADMIN_ID }),
    404,
    'DELIVERY_NOT_FOUND'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.getDelivery(sending.deliveryId).claimToken, 'claim-token-secret-123');
  assert.equal(world.getDelivery(alreadyDelivered.deliveryId).attempts, 1);
});

test('manual retry without any recipient phone is refused before claiming', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'no-phone', status: 'failed' });
  const world = installWorld(t, [fixture], { phone: null });

  await rejectsWith(
    retrySessionReportDeliveryManually({ id: fixture.deliveryId, reason: 'Manual resend requested', actorId: ADMIN_ID }),
    409,
    'DELIVERY_RECIPIENT_UNAVAILABLE'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.getDelivery(fixture.deliveryId).status, 'failed');
});

test('manual retry reuses provider semantics: definitive failure stays failed, ambiguity stays unknown and thrown errors are unknown', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'outcomes', status: 'failed', attempts: 1 });
  let nextResult = { success: false, provider: 'whatsapp-cloud', reason: 'Recipient rejected the message' };
  const world = installWorld(t, [fixture], { sendHandler: async () => nextResult });
  const id = fixture.deliveryId;
  const reason = 'Admin manual retry after provider review';

  const first = await retrySessionReportDeliveryManually({ id, reason, actorId: ADMIN_ID });
  assert.equal(first.newStatus, 'failed');
  assert.equal(first.delivery.status, 'failed');
  assert.equal(first.delivery.attempts, 2);
  assert.equal(world.getDelivery(id).lastError, 'Recipient rejected the message');
  assert.equal(world.state.audits[1].after.status, 'failed');
  assert.equal(world.state.audits[1].metadata.newStatus, 'failed');

  nextResult = { success: false, deliveryUnknown: true, provider: 'whatsapp-cloud', reason: 'Provider timeout; outcome unknown' };
  const second = await retrySessionReportDeliveryManually({ id, reason, actorId: ADMIN_ID });
  assert.equal(second.newStatus, 'unknown');
  assert.equal(second.delivery.status, 'unknown');
  assert.equal(second.delivery.attempts, 3);
  assert.equal(world.getDelivery(id).lastError, 'Provider timeout; outcome unknown');
  assert.equal(world.state.audits[3].after.status, 'unknown');

  // The newly unknown delivery cannot be retried again without explicit duplicate-risk confirmation.
  await rejectsWith(
    retrySessionReportDeliveryManually({ id, reason, actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  assert.equal(world.state.sends.length, 2);

  nextResult = { success: false, deliveryUnknown: true, reason: 'socket hang up' };
  world.setSendHandler(async () => { throw new Error('socket hang up'); });
  const third = await retrySessionReportDeliveryManually({
    id,
    reason,
    confirmPossibleDuplicate: true,
    actorId: ADMIN_ID,
  });
  assert.equal(third.newStatus, 'unknown');
  assert.equal(third.delivery.status, 'unknown');
  assert.equal(third.delivery.attempts, 4);
  assert.equal(world.state.sends.length, 3);
  assert.equal(world.state.audits[5].after.status, 'unknown');
  assert.equal(world.state.audits[5].metadata.duplicateRiskConfirmed, true);
});

test('audit failure aborts manual retry before any provider call and reverts the claim', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'audit-fail', status: 'failed', attempts: 1, lastError: 'previous error' });
  const world = installWorld(t, [fixture], { auditFail: true });

  await rejectsWith(
    retrySessionReportDeliveryManually({
      id: fixture.deliveryId,
      reason: 'Retry after verifying the provider',
      actorId: ADMIN_ID,
    }),
    500,
    'AUDIT_LOG_REQUIRED'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  const record = world.getDelivery(fixture.deliveryId);
  assert.equal(record.status, 'failed');
  assert.equal(record.attempts, 1);
  assert.equal(record.claimToken, undefined);
  assert.equal(record.lastError, 'previous error');
  assert.equal(world.state.sessionUpdateCalls, 0);
});

test('confirmSessionReportDeliveryManually marks unknown as sent without sending, audits the decision and refuses repeats', async (t) => {
  const fixture = makeDeliveryFixture({
    label: 'confirm-ok',
    status: 'unknown',
    attempts: 3,
    lastError: 'provider timeout',
    deliveryOverrides: { claimToken: 'legacy-claim-token' },
  });
  const world = installWorld(t, [fixture]);
  const id = fixture.deliveryId;

  const result = await confirmSessionReportDeliveryManually({
    id,
    reason: 'Parent confirmed the report arrived on WhatsApp',
    actorId: ADMIN_ID,
  });
  assert.equal(result.action, 'confirm-delivered');
  assert.equal(result.previousStatus, 'unknown');
  assert.equal(result.newStatus, 'sent');
  assert.equal(result.delivery.status, 'sent');
  assert.equal(result.delivery.attempts, 3);
  assert.equal(result.delivery.lastError, 'provider timeout');
  assert.ok(result.delivery.sentAt);
  assert.equal(result.reportMarkedDelivered, true);
  assert.equal(result.auditIds.length, 1);

  assert.equal(world.state.sends.length, 0);
  const record = world.getDelivery(id);
  assert.equal(record.status, 'sent');
  assert.equal(record.attempts, 3);
  assert.equal(record.claimToken, undefined);
  assert.ok(record.sentAt instanceof Date);
  const sessionDoc = world.getSession(fixture.sessionId);
  assert.equal(sessionDoc.studentReports[0].sentToWhatsApp, true);
  assert.ok(sessionDoc.studentReports[0].sentAt instanceof Date);

  assert.equal(world.state.audits.length, 1);
  const audit = world.state.audits[0];
  assert.equal(audit.action, AUDIT_ACTIONS.confirmDelivered);
  assert.equal(String(audit.actor), String(ADMIN_ID));
  assert.equal(audit.entityType, 'session-report-delivery');
  assert.equal(audit.entityId, id);
  assert.equal(audit.reason, 'Parent confirmed the report arrived on WhatsApp');
  assert.equal(audit.before.status, 'unknown');
  assert.equal(audit.before.attempts, 3);
  assert.equal(audit.after.status, 'sent');
  assert.equal(audit.after.attempts, 3);
  assert.equal(audit.metadata.previousStatus, 'unknown');
  assert.equal(audit.metadata.newStatus, 'sent');
  assert.equal(audit.metadata.manualConfirmation, true);
  assert.equal(audit.metadata.reportMarkedDelivered, true);
  assert.ok(audit.createdAt instanceof Date);

  await rejectsWith(
    confirmSessionReportDeliveryManually({ id, reason: 'Confirming twice should not duplicate', actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  assert.equal(world.state.audits.length, 1);
  assert.equal(world.state.sends.length, 0);
});

test('confirm-delivered refuses non-unknown states and missing reasons without audit entries', async (t) => {
  const failed = makeDeliveryFixture({ label: 'confirm-failed', status: 'failed' });
  const sending = makeDeliveryFixture({ label: 'confirm-sending', status: 'sending' });
  const sent = makeDeliveryFixture({ label: 'confirm-sent', status: 'sent' });
  const unknown = makeDeliveryFixture({ label: 'confirm-unknown', status: 'unknown' });
  const world = installWorld(t, [failed, sending, sent, unknown]);
  const reason = 'Manual confirmation after call';

  await rejectsWith(
    confirmSessionReportDeliveryManually({ id: failed.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_NOT_UNKNOWN'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ id: sending.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_IN_FLIGHT'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ id: sent.deliveryId, reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ id: unknown.deliveryId, reason: 'no', actorId: ADMIN_ID }),
    400,
    'REASON_REQUIRED'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ id: 'missing-delivery', reason, actorId: ADMIN_ID }),
    404,
    'DELIVERY_NOT_FOUND'
  );
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.getDelivery(unknown.deliveryId).status, 'unknown');
});

test('confirm-delivered audit failure reverts the confirmation and report marker in standalone fallback', async (t) => {
  const fixture = makeDeliveryFixture({
    label: 'confirm-audit-fail',
    status: 'unknown',
    attempts: 3,
    lastError: 'provider timeout',
    deliveryOverrides: { claimToken: 'legacy-claim-token' },
  });
  const world = installWorld(t, [fixture], { auditFail: true });

  await rejectsWith(
    confirmSessionReportDeliveryManually({
      id: fixture.deliveryId,
      reason: 'Parent confirmed receipt',
      actorId: ADMIN_ID,
    }),
    500,
    'AUDIT_LOG_REQUIRED'
  );
  const record = world.getDelivery(fixture.deliveryId);
  assert.equal(record.status, 'unknown');
  assert.equal(record.attempts, 3);
  assert.equal(record.sentAt, undefined);
  assert.equal(record.claimToken, 'legacy-claim-token');
  assert.equal(record.lastError, 'provider timeout');
  const sessionDoc = world.getSession(fixture.sessionId);
  assert.equal(sessionDoc.studentReports[0].sentToWhatsApp, false);
  assert.equal(sessionDoc.studentReports[0].sentAt, undefined);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.sends.length, 0);
});
