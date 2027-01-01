import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import './WahyVideoPlayer.css';

const SPEED_STEPS = [1, 1.25, 1.5];

function formatClock(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const total = Math.floor(s);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export default function WahyVideoPlayer({
  src,
  title = '',
  autoPlay = true,
  compact = false,
  locale = 'ar',
  errorLabel = '',
  retryLabel = '',
  onClose = null,
  onPlay = null,
  className = '',
}) {
  const isAr = locale === 'ar';
  const shellRef = useRef(null);
  const videoRef = useRef(null);
  const hideTimerRef = useRef(null);
  const firedPlayRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(Boolean(autoPlay));
  const [isBuffering, setIsBuffering] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [speedIndex, setSpeedIndex] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    firedPlayRef.current = false;
    setHasError(false);
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(0);
    setBufferedPct(0);
    setNaturalSize({ width: 0, height: 0 });
    setControlsVisible(true);
  }, [src, retryNonce]);

  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 2400);
  }, []);

  const revealControls = useCallback((keepOpen = false) => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    if (!keepOpen && videoRef.current && !videoRef.current.paused) {
      scheduleHideControls();
    }
  }, [scheduleHideControls]);

  useEffect(() => {
    if (!isPlaying || hasError) {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      setControlsVisible(true);
      return undefined;
    }
    scheduleHideControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, hasError, scheduleHideControls]);

  useEffect(() => {
    const handleFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      setIsFullscreen(Boolean(fsEl && shellRef.current && fsEl === shellRef.current));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
    };
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el || hasError) return;
    if (el.paused) {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          setIsPlaying(false);
        });
      }
    } else {
      el.pause();
    }
    revealControls();
  }, [hasError, revealControls]);

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
    revealControls();
  }, [revealControls]);

  const cycleSpeed = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    const nextIdx = (speedIndex + 1) % SPEED_STEPS.length;
    el.playbackRate = SPEED_STEPS[nextIdx];
    setSpeedIndex(nextIdx);
    revealControls();
  }, [speedIndex, revealControls]);

  const toggleFullscreen = useCallback(() => {
    const shell = shellRef.current;
    const vid = videoRef.current;
    if (!shell) return;
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      return;
    }
    if (shell.requestFullscreen) {
      void shell.requestFullscreen().catch(() => {
        if (vid && typeof vid.webkitEnterFullscreen === 'function') vid.webkitEnterFullscreen();
      });
    } else if (shell.webkitRequestFullscreen) {
      shell.webkitRequestFullscreen();
    } else if (vid && typeof vid.webkitEnterFullscreen === 'function') {
      vid.webkitEnterFullscreen();
    }
    revealControls();
  }, [revealControls]);

  const handleSeek = (event) => {
    const el = videoRef.current;
    const nextTime = Number(event.target.value);
    if (!el || !Number.isFinite(nextTime)) return;
    el.currentTime = nextTime;
    setCurrentTime(nextTime);
    revealControls();
  };

  const handleKeyDown = (event) => {
    const el = videoRef.current;
    if (!el) return;
    if (event.key === ' ' || event.key.toLowerCase() === 'k') {
      event.preventDefault();
      togglePlay();
    } else if (event.key.toLowerCase() === 'm') {
      event.preventDefault();
      toggleMute();
    } else if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      toggleFullscreen();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      el.currentTime = Math.min(duration || 0, el.currentTime + 5);
      revealControls();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      el.currentTime = Math.max(0, el.currentTime - 5);
      revealControls();
    } else if (event.key === 'Escape' && !isFullscreen && typeof onClose === 'function') {
      event.preventDefault();
      onClose();
    }
  };

  const handleProgress = () => {
    const el = videoRef.current;
    if (!el || !el.duration || !el.buffered?.length) return;
    try {
      const end = el.buffered.end(el.buffered.length - 1);
      setBufferedPct(Math.min(100, Math.max(0, (end / el.duration) * 100)));
    } catch {
      // ignore empty buffer range
    }
  };

  const { width: nw, height: nh } = naturalSize;
  const orientation = nw > 0 && nh > 0
    ? (nh > nw * 1.08 ? 'portrait' : nw > nh * 1.08 ? 'landscape' : 'square')
    : 'landscape';
  const clampedRatio = nw > 0 && nh > 0
    ? Math.max(0.52, Math.min(2.1, nw / nh))
    : 16 / 9;

  const playedPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const showUi = controlsVisible || !isPlaying || hasError;

  return (
    <div
      ref={shellRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={() => revealControls(false)}
      onMouseLeave={() => {
        if (isPlaying && !hasError) setControlsVisible(false);
      }}
      className={`wn-vp-shell wn-vp-shell--${orientation} ${compact ? 'wn-vp-shell--compact' : ''} ${isFullscreen ? 'wn-vp-shell--fullscreen' : ''} ${className}`.trim()}
    >
      <div
        className={`wn-vp-stage wn-vp-stage--${orientation}`}
        style={{ '--wn-vp-ratio': String(clampedRatio) }}
      >
        {/* Top Floating Glass Bar */}
        <div className={`wn-vp-top ${showUi ? '' : 'is-hidden'}`}>
          {title ? (
            <span className="wn-vp-title-pill" title={title}>{title}</span>
          ) : (
            <span />
          )}
          {typeof onClose === 'function' ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label={isAr ? 'إغلاق المشغّل' : 'Close player'}
              className="wn-vp-icon-btn"
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {/* Native Video Element (clean, zero browser-chrome glitches!) */}
        <video
          key={`${src}-${retryNonce}`}
          ref={videoRef}
          src={src}
          autoPlay={autoPlay}
          playsInline
          preload="metadata"
          controlsList="nodownload"
          onClick={togglePlay}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (el.videoWidth > 0 && el.videoHeight > 0) {
              setNaturalSize({ width: el.videoWidth, height: el.videoHeight });
            }
            if (Number.isFinite(el.duration)) setDuration(el.duration);
          }}
          onLoadedData={() => {
            setIsBuffering(false);
            setHasError(false);
          }}
          onCanPlay={() => setIsBuffering(false)}
          onWaiting={() => setIsBuffering(true)}
          onPlaying={() => {
            setIsBuffering(false);
            setIsPlaying(true);
            if (!firedPlayRef.current) {
              firedPlayRef.current = true;
              onPlay?.();
            }
          }}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            setControlsVisible(true);
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
            handleProgress();
          }}
          onProgress={handleProgress}
          onError={() => {
            setIsBuffering(false);
            setIsPlaying(false);
            setHasError(true);
          }}
          className="wn-vp-video"
        />

        {/* Center Buffering Spinner or Paused Play Medallion */}
        {!hasError ? (
          <div className="wn-vp-center-overlay">
            {isBuffering ? (
              <span className="wn-vp-spinner-wrap" role="status" aria-label={isAr ? 'جاري التحميل' : 'Loading'}>
                <Loader2 size={22} className="animate-spin" aria-hidden="true" />
              </span>
            ) : !isPlaying ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                aria-label={isAr ? 'تشغيل الفيديو' : 'Play video'}
                className="wn-vp-center-play"
              >
                <Play size={24} fill="currentColor" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Bottom Controls Dock (Explicit LTR for clean scrub & time readout!) */}
        {!hasError ? (
          <div
            dir="ltr"
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => revealControls(true)}
            className={`wn-vp-dock ${showUi ? '' : 'is-hidden'}`}
          >
            <div className="wn-vp-scrub-wrap">
              <div className="wn-vp-scrub-track">
                <span className="wn-vp-scrub-buffered" style={{ width: `${bufferedPct}%` }} />
                <span className="wn-vp-scrub-fill" style={{ width: `${playedPct}%` }} />
              </div>
              <span className="wn-vp-scrub-thumb" style={{ left: `${playedPct}%` }} />
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={Math.min(currentTime, duration || 0)}
                onChange={handleSeek}
                aria-label={isAr ? 'تقديم أو ترجيع الفيديو' : 'Seek video'}
                className="wn-vp-scrub-range"
              />
            </div>

            <div className="wn-vp-controls-row">
              <div className="wn-vp-controls-group">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? (isAr ? 'إيقاف مؤقت' : 'Pause') : (isAr ? 'تشغيل' : 'Play')}
                  className="wn-vp-ctrl-btn"
                >
                  {isPlaying ? <Pause size={16} fill="currentColor" aria-hidden="true" /> : <Play size={16} fill="currentColor" aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? (isAr ? 'إلغاء كتم الصوت' : 'Unmute') : (isAr ? 'كتم الصوت' : 'Mute')}
                  className="wn-vp-ctrl-btn"
                >
                  {isMuted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
                </button>
                <span className="wn-vp-time">
                  {formatClock(currentTime)}
                  <span className="wn-vp-time-sep">/</span>
                  {formatClock(duration)}
                </span>
              </div>

              <div className="wn-vp-controls-group">
                <button
                  type="button"
                  onClick={cycleSpeed}
                  aria-label={isAr ? 'سرعة التشغيل' : 'Playback speed'}
                  className="wn-vp-speed-btn"
                >
                  {SPEED_STEPS[speedIndex]}×
                </button>
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={isFullscreen ? (isAr ? 'خروج من ملء الشاشة' : 'Exit fullscreen') : (isAr ? 'ملء الشاشة' : 'Fullscreen')}
                  className="wn-vp-ctrl-btn"
                >
                  {isFullscreen ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Playback Error Overlay */}
        {hasError ? (
          <div role="alert" className="wn-vp-error">
            <AlertCircle size={26} aria-hidden="true" />
            <p className="wn-vp-error__text">
              {errorLabel || (isAr ? 'تعذر تشغيل هذا الفيديو حالياً — تحقق من الاتصال وأعد المحاولة.' : 'Could not play this video right now.')}
            </p>
            <button
              type="button"
              onClick={() => {
                setHasError(false);
                setRetryNonce((n) => n + 1);
              }}
              className="wn-vp-error__retry"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>{retryLabel || (isAr ? 'إعادة المحاولة' : 'Retry')}</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
