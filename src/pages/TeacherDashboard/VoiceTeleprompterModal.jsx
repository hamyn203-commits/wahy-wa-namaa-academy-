import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  Film,
  Loader2,
  Mic,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Type,
  Upload,
  X,
} from 'lucide-react';
import api from '../../lib/api';
import { apiUrl } from '../../config';
import { getAccessToken, refreshAccessToken } from '../../lib/authSession';
import { uploadFileDirect } from '../../lib/fileUpload';
import { detectMediaDuration } from '../AdminDashboard/adminMediaPresets';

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

function buildPresetScript(id, teacherName, isFemale, isAr) {
  const cleanName = String(teacherName || '').trim() || (isFemale ? 'المعلّمة' : 'المعلّم');
  const roleAr = isFemale ? 'المعلّمة' : 'المعلّم';
  const roleEn = isFemale ? 'Teacher' : 'Tutor';

  if (!isAr) {
    switch (id) {
      case 'professionals':
        return `Assalamu Alaikum! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nI know you may be a busy doctor, engineer, university student, or dedicated parent who doesn't have hours to read thick Tajweed manuals—yet you want to recite Allah's Book accurately and calmly.\n\nIn our 30 or 45-minute sessions, I translate every rule into clear, practical steps we apply directly while reciting. Book your free evaluation lesson and experience how smooth and uplifting learning the Quran can be.`;
      case 'kids':
        return `Assalamu Alaikum dear parents! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nTeaching children the Quran starts with love, patience, and gentle encouragement. In every lesson, we combine proper pronunciation, joyful revision, and clear weekly progress so your child looks forward to their Quran class every week.\n\nReserve a complimentary evaluation session today so we can build a personalized plan for your child.`;
      case 'ijazah':
        return `Assalamu Alaikum! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nIf you aspire to master precise recitation and earn an authenticated Ijazah with a connected chain of transmission, I guide you step by step through Makharij, Sifaat, and structured Khatmah review.\n\nBook your complimentary placement session to begin your Sanad journey.`;
      case 'tajweed':
        return `Assalamu Alaikum! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nWe start with Surah Al-Fatiha and practical daily Tajweed rules so your recitation becomes confident and serene from the very first week.\n\nBook your free assessment lesson today.`;
      default:
        return '';
    }
  }

  switch (id) {
    case 'professionals':
      return `السلام عليكم ورحمة الله وبركاته أهل الخير والعطاء.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nأعلم أنك طبيب أو مهندس أو أمٌ مشغولة أو طالب جامعة لا تملك وقتاً لدراسة مجلدات متخصصة في علم التجويد، لكنك تريد أن تقرأ كتاب ربك قراءة صحيحة ترضي الله عز وجل.\n\nولهذا صمّمت أسلوبي على تبسيط التجويد بلغة عصرية واضحة تمنحك الخلاصة العملية بلا إثقال ولا عناء.\nداخل أكاديمية وَحْيٌ وَنَمَاء أُترجم لك القاعدة إلى خطوات قصيرة ملموسة نطبقها مباشرة خلال ثلاثين أو خمس وأربعين دقيقة، فتشعر أن التجويد قريب وسهل وممتع مهما كان انشغالك.\n\nتجويد عملي راقٍ يحترم وقتك ينتظرك في أكاديمية وَحْيٌ وَنَمَاء — احجز حصتك التجريبية المجانية الآن.`;
    case 'kids':
      return `السلام عليكم ورحمة الله وبركاته أولياء الأمور الكرام.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nتحفيظ الأطفال للقرآن يبدأ بالمحبة والرفق واللطف، حتى يُقبل طفلك على الحصة بحماس وشوق لا بإجبار.\nفي حصصنا نجمع بين تصحيح النطق بالقاعدة النورانية، والحفظ المتقن والمراجعة الذكية، مع متابعة واضحة لولي الأمر بعد كل حصة.\n\nاحجز حصة تقييم مجانية لطفلك الآن لنبدأ معاً خطة حفظ هادئة ومحبّبة تناسب عمره ووقته.`;
    case 'ijazah':
      return `السلام عليكم ورحمة الله وبركاته طلاب كتاب الله الكرام.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nإن كنت تطمح لإتقان التلاوة وضبط المخارج والصفات والارتقاء نحو نيل الإجازة بالسند المتصل، فنحن نضع لك برنامج عرض ومراجعة متدرّجاً يجمع بين دقّة الأداء ومرونة المواعيد.\n\nابدأ الآن بطلب جلسة اختبار وتحديد مستوى مجانية في أكاديمية وَحْيٌ وَنَمَاء.`;
    case 'tajweed':
      return `السلام عليكم ورحمة الله وبركاته.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nنبدأ معك من تصحيح سورة الفاتحة وقصار السور ثم التدرّج العملي في أحكام النون الساكنة والمدود والمخارج، بتطبيق مباشر داخل الحصة حتى تلمس الفرق في قراءتك من أول أسبوع.\n\nيسعدني استقبالك في حصة تقييم مجانية الآن.`;
    default:
      return '';
  }
}

