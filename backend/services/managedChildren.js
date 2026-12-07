'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');
const Student = require('../models/Student');
const Guardian = require('../models/Guardian');
const {
  syntheticManagedChildEmail,
  isManagedChildEmail,
  normalizePhone,
} = require('../utils/phone');

const MAX_CHILDREN_PER_GUARDIAN = 10;
const MIN_CHILD_AGE = 4;
const MAX_MANAGED_CHILD_AGE = 17;
const CHILD_LOGIN_CODE_PREFIX = 'WN-KID-';
const PIN_MIN_LENGTH = 4;
const PIN_MAX_LENGTH = 6;
const QR_TTL_MS = 5 * 60 * 1000;
const TRACKS = ['memorization', 'tajweed_ijazah', 'kids_foundation'];
const LEVELS = ['beginner', 'intermediate', 'advanced', 'ijazah'];
const RELATIONSHIPS = ['father', 'mother', 'guardian'];
const AVATAR_PRESETS = [
  'star', 'moon', 'flower', 'rocket', 'cat', 'lion', 'bird', 'book', 'heart', 'crown',
];
const TRACK_LABELS = {
  memorization: 'حفظ القرآن الكريم',
  tajweed_ijazah: 'التجويد والإجازة',
  kids_foundation: 'تأسيس ونور البيان',
};

function httpError(message, status = 400, code = '') {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

function normalizeChildLoginCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function generateChildLoginCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let index = 0; index < bytes.length; index += 1) {
    suffix += alphabet[bytes[index] % alphabet.length];
  }
  return `${CHILD_LOGIN_CODE_PREFIX}${suffix}`;
}

function normalizePin(value) {
  const pin = String(value == null ? '' : value).trim();
  return /^\d+$/.test(pin) ? pin : '';
}

function isWeakPin(pin) {
  const value = normalizePin(pin);
  if (!value) return true;
  if (value.length < PIN_MIN_LENGTH || value.length > PIN_MAX_LENGTH) return true;
  if (new Set(value.split('')).size === 1) return true;
  const digits = value.split('').map(Number);
  const ascending = digits.every((digit, index) => index === 0 || digit === digits[index - 1] + 1);
  const descending = digits.every((digit, index) => index === 0 || digit === digits[index - 1] - 1);
  return ascending || descending;
}

function generatePin(length = 4) {
  const size = Math.min(PIN_MAX_LENGTH, Math.max(PIN_MIN_LENGTH, Number(length) || 4));
  let pin = '';
  do {
    pin = String(crypto.randomInt(0, 10 ** size)).padStart(size, '0');
  } while (isWeakPin(pin));
  return pin;
}

async function hashPin(pin) {
  return bcrypt.hash(normalizePin(pin), 12);
}

async function verifyPin(pin, hash) {
  const value = normalizePin(pin);
  if (!value || !hash) return false;
  return bcrypt.compare(value, String(hash));
}

function hashQrToken(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function buildQrLoginUrl(baseUrl, code, token) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  const query = `child=${encodeURIComponent(code || '')}&qr=${encodeURIComponent(token || '')}`;
  return `${origin}/login?${query}`;
}

/**
 * Validate and normalize the 20-second "add my child" card.
 * Only the fields a parent can reasonably answer are accepted.
 */
