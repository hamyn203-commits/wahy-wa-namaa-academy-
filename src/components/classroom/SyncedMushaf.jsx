import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { TrackToggle } from '@livekit/components-react';
import {
  ChevronRight,
  ChevronLeft,
  ChevronUp,
  ChevronDown,
  BookOpen,
  Sparkles,
  Volume2,
  VolumeX,
  CheckCircle2,
  Search,
  Mic,
  MicOff,
  Hand,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useI18n } from '../../i18n';
import Modal from '../shared/Modal';
import { SAJDAH_PAGES_MAP } from './classroomGamesData';
import {
  BISMILLAH_UTHMANI,
  QURAN_SURAHS,
  SAMPLE_PAGE_VERSES,
  QURAN_JUZ_INDEX,
  getJuzFromPage,
  getSurahForPage,
  resolveQariTarget,
  extractArabicPersonBadge,
  fmtTpl,
} from './classroomQuranContent';
import { useTurnState } from './useTurnState';
import { deriveTurnState, formatTurnCountdown } from './turnState.js';
import useModalFocusTrap from './useModalFocusTrap';
import {
  fetchMushafPageWithCache,
  getCachedMushafPage,
  prefetchAdjacentMushafPages,
} from './mushafCache';
import {
  classroomActionErrorMessage,
  normalizeClassroomActionError,
} from './classroomActionError';
import './classroom.css';

export {
  QURAN_SURAHS,
  QURAN_JUZ_INDEX,
  getJuzFromPage,
  getSurahForPage,
  extractArabicPersonBadge,
};

const STREAM_MISTAKE_CLASSES = {
  memorization: 'has-mistake-memorization',
  tajweed: 'has-mistake-tajweed',
  tashkeel: 'has-mistake-tashkeel',
};

const VEIL_FALLBACK_EN = {
  none: 'Full view',
  heads: 'Verse openings',
  alternating: 'Alternating 50%',
  full: 'Memory test',
};

const MISTAKE_DESC_FALLBACK_EN = {
  memorization: 'Review memorization continuity and smooth transitions between verses.',
  tajweed: 'Realize exact articulation and Tajweed characteristics with accurate Madd and Ghunnah counts.',
  tashkeel: 'Complete each vowel cleanly and watch word-ending case marks.',
};

const MISTAKE_TYPE_FALLBACK_EN = {
  memorization: 'Hifz',
  tajweed: 'Tajweed',
  tashkeel: 'Tashkeel',
};

const TAJWEED_SUBTAG_KEYS = [
  { key: 'qalqalah', fallbackLabel: 'Qalqalah', fallbackNote: 'Realize Qalqalah clearly' },
  { key: 'madd', fallbackLabel: 'Madd', fallbackNote: 'Observe exact Madd count' },
  { key: 'ghunnah', fallbackLabel: 'Ghunnah/Idgham', fallbackNote: 'Complete Ghunnah & Idgham timing' },
  { key: 'tafkheem', fallbackLabel: 'Tafkheem/Tarqeeq', fallbackNote: 'Distinguish heavy and light letters' },
];

function TurnCountdownInline({ circleQueue, m }) {
  const { activeReciterId, timerPaused, secondsLeft } = useTurnState(circleQueue);
  if (!activeReciterId) return null;
  const statusWord = timerPaused
    ? (m?.timerPausedShort || 'Timer paused')
    : (m?.remainingShort || 'left');
  return <span>{`• ${statusWord} ${formatTurnCountdown(secondsLeft)}`}</span>;
}

function handleRovingWordArrowKey(e, isRtlLayout = true) {
  const isNext = isRtlLayout ? e.key === 'ArrowLeft' : e.key === 'ArrowRight';
  const isPrev = isRtlLayout ? e.key === 'ArrowRight' : e.key === 'ArrowLeft';
  if (!isNext && !isPrev) return false;
  const scope = e.currentTarget.closest('[data-mushaf-word-grid]');
  if (!scope) return false;
  const items = Array.from(scope.querySelectorAll('[data-mushaf-word="true"]'));
  const idx = items.indexOf(e.currentTarget);
  if (idx === -1) return false;
  const targetIdx = isNext ? idx + 1 : idx - 1;
  if (targetIdx >= 0 && targetIdx < items.length) {
    e.preventDefault();
    items[targetIdx].focus();
    return true;
  }
  return false;
}

function isWordHiddenByVeil(veilMode, wordIdx) {
  if (!veilMode || veilMode === 'none') return false;
  if (veilMode === 'heads') return wordIdx >= 2;
  if (veilMode === 'alternating') return wordIdx % 2 === 1;
  if (veilMode === 'full') return true;
  return false;
}

/**
 * Synced Live Mushaf (V4 Beyond-the-Box) — Stream & Samarkand Manuscript modes.
 * Sacred Quranic text & Surah Arabic names stay in Uthmani/Arabic script while
 * all surrounding UI chrome is localized across all 9 supported academy locales.
 */
