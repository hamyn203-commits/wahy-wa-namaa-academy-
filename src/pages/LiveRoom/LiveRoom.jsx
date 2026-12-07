import { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useLocalParticipant,
  useRoomContext,
  useParticipants,
} from '@livekit/components-react';
import '@livekit/components-styles';
import './LiveRoom.css';
import '../../styles/session-experience.css';
import '../../components/classroom/classroom.css';
import {
  PhoneOff,
  MessageSquare,
  ArrowRight,
  ArrowLeft,
  BookOpen,
  Shield,
  Sparkles,
  Eye,
  Lock,
  RotateCcw,
  FileText,
  CheckCircle2,
} from 'lucide-react';
import BrandLogo from '../../components/BrandLogo';
import api from '../../lib/api';
import { useAuth } from '../../hooks/useAuth.jsx';
import { localizedPath } from '../../lib/locale';
import { dashboardPathForRole } from '../../lib/navigation';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import SyncedMushaf, { getSurahForPage } from '../../components/classroom/SyncedMushaf';
import CircleTurnManager from '../../components/classroom/CircleTurnManager';
import LiveQuranGameArena from '../../components/classroom/LiveQuranGameArena';
import TajweedMakharijModal from '../../components/classroom/TajweedMakharijModal';
import LiveEncouragementOverlay from '../../components/classroom/LiveEncouragementOverlay';
import TeacherPermissionsModal from '../../components/classroom/TeacherPermissionsModal';
import PostSessionRatingModal from '../../components/classroom/PostSessionRatingModal';
import HalaqahVideoStage from '../../components/classroom/HalaqahVideoStage';
import ClassroomChatDrawer from '../../components/classroom/ClassroomChatDrawer';
import ClassroomCompassModal from '../../components/classroom/ClassroomCompassModal';
import CrescentHalaqahDock from '../../components/classroom/CrescentHalaqahDock';
import useClassroomSync from '../../components/classroom/useClassroomSync';
import { inspectMessage } from '../../components/classroom/ChatSafetyFilter';
import { resolveTajweedVisibility, nextTajweedDismissed } from '../../components/classroom/tajweedDismiss.js';

const SmartQuranWhiteboard = lazy(() => import('../../components/classroom/SmartQuranWhiteboard'));

const inflightRoomTokenRequests = new Map();

function fetchRoomBootstrapDeduped(roomId, participantName, retryNonce, asStudent = '') {
  const key = `${roomId}::${retryNonce}::${asStudent || 'self'}`;
  if (inflightRoomTokenRequests.has(key)) {
    return inflightRoomTokenRequests.get(key);
  }
  const childQuery = asStudent ? `?asStudent=${encodeURIComponent(asStudent)}` : '';
  const promise = api
    .post('/api/live/token', {
      roomName: roomId,
      participantName,
      ...(asStudent ? { mode: 'child_participant', studentId: asStudent } : {}),
    }, { auth: true })
    .then((data) => ({ ok: true, data }))
    .catch(async (err) => {
      try {
        const fallbackState = await api.get(
          '/api/live/sessions/' + encodeURIComponent(roomId) + '/state' + childQuery,
          { auth: true }
        );
        return { ok: false, err, fallbackState };
      } catch {
        return { ok: false, err, fallbackState: null };
      }
    })
    .finally(() => {
      setTimeout(() => inflightRoomTokenRequests.delete(key), 800);
    });
  inflightRoomTokenRequests.set(key, promise);
  return promise;
}

