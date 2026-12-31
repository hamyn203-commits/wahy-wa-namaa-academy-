import { useState } from 'react';
import {
  AlertTriangle, CheckCheck, CheckCircle2, Eye, FileEdit, Loader2, RefreshCw, ShieldCheck, XCircle,
} from 'lucide-react';
import EmptyState from '../../components/shared/EmptyState';
import Modal from '../../components/shared/Modal';
import Skeleton from '../../components/shared/Skeleton';
import { useI18n } from '../../i18n';
import { resolveIntlLocale } from '../../lib/locale';
import { formatMsg } from './adminFormat';

export default function TeacherReviewQueue({
  teachers = [],
  loading = false,
  error = '',
  onRefresh,
  onOpenDossier,
  onApprove,
  onRequestChanges,
  onReject,
  onApproveAll,
  compact = false,
}) {
  const { locale, isRTL, t } = useI18n();
  const rq = t.adminPortal.dossiers.reviewQueue;
  const intlLocale = resolveIntlLocale(locale);

  const [busyTeacherId, setBusyTeacherId] = useState('');
  const [approvingAll, setApprovingAll] = useState(false);
  const [confirmApproveAllOpen, setConfirmApproveAllOpen] = useState(false);

  const Wrapper = compact ? 'div' : 'section';
  const wrapperClass = compact ? 'wn-admin-review-queue--compact' : 'wn-dashboard-surface';

  const handleQuickApprove = async (teacherId) => {
    if (!onApprove || busyTeacherId || approvingAll) return;
    setBusyTeacherId(String(teacherId));
    try {
      await onApprove(teacherId);
    } finally {
      setBusyTeacherId('');
    }
  };

  const handleConfirmApproveAll = async () => {
    if (!onApproveAll || approvingAll) return;
    setApprovingAll(true);
    try {
      await onApproveAll(teachers.map((item) => item._id).filter(Boolean));
      setConfirmApproveAllOpen(false);
    } finally {
      setApprovingAll(false);
    }
  };

  return (
    <Wrapper className={wrapperClass}>
      {compact ? (
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
            {formatMsg(rq.title, { count: teachers.length })}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[36px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 py-1.5 text-xs font-bold text-[var(--wn-heading)] hover:bg-[var(--wn-emerald-soft)] hover:border-[var(--wn-emerald)] disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            {rq.refresh}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-bold text-[var(--wn-heading)]">{formatMsg(rq.title, { count: teachers.length })}</h3>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1">
              {isRTL
                ? 'للإدارة صلاحية الموافقة والاعتماد الفوري أو طلب الاستكمال أو الرفض مباشرةً من الطابور دون تعطيل.'
                : rq.subtitle}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onApproveAll && teachers.length >= 2 ? (
              <button
                type="button"
                onClick={() => setConfirmApproveAllOpen(true)}
                disabled={loading || approvingAll || Boolean(busyTeacherId)}
                className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-3.5 py-2 text-xs font-extrabold text-[var(--wn-text-inverse)] disabled:opacity-50"
              >
                {approvingAll ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={15} aria-hidden="true" />}
                <span>
                  {isRTL ? `اعتماد الكل دفعة واحدة (${teachers.length})` : `Approve All (${teachers.length})`}
                </span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-2 min-h-[44px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-xs font-bold text-[var(--wn-heading)] hover:bg-[var(--wn-surface-soft)] disabled:opacity-50"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              {rq.refresh}
            </button>
          </div>
        </div>
      )}

      {loading && teachers.length === 0 ? (
        <div className="space-y-2.5" role="status" aria-label={t.adminPortal.common.loading}>
          <Skeleton className={compact ? 'h-16 w-full rounded-xl' : 'h-24 w-full rounded-xl'} />
          <Skeleton className={compact ? 'h-16 w-full rounded-xl' : 'h-24 w-full rounded-xl'} />
        </div>
      ) : error && teachers.length === 0 ? (
        <div
          role="alert"
          className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-2 text-xs font-bold">
            <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </span>
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border border-[var(--wn-border-strong)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{rq.refresh}</span>
            </button>
          ) : null}
        </div>
      ) : teachers.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={rq.emptyTitle} description={rq.emptyDesc} />
      ) : (
        <div className="space-y-3">
          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] px-3 py-2 text-xs font-semibold flex items-center gap-2"
            >
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}
          {teachers.map((teacher) => {
            const isBusy = busyTeacherId === String(teacher._id) || approvingAll;
            const isFemale = String(teacher.personalInfo?.gender || '').toLowerCase() === 'female';
            return (
              <article key={teacher._id} className="border border-[var(--wn-border)] rounded-xl p-4 bg-[var(--wn-surface-soft)]">
                <div className="flex flex-wrap justify-between items-start gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-[var(--wn-heading)]">
                        {teacher.personalInfo?.fullName || teacher.user?.name || rq.teacherFallback}
                      </h4>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] font-semibold">
                        {teacher.status === 'under-review' ? rq.statusUnderReview : rq.statusPending}
                      </span>
                      {teacher.personalInfo?.gender ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold">
                          {isFemale ? (isRTL ? 'قسم السيدات' : 'Ladies') : (isRTL ? 'قسم الرجال' : 'Men')}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-sm text-[var(--wn-text-secondary)] mt-1">
                      {[teacher.personalInfo?.country, teacher.personalInfo?.city]
                        .filter(Boolean)
                        .join(' — ') || rq.locationIncomplete}
                      {teacher.personalInfo?.phone ? ` · ${teacher.personalInfo.phone}` : ''}
                    </p>
                    <p className="text-xs text-[var(--wn-text-tertiary)] mt-1">
                      {teacher.user?.username ? `@${teacher.user.username} · ` : ''}
                      {teacher.user?.email || rq.noEmail}
                    </p>
                    {teacher.createdAt ? (
                      <p className="text-[11px] text-[var(--wn-text-tertiary)] mt-1">
                        {formatMsg(rq.submittedAt, { date: new Date(teacher.createdAt).toLocaleString(intlLocale) })}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onApprove ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickApprove(teacher._id)}
                        className="min-h-[44px] px-3.5 py-2 bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-55 transition"
                      >
                        {isBusy ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />}
                        <span>{isRTL ? 'موافقة واعتماد فوري' : 'Approve Now'}</span>
                      </button>
                    ) : null}

                    {onRequestChanges && !compact ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRequestChanges(teacher._id)}
                        className="min-h-[44px] px-3 py-2 rounded-lg border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-55"
                      >
                        <FileEdit size={14} aria-hidden="true" />
                        <span>{isRTL ? 'طلب استكمال' : 'Request Info'}</span>
                      </button>
                    ) : null}

                    {onReject && !compact ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onReject(teacher._id)}
                        className="min-h-[44px] px-3 py-2 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-55"
                      >
                        <XCircle size={14} aria-hidden="true" />
                        <span>{isRTL ? 'رفض' : 'Reject'}</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onOpenDossier(teacher._id)}
                      className="min-h-[44px] px-3 py-2 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] hover:border-[var(--wn-emerald)] text-[var(--wn-heading)] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-55"
                    >
                      <ShieldCheck size={15} aria-hidden="true" />
                      <span>{rq.openDossier}</span>
                    </button>
                  </div>
                </div>

                {!compact ? (
                  <div className="mt-3 border-t border-[var(--wn-border)] pt-2.5 flex items-start gap-2 text-xs text-[var(--wn-text-secondary)]">
                    <Eye size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <p>
                      {isRTL
                        ? 'يمكنك الموافقة الفورية وتفعيل الحساب مباشرةً بضغطة واحدة، أو فتح ملف 360° لمعاينة الوثائق وتعديل أي بيانات.'
                        : rq.compactNote}
                    </p>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={confirmApproveAllOpen}
        onClose={() => { if (!approvingAll) setConfirmApproveAllOpen(false); }}
        title={isRTL ? 'تأكيد اعتماد جميع المعلمين في الطابور' : 'Approve All Pending Teachers'}
        disableClose={approvingAll}
      >
        <div className="space-y-4 text-sm text-[var(--wn-text-secondary)]">
          <p>
            {isRTL
              ? `سيتم اعتماد وتفعيل حسابات جميع المعلمين المنتظرين (${teachers.length}) فوراً بصلاحية الإدارة الكاملة وإرسال إشعار القبول لكل منهم. هل تود المتابعة؟`
              : `This will immediately approve and activate all ${teachers.length} pending teacher accounts using full admin override and notify each teacher. Continue?`}
          </p>
          <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
            <button
              type="button"
              disabled={approvingAll}
              onClick={() => setConfirmApproveAllOpen(false)}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-text-secondary)]"
            >
              {isRTL ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={approvingAll}
              onClick={() => void handleConfirmApproveAll()}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {approvingAll ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={15} aria-hidden="true" />}
              <span>{isRTL ? 'تأكيد اعتماد الكل الآن' : 'Confirm Approve All'}</span>
            </button>
          </div>
        </div>
      </Modal>
    </Wrapper>
  );
}
