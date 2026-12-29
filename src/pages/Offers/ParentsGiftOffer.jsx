import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Gift,
  HeartHandshake,
  MessageCircle,
  Share2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import LocalizedLink from '../../components/LocalizedLink';
import WahyNamaaEmblem from '../../components/WahyNamaaEmblem';
import { mergeTrialJourney } from '../../lib/trialJourney';
import { trackIntent } from '../../lib/analytics';
import './offer-pages.css';

const MESSAGE_PRESETS = {
  ar: [
    'أغلى هدية أقدّمها لك: صحبة كتاب الله مع معلّم متقن ورفيق، في وقتٍ يناسبك وبضغطة واحدة من بيتك.',
    'إلى من علّماني معنى العطاء: أهديكما رحلة نورٍ وسكينة مع القرآن الكريم في أكاديمية وَحْيٌ وَنَمَاء.',
    'جعل الله القرآن ربيع قلبك ونور صدرك — حجزتُ لك حصة تقييم مجانية لتبدأ رحلتك بكل يسر وهدوء.',
  ],
  en: [
    'The most meaningful gift I could offer you: gentle, 1-on-1 Quran companionship from home with zero technical hassle.',
    'To the one who gave me everything: a calm, dedicated Quran journey with a certified teacher at Wahy Wa Namaa Academy.',
    'May the Quran bring light and tranquility to your heart — your complimentary evaluation lesson awaits.',
  ],
};

function readToken(name, fallback) {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function drawRoyalSeal(ctx, cx, cy, size, primary, accent) {
  if (typeof Path2D === 'undefined') return;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 240, size / 240);
  ctx.fillStyle = accent;
  ctx.fill(
    new Path2D('M72 22 H168 L218 72 V168 L168 218 H72 L22 168 V72 Z M76 31 H164 L209 76 V164 L164 209 H76 L31 164 V76 Z'),
    'evenodd'
  );
  ctx.fillStyle = primary;
  ctx.fill(new Path2D('M120 38 L125 43 L120 48 L115 43 Z'));
  ctx.fill(new Path2D('M120 192 L125 197 L120 202 L115 197 Z'));
  ctx.translate(120, 120);
  ctx.scale(0.64, 0.64);
  ctx.translate(-120, -118);
  ctx.fillStyle = primary;
  ctx.fill(new Path2D('M30 58 L50 44 V130 H110 V58 L130 44 V138 L118 150 H42 L30 138 Z'));
  ctx.fillStyle = accent;
  ctx.fill(new Path2D('M80 65 Q83.8 78.2 97 82 Q83.8 85.8 80 99 Q76.2 85.8 63 82 Q76.2 78.2 80 65 Z'));
  ctx.fill(
    new Path2D(
      'M162 50 H198 L210 62 V178 L198 190 H42 L26 170 H190 V110 H162 L150 98 V62 Z '
      + 'M174 70 H186 L190 74 V86 L186 90 H174 L170 86 V74 Z'
    ),
    'evenodd'
  );
  ctx.restore();
}

