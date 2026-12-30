import { AlertTriangle, Award, CheckCircle2, Loader2, Send, ShieldCheck, Sparkles, Video } from 'lucide-react';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import { isFemaleTeacher, safeTeacherAvatarSrc } from '../../lib/teacherMedia';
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
  savingProfileChange,
  submitProfileChange,
  onOpenAi,
  onOpenPortfolio,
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
                <span>{locale === 'ar' ? 'معرض أعمالي ومشاركة الرابط' : 'Portfolio & Share Link'}</span>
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
        )}

        <form
          onSubmit={submitProfileChange}
          className="mt-6 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5"
        >
          <div className="mb-4">
            <h4 className="font-bold text-[var(--wn-heading)]">{acc.editTitle || 'تعديل الملف العام'}</h4>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1">
              {acc.editSubtitle || 'حدّث بياناتك أو وسائطك، ثم أرسلها للمراجعة. البيانات الحالية تظل منشورة حتى اعتماد التغيير.'}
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
                  {locale === 'ar' ? 'خصوصية قسم السيدات مفعّلة تلقائيًا' : 'Ladies Section Privacy Active'}
                </strong>
                <p className="mt-0.5 opacity-90">
                  {locale === 'ar'
                    ? 'حفاظًا على خصوصيتك، لا تُعرض الصور الشخصية أو فيديوهات الظهور في قسم السيدات. يمكنك رفع تلاواتك الصوتية ومقاطع الموشن جرافيك من تبويب «معرض أعمالي» بعد مراجعة الإدارة.'
                    : 'To protect your privacy, personal photos and face videos are disabled for the Ladies Section. Upload voice recitations or motion-graphic clips via My Portfolio for Admin approval.'}
                </p>
              </div>
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              ...(!female ? [['profilePhoto', acc.filePhoto || 'صورة شخصية جديدة', 'image/jpeg,image/png']] : []),
              ...(!female ? [['introductionVideo', acc.fileIntroVideo || 'فيديو تعريفي جديد', 'video/mp4,video/webm,video/quicktime']] : []),
              ['recitationVideo', female ? (locale === 'ar' ? 'فيديو موشن جرافيك / تلاوة مصحف جديد' : 'New motion-graphic / Mushaf recitation') : (acc.fileRecitationVideo || 'فيديو تلاوة جديد'), 'video/mp4,video/webm,video/quicktime'],
              ...(!female ? [['teachingMethodVideo', acc.fileMethodVideo || 'فيديو طريقة تدريس جديد', 'video/mp4,video/webm,video/quicktime']] : []),
            ].map(([key, label, accept]) => {
              const fileId = `profile-file-${key}`;
              return (
                <label
                  key={key}
                  htmlFor={fileId}
                  className="rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-sm text-[var(--wn-text-primary)] cursor-pointer focus-within:ring-2 focus-within:ring-[var(--wn-focus)]"
                >
                  <strong className="block mb-2 text-[var(--wn-heading)]">{label}</strong>
                  <input
                    id={fileId}
                    type="file"
                    accept={accept}
                    disabled={pendingReview}
                    className="block w-full text-xs text-[var(--wn-text-secondary)]"
                    onChange={(event) => setProfileFiles((current) => ({ ...current, [key]: event.target.files?.[0] || null }))}
                  />
                  {profileFiles[key] ? (
                    <small className="block mt-1 text-[var(--wn-badge-emerald-text)]">{profileFiles[key].name}</small>
                  ) : null}
                </label>
              );
            })}
          </div>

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
                  : (acc.submitChangesBtn || 'إرسال التعديلات للمراجعة')}
            </span>
          </button>
        </form>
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
