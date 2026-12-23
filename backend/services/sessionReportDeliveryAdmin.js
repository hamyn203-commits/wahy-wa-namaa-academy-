'use strict';

/**
 * US-025 — admin workflow for session report deliveries whose outcome is not
 * safely deliverable by automation (`sending`, `unknown`, `failed`).
 *
 * Safety rules:
 * - Listing is read-only. It never mutates stale `sending` claims and never sends.
 * - Delivery actions use opaque AES-256-GCM tokens derived from the server
 *   secret; raw internal ids/fingerprints never leave the admin API.
 * - `unknown` deliveries are never resent automatically. A manual retry needs
 *   an explicit `confirmPossibleDuplicate: true` decision plus a reason.
 * - A stale `sending` record is only moved to `unknown` by an explicit,
 *   duplicate-risk-acknowledged admin recovery action; no send happens.
 * - `sent` deliveries and live `sending` deliveries cannot be retried. The
 *   current report/recipient fingerprint is re-verified after the atomic claim
 *   and before dispatch so superseded report content is never sent.
 * - State changes require a real replica-set transaction (or an explicit test
 *   transaction double). The admin DB guard fails closed with 503 instead of
 *   falling back to buffered non-transactional writes.
 * - Every manual state decision writes an AdminAuditLog entry (actor, action,
 *   timestamp, reason, before/after status) under an opaque delivery reference.
 */

const {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} = require('node:crypto');
const mongoose = require('mongoose');
const SessionReportDelivery = require('../models/SessionReportDelivery');
const Session = require('../models/Session');
const User = require('../models/User');
const scheduler = require('./scheduler');
const whatsapp = require('./whatsapp');
const { logAdminAction } = require('./adminAudit');
const {
  STALE_SENDING_AFTER_MS,
  createReportFingerprint,
  settleSessionReportDelivery,
} = require('./sessionReportDelivery');

const ADMIN_DELIVERY_STATUSES = Object.freeze(['sending', 'unknown', 'failed']);
const ADMIN_LIST_DEFAULT_LIMIT = 25;
const ADMIN_LIST_MAX_LIMIT = 100;
const ADMIN_LIST_MAX_PAGE = 10000;
const ADMIN_REASON_MIN_LENGTH = 5;
const ADMIN_REASON_MAX_LENGTH = 1000;
const ADMIN_ERROR_MAX_LENGTH = 500;
const DELIVERY_ENTITY_TYPE = 'session-report-delivery';
const DELIVERY_TOKEN_PREFIX = 'srd1';
const DEV_ADMIN_TOKEN_SECRET = 'wahy-namaa-session-report-delivery-admin-dev-token-secret-2026';

const AUDIT_ACTIONS = Object.freeze({
  confirmDelivered: 'report-delivery.confirm-delivered',
  retryStarted: 'report-delivery.manual-retry-started',
  retrySettled: 'report-delivery.manual-retry-settled',
  retryAborted: 'report-delivery.manual-retry-aborted',
  staleRecovered: 'report-delivery.stale-recovered',
});

function deliveryAdminError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function asPlain(document) {
  if (!document) return document;
  return typeof document.toObject === 'function' ? document.toObject() : document;
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Redact credentials, tokens, signed query secrets and phone-like sequences from
 * a stored provider error before it leaves the admin API (or the audit log).
 */
function sanitizeDeliveryError(value) {
  let text = typeof value === 'string' ? value : (value == null ? '' : String(value));
  if (!text) return '';
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '[REDACTED_JWT]');
  text = text.replace(
    /((?:access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd|api[_-]?key|authorization)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi,
    '$1[REDACTED]'
  );
  text = text.replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@');
  text = text.replace(/\+?\d[\d\s().-]{7,18}\d/g, (match) => {
    const digitCount = match.replace(/\D/g, '').length;
    return digitCount >= 10 && digitCount <= 15 ? '[REDACTED_PHONE]' : match;
  });
  if (text.length > ADMIN_ERROR_MAX_LENGTH) {
    return `${text.slice(0, ADMIN_ERROR_MAX_LENGTH)}…`;
  }
  return text;
}

// ── Opaque delivery capability tokens ────────────────────────────────────────

function adminTokenKey() {
  const configured = String(process.env.JWT_SECRET || process.env.JWT_REFRESH_SECRET || '').trim();
  const usable = configured.length >= 32 ? configured : '';
  if (!usable && process.env.NODE_ENV === 'production') {
    throw deliveryAdminError(
      503,
      'DELIVERY_TOKEN_SECRET_UNAVAILABLE',
      'Secure delivery token secret is not configured'
    );
  }
  const secret = usable || DEV_ADMIN_TOKEN_SECRET;
  return createHash('sha256')
    .update(`session-report-delivery-admin-token:v1\0${secret}`)
    .digest();
}

function encodeSessionReportDeliveryToken(deliveryId) {
  const plaintext = String(deliveryId || '');
  if (!plaintext || plaintext.length > 512 || /[\u0000-\u001f]/.test(plaintext)) {
    throw deliveryAdminError(500, 'INVALID_DELIVERY_ID', 'Invalid delivery record');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', adminTokenKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${DELIVERY_TOKEN_PREFIX}.${iv.toString('base64url')}.${ciphertext.toString('base64url')}.${tag.toString('base64url')}`;
}

function invalidDeliveryTokenError() {
  return deliveryAdminError(400, 'INVALID_DELIVERY_TOKEN', 'Invalid or tampered delivery token');
}

function decodeSessionReportDeliveryToken(token) {
  if (typeof token !== 'string') throw invalidDeliveryTokenError();
  const parts = token.trim().split('.');
  if (parts.length !== 4 || parts[0] !== DELIVERY_TOKEN_PREFIX) throw invalidDeliveryTokenError();
  if (!parts.slice(1).every((part) => /^[A-Za-z0-9_-]+$/.test(part))) throw invalidDeliveryTokenError();
  let plaintext = '';
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const ciphertext = Buffer.from(parts[2], 'base64url');
    const tag = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length < 1 || ciphertext.length > 768) {
      throw invalidDeliveryTokenError();
    }
    const decipher = createDecipheriv('aes-256-gcm', adminTokenKey(), iv);
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error?.code === 'INVALID_DELIVERY_TOKEN' || error?.code === 'DELIVERY_TOKEN_SECRET_UNAVAILABLE') throw error;
    throw invalidDeliveryTokenError();
  }
  if (!plaintext || plaintext.length > 512 || /[\u0000-\u001f]/.test(plaintext)) {
    throw invalidDeliveryTokenError();
  }
  return plaintext;
}

