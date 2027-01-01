import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Download,
  Loader2,
  Send,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import api from '../../lib/api';
import { POPULAR_SURAHS } from '../AdminDashboard/adminMediaPresets';
import { resolveIntlLocale } from '../../lib/locale';

const AWARD_BADGES = [
  { id: 'hifz-star', ar: 'نجم الحفظ المتقن', en: 'Hifz Star' },
  { id: 'tajweed-master', ar: 'متميز في أحكام التجويد', en: 'Tajweed Excellence' },
  { id: 'surah-complete', ar: 'إتمام حفظ سورة كاملة', en: 'Surah Completed' },
  { id: 'juz-complete', ar: 'إنجاز جزء من القرآن الكريم', en: 'Juz Completed' },
  { id: 'commitment', ar: 'بطل الالتزام والهمة', en: 'Consistency Champion' },
];

function readThemeVar(name, fallback) {
  if (typeof window === 'undefined') return fallback;
  const val = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const next = `${current} ${words[i]}`;
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function loadImageSafe(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function renderAchievementCardBlob({
  studentName,
  badgeLabel,
  milestone,
  note,
  teacherName,
  dateLabel,
  shareUrl,
  isAr,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const emeraldDeep = readThemeVar('--wn-emerald-deep', 'darkgreen');
  const emeraldDark = readThemeVar('--wn-emerald-dark', 'forestgreen');
  const gold = readThemeVar('--wn-gold', 'goldenrod');
  const goldSoft = readThemeVar('--wn-gold-soft', 'wheat');
  const ivory = readThemeVar('--wn-mark-ivory', 'ivory');
  const mint = readThemeVar('--wn-mint', 'palegreen');

  // Luxury emerald background gradient
  const grad = ctx.createLinearGradient(0, 0, 1080, 1350);
  grad.addColorStop(0, emeraldDeep);
  grad.addColorStop(0.6, emeraldDark);
  grad.addColorStop(1, emeraldDeep);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1350);

  // Double gold architectural border
  ctx.strokeStyle = gold;
  ctx.lineWidth = 4;
  ctx.strokeRect(42, 42, 996, 1266);
  ctx.lineWidth = 1.5;
  ctx.globalAlpha = 0.55;
  ctx.strokeRect(60, 60, 960, 1230);
  ctx.globalAlpha = 1;

  // Decorative top arch accent
  ctx.beginPath();
  ctx.moveTo(220, 130);
  ctx.quadraticCurveTo(540, 56, 860, 130);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Academy emblem logo
  const logoImg = await loadImageSafe('/assets/logo.png');
  if (logoImg) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(540, 185, 62, 0, Math.PI * 2);
    ctx.fillStyle = emeraldDeep;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = gold;
    ctx.stroke();
    ctx.clip();
    ctx.drawImage(logoImg, 482, 127, 116, 116);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.direction = isAr ? 'rtl' : 'ltr';

  // Academy header
  ctx.fillStyle = goldSoft;
  ctx.font = '700 32px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(
    isAr ? 'أكاديمية وَحْيٌ وَنَمَاء للقرآن الكريم' : 'WAHY WA NAMAA QURAN ACADEMY',
    540,
    295
  );

  // Certificate heading
  ctx.fillStyle = ivory;
  ctx.font = '900 50px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(
    isAr ? 'بطاقة إنجاز وتكريم' : 'Achievement Certificate',
    540,
    365
  );

  // Gold Badge Pill
  ctx.fillStyle = gold;
  const pillW = 620;
  const pillH = 74;
  const pillX = (1080 - pillW) / 2;
  const pillY = 415;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, 37);
  ctx.fill();

  ctx.fillStyle = emeraldDeep;
  ctx.font = '800 33px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(badgeLabel, 540, pillY + 49);

  // Presented to label
  ctx.fillStyle = mint;
  ctx.font = '600 28px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(isAr ? 'تُمنح بكل فخر واعتزاز للطالب / الطالبة' : 'Proudly presented to', 540, 560);

  // Student Name
  ctx.fillStyle = ivory;
  ctx.font = '900 62px Cairo, Tahoma, Arial, sans-serif';
  const safeStudent = String(studentName || (isAr ? 'طالب وحي ونماء' : 'Academy Student')).slice(0, 42);
  ctx.fillText(safeStudent, 540, 645);

  // Gold divider
  ctx.beginPath();
  ctx.moveTo(310, 685);
  ctx.lineTo(770, 685);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Milestone / Surah
  ctx.fillStyle = goldSoft;
  ctx.font = '800 38px Cairo, Tahoma, Arial, sans-serif';
  const safeMilestone = String(milestone || (isAr ? 'تقدّم قرآني متميز' : 'Quranic Milestone')).slice(0, 60);
  ctx.fillText(safeMilestone, 540, 755);

  // Teacher Praise Note Box
  ctx.save();
  ctx.globalAlpha = 0.14;
  ctx.fillStyle = ivory;
  ctx.beginPath();
  ctx.roundRect(110, 810, 860, 210, 26);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = ivory;
  ctx.font = '600 30px Cairo, Tahoma, Arial, sans-serif';
  const noteLines = wrapCanvasText(ctx, `"${String(note || '').trim()}"`, 780).slice(0, 4);
  noteLines.forEach((line, idx) => {
    ctx.fillText(line, 540, 875 + idx * 46);
  });

  // Teacher signature & date
  ctx.fillStyle = goldSoft;
  ctx.font = '700 28px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(
    isAr ? `إشراف وتزكية: ${teacherName}` : `Endorsed by: ${teacherName}`,
    540,
    1100
  );

  ctx.fillStyle = mint;
  ctx.font = '600 24px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(dateLabel, 540, 1148);

  // Bottom slogan & clean URL
  ctx.fillStyle = gold;
  ctx.font = '700 25px Cairo, Tahoma, Arial, sans-serif';
  ctx.fillText(
    isAr ? 'وحيٌ ونماء — تعلّم • احفظ • انمُ' : 'Wahy Wa Namaa — Learn • Memorize • Grow',
    540,
    1215
  );

  ctx.fillStyle = mint;
  ctx.direction = 'ltr';
  ctx.font = '600 21px monospace';
  ctx.fillText(shareUrl.replace(/^https?:\/\//i, ''), 540, 1258);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob || null), 'image/png');
  });
}

