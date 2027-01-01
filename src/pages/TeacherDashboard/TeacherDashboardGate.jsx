import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  GraduationCap,
  Loader2,
  Mic,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useRequireAuth } from '../../hooks/useRequireAuth';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import { localizedPath } from '../../lib/locale';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';
import { extractImagesFromClipboardEvent, formatShortBytes } from '../../lib/clipboardImage';
import Skeleton from '../../components/shared/Skeleton';
import TeacherDashboard from './index';
import VoiceTeleprompterModal from './VoiceTeleprompterModal';

const ASSET_SLOT_CONFIG = [
  {
    checklistKey: 'recitation-video',
    field: 'recitationVideo',
    purpose: 'teacher-public',
    accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov',
    arLabel: 'فيديو التلاوة / موشن جرافيك التلاوة',
    enLabel: 'Recitation / Motion-Graphic Video',
    multiple: false,
    allowPaste: false,
  },
  {
    checklistKey: 'profile-photo',
    field: 'profilePhoto',
    purpose: 'teacher-public',
    accept: 'image/jpeg,image/png',
    arLabel: 'الصورة الشخصية (أو لصق Ctrl+V)',
    enLabel: 'Profile Photo',
    multiple: false,
    allowPaste: true,
    hideForFemale: true,
  },
  {
    checklistKey: 'introduction-video',
    field: 'introductionVideo',
    purpose: 'teacher-public',
    accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov',
    arLabel: 'فيديو تعريفي (اختياري — موشن جرافيك للمعلّمات)',
    enLabel: 'Intro Video (optional)',
    multiple: false,
    allowPaste: false,
  },
  {
    checklistKey: 'teaching-method-video',
    field: 'teachingMethodVideo',
    purpose: 'teacher-public',
    accept: 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov',
    arLabel: 'فيديو أسلوب التدريس (اختياري)',
    enLabel: 'Teaching Method Video (optional)',
    multiple: false,
    allowPaste: false,
  },
  {
    checklistKey: 'id-card-front',
    field: 'idCardFront',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    arLabel: 'وجه بطاقة الهوية (خاص للإدارة)',
    enLabel: 'ID Card Front (Private)',
    multiple: false,
    allowPaste: true,
  },
  {
    checklistKey: 'id-card-back',
    field: 'idCardBack',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    arLabel: 'ظهر بطاقة الهوية (خاص للإدارة)',
    enLabel: 'ID Card Back (Private)',
    multiple: false,
    allowPaste: true,
  },
  {
    checklistKey: 'graduation-certificate',
    field: 'graduationCertificate',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    arLabel: 'شهادة التخرج',
    enLabel: 'Graduation Certificate',
    multiple: false,
    allowPaste: true,
  },
  {
    checklistKey: 'tajweed-certificates',
    field: 'tajweedCertificates',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    arLabel: 'شهادات التجويد (متعدد)',
    enLabel: 'Tajweed Certificates (Multiple)',
    multiple: true,
    allowPaste: true,
  },
  {
    checklistKey: 'ijazat',
    field: 'ijazat',
    purpose: 'teacher-private',
    accept: 'image/jpeg,image/png,application/pdf',
    arLabel: 'صور الإجازات والسند (متعدد)',
    enLabel: 'Ijazah Certificates (Multiple)',
    multiple: true,
    allowPaste: true,
  },
];

function parseTrainingLinkInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const embeddedUrl = text.match(/(?:https?:\/\/|wahywanamaateacher:\/\/)\S+/i);
  const clean = embeddedUrl ? embeddedUrl[0].replace(/[).,،؛!?]+$/, '') : text;
  try {
    const normalized = clean.replace(/^wahywanamaateacher:\/\//i, 'https://wahywanamaa.com/');
    const asUrl = normalized.startsWith('http://') || normalized.startsWith('https://')
      ? new URL(normalized)
      : new URL(normalized.startsWith('/') ? `https://wahywanamaa.com${normalized}` : `https://wahywanamaa.com/${normalized}`);
    const match = asUrl.pathname.match(/\/live\/(training_[a-zA-Z0-9_-]+)/);
    if (match) {
      const invite = asUrl.searchParams.get('invite') || '';
      return { roomId: match[1], invite };
    }
  } catch {
    // fallback regex
  }
  const direct = clean.match(/\b(training_[a-zA-Z0-9_-]+)\b/);
  if (direct) return { roomId: direct[1], invite: '' };
  return null;
}

