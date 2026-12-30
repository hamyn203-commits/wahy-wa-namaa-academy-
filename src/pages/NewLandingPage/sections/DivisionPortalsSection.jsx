import {
  ArrowLeft,
  ArrowRight,
  GraduationCap,
  HeartHandshake,
  ShieldCheck,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';
import { pickLocale } from '../landingI18n';

const PORTALS_COPY = {
  ar: {
    eyebrow: 'خصوصية تليق بكل أسرة مسلمة',
    title: 'بوابتان تعليميتان مستقلتان للرجال والأطفال وللسيدات والفتيات',
    men: {
      badge: 'مشافهة أزهرية متقنة • تقسيم عمري ومنهجي',
      title: 'بوابة الرجال والأطفال',
      desc: 'تلقين مباشر وتصحيح تلاوة وحفظ للبنين والناشئة والرجال على أيدي شيوخ مجازين يجمعون بين الإتقان والرفق التربوي.',
      highlights: ['شيوخ مجازون بالسند المتصل', 'تأسيس وحفظ وإجازات', 'متابعة دورية لولي الأمر'],
      cta: 'ابدأ في بوابة الرجال والأطفال',
      imageAlt: 'طالب يتلو القرآن الكريم في جلسة مباشرة مع شيخ أزهري مجاز عبر أكاديمية وحي ونماء',
    },
    women: {
      badge: 'بيئة نسائية مستقلة • خصوصية تامة 100%',
      title: 'مملكة السيدات والفتيات',
      desc: 'إشراف كامل من معلمات مجازات بالسند المتصل لتعليم السيدات والفتيات في أجواء آمنة ومطمئنة تحترم الخصوصية التامة.',
      highlights: ['معلمات مجازات فقط', 'حلقات فردية أو مجموعات صغيرة', 'مواعيد صباحية ومسائية مرنة'],
      cta: 'ادخلي مملكة السيدات والفتيات',
      imageAlt: 'طالبة تتلو القرآن الكريم في جلسة خاصة مع معلمة مجازة في قسم السيدات بأكاديمية وحي ونماء',
    },
  },
  en: {
    eyebrow: 'DEDICATED PRIVACY FOR EVERY FAMILY',
    title: 'Two dedicated learning portals for men & children and for women & girls',
    men: {
      badge: 'Sanad-rooted instruction • Age-matched circles',
      title: 'Men & Children Portal',
      desc: 'Direct recitation coaching, Tajweed mastery, and structured Hifz for boys, youth, and men with certified male scholars.',
      highlights: ['Certified male scholars with Sanad', 'Foundation, Hifz & Ijazah tracks', 'Continuous parent progress reports'],
      cta: 'Enter Men & Children Portal',
      imageAlt: 'A student reciting the Quran in a live session with a certified male scholar at Wahy Wa Namaa Academy',
    },
    women: {
      badge: 'Women-only environment • 100% privacy',
      title: 'Women & Girls Sanctuary',
      desc: 'Guided exclusively by certified female scholars with connected Sanad in a calm, private, and supportive setting.',
      highlights: ['Certified female tutors only', 'Private 1-on-1 or small circles', 'Flexible morning & evening slots'],
      cta: 'Enter Women & Girls Sanctuary',
      imageAlt: 'A female learner reciting the Quran in a private live session with a certified female tutor at Wahy Wa Namaa Academy',
    },
  },
  fr: {
    eyebrow: 'CONFIDENTIALITÉ ADAPTÉE À CHAQUE FAMILLE',
    title: 'Deux portails dédiés : Hommes & Enfants et Femmes & Jeunes filles',
    men: {
      badge: 'Pédagogie authentique • Groupes par âge',
      title: 'Portail Hommes & Enfants',
      desc: 'Correction en direct, Tajweed et mémorisation pour garçons, jeunes et hommes avec des enseignants agréés.',
      highlights: ['Enseignants certifiés avec Sanad', 'Fondation, Hifz et Ijazah', 'Suivi parental continu'],
      cta: 'Accéder au portail Hommes',
      imageAlt: 'Élève récitant le Coran en direct avec un enseignant certifié',
    },
    women: {
      badge: 'Espace exclusivement féminin • Confidentialité totale',
      title: 'Espace Femmes & Jeunes filles',
      desc: 'Encadré uniquement par des enseignantes certifiées dans un cadre serein et respectueux de votre intimité.',
      highlights: ['Uniquement des enseignantes certifiées', 'Séances individuelles ou petits cercles', 'Horaires souples matin et soir'],
      cta: 'Accéder à l’espace Femmes',
      imageAlt: 'Étudiante récitant le Coran en direct avec une enseignante certifiée',
    },
  },
  de: {
    eyebrow: 'PRIVATSPHÄRE FÜR JEDE FAMILIE',
    title: 'Zwei getrennte Lernportale für Männer & Kinder sowie Frauen & Mädchen',
    men: {
      badge: 'Authentische Lehre • Altersgerechte Kreise',
      title: 'Portal für Männer & Kinder',
      desc: 'Live-Rezitation, Tajweed und Hifz für Jungen, Jugendliche und Männer mit zertifizierten Lehrern.',
      highlights: ['Zertifizierte Gelehrte mit Sanad', 'Grundlagen, Hifz & Ijazah', 'Laufende Elternberichte'],
      cta: 'Zum Männer- & Kinderportal',
      imageAlt: 'Schüler rezitiert den Koran live mit einem zertifizierten Lehrer',
    },
    women: {
      badge: 'Reiner Frauenbereich • 100% Privatsphäre',
      title: 'Bereich für Frauen & Mädchen',
      desc: 'Ausschließlich von zertifizierten Lehrerinnen geleitet – in einer ruhigen und geschützten Atmosphäre.',
      highlights: ['Nur zertifizierte Lehrerinnen', 'Einzelunterricht oder Kleingruppen', 'Flexible Zeiten weltweit'],
      cta: 'Zum Frauen- & Mädchenbereich',
      imageAlt: 'Schülerin rezitiert den Koran live mit einer zertifizierten Lehrerin',
    },
  },
  tr: {
    eyebrow: 'HER AİLE İÇİN TAM MAHREMİYET',
    title: 'Erkekler & Çocuklar ve Hanımlar & Genç Kızlar için iki ayrı bölüm',
    men: {
      badge: 'Senedli eğitim • Yaşa uygun halkalar',
      title: 'Erkekler ve Çocuklar Bölümü',
      desc: 'İcazetli erkek hocalar eşliğinde çocuklar, gençler ve yetişkinler için canlı kıraat, tecvid ve hafızlık.',
      highlights: ['Senedli icazetli hocalar', 'Temel eğitim, hıfz ve icazet', 'Düzenli veli takibi'],
      cta: 'Erkekler Bölümüne Gir',
      imageAlt: 'İcazetli hocayla canlı Kur’an dersi yapan öğrenci',
    },
    women: {
      badge: 'Yalnızca hanım hocalar • %100 mahremiyet',
      title: 'Hanımlar ve Genç Kızlar Bölümü',
      desc: 'Sadece icazetli hanım hocalar tarafından yönetilen güvenli, huzurlu ve tamamen mahrem öğrenme ortamı.',
      highlights: ['Yalnızca icazetli hanım hocalar', 'Birebir veya küçük halkalar', 'Esnek sabah ve akşam saatleri'],
      cta: 'Hanımlar Bölümüne Gir',
      imageAlt: 'İcazetli hanım hocayla canlı Kur’an dersi yapan öğrenci',
    },
  },
  ur: {
    eyebrow: 'ہر خاندان کے لیے مکمل پردہ اور احترام',
    title: 'مرد و بچوں اور خواتین و بچیوں کے لیے دو علاحدہ تعلیمی شعبے',
    men: {
      badge: 'متصل سند • عمر کے مطابق حلقے',
      title: 'شعبہ مرد حضرات و بچے',
      desc: 'مجاز اساتذہ کی زیر نگرانی بچوں، نوجوانوں اور مردوں کے لیے براہ راست تجوید اور حفظ کی تعلیم۔',
      highlights: ['متصل سند یافتہ اساتذہ', 'تاسیس، حفظ اور اجازہ', 'والدین کے لیے مستقل رپورٹ'],
      cta: 'شعبہ مرد و بچے میں داخل ہوں',
      imageAlt: 'استاد کے ساتھ براہ راست قرآن سیکھتا ہوا طالب علم',
    },
    women: {
      badge: 'صرف مجاز معلمات • 100% رازداری',
      title: 'شعبہ خواتین و بچیاں',
      desc: 'صرف مجاز خواتین اساتذہ کی نگرانی میں مکمل پردے اور پُرسکون ماحول میں قرآنی تعلیم۔',
      highlights: ['صرف مجاز معلمات', 'انفرادی یا مختصر حلقے', 'صبح و شام کے لچکدار اوقات'],
      cta: 'شعبہ خواتین میں داخل ہوں',
      imageAlt: 'معلمہ کے ساتھ براہ راست قرآن سیکھتی ہوئی طالبہ',
    },
  },
  id: {
    eyebrow: 'PRIVASI TERJAGA UNTUK SETIAP KELUARGA',
    title: 'Dua portal belajar terpisah untuk Pria & Anak dan Muslimah & Putri',
    men: {
      badge: 'Bersanad • Halaqah sesuai usia',
      title: 'Portal Pria & Anak-anak',
      desc: 'Bimbingan tilawah, tajwid, dan tahfidz langsung bersama ustadz bersanad bagi anak laki-laki, remaja, dan pria.',
      highlights: ['Ustadz bersanad muttashil', 'Tahsin, Tahfidz & Ijazah', 'Laporan rutin untuk orang tua'],
      cta: 'Masuk Portal Pria & Anak',
      imageAlt: 'Santri menyetor bacaan Al-Qur’an langsung bersama ustadz bersanad',
    },
    women: {
      badge: 'Khusus ustadzah • Privasi 100%',
      title: 'Portal Muslimah & Remaja Putri',
      desc: 'Dibimbing sepenuhnya oleh ustadzah bersanad dalam ruang belajar yang tenang, aman, dan penuh privasi.',
      highlights: ['Khusus ustadzah bersanad', 'Kelas privat atau kelompok kecil', 'Jadwal pagi & malam fleksibel'],
      cta: 'Masuk Portal Muslimah',
      imageAlt: 'Peserta muslimah belajar Al-Qur’an langsung bersama ustadzah bersanad',
    },
  },
  ms: {
    eyebrow: 'PRIVASI TERPELIHARA UNTUK SETIAP KELUARGA',
    title: 'Dua portal pembelajaran berasingan untuk Lelaki & Kanak-kanak dan Wanita',
    men: {
      badge: 'Bersanad • Halaqah ikut umur',
      title: 'Portal Lelaki & Kanak-kanak',
      desc: 'Bimbingan bacaan, tajwid dan hafazan secara langsung bersama guru lelaki bertauliah dan bersanad.',
      highlights: ['Guru lelaki bersanad', 'Asas, Hafazan & Ijazah', 'Laporan berkala untuk ibu bapa'],
      cta: 'Masuk Portal Lelaki',
      imageAlt: 'Pelajar membaca Al-Quran secara langsung bersama guru bertauliah',
    },
    women: {
      badge: 'Guru wanita sahaja • Privasi 100%',
      title: 'Portal Wanita & Remaja Perempuan',
      desc: 'Dibimbing sepenuhnya oleh guru wanita bertauliah dalam suasana pembelajaran yang tenang dan terjaga privasi.',
      highlights: ['Guru wanita bertauliah sahaja', 'Kelas persendirian atau kumpulan kecil', 'Jadual pagi & malam fleksibel'],
      cta: 'Masuk Portal Wanita',
      imageAlt: 'Pelajar wanita belajar Al-Quran secara langsung bersama guru wanita bertauliah',
    },
  },
  ku: {
    eyebrow: 'تایبەتمەندیی تەواو بۆ هەر خێزانێک',
    title: 'دوو دەروازەی جیا بۆ پیاوان و منداڵان و بۆ ئافرەتان و کچان',
    men: {
      badge: 'فێرکردنی سەنەددار • بازنەی گونجاوی تەمەن',
      title: 'بەشی پیاوان و منداڵان',
      desc: 'ڕاستکردنەوەی تلاوەت و تەجوید و لەبەرکردن لەسەر دەستی مامۆستایانی مۆڵەتدار بۆ کوڕان و گەنجان و پیاوان.',
      highlights: ['مامۆستایانی مۆڵەتدار بە سەنەد', 'بنەڕەت، لەبەرکردن و ئیجازە', 'ڕاپۆرتی بەردەوام بۆ سەرپەرشتیار'],
      cta: 'چوونە بەشی پیاوان و منداڵان',
      imageAlt: 'قوتابی لە وانەی ڕاستەوخۆی قورئاندا لەگەڵ مامۆستای مۆڵەتدار',
    },
    women: {
      badge: 'تەنها مامۆستایانی ئافرەت • تایبەتمەندی ١٠٠٪',
      title: 'بەشی ئافرەتان و کچان',
      desc: 'سەرپەرشتیی تەواو لەلایەن مامۆستایانی ئافرەتی مۆڵەتدارەوە لە کەشێکی ئارام و پارێزراودا.',
      highlights: ['تەنها مامۆستایانی ئافرەتی مۆڵەتدار', 'وانەی تاکەکەسی یان گرووپی بچووک', 'کاتی نەرمی بەیانیان و ئێواران'],
      cta: 'چوونە بەشی ئافرەتان و کچان',
      imageAlt: 'قوتابیی ئافرەت لە وانەی ڕاستەوخۆی قورئاندا لەگەڵ مامۆستای ئافرەت',
    },
  },
};

export default function DivisionPortalsSection() {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = pickLocale(PORTALS_COPY, locale, isRTL);

  const portals = [
    {
      id: 'men',
      to: '/start?section=men',
      image: '/images/plans/men-private.jpg',
      webp: '/images/plans/men-private-800.webp',
      icon: GraduationCap,
      variant: 'men',
      data: copy.men,
    },
    {
      id: 'women',
      to: '/start?section=women',
      image: '/images/plans/women-private.jpg',
      webp: '/images/plans/women-private-800.webp',
      icon: HeartHandshake,
      variant: 'women',
      data: copy.women,
    },
  ];

  return (
    <section
      id="division-portals"
      aria-labelledby="wn-heading-portals"
      className="wn-v3-portals"
    >
      <div className="page-container">
        <div className="wn-approved-section-heading">
          <span className="wn-approved-eyebrow">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>{copy.eyebrow}</span>
          </span>
          <h2 id="wn-heading-portals">{copy.title}</h2>
        </div>

        <div className="wn-v3-portals__grid">
          {portals.map(({ id, to, image, webp, icon: Icon, variant, data }) => (
            <article key={id} className={`wn-v3-portal-card wn-v3-portal-card--${variant}`}>
              <div className="wn-v3-portal-card__media">
                <picture>
                  <source type="image/webp" srcSet={webp} />
                  <img
                    src={image}
                    alt={data.imageAlt}
                    width="960"
                    height="536"
                    loading="lazy"
                    decoding="async"
                  />
                </picture>
                <div className="wn-v3-portal-card__scrim" aria-hidden="true" />
              </div>

              <div className="wn-v3-portal-card__body">
                <span className={`wn-v3-portal-card__badge wn-v3-portal-card__badge--${variant}`}>
                  <Icon size={15} aria-hidden="true" />
                  <span>{data.badge}</span>
                </span>
                <h3>{data.title}</h3>
                <p>{data.desc}</p>

                <ul className="wn-v3-portal-card__list">
                  {data.highlights.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>

                <LocalizedLink
                  to={to}
                  locale={locale}
                  onClick={() => trackIntent('division_portal_cta', { section: id })}
                  onMouseEnter={() => prefetchRoute('/start')}
                  className={`wn-btn wn-btn--lg ${variant === 'women' ? 'wn-v3-btn-women' : 'wn-btn--primary'}`}
                >
                  <span>{data.cta}</span>
                  <ArrowIcon size={17} className="wn-btn__arrow" aria-hidden="true" />
                </LocalizedLink>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
