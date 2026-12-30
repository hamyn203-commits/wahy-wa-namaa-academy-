import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  UserCheck,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import LocalizedLink from '../../components/LocalizedLink';
import SEOHead from '../../components/SEOHead';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useI18n } from '../../i18n';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import { formatRegionalMoney, usdLocalEquivalentNote } from '../../lib/regionalPricing';
import { teacherPublicImage } from '../../lib/teacherMedia';
import { openWhatsAppCta } from '../../lib/whatsapp';
import api from '../../lib/api';
import '../../styles/public-experience.css';
import './free-trial.css';

const LEVEL_COPY = {
  beginner: { ar: 'مبتدئ — تأسيس وتدرّج', en: 'Beginner — Guided Foundation' },
  intermediate: { ar: 'متوسط — إتقان وتثبيت', en: 'Intermediate — Fluency & Retention' },
  advanced: { ar: 'متقدم — ضبط وتمكين', en: 'Advanced — Mastery & Precision' },
  ijazah: { ar: 'مؤهّل لمسار الإجازة بالسند', en: 'Ready for Certified Ijazah Track' },
};

const TRACK_COPY = {
  memorization: { ar: 'تحفيظ القرآن والمراجعة المتقنة', en: 'Quran Memorization & Revision' },
  tajweed_ijazah: { ar: 'التجويد وتصحيح التلاوة والإجازة', en: 'Tajweed, Recitation & Ijazah' },
  kids_foundation: { ar: 'تأسيس القراءة والقرآن للأطفال', en: 'Kids Quran & Reading Foundation' },
};

const RESUME_STORAGE_KEY = 'wn_trial_resume_v1';

