import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Clock, GraduationCap, Video } from 'lucide-react';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';
import Skeleton from '../../components/shared/Skeleton';
import TeacherDashboard from './index';

function parseTrainingLinkInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  // Support pasting an entire multi-line WhatsApp message containing the invite URL
  const embeddedUrl = text.match(/(?:https?:\/\/|wahywanamaateacher:\/\/)\S+/i);
  const clean = embeddedUrl ? embeddedUrl[0].replace(/[).,،؛!?]+$/, '') : text;
  try {
    const normalized = clean.replace(/^wahywanamaateacher:\/\//i, 'https://wahywanamaa.com/');
    const asUrl = normalized.startsWith('http://') || normalized.startsWith('https://')
      ? new URL(normalized)
      : new URL(normalized.startsWith('/') ? `https://wahywanamaa.com${normalized}` : `https://wahywanamaa.com/${normalized}`);
    const match = asUrl.pathname.match(/\/live\/(training_[a-zA-Z0-9_-]+)/);
    if (match) {
      const invite = asUrl.searchParams.get('invite') || '';
      return { roomId: match[1], invite };
    }
  } catch {
    // fallback regex
  }
  const direct = clean.match(/\b(training_[a-zA-Z0-9_-]+)\b/);
  if (direct) return { roomId: direct[1], invite: '' };
  return null;
}

