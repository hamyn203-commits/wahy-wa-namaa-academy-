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
  STALE_SENDING_AFTER_MS,
  createReportContentFingerprint,
  createReportFingerprint,
} = require('../services/sessionReportDelivery');
const {
  ADMIN_DELIVERY_STATUSES,
  AUDIT_ACTIONS,
  confirmSessionReportDeliveryManually,
  createSessionReportDeliveryAuditRef,
  decodeSessionReportDeliveryToken,
  encodeSessionReportDeliveryToken,
  listSessionReportDeliveries,
  recoverStaleSessionReportDeliveryManually,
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

function versionMatches(actual, expected) {
  if (expected === undefined) return true;
  if (expected && typeof expected === 'object' && Array.isArray(expected.$in)) {
    return expected.$in.some((candidate) => {
      if (candidate === null) return actual === undefined || actual === null;
      return String(actual ?? '') === String(candidate);
    });
  }
  return String(actual ?? '') === String(expected ?? '');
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
  legacyReport = false,
  extraNewerReport = false,
  deliveryOverrides = {},
  reportOverrides = {},
} = {}) {
  const studentId = oid();
  const sessionId = oid();
  const reportEntry = reportFor(studentId, { sentToWhatsApp, ...reportOverrides });
  reportEntry.reportVersion = legacyReport
    ? ''
    : createReportContentFingerprint({ sessionId, studentId, report: reportEntry });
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
  const reports = withReport ? [reportEntry] : [];
  if (withReport && extraNewerReport) {
    reports.push({
      ...reportFor(studentId, { notes: 'Newer report after teacher edit', surahRecited: 'An-Naba' }),
      reportVersion: 'newer-version-after-edit',
    });
  }
  const session = {
    _id: sessionId,
    status: 'completed',
    type: 'regular',
    scheduledAt: new Date('2026-12-01T09:00:00.000Z'),
    studentReports: reports,
    __v: 0,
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
    onClaim: null,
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
    startSession: mongoose.startSession,
  };
  const snapshot = () => ({
    deliveries: new Map([...deliveries].map(([key, value]) => [key, clone(value)])),
    sessions: new Map([...sessions].map(([key, value]) => [key, clone(value)])),
    audits: state.audits.map(clone),
    sessionUpdates: state.sessionUpdates.map(clone),
  });
  const restore = (saved) => {
    deliveries.clear();
    for (const [key, value] of saved.deliveries) deliveries.set(key, clone(value));
    sessions.clear();
    for (const [key, value] of saved.sessions) sessions.set(key, clone(value));
    state.audits = saved.audits.map(clone);
    state.sessionUpdates = saved.sessionUpdates.map(clone);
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
    mongoose.startSession = originals.startSession;
  });

  // Explicit transactional test double: every state-changing admin action runs
  // inside withTransaction and rolls the in-memory maps back when work throws.
  mongoose.startSession = async () => ({
    withTransaction: async (work) => {
      const saved = snapshot();
      try {
        return await work({ id: 'fake-transaction-session' });
      } catch (error) {
        restore(saved);
        throw error;
      }
    },
    endSession: async () => {},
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
    if (typeof state.onClaim === 'function') {
      const hook = state.onClaim;
      state.onClaim = null;
      await hook(clone(document));
    }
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
      && versionMatches(entry.reportVersion, elemMatch.reportVersion)
    ));
    if (index < 0) return { modifiedCount: 0 };
    for (const [path, value] of Object.entries(update.$set || {})) {
      const match = path.match(/^studentReports\.\$\.(.+)$/);
      if (match) reports[index][match[1]] = clone(value);
    }
    for (const [key, value] of Object.entries(update.$inc || {})) {
      sessionDoc[key] = Number(sessionDoc[key] || 0) + Number(value);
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
    updateSession(id, mutate) {
      const document = sessions.get(String(id));
      if (!document) throw new Error('fake session not found');
      mutate(document);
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

const tokenFor = (deliveryId) => encodeSessionReportDeliveryToken(deliveryId);
const auditRefFor = (deliveryId) => createSessionReportDeliveryAuditRef(deliveryId);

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

test('listSessionReportDeliveries lists attention states, counts, filters, bounded pagination and opaque redacted DTOs', async (t) => {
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

  const byInternalId = new Map();
  for (const row of result.deliveries) {
    assert.equal(typeof row.token, 'string');
    assert.match(row.token, /^srd1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.equal(Object.prototype.hasOwnProperty.call(row, 'id'), false);
    byInternalId.set(decodeSessionReportDeliveryToken(row.token), row);
  }
  assert.equal(byInternalId.has(sent.deliveryId), false);
  const unknownRow = byInternalId.get(unknown.deliveryId);
  const sendingRow = byInternalId.get(sending.deliveryId);
  const failedRow = byInternalId.get(failed.deliveryId);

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
    canRecoverStale: false,
    recoverStaleRequiresDuplicateConfirmation: false,
  });
  assert.equal(sendingRow.staleClaim, true);
  assert.equal(sendingRow.claimInFlight, false);
  assert.equal(sendingRow.actions.canRecoverStale, true);
  assert.equal(sendingRow.actions.recoverStaleRequiresDuplicateConfirmation, true);
  assert.equal(failedRow.actions.retryRequiresDuplicateConfirmation, false);
  assert.equal(failedRow.actions.canConfirmDelivered, false);

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(
    serialized,
    /claim-token-secret-123|claimToken|fingerprint|unknown-secret-token|query-secret-value|201001234567/
  );
  for (const fixture of [sending, unknown, failed]) {
    assert.equal(serialized.includes(fixture.fingerprint), false);
    assert.equal(serialized.includes(fixture.fingerprint.slice(0, 20)), false);
    assert.equal(serialized.includes(fixture.deliveryId), false);
  }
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
  assert.equal(decodeSessionReportDeliveryToken(scoped.deliveries[0].token), unknown.deliveryId);
  assert.deepEqual(scoped.counts, { sending: 0, unknown: 1, failed: 0, total: 1 });
  assert.equal(scoped.pagination.total, 1);

  const byStudent = await listSessionReportDeliveries({ student: String(failed.studentId) });
  assert.equal(byStudent.deliveries.length, 1);
  assert.equal(decodeSessionReportDeliveryToken(byStudent.deliveries[0].token), failed.deliveryId);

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

test('delivery tokens are opaque, tampered/raw ids are rejected and legacy records remain actionable', async (t) => {
  const legacy = makeDeliveryFixture({ label: 'legacy', status: 'failed', attempts: 1 });
  legacy.delivery._id = 'legacy_report_delivery_42';
  legacy.deliveryId = 'legacy_report_delivery_42';
  const world = installWorld(t, [legacy]);
  const listing = await listSessionReportDeliveries({});
  const row = listing.deliveries[0];
  assert.equal(row.token.startsWith('srd1.'), true);
  assert.equal(decodeSessionReportDeliveryToken(row.token), legacy.deliveryId);
  const serialized = JSON.stringify(listing);
  assert.equal(serialized.includes(legacy.fingerprint), false);
  assert.equal(serialized.includes('legacy_report_delivery_42'), false);

  const parts = row.token.split('.');
  const tamperedTag = `${parts[3][0] === 'A' ? 'B' : 'A'}${parts[3].slice(1)}`;
  const tampered = `${parts[0]}.${parts[1]}.${parts[2]}.${tamperedTag}`;
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tampered, reason: 'Tampered token must fail', actorId: ADMIN_ID }),
    400,
    'INVALID_DELIVERY_TOKEN'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ token: legacy.deliveryId, reason: 'Raw internal id must fail', actorId: ADMIN_ID }),
    400,
    'INVALID_DELIVERY_TOKEN'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.getDelivery(legacy.deliveryId).status, 'failed');

  const result = await retrySessionReportDeliveryManually({
    token: row.token,
    reason: 'Legacy record retry approved by admin',
    actorId: ADMIN_ID,
  });
  assert.equal(result.newStatus, 'sent');
  assert.equal(result.delivery.token.startsWith('srd1.'), true);
  assert.notEqual(result.delivery.token, row.token);
  assert.equal(decodeSessionReportDeliveryToken(result.delivery.token), legacy.deliveryId);
  assert.equal(world.getDelivery(legacy.deliveryId).status, 'sent');
});

