function normalizeEgyptDigits(digits) {
  if (/^2001\d{9}$/.test(digits)) {
    return '+20' + digits.slice(3);
  }
  if (/^201\d{9}$/.test(digits)) {
    return '+' + digits;
  }
  return null;
}

function normalizePhone(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';

  let compact = raw.replace(/[\s().-]/g, '');
  if (compact.startsWith('00')) compact = '+' + compact.slice(2);

  if (compact.startsWith('+')) {
    const digits = compact.slice(1).replace(/\D/g, '');
    const egyptNormalized = normalizeEgyptDigits(digits);
    if (egyptNormalized) return egyptNormalized;
    return digits.length >= 8 && digits.length <= 15 ? '+' + digits : '';
  }

  const digits = compact.replace(/\D/g, '');
  if (!digits) return '';

  // Egypt local mobile format: 01XXXXXXXXX -> +201XXXXXXXXX
  if (/^01\d{9}$/.test(digits)) {
    return '+20' + digits.slice(1);
  }

  // Egypt international without + (201XXXXXXXXX or 2001XXXXXXXXX)
  const egyptNormalized = normalizeEgyptDigits(digits);
  if (egyptNormalized) {
    return egyptNormalized;
  }

  return digits.length >= 8 && digits.length <= 15 ? '+' + digits : '';
}

function maskPhone(value) {
  const normalized = normalizePhone(value);
  if (!normalized) return '';
  const suffix = normalized.slice(-4);
  const prefix = normalized.startsWith('+') ? normalized.slice(0, Math.min(4, normalized.length - 4)) : '';
  return `${prefix}••••${suffix}`;
}

function syntheticPhoneEmail(value, role = 'teacher') {
  const normalized = normalizePhone(value);
  if (!normalized) return '';
  const digits = normalized.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return '';
  const safeRole = ['teacher', 'student', 'guardian'].includes(String(role || '').toLowerCase())
    ? String(role).toLowerCase()
    : 'user';
  return `${safeRole}-phone-${digits}@phone.wahywanamaa.local`;
}

function allSyntheticPhoneEmails(value) {
  const roles = ['teacher', 'student', 'guardian', 'user'];
  return Array.from(new Set(roles.map((r) => syntheticPhoneEmail(value, r)).filter(Boolean)));
}

// Children created from a guardian account have no real inbox. The address only
// satisfies the unique `email` index and must never be shown in any UI.
const MANAGED_CHILD_EMAIL_DOMAIN = 'family.wahywanamaa.local';

function syntheticManagedChildEmail(guardianId, randomToken) {
  const owner = String(guardianId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 12) || 'guardian';
  const token = String(randomToken || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 24);
  if (!token) return '';
  return `child-${owner}-${token}@${MANAGED_CHILD_EMAIL_DOMAIN}`;
}

function isManagedChildEmail(value) {
  return new RegExp(`@${MANAGED_CHILD_EMAIL_DOMAIN.replace(/\./g, '\\.')}$`, 'i')
    .test(String(value || '').trim());
}

function isSyntheticAccountEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email.endsWith('@phone.wahywanamaa.local') || isManagedChildEmail(email);
}

module.exports = {
  normalizePhone,
  maskPhone,
  syntheticPhoneEmail,
  allSyntheticPhoneEmails,
  syntheticManagedChildEmail,
  isManagedChildEmail,
  isSyntheticAccountEmail,
  MANAGED_CHILD_EMAIL_DOMAIN,
};
