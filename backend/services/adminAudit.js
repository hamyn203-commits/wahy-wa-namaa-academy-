const AdminAuditLog = require('../models/AdminAuditLog');

/**
 * Keys whose *values* must never reach the audit log.
 *
 * AUD-REF: the previous rule dropped any key containing "reference", which silently
 * erased `referenceNumber` (bank transfer reference) and `paymentReference`
 * (donation reference) — exactly the evidence a financial audit needs. The list
 * below targets sensitive material only, so bank/payment references are preserved
 * while proof references, signed URLs and credentials are still scrubbed.
 */
const SENSITIVE_KEY_FRAGMENTS = [
  'proofreference',
  'receipturl',
  'signedurl',
  'presigned',
  'token',
  'password',
  'passwd',
  'secret',
  'authorization',
  'cookie',
  'apikey',
  'privatekey',
];

function normalizeKey(key) {
  return String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isSensitiveKey(key) {
  const normalized = normalizeKey(key);
  if (!normalized) return false;
  // A bare `url` key is treated as sensitive because it is the most likely place
  // for a short-lived signed link; descriptive keys such as `actionUrl` stay.
  if (normalized === 'url') return true;
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function safeMetadata(value, depth = 0, seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return depth === 0 ? {} : value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toHexString === 'function') return String(value);
  if (seen.has(value)) return '[Circular]';
  if (depth >= 6) return '[MaxDepth]';

  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((entry) => safeMetadata(entry, depth + 1, seen));
  }

  const allowed = {};
  for (const [key, item] of Object.entries(value)) {
    if (isSensitiveKey(key)) continue;
    allowed[key] = item && typeof item === 'object' ? safeMetadata(item, depth + 1, seen) : item;
  }
  return allowed;
}

async function logAdminAction({
  req,
  actorId,
  action,
  entityType,
  entityId,
  reason = '',
  metadata = {},
  before = null,
  after = null,
  session = null,
}) {
  const actor = req?.user?.id || actorId;
  if (!actor || !action || !entityType || !entityId) return null;

  const payload = {
    actor,
    action,
    entityType,
    entityId: String(entityId),
    reason: String(reason || '').trim().slice(0, 1000),
    metadata: safeMetadata(metadata),
    before: before === null ? null : safeMetadata(before),
    after: after === null ? null : safeMetadata(after),
    request: {
      method: req?.method,
      path: req?.originalUrl || req?.path,
      ip: req?.ip,
      userAgent: String(req?.get?.('user-agent') || '').slice(0, 300),
    },
  };

  if (session) {
    const created = await AdminAuditLog.create([payload], { session });
    return Array.isArray(created) ? created[0] : created;
  }

  return AdminAuditLog.create(payload);
}

module.exports = { logAdminAction };