test('unknown deliveries are refused unless confirmPossibleDuplicate is explicitly true, then retried and audited', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'unknown', status: 'unknown', attempts: 2, lastError: 'ambiguous provider result' });
  const world = installWorld(t, [fixture]);
  const token = tokenFor(fixture.deliveryId);
  const reason = 'Recipient confirmed nothing arrived';

  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason, confirmPossibleDuplicate: 'true', actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason, confirmPossibleDuplicate: false, actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.getDelivery(fixture.deliveryId).status, 'unknown');
  assert.equal(world.getDelivery(fixture.deliveryId).attempts, 2);

  const result = await retrySessionReportDeliveryManually({
    token,
    reason,
    confirmPossibleDuplicate: true,
    actorId: ADMIN_ID,
  });
  assert.equal(result.action, 'retry');
  assert.equal(result.previousStatus, 'unknown');
  assert.equal(result.newStatus, 'sent');
  assert.equal(result.delivery.status, 'sent');
  assert.equal(result.delivery.attempts, 3);
  assert.equal(decodeSessionReportDeliveryToken(result.delivery.token), fixture.deliveryId);
  assert.equal(world.state.sends.length, 1);
  assert.equal(world.getDelivery(fixture.deliveryId).status, 'sent');
  assert.equal(world.getDelivery(fixture.deliveryId).attempts, 3);
  assert.equal(world.getDelivery(fixture.deliveryId).claimToken, undefined);
  assert.equal(world.state.audits.length, 2);
  assert.equal(world.state.audits[0].action, AUDIT_ACTIONS.retryStarted);
  assert.equal(world.state.audits[0].metadata.previousStatus, 'unknown');
  assert.equal(world.state.audits[0].metadata.duplicateRiskConfirmed, true);
  assert.equal(world.state.audits[0].before.status, 'unknown');
  assert.equal(world.state.audits[1].action, AUDIT_ACTIONS.retrySettled);
  assert.equal(world.state.audits[1].metadata.newStatus, 'sent');
  assert.equal(world.state.audits[1].metadata.duplicateRiskConfirmed, true);
  assert.equal(world.getSession(fixture.sessionId).__v, 1);
});

