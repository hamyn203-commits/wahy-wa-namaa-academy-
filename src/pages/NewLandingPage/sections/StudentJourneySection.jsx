import { useI18n } from '../../../i18n';
import { JOURNEY_COPY, pickLocale } from '../landingI18nPart2';

const steps = {
  ar: [
    ['اطلب حصّتك', 'اختر لمن الحصّة وحدّد الوقت المفضّل. يمكنك ترك اختيار المعلّم لنا.'],
    ['انتظر تأكيد الموعد', 'نراجع التوافر معك، ونرسل الموعد وطريقة الدخول بعد التأكيد.'],
    ['اقرأ مع المعلّم', 'يستمع إلى قراءتك، أو يبدأ معك من الحروف إن كانت هذه بدايتك.'],
    ['اختر كيف تواصل', 'راجع التوصية والتكلفة. تبدأ الحلقة الجماعية عند اكتمال مجموعة مناسبة.'],
  ],
  en: [
    ['Request a lesson', 'Tell us who is learning and when. We can suggest a teacher.'],
    ['Confirm your time', 'We check availability and send you details for joining.'],
    ['Read together', 'Your teacher listens to your reading or starts with the alphabet.'],
    ['Choose a plan', 'Review the recommendation and cost. Groups begin once matched.'],
  ],
};
export default function StudentJourneySection() {
  const { locale, isRTL } = useI18n();
  const copy = pickLocale(JOURNEY_COPY, locale, isRTL);
  const titles = { ar: 'ماذا يحدث بعد الطلب؟', en: 'What happens after you request a lesson?' };
  const items = steps[locale] || copy.stages.map(stage => [stage.title, stage.text]);
  return (
    <section id="journey" className="wn-next-steps" aria-labelledby="wn-heading-journey">
      <div className="page-container">
        <h2 id="wn-heading-journey">{titles[locale] || copy.title}</h2>
        <ol>{items.map(([title, description], i) => (
          <li key={title}><b>{(i + 1).toLocaleString(locale, { minimumIntegerDigits: 2 })}</b>
            <h3>{title}</h3><p>{description}</p>
          </li>
        ))}</ol>
      </div>
    </section>
  );
}
