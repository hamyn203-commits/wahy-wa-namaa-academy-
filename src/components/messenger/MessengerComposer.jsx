import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Edit3,
  FileText,
  Headphones,
  Loader2,
  Mic,
  Paperclip,
  Pause,
  Play,
  RefreshCw,
  Reply,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import Modal from '../shared/Modal';
import { formatAudioClock } from './messengerCache';
import SmartAyahPickerModal from './SmartAyahPickerModal';

export default function MessengerComposer({
  conversationId,
  canSend = true,
  myRole = 'student',
  initialDraft = '',
  replyTo,
  editingMessage,
  droppedFile = null,
  onConsumeDroppedFile,
  focusTrigger = 0,
  sending = false,
  labels,
  onClearReply,
  onCancelEdit,
  onSendText,
  onSaveEdit,
  onSendVoice,
  onSendAttachment,
  onSendAyahCard,
  onTypingSignal,
  onDraftChange,
}) {
  const [text, setText] = useState(initialDraft || '');
  const [safetyNotice, setSafetyNotice] = useState('');
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [livePeaks, setLivePeaks] = useState([]);

  // Pre-send Voice Preview & Network Retry State
  const [voicePreview, setVoicePreview] = useState(null); // { blob, url, duration, waveform, failed }
  const [playingPreview, setPlayingPreview] = useState(false);

  // Attachment Preview Modal before Sending
  const [pendingAttachment, setPendingAttachment] = useState(null); // { file, previewUrl, caption, failed }
  const [ayahModalOpen, setAyahModalOpen] = useState(false);

  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const chunksRef = useRef([]);
  const peaksHistoryRef = useRef([]);
  const timerRef = useRef(null);
  const lastTypingSentRef = useRef(0);
  const stopActionRef = useRef('send'); // 'send' | 'preview' | 'discard'
  const recordSecRef = useRef(0);
  const previewAudioElRef = useRef(null);

  useEffect(() => {
    setText(editingMessage ? editingMessage.text : (initialDraft || ''));
    setSafetyNotice('');
  }, [conversationId, editingMessage, initialDraft]);

  useEffect(() => {
    if (focusTrigger > 0) {
      textareaRef.current?.focus();
    }
  }, [focusTrigger]);

  const openAttachmentPreview = useCallback((file) => {
    if (!file) return;
    const isImage = file.type.startsWith('image/');
    const previewUrl = isImage ? URL.createObjectURL(file) : '';
    setPendingAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { file, previewUrl, caption: text.trim(), failed: false };
    });
  }, [text]);

  useEffect(() => {
    if (droppedFile && canSend) {
      openAttachmentPreview(droppedFile);
      onConsumeDroppedFile?.();
    }
  }, [droppedFile, canSend, openAttachmentPreview, onConsumeDroppedFile]);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks?.().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const clearVoicePreview = useCallback(() => {
    if (previewAudioElRef.current) {
      previewAudioElRef.current.pause();
      previewAudioElRef.current = null;
    }
    setPlayingPreview(false);
    setVoicePreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  useEffect(() => () => {
    cleanupMedia();
    if (previewAudioElRef.current) {
      previewAudioElRef.current.pause();
      previewAudioElRef.current = null;
    }
  }, [cleanupMedia]);

  const emitTyping = (mode = 'typing') => {
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2600 && mode !== 'idle') return;
    lastTypingSentRef.current = now;
    onTypingSignal?.(mode);
  };

  const handleTextChange = (val) => {
    setText(val);
    if (safetyNotice) setSafetyNotice('');
    if (!editingMessage) {
      onDraftChange?.(val);
      if (val.trim()) emitTyping('typing');
    }
  };

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    const clean = text.trim();
    if (!clean || sending || !canSend) return;

    if (editingMessage) {
      const editRes = await onSaveEdit?.(editingMessage._id, clean);
      if (editRes && editRes.ok === false) {
        setSafetyNotice(editRes.error || '');
      }
      return;
    }

    const sendRes = await onSendText?.(clean);
    if (sendRes && sendRes.ok === false) {
      // Preserve student/teacher text so nothing is lost on safety notice or transient error!
      setSafetyNotice(sendRes.error || '');
      return;
    }

    setSafetyNotice('');
    setText('');
    onDraftChange?.('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handlePaste = (e) => {
    if (!canSend || sending) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file' && (item.type.startsWith('image/') || item.type === 'application/pdf')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          openAttachmentPreview(file);
          return;
        }
      }
    }
  };

  const dispatchVoiceBlob = useCallback(async (blob, duration, waveform) => {
    const ok = await onSendVoice?.(blob, duration, waveform);
    if (ok === false) {
      const url = URL.createObjectURL(blob);
      setVoicePreview({ blob, url, duration, waveform, failed: true });
    } else {
      clearVoicePreview();
    }
  }, [onSendVoice, clearVoicePreview]);

  const startVoiceRecording = async () => {
    if (!canSend || sending || recording) return;
    clearVoicePreview();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      peaksHistoryRef.current = [];
      stopActionRef.current = 'send';
      recordSecRef.current = 0;
      setRecordSec(0);
      setPaused(false);
      setLivePeaks([]);

      const candidates = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];
      const mimeType = candidates.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;

      let analyser = null;
      let dataArray = null;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        dataArray = new Uint8Array(analyser.frequencyBinCount);
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data?.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const finalDuration = Math.max(1, recordSecRef.current || 1);
        const sampled = peaksHistoryRef.current.slice(-44);
        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const action = stopActionRef.current;
        cleanupMedia();
        setRecording(false);
        setPaused(false);

        if (action === 'discard' || chunksRef.current.length === 0) return;
        const blob = new Blob(chunksRef.current, { type: actualMime });
        if (!blob.size) return;

        if (action === 'preview') {
          const url = URL.createObjectURL(blob);
          setVoicePreview({ blob, url, duration: finalDuration, waveform: sampled, failed: false });
          return;
        }

        await dispatchVoiceBlob(blob, finalDuration, sampled);
      };

      recorder.start(250);
      setRecording(true);
      emitTyping('recording_audio');

      timerRef.current = window.setInterval(() => {
        if (recorderRef.current?.state === 'recording') {
          recordSecRef.current += 1;
          setRecordSec(recordSecRef.current);
          if (recordSecRef.current >= 300) {
            stopActionRef.current = 'preview';
            recorderRef.current?.stop();
          }
          emitTyping('recording_audio');

          if (analyser && dataArray) {
            analyser.getByteFrequencyData(dataArray);
            const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length;
            const normalized = Math.max(14, Math.min(98, Math.round((avg / 180) * 100)));
            peaksHistoryRef.current.push(normalized);
            setLivePeaks(peaksHistoryRef.current.slice(-32));
          }
        }
      }, 1000);
    } catch {
      cleanupMedia();
    }
  };

  const togglePauseRecording = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording' && rec.pause) {
      rec.pause();
      setPaused(true);
    } else if (rec.state === 'paused' && rec.resume) {
      rec.resume();
      setPaused(false);
    }
  };

  const stopRecordingWithAction = (action) => {
    stopActionRef.current = action;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupMedia();
      setRecording(false);
    }
  };

  const togglePlayVoicePreview = () => {
    if (!voicePreview?.url) return;
    if (playingPreview && previewAudioElRef.current) {
      previewAudioElRef.current.pause();
      setPlayingPreview(false);
      return;
    }
    if (!previewAudioElRef.current) {
      const el = new Audio(voicePreview.url);
      el.onended = () => setPlayingPreview(false);
      el.onpause = () => setPlayingPreview(false);
      previewAudioElRef.current = el;
    }
    previewAudioElRef.current.play().then(() => setPlayingPreview(true)).catch(() => setPlayingPreview(false));
  };

  const handleFilePicked = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canSend || sending) return;
    openAttachmentPreview(file);
  };

  const confirmSendAttachment = async (e) => {
    e?.preventDefault?.();
    if (!pendingAttachment?.file || sending) return;
    const ok = await onSendAttachment?.(pendingAttachment.file, pendingAttachment.caption.trim());
    if (ok === false) {
      setPendingAttachment((prev) => (prev ? { ...prev, failed: true } : null));
      return;
    }
    if (pendingAttachment.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    setPendingAttachment(null);
    setText('');
  };

  const closeAttachmentPreview = () => {
    if (pendingAttachment?.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    setPendingAttachment(null);
  };

  const quickChips =
    myRole === 'teacher'
      ? labels.quickTeacher
      : myRole === 'guardian_participant'
        ? labels.quickGuardian
        : labels.quickStudent;

  return (
    <footer className="border-t border-[var(--wn-border)] bg-[var(--wn-surface)] p-3 space-y-2">
      {/* Friendly Safety Notice (Draft Preserved!) */}
      {safetyNotice && (
        <div role="alert" className="flex items-start justify-between gap-2 rounded-xl bg-[var(--wn-danger-soft)] border border-[var(--wn-danger)]/35 px-3 py-2 text-xs text-[var(--wn-text-danger)]">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <strong className="block font-bold">{labels.safetyBlockedTitle}</strong>
              <span className="block mt-0.5">{safetyNotice}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSafetyNotice('')}
            aria-label={labels.cancel}
            className="w-7 h-7 rounded-full hover:bg-black/5 inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Reply / Edit Context Strip */}
      {(replyTo || editingMessage) && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--wn-emerald-soft)] px-3 py-2 text-xs border-s-4 border-[var(--wn-emerald)]">
          <div className="min-w-0 flex-1">
            <strong className="inline-flex items-center gap-1 text-[var(--wn-heading)]">
              {editingMessage ? <Edit3 size={13} aria-hidden="true" /> : <Reply size={13} aria-hidden="true" />}
              <span>{editingMessage ? labels.editingMessage : `${labels.replyingTo} ${replyTo?.senderName || ''}`}</span>
            </strong>
            <p className="truncate text-[var(--wn-text-secondary)] mt-0.5">
              {editingMessage ? editingMessage.text : (replyTo?.text || replyTo?.replyTo?.textSnippet || '🎤')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => (editingMessage ? onCancelEdit?.() : onClearReply?.())}
            aria-label={labels.cancel}
            className="w-8 h-8 rounded-full hover:bg-[var(--wn-mint)] inline-flex items-center justify-center cursor-pointer"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Uploading Status Strip */}
      {sending && (
        <div className="flex items-center gap-2 rounded-xl bg-[var(--wn-emerald-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--wn-heading)]">
          <Loader2 size={14} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
          <span>{labels.uploadingMedia}</span>
        </div>
      )}

      {/* Pre-Send Voice Preview / Safe Retry Bar */}
      {voicePreview && !recording && (
        <div className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 border ${
          voicePreview.failed
            ? 'bg-[var(--wn-danger-soft)] border-[var(--wn-danger)]/40'
            : 'bg-[var(--wn-gold-soft)]/70 border-[var(--wn-gold)]'
        }`}>
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={togglePlayVoicePreview}
              aria-label={playingPreview ? labels.pause : labels.previewVoice}
              className="w-9 h-9 rounded-full bg-[var(--wn-emerald)] text-[var(--wn-white)] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              {playingPreview ? <Pause size={15} aria-hidden="true" /> : <Play size={15} className="ms-0.5" aria-hidden="true" />}
            </button>
            <div className="min-w-0 text-xs">
              <strong className="block text-[var(--wn-heading)] truncate">
                {voicePreview.failed ? labels.uploadFailedRetry : labels.voicePreviewReady}
              </strong>
              <span className="font-mono text-[var(--wn-text-secondary)]">
                🎙️ {formatAudioClock(voicePreview.duration)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={sending}
              onClick={clearVoicePreview}
              title={labels.cancel}
              aria-label={labels.cancel}
              className="w-9 h-9 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-danger)] inline-flex items-center justify-center cursor-pointer"
            >
              <Trash2 size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => {
                clearVoicePreview();
                startVoiceRecording();
              }}
              title={labels.reRecordVoice}
              className="px-2.5 h-9 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>{labels.reRecordVoice}</span>
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={() => dispatchVoiceBlob(voicePreview.blob, voicePreview.duration, voicePreview.waveform)}
              className="px-3.5 h-9 rounded-full bg-[var(--wn-emerald)] text-[var(--wn-white)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {voicePreview.failed ? <RefreshCw size={14} aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
              <span>{voicePreview.failed ? labels.retryNow : labels.send}</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Chips */}
      {canSend && !recording && !voicePreview && !editingMessage && quickChips?.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {quickChips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={sending}
              onClick={() => onSendText?.(chip)}
              className="px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 bg-[var(--wn-surface-sunken)] hover:bg-[var(--wn-emerald-soft)] text-[var(--wn-heading)] border border-[var(--wn-border)] cursor-pointer transition"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Active Voice Recording Bar */}
      {recording ? (
        <div className="flex items-center justify-between gap-2.5 rounded-2xl bg-[var(--wn-surface-sunken)] border border-[var(--wn-border-strong)] px-3 py-2">
          <button
            type="button"
            onClick={() => stopRecordingWithAction('discard')}
            aria-label={labels.cancel}
            title={labels.cancel}
            className="w-10 h-10 rounded-full bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Trash2 size={17} aria-hidden="true" />
          </button>

          <div className="flex items-center gap-2 flex-1 min-w-0">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${paused ? 'bg-[var(--wn-gold)]' : 'bg-[var(--wn-danger)] animate-ping'}`} />
            <strong className="font-mono text-sm text-[var(--wn-text-primary)]">{formatAudioClock(recordSec)}</strong>
            <div className="flex items-center gap-[2px] h-6 flex-1 min-w-0 overflow-hidden">
              {(livePeaks.length ? livePeaks : [25, 45, 30, 60, 40, 50]).map((p, idx) => (
                <span
                  key={idx}
                  style={{ height: `${p}%` }}
                  className="w-1 rounded-full bg-[var(--wn-emerald)]"
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={togglePauseRecording}
              title={paused ? labels.resume : labels.pause}
              aria-label={paused ? labels.resume : labels.pause}
              className="w-9 h-9 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-heading)] inline-flex items-center justify-center cursor-pointer"
            >
              {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => stopRecordingWithAction('preview')}
              title={labels.previewVoice}
              className="px-2.5 h-9 rounded-full bg-[var(--wn-gold-soft)] border border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Headphones size={13} aria-hidden="true" />
              <span className="hidden sm:inline">{labels.previewVoice}</span>
            </button>
            <button
              type="button"
              onClick={() => stopRecordingWithAction('send')}
              aria-label={labels.send}
              className="w-10 h-10 rounded-full bg-[var(--wn-emerald)] text-[var(--wn-white)] inline-flex items-center justify-center cursor-pointer"
            >
              <Send size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,application/pdf"
            className="hidden"
            onChange={handleFilePicked}
          />

          <button
            type="button"
            disabled={!canSend || sending}
            onClick={() => fileInputRef.current?.click()}
            title={labels.attachMedia}
            aria-label={labels.attachMedia}
            className="w-11 h-11 shrink-0 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-soft)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <Paperclip size={18} aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={!canSend || sending}
            onClick={() => setAyahModalOpen(true)}
            title={labels.attachAyah}
            aria-label={labels.attachAyah}
            className="w-11 h-11 shrink-0 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] hover:border-[var(--wn-gold)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
          >
            <BookOpen size={18} aria-hidden="true" />
          </button>

          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => handleTextChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            disabled={!canSend || sending}
            rows={1}
            maxLength={3000}
            placeholder={labels.writePlaceholder}
            className="flex-1 min-h-[44px] max-h-28 resize-y rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-primary)] px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)] disabled:opacity-50"
          />

          {text.trim() || editingMessage ? (
            <button
              type="submit"
              disabled={!text.trim() || sending || !canSend}
              aria-label={labels.send}
              className="w-11 h-11 shrink-0 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
            >
              {sending ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <Send size={18} aria-hidden="true" />}
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSend || sending}
              onClick={startVoiceRecording}
              title={labels.voiceRecordLabel}
              aria-label={labels.voiceRecordLabel}
              className="w-11 h-11 shrink-0 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] inline-flex items-center justify-center cursor-pointer disabled:opacity-45"
            >
              <Mic size={19} aria-hidden="true" />
            </button>
          )}
        </form>
      )}

      {/* Pre-Send Image / PDF / Video Preview Modal */}
      <Modal
        isOpen={Boolean(pendingAttachment)}
        onClose={closeAttachmentPreview}
        title={labels.previewAttachmentTitle}
        maxWidth="480px"
        ariaLabel={labels.previewAttachmentTitle}
      >
        {pendingAttachment && (
          <form onSubmit={confirmSendAttachment} className="space-y-3">
            {pendingAttachment.previewUrl ? (
              <div className="rounded-xl overflow-hidden bg-[var(--wn-surface-sunken)] border border-[var(--wn-border)] flex items-center justify-center max-h-64">
                <img
                  src={pendingAttachment.previewUrl}
                  alt={pendingAttachment.file.name}
                  className="max-h-64 w-auto object-contain"
                />
              </div>
            ) : (
              <div className="rounded-xl p-3 bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] inline-flex items-center justify-center shrink-0">
                  <FileText size={20} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <strong className="block text-xs truncate text-[var(--wn-text-primary)]">{pendingAttachment.file.name}</strong>
                  <small className="text-[11px] text-[var(--wn-text-secondary)]">
                    {(pendingAttachment.file.size / (1024 * 1024)).toFixed(2)} MB
                  </small>
                </div>
              </div>
            )}

            <input
              type="text"
              value={pendingAttachment.caption}
              onChange={(e) => setPendingAttachment((p) => (p ? { ...p, caption: e.target.value } : null))}
              placeholder={labels.captionPlaceholder}
              maxLength={1000}
              className="w-full min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 text-sm text-[var(--wn-text-primary)]"
            />

            {pendingAttachment.failed && (
              <p className="text-xs text-[var(--wn-text-danger)] font-semibold">{labels.uploadFailedRetry}</p>
            )}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={sending}
                className="flex-1 min-h-[44px] rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] font-bold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
                <span>{pendingAttachment.failed ? labels.retryNow : labels.send}</span>
              </button>
              <button
                type="button"
                onClick={closeAttachmentPreview}
                className="px-4 min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-text-secondary)] cursor-pointer"
              >
                {labels.cancel}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Smart Mushaf Ayah Card Picker Modal */}
      <SmartAyahPickerModal
        isOpen={ayahModalOpen}
        onClose={() => setAyahModalOpen(false)}
        onSubmit={onSendAyahCard}
        sending={sending}
        labels={labels}
      />
    </footer>
  );
}
