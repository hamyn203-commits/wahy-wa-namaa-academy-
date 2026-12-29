import { ArrowLeft, ArrowRight, Award, BookOpenCheck, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { prefetchRoute } from '../../../lib/routePrefetch';
import { trackIntent } from '../../../lib/analytics';

const COPY = {
  ar: {
    eyebrow: 'داخل أكاديمية وَحْيٌ وَنَمَاء',
    title: 'أكاديمية قرآنية متكاملة… لا مجرد مكالمة فيديو',
    subtitle: 'صمّمنا كل تفصيلة لتمنح الأسرة والطالب والمعلّم بيئة هادئة ومنضبطة تجمع أصالة السند بسهولة التقنية الحديثة.',
    ctaPrimary: 'جرّب الحصّة التقييمية مجاناً',
    ctaSecondary: 'تصفّح قسم السيدات',
    pillars: [
      {
        icon: BookOpenCheck,
        badge: 'قاعة مدمجة',
        title: 'مصحف تفاعلي مباشر دون تطبيقات معقّدة',
        desc: 'دخول بضغطة واحدة من المتصفح أو الجوال مع مصحف متزامن يوضّح عليه المعلّم مواضع التجويد والوقف والابتداء لحظياً.',
      },
      {
        icon: Users,
        badge: 'للأسرة والأطفال',
        title: 'لوحة ولي أمر موحّدة لكل الأبناء',
        desc: 'أضف طفلاً أو أكثر في حساب عائلي واحد، وتابع الحضور والواجبات الصوتية وتقارير الحفظ عبر واتساب، مع كود دخول آمن لتابلت الطفل.',
      },
      {
        icon: ShieldCheck,
        badge: 'خصوصية ١٠٠٪',
        title: 'قسم سيدات مستقل بمعلمات مجازات',
        desc: 'بيئة مخصّصة للنساء والفتيات؛ لا تُعرض أي صور شخصية للعامة، مع تلاوات صوتية وموشن جرافيك ومشروع تعليمي هادئ.',
      },
      {
        icon: Award,
        badge: 'إشراف علمي',
        title: 'مراجعة إدارية وعلمية لكل معلّم وتلاوة',
        desc: 'يُعتمد كل معلّم بعد التحقق من إجازاته وتلاوته، وتمرّ كل تلاوة أو مقطع في معرض أعماله بمراجعة الإدارة قبل النشر.',
      },
    ],
  },
  en: {
    eyebrow: 'INSIDE WAHY WA NAMAA',
    title: 'A Complete Quranic Sanctuary — Beyond a Video Call',
    subtitle: 'Every layer is crafted for families, adults, and certified scholars: authentic Sanad scholarship paired with calm modern clarity.',
    ctaPrimary: 'Try a free evaluation lesson',
    ctaSecondary: 'Explore Women’s Academy',
    pillars: [
      {
        icon: BookOpenCheck,
        badge: 'Live Classroom',
        title: 'Synced interactive Mushaf with zero installs',
        desc: 'Join with one tap from any browser or phone. Your teacher highlights Tajweed rules and verses live on the shared Mushaf.',
      },
      {
        icon: Users,
        badge: 'Family Portal',
        title: 'One guardian dashboard for all your children',
        desc: 'Track attendance, voice homework, and instant WhatsApp progress cards for multiple siblings — plus a safe Kid-Code tablet login.',
      },
      {
        icon: ShieldCheck,
        badge: '100% Privacy',
        title: 'Dedicated Ladies Section with female scholars',
        desc: 'Strictly female teachers for women and girls, zero public personal photos, and voice or motion-graphic recitation samples only.',
      },
      {
        icon: Award,
        badge: 'Admin Vetted',
        title: 'Every scholar & portfolio clip is reviewed first',
        desc: 'Teachers are vetted for credentials and Tajweed mastery, and every audio or video work is admin-approved before publishing.',
      },
    ],
  },
};

export default function SanctuaryHighlightsSection({ trialPath = '/free-trial' }) {
  const { locale, isRTL } = useI18n();
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const copy = COPY[locale] || (isRTL ? COPY.ar : COPY.en);

  return (
    <section id="sanctuary" className="wn-sanctuary" aria-labelledby="wn-heading-sanctuary">
      <div className="page-container">
        <div className="wn-sanctuary__head">
          <div>
            <span className="wn-next-steps__eyebrow">
              <Sparkles size={14} aria-hidden="true" />
              {copy.eyebrow}
            </span>
            <h2 id="wn-heading-sanctuary">{copy.title}</h2>
            <p>{copy.subtitle}</p>
          </div>
          <div className="wn-sanctuary__actions">
            <LocalizedLink
              to={trialPath}
              locale={locale}
              onMouseEnter={() => prefetchRoute('/free-trial')}
              onClick={() => trackIntent('trial_cta', { targetId: 'sanctuary_bento_trial' })}
              className="wn-btn wn-btn--primary"
            >
              <span>{copy.ctaPrimary}</span>
              <ArrowIcon size={16} aria-hidden="true" />
            </LocalizedLink>
            <LocalizedLink to="/women" locale={locale} className="wn-sanctuary__ghost">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>{copy.ctaSecondary}</span>
            </LocalizedLink>
          </div>
        </div>

        <div className="wn-sanctuary__grid">
          {copy.pillars.map(({ icon: Icon, badge, title, desc }, idx) => (
            <article key={title} className={`wn-sanctuary__card ${idx === 0 || idx === 2 ? 'wn-sanctuary__card--accent' : ''}`}>
              <div className="wn-sanctuary__card-top">
                <span className="wn-sanctuary__icon" aria-hidden="true">
                  <Icon size={20} />
                </span>
                <span className="wn-sanctuary__badge">{badge}</span>
              </div>
              <h3>{title}</h3>
              <p>{desc}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
