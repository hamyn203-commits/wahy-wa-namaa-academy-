import { useId, useMemo, useState } from 'react';
import {
  Award, BookOpen, CheckCircle2, Eye, EyeOff, FileAudio, KeyRound,
  Loader2, RefreshCw, Send, ShieldCheck, Sparkles, Upload, UserPlus,
} from 'lucide-react';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';
import {
  AGE_OPTIONS,
  BIO_TEMPLATES,
  COUNTRY_OPTIONS,
  EXPERIENCE_OPTIONS,
  GRADUATION_YEAR_OPTIONS,
  IJAZAH_OPTIONS,
  LANGUAGE_OPTIONS,
  SPECIALIZATION_OPTIONS,
  UNIVERSITY_PRESETS,
  getGovernoratesForCountry,
} from '../TeacherRegistration/constants';

const ARABIC_SLUG_MAP = {
  'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ى': 'a', 'ة': 'a',
  'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh',
  'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh',
  'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh',
  'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ه': 'h', 'و': 'w', 'ؤ': 'w', 'ي': 'y', 'ئ': 'y', 'ء': '',
};

function generateClientPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const pick = (pool) => {
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return pool[buf[0] % pool.length];
    }
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const num = Array.from({ length: 4 }, () => pick(digits)).join('');
  return `Wn-${num}-${pick(upper)}${pick(lower)}${pick(digits)}`;
}

