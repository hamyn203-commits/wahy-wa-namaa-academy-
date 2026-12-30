import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  GraduationCap,
  Loader2,
  MapPin,
  MessageSquare,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import TeacherMediaShowcase from '../TeacherProfile/TeacherMediaShowcase';
import { getProfileCopy, languageName, specName } from '../TeacherProfile/teacherLabels';
import { fetchTeacherBundle, getCachedTeacherBundle } from '../../lib/teacherProfileCache';
import { isFallbackTeacherImage, teacherPublicAudio, teacherPublicImage, teacherPublicVideo } from '../../lib/teacherMedia';
import { resolveIntlLocale } from '../../lib/locale';
import { useI18n } from '../../i18n';

function resolveGender(teacher) {
  const raw = String(
    teacher?.personalInfo?.gender
    || teacher?.user?.gender
    || teacher?.gender
    || '',
  ).toLowerCase();
  if (raw === 'female' || raw === 'women') return 'female';
  if (raw === 'male' || raw === 'men') return 'male';
  return 'unknown';
}

function dateKeyInZone(value, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export default function TeacherPortfolioModal({
  teacherId,
  previewTeacher,
  localTimezone,
  onSelectTeacher,
  onSelectSlot,
  onNegotiate,
  onClose,
}) {
  const { locale, isRTL, t } = useI18n();
  const intlLocale = resolveIntlLocale(locale);
  const copy = useMemo(() => getProfileCopy(locale, t), [locale, t]);
  const BackArrow = isRTL ? ArrowRight : ArrowLeft;
  const closedByPopstateRef = useRef(false);
  const pushedHistoryRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const warm = teacherId ? getCachedTeacherBundle(teacherId) : null;
  const [bundle, setBundle] = useState(() => warm || {
    teacher: previewTeacher || null,
    reviews: [],
    availability: { configured: false, slots: [] },
  });
  const [loading, setLoading] = useState(!warm);
  const [selectedDay, setSelectedDay] = useState('');
  const [pickedSlotIso, setPickedSlotIso] = useState('');
  const [ijazahLightbox, setIjazahLightbox] = useState(null);

  // Full-page scroll lock + real phone/browser hardware Back button support
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    try {
      window.history.pushState({ wnTutorPreview: teacherId || '1' }, '');
      pushedHistoryRef.current = true;
    } catch {
      pushedHistoryRef.current = false;
    }

    const handlePopState = () => {
      closedByPopstateRef.current = true;
      onCloseRef.current?.();
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (pushedHistoryRef.current && !closedByPopstateRef.current) {
          closedByPopstateRef.current = true;
          window.history.back();
        } else {
          onCloseRef.current?.();
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeyDown);
      if (pushedHistoryRef.current && !closedByPopstateRef.current) {
        try {
          if (window.history.state?.wnTutorPreview) {
            window.history.back();
          }
        } catch {
          // ignore
        }
      }
    };
  }, [teacherId]);

  const handleBackClose = () => {
    if (pushedHistoryRef.current && !closedByPopstateRef.current) {
      closedByPopstateRef.current = true;
      window.history.back();
      return;
    }
    onClose?.();
  };

  useEffect(() => {
    if (!teacherId) return undefined;
    let cancelled = false;
    const cached = getCachedTeacherBundle(teacherId);
    if (cached) {
      setBundle(cached);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    fetchTeacherBundle(teacherId)
      .then((res) => {
        if (!cancelled && res) setBundle(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [teacherId]);

  const teacher = bundle?.teacher || previewTeacher;
  const reviews = Array.isArray(bundle?.reviews) ? bundle.reviews : [];

  const groupedDays = useMemo(() => {
    const slots = Array.isArray(bundle?.availability?.slots) ? bundle.availability.slots : [];
    if (!slots.length) return [];
    const map = new Map();
    for (const slot of slots) {
      const key = dateKeyInZone(slot.startsAt, localTimezone);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(slot);
    }
    return Array.from(map.entries()).slice(0, 6).map(([dayKey, daySlots]) => ({
      dayKey,
      slots: daySlots.slice(0, 8),
    }));
  }, [bundle, localTimezone]);

  if (!teacher) return null;

  const isFemale = resolveGender(teacher) === 'female';
  const name = teacher.personalInfo?.fullName || teacher.user?.name || copy.tutorFallback;
  const profileImage = isFemale ? '' : teacherPublicImage(teacher.media?.profilePhoto || teacher.user?.avatar);
  const media = teacher.media || {};

  const mediaItems = Array.from(new Map([
    ...(!isFemale ? [{ key: 'intro', title: copy.introVideoTitle, url: media.introductionVideo }] : []),
    { key: 'recitation', title: isFemale && isRTL ? 'تلاوة المعلّمة (موشن جرافيك صوتي)' : copy.recitationVideoTitle, url: media.recitationVideo },
    ...(!isFemale ? [{ key: 'method', title: copy.methodVideoTitle, url: media.teachingMethodVideo }] : []),
    ...(Array.isArray(media.additionalVideos) ? media.additionalVideos : []).filter(Boolean).map((url, idx) => ({
      key: `additional-${idx}`,
      title: String(copy.additionalRecitationTitle || 'Additional recitation {index}').replace('{index}', String(idx + 1)),
      url,
    })),
  ]
    .map((item) => ({ ...item, url: teacherPublicVideo(item.url) }))
    .filter((item) => item.url)
    .map((item) => [item.url, item])).values());

  const audioItems = Array.from(new Set([
    media.recitationAudio,
    ...(Array.isArray(media.audioRecordings) ? media.audioRecordings : []),
  ]
    .filter(Boolean)
    .map((audio) => teacherPublicAudio(audio))
    .filter(Boolean)));

  const specializations = Array.isArray(teacher.quranInfo?.specializations) ? teacher.quranInfo.specializations : [];
  const languages = Array.isArray(teacher.languages) ? teacher.languages : [];
  const ratingAverage = Number(teacher.rating?.average || 0);
  const ratingCount = Number(teacher.rating?.count || 0);

  const activeDayKey = groupedDays.some((item) => item.dayKey === selectedDay)
    ? selectedDay
    : (groupedDays[0]?.dayKey || '');
  const activeDaySlots = groupedDays.find((item) => item.dayKey === activeDayKey)?.slots || [];

  return (
    <div
      className="wn-ft-portfolio-page"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wn-ft-portfolio-title"
      dir={isRTL ? 'rtl' : 'ltr'}
    >
      {/* Sticky Full-Page Top Navigation Bar with Clear "Previous / Back" Button */}
      <nav className="wn-ft-portfolio__topbar" aria-label={isRTL ? 'العودة لقائمة المعلّمين' : 'Back to tutors list'}>
        <div className="wn-ft-portfolio__topbar-inner">
          <button
            type="button"
            className="wn-ft-portfolio__back-btn"
            onClick={handleBackClose}
          >
            <BackArrow size={18} aria-hidden="true" />
            <span>{isRTL ? 'السابق' : 'Back'}</span>
          </button>
          <span className="wn-ft-portfolio__topbar-title">
            {isRTL ? 'ملف المعلّم والمواعيد المتاحة' : 'Tutor portfolio & open slots'}
          </span>
          <span className="wn-ft-portfolio__topbar-spacer" aria-hidden="true" />
        </div>
      </nav>

      <div className="wn-ft-portfolio__scroll">
        <div className="wn-ft-portfolio__header">
          <div className="wn-ft-portfolio__container">
            <div className="wn-ft-portfolio__identity">
              <TeacherAvatar src={profileImage} name={name} alt="" size="lg" />
              <div className="min-w-0">
                <span className="wn-ft-portfolio__badge">
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>{copy.verifiedTutor}</span>
                </span>
                <h2 id="wn-ft-portfolio-title">{name}</h2>
                <div className="wn-ft-portfolio__meta">
                  {ratingAverage > 0 && ratingCount > 0 && (
                    <span className="inline-flex items-center gap-1 font-bold text-[var(--wn-gold)]">
                      <Star size={14} fill="currentColor" aria-hidden="true" />
                      {ratingAverage.toFixed(1)} ({ratingCount})
                    </span>
                  )}
                  {teacher.personalInfo?.country && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={13} aria-hidden="true" />
                      {teacher.personalInfo.country}
                    </span>
                  )}
                  {teacher.quranInfo?.teachingExperience > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Clock size={13} aria-hidden="true" />
                      {teacher.quranInfo.teachingExperience} {copy.yearsExperience}
                    </span>
                  )}
                  {teacher.quranInfo?.numberOfIjazat > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Award size={13} aria-hidden="true" />
                      {teacher.quranInfo.numberOfIjazat} {copy.listedIjazahs}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="wn-ft-portfolio__body">
          <div className="wn-ft-portfolio__container wn-ft-portfolio__stack">
        {loading && (
          <p className="text-xs text-[var(--wn-text-secondary)] inline-flex items-center gap-1.5 m-0">
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            <span>{isRTL ? 'جارٍ تحميل الملف الكامل والمواعيد المتاحة...' : 'Loading full portfolio & availability...'}</span>
          </p>
        )}

        {/* Full Video & Audio Performance Showcase */}
        <TeacherMediaShowcase
          portfolioItems={bundle?.portfolio?.items || []}
          legacyMediaItems={mediaItems}
          legacyAudioItems={audioItems}
          isFemale={isFemale}
          locale={locale}
          copy={copy}
        />

        {/* Teacher Public Bio & Verified Ijazah Images */}
        <section className="wn-ft-portfolio__card">
          <h3>
            <GraduationCap size={17} aria-hidden="true" />
            <span>{isRTL ? 'النبذة التعريفية وصور الإجازات' : 'Bio & Verified Ijazah Certificates'}</span>
          </h3>
          {teacher.user?.bio ? (
            <p className="m-0 text-sm leading-7 text-[var(--wn-text-secondary)]">{teacher.user.bio}</p>
          ) : (
            <p className="m-0 text-sm leading-7 text-[var(--wn-text-secondary)]">
              {copy.noBio}
            </p>
          )}
          <div className="wn-ft-portfolio__facts">
            {teacher.quranInfo?.ijazaType && (
              <div>
                <span>{isRTL ? 'الرواية / الإجازة' : 'Riwayah / Ijazah'}</span>
                <strong><Award size={13} className="inline me-1" aria-hidden="true" />{teacher.quranInfo.ijazaType}</strong>
              </div>
            )}
            {teacher.stats?.totalStudents > 0 && (
              <div>
                <span>{copy.studentsCount}</span>
                <strong><Users size={13} className="inline me-1" aria-hidden="true" />{teacher.stats.totalStudents}</strong>
              </div>
            )}
          </div>
          {(() => {
            const rawImgs = Array.isArray(teacher.publicIjazahImages) ? teacher.publicIjazahImages : [];
            const vaultImgs = Array.isArray(teacher.careerProfile?.ijazahVault)
              ? teacher.careerProfile.ijazahVault.map((entry) => entry?.certificateUrl).filter(Boolean)
              : [];
            const imgs = Array.from(
              new Set(
                [...rawImgs, ...vaultImgs]
                  .map((url) => teacherPublicImage(url))
                  .filter((url) => !isFallbackTeacherImage(url))
              )
            );
            if (!imgs.length) return null;
            return (
              <div className="space-y-2 pt-2">
                <p className="m-0 text-xs font-extrabold text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                  <Award size={14} className="text-[var(--wn-text-gold)]" aria-hidden="true" />
                  <span>{isRTL ? 'صور الإجازات الموثّقة' : 'Verified Ijazah Certificates'}</span>
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {imgs.map((imgUrl, idx) => (
                    <button
                      key={`${imgUrl}-${idx}`}
                      type="button"
                      onClick={() => setIjazahLightbox({
                        url: imgUrl,
                        title: isRTL ? `صورة الإجازة الموثّقة (${idx + 1})` : `Verified Ijazah Certificate (${idx + 1})`,
                      })}
                      className="group relative overflow-hidden rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface-soft)] aspect-[4/3] focus:outline-none focus:ring-2 focus:ring-[var(--wn-emerald)]"
                    >
                      <img
                        src={imgUrl}
                        alt={isRTL ? `إجازة قرآنية ${idx + 1}` : `Ijazah certificate ${idx + 1}`}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        loading="lazy"
                      />
                      <span className="absolute bottom-1.5 end-1.5 inline-flex items-center gap-1 rounded-full bg-[var(--wn-surface)]/90 px-2 py-0.5 text-xs font-bold text-[var(--wn-heading)]">
                        <Eye size={11} aria-hidden="true" />
                        <span>{isRTL ? 'تكبير' : 'View'}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
          {specializations.length > 0 && (
            <div className="wn-ft-pill-row">
              {specializations.map((spec) => (
                <span key={spec} className="wn-ft-tz-badge">
                  {specName(spec, locale, t)}
                </span>
              ))}
              {languages.map((lang) => (
                <span key={lang} className="wn-ft-tz-badge">
                  {languageName(lang, locale, t)}
                </span>
              ))}
            </div>
          )}
        </section>

        {ijazahLightbox ? (
          <div
            className="fixed inset-0 z-50 grid place-items-center bg-[var(--wn-mark-obsidian)]/80 p-4"
            role="dialog"
            aria-modal="true"
            aria-label={ijazahLightbox.title}
            onClick={(e) => {
              if (e.target === e.currentTarget) setIjazahLightbox(null);
            }}
          >
            <div className="w-full max-w-2xl rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm font-black text-[var(--wn-heading)]">{ijazahLightbox.title}</strong>
                <button
                  type="button"
                  onClick={() => setIjazahLightbox(null)}
                  aria-label={isRTL ? 'إغلاق' : 'Close'}
                  className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)]"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <img
                src={ijazahLightbox.url}
                alt={ijazahLightbox.title}
                className="max-h-[72vh] w-full rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] object-contain"
              />
            </div>
          </div>
        ) : null}

        {/* Live Teacher Availability Schedule */}
        <section className="wn-ft-portfolio__card">
          <h3>
            <Calendar size={17} aria-hidden="true" />
            <span>{isRTL ? 'المواعيد المتاحة في جدول المعلّم' : 'Tutor’s available schedule'}</span>
          </h3>
          {groupedDays.length > 0 ? (
            <div className="space-y-3">
              <div className="wn-ft-pill-row">
                {groupedDays.map(({ dayKey, slots }) => {
                  const first = new Date(slots[0].startsAt);
                  const active = dayKey === activeDayKey;
                  return (
                    <button
                      key={dayKey}
                      type="button"
                      aria-pressed={active}
                      className="wn-ft-chip"
                      onClick={() => { setSelectedDay(dayKey); setPickedSlotIso(''); }}
                    >
                      {first.toLocaleDateString(intlLocale, {
                        timeZone: localTimezone,
                        weekday: 'short',
                        day: 'numeric',
                        month: 'short',
                      })}
                    </button>
                  );
                })}
              </div>
              <div className="wn-ft-pill-row">
                {activeDaySlots.map((slot) => {
                  const active = pickedSlotIso === slot.startsAt;
                  return (
                    <button
                      key={slot.startsAt}
                      type="button"
                      aria-pressed={active}
                      className="wn-ft-chip"
                      onClick={() => setPickedSlotIso(active ? '' : slot.startsAt)}
                    >
                      {new Date(slot.startsAt).toLocaleTimeString(intlLocale, {
                        timeZone: localTimezone,
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="m-0 text-sm text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'جدول هذا المعلّم مرن حالياً — يمكنك اختياره وتحديد الوقت المناسب لك أو إرسال اقتراح موعد مباشر.'
                : 'This tutor has flexible hours — select them to propose your preferred day and time.'}
            </p>
          )}
        </section>

        {/* Student Reviews */}
        {reviews.length > 0 && (
          <section className="wn-ft-portfolio__card">
            <h3>
              <Star size={17} aria-hidden="true" />
              <span>{isRTL ? `آراء الطلاب (${reviews.length})` : `Student reviews (${reviews.length})`}</span>
            </h3>
            <div className="space-y-2.5">
              {reviews.slice(0, 3).map((rev) => (
                <article key={rev._id} className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[var(--wn-heading)]">{rev.student?.name || copy.studentFallback}</strong>
                    <span className="text-xs font-bold text-[var(--wn-text-gold)]">★ {rev.rating}</span>
                  </div>
                  {rev.comment && <p className="mt-1 mb-0 text-xs text-[var(--wn-text-secondary)] leading-6">{rev.comment}</p>}
                </article>
              ))}
            </div>
          </section>
        )}
          </div>
        </div>
      </div>

      <div className="wn-ft-portfolio__footer">
        <div className="wn-ft-portfolio__container wn-ft-portfolio__footer-inner">
          <button
            type="button"
            className="wn-btn wn-btn--primary min-h-[46px] flex-1"
            onClick={() => {
              if (pickedSlotIso && typeof onSelectSlot === 'function') {
                onSelectSlot(teacherId, pickedSlotIso);
              } else if (typeof onSelectTeacher === 'function') {
                onSelectTeacher(teacherId);
              }
              handleBackClose();
            }}
          >
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>
              {pickedSlotIso
                ? (isRTL ? 'اختيار هذا الموعد والمعلّم' : 'Select this slot & tutor')
                : (isRTL ? 'اختيار هذا المعلّم وعرض مواعيده' : 'Select this tutor')}
            </span>
          </button>
          <button
            type="button"
            className="wn-btn wn-btn--secondary min-h-[46px]"
            onClick={() => {
              if (typeof onNegotiate === 'function') onNegotiate(teacherId);
              handleBackClose();
            }}
          >
            <MessageSquare size={16} aria-hidden="true" />
            <span>{isRTL ? 'مواعيده لا تناسبني — اقترح موعداً' : 'Propose alternate time'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
