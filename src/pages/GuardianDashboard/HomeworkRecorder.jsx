import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, RotateCcw, Send, Square, Upload } from 'lucide-react';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';
import { pickPreferredRecorderMime, resolveAudioFileMetadata } from '../../utils/audioRecorder';
import { useI18n } from '../../i18n';
import { getFamilyPortalCopy } from '../../i18n/familyPortalLocales';

export default function HomeworkRecorder({ task, studentId, childName = '', onSubmitted }) {
  const { locale } = useI18n();
  const copy = getFamilyPortalCopy(locale).homeworkRecorder;
  const [phase, setPhase] = useState('idle');
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState(null);
  const [pickedFile, setPickedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [error, setError] = useState('');
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const fileInputRef = useRef(null);

  const stopTracks = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  useEffect(() => () => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      try { recorderRef.current.stop(); } catch { /* ignore */ }
    }
    stopTracks();
  }, []);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const start = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = pickPreferredRecorderMime();
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || mime || 'audio/webm';
        const nextBlob = new Blob(chunksRef.current, { type });
        setPickedFile(null);
        setBlob(nextBlob);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(nextBlob);
        });
        stopTracks();
        setPhase('recorded');
      };
      recorder.start(250);
      setPhase('recording');
      setSeconds(0);
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= 600) {
            if (recorderRef.current && recorderRef.current.state === 'recording') {
              recorderRef.current.stop();
            }
            if (timerRef.current) clearInterval(timerRef.current);
            return 600;
          }
          return value + 1;
        });
      }, 1000);
    } catch {
      stopTracks();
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

  const handleFilePick = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    setPickedFile(file);
    setBlob(file);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    setPhase('recorded');
  };

  const reset = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setBlob(null);
    setPickedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setSeconds(0);
    setPhase('idle');
    setError('');
  };

  const send = async () => {
    if (!blob || phase === 'sending') return;
    setPhase('sending');
    setError('');
    try {
      let fileToUpload = pickedFile;
      if (!fileToUpload) {
        const { mime, ext } = resolveAudioFileMetadata(blob);
        fileToUpload = new File([blob], `recitation-${Date.now()}.${ext}`, { type: mime });
      }
      const storageFile = await uploadFileDirect(fileToUpload, 'homework');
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

  const name = String(childName || '').trim() || copy.fallbackChild;

  return (
    <div className="mt-3 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-soft)] p-3">
      {phase === 'idle' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={start}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] hover:bg-[var(--wn-emerald-hover)] transition"
            >
              <Mic size={16} aria-hidden="true" />
              {copy.record.replace('{name}', name)}
            </button>
            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 text-xs font-bold text-[var(--wn-text-primary)] hover:bg-[var(--wn-surface-soft)] transition">
              <Upload size={14} aria-hidden="true" />
              <span>{copy.uploadFile}</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.mp3,.m4a,.wav,.ogg,.webm,.aac"
                onChange={handleFilePick}
                className="sr-only"
              />
            </label>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-[var(--wn-text-secondary)]">{copy.help}</p>
        </>
      )}

      {phase === 'recording' && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 text-sm font-bold text-[var(--wn-text-danger)]">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[var(--wn-danger)]" aria-hidden="true" />
            {copy.recording} {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
          <button
            type="button"
            onClick={stop}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wn-danger)]/35 px-4 text-sm font-bold text-[var(--wn-text-danger)]"
          >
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
            <button
              type="button"
              onClick={send}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)]"
            >
              <Send size={15} aria-hidden="true" />
              {copy.send}
            </button>
            <button
              type="button"
              onClick={reset}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wn-border)] px-4 text-sm font-bold text-[var(--wn-text-secondary)]"
            >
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