function suggestUsername(fullName = '', phone = '') {
  let out = '';
  for (const ch of String(fullName || '').trim().toLowerCase()) {
    if (/[a-z0-9]/.test(ch)) out += ch;
    else if (ARABIC_SLUG_MAP[ch] !== undefined) out += ARABIC_SLUG_MAP[ch];
    else if (/[\s._-]/.test(ch)) out += '.';
  }
  const slug = out
    .split('.')
    .map((p) => p.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .slice(0, 2)
    .join('.')
    .slice(0, 24);
  const tail = String(phone || '').replace(/\D/g, '').slice(-3);
  if (slug.length >= 3) return tail ? `${slug}.${tail}` : slug;
  return tail ? `wn.teacher.${tail}` : '';
}

function createInitialForm() {
  return {
    name: '',
    phone: '',
    whatsappSameAsPhone: true,
    whatsapp: '',
    email: '',
    username: '',
    usernameEditedManually: false,
    password: generateClientPassword(),
    mustChangePassword: true,
    sendCredentials: true,
    sendViaWhatsapp: true,
    sendViaEmail: true,
    gender: 'male',
    age: 30,
    country: 'مصر',
    city: 'القاهرة',
    address: '',
    university: 'جامعة الأزهر الشريف',
    faculty: 'الدراسات الإسلامية',
    qualification: 'إجازة / بكالوريوس',
    specialization: 'تحفيظ وتجويد',
    graduationYear: 2018,
    teachingExperience: 4,
    hasIjazah: false,
    selectedIjazat: [],
    sheikhName: '',
    sanad: '',
    specializations: ['tajweed', 'children'],
    languages: ['arabic'],
    hourlyRate: 50,
    bio: '',
    isFeatured: false,
    isPublic: true,
  };
}

export default function AdminAddTeacherPanel({ onCreated }) {
  const { isRTL } = useI18n();
  const toast = useToast();
  const uid = useId();

  const [form, setForm] = useState(() => createInitialForm());
  const [showPassword, setShowPassword] = useState(true);
  const [files, setFiles] = useState({
    profilePhoto: null,
    recitationVideo: null,
    ijazatFiles: [],
    idCardFront: null,
    idCardBack: null,
  });
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState('');

  const isFemale = form.gender === 'female';
  const governorates = useMemo(() => getGovernoratesForCountry(form.country), [form.country]);

  const updateField = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if ((key === 'name' || key === 'phone') && !prev.usernameEditedManually) {
        next.username = suggestUsername(
          key === 'name' ? value : prev.name,
          key === 'phone' ? value : prev.phone
        );
      }
      if (key === 'country') {
        const nextCities = getGovernoratesForCountry(value);
        if (!nextCities.includes(prev.city)) {
          next.city = nextCities[0] || '';
        }
      }
      return next;
    });
  };

  const toggleArrayValue = (key, value) => {
    setForm((prev) => {
      const list = Array.isArray(prev[key]) ? prev[key] : [];
      const exists = list.includes(value);
      const next = exists ? list.filter((v) => v !== value) : [...list, value];
      return { ...prev, [key]: next };
    });
  };

  const handleToggleIjazahChip = (label) => {
    setForm((prev) => {
      const list = Array.isArray(prev.selectedIjazat) ? prev.selectedIjazat : [];
      const exists = list.includes(label);
      const nextList = exists ? list.filter((item) => item !== label) : [...list, label];
      return {
        ...prev,
        hasIjazah: nextList.length > 0 ? true : prev.hasIjazah,
        selectedIjazat: nextList,
      };
    });
  };

  const handleReset = () => {
    setForm(createInitialForm());
    setFiles({
      profilePhoto: null,
      recitationVideo: null,
      ijazatFiles: [],
      idCardFront: null,
      idCardBack: null,
    });
    setUploadStage('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const cleanName = form.name.trim();
    const cleanPhone = form.phone.trim();
    const cleanEmail = form.email.trim();
    if (!cleanName) {
      toast.error(isRTL ? 'يرجى إدخال اسم المعلم الكامل' : 'Full name is required');
      return;
    }
    if (!cleanPhone && !cleanEmail) {
      toast.error(isRTL ? 'يرجى إدخال رقم الهاتف أو البريد الإلكتروني على الأقل' : 'Phone or email is required');
      return;
    }
    if (form.password.trim() && form.password.trim().length < 8) {
      toast.error(isRTL ? 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' : 'Password must be at least 8 characters');
      return;
    }

    setSubmitting(true);
    try {
      const uploadedFiles = {};
      if (!isFemale && files.profilePhoto) {
        setUploadStage(isRTL ? 'جاري رفع الصورة الشخصية...' : 'Uploading profile photo...');
        uploadedFiles.profilePhoto = await uploadFileDirect(files.profilePhoto, 'teacher-public');
      }
      if (files.recitationVideo) {
        setUploadStage(isRTL ? 'جاري رفع التلاوة / الموشن جرافيك...' : 'Uploading recitation media...');
        uploadedFiles.recitationVideo = await uploadFileDirect(files.recitationVideo, 'teacher-public');
      }
      if (form.hasIjazah && files.ijazatFiles.length > 0) {
        setUploadStage(isRTL ? `جاري رفع صور الإجازات (${files.ijazatFiles.length})...` : 'Uploading Ijazah files...');
        const uploadedIjazat = [];
        for (const f of files.ijazatFiles.slice(0, 6)) {
          uploadedIjazat.push(await uploadFileDirect(f, 'teacher-private'));
        }
        uploadedFiles.ijazat = uploadedIjazat;
      }
      if (files.idCardFront) {
        setUploadStage(isRTL ? 'جاري رفع وجه الهوية...' : 'Uploading ID front...');
        uploadedFiles.idCardFront = await uploadFileDirect(files.idCardFront, 'teacher-private');
      }
      if (files.idCardBack) {
        setUploadStage(isRTL ? 'جاري رفع ظهر الهوية...' : 'Uploading ID back...');
        uploadedFiles.idCardBack = await uploadFileDirect(files.idCardBack, 'teacher-private');
      }

      setUploadStage(isRTL ? 'جاري إنشاء الحساب وإرسال بيانات الدخول...' : 'Creating account & dispatching credentials...');

      const selectedIjazat = form.hasIjazah ? form.selectedIjazat : [];
      const payload = {
        name: cleanName,
        phone: cleanPhone,
        whatsapp: form.whatsappSameAsPhone ? cleanPhone : form.whatsapp.trim(),
        email: cleanEmail,
        username: form.username.trim(),
        autoGenerateUsername: true,
        password: form.password.trim(),
        autoGeneratePassword: !form.password.trim(),
        mustChangePassword: Boolean(form.mustChangePassword),
        sendCredentials: Boolean(form.sendCredentials),
        deliveryChannels: {
          whatsapp: Boolean(form.sendViaWhatsapp),
          email: Boolean(form.sendViaEmail),
        },
        gender: form.gender,
        age: Number(form.age) || 30,
        country: form.country,
        city: form.city,
        address: form.address.trim(),
        university: form.university.trim() || 'جامعة الأزهر الشريف',
        faculty: form.faculty.trim() || 'الدراسات الإسلامية',
        qualification: form.qualification.trim() || 'إجازة / بكالوريوس',
        specialization: form.specialization.trim() || 'تحفيظ وتجويد',
        graduationYear: Number(form.graduationYear) || 2018,
        teachingExperience: Number(form.teachingExperience) || 0,
        selectedIjazat,
        numberOfIjazat: selectedIjazat.length,
        ijazaType: selectedIjazat.join('، '),
        sheikhName: form.hasIjazah ? form.sheikhName.trim() : '',
        sanad: form.hasIjazah ? form.sanad.trim() : '',
        specializations: form.specializations.length ? form.specializations : ['tajweed'],
        languages: form.languages.length ? form.languages : ['arabic'],
        hourlyRate: Math.max(0, Number(form.hourlyRate) || 50),
        bio: form.bio.trim(),
        isFeatured: Boolean(form.isFeatured),
        isPublic: Boolean(form.isPublic),
        uploadedFiles: Object.keys(uploadedFiles).length ? uploadedFiles : undefined,
      };

      const created = await api.post('/api/admin/teachers', payload, { auth: true });
      toast.success(
        created?.delivery?.anyAutoSent
          ? (isRTL ? 'تم إنشاء حساب المعلم وإرسال بيانات الدخول تلقائياً!' : 'Teacher created & credentials sent automatically!')
          : (isRTL ? 'تم إنشاء حساب المعلم وتجهيز بطاقة بيانات الدخول!' : 'Teacher created & credentials card ready!')
      );
      handleReset();
      await onCreated?.(created);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر إنشاء حساب المعلم' : 'Failed to create teacher'));
    } finally {
      setSubmitting(false);
      setUploadStage('');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Header banner */}
      <div className="wn-dashboard-surface border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-base font-extrabold text-[var(--wn-heading)] flex items-center gap-2">
            <UserPlus size={19} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? 'إضافة معلم جديد وإرسال بيانات الدخول تلقائياً' : 'Add New Teacher & Auto-Send Credentials'}</span>
          </h3>
          <p className="text-xs text-[var(--wn-text-secondary)]">
            {isRTL
              ? 'أنشئ ملفاً منظماً بالكامل مع اسم مستخدم وكلمة مرور متولدة تلقائياً، وأرسلها للمعلم عبر واتساب والبريد فور الحفظ مع إمكانية الاعتماد بضغطة واحدة.'
              : 'Create a structured teacher profile with auto-generated username & password and dispatch credentials immediately via WhatsApp & email.'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          disabled={submitting}
          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)]"
        >
          {isRTL ? 'تفريغ النموذج' : 'Reset Form'}
        </button>
      </div>

      {/* SECTION 1: Account & Credentials Automation */}
      <section className="wn-dashboard-surface space-y-4">
        <div className="flex items-center gap-2 border-b border-[var(--wn-border)] pb-3">
          <span className="w-7 h-7 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center">
            1
          </span>
          <div>
            <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'حساب الدخول والإرسال التلقائي لبيانات المعلم' : 'Login Account & Automated Credential Delivery'}
            </h4>
            <p className="text-[11px] text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'يمكن للمعلم تسجيل الدخول في الموقع أو تطبيق المعلم بـ: اسم المستخدم أو رقم الهاتف أو البريد الإلكتروني.'
                : 'Teacher can sign in on Web or Teacher App using Username, Phone, or Email.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div>
            <label htmlFor={`${uid}-name`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'الاسم الكامل للمعلم *' : 'Full Name *'}
            </label>
            <input
              id={`${uid}-name`}
              type="text"
              required
              placeholder={isRTL ? 'مثال: الشيخ أحمد محمود علي' : 'e.g. Sheikh Ahmed Mahmoud'}
              value={form.name}
              onChange={(e) => updateField('name', e.target.value)}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor={`${uid}-phone`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'رقم الهاتف (يدخل به أيضاً) *' : 'Phone Number (login ID) *'}
            </label>
            <input
              id={`${uid}-phone`}
              type="tel"
              dir="ltr"
              required={!form.email.trim()}
              placeholder="+201012345678 / 01012345678"
              value={form.phone}
              onChange={(e) => updateField('phone', e.target.value)}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm text-left"
            />
          </div>

          <div>
            <label htmlFor={`${uid}-email`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'البريد الإلكتروني (اختياري)' : 'Email (optional)'}
            </label>
            <input
              id={`${uid}-email`}
              type="email"
              dir="ltr"
              placeholder="teacher@example.com"
              value={form.email}
              onChange={(e) => updateField('email', e.target.value)}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm text-left"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {/* Username */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor={`${uid}-username`} className="text-xs font-bold text-[var(--wn-heading)]">
                {isRTL ? 'اسم المستخدم (تلقائي أو مخصص)' : 'Username (auto or custom)'}
              </label>
              <button
                type="button"
                onClick={() =>
                  setForm((p) => ({
                    ...p,
                    usernameEditedManually: false,
                    username: suggestUsername(p.name, p.phone),
                  }))
                }
                className="text-[11px] font-bold text-[var(--wn-emerald)] hover:underline inline-flex items-center gap-1"
              >
                <RefreshCw size={11} aria-hidden="true" />
                <span>{isRTL ? 'اقتراح' : 'Suggest'}</span>
              </button>
            </div>
            <input
              id={`${uid}-username`}
              type="text"
              dir="ltr"
              placeholder="ahmed.mahmoud.123"
              value={form.username}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  usernameEditedManually: true,
                  username: e.target.value.replace(/\s+/g, '.'),
                }))
              }
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm font-mono text-left"
            />
          </div>

          {/* Password with generator */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor={`${uid}-password`} className="text-xs font-bold text-[var(--wn-heading)]">
                {isRTL ? 'كلمة المرور (تُولد تلقائياً)' : 'Password (auto-generated)'}
              </label>
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, password: generateClientPassword() }))}
                className="text-[11px] font-bold text-[var(--wn-emerald)] hover:underline inline-flex items-center gap-1"
              >
                <KeyRound size={11} aria-hidden="true" />
                <span>{isRTL ? 'توليد جديدة' : 'Generate'}</span>
              </button>
            </div>
            <div className="relative">
              <input
                id={`${uid}-password`}
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                minLength={8}
                placeholder="Wn-4829-Km7"
                value={form.password}
                onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 pr-10 text-sm font-mono text-left"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)]"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {/* WhatsApp different toggle */}
          <div className="flex flex-col justify-between">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-[var(--wn-heading)] cursor-pointer mb-1">
              <input
                type="checkbox"
                checked={form.whatsappSameAsPhone}
                onChange={(e) => setForm((p) => ({ ...p, whatsappSameAsPhone: e.target.checked }))}
                className="w-4 h-4 accent-[var(--wn-emerald)]"
              />
              <span>{isRTL ? 'رقم الواتساب هو نفس رقم الهاتف' : 'WhatsApp same as phone'}</span>
            </label>
            {!form.whatsappSameAsPhone ? (
              <input
                type="tel"
                dir="ltr"
                placeholder={isRTL ? 'أدخل رقم الواتساب' : 'WhatsApp number'}
                value={form.whatsapp}
                onChange={(e) => setForm((p) => ({ ...p, whatsapp: e.target.value }))}
                className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm text-left"
              />
            ) : (
              <div className="min-h-[44px] rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 flex items-center text-xs text-[var(--wn-text-secondary)]">
                {isRTL ? 'سيتم الإرسال تلقائياً على رقم الهاتف المدخل' : 'Will dispatch to the entered phone number'}
              </div>
            )}
          </div>
        </div>

        {/* Auto-send toggles */}
        <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/35 p-3.5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <label className="inline-flex items-center gap-2 font-bold text-[var(--wn-heading)] cursor-pointer">
            <input
              type="checkbox"
              checked={form.sendCredentials}
              onChange={(e) => setForm((p) => ({ ...p, sendCredentials: e.target.checked }))}
              className="w-4 h-4 accent-[var(--wn-emerald)]"
            />
            <span>{isRTL ? 'إرسال اسم المستخدم وكلمة المرور للمعلم تلقائياً فور الحفظ' : 'Auto-send credentials immediately upon creation'}</span>
          </label>
          {form.sendCredentials ? (
            <>
              <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--wn-text-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.sendViaWhatsapp}
                  onChange={(e) => setForm((p) => ({ ...p, sendViaWhatsapp: e.target.checked }))}
                  className="w-4 h-4 accent-[var(--wn-emerald)]"
                />
                <span>{isRTL ? 'عبر واتساب' : 'WhatsApp'}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--wn-text-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.sendViaEmail}
                  onChange={(e) => setForm((p) => ({ ...p, sendViaEmail: e.target.checked }))}
                  className="w-4 h-4 accent-[var(--wn-emerald)]"
                />
                <span>{isRTL ? 'عبر البريد الإلكتروني (إن وُجد)' : 'Email (if provided)'}</span>
              </label>
            </>
          ) : null}
          <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--wn-text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={form.mustChangePassword}
              onChange={(e) => setForm((p) => ({ ...p, mustChangePassword: e.target.checked }))}
              className="w-4 h-4 accent-[var(--wn-emerald)]"
            />
            <span>{isRTL ? 'تذكير المعلم بتغيير كلمة المرور بعد أول دخول' : 'Advise password change on first login'}</span>
          </label>
        </div>
      </section>

      {/* SECTION 2: Structured Personal & Academic Info */}
      <section className="wn-dashboard-surface space-y-4">
        <div className="flex items-center gap-2 border-b border-[var(--wn-border)] pb-3">
          <span className="w-7 h-7 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center">
            2
          </span>
          <div>
            <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'البيانات الشخصية والأكاديمية (قوائم منظّمة)' : 'Personal & Academic Info (Structured)'}
            </h4>
            <p className="text-[11px] text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'السن والجامعة والبيانات الأكاديمية تبقى للإدارة فقط ولا تظهر للطلاب.'
                : 'Age and academic details remain Admin-only and are never shown publicly to students.'}
            </p>
          </div>
        </div>

        {/* Gender selector */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { value: 'male', ar: 'معلم (قسم الرجال والأطفال)', en: 'Male Teacher (Men & Kids)' },
            { value: 'female', ar: 'معلمة (قسم السيدات والفتيات)', en: 'Female Teacher (Ladies & Girls)' },
          ].map((opt) => {
            const active = form.gender === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => updateField('gender', opt.value)}
                className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs font-extrabold transition flex items-center justify-center gap-2 ${
                  active
                    ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]'
                    : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] hover:border-[var(--wn-border-strong)]'
                }`}
              >
                {active ? <CheckCircle2 size={15} aria-hidden="true" /> : null}
                <span>{isRTL ? opt.ar : opt.en}</span>
              </button>
            );
          })}
        </div>

        {isFemale ? (
          <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 p-3 flex items-start gap-2 text-xs text-[var(--wn-emerald-dark)]">
            <ShieldCheck size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {isRTL
                ? 'خصوصية قسم السيدات مفعّلة تلقائياً: يتم اعتماد شعار الأكاديمية الرسمي بدل الصورة الشخصية، وتُقبل التلاوة الصوتية أو فيديو الموشن جرافيك بدون ظهور وجه.'
                : 'Ladies privacy active: Official Academy logo is assigned automatically and voice/motion-graphic recitations are supported.'}
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label htmlFor={`${uid}-country`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'الدولة' : 'Country'}
            </label>
            <select
              id={`${uid}-country`}
              value={form.country}
              onChange={(e) => updateField('country', e.target.value)}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.value}>{c.value}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-city`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'المحافظة / المدينة' : 'Governorate / City'}
            </label>
            <select
              id={`${uid}-city`}
              value={form.city}
              onChange={(e) => updateField('city', e.target.value)}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm"
            >
              {governorates.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-age`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'السن (للإدارة فقط)' : 'Age (Admin only)'}
            </label>
            <select
              id={`${uid}-age`}
              value={form.age}
              onChange={(e) => updateField('age', Number(e.target.value))}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm"
            >
              {AGE_OPTIONS.map((ageNum) => (
                <option key={ageNum} value={ageNum}>{ageNum} {isRTL ? 'سنة' : 'yrs'}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor={`${uid}-rate`} className="block text-xs font-bold text-[var(--wn-heading)] mb-1">
              {isRTL ? 'أجر الحصة (ج.م)' : 'Session Rate (EGP)'}
            </label>
            <input
              id={`${uid}-rate`}
              type="number"
              min="10"
              max="2000"
              value={form.hourlyRate}
              onChange={(e) => updateField('hourlyRate', Number(e.target.value))}
              className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Academic presets */}
        <div className="space-y-2">
          <span className="block text-xs font-bold text-[var(--wn-heading)]">
            {isRTL ? 'الجامعة / الجهة الدراسية (اختيار سريع أو كتابة)' : 'University / Institution'}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {UNIVERSITY_PRESETS.map((uni) => {
              const active = form.university === uni.value;
              return (
                <button
                  key={uni.value}
                  type="button"
                  onClick={() => updateField('university', uni.value)}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition ${
                    active
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] border-[var(--wn-border)] hover:border-[var(--wn-border-strong)]'
                  }`}
                >
                  {isRTL ? uni.ar : uni.en}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <input
              type="text"
              placeholder={isRTL ? 'اسم الجامعة / المعهد' : 'University name'}
              value={form.university}
              onChange={(e) => updateField('university', e.target.value)}
              className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder={isRTL ? 'الكلية / القسم' : 'Faculty'}
              value={form.faculty}
              onChange={(e) => updateField('faculty', e.target.value)}
              className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
            />
            <input
              type="text"
              placeholder={isRTL ? 'المؤهل (مثال: ليسانس / إجازة)' : 'Qualification'}
              value={form.qualification}
              onChange={(e) => updateField('qualification', e.target.value)}
              className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
            />
            <select
              value={form.graduationYear}
              onChange={(e) => updateField('graduationYear', Number(e.target.value))}
              aria-label={isRTL ? 'سنة التخرج' : 'Graduation Year'}
              className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
            >
              {GRADUATION_YEAR_OPTIONS.map((y) => (
                <option key={y} value={y}>{isRTL ? `دفعة ${y}` : `Class of ${y}`}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Experience chips */}
        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-[var(--wn-heading)]">
            {isRTL ? 'سنوات الخبرة في التعليم' : 'Teaching Experience'}
          </span>
          <div className="flex flex-wrap gap-2">
            {EXPERIENCE_OPTIONS.map((exp) => {
              const active = Number(form.teachingExperience) === exp.value;
              return (
                <button
                  key={exp.value}
                  type="button"
                  onClick={() => updateField('teachingExperience', exp.value)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                  }`}
                >
                  {isRTL ? exp.ar : exp.en}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* SECTION 3: Quran Profile, Optional Ijazah & Bio */}
      <section className="wn-dashboard-surface space-y-4">
        <div className="flex items-center gap-2 border-b border-[var(--wn-border)] pb-3">
          <span className="w-7 h-7 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center">
            3
          </span>
          <div>
            <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'التخصصات والإجازة (اختياري) والنبذة للطلاب' : 'Specializations, Optional Ijazah & Student Bio'}
            </h4>
            <p className="text-[11px] text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'النبذة التعريفية هي التي تظهر للطلاب مع التلاوات وصور الإجازات المعتمدة.'
                : 'The bio appears publicly to students alongside approved recitations and Ijazah certificates.'}
            </p>
          </div>
        </div>

        {/* Optional Ijazah toggle & chips */}
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Award size={16} className="text-[var(--wn-gold)]" aria-hidden="true" />
              <span className="text-xs font-extrabold text-[var(--wn-heading)]">
                {isRTL ? 'الإجازات القرآنية والسند (اختياري بالكامل)' : 'Quran Ijazah & Sanad (Completely Optional)'}
              </span>
            </div>
            <div className="inline-flex rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, hasIjazah: false, selectedIjazat: [], sheikhName: '', sanad: '' }))}
                className={`px-3 py-1.5 rounded-lg font-bold transition ${
                  !form.hasIjazah
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                    : 'text-[var(--wn-text-secondary)]'
                }`}
              >
                {isRTL ? 'بدون إجازة حالياً' : 'No Ijazah for now'}
              </button>
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, hasIjazah: true }))}
                className={`px-3 py-1.5 rounded-lg font-bold transition ${
                  form.hasIjazah
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                    : 'text-[var(--wn-text-secondary)]'
                }`}
              >
                {isRTL ? '+ إضافة إجازة / روايات' : '+ Add Ijazah'}
              </button>
            </div>
          </div>

          {form.hasIjazah ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap gap-1.5">
                {IJAZAH_OPTIONS.map((ij) => {
                  const label = ij.ar;
                  const active = form.selectedIjazat.includes(label);
                  return (
                    <button
                      key={ij.id}
                      type="button"
                      onClick={() => handleToggleIjazahChip(label)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold border transition ${
                        active
                          ? 'bg-[var(--wn-gold)]/20 border-[var(--wn-gold)] text-[var(--wn-heading)]'
                          : 'bg-[var(--wn-surface)] border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:border-[var(--wn-border-strong)]'
                      }`}
                    >
                      {active ? '✓ ' : ''}{isRTL ? ij.ar : ij.en}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder={isRTL ? 'اسم الشيخ المُجيز (اختياري)' : 'Certifying Sheikh name (optional)'}
                  value={form.sheikhName}
                  onChange={(e) => updateField('sheikhName', e.target.value)}
                  className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder={isRTL ? 'نبذة عن السند المتصل (اختياري)' : 'Sanad summary (optional)'}
                  value={form.sanad}
                  onChange={(e) => updateField('sanad', e.target.value)}
                  className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
                />
              </div>

              <label className="block rounded-xl border border-dashed border-[var(--wn-gold)]/50 bg-[var(--wn-surface)] p-3 text-xs cursor-pointer">
                <span className="font-bold text-[var(--wn-heading)] flex items-center gap-1.5 mb-1.5">
                  <Upload size={14} className="text-[var(--wn-gold)]" aria-hidden="true" />
                  <span>{isRTL ? 'رفع صور/ملفات الإجازات (اختياري — حتى 6 ملفات)' : 'Upload Ijazah certificates (optional, up to 6)'}</span>
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,application/pdf"
                  onChange={(e) => setFiles((p) => ({ ...p, ijazatFiles: Array.from(e.target.files || []).slice(0, 6) }))}
                  className="block w-full text-xs text-[var(--wn-text-secondary)]"
                />
                {files.ijazatFiles.length > 0 ? (
                  <small className="block mt-1 font-bold text-[var(--wn-emerald-dark)]">
                    {isRTL ? `تم اختيار ${files.ijazatFiles.length} ملف` : `${files.ijazatFiles.length} file(s) selected`}
                  </small>
                ) : null}
              </label>
            </div>
          ) : null}
        </div>

        {/* Specializations */}
        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-[var(--wn-heading)]">
            {isRTL ? 'التخصصات والأقسام' : 'Teaching Specializations'}
          </span>
          <div className="flex flex-wrap gap-2">
            {SPECIALIZATION_OPTIONS.map((spec) => {
              const active = form.specializations.includes(spec.id);
              return (
                <button
                  key={spec.id}
                  type="button"
                  onClick={() => toggleArrayValue('specializations', spec.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                  }`}
                >
                  {active ? '✓ ' : ''}{spec.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Languages */}
        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-[var(--wn-heading)]">
            {isRTL ? 'لغات التدريس' : 'Teaching Languages'}
          </span>
          <div className="flex flex-wrap gap-2">
            {LANGUAGE_OPTIONS.map((lang) => {
              const active = form.languages.includes(lang.id);
              return (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => toggleArrayValue('languages', lang.id)}
                  className={`min-h-[36px] px-3 py-1 rounded-full text-xs font-bold border transition ${
                    active
                      ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] border-[var(--wn-border-mint)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                  }`}
                >
                  {active ? '✓ ' : ''}{lang.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Bio + templates */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`${uid}-bio`} className="text-xs font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
              <BookOpen size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{isRTL ? 'النبذة التعريفية (تظهر للطلاب)' : 'Public Bio (visible to students)'}</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {BIO_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => updateField('bio', isRTL ? tpl.ar : tpl.en)}
                  className="px-2.5 py-1 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/60 text-[11px] font-bold text-[var(--wn-emerald-dark)] hover:bg-[var(--wn-emerald-soft)] inline-flex items-center gap-1"
                >
                  <Sparkles size={11} aria-hidden="true" />
                  <span>{isRTL ? tpl.arLabel : tpl.enLabel}</span>
                </button>
              ))}
            </div>
          </div>
          <textarea
            id={`${uid}-bio`}
            rows={3}
            maxLength={500}
            placeholder={isRTL ? 'اكتب نبذة جذابة ومختصرة عن أسلوب المعلم أو اختر أحد القوالب الجاهزة أعلاه...' : 'Write a concise bio or pick a ready template above...'}
            value={form.bio}
            onChange={(e) => updateField('bio', e.target.value)}
            className="w-full border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2.5 text-sm"
          />
        </div>
      </section>

      {/* SECTION 4: Media, Motion Graphic & Visibility */}
      <section className="wn-dashboard-surface space-y-4">
        <div className="flex items-center gap-2 border-b border-[var(--wn-border)] pb-3">
          <span className="w-7 h-7 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center">
            4
          </span>
          <div>
            <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'الوسائط والملفات (متوافق مع الموشن جرافيك والصوت)' : 'Media & Files (Video / Motion-Graphic / Audio)'}
            </h4>
            <p className="text-[11px] text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'إذا رفعت التلاوة أو فيديو الموشن جرافيك الآن، ستتمكن من اعتماد وتفعيل الحساب فوراً بضغطة واحدة بعد الحفظ.'
                : 'If you upload the recitation or motion-graphic clip now, you can approve and activate the account in one click right after saving.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* Profile photo (hidden for female, defaults to Academy logo) */}
          {!isFemale ? (
            <label className="rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5 text-xs space-y-2 cursor-pointer">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/logo.png"
                  alt=""
                  className="w-10 h-10 rounded-full object-contain border border-[var(--wn-border)] bg-white p-1 shrink-0"
                />
                <div>
                  <strong className="block text-[var(--wn-heading)]">
                    {isRTL ? 'الصورة الشخصية (اختياري)' : 'Profile Photo (optional)'}
                  </strong>
                  <span className="text-[11px] text-[var(--wn-text-secondary)]">
                    {isRTL ? 'بدون رفع يُثبّت شعار الأكاديمية تلقائياً' : 'Defaults to official Academy logo'}
                  </span>
                </div>
              </div>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setFiles((p) => ({ ...p, profilePhoto: e.target.files?.[0] || null }))}
                className="block w-full text-xs text-[var(--wn-text-secondary)]"
              />
              {files.profilePhoto ? (
                <small className="block font-bold text-[var(--wn-emerald-dark)]">{files.profilePhoto.name}</small>
              ) : null}
            </label>
          ) : (
            <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/40 p-3.5 flex items-center gap-3 text-xs">
              <img
                src="/assets/logo.png"
                alt=""
                className="w-11 h-11 rounded-full object-contain border border-[var(--wn-border-mint)] bg-white p-1 shrink-0"
              />
              <div>
                <strong className="block text-[var(--wn-emerald-dark)]">
                  {isRTL ? 'شعار الأكاديمية الرسمي (تلقائي لقسم السيدات)' : 'Official Academy Logo (auto for Ladies)'}
                </strong>
                <span className="text-[11px] text-[var(--wn-text-secondary)]">
                  {isRTL ? 'يظهر شعار الأكاديمية تلقائياً بدلاً من الصورة الشخصية.' : 'Academy logo is automatically displayed instead of a personal photo.'}
                </span>
              </div>
            </div>
          )}

          {/* Recitation Video OR Audio */}
          <label className="rounded-xl border border-dashed border-[var(--wn-emerald)]/50 bg-[var(--wn-surface-soft)] p-3.5 text-xs space-y-2 cursor-pointer">
            <div className="flex items-start gap-2">
              <FileAudio size={18} className="text-[var(--wn-emerald)] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <strong className="block text-[var(--wn-heading)]">
                  {isRTL ? 'فيديو الموشن جرافيك / التلاوة (فيديو أو صوت)' : 'Motion-Graphic / Recitation (Video or Audio)'}
                </strong>
                <span className="text-[11px] text-[var(--wn-text-secondary)]">
                  {isRTL ? 'MP4, WebM, MOV أو MP3, M4A, WAV, OGG (اختياري الآن أو من ملف 360)' : 'MP4, WebM, MOV or MP3, M4A, WAV, OGG (optional now)'}
                </span>
              </div>
            </div>
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/x-m4a,audio/aac"
              onChange={(e) => setFiles((p) => ({ ...p, recitationVideo: e.target.files?.[0] || null }))}
              className="block w-full text-xs text-[var(--wn-text-secondary)]"
            />
            {files.recitationVideo ? (
              <small className="block font-bold text-[var(--wn-emerald-dark)]">{files.recitationVideo.name}</small>
            ) : null}
          </label>
        </div>

        {/* Optional ID documents collapsible */}
        <details className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs">
          <summary className="cursor-pointer font-bold text-[var(--wn-heading)] select-none">
            {isRTL ? 'إرفاق بطاقة الهوية (اختياري — سرّي للإدارة فقط)' : 'Attach ID Card (optional — Admin private)'}
          </summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--wn-text-secondary)]">{isRTL ? 'وجه البطاقة' : 'ID Front'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                onChange={(e) => setFiles((p) => ({ ...p, idCardFront: e.target.files?.[0] || null }))}
                className="block w-full text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-[var(--wn-text-secondary)]">{isRTL ? 'ظهر البطاقة' : 'ID Back'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                onChange={(e) => setFiles((p) => ({ ...p, idCardBack: e.target.files?.[0] || null }))}
                className="block w-full text-xs"
              />
            </label>
          </div>
        </details>

        {/* Visibility toggles */}
        <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 font-bold text-[var(--wn-heading)] cursor-pointer">
            <input
              type="checkbox"
              checked={form.isPublic}
              onChange={(e) => updateField('isPublic', e.target.checked)}
              className="w-4 h-4 accent-[var(--wn-emerald)]"
            />
            <span>{isRTL ? 'يظهر في صفحة المعلمين للطلاب فور الاعتماد' : 'Visible publicly once approved'}</span>
          </label>
          <label className="inline-flex items-center gap-2 font-bold text-[var(--wn-text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={form.isFeatured}
              onChange={(e) => updateField('isFeatured', e.target.checked)}
              className="w-4 h-4 accent-[var(--wn-gold)]"
            />
            <span>{isRTL ? 'تمييز المعلم في الصفحة الرئيسية' : 'Feature on homepage'}</span>
          </label>
        </div>

        {/* Submit CTA */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] py-3 px-5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition"
          >
            {submitting ? (
              <>
                <Loader2 size={17} className="animate-spin" aria-hidden="true" />
                <span>{uploadStage || (isRTL ? 'جاري الحفظ...' : 'Saving...')}</span>
              </>
            ) : (
              <>
                <Send size={16} aria-hidden="true" />
                <span>
                  {form.sendCredentials
                    ? (isRTL ? 'إنشاء حساب المعلم وإرسال اسم المستخدم وكلمة المرور تلقائياً' : 'Create Teacher & Auto-Send Login Credentials')
                    : (isRTL ? 'إنشاء حساب المعلم وتجهيز بطاقة البيانات' : 'Create Teacher & Prepare Credentials Card')}
                </span>
              </>
            )}
          </button>
        </div>
      </section>
    </form>
  );
}
