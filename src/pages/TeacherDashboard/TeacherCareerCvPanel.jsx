import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Briefcase,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  FileImage,
  GraduationCap,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';
import { teacherPublicImage } from '../../lib/teacherMedia';
import {
  extractImagesFromClipboardEvent,
  readImagesFromNavigatorClipboard,
} from '../../lib/clipboardImage';

const EDUCATION_KINDS = [
  { id: 'degree', ar: 'درجة جامعية', en: 'Degree' },
  { id: 'course', ar: 'دورة متخصصة', en: 'Course' },
  { id: 'award', ar: 'جائزة / تكريم', en: 'Award' },
  { id: 'competition', ar: 'مسابقة قرآنية', en: 'Competition' },
];

export default function TeacherCareerCvPanel({
  teacher,
  profileChange,
  onProfileChangeUpdated,
  withdrawPendingProfileChange,
  withdrawingProfileChange = false,
  locale = 'ar',
  isRTL = true,
  toast,
}) {
  const isAr = locale === 'ar';
  const [subTab, setSubTab] = useState('career'); // career | ijazah | preview

  const [headline, setHeadline] = useState('');
  const [teachingPhilosophy, setTeachingPhilosophy] = useState('');
  const [experiences, setExperiences] = useState([]);
  const [ijazahVault, setIjazahVault] = useState([]);
  const [educationAwards, setEducationAwards] = useState([]);

  // Quick-add Experience draft
  const [expDraft, setExpDraft] = useState({
    role: '',
    institution: '',
    startYear: '',
    endYear: '',
    current: true,
    highlights: '',
  });

  // Quick-add Ijazah draft
  const [ijDraft, setIjDraft] = useState({
    riwayah: '',
    sheikhName: '',
    year: '',
    sanadSummary: '',
    certificateUrl: '',
    localPreview: '',
  });
  const [uploadingCertIdx, setUploadingCertIdx] = useState(null); // -1 for draft, >=0 for vault index
  const [pastingCert, setPastingCert] = useState(false);

  // Quick-add Education/Award draft
  const [edDraft, setEdDraft] = useState({
    kind: 'degree',
    title: '',
    issuer: '',
    year: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    const cp = teacher?.careerProfile || {};
    setHeadline(cp.headline || '');
    setTeachingPhilosophy(cp.teachingPhilosophy || '');
    setExperiences(Array.isArray(cp.experiences) ? cp.experiences : []);
    setIjazahVault(Array.isArray(cp.ijazahVault) ? cp.ijazahVault : []);
    setEducationAwards(Array.isArray(cp.educationAwards) ? cp.educationAwards : []);
  }, [teacher]);

  const pendingReview = profileChange?.status === 'pending';
  const slug = teacher?.slug || '';
  const teacherId = teacher?._id || '';
  const publicPath = slug ? `/${locale}/t/${encodeURIComponent(slug)}` : `/${locale}/teachers/${encodeURIComponent(teacherId)}`;
  const printableCvPath = `${publicPath}?printCv=1`;

  const uploadCertificateImage = async (file, targetIdx = -1) => {
    if (!file || pendingReview) return;
    setUploadingCertIdx(targetIdx);
    setFormError('');
    try {
      const uploaded = await uploadFileDirect(file, 'teacher-public');
      const ref = uploaded.url || uploaded.pathname || '';
      const preview = URL.createObjectURL(file);
      if (targetIdx >= 0) {
        setIjazahVault((prev) => prev.map((entry, idx) => (
          idx === targetIdx
            ? { ...entry, certificateUrl: ref, _localPreview: preview, verifiedByAdmin: false }
            : entry
        )));
      } else {
        setIjDraft((prev) => ({ ...prev, certificateUrl: ref, localPreview: preview }));
      }
      toast?.success?.(isAr ? 'تم رفع صورة الشهادة بنجاح' : 'Certificate image uploaded');
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر رفع صورة الشهادة' : 'Could not upload certificate image'));
    } finally {
      setUploadingCertIdx(null);
    }
  };

  const handlePasteCertEvent = async (event) => {
    if (pendingReview) return;
    const images = await extractImagesFromClipboardEvent(event, { allowWebp: true, prefix: 'ijazah-cv' });
    if (images[0]) {
      event.preventDefault();
      await uploadCertificateImage(images[0], -1);
    }
  };

  const handlePasteCertButton = async () => {
    if (pendingReview || pastingCert) return;
    setPastingCert(true);
    try {
      const { files, errorCode } = await readImagesFromNavigatorClipboard({ allowWebp: true, prefix: 'ijazah-cv' });
      if (files[0]) {
        await uploadCertificateImage(files[0], -1);
      } else if (errorCode === 'denied') {
        toast?.error?.(isAr ? 'يرجى السماح بصلاحية الحافظة أو استخدم Ctrl+V مباشرة' : 'Allow clipboard permission or press Ctrl+V');
      } else {
        toast?.error?.(isAr ? 'لا توجد صورة في الحافظة حاليًا' : 'No image in clipboard');
      }
    } finally {
      setPastingCert(false);
    }
  };

  const handleAddExperience = () => {
    if (pendingReview) return;
    const role = expDraft.role.trim();
    const institution = expDraft.institution.trim();
    if (!role || !institution) {
      toast?.error?.(isAr ? 'يرجى إدخال المسمى الوظيفي والمؤسسة أو المسجد' : 'Please enter both role and institution');
      return;
    }
    const startYear = expDraft.startYear.trim() ? Number(expDraft.startYear.trim()) : undefined;
    const endYear = !expDraft.current && expDraft.endYear.trim() ? Number(expDraft.endYear.trim()) : null;
    setExperiences((prev) => [
      {
        role,
        institution,
        ...(Number.isFinite(startYear) ? { startYear } : {}),
        endYear: Number.isFinite(endYear) ? endYear : null,
        current: Boolean(expDraft.current),
        highlights: expDraft.highlights.trim(),
      },
      ...prev.slice(0, 14),
    ]);
    setExpDraft({ role: '', institution: '', startYear: '', endYear: '', current: true, highlights: '' });
  };

  const handleAddIjazah = () => {
    if (pendingReview) return;
    const riwayah = ijDraft.riwayah.trim();
    const sheikhName = ijDraft.sheikhName.trim();
    if (!riwayah || !sheikhName) {
      toast?.error?.(isAr ? 'يرجى إدخال الرواية واسم الشيخ المُجيز' : 'Please enter Riwayah and certifying Sheikh');
      return;
    }
    const year = ijDraft.year.trim() ? Number(ijDraft.year.trim()) : null;
    setIjazahVault((prev) => [
      {
        riwayah,
        sheikhName,
        year: Number.isFinite(year) ? year : null,
        sanadSummary: ijDraft.sanadSummary.trim(),
        certificateUrl: ijDraft.certificateUrl || '',
        _localPreview: ijDraft.localPreview || '',
        verifiedByAdmin: false,
      },
      ...prev.slice(0, 11),
    ]);
    setIjDraft({ riwayah: '', sheikhName: '', year: '', sanadSummary: '', certificateUrl: '', localPreview: '' });
  };

  const handleAddEducation = () => {
    if (pendingReview) return;
    const title = edDraft.title.trim();
    if (!title) {
      toast?.error?.(isAr ? 'يرجى إدخال اسم الدرجة العلمية أو الجائزة' : 'Please enter title');
      return;
    }
    const year = edDraft.year.trim() ? Number(edDraft.year.trim()) : null;
    setEducationAwards((prev) => [
      {
        kind: edDraft.kind || 'degree',
        title,
        issuer: edDraft.issuer.trim(),
        year: Number.isFinite(year) ? year : null,
      },
      ...prev.slice(0, 14),
    ]);
    setEdDraft({ kind: 'degree', title: '', issuer: '', year: '' });
  };

  const handleSubmitCareerCv = async () => {
    if (submitting || pendingReview) return;
    setFormError('');
    setSubmitting(true);
    try {
      const cleanVault = ijazahVault
        .filter((item) => item?.riwayah && item?.sheikhName)
        .slice(0, 12)
        .map((item) => ({
          riwayah: String(item.riwayah).trim(),
          sheikhName: String(item.sheikhName).trim(),
          year: item.year ? Number(item.year) : null,
          sanadSummary: String(item.sanadSummary || '').trim(),
          certificateUrl: String(item.certificateUrl || '').trim(),
        }));

      const cleanExperiences = experiences
        .filter((item) => item?.role && item?.institution)
        .slice(0, 15)
        .map((item) => ({
          role: String(item.role).trim(),
          institution: String(item.institution).trim(),
          ...(item.startYear ? { startYear: Number(item.startYear) } : {}),
          endYear: item.current ? null : (item.endYear ? Number(item.endYear) : null),
          current: Boolean(item.current),
          highlights: String(item.highlights || '').trim(),
        }));

      const cleanAwards = educationAwards
        .filter((item) => item?.title)
        .slice(0, 15)
        .map((item) => ({
          kind: item.kind || 'degree',
          title: String(item.title).trim(),
          issuer: String(item.issuer || '').trim(),
          year: item.year ? Number(item.year) : null,
        }));

      const res = await api.post(
        '/api/teachers/dashboard/profile-change',
        {
          changes: {
            careerProfile: {
              headline: headline.trim(),
              teachingPhilosophy: teachingPhilosophy.trim(),
              experiences: cleanExperiences,
              ijazahVault: cleanVault,
              educationAwards: cleanAwards,
            },
          },
        },
        { auth: true }
      );
      onProfileChangeUpdated?.(res.request || null);
      toast?.success?.(
        isAr
          ? 'تم إرسال السيرة المهنية وخزينة الإجازات لمراجعة الإدارة بنجاح — ستظهر للطلاب فور الاعتماد.'
          : 'Career CV submitted for Admin review!'
      );
    } catch (err) {
      const msg = err?.message || (isAr ? 'تعذر إرسال السيرة المهنية' : 'Could not submit Career CV');
      setFormError(msg);
      toast?.error?.(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = () => {
    if (!withdrawPendingProfileChange || withdrawingProfileChange) return;
    if (window.confirm(isAr ? 'هل تريد سحب طلب التعديل المعلّق لفتح التعديل من جديد؟' : 'Withdraw pending request to edit again?')) {
      withdrawPendingProfileChange();
    }
  };

  const resolveThumb = (entry) => {
    if (entry?._localPreview) return entry._localPreview;
    const url = entry?.certificateUrl ? teacherPublicImage(entry.certificateUrl) : '';
    return url && !url.endsWith('/default-teacher.png') ? url : '';
  };

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* Hero Banner */}
      <section className="rounded-2xl border border-[var(--wn-gold)]/40 bg-gradient-to-br from-[var(--wn-emerald-deep)] to-[var(--wn-emerald-dark)] p-5 md:p-6 text-[var(--wn-mark-ivory)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-gold)]/40 bg-white/10 px-3 py-1 text-xs font-bold text-[var(--wn-gold-soft)]">
              <Briefcase size={13} aria-hidden="true" />
              <span>{isAr ? 'استوديو السيرة المهنية وخزينة الإجازات بالسند' : 'Professional Career CV & Verified Ijazah Vault'}</span>
            </span>
            <h2 className="text-xl font-black text-white">
              {isAr ? 'ابنِ سيرتك المهنية القرآنية الكاملة لتُقنع أولياء الأمور والطلاب' : 'Build your verified Quranic Career CV to win family trust'}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--wn-mint)] max-w-2xl">
              {isAr
                ? 'أضف عنوانك التعريفي، فلسفتك التربوية، خبراتك في المساجد والأكاديميات، خزينة إجازاتك الموثّقة بالسند، وجوائزك العلمية — وتظهر مباشرة على صفحتك العامة وتطبيق الطالب فور اعتماد الإدارة.'
                : 'Showcase your headline, teaching philosophy, experience timeline, verified Ijazah vault, and awards across Web & Student App.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={publicPath}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-extrabold text-white hover:bg-white/20"
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span>{isAr ? 'معاينة صفحتي' : 'Public Page'}</span>
            </Link>
            <a
              href={printableCvPath}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--wn-gold)] px-3.5 text-xs font-extrabold text-[var(--wn-emerald-deep)] hover:opacity-95"
            >
              <Printer size={14} aria-hidden="true" />
              <span>{isAr ? 'طباعة السيرة PDF' : 'Print CV PDF'}</span>
            </a>
          </div>
        </div>

        {/* Sub-tab Switcher */}
        <div className="flex flex-wrap gap-2 pt-1">
          {[
            { id: 'career', label: isAr ? `الهوية والخبرات (${experiences.length + educationAwards.length})` : `Identity & Career (${experiences.length + educationAwards.length})`, Icon: Briefcase },
            { id: 'ijazah', label: isAr ? `خزينة الإجازات (${ijazahVault.length})` : `Ijazah Vault (${ijazahVault.length})`, Icon: Award },
            { id: 'preview', label: isAr ? 'معاينة كما يراها الطالب' : 'Student Preview', Icon: Sparkles },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-xs font-extrabold transition ${
                subTab === id
                  ? 'bg-white text-[var(--wn-emerald-deep)]'
                  : 'border border-white/20 bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              <Icon size={14} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Pending Review Governance Alert */}
      {pendingReview && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)] p-4 text-xs text-[var(--wn-badge-gold-text)]">
          <div className="flex items-start gap-2">
            <ShieldCheck size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="block font-extrabold">
                {isAr ? 'لديك طلب تعديل ملف/سيرة قيد مراجعة الإدارة حاليًا' : 'You have a pending profile/CV update under Admin review'}
              </strong>
              <p className="mt-0.5">
                {isAr
                  ? 'يمكنك انتظار اعتماد الإدارة أو سحب الطلب المعلّق لإجراء تعديلات إضافية وإعادة الإرسال.'
                  : 'Wait for Admin review or withdraw your pending request to edit and resubmit.'}
              </p>
            </div>
          </div>
          {typeof withdrawPendingProfileChange === 'function' && (
            <button
              type="button"
              disabled={withdrawingProfileChange}
              onClick={handleWithdraw}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3 text-xs font-extrabold text-[var(--wn-heading)]"
            >
              {withdrawingProfileChange ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}
              <span>{isAr ? 'سحب الطلب وإعادة التعديل' : 'Withdraw & Edit'}</span>
            </button>
          )}
        </div>
      )}

      {/* TAB 1: Identity, Experiences & Education/Awards */}
      {subTab === 'career' && (
        <div className="space-y-5">
          {/* Headline & Philosophy */}
          <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4">
            <h3 className="text-sm font-black text-[var(--wn-heading)] flex items-center gap-2">
              <Sparkles size={16} className="text-[var(--wn-gold)]" aria-hidden="true" />
              <span>{isAr ? 'الهوية التعريفية وفلسفة التدريس' : 'Professional Headline & Teaching Philosophy'}</span>
            </h3>
            <div>
              <label htmlFor="cv-headline" className="block text-xs font-bold text-[var(--wn-heading)]">
                {isAr ? 'العنوان المهني المختصر (يظهر مباشرة تحت اسمك)' : 'Professional Headline'}
              </label>
              <input
                id="cv-headline"
                maxLength={160}
                disabled={pendingReview}
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder={isAr ? 'مثال: مُجيز برواية حفص وشعبة · متخصص في تأسيس الأطفال وتبسيط التجويد للمشغولين' : 'e.g. Certified Hafs & Shuba Tutor · Kids Foundation & Practical Tajweed'}
                className="input-field mt-1 w-full"
              />
            </div>
            <div>
              <label htmlFor="cv-philosophy" className="block text-xs font-bold text-[var(--wn-heading)]">
                {isAr ? 'منهجيتك وأسلوبك في الحصة (فلسفة التدريس)' : 'Teaching Philosophy & Method'}
              </label>
              <textarea
                id="cv-philosophy"
                rows={4}
                maxLength={600}
                disabled={pendingReview}
                value={teachingPhilosophy}
                onChange={(e) => setTeachingPhilosophy(e.target.value)}
                placeholder={isAr ? 'اشرح كيف تجعل الحصة ممتعة ومثمرة وكيف تتابع حفظ ومراجعة الطالب أسبوعيًا...' : 'Describe how you make sessions structured, motivating, and effective...'}
                className="input-field mt-1 w-full"
              />
            </div>
          </section>

          {/* Work Experiences */}
          <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black text-[var(--wn-heading)] flex items-center gap-2">
                <Briefcase size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{isAr ? `الخبرات العملية والتدريسية (${experiences.length}/15)` : `Teaching Experiences (${experiences.length}/15)`}</span>
              </h3>
            </div>

            {!pendingReview && (
              <div className="rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    maxLength={120}
                    value={expDraft.role}
                    onChange={(e) => setExpDraft((p) => ({ ...p, role: e.target.value }))}
                    placeholder={isAr ? 'المسمى الوظيفي * (مثال: معلم تحفيظ وإقراء)' : 'Role *'}
                    className="input-field text-xs"
                  />
                  <input
                    type="text"
                    maxLength={140}
                    value={expDraft.institution}
                    onChange={(e) => setExpDraft((p) => ({ ...p, institution: e.target.value }))}
                    placeholder={isAr ? 'المؤسسة / المسجد / الأكاديمية *' : 'Institution / Academy *'}
                    className="input-field text-xs"
                  />
                  <input
                    type="number"
                    min={1960}
                    max={2035}
                    value={expDraft.startYear}
                    onChange={(e) => setExpDraft((p) => ({ ...p, startYear: e.target.value }))}
                    placeholder={isAr ? 'سنة البداية (مثال: 2019)' : 'Start Year'}
                    className="input-field text-xs"
                  />
                  <div className="flex items-center gap-2">
                    {!expDraft.current && (
                      <input
                        type="number"
                        min={1960}
                        max={2035}
                        value={expDraft.endYear}
                        onChange={(e) => setExpDraft((p) => ({ ...p, endYear: e.target.value }))}
                        placeholder={isAr ? 'سنة النهاية' : 'End Year'}
                        className="input-field flex-1 text-xs"
                      />
                    )}
                    <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-heading)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={expDraft.current}
                        onChange={(e) => setExpDraft((p) => ({ ...p, current: e.target.checked }))}
                      />
                      <span>{isAr ? 'أعمل هنا حاليًا' : 'Current'}</span>
                    </label>
                  </div>
                  <input
                    type="text"
                    maxLength={300}
                    value={expDraft.highlights}
                    onChange={(e) => setExpDraft((p) => ({ ...p, highlights: e.target.value }))}
                    placeholder={isAr ? 'أبرز الإنجازات (مثال: تخرج 15 خاتمًا، تدريس القاعدة النورانية)' : 'Key highlights (optional)'}
                    className="input-field sm:col-span-2 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddExperience}
                  className="wn-btn wn-btn--secondary min-h-[38px] text-xs font-extrabold"
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{isAr ? 'إضافة الخبرة للقائمة' : 'Add Experience'}</span>
                </button>
              </div>
            )}

            {experiences.length > 0 && (
              <div className="space-y-2.5">
                {experiences.map((exp, idx) => (
                  <div key={`exp-${idx}`} className="flex items-start justify-between gap-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5">
                    <div className="space-y-0.5 text-xs">
                      <strong className="block text-sm text-[var(--wn-heading)]">{exp.role}</strong>
                      <p className="font-bold text-[var(--wn-badge-emerald-text)]">
                        {exp.institution}
                        {exp.startYear ? ` · ${exp.startYear} – ${exp.current ? (isAr ? 'حتى الآن' : 'Present') : (exp.endYear || '')}` : ''}
                      </p>
                      {exp.highlights && <p className="text-[var(--wn-text-secondary)] pt-0.5">{exp.highlights}</p>}
                    </div>
                    {!pendingReview && (
                      <button
                        type="button"
                        onClick={() => setExperiences((prev) => prev.filter((_, i) => i !== idx))}
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--wn-surface)] text-[var(--wn-text-danger)]"
                        aria-label={isAr ? 'حذف الخبرة' : 'Remove experience'}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Education, Courses & Awards */}
          <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4">
            <h3 className="text-sm font-black text-[var(--wn-heading)] flex items-center gap-2">
              <GraduationCap size={16} className="text-[var(--wn-gold)]" aria-hidden="true" />
              <span>{isAr ? `المؤهلات والدورات والجوائز (${educationAwards.length}/15)` : `Education & Awards (${educationAwards.length}/15)`}</span>
            </h3>

            {!pendingReview && (
              <div className="rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {EDUCATION_KINDS.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      onClick={() => setEdDraft((p) => ({ ...p, kind: k.id }))}
                      className={`rounded-full border px-3 py-1 text-xs font-bold ${
                        edDraft.kind === k.id
                          ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                          : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)]'
                      }`}
                    >
                      {isAr ? k.ar : k.en}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    maxLength={140}
                    value={edDraft.title}
                    onChange={(e) => setEdDraft((p) => ({ ...p, title: e.target.value }))}
                    placeholder={isAr ? 'العنوان * (مثال: المركز الأول في مسابقة الأزهر)' : 'Title *'}
                    className="input-field sm:col-span-2 text-xs"
                  />
                  <input
                    type="number"
                    min={1960}
                    max={2035}
                    value={edDraft.year}
                    onChange={(e) => setEdDraft((p) => ({ ...p, year: e.target.value }))}
                    placeholder={isAr ? 'السنة' : 'Year'}
                    className="input-field text-xs"
                  />
                  <input
                    type="text"
                    maxLength={140}
                    value={edDraft.issuer}
                    onChange={(e) => setEdDraft((p) => ({ ...p, issuer: e.target.value }))}
                    placeholder={isAr ? 'الجهة المانحة (مثال: الأزهر الشريف / وزارة الأوقاف)' : 'Issuing body'}
                    className="input-field sm:col-span-3 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddEducation}
                  className="wn-btn wn-btn--secondary min-h-[38px] text-xs font-extrabold"
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{isAr ? 'إضافة المؤهل / الجائزة' : 'Add Item'}</span>
                </button>
              </div>
            )}

            {educationAwards.length > 0 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {educationAwards.map((ed, idx) => {
                  const kindLabel = EDUCATION_KINDS.find((k) => k.id === ed.kind);
                  return (
                    <div key={`ed-${idx}`} className="flex items-start justify-between gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
                      <div className="text-xs space-y-0.5">
                        <span className="inline-block rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                          {isAr ? kindLabel?.ar : kindLabel?.en}
                        </span>
                        <strong className="block text-[var(--wn-heading)] pt-0.5">{ed.title}</strong>
                        <span className="text-[var(--wn-text-secondary)]">
                          {[ed.issuer, ed.year].filter(Boolean).join(' · ')}
                        </span>
                      </div>
                      {!pendingReview && (
                        <button
                          type="button"
                          onClick={() => setEducationAwards((prev) => prev.filter((_, i) => i !== idx))}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--wn-surface)] text-[var(--wn-text-danger)]"
                          aria-label={isAr ? 'حذف' : 'Remove'}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Ijazah Vault */}
      {subTab === 'ijazah' && (
        <section
          onPaste={handlePasteCertEvent}
          className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-[var(--wn-heading)] flex items-center gap-2">
              <Award size={17} className="text-[var(--wn-gold)]" aria-hidden="true" />
              <span>{isAr ? `خزينة الإجازات والأسانيد (${ijazahVault.length}/12)` : `Verified Ijazah & Sanad Vault (${ijazahVault.length}/12)`}</span>
            </h3>
          </div>

          {!pendingReview && (
            <div className="rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
              <strong className="block text-xs font-extrabold text-[var(--wn-heading)]">
                {isAr ? 'إضافة إجازة جديدة مع صورة السند (يمكن لصق الصورة بـ Ctrl+V)' : 'Add a new Ijazah with certificate scan (Ctrl+V supported)'}
              </strong>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  maxLength={140}
                  value={ijDraft.riwayah}
                  onChange={(e) => setIjDraft((p) => ({ ...p, riwayah: e.target.value }))}
                  placeholder={isAr ? 'الرواية / القراءة * (مثال: حفص عن عاصم)' : 'Riwayah *'}
                  className="input-field text-xs"
                />
                <input
                  type="text"
                  maxLength={140}
                  value={ijDraft.sheikhName}
                  onChange={(e) => setIjDraft((p) => ({ ...p, sheikhName: e.target.value }))}
                  placeholder={isAr ? 'اسم الشيخ المُجيز *' : 'Certifying Sheikh *'}
                  className="input-field text-xs"
                />
                <input
                  type="number"
                  min={1960}
                  max={2035}
                  value={ijDraft.year}
                  onChange={(e) => setIjDraft((p) => ({ ...p, year: e.target.value }))}
                  placeholder={isAr ? 'سنة الإجازة (اختياري)' : 'Year (optional)'}
                  className="input-field text-xs"
                />
                <textarea
                  rows={2}
                  maxLength={400}
                  value={ijDraft.sanadSummary}
                  onChange={(e) => setIjDraft((p) => ({ ...p, sanadSummary: e.target.value }))}
                  placeholder={isAr ? 'نبذة مختصرة عن السند أو الطريق (مثال: من طريق الشاطبية بسند متصل إلى النبي ﷺ)' : 'Short Sanad summary (optional)'}
                  className="input-field sm:col-span-3 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="cv-ijazah-cert-upload"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--wn-emerald-soft)] px-3 text-xs font-extrabold text-[var(--wn-badge-emerald-text)] cursor-pointer"
                >
                  {uploadingCertIdx === -1 ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
                  <span>{ijDraft.certificateUrl ? (isAr ? 'تغيير صورة الشهادة ✓' : 'Change Certificate ✓') : (isAr ? 'رفع صورة الإجازة' : 'Upload Scan')}</span>
                  <input
                    id="cv-ijazah-cert-upload"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) uploadCertificateImage(f, -1);
                    }}
                  />
                </label>

                <button
                  type="button"
                  disabled={pastingCert}
                  onClick={handlePasteCertButton}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-heading)]"
                >
                  {pastingCert ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={14} aria-hidden="true" />}
                  <span>{isAr ? 'لصق صورة الإجازة' : 'Paste Scan'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleAddIjazah}
                  className="wn-btn wn-btn--primary min-h-[38px] text-xs font-extrabold ms-auto"
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{isAr ? 'إضافة الإجازة للخزينة' : 'Add to Vault'}</span>
                </button>
              </div>

              {ijDraft.localPreview && (
                <img src={ijDraft.localPreview} alt="Ijazah preview" className="h-24 rounded-lg border border-[var(--wn-border)] object-cover" />
              )}
            </div>
          )}

          {ijazahVault.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--wn-text-secondary)]">
              {isAr ? 'لم تُضف إجازات في الخزينة بعد — أضف إجازاتك أعلاه ثم أرسلها للاعتماد.' : 'No Ijazah entries yet — add yours above and submit for review.'}
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {ijazahVault.map((entry, idx) => {
                const thumb = resolveThumb(entry);
                return (
                  <div key={`ijz-${idx}`} className="flex items-start gap-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5">
                    {thumb ? (
                      <img src={thumb} alt={entry.riwayah} className="h-16 w-16 shrink-0 rounded-lg border border-[var(--wn-border)] object-cover" />
                    ) : (
                      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-gold)]">
                        <FileImage size={22} aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <strong className="text-sm text-[var(--wn-heading)]">{entry.riwayah}</strong>
                        {entry.verifiedByAdmin && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                            <CheckCircle2 size={11} aria-hidden="true" />
                            <span>{isAr ? 'موثّقة' : 'Verified'}</span>
                          </span>
                        )}
                      </div>
                      <p className="font-bold text-[var(--wn-text-primary)]">
                        {entry.sheikhName}{entry.year ? ` · ${entry.year}` : ''}
                      </p>
                      {entry.sanadSummary && <p className="text-[var(--wn-text-secondary)]">{entry.sanadSummary}</p>}
                      {!pendingReview && (
                        <div className="flex flex-wrap items-center gap-2 pt-1.5">
                          <label className="inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-bold text-[var(--wn-heading)] cursor-pointer">
                            {uploadingCertIdx === idx ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Upload size={12} aria-hidden="true" />}
                            <span>{thumb ? (isAr ? 'استبدال الصورة' : 'Replace') : (isAr ? 'إرفاق صورة' : 'Attach Scan')}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="sr-only"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) uploadCertificateImage(f, idx);
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setIjazahVault((prev) => prev.filter((_, i) => i !== idx))}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-bold text-[var(--wn-status-danger-text)]"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>{isAr ? 'حذف' : 'Remove'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: Live Student-Facing Preview */}
      {subTab === 'preview' && (
        <section className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 md:p-6 space-y-5">
          <div className="border-b border-[var(--wn-border)] pb-4">
            <span className="text-xs font-bold text-[var(--wn-badge-emerald-text)]">
              {isAr ? 'معاينة حيّة لشكل سيرتك المهنية في صفحة المعلم العامة:' : 'Live preview of your student-facing CV:'}
            </span>
            <h3 className="mt-1 text-lg font-black text-[var(--wn-heading)]">
              {teacher?.personalInfo?.fullName || ''}
            </h3>
            {headline && (
              <p className="mt-1 text-sm font-bold text-[var(--wn-emerald)]">{headline}</p>
            )}
            {teachingPhilosophy && (
              <p className="mt-2 text-xs leading-relaxed text-[var(--wn-text-secondary)] whitespace-pre-line">{teachingPhilosophy}</p>
            )}
          </div>

          {experiences.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-black text-[var(--wn-heading)]">{isAr ? 'الخبرات العملية' : 'Experience'}</h4>
              <div className="space-y-2">
                {experiences.map((exp, i) => (
                  <div key={`pv-exp-${i}`} className="rounded-xl bg-[var(--wn-surface-soft)] p-3 text-xs">
                    <strong className="text-[var(--wn-heading)]">{exp.role}</strong> — <span>{exp.institution}</span>
                    {exp.highlights && <p className="mt-1 text-[var(--wn-text-secondary)]">{exp.highlights}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {ijazahVault.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-xs font-black text-[var(--wn-heading)]">{isAr ? 'خزينة الإجازات' : 'Ijazah Vault'}</h4>
              <div className="grid gap-2 sm:grid-cols-2">
                {ijazahVault.map((ij, i) => (
                  <div key={`pv-ij-${i}`} className="rounded-xl border border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)]/40 p-3 text-xs">
                    <strong className="text-[var(--wn-heading)]">{ij.riwayah}</strong>
                    <p className="text-[var(--wn-text-secondary)]">{ij.sheikhName}{ij.year ? ` (${ij.year})` : ''}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {formError && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3 text-xs font-bold text-[var(--wn-status-danger-text)]">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      {/* Save & Submit Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4">
        <p className="text-xs text-[var(--wn-text-secondary)]">
          {isAr
            ? 'تُرسل جميع تحديثات السيرة المهنية وخزينة الإجازات لمراجعة الإدارة وتُنشر للطلاب وتطبيق الطالب فور الاعتماد.'
            : 'All Career CV & Ijazah Vault updates are reviewed by Admin before going live.'}
        </p>
        <button
          type="button"
          disabled={submitting || pendingReview}
          onClick={handleSubmitCareerCv}
          className="wn-btn wn-btn--primary min-h-[44px] px-5 text-xs font-extrabold disabled:opacity-50"
        >
          {submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
          <span>
            {submitting
              ? (isAr ? 'جاري الإرسال…' : 'Submitting…')
              : pendingReview
                ? (isAr ? 'قيد مراجعة الإدارة' : 'Pending Review')
                : (isAr ? 'إرسال السيرة المهنية لمراجعة الإدارة' : 'Submit Career CV for Review')}
          </span>
        </button>
      </div>
    </div>
  );
}
