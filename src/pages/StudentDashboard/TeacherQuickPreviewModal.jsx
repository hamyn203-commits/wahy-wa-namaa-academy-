import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  GraduationCap,
  Headphones,
  Play,
  RefreshCw,
  ShieldCheck,
  Star,
  Video,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import Modal from '../../components/shared/Modal';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import Skeleton from '../../components/shared/Skeleton';
import {
  isFemaleTeacher,
  safeTeacherAvatarSrc,
  teacherProfileRoute,
  teacherPublicAudio,
  teacherPublicVideo,
} from '../../lib/teacherMedia';
import { fetchTeacherBundle } from '../../lib/teacherProfileCache';
import { getBookingPolicySummary } from '../../lib/bookingPolicy';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import { languageName, specName } from '../TeacherProfile/teacherLabels';

export default function TeacherQuickPreviewModal({
  teacher,
  locale: propLocale,
  hideBookButton = false,
  onClose,
}) {
  const { locale: ctxLocale, t } = useI18n();
  const activeLocale = propLocale || ctxLocale || 'ar';
  const isAr = activeLocale === 'ar';
  const lp = (path) => localizedPath(path, activeLocale);
  const teacherId = String(teacher?._id || teacher?.id || '');
  const teacherFetchKey = String(teacher?.slug || teacherId || '');

  const mp = t?.student?.marketplace || {};
  const mpSpecs = mp.specs || {};
  const mpLangs = mp.languages || {};
  const common = t?.common || {};

  const [bundle, setBundle] = useState({
    teacher,
    reviews: [],
    availability: { configured: false, slots: [] },
    portfolio: { items: [], total: 0 },
  });
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const [activeClipId, setActiveClipId] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [videoRetryNonce, setVideoRetryNonce] = useState(0);

  useEffect(() => {
    if (!teacherFetchKey) return undefined;
    let cancelled = false;
    setLoadingDetails(true);
    setLoadError(false);
    setActiveClipId('');
    setVideoError(false);
    setBundle({
      teacher,
      reviews: [],
      availability: { configured: false, slots: [] },
      portfolio: { items: [], total: 0 },
    });

    fetchTeacherBundle(teacherFetchKey)
      .then((result) => {
        if (cancelled) return;
        setBundle({
          teacher: result.teacher || teacher,
          reviews: result.reviews || [],
          availability: result.availability || { configured: false, slots: [] },
          portfolio: result.portfolio || { items: [], total: 0 },
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => {
      cancelled = true;
    };
  }, [teacherFetchKey, teacher, retrySeq]);

  const activeTeacher = bundle.teacher || teacher;
  const female = isFemaleTeacher(activeTeacher);

  const playableClips = useMemo(() => {
    if (!activeTeacher) return [];
    const seen = new Set();
    const list = [];
    const pushUnique = (clip) => {
      if (!clip.url || seen.has(clip.url)) return;
      seen.add(clip.url);
      list.push(clip);
    };

    const portfolioItems = Array.isArray(bundle.portfolio?.items) ? bundle.portfolio.items : [];
    for (const item of portfolioItems) {
      if (item.mediaKind === 'audio' || item.type === 'audio_recitation') {
        const audioUrl = teacherPublicAudio(item.mediaUrl);
        if (audioUrl) {
          pushUnique({
            id: `pf-${item._id}`,
            kind: 'audio',
            url: audioUrl,
            label: item.title || (isAr ? 'تلاوة صوتية' : 'Audio recitation'),
          });
        }
      } else if (item.mediaKind === 'video') {
        if (female && !item.isMotionGraphicOrScreen) continue;
        const videoUrl = teacherPublicVideo(item.mediaUrl);
        if (videoUrl) {
          pushUnique({
            id: `pf-${item._id}`,
            kind: 'video',
            url: videoUrl,
            label: item.title || (isAr ? 'تلاوة مرئية' : 'Video recitation'),
          });
        }
      }
      if (list.length >= 4) break;
    }

    if (!female) {
      const introUrl = teacherPublicVideo(activeTeacher.media?.introductionVideo);
      if (introUrl) {
        pushUnique({
          id: 'legacy-intro',
          kind: 'video',
          url: introUrl,
          label: mp.watchIntro || (isAr ? 'فيديو تعريفي' : 'Watch intro'),
        });
      }
    }
    const recitationUrl = teacherPublicVideo(activeTeacher.media?.recitationVideo);
    if (recitationUrl) {
      pushUnique({
        id: 'legacy-recitation',
        kind: 'video',
        url: recitationUrl,
        label: mp.hearRecitation || (isAr ? 'سماع التلاوة' : 'Hear recitation'),
      });
    }
    const audioRecitation = teacherPublicAudio(
      activeTeacher.media?.recitationAudio || activeTeacher.media?.audioRecordings?.[0]
    );
    if (audioRecitation) {
      pushUnique({
        id: 'legacy-audio',
        kind: 'audio',
        url: audioRecitation,
        label: isAr ? 'تلاوة صوتية' : 'Audio recitation',
      });
    }

    return list;
  }, [activeTeacher, bundle.portfolio, female, isAr, mp.hearRecitation, mp.watchIntro]);

  if (!teacher) return null;

  const resolvedId = String(activeTeacher._id || teacherId);
  const profileLink = lp(teacherProfileRoute(activeTeacher));
  const name = activeTeacher.user?.name || activeTeacher.personalInfo?.fullName || activeTeacher.name || (t?.student?.booking?.quranTeacher || 'Quran tutor');
  const rating = Number(activeTeacher.rating?.average || 0);
  const ratingCount = Number(activeTeacher.rating?.count || 0);
  const experience = Number(activeTeacher.quranInfo?.teachingExperience || activeTeacher.experience || 0);
  const ijazat = Number(activeTeacher.quranInfo?.numberOfIjazat || activeTeacher.ijazat || 0);
  const ijazaType = String(activeTeacher.quranInfo?.ijazaType || activeTeacher.ijazaType || '').trim();
  const publishedWorksCount = Math.max(
    Number(bundle.portfolio?.total || 0),
    Number(activeTeacher.portfolioApprovedCount || 0),
    playableClips.length,
  );
  const specializations = Array.isArray(activeTeacher.quranInfo?.specializations)
    ? activeTeacher.quranInfo.specializations
    : [];
  const languages = Array.isArray(activeTeacher.languages) ? activeTeacher.languages : [];

  const activeClip = playableClips.find((clip) => clip.id === activeClipId) || null;
  const nearestSlots = Array.isArray(bundle.availability?.slots) ? bundle.availability.slots.slice(0, 4) : [];
  const policySummary = getBookingPolicySummary(bundle.availability, activeTeacher, activeLocale);
  const intlLocale = resolveIntlLocale(activeLocale);

  const resolveSpecLabel = (spec) => {
    const keyMap = { 'non-arabic': 'nonArabic', 'arabic-language': 'arabicLanguage' };
    return mpSpecs[keyMap[spec] || spec] || specName(spec, activeLocale);
  };

  const resolveLangLabel = (lang) => {
    const k = String(lang || '').toLowerCase();
    return mpLangs[k] || languageName(lang, activeLocale);
  };

  return (
    <Modal isOpen={Boolean(teacher)} onClose={onClose} title={name} maxWidth="42rem">
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <TeacherAvatar
            src={safeTeacherAvatarSrc(activeTeacher)}
            name={name}
            alt={name}
            size="lg"
            loading="eager"
            className="h-20 w-20 shrink-0 rounded-2xl border border-[var(--wn-border-mint)]"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {activeTeacher.isVerified && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                  <CheckCircle2 size={12} aria-hidden="true" />
                  {mp.verified || (isAr ? 'معلم معتمد' : 'Verified')}
                </span>
              )}
              {female && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-heading)]">
                  <ShieldCheck size={12} aria-hidden="true" />
                  {isAr ? 'خصوصية قسم السيدات' : 'Ladies Privacy Protected'}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--wn-text-secondary)]">
              {rating > 0 && (
                <span className="inline-flex items-center gap-1 font-bold text-[var(--wn-text-gold)]">
                  <Star size={13} fill="currentColor" aria-hidden="true" /> {rating.toFixed(1)}
                  {ratingCount > 0 ? <span className="font-normal">({ratingCount})</span> : null}
                </span>
              )}
              {experience > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Clock size={13} aria-hidden="true" /> {experience} {mp.yearsUnit || (isAr ? 'سنوات خبرة' : 'years')}
                </span>
              )}
              {ijazat > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Award size={13} aria-hidden="true" /> {ijazat} {mp.ijazahsUnit || (isAr ? 'إجازات' : 'ijazahs')}
                </span>
              )}
              {publishedWorksCount > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--wn-badge-emerald-text)]">
                  <Video size={13} aria-hidden="true" /> {publishedWorksCount} {isAr ? 'أعمال منشورة' : 'published works'}
                </span>
              )}
            </div>
            {ijazaType && (
              <p className="mt-1 text-xs font-semibold text-[var(--wn-text-accent)] truncate">
                {ijazaType}
              </p>
            )}
          </div>
        </div>

        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wn-danger)] bg-[var(--wn-danger-soft)] px-4 py-3 text-xs text-[var(--wn-text-danger)]">
            <span>{t?.student?.errors?.loadFailed || (isAr ? 'تعذر تحميل البيانات. حاول مرة أخرى.' : 'Could not load data. Please try again.')}</span>
            <button
              type="button"
              onClick={() => setRetrySeq((n) => n + 1)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-1.5 font-bold text-[var(--wn-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>{common.retry || (isAr ? 'إعادة المحاولة' : 'Try again')}</span>
            </button>
          </div>
        )}

        {playableClips.length > 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {playableClips.map((clip) => {
                const isActive = activeClip?.id === clip.id;
                const Icon = clip.kind === 'audio' ? Headphones : Play;
                return (
                  <button
                    key={clip.id}
                    type="button"
                    onClick={() => {
                      setVideoError(false);
                      setActiveClipId((current) => (current === clip.id ? '' : clip.id));
                    }}
                    className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)] ${
                      isActive
                        ? 'border-[var(--wn-emerald-deep)] bg-[var(--wn-emerald-deep)] text-[var(--wn-text-inverse)]'
                        : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                    }`}
                  >
                    <Icon size={14} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{clip.label}</span>
                  </button>
                );
              })}
            </div>
            {activeClip && (
              <div className="overflow-hidden rounded-2xl bg-[var(--wn-emerald-deep)]">
                {activeClip.kind === 'audio' ? (
                  <div className="p-4">
                    <audio
                      key={`${activeClip.url}-${videoRetryNonce}`}
                      src={activeClip.url}
                      controls
                      autoPlay
                      preload="metadata"
                      onLoadedData={() => setVideoError(false)}
                      onError={() => setVideoError(true)}
                      className="w-full"
                    />
                  </div>
                ) : (
                  <video
                    key={`${activeClip.url}-${videoRetryNonce}`}
                    src={activeClip.url}
                    controls
                    autoPlay
                    playsInline
                    preload="metadata"
                    onLoadedData={() => setVideoError(false)}
                    onError={() => setVideoError(true)}
                    className="w-full max-h-72 object-contain bg-[var(--wn-emerald-deep)]"
                  />
                )}
                {videoError && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-[var(--wn-danger-soft)] px-3.5 py-2 text-xs text-[var(--wn-text-danger)]">
                    <span>{t?.student?.errors?.loadFailed || (isAr ? 'تعذر تشغيل التسجيل حاليًا.' : 'Could not play this recording right now.')}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setVideoError(false);
                        setVideoRetryNonce((n) => n + 1);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 font-bold text-[var(--wn-text-primary)]"
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      <span>{common.retry || (isAr ? 'إعادة المحاولة' : 'Try again')}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
          <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">{mp.aboutTutor || (isAr ? 'نبذة عن المعلم' : 'About the tutor')}</h4>
          {loadingDetails && !activeTeacher.user?.bio ? (
            <div className="space-y-2"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /></div>
          ) : (
            <p className="text-sm leading-relaxed text-[var(--wn-text-secondary)]">
              {activeTeacher.user?.bio || (mp.defaultBio || (isAr ? 'معلم قرآن كريم معتمد في أكاديمية وَحْيٌ وَنَمَاء.' : 'Certified Quran tutor at Wahy Wa Namaa Academy.'))}
            </p>
          )}
          {specializations.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {specializations.map((spec) => (
                <span key={spec} className="rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                  {resolveSpecLabel(spec)}
                </span>
              ))}
              {languages.map((lang) => (
                <span key={lang} className="rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--wn-text-secondary)]">
                  {resolveLangLabel(lang)}
                </span>
              ))}
            </div>
          )}
        </div>

        {!hideBookButton && (
          <div className="space-y-2">
            <h4 className="text-sm font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
              <Calendar size={15} className="text-[var(--wn-link)]" aria-hidden="true" />
              <span>{mp.nearestSlots || (isAr ? 'أقرب المواعيد المتاحة' : 'Nearest available slots')}</span>
            </h4>
            {loadingDetails ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><Skeleton className="h-11 rounded-xl" /><Skeleton className="h-11 rounded-xl" /></div>
            ) : nearestSlots.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {nearestSlots.map((slot) => (
                  <Link
                    key={slot.startsAt}
                    to={lp(`/book-trial/${resolvedId}?time=${encodeURIComponent(slot.startsAt)}`)}
                    onClick={onClose}
                    className="min-h-[44px] flex items-center rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3 py-2 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:border-[var(--wn-emerald)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                  >
                    {new Date(slot.startsAt).toLocaleString(intlLocale, {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </Link>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {policySummary.noSlotsMessage || mp.suggestTimeNote || (isAr ? 'يمكنك اقتراح الموعد الأنسب لك في صفحة الحجز.' : 'You can suggest your preferred time on the booking page.')}
              </p>
            )}
          </div>
        )}

        <div className={`grid grid-cols-1 ${hideBookButton ? '' : 'sm:grid-cols-2'} gap-2 pt-2`}>
          <Link
            to={profileLink}
            state={{ prefetchedTeacher: activeTeacher }}
            onClick={onClose}
            className="wn-btn wn-btn--secondary wn-btn--md wn-btn--block min-h-[44px]"
          >
            <BookOpen size={15} aria-hidden="true" />
            <span>{mp.fullProfile || (isAr ? 'عرض الملف والمعرض الكامل' : 'Full profile & portfolio')}</span>
          </Link>
          {!hideBookButton && (
            <Link
              to={lp('/book-trial/' + resolvedId)}
              onClick={onClose}
              className="wn-btn wn-btn--primary wn-btn--md wn-btn--block min-h-[44px]"
            >
              <GraduationCap size={15} aria-hidden="true" />
              <span>{mp.bookTrial || (isAr ? 'حجز حصة تجريبية' : 'Book trial')}</span>
            </Link>
          )}
        </div>
      </div>
    </Modal>
  );
}

