import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Link2, Loader2, RefreshCw, ShieldCheck, UserRound, XCircle } from 'lucide-react';
import EmptyState from '../../components/shared/EmptyState';
import Modal from '../../components/shared/Modal';
import Skeleton from '../../components/shared/Skeleton';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import { resolveIntlLocale } from '../../lib/locale';
import api from '../../lib/api';
import { formatMsg } from './adminFormat';

/**
 * OPS-02: approving a guardian link writes parental consent onto a child's account.
 * That must never be a single unconfirmed click, and the admin must state the reason
 * and how the guardian's consent was actually verified.
 */
const REASON_MIN_LENGTH = 10;

const VERIFICATION_METHODS = [
  { id: 'phone_call_confirmation', ar: 'مكالمة هاتفية مع ولي الأمر', en: 'Phone call with the guardian' },
  { id: 'in_person_meeting', ar: 'مقابلة حضورية', en: 'In-person meeting' },
  { id: 'offline_document', ar: 'مستند موقّع من ولي الأمر', en: 'Signed guardian document' },
  { id: 'guardian_portal_acceptance', ar: 'قبول موثّق عبر حساب ولي الأمر', en: 'Verified guardian portal acceptance' },
];

export default function AdminGuardianLinksPanel({ onOpenStudent }) {
  const { locale, isRTL, t } = useI18n();
  const toast = useToast();
  const gl = t.adminPortal.people.guardianLinks;
  const dash = t.adminPortal.common.dash;
  const intlLocale = resolveIntlLocale(locale);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('pending');
  const [busyId, setBusyId] = useState('');
  const [actionState, setActionState] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const endpoint = statusFilter === 'pending'
        ? '/api/admin/people/guardian-links?status=pending'
        : '/api/admin/people/guardian-links?status=' + encodeURIComponent(statusFilter);
      const result = await api.get(endpoint, { auth: true });
      setItems(result.invitations || []);
    } catch (err) {
      setError(err.message || gl.loadError);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, gl.loadError]);

  useEffect(() => { load(); }, [load]);

  const openAction = (invitation, action) => {
    setActionState({
      invitation,
      action,
      reason: '',
      guardianEmail: '',
      consentConfirmed: false,
      verificationMethod: VERIFICATION_METHODS[0].id,
      error: '',
      needsEmail: false,
    });
  };

  const submitAction = async () => {
    if (!actionState || busyId) return;
    const { invitation, action } = actionState;
    const reason = String(actionState.reason || '').trim();

    if (reason.length < REASON_MIN_LENGTH) {
      setActionState((prev) => (prev ? {
        ...prev,
        error: isRTL
          ? `سبب الإجراء إلزامي ولا يقل عن ${REASON_MIN_LENGTH} أحرف.`
          : `A reason of at least ${REASON_MIN_LENGTH} characters is required.`,
      } : prev));
      return;
    }

    if (action === 'approve' && !actionState.consentConfirmed) {
      setActionState((prev) => (prev ? {
        ...prev,
        error: isRTL
          ? 'يجب تأكيد أن موافقة ولي الأمر تم التحقق منها فعلياً قبل الاعتماد.'
          : 'You must confirm the guardian consent was actually verified before approving.',
      } : prev));
      return;
    }

    setBusyId(invitation._id);
    setActionState((prev) => (prev ? { ...prev, error: '' } : prev));
    try {
      const payload = { action, reason };
      if (action === 'approve') {
        payload.guardianConsentConfirmed = true;
        payload.verificationMethod = actionState.verificationMethod;
        const email = String(actionState.guardianEmail || '').trim();
        if (email) payload.guardianEmail = email;
      }

      await api.post(
        `/api/admin/people/guardian-links/${encodeURIComponent(invitation._id)}/action`,
        payload,
        { auth: true }
      );

      toast.success(
        action === 'approve'
          ? (isRTL ? 'تم ربط ولي الأمر بالطالب مع تسجيل سبب التحقق' : 'Guardian linked, with the verification reason recorded')
          : (isRTL ? 'تم إلغاء دعوة الربط المعلقة' : 'Guardian link invitation cancelled')
      );
      setActionState(null);
      await load();
    } catch (err) {
      if (action === 'approve' && err?.code === 'GUARDIAN_ACCOUNT_NOT_FOUND') {
        setActionState((prev) => (prev ? {
          ...prev,
          needsEmail: true,
          error: err.message || (isRTL ? 'لا يوجد حساب ولي أمر مطابق. أدخل بريده المسجل.' : 'No matching guardian account. Enter the registered email.'),
        } : prev));
      } else {
        setActionState((prev) => (prev ? { ...prev, error: err.message || gl.loadError } : prev));
      }
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="wn-admin-guardian-links">
      <header>
        <div>
          <span>{gl.eyebrow}</span>
          <h3><Link2 size={18} aria-hidden="true" /> {gl.title}</h3>
          <p>{gl.desc}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={gl.filterAria}
            className="min-h-[44px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 text-xs bg-[var(--wn-surface)] text-[var(--wn-text-primary)] font-semibold"
          >
            <option value="pending">{gl.statuses.pending}</option>
            <option value="accepted">{gl.statuses.accepted}</option>
            <option value="rejected">{gl.statuses.rejected}</option>
            <option value="expired">{gl.statuses.expired}</option>
            <option value="all">{gl.statuses.all}</option>
          </select>
          <button type="button" onClick={load} disabled={loading} className="min-h-[44px]">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" /> {gl.refresh}
          </button>
        </div>
      </header>

      {loading ? (
        <div className="space-y-2 p-2" role="status" aria-label={gl.loading}>
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      ) : error ? (
        <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle size={18} aria-hidden="true" />
            <span className="text-sm font-semibold">{error}</span>
          </div>
          <button type="button" onClick={load} className="wn-btn wn-btn--secondary min-h-[44px]">
            {t.adminPortal.common.retry}
          </button>
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={gl.empty} />
      ) : (
        <div className="wn-admin-guardian-links__list">
          {items.map((item) => {
            const isBusy = busyId === item._id;
            return (
              <article key={item._id} className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="wn-admin-guardian-links__icon"><UserRound size={17} aria-hidden="true" /></span>
                  <div>
                    <strong>{item.student?.name || gl.studentFallback}</strong>
                    <small>{item.student?.email || dash} · {gl.relations[item.relationship] || item.relationship}</small>
                  </div>
                </div>
                <div>
                  <strong>{item.phoneMasked || dash}</strong>
                  <small>{formatMsg(gl.expiresPrefix, { date: new Date(item.expiresAt).toLocaleDateString(intlLocale) })}</small>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {item.status === 'pending' ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openAction(item, 'approve')}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={13} aria-hidden="true" />}
                        <span>{isRTL ? 'اعتماد الربط' : 'Approve Link'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openAction(item, 'cancel')}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] text-xs font-bold inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <XCircle size={13} aria-hidden="true" />
                        <span>{isRTL ? 'إلغاء' : 'Cancel'}</span>
                      </button>
                    </>
                  ) : null}
                  <button type="button" onClick={() => onOpenStudent?.(item.student?._id)} className="min-h-[40px]">
                    {gl.openStudent360}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(actionState)}
        onClose={() => { if (!busyId) setActionState(null); }}
        title={
          actionState?.action === 'approve'
            ? (isRTL ? 'تأكيد ربط ولي الأمر بالطالب' : 'Confirm Guardian Link')
            : (isRTL ? 'تأكيد إلغاء دعوة الربط' : 'Confirm Link Cancellation')
        }
        disableClose={Boolean(busyId)}
      >
        {actionState ? (
          <form
            onSubmit={(e) => { e.preventDefault(); submitAction(); }}
            className="space-y-4 text-sm"
          >
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3 text-xs space-y-1">
              <p>
                <span className="text-[var(--wn-text-tertiary)]">{isRTL ? 'الطالب: ' : 'Student: '}</span>
                <strong className="text-[var(--wn-heading)]">{actionState.invitation.student?.name || gl.studentFallback}</strong>
              </p>
              <p>
                <span className="text-[var(--wn-text-tertiary)]">{isRTL ? 'هاتف ولي الأمر: ' : 'Guardian phone: '}</span>
                <strong className="font-mono">{actionState.invitation.phoneMasked || dash}</strong>
              </p>
            </div>

            {actionState.action === 'approve' ? (
              <div
                role="alert"
                className="rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] p-3 text-xs font-semibold leading-relaxed"
              >
                <ShieldCheck size={15} className="inline align-[-3px] me-1.5" aria-hidden="true" />
                {isRTL
                  ? 'هذا الإجراء يسجّل موافقة ولي الأمر على حساب الطالب ويفتح بياناته وخصائصه. لا تعتمده إلا إذا تحققت من موافقته فعلياً خارج النظام.'
                  : 'This records the guardian consent on the student account and unlocks their data. Only approve if you actually verified the consent outside the system.'}
              </div>
            ) : null}

            <div>
              <label htmlFor="guardian-link-reason" className="block text-xs font-semibold text-[var(--wn-heading)] mb-1">
                {isRTL ? `سبب الإجراء (إلزامي، ${REASON_MIN_LENGTH} أحرف على الأقل)` : `Reason (required, min ${REASON_MIN_LENGTH} characters)`}
              </label>
              <textarea
                id="guardian-link-reason"
                required
                minLength={REASON_MIN_LENGTH}
                rows={3}
                value={actionState.reason}
                disabled={Boolean(busyId)}
                onChange={(e) => setActionState((prev) => (prev ? { ...prev, reason: e.target.value, error: '' } : prev))}
                placeholder={isRTL
                  ? 'مثال: تواصلت هاتفياً مع ولي الأمر ورقم الهاتف مطابق لبيانات الطالب وقَبِل الربط.'
                  : 'e.g. Called the guardian, the phone matches the student record, and they accepted the link.'}
                className="w-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] rounded-lg p-2.5 text-sm"
              />
            </div>

            {actionState.action === 'approve' ? (
              <>
                {actionState.needsEmail ? (
                  <div>
                    <label htmlFor="guardian-link-email" className="block text-xs font-semibold text-[var(--wn-heading)] mb-1">
                      {isRTL ? 'البريد الإلكتروني المسجل لولي الأمر' : 'Registered guardian email'}
                    </label>
                    <input
                      id="guardian-link-email"
                      type="email"
                      required
                      value={actionState.guardianEmail}
                      disabled={Boolean(busyId)}
                      onChange={(e) => setActionState((prev) => (prev ? { ...prev, guardianEmail: e.target.value, error: '' } : prev))}
                      placeholder="parent@example.com"
                      className="w-full min-h-[44px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-sm text-[var(--wn-text-primary)]"
                    />
                  </div>
                ) : null}

                <div>
                  <label htmlFor="guardian-link-method" className="block text-xs font-semibold text-[var(--wn-heading)] mb-1">
                    {isRTL ? 'طريقة التحقق من موافقة ولي الأمر' : 'How was the guardian consent verified?'}
                  </label>
                  <select
                    id="guardian-link-method"
                    value={actionState.verificationMethod}
                    disabled={Boolean(busyId)}
                    onChange={(e) => setActionState((prev) => (prev ? { ...prev, verificationMethod: e.target.value } : prev))}
                    className="w-full min-h-[44px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-sm text-[var(--wn-text-primary)]"
                  >
                    {VERIFICATION_METHODS.map((method) => (
                      <option key={method.id} value={method.id}>{isRTL ? method.ar : method.en}</option>
                    ))}
                  </select>
                </div>

                <label className="flex items-start gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs font-semibold text-[var(--wn-text-primary)]">
                  <input
                    type="checkbox"
                    required
                    checked={actionState.consentConfirmed}
                    disabled={Boolean(busyId)}
                    onChange={(e) => setActionState((prev) => (prev ? { ...prev, consentConfirmed: e.target.checked, error: '' } : prev))}
                    className="mt-0.5 size-4"
                  />
                  <span>
                    {isRTL
                      ? 'أُقرّ بأنني تحققت من موافقة ولي الأمر فعلياً، وأن ما أكتبه هنا صحيح ويُسجَّل باسمي.'
                      : 'I confirm I verified the guardian consent and that what I record here is true and attributed to me.'}
                  </span>
                </label>
              </>
            ) : null}

            {actionState.error ? (
              <p role="alert" className="text-xs font-semibold text-[var(--wn-status-danger-text)]">
                {actionState.error}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
              <button
                type="button"
                onClick={() => setActionState(null)}
                disabled={Boolean(busyId)}
                className="min-h-[44px] px-4 py-2 rounded-lg border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-text-secondary)] disabled:opacity-50"
              >
                {t.adminPortal.common.cancel}
              </button>
              <button
                type="submit"
                disabled={Boolean(busyId)}
                className={`min-h-[44px] px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 ${
                  actionState.action === 'approve'
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                    : 'bg-[var(--wn-danger)] text-[var(--wn-text-inverse)]'
                }`}
              >
                {busyId ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                <span>
                  {actionState.action === 'approve'
                    ? (isRTL ? 'تأكيد الربط' : 'Confirm Link')
                    : (isRTL ? 'تأكيد الإلغاء' : 'Confirm Cancellation')}
                </span>
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </section>
  );
}
