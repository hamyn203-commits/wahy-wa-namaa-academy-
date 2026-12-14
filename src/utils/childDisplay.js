export const AVATAR_EMOJI_MAP = Object.freeze({
  star: '⭐', moon: '🌙', flower: '🌸', rocket: '🚀', cat: '🐱',
  lion: '🦁', bird: '🐦', book: '📖', heart: '💚', crown: '👑',
});

const STUDENT_LEVEL_LABELS = Object.freeze({
  ar: { beginner: 'مبتدئ', intermediate: 'متوسط', advanced: 'متقدم', ijazah: 'مجاز', ijaza: 'مجاز' },
  en: { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', ijazah: 'Ijazah', ijaza: 'Ijazah' },
});

const ARABIC_TO_CANONICAL_LEVEL = Object.freeze({
  'مبتدئ': 'beginner', 'متوسط': 'intermediate', 'متقدم': 'advanced', 'مجاز': 'ijazah',
});

const LEGACY_CIRCLE_EN = Object.freeze({
  'حصة تجريبية مجانية': 'Free Trial Lesson',
  'حلقة فردية': 'Private 1-on-1 Session',
});

const LEGACY_TEACHER_EN = Object.freeze({
  'معلم الأكاديمية': 'Academy Tutor',
  'معلم الحلقة': 'Circle Tutor',
});

const SESSION_STATUS_LABELS = Object.freeze({
  ar: {
    pending: 'بانتظار التأكيد', accepted: 'مؤكدة', confirmed: 'مؤكدة',
    rejected: 'مرفوضة', completed: 'مكتملة', cancelled: 'ملغاة',
    reschedule_requested: 'اقتراح موعد جديد',
  },
  en: {
    pending: 'Awaiting Confirmation', accepted: 'Confirmed', confirmed: 'Confirmed',
    rejected: 'Declined', completed: 'Completed', cancelled: 'Cancelled',
    reschedule_requested: 'New time proposed',
  },
});

const HW_BADGE_CLASSES = Object.freeze({
  done: 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border border-[var(--wn-border-mint)]',
  submitted: 'bg-[var(--wn-mint-soft)] text-[var(--wn-teal-dark)] border border-[var(--wn-border-mint)]',
  revision: 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] border border-[var(--wn-danger)]/30',
  pending: 'bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)] border border-[var(--wn-border-strong)]',
});

function resolveIsArabicOrRtl(localeOrIsRtl) {
  if (typeof localeOrIsRtl === 'boolean') return localeOrIsRtl;
  const code = String(localeOrIsRtl || 'ar').trim().toLowerCase().split('-')[0];
  return code === 'ar' || code === 'ur' || code === 'ku';
}

export function getAvatarEmoji(avatarPreset, fallbackText = '⭐') {
  const key = String(avatarPreset || '').trim().toLowerCase();
  return (key && Object.prototype.hasOwnProperty.call(AVATAR_EMOJI_MAP, key))
    ? AVATAR_EMOJI_MAP[key]
    : (String(fallbackText || '').trim() || '⭐');
}

export function formatStudentLevel(level, locale = 'ar') {
  const isArabic = String(locale || 'ar').trim().toLowerCase().startsWith('ar');
  const raw = String(level || '').trim();
  if (!raw) return isArabic ? 'غير محدد' : 'Unspecified';
  const canonical = ARABIC_TO_CANONICAL_LEVEL[raw] || raw.toLowerCase();
  return (isArabic ? STUDENT_LEVEL_LABELS.ar : STUDENT_LEVEL_LABELS.en)[canonical] || raw;
}

export function formatLocalizedCircleName(session, localeOrIsRtl = true, fallback = '') {
  const useAr = resolveIsArabicOrRtl(localeOrIsRtl);
  const localized = session?.circleNameLocalized;
  if (useAr) return String(localized?.ar || session?.circleName || fallback || '').trim();
  if (localized?.en) return String(localized.en).trim();
  const raw = String(session?.circleName || '').trim();
  return LEGACY_CIRCLE_EN[raw] || raw || String(fallback || '').trim();
}

export function formatLocalizedTeacherName(source, localeOrIsRtl = true, fallback = '') {
  const useAr = resolveIsArabicOrRtl(localeOrIsRtl);
  if (typeof source === 'string') {
    const raw = source.trim();
    return useAr ? (raw || String(fallback || '').trim()) : (LEGACY_TEACHER_EN[raw] || raw || String(fallback || '').trim());
  }
  const teacher = source?.teacher && typeof source.teacher === 'object' ? source.teacher : source;
  const localized = teacher?.nameLocalized || source?.teacherNameLocalized;
  const rawName = String(teacher?.name || teacher?.personalInfo?.fullName || source?.teacherName || '').trim();
  if (useAr) return String(localized?.ar || rawName || fallback || '').trim();
  if (localized?.en) return String(localized.en).trim();
  return LEGACY_TEACHER_EN[rawName] || rawName || String(fallback || '').trim();
}

export function formatSafeDate(raw, intlLocale, options) {
  if (!raw) return '';
  const dateObj = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(dateObj.getTime())) return '';
  try { return dateObj.toLocaleDateString(intlLocale || undefined, options); } catch { return ''; }
}

export function formatSafeTime(raw, intlLocale, options = { hour: '2-digit', minute: '2-digit' }) {
  if (!raw) return '';
  const dateObj = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(dateObj.getTime())) return '';
  try { return dateObj.toLocaleTimeString(intlLocale || undefined, options); } catch { return ''; }
}

export function formatSessionStatus(status, customLabels = {}, localeOrIsRtl = true) {
  const key = String(status || '').trim();
  if (!key) return '—';
  if (customLabels && customLabels[key]) return customLabels[key];
  const table = resolveIsArabicOrRtl(localeOrIsRtl) ? SESSION_STATUS_LABELS.ar : SESSION_STATUS_LABELS.en;
  return table[key] || key;
}

export function resolveHomeworkStatusBadge(status, customLabels = {}, localeOrIsRtl = true) {
  const useAr = resolveIsArabicOrRtl(localeOrIsRtl);
  const labels = customLabels || {};
  const raw = String(status || '').trim().toLowerCase();
  const normalized = raw === 'approved'
    ? 'done'
    : (raw === 'revision_requested' || raw === 'needs_revision') ? 'revision' : raw;
  if (normalized === 'done') {
    return { key: 'done', label: labels.done || (useAr ? 'معتمد' : 'Approved'), cls: HW_BADGE_CLASSES.done };
  }
  if (normalized === 'submitted') {
    return { key: 'submitted', label: labels.submitted || (useAr ? 'مُسلّم' : 'Submitted'), cls: HW_BADGE_CLASSES.submitted };
  }
  if (normalized === 'revision') {
    return {
      key: 'revision',
      label: labels.revision_requested || labels.needs_revision || (useAr ? 'يحتاج مراجعة' : 'Needs revision'),
      cls: HW_BADGE_CLASSES.revision,
    };
  }
  return { key: 'pending', label: labels.pending || (useAr ? 'لم يُسلّم' : 'Pending'), cls: HW_BADGE_CLASSES.pending };
}
