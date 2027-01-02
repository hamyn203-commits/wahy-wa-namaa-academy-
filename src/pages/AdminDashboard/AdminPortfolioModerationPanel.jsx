import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileText,
  Film,
  FolderOpen,
  GraduationCap,
  Headphones,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserCheck,
  Video,
  XCircle,
} from 'lucide-react';
import api from '../../lib/api';
import { apiUrl } from '../../config';
import { getAccessToken } from '../../lib/authSession';
import { uploadFileDirect } from '../../lib/fileUpload';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import EmptyState from '../../components/shared/EmptyState';

const TYPE_LABEL = {
  video_recitation: { ar: 'تلاوة مرئية', en: 'Video recitation', Icon: Video },
  audio_recitation: { ar: 'تلاوة صوتية', en: 'Audio recitation', Icon: Headphones },
  lesson_clip: { ar: 'شرح ودرس', en: 'Lesson clip', Icon: GraduationCap },
  credential_post: { ar: 'سند / شهادة', en: 'Credential', Icon: Award },
  article_post: { ar: 'منشور وفائدة', en: 'Scholarly post', Icon: FileText },
  photo_post: { ar: 'صور / ألبوم', en: 'Photo album', Icon: ImageIcon },
};

export default function AdminPortfolioModerationPanel({ onCountChange = null }) {
  const { locale, isRTL } = useI18n();
  const isAr = locale === 'ar';
  const toast = useToast();

  const [status, setStatus] = useState('pending');
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected: 0 });
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState('');
  const [promotingId, setPromotingId] = useState('');
  const [uploadingMotionId, setUploadingMotionId] = useState('');
  const [uploadPercent, setUploadPercent] = useState(0);

  const loadQueue = useCallback(async (targetStatus = status) => {
    setLoading(true);
    try {
      const data = await api.get(`/api/teacher-portfolio/admin/queue?status=${encodeURIComponent(targetStatus)}`, { auth: true });
      setItems(Array.isArray(data?.items) ? data.items : []);
      const nextCounts = data?.counts || { pending: 0, approved: 0, rejected: 0 };
      setCounts(nextCounts);
      onCountChange?.(nextCounts.pending);
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر تحميل طابور مراجعة أعمال المعلمين' : 'Failed to load portfolio queue'));
    } finally {
      setLoading(false);
    }
  }, [status, isAr, toast, onCountChange]);

  useEffect(() => {
    loadQueue(status);
  }, [status, loadQueue]);

  const handleCopyPrompt = async (item) => {
    const prompt = String(item?.motionGraphicPrompt || '').trim();
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      toast?.success?.(
        isAr
          ? 'تم نسخ برومبت الموشن جرافيك المخصّص (شامل اسم المعلم وقواعد الخصوصية والنص المنطوق)!'
          : 'Custom AI motion-graphic prompt copied!'
      );
    } catch {
      toast?.error?.(isAr ? 'تعذّر النسخ التلقائي' : 'Could not copy prompt');
    }
  };

  const handleUploadMotionVideo = async (item, file) => {
    if (!file || uploadingMotionId || busyId) return;
    const allowedTypes = ['video/mp4', 'video/webm', 'video/quicktime'];
    const cleanType = String(file.type || '').toLowerCase();
    const cleanName = String(file.name || '').toLowerCase();
    if (!allowedTypes.includes(cleanType) && !/\.(mp4|webm|mov)$/i.test(cleanName)) {
      toast?.error?.(isAr ? 'يرجى اختيار ملف فيديو بصيغة MP4 أو WebM أو MOV فقط' : 'Please select an MP4, WebM, or MOV video');
      return;
    }

    setUploadingMotionId(item._id);
    setUploadPercent(0);
    const note = String(notes[item._id] || '').trim();

    try {
      let usedDirect = false;
      try {
        const blob = await uploadFileDirect(file, 'teacher-public', {
          onUploadProgress: (evt) => {
            if (evt?.percentage != null) setUploadPercent(Math.round(evt.percentage));
          },
        });
        await api.post(
          `/api/teacher-portfolio/admin/${item._id}/upgrade-to-motion-video`,
          {
            mediaRef: {
              url: blob.url,
              pathname: blob.pathname,
              contentType: blob.contentType || file.type || 'video/mp4',
              size: file.size,
            },
            note,
            autoApprove: true,
            pinOnProfile: true,
          },
          { auth: true }
        );
        usedDirect = true;
      } catch (directErr) {
        if (!/Vercel Blob is not the active storage driver|409/i.test(String(directErr?.message || ''))) {
          throw directErr;
        }
      }

      if (!usedDirect) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('autoApprove', 'true');
        fd.append('pinOnProfile', 'true');
        if (note) fd.append('note', note);
        const token = getAccessToken();
        const res = await fetch(apiUrl(`/api/teacher-portfolio/admin/${item._id}/upgrade-to-motion-video`), {
          method: 'POST',
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          body: fd,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || (isAr ? 'فشل رفع فيديو الموشن جرافيك' : 'Motion video upload failed'));
      }

      toast?.success?.(
        isAr
          ? 'تم تحويل التسجيل إلى فيديو موشن جرافيك ونشره وتثبيته في ملف المعلم فوراً!'
          : 'Upgraded to motion-graphic video and published live!'
      );
      await loadQueue(status);
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذّر رفع فيديو الموشن جرافيك' : 'Could not upload motion video'));
    } finally {
      setUploadingMotionId('');
      setUploadPercent(0);
    }
  };

  const handlePromoteToProfilePhoto = async (item, galleryIndex = 0) => {
    if (!item?._id || promotingId || busyId) return;
    const confirmed = window.confirm(
      isAr
        ? `هل تريد تعيين هذه الصورة كصورة شخصية رسمية لملف «${item.teacherInfo?.fullName || 'المعلم'}» ونقلها من معرض الأعمال؟`
        : `Set this image as the official profile photo for "${item.teacherInfo?.fullName || 'Teacher'}" and remove it from the portfolio gallery?`
    );
    if (!confirmed) return;

    setPromotingId(`${item._id}:${galleryIndex}`);
    try {
      const note = String(notes[item._id] || '').trim();
      await api.post(
        `/api/teacher-portfolio/admin/${item._id}/set-as-profile-photo`,
        { galleryIndex, removeFromPortfolio: true, note },
        { auth: true }
      );
      toast?.success?.(
        isAr
          ? 'تم اعتماد الصورة كصورة شخصية رسمية للمعلم وإزالتها من معرض الأعمال!'
          : 'Photo set as official teacher profile photo and removed from portfolio!'
      );
      await loadQueue(status);
    } catch (err) {
      toast?.error?.(
        err?.message || (isAr ? 'تعذر تعيين الصورة كصورة شخصية' : 'Failed to set profile photo')
      );
    } finally {
      setPromotingId('');
    }
  };

  const handleReview = async (itemId, decision) => {
    if (busyId) return;
    const note = String(notes[itemId] || '').trim();
    if (decision === 'rejected' && !note) {
      toast?.error?.(isAr ? 'اكتب سبب الرفض في خانة الملاحظة ليتمكّن المعلم من التصحيح' : 'Please enter a rejection note');
      return;
    }

    setBusyId(itemId);
    try {
      await api.patch(`/api/teacher-portfolio/admin/${itemId}/review`, { decision, note }, { auth: true });
      toast?.success?.(decision === 'approved'
        ? (isAr ? 'تم اعتماد ونشر العمل في ملف المعلم' : 'Approved & published')
        : (isAr ? 'تم رفض العمل وإرسال الملاحظة للمعلم' : 'Rejected with note'));
      await loadQueue(status);
    } catch (err) {
      toast?.error?.(err?.message || (isAr ? 'تعذر تنفيذ المراجعة' : 'Review action failed'));
    } finally {
      setBusyId('');
    }
  };

  return (
    <section className="wn-dashboard-surface space-y-5" dir={isRTL ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-black text-base text-[var(--wn-heading)] flex items-center gap-2">
            <ShieldCheck size={18} className="text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isAr ? 'مراجعة تلاوات وفيديوهات معارض المعلمين' : 'Teacher Portfolio Media Moderation'}</span>
          </h3>
          <p className="mt-1 text-xs text-[var(--wn-text-secondary)]">
            {isAr
              ? 'لا يظهر أي فيديو أو تسجيل صوتي في ملف المعلم العام إلا بعد مراجعته واعتماده من هنا.'
              : 'No teacher portfolio video or audio is visible publicly until reviewed and approved here.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadQueue(status)}
          disabled={loading}
          className="wn-btn wn-btn--secondary min-h-[40px] text-xs"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{isAr ? 'تحديث' : 'Refresh'}</span>
        </button>
      </div>

      {/* Filter tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'pending', label: `${isAr ? 'بانتظار المراجعة' : 'Pending'} (${counts.pending})`, warn: counts.pending > 0 },
          { id: 'approved', label: `${isAr ? 'معتمدة ومنشورة' : 'Approved'} (${counts.approved})` },
          { id: 'rejected', label: `${isAr ? 'مرفوضة' : 'Rejected'} (${counts.rejected})` },
        ].map((tabItem) => (
          <button
            key={tabItem.id}
            type="button"
            onClick={() => setStatus(tabItem.id)}
            className={`min-h-[40px] rounded-xl border px-4 text-xs font-extrabold transition ${
              status === tabItem.id
                ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                : tabItem.warn
                  ? 'border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)]'
                  : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)]'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {loading && !items.length ? (
        <div className="py-10 text-center text-sm text-[var(--wn-text-secondary)]">
          <Loader2 size={22} className="mx-auto mb-2 animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
          {isAr ? 'جاري تحميل الأعمال…' : 'Loading submissions…'}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title={status === 'pending'
            ? (isAr ? 'لا توجد أعمال بانتظار المراجعة حاليًا' : 'No pending portfolio submissions')
            : (isAr ? 'لا توجد أعمال في هذا التصنيف' : 'No items in this status')}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((item) => {
            const meta = TYPE_LABEL[item.type] || TYPE_LABEL.video_recitation;
            const TypeIcon = meta.Icon;
            const isFemale = item.teacherInfo?.gender === 'female';
            return (
              <article key={item._id} className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                        <TypeIcon size={12} aria-hidden="true" />
                        <span>{isAr ? meta.ar : meta.en}</span>
                      </span>
                      <span className="text-xs font-extrabold text-[var(--wn-heading)]">
                        {item.teacherInfo?.fullName || (isAr ? 'معلم' : 'Teacher')}
                      </span>
                      {item.teacherInfo?.country && (
                        <span className="text-xs text-[var(--wn-text-tertiary)]">({item.teacherInfo.country})</span>
                      )}
                    </div>
                    <h4 className="mt-1.5 text-sm font-black text-[var(--wn-heading)]">{item.title}</h4>
                    {(item.collectionName || item.surah || item.riwayah) && (
                      <p className="mt-0.5 text-xs text-[var(--wn-text-secondary)] flex flex-wrap items-center gap-1.5">
                        {item.collectionName && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--wn-badge-gold-text)]">
                            <FolderOpen size={11} aria-hidden="true" />
                            <span>{item.collectionName}</span>
                          </span>
                        )}
                        <span>{[item.surah, item.riwayah].filter(Boolean).join(' · ')}</span>
                      </p>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs text-[var(--wn-text-tertiary)]">
                    <Clock size={12} aria-hidden="true" />
                    {item.createdAt ? new Date(item.createdAt).toLocaleDateString(isAr ? 'ar-EG' : 'en-US') : ''}
                  </span>
                </div>

                {isFemale && (
                  <div className="rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] px-3 py-2 text-xs font-bold text-[var(--wn-status-warn-text)] flex items-center gap-2">
                    <ShieldAlert size={15} className="shrink-0" aria-hidden="true" />
                    <span>
                      {isAr
                        ? 'ملف معلمة — تحقّق قبل الاعتماد من عدم ظهور أي صورة أو وجه شخصي أو رقم هاتف.'
                        : 'Female tutor — verify zero face/personal photo or phone leak before approval.'}
                    </span>
                  </div>
                )}

                {item.description && (
                  <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)] whitespace-pre-line">{item.description}</p>
                )}

                {/* Authenticated Secure Preview Player */}
                {item.mediaUrl && item.mediaKind === 'video' && (
                  <video src={item.mediaUrl} controls preload="metadata" className="aspect-video w-full rounded-xl bg-[var(--wn-emerald-deep)]" />
                )}
                {item.mediaUrl && item.mediaKind === 'audio' && (
                  <audio src={item.mediaUrl} controls preload="metadata" className="w-full" />
                )}

                {/* Motion-Graphic Production Pipeline (for Teacher Voice Submissions & Videos) */}
                {(item.mediaKind === 'audio' || item.mediaKind === 'video') && (
                  <div className="rounded-xl border border-[var(--wn-border-gold)] bg-[var(--wn-gold-soft)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                        <Film size={14} aria-hidden="true" />
                        <span>
                          {item.mediaKind === 'audio'
                            ? (isAr ? 'خط إنتاج الموشن جرافيك (تحويل الصوت لفيديو)' : 'Motion-Graphic Production Pipeline')
                            : (isAr ? 'استبدال بفيديو موشن جرافيك محدّث' : 'Replace with Updated Motion Video')}
                        </span>
                      </span>
                      {item.hasOriginalAudio ? (
                        <span className="rounded-full bg-[var(--wn-surface)] px-2 py-0.5 text-xs font-bold text-[var(--wn-emerald)]">
                          {isAr ? 'محوّل من تسجيل صوتي ✓' : 'Upgraded from voice ✓'}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {item.mediaUrl ? (
                        <a
                          href={item.mediaUrl}
                          download
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                        >
                          <Download size={13} aria-hidden="true" />
                          <span>{isAr ? 'تحميل الصوت/الملف' : 'Download Source'}</span>
                        </a>
                      ) : null}

                      {item.motionGraphicPrompt ? (
                        <button
                          type="button"
                          onClick={() => handleCopyPrompt(item)}
                          className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] px-2.5 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90"
                        >
                          <Copy size={13} aria-hidden="true" />
                          <span>{isAr ? 'نسخ برومبت الموشن جرافيك (AI)' : 'Copy AI Motion Prompt'}</span>
                        </button>
                      ) : null}

                      <label className="min-h-[34px] cursor-pointer inline-flex items-center gap-1.5 rounded-lg bg-[var(--wn-emerald)] px-3 py-1 text-xs font-extrabold text-[var(--wn-text-inverse)] hover:opacity-95">
                        {uploadingMotionId === item._id ? (
                          <>
                            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                            <span>
                              {isAr
                                ? `جارٍ الرفع والنشر${uploadPercent > 0 ? ` (${uploadPercent}%)` : '...'}`
                                : `Uploading${uploadPercent > 0 ? ` (${uploadPercent}%)` : '...'}`}
                            </span>
                          </>
                        ) : (
                          <>
                            <Upload size={13} aria-hidden="true" />
                            <span>{isAr ? 'رفع فيديو الموشن ونشره فوراً' : 'Upload Final Video & Publish'}</span>
                          </>
                        )}
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                          disabled={Boolean(uploadingMotionId) || Boolean(busyId)}
                          className="sr-only"
                          onChange={(e) => {
                            const selected = e.target.files?.[0];
                            e.target.value = '';
                            if (selected) void handleUploadMotionVideo(item, selected);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                )}
                {Array.isArray(item.galleryImages) && item.galleryImages.length > 0 ? (
                  <div className={`grid gap-2 ${item.galleryImages.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {item.galleryImages.map((img, gIdx) => (
                      <div key={`${item._id}-g-${gIdx}`} className="space-y-1.5">
                        <img
                          src={img.url}
                          alt={img.caption || `${item.title} (${gIdx + 1})`}
                          className="max-h-52 w-full rounded-xl object-cover bg-[var(--wn-surface)]"
                        />
                        {!isFemale && item.galleryImages.length > 1 && (
                          <button
                            type="button"
                            disabled={Boolean(promotingId) || Boolean(busyId)}
                            onClick={() => void handlePromoteToProfilePhoto(item, gIdx)}
                            className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--wn-badge-emerald-text)] hover:opacity-90 disabled:opacity-50"
                          >
                            {promotingId === `${item._id}:${gIdx}` ? (
                              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <UserCheck size={12} aria-hidden="true" />
                            )}
                            <span>{isAr ? `تعيين الصورة ${gIdx + 1} كصورة شخصية` : `Set #${gIdx + 1} as Profile Photo`}</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : item.mediaUrl && item.mediaKind === 'image' ? (
                  <img src={item.mediaUrl} alt={item.title} className="max-h-56 w-full rounded-xl object-contain bg-[var(--wn-surface)]" />
                ) : null}

                {!isFemale && (item.mediaKind === 'image' || (Array.isArray(item.galleryImages) && item.galleryImages.length > 0)) ? (
                  <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-[var(--wn-heading)]">
                      <strong className="block font-extrabold">
                        {isAr ? 'هل رفع المعلم صورته الشخصية هنا بالخطأ؟' : 'Did the teacher upload their portrait here?'}
                      </strong>
                      <span className="text-[11px] text-[var(--wn-text-secondary)]">
                        {isAr
                          ? 'اضغط لتعيينها مباشرة كصورة شخصية لملفه العام بدل نشرها في معرض الأعمال.'
                          : 'Set it directly as their official profile photo instead of publishing in Portfolio.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(promotingId) || Boolean(busyId)}
                      onClick={() => void handlePromoteToProfilePhoto(item, 0)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--wn-emerald)] px-3 py-1.5 text-xs font-extrabold text-[var(--wn-text-inverse)] hover:opacity-95 disabled:opacity-50"
                    >
                      {promotingId === `${item._id}:0` ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <UserCheck size={14} aria-hidden="true" />
                      )}
                      <span>{isAr ? 'اعتماد كصورة شخصية للمعلم' : 'Set as Teacher Profile Photo'}</span>
                    </button>
                  </div>
                ) : null}

                {item.moderationNote && item.status !== 'pending' && (
                  <p className="rounded-lg bg-[var(--wn-surface)] p-2.5 text-xs text-[var(--wn-text-secondary)]">
                    <strong>{isAr ? 'ملاحظة المراجعة: ' : 'Review note: '}</strong>{item.moderationNote}
                  </p>
                )}

                <div className="space-y-2 border-t border-[var(--wn-border)] pt-3">
                  <input
                    type="text"
                    value={notes[item._id] ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [item._id]: e.target.value }))}
                    placeholder={isAr ? 'ملاحظة للمعلم (إلزامية عند الرفض، اختيارية عند الاعتماد)…' : 'Note for teacher (required to reject)…'}
                    className="input-field w-full text-xs"
                  />
                  <div className="flex flex-wrap gap-2">
                    {item.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={busyId === item._id}
                        onClick={() => handleReview(item._id, 'approved')}
                        className="wn-btn wn-btn--primary min-h-[40px] flex-1 text-xs font-extrabold"
                      >
                        {busyId === item._id ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
                        <span>{isAr ? 'اعتماد ونشر' : 'Approve & Publish'}</span>
                      </button>
                    )}
                    {item.status !== 'rejected' && (
                      <button
                        type="button"
                        disabled={busyId === item._id}
                        onClick={() => handleReview(item._id, 'rejected')}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] px-3 text-xs font-extrabold text-[var(--wn-status-danger-text)] hover:opacity-90"
                      >
                        <XCircle size={14} aria-hidden="true" />
                        <span>{isAr ? 'رفض وإرجاع بملاحظة' : 'Reject with note'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