export default function StudentAchievementCardModal({
  open,
  onClose,
  initialStudent = null,
  activeStudents = [],
  teacher,
  locale = 'ar',
  isRTL = true,
  toast,
}) {
  const isAr = locale === 'ar';
  const intlLocale = resolveIntlLocale(locale);

  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [studentName, setStudentName] = useState('');
  const [badgeId, setBadgeId] = useState('hifz-star');
  const [milestone, setMilestone] = useState('');
  const [note, setNote] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [sendingPortal, setSendingPortal] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  useEffect(() => {
    if (!open) return;
    const picked = initialStudent || activeStudents[0] || null;
    setSelectedStudentId(picked?._id || '');
    setStudentName(picked?.name || '');
    setBadgeId('hifz-star');
    setMilestone(
      picked?.lastProgress?.surahRecited
        || (isAr ? 'سورة الملك' : 'Surah Al-Mulk')
    );
    setNote(
      isAr
        ? 'ما شاء الله أداء رائع وحفظ متقن وهمّة عالية، نفع الله بك وجعلك من أهل القرآن.'
        : 'Mashallah! Outstanding effort and accurate memorization. May Allah bless your Quran journey.'
    );
    setCopiedText(false);
  }, [activeStudents, initialStudent, isAr, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  const activeBadge = useMemo(
    () => AWARD_BADGES.find((b) => b.id === badgeId) || AWARD_BADGES[0],
    [badgeId]
  );

  const teacherName = teacher?.personalInfo?.fullName || (isAr ? 'معلم الأكاديمية' : 'Academy Tutor');
  const slug = teacher?.slug || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://wahywanamaa.com';
  const shareUrl = slug
    ? `${origin}/${locale}/t/${encodeURIComponent(slug)}`
    : `${origin}/${locale}`;
  const dateLabel = new Date().toLocaleDateString(intlLocale, { year: 'numeric', month: 'long', day: 'numeric' });
  const badgeText = isAr ? activeBadge.ar : activeBadge.en;

  const buildShareText = () => {
    if (isAr) {
      return [
        '✨ بطاقة إنجاز وتكريم — أكاديمية وَحْيٌ وَنَمَاء للقرآن الكريم ✨',
        '',
        `🏅 الوسام: ${activeBadge.ar}`,
        `🌟 الطالب/ة: ${studentName.trim() || 'طالب وحي ونماء'}`,
        `📖 الإنجاز: ${milestone.trim() || 'إنجاز قرآني متميز'}`,
        `💬 شهادة المعلم (${teacherName}):`,
        `"${note.trim()}"`,
        '',
        '🌿 وحيٌ ونماء — تعلّم • احفظ • انمُ',
        shareUrl,
      ].join('\n');
    }
    return [
      '✨ Student Achievement Certificate — Wahy Wa Namaa Academy ✨',
      '',
      `🏅 Badge: ${activeBadge.en}`,
      `🌟 Student: ${studentName.trim() || 'Academy Student'}`,
      `📖 Milestone: ${milestone.trim() || 'Quranic Milestone'}`,
      `💬 Teacher Note (${teacherName}):`,
      `"${note.trim()}"`,
      '',
      '🌿 Wahy Wa Namaa — Learn • Memorize • Grow',
      shareUrl,
    ].join('\n');
  };

  const handleDownloadPng = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const blob = await renderAchievementCardBlob({
        studentName,
        badgeLabel: badgeText,
        milestone,
        note,
        teacherName,
        dateLabel,
        shareUrl,
        isAr,
      });
      if (!blob) throw new Error('Canvas unavailable');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeFile = (studentName.trim() || 'student').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40);
      a.href = url;
      a.download = `wahy-achievement-${safeFile}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast?.success?.(isAr ? 'تم تنزيل بطاقة الإنجاز بصيغة PNG بجودة عالية ✓' : 'Achievement card PNG downloaded ✓');
    } catch {
      toast?.error?.(isAr ? 'تعذر توليد صورة البطاقة الآن' : 'Could not render card image');
    } finally {
      setDownloading(false);
    }
  };

  const handleShareWhatsApp = async () => {
    const text = buildShareText();
    try {
      if (typeof navigator !== 'undefined' && navigator.canShare && navigator.share) {
        const blob = await renderAchievementCardBlob({
          studentName,
          badgeLabel: badgeText,
          milestone,
          note,
          teacherName,
          dateLabel,
          shareUrl,
          isAr,
        });
        if (blob) {
          const pngFile = new File([blob], 'wahy-achievement-card.png', { type: 'image/png' });
          if (navigator.canShare({ files: [pngFile] })) {
            await navigator.share({ files: [pngFile], text, title: badgeText });
            return;
          }
        }
      }
    } catch {
      // Fallback to WhatsApp link below
    }
    const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(buildShareText());
      setCopiedText(true);
      toast?.success?.(isAr ? 'تم نسخ نص التهنئة بنجاح' : 'Celebration text copied');
      window.setTimeout(() => setCopiedText(false), 2200);
    } catch {
      toast?.error?.(isAr ? 'تعذر النسخ التلقائي' : 'Could not copy');
    }
  };

  const handleSendToStudentPortal = async () => {
    if (sendingPortal) return;
    if (!selectedStudentId) {
      toast?.error?.(isAr ? 'اختر طالبًا من القائمة لإرسال البطاقة للوحته' : 'Select a student from your list first');
      return;
    }
    setSendingPortal(true);
    try {
      const safeTitle = `🏅 ${badgeText} — ${milestone.trim() || (isAr ? 'إنجاز قرآني' : 'Milestone')}`.slice(0, 140);
      await api.post(
        '/api/teacher-updates/teacher',
        {
          title: safeTitle,
          message: buildShareText().slice(0, 2000),
          audienceMode: 'selected',
          studentIds: [selectedStudentId],
        },
        { auth: true }
      );
      toast?.success?.(
        isAr
          ? 'تم إرسال بطاقة التكريم مباشرةً إلى لوحة الطالب وإشعاراته ✓'
          : 'Achievement card delivered to the student portal ✓'
      );
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر الإرسال للوحة الطالب' : 'Could not send to student portal'));
    } finally {
      setSendingPortal(false);
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="achievement-card-title"
      dir={isRTL ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-5 overflow-y-auto"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) onClose?.();
      }}
    >
      <div className="my-auto w-full max-w-4xl rounded-2xl border border-[var(--wn-gold)]/40 bg-[var(--wn-surface)] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-3 bg-gradient-to-l from-[var(--wn-emerald-deep)] to-[var(--wn-emerald-dark)] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award size={20} className="shrink-0 text-[var(--wn-gold-soft)]" aria-hidden="true" />
            <div className="min-w-0">
              <h3 id="achievement-card-title" className="text-sm sm:text-base font-black truncate">
                {isAr ? 'استوديو بطاقة إنجاز وتكريم الطالب (للمشاركة مع ولي الأمر)' : 'Student Achievement Card Studio'}
              </h3>
              <p className="text-xs text-[var(--wn-mint)] truncate">
                {isAr
                  ? 'صمّم بطاقة تهنئة فاخرة بشعار وحي ونماء ونزّلها كصورة PNG أو شاركها مباشرة على واتساب ولوحة الطالب'
                  : 'Generate a luxury branded achievement PNG and share directly via WhatsApp or the Student Portal'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[82vh] overflow-y-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Live Branded Card Preview */}
          <div className="rounded-2xl border-2 border-[var(--wn-gold)] bg-gradient-to-br from-[var(--wn-emerald-deep)] via-[var(--wn-emerald-dark)] to-[var(--wn-emerald-deep)] p-6 text-center text-[var(--wn-mark-ivory)] flex flex-col items-center justify-between gap-4 shadow-lg">
            <div className="space-y-2 w-full flex flex-col items-center">
              <img
                src="/assets/logo.png"
                alt="Wahy Wa Namaa"
                className="h-14 w-14 rounded-full border-2 border-[var(--wn-gold)] bg-[var(--wn-emerald-deep)] object-cover"
              />
              <span className="text-xs font-bold text-[var(--wn-gold-soft)]">
                {isAr ? 'أكاديمية وَحْيٌ وَنَمَاء للقرآن الكريم' : 'WAHY WA NAMAA QURAN ACADEMY'}
              </span>
              <h4 className="text-xl font-black text-white">
                {isAr ? 'بطاقة إنجاز وتكريم' : 'Achievement Certificate'}
              </h4>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold)] px-4 py-1 text-xs font-black text-[var(--wn-emerald-deep)]">
                <Sparkles size={13} aria-hidden="true" />
                <span>{badgeText}</span>
              </span>
            </div>

            <div className="space-y-1.5 w-full">
              <p className="text-xs text-[var(--wn-mint)]">
                {isAr ? 'تُمنح بكل فخر واعتزاز للطالب / الطالبة' : 'Proudly presented to'}
              </p>
              <strong className="block text-2xl font-black text-white">
                {studentName.trim() || (isAr ? 'اسم الطالب' : 'Student Name')}
              </strong>
              <div className="mx-auto my-2 h-0.5 w-24 bg-[var(--wn-gold)]/70" />
              <p className="text-sm font-extrabold text-[var(--wn-gold-soft)]">
                {milestone.trim() || (isAr ? 'إنجاز قرآني متميز' : 'Quran Milestone')}
              </p>
            </div>

            <blockquote className="w-full rounded-xl bg-white/10 p-3.5 text-xs leading-relaxed text-[var(--wn-mark-ivory)]">
              &ldquo;{note.trim()}&rdquo;
            </blockquote>

            <div className="space-y-0.5 text-xs">
              <strong className="block text-[var(--wn-gold-soft)]">
                {isAr ? `إشراف وتزكية: ${teacherName}` : `Endorsed by: ${teacherName}`}
              </strong>
              <span className="block text-[var(--wn-mint)]">{dateLabel}</span>
            </div>
          </div>

          {/* Customization Controls & Export Actions */}
          <div className="space-y-4">
            {activeStudents.length > 0 && (
              <div>
                <label htmlFor="ach-student-select" className="block text-xs font-bold text-[var(--wn-heading)]">
                  {isAr ? 'اختر الطالب من طلابك:' : 'Select Student:'}
                </label>
                <select
                  id="ach-student-select"
                  value={selectedStudentId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedStudentId(id);
                    const found = activeStudents.find((s) => s._id === id);
                    if (found) {
                      setStudentName(found.name || '');
                      if (found.lastProgress?.surahRecited) setMilestone(found.lastProgress.surahRecited);
                    }
                  }}
                  className="input-field mt-1 w-full text-xs"
                >
                  <option value="">{isAr ? '— كتابة اسم طالب يدويًا —' : '— Custom student name —'}</option>
                  {activeStudents.map((st) => (
                    <option key={st._id} value={st._id}>{st.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="ach-student-name" className="block text-xs font-bold text-[var(--wn-heading)]">
                {isAr ? 'الاسم الظاهر على البطاقة *' : 'Name on Certificate *'}
              </label>
              <input
                id="ach-student-name"
                maxLength={60}
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder={isAr ? 'مثال: البطل عمر محمد' : 'e.g. Omar Mohamed'}
                className="input-field mt-1 w-full text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-[var(--wn-heading)]">
                {isAr ? 'الوسام:' : 'Award Badge:'}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {AWARD_BADGES.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setBadgeId(b.id)}
                    className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                      badgeId === b.id
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                        : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)]'
                    }`}
                  >
                    {isAr ? b.ar : b.en}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="ach-milestone" className="block text-xs font-bold text-[var(--wn-heading)]">
                {isAr ? 'السورة / الإنجاز المنجز:' : 'Surah / Milestone:'}
              </label>
              <input
                id="ach-milestone"
                list="wn-ach-surah-list"
                maxLength={80}
                value={milestone}
                onChange={(e) => setMilestone(e.target.value)}
                placeholder={isAr ? 'مثال: إتمام حفظ جزء عمّ · سورة الملك' : 'e.g. Completed Juz Amma'}
                className="input-field mt-1 w-full text-xs"
              />
              <datalist id="wn-ach-surah-list">
                {POPULAR_SURAHS.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <label htmlFor="ach-note" className="block text-xs font-bold text-[var(--wn-heading)]">
                {isAr ? 'كلمة التشجيع من المعلم:' : 'Teacher Praise Note:'}
              </label>
              <textarea
                id="ach-note"
                rows={3}
                maxLength={240}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="input-field mt-1 w-full text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownloadPng}
                className="wn-btn wn-btn--primary min-h-[44px] text-xs font-extrabold justify-center"
              >
                {downloading ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Download size={15} aria-hidden="true" />}
                <span>{isAr ? 'تنزيل البطاقة (صورة PNG)' : 'Download PNG'}</span>
              </button>

              <button
                type="button"
                onClick={handleShareWhatsApp}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--wn-gold)] px-4 text-xs font-extrabold text-[var(--wn-emerald-deep)] hover:opacity-95"
              >
                <Share2 size={15} aria-hidden="true" />
                <span>{isAr ? 'مشاركة لولي الأمر (واتساب)' : 'Share on WhatsApp'}</span>
              </button>

              <button
                type="button"
                disabled={sendingPortal || !selectedStudentId}
                onClick={handleSendToStudentPortal}
                className="wn-btn wn-btn--secondary min-h-[42px] text-xs font-extrabold justify-center disabled:opacity-50"
              >
                {sendingPortal ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
                <span>{isAr ? 'إرسال للوحة الطالب' : 'Send to Student Portal'}</span>
              </button>

              <button
                type="button"
                onClick={handleCopyText}
                className="wn-btn wn-btn--secondary min-h-[42px] text-xs font-bold justify-center"
              >
                {copiedText ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span>{copiedText ? (isAr ? 'تم نسخ النص ✓' : 'Copied ✓') : (isAr ? 'نسخ نص التهنئة' : 'Copy Text')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
