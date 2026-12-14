import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  CalendarClock,
  CreditCard,
  PartyPopper,
  Sparkles,
  Upload,
} from 'lucide-react';
import { localizedPath } from '../../lib/locale';
import { useI18n } from '../../i18n';
import { getFamilyPortalCopy } from '../../i18n/familyPortalLocales';

function msg(template, name) {
  return String(template || '').replaceAll('{name}', name || '');
}

export default function ChildSmartJourneyBanner({
  child,
  isRTL,
  locale,
  nextJoinUrl = '',
  onBookTrial,
  onGoSessions,
  onGoHomework,
  onGoSettings,
}) {
  const { locale: activeLocale } = useI18n();
  if (!child) return null;
  const resolvedLocale = activeLocale || locale || 'ar';
  const copy = getFamilyPortalCopy(resolvedLocale).smartBanner;
  const action = child.nextAction || { code: 'all_set', tone: 'success' };
  const name = child.name || copy.fallbackChild;
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;

  const toneClass = {
    primary: 'border-[var(--wn-border-mint)] bg-gradient-to-r from-[var(--wn-surface-mint)] via-[var(--wn-surface)] to-[var(--wn-surface-soft)]',
    warning: 'border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)]',
    info: 'border-[var(--wn-border-mint)] bg-[var(--wn-surface)]',
    success: 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]',
  }[action.tone] || 'border-[var(--wn-border)] bg-[var(--wn-surface)]';

  const iconByCode = {
    book_trial: Sparkles,
    wait_trial: CalendarClock,
    join_trial: CalendarClock,
    choose_plan: CreditCard,
    upload_receipt: Upload,
    await_payment_review: CreditCard,
    join_session: CalendarClock,
    submit_homework: BookOpenCheck,
    await_teacher_feedback: BookOpenCheck,
    all_set: PartyPopper,
  };
  const Icon = iconByCode[action.code] || Sparkles;

  const allSetDesc = resolvedLocale === 'ar' && child.gender === 'female'
    ? (copy.allSetDescFemale || copy.allSetDesc)
    : copy.allSetDesc;

  const content = {
    book_trial: [copy.bookTrial, copy.bookTrialDesc, copy.bookTrialCta],
    wait_trial: [copy.waitTrial, copy.waitTrialDesc, null],
    join_trial: [copy.joinTrial, copy.joinTrialDesc, copy.joinTrialCta],
    choose_plan: [copy.choosePlan, copy.choosePlanDesc, copy.choosePlanCta],
    upload_receipt: [copy.uploadReceipt, copy.uploadReceiptDesc, copy.uploadReceiptCta],
    await_payment_review: [copy.awaitReview, copy.awaitReviewDesc, null],
    join_session: [copy.joinSession, copy.joinSessionDesc, copy.joinSessionCta],
    submit_homework: [copy.submitHomework, copy.submitHomeworkDesc, copy.submitHomeworkCta],
    await_teacher_feedback: [copy.awaitFeedback, copy.awaitFeedbackDesc, null],
    all_set: [copy.allSet, allSetDesc, null],
  }[action.code] || [copy.allSet, allSetDesc, null];

  const [title, description, cta] = content;
  const childSectionParam = child.gender === 'female' ? '&section=ladies' : '&section=men_children';
  const plansHref = localizedPath(`/plans?student=${child.studentId}${childSectionParam}`, locale);
  const manualHref = localizedPath(
    child.subscription?.familyBundleId
      ? `/payment/manual?bundle=${encodeURIComponent(child.subscription.familyBundleId)}`
      : `/payment/manual?student=${child.studentId}${action.subscriptionId ? `&subscription=${action.subscriptionId}` : ''}`,
    locale
  );

  const renderCta = () => {
    if (!cta) return null;
    if (action.code === 'choose_plan') {
      return (
        <Link to={plansHref} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]">
          {cta}<ArrowIcon size={16} aria-hidden="true" />
        </Link>
      );
    }
    if (action.code === 'upload_receipt') {
      return (
        <Link to={manualHref} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]">
          {cta}<ArrowIcon size={16} aria-hidden="true" />
        </Link>
      );
    }
    if (action.code === 'book_trial') {
      return (
        <button type="button" onClick={onBookTrial} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]">
          {cta}<ArrowIcon size={16} aria-hidden="true" />
        </button>
      );
    }
    if (action.code === 'submit_homework') {
      return (
        <button type="button" onClick={onGoHomework} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]">
          {cta}<ArrowIcon size={16} aria-hidden="true" />
        </button>
      );
    }
    if (action.code === 'join_session' || action.code === 'join_trial') {
      if (nextJoinUrl) {
        return (
          <Link to={nextJoinUrl} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]">
            {cta}<ArrowIcon size={16} aria-hidden="true" />
          </Link>
        );
      }
      return (
        <button type="button" onClick={onGoSessions} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]">
          {cta}<ArrowIcon size={16} aria-hidden="true" />
        </button>
      );
    }
    return null;
  };

  return (
    <section className={`rounded-2xl border p-5 shadow-sm ${toneClass}`} aria-live="polite">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]">
            <Icon size={22} aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-base font-black text-[var(--wn-heading)]">{msg(title, name)}</h3>
            <p className="mt-1 text-xs leading-6 text-[var(--wn-text-secondary)]">{msg(description, name)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {renderCta()}
          {child.canManageChild && (
            <button
              type="button"
              onClick={onGoSettings}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--wn-border)] px-3 text-xs font-bold text-[var(--wn-text-secondary)]"
            >
              {copy.settingsCta}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
