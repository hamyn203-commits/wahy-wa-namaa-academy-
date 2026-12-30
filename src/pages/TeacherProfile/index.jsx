import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  GraduationCap,
  MapPin,
  Play,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  Users,
  Video,
  X,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import WahyNamaaEmblem from '../../components/WahyNamaaEmblem';
import EmptyState from '../../components/shared/EmptyState';
import Skeleton from '../../components/shared/Skeleton';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { useSEO } from '../../hooks/useSEO';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import { trackIntent } from '../../lib/analytics';
import { teacherPublicAudio, teacherPublicImage, teacherPublicVideo } from '../../lib/teacherMedia';
import { fetchTeacherBundle, getCachedTeacherBundle } from '../../lib/teacherProfileCache';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useStudentTeacherLock } from '../../hooks/useStudentTeacherLock';
import { buildTrialUrlWithJourney, mergeTrialJourney } from '../../lib/trialJourney';
import { getProfileCopy, languageName, specName } from './teacherLabels';
import TeacherMediaShowcase from './TeacherMediaShowcase';
import TeacherShareModal from './TeacherShareModal';
import PrintableTeacherCvModal from './PrintableTeacherCvModal';
import QuickBookingSidebar from './QuickBookingSidebar';
import '../../styles/public-experience.css';
import './TeacherProfile.css';

const TUTOR_REQUEST = {
  ar: ['أطلب هذا المعلّم', 'سنسجّل اختيارك كتفضيل ونتواصل معك لتأكيد المعلّم والموعد.'],
  en: ['Request this teacher', 'We’ll record your preference and contact you to confirm the teacher and time.'],
  fr: ['Demander ce professeur', 'Nous noterons votre préférence et vous contacterons pour confirmer le professeur et l’horaire.'],
  de: ['Diese Lehrkraft anfragen', 'Wir merken deinen Wunsch vor und melden uns, um Lehrkraft und Termin zu bestätigen.'],
  tr: ['Bu öğretmeni talep et', 'Tercihinizi kaydeder, öğretmeni ve ders saatini onaylamak için sizinle iletişime geçeriz.'],
  ur: ['اس استاد کی درخواست کریں', 'ہم آپ کی ترجیح درج کرکے استاد اور وقت کی تصدیق کے لیے آپ سے رابطہ کریں گے۔'],
  id: ['Ajukan guru ini', 'Kami akan mencatat pilihan Anda dan menghubungi Anda untuk mengonfirmasi guru dan jadwal.'],
  ms: ['Mohon guru ini', 'Kami akan merekodkan pilihan anda dan menghubungi anda untuk mengesahkan guru dan waktu kelas.'],
  ku: ['داوای ئەم مامۆستایە بکە', 'هەڵبژاردنەکەت تۆمار دەکەین و بۆ پشتڕاستکردنەوەی مامۆستا و کات پەیوەندیت پێوە دەکەین.'],
};

function resolveIsFemale(teacher) {
  const g = String(teacher?.personalInfo?.gender || teacher?.user?.gender || '').toLowerCase();
  return g === 'female' || g === 'women';
}