export default function SyncedMushaf({
  room,
  localParticipant,
  isTeacher = false,
  isObserver = false,
  onAyahClick = null,
  mushafState = null,
  displayMode = 'stream',
  onChangeDisplayMode = null,
  studentOpenMistakes = [],
  onSyncMushaf = null,
  onPinMistake = null,
  onUndoOrResolveMistake = null,
  onRingListenerBell = null,
  onOpenTajweedLab = null,
  onTeleportToWhiteboard = null,
  onStudentPointWord = null,
  allowHandRaise = true,
  studentPointerAllowed = false,
  onPageDataReady = null,
  onVisibleAyahChange = null,
  compactChrome = false,
  currentUserId = '',
  participantName = '',
  teacherName = '',
  rosterStudents = [],
  circleQueue = {},
  totalStars = 0,
  unreadCount = 0,
  hasLiveKitMedia = false,
  canUseMic = true,
  onExplainLockedMic = null,
  onHostQueueAction = null,
  onToggleHandRaise = null,
  onSelectStageTab = null,
  onOpenChat = null,
  onOpenCompass = null,
  onEndOrLeave = null,
  openIndexNonce = 0,
  externalJumpNonce = 0,
  selectedReciter: controlledReciter,
  onAudioStateChange,
  mushafFontScale = 'normal',
  learnerSurfaceTone = 'auto',
  qariVolume = 1,
  pauseForStudentRepeat = false,
}) {
  const { isRTL, dir, t } = useI18n();
  const m = useMemo(() => t?.live?.mushaf || {}, [t]);
  const roomLabels = useMemo(() => t?.live?.room || {}, [t]);
  const resolvedTeacherName = teacherName || t.live?.room?.roleTeacher || 'Tutor';
  const studentFallback = t.live?.circle?.studentFallback || 'Student';

  const [currentPage, setCurrentPage] = useState(() => mushafState?.page || 1);
  const [highlightedAyah, setHighlightedAyah] = useState(() => mushafState?.ayahKey || null);
  const [highlightedWordIdx, setHighlightedWordIdx] = useState(() => mushafState?.wordIndex ?? -1);
  const [selectedWordInfo, setSelectedWordInfo] = useState(null);

  const [allowIndependentReading, setAllowIndependentReading] = useState(() =>
    Boolean(mushafState?.allowIndependent)
  );
  const [isIndependentMode, setIsIndependentMode] = useState(false);
  const [showMobileHashiyah, setShowMobileHashiyah] = useState(false);
  const closeMobileHashiyah = useCallback(() => setShowMobileHashiyah(false), []);
  const mobileHashiyahRef = useModalFocusTrap(showMobileHashiyah, closeMobileHashiyah);
  const [syncToast, setSyncToast] = useState(null);
  const [bellSentNotice, setBellSentNotice] = useState(false);

  const [showSurahModal, setShowSurahModal] = useState(false);
  const [indexModalTab, setIndexModalTab] = useState('surahs');
  const [searchQuery, setSearchQuery] = useState('');
  const [jumpPageInput, setJumpPageInput] = useState('');
  const [ayahFetchError, setAyahFetchError] = useState(false);
  const [ayahRetryNonce, setAyahRetryNonce] = useState(0);
  const [dynamicPageVerses, setDynamicPageVerses] = useState({});

  const selectedReciter = controlledReciter || 'Husary_Muallim_128kbps';

  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const containerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const repeatPauseTimerRef = useRef(null);
  const audioRef = useRef(null);
  const qariVolumeRef = useRef(qariVolume);
  const lastAudioNonceRef = useRef(mushafState?.qariAudio?.nonce || 0);
  const lastIndexNonceRef = useRef(openIndexNonce);
  const lastLocalTurnTsRef = useRef(0);
  const lastSeenPropPageRef = useRef(mushafState?.page || 1);
  const lastExternalJumpNonceRef = useRef(externalJumpNonce);
  const commitMushafPatchRef = useRef(null);
  const sendStudentPointerRef = useRef(null);
  const handlePinWordMistakeRef = useRef(null);
  const handleResolveMistakeRef = useRef(null);

  useEffect(() => {
    qariVolumeRef.current = qariVolume;
    if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, Number(qariVolume ?? 1)));
    }
  }, [qariVolume]);

  useEffect(() => {
    onAudioStateChange?.(isAudioPlaying);
  }, [isAudioPlaying, onAudioStateChange]);

  useEffect(() => {
    if (openIndexNonce > lastIndexNonceRef.current) {
      lastIndexNonceRef.current = openIndexNonce;
      setShowSurahModal(true);
    }
  }, [openIndexNonce]);

  const dismissSyncToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setSyncToast(null);
  }, []);

  const showSyncToast = useCallback((message, options = {}) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    const retry = typeof options.retry === 'function' ? options.retry : null;
    const persistent = options.persistent === true || Boolean(retry);
    setSyncToast({
      id: `${Date.now()}_${Math.random()}`,
      message,
      tone: options.tone || 'success',
      retry,
      persistent,
    });
    if (!persistent) {
      toastTimerRef.current = setTimeout(() => {
        setSyncToast(null);
        toastTimerRef.current = null;
      }, options.durationMs || 2800);
    }
  }, []);

  const reportMushafFailure = useCallback(
    (error, retry, fallbackMessage, options = {}) => {
      const info = normalizeClassroomActionError(error, fallbackMessage || 'Could not save the change.');
      const canRetry =
        info.autoRetryable !== false &&
        (info.status !== 0 || options.allowNetworkRetry === true) &&
        typeof retry === 'function';
      showSyncToast(
        classroomActionErrorMessage(info, roomLabels, fallbackMessage || roomLabels.actionFailed),
        {
          tone: 'error',
          persistent: true,
          retry: canRetry ? retry : null,
        }
      );
      return info;
    },
    [roomLabels, showSyncToast]
  );

  const commitMushafPatch = useCallback(
    async (patch, options = {}) => {
      if (typeof onSyncMushaf !== 'function') return { ok: false, error: null };
      const retry = options.retry || (() => commitMushafPatchRef.current?.(patch, options));
      try {
        const result = await onSyncMushaf(patch);
        if (result && result.ok === false) {
          reportMushafFailure(result.error, retry, options.failureMessage, { allowNetworkRetry: true });
          return result;
        }
        if (options.successMessage) showSyncToast(options.successMessage);
        return result || { ok: true };
      } catch (error) {
        reportMushafFailure(error, retry, options.failureMessage, { allowNetworkRetry: true });
        return { ok: false, error: normalizeClassroomActionError(error) };
      }
    },
    [onSyncMushaf, reportMushafFailure, showSyncToast]
  );

  useEffect(() => {
    commitMushafPatchRef.current = commitMushafPatch;
  }, [commitMushafPatch]);

  const restoreConfirmedMushafView = useCallback(() => {
    const confirmedPage = Number(mushafState?.page) || 1;
    lastSeenPropPageRef.current = confirmedPage;
    lastLocalTurnTsRef.current = 0;
    setCurrentPage(confirmedPage);
    setHighlightedAyah(mushafState?.ayahKey || null);
    setHighlightedWordIdx(mushafState?.wordIndex ?? -1);
    setSelectedWordInfo(null);
  }, [mushafState?.page, mushafState?.ayahKey, mushafState?.wordIndex]);

  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (repeatPauseTimerRef.current) clearTimeout(repeatPauseTimerRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
      }
    },
    []
  );

  const {
    activeReciterId,
    activeReciterName,
    timerPaused,
    waitingQueue,
    completedSet,
  } = useMemo(() => {
    const d = deriveTurnState(circleQueue);
    return { ...d, completedSet: new Set(d.completedIds) };
  }, [circleQueue]);

  useEffect(() => {
    if (!mushafState) return;
    const incomingPage = Number(mushafState.page) || 0;
    const jumpForced = externalJumpNonce > lastExternalJumpNonceRef.current;
    if (jumpForced) {
      lastExternalJumpNonceRef.current = externalJumpNonce;
    }
    if (incomingPage) {
      const propPageChanged = incomingPage !== lastSeenPropPageRef.current;
      lastSeenPropPageRef.current = incomingPage;
      if (!isTeacher && !isIndependentMode && incomingPage !== currentPage) {
        setCurrentPage(incomingPage);
      } else if (
        isTeacher &&
        incomingPage !== currentPage &&
        (jumpForced || (propPageChanged && Date.now() - lastLocalTurnTsRef.current > 1100))
      ) {
        setCurrentPage(incomingPage);
      }
    }
    if (!isTeacher && !isIndependentMode) {
      setHighlightedAyah(mushafState.ayahKey || null);
      setHighlightedWordIdx(mushafState.wordIndex ?? -1);
    } else if (isTeacher && mushafState.ayahKey && !highlightedAyah) {
      setHighlightedAyah(mushafState.ayahKey);
      setHighlightedWordIdx(mushafState.wordIndex ?? -1);
    }
    setAllowIndependentReading(Boolean(mushafState.allowIndependent));
    if (!mushafState.allowIndependent) {
      setIsIndependentMode(false);
    }
  }, [
    mushafState?.page,
    mushafState?.ayahKey,
    mushafState?.wordIndex,
    mushafState?.allowIndependent,
    externalJumpNonce,
    isTeacher,
    isIndependentMode,
    currentPage,
    highlightedAyah,
    mushafState,
  ]);

  useEffect(() => {
    const exp = Number(mushafState?.peekExpiresAt) || 0;
    if (!exp || exp <= Date.now()) return undefined;
    setNowMs(Date.now());
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, Math.max(100, exp - Date.now() + 80));
    return () => clearTimeout(timer);
  }, [mushafState?.peekWordKey, mushafState?.peekExpiresAt]);

  const repeatPromptToast =
    m.repeatAfterQariToast || '🎙️ Your turn to repeat the verse calmly after Sheikh Al-Husary…';

  useEffect(() => {
    const qAudio = mushafState?.qariAudio;
    if (!qAudio || qAudio.nonce === lastAudioNonceRef.current) return undefined;
    lastAudioNonceRef.current = qAudio.nonce;

    if (repeatPauseTimerRef.current) {
      clearTimeout(repeatPauseTimerRef.current);
      repeatPauseTimerRef.current = null;
    }

    if (!qAudio.playing) {
      if (audioRef.current) audioRef.current.pause();
      setIsAudioPlaying(false);
      return undefined;
    }

    const sPad = String(qAudio.surah || 1).padStart(3, '0');
    const aPad = String(qAudio.ayah || 1).padStart(3, '0');
    const url = `https://everyayah.com/data/${qAudio.reciter || 'Husary_Muallim_128kbps'}/${sPad}${aPad}.mp3`;
    let remainingPlays = Math.max(1, Math.min(5, Number(qAudio.repeat) || 1));
    const shouldPauseBetweenRepeats = Boolean(qAudio.pauseAfterEach);

    if (!audioRef.current) audioRef.current = new Audio();
    const player = audioRef.current;
    player.pause();
    player.volume = Math.max(0, Math.min(1, Number(qariVolumeRef.current ?? 1)));
    player.src = url;
    setIsAudioPlaying(true);

    const onEnded = () => {
      remainingPlays -= 1;
      if (remainingPlays > 0) {
        if (shouldPauseBetweenRepeats) {
          const waitMs = Math.min(8500, Math.max(3000, Math.round((player.duration || 3.5) * 1000)));
          showSyncToast(repeatPromptToast);
          repeatPauseTimerRef.current = setTimeout(() => {
            repeatPauseTimerRef.current = null;
            player.currentTime = 0;
            player.play().catch(() => setIsAudioPlaying(false));
          }, waitMs);
        } else {
          player.currentTime = 0;
          player.play().catch(() => setIsAudioPlaying(false));
        }
      } else {
        setIsAudioPlaying(false);
      }
    };
    const onError = () => setIsAudioPlaying(false);

    player.onended = onEnded;
    player.onerror = onError;
    player.play().catch(() => setIsAudioPlaying(false));

    return () => {
      player.onended = null;
      player.onerror = null;
    };
  }, [mushafState?.qariAudio, showSyncToast, repeatPromptToast]);

  useEffect(() => {
    if (!showMobileHashiyah) return undefined;
    const onEsc = (e) => {
      if (e.key === 'Escape') setShowMobileHashiyah(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [showMobileHashiyah]);

  const currentSurah = useMemo(() => getSurahForPage(currentPage), [currentPage]);
  const currentJuz = useMemo(() => getJuzFromPage(currentPage), [currentPage]);
  const surahTypeLabel = (surahObj) =>
    surahObj?.place === 'madani' ? t.live.mushaf.medina : t.live.mushaf.mecca;

  const getMistakeLabel = useCallback(
    (type) => m.mistakeTypes?.[type] || MISTAKE_TYPE_FALLBACK_EN[type] || MISTAKE_TYPE_FALLBACK_EN.tajweed,
    [m.mistakeTypes]
  );

  const getMistakeDesc = useCallback(
    (type) => m.mistakeDescs?.[type] || MISTAKE_DESC_FALLBACK_EN[type] || MISTAKE_DESC_FALLBACK_EN.tajweed,
    [m.mistakeDescs]
  );

  const getVeilLabel = useCallback(
    (modeKey) => m.veilLabels?.[modeKey] || VEIL_FALLBACK_EN[modeKey] || VEIL_FALLBACK_EN.none,
    [m.veilLabels]
  );

  const subtagsList = useMemo(
    () =>
      TAJWEED_SUBTAG_KEYS.map((sub) => ({
        key: sub.key,
        label: m.subtags?.[sub.key]?.label || sub.fallbackLabel,
        note: m.subtags?.[sub.key]?.note || sub.fallbackNote,
      })),
    [m.subtags]
  );

  const broadcastMushafAction = useCallback(
    (action, payload = {}) => {
      if (room && localParticipant?.localParticipant) {
        const messageData = {
          type: 'MUSHAF_ACTION',
          action,
          page: payload.page !== undefined ? payload.page : currentPage,
          ayahId: payload.ayahId !== undefined ? payload.ayahId : highlightedAyah,
          wordIndex: payload.wordIndex !== undefined ? payload.wordIndex : highlightedWordIdx,
          allowIndependent:
            payload.allowIndependent !== undefined ? payload.allowIndependent : allowIndependentReading,
          senderRole: isTeacher ? 'teacher' : 'student',
          timestamp: Date.now(),
        };
        try {
          localParticipant.localParticipant.publishData(
            new TextEncoder().encode(JSON.stringify(messageData)),
            { reliable: true }
          );
        } catch {
          // fallback handled by onSyncMushaf
        }
      }
    },
    [room, localParticipant, currentPage, highlightedAyah, highlightedWordIdx, allowIndependentReading, isTeacher]
  );

  useEffect(() => {
    if (!room) return undefined;
    const handleDataReceived = (payload, participant) => {
      try {
        const senderIdentity = String(participant?.identity || '');
        if (!senderIdentity.startsWith('teacher:') && !senderIdentity.startsWith('admin:')) return;
        const data = JSON.parse(new TextDecoder().decode(payload));
        if (data.type !== 'MUSHAF_ACTION') return;

        const clampMushafPage = (val) => {
          const parsed = Number.parseInt(val, 10);
          if (!Number.isFinite(parsed)) return null;
          return Math.max(1, Math.min(604, parsed));
        };
        const safeAyahId = data.ayahId ? String(data.ayahId).slice(0, 24) : null;

        if (data.action === 'PAGE_CHANGE') {
          const safePage = clampMushafPage(data.page);
          if (!safePage) return;
          if (!isTeacher && !isIndependentMode) {
            setCurrentPage(safePage);
            setHighlightedAyah(safeAyahId);
            setHighlightedWordIdx(-1);
          }
        } else if (data.action === 'AYAH_HIGHLIGHT') {
          if (!isTeacher && !isIndependentMode) {
            setHighlightedAyah(safeAyahId);
            setHighlightedWordIdx(Number.isInteger(data.wordIndex) ? data.wordIndex : -1);
          }
        } else if (data.action === 'MODE_TOGGLE') {
          setAllowIndependentReading(Boolean(data.allowIndependent));
          if (!data.allowIndependent) {
            setIsIndependentMode(false);
            const safePage = clampMushafPage(data.page);
            if (safePage) setCurrentPage(safePage);
          }
        }
      } catch {
        // ignore non-matching packets
      }
    };
    room.on('dataReceived', handleDataReceived);
    return () => room.off('dataReceived', handleDataReceived);
  }, [room, isTeacher, isIndependentMode]);

  const syncTeacherPageChange = useCallback(
    async (nextPage) => {
      const surahObj = getSurahForPage(nextPage);
      if (!isTeacher && allowIndependentReading) {
        setIsIndependentMode(true);
      }
      if (isTeacher) {
        lastLocalTurnTsRef.current = Date.now();
        lastSeenPropPageRef.current = nextPage;
      }
      setCurrentPage(nextPage);
      setHighlightedAyah(null);
      setHighlightedWordIdx(-1);
      setSelectedWordInfo(null);

      if (isTeacher) {
        broadcastMushafAction('PAGE_CHANGE', { page: nextPage, ayahId: null, wordIndex: -1 });
        const result = await commitMushafPatch({
          page: nextPage,
          surahNumber: surahObj.id,
          ayahKey: '',
          wordIndex: -1,
          wordText: '',
          spotlightWord: '',
        });
        if (!result?.ok) {
          restoreConfirmedMushafView();
        }
        return result;
      }
      return { ok: true };
    },
    [isTeacher, allowIndependentReading, broadcastMushafAction, commitMushafPatch, restoreConfirmedMushafView]
  );

  const teacherSyncedPage = mushafState?.page;
  const teacherSyncedAyahKey = mushafState?.ayahKey;
  const teacherSyncedWordIdx = mushafState?.wordIndex;

  const returnToTeacherMushaf = useCallback(() => {
    setIsIndependentMode(false);
    if (teacherSyncedPage) {
      setCurrentPage(teacherSyncedPage);
    }
    setHighlightedAyah(teacherSyncedAyahKey || null);
    setHighlightedWordIdx(teacherSyncedWordIdx ?? -1);
    setSelectedWordInfo(null);
  }, [teacherSyncedPage, teacherSyncedAyahKey, teacherSyncedWordIdx]);

  const goToNextPage = useCallback(() => {
    if (currentPage >= 604) return;
    syncTeacherPageChange(currentPage + 1);
  }, [currentPage, syncTeacherPageChange]);

  const goToPrevPage = useCallback(() => {
    if (currentPage <= 1) return;
    syncTeacherPageChange(currentPage - 1);
  }, [currentPage, syncTeacherPageChange]);

  const jumpToPage = useCallback(
    (pageNum) => {
      const activeVeil = mushafState?.hifzVeilMode || 'none';
      if (!isTeacher && (!allowIndependentReading || activeVeil !== 'none')) return;
      const validPage = Math.max(1, Math.min(604, parseInt(pageNum, 10) || 1));
      setShowSurahModal(false);
      syncTeacherPageChange(validPage);
    },
    [isTeacher, allowIndependentReading, mushafState?.hifzVeilMode, syncTeacherPageChange]
  );

  const jumpToSurahNumber = useCallback(
    (surahNumber) => {
      const found = QURAN_SURAHS.find((s) => s.id === Number(surahNumber));
      if (found) jumpToPage(found.startPage);
    },
    [jumpToPage]
  );

  const cachedVerseData = useMemo(() => getCachedMushafPage(currentPage), [currentPage]);
  const pageVerseData =
    SAMPLE_PAGE_VERSES[currentPage] || dynamicPageVerses[currentPage] || cachedVerseData;

  useEffect(() => {
    if (pageVerseData && onPageDataReady) {
      // Stamp the page so the parent never resolves a Qari target from the
      // previous page while a newly selected page is still loading.
      onPageDataReady({ ...pageVerseData, page: currentPage });
    }
  }, [pageVerseData, currentPage, onPageDataReady]);

  useEffect(() => {
    const cancelPrefetch = prefetchAdjacentMushafPages(currentPage, currentSurah.id);
    if (
      SAMPLE_PAGE_VERSES[currentPage] ||
      dynamicPageVerses[currentPage] ||
      getCachedMushafPage(currentPage)
    ) {
      setAyahFetchError(false);
      return cancelPrefetch;
    }
    let cancelled = false;
    setAyahFetchError(false);
    fetchMushafPageWithCache(currentPage, currentSurah.id)
      .then((normalized) => {
        if (cancelled) return;
        setDynamicPageVerses((prev) => ({
          ...prev,
          [currentPage]: normalized,
        }));
      })
      .catch(() => {
        if (!cancelled) setAyahFetchError(true);
      });
    return () => {
      cancelled = true;
      cancelPrefetch();
    };
  }, [currentPage, dynamicPageVerses, ayahRetryNonce, currentSurah.id]);

  const derivedSelectedWordInfo = useMemo(() => {
    if (selectedWordInfo?.wordText) return selectedWordInfo;
    if (!pageVerseData?.verses?.length || !highlightedAyah) return null;
    const foundAyah = pageVerseData.verses.find(
      (v) => String(v.key || `${v.surahNum || currentSurah.id}:${v.num}`) === String(highlightedAyah)
    );
    if (!foundAyah) return null;
    const words = String(foundAyah.text || '').split(/\s+/).filter(Boolean);
    const chosenWord = highlightedWordIdx >= 0 ? words[highlightedWordIdx] || '' : '';
    if (!chosenWord && !mushafState?.wordText) return null;
    return {
      ayahNum: foundAyah.num,
      surahNumber: foundAyah.surahNum || currentSurah.id,
      ayahKey: String(foundAyah.key || `${foundAyah.surahNum || currentSurah.id}:${foundAyah.num}`),
      wordIndex: highlightedWordIdx,
      wordText: chosenWord || mushafState?.wordText || '',
      ayahFullText: foundAyah.text,
    };
  }, [selectedWordInfo, pageVerseData, highlightedAyah, highlightedWordIdx, currentSurah.id, mushafState?.wordText]);

  const hifzVeilMode = mushafState?.hifzVeilMode || 'none';
  const spotlightWord = mushafState?.spotlightWord || '';
  const studentPointer = mushafState?.studentPointer || null;
  const rawPinnedMistakes = mushafState?.pinnedMistakes;
  const pinnedMistakes = useMemo(
    () => (Array.isArray(rawPinnedMistakes) ? rawPinnedMistakes : []),
    [rawPinnedMistakes]
  );
  const dedupedPastMistakes = useMemo(() => {
    const pinnedAnnotationIds = new Set(
      pinnedMistakes.map((item) => String(item.annotationId || '')).filter(Boolean)
    );
    return (Array.isArray(studentOpenMistakes) ? studentOpenMistakes : []).filter((oldM) => {
      const oldId = String(oldM?._id || '');
      if (oldId && pinnedAnnotationIds.has(oldId)) return false;
      const duplicateInCurrent = pinnedMistakes.some(
        (item) =>
          item.surahNumber === oldM.surahNumber &&
          item.ayahNumber === oldM.ayahNumber &&
          Boolean(oldM.wordText) &&
          item.wordText === oldM.wordText
      );
      return !duplicateInCurrent;
    });
  }, [studentOpenMistakes, pinnedMistakes]);

  const activePeekKey = (mushafState?.peekExpiresAt || 0) > nowMs ? mushafState?.peekWordKey : '';
  const canLearnerNavigate = isTeacher || (!isObserver && allowIndependentReading && hifzVeilMode === 'none');
  const effectiveViewMode = 'interactive';

  const sendStudentPointer = useCallback(
    async (pointerPayload, { matchedMistake = null } = {}) => {
      if (typeof onStudentPointWord !== 'function') return { ok: true };
      showSyncToast(roomLabels.actionSending || 'Sending…', { tone: 'info', persistent: true });
      try {
        await onStudentPointWord(pointerPayload);
        if (matchedMistake) {
          dismissSyncToast();
        } else {
          showSyncToast(
            fmtTpl(m.pointerSentToast || 'Sent your pointer on «{word}» to your tutor ✅', {
              word: pointerPayload.wordText || '',
            })
          );
        }
        return { ok: true };
      } catch (error) {
        reportMushafFailure(
          error,
          () => sendStudentPointerRef.current?.(pointerPayload, { matchedMistake }),
          roomLabels.actionFailed,
          { allowNetworkRetry: true }
        );
        return { ok: false, error: normalizeClassroomActionError(error) };
      }
    },
    [
      onStudentPointWord,
      showSyncToast,
      dismissSyncToast,
      reportMushafFailure,
      m.pointerSentToast,
      roomLabels.actionSending,
      roomLabels.actionFailed,
    ]
  );

  useEffect(() => {
    sendStudentPointerRef.current = sendStudentPointer;
  }, [sendStudentPointer]);

  const handleWordOrAyahSelect = useCallback(
    async (ayah, wordIdx, wordStr) => {
      if (isObserver) return;
      const ayahIdentifier = String(ayah.key || `${currentSurah.id}:${ayah.num}`);
      const surahNumForAyah = ayah.surahNum || currentSurah.id;

      if (!isTeacher) {
        const matchedMistake = wordStr
          ? pinnedMistakes.find(
              (item) =>
                item.surahNumber === surahNumForAyah &&
                item.ayahNumber === ayah.num &&
                item.wordText === wordStr
            )
          : null;

        if (matchedMistake) {
          setSelectedWordInfo({
            ayahNum: ayah.num,
            surahNumber: surahNumForAyah,
            ayahKey: ayahIdentifier,
            wordIndex: wordIdx,
            wordText: wordStr,
            ayahFullText: ayah.text,
          });
          const typeTag = getMistakeLabel(matchedMistake.type);
          const noteSuffix = matchedMistake.note ? ` (${matchedMistake.note})` : '';
          showSyncToast(
            fmtTpl(m.mistakeAlertToast || '📌 {type}{note}: {desc}', {
              type: typeTag,
              note: noteSuffix,
              desc: getMistakeDesc(matchedMistake.type),
            })
          );
        }

        if (!studentPointerAllowed || wordIdx < 0 || !wordStr) return;
        const wordCompositeKey = `${ayahIdentifier}:${wordIdx}`;
        const isVeiledForLearner =
          !isTeacher &&
          !isIndependentMode &&
          isWordHiddenByVeil(hifzVeilMode, wordIdx) &&
          activePeekKey !== wordCompositeKey;
        if (isVeiledForLearner) {
          // Never reveal blurred Hifz Veil words via student pointer toast or pill
          return;
        }
        sendStudentPointer(
          {
            page: currentPage,
            ayahKey: ayahIdentifier,
            wordIndex: wordIdx,
            wordText: wordStr,
          },
          { matchedMistake }
        );
        return;
      }

      const isSameSelection = highlightedAyah === ayahIdentifier && highlightedWordIdx === wordIdx;
      const nextAyah = isSameSelection ? null : ayahIdentifier;
      const nextWordIdx = isSameSelection ? -1 : wordIdx;
      const nextWordText = isSameSelection ? '' : wordStr;

      setHighlightedAyah(nextAyah);
      setHighlightedWordIdx(nextWordIdx);
      setSelectedWordInfo(
        isSameSelection
          ? null
          : {
              ayahNum: ayah.num,
              surahNumber: surahNumForAyah,
              ayahKey: ayahIdentifier,
              wordIndex: wordIdx,
              wordText: wordStr || ayah.text,
              ayahFullText: ayah.text,
            }
      );

      if (onAyahClick) onAyahClick(ayahIdentifier);

      broadcastMushafAction('AYAH_HIGHLIGHT', { ayahId: nextAyah, wordIndex: nextWordIdx, page: currentPage });
      const wordCompositeKey = `${ayahIdentifier}:${wordIdx}`;
      const result = await commitMushafPatch({
        page: currentPage,
        surahNumber: surahNumForAyah,
        ayahKey: nextAyah || '',
        wordIndex: nextWordIdx,
        wordText: nextWordText,
        ...(hifzVeilMode !== 'none' && !isSameSelection
          ? { peekWordKey: wordCompositeKey, peekDurationMs: 4000 }
          : {}),
      });
      if (!result?.ok) {
        restoreConfirmedMushafView();
      }
      return result;
    },
    [
      isObserver,
      currentSurah.id,
      isTeacher,
      pinnedMistakes,
      getMistakeLabel,
      getMistakeDesc,
      m.mistakeAlertToast,
      studentPointerAllowed,
      sendStudentPointer,
      currentPage,
      showSyncToast,
      highlightedAyah,
      highlightedWordIdx,
      onAyahClick,
      broadcastMushafAction,
      hifzVeilMode,
      isIndependentMode,
      activePeekKey,
      commitMushafPatch,
      restoreConfirmedMushafView,
    ]
  );

  const streamVerses = useMemo(() => pageVerseData?.verses || [], [pageVerseData]);
  const activeStreamIndex = useMemo(() => {
    if (!streamVerses.length) return 0;
    if (highlightedAyah) {
      const idx = streamVerses.findIndex(
        (v) => String(v.key || `${v.surahNum || currentSurah.id}:${v.num}`) === String(highlightedAyah)
      );
      if (idx !== -1) return idx;
    }
    return 0;
  }, [streamVerses, highlightedAyah, currentSurah.id]);

  const prevStreamAyah = activeStreamIndex > 0 ? streamVerses[activeStreamIndex - 1] : null;
  const currentStreamAyah = streamVerses[activeStreamIndex] || null;
  const nextStreamAyah =
    activeStreamIndex < streamVerses.length - 1 ? streamVerses[activeStreamIndex + 1] : null;

  useEffect(() => {
    onVisibleAyahChange?.(currentStreamAyah ? { ...currentStreamAyah, page: currentPage } : null);
    return () => onVisibleAyahChange?.(null);
  }, [currentStreamAyah, currentPage, onVisibleAyahChange]);

  const stepStreamVerse = useCallback(
    async (delta) => {
      if (!canLearnerNavigate) return;
      if (!isTeacher && allowIndependentReading) {
        setIsIndependentMode(true);
      }
      if (!streamVerses.length) {
        if (delta > 0) goToNextPage();
        else goToPrevPage();
        return;
      }
      const nextIdx = activeStreamIndex + delta;
      if (nextIdx >= 0 && nextIdx < streamVerses.length) {
        const target = streamVerses[nextIdx];
        const targetKey = String(target.key || `${target.surahNum || currentSurah.id}:${target.num}`);
        setHighlightedAyah(targetKey);
        setHighlightedWordIdx(-1);
        setSelectedWordInfo(null);
        if (isTeacher) {
          broadcastMushafAction('AYAH_HIGHLIGHT', { ayahId: targetKey, wordIndex: -1, page: currentPage });
          const result = await commitMushafPatch({
            page: currentPage,
            surahNumber: target.surahNum || currentSurah.id,
            ayahKey: targetKey,
            wordIndex: -1,
            wordText: '',
            spotlightWord: '',
          });
          if (!result?.ok) {
            restoreConfirmedMushafView();
          }
          return result;
        }
        return { ok: true };
      } else if (delta > 0) {
        return goToNextPage();
      } else if (delta < 0) {
        return goToPrevPage();
      }
      return { ok: true };
    },
    [
      canLearnerNavigate,
      isTeacher,
      allowIndependentReading,
      streamVerses,
      activeStreamIndex,
      currentSurah.id,
      broadcastMushafAction,
      currentPage,
      commitMushafPatch,
      restoreConfirmedMushafView,
      goToNextPage,
      goToPrevPage,
    ]
  );

  useEffect(() => {
    const onKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (!canLearnerNavigate) return;
      if (displayMode === 'stream') {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          stepStreamVerse(1);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          stepStreamVerse(-1);
          return;
        }
      }
      if (e.key === 'ArrowLeft') {
        if (isRTL) goToNextPage();
        else goToPrevPage();
      } else if (e.key === 'ArrowRight') {
        if (isRTL) goToPrevPage();
        else goToNextPage();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRTL, canLearnerNavigate, displayMode, stepStreamVerse, goToNextPage, goToPrevPage]);

  const handlePlayQari = useCallback(
    async (repeatCount = 1) => {
      if (!isTeacher) return { ok: true };
      const target = resolveQariTarget({
        ayahKey: derivedSelectedWordInfo?.ayahKey || '',
        visibleAyah: currentStreamAyah,
        pageData: pageVerseData,
        page: currentPage,
      });
      return commitMushafPatch({
        qariAudio: {
          reciter: selectedReciter,
          surah: target.surah,
          ayah: target.ayah,
          repeat: repeatCount,
          pauseAfterEach: Boolean(pauseForStudentRepeat),
          playing: true,
        },
      });
    },
    [isTeacher, derivedSelectedWordInfo?.ayahKey, currentStreamAyah, pageVerseData, currentPage, commitMushafPatch, selectedReciter, pauseForStudentRepeat]
  );

  const handleStopQari = useCallback(async () => {
    if (repeatPauseTimerRef.current) {
      clearTimeout(repeatPauseTimerRef.current);
      repeatPauseTimerRef.current = null;
    }
    if (audioRef.current) audioRef.current.pause();
    setIsAudioPlaying(false);
    if (isTeacher) {
      return commitMushafPatch({
        qariAudio: {
          reciter: selectedReciter,
          surah: currentSurah.id,
          ayah: 1,
          repeat: 1,
          pauseAfterEach: false,
          playing: false,
        },
      });
    }
    return { ok: true };
  }, [isTeacher, commitMushafPatch, selectedReciter, currentSurah.id]);

  const notePendingRef = useRef(false);
  const resolvingRef = useRef(false);
  const [resolvingKey, setResolvingKey] = useState('');

  const handlePinWordMistake = useCallback(
    async (type, customNote = '', options = {}) => {
      const info = options.info || derivedSelectedWordInfo;
      if (!isTeacher || !info || !onPinMistake) return { ok: false, error: null };
      if (notePendingRef.current) return { ok: false, error: null };
      notePendingRef.current = true;
      showSyncToast(roomLabels.actionSending || 'Saving…', { tone: 'info', persistent: true });
      try {
        const result = await onPinMistake({
          surahNumber: info.surahNumber || currentSurah.id,
          surahName: info.surahName || currentSurah.name,
          ayahNumber: info.ayahNum || 1,
          wordText: info.wordText || '',
          type,
          note: customNote,
          studentId: activeReciterId || '',
          studentName: activeReciterName || '',
          ...(options.annotationId ? { annotationId: options.annotationId } : {}),
        });
        if (result && result.ok === false) {
          const annotationId = result.annotationId || options.annotationId || '';
          reportMushafFailure(
            result.error,
            () => handlePinWordMistakeRef.current?.(type, customNote, { info, annotationId }),
            roomLabels.actionFailed
          );
          return result;
        }
        showSyncToast(
          customNote
            ? fmtTpl(m.stampedCustomNoteToast || 'Stamped «{note}» in student log ✅', { note: customNote })
            : (m.stampedNoteToast || 'Stamped note in student log & Mushaf ✅')
        );
        return result || { ok: true };
      } catch (error) {
        const annotationId = error?.annotationId || options.annotationId || '';
        reportMushafFailure(
          error,
          () => handlePinWordMistakeRef.current?.(type, customNote, { info, annotationId }),
          roomLabels.actionFailed
        );
        return { ok: false, error: normalizeClassroomActionError(error) };
      } finally {
        notePendingRef.current = false;
      }
    },
    [
      derivedSelectedWordInfo,
      isTeacher,
      onPinMistake,
      currentSurah.id,
      currentSurah.name,
      activeReciterId,
      activeReciterName,
      showSyncToast,
      reportMushafFailure,
      roomLabels.actionSending,
      roomLabels.actionFailed,
      m.stampedCustomNoteToast,
      m.stampedNoteToast,
    ]
  );

  useEffect(() => {
    handlePinWordMistakeRef.current = handlePinWordMistake;
  }, [handlePinWordMistake]);

  const handleResolveMistake = useCallback(
    async (payload) => {
      if (!isTeacher || !onUndoOrResolveMistake) return { ok: false, error: null };
      if (resolvingRef.current) return { ok: false, error: null };
      resolvingRef.current = true;
      setResolvingKey(String(payload?.mistakeId || payload?.annotationId || ''));
      showSyncToast(roomLabels.actionSending || 'Saving…', { tone: 'info', persistent: true });
      try {
        const result = await onUndoOrResolveMistake(payload);
        if (result && result.ok === false) {
          reportMushafFailure(result.error, () => handleResolveMistakeRef.current?.(payload), roomLabels.actionFailed);
          return result;
        }
        dismissSyncToast();
        return result || { ok: true };
      } catch (error) {
        reportMushafFailure(error, () => handleResolveMistakeRef.current?.(payload), roomLabels.actionFailed);
        return { ok: false, error: normalizeClassroomActionError(error) };
      } finally {
        resolvingRef.current = false;
        setResolvingKey('');
      }
    },
    [isTeacher, onUndoOrResolveMistake, roomLabels.actionSending, roomLabels.actionFailed, showSyncToast, dismissSyncToast, reportMushafFailure]
  );

  useEffect(() => {
    handleResolveMistakeRef.current = handleResolveMistake;
  }, [handleResolveMistake]);

  const handleStudentBell = async () => {
    if (!onRingListenerBell) return { ok: false, error: null };
    showSyncToast(roomLabels.actionSending || 'Sending…', { tone: 'info', persistent: true });
    try {
      await onRingListenerBell(currentPage, highlightedAyah || '');
      setBellSentNotice(true);
      setTimeout(() => setBellSentNotice(false), 4000);
      dismissSyncToast();
      return { ok: true };
    } catch (error) {
      reportMushafFailure(error, () => handleStudentBell(), roomLabels.actionFailed);
      return { ok: false, error: normalizeClassroomActionError(error) };
    }
  };

  const cycleVeilMode = useCallback(() => {
    if (!isTeacher) return { ok: true };
    const order = ['none', 'heads', 'alternating', 'full'];
    const next = order[(order.indexOf(hifzVeilMode) + 1) % order.length];
    return commitMushafPatch({ hifzVeilMode: next, peekWordKey: '' });
  }, [isTeacher, hifzVeilMode, commitMushafPatch]);

  useEffect(() => {
    if (!isTeacher) return undefined;
    const onTeacherHotkeys = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const activeTag = document.activeElement?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(activeTag)) return;
      if (document.querySelector('[role="dialog"]')) return;

      const key = e.key.toLowerCase();
      if (e.code === 'Space') {
        e.preventDefault();
        if (isAudioPlaying) handleStopQari();
        else handlePlayQari(1);
      } else if (key === '1' && derivedSelectedWordInfo?.wordText) {
        e.preventDefault();
        handlePinWordMistake('memorization');
      } else if (key === '2' && derivedSelectedWordInfo?.wordText) {
        e.preventDefault();
        handlePinWordMistake('tajweed');
      } else if (key === '3' && derivedSelectedWordInfo?.wordText) {
        e.preventDefault();
        handlePinWordMistake('tashkeel');
      } else if (key === 'v') {
        e.preventDefault();
        cycleVeilMode();
      } else if (key === 'n') {
        e.preventDefault();
        onHostQueueAction?.({ nextInQueue: true });
      }
    };
    window.addEventListener('keydown', onTeacherHotkeys);
    return () => window.removeEventListener('keydown', onTeacherHotkeys);
  }, [
    isTeacher,
    isAudioPlaying,
    derivedSelectedWordInfo,
    handlePlayQari,
    handleStopQari,
    handlePinWordMistake,
    cycleVeilMode,
    onHostQueueAction,
  ]);

  const sajdahInfo = SAJDAH_PAGES_MAP[currentPage] || null;
  const filteredSurahs = useMemo(() => {
    if (!searchQuery.trim()) return QURAN_SURAHS;
    return QURAN_SURAHS.filter(
      (s) => s.name.includes(searchQuery.trim()) || String(s.id) === searchQuery.trim()
    );
  }, [searchQuery]);

  const contextualWhisper = useMemo(() => {
    if (studentPointer?.wordText && studentPointer.page === currentPage) {
      return fmtTpl(m.whisperStudentPointed || '👆 {name} pointed to «{word}»', {
        name: studentPointer.studentName || studentFallback,
        word: studentPointer.wordText,
      });
    }
    if (sajdahInfo) {
      return fmtTpl(m.whisperSajdah || 'Prostration of recitation on this page ({surah} • Ayah {ayah})', {
        surah: sajdahInfo.surah,
        ayah: sajdahInfo.ayah,
      });
    }
    if (hifzVeilMode !== 'none' && !isTeacher) {
      const rawVeilText = m.whisperVeilActive || '🔒 Memory veil active — recite from memory, may Allah bless you';
      return rawVeilText.replace(/\u{1FADF}\s*/gu, '🔒 ');
    }
    const targetAyahNum = currentStreamAyah?.num;
    const relevantOld = isTeacher
      ? dedupedPastMistakes.find(
          (item) =>
            item.surahNumber === currentSurah.id &&
            (!targetAyahNum || item.ayahNumber === targetAyahNum)
        ) || dedupedPastMistakes[0]
      : null;
    if (relevantOld) {
      return fmtTpl(m.whisperPastSessionNote || '🟠 Past session reminder: {surah} ({ayah}) {word}{note}', {
        surah: relevantOld.surahName || currentSurah.name,
        ayah: relevantOld.ayahNumber,
        word: relevantOld.wordText ? `«${relevantOld.wordText}»` : '',
        note: relevantOld.note ? ` — ${relevantOld.note}` : '',
      });
    }
    const latestPin = pinnedMistakes[0];
    if (latestPin) {
      const tag = getMistakeLabel(latestPin.type);
      const noteText = latestPin.note ? ` (${latestPin.note})` : '';
      const fallbackAyah = fmtTpl(m.ayahShortLabel || 'Ayah {num}', { num: latestPin.ayahNumber });
      return fmtTpl(m.whisperLatestNote || '📌 {tag}{note}: «{target}»', {
        tag,
        note: noteText,
        target: latestPin.wordText || fallbackAyah,
      });
    }
    return '';
  }, [
    studentPointer,
    currentPage,
    sajdahInfo,
    hifzVeilMode,
    isTeacher,
    currentStreamAyah,
    dedupedPastMistakes,
    currentSurah,
    pinnedMistakes,
    m,
    studentFallback,
    getMistakeLabel,
  ]);

  const cleanMe = String(currentUserId || '').replace(/^student:/, '');
  const isMyHandRaised = Boolean(cleanMe && waitingQueue.some((q) => q.studentId === cleanMe));
  const isMeReciting = Boolean(cleanMe && activeReciterId === cleanMe);

  const surahModalNode = (
    <Modal
      isOpen={showSurahModal}
      onClose={() => setShowSurahModal(false)}
      title={m.indexModalFullTitle || t.live.mushaf.surahModalTitle}
      maxWidth="480px"
    >
      <div className="space-y-3" dir={dir}>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)]">
          <button
            type="button"
            onClick={() => setIndexModalTab('surahs')}
            className={`min-h-[40px] rounded-lg text-xs font-bold cursor-pointer transition ${
              indexModalTab === 'surahs'
                ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                : 'text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface)]'
            }`}
          >
            {m.surahsTabBtn || '📖 Surahs (114)'}
          </button>
          <button
            type="button"
            onClick={() => setIndexModalTab('juz')}
            className={`min-h-[40px] rounded-lg text-xs font-bold cursor-pointer transition ${
              indexModalTab === 'juz'
                ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                : 'text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface)]'
            }`}
          >
            {m.juzTabBtn || '🧭 Juz (30)'}
          </button>
        </div>

        <div className="p-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] space-y-2.5">
          {indexModalTab === 'surahs' && (
            <div className="relative">
              <label htmlFor="mushaf-surah-search" className="sr-only">
                {t.live.mushaf.searchPlaceholder}
              </label>
              <input
                id="mushaf-surah-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.live.mushaf.searchPlaceholder}
                className="w-full min-h-[42px] ps-3 pe-9 py-2 border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]"
              />
              <Search size={16} className="absolute end-3 top-3 text-[var(--wn-text-tertiary)] pointer-events-none" aria-hidden="true" />
            </div>
          )}

          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (jumpPageInput) jumpToPage(jumpPageInput);
            }}
          >
            <label htmlFor="mushaf-jump-page" className="text-xs text-[var(--wn-text-secondary)] font-semibold">
              {t.live.mushaf.jumpToPage}
            </label>
            <input
              id="mushaf-jump-page"
              type="number"
              min="1"
              max="604"
              value={jumpPageInput}
              onChange={(e) => setJumpPageInput(e.target.value)}
              placeholder="1-604"
              className="w-24 min-h-[40px] px-2.5 py-1 text-sm border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]"
            />
            <button type="submit" disabled={!jumpPageInput} className="btn-secondary min-h-[40px] px-3 text-xs">
              {t.common.open}
            </button>
          </form>
        </div>

        {indexModalTab === 'surahs' ? (
          <div className="max-h-[48vh] overflow-y-auto divide-y divide-[var(--wn-border)] rounded-xl border border-[var(--wn-border)]">
            {filteredSurahs.map((surah) => {
              const isCurrent = surah.id === currentSurah.id;
              return (
                <button
                  key={surah.id}
                  type="button"
                  onClick={() => jumpToPage(surah.startPage)}
                  className={`w-full min-h-[44px] text-start p-3 hover:bg-[var(--wn-emerald-soft)] flex items-center justify-between gap-2 transition group cursor-pointer ${
                    isCurrent ? 'bg-[var(--wn-emerald-soft)]' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-full bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold text-xs flex items-center justify-center shrink-0">
                      {surah.id}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-base text-[var(--wn-text-primary)] group-hover:text-[var(--wn-heading)] font-amiri truncate">
                        {surah.name}
                      </div>
                      <div className="text-xs text-[var(--wn-text-secondary)]">
                        {surahTypeLabel(surah)} • {surah.verses} {t.live.mushaf.ayahsLabel}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs text-[var(--wn-badge-emerald-text)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 rounded font-mono shrink-0">
                    {t.live.mushaf.pageAbbr} {surah.startPage}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="max-h-[48vh] overflow-y-auto divide-y divide-[var(--wn-border)] rounded-xl border border-[var(--wn-border)]">
            {QURAN_JUZ_INDEX.map((item) => {
              const active = item.juz === currentJuz;
              return (
                <button
                  key={item.juz}
                  type="button"
                  onClick={() => jumpToPage(item.startPage)}
                  className={`w-full min-h-[44px] text-start p-3 hover:bg-[var(--wn-emerald-soft)] flex items-center justify-between gap-2 transition cursor-pointer ${
                    active ? 'bg-[var(--wn-gold-soft)]' : ''
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-full bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] font-bold text-xs flex items-center justify-center shrink-0">
                      {item.juz}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-sm text-[var(--wn-heading)] truncate">
                        {t.live.mushaf.juzLabel} {item.juz}
                      </div>
                      <div className="text-xs text-[var(--wn-text-secondary)] truncate">
                        {fmtTpl(m.juzStartsAt || 'Starts at Surah {surah} (Ayah {ayah})', {
                          surah: item.surahName,
                          ayah: item.ayahNum,
                        })}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs text-[var(--wn-badge-emerald-text)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 rounded font-mono shrink-0">
                    {t.live.mushaf.pageAbbr} {item.startPage}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );

  const renderSyncToast = (extraClass = '') => {
    if (!syncToast) return null;
    const isError = syncToast.tone === 'error';
    const isInfo = syncToast.tone === 'info';
    return (
      <motion.div
        key={syncToast.id}
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        data-testid={isError ? 'mushaf-action-error' : 'mushaf-action-status'}
        data-tone={syncToast.tone}
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -12 }}
        className={extraClass}
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px',
          padding: '8px 12px',
          borderRadius: '12px',
          pointerEvents: 'auto',
          ...(isError
            ? {
                border: '1px solid var(--wn-status-danger-border)',
                background: 'var(--wn-status-danger-bg)',
                color: 'var(--wn-status-danger-text)',
              }
            : isInfo
              ? {
                  border: '1px solid var(--wn-border)',
                  background: 'var(--wn-surface)',
                  color: 'var(--wn-text-secondary)',
                }
              : {}),
        }}
      >
        <span>{syncToast.message}</span>
        {syncToast.retry && (
          <button
            type="button"
            onClick={() => {
              const retry = syncToast.retry;
              dismissSyncToast();
              retry();
            }}
            className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] text-xs font-bold cursor-pointer"
          >
            {t.common?.retry || 'Retry'}
          </button>
        )}
      </motion.div>
    );
  };

  // ═══════════════════════════════════════════════════════════════════════
  // World 1: Living Ayah Stream
  // ═══════════════════════════════════════════════════════════════════════
  if (displayMode === 'stream') {
    const activeAyahId = currentStreamAyah
      ? String(currentStreamAyah.key || `${currentStreamAyah.surahNum || currentSurah.id}:${currentStreamAyah.num}`)
      : '';
    const activeWords = currentStreamAyah ? String(currentStreamAyah.text || '').split(/\s+/).filter(Boolean) : [];
    const focusedWordIndex =
      String(highlightedAyah) === activeAyahId && highlightedWordIdx >= 0 ? highlightedWordIdx : -1;

    return (
      <div
        className="wn-stream-stage"
        data-font-scale={mushafFontScale}
        data-surface-tone={!isTeacher ? learnerSurfaceTone : 'auto'}
        ref={containerRef}
        dir={dir}
      >
        <AnimatePresence>
          {renderSyncToast('wn-ambient-toast')}
        </AnimatePresence>

        {!isTeacher && isIndependentMode && (
          <div className="mb-2 flex justify-center">
            <button
              type="button"
              onClick={returnToTeacherMushaf}
              className="wn-whisper-pill is-compass min-h-[40px]"
            >
              <span>
                {fmtTpl(m.returnToTutorMushafBtn || '↩ Reading independently — Return to tutor ({abbr} {page})', {
                  abbr: t.live.mushaf.pageAbbr,
                  page: mushafState?.page || 1,
                })}
              </span>
            </button>
          </div>
        )}

        {/* Word spotlight card */}
        {spotlightWord && (
          <div className="wn-stream-spotlight-card">
            <span className="wn-stream-spotlight-label">
              {m.spotlightInstruction || '🔍 Focus on pronouncing and observing this Quranic word'}
            </span>
            <div className="wn-stream-spotlight-word" dir="rtl">{spotlightWord}</div>
            {isTeacher && (
              <button
                type="button"
                onClick={() => commitMushafPatch({ spotlightWord: '' })}
                className="wn-stream-DismissBtn"
              >
                {m.closeSpotlightBtn || 'Close magnifier'}
              </button>
            )}
          </div>
        )}

        {/* Previous verse row */}
        <div className="wn-stream-past-row">
          {canLearnerNavigate && (
            <button
              type="button"
              onClick={() => stepStreamVerse(-1)}
              className="wn-stream-step-btn"
              title={m.prevAyahAria || 'Previous verse'}
              aria-label={m.prevAyahAria || 'Previous verse'}
            >
              <ChevronUp size={16} aria-hidden="true" />
            </button>
          )}
          {prevStreamAyah ? (
            <button
              type="button"
              disabled={!canLearnerNavigate}
              onClick={() => stepStreamVerse(-1)}
              className="wn-stream-past-ayah"
              dir="rtl"
            >
              {prevStreamAyah.text} ﴿{prevStreamAyah.num}﴾
            </button>
          ) : canLearnerNavigate ? (
            <button
              type="button"
              onClick={() => {
                setIndexModalTab('surahs');
                setShowSurahModal(true);
              }}
              className="wn-stream-bismillah cursor-pointer hover:underline"
            >
              {t.live.mushaf.surahPrefix} {currentSurah.name} • {t.live.mushaf.pageAbbr} {currentPage} ▾
            </button>
          ) : (
            <div className="wn-stream-bismillah">
              {t.live.mushaf.surahPrefix} {currentSurah.name} • {t.live.mushaf.pageAbbr} {currentPage}
            </div>
          )}
        </div>

        {/* Active breathing verse */}
        <div className="wn-stream-present-box">
          {currentStreamAyah ? (
            <div className="wn-stream-present-ayah" data-mushaf-word-grid="stream" dir="rtl">
              {activeWords.map((word, wIdx) => {
                const wordCompositeKey = `${activeAyahId}:${wIdx}`;
                const isSelectedWord = focusedWordIndex === wIdx;
                const isReadBefore = focusedWordIndex > wIdx;
                const isPeeked = activePeekKey === wordCompositeKey;
                const hiddenForLearner =
                  !isTeacher && !isIndependentMode && isWordHiddenByVeil(hifzVeilMode, wIdx) && !isPeeked;
                const veiledPreviewForTeacher = isTeacher && isWordHiddenByVeil(hifzVeilMode, wIdx);
                const isStudentPointed =
                  studentPointer &&
                  studentPointer.page === currentPage &&
                  String(studentPointer.ayahKey) === activeAyahId &&
                  studentPointer.wordIndex === wIdx;

                const mistakeMatch = pinnedMistakes.find(
                  (item) =>
                    item.surahNumber === (currentStreamAyah.surahNum || currentSurah.id) &&
                    item.ayahNumber === currentStreamAyah.num &&
                    item.wordText === word
                );
                const canClickWord =
                  !isObserver && (isTeacher || studentPointerAllowed || Boolean(mistakeMatch));
                const isRovingAnchor = isSelectedWord || (focusedWordIndex < 0 && wIdx === 0);

                return (
                  <span
                    key={wordCompositeKey}
                    className={`wn-stream-word-wrap ${isSelectedWord ? 'is-focused' : ''}`}
                  >
                    <span
                      role={canClickWord ? 'button' : undefined}
                      data-mushaf-word={canClickWord ? 'true' : undefined}
                      tabIndex={canClickWord && isRovingAnchor ? 0 : -1}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleWordOrAyahSelect(currentStreamAyah, wIdx, word);
                      }}
                      onKeyDown={(e) => {
                        if (!canClickWord) return;
                        if (handleRovingWordArrowKey(e, true)) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleWordOrAyahSelect(currentStreamAyah, wIdx, word);
                        }
                      }}
                      className={`wn-stream-word ${canClickWord ? 'is-clickable' : ''} ${
                        hiddenForLearner
                          ? 'is-veiled'
                          : isPeeked
                            ? 'is-peeked'
                            : isSelectedWord
                              ? 'is-active-anchor'
                              : isStudentPointed
                                ? 'is-pointed'
                                : isReadBefore
                                  ? 'is-read'
                                  : veiledPreviewForTeacher
                                    ? 'is-veil-preview'
                                    : ''
                      } ${mistakeMatch ? (STREAM_MISTAKE_CLASSES[mistakeMatch.type] || '') : ''}`}
                    >
                      {word}
                    </span>{' '}
                  </span>
                );
              })}
              <span className="wn-stream-ayah-end">﴿{currentStreamAyah.num}﴾</span>
            </div>
          ) : ayahFetchError ? (
            <div className="text-center space-y-3">
              <p className="text-sm opacity-80">{t.live.mushaf.fallbackDesc}</p>
              <button
                type="button"
                onClick={() => onChangeDisplayMode?.('manuscript')}
                className="wn-compass-pill is-selected"
              >
                {m.openFullManuscriptBtn || 'Open full manuscript page'}
              </button>
            </div>
          ) : (
            <div className="text-sm opacity-75">{m.loadingVerses || 'Loading Quranic verses…'}</div>
          )}

          {/* Teacher radial word action halo */}
          {isTeacher && derivedSelectedWordInfo?.wordText && currentStreamAyah && (
            <div className="wn-radial-halo">
              <span className="wn-radial-word-tag" dir="rtl">«{derivedSelectedWordInfo.wordText}»</span>
              {onTeleportToWhiteboard && (
                <button
                  type="button"
                  onClick={() => onTeleportToWhiteboard(currentStreamAyah.text || derivedSelectedWordInfo.wordText)}
                  className="wn-radial-pill is-gold"
                >
                  {m.instantDissectBtn || '✏️ Board breakdown'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handlePinWordMistake('memorization')}
                className="wn-radial-pill is-danger"
              >
                🔴 {getMistakeLabel('memorization')}
              </button>
              <button
                type="button"
                onClick={() => handlePinWordMistake('tajweed')}
                className="wn-radial-pill is-warn"
              >
                🟠 {getMistakeLabel('tajweed')}
              </button>
              <button
                type="button"
                onClick={() => handlePinWordMistake('tashkeel')}
                className="wn-radial-pill is-mint"
              >
                🔵 {getMistakeLabel('tashkeel')}
              </button>
              {subtagsList.slice(0, 2).map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  onClick={() => handlePinWordMistake('tajweed', sub.note)}
                  className="wn-radial-pill"
                >
                  ✦ {sub.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => (isAudioPlaying ? handleStopQari() : handlePlayQari(1))}
                className="wn-radial-pill is-emerald"
              >
                {isAudioPlaying ? <VolumeX size={12} /> : <Volume2 size={12} />}
                <span>{m.husaryShortBtn || 'Al-Husary'}</span>
              </button>
            </div>
          )}

          {contextualWhisper && (
            <div className="wn-stream-whisper-pill">{contextualWhisper}</div>
          )}

          {(hasLiveKitMedia || isAudioPlaying) && (
            <div className="wn-voice-ribbon" aria-hidden="true">
              <span className="h-2" />
              <span className="h-3.5" />
              <span className="h-5" />
              <span className="h-3" />
              <span className="h-6" />
              <span className="h-4" />
              <span className="h-6" />
              <span className="h-3.5" />
              <span className="h-5" />
              <span className="h-2.5" />
              <span className="h-4" />
              <span className="h-2" />
            </div>
          )}
        </div>

        {/* Next verse row */}
        <div className="wn-stream-next-row">
          {nextStreamAyah ? (
            <button
              type="button"
              disabled={!canLearnerNavigate}
              onClick={() => stepStreamVerse(1)}
              className="wn-stream-next-ayah"
              dir="rtl"
            >
              {nextStreamAyah.text} ﴿{nextStreamAyah.num}﴾
            </button>
          ) : canLearnerNavigate && currentPage < 604 ? (
            <button type="button" onClick={goToNextPage} className="wn-stream-next-ayah">
              {fmtTpl(m.goToNextPageStreamBtn || 'Go to next page ({page})', { page: currentPage + 1 })}
            </button>
          ) : null}

          {canLearnerNavigate && (
            <button
              type="button"
              onClick={() => stepStreamVerse(1)}
              className="wn-stream-step-btn"
              title={m.nextAyahAria || 'Next verse'}
              aria-label={m.nextAyahAria || 'Next verse'}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        {surahModalNode}
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  // World 2: Samarkand Manuscript & Gilded Marginalia
  // ═══════════════════════════════════════════════════════════════════════
  const glossInfo = derivedSelectedWordInfo;
  const activeMistakeForGloss = glossInfo
    ? pinnedMistakes.find(
        (item) =>
          item.surahNumber === (glossInfo.surahNumber || currentSurah.id) &&
          item.ayahNumber === glossInfo.ayahNum &&
          item.wordText === glossInfo.wordText
      )
    : pinnedMistakes[0] || null;

  const shamsahPerson = extractArabicPersonBadge(
    activeReciterName || (isTeacher ? resolvedTeacherName || participantName : participantName || resolvedTeacherName),
    resolvedTeacherName.charAt(0) || 'S'
  );
  const hashiyahBadgeCount = pinnedMistakes.length + waitingQueue.length;

  const hashiyahContentNode = (
    <>
      {/* 1. Live Recitation Shamsah */}
      <div className="wn-shamsah-block">
        <div className="wn-shamsah-ring">
          <span>{shamsahPerson.initial}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-[var(--wn-text-gold)]">
            {m.shamsahKicker || 'Live Recitation Rosette'}{' '}
            <TurnCountdownInline circleQueue={circleQueue} m={m} />
          </div>
          <h2 className="font-amiri text-xl font-bold text-[var(--wn-heading)] truncate">
            {activeReciterId
              ? isMeReciting
                ? (m.yourTurnReciting || 'Your turn to recite')
                : fmtTpl(m.recitingNowWithName || 'Reciting now: {name}', { name: activeReciterName })
              : (m.circleOpenForRecitation || 'Circle open for recitation')}
          </h2>
          <div className="flex flex-wrap items-center gap-2 mt-1 text-xs font-bold text-[var(--wn-emerald)]">
            <span>
              {fmtTpl(m.supervisedBy || 'Guided by {name}', {
                name: isTeacher ? participantName || resolvedTeacherName : resolvedTeacherName,
              })}
            </span>
            <span>• ★ {totalStars}</span>
          </div>
          {isTeacher && activeReciterId && (
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              <button
                type="button"
                onClick={() => onHostQueueAction?.({ togglePauseTimer: true })}
                className="wn-ink-seal"
              >
                {timerPaused ? (m.resumeShortBtn || '▶ Resume') : (m.pauseShortBtn || '⏸ Pause')}
              </button>
              <button
                type="button"
                onClick={() => onHostQueueAction?.({ extendTimerSec: 60 })}
                className="wn-ink-seal"
              >
                {m.plusMinuteSealBtn || '+1 min'}
              </button>
              <button
                type="button"
                onClick={() => onHostQueueAction?.({ endRecitation: { markCompleted: true } })}
                className="wn-ink-seal is-green"
              >
                {m.completeTurnSealBtn || 'Complete turn ✓'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 2. Word-linked Marginal Gloss */}
      <div className="wn-marginal-gloss">
        <div className="wn-gloss-kicker">
          {glossInfo?.wordText
            ? fmtTpl(m.glossKickerLinked || 'Precision Gloss (linked to Ayah {num})', { num: glossInfo.ayahNum })
            : isTeacher
              ? (m.glossKickerTeacherIdle || 'Precision Gloss (tap any word in the page to inspect)')
              : (m.glossKickerStudentIdle || 'Follow-up & Reflection Margin')}
        </div>
        <div className="wn-gloss-word" dir="rtl">
          {glossInfo?.wordText ? `«${glossInfo.wordText}»` : `${t.live.mushaf.surahPrefix} ${currentSurah.name}`}
        </div>
        <p className="wn-gloss-rule">
          {activeMistakeForGloss
            ? `${getMistakeLabel(activeMistakeForGloss.type)}${
                activeMistakeForGloss.note ? ` (${activeMistakeForGloss.note})` : ''
              } — ${getMistakeDesc(activeMistakeForGloss.type)}`
            : isTeacher
              ? glossInfo?.wordText
                ? (m.glossHintTeacherSelected ||
                  'Guide articulation and Madd/Ghunnah counts, or stamp a note in the student’s record:')
                : (m.glossHintTeacherEmpty ||
                  'Tap any Quranic word on the page to highlight it for everyone or stamp a review note.')
              : glossInfo?.wordText
                ? (m.glossHintStudentSelected ||
                  'Your tutor’s current focus word — listen attentively and apply the Tajweed rule calmly.')
                : studentPointerAllowed
                  ? (m.glossHintStudentPointerAllowed ||
                    'Your tutor enabled word pointing — tap any word on the page to ask about it.')
                  : (m.glossHintStudentDefault ||
                    'Follow the highlighted verse with your tutor, or tap any underlined word to read its note.')}
        </p>

        {isTeacher && glossInfo?.wordText && (
          <div className="space-y-1.5 mt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handlePinWordMistake('memorization')}
                className="wn-ink-seal is-red"
              >
                {m.sealHifzBtn || 'Stamp Hifz'}
              </button>
              <button
                type="button"
                onClick={() => handlePinWordMistake('tajweed')}
                className="wn-ink-seal is-gold"
              >
                {m.sealTajweedBtn || 'Stamp Tajweed ✓'}
              </button>
              <button
                type="button"
                onClick={() => handlePinWordMistake('tashkeel')}
                className="wn-ink-seal is-green"
              >
                {m.sealTashkeelBtn || 'Stamp Tashkeel'}
              </button>
              {onTeleportToWhiteboard && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileHashiyah(false);
                    onTeleportToWhiteboard(glossInfo.ayahFullText || glossInfo.wordText);
                  }}
                  className="wn-ink-seal"
                >
                  {m.sendToWhiteboardSealBtn || 'Send to Whiteboard ↖'}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  commitMushafPatch({
                    spotlightWord: spotlightWord === glossInfo.wordText ? '' : glossInfo.wordText,
                  })
                }
                className="wn-ink-seal"
              >
                {spotlightWord === glossInfo.wordText
                  ? (m.hideSpotlightSealBtn || 'Hide magnifier')
                  : (m.showSpotlightSealBtn || 'Word magnifier')}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {subtagsList.map((sub) => (
                <button
                  key={sub.key}
                  type="button"
                  onClick={() => handlePinWordMistake('tajweed', sub.note)}
                  className="wn-ink-seal"
                >
                  ✦ {sub.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Recorded Recitation Notes */}
      <div className="wn-margin-section">
        <div className="wn-margin-sec-title">
          {m.recordedNotesTitle || 'Recorded Recitation Notes:'}
        </div>
        {pinnedMistakes.length === 0 && (!isTeacher || dedupedPastMistakes.length === 0) ? (
          <p className="text-xs text-[var(--wn-text-secondary)]">
            {m.noOpenNotesDesc || 'No open notes — blessed and steady recitation.'}
          </p>
        ) : (
          <div className="space-y-1.5">
            {pinnedMistakes.slice(0, 3).map((item) => {
              const ayahFallback = fmtTpl(m.ayahShortLabel || 'Ayah {num}', { num: item.ayahNumber });
              return (
                <div key={item.id} className="flex items-center justify-between gap-2 text-xs font-bold">
                  <span className="truncate">
                    • {m.thisSessionPrefix || 'This session'} ({getMistakeLabel(item.type)}
                    {item.note ? ` • ${item.note}` : ''}): «{item.wordText || ayahFallback}»
                    {item.studentName && rosterStudents?.length > 1
                      ? ` — ${String(item.studentName || '').split(' ')[0]}`
                      : ''}
                  </span>
                  {isTeacher && (
                    <button
                      type="button"
                      onClick={() =>
                        handleResolveMistake({
                          mistakeId: item.id,
                          annotationId: item.annotationId,
                          studentId: item.studentId,
                        })
                      }
                      disabled={resolvingKey === String(item.id || item.annotationId || '')}
                      className="min-h-[36px] px-1.5 text-[var(--wn-emerald)] hover:underline shrink-0 cursor-pointer"
                    >
                      {m.markMasteredBtn || '[Mastered ✓]'}
                    </button>
                  )}
                </div>
              );
            })}
            {isTeacher &&
              dedupedPastMistakes.slice(0, 2).map((oldM) => (
                <div key={oldM._id} className="flex items-center justify-between gap-2 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => jumpToSurahNumber(oldM.surahNumber)}
                    className="min-h-[36px] truncate text-start hover:underline cursor-pointer"
                  >
                    • {m.pastSessionPrefix || 'Earlier:'}{' '}
                    {oldM.surahName || `${t.live.mushaf.surahPrefix} ${oldM.surahNumber}`} ({oldM.ayahNumber}){' '}
                    {oldM.wordText ? `«${oldM.wordText}»` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResolveMistake({ annotationId: String(oldM._id) })}
                    disabled={resolvingKey === String(oldM._id)}
                    className="min-h-[36px] px-1.5 text-[var(--wn-emerald)] hover:underline shrink-0 inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <CheckCircle2 size={12} aria-hidden="true" />
                    <span>{m.confirmMasteryBtn || '[Confirm mastery]'}</span>
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>

      {/* 4. Present Circle Members & Turn Hand-off */}
      <div className="wn-margin-section">
        <div className="wn-margin-sec-title">
          {isTeacher
            ? (m.presentMembersTeacherTitle || 'Circle Members Present (tap to assign turn):')
            : (m.presentMembersStudentTitle || 'Circle Members Present:')}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {(rosterStudents || []).slice(0, 5).map((st, idx) => {
            const bareId = String(st.userId || st.id || '').replace(/^student:/, '');
            const inQ = waitingQueue.findIndex((q) => q.studentId === bareId);
            const isDone = completedSet.has(bareId);
            const isReciting = bareId === activeReciterId;
            const badge = extractArabicPersonBadge(st.name, studentFallback.charAt(0) || 'S');
            return (
              <button
                key={bareId || idx}
                type="button"
                disabled={!isTeacher}
                onClick={() => {
                  if (!isTeacher) return;
                  onHostQueueAction?.({
                    startReciter: { studentId: bareId, studentName: st.name },
                  });
                }}
                className={`wn-disciple-seal ${isTeacher ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span className={`wn-seal-dot ${inQ !== -1 || isReciting ? 'is-active' : ''}`}>
                  {isDone ? '✓' : inQ !== -1 ? inQ + 1 : st.avatar || badge.initial}
                </span>
                <span>
                  {st.name}
                  {isReciting
                    ? ` (${m.statusRecitingShort || 'reciting'})`
                    : inQ !== -1
                      ? ` (${m.statusHandRaisedShort || 'hand ✋'})`
                      : isDone
                        ? ` (${m.statusDoneShort || 'done'})`
                        : ''}
                </span>
              </button>
            );
          })}

          {!isTeacher && !isObserver && allowHandRaise && !isMeReciting && (
            <button
              type="button"
              onClick={() => onToggleHandRaise?.(!isMyHandRaised)}
              className="wn-ink-seal is-gold"
            >
              ✋{' '}
              {isMyHandRaised
                ? (m.cancelTurnRequestBtn || 'Cancel turn request')
                : (m.requestRecitationTurnBtn || 'Request recitation turn')}
            </button>
          )}
        </div>
      </div>

      {/* 5. Bottom Ink Bar */}
      <div className="wn-manuscript-ink-bar">
        <div className="flex flex-wrap items-center gap-1">
          <span className="wn-ms-ink-btn is-active">{t.live.mushafTab}</span>
          {isTeacher && onSelectStageTab && (
            <>
              <button
                type="button"
                onClick={() => {
                  setShowMobileHashiyah(false);
                  onSelectStageTab('whiteboard');
                }}
                className="wn-ms-ink-btn"
              >
                {m.inkWhiteboardBtn || t.live.whiteboardTab}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMobileHashiyah(false);
                  onSelectStageTab('games');
                }}
                className="wn-ms-ink-btn"
              >
                {m.inkGamesBtn || t.live.room.gamesTab}
              </button>
            </>
          )}
          {isTeacher && onOpenTajweedLab && (
            <button
              type="button"
              onClick={() => {
                setShowMobileHashiyah(false);
                onOpenTajweedLab();
              }}
              className="wn-ms-ink-btn"
            >
              {m.inkMakharijBtn || t.live.room.tajweedLabBtn}
            </button>
          )}
          {onOpenChat && (
            <button
              type="button"
              onClick={() => {
                setShowMobileHashiyah(false);
                onOpenChat();
              }}
              className="wn-ms-ink-btn"
            >
              {m.inkChatBtn || t.live.chat} {unreadCount > 0 ? `(${unreadCount})` : ''}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!isObserver && hasLiveKitMedia && (
            canUseMic ? (
              <TrackToggle source="microphone" title={t.live.micStart}>
                {(isEnabled) => (isEnabled ? <Mic size={14} /> : <MicOff size={14} />)}
              </TrackToggle>
            ) : (
              <button type="button" onClick={onExplainLockedMic} className="wn-ms-ink-btn">
                {m.lockedMicShortBtn || '🔇 Mic'}
              </button>
            )
          )}
          {!compactChrome && onEndOrLeave && (
            <button type="button" onClick={onEndOrLeave} className="wn-ms-ink-btn is-danger">
              {isTeacher ? (m.closeCircleBtn || 'End circle') : t.live.leave}
            </button>
          )}
        </div>
      </div>
    </>
  );

  return (
    <div
      className={`wn-manuscript-shell ${compactChrome ? 'is-compact-chrome' : ''}`}
      data-font-scale={mushafFontScale}
      data-surface-tone={!isTeacher ? learnerSurfaceTone : 'auto'}
      ref={containerRef}
      dir={dir}
    >
      <div className="wn-manuscript-ruled-border" aria-hidden="true" />

      {glossInfo?.wordText && (
        <svg className="wn-manuscript-ink-svg hidden lg:block" viewBox="0 0 1440 900" fill="none" aria-hidden="true">
          <circle cx="520" cy="390" r="6" fill="var(--wn-surface)" stroke="var(--wn-warning)" strokeWidth="1.6" />
          <circle cx="520" cy="390" r="2.2" fill="var(--wn-warning)" />
          <path
            d="M 514 390 C 492 390, 490 315, 470 315"
            stroke="var(--wn-warning)"
            strokeWidth="1.4"
            strokeDasharray="4 4"
            opacity="0.78"
          />
          <circle cx="470" cy="315" r="3.5" fill="var(--wn-warning)" />
        </svg>
      )}

      <AnimatePresence>
        {renderSyncToast('wn-ambient-toast is-light')}
      </AnimatePresence>

      {/* Main Quranic Matn Sheet */}
      <section className="wn-manuscript-matn">
        <header className="wn-ms-colophon-top">
          <div className="hidden lg:flex items-center gap-2 min-w-0">
            <span className="font-bold text-[var(--wn-heading)] truncate">
              {m.manuscriptHeaderTitle || 'Wahy Wa Namaa • Recitation Sanctuary'}
            </span>
            {!isTeacher && isIndependentMode && (
              <button
                type="button"
                onClick={returnToTeacherMushaf}
                className="wn-ms-mode-pill is-dark"
              >
                <span>
                  {fmtTpl(m.tutorMushafShortBtn || '↩ Tutor ({abbr} {page})', {
                    abbr: t.live.mushaf.pageAbbr,
                    page: mushafState?.page || 1,
                  })}
                </span>
              </button>
            )}
          </div>

          {canLearnerNavigate ? (
            <button
              type="button"
              onClick={() => {
                setIndexModalTab('surahs');
                setShowSurahModal(true);
              }}
              className="wn-ms-surah-trigger min-w-0 truncate"
            >
              <span className="truncate">
                <span className="hidden sm:inline">{t.live.mushaf.juzLabel} {currentJuz} • </span>
                {t.live.mushaf.surahPrefix} {currentSurah.name} • {t.live.mushaf.pageAbbr} {currentPage} ▾
              </span>
            </button>
          ) : (
            <span className="wn-ms-surah-static truncate">
              <span className="hidden sm:inline">{t.live.mushaf.juzLabel} {currentJuz} • </span>
              {t.live.mushaf.surahPrefix} {currentSurah.name} • {t.live.mushaf.pageAbbr} {currentPage}
            </span>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            {!isTeacher && isIndependentMode && (
              <button
                type="button"
                onClick={returnToTeacherMushaf}
                className="lg:hidden wn-ms-mode-pill is-dark"
              >
                <span>
                  {fmtTpl(m.tutorMushafShortBtn || '↩ Tutor ({abbr} {page})', {
                    abbr: t.live.mushaf.pageAbbr,
                    page: mushafState?.page || 1,
                  })}
                </span>
              </button>
            )}
            {onChangeDisplayMode && (
              <button
                type="button"
                onClick={() => onChangeDisplayMode('stream')}
                className="wn-ms-mode-pill"
                title={m.switchToStreamTitle || 'Switch to Living Ayah Stream'}
              >
                <Sparkles size={12} aria-hidden="true" />
                <span>{m.streamShortBtn || 'Ayah Stream'}</span>
              </button>
            )}
            {onOpenCompass && (
              <button
                type="button"
                onClick={onOpenCompass}
                className="wn-ms-mode-pill is-dark"
                title={m.openCompassShortcutTitle || 'Open Circle Compass'}
              >
                <span>✦ {m.compassShortBtn || 'Compass'}</span>
              </button>
            )}
          </div>
        </header>

        {/* Mushaf page body with side navigation arrows */}
        <div className="wn-ms-viewport">
          <button
            type="button"
            className="mushaf-nav-btn mushaf-nav-prev"
            onClick={goToPrevPage}
            disabled={currentPage <= 1 || !canLearnerNavigate}
            aria-label={t.live.mushaf.prevPage}
          >
            {isRTL ? <ChevronRight size={20} aria-hidden="true" /> : <ChevronLeft size={20} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="mushaf-nav-btn mushaf-nav-next"
            onClick={goToNextPage}
            disabled={currentPage >= 604 || !canLearnerNavigate}
            aria-label={t.live.mushaf.nextPage}
          >
            {isRTL ? <ChevronLeft size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />}
          </button>

          <div className="wn-ms-paper-body">
            <div className="wn-ms-surah-banner">
              {t.live.mushaf.surahPrefix} {currentSurah.name} — {surahTypeLabel(currentSurah)} • {currentSurah.verses}{' '}
              {t.live.mushaf.ayahsLabel}
            </div>

            {currentSurah.id !== 9 && currentPage === currentSurah.startPage && (
              <div className="wn-ms-bismillah" dir="rtl">{BISMILLAH_UTHMANI}</div>
            )}

            {spotlightWord && (
              <div className="p-2.5 mb-2 rounded-xl border border-[var(--wn-gold)] bg-[var(--wn-surface)] text-center">
                <div className="text-xs font-bold text-[var(--wn-badge-gold-text)]">
                  {m.spotlightCardLabel || '🔍 Focused Quranic Word:'}
                </div>
                <div className="text-3xl font-amiri font-bold text-[var(--wn-heading)]" dir="rtl">
                  {spotlightWord}
                </div>
              </div>
            )}

            {effectiveViewMode === 'interactive' && pageVerseData ? (
              <div className="wn-ms-verses-flow" data-mushaf-word-grid="manuscript" dir="rtl">
                {pageVerseData.verses.map((ayah, ayahIdx) => {
                  const ayahIdentifier = String(ayah.key || `${ayah.surahNum || currentSurah.id}:${ayah.num}`);
                  const isAyahHighlighted = String(highlightedAyah) === ayahIdentifier || highlightedAyah === ayah.num;
                  const words = String(ayah.text || '').split(/\s+/).filter(Boolean);

                  return (
                    <span
                      key={ayahIdentifier}
                      className={`mushaf-verse-span ${isAyahHighlighted && highlightedWordIdx < 0 ? 'mushaf-verse-highlighted' : ''}`}
                    >
                      {words.map((word, wIdx) => {
                        const wordCompositeKey = `${ayahIdentifier}:${wIdx}`;
                        const isLaserWord = isAyahHighlighted && highlightedWordIdx === wIdx;
                        const isStudentPointedWord =
                          studentPointer &&
                          studentPointer.page === currentPage &&
                          String(studentPointer.ayahKey) === ayahIdentifier &&
                          studentPointer.wordIndex === wIdx;
                        const isPeeked = activePeekKey === wordCompositeKey;
                        const hiddenForLearner =
                          !isTeacher && !isIndependentMode && isWordHiddenByVeil(hifzVeilMode, wIdx) && !isPeeked;
                        const veiledPreviewForTeacher = isTeacher && isWordHiddenByVeil(hifzVeilMode, wIdx);

                        const mistakeMatch = pinnedMistakes.find(
                          (item) =>
                            item.surahNumber === (ayah.surahNum || currentSurah.id) &&
                            item.ayahNumber === ayah.num &&
                            item.wordText === word
                        );
                        const canClickWord =
                          !isObserver && (isTeacher || studentPointerAllowed || Boolean(mistakeMatch));
                        const isRovingWordAnchor =
                          isLaserWord || ((!highlightedAyah || highlightedWordIdx < 0) && ayahIdx === 0 && wIdx === 0);

                        return (
                          <span key={wordCompositeKey}>
                            <span
                              role={canClickWord ? 'button' : undefined}
                              data-mushaf-word={canClickWord ? 'true' : undefined}
                              tabIndex={canClickWord && isRovingWordAnchor ? 0 : -1}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleWordOrAyahSelect(ayah, wIdx, word);
                              }}
                              onKeyDown={(e) => {
                                if (!canClickWord) return;
                                if (handleRovingWordArrowKey(e, true)) return;
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  handleWordOrAyahSelect(ayah, wIdx, word);
                                }
                              }}
                              className={`inline-block mx-0.5 px-1 transition-all duration-200 ${
                                canClickWord ? 'cursor-pointer' : ''
                              } ${
                                hiddenForLearner
                                  ? 'blur-sm select-none opacity-20 bg-[var(--wn-gold-soft)] rounded'
                                  : isPeeked
                                    ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] ring-2 ring-[var(--wn-emerald)] font-bold rounded'
                                    : isLaserWord
                                      ? 'wn-ms-word-circled font-bold'
                                      : isStudentPointedWord
                                        ? 'bg-[var(--wn-mint)] text-[var(--wn-heading)] ring-2 ring-[var(--wn-teal)] font-bold rounded'
                                        : veiledPreviewForTeacher
                                          ? 'opacity-70 border-b border-dashed border-[var(--wn-gold)]'
                                          : ''
                              } ${
                                mistakeMatch?.type === 'memorization'
                                  ? 'underline decoration-wavy decoration-[var(--wn-danger)]'
                                  : mistakeMatch?.type === 'tajweed'
                                    ? 'underline decoration-wavy decoration-[var(--wn-warning)]'
                                    : mistakeMatch?.type === 'tashkeel'
                                      ? 'underline decoration-dotted decoration-[var(--wn-emerald)]'
                                      : ''
                              }`}
                            >
                              {word}
                            </span>{' '}
                          </span>
                        );
                      })}
                      <span
                        role={!isObserver && isTeacher ? 'button' : undefined}
                        tabIndex={!isObserver && isTeacher && (isAyahHighlighted || ayahIdx === 0) ? 0 : -1}
                        aria-label={
                          !isObserver && isTeacher
                            ? fmtTpl(m.selectAyahAria || 'Select Ayah {num}', { num: ayah.num })
                            : undefined
                        }
                        onClick={() => isTeacher && handleWordOrAyahSelect(ayah, -1, '')}
                        onKeyDown={(e) => {
                          if (!isObserver && isTeacher && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            handleWordOrAyahSelect(ayah, -1, '');
                          }
                        }}
                        className={`ayah-number-badge ${isTeacher ? 'cursor-pointer' : ''}`}
                      >
                        ﴿{ayah.num}﴾
                      </span>{' '}
                    </span>
                  );
                })}
              </div>
            ) : ayahFetchError ? (
              <div className="flex flex-col items-center justify-center p-6 text-center gap-3 my-auto">
                <BookOpen size={36} className="opacity-60 text-[var(--wn-text-gold)]" aria-hidden="true" />
                <p className="font-bold text-sm">{t.live.mushaf.fallbackDesc}</p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button type="button" onClick={() => setAyahRetryNonce((n) => n + 1)} className="btn-primary min-h-[44px]">
                    {t.common.retry}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center p-6 text-center gap-2 my-auto opacity-75">
                <BookOpen size={28} className="text-[var(--wn-text-gold)]" aria-hidden="true" />
                <p className="text-sm font-semibold">{m.loadingPage || 'Loading Mushaf page…'}</p>
              </div>
            )}
          </div>
        </div>

        {/* Tablet & phone floating quick seals (< 1024px) */}
        {isTeacher && glossInfo?.wordText && (
          <div className="wn-ms-floating-seals lg:hidden">
            <span className="font-amiri font-bold text-sm text-[var(--wn-heading)]" dir="rtl">
              «{glossInfo.wordText}»
            </span>
            <button type="button" onClick={() => handlePinWordMistake('memorization')} className="wn-ink-seal is-red">
              {m.sealHifzBtn || 'Stamp Hifz'}
            </button>
            <button type="button" onClick={() => handlePinWordMistake('tajweed')} className="wn-ink-seal is-gold">
              {m.sealTajweedShortBtn || 'Stamp Tajweed'}
            </button>
            <button type="button" onClick={() => handlePinWordMistake('tashkeel')} className="wn-ink-seal is-green">
              {m.sealTashkeelBtn || 'Stamp Tashkeel'}
            </button>
            {onTeleportToWhiteboard && (
              <button
                type="button"
                onClick={() => onTeleportToWhiteboard(glossInfo.ayahFullText || glossInfo.wordText)}
                className="wn-ink-seal"
              >
                {m.whiteboardShortSealBtn || 'Whiteboard ↖'}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                commitMushafPatch({
                  spotlightWord: spotlightWord === glossInfo.wordText ? '' : glossInfo.wordText,
                })
              }
              className="wn-ink-seal"
            >
              {spotlightWord === glossInfo.wordText
                ? (m.hideSpotlightSealBtn || 'Hide magnifier')
                : (m.magnifierShortBtn || 'Magnify')}
            </button>
          </div>
        )}

        {/* Colophon Footer — single ultra-clean row with inline mobile page arrows */}
        <footer className="wn-ms-colophon-bottom">
          <div className="flex items-center gap-1.5 min-w-0">
            {canLearnerNavigate && (
              <button
                type="button"
                onClick={goToPrevPage}
                disabled={currentPage <= 1}
                aria-label={t.live.mushaf.prevPage}
                className="md:hidden min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-[var(--wn-heading)] disabled:opacity-35 cursor-pointer"
              >
                {isRTL ? <ChevronRight size={15} aria-hidden="true" /> : <ChevronLeft size={15} aria-hidden="true" />}
              </button>
            )}
            {isTeacher ? (
              <button type="button" onClick={cycleVeilMode} className="wn-ms-footer-link truncate">
                👁️ {getVeilLabel(hifzVeilMode)} ▾
              </button>
            ) : (
              <span className="text-[11px] font-semibold text-[var(--wn-text-gold)] truncate">
                {hifzVeilMode === 'none'
                  ? allowIndependentReading
                    ? (m.independentAvailableFooter || '🔓 Independent reading enabled')
                    : t.live.mushaf.syncedWithTeacher
                  : fmtTpl(m.veilStatusFooter || 'Veil mode: {mode}', { mode: getVeilLabel(hifzVeilMode) })}
              </span>
            )}
          </div>

          <span className="hidden md:inline font-amiri font-bold text-sm text-[var(--wn-text-gold)]">— {currentPage} —</span>

          <div className="flex items-center gap-1.5 shrink-0">
            {isTeacher ? (
              <button
                type="button"
                onClick={() => (isAudioPlaying ? handleStopQari() : handlePlayQari(1))}
                className="wn-ms-footer-link"
              >
                {isAudioPlaying
                  ? (m.stopAudioFooterBtn || '⏹ Stop')
                  : fmtTpl(m.playHusaryFooterBtn || '▶ Al-Husary ({num})', {
                      num: glossInfo?.ayahNum || 1,
                    })}
              </button>
            ) : !isObserver && allowHandRaise ? (
              <button type="button" onClick={handleStudentBell} className="wn-ms-footer-link">
                🔔 {bellSentNotice ? (m.bellSentFooter || 'Notified ✓') : (m.listenerBellFooterBtn || 'Listener bell')}
              </button>
            ) : null}
            {canLearnerNavigate && (
              <button
                type="button"
                onClick={goToNextPage}
                disabled={currentPage >= 604}
                aria-label={t.live.mushaf.nextPage}
                className="md:hidden min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-full border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-[var(--wn-heading)] disabled:opacity-35 cursor-pointer"
              >
                {isRTL ? <ChevronLeft size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
              </button>
            )}
          </div>
        </footer>

        {/* Mobile bottom navigation dock (< 1024px) — Clear, ordered, zero duplication */}
        <div className="wn-ms-mobile-dock lg:hidden">
          {!isTeacher && !isObserver && allowHandRaise && !isMeReciting && (
            <button
              type="button"
              onClick={() => onToggleHandRaise?.(!isMyHandRaised)}
              className="wn-ms-ink-btn is-active"
            >
              <Hand size={14} aria-hidden="true" />
              <span>
                {isMyHandRaised
                  ? (t.live.dock?.lowerHandLabel || 'Lower hand')
                  : (t.live.dock?.requestTurnLabel || 'Request turn')}
              </span>
            </button>
          )}
          <button type="button" onClick={() => setShowMobileHashiyah(true)} className="wn-ms-ink-btn">
            <span>
              📜 {m.marginaliaAndTurnBtn || 'Margin & Turn'} {hashiyahBadgeCount > 0 ? `(${hashiyahBadgeCount})` : ''}
            </span>
          </button>
          {isTeacher && onSelectStageTab && (
            <button type="button" onClick={() => onSelectStageTab('whiteboard')} className="wn-ms-ink-btn">
              <span>✏️ {t.live.room?.whiteboardTab || 'Board'}</span>
            </button>
          )}
          <button type="button" onClick={onOpenChat} className="wn-ms-ink-btn">
            <span>
              💬 {t.live.chat} {unreadCount > 0 ? `(${unreadCount})` : ''}
            </span>
          </button>
          {!compactChrome && onEndOrLeave && (
            <button type="button" onClick={onEndOrLeave} className="wn-ms-ink-btn is-danger">
              <span>{isTeacher ? (m.closeCircleBtn || 'End circle') : t.live.leave}</span>
            </button>
          )}
        </div>
      </section>

      {/* Desktop Gilded Marginalia (>= 1024px) */}
      <aside className="wn-manuscript-hashiyah" aria-label={m.marginaliaAsideAria || 'Circle marginalia'}>
        {hashiyahContentNode}
      </aside>

      {/* Mobile / Tablet Marginalia Drawer (< 1024px) */}
      {showMobileHashiyah && (
        <div
          ref={mobileHashiyahRef}
          className="wn-ms-hashiyah-drawer-backdrop lg:hidden"
          onClick={closeMobileHashiyah}
          role="dialog"
          aria-modal="true"
          aria-label={m.openMarginaliaAria || 'Circle marginalia and turns'}
        >
          <div className="wn-ms-hashiyah-drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--wn-border)]">
              <span className="font-bold text-sm text-[var(--wn-heading)]">
                📜 {m.marginaliaDrawerTitle || 'Circle Marginalia & Turns'}
              </span>
              <button
                type="button"
                onClick={() => setShowMobileHashiyah(false)}
                className="min-w-[44px] min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] inline-flex items-center justify-center cursor-pointer"
                aria-label={m.closeMarginaliaAria || t.common.close}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-col gap-3">{hashiyahContentNode}</div>
          </div>
        </div>
      )}

      {surahModalNode}
    </div>
  );
}