function readStoredTokenFor(trialId) {
  try {
    const raw = window.localStorage?.getItem(RESUME_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    if (String(parsed?.trialId || '') === String(trialId || '') && parsed?.completionToken) {
      return String(parsed.completionToken);
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

function formatSlotDisplay(isoValue, fallbackDay, fallbackTime, intlLocale, tz) {
  if (isoValue) {
    const d = new Date(isoValue);
    if (!Number.isNaN(d.getTime())) {
      try {
        return d.toLocaleString(intlLocale, {
          timeZone: tz || 'Africa/Cairo',
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        return d.toLocaleString(intlLocale);
      }
    }
  }
  if (fallbackDay) {
    return fallbackTime ? `${fallbackDay} · ${fallbackTime}` : fallbackDay;
  }
  return '';
}

export default function TrialTrackPage() {
  const { id: trialId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isAuthenticated, activateSession } = useAuth();
  const { locale, dir, isRTL } = useI18n();
  const intlLocale = resolveIntlLocale(locale);

  const token = useMemo(() => {
    const fromQuery = String(searchParams.get('t') || '').trim();
    return fromQuery || readStoredTokenFor(trialId);
  }, [searchParams, trialId]);

  const [trial, setTrial] = useState(null);
  const [closingOffer, setClosingOffer] = useState(null);
  const [selectedOfferMode, setSelectedOfferMode] = useState('recommended');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [acceptingId, setAcceptingId] = useState('');
  const [escalating, setEscalating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // 1-step direct post-trial activation & checkout state
  const [directCheckoutOpen, setDirectCheckoutOpen] = useState(false);
  const [checkoutPassword, setCheckoutPassword] = useState('');
  const [checkoutEmail, setCheckoutEmail] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [checkoutNeedsLogin, setCheckoutNeedsLogin] = useState(false);

  const loadTrial = useCallback(async (silent = false) => {
    if (!trialId || !token) {
      setLoadError(
        isRTL
          ? 'رابط المتابعة غير مكتمل — تأكد من فتح الرابط الكامل المرسل لك.'
          : 'Tracking link is incomplete — please open the full link sent to you.'
      );
      setLoading(false);
      return;
    }
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await api.get(
        `/api/trials/${encodeURIComponent(trialId)}/track?t=${encodeURIComponent(token)}`
      );
      if (res?.trial) {
        setTrial(res.trial);
        setClosingOffer(res.closingOffer || null);
        setLoadError('');
      }
    } catch (err) {
      if (!silent) {
        setLoadError(err?.message || (isRTL ? 'تعذّر تحميل بيانات متابعة الحجز.' : 'Could not load booking tracker.'));
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [trialId, token, isRTL]);

  useEffect(() => {
    void loadTrial(false);
  }, [loadTrial]);

  // Live auto-refresh every 12s while page is visible and booking is still pending
  useEffect(() => {
    if (!trialId || !token || trial?.status === 'scheduled' || trial?.status === 'completed' || trial?.status === 'cancelled') {
      return undefined;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadTrial(true);
      }
    }, 12000);
    return () => window.clearInterval(timer);
  }, [trialId, token, trial?.status, loadTrial]);

  const messages = Array.isArray(trial?.negotiationMessages) ? trial.negotiationMessages : [];
  const pendingProposal = [...messages].reverse().find(
    (m) => m.actionKind === 'slot_proposal' && m.proposalStatus === 'pending' && (m.sender === 'teacher' || m.sender === 'admin')
  ) || null;

  const shareableUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/${locale}/trial-track/${encodeURIComponent(trialId || '')}?t=${encodeURIComponent(token || '')}`
    : '';

  const handleAcceptProposal = async (proposalMsg) => {
    if (!proposalMsg || acceptingId) return;
    setActionError('');
    setActionSuccess('');
    setAcceptingId(String(proposalMsg._id || 'latest'));
    try {
      const res = await api.post(`/api/trials/${encodeURIComponent(trialId)}/negotiate/confirm-slot`, {
        completionToken: token,
        messageId: proposalMsg._id,
      });
      if (res?.trial) setTrial(res.trial);
      setActionSuccess(
        isRTL
          ? 'تم قبول الموعد وتثبيت حصتك التجريبية بنجاح! سيصلك التذكير ورابط الدخول قبل الموعد.'
          : 'Slot accepted and your free trial session is confirmed!'
      );
    } catch (err) {
      setActionError(err?.message || (isRTL ? 'تعذّر تثبيت الموعد الآن.' : 'Could not confirm this slot.'));
    } finally {
      setAcceptingId('');
    }
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    const clean = replyText.trim();
    if (!clean || sendingReply) return;
    setActionError('');
    setActionSuccess('');
    setSendingReply(true);
    try {
      const res = await api.post(`/api/trials/${encodeURIComponent(trialId)}/negotiate`, {
        completionToken: token,
        text: clean,
      });
      if (res?.trial) setTrial(res.trial);
      setReplyText('');
      setActionSuccess(isRTL ? 'تم إرسال رسالتك للمعلّم بنجاح.' : 'Your message has been sent to the tutor.');
    } catch (err) {
      setActionError(err?.message || (isRTL ? 'تعذّر إرسال الرسالة الآن.' : 'Could not send reply.'));
    } finally {
      setSendingReply(false);
    }
  };

  const handleRequestAlternateTutor = async () => {
    if (escalating) return;
    setActionError('');
    setActionSuccess('');
    setEscalating(true);
    try {
      const res = await api.post(`/api/trials/${encodeURIComponent(trialId)}/negotiate/escalate`, {
        completionToken: token,
        reason: isRTL
          ? 'طلب ولي الأمر ترشيح معلّم آخر متاح في نفس الموعد المقترح.'
          : 'Visitor requested an alternate tutor available at their preferred time.',
      });
      if (res?.trial) setTrial(res.trial);
      setActionSuccess(
        isRTL
          ? 'تم تحويل طلبك عاجلاً لفريق التنسيق لترشيح معلّم متقن متاح في موعدك.'
          : 'Your request was escalated to our coordinator to match an available tutor.'
      );
    } catch (err) {
      setActionError(err?.message || (isRTL ? 'تعذّر تحويل الطلب الآن.' : 'Could not request another tutor.'));
    } finally {
      setEscalating(false);
    }
  };

  const copyTrackingLink = () => {
    if (!shareableUrl) return;
    navigator.clipboard?.writeText(shareableUrl);
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2600);
  };

  const canCheckoutDirectlySignedIn = Boolean(
    isAuthenticated && ['student', 'guardian'].includes(user?.role)
  );

  const handleDirectCheckoutSubmit = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    if (!trialId || !token || !activeOfferPlan || checkoutBusy) return;

    if (!canCheckoutDirectlySignedIn && checkoutPassword.length < 8) {
      setCheckoutError(
        isRTL
          ? 'اختر كلمة مرور من 8 أحرف على الأقل لحماية حسابك على الموقع وتطبيق الطالب.'
          : 'Choose a password of at least 8 characters to secure your academy account.'
      );
      return;
    }

    setCheckoutBusy(true);
    setCheckoutError('');
    setCheckoutNeedsLogin(false);
    try {
      const payload = {
        completionToken: token,
        planKey: activeOfferPlan.planKey,
        sessionCount: activeOfferPlan.sessionCount || 8,
        ...(!canCheckoutDirectlySignedIn
          ? {
              password: checkoutPassword,
              ...(checkoutEmail.trim() ? { email: checkoutEmail.trim() } : {}),
            }
          : {}),
      };
      const res = await api.post(
        `/api/trials/${encodeURIComponent(trialId)}/direct-checkout`,
        payload,
        { auth: canCheckoutDirectlySignedIn }
      );
      if (res?.accessToken && res?.user) {
        activateSession(res);
      }
      if (res?.checkoutPath) {
        navigate(localizedPath(res.checkoutPath, locale));
        return;
      }
      navigate(localizedPath(subscribePlansHref, locale));
    } catch (err) {
      const code = err?.data?.code || err?.code || '';
      if (code === 'EXISTING_ACCOUNT_LOGIN_REQUIRED') {
        setCheckoutNeedsLogin(true);
      }
      setCheckoutError(
        err?.message
          || (isRTL ? 'تعذّر تجهيز الاشتراك المباشر الآن.' : 'Could not prepare direct checkout right now.')
      );
    } finally {
      setCheckoutBusy(false);
    }
  };

  const tz = trial?.preferredTimezone || 'Africa/Cairo';
  const assignedTeacher = trial?.assignedTeacher || null;
  const isFemaleTutor = assignedTeacher?.gender === 'female';
  const tutorAvatar = isFemaleTutor ? '' : teacherPublicImage(assignedTeacher?.avatar || '');
  const isCompletedWithReport = Boolean(trial && (trial.status === 'completed' || trial.assessment?.evaluatedAt));
  const activeOfferPlan = selectedOfferMode === 'alternative' && closingOffer?.alternativePlan
    ? closingOffer.alternativePlan
    : closingOffer?.recommendedPlan || null;
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;

  const subscribePlansHref = (() => {
    if (!activeOfferPlan || !closingOffer) return '/plans';
    const qs = new URLSearchParams();
    qs.set('plan', activeOfferPlan.planKey);
    qs.set('sessions', String(activeOfferPlan.sessionCount || 8));
    qs.set('section', closingOffer.section === 'ladies' ? 'ladies' : 'men_children');
    if (closingOffer.programParam) qs.set('program', closingOffer.programParam);
    qs.set('fromTrial', '1');
    if (trial?.referenceNumber) qs.set('trialRef', trial.referenceNumber);
    if (assignedTeacher?.name) qs.set('teacherName', assignedTeacher.name);
    return `/plans?${qs.toString()}`;
  })();

  const statusHeadline = (() => {
    if (!trial) return '';
    if (isCompletedWithReport) {
      return isRTL ? 'تقرير تقييم حصتك التجريبية وخطة الانطلاق المقترحة' : 'Your Trial Assessment Report & Recommended Plan';
    }
    if (trial.status === 'scheduled') {
      return isRTL ? 'تم تثبيت موعد حصتك التجريبية بنجاح' : 'Your free trial session is confirmed';
    }
    if (pendingProposal) {
      return isRTL ? 'اقترح المعلّم موعدًا مناسبًا — بانتظار موافقتك' : 'Your tutor proposed a time — awaiting your confirmation';
    }
    if (trial.negotiationEscalatedAt || (trial.scheduleMode === 'academy_match' && !assignedTeacher)) {
      return isRTL ? 'جارٍ ترشيح معلّم متقن متاح في موعدك' : 'Matching an available certified tutor for your time';
    }
    return isRTL ? 'بانتظار ردّ المعلّم على موعدك المقترح' : 'Awaiting your tutor’s reply on your proposed time';
  })();

  return (
    <>
      <SEOHead
        page={{
          title: isRTL ? 'متابعة وتنسيق الحصة التجريبية | أكاديمية وَحْيٌ وَنَمَاء' : 'Track & Coordinate Trial Lesson | Wahy Wa Namaa',
          description: isRTL ? 'صفحة آمنة لمتابعة رد المعلّم وتثبيت موعد حصتك التجريبية.' : 'Private page to track tutor replies and confirm your trial lesson.',
          url: `/trial-track/${trialId || ''}`,
          noindex: true,
        }}
      />
      <GlobalHeader />

      <main id="main-content" tabIndex={-1} className="wn-ft-page" dir={dir}>
        <section className="wn-ft-hero">
          <div className="page-container">
            <span className="wn-ft-kicker">
              <Sparkles size={14} aria-hidden="true" />
              <span>{isRTL ? 'متابعة وتنسيق الحجز المباشر' : 'Live trial scheduling tracker'}</span>
            </span>
            <h1>{statusHeadline || (isRTL ? 'متابعة طلب الحصة التجريبية' : 'Track your free trial')}</h1>
            <p>
              {isRTL
                ? 'تابِع ردّ المعلّم مباشرةً، واقبل الموعد المقترح بضغطة واحدة — بدون كلمة مرور وبإشراف كامل من الأكاديمية.'
                : 'Read tutor replies live and confirm your slot in one tap — no password needed, under academy oversight.'}
            </p>
          </div>
        </section>

        <div className="page-container py-6">
          {loading ? (
            <div className="wn-ft-success">
              <Loader2 size={28} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
              <p className="m-0 text-sm text-[var(--wn-text-secondary)]">
                {isRTL ? 'جارٍ تحميل حالة الطلب والمحادثة...' : 'Loading booking status & thread...'}
              </p>
            </div>
          ) : loadError || !trial ? (
            <div className="wn-ft-success">
              <AlertTriangle size={30} className="text-[var(--wn-status-warn-text)]" aria-hidden="true" />
              <h2>{isRTL ? 'تعذّر فتح رابط المتابعة' : 'Unable to open tracking link'}</h2>
              <p className="m-0 text-sm text-[var(--wn-text-secondary)]">{loadError}</p>
              <div className="wn-ft-success__actions">
                <LocalizedLink to="/free-trial" locale={locale} className="wn-btn wn-btn--primary min-h-[44px]">
                  {isRTL ? 'حجز حصة تجريبية جديدة' : 'Book a free trial'}
                </LocalizedLink>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {/* Post-Trial Sovereign Assessment Report & 1-Click Subscribe Closing Card */}
              {isCompletedWithReport ? (
                <section className="rounded-2xl border-2 border-[var(--wn-gold)] bg-[var(--wn-surface)] p-5 sm:p-6 space-y-5 shadow-md">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{isRTL ? 'تقرير تقييم معتمد بعد الحصة التجريبية' : 'Official Post-Trial Assessment Report'}</span>
                    </span>
                    {trial.assessment?.evaluatedAt ? (
                      <span className="text-xs font-semibold text-[var(--wn-text-secondary)]">
                        {new Date(trial.assessment.evaluatedAt).toLocaleDateString(intlLocale, {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        })}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)] p-3.5 space-y-1">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                        <Award size={14} aria-hidden="true" />
                        <span>{isRTL ? 'المستوى المحدّد' : 'Assessed Level'}</span>
                      </span>
                      <strong className="block text-sm font-black text-[var(--wn-heading)]">
                        {(LEVEL_COPY[trial.assessment?.level] || LEVEL_COPY.beginner)[isRTL ? 'ar' : 'en']}
                      </strong>
                    </div>

                    <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3.5 space-y-1">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                        <BookOpenCheck size={14} aria-hidden="true" />
                        <span>{isRTL ? 'المسار القرآني الأنسب' : 'Recommended Track'}</span>
                      </span>
                      <strong className="block text-sm font-black text-[var(--wn-heading)]">
                        {(TRACK_COPY[trial.assessment?.recommendedTrack || trial.preferredTrack] || TRACK_COPY.memorization)[isRTL ? 'ar' : 'en']}
                      </strong>
                    </div>
                  </div>

                  {trial.assessment?.nextMilestone ? (
                    <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-1">
                      <span className="flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-emerald)]">
                        <Target size={14} aria-hidden="true" />
                        <span>{isRTL ? 'هدف الشهر الأول المقترح' : 'First 30-Day Goal'}</span>
                      </span>
                      <p className="m-0 text-sm font-bold text-[var(--wn-heading)] leading-relaxed">
                        {trial.assessment.nextMilestone}
                      </p>
                    </div>
                  ) : null}

                  {trial.assessment?.strengths ? (
                    <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-1">
                      <span className="text-xs font-extrabold text-[var(--wn-emerald)]">
                        {isRTL ? 'نقاط القوة والتميّز' : 'Observed Strengths'}
                      </span>
                      <p className="m-0 text-sm text-[var(--wn-text-secondary)] leading-relaxed">
                        {trial.assessment.strengths}
                      </p>
                    </div>
                  ) : null}

                  {trial.assessment?.notes ? (
                    <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-1">
                      <span className="text-xs font-extrabold text-[var(--wn-heading)]">
                        {isRTL ? 'ملاحظة المعلّم لولي الأمر والطالب' : 'Tutor Evaluation Notes'}
                      </span>
                      <p className="m-0 text-sm text-[var(--wn-text-secondary)] leading-7">
                        {trial.assessment.notes}
                      </p>
                    </div>
                  ) : null}

                  {closingOffer && activeOfferPlan ? (
                    <div className="rounded-2xl border border-[var(--wn-border-gold)] bg-[var(--wn-emerald-deep)] p-5 text-[var(--wn-mark-ivory)] space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-mark-gold)] px-3 py-0.5 text-xs font-black text-[var(--wn-mark-obsidian)]">
                            <Sparkles size={12} aria-hidden="true" />
                            <span>{isRTL ? 'الباقة المقترحة لاستكمال الرحلة' : 'Recommended Next Step'}</span>
                          </span>
                          <h2 className="mt-2 mb-0 text-lg font-black text-[var(--wn-mark-ivory)]">
                            {activeOfferPlan.name?.[isRTL ? 'ar' : 'en'] || activeOfferPlan.planKey}
                          </h2>
                        </div>
                        {closingOffer.alternativePlan ? (
                          <div className="flex items-center gap-1.5 rounded-full border border-[var(--wn-mark-gold)] p-1 text-xs">
                            <button
                              type="button"
                              onClick={() => setSelectedOfferMode('recommended')}
                              className={`rounded-full px-3 py-1 font-bold transition ${
                                selectedOfferMode === 'recommended'
                                  ? 'bg-[var(--wn-mark-gold)] text-[var(--wn-mark-obsidian)]'
                                  : 'text-[var(--wn-mark-ivory)]'
                              }`}
                            >
                              {isRTL ? 'الترشيح الأساسي' : 'Recommended'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedOfferMode('alternative')}
                              className={`rounded-full px-3 py-1 font-bold transition ${
                                selectedOfferMode === 'alternative'
                                  ? 'bg-[var(--wn-mark-gold)] text-[var(--wn-mark-obsidian)]'
                                  : 'text-[var(--wn-mark-ivory)]'
                              }`}
                            >
                              {isRTL ? 'خيار اقتصادي' : 'Value Option'}
                            </button>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-baseline justify-between gap-3 border-y border-[var(--wn-mark-ivory)]/15 py-3">
                        <div>
                          <strong className="text-2xl font-black text-[var(--wn-mark-gold-light)]">
                            {formatRegionalMoney(activeOfferPlan.totalAmountMinor, activeOfferPlan.currency, locale)}
                          </strong>
                          <span className="ms-2 text-xs font-bold text-[var(--wn-mint)]">
                            / {activeOfferPlan.sessionCount} {isRTL ? 'حصص شهرياً' : 'sessions / mo'}
                          </span>
                          <p className="m-0 mt-1 text-xs text-[var(--wn-mint)]">
                            {formatRegionalMoney(activeOfferPlan.pricePerSessionMinor, activeOfferPlan.currency, locale)}{' '}
                            {isRTL ? 'للحصة الواحدة' : 'per session'} · {activeOfferPlan.durationLabel?.[isRTL ? 'ar' : 'en'] || ''}
                          </p>
                        </div>
                        {closingOffer.localCurrencyHint ? (
                          <span className="text-xs font-semibold text-[var(--wn-mark-gold-light)]">
                            {usdLocalEquivalentNote(activeOfferPlan.totalAmountMinor, closingOffer.localCurrencyHint, locale)}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap gap-2.5">
                        {canCheckoutDirectlySignedIn ? (
                          <button
                            type="button"
                            disabled={checkoutBusy}
                            onClick={() => void handleDirectCheckoutSubmit()}
                            className="wn-btn wn-btn--gold min-h-[48px] flex-1"
                          >
                            {checkoutBusy ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <CreditCard size={17} aria-hidden="true" />}
                            <span>
                              {assignedTeacher?.name
                                ? (isRTL ? `أكمل الدفع والاشتراك الآن مع ${assignedTeacher.name}` : `Proceed to payment with ${assignedTeacher.name}`)
                                : (isRTL ? 'أكمل الدفع والاشتراك الآن' : 'Proceed directly to payment')}
                            </span>
                            <ArrowIcon size={16} aria-hidden="true" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setDirectCheckoutOpen((prev) => !prev);
                              setCheckoutError('');
                              setCheckoutNeedsLogin(false);
                            }}
                            className="wn-btn wn-btn--gold min-h-[48px] flex-1"
                          >
                            <CreditCard size={17} aria-hidden="true" />
                            <span>
                              {assignedTeacher?.name
                                ? (isRTL ? `فعّل اشتراكك مباشرةً مع ${assignedTeacher.name}` : `Activate & pay directly with ${assignedTeacher.name}`)
                                : (isRTL ? 'فعّل اشتراكك وأكمل الدفع مباشرةً' : 'Activate & pay directly now')}
                            </span>
                            <ArrowIcon size={16} aria-hidden="true" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openWhatsAppCta({
                            surface: 'post_trial_closing_wa',
                            target: `${trial.referenceNumber || trialId}:${activeOfferPlan.planKey}`,
                            message: isRTL
                              ? `السلام عليكم، اطّلعت على تقرير تقييم الحصة التجريبية للطالب/ة «${trial.studentName}» (مرجع: ${trial.referenceNumber || ''}) وأرغب في تفعيل باقة «${activeOfferPlan.name?.ar || activeOfferPlan.planKey}» (${activeOfferPlan.sessionCount} حصص)${assignedTeacher?.name ? ` مع ${assignedTeacher.name}` : ''}.\nرابط التقرير: ${shareableUrl}`
                              : `Assalamu alaikum, I reviewed the trial assessment report for ${trial.studentName} (Ref: ${trial.referenceNumber || ''}) and would like to subscribe to ${activeOfferPlan.name?.en || activeOfferPlan.planKey} (${activeOfferPlan.sessionCount} sessions).\nReport: ${shareableUrl}`,
                          })}
                          className="wn-btn wn-btn--secondary min-h-[48px]"
                        >
                          <MessageCircle size={16} aria-hidden="true" />
                          <span>{isRTL ? 'تأكيد سريع عبر واتساب' : 'Confirm via WhatsApp'}</span>
                        </button>
                      </div>

                      {!canCheckoutDirectlySignedIn && directCheckoutOpen ? (
                        <form
                          onSubmit={handleDirectCheckoutSubmit}
                          className="rounded-xl border border-[var(--wn-mark-gold)]/40 bg-[var(--wn-mark-obsidian)]/40 p-4 space-y-3"
                        >
                          <div className="flex items-start gap-2 text-xs text-[var(--wn-mint)]">
                            <Lock size={15} className="mt-0.5 shrink-0 text-[var(--wn-mark-gold-light)]" aria-hidden="true" />
                            <span>
                              {isRTL
                                ? `بياناتك (${trial.studentName}) جاهزة — اختر كلمة مرور واحدة فقط لحفظ حسابك على الموقع وتطبيق الطالب والانتقال مباشرةً لصفحة الدفع وتثبيت المعلّم.`
                                : `Your details (${trial.studentName}) are ready — choose a password to secure your academy & mobile account and go straight to checkout.`}
                            </span>
                          </div>

                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <label className="block space-y-1 text-xs">
                              <span className="font-bold text-[var(--wn-mark-ivory)]">
                                {isRTL ? 'كلمة المرور (8 أحرف على الأقل) *' : 'Account Password (8+ chars) *'}
                              </span>
                              <input
                                type="password"
                                required
                                minLength={8}
                                maxLength={128}
                                autoComplete="new-password"
                                value={checkoutPassword}
                                onChange={(ev) => setCheckoutPassword(ev.target.value)}
                                placeholder={isRTL ? 'أدخل كلمة مرور سهلة التذكّر' : 'Choose a memorable password'}
                                className="w-full min-h-[44px] rounded-lg border border-[var(--wn-mark-ivory)]/25 bg-[var(--wn-surface)] px-3 text-sm text-[var(--wn-heading)]"
                              />
                            </label>
                            <label className="block space-y-1 text-xs">
                              <span className="font-bold text-[var(--wn-mark-ivory)]">
                                {isRTL ? 'البريد الإلكتروني (اختياري للإيصال)' : 'Email (optional, for receipt)'}
                              </span>
                              <input
                                type="email"
                                autoComplete="email"
                                value={checkoutEmail}
                                onChange={(ev) => setCheckoutEmail(ev.target.value)}
                                placeholder="name@example.com"
                                className="w-full min-h-[44px] rounded-lg border border-[var(--wn-mark-ivory)]/25 bg-[var(--wn-surface)] px-3 text-sm text-[var(--wn-heading)]"
                              />
                            </label>
                          </div>

                          {checkoutError ? (
                            <div className="rounded-lg border border-[var(--wn-mark-gold)]/50 bg-[var(--wn-mark-obsidian)]/65 p-2.5 text-xs text-[var(--wn-mark-ivory)] space-y-2">
                              <p className="m-0">{checkoutError}</p>
                              {checkoutNeedsLogin ? (
                                <LocalizedLink
                                  to={`/login?redirect=${encodeURIComponent(localizedPath(`/trial-track/${trialId}?t=${encodeURIComponent(token)}`, locale))}`}
                                  locale={locale}
                                  className="inline-flex items-center gap-1.5 font-extrabold text-[var(--wn-mark-gold-light)] underline"
                                >
                                  <span>{isRTL ? 'تسجيل الدخول والعودة لإتمام الاشتراك' : 'Sign in & return to checkout'}</span>
                                  <ArrowIcon size={13} aria-hidden="true" />
                                </LocalizedLink>
                              ) : null}
                            </div>
                          ) : null}

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="submit"
                              disabled={checkoutBusy}
                              className="wn-btn wn-btn--gold min-h-[44px] flex-1"
                            >
                              {checkoutBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={16} aria-hidden="true" />}
                              <span>
                                {checkoutBusy
                                  ? (isRTL ? 'جارٍ تفعيل الحساب وتجهيز الدفع...' : 'Activating & preparing checkout...')
                                  : (isRTL ? 'تفعيل الحساب والانتقال للدفع الآن' : 'Activate Account & Go to Payment')}
                              </span>
                            </button>
                            <LocalizedLink
                              to={subscribePlansHref}
                              locale={locale}
                              className="text-xs font-bold text-[var(--wn-mint)] underline"
                            >
                              {isRTL ? 'مقارنة كل الباقات' : 'Compare all plans'}
                            </LocalizedLink>
                          </div>
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                          {checkoutError ? (
                            <span className="text-[var(--wn-mark-gold-light)] font-semibold">{checkoutError}</span>
                          ) : (
                            <span className="text-[var(--wn-mint)]">
                              {isRTL ? 'المعلّم والباقة والأسعار الإقليمية تُحفظ تلقائياً في خطوة الدفع.' : 'Your tutor, plan & regional pricing carry over automatically.'}
                            </span>
                          )}
                          <LocalizedLink
                            to={subscribePlansHref}
                            locale={locale}
                            className="font-bold text-[var(--wn-mark-gold-light)] underline"
                          >
                            {isRTL ? 'عرض كل الباقات' : 'Compare all plans'}
                          </LocalizedLink>
                        </div>
                      )}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* Live Status & Confirmed / Pending Proposal Banner */}
              {!isCompletedWithReport && trial.status === 'scheduled' && trial.scheduledSession?.scheduledAt ? (
                <section className="rounded-2xl border border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] p-5 space-y-2">
                  <div className="flex items-center gap-2 text-[var(--wn-status-success-text)] font-extrabold text-base">
                    <CheckCircle2 size={22} aria-hidden="true" />
                    <span>{isRTL ? 'موعد حصتك المثبّت' : 'Your confirmed trial slot'}</span>
                  </div>
                  <p className="m-0 text-lg font-extrabold text-[var(--wn-heading)]">
                    {formatSlotDisplay(trial.scheduledSession.scheduledAt, '', '', intlLocale, trial.scheduledSession.timezone || tz)}
                  </p>
                  <p className="m-0 text-xs text-[var(--wn-text-secondary)]">
                    {isRTL
                      ? `بتوقيت ${trial.scheduledSession.timezone || tz} · المدة ${trial.scheduledSession.duration || 30} دقيقة · رقم المرجع: ${trial.referenceNumber || ''}`
                      : `Timezone: ${trial.scheduledSession.timezone || tz} · Duration: ${trial.scheduledSession.duration || 30} min · Ref: ${trial.referenceNumber || ''}`}
                  </p>
                </section>
              ) : pendingProposal ? (
                <section className="rounded-2xl border-2 border-[var(--wn-gold)] bg-[var(--wn-surface)] p-5 space-y-3 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                      <CalendarDays size={14} aria-hidden="true" />
                      <span>{isRTL ? 'موعد بديل مقترح من المعلّم' : 'Alternate slot proposed by tutor'}</span>
                    </span>
                    <span className="text-xs text-[var(--wn-text-secondary)]">{tz}</span>
                  </div>
                  <h2 className="m-0 text-lg font-extrabold text-[var(--wn-heading)]">
                    {formatSlotDisplay(
                      pendingProposal.proposedSlotIso,
                      pendingProposal.proposedDay,
                      pendingProposal.proposedTime,
                      intlLocale,
                      tz
                    )}
                  </h2>
                  {pendingProposal.text && (
                    <p className="m-0 text-sm text-[var(--wn-text-secondary)] leading-7">{pendingProposal.text}</p>
                  )}
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(acceptingId)}
                      onClick={() => handleAcceptProposal(pendingProposal)}
                      className="wn-btn wn-btn--primary min-h-[46px] flex-1"
                    >
                      {acceptingId ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />}
                      <span>{isRTL ? 'قبول هذا الموعد وتثبيت الحصة الآن' : 'Accept this slot & confirm lesson'}</span>
                    </button>
                  </div>
                </section>
              ) : trial.sla?.overdue ? (
                <section className="rounded-2xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-[var(--wn-status-warn-text)]">
                    <Clock size={17} aria-hidden="true" />
                    <span>
                      {isRTL
                        ? 'مرّ أكثر من ساعتين بانتظار ردّ المعلّم — نعتذر عن التأخير!'
                        : 'Over 2 hours waiting on the tutor — we value your time!'}
                    </span>
                  </div>
                  <p className="m-0 text-xs text-[var(--wn-text-secondary)] leading-6">
                    {isRTL
                      ? 'يمكنك الضغط أدناه لتحويل طلبك فورًا لمنسّق الأكاديمية لترشيح معلّم متقن آخر متاح في نفس الموعد الذي اخترته.'
                      : 'Tap below to immediately escalate to our coordinator to match another certified tutor available at your requested time.'}
                  </p>
                  <button
                    type="button"
                    disabled={escalating}
                    onClick={handleRequestAlternateTutor}
                    className="wn-btn wn-btn--primary min-h-[44px] text-xs"
                  >
                    {escalating ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <UserCheck size={15} aria-hidden="true" />}
                    <span>{isRTL ? 'ترشيح معلّم آخر متاح في نفس موعدي' : 'Match another tutor for my time'}</span>
                  </button>
                </section>
              ) : null}

              {actionError ? <p role="alert" className="wn-ft-error">{actionError}</p> : null}
              {actionSuccess ? (
                <p role="status" className="rounded-xl border border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)] px-4 py-3 text-sm font-bold text-[var(--wn-status-success-text)] m-0">
                  {actionSuccess}
                </p>
              ) : null}

              {/* Summary & Assigned Tutor Card */}
              <section className="wn-ft-portfolio__card">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="m-0">
                    <ShieldCheck size={17} aria-hidden="true" />
                    <span>{isRTL ? 'تفاصيل الحجز' : 'Booking details'}</span>
                  </h3>
                  <button
                    type="button"
                    className="wn-ft-chip"
                    onClick={() => loadTrial(true)}
                    disabled={refreshing}
                  >
                    <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
                    <span>{isRTL ? 'تحديث الآن' : 'Refresh'}</span>
                  </button>
                </div>

                <div className="wn-ft-portfolio__facts">
                  <div>
                    <span>{isRTL ? 'رقم الحجز' : 'Reference'}</span>
                    <strong dir="ltr">{trial.referenceNumber || trial._id}</strong>
                  </div>
                  <div>
                    <span>{isRTL ? 'المتعلّم' : 'Learner'}</span>
                    <strong>{trial.studentName}</strong>
                  </div>
                  <div>
                    <span>{isRTL ? 'الموعد المطلوب' : 'Requested time'}</span>
                    <strong>
                      {formatSlotDisplay(trial.requestedSlotIso, trial.preferredDay, trial.preferredTimeExact || trial.preferredTimeSlot, intlLocale, tz)
                        || (isRTL ? 'مرن حسب التوافر' : 'Flexible')}
                    </strong>
                  </div>
                </div>

                {assignedTeacher && (
                  <div className="mt-2 pt-3 border-t border-[var(--wn-border)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <TeacherAvatar src={tutorAvatar} name={assignedTeacher.name} alt="" size="md" />
                      <div className="min-w-0">
                        <strong className="block text-sm font-extrabold text-[var(--wn-heading)]">{assignedTeacher.name}</strong>
                        <span className="text-xs text-[var(--wn-text-secondary)]">
                          {assignedTeacher.ijazaType ? (
                            <><Award size={12} className="inline me-1" aria-hidden="true" />{assignedTeacher.ijazaType}</>
                          ) : (isRTL ? 'معلّم معتمد بالأكاديمية' : 'Verified academy tutor')}
                        </span>
                      </div>
                    </div>
                    {trial.status === 'pending' && !trial.sla?.overdue && (
                      <button
                        type="button"
                        disabled={escalating}
                        onClick={handleRequestAlternateTutor}
                        className="wn-ft-link-btn text-xs"
                      >
                        {isRTL ? 'تغيير المعلّم — رشّحوا لي معلّماً آخر' : 'Switch tutor — match another'}
                      </button>
                    )}
                  </div>
                )}
              </section>

              {/* Live Safe Negotiation Thread */}
              <section className="wn-ft-portfolio__card">
                <h3 className="m-0">
                  <MessageSquare size={17} aria-hidden="true" />
                  <span>{isRTL ? 'محادثة تنسيق الموعد (آمنة وتحت إشراف الأكاديمية)' : 'Monitored scheduling thread'}</span>
                </h3>

                {messages.length === 0 ? (
                  <p className="m-0 text-sm text-[var(--wn-text-secondary)]">
                    {isRTL ? 'لا توجد رسائل بعد. يمكنك كتابة رسالة للمعلّم لتوضيح الأوقات المناسبة لك.' : 'No messages yet. Write a note below with your preferred times.'}
                  </p>
                ) : (
                  <div className="wn-ft-negotiate-thread">
                    {messages.map((msg, idx) => {
                      const isVisitor = msg.sender === 'visitor';
                      const isProposal = msg.actionKind === 'slot_proposal';
                      const isAccepted = msg.actionKind === 'slot_accepted';
                      return (
                        <div
                          key={msg._id || idx}
                          className={`rounded-xl border px-3.5 py-2.5 text-sm space-y-1 ${
                            isAccepted
                              ? 'border-[var(--wn-status-success-border)] bg-[var(--wn-status-success-bg)]'
                              : isProposal
                                ? 'border-[var(--wn-gold)] bg-[var(--wn-surface)]'
                                : isVisitor
                                  ? 'border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)]'
                                  : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <strong className="text-[var(--wn-heading)]">
                              {msg.senderName || (isVisitor ? (isRTL ? 'أنت' : 'You') : (isRTL ? 'المعلّم' : 'Tutor'))}
                            </strong>
                            {msg.createdAt && (
                              <span className="text-[var(--wn-text-secondary)]">
                                {new Date(msg.createdAt).toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            )}
                          </div>
                          <p className="m-0 leading-6 text-[var(--wn-text-primary)]">{msg.text}</p>
                          {(msg.proposedSlotIso || msg.proposedDay) && (
                            <p className="m-0 text-xs font-bold text-[var(--wn-emerald-dark)]">
                              <CalendarDays size={12} className="inline me-1" aria-hidden="true" />
                              {formatSlotDisplay(msg.proposedSlotIso, msg.proposedDay, msg.proposedTime, intlLocale, tz)}
                            </p>
                          )}
                          {isProposal && msg.proposalStatus === 'pending' && trial.status === 'pending' && (
                            <div className="pt-1.5">
                              <button
                                type="button"
                                disabled={Boolean(acceptingId)}
                                onClick={() => handleAcceptProposal(msg)}
                                className="wn-btn wn-btn--primary min-h-[40px] text-xs"
                              >
                                {acceptingId === String(msg._id)
                                  ? <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                                  : <CheckCircle2 size={14} aria-hidden="true" />}
                                <span>{isRTL ? 'قبول هذا الموعد وتثبيت الحصة' : 'Accept & confirm slot'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {trial.status === 'pending' && (
                  <form onSubmit={handleSendReply} className="flex flex-wrap gap-2 pt-2">
                    <input
                      type="text"
                      maxLength={500}
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder={isRTL ? 'اكتب ردّك أو اقترح وقتًا آخر (بدون أرقام هواتف)...' : 'Write a reply or suggest another time (no phone numbers)...'}
                      className="wn-ft-input flex-1 min-w-[200px]"
                    />
                    <button type="submit" disabled={sendingReply || !replyText.trim()} className="wn-btn wn-btn--primary min-h-[44px]">
                      {sendingReply ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                      <span>{isRTL ? 'إرسال' : 'Send'}</span>
                    </button>
                  </form>
                )}
              </section>

              {/* Keep / Save Magic Link Card */}
              <section className="wn-ft-portfolio__card">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="block text-sm font-extrabold text-[var(--wn-heading)]">
                      {isRTL ? 'احتفظ برابط متابعة حجزك' : 'Keep your booking tracker link'}
                    </strong>
                    <span className="text-xs text-[var(--wn-text-secondary)]">
                      {isRTL
                        ? 'يمكنك الرجوع لهذا الرابط في أي وقت من هاتفك لقراءة رد المعلّم وتثبيت الموعد بضغطة.'
                        : 'Return to this link anytime on your phone to view tutor replies and confirm in one tap.'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="wn-ft-chip" onClick={copyTrackingLink}>
                      <Copy size={14} aria-hidden="true" />
                      <span>{copiedLink ? (isRTL ? 'تم نسخ الرابط' : 'Link copied') : (isRTL ? 'نسخ رابط المتابعة' : 'Copy link')}</span>
                    </button>
                    <button
                      type="button"
                      className="wn-ft-chip"
                      onClick={() => openWhatsAppCta({
                        surface: 'trial_track_wa_help',
                        target: trial.referenceNumber || trialId,
                        message: isRTL
                          ? `السلام عليكم، أتابع طلبي للحصة التجريبية.\nرقم الحجز: ${trial.referenceNumber || ''}\nرابط المتابعة: ${shareableUrl}`
                          : `Assalamu alaikum, following up on my trial request.\nRef: ${trial.referenceNumber || ''}\nLink: ${shareableUrl}`,
                      })}
                    >
                      <MessageCircle size={14} aria-hidden="true" />
                      <span>{isRTL ? 'تواصل واتساب مع المنسّق' : 'WhatsApp coordinator'}</span>
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </main>

      <GlobalFooter />
    </>
  );
}
