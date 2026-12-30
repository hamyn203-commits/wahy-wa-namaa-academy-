import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Info, Lock, Mail, Eye, EyeOff, ArrowLeft, ArrowRight,
  CheckCircle2, Clock, Shield, Video, AlertTriangle, Loader2, ChevronDown, ChevronUp, RotateCcw,
  KeyRound, MessageCircle, Award, MapPin, Sparkles, Edit3, Mic,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import { useTeacherForm } from './useTeacherForm';
import StepProgress from './StepProgress';
import FileBox from './FileBox';
import {
  STEPS,
  COUNTRY_OPTIONS,
  VIDEO_GUIDE_KEYS,
  SPECIALIZATION_OPTIONS,
  LANGUAGE_OPTIONS,
  IJAZAH_OPTIONS,
  EXPERIENCE_OPTIONS,
  UNIVERSITY_PRESETS,
  AGE_OPTIONS,
  GRADUATION_YEAR_OPTIONS,
  BIO_TEMPLATES,
  getGovernoratesForCountry,
  countryLabel,
} from './constants';
import { ACADEMY_DEFAULT_AVATAR } from '../../lib/teacherMedia';
import '../../styles/public-experience.css';
import { useI18n } from '../../i18n';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import { apiUrl } from '../../config';
import { SOCIAL_LINKS } from '../../config/social';

const inputCls = 'input-field w-full';

function formatMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v ?? '')),
    String(template || '')
  );
}

