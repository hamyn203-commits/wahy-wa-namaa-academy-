import { useI18n } from '../../../i18n';
import { useMarket } from '../../../context/MarketProvider';
import { formatRegionalMoney } from '../../../lib/regionalPricing';
import { formatImpactCount, shouldShowLiveCommunityCounts } from '../../../lib/communityCounters';
import { useCommunityImpact } from '../../../hooks/useCommunityImpact';
import {
  BookOpen,
  GraduationCap,
  MonitorSmartphone,
  Users,
  ArrowLeft,
  ArrowRight,
  Sparkles,
  HeartHandshake,
  ShieldCheck,
  CheckCircle2,
  Baby,
  Gift,
} from 'lucide-react';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { HERO_COPY, pickLocale } from '../landingI18n';

const TRUST_ICONS = [GraduationCap, BookOpen, MonitorSmartphone, Users];

export default function HeroSection() {
  const { locale, isRTL } = useI18n();
  const { regionalPricing } = useMarket();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(HERO_COPY, locale, isRTL);
  const startingPrice = formatRegionalMoney(
    regionalPricing?.minPriceMinor ?? 1900,
    regionalPricing?.currency || 'EGP',
    locale
  );
  const ctaPrimaryLabel = locale === 'ar' ? 'احجز حصتك التجريبية المجانية' : 'Book your free trial session';
  const impact = useCommunityImpact();
  const showLiveCounts = shouldShowLiveCommunityCounts(impact);
  const teachersCountStr = formatImpactCount(impact.teachers);
  const subscribersCountStr = formatImpactCount(impact.subscribers);
  const ribbonText = showLiveCounts
    ? (isRTL
      ? `انضم إلى ${subscribersCountStr} مشتركاً يتعلمون مع ${teachersCountStr} معلماً ومعلمة معتمدين • حصة التقييم الأولى مجانية`
      : `Join ${subscribersCountStr} learners with ${teachersCountStr} certified teachers • Free assessment session`)
    : (isRTL
      ? 'معلمون ومعلمات معتمدون • حصة تقييم مجانية • خصوصية تامة للسيدات'
      : 'Certified teachers • Free assessment • Full privacy for women');
  const ribbonCta = isRTL ? 'احجز مجاناً' : 'Book free trial';

  const trustItems = copy.trust.map((item, idx) => ({
    icon: TRUST_ICONS[idx] || GraduationCap,
    title: item.title,
    text: item.text,
  }));

  const divisionRoutes = [
    {
      id: 'men',
      to: '/free-trial?audience=men',
      icon: GraduationCap,
      title: isRTL ? 'مسار الرجال' : 'Men',
      meta: isRTL ? 'معلمون رجال' : 'Male teachers',
      variant: 'men',
    },
    {
      id: 'women',
      to: '/free-trial?audience=women',
      icon: HeartHandshake,
      title: isRTL ? 'مسار النساء' : 'Women',
      meta: isRTL ? 'معلمات وخصوصية تامة' : 'Female teachers, full privacy',
      variant: 'women',
    },
    {
      id: 'kids',
      to: '/free-trial?audience=kids',
      icon: Baby,
      title: isRTL ? 'مسار الأطفال' : 'Children',
      meta: isRTL ? 'تأسيس وحفظ مناسب للعمر' : 'Age-aware foundation',
      variant: 'men',
    },
    {
      id: 'gift',
      to: '/free-trial?audience=gift',
      icon: Gift,
      title: isRTL ? 'هدية بر الوالدين' : 'Parents gift',
      meta: isRTL ? 'إهداء حلقة لوالد أو والدة' : 'Gift a class to a parent',
      variant: 'women',
    },
  ];

  return (
    <>
      <div className="wn-v3-ribbon" role="region" aria-label={isRTL ? 'إحصاءات الأكاديمية العالمية' : 'Global academy highlights'}>
        <div className="page-container wn-v3-ribbon__inner">
          <Sparkles size={14} className="wn-v3-ribbon__icon" aria-hidden="true" />
          <span>{ribbonText}</span>
          <LocalizedLink
            to="/free-trial"
            locale={locale}
            onMouseEnter={() => prefetchRoute('/free-trial')}
            className="wn-v3-ribbon__cta"
          >
            <span>{ribbonCta}</span>
            <ArrowIcon size={12} aria-hidden="true" />
          </LocalizedLink>
        </div>
      </div>
      <section aria-labelledby="wn-heading-hero" className="wn-approved-hero">
      <div className="wn-approved-hero__pattern" aria-hidden="true" />

      <div className="page-container wn-approved-hero__layout">
        <div className="wn-approved-hero__copy">
          <span className="wn-approved-eyebrow wn-approved-eyebrow--hero">
            <Sparkles size={14} aria-hidden="true" />
            {copy.eyebrow}
          </span>

          <h1 id="wn-heading-hero" className="wn-approved-hero__title">
            <span>{isRTL ? 'تعلّم أنت أو أطفالك' : 'Learn yourself or with your children'}</span>
            <strong>{isRTL ? 'القرآن الكريم' : 'The Holy Quran'}</strong>
          </h1>

          <p className="wn-approved-hero__lead">
            {isRTL
              ? 'مع نخبة من المعلمين والمعلمات المعتمدين. احجز حصة تقييم مجانية بدون كلمة مرور.'
              : 'With certified male and female teachers. Book a free assessment with no password.'}
          </p>

          <div className="wn-approved-hero__actions">
            <LocalizedLink
              to="/free-trial"
              locale={locale}
              onClick={() => trackIntent('trial_cta', { targetId: 'hero_primary_trial' })}
              onMouseEnter={() => prefetchRoute('/free-trial')}
              className="wn-btn wn-btn--primary wn-btn--lg"
            >
              <span>{ctaPrimaryLabel}</span>
              <ArrowIcon size={18} className="wn-btn__arrow" aria-hidden="true" />
            </LocalizedLink>
          </div>

          <div className="wn-hero-assurance">
            <span>
              <CheckCircle2 size={15} aria-hidden="true" />
              {copy.assuranceFree}
            </span>
            <span>
              <ShieldCheck size={15} aria-hidden="true" />
              {copy.assurancePrice.replace('{price}', startingPrice)}
            </span>
          </div>

          <div className="wn-hero-divisions" aria-label={copy.divisionsAria}>
            <span className="wn-hero-divisions__label">{copy.divisionsLabel}</span>
            <div className="wn-hero-divisions__grid">
              {divisionRoutes.map(({ id, to, icon: Icon, title, meta, variant }) => (
                <LocalizedLink
                  key={id}
                  to={to}
                  locale={locale}
                  onMouseEnter={() => prefetchRoute('/free-trial')}
                  className={`wn-hero-division-card wn-hero-division-card--${variant}`}
                >
                  <span className="wn-hero-division-card__icon" aria-hidden="true">
                    <Icon size={19} strokeWidth={1.75} />
                  </span>
                  <span className="wn-hero-division-card__body">
                    <strong>{title}</strong>
                    <small>{meta}</small>
                  </span>
                  <ArrowIcon size={15} className="wn-hero-division-card__arrow" aria-hidden="true" />
                </LocalizedLink>
              ))}
            </div>
          </div>
        </div>

        <div className="wn-approved-hero__visual wn-v3-hero-arch">
          <picture>
            <source
              type="image/webp"
              srcSet="/images/hero-wahy-namaa-800.webp 800w, /images/hero-wahy-namaa.webp 1200w"
              sizes="(max-width: 767px) 92vw, 1200px"
            />
            <img
              src="/images/hero-wahy-namaa.jpg?v=2"
              alt={copy.imageAlt}
              width="1200"
              height="896"
              loading="eager"
              fetchPriority="high"
            />
          </picture>
          <div className="wn-approved-hero__shade" aria-hidden="true" />
          <div className="wn-hero-orbit wn-hero-orbit--one" aria-hidden="true" />
          <div className="wn-hero-orbit wn-hero-orbit--two" aria-hidden="true" />

          <aside className="wn-approved-verse-card">
            <span className="wn-approved-verse-card__ornament" aria-hidden="true">✦</span>
            <p className="font-quran">وَرَتِّلِ الْقُرْآنَ تَرْتِيلًا</p>
            <span>{copy.verseRef}</span>
          </aside>

          <div className="wn-hero-lens-bar">
            <span className="wn-v3-hero-wave" aria-hidden="true">
              <i /><i /><i /><i /><i /><i /><i />
            </span>
            <div>
              <strong>{copy.lensReciteBadge}</strong>
              <span>{copy.lensReciteDetail}</span>
            </div>
          </div>
        </div>

        <div className="wn-approved-hero__trust wn-approved-hero__trust--wide">
          {trustItems.map(({ icon: Icon, title, text }) => (
            <div key={title} className="wn-approved-trust-item">
              <span className="wn-approved-trust-item__icon" aria-hidden="true"><Icon size={19} strokeWidth={1.8} /></span>
              <span>
                <strong>{title}</strong>
                <small>{text}</small>
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
    </>
  );
}
