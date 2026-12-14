import { formatStudentLevel, getAvatarEmoji } from './childDisplay.js';

function isArabic(locale) {
  return String(locale || 'ar').toLowerCase().startsWith('ar');
}

function formatNextDate(scheduledAt, intlLocale, isAr) {
  if (!scheduledAt) return '';
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return '';
  try {
    const loc = intlLocale || (isAr ? 'ar-EG' : 'en-US');
    return `${d.toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' })} — ${d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })}`;
  } catch {
    return '';
  }
}

/**
 * Privacy-safe weekly progress summary for family sharing.
 * Respects `child.permissions?.viewGrades !== false`; never includes emails, phones, codes, or PINs.
 */
export function buildFamilyWeeklySummaryText({ child, nextSession = null, locale = 'ar', intlLocale = '' } = {}) {
  const isAr = isArabic(locale);
  const name = String(child?.name || (isAr ? 'الطالب' : 'Student')).trim();
  const emoji = getAvatarEmoji(child?.avatarPreset, '⭐');
  const perms = child?.permissions || {};
  const levelLabel = formatStudentLevel(child?.studentProfile?.level || child?.currentLevel, locale);
  const evalData = child?.latestEvaluation || child?.latestReport || null;
  const nextDateText = formatNextDate(nextSession?.scheduledAt, intlLocale, isAr);

  const lines = isAr
    ? [`${emoji} *ملخص الأسبوع القرآني — ${name}*`, '🏛️ *أكاديمية وَحْيٌ وَنَمَاء للقرآن الكريم*', '━━━━━━━━━━━━━━━━━━', `📘 المستوى الحالي: ${levelLabel}`]
    : [`${emoji} *Weekly Quran Summary — ${name}*`, '🏛️ *Wahy Wa Namaa Quran Academy*', '━━━━━━━━━━━━━━━━━━', `📘 Current level: ${levelLabel}`];

  if (perms.viewAttendance !== false && child?.attendance?.rate != null) {
    lines.push(isAr ? `📅 نسبة الحضور: ${child.attendance.rate}%` : `📅 Attendance rate: ${child.attendance.rate}%`);
  }
  if (perms.viewGrades !== false && evalData) {
    if (evalData.memorizationScore != null) {
      lines.push(isAr ? `⭐ آخر تقييم حفظ: ${evalData.memorizationScore}/10` : `⭐ Latest memorization: ${evalData.memorizationScore}/10`);
    }
    if (evalData.tajweedScore != null) {
      lines.push(isAr ? `✨ آخر تقييم تجويد: ${evalData.tajweedScore}/10` : `✨ Latest Tajweed: ${evalData.tajweedScore}/10`);
    }
  }
  if (perms.viewProgress !== false && typeof child?.pendingHomework === 'number') {
    lines.push(isAr ? `📝 الواجبات المعلقة: ${child.pendingHomework}` : `📝 Pending homework: ${child.pendingHomework}`);
  }
  if (nextDateText) {
    lines.push(isAr ? `🗓️ الحصة القادمة: ${nextDateText}` : `🗓️ Next lesson: ${nextDateText}`);
  }
  lines.push('━━━━━━━━━━━━━━━━━━');
  lines.push(isAr ? '🌱 نتعلم القرآن، نحفظه، وننمو به.' : '🌱 Learning the Quran, memorizing it, and growing with it.');
  return lines.join('\n');
}

export async function shareFamilyWeeklySummary({ child, nextSession = null, locale = 'ar', intlLocale = '' } = {}) {
  const isAr = isArabic(locale);
  const text = buildFamilyWeeklySummaryText({ child, nextSession, locale, intlLocale });
  const title = isAr ? `ملخص الأسبوع — ${child?.name || 'الطالب'}` : `Weekly Summary — ${child?.name || 'Student'}`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return { shared: true, method: 'native' };
    } catch (err) {
      if (err?.name === 'AbortError') return { shared: false, method: 'aborted' };
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    return { shared: true, method: 'whatsapp' };
  }
  return { shared: false, method: 'unavailable', text };
}
