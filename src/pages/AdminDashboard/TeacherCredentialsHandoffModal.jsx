import { useEffect, useState } from 'react';
import {
  Check, CheckCircle2, Clock3, Copy, ExternalLink, Eye, EyeOff, KeyRound,
  Loader2, Mail, MessageCircle, ShieldCheck, Sparkles, UserCheck,
} from 'lucide-react';
import Modal from '../../components/shared/Modal';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import api from '../../lib/api';

function buildUpdatedWhatsappLink(phone = '', message = '') {
  const digits = String(phone || '').replace(/\D/g, '');
  let normalized = digits;
  if (normalized.startsWith('01') && normalized.length === 11) normalized = `2${normalized}`;
  if (normalized.startsWith('05') && normalized.length === 10) normalized = `966${normalized.slice(1)}`;
  if (!normalized) return '';
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

export default function TeacherCredentialsHandoffModal({
  open,
  onClose,
  teacherId,
  credentialsCard,
  delivery,
  gate,
  onOpenDossier,
  onTeacherApproved,
}) {
  const { isRTL } = useI18n();
  const toast = useToast();

  const [showPassword, setShowPassword] = useState(true);
  const [copiedKey, setCopiedKey] = useState('');
  const [approvingNow, setApprovingNow] = useState(false);
  const [approvedLocal, setApprovedLocal] = useState(Boolean(credentialsCard?.isApproved));

  useEffect(() => {
    setApprovedLocal(Boolean(credentialsCard?.isApproved));
    setShowPassword(true);
    setCopiedKey('');
  }, [credentialsCard, open]);

  if (!open || !credentialsCard) return null;

  const effectiveApproved = approvedLocal || Boolean(credentialsCard.isApproved);
  const requiredMissing = (gate?.items || []).filter((item) => item.requiredForTeacher && !item.available);
  const canOneClickApprove = Boolean(teacherId && !effectiveApproved);

  const effectiveMessage = effectiveApproved && !credentialsCard.isApproved
    ? String(credentialsCard.whatsappMessage || '').replace(
        '⏳ *حالة الحساب:* جارٍ المراجعة النهائية والتفعيل من الإدارة، وستصلكم رسالة فور جاهزية الدخول.',
        '✅ *حالة الحساب:* مفعّل وجاهز لتسجيل الدخول الآن.'
      )
    : String(credentialsCard.whatsappMessage || '');

  const effectiveWhatsappLink = effectiveApproved && !credentialsCard.isApproved
    ? buildUpdatedWhatsappLink(credentialsCard.phone, effectiveMessage)
    : (credentialsCard.whatsappLink || buildUpdatedWhatsappLink(credentialsCard.phone, effectiveMessage));

  const copyValue = async (key, text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(String(text));
      setCopiedKey(key);
      toast.success(isRTL ? 'تم النسخ بنجاح' : 'Copied to clipboard');
      setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 2000);
    } catch {
      toast.error(isRTL ? 'تعذّر النسخ تلقائياً' : 'Copy failed');
    }
  };

  const handleOneClickApprove = async () => {
    if (!teacherId || approvingNow) return;
    setApprovingNow(true);
    try {
      const approvableKeys = (gate?.items || [])
        .filter((item) => item.available && item.status !== 'approved')
        .map((item) => item.key);
      if (approvableKeys.length > 0) {
        await api.put(
          `/api/teachers/admin/${teacherId}/review-checklist-bulk`,
          { keys: approvableKeys, status: 'approved' },
          { auth: true }
        );
      }
      await api.put(
        `/api/teachers/admin/${teacherId}/review`,
        {
          action: 'approve',
          adminDirectOverride: true,
          note: 'تم إنشاء الملف واعتماده وتفعيله مباشرةً بصلاحية الإدارة الكاملة.',
        },
        { auth: true }
      );
      setApprovedLocal(true);
      toast.success(
        isRTL
          ? 'تم اعتماد وتفعيل حساب المعلم بنجاح! يمكنه تسجيل الدخول الآن فوراً.'
          : 'Teacher account approved and activated!'
      );
      await onTeacherApproved?.(teacherId);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر الاعتماد المباشر — افتح ملف 360 لاستكمال البنود' : 'Direct approval failed'));
    } finally {
      setApprovingNow(false);
    }
  };

  const waDelivery = delivery?.whatsapp || {};
  const emailDelivery = delivery?.email || {};

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      maxWidth="680px"
      title={isRTL ? 'بيانات دخول المعلّم جاهزة للتسليم' : 'Teacher Login Credentials Ready'}
    >
      <div className="space-y-4">
        <p className="text-xs text-[var(--wn-text-secondary)] -mt-1">
          {isRTL
            ? `بطاقة تسليم فورية لحساب: ${credentialsCard.teacherName || ''}`
            : `Instant login handoff card for ${credentialsCard.teacherName || ''}`}
        </p>
        {/* Account activation status banner */}
        <div
          className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
            effectiveApproved
              ? 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]'
              : 'border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {effectiveApproved ? (
              <CheckCircle2 size={19} className="shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <Clock3 size={19} className="shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="text-xs leading-relaxed">
              <strong className="block text-sm">
                {effectiveApproved
                  ? (isRTL ? 'الحساب مفعّل وجاهز لتسجيل الدخول الآن' : 'Account is Approved & Ready to Sign In')
                  : (isRTL ? 'الحساب بانتظار الاعتماد النهائي قبل أول دخول' : 'Account Pending Approval Before First Login')}
              </strong>
              {!effectiveApproved ? (
                <p className="mt-0.5 opacity-90">
                  {requiredMissing.length === 0
                    ? (isRTL
                      ? 'جميع المتطلبات الإلزامية مكتملة — يمكنك اعتماده الآن بضغطة واحدة ليدخل المعلم فور استلام كلمة السر.'
                      : 'All required checklist items are ready — approve in one click so the teacher can sign in right away.')
                    : (isRTL
                      ? `بصلاحية الإدارة الكاملة يمكنك اعتماد وتفعيل الحساب الآن بضغطة واحدة (ويمكنك استكمال: ${requiredMissing.map((i) => i.label).join('، ')} لاحقاً).`
                      : `You can approve & activate immediately via full admin authority (${requiredMissing.map((i) => i.label).join(', ')} can be added later).`)}
                </p>
              ) : null}
            </div>
          </div>

          {canOneClickApprove ? (
            <button
              type="button"
              onClick={handleOneClickApprove}
              disabled={approvingNow}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
            >
              {approvingNow ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <UserCheck size={15} aria-hidden="true" />}
              <span>{isRTL ? 'اعتماد وتفعيل الحساب الآن' : 'Approve & Activate Now'}</span>
            </button>
          ) : null}
        </div>

        {/* Auto-delivery telemetry */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)]">
              <MessageCircle size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{isRTL ? 'الإرسال التلقائي (واتساب)' : 'Auto WhatsApp'}</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                waDelivery.sent
                  ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]'
                  : 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
              }`}
            >
              {waDelivery.sent
                ? (isRTL ? 'تم الإرسال تلقائياً ✓' : 'Sent Automatically ✓')
                : (isRTL ? 'جاهز بضغطة زر بالأسفل' : 'Use 1-Click Button Below')}
            </span>
          </div>

          <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)]">
              <Mail size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{isRTL ? 'الإرسال التلقائي (البريد)' : 'Auto Email'}</span>
            </span>
            <span
              className={`px-2 py-0.5 rounded-full font-bold text-[11px] ${
                emailDelivery.sent
                  ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]'
                  : 'bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)]'
              }`}
            >
              {emailDelivery.sent
                ? (isRTL ? 'تم الإرسال تلقائياً ✓' : 'Sent Automatically ✓')
                : credentialsCard.email
                  ? (isRTL ? 'لم يُرسل تلقائياً' : 'Not sent')
                  : (isRTL ? 'لا يوجد بريد' : 'No email')}
            </span>
          </div>
        </div>

        {/* Credentials fields */}
        <div className="rounded-2xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--wn-heading)]">
            <KeyRound size={15} className="text-[var(--wn-gold)]" aria-hidden="true" />
            <span>{isRTL ? 'بيانات تسجيل الدخول (تُعرض هذه المرة فقط)' : 'Sign-In Credentials (shown once)'}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {credentialsCard.username ? (
              <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
                <span className="block text-[11px] text-[var(--wn-text-secondary)] font-semibold mb-1">
                  {isRTL ? 'اسم المستخدم' : 'Username'}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <code dir="ltr" className="text-sm font-extrabold text-[var(--wn-heading)] truncate">
                    {credentialsCard.username}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('username', credentialsCard.username)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1"
                  >
                    {copiedKey === 'username' ? <Check size={13} /> : <Copy size={13} />}
                    <span>{isRTL ? 'نسخ' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            ) : null}

            {credentialsCard.phone ? (
              <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
                <span className="block text-[11px] text-[var(--wn-text-secondary)] font-semibold mb-1">
                  {isRTL ? 'رقم الهاتف (يصلح للدخول أيضاً)' : 'Phone (also works for login)'}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <code dir="ltr" className="text-sm font-extrabold text-[var(--wn-heading)] truncate">
                    {credentialsCard.phone}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('phone', credentialsCard.phone)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1"
                  >
                    {copiedKey === 'phone' ? <Check size={13} /> : <Copy size={13} />}
                    <span>{isRTL ? 'نسخ' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            ) : null}

            {credentialsCard.email ? (
              <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
                <span className="block text-[11px] text-[var(--wn-text-secondary)] font-semibold mb-1">
                  {isRTL ? 'البريد الإلكتروني' : 'Email'}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <code dir="ltr" className="text-xs font-bold text-[var(--wn-heading)] truncate">
                    {credentialsCard.email}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue('email', credentialsCard.email)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1"
                  >
                    {copiedKey === 'email' ? <Check size={13} /> : <Copy size={13} />}
                    <span>{isRTL ? 'نسخ' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            ) : null}

            {credentialsCard.temporaryPassword ? (
              <div className="rounded-xl border border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)]/50 p-3">
                <span className="block text-[11px] text-[var(--wn-badge-gold-text)] font-bold mb-1">
                  {isRTL ? 'كلمة المرور' : 'Password'}
                </span>
                <div className="flex items-center justify-between gap-2">
                  <code dir="ltr" className="text-sm font-extrabold text-[var(--wn-heading)] tracking-wide">
                    {showPassword ? credentialsCard.temporaryPassword : '••••••••••'}
                  </code>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="min-h-[34px] px-2 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)]"
                    >
                      {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyValue('password', credentialsCard.temporaryPassword)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1"
                    >
                      {copiedKey === 'password' ? <Check size={13} /> : <Copy size={13} />}
                      <span>{isRTL ? 'نسخ' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <div className="pt-1 text-[11px] text-[var(--wn-text-secondary)] flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
            <span>
              {isRTL
                ? 'لا تُحفظ كلمة المرور كنص صريح في قاعدة البيانات. يمكنك لاحقاً توليد كلمة مرور جديدة وإرسالها في أي وقت من ملف المعلم 360.'
                : 'Passwords are never stored in plaintext. You can rotate and re-send credentials anytime from Teacher 360.'}
            </span>
          </div>
        </div>

        {/* Message preview */}
        <details className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs">
          <summary className="cursor-pointer font-bold text-[var(--wn-heading)] select-none">
            {isRTL ? 'معاينة نص رسالة الترحيب المنسّقة' : 'Preview formatted welcome message'}
          </summary>
          <pre className="mt-2.5 whitespace-pre-wrap font-sans text-xs leading-relaxed text-[var(--wn-text-primary)] bg-[var(--wn-surface)] rounded-lg p-3 border border-[var(--wn-border)]">
            {effectiveMessage}
          </pre>
        </details>

        {/* Primary actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--wn-border)]">
          <div className="flex flex-wrap items-center gap-2">
            {effectiveWhatsappLink ? (
              <a
                href={effectiveWhatsappLink}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-2"
              >
                <MessageCircle size={16} aria-hidden="true" />
                <span>{isRTL ? 'فتح وإرسال عبر واتساب الآن' : 'Send via WhatsApp Now'}</span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            ) : null}

            <button
              type="button"
              onClick={() => copyValue('fullMessage', effectiveMessage)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] hover:bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] text-xs font-bold inline-flex items-center gap-1.5"
            >
              {copiedKey === 'fullMessage' ? <Check size={15} /> : <Copy size={15} />}
              <span>{isRTL ? 'نسخ الرسالة كاملة' : 'Copy Full Message'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {teacherId && typeof onOpenDossier === 'function' ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDossier(teacherId);
                }}
                className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{isRTL ? 'فتح ملف المعلم 360' : 'Open Teacher 360'}</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--wn-surface-sunken)] text-[var(--wn-text-primary)] text-xs font-bold"
            >
              {isRTL ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