export default function TeacherProfile() {
  const { id: idParam, slug: slugParam } = useParams();
  const teacherKey = idParam || slugParam || '';
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { locale, dir, isRTL, t } = useI18n();
  const { createTeacherSchema, createBreadcrumbSchema } = useSEO();
  const { isAuthenticated, user } = useAuth();
  const isStudent = user?.role === 'student';
  const { lock } = useStudentTeacherLock(isStudent);

  const prefetchedTeacher = location.state?.prefetchedTeacher || null;
  const cachedWarm = getCachedTeacherBundle(teacherKey);

  const [teacher, setTeacher] = useState(() => cachedWarm?.teacher || prefetchedTeacher || null);
  const [reviews, setReviews] = useState(() => cachedWarm?.reviews || []);
  const [availability, setAvailability] = useState(
    () => cachedWarm?.availability || { configured: false, teacherTimezone: '', slots: [] },
  );
  const [portfolioItems, setPortfolioItems] = useState(() => cachedWarm?.portfolio?.items || []);
  const [portfolioPage, setPortfolioPage] = useState(() => cachedWarm?.portfolio?.page || 1);
  const [portfolioTotalPages, setPortfolioTotalPages] = useState(() => cachedWarm?.portfolio?.totalPages || 1);
  const [portfolioTotal, setPortfolioTotal] = useState(() => cachedWarm?.portfolio?.total || 0);
  const [loadingMorePortfolio, setLoadingMorePortfolio] = useState(false);

  const [loading, setLoading] = useState(() => !(cachedWarm?.teacher || prefetchedTeacher));
  const [detailsLoading, setDetailsLoading] = useState(() => !cachedWarm);
  const [fetchError, setFetchError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [activeSection, setActiveSection] = useState('all');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareClipTitle, setShareClipTitle] = useState('');
  const [cvModalOpen, setCvModalOpen] = useState(() => searchParams.get('printCv') === '1');
  const [certLightbox, setCertLightbox] = useState(null);
  const [showAllExperiences, setShowAllExperiences] = useState(false);
  const tabRefs = useRef([]);
  const viewedRef = useRef('');

  useEffect(() => {
    if (searchParams.get('printCv') === '1') {
      setCvModalOpen(true);
    }
  }, [searchParams]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [teacherKey]);

  useEffect(() => {
    const refParam = String(searchParams.get('ref') || slugParam || '').trim().toLowerCase();
    if (refParam && /^[a-z0-9-]{3,80}$/.test(refParam)) {
      mergeTrialJourney({ referralSlug: refParam });
    }
  }, [searchParams, slugParam]);

  useEffect(() => {
    let cancelled = false;
    const warm = getCachedTeacherBundle(teacherKey);
    if (warm) {
      setTeacher(warm.teacher);
      setReviews(warm.reviews);
      setAvailability(warm.availability);
      setPortfolioItems(warm.portfolio?.items || []);
      setPortfolioPage(warm.portfolio?.page || 1);
      setPortfolioTotalPages(warm.portfolio?.totalPages || 1);
      setPortfolioTotal(warm.portfolio?.total || 0);
      setLoading(false);
      setDetailsLoading(false);
      setFetchError(false);
      return () => { cancelled = true; };
    }

    setTeacher(prefetchedTeacher || null);
    setReviews([]);
    setAvailability({ configured: false, teacherTimezone: '', slots: [] });
    setPortfolioItems([]);
    setPortfolioPage(1);
    setPortfolioTotalPages(1);
    setPortfolioTotal(0);
    setLoading(!prefetchedTeacher);
    setDetailsLoading(true);
    setFetchError(false);

    fetchTeacherBundle(teacherKey)
      .then((bundle) => {
        if (cancelled) return;
        setTeacher(bundle.teacher);
        setReviews(bundle.reviews);
        setAvailability(bundle.availability);
        setPortfolioItems(bundle.portfolio?.items || []);
        setPortfolioPage(bundle.portfolio?.page || 1);
        setPortfolioTotalPages(bundle.portfolio?.totalPages || 1);
        setPortfolioTotal(bundle.portfolio?.total || 0);
        setFetchError(false);
        if (bundle.teacher?._id) {
          trackIntent('teacher_view', { targetId: String(bundle.teacher._id) });
        }
      })
      .catch(() => {
        if (!cancelled) setFetchError(true);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setDetailsLoading(false);
        }
      });

    return () => { cancelled = true; };
  }, [teacherKey, prefetchedTeacher, reloadNonce]);

  const canonicalId = teacher?._id ? String(teacher._id) : (idParam || '');
  useEffect(() => {
    if (!canonicalId || viewedRef.current === canonicalId) return;
    viewedRef.current = canonicalId;
    const key = `wn_tp_viewed_${canonicalId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, '1');
    } catch { /* ignore */ }
    api.post(`/api/teacher-portfolio/public/${encodeURIComponent(canonicalId)}/view`, {}).catch(() => {});
  }, [canonicalId]);

  const handleLoadMorePortfolio = useCallback(async () => {
    if (!canonicalId || loadingMorePortfolio || portfolioPage >= portfolioTotalPages) return;
    setLoadingMorePortfolio(true);
    try {
      const nextPage = portfolioPage + 1;
      const res = await api.get(`/api/teacher-portfolio/public/${encodeURIComponent(canonicalId)}?page=${nextPage}&limit=12`);
      if (Array.isArray(res?.items)) {
        setPortfolioItems((prev) => {
          const existingIds = new Set(prev.map((x) => String(x._id)));
          return [...prev, ...res.items.filter((x) => !existingIds.has(String(x._id)))];
        });
        setPortfolioPage(Number(res.page || nextPage));
        setPortfolioTotalPages(Number(res.totalPages || portfolioTotalPages));
        setPortfolioTotal(Number(res.total || portfolioTotal));
      }
    } catch { /* non-blocking */ } finally {
      setLoadingMorePortfolio(false);
    }
  }, [canonicalId, loadingMorePortfolio, portfolioPage, portfolioTotalPages, portfolioTotal]);

  const copy = useMemo(() => getProfileCopy(locale, t), [locale, t]);
  const intlLocale = resolveIntlLocale(locale);
  const isLockedToThisTeacher = Boolean(lock && canonicalId && String(lock.teacherId) === canonicalId);
  const BackArrow = isRTL ? ArrowRight : ArrowLeft;
  const backTarget = isStudent
    ? localizedPath(isLockedToThisTeacher ? '/student/dashboard' : '/student/dashboard?tab=discover', locale)
    : localizedPath('/teachers', locale);

  const handleBookTrial = ({ date = '', time = '', negotiate = false } = {}) => {
    trackIntent('trial_cta', { targetId: `teacher:${canonicalId}` });
    const teacherDisplayName = teacher?.user?.name || teacher?.personalInfo?.fullName || '';
    const refSlug = String(searchParams.get('ref') || teacher?.slug || '').trim().toLowerCase();
    if (!isAuthenticated) {
      const mode = negotiate ? 'negotiate' : (time ? 'teacher_slot' : '');
      const patch = {
        teacherPreference: canonicalId,
        teacherName: teacherDisplayName,
        ...(refSlug ? { referralSlug: refSlug } : {}),
        slot: negotiate ? '' : (time || ''),
        mode,
      };
      mergeTrialJourney(patch);
      navigate(localizedPath(buildTrialUrlWithJourney(patch), locale));
      return;
    }
    const query = new URLSearchParams();
    if (date) query.set('date', date);
    if (time) query.set('time', time);
    const suffix = query.toString() ? `?${query.toString()}` : '';
    navigate(localizedPath(`/book-trial/${canonicalId}${suffix}`, locale));
  };

  const tabItems = useMemo(() => ([
    { id: 'all', label: copy.allSections },
    { id: 'media', label: locale === 'ar' ? 'معرض الأعمال' : 'Portfolio' },
    { id: 'about', label: locale === 'ar' ? 'النبذة والسند' : 'About & Sanad' },
    { id: 'reviews', label: `${copy.reviewsSection} (${reviews.length})` },
  ]), [copy, locale, reviews.length]);

  const handleTabKeyDown = useCallback((event, currentIndex) => {
    const count = tabItems.length;
    if (!count) return;
    let nextIndex = null;
    if (event.key === 'ArrowRight') {
      nextIndex = isRTL ? (currentIndex - 1 + count) % count : (currentIndex + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = isRTL ? (currentIndex + 1) % count : (currentIndex - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = tabItems[nextIndex];
    setActiveSection(target.id);
    tabRefs.current[nextIndex]?.focus();
  }, [isRTL, tabItems]);

  if (loading) {
    return (
      <>
        <GlobalHeader />
        <main id="main-content" tabIndex={-1} className="wn-tp-shell py-6 md:py-8" dir={dir} role="status" aria-live="polite">
          <span className="sr-only">{copy.loadingProfile}</span>
          <div className="page-container space-y-6">
            <Skeleton className="h-5 w-40 rounded-lg" />
            <div className="wn-tp-hero p-6 md:p-8">
              <div className="flex flex-col gap-5 md:flex-row md:items-center">
                <Skeleton className="h-36 w-32 rounded-2xl bg-[var(--wn-surface)]/15 shrink-0" />
                <div className="flex-1 space-y-3">
                  <Skeleton className="h-5 w-36 bg-[var(--wn-surface)]/15" />
                  <Skeleton className="h-9 w-2/3 bg-[var(--wn-surface)]/20" />
                  <Skeleton className="h-14 w-full rounded-xl bg-[var(--wn-surface)]/15" />
                </div>
              </div>
            </div>
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
              <Skeleton className="h-72 rounded-2xl" />
              <Skeleton className="h-80 rounded-2xl" />
            </div>
          </div>
        </main>
        <GlobalFooter />
      </>
    );
  }

  if (!teacher && fetchError) {
    return (
      <>
        <GlobalHeader />
        <main id="main-content" tabIndex={-1} className="wn-tp-shell min-h-[70vh] grid place-items-center px-4" dir={dir}>
          <div className="wn-tp-card max-w-xl w-full p-6 sm:p-8 text-center space-y-3" role="alert">
            <AlertTriangle size={44} className="mx-auto text-[var(--wn-warning)]" aria-hidden="true" />
            <h1 className="text-xl font-black text-[var(--wn-heading)]">{copy.loadErrorTitle}</h1>
            <p className="text-sm text-[var(--wn-text-secondary)]">{copy.loadErrorHint}</p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="wn-btn wn-btn--primary min-h-[44px]"
              >
                <RefreshCw size={16} aria-hidden="true" />
                <span>{copy.retryBtn}</span>
              </button>
              <Link to={backTarget} className="wn-btn wn-btn--secondary min-h-[44px]">
                <BackArrow size={16} aria-hidden="true" />
                <span>{isStudent ? copy.backToDashboard : copy.backToList}</span>
              </Link>
            </div>
          </div>
        </main>
        <GlobalFooter />
      </>
    );
  }

  if (!teacher) {
    return (
      <>
        <GlobalHeader />
        <main id="main-content" tabIndex={-1} className="wn-tp-shell min-h-[70vh] grid place-items-center px-4" dir={dir}>
          <div className="wn-tp-card max-w-xl w-full p-6 sm:p-8 text-center space-y-3">
            <GraduationCap size={44} className="mx-auto text-[var(--wn-emerald)]" aria-hidden="true" />
            <h1 className="text-xl font-black text-[var(--wn-heading)]">{copy.profileUnavailable}</h1>
            <p className="text-sm text-[var(--wn-text-secondary)]">{copy.profileUnavailableHint}</p>
            <Link to={backTarget} className="wn-btn wn-btn--primary mt-2 inline-flex min-h-[44px]">
              <BackArrow size={16} aria-hidden="true" />
              <span>{isStudent ? copy.backToDashboard : copy.backToList}</span>
            </Link>
          </div>
        </main>
        <GlobalFooter />
      </>
    );
  }

  const isFemale = resolveIsFemale(teacher);
  const name = teacher.user?.name || teacher.personalInfo?.fullName || copy.tutorFallback;
  const teacherSlug = teacher.slug || '';
  const [requestLabel, requestNote] = TUTOR_REQUEST[locale] || TUTOR_REQUEST.en;
  const requestHref = buildTrialUrlWithJourney({
    teacherPreference: canonicalId,
    teacherName: name,
    ...(teacherSlug ? { referralSlug: teacherSlug } : {}),
    slot: '',
    mode: '',
  });
  const ratingAverage = Number(teacher.rating?.average ?? teacher.stats?.rating?.average ?? 0);
  const ratingCount = Number(teacher.rating?.count ?? teacher.stats?.rating?.count ?? 0);
  const specializations = Array.isArray(teacher.quranInfo?.specializations) ? teacher.quranInfo.specializations : [];
  const languages = Array.isArray(teacher.languages) ? teacher.languages : [];

  const media = teacher.media || {};
  const legacyMediaItems = Array.from(new Map([
    ...(!isFemale ? [{ key: 'intro', title: copy.introVideoTitle, url: media.introductionVideo }] : []),
    {
      key: 'recitation',
      title: isFemale && isRTL ? 'تلاوة المعلّمة (موشن جرافيك صوتي)' : copy.recitationVideoTitle,
      url: media.recitationVideo,
    },
    ...(!isFemale ? [{ key: 'method', title: copy.methodVideoTitle, url: media.teachingMethodVideo }] : []),
    ...(Array.isArray(media.additionalVideos) ? media.additionalVideos : []).filter(Boolean).map((url, index) => ({
      key: `additional-${index}`,
      title: String(copy.additionalRecitationTitle || 'Additional recitation {index}').replace('{index}', String(index + 1)),
      url,
    })),
  ]
    .map((item) => ({ ...item, url: teacherPublicVideo(item.url) }))
    .filter((item) => item.url)
    .map((item) => [item.url, item])).values());

  const legacyAudioItems = Array.from(new Set([
    media.recitationAudio,
    ...(Array.isArray(media.audioRecordings) ? media.audioRecordings : []),
  ]
    .filter(Boolean)
    .map((audio) => teacherPublicAudio(audio))
    .filter(Boolean)));

  // Exact deduplicated count matching TeacherMediaShowcase (zero Hero vs Feed mismatch!)
  const portfolioUrls = new Set(portfolioItems.map((x) => x?.mediaUrl).filter(Boolean));
  const extraLegacyVideos = legacyMediaItems.filter((x) => x.url && !portfolioUrls.has(x.url)).length;
  const extraLegacyAudios = legacyAudioItems.filter((url) => url && !portfolioUrls.has(url)).length;
  const totalWorksCount = Math.max(portfolioTotal, portfolioItems.length) + extraLegacyVideos + extraLegacyAudios;

  const renderedTabs = tabItems.map((tab) => (
    tab.id === 'media' ? { ...tab, label: `${tab.label} (${totalWorksCount})` } : tab
  ));

  const experienceYears = Number(teacher.quranInfo?.teachingExperience || 0);
  const careerProfile = teacher.careerProfile || {};
  const careerExperiences = Array.isArray(careerProfile.experiences) ? careerProfile.experiences : [];
  const careerIjazahVault = Array.isArray(careerProfile.ijazahVault) ? careerProfile.ijazahVault : [];
  const careerEducationAwards = Array.isArray(careerProfile.educationAwards) ? careerProfile.educationAwards : [];
  const visibleExperiences = showAllExperiences ? careerExperiences : careerExperiences.slice(0, 3);
  const ijazatCount = Math.max(Number(teacher.quranInfo?.numberOfIjazat || 0), careerIjazahVault.length);
  const studentsTotal = Number(teacher.stats?.totalStudents || 0);
  const primarySpec = specializations[0] ? specName(specializations[0], locale, t) : '';

  const heroStats = [
    experienceYears > 0 ? {
      key: 'exp',
      icon: Clock,
      value: experienceYears,
      label: copy.yearsExperience,
    } : null,
    ijazatCount > 0 ? {
      key: 'ijazat',
      icon: Award,
      value: ijazatCount,
      label: locale === 'ar' ? 'إجازات بالسند' : copy.listedIjazahs,
    } : (primarySpec ? {
      key: 'spec',
      icon: Sparkles,
      value: primarySpec,
      label: locale === 'ar' ? 'التخصص الأساسي' : 'Primary specialty',
      isText: true,
    } : null),
    studentsTotal > 0 ? {
      key: 'students',
      icon: Users,
      value: studentsTotal,
      label: copy.studentsCount,
    } : null,
    totalWorksCount > 0 ? {
      key: 'works',
      icon: Video,
      value: totalWorksCount,
      label: locale === 'ar' ? 'أعمال منشورة' : 'Published works',
    } : null,
  ].filter(Boolean).slice(0, 4);

  const profileImage = isFemale ? '' : teacherPublicImage(media.profilePhoto || teacher.user?.avatar);
  const profileDescription = teacher.user?.bio || copy.defaultBio;
  const canonicalUrl = teacherSlug ? `/t/${teacherSlug}` : `/teachers/${canonicalId}`;
  const teacherSchema = createTeacherSchema({
    name,
    url: canonicalUrl,
    image: profileImage || '/assets/og-brand-card.png',
    specialty: specializations.map((s) => specName(s, locale, t)).join(' • ') || copy.defaultSpecialty,
    bio: profileDescription,
    languages: languages.map((l) => languageName(l, locale, t)),
  });
  const breadcrumbSchema = createBreadcrumbSchema([
    { name: copy.breadcrumbHome, url: '/' },
    { name: copy.breadcrumbTeachers, url: '/teachers' },
    { name, url: canonicalUrl },
  ]);

  const showMedia = activeSection === 'all' || activeSection === 'media';
  const showAbout = activeSection === 'all' || activeSection === 'about';
  const showReviews = activeSection === 'all' || activeSection === 'reviews';

  const shareSubtitle = specializations.slice(0, 3).map((s) => specName(s, locale, t)).join(' · ');
  const shareStatsLine = [
    experienceYears > 0 ? `${experienceYears} ${copy.yearsExperience}` : '',
    ijazatCount > 0 ? `${ijazatCount} ${locale === 'ar' ? 'إجازات' : 'Ijazahs'}` : '',
    totalWorksCount > 0 ? `${totalWorksCount} ${locale === 'ar' ? 'أعمال منشورة' : 'works'}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <>
      <SEOHead page={{
        title: name,
        description: profileDescription,
        image: profileImage || '/assets/og-brand-card.png',
        url: canonicalUrl,
        type: 'profile',
        schema: [teacherSchema, breadcrumbSchema],
      }} />
      <GlobalHeader seamlessHero />

      <main id="main-content" tabIndex={-1} className="wn-tp-shell" dir={dir}>
        {/* Full-Bleed Sovereign Obsidian-Emerald Banner (Seamless with GlobalHeader) */}
        <section className="wn-tp-banner">
          <svg className="wn-tp-arch-defs" width="0" height="0" aria-hidden="true">
            <defs>
              <clipPath id="wn-tp-arch" clipPathUnits="objectBoundingBox">
                <path d="M0 1V.46 C0 .16 .34 .14 .5 0 C.66 .14 1 .16 1 .46V1Z" />
              </clipPath>
            </defs>
          </svg>

          <div className="page-container wn-tp-banner__inner">
            {/* Clean Top Bar inside Banner (Back + Single Iconic Share/QR Action) */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link to={backTarget} className="wn-tp-back-link">
                <BackArrow size={16} aria-hidden="true" />
                <span>{isStudent ? copy.backToDashboard : copy.backToList}</span>
              </Link>
              <div className="flex flex-wrap items-center gap-2">
                {fetchError && (
                  <button
                    type="button"
                    onClick={() => setReloadNonce((n) => n + 1)}
                    className="wn-tp-banner-ghost-btn min-h-[40px]"
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>{copy.retryBtn}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCvModalOpen(true)}
                  className="wn-tp-banner-ghost-btn min-h-[42px]"
                >
                  <FileText size={15} aria-hidden="true" />
                  <span>{locale === 'ar' ? 'السيرة PDF' : 'PDF CV'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShareClipTitle('');
                    setShareOpen(true);
                  }}
                  className="wn-tp-banner-share-btn min-h-[42px]"
                >
                  <QrCode size={15} aria-hidden="true" />
                  <span>{locale === 'ar' ? 'مشاركة الملف والـ QR' : 'Share & QR Card'}</span>
                </button>
              </div>
            </div>

            {/* Scholar Showcase Grid */}
            <div className="wn-tp-scholar-stage">
              {/* Architectural Portrait / Privacy Seal */}
              <div className="wn-tp-portrait-col">
                {isFemale ? (
                  <div className="wn-tp-female-crest" aria-label={locale === 'ar' ? 'معلمة قرآن بقسم السيدات' : 'Female Quran Tutor'}>
                    <div className="wn-tp-female-crest__ring">
                      <WahyNamaaEmblem size={54} variant="light" seal decorative />
                    </div>
                    <span className="wn-tp-female-crest__tag">
                      <ShieldCheck size={13} aria-hidden="true" />
                      <span>{locale === 'ar' ? 'قسم السيدات' : 'Ladies Section'}</span>
                    </span>
                  </div>
                ) : (
                  <div className="wn-tp-portrait-arch">
                    <div className="wn-tp-portrait-arch__inner">
                      <TeacherAvatar
                        src={profileImage}
                        name={name}
                        alt={name}
                        size="xl"
                        loading="eager"
                        fetchPriority="high"
                        className="h-full w-full rounded-none object-cover"
                      />
                    </div>
                    <span className="wn-tp-portrait-seal" title={copy.verifiedTutor} aria-hidden="true">
                      <ShieldCheck size={16} />
                    </span>
                  </div>
                )}
              </div>

              {/* Scholar Identity & Compact Prestige Ribbon */}
              <div className="min-w-0 flex-1 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="wn-tp-eyebrow text-xs font-bold">
                    <ShieldCheck size={14} aria-hidden="true" />
                    <span>
                      {isFemale
                        ? (locale === 'ar' ? 'معلّمة قرآن معتمدة · قسم السيدات بخصوصية تامة' : 'Certified Female Tutor · Private Ladies Section')
                        : copy.verifiedTutor}
                    </span>
                  </span>
                  {teacher.quranInfo?.ijazaType && (
                    <span className="wn-tp-eyebrow wn-tp-eyebrow--gold text-xs font-bold">
                      <Award size={13} aria-hidden="true" />
                      <span>{teacher.quranInfo.ijazaType}</span>
                    </span>
                  )}
                  {teacher.isFeatured && (
                    <span className="wn-tp-eyebrow text-xs font-bold">
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{copy.featuredTutor}</span>
                    </span>
                  )}
                </div>

                <div>
                  <h1 className="wn-tp-title font-black">{name}</h1>
                  {careerProfile.headline ? (
                    <p className="mt-1.5 text-sm sm:text-base font-bold text-[var(--wn-mark-gold-light)] leading-snug">
                      {careerProfile.headline}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[var(--wn-mint)]">
                    {ratingCount > 0 && ratingAverage > 0 && (
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--wn-mark-gold-light)]">
                        <Star size={15} fill="currentColor" aria-hidden="true" />
                        <span>{ratingAverage.toFixed(1)}</span>
                        <span className="font-normal text-[var(--wn-mint)]">({ratingCount} {copy.reviewsLabel})</span>
                      </span>
                    )}
                    {teacher.personalInfo?.country && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin size={14} aria-hidden="true" />
                        <span>{teacher.personalInfo.country}</span>
                      </span>
                    )}
                    {languages.length > 0 && (
                      <span>{languages.map((lang) => languageName(lang, locale, t)).join(' · ')}</span>
                    )}
                  </div>
                </div>

                {/* Compact Sculpted Horizontal Prestige Ribbon (Zero bloated empty boxes!) */}
                {heroStats.length > 0 && (
                  <div className="wn-tp-prestige-ribbon">
                    {heroStats.map((stat) => {
                      const StatIcon = stat.icon;
                      return (
                        <div key={stat.key} className="wn-tp-prestige-item">
                          <span className="wn-tp-prestige-item__icon">
                            <StatIcon size={16} aria-hidden="true" />
                          </span>
                          <div>
                            <strong className={stat.isText ? 'text-sm font-extrabold text-[var(--wn-white)]' : 'text-lg font-black text-[var(--wn-white)]'}>
                              {stat.value}
                            </strong>
                            <small className="block text-xs text-[var(--wn-mint)]">{stat.label}</small>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Primary Hero Actions */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  {!isAuthenticated && canonicalId && (
                    <Link
                      to={localizedPath(requestHref, locale)}
                      onClick={() => {
                        mergeTrialJourney({
                          teacherPreference: canonicalId,
                          teacherName: name,
                          ...(teacherSlug ? { referralSlug: teacherSlug } : {}),
                          slot: '',
                          mode: '',
                        });
                        trackIntent('trial_cta', { targetId: `teacher_preference:${canonicalId}` });
                      }}
                      aria-describedby="teacher-request-note"
                      className="wn-tp-gold-cta min-h-[48px]"
                    >
                      <GraduationCap size={18} aria-hidden="true" />
                      <span>{requestLabel}</span>
                    </Link>
                  )}
                  {totalWorksCount > 0 && (
                    <a
                      href="#teacher-media-showcase"
                      onClick={() => setActiveSection('all')}
                      className="wn-tp-banner-ghost-btn min-h-[48px]"
                    >
                      <Play size={15} fill="currentColor" aria-hidden="true" />
                      <span>{copy.watchRecitationJump} ({totalWorksCount})</span>
                    </a>
                  )}
                  {teacherSlug && (
                    <button
                      type="button"
                      onClick={() => {
                        setShareClipTitle('');
                        setShareOpen(true);
                      }}
                      className="wn-tp-handle-chip min-h-[44px]"
                      title={locale === 'ar' ? 'انسخ أو شارك رابطك المختصر' : 'Copy or share short link'}
                    >
                      <Share2 size={14} aria-hidden="true" />
                      <span dir="ltr">/t/{teacherSlug}</span>
                    </button>
                  )}
                </div>
                {!isAuthenticated && canonicalId && (
                  <p id="teacher-request-note" className="text-xs leading-relaxed text-[var(--wn-mint)]/90">{requestNote}</p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Main Content Area + Sticky Sovereign Booking Sidebar */}
        <div className="page-container wn-tp-body-wrap">
          <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_370px] lg:items-start">
            <div className="space-y-6 min-w-0">
              {/* Sleek Underlined Editorial Tab Bar (No pill soup!) */}
              <div className="wn-tp-editorial-tabs" role="tablist" aria-label={copy.tabsAria}>
                {renderedTabs.map((pill, idx) => (
                  <button
                    key={pill.id}
                    ref={(el) => { tabRefs.current[idx] = el; }}
                    id={`tp-tab-${pill.id}`}
                    type="button"
                    role="tab"
                    tabIndex={activeSection === pill.id ? 0 : -1}
                    aria-selected={activeSection === pill.id}
                    aria-controls={`tp-panel-${pill.id}`}
                    onClick={() => setActiveSection(pill.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    className={`wn-tp-editorial-tab ${activeSection === pill.id ? 'is-active' : ''}`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div
                id={`tp-panel-${activeSection}`}
                role="tabpanel"
                aria-labelledby={`tp-tab-${activeSection}`}
                className="space-y-6"
              >
                {showMedia && (
                  <TeacherMediaShowcase
                    portfolioItems={portfolioItems}
                    legacyMediaItems={legacyMediaItems}
                    legacyAudioItems={legacyAudioItems}
                    hasMore={portfolioPage < portfolioTotalPages}
                    loadingMore={loadingMorePortfolio}
                    onLoadMore={handleLoadMorePortfolio}
                    onShareClip={(clip) => {
                      setShareClipTitle(clip?.title || '');
                      setShareOpen(true);
                    }}
                    onBookTrial={handleBookTrial}
                    isFemale={isFemale}
                    locale={locale}
                    copy={copy}
                  />
                )}

                {showAbout && (
                  <section className="wn-tp-card p-6 md:p-7 space-y-6">
                    <div>
                      <span className="wn-tp-section-kicker">
                        {locale === 'ar' ? 'المنهج والسيرة' : 'Biography & Approach'}
                      </span>
                      <h2 className="mt-1 text-xl font-black text-[var(--wn-heading)]">{copy.bioTitle}</h2>
                      {detailsLoading && !teacher.user?.bio ? (
                        <div className="mt-3 space-y-2"><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /></div>
                      ) : (
                        <p className="mt-2.5 text-sm leading-8 text-[var(--wn-text-secondary)]">
                          {teacher.user?.bio || copy.noBio}
                        </p>
                      )}
                    </div>

                    {careerProfile.teachingPhilosophy ? (
                      <blockquote className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 text-sm leading-7 font-semibold text-[var(--wn-heading)]">
                        <span className="mb-1 block text-xs font-extrabold text-[var(--wn-emerald)]">
                          {locale === 'ar' ? 'منهجيتي في التعليم' : 'Teaching Philosophy'}
                        </span>
                        “{careerProfile.teachingPhilosophy}”
                      </blockquote>
                    ) : null}

                    {careerIjazahVault.length > 0 ? (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[var(--wn-text-gold)]">
                            <Award size={18} aria-hidden="true" />
                            <h3 className="text-base font-extrabold text-[var(--wn-heading)]">
                              {locale === 'ar' ? 'خزانة الإجازات والأسانيد الموثّقة' : 'Verified Ijazah & Sanad Vault'}
                            </h3>
                          </div>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                            <CheckCircle2 size={12} aria-hidden="true" />
                            <span>{locale === 'ar' ? `${careerIjazahVault.length} إجازات معتمدة` : `${careerIjazahVault.length} Verified`}</span>
                          </span>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {careerIjazahVault.map((ij, idx) => {
                            const certImg = teacherPublicImage(ij.certificateUrl);
                            return (
                              <article key={`${ij.riwayah}-${idx}`} className="wn-tp-parchment-card">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="wn-tp-parchment-seal">
                                    <ShieldCheck size={14} aria-hidden="true" />
                                    <span>{ij.verifiedByAdmin ? (locale === 'ar' ? 'إجازة موثّقة من الإدارة' : 'Admin Verified') : (locale === 'ar' ? 'إجازة بالسند' : 'Sanad Ijazah')}</span>
                                  </span>
                                  {ij.year ? (
                                    <span className="rounded-full bg-[var(--wn-surface)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-text-secondary)]">
                                      {ij.year}
                                    </span>
                                  ) : null}
                                </div>
                                <h4 className="wn-tp-parchment-title">{ij.riwayah}</h4>
                                <p className="text-xs font-bold text-[var(--wn-heading)]">
                                  {locale === 'ar' ? `المُجيز: ${ij.sheikhName}` : `Certifying Sheikh: ${ij.sheikhName}`}
                                </p>
                                {ij.sanadSummary ? (
                                  <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)]">{ij.sanadSummary}</p>
                                ) : null}
                                {certImg ? (
                                  <button
                                    type="button"
                                    onClick={() => setCertLightbox({ url: certImg, title: `${ij.riwayah} — ${ij.sheikhName}` })}
                                    className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface)] px-3 py-1.5 text-xs font-extrabold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                                  >
                                    <Eye size={13} aria-hidden="true" />
                                    <span>{locale === 'ar' ? 'عرض صورة الإجازة الموثّقة' : 'View verified certificate'}</span>
                                  </button>
                                ) : null}
                              </article>
                            );
                          })}
                        </div>
                      </div>
                    ) : (teacher.quranInfo?.sheikhName || teacher.quranInfo?.sanad || teacher.quranInfo?.ijazaType) ? (
                      <div className="wn-tp-sanad-box">
                        <div className="flex items-center gap-2 text-[var(--wn-text-gold)]">
                          <Award size={18} aria-hidden="true" />
                          <h3 className="text-base font-extrabold text-[var(--wn-heading)]">
                            {locale === 'ar' ? 'الإجازات والسند المتصل' : 'Ijazah & Chain of Transmission'}
                          </h3>
                        </div>
                        <div className="mt-2.5 grid gap-1.5 text-sm text-[var(--wn-text-secondary)]">
                          {teacher.quranInfo?.ijazaType && (
                            <p><strong className="text-[var(--wn-heading)]">{locale === 'ar' ? 'الرواية / نوع الإجازة: ' : 'Riwayah / Type: '}</strong>{teacher.quranInfo.ijazaType}</p>
                          )}
                          {teacher.quranInfo?.sheikhName && (
                            <p><strong className="text-[var(--wn-heading)]">{locale === 'ar' ? 'المُجيز: ' : 'Certifying Sheikh: '}</strong>{teacher.quranInfo.sheikhName}</p>
                          )}
                          {teacher.quranInfo?.sanad && (
                            <p>{teacher.quranInfo.sanad}</p>
                          )}
                        </div>
                      </div>
                    ) : null}

                    {careerExperiences.length > 0 ? (
                      <div className="border-t border-[var(--wn-border)] pt-5 space-y-3">
                        <div className="flex items-center gap-2 text-[var(--wn-emerald)]">
                          <Briefcase size={17} aria-hidden="true" />
                          <h3 className="text-base font-extrabold text-[var(--wn-heading)]">
                            {locale === 'ar' ? 'المسار المهني والخبرات التدريسية' : 'Career Timeline & Teaching Experience'}
                          </h3>
                        </div>
                        <ol className="wn-tp-timeline">
                          {visibleExperiences.map((exp, idx) => (
                            <li key={`${exp.role}-${idx}`} className="wn-tp-timeline__item">
                              <span className="wn-tp-timeline__dot" aria-hidden="true" />
                              <div className="wn-tp-timeline__content">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <strong className="text-sm font-extrabold text-[var(--wn-heading)]">{exp.role}</strong>
                                  {exp.startYear ? (
                                    <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                                      {exp.startYear} – {exp.current ? (locale === 'ar' ? 'حتى الآن' : 'Present') : (exp.endYear || '…')}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="mt-0.5 text-xs font-bold text-[var(--wn-text-secondary)]">{exp.institution}</p>
                                {exp.highlights ? (
                                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--wn-text-tertiary)]">{exp.highlights}</p>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ol>
                        {careerExperiences.length > 3 ? (
                          <button
                            type="button"
                            onClick={() => setShowAllExperiences((prev) => !prev)}
                            className="text-xs font-extrabold text-[var(--wn-emerald)] underline underline-offset-4"
                          >
                            {showAllExperiences
                              ? (locale === 'ar' ? 'عرض أقل' : 'Show fewer')
                              : (locale === 'ar' ? `عرض المسار الكامل (${careerExperiences.length})` : `View full timeline (${careerExperiences.length})`)}
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {(teacher.academicInfo?.university || teacher.academicInfo?.faculty || teacher.academicInfo?.specialization || careerEducationAwards.length > 0) && (
                      <div className="border-t border-[var(--wn-border)] pt-5 space-y-3">
                        <h3 className="text-base font-extrabold text-[var(--wn-heading)]">{copy.academicTitle}</h3>
                        {(teacher.academicInfo?.university || teacher.academicInfo?.faculty || teacher.academicInfo?.specialization) ? (
                          <div className="grid gap-1.5 text-sm text-[var(--wn-text-secondary)]">
                            {teacher.academicInfo?.university && (
                              <p>{teacher.academicInfo.university}{teacher.academicInfo?.faculty ? ` — ${teacher.academicInfo.faculty}` : ''}</p>
                            )}
                            {teacher.academicInfo?.specialization && (
                              <p>{copy.specializationLabel} {teacher.academicInfo.specialization}</p>
                            )}
                            {teacher.academicInfo?.graduationYear && (
                              <p>{copy.graduationLabel} {teacher.academicInfo.graduationYear}</p>
                            )}
                          </div>
                        ) : null}
                        {careerEducationAwards.length > 0 ? (
                          <div className="grid gap-2.5 sm:grid-cols-2">
                            {careerEducationAwards.map((ed, idx) => (
                              <div key={`${ed.title}-${idx}`} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs space-y-1">
                                <span className="inline-block rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 font-bold text-[var(--wn-badge-emerald-text)]">
                                  {ed.kind === 'award'
                                    ? (locale === 'ar' ? 'جائزة وتكريم' : 'Award')
                                    : ed.kind === 'competition'
                                      ? (locale === 'ar' ? 'مسابقة قرآنية' : 'Competition')
                                      : ed.kind === 'course'
                                        ? (locale === 'ar' ? 'دورة وتأهيل' : 'Certification')
                                        : (locale === 'ar' ? 'مؤهل أكاديمي' : 'Degree')}
                                </span>
                                <strong className="block text-sm font-extrabold text-[var(--wn-heading)]">{ed.title}</strong>
                                {(ed.issuer || ed.year) ? (
                                  <p className="text-[var(--wn-text-secondary)]">{[ed.issuer, ed.year].filter(Boolean).join(' · ')}</p>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )}

                    {specializations.length > 0 && (
                      <div className="border-t border-[var(--wn-border)] pt-5">
                        <h3 className="text-base font-extrabold text-[var(--wn-heading)]">{copy.specializationsTitle}</h3>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {specializations.map((spec) => (
                            <span
                              key={spec}
                              className="rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3.5 py-1.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]"
                            >
                              {specName(spec, locale, t)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {languages.length > 0 && (
                      <div className="border-t border-[var(--wn-border)] pt-5">
                        <h3 className="text-base font-extrabold text-[var(--wn-heading)]">{copy.languagesTitle}</h3>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {languages.map((lang) => (
                            <span
                              key={lang}
                              className="rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3.5 py-1.5 text-xs font-bold text-[var(--wn-text-secondary)]"
                            >
                              {languageName(lang, locale, t)}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {showReviews && (
                  <section className="wn-tp-card p-6 md:p-7 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="wn-tp-section-kicker">
                          {locale === 'ar' ? 'شهادات موثّقة' : 'Verified Feedback'}
                        </span>
                        <h2 className="mt-1 text-xl font-black text-[var(--wn-heading)]">{copy.reviewsTitle}</h2>
                      </div>
                      {ratingCount > 0 && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                          <Star size={14} fill="currentColor" aria-hidden="true" />
                          {ratingAverage.toFixed(1)} ({ratingCount})
                        </span>
                      )}
                    </div>

                    {detailsLoading && !reviews.length ? (
                      <div className="space-y-3"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div>
                    ) : reviews.length ? (
                      <div className="divide-y divide-[var(--wn-border)]">
                        {reviews.map((review) => (
                          <article key={review._id} className="py-4 first:pt-1 last:pb-1">
                            <div className="flex items-center justify-between gap-3">
                              <strong className="text-sm font-bold text-[var(--wn-heading)]">
                                {review.student?.name || copy.studentFallback}
                              </strong>
                              <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                                <Star size={13} fill="currentColor" aria-hidden="true" /> {review.rating}
                              </span>
                            </div>
                            {review.comment && (
                              <p className="mt-2 text-sm leading-relaxed text-[var(--wn-text-secondary)]">{review.comment}</p>
                            )}
                            {review.createdAt && (
                              <p className="mt-2 text-xs text-[var(--wn-text-tertiary)]">
                                {new Date(review.createdAt).toLocaleDateString(intlLocale)}
                              </p>
                            )}
                          </article>
                        ))}
                      </div>
                    ) : (
                      <EmptyState icon={CheckCircle} title={copy.noReviews} />
                    )}
                  </section>
                )}
              </div>
            </div>

            <QuickBookingSidebar
              teacherId={canonicalId}
              availability={availability}
              availabilityLoading={detailsLoading}
              isLockedToThisTeacher={isLockedToThisTeacher}
              onBookTrial={handleBookTrial}
              onNegotiateSchedule={() => handleBookTrial({ negotiate: true })}
              copy={copy}
              locale={locale}
            />
          </div>
        </div>
      </main>

      <TeacherShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        teacherName={name}
        subtitle={shareSubtitle}
        slug={teacherSlug}
        teacherId={canonicalId}
        isFemale={isFemale}
        statsLine={shareStatsLine}
        clipTitle={shareClipTitle}
        locale={locale}
        isRTL={isRTL}
        onOpenPrintableCv={() => setCvModalOpen(true)}
      />

      <PrintableTeacherCvModal
        open={cvModalOpen}
        onClose={() => setCvModalOpen(false)}
        teacher={teacher}
        teacherName={name}
        slug={teacherSlug}
        teacherId={canonicalId}
        isFemale={isFemale}
        totalWorksCount={totalWorksCount}
        locale={locale}
        isRTL={isRTL}
        t={t}
      />

      {certLightbox ? (
        <div
          className="wn-tp-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={certLightbox.title}
          onClick={(e) => {
            if (e.target === e.currentTarget) setCertLightbox(null);
          }}
        >
          <div className="wn-tp-share-modal max-w-2xl">
            <div className="flex items-center justify-between gap-3">
              <strong className="text-sm font-black text-[var(--wn-heading)]">{certLightbox.title}</strong>
              <button
                type="button"
                onClick={() => setCertLightbox(null)}
                aria-label={locale === 'ar' ? 'إغلاق' : 'Close'}
                className="grid h-9 w-9 place-items-center rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)]"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <img
              src={certLightbox.url}
              alt={certLightbox.title}
              className="max-h-[72vh] w-full rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] object-contain"
            />
          </div>
        </div>
      ) : null}

      <GlobalFooter />
    </>
  );
}
