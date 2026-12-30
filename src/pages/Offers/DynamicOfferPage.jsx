import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import LocalizedLink from '../../components/LocalizedLink';
import WahyNamaaEmblem from '../../components/WahyNamaaEmblem';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import { localizedPath } from '../../lib/locale';
import { mergeTrialJourney } from '../../lib/trialJourney';
import { trackIntent } from '../../lib/analytics';
import api from '../../lib/api';
import './offer-pages.css';

function computeRemaining(endsAt) {
  if (!endsAt) return null;
  const diff = new Date(endsAt).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return null;
  const totalSec = Math.floor(diff / 1000);
  return {
    days: Math.floor(totalSec / 86400),
    hours: Math.floor((totalSec % 86400) / 3600),
    minutes: Math.floor((totalSec % 3600) / 60),
    seconds: totalSec % 60,
  };
}

export default function DynamicOfferPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { locale, isRTL } = useI18n();
  const isAr = locale === 'ar';
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;

  const [offer, setOffer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [remaining, setRemaining] = useState(null);

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    setNotFound(false);
    api
      .get(`/api/offers/public/${encodeURIComponent(String(slug || ''))}`)
      .then((res) => {
        if (ignore) return;
        const found = res?.offer || null;
        if (!found) {
          setNotFound(true);
          setOffer(null);
        } else {
          setOffer(found);
          setRemaining(computeRemaining(found.endsAt));
          api.post(`/api/offers/public/${encodeURIComponent(found.slug)}/track`, { action: 'view' }).catch(() => {});
        }
      })
      .catch(() => {
        if (!ignore) {
          setOffer(null);
          setNotFound(true);
        }
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!offer?.endsAt) return undefined;
    const id = window.setInterval(() => {
      setRemaining(computeRemaining(offer.endsAt));
    }, 1000);
    return () => window.clearInterval(id);
  }, [offer?.endsAt]);

  const buildTrialTarget = (item) => {
    const params = new URLSearchParams();
    if (item.targetAudience && item.targetAudience !== 'all') params.set('audience', item.targetAudience);
    if (item.lockedProgram) params.set('program', item.lockedProgram);
    if (item.recommendedPlanKey) params.set('plan', item.recommendedPlanKey);
    if (item.slug) params.set('offer', item.slug);
    const qs = params.toString();
    return qs ? `/free-trial?${qs}` : '/free-trial';
  };

  const handlePrimaryCta = () => {
    if (!offer) return;
    mergeTrialJourney({
      ...(offer.targetAudience && offer.targetAudience !== 'all' ? { relation: offer.targetAudience } : {}),
      ...(offer.lockedProgram ? { program: offer.lockedProgram } : {}),
      ...(offer.recommendedPlanKey ? { planId: offer.recommendedPlanKey } : {}),
      offerSlug: offer.slug,
    });
    trackIntent('offer_cta_click', { targetId: offer.slug });
    api.post(`/api/offers/public/${encodeURIComponent(offer.slug)}/track`, { action: 'cta_click' }).catch(() => {});
    navigate(localizedPath(buildTrialTarget(offer), locale));
  };

  const handleCopyCode = async () => {
    if (!offer?.promoCode) return;
    try {
      await navigator.clipboard.writeText(offer.promoCode);
      toast.success(isAr ? `تم نسخ كود العرض: ${offer.promoCode}` : `Promo code copied: ${offer.promoCode}`);
    } catch {
      toast.error(isAr ? 'تعذّر النسخ التلقائي' : 'Copy failed');
    }
  };

  if (loading) {
    return (
      <>
        <GlobalHeader />
        <main id="main-content" className="min-h-[65vh] grid place-items-center px-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--wn-text-secondary)]">
            <Loader2 size={20} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isAr ? 'جارٍ تحميل تفاصيل العرض...' : 'Loading offer details...'}</span>
          </div>
        </main>
        <GlobalFooter />
      </>
    );
  }

  if (notFound || !offer) {
    return (
      <>
        <GlobalHeader />
        <main id="main-content" className="min-h-[65vh] grid place-items-center px-4 py-16">
          <div className="max-w-lg w-full rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-8 text-center space-y-4">
            <Gift size={40} className="mx-auto text-[var(--wn-text-gold)]" aria-hidden="true" />
            <h1 className="text-2xl font-black text-[var(--wn-heading)]">
              {isAr ? 'انتهت مدة هذا العرض أو لم يعد متاحاً' : 'This offer has ended or is no longer available'}
            </h1>
            <p className="text-sm leading-relaxed text-[var(--wn-text-secondary)]">
              {isAr
                ? 'يمكنك دائماً البدء بحصة تقييم مجانية مباشرة واختيار المعلّم والباقة الأنسب لك أو لأسرتك.'
                : 'You can still start anytime with a complimentary evaluation lesson and choose the best plan for your family.'}
            </p>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <LocalizedLink to="/free-trial" locale={locale} className="wn-btn wn-btn--primary min-h-[46px]">
                <span>{isAr ? 'احجز حصتك المجانية الآن' : 'Book Free Trial Now'}</span>
                <ArrowIcon size={16} aria-hidden="true" />
              </LocalizedLink>
              <LocalizedLink to="/plans" locale={locale} className="wn-btn wn-btn--secondary min-h-[46px]">
                <span>{isAr ? 'تصفّح الباقات' : 'View Plans'}</span>
              </LocalizedLink>
            </div>
          </div>
        </main>
        <GlobalFooter />
      </>
    );
  }

  const title = isAr ? offer.titleAr : (offer.titleEn || offer.titleAr);
  const badge = isAr ? offer.badgeAr : (offer.badgeEn || offer.badgeAr);
  const subtitle = isAr ? offer.subtitleAr : (offer.subtitleEn || offer.subtitleAr);
  const description = isAr ? offer.descriptionAr : (offer.descriptionEn || offer.descriptionAr);
  const discountLabel = isAr ? offer.discountLabelAr : (offer.discountLabelEn || offer.discountLabelAr);
  const ctaLabel = isAr ? offer.ctaLabelAr : (offer.ctaLabelEn || offer.ctaLabelAr);
  const highlights = isAr
    ? (offer.highlightsAr?.length ? offer.highlightsAr : [])
    : (offer.highlightsEn?.length ? offer.highlightsEn : (offer.highlightsAr || []));

  return (
    <>
      <SEOHead
        page={{
          title: `${title} — ${isAr ? 'أكاديمية وَحْيٌ وَنَمَاء' : 'Wahy Wa Namaa Academy'}`,
          description: subtitle || title,
          url: `/offers/${offer.slug}`,
          type: 'website',
        }}
      />
      <GlobalHeader trialPath={buildTrialTarget(offer)} seamlessHero />
      <main id="main-content" tabIndex={-1}>
        <section className="wn-campaign-hero" aria-labelledby="wn-dynamic-offer-title">
          <div className="page-container wn-campaign-hero__inner">
            <div>
              {badge ? (
                <span className="wn-campaign-hero__badge">
                  <Sparkles size={15} aria-hidden="true" />
                  <span>{badge}</span>
                </span>
              ) : null}

              <h1 id="wn-dynamic-offer-title">
                {title}
                {discountLabel ? <strong>{discountLabel}</strong> : null}
              </h1>

              {subtitle ? <p className="wn-campaign-hero__lead">{subtitle}</p> : null}

              {remaining ? (
                <div className="mt-5 inline-flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--wn-border-gold)] bg-[var(--wn-mark-obsidian)]/60 px-4 py-2.5 text-xs font-bold text-[var(--wn-mark-gold-light)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={14} aria-hidden="true" />
                    <span>{isAr ? 'ينتهي العرض خلال:' : 'Offer ends in:'}</span>
                  </span>
                  <span className="font-mono text-sm text-[var(--wn-mark-ivory)]" dir="ltr">
                    {remaining.days}{isAr ? 'ي' : 'd'} : {String(remaining.hours).padStart(2, '0')}{isAr ? 'س' : 'h'} : {String(remaining.minutes).padStart(2, '0')}{isAr ? 'د' : 'm'} : {String(remaining.seconds).padStart(2, '0')}{isAr ? 'ث' : 's'}
                  </span>
                </div>
              ) : null}

              <div className="wn-campaign-hero__actions">
                <button type="button" onClick={handlePrimaryCta} className="wn-campaign-hero__cta">
                  <span>{ctaLabel}</span>
                  <ArrowIcon size={18} aria-hidden="true" />
                </button>
                {offer.promoCode ? (
                  <button type="button" onClick={handleCopyCode} className="wn-campaign-hero__ghost">
                    <Copy size={15} aria-hidden="true" />
                    <span>{isAr ? `كود العرض: ${offer.promoCode}` : `Code: ${offer.promoCode}`}</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div className="wn-campaign-seal-box">
              <WahyNamaaEmblem size={120} variant="light" seal glow decorative />
              <p className="wn-campaign-seal-box__title">
                {discountLabel || (isAr ? 'أول حصة تقييم مجانية بالكامل' : 'First Evaluation Lesson Free')}
              </p>
              <p className="wn-campaign-seal-box__sub">
                {isAr ? 'بلا بطاقة بنكية · معلّمون ومعلّمات مجازون · متابعة أسبوعية' : 'No card required · Certified scholars · Weekly follow-up'}
              </p>
            </div>
          </div>
        </section>

        {(highlights.length > 0 || description) ? (
          <section className="wn-campaign-section">
            <div className="page-container space-y-6">
              {description ? (
                <p className="max-w-3xl text-base leading-8 text-[var(--wn-text-secondary)]">
                  {description}
                </p>
              ) : null}

              {highlights.length > 0 ? (
                <div className="wn-campaign-grid-3">
                  {highlights.map((line, idx) => (
                    <article key={`${idx}-${line.slice(0, 12)}`} className="wn-campaign-card">
                      <span className="wn-campaign-card__icon" aria-hidden="true">
                        <CheckCircle2 size={20} />
                      </span>
                      <p className="text-sm font-bold leading-7 text-[var(--wn-heading)]">{line}</p>
                    </article>
                  ))}
                </div>
              ) : null}

              <div className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-6 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck size={22} className="shrink-0 text-[var(--wn-emerald)] mt-0.5" aria-hidden="true" />
                  <div>
                    <h2 className="text-base font-extrabold text-[var(--wn-heading)]">
                      {isAr ? 'جرّب بنفسك قبل أي التزام مالي' : 'Experience our quality before any payment'}
                    </h2>
                    <p className="text-xs text-[var(--wn-text-secondary)] mt-1">
                      {isAr
                        ? 'احجز حصة تقييم مجانية الآن وسيرسل لك المعلّم تقرير مستوى مكتوب والباقة الأنسب بعد الحصة.'
                        : 'Book a free assessment first; after class you receive a written level report and tailored plan.'}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={handlePrimaryCta} className="wn-btn wn-btn--primary min-h-[46px]">
                  <span>{ctaLabel}</span>
                  <ArrowIcon size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        ) : null}
      </main>
      <GlobalFooter />
    </>
  );
}