/** Stable opaque reference used as AdminAuditLog.entityId (never the raw _id). */
function createSessionReportDeliveryAuditRef(deliveryId) {
  return `srd_${createHmac('sha256', adminTokenKey())
    .update(`session-report-delivery-audit-ref:v1:${String(deliveryId)}`)
    .digest('hex')
    .slice(0, 32)}`;
}

// ── Validation helpers ───────────────────────────────────────────────────────

function normalizeAdminReason(reason) {
  if (typeof reason !== 'string') {
    throw deliveryAdminError(
      400,
      'REASON_REQUIRED',
      `A reason of at least ${ADMIN_REASON_MIN_LENGTH} characters is required for this admin action`
    );
  }
  const trimmed = reason.trim();
  if (trimmed.length < ADMIN_REASON_MIN_LENGTH) {
    throw deliveryAdminError(
      400,
      'REASON_REQUIRED',
      `A reason of at least ${ADMIN_REASON_MIN_LENGTH} characters is required for this admin action`
    );
  }
  if (trimmed.length > ADMIN_REASON_MAX_LENGTH) {
    throw deliveryAdminError(400, 'REASON_TOO_LONG', 'Reason must not exceed 1000 characters');
  }
  return trimmed;
}

function assertAdminActor({ req = null, actorId = null }) {
  const actor = req?.user?.id || actorId;
  if (!actor) {
    throw deliveryAdminError(500, 'ACTOR_REQUIRED', 'An authenticated admin actor is required');
  }
  return actor;
}

function parseAdminStatuses(rawStatus) {
  if (rawStatus === undefined || rawStatus === null) return [...ADMIN_DELIVERY_STATUSES];
  let value = rawStatus;
  if (Array.isArray(value)) {
    if (!value.every((entry) => typeof entry === 'string')) {
      throw deliveryAdminError(400, 'INVALID_DELIVERY_STATUS', 'status must be sending, unknown, or failed');
    }
    value = value.join(',');
  }
  if (typeof value !== 'string') {
    throw deliveryAdminError(400, 'INVALID_DELIVERY_STATUS', 'status must be sending, unknown, or failed');
  }
  const normalized = value.trim();
  if (!normalized) return [...ADMIN_DELIVERY_STATUSES];
  const tokens = normalized.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (!tokens.length) {
    throw deliveryAdminError(400, 'INVALID_DELIVERY_STATUS', 'status must be sending, unknown, or failed');
  }
  const unique = [];
  for (const token of tokens) {
    if (!ADMIN_DELIVERY_STATUSES.includes(token)) {
      throw deliveryAdminError(400, 'INVALID_DELIVERY_STATUS', 'status must be sending, unknown, or failed');
    }
    if (!unique.includes(token)) unique.push(token);
  }
  return unique;
}

function parseObjectIdFilter(value, code, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw deliveryAdminError(400, code, `Invalid ${label} id`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^[a-f0-9]{24}$/i.test(trimmed) || !mongoose.Types.ObjectId.isValid(trimmed)) {
    throw deliveryAdminError(400, code, `Invalid ${label} id`);
  }
  return new mongoose.Types.ObjectId(trimmed);
}

function parseBoundedInteger(raw, fallback, min, max) {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw deliveryAdminError(400, 'INVALID_PAGINATION', 'page and limit must be integers');
  }
  const text = String(raw).trim();
  if (!text) return fallback;
  if (!/^\d+$/.test(text)) {
    throw deliveryAdminError(400, 'INVALID_PAGINATION', 'page and limit must be integers');
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw deliveryAdminError(400, 'INVALID_PAGINATION', `page/limit must be between ${min} and ${max}`);
  }
  return value;
}

// ── Fail-closed storage/transaction guards ────────────────────────────────────

function hasExplicitDeliveryModelDouble() {
  return SessionReportDelivery.findById !== mongoose.Model.findById
    || SessionReportDelivery.findOneAndUpdate !== mongoose.Model.findOneAndUpdate
    || SessionReportDelivery.find !== mongoose.Model.find;
}

function assertAdminDeliveryStorageReady() {
  if (mongoose.connection?.readyState === 1) return;
  if (hasExplicitDeliveryModelDouble()) return;
  throw deliveryAdminError(
    503,
    'DATABASE_UNAVAILABLE',
    'Database is not connected; delivery action was not started'
  );
}

