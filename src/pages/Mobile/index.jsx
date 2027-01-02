import { Link } from 'react-router-dom';
import {
  BookOpenCheck,
  CheckCircle2,
  Download,
  GraduationCap,
  Share,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';
import { buildTrackedDownloadUrl, trackIntent } from '../../lib/analytics';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import WahyNamaaEmblem from '../../components/WahyNamaaEmblem';
import '../../styles/public-experience.css';

const APPS_COPY = {
  ar: {
    seoTitle: 'التطبيقات — تطبيق الطالب وتطبيق المعلم | أكاديمية وَحْيٌ وَنَمَاء',
    seoDesc: 'حمّل تطبيق الطالب وولي الأمر أو تطبيق المعلم لأكاديمية وَحْيٌ وَنَمَاء مباشرة على هاتفك الأندرويد أو ثبّت المنصة على آيفون.',
    eyebrow: 'تطبيقات أكاديمية وَحْيٌ وَنَمَاء',
    title: 'تطبيقاتنا الرسمية على هاتفك',
    subtitle: 'اختر التطبيق المناسب لك: تطبيق مخصّص للطالب وولي الأمر لمتابعة الحفظ والحلقات، وتطبيق مستقل للمعلّم لإدارة الحصص والمواعيد.',
    studentBadge: 'للطلاب وأولياء الأمور والأطفال',
    studentTitle: 'تطبيق الطالب وولي الأمر',
    studentAppName: 'وحي ونماء',
    studentDesc: 'بوابة متكاملة لحضور الحلقات المباشرة، متابعة تقدم الأبناء، المصحف الشريف بدون إنترنت، والدعم الفوري.',
    studentFeatures: [
      'حضور الحلقات المباشرة وتقارير التقييم والواجبات الصوتية',
      'المصحف الشريف يعمل بدون إنترنت مع تكرار الآيات للحفظ',
      'دخول مستقل وآمن للأبناء بكود سريع ومتابعة كاملة لولي الأمر',
      'إدارة الباقات والدفع اليدوي والتواصل المباشر مع الدعم',
    ],
    studentDownload: 'تحميل تطبيق الطالب (Android APK)',
    teacherBadge: 'للمعلّمين والمعلّمات المعتمدين',
    teacherTitle: 'تطبيق المعلّم',
    teacherAppName: 'معلم وحي ونماء',
    teacherDesc: 'أداة عملية سريعة لاستقبال طلبات الحصص، تنسيق المواعيد البديلة، إدارة الفصول المباشرة، ومتابعة الأرباح.',
    teacherFeatures: [
      'استقبال طلبات التجريبية واقتراحات المواعيد والرد عليها بضغطة',
      'إدارة الفصول المباشرة وتقييم الطلاب وتصحيح الواجبات الصوتية',
      'ضبط جدول الأوقات المتاحة والإجازات والتذكيرات التلقائية',
      'متابعة المحفظة والأرباح والتنبيهات الفورية على الهاتف',
    ],
    teacherDownload: 'تحميل تطبيق المعلّم (Android APK)',
    versionHint: 'نسخة أندرويد الرسمية الموقّعة · مجانية 100%',
    howTitle: 'طريقة التثبيت السريعة على هاتفك',
    androidStep1Title: '1. حمّل ملف التطبيق (APK)',
    androidStep1Desc: 'اضغط على زر تطبيق الطالب أو تطبيق المعلم أعلاه لبدء التحميل المباشر من خادم الأكاديمية.',
    androidStep2Title: '2. اسمح بالتثبيت عند الطلب',
    androidStep2Desc: 'عند فتح الملف، قد يطلب هاتفك الأندرويد تفعيل خيار «السماح بالتثبيت من هذا المتصفح» لمرة واحدة.',
    androidStep3Title: '3. ثبّت وسجّل دخولك',
    androidStep3Desc: 'اضغط «تثبيت» ثم افتح التطبيق بنفس بريدك أو رقم هاتفك — وستصلك التحديثات التالية تلقائيًا.',
    iphoneTitle: 'مستخدمو آيفون (iOS / Safari)',
    iphoneDesc: 'افتح موقع wahywanamaa.com في متصفح Safari، اضغط زر المشاركة (Share) بالأسفل، ثم اختر «إضافة إلى الشاشة الرئيسية» للحصول على تجربة تطبيق كاملة فورًا.',
    trialCta: 'احجز حصة تجريبية مجانية',
    loginCta: 'تسجيل الدخول عبر الويب',
  },
  en: {
    seoTitle: 'Apps — Student & Teacher Apps | Wahy Wa Namaa Academy',
    seoDesc: 'Download the official Wahy Wa Namaa Student & Parent Android app or Teacher Android app, or install on iPhone.',
    eyebrow: 'WAHY WA NAMAA MOBILE APPS',
    title: 'Our official apps on your phone',
    subtitle: 'Choose the right app: a dedicated Student & Parent app for live classes and Mushaf, and an independent Teacher app for schedules and sessions.',
    studentBadge: 'For Students, Parents & Kids',
    studentTitle: 'Student & Parent App',
    studentAppName: 'Wahy Wa Namaa',
    studentDesc: 'All-in-one companion for live Quran circles, child progress tracking, offline Mushaf, and instant support.',
    studentFeatures: [
      'Join live classes, review evaluations, and submit audio homework',
      'Offline Holy Mushaf with verse repetition for memorization',
      'Dedicated child quick-login code and full parent oversight',
      'Manage packages, manual payments, and academy support chat',
    ],
    studentDownload: 'Download Student App (Android APK)',
    teacherBadge: 'For Certified Teachers',
    teacherTitle: 'Teacher App',
    teacherAppName: 'Wahy Wa Namaa Teacher',
    teacherDesc: 'Fast mobile workspace for trial requests, schedule negotiation, live teaching rooms, and earnings.',
    teacherFeatures: [
      'Receive trial requests and respond to alternate time proposals in one tap',
      'Run live sessions, grade evaluations, and review student audio homework',
      'Manage weekly availability slots, time off, and push reminders',
      'Track wallet balance, payouts, and instant academy alerts',
    ],
    teacherDownload: 'Download Teacher App (Android APK)',
    versionHint: 'Official signed Android release · 100% free',
    howTitle: 'Quick installation guide',
    androidStep1Title: '1. Download the APK file',
    androidStep1Desc: 'Tap either the Student App or Teacher App button above to download directly from our official release.',
    androidStep2Title: '2. Allow install if prompted',
    androidStep2Desc: 'When opening the file on Android, enable "Allow from this source" once if prompted by your browser.',
    androidStep3Title: '3. Install & sign in',
    androidStep3Desc: 'Tap Install, open the app with your account credentials, and receive future updates automatically.',
    iphoneTitle: 'iPhone & iPad users (Safari)',
    iphoneDesc: 'Open wahywanamaa.com in Safari, tap Share at the bottom, then choose "Add to Home Screen" for a native app experience.',
    trialCta: 'Book a free trial lesson',
    loginCta: 'Sign in on web',
  },
  fr: {
    seoTitle: 'Applications — Étudiant et Enseignant | Académie Wahy Wa Namaa',
    seoDesc: 'Téléchargez les applications officielles Android Étudiant et Enseignant de l’Académie Wahy Wa Namaa.',
    eyebrow: 'APPLICATIONS MOBILES',
    title: 'Nos applications officielles sur votre téléphone',
    subtitle: 'Téléchargez l’application Étudiant & Parent ou l’application Enseignant directement sur Android.',
    studentBadge: 'Étudiants, Parents et Enfants',
    studentTitle: 'Application Étudiant & Parent',
    studentAppName: 'Wahy Wa Namaa',
    studentDesc: 'Cours en direct, suivi des enfants, Mushaf hors ligne et support direct.',
    studentFeatures: [
      'Cours en direct, évaluations et devoirs audio',
      'Mushaf hors ligne avec répétition des versets',
      'Accès dédié pour les enfants et suivi parental',
      'Gestion des forfaits et support intégré',
    ],
    studentDownload: 'Télécharger l’app Étudiant (APK)',
    teacherBadge: 'Enseignants certifiés',
    teacherTitle: 'Application Enseignant',
    teacherAppName: 'Enseignant Wahy Wa Namaa',
    teacherDesc: 'Demandes d’essai, gestion des horaires, cours en direct et suivi financier.',
    teacherFeatures: [
      'Répondre aux demandes d’essai et propositions d’horaires',
      'Cours en direct, évaluations et devoirs des élèves',
      'Gestion des disponibilités et rappels',
      'Portefeuille et notifications instantanées',
    ],
    teacherDownload: 'Télécharger l’app Enseignant (APK)',
    versionHint: 'Version Android officielle · 100% gratuite',
    howTitle: 'Installation rapide',
    androidStep1Title: '1. Téléchargez le fichier APK',
    androidStep1Desc: 'Cliquez sur le bouton correspondant ci-dessus pour lancer le téléchargement.',
    androidStep2Title: '2. Autorisez l’installation',
    androidStep2Desc: 'Autorisez l’installation depuis votre navigateur si Android le demande.',
    androidStep3Title: '3. Installez et connectez-vous',
    androidStep3Desc: 'Connectez-vous avec votre compte habituel.',
    iphoneTitle: 'Utilisateurs iPhone (Safari)',
    iphoneDesc: 'Ouvrez wahywanamaa.com dans Safari, appuyez sur Partager puis « Sur l’écran d’accueil ».',
    trialCta: 'Réserver un cours gratuit',
    loginCta: 'Connexion web',
  },
};

export default function MobileAppPage() {
  const { locale, dir, isRTL } = useI18n();
  const lp = (path) => localizedPath(path, locale);
  const copy = APPS_COPY[locale] || (isRTL ? APPS_COPY.ar : APPS_COPY.en);
  const studentApkHref = buildTrackedDownloadUrl('/api/mobile/download/android?app=learner', { source: 'apps_page' });
  const teacherApkHref = buildTrackedDownloadUrl('/api/mobile/download/teacher', { source: 'apps_page' });

  const installSteps = [
    { icon: Download, title: copy.androidStep1Title, desc: copy.androidStep1Desc },
    { icon: ShieldCheck, title: copy.androidStep2Title, desc: copy.androidStep2Desc },
    { icon: Smartphone, title: copy.androidStep3Title, desc: copy.androidStep3Desc },
  ];

  return (
    <>
      <SEOHead
        page={{
          url: '/apps',
          title: copy.seoTitle,
          description: copy.seoDesc,
        }}
      />
      <GlobalHeader />

      <main id="main-content" tabIndex={-1} className="wn-public-shell" dir={dir}>
        <section className="wn-public-hero">
          <div className="page-container wn-public-hero__inner">
            <div>
              <span className="wn-auth-visual__eyebrow">
                <Sparkles size={14} aria-hidden="true" /> {copy.eyebrow}
              </span>
              <h1>{copy.title}</h1>
              <p>{copy.subtitle}</p>
              <div className="flex flex-wrap gap-2.5 mt-5">
                <a
                  href={studentApkHref}
                  onClick={() => trackIntent('app_download_click', { targetId: 'apps_hero_student_apk' })}
                  className="wn-btn wn-btn--accent min-h-[46px] inline-flex items-center gap-2"
                >
                  <Download size={18} aria-hidden="true" />
                  <span>{copy.studentDownload}</span>
                </a>
                <a
                  href={teacherApkHref}
                  onClick={() => trackIntent('app_download_click', { targetId: 'apps_hero_teacher_apk' })}
                  className="wn-btn wn-btn--primary min-h-[46px] inline-flex items-center gap-2"
                >
                  <Download size={18} aria-hidden="true" />
                  <span>{copy.teacherDownload}</span>
                </a>
              </div>
            </div>

            <div className="wn-public-hero__art">
              <div className="wn-mobile-preview" aria-hidden="true">
                <div className="wn-mobile-preview__screen">
                  <WahyNamaaEmblem size={68} variant="light" seal decorative />
                  <strong>{copy.studentAppName}</strong>
                  <small>{copy.versionHint}</small>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Dedicated 2-App Download Cards: Student & Parent App + Teacher App */}
        <section className="page-container py-10">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Card 1: Student & Guardian App */}
            <article className="rounded-3xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-6 sm:p-7 flex flex-col justify-between gap-6 shadow-sm">
              <div className="space-y-4">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl border-2 border-[var(--wn-gold)] overflow-hidden bg-[var(--wn-emerald-deep)] shrink-0 shadow-sm">
                    <img
                      src="/brand-logo-wn.png"
                      alt={copy.studentAppName}
                      className="w-full h-full object-cover"
                      width={64}
                      height={64}
                    />
                  </div>
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] px-3 py-0.5 text-xs font-bold mb-1">
                      <Users size={13} aria-hidden="true" />
                      <span>{copy.studentBadge}</span>
                    </span>
                    <h2 className="m-0 text-xl font-extrabold text-[var(--wn-heading)]">{copy.studentTitle}</h2>
                    <small className="text-xs text-[var(--wn-text-secondary)]">{copy.studentAppName}</small>
                  </div>
                </div>

                <p className="m-0 text-sm leading-7 text-[var(--wn-text-secondary)]">{copy.studentDesc}</p>

                <ul className="m-0 p-0 list-none space-y-2.5">
                  {copy.studentFeatures.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5 text-sm text-[var(--wn-text-primary)]">
                      <CheckCircle2 size={17} className="text-[var(--wn-emerald)] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2 pt-2 border-t border-[var(--wn-border)]">
                <a
                  href={studentApkHref}
                  onClick={() => trackIntent('app_download_click', { targetId: 'apps_card_student_apk' })}
                  className="wn-btn wn-btn--primary w-full min-h-[48px] inline-flex items-center justify-center gap-2"
                >
                  <Download size={18} aria-hidden="true" />
                  <span>{copy.studentDownload}</span>
                </a>
                <p className="m-0 text-center text-xs text-[var(--wn-text-secondary)]">{copy.versionHint}</p>
              </div>
            </article>

            {/* Card 2: Teacher App */}
            <article className="rounded-3xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-6 sm:p-7 flex flex-col justify-between gap-6 shadow-sm">
              <div className="space-y-4">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl border-2 border-[var(--wn-gold)] overflow-hidden bg-[var(--wn-emerald-deep)] shrink-0 shadow-sm flex items-center justify-center">
                    <WahyNamaaEmblem size={48} variant="light" seal decorative />
                  </div>
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] px-3 py-0.5 text-xs font-bold mb-1">
                      <GraduationCap size={13} aria-hidden="true" />
                      <span>{copy.teacherBadge}</span>
                    </span>
                    <h2 className="m-0 text-xl font-extrabold text-[var(--wn-heading)]">{copy.teacherTitle}</h2>
                    <small className="text-xs text-[var(--wn-text-secondary)]">{copy.teacherAppName}</small>
                  </div>
                </div>

                <p className="m-0 text-sm leading-7 text-[var(--wn-text-secondary)]">{copy.teacherDesc}</p>

                <ul className="m-0 p-0 list-none space-y-2.5">
                  {copy.teacherFeatures.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5 text-sm text-[var(--wn-text-primary)]">
                      <CheckCircle2 size={17} className="text-[var(--wn-gold)] shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2 pt-2 border-t border-[var(--wn-border)]">
                <a
                  href={teacherApkHref}
                  onClick={() => trackIntent('app_download_click', { targetId: 'apps_card_teacher_apk' })}
                  className="wn-btn wn-btn--secondary w-full min-h-[48px] inline-flex items-center justify-center gap-2"
                >
                  <Download size={18} aria-hidden="true" />
                  <span>{copy.teacherDownload}</span>
                </a>
                <p className="m-0 text-center text-xs text-[var(--wn-text-secondary)]">{copy.versionHint}</p>
              </div>
            </article>
          </div>
        </section>

        {/* Quick Install Guide + iPhone Safari Card */}
        <section className="page-container pb-14 space-y-6">
          <h2 className="text-xl font-extrabold text-[var(--wn-heading)] m-0">{copy.howTitle}</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {installSteps.map(({ icon: Icon, title, desc }) => (
              <article key={title} className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-5 space-y-2">
                <span className="inline-flex w-10 h-10 rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] items-center justify-center">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <h3 className="m-0 text-base font-extrabold text-[var(--wn-heading)]">{title}</h3>
                <p className="m-0 text-xs leading-6 text-[var(--wn-text-secondary)]">{desc}</p>
              </article>
            ))}
          </div>

          <aside className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 max-w-2xl">
              <span className="inline-flex w-10 h-10 rounded-xl bg-[var(--wn-surface)] text-[var(--wn-emerald-dark)] items-center justify-center shrink-0">
                <Share size={19} aria-hidden="true" />
              </span>
              <div className="space-y-1">
                <strong className="block text-sm font-extrabold text-[var(--wn-heading)]">{copy.iphoneTitle}</strong>
                <p className="m-0 text-xs leading-6 text-[var(--wn-text-secondary)]">{copy.iphoneDesc}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link to={lp('/free-trial')} className="wn-btn wn-btn--primary min-h-[42px] text-xs inline-flex items-center gap-1.5">
                <BookOpenCheck size={15} aria-hidden="true" />
                <span>{copy.trialCta}</span>
              </Link>
              <Link to={lp('/login')} className="wn-btn wn-btn--secondary min-h-[42px] text-xs inline-flex items-center gap-1.5">
                <span>{copy.loginCta}</span>
              </Link>
            </div>
          </aside>
        </section>
      </main>

      <GlobalFooter />
    </>
  );
}