function validateChildProfileInput(raw, { partial = false } = {}) {
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const errors = {};
  const value = {};

  const has = (key) => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;

  if (!partial || has('name')) {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2) {
      errors.name = 'اسم الطفل مطلوب (حرفان على الأقل)';
    } else if (name.length > 100) {
      errors.name = 'اسم الطفل طويل جداً';
    } else {
      value.name = name;
    }
  }

  if (!partial || has('age')) {
    const age = Number(body.age);
    if (!Number.isInteger(age) || age < MIN_CHILD_AGE || age > MAX_MANAGED_CHILD_AGE) {
      errors.age = `عمر الطفل يجب أن يكون بين ${MIN_CHILD_AGE} و ${MAX_MANAGED_CHILD_AGE} سنة`;
    } else {
      value.age = age;
    }
  }

  if (!partial || has('gender')) {
    const gender = String(body.gender || '').trim().toLowerCase();
    if (!['male', 'female'].includes(gender)) {
      errors.gender = 'يرجى تحديد نوع الطفل (ولد أو بنت)';
    } else {
      value.gender = gender;
    }
  }

  if (has('relationship')) {
    const relationship = String(body.relationship || '').trim().toLowerCase();
    if (!RELATIONSHIPS.includes(relationship)) {
      errors.relationship = 'صلة القرابة غير صحيحة';
    } else {
      value.relationship = relationship;
    }
  } else if (!partial) {
    value.relationship = 'guardian';
  }

  if (has('preferredTrack')) {
    const track = String(body.preferredTrack || '').trim();
    if (!TRACKS.includes(track)) {
      errors.preferredTrack = 'المسار التعليمي غير صحيح';
    } else {
      value.preferredTrack = track;
    }
  }

  if (has('currentLevel')) {
    const level = String(body.currentLevel || '').trim();
    if (!LEVELS.includes(level)) {
      errors.currentLevel = 'المستوى الدراسي غير صحيح';
    } else {
      value.currentLevel = level;
    }
  }

  if (has('memorizedJuz')) {
    const juz = Number(body.memorizedJuz);
    if (!Number.isInteger(juz) || juz < 0 || juz > 30) {
      errors.memorizedJuz = 'عدد الأجزاء المحفوظة يجب أن يكون بين 0 و 30';
    } else {
      value.memorizedJuz = juz;
    }
  }

  if (has('avatarPreset')) {
    const preset = String(body.avatarPreset || '').trim().toLowerCase();
    if (preset && !AVATAR_PRESETS.includes(preset)) {
      errors.avatarPreset = 'الصورة الرمزية غير متاحة';
    } else {
      value.avatarPreset = preset;
    }
  }

  return { ok: Object.keys(errors).length === 0, errors, value };
}

function isMinorManagedChild(user) {
  if (!user) return false;
  if (user.isManagedChild === true) return true;
  const age = Number(user.age);
  return Number.isFinite(age) && age > 0 && age < 18;
}

async function getOrCreateGuardianProfile(guardianUserId) {
  let guardian = await Guardian.findOne({ user: guardianUserId });
  if (!guardian) {
    guardian = await Guardian.create({ user: guardianUserId, children: [] });
  }
  if (guardian.isActive === false) {
    throw httpError('حساب ولي الأمر موقوف من الإدارة. يرجى التواصل مع الدعم.', 403, 'GUARDIAN_DEACTIVATED');
  }
  return guardian;
}

async function createManagedChild({ guardianUserId, rawProfile = {} } = {}) {
  if (!guardianUserId) {
    throw httpError('حساب ولي الأمر غير معروف', 401, 'GUARDIAN_REQUIRED');
  }

  const validation = validateChildProfileInput(rawProfile);
  if (!validation.ok) {
    throw httpError('بيانات الطفل غير مكتملة', 400, 'CHILD_PROFILE_INVALID', validation.errors);
  }

  const guardian = await getOrCreateGuardianProfile(guardianUserId);
  if ((guardian.children || []).length >= MAX_CHILDREN_PER_GUARDIAN) {
    throw httpError(
      `لا يمكن إضافة أكثر من ${MAX_CHILDREN_PER_GUARDIAN} أبناء لحساب الأسرة الواحد`,
      409,
      'CHILD_LIMIT_REACHED',
    );
  }

  const profile = validation.value;
  const relationship = profile.relationship || 'guardian';
  const enrollmentSection = profile.gender === 'female' ? 'ladies' : 'men_children';
  const now = new Date();

  let syntheticEmail = '';
  for (let attempt = 0; attempt < 6 && !syntheticEmail; attempt += 1) {
    const candidate = syntheticManagedChildEmail(guardianUserId, crypto.randomBytes(8).toString('hex'));
    if (!candidate) continue;
    const exists = await User.exists({ email: candidate }).catch(() => null);
    if (!exists) syntheticEmail = candidate;
  }
  if (!syntheticEmail) {
    throw httpError('تعذر تجهيز ملف الطفل، حاول مرة أخرى', 503, 'CHILD_EMAIL_GENERATION_FAILED');
  }

  let createdUser = null;
  let createdStudent = null;
  try {
    createdUser = await User.create({
      name: profile.name,
      email: syntheticEmail,
      // A random secret the family never sees. Login is PIN/QR only.
      password: `${crypto.randomBytes(24).toString('base64url')}Aa1!`,
      role: 'student',
      guardian: guardianUserId,
      managedByGuardian: guardianUserId,
      isManagedChild: true,
      age: profile.age,
      gender: profile.gender,
      enrollmentSection,
      preferredTrack: profile.preferredTrack || 'memorization',
      currentLevel: profile.currentLevel || 'beginner',
      memorizedJuz: profile.memorizedJuz || 0,
      avatarPreset: profile.avatarPreset || '',
      onboarding: { required: false, completed: true, trackSelected: Boolean(profile.preferredTrack) },
      privacyConsent: {
        termsAcceptedAt: now,
        parentalConsentVerified: true,
        parentalConsentAt: now,
        parentalConsentMethod: 'guardian_created_child',
        parentalConsentVerifiedBy: guardianUserId,
      },
    });

    createdStudent = await Student.create({
      user: createdUser._id,
      name: profile.name,
      plan: TRACK_LABELS[profile.preferredTrack || 'memorization'] || TRACK_LABELS.memorization,
      level: profile.currentLevel === 'beginner' ? 'مبتدئ' : 'متقدم',
    });

    await Guardian.updateOne(
      { _id: guardian._id },
      {
        $push: {
          children: {
            student: createdUser._id,
            relationship,
            addedAt: now,
            permissions: {
              viewProgress: true,
              viewGrades: true,
              viewAttendance: true,
              receiveNotifications: true,
              approveEnrollments: true,
            },
          },
        },
      },
    );

    await User.updateOne(
      { _id: guardianUserId },
      { $addToSet: { children: createdUser._id } },
    );

    return presentManagedChild(createdUser, { relationship, loginCode: null });
  } catch (error) {
    if (createdStudent?._id) {
      await Student.deleteOne({ _id: createdStudent._id }).catch(() => {});
    }
    if (createdUser?._id) {
      await User.deleteOne({ _id: createdUser._id }).catch(() => {});
    }
    if (error?.status) throw error;
    throw httpError('تعذر إنشاء ملف الطفل، حاول مرة أخرى', 500, 'CHILD_CREATE_FAILED');
  }
}

