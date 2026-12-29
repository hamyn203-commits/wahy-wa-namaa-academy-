import { lessonQuery, quoteQuery } from '../homeLesson';
import { welcomeCopy } from '../welcomeCopy';
import { ArrowLeft, ArrowRight, Calculator, Check, Clock3, Globe, ShieldCheck, Users } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { useMarket } from '../../../context/MarketProvider';
import { formatLocalEquivalent, formatRegionalMoney, resolveRegionalPlanPriceMinor } from '../../../lib/regionalPricing';
import LocalizedLink from '../../../components/LocalizedLink';
import { PROGRAMS_COPY, handleRovingKeyDown, pickLocale } from '../landingI18n';
import { CALCULATOR_COPY } from '../landingI18nPart2';
import './pricing-calculator.css';

const PRIVATE_PACKS = [4, 8, 12, 24];
const GROUP_PACKS = [8, 12, 24];
const PLANS = [
  {
    id: 'focused', packs: GROUP_PACKS,
    ar: { name: 'حلقة جماعية', size: '٣–٥ متعلّمين', duration: '٤٥ دقيقة', note: 'نؤكد الموعد عند اكتمال مجموعة مناسبة للعمر والمستوى.', tag: '' },
    en: { name: 'Group circle', size: '3–5 learners', duration: '45 min', note: 'The schedule is confirmed once there is a suitable group for your age and level.', tag: '' },
  },
  {
    id: 'mini', packs: GROUP_PACKS,
    ar: { name: 'حلقة الإخوة والثنائية', size: '٢–٣ متعلّمين', duration: '٤٥ دقيقة', note: 'نراجع الأعمار والمستويات والمواعيد قبل تأكيد إمكانية الدراسة معًا.', tag: 'مثالية للإخوة' },
    en: { name: 'Siblings or pairs', size: '2–3 learners', duration: '45 min', note: 'We check ages, levels and availability before confirming a shared circle.', tag: 'Great for siblings' },
  },
  {
    id: 'private', packs: PRIVATE_PACKS,
    ar: { name: 'حصص فردية', size: 'متعلّم واحد', duration: '٣٠ دقيقة', note: 'لكل متعلّم حصّة خاصة مع المعلّم. نراجع الوقت معك قبل تأكيده.', tag: 'الأكثر اختياراً' },
    en: { name: 'Private lessons', size: '1 learner', duration: '30 min', note: 'Each learner has a separate one-to-one lesson. We confirm availability with you.', tag: 'Most chosen' },
  },
  {
    id: 'private_intensive', packs: PRIVATE_PACKS,
    ar: { name: 'فردي مكثّف وإجازة', size: 'متعلّم واحد', duration: '٦٠ دقيقة', note: 'للمراجعة المكثّفة أو الاستعداد للإجازة. دخول مسار الإجازة يخضع لتقييم المعلّم.', tag: 'للإجازة والمكثّف' },
    en: { name: 'Intensive or Ijazah', size: '1 learner', duration: '60 min', note: 'For intensive revision or Ijazah preparation. Entry to the Ijazah track requires a teacher assessment.', tag: 'Ijazah & Intensive' },
  },
];
const PLAN_KEYS = PLANS.map(({ id }) => id);
const SECTION_KEYS = ['men_children', 'ladies'];
const LEARNER_COUNTS = [1, 2, 3, 4];

const FAMILY_COPY = {
  ar: { title: 'كم ستكلّفك الحصص؟', intro: 'قارن الباقات، ثم احسب التكلفة لك أو لأسرتك. الحصّة التجريبية مجانية.', count: 'عدد المتعلّمين', per: 'للفرد', family: 'إجمالي الأسرة', trial: 'اطلب حصّة مجانية بهذا الاختيار', compare: 'قارن تفاصيل الباقات', fallback: 'تقدير بأسعار مصر لحين تأكيد بلد التسعير', estimate: 'تقدير لنفس الباقة لكل فرد. نرتّب طلب كل متعلّم على حدة.', currency: 'جنيه مصري', usd: 'دولار أمريكي' },
  en: { title: 'How much will lessons cost?', intro: 'Compare prices for one learner or your family. Your trial lesson is free.', count: 'Number of learners', per: 'per learner', family: 'Family total', trial: 'Request a free trial with this plan', compare: 'Compare plan details', fallback: 'Estimate using Egyptian rates until the pricing country is confirmed', estimate: 'Estimate for the same plan per person. Each learner is arranged separately.', currency: 'Egyptian pounds', usd: 'US dollars' },
};