export default function VoiceTeleprompterModal({
  open,
  onClose,
  onSubmitted,
  teacherName = '',
  isFemale = false,
  locale = 'ar',
  isRTL = true,
  toast,
}) {
  const isAr = locale === 'ar';
  const [preset, setPreset] = useState('professionals');
  const [scriptText, setScriptText] = useState('');
  const [title, setTitle] = useState('');
  const [editingScript, setEditingScript] = useState(false);
  const [fontScale, setFontScale] = useState('md'); // sm | md | lg
  const [scrollSpeed, setScrollSpeed] = useState(1); // 0 | 1 | 2 | 3

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [audioFile, setAudioFile] = useState(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState('');
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  const previewUrlRef = useRef('');
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const secondsRef = useRef(0);
  const scrollBoxRef = useRef(null);
  const scrollTimerRef = useRef(null);

  useEffect(() => {
    previewUrlRef.current = audioPreviewUrl;
  }, [audioPreviewUrl]);

  const stopAutoScroll = useCallback(() => {
    if (scrollTimerRef.current) {
      window.clearInterval(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  }, []);

  const stopMicHardware = useCallback(() => {
    stopAutoScroll();
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try { recorderRef.current.stop(); } catch { /* ignore */ }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setRecording(false);
  }, [stopAutoScroll]);

  useEffect(() => {
    if (!open) {
      stopMicHardware();
      return;
    }
    setPreset('professionals');
    setScriptText(buildPresetScript('professionals', teacherName, isFemale, isAr));
    setTitle(
      isAr
        ? `تعريف ${isFemale ? 'المعلّمة' : 'المعلّم'} ${String(teacherName || '').trim()} — للموشن جرافيك`.trim()
        : `Intro Voiceover — ${String(teacherName || '').trim() || 'Tutor'}`
    );
    setEditingScript(false);
    setErrorMsg('');
    setSeconds(0);
    setRecordedDuration(0);
    setAudioFile(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      setAudioPreviewUrl('');
    }
    setUploadProgress(0);
  }, [isAr, isFemale, open, stopMicHardware, teacherName]);

  useEffect(() => () => {
    stopMicHardware();
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
  }, [stopMicHardware]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape' && !recording && !submitting) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open, recording, submitting]);

  // Smooth teleprompter auto-scroll while recording
  useEffect(() => {
    stopAutoScroll();
    if (!recording || scrollSpeed === 0 || editingScript) return undefined;
    const stepPx = scrollSpeed === 1 ? 1.1 : scrollSpeed === 2 ? 2.1 : 3.4;
    scrollTimerRef.current = window.setInterval(() => {
      const box = scrollBoxRef.current;
      if (box) box.scrollTop += stepPx;
    }, 60);
    return stopAutoScroll;
  }, [editingScript, recording, scrollSpeed, stopAutoScroll]);

  const presetChips = useMemo(() => [
    { id: 'professionals', label: isAr ? 'المشغولين والمهنيين ⭐' : 'Busy Professionals ⭐' },
    { id: 'kids', label: isAr ? 'الأطفال والأسرة' : 'Kids & Family' },
    { id: 'ijazah', label: isAr ? 'الإجازة والسند' : 'Ijazah & Sanad' },
    { id: 'tajweed', label: isAr ? 'الفاتحة والتجويد' : 'Fatiha & Tajweed' },
    { id: 'custom', label: isAr ? 'نص حر' : 'Custom Script' },
  ], [isAr]);

  const handleSelectPreset = (id) => {
    if (recording) return;
    setPreset(id);
    if (id === 'custom') {
      setEditingScript(true);
    } else {
      setScriptText(buildPresetScript(id, teacherName, isFemale, isAr));
      setEditingScript(false);
      if (scrollBoxRef.current) scrollBoxRef.current.scrollTop = 0;
    }
  };

  const handleStopRecording = useCallback(() => {
    stopAutoScroll();
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  }, [stopAutoScroll]);

  const handleStartRecording = async () => {
    if (recording) return;
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setErrorMsg(
        isAr
          ? 'المتصفح الحالي لا يدعم التسجيل المباشر بالميكروفون؛ يمكنك رفع ملف صوتي جاهز بالزر أدناه.'
          : 'Live microphone recording is unsupported in this browser; please upload a ready audio file below.'
      );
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
        const file = new File([blob], `teleprompter-intro-${Date.now()}.${ext}`, { type: finalMime });
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
        setAudioPreviewUrl(URL.createObjectURL(blob));
        setAudioFile(file);
        setRecordedDuration(Math.max(1, secondsRef.current));
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((tr) => tr.stop());
          streamRef.current = null;
        }
      };
      recorderRef.current = recorder;
      secondsRef.current = 0;
      setSeconds(0);
      setRecordedDuration(0);
      setEditingScript(false);
      if (scrollBoxRef.current) scrollBoxRef.current.scrollTop = 0;
      recorder.start();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        secondsRef.current += 1;
        setSeconds(secondsRef.current);
        if (secondsRef.current >= 180) {
          handleStopRecording();
        }
      }, 1000);
    } catch {
      setErrorMsg(
        isAr
          ? 'يرجى السماح بصلاحية الميكروفون من المتصفح لبدء التسجيل الصوتي.'
          : 'Please allow microphone access in your browser to start recording.'
      );
    }
  };

  const handlePickReadyAudio = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    setAudioFile(file);
    setAudioPreviewUrl(URL.createObjectURL(file));
    const dur = await detectMediaDuration(file);
    setRecordedDuration(dur || 0);
    setErrorMsg('');
  };

  const handleResetRecording = () => {
    if (recording || submitting) return;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    setAudioPreviewUrl('');
    setAudioFile(null);
    setSeconds(0);
    setRecordedDuration(0);
    setErrorMsg('');
    if (scrollBoxRef.current) scrollBoxRef.current.scrollTop = 0;
  };

  const handleSubmitToAdmin = async () => {
    if (!audioFile || submitting || recording) return;
    setErrorMsg('');
    setSubmitting(true);
    setUploadProgress(6);

    const cleanTitle = (title.trim() || (isAr ? 'تسجيل تعريفي للموشن جرافيك' : 'Motion-Graphic Voiceover')).slice(0, 140);
    const cleanScript = scriptText.trim().slice(0, 1500);
    const durationSeconds = Math.max(1, Math.round(recordedDuration || (await detectMediaDuration(audioFile)) || 1));

    try {
      const uploadStatus = await api.get('/api/uploads/status').catch(() => ({ driver: 'local' }));
      const useDirectBlob = uploadStatus?.driver === 'vercel-blob';

      if (useDirectBlob) {
        const uploaded = await uploadFileDirect(audioFile, 'teacher-public', {
          onUploadProgress: (evt) => {
            if (evt?.percentage) setUploadProgress(Math.min(92, Math.round(evt.percentage)));
          },
        });
        setUploadProgress(96);
        await api.post('/api/teacher-portfolio/mine', {
          type: 'audio_recitation',
          title: cleanTitle,
          collectionName: isAr ? 'فيديوهات التعريف والموشن' : 'Motion Intro Studio',
          description: cleanScript,
          durationSeconds,
          isMotionGraphicOrScreen: true,
          mediaRef: {
            url: uploaded.url,
            pathname: uploaded.pathname,
            contentType: uploaded.contentType,
            size: uploaded.size,
          },
        }, { auth: true });
      } else {
        const fd = new FormData();
        fd.append('type', 'audio_recitation');
        fd.append('title', cleanTitle);
        fd.append('collectionName', isAr ? 'فيديوهات التعريف والموشن' : 'Motion Intro Studio');
        fd.append('description', cleanScript);
        fd.append('durationSeconds', String(durationSeconds));
        fd.append('isMotionGraphicOrScreen', 'true');
        fd.append('media', audioFile);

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
        if (!resp.ok) throw new Error(data?.error || (isAr ? 'تعذر إرسال التسجيل' : 'Could not submit recording'));
      }

      setUploadProgress(100);
      toast?.success?.(
        isAr
          ? 'تم إرسال تسجيلك الصوتي والسكريبت للإدارة بنجاح — ستحوّله الإدارة لفيديو موشن جرافيك وتنشره على ملفك!'
          : 'Your voiceover and script were sent to Admin for motion-graphic video production!'
      );
      onSubmitted?.();
      onClose?.();
    } catch (err) {
      setErrorMsg(err?.message || (isAr ? 'تعذر رفع التسجيل الآن، حاول مرة أخرى.' : 'Upload failed, please try again.'));
    } finally {
      setSubmitting(false);
      setUploadProgress(0);
    }
  };

  if (!open) return null;

  const promptFontClass = fontScale === 'lg' ? 'text-xl md:text-2xl leading-loose' : fontScale === 'sm' ? 'text-sm md:text-base leading-relaxed' : 'text-base md:text-lg leading-loose';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="teleprompter-modal-title"
      dir={isRTL ? 'rtl' : 'ltr'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-5 overflow-y-auto"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget && !recording && !submitting) onClose?.();
      }}
    >
      <div className="my-auto w-full max-w-3xl rounded-2xl border border-[var(--wn-gold)]/40 bg-[var(--wn-surface)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 bg-gradient-to-l from-[var(--wn-emerald-deep)] to-[var(--wn-emerald-dark)] px-5 py-4 text-[var(--wn-white)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--wn-gold)]/20 text-[var(--wn-gold-soft)]">
              <Sparkles size={18} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 id="teleprompter-modal-title" className="text-sm sm:text-base font-black truncate">
                {isAr ? 'استوديو الملقّن الصوتي (لإنتاج فيديو الموشن جرافيك)' : 'Voice Teleprompter Studio (Motion-Graphic Pipeline)'}
              </h3>
              <p className="text-xs text-[var(--wn-mint)] truncate">
                {isAr
                  ? 'اقرأ السكريبت بوضوح وسجّل صوتك بضغطة واحدة — وستحوّله الإدارة لفيديو موشن جرافيك احترافي لملفك'
                  : 'Read your personalized script in 1 click — Admin transforms your voice into a luxury motion-graphic video'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={recording || submitting}
            onClick={onClose}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-40"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[80vh] overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Script Presets */}
          <div className="space-y-2">
            <span className="block text-xs font-extrabold text-[var(--wn-heading)]">
              {isAr ? '1. اختر قالب السكريبت الجاهز (مخصّص باسمك تلقائيًا):' : '1. Choose a personalized script preset:'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {presetChips.map((chip) => {
                const active = preset === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    disabled={recording || submitting}
                    onClick={() => handleSelectPreset(chip.id)}
                    className={`min-h-[36px] rounded-full border px-3 text-xs font-extrabold transition ${
                      active
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-white'
                        : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Teleprompter Display Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--wn-text-secondary)]">
                <Type size={13} aria-hidden="true" />
                <span>{isAr ? 'حجم الخط:' : 'Text:'}</span>
              </span>
              {[
                { id: 'sm', label: isAr ? 'صغير' : 'S' },
                { id: 'md', label: isAr ? 'متوسط' : 'M' },
                { id: 'lg', label: isAr ? 'كبير' : 'L' },
              ].map((sz) => (
                <button
                  key={sz.id}
                  type="button"
                  onClick={() => setFontScale(sz.id)}
                  className={`rounded-lg px-2 py-1 text-xs font-bold ${
                    fontScale === sz.id
                      ? 'bg-[var(--wn-emerald)] text-white'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'
                  }`}
                >
                  {sz.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {isAr ? 'سرعة التحريك:' : 'Scroll:'}
              </span>
              {[
                { v: 0, label: isAr ? 'ثابت' : 'Off' },
                { v: 1, label: isAr ? 'بطيء' : '1×' },
                { v: 2, label: isAr ? 'متوسط' : '2×' },
                { v: 3, label: isAr ? 'سريع' : '3×' },
              ].map((sp) => (
                <button
                  key={sp.v}
                  type="button"
                  onClick={() => setScrollSpeed(sp.v)}
                  className={`rounded-lg px-2 py-1 text-xs font-bold ${
                    scrollSpeed === sp.v
                      ? 'bg-[var(--wn-gold)] text-[var(--wn-emerald-deep)]'
                      : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'
                  }`}
                >
                  {sp.label}
                </button>
              ))}

              <button
                type="button"
                disabled={recording}
                onClick={() => setEditingScript((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1 text-xs font-bold text-[var(--wn-heading)]"
              >
                <Edit3 size={12} aria-hidden="true" />
                <span>{editingScript ? (isAr ? 'وضع القراءة' : 'Read Mode') : (isAr ? 'تعديل النص' : 'Edit Script')}</span>
              </button>
            </div>
          </div>

          {/* Teleprompter Screen */}
          {editingScript ? (
            <textarea
              rows={7}
              maxLength={1500}
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              placeholder={isAr ? 'اكتب السكريبت التعريفي الذي تريد قراءته...' : 'Write your custom intro script...'}
              className="input-field w-full text-sm leading-relaxed"
            />
          ) : (
            <div
              ref={scrollBoxRef}
              className="h-56 sm:h-64 overflow-y-auto rounded-2xl border border-[var(--wn-gold)]/40 bg-[var(--wn-emerald-deep)] p-5 text-[var(--wn-mark-ivory)] shadow-inner"
            >
              <p className={`${promptFontClass} font-bold whitespace-pre-line`}>
                {scriptText || (isAr ? 'اضغط «تعديل النص» لكتابة السكريبت الخاص بك.' : 'Click Edit Script to write your text.')}
              </p>
              <div className="h-24" aria-hidden="true" />
            </div>
          )}

          {/* Title Input */}
          <div>
            <label htmlFor="tp-audio-title" className="block text-xs font-bold text-[var(--wn-heading)]">
              {isAr ? 'عنوان التسجيل (يظهر للإدارة ومساعد الموشن جرافيك):' : 'Recording title:'}
            </label>
            <input
              id="tp-audio-title"
              maxLength={140}
              disabled={recording || submitting}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="input-field mt-1 w-full text-xs"
            />
          </div>

          {/* Recorder & Ready Audio Bar */}
          <div className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[var(--wn-badge-emerald-text)]">
                <Mic size={16} className={recording ? 'animate-pulse text-[var(--wn-danger)]' : ''} aria-hidden="true" />
                <span>
                  {recording
                    ? (isAr ? 'جاري التسجيل الآن — اقرأ النص أعلاه بهدوء ووضوح…' : 'Recording live — read the prompt above clearly…')
                    : audioFile
                      ? (isAr ? 'التسجيل جاهز للمعاينة والإرسال للإدارة ✓' : 'Recording ready to preview & submit ✓')
                      : (isAr ? '2. ابدأ التسجيل بالميكروفون أو ارفع ملفًا صوتيًا جاهزًا:' : '2. Record via mic or upload a ready audio file:')}
                </span>
              </div>
              <span className="font-mono text-sm font-black text-[var(--wn-heading)]">
                {formatClock(recording ? seconds : recordedDuration)} / 03:00
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!recording ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleStartRecording}
                  className="wn-btn wn-btn--primary min-h-[44px] flex-1 text-xs font-extrabold"
                >
                  <Mic size={15} aria-hidden="true" />
                  <span>{audioFile ? (isAr ? 'تسجيل نسخة جديدة' : 'Record New Take') : (isAr ? 'ابدأ القراءة والتسجيل الآن' : 'Start Reading & Recording')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--wn-danger)] px-4 text-xs font-extrabold text-white"
                >
                  <Square size={14} fill="currentColor" aria-hidden="true" />
                  <span>{isAr ? 'إيقاف التسجيل وحفظه' : 'Stop & Save Recording'}</span>
                </button>
              )}

              {!recording && (
                <label
                  htmlFor="tp-ready-audio"
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3.5 text-xs font-bold text-[var(--wn-heading)] cursor-pointer ${submitting ? 'opacity-50 pointer-events-none' : ''}`}
                >
                  <Upload size={14} aria-hidden="true" />
                  <span>{isAr ? 'رفع صوت جاهز' : 'Upload Audio'}</span>
                  <input
                    id="tp-ready-audio"
                    type="file"
                    accept="audio/mpeg,audio/wav,audio/ogg,audio/webm,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a,.ogg,.webm"
                    className="sr-only"
                    onChange={handlePickReadyAudio}
                  />
                </label>
              )}

              {audioFile && !recording && !submitting && (
                <button
                  type="button"
                  onClick={handleResetRecording}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-text-secondary)]"
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>{isAr ? 'مسح' : 'Clear'}</span>
                </button>
              )}
            </div>

            {audioPreviewUrl && !recording && (
              <audio src={audioPreviewUrl} controls className="w-full" />
            )}
          </div>

          {errorMsg && (
            <div role="alert" className="flex items-center gap-2 rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3 text-xs font-bold text-[var(--wn-status-danger-text)]">
              <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {submitting && uploadProgress > 0 && (
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                <div className="h-full bg-[var(--wn-emerald)] transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
              <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {isAr ? `جاري إرسال الصوت والسكريبت للإدارة (${uploadProgress}%)…` : `Submitting to Admin (${uploadProgress}%)…`}
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--wn-text-secondary)]">
              <Film size={14} className="text-[var(--wn-gold)]" aria-hidden="true" />
              <span>{isAr ? 'سيصل الصوت + النص معًا في طابور الإدارة لتحويله لموشن جرافيك.' : 'Voice + script arrive together in Admin queue for motion production.'}</span>
            </span>
            <button
              type="button"
              disabled={!audioFile || recording || submitting}
              onClick={handleSubmitToAdmin}
              className="wn-btn wn-btn--primary min-h-[44px] px-5 text-xs font-extrabold disabled:opacity-50"
            >
              {submitting ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
              <span>{submitting ? (isAr ? 'جاري الإرسال…' : 'Sending…') : (isAr ? 'إرسال التسجيل للإدارة لتحويله لموشن جرافيك' : 'Send to Admin for Motion Video')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
