import { useI18n } from '../../../i18n';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import LocalizedLink from '../../../components/LocalizedLink';
import { useMarket } from '../../../context/MarketProvider';
import { resolveRegionalPlanPriceMinor, formatRegionalMoney } from '../../../lib/regionalPricing';
import { welcomeCopy } from '../welcomeCopy';
import { PROGRAMS_COPY, pickLocale } from '../landingI18n';

const PROGRAM_META = {
  kids: {
    image: '/images/programs/program-kids.jpg?v=2',
    webp480: '/images/programs/program-kids-480.webp',
    webp800: '/images/programs/program-kids-800.webp',
  },
  hifz: {
    image: '/images/programs/program-hifz.jpg?v=2',
    webp480: '/images/programs/program-hifz-480.webp',
    webp800: '/images/programs/program-hifz-800.webp',
  },
  tajweed: {
    image: '/images/programs/program-tajweed.jpg',
    webp480: '/images/programs/program-tajweed-480.webp',
    webp800: '/images/programs/program-tajweed-800.webp',
  },
  ijazah: {
    image: '/images/programs/program-ijazah.jpg',
    webp480: '/images/programs/program-ijazah-480.webp',
    webp800: '/images/programs/program-ijazah-800.webp',
  },
};

export default function ProgramsSection({ lesson, choose }) {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(PROGRAMS_COPY, locale, isRTL);


  const { regionalPricing } = useMarket();
  const descriptions = {
    en: { kids: ['Reading foundations', 'Learn letters and sounds, then move on to short words.'] },
    ar: {
      kids: ['تأسيس القراءة', 'نبدأ بالحروف وأصواتها ونقرأ كلمات قصيرة بالتدرّج.'],
      hifz: ['الحفظ والمراجعة', 'نحدّد مقدارًا يناسب وقتك ونثبّت ما سبق حفظه.'],
      tajweed: ['التلاوة والتجويد', 'اقرأ مع معلّمك وتدرّب على المخارج والأحكام آيةً آية.'],
      ijazah: ['الإجازة بالسند', 'ابدأ بجلسة سماع لتقييم استعدادك. القبول يعتمد على إتقان التلاوة.'],
    },
  };
  const title = { ar: 'اختر ما تريد تعلّمه', en: 'What would you like to practise?' };
  const labels = welcomeCopy[locale] || welcomeCopy.en;
  const request = { ar: 'قارن الباقات', en: 'Compare plans' };
  const { sessions } = lesson;

  return (
    <section className="wn-course-picks" id="programs" aria-labelledby="wn-heading-programs">
      <div className="page-container">
        <div className="wn-course-picks__heading">
          <h2 id="wn-heading-programs">{title[locale] || copy.title}</h2>
          <LocalizedLink to="/courses" locale={locale}>{copy.exploreAll} <ArrowIcon size={17} /></LocalizedLink>
        </div>
        <div className="wn-course-picks__grid">
          {copy.programs.filter(item => PROGRAM_META[item.id]).map(item => {
            const { image, webp480, webp800 } = PROGRAM_META[item.id];
            const [name, description] = descriptions[locale]?.[item.id] || [item.title, item.desc];
            const intensive = item.id === 'ijazah';
            const amount = sessions * resolveRegionalPlanPriceMinor(regionalPricing, intensive ? 'private_intensive' : 'private', sessions);
            return (
              <a className="wn-course-picks__card" key={item.id} href="#pricing-calculator"
                aria-current={lesson.program === item.id ? 'true' : undefined}
                onClick={() => choose('program', item.id)}>
                <picture>
                  <source type="image/webp" srcSet={webp480 + ' 480w, ' + webp800 + ' 800w'} sizes="(max-width: 940px) 46vw, 300px" />
                  <img src={image} alt="" loading="lazy" width="800" height="447" />
                </picture>
                <h3>{name}</h3>
                <p>{description}</p>
                {regionalPricing.loaded && ['ar', 'en'].includes(locale) && (
                  <span className="wn-course-rate">
                    <bdi>{formatRegionalMoney(amount, regionalPricing.currency, locale)}</bdi>
                    <small>{locale === 'ar'
                      ? sessions + (sessions > 10 ? ' حصّة فردية' : ' حصص فردية') + (intensive ? ' مكثّفة' : '')
                      : sessions + (intensive ? ' intensive lessons' : ' private lessons')}</small>
                  </span>
                )}
                <span className="wn-course-picks__link">{request[locale] || labels.cost}<ArrowIcon size={15} aria-hidden="true" /></span>
              </a>
            );
          })}
        </div>
      </div>
    </section>
  );
}