function presentManagedChild(user, { relationship = 'guardian', loginCode = undefined } = {}) {
  const raw = typeof user?.toObject === 'function' ? user.toObject() : { ...(user || {}) };
  const payload = {
    studentId: raw._id,
    name: raw.name,
    age: raw.age,
    gender: raw.gender,
    relationship,
    avatar: raw.avatar || '',
    avatarPreset: raw.avatarPreset || '',
    preferredTrack: raw.preferredTrack,
    currentLevel: raw.currentLevel,
    memorizedJuz: raw.memorizedJuz,
    enrollmentSection: raw.enrollmentSection,
    isManagedChild: raw.isManagedChild === true,
    hasRealEmail: raw.email ? !isManagedChildEmail(raw.email) : false,
  };
  if (loginCode !== undefined) {
    payload.childLoginCode = loginCode || null;
    payload.hasKidAccess = Boolean(loginCode);
  }
  return payload;
}

async function findManagedChildForGuardian({ guardianUserId, studentId } = {}) {
  if (!studentId || !mongoose.Types.ObjectId.isValid(String(studentId))) {
    throw httpError('معرّف الطالب غير صالح', 400, 'INVALID_STUDENT_ID');
  }
  const guardian = await Guardian.findOne({
    user: guardianUserId,
    'children.student': studentId,
  });
  if (!guardian) {
    throw httpError('هذا الطفل غير مرتبط بحساب ولي الأمر', 403, 'CHILD_NOT_LINKED');
  }
  const child = await User.findOne({ _id: studentId, role: 'student' });
  if (!child) {
    throw httpError('ملف الطفل غير موجود', 404, 'CHILD_NOT_FOUND');
  }
  const ownsProfile = child.isManagedChild === true
    && String(child.managedByGuardian || '') === String(guardianUserId);
  return { guardian, child, ownsProfile };
}

