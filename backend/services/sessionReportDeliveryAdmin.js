'use strict';

/**
 * US-025 — admin workflow for session report deliveries whose outcome is not
 * safely deliverable by automation (`sending`, `unknown`, `failed`).
 *
 * Safety rules:
 * - Listing is read-only. It never mutates stale `sending` claims and never sends.
 * - `unknown` deliveries are never resent automatically. A manual retry needs
 *   an explicit `confirmPossibleDuplicate: true` decision plus a reason.
 * - `sent` deliveries and in-flight `sending` deliveries cannot be retried, and
 *   the original report/recipient fingerprint must still match the stored record.
 * - Every manual state decision writes an AdminAuditLog entry (actor, action,
 *   timestamp, reason, before/after status). Audit writes are fail-closed.
 */

const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const SessionReportDelivery = require('../models/SessionReportDelivery');
const Session = require('../models/Session');
const User = require('../models/User');
const scheduler = require('./scheduler');
const whatsapp = require('./whatsapp');
const { logAdminAction } = require('./adminAudit');
const {
  STALE_SENDING_AFTER_MS,
  createReportContentFingerprint,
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

const AUDIT_ACTIONS = Object.freeze({
  confirmDelivered: 'report-delivery.confirm-delivered',
  retryStarted: 'report-delivery.manual-retry-started',
  retrySettled: 'report-delivery.manual-retry-settled',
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

function normalizeAdminDeliveryId(id) {
  if (typeof id !== 'string') {
    throw deliveryAdminError(400, 'INVALID_DELIVERY_ID', 'A delivery id is required');
  }
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 512 || /[\u0000-\u001f]/.test(trimmed)) {
    throw deliveryAdminError(400, 'INVALID_DELIVERY_ID', 'Invalid delivery id');
  }
  return trimmed;
}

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

function formatDeliveryForAdmin(record, { session = null, student = null, now = Date.now() } = {}) {
  const plain = asPlain(record) || {};
  const status = String(plain.status || '');
  const lastAttemptAt = plain.lastAttemptAt || null;
  const lastAttemptMs = lastAttemptAt ? new Date(lastAttemptAt).getTime() : NaN;
  const staleClaim = status === 'sending'
    && Number.isFinite(lastAttemptMs)
    && (now - lastAttemptMs) > STALE_SENDING_AFTER_MS;
  return {
    id: String(plain._id || ''),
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
    // numbers, emails and claim tokens are never serialized by this DTO.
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
    },
  };
}

async function listSessionReportDeliveries({ status, session, student, page, limit } = {}) {
  const statuses = parseAdminStatuses(status);
  const sessionId = parseObjectIdFilter(session, 'INVALID_SESSION_ID', 'session');
  const studentId = parseObjectIdFilter(student, 'INVALID_STUDENT_ID', 'student');
  const parsedPage = parseBoundedInteger(page, 1, 1, ADMIN_LIST_MAX_PAGE);
  const parsedLimit = parseBoundedInteger(limit, ADMIN_LIST_DEFAULT_LIMIT, 1, ADMIN_LIST_MAX_LIMIT);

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
  try {
    entry = await logAdminAction({
      req,
      actorId,
      action,
      entityType: DELIVERY_ENTITY_TYPE,
      entityId: id,
      reason,
      metadata,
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
  return entry;
}

function canStartAdminTransaction() {
  if (typeof mongoose.startSession !== 'function') return false;
  if (mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession) return true;
  return mongoose.connection?.readyState === 1;
}

async function withAdminTransaction(work) {
  if (!canStartAdminTransaction()) {
    return work(null);
  }
  const dbSession = await mongoose.startSession();
  try {
    let result;
    await dbSession.withTransaction(async () => {
      result = await work(dbSession);
    });
    return result;
  } finally {
    await dbSession.endSession();
  }
}

async function markSessionReportDelivered({
  sessionId,
  studentId,
  reportEntry,
  reportVersion,
  sentAt,
  dbSession = null,
}) {
  const storedVersion = String(reportEntry?.reportVersion || '');
  const elemMatch = { student: studentId };
  if (storedVersion) elemMatch.reportVersion = storedVersion;
  const setFields = {
    'studentReports.$.sentToWhatsApp': true,
    'studentReports.$.sentAt': sentAt,
  };
  if (!storedVersion && reportVersion) {
    setFields['studentReports.$.reportVersion'] = reportVersion;
  }
  const result = await Session.updateOne(
    { _id: sessionId, studentReports: { $elemMatch: elemMatch } },
    { $set: setFields },
    dbSession ? { session: dbSession } : undefined
  );
  return Number(result?.modifiedCount ?? result?.nModified ?? 0) === 1;
}

async function revertSessionReportDeliveredMarker({
  sessionId,
  studentId,
  reportEntry,
  reportVersion,
  dbSession = null,
}) {
  const storedVersion = String(reportEntry?.reportVersion || '');
  const elemMatch = { student: studentId };
  if (storedVersion) elemMatch.reportVersion = storedVersion;
  else if (reportVersion) elemMatch.reportVersion = reportVersion;
  await Session.updateOne(
    { _id: sessionId, studentReports: { $elemMatch: elemMatch } },
    { $set: { 'studentReports.$.sentToWhatsApp': false }, $unset: { 'studentReports.$.sentAt': 1 } },
    dbSession ? { session: dbSession } : undefined
  );
}

/**
 * Explicit admin decision that an `unknown` delivery was in fact delivered.
 * This never calls the WhatsApp provider and never increments `attempts`.
 */
async function confirmSessionReportDeliveryManually({ id, reason, actorId, req = null }) {
  const deliveryId = normalizeAdminDeliveryId(id);
  const cleanReason = normalizeAdminReason(reason);
  const actor = assertAdminActor({ req, actorId });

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
  const reportVersion = source.reportEntry
    ? createReportContentFingerprint({
      sessionId: record.session,
      studentId: record.student,
      report: source.reportEntry,
    })
    : '';
  const previousAttempts = Number(record.attempts || 0);

  const result = await withAdminTransaction(async (dbSession) => {
    const updatedDoc = await SessionReportDelivery.findOneAndUpdate(
      { _id: deliveryId, status: 'unknown' },
      { $set: { status: 'sent', sentAt: now }, $unset: { claimToken: 1 } },
      dbSession ? { new: true, session: dbSession } : { new: true }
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
        reportVersion,
        sentAt: now,
        dbSession,
      });
    }
    let auditEntry = null;
    try {
      auditEntry = await writeDeliveryAudit({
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
    } catch (auditError) {
      if (!dbSession) {
        // Standalone fallback: compensate the manual edits so an unaudited
        // confirmation never remains committed.
        try {
          const revertSet = { status: 'unknown', lastAttemptAt: record.lastAttemptAt, lastError: record.lastError || '' };
          const revertUnset = {};
          if (record.sentAt) revertSet.sentAt = record.sentAt;
          else revertUnset.sentAt = 1;
          if (record.claimToken) revertSet.claimToken = record.claimToken;
          else revertUnset.claimToken = 1;
          await SessionReportDelivery.updateOne(
            { _id: deliveryId, status: 'sent' },
            { $set: revertSet, ...(Object.keys(revertUnset).length ? { $unset: revertUnset } : {}) }
          );
          if (reportMarkedDelivered && source.reportEntry?.sentToWhatsApp !== true) {
            await revertSessionReportDeliveredMarker({
              sessionId: record.session,
              studentId: record.student,
              reportEntry: source.reportEntry,
              reportVersion,
            });
          }
        } catch {
          // Leave the original audit error as the action result.
        }
      }
      throw auditError;
    }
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
 * Explicit, audited manual retry. `failed` is allowed with a reason; `unknown`
 * additionally requires `confirmPossibleDuplicate === true` because the provider
 * may already have delivered the original message. `sent` and `sending` are
 * always refused, so repeat clicks and concurrent requests cannot double-send.
 */
async function retrySessionReportDeliveryManually({
  id,
  reason,
  confirmPossibleDuplicate = false,
  actorId,
  req = null,
}) {
  const deliveryId = normalizeAdminDeliveryId(id);
  const cleanReason = normalizeAdminReason(reason);
  const actor = assertAdminActor({ req, actorId });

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

  const source = await resolveDeliverySource(record);
  if (!source.student || !source.session) {
    throw deliveryAdminError(409, 'DELIVERY_SOURCE_UNAVAILABLE', 'The linked student or session is no longer available for a safe resend');
  }
  if (!source.recipientPhone) {
    throw deliveryAdminError(409, 'DELIVERY_RECIPIENT_UNAVAILABLE', 'No recipient phone is available for this delivery');
  }
  if (!source.reportEntry) {
    throw deliveryAdminError(
      409,
      'DELIVERY_SOURCE_MISMATCH',
      'The original report/recipient snapshot no longer matches this delivery; resend the report from the session report page instead'
    );
  }
  if (source.reportEntry.sentToWhatsApp === true) {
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
      dbSession ? { new: true, session: dbSession } : { new: true }
    );
    if (!claimedDoc) {
      throw deliveryAdminError(409, 'DELIVERY_STATE_CONFLICT', 'Delivery state changed before the retry could start; refresh and review it again');
    }
    claimed = asPlain(claimedDoc);
    claimedAttempts = Number(claimed.attempts ?? claimedAttempts);
    try {
      auditStarted = await writeDeliveryAudit({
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
    } catch (auditError) {
      if (!dbSession) {
        try {
          await SessionReportDelivery.updateOne(
            { _id: deliveryId, status: 'sending', claimToken },
            {
              $set: {
                status: previousStatus,
                lastAttemptAt: record.lastAttemptAt,
                lastError: record.lastError || '',
              },
              $inc: { attempts: -1 },
              $unset: { claimToken: 1 },
            }
          );
        } catch {
          // A leftover `sending` claim is converted to `unknown` (never auto-retried) later.
        }
      }
      throw auditError;
    }
  });

  let waResult;
  try {
    waResult = await whatsapp.sendSessionReport(
      source.session,
      source.student,
      source.reportEntry,
      source.recipientPhone
    );
  } catch {
    waResult = { success: false, deliveryUnknown: true, reason: 'Delivery result is unknown' };
  }

  let finalStatus = 'failed';
  let lastError = '';
  let provider = '';
  let providerMessageId = '';
  let sentAt = null;
  if (waResult?.success === true) {
    finalStatus = 'sent';
    sentAt = new Date();
    provider = String(waResult.provider || '');
    providerMessageId = String(waResult.data?.messages?.[0]?.id || waResult.data?.sid || '');
  } else if (waResult?.deliveryUnknown === true) {
    finalStatus = 'unknown';
    provider = String(waResult.provider || '');
    lastError = String(waResult.reason || 'Delivery result is unknown').slice(0, ADMIN_ERROR_MAX_LENGTH);
  } else {
    finalStatus = 'failed';
    provider = String(waResult?.provider || '');
    lastError = String(waResult?.reason || 'WhatsApp provider rejected the message').slice(0, ADMIN_ERROR_MAX_LENGTH);
  }

  const reportVersion = createReportContentFingerprint({
    sessionId: record.session,
    studentId: record.student,
    report: source.reportEntry,
  });
  let auditSettled = null;
  let reportMarkedDelivered = false;

  await withAdminTransaction(async (dbSession) => {
    const settled = await settleSessionReportDelivery({
      id: deliveryId,
      claimToken,
      status: finalStatus,
      provider,
      providerMessageId: finalStatus === 'sent' ? providerMessageId : '',
      lastError,
      sentAt: finalStatus === 'sent' ? sentAt : undefined,
    }, dbSession ? { session: dbSession } : {});
    if (!settled) {
      throw deliveryAdminError(409, 'DELIVERY_STATE_CONFLICT', 'Delivery state changed before the retry result could be recorded');
    }
    if (finalStatus === 'sent') {
      reportMarkedDelivered = await markSessionReportDelivered({
        sessionId: record.session,
        studentId: record.student,
        reportEntry: source.reportEntry,
        reportVersion,
        sentAt,
        dbSession,
      });
    }
    try {
      auditSettled = await writeDeliveryAudit({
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
    } catch (auditError) {
      if (!dbSession) {
        // Standalone fallback: move the claim back to `sending` (never auto-sent)
        // so an unaudited outcome is not presented as a confirmed terminal state.
        try {
          const revertUpdate = {
            $set: {
              status: 'sending',
              claimToken,
              lastAttemptAt: now,
              lastError: '',
              provider: '',
              providerMessageId: '',
            },
          };
          if (finalStatus === 'sent') revertUpdate.$unset = { sentAt: 1 };
          await SessionReportDelivery.updateOne({ _id: deliveryId, status: finalStatus }, revertUpdate);
          if (finalStatus === 'sent' && reportMarkedDelivered && source.reportEntry?.sentToWhatsApp !== true) {
            await revertSessionReportDeliveredMarker({
              sessionId: record.session,
              studentId: record.student,
              reportEntry: source.reportEntry,
              reportVersion,
            });
          }
        } catch {
          // The retry-started audit still proves the attempt; stale claims are never auto-retried.
        }
      }
      throw auditError;
    }
  });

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
      session: source.session,
      student: source.student,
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
  formatDeliveryForAdmin,
  listSessionReportDeliveries,
  retrySessionReportDeliveryManually,
  sanitizeDeliveryError,
};