test('manual retry of a failed delivery sends once, audits before/after, increments __v and refuses repeat retries', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'retry-ok', status: 'failed', attempts: 1, lastError: 'temporary provider outage' });
  const world = installWorld(t, [fixture]);
  const token = tokenFor(fixture.deliveryId);
  const req = { user: { id: String(ADMIN_ID) }, method: 'POST', originalUrl: '/api/admin/report-deliveries/token/retry' };

  const result = await retrySessionReportDeliveryManually({
    token,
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
  assert.equal(decodeSessionReportDeliveryToken(result.delivery.token), fixture.deliveryId);

  assert.equal(world.state.sends.length, 1);
  const [sendSession, sendStudent, sendReport, sendPhone] = world.state.sends[0];
  assert.equal(String(sendSession._id), String(fixture.sessionId));
  assert.equal(String(sendStudent._id), String(fixture.studentId));
  assert.equal(sendReport.surahRecited, 'Al-Mulk');
  assert.equal(sendReport.memorizationScore, 9);
  assert.equal(sendPhone, PHONE);

  const record = world.getDelivery(fixture.deliveryId);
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
  assert.equal(sessionDoc.__v, 1);
  assert.equal(world.state.sessionUpdates.length, 1);
  assert.deepEqual(world.state.sessionUpdates[0].update.$inc, { __v: 1 });

  assert.equal(world.state.audits.length, 2);
  const [started, settled] = world.state.audits;
  const auditRef = auditRefFor(fixture.deliveryId);
  for (const entry of [started, settled]) {
    assert.equal(String(entry.actor), String(ADMIN_ID));
    assert.equal(entry.entityType, 'session-report-delivery');
    assert.equal(entry.entityId, auditRef);
    assert.equal(entry.metadata.deliveryRef, auditRef);
    assert.ok(entry.createdAt instanceof Date);
    assert.equal(entry.reason, 'Provider outage resolved; resend approved');
    assert.equal(JSON.stringify(entry).includes(fixture.deliveryId), false);
    assert.equal(JSON.stringify(entry).includes(fixture.fingerprint), false);
  }
  assert.equal(started.action, AUDIT_ACTIONS.retryStarted);
  assert.equal(started.before.status, 'failed');
  assert.equal(started.before.attempts, 1);
  assert.equal(started.after.status, 'sending');
  assert.equal(started.after.attempts, 2);
  assert.equal(started.metadata.previousStatus, 'failed');
  assert.equal(started.metadata.newStatus, 'sending');
  assert.equal(started.metadata.duplicateRiskConfirmed, false);
  assert.equal(started.request.method, 'POST');
  assert.equal(JSON.stringify(started).includes('claimToken'), false);

  assert.equal(settled.action, AUDIT_ACTIONS.retrySettled);
  assert.equal(settled.before.status, 'sending');
  assert.equal(settled.after.status, 'sent');
  assert.equal(settled.metadata.previousStatus, 'failed');
  assert.equal(settled.metadata.newStatus, 'sent');
  assert.equal(settled.metadata.reportMarkedDelivered, true);

  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason: 'Second click after success', actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  assert.equal(world.state.sends.length, 1);
  assert.equal(world.state.audits.length, 2);
  assert.equal(world.getDelivery(fixture.deliveryId).attempts, 2);
});