async function updateManagedChildProfile({ guardianUserId, studentId, rawProfile = {} } = {}) {
  const { guardian, child, ownsProfile } = await findManagedChildForGuardian({ guardianUserId, studentId });
  if (!ownsProfile) {
    throw httpError(
      'هذا الحساب أنشأه الطالب بنفسه؛ لا يمكن تعديل بياناته الأساسية من حساب ولي الأمر',
      403,
      'CHILD_PROFILE_NOT_OWNED',
    );
  }

  const validation = validateChildProfileInput(rawProfile, { partial: true });
  if (!validation.ok) {
    throw httpError('بيانات الطفل غير مكتملة', 400, 'CHILD_PROFILE_INVALID', validation.errors);
  }
  const updates = {};
  const value = validation.value;
  if (value.name !== undefined) updates.name = value.name;
  if (value.age !== undefined) updates.age = value.age;
  if (value.gender !== undefined) {
    updates.gender = value.gender;
    updates.enrollmentSection = value.gender === 'female' ? 'ladies' : 'men_children';
  }
  if (value.preferredTrack !== undefined) updates.preferredTrack = value.preferredTrack;
  if (value.currentLevel !== undefined) updates.currentLevel = value.currentLevel;
  if (value.memorizedJuz !== undefined) updates.memorizedJuz = value.memorizedJuz;
  if (value.avatarPreset !== undefined) updates.avatarPreset = value.avatarPreset;

  if (!Object.keys(updates).length) {
    throw httpError('لا توجد بيانات للتحديث', 400, 'CHILD_PROFILE_EMPTY');
  }

  const updated = await User.findByIdAndUpdate(child._id, { $set: updates }, { new: true });
  if (updates.name) {
    await Student.updateOne({ user: child._id }, { $set: { name: updates.name } }).catch(() => {});
  }

  const link = (guardian.children || []).find(
    (entry) => String(entry.student?._id || entry.student) === String(child._id),
  );
  return presentManagedChild(updated, {
    relationship: link?.relationship || 'guardian',
    loginCode: updated?.childLoginCode || null,
  });
}

async function generateUniqueChildLoginCode() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateChildLoginCode();
    const exists = await User.exists({ childLoginCode: candidate }).catch(() => null);
    if (!exists) return candidate;
  }
  throw httpError('تعذر توليد كود دخول فريد، حاول مرة أخرى', 503, 'CHILD_CODE_GENERATION_FAILED');
}

/**
 * Issue (or rotate) the tablet login for a managed child: a short family code,
 * an optional 4-6 digit PIN, and a one-time 5-minute QR token.
 */
async function issueKidAccess({
  guardianUserId,
  studentId,
  pin,
  rotateCode = false,
  createQr = false,
  baseUrl = '',
} = {}) {
  const { child, ownsProfile } = await findManagedChildForGuardian({ guardianUserId, studentId });
  if (!ownsProfile) {
    throw httpError(
      'دخول الطفل من جهازه متاح فقط للأبناء الذين أنشأهم ولي الأمر',
      403,
      'CHILD_LOGIN_NOT_OWNED',
    );
  }

  const updates = {};
  let rawPin = null;
  let rawQrToken = null;
  let qrExpiresAt = null;

  const code = (rotateCode || !child.childLoginCode)
    ? await generateUniqueChildLoginCode()
    : normalizeChildLoginCode(child.childLoginCode);

  if (code) updates.childLoginCode = code;

  if (pin !== undefined && pin !== null && String(pin).length > 0) {
    if (isWeakPin(pin)) {
      throw httpError(
        `الرمز السري يجب أن يكون ${PIN_MIN_LENGTH}-${PIN_MAX_LENGTH} أرقام وغير متوقع (ليس 1234 أو 0000)`,
        400,
        'CHILD_PIN_WEAK',
      );
    }
    updates.childPinHash = await hashPin(pin);
    updates.childPinUpdatedAt = new Date();
    updates.childPinFailedAttempts = 0;
    updates.childPinLockUntil = null;
    rawPin = normalizePin(pin);
  } else if (!child.childPinHash) {
    rawPin = generatePin(4);
    updates.childPinHash = await hashPin(rawPin);
    updates.childPinUpdatedAt = new Date();
  }

  if (createQr) {
    rawQrToken = crypto.randomBytes(32).toString('hex');
    qrExpiresAt = new Date(Date.now() + QR_TTL_MS);
    updates.childQrTokenHash = hashQrToken(rawQrToken);
    updates.childQrTokenExpires = qrExpiresAt;
  }

  const updated = await User.findByIdAndUpdate(child._id, { $set: updates }, { new: true })
    .select('+childLoginCode');

  return {
    success: true,
    child: presentManagedChild(updated, { loginCode: updated?.childLoginCode || code }),
    childLoginCode: updated?.childLoginCode || code,
    pin: rawPin,
    pinSet: Boolean(updated?.childPinHash || updates.childPinHash),
    ...(rawQrToken ? {
      qrToken: rawQrToken,
      qrLoginUrl: buildQrLoginUrl(baseUrl, updated?.childLoginCode || code, rawQrToken),
      qrExpiresAt,
    } : {}),
  };
}

