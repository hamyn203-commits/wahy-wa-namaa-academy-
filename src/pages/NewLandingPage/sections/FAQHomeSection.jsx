import { ArrowLeft, ArrowRight, ChevronDown, MessageCircle } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { FAQ_COPY, pickLocale } from '../landingI18nPart2';
import { openWhatsAppCta } from '../../../lib/whatsapp';

const family = {
  ar: ['كيف أحسب تكلفة أكثر من طفل؟', 'اختر عدد المتعلّمين في الحاسبة لترى سعر الفرد وإجمالي الأسرة. قدّم طلبًا منفصلًا لكل طفل، ونراجع توافق الأعمار والمستويات قبل ترتيب حلقة مشتركة.'],
  en: ['How do I estimate the cost for siblings?', 'Select the number of learners in the calculator. You’ll see the individual and family totals. Request a trial for each child so we can check ages and levels before arranging shared lessons.'],
};

export default function FAQHomeSection() {
  const { t, locale, isRTL } = useI18n();
  const copy = pickLocale(FAQ_COPY, locale, isRTL);
  const Arrow = isRTL ? ArrowLeft : ArrowRight;
  const questions = (family[locale] ? [1, 2, 6, 'family', 7] : [9, 6, 7, 4])
    .map(id => id === 'family' ? family[locale] : [t.faq?.['q' + id], t.faq?.['a' + id]])
    .filter(([question, answer]) => question && answer);

  return (
    <section className="wn-answers page-container" id="faq" aria-labelledby="wn-heading-faq">
      <div>
        <h2 id="wn-heading-faq">{t.faq?.title || copy.title}</h2>
        <LocalizedLink to="/faq" locale={locale}>{t.faq?.viewAll || copy.viewAll}<Arrow size={17} /></LocalizedLink>
        <button type="button" onClick={() => openWhatsAppCta({ surface: 'home_faq', target: 'questions' })}>
          <MessageCircle size={18} />{locale === 'ar' ? 'اسألنا عبر واتساب' : 'WhatsApp'}
        </button>
      </div>
      <div>
        {questions.map(([question, answer]) => (
          <details key={question} name="home-faq">
            <summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
