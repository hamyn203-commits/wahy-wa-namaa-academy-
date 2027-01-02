import { ArrowLeft, ArrowRight, Download, GraduationCap, Smartphone, Users } from 'lucide-react';
import { useI18n } from '../../../i18n';
import LocalizedLink from '../../../components/LocalizedLink';
import { buildTrackedDownloadUrl, trackIntent } from '../../../lib/analytics';
import WahyNamaaEmblem from '../../../components/WahyNamaaEmblem';

export default function MobileAppsSection() {
  const { locale, isRTL } = useI18n();
  const isAr = locale === 'ar';
  const Arrow = isRTL ? ArrowLeft : ArrowRight;
  const studentApkHref = buildTrackedDownloadUrl('/api/mobile/download/android?app=learner', { source: 'landing_section' });
  const teacherApkHref = buildTrackedDownloadUrl('/api/mobile/download/teacher', { source: 'landing_section' });

  return (
    <section
      id="apps"
      className="py-14 bg-[var(--wn-surface-soft)] border-y border-[var(--wn-border)]"
      aria-labelledby="wn-heading-apps"
    >
      <div className="page-container space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-emerald-dark)]">
              <Smartphone size={14} aria-hidden="true" />
              <span>{isAr ? 'التطبيقات الرسمية' : 'Official Mobile Apps'}</span>
            </span>
            <h2 id="wn-heading-apps" className="m-0 text-2xl sm:text-3xl font-extrabold text-[var(--wn-heading)]">
              {isAr ? 'حمّل تطبيقات وَحْيٌ وَنَمَاء على هاتفك' : 'Download Wahy Wa Namaa on your phone'}
            </h2>
            <p className="m-0 text-sm text-[var(--wn-text-secondary)] leading-7">
              {isAr
                ? 'تطبيق مخصّص للطالب وولي الأمر لحضور الحلقات والمصحف ومتابعة الأبناء، وتطبيق مستقل للمعلّم لإدارة الجداول والحصص.'
                : 'A dedicated Student & Parent app for live classes and offline Mushaf, plus an independent Teacher app for schedules and sessions.'}
            </p>
          </div>
          <LocalizedLink
            to="/apps"
            locale={locale}
            className="wn-btn wn-btn--secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
          >
            <span>{isAr ? 'صفحة التطبيقات وطريقة التثبيت' : 'Apps page & install guide'}</span>
            <Arrow size={15} aria-hidden="true" />
          </LocalizedLink>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <article className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-14 h-14 rounded-2xl border-2 border-[var(--wn-gold)] overflow-hidden bg-[var(--wn-emerald-deep)] shrink-0">
                <img
                  src="/brand-logo-wn.png"
                  alt={isAr ? 'تطبيق الطالب وولي الأمر' : 'Student & Parent App'}
                  className="w-full h-full object-cover"
                  loading="lazy"
                  width={56}
                  height={56}
                />
              </div>
              <div className="min-w-0 space-y-0.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--wn-emerald)]">
                  <Users size={12} aria-hidden="true" />
                  <span>{isAr ? 'للطلاب وأولياء الأمور' : 'Students & Parents'}</span>
                </span>
                <h3 className="m-0 text-base font-extrabold text-[var(--wn-heading)]">
                  {isAr ? 'تطبيق الطالب وولي الأمر' : 'Student & Parent App'}
                </h3>
                <p className="m-0 text-xs text-[var(--wn-text-secondary)]">
                  {isAr ? 'حلقات مباشرة · مصحف بدون نت · متابعة الأبناء' : 'Live circles · Offline Mushaf · Parent tracking'}
                </p>
              </div>
            </div>
            <a
              href={studentApkHref}
              onClick={() => trackIntent('app_download_click', { targetId: 'landing_student_apk' })}
              className="wn-btn wn-btn--primary min-h-[44px] text-xs inline-flex items-center justify-center gap-1.5 w-full sm:w-auto shrink-0"
            >
              <Download size={15} aria-hidden="true" />
              <span>{isAr ? 'تحميل (APK)' : 'Download APK'}</span>
            </a>
          </article>

          <article className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-14 h-14 rounded-2xl border-2 border-[var(--wn-gold)] overflow-hidden bg-[var(--wn-emerald-deep)] shrink-0 flex items-center justify-center">
                <WahyNamaaEmblem size={40} variant="light" seal decorative />
              </div>
              <div className="min-w-0 space-y-0.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--wn-text-gold)]">
                  <GraduationCap size={12} aria-hidden="true" />
                  <span>{isAr ? 'للمعلّمين والمعلّمات' : 'For Certified Tutors'}</span>
                </span>
                <h3 className="m-0 text-base font-extrabold text-[var(--wn-heading)]">
                  {isAr ? 'تطبيق المعلّم' : 'Teacher App'}
                </h3>
                <p className="m-0 text-xs text-[var(--wn-text-secondary)]">
                  {isAr ? 'طلبات التجريبية · تنسيق المواعيد · الفصل والمحفظة' : 'Trials · Scheduling · Live room & wallet'}
                </p>
              </div>
            </div>
            <a
              href={teacherApkHref}
              onClick={() => trackIntent('app_download_click', { targetId: 'landing_teacher_apk' })}
              className="wn-btn wn-btn--secondary min-h-[44px] text-xs inline-flex items-center justify-center gap-1.5 w-full sm:w-auto shrink-0"
            >
              <Download size={15} aria-hidden="true" />
              <span>{isAr ? 'تحميل (APK)' : 'Download APK'}</span>
            </a>
          </article>
        </div>
      </div>
    </section>
  );
}
