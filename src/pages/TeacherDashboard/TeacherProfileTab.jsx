import { useState } from 'react';
import {
  AlertTriangle,
  Award,
  Briefcase,
  CheckCircle2,
  ClipboardPaste,
  FileImage,
  KeyRound,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import WahyVideoPlayer from '../../components/shared/WahyVideoPlayer';
import api from '../../lib/api';
import {
  isFemaleTeacher,
  safeTeacherAvatarSrc,
  teacherPublicImage,
  teacherPublicVideo,
} from '../../lib/teacherMedia';
import {
  extractImagesFromClipboardEvent,
  formatShortBytes,
  readImagesFromNavigatorClipboard,
} from '../../lib/clipboardImage';
import { resolveIntlLocale } from '../../lib/locale';
import {
  COUNTRY_OPTIONS,
  EXPERIENCE_OPTIONS,
  IJAZAH_OPTIONS,
  UNIVERSITY_PRESETS,
  getGovernoratesForCountry,
} from '../TeacherRegistration/constants';

function parseSelectedIjazat(ijazaType = '') {
  const raw = String(ijazaType || '').trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  return IJAZAH_OPTIONS.filter(
    (opt) => raw.includes(opt.ar) || lower.includes(opt.en.toLowerCase()) || lower.includes(opt.id)
  ).map((opt) => opt.id);
}

function formatMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v ?? '')),
    String(template || '')
  );
}

