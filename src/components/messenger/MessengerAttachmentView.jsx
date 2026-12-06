import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  FileText,
  Headphones,
  Loader2,
  Mic,
  Pause,
  Sparkles,
  X,
} from 'lucide-react';
import api from '../../lib/api';

export function AyahCardBubble({ ayahCard, isMe, labels }) {
  const [playing, setPlaying] = useState(false);
  const audioRef = useRef(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, []);

  if (!ayahCard) return null;
  const rangeLabel = ayahCard.fromAyah === ayahCard.toAyah
    ? `${ayahCard.fromAyah}`
    : `${ayahCard.fromAyah} - ${ayahCard.toAyah}`;

  const toggleListen = () => {
    if (playing && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }
    const sPad = String(ayahCard.surahNumber || 1).padStart(3, '0');
    const aPad = String(ayahCard.fromAyah || 1).padStart(3, '0');
    const url = `https://everyayah.com/data/Husary_Muallim_128kbps/${sPad}${aPad}.mp3`;
    if (!audioRef.current) audioRef.current = new Audio();
    audioRef.current.pause();
    audioRef.current.src = url;
    audioRef.current.onended = () => setPlaying(false);
    audioRef.current.onerror = () => setPlaying(false);
    audioRef.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  };

  return (
    <div
      className={`rounded-xl p-3 my-1 border ${
        isMe
          ? 'bg-[var(--wn-emerald-deep)]/85 border-[var(--wn-gold)]/50 text-[var(--wn-white)]'
          : 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-text-primary)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b border-current/15 text-xs font-bold">
        <span className="inline-flex items-center gap-1.5">
          <BookOpen size={14} aria-hidden="true" />
          <span>
            {ayahCard.surahNameAr || ayahCard.surahNameEn || `سورة رقم ${ayahCard.surahNumber}`} • آية {rangeLabel}
          </span>
        </span>
        <div className="inline-flex items-center gap-2">
          {ayahCard.page ? <span className="opacity-80">ص {ayahCard.page}</span> : null}
          <button
            type="button"
            onClick={toggleListen}
            title={playing ? labels?.stopQari : labels?.listenQari}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
              isMe
                ? 'bg-[var(--wn-gold)] text-[var(--wn-emerald-deep)]'
                : 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
            }`}
          >
            {playing ? <Pause size={11} aria-hidden="true" /> : <Headphones size={11} aria-hidden="true" />}
            <span>{playing ? (labels?.stopQari || 'إيقاف') : '🎧'}</span>
          </button>
        </div>
      </div>

      {ayahCard.uthmaniText ? (
        <p
          style={{ fontFamily: 'var(--wn-font-quran)' }}
          className="text-lg leading-9 text-center py-1"
        >
          ﴿ {ayahCard.uthmaniText} ﴾
        </p>
      ) : null}

      {ayahCard.note ? (
        <p className="text-xs mt-2 pt-1.5 border-t border-current/10 opacity-95">
          💡 {ayahCard.note}
        </p>
      ) : null}
    </div>
  );
}

export function ActivityCardBubble({ kind, activityCard, isMe, labels, onActionFocusComposer }) {
  if (!activityCard) return null;
  const isSummary = kind === 'session_summary' || activityCard.cardType === 'session_summary';

  return (
    <div
      className={`rounded-xl p-3 my-1 border space-y-2 ${
        isMe
          ? 'bg-[var(--wn-emerald-deep)]/90 border-[var(--wn-gold)]/55 text-[var(--wn-white)]'
          : 'bg-[var(--wn-emerald-soft)] border-[var(--wn-border-mint)] text-[var(--wn-text-primary)]'
      }`}
    >
      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-current/15 text-xs font-bold">
        <span className="inline-flex items-center gap-1.5">
          <Sparkles size={14} className="text-[var(--wn-gold)]" aria-hidden="true" />
          <span>{isSummary ? labels?.sessionSummaryBadge : labels?.homeworkCardBadge}</span>
        </span>
      </div>

      {activityCard.title ? (
        <p className="text-sm font-bold leading-snug">{activityCard.title}</p>
      ) : null}

      {activityCard.surahRecited ? (
        <p className="text-xs font-semibold opacity-95">
          📖 {activityCard.surahRecited}
          {activityCard.fromAyah
            ? ` (${activityCard.fromAyah}${activityCard.toAyah ? ` - ${activityCard.toAyah}` : ''})`
            : ''}
        </p>
      ) : null}

      {isSummary && (activityCard.memorizationScore !== null || activityCard.tajweedScore !== null) ? (
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          {activityCard.memorizationScore !== null && activityCard.memorizationScore !== undefined && (
            <div className="rounded-lg px-2.5 py-1.5 bg-black/10 text-xs flex items-center justify-between">
              <span>{labels?.memorizationScore || 'الحفظ'}</span>
              <strong>⭐ {activityCard.memorizationScore}/10</strong>
            </div>
          )}
          {activityCard.tajweedScore !== null && activityCard.tajweedScore !== undefined && (
            <div className="rounded-lg px-2.5 py-1.5 bg-black/10 text-xs flex items-center justify-between">
              <span>{labels?.tajweedScore || 'التجويد'}</span>
              <strong>✨ {activityCard.tajweedScore}/10</strong>
            </div>
          )}
        </div>
      ) : null}

      {activityCard.notes ? (
        <p className="text-xs leading-relaxed opacity-95">💬 {activityCard.notes}</p>
      ) : null}

      {activityCard.nextHomework ? (
        <div className="rounded-lg px-2.5 py-1.5 bg-[var(--wn-gold-soft)] text-[var(--wn-text-primary)] text-xs">
          <strong>{labels?.nextHomeworkLabel || 'الواجب القادم:'}</strong> {activityCard.nextHomework}
        </div>
      ) : null}

      {!isMe && onActionFocusComposer ? (
        <button
          type="button"
          onClick={onActionFocusComposer}
          className="w-full min-h-[36px] rounded-lg bg-[var(--wn-gold)] text-[var(--wn-emerald-deep)] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Mic size={13} aria-hidden="true" />
          <span>{labels?.recordHomeworkNow}</span>
        </button>
      ) : null}
    </div>
  );
}