export function ClassroomStageCore({
  room = null,
  localParticipant = null,
  participants = [],
  isHost,
  isObserver,
  currentUserId = '',
  participantName,
  roomId,
  sessionContext,
  initialServerState = null,
  onEndAndEvaluate,
  onStudentVoluntaryLeave = null,
  onRemoteSessionEnded = null,
  onBackToDashboard = null,
  hasLiveKitMedia = false,
  isEmbeddedMobile = false,
  asStudent = '',
}) {
  const { locale, dir, isRTL, t } = useI18n();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState('mushaf');
  const [localDisplayMode, setLocalDisplayMode] = useState(
    () => initialServerState?.mushaf?.displayMode || 'stream'
  );
  const [lowDataMode, setLowDataMode] = useState(false);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [showCompassModal, setShowCompassModal] = useState(false);
  const [currentPageData, setCurrentPageData] = useState(null);
  const [openIndexNonce, setOpenIndexNonce] = useState(0);
  const [selectedReciter, setSelectedReciter] = useState('Husary_Muallim_128kbps');
  const [isQariPlaying, setIsQariPlaying] = useState(false);
  const [pauseForStudentRepeat, setPauseForStudentRepeat] = useState(false);
  const [bellSentNotice, setBellSentNotice] = useState(false);
  const [mushafFontScale, setMushafFontScale] = useState(() => {
    try {
      return localStorage.getItem('wn_classroom_font_scale') || 'normal';
    } catch {
      return 'normal';
    }
  });
  const [learnerSurfaceTone, setLearnerSurfaceTone] = useState(() => {
    try {
      return localStorage.getItem('wn_classroom_surface_tone') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [qariVolume, setQariVolume] = useState(() => {
    try {
      const saved = Number.parseFloat(localStorage.getItem('wn_classroom_qari_volume') || '1');
      return Number.isFinite(saved) ? Math.max(0.1, Math.min(1, saved)) : 1;
    } catch {
      return 1;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('wn_classroom_font_scale', mushafFontScale);
      localStorage.setItem('wn_classroom_surface_tone', learnerSurfaceTone);
      localStorage.setItem('wn_classroom_qari_volume', String(qariVolume));
    } catch {
      // ignore storage quota/privacy mode
    }
  }, [mushafFontScale, learnerSurfaceTone, qariVolume]);

  const [showChatSheet, setShowChatSheet] = useState(false);
  const [liveDataChat, setLiveDataChat] = useState([]);
  const [seenMessageCount, setSeenMessageCount] = useState(0);
  const [mountedSeconds, setMountedSeconds] = useState(0);
  const [clockNowMs, setClockNowMs] = useState(() => Date.now());
  const [endingRoom, setEndingRoom] = useState(false);

  const lastAutoSwitchedRoundRef = useRef('');
  const lastTeleportNonceRef = useRef(initialServerState?.whiteboard?.teleportNonce || 0);
  const lastBoardPermRef = useRef(initialServerState?.whiteboard?.permission || 'teacher_only');

  const cleanUserId = useMemo(
    () => String(currentUserId || '').replace(/^student:/, ''),
    [currentUserId]
  );

  const initialReciterId = initialServerState?.circleQueue?.activeReciterId;
  const primaryStudentUserId = useMemo(() => {
    if (!isHost && !isObserver && cleanUserId) return cleanUserId;
    if (initialReciterId) return String(initialReciterId).replace(/^student:/, '');
    const firstRoster = sessionContext?.roster?.[0];
    if (firstRoster?.userId) return String(firstRoster.userId);
    if (firstRoster?.id && String(firstRoster.id).startsWith('student:')) {
      return String(firstRoster.id).slice('student:'.length);
    }
    return '';
  }, [isHost, isObserver, cleanUserId, initialReciterId, sessionContext]);

  const {
    classroomState,
    sessionEnded,
    removedFromRoom,
    syncedSessionContext,
    syncConnected,
    sseConnected,
    studentOpenMistakes,
    updateClassroomState,
    muteClassroomStudent,
    removeClassroomStudent,
    endClassroomForAll,
    submitGameAnswer,
    ringListenerBell,
    submitWhiteboardStudentAction,
    submitStudentPointer,
    toggleStudentHandRaise,
    sendClassroomChatMessage,
    pinStudentMistake,
    undoOrResolveMistake,
  } = useClassroomSync({
    roomId,
    room,
    localParticipant,
    isHost,
    isObserver,
    initialServerState,
    primaryStudentUserId,
    asStudent,
  });

  const effectiveSessionContext = syncedSessionContext || sessionContext;
  const controls = classroomState?.controls || {};
  const moderation = classroomState?.moderation || {};
  const capabilities = classroomState?.capabilities || null;
  const circleQueue = classroomState?.circleQueue || {};
  const followTeacherTab = controls.followTeacherTab !== false;
  const micPolicy = controls.micPolicy || 'open';
  const cameraPolicy = controls.cameraPolicy || 'open';
  const chatMode = controls.chatMode || 'teacher_only';
  const allowHandRaise = controls.allowHandRaise !== false;
  const studentPointerAllowed = Boolean(controls.studentPointerAllowed);
  const roomLocked = Boolean(moderation.roomLocked);
  const observerPresent = Boolean(isHost && classroomState?.hostSignals?.observerPresent);
  const startedAtMs = Number(controls.startedAtMs) || 0;
  const endedAtMs = Number(controls.endedAtMs) || 0;
  const effectiveEndMs = (sessionEnded || controls.sessionEnded) && endedAtMs > 0 ? endedAtMs : clockNowMs;
  const elapsedSeconds = startedAtMs > 0
    ? Math.max(0, Math.floor((effectiveEndMs - startedAtMs) / 1000))
    : mountedSeconds;

  // Sync displayMode ('stream' | 'manuscript') from teacher unless learner has independent navigation
  const serverDisplayMode = classroomState?.mushaf?.displayMode || 'stream';
  const effectiveDisplayMode =
    !isHost && followTeacherTab && !classroomState?.mushaf?.allowIndependent
      ? serverDisplayMode
      : localDisplayMode;

  useEffect(() => {
    if (serverDisplayMode) {
      setLocalDisplayMode(serverDisplayMode);
    }
  }, [serverDisplayMode]);

  const handleChangeDisplayMode = useCallback(
    (nextMode) => {
      setLocalDisplayMode(nextMode);
      if (isHost) {
        updateClassroomState({
          mushaf: { displayMode: nextMode },
          controls: { activeStageTab: 'mushaf' },
        });
      }
      setActiveTab('mushaf');
    },
    [isHost, updateClassroomState]
  );

  // اختصار لوحة المفاتيح العالمي لبوصلة الحلقة (Ctrl+K / Cmd+K)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCompassModal((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeReciterId = String(
    circleQueue.activeReciterId || controls.activeReciterUserId || ''
  ).replace(/^student:/, '');
  const isActiveReciter = Boolean(cleanUserId && activeReciterId && cleanUserId === activeReciterId);

  const waitingQueue = useMemo(
    () => (Array.isArray(circleQueue.queue) ? circleQueue.queue : []),
    [circleQueue.queue]
  );

  const isMutedByHost = Boolean(capabilities?.isMutedByHost);
  const isRemovedByHost = Boolean(!isHost && (removedFromRoom || capabilities?.isRemoved));

  const canUseMic =
    isHost ||
    (!isObserver &&
      (capabilities?.canPublishMic !== undefined
        ? Boolean(capabilities.canPublishMic)
        : !isMutedByHost && (micPolicy === 'open' || (micPolicy === 'reciter_only' && isActiveReciter))));

  const canUseCamera =
    isHost ||
    (!isObserver &&
      (capabilities?.canPublishCamera !== undefined
        ? Boolean(capabilities.canPublishCamera)
        : cameraPolicy === 'open' || (cameraPolicy === 'reciter_only' && isActiveReciter)));

  const handleHostEndRoom = useCallback(async () => {
    if (!isHost || endingRoom) return;
    setEndingRoom(true);
    await endClassroomForAll();
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    if (onEndAndEvaluate) {
      await onEndAndEvaluate({ alreadyEndedOnServer: true });
    }
  }, [isHost, endingRoom, endClassroomForAll, room, onEndAndEvaluate]);

  const handleLearnerLeave = useCallback(() => {
    onStudentVoluntaryLeave?.();
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    onBackToDashboard?.();
  }, [onStudentVoluntaryLeave, room, onBackToDashboard]);

  useEffect(() => {
    if (!sessionEnded || isHost) return;
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    onRemoteSessionEnded?.({
      ...(effectiveSessionContext || {}),
      classroomStateSnapshot: classroomState,
    });
  }, [sessionEnded, isHost, room, onRemoteSessionEnded, effectiveSessionContext, classroomState]);

  useEffect(() => {
    if (!isRemovedByHost || isHost) return;
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    toast.error(t.live.room.removedFromCircleToast || 'You were removed from this circle by the tutor.');
    onBackToDashboard?.();
  }, [isRemovedByHost, isHost, room, toast, onBackToDashboard, t]);

  // Enforce Follow-Teacher-Screen lock on learners
  useEffect(() => {
    if (isHost || !followTeacherTab) return;
    const hostTab = controls.activeStageTab || 'mushaf';
    const resolvedTab = hostTab === 'video' && !hasLiveKitMedia ? 'mushaf' : hostTab;
    setActiveTab(resolvedTab);
  }, [isHost, followTeacherTab, controls.activeStageTab, hasLiveKitMedia]);

  useEffect(() => {
    if (isHost || !localParticipant?.localParticipant) return;
    if (!canUseMic) {
      try {
        localParticipant.localParticipant.setMicrophoneEnabled(false);
      } catch {
        // ignore
      }
    }
  }, [isHost, canUseMic, localParticipant]);

  useEffect(() => {
    if (isHost || !localParticipant?.localParticipant) return;
    if (!canUseCamera) {
      try {
        localParticipant.localParticipant.setCameraEnabled(false);
      } catch {
        // ignore
      }
    }
  }, [isHost, canUseCamera, localParticipant]);

  const selectStageTab = useCallback(
    (nextTab, optionalStyle) => {
      if (optionalStyle) {
        setLocalDisplayMode(optionalStyle);
      }
      if (!isHost && followTeacherTab) {
        if (nextTab === 'mushaf') {
          setActiveTab('mushaf');
        }
        return;
      }
      setActiveTab(nextTab);
      if (isHost) {
        updateClassroomState({
          controls: { activeStageTab: nextTab },
          ...(optionalStyle ? { mushaf: { displayMode: optionalStyle } } : {}),
        });
      }
    },
    [isHost, followTeacherTab, updateClassroomState]
  );

  // Auto-focus learners onto Live Challenges when teacher launches a round
  useEffect(() => {
    const g = classroomState?.activeGame;
    if (g?.status === 'active' && g?.roundId && g.roundId !== lastAutoSwitchedRoundRef.current) {
      lastAutoSwitchedRoundRef.current = g.roundId;
      if (!isHost) setActiveTab('games');
    }
  }, [classroomState?.activeGame, isHost]);

  // Auto-focus learners onto Smart Whiteboard when teacher teleports a verse or opens mini-boards
  useEffect(() => {
    const wb = classroomState?.whiteboard;
    if (!wb) return;
    const nextNonce = wb.teleportNonce || 0;
    const nextPerm = wb.permission || 'teacher_only';
    if (nextNonce > lastTeleportNonceRef.current) {
      lastTeleportNonceRef.current = nextNonce;
      if (!isHost) setActiveTab('whiteboard');
    }
    if (nextPerm !== lastBoardPermRef.current) {
      lastBoardPermRef.current = nextPerm;
      if (!isHost && (nextPerm === 'all_miniboards' || nextPerm === 'delegated')) {
        setActiveTab('whiteboard');
      }
    }
  }, [classroomState?.whiteboard, isHost]);

  useEffect(() => {
    const timer = setInterval(() => {
      setMountedSeconds((s) => s + 1);
      setClockNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (isHost && roomId) {
      api.patch('/api/live/sessions/' + encodeURIComponent(roomId) + '/live', { isLive: true }, { auth: true }).catch(() => {});
    }
  }, [isHost, roomId]);

  useEffect(() => {
    if (!room) return undefined;
    const handleDataReceived = (payload, participant) => {
      try {
        const message = JSON.parse(new TextDecoder().decode(payload));
        if (
          message.type === 'MUSHAF_ACTION' ||
          message.type === 'CIRCLE_ACTION' ||
          message.type === 'CLASSROOM_SYNC'
        ) {
          return;
        }
        if (message.text) {
          const check = inspectMessage(message.text);
          if (!check.isSafe) return;
          const senderIdentity = String(participant?.identity || '');
          const fromTeacher = senderIdentity.startsWith('teacher:') || senderIdentity.startsWith('admin:');
          setLiveDataChat((prev) => [
            ...prev.slice(-30),
            {
              id: message.id || `dc_${message.timestamp || Date.now()}`,
              senderId: senderIdentity.replace(/^(student|teacher|admin):/, ''),
              senderName: participant?.name || t.live.room.unknownSender,
              senderRole: fromTeacher ? 'teacher' : 'student',
              text: String(message.text).trim().slice(0, 600),
              createdAt: message.timestamp || Date.now(),
            },
          ]);
        }
      } catch {
        // ignore non-JSON payloads
      }
    };
    room.on('dataReceived', handleDataReceived);
    return () => room.off('dataReceived', handleDataReceived);
  }, [room, t]);

  const persistedChatMessages = classroomState?.chat?.messages;
  const mergedMessages = useMemo(() => {
    const persisted = Array.isArray(persistedChatMessages) ? persistedChatMessages : [];
    const seenKeys = new Set(
      persisted.map((m) => `${m.senderId}:${m.text}:${Math.floor((m.createdAt || 0) / 5000)}`)
    );
    const extras = liveDataChat.filter((dc) => {
      const k = `${dc.senderId}:${dc.text}:${Math.floor((dc.createdAt || 0) / 5000)}`;
      return !seenKeys.has(k);
    });
    return [...persisted, ...extras].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }, [persistedChatMessages, liveDataChat]);

  const unreadCount = Math.max(0, mergedMessages.length - seenMessageCount);

  useEffect(() => {
    if (showChatSheet) {
      setSeenMessageCount(mergedMessages.length);
    }
  }, [showChatSheet, mergedMessages.length]);

  const handleSendChat = useCallback(
    async (text) => {
      const saved = await sendClassroomChatMessage({ text });
      const sid = effectiveSessionContext?.sessionId || effectiveSessionContext?._id;
      if (sid && !isObserver) {
        api
          .get(`/api/chat/conversations/by-session/${encodeURIComponent(String(sid))}`, { auth: true })
          .then((convRes) => {
            if (convRes?.conversationId) {
              return api.post(
                `/api/chat/conversations/${encodeURIComponent(convRes.conversationId)}/messages`,
                { kind: 'text', text, lang: locale },
                { auth: true }
              );
            }
            return null;
          })
          .catch(() => {});
      }
      if (room && localParticipant?.localParticipant && saved) {
        const hostIdentities =
          !isHost && chatMode === 'teacher_only'
            ? participants
                .map((p) => p.identity)
                .filter((id) => id && (String(id).startsWith('teacher:') || String(id).startsWith('admin:')))
            : [];
        try {
          await localParticipant.localParticipant.publishData(
            new TextEncoder().encode(
              JSON.stringify({
                type: 'chat',
                id: saved.id,
                text: saved.text,
                timestamp: saved.createdAt,
              })
            ),
            {
              reliable: true,
              ...(hostIdentities.length > 0 ? { destinationIdentities: hostIdentities } : {}),
            }
          );
        } catch {
          // persisted via REST already
        }
      }
    },
    [sendClassroomChatMessage, effectiveSessionContext, isObserver, locale, room, localParticipant, isHost, chatMode, participants]
  );

  const handleHostQueueAction = useCallback(
    (queuePatch) => {
      if (!isHost) return;
      updateClassroomState({ circleQueue: queuePatch });
    },
    [isHost, updateClassroomState]
  );

  const handleToggleRoomLock = useCallback(
    async (nextLocked) => {
      if (!isHost) return;
      const updated = await updateClassroomState({ moderation: { roomLocked: Boolean(nextLocked) } });
      if (updated) {
        toast.info(
          nextLocked
            ? (t.live.room.roomLockedToast || 'Room locked against late entry 🔒')
            : (t.live.room.roomUnlockedToast || 'Room unlocked for joining 🔓')
        );
      }
    },
    [isHost, updateClassroomState, toast, t]
  );

  const handleMuteStudent = useCallback(
    async (studentId, nextMuted = true) => {
      if (!isHost || !studentId) return;
      try {
        await muteClassroomStudent(studentId, nextMuted);
        toast.info(
          nextMuted
            ? (t.live.room.studentMutedToast || 'Student microphone muted on server 🔇')
            : (t.live.room.studentUnmutedToast || 'Student microphone unmuted 🎙️')
        );
      } catch (err) {
        toast.error(err?.message || t.live.room.studentAudioUpdateError || 'Could not update student audio state');
      }
    },
    [isHost, muteClassroomStudent, toast, t]
  );

  const handleRemoveStudent = useCallback(
    async (studentId, restore = false) => {
      if (!isHost || !studentId) return;
      try {
        await removeClassroomStudent(studentId, restore);
        toast.info(
          restore
            ? (t.live.room.studentRestoredToast || 'Student readmitted to circle ✅')
            : (t.live.room.studentRemovedToast || 'Student removed from circle 🚫')
        );
      } catch (err) {
        toast.error(err?.message || t.live.room.studentMembershipUpdateError || 'Could not update circle membership');
      }
    },
    [isHost, removeClassroomStudent, toast, t]
  );

  const handleStudentHandToggle = useCallback(
    async (nextRaised) => {
      if (isObserver || isHost) return;
      try {
        await toggleStudentHandRaise(nextRaised);
        toast.success(
          nextRaised
            ? (t.live.room.handRaisedToast || 'Turn request registered ✋')
            : (t.live.room.handLoweredToast || 'Turn request cancelled')
        );
      } catch (err) {
        toast.error(err?.message || t.live.room.handUpdateError || 'Could not update turn request');
      }
    },
    [isObserver, isHost, toggleStudentHandRaise, toast, t]
  );

  const mushafPageForBell = classroomState?.mushaf?.page || 1;
  const mushafAyahForBell = classroomState?.mushaf?.ayahKey || '';

  const handleRingBell = useCallback(async () => {
    try {
      await ringListenerBell(mushafPageForBell, mushafAyahForBell);
      setBellSentNotice(true);
      setTimeout(() => setBellSentNotice(false), 4000);
      toast.success(t.live.room.bellNotifiedToast || 'Tutor silently notified ✅');
    } catch {
      // cooldown
    }
  }, [ringListenerBell, mushafPageForBell, mushafAyahForBell, toast, t]);

  const toggleLowDataMode = () => {
    const next = !lowDataMode;
    setLowDataMode(next);
    if (next && localParticipant?.localParticipant) {
      try {
        localParticipant.localParticipant.setCameraEnabled(false);
      } catch {
        // ignore
      }
    }
  };

  const formatElapsed = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const activeLabModal = classroomState?.tajweedLab?.activeModal || 'none';
  const isTajweedModalOpen = ['metronome', 'makharij', 'qaida'].includes(activeLabModal);
  const [learnerTajweedDismissed, setLearnerTajweedDismissed] = useState(false);
  const prevLabModalRef = useRef(activeLabModal);
  useEffect(() => {
    setLearnerTajweedDismissed((d) => nextTajweedDismissed(d, prevLabModalRef.current, activeLabModal));
    prevLabModalRef.current = activeLabModal;
  }, [activeLabModal]);
  const totalStars = classroomState?.engagement?.totalStars || 0;
  const isGameActive = classroomState?.activeGame?.status === 'active';
  const currentPageNum = classroomState?.mushaf?.page || 1;
  const currentSurahObj = useMemo(() => getSurahForPage(currentPageNum), [currentPageNum]);
  const targetMistakeStudentId = activeReciterId || primaryStudentUserId;

  const explainLockedMic = () => {
    toast.info(
      isMutedByHost
        ? (t.live.room.micMutedByHostToast || 'Your microphone was muted temporarily by the tutor 🔇')
        : micPolicy === 'reciter_only'
          ? (t.live.room.micReciterOnlyToast || 'Your microphone opens automatically when your turn begins 🎙️')
          : (t.live.room.micLockedAllToast || 'Microphones are temporarily locked by the tutor for listening 🔇')
    );
  };

  const explainLockedCamera = () => {
    toast.info(
      cameraPolicy === 'reciter_only'
        ? (t.live.room.cameraReciterOnlyToast || 'Camera is enabled for the active reciter only 🎯')
        : (t.live.room.cameraLockedAllToast || 'Cameras are currently locked by the tutor for privacy 🔒')
    );
  };

  const handlePlayQariFromCompass = useCallback(
    (repeatCount = 1) => {
      if (!isHost) return;
      const ayahKey = String(mushafAyahForBell || '');
      const parsedAyah = ayahKey.includes(':') ? Number.parseInt(ayahKey.split(':')[1], 10) || 1 : 1;
      updateClassroomState({
        mushaf: {
          qariAudio: {
            reciter: selectedReciter,
            surah: currentSurahObj.id,
            ayah: parsedAyah,
            repeat: repeatCount,
            pauseAfterEach: Boolean(pauseForStudentRepeat),
            playing: true,
          },
        },
      });
    },
    [isHost, mushafAyahForBell, updateClassroomState, selectedReciter, currentSurahObj.id, pauseForStudentRepeat]
  );

  const handleStopQariFromCompass = useCallback(() => {
    if (!isHost) return;
    updateClassroomState({
      mushaf: {
        qariAudio: {
          reciter: selectedReciter,
          surah: currentSurahObj.id,
          ayah: 1,
          repeat: 1,
          playing: false,
        },
      },
    });
  }, [isHost, updateClassroomState, selectedReciter, currentSurahObj.id]);

  const isInStreamSanctuary = activeTab === 'mushaf' && effectiveDisplayMode === 'stream';
  const isInManuscript = activeTab === 'mushaf' && effectiveDisplayMode === 'manuscript';

  return (
    <div
      className={`live-room-container ${isEmbeddedMobile ? 'is-embedded-mobile' : ''} ${
        isInManuscript ? 'is-manuscript-world' : ''
      }`}
      dir={dir}
    >
      {/* شريط المراقب الصامت لولي الأمر فقط */}
      {isObserver && (
        <div className="observer-banner">
          <div className="flex items-center gap-2 min-w-0">
            <Shield size={15} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{t.live.room.observerBanner}</span>
          </div>
          <span className="observer-badge shrink-0">
            <Eye size={12} aria-hidden="true" />
            {t.live.room.observerWatchOnly}
          </span>
        </div>
      )}

      {/* شارة تنبيه هادئة عند انقطاع المزامنة اللحظية مؤقتاً */}
      {!syncConnected && !sseConnected && mountedSeconds > 4 && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-40 px-3.5 py-1.5 rounded-full bg-[var(--wn-status-warn-bg)] border border-[var(--wn-status-warn-border)] text-[var(--wn-status-warn-text)] text-xs font-bold shadow-md flex items-center gap-2"
        >
          <RotateCcw size={13} className="animate-spin shrink-0" aria-hidden="true" />
          <span>{t.live.room.reconnectingSync || 'Automatically restoring circle sync…'}</span>
        </div>
      )}

      {/* طبقة الشارات الروحانية العائمة + نافذة الأدعية + تنبيهات المستمع اليقظ (بدون شريط علوي دائم!) */}
      <LiveEncouragementOverlay
        isTeacher={isHost}
        hideTeacherToolbar
        engagement={classroomState?.engagement}
        tajweedLabState={classroomState?.tajweedLab}
        pinnedMistakes={classroomState?.mushaf?.pinnedMistakes || []}
        onSendReaction={(reaction) =>
          updateClassroomState({
            reaction: { ...reaction, targetStudentId: targetMistakeStudentId },
          })
        }
        onRewardListener={(alertId) => updateClassroomState({ rewardListenerAlertId: alertId })}
        onClearListeners={() => updateClassroomState({ clearListenerAlerts: true })}
        onTriggerRitual={(nextRitual) => updateClassroomState({ tajweedLab: { ritualType: nextRitual } })}
        dir={dir}
      />

      {/* ═══ العالم ١: تيار الوحي الحي وقوس الحلقة الهلالي (Zero-Chrome Sanctuary) ═══ */}
      {isInStreamSanctuary && (
        <div className="wn-sanctuary-world">
          {/* قوس المحراب الهندسي في الخلفية */}
          <svg className="wn-mihrab-arch-svg" viewBox="0 0 1440 900" fill="none" aria-hidden="true">
            <path
              d="M 240 900 L 240 355 Q 240 62 720 36 Q 1200 62 1200 355 L 1200 900"
              stroke="var(--wn-gold)"
              strokeWidth="1.2"
              strokeDasharray="6 8"
              opacity="0.22"
            />
            <path
              d="M 294 900 L 294 378 Q 294 108 720 82 Q 1146 108 1146 378 L 1146 900"
              stroke="var(--wn-teal)"
              strokeWidth="0.8"
              opacity="0.16"
            />
          </svg>

          {/* همستان رقيقتان في الزاويتين فقط — بلا أي شريط علوي يقطع الشاشة! */}
          <header className="wn-whisper-header">
            <div className="wn-whisper-identity">
              {!isEmbeddedMobile && (
                <span className="wn-whisper-emblem" aria-hidden="true">و</span>
              )}
              <button
                type="button"
                disabled={!isHost && !classroomState?.mushaf?.allowIndependent}
                onClick={() => setOpenIndexNonce((n) => n + 1)}
                className="wn-whisper-surah-btn"
                title={isHost ? t.live.mushaf.surahIndexTitle : undefined}
              >
                <span>
                  {t.live.mushaf.surahPrefix} {currentSurahObj.name} • {t.live.mushaf.pageAbbr} {currentPageNum}
                </span>
                {(isHost || classroomState?.mushaf?.allowIndependent) && <span className="opacity-60">▾</span>}
              </button>
              <span className="wn-whisper-dot" aria-hidden="true" />
              <span className="wn-whisper-timer">{formatElapsed(elapsedSeconds)}</span>
              <span className="wn-whisper-stars">★ {totalStars}</span>
              {isHost && observerPresent && (
                <span
                  className="wn-whisper-pill"
                  role="status"
                  title={t.live.dock?.guardianWatchingTitle || 'A parent/guardian is silently observing the circle'}
                >
                  <Eye size={13} aria-hidden="true" />
                  <span>{t.live.dock?.guardianWatchingBadge || 'Guardian watching'}</span>
                </span>
              )}
              {isHost && roomLocked && (
                <span className="wn-whisper-pill" title={t.live.dock?.roomLockedTitle || 'Room is locked against late entry'}>
                  <Lock size={13} aria-hidden="true" />
                  <span>{t.live.dock?.lockedCameraLabel || 'Locked'}</span>
                </span>
              )}
              {!isHost && studentPointerAllowed && (
                <span className="wn-whisper-pill">{t.live.room.pointerAvailablePill || '👆 Pointer enabled'}</span>
              )}
              {!isHost && classroomState?.mushaf?.allowIndependent && (
                <span className="wn-whisper-pill">{t.live.room.freeBrowsingPill || '🔓 Free browsing'}</span>
              )}
            </div>

            <div className="wn-whisper-actions">
              {(isHost || classroomState?.mushaf?.allowIndependent) && (
                <button
                  type="button"
                  onClick={() => handleChangeDisplayMode('manuscript')}
                  className="wn-whisper-pill"
                  title={t.live.room.switchToManuscriptTitle || 'Switch to full Samarkand manuscript & marginalia'}
                >
                  <FileText size={14} aria-hidden="true" />
                  <span>{t.live.room.fullManuscriptBtn || 'Full Manuscript'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowCompassModal(true)}
                className="wn-whisper-pill is-compass"
                title={t.live.mushaf?.openCompassShortcutTitle || 'Open Circle Compass (Ctrl+K)'}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{t.live.room.circleCompassBtn || 'Circle Compass'}</span>
                {isGameActive && <span className="wn-compass-ping" aria-hidden="true" />}
                <kbd className="wn-kbd-badge hidden sm:inline" dir="ltr">⌘K</kbd>
              </button>
            </div>
          </header>

          {/* نافذة فيديو عائمة رشيقة عند تفعيل LiveKit */}
          {hasLiveKitMedia && !lowDataMode && (
            <div className="wn-floating-video-island">
              <HalaqahVideoStage
                participants={participants}
                activeReciterId={activeReciterId}
                variant="sidebar"
                dir={dir}
              />
            </div>
          )}

          {/* تيار الآية المتنفس في قلب المحراب */}
          <div className="wn-sanctuary-center">
            <SyncedMushaf
              room={room}
              localParticipant={localParticipant}
              isTeacher={isHost}
              isObserver={isObserver}
              displayMode="stream"
              onChangeDisplayMode={handleChangeDisplayMode}
              mushafState={classroomState?.mushaf}
              studentOpenMistakes={studentOpenMistakes}
              onSyncMushaf={(mushafPatch) => updateClassroomState({ mushaf: mushafPatch })}
              onPinMistake={pinStudentMistake}
              onUndoOrResolveMistake={undoOrResolveMistake}
              onRingListenerBell={ringListenerBell}
              onOpenTajweedLab={() => updateClassroomState({ tajweedLab: { activeModal: 'makharij' } })}
              onTeleportToWhiteboard={(textToBoard) => {
                updateClassroomState({
                  whiteboard: {
                    mode: 'ayah',
                    ayahText: textToBoard,
                    stripTashkeel: false,
                    syllableMode: true,
                    clearMainBoard: true,
                    teleport: true,
                  },
                  controls: { activeStageTab: 'whiteboard' },
                });
                setActiveTab('whiteboard');
              }}
              onStudentPointWord={submitStudentPointer}
              allowHandRaise={allowHandRaise}
              studentPointerAllowed={studentPointerAllowed}
              onPageDataReady={setCurrentPageData}
              compactChrome={isEmbeddedMobile}
              hasLiveKitMedia={hasLiveKitMedia}
              openIndexNonce={openIndexNonce}
              selectedReciter={selectedReciter}
              onSelectedReciterChange={setSelectedReciter}
              onAudioStateChange={setIsQariPlaying}
              mushafFontScale={mushafFontScale}
              learnerSurfaceTone={learnerSurfaceTone}
              qariVolume={qariVolume}
              pauseForStudentRepeat={pauseForStudentRepeat}
            />
          </div>

          {/* قوس الحلقة الهلالي في أسفل المحراب */}
          <CrescentHalaqahDock
            isHost={isHost}
            isObserver={isObserver}
            hasLiveKitMedia={hasLiveKitMedia}
            currentUserId={cleanUserId}
            participantName={participantName}
            teacherName={effectiveSessionContext?.teacherName || t.live.room.roleTeacher}
            rosterStudents={effectiveSessionContext?.roster || []}
            participants={participants}
            circleQueue={circleQueue}
            canUseMic={canUseMic}
            canUseCamera={canUseCamera}
            micPolicy={micPolicy}
            cameraPolicy={cameraPolicy}
            allowHandRaise={allowHandRaise}
            observerPresent={observerPresent}
            roomLocked={roomLocked}
            mutedStudentIds={moderation.mutedStudentIds || []}
            unreadCount={unreadCount}
            bellSentNotice={bellSentNotice}
            isEmbeddedMobile={isEmbeddedMobile}
            onHostQueueAction={handleHostQueueAction}
            onMuteStudent={handleMuteStudent}
            onToggleHandRaise={handleStudentHandToggle}
            onRingListenerBell={handleRingBell}
            onOpenChat={() => setShowChatSheet(true)}
            onOpenPermissions={() => setShowPermissionsModal(true)}
            onExplainLockedMic={explainLockedMic}
            onExplainLockedCamera={explainLockedCamera}
            onEndOrLeave={!isEmbeddedMobile ? (isHost ? handleHostEndRoom : handleLearnerLeave) : null}
            dir={dir}
          />
        </div>
      )}

      {/* ═══ العالم ٢: مخطوط سمرقند الحي والحاشية المذهّبة (Full-Bleed Manuscript) ═══ */}
      {isInManuscript && (
        <div className="wn-manuscript-world">
          <SyncedMushaf
            room={room}
            localParticipant={localParticipant}
            isTeacher={isHost}
            isObserver={isObserver}
            displayMode="manuscript"
            onChangeDisplayMode={
              isHost || classroomState?.mushaf?.allowIndependent ? handleChangeDisplayMode : null
            }
            mushafState={classroomState?.mushaf}
            studentOpenMistakes={studentOpenMistakes}
            onSyncMushaf={(mushafPatch) => updateClassroomState({ mushaf: mushafPatch })}
            onPinMistake={pinStudentMistake}
            onUndoOrResolveMistake={undoOrResolveMistake}
            onRingListenerBell={ringListenerBell}
            onOpenTajweedLab={() => updateClassroomState({ tajweedLab: { activeModal: 'makharij' } })}
            onTeleportToWhiteboard={(textToBoard) => {
              updateClassroomState({
                whiteboard: {
                  mode: 'ayah',
                  ayahText: textToBoard,
                  stripTashkeel: false,
                  syllableMode: true,
                  clearMainBoard: true,
                  teleport: true,
                },
                controls: { activeStageTab: 'whiteboard' },
              });
              setActiveTab('whiteboard');
            }}
            onStudentPointWord={submitStudentPointer}
            allowHandRaise={allowHandRaise}
            studentPointerAllowed={studentPointerAllowed}
            onPageDataReady={setCurrentPageData}
            compactChrome={isEmbeddedMobile}
            currentUserId={cleanUserId}
            participantName={participantName}
            teacherName={effectiveSessionContext?.teacherName || t.live.room.roleTeacher}
            rosterStudents={effectiveSessionContext?.roster || []}
            circleQueue={circleQueue}
            totalStars={totalStars}
            unreadCount={unreadCount}
            hasLiveKitMedia={hasLiveKitMedia}
            canUseMic={canUseMic}
            onExplainLockedMic={explainLockedMic}
            onHostQueueAction={handleHostQueueAction}
            onToggleHandRaise={handleStudentHandToggle}
            onSelectStageTab={(tab) => selectStageTab(tab)}
            onOpenChat={() => setShowChatSheet(true)}
            onOpenCompass={() => setShowCompassModal(true)}
            onEndOrLeave={!isEmbeddedMobile ? (isHost ? handleHostEndRoom : handleLearnerLeave) : null}
            openIndexNonce={openIndexNonce}
            selectedReciter={selectedReciter}
            onSelectedReciterChange={setSelectedReciter}
            onAudioStateChange={setIsQariPlaying}
            mushafFontScale={mushafFontScale}
            learnerSurfaceTone={learnerSurfaceTone}
            qariVolume={qariVolume}
            pauseForStudentRepeat={pauseForStudentRepeat}
          />
        </div>
      )}

      {/* ═══ المراحل التفاعلية المساندة (السبورة الذكية / ساحة التحديات / الأدوار / الفيديو) ═══ */}
      {activeTab !== 'mushaf' && (
        <div className="wn-substage-shell">
          <header className="wn-substage-bar">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => selectStageTab('mushaf')}
                className="wn-whisper-pill is-compass"
              >
                {isRTL ? <ArrowRight size={14} aria-hidden="true" /> : <ArrowLeft size={14} aria-hidden="true" />}
                <span>{t.live.room.backToSanctuaryBtn || 'Return to Mushaf Sanctuary'}</span>
              </button>
              <span className="text-xs sm:text-sm font-bold text-[var(--wn-text-inverse)] truncate">
                {activeTab === 'whiteboard'
                  ? t.live.room.whiteboardTab
                  : activeTab === 'games'
                    ? t.live.room.gamesTab
                    : activeTab === 'circle'
                      ? t.live.room.circleTab
                      : t.live.room.videoTab}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isHost && observerPresent && (
                <span
                  className="wn-whisper-pill"
                  role="status"
                  title={t.live.dock?.guardianWatchingTitle || 'A parent/guardian is silently observing the circle'}
                >
                  <Eye size={13} aria-hidden="true" />
                  <span className="hidden sm:inline">{t.live.dock?.guardianWatchingBadge || 'Guardian watching'}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowChatSheet(true)}
                className="wn-whisper-pill relative"
              >
                <MessageSquare size={14} aria-hidden="true" />
                <span className="hidden sm:inline">{t.live.dock?.circleChatLabel || t.live.chat}</span>
                {unreadCount > 0 && <span className="header-unread-badge">{unreadCount}</span>}
              </button>

              <button
                type="button"
                onClick={() => setShowCompassModal(true)}
                className="wn-whisper-pill is-compass"
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{t.live.mushaf?.compassShortBtn || 'Compass'}</span>
              </button>

              {!isEmbeddedMobile && !isObserver && (
                <button
                  type="button"
                  disabled={endingRoom}
                  onClick={isHost ? handleHostEndRoom : handleLearnerLeave}
                  className="wn-whisper-pill is-leave"
                >
                  {isHost ? <CheckCircle2 size={14} aria-hidden="true" /> : <PhoneOff size={14} aria-hidden="true" />}
                  <span className="hidden sm:inline">
                    {isHost ? (t.live.dock?.endSessionBtn || t.live.endAndEvaluate) : t.live.leave}
                  </span>
                </button>
              )}
            </div>
          </header>

          <div className="wn-substage-body">
            {activeTab === 'whiteboard' && (
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-sm font-bold text-[var(--wn-text-secondary)]">
                    {t.live.room.openingWhiteboard || 'Opening Smart Whiteboard…'}
                  </div>
                }
              >
                <SmartQuranWhiteboard
                  isTeacher={isHost}
                  isObserver={isObserver}
                  currentUserId={cleanUserId}
                  rosterStudents={effectiveSessionContext?.roster || []}
                  whiteboardState={classroomState?.whiteboard}
                  onHostUpdateWhiteboard={(wbPatch) => updateClassroomState({ whiteboard: wbPatch })}
                  onStudentWhiteboardAction={submitWhiteboardStudentAction}
                  dir={dir}
                />
              </Suspense>
            )}

            {activeTab === 'games' && (
              <LiveQuranGameArena
                isTeacher={isHost}
                isObserver={isObserver}
                currentUserId={cleanUserId}
                activeGame={classroomState?.activeGame}
                engagement={classroomState?.engagement}
                currentPageData={currentPageData}
                onLaunchGame={(gamePayload) => updateClassroomState({ activeGame: gamePayload })}
                onRevealGame={() => updateClassroomState({ activeGame: { status: 'revealed' } })}
                onResetGame={() => updateClassroomState({ activeGame: { status: 'idle' } })}
                onSubmitAnswer={submitGameAnswer}
                dir={dir}
              />
            )}

            {activeTab === 'circle' && (
              <div className="w-full h-full p-3 flex flex-col overflow-y-auto min-h-0 bg-[var(--wn-bg)]">
                <CircleTurnManager
                  participants={participants}
                  isTeacher={isHost}
                  isObserver={isObserver}
                  currentUserId={cleanUserId}
                  currentUserName={participantName}
                  rosterStudents={effectiveSessionContext?.roster || []}
                  circleQueue={circleQueue}
                  micPolicy={micPolicy}
                  allowHandRaise={allowHandRaise}
                  roomLocked={roomLocked}
                  mutedStudentIds={moderation.mutedStudentIds || []}
                  removedStudentIds={moderation.removedStudentIds || []}
                  onHostQueueAction={handleHostQueueAction}
                  onToggleHandRaise={handleStudentHandToggle}
                  onToggleRoomLock={handleToggleRoomLock}
                  onMuteStudent={handleMuteStudent}
                  onRemoveStudent={handleRemoveStudent}
                  onLockMicsToReciter={() =>
                    updateClassroomState({
                      controls: {
                        micPolicy: micPolicy === 'reciter_only' ? 'open' : 'reciter_only',
                        cameraPolicy: micPolicy === 'reciter_only' ? cameraPolicy : 'reciter_only',
                      },
                    })
                  }
                />
              </div>
            )}

            {hasLiveKitMedia && activeTab === 'video' && (
              <HalaqahVideoStage
                participants={participants}
                activeReciterId={activeReciterId}
                variant="full"
                dir={dir}
              />
            )}
          </div>
        </div>
      )}

      {hasLiveKitMedia && <RoomAudioRenderer />}

      {/* درج همس ومحادثة الحلقة */}
      <ClassroomChatDrawer
        isOpen={showChatSheet}
        onClose={() => setShowChatSheet(false)}
        mode="sheet"
        isHost={isHost}
        isObserver={isObserver}
        currentUserId={cleanUserId}
        chatMode={chatMode}
        pinnedNotice={classroomState?.chat?.pinnedNotice || ''}
        messages={mergedMessages}
        onSendMessage={handleSendChat}
        onUpdatePinnedNotice={(txt) => updateClassroomState({ chat: { pinnedNotice: txt } })}
        locale={locale}
        dir={dir}
        t={t}
      />

      {/* بوصلة الحلقة الذكية (⌘K) */}
      <ClassroomCompassModal
        isOpen={showCompassModal}
        onClose={() => setShowCompassModal(false)}
        isHost={isHost}
        isObserver={isObserver}
        hasLiveKitMedia={hasLiveKitMedia}
        activeTab={activeTab}
        displayMode={effectiveDisplayMode}
        hifzVeilMode={classroomState?.mushaf?.hifzVeilMode || 'none'}
        allowIndependent={Boolean(classroomState?.mushaf?.allowIndependent)}
        lowDataMode={lowDataMode}
        selectedReciter={selectedReciter}
        isAudioPlaying={isQariPlaying}
        pauseForStudentRepeat={pauseForStudentRepeat}
        currentAyahLabel={`${t.live.mushaf.surahPrefix} ${currentSurahObj.name}`}
        waitingCount={waitingQueue.length}
        isGameActive={isGameActive}
        onSelectStageAndStyle={(nextTab, nextStyle) => selectStageTab(nextTab, nextStyle)}
        onChangeVeilMode={(mode) => updateClassroomState({ mushaf: { hifzVeilMode: mode, peekWordKey: '' } })}
        onToggleIndependent={() =>
          updateClassroomState({
            mushaf: {
              allowIndependent: !classroomState?.mushaf?.allowIndependent,
              page: currentPageNum,
            },
          })
        }
        onChangeReciter={setSelectedReciter}
        onPlayQari={handlePlayQariFromCompass}
        onStopQari={handleStopQariFromCompass}
        onToggleRepeatPause={() => setPauseForStudentRepeat((v) => !v)}
        onOpenSurahIndex={() => setOpenIndexNonce((n) => n + 1)}
        onOpenTajweedLab={() => updateClassroomState({ tajweedLab: { activeModal: 'makharij' } })}
        onOpenPermissions={() => setShowPermissionsModal(true)}
        onSendReaction={(reaction) =>
          updateClassroomState({
            reaction: { ...reaction, targetStudentId: targetMistakeStudentId },
          })
        }
        onTriggerRitual={(nextRitual) => updateClassroomState({ tajweedLab: { ritualType: nextRitual } })}
        onToggleLowData={toggleLowDataMode}
        mushafFontScale={mushafFontScale}
        learnerSurfaceTone={learnerSurfaceTone}
        qariVolume={qariVolume}
        onChangeFontScale={setMushafFontScale}
        onChangeSurfaceTone={setLearnerSurfaceTone}
        onChangeQariVolume={setQariVolume}
        onEndOrLeave={!isEmbeddedMobile ? (isHost ? handleHostEndRoom : handleLearnerLeave) : null}
        dir={dir}
      />

      {/* مختبر التجويد ومخارج الحروف */}
      <TajweedMakharijModal
        isOpen={resolveTajweedVisibility({
          isHost,
          serverOpen: isTajweedModalOpen,
          dismissed: learnerTajweedDismissed,
        })}
        onClose={() => {
          if (isHost) {
            updateClassroomState({ tajweedLab: { activeModal: 'none' } });
          } else {
            setLearnerTajweedDismissed(true);
          }
        }}
        isTeacher={isHost}
        tajweedLabState={classroomState?.tajweedLab}
        onUpdateLab={(labPatch) => updateClassroomState({ tajweedLab: labPatch })}
        dir={dir}
      />

      {isHost && (
        <TeacherPermissionsModal
          isOpen={showPermissionsModal}
          onClose={() => setShowPermissionsModal(false)}
          controls={controls}
          moderation={moderation}
          rosterStudents={effectiveSessionContext?.roster || []}
          participants={participants}
          onUpdateControls={(ctrlPatch) => updateClassroomState({ controls: ctrlPatch })}
          onToggleRoomLock={handleToggleRoomLock}
          onMuteStudent={handleMuteStudent}
          onRemoveStudent={handleRemoveStudent}
          dir={dir}
        />
      )}
    </div>
  );
}

function LiveKitConnectedStage(props) {
  const participants = useParticipants();
  const room = useRoomContext();
  const localParticipant = useLocalParticipant();
  return (
    <ClassroomStageCore
      {...props}
      room={room}
      localParticipant={localParticipant}
      participants={participants}
      hasLiveKitMedia
    />
  );
}

export default function LiveRoom() {
  const { roomId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { locale, dir, isRTL, t } = useI18n();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();

  const isEmbeddedMobile =
    searchParams.get('embed') === 'mobile' ||
    (typeof window !== 'undefined' && Boolean(window.ReactNativeWebView));
  const asStudent = String(searchParams.get('asStudent') || '').trim();

  const [token, setToken] = useState(null);
  const [resolvedRoomId, setResolvedRoomId] = useState(roomId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [sessionContext, setSessionContext] = useState(null);
  const [serverPermissions, setServerPermissions] = useState(null);
  const [initialClassroomState, setInitialClassroomState] = useState(null);
  const [resolvedServerUrl, setResolvedServerUrl] = useState('');
  const [standalonePreview, setStandalonePreview] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [endedForLearnerContext, setEndedForLearnerContext] = useState(null);
  const studentVoluntaryLeaveRef = useRef(false);
  const postedNativeEndRef = useRef(false);
  const toast = useToast();

  const role = serverPermissions?.role || user?.role || '';
  const isHost = serverPermissions?.isHost ?? (role === 'teacher' || role === 'admin');
  const isObserver = serverPermissions?.isObserver ?? (role === 'guardian' || role === 'supervisor');
  const isChildParticipant = serverPermissions?.isChildParticipant === true;
  const participantName = isChildParticipant
    ? (serverPermissions?.childName || serverPermissions?.displayName || t.live.room.roleStudent)
    : (user?.name
      || user?.email
      || (isObserver ? t.live.room.roleObserver : isHost ? t.live.room.roleTeacher : t.live.room.roleStudent));

  const navigateAfterLearnerExit = useCallback(
    (ctx) => {
      if (isChildParticipant) {
        navigate(
          localizedPath(`/guardian/dashboard?child=${encodeURIComponent(asStudent)}`, locale),
          { replace: true }
        );
        return;
      }
      const targetCtx = ctx || sessionContext;
      if (role === 'student' && targetCtx?.sessionType === 'trial' && targetCtx?.sessionId) {
        navigate(
          localizedPath(
            `/student/dashboard?tab=trials&postTrial=${encodeURIComponent(targetCtx.sessionId)}`,
            locale
          ),
          { replace: true }
        );
        return;
      }
      if (role === 'student') {
        navigate(localizedPath('/student/dashboard?tab=sessions', locale), { replace: true });
        return;
      }
      navigate(dashboardPathForRole(role, locale), { replace: true });
    },
    [sessionContext, role, navigate, locale, isChildParticipant, asStudent]
  );

  const handleRemoteSessionEnded = useCallback(
    (ctx) => {
      const mergedCtx = ctx || sessionContext || {};
      if (isChildParticipant) {
        toast.success(t.live.room.sessionEndedBanner);
        navigate(
          localizedPath(`/guardian/dashboard?child=${encodeURIComponent(asStudent)}`, locale),
          { replace: true }
        );
        return;
      }
      if (isObserver) {
        toast.success(t.live.room.sessionEndedBanner);
        navigate(dashboardPathForRole(role, locale), { replace: true });
        return;
      }
      if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
        if (!postedNativeEndRef.current) {
          postedNativeEndRef.current = true;
          try {
            window.ReactNativeWebView.postMessage(
              JSON.stringify({
                type: 'WWN_SESSION_ENDED',
                sessionContext: mergedCtx,
              })
            );
          } catch {
            setEndedForLearnerContext(mergedCtx);
          }
        }
        return;
      }
      setEndedForLearnerContext(mergedCtx);
    },
    [sessionContext, isObserver, toast, t, navigate, role, locale, isChildParticipant, asStudent]
  );

  useEffect(() => {
    if (authLoading) return undefined;

    if (!isAuthenticated) {
      navigate(localizedPath('/login', locale), { replace: true });
      return undefined;
    }

    let cancelled = false;
    const fetchToken = async () => {
      try {
        setLoading(true);
        setError(null);

        const result = await fetchRoomBootstrapDeduped(roomId, participantName, retryNonce, asStudent);
        if (cancelled) return;

        if (result.ok) {
          const data = result.data;
          setToken(data.token);
          if (data.roomId) setResolvedRoomId(data.roomId);
          if (data.permissions) setServerPermissions(data.permissions);
          if (data.sessionContext) setSessionContext(data.sessionContext);
          if (data.classroomState) setInitialClassroomState(data.classroomState);
          if (data.serverUrl) setResolvedServerUrl(data.serverUrl);
          return;
        }

        const { err, fallbackState } = result;
        if (fallbackState) {
          if (fallbackState.roomId) setResolvedRoomId(fallbackState.roomId);
          if (fallbackState.permissions) setServerPermissions(fallbackState.permissions);
          if (fallbackState.sessionContext) setSessionContext(fallbackState.sessionContext);
          if (fallbackState.classroomState) setInitialClassroomState(fallbackState.classroomState);
          if (fallbackState.sessionEnded || fallbackState.classroomState?.controls?.sessionEnded) {
            if (fallbackState.permissions?.role === 'student') {
              const endedCtx = {
                ...(fallbackState.sessionContext || {}),
                classroomStateSnapshot: fallbackState.classroomState || null,
              };
              if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
                try {
                  window.ReactNativeWebView.postMessage(
                    JSON.stringify({ type: 'WWN_SESSION_ENDED', sessionContext: endedCtx })
                  );
                } catch {
                  setEndedForLearnerContext(endedCtx);
                }
              } else {
                setEndedForLearnerContext(endedCtx);
              }
              return;
            }
          }
          if (err?.status === 503) {
            setStandalonePreview(true);
            return;
          }
        }
        setError(err?.message || t.live.room.tokenError);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    if (roomId) fetchToken();
    return () => {
      cancelled = true;
    };
  }, [roomId, participantName, authLoading, isAuthenticated, navigate, locale, retryNonce, t, asStudent]);

  if (endedForLearnerContext) {
    return (
      <div className="min-h-screen bg-[var(--wn-bg)] flex items-center justify-center">
        <PostSessionRatingModal
          sessionContext={endedForLearnerContext}
          onComplete={() => navigateAfterLearnerExit(endedForLearnerContext)}
          onSkip={() => navigateAfterLearnerExit(endedForLearnerContext)}
        />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="live-room-loading" dir={dir} role="status" aria-live="polite">
        <BrandLogo size={64} variant="light" />
        <div className="spinner spinner-lg" />
        <p>{t.live.room.connectingRoom}</p>
      </div>
    );
  }

  const handleEndAndEvaluate = async (opts = {}) => {
    const activeRoom = resolvedRoomId || roomId;
    if (isHost && activeRoom && !opts?.alreadyEndedOnServer) {
      await api
        .post('/api/live/sessions/' + encodeURIComponent(activeRoom) + '/end', {}, { auth: true })
        .catch(() =>
          api
            .patch(
              '/api/live/sessions/' + encodeURIComponent(activeRoom) + '/live',
              { isLive: false, endSession: true },
              { auth: true }
            )
            .catch(() => {})
        );
    }
    if (role === 'teacher' && sessionContext?.sessionId) {
      navigate(
        localizedPath(
          `/teacher/dashboard?tab=sessions&evaluate=${encodeURIComponent(sessionContext.sessionId)}`,
          locale
        )
      );
      return;
    }
    navigate(dashboardPathForRole(role, locale));
  };

  if (standalonePreview) {
    return (
      <ClassroomStageCore
        isHost={isHost}
        isObserver={isObserver}
        currentUserId={user?.id || user?._id || ''}
        participantName={participantName}
        roomId={resolvedRoomId || roomId}
        sessionContext={sessionContext}
        initialServerState={initialClassroomState}
        onEndAndEvaluate={isHost ? handleEndAndEvaluate : null}
        onRemoteSessionEnded={handleRemoteSessionEnded}
        onBackToDashboard={() => navigate(dashboardPathForRole(role, locale))}
        hasLiveKitMedia={false}
        isEmbeddedMobile={isEmbeddedMobile}
        asStudent={asStudent}
      />
    );
  }

  if (error) {
    return (
      <div className="live-room-error" dir={dir}>
        <BrandLogo size={64} variant="light" />
        <h2>{t.live.error}</h2>
        <p>{error}</p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-4">
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw size={18} aria-hidden="true" />
            <span>{t.live.room.retry}</span>
          </button>
          <button type="button" onClick={() => setStandalonePreview(true)} className="btn-premium min-h-[44px]">
            <BookOpen size={18} aria-hidden="true" />
            <span>{t.live.room.openSmartClassroom}</span>
          </button>
          {!isEmbeddedMobile && (
            <button
              type="button"
              onClick={() => navigate(dashboardPathForRole(role, locale))}
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-white/20 text-white font-semibold hover:bg-white/10 inline-flex items-center gap-2 cursor-pointer"
            >
              {isRTL ? <ArrowRight size={18} aria-hidden="true" /> : <ArrowLeft size={18} aria-hidden="true" />}
              <span>{t.live.room.backToDashboard}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!token) {
    return null;
  }

  const serverUrl =
    resolvedServerUrl || import.meta.env.VITE_LIVEKIT_URL || 'wss://your-livekit-server.livekit.cloud';

  const handleLiveKitDisconnected = async () => {
    if (isHost) {
      navigate(dashboardPathForRole(role, locale));
      return;
    }
    if (studentVoluntaryLeaveRef.current) {
      navigateAfterLearnerExit(sessionContext);
      return;
    }
    try {
      const activeRoom = resolvedRoomId || roomId;
      const st = await api.get('/api/live/sessions/' + encodeURIComponent(activeRoom) + '/state' + (asStudent ? `?asStudent=${encodeURIComponent(asStudent)}` : ''), { auth: true });
      if (st?.sessionEnded || st?.classroomState?.controls?.sessionEnded) {
        handleRemoteSessionEnded(st.sessionContext || sessionContext);
        return;
      }
    } catch {
      // ignore
    }
    navigateAfterLearnerExit(sessionContext);
  };

  return (
    <LiveKitRoom
      video={false}
      audio={!isObserver}
      token={token}
      serverUrl={serverUrl}
      data-lk-theme="default"
      className="wn-lk-room-root"
      onDisconnected={handleLiveKitDisconnected}
    >
      <LiveKitConnectedStage
        isHost={isHost}
        isObserver={isObserver}
        currentUserId={user?.id || user?._id || ''}
        participantName={participantName}
        roomId={resolvedRoomId || roomId}
        sessionContext={sessionContext}
        initialServerState={initialClassroomState}
        onEndAndEvaluate={isHost ? handleEndAndEvaluate : null}
        onStudentVoluntaryLeave={() => {
          studentVoluntaryLeaveRef.current = true;
        }}
        onBackToDashboard={() => navigateAfterLearnerExit(sessionContext)}
        onRemoteSessionEnded={handleRemoteSessionEnded}
        isEmbeddedMobile={isEmbeddedMobile}
        asStudent={asStudent}
      />
    </LiveKitRoom>
  );
}