test('manual retry refuses sent, in-flight, already-delivered-report, mismatched and reason-less requests without sending', async (t) => {
  const sent = makeDeliveryFixture({ label: 'sent', status: 'sent' });
  const sending = makeDeliveryFixture({ label: 'sending', status: 'sending' });
  const alreadyDelivered = makeDeliveryFixture({ label: 'already-delivered', status: 'failed', sentToWhatsApp: true });
  const mismatch = makeDeliveryFixture({ label: 'mismatch', status: 'failed', withReport: false });
  const world = installWorld(t, [sent, sending, alreadyDelivered, mismatch]);
  const reason = 'Manual resend requested';

  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor(sent.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor(sending.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_IN_FLIGHT'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor(alreadyDelivered.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'REPORT_ALREADY_DELIVERED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor(mismatch.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_SOURCE_MISMATCH'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor(mismatch.deliveryId), reason: '   ', actorId: ADMIN_ID }),
    400,
    'REASON_REQUIRED'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor(mismatch.deliveryId), reason: 'x'.repeat(1001), actorId: ADMIN_ID }),
    400,
    'REASON_TOO_LONG'
  );
  await rejectsWith(
    retrySessionReportDeliveryManually({ token: tokenFor('missing-delivery'), reason, actorId: ADMIN_ID }),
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
    retrySessionReportDeliveryManually({
      token: tokenFor(fixture.deliveryId),
      reason: 'Manual resend requested',
      actorId: ADMIN_ID,
    }),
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
  const token = tokenFor(fixture.deliveryId);
  const reason = 'Admin manual retry after provider review';

  const first = await retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID });
  assert.equal(first.newStatus, 'failed');
  assert.equal(first.delivery.status, 'failed');
  assert.equal(first.delivery.attempts, 2);
  assert.equal(world.getDelivery(fixture.deliveryId).lastError, 'Recipient rejected the message');
  assert.equal(world.state.audits[1].after.status, 'failed');
  assert.equal(world.state.audits[1].metadata.newStatus, 'failed');
  assert.equal(world.getSession(fixture.sessionId).__v, 0);

  nextResult = { success: false, deliveryUnknown: true, provider: 'whatsapp-cloud', reason: 'Provider timeout; outcome unknown' };
  const second = await retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID });
  assert.equal(second.newStatus, 'unknown');
  assert.equal(second.delivery.status, 'unknown');
  assert.equal(second.delivery.attempts, 3);
  assert.equal(world.getDelivery(fixture.deliveryId).lastError, 'Provider timeout; outcome unknown');
  assert.equal(world.state.audits[3].after.status, 'unknown');

  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  assert.equal(world.state.sends.length, 2);

  world.setSendHandler(async () => { throw new Error('socket hang up'); });
  const third = await retrySessionReportDeliveryManually({
    token,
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

test('audit failure aborts manual retry before any provider call and rolls the claim back', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'audit-fail', status: 'failed', attempts: 1, lastError: 'previous error' });
  const world = installWorld(t, [fixture], { auditFail: true });

  await rejectsWith(
    retrySessionReportDeliveryManually({
      token: tokenFor(fixture.deliveryId),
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
  assert.ok(!record.claimToken);
  assert.equal(record.lastError, 'previous error');
  assert.equal(world.getSession(fixture.sessionId).__v, 0);
  assert.equal(world.getSession(fixture.sessionId).studentReports[0].sentToWhatsApp, false);
});

test('report edit after pre-resolution but during the claim aborts, audits and returns 409 without sending', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'edit-race', status: 'failed', attempts: 1, lastError: 'previous error' });
  const world = installWorld(t, [fixture]);
  world.state.onClaim = () => {
    world.updateSession(fixture.sessionId, (sessionDoc) => {
      sessionDoc.studentReports[0].notes = 'Edited by teacher after retry pre-resolution';
      sessionDoc.studentReports[0].reportVersion = 'new-version-after-edit';
      sessionDoc.__v = 1;
    });
  };

  await rejectsWith(
    retrySessionReportDeliveryManually({
      token: tokenFor(fixture.deliveryId),
      reason: 'Resend after provider outage',
      actorId: ADMIN_ID,
    }),
    409,
    'DELIVERY_SOURCE_MISMATCH'
  );
  assert.equal(world.state.sends.length, 0);
  const record = world.getDelivery(fixture.deliveryId);
  assert.equal(record.status, 'failed');
  assert.equal(record.attempts, 1);
  assert.equal(record.claimToken, undefined);
  assert.equal(record.lastError, 'previous error');
  const storedSession = world.getSession(fixture.sessionId);
  assert.equal(storedSession.studentReports[0].sentToWhatsApp, false);
  assert.equal(storedSession.studentReports[0].notes, 'Edited by teacher after retry pre-resolution');

  assert.equal(world.state.audits.length, 2);
  const [started, aborted] = world.state.audits;
  assert.equal(started.action, AUDIT_ACTIONS.retryStarted);
  assert.equal(aborted.action, AUDIT_ACTIONS.retryAborted);
  assert.equal(aborted.entityId, auditRefFor(fixture.deliveryId));
  assert.equal(aborted.before.status, 'sending');
  assert.equal(aborted.after.status, 'failed');
  assert.equal(aborted.metadata.rejection, 'DELIVERY_SOURCE_MISMATCH');
  assert.equal(aborted.metadata.previousStatus, 'failed');
  assert.equal(aborted.metadata.newStatus, 'failed');
  assert.equal(world.state.audits.some((entry) => entry.action === AUDIT_ACTIONS.retrySettled), false);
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
  const token = tokenFor(fixture.deliveryId);

  const result = await confirmSessionReportDeliveryManually({
    token,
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
  assert.equal(decodeSessionReportDeliveryToken(result.delivery.token), fixture.deliveryId);
  assert.equal(result.reportMarkedDelivered, true);
  assert.equal(result.auditIds.length, 1);

  assert.equal(world.state.sends.length, 0);
  const record = world.getDelivery(fixture.deliveryId);
  assert.equal(record.status, 'sent');
  assert.equal(record.attempts, 3);
  assert.equal(record.claimToken, undefined);
  assert.ok(record.sentAt instanceof Date);
  const sessionDoc = world.getSession(fixture.sessionId);
  assert.equal(sessionDoc.studentReports[0].sentToWhatsApp, true);
  assert.ok(sessionDoc.studentReports[0].sentAt instanceof Date);
  assert.equal(sessionDoc.__v, 1);
  assert.deepEqual(world.state.sessionUpdates[0].update.$inc, { __v: 1 });
  assert.equal(
    world.state.sessionUpdates[0].filter.studentReports.$elemMatch.reportVersion,
    fixture.reportEntry.reportVersion
  );

  assert.equal(world.state.audits.length, 1);
  const audit = world.state.audits[0];
  assert.equal(audit.action, AUDIT_ACTIONS.confirmDelivered);
  assert.equal(String(audit.actor), String(ADMIN_ID));
  assert.equal(audit.entityType, 'session-report-delivery');
  assert.equal(audit.entityId, auditRefFor(fixture.deliveryId));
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
    confirmSessionReportDeliveryManually({ token, reason: 'Confirming twice should not duplicate', actorId: ADMIN_ID }),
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
    confirmSessionReportDeliveryManually({ token: tokenFor(failed.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_NOT_UNKNOWN'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ token: tokenFor(sending.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_IN_FLIGHT'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ token: tokenFor(sent.deliveryId), reason, actorId: ADMIN_ID }),
    409,
    'DELIVERY_ALREADY_SENT'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ token: tokenFor(unknown.deliveryId), reason: 'no', actorId: ADMIN_ID }),
    400,
    'REASON_REQUIRED'
  );
  await rejectsWith(
    confirmSessionReportDeliveryManually({ token: tokenFor('missing-delivery'), reason, actorId: ADMIN_ID }),
    404,
    'DELIVERY_NOT_FOUND'
  );
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.getDelivery(unknown.deliveryId).status, 'unknown');
});

