import { ArrowLeft, ArrowRight, Award, Calculator, CheckCircle2, Sparkles } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { lessonGoals } from '../homeLesson';
import { welcomeCopy } from '../welcomeCopy';
import { PROGRAMS_COPY, pickLocale } from '../landingI18n';

const PROGRAM_META = {
  kids: {
    image: '/images/programs/program-kids.jpg?v=2',
    webp480: '/images/programs/program-kids-480.webp',
    webp800: '/images/programs/program-kids-800.webp',
    tagAr: 'الأطفال والناشئة',
    tagEn: 'Kids & Youth',
    detailPath: '/programs/kids',
    bulletsAr: ['تأسيس نور البيان والقاعدة النورانية', 'متابعة فورية لولي الأمر وتقارير واتساب'],
    bulletsEn: ['Noor Al-Bayan & Qaida reading steps', 'Parent dashboard & WhatsApp reports'],
  },
  hifz: {
    image: '/images/programs/program-hifz.jpg?v=2',
    webp480: '/images/programs/program-hifz-480.webp',
    webp800: '/images/programs/program-hifz-800.webp',
    tagAr: 'الأكثر طلباً',
    tagEn: 'Most Popular',
    detailPath: '',
    bulletsAr: ['خطة حفظ ومراجعة مرنة تناسب عملك', 'تثبيت المحفوظ بمتابعة أسبوعية منضبطة'],
    bulletsEn: ['Flexible pace around work & study', 'Structured weekly revision & retention'],
  },
  tajweed: {
    image: '/images/programs/program-tajweed.jpg',
    webp480: '/images/programs/program-tajweed-480.webp',
    webp800: '/images/programs/program-tajweed-800.webp',
    tagAr: 'ضبط المخارج',
    tagEn: 'Recitation & Tajweed',
    detailPath: '',
    bulletsAr: ['تصحيح تلاوة آيةً بآية عملياً', 'إتقان المخارج والصفات وأحكام المدود'],
    bulletsEn: ['Verse-by-verse live correction', 'Practical mastery of articulation & rules'],
  },
  ijazah: {
    image: '/images/programs/program-ijazah.jpg',
    webp480: '/images/programs/program-ijazah-480.webp',
    webp800: '/images/programs/program-ijazah-800.webp',
    tagAr: 'بالسند المتصل',
    tagEn: 'Connected Sanad',
    detailPath: '/programs/ijazah',
    bulletsAr: ['قفل الترشيح على المقرئين المجيزين فقط', 'إجازة بالسند المتصل برواية حفص أو القراءات'],
    bulletsEn: ['Matched exclusively with certified Mujiz scholars', 'Connected Sanad in Hafs or Qira’at'],
  },
};

