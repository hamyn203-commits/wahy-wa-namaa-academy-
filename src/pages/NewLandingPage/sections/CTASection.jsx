import { ArrowLeft, ArrowRight, CheckCircle2, MessageCircle } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import WahyNamaaEmblem from '../../../components/WahyNamaaEmblem';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { openWhatsAppCta } from '../../../lib/whatsapp';
import { CTA_COPY, pickLocale } from '../landingI18nPart2';
import { welcomeCopy } from '../welcomeCopy';

export default function CTASection({ trialPath = '/free-trial' }) {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(CTA_COPY, locale, isRTL);
  const isAr = locale === 'ar';
  const titles = { ar: 'ابدأ رحلتك مع القرآن اليوم', en: 'Begin your Quran journey today' };
  const details = {
    ar: 'نساعدك في تحديد المستوى واختيار المعلّم الأنسب لك أو لأسرتك — جرّب الحصّة التقييمية مجاناً قبل أي التزام.',
    en: 'Try a complimentary assessment lesson to discover your level and meet the right certified teacher with zero obligation.',
  };
  const pills = isAr
    ? ['حصّة تقييم مجانية ١٠٠٪', 'بلا بطاقة بنكية أو كلمة مرور', 'تأكيد سريع عبر واتساب']
    : ['100% Free Evaluation', 'No Card or Password Needed', 'Instant WhatsApp Confirmation'];

  return (
    <section id="cta" className="wn-closing page-container" aria-labelledby="wn-heading-cta">
      <div className="wn-closing__inner">
        <div className="wn-closing__brand">
          <WahyNamaaEmblem size={78} variant="light" seal glow decorative />
          <div>
            <h2 id="wn-heading-cta">{titles[locale] || copy.title}</h2>
            <p>{details[locale] || copy.lead}</p>
            <div className="wn-closing__pills">
              {pills.map((pill) => (
                <span key={pill}>
                  <CheckCircle2 size={14} aria-hidden="true" />
                  {pill}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="wn-closing__actions">
          <LocalizedLink
            to={trialPath}
            locale={locale}
            onMouseEnter={() => prefetchRoute('/free-trial')}
            onClick={() => trackIntent('trial_cta', { targetId: 'final_cta_trial' })}
            className="wn-closing__cta-primary"
          >
            <span>{welcomeCopy[locale]?.trial || copy.primary}</span>
            <ArrowIcon size={17} aria-hidden="true" />
          </LocalizedLink>
          <button
            type="button"
            onClick={() => openWhatsAppCta({ surface: 'home_final_cta', target: 'advisor' })}
            className="wn-closing__cta-ghost"
          >
            <MessageCircle size={17} aria-hidden="true" />
            <span>{isAr ? 'تواصل عبر واتساب' : 'Chat on WhatsApp'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