test('confirm-delivered audit failure rolls back the confirmation and report marker inside the transaction', async (t) => {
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
      token: tokenFor(fixture.deliveryId),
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
  assert.equal(sessionDoc.__v, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.state.sends.length, 0);
});

test('stale sending recovery is explicit, audited and never sends; confirm/retry then work on the resulting unknown', async (t) => {
  const staleTime = new Date(Date.now() - STALE_SENDING_AFTER_MS - 60_000);
  const staleConfirm = makeDeliveryFixture({
    label: 'stale-confirm',
    status: 'sending',
    attempts: 1,
    lastAttemptAt: staleTime,
    deliveryOverrides: { claimToken: 'stale-claim-secret-1' },
  });
  const staleRetry = makeDeliveryFixture({
    label: 'stale-retry',
    status: 'sending',
    attempts: 1,
    lastAttemptAt: staleTime,
    deliveryOverrides: { claimToken: 'stale-claim-secret-2' },
  });
  const freshSending = makeDeliveryFixture({
    label: 'fresh-sending',
    status: 'sending',
    attempts: 1,
    lastAttemptAt: new Date(),
    deliveryOverrides: { claimToken: 'fresh-claim-secret' },
  });
  const unknown = makeDeliveryFixture({ label: 'not-sending', status: 'unknown', attempts: 1 });
  const world = installWorld(t, [staleConfirm, staleRetry, freshSending, unknown]);
  const reason = 'Verified with the provider dashboard that the claim is stale';

  await rejectsWith(
    recoverStaleSessionReportDeliveryManually({
      token: tokenFor(freshSending.deliveryId),
      reason,
      confirmPossibleDuplicate: true,
      actorId: ADMIN_ID,
    }),
    409,
    'DELIVERY_NOT_STALE'
  );
  await rejectsWith(
    recoverStaleSessionReportDeliveryManually({
      token: tokenFor(unknown.deliveryId),
      reason,
      confirmPossibleDuplicate: true,
      actorId: ADMIN_ID,
    }),
    409,
    'DELIVERY_NOT_SENDING'
  );
  await rejectsWith(
    recoverStaleSessionReportDeliveryManually({
      token: tokenFor(staleConfirm.deliveryId),
      reason,
      actorId: ADMIN_ID,
    }),
    400,
    'STALE_RECOVERY_CONFIRMATION_REQUIRED'
  );
  await rejectsWith(
    recoverStaleSessionReportDeliveryManually({
      token: tokenFor(staleConfirm.deliveryId),
      reason,
      confirmPossibleDuplicate: 'true',
      actorId: ADMIN_ID,
    }),
    400,
    'STALE_RECOVERY_CONFIRMATION_REQUIRED'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.getDelivery(staleConfirm.deliveryId).status, 'sending');

  const recovered = await recoverStaleSessionReportDeliveryManually({
    token: tokenFor(staleConfirm.deliveryId),
    reason,
    confirmPossibleDuplicate: true,
    actorId: ADMIN_ID,
  });
  assert.equal(recovered.action, 'recover-stale');
  assert.equal(recovered.previousStatus, 'sending');
  assert.equal(recovered.newStatus, 'unknown');
  assert.equal(recovered.delivery.status, 'unknown');
  assert.equal(recovered.delivery.attempts, 1);
  assert.equal(decodeSessionReportDeliveryToken(recovered.delivery.token), staleConfirm.deliveryId);
  assert.equal(recovered.auditIds.length, 1);
  assert.equal(world.state.sends.length, 0);
  const recoveredRecord = world.getDelivery(staleConfirm.deliveryId);
  assert.equal(recoveredRecord.status, 'unknown');
  assert.equal(recoveredRecord.attempts, 1);
  assert.equal(recoveredRecord.claimToken, undefined);
  assert.match(recoveredRecord.lastError, /stale in-flight window/);
  assert.equal(world.state.audits.length, 1);
  const staleAudit = world.state.audits[0];
  assert.equal(staleAudit.action, AUDIT_ACTIONS.staleRecovered);
  assert.equal(staleAudit.entityId, auditRefFor(staleConfirm.deliveryId));
  assert.equal(String(staleAudit.actor), String(ADMIN_ID));
  assert.equal(staleAudit.before.status, 'sending');
  assert.equal(staleAudit.after.status, 'unknown');
  assert.equal(staleAudit.metadata.previousStatus, 'sending');
  assert.equal(staleAudit.metadata.newStatus, 'unknown');
  assert.equal(staleAudit.metadata.duplicateRiskConfirmed, true);

  // After recovery, unknown cannot be auto-retried; confirm-delivered works.
  await rejectsWith(
    retrySessionReportDeliveryManually({
      token: tokenFor(staleConfirm.deliveryId),
      reason: 'Retry without confirming duplicate risk',
      actorId: ADMIN_ID,
    }),
    400,
    'UNKNOWN_RETRY_CONFIRMATION_REQUIRED'
  );
  const confirmed = await confirmSessionReportDeliveryManually({
    token: tokenFor(staleConfirm.deliveryId),
    reason: 'Recipient confirmed the report actually arrived',
    actorId: ADMIN_ID,
  });
  assert.equal(confirmed.newStatus, 'sent');
  assert.equal(confirmed.delivery.attempts, 1);
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.getDelivery(staleConfirm.deliveryId).status, 'sent');
  assert.equal(world.getSession(staleConfirm.sessionId).__v, 1);
  assert.equal(world.getSession(staleConfirm.sessionId).studentReports[0].sentToWhatsApp, true);
  assert.equal(world.state.audits.length, 2);

  // A second stale record can be recovered, then explicitly retried with duplicate-risk confirmation.
  const recoveredForRetry = await recoverStaleSessionReportDeliveryManually({
    token: tokenFor(staleRetry.deliveryId),
    reason,
    confirmPossibleDuplicate: true,
    actorId: ADMIN_ID,
  });
  assert.equal(recoveredForRetry.newStatus, 'unknown');
  const retried = await retrySessionReportDeliveryManually({
    token: tokenFor(staleRetry.deliveryId),
    reason: 'Admin confirmed with the recipient before resending',
    confirmPossibleDuplicate: true,
    actorId: ADMIN_ID,
  });
  assert.equal(retried.newStatus, 'sent');
  assert.equal(retried.delivery.attempts, 2);
  assert.equal(world.state.sends.length, 1);
  assert.equal(world.getSession(staleRetry.sessionId).__v, 1);
  const staleRetryAudits = world.state.audits.filter((entry) => entry.entityId === auditRefFor(staleRetry.deliveryId));
  assert.deepEqual(
    staleRetryAudits.map((entry) => entry.action),
    [AUDIT_ACTIONS.staleRecovered, AUDIT_ACTIONS.retryStarted, AUDIT_ACTIONS.retrySettled]
  );
  assert.equal(world.getDelivery(freshSending.deliveryId).status, 'sending');
  assert.equal(world.state.audits.some((entry) => entry.entityId === auditRefFor(freshSending.deliveryId)), false);
});

