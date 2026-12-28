import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Baby, MessageCircle, Calculator, Gift, GraduationCap, Play, UsersRound, Video } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { useCommunityImpact } from '../../../hooks/useCommunityImpact';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { HERO_COPY, pickLocale } from '../landingI18n';
import LessonPreview from './LessonPreview';
import { welcomeCopy } from '../welcomeCopy';

export default function HeroSection({ audience, choose, trialPath }) {
  const { locale, isRTL, t } = useI18n();
  const impact = useCommunityImpact();
  const actions = useRef(null);
  useEffect(() => {
    const target = actions.current;
    if (!target || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      target.classList.toggle('is-in-view', entry.isIntersecting);
    }, { rootMargin: '-76px 0px 0px', threshold: 0.4 });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const [preview, setPreview] = useState(false);
  const common = pickLocale(HERO_COPY, locale, isRTL);
  const copy = welcomeCopy[locale] || welcomeCopy.en;
  const Arrow = isRTL ? ArrowLeft : ArrowRight;
  const counts = [
    [impact.teachers, copy.faculty],
    [impact.subscribers, copy.students],
  ].filter(([value]) => value > 0);
  const paths = [
    [UsersRound, 'men', copy.men],
    [GraduationCap, 'women', copy.women],
    [Baby, 'kids', copy.children],
    [Gift, 'gift', copy.gift],
  ];
  const guidance = {
    ar: {
      men: 'اقرأ مع معلّم يصحّح لك المخارج ويحدّد معك مقدار الحفظ والمراجعة المناسب لوقتك.',
      women: 'تعلّمي مع معلّمة في قسم السيدات، واختاري بين تأسيس القراءة والحفظ وتصحيح التلاوة.',
      kids: 'يبدأ المعلّم مع طفلك من الحروف أو من آخر ما حفظه، ويحدّد لك ما تراجعانه في البيت.',
      gift: 'أهدِ والدك أو والدتك حصّة لتعلّم القرآن. سجّل اسم المتعلّم ورقمك أنت لتنسيق الموعد.',
    },
    en: {
      men: 'Read with a teacher and agree on a manageable pace for memorisation and revision.',
      women: 'Study with a female teacher, from reading foundations to memorisation and Tajweed.',
      kids: 'Start with letters or familiar verses. Your teacher will suggest what to practise together at home.',
      gift: 'Give a parent a Quran lesson. Provide their name and your own number to arrange the time.',
    },
  };

  return (
    <section className="wn-welcome" aria-labelledby="wn-heading-hero">
      <div className="page-container wn-welcome__grid">
        <div className="wn-welcome__text">
          <div className="wn-welcome__intro"><Video size={19} aria-hidden="true" />{copy.eyebrow || common.eyebrow}</div>
          <h1 id="wn-heading-hero">
            {copy.first || common.titleTop}
            <strong>{copy.second || common.titleBottom}</strong>
          </h1>
          <p aria-live="polite">{guidance[locale]?.[audience] || copy.description || common.lead}</p>
          <div id="learner" className="wn-welcome__paths" role="group" aria-label={copy.choose}>
            <strong>{copy.choose}</strong>
            {paths.map(([Icon, key, label]) => (
              <button key={key} type="button" aria-pressed={key === audience}
                onClick={() => choose('audience', key === audience ? '' : key)}>
                <Icon size={19} aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          <div className="wn-welcome__actions" ref={actions}>
            <LocalizedLink to={trialPath} locale={locale}
              onClick={() => trackIntent('trial_cta', { targetId: 'hero_primary_trial' })}
              onMouseEnter={() => prefetchRoute('/free-trial')}
              className="wn-btn wn-btn--primary wn-btn--lg">
              {copy.trial}<Arrow size={19} aria-hidden="true" />
            </LocalizedLink>
            <a href="#programs" className="wn-welcome__cost"><Calculator size={18} aria-hidden="true" />{copy.cost}</a>
          </div>

          {counts.length > 0 && <div className="wn-welcome__stats">
            {counts.map(([value, label]) => (
              <span key={label}><bdi>{value.toLocaleString(locale)}</bdi> {label}</span>
            ))}
          </div>}
        </div>
        <div className="wn-welcome__scene">
          <svg className="wn-arch-defs" width="0" height="0" aria-hidden="true">
            <defs><clipPath id="wn-arch" clipPathUnits="objectBoundingBox">
              <path d="M0 1V.476 C0 .17 .34 .165 .5 0 C.66 .165 1 .17 1 .476V1Z" />
            </clipPath></defs>
          </svg>
          <div className="wn-arch-border"><div><picture>
            <source type="image/webp" srcSet="/images/hero-wahy-namaa-800.webp 800w, /images/hero-wahy-namaa.webp 1200w" sizes="(max-width: 767px) 92vw, (max-width: 1260px) 48vw, 600px" />
            <img src="/images/hero-wahy-namaa.jpg" alt={copy.alt || ''} fetchPriority="high" width="800" height="597" />
          </picture></div></div>
          <button type="button" aria-haspopup="dialog" className="wn-welcome__lesson" onClick={() => setPreview(true)}>
            <span className="wn-welcome__play"><Play size={17} fill="currentColor" aria-hidden="true" /></span>
            <span>{copy.try}<small>{copy.sample}</small></span>
          </button>
        </div>
      </div>
      <div className="wn-welcome__bar">
        <nav className="page-container" aria-label={common.divisionsAria}>
          <a href="#teachers"><GraduationCap size={21} />{copy.tutor}<Arrow size={16} /></a>
          <a href="#pricing-calculator"><Calculator size={20} />{locale === 'ar' ? 'احسب التكلفة' : copy.cost}<Arrow size={16} /></a>
          <button type="button" onClick={() => window.dispatchEvent(new Event('wn:open-chat'))}>
            <MessageCircle size={19} />{locale === 'ar' ? 'اسأل المساعد' : t.live.quranWidget.launcherTitle}<Arrow size={16} />
          </button>
        </nav>
      </div>
      {preview && <LessonPreview onDismiss={() => setPreview(false)} />}
    </section>
  );
}
