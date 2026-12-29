import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Baby, MessageCircle, Calculator, Gift, GraduationCap, Play, Sparkles, UsersRound, Video } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { useCommunityImpact } from '../../../hooks/useCommunityImpact';
import LocalizedLink from '../../../components/LocalizedLink';
import WahyNamaaEmblem from '../../../components/WahyNamaaEmblem';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { HERO_COPY, pickLocale } from '../landingI18n';
import LessonPreview from './LessonPreview';
import { welcomeCopy } from '../welcomeCopy';

export default function HeroSection({ audience, choose, trialPath, onReplayIntro }) {
  const { locale, isRTL, t } = useI18n();
  const impact = useCommunityImpact();
  const actions = useRef(null);
  const rigRef = useRef(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const target = actions.current;
    if (!target || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      target.classList.toggle('is-in-view', entry.isIntersecting);
    }, { rootMargin: '-76px 0px 0px', threshold: 0.4 });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
  }, []);

  const handleStageMove = (event) => {
    const rig = rigRef.current;
    if (!rig || event.pointerType === 'touch') return;
    const rect = rig.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    rafRef.current = window.requestAnimationFrame(() => {
      rig.style.setProperty('--wn-tilt-y', `${(nx * 10).toFixed(2)}deg`);
      rig.style.setProperty('--wn-tilt-x', `${(-ny * 8).toFixed(2)}deg`);
    });
  };

  const handleStageLeave = () => {
    const rig = rigRef.current;
    if (!rig) return;
    rig.style.setProperty('--wn-tilt-y', '0deg');
    rig.style.setProperty('--wn-tilt-x', '0deg');
  };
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
  const ctaByAudience = {
    ar: {
      men: 'اطلب حصّة مجانية للرجال',
      women: 'اطلب حصّة مجانية للسيدات',
      kids: 'اطلب حصّة مجانية لطفلك',
      gift: 'أهدِ والديك حصّة مجانية',
    },
    en: {
      men: 'Book a free lesson for men',
      women: 'Book a free lesson for women',
      kids: 'Book a free lesson for your child',
      gift: 'Gift a free lesson to your parent',
    },
  };
  const primaryCtaLabel = ctaByAudience[locale]?.[audience] || copy.trial;

  return (
    <section className="wn-welcome" aria-labelledby="wn-heading-hero">
      <div className="page-container wn-welcome__grid">
        <div className="wn-welcome__text">
          <div className="wn-welcome-salute">
            <Sparkles size={16} aria-hidden="true" />
            <span>{locale === 'ar' ? 'أهلاً بك في رحاب القرآن الكريم' : 'Welcome to the Sanctuary of the Quran'}</span>
            {onReplayIntro && (
              <button type="button" className="wn-welcome__replay" onClick={onReplayIntro}>
                {locale === 'ar' ? '· عرض 3D' : '· 3D Intro'}
              </button>
            )}
          </div>
          <div className="wn-welcome__intro"><Video size={18} aria-hidden="true" />{copy.eyebrow || common.eyebrow}</div>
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
              {primaryCtaLabel}<Arrow size={19} aria-hidden="true" />
            </LocalizedLink>
            <a href="#programs" className="wn-welcome__cost"><Calculator size={18} aria-hidden="true" />{copy.cost}</a>
          </div>

          {counts.length > 0 && <div className="wn-welcome__stats">
            {counts.map(([value, label]) => (
              <span key={label}><bdi>{value.toLocaleString(locale)}</bdi> {label}</span>
            ))}
          </div>}
        </div>
        <div className="wn-welcome__scene" onPointerMove={handleStageMove} onPointerLeave={handleStageLeave}>
          <svg className="wn-arch-defs" width="0" height="0" aria-hidden="true">
            <defs><clipPath id="wn-arch" clipPathUnits="objectBoundingBox">
              <path d="M0 1V.476 C0 .17 .34 .165 .5 0 C.66 .165 1 .17 1 .476V1Z" />
            </clipPath></defs>
          </svg>
          <div ref={rigRef} className="wn-hero-3d-rig">
            <div className="wn-hero-3d-halo" aria-hidden="true" />
            <div className="wn-medallion-3d" aria-hidden="true">
              <span className="wn-medallion-3d__orbit" />
              <span className="wn-medallion-3d__rim wn-medallion-3d__rim--2" />
              <span className="wn-medallion-3d__rim" />
              <span className="wn-medallion-3d__face">
                <WahyNamaaEmblem size={54} variant="light" seal decorative />
                <span className="wn-medallion-3d__sheen" />
              </span>
            </div>
            <div className="wn-hero-3d-arch-layer">
              <div className="wn-hero-arch-frame">
                <div className="wn-arch-border"><div><picture>
                  <source type="image/webp" srcSet="/images/hero-wahy-namaa-800.webp 800w, /images/hero-wahy-namaa.webp 1200w" sizes="(max-width: 767px) 92vw, (max-width: 1260px) 48vw, 600px" />
                  <img src="/images/hero-wahy-namaa.jpg" alt={copy.alt || welcomeCopy.en.alt} fetchPriority="high" width="1200" height="900" />
                </picture></div></div>
                <button type="button" aria-haspopup="dialog" className="wn-welcome__lesson" onClick={() => setPreview(true)}>
                  <span className="wn-welcome__play"><Play size={17} fill="currentColor" aria-hidden="true" /></span>
                  <span>{copy.try}<small>{copy.sample}</small></span>
                </button>
              </div>
              <p className="wn-hero-plinth">
                <span className="wn-hero-plinth__ornament" aria-hidden="true">✦</span>
                <span>{copy.homeMotto || welcomeCopy.en.homeMotto}</span>
                <span className="wn-hero-plinth__ornament" aria-hidden="true">✦</span>
              </p>
            </div>
          </div>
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