function ProfilePhotoPreview({ file, alt }) {
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    if (!file) {
      setPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  if (!previewUrl) return null;
  return <img src={previewUrl} alt={alt} className="h-32 rounded-lg object-cover" />;
}

function inviteBlockCopy(code, isRTL) {
  switch (code) {
    case 'INVITE_EXPIRED':
      return {
        title: isRTL ? 'انتهت صلاحية رابط الدعوة المؤقت' : 'Temporary Invitation Link Expired',
        desc: isRTL
          ? 'انتهت المدة المحددة لهذا الرابط. يُرجى التواصل مع إدارة الأكاديمية للحصول على رابط تسجيل مؤقت جديد.'
          : 'This temporary link has expired. Please contact academy administration for a fresh invitation link.',
      };
    case 'INVITE_EXHAUSTED':
      return {
        title: isRTL ? 'تم استخدام رابط الدعوة بالكامل' : 'Invitation Link Already Used',
        desc: isRTL
          ? 'بلغ هذا الرابط الحد الأقصى للاستخدام ولا يمكن التسجيل به مرة أخرى. تواصل مع الإدارة لطلب رابط جديد.'
          : 'This invitation link has reached its usage limit. Please request a new temporary link from administration.',
      };
    case 'INVITE_REVOKED':
      return {
        title: isRTL ? 'تم إلغاء رابط الدعوة من الإدارة' : 'Invitation Link Revoked',
        desc: isRTL
          ? 'أوقفت الإدارة صلاحية هذا الرابط. للتقديم كمعلم أو معلمة، يُرجى طلب رابط دعوة جديد عبر واتساب.'
          : 'This link was revoked by administration. Please contact us on WhatsApp to request a new link.',
      };
    case 'INVITE_IP_MISMATCH':
      return {
        title: isRTL ? 'هذا الرابط مرتبط بشبكة/جهاز آخر' : 'Link Locked to Another Network',
        desc: isRTL
          ? 'هذا الرابط المؤقت مخصّص لشخص واحد فقط وقد تم تفعيله بالفعل من عنوان IP مختلف، ولا يمكن مشاركته. إذا كنت أنت المتقدم وتغيّرت شبكتك أو أردت رابطاً خاصاً بك، تواصل مع الإدارة عبر واتساب.'
          : 'This temporary invitation link is locked to a different IP address and cannot be shared. Please contact administration on WhatsApp if you need a fresh link or network reset.',
      };
    case 'INVITE_INVALID':
      return {
        title: isRTL ? 'رابط الدعوة غير صالح' : 'Invalid Invitation Link',
        desc: isRTL
          ? 'تأكد من نسخ الرابط كاملاً كما أرسلته الإدارة، أو اطلب رابط دعوة مؤقت جديد.'
          : 'Please make sure you copied the complete link sent by administration, or request a new temporary link.',
      };
    default:
      return {
        title: isRTL ? 'التسجيل متاح عبر رابط دعوة مؤقت فقط' : 'Invite-Only Teacher Registration',
        desc: isRTL
          ? 'لا يوجد رابط دائم مفتوح لتسجيل المعلمين. للانضمام لهيئة التدريس في أكاديمية وَحْيٌ وَنَمَاء، يُرجى التواصل مع الإدارة للحصول على رابط دعوة مؤقت.'
          : 'Public permanent teacher registration is disabled. To apply as a Quran teacher at Wahy Wa Namaa Academy, please request a temporary invitation link from administration.',
      };
  }
}

export default function TeacherRegistration() {
  const { locale, dir, isRTL, t } = useI18n();
  const tr = t?.teacherRegistration || {};
  const intlLocale = resolveIntlLocale(locale);
  const [searchParams] = useSearchParams();
  const inviteToken = (searchParams.get('invite') || searchParams.get('token') || '').trim();
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [showOptionalUploads, setShowOptionalUploads] = useState(false);
  const [customUniversityMode, setCustomUniversityMode] = useState(false);
  const f = useTeacherForm({ inviteToken });
  const [inviteState, setInviteState] = useState(() => ({
    status: inviteToken ? 'checking' : 'blocked',
    code: inviteToken ? '' : 'INVITE_REQUIRED',
    invite: null,
  }));

  useEffect(() => {
    if (f.authenticatedTeacher || f.submitted) return undefined;
    if (!inviteToken) {
      setInviteState({ status: 'blocked', code: 'INVITE_REQUIRED', invite: null });
      return undefined;
    }

    let cancelled = false;
    setInviteState({ status: 'checking', code: '', invite: null });

    fetch(`${apiUrl('/api/teachers/invite-status')}?token=${encodeURIComponent(inviteToken)}`)
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (ok && data?.valid) {
          setInviteState({ status: 'valid', code: 'INVITE_VALID', invite: data.invite || null });
        } else {
          setInviteState({ status: 'blocked', code: data?.code || 'INVITE_INVALID', invite: null });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInviteState({ status: 'blocked', code: 'INVITE_INVALID', invite: null });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [inviteToken, f.authenticatedTeacher, f.submitted]);

  const PrevIcon = isRTL ? ArrowRight : ArrowLeft;
  const NextIcon = isRTL ? ArrowLeft : ArrowRight;

  if (f.submitted) {
    const approved = f.applicationStatus === 'approved';
    const underReview = f.applicationStatus === 'under-review';
    const rejected = f.applicationStatus === 'rejected';
    const hasRequestedChanges = (f.applicationRequestedChanges || []).length > 0;
    const sub = tr.submitted || {};
    const pollingText = sub.descPolling || 'تتحدث هذه الصفحة تلقائيًا كل عدة ثوانٍ. سنرسل تحديث الحالة أيضًا إلى {email}.';
    const [pollingBefore, pollingAfter] = pollingText.split('{email}');

    return (
      <>
        <GlobalHeader />
        <div className="wn-teacher-register-shell min-h-screen flex items-center justify-center p-4" dir={dir}>
          <div className="wn-teacher-register-card max-w-lg w-full text-center p-5 sm:p-10">
            <CheckCircle2
              className={`mx-auto mb-4 ${
                approved
                  ? 'text-[var(--wn-emerald)]'
                  : rejected
                    ? 'text-[var(--wn-text-danger)]'
                    : 'text-[var(--wn-warning)]'
              }`}
              size={64}
              aria-hidden="true"
            />
            <h1 className="text-2xl font-bold text-[var(--wn-heading)] mb-2">
              {approved
                ? (sub.titleApproved || 'تم قبولك كمعلم ✅')
                : rejected
                  ? (sub.titleRejected || 'تم تحديث حالة طلبك')
                  : (sub.titleReceived || 'تم استلام طلبك ✅')}
            </h1>

            <div className={`rounded-xl border p-4 mb-6 ${
              approved
                ? 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                : rejected
                  ? 'border-[var(--wn-danger)]/30 bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)]'
                  : 'border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
            }`}>
              <p className="font-bold mb-1">
                {approved
                  ? (sub.headlineApproved || 'وافقت الإدارة على طلبك ويمكنك الدخول الآن')
                  : rejected
                    ? (sub.headlineRejected || 'تعذر اعتماد الطلب في الوقت الحالي')
                    : underReview
                      ? (hasRequestedChanges
                          ? (sub.headlineChanges || 'طلبت الإدارة استكمال بعض المرفقات أو البيانات')
                          : (sub.headlineUnderReview || 'طلبك قيد المراجعة ويحتاج متابعة الإدارة'))
                      : (sub.headlinePending || 'طلبك الآن في انتظار موافقة الإدارة')}
              </p>
              <p className="text-sm">
                {approved
                  ? (sub.descApproved || 'تم تحديث الحالة تلقائيًا بدون الحاجة لعمل Refresh. استخدم نفس البريد وكلمة المرور للدخول.')
                  : rejected
                    ? (sub.descRejected || 'راجع ملاحظة الإدارة أدناه أو تواصل مع إدارة الأكاديمية لمعرفة الخطوة التالية.')
                    : (
                      <>
                        {pollingBefore}
                        <strong dir="ltr">
                          {(f.credentials?.email && !String(f.credentials.email).endsWith('@phone.wahywanamaa.local'))
                            ? f.credentials.email
                            : (f.formData?.personalInfo?.phone || '')}
                        </strong>
                        {pollingAfter}
                      </>
                    )}
              </p>

              {f.applicationReviewNote ? (
                <div className="mt-3 rounded-lg bg-[var(--wn-surface)] border border-[var(--wn-border)] p-3 text-start text-sm text-[var(--wn-text-primary)]">
                  <strong className="block mb-1">{sub.adminNoteLabel || 'ملاحظة الإدارة:'}</strong>
                  <p>{f.applicationReviewNote}</p>
                </div>
              ) : null}

              {hasRequestedChanges ? (
                <div className="mt-3 rounded-lg bg-[var(--wn-surface)] border border-[var(--wn-gold)]/40 p-3 text-start text-sm text-[var(--wn-text-primary)]">
                  <strong className="flex items-center gap-1.5 text-[var(--wn-badge-gold-text)] mb-1.5">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{sub.requestedChangesLabel || 'بنود مطلوبة للاستكمال:'}</span>
                  </strong>
                  <ul className="space-y-1 text-xs text-[var(--wn-text-secondary)]">
                    {f.applicationRequestedChanges.map((item) => (
                      <li key={item.key}>
                        • <strong>{item.label}:</strong> {item.note || sub.defaultChangeNote || 'يرجى المراجعة وإعادة الرفع'}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            {!approved && !rejected && (
              <button
                type="button"
                onClick={() => f.checkApplicationStatus(true)}
                disabled={f.checkingStatus}
                className="btn-secondary w-full min-h-[44px] mb-3 inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {f.checkingStatus && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                <span>
                  {f.checkingStatus
                    ? (sub.refreshingStatusBtn || 'جاري تحديث الحالة…')
                    : (sub.refreshStatusBtn || 'تحديث الحالة الآن')}
                </span>
              </button>
            )}

            <div className="flex flex-col gap-3">
              <Link to={localizedPath('/login', locale)} className="btn-primary min-h-[44px]">
                {approved
                  ? (sub.goDashboardBtn || 'الدخول إلى لوحة المعلم')
                  : (sub.loginFollowupBtn || 'تسجيل الدخول لمتابعة أو تعديل الطلب')}
              </Link>
              {(underReview || rejected) && (
                <button
                  type="button"
                  onClick={f.resetSubmittedApplication}
                  className="btn-secondary min-h-[44px]"
                >
                  {sub.editResubmitBtn || 'تعديل البيانات وإعادة رفع الملفات'}
                </button>
              )}
              <Link to={localizedPath('/', locale)} className="btn-secondary min-h-[44px]">
                {sub.backHomeBtn || 'العودة للرئيسية'}
              </Link>
            </div>
          </div>
        </div>
        <GlobalFooter />
      </>
    );
  }

  if (!f.authenticatedTeacher && inviteState.status === 'checking') {
    return (
      <>
        <SEOHead
          page={{
            title: tr.seo?.title || 'تسجيل معلم',
            description: tr.seo?.description || 'انضم كمعلم قرآن في أكاديمية وَحْيٌ وَنَمَاء',
            url: '/register/teacher',
            noindex: true,
          }}
        />
        <GlobalHeader />
        <div className="wn-teacher-register-shell min-h-screen flex items-center justify-center p-4" dir={dir}>
          <div className="wn-teacher-register-card max-w-md w-full text-center p-8 space-y-3">
            <Loader2 size={40} className="mx-auto animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
            <h1 className="text-lg font-bold text-[var(--wn-heading)]">
              {isRTL ? 'جارٍ التحقق من رابط الدعوة المؤقت...' : 'Verifying temporary invitation link...'}
            </h1>
          </div>
        </div>
        <GlobalFooter />
      </>
    );
  }

  if (!f.authenticatedTeacher && inviteState.status !== 'valid') {
    const blocked = inviteBlockCopy(inviteState.code, isRTL);
    const whatsappHref = SOCIAL_LINKS.whatsapp || 'https://wa.me/201557891330';
    return (
      <>
        <SEOHead
          page={{
            title: tr.seo?.title || 'تسجيل معلم',
            description: tr.seo?.description || 'انضم كمعلم قرآن في أكاديمية وَحْيٌ وَنَمَاء',
            url: '/register/teacher',
            noindex: true,
          }}
        />
        <GlobalHeader />
        <div className="wn-teacher-register-shell min-h-screen flex items-center justify-center p-4" dir={dir}>
          <div className="wn-teacher-register-card max-w-lg w-full text-center p-6 sm:p-10 space-y-5">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-[var(--wn-gold-soft)] border border-[var(--wn-border-strong)] flex items-center justify-center text-[var(--wn-badge-gold-text)]">
              <KeyRound size={32} aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <h1 className="text-2xl font-bold text-[var(--wn-heading)]">{blocked.title}</h1>
              <p className="text-sm text-[var(--wn-text-secondary)] leading-relaxed">{blocked.desc}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="wn-btn wn-btn--primary min-h-[44px] inline-flex items-center gap-2"
              >
                <MessageCircle size={18} aria-hidden="true" />
                <span>{isRTL ? 'طلب رابط دعوة عبر واتساب' : 'Request invite via WhatsApp'}</span>
              </a>
              <Link to={localizedPath('/', locale)} className="btn-secondary min-h-[44px] inline-flex items-center">
                {isRTL ? 'العودة للرئيسية' : 'Back to Home'}
              </Link>
            </div>
          </div>
        </div>
        <GlobalFooter />
      </>
    );
  }

  const stepMeta = STEPS.find((s) => s.id === f.step);
  const stepTitle = (stepMeta && tr.steps?.[stepMeta.fullKey]) || stepMeta?.fullTitle;
  const skipEmailVerification = Boolean(inviteToken) && !f.authenticatedTeacher;
  const s1 = tr.step1 || {};
  const s2 = tr.step2 || {};
  const s3 = tr.step3 || {};
  const s4 = tr.step4 || {};
  const s5 = tr.step5 || {};
  const hdr = tr.header || {};
  const nav = tr.nav || {};
  const isFemale = f.formData.personalInfo?.gender === 'female';
  const governorates = getGovernoratesForCountry(f.formData.personalInfo?.country || 'مصر');
  const selectedIjazatIds = Array.isArray(f.formData.quranInfo?.selectedIjazat)
    ? f.formData.quranInfo.selectedIjazat
    : [];
  const selectedIjazatLabels = selectedIjazatIds
    .map((id) => {
      const opt = IJAZAH_OPTIONS.find((item) => item.id === id);
      return opt ? (isRTL ? opt.ar : opt.en) : '';
    })
    .filter(Boolean);
  const isPresetUniversity = UNIVERSITY_PRESETS.some(
    (u) => u.value === f.formData.academicInfo?.university
  );
  const showCustomUniversityInput = customUniversityMode || (
    Boolean(f.formData.academicInfo?.university) && !isPresetUniversity
  );
  const passwordLongEnough = (f.credentials.password || '').length >= 8;
  const passwordsMatch = Boolean(f.credentials.password) && f.credentials.password === f.credentials.confirmPassword;

  return (
    <>
      <SEOHead
        page={{
          title: tr.seo?.title || 'تسجيل معلم',
          description: tr.seo?.description || 'انضم كمعلم قرآن في أكاديمية وَحْيٌ وَنَمَاء',
          url: '/register/teacher',
          noindex: true,
        }}
      />
      <GlobalHeader />

      <div className="wn-teacher-register-shell min-h-screen py-10" dir={dir}>
        <div className="page-container max-w-3xl">
          <div className="text-center mb-8">
            <span className="section-label mb-4">{hdr.eyebrow || 'انضم لفريق المعلمين'}</span>
            <h1 className="text-3xl md:text-4xl font-bold text-[var(--wn-heading)] mt-3">
              {hdr.title || 'سجّل كمعلم قرآن'}
            </h1>
            <p className="text-[var(--wn-text-secondary)] mt-2">
              {skipEmailVerification
                ? (isRTL
                  ? '4 خطوات سهلة لإكمال ملف التقديم — بدون الحاجة لتأكيد البريد الإلكتروني'
                  : '4 simple steps to complete your application — no email verification code needed')
                : (hdr.subtitle || '5 خطوات واضحة لإكمال ملف التقديم')}
            </p>
          </div>

          {!f.authenticatedTeacher && inviteState.invite ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] px-4 py-2.5 text-xs text-[var(--wn-badge-gold-text)]">
              <div className="space-y-0.5">
                <span className="inline-flex items-center gap-2 font-bold">
                  <KeyRound size={15} className="shrink-0" aria-hidden="true" />
                  <span>
                    {isRTL ? 'رابط دعوة مؤقت صالح من الإدارة' : 'Valid temporary invitation link'}
                    {inviteState.invite.label ? ` — ${inviteState.invite.label}` : ''}
                  </span>
                </span>
                {inviteState.invite.lockToFirstIp ? (
                  <p className="text-xs font-medium opacity-90">
                    {isRTL
                      ? 'الرابط مربوط بشبكتك الحالية فقط — يمكنك الخروج والعودة لإكمال التسجيل من نفس الإنترنت طوال مدة الصلاحية.'
                      : 'This link is locked to your current network — you may leave and resume from the same IP until expiry.'}
                  </p>
                ) : null}
              </div>
              {inviteState.invite.expiresAt ? (
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Clock size={13} aria-hidden="true" />
                  <span>
                    {isRTL ? 'ينتهي في: ' : 'Expires: '}
                    {new Date(inviteState.invite.expiresAt).toLocaleString(intlLocale)}
                  </span>
                </span>
              ) : null}
            </div>
          ) : null}

          <StepProgress current={f.step} skipEmailVerification={skipEmailVerification} />

          {(f.draftSaved || f.draftRestored) && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] px-4 py-2.5 text-xs text-[var(--wn-badge-emerald-text)]">
              <span className="inline-flex items-center gap-2 font-semibold">
                <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
                <span>
                  {f.draftRestored
                    ? (isRTL
                      ? 'تم استرجاع بياناتك وملفاتك المحفوظة تلقائياً — يمكنك الإكمال من حيث توقفت'
                      : 'Your saved form data and files were restored automatically — continue where you left off')
                    : (isRTL
                      ? 'يتم حفظ بياناتك وملفاتك تلقائياً على جهازك — لن يضيع شيء لو انقطع الإنترنت'
                      : 'Your progress and files are auto-saved locally — nothing is lost if the connection drops')}
                </span>
              </span>
              <button
                type="button"
                onClick={f.clearDraft}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-bold text-[var(--wn-heading)] hover:bg-[var(--wn-surface-soft)]"
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>{isRTL ? 'البدء من جديد' : 'Start fresh'}</span>
              </button>
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={f.step}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              className="wn-teacher-register-card p-5 sm:p-8"
            >
              <h2 className="text-xl font-bold text-[var(--wn-heading)] mb-1">{stepTitle}</h2>
              {f.fieldError && (
                <p
                  role="alert"
                  className="text-[var(--wn-text-danger)] text-sm bg-[var(--wn-danger-soft)] border border-[var(--wn-danger)]/30 rounded-lg px-3 py-2 mb-4"
                >
                  {f.fieldError}
                </p>
              )}

              {f.step === 1 && (
                <div className="space-y-6">
                  <div className="flex gap-2 p-3 bg-[var(--wn-surface-mint)] border border-[var(--wn-border-mint)] rounded-xl text-sm text-[var(--wn-badge-emerald-text)]">
                    <Info size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1">
                      <p>
                        {skipEmailVerification
                          ? (isRTL
                            ? 'اختيارات جاهزة وسريعة بدون كتابة مطوّلة — لا تحتاج لتأكيد البريد الإلكتروني لأنك تسجّل برابط دعوة مباشر من الإدارة.'
                            : 'Fast structured selections — no email OTP verification needed with your direct admin invite link.')
                          : (isRTL
                            ? 'أدخل بياناتك الأساسية والقرآنية باختيارات جاهزة وسريعة — تأكيد البريد الإلكتروني في الخطوة الأخيرة.'
                            : 'Complete your personal & Quran profile with quick structured choices.')}
                      </p>
                      <p className="text-xs font-semibold">
                        {isRTL
                          ? 'الخصوصية: السن والمحافظة والجامعة وسنة التخرج والهاتف سرّية للإدارة فقط؛ ويظهر للطلاب نبذتك التعريفية ومقاطعك وصور إجازاتك الموثّقة فقط.'
                          : 'Privacy: Age, governorate, university, graduation year, and phone are Admin-only. Students only see your bio, approved media, and verified Ijazah images.'}
                      </p>
                    </div>
                  </div>

                  {/* Gender / Division Selector Cards */}
                  <div>
                    <p className="block text-sm font-semibold text-[var(--wn-heading)] mb-2">
                      {s1.genderLabel || 'النوع (القسم التعليمي) *'}
                    </p>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {[
                        {
                          value: 'male',
                          title: isRTL ? 'معلم (قسم الرجال والبنين)' : 'Male Teacher (Men & Boys)',
                          sub: isRTL ? 'تحفيظ وتجويد للرجال والأطفال' : 'Quran & Tajweed for men & children',
                        },
                        {
                          value: 'female',
                          title: isRTL ? 'معلمة (قسم السيدات والأطفال)' : 'Female Teacher (Ladies & Kids)',
                          sub: isRTL ? 'خصوصية تامة: شعار الأكاديمية تلقائياً بدون صورة وجه' : 'Full privacy: Academy logo auto-applied, no face photo',
                        },
                      ].map((opt) => {
                        const active = (f.formData.personalInfo.gender || 'male') === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => f.update('personalInfo', 'gender', opt.value)}
                            className={`rounded-xl border-2 p-3.5 text-start transition ${
                              active
                                ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]'
                                : 'border-[var(--wn-border)] bg-[var(--wn-surface)] hover:border-[var(--wn-emerald)]'
                            }`}
                          >
                            <strong className="block text-sm font-bold text-[var(--wn-heading)]">{opt.title}</strong>
                            <span className="mt-0.5 block text-xs text-[var(--wn-text-secondary)]">{opt.sub}</span>
                          </button>
                        );
                      })}
                    </div>
                    {isFemale ? (
                      <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--wn-badge-gold-text)]">
                        <Shield size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>
                          {isRTL
                            ? 'خصوصية المعلمات مصونة 100%: يُوضع شعار أكاديمية وَحْيٌ وَنَمَاء تلقائياً كصورة للملف، ويمكنك رفع تسجيل صوتي نقي للتلاوة في الخطوة 3 بدون الحاجة لإظهار الوجه أبداً.'
                            : 'Ladies privacy guaranteed: the Academy logo is automatically used as your avatar, and you may upload a clean audio recitation in Step 3 without showing your face.'}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Personal & Location Dropdowns (Zero Manual Typing for Country/Governorate/Age) */}
                  <div className="grid md:grid-cols-2 gap-4">
                    <Field htmlFor="reg-full-name" label={s1.fullNameLabel || 'الاسم الكامل *'}>
                      <input
                        id="reg-full-name"
                        className={inputCls}
                        value={f.formData.personalInfo.fullName}
                        onChange={(e) => f.update('personalInfo', 'fullName', e.target.value)}
                        placeholder={s1.fullNamePlaceholder || 'الاسم ثلاثي أو رباعي'}
                      />
                    </Field>
                    <Field htmlFor="reg-age" label={s1.ageLabel || 'السن (للإدارة فقط) *'}>
                      <select
                        id="reg-age"
                        className={inputCls}
                        value={String(f.formData.personalInfo.age || '25')}
                        onChange={(e) => f.update('personalInfo', 'age', e.target.value)}
                      >
                        {AGE_OPTIONS.map((ageVal) => (
                          <option key={ageVal} value={String(ageVal)}>
                            {isRTL ? `${ageVal} سنة` : `${ageVal} yrs`}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field htmlFor="reg-country" label={s1.countryLabel || 'الدولة *'}>
                      <select
                        id="reg-country"
                        className={inputCls}
                        value={f.formData.personalInfo.country || 'مصر'}
                        onChange={(e) => f.update('personalInfo', 'country', e.target.value)}
                      >
                        {COUNTRY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.value}>
                            {tr.countries?.[c.code] || c.value}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field
                      htmlFor="reg-governorate"
                      label={
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                          <span>{isRTL ? 'المحافظة / المدينة *' : 'Governorate / City *'}</span>
                        </span>
                      }
                    >
                      <select
                        id="reg-governorate"
                        className={inputCls}
                        value={f.formData.personalInfo.city || governorates[0] || ''}
                        onChange={(e) => f.update('personalInfo', 'city', e.target.value)}
                      >
                        {governorates.map((gov) => (
                          <option key={gov} value={gov}>{gov}</option>
                        ))}
                      </select>
                    </Field>

                    <Field htmlFor="reg-phone" label={s1.phoneLabel || 'رقم التليفون *'}>
                      <input
                        id="reg-phone"
                        type="tel"
                        dir="ltr"
                        className={inputCls}
                        placeholder={s1.phonePlaceholder || '+2010XXXXXXXX'}
                        value={f.formData.personalInfo.phone}
                        onChange={(e) => f.update('personalInfo', 'phone', e.target.value)}
                      />
                    </Field>

                    <Field htmlFor="reg-grad-year" label={s1.graduationYearLabel || 'سنة التخرج *'}>
                      <select
                        id="reg-grad-year"
                        className={inputCls}
                        value={String(f.formData.academicInfo.graduationYear || GRADUATION_YEAR_OPTIONS[0])}
                        onChange={(e) => f.update('academicInfo', 'graduationYear', e.target.value)}
                      >
                        {GRADUATION_YEAR_OPTIONS.map((yr) => (
                          <option key={yr} value={String(yr)}>
                            {yr > new Date().getFullYear()
                              ? (isRTL ? `طالب جامعي حالياً (${yr})` : `Current Student (${yr})`)
                              : String(yr)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>

                  {/* Smart WhatsApp Same-as-Phone Toggle */}
                  <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5 space-y-3">
                    <label className="flex items-center gap-2.5 text-sm font-semibold text-[var(--wn-heading)] cursor-pointer">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[var(--wn-emerald)]"
                        checked={f.formData.personalInfo.whatsappSameAsPhone !== false}
                        onChange={(e) => f.update('personalInfo', 'whatsappSameAsPhone', e.target.checked)}
                      />
                      <span>
                        {isRTL ? 'رقم الواتساب هو نفس رقم الهاتف المدخل أعلاه' : 'WhatsApp number is the same as my phone number'}
                      </span>
                    </label>
                    {f.formData.personalInfo.whatsappSameAsPhone === false ? (
                      <Field htmlFor="reg-whatsapp" label={s1.whatsappLabel || 'رقم واتساب مختلف'}>
                        <input
                          id="reg-whatsapp"
                          type="tel"
                          dir="ltr"
                          className={inputCls}
                          placeholder="+2010XXXXXXXX"
                          value={f.formData.personalInfo.whatsapp}
                          onChange={(e) => f.update('personalInfo', 'whatsapp', e.target.value)}
                        />
                      </Field>
                    ) : null}
                  </div>

                  {/* University Quick Presets + Custom Option */}
                  <div className="space-y-2.5">
                    <p className="block text-sm font-semibold text-[var(--wn-heading)]">
                      {s1.universityLabel || 'الجامعة / المعهد (سرّي للإدارة فقط) *'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {UNIVERSITY_PRESETS.map((uni) => {
                        const active = !customUniversityMode && f.formData.academicInfo.university === uni.value;
                        return (
                          <button
                            key={uni.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setCustomUniversityMode(false);
                              f.update('academicInfo', 'university', uni.value);
                            }}
                            className={`min-h-[40px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                              active
                                ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                                : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                            }`}
                          >
                            {isRTL ? uni.ar : uni.en}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        aria-pressed={showCustomUniversityInput}
                        onClick={() => {
                          setCustomUniversityMode(true);
                          if (isPresetUniversity) f.update('academicInfo', 'university', '');
                        }}
                        className={`min-h-[40px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                          showCustomUniversityInput
                            ? 'border-[var(--wn-gold)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                            : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                        }`}
                      >
                        {isRTL ? 'جامعة / معهد آخر' : 'Other University'}
                      </button>
                    </div>
                    {showCustomUniversityInput ? (
                      <input
                        id="reg-university"
                        className={inputCls}
                        placeholder={isRTL ? 'اكتب اسم الجامعة أو المعهد...' : 'Enter university or institute name...'}
                        value={f.formData.academicInfo.university}
                        onChange={(e) => f.update('academicInfo', 'university', e.target.value)}
                      />
                    ) : null}
                  </div>

                  {/* Quran Experience, Structured Ijazat & Public Bio */}
                  <div className="border-t border-[var(--wn-border)] pt-5 space-y-5">
                    <p className="font-bold text-base text-[var(--wn-heading)]">
                      {s1.quranSectionTitle || 'الخبرة القرآنية والإجازات والنبذة التعريفية'}
                    </p>

                    {/* Teaching Experience Pills */}
                    <div>
                      <p className="block text-sm font-medium text-[var(--wn-text-primary)] mb-2">
                        {s1.experienceYears || 'سنوات الخبرة في تعليم القرآن الكريم'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {EXPERIENCE_OPTIONS.map((exp) => {
                          const active = Number(f.formData.quranInfo?.teachingExperience ?? 2) === exp.value;
                          return (
                            <button
                              key={exp.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() => f.update('quranInfo', 'teachingExperience', exp.value)}
                              className={`min-h-[42px] rounded-full border px-4 py-1.5 text-xs font-semibold transition ${
                                active
                                  ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                                  : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                              }`}
                            >
                              {isRTL ? exp.ar : exp.en}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Structured Ijazat Multi-Select Chips (Zero Manual Typing!) */}
                    <div className="rounded-2xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)]/45 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="m-0 inline-flex items-center gap-1.5 text-sm font-bold text-[var(--wn-heading)]">
                          <Award size={16} className="text-[var(--wn-gold)]" aria-hidden="true" />
                          <span>
                            {isRTL ? 'الإجازات القرآنية والمتون (اختر من الخانات)' : 'Quran Ijazat & Mutun (Select Options)'}
                          </span>
                        </p>
                        <span className="rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border-gold)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                          {selectedIjazatIds.length > 0
                            ? (isRTL ? `المختار: ${selectedIjazatIds.length}` : `Selected: ${selectedIjazatIds.length}`)
                            : (isRTL ? 'بدون إجازة حالياً' : 'No Ijazah yet')}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-pressed={selectedIjazatIds.length === 0}
                          onClick={() => f.toggleIjazah('none')}
                          className={`min-h-[40px] rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                            selectedIjazatIds.length === 0
                              ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                              : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                          }`}
                        >
                          {isRTL ? 'لا يوجد إجازة حالياً' : 'No Ijazah currently'}
                        </button>

                        {IJAZAH_OPTIONS.map((opt) => {
                          const active = selectedIjazatIds.includes(opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => f.toggleIjazah(opt.id)}
                              className={`min-h-[40px] rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                                active
                                  ? 'border-[var(--wn-gold)] bg-[var(--wn-emerald-deep)] text-[var(--wn-mark-gold-light)] shadow-sm'
                                  : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-gold)]'
                              }`}
                            >
                              {active ? '✓ ' : ''}{isRTL ? opt.ar : opt.en}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Student-Facing Bio + 1-Tap Professional Templates */}
                    <Field
                      htmlFor="reg-bio"
                      label={
                        isRTL
                          ? 'نبذة تعريفية عنك (تظهر للطالب وولي الأمر في ملفك)'
                          : 'Short Public Bio (Shown to Students & Parents)'
                      }
                    >
                      <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--wn-text-secondary)]">
                          <Sparkles size={12} className="text-[var(--wn-gold)]" aria-hidden="true" />
                          <span>{isRTL ? 'قوالب سريعة:' : 'Quick templates:'}</span>
                        </span>
                        {BIO_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => f.setBio(isRTL ? tpl.ar : tpl.en)}
                            className="rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-badge-emerald-text)] hover:border-[var(--wn-emerald)]"
                          >
                            {isRTL ? tpl.arLabel : tpl.enLabel}
                          </button>
                        ))}
                      </div>
                      <textarea
                        id="reg-bio"
                        rows={4}
                        maxLength={500}
                        className={`${inputCls} resize-y min-h-[104px]`}
                        placeholder={
                          isRTL
                            ? 'اكتب نبذة مختصرة بأسلوبك عن منهجك في تعليم القرآن والتجويد وما يميّز حصتك مع الطلاب...'
                            : 'Write a short bio describing your Quran & Tajweed teaching approach for students and parents...'
                        }
                        value={f.formData.bio || ''}
                        onChange={(e) => f.setBio(e.target.value)}
                      />
                      <span className="mt-1 block text-xs text-[var(--wn-text-secondary)]">
                        {isRTL
                          ? `${(f.formData.bio || '').length}/500 حرف — هذه النبذة هي النص التعريفي الذي يراه الطلاب إلى جانب فيديوهاتك وصور إجازاتك.`
                          : `${(f.formData.bio || '').length}/500 chars — This bio is shown to students alongside your videos and verified Ijazah images.`}
                      </span>
                    </Field>

                    <div>
                      <p className="block text-sm font-medium text-[var(--wn-text-primary)] mb-2">
                        {s1.specializationsLabel || 'المسارات والتخصصات المتقنة (اختر واحدًا أو أكثر)'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {SPECIALIZATION_OPTIONS.map((opt) => {
                          const active = (f.formData.quranInfo?.specializations || ['tajweed']).includes(opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => f.toggleSpecialization(opt.id)}
                              className={`min-h-[44px] inline-flex items-center justify-center rounded-full border px-4 py-2 text-xs font-semibold transition ${
                                active
                                  ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                                  : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                              }`}
                            >
                              {tr.specializations?.[opt.id] || opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <p className="block text-sm font-medium text-[var(--wn-text-primary)] mb-2">
                        {s1.languagesLabel || 'لغات التدريس المتاحة'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {LANGUAGE_OPTIONS.map((opt) => {
                          const active = (f.formData.languages || ['arabic']).includes(opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => f.toggleLanguage(opt.id)}
                              className={`min-h-[44px] inline-flex items-center justify-center rounded-full border px-4 py-2 text-xs font-semibold transition ${
                                active
                                  ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                                  : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                              }`}
                            >
                              {tr.languages?.[opt.id] || opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {f.step === 2 && (
                <div className="space-y-4">
                  <div className="flex gap-2 p-3 bg-[var(--wn-surface-mint)] border border-[var(--wn-border-mint)] rounded-xl text-sm text-[var(--wn-badge-emerald-text)]">
                    <Lock size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>
                      {skipEmailVerification
                        ? (isRTL
                          ? `يمكنك تسجيل الدخول لاحقاً برقم هاتفك (${f.formData.personalInfo.phone || 'المدخل في الخطوة 1'}) وكلمة المرور — ولا يُشترط وجود بريد إلكتروني أو كود تحقق.`
                          : `You can sign in later using your phone number (${f.formData.personalInfo.phone || 'from Step 1'}) and password — email and OTP code are completely optional.`)
                        : (isRTL
                          ? 'أدخل البريد الإلكتروني وكلمة المرور الآن — سيتم إرسال كود تأكيد البريد في الخطوة الأخيرة بعد تجهيز الصورة وفيديو التلاوة.'
                          : 'Enter your email and password now — the email verification code will be sent at the final step after preparing your photo and video.')}
                    </span>
                  </div>
                  <Field
                    htmlFor="reg-email-account"
                    label={skipEmailVerification
                      ? (isRTL ? 'البريد الإلكتروني (اختياري — اتركه فارغاً للتسجيل برقم الهاتف فقط)' : 'Email (optional — leave blank to register with phone only)')
                      : (s2.emailLabel || 'البريد الإلكتروني *')}
                  >
                    <div className="relative">
                      <Mail
                        className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--wn-text-tertiary)] pointer-events-none"
                        size={18}
                        aria-hidden="true"
                      />
                      <input
                        id="reg-email-account"
                        type="email"
                        dir="ltr"
                        className={`${inputCls} ps-10`}
                        value={f.credentials.email}
                        onChange={(e) => {
                          const nextEmail = e.target.value;
                          f.setCredentials((p) => ({ ...p, email: nextEmail }));
                          if (f.emailVerified && nextEmail.trim().toLowerCase() !== f.verifiedEmail) {
                            f.resetVerification();
                          }
                        }}
                        placeholder={s2.emailPlaceholder || 'name@example.com'}
                      />
                    </div>
                  </Field>
                  <Field htmlFor="reg-password" label={s3.passwordLabel || 'كلمة المرور *'}>
                    <div className="relative">
                      <Lock
                        className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--wn-text-tertiary)] pointer-events-none"
                        size={18}
                        aria-hidden="true"
                      />
                      <input
                        id="reg-password"
                        type={showPass ? 'text' : 'password'}
                        className={`${inputCls} ps-10 pe-12`}
                        value={f.credentials.password}
                        onChange={(e) => f.setCredentials((p) => ({ ...p, password: e.target.value }))}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass(!showPass)}
                        aria-label={showPass ? (s3.hidePasswordAria || 'إخفاء كلمة المرور') : (s3.showPasswordAria || 'إظهار كلمة المرور')}
                        className="absolute end-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] grid place-items-center text-[var(--wn-text-tertiary)] hover:text-[var(--wn-heading)]"
                      >
                        {showPass ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                      </button>
                    </div>
                  </Field>
                  <Field htmlFor="reg-confirm-password" label={s3.confirmPasswordLabel || 'تأكيد كلمة المرور *'}>
                    <div className="relative">
                      <Lock
                        className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--wn-text-tertiary)] pointer-events-none"
                        size={18}
                        aria-hidden="true"
                      />
                      <input
                        id="reg-confirm-password"
                        type={showConfirmPass ? 'text' : 'password'}
                        className={`${inputCls} ps-10 pe-12`}
                        value={f.credentials.confirmPassword}
                        onChange={(e) => f.setCredentials((p) => ({ ...p, confirmPassword: e.target.value }))}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPass((v) => !v)}
                        aria-label={showConfirmPass ? (s3.hidePasswordAria || 'إخفاء كلمة المرور') : (s3.showPasswordAria || 'إظهار كلمة المرور')}
                        className="absolute end-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] grid place-items-center text-[var(--wn-text-tertiary)] hover:text-[var(--wn-heading)]"
                      >
                        {showConfirmPass ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                      </button>
                    </div>
                  </Field>
                  <div className="flex flex-wrap gap-3 text-xs pt-1">
                    <span className={`inline-flex items-center gap-1 font-semibold ${passwordLongEnough ? 'text-[var(--wn-emerald)]' : 'text-[var(--wn-text-secondary)]'}`}>
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{isRTL ? '8 أحرف على الأقل' : 'At least 8 characters'}</span>
                    </span>
                    <span className={`inline-flex items-center gap-1 font-semibold ${passwordsMatch ? 'text-[var(--wn-emerald)]' : 'text-[var(--wn-text-secondary)]'}`}>
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{isRTL ? 'تطابق كلمتي المرور' : 'Passwords match'}</span>
                    </span>
                  </div>
                </div>
              )}

              {f.step === 3 && (
                <div className="space-y-5">
                  <div className="flex gap-2.5 p-3.5 bg-[var(--wn-surface-mint)] border border-[var(--wn-border-mint)] rounded-xl text-sm text-[var(--wn-badge-emerald-text)]">
                    <Info size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-bold">
                        {isRTL ? 'بسّطنا التقديم: ملف واحد أساسي فقط يكفي لإرسال طلبك!' : 'Streamlined application: only 1 essential recitation sample is needed!'}
                      </p>
                      <p className="text-xs mt-1">
                        {isFemale
                          ? (isRTL
                              ? 'لا حاجة لرفع صورة شخصية (يُعتمد شعار الأكاديمية تلقائياً حفاظاً على الخصوصية)، ويمكنك رفع تسجيل صوتي نقي أو فيديو للمصحف بدون إظهار الوجه.'
                              : 'No personal photo needed (the Academy logo is automatically applied), and you can upload a clean audio recitation or Mushaf-only video without showing your face.')
                          : (isRTL
                              ? 'الصورة الشخصية اختيارية — إن لم ترفع صورة، يُعتمد شعار أكاديمية وَحْيٌ وَنَمَاء تلقائياً لملفك. ارفع فيديو تلاوة وتعريف (1–3 دقائق) وأرسل طلبك فوراً.'
                              : 'Profile photo is optional — if skipped, the official Wahy Wa Namaa logo is applied automatically. Upload one 1–3 min intro & recitation video and submit.')}
                      </p>
                    </div>
                  </div>

                  {/* Optional Profile Photo with Automatic Academy Logo Preview */}
                  <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="h-16 w-16 shrink-0 rounded-2xl border border-[var(--wn-border-gold)] bg-gradient-to-br from-[var(--wn-emerald-deep)] to-[var(--wn-emerald)] p-2.5 grid place-items-center overflow-hidden">
                        <img
                          src={ACADEMY_DEFAULT_AVATAR}
                          alt={isRTL ? 'شعار أكاديمية وَحْيٌ وَنَمَاء' : 'Wahy Wa Namaa Academy Logo'}
                          className="h-full w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-[200px]">
                        <p className="m-0 text-sm font-bold text-[var(--wn-heading)]">
                          {isFemale
                            ? (isRTL ? 'صورة الملف للمعلمات: شعار الأكاديمية تلقائياً' : 'Ladies Avatar: Academy Logo Auto-Applied')
                            : (isRTL ? 'صورة الملف الشخصي (اختياري)' : 'Profile Photo (Optional)')}
                        </p>
                        <p className="m-0 mt-0.5 text-xs text-[var(--wn-text-secondary)]">
                          {f.files.profilePhoto
                            ? (isRTL ? 'تم اختيار صورتك الشخصية — ويمكنك إزالتها في أي وقت للعودة لشعار الأكاديمية.' : 'Personal photo selected — remove anytime to use the Academy logo.')
                            : (isRTL ? 'إن لم ترفع صورة شخصية، سيُعرض شعار أكاديمية وَحْيٌ وَنَمَاء تلقائياً كصورة لملفك.' : 'If you skip uploading a photo, the official Wahy Wa Namaa Academy logo will be used automatically.')}
                        </p>
                      </div>
                    </div>

                    {!isFemale ? (
                      <FileBox
                        id="profilePhoto"
                        label={isRTL ? 'رفع صورة شخصية (اختياري — يُستخدم شعار الأكاديمية إن لم تُرفع)' : 'Upload Profile Photo (Optional — defaults to Academy Logo)'}
                        hint={s4.imageHint || 'JPG أو PNG فقط'}
                        accept=".jpg,.jpeg,.jfif,.png,image/jpeg,image/png"
                        allowedMimeTypes={['image/jpeg', 'image/png']}
                        allowedExtensions={['.jpg', '.jpeg', '.jfif', '.png']}
                        maxBytes={100 * 1024 * 1024}
                        captureKind="image"
                        file={f.files.profilePhoto}
                        onChange={(file) => f.setFile('profilePhoto', file)}
                        preview={(file) => <ProfilePhotoPreview file={file} alt={s4.profilePhotoAlt || 'معاينة الصورة الشخصية'} />}
                      />
                    ) : null}
                  </div>

                  <div className="border-t border-[var(--wn-border)] pt-4">
                    <div className="flex items-center gap-2 mb-2">
                      {isFemale
                        ? <Mic className="text-[var(--wn-emerald)]" size={20} aria-hidden="true" />
                        : <Video className="text-[var(--wn-emerald)]" size={20} aria-hidden="true" />}
                      <p className="font-semibold text-[var(--wn-heading)]">
                        {isFemale
                          ? (isRTL ? 'نموذج التلاوة والتعريف الصوتي (صوت نقي أو فيديو للمصحف بدون وجه) *' : 'Audio Recitation or Mushaf-Only Video Sample *')
                          : (isRTL ? 'فيديو التعريف والتلاوة الأساسي (فيديو واحد يكفي) *' : 'Primary Intro & Recitation Video (1 video is enough) *')}
                      </p>
                    </div>
                    <ul className="text-sm text-[var(--wn-badge-gold-text)] space-y-1 mb-3 bg-[var(--wn-gold-soft)] border border-[var(--wn-gold)]/35 rounded-lg p-3">
                      <li>
                        • {isFemale
                          ? (isRTL
                              ? 'سجّلي مقطعاً صوتياً (MP3 / M4A / WAV) أو فيديو لصفحة المصحف من دقيقة إلى 3 دقائق: تعريف سريع بأسلوبك ثم تلاوة عطرة بصوت واضح.'
                              : 'Upload a 1–3 minute clean audio (MP3/M4A/WAV) or Mushaf-only video: brief voice intro + clear Quran recitation.')
                          : (isRTL
                              ? 'فيديو واحد من دقيقة إلى 3 دقائق: عرّف بنفسك وخبرتك في 30 ثانية ثم اتلُ آيات قصيرة بصوت واضح.'
                              : 'One 1–3 minute video: briefly introduce yourself (30 sec), then recite a few Quran verses clearly.')}
                      </li>
                      {VIDEO_GUIDE_KEYS.slice(0, 3).map((item) => (
                        <li key={item.key}>• {s4.videoGuide?.[item.key] || item.fallback}</li>
                      ))}
                    </ul>
                    <FileBox
                      id="reciteVid"
                      label={
                        isFemale
                          ? (isRTL ? 'ارفع التسجيل الصوتي أو فيديو المصحف (1–3 دقائق) *' : 'Upload Audio or Mushaf Video (1–3 min) *')
                          : (isRTL ? 'ارفع فيديو التعريف والتلاوة (1–3 دقائق) *' : 'Upload Intro & Recitation Video (1–3 min) *')
                      }
                      hint={
                        isFemale
                          ? (isRTL ? 'MP3 / M4A / WAV / OGG أو MP4 / WebM / MOV — الحد الأقصى 100 MB' : 'MP3 / M4A / WAV / OGG or MP4 / WebM / MOV — max 100 MB')
                          : (s4.recitationVideoHint || 'MP4 أو WebM أو MOV — الحد الأقصى 100 MB')
                      }
                      accept={
                        isFemale
                          ? '.mp3,.m4a,.wav,.ogg,.aac,.mp4,.webm,.mov,audio/*,video/mp4,video/webm,video/quicktime'
                          : '.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime'
                      }
                      allowedMimeTypes={
                        isFemale
                          ? [
                              'video/mp4', 'video/webm', 'video/quicktime',
                              'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav',
                              'audio/ogg', 'audio/webm', 'audio/mp4', 'audio/aac', 'audio/m4a', 'audio/x-m4a',
                            ]
                          : ['video/mp4', 'video/webm', 'video/quicktime']
                      }
                      allowedExtensions={
                        isFemale
                          ? ['.mp4', '.webm', '.mov', '.mp3', '.wav', '.ogg', '.m4a', '.aac']
                          : ['.mp4', '.webm', '.mov']
                      }
                      maxBytes={100 * 1024 * 1024}
                      captureKind={isFemale ? undefined : 'video'}
                      multiple
                      files={f.files.recitationVideos}
                      onChange={(selectedFiles) => f.setFile('recitationVideos', selectedFiles)}
                    />
                  </div>

                  <div className={`border-t border-[var(--wn-border)] pt-4 ${selectedIjazatIds.length > 0 ? 'rounded-2xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)]/35 p-4' : ''}`}>
                    {selectedIjazatIds.length > 0 ? (
                      <p className="mb-2 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                        {isRTL
                          ? `اخترت (${selectedIjazatLabels.join('، ')}) — يمكنك رفع صور الإجازات هنا لتظهر موثّقة في ملفك للطلاب:`
                          : `You selected (${selectedIjazatLabels.join(', ')}) — upload your Ijazah images to display verified badges to students:`}
                      </p>
                    ) : null}
                    <FileBox
                      id="ijazat"
                      label={
                        isRTL
                          ? 'صور الإجازات القرآنية (اختياري — تظهر صورها الموثّقة للطلاب في ملفك بعد الاعتماد)'
                          : 'Quran Ijazah Certificate Images (Optional — verified images appear in your public profile)'
                      }
                      hint={
                        isRTL
                          ? 'JPG أو PNG لعرضها للطلاب في ملفك (أو PDF لمراجعة الإدارة)'
                          : 'JPG or PNG to display to students (or PDF for Admin review)'
                      }
                      accept=".jpg,.jpeg,.jfif,.png,.pdf,image/jpeg,image/png,application/pdf"
                      allowedMimeTypes={['image/jpeg', 'image/png', 'application/pdf']}
                      allowedExtensions={['.jpg', '.jpeg', '.jfif', '.png', '.pdf']}
                      maxBytes={25 * 1024 * 1024}
                      multiple
                      files={f.files.ijazat}
                      onChange={(selectedFiles) => f.setFile('ijazat', selectedFiles)}
                    />
                  </div>

                  <div className="border-t border-[var(--wn-border)] pt-4">
                    <button
                      type="button"
                      onClick={() => setShowOptionalUploads((open) => !open)}
                      aria-expanded={showOptionalUploads}
                      className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-4 py-3 text-start hover:border-[var(--wn-emerald)] transition"
                    >
                      <div>
                        <strong className="block text-sm text-[var(--wn-heading)]">
                          {isRTL
                            ? 'مرفقات إضافية اختيارية للإدارة فقط (البطاقة الشخصية، شهادة التخرج، أو فيديوهات إضافية)'
                            : 'Optional Extra Attachments for Admin Only (ID Card, Graduation Cert, or Extra Videos)'}
                        </strong>
                        <small className="block text-xs text-[var(--wn-text-secondary)] mt-0.5">
                          {isRTL
                            ? 'يمكنك تخطي هذا القسم تماماً والانتقال للخطوة التالية، أو رفع أي مرفق متاح لديك الآن لتسريع القبول.'
                            : 'You can skip this section completely and proceed, or upload any optional documents now.'}
                        </small>
                      </div>
                      {showOptionalUploads ? (
                        <ChevronUp size={18} className="shrink-0 text-[var(--wn-emerald)]" aria-hidden="true" />
                      ) : (
                        <ChevronDown size={18} className="shrink-0 text-[var(--wn-emerald)]" aria-hidden="true" />
                      )}
                    </button>

                    {showOptionalUploads && (
                      <div className="mt-4 space-y-4 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4">
                        <FileBox
                          id="idCardFront"
                          label={isRTL ? 'وجه البطاقة الشخصية (اختياري)' : 'ID Card Front (Optional)'}
                          hint={s4.imageHint || 'JPG أو PNG فقط — محفوظة بسرية تامة للإدارة فقط'}
                          accept=".jpg,.jpeg,.jfif,.png,image/jpeg,image/png"
                          allowedMimeTypes={['image/jpeg', 'image/png']}
                          allowedExtensions={['.jpg', '.jpeg', '.jfif', '.png']}
                          maxBytes={25 * 1024 * 1024}
                          captureKind="image"
                          file={f.files.idCardFront}
                          onChange={(file) => f.setFile('idCardFront', file)}
                        />

                        <FileBox
                          id="idCardBack"
                          label={isRTL ? 'ظهر البطاقة الشخصية (اختياري)' : 'ID Card Back (Optional)'}
                          hint={s4.imageHint || 'JPG أو PNG فقط'}
                          accept=".jpg,.jpeg,.jfif,.png,image/jpeg,image/png"
                          allowedMimeTypes={['image/jpeg', 'image/png']}
                          allowedExtensions={['.jpg', '.jpeg', '.jfif', '.png']}
                          maxBytes={25 * 1024 * 1024}
                          captureKind="image"
                          file={f.files.idCardBack}
                          onChange={(file) => f.setFile('idCardBack', file)}
                        />

                        <FileBox
                          id="gradCert"
                          label={isRTL ? 'شهادة التخرج (اختياري)' : 'Graduation Certificate (Optional)'}
                          hint="JPG / PNG / PDF"
                          accept=".jpg,.jpeg,.jfif,.png,.pdf,image/jpeg,image/png,application/pdf"
                          allowedMimeTypes={['image/jpeg', 'image/png', 'application/pdf']}
                          allowedExtensions={['.jpg', '.jpeg', '.jfif', '.png', '.pdf']}
                          maxBytes={25 * 1024 * 1024}
                          captureKind="image"
                          file={f.files.graduationCertificate}
                          onChange={(file) => f.setFile('graduationCertificate', file)}
                        />

                        <FileBox
                          id="tajweed"
                          label={isRTL ? 'شهادات التجويد (اختياري)' : 'Tajweed Certificates (Optional)'}
                          hint="JPG / PNG / PDF"
                          accept=".jpg,.jpeg,.jfif,.png,.pdf,image/jpeg,image/png,application/pdf"
                          allowedMimeTypes={['image/jpeg', 'image/png', 'application/pdf']}
                          allowedExtensions={['.jpg', '.jpeg', '.jfif', '.png', '.pdf']}
                          maxBytes={25 * 1024 * 1024}
                          multiple
                          files={f.files.tajweedCertificates}
                          onChange={(selectedFiles) => f.setFile('tajweedCertificates', selectedFiles)}
                        />

                        <FileBox
                          id="introVid"
                          label={isRTL ? 'فيديو تعريفي قصير منفصل (اختياري)' : 'Separate Short Intro Video (Optional)'}
                          hint={s4.videoHint || 'MP4 أو WebM أو MOV — الحد الأقصى 100 MB'}
                          accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime"
                          allowedMimeTypes={['video/mp4', 'video/webm', 'video/quicktime']}
                          allowedExtensions={['.mp4', '.webm', '.mov']}
                          maxBytes={100 * 1024 * 1024}
                          captureKind="video"
                          file={f.files.introductionVideo}
                          onChange={(file) => f.setFile('introductionVideo', file)}
                        />

                        <FileBox
                          id="methodVid"
                          label={isRTL ? 'فيديو طريقة التدريس (اختياري)' : 'Teaching Method Demo Video (Optional)'}
                          hint={s4.videoHint || 'MP4 أو WebM أو MOV — الحد الأقصى 100 MB'}
                          accept=".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime"
                          allowedMimeTypes={['video/mp4', 'video/webm', 'video/quicktime']}
                          allowedExtensions={['.mp4', '.webm', '.mov']}
                          maxBytes={100 * 1024 * 1024}
                          captureKind="video"
                          file={f.files.teachingMethodVideo}
                          onChange={(file) => f.setFile('teachingMethodVideo', file)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {f.step === 4 && (
                <div className="space-y-5">
                  {f.emailVerified && f.verifiedEmail === String(f.credentials?.email || '').trim().toLowerCase() ? (
                    <div className="space-y-3">
                      <div className="flex gap-2 p-3.5 bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] rounded-xl text-sm text-[var(--wn-badge-emerald-text)]">
                        <CheckCircle2 size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          {s3.verifiedNotice || 'تم تأكيد البريد وسيُستخدم للحساب والإشعارات:'}{' '}
                          <strong dir="ltr">{f.verifiedEmail}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={f.resetVerification}
                        className="text-sm text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] w-full min-h-11 inline-flex items-center justify-center"
                      >
                        {s2.changeEmailBtn || 'تغيير البريد أو إعادة الإرسال'}
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex gap-2 p-3 bg-[var(--wn-surface-mint)] border border-[var(--wn-border-mint)] rounded-xl text-sm text-[var(--wn-badge-emerald-text)]">
                        <Mail size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{s2.infoNotice || 'سنرسل كود تحقق من 6 أرقام إلى بريدك الإلكتروني. الكود صالح لمدة 10 دقائق.'}</span>
                      </div>
                      <Field htmlFor="reg-email" label={s2.emailLabel || 'البريد الإلكتروني *'}>
                        <div className="relative">
                          <Mail
                            className="absolute start-3 top-1/2 -translate-y-1/2 text-[var(--wn-text-tertiary)] pointer-events-none"
                            size={18}
                            aria-hidden="true"
                          />
                          <input
                            id="reg-email"
                            type="email"
                            dir="ltr"
                            className={`${inputCls} ps-10`}
                            value={f.credentials.email}
                            disabled={f.isCodeSent || f.sendingCode}
                            onChange={(e) => f.setCredentials((p) => ({ ...p, email: e.target.value }))}
                            placeholder={s2.emailPlaceholder || 'name@example.com'}
                          />
                        </div>
                      </Field>
                      {!f.isCodeSent ? (
                        <button
                          type="button"
                          onClick={f.sendCode}
                          disabled={f.sendingCode}
                          className="btn-primary w-full min-h-11 inline-flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          {f.sendingCode && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                          <span>{f.sendingCode ? (s2.sendingCodeBtn || 'جاري إرسال الكود…') : (s2.sendCodeBtn || 'إرسال كود التحقق إلى البريد')}</span>
                        </button>
                      ) : (
                        <div className="space-y-3">
                          <p className="text-sm text-[var(--wn-text-secondary)] text-center">
                            {s2.codeSentTo || 'تم إرسال الكود إلى'} <strong dir="ltr">{f.credentials.email}</strong>
                          </p>
                          <label htmlFor="reg-otp" className="sr-only">
                            {s2.otpLabel || 'كود التحقق المكون من 6 أرقام'}
                          </label>
                          <input
                            id="reg-otp"
                            dir="ltr"
                            className={`${inputCls} text-center text-2xl tracking-[0.5em]`}
                            placeholder={s2.otpPlaceholder || '000000'}
                            aria-label={s2.otpLabel || 'كود التحقق المكون من 6 أرقام'}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={f.verificationCode}
                            onChange={(e) => f.setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          />
                          <button
                            type="button"
                            onClick={f.verifyCode}
                            disabled={f.verifyingCode}
                            className="btn-primary w-full min-h-11 inline-flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            {f.verifyingCode && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                            <span>{f.verifyingCode ? (s2.verifyingCodeBtn || 'جاري التحقق…') : (s2.verifyCodeBtn || 'تأكيد البريد')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={f.resetVerification}
                            disabled={f.verifyingCode}
                            className="text-sm text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] w-full min-h-11 inline-flex items-center justify-center"
                          >
                            {s2.changeEmailBtn || 'تغيير البريد أو إعادة الإرسال'}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {f.step === 5 && (
                <div className="space-y-5">
                  <div className="grid sm:grid-cols-2 gap-4 text-sm">
                    <ReviewBlock
                      title={isRTL ? 'بيانات الإدارة (سرّية لا تظهر للطلاب)' : 'Admin-Only Details (Private)'}
                      editLabel={isRTL ? 'تعديل' : 'Edit'}
                      onEdit={() => f.setStep(1)}
                      items={[
                        f.formData.personalInfo.fullName,
                        f.formData.personalInfo.gender === 'female'
                          ? (s5.genderFemaleSummary || 'معلمة (قسم السيدات والفتيات)')
                          : (s5.genderMaleSummary || 'معلم (قسم الرجال والبنين)'),
                        formatMsg(s5.ageLine || 'السن: {age}', { age: f.formData.personalInfo.age }),
                        `${f.formData.personalInfo.city || ''} — ${countryLabel(f.formData.personalInfo.country, tr)}`,
                        f.formData.personalInfo.phone,
                        f.formData.academicInfo.university,
                        formatMsg(s5.graduationLine || 'تخرج {year}', { year: f.formData.academicInfo.graduationYear }),
                      ]}
                    />
                    <ReviewBlock
                      title={isRTL ? 'النبذة والإجازات (تظهر للطلاب بعد الاعتماد)' : 'Student-Facing Bio & Ijazat'}
                      editLabel={isRTL ? 'تعديل' : 'Edit'}
                      onEdit={() => f.setStep(1)}
                      items={[
                        f.formData.bio?.trim()
                          ? f.formData.bio.trim()
                          : (isRTL ? 'لم تُكتب نبذة بعد (يمكن إضافتها لاحقاً من حسابك)' : 'No bio yet (can be added later from your dashboard)'),
                        formatMsg(isRTL ? 'الخبرة: {years} سنوات' : 'Experience: {years} years', {
                          years: f.formData.quranInfo?.teachingExperience || 0,
                        }),
                        selectedIjazatLabels.length > 0
                          ? (isRTL ? `الإجازات: ${selectedIjazatLabels.join('، ')}` : `Ijazat: ${selectedIjazatLabels.join(', ')}`)
                          : (isRTL ? 'الإجازات: لا يوجد حالياً' : 'Ijazat: None currently'),
                      ]}
                    />
                    <ReviewBlock
                      title={s5.accountBlock || 'الحساب'}
                      editLabel={!f.authenticatedTeacher ? (isRTL ? 'تعديل' : 'Edit') : ''}
                      onEdit={!f.authenticatedTeacher ? () => f.setStep(2) : undefined}
                      items={[
                        (f.credentials?.email && !String(f.credentials.email).endsWith('@phone.wahywanamaa.local'))
                          ? f.credentials.email
                          : null,
                        f.formData.personalInfo.phone
                          ? (isRTL ? `الدخول بالهاتف: ${f.formData.personalInfo.phone}` : `Phone login: ${f.formData.personalInfo.phone}`)
                          : null,
                      ]}
                    />
                    <ReviewBlock
                      title={s5.filesBlock || 'الملفات'}
                      editLabel={isRTL ? 'تعديل' : 'Edit'}
                      onEdit={() => f.setStep(3)}
                      items={[
                        f.files.profilePhoto
                          ? (s5.photoOk || '✓ صورة شخصية مرفوعة')
                          : (isRTL ? '✓ صورة الملف: شعار أكاديمية وَحْيٌ وَنَمَاء تلقائياً' : '✓ Avatar: Official Academy Logo (automatic)'),
                        f.files.recitationVideos?.length
                          ? formatMsg(isRTL ? '✓ {count} نموذج تلاوة وتعريف' : '✓ {count} recitation sample(s)', { count: f.files.recitationVideos.length })
                          : (s5.reciteVidMissing || '✗ نموذج التلاوة'),
                        f.files.idCardFront ? (isRTL ? '✓ وجه البطاقة (اختياري)' : '✓ ID Front (Optional)') : null,
                        f.files.idCardBack ? (s5.idBackOk || '✓ ظهر البطاقة (اختياري)') : null,
                        f.files.graduationCertificate ? (s5.gradCertOk || '✓ شهادة التخرج (اختياري)') : null,
                        f.files.tajweedCertificates?.length
                          ? formatMsg(s5.tajweedCertOk || '✓ شهادات تجويد: {count}', { count: f.files.tajweedCertificates.length })
                          : null,
                        f.files.ijazat?.length
                          ? formatMsg(s5.ijazatOk || '✓ صور الإجازات: {count}', { count: f.files.ijazat.length })
                          : null,
                        f.files.introductionVideo ? (s5.introVidOk || '✓ فيديو تعريفي منفصل (اختياري)') : null,
                        f.files.teachingMethodVideo ? (s5.methodVidOk || '✓ فيديو طريقة التدريس (اختياري)') : null,
                      ]}
                    />
                  </div>
                  <div className="flex items-start gap-2 p-3 bg-[var(--wn-gold-soft)] border border-[var(--wn-gold)]/35 rounded-xl text-sm text-[var(--wn-badge-gold-text)]">
                    <Shield size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{s5.consentNotice || 'بالضغط على إرسال، أنت توافق على مراجعة بياناتك من قبل إدارة الأكاديمية'}</span>
                  </div>
                  {f.submitting && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 text-sm text-[var(--wn-badge-emerald-text)]"
                    >
                      {f.uploadProgress?.saving ? (
                        <p>{s5.uploadingSaving || 'اكتمل رفع الملفات، جاري حفظ الطلب...'}</p>
                      ) : (
                        <>
                          <p>
                            {formatMsg(s5.uploadingLabel || 'جاري رفع: {label}', {
                              label: f.uploadProgress?.label || s5.uploadingPreparing || 'تجهيز الملفات',
                            })}
                          </p>
                          <p className="mt-1">
                            {formatMsg(s5.uploadingCount || 'الملفات المكتملة: {completed} من {total}', {
                              completed: f.uploadProgress?.completed || 0,
                              total: f.uploadProgress?.total || '—',
                            })}
                          </p>
                          <progress
                            className="mt-2 w-full"
                            max={100}
                            value={f.uploadProgress?.percentage || 0}
                            aria-label={s5.progressAria || 'نسبة رفع الملف الحالي'}
                          />
                          <p>
                            {formatMsg(s5.uploadingPct || '{pct}% — اترك الصفحة مفتوحة حتى يكتمل الإرسال.', {
                              pct: f.uploadProgress?.percentage || 0,
                            })}
                          </p>
                        </>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={f.submit}
                    disabled={f.submitting}
                    className="btn-primary w-full min-h-[44px] py-4 text-base inline-flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {f.submitting && <Loader2 size={18} className="animate-spin" aria-hidden="true" />}
                    <span>{f.submitting ? (s5.submittingBtn || 'جاري الإرسال…') : (s5.submitBtn || 'إرسال الطلب للمراجعة')}</span>
                  </button>
                </div>
              )}

              {f.step < 5 && (
                <div className="flex flex-wrap justify-between gap-3 mt-8 pt-6 border-t border-[var(--wn-border)]">
                  <button
                    type="button"
                    onClick={f.prev}
                    disabled={f.step === 1}
                    className="btn-secondary min-h-[44px] disabled:opacity-40"
                  >
                    <PrevIcon size={18} aria-hidden="true" /> {nav.prev || 'السابق'}
                  </button>
                  <button type="button" onClick={f.next} className="btn-primary min-h-[44px]">
                    {nav.next || 'التالي'} <NextIcon size={18} aria-hidden="true" />
                  </button>
                </div>
              )}
              {f.step === 5 && (
                <button
                  type="button"
                  onClick={f.prev}
                  disabled={f.submitting}
                  className="btn-secondary min-h-[44px] mt-4 disabled:opacity-50"
                >
                  <PrevIcon size={18} aria-hidden="true" /> {s5.editDataBtn || 'تعديل البيانات'}
                </button>
              )}
            </motion.div>
          </AnimatePresence>

          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 mt-6 text-xs text-[var(--wn-text-secondary)]">
            <span className="flex items-center gap-1"><Clock size={14} aria-hidden="true" /> {hdr.durationHint || '~8 دقائق'}</span>
            <span className="flex items-center gap-1"><Shield size={14} aria-hidden="true" /> {hdr.privacyHint || 'بياناتك مخصصة للمراجعة'}</span>
          </div>
        </div>
      </div>
      <GlobalFooter />
    </>
  );
}

function Field({ label, htmlFor, children }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-[var(--wn-text-primary)] mb-1.5">
        {label}
      </label>
      {children}
    </div>
  );
}

function ReviewBlock({ title, items, onEdit, editLabel }) {
  return (
    <div className="bg-[var(--wn-surface-soft)] rounded-xl p-4 border border-[var(--wn-border)]">
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="m-0 font-bold text-[var(--wn-heading)]">{title}</p>
        {onEdit && editLabel ? (
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1 text-xs font-bold text-[var(--wn-emerald)] hover:underline"
          >
            <Edit3 size={12} aria-hidden="true" />
            <span>{editLabel}</span>
          </button>
        ) : null}
      </div>
      {items.filter(Boolean).map((item, i) => (
        <p key={i} className="text-[var(--wn-text-secondary)]">{item}</p>
      ))}
    </div>
  );
}
