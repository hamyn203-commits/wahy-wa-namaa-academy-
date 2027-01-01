import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Award, BookOpen, CheckCircle2, Eye, EyeOff, FileAudio, Film, KeyRound,
  Loader2, Pin, Plus, RefreshCw, Send, ShieldCheck, Sparkles, Trash2, Upload, UserPlus,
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
import {
  extractImagesFromClipboardEvent,
} from '../../lib/clipboardImage';
import PasteableImageZone from './PasteableImageZone';
import {
  ADMIN_MEDIA_TYPES,
  COLLECTION_PRESETS,
  POPULAR_RIWAYAT,
  POPULAR_SURAHS,
  VIDEO_DESCRIPTION_TEMPLATES,
  detectMediaDuration,
  formatDurationBadge,
  suggestCleanTitleFromFilename,
} from './adminMediaPresets';

function createEmptyMediaDraft(index = 0) {
  return {
    localId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${index}`,
    file: null,
    previewUrl: '',
    mediaKind: 'video',
    durationSeconds: 0,
    type: 'video_recitation',
    title: '',
    description: '',
    surah: '',
    riwayah: '',
    collectionName: '',
    isPinned: index === 0,
    isPrimaryRecitation: index === 0,
    isMotionGraphicOrScreen: true,
  };
}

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
    ijazatFiles: [],
    idCardFront: null,
    idCardBack: null,
  });
  const [mediaDrafts, setMediaDrafts] = useState(() => [createEmptyMediaDraft(0)]);
  const mediaDraftsRef = useRef(mediaDrafts);
  const [idSectionOpen, setIdSectionOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState('');

  useEffect(() => {
    mediaDraftsRef.current = mediaDrafts;
  }, [mediaDrafts]);

  useEffect(() => () => {
    for (const d of mediaDraftsRef.current) {
      if (d?.previewUrl) URL.revokeObjectURL(d.previewUrl);
    }
  }, []);

  const isFemale = form.gender === 'female';
  const governorates = useMemo(() => getGovernoratesForCountry(form.country), [form.country]);

  const updateMediaDraft = (localId, patch) => {
    setMediaDrafts((prev) => prev.map((item) => (
      item.localId === localId ? { ...item, ...patch } : item
    )));
  };

  const handleSelectMediaFile = async (localId, file) => {
    if (!file) return;
    const isAudio = String(file.type || '').toLowerCase().startsWith('audio/');
    const previewUrl = URL.createObjectURL(file);
    setMediaDrafts((prev) => prev.map((item) => {
      if (item.localId !== localId) return item;
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      const cleanName = suggestCleanTitleFromFilename(file.name);
      return {
        ...item,
        file,
        previewUrl,
        mediaKind: isAudio ? 'audio' : 'video',
        type: isAudio ? 'audio_recitation' : (item.type === 'audio_recitation' ? 'video_recitation' : item.type),
        title: item.title || cleanName,
      };
    }));
    const dur = await detectMediaDuration(file);
    if (dur > 0) {
      updateMediaDraft(localId, { durationSeconds: dur });
    }
  };

  const handleAddMediaDraft = () => {
    if (mediaDrafts.length >= 6) return;
    setMediaDrafts((prev) => [...prev, createEmptyMediaDraft(prev.length)]);
  };

  const handleBatchPickMediaFiles = async (fileList) => {
    const incoming = Array.from(fileList || []).filter(Boolean);
    if (incoming.length === 0) return;

    const existingFilled = mediaDrafts.filter((d) => Boolean(d.file));
    const remainingSlots = Math.max(0, 6 - existingFilled.length);
    const accepted = incoming.slice(0, remainingSlots);
    if (accepted.length === 0) {
      toast.info(isRTL ? 'الحد الأقصى 6 ملفات في المرة الواحدة' : 'Maximum 6 files allowed');
      return;
    }

    const newDrafts = accepted.map((file, i) => {
      const idx = existingFilled.length + i;
      const isAudio = String(file.type || '').toLowerCase().startsWith('audio/');
      return {
        ...createEmptyMediaDraft(idx),
        file,
        previewUrl: URL.createObjectURL(file),
        mediaKind: isAudio ? 'audio' : 'video',
        type: isAudio ? 'audio_recitation' : 'video_recitation',
        title: suggestCleanTitleFromFilename(file.name),
        isPinned: idx === 0 && existingFilled.length === 0,
        isPrimaryRecitation: idx === 0 && existingFilled.length === 0,
      };
    });

    setMediaDrafts((prev) => {
      const kept = prev.filter((d) => Boolean(d.file));
      return [...kept, ...newDrafts].slice(0, 6);
    });

    toast.success(
      isRTL
        ? `تمت إضافة ${newDrafts.length} ${newDrafts.length > 1 ? 'ملفات معاً' : 'ملف'} — ستُرفع جميعاً بالتوازي عند الحفظ`
        : `Added ${newDrafts.length} file(s) — all will upload in parallel`
    );

    await Promise.all(
      newDrafts.map(async (draft) => {
        const dur = await detectMediaDuration(draft.file);
        if (dur > 0) updateMediaDraft(draft.localId, { durationSeconds: dur });
      })
    );
  };

  const handleRemoveMediaDraft = (localId) => {
    setMediaDrafts((prev) => {
      const target = prev.find((i) => i.localId === localId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      const remaining = prev.filter((i) => i.localId !== localId);
      return remaining.length > 0 ? remaining : [createEmptyMediaDraft(0)];
    });
  };

  const setPrimaryDraft = (localId) => {
    setMediaDrafts((prev) => prev.map((item) => ({
      ...item,
      isPrimaryRecitation: item.localId === localId,
    })));
  };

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
    for (const d of mediaDrafts) {
      if (d?.previewUrl) URL.revokeObjectURL(d.previewUrl);
    }
    setForm(createInitialForm());
    setFiles({
      profilePhoto: null,
      ijazatFiles: [],
      idCardFront: null,
      idCardBack: null,
    });
    setMediaDrafts([createEmptyMediaDraft(0)]);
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
      const filledDrafts = mediaDrafts.filter((d) => Boolean(d.file));
      const ijazatToUpload = form.hasIjazah ? files.ijazatFiles.slice(0, 6) : [];

      const totalUploads =
        (!isFemale && files.profilePhoto ? 1 : 0)
        + filledDrafts.length
        + ijazatToUpload.length
        + (files.idCardFront ? 1 : 0)
        + (files.idCardBack ? 1 : 0);

      let portfolioItems = [];
      if (totalUploads > 0) {
        const pctByKey = {};
        const updateOverallUploadStage = () => {
          const vals = Object.values(pctByKey);
          const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / totalUploads) : 0;
          setUploadStage(
            isRTL
              ? `جاري رفع ${totalUploads} ${totalUploads > 1 ? 'ملفات بالتوازي' : 'ملف'} (${Math.min(99, avg)}%)...`
              : `Uploading ${totalUploads} file(s) in parallel (${Math.min(99, avg)}%)...`
          );
        };
        updateOverallUploadStage();

        const uploadTracked = (key, file, purpose) => uploadFileDirect(file, purpose, {
          onUploadProgress: (evt) => {
            const pct = Number(evt?.percentage);
            if (Number.isFinite(pct)) {
              pctByKey[key] = pct;
              updateOverallUploadStage();
            }
          },
        }).then((res) => {
          pctByKey[key] = 100;
          updateOverallUploadStage();
          return res;
        });

        const [
          profilePhotoRes,
          portfolioMediaRefs,
          ijazatRes,
          idFrontRes,
          idBackRes,
        ] = await Promise.all([
          !isFemale && files.profilePhoto
            ? uploadTracked('profilePhoto', files.profilePhoto, 'teacher-public')
            : Promise.resolve(null),
          Promise.all(
            filledDrafts.map((draft, idx) => uploadTracked(`media-${idx}`, draft.file, 'teacher-public'))
          ),
          Promise.all(
            ijazatToUpload.map((f, idx) => uploadTracked(`ijazah-${idx}`, f, 'teacher-private'))
          ),
          files.idCardFront
            ? uploadTracked('idFront', files.idCardFront, 'teacher-private')
            : Promise.resolve(null),
          files.idCardBack
            ? uploadTracked('idBack', files.idCardBack, 'teacher-private')
            : Promise.resolve(null),
        ]);

        if (profilePhotoRes) uploadedFiles.profilePhoto = profilePhotoRes;
        if (ijazatRes.length > 0) uploadedFiles.ijazat = ijazatRes;
        if (idFrontRes) uploadedFiles.idCardFront = idFrontRes;
        if (idBackRes) uploadedFiles.idCardBack = idBackRes;

        portfolioItems = filledDrafts.map((draft, idx) => ({
          title: draft.title.trim(),
          description: draft.description.trim(),
          type: draft.type,
          surah: draft.surah.trim(),
          riwayah: draft.riwayah.trim(),
          collectionName: draft.collectionName.trim(),
          durationSeconds: Number(draft.durationSeconds || 0),
          isPinned: Boolean(draft.isPinned),
          isPrimaryRecitation: Boolean(draft.isPrimaryRecitation),
          isMotionGraphicOrScreen: isFemale ? true : Boolean(draft.isMotionGraphicOrScreen),
          mediaRef: portfolioMediaRefs[idx],
        }));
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
        portfolioItems: portfolioItems.length ? portfolioItems : undefined,
      };

      const created = await api.post('/api/admin/teachers', payload, { auth: true });
      const publishedVideosCount = Array.isArray(created?.portfolioItemsCreated) ? created.portfolioItemsCreated.length : 0;
      toast.success(
        created?.delivery?.anyAutoSent
          ? (isRTL
              ? `تم إنشاء حساب المعلم${publishedVideosCount ? ` ونشر ${publishedVideosCount} فيديو/تلاوة في معرضه` : ''} وإرسال بيانات الدخول تلقائياً!`
              : `Teacher created${publishedVideosCount ? ` with ${publishedVideosCount} portfolio clip(s)` : ''} & credentials sent!`)
          : (isRTL
              ? `تم إنشاء حساب المعلم${publishedVideosCount ? ` ونشر ${publishedVideosCount} فيديو/تلاوة في معرضه` : ''} وتجهيز بطاقة الدخول!`
              : `Teacher created${publishedVideosCount ? ` with ${publishedVideosCount} portfolio clip(s)` : ''} & credentials ready!`)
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

  const handleFormPaste = async (e) => {
    if (submitting) return;
    const allowWebp = !isFemale && !idSectionOpen && !form.hasIjazah && !files.profilePhoto;
    const pasted = await extractImagesFromClipboardEvent(e, {
      allowWebp,
      prefix: idSectionOpen ? 'teacher-id' : (form.hasIjazah || isFemale ? 'teacher-ijazah' : 'teacher-photo'),
    });
    if (pasted.length === 0) return;

    e.preventDefault();
    if (idSectionOpen && !files.idCardFront) {
      setFiles((p) => ({ ...p, idCardFront: pasted[0] }));
      toast.success(isRTL ? 'تم لصق صورة وجه البطاقة بنجاح' : 'ID Front pasted');
      return;
    }
    if (idSectionOpen && !files.idCardBack) {
      setFiles((p) => ({ ...p, idCardBack: pasted[0] }));
      toast.success(isRTL ? 'تم لصق صورة ظهر البطاقة بنجاح' : 'ID Back pasted');
      return;
    }
    if (form.hasIjazah && files.ijazatFiles.length < 6) {
      setFiles((p) => ({ ...p, ijazatFiles: [...p.ijazatFiles, ...pasted].slice(0, 6) }));
      toast.success(isRTL ? 'تم لصق صورة الإجازة بنجاح' : 'Ijazah image pasted');
      return;
    }
    if (!isFemale && !files.profilePhoto) {
      setFiles((p) => ({ ...p, profilePhoto: pasted[0] }));
      toast.success(isRTL ? 'تم لصق الصورة الشخصية بنجاح' : 'Profile photo pasted');
      return;
    }
    setForm((p) => ({ ...p, hasIjazah: true }));
    setFiles((p) => ({ ...p, ijazatFiles: [...p.ijazatFiles, ...pasted].slice(0, 6) }));
    toast.success(isRTL ? 'تم فتح قسم الإجازات ولصق الصورة بنجاح' : 'Opened Ijazah section & pasted image');
  };

  return (
    <form onSubmit={handleSubmit} onPaste={(e) => void handleFormPaste(e)} className="space-y-5">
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

              <PasteableImageZone
                label={isRTL ? 'صور/ملفات الإجازات (اختياري — حتى 6 ملفات)' : 'Ijazah Certificates (optional, up to 6)'}
                hint={isRTL ? 'الصق الصورة مباشرة (Ctrl+V) من واتساب بدون تحميل، أو اختر ملفاً' : 'Paste directly (Ctrl+V) without saving, or browse files'}
                files={files.ijazatFiles}
                multiple
                maxFiles={6}
                accept="image/jpeg,image/png,application/pdf"
                allowPdf
                allowWebp={false}
                prefix="teacher-ijazah"
                accentTone="gold"
                disabled={submitting}
                onChange={(nextList) => setFiles((p) => ({ ...p, ijazatFiles: Array.isArray(nextList) ? nextList : [] }))}
              />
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

        {/* Profile photo (hidden for female, defaults to Academy logo) */}
        <div className="grid grid-cols-1 gap-3.5">
          {!isFemale ? (
            <PasteableImageZone
              label={isRTL ? 'الصورة الشخصية للمعلّم (اختياري — لصق مباشر Ctrl+V)' : 'Profile Photo (optional — Ctrl+V paste)'}
              hint={isRTL ? 'بدون رفع أو لصق يُثبّت شعار الأكاديمية تلقائياً' : 'Defaults to official Academy logo if left empty'}
              files={files.profilePhoto ? [files.profilePhoto] : []}
              multiple={false}
              accept="image/jpeg,image/png,image/webp"
              allowPdf={false}
              allowWebp
              prefix="teacher-avatar"
              accentTone="emerald"
              disabled={submitting}
              onChange={(file) => setFiles((p) => ({ ...p, profilePhoto: file || null }))}
            />
          ) : (
            <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/40 p-3.5 flex items-center gap-3 text-xs">
              <img
                src="/assets/logo.png"
                alt=""
                className="w-11 h-11 rounded-full object-contain border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-1 shrink-0"
              />
              <div>
                <strong className="block text-[var(--wn-emerald-dark)]">
                  {isRTL ? 'شعار الأكاديمية الرسمي (تلقائي لقسم السيدات)' : 'Official Academy Logo (auto for Ladies)'}
                </strong>
                <span className="text-[11px] text-[var(--wn-text-secondary)]">
                  {isRTL
                    ? 'يظهر شعار الأكاديمية تلقائياً بدلاً من الصورة الشخصية، وتُوسم الفيديوهات تلقائياً كموشن جرافيك / مصحف بدون ظهور.'
                    : 'Academy logo is automatically displayed instead of a personal photo, and videos are marked motion-graphic / Mushaf.'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Multi-Video & Audio Publisher Studio */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h5 className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
                <Film size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <span>
                  {isRTL
                    ? 'فيديوهات ومقاطع المعلم بعناوين وأوصاف حرة (تُنشر تلقائياً في معرض المعلم)'
                    : 'Teacher Videos & Clips with Custom Titles & Descriptions (auto-published)'}
                </span>
              </h5>
              <p className="text-[11px] text-[var(--wn-text-secondary)] mt-0.5">
                {isRTL
                  ? 'ارفع أي فيديو (تعريفي، موشن جرافيك، تأسيس، تلاوة أو غير ذلك — حتى 6 ملفات) واكتب أنت العنوان والوصف الذي تريده بحرية كاملة.'
                  : 'Upload any video or audio clip (up to 6) and write your own custom title and description freely.'}
              </p>
            </div>
            {mediaDrafts.length < 6 ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition">
                  <Upload size={14} aria-hidden="true" />
                  <span>{isRTL ? 'اختيار عدة فيديوهات معاً' : 'Pick Multiple Videos'}</span>
                  <input
                    type="file"
                    multiple
                    disabled={submitting}
                    accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/x-m4a,audio/aac"
                    onChange={(e) => {
                      const picked = Array.from(e.target.files || []);
                      e.target.value = '';
                      if (picked.length > 0) void handleBatchPickMediaFiles(picked);
                    }}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleAddMediaDraft}
                  disabled={submitting}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-xs font-extrabold text-[var(--wn-badge-emerald-text)] inline-flex items-center gap-1.5 hover:bg-[var(--wn-surface-mint)] transition"
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>{isRTL ? 'إضافة خانة أخرى' : 'Add Slot'}</span>
                </button>
              </div>
            ) : null}
          </div>

          <datalist id={`${uid}-surahs`}>
            {POPULAR_SURAHS.map((s) => <option key={s} value={s} />)}
          </datalist>
          <datalist id={`${uid}-riwayat`}>
            {POPULAR_RIWAYAT.map((r) => <option key={r} value={r} />)}
          </datalist>
          <datalist id={`${uid}-collections`}>
            {COLLECTION_PRESETS.map((c) => <option key={c} value={c} />)}
          </datalist>

          {mediaDrafts.map((draft, idx) => (
            <div
              key={draft.localId}
              className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wn-border)] pb-2.5">
                <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--wn-heading)]">
                  <FileAudio size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                  <span>
                    {draft.title.trim()
                      ? draft.title.trim()
                      : (isRTL ? `فيديو / مقطع #${idx + 1}` : `Video / Clip #${idx + 1}`)}
                  </span>
                  {draft.durationSeconds > 0 ? (
                    <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--wn-badge-emerald-text)]">
                      {formatDurationBadge(draft.durationSeconds)}
                    </span>
                  ) : null}
                  {draft.isPrimaryRecitation ? (
                    <span className="rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--wn-badge-gold-text)]">
                      {isRTL ? 'الفيديو الرئيسي للملف' : 'Primary Clip'}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {mediaDrafts.length > 1 && !draft.isPrimaryRecitation ? (
                    <button
                      type="button"
                      onClick={() => setPrimaryDraft(draft.localId)}
                      className="text-[11px] font-bold text-[var(--wn-emerald)] hover:underline"
                    >
                      {isRTL ? 'تعيين كفيديو رئيسي' : 'Set as Primary'}
                    </button>
                  ) : null}
                  {(mediaDrafts.length > 1 || draft.file) ? (
                    <button
                      type="button"
                      onClick={() => handleRemoveMediaDraft(draft.localId)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--wn-text-danger)] hover:underline"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      <span>{isRTL ? 'إزالة' : 'Remove'}</span>
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {/* File picker + inline preview */}
                <div className="space-y-2">
                  <label className="block rounded-xl border border-dashed border-[var(--wn-emerald)]/50 bg-[var(--wn-surface)] p-3 text-xs cursor-pointer hover:border-[var(--wn-emerald)] transition">
                    <div className="flex items-center gap-2 mb-1.5">
                      <Upload size={15} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                      <strong className="text-[var(--wn-heading)]">
                        {draft.file
                          ? draft.file.name
                          : (isRTL ? 'اختر ملف فيديو (MP4/WebM/MOV) أو صوت (MP3/M4A/WAV/OGG)' : 'Choose video or audio file')}
                      </strong>
                    </div>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/x-m4a,audio/aac"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleSelectMediaFile(draft.localId, f);
                      }}
                      className="block w-full text-[11px] text-[var(--wn-text-secondary)]"
                    />
                  </label>

                  {draft.previewUrl ? (
                    draft.mediaKind === 'audio' ? (
                      <audio controls preload="metadata" src={draft.previewUrl} className="w-full h-10" />
                    ) : (
                      <video
                        controls
                        preload="metadata"
                        src={draft.previewUrl}
                        className="w-full max-h-48 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-sunken)] object-contain"
                      />
                    )
                  ) : null}
                </div>

                {/* Custom Title First, Custom Label/Badge & Optional Metadata */}
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-extrabold text-[var(--wn-heading)] mb-1">
                      {isRTL ? 'عنوان الفيديو (اكتبه بنفسك كما يظهر للطالب)' : 'Custom Video Title (displayed to students)'}
                    </label>
                    <input
                      type="text"
                      maxLength={140}
                      placeholder={isRTL ? 'اكتب أي عنوان تريده (مثال: كلمة ترحيبية، أسلوب تأسيس الأطفال، موشن جرافيك...)' : 'Write any custom title you want for this video...'}
                      value={draft.title}
                      onChange={(e) => updateMediaDraft(draft.localId, { title: e.target.value })}
                      className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-text-primary)]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                        {isRTL ? 'تصنيف / شارة مخصصة (اختياري)' : 'Custom Badge / Category (optional)'}
                      </label>
                      <input
                        type="text"
                        list={`${uid}-collections`}
                        maxLength={80}
                        placeholder={isRTL ? 'مثال: فيديو تعريفي، موشن جرافيك، أو اتركه فارغاً' : 'e.g. Intro Video, Motion Graphic, or blank'}
                        value={draft.collectionName}
                        onChange={(e) => updateMediaDraft(draft.localId, { collectionName: e.target.value })}
                        className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                        {isRTL ? 'صيغة المقطع (تلقائي حسب الملف)' : 'Format (auto-detected)'}
                      </label>
                      <select
                        value={draft.type}
                        onChange={(e) => updateMediaDraft(draft.localId, { type: e.target.value })}
                        className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                      >
                        {ADMIN_MEDIA_TYPES.slice(0, 3).map((opt) => (
                          <option key={opt.value} value={opt.value}>{isRTL ? opt.ar : opt.en}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-[var(--wn-text-secondary)] mb-1">
                        {isRTL ? 'السورة (اختياري للتلاوات فقط)' : 'Surah (optional, recitations only)'}
                      </label>
                      <input
                        type="text"
                        list={`${uid}-surahs`}
                        maxLength={80}
                        placeholder={isRTL ? 'اتركه فارغاً إن لم يكن تلاوة' : 'Leave empty if not a recitation'}
                        value={draft.surah}
                        onChange={(e) => updateMediaDraft(draft.localId, { surah: e.target.value })}
                        className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-[var(--wn-text-secondary)] mb-1">
                        {isRTL ? 'الرواية (اختياري)' : 'Riwayah (optional)'}
                      </label>
                      <input
                        type="text"
                        list={`${uid}-riwayat`}
                        maxLength={80}
                        placeholder={isRTL ? 'مثال: حفص عن عاصم (اختياري)' : 'e.g. Hafs an Asim (optional)'}
                        value={draft.riwayah}
                        onChange={(e) => updateMediaDraft(draft.localId, { riwayah: e.target.value })}
                        className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Description + 1-click templates */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-[11px] font-bold text-[var(--wn-heading)]">
                    {isRTL ? 'وصف الفيديو (يظهر تحت الفيديو للطلاب وأولياء الأمور)' : 'Video Description (shown below the video)'}
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {VIDEO_DESCRIPTION_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => updateMediaDraft(draft.localId, {
                          title: draft.title || (isRTL ? tpl.titleAr : tpl.titleEn),
                          description: isRTL ? tpl.descAr : tpl.descEn,
                          collectionName: draft.collectionName || tpl.collectionAr,
                        })}
                        className="px-2 py-0.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] text-[11px] font-bold text-[var(--wn-badge-emerald-text)] hover:bg-[var(--wn-emerald-soft)] inline-flex items-center gap-1"
                      >
                        <Sparkles size={10} aria-hidden="true" />
                        <span>{isRTL ? tpl.arLabel : tpl.enLabel}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={2}
                  maxLength={4000}
                  placeholder={isRTL ? 'اكتب وصفاً واضحاً يشرح ما يقدّمه الفيديو وأسلوب المعلّم، أو اختر قالباً جاهزاً أعلاه...' : 'Write a clear description for this video or pick a quick template above...'}
                  value={draft.description}
                  onChange={(e) => updateMediaDraft(draft.localId, { description: e.target.value })}
                  className="w-full rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-xs text-[var(--wn-text-primary)]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[11px]">
                <label className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.isPinned)}
                    onChange={(e) => updateMediaDraft(draft.localId, { isPinned: e.target.checked })}
                    className="w-4 h-4 accent-[var(--wn-gold)]"
                  />
                  <Pin size={12} className="text-[var(--wn-gold)]" aria-hidden="true" />
                  <span>{isRTL ? 'تثبيت أعلى صفحة المعلم' : 'Pin to top of profile'}</span>
                </label>

                <label className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFemale ? true : Boolean(draft.isMotionGraphicOrScreen)}
                    disabled={isFemale}
                    onChange={(e) => updateMediaDraft(draft.localId, { isMotionGraphicOrScreen: e.target.checked })}
                    className="w-4 h-4 accent-[var(--wn-emerald)]"
                  />
                  <span>
                    {isFemale
                      ? (isRTL ? 'فيديو موشن جرافيك / مصحف (مُفعّل تلقائياً لقسم السيدات)' : 'Motion-graphic / Mushaf (auto for Ladies)')
                      : (isRTL ? 'فيديو موشن جرافيك / عرض مصحف' : 'Motion-graphic / Mushaf screen')}
                  </span>
                </label>
              </div>
            </div>
          ))}
        </div>

        {/* Optional ID documents collapsible */}
        <details
          open={idSectionOpen}
          onToggle={(e) => setIdSectionOpen(Boolean(e.currentTarget.open))}
          className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs"
        >
          <summary className="cursor-pointer font-bold text-[var(--wn-heading)] select-none">
            {isRTL ? 'إرفاق أو لصق بطاقة الهوية (اختياري — سرّي للإدارة فقط)' : 'Attach or Paste ID Card (optional — Admin private)'}
          </summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <PasteableImageZone
              compact
              label={isRTL ? 'وجه البطاقة' : 'ID Front'}
              files={files.idCardFront ? [files.idCardFront] : []}
              multiple={false}
              accept="image/jpeg,image/png,application/pdf"
              allowPdf
              allowWebp={false}
              prefix="teacher-id-front"
              disabled={submitting}
              onChange={(file) => setFiles((p) => ({ ...p, idCardFront: file || null }))}
            />
            <PasteableImageZone
              compact
              label={isRTL ? 'ظهر البطاقة' : 'ID Back'}
              files={files.idCardBack ? [files.idCardBack] : []}
              multiple={false}
              accept="image/jpeg,image/png,application/pdf"
              allowPdf
              allowWebp={false}
              prefix="teacher-id-back"
              disabled={submitting}
              onChange={(file) => setFiles((p) => ({ ...p, idCardBack: file || null }))}
            />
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