function hasExplicitTransactionDouble() {
  return typeof mongoose.startSession === 'function'
    && mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
}

function recoveryRequiredError(message, logContext = {}) {
  console.error('[SessionReportDeliveryAdmin] Recovery required:', JSON.stringify(logContext));
  return deliveryAdminError(503, 'DELIVERY_RECOVERY_REQUIRED', message);
}

function mapAdminTransactionError(error) {
  if (!error) return error;
  if (error.status || ['AUDIT_LOG_REQUIRED', 'DELIVERY_RECOVERY_REQUIRED', 'DELIVERY_TRANSACTION_REQUIRED', 'DATABASE_UNAVAILABLE'].includes(error.code)) {
    return error;
  }
  const message = String(error.message || '');
  if (
    error.code === 20
    || error.code === 263
    || /Transaction numbers are only allowed|transaction.*not supported|replica set member or mongos/i.test(message)
  ) {
    return deliveryAdminError(
      503,
      'DELIVERY_TRANSACTION_REQUIRED',
      'Admin delivery actions require a connected replica-set transaction'
    );
  }
  return error;
}

async function withAdminTransaction(work) {
  assertAdminDeliveryStorageReady();
  const transactionDouble = hasExplicitTransactionDouble();
  if (!transactionDouble && mongoose.connection?.readyState !== 1) {
    throw deliveryAdminError(
      503,
      'DATABASE_UNAVAILABLE',
      'Database is not connected; delivery action was not started'
    );
  }
  if (typeof mongoose.startSession !== 'function') {
    throw deliveryAdminError(
      503,
      'DELIVERY_TRANSACTION_REQUIRED',
      'Admin delivery actions require a connected replica-set transaction'
    );
  }
  let dbSession;
  try {
    dbSession = await mongoose.startSession();
  } catch (error) {
    throw mapAdminTransactionError(error);
  }
  try {
    let result;
    try {
      await dbSession.withTransaction(async () => {
        result = await work(dbSession);
      });
    } catch (error) {
      throw mapAdminTransactionError(error);
    }
    return result;
  } finally {
    if (typeof dbSession?.endSession === 'function') {
      try {
        await dbSession.endSession();
      } catch (error) {
        console.error(
          '[SessionReportDeliveryAdmin] Transaction session cleanup failed:',
          error?.code || error?.name || 'error'
        );
      }
    }
  }
}

// ── Listing / DTO ─────────────────────────────────────────────────────────────

function formatDeliveryForAdmin(record, { session = null, student = null, now = Date.now() } = {}) {
  const plain = asPlain(record) || {};
  const status = String(plain.status || '');
  const lastAttemptAt = plain.lastAttemptAt || null;
  const lastAttemptMs = lastAttemptAt ? new Date(lastAttemptAt).getTime() : NaN;
  const staleClaim = status === 'sending'
    && Number.isFinite(lastAttemptMs)
    && (now - lastAttemptMs) > STALE_SENDING_AFTER_MS;
  return {
    token: encodeSessionReportDeliveryToken(String(plain._id || '')),
    sessionId: plain.session ? String(plain.session) : null,
    studentId: plain.student ? String(plain.student) : null,
    session: session
      ? {
        id: String(session._id),
        status: String(session.status || ''),
        type: String(session.type || ''),
        scheduledAt: toIso(session.scheduledAt),
      }
      : null,
    // The recipient is represented by the linked student's id/name only; phone
    // numbers, emails, raw delivery ids and claim tokens are never serialized.
    student: student
      ? { id: String(student._id), name: String(student.name || '') }
      : null,
    status,
    attempts: Number(plain.attempts || 0),
    provider: String(plain.provider || ''),
    lastError: sanitizeDeliveryError(plain.lastError),
    lastAttemptAt: toIso(lastAttemptAt),
    sentAt: toIso(plain.sentAt),
    createdAt: toIso(plain.createdAt),
    updatedAt: toIso(plain.updatedAt),
    claimInFlight: status === 'sending' && !staleClaim,
    staleClaim,
    actions: {
      canRetry: status === 'failed' || status === 'unknown',
      retryRequiresDuplicateConfirmation: status === 'unknown',
      canConfirmDelivered: status === 'unknown',
      canRecoverStale: staleClaim,
      recoverStaleRequiresDuplicateConfirmation: staleClaim,
    },
  };
}

