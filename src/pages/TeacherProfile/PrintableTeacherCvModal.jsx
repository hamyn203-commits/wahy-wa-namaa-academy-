import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Briefcase,
  CheckCircle2,
  GraduationCap,
  MapPin,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import WahyNamaaEmblem from '../../components/WahyNamaaEmblem';
import { drawQrToCanvas } from '../../lib/qrMatrix';
import { languageName, specName } from './teacherLabels';

function readQrPalette() {
  const styles = typeof window !== 'undefined'
    ? window.getComputedStyle(document.documentElement)
    : null;
  const pick = (name, fallback) => String(styles?.getPropertyValue(name) || '').trim() || fallback;
  return {
    fg: pick('--wn-mark-obsidian', 'rgb(4, 30, 22)'),
    bg: pick('--wn-mark-ivory', 'rgb(250, 247, 240)'),
  };
}

function awardKindLabel(kind, isRTL) {
  const map = {
    degree: isRTL ? 'مؤهل أكاديمي' : 'Academic Degree',
    course: isRTL ? 'دورة وتأهيل' : 'Certification / Course',
    award: isRTL ? 'جائزة وتكريم' : 'Award & Honor',
    competition: isRTL ? 'مسابقة قرآنية' : 'Quran Competition',
  };
  return map[kind] || map.degree;
}

