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

const COPY = {
  ar: {
    bookTrial: 'احجز حصة تحديد المستوى المجانية لـ {name} الآن',
    bookTrialDesc: 'بضغطة واحدة — بدون كتابة البيانات من جديد. سنرتب لك معلمًا مناسبًا حسب عمر الطفل ومساره.',
    bookTrialCta: 'احجز الحصة التجريبية',
    waitTrial: 'طلب التجربة في انتظار التنسيق',
    waitTrialDesc: 'استلمنا طلب {name}. سيتواصل معك فريق الأكاديمية عبر واتساب لتأكيد الموعد.',
    joinTrial: 'حان وقت الحصة التجريبية لـ {name}',
    joinTrialDesc: 'افتح القاعة المباشرة باسم الطفل لتسميع ما تيسر مع المعلم.',
    joinTrialCta: 'فتح قاعة التجربة',
    choosePlan: 'اختر باقة {name} وابدأ الرحلة رسميًا',
    choosePlanDesc: 'شاهد توصية الشيخ بعد التجربة، ثم اختر الباقة المناسبة واضمن مقعد الطفل.',
    choosePlanCta: 'عرض الباقات',
    uploadReceipt: 'الاشتراك بانتظار إيصال التحويل',
    uploadReceiptDesc: 'ارفع صورة الإيصال ليعتمده فريق المالية ويُسكَّن الطفل في حلقته.',
    uploadReceiptCta: 'رفع الإيصال',
    awaitReview: 'إيصال {name} قيد المراجعة',
    awaitReviewDesc: 'لا يلزم أي إجراء الآن. سيصلك إشعار فور اعتماد الدفعة وتسكين الطفل.',
    joinSession: 'حصة {name} على وشك البدء',
    joinSessionDesc: 'ادخل باسم الطفل بالصوت والكاميرا من هذا الجهاز، أو تابع بصمت من هاتف آخر.',
    joinSessionCta: 'بدء الحصة باسم الطفل',
    submitHomework: 'مطلوب تسليم واجب {name}',
    submitHomeworkDesc: 'سجّل تسميع الطفل من هنا مباشرة وأرسله للمعلم بضغطة واحدة.',
    submitHomeworkCta: 'الذهاب إلى الواجبات',
    awaitFeedback: 'واجب {name} عند المعلم للتصحيح',
    awaitFeedbackDesc: 'سيظهر تقييم المعلم وملاحظاته فور اعتماده.',
    allSet: '{name} في المسار الصحيح',
    allSetDesc: 'لا توجد خطوات معلقة الآن. نتمنى لك وله رحلة موفقة.',
    settingsCta: 'إعدادات الطفل ودخول التابلت',
  },
  en: {
    bookTrial: "Book {name}'s free placement trial now",
    bookTrialDesc: 'One tap — no re-entering data. We will match a suitable teacher to the child age and track.',
    bookTrialCta: 'Book the trial lesson',
    waitTrial: 'The trial request is awaiting coordination',
    waitTrialDesc: "We received {name}'s request. The academy team will confirm the time on WhatsApp.",
    joinTrial: "It's {name}'s trial lesson time",
    joinTrialDesc: 'Open the live room as the child to recite with the teacher.',
    joinTrialCta: 'Open the trial room',
    choosePlan: "Choose {name}'s plan and start the journey",
    choosePlanDesc: "Review the teacher's recommendation after the trial, then pick the plan that fits.",
    choosePlanCta: 'View plans',
    uploadReceipt: 'The subscription is awaiting the transfer receipt',
    uploadReceiptDesc: 'Upload the receipt so finance can approve it and seat the child in the circle.',
    uploadReceiptCta: 'Upload receipt',
    awaitReview: "{name}'s receipt is under review",
    awaitReviewDesc: 'No action needed now. You will be notified once the payment is approved and the child is placed.',
    joinSession: "{name}'s lesson is about to start",
    joinSessionDesc: 'Join as the child with mic and camera from this device, or watch silently from another phone.',
    joinSessionCta: 'Start the lesson as the child',
    submitHomework: "{name}'s homework is due",
    submitHomeworkDesc: "Record the child's recitation here and send it to the teacher in one tap.",
    submitHomeworkCta: 'Go to homework',
    awaitFeedback: "{name}'s homework is with the teacher",
    awaitFeedbackDesc: "The teacher's evaluation and notes will appear once approved.",
    allSet: '{name} is on track',
    allSetDesc: 'Nothing pending right now. Have a blessed journey.',
    settingsCta: 'Child settings & tablet access',
  },
};

function msg(template, name) {
  return String(template || '').replaceAll('{name}', name || '');
}

export default function ChildSmartJourneyBanner({
  child,
  isRTL,
  locale,
  onBookTrial,
  onGoSessions,
  onGoHomework,
  onGoSettings,
}) {
  if (!child) return null;
  const copy = isRTL ? COPY.ar : COPY.en;
  const action = child.nextAction || { code: 'all_set', tone: 'success' };
  const name = child.name || (isRTL ? 'طفلك' : 'your child');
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
    all_set: [copy.allSet, copy.allSetDesc, null],
  }[action.code] || [copy.allSet, copy.allSetDesc, null];

  const [title, description, cta] = content;
  const plansHref = localizedPath(`/plans?student=${child.studentId}`, locale);
  const manualHref = localizedPath(
    `/payment/manual?student=${child.studentId}${action.subscriptionId ? `&subscription=${action.subscriptionId}` : ''}`,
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
      return (
        <button type="button" onClick={onGoSessions} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]">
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