async function listSessionReportDeliveries({ status, session, student, page, limit } = {}) {
  const statuses = parseAdminStatuses(status);
  const sessionId = parseObjectIdFilter(session, 'INVALID_SESSION_ID', 'session');
  const studentId = parseObjectIdFilter(student, 'INVALID_STUDENT_ID', 'student');
  const parsedPage = parseBoundedInteger(page, 1, 1, ADMIN_LIST_MAX_PAGE);
  const parsedLimit = parseBoundedInteger(limit, ADMIN_LIST_DEFAULT_LIMIT, 1, ADMIN_LIST_MAX_LIMIT);
  assertAdminDeliveryStorageReady();

  const scopeFilter = {};
  if (sessionId) scopeFilter.session = sessionId;
  if (studentId) scopeFilter.student = studentId;
  const listFilter = { ...scopeFilter, status: { $in: statuses } };
  const skip = (parsedPage - 1) * parsedLimit;

  const [records, totalCount, sendingCount, unknownCount, failedCount] = await Promise.all([
    SessionReportDelivery.find(listFilter)
      .sort({ lastAttemptAt: -1, _id: 1 })
      .skip(skip)
      .limit(parsedLimit)
      .lean(),
    SessionReportDelivery.countDocuments(listFilter),
    SessionReportDelivery.countDocuments({ ...scopeFilter, status: 'sending' }),
    SessionReportDelivery.countDocuments({ ...scopeFilter, status: 'unknown' }),
    SessionReportDelivery.countDocuments({ ...scopeFilter, status: 'failed' }),
  ]);

  const rows = Array.isArray(records) ? records : [];
  const sessionIds = [...new Set(rows.map((row) => (row.session ? String(row.session) : '')).filter(Boolean))];
  const studentIds = [...new Set(rows.map((row) => (row.student ? String(row.student) : '')).filter(Boolean))];

  const [sessionDocs, studentDocs] = await Promise.all([
    sessionIds.length
      ? Session.find({ _id: { $in: sessionIds } }).select('_id status type scheduledAt').lean()
      : [],
    studentIds.length
      ? User.find({ _id: { $in: studentIds } }).select('_id name').lean()
      : [],
  ]);
  const sessionById = new Map((Array.isArray(sessionDocs) ? sessionDocs : []).map((row) => [String(row._id), row]));
  const studentById = new Map((Array.isArray(studentDocs) ? studentDocs : []).map((row) => [String(row._id), row]));
  const now = Date.now();
  const deliveries = rows.map((row) => formatDeliveryForAdmin(row, {
    session: sessionById.get(String(row.session)) || null,
    student: studentById.get(String(row.student)) || null,
    now,
  }));

  const total = Number(totalCount) || 0;
  const counts = {
    sending: Number(sendingCount) || 0,
    unknown: Number(unknownCount) || 0,
    failed: Number(failedCount) || 0,
  };
  counts.total = counts.sending + counts.unknown + counts.failed;
  const pages = Math.ceil(total / parsedLimit);
  return {
    filters: {
      statuses,
      sessionId: sessionId ? String(sessionId) : null,
      studentId: studentId ? String(studentId) : null,
    },
    counts,
    pagination: {
      page: parsedPage,
      limit: parsedLimit,
      total,
      pages,
      hasMore: skip + rows.length < total,
    },
    deliveries,
  };
}

// ── Source resolution / audit / marker helpers ────────────────────────────────

async function resolveDeliverySource(record) {
  const [studentDoc, sessionDoc] = await Promise.all([
    User.findById(record.student).select('_id name phone whatsappPhone guardian').lean(),
    Session.findById(record.session).lean(),
  ]);
  const student = asPlain(studentDoc) || null;
  const session = asPlain(sessionDoc) || null;
  let recipientPhone = '';
  if (student) {
    try {
      recipientPhone = String((await scheduler.resolveGuardianOrStudentPhone(student)) || '');
    } catch {
      recipientPhone = '';
    }
  }
  let reportEntry = null;
  if (student && session && recipientPhone && Array.isArray(session.studentReports)) {
    for (const entry of session.studentReports) {
      if (!entry || String(entry.student) !== String(record.student)) continue;
      let candidateFingerprint = '';
      try {
        candidateFingerprint = createReportFingerprint({
          sessionId: record.session,
          studentId: record.student,
          report: entry,
          recipientPhone,
        });
      } catch {
        continue;
      }
      if (candidateFingerprint === record.fingerprint) {
        reportEntry = entry;
        break;
      }
    }
  }
  return { student, session, recipientPhone, reportEntry };
}

async function writeDeliveryAudit({
  req = null,
  actorId,
  action,
  id,
  reason,
  metadata,
  before,
  after,
  session = null,
}) {
  let entry = null;
  const deliveryRef = createSessionReportDeliveryAuditRef(id);
  try {
    entry = await logAdminAction({
      req,
      actorId,
      action,
      entityType: DELIVERY_ENTITY_TYPE,
      entityId: deliveryRef,
      reason,
      metadata: { ...(metadata || {}), deliveryRef },
      before,
      after,
      session,
    });
  } catch (error) {
    const wrapped = new Error('Audit log entry could not be written');
    wrapped.code = 'AUDIT_LOG_REQUIRED';
    wrapped.status = 500;
    wrapped.cause = error;
    throw wrapped;
  }
  if (!entry) {
    throw deliveryAdminError(500, 'AUDIT_LOG_REQUIRED', 'Audit log entry could not be written');
  }
  return { entry, deliveryRef };
}

/**
 * Mark the matching session report row delivered like the normal session-report
 * route: exact stored reportVersion (or a legacy versionless row only) and
 * `$inc __v: 1`. Legacy update filters can never match a newer versioned row.
 */
async function markSessionReportDelivered({
  sessionId,
  studentId,
  reportEntry,
  sentAt,
  dbSession = null,
}) {
  const storedVersion = String(reportEntry?.reportVersion || '');
  const elemMatch = { student: studentId };
  if (storedVersion) elemMatch.reportVersion = storedVersion;
  else elemMatch.reportVersion = { $in: ['', null] };
  const result = await Session.updateOne(
    { _id: sessionId, studentReports: { $elemMatch: elemMatch } },
    {
      $set: { 'studentReports.$.sentToWhatsApp': true, 'studentReports.$.sentAt': sentAt },
      $inc: { __v: 1 },
    },
    dbSession ? { session: dbSession } : undefined
  );
  return Number(result?.modifiedCount ?? result?.nModified ?? 0) === 1;
}

