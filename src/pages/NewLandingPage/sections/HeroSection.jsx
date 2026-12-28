import { useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Calculator, ChevronDown, Gift, GraduationCap, Play, UsersRound } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { useCommunityImpact } from '../../../hooks/useCommunityImpact';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { HERO_COPY, pickLocale } from '../landingI18n';
import LessonPreview from './LessonPreview';
import { welcomeCopy } from '../welcomeCopy';

export default function HeroSection() {
  const { locale, isRTL } = useI18n();
  const impact = useCommunityImpact();
  const [preview, setPreview] = useState(false);
  const common = pickLocale(HERO_COPY, locale, isRTL);
  const copy = welcomeCopy[locale] || welcomeCopy.en;
  const Arrow = isRTL ? ArrowLeft : ArrowRight;
  const counts = [
    [impact.teachers, copy.faculty],
    [impact.subscribers, copy.students],
  ].filter(([value]) => value > 0);
  const paths = [
    [BookOpen, '/free-trial?audience=men', copy.men],
    [GraduationCap, '/free-trial?audience=women', copy.women],
    [UsersRound, '/free-trial?audience=kids', copy.children],
    [Gift, '/free-trial?audience=gift', copy.gift],
  ];

  return (
    <section className="wn-welcome" aria-labelledby="wn-heading-hero">
      <div className="page-container wn-welcome__grid">
        <div className="wn-welcome__text">
          <div className="wn-welcome__intro">{copy.eyebrow || common.eyebrow}</div>
          <h1 id="wn-heading-hero">
            {copy.first || common.titleTop}
            <strong>{copy.second || common.titleBottom}</strong>
          </h1>
          <p>{copy.description || common.lead}</p>
          <div className="wn-welcome__actions">
            <LocalizedLink to="/free-trial" locale={locale}
              onClick={() => trackIntent('trial_cta', { targetId: 'hero_primary_trial' })}
              onMouseEnter={() => prefetchRoute('/free-trial')}
              className="wn-btn wn-btn--primary wn-btn--lg">
              {copy.trial}<Arrow size={19} aria-hidden="true" />
            </LocalizedLink>
            <a href="#pricing-calculator" className="wn-welcome__cost"><Calculator size={18} aria-hidden="true" />{copy.cost}</a>
          </div>
          <div className="wn-welcome__quick">
            <a href="#teachers">{copy.tutor}<ChevronDown size={16} aria-hidden="true" /></a>
            <a href="#programs">{copy.courses}<ChevronDown size={16} aria-hidden="true" /></a>
          </div>
          {counts.length > 0 && <div className="wn-welcome__stats">
            {counts.map(([value, label]) => (
              <span key={label}><bdi>{value.toLocaleString(locale)}</bdi> {label}</span>
            ))}
          </div>}
        </div>
        <div className="wn-welcome__scene">
          <picture>
            <source type="image/webp" srcSet="/images/hero-wahy-namaa-800.webp 800w, /images/hero-wahy-namaa.webp 1200w" sizes="(max-width: 767px) 92vw, (max-width: 1260px) 48vw, 600px" />
            <img src="/images/hero-wahy-namaa.jpg" alt={copy.alt || ''} fetchPriority="high" width="800" height="597" />
          </picture>
          <button type="button" aria-haspopup="dialog" className="wn-welcome__lesson" onClick={() => setPreview(true)}>
            <span className="wn-welcome__play"><Play size={17} fill="currentColor" aria-hidden="true" /></span>
            <span>{copy.try}<small>{copy.sample}</small></span>
          </button>
        </div>
      </div>
      <nav className="wn-welcome__paths page-container" aria-label={common.divisionsAria}>
        <strong>{copy.choose}</strong>
        {paths.map(([Icon, to, label]) => (
          <LocalizedLink key={to} to={to} locale={locale} onMouseEnter={() => prefetchRoute('/free-trial')}>
            <Icon size={21} strokeWidth={1.65} aria-hidden="true" />
            <span>{label}</span><Arrow size={16} aria-hidden="true" />
          </LocalizedLink>
        ))}
      </nav>
      {preview && <LessonPreview onDismiss={() => setPreview(false)} />}
    </section>
  );
}
