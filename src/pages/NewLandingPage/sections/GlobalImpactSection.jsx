import { useEffect, useRef, useState } from 'react';
import {
  Globe,
  GraduationCap,
  Users,
  BookOpenCheck,
  TrendingUp,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import { pickLocale } from '../landingI18n';
import { formatImpactCount } from '../../../lib/communityCounters';
import { useCommunityImpact } from '../../../hooks/useCommunityImpact';

const GLOBAL_IMPACT_COPY = {
  ar: {
    eyebrow: 'إحصاءات الأكاديمية الحية • أرقام تنمو يومياً حول العالم',
    title: 'مجتمع قرآني عالمي يجمع الأسر بالنخبة المجازة حول العالم',
    lead: 'نفخر ببناء جسر عالمي يربط الطلاب والعائلات في مختلف القارات بنخبة منتقاة من المعلمين والمعلمات المجازين بالسند المتصل.',
    teachersLabel: 'معلم ومعلمة حول العالم',
    teachersDesc: 'نخبة معتمدة من حملة الإجازات القرآنية والسند المتصل وخريجي الأزهر الشريف',
    teachersGrowth: 'في ازدياد مستمر',
    subscribersLabel: 'مشترك وطالب حول العالم',
    subscribersDesc: 'أطفال وناشئة وبالغون يواظبون على تلاوة وحفظ كتاب الله في حلقاتنا النشطة',
    subscribersGrowth: '+{n} هذا الأسبوع',
    countriesLabel: 'دولة حول العالم',
    countriesDesc: 'حضور ممتد للأسر العربية والمسلمة في 5 قارات بتجربة متعددة اللغات',
    sessionsLabel: 'حصة قرآنية مكتملة',
    sessionsDesc: 'حلقات تُعقد على مدار الساعة 24/7 بتوقيت مصر، الخليج، أوروبا، وأمريكا',
    regions: [
      'مصر والمغرب العربي',
      'السعودية والخليج العربي',
      'أوروبا وبريطانيا',
      'أمريكا وكندا',
      'تركيا وماليزيا وإندونيسيا',
    ],
  },
  en: {
    eyebrow: 'LIVE GLOBAL IMPACT • GROWING EVERY DAY WORLDWIDE',
    title: 'A global Quran community connecting families with certified scholars',
    lead: 'We bridge learners and families across five continents with verified male and female scholars holding connected Sanad chains.',
    teachersLabel: 'Certified Teachers Worldwide',
    teachersDesc: 'Verified scholars and Al-Azhar graduates holding connected Quranic Ijazah',
    teachersGrowth: 'Growing steadily',
    subscribersLabel: 'Active Learners Worldwide',
    subscribersDesc: 'Children, youth, and adults building consistent daily Hifz and Tajweed habits',
    subscribersGrowth: '+{n} this week',
    countriesLabel: 'Countries Worldwide',
    countriesDesc: 'Serving Muslim families across 5 continents in 9 supported languages',
    sessionsLabel: 'Completed Quran Sessions',
    sessionsDesc: 'Flexible 24/7 scheduling adapted to Egypt, Gulf, Europe, Americas & Asia',
    regions: [
      'Egypt & North Africa',
      'Saudi Arabia & GCC',
      'Europe & UK',
      'USA & Canada',
      'Turkey, Malaysia & Indonesia',
    ],
  },
  fr: {
    eyebrow: 'IMPACT MONDIAL EN DIRECT • CROISSANCE CONTINUE',
    title: 'Une communauté coranique mondiale unissant familles et enseignants certifiés',
    lead: 'Nous relions les familles sur cinq continents à une élite d’enseignants et d’enseignantes certifiés avec Sanad connecté.',
    teachersLabel: 'Enseignants certifiés dans le monde',
    teachersDesc: 'Enseignants vérifiés diplômés d’Al-Azhar et titulaires d’Ijazah',
    teachersGrowth: 'En croissance continue',
    subscribersLabel: 'Apprenants actifs dans le monde',
    subscribersDesc: 'Enfants, jeunes et adultes engagés dans la récitation et le Hifz réguliers',
    subscribersGrowth: '+{n} cette semaine',
    countriesLabel: 'Pays dans le monde',
    countriesDesc: 'Présence sur 5 continents avec une plateforme multilingue',
    sessionsLabel: 'Séances coraniques accomplies',
    sessionsDesc: 'Horaires flexibles 24/7 adaptés à l’Europe, au Golfe et aux Amériques',
    regions: ['Égypte & Maghreb', 'Golfe & Arabie', 'Europe & Royaume-Uni', 'Amérique du Nord', 'Turquie & Asie du Sud-Est'],
  },
  de: {
    eyebrow: 'GLOBALE WIRKUNG LIVE • TÄGLICHES WACHSTUM',
    title: 'Eine weltweite Koran-Gemeinschaft für Familien und zertifizierte Lehrkräfte',
    lead: 'Wir verbinden Familien auf fünf Kontinenten mit geprüften Lehrern und Lehrerinnen mit verbundenem Sanad.',
    teachersLabel: 'Zertifizierte Lehrkräfte weltweit',
    teachersDesc: 'Geprüfte Al-Azhar-Absolventen und Ijazah-Inhaber mit Sanad',
    teachersGrowth: 'Stetig wachsend',
    subscribersLabel: 'Aktive Lernende weltweit',
    subscribersDesc: 'Kinder, Jugendliche und Erwachsene in regelmäßigen Hifz- und Tajweed-Kreisen',
    subscribersGrowth: '+{n} diese Woche',
    countriesLabel: 'Länder weltweit',
    countriesDesc: 'Präsenz auf 5 Kontinenten mit 9 unterstützten Sprachen',
    sessionsLabel: 'Abgeschlossene Unterrichtsstunden',
    sessionsDesc: 'Flexible 24/7-Zeiten für Europa, den Golf, Amerika und Asien',
    regions: ['Ägypten & Nordafrika', 'Golfstaaten', 'Europa & UK', 'USA & Kanada', 'Türkei & Südostasien'],
  },
  tr: {
    eyebrow: 'CANLI KÜRESEL ETKİ • HER GÜN BÜYÜYEN TOPLULUK',
    title: 'Aileleri dünyanın dört bir yanındaki icazetli hocalarla buluşturan akademi',
    lead: 'Beş kıtadaki öğrenci ve aileleri senedi muttasıl seçkin kadın ve erkek hocalarla buluşturuyoruz.',
    teachersLabel: 'Dünya Genelinde İcazetli Hoca',
    teachersDesc: 'Ezher mezunu ve senedli icazete sahip onaylı eğitim kadrosu',
    teachersGrowth: 'Sürekli büyüyor',
    subscribersLabel: 'Aktif Öğrenci ve Abone',
    subscribersDesc: 'Düzenli hıfz ve tecvid halkalarına katılan çocuklar, gençler ve yetişkinler',
    subscribersGrowth: 'Bu hafta +{n}',
    countriesLabel: 'Farklı Ülke',
    countriesDesc: '5 kıtada 9 dil desteğiyle küresel Kur’an eğitimi',
    sessionsLabel: 'Tamamlanan Canlı Ders',
    sessionsDesc: 'Türkiye, Avrupa, Körfez ve Asya saatlerine uygun 7/24 esnek dersler',
    regions: ['Mısır & Kuzey Afrika', 'Körfez Ülkeleri', 'Avrupa & İngiltere', 'ABD & Kanada', 'Türkiye, Malezya & Endonezya'],
  },
  ur: {
    eyebrow: 'عالمی قرآنی اثر • روزانہ بڑھتی ہوئی تعداد',
    title: 'عالمی قرآنی برادری جو خاندانوں کو مجاز اساتذہ سے جوڑتی ہے',
    lead: 'ہم پانچ براعظموں میں طلبہ اور خاندانوں کو متصل سند رکھنے والے مستند اساتذہ اور معلمات سے جوڑتے ہیں۔',
    teachersLabel: 'مجاز اساتذہ و معلمات دنیا بھر میں',
    teachersDesc: 'جامعہ الازہر کے فارغ التحصیل اور متصل سند یافتہ مستند اساتذہ',
    teachersGrowth: 'مسلسل اضافہ جاری',
    subscribersLabel: 'فعال طلبہ و اراکین دنیا بھر میں',
    subscribersDesc: 'بچے، نوجوان اور بڑے جو باقاعدگی سے تلاوت و حفظ میں مصروف ہیں',
    subscribersGrowth: 'اس ہفتے +{n}',
    countriesLabel: 'ممالک میں موجودگی',
    countriesDesc: 'پانچ براعظموں میں 9 زبانوں کی سہولت کے ساتھ',
    sessionsLabel: 'مکمل قرآنی کلاسز',
    sessionsDesc: 'دنیا کے ہر ٹائم زون کے مطابق 24/7 لچکدار اوقات',
    regions: ['مصر و عرب دنیا', 'سعودی عرب و خلیج', 'یورپ و برطانیہ', 'امریکہ و کینیڈا', 'ترکی، ملائیشیا و انڈونیشیا'],
  },
  id: {
    eyebrow: 'DAMPAK GLOBAL LANGSUNG • TERUS BERTUMBUH SETIAP HARI',
    title: 'Komunitas Al-Qur’an global yang menghubungkan keluarga dan pengajar bersanad',
    lead: 'Kami menghubungkan peserta didik di lima benua dengan ustadz dan ustadzah terverifikasi bersanad muttashil.',
    teachersLabel: 'Pengajar Bersanad di Dunia',
    teachersDesc: 'Lulusan Al-Azhar dan pemegang ijazah Al-Qur’an terverifikasi',
    teachersGrowth: 'Terus bertambah',
    subscribersLabel: 'Peserta Aktif di Dunia',
    subscribersDesc: 'Anak, remaja, dan dewasa yang istiqamah dalam halaqah harian',
    subscribersGrowth: '+{n} minggu ini',
    countriesLabel: 'Negara di Dunia',
    countriesDesc: 'Hadir di 5 benua dengan dukungan 9 bahasa',
    sessionsLabel: 'Sesi Al-Qur’an Selesai',
    sessionsDesc: 'Jadwal fleksibel 24/7 menyesuaikan zona waktu WIB, WITA, Teluk & Eropa',
    regions: ['Mesir & Afrika Utara', 'Arab Saudi & Teluk', 'Eropa & Inggris', 'AS & Kanada', 'Turki, Malaysia & Indonesia'],
  },
  ms: {
    eyebrow: 'IMPAK GLOBAL LANGSUNG • SENTIASA BERTAMBAH',
    title: 'Komuniti Al-Quran global yang menghubungkan keluarga dengan guru bersanad',
    lead: 'Kami menghubungkan pelajar di lima benua bersama guru lelaki dan wanita bertauliah bersanad muttasil.',
    teachersLabel: 'Guru Bersanad di Seluruh Dunia',
    teachersDesc: 'Graduan Al-Azhar dan pemegang ijazah Al-Quran yang disahkan',
    teachersGrowth: 'Sentiasa bertambah',
    subscribersLabel: 'Pelajar Aktif di Seluruh Dunia',
    subscribersDesc: 'Kanak-kanak, remaja dan dewasa yang istiqamah dalam halaqah harian',
    subscribersGrowth: '+{n} minggu ini',
    countriesLabel: 'Negara di Seluruh Dunia',
    countriesDesc: 'Hadir di 5 benua dengan sokongan 9 bahasa',
    sessionsLabel: 'Sesi Al-Quran Selesai',
    sessionsDesc: 'Jadual fleksibel 24/7 mengikut zon waktu MYT, Teluk & Eropah',
    regions: ['Mesir & Afrika Utara', 'Arab Saudi & Teluk', 'Eropah & UK', 'AS & Kanada', 'Turki, Malaysia & Indonesia'],
  },
  ku: {
    eyebrow: 'ئاماری زیندووی جیهانی • ڕۆژانە لە گەشەدایە',
    title: 'کۆمەڵگەیەکی جیهانیی قورئانی کە خێزانەکان بە مامۆستایانی مۆڵەتدار دەبەستێتەوە',
    lead: 'قوتابیان و خێزانەکان لە پێنج کیشوەردا دەبەستینەوە بە مامۆستایانی پەسەندکراو و خاوەن سەنەدی پەیوەست.',
    teachersLabel: 'مامۆستای مۆڵەتدار لە جیهاندا',
    teachersDesc: 'دەرچووانی ئەزهەر و خاوەن ئیجازەی قورئانیی پەسەندکراو',
    teachersGrowth: 'بەردەوام لە زیادبووندایە',
    subscribersLabel: 'قوتابی و بەشداربووی چالاک',
    subscribersDesc: 'منداڵان و گەنجان و گەوران لە بازنەی ڕۆژانەی لەبەرکردن و خوێندنەوەدا',
    subscribersGrowth: 'ئەم هەفتەیە +{n}',
    countriesLabel: 'وڵات لە جیهاندا',
    countriesDesc: 'ئامادەیی لە ٥ کیشوەردا بە پشتگیریی ٩ زمان',
    sessionsLabel: 'وانەی قورئانیی تەواوکراو',
    sessionsDesc: 'کاتی نەرمی ٢٤/٧ گونجاو لەگەڵ هەموو ناوچە کاتییەکانی جیهان',
    regions: ['میسر و باکووری ئەفریقا', 'سعوودیە و کەنداو', 'ئەورووپا و بەریتانیا', 'ئەمریکا و کەنەدا', 'تورکیا و مالیزیا و ئیندۆنیزیا'],
  },
};

function useCountUp(target, active) {
  const [display, setDisplay] = useState(target);

  useEffect(() => {
    if (!active) return undefined;
    if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(target);
      return undefined;
    }

    const startVal = Math.max(0, Math.floor(target * 0.84));
    const durationMs = 950;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(startVal + (target - startVal) * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, active]);

  return active ? display : target;
}

export default function GlobalImpactSection() {
  const { locale, isRTL } = useI18n();
  const sectionRef = useRef(null);
  const [inView, setInView] = useState(false);

  const copy = pickLocale(GLOBAL_IMPACT_COPY, locale, isRTL);
  const metrics = useCommunityImpact();

  useEffect(() => {
    const node = sectionRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const animatedTeachers = useCountUp(metrics.teachers, inView);
  const animatedSubscribers = useCountUp(metrics.subscribers, inView);
  const animatedCountries = useCountUp(metrics.countries, inView);
  const animatedSessions = useCountUp(metrics.sessions, inView);

  const cards = [
    {
      id: 'teachers',
      value: formatImpactCount(animatedTeachers),
      label: copy.teachersLabel,
      desc: copy.teachersDesc,
      growth: copy.teachersGrowth,
      featured: true,
      icon: GraduationCap,
    },
    {
      id: 'subscribers',
      value: formatImpactCount(animatedSubscribers),
      label: copy.subscribersLabel,
      desc: copy.subscribersDesc,
      growth: copy.subscribersGrowth.replace('{n}', String(metrics.weeklyNewSubscribers)),
      featured: true,
      icon: Users,
    },
    {
      id: 'countries',
      value: formatImpactCount(animatedCountries),
      label: copy.countriesLabel,
      desc: copy.countriesDesc,
      growth: null,
      featured: false,
      icon: Globe,
    },
    {
      id: 'sessions',
      value: formatImpactCount(animatedSessions),
      label: copy.sessionsLabel,
      desc: copy.sessionsDesc,
      growth: null,
      featured: false,
      icon: BookOpenCheck,
    },
  ];

  return (
    <section
      ref={sectionRef}
      id="global-impact"
      aria-labelledby="wn-heading-global-impact"
      className="wn-v3-global-impact"
    >
      <div className="wn-v3-global-impact__pattern" aria-hidden="true" />
      <div className="page-container relative z-10">
        <div className="wn-v3-global-impact__head">
          <span className="wn-v3-global-impact__eyebrow">
            <Sparkles size={14} aria-hidden="true" />
            <span>{copy.eyebrow}</span>
          </span>
          <h2 id="wn-heading-global-impact">{copy.title}</h2>
          <p>{copy.lead}</p>
        </div>

        <div className="wn-v3-global-impact__grid">
          {cards.map(({ id, value, label, desc, growth, featured, icon: Icon }) => (
            <article
              key={id}
              className={`wn-v3-impact-card${featured ? ' wn-v3-impact-card--featured' : ''}`}
            >
              <div className="wn-v3-impact-card__top">
                <span className="wn-v3-impact-card__icon" aria-hidden="true">
                  <Icon size={20} strokeWidth={1.75} />
                </span>
                {growth ? (
                  <span className="wn-v3-impact-card__growth">
                    <TrendingUp size={13} aria-hidden="true" />
                    <span>{growth}</span>
                  </span>
                ) : null}
              </div>
              <strong className="wn-v3-impact-card__num" dir="ltr">
                {value}
              </strong>
              <h3 className="wn-v3-impact-card__title">{label}</h3>
              <p className="wn-v3-impact-card__desc">{desc}</p>
            </article>
          ))}
        </div>

        <div className="wn-v3-global-impact__regions" role="list">
          {copy.regions.map((region) => (
            <span key={region} role="listitem" className="wn-v3-global-impact__region-pill">
              <Globe size={13} aria-hidden="true" />
              <span>{region}</span>
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