function providerOutcome(waResult) {
  if (waResult?.success === true) {
    return {
      finalStatus: 'sent',
      sentAt: new Date(),
      provider: String(waResult.provider || ''),
      providerMessageId: String(waResult.data?.messages?.[0]?.id || waResult.data?.sid || ''),
      lastError: '',
    };
  }
  if (waResult?.deliveryUnknown === true) {
    return {
      finalStatus: 'unknown',
      sentAt: null,
      provider: String(waResult.provider || ''),
      providerMessageId: '',
      lastError: String(waResult.reason || 'Delivery result is unknown').slice(0, ADMIN_ERROR_MAX_LENGTH),
    };
  }
  return {
    finalStatus: 'failed',
    sentAt: null,
    provider: String(waResult?.provider || ''),
    providerMessageId: '',
    lastError: String(waResult?.reason || 'WhatsApp provider rejected the message').slice(0, ADMIN_ERROR_MAX_LENGTH),
  };
}

// ── Manual actions ────────────────────────────────────────────────────────────

/**
 * Explicit admin decision that an `unknown` delivery was in fact delivered.
 * This never calls the WhatsApp provider and never increments `attempts`.
 */
async function confirmSessionReportDeliveryManually({ token, reason, actorId, req = null }) {
  const deliveryId = decodeSessionReportDeliveryToken(token);
  const cleanReason = normalizeAdminReason(reason);
  const actor = assertAdminActor({ req, actorId });
  assertAdminDeliveryStorageReady();

  const record = asPlain(await SessionReportDelivery.findById(deliveryId).lean());
  if (!record) {
    throw deliveryAdminError(404, 'DELIVERY_NOT_FOUND', 'Session report delivery was not found');
  }
  const previousStatus = String(record.status || '');
  if (previousStatus === 'sent') {
    throw deliveryAdminError(409, 'DELIVERY_ALREADY_SENT', 'Delivery is already marked sent');
  }
  if (previousStatus === 'sending') {
    throw deliveryAdminError(409, 'DELIVERY_IN_FLIGHT', 'Delivery is still in flight and cannot be confirmed as delivered yet');
  }
  if (previousStatus !== 'unknown') {
    throw deliveryAdminError(409, 'DELIVERY_NOT_UNKNOWN', 'Only unknown deliveries can be manually confirmed as delivered');
  }

  const source = await resolveDeliverySource(record);
  const now = new Date();
  const previousAttempts = Number(record.attempts || 0);

  const result = await withAdminTransaction(async (dbSession) => {
    const updatedDoc = await SessionReportDelivery.findOneAndUpdate(
      { _id: deliveryId, status: 'unknown' },
      { $set: { status: 'sent', sentAt: now }, $unset: { claimToken: 1 } },
      dbSession ? { returnDocument: 'after', session: dbSession } : { returnDocument: 'after' }
    );
    if (!updatedDoc) {
      throw deliveryAdminError(409, 'DELIVERY_STATE_CONFLICT', 'Delivery state changed before it could be confirmed; refresh and review it again');
    }
    const updated = asPlain(updatedDoc);
    let reportMarkedDelivered = false;
    if (source.reportEntry) {
      reportMarkedDelivered = await markSessionReportDelivered({
        sessionId: record.session,
        studentId: record.student,
        reportEntry: source.reportEntry,
        sentAt: now,
        dbSession,
      });
    }
    const { entry: auditEntry } = await writeDeliveryAudit({
      req,
      actorId: actor,
      action: AUDIT_ACTIONS.confirmDelivered,
      id: deliveryId,
      reason: cleanReason,
      metadata: {
        sessionId: String(record.session),
        studentId: String(record.student),
        previousStatus: 'unknown',
        newStatus: 'sent',
        manualConfirmation: true,
        attempts: Number(updated.attempts ?? previousAttempts),
        reportMarkedDelivered,
      },
      before: {
        status: 'unknown',
        attempts: previousAttempts,
        lastAttemptAt: toIso(record.lastAttemptAt),
        lastError: sanitizeDeliveryError(record.lastError),
      },
      after: { status: 'sent', attempts: Number(updated.attempts ?? previousAttempts), sentAt: now.toISOString() },
      session: dbSession,
    });
    return { updated, auditEntry, reportMarkedDelivered };
  });

  return {
    action: 'confirm-delivered',
    previousStatus: 'unknown',
    newStatus: 'sent',
    delivery: formatDeliveryForAdmin(result.updated, {
      session: source.session,
      student: source.student,
      now: now.getTime(),
    }),
    reportMarkedDelivered: result.reportMarkedDelivered,
    auditIds: result.auditEntry?._id ? [String(result.auditEntry._id)] : [],
  };
}

/**
 * Explicit audited recovery for a stale `sending` claim: sending -> unknown.
 * Never calls WhatsApp. The admin must acknowledge that the provider may have
 * delivered the original message before confirm-delivered or retry is allowed.
 */
