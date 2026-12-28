import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { trackIntent } from '../../../lib/analytics';
import { CTA_COPY, pickLocale } from '../landingI18nPart2';
import { welcomeCopy } from '../welcomeCopy';

export default function CTASection({ trialPath = '/free-trial' }) {
  const { locale, isRTL } = useI18n();
  const copy = pickLocale(CTA_COPY, locale, isRTL);
  const titles = { ar: 'محتار من أين تبدأ؟', en: 'Unsure where to begin?' };
  const details = { ar: 'نساعدك في تحديد المستوى واختيار المعلّم. يمكنك تجربة الحصّة قبل اختيار أي باقة.', en: 'Try a free lesson and get help finding a teacher and a starting point.' };
  return (
    <section id="cta" className="wn-closing page-container" aria-labelledby="wn-heading-cta">
      <div className="wn-closing__inner">
        <div><h2 id="wn-heading-cta">{titles[locale] || copy.title}</h2>
          <p>{details[locale] || copy.lead}</p></div>
        <div>
          <LocalizedLink to={trialPath} locale={locale} onClick={() => trackIntent('trial_cta', { targetId: 'final_cta_trial' })}>
            {welcomeCopy[locale]?.trial || copy.primary}
          </LocalizedLink>
          <LocalizedLink to="/contact" locale={locale}>{copy.secondary}</LocalizedLink>
        </div>
      </div>
    </section>
  );
}