export default function MessengerAttachmentView({ kind, attachment, labels }) {
  const [src, setSrc] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [lightbox, setLightbox] = useState(false);
  const blobUrlRef = useRef('');

  useEffect(() => {
    let active = true;
    if (!attachment?.url) {
      setLoading(false);
      setFailed(true);
      return undefined;
    }

    setLoading(true);
    setFailed(false);

    (async () => {
      try {
        const res = await api.request(`${attachment.url}?mode=json`, {
          auth: true,
          json: false,
          method: 'GET',
        });
        const ct = String(res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = await res.json();
          if (active && data?.url) {
            setSrc(data.url);
            return;
          }
        }
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        blobUrlRef.current = objectUrl;
        if (active) setSrc(objectUrl);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = '';
      }
    };
  }, [attachment?.url]);

  if (loading) {
    return (
      <div className="inline-flex items-center gap-2 py-3 px-2 text-xs opacity-80">
        <Loader2 size={15} className="animate-spin" aria-hidden="true" />
        <span>...</span>
      </div>
    );
  }

  if (failed || !src) {
    return <p className="text-xs opacity-75 py-1">⚠️ تعذر عرض المرفق</p>;
  }

  if (kind === 'pdf') {
    return (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-2.5 rounded-xl p-2.5 my-1 bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border border-[var(--wn-border)] hover:border-[var(--wn-emerald)] transition"
      >
        <span className="w-9 h-9 rounded-lg bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] inline-flex items-center justify-center shrink-0">
          <FileText size={18} aria-hidden="true" />
        </span>
        <span className="flex-1 min-w-0">
          <strong className="block text-xs truncate">{attachment?.name || 'ملف PDF تعليمي'}</strong>
          <small className="text-[11px] text-[var(--wn-text-secondary)]">{labels.openPdf}</small>
        </span>
        <ExternalLink size={15} className="shrink-0 text-[var(--wn-emerald)]" aria-hidden="true" />
      </a>
    );
  }

  if (kind === 'video') {
    return (
      <video
        controls
        preload="metadata"
        src={src}
        className="w-full max-w-sm rounded-xl my-1 max-h-72 bg-[var(--wn-surface-dark)]"
      />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setLightbox(true)}
        className="block my-1 cursor-pointer focus-visible:outline-none"
      >
        <img
          src={src}
          alt={attachment?.name || 'Image'}
          loading="lazy"
          className="w-full max-w-xs max-h-64 object-cover rounded-xl border border-current/10"
        />
      </button>

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(false)}
          className="fixed inset-0 z-[200] bg-black/80 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightbox(false)}
            aria-label="Close"
            className="fixed top-4 end-4 w-11 h-11 rounded-full bg-[var(--wn-surface)] text-[var(--wn-text-primary)] inline-flex items-center justify-center cursor-pointer"
          >
            <X size={20} aria-hidden="true" />
          </button>
          <img
            src={src}
            alt={attachment?.name || 'Preview'}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[88vh] object-contain rounded-2xl shadow-2xl"
          />
        </div>
      )}
    </>
  );
}