export default function TeacherDashboardGate() {
  const { user, ready, logout } = useRequireAuth(['teacher']);
  const { locale, dir, isRTL, t } = useI18n();
  const navigate = useNavigate();
  const [trainingLink, setTrainingLink] = useState('');
  const [trainingLinkErr, setTrainingLinkErr] = useState('');
  const gate = t?.teacherPortal?.gate || {};

  if (!ready) {
    return (
      <main id="main-content" tabIndex={-1}
        className="min-h-screen bg-[var(--wn-bg)] p-4 sm:p-6 flex items-center justify-center"
        dir={dir}
        role="status"
        aria-live="polite"
      >
        <span className="sr-only">{t?.teacherPortal?.loadingSr || 'جاري تحميل لوحة المعلم…'}</span>
        <div className="max-w-xl w-full rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 sm:p-8 space-y-4">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </main>
    );
  }

  if (user.teacherApproved === true) return <TeacherDashboard />;

  const status = user.teacherApprovalStatus || 'pending';
  const reviewNote = String(user.teacherReviewNote || '').trim();
  const requestedChanges = Array.isArray(user.teacherRequestedChanges) ? user.teacherRequestedChanges : [];
  const hasSubmittedApplication = status !== 'pending' || Boolean(user.onboarding?.teacherApplicationReady);
  const canEditOrResubmit = !hasSubmittedApplication
    || status === 'under-review'
    || status === 'rejected'
    || requestedChanges.length > 0;

  const statusText = status === 'under-review'
    ? (gate.statusUnderReview || 'يحتاج استكمال / قيد المراجعة')
    : status === 'rejected'
      ? (gate.statusRejected || 'يحتاج مراجعة وتعديل')
      : status === 'suspended'
        ? (gate.statusSuspended || 'موقوف')
        : (gate.statusPending || 'قيد انتظار مراجعة الإدارة');

  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[var(--wn-bg)] p-4 sm:p-6 flex items-center justify-center" dir={dir}>
      <section className="max-w-xl w-full bg-[var(--wn-surface)] rounded-2xl shadow-sm border border-[var(--wn-border)] p-5 sm:p-8">
        <div className="flex items-center gap-3 mb-4">
          {status === 'under-review' || status === 'rejected' ? (
            <AlertTriangle className="text-[var(--wn-warning)] shrink-0" size={28} aria-hidden="true" />
          ) : (
            <Clock className="text-[var(--wn-emerald)] shrink-0" size={28} aria-hidden="true" />
          )}
          <h1 className="text-2xl font-bold text-[var(--wn-heading)]">
            {gate.title || 'حساب المعلم — وحي ونماء'}
          </h1>
        </div>

        <p className="text-[var(--wn-text-primary)] mb-4">
          {hasSubmittedApplication
            ? (status === 'under-review' || requestedChanges.length > 0
                ? (gate.descChanges || 'راجعت الإدارة ملفك وطلبت استكمال أو تعديل بعض البيانات/المرفقات أدناه قبل الاعتماد.')
                : (gate.descPending || 'طلبك قيد متابعة الإدارة. لا يمكنك التدريس أو الظهور للطلاب قبل الاعتماد.'))
            : (gate.descIncomplete || 'تم إنشاء حسابك. الخطوة التالية هي استكمال ملف التقديم للمعلم.')}
        </p>

        <p className="text-sm text-[var(--wn-text-secondary)] mb-5">
          {gate.statusLabel || 'حالة الحساب:'}{' '}
          <strong className="text-[var(--wn-heading)]">{statusText}</strong>
        </p>

        {reviewNote ? (
          <div className="rounded-xl border border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)] p-4 mb-4 text-sm text-[var(--wn-badge-gold-text)]">
            <strong className="block mb-1">{gate.reviewNoteTitle || 'ملاحظة المراجع الإداري:'}</strong>
            <p className="leading-relaxed">{reviewNote}</p>
          </div>
        ) : null}

        {requestedChanges.length > 0 ? (
          <div className="rounded-xl border border-[var(--wn-danger)]/30 bg-[var(--wn-danger-soft)] p-4 mb-5 text-sm text-[var(--wn-text-danger)]">
            <strong className="flex items-center gap-1.5 mb-2">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{gate.requestedChangesTitle || 'البنود المطلوب تعديلها أو إعادة رفعها:'}</span>
            </strong>
            <ul className="space-y-1.5 text-xs">
              {requestedChanges.map((item) => (
                <li key={item.key} className="flex items-start gap-1.5">
                  <span className="font-bold">• {item.label}:</span>
                  <span>{item.note || gate.defaultChangeNote || 'يرجى مراجعة هذا البند وإعادة رفعه بوضوح'}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <Link
          className="wn-btn wn-btn--primary wn-btn--block min-h-[44px] mb-3"
          to={localizedPath('/profile/setup', locale)}
        >
          {gate.completeProfileBtn || 'استكمال البيانات الأساسية'}
        </Link>

        {canEditOrResubmit && (
          <Link
            className="wn-btn wn-btn--secondary wn-btn--block min-h-[44px] mb-4"
            to={localizedPath('/register/teacher', locale)}
          >
            {hasSubmittedApplication
              ? (gate.editApplicationBtn || 'تعديل واستكمال طلب المعلم وإعادة رفع المرفقات')
              : (gate.completeApplicationBtn || 'استكمال طلب المعلم ورفع المستندات والفيديوهات')}
          </Link>
        )}

        {status !== 'suspended' && status !== 'rejected' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseTrainingLinkInput(trainingLink);
              if (!parsed) {
                setTrainingLinkErr(
                  isRTL
                    ? 'يرجى لصق رابط غرفة التدريب الذي أرسله مدير الأكاديمية'
                    : 'Please paste the training room invite link shared by the admin'
                );
                return;
              }
              setTrainingLinkErr('');
              const target = `/live/${encodeURIComponent(parsed.roomId)}${parsed.invite ? `?invite=${encodeURIComponent(parsed.invite)}` : ''}`;
              navigate(localizedPath(target, locale));
            }}
            className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-4 mb-4 space-y-2.5"
          >
            <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--wn-heading)]">
              <GraduationCap size={16} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
              <span>{isRTL ? 'دعوة لغرفة تدريب المعلمين الجدد؟' : 'Invited to a Live Teacher Training Room?'}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                dir="ltr"
                value={trainingLink}
                onChange={(e) => {
                  setTrainingLink(e.target.value);
                  if (trainingLinkErr) setTrainingLinkErr('');
                }}
                placeholder="https://wahywanamaa.com/ar/live/training_...?invite=..."
                className="input-field flex-1 min-w-[180px] min-h-[40px] text-xs"
              />
              <button
                type="submit"
                className="wn-btn wn-btn--primary min-h-[40px] px-3 text-xs inline-flex items-center gap-1.5"
              >
                <Video size={14} aria-hidden="true" />
                <span>{isRTL ? 'انضمام للتدريب' : 'Join'}</span>
              </button>
            </div>
            {trainingLinkErr && (
              <p role="alert" className="text-xs font-bold text-[var(--wn-text-danger)]">{trainingLinkErr}</p>
            )}
          </form>
        )}

        <button
          type="button"
          onClick={logout}
          className="w-full min-h-[44px] rounded-xl text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] underline text-sm mt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
        >
          {gate.logoutBtn || 'تسجيل الخروج'}
        </button>
      </section>
    </main>
  );
}
