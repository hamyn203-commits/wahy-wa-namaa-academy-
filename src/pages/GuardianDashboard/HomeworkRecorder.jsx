import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, RotateCcw, Send, Square } from 'lucide-react';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';

const COPY = {
  ar: {
    record: 'سجّل تسميع {name}',
    recording: 'جاري التسجيل…',
    stop: 'إيقاف التسجيل',
    review: 'راجع التسجيل ثم أرسله للمعلم',
    send: 'إرسال التسميع للمعلم',
    reset: 'إعادة التسجيل',
    sending: 'جاري الإرسال…',
    done: 'تم إرسال التسميع للمعلم',
    err: 'تعذر إرسال التسميع. حاول مرة أخرى.',
    mic: 'تعذر الوصول إلى الميكروفون. اسمح بالوصول ثم أعد المحاولة.',
    help: 'مناسب للأطفال 5–8 سنوات: يسجل ولي الأمر التسميع نيابة عن الطفل.',
  },
  en: {
    record: "Record {name}'s recitation",
    recording: 'Recording…',
    stop: 'Stop recording',
    review: 'Review the recording, then send it to the teacher',
    send: 'Send recitation to teacher',
    reset: 'Record again',
    sending: 'Sending…',
    done: 'Recitation sent to the teacher',
    err: 'Could not send the recitation. Please retry.',
    mic: 'Microphone unavailable. Allow access and retry.',
    help: 'Designed for ages 5–8: the guardian records the recitation on the child behalf.',
  },
};

export default function HomeworkRecorder({ task, studentId, isRTL, onSubmitted }) {
  const copy = isRTL ? COPY.ar : COPY.en;
  const [phase, setPhase] = useState('idle');
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [error, setError] = useState('');
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const start = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || 'audio/webm';
        const nextBlob = new Blob(chunksRef.current, { type });
        setBlob(nextBlob);
        setPreviewUrl(URL.createObjectURL(nextBlob));
        stream.getTracks().forEach((track) => track.stop());
        setPhase('recorded');
      };
      recorder.start();
      setPhase('recording');
      setSeconds(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => setSeconds((value) => value + 1), 1000);
    } catch {
      setError(copy.mic);
      setPhase('idle');
    }
  };

  const stop = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const reset = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setBlob(null);
    setSeconds(0);
    setPhase('idle');
    setError('');
  };

  const send = async () => {
    if (!blob || phase === 'sending') return;
    setPhase('sending');
    setError('');
    try {
      const file = new File([blob], `recitation-${Date.now()}.webm`, { type: blob.type || 'audio/webm' });
      const storageFile = await uploadFileDirect(file, 'homework');
      await api.post(`/api/homework/${task._id}/submit`, {
        storageFile,
        studentId,
      }, { auth: true });
      setPhase('done');
      if (onSubmitted) await onSubmitted(task);
    } catch (err) {
      setError(err?.message || copy.err);
      setPhase('recorded');
    }
  };

  const name = isRTL ? 'الطفل' : 'the child';

  return (
    <div className="mt-3 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-3">
      {phase === 'idle' && (
        <>
          <button
            type="button"
            onClick={start}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]"
          >
            <Mic size={16} aria-hidden="true" />
            {copy.record.replace('{name}', name)}
          </button>
          <p className="mt-2 text-[11px] leading-5 text-[var(--wn-text-secondary)]">{copy.help}</p>
        </>
      )}

      {phase === 'recording' && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 text-sm font-bold text-[var(--wn-text-danger)]">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[var(--wn-danger)]" aria-hidden="true" />
            {copy.recording} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
          <button type="button" onClick={stop} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wn-danger)]/35 px-4 text-sm font-bold text-[var(--wn-text-danger)]">
            <Square size={14} aria-hidden="true" />
            {copy.stop}
          </button>
        </div>
      )}

      {phase === 'recorded' && (
        <div className="grid gap-2">
          <p className="text-xs font-bold text-[var(--wn-heading)]">{copy.review}</p>
          {previewUrl && <audio src={previewUrl} controls preload="metadata" className="w-full" />}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={send} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]">
              <Send size={15} aria-hidden="true" />
              {copy.send}
            </button>
            <button type="button" onClick={reset} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wn-border)] px-4 text-sm font-bold text-[var(--wn-text-secondary)]">
              <RotateCcw size={15} aria-hidden="true" />
              {copy.reset}
            </button>
          </div>
        </div>
      )}

      {phase === 'sending' && (
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--wn-text-secondary)]" role="status">
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          {copy.sending}
        </div>
      )}

      {phase === 'done' && (
        <p className="text-sm font-bold text-[var(--wn-badge-emerald-text)]" role="status">{copy.done}</p>
      )}

      {error && <p className="mt-2 text-xs font-bold text-[var(--wn-text-danger)]" role="alert">{error}</p>}
    </div>
  );
}
