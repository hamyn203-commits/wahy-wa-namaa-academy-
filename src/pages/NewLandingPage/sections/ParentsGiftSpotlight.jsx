import { ArrowLeft, ArrowRight, Gift, HeartHandshake, MessageCircle, ShieldCheck } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import WahyNamaaEmblem from '../../../components/WahyNamaaEmblem';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';

export default function ParentsGiftSpotlight() {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const isAr = locale === 'ar';

  const highlights = isAr
    ? [
        {
          icon: MessageCircle,
          title: 'دخول بضغطة واحدة عبر واتساب',
          text: 'نرسل لوالدك أو والدتك رابط الحلقة مباشرة قبل الموعد دون كلمات مرور أو خطوات معقّدة.',
        },
        {
          icon: HeartHandshake,
          title: 'رفق وصبر وخصوصية تامة',
          text: 'شيخ متقن للوالد أو معلمة متقنة للوالدة في قسم السيدات، بوتيرة هادئة تناسب كبار السن.',
        },
        {
          icon: ShieldCheck,
          title: 'المتابعة والفواتير لدى المُهدي',
          text: 'تبقى أمور التنسيق والدفع لديك بهدوء، مع إمكانية تصميم بطاقة إهداء رقمية باسمهم.',
        },
      ]
    : [
        {
          icon: MessageCircle,
          title: 'One-tap WhatsApp class entry',
          text: 'We send your parent a direct class link before each session — zero passwords or setup.',
        },
        {
          icon: HeartHandshake,
          title: 'Patient, gentle pacing & privacy',
          text: 'A male teacher for fathers or a female teacher for mothers, tailored calmly to their pace.',
        },
        {
          icon: ShieldCheck,
          title: 'Billing stays with the gift giver',
          text: 'All coordination and renewal details stay with you, plus a bespoke digital gift card.',
        },
      ];

  return (
    <section className="wn-gift-spotlight" id="parents-gift" aria-labelledby="wn-heading-gift">
      <div className="page-container">
        <div className="wn-gift-spotlight__card">
          <div className="wn-gift-spotlight__split">
            <div className="wn-gift-spotlight__content">
              <div className="wn-gift-spotlight__head">
                <span className="wn-gift-spotlight__eyebrow">
                  <Gift size={15} aria-hidden="true" />
                  {isAr ? 'مبادرة برّ الوالدين · صدقة جارية' : 'Gift a Quran Journey'}
                </span>
                <h2 id="wn-heading-gift">
                  {isAr ? 'أهدِ والدك أو والدتك صحبة القرآن دون أي تعقيد تقني' : 'Gift your father or mother live Quran lessons with zero tech friction'}
                </h2>
                <p>
                  {isAr
                    ? 'ابدأ بحصّة تقييم مجانية لتطمئن على ارتياح والدك أو والدتك مع المعلّم، ونتولى عنهما كل التذكير والدخول.'
                    : 'Start with a free assessment lesson so your parent feels comfortable with their teacher while we handle reminders and joining.'}
                </p>
              </div>

              <div className="wn-gift-spotlight__grid">
                {highlights.map(({ icon: Icon, title, text }) => (
                  <div key={title} className="wn-gift-spotlight__item">
                    <span className="wn-gift-spotlight__icon" aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <div>
                      <h3>{title}</h3>
                      <p>{text}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="wn-gift-spotlight__actions">
                <LocalizedLink
                  to="/free-trial?audience=gift"
                  locale={locale}
                  onMouseEnter={() => prefetchRoute('/free-trial')}
                  onClick={() => trackIntent('trial_cta', { targetId: 'parents_gift_spotlight' })}
                  className="wn-gift-spotlight__cta-gold"
                >
                  <span>{isAr ? 'أهدِ والديك حصّة مجانية الآن' : 'Gift a free trial lesson'}</span>
                  <ArrowIcon size={17} aria-hidden="true" />
                </LocalizedLink>
                <LocalizedLink
                  to="/offers/parents-gift"
                  locale={locale}
                  className="wn-gift-spotlight__cta-ghost"
                >
                  <Gift size={17} aria-hidden="true" />
                  <span>{isAr ? 'صمّم بطاقة إهداء باسم والديك' : 'Create a digital gift card'}</span>
                </LocalizedLink>
              </div>
            </div>

            <div className="wn-gift-plaque-3d">
              <LocalizedLink to="/offers/parents-gift" locale={locale} className="wn-gift-plaque-3d__card">
                <span className="wn-gift-plaque-3d__frame" aria-hidden="true" />
                <WahyNamaaEmblem size={76} variant="light" seal decorative />
                <span className="wn-gift-plaque-3d__label">
                  {isAr ? 'بطاقة إهداء برّ الوالدين' : 'BESPOKE DIGITAL GIFT CARD'}
                </span>
                <h3 className="wn-gift-plaque-3d__title">
                  {isAr ? 'إلى والديّ الغاليين' : 'To My Dear Parents'}
                </h3>
                <p className="wn-gift-plaque-3d__quote">
                  {isAr
                    ? '«أغلى هدية أقدّمها لكما: صحبة كتاب الله مع معلّم متقن بضغطة واحدة من البيت»'
                    : '“The most meaningful gift: gentle 1-on-1 Quran companionship right from home.”'}
                </p>
                <span className="wn-gift-plaque-3d__cta">
                  {isAr ? 'اكتب الاسم وحمّل البطاقة مجاناً ←' : 'Personalize & download free →'}
                </span>
              </LocalizedLink>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
