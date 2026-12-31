import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Edit3,
  Eye,
  Film,
  Heart,
  Loader2,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import { uploadFileDirect } from '../../lib/fileUpload';
import {
  extractImagesFromClipboardEvent,
  readImagesFromNavigatorClipboard,
} from '../../lib/clipboardImage';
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

function createBlankComposer(isFemale = false) {
  return {
    type: 'video_recitation',
    title: '',
    description: '',
    surah: '',
    riwayah: '',
    collectionName: '',
    isPinned: false,
    setAsPrimaryRecitation: false,
    isMotionGraphicOrScreen: Boolean(isFemale),
    autoApprove: true,
    durationSeconds: 0,
  };
}

export default function AdminTeacherPortfolioStudio({ teacher, onTeacherMutated }) {
  const { isRTL } = useI18n();
  const toast = useToast();
  const uid = useId();

  const teacherId = teacher?._id || '';
  const isFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';

  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ total: 0, approved: 0, pending: 0, rejected: 0, pinned: 0 });

  // New upload composer
  const [composerOpen, setComposerOpen] = useState(true);
  const [composer, setComposer] = useState(() => createBlankComposer(isFemale));
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewKind, setPreviewKind] = useState('video');
  const [publishing, setPublishing] = useState(false);
  const [publishStage, setPublishStage] = useState('');
  const previewUrlRef = useRef('');

  // Inline item editing
  const [editingId, setEditingId] = useState('');
  const [editDraft, setEditDraft] = useState(null);
  const [editReplacementFile, setEditReplacementFile] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [busyItemId, setBusyItemId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, []);

  const loadPortfolio = useCallback(async () => {
    if (!teacherId) return;
    setLoading(true);
    try {
      const res = await api.get(`/api/teacher-portfolio/admin/teacher/${encodeURIComponent(teacherId)}`, { auth: true });
      setItems(Array.isArray(res?.items) ? res.items : []);
      if (res?.counts) setCounts(res.counts);
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تحميل معرض فيديوهات المعلم' : 'Failed to load teacher portfolio'));
    } finally {
      setLoading(false);
    }
  }, [teacherId, isRTL, toast]);

  useEffect(() => {
    setComposer(createBlankComposer(isFemale));
    setEditingId('');
    setEditDraft(null);
    setConfirmDeleteId('');
    void loadPortfolio();
  }, [loadPortfolio, isFemale]);

  const handleChooseNewFile = async (file) => {
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const mime = String(file.type || '').toLowerCase();
    const kind = mime.startsWith('audio/') ? 'audio' : mime.startsWith('image/') ? 'image' : 'video';
    const objUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(objUrl);
    setPreviewKind(kind);

    const cleanName = suggestCleanTitleFromFilename(file.name);
    setComposer((prev) => ({
      ...prev,
      type: kind === 'audio'
        ? 'audio_recitation'
        : kind === 'image'
          ? 'credential_post'
          : (prev.type === 'audio_recitation' || prev.type === 'credential_post' ? 'video_recitation' : prev.type),
      title: prev.title || cleanName,
    }));

    const dur = await detectMediaDuration(file);
    if (dur > 0) {
      setComposer((prev) => ({ ...prev, durationSeconds: dur }));
    }
  };

  const handleComposerPaste = async (e) => {
    if (publishing) return;
    const pasted = await extractImagesFromClipboardEvent(e, { allowWebp: true, prefix: 'portfolio-img' });
    if (pasted.length > 0) {
      e.preventDefault();
      await handleChooseNewFile(pasted[0]);
      toast.success(isRTL ? 'تم لصق الصورة بنجاح' : 'Image pasted');
    }
  };

  const handleComposerPasteBtn = async () => {
    if (publishing) return;
    const { files: pasted, errorCode } = await readImagesFromNavigatorClipboard({ allowWebp: true, prefix: 'portfolio-img' });
    if (pasted.length > 0) {
      await handleChooseNewFile(pasted[0]);
      toast.success(isRTL ? 'تم لصق الصورة بنجاح' : 'Image pasted');
      return;
    }
    toast.info(
      errorCode === 'unsupported' || errorCode === 'denied'
        ? (isRTL ? 'اضغط داخل النموذج ثم اضغط Ctrl+V للصق الصورة مباشرة' : 'Click the form and press Ctrl+V to paste')
        : (isRTL ? 'لا توجد صورة في الحافظة حالياً — انسخ الصورة أولاً ثم الصقها' : 'No image in clipboard — copy an image first')
    );
  };

  const resetComposer = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl('');
    setPreviewKind('video');
    setComposer(createBlankComposer(isFemale));
    setPublishStage('');
  };

  const handlePublish = async (event) => {
    event.preventDefault();
    if (!teacherId || publishing) return;

    const cleanTitle = composer.title.trim();
    if (cleanTitle.length < 2) {
      toast.error(isRTL ? 'يرجى كتابة عنوان للفيديو أو العمل (حرفان على الأقل)' : 'Title must be at least 2 characters');
      return;
    }
    const requiresFile = ['video_recitation', 'audio_recitation', 'lesson_clip'].includes(composer.type);
    if (requiresFile && !selectedFile) {
      toast.error(isRTL ? 'يرجى اختيار ملف الفيديو أو التسجيل الصوتي أولاً' : 'Please select a video or audio file first');
      return;
    }

    setPublishing(true);
    try {
      let mediaRef = null;
      if (selectedFile) {
        setPublishStage(isRTL ? 'جاري رفع ملف الفيديو / الصوت...' : 'Uploading media file...');
        mediaRef = await uploadFileDirect(selectedFile, 'teacher-public');
      }

      setPublishStage(isRTL ? 'جاري حفظ ونشر العمل في معرض المعلم...' : 'Publishing to teacher portfolio...');
      await api.post(
        `/api/teacher-portfolio/admin/teacher/${encodeURIComponent(teacherId)}`,
        {
          type: composer.type,
          title: cleanTitle,
          description: composer.description.trim(),
          surah: composer.surah.trim(),
          riwayah: composer.riwayah.trim(),
          collectionName: composer.collectionName.trim(),
          durationSeconds: Number(composer.durationSeconds || 0),
          isPinned: Boolean(composer.isPinned),
          setAsPrimaryRecitation: Boolean(composer.setAsPrimaryRecitation),
          isMotionGraphicOrScreen: isFemale ? true : Boolean(composer.isMotionGraphicOrScreen),
          autoApprove: Boolean(composer.autoApprove),
          ...(mediaRef ? { mediaRef } : {}),
        },
        { auth: true }
      );

      toast.success(
        composer.autoApprove
          ? (isRTL ? 'تم رفع ونشر الفيديو بالوصف في صفحة المعلم فوراً!' : 'Video published live to teacher profile!')
          : (isRTL ? 'تم حفظ الفيديو كمسودة قيد المراجعة' : 'Saved as pending draft')
      );
      resetComposer();
      await loadPortfolio();
      await onTeacherMutated?.();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر نشر الفيديو' : 'Failed to publish media'));
    } finally {
      setPublishing(false);
      setPublishStage('');
    }
  };

  const startEditItem = (item) => {
    setEditingId(String(item._id));
    setEditReplacementFile(null);
    setEditDraft({
      title: item.title || '',
      description: item.description || '',
      type: item.type || 'video_recitation',
      surah: item.surah || '',
      riwayah: item.riwayah || '',
      collectionName: item.collectionName || '',
      status: item.status || 'approved',
      isPinned: Boolean(item.isPinned),
      isMotionGraphicOrScreen: isFemale && item.mediaKind === 'video' ? true : Boolean(item.isMotionGraphicOrScreen),
    });
  };

  const handleSaveEdit = async (itemId) => {
    if (!editDraft || savingEdit) return;
    if (String(editDraft.title || '').trim().length < 2) {
      toast.error(isRTL ? 'العنوان يجب أن يكون حرفين على الأقل' : 'Title must be at least 2 characters');
      return;
    }
    setSavingEdit(true);
    try {
      let mediaRef = null;
      let durationSeconds;
      if (editReplacementFile) {
        mediaRef = await uploadFileDirect(editReplacementFile, 'teacher-public');
        const dur = await detectMediaDuration(editReplacementFile);
        if (dur > 0) durationSeconds = dur;
      }

      await api.patch(
        `/api/teacher-portfolio/admin/item/${encodeURIComponent(itemId)}`,
        {
          ...editDraft,
          title: editDraft.title.trim(),
          description: editDraft.description.trim(),
          surah: editDraft.surah.trim(),
          riwayah: editDraft.riwayah.trim(),
          collectionName: editDraft.collectionName.trim(),
          ...(mediaRef ? { mediaRef } : {}),
          ...(durationSeconds ? { durationSeconds } : {}),
        },
        { auth: true }
      );
      toast.success(isRTL ? 'تم تحديث الفيديو والوصف بنجاح' : 'Portfolio item updated');
      setEditingId('');
      setEditDraft(null);
      setEditReplacementFile(null);
      await loadPortfolio();
      await onTeacherMutated?.();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر حفظ التعديلات' : 'Failed to save changes'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleQuickPatch = async (itemId, patch, successMsg) => {
    if (busyItemId) return;
    setBusyItemId(String(itemId));
    try {
      await api.patch(`/api/teacher-portfolio/admin/item/${encodeURIComponent(itemId)}`, patch, { auth: true });
      toast.success(successMsg);
      await loadPortfolio();
      await onTeacherMutated?.();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تنفيذ الإجراء' : 'Action failed'));
    } finally {
      setBusyItemId('');
    }
  };

  const handleDeleteItem = async (itemId) => {
    if (busyItemId) return;
    setBusyItemId(String(itemId));
    try {
      await api.delete(`/api/teacher-portfolio/admin/item/${encodeURIComponent(itemId)}`, { auth: true });
      toast.success(isRTL ? 'تم حذف العمل من المعرض' : 'Portfolio item deleted');
      setConfirmDeleteId('');
      await loadPortfolio();
      await onTeacherMutated?.();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر حذف العمل' : 'Failed to delete item'));
    } finally {
      setBusyItemId('');
    }
  };

  const handleCopyPrompt = async (promptText) => {
    if (!promptText || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      toast.success(isRTL ? 'تم نسخ برومبت الموشن جرافيك الجاهز!' : 'Motion-graphic prompt copied!');
    } catch {
      toast.error(isRTL ? 'تعذّر النسخ' : 'Copy failed');
    }
  };

  return (
    <section className="wn-admin-dossier__section space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="wn-admin-dossier__section-title m-0">
          <Film size={18} aria-hidden="true" />
          <h3>
            {isRTL
              ? `استوديو الفيديوهات ومعرض الأعمال (${counts.total})`
              : `Video & Portfolio Publisher Studio (${counts.total})`}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-1 font-bold text-[var(--wn-badge-emerald-text)]">
            {isRTL ? `منشور: ${counts.approved}` : `Live: ${counts.approved}`}
          </span>
          {counts.pending > 0 ? (
            <span className="rounded-full bg-[var(--wn-status-warn-bg)] px-2.5 py-1 font-bold text-[var(--wn-status-warn-text)]">
              {isRTL ? `قيد المراجعة: ${counts.pending}` : `Pending: ${counts.pending}`}
            </span>
          ) : null}
          <span className="rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-1 font-bold text-[var(--wn-badge-gold-text)]">
            {isRTL ? `مثبّت: ${counts.pinned}/3` : `Pinned: ${counts.pinned}/3`}
          </span>
          <button
            type="button"
            onClick={() => void loadPortfolio()}
            disabled={loading}
            className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)] inline-flex items-center gap-1 font-bold"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            onClick={() => setComposerOpen((v) => !v)}
            className="min-h-[34px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] inline-flex items-center gap-1 font-extrabold"
          >
            {composerOpen ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span>{composerOpen ? (isRTL ? 'إخفاء نموذج الرفع' : 'Hide Uploader') : (isRTL ? 'رفع فيديو / عمل جديد' : 'Upload New Video')}</span>
          </button>
        </div>
      </div>

      {isFemale ? (
        <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 p-3 flex items-start gap-2 text-xs text-[var(--wn-badge-emerald-text)]">
          <ShieldCheck size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {isRTL
              ? 'خصوصية قسم السيدات مفعّلة: أي فيديو ترفعه الإدارة هنا يُوسم تلقائياً كفيديو موشن جرافيك / تلاوة مصحف بدون ظهور شخصي.'
              : 'Ladies Section privacy active: uploaded videos are automatically tagged as motion-graphic / Mushaf clips without personal faces.'}
          </span>
        </div>
      ) : null}

      <datalist id={`${uid}-surahs`}>
        {POPULAR_SURAHS.map((s) => <option key={s} value={s} />)}
      </datalist>
      <datalist id={`${uid}-riwayat`}>
        {POPULAR_RIWAYAT.map((r) => <option key={r} value={r} />)}
      </datalist>
      <datalist id={`${uid}-collections`}>
        {COLLECTION_PRESETS.map((c) => <option key={c} value={c} />)}
      </datalist>

      {/* Admin Direct Publisher Form */}
      {composerOpen ? (
        <form
          onSubmit={handlePublish}
          onPaste={(e) => void handleComposerPaste(e)}
          className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
              <Upload size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" />
              <span>{isRTL ? 'رفع ونشر أي فيديو أو مقطع بعنوان ووصف مخصص مباشرة في صفحة المعلم' : 'Upload & Publish Any Video / Clip with Custom Title'}</span>
            </strong>
            {composer.durationSeconds > 0 ? (
              <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-emerald-text)]">
                {isRTL ? `المدة: ${formatDurationBadge(composer.durationSeconds)}` : `Duration: ${formatDurationBadge(composer.durationSeconds)}`}
              </span>
            ) : null}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="space-y-2">
              <div className="rounded-xl border border-dashed border-[var(--wn-emerald)]/60 bg-[var(--wn-surface)] p-3 text-xs space-y-2 hover:border-[var(--wn-emerald)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-[var(--wn-heading)] truncate">
                    {selectedFile
                      ? selectedFile.name
                      : (isRTL ? 'اختر فيديو / صوت أو الصق صورة شهادة مباشرة (Ctrl+V)' : 'Pick video/audio or paste image (Ctrl+V)')}
                  </strong>
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={() => void handleComposerPasteBtn()}
                    className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] text-[var(--wn-badge-emerald-text)] text-[11px] font-extrabold inline-flex items-center gap-1 hover:bg-[var(--wn-surface-mint)]"
                  >
                    <ClipboardPaste size={12} aria-hidden="true" />
                    <span>{isRTL ? 'لصق صورة' : 'Paste Image'}</span>
                  </button>
                </div>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/x-m4a,audio/aac,image/jpeg,image/png,image/webp"
                  disabled={publishing}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleChooseNewFile(f);
                  }}
                  className="block w-full text-[11px] text-[var(--wn-text-secondary)] cursor-pointer"
                />
              </div>

              {previewUrl ? (
                previewKind === 'audio' ? (
                  <audio controls preload="metadata" src={previewUrl} className="w-full h-10" />
                ) : previewKind === 'image' ? (
                  <img
                    src={previewUrl}
                    alt=""
                    className="w-full max-h-48 rounded-xl border border-[var(--wn-border)] object-contain bg-[var(--wn-surface)]"
                  />
                ) : (
                  <video
                    controls
                    preload="metadata"
                    src={previewUrl}
                    className="w-full max-h-48 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-sunken)] object-contain"
                  />
                )
              ) : null}
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-extrabold text-[var(--wn-heading)] mb-1">
                  {isRTL ? 'عنوان الفيديو / العمل * (اكتبه بحرية كما يظهر للطالب)' : 'Custom Video Title * (shown directly to students)'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  disabled={publishing}
                  placeholder={isRTL ? 'اكتب أي عنوان تريده (مثال: كلمة ترحيبية، منهجية التحفيظ، تأسيس الأطفال، موشن جرافيك...)' : 'Write any custom title you want for this video...'}
                  value={composer.title}
                  onChange={(e) => setComposer((p) => ({ ...p, title: e.target.value }))}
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
                    disabled={publishing}
                    placeholder={isRTL ? 'مثال: فيديو تعريفي، موشن جرافيك، أو اتركه فارغاً' : 'e.g. Intro Video, Motion Graphic, or blank'}
                    value={composer.collectionName}
                    onChange={(e) => setComposer((p) => ({ ...p, collectionName: e.target.value }))}
                    className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                    {isRTL ? 'صيغة العمل (تلقائي حسب الملف)' : 'Content Format (auto-detected)'}
                  </label>
                  <select
                    value={composer.type}
                    disabled={publishing}
                    onChange={(e) => setComposer((p) => ({ ...p, type: e.target.value }))}
                    className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                  >
                    {ADMIN_MEDIA_TYPES.map((opt) => (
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
                    disabled={publishing}
                    placeholder={isRTL ? 'اتركه فارغاً إن لم يكن تلاوة' : 'Leave empty if not a recitation'}
                    value={composer.surah}
                    onChange={(e) => setComposer((p) => ({ ...p, surah: e.target.value }))}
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
                    disabled={publishing}
                    placeholder={isRTL ? 'حفص عن عاصم (اختياري)' : 'Hafs an Asim (optional)'}
                    value={composer.riwayah}
                    onChange={(e) => setComposer((p) => ({ ...p, riwayah: e.target.value }))}
                    className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs text-[var(--wn-text-primary)]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Description + quick templates */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-bold text-[var(--wn-heading)]">
                {isRTL ? 'وصف الفيديو (يظهر للطلاب تحت الفيديو مباشرة)' : 'Video Description (visible below video)'}
              </label>
              <div className="flex flex-wrap gap-1">
                {VIDEO_DESCRIPTION_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setComposer((p) => ({
                      ...p,
                      title: p.title || (isRTL ? tpl.titleAr : tpl.titleEn),
                      description: isRTL ? tpl.descAr : tpl.descEn,
                      collectionName: p.collectionName || tpl.collectionAr,
                    }))}
                    className="px-2 py-0.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] text-[11px] font-bold text-[var(--wn-badge-emerald-text)] hover:bg-[var(--wn-emerald-soft)] inline-flex items-center gap-1"
                  >
                    <Sparkles size={10} aria-hidden="true" />
                    <span>{isRTL ? tpl.arLabel : tpl.enLabel}</span>
                  </button>
                ))}
              </div>
            </div>
            <textarea
              rows={3}
              maxLength={4000}
              disabled={publishing}
              placeholder={isRTL ? 'اكتب وصفاً تفصيلياً عن الفيديو وأسلوب المعلم في الشرح والتلاوة...' : 'Write a helpful description of this video...'}
              value={composer.description}
              onChange={(e) => setComposer((p) => ({ ...p, description: e.target.value }))}
              className="w-full rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-xs text-[var(--wn-text-primary)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px]">
            <label className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)] cursor-pointer">
              <input
                type="checkbox"
                checked={composer.autoApprove}
                onChange={(e) => setComposer((p) => ({ ...p, autoApprove: e.target.checked }))}
                className="w-4 h-4 accent-[var(--wn-emerald)]"
              />
              <span>{isRTL ? 'اعتماد ونشر فوري للطلاب' : 'Publish & approve immediately'}</span>
            </label>
            <label className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)] cursor-pointer">
              <input
                type="checkbox"
                checked={composer.isPinned}
                onChange={(e) => setComposer((p) => ({ ...p, isPinned: e.target.checked }))}
                className="w-4 h-4 accent-[var(--wn-gold)]"
              />
              <span>{isRTL ? 'تثبيت أعلى الملف' : 'Pin to top'}</span>
            </label>
            <label className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)] cursor-pointer">
              <input
                type="checkbox"
                checked={composer.setAsPrimaryRecitation}
                onChange={(e) => setComposer((p) => ({ ...p, setAsPrimaryRecitation: e.target.checked }))}
                className="w-4 h-4 accent-[var(--wn-emerald)]"
              />
              <span>{isRTL ? 'تعيين كالفيديو الرئيسي للمعلم' : 'Set as primary video'}</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {selectedFile || composer.title || composer.description ? (
              <button
                type="button"
                disabled={publishing}
                onClick={resetComposer}
                className="min-h-[40px] px-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-text-secondary)]"
              >
                {isRTL ? 'مسح' : 'Clear'}
              </button>
            ) : null}
            <button
              type="submit"
              disabled={publishing}
              className="min-h-[42px] px-4 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-2 disabled:opacity-60"
            >
              {publishing ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />}
              <span>
                {publishing
                  ? (publishStage || (isRTL ? 'جاري النشر...' : 'Publishing...'))
                  : (isRTL ? 'رفع ونشر الفيديو في صفحة المعلم' : 'Upload & Publish to Profile')}
              </span>
            </button>
          </div>
        </form>
      ) : null}

      {/* Existing Portfolio Items List */}
      {loading && items.length === 0 ? (
        <div className="py-6 text-center text-xs text-[var(--wn-text-secondary)]">
          <Loader2 size={18} className="animate-spin inline-block me-2" aria-hidden="true" />
          <span>{isRTL ? 'جارٍ تحميل فيديوهات وأعمال المعلم...' : 'Loading teacher portfolio...'}</span>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-6 text-center text-xs text-[var(--wn-text-secondary)]">
          {isRTL
            ? 'لا توجد فيديوهات أو تلاوات منشورة في معرض هذا المعلم بعد — ارفع أول فيديو مع عنوان ووصف من الأعلى.'
            : 'No portfolio items yet — upload the first video with title and description above.'}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const isEditing = editingId === String(item._id);
            const isBusy = busyItemId === String(item._id);
            const statusTone = item.status === 'approved'
              ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
              : item.status === 'rejected'
                ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                : 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]';

            return (
              <article
                key={item._id}
                className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className={`rounded-full px-2.5 py-0.5 font-extrabold ${statusTone}`}>
                        {item.status === 'approved'
                          ? (isRTL ? 'منشور للطلاب' : 'Live')
                          : item.status === 'rejected'
                            ? (isRTL ? 'مرفوض' : 'Rejected')
                            : (isRTL ? 'قيد المراجعة' : 'Pending')}
                      </span>
                      {item.isPinned ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 font-extrabold text-[var(--wn-badge-gold-text)]">
                          <Pin size={10} aria-hidden="true" />
                          <span>{isRTL ? 'مثبّت' : 'Pinned'}</span>
                        </span>
                      ) : null}
                      {item.isMotionGraphicOrScreen ? (
                        <span className="rounded-full bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] px-2 py-0.5 font-bold text-[var(--wn-text-secondary)]">
                          {isRTL ? 'موشن جرافيك / مصحف' : 'Motion Graphic'}
                        </span>
                      ) : null}
                      {item.durationSeconds > 0 ? (
                        <span className="rounded-full bg-[var(--wn-surface-soft)] px-2 py-0.5 font-bold text-[var(--wn-text-secondary)]">
                          {formatDurationBadge(item.durationSeconds)}
                        </span>
                      ) : null}
                      <span className="inline-flex items-center gap-1 text-[var(--wn-text-tertiary)]">
                        <Eye size={11} aria-hidden="true" /> {item.playsCount || 0}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[var(--wn-text-tertiary)]">
                        <Heart size={11} aria-hidden="true" /> {item.likesCount || 0}
                      </span>
                    </div>
                    <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">{item.title}</h4>
                    {(item.surah || item.riwayah || item.collectionName) ? (
                      <p className="text-[11px] font-semibold text-[var(--wn-emerald)]">
                        {[item.collectionName, item.surah, item.riwayah].filter(Boolean).join(' · ')}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => (isEditing ? setEditingId('') : startEditItem(item))}
                      className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] font-bold inline-flex items-center gap-1"
                    >
                      <Edit3 size={13} aria-hidden="true" />
                      <span>{isEditing ? (isRTL ? 'إغلاق التعديل' : 'Cancel') : (isRTL ? 'تعديل الوصف / الملف' : 'Edit')}</span>
                    </button>

                    {item.status !== 'approved' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickPatch(
                          item._id,
                          { status: 'approved' },
                          isRTL ? 'تم اعتماد ونشر العمل فوراً' : 'Item approved and live'
                        )}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] font-bold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>{isRTL ? 'اعتماد ونشر' : 'Approve'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickPatch(
                          item._id,
                          { isPinned: !item.isPinned },
                          item.isPinned
                            ? (isRTL ? 'تم إلغاء التثبيت' : 'Unpinned')
                            : (isRTL ? 'تم تثبيت الفيديو أعلى صفحة المعلم' : 'Pinned to top')
                        )}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] font-bold inline-flex items-center gap-1"
                      >
                        {item.isPinned ? <PinOff size={13} aria-hidden="true" /> : <Pin size={13} aria-hidden="true" />}
                        <span>{item.isPinned ? (isRTL ? 'إلغاء التثبيت' : 'Unpin') : (isRTL ? 'تثبيت' : 'Pin')}</span>
                      </button>
                    )}

                    {['video', 'audio'].includes(item.mediaKind) ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleQuickPatch(
                          item._id,
                          { setAsPrimaryRecitation: true },
                          isRTL ? 'تم تعيينه كالفيديو الرئيسي للمعلم' : 'Set as primary clip'
                        )}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold inline-flex items-center gap-1"
                      >
                        <Star size={13} aria-hidden="true" />
                        <span>{isRTL ? 'تعيين كرئيسي' : 'Set Primary'}</span>
                      </button>
                    ) : null}

                    {item.motionGraphicPrompt ? (
                      <button
                        type="button"
                        onClick={() => void handleCopyPrompt(item.motionGraphicPrompt)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] font-bold inline-flex items-center gap-1"
                      >
                        <Copy size={13} aria-hidden="true" />
                        <span>{isRTL ? 'نسخ برومبت الموشن' : 'Copy Motion Prompt'}</span>
                      </button>
                    ) : null}

                    {confirmDeleteId === String(item._id) ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteItem(item._id)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[var(--wn-danger)] text-[var(--wn-text-inverse)] font-extrabold inline-flex items-center gap-1"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        <span>{isRTL ? 'تأكيد الحذف' : 'Confirm Delete'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(String(item._id))}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] font-bold inline-flex items-center gap-1"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        <span>{isRTL ? 'حذف' : 'Delete'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline media player */}
                {item.mediaPlayUrl ? (
                  item.mediaKind === 'audio' ? (
                    <audio controls preload="none" src={item.mediaPlayUrl} className="w-full h-10" />
                  ) : item.mediaKind === 'image' ? (
                    <img
                      src={item.mediaPlayUrl}
                      alt={item.title}
                      className="max-h-56 rounded-xl border border-[var(--wn-border)] object-contain"
                    />
                  ) : (
                    <video
                      controls
                      preload="metadata"
                      playsInline
                      src={item.mediaPlayUrl}
                      className="w-full max-h-64 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-sunken)] object-contain"
                    />
                  )
                ) : null}

                {/* Description */}
                {!isEditing && item.description ? (
                  <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)] whitespace-pre-line">
                    {item.description}
                  </p>
                ) : null}

                {/* Inline Editor */}
                {isEditing && editDraft ? (
                  <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-3 space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-extrabold text-[var(--wn-heading)] mb-1">
                        {isRTL ? 'عنوان الفيديو / العمل (اكتبه بحرية)' : 'Custom Video Title'}
                      </label>
                      <input
                        type="text"
                        maxLength={140}
                        value={editDraft.title}
                        onChange={(e) => setEditDraft((p) => ({ ...p, title: e.target.value }))}
                        className="w-full min-h-[40px] rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] px-3 text-xs font-bold"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                          {isRTL ? 'تصنيف / شارة مخصصة (اختياري)' : 'Custom Badge (optional)'}
                        </label>
                        <input
                          type="text"
                          list={`${uid}-collections`}
                          placeholder={isRTL ? 'مثال: فيديو تعريفي' : 'e.g. Intro Video'}
                          value={editDraft.collectionName}
                          onChange={(e) => setEditDraft((p) => ({ ...p, collectionName: e.target.value }))}
                          className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                          {isRTL ? 'صيغة العمل' : 'Format'}
                        </label>
                        <select
                          value={editDraft.type}
                          onChange={(e) => setEditDraft((p) => ({ ...p, type: e.target.value }))}
                          className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs"
                        >
                          {ADMIN_MEDIA_TYPES.map((opt) => (
                            <option key={opt.value} value={opt.value}>{isRTL ? opt.ar : opt.en}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                          {isRTL ? 'الحالة' : 'Status'}
                        </label>
                        <select
                          value={editDraft.status}
                          onChange={(e) => setEditDraft((p) => ({ ...p, status: e.target.value }))}
                          className="w-full min-h-[38px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs"
                        >
                          <option value="approved">{isRTL ? 'منشور للطلاب (Approved)' : 'Approved'}</option>
                          <option value="pending">{isRTL ? 'قيد المراجعة (Pending)' : 'Pending'}</option>
                          <option value="rejected">{isRTL ? 'مرفوض (Rejected)' : 'Rejected'}</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        list={`${uid}-surahs`}
                        placeholder={isRTL ? 'السورة (اختياري للتلاوات فقط)' : 'Surah (optional)'}
                        value={editDraft.surah}
                        onChange={(e) => setEditDraft((p) => ({ ...p, surah: e.target.value }))}
                        className="min-h-[36px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs"
                      />
                      <input
                        type="text"
                        list={`${uid}-riwayat`}
                        placeholder={isRTL ? 'الرواية (اختياري)' : 'Riwayah (optional)'}
                        value={editDraft.riwayah}
                        onChange={(e) => setEditDraft((p) => ({ ...p, riwayah: e.target.value }))}
                        className="min-h-[36px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-[var(--wn-heading)] mb-1">
                        {isRTL ? 'وصف الفيديو' : 'Video Description'}
                      </label>
                      <textarea
                        rows={3}
                        maxLength={4000}
                        value={editDraft.description}
                        onChange={(e) => setEditDraft((p) => ({ ...p, description: e.target.value }))}
                        className="w-full rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-2 text-xs"
                      />
                    </div>

                    <label className="block rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface)] p-2.5 text-[11px] cursor-pointer">
                      <strong className="block text-[var(--wn-heading)] mb-1">
                        {editReplacementFile
                          ? (isRTL ? `الملف البديل: ${editReplacementFile.name}` : `Replacement: ${editReplacementFile.name}`)
                          : (isRTL ? 'استبدال ملف الفيديو / ترقية الصوت لفيديو موشن جرافيك (اختياري)' : 'Replace media / upgrade audio to motion video (optional)')}
                      </strong>
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/x-m4a,audio/aac"
                        onChange={(e) => setEditReplacementFile(e.target.files?.[0] || null)}
                        className="block w-full text-[11px]"
                      />
                    </label>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => { setEditingId(''); setEditDraft(null); setEditReplacementFile(null); }}
                        className="min-h-[38px] px-3 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold"
                      >
                        {isRTL ? 'إلغاء' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleSaveEdit(item._id)}
                        className="min-h-[38px] px-4 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        {savingEdit ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
                        <span>{isRTL ? 'حفظ التعديلات' : 'Save Changes'}</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