function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export default function ParentsGiftOffer() {
  const { locale, isRTL } = useI18n();
  const isAr = locale === 'ar';
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const presets = isAr ? MESSAGE_PRESETS.ar : MESSAGE_PRESETS.en;

  const [recipientType, setRecipientType] = useState('mother');
  const [recipientName, setRecipientName] = useState(isAr ? 'أمي الحبيبة' : 'My Dear Mother');
  const [senderName, setSenderName] = useState('');
  const [message, setMessage] = useState(presets[0]);
  const [downloading, setDownloading] = useState(false);

  const relationOptions = isAr
    ? [
        { id: 'mother', label: 'لوالدتي', defaultName: 'أمي الحبيبة' },
        { id: 'father', label: 'لوالدي', defaultName: 'والدي الغالي' },
        { id: 'both', label: 'لوالديّ معاً', defaultName: 'والديّ الغاليين' },
      ]
    : [
        { id: 'mother', label: 'For my Mother', defaultName: 'My Dear Mother' },
        { id: 'father', label: 'For my Father', defaultName: 'My Dear Father' },
        { id: 'both', label: 'For Both Parents', defaultName: 'My Dear Parents' },
      ];

  const handleSelectRelation = (opt) => {
    setRecipientType(opt.id);
    if (!recipientName.trim() || relationOptions.some((o) => o.defaultName === recipientName.trim())) {
      setRecipientName(opt.defaultName);
    }
  };

  const handleDownloadCard = async () => {
    if (downloading || typeof document === 'undefined') return;
    setDownloading(true);
    try {
      await document.fonts?.ready;
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 1500;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const obsidian = readToken('--wn-mark-obsidian', 'rgb(4, 30, 22)');
      const emerald = readToken('--wn-mark-emerald', 'rgb(7, 56, 42)');
      const ivory = readToken('--wn-mark-ivory', 'rgb(250, 247, 240)');
      const gold = readToken('--wn-mark-gold', 'rgb(200, 160, 75)');
      const goldLight = readToken('--wn-mark-gold-light', 'rgb(231, 202, 126)');

      const grad = ctx.createRadialGradient(340, 420, 40, 600, 750, 1100);
      grad.addColorStop(0, emerald);
      grad.addColorStop(1, obsidian);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1200, 1500);

      ctx.strokeStyle = gold;
      ctx.lineWidth = 6;
      ctx.strokeRect(48, 48, 1104, 1404);
      ctx.lineWidth = 2;
      ctx.strokeRect(72, 72, 1056, 1356);

      drawRoyalSeal(ctx, 600, 260, 220, ivory, goldLight);

      ctx.textAlign = 'center';
      ctx.direction = isAr ? 'rtl' : 'ltr';
      ctx.fillStyle = goldLight;
      ctx.font = '700 28px Cairo, Tajawal, sans-serif';
      ctx.fillText(isAr ? 'مبادرة برّ الوالدين · أكاديمية وَحْيٌ وَنَمَاء' : 'PARENTS GIFT INITIATIVE · WAHY WA NAMAA ACADEMY', 600, 435);

      ctx.fillStyle = ivory;
      ctx.font = '700 76px Amiri, serif';
      ctx.fillText(recipientName.trim() || (isAr ? 'والدي الغالي' : 'My Dear Parent'), 600, 585);

      ctx.strokeStyle = gold;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(410, 635);
      ctx.lineTo(790, 635);
      ctx.stroke();

      ctx.fillStyle = ivory;
      ctx.font = '400 38px Amiri, Tajawal, serif';
      const lines = wrapText(ctx, message, 900);
      lines.forEach((ln, idx) => {
        ctx.fillText(ln, 600, 745 + idx * 66);
      });

      if (senderName.trim()) {
        ctx.fillStyle = goldLight;
        ctx.font = '700 34px Cairo, Tajawal, sans-serif';
        ctx.fillText(isAr ? `مع كل الحب والدعاء — ${senderName.trim()}` : `With love & dua — ${senderName.trim()}`, 600, 1120);
      }

      ctx.fillStyle = goldLight;
      ctx.font = '700 40px Amiri, serif';
      ctx.fillText(isAr ? 'وَحْيٌ يُتلى… وأثرٌ ينمو' : 'Rooted in Revelation. Alive in Growth.', 600, 1295);

      ctx.fillStyle = ivory;
      ctx.font = '600 24px Cairo, sans-serif';
      ctx.direction = 'ltr';
      ctx.fillText('wahywanamaa.com', 600, 1365);

      const link = document.createElement('a');
      link.download = 'wahy-wa-namaa-parents-gift-card.png';
      link.href = canvas.toDataURL('image/png');
      link.click();
      trackIntent('parents_gift_card_download', { recipientType });
    } finally {
      setDownloading(false);
    }
  };

  const whatsappShareHref = () => {
    const text = isAr
      ? `إهداء من القلب إلى ${recipientName || 'والديّ'}\n\n${message}\n${senderName ? `— ${senderName}\n` : ''}\nأكاديمية وَحْيٌ وَنَمَاء — وَحْيٌ يُتلى… وأثرٌ ينمو\nhttps://wahywanamaa.com/ar/offers/parents-gift`
      : `A gift from the heart to ${recipientName || 'my parent'}\n\n${message}\n${senderName ? `— ${senderName}\n` : ''}\nWahy Wa Namaa Academy — Rooted in Revelation. Alive in Growth.\nhttps://wahywanamaa.com/en/offers/parents-gift`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  };

  const trialLink = `/free-trial?audience=gift`;

  const primeGiftJourney = () => {
    mergeTrialJourney({
      audience: 'gift',
      section: recipientType === 'mother' ? 'ladies' : 'men_children',
    });
    trackIntent('trial_cta', { targetId: 'parents_gift_offer_page', recipientType });
  };

  return (
    <>
      <SEOHead
        page={{
          title: isAr
            ? 'هدية برّ الوالدين — أكاديمية وَحْيٌ وَنَمَاء'
            : 'Gift a Quran Journey to Your Parents — Wahy Wa Namaa Academy',
          description: isAr
            ? 'أهدِ والدك أو والدتك حصص قرآن مباشرة بضغطة واحدة عبر واتساب وبدون تعقيد تقني، مع بطاقة إهداء رقمية فاخرة وحصة تقييم مجانية.'
            : 'Gift your father or mother gentle live 1-on-1 Quran lessons with one-tap WhatsApp joining and a bespoke digital gift card.',
          url: '/offers/parents-gift',
          type: 'website',
        }}
      />
      <GlobalHeader trialPath={trialLink} seamlessHero />
      <main id="main-content" tabIndex={-1}>
        <section className="wn-campaign-hero" aria-labelledby="wn-gift-hero-title">
          <div className="page-container wn-campaign-hero__inner">
            <div>
              <span className="wn-campaign-hero__badge">
                <Gift size={16} aria-hidden="true" />
                {isAr ? 'مبادرة برّ الوالدين · وَحْيٌ يُتلى وأثرٌ ينمو' : 'Parents Gift Initiative · Rooted in Revelation'}
              </span>
              <h1 id="wn-gift-hero-title">
                {isAr ? 'أهدِ والدك أو والدتك' : 'Gift Your Parent'}
                <strong>{isAr ? 'صحبة القرآن الكريم بكل يسر وسكينة' : 'a Calm, 1-on-1 Quran Journey'}</strong>
              </h1>
              <p className="wn-campaign-hero__lead">
                {isAr
                  ? 'نرتّب لوالديك حصّة تقييم مجانية مع شيخ متقن للوالد أو معلمة متقنة للوالدة في قسم السيدات — دخول بضغطة واحدة عبر واتساب، والمتابعة والتنسيق معك أنت بالكامل.'
                  : 'We arrange a complimentary assessment lesson with a patient male teacher for fathers or a female teacher for mothers — one-tap WhatsApp joining, while all billing and scheduling stay smoothly with you.'}
              </p>
              <div className="wn-campaign-hero__actions">
                <LocalizedLink
                  to={trialLink}
                  locale={locale}
                  onClick={primeGiftJourney}
                  className="wn-campaign-hero__cta"
                >
                  <span>{isAr ? 'احجز حصة تقييم مجانية لوالديك' : 'Book a free assessment for your parent'}</span>
                  <ArrowIcon size={18} aria-hidden="true" />
                </LocalizedLink>
                <a href="#gift-card-studio" className="wn-campaign-hero__ghost">
                  <Sparkles size={17} aria-hidden="true" />
                  <span>{isAr ? 'صمّم بطاقة الإهداء الرقمية' : 'Design your digital gift card'}</span>
                </a>
              </div>
            </div>

            <div className="wn-campaign-seal-box">
              <WahyNamaaEmblem size={124} variant="light" seal glow decorative />
              <p className="wn-campaign-seal-box__title">
                {isAr ? 'صدقةٌ جارية وأثرٌ ينمو كل يوم' : 'A Living Gift That Grows Every Day'}
              </p>
              <p className="wn-campaign-seal-box__sub">
                {isAr ? 'بلا كلمات مرور · بلا تطبيقات معقّدة · خصوصية كاملة للسيدات' : 'No passwords · Zero tech friction · Full ladies privacy'}
              </p>
            </div>
          </div>
        </section>

        <section className="wn-campaign-section">
          <div className="page-container">
            <h2 className="font-display text-2xl font-bold text-[var(--wn-heading)]">
              {isAr ? 'لماذا صمّمنا هذا المسار خصيصاً لكبار السن والوالدين؟' : 'Why families choose Wahy Wa Namaa for their parents'}
            </h2>
            <div className="wn-campaign-grid-3">
              <article className="wn-campaign-card">
                <span className="wn-campaign-card__icon" aria-hidden="true"><MessageCircle size={20} /></span>
                <h3>{isAr ? 'دخول بضغطة واحدة من واتساب' : 'One-Tap WhatsApp Entry'}</h3>
                <p>
                  {isAr
                    ? 'قبل موعد الحلقة بـ 15 دقيقة يصل لوالدك أو والدتك رابط مباشر على واتساب — ضغطة واحدة ويبدأ اللقاء فوراً دون أي حساب أو كلمة مرور.'
                    : '15 minutes before class, your parent receives a direct link on WhatsApp — one tap joins the live session with no login required.'}
                </p>
              </article>
              <article className="wn-campaign-card">
                <span className="wn-campaign-card__icon" aria-hidden="true"><HeartHandshake size={20} /></span>
                <h3>{isAr ? 'رفق وصبر ووتيرة مريحة' : 'Gentle, Patient Teaching'}</h3>
                <p>
                  {isAr
                    ? 'نرشّح معلمين ومعلمات متميزين بالتؤدة واللطف مع الكبار؛ سواء لتحسين التلاوة أو حفظ قصار السور أو مراجعة الورد اليومي.'
                    : 'We match patient, warm teachers experienced with senior learners — whether improving recitation, memorizing surahs, or daily revision.'}
                </p>
              </article>
              <article className="wn-campaign-card">
                <span className="wn-campaign-card__icon" aria-hidden="true"><ShieldCheck size={20} /></span>
                <h3>{isAr ? 'التنسيق والفواتير لديك بهدوء' : 'Coordination Stays With You'}</h3>
                <p>
                  {isAr
                    ? 'تسجّل برقمك أنت لمتابعة المواعيد وتقارير التقدّم والتجديد الشهري بكل هدوء، ليعيش والدك أو والدتك روحانية القرآن فقط.'
                    : 'All scheduling, progress notes, and renewals stay calmly on your phone while your parent enjoys pure spiritual focus.'}
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="wn-campaign-section wn-campaign-section--alt" id="gift-card-studio">
          <div className="page-container">
            <h2 className="font-display text-2xl font-bold text-[var(--wn-heading)]">
              {isAr ? 'صمّم بطاقة إهداء فاخرة باسم والدك أو والدتك' : 'Create a Bespoke Digital Gift Card'}
            </h2>
            <p className="mt-2 text-sm text-[var(--wn-text-secondary)]">
              {isAr
                ? 'اكتب الاسم والرسالة وحمّل البطاقة بصيغة عالية الدقة أو شاركها فوراً على واتساب قبل حجز الحصة المجانية.'
                : 'Personalize the name and dedication below, then download a crisp PNG card or share it straight via WhatsApp.'}
            </p>

            <div className="wn-gift-studio">
              <div className="wn-gift-studio__form">
                <div className="wn-gift-studio__field">
                  <label>{isAr ? 'لمن الإهداء؟' : 'Who is this gift for?'}</label>
                  <div className="wn-gift-studio__presets" role="group">
                    {relationOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className="wn-gift-studio__chip"
                        aria-pressed={recipientType === opt.id}
                        onClick={() => handleSelectRelation(opt)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="wn-gift-studio__field">
                  <label htmlFor="gift-recipient-name">{isAr ? 'الاسم الظاهر على البطاقة' : 'Recipient name on card'}</label>
                  <input
                    id="gift-recipient-name"
                    type="text"
                    className="wn-gift-studio__input"
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    maxLength={60}
                  />
                </div>

                <div className="wn-gift-studio__field">
                  <label htmlFor="gift-sender-name">{isAr ? 'اسمك (اختياري)' : 'Your name (optional)'}</label>
                  <input
                    id="gift-sender-name"
                    type="text"
                    className="wn-gift-studio__input"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder={isAr ? 'مثال: ابنك أحمد' : 'e.g., Your son Ahmed'}
                    maxLength={50}
                  />
                </div>

                <div className="wn-gift-studio__field">
                  <label htmlFor="gift-message">{isAr ? 'رسالة الإهداء' : 'Dedication message'}</label>
                  <div className="wn-gift-studio__presets">
                    {presets.map((p, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="wn-gift-studio__chip"
                        aria-pressed={message === p}
                        onClick={() => setMessage(p)}
                      >
                        {isAr ? `صياغة جاهزة ${idx + 1}` : `Preset ${idx + 1}`}
                      </button>
                    ))}
                  </div>
                  <textarea
                    id="gift-message"
                    rows={3}
                    className="wn-gift-studio__textarea"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    maxLength={220}
                  />
                </div>
              </div>

              <div className="wn-gift-card-stage">
                <div className="wn-gift-card-plaque">
                  <span className="wn-gift-card-plaque__inner-frame" aria-hidden="true" />
                  <WahyNamaaEmblem size={86} variant="light" seal decorative />
                  <span className="wn-gift-card-plaque__eyebrow">
                    {isAr ? 'مبادرة برّ الوالدين · أكاديمية وَحْيٌ وَنَمَاء' : 'PARENTS GIFT · WAHY WA NAMAA ACADEMY'}
                  </span>
                  <h3 className="wn-gift-card-plaque__recipient">
                    {recipientName.trim() || (isAr ? 'والدي الغالي' : 'My Dear Parent')}
                  </h3>
                  <p className="wn-gift-card-plaque__message">{message}</p>
                  {senderName.trim() && (
                    <span className="wn-gift-card-plaque__sender">
                      {isAr ? `مع كل الحب والدعاء — ${senderName.trim()}` : `With love & dua — ${senderName.trim()}`}
                    </span>
                  )}
                  <div className="wn-gift-card-plaque__footer">
                    {isAr ? 'وَحْيٌ يُتلى… وأثرٌ ينمو' : 'Rooted in Revelation. Alive in Growth.'}
                  </div>
                </div>

                <div className="wn-gift-studio__actions">
                  <button
                    type="button"
                    onClick={handleDownloadCard}
                    disabled={downloading}
                    className="wn-btn wn-btn--primary wn-btn--lg"
                  >
                    <Download size={17} aria-hidden="true" />
                    <span>{downloading ? (isAr ? 'جارٍ التجهيز…' : 'Preparing…') : (isAr ? 'تحميل البطاقة (PNG)' : 'Download Card (PNG)')}</span>
                  </button>
                  <a
                    href={whatsappShareHref()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="wn-btn wn-btn--secondary wn-btn--lg"
                  >
                    <Share2 size={17} aria-hidden="true" />
                    <span>{isAr ? 'مشاركة عبر واتساب' : 'Share on WhatsApp'}</span>
                  </a>
                  <LocalizedLink
                    to={trialLink}
                    locale={locale}
                    onClick={primeGiftJourney}
                    className="wn-btn wn-btn--secondary wn-btn--lg"
                  >
                    <span>{isAr ? 'احجز الحصة المجانية الآن' : 'Book the Free Lesson Now'}</span>
                    <ArrowIcon size={16} aria-hidden="true" />
                  </LocalizedLink>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
      <GlobalFooter trialPath={trialLink} />
    </>
  );
}
