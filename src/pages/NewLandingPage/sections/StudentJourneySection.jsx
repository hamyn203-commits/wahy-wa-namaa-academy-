import { ArrowLeft, ArrowRight, Award, BookOpen, CalendarCheck, MessageCircle } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { JOURNEY_COPY, pickLocale } from '../landingI18nPart2';

const STEP_ICONS = [CalendarCheck, MessageCircle, BookOpen, Award];

const steps = {
  ar: [
    ['اطلب حصّتك المجانية', 'اختر لمن الحصّة وحدّد المسار والوقت المناسب — ويمكنك ترك ترشيح المعلّم لنا.', 'أقل من ٣٠ ثانية'],
    ['تأكيد سريع عبر واتساب', 'نراجع توافر المعلّم ونرسل لك الموعد ورابط الدخول المباشر دون أي تعقيد تقني.', 'تأكيد مباشر'],
    ['حصّة التقييم والتلاوة', 'يستمع إليك المعلّم أو يبدأ مع طفلك من الحروف، ويضع خطة الحفظ والمراجعة الأنسب.', 'مجاناً ١٠٠٪'],
    ['اختيار خطتك بكل حرية', 'بعد أن تطمئن للجودة، اختر الباقة الفردية أو العائلية المناسبة دون أي التزام مسبق.', 'بدون التزام'],
  ],
  en: [
    ['Request your free lesson', 'Tell us who is learning and when — or let us match the ideal certified teacher.', 'Under 30 sec'],
    ['Quick WhatsApp confirmation', 'We verify availability and send your schedule with a direct one-tap class link.', 'Instant setup'],
    ['Live assessment session', 'Your teacher listens to your recitation or starts with foundations and maps your plan.', '100% Free'],
    ['Choose your path freely', 'Review your tailored roadmap and pick a flexible individual or family plan with confidence.', 'Zero obligation'],
  ],
};

export default function StudentJourneySection({ trialPath = '/free-trial' }) {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(JOURNEY_COPY, locale, isRTL);
  const titles = { ar: 'ماذا يحدث بعد الطلب؟', en: 'What happens after you request a lesson?' };
  const eyebrows = { ar: 'رحلة واضحة في ٤ خطوات', en: '4 SIMPLE STEPS TO START' };
  const subtitles = {
    ar: 'بلا كلمات مرور مسبقة، وبلا دفع قبل التجربة — ابدأ بالتجربة أولاً ثم قرّر باطمئنان.',
    en: 'No upfront passwords, no payment before trying — experience the teaching quality first.',
  };
  const ctaLabels = {
    ar: 'ابدأ الخطوة الأولى مجاناً الآن',
    en: 'Start Step 1 Free Now',
  };
  const items = steps[locale] || copy.stages.map((stage) => [stage.title, stage.text, '']);

  return (
    <section id="journey" className="wn-next-steps" aria-labelledby="wn-heading-journey">
      <div className="page-container">
        <div className="wn-next-steps__head">
          <div>
            <span className="wn-next-steps__eyebrow">{eyebrows[locale] || eyebrows.en}</span>
            <h2 id="wn-heading-journey">{titles[locale] || copy.title}</h2>
            <p className="wn-next-steps__sub">{subtitles[locale] || subtitles.en}</p>
          </div>
          <LocalizedLink
            to={trialPath}
            locale={locale}
            onMouseEnter={() => prefetchRoute('/free-trial')}
            onClick={() => trackIntent('trial_cta', { targetId: 'journey_step1_cta' })}
            className="wn-next-steps__cta"
          >
            <span>{ctaLabels[locale] || ctaLabels.en}</span>
            <ArrowIcon size={16} aria-hidden="true" />
          </LocalizedLink>
        </div>
        <ol className="wn-next-steps__rail">
          {items.map(([title, description, badge], i) => {
            const Icon = STEP_ICONS[i] || Award;
            return (
              <li key={title}>
                <div className="wn-next-steps__top">
                  <span className="wn-next-steps__icon" aria-hidden="true">
                    <Icon size={19} />
                  </span>
                  <div className="wn-next-steps__num-wrap">
                    {badge ? <span className="wn-next-steps__badge">{badge}</span> : null}
                    <b>{(i + 1).toLocaleString(locale, { minimumIntegerDigits: 2 })}</b>
                  </div>
                </div>
                <h3>{title}</h3>
                <p>{description}</p>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
