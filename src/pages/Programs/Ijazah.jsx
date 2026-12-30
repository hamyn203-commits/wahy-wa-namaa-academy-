import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Award, BookOpenCheck, CheckCircle2, ScrollText, ShieldCheck } from 'lucide-react';
import { useI18n } from '../../i18n';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import LocalizedLink from '../../components/LocalizedLink';
import WahyNamaaEmblem from '../../components/WahyNamaaEmblem';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import { safeTeacherAvatarSrc, teacherProfileRoute } from '../../lib/teacherMedia';
import { mergeTrialJourney } from '../../lib/trialJourney';
import { trackIntent } from '../../lib/analytics';
import api from '../../lib/api';
import '../Offers/offer-pages.css';

export default function IjazahProgram() {
  const { locale, isRTL } = useI18n();
  const isAr = locale === 'ar';
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const [teachers, setTeachers] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let ignore = false;
    api
      .get('/api/teachers?ijazahOnly=true&limit=6&sortBy=rating&sortOrder=desc')
      .then((res) => {
        if (ignore) return;
        const list = Array.isArray(res?.teachers) ? res.teachers : Array.isArray(res?.data) ? res.data : [];
        setTeachers(list.slice(0, 6));
      })
      .catch(() => {
        if (!ignore) setTeachers([]);
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, []);

  const trialLink = '/free-trial?program=ijaza';

  const primeIjazahJourney = () => {
    mergeTrialJourney({ program: 'ijaza' });
    trackIntent('trial_cta', { targetId: 'ijazah_program_hero' });
  };

  const stages = isAr
    ? [
        {
          icon: BookOpenCheck,
          title: '١. جلسة الاختبار وتحديد الرواية',
          text: 'يستمع إليك شيخٌ مجيز أو معلمةٌ مجيزة في جلسة مجانية لضبط مخارج الحروف وتحديد أهليتك للعرض والرواية (حفص أو غيرها من القراءات).',
        },
        {
          icon: ScrollText,
          title: '٢. ختمة العرض والتحقيق بالسند المتصل',
          text: 'تلاوة القرآن كاملاً غيباً أو نظراً (وفق نوع الإجازة) مع شرح أصول الرواية، المتون العلمية (الجزرية والتحفة)، وضبط الوقف والابتداء.',
        },
        {
          icon: Award,
          title: '٣. وثيقة الإجازة الموثّقة بختم «و ن»',
          text: 'إصدار شهادة إجازة معتمدة بذكر السند المتصل إلى رسول الله ﷺ مع رمز تحقق إلكتروني (QR) دائم على المنصة.',
        },
      ]
    : [
        {
          icon: BookOpenCheck,
          title: '1. Placement & Riwayah Evaluation',
          text: 'A complimentary live session with a certified Mujiz teacher to assess precision, Makharij, and select your Qira’ah / Riwayah.',
        },
        {
          icon: ScrollText,
          title: '2. Complete Khatmah with Connected Sanad',
          text: 'Full supervised recitation with mastery of Tajweed principles, classical texts (Jazariyyah / Tuhfah), and scholarly precision.',
        },
        {
          icon: Award,
          title: '3. Verified Ijazah Document & Royal Seal',
          text: 'Receive a formal Ijazah certificate documenting your unbroken chain of transmission with permanent online QR verification.',
        },
      ];

  return (
    <>
      <SEOHead
        page={{
          title: isAr
            ? 'مسار الإجازة بالسند المتصل — أكاديمية وَحْيٌ وَنَمَاء'
            : 'Ijazah & Connected Sanad Program — Wahy Wa Namaa Academy',
          description: isAr
            ? 'احصل على الإجازة القرآنية بالسند المتصل على يد شيوخ ومعلمات مجيزين في الروايات والقراءات — ابدأ بجلسة اختبار مجانية.'
            : 'Earn an authentic Quran Ijazah with an unbroken chain of narration (Sanad) under certified male and female scholars.',
          url: '/programs/ijazah',
          type: 'website',
        }}
      />
      <GlobalHeader trialPath={trialLink} seamlessHero />
      <main id="main-content" tabIndex={-1}>
        <section className="wn-campaign-hero" aria-labelledby="wn-ijazah-title">
          <div className="page-container wn-campaign-hero__inner">
            <div>
              <span className="wn-campaign-hero__badge">
                <Award size={16} aria-hidden="true" />
                {isAr ? 'أصالةُ السند · مسار الإجازة والقراءات' : 'Connected Sanad · Classical Ijazah Track'}
              </span>
              <h1 id="wn-ijazah-title">
                {isAr ? 'مسار الإجازة القرآنية' : 'The Quran Ijazah'}
                <strong>{isAr ? 'بالسند المتصل إلى رسول الله ﷺ' : 'with Unbroken Connected Sanad'}</strong>
              </h1>
              <p className="wn-campaign-hero__lead">
                {isAr
                  ? 'بإشراف نخبة من المقرئين والمقرئات المجيزين في رواية حفص عن عاصم والقراءات العشر، مع فصل تام لخصوصية قسم السيدات وخطط عرض فردية مرنة.'
                  : 'Guided exclusively by certified Mujiz male and female scholars across Hafs and the Ten Qira’at, with strict ladies privacy and tailored 1-on-1 schedules.'}
              </p>
              <div className="wn-campaign-hero__actions">
                <LocalizedLink
                  to={trialLink}
                  locale={locale}
                  onClick={primeIjazahJourney}
                  className="wn-campaign-hero__cta"
                >
                  <span>{isAr ? 'اطلب جلسة اختبار الإجازة المجانية' : 'Book your free Ijazah evaluation'}</span>
                  <ArrowIcon size={18} aria-hidden="true" />
                </LocalizedLink>
                <LocalizedLink to="/teachers?specialty=ijaza" locale={locale} className="wn-campaign-hero__ghost">
                  <ShieldCheck size={17} aria-hidden="true" />
                  <span>{isAr ? 'تصفّح هيئة المقرئين المجيزين' : 'Browse certified Mujiz scholars'}</span>
                </LocalizedLink>
              </div>
            </div>

            <div className="wn-campaign-seal-box">
              <WahyNamaaEmblem size={124} variant="light" seal glow decorative />
              <p className="wn-campaign-seal-box__title">
                {isAr ? 'أسانيد عالية متصلة وموثّقة' : 'Authenticated High Chains of Narration'}
              </p>
              <p className="wn-campaign-seal-box__sub">
                {isAr ? 'حفص عن عاصم · شعبة · ورش · القراءات العشر' : 'Hafs · Shu’bah · Warsh · Ten Qira’at'}
              </p>
            </div>
          </div>
        </section>

        <section className="wn-campaign-section">
          <div className="page-container">
            <h2 className="font-display text-2xl font-bold text-[var(--wn-heading)]">
              {isAr ? 'مراحل نيل الإجازة في أكاديمية وَحْيٌ وَنَمَاء' : 'Your 3-Stage Path to Ijazah'}
            </h2>
            <div className="wn-campaign-grid-3">
              {stages.map(({ icon: Icon, title, text }) => (
                <article key={title} className="wn-campaign-card">
                  <span className="wn-campaign-card__icon" aria-hidden="true"><Icon size={20} /></span>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="wn-campaign-section wn-campaign-section--alt">
          <div className="page-container">
            <h2 className="font-display text-2xl font-bold text-[var(--wn-heading)]">
              {isAr ? 'نخبة من المقرئين والمقرئات المجيزين' : 'Featured Certified Ijazah Scholars'}
            </h2>
            <p className="mt-2 text-sm text-[var(--wn-text-secondary)]">
              {isAr
                ? 'جميع المرشحين في مسار الإجازة يُقفل ترشيحهم تلقائياً على المعلمين المجيزين المعتمدين فقط.'
                : 'Ijazah bookings are automatically matched exclusively with verified Ijazah-granting teachers.'}
            </p>

            {loading ? (
              <p className="mt-6 text-sm text-[var(--wn-text-secondary)]">
                {isAr ? 'جارٍ تحميل هيئة المقرئين المجيزين…' : 'Loading certified scholars…'}
              </p>
            ) : teachers.length > 0 ? (
              <div className="wn-ijazah-faculty">
                {teachers.map((teacher) => {
                  const id = teacher._id || teacher.id;
                  const name = teacher.personalInfo?.fullName || teacher.user?.name || teacher.name || (isAr ? 'معلّم مجيز' : 'Certified Scholar');
                  const bio = typeof teacher.bio === 'string'
                    ? teacher.bio
                    : (teacher.bio?.[locale] || teacher.bio?.ar || teacher.bio?.en || teacher.user?.bio || '');
                  const sanadList = Array.isArray(teacher.sanadSummary) ? teacher.sanadSummary : [];
                  const verifiedCertCount = Array.isArray(teacher.publicIjazahImages) ? teacher.publicIjazahImages.length : 0;
                  return (
                    <article key={id} className="wn-ijazah-teacher">
                      <div className="wn-ijazah-teacher__head">
                        <TeacherAvatar
                          src={safeTeacherAvatarSrc(teacher)}
                          name={name}
                          size="sm"
                          className="h-12 w-12 rounded-full shrink-0"
                        />
                        <div>
                          <h3 className="wn-ijazah-teacher__name">{name}</h3>
                          <p className="wn-ijazah-teacher__meta">
                            <CheckCircle2 size={13} className="inline me-1" aria-hidden="true" />
                            {sanadList[0]?.riwayah || teacher.quranInfo?.ijazaType || (isAr ? 'مجيز بالسند المتصل' : 'Certified Mujiz (Sanad)')}
                          </p>
                        </div>
                      </div>
                      {sanadList.length > 0 || verifiedCertCount > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {sanadList.slice(0, 2).map((entry, idx) => (
                            <span
                              key={`${id}-sanad-${idx}`}
                              className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-gold-text)]"
                            >
                              <ScrollText size={11} aria-hidden="true" />
                              <span>
                                {entry.riwayah}
                                {entry.grantedBy ? ` · ${entry.grantedBy}` : ''}
                              </span>
                            </span>
                          ))}
                          {verifiedCertCount > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-emerald-text)]">
                              <ShieldCheck size={11} aria-hidden="true" />
                              <span>
                                {isAr
                                  ? `${verifiedCertCount} وثيقة إجازة موثّقة`
                                  : `${verifiedCertCount} verified Ijazah cert${verifiedCertCount > 1 ? 's' : ''}`}
                              </span>
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {bio ? <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)] line-clamp-3">{bio}</p> : null}
                      <LocalizedLink
                        to={teacherProfileRoute(teacher)}
                        locale={locale}
                        className="wn-btn wn-btn--secondary wn-btn--sm mt-auto"
                      >
                        <span>{isAr ? 'عرض ملف المقرئ والأسانيد' : 'View scholar & Sanad portfolio'}</span>
                        <ArrowIcon size={14} aria-hidden="true" />
                      </LocalizedLink>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="mt-6">
                <LocalizedLink to={trialLink} locale={locale} onClick={primeIjazahJourney} className="wn-btn wn-btn--primary">
                  <span>{isAr ? 'احجز تقييم الإجازة المجاني وسيتم ترشيح أنسب مقرئ لك' : 'Book free evaluation for automatic scholar matching'}</span>
                  <ArrowIcon size={16} aria-hidden="true" />
                </LocalizedLink>
              </div>
            )}
          </div>
        </section>
      </main>
      <GlobalFooter trialPath={trialLink} />
    </>
  );
}