async function recoverStaleSessionReportDeliveryManually({
  token,
  reason,
  confirmPossibleDuplicate = false,
  actorId,
  req = null,
}) {
  const deliveryId = decodeSessionReportDeliveryToken(token);
  const cleanReason = normalizeAdminReason(reason);
  const actor = assertAdminActor({ req, actorId });
  assertAdminDeliveryStorageReady();

  const record = asPlain(await SessionReportDelivery.findById(deliveryId).lean());
  if (!record) {
    throw deliveryAdminError(404, 'DELIVERY_NOT_FOUND', 'Session report delivery was not found');
  }
  const previousStatus = String(record.status || '');
  if (previousStatus === 'sent') {
    throw deliveryAdminError(409, 'DELIVERY_ALREADY_SENT', 'Delivery is already marked sent');
  }
  if (previousStatus !== 'sending') {
    throw deliveryAdminError(409, 'DELIVERY_NOT_SENDING', 'Only stale in-flight deliveries can be marked unknown');
  }
  const now = new Date();
  const lastAttemptAt = new Date(record.lastAttemptAt || 0);
  const staleAgeMs = now.getTime() - lastAttemptAt.getTime();
  if (!Number.isFinite(lastAttemptAt.getTime()) || staleAgeMs <= STALE_SENDING_AFTER_MS) {
    throw deliveryAdminError(409, 'DELIVERY_NOT_STALE', 'Delivery is still in flight; wait until its claim is stale before recovery');
  }
  if (confirmPossibleDuplicate !== true) {
    throw deliveryAdminError(
      400,
      'STALE_RECOVERY_CONFIRMATION_REQUIRED',
      'Marking a stale in-flight delivery unknown requires confirmPossibleDuplicate=true'
    );
  }
  const staleBefore = new Date(now.getTime() - STALE_SENDING_AFTER_MS);
  const previousAttempts = Number(record.attempts || 0);
  const recoveryMessage = 'Delivery claim marked unknown by admin after the stale in-flight window';

  const result = await withAdminTransaction(async (dbSession) => {
    const updatedDoc = await SessionReportDelivery.findOneAndUpdate(
      { _id: deliveryId, status: 'sending', lastAttemptAt: { $lt: staleBefore } },
      { $set: { status: 'unknown', lastError: recoveryMessage }, $unset: { claimToken: 1 } },
      { returnDocument: 'after', session: dbSession }
    );
    if (!updatedDoc) {
      throw deliveryAdminError(409, 'DELIVERY_STATE_CONFLICT', 'Delivery state changed before stale recovery could be applied; refresh and review it again');
    }
    const updated = asPlain(updatedDoc);
    const { entry: auditEntry } = await writeDeliveryAudit({
      req,
      actorId: actor,
      action: AUDIT_ACTIONS.staleRecovered,
      id: deliveryId,
      reason: cleanReason,
      metadata: {
        sessionId: String(record.session),
        studentId: String(record.student),
        previousStatus: 'sending',
        newStatus: 'unknown',
        duplicateRiskConfirmed: true,
        attempts: previousAttempts,
        staleAgeMs,
        staleAfterMs: STALE_SENDING_AFTER_MS,
      },
      before: {
        status: 'sending',
        attempts: previousAttempts,
        lastAttemptAt: toIso(record.lastAttemptAt),
      },
      after: {
        status: 'unknown',
        attempts: previousAttempts,
        lastAttemptAt: toIso(record.lastAttemptAt),
        lastError: recoveryMessage,
      },
      session: dbSession,
    });
    return { updated, auditEntry };
  });

  return {
    action: 'recover-stale',
    previousStatus: 'sending',
    newStatus: 'unknown',
    delivery: formatDeliveryForAdmin(result.updated, { now: now.getTime() }),
    auditIds: result.auditEntry?._id ? [String(result.auditEntry._id)] : [],
  };
}

async function abortRetryClaimAndAudit({
  req,
  actor,
  deliveryId,
  record,
  previousStatus,
  claimToken,
  previousAttempts,
  claimedAttempts,
  cleanReason,
  now,
  rejectionCode,
}) {
  const deliveryRef = createSessionReportDeliveryAuditRef(deliveryId);
  try {
    await withAdminTransaction(async (dbSession) => {
      const reverted = await SessionReportDelivery.updateOne(
        { _id: deliveryId, status: 'sending', claimToken },
        {
          $set: {
            status: previousStatus,
            lastAttemptAt: record.lastAttemptAt,
            lastError: record.lastError || '',
          },
          $inc: { attempts: -1 },
          $unset: { claimToken: 1 },
        },
        { session: dbSession }
      );
      if (Number(reverted?.modifiedCount ?? reverted?.nModified ?? 0) !== 1) {
        throw new Error('Delivery claim revert did not match the active claim');
      }
      await writeDeliveryAudit({
        req,
        actorId: actor,
        action: AUDIT_ACTIONS.retryAborted,
        id: deliveryId,
        reason: cleanReason,
        metadata: {
          sessionId: String(record.session),
          studentId: String(record.student),
          previousStatus,
          attemptedStatus: 'sending',
          newStatus: previousStatus,
          rejection: rejectionCode,
          attempts: previousAttempts,
          duplicateRiskConfirmed: previousStatus === 'unknown',
        },
        before: { status: 'sending', attempts: claimedAttempts, lastAttemptAt: now.toISOString() },
        after: {
          status: previousStatus,
          attempts: previousAttempts,
          lastAttemptAt: toIso(record.lastAttemptAt),
          lastError: sanitizeDeliveryError(record.lastError),
        },
        session: dbSession,
      });
    });
  } catch (error) {
    const recovery = recoveryRequiredError(
      'Retry was not sent, but the delivery claim could not be restored and audited; manual recovery is required',
      { deliveryRef, rejection: rejectionCode, causeCode: error?.code || error?.name || 'unknown' }
    );
    recovery.cause = error;
    throw recovery;
  }
}

