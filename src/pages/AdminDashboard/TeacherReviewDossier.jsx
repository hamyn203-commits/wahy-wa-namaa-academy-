import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Check, CheckCircle2, Circle, ClipboardPaste, Copy, EyeOff, FileText, GraduationCap, Headphones,
  IdCard, KeyRound, Loader2, Lock, LogIn, Send, ShieldCheck, Unlock, UserRound, Video, X, XCircle, Clock3, History, Eye, Trash2, Save,
  Upload, Users, Wallet, Edit3, CheckCheck, PauseCircle,
} from 'lucide-react';
import Modal from '../../components/shared/Modal';
import Skeleton from '../../components/shared/Skeleton';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import { useAuth } from '../../hooks/useAuth.jsx';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';
import {
  extractImagesFromClipboardEvent,
  readImagesFromNavigatorClipboard,
} from '../../lib/clipboardImage';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import AdminTeacherPortfolioStudio from './AdminTeacherPortfolioStudio';
import { formatMsg, useFocusTrapDialog } from './adminFormat';
import TeacherAssetViewer from './TeacherAssetViewer';
import TeacherCredentialsHandoffModal from './TeacherCredentialsHandoffModal';
import './TeacherReviewDossier.css';

const SPECIALIZATION_KEYS = [
  { key: 'tajweed', tKey: 'tajweed' },
  { key: 'children', tKey: 'children' },
  { key: 'adults', tKey: 'adults' },
  { key: 'women', tKey: 'women' },
  { key: 'ijaza', tKey: 'ijaza' },
  { key: 'non-arabic', tKey: 'nonArabic' },
  { key: 'arabic-language', tKey: 'arabicLanguage' },
];

const LANGUAGE_KEYS = [
  'arabic',
  'english',
  'french',
  'german',
  'turkish',
  'urdu',
  'indonesian',
  'malay',
  'kurdish',
];

const MEDIA_KEYS = [
  { key: 'profilePhoto', icon: UserRound, accept: 'image/jpeg,image/png,image/webp' },
  { key: 'introductionVideo', icon: Video, accept: 'video/mp4,video/webm,video/quicktime' },
  { key: 'recitationVideo', icon: Video, accept: 'video/mp4,video/webm,video/quicktime' },
  { key: 'teachingMethodVideo', icon: Video, accept: 'video/mp4,video/webm,video/quicktime' },
];

const DOC_UPLOAD_KEYS = [
  { key: 'idCardFront', tKey: 'idCardFront' },
  { key: 'idCardBack', tKey: 'idCardBack' },
  { key: 'graduationCertificate', tKey: 'graduationCertificate' },
];

const REVIEW_GROUPS = [
  { id: 'personal', titleKey: 'personalTitle', hintKey: 'personalHint', keys: ['personal-info', 'academic-info', 'quran-profile'] },
  { id: 'media', titleKey: 'mediaTitle', hintKey: 'mediaHint', keys: ['profile-photo', 'introduction-video', 'recitation-video', 'teaching-method-video'] },
  { id: 'docs', titleKey: 'docsTitle', hintKey: 'docsHint', keys: ['id-card-front', 'id-card-back', 'graduation-certificate', 'tajweed-certificates', 'ijazat'] },
];

const REVIEW_GUIDES = {
  'personal-info': { guideKey: 'personalInfo', section: 'review-personal-info' },
  'academic-info': { guideKey: 'academicInfo', section: 'review-academic-info' },
  'quran-profile': { guideKey: 'quranProfile', section: 'review-academic-info' },
  'profile-photo': { guideKey: 'profilePhoto', category: 'media', kind: 'profilePhoto' },
  'introduction-video': { guideKey: 'introductionVideo', category: 'media', kind: 'introductionVideo' },
  'recitation-video': { guideKey: 'recitationVideo', category: 'media', kind: 'recitationVideo' },
  'teaching-method-video': { guideKey: 'teachingMethodVideo', category: 'media', kind: 'teachingMethodVideo' },
  'id-card-front': { guideKey: 'idCardFront', category: 'document', kind: 'idCardFront' },
  'id-card-back': { guideKey: 'idCardBack', category: 'document', kind: 'idCardBack' },
  'graduation-certificate': { guideKey: 'graduationCertificate', category: 'document', kind: 'graduationCertificate' },
  'tajweed-certificates': { guideKey: 'tajweedCertificates', category: 'document', kind: 'tajweedCertificates', index: 0 },
  ijazat: { guideKey: 'ijazat', category: 'document', kind: 'ijazat', index: 0 },
};

const REVIEW_ITEM_UPLOAD_CONFIG = {
  'profile-photo': {
    fieldKey: 'profilePhoto',
    purpose: 'teacher-public',
    accept: 'image/jpeg,image/png,image/webp',
    isImage: true,
    multiple: false,
  },
  'introduction-video': {
    fieldKey: 'introductionVideo',
    purpose: 'teacher-public',
    accept: 'video/mp4,video/webm,video/quicktime',
    isImage: false,
    multiple: false,
  },
  'recitation-video': {
    fieldKey: 'recitationVideo',
    purpose: 'teacher-public',
    accept: 'video/mp4,video/webm,video/quicktime',
    isImage: false,
    multiple: false,
  },
  'teaching-method-video': {
    fieldKey: 'teachingMethodVideo',
    purpose: 'teacher-public',
    accept: 'video/mp4,video/webm,video/quicktime',
    isImage: false,
    multiple: false,
  },
  'id-card-front': {
    fieldKey: 'idCardFront',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    isImage: true,
    multiple: false,
  },
  'id-card-back': {
    fieldKey: 'idCardBack',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    isImage: true,
    multiple: false,
  },
  'graduation-certificate': {
    fieldKey: 'graduationCertificate',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    isImage: true,
    multiple: false,
  },
  'tajweed-certificates': {
    fieldKey: 'tajweedCertificates',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    isImage: true,
    multiple: true,
  },
  ijazat: {
    fieldKey: 'ijazat',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    isImage: true,
    multiple: true,
  },
};

const DATA_EDITABLE_GATE_KEYS = new Set(['personal-info', 'academic-info', 'quran-profile']);

function Value({ label, value, dash = '—' }) {
  return (
    <div className="wn-admin-dossier__value">
      <span>{label}</span>
      <strong>{value === undefined || value === null || value === '' ? dash : String(value)}</strong>
    </div>
  );
}