export default function ProgramsSection({ lesson, choose }) {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(PROGRAMS_COPY, locale, isRTL);
  const isAr = locale === 'ar';

  const descriptions = {
    en: { kids: ['Reading foundations', 'Learn letters and sounds, then move on to short words.'] },
    ar: {
      kids: ['تأسيس القراءة للأطفال', 'نبدأ بالحروف وأصواتها ونقرأ كلمات قصيرة بالتدرّج بأسلوب تربوي محبب للأطفال.'],
      hifz: ['الحفظ والمراجعة', 'نحدّد مقدارًا يناسب وقتك ونثبّت ما سبق حفظه بجدول مراجعة منتظم.'],
      tajweed: ['التلاوة والتجويد', 'اقرأ مع معلّمك وتدرّب على المخارج والأحكام آيةً آية بإتقان وهدوء.'],
      ijazah: ['الإجازة بالسند المتصل', 'ابدأ بجلسة سماع مجانية لتقييم استعدادك مع نخبة من المقرئين المجيزين.'],
    },
  };
  const title = { ar: 'اختر المسار القرآني المناسب لك', en: 'Choose your Quranic learning track' };
  const eyebrow = { ar: 'مناهج مصمّمة لكل عمر ومستوى', en: 'TAILORED QURANIC TRACKS' };
  const labels = welcomeCopy[locale] || welcomeCopy.en;
  const tryLabel = isAr ? 'اطلب تقييماً مجانياً' : (labels.trial || 'Book free evaluation');
  const calcLabel = isAr ? 'احسب التكلفة' : (labels.cost || 'Estimate cost');

  return (
    <section className="wn-course-picks" id="programs" aria-labelledby="wn-heading-programs">
      <div className="page-container">
        <div className="wn-course-picks__heading">
          <div>
            <span className="wn-next-steps__eyebrow">
              <Sparkles size={14} aria-hidden="true" />
              {eyebrow[locale] || eyebrow.en}
            </span>
            <h2 id="wn-heading-programs">{title[locale] || copy.title}</h2>
          </div>
          <div className="wn-course-picks__links">
            <LocalizedLink to="/programs/ijazah" locale={locale}>
              <Award size={16} aria-hidden="true" />
              {isAr ? 'مسار الإجازة بالسند' : 'Ijazah & Sanad'}
            </LocalizedLink>
            <LocalizedLink to="/courses" locale={locale}>{copy.exploreAll} <ArrowIcon size={17} /></LocalizedLink>
          </div>
        </div>
        <div className="wn-course-picks__grid">
          {copy.programs.filter((item) => PROGRAM_META[item.id]).map((item) => {
            const {
              image, webp480, webp800, tagAr, tagEn, detailPath, bulletsAr, bulletsEn,
            } = PROGRAM_META[item.id];
            const [name, description] = descriptions[locale]?.[item.id] || [item.title, item.desc];
            const bullets = isAr ? bulletsAr : bulletsEn;
            const goalParam = lessonGoals[item.id] || item.id;
            const trialParams = new URLSearchParams({ program: goalParam });
            if (lesson.audience) trialParams.set('audience', lesson.audience);
            else if (item.id === 'kids') trialParams.set('audience', 'kids');
            const cardTrialHref = `/free-trial?${trialParams.toString()}`;
            const isSelected = lesson.program === item.id;

            return (
              <article
                className={`wn-course-picks__card ${isSelected ? 'is-selected' : ''}`}
                key={item.id}
                aria-current={isSelected ? 'true' : undefined}
              >
                <div className="wn-course-picks__media">
                  <picture>
                    <source type="image/webp" srcSet={webp480 + ' 480w, ' + webp800 + ' 800w'} sizes="(max-width: 940px) 46vw, 300px" />
                    <img src={image} alt="" loading="lazy" width="800" height="447" />
                  </picture>
                  <span className="wn-course-picks__tag">{isAr ? tagAr : tagEn}</span>
                </div>
                <h3>{name}</h3>
                <p>{description}</p>
                <ul className="wn-course-picks__bullets">
                  {bullets.map((line) => (
                    <li key={line}>
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
                <div className="wn-course-picks__card-actions">
                  <LocalizedLink
                    to={cardTrialHref}
                    locale={locale}
                    onMouseEnter={() => prefetchRoute('/free-trial')}
                    onClick={() => {
                      choose('program', item.id);
                      trackIntent('trial_cta', { targetId: `program_card_${item.id}` });
                    }}
                    className="wn-course-picks__cta-primary"
                  >
                    <span>{tryLabel}</span>
                    <ArrowIcon size={15} aria-hidden="true" />
                  </LocalizedLink>
                  <div className="wn-course-picks__sub-actions">
                    <a
                      href="#pricing-calculator"
                      onClick={() => choose('program', item.id)}
                      className="wn-course-picks__sub-link"
                    >
                      <Calculator size={14} aria-hidden="true" />
                      <span>{calcLabel}</span>
                    </a>
                    {detailPath ? (
                      <LocalizedLink to={detailPath} locale={locale} className="wn-course-picks__sub-link">
                        <span>{isAr ? 'تفاصيل المسار' : 'Track details'}</span>
                      </LocalizedLink>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