test('legacy versionless report marker updates only the legacy row, increments __v and never overwrites a newer report version', async (t) => {
  const fixture = makeDeliveryFixture({
    label: 'legacy-marker',
    status: 'failed',
    legacyReport: true,
    extraNewerReport: true,
  });
  const world = installWorld(t, [fixture]);

  const result = await retrySessionReportDeliveryManually({
    token: tokenFor(fixture.deliveryId),
    reason: 'Resend approved for legacy versionless report row',
    actorId: ADMIN_ID,
  });
  assert.equal(result.newStatus, 'sent');
  assert.equal(result.reportMarkedDelivered, true);
  assert.equal(world.state.sessionUpdates.length, 1);
  const { filter, update } = world.state.sessionUpdates[0];
  assert.deepEqual(filter.studentReports.$elemMatch, {
    student: fixture.studentId,
    reportVersion: { $in: ['', null] },
  });
  assert.deepEqual(update.$inc, { __v: 1 });
  const stored = world.getSession(fixture.sessionId);
  assert.equal(stored.__v, 1);
  assert.equal(stored.studentReports.length, 2);
  assert.equal(stored.studentReports[0].reportVersion, '');
  assert.equal(stored.studentReports[0].sentToWhatsApp, true);
  assert.ok(stored.studentReports[0].sentAt instanceof Date);
  assert.equal(stored.studentReports[1].reportVersion, 'newer-version-after-edit');
  assert.equal(stored.studentReports[1].sentToWhatsApp, false);
  assert.equal(stored.studentReports[1].sentAt, undefined);
});