export default function PrintableTeacherCvModal({
  open,
  onClose,
  teacher,
  teacherName,
  slug = '',
  teacherId = '',
  isFemale = false,
  totalWorksCount = 0,
  locale = 'ar',
  isRTL = true,
  t,
}) {
  const [qrDataUrl, setQrDataUrl] = useState('');

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://wahywanamaa.com';
  const sharePath = slug ? `/${locale}/t/${encodeURIComponent(slug)}` : `/${locale}/teachers/${encodeURIComponent(teacherId)}`;
  const shareUrl = useMemo(() => {
    const base = `${origin}${sharePath}`;
    return slug ? `${base}?ref=${encodeURIComponent(slug)}` : base;
  }, [origin, sharePath, slug]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { fg, bg } = readQrPalette();
    drawQrToCanvas(ctx, shareUrl, 0, 0, 240, { fg, bg, quietZone: 2 });
    setQrDataUrl(canvas.toDataURL('image/png'));
  }, [open, shareUrl]);

  if (!open || !teacher) return null;

  const career = teacher.careerProfile || {};
  const experiences = Array.isArray(career.experiences) ? career.experiences : [];
  const ijazahVault = Array.isArray(career.ijazahVault) ? career.ijazahVault : [];
  const educationAwards = Array.isArray(career.educationAwards) ? career.educationAwards : [];
  const specializations = Array.isArray(teacher.quranInfo?.specializations) ? teacher.quranInfo.specializations : [];
  const languages = Array.isArray(teacher.languages) ? teacher.languages : [];
  const experienceYears = Number(teacher.quranInfo?.teachingExperience || 0);
  const ijazatCount = Math.max(Number(teacher.quranInfo?.numberOfIjazat || 0), ijazahVault.length);
  const studentsCount = Number(teacher.stats?.totalStudents || 0);

  return (
    <div
      className="wn-tp-modal-backdrop wn-tp-cv-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wn-cv-modal-title"
      dir={isRTL ? 'rtl' : 'ltr'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wn-tp-cv-shell">
        <div className="wn-tp-cv-toolbar wn-tp-no-print">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
              <ShieldCheck size={13} aria-hidden="true" />
              <span>{isRTL ? 'سيرة ذاتية موثّقة جاهزة للطباعة (A4 / PDF)' : 'Verified Printable Scholar CV (A4 / PDF)'}</span>
            </span>
            <h2 id="wn-cv-modal-title" className="mt-1.5 text-base font-black text-[var(--wn-heading)]">
              {teacherName}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="wn-btn wn-btn--primary min-h-[42px] px-4 text-xs"
            >
              <Printer size={15} aria-hidden="true" />
              <span>{isRTL ? 'طباعة / حفظ PDF' : 'Print / Save PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isRTL ? 'إغلاق' : 'Close'}
              className="grid h-10 w-10 place-items-center rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)]"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        <article className="wn-tp-print-cv-sheet">
          {/* Sovereign Header Band */}
          <header className="wn-tp-cv-header">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <div className="shrink-0 pt-1">
                <WahyNamaaEmblem size={46} variant="light" seal decorative />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-[var(--wn-mark-gold-light)]">
                  <span>{isRTL ? 'أكاديمية وَحْيٌ وَنَمَاء' : 'WAHY WA NAMAA ACADEMY'}</span>
                  <span>·</span>
                  <span>
                    {isFemale
                      ? (isRTL ? 'معلّمة قرآن معتمدة (قسم السيدات)' : 'Certified Female Tutor (Ladies Section)')
                      : (isRTL ? 'معلّم قرآن وتجويد معتمد' : 'Certified Quran & Tajweed Tutor')}
                  </span>
                </div>
                <h1 className="text-2xl font-black text-[var(--wn-mark-ivory)] leading-tight">{teacherName}</h1>
                {career.headline ? (
                  <p className="text-sm font-semibold text-[var(--wn-mark-gold-light)]">{career.headline}</p>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--wn-mint)]">
                  {teacher.personalInfo?.country ? (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={12} aria-hidden="true" />
                      <span>
                        {[teacher.personalInfo.city, teacher.personalInfo.country].filter(Boolean).join('، ')}
                      </span>
                    </span>
                  ) : null}
                  {languages.length > 0 ? (
                    <span>{languages.map((lang) => languageName(lang, locale, t)).join(' · ')}</span>
                  ) : null}
                </div>
              </div>
            </div>

            {qrDataUrl ? (
              <div className="wn-tp-cv-qr-box">
                <img src={qrDataUrl} alt={isRTL ? 'رمز QR لملف المعلم' : 'Teacher profile QR code'} className="h-24 w-24 rounded-md block" />
                <span className="mt-1 block text-center text-xs font-extrabold text-[var(--wn-mark-obsidian)]">
                  {isRTL ? 'امسح للحجز والاستماع' : 'Scan to listen & book'}
                </span>
              </div>
            ) : null}
          </header>

          {/* Compact Verified Metrics Strip */}
          <div className="wn-tp-cv-metrics">
            {experienceYears > 0 ? (
              <div>
                <strong>{experienceYears}+</strong>
                <span>{isRTL ? 'سنوات خبرة' : 'Years Experience'}</span>
              </div>
            ) : null}
            {ijazatCount > 0 ? (
              <div>
                <strong>{ijazatCount}</strong>
                <span>{isRTL ? 'إجازات بالسند' : 'Ijazahs'}</span>
              </div>
            ) : null}
            {studentsCount > 0 ? (
              <div>
                <strong>{studentsCount}</strong>
                <span>{isRTL ? 'طالب وطالبة' : 'Students'}</span>
              </div>
            ) : null}
            {totalWorksCount > 0 ? (
              <div>
                <strong>{totalWorksCount}</strong>
                <span>{isRTL ? 'أعمال منشورة' : 'Published Works'}</span>
              </div>
            ) : null}
          </div>

          {/* Bio & Teaching Philosophy */}
          <div className="wn-tp-cv-body space-y-5">
            {(teacher.user?.bio || career.teachingPhilosophy) ? (
              <section className="space-y-2">
                <h3 className="wn-tp-cv-heading">
                  {isRTL ? 'النبذة التعريفية ومنهجية التدريس' : 'Biography & Teaching Methodology'}
                </h3>
                {teacher.user?.bio ? (
                  <p className="text-sm leading-7 text-[var(--wn-text-secondary)]">{teacher.user.bio}</p>
                ) : null}
                {career.teachingPhilosophy ? (
                  <blockquote className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-xs leading-6 font-semibold text-[var(--wn-heading)]">
                    “{career.teachingPhilosophy}”
                  </blockquote>
                ) : null}
              </section>
            ) : null}

            {/* Verified Ijazah & Sanad Vault */}
            {(ijazahVault.length > 0 || teacher.quranInfo?.ijazaType || teacher.quranInfo?.sanad) ? (
              <section className="space-y-2.5">
                <h3 className="wn-tp-cv-heading">
                  <Award size={15} aria-hidden="true" />
                  <span>{isRTL ? 'خزانة الإجازات والأسانيد الموثّقة' : 'Verified Ijazah & Sanad Vault'}</span>
                </h3>
                {ijazahVault.length > 0 ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {ijazahVault.map((ij, idx) => (
                      <div key={`${ij.riwayah}-${idx}`} className="rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface-soft)] p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-sm font-extrabold text-[var(--wn-heading)]">{ij.riwayah}</strong>
                          {ij.verifiedByAdmin ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                              <CheckCircle2 size={11} aria-hidden="true" />
                              <span>{isRTL ? 'موثّقة' : 'Verified'}</span>
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs font-semibold text-[var(--wn-text-secondary)]">
                          {isRTL ? `المُجيز: ${ij.sheikhName}` : `By: ${ij.sheikhName}`}
                          {ij.year ? ` · ${ij.year}` : ''}
                        </p>
                        {ij.sanadSummary ? (
                          <p className="text-xs leading-relaxed text-[var(--wn-text-tertiary)]">{ij.sanadSummary}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface-soft)] p-3 text-xs space-y-1 text-[var(--wn-text-secondary)]">
                    {teacher.quranInfo?.ijazaType ? <p><strong className="text-[var(--wn-heading)]">{teacher.quranInfo.ijazaType}</strong></p> : null}
                    {teacher.quranInfo?.sheikhName ? <p>{isRTL ? `المُجيز: ${teacher.quranInfo.sheikhName}` : `By: ${teacher.quranInfo.sheikhName}`}</p> : null}
                    {teacher.quranInfo?.sanad ? <p>{teacher.quranInfo.sanad}</p> : null}
                  </div>
                )}
              </section>
            ) : null}

            {/* Career Timeline */}
            {experiences.length > 0 ? (
              <section className="space-y-2.5">
                <h3 className="wn-tp-cv-heading">
                  <Briefcase size={15} aria-hidden="true" />
                  <span>{isRTL ? 'المسار المهني والخبرات التدريسية' : 'Career Timeline & Teaching Experience'}</span>
                </h3>
                <div className="space-y-2.5">
                  {experiences.map((exp, idx) => (
                    <div key={`${exp.role}-${idx}`} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-sm font-extrabold text-[var(--wn-heading)]">{exp.role}</strong>
                        {exp.startYear ? (
                          <span className="text-xs font-bold text-[var(--wn-emerald)]">
                            {exp.startYear} – {exp.current ? (isRTL ? 'الآن' : 'Present') : (exp.endYear || '…')}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs font-semibold text-[var(--wn-text-secondary)]">{exp.institution}</p>
                      {exp.highlights ? (
                        <p className="mt-1 text-xs leading-relaxed text-[var(--wn-text-tertiary)]">{exp.highlights}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Academic Qualifications & Awards */}
            {(teacher.academicInfo?.university || educationAwards.length > 0) ? (
              <section className="space-y-2.5">
                <h3 className="wn-tp-cv-heading">
                  <GraduationCap size={15} aria-hidden="true" />
                  <span>{isRTL ? 'المؤهلات الأكاديمية والتكريمات' : 'Academic Degrees & Honors'}</span>
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {teacher.academicInfo?.university ? (
                    <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs space-y-0.5">
                      <strong className="block text-[var(--wn-heading)]">
                        {teacher.academicInfo.qualification || (isRTL ? 'مؤهل جامعي' : 'University Degree')}
                        {teacher.academicInfo.specialization ? ` — ${teacher.academicInfo.specialization}` : ''}
                      </strong>
                      <span className="block text-[var(--wn-text-secondary)]">
                        {teacher.academicInfo.university}
                        {teacher.academicInfo.faculty ? ` · ${teacher.academicInfo.faculty}` : ''}
                        {teacher.academicInfo.graduationYear ? ` (${teacher.academicInfo.graduationYear})` : ''}
                      </span>
                    </div>
                  ) : null}
                  {educationAwards.map((ed, idx) => (
                    <div key={`${ed.title}-${idx}`} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs space-y-0.5">
                      <span className="inline-block text-xs font-bold text-[var(--wn-emerald)]">
                        {awardKindLabel(ed.kind, isRTL)}
                      </span>
                      <strong className="block text-[var(--wn-heading)]">{ed.title}</strong>
                      {(ed.issuer || ed.year) ? (
                        <span className="block text-[var(--wn-text-secondary)]">
                          {[ed.issuer, ed.year].filter(Boolean).join(' · ')}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Specialties */}
            {specializations.length > 0 ? (
              <section className="space-y-2">
                <h3 className="wn-tp-cv-heading">{isRTL ? 'مجالات التدريس والتخصص' : 'Teaching Specialties'}</h3>
                <div className="flex flex-wrap gap-1.5">
                  {specializations.map((spec) => (
                    <span
                      key={spec}
                      className="rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)]"
                    >
                      {specName(spec, locale, t)}
                    </span>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Verification Footer */}
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-border)] pt-3 text-xs text-[var(--wn-text-tertiary)]">
              <span>{isRTL ? 'تم التحقق من هذا الملف ومراجعته عبر إدارة أكاديمية وَحْيٌ وَنَمَاء' : 'Verified and reviewed by Wahy Wa Namaa Academy Administration'}</span>
              <span dir="ltr" className="font-mono font-bold text-[var(--wn-emerald)]">{shareUrl}</span>
            </footer>
          </div>
        </article>
      </div>
    </div>
  );
}
