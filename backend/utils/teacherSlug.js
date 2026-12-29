const crypto = require('crypto');

const ARABIC_TO_LATIN = {
  ا: 'a', أ: 'a', إ: 'i', آ: 'a', ى: 'a', ة: 'a',
  ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh',
  د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'sh',
  ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a', غ: 'gh',
  ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n',
  ه: 'h', و: 'w', ؤ: 'w', ي: 'y', ئ: 'y', ء: '',
};

const RESERVED_SLUGS = new Set([
  'admin', 'api', 'auth', 'login', 'logout', 'register', 'start', 'plans',
  'free-trial', 'trial', 'teachers', 'teacher', 'student', 'students', 'guardian',
  'guardians', 'courses', 'course', 'blog', 'about', 'contact', 'faq', 'privacy',
  'terms', 'women', 'kids', 'offers', 'programs', 'live', 'meeting', 'messages',
  'notifications', 'settings', 'profile', 'app', 'mobile', 't', 'm', 'search',
  'support', 'donate', 'careers', 'verify-certificate', 'leaderboard', 'tracks',
]);

function slugifyTeacherName(rawName = '') {
  const cleaned = String(rawName || '')
    .trim()
    // Strip Arabic diacritics & tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '');

  let out = '';
  for (const ch of cleaned) {
    if (ARABIC_TO_LATIN[ch] !== undefined) {
      out += ARABIC_TO_LATIN[ch];
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    } else if (/[\s._-]+/.test(ch)) {
      out += '-';
    }
  }

  const normalized = out
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);

  if (!normalized || normalized.length < 3 || RESERVED_SLUGS.has(normalized)) {
    return 'tutor';
  }
  return normalized;
}

function validateCustomSlug(raw = '') {
  const candidate = String(raw || '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(candidate)) {
    return {
      ok: false,
      error: 'الرابط المختصر يجب أن يحتوي على حروف إنجليزية وأرقام وشرطة (-) فقط (3 إلى 48 حرفًا)',
    };
  }
  if (candidate.includes('--')) {
    return { ok: false, error: 'لا يُسمح بشرطتين متتاليتين في الرابط المختصر' };
  }
  if (RESERVED_SLUGS.has(candidate)) {
    return { ok: false, error: 'هذا الاسم محجوز للنظام، يرجى اختيار رابط آخر' };
  }
  return { ok: true, slug: candidate };
}

/**
 * Generates and persists a unique readable handle/slug on a Teacher document
 * if it does not already have one.
 */
async function ensureTeacherSlug(TeacherModel, teacherDoc) {
  if (!teacherDoc) return '';
  if (teacherDoc.slug && /^[a-z0-9-]{3,48}$/.test(teacherDoc.slug)) {
    return teacherDoc.slug;
  }

  const baseName = teacherDoc.personalInfo?.fullName || teacherDoc.user?.name || 'tutor';
  const base = slugifyTeacherName(baseName);
  const idSuffix = String(teacherDoc._id || crypto.randomBytes(3).toString('hex')).slice(-4).toLowerCase();

  let candidate = base;
  if (RESERVED_SLUGS.has(candidate) || candidate === 'tutor') {
    candidate = `tutor-${idSuffix}`;
  }

  const existing = await TeacherModel.exists({ slug: candidate, _id: { $ne: teacherDoc._id } });
  if (existing) {
    candidate = `${base.slice(0, 38)}-${idSuffix}`;
    const stillExists = await TeacherModel.exists({ slug: candidate, _id: { $ne: teacherDoc._id } });
    if (stillExists) {
      candidate = `${base.slice(0, 34)}-${crypto.randomBytes(3).toString('hex')}`;
    }
  }

  try {
    await TeacherModel.updateOne(
      { _id: teacherDoc._id, $or: [{ slug: { $exists: false } }, { slug: '' }, { slug: null }] },
      { $set: { slug: candidate } },
    );
  } catch {
    // Race condition fallback: re-read stored slug
    const fresh = await TeacherModel.findById(teacherDoc._id).select('slug').lean();
    if (fresh?.slug) return fresh.slug;
  }

  teacherDoc.slug = candidate;
  return candidate;
}

/**
 * Anti-disintermediation guardrail: rejects phone numbers, WhatsApp/Telegram/social links,
 * and email addresses in public portfolio titles or descriptions.
 */
function containsDisallowedContactLeak(text = '') {
  const value = String(text || '').trim();
  if (!value) return false;

  // Normalize Arabic-Indic digits to ASCII for phone detection
  const asciiDigits = value
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));

  // Detect 8+ digit phone sequences (with optional separators like spaces/dashes/dots)
  const digitRuns = asciiDigits.match(/(?:\+?\d[\s\-().]*){8,}/g);
  if (digitRuns && digitRuns.some((m) => m.replace(/\D/g, '').length >= 8)) {
    return true;
  }

  // Detect external messaging/social URLs, handles, or emails
  const forbiddenPatterns = [
    /\b(?:wa\.me|whatsapp|t\.me|telegram|youtu\.be|youtube\.com|instagram\.com|facebook\.com|fb\.com|tiktok\.com|snapchat|zoom\.us)\b/i,
    /\bhttps?:\/\/\S+/i,
    /\bwww\.\S+/i,
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
    /(?:^|\s)@[a-zA-Z0-9_]{3,32}\b/,
    /واتس\s*اب|واتساب|تليجرام|تلغرام|رقمي|للتواصل\s+خاص|انستجرام|فيسبوك/i,
  ];

  return forbiddenPatterns.some((pattern) => pattern.test(value));
}

module.exports = {
  RESERVED_SLUGS,
  slugifyTeacherName,
  validateCustomSlug,
  ensureTeacherSlug,
  containsDisallowedContactLeak,
};
