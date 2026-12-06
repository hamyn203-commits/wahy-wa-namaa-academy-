import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Mic, Pause, Pin, Play } from 'lucide-react';
import api from '../../lib/api';
import { buildFallbackWaveform, formatAudioClock } from './messengerCache';

const SPEEDS = [1, 1.5, 2];

export default function MessengerVoiceBubble({
  conversationId,
  message,
  canAddTimestampNote = false,
  labels,
  onAddTimestampNote,
  onEndedAutoNext,
  autoPlayTriggerId,
}) {
  const audioMeta = message.audio || {};
  const isMe = Boolean(message.isMe);
  const [blobUrl, setBlobUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(Number(audioMeta.durationSeconds || 0));
  const [speedIdx, setSpeedIdx] = useState(0);
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const audioElRef = useRef(null);
  const blobRef = useRef('');
  const markedListenRef = useRef(false);

  const bars = useMemo(() => {
    if (Array.isArray(audioMeta.waveform) && audioMeta.waveform.length >= 12) {
      return audioMeta.waveform.slice(0, 44);
    }
    return buildFallbackWaveform(message._id, 40);
  }, [audioMeta.waveform, message._id]);

  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      if (blobRef.current) {
        URL.revokeObjectURL(blobRef.current);
        blobRef.current = '';
      }
    };
  }, []);

  const ensureAudioLoaded = async () => {
    if (blobRef.current) return blobRef.current;
    if (!audioMeta.url) return '';
    setLoading(true);
    try {
      const response = await api.request(audioMeta.url, { auth: true, json: false, method: 'GET' });
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      blobRef.current = url;
      setBlobUrl(url);
      return url;
    } finally {
      setLoading(false);
    }
  };

  const togglePlay = async (seekToSecond = null) => {
    try {
      let el = audioElRef.current;
      if (!el) {
        const src = blobUrl || (await ensureAudioLoaded());
        if (!src) return;
        el = new Audio(src);
        el.playbackRate = SPEEDS[speedIdx];
        el.onloadedmetadata = () => {
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
        };
        el.ontimeupdate = () => {
          setCurrentTime(el.currentTime || 0);
        };
        el.onpause = () => setPlaying(false);
        el.onended = () => {
          setPlaying(false);
          setCurrentTime(0);
          onEndedAutoNext?.(message._id);
        };
        audioElRef.current = el;
      }

      if (seekToSecond !== null && Number.isFinite(seekToSecond)) {
        el.currentTime = Math.max(0, seekToSecond);
        setCurrentTime(el.currentTime);
        await el.play();
        setPlaying(true);
      } else if (playing) {
        el.pause();
        setPlaying(false);
      } else {
        // Pause any other playing voice note globally so two don't overlap
        window.dispatchEvent(new CustomEvent('wn:voice-exclusive', { detail: message._id }));
        await el.play();
        setPlaying(true);
      }

      if (!isMe && !markedListenRef.current && conversationId && message._id) {
        markedListenRef.current = true;
        api.post(`/api/chat/conversations/${conversationId}/messages/${message._id}/listen`, {}, { auth: true }).catch(() => {});
      }
    } catch {
      setPlaying(false);
    }
  };

  useEffect(() => {
    const onExclusive = (ev) => {
      if (ev?.detail !== message._id && audioElRef.current && !audioElRef.current.paused) {
        audioElRef.current.pause();
        setPlaying(false);
      }
    };
    window.addEventListener('wn:voice-exclusive', onExclusive);
    return () => window.removeEventListener('wn:voice-exclusive', onExclusive);
  }, [message._id]);

  useEffect(() => {
    if (autoPlayTriggerId && String(autoPlayTriggerId) === String(message._id) && !playing) {
      togglePlay(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlayTriggerId]);

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (audioElRef.current) {
      audioElRef.current.playbackRate = SPEEDS[next];
    }
  };

  const handleBarClick = (index) => {
    const total = duration || Number(audioMeta.durationSeconds || 1);
    const targetSec = (index / bars.length) * total;
    togglePlay(targetSec);
  };

  const submitNote = async (e) => {
    e.preventDefault();
    const clean = noteDraft.trim();
    if (!clean || savingNote) return;
    setSavingNote(true);
    try {
      await onAddTimestampNote?.(message._id, Math.round(currentTime), clean);
      setNoteDraft('');
      setShowNoteForm(false);
    } finally {
      setSavingNote(false);
    }
  };

  const totalSec = duration || Number(audioMeta.durationSeconds || 0);
  const progressRatio = totalSec > 0 ? Math.min(1, currentTime / totalSec) : 0;
  const notes = Array.isArray(audioMeta.timestampNotes) ? audioMeta.timestampNotes : [];

  return (
    <div className="min-w-[235px] max-w-[330px] space-y-2 py-0.5">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => togglePlay(null)}
          disabled={loading}
          aria-label={playing ? labels.pause : labels.voiceRecordLabel}
          className={`w-10 h-10 shrink-0 rounded-full inline-flex items-center justify-center cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)] ${
            isMe
              ? 'bg-[var(--wn-white)] text-[var(--wn-emerald-dark)]'
              : 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
          }`}
        >
          {loading ? (
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          ) : playing ? (
            <Pause size={18} aria-hidden="true" />
          ) : (
            <Play size={18} className="ms-0.5" aria-hidden="true" />
          )}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-[2px] h-8" role="group" aria-label="Audio waveform">
            {bars.map((peak, idx) => {
              const active = idx / bars.length <= progressRatio;
              const heightPct = Math.max(18, Math.min(100, peak));
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleBarClick(idx)}
                  style={{ height: `${heightPct}%` }}
                  className={`flex-1 min-w-[3px] rounded-full cursor-pointer transition-colors ${
                    isMe
                      ? active
                        ? 'bg-[var(--wn-gold)]'
                        : 'bg-[var(--wn-white)]/45 hover:bg-[var(--wn-white)]/75'
                      : active
                        ? 'bg-[var(--wn-emerald)]'
                        : 'bg-[var(--wn-border-strong)] hover:bg-[var(--wn-teal)]'
                  }`}
                  aria-label={`Seek ${idx}`}
                />
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 mt-1 text-[11px]">
            <span className="inline-flex items-center gap-1 font-mono opacity-90">
              <Mic
                size={12}
                className={audioMeta.isListened ? 'text-[var(--wn-gold)]' : 'opacity-70'}
                aria-hidden="true"
              />
              {formatAudioClock(playing || currentTime > 0 ? currentTime : totalSec)}
            </span>

            <div className="inline-flex items-center gap-1.5">
              {canAddTimestampNote && (
                <button
                  type="button"
                  onClick={() => setShowNoteForm((v) => !v)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                    isMe
                      ? 'bg-[var(--wn-emerald-deep)] text-[var(--wn-white)]'
                      : 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                  }`}
                >
                  {labels.addTimestampNote} {formatAudioClock(currentTime)}
                </button>
              )}
              <button
                type="button"
                onClick={cycleSpeed}
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                  isMe
                    ? 'bg-[var(--wn-emerald-dark)] text-[var(--wn-white)]'
                    : 'bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-heading)]'
                }`}
              >
                {SPEEDS[speedIdx]}x
              </button>
            </div>
          </div>
        </div>
      </div>

      {showNoteForm && (
        <form onSubmit={submitNote} className="flex items-center gap-1.5 pt-1">
          <input
            type="text"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder={labels.timestampPlaceholder}
            maxLength={350}
            className="flex-1 min-h-[34px] rounded-lg px-2.5 text-xs bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border border-[var(--wn-border)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingNote || !noteDraft.trim()}
            className="min-h-[34px] px-2.5 rounded-lg bg-[var(--wn-gold)] text-[var(--wn-emerald-deep)] text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {labels.saveNote}
          </button>
        </form>
      )}

      {notes.length > 0 && (
        <div className="space-y-1 pt-1 border-t border-current/15">
          {notes.map((n) => (
            <button
              key={n._id || `${n.second}-${n.text}`}
              type="button"
              onClick={() => togglePlay(n.second)}
              className={`w-full text-start flex items-start gap-1.5 rounded-lg px-2 py-1 text-xs cursor-pointer transition ${
                isMe
                  ? 'bg-[var(--wn-emerald-dark)]/80 text-[var(--wn-white)] hover:bg-[var(--wn-emerald-deep)]'
                  : 'bg-[var(--wn-gold-soft)] text-[var(--wn-text-primary)] hover:bg-[var(--wn-sand)]'
              }`}
            >
              <Pin size={12} className="shrink-0 mt-0.5 text-[var(--wn-gold-dark)]" aria-hidden="true" />
              <span className="font-mono font-bold shrink-0">[{formatAudioClock(n.second)}]</span>
              <span className="flex-1 min-w-0 break-words">{n.text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