export default function TeacherDashboardGate() {
  const { user, ready, logout } = useRequireAuth(['teacher']);
  const { locale, dir, isRTL, t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const isAr = locale === 'ar';

  const [trainingLink, setTrainingLink] = useState('');
  const [trainingLinkErr, setTrainingLinkErr] = useState('');

  const [appData, setAppData] = useState(null);
  const [appLoading, setAppLoading] = useState(false);
  const [selectedUploads, setSelectedUploads] = useState({});
  const [showOptionalSlots, setShowOptionalSlots] = useState(false);
  const [submittingFix, setSubmittingFix] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [fixBanner, setFixBanner] = useState('');
  const [fixError, setFixError] = useState('');
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);

  const gateCopy = t?.teacherPortal?.gate || {};

  const loadApplication = useCallback(async () => {
    if (!ready || user?.teacherApproved === true) return;
    setAppLoading(true);
    try {
      const data = await api.get('/api/teachers/my-application', { auth: true });
      setAppData(data);
    } catch {
      setAppData(null);
    } finally {
      setAppLoading(false);
    }
  }, [ready, user?.teacherApproved]);

  useEffect(() => {
    loadApplication();
  }, [loadApplication]);

  if (!ready) {
    return (
      <main id="main-content" tabIndex={-1}
        className="min-h-screen bg-[var(--wn-bg)] p-4 sm:p-6 flex items-center justify-center"
        dir={dir}
        role="status"
        aria-live="polite"
      >
        <span className="sr-only">{t?.teacherPortal?.loadingSr || 'جاري تحميل لوحة المعلم…'}</span>
        <div className="max-w-xl w-full rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 sm:p-8 space-y-4">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </main>
    );
  }

  if (user.teacherApproved === true) return <TeacherDashboard />;

  const status = appData?.teacher?.status || user.teacherApprovalStatus || 'pending';
  const reviewNote = String(appData?.reviewNote ?? user.teacherReviewNote ?? '').trim();
  const requestedChanges = Array.isArray(appData?.requestedChanges)
    ? appData.requestedChanges
    : (Array.isArray(user.teacherRequestedChanges) ? user.teacherRequestedChanges : []);
  const gateInfo = appData?.gate || null;
  const gateItems = Array.isArray(gateInfo?.items) ? gateInfo.items : [];
  const isFemale = String(appData?.teacher?.gender || '').toLowerCase() === 'female';
  const teacherName = appData?.teacher?.fullName || user?.name || '';
  const hasTeacherRecord = Boolean(appData?.teacher?._id);
  const canSelfUpdate = hasTeacherRecord && (appData?.canSelfUpdate ?? ['pending', 'under-review', 'rejected'].includes(status));

  const hasSubmittedApplication = hasTeacherRecord || status !== 'pending' || Boolean(user.onboarding?.teacherApplicationReady);
  const canEditOrResubmit = !hasSubmittedApplication
    || status === 'under-review'
    || status === 'rejected'
    || requestedChanges.length > 0;

  const statusText = status === 'under-review'
    ? (gateCopy.statusUnderReview || 'يحتاج استكمال / قيد المراجعة')
    : status === 'rejected'
      ? (gateCopy.statusRejected || 'يحتاج مراجعة وتعديل')
      : status === 'suspended'
        ? (gateCopy.statusSuspended || 'موقوف')
        : (gateCopy.statusPending || 'قيد انتظار مراجعة الإدارة');

  const checklistByKey = new Map(gateItems.map((it) => [it.key, it]));
  const eligibleSlots = ASSET_SLOT_CONFIG.filter((slot) => !(slot.hideForFemale && isFemale));

  const prioritySlots = eligibleSlots.filter((slot) => {
    const item = checklistByKey.get(slot.checklistKey);
    if (!item) return false;
    return item.status === 'changes-requested' || (item.requiredForTeacher && !item.available);
  });
  const extraSlots = eligibleSlots.filter((slot) => !prioritySlots.some((p) => p.field === slot.field));

  const chosenFileCount = Object.values(selectedUploads).reduce((sum, val) => {
    if (Array.isArray(val)) return sum + val.length;
    return sum + (val ? 1 : 0);
  }, 0);

  const setSlotFiles = (slot, filesList) => {
    const files = Array.from(filesList || []).filter(Boolean);
    if (!files.length) return;
    setFixError('');
    setSelectedUploads((prev) => ({
      ...prev,
      [slot.field]: slot.multiple
        ? [...(Array.isArray(prev[slot.field]) ? prev[slot.field] : []), ...files].slice(0, 6)
        : files[0],
    }));
  };

  const clearSlotFile = (field, index = -1) => {
    setSelectedUploads((prev) => {
      const next = { ...prev };
      if (index >= 0 && Array.isArray(next[field])) {
        const filtered = next[field].filter((_, idx) => idx !== index);
        if (filtered.length > 0) next[field] = filtered;
        else delete next[field];
      } else {
        delete next[field];
      }
      return next;
    });
  };

  const handleSlotPaste = async (event, slot) => {
    if (!slot.allowPaste || submittingFix) return;
    const images = await extractImagesFromClipboardEvent(event, { allowWebp: false, prefix: slot.field });
    if (images.length > 0) {
      event.preventDefault();
      setSlotFiles(slot, slot.multiple ? images : [images[0]]);
      toast?.success?.(isAr ? 'تم لصق الصورة بنجاح' : 'Image pasted');
    }
  };

  const handleSubmitDirectFix = async (event) => {
    event.preventDefault();
    if (submittingFix || chosenFileCount === 0) return;
    setSubmittingFix(true);
    setFixError('');
    setFixBanner('');
    setUploadProgress(8);

    try {
      const jobs = [];
      for (const slot of eligibleSlots) {
        const val = selectedUploads[slot.field];
        if (!val) continue;
        if (Array.isArray(val)) {
          val.forEach((file) => jobs.push({ field: slot.field, purpose: slot.purpose, multiple: true, file }));
        } else {
          jobs.push({ field: slot.field, purpose: slot.purpose, multiple: false, file: val });
        }
      }

      const progressBuckets = new Array(Math.max(1, jobs.length)).fill(0);
      const report = (idx, pct) => {
        progressBuckets[idx] = Math.min(100, Math.max(0, Number(pct || 0)));
        const avg = Math.round(progressBuckets.reduce((s, v) => s + v, 0) / jobs.length);
        setUploadProgress(Math.min(92, avg));
      };

      const uploadedResults = await Promise.all(
        jobs.map(async (job, idx) => {
          const uploaded = await uploadFileDirect(job.file, job.purpose, {
            onUploadProgress: (evt) => report(idx, evt?.percentage ?? 50),
          });
          report(idx, 100);
          return { ...job, uploaded };
        })
      );

      const uploadedFiles = {};
      for (const res of uploadedResults) {
        if (res.multiple) {
          uploadedFiles[res.field] = [...(uploadedFiles[res.field] || []), res.uploaded];
        } else {
          uploadedFiles[res.field] = res.uploaded;
        }
      }

      setUploadProgress(96);
      const response = await api.patch('/api/teachers/my-application/assets', { uploadedFiles }, { auth: true });
      setUploadProgress(100);
      setSelectedUploads({});
      setFixBanner(
        response?.message
          || (isAr
            ? 'تم رفع البنود المطلوبة بنجاح وإرسال إشعار للإدارة لإعادة المراجعة.'
            : 'Requested files uploaded and sent to Admin for review.')
      );
      toast?.success?.(response?.message || (isAr ? 'تم رفع البنود وإرسالها للإدارة' : 'Uploaded for review'));
      await loadApplication();
    } catch (err) {
      setFixError(err?.message || (isAr ? 'تعذر رفع الملفات، حاول مرة أخرى.' : 'Upload failed, please try again.'));
    } finally {
      setSubmittingFix(false);
      setUploadProgress(0);
    }
  };

  const renderSlotCard = (slot) => {
    const item = checklistByKey.get(slot.checklistKey);
    const needsChanges = item?.status === 'changes-requested';
    const isApproved = item?.status === 'approved';
    const chosen = selectedUploads[slot.field];
    const chosenList = Array.isArray(chosen) ? chosen : (chosen ? [chosen] : []);
    const inputId = `gate-upload-${slot.field}`;

    return (
      <div
        key={slot.field}
        onPaste={slot.allowPaste ? (ev) => handleSlotPaste(ev, slot) : undefined}
        className={`rounded-xl border p-3.5 space-y-2 ${
          needsChanges
            ? 'border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)]/50'
            : 'border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={inputId} className="text-xs font-extrabold text-[var(--wn-heading)] cursor-pointer">
            {isAr ? slot.arLabel : slot.enLabel}
          </label>
          {item && (
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${
              isApproved
                ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                : needsChanges
                  ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                  : item.available
                    ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'
            }`}>
              {isApproved
                ? (isAr ? 'معتمد ✓' : 'Approved')
                : needsChanges
                  ? (isAr ? 'مطلوب تعديله' : 'Changes requested')
                  : item.available
                    ? (isAr ? 'مرفوع · قيد المراجعة' : 'Uploaded · Pending')
                    : (isAr ? 'غير مرفق بعد' : 'Not uploaded')}
            </span>
          )}
        </div>

        {needsChanges && item?.note && (
          <p className="text-xs font-bold text-[var(--wn-status-danger-text)]">
            {isAr ? `ملاحظة الإدارة: ${item.note}` : `Admin note: ${item.note}`}
          </p>
        )}

        <input
          id={inputId}
          type="file"
          accept={slot.accept}
          multiple={slot.multiple}
          disabled={submittingFix}
          className="block w-full text-xs text-[var(--wn-text-secondary)]"
          onChange={(e) => {
            setSlotFiles(slot, e.target.files);
            e.target.value = '';
          }}
        />

        {chosenList.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {chosenList.map((file, idx) => (
              <span
                key={`${slot.field}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)]"
              >
                <span className="max-w-[180px] truncate">{file.name}</span>
                {file.size ? <span>({formatShortBytes(file.size)})</span> : null}
                {!submittingFix && (
                  <button
                    type="button"
                    onClick={() => clearSlotFile(slot.field, slot.multiple ? idx : -1)}
                    aria-label={isAr ? 'إزالة الملف' : 'Remove file'}
                    className="hover:text-[var(--wn-text-danger)]"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[var(--wn-bg)] p-4 sm:p-6 flex items-center justify-center" dir={dir}>
      <section className="max-w-2xl w-full bg-[var(--wn-surface)] rounded-2xl shadow-sm border border-[var(--wn-border)] p-5 sm:p-8 space-y-5">
        {/* Status Header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {status === 'under-review' || status === 'rejected' ? (
              <AlertTriangle className="text-[var(--wn-warning)] shrink-0" size={28} aria-hidden="true" />
            ) : (
              <Clock className="text-[var(--wn-emerald)] shrink-0" size={28} aria-hidden="true" />
            )}
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-[var(--wn-heading)]">
                {gateCopy.title || 'بوابة اعتماد المعلم — وحي ونماء'}
              </h1>
              <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
                {gateCopy.statusLabel || 'حالة الحساب:'}{' '}
                <strong className="text-[var(--wn-heading)]">{statusText}</strong>
              </p>
            </div>
          </div>

          {gateInfo && (
            <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3.5 py-2 text-center">
              <strong className="block text-lg font-black text-[var(--wn-badge-emerald-text)]">{gateInfo.readiness}%</strong>
              <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {isAr ? 'جاهزية الاعتماد' : 'Readiness'}
              </span>
            </div>
          )}
        </div>

        {/* Readiness Progress Bar */}
        {gateInfo && (
          <div className="space-y-2">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
              <div
                className="h-full bg-[var(--wn-emerald)] transition-all"
                style={{ width: `${Math.max(5, gateInfo.readiness || 0)}%` }}
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {gateItems
                .filter((it) => it.requiredForTeacher || it.status === 'changes-requested' || it.status === 'approved')
                .map((it) => (
                  <span
                    key={it.key}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                      it.status === 'approved'
                        ? 'border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                        : it.status === 'changes-requested'
                          ? 'border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                          : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]'
                    }`}
                  >
                    {it.status === 'approved' ? <CheckCircle2 size={11} aria-hidden="true" /> : <Clock size={11} aria-hidden="true" />}
                    <span>{it.label}</span>
                  </span>
                ))}
            </div>
          </div>
        )}

        <p className="text-sm text-[var(--wn-text-primary)] leading-relaxed">
          {hasSubmittedApplication
            ? (status === 'under-review' || requestedChanges.length > 0
                ? (gateCopy.descChanges || 'راجعت الإدارة ملفك وطلبت استكمال أو تعديل بعض البيانات/المرفقات أدناه قبل الاعتماد — يمكنك رفعها مباشرة هنا بدون إعادة التسجيل.')
                : (gateCopy.descPending || 'طلبك قيد متابعة الإدارة. يمكنك استكمال أي مرفقات ناقصة أو تسجيل صوتك بالملقّن أدناه لتسريع اعتمادك.'))
            : (gateCopy.descIncomplete || 'تم إنشاء حسابك. الخطوة التالية هي استكمال ملف التقديم للمعلم.')}
        </p>

        {reviewNote ? (
          <div className="rounded-xl border border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)] p-4 text-sm text-[var(--wn-badge-gold-text)]">
            <strong className="block mb-1">{gateCopy.reviewNoteTitle || 'ملاحظة المراجع الإداري:'}</strong>
            <p className="leading-relaxed">{reviewNote}</p>
          </div>
        ) : null}

        {requestedChanges.length > 0 ? (
          <div className="rounded-xl border border-[var(--wn-danger)]/30 bg-[var(--wn-danger-soft)] p-4 text-sm text-[var(--wn-text-danger)]">
            <strong className="flex items-center gap-1.5 mb-2">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>{gateCopy.requestedChangesTitle || 'البنود المطلوب تعديلها أو إعادة رفعها:'}</span>
            </strong>
            <ul className="space-y-1.5 text-xs">
              {requestedChanges.map((item) => (
                <li key={item.key} className="flex items-start gap-1.5">
                  <span className="font-bold">• {item.label}:</span>
                  <span>{item.note || gateCopy.defaultChangeNote || 'يرجى مراجعة هذا البند وإعادة رفعه بوضوح'}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Targeted Direct Self-Fix Uploader */}
        {canSelfUpdate && (
          <form onSubmit={handleSubmitDirectFix} className="rounded-2xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Upload size={17} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-black text-[var(--wn-heading)]">
                    {prioritySlots.length > 0
                      ? (isAr ? 'رفع وتعديل البنود المطلوبة مباشرة' : 'Upload & Fix Requested Items Directly')
                      : (isAr ? 'استكمال أو تحديث مرفقات طلبك' : 'Update or Complete Your Application Files')}
                  </h2>
                  <p className="text-xs text-[var(--wn-text-secondary)]">
                    {isAr
                      ? 'ارفع الملفات المطلوبة معًا بالتوازي وستصل فورًا لطابور المراجعة الإدارية.'
                      : 'Upload needed files in parallel — they go straight to Admin review.'}
                  </p>
                </div>
              </div>
              {appLoading && <Loader2 size={16} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />}
            </div>

            {isFemale && (
              <div className="flex items-start gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-xs text-[var(--wn-badge-emerald-text)]">
                <ShieldCheck size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {isAr
                    ? 'خصوصية المعلمات مفعّلة تلقائيًا: تُحفظ صورتك العامة بشعار الأكاديمية، ويمكنك رفع فيديوهات موشن جرافيك أو تسجيل صوتك بالملقّن أدناه.'
                    : 'Female privacy is active: your public avatar uses the Academy emblem, and you can upload motion-graphic clips or record voice via Teleprompter below.'}
                </span>
              </div>
            )}

            {prioritySlots.length > 0 && (
              <div className="space-y-3">
                {prioritySlots.map(renderSlotCard)}
              </div>
            )}

            {extraSlots.length > 0 && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setShowOptionalSlots((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-emerald)] hover:underline"
                >
                  {showOptionalSlots ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />}
                  <span>
                    {showOptionalSlots
                      ? (isAr ? 'إخفاء باقي المرفقات الاختيارية' : 'Hide additional optional slots')
                      : (isAr ? `إضافة أو استبدال مرفقات أخرى (${extraSlots.length} خيارات: تعريفي، طريقة تدريس، إجازات…)` : `Add or replace other files (${extraSlots.length} options)`)}
                  </span>
                </button>
                {showOptionalSlots && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {extraSlots.map(renderSlotCard)}
                  </div>
                )}
              </div>
            )}

            {fixBanner && (
              <div role="status" className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-xs font-bold text-[var(--wn-badge-emerald-text)] flex items-center gap-2">
                <CheckCircle2 size={15} className="shrink-0" aria-hidden="true" />
                <span>{fixBanner}</span>
              </div>
            )}

            {fixError && (
              <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3 text-xs font-bold text-[var(--wn-status-danger-text)] flex items-center gap-2">
                <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
                <span>{fixError}</span>
              </div>
            )}

            {submittingFix && uploadProgress > 0 && (
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                  <div className="h-full bg-[var(--wn-emerald)] transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
                <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                  {isAr ? `جاري رفع المرفقات بالتوازي (${uploadProgress}%)…` : `Uploading files in parallel (${uploadProgress}%)…`}
                </p>
              </div>
            )}

            {chosenFileCount > 0 && (
              <button
                type="submit"
                disabled={submittingFix}
                className="wn-btn wn-btn--primary wn-btn--block min-h-[44px] text-xs font-extrabold disabled:opacity-50"
              >
                {submittingFix ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                <span>
                  {submittingFix
                    ? (isAr ? 'جاري الرفع والإرسال…' : 'Uploading…')
                    : (isAr ? `رفع ${chosenFileCount} ملف وإرسال للمراجعة الإدارية` : `Upload ${chosenFileCount} File(s) & Submit`)}
                </span>
              </button>
            )}
          </form>
        )}

        {/* Voice Teleprompter Studio CTA for Motion-Graphic Production */}
        {hasTeacherRecord && status !== 'suspended' && (
          <div className="rounded-2xl border border-[var(--wn-gold)]/50 bg-gradient-to-br from-[var(--wn-emerald-deep)] to-[var(--wn-emerald-dark)] p-4 sm:p-5 text-[var(--wn-mark-ivory)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-bold text-[var(--wn-gold-soft)]">
                  <Sparkles size={12} aria-hidden="true" />
                  <span>{isAr ? 'تسهيلًا لك — بدون الحاجة لتصوير فيديو!' : 'No Camera Needed — Voice-to-Motion Studio'}</span>
                </span>
                <h3 className="text-sm sm:text-base font-black text-white">
                  {isAr ? 'استوديو الملقّن الصوتي لتحويل صوتك لفيديو موشن جرافيك' : 'Voice Teleprompter Studio for Motion-Graphic Intro'}
                </h3>
                <p className="text-xs text-[var(--wn-mint)] leading-relaxed">
                  {isAr
                    ? 'اقرأ السكريبت الجاهز أمام الشاشة وسجّل صوتك في دقيقتين، وستحوّله إدارة الأكاديمية إلى فيديو موشن جرافيك احترافي وتنشره على ملفك.'
                    : 'Read your personalized script on-screen in 2 minutes — our Admin team turns it into a luxury motion-graphic video for your profile.'}
                </p>
              </div>
              <Mic size={22} className="shrink-0 text-[var(--wn-gold-soft)]" aria-hidden="true" />
            </div>
            <button
              type="button"
              onClick={() => setTeleprompterOpen(true)}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--wn-gold)] px-4 text-xs font-extrabold text-[var(--wn-emerald-deep)] hover:opacity-95"
            >
              <Mic size={15} aria-hidden="true" />
              <span>{isAr ? 'افتح الملقّن الصوتي وسجّل الآن' : 'Open Voice Teleprompter'}</span>
            </button>
          </div>
        )}

        {/* Secondary Navigation Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <Link
            className="wn-btn wn-btn--primary min-h-[44px] text-xs justify-center"
            to={localizedPath('/profile/setup', locale)}
          >
            {gateCopy.completeProfileBtn || 'استكمال البيانات الأساسية'}
          </Link>

          {canEditOrResubmit && (
            <Link
              className="wn-btn wn-btn--secondary min-h-[44px] text-xs justify-center"
              to={localizedPath('/register/teacher', locale)}
            >
              {hasSubmittedApplication
                ? (gateCopy.editApplicationBtn || 'تعديل كامل بيانات طلب المعلم')
                : (gateCopy.completeApplicationBtn || 'استكمال طلب المعلم ورفع المستندات')}
            </Link>
          )}
        </div>

        {/* Live Training Room Invite Joiner */}
        {status !== 'suspended' && status !== 'rejected' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseTrainingLinkInput(trainingLink);
              if (!parsed) {
                setTrainingLinkErr(
                  isRTL
                    ? 'يرجى لصق رابط غرفة التدريب الذي أرسله مدير الأكاديمية'
                    : 'Please paste the training room invite link shared by the admin'
                );
                return;
              }
              setTrainingLinkErr('');
              const target = `/live/${encodeURIComponent(parsed.roomId)}${parsed.invite ? `?invite=${encodeURIComponent(parsed.invite)}` : ''}`;
              navigate(localizedPath(target, locale));
            }}
            className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-4 space-y-2.5"
          >
            <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--wn-heading)]">
              <GraduationCap size={16} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
              <span>{isRTL ? 'دعوة لغرفة تدريب المعلمين الجدد؟' : 'Invited to a Live Teacher Training Room?'}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                dir="ltr"
                value={trainingLink}
                onChange={(e) => {
                  setTrainingLink(e.target.value);
                  if (trainingLinkErr) setTrainingLinkErr('');
                }}
                placeholder="https://wahywanamaa.com/ar/live/training_...?invite=..."
                className="input-field flex-1 min-w-[180px] min-h-[40px] text-xs"
              />
              <button
                type="submit"
                className="wn-btn wn-btn--primary min-h-[40px] px-3 text-xs inline-flex items-center gap-1.5"
              >
                <Video size={14} aria-hidden="true" />
                <span>{isRTL ? 'انضمام للتدريب' : 'Join'}</span>
              </button>
            </div>
            {trainingLinkErr && (
              <p role="alert" className="text-xs font-bold text-[var(--wn-text-danger)]">{trainingLinkErr}</p>
            )}
          </form>
        )}

        <button
          type="button"
          onClick={logout}
          className="w-full min-h-[44px] rounded-xl text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] underline text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
        >
          {gateCopy.logoutBtn || 'تسجيل الخروج'}
        </button>
      </section>

      <VoiceTeleprompterModal
        open={teleprompterOpen}
        onClose={() => setTeleprompterOpen(false)}
        onSubmitted={loadApplication}
        teacherName={teacherName}
        isFemale={isFemale}
        locale={locale}
        isRTL={isRTL}
        toast={toast}
      />
    </main>
  );
}