function countryName(code, locale) {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) || code;
  } catch {
    return code;
  }
}

function ChoiceGroup({ label, options, value, onChange, className, children }) {
  const { isRTL } = useI18n();
  return (
    <div className="wn-calc-group">
      <span className="wn-calc-label">{label}</span>
      <div className={className} role="radiogroup" aria-label={label}>
        {options.map((option) => {
          const active = value === option;
          return (
            <button type="button" role="radio" key={option} tabIndex={active ? 0 : -1}
              className={active ? 'is-active' : ''} aria-checked={active}
              aria-controls="wn-calc-summary-panel" onClick={() => onChange(option)}
              onKeyDown={(event) => handleRovingKeyDown({
                event, keys: options, currentKey: option, onSelect: onChange, isRTL,
              })}
            >
              {children(option, active)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function PricingCalculatorSection({ lesson, choose }) {
  const { locale, isRTL } = useI18n();
  const { regionalPricing } = useMarket();
  const Arrow = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(CALCULATOR_COPY, locale, isRTL);
  const family = pickLocale(FAMILY_COPY, locale, isRTL);
  const { section, plan, learners, sessions, program, audience } = lesson;
  const labels = welcomeCopy[locale] || welcomeCopy.en;
  const audienceName = labels[audience === 'kids' ? 'children' : audience];
  const course = pickLocale(PROGRAMS_COPY, locale, isRTL).programs.find(item => item.id === program);
  const programName = program === 'kids' && locale === 'ar' ? 'تأسيس القراءة' : course?.title;
  const active = PLANS.find((item) => item.id === plan);
  const details = pickLocale(active, locale, isRTL);
  const { currency, countryCode, localCurrencyHint, loaded } = regionalPricing;
  const money = (amount) => formatRegionalMoney(amount, currency, locale);
  const sessionWord = (count) => (locale === 'ar' && count > 10 ? copy.sessionSingular : copy.sessionPlural);
  const countText = (count) => `${count} ${sessionWord(count)}`;
  const rate = resolveRegionalPlanPriceMinor(regionalPricing, plan, sessions);
  const perLearner = rate * sessions;
  const total = perLearner * learners;
  const localHint = formatLocalEquivalent(total, currency, localCurrencyHint, isRTL);
  const params = quoteQuery(lesson, countryCode);
  const trial = '/free-trial?' + lessonQuery(lesson);
  const onlyIntensive = program === 'ijazah';

  return (
    <section aria-labelledby="wn-heading-calculator" className="wn-home-section wn-home-section--white" id="pricing-calculator">
      <div className="page-container">
        <div className="wn-approved-section-heading">
          <span className="wn-approved-eyebrow"><Calculator size={14} aria-hidden="true" />{copy.eyebrow}</span>
          <h2 id="wn-heading-calculator">{FAMILY_COPY[locale]?.title || copy.title}</h2>
          {program || audience ? (
            <div className="wn-lesson-summary">
              <strong>{[audienceName, programName].filter(Boolean).join(' · ')}</strong>
              {program && <button type="button" onClick={() => choose('program', '')}>
                {locale === 'ar' ? 'كل الباقات' : family.compare}
              </button>}
              <LocalizedLink to={trial} locale={locale}>{locale === 'ar' ? 'جرّب مجانًا قبل اختيار الباقة' : labels.trial}<Arrow size={16} /></LocalizedLink>
            </div>
          ) : <p>{family.intro}</p>}
        </div>
        <div className="wn-calc-shell">
          <div className="wn-calc-controls">
            <div className="wn-quote-line">
              <ChoiceGroup label={copy.sectionAria} className="wn-quote-tabs" options={SECTION_KEYS} value={section} onChange={value => choose('section', value)}>
                {(key) => key === 'ladies' ? copy.womenTitle : copy.menTitle}
              </ChoiceGroup>
              <ChoiceGroup label={family.count} className="wn-quote-tabs" options={LEARNER_COUNTS} value={learners} onChange={value => choose('learners', value)}>
                {(count) => count}
              </ChoiceGroup>
            </div>
            <ChoiceGroup label={copy.planAria} className="wn-quote-plans" options={onlyIntensive ? ['private_intensive'] : PLAN_KEYS} value={plan} onChange={value => choose('plan', value)}>
              {(key, selected) => {
                const item = PLANS.find((entry) => entry.id === key);
                const info = pickLocale(item, locale, isRTL);
                // Compare the same number of sessions where possible and flag the group minimum.
                const count = item.packs.includes(sessions) ? sessions : item.packs[0];
                const amount = count * resolveRegionalPlanPriceMinor(regionalPricing, key, count);
                return (
                  <>
                    <span className="wn-quote-name">
                      <span className="wn-quote-name__wrap">
                        <strong>{info.name}</strong>
                        {info.tag ? <em className="wn-quote-tag">{info.tag}</em> : null}
                      </span>
                      {selected && <Check size={19} aria-hidden="true" />}
                    </span>
                    <span>{info.size} · {info.duration}</span>
                    <span className="wn-quote-cost">
                      <bdi>{money(amount)}</bdi>
                      <small>{countText(count)} · {family.per}</small>
                    </span>
                  </>
                );
              }}
            </ChoiceGroup>
            <ChoiceGroup label={copy.packsAria + ' · ' + family.per} className="wn-quote-tabs" options={active.packs} value={sessions} onChange={value => choose('sessions', value)}>
              {countText}
            </ChoiceGroup>
          </div>
          <aside id="wn-calc-summary-panel" className="wn-calc-summary" aria-live="polite" aria-atomic="true">
            <span className="wn-calc-summary__pill">
              <Globe size={15} aria-hidden="true" />
              {countryName(countryCode, locale)} · {currency === 'USD' ? family.usd : family.currency}
            </span>
            {!loaded && <div className="wn-quote-hint">{family.fallback}</div>}
            <div className="wn-calc-summary__header">
              <h3>{details.name}</h3>
              <p>{section === 'ladies' ? copy.womenTitle : copy.menTitle}</p>
            </div>
            <div className="wn-calc-summary__specs">
              <span><Users size={15} aria-hidden="true" />{details.size}</span>
              <span><Clock3 size={15} aria-hidden="true" />{details.duration}</span>
            </div>
            <div className="wn-calc-summary__pricing">
              <div className="wn-calc-summary__row"><span>{copy.pricePerSessionLabel}</span><bdi>{money(rate)}</bdi></div>
              <div className="wn-calc-summary__row"><span>{copy.packsAria} · {family.per}</span><bdi>{sessions}</bdi></div>
              {learners > 1 && (
                <>
                  <div className="wn-calc-summary__row"><span>{copy.packageTotalLabel} · {family.per}</span><bdi>{money(perLearner)}</bdi></div>
                  <div className="wn-calc-summary__row"><span>{family.count}</span><bdi>{learners}</bdi></div>
                </>
              )}
              <div className="wn-calc-summary__total">
                <span>{learners > 1 ? family.family : copy.packageTotalLabel + ' · ' + family.per}</span>
                <strong><bdi>{money(total)}</bdi></strong>
              </div>
              {localHint && <small>{localHint}</small>}
            </div>
            <p className="wn-quote-hint">{details.note} {learners > 1 && family.estimate}</p>
            <div className="wn-calc-summary__actions">
              <LocalizedLink to={`/free-trial?${params}`} locale={locale} className="wn-btn wn-btn--light wn-btn--lg wn-btn--block">
                {family.trial}<Arrow size={17} aria-hidden="true" />
              </LocalizedLink>
              <span className="wn-calc-summary__reassure">
                <ShieldCheck size={14} aria-hidden="true" />
                {locale === 'ar'
                  ? 'التقييم الأول مجاني ١٠٠٪ — لا يُطلب منك دفع الآن'
                  : 'First evaluation is 100% free — zero upfront payment'}
              </span>
              <LocalizedLink to={`/plans?${params}`} locale={locale} className="wn-quote-compare">{family.compare}</LocalizedLink>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