async function revokeKidAccess({ guardianUserId, studentId } = {}) {
  const { child, ownsProfile } = await findManagedChildForGuardian({ guardianUserId, studentId });
  if (!ownsProfile) {
    throw httpError('غير مصرح بإدارة دخول هذا الطفل', 403, 'CHILD_LOGIN_NOT_OWNED');
  }
  await User.updateOne(
    { _id: child._id },
    {
      $unset: { childLoginCode: 1, childPinHash: 1, childQrTokenHash: 1, childQrTokenExpires: 1 },
      $set: { childPinUpdatedAt: null, childPinFailedAttempts: 0, childPinLockUntil: null },
    },
  );
  return { success: true, revoked: true };
}

/**
 * The "smart compass": one deterministic next step per child, computed on the
 * server so the guardian dashboard never has to guess between trial, payment,
 * or lesson states.
 */
function computeChildNextAction({
  isManagedChild = false,
  age = null,
  latestTrial = null,
  latestSubscription = null,
  nextSession = null,
  pendingHomeworkCount = 0,
  submittedHomeworkCount = 0,
  now = new Date(),
} = {}) {
  const nowMs = now.getTime();
  const sessionStartMs = nextSession?.scheduledAt
    ? new Date(nextSession.scheduledAt).getTime()
    : null;
  const sessionDurationMs = Math.max(15, Number(nextSession?.duration || 60)) * 60 * 1000;
  const joinWindow =
    Number.isFinite(sessionStartMs)
    && nowMs >= sessionStartMs - 30 * 60 * 1000
    && nowMs <= sessionStartMs + sessionDurationMs + 60 * 60 * 1000;

  if (joinWindow && nextSession?._id) {
    return {
      code: 'join_session',
      tone: 'primary',
      sessionId: String(nextSession._id),
      scheduledAt: nextSession.scheduledAt,
      isJoinWindow: true,
    };
  }

  const subscriptionStatus = latestSubscription?.status || '';
  if (subscriptionStatus === 'payment_review') {
    return { code: 'await_payment_review', tone: 'info', subscriptionId: String(latestSubscription._id || '') };
  }
  if (subscriptionStatus === 'pending_payment') {
    return { code: 'upload_receipt', tone: 'warning', subscriptionId: String(latestSubscription._id || '') };
  }

  const trialStatus = latestTrial?.status || '';
  if (trialStatus === 'scheduled' || (trialStatus === 'pending' && latestTrial?.scheduledSession)) {
    return {
      code: 'join_trial',
      tone: 'primary',
      trialId: String(latestTrial._id || ''),
      scheduledSessionId: String(latestTrial.scheduledSession || ''),
    };
  }
  if (trialStatus === 'pending') {
    return { code: 'wait_trial', tone: 'info', trialId: String(latestTrial._id || '') };
  }
  if (trialStatus === 'completed' && latestTrial?.assessment?.level) {
    return {
      code: 'choose_plan',
      tone: 'success',
      recommendedTrack: latestTrial.assessment.recommendedTrack || '',
      assessedLevel: latestTrial.assessment.level,
    };
  }

  if (['paused', 'cancelled', 'expired'].includes(subscriptionStatus)) {
    return { code: 'choose_plan', tone: 'warning' };
  }

  if (pendingHomeworkCount > 0) {
    return { code: 'submit_homework', tone: 'info', pendingHomework: pendingHomeworkCount };
  }

  if (!latestSubscription && !latestTrial) {
    return {
      code: isManagedChild || Number(age) < 18 ? 'book_trial' : 'choose_plan',
      tone: 'primary',
    };
  }

  if (submittedHomeworkCount > 0) {
    return { code: 'await_teacher_feedback', tone: 'info', submittedHomework: submittedHomeworkCount };
  }

  return { code: 'all_set', tone: 'success' };
}

module.exports = {
  MAX_CHILDREN_PER_GUARDIAN,
  MIN_CHILD_AGE,
  MAX_MANAGED_CHILD_AGE,
  PIN_MIN_LENGTH,
  PIN_MAX_LENGTH,
  QR_TTL_MS,
  AVATAR_PRESETS,
  TRACKS,
  LEVELS,
  validateChildProfileInput,
  normalizeChildLoginCode,
  generateChildLoginCode,
  generatePin,
  normalizePin,
  isWeakPin,
  hashPin,
  verifyPin,
  hashQrToken,
  buildQrLoginUrl,
  isMinorManagedChild,
  getOrCreateGuardianProfile,
  createManagedChild,
  updateManagedChildProfile,
  findManagedChildForGuardian,
  issueKidAccess,
  revokeKidAccess,
  presentManagedChild,
  computeChildNextAction,
};
