import { ArrowLeft, ArrowRight, ChevronDown, HelpCircle, MessageCircle } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { FAQ_COPY, pickLocale } from '../landingI18nPart2';
import { openWhatsAppCta } from '../../../lib/whatsapp';

const CURATED_FAQ = {
  ar: [
    [
      'هل الحصّة التقييمية الأولى مجانية فعلاً دون بطاقة بنكية أو إنشاء حساب؟',
      'نعم، ١٠٠٪ مجانية ودون أي التزام مالي. تختار الفئة والبرنامج وتترك اسمك ورقم الواتساب في أقل من ٣٠ ثانية، ثم نؤكد معك الموعد وتجرّب المعلّم قبل أن تختار أي باقة.',
    ],
    [
      'هل قسم السيدات والفتيات منفصل تماماً وبخصوصية كاملة؟',
      'بالتأكيد. قسم السيدات مخصّص للمعلّمات المجازات فقط، ولا تُعرض أي صور شخصية للمعلّمات في الموقع، كما تُسند الفتيات فوق ١٠ سنوات تلقائياً إلى معلّمات إلا برغبة صريحة من ولي الأمر.',
    ],
    [
      'كيف أُسجّل أكثر من طفل (أولاد وبنات) أو لنفسي ولأطفالي معاً؟',
      'أثناء طلب الحصّة المجانية أو من لوحة ولي الأمر يمكنك إضافة أكثر من طفل بحساب عائلي واحد مع تحديد عمر وجنس كل متعلّم، وتابع الحضور والواجبات الصوتية وتقارير الواتساب لكل ابن في شاشة واحدة.',
    ],
    [
      'كيف تعمل مبادرة إهداء برّ الوالدين لكبار السن؟',
      'تسجّل اسم والدك أو والدتك ورقم واتسابك أنت لتنسيق الموعد والدفع. قبل كل حصة نرسل لهما رابط دخول مباشر بضغطة واحدة دون كلمات مرور، مع معلّم صبور للوالد أو معلّمة للوالدة وبطاقة إهداء رقمية مجانية.',
    ],
    [
      'هل يمكنني سماع تلاوة المعلّم ومراجعة إجازاته قبل الحجز؟',
      'نعم، لكل معلّم ملف أعمال حيّ ورابط خاص يضم تلاواته ومقاطعه التعليمية وإجازاته بالسند المتصل — وجميع التسجيلات والفيديوهات تمرّ بمراجعة الإدارة قبل النشر لضمان الجودة والانضباط.',
    ],
    [
      'هل أستطيع تغيير الموعد أو الاعتذار إذا طرأ ظرف للأسرة؟',
      'نعم بكل مرونة. يمكنك تأكيد الحضور أو الاعتذار قبل موعد الحصة بـ ٦ ساعات على الأقل لتحفظ حقك في حصة تعويضية مجانية، كما يمكنك مراسلة المعلّم مباشرة داخل المنصة لتنسيق الوقت الأنسب.',
    ],
  ],
  en: [
    [
      'Is the first evaluation session truly free with no card or upfront account?',
      'Yes, 100% free with zero obligation. Pick who is learning, choose a track, and leave your WhatsApp in under 30 seconds — experience the teaching quality before selecting any plan.',
    ],
    [
      'Is the Ladies & Girls section completely private with female scholars only?',
      'Absolutely. Women and girls are matched exclusively with certified female teachers. No personal photos of female scholars are displayed publicly, and girls aged 10+ are automatically placed with female teachers unless a guardian explicitly chooses otherwise.',
    ],
    [
      'Can I enroll multiple children or both myself and my kids under one family?',
      'Yes. You can add multiple learners in one family trial or Guardian Portal — tracking attendance, voice homework, and instant WhatsApp reports for each child, with a safe Kid-Code login for their tablet.',
    ],
    [
      'How does the Gift a Parent initiative work for elderly fathers or mothers?',
      'You handle scheduling and billing while your parent joins with a single WhatsApp tap — no passwords or complex apps. Fathers study with patient male scholars and mothers with female scholars, plus a bespoke digital gift card.',
    ],
    [
      'Can I listen to a teacher’s recitation and review credentials before booking?',
      'Yes. Every scholar has a living portfolio page with approved recitations, teaching clips, and verified Ijazah credentials — every audio and video recording is admin-reviewed before going live.',
    ],
    [
      'What if our family schedule changes or we need to reschedule a class?',
      'Schedules stay flexible. Excusing a session at least 6 hours in advance preserves a complimentary makeup class, and you can coordinate alternative times directly inside the platform.',
    ],
  ],
};

export default function FAQHomeSection() {
  const { t, locale, isRTL } = useI18n();
  const copy = pickLocale(FAQ_COPY, locale, isRTL);
  const Arrow = isRTL ? ArrowLeft : ArrowRight;
  const isAr = locale === 'ar';
  const questions = CURATED_FAQ[locale]
    || [9, 6, 7, 4]
      .map((id) => [t.faq?.['q' + id], t.faq?.['a' + id]])
      .filter(([question, answer]) => question && answer);

  return (
    <section className="wn-answers-band" id="faq" aria-labelledby="wn-heading-faq">
      <div className="wn-answers page-container">
        <div className="wn-answers__lead">
          <span className="wn-next-steps__eyebrow">
            <HelpCircle size={14} aria-hidden="true" />
            {isAr ? 'إجابات شفافة قبل أن تبدأ' : 'CLEAR ANSWERS BEFORE YOU START'}
          </span>
          <h2 id="wn-heading-faq">{t.faq?.title || copy.title}</h2>
          <p className="wn-answers__sub">
            {isAr
              ? 'كل ما يهم ولي الأمر والدارس عن الخصوصية والتجربة المجانية ومتابعة الأبناء وبرّ الوالدين.'
              : 'Everything families and learners ask about privacy, free evaluations, siblings, and gifting parents.'}
          </p>
          <div className="wn-answers__actions">
            <button
              type="button"
              className="wn-answers__wa-btn"
              onClick={() => openWhatsAppCta({ surface: 'home_faq', target: 'questions' })}
            >
              <MessageCircle size={18} aria-hidden="true" />
              <span>{isAr ? 'اسأل مستشارنا عبر واتساب' : 'Ask us on WhatsApp'}</span>
            </button>
            <LocalizedLink to="/faq" locale={locale} className="wn-answers__all-link">
              <span>{t.faq?.viewAll || copy.viewAll}</span>
              <Arrow size={17} aria-hidden="true" />
            </LocalizedLink>
          </div>
        </div>
        <div className="wn-answers__list">
          {questions.map(([question, answer], idx) => (
            <details key={question} name="home-faq" open={idx === 0}>
              <summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
