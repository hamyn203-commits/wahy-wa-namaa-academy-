'use strict';

const { createHash, randomUUID } = require('node:crypto');
const SessionReportDelivery = require('../models/SessionReportDelivery');

const STALE_SENDING_AFTER_MS = 10 * 60 * 1000;

const REPORT_FIELDS = [
  'memorizationScore',
  'tajweedScore',
  'surahRecited',
  'fromAyah',
  'toAyah',
  'nextHomework',
  'notes',
];

function normalizeWhatsAppRecipientPhone(phone) {
  if ((typeof phone !== 'string' && typeof phone !== 'number')
    || (typeof phone === 'number' && (!Number.isSafeInteger(phone) || phone <= 0))) {
    throw new TypeError('Invalid WhatsApp recipient phone');
  }

  let digits = String(phone).replace(/\D/g, '');
  if (digits.startsWith('01') && digits.length === 11) {
    digits = '2' + digits;
  }
  if (digits.startsWith('05') && digits.length === 10) {
    digits = '966' + digits.substring(1);
  }
  if (!/^[1-9]\d{7,14}$/.test(digits)) {
    throw new TypeError('Invalid WhatsApp recipient phone');
  }
  return `+${digits}`;
}

function createReportContentFingerprint({ sessionId, studentId, report }) {
  const canonicalReport = REPORT_FIELDS.map((field) => [field, report[field] ?? null]);
  return createHash('sha256')
    .update(JSON.stringify([String(sessionId), String(studentId), canonicalReport]))
    .digest('hex');
}

function createReportFingerprint({ sessionId, studentId, report, recipientPhone }) {
  const normalizedRecipientPhone = normalizeWhatsAppRecipientPhone(recipientPhone);
  const canonicalReport = REPORT_FIELDS.map((field) => [field, report[field] ?? null]);
  return createHash('sha256')
    .update(JSON.stringify([String(sessionId), String(studentId), normalizedRecipientPhone, canonicalReport]))
    .digest('hex');
}

function createReportCardClientId({ sessionId, studentId, guardianUserId, report }) {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([
      createReportContentFingerprint({ sessionId, studentId, report }),
      String(guardianUserId),
    ]))
    .digest('hex');
  return `session_report_${fingerprint}`;
}

async function claimSessionReportDelivery({ sessionId, studentId, report, recipientPhone }) {
  const fingerprint = createReportFingerprint({ sessionId, studentId, report, recipientPhone });
  const id = `session_report_${String(sessionId)}_${String(studentId)}_${fingerprint}`;
  const claimToken = randomUUID();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_SENDING_AFTER_MS);

  await SessionReportDelivery.updateOne(
    { _id: id, status: 'sending', lastAttemptAt: { $lt: staleBefore } },
    { $set: { status: 'unknown', lastError: 'Delivery claim expired before the provider result was recorded' } }
  );

  const retried = await SessionReportDelivery.findOneAndUpdate(
    { _id: id, status: 'failed' },
    {
      $set: { status: 'sending', claimToken, lastAttemptAt: now, lastError: '' },
      $inc: { attempts: 1 },
    },
    { returnDocument: 'after' }
  );
  if (retried) return { acquired: true, claimToken, record: retried };

  try {
    const record = await SessionReportDelivery.create({
      _id: id,
      session: sessionId,
      student: studentId,
      fingerprint,
      status: 'sending',
      claimToken,
      attempts: 1,
      lastAttemptAt: now,
    });
    return { acquired: true, claimToken, record };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const record = await SessionReportDelivery.findById(id).lean();
    if (!record) throw error;
    return { acquired: false, claimToken: '', record };
  }
}

async function settleSessionReportDelivery(
  { id, claimToken, status, provider = '', providerMessageId = '', lastError = '', sentAt },
  options = {}
) {
  if (!['sent', 'unknown', 'failed'].includes(status)) {
    throw new TypeError('Invalid session report delivery status');
  }
  const fields = { status, provider, providerMessageId, lastError };
  if (status === 'sent') fields.sentAt = sentAt || new Date();

  const result = await SessionReportDelivery.updateOne(
    { _id: id, status: { $in: ['sending', 'unknown'] }, claimToken },
    { $set: fields, $unset: { claimToken: 1 } },
    options?.session ? { session: options.session } : undefined
  );
  return Number(result?.modifiedCount ?? result?.nModified ?? 0) === 1;
}

module.exports = {
  claimSessionReportDelivery,
  createReportCardClientId,
  createReportContentFingerprint,
  createReportFingerprint,
  settleSessionReportDelivery,
  STALE_SENDING_AFTER_MS,
};