test('non-connected live database without explicit test doubles fails closed with 503 for listing and actions', async () => {
  const savedStartSession = mongoose.startSession;
  const readyDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  try {
    assert.equal(mongoose.startSession, mongoose.Mongoose.prototype.startSession);
    Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });
    const token = tokenFor('legacy-delivery-record-while-db-down');
    const reason = 'Attempt while the database is disconnected';

    await rejectsWith(listSessionReportDeliveries({}), 503, 'DATABASE_UNAVAILABLE');
    await rejectsWith(
      retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID }),
      503,
      'DATABASE_UNAVAILABLE'
    );
    await rejectsWith(
      confirmSessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID }),
      503,
      'DATABASE_UNAVAILABLE'
    );
    await rejectsWith(
      recoverStaleSessionReportDeliveryManually({
        token,
        reason,
        confirmPossibleDuplicate: true,
        actorId: ADMIN_ID,
      }),
      503,
      'DATABASE_UNAVAILABLE'
    );
  } finally {
    if (readyDescriptor) Object.defineProperty(mongoose.connection, 'readyState', readyDescriptor);
    else delete mongoose.connection.readyState;
    mongoose.startSession = savedStartSession;
  }
});

test('model doubles without a transaction double fail closed, and transaction-unsupported servers map to 503', async (t) => {
  const fixture = makeDeliveryFixture({ label: 'tx-guard', status: 'failed', attempts: 1 });
  const world = installWorld(t, [fixture]);
  const fakeTransactionDouble = mongoose.startSession;
  const token = tokenFor(fixture.deliveryId);
  const reason = 'Retry must not run without a transaction';

  // Model doubles exist, but no transaction double and no live connection.
  mongoose.startSession = mongoose.Mongoose.prototype.startSession;
  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID }),
    503,
    'DATABASE_UNAVAILABLE'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.findOneAndUpdateCalls, 0);
  assert.equal(world.getDelivery(fixture.deliveryId).status, 'failed');
  assert.equal(world.getDelivery(fixture.deliveryId).attempts, 1);
  assert.ok(!world.getDelivery(fixture.deliveryId).claimToken);

  // A connected standalone server rejects transactions with Mongo error code 20.
  mongoose.startSession = async () => ({
    withTransaction: async () => {
      const error = new Error('Transaction numbers are only allowed on a replica set member or mongos');
      error.code = 20;
      throw error;
    },
    endSession: async () => {},
  });
  await rejectsWith(
    retrySessionReportDeliveryManually({ token, reason, actorId: ADMIN_ID }),
    503,
    'DELIVERY_TRANSACTION_REQUIRED'
  );
  assert.equal(world.state.sends.length, 0);
  assert.equal(world.state.audits.length, 0);
  assert.equal(world.getDelivery(fixture.deliveryId).status, 'failed');
  assert.equal(world.getDelivery(fixture.deliveryId).attempts, 1);

  mongoose.startSession = fakeTransactionDouble;
});