export default function TeacherReviewDossier({
  dossier,
  loading,
  onClose,
  onChecklist,
  onReview,
  onOpenDocument,
  onOpenMedia,
  onOpenProfileChangeMedia,
  onProfileChangeReview,
  onPreviewPublic,
  onUpdateAdminSettings,
  onDeleteTeacher,
  onSafeSuspendTeacher,
  onRefreshDossier,
  onOpenStudent,
}) {
  const { locale, dir, isRTL, t } = useI18n();
  const { startTeacherSupportSession } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const t360 = t.adminPortal.dossiers.teacher360;
  const ef = t360.editForm;
  const dash = t.adminPortal.common.dash;
  const intlLocale = resolveIntlLocale(locale);
  const titleId = useId();
  const dialogRef = useRef(null);

  const teacher = dossier?.teacher;
  const gate = dossier?.gate;
  const profileChange = dossier?.profileChange;
  const approved = teacher?.status === 'approved' && teacher?.isVerified === true;

  const [activeTab, setActiveTab] = useState('all');
  const [showSettingsEditor, setShowSettingsEditor] = useState(false);
  const [inlineEditGateKey, setInlineEditGateKey] = useState('');
  const [uploadingAssets, setUploadingAssets] = useState({});
  const assetCommitQueueRef = useRef(Promise.resolve());
  const [purgingAssets, setPurgingAssets] = useState(false);
  const [bulkApproving, setBulkApproving] = useState(false);

  const [selectedAsset, setSelectedAsset] = useState(null);
  const [promptModal, setPromptModal] = useState(null);
  const [promptValue, setPromptValue] = useState('');
  const [confirmModal, setConfirmModal] = useState(null);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [dispatchingCreds, setDispatchingCreds] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState('');
  const [customPasswordDraft, setCustomPasswordDraft] = useState('');
  const [showCustomPassword, setShowCustomPassword] = useState(false);
  const [sendAfterAccountSave, setSendAfterAccountSave] = useState(true);
  const [togglingPasswordLock, setTogglingPasswordLock] = useState(false);
  const [startingSupportLogin, setStartingSupportLogin] = useState(false);
  const [copiedUsername, setCopiedUsername] = useState(false);
  const [credsHandoff, setCredsHandoff] = useState(null);
  const [editForm, setEditForm] = useState({
    fullName: '',
    username: '',
    email: '',
    phone: '',
    whatsapp: '',
    telegram: '',
    age: 30,
    gender: 'male',
    country: '',
    city: '',
    address: '',
    bio: '',
    newPassword: '',
    university: '',
    faculty: '',
    graduationYear: 2015,
    specialization: '',
    qualification: '',
    memorizedParts: 30,
    teachingExperience: 5,
    numberOfIjazat: 0,
    ijazaType: '',
    sheikhName: '',
    sanad: '',
    specializations: ['tajweed'],
    languages: ['arabic'],
    hourlyRate: 50,
    status: 'pending',
    isVerified: false,
    isFeatured: false,
    isPublic: true,
    isActive: true,
  });

  useFocusTrapDialog(
    Boolean((teacher || loading) && !selectedAsset && !promptModal && !confirmModal && !credsHandoff),
    onClose,
    dialogRef
  );

  useEffect(() => {
    setActiveTab('all');
    setShowSettingsEditor(false);
    setCredsHandoff(null);
    if (!teacher) return;
    setUsernameDraft(teacher.user?.username || '');
    setCustomPasswordDraft('');
    setShowCustomPassword(false);
    setCopiedUsername(false);
    setEditForm({
      fullName: teacher.personalInfo?.fullName || teacher.user?.name || '',
      username: teacher.user?.username || '',
      email: teacher.user?.email || '',
      phone: teacher.personalInfo?.phone || teacher.user?.phone || '',
      whatsapp: teacher.personalInfo?.whatsapp || teacher.user?.whatsappPhone || '',
      telegram: teacher.personalInfo?.telegram || '',
      age: teacher.personalInfo?.age ?? 30,
      gender: teacher.personalInfo?.gender || 'male',
      country: teacher.personalInfo?.country || '',
      city: teacher.personalInfo?.city || '',
      address: teacher.personalInfo?.address || '',
      bio: teacher.user?.bio || '',
      newPassword: '',
      university: teacher.academicInfo?.university || '',
      faculty: teacher.academicInfo?.faculty || '',
      graduationYear: teacher.academicInfo?.graduationYear ?? 2015,
      specialization: teacher.academicInfo?.specialization || '',
      qualification: teacher.academicInfo?.qualification || '',
      memorizedParts: teacher.quranInfo?.memorizedParts ?? 30,
      teachingExperience: teacher.quranInfo?.teachingExperience ?? 0,
      numberOfIjazat: teacher.quranInfo?.numberOfIjazat ?? 0,
      ijazaType: teacher.quranInfo?.ijazaType || '',
      sheikhName: teacher.quranInfo?.sheikhName || '',
      sanad: teacher.quranInfo?.sanad || '',
      specializations: Array.isArray(teacher.quranInfo?.specializations) && teacher.quranInfo.specializations.length
        ? teacher.quranInfo.specializations
        : ['tajweed'],
      languages: Array.isArray(teacher.languages) && teacher.languages.length
        ? teacher.languages
        : ['arabic'],
      hourlyRate: teacher.hourlyRate ?? 50,
      status: teacher.status || 'pending',
      isVerified: Boolean(teacher.isVerified),
      isFeatured: Boolean(teacher.isFeatured),
      isPublic: teacher.isPublic !== false,
      isActive: teacher.user?.isActive !== false,
    });
  }, [teacher]);

  const specializations = useMemo(
    () => (teacher?.quranInfo?.specializations || []).join('، '),
    [teacher?.quranInfo?.specializations]
  );

  const specializationOptions = useMemo(
    () => SPECIALIZATION_KEYS.map((item) => ({ key: item.key, label: t360.specializations[item.tKey] || item.key })),
    [t360.specializations]
  );

  const LANGUAGE_OPTIONS = useMemo(
    () => LANGUAGE_KEYS.map((key) => ({ key, label: t360.languages[key] || key })),
    [t360.languages]
  );

  const mediaItems = useMemo(
    () => MEDIA_KEYS.map((item) => ({ ...item, label: t360.mediaItems[item.key] || item.key })),
    [t360.mediaItems]
  );

  const reviewStates = useMemo(() => ({
    pending: t360.states.pending,
    approved: t360.states.approved,
    'changes-requested': t360.states.changesRequested,
    'not-applicable': t360.states.notApplicable,
  }), [t360.states]);

  const bulkApprovableKeys = useMemo(
    () => (gate?.items || [])
      .filter((item) => item.status !== 'approved')
      .map((item) => item.key),
    [gate?.items]
  );

  const profileDiffRows = useMemo(() => {
    if (!profileChange) return [];
    const cur = profileChange.current || {
      personalInfo: teacher?.personalInfo,
      academicInfo: teacher?.academicInfo,
      quranInfo: teacher?.quranInfo,
      user: { bio: teacher?.user?.bio },
    };
    const prop = profileChange.proposed || {};
    const pairs = [
      { key: 'name', label: t360.profileChange.proposedName, before: cur.personalInfo?.fullName, after: prop.personalInfo?.fullName },
      { key: 'country', label: isRTL ? 'الدولة' : 'Country', before: cur.personalInfo?.country, after: prop.personalInfo?.country },
      { key: 'city', label: t360.profileChange.proposedCity, before: cur.personalInfo?.city, after: prop.personalInfo?.city },
      { key: 'university', label: t360.profileChange.proposedUniversity, before: cur.academicInfo?.university, after: prop.academicInfo?.university },
      { key: 'faculty', label: t360.profileChange.proposedFaculty, before: cur.academicInfo?.faculty, after: prop.academicInfo?.faculty },
      { key: 'qualification', label: t360.profileChange.proposedQualification, before: cur.academicInfo?.qualification, after: prop.academicInfo?.qualification },
      { key: 'experience', label: t360.profileChange.proposedExperience, before: cur.quranInfo?.teachingExperience, after: prop.quranInfo?.teachingExperience },
      { key: 'ijazat', label: t360.profileChange.proposedIjazat, before: cur.quranInfo?.numberOfIjazat, after: prop.quranInfo?.numberOfIjazat },
      { key: 'ijazaType', label: isRTL ? 'الإجازات والقراءات' : 'Ijazat & Qiraat', before: cur.quranInfo?.ijazaType, after: prop.quranInfo?.ijazaType },
      { key: 'bio', label: t360.profileChange.proposedBio, before: cur.user?.bio, after: prop.user?.bio },
    ];
    return pairs.map((row) => ({
      ...row,
      changed: row.after !== undefined && row.after !== null && String(row.before ?? '') !== String(row.after ?? ''),
    }));
  }, [profileChange, teacher, t360.profileChange, isRTL]);

  if (!teacher && !loading) return null;

  const showAsset = (category, kind, label, index) => setSelectedAsset({ category, kind, label, index });

  const inspectItem = (item) => {
    const guide = REVIEW_GUIDES[item.key];
    if (!guide) return;
    if (guide.section) {
      setActiveTab('all');
      window.setTimeout(() => {
        document.getElementById(guide.section)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 50);
    } else {
      showAsset(guide.category, guide.kind, item.label, guide.index);
    }
  };

  const canInspect = (item) => {
    if (!item.available) return false;
    if (item.key === 'graduation-certificate') return Boolean(teacher?.documents?.graduationCertificate);
    if (item.key === 'tajweed-certificates') return (teacher?.documents?.tajweedCertificatesCount || 0) > 0;
    if (item.key === 'ijazat') return (teacher?.documents?.ijazatCount || 0) > 0;
    return true;
  };

  const activeUploadEntries = Object.entries(uploadingAssets);

  const handleAdminUploadAsset = async (fieldKey, purpose, fileOrFiles, { autoApproveChecklist = false } = {}) => {
    const fileList = (Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles]).filter(Boolean);
    if (!fileList.length || !teacher?._id) return;
    if (uploadingAssets[fieldKey]) return;

    const targetTeacherId = teacher._id;
    const isArrayField = fieldKey === 'tajweedCertificates' || fieldKey === 'ijazat';
    const filesToUpload = isArrayField ? fileList.slice(0, 6) : [fileList[0]];
    const displayName = filesToUpload.length > 1
      ? `${filesToUpload[0].name} (+${filesToUpload.length - 1})`
      : filesToUpload[0].name;

    setUploadingAssets((prev) => ({
      ...prev,
      [fieldKey]: { fileName: displayName, percent: 0 },
    }));

    try {
      const perFilePct = new Array(filesToUpload.length).fill(0);
      const reportCombinedProgress = () => {
        const avg = Math.round(perFilePct.reduce((sum, p) => sum + p, 0) / perFilePct.length);
        setUploadingAssets((prev) => (
          prev[fieldKey]
            ? { ...prev, [fieldKey]: { ...prev[fieldKey], percent: Math.min(99, Math.max(0, avg)) } }
            : prev
        ));
      };

      const uploadedList = await Promise.all(
        filesToUpload.map((file, idx) => uploadFileDirect(file, purpose, {
          onUploadProgress: (evt) => {
            const pct = Number(evt?.percentage);
            if (Number.isFinite(pct)) {
              perFilePct[idx] = pct;
              reportCombinedProgress();
            }
          },
        }))
      );

      const uploadedPayload = isArrayField ? uploadedList : uploadedList[0];

      // Serialize only the tiny DB metadata commit so concurrent uploads never race on Teacher.save()
      const commitTask = assetCommitQueueRef.current.then(async () => {
        await api.put(
          `/api/teachers/admin/${targetTeacherId}/assets`,
          {
            uploadedFiles: { [fieldKey]: uploadedPayload },
            autoApproveChecklist,
            reason: `رفع وتحديث ملف (${fieldKey}) مباشرة بواسطة الإدارة`,
          },
          { auth: true }
        );
        await onRefreshDossier?.(targetTeacherId);
      });
      assetCommitQueueRef.current = commitTask.catch(() => {});
      await commitTask;

      toast.success(
        autoApproveChecklist
          ? (isRTL ? 'تم رفع الملف واعتماد البند بنجاح!' : 'File uploaded and checklist item approved!')
          : (isRTL ? 'تم رفع الملف وتحديث ملف المعلم بنجاح' : 'Asset uploaded and attached to teacher dossier')
      );
    } catch (err) {
      toast.error(err.message || (isRTL ? 'تعذر رفع الملف' : 'Failed to upload asset'));
    } finally {
      setUploadingAssets((prev) => {
        const next = { ...prev };
        delete next[fieldKey];
        return next;
      });
    }
  };

  const handleSetAcademyLogoPhoto = async () => {
    if (!teacher?._id || uploadingAssets.profilePhoto) return;
    const targetTeacherId = teacher._id;
    setUploadingAssets((prev) => ({
      ...prev,
      profilePhoto: { fileName: 'logo.png', percent: 50 },
    }));
    try {
      const commitTask = assetCommitQueueRef.current.then(async () => {
        await api.put(
          `/api/teachers/admin/${targetTeacherId}/assets`,
          {
            uploadedFiles: { profilePhoto: '/assets/logo.png' },
            autoApproveChecklist: true,
            reason: 'تثبيت شعار الأكاديمية الرسمي لملف المعلمة',
          },
          { auth: true }
        );
        await onRefreshDossier?.(targetTeacherId);
      });
      assetCommitQueueRef.current = commitTask.catch(() => {});
      await commitTask;
      toast.success(isRTL ? 'تم تثبيت شعار الأكاديمية الرسمي واعتماد البند' : 'Official Academy logo set & approved');
    } catch (err) {
      toast.error(err.message || (isRTL ? 'تعذر تحديث الصورة' : 'Failed to set Academy logo'));
    } finally {
      setUploadingAssets((prev) => {
        const next = { ...prev };
        delete next.profilePhoto;
        return next;
      });
    }
  };

  const handlePasteAssetButton = async (fieldKey, purpose, options = {}) => {
    if (!teacher?._id || uploadingAssets[fieldKey]) return;
    const allowWebp = purpose === 'teacher-public';
    const { files: pasted, errorCode } = await readImagesFromNavigatorClipboard({
      allowWebp,
      prefix: fieldKey,
    });
    if (pasted.length > 0) {
      await handleAdminUploadAsset(fieldKey, purpose, pasted, options);
      return;
    }
    toast.info(
      errorCode === 'unsupported' || errorCode === 'denied'
        ? (isRTL ? 'اضغط داخل بطاقة البند ثم اضغط Ctrl+V للصق الصورة مباشرة' : 'Click the card and press Ctrl+V to paste directly')
        : (isRTL ? 'لا توجد صورة في الحافظة حالياً — انسخ الصورة أولاً (Ctrl+C)' : 'No image in clipboard — copy an image first')
    );
  };

  const handleCardPasteAsset = async (e, fieldKey, purpose, options = {}) => {
    if (!teacher?._id || uploadingAssets[fieldKey]) return;
    const allowWebp = purpose === 'teacher-public';
    const pasted = await extractImagesFromClipboardEvent(e, { allowWebp, prefix: fieldKey });
    if (pasted.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      await handleAdminUploadAsset(fieldKey, purpose, pasted, options);
    }
  };

  const handleBulkApproveChecklist = async () => {
    if (!teacher?._id || !bulkApprovableKeys.length || bulkApproving) return;
    setBulkApproving(true);
    try {
      await api.put(
        `/api/teachers/admin/${teacher._id}/review-checklist-bulk`,
        {
          keys: bulkApprovableKeys,
          adminDirectOverride: true,
          note: isRTL ? 'اعتماد جماعي لجميع بنود المراجعة بصلاحية الإدارة الكاملة' : 'Bulk checklist approval via full admin authority',
        },
        { auth: true }
      );
      toast.success(isRTL ? `تم اعتماد ${bulkApprovableKeys.length} بنداً دفعة واحدة` : `Approved ${bulkApprovableKeys.length} checklist items`);
      await onRefreshDossier?.(teacher._id);
    } catch (err) {
      toast.error(err.message || (isRTL ? 'تعذر الاعتماد الجماعي للبنود' : 'Bulk approval failed'));
    } finally {
      setBulkApproving(false);
    }
  };

  const handlePurgeAssets = async () => {
    if (!teacher?._id || purgingAssets) return;
    setPurgingAssets(true);
    try {
      await api.delete(
        `/api/teachers/admin/${teacher._id}/assets?reason=${encodeURIComponent('تطهير أصول التخزين السحابي لمعلم موقوف/مرفوض')}`,
        { auth: true }
      );
      toast.success(isRTL ? 'تم تطهير الملفات والوثائق السحابية بنجاح' : 'Cloud assets purged successfully');
      setConfirmModal(null);
      await onRefreshDossier?.(teacher._id);
    } catch (err) {
      toast.error(err.message || (isRTL ? 'تعذر تطهير الملفات السحابية' : 'Failed to purge cloud assets'));
    } finally {
      setPurgingAssets(false);
    }
  };

  const toggleArrayValue = (field, value) => {
    setEditForm((prev) => {
      const current = Array.isArray(prev[field]) ? prev[field] : [];
      const exists = current.includes(value);
      const next = exists ? current.filter((item) => item !== value) : [...current, value];
      return { ...prev, [field]: next.length ? next : current };
    });
  };

  const saveAdminSettings = async ({ approveChecklistKey = '' } = {}) => {
    if (!onUpdateAdminSettings || !teacher?._id || savingSettings) return;
    setSavingSettings(true);
    try {
      await onUpdateAdminSettings(teacher._id, {
        ...editForm,
        name: editForm.fullName,
        age: Number(editForm.age) || 30,
        graduationYear: Number(editForm.graduationYear) || 2015,
        memorizedParts: Number(editForm.memorizedParts) || 0,
        teachingExperience: Number(editForm.teachingExperience) || 0,
        numberOfIjazat: Number(editForm.numberOfIjazat) || 0,
        hourlyRate: Number(editForm.hourlyRate) || 50,
        adminDirectOverride: true,
      });
      if (approveChecklistKey && onChecklist) {
        await onChecklist(teacher._id, approveChecklistKey, 'approved', '');
      }
      setEditForm((prev) => ({ ...prev, newPassword: '' }));
      setInlineEditGateKey('');
      setShowSettingsEditor(false);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveAccountAccess = async ({ passwordAction = 'keep', sendCredentials = false } = {}) => {
    if (!teacher?._id || dispatchingCreds) return;
    const rawCustom = customPasswordDraft.trim();
    if (passwordAction === 'custom' && rawCustom.length < 8) {
      toast.error(isRTL ? 'كلمة المرور المخصصة يجب أن تكون 8 أحرف على الأقل' : 'Custom password must be at least 8 characters');
      return;
    }
    setDispatchingCreds(true);
    try {
      const res = await api.put(
        `/api/admin/teachers/${teacher._id}/account-access`,
        {
          username: usernameDraft.trim() || undefined,
          passwordAction,
          ...(passwordAction === 'custom' ? { newPassword: rawCustom } : {}),
          sendCredentials: Boolean(sendCredentials),
          deliveryChannels: { whatsapp: true, email: true },
          mustChangePassword: false,
        },
        { auth: true }
      );
      setCustomPasswordDraft('');
      if (res?.credentialsCard) {
        setCredsHandoff({
          teacherId: teacher._id,
          credentialsCard: res.credentialsCard,
          delivery: res.delivery || null,
          gate,
        });
      }
      toast.success(
        passwordAction !== 'keep'
          ? (isRTL ? 'تم تحديث بيانات الدخول وكلمة المرور بنجاح!' : 'Login credentials & password updated!')
          : sendCredentials
            ? (isRTL ? 'تم تحديث وإرسال تذكير باسم المستخدم بنجاح!' : 'Username updated & reminder ready!')
            : (isRTL ? 'تم حفظ اسم المستخدم بنجاح دون تغيير كلمة المرور' : 'Username saved without changing password')
      );
      await onRefreshDossier?.(teacher._id);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تحديث بيانات الحساب' : 'Failed to update account access'));
    } finally {
      setDispatchingCreds(false);
    }
  };

  const handleTogglePasswordLock = async () => {
    if (!teacher?._id || togglingPasswordLock) return;
    const nextLocked = !teacher.user?.passwordChangeLockedByAdmin;
    setTogglingPasswordLock(true);
    try {
      await api.put(
        `/api/admin/teachers/${teacher._id}/account-access`,
        {
          passwordAction: 'keep',
          passwordChangeLockedByAdmin: nextLocked,
        },
        { auth: true }
      );
      toast.success(
        nextLocked
          ? (isRTL ? 'تم قفل تغيير كلمة السر — لن يتمكن المعلم من تغييرها إلا عبر الإدارة' : 'Password change locked — admin-managed only')
          : (isRTL ? 'تم إلغاء القفل — يمكن للمعلم تغيير كلمة سره من الإعدادات' : 'Password change unlocked for teacher')
      );
      await onRefreshDossier?.(teacher._id);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تغيير حالة القفل' : 'Failed to toggle password lock'));
    } finally {
      setTogglingPasswordLock(false);
    }
  };

  const handleEnterSupportSession = async () => {
    if (!teacher?._id || startingSupportLogin) return;
    setStartingSupportLogin(true);
    try {
      await startTeacherSupportSession(teacher._id);
      toast.success(
        isRTL
          ? `تم الدخول بوضع الدعم إلى حساب: ${teacher.personalInfo?.fullName || teacher.user?.name || ''}`
          : `Entered support preview for ${teacher.personalInfo?.fullName || teacher.user?.name || ''}`
      );
      onClose?.();
      navigate(localizedPath('/teacher/dashboard', locale));
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر الدخول بوضع الدعم لحساب المعلم' : 'Failed to start support login'));
    } finally {
      setStartingSupportLogin(false);
    }
  };

  const handleCopyCurrentUsername = async () => {
    const val = teacher?.user?.username;
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedUsername(true);
      toast.success(isRTL ? 'تم نسخ اسم المستخدم' : 'Username copied');
      setTimeout(() => setCopiedUsername(false), 1800);
    } catch {
      toast.error(isRTL ? 'تعذّر النسخ' : 'Copy failed');
    }
  };

  const runAction = async (fn) => {
    if (submittingAction) return false;
    setSubmittingAction(true);
    try {
      const result = await fn();
      return result !== false;
    } finally {
      setSubmittingAction(false);
    }
  };

  const requestChanges = (item) => {
    setPromptValue(item.note || '');
    setPromptModal({
      title: t360.modals.requestChangeTitle,
      label: formatMsg(t360.modals.requestChangeLabel, { label: item.label }),
      confirmText: t360.modals.requestChangeConfirm,
      isDanger: false,
      onConfirm: async (note) => {
        if (!note.trim()) return;
        const ok = await runAction(() => onChecklist(teacher._id, item.key, 'changes-requested', note.trim()));
        if (ok) setPromptModal(null);
      },
    });
  };

  const finalDecision = (action) => {
    if (action === 'approve') {
      if (submittingAction) return;
      if (gate?.approvalReady) {
        runAction(() => onReview(teacher._id, 'approve', t360.footer.approveDefaultNote));
        return;
      }
      const missingLabels = (gate?.blockers || []).map((b) => b.label).filter(Boolean);
      setConfirmModal({
        title: isRTL ? 'اعتماد وتفعيل فوري بصلاحية الإدارة الكاملة' : 'Direct Admin Override Approval',
        message: isRTL
          ? (missingLabels.length > 0
            ? `سيتم اعتماد وتفعيل حساب المعلم فوراً وتجاوز البنود غير المكتملة حالياً (${missingLabels.join('، ')}) مع تسجيل القرار في سجل التدقيق. يمكنك استكمال رفع أي ملفات لاحقاً في أي وقت.`
            : 'سيتم اعتماد وتفعيل حساب المعلم فوراً بصلاحية الإدارة الكاملة وإخطاره بفتح الدخول.')
          : 'Approve and activate this teacher immediately using full admin override? Missing items can be completed later.',
        confirmText: isRTL ? 'تأكيد الاعتماد والتفعيل الآن' : 'Confirm Approve & Activate',
        onConfirm: async () => {
          const ok = await runAction(() => onReview(
            teacher._id,
            'approve',
            isRTL ? 'اعتماد وتفعيل فوري بصلاحية الإدارة الكاملة.' : 'Approved via full admin override.'
          ));
          if (ok) setConfirmModal(null);
        },
      });
      return;
    }

    const isReject = action === 'reject';
    setPromptValue('');
    setPromptModal({
      title: isReject ? t360.modals.rejectTitle : t360.modals.requestCompletionTitle,
      label: isReject ? t360.modals.rejectLabel : t360.modals.requestCompletionLabel,
      confirmText: isReject ? t360.modals.rejectConfirm : t360.modals.requestCompletionConfirm,
      isDanger: isReject,
      onConfirm: async (note) => {
        if (!note.trim()) return;
        const ok = await runAction(() => onReview(teacher._id, action, note.trim()));
        if (ok) setPromptModal(null);
      },
    });
  };

  const circles = dossier?.circles || [];
  const assignedStudents = dossier?.assignedStudents || [];
  const walletSummary = dossier?.walletSummary || { earnings: {}, recentLedger: [] };
  const canPurgeAssets = ['rejected', 'suspended'].includes(teacher?.status) && !dossier?.assetsPurgedAt;

  const sectionTabs = [
    { id: 'all', label: isRTL ? 'نظرة شاملة 360' : 'All 360' },
    ...(!approved || profileChange ? [{ id: 'review', label: isRTL ? 'بوابة الاعتماد والمراجعة' : 'Review Gate' }] : []),
    { id: 'portfolio', label: isRTL ? '🎬 استوديو الفيديوهات والمعرض' : '🎬 Video & Portfolio Studio' },
    { id: 'circles', label: isRTL ? `الحلقات والطلاب (${circles.length})` : `Circles & Students (${circles.length})` },
    { id: 'media', label: isRTL ? 'الوسائط والوثائق' : 'Media & Docs' },
    { id: 'wallet', label: isRTL ? 'المحفظة والمستحقات' : 'Wallet & Ledger' },
    { id: 'settings', label: isRTL ? 'تعديل البيانات والإعدادات' : 'Edit & Override' },
    { id: 'audit', label: isRTL ? 'سجل التدقيق' : 'Audit' },
  ];

  const showSection = (key) => activeTab === 'all' || activeTab === key;

  return (
    <div
      className="wn-admin-dossier-backdrop"
      dir={dir}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => { if (event.target === event.currentTarget && !submittingAction) onClose?.(); }}
    >
      <div ref={dialogRef} tabIndex={-1} className="wn-admin-dossier">
        <header className="wn-admin-dossier__header">
          <div>
            <span>{approved ? (t360.adminSubtitle || 'Teacher 360 · Administration') : (t360.reviewSubtitle || 'Teacher 360 Review Dossier')}</span>
            <h2 id={titleId}>{teacher?.personalInfo?.fullName || teacher?.user?.name || t360.titleFallback}</h2>
            <p>{teacher?.user?.email || dash} · {teacher?.personalInfo?.phone || dash}</p>
            {(() => {
              const ot = teacher?.onboardingTraining || {};
              const st = ot.status || 'not_started';
              if (st === 'ready') {
                return (
                  <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--wn-badge-emerald-text)]">
                    <span>✅</span>
                    <span>
                      {isRTL
                        ? `اجتاز التدريب العملي على الغرفة الحية${ot.attendedCount > 0 ? ` (${ot.attendedCount})` : ''}`
                        : `Passed Live Classroom Onboarding${ot.attendedCount > 0 ? ` (${ot.attendedCount})` : ''}`}
                    </span>
                  </span>
                );
              }
              if (st === 'needs_followup') {
                return (
                  <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--wn-status-warn-text)]">
                    <span>🟡</span>
                    <span>{isRTL ? 'يحتاج جلسة تدريبية إضافية على الغرفة الحية' : 'Needs Follow-up Classroom Training'}</span>
                  </span>
                );
              }
              if (st === 'attended' || (ot.attendedCount || 0) > 0) {
                return (
                  <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-heading)]">
                    <span>🎓</span>
                    <span>
                      {isRTL
                        ? `حضر التدريب العملي (${ot.attendedCount || 1}) — بانتظار اعتماد الجاهزية`
                        : `Attended Training (${ot.attendedCount || 1}) — Awaiting Readiness Sign-off`}
                    </span>
                  </span>
                );
              }
              return (
                <span className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-text-secondary)]">
                  <span>⏳</span>
                  <span>{isRTL ? 'لم يحضر التدريب العملي بعد' : 'Has not attended live classroom onboarding yet'}</span>
                </span>
              );
            })()}
          </div>
          <div className="wn-admin-dossier__header-actions flex-wrap">
            {approved && teacher?.isPublic === false ? (
              <span className="inline-flex items-center rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-gold-text)]">
                {dir === 'rtl' ? 'مخفي عن العام' : 'Hidden from public'}
              </span>
            ) : approved ? (
              <button type="button" onClick={() => onPreviewPublic?.(teacher._id)} className="wn-admin-teacher-public-link">
                {t360.previewPublic}
              </button>
            ) : null}
            {approved && onSafeSuspendTeacher ? (
              <button
                type="button"
                onClick={() => onSafeSuspendTeacher(teacher._id, teacher.personalInfo?.fullName || teacher.user?.name || t360.titleFallback)}
                className="min-h-[44px] px-3 py-1.5 rounded-lg border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <PauseCircle size={15} aria-hidden="true" />
                <span>{isRTL ? 'إيقاف / نقل الحلقات' : 'Suspend / Reassign'}</span>
              </button>
            ) : null}
            {canPurgeAssets ? (
              <button
                type="button"
                onClick={() => setConfirmModal({
                  title: isRTL ? 'تطهير الملفات السحابية للمعلم' : 'Purge Cloud Assets',
                  message: isRTL
                    ? 'سيتم حذف الصور والفيديوهات وصور الوثائق الخاصة بهذا المعلم المرفوض/الموقوف من التخزين السحابي نهائياً مع الاحتفاظ بسجل التدقيق. هل تود المتابعة؟'
                    : 'Permanently delete cloud media and private ID documents for this rejected/suspended teacher while keeping audit logs?',
                  confirmText: isRTL ? 'تأكيد التطهير السحابي' : 'Purge Assets',
                  onConfirm: handlePurgeAssets,
                })}
                className="min-h-[44px] px-3 py-1.5 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>{isRTL ? 'تطهير الملفات السحابية' : 'Purge Cloud Assets'}</span>
              </button>
            ) : null}
            <button type="button" className="wn-admin-dossier__close" onClick={onClose} aria-label={t.adminPortal.dossiers.closeAria}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </header>

        {loading ? (
          <div className="wn-admin-dossier__loading space-y-3" role="status" aria-label={t.adminPortal.dossiers.loadingTeacher}>
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-44 w-full rounded-xl" />
          </div>
        ) : (
          <div className="wn-admin-dossier__body">
            <nav className="flex flex-wrap gap-2 mb-4 pb-3 border-b border-[var(--wn-border)]" aria-label={isRTL ? 'أقسام ملف المعلم' : 'Teacher dossier sections'}>
              {sectionTabs.map((tabItem) => (
                <button
                  key={tabItem.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tabItem.id);
                    if (tabItem.id === 'settings') setShowSettingsEditor(true);
                  }}
                  className={`min-h-[44px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                    activeTab === tabItem.id
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border-[var(--wn-border)] hover:border-[var(--wn-border-strong)]'
                  }`}
                >
                  {tabItem.label}
                </button>
              ))}
            </nav>

            {activeUploadEntries.length > 0 ? (
              <div
                role="status"
                className="mb-4 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/70 p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    <span>
                      {isRTL
                        ? `جارٍ رفع ${activeUploadEntries.length} ${activeUploadEntries.length > 1 ? 'ملفات بالتوازي في نفس الوقت' : 'ملف'} — يمكنك اختيار ورفع ملفات أخرى الآن بحرية`
                        : `Uploading ${activeUploadEntries.length} file(s) in parallel — you can queue more files right now`}
                    </span>
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {activeUploadEntries.map(([key, info]) => (
                    <div key={key} className="rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] px-2.5 py-1.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[var(--wn-heading)] truncate">{info.fileName || key}</span>
                        <span className="font-extrabold text-[var(--wn-emerald)] shrink-0">{info.percent}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[var(--wn-surface-soft)] overflow-hidden">
                        <div
                          className="h-full bg-[var(--wn-emerald)] transition-all duration-200"
                          style={{ width: `${Math.max(6, info.percent)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div hidden={!showSection('review')}>
            {!approved ? <section className="wn-admin-review-gate">
              <div className="wn-admin-review-gate__summary">
                <div>
                  <span>{t360.readiness}</span>
                  <strong>{gate?.readiness || 0}%</strong>
                  <small>{formatMsg(t360.mandatoryProgress, { completed: gate?.completedRequired || 0, total: gate?.requiredCount || 0 })}</small>
                </div>
                <div className="wn-admin-review-gate__bar">
                  <i style={{ width: `${gate?.readiness || 0}%` }} />
                </div>
                <div className={`wn-admin-review-gate__state ${gate?.approvalReady ? 'is-ready' : 'is-blocked'}`}>
                  {gate?.approvalReady ? <CheckCircle2 size={18} aria-hidden="true" /> : <AlertTriangle size={18} aria-hidden="true" />}
                  <span>{gate?.approvalReady ? t360.readyBanner : t360.blockedBanner}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 my-3">
                <p className="wn-admin-review-gate__intro flex-1 m-0">
                  {isRTL
                    ? 'للإدارة الصلاحية الكاملة هنا: يمكنك تعديل أي بيانات بنفسك أو رفع/لصق أي ملف جديد مباشرةً، أو طلب التعديل من المعلم.'
                    : t360.intro}
                </p>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('settings');
                      setShowSettingsEditor(true);
                    }}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] hover:border-[var(--wn-emerald)] text-[var(--wn-heading)] text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Edit3 size={14} aria-hidden="true" />
                    <span>{isRTL ? 'تعديل كامل بيانات الملف بنفسي' : 'Edit Full Profile Myself'}</span>
                  </button>
                  {bulkApprovableKeys.length > 0 ? (
                    <button
                      type="button"
                      disabled={bulkApproving || submittingAction}
                      onClick={handleBulkApproveChecklist}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      {bulkApproving ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <CheckCheck size={15} aria-hidden="true" />}
                      <span>
                        {isRTL
                          ? `اعتماد كل البنود دفعة واحدة (${bulkApprovableKeys.length})`
                          : `Approve All Items (${bulkApprovableKeys.length})`}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>

              {REVIEW_GROUPS.map((group) => {
                const items = (gate?.items || []).filter((item) => group.keys.includes(item.key));
                if (!items.length) return null;
                const isTeacherFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
                return (
                  <div className="wn-admin-review-group" key={group.id}>
                    <div className="wn-admin-review-group__heading">
                      <div><h3>{t360.groups[group.titleKey]}</h3><p>{t360.groups[group.hintKey]}</p></div>
                      <span>{formatMsg(t360.groupProgress, { done: items.filter((item) => item.satisfied).length, total: items.length })}</span>
                    </div>
                    <div className="wn-admin-review-checklist">
                      {items.map((item) => {
                        const guideKey = REVIEW_GUIDES[item.key]?.guideKey;
                        const uploadCfg = REVIEW_ITEM_UPLOAD_CONFIG[item.key] || null;
                        const isDataEditable = DATA_EDITABLE_GATE_KEYS.has(item.key);
                        const isInlineEditing = inlineEditGateKey === item.key;
                        const uploadState = uploadCfg ? uploadingAssets[uploadCfg.fieldKey] : null;
                        const isUploadingThis = Boolean(uploadState);
                        const isFemaleLogoSlot = Boolean(item.key === 'profile-photo' && isTeacherFemale);
                        const canPasteHere = Boolean(uploadCfg?.isImage && !isFemaleLogoSlot);

                        return (
                          <article
                            key={item.key}
                            tabIndex={canPasteHere ? 0 : undefined}
                            onPaste={canPasteHere ? (e) => void handleCardPasteAsset(e, uploadCfg.fieldKey, uploadCfg.purpose, { autoApproveChecklist: true }) : undefined}
                            className={`is-${item.status} ${!item.available ? 'is-missing' : ''} ${isInlineEditing ? 'col-span-full' : ''} ${canPasteHere ? 'focus:outline-none focus:ring-2 focus:ring-[var(--wn-emerald)]/35' : ''}`}
                          >
                            <div className="wn-admin-review-checklist__label">
                              {item.satisfied ? <CheckCircle2 size={20} aria-hidden="true" /> : item.status === 'changes-requested' ? <XCircle size={20} aria-hidden="true" /> : <Circle size={20} aria-hidden="true" />}
                              <div>
                                <strong>{item.label}</strong>
                                <small>{item.requiredForTeacher ? t360.requiredLabel : t360.optionalLabel} · {reviewStates[item.status] || t360.states.fallback}</small>
                                <p className="wn-admin-review-checklist__hint">{guideKey ? t360.guides[guideKey] : ''}</p>
                                {!item.available ? <p className="wn-admin-review-checklist__missing-text">{t360.missingFile}</p> : null}
                                {item.note ? <p className="wn-admin-review-checklist__note">{formatMsg(t360.adminNotePrefix, { note: item.note })}</p> : null}
                              </div>
                            </div>
                            <div className="wn-admin-review-checklist__actions">
                              <button type="button" className="is-inspect" disabled={!canInspect(item)} onClick={() => inspectItem(item)}>
                                <Eye size={16} aria-hidden="true" /> {t360.actions.inspect}
                              </button>

                              {isDataEditable ? (
                                <button
                                  type="button"
                                  disabled={submittingAction || savingSettings}
                                  onClick={() => setInlineEditGateKey(isInlineEditing ? '' : item.key)}
                                  className="inline-flex items-center gap-1 border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold"
                                >
                                  <Edit3 size={14} aria-hidden="true" />
                                  <span>{isInlineEditing ? (isRTL ? 'إغلاق التعديل' : 'Close Edit') : (isRTL ? 'تعديل بنفسي' : 'Edit Myself')}</span>
                                </button>
                              ) : null}

                              {isFemaleLogoSlot ? (
                                <button
                                  type="button"
                                  disabled={isUploadingThis || submittingAction}
                                  onClick={() => void handleSetAcademyLogoPhoto()}
                                  className="inline-flex items-center gap-1 border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold"
                                >
                                  {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />}
                                  <span>{isRTL ? 'تثبيت شعار الأكاديمية' : 'Set Academy Logo'}</span>
                                </button>
                              ) : uploadCfg ? (
                                <>
                                  {canPasteHere ? (
                                    <button
                                      type="button"
                                      disabled={isUploadingThis || submittingAction}
                                      onClick={() => void handlePasteAssetButton(uploadCfg.fieldKey, uploadCfg.purpose, { autoApproveChecklist: true })}
                                      className="inline-flex items-center gap-1 border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold"
                                    >
                                      {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={14} aria-hidden="true" />}
                                      <span>{isUploadingThis ? `${uploadState?.percent || 0}%` : (isRTL ? 'لصق صورة' : 'Paste')}</span>
                                    </button>
                                  ) : null}
                                  <label className={`inline-flex items-center justify-center gap-1 min-h-[44px] px-3 py-2 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] hover:border-[var(--wn-emerald)] text-[var(--wn-heading)] text-xs font-bold ${isUploadingThis ? 'opacity-70 cursor-wait' : 'cursor-pointer'}`}>
                                    {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
                                    <span>
                                      {isUploadingThis
                                        ? (isRTL ? `جارٍ الرفع ${uploadState?.percent || 0}%` : `Uploading ${uploadState?.percent || 0}%`)
                                        : item.available
                                          ? (uploadCfg.multiple ? (isRTL ? 'إضافة ملف جديد' : 'Add File') : (isRTL ? 'رفع ملف جديد' : 'Replace File'))
                                          : (isRTL ? 'رفع ملف جديد' : 'Upload File')}
                                    </span>
                                    <input
                                      type="file"
                                      multiple={uploadCfg.multiple}
                                      accept={uploadCfg.accept}
                                      disabled={isUploadingThis || submittingAction}
                                      onChange={(e) => {
                                        const picked = Array.from(e.target.files || []);
                                        e.target.value = '';
                                        if (picked.length > 0) {
                                          void handleAdminUploadAsset(uploadCfg.fieldKey, uploadCfg.purpose, picked, { autoApproveChecklist: true });
                                        }
                                      }}
                                      className="sr-only"
                                    />
                                  </label>
                                </>
                              ) : null}

                              <button
                                type="button"
                                className="is-approve"
                                disabled={item.status === 'approved' || submittingAction}
                                onClick={() => runAction(() => onChecklist(
                                  teacher._id,
                                  item.key,
                                  'approved',
                                  item.available ? '' : (isRTL ? 'اعتماد مباشر بصلاحية الإدارة الكاملة' : 'Approved via admin override')
                                ))}
                              >
                                {item.status === 'approved' ? t360.actions.approvedItem : t360.actions.approveItem}
                              </button>
                              <button type="button" className="is-change" disabled={submittingAction} onClick={() => requestChanges(item)}>
                                {isRTL ? 'طلب تعديل من المعلم' : t360.actions.requestChange}
                              </button>
                              <button
                                type="button"
                                disabled={item.status === 'not-applicable' || submittingAction}
                                onClick={() => runAction(() => onChecklist(
                                  teacher._id,
                                  item.key,
                                  'not-applicable',
                                  isRTL ? 'تجاوز البند بصلاحية الإدارة' : 'Waived by admin'
                                ))}
                              >
                                {t360.actions.notApplicable}
                              </button>
                            </div>

                            {/* Inline Admin Quick-Edit Drawer right inside Review Gate */}
                            {isInlineEditing ? (
                              <div className="col-span-full w-full mt-3 pt-3 border-t border-[var(--wn-border-mint)] bg-[var(--wn-surface)] rounded-xl p-3.5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <strong className="text-xs font-extrabold text-[var(--wn-heading)] inline-flex items-center gap-1.5">
                                    <Edit3 size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                                    <span>
                                      {isRTL
                                        ? `تعديل مباشر لبند «${item.label}» بصلاحية الإدارة`
                                        : `Direct Admin Edit: ${item.label}`}
                                    </span>
                                  </strong>
                                  <button
                                    type="button"
                                    onClick={() => setInlineEditGateKey('')}
                                    className="text-xs font-bold text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)]"
                                  >
                                    {isRTL ? 'إغلاق' : 'Close'}
                                  </button>
                                </div>

                                {item.key === 'personal-info' ? (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.fullName}</span>
                                      <input type="text" value={editForm.fullName} onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.phone}</span>
                                      <input type="text" value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.whatsapp}</span>
                                      <input type="text" value={editForm.whatsapp} onChange={(e) => setEditForm((p) => ({ ...p, whatsapp: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.country}</span>
                                      <input type="text" value={editForm.country} onChange={(e) => setEditForm((p) => ({ ...p, country: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.city}</span>
                                      <input type="text" value={editForm.city} onChange={(e) => setEditForm((p) => ({ ...p, city: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.gender}</span>
                                      <select value={editForm.gender} onChange={(e) => setEditForm((p) => ({ ...p, gender: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]">
                                        <option value="male">{ef.genderMale}</option>
                                        <option value="female">{ef.genderFemale}</option>
                                      </select>
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.age}</span>
                                      <input type="number" min="18" max="80" value={editForm.age} onChange={(e) => setEditForm((p) => ({ ...p, age: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.email}</span>
                                      <input type="email" value={editForm.email} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.address}</span>
                                      <input type="text" value={editForm.address} onChange={(e) => setEditForm((p) => ({ ...p, address: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                  </div>
                                ) : null}

                                {item.key === 'academic-info' ? (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.university}</span>
                                      <input type="text" value={editForm.university} onChange={(e) => setEditForm((p) => ({ ...p, university: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.faculty}</span>
                                      <input type="text" value={editForm.faculty} onChange={(e) => setEditForm((p) => ({ ...p, faculty: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.graduationYear}</span>
                                      <input type="number" min="1970" max="2030" value={editForm.graduationYear} onChange={(e) => setEditForm((p) => ({ ...p, graduationYear: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.academicSpec}</span>
                                      <input type="text" value={editForm.specialization} onChange={(e) => setEditForm((p) => ({ ...p, specialization: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                    <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                      <span>{ef.qualification}</span>
                                      <input type="text" value={editForm.qualification} onChange={(e) => setEditForm((p) => ({ ...p, qualification: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                    </label>
                                  </div>
                                ) : null}

                                {item.key === 'quran-profile' ? (
                                  <div className="space-y-2.5 text-xs">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                      <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                        <span>{ef.teachingExperience}</span>
                                        <input type="number" min="0" max="60" value={editForm.teachingExperience} onChange={(e) => setEditForm((p) => ({ ...p, teachingExperience: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                      </label>
                                      <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                        <span>{ef.numberOfIjazat}</span>
                                        <input type="number" min="0" max="30" value={editForm.numberOfIjazat} onChange={(e) => setEditForm((p) => ({ ...p, numberOfIjazat: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                      </label>
                                      <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                        <span>{ef.ijazaType}</span>
                                        <input type="text" value={editForm.ijazaType} onChange={(e) => setEditForm((p) => ({ ...p, ijazaType: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                      </label>
                                      <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                        <span>{ef.sheikhName}</span>
                                        <input type="text" value={editForm.sheikhName} onChange={(e) => setEditForm((p) => ({ ...p, sheikhName: e.target.value }))} className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                      </label>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                      <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                        <span>{ef.sanad}</span>
                                        <textarea rows={2} value={editForm.sanad} onChange={(e) => setEditForm((p) => ({ ...p, sanad: e.target.value }))} className="w-full border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                      </label>
                                      <label className="font-bold text-[var(--wn-heading)] space-y-1">
                                        <span>{ef.bio}</span>
                                        <textarea rows={2} value={editForm.bio} onChange={(e) => setEditForm((p) => ({ ...p, bio: e.target.value }))} className="w-full border border-[var(--wn-border)] rounded-lg px-2.5 py-1.5 bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)]" />
                                      </label>
                                    </div>
                                  </div>
                                ) : null}

                                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
                                  <button
                                    type="button"
                                    disabled={savingSettings}
                                    onClick={() => void saveAdminSettings()}
                                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] text-xs font-bold inline-flex items-center gap-1.5"
                                  >
                                    <Save size={14} aria-hidden="true" />
                                    <span>{isRTL ? 'حفظ التعديل فقط' : 'Save Only'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingSettings}
                                    onClick={() => void saveAdminSettings({ approveChecklistKey: item.key })}
                                    className="min-h-[40px] px-4 py-1.5 rounded-lg bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
                                  >
                                    {savingSettings ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                                    <span>{isRTL ? 'حفظ التعديل واعتماد البند' : 'Save & Approve Item'}</span>
                                  </button>
                                </div>
                              </div>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section> : null}
            </div>

            {profileChange && showSection('review') ? (
              <section className="wn-admin-dossier__section border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)]">
                <div className="wn-admin-dossier__section-title">
                  <History size={18} aria-hidden="true" />
                  <h3>{t360.profileChange.title}</h3>
                </div>

                <div className="mb-4 rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-surface)] p-3">
                  <strong className="block text-[var(--wn-heading)]">
                    {profileChange.status === 'pending'
                      ? t360.profileChange.statusPending
                      : profileChange.status === 'approved'
                        ? t360.profileChange.statusApproved
                        : t360.profileChange.statusRejected}
                  </strong>
                  <small className="text-[var(--wn-text-secondary)]">
                    {profileChange.createdAt ? new Date(profileChange.createdAt).toLocaleString(intlLocale) : ''}
                    {' · '}{formatMsg(t360.profileChange.fieldsCount, { count: (profileChange.changedFields || []).length })}
                  </small>
                  {profileChange.adminNote ? <p className="mt-2 text-sm text-[var(--wn-text-primary)]">{formatMsg(t360.adminNotePrefix, { note: profileChange.adminNote })}</p> : null}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {profileDiffRows.map((row) => (
                    <div
                      key={row.key}
                      className={`rounded-xl p-3 border text-xs ${
                        row.changed
                          ? 'border-[var(--wn-status-warn-border)] bg-[var(--wn-surface)]'
                          : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-bold text-[var(--wn-heading)]">{row.label}</span>
                        {row.changed ? (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] font-bold">
                            {isRTL ? 'مُعدّل' : 'Modified'}
                          </span>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <small className="block text-[var(--wn-text-tertiary)]">{isRTL ? 'الحالي:' : 'Current:'}</small>
                          <span className="text-[var(--wn-text-secondary)]">{row.before ?? dash}</span>
                        </div>
                        <div>
                          <small className="block text-[var(--wn-emerald)] font-semibold">{isRTL ? 'المقترح:' : 'Proposed:'}</small>
                          <strong className="text-[var(--wn-heading)]">{row.after ?? dash}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="wn-admin-dossier__asset-grid mt-4">
                  {mediaItems.filter(({ key }) => profileChange.proposed?.media?.[key]).map(({ key, label, icon: Icon }) => (
                    <button key={key} type="button" onClick={() => showAsset('profile-change', key, `${label} (${t360.profileChange.proposedAssetSuffix})`)}>
                      <Icon size={18} aria-hidden="true" />
                      <span><strong>{label} ({t360.profileChange.proposedAssetSuffix})</strong><small>{t360.profileChange.openReview}</small></span>
                    </button>
                  ))}
                </div>

                {profileChange.proposed?.careerProfile ? (
                  <div className="mt-4 rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-surface)] p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm text-[var(--wn-heading)]">
                        {isRTL ? 'تعديلات المسار المهني وخزانة الإجازات والسند' : 'Proposed Career Timeline & Ijazah Vault'}
                      </strong>
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] font-bold">
                        {isRTL ? 'تُوثّق عند الاعتماد' : 'Verified on approval'}
                      </span>
                    </div>

                    {profileChange.proposed.careerProfile.headline !== undefined ? (
                      <div>
                        <small className="block text-[var(--wn-text-tertiary)]">{isRTL ? 'العنوان المهني:' : 'Headline:'}</small>
                        <p className="font-bold text-[var(--wn-heading)]">{profileChange.proposed.careerProfile.headline || dash}</p>
                      </div>
                    ) : null}

                    {profileChange.proposed.careerProfile.teachingPhilosophy !== undefined ? (
                      <div>
                        <small className="block text-[var(--wn-text-tertiary)]">{isRTL ? 'منهجية التدريس:' : 'Teaching Philosophy:'}</small>
                        <p className="text-[var(--wn-text-secondary)] leading-relaxed">{profileChange.proposed.careerProfile.teachingPhilosophy || dash}</p>
                      </div>
                    ) : null}

                    {Array.isArray(profileChange.proposed.careerProfile.ijazahVault) ? (
                      <div className="space-y-2">
                        <strong className="block text-[var(--wn-emerald)]">
                          {isRTL
                            ? `خزانة الإجازات (${profileChange.proposed.careerProfile.ijazahVault.length})`
                            : `Ijazah Vault (${profileChange.proposed.careerProfile.ijazahVault.length})`}
                        </strong>
                        {profileChange.proposed.careerProfile.ijazahVault.length === 0 ? (
                          <p className="text-[var(--wn-text-tertiary)]">{isRTL ? 'قائمة فارغة' : 'Empty list'}</p>
                        ) : (
                          profileChange.proposed.careerProfile.ijazahVault.map((ij, idx) => (
                            <div key={`${ij.riwayah}-${idx}`} className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <strong className="text-[var(--wn-heading)]">{ij.riwayah}</strong>
                                {ij.year ? <span className="text-[var(--wn-text-tertiary)]">{ij.year}</span> : null}
                              </div>
                              <p className="text-[var(--wn-text-secondary)]">
                                {isRTL ? `المُجيز: ${ij.sheikhName}` : `Certifying Sheikh: ${ij.sheikhName}`}
                              </p>
                              {ij.sanadSummary ? <p className="text-[var(--wn-text-tertiary)]">{ij.sanadSummary}</p> : null}
                              {ij.certificateUrl ? (
                                <button
                                  type="button"
                                  onClick={() => showAsset('profile-change-ijazah', 'profilePhoto', `${isRTL ? 'صورة إجازة' : 'Ijazah Certificate'}: ${ij.riwayah}`, idx)}
                                  className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)]"
                                >
                                  <Eye size={13} aria-hidden="true" />
                                  <span>{isRTL ? 'معاينة صورة الإجازة قبل الاعتماد' : 'Inspect certificate scan'}</span>
                                </button>
                              ) : null}
                            </div>
                          ))
                        )}
                      </div>
                    ) : null}

                    {Array.isArray(profileChange.proposed.careerProfile.experiences) ? (
                      <div className="space-y-1.5">
                        <strong className="block text-[var(--wn-emerald)]">
                          {isRTL
                            ? `الخبرات المهنية (${profileChange.proposed.careerProfile.experiences.length})`
                            : `Career Experiences (${profileChange.proposed.careerProfile.experiences.length})`}
                        </strong>
                        {profileChange.proposed.careerProfile.experiences.map((exp, idx) => (
                          <div key={`${exp.role}-${idx}`} className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2">
                            <strong className="text-[var(--wn-heading)]">{exp.role}</strong> — {exp.institution}
                            {exp.startYear ? (
                              <span className="text-[var(--wn-text-tertiary)]">
                                {' '}({exp.startYear}–{exp.current ? (isRTL ? 'الآن' : 'Present') : (exp.endYear || '…')})
                              </span>
                            ) : null}
                            {exp.highlights ? <p className="mt-0.5 text-[var(--wn-text-secondary)]">{exp.highlights}</p> : null}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {Array.isArray(profileChange.proposed.careerProfile.educationAwards) ? (
                      <div className="space-y-1.5">
                        <strong className="block text-[var(--wn-emerald)]">
                          {isRTL
                            ? `الشهادات والجوائز (${profileChange.proposed.careerProfile.educationAwards.length})`
                            : `Education & Awards (${profileChange.proposed.careerProfile.educationAwards.length})`}
                        </strong>
                        {profileChange.proposed.careerProfile.educationAwards.map((ed, idx) => (
                          <div key={`${ed.title}-${idx}`} className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2">
                            <strong className="text-[var(--wn-heading)]">{ed.title}</strong>
                            {ed.issuer ? ` — ${ed.issuer}` : ''}
                            {ed.year ? ` (${ed.year})` : ''}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {profileChange.status === 'pending' ? (
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={submittingAction}
                      className="wn-btn wn-btn--primary min-h-[44px]"
                      onClick={() => {
                        setConfirmModal({
                          title: t360.profileChange.approveModalTitle,
                          message: t360.profileChange.approveModalBody,
                          confirmText: t360.profileChange.approveModalConfirm,
                          onConfirm: async () => {
                            const ok = await runAction(() => onProfileChangeReview?.(teacher._id, 'approve', t360.profileChange.approveDefaultNote));
                            if (ok) setConfirmModal(null);
                          },
                        });
                      }}
                    >
                      <CheckCircle2 size={16} aria-hidden="true" /> {t360.profileChange.approveBtn}
                    </button>
                    <button
                      type="button"
                      disabled={submittingAction}
                      className="wn-btn wn-btn--secondary min-h-[44px]"
                      onClick={() => {
                        setActiveTab('settings');
                        setShowSettingsEditor(true);
                      }}
                    >
                      <Edit3 size={16} aria-hidden="true" /> {isRTL ? 'تعديل البيانات بنفسي' : 'Edit Profile Myself'}
                    </button>
                    <button
                      type="button"
                      disabled={submittingAction}
                      className="wn-btn wn-btn--secondary min-h-[44px]"
                      onClick={() => {
                        setPromptValue('');
                        setPromptModal({
                          title: t360.profileChange.rejectModalTitle,
                          label: t360.profileChange.rejectModalLabel,
                          confirmText: t360.profileChange.rejectModalConfirm,
                          isDanger: true,
                          onConfirm: async (note) => {
                            if (!note.trim()) return;
                            const ok = await runAction(() => onProfileChangeReview?.(teacher._id, 'reject', note.trim()));
                            if (ok) setPromptModal(null);
                          },
                        });
                      }}
                    >
                      <XCircle size={16} aria-hidden="true" /> {t360.profileChange.rejectBtn}
                    </button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {activeTab === 'all' && (
              <>
                <section id="review-personal-info" className="wn-admin-dossier__section">
                  <div className="wn-admin-dossier__section-title"><UserRound size={18} aria-hidden="true" /><h3>{t360.sections.personal}</h3></div>
                  <div className="wn-admin-dossier__grid">
                    <Value label={t360.fields.fullName} value={teacher.personalInfo?.fullName} dash={dash} />
                    <Value label={isRTL ? 'اسم المستخدم' : 'Username'} value={teacher.user?.username} dash={dash} />
                    <Value label={t360.fields.age} value={teacher.personalInfo?.age} dash={dash} />
                    <Value label={t360.fields.gender} value={teacher.personalInfo?.gender} dash={dash} />
                    <Value label={t360.fields.country} value={teacher.personalInfo?.country} dash={dash} />
                    <Value label={t360.fields.city} value={teacher.personalInfo?.city} dash={dash} />
                    <Value label={t360.fields.address} value={teacher.personalInfo?.address} dash={dash} />
                    <Value label={t360.fields.phone} value={teacher.personalInfo?.phone} dash={dash} />
                    <Value label={t360.fields.whatsapp} value={teacher.personalInfo?.whatsapp} dash={dash} />
                    <Value label={t360.fields.telegram} value={teacher.personalInfo?.telegram} dash={dash} />
                  </div>

                  {/* Full Admin Account Access Control, Lock & 1-Click Support Login Panel */}
                  <div className="mt-4 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/35 p-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <KeyRound size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                        <strong className="text-xs font-extrabold text-[var(--wn-heading)]">
                          {isRTL ? 'التحكم الكامل بحساب ودخول المعلّم' : 'Full Teacher Account & Login Control'}
                        </strong>
                      </div>
                      <button
                        type="button"
                        disabled={startingSupportLogin || teacher.user?.isActive === false}
                        onClick={handleEnterSupportSession}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[var(--wn-gold)] hover:bg-[var(--wn-gold-light)] text-[var(--wn-mark-obsidian)] text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {startingSupportLogin ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <LogIn size={14} aria-hidden="true" />}
                        <span>{isRTL ? 'الدخول كمعلم (معاينة ودعم)' : 'Login as Teacher (Support)'}</span>
                      </button>
                    </div>

                    {/* Account telemetry pills */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                      <div className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="block text-[var(--wn-text-secondary)] font-semibold">
                            {isRTL ? 'اسم المستخدم الحالي' : 'Current Username'}
                          </span>
                          <code dir="ltr" className="text-xs font-extrabold text-[var(--wn-heading)] truncate block">
                            {teacher.user?.username || (isRTL ? 'غير محدد' : 'Not set')}
                          </code>
                        </div>
                        {teacher.user?.username ? (
                          <button
                            type="button"
                            onClick={handleCopyCurrentUsername}
                            className="shrink-0 min-h-[28px] px-2 rounded-md border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] font-bold inline-flex items-center gap-1"
                          >
                            {copiedUsername ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                            <span>{isRTL ? 'نسخ' : 'Copy'}</span>
                          </button>
                        ) : null}
                      </div>

                      <div className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2">
                        <span className="block text-[var(--wn-text-secondary)] font-semibold">
                          {isRTL ? 'آخر تغيير لكلمة المرور' : 'Last Password Change'}
                        </span>
                        <strong className="text-xs text-[var(--wn-heading)] block truncate">
                          {teacher.user?.passwordChangedAt
                            ? `${new Date(teacher.user.passwordChangedAt).toLocaleString(intlLocale)} (${
                                teacher.user.passwordChangedBy === 'self'
                                  ? (isRTL ? 'المعلّم نفسه' : 'Teacher')
                                  : teacher.user.passwordChangedBy === 'reset'
                                    ? (isRTL ? 'استعادة بريدية' : 'Email Reset')
                                    : (isRTL ? 'الإدارة' : 'Admin')
                              })`
                            : (isRTL ? 'لم تتغير منذ الإنشاء' : 'Unchanged since creation')}
                        </strong>
                      </div>

                      <div className="rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="block text-[var(--wn-text-secondary)] font-semibold">
                            {isRTL ? 'صلاحية تغيير كلمة السر' : 'Password Change Lock'}
                          </span>
                          <strong className={`text-xs ${teacher.user?.passwordChangeLockedByAdmin ? 'text-[var(--wn-badge-emerald-text)]' : 'text-[var(--wn-heading)]'}`}>
                            {teacher.user?.passwordChangeLockedByAdmin
                              ? (isRTL ? 'مقفولة (بيد الإدارة فقط)' : 'Locked (Admin only)')
                              : (isRTL ? 'مفتوحة للمعلّم' : 'Allowed for teacher')}
                          </strong>
                        </div>
                        <button
                          type="button"
                          disabled={togglingPasswordLock}
                          onClick={handleTogglePasswordLock}
                          className={`shrink-0 min-h-[30px] px-2.5 rounded-lg border text-[11px] font-extrabold inline-flex items-center gap-1 disabled:opacity-60 ${
                            teacher.user?.passwordChangeLockedByAdmin
                              ? 'border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)]'
                              : 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                          }`}
                        >
                          {togglingPasswordLock
                            ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                            : teacher.user?.passwordChangeLockedByAdmin
                              ? <Unlock size={12} aria-hidden="true" />
                              : <Lock size={12} aria-hidden="true" />}
                          <span>{teacher.user?.passwordChangeLockedByAdmin ? (isRTL ? 'فتح' : 'Unlock') : (isRTL ? 'قفل' : 'Lock')}</span>
                        </button>
                      </div>
                    </div>

                    {/* Username + Optional Custom Password inputs */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{isRTL ? 'تعديل اسم المستخدم (يمكن تغييره وحده دون كلمة السر)' : 'Edit Username (optional, keeps password)'}</span>
                        <input
                          type="text"
                          dir="ltr"
                          value={usernameDraft}
                          onChange={(e) => setUsernameDraft(e.target.value.replace(/\s+/g, '.'))}
                          placeholder={teacher.user?.username || 'ahmed.mahmoud'}
                          className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg px-3 py-1.5 text-xs font-mono bg-[var(--wn-surface)] text-[var(--wn-text-primary)]"
                        />
                      </label>

                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{isRTL ? 'تعيين كلمة سر جديدة (اختياري — اتركها فارغة لعدم التغيير)' : 'Set Custom Password (optional — leave blank to keep)'}</span>
                        <div className="relative">
                          <input
                            type={showCustomPassword ? 'text' : 'password'}
                            dir="ltr"
                            value={customPasswordDraft}
                            onChange={(e) => setCustomPasswordDraft(e.target.value)}
                            placeholder={isRTL ? '8 أحرف على الأقل أو اتركها فارغة' : 'At least 8 chars or leave blank'}
                            className="w-full min-h-[40px] border border-[var(--wn-border)] rounded-lg ps-3 pe-10 py-1.5 text-xs font-mono bg-[var(--wn-surface)] text-[var(--wn-text-primary)]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowCustomPassword((v) => !v)}
                            aria-label={showCustomPassword ? (isRTL ? 'إخفاء كلمة السر' : 'Hide password') : (isRTL ? 'إظهار كلمة السر' : 'Show password')}
                            className="absolute inset-y-0 end-0 px-2.5 inline-flex items-center text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)]"
                          >
                            {showCustomPassword ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                          </button>
                        </div>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <label className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sendAfterAccountSave}
                          onChange={(e) => setSendAfterAccountSave(e.target.checked)}
                          className="w-4 h-4 accent-[var(--wn-emerald)]"
                        />
                        <span>{isRTL ? 'إرسال البيانات المحدّثة للمعلّم تلقائياً على واتساب والبريد' : 'Auto-send updated credentials via WhatsApp & Email'}</span>
                      </label>
                      {teacher.credentialsDispatch?.lastSentAt ? (
                        <span className="font-semibold text-[var(--wn-text-secondary)]">
                          {isRTL
                            ? `آخر إرسال: ${new Date(teacher.credentialsDispatch.lastSentAt).toLocaleString(intlLocale)} (${teacher.credentialsDispatch.sendCount || 1} مرة)`
                            : `Last sent: ${new Date(teacher.credentialsDispatch.lastSentAt).toLocaleString(intlLocale)} (${teacher.credentialsDispatch.sendCount || 1}x)`}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={dispatchingCreds}
                        onClick={() => handleSaveAccountAccess({
                          passwordAction: customPasswordDraft.trim() ? 'custom' : 'keep',
                          sendCredentials: sendAfterAccountSave,
                        })}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        {dispatchingCreds ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
                        <span>
                          {customPasswordDraft.trim()
                            ? (isRTL ? 'حفظ اسم المستخدم وكلمة السر الجديدة' : 'Save Username & Custom Password')
                            : (isRTL ? 'حفظ اسم المستخدم فقط (دون تغيير كلمة السر)' : 'Save Username Only')}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={dispatchingCreds}
                        onClick={() => handleSaveAccountAccess({
                          passwordAction: 'generate',
                          sendCredentials: true,
                        })}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] hover:bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                      >
                        <Send size={14} aria-hidden="true" />
                        <span>{isRTL ? 'توليد كلمة سر تلقائية وإرسالها الآن' : 'Auto-Generate Password & Send'}</span>
                      </button>
                    </div>
                  </div>
                </section>

                <section id="review-academic-info" className="wn-admin-dossier__section">
                  <div className="wn-admin-dossier__section-title"><GraduationCap size={18} aria-hidden="true" /><h3>{t360.sections.academic}</h3></div>
                  <div className="wn-admin-dossier__grid">
                    <Value label={t360.fields.university} value={teacher.academicInfo?.university} dash={dash} />
                    <Value label={t360.fields.faculty} value={teacher.academicInfo?.faculty} dash={dash} />
                    <Value label={t360.fields.graduationYear} value={teacher.academicInfo?.graduationYear} dash={dash} />
                    <Value label={t360.fields.specialization} value={teacher.academicInfo?.specialization} dash={dash} />
                    <Value label={t360.fields.qualification} value={teacher.academicInfo?.qualification} dash={dash} />
                    <Value label={t360.fields.teachingExperience} value={teacher.quranInfo?.teachingExperience} dash={dash} />
                    <Value label={t360.fields.memorizedParts} value={teacher.quranInfo?.memorizedParts} dash={dash} />
                    <Value label={t360.fields.numberOfIjazat} value={teacher.quranInfo?.numberOfIjazat} dash={dash} />
                    <Value label={t360.fields.ijazaType} value={teacher.quranInfo?.ijazaType} dash={dash} />
                    <Value label={t360.fields.sheikhName} value={teacher.quranInfo?.sheikhName} dash={dash} />
                    <Value label={t360.fields.sanad} value={teacher.quranInfo?.sanad} dash={dash} />
                    <Value label={t360.fields.specializations} value={specializations} dash={dash} />
                    <Value label={t360.fields.languages} value={(teacher.languages || []).join('، ')} dash={dash} />
                  </div>
                </section>
              </>
            )}

            {showSection('circles') && (
              <section className="wn-admin-dossier__section">
                <div className="wn-admin-dossier__section-title">
                  <Users size={18} aria-hidden="true" />
                  <h3>{isRTL ? 'الحلقات المسندة والطلاب والجدول الأسبوعي' : 'Assigned Circles, Students & Schedule'}</h3>
                </div>
                {circles.length === 0 ? (
                  <p className="wn-admin-dossier__empty">
                    {isRTL ? 'لا توجد حلقات نشطة مسندة لهذا المعلم حالياً.' : 'No active circles assigned to this teacher.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                    {circles.map((circle) => (
                      <div key={circle._id} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-sm text-[var(--wn-heading)]">{circle.name}</strong>
                          <span className="px-2 py-0.5 rounded-full bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] font-bold border border-[var(--wn-border-mint)]">
                            {circle.studentCount}/{circle.capacity} {isRTL ? 'طلاب' : 'students'}
                          </span>
                        </div>
                        <p className="text-[var(--wn-text-secondary)]">
                          {circle.planKey || dash} · {circle.status}
                          {Array.isArray(circle.schedule) && circle.schedule.length
                            ? ` · ${circle.schedule.map((s) => `${s.day} ${s.startTime}–${s.endTime}`).join('، ')}`
                            : ''}
                        </p>
                        {(circle.students || []).length > 0 ? (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {circle.students.map((st) => (
                              <button
                                key={st._id}
                                type="button"
                                onClick={() => onOpenStudent?.(st._id)}
                                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-heading)] font-semibold hover:border-[var(--wn-emerald)]"
                              >
                                {st.name}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}

                {assignedStudents.length > 0 && (
                  <div className="pt-3 border-t border-[var(--wn-border)] space-y-2">
                    <strong className="block text-xs text-[var(--wn-heading)]">
                      {isRTL ? `اشتراكات الطلاب المرتبطة بالمعلم (${assignedStudents.length}):` : `Linked Student Subscriptions (${assignedStudents.length}):`}
                    </strong>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                      {assignedStudents.slice(0, 18).map((item) => (
                        <button
                          key={item.subscriptionId}
                          type="button"
                          onClick={() => item.student?._id && onOpenStudent?.(item.student._id)}
                          className="min-h-[44px] text-start rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 flex items-center justify-between gap-2 hover:border-[var(--wn-emerald)]"
                        >
                          <span className="font-semibold text-[var(--wn-heading)] truncate">{item.student?.name || dash}</span>
                          <span className="text-[var(--wn-emerald)] font-bold shrink-0">{item.sessionsRemaining}/{item.sessionCount}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {showSection('media') && (
              <>
                <section className="wn-admin-dossier__section">
                  <div className="wn-admin-dossier__section-title justify-between flex-wrap">
                    <div className="inline-flex items-center gap-2">
                      <Video size={18} aria-hidden="true" />
                      <h3>{t360.sections.media}</h3>
                    </div>
                    <span className="text-xs text-[var(--wn-text-secondary)]">
                      {isRTL ? 'يمكنك المعاينة أو رفع/استبدال الملفات مباشرة بالنيابة عن المعلم' : 'Preview or upload/replace media directly on behalf of the teacher'}
                    </span>
                  </div>
                  <div className="wn-admin-dossier__asset-grid">
                    {mediaItems.map(({ key, label, icon: Icon, accept }) => {
                      const uploadState = uploadingAssets[key];
                      const isUploadingThis = Boolean(uploadState);
                      const isImageField = key === 'profilePhoto';
                      return (
                        <div
                          key={key}
                          tabIndex={isImageField ? 0 : undefined}
                          onPaste={isImageField ? (e) => void handleCardPasteAsset(e, key, 'teacher-public') : undefined}
                          className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 flex flex-col justify-between gap-2 focus:border-[var(--wn-emerald)] outline-none"
                        >
                          <button
                            type="button"
                            disabled={!teacher.media?.[key]}
                            onClick={() => showAsset('media', key, label)}
                            className="min-h-[48px] text-start flex items-center gap-2.5 disabled:opacity-55"
                          >
                            <Icon size={18} aria-hidden="true" />
                            <span>
                              <strong className="block text-sm text-[var(--wn-heading)]">{label}</strong>
                              <small className="text-xs text-[var(--wn-text-secondary)]">
                                {teacher.media?.[key] ? t360.mediaItems.openForReview : t360.mediaItems.unavailable}
                              </small>
                            </span>
                          </button>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isImageField ? (
                              <button
                                type="button"
                                disabled={isUploadingThis}
                                onClick={() => void handlePasteAssetButton(key, 'teacher-public')}
                                className="min-h-[44px] flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--wn-emerald-hover)] disabled:opacity-55"
                              >
                                {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={14} aria-hidden="true" />}
                                <span>{isUploadingThis ? `${uploadState?.percent || 0}%` : (isRTL ? 'لصق صورة' : 'Paste')}</span>
                              </button>
                            ) : null}
                            <label className="min-h-[44px] flex-1 px-3 py-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center justify-center gap-1.5 cursor-pointer hover:border-[var(--wn-emerald)]">
                              {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
                              <span>
                                {isUploadingThis
                                  ? (isRTL ? `جارٍ الرفع ${uploadState?.percent || 0}%` : `Uploading ${uploadState?.percent || 0}%`)
                                  : teacher.media?.[key]
                                    ? (isRTL ? 'استبدال الملف' : 'Replace File')
                                    : (isRTL ? 'رفع الملف الآن' : 'Upload Now')}
                              </span>
                              <input
                                type="file"
                                accept={accept}
                                disabled={isUploadingThis}
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (file) handleAdminUploadAsset(key, 'teacher-public', file);
                                }}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                    {Array.from({ length: teacher.media?.additionalVideosCount || 0 }).map((_, index) => {
                      const label = formatMsg(t360.mediaItems.additionalVideo, { n: index + 1 });
                      return (
                        <button key={`video-${index}`} type="button" onClick={() => showAsset('media', 'additionalVideos', label, index)}>
                          <Video size={18} aria-hidden="true" />
                          <span><strong>{label}</strong><small>{t360.mediaItems.openForReview}</small></span>
                        </button>
                      );
                    })}
                    {Array.from({ length: teacher.media?.audioRecordingsCount || 0 }).map((_, index) => {
                      const label = formatMsg(t360.mediaItems.audioRecording, { n: index + 1 });
                      return (
                        <button key={`audio-${index}`} type="button" onClick={() => showAsset('media', 'audioRecordings', label, index)}>
                          <Headphones size={18} aria-hidden="true" />
                          <span><strong>{label}</strong><small>{t360.mediaItems.openForReview}</small></span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="wn-admin-dossier__section">
                  <div className="wn-admin-dossier__section-title"><IdCard size={18} aria-hidden="true" /><h3>{t360.sections.documents}</h3></div>
                  <p className="wn-admin-dossier__privacy">
                    <ShieldCheck size={15} aria-hidden="true" />
                    {t360.docItems.privacyNotice}
                  </p>
                  <div className="wn-admin-dossier__asset-grid">
                    {DOC_UPLOAD_KEYS.map(({ key, tKey }) => {
                      const hasDoc = Boolean(teacher.documents?.[key]);
                      const label = t360.docItems[tKey];
                      const uploadState = uploadingAssets[key];
                      const isUploadingThis = Boolean(uploadState);
                      const DocIcon = key === 'graduationCertificate' ? FileText : IdCard;
                      return (
                        <div
                          key={key}
                          tabIndex={0}
                          onPaste={(e) => void handleCardPasteAsset(e, key, 'teacher-private')}
                          className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 flex flex-col justify-between gap-2 focus:border-[var(--wn-emerald)] outline-none"
                        >
                          <button
                            type="button"
                            disabled={!hasDoc}
                            onClick={() => showAsset('document', key, label)}
                            className="min-h-[48px] text-start flex items-center gap-2.5 disabled:opacity-55"
                          >
                            <DocIcon size={18} aria-hidden="true" />
                            <span>
                              <strong className="block text-sm text-[var(--wn-heading)]">{label}</strong>
                              <small className="text-xs text-[var(--wn-text-secondary)]">
                                {hasDoc ? t360.docItems.open : t360.docItems.unavailable}
                              </small>
                            </span>
                          </button>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isUploadingThis}
                              onClick={() => void handlePasteAssetButton(key, 'teacher-private')}
                              className="min-h-[44px] flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--wn-emerald-hover)] disabled:opacity-55"
                            >
                              {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={14} aria-hidden="true" />}
                              <span>{isUploadingThis ? `${uploadState?.percent || 0}%` : (isRTL ? 'لصق صورة' : 'Paste')}</span>
                            </button>
                            <label className="min-h-[44px] flex-1 px-3 py-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center justify-center gap-1.5 cursor-pointer hover:border-[var(--wn-emerald)]">
                              {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
                              <span>
                                {isUploadingThis
                                  ? (isRTL ? `جارٍ الرفع ${uploadState?.percent || 0}%` : `Uploading ${uploadState?.percent || 0}%`)
                                  : hasDoc
                                    ? (isRTL ? 'استبدال' : 'Replace')
                                    : (isRTL ? 'رفع ملف' : 'Upload')}
                              </span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,application/pdf"
                                disabled={isUploadingThis}
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (file) handleAdminUploadAsset(key, 'teacher-private', file);
                                }}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                    {[
                      {
                        key: 'tajweedCertificates',
                        label: isRTL ? 'شهادات التجويد (إضافة / لصق)' : 'Tajweed Certificates (Add / Paste)',
                        count: teacher.documents?.tajweedCertificatesCount || 0,
                      },
                      {
                        key: 'ijazat',
                        label: isRTL ? 'صور الإجازات (إضافة / لصق)' : 'Ijazah Certificates (Add / Paste)',
                        count: teacher.documents?.ijazatCount || 0,
                      },
                    ].map(({ key, label, count }) => {
                      const uploadState = uploadingAssets[key];
                      const isUploadingThis = Boolean(uploadState);
                      return (
                        <div
                          key={`upload-${key}`}
                          tabIndex={0}
                          onPaste={(e) => void handleCardPasteAsset(e, key, 'teacher-private', { autoApproveChecklist: true })}
                          className="rounded-xl border border-dashed border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-3 flex flex-col justify-between gap-2 focus:border-[var(--wn-emerald)] outline-none"
                        >
                          <div className="min-h-[48px] text-start flex items-center gap-2.5">
                            <FileText size={18} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                            <span>
                              <strong className="block text-sm text-[var(--wn-heading)]">{label}</strong>
                              <small className="text-xs text-[var(--wn-text-secondary)]">
                                {isRTL ? `المرفوع حالياً: ${count} ملف` : `Uploaded: ${count} file(s)`}
                              </small>
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isUploadingThis}
                              onClick={() => void handlePasteAssetButton(key, 'teacher-private', { autoApproveChecklist: true })}
                              className="min-h-[44px] flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 hover:bg-[var(--wn-emerald-hover)] disabled:opacity-55"
                            >
                              {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={14} aria-hidden="true" />}
                              <span>{isUploadingThis ? `${uploadState?.percent || 0}%` : (isRTL ? 'لصق صورة' : 'Paste')}</span>
                            </button>
                            <label className="min-h-[44px] flex-1 px-3 py-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center justify-center gap-1.5 cursor-pointer hover:border-[var(--wn-emerald)]">
                              {isUploadingThis ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
                              <span>{isUploadingThis ? (isRTL ? `جارٍ الرفع ${uploadState?.percent || 0}%` : `Uploading ${uploadState?.percent || 0}%`) : (isRTL ? 'رفع ملف' : 'Upload')}</span>
                              <input
                                type="file"
                                multiple
                                accept="image/jpeg,image/png,application/pdf"
                                disabled={isUploadingThis}
                                onChange={(e) => {
                                  const picked = Array.from(e.target.files || []);
                                  e.target.value = '';
                                  if (picked.length > 0) void handleAdminUploadAsset(key, 'teacher-private', picked, { autoApproveChecklist: true });
                                }}
                                className="sr-only"
                              />
                            </label>
                          </div>
                        </div>
                      );
                    })}
                    {Array.from({ length: teacher.documents?.tajweedCertificatesCount || 0 }).map((_, index) => {
                      const label = formatMsg(t360.docItems.tajweedCert, { n: index + 1 });
                      return (
                        <button key={`tajweed-${index}`} type="button" onClick={() => showAsset('document', 'tajweedCertificates', label, index)}>
                          <FileText size={18} aria-hidden="true" /><span><strong>{label}</strong><small>{t360.docItems.open}</small></span>
                        </button>
                      );
                    })}
                    {Array.from({ length: teacher.documents?.ijazatCount || 0 }).map((_, index) => {
                      const label = formatMsg(t360.docItems.ijaza, { n: index + 1 });
                      return (
                        <button key={`ijaza-${index}`} type="button" onClick={() => showAsset('document', 'ijazat', label, index)}>
                          <FileText size={18} aria-hidden="true" /><span><strong>{label}</strong><small>{t360.docItems.open}</small></span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </>
            )}

            {showSection('portfolio') && teacher?._id && (
              <AdminTeacherPortfolioStudio
                teacher={teacher}
                onTeacherMutated={onRefreshDossier}
              />
            )}

            {showSection('wallet') && (
              <section className="wn-admin-dossier__section">
                <div className="wn-admin-dossier__section-title">
                  <Wallet size={18} aria-hidden="true" />
                  <h3>{isRTL ? 'المحفظة المالية وسجل التسويات' : 'Financial Wallet & Recent Ledger'}</h3>
                </div>
                <div className="wn-admin-dossier__grid mb-4">
                  <Value label={isRTL ? 'إجمالي الأرباح المحققة' : 'Total Earned'} value={`${Number(walletSummary.earnings?.totalEarned || 0)} EGP`} dash={dash} />
                  <Value label={isRTL ? 'الرصيد المتاح للسحب' : 'Pending Payout'} value={`${Number(walletSummary.earnings?.pendingPayout || 0)} EGP`} dash={dash} />
                  <Value label={isRTL ? 'المبالغ المسحوبة' : 'Withdrawn'} value={`${Number(walletSummary.earnings?.withdrawn || 0)} EGP`} dash={dash} />
                </div>
                {(walletSummary.recentLedger || []).length > 0 ? (
                  <div className="wn-admin-360-table">
                    {walletSummary.recentLedger.map((entry) => (
                      <div key={entry._id}>
                        <span>
                          <strong>{entry.type}</strong>
                          <small>{entry.description || dash}</small>
                        </span>
                        <span>
                          <strong>{(Number(entry.amountMinor || 0) / 100).toFixed(2)} {entry.currency || 'EGP'}</strong>
                          <small>{entry.status || 'settled'}</small>
                        </span>
                        <small>{entry.createdAt ? new Date(entry.createdAt).toLocaleString(intlLocale) : dash}</small>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="wn-admin-dossier__empty">
                    {isRTL ? 'لا توجد حركات دفتر أستاذ مسجلة لهذا المعلم بعد.' : 'No ledger transactions recorded yet.'}
                  </p>
                )}
              </section>
            )}

            {showSection('settings') && (
              <section className="wn-admin-dossier__section">
                <div className="wn-admin-dossier__section-title justify-between flex-wrap">
                  <div className="inline-flex items-center gap-2">
                    <Clock3 size={18} aria-hidden="true" />
                    <h3>{t360.sections.activity}</h3>
                  </div>
                  {onUpdateAdminSettings ? (
                    <button
                      type="button"
                      onClick={() => setShowSettingsEditor((v) => !v)}
                      className="min-h-[44px] px-3.5 py-1.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1.5"
                    >
                      <Edit3 size={14} aria-hidden="true" />
                      <span>{showSettingsEditor ? (isRTL ? 'طي نموذج التعديل الشامل' : 'Collapse Full Editor') : ef.title}</span>
                    </button>
                  ) : null}
                </div>
                <div className="wn-admin-dossier__grid">
                  <Value label={t360.fields.totalSessions} value={dossier.activity?.totalSessions || 0} dash={dash} />
                  <Value label={t360.fields.completedSessions} value={dossier.activity?.completedSessions || 0} dash={dash} />
                  <Value label={t360.fields.acceptedSessions} value={dossier.activity?.acceptedSessions || 0} dash={dash} />
                  <Value label={t360.fields.distinctStudents} value={dossier.activity?.distinctStudents || 0} dash={dash} />
                  <Value label={t360.fields.avgRating} value={teacher.rating?.average || 0} dash={dash} />
                  <Value label={t360.fields.ratingsCount} value={teacher.rating?.count || 0} dash={dash} />
                </div>
                {onUpdateAdminSettings && (showSettingsEditor || activeTab === 'settings') ? (
                  <div className="mt-5 pt-5 border-t border-[var(--wn-border)] space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-[var(--wn-heading)]">{ef.title}</h4>
                        <p className="text-xs text-[var(--wn-text-secondary)]">{ef.desc}</p>
                      </div>
                      {onDeleteTeacher ? (
                        <button
                          type="button"
                          onClick={() => onDeleteTeacher(teacher._id, teacher.personalInfo?.fullName || teacher.user?.name || t360.titleFallback)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] border border-[var(--wn-status-danger-border)]"
                        >
                          <Trash2 size={14} aria-hidden="true" /> {ef.deleteBtn}
                        </button>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.fullName}</span>
                        <input type="text" value={editForm.fullName} onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{isRTL ? 'اسم المستخدم' : 'Username'}</span>
                        <input type="text" dir="ltr" value={editForm.username} onChange={(e) => setEditForm((p) => ({ ...p, username: e.target.value.replace(/\s+/g, '.') }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm font-mono bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.email}</span>
                        <input type="email" value={editForm.email} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.phone}</span>
                        <input type="text" value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.whatsapp}</span>
                        <input type="text" value={editForm.whatsapp} onChange={(e) => setEditForm((p) => ({ ...p, whatsapp: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.telegram}</span>
                        <input type="text" value={editForm.telegram} onChange={(e) => setEditForm((p) => ({ ...p, telegram: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.age}</span>
                        <input type="number" min="18" max="80" value={editForm.age} onChange={(e) => setEditForm((p) => ({ ...p, age: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.gender}</span>
                        <select value={editForm.gender} onChange={(e) => setEditForm((p) => ({ ...p, gender: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]">
                          <option value="male">{ef.genderMale}</option>
                          <option value="female">{ef.genderFemale}</option>
                        </select>
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.newPassword}</span>
                        <input type="password" placeholder={ef.newPasswordPlaceholder} value={editForm.newPassword} onChange={(e) => setEditForm((p) => ({ ...p, newPassword: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.country}</span>
                        <input type="text" value={editForm.country} onChange={(e) => setEditForm((p) => ({ ...p, country: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.city}</span>
                        <input type="text" value={editForm.city} onChange={(e) => setEditForm((p) => ({ ...p, city: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.address}</span>
                        <input type="text" value={editForm.address} onChange={(e) => setEditForm((p) => ({ ...p, address: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.university}</span>
                        <input type="text" value={editForm.university} onChange={(e) => setEditForm((p) => ({ ...p, university: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.faculty}</span>
                        <input type="text" value={editForm.faculty} onChange={(e) => setEditForm((p) => ({ ...p, faculty: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.graduationYear}</span>
                        <input type="number" min="1970" max="2030" value={editForm.graduationYear} onChange={(e) => setEditForm((p) => ({ ...p, graduationYear: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.academicSpec}</span>
                        <input type="text" value={editForm.specialization} onChange={(e) => setEditForm((p) => ({ ...p, specialization: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.qualification}</span>
                        <input type="text" value={editForm.qualification} onChange={(e) => setEditForm((p) => ({ ...p, qualification: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.memorizedParts}</span>
                        <input type="number" min="0" max="30" value={editForm.memorizedParts} onChange={(e) => setEditForm((p) => ({ ...p, memorizedParts: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.teachingExperience}</span>
                        <input type="number" min="0" max="60" value={editForm.teachingExperience} onChange={(e) => setEditForm((p) => ({ ...p, teachingExperience: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.numberOfIjazat}</span>
                        <input type="number" min="0" max="30" value={editForm.numberOfIjazat} onChange={(e) => setEditForm((p) => ({ ...p, numberOfIjazat: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.ijazaType}</span>
                        <input type="text" value={editForm.ijazaType} onChange={(e) => setEditForm((p) => ({ ...p, ijazaType: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.sheikhName}</span>
                        <input type="text" value={editForm.sheikhName} onChange={(e) => setEditForm((p) => ({ ...p, sheikhName: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.sanad}</span>
                        <textarea rows={2} value={editForm.sanad} onChange={(e) => setEditForm((p) => ({ ...p, sanad: e.target.value }))} className="w-full border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.bio}</span>
                        <textarea rows={2} value={editForm.bio} onChange={(e) => setEditForm((p) => ({ ...p, bio: e.target.value }))} className="w-full border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <span className="block text-xs font-bold text-[var(--wn-heading)]">{ef.specializationsLabel}</span>
                        <div className="flex flex-wrap gap-2">
                          {specializationOptions.map((opt) => {
                            const active = (editForm.specializations || []).includes(opt.key);
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleArrayValue('specializations', opt.key)}
                                className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                                  active
                                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <span className="block text-xs font-bold text-[var(--wn-heading)]">{ef.languagesLabel}</span>
                        <div className="flex flex-wrap gap-2">
                          {LANGUAGE_OPTIONS.map((opt) => {
                            const active = (editForm.languages || []).includes(opt.key);
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                aria-pressed={active}
                                onClick={() => toggleArrayValue('languages', opt.key)}
                                className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                                  active
                                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border-[var(--wn-border)]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end bg-[var(--wn-surface-soft)] p-3 rounded-xl border border-[var(--wn-border)]">
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.hourlyRate}</span>
                        <input type="number" min="10" max="2000" value={editForm.hourlyRate} onChange={(e) => setEditForm((p) => ({ ...p, hourlyRate: e.target.value }))} className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]" />
                      </label>
                      <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                        <span>{ef.status}</span>
                        <select
                          value={editForm.status}
                          onChange={(e) => {
                            const nextStatus = e.target.value;
                            setEditForm((p) => ({ ...p, status: nextStatus, isVerified: nextStatus === 'approved' }));
                          }}
                          className="w-full min-h-[44px] border border-[var(--wn-border)] rounded-lg px-3 py-2 text-sm bg-[var(--wn-surface)] text-[var(--wn-text-primary)]"
                        >
                          <option value="approved">{ef.statuses.approved}</option>
                          <option value="pending">{ef.statuses.pending}</option>
                          <option value="under-review">{ef.statuses.underReview}</option>
                          <option value="suspended">{ef.statuses.suspended}</option>
                          <option value="rejected">{ef.statuses.rejected}</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-2 text-xs font-bold text-[var(--wn-heading)] py-2 cursor-pointer min-h-11">
                        <input type="checkbox" checked={editForm.isPublic} onChange={(e) => setEditForm((p) => ({ ...p, isPublic: e.target.checked }))} className="w-4 h-4 accent-[var(--wn-emerald)]" />
                        <span>{dir === 'rtl' ? 'ظاهر للعام (في صفحة المعلمين والموقع)' : 'Visible to the public (directory & profile)'}</span>
                      </label>
                      <label className="flex items-center gap-2 text-xs font-bold text-[var(--wn-heading)] py-2 cursor-pointer min-h-[44px]">
                        <input type="checkbox" checked={editForm.isFeatured} onChange={(e) => setEditForm((p) => ({ ...p, isFeatured: e.target.checked }))} className="w-4 h-4 accent-[var(--wn-emerald)]" />
                        <span>{ef.isFeatured}</span>
                      </label>
                      <label className="flex items-center gap-2 text-xs font-bold text-[var(--wn-heading)] py-2 cursor-pointer min-h-[44px]">
                        <input type="checkbox" checked={editForm.isActive} onChange={(e) => setEditForm((p) => ({ ...p, isActive: e.target.checked }))} className="w-4 h-4 accent-[var(--wn-emerald)]" />
                        <span>{ef.isActive}</span>
                      </label>
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={saveAdminSettings}
                        className="wn-btn wn-btn--primary min-h-[44px] text-xs py-2.5 inline-flex items-center justify-center gap-1.5"
                      >
                        {savingSettings ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
                        {savingSettings ? ef.savingBtn : ef.saveBtn}
                      </button>
                    </div>
                  </div>
                ) : null}
              </section>
            )}

            {showSection('audit') && (
              <section className="wn-admin-dossier__section">
                <div className="wn-admin-dossier__section-title"><History size={18} aria-hidden="true" /><h3>{t360.sections.audit}</h3></div>
                {(dossier.audit || []).length === 0 ? (
                  <p className="wn-admin-dossier__empty">{t360.auditEmpty}</p>
                ) : (
                  <div className="wn-admin-audit-list">
                    {(dossier.audit || []).map((entry) => (
                      <div key={entry._id}>
                        <span><strong>{entry.actor?.name || t360.actorFallback}</strong><small>{new Date(entry.createdAt).toLocaleString(intlLocale)}</small></span>
                        <span><strong>{entry.action}</strong>{entry.reason ? <small>{entry.reason}</small> : null}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {!approved ? <footer className="wn-admin-dossier__footer">
              <button type="button" disabled={submittingAction} onClick={() => finalDecision('reject')} className="is-reject">
                {t360.footer.reject}
              </button>
              <button type="button" disabled={submittingAction} onClick={() => finalDecision('request-changes')} className="is-change">
                {t360.footer.requestChanges}
              </button>
              <button
                type="button"
                onClick={() => finalDecision('approve')}
                disabled={submittingAction}
                className="is-approve"
              >
                {submittingAction ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />}
                {gate?.approvalReady
                  ? t360.footer.approveFinal
                  : (isRTL ? 'اعتماد وتفعيل فوري (صلاحية الإدارة)' : 'Approve Now (Admin Override)')}
              </button>
            </footer> : null}
          </div>
        )}
      </div>

      {selectedAsset && (
        <TeacherAssetViewer
          teacherId={teacher._id}
          asset={selectedAsset}
          onClose={() => setSelectedAsset(null)}
          loader={
            selectedAsset.category === 'document'
              ? onOpenDocument
              : selectedAsset.category === 'profile-change'
                ? onOpenProfileChangeMedia
                : selectedAsset.category === 'profile-change-ijazah'
                  ? async (id, _kind, idx) => {
                      const response = await api.request(
                        `/api/teachers/admin/${id}/profile-change/ijazah-cert/${idx}?reason=profile-change-review`,
                        { auth: true, json: false, method: 'GET' }
                      );
                      return response.blob();
                    }
                  : onOpenMedia
          }
        />
      )}

      <Modal
        isOpen={Boolean(promptModal)}
        onClose={() => { if (!submittingAction) setPromptModal(null); }}
        title={promptModal?.title || ''}
        disableClose={submittingAction}
      >
        {promptModal ? (
          <DossierPromptContent
            label={promptModal.label}
            value={promptValue}
            onChange={setPromptValue}
            placeholder={t360.modals.promptPlaceholder}
            cancelText={t360.modals.cancel}
            confirmText={promptModal.confirmText || t360.modals.confirm}
            isDanger={promptModal.isDanger || purgingAssets}
            submitting={submittingAction || purgingAssets}
            onClose={() => setPromptModal(null)}
            onConfirm={() => promptModal.onConfirm(promptValue)}
          />
        ) : null}
      </Modal>

      <Modal
        isOpen={Boolean(confirmModal)}
        onClose={() => { if (!submittingAction && !purgingAssets) setConfirmModal(null); }}
        title={confirmModal?.title || ''}
        disableClose={submittingAction || purgingAssets}
      >
        {confirmModal ? (
          <div className="space-y-4 text-sm text-[var(--wn-text-secondary)]">
            <p>{confirmModal.message}</p>
            <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
              <button
                type="button"
                disabled={submittingAction || purgingAssets}
                onClick={() => setConfirmModal(null)}
                className="min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-secondary)] border border-[var(--wn-border)] rounded-lg disabled:opacity-50"
              >
                {t360.modals.cancel}
              </button>
              <button
                type="button"
                disabled={submittingAction || purgingAssets}
                onClick={confirmModal.onConfirm}
                className="min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-inverse)] font-medium rounded-lg bg-[var(--wn-emerald)] inline-flex items-center gap-2 disabled:opacity-50"
              >
                {(submittingAction || purgingAssets) ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
                {confirmModal.confirmText || t360.modals.confirm}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
      <TeacherCredentialsHandoffModal
        open={Boolean(credsHandoff)}
        onClose={() => setCredsHandoff(null)}
        teacherId={credsHandoff?.teacherId}
        credentialsCard={credsHandoff?.credentialsCard}
        delivery={credsHandoff?.delivery}
        gate={credsHandoff?.gate || gate}
        onTeacherApproved={async () => {
          if (teacher?._id) await onRefreshDossier?.(teacher._id);
        }}
      />
    </div>
  );
}

function DossierPromptContent({
  label,
  value,
  onChange,
  placeholder,
  cancelText,
  confirmText,
  isDanger,
  submitting,
  onClose,
  onConfirm,
}) {
  const textareaId = useId();
  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={textareaId} className="block text-xs font-semibold text-[var(--wn-heading)] mb-1">
          {label}
        </label>
        <textarea
          id={textareaId}
          rows={4}
          value={value}
          disabled={submitting}
          onChange={(e) => onChange(e.target.value)}
          className="w-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] rounded-lg p-2.5 text-sm"
          placeholder={placeholder}
        />
      </div>
      <div className="flex justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          className="min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-secondary)] border border-[var(--wn-border)] rounded-lg disabled:opacity-50"
        >
          {cancelText}
        </button>
        <button
          type="button"
          disabled={!value.trim() || submitting}
          onClick={onConfirm}
          className={`min-h-[44px] px-4 py-2 text-sm text-[var(--wn-text-inverse)] font-medium rounded-lg inline-flex items-center gap-2 disabled:opacity-50 ${
            isDanger ? 'bg-[var(--wn-danger)]' : 'bg-[var(--wn-emerald)]'
          }`}
        >
          {submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : null}
          {confirmText}
        </button>
      </div>
    </div>
  );
}
