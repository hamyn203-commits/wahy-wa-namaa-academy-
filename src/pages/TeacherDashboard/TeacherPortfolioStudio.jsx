import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  GraduationCap,
  Headphones,
  Heart,
  Loader2,
  Mic,
  Pin,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import api from '../../lib/api';
import { apiUrl } from '../../config';
import { getAccessToken, refreshAccessToken } from '../../lib/authSession';
import { uploadFileDirect } from '../../lib/fileUpload';
import TeacherShareModal from '../TeacherProfile/TeacherShareModal';

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function readMediaDuration(file) {
  return new Promise((resolve) => {
    if (!file || (!file.type.startsWith('audio/') && !file.type.startsWith('video/'))) {
      resolve(0);
      return;
    }
    const url = URL.createObjectURL(file);
    const el = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) ? Math.round(el.duration) : 0;
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    el.src = url;
  });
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
  const [shareOpen, setShareOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  // Handle customization
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);

  // New work composer
  const [composerOpen, setComposerOpen] = useState(false);
  const [workType, setWorkType] = useState('audio_recitation');
  const [title, setTitle] = useState('');
  const [surah, setSurah] = useState('');
  const [riwayah, setRiwayah] = useState('');
  const [description, setDescription] = useState('');
  const [isMotionConfirm, setIsMotionConfirm] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [recordedBlobUrl, setRecordedBlobUrl] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [formError, setFormError] = useState('');

  const [busyItemId, setBusyItemId] = useState('');
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const streamRef = useRef(null);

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

  useEffect(() => () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((tr) => tr.stop());
    if (recordedBlobUrl) URL.revokeObjectURL(recordedBlobUrl);
  }, [recordedBlobUrl]);

  const studioTeacher = studio?.teacher || {};
  const isFemale = String(studioTeacher.gender || teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
  const slug = studioTeacher.slug || teacher?.slug || '';
  const teacherId = studioTeacher._id || teacher?._id || '';
  const teacherName = studioTeacher.fullName || teacher?.personalInfo?.fullName || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://wahywanamaa.com';
  const shareUrl = slug ? `${origin}/${locale}/t/${slug}?ref=${slug}` : `${origin}/${locale}/teachers/${teacherId}`;

  const items = Array.isArray(studio?.items) ? studio.items : [];
  const counts = studio?.counts || { approved: 0, pending: 0, rejected: 0, total: 0 };
  const stats = studioTeacher.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 };

  const visibleItems = statusFilter === 'all' ? items : items.filter((item) => item.status === statusFilter);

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
      setStudio((prev) => prev ? ({
        ...prev,
        teacher: { ...prev.teacher, slug: res.slug },
      }) : prev);
      setSlugDraft(res.slug);
      setEditingSlug(false);
      toast?.success?.(isAr ? 'تم تحديث رابطك المختصر بنجاح' : 'Custom handle updated');
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر تحديث الرابط المختصر' : 'Could not update handle'));
    } finally {
      setSavingSlug(false);
    }
  };

  // Live microphone audio recorder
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
        if (recordedBlobUrl) URL.revokeObjectURL(recordedBlobUrl);
        setRecordedBlobUrl(URL.createObjectURL(blob));
        setSelectedFile(file);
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

  const stopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const resetComposer = () => {
    stopRecording();
    setTitle('');
    setSurah('');
    setRiwayah('');
    setDescription('');
    setIsMotionConfirm(false);
    setSelectedFile(null);
    if (recordedBlobUrl) URL.revokeObjectURL(recordedBlobUrl);
    setRecordedBlobUrl('');
    setRecordSeconds(0);
    setUploadProgress(0);
    setFormError('');
  };

  const handleSubmitWork = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError('');

    if (!title.trim() || title.trim().length < 3) {
      setFormError(isAr ? 'يرجى كتابة عنوان واضح للعمل (3 أحرف على الأقل)' : 'Please enter a clear title (at least 3 characters)');
      return;
    }
    if (workType !== 'credential_post' && !selectedFile) {
      setFormError(isAr ? 'يرجى رفع ملف فيديو/صوت أو تسجيل تلاوة بالميكروفون أولًا' : 'Please upload a media file or record audio first');
      return;
    }
    if (isFemale && (workType === 'video_recitation' || workType === 'lesson_clip') && !isMotionConfirm) {
      setFormError(isAr ? 'يرجى تأكيد أن الفيديو هو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي' : 'Please confirm the video contains no personal face/appearance');
      return;
    }

    setSubmitting(true);
    setUploadProgress(5);
    try {
      const durationSeconds = selectedFile
        ? (recordSeconds > 0 ? recordSeconds : await readMediaDuration(selectedFile))
        : 0;

      // Detect active upload storage driver so both local disk & Vercel Blob work seamlessly
      const uploadStatus = await api.get('/api/uploads/status').catch(() => ({ driver: 'local' }));
      const useDirectBlob = uploadStatus?.driver === 'vercel-blob' && selectedFile;

      let createdRes;
      if (useDirectBlob) {
        const uploaded = await uploadFileDirect(selectedFile, 'teacher-public', {
          onUploadProgress: (evt) => {
            if (evt?.percentage) setUploadProgress(Math.min(92, Math.round(evt.percentage)));
          },
        });
        setUploadProgress(96);
        createdRes = await api.post('/api/teacher-portfolio/mine', {
          type: workType,
          title: title.trim(),
          surah: surah.trim(),
          riwayah: riwayah.trim(),
          description: description.trim(),
          durationSeconds,
          isMotionGraphicOrScreen: isMotionConfirm,
          mediaRef: uploaded,
        }, { auth: true });
      } else {
        const fd = new FormData();
        fd.append('type', workType);
        fd.append('title', title.trim());
        fd.append('surah', surah.trim());
        fd.append('riwayah', riwayah.trim());
        fd.append('description', description.trim());
        fd.append('durationSeconds', String(durationSeconds));
        fd.append('isMotionGraphicOrScreen', String(isMotionConfirm));
        if (selectedFile) fd.append('media', selectedFile);

        let token = getAccessToken();
        if (!token) token = await refreshAccessToken().catch(() => '');
        setUploadProgress(45);
        const resp = await fetch(apiUrl('/api/teacher-portfolio/mine'), {
          method: 'POST',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
          body: fd,
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data?.error || (isAr ? 'تعذر إرسال العمل' : 'Failed to submit work'));
        createdRes = data;
      }

      setUploadProgress(100);
      toast?.success?.(createdRes?.message || (isAr ? 'تم إرسال عملك للمراجعة الإدارية بنجاح' : 'Submitted for admin review'));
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
      await loadStudio();
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر حذف العمل' : 'Could not delete item'));
    } finally {
      setBusyItemId('');
    }
  };

  const acceptByType = workType === 'audio_recitation'
    ? 'audio/mpeg,audio/wav,audio/ogg,audio/webm,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a,.ogg,.webm'
    : workType === 'credential_post'
      ? 'image/jpeg,image/png,image/webp'
      : 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';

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
              {isAr ? 'شارك تلاواتك وشروحاتك واجذب طلابك برابطك الخاص' : 'Share your recitations & lessons with your custom link'}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--wn-mint)] max-w-2xl">
              {isAr
                ? 'يمكنك إضافة حتى 50 عملاً (تلاوات صوتية ومرئية، شروحات تجويد، وشهادات). كل طالب يحجز عبر رابطك يُنسب تلقائيًا لملفك.'
                : 'Publish up to 50 works (audio & video recitations, lesson clips, credentials). Every trial booked through your link is attributed to you.'}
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
              onClick={() => setComposerOpen((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[var(--wn-emerald-deep)] hover:opacity-95"
            >
              <Plus size={15} aria-hidden="true" />
              <span>{isAr ? 'إضافة تلاوة أو شرح جديد' : 'Add new work'}</span>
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

      {/* 2. Add New Portfolio Work Composer (File Upload + Live Mic Recorder) */}
      {composerOpen && (
        <section className="rounded-2xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] p-5 md:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-[var(--wn-heading)]">
                {isAr ? 'إضافة عمل جديد إلى معرضك العام' : 'Add a new work to your portfolio'}
              </h3>
              <p className="mt-1 text-xs text-[var(--wn-text-secondary)]">
                {isAr
                  ? 'كل فيديو أو تسجيل صوتي جديد يمرّ بمراجعة الإدارة أولًا قبل ظهوره للطلاب والزوار.'
                  : 'Every new video or audio recording is reviewed by Administration before going live.'}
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
                    ? 'للمعلّمات: يُرحّب بالتلاوات الصوتية النقية وفيديوهات الموشن جرافيك أو تسجيل شاشة المصحف فقط (بلا ظهور شخصي)، ويُمنع إدراج أرقام هواتف أو روابط تواصل شخصية. كل عمل يُراجع إداريًا قبل النشر.'
                    : 'Female tutors may publish audio recitations and motion-graphic/Mushaf screen videos only (no personal appearance). Contact numbers/links are prohibited. All works require admin review.')
                  : (isAr
                    ? 'يُمنع إدراج أرقام هواتف أو روابط واتساب/تواصل خارجية في العنوان أو الوصف، ويمرّ كل فيديو أو تسجيل صوتي بمراجعة الإدارة قبل النشر.'
                    : 'External phone numbers and social links are not allowed. Every video and audio clip requires admin review before publication.')}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitWork} className="space-y-4">
            {/* Content Type Selector */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { id: 'audio_recitation', label: isAr ? 'تلاوة صوتية' : 'Audio recitation', Icon: Headphones },
                { id: 'video_recitation', label: isAr ? 'تلاوة مرئية' : 'Video recitation', Icon: Video },
                { id: 'lesson_clip', label: isAr ? 'شرح تجويد / درس' : 'Lesson clip', Icon: GraduationCap },
                { id: 'credential_post', label: isAr ? 'سند أو شهادة' : 'Credential / Ijazah', Icon: Award },
              ].map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    stopRecording();
                    setWorkType(id);
                    setSelectedFile(null);
                    setFormError('');
                  }}
                  aria-pressed={workType === id}
                  className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                    workType === id
                      ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                      : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
                  }`}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="pf-title" className="block text-xs font-bold text-[var(--wn-heading)]">
                  {isAr ? 'عنوان العمل *' : 'Work title *'}
                </label>
                <input
                  id="pf-title"
                  required
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isAr ? 'مثال: سورة مريم — تلاوة مجوّدة برواية حفص | أو شرح أحكام الإخفاء في دقيقتين' : 'e.g. Surah Maryam recitation or 2-minute Tajweed lesson'}
                  className="input-field mt-1 w-full"
                />
              </div>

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

              <div className="sm:col-span-2">
                <label htmlFor="pf-desc" className="block text-xs font-bold text-[var(--wn-heading)]">
                  {isAr ? 'وصف مختصر أو فائدة تعليمية (اختياري)' : 'Short description or takeaway (optional)'}
                </label>
                <textarea
                  id="pf-desc"
                  rows={3}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={isAr ? 'اذكر ما سيتعلمه الطالب أو نبذة عن هذا المقطع (بدون أرقام هواتف أو روابط خارجية)' : 'Describe what students will hear or learn (no phone numbers or links)'}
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
                    ? 'أؤكد أن هذا الفيديو عبارة عن موشن جرافيك صوتي أو شرح على مصحف رقمي دون أي ظهور شخصي.'
                    : 'I confirm this video is a motion graphic or digital Mushaf screen recording with no personal appearance.'}
                </span>
              </label>
            )}

            {/* Live Mic Recorder + File Picker */}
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
                      <span>{recordedBlobUrl ? (isAr ? 'إعادة التسجيل بالميكروفون' : 'Record again') : (isAr ? 'ابدأ التسجيل الآن' : 'Start recording now')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--wn-danger)] px-4 text-xs font-extrabold text-white"
                    >
                      <Square size={14} fill="currentColor" aria-hidden="true" />
                      <span>{isAr ? 'إيقاف التسجيل وحفظه' : 'Stop & save recording'}</span>
                    </button>
                  )}

                  {recordedBlobUrl && !recording && (
                    <audio src={recordedBlobUrl} controls className="w-full" />
                  )}
                </div>
              )}

              <label
                htmlFor="pf-media-file"
                className={`flex flex-col justify-center gap-2 rounded-xl border border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] p-4 text-xs cursor-pointer hover:border-[var(--wn-emerald)] ${
                  workType !== 'audio_recitation' ? 'md:col-span-2' : ''
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-extrabold text-[var(--wn-heading)]">
                  <Upload size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                  <span>
                    {workType === 'credential_post'
                      ? (isAr ? 'رفع صورة الشهادة / الإجازة (اختياري)' : 'Upload certificate image (optional)')
                      : (isAr ? 'أو اختر ملفًا جاهزًا من جهازك' : 'Or upload a ready file from your device')}
                  </span>
                </span>
                <input
                  id="pf-media-file"
                  type="file"
                  accept={acceptByType}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    if (recordedBlobUrl) {
                      URL.revokeObjectURL(recordedBlobUrl);
                      setRecordedBlobUrl('');
                    }
                    setRecordSeconds(0);
                  }}
                  className="block w-full text-xs text-[var(--wn-text-secondary)]"
                />
                {selectedFile && (
                  <span className="font-bold text-[var(--wn-badge-emerald-text)]">
                    {selectedFile.name} ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </span>
                )}
              </label>
            </div>

            {formError && (
              <div role="alert" className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3 text-xs font-bold text-[var(--wn-status-danger-text)] flex items-center gap-2">
                <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            {submitting && uploadProgress > 0 && (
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
                <span>{submitting ? (isAr ? 'جاري الإرسال…' : 'Submitting…') : (isAr ? 'إرسال العمل لمراجعة الإدارة' : 'Submit for Admin Review')}</span>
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
                ? 'أضف تلاوات صوتية أو مقاطع شرح قصيرة لتبني ثقة أولياء الأمور والطلاب قبل حجز الحصة التجريبية.'
                : 'Add audio recitations or short teaching clips to build instant trust with families.'}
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
              return (
                <article key={item._id} className="flex flex-col gap-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                            ? (isAr ? 'مرفوض' : 'Rejected')
                            : (isAr ? 'بانتظار مراجعة الإدارة' : 'Pending review')}
                      </span>
                    </span>

                    {item.isPinned && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                        <Pin size={11} aria-hidden="true" />
                        <span>{isAr ? 'مثبّت' : 'Pinned'}</span>
                      </span>
                    )}
                  </div>

                  <div>
                    <h4 className="font-extrabold text-sm text-[var(--wn-heading)]">{item.title}</h4>
                    {(item.surah || item.riwayah) && (
                      <p className="mt-0.5 text-xs text-[var(--wn-text-secondary)]">
                        {[item.surah, item.riwayah].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {item.description && (
                      <p className="mt-1 text-xs leading-relaxed text-[var(--wn-text-secondary)]">{item.description}</p>
                    )}
                  </div>

                  {/* Preview media */}
                  {item.mediaUrl && item.mediaKind === 'video' && (
                    <video src={item.mediaUrl} controls preload="metadata" className="aspect-video w-full rounded-lg bg-[var(--wn-emerald-deep)]" />
                  )}
                  {item.mediaUrl && item.mediaKind === 'audio' && (
                    <audio src={item.mediaUrl} controls preload="metadata" className="w-full" />
                  )}
                  {item.mediaUrl && item.mediaKind === 'image' && (
                    <img src={item.mediaUrl} alt={item.title} className="max-h-48 w-full rounded-lg object-cover" />
                  )}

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

                    <div className="flex items-center gap-2">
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
    </div>
  );
}