/**
 * Explicit, audited manual retry. `failed` is allowed with a reason; `unknown`
 * additionally requires `confirmPossibleDuplicate === true` because the provider
 * may already have delivered the original message. `sent` and `sending` are
 * always refused, so repeat clicks and concurrent requests cannot double-send.
 * After the atomic claim, the current report/recipient source is re-resolved;
 * if the report changed, the claim is rolled back, audited and 409 is returned
 * without calling the provider.
 */
async function retrySessionReportDeliveryManually({
  token,
  reason,
  confirmPossibleDuplicate = false,
  actorId,
  req = null,
}) {
  const deliveryId = decodeSessionReportDeliveryToken(token);
  const cleanReason = normalizeAdminReason(reason);
  const actor = assertAdminActor({ req, actorId });
  assertAdminDeliveryStorageReady();

  const record = asPlain(await SessionReportDelivery.findById(deliveryId).lean());
  if (!record) {
    throw deliveryAdminError(404, 'DELIVERY_NOT_FOUND', 'Session report delivery was not found');
  }
  const previousStatus = String(record.status || '');
  if (previousStatus === 'sent') {
    throw deliveryAdminError(409, 'DELIVERY_ALREADY_SENT', 'Delivery is already marked sent; refusing to send it again');
  }
  if (previousStatus === 'sending') {
    throw deliveryAdminError(409, 'DELIVERY_IN_FLIGHT', 'Delivery is still in flight; resend is refused');
  }
  if (previousStatus === 'unknown') {
    if (confirmPossibleDuplicate !== true) {
      throw deliveryAdminError(
        400,
        'UNKNOWN_RETRY_CONFIRMATION_REQUIRED',
        'Unknown deliveries are never retried automatically; confirmPossibleDuplicate=true is required for an explicit manual retry'
      );
    }
  } else if (previousStatus !== 'failed') {
    throw deliveryAdminError(409, 'DELIVERY_NOT_RETRYABLE', 'Only failed or explicitly confirmed unknown deliveries can be retried');
  }

  const preSource = await resolveDeliverySource(record);
  if (!preSource.student || !preSource.session) {
    throw deliveryAdminError(409, 'DELIVERY_SOURCE_UNAVAILABLE', 'The linked student or session is no longer available for a safe resend');
  }
  if (!preSource.recipientPhone) {
    throw deliveryAdminError(409, 'DELIVERY_RECIPIENT_UNAVAILABLE', 'No recipient phone is available for this delivery');
  }
  if (!preSource.reportEntry) {
    throw deliveryAdminError(
      409,
      'DELIVERY_SOURCE_MISMATCH',
      'The original report/recipient snapshot no longer matches this delivery; resend the report from the session report page instead'
    );
  }
  if (preSource.reportEntry.sentToWhatsApp === true) {
    throw deliveryAdminError(409, 'REPORT_ALREADY_DELIVERED', 'The linked session report is already marked delivered; refusing a duplicate send');
  }

  const now = new Date();
  const claimToken = randomUUID();
  const previousAttempts = Number(record.attempts || 0);
  const previousSnapshot = {
    status: previousStatus,
    attempts: previousAttempts,
    lastAttemptAt: toIso(record.lastAttemptAt),
    lastError: sanitizeDeliveryError(record.lastError),
  };
  let claimed = null;
  let claimedAttempts = previousAttempts + 1;
  let auditStarted = null;

  await withAdminTransaction(async (dbSession) => {
    const claimedDoc = await SessionReportDelivery.findOneAndUpdate(
      { _id: deliveryId, status: previousStatus },
      {
        $set: { status: 'sending', claimToken, lastAttemptAt: now, lastError: '' },
        $inc: { attempts: 1 },
      },
      dbSession ? { returnDocument: 'after', session: dbSession } : { returnDocument: 'after' }
    );
    if (!claimedDoc) {
      throw deliveryAdminError(409, 'DELIVERY_STATE_CONFLICT', 'Delivery state changed before the retry could start; refresh and review it again');
    }
    claimed = asPlain(claimedDoc);
    claimedAttempts = Number(claimed.attempts ?? claimedAttempts);
    const auditResult = await writeDeliveryAudit({
      req,
      actorId: actor,
      action: AUDIT_ACTIONS.retryStarted,
      id: deliveryId,
      reason: cleanReason,
      metadata: {
        sessionId: String(record.session),
        studentId: String(record.student),
        previousStatus,
        newStatus: 'sending',
        attempts: claimedAttempts,
        duplicateRiskConfirmed: previousStatus === 'unknown',
      },
      before: previousSnapshot,
      after: { status: 'sending', attempts: claimedAttempts, lastAttemptAt: now.toISOString() },
      session: dbSession,
    });
    auditStarted = auditResult.entry;
  });

  // Re-resolve the current report + recipient AFTER the claim committed. A
  // teacher edit between pre-resolution and claim must abort, never send stale
  // content, and restore the claim with an explicit audit trail.
  let freshSource = null;
  let verificationFailed = false;
  try {
    freshSource = await resolveDeliverySource(record);
  } catch {
    verificationFailed = true;
  }
  let rejectionCode = null;
  let rejectionMessage = null;
  if (verificationFailed) {
    rejectionCode = 'DELIVERY_SOURCE_VERIFICATION_FAILED';
    rejectionMessage = 'Could not verify the current report before dispatch; retry was not sent';
  } else if (!freshSource || !freshSource.student || !freshSource.session || !freshSource.recipientPhone || !freshSource.reportEntry) {
    rejectionCode = 'DELIVERY_SOURCE_MISMATCH';
    rejectionMessage = 'The report or recipient changed after the retry started; retry was not sent';
  } else if (freshSource.reportEntry.sentToWhatsApp === true) {
    rejectionCode = 'REPORT_ALREADY_DELIVERED';
    rejectionMessage = 'The linked report is already marked delivered; retry was not sent';
  }
  if (rejectionCode) {
    await abortRetryClaimAndAudit({
      req,
      actor,
      deliveryId,
      record,
      previousStatus,
      claimToken,
      previousAttempts,
      claimedAttempts,
      cleanReason,
      now,
      rejectionCode,
    });
    if (verificationFailed) {
      throw deliveryAdminError(503, rejectionCode, rejectionMessage);
    }
    throw deliveryAdminError(409, rejectionCode, rejectionMessage);
  }

  let waResult;
  try {
    waResult = await whatsapp.sendSessionReport(
      freshSource.session,
      freshSource.student,
      freshSource.reportEntry,
      freshSource.recipientPhone
    );
  } catch {
    waResult = { success: false, deliveryUnknown: true, reason: 'Delivery result is unknown' };
  }
  const {
    finalStatus,
    sentAt,
    provider,
    providerMessageId,
    lastError,
  } = providerOutcome(waResult);

  const deliveryRef = createSessionReportDeliveryAuditRef(deliveryId);
  let auditSettled = null;
  let reportMarkedDelivered = false;

  try {
    await withAdminTransaction(async (dbSession) => {
      const settled = await settleSessionReportDelivery({
        id: deliveryId,
        claimToken,
        status: finalStatus,
        provider,
        providerMessageId: finalStatus === 'sent' ? providerMessageId : '',
        lastError,
        sentAt: finalStatus === 'sent' ? sentAt : undefined,
      }, { session: dbSession });
      if (!settled) {
        throw recoveryRequiredError(
          'WhatsApp send was attempted, but the delivery outcome could not be recorded; review the delivery record before another retry',
          { deliveryRef, phase: 'settle', finalStatus }
        );
      }
      if (finalStatus === 'sent') {
        reportMarkedDelivered = await markSessionReportDelivered({
          sessionId: record.session,
          studentId: record.student,
          reportEntry: freshSource.reportEntry,
          sentAt,
          dbSession,
        });
      }
      const auditResult = await writeDeliveryAudit({
        req,
        actorId: actor,
        action: AUDIT_ACTIONS.retrySettled,
        id: deliveryId,
        reason: cleanReason,
        metadata: {
          sessionId: String(record.session),
          studentId: String(record.student),
          previousStatus,
          previousAttemptStatus: 'sending',
          newStatus: finalStatus,
          attempts: claimedAttempts,
          provider: provider || 'unavailable',
          duplicateRiskConfirmed: previousStatus === 'unknown',
          reportMarkedDelivered,
        },
        before: { status: 'sending', attempts: claimedAttempts, lastAttemptAt: now.toISOString() },
        after: {
          status: finalStatus,
          attempts: claimedAttempts,
          sentAt: sentAt ? sentAt.toISOString() : null,
          lastError: sanitizeDeliveryError(lastError),
          provider,
        },
        session: dbSession,
      });
      auditSettled = auditResult.entry;
    });
  } catch (error) {
    if (error?.code === 'DELIVERY_RECOVERY_REQUIRED') throw error;
    console.error('[SessionReportDeliveryAdmin] Recovery required after dispatch:', JSON.stringify({
      deliveryRef,
      phase: 'settle',
      finalStatus,
      causeCode: error?.code || error?.name || 'unknown',
    }));
    const recovery = deliveryAdminError(
      503,
      'DELIVERY_RECOVERY_REQUIRED',
      'WhatsApp send was attempted, but the final delivery state and audit could not be committed; manual recovery is required'
    );
    recovery.cause = error;
    throw recovery;
  }

  const updatedRecord = asPlain(await SessionReportDelivery.findById(deliveryId).lean());
  const fallbackRecord = {
    ...(claimed || record),
    status: finalStatus,
    attempts: claimedAttempts,
    provider,
    providerMessageId: finalStatus === 'sent' ? providerMessageId : '',
    lastError,
    sentAt,
    lastAttemptAt: now,
  };
  const auditIds = [auditStarted?._id, auditSettled?._id].filter(Boolean).map(String);
  return {
    action: 'retry',
    previousStatus,
    newStatus: finalStatus,
    delivery: formatDeliveryForAdmin(updatedRecord || fallbackRecord, {
      session: freshSource.session,
      student: freshSource.student,
    }),
    reportMarkedDelivered,
    auditIds,
  };
}

module.exports = {
  ADMIN_DELIVERY_STATUSES,
  ADMIN_LIST_DEFAULT_LIMIT,
  ADMIN_LIST_MAX_LIMIT,
  ADMIN_REASON_MIN_LENGTH,
  AUDIT_ACTIONS,
  DELIVERY_ENTITY_TYPE,
  confirmSessionReportDeliveryManually,
  createSessionReportDeliveryAuditRef,
  decodeSessionReportDeliveryToken,
  encodeSessionReportDeliveryToken,
  formatDeliveryForAdmin,
  listSessionReportDeliveries,
  recoverStaleSessionReportDeliveryManually,
  retrySessionReportDeliveryManually,
  sanitizeDeliveryError,
};