export default function TeacherProfileTab({
  teacher,
  user,
  statusLabel,
  profileChange,
  profileEdit,
  setProfileEdit,
  profileFiles,
  setProfileFiles,
  ijazahUploadItems = [],
  setIjazahUploadItems,
  savingProfileChange,
  profileUploadProgress = 0,
  submitProfileChange,
  withdrawPendingProfileChange,
  withdrawingProfileChange = false,
  onOpenAi,
  onOpenPortfolio,
  onOpenCareer,
  onPasswordChanged,
  toast,
  locale,
  t,
}) {
  const tp = t?.teacherPortal || {};
  const acc = tp.account || {};
  const intlLocale = resolveIntlLocale(locale);
  const teacherName = teacher?.personalInfo?.fullName || user?.name || tp.welcome?.tutorFallback || 'معلمنا';
  const rawEmail = String(user?.email || '').trim();
  const displayEmail = rawEmail && !rawEmail.endsWith('@phone.wahywanamaa.local') ? rawEmail : '—';
  const pendingReview = profileChange?.status === 'pending';
  const female = isFemaleTeacher(teacher);
  const isAr = locale === 'ar';
  const currentCountry = profileEdit.country || teacher?.personalInfo?.country || 'مصر';
  const governorates = getGovernoratesForCountry(currentCountry);
  const cityOptions = profileEdit.city && !governorates.includes(profileEdit.city)
    ? [profileEdit.city, ...governorates]
    : governorates;
  const selectedIjazatIds = parseSelectedIjazat(profileEdit.ijazaType);
  const hasCustomExp = !EXPERIENCE_OPTIONS.some((opt) => Number(opt.value) === Number(profileEdit.teachingExperience));

  const [playingSlot, setPlayingSlot] = useState('');
  const [pastingIjazah, setPastingIjazah] = useState(false);

  // Account Security & Password Change state
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  const loginUsername = String(teacher?.user?.username || user?.username || '').trim();
  const passwordLockedByAdmin = Boolean(
    teacher?.user?.passwordChangeLockedByAdmin ?? user?.passwordChangeLockedByAdmin
  );
  const lastPasswordChangeAt = teacher?.user?.passwordChangedAt || user?.passwordChangedAt || null;

  const handlePasswordSubmit = async (event) => {
    event.preventDefault();
    if (savingPw || passwordLockedByAdmin) return;
    setPwError('');

    if (!pwForm.currentPassword) {
      setPwError(isAr ? 'يرجى إدخال كلمة المرور الحالية' : 'Please enter your current password');
      return;
    }
    if (pwForm.newPassword.length < 8) {
      setPwError(isAr ? 'كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف' : 'New password must be at least 8 characters');
      return;
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setPwError(isAr ? 'تأكيد كلمة المرور الجديدة غير متطابق' : 'New password confirmation does not match');
      return;
    }

    setSavingPw(true);
    try {
      await api.post(
        '/api/auth/change-password',
        {
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword,
        },
        { auth: true }
      );
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      toast?.success?.(
        isAr
          ? 'تم تغيير كلمة المرور بنجاح — سيتم تحويلك لتسجيل الدخول بكلمة المرور الجديدة.'
          : 'Password changed successfully — please sign in again with your new password.'
      );
      onPasswordChanged?.();
    } catch (err) {
      setPwError(err?.message || (isAr ? 'تعذر تغيير كلمة المرور' : 'Could not change password'));
    } finally {
      setSavingPw(false);
    }
  };

  const currentPublishedVideos = [
    {
      key: 'recitationVideo',
      label: female
        ? (isAr ? 'فيديو التلاوة / موشن جرافيك' : 'Recitation / Motion Video')
        : (acc.fileRecitationVideo || (isAr ? 'فيديو التلاوة' : 'Recitation Video')),
      url: teacherPublicVideo(teacher?.media?.recitationVideo),
    },
    {
      key: 'introductionVideo',
      label: female
        ? (isAr ? 'فيديو تعريفي (موشن جرافيك)' : 'Intro Video (Motion-Graphic)')
        : (acc.fileIntroVideo || (isAr ? 'الفيديو التعريفي' : 'Intro Video')),
      url: teacherPublicVideo(teacher?.media?.introductionVideo),
    },
    {
      key: 'teachingMethodVideo',
      label: female
        ? (isAr ? 'فيديو أسلوب التدريس (موشن جرافيك)' : 'Teaching Method (Motion-Graphic)')
        : (acc.fileMethodVideo || (isAr ? 'فيديو أسلوب التدريس' : 'Teaching Method Video')),
      url: teacherPublicVideo(teacher?.media?.teachingMethodVideo),
    },
  ].filter((item) => Boolean(item.url));

  const publishedIjazahVault = Array.isArray(teacher?.careerProfile?.ijazahVault)
    ? teacher.careerProfile.ijazahVault
    : [];

  const defaultRiwayah = String(profileEdit.ijazaType || '').split('،')[0]?.trim() || 'حفص عن عاصم';
  const defaultSheikh = String(teacher?.quranInfo?.sheikhName || '').trim() || (isAr ? 'إجازة موثّقة بالسند المتصل' : 'Connected Sanad Ijazah');

  const appendIjazahFiles = (filesList) => {
    if (pendingReview || typeof setIjazahUploadItems !== 'function') return;
    const incoming = Array.from(filesList || []).filter((f) => f && String(f.type || '').startsWith('image/'));
    if (!incoming.length) return;
    const remaining = Math.max(0, 12 - publishedIjazahVault.length - ijazahUploadItems.length);
    if (remaining <= 0) {
      toast?.error?.(isAr ? 'الحد الأقصى لخزينة الإجازات هو 12 شهادة' : 'Maximum 12 Ijazah certificates allowed');
      return;
    }
    const entries = incoming.slice(0, remaining).map((file, idx) => ({
      id: `ijz-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      riwayah: defaultRiwayah,
      sheikhName: defaultSheikh,
    }));
    setIjazahUploadItems((prev) => [...prev, ...entries]);
    toast?.success?.(
      isAr
        ? `تم إرفاق ${entries.length} ${entries.length === 1 ? 'صورة إجازة' : 'صور إجازات'} (ستُرفع عند الإرسال للمراجعة)`
        : `Attached ${entries.length} certificate image(s)`
    );
  };

  const removeIjazahItem = (id) => {
    if (typeof setIjazahUploadItems !== 'function') return;
    setIjazahUploadItems((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const updateIjazahItemField = (id, field, value) => {
    if (typeof setIjazahUploadItems !== 'function') return;
    setIjazahUploadItems((prev) => prev.map((item) => (
      item.id === id ? { ...item, [field]: value } : item
    )));
  };

  const handlePasteIjazahEvent = async (event) => {
    if (pendingReview) return;
    const images = await extractImagesFromClipboardEvent(event, { allowWebp: true, prefix: 'ijazah' });
    if (images.length > 0) {
      event.preventDefault();
      appendIjazahFiles(images);
    }
  };

  const handlePasteIjazahButton = async () => {
    if (pendingReview || pastingIjazah) return;
    setPastingIjazah(true);
    try {
      const { files, errorCode } = await readImagesFromNavigatorClipboard({ allowWebp: true, prefix: 'ijazah' });
      if (files.length > 0) {
        appendIjazahFiles(files);
      } else if (errorCode === 'denied') {
        toast?.error?.(isAr ? 'يرجى السماح بصلاحية الحافظة أو استخدم Ctrl+V مباشرة' : 'Allow clipboard access or press Ctrl+V');
      } else {
        toast?.error?.(isAr ? 'لا توجد صورة منسوخة في الحافظة حاليًا — انسخ صورة ثم اضغط Ctrl+V' : 'No image found in clipboard');
      }
    } finally {
      setPastingIjazah(false);
    }
  };

  const handlePasteAvatarEvent = async (event) => {
    if (pendingReview || female) return;
    const images = await extractImagesFromClipboardEvent(event, { allowWebp: false, prefix: 'profile-photo' });
    if (images[0]) {
      event.preventDefault();
      setProfileFiles((current) => ({ ...current, profilePhoto: images[0] }));
      toast?.success?.(isAr ? 'تم لصق الصورة الشخصية بنجاح' : 'Profile photo pasted');
    }
  };

  const toggleIjazahOption = (id) => {
    if (pendingReview) return;
    setProfileEdit((current) => {
      const currentIds = parseSelectedIjazat(current.ijazaType);
      const nextIds = currentIds.includes(id)
        ? currentIds.filter((item) => item !== id)
        : [...currentIds, id];
      const nextLabel = nextIds
        .map((optId) => IJAZAH_OPTIONS.find((opt) => opt.id === optId)?.ar)
        .filter(Boolean)
        .join('، ');
      return {
        ...current,
        ijazaType: nextLabel,
        numberOfIjazat: nextIds.length,
      };
    });
  };

  const handleWithdrawClick = () => {
    if (!withdrawPendingProfileChange || withdrawingProfileChange) return;
    const confirmed = window.confirm(
      isAr
        ? 'هل تريد سحب طلب التعديل المعلّق؟ سيُفتح لك النموذج فورًا للتعديل وإرسال طلب جديد.'
        : 'Withdraw your pending profile change request so you can edit and resubmit?'
    );
    if (confirmed) withdrawPendingProfileChange();
  };

  const mediaSlots = [
    ...(!female
      ? [['profilePhoto', acc.filePhoto || (isAr ? 'صورة شخصية جديدة (أو لصق Ctrl+V)' : 'New profile photo'), 'image/jpeg,image/png']]
      : []),
    [
      'recitationVideo',
      female
        ? (isAr ? 'فيديو موشن جرافيك / تلاوة مصحف جديد' : 'New motion-graphic / Mushaf recitation')
        : (acc.fileRecitationVideo || (isAr ? 'فيديو تلاوة جديد' : 'New recitation video')),
      'video/mp4,video/webm,video/quicktime',
    ],
    [
      'introductionVideo',
      female
        ? (isAr ? 'فيديو تعريفي (موشن جرافيك / صوتي فقط)' : 'New intro video (motion-graphic only)')
        : (acc.fileIntroVideo || (isAr ? 'فيديو تعريفي جديد' : 'New intro video')),
      'video/mp4,video/webm,video/quicktime',
    ],
    [
      'teachingMethodVideo',
      female
        ? (isAr ? 'فيديو أسلوب التدريس (موشن جرافيك / شاشة مصحف)' : 'New teaching method (motion-graphic / screen)')
        : (acc.fileMethodVideo || (isAr ? 'فيديو طريقة تدريس جديد' : 'New teaching method video')),
      'video/mp4,video/webm,video/quicktime',
    ],
  ];

  const selectedMediaCount = Object.values(profileFiles).filter(Boolean).length + ijazahUploadItems.length;

  return (
    <div className="wn-teacher-profile-view">
      <section className="wn-teacher-profile-card">
        <div className="wn-teacher-profile-card__top">
          <TeacherAvatar
            src={safeTeacherAvatarSrc(teacher)}
            name={teacherName}
            alt={teacherName}
            size="lg"
            className="wn-teacher-profile-card__avatar rounded-full shrink-0"
          />
          <div>
            <span className="wn-teacher-profile-card__status">
              <CheckCircle2 size={14} aria-hidden="true" /> {statusLabel(teacher?.status)}
            </span>
            <h3>{teacherName}</h3>
            <p>
              {teacher?.academicInfo?.qualification
                || teacher?.academicInfo?.specialization
                || acc.defaultQualification
                || 'معلم قرآن كريم'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {typeof onOpenPortfolio === 'function' && (
              <button
                type="button"
                onClick={onOpenPortfolio}
                className="wn-btn wn-btn--primary min-h-[44px] text-xs"
              >
                <Video size={16} aria-hidden="true" />
                <span>{isAr ? 'معرض أعمالي ومشاركة الرابط' : 'Portfolio & Share Link'}</span>
              </button>
            )}
            {typeof onOpenCareer === 'function' && (
              <button
                type="button"
                onClick={onOpenCareer}
                className="wn-btn wn-btn--secondary min-h-[44px] text-xs"
              >
                <Briefcase size={16} aria-hidden="true" />
                <span>{isAr ? 'السيرة المهنية والخبرات' : 'Career CV'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAi}
              className="wn-teacher-ai-button min-h-[44px]"
            >
              <Sparkles size={16} aria-hidden="true" /> {acc.aiAssistantBtn || 'مساعد المعلم'}
            </button>
          </div>
        </div>

        <div className="wn-teacher-profile-grid">
          <InfoRow label={acc.emailLabel || 'البريد'} value={displayEmail} />
          <InfoRow label={acc.phoneLabel || 'الهاتف'} value={teacher?.personalInfo?.phone || user?.phone} />
          <InfoRow label={acc.countryLabel || 'البلد'} value={teacher?.personalInfo?.country} />
          <InfoRow label={acc.cityLabel || 'المدينة'} value={teacher?.personalInfo?.city} />
          <InfoRow label={acc.universityLabel || 'الجامعة'} value={teacher?.academicInfo?.university} />
          <InfoRow label={acc.specializationLabel || 'التخصص'} value={teacher?.academicInfo?.specialization} />
          <InfoRow label={acc.experienceLabel || 'سنوات الخبرة'} value={teacher?.quranInfo?.teachingExperience} />
          <InfoRow label={acc.ijazatLabel || 'الإجازات'} value={teacher?.quranInfo?.numberOfIjazat} />
        </div>

        {/* Currently Published Media & Certificates Overview */}
        {(currentPublishedVideos.length > 0 || publishedIjazahVault.length > 0) && (
          <div className="mt-5 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[var(--wn-heading)] flex items-center gap-2">
                <Video size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>{isAr ? 'ملفاتك وفيديوهاتك المنشورة حالياً على ملفك العام' : 'Your Currently Published Media & Certificates'}</span>
              </h4>
              <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {isAr
                  ? `${currentPublishedVideos.length} فيديو · ${publishedIjazahVault.length} شهادة موثّقة`
                  : `${currentPublishedVideos.length} video(s) · ${publishedIjazahVault.length} certificate(s)`}
              </span>
            </div>

            {currentPublishedVideos.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {currentPublishedVideos.map((vid) => {
                  const isOpen = playingSlot === vid.key;
                  return (
                    <div
                      key={vid.key}
                      className={`rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3 space-y-2 ${
                        isOpen ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs font-extrabold text-[var(--wn-heading)] truncate">{vid.label}</strong>
                        <button
                          type="button"
                          onClick={() => setPlayingSlot(isOpen ? '' : vid.key)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--wn-emerald-soft)] px-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90"
                        >
                          {isOpen ? <X size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                          <span>{isOpen ? (isAr ? 'إغلاق' : 'Close') : (isAr ? 'معاينة الفيديو' : 'Preview')}</span>
                        </button>
                      </div>
                      {isOpen && (
                        <WahyVideoPlayer
                          src={vid.url}
                          title={vid.label}
                          locale={locale}
                          autoPlay
                          compact
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {publishedIjazahVault.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[var(--wn-border)]">
                <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                  {isAr ? 'شهادات الإجازة الموثّقة في ملفك:' : 'Verified Ijazah Certificates:'}
                </p>
                <div className="flex flex-wrap gap-2.5">
                  {publishedIjazahVault.map((entry, idx) => {
                    const imgSrc = entry.certificateUrl ? teacherPublicImage(entry.certificateUrl) : '';
                    return (
                      <div
                        key={`pub-ijz-${idx}`}
                        className="flex items-center gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-2 pr-3"
                      >
                        {imgSrc && !imgSrc.endsWith('/default-teacher.png') ? (
                          <img
                            src={imgSrc}
                            alt={entry.riwayah || 'Ijazah'}
                            className="h-10 w-10 rounded-lg object-cover border border-[var(--wn-border)]"
                          />
                        ) : (
                          <Award size={18} className="text-[var(--wn-gold)] shrink-0" aria-hidden="true" />
                        )}
                        <div className="text-xs">
                          <strong className="block text-[var(--wn-heading)]">{entry.riwayah}</strong>
                          <span className="text-[var(--wn-text-secondary)]">{entry.sheikhName}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="wn-teacher-profile-note">
          <AlertTriangle size={17} aria-hidden="true" />
          <div>
            <strong>{acc.publicNoteTitle || 'بيانات الملف العام'}</strong>
            <p>{acc.publicNoteDesc || 'أي تعديل ترسله هنا لا يظهر للطلاب إلا بعد مراجعة الإدارة واعتماده.'}</p>
          </div>
        </div>

        {profileChange && (
          <div
            className={`mt-5 rounded-xl border p-4 text-sm ${
              profileChange.status === 'pending'
                ? 'border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                : profileChange.status === 'approved'
                  ? 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                  : 'border-[var(--wn-danger)]/30 bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)]'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <strong className="block">
                  {profileChange.status === 'pending'
                    ? (acc.changePending || 'طلب التعديل قيد مراجعة الإدارة')
                    : profileChange.status === 'approved'
                      ? (acc.changeApproved || 'آخر تعديل تم اعتماده')
                      : (acc.changeRejected || 'آخر تعديل لم يتم اعتماده')}
                </strong>
                {profileChange.adminNote ? (
                  <p className="mt-1">
                    {formatMsg(acc.adminNote || 'ملاحظة الإدارة: {note}', { note: profileChange.adminNote })}
                  </p>
                ) : null}
                {profileChange.createdAt ? (
                  <small className="block mt-1 opacity-80">
                    {new Date(profileChange.createdAt).toLocaleString(intlLocale)}
                  </small>
                ) : null}
              </div>

              {profileChange.status === 'pending' && typeof withdrawPendingProfileChange === 'function' && (
                <button
                  type="button"
                  disabled={withdrawingProfileChange}
                  onClick={handleWithdrawClick}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3 py-1.5 text-xs font-extrabold text-[var(--wn-heading)] hover:border-[var(--wn-danger)] hover:text-[var(--wn-text-danger)] disabled:opacity-50"
                >
                  {withdrawingProfileChange ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw size={14} aria-hidden="true" />
                  )}
                  <span>{isAr ? 'سحب الطلب وإعادة التعديل' : 'Withdraw & Edit Again'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        <form
          onSubmit={submitProfileChange}
          className="mt-6 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5"
        >
          <div className="mb-4">
            <h4 className="font-bold text-[var(--wn-heading)]">{acc.editTitle || 'تعديل الملف العام'}</h4>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1">
              {acc.editSubtitle || 'حدّث بياناتك أو ارفع عدة فيديوهات وشهادات معًا بالتوازي، ثم أرسلها للمراجعة. البيانات الحالية تظل منشورة حتى اعتماد التغيير.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="profile-edit-fullName" className="block text-sm font-semibold text-[var(--wn-text-primary)]">
                {acc.fieldFullName || 'الاسم العام'}
              </label>
              <input
                id="profile-edit-fullName"
                className="input-field w-full mt-1"
                value={profileEdit.fullName}
                disabled={pendingReview}
                onChange={(event) => setProfileEdit((current) => ({ ...current, fullName: event.target.value }))}
              />
            </div>

            <div>
              <label htmlFor="profile-edit-country" className="block text-sm font-semibold text-[var(--wn-text-primary)]">
                {acc.countryLabel || (isAr ? 'الدولة' : 'Country')}
              </label>
              <select
                id="profile-edit-country"
                className="input-field w-full mt-1"
                value={currentCountry}
                disabled={pendingReview}
                onChange={(event) => {
                  const nextCountry = event.target.value;
                  const nextGovs = getGovernoratesForCountry(nextCountry);
                  setProfileEdit((current) => ({
                    ...current,
                    country: nextCountry,
                    city: nextGovs.includes(current.city) ? current.city : (nextGovs[0] || ''),
                  }));
                }}
              >
                {!COUNTRY_OPTIONS.some((item) => item.value === currentCountry) && currentCountry ? (
                  <option value={currentCountry}>{currentCountry}</option>
                ) : null}
                {COUNTRY_OPTIONS.map((item) => (
                  <option key={item.code} value={item.value}>{item.value}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="profile-edit-city" className="block text-sm font-semibold text-[var(--wn-text-primary)]">
                {isAr ? 'المحافظة / المدينة' : (acc.fieldCity || 'Governorate / City')}
              </label>
              <select
                id="profile-edit-city"
                className="input-field w-full mt-1"
                value={profileEdit.city || ''}
                disabled={pendingReview}
                onChange={(event) => setProfileEdit((current) => ({ ...current, city: event.target.value }))}
              >
                <option value="">{isAr ? 'اختر المحافظة / المدينة' : 'Select city'}</option>
                {cityOptions.map((gov) => (
                  <option key={gov} value={gov}>{gov}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="profile-edit-university" className="block text-sm font-semibold text-[var(--wn-text-primary)]">
                {acc.fieldUniversity || 'الجامعة / جهة الدراسة'}
              </label>
              <input
                id="profile-edit-university"
                list="wn-teacher-university-presets"
                className="input-field w-full mt-1"
                value={profileEdit.university}
                disabled={pendingReview}
                onChange={(event) => setProfileEdit((current) => ({ ...current, university: event.target.value }))}
              />
              <datalist id="wn-teacher-university-presets">
                {UNIVERSITY_PRESETS.map((uni) => (
                  <option key={uni.value} value={uni.value} />
                ))}
              </datalist>
            </div>

            {[
              ['faculty', acc.fieldFaculty || 'الكلية'],
              ['qualification', acc.fieldQualification || 'المؤهل'],
            ].map(([key, label]) => {
              const inputId = `profile-edit-${key}`;
              return (
                <div key={key}>
                  <label htmlFor={inputId} className="block text-sm font-semibold text-[var(--wn-text-primary)]">
                    {label}
                  </label>
                  <input
                    id={inputId}
                    className="input-field w-full mt-1"
                    value={profileEdit[key]}
                    disabled={pendingReview}
                    onChange={(event) => setProfileEdit((current) => ({ ...current, [key]: event.target.value }))}
                  />
                </div>
              );
            })}

            <div>
              <label htmlFor="profile-edit-exp" className="block text-sm font-semibold text-[var(--wn-text-primary)]">
                {acc.fieldExperience || 'سنوات الخبرة'}
              </label>
              <select
                id="profile-edit-exp"
                className="input-field w-full mt-1"
                value={String(profileEdit.teachingExperience ?? 0)}
                disabled={pendingReview}
                onChange={(event) => setProfileEdit((current) => ({ ...current, teachingExperience: Number(event.target.value) }))}
              >
                {hasCustomExp ? (
                  <option value={String(profileEdit.teachingExperience)}>
                    {isAr ? `${profileEdit.teachingExperience} سنوات` : `${profileEdit.teachingExperience} years`}
                  </option>
                ) : null}
                {EXPERIENCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={String(opt.value)}>
                    {isAr ? opt.ar : opt.en}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--wn-heading)]">
                <Award size={15} className="text-[var(--wn-gold)]" aria-hidden="true" />
                <span>{isAr ? 'الإجازات والقراءات (اختياري — اختر من القائمة)' : 'Ijazat & Qiraat (Optional — Select)'}</span>
              </span>
              <span className="text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                {selectedIjazatIds.length > 0
                  ? (isAr ? `محدّد: ${selectedIjazatIds.length}` : `Selected: ${selectedIjazatIds.length}`)
                  : (Number(profileEdit.numberOfIjazat || 0) > 0
                    ? (isAr ? `المسجّل حالياً: ${profileEdit.numberOfIjazat}` : `Current: ${profileEdit.numberOfIjazat}`)
                    : (isAr ? 'بدون إجازات محددة' : 'None selected'))}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {IJAZAH_OPTIONS.map((opt) => {
                const active = selectedIjazatIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={pendingReview}
                    onClick={() => toggleIjazahOption(opt.id)}
                    aria-pressed={active}
                    className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-bold transition disabled:opacity-50 ${
                      active
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                        : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-emerald)]'
                    }`}
                  >
                    {isAr ? opt.ar : opt.en}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3">
            <label htmlFor="profile-edit-bio" className="block text-sm font-semibold text-[var(--wn-text-primary)]">
              {acc.fieldBio || 'نبذة تظهر للطلاب'}
            </label>
            <textarea
              id="profile-edit-bio"
              rows={4}
              maxLength={1200}
              className="input-field w-full mt-1"
              value={profileEdit.bio}
              disabled={pendingReview}
              onChange={(event) => setProfileEdit((current) => ({ ...current, bio: event.target.value }))}
            />
          </div>

          {female && (
            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3.5 text-xs text-[var(--wn-badge-emerald-text)]">
              <ShieldCheck size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <strong className="block font-bold">
                  {isAr ? 'خصوصية قسم السيدات مفعّلة تلقائيًا' : 'Ladies Section Privacy Active'}
                </strong>
                <p className="mt-0.5 opacity-90">
                  {isAr
                    ? 'حفاظًا على خصوصيتك، تُخفى الصورة الشخصية تلقائيًا خلف شعار الأكاديمية. يمكنك رفع فيديوهات الموشن جرافيك (تلاوة · تعريفي · أسلوب التدريس) وصور الإجازات والشهادات أدناه أو عبر «معرض أعمالي» لمراجعة الإدارة واعتمادها.'
                    : 'To protect your privacy, personal photos remain hidden behind the Academy emblem. You can upload motion-graphic videos (recitation, intro, teaching style) and Ijazah certificates below for Admin approval.'}
                </p>
              </div>
            </div>
          )}

          {/* Parallel Media Upload Slots */}
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {mediaSlots.map(([key, label, accept]) => {
              const fileId = `profile-file-${key}`;
              const chosen = profileFiles[key];
              return (
                <div
                  key={key}
                  onPaste={key === 'profilePhoto' ? handlePasteAvatarEvent : undefined}
                  className="rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-sm text-[var(--wn-text-primary)] focus-within:ring-2 focus-within:ring-[var(--wn-focus)]"
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <label htmlFor={fileId} className="font-bold text-xs text-[var(--wn-heading)] cursor-pointer">
                      {label}
                    </label>
                    {chosen && !pendingReview && (
                      <button
                        type="button"
                        onClick={() => setProfileFiles((current) => ({ ...current, [key]: null }))}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-text-danger)]"
                        aria-label={isAr ? 'إزالة الملف' : 'Remove file'}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <input
                    id={fileId}
                    type="file"
                    accept={accept}
                    disabled={pendingReview}
                    className="block w-full text-xs text-[var(--wn-text-secondary)]"
                    onChange={(event) => setProfileFiles((current) => ({ ...current, [key]: event.target.files?.[0] || null }))}
                  />
                  {chosen ? (
                    <small className="block mt-1.5 font-bold text-[var(--wn-badge-emerald-text)] truncate">
                      ✓ {chosen.name} {chosen.size ? `(${formatShortBytes(chosen.size)})` : ''}
                    </small>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* Ijazah Certificate Images Multi-Upload & Ctrl+V Paste Zone */}
          {typeof setIjazahUploadItems === 'function' && (
            <div
              onPaste={handlePasteIjazahEvent}
              className="mt-4 rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileImage size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                  <div>
                    <strong className="block text-xs font-extrabold text-[var(--wn-heading)]">
                      {isAr ? 'إرفاق صور إجازات أو شهادات جديدة (اختياري — متعدد أو لصق Ctrl+V)' : 'Attach New Ijazah / Certificate Images (Optional — Multi or Ctrl+V)'}
                    </strong>
                    <span className="text-xs text-[var(--wn-text-secondary)]">
                      {isAr
                        ? 'يمكنك اختيار عدة صور دفعة واحدة أو لصقها مباشرة من الحافظة لتوثيقها في خزينة إجازاتك.'
                        : 'Select multiple images at once or paste directly from your clipboard.'}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={pendingReview || pastingIjazah}
                    onClick={handlePasteIjazahButton}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] disabled:opacity-50"
                  >
                    {pastingIjazah ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={13} aria-hidden="true" />}
                    <span>{isAr ? 'لصق صورة' : 'Paste Image'}</span>
                  </button>
                  <label
                    htmlFor="profile-ijazah-multi"
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--wn-emerald-soft)] px-3 text-xs font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer ${pendingReview ? 'opacity-50 pointer-events-none' : ''}`}
                  >
                    <Upload size={13} aria-hidden="true" />
                    <span>{isAr ? 'اختيار صور الإجازات' : 'Pick Certificate Images'}</span>
                    <input
                      id="profile-ijazah-multi"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      disabled={pendingReview}
                      className="sr-only"
                      onChange={(event) => {
                        appendIjazahFiles(event.target.files);
                        event.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              {ijazahUploadItems.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  {ijazahUploadItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start gap-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-2.5"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.file?.name || 'Ijazah'}
                        className="h-16 w-16 shrink-0 rounded-lg object-cover border border-[var(--wn-border)]"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                            {item.file?.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeIjazahItem(item.id)}
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-text-danger)]"
                            aria-label={isAr ? 'إزالة الصورة' : 'Remove image'}
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </div>
                        <input
                          type="text"
                          value={item.riwayah}
                          disabled={pendingReview}
                          onChange={(e) => updateIjazahItemField(item.id, 'riwayah', e.target.value)}
                          placeholder={isAr ? 'الرواية (مثال: حفص عن عاصم)' : 'Riwayah (e.g. Hafs)'}
                          className="input-field w-full text-xs py-1"
                        />
                        <input
                          type="text"
                          value={item.sheikhName}
                          disabled={pendingReview}
                          onChange={(e) => updateIjazahItemField(item.id, 'sheikhName', e.target.value)}
                          placeholder={isAr ? 'اسم الشيخ المُجيز أو الجهة' : 'Certifying Sheikh / Issuer'}
                          className="input-field w-full text-xs py-1"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {savingProfileChange && profileUploadProgress > 0 && (
            <div className="mt-4 space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                <div
                  className="h-full bg-[var(--wn-emerald)] transition-all"
                  style={{ width: `${profileUploadProgress}%` }}
                />
              </div>
              <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {isAr
                  ? `جاري رفع الملفات بالتوازي وإرسالها للمراجعة (${profileUploadProgress}%)…`
                  : `Uploading files in parallel (${profileUploadProgress}%)…`}
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={savingProfileChange || pendingReview}
            className="wn-btn wn-btn--primary min-h-[44px] mt-5 inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {savingProfileChange ? (
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            ) : (
              <Send size={16} aria-hidden="true" />
            )}
            <span>
              {savingProfileChange
                ? (acc.submittingBtn || 'جاري الإرسال…')
                : pendingReview
                  ? (acc.underReviewBtn || 'قيد المراجعة')
                  : selectedMediaCount > 0
                    ? (isAr ? `رفع ${selectedMediaCount} ملف وإرسال التعديلات للمراجعة` : `Upload ${selectedMediaCount} file(s) & Submit`)
                    : (acc.submitChangesBtn || 'إرسال التعديلات للمراجعة')}
            </span>
          </button>
        </form>

        {/* Account Security & Password Management */}
        <section className="mt-6 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound size={18} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
              <div>
                <h4 className="font-bold text-[var(--wn-heading)]">
                  {isAr ? 'أمان الحساب وبيانات الدخول' : 'Account Security & Login Access'}
                </h4>
                <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
                  {loginUsername
                    ? (isAr ? `اسم المستخدم للدخول: @${loginUsername}` : `Login username: @${loginUsername}`)
                    : (isAr ? `الدخول عبر البريد أو رقم الهاتف المسجّل` : 'Sign in via your registered email or phone')}
                  {lastPasswordChangeAt
                    ? ` · ${isAr ? 'آخر تحديث لكلمة المرور:' : 'Last updated:'} ${new Date(lastPasswordChangeAt).toLocaleDateString(intlLocale)}`
                    : ''}
                </p>
              </div>
            </div>
            {passwordLockedByAdmin && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                <Lock size={12} aria-hidden="true" />
                <span>{isAr ? 'تغيير كلمة المرور مُدار بواسطة الإدارة' : 'Managed by Admin'}</span>
              </span>
            )}
          </div>

          {passwordLockedByAdmin ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3.5 text-xs text-[var(--wn-badge-emerald-text)]">
              <Lock size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                {isAr
                  ? 'لأغراض الأمان وتنظيم الحسابات، يتم تعديل كلمة مرور هذا الحساب حصريًا عبر إدارة أكاديمية وَحْيٌ وَنَمَاء. تواصل مع الإدارة في حال رغبتك بتحديث كلمة المرور.'
                  : 'For account security, password updates for this account are managed exclusively by Academy Administration. Contact Admin if you need a reset.'}
              </p>
            </div>
          ) : (
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="pw-current" className="block text-xs font-bold text-[var(--wn-heading)]">
                    {isAr ? 'كلمة المرور الحالية *' : 'Current Password *'}
                  </label>
                  <input
                    id="pw-current"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={pwForm.currentPassword}
                    onChange={(e) => setPwForm((p) => ({ ...p, currentPassword: e.target.value }))}
                    className="input-field mt-1 w-full text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="pw-new" className="block text-xs font-bold text-[var(--wn-heading)]">
                    {isAr ? 'كلمة المرور الجديدة (8+ أحرف) *' : 'New Password (8+ chars) *'}
                  </label>
                  <input
                    id="pw-new"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={pwForm.newPassword}
                    onChange={(e) => setPwForm((p) => ({ ...p, newPassword: e.target.value }))}
                    className="input-field mt-1 w-full text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="pw-confirm" className="block text-xs font-bold text-[var(--wn-heading)]">
                    {isAr ? 'تأكيد كلمة المرور الجديدة *' : 'Confirm New Password *'}
                  </label>
                  <input
                    id="pw-confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={pwForm.confirmPassword}
                    onChange={(e) => setPwForm((p) => ({ ...p, confirmPassword: e.target.value }))}
                    className="input-field mt-1 w-full text-xs"
                  />
                </div>
              </div>

              {pwError && (
                <p role="alert" className="rounded-lg bg-[var(--wn-status-danger-bg)] p-2.5 text-xs font-bold text-[var(--wn-status-danger-text)]">
                  {pwError}
                </p>
              )}

              <button
                type="submit"
                disabled={savingPw}
                className="wn-btn wn-btn--secondary min-h-[40px] text-xs font-extrabold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {savingPw ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <KeyRound size={14} aria-hidden="true" />}
                <span>{savingPw ? (isAr ? 'جاري التحديث…' : 'Updating…') : (isAr ? 'تحديث كلمة المرور' : 'Update Password')}</span>
              </button>
            </form>
          )}
        </section>
      </section>
    </div>
  );
}

function InfoRow({ label, value }) {
  return (
    <div className="bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] rounded-lg p-3">
      <span className="text-[var(--wn-text-secondary)] text-xs">{label}</span>
      <p className="font-semibold text-[var(--wn-text-primary)]">{value || '—'}</p>
    </div>
  );
}
