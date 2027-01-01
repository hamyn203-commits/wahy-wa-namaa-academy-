import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  GraduationCap,
  Headphones,
  Heart,
  Image as ImageIcon,
  Loader2,
  Mic,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import api from '../../lib/api';
import { apiUrl } from '../../config';
import { getAccessToken, refreshAccessToken } from '../../lib/authSession';
import { uploadFileDirect } from '../../lib/fileUpload';
import {
  extractImagesFromClipboardEvent,
  formatShortBytes,
  readImagesFromNavigatorClipboard,
} from '../../lib/clipboardImage';
import {
  COLLECTION_PRESETS,
  detectMediaDuration,
  suggestCleanTitleFromFilename,
} from '../AdminDashboard/adminMediaPresets';
import WahyVideoPlayer from '../../components/shared/WahyVideoPlayer';
import TeacherShareModal from '../TeacherProfile/TeacherShareModal';
import VoiceTeleprompterModal from './VoiceTeleprompterModal';

const MAX_PARALLEL_MEDIA_FILES = 6;

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function pickRecorderMime() {
  if (typeof window === 'undefined' || !window.MediaRecorder) return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((m) => window.MediaRecorder.isTypeSupported(m)) || '';
}

function buildQueuedFileItem(file, idx = 0, fallbackTitle = '') {
  const cleanSuggested = suggestCleanTitleFromFilename(file?.name || '');
  return {
    id: `q-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    file,
    previewUrl: file ? URL.createObjectURL(file) : '',
    customTitle: cleanSuggested || fallbackTitle || '',
    progress: 0,
    status: 'ready', // ready | uploading | done | error
    errorMessage: '',
  };
}

export default function TeacherPortfolioStudio({
  teacher,
  locale = 'ar',
  isRTL = true,
  toast,
}) {
  const isAr = locale === 'ar';
  const [loading, setLoading] = useState(true);
  const [studio, setStudio] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // Handle customization
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);

  // New work composer (all 6 types + parallel multi-file batch + Ctrl+V images)
  const [composerOpen, setComposerOpen] = useState(false);
  const [workType, setWorkType] = useState('audio_recitation');
  const [title, setTitle] = useState('');
  const [collectionName, setCollectionName] = useState('');
  const [surah, setSurah] = useState('');
  const [riwayah, setRiwayah] = useState('');
  const [description, setDescription] = useState('');
  const [isMotionConfirm, setIsMotionConfirm] = useState(false);
  const [isVisualOnlyConfirm, setIsVisualOnlyConfirm] = useState(false);

  // Queued audio/video files (up to 6 uploaded in parallel)
  const [queuedFiles, setQueuedFiles] = useState([]);
  const queuedFilesRef = useRef([]);

  // Queued gallery images (for photo_post / credential_post / article_post)
  const [galleryFiles, setGalleryFiles] = useState([]);
  const galleryFilesRef = useRef([]);
  const [pastingImage, setPastingImage] = useState(false);

  // Live microphone audio recorder
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [formError, setFormError] = useState('');

  // Inline Edit & Resubmit state
  const [editingItemId, setEditingItemId] = useState('');
  const [editDraft, setEditDraft] = useState({
    title: '',
    collectionName: '',
    surah: '',
    riwayah: '',
    description: '',
    isMotionGraphicOrScreen: false,
    isEducationalVisualOnly: false,
  });
  const [editReplacementFile, setEditReplacementFile] = useState(null);
  const [editReplacementPreviewUrl, setEditReplacementPreviewUrl] = useState('');
  const editPreviewRef = useRef('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editProgress, setEditProgress] = useState(0);
  const [editError, setEditError] = useState('');

  const [busyItemId, setBusyItemId] = useState('');
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const streamRef = useRef(null);
  const multiInputRef = useRef(null);

  const loadStudio = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.get('/api/teacher-portfolio/mine', { auth: true });
      setStudio(data);
      setSlugDraft(data?.teacher?.slug || '');
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر تحميل معرض الأعمال' : 'Could not load portfolio studio'));
    } finally {
      setLoading(false);
    }
  }, [isAr, toast]);

  useEffect(() => {
    loadStudio();
  }, [loadStudio]);

  useEffect(() => {
    queuedFilesRef.current = queuedFiles;
  }, [queuedFiles]);

  useEffect(() => {
    galleryFilesRef.current = galleryFiles;
  }, [galleryFiles]);

  useEffect(() => {
    editPreviewRef.current = editReplacementPreviewUrl;
  }, [editReplacementPreviewUrl]);

  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((tr) => tr.stop());
    queuedFilesRef.current.forEach((q) => {
      if (q?.previewUrl) URL.revokeObjectURL(q.previewUrl);
    });
    galleryFilesRef.current.forEach((g) => {
      if (g?.previewUrl) URL.revokeObjectURL(g.previewUrl);
    });
    if (editPreviewRef.current) URL.revokeObjectURL(editPreviewRef.current);
  }, []);

  const studioTeacher = studio?.teacher || {};
  const isFemale = String(studioTeacher.gender || teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
  const slug = studioTeacher.slug || teacher?.slug || '';
  const teacherId = studioTeacher._id || teacher?._id || '';
  const teacherName = studioTeacher.fullName || teacher?.personalInfo?.fullName || '';
  const maxItems = Number(studio?.maxItems || 150);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://wahywanamaa.com';
  const shareUrl = slug ? `${origin}/${locale}/t/${slug}?ref=${slug}` : `${origin}/${locale}/teachers/${teacherId}`;

  const items = Array.isArray(studio?.items) ? studio.items : [];
  const collections = Array.isArray(studio?.collections) ? studio.collections.filter(Boolean) : [];
  const counts = studio?.counts || { approved: 0, pending: 0, rejected: 0, total: 0 };
  const stats = studioTeacher.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 };

  const visibleItems = items.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (collectionFilter && item.collectionName !== collectionFilter) return false;
    return true;
  });

  const isAudioOrVideoType = ['audio_recitation', 'video_recitation', 'lesson_clip'].includes(workType);
  const isGalleryCapableType = ['photo_post', 'credential_post', 'article_post'].includes(workType);
  const maxGalleryForType = workType === 'photo_post' ? 4 : 2;

  const typeChoices = [
    { id: 'audio_recitation', label: isAr ? 'تلاوة صوتية' : 'Audio Recitation', Icon: Headphones },
    { id: 'video_recitation', label: isAr ? 'فيديو (عنوان مخصص)' : 'Video (Custom Title)', Icon: Video },
    { id: 'lesson_clip', label: isAr ? 'شرح تجويد / درس' : 'Lesson Clip', Icon: GraduationCap },
    { id: 'article_post', label: isAr ? 'منشور وفائدة' : 'Article / Post', Icon: FileText },
    { id: 'photo_post', label: isAr ? 'صور / ألبوم' : 'Photo Album', Icon: ImageIcon },
    { id: 'credential_post', label: isAr ? 'سند أو شهادة' : 'Ijazah / Credential', Icon: Award },
  ];

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast?.success?.(isAr ? 'تم نسخ رابط ملفك العام بنجاح' : 'Portfolio link copied');
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      toast?.error?.(isAr ? 'تعذر النسخ التلقائي' : 'Could not copy link');
    }
  };

  const handleSaveSlug = async (e) => {
    e.preventDefault();
    if (savingSlug) return;
    setSavingSlug(true);
    try {
      const res = await api.patch('/api/teacher-portfolio/mine/slug', { slug: slugDraft }, { auth: true });
      setStudio((prev) => (prev ? ({
        ...prev,
        teacher: { ...prev.teacher, slug: res.slug },
      }) : prev));
      setSlugDraft(res.slug);
      setEditingSlug(false);
      toast?.success?.(isAr ? 'تم تحديث رابطك المختصر بنجاح' : 'Custom handle updated');
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر تحديث الرابط المختصر' : 'Could not update handle'));
    } finally {
      setSavingSlug(false);
    }
  };

  const stopRecording = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }, []);

  const appendQueuedMediaFiles = (fileList) => {
    const incoming = Array.from(fileList || []).filter(Boolean);
    if (!incoming.length) return;
    const remaining = Math.max(0, MAX_PARALLEL_MEDIA_FILES - queuedFiles.length);
    if (remaining <= 0) {
      toast?.error?.(
        isAr
          ? `الحد الأقصى للرفع المتوازي في الدفعة الواحدة هو ${MAX_PARALLEL_MEDIA_FILES} ملفات`
          : `Maximum ${MAX_PARALLEL_MEDIA_FILES} files per parallel batch`
      );
      return;
    }
    const added = incoming.slice(0, remaining).map((file, idx) => buildQueuedFileItem(file, idx, ''));
    setQueuedFiles((prev) => [...prev, ...added]);
    if (!title.trim() && added.length === 1 && added[0].customTitle) {
      setTitle(added[0].customTitle);
    }
    setFormError('');
  };

  const removeQueuedFile = (id) => {
    setQueuedFiles((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((q) => q.id !== id);
    });
  };

  const updateQueuedFile = (id, patch) => {
    setQueuedFiles((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  };

  const appendGalleryImages = (fileList) => {
    const incoming = Array.from(fileList || []).filter((f) => f && String(f.type || '').startsWith('image/'));
    if (!incoming.length) return;
    const remaining = Math.max(0, maxGalleryForType - galleryFiles.length);
    if (remaining <= 0) {
      toast?.error?.(
        isAr ? `الحد الأقصى لهذا النوع هو ${maxGalleryForType} صور` : `Maximum ${maxGalleryForType} images for this type`
      );
      return;
    }
    const added = incoming.slice(0, remaining).map((file, idx) => ({
      id: `img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setGalleryFiles((prev) => [...prev, ...added]);
    setFormError('');
  };

  const removeGalleryImage = (id) => {
    setGalleryFiles((prev) => {
      const target = prev.find((g) => g.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((g) => g.id !== id);
    });
  };

  const handlePasteGalleryEvent = async (event) => {
    if (!isGalleryCapableType) return;
    const images = await extractImagesFromClipboardEvent(event, { allowWebp: true, prefix: 'portfolio-img' });
    if (images.length > 0) {
      event.preventDefault();
      appendGalleryImages(images);
      toast?.success?.(isAr ? 'تم لصق الصورة بنجاح' : 'Image pasted');
    }
  };

  const handlePasteGalleryButton = async () => {
    if (pastingImage || !isGalleryCapableType) return;
    setPastingImage(true);
    try {
      const { files, errorCode } = await readImagesFromNavigatorClipboard({ allowWebp: true, prefix: 'portfolio-img' });
      if (files.length > 0) {
        appendGalleryImages(files);
        toast?.success?.(isAr ? 'تم لصق الصورة من الحافظة' : 'Image pasted from clipboard');
      } else if (errorCode === 'denied') {
        toast?.error?.(isAr ? 'يرجى السماح بصلاحية الحافظة أو استخدم Ctrl+V مباشرة' : 'Allow clipboard permission or press Ctrl+V');
      } else {
        toast?.error?.(isAr ? 'لا توجد صورة في الحافظة حاليًا' : 'No image in clipboard');
      }
    } finally {
      setPastingImage(false);
    }
  };

  // Live microphone audio recorder -> pushes into queuedFiles!
  const startRecording = async () => {
    setFormError('');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setFormError(isAr ? 'المتصفح الحالي لا يدعم التسجيل الصوتي المباشر؛ يمكنك رفع ملف صوتي جاهز.' : 'Live recording is not supported in this browser; upload an audio file instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickRecorderMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const finalMime = (recorder.mimeType || mimeType || 'audio/webm').split(';', 1)[0];
        const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const file = new File([blob], `recitation-${Date.now()}.${ext}`, { type: finalMime });
        const queued = buildQueuedFileItem(file, 0, title.trim() || (isAr ? 'تلاوة مسجّلة مباشرة' : 'Live Recitation'));
        setQueuedFiles((prev) => [...prev, queued].slice(0, MAX_PARALLEL_MEDIA_FILES));
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((tr) => tr.stop());
          streamRef.current = null;
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setFormError(isAr ? 'يرجى السماح بالوصول إلى الميكروفون للتسجيل المباشر.' : 'Please allow microphone access to record directly.');
    }
  };

  const resetComposer = () => {
    stopRecording();
    setTitle('');
    setCollectionName('');
    setSurah('');
    setRiwayah('');
    setDescription('');
    setIsMotionConfirm(false);
    setIsVisualOnlyConfirm(false);
    setQueuedFiles((prev) => {
      prev.forEach((q) => {
        if (q?.previewUrl) URL.revokeObjectURL(q.previewUrl);
      });
      return [];
    });
    setGalleryFiles((prev) => {
      prev.forEach((g) => {
        if (g?.previewUrl) URL.revokeObjectURL(g.previewUrl);
      });
      return [];
    });
    setRecordSeconds(0);
    setUploadProgress(0);
    setFormError('');
  };

  const submitSingleMediaJob = async (job, index, totalCount, useDirectBlob) => {
    const cleanTitle = (
      totalCount > 1
        ? (job.customTitle.trim() || (title.trim() ? `${title.trim()} (${index + 1})` : suggestCleanTitleFromFilename(job.file.name) || `${isAr ? 'مقطع' : 'Clip'} ${index + 1}`))
        : (title.trim() || job.customTitle.trim())
    );
    if (!cleanTitle || cleanTitle.length < 2) {
      throw new Error(isAr ? 'يرجى كتابة عنوان لكل ملف (حرفين على الأقل)' : 'Please enter a title for each clip');
    }

    updateQueuedFile(job.id, { status: 'uploading', progress: 8, errorMessage: '' });
    const durationSeconds = await detectMediaDuration(job.file);

    if (useDirectBlob) {
      const uploaded = await uploadFileDirect(job.file, 'teacher-public', {
        onUploadProgress: (evt) => {
          if (evt?.percentage) {
            updateQueuedFile(job.id, { progress: Math.min(92, Math.round(evt.percentage)) });
          }
        },
      });
      updateQueuedFile(job.id, { progress: 96 });
      const res = await api.post('/api/teacher-portfolio/mine', {
        type: workType,
        title: cleanTitle,
        collectionName: collectionName.trim(),
        surah: surah.trim(),
        riwayah: riwayah.trim(),
        description: description.trim(),
        durationSeconds,
        isMotionGraphicOrScreen: isMotionConfirm,
        mediaRef: uploaded,
      }, { auth: true });
      updateQueuedFile(job.id, { status: 'done', progress: 100 });
      return res;
    }

    const fd = new FormData();
    fd.append('type', workType);
    fd.append('title', cleanTitle);
    fd.append('collectionName', collectionName.trim());
    fd.append('surah', surah.trim());
    fd.append('riwayah', riwayah.trim());
    fd.append('description', description.trim());
    fd.append('durationSeconds', String(durationSeconds));
    fd.append('isMotionGraphicOrScreen', String(isMotionConfirm));
    fd.append('media', job.file);

    let token = getAccessToken();
    if (!token) token = await refreshAccessToken().catch(() => '');
    updateQueuedFile(job.id, { progress: 50 });
    const resp = await fetch(apiUrl('/api/teacher-portfolio/mine'), {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
      body: fd,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error || (isAr ? 'تعذر إرسال العمل' : 'Failed to submit work'));
    updateQueuedFile(job.id, { status: 'done', progress: 100 });
    return data;
  };

  const handleSubmitWork = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError('');

    const isMultiAudioVideo = isAudioOrVideoType && queuedFiles.length > 1;
    if (!isMultiAudioVideo && (!title.trim() || title.trim().length < 2)) {
      setFormError(isAr ? 'يرجى كتابة عنوان واضح للعمل (حرفين على الأقل)' : 'Please enter a clear title (at least 2 characters)');
      return;
    }

    if (isAudioOrVideoType && queuedFiles.length === 0) {
      setFormError(isAr ? 'يرجى اختيار ملف فيديو/صوت واحد أو أكثر أو تسجيل تلاوة بالميكروفون أولًا' : 'Please pick at least one media file or record audio first');
      return;
    }

    if (workType === 'article_post' && description.trim().length < 20) {
      setFormError(isAr ? 'يرجى كتابة محتوى المنشور والفائدة العلمية (20 حرفًا على الأقل)' : 'Please write at least 20 characters for your post');
      return;
    }

    if (workType === 'photo_post' && galleryFiles.length === 0) {
      setFormError(isAr ? 'يرجى اختيار أو لصق صورة واحدة على الأقل (حتى 4 صور) لمنشور الصور' : 'Please select or paste at least 1 photo (up to 4)');
      return;
    }

    if (isFemale && (workType === 'video_recitation' || workType === 'lesson_clip') && !isMotionConfirm) {
      setFormError(isAr ? 'يرجى تأكيد أن الفيديو هو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي' : 'Please confirm the video contains no personal appearance');
      return;
    }

    if (
      isFemale
      && (workType === 'photo_post' || (workType === 'article_post' && galleryFiles.length > 0))
      && !isVisualOnlyConfirm
    ) {
      setFormError(isAr ? 'يرجى تأكيد أن الصور هي شهادات أو إجازات أو لوحات تعليمية فقط بدون أي ظهور شخصي' : 'Please confirm the images are certificates or educational visuals only');
      return;
    }

    setSubmitting(true);
    setUploadProgress(5);
    try {
      const uploadStatus = await api.get('/api/uploads/status').catch(() => ({ driver: 'local' }));
      const useDirectBlob = uploadStatus?.driver === 'vercel-blob';

      if (isAudioOrVideoType) {
        const pendingJobs = queuedFiles.filter((q) => q.status !== 'done');
        const settled = await Promise.allSettled(
          pendingJobs.map((job, idx) => submitSingleMediaJob(job, idx, pendingJobs.length, useDirectBlob))
        );
        const failures = [];
        settled.forEach((res, idx) => {
          if (res.status === 'rejected') {
            const job = pendingJobs[idx];
            const msg = res.reason?.message || (isAr ? 'فشل الرفع' : 'Upload failed');
            updateQueuedFile(job.id, { status: 'error', progress: 0, errorMessage: msg });
            failures.push(`${job.file.name}: ${msg}`);
          }
        });
        const succeededCount = settled.filter((r) => r.status === 'fulfilled').length;
        if (succeededCount > 0) {
          toast?.success?.(
            isAr
              ? (succeededCount === 1
                ? 'تم إرسال عملك لمراجعة الإدارة بنجاح'
                : `تم رفع وإرسال ${succeededCount} أعمال بالتوازي لمراجعة الإدارة بنجاح`)
              : `Submitted ${succeededCount} work(s) in parallel for Admin review`
          );
          await loadStudio();
        }
        if (failures.length > 0) {
          setFormError(failures.join(' · '));
        } else {
          resetComposer();
          setComposerOpen(false);
        }
        return;
      }

      // Article / Photo Album / Credential Post
      let galleryRefs = [];
      let mediaRef;
      if (galleryFiles.length > 0 && useDirectBlob) {
        const bucket = new Array(galleryFiles.length).fill(0);
        const uploadedImgs = await Promise.all(
          galleryFiles.map((g, idx) => uploadFileDirect(g.file, 'teacher-public', {
            onUploadProgress: (evt) => {
              if (evt?.percentage) {
                bucket[idx] = evt.percentage;
                const avg = Math.round(bucket.reduce((s, v) => s + v, 0) / galleryFiles.length);
                setUploadProgress(Math.min(92, avg));
              }
            },
          }))
        );
        galleryRefs = uploadedImgs;
        if (workType === 'credential_post' && uploadedImgs.length === 1) {
          mediaRef = uploadedImgs[0];
          galleryRefs = [];
        }
      }

      if (useDirectBlob || galleryFiles.length === 0) {
        setUploadProgress(96);
        const createdRes = await api.post('/api/teacher-portfolio/mine', {
          type: workType,
          title: title.trim(),
          collectionName: collectionName.trim(),
          description: description.trim(),
          isEducationalVisualOnly: isVisualOnlyConfirm,
          ...(mediaRef ? { mediaRef } : {}),
          ...(galleryRefs.length > 0 ? { galleryRefs } : {}),
        }, { auth: true });
        setUploadProgress(100);
        toast?.success?.(createdRes?.message || (isAr ? 'تم إرسال منشورك لمراجعة الإدارة بنجاح' : 'Submitted for admin review'));
      } else {
        // Local disk multipart fallback
        const fd = new FormData();
        fd.append('type', workType);
        fd.append('title', title.trim());
        fd.append('collectionName', collectionName.trim());
        fd.append('description', description.trim());
        fd.append('isEducationalVisualOnly', String(isVisualOnlyConfirm));
        if (galleryFiles[0]?.file) fd.append('media', galleryFiles[0].file);
        let token = getAccessToken();
        if (!token) token = await refreshAccessToken().catch(() => '');
        setUploadProgress(55);
        const resp = await fetch(apiUrl('/api/teacher-portfolio/mine'), {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
          body: fd,
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data?.error || (isAr ? 'تعذر إرسال العمل' : 'Failed to submit work'));
        setUploadProgress(100);
        toast?.success?.(data?.message || (isAr ? 'تم إرسال عملك لمراجعة الإدارة بنجاح' : 'Submitted for admin review'));
      }

      resetComposer();
      setComposerOpen(false);
      await loadStudio();
    } catch (err) {
      setFormError(err?.message || (isAr ? 'تعذر رفع العمل، يرجى المحاولة مرة أخرى' : 'Upload failed, please try again'));
    } finally {
      setSubmitting(false);
      setUploadProgress(0);
    }
  };

  // Inline Edit & Resubmit handlers
  const openEditItem = (item) => {
    if (editReplacementPreviewUrl) URL.revokeObjectURL(editReplacementPreviewUrl);
    setEditReplacementFile(null);
    setEditReplacementPreviewUrl('');
    setEditError('');
    setEditProgress(0);
    setEditingItemId(item._id);
    setEditDraft({
      title: item.title || '',
      collectionName: item.collectionName || '',
      surah: item.surah || '',
      riwayah: item.riwayah || '',
      description: item.description || '',
      isMotionGraphicOrScreen: Boolean(isFemale && ['video_recitation', 'lesson_clip'].includes(item.type)),
      isEducationalVisualOnly: Boolean(isFemale && ['photo_post', 'credential_post', 'article_post'].includes(item.type)),
    });
  };

  const closeEditItem = () => {
    if (savingEdit) return;
    if (editReplacementPreviewUrl) URL.revokeObjectURL(editReplacementPreviewUrl);
    setEditReplacementFile(null);
    setEditReplacementPreviewUrl('');
    setEditingItemId('');
    setEditError('');
    setEditProgress(0);
  };

  const handleSaveItemEdit = async (event, item) => {
    event.preventDefault();
    if (savingEdit) return;
    setEditError('');

    const cleanTitle = editDraft.title.trim();
    if (cleanTitle.length < 2) {
      setEditError(isAr ? 'يرجى كتابة عنوان واضح للعمل (حرفين على الأقل)' : 'Please enter a clear title (at least 2 characters)');
      return;
    }

    const isVideoItem = item.type === 'video_recitation' || item.type === 'lesson_clip';
    const isImageItem = item.type === 'photo_post' || item.type === 'credential_post' || item.type === 'article_post';

    if (editReplacementFile && isFemale && isVideoItem && !editDraft.isMotionGraphicOrScreen) {
      setEditError(isAr ? 'يرجى تأكيد أن الفيديو البديل هو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي' : 'Please confirm the replacement video contains no personal appearance');
      return;
    }
    if (editReplacementFile && isFemale && isImageItem && !editDraft.isEducationalVisualOnly) {
      setEditError(isAr ? 'يرجى تأكيد أن الصورة البديلة هي شهادة أو لوحة تعليمية فقط بدون ظهور شخصي' : 'Please confirm the replacement image is educational/certificate only');
      return;
    }

    setSavingEdit(true);
    setEditProgress(editReplacementFile ? 10 : 50);
    try {
      const durationSeconds = editReplacementFile ? await detectMediaDuration(editReplacementFile) : undefined;
      const uploadStatus = editReplacementFile
        ? await api.get('/api/uploads/status').catch(() => ({ driver: 'local' }))
        : { driver: 'local' };
      const useDirectBlob = Boolean(editReplacementFile) && uploadStatus?.driver === 'vercel-blob';

      let resData;
      if (!editReplacementFile || useDirectBlob) {
        let mediaRef;
        if (editReplacementFile && useDirectBlob) {
          mediaRef = await uploadFileDirect(editReplacementFile, 'teacher-public', {
            onUploadProgress: (evt) => {
              if (evt?.percentage) setEditProgress(Math.min(92, Math.round(evt.percentage)));
            },
          });
        }
        setEditProgress(96);
        resData = await api.patch(`/api/teacher-portfolio/mine/${item._id}`, {
          title: cleanTitle,
          collectionName: editDraft.collectionName.trim(),
          surah: editDraft.surah.trim(),
          riwayah: editDraft.riwayah.trim(),
          description: editDraft.description.trim(),
          ...(durationSeconds ? { durationSeconds } : {}),
          ...(editReplacementFile && isVideoItem ? { isMotionGraphicOrScreen: editDraft.isMotionGraphicOrScreen } : {}),
          ...(editReplacementFile && isImageItem ? { isEducationalVisualOnly: editDraft.isEducationalVisualOnly } : {}),
          ...(mediaRef ? { mediaRef } : {}),
        }, { auth: true });
      } else {
        const fd = new FormData();
        fd.append('title', cleanTitle);
        fd.append('collectionName', editDraft.collectionName.trim());
        fd.append('surah', editDraft.surah.trim());
        fd.append('riwayah', editDraft.riwayah.trim());
        fd.append('description', editDraft.description.trim());
        if (durationSeconds) fd.append('durationSeconds', String(durationSeconds));
        if (isVideoItem) fd.append('isMotionGraphicOrScreen', String(editDraft.isMotionGraphicOrScreen));
        if (isImageItem) fd.append('isEducationalVisualOnly', String(editDraft.isEducationalVisualOnly));
        fd.append('media', editReplacementFile);

        let token = getAccessToken();
        if (!token) token = await refreshAccessToken().catch(() => '');
        setEditProgress(55);
        const resp = await fetch(apiUrl(`/api/teacher-portfolio/mine/${item._id}`), {
          method: 'PATCH',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
          body: fd,
        });
        const parsed = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(parsed?.error || (isAr ? 'تعذر حفظ التعديل' : 'Could not save changes'));
        resData = parsed;
      }

      setEditProgress(100);
      toast?.success?.(
        resData?.message
          || (isAr ? 'تم حفظ التعديلات وإرسال العمل لمراجعة الإدارة بنجاح' : 'Changes saved and resubmitted for Admin review')
      );
      closeEditItem();
      await loadStudio();
    } catch (err) {
      setEditError(err?.message || (isAr ? 'تعذر حفظ التعديلات' : 'Could not update item'));
    } finally {
      setSavingEdit(false);
      setEditProgress(0);
    }
  };

  const handleTogglePin = async (item) => {
    if (busyItemId) return;
    setBusyItemId(item._id);
    try {
      await api.patch(`/api/teacher-portfolio/mine/${item._id}`, { isPinned: !item.isPinned }, { auth: true });
      toast?.success?.(!item.isPinned
        ? (isAr ? 'تم تثبيت العمل في أعلى معرضك' : 'Pinned to top of your portfolio')
        : (isAr ? 'تم إلغاء التثبيت' : 'Unpinned'));
      await loadStudio();
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر تحديث التثبيت' : 'Could not update pin'));
    } finally {
      setBusyItemId('');
    }
  };

  const handleDelete = async (item) => {
    if (busyItemId) return;
    if (!window.confirm(isAr ? `هل تريد حذف «${item.title}» نهائيًا من معرضك؟` : `Delete "${item.title}" permanently?`)) {
      return;
    }
    setBusyItemId(item._id);
    try {
      await api.delete(`/api/teacher-portfolio/mine/${item._id}`, { auth: true });
      toast?.success?.(isAr ? 'تم حذف العمل من المعرض' : 'Portfolio item deleted');
      if (editingItemId === item._id) closeEditItem();
      await loadStudio();
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر حذف العمل' : 'Could not delete item'));
    } finally {
      setBusyItemId('');
    }
  };

  const acceptByType = workType === 'audio_recitation'
    ? 'audio/mpeg,audio/wav,audio/ogg,audio/webm,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a,.ogg,.webm'
    : isGalleryCapableType
      ? 'image/jpeg,image/png,image/webp'
      : 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';

  const acceptForExistingItem = (item) => {
    if (item.type === 'audio_recitation') return 'audio/mpeg,audio/wav,audio/ogg,audio/webm,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a,.ogg,.webm';
    if (['photo_post', 'credential_post', 'article_post'].includes(item.type)) return 'image/jpeg,image/png,image/webp';
    return 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';
  };

  return (
    <div className="space-y-6" dir={isRTL ? 'rtl' : 'ltr'}>
      {/* 1. Shareable Portfolio Link & Impact Header */}
      <section className="rounded-2xl border border-[var(--wn-gold)]/40 bg-gradient-to-br from-[var(--wn-emerald-deep)] to-[var(--wn-emerald-dark)] p-5 md:p-6 text-[var(--wn-mark-ivory)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-gold)]/40 bg-white/10 px-3 py-1 text-xs font-bold text-[var(--wn-gold-soft)]">
              <QrCode size={13} aria-hidden="true" />
              <span>{isAr ? 'معرض أعمالك الحي ورابط المشاركة العام' : 'Your Living Portfolio & Public Share Link'}</span>
            </span>
            <h2 className="text-xl font-black text-[var(--wn-white)]">
              {isAr ? 'شارك تلاواتك وشروحاتك ومنشوراتك واجذب طلابك برابطك الخاص' : 'Share your recitations, lessons & posts with your custom link'}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--wn-mint)] max-w-2xl">
              {isAr
                ? `يمكنك إضافة حتى ${maxItems} عملاً (تلاوات صوتية ومرئية، شروحات تجويد، منشورات علمية، ألبومات صور، وشهادات) مع إمكانية رفع حتى ${MAX_PARALLEL_MEDIA_FILES} ملفات بالتوازي وتعديل أي عمل في أي وقت.`
                : `Publish up to ${maxItems} works (audio & video recitations, lesson clips, scholarly posts, photo albums & certificates), upload up to ${MAX_PARALLEL_MEDIA_FILES} files in parallel, and edit any item anytime.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-gold)] px-4 py-2 text-xs font-extrabold text-[var(--wn-emerald-deep)] hover:opacity-95"
            >
              <QrCode size={15} aria-hidden="true" />
              <span>{isAr ? 'بطاقة الـ QR والمشاركة' : 'Share & QR Card'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTeleprompterOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wn-gold)]/60 bg-white/15 px-4 py-2 text-xs font-extrabold text-[var(--wn-white)] hover:bg-white/25"
            >
              <Sparkles size={15} className="text-[var(--wn-gold-soft)]" aria-hidden="true" />
              <span>{isAr ? 'الملقّن الصوتي (موشن جرافيك)' : 'Voice Teleprompter'}</span>
            </button>
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[var(--wn-emerald-deep)] hover:opacity-95"
            >
              <Plus size={15} aria-hidden="true" />
              <span>{isAr ? 'إضافة أعمال أو منشورات جديدة' : 'Add new work'}</span>
            </button>
          </div>
        </div>

        {/* Short URL bar + Custom Handle editor */}
        <div className="rounded-xl border border-white/15 bg-black/20 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="min-w-0 flex-1 truncate text-xs font-bold text-[var(--wn-gold-soft)]" dir="ltr">
              {shareUrl}
            </code>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/25"
              >
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span>{copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ الرابط' : 'Copy')}</span>
              </button>
              <Link
                to={slug ? `/${locale}/t/${slug}` : `/${locale}/teachers/${teacherId}`}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/25 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/10"
              >
                <ExternalLink size={14} aria-hidden="true" />
                <span>{isAr ? 'معاينة ملفي' : 'View public page'}</span>
              </Link>
              <button
                type="button"
                onClick={() => setEditingSlug((v) => !v)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/25 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/10"
              >
                <Edit3 size={14} aria-hidden="true" />
                <span>{isAr ? 'تخصيص الرابط' : 'Customize link'}</span>
              </button>
            </div>
          </div>

          {editingSlug && (
            <form onSubmit={handleSaveSlug} className="flex flex-wrap items-center gap-2 border-t border-white/15 pt-2.5">
              <span className="text-xs text-[var(--wn-mint)]" dir="ltr">/t/</span>
              <input
                type="text"
                dir="ltr"
                value={slugDraft}
                onChange={(e) => setSlugDraft(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                placeholder="sheikh-ahmed-mansour"
                className="min-h-[38px] flex-1 rounded-lg border border-white/25 bg-white/10 px-3 text-xs font-bold text-white placeholder:text-white/50"
              />
              <button
                type="submit"
                disabled={savingSlug}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--wn-gold)] px-3.5 text-xs font-extrabold text-[var(--wn-emerald-deep)] disabled:opacity-50"
              >
                {savingSlug ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
                <span>{isAr ? 'حفظ الرابط' : 'Save handle'}</span>
              </button>
            </form>
          )}
        </div>

        {/* Live Impact Counters */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { icon: Eye, val: stats.viewsCount || 0, label: isAr ? 'زيارات ملفك' : 'Profile views' },
            { icon: Headphones, val: stats.totalPlays || 0, label: isAr ? 'تشغيل تلاواتك' : 'Total plays' },
            { icon: Heart, val: stats.totalLikes || 0, label: isAr ? 'الإعجابات' : 'Likes' },
            { icon: Users, val: stats.referralTrialsCount || 0, label: isAr ? 'حجوزات من رابطك' : 'Link bookings' },
          ].map(({ icon: Icon, val, label }) => (
            <div key={label} className="rounded-xl border border-white/15 bg-white/10 p-3">
              <div className="flex items-center gap-1.5 text-[var(--wn-gold-soft)]">
                <Icon size={15} aria-hidden="true" />
                <strong className="text-lg font-black text-white">{val}</strong>
              </div>
              <small className="text-xs text-[var(--wn-mint)]">{label}</small>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Add New Portfolio Work Composer (6 Types + Parallel Batch Upload + Mic + Ctrl+V) */}
      {composerOpen && (
        <section
          onPaste={isGalleryCapableType ? handlePasteGalleryEvent : undefined}
          className="rounded-2xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] p-5 md:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-[var(--wn-heading)]">
                {isAr ? 'إضافة أعمال أو منشورات جديدة إلى معرضك العام' : 'Add new works or posts to your portfolio'}
              </h3>
              <p className="mt-1 text-xs text-[var(--wn-text-secondary)]">
                {isAr
                  ? `يمكنك رفع حتى ${MAX_PARALLEL_MEDIA_FILES} فيديوهات أو تسجيلات صوتية معًا بالتوازي بعناوين مخصصة، وكل عمل يمر بمراجعة الإدارة قبل النشر.`
                  : `Upload up to ${MAX_PARALLEL_MEDIA_FILES} videos or audio files in parallel with custom titles — all items go through Admin review before publishing.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => { resetComposer(); setComposerOpen(false); }}
              className="wn-btn wn-btn--secondary min-h-[38px] text-xs"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>
          </div>

          <div className="rounded-xl border border-[var(--wn-gold)]/40 bg-[var(--wn-gold-soft)] p-3.5 text-xs text-[var(--wn-badge-gold-text)] flex items-start gap-2.5">
            <ShieldCheck size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong>{isAr ? 'سياسة الجودة والخصوصية:' : 'Quality & Privacy Policy:'}</strong>
              <p className="mt-0.5 leading-relaxed">
                {isFemale
                  ? (isAr
                    ? 'للمعلّمات: يُرحّب بالتلاوات الصوتية النقية وفيديوهات الموشن جرافيك أو تسجيل شاشة المصحف واللوحات والشهادات التعليمية فقط (بلا ظهور شخصي)، ويُمنع إدراج أرقام هواتف أو روابط تواصل شخصية. كل عمل يُراجع إداريًا قبل النشر.'
                    : 'Female tutors may publish audio recitations, motion-graphic/Mushaf screen videos, scholarly posts, and certificate/educational graphics only (no personal appearance). Contact info is prohibited. All works require Admin review.')
                  : (isAr
                    ? 'يُمنع إدراج أرقام هواتف أو روابط واتساب/تواصل خارجية في العنوان أو الوصف، ويمرّ كل عمل بمراجعة الإدارة قبل النشر.'
                    : 'External phone numbers and social links are not allowed. Every work requires Admin review before publication.')}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitWork} className="space-y-4">
            {/* 6 Content Type Selector */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {typeChoices.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    stopRecording();
                    setWorkType(id);
                    setQueuedFiles((prev) => {
                      prev.forEach((q) => {
                        if (q?.previewUrl) URL.revokeObjectURL(q.previewUrl);
                      });
                      return [];
                    });
                    setGalleryFiles((prev) => {
                      prev.forEach((g) => {
                        if (g?.previewUrl) URL.revokeObjectURL(g.previewUrl);
                      });
                      return [];
                    });
                    setFormError('');
                  }}
                  aria-pressed={workType === id}
                  className={`flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-extrabold transition ${
                    workType === id
                      ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                      : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
                  }`}
                >
                  <Icon size={14} aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="pf-title" className="block text-xs font-bold text-[var(--wn-heading)]">
                  {isAudioOrVideoType && queuedFiles.length > 1
                    ? (isAr ? 'عنوان عام افتراضي للدفعة (اختياري — يمكنك تخصيص عنوان كل ملف أدناه)' : 'Default batch title (optional — customize each clip below)')
                    : (isAr ? 'عنوان العمل أو المنشور *' : 'Work title *')}
                </label>
                <input
                  id="pf-title"
                  required={!(isAudioOrVideoType && queuedFiles.length > 1)}
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={
                    workType === 'article_post'
                      ? (isAr ? 'مثال: 3 خطوات عملية لإتقان أحكام الغنة في 5 دقائق' : 'e.g. 3 practical steps to master Ghunnah')
                      : (isAr ? 'مثال: فيديو تعريفي | سورة مريم برواية حفص | شرح أحكام الإخفاء' : 'e.g. Self Intro · Surah Maryam · Tajweed Lesson')
                  }
                  className="input-field mt-1 w-full"
                />
              </div>

              <div className="sm:col-span-2 space-y-1.5">
                <label htmlFor="pf-collection" className="block text-xs font-bold text-[var(--wn-heading)]">
                  {isAr ? 'السلسلة أو التصنيف (اختياري — ينظّم معرضك للطلاب)' : 'Series / Collection (optional)'}
                </label>
                <input
                  id="pf-collection"
                  maxLength={80}
                  value={collectionName}
                  onChange={(e) => setCollectionName(e.target.value)}
                  placeholder={isAr ? 'مثال: فيديو تعريفي · تلاوات خاشعة · شرح التجويد · إجازاتي' : 'e.g. Self Intro · Tajweed Tips · Recitations'}
                  className="input-field w-full"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[...new Set([...collections, ...COLLECTION_PRESETS])].slice(0, 8).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCollectionName(preset)}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-bold transition ${
                        collectionName === preset
                          ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                          : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] hover:border-[var(--wn-emerald)]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {isAudioOrVideoType && (
                <>
                  <div>
                    <label htmlFor="pf-surah" className="block text-xs font-bold text-[var(--wn-heading)]">
                      {isAr ? 'اسم السورة (اختياري)' : 'Surah name (optional)'}
                    </label>
                    <input
                      id="pf-surah"
                      maxLength={80}
                      value={surah}
                      onChange={(e) => setSurah(e.target.value)}
                      placeholder={isAr ? 'مثال: سورة الشرح، سورة الملك' : 'e.g. Surah Al-Mulk'}
                      className="input-field mt-1 w-full"
                    />
                  </div>

                  <div>
                    <label htmlFor="pf-riwayah" className="block text-xs font-bold text-[var(--wn-heading)]">
                      {isAr ? 'الرواية / المقام (اختياري)' : 'Riwayah / style (optional)'}
                    </label>
                    <input
                      id="pf-riwayah"
                      maxLength={80}
                      value={riwayah}
                      onChange={(e) => setRiwayah(e.target.value)}
                      placeholder={isAr ? 'مثال: حفص عن عاصم، ورش عن نافع' : 'e.g. Hafs an Asim'}
                      className="input-field mt-1 w-full"
                    />
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label htmlFor="pf-desc" className="block text-xs font-bold text-[var(--wn-heading)]">
                  {workType === 'article_post'
                    ? (isAr ? 'محتوى المنشور والفائدة العلمية *' : 'Post content *')
                    : (isAr ? 'وصف مختصر أو فائدة تعليمية (اختياري)' : 'Short description or takeaway (optional)')}
                </label>
                <textarea
                  id="pf-desc"
                  rows={workType === 'article_post' ? 5 : 3}
                  maxLength={workType === 'article_post' ? 2400 : 1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={
                    workType === 'article_post'
                      ? (isAr ? 'اكتب فائدة تجويدية، نصيحة لحفظ القرآن، أو قصة نجاح مع طلابك (بدون أرقام هواتف أو روابط)...' : 'Share a Tajweed insight, Hifz guide, or teaching note...')
                      : (isAr ? 'اذكر ما سيتعلمه الطالب أو نبذة عن هذا المقطع (بدون أرقام هواتف أو روابط خارجية)' : 'Describe what students will hear or learn')
                  }
                  className="input-field mt-1 w-full"
                />
              </div>
            </div>

            {isFemale && (workType === 'video_recitation' || workType === 'lesson_clip') && (
              <label className="flex items-start gap-2.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-xs font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isMotionConfirm}
                  onChange={(e) => setIsMotionConfirm(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {isAr
                    ? 'أؤكد أن الفيديوهات المختارة هي موشن جرافيك صوتي أو شرح على مصحف رقمي دون أي ظهور شخصي.'
                    : 'I confirm these videos are motion graphics or digital Mushaf screen recordings with no personal appearance.'}
                </span>
              </label>
            )}

            {isFemale && (workType === 'photo_post' || (workType === 'article_post' && galleryFiles.length > 0)) && (
              <label className="flex items-start gap-2.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-xs font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isVisualOnlyConfirm}
                  onChange={(e) => setIsVisualOnlyConfirm(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  {isAr
                    ? 'أؤكد أن الصور هي شهادات أو إجازات أو لوحات تعليمية فقط بدون أي صور شخصية.'
                    : 'I confirm these images are certificates, Ijazah scans, or educational visuals only (no personal photos).'}
                </span>
              </label>
            )}

            {/* Media Picker Area: Audio/Video Parallel Batch + Mic OR Gallery/Certificate Images + Ctrl+V */}
            {isAudioOrVideoType ? (
              <div className="space-y-3">
                <div className="grid gap-3 md:grid-cols-2">
                  {workType === 'audio_recitation' && (
                    <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
                          <Mic size={15} aria-hidden="true" />
                          <span>{isAr ? 'تسجيل تلاوة مباشرة بالميكروفون' : 'Live Microphone Recorder'}</span>
                        </span>
                        <span className="font-mono text-xs font-bold text-[var(--wn-heading)]">{formatClock(recordSeconds)}</span>
                      </div>

                      {!recording ? (
                        <button
                          type="button"
                          onClick={startRecording}
                          className="wn-btn wn-btn--primary min-h-[42px] w-full text-xs"
                        >
                          <Mic size={15} aria-hidden="true" />
                          <span>{isAr ? 'ابدأ التسجيل وإضافته للقائمة' : 'Start Recording'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={stopRecording}
                          className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--wn-danger)] px-4 text-xs font-extrabold text-white"
                        >
                          <Square size={14} fill="currentColor" aria-hidden="true" />
                          <span>{isAr ? 'إيقاف التسجيل وحفظه' : 'Stop & Save Recording'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  <div
                    className={`flex flex-col justify-center gap-2.5 rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 text-xs ${
                      workType !== 'audio_recitation' ? 'md:col-span-2' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--wn-heading)]">
                        <Upload size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                        <span>
                          {isAr
                            ? `اختر ملفًا أو حتى ${MAX_PARALLEL_MEDIA_FILES} ملفات للرفع معًا بالتوازي (${queuedFiles.length}/${MAX_PARALLEL_MEDIA_FILES})`
                            : `Select 1 to ${MAX_PARALLEL_MEDIA_FILES} files to upload in parallel (${queuedFiles.length}/${MAX_PARALLEL_MEDIA_FILES})`}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={submitting || queuedFiles.length >= MAX_PARALLEL_MEDIA_FILES}
                        onClick={() => multiInputRef.current?.click()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--wn-emerald-soft)] px-3 text-xs font-extrabold text-[var(--wn-badge-emerald-text)] disabled:opacity-50"
                      >
                        <Plus size={14} aria-hidden="true" />
                        <span>{queuedFiles.length > 0 ? (isAr ? 'إضافة ملف آخر بالتوازي' : 'Add Another File') : (isAr ? 'اختيار الملفات' : 'Choose Files')}</span>
                      </button>
                    </div>
                    <input
                      ref={multiInputRef}
                      id="pf-media-file"
                      type="file"
                      multiple
                      accept={acceptByType}
                      disabled={submitting}
                      onChange={(e) => {
                        appendQueuedMediaFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                    <p className="text-xs text-[var(--wn-text-secondary)]">
                      {isAr
                        ? 'يمكنك اختيار فيديو التلاوة + فيديو التعريف بالنفس + شرح التجويد في نفس الوقت، وتخصيص عنوان مستقل لكل ملف.'
                        : 'Select multiple clips at once (e.g. Recitation + Self Intro + Lesson) and assign each its own title.'}
                    </p>
                  </div>
                </div>

                {/* Queued Files Cards with Inline Preview, Custom Title & Live % Progress */}
                {queuedFiles.length > 0 && (
                  <div className="grid gap-3 md:grid-cols-2">
                    {queuedFiles.map((q, idx) => {
                      const isVid = String(q.file?.type || '').startsWith('video/');
                      return (
                        <div
                          key={q.id}
                          className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-extrabold text-[var(--wn-heading)]">
                              {idx + 1}. {q.file?.name} ({formatShortBytes(q.file?.size)})
                            </span>
                            {!submitting && (
                              <button
                                type="button"
                                onClick={() => removeQueuedFile(q.id)}
                                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-text-danger)]"
                                aria-label={isAr ? 'إزالة الملف' : 'Remove file'}
                              >
                                <X size={13} aria-hidden="true" />
                              </button>
                            )}
                          </div>

                          <input
                            type="text"
                            maxLength={140}
                            disabled={submitting}
                            value={q.customTitle}
                            onChange={(e) => updateQueuedFile(q.id, { customTitle: e.target.value })}
                            placeholder={
                              isAr
                                ? `عنوان مخصص للملف #${idx + 1} (مثال: فيديو تعريفي / سورة الشرح)`
                                : `Custom title for file #${idx + 1}`
                            }
                            className="input-field w-full text-xs py-1.5"
                          />

                          {q.previewUrl && isVid && (
                            <WahyVideoPlayer
                              src={q.previewUrl}
                              title={q.customTitle || q.file?.name}
                              locale={locale}
                              compact
                            />
                          )}
                          {q.previewUrl && !isVid && (
                            <audio src={q.previewUrl} controls className="w-full" />
                          )}

                          {(q.status === 'uploading' || q.status === 'done' || q.status === 'error') && (
                            <div className="space-y-1">
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                                <div
                                  className={`h-full transition-all ${
                                    q.status === 'error' ? 'bg-[var(--wn-danger)]' : 'bg-[var(--wn-emerald)]'
                                  }`}
                                  style={{ width: `${q.progress}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-xs font-bold">
                                <span className={q.status === 'error' ? 'text-[var(--wn-text-danger)]' : 'text-[var(--wn-badge-emerald-text)]'}>
                                  {q.status === 'done'
                                    ? (isAr ? '✓ تم الرفع والإرسال' : '✓ Submitted')
                                    : q.status === 'error'
                                      ? q.errorMessage
                                      : (isAr ? `جاري الرفع (${q.progress}%)…` : `Uploading (${q.progress}%)…`)}
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* Photo Post / Credential Post / Article Optional Images with Multi-Select & Ctrl+V Paste */
              <div className="rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <ImageIcon size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                    <strong className="text-[var(--wn-heading)]">
                      {workType === 'photo_post'
                        ? (isAr ? `صور الألبوم (${galleryFiles.length}/${maxGalleryForType}) — يمكنك اللصق بـ Ctrl+V` : `Album Photos (${galleryFiles.length}/${maxGalleryForType}) — Ctrl+V supported`)
                        : (isAr ? `إرفاق صورة شهادة أو لوحة تعليمية — اختياري (${galleryFiles.length}/${maxGalleryForType})` : `Attach optional certificate/visual (${galleryFiles.length}/${maxGalleryForType})`)}
                    </strong>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={submitting || pastingImage || galleryFiles.length >= maxGalleryForType}
                      onClick={handlePasteGalleryButton}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] disabled:opacity-50"
                    >
                      {pastingImage ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <ClipboardPaste size={13} aria-hidden="true" />}
                      <span>{isAr ? 'لصق صورة' : 'Paste Image'}</span>
                    </button>
                    <label
                      htmlFor="pf-gallery-files"
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--wn-emerald-soft)] px-3 text-xs font-bold text-[var(--wn-badge-emerald-text)] cursor-pointer ${
                        (submitting || galleryFiles.length >= maxGalleryForType) ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <Upload size={13} aria-hidden="true" />
                      <span>{isAr ? 'اختيار صور' : 'Pick Images'}</span>
                      <input
                        id="pf-gallery-files"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        multiple
                        disabled={submitting || galleryFiles.length >= maxGalleryForType}
                        className="sr-only"
                        onChange={(e) => {
                          appendGalleryImages(e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>

                {galleryFiles.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {galleryFiles.map((g) => (
                      <div key={g.id} className="relative overflow-hidden rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)]">
                        <img src={g.previewUrl} alt={g.file?.name || 'preview'} className="h-28 w-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removeGalleryImage(g.id)}
                          className="absolute top-1.5 end-1.5 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--wn-emerald-deep)] text-white"
                          aria-label={isAr ? 'إزالة الصورة' : 'Remove image'}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {formError && (
              <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3 text-xs font-bold text-[var(--wn-status-danger-text)] flex items-center gap-2">
                <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            {submitting && !isAudioOrVideoType && uploadProgress > 0 && (
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                  <div
                    className="h-full bg-[var(--wn-emerald)] transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
                <p className="text-xs text-[var(--wn-text-secondary)]">
                  {isAr ? `جاري الرفع والإرسال للمراجعة (${uploadProgress}%)…` : `Uploading (${uploadProgress}%)…`}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="submit"
                disabled={submitting || recording}
                className="wn-btn wn-btn--primary min-h-[44px] px-5 text-xs font-extrabold disabled:opacity-50"
              >
                {submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                <span>
                  {submitting
                    ? (isAr ? 'جاري الرفع والإرسال…' : 'Uploading & Submitting…')
                    : (isAudioOrVideoType && queuedFiles.length > 1)
                      ? (isAr ? `رفع وإرسال ${queuedFiles.length} أعمال بالتوازي لمراجعة الإدارة` : `Upload & Submit ${queuedFiles.length} Clips in Parallel`)
                      : (isAr ? 'إرسال العمل لمراجعة الإدارة' : 'Submit for Admin Review')}
                </span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* 3. My Works List */}
      <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'all', label: `${isAr ? 'الكل' : 'All'} (${counts.total})` },
              { id: 'approved', label: `${isAr ? 'منشور' : 'Published'} (${counts.approved})` },
              { id: 'pending', label: `${isAr ? 'قيد المراجعة' : 'Pending'} (${counts.pending})` },
              { id: 'rejected', label: `${isAr ? 'مرفوض' : 'Rejected'} (${counts.rejected})` },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`min-h-[38px] rounded-full border px-3.5 text-xs font-bold transition ${
                  statusFilter === pill.id
                    ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                    : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadStudio}
            disabled={loading}
            className="wn-btn wn-btn--secondary min-h-[38px] text-xs"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>

        {collections.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCollectionFilter('')}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold ${
                !collectionFilter
                  ? 'border-[var(--wn-gold)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                  : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]'
              }`}
            >
              <FolderOpen size={12} aria-hidden="true" />
              <span>{isAr ? 'كل السلاسل' : 'All Series'}</span>
            </button>
            {collections.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setCollectionFilter(collectionFilter === col ? '' : col)}
                className={`rounded-full border px-3 py-1 text-xs font-bold ${
                  collectionFilter === col
                    ? 'border-[var(--wn-gold)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                    : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]'
                }`}
              >
                {col}
              </button>
            ))}
          </div>
        )}

        {loading && !items.length ? (
          <div className="py-10 text-center text-sm text-[var(--wn-text-secondary)]">
            <Loader2 size={22} className="mx-auto mb-2 animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
            {isAr ? 'جاري تحميل أعمال معرضك…' : 'Loading your portfolio…'}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-8 text-center space-y-3">
            <Headphones size={32} className="mx-auto text-[var(--wn-emerald)]" aria-hidden="true" />
            <h4 className="font-bold text-[var(--wn-heading)]">
              {isAr ? 'معرضك بانتظار أول تلاوة أو شرح!' : 'Your portfolio is ready for its first upload!'}
            </h4>
            <p className="text-xs text-[var(--wn-text-secondary)] max-w-md mx-auto">
              {isAr
                ? 'أضف تلاوات صوتية أو مقاطع شرح قصيرة أو منشورات علمية لتبني ثقة أولياء الأمور والطلاب قبل حجز الحصة التجريبية.'
                : 'Add audio recitations, teaching clips, or scholarly posts to build instant trust with families.'}
            </p>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="wn-btn wn-btn--primary min-h-[42px] text-xs"
            >
              <Plus size={15} aria-hidden="true" />
              <span>{isAr ? 'أضف أول عمل الآن' : 'Add your first work'}</span>
            </button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {visibleItems.map((item) => {
              const isApproved = item.status === 'approved';
              const isRejected = item.status === 'rejected';
              const isEditingThis = editingItemId === item._id;
              const typeMeta = typeChoices.find((tOpt) => tOpt.id === item.type);
              const galleryList = Array.isArray(item.galleryImages) && item.galleryImages.length > 0
                ? item.galleryImages.map((g) => g?.url).filter(Boolean)
                : [];

              return (
                <article
                  key={item._id}
                  className={`flex flex-col gap-3 rounded-xl border bg-[var(--wn-surface-soft)] p-4 ${
                    isEditingThis ? 'md:col-span-2 border-[var(--wn-emerald)]' : 'border-[var(--wn-border)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                        isApproved
                          ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                          : isRejected
                            ? 'bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
                            : 'bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]'
                      }`}>
                        {isApproved ? <CheckCircle2 size={12} aria-hidden="true" /> : isRejected ? <XCircle size={12} aria-hidden="true" /> : <Clock size={12} aria-hidden="true" />}
                        <span>
                          {isApproved
                            ? (isAr ? 'منشور للجمهور' : 'Published')
                            : isRejected
                              ? (isAr ? 'مرفوض — يحتاج تعديل' : 'Rejected — Edit & Resubmit')
                              : (isAr ? 'بانتظار مراجعة الإدارة' : 'Pending review')}
                        </span>
                      </span>

                      {typeMeta && (
                        <span className="rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-text-secondary)]">
                          {typeMeta.label}
                        </span>
                      )}
                    </div>

                    {item.isPinned && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                        <Pin size={11} aria-hidden="true" />
                        <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
                      </span>
                    )}
                  </div>

                  {!isEditingThis ? (
                    <>
                      <div>
                        <h4 className="font-extrabold text-sm text-[var(--wn-heading)]">{item.title}</h4>
                        {(item.collectionName || item.surah || item.riwayah) && (
                          <p className="mt-0.5 text-xs font-semibold text-[var(--wn-badge-emerald-text)]">
                            {[item.collectionName, item.surah, item.riwayah].filter(Boolean).join(' · ')}
                          </p>
                        )}
                        {item.description && (
                          <p className="mt-1 text-xs leading-relaxed text-[var(--wn-text-secondary)] whitespace-pre-line">{item.description}</p>
                        )}
                      </div>

                      {/* Adaptive Preview Media */}
                      {item.mediaUrl && item.mediaKind === 'video' && (
                        <WahyVideoPlayer
                          src={item.mediaUrl}
                          title={item.title}
                          locale={locale}
                          compact
                        />
                      )}
                      {item.mediaUrl && item.mediaKind === 'audio' && (
                        <audio src={item.mediaUrl} controls preload="metadata" className="w-full" />
                      )}
                      {galleryList.length > 0 ? (
                        <div className={`grid gap-2 ${galleryList.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
                          {galleryList.slice(0, 4).map((url, gIdx) => (
                            <img
                              key={`${item._id}-g-${gIdx}`}
                              src={url}
                              alt={item.title}
                              className="max-h-48 w-full rounded-lg object-cover border border-[var(--wn-border)]"
                            />
                          ))}
                        </div>
                      ) : item.mediaUrl && item.mediaKind === 'image' ? (
                        <img src={item.mediaUrl} alt={item.title} className="max-h-52 w-full rounded-lg object-cover border border-[var(--wn-border)]" />
                      ) : null}

                      {isRejected && item.moderationNote && (
                        <div className="rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-2.5 text-xs text-[var(--wn-status-danger-text)]">
                          <strong>{isAr ? 'ملاحظة الإدارة: ' : 'Admin note: '}</strong>
                          {item.moderationNote}
                        </div>
                      )}

                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wn-border)] pt-2.5">
                        <div className="flex items-center gap-3 text-xs text-[var(--wn-text-tertiary)]">
                          <span className="inline-flex items-center gap-1"><Eye size={13} aria-hidden="true" /> {item.playsCount || 0}</span>
                          <span className="inline-flex items-center gap-1"><Heart size={13} aria-hidden="true" /> {item.likesCount || 0}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyItemId === item._id}
                            onClick={() => openEditItem(item)}
                            className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-xs font-extrabold ${
                              isRejected
                                ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                                : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
                            }`}
                          >
                            <Edit3 size={12} aria-hidden="true" />
                            <span>
                              {isRejected
                                ? (isAr ? 'تعديل وإعادة الإرسال' : 'Edit & Resubmit')
                                : (isAr ? 'تعديل / استبدال' : 'Edit / Replace')}
                            </span>
                          </button>

                          {isApproved && (
                            <button
                              type="button"
                              disabled={busyItemId === item._id}
                              onClick={() => handleTogglePin(item)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-gold)]"
                            >
                              <Pin size={12} aria-hidden="true" />
                              <span>{item.isPinned ? (isAr ? 'إلغاء التثبيت' : 'Unpin') : (isAr ? 'تثبيت بالأعلى' : 'Pin')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyItemId === item._id}
                            onClick={() => handleDelete(item)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-surface)] px-2.5 text-xs font-bold text-[var(--wn-status-danger-text)] hover:bg-[var(--wn-status-danger-bg)]"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>{isAr ? 'حذف' : 'Delete'}</span>
                          </button>
                        </div>
                      </div>
                    </>
                  ) : (
                    /* Inline Edit & Replace File Form */
                    <form onSubmit={(e) => handleSaveItemEdit(e, item)} className="space-y-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4">
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs font-extrabold text-[var(--wn-heading)]">
                          {isAr ? 'تعديل بيانات العمل أو استبدال ملفه' : 'Edit Work Details or Replace File'}
                        </strong>
                        <button
                          type="button"
                          onClick={closeEditItem}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)]"
                          aria-label={isAr ? 'إلغاء التعديل' : 'Cancel edit'}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>

                      <p className="text-xs text-[var(--wn-badge-gold-text)] bg-[var(--wn-gold-soft)] rounded-lg p-2.5">
                        {isAr
                          ? 'ملاحظة: بعد حفظ أي تعديل أو استبدال للملف، سيُعاد إرسال العمل تلقائيًا لمراجعة الإدارة قبل نشره للطلاب.'
                          : 'Note: Saving edits or replacing the file will automatically resubmit this work for Admin review.'}
                      </p>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-bold text-[var(--wn-heading)]">{isAr ? 'العنوان *' : 'Title *'}</label>
                          <input
                            required
                            maxLength={140}
                            value={editDraft.title}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, title: e.target.value }))}
                            className="input-field mt-1 w-full text-xs"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-[var(--wn-heading)]">{isAr ? 'السلسلة / التصنيف' : 'Series / Collection'}</label>
                          <input
                            maxLength={80}
                            value={editDraft.collectionName}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, collectionName: e.target.value }))}
                            className="input-field mt-1 w-full text-xs"
                          />
                        </div>

                        {['audio_recitation', 'video_recitation', 'lesson_clip'].includes(item.type) && (
                          <>
                            <div>
                              <label className="block text-xs font-bold text-[var(--wn-heading)]">{isAr ? 'السورة' : 'Surah'}</label>
                              <input
                                maxLength={80}
                                value={editDraft.surah}
                                onChange={(e) => setEditDraft((prev) => ({ ...prev, surah: e.target.value }))}
                                className="input-field mt-1 w-full text-xs"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-xs font-bold text-[var(--wn-heading)]">{isAr ? 'الرواية' : 'Riwayah'}</label>
                              <input
                                maxLength={80}
                                value={editDraft.riwayah}
                                onChange={(e) => setEditDraft((prev) => ({ ...prev, riwayah: e.target.value }))}
                                className="input-field mt-1 w-full text-xs"
                              />
                            </div>
                          </>
                        )}

                        <div className="sm:col-span-2">
                          <label className="block text-xs font-bold text-[var(--wn-heading)]">{isAr ? 'الوصف / النص' : 'Description'}</label>
                          <textarea
                            rows={3}
                            maxLength={item.type === 'article_post' ? 2400 : 1000}
                            value={editDraft.description}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, description: e.target.value }))}
                            className="input-field mt-1 w-full text-xs"
                          />
                        </div>
                      </div>

                      {/* Optional replacement file picker */}
                      <div className="rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-3 space-y-2">
                        <label htmlFor={`edit-file-${item._id}`} className="block text-xs font-extrabold text-[var(--wn-heading)]">
                          {isAr ? 'استبدال الملف الحالي بملف جديد (اختياري)' : 'Replace existing file (optional)'}
                        </label>
                        <input
                          id={`edit-file-${item._id}`}
                          type="file"
                          accept={acceptForExistingItem(item)}
                          disabled={savingEdit}
                          className="block w-full text-xs text-[var(--wn-text-secondary)]"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            if (editReplacementPreviewUrl) URL.revokeObjectURL(editReplacementPreviewUrl);
                            setEditReplacementFile(f);
                            setEditReplacementPreviewUrl(f ? URL.createObjectURL(f) : '');
                          }}
                        />
                        {editReplacementFile && (
                          <div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                            <span className="truncate">✓ {editReplacementFile.name} ({formatShortBytes(editReplacementFile.size)})</span>
                            <button
                              type="button"
                              onClick={() => {
                                if (editReplacementPreviewUrl) URL.revokeObjectURL(editReplacementPreviewUrl);
                                setEditReplacementFile(null);
                                setEditReplacementPreviewUrl('');
                              }}
                              className="text-[var(--wn-text-danger)]"
                            >
                              {isAr ? 'إلغاء الاستبدال' : 'Clear'}
                            </button>
                          </div>
                        )}
                      </div>

                      {editReplacementFile && isFemale && ['video_recitation', 'lesson_clip'].includes(item.type) && (
                        <label className="flex items-start gap-2 rounded-lg bg-[var(--wn-emerald-soft)] p-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                          <input
                            type="checkbox"
                            checked={editDraft.isMotionGraphicOrScreen}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, isMotionGraphicOrScreen: e.target.checked }))}
                          />
                          <span>{isAr ? 'أؤكد أن الفيديو البديل موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي.' : 'I confirm the replacement video has no personal appearance.'}</span>
                        </label>
                      )}

                      {editReplacementFile && isFemale && ['photo_post', 'credential_post', 'article_post'].includes(item.type) && (
                        <label className="flex items-start gap-2 rounded-lg bg-[var(--wn-emerald-soft)] p-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                          <input
                            type="checkbox"
                            checked={editDraft.isEducationalVisualOnly}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, isEducationalVisualOnly: e.target.checked }))}
                          />
                          <span>{isAr ? 'أؤكد أن الصورة البديلة هي شهادة أو لوحة تعليمية فقط بدون ظهور شخصي.' : 'I confirm the replacement image is educational/certificate only.'}</span>
                        </label>
                      )}

                      {editError && (
                        <div role="alert" className="rounded-lg bg-[var(--wn-status-danger-bg)] p-2.5 text-xs font-bold text-[var(--wn-status-danger-text)]">
                          {editError}
                        </div>
                      )}

                      {savingEdit && editProgress > 0 && (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                          <div className="h-full bg-[var(--wn-emerald)] transition-all" style={{ width: `${editProgress}%` }} />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={closeEditItem}
                          className="wn-btn wn-btn--secondary min-h-[38px] text-xs"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                        <button
                          type="submit"
                          disabled={savingEdit}
                          className="wn-btn wn-btn--primary min-h-[38px] text-xs font-extrabold"
                        >
                          {savingEdit ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
                          <span>{savingEdit ? (isAr ? 'جاري الحفظ…' : 'Saving…') : (isAr ? 'حفظ وإعادة الإرسال للمراجعة' : 'Save & Resubmit')}</span>
                        </button>
                      </div>
                    </form>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <TeacherShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        teacherName={teacherName}
        subtitle={teacher?.academicInfo?.specialization || ''}
        slug={slug}
        teacherId={teacherId}
        isFemale={isFemale}
        statsLine={`${counts.approved} ${isAr ? 'عملًا منشورًا' : 'published works'}`}
        locale={locale}
        isRTL={isRTL}
      />

      <VoiceTeleprompterModal
        open={teleprompterOpen}
        onClose={() => setTeleprompterOpen(false)}
        onSubmitted={loadStudio}
        teacherName={teacherName}
        isFemale={isFemale}
        locale={locale}
        isRTL={isRTL}
        toast={toast}
      />
    </div>
  );
}
