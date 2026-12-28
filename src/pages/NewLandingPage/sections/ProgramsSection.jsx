import { useI18n } from '../../../i18n';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { PROGRAMS_COPY, pickLocale } from '../landingI18n';

const PROGRAM_META = {
  kids: {
    to: '/free-trial?audience=kids&program=foundation',
    image: '/images/programs/program-kids.jpg?v=2',
    webp480: '/images/programs/program-kids-480.webp',
    webp800: '/images/programs/program-kids-800.webp',
  },
  hifz: {
    to: '/free-trial?program=memorization',
    image: '/images/programs/program-hifz.jpg?v=2',
    webp480: '/images/programs/program-hifz-480.webp',
    webp800: '/images/programs/program-hifz-800.webp',
  },
  tajweed: {
    to: '/free-trial?program=tajweed',
    image: '/images/programs/program-tajweed.jpg',
    webp480: '/images/programs/program-tajweed-480.webp',
    webp800: '/images/programs/program-tajweed-800.webp',
  },
  ijazah: {
    to: '/free-trial?program=ijaza',
    image: '/images/programs/program-ijazah.jpg',
    webp480: '/images/programs/program-ijazah-480.webp',
    webp800: '/images/programs/program-ijazah-800.webp',
  },
};

export default function ProgramsSection() {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(PROGRAMS_COPY, locale, isRTL);


  const descriptions = {
    ar: {
      kids: ['تأسيس الأطفال', 'نبدأ بالحروف وأصواتها ونقرأ كلمات قصيرة بالتدرّج.'],
      hifz: ['الحفظ والمراجعة', 'نحدّد مقدارًا يناسب وقتك ونثبّت ما سبق حفظه.'],
      tajweed: ['التلاوة والتجويد', 'اقرأ مع معلّمك وتدرّب على المخارج والأحكام آيةً آية.'],
      ijazah: ['الإجازة بالسند', 'ابدأ بجلسة سماع لتقييم استعدادك. القبول يعتمد على إتقان التلاوة.'],
    },
  };
  const title = { ar: 'ما الذي تريد أن تتقنه؟', en: 'What would you like to practise?' };
  const request = { ar: 'اطلب حصّة مجانية', en: 'Request a free lesson' };

  return (
    <section className="wn-course-picks" id="programs" aria-labelledby="wn-heading-programs">
      <div className="page-container">
        <div className="wn-course-picks__heading">
          <h2 id="wn-heading-programs">{title[locale] || copy.title}</h2>
          <LocalizedLink to="/courses" locale={locale}>{copy.exploreAll} <ArrowIcon size={17} /></LocalizedLink>
        </div>
        <div className="wn-course-picks__grid">
          {copy.programs.filter(item => PROGRAM_META[item.id]).map(item => {
            const { image, webp480, webp800, to } = PROGRAM_META[item.id];
            const [name, description] = descriptions[locale]?.[item.id] || [item.title, item.desc];
            return (
              <LocalizedLink className="wn-course-picks__card" key={item.id} to={to} locale={locale}
                onMouseEnter={() => prefetchRoute('/free-trial')}>
                <picture>
                  <source type="image/webp" srcSet={webp480 + ' 480w, ' + webp800 + ' 800w'} sizes="(max-width: 940px) 46vw, 300px" />
                  <img src={image} alt="" loading="lazy" width="800" height="447" />
                </picture>
                <h3>{name}</h3>
                <p>{description}</p>
                <span className="wn-course-picks__link">{request[locale] || item.ctaLabel}<ArrowIcon size={15} aria-hidden="true" /></span>
              </LocalizedLink>
            );
          })}
        </div>
      </div>
    </section>
  );
}
