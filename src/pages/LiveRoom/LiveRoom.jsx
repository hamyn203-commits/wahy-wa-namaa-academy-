import { useState, useEffect, useCallback, useRef, useMemo, lazy, Suspense } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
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
  RotateCcw,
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
import { resolveQariTarget } from '../../components/classroom/classroomQuranContent';
import { nextMicPolicyControls } from '../../components/classroom/micPolicy';
import LiveEncouragementOverlay from '../../components/classroom/LiveEncouragementOverlay';
import PostSessionRatingModal from '../../components/classroom/PostSessionRatingModal';
import HalaqahVideoStage from '../../components/classroom/HalaqahVideoStage';
import ClassroomChatDrawer from '../../components/classroom/ClassroomChatDrawer';
import ClassroomCompassModal from '../../components/classroom/ClassroomCompassModal';
import CrescentHalaqahDock from '../../components/classroom/CrescentHalaqahDock';
import useClassroomSync from '../../components/classroom/useClassroomSync';
import { resolveClientRoomProfile } from '../../components/classroom/roomProfile';
import { collectOnlineUserIds } from '../../components/classroom/classroomPresence';
import { inspectMessage } from '../../components/classroom/ChatSafetyFilter';
import { resolveTajweedVisibility, nextTajweedDismissed } from '../../components/classroom/tajweedDismiss.js';
import {
  classroomActionErrorMessage,
  normalizeClassroomActionError,
} from '../../components/classroom/classroomActionError';
import FamilySharedDeviceBar from './FamilySharedDeviceBar';
import {
  buildGuardianDashboardPath,
  resolveActiveChildId,
  selectExitChildId,
} from './activeChildContext.js';
import ClassroomWorkflowBar from './ClassroomWorkflowBar';
import ClassroomActionDrawer from './ClassroomActionDrawer';
import {
  TrainingRoomControlBar,
  TrainingRoomJoinGate,
  TrainingRoomWrapUpScreen,
} from '../../components/classroom/TrainingRoomControlBar';

const SmartQuranWhiteboard = lazy(() => import('../../components/classroom/SmartQuranWhiteboard'));
const CircleTurnManager = lazy(() => import('../../components/classroom/CircleTurnManager'));
const LiveQuranGameArena = lazy(() => import('../../components/classroom/LiveQuranGameArena'));
const TajweedMakharijModal = lazy(() => import('../../components/classroom/TajweedMakharijModal'));
const TeacherPermissionsModal = lazy(() => import('../../components/classroom/TeacherPermissionsModal'));
const InRoomHarvestCard = lazy(() => import('./InRoomHarvestCard'));

function postMobileHaptic(style = 'light') {
  if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'WWN_HAPTIC', style }));
    } catch {
      // ignore WebView bridge failure
    }
  }
}

const inflightRoomTokenRequests = new Map();

function fetchRoomBootstrapDeduped(
  roomId,
  participantName,
  retryNonce,
  asStudent = '',
  sharedStudentIds = [],
  inviteToken = '',
  authTokenOverride = ''
) {
  const cleanShared = Array.isArray(sharedStudentIds)
    ? sharedStudentIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const cleanInvite = String(inviteToken || '').trim();
  const cleanAuthOverride = String(authTokenOverride || '').trim();
  const scopeKey = cleanShared.length >= 2 ? `shared:${cleanShared.join(',')}` : (asStudent || 'self');
  const key = `${roomId}::${retryNonce}::${scopeKey}::${cleanInvite ? 'inv' : ''}::${cleanAuthOverride ? 'tkt' : ''}`;
  if (inflightRoomTokenRequests.has(key)) {
    return inflightRoomTokenRequests.get(key);
  }
  const params = new URLSearchParams();
  if (cleanShared.length >= 2) {
    params.set('asStudents', cleanShared.join(','));
    params.set('asStudent', cleanShared[0]);
  } else if (asStudent) {
    params.set('asStudent', asStudent);
  }
  if (cleanInvite) params.set('invite', cleanInvite);
  const childQuery = params.toString() ? `?${params.toString()}` : '';
  const extraHeaders = {};
  if (cleanInvite) extraHeaders['X-Room-Invite'] = cleanInvite;
  if (cleanAuthOverride) extraHeaders.Authorization = `Bearer ${cleanAuthOverride}`;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 20000) : null;
  const reqOpts = {
    auth: !cleanAuthOverride,
    ...(Object.keys(extraHeaders).length > 0 ? { headers: extraHeaders } : {}),
    ...(controller ? { signal: controller.signal } : {}),
  };
  const promise = api
    .post('/api/live/token', {
      roomName: roomId,
      participantName,
      ...(cleanInvite ? { invite: cleanInvite } : {}),
      ...(cleanShared.length >= 2
        ? { mode: 'child_participant', studentIds: cleanShared }
        : asStudent
          ? { mode: 'child_participant', studentId: asStudent }
          : {}),
    }, reqOpts)
    .then((data) => ({ ok: true, data }))
    .catch(async (err) => {
      try {
        const fallbackState = await api.get(
          '/api/live/sessions/' + encodeURIComponent(roomId) + '/state' + childQuery,
          reqOpts
        );
        return { ok: false, err, fallbackState };
      } catch {
        return { ok: false, err, fallbackState: null };
      }
    })
    .finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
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
  isChildParticipant = false,
  isChildExperience = false,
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
  asStudentId = '',
  asStudentsIds = [],
  sharedChildren = [],
  activeChildId = '',
  onSelectActiveChild = null,
  initialPermissions = null,
  inviteToken = '',
  authTokenOverride = '',
}) {
  const { locale, dir, isRTL, t } = useI18n();
  const toast = useToast();

  const [studentPreviewMode, setStudentPreviewMode] = useState(false);
  const [assigningPracticeHost, setAssigningPracticeHost] = useState(false);
  const [confirmEndTraining, setConfirmEndTraining] = useState(false);
  const [activeInviteToken, setActiveInviteToken] = useState(() => inviteToken || '');
  const [rotatingInvite, setRotatingInvite] = useState(false);
  const [activeTab, setActiveTab] = useState('mushaf');
  const [localDisplayMode, setLocalDisplayMode] = useState(
    () => initialServerState?.mushaf?.displayMode || 'stream'
  );
  const [lowDataMode, setLowDataMode] = useState(false);
  const [poorConnection, setPoorConnection] = useState(false);
  const [videoPipCollapsed, setVideoPipCollapsed] = useState(false);
  const [activeMenu, setActiveMenu] = useState('');
  const [showHarvestCard, setShowHarvestCard] = useState(false);
  const [hasOpenedHarvestCard, setHasOpenedHarvestCard] = useState(false);
  const openHarvestCard = useCallback(() => {
    setHasOpenedHarvestCard(true);
    setShowHarvestCard(true);
  }, []);
  const [resumeDismissed, setResumeDismissed] = useState(false);
  const [externalJumpNonce, setExternalJumpNonce] = useState(0);
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [showCompassModal, setShowCompassModal] = useState(false);
  const [currentPageData, setCurrentPageData] = useState(null);
  const visibleMushafAyahRef = useRef(null);
  const handleVisibleMushafAyahChange = useCallback((ayah) => {
    visibleMushafAyahRef.current = ayah;
  }, []);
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
  const endingRoomRef = useRef(false);

  const lastAutoSwitchedRoundRef = useRef('');
  const lastAutoReciterChildRef = useRef('');
  const lastTeleportNonceRef = useRef(initialServerState?.whiteboard?.teleportNonce || 0);
  const lastBoardPermRef = useRef(initialServerState?.whiteboard?.permission || 'teacher_only');
  const roomLabels = useMemo(() => t.live?.room || {}, [t]);
  const [hostActionNotice, setHostActionNotice] = useState(null);
  const hostActionSeqRef = useRef(0);
  const runHostMutationRef = useRef(null);

  const runHostMutation = useCallback(
    async (mutate, options = {}) => {
      const seq = ++hostActionSeqRef.current;
      setHostActionNotice({
        seq,
        pending: true,
        message: options.pendingMessage || roomLabels.actionSending || 'Saving…',
      });
      const reportFailure = (error) => {
        const info = normalizeClassroomActionError(error, 'Could not save the change.');
        const message = classroomActionErrorMessage(
          info,
          roomLabels,
          roomLabels.actionFailed || 'Could not save the change.'
        );
        // Conflicts and ambiguous network failures must not auto-replay relative
        // operations (next turn, launch round, append, ...) against unknown state.
        const canAutoRetry = info.autoRetryable !== false && !info.statusUnknown;
        const retry = canAutoRetry ? () => runHostMutationRef.current?.(mutate, options) : null;
        setHostActionNotice({ seq, pending: false, message, error: info, retry });
        toast.error(
          message,
          retry
            ? {
                action: { label: t.common?.retry || roomLabels.retry || 'Retry', onClick: retry },
                duration: 12000,
              }
            : undefined
        );
        return { ok: false, error: info, retry };
      };
      try {
        const raw = await mutate();
        const result = raw && typeof raw === 'object' && 'ok' in raw ? raw : { ok: true };
        if (!result.ok) return reportFailure(result.error || {});
        setHostActionNotice((current) => (current && current.seq === seq ? null : current));
        return result;
      } catch (error) {
        return reportFailure(error);
      }
    },
    [roomLabels, toast, t]
  );

  useEffect(() => {
    runHostMutationRef.current = runHostMutation;
  }, [runHostMutation]);

  const resolvedAsStudentId = String(activeChildId || asStudentId || asStudent || '').trim();
  const cleanUserId = useMemo(
    () => String(currentUserId || resolvedAsStudentId || '').replace(/^student:/, ''),
    [currentUserId, resolvedAsStudentId]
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

  const [livePermsState, setLivePermsState] = useState(() => initialPermissions || null);
  const effectivePerms = livePermsState || initialPermissions;
  const isTrainingRoom = Boolean(
    effectivePerms?.isTrainingRoom
    || sessionContext?.isTrainingRoom
    || sessionContext?.kind === 'teacher_training'
  );
  const canManageRoom = effectivePerms?.isHost !== undefined ? Boolean(effectivePerms.isHost) : Boolean(isHost);
  const isSuperHost = Boolean(effectivePerms?.isSuperHost);
  const isPracticeHost = Boolean(effectivePerms?.isPracticeHost);
  const canEndRoom = isTrainingRoom ? isSuperHost : canManageRoom;
  const uiIsHost = canManageRoom && !studentPreviewMode;
  const canActAsLearner = !isObserver && (!canManageRoom || (isTrainingRoom && studentPreviewMode));

  const {
    classroomState,
    sessionEnded,
    removedFromRoom,
    syncedSessionContext,
    syncedPermissions,
    syncConnected,
    sseConnected,
    studentOpenMistakes,
    applyExternalSnapshot,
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
    isHost: canManageRoom,
    canHostMutate: canManageRoom,
    canActAsLearner,
    isTrainingRoom,
    inviteToken,
    authTokenOverride,
    isObserver,
    initialServerState,
    primaryStudentUserId,
    asStudent: resolvedAsStudentId,
    asStudentId: resolvedAsStudentId,
    asStudentsIds,
  });

  useEffect(() => {
    if (syncedPermissions) {
      setLivePermsState(syncedPermissions);
    }
  }, [syncedPermissions]);

  useEffect(() => {
    if (inviteToken) {
      setActiveInviteToken(inviteToken);
    }
  }, [inviteToken]);

  useEffect(() => {
    if (!canManageRoom && studentPreviewMode) {
      setStudentPreviewMode(false);
    }
  }, [canManageRoom, studentPreviewMode]);

  const toggleStudentPreviewMode = useCallback(() => {
    setStudentPreviewMode((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
        try {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({ type: 'WWN_STUDENT_PREVIEW', active: next })
          );
        } catch {
          // ignore WebView bridge failure
        }
      }
      return next;
    });
  }, []);

  const handleAssignPracticeHost = useCallback(async (targetUserId) => {
    if (!isSuperHost || !roomId || assigningPracticeHost) return;
    setAssigningPracticeHost(true);
    try {
      const res = await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/practice-host`,
        { userId: targetUserId || '' },
        { auth: true }
      );
      if (res?.ok) {
        applyExternalSnapshot({
          classroomState: res.classroomState,
          sessionContext: res.sessionContext,
        });
        toast.success(
          targetUserId
            ? (isRTL ? `تم منح دور المعلم المتدرب لـ ${res.practiceHostName || 'المعلم'}` : `Practice Host handed to ${res.practiceHostName || 'trainee'}`)
            : (isRTL ? 'تمت استعادة التحكم الكامل للمدير' : 'Admin reclaimed full host control')
        );
      }
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر تبديل المعلم المتدرب' : 'Failed to switch practice host'));
    } finally {
      setAssigningPracticeHost(false);
    }
  }, [isSuperHost, roomId, assigningPracticeHost, applyExternalSnapshot, toast, isRTL]);

  const handleRotateInviteFromRoom = useCallback(async () => {
    if (!isSuperHost || !roomId || rotatingInvite) return '';
    setRotatingInvite(true);
    try {
      const res = await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/training/rotate-invite`,
        { expiresHours: 6 },
        { auth: true }
      );
      if (res?.inviteToken) {
        setActiveInviteToken(res.inviteToken);
        const fullUrl = `${window.location.origin}${localizedPath(`/live/${roomId}?invite=${encodeURIComponent(res.inviteToken)}`, locale)}`;
        try {
          await navigator.clipboard.writeText(fullUrl);
        } catch {
          // clipboard may be blocked in some contexts
        }
        toast.success(
          isRTL
            ? 'تم توليد رابط دعوة جديد ونسخه للحافظة (الرابط القديم لم يعد يعمل)'
            : 'New training invite link generated & copied (previous link revoked)'
        );
        return fullUrl;
      }
      return '';
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر تجديد رابط الدعوة' : 'Could not rotate invite link'));
      return '';
    } finally {
      setRotatingInvite(false);
    }
  }, [isSuperHost, roomId, rotatingInvite, locale, toast, isRTL]);

  const activeInviteUrl = useMemo(() => {
    if (!isTrainingRoom || !roomId || !activeInviteToken || typeof window === 'undefined') return '';
    return `${window.location.origin}${localizedPath(`/live/${roomId}?invite=${encodeURIComponent(activeInviteToken)}`, locale)}`;
  }, [isTrainingRoom, roomId, activeInviteToken, locale]);

  const onlineUserIds = useMemo(() => {
    return collectOnlineUserIds(participants, cleanUserId);
  }, [participants, cleanUserId]);

  const effectiveSessionContext = syncedSessionContext || sessionContext;
  const roomProfile = useMemo(
    () =>
      resolveClientRoomProfile(effectiveSessionContext, {
        isTrainingRoom,
        isSharedFamilyDevice: Array.isArray(sharedChildren) && sharedChildren.length >= 2,
      }),
    [effectiveSessionContext, isTrainingRoom, sharedChildren]
  );
  const realSessionId = String(effectiveSessionContext?.sessionId || '');
  const canOpenHarvest = Boolean(canEndRoom && !isTrainingRoom && realSessionId);

  const handleToggleMenu = useCallback((menuKey) => {
    postMobileHaptic('selection');
    setActiveMenu((prev) => {
      const next = prev === menuKey ? '' : menuKey;
      if (next) {
        setShowChatSheet(false);
        setShowCompassModal(false);
        setShowPermissionsModal(false);
        setShowHarvestCard(false);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!isTrainingRoom || typeof document === 'undefined') return undefined;
    const prevTitle = document.title;
    const roomLabel = effectiveSessionContext?.title || t.live.trainingRoom?.defaultTitle || 'Teacher Training Room';
    const brandLabel = isRTL ? 'أكاديمية وَحْيٌ وَنَمَاء' : 'Wahy Wa Namaa Academy';
    document.title = `${roomLabel} | ${brandLabel}`;
    return () => {
      document.title = prevTitle;
    };
  }, [isTrainingRoom, effectiveSessionContext?.title, t.live.trainingRoom?.defaultTitle, isRTL]);
  const practiceHostId = String(
    classroomState?.controls?.practiceHostId
    || effectivePerms?.practiceHostId
    || effectiveSessionContext?.practiceHostId
    || ''
  );
  const practiceHostName = String(
    classroomState?.controls?.practiceHostName
    || effectivePerms?.practiceHostName
    || effectiveSessionContext?.practiceHostName
    || ''
  );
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
  const observerPresent = Boolean(canManageRoom && classroomState?.hostSignals?.observerPresent);
  const startedAtMs = Number(controls.startedAtMs) || 0;
  const endedAtMs = Number(controls.endedAtMs) || 0;
  const effectiveEndMs = (sessionEnded || controls.sessionEnded) && endedAtMs > 0 ? endedAtMs : clockNowMs;
  const elapsedSeconds = startedAtMs > 0
    ? Math.max(0, Math.floor((effectiveEndMs - startedAtMs) / 1000))
    : mountedSeconds;

  // Sync displayMode ('stream' | 'manuscript') from teacher unless learner has independent navigation
  const serverDisplayMode = classroomState?.mushaf?.displayMode || 'stream';
  const effectiveDisplayMode =
    !uiIsHost && followTeacherTab && !classroomState?.mushaf?.allowIndependent
      ? serverDisplayMode
      : localDisplayMode;

  useEffect(() => {
    if (serverDisplayMode) {
      setLocalDisplayMode(serverDisplayMode);
    }
  }, [serverDisplayMode]);

  const handleChangeDisplayMode = useCallback(
    async (nextMode) => {
      const previousMode = localDisplayMode;
      const previousTab = activeTab;
      setLocalDisplayMode(nextMode);
      setActiveTab('mushaf');
      if (!uiIsHost) return { ok: true };
      const result = await runHostMutation(() =>
        updateClassroomState({
          mushaf: { displayMode: nextMode },
          controls: { activeStageTab: 'mushaf' },
        })
      );
      if (!result.ok) {
        setLocalDisplayMode(previousMode);
        setActiveTab(previousTab);
      }
      return result;
    },
    [uiIsHost, updateClassroomState, runHostMutation, localDisplayMode, activeTab]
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

  const activeResume = useMemo(() => {
    const roster = Array.isArray(effectiveSessionContext?.roster)
      ? effectiveSessionContext.roster
      : [];
    if (activeReciterId) {
      const matched = roster.find(
        (r) => String(r?.userId || r?.id || '').replace(/^student:/, '') === activeReciterId
      );
      if (matched?.resume) return matched.resume;
    }
    return effectiveSessionContext?.resumeMemory || roster[0]?.resume || null;
  }, [effectiveSessionContext, activeReciterId]);

  // Auto-switch the active sibling on a shared family device when the tutor
  // calls on one of the siblings sitting at this device.
  useEffect(() => {
    if (!activeReciterId || !Array.isArray(sharedChildren) || sharedChildren.length < 2) return;
    if (lastAutoReciterChildRef.current === activeReciterId) return;
    const matched = sharedChildren.find((c) => String(c?.id || '') === activeReciterId);
    if (matched) {
      lastAutoReciterChildRef.current = activeReciterId;
      if (String(matched.id) !== String(activeChildId || '')) {
        onSelectActiveChild?.(String(matched.id));
      }
    }
  }, [activeReciterId, sharedChildren, activeChildId, onSelectActiveChild]);

  const waitingQueue = useMemo(
    () => (Array.isArray(circleQueue.queue) ? circleQueue.queue : []),
    [circleQueue.queue]
  );

  const isMutedByHost = Boolean(capabilities?.isMutedByHost);
  const isRemovedByHost = Boolean(!canManageRoom && (removedFromRoom || capabilities?.isRemoved));

  const canUseMic =
    canManageRoom ||
    (!isObserver &&
      (capabilities?.canPublishMic !== undefined
        ? Boolean(capabilities.canPublishMic)
        : !isMutedByHost && (micPolicy === 'open' || (micPolicy === 'reciter_only' && isActiveReciter))));

  const canUseCamera =
    canManageRoom ||
    (!isObserver &&
      (capabilities?.canPublishCamera !== undefined
        ? Boolean(capabilities.canPublishCamera)
        : cameraPolicy === 'open' || (cameraPolicy === 'reciter_only' && isActiveReciter)));

  const handleHostEndRoom = useCallback(async (endOpts = {}) => {
    if (!canEndRoom || endingRoomRef.current) return false;
    endingRoomRef.current = true;
    setEndingRoom(true);
    try {
      const ended = await endClassroomForAll();
      if (!ended) {
        toast.error(isRTL ? '\u062a\u0639\u0630\u0631 \u0625\u0646\u0647\u0627\u0621 \u0627\u0644\u063a\u0631\u0641\u0629. \u0627\u062a\u0635\u0627\u0644\u0643 \u0645\u0633\u062a\u0645\u0631\u061b \u062d\u0627\u0648\u0644 \u0645\u0631\u0629 \u0623\u062e\u0631\u0649.' : 'Could not end the room. You are still connected; please retry.');
        return false;
      }
      try {
        room?.disconnect();
      } catch {
        // ignore
      }
      if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage && endOpts?.evaluatedInRoom) {
        try {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: 'WWN_SESSION_ENDED',
              evaluatedInRoom: true,
              isTrainingRoom: false,
              sessionContext: effectiveSessionContext || {},
            })
          );
          return true;
        } catch {
          // fall through to web navigation
        }
      }
      if (onEndAndEvaluate) {
        await onEndAndEvaluate({
          alreadyEndedOnServer: true,
          evaluatedInRoom: Boolean(endOpts?.evaluatedInRoom),
        });
      }
      return true;
    } catch (error) {
      toast.error(error?.message || 'Could not end the room. Please retry.');
      return false;
    } finally {
      endingRoomRef.current = false;
      setEndingRoom(false);
    }
  }, [canEndRoom, endClassroomForAll, room, effectiveSessionContext, onEndAndEvaluate, toast, isRTL]);

  const handleLearnerLeave = useCallback(() => {
    onStudentVoluntaryLeave?.();
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    onBackToDashboard?.();
  }, [onStudentVoluntaryLeave, room, onBackToDashboard]);

  const handleEndOrLeaveAction = useCallback(() => {
    if (isTrainingRoom && canEndRoom) {
      if (studentPreviewMode) {
        setStudentPreviewMode(false);
        toast.info(
          isRTL
            ? 'أنت في وضع معاينة شاشة الطالب — تمت العودة لشاشة المعلم بأمان دون إنهاء الغرفة'
            : 'Exited Student Preview safely — training room remains live'
        );
        return;
      }
      setConfirmEndTraining(true);
      return;
    }
    if (canEndRoom) {
      if (canOpenHarvest) {
        setActiveMenu('');
        openHarvestCard();
        return;
      }
      void handleHostEndRoom();
    } else {
      handleLearnerLeave();
    }
  }, [isTrainingRoom, canEndRoom, canOpenHarvest, studentPreviewMode, toast, isRTL, handleHostEndRoom, handleLearnerLeave, openHarvestCard]);

  useEffect(() => {
    if (!sessionEnded || canEndRoom) return;
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    onRemoteSessionEnded?.({
      ...(effectiveSessionContext || {}),
      classroomStateSnapshot: classroomState,
    });
  }, [sessionEnded, canEndRoom, room, onRemoteSessionEnded, effectiveSessionContext, classroomState]);

  useEffect(() => {
    if (!isRemovedByHost || canManageRoom) return;
    try {
      room?.disconnect();
    } catch {
      // ignore
    }
    toast.error(t.live.room.removedFromCircleToast || 'You were removed from this circle by the tutor.');
    onBackToDashboard?.();
  }, [isRemovedByHost, canManageRoom, room, toast, onBackToDashboard, t]);

  // Enforce Follow-Teacher-Screen lock on learners
  useEffect(() => {
    if (canManageRoom || !followTeacherTab) return;
    const hostTab = controls.activeStageTab || 'mushaf';
    const resolvedTab = hostTab === 'video' && !hasLiveKitMedia ? 'mushaf' : hostTab;
    setActiveTab(resolvedTab);
  }, [canManageRoom, followTeacherTab, controls.activeStageTab, hasLiveKitMedia]);

  useEffect(() => {
    if (canManageRoom || !localParticipant?.localParticipant) return;
    if (!canUseMic) {
      try {
        localParticipant.localParticipant.setMicrophoneEnabled(false);
      } catch {
        // ignore
      }
    }
  }, [canManageRoom, canUseMic, localParticipant]);

  useEffect(() => {
    if (canManageRoom || !localParticipant?.localParticipant) return;
    if (!canUseCamera) {
      try {
        localParticipant.localParticipant.setCameraEnabled(false);
      } catch {
        // ignore
      }
    }
  }, [canManageRoom, canUseCamera, localParticipant]);

  const selectStageTab = useCallback(
    async (nextTab, optionalStyle) => {
      const previousTab = activeTab;
      const previousStyle = localDisplayMode;
      if (optionalStyle) setLocalDisplayMode(optionalStyle);
      if (!uiIsHost && followTeacherTab) {
        if (nextTab === 'mushaf') {
          setActiveTab('mushaf');
        }
        return { ok: true };
      }
      setActiveTab(nextTab);
      if (!uiIsHost) return { ok: true };
      const result = await runHostMutation(() =>
        updateClassroomState({
          controls: { activeStageTab: nextTab },
          ...(optionalStyle ? { mushaf: { displayMode: optionalStyle } } : {}),
        })
      );
      if (!result.ok) {
        setActiveTab(previousTab);
        if (optionalStyle) setLocalDisplayMode(previousStyle);
      }
      return result;
    },
    [uiIsHost, followTeacherTab, updateClassroomState, runHostMutation, activeTab, localDisplayMode]
  );

  // Auto-focus learners onto Live Challenges when teacher launches a round
  useEffect(() => {
    const g = classroomState?.activeGame;
    if (g?.status === 'active' && g?.roundId && g.roundId !== lastAutoSwitchedRoundRef.current) {
      lastAutoSwitchedRoundRef.current = g.roundId;
      if (!canManageRoom) setActiveTab('games');
    }
  }, [classroomState?.activeGame, canManageRoom]);

  // Auto-focus learners onto Smart Whiteboard when teacher teleports a verse or opens mini-boards
  useEffect(() => {
    const wb = classroomState?.whiteboard;
    if (!wb) return;
    const nextNonce = wb.teleportNonce || 0;
    const nextPerm = wb.permission || 'teacher_only';
    if (nextNonce > lastTeleportNonceRef.current) {
      lastTeleportNonceRef.current = nextNonce;
      if (!canManageRoom) setActiveTab('whiteboard');
    }
    if (nextPerm !== lastBoardPermRef.current) {
      lastBoardPermRef.current = nextPerm;
      if (!canManageRoom && (nextPerm === 'all_miniboards' || nextPerm === 'delegated')) {
        setActiveTab('whiteboard');
      }
    }
  }, [classroomState?.whiteboard, canManageRoom]);

  useEffect(() => {
    const timer = setInterval(() => {
      setMountedSeconds((s) => s + 1);
      setClockNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (canEndRoom && roomId) {
      api.patch('/api/live/sessions/' + encodeURIComponent(roomId) + '/live', { isLive: true }, { auth: true }).catch(() => {});
    }
  }, [canEndRoom, roomId]);

  useEffect(() => {
    if (!room) return undefined;
    const onQuality = (quality, participant) => {
      const localId = localParticipant?.localParticipant?.identity;
      if (localId && participant?.identity && participant.identity !== localId) return;
      const qStr = String(quality || '').toLowerCase();
      setPoorConnection(qStr === 'poor' || qStr === 'lost' || quality === 0 || quality === 1);
    };
    room.on('connectionQualityChanged', onQuality);
    return () => room.off('connectionQualityChanged', onQuality);
  }, [room, localParticipant]);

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
              senderId: senderIdentity.replace(/^(student|teacher|admin|family):/, ''),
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
    const seenIds = new Set(persisted.map((m) => m.id).filter(Boolean));
    const seenKeys = new Set(
      persisted.map((m) => `${m.senderId}:${m.text}:${Math.floor((m.createdAt || 0) / 5000)}`)
    );
    const extras = liveDataChat.filter((dc) => {
      if (dc.id && seenIds.has(dc.id)) return false;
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
          !canManageRoom && chatMode === 'teacher_only'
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
    [sendClassroomChatMessage, effectiveSessionContext, isObserver, locale, room, localParticipant, canManageRoom, chatMode, participants]
  );

  const handleHostQueueAction = useCallback(
    (queuePatch) => {
      if (!canManageRoom) return;
      return runHostMutation(() => updateClassroomState({ circleQueue: queuePatch }));
    },
    [canManageRoom, updateClassroomState, runHostMutation]
  );

  const handleToggleRoomLock = useCallback(
    async (nextLocked) => {
      if (!canManageRoom) return { ok: false, error: null };
      const result = await runHostMutation(() =>
        updateClassroomState({ moderation: { roomLocked: Boolean(nextLocked) } })
      );
      if (result.ok) {
        toast.info(
          nextLocked
            ? (t.live.room.roomLockedToast || 'Room locked against late entry 🔒')
            : (t.live.room.roomUnlockedToast || 'Room unlocked for joining 🔓')
        );
      }
      return result;
    },
    [canManageRoom, updateClassroomState, runHostMutation, toast, t]
  );

  const handleMuteStudentRef = useRef(null);
  const handleMuteStudent = useCallback(
    async (studentId, nextMuted = true) => {
      if (!canManageRoom || !studentId) return;
      try {
        await muteClassroomStudent(studentId, nextMuted);
        toast.info(
          nextMuted
            ? (t.live.room.studentMutedToast || 'Student microphone muted on server 🔇')
            : (t.live.room.studentUnmutedToast || 'Student microphone unmuted 🎙️')
        );
        return { ok: true };
      } catch (err) {
        const info = normalizeClassroomActionError(err, t.live.room.studentAudioUpdateError);
        toast.error(
          classroomActionErrorMessage(info, roomLabels, t.live.room.studentAudioUpdateError || 'Could not update student audio state'),
          info.autoRetryable !== false
            ? {
                action: {
                  label: t.common?.retry || roomLabels.retry || 'Retry',
                  onClick: () => { handleMuteStudentRef.current?.(studentId, nextMuted); },
                },
                duration: 12000,
              }
            : undefined
        );
        return { ok: false, error: info };
      }
    },
    [canManageRoom, muteClassroomStudent, toast, t, roomLabels]
  );

  useEffect(() => {
    handleMuteStudentRef.current = handleMuteStudent;
  }, [handleMuteStudent]);

  const handleRemoveStudentRef = useRef(null);
  const handleRemoveStudent = useCallback(
    async (studentId, restore = false) => {
      if (!canEndRoom || !studentId) return;
      try {
        await removeClassroomStudent(studentId, restore);
        toast.info(
          restore
            ? (t.live.room.studentRestoredToast || 'Student readmitted to circle ✅')
            : (t.live.room.studentRemovedToast || 'Student removed from circle 🚫')
        );
        return { ok: true };
      } catch (err) {
        const info = normalizeClassroomActionError(err, t.live.room.studentMembershipUpdateError);
        toast.error(
          classroomActionErrorMessage(info, roomLabels, t.live.room.studentMembershipUpdateError || 'Could not update circle membership'),
          info.autoRetryable !== false
            ? {
                action: {
                  label: t.common?.retry || roomLabels.retry || 'Retry',
                  onClick: () => { handleRemoveStudentRef.current?.(studentId, restore); },
                },
                duration: 12000,
              }
            : undefined
        );
        return { ok: false, error: info };
      }
    },
    [canEndRoom, removeClassroomStudent, toast, t, roomLabels]
  );

  useEffect(() => {
    handleRemoveStudentRef.current = handleRemoveStudent;
  }, [handleRemoveStudent]);

  const handleStudentHandToggleRef = useRef(null);
  const handleStudentHandToggle = useCallback(
    async (nextRaised) => {
      if (isObserver || uiIsHost) return;
      try {
        await toggleStudentHandRaise(nextRaised);
        toast.success(
          nextRaised
            ? (t.live.room.handRaisedToast || 'Turn request registered ✋')
            : (t.live.room.handLoweredToast || 'Turn request cancelled')
        );
        return { ok: true };
      } catch (err) {
        const info = normalizeClassroomActionError(err, t.live.room.handUpdateError);
        toast.error(
          classroomActionErrorMessage(info, roomLabels, t.live.room.handUpdateError || 'Could not update turn request'),
          info.autoRetryable !== false
            ? {
                action: {
                  label: t.common?.retry || roomLabels.retry || 'Retry',
                  onClick: () => { handleStudentHandToggleRef.current?.(nextRaised); },
                },
                duration: 12000,
              }
            : undefined
        );
        return { ok: false, error: info };
      }
    },
    [isObserver, uiIsHost, toggleStudentHandRaise, toast, t, roomLabels]
  );

  useEffect(() => {
    handleStudentHandToggleRef.current = handleStudentHandToggle;
  }, [handleStudentHandToggle]);

  const mushafPageForBell = classroomState?.mushaf?.page || 1;
  const mushafAyahForBell = classroomState?.mushaf?.ayahKey || '';

  const handleRingBellRef = useRef(null);
  const handleRingBell = useCallback(async () => {
    try {
      await ringListenerBell(mushafPageForBell, mushafAyahForBell);
      setBellSentNotice(true);
      setTimeout(() => setBellSentNotice(false), 4000);
      toast.success(t.live.room.bellNotifiedToast || 'Tutor silently notified ✅');
      return { ok: true };
    } catch (err) {
      const info = normalizeClassroomActionError(err, 'Could not notify the tutor.');
      const canRetry = info.autoRetryable !== false && !info.statusUnknown;
      toast.error(
        classroomActionErrorMessage(info, roomLabels, roomLabels.actionFailed || 'Could not notify the tutor.'),
        canRetry
          ? {
              action: {
                label: t.common?.retry || roomLabels.retry || 'Retry',
                onClick: () => { handleRingBellRef.current?.(); },
              },
              duration: 12000,
            }
          : undefined
      );
      return { ok: false, error: info };
    }
  }, [ringListenerBell, mushafPageForBell, mushafAyahForBell, toast, t, roomLabels]);

  useEffect(() => {
    handleRingBellRef.current = handleRingBell;
  }, [handleRingBell]);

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
      if (!canManageRoom) return;
      const target = resolveQariTarget({
        ayahKey: mushafAyahForBell,
        visibleAyah: visibleMushafAyahRef.current,
        pageData: currentPageData,
        page: currentPageNum,
      });
      return runHostMutation(() => updateClassroomState({
        mushaf: {
          qariAudio: {
            reciter: selectedReciter,
            surah: target.surah,
            ayah: target.ayah,
            repeat: repeatCount,
            pauseAfterEach: Boolean(pauseForStudentRepeat),
            playing: true,
          },
        },
      }));
    },
    [canManageRoom, mushafAyahForBell, currentPageData, currentPageNum, updateClassroomState, selectedReciter, pauseForStudentRepeat, runHostMutation]
  );

  const handleSelectWorkflowStep = useCallback(
    async (stepId) => {
      if (!canManageRoom || !stepId) return { ok: false, error: null };
      postMobileHaptic('selection');
      const result = await runHostMutation(() => updateClassroomState({ workflow: { setStepId: stepId } }));
      if (result.ok) setActiveMenu('');
      return result;
    },
    [canManageRoom, updateClassroomState, runHostMutation]
  );

  const handleSwitchSibling = useCallback(
    async (sibling) => {
      if (!canManageRoom || !sibling) return { ok: false, error: null };
      const sibId = String(sibling?.userId || sibling?.id || '').replace(/^student:/, '');
      if (!sibId) return { ok: false, error: null };
      postMobileHaptic('medium');
      const resumePage = Number(sibling?.resume?.page) || 0;
      const validPage =
        resumePage >= 1 && resumePage <= 604 ? resumePage : 0;
      const result = await runHostMutation(() => updateClassroomState({
        circleQueue: {
          startReciter: { studentId: sibId, studentName: sibling?.name || '' },
        },
        ...(validPage
          ? {
              mushaf: {
                page: validPage,
                surahNumber: getSurahForPage(validPage).id,
                ayahKey: '',
                wordIndex: -1,
                wordText: '',
                spotlightWord: '',
              },
            }
          : {}),
      }));
      if (result.ok && validPage) {
        setExternalJumpNonce((n) => n + 1);
      }
      return result;
    },
    [canManageRoom, updateClassroomState, runHostMutation]
  );

  const handleJumpToResume = useCallback(
    async (resumeObj) => {
      if (!canManageRoom || !resumeObj) return { ok: false, error: null };
      const targetPage = Math.max(1, Math.min(604, Number(resumeObj.page) || 1));
      postMobileHaptic('light');
      const result = await runHostMutation(() => updateClassroomState({
        mushaf: {
          page: targetPage,
          surahNumber: getSurahForPage(targetPage).id,
          ayahKey: '',
          wordIndex: -1,
          wordText: '',
          spotlightWord: '',
        },
      }));
      if (result.ok) {
        setExternalJumpNonce((n) => n + 1);
        setResumeDismissed(true);
      }
      return result;
    },
    [canManageRoom, updateClassroomState, runHostMutation]
  );

  const handleStopQariFromCompass = useCallback(() => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({
      mushaf: {
        qariAudio: {
          reciter: selectedReciter,
          surah: currentSurahObj.id,
          ayah: 1,
          repeat: 1,
          playing: false,
        },
      },
    }));
  }, [canManageRoom, updateClassroomState, selectedReciter, currentSurahObj.id, runHostMutation]);

  const handleToggleIndependent = useCallback(() => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({
      mushaf: {
        allowIndependent: !classroomState?.mushaf?.allowIndependent,
        page: currentPageNum,
      },
    }));
  }, [canManageRoom, runHostMutation, updateClassroomState, classroomState?.mushaf?.allowIndependent, currentPageNum]);

  const handleTogglePointerAllowed = useCallback(() => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({
      controls: { studentPointerAllowed: !studentPointerAllowed },
    }));
  }, [canManageRoom, runHostMutation, updateClassroomState, studentPointerAllowed]);

  const handleChangeVeilMode = useCallback((mode) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({
      mushaf: { hifzVeilMode: mode, peekWordKey: '' },
    }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleOpenTajweedModal = useCallback((modalName) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({
      tajweedLab: { activeModal: modalName || 'makharij' },
    }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleSendReaction = useCallback((reaction) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({
      reaction: { ...reaction, targetStudentId: targetMistakeStudentId },
    }));
  }, [canManageRoom, runHostMutation, updateClassroomState, targetMistakeStudentId]);

  const handleRewardListener = useCallback((alertId) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ rewardListenerAlertId: alertId }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleClearListeners = useCallback(() => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ clearListenerAlerts: true }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleTriggerRitual = useCallback((nextRitual) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ tajweedLab: { ritualType: nextRitual } }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleToggleMicPolicy = useCallback(() => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ controls: nextMicPolicyControls(micPolicy) }));
  }, [canManageRoom, runHostMutation, updateClassroomState, micPolicy]);

  const handleUpdateControls = useCallback((ctrlPatch) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ controls: ctrlPatch }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleUpdateLab = useCallback((labPatch) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ tajweedLab: labPatch }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleCloseTajweedModal = useCallback(() => {
    if (uiIsHost) {
      return runHostMutation(() => updateClassroomState({ tajweedLab: { activeModal: 'none' } }));
    }
    setLearnerTajweedDismissed(true);
    return Promise.resolve({ ok: true });
  }, [uiIsHost, runHostMutation, updateClassroomState]);

  const handleUpdatePinnedNotice = useCallback((txt) => {
    if (!canManageRoom) return;
    return runHostMutation(() => updateClassroomState({ chat: { pinnedNotice: txt } }));
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const handleTeleportToWhiteboard = useCallback(async (textToBoard) => {
    if (!canManageRoom) return { ok: false, error: null };
    const result = await runHostMutation(() => updateClassroomState({
      whiteboard: {
        mode: 'ayah',
        ayahText: textToBoard,
        stripTashkeel: false,
        syllableMode: true,
        clearMainBoard: true,
        teleport: true,
      },
      controls: { activeStageTab: 'whiteboard' },
    }));
    if (result.ok) setActiveTab('whiteboard');
    return result;
  }, [canManageRoom, runHostMutation, updateClassroomState]);

  const whiteboardOpenForLearners = Boolean(
    classroomState?.whiteboard?.permission && classroomState.whiteboard.permission !== 'teacher_only'
  );

  const isInStreamSanctuary = activeTab === 'mushaf' && effectiveDisplayMode === 'stream';
  const isInManuscript = activeTab === 'mushaf' && effectiveDisplayMode === 'manuscript';

  return (
    <div
      className={`live-room-container ${isEmbeddedMobile ? 'is-embedded-mobile' : ''} ${
        isInManuscript ? 'is-manuscript-world' : ''
      }`}
      dir={dir}
    >
      {/* شريط التبديل الفوري بين الإخوة على الجهاز العائلي المشترك */}
      {isChildParticipant && Array.isArray(sharedChildren) && sharedChildren.length >= 2 && (
        <FamilySharedDeviceBar
          sharedChildren={sharedChildren}
          activeChildId={activeChildId || cleanUserId}
          activeReciterId={activeReciterId}
          onSelectChild={onSelectActiveChild}
        />
      )}

      {/* شريط المراقب الصامت لولي الأمر فقط */}
      {isTrainingRoom && (
        <TrainingRoomControlBar
          roomId={roomId}
          isSuperHost={isSuperHost}
          isPracticeHost={isPracticeHost}
          canManageRoom={canManageRoom}
          studentPreviewMode={studentPreviewMode}
          onToggleStudentPreview={toggleStudentPreviewMode}
          practiceHostId={practiceHostId}
          practiceHostName={practiceHostName}
          rosterStudents={effectiveSessionContext?.roster || []}
          invitedTeachers={effectiveSessionContext?.invitedTeachers || []}
          onlineUserIds={onlineUserIds}
          activeInviteUrl={activeInviteUrl}
          roomTitle={effectiveSessionContext?.title || ''}
          onRotateInvite={handleRotateInviteFromRoom}
          rotatingInvite={rotatingInvite}
          whiteboardOpenForLearners={whiteboardOpenForLearners}
          onAssignPracticeHost={handleAssignPracticeHost}
          assigningPracticeHost={assigningPracticeHost}
          dir={dir}
        />
      )}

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

      {hostActionNotice && (
        <div
          role={hostActionNotice.pending ? 'status' : 'alert'}
          aria-live={hostActionNotice.pending ? 'polite' : 'assertive'}
          data-testid="classroom-host-action-notice"
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-24px)] px-3.5 py-1.5 rounded-2xl border text-xs font-bold shadow-md flex flex-wrap items-center gap-2 ${
            hostActionNotice.pending
              ? 'bg-[var(--wn-surface)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
              : 'bg-[var(--wn-status-danger-bg)] border-[var(--wn-status-danger-border)] text-[var(--wn-status-danger-text)]'
          }`}
        >
          <span>{hostActionNotice.message}</span>
          {!hostActionNotice.pending && hostActionNotice.retry && (
            <button
              type="button"
              onClick={() => hostActionNotice.retry?.()}
              className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer"
            >
              {t.common?.retry || roomLabels.retry || 'Retry'}
            </button>
          )}
        </div>
      )}

      {/* طبقة الشارات الروحانية العائمة + نافذة الأدعية + تنبيهات المستمع اليقظ (بدون شريط علوي دائم!) */}
      <LiveEncouragementOverlay
        isTeacher={uiIsHost}
        hideTeacherToolbar
        engagement={classroomState?.engagement}
        tajweedLabState={classroomState?.tajweedLab}
        pinnedMistakes={classroomState?.mushaf?.pinnedMistakes || []}
        onSendReaction={handleSendReaction}
        onRewardListener={handleRewardListener}
        onClearListeners={handleClearListeners}
        onTriggerRitual={handleTriggerRitual}
        dir={dir}
      />

      {/* ═══ العالم ١: تيار الوحي الحي وقوس الحلقة الهلالي (Zero-Chrome Sanctuary) ═══ */}
      {isInStreamSanctuary && (
        <div
          className="wn-sanctuary-world"
          aria-hidden={Boolean(activeMenu) || undefined}
          inert={Boolean(activeMenu) || undefined}
        >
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

          {/* شريط خطوات الحصة المتكيف مع الباقة + القوائم التبادلية المنفردة */}
          <ClassroomWorkflowBar
            roomProfile={roomProfile}
            workflow={classroomState?.workflow}
            isHost={uiIsHost}
            isObserver={isObserver}
            isTrainingRoom={isTrainingRoom}
            isEmbeddedMobile={isEmbeddedMobile}
            isChildParticipant={isChildParticipant}
            participantName={participantName}
            currentSurahName={currentSurahObj.name}
            currentPageNum={currentPageNum}
            allowIndependent={Boolean(classroomState?.mushaf?.allowIndependent)}
            elapsedFormatted={formatElapsed(elapsedSeconds)}
            totalStars={totalStars}
            observerPresent={observerPresent}
            roomLocked={roomLocked}
            studentPointerAllowed={studentPointerAllowed}
            hasLiveKitMedia={hasLiveKitMedia}
            lowDataMode={lowDataMode}
            poorConnection={poorConnection}
            videoPipCollapsed={videoPipCollapsed}
            isGameActive={isGameActive}
            isQariPlaying={isQariPlaying}
            waitingCount={waitingQueue.length}
            unreadCount={unreadCount}
            rosterStudents={effectiveSessionContext?.roster || []}
            activeReciterId={activeReciterId}
            activeMenu={activeMenu}
            activeResume={activeResume}
            resumeDismissed={resumeDismissed}
            canOpenHarvest={canOpenHarvest && uiIsHost}
            onOpenSurahIndex={() => {
              setActiveMenu('');
              setOpenIndexNonce((n) => n + 1);
            }}
            onSelectStep={handleSelectWorkflowStep}
            onOpenHarvest={() => {
              setActiveMenu('');
              openHarvestCard();
            }}
            onToggleMenu={handleToggleMenu}
            onOpenChat={() => {
              setActiveMenu('');
              setShowChatSheet(true);
            }}
            onToggleLowData={toggleLowDataMode}
            onToggleVideoPip={() => setVideoPipCollapsed((v) => !v)}
            onSwitchSibling={handleSwitchSibling}
            onJumpToResume={handleJumpToResume}
            onDismissResume={() => setResumeDismissed(true)}
          />

          {/* نافذة فيديو عائمة رشيقة قابلة للطي لا تغطي المصحف على الهاتف */}
          {hasLiveKitMedia && !lowDataMode && !videoPipCollapsed && (
            <div className="wn-floating-video-island">
              <HalaqahVideoStage
                participants={participants}
                activeReciterId={activeReciterId}
                isTrainingRoom={isTrainingRoom}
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
              isTeacher={uiIsHost}
              isObserver={isObserver}
              displayMode="stream"
              onChangeDisplayMode={handleChangeDisplayMode}
              mushafState={classroomState?.mushaf}
              studentOpenMistakes={studentOpenMistakes}
              onSyncMushaf={(mushafPatch) => updateClassroomState({ mushaf: mushafPatch })}
              onPinMistake={pinStudentMistake}
              onUndoOrResolveMistake={undoOrResolveMistake}
              onRingListenerBell={ringListenerBell}
              onOpenTajweedLab={() => handleOpenTajweedModal('makharij')}
              onTeleportToWhiteboard={handleTeleportToWhiteboard}
              onStudentPointWord={submitStudentPointer}
              allowHandRaise={allowHandRaise}
              studentPointerAllowed={studentPointerAllowed}
              onPageDataReady={setCurrentPageData}
              onVisibleAyahChange={handleVisibleMushafAyahChange}
              compactChrome={isEmbeddedMobile}
              hasLiveKitMedia={hasLiveKitMedia}
              openIndexNonce={openIndexNonce}
              externalJumpNonce={externalJumpNonce}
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
            roomProfile={roomProfile}
            isHost={uiIsHost}
            canEndRoom={canEndRoom}
            isTrainingRoom={isTrainingRoom}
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
            onOpenChat={() => {
              setActiveMenu('');
              setShowChatSheet(true);
            }}
            onOpenPermissions={() => {
              setActiveMenu('');
              setShowPermissionsModal(true);
            }}
            onExplainLockedMic={explainLockedMic}
            onExplainLockedCamera={explainLockedCamera}
            onEndOrLeave={!isEmbeddedMobile ? handleEndOrLeaveAction : null}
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
            isTeacher={uiIsHost}
            isObserver={isObserver}
            displayMode="manuscript"
            onChangeDisplayMode={
              uiIsHost || classroomState?.mushaf?.allowIndependent ? handleChangeDisplayMode : null
            }
            mushafState={classroomState?.mushaf}
            studentOpenMistakes={studentOpenMistakes}
            onSyncMushaf={(mushafPatch) => updateClassroomState({ mushaf: mushafPatch })}
            onPinMistake={pinStudentMistake}
            onUndoOrResolveMistake={undoOrResolveMistake}
            onRingListenerBell={ringListenerBell}
            onOpenTajweedLab={() => handleOpenTajweedModal('makharij')}
            onTeleportToWhiteboard={handleTeleportToWhiteboard}
            onStudentPointWord={submitStudentPointer}
            allowHandRaise={allowHandRaise}
            studentPointerAllowed={studentPointerAllowed}
              onPageDataReady={setCurrentPageData}
              onVisibleAyahChange={handleVisibleMushafAyahChange}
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
            onEndOrLeave={!isEmbeddedMobile ? handleEndOrLeaveAction : null}
            openIndexNonce={openIndexNonce}
            externalJumpNonce={externalJumpNonce}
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
              {isChildParticipant && (
                <span
                  role="status"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border border-[var(--wn-border-mint)] px-2.5 py-0.5 text-[11px] font-bold"
                >
                  <Shield size={12} aria-hidden="true" />
                  <span className="truncate max-w-[220px] sm:max-w-none">
                    {isRTL
                      ? `أنت داخل الحلقة باسم ${participantName} (صوت وكاميرا)`
                      : `In class as ${participantName} (mic & camera)`}
                  </span>
                </span>
              )}
              {uiIsHost && observerPresent && (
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
                  onClick={handleEndOrLeaveAction}
                  className="wn-whisper-pill is-leave"
                >
                  {canEndRoom && (!isTrainingRoom || uiIsHost) ? <CheckCircle2 size={14} aria-hidden="true" /> : <PhoneOff size={14} aria-hidden="true" />}
                  <span className="hidden sm:inline">
                    {canEndRoom && (!isTrainingRoom || uiIsHost)
                      ? (isTrainingRoom ? (t.live.trainingRoom?.endTrainingBtn || 'End training') : (t.live.dock?.endSessionBtn || t.live.endAndEvaluate))
                      : (isTrainingRoom ? (t.live.trainingRoom?.leaveTrainingBtn || t.live.leave) : t.live.leave)}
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
                  isTeacher={uiIsHost}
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
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-sm font-bold text-[var(--wn-text-secondary)]">
                    {t.live.room.gamesTab}
                  </div>
                }
              >
                <LiveQuranGameArena
                  isTeacher={uiIsHost}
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
              </Suspense>
            )}

            {activeTab === 'circle' && (
              <div className="w-full h-full p-3 flex flex-col overflow-y-auto min-h-0 bg-[var(--wn-bg)]">
                <Suspense fallback={null}>
                  <CircleTurnManager
                    participants={participants}
                    isTeacher={uiIsHost}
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
                    onLockMicsToReciter={handleToggleMicPolicy}
                  />
                </Suspense>
              </div>
            )}

            {hasLiveKitMedia && activeTab === 'video' && (
              <HalaqahVideoStage
                participants={participants}
                activeReciterId={activeReciterId}
                isTrainingRoom={isTrainingRoom}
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
        isHost={uiIsHost}
        isObserver={isObserver}
        currentUserId={cleanUserId}
        chatMode={chatMode}
        pinnedNotice={classroomState?.chat?.pinnedNotice || ''}
        messages={mergedMessages}
        onSendMessage={handleSendChat}
        onUpdatePinnedNotice={handleUpdatePinnedNotice}
        locale={locale}
        dir={dir}
        t={t}
      />

      {/* القائمة التبادلية المنفردة المتكيفة (Bottom Sheet على الهاتف / Drawer على التابلت / Popover على اللابتوب) */}
      <ClassroomActionDrawer
        activeMenu={activeMenu}
        onClose={() => setActiveMenu('')}
        roomProfile={roomProfile}
        isHost={uiIsHost}
        isObserver={isObserver}
        hasLiveKitMedia={hasLiveKitMedia}
        activeTab={activeTab}
        displayMode={effectiveDisplayMode}
        hifzVeilMode={classroomState?.mushaf?.hifzVeilMode || 'none'}
        allowIndependent={Boolean(classroomState?.mushaf?.allowIndependent)}
        studentPointerAllowed={studentPointerAllowed}
        micPolicy={micPolicy}
        lowDataMode={lowDataMode}
        selectedReciter={selectedReciter}
        isAudioPlaying={isQariPlaying}
        pauseForStudentRepeat={pauseForStudentRepeat}
        currentAyahLabel={`${t.live.mushaf.surahPrefix} ${currentSurahObj.name}`}
        isGameActive={isGameActive}
        waitingCount={waitingQueue.length}
        unreadCount={unreadCount}
        rosterStudents={effectiveSessionContext?.roster || []}
        activeReciterId={activeReciterId}
        pinnedMistakes={classroomState?.mushaf?.pinnedMistakes || []}
        totalStars={totalStars}
        canOpenHarvest={canOpenHarvest && uiIsHost}
        mushafFontScale={mushafFontScale}
        learnerSurfaceTone={learnerSurfaceTone}
        qariVolume={qariVolume}
        onSelectStageAndStyle={(nextTab, nextStyle) => selectStageTab(nextTab, nextStyle)}
        onOpenSurahIndex={() => setOpenIndexNonce((n) => n + 1)}
        onToggleIndependent={handleToggleIndependent}
        onTogglePointerAllowed={handleTogglePointerAllowed}
        onChangeVeilMode={handleChangeVeilMode}
        onChangeReciter={setSelectedReciter}
        onPlayQari={handlePlayQariFromCompass}
        onStopQari={handleStopQariFromCompass}
        onToggleRepeatPause={() => setPauseForStudentRepeat((v) => !v)}
        onOpenTajweedModal={handleOpenTajweedModal}
        onSendReaction={handleSendReaction}
        onSwitchSibling={handleSwitchSibling}
        onHostQueueAction={handleHostQueueAction}
        onToggleMicPolicy={handleToggleMicPolicy}
        onOpenPermissions={() => setShowPermissionsModal(true)}
        onOpenChat={() => setShowChatSheet(true)}
        onOpenHarvest={openHarvestCard}
        onToggleLowData={toggleLowDataMode}
        onChangeFontScale={setMushafFontScale}
        onChangeSurfaceTone={setLearnerSurfaceTone}
        onChangeQariVolume={setQariVolume}
        dir={dir}
      />

      {/* بوصلة الحلقة الذكية (⌘K) */}
      <ClassroomCompassModal
        isOpen={showCompassModal}
        onClose={() => setShowCompassModal(false)}
        roomProfile={roomProfile}
        isHost={uiIsHost}
        canEndRoom={canEndRoom}
        isTrainingRoom={isTrainingRoom}
        isObserver={isObserver}
        isChildMode={isChildExperience || isChildParticipant}
        isEmbeddedMobile={isEmbeddedMobile}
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
        onChangeVeilMode={handleChangeVeilMode}
        onToggleIndependent={handleToggleIndependent}
        onChangeReciter={setSelectedReciter}
        onPlayQari={handlePlayQariFromCompass}
        onStopQari={handleStopQariFromCompass}
        onToggleRepeatPause={() => setPauseForStudentRepeat((v) => !v)}
        onOpenSurahIndex={() => setOpenIndexNonce((n) => n + 1)}
        onOpenTajweedLab={() => handleOpenTajweedModal('makharij')}
        onOpenPermissions={() => setShowPermissionsModal(true)}
        onSendReaction={handleSendReaction}
        onTriggerRitual={handleTriggerRitual}
        onToggleLowData={toggleLowDataMode}
        mushafFontScale={mushafFontScale}
        learnerSurfaceTone={learnerSurfaceTone}
        qariVolume={qariVolume}
        onChangeFontScale={setMushafFontScale}
        onChangeSurfaceTone={setLearnerSurfaceTone}
        onChangeQariVolume={setQariVolume}
        onEndOrLeave={!isEmbeddedMobile ? handleEndOrLeaveAction : null}
        dir={dir}
      />

      {/* مختبر التجويد ومخارج الحروف */}
      {resolveTajweedVisibility({
        isHost: uiIsHost,
        serverOpen: isTajweedModalOpen,
        dismissed: learnerTajweedDismissed,
      }) && (
        <Suspense fallback={null}>
          <TajweedMakharijModal
            isOpen
            onClose={handleCloseTajweedModal}
            isTeacher={uiIsHost}
            tajweedLabState={classroomState?.tajweedLab}
            onUpdateLab={handleUpdateLab}
            dir={dir}
          />
        </Suspense>
      )}

      {canManageRoom && showPermissionsModal && (
        <Suspense fallback={null}>
          <TeacherPermissionsModal
            isOpen={showPermissionsModal}
            onClose={() => setShowPermissionsModal(false)}
            controls={controls}
            moderation={moderation}
            rosterStudents={effectiveSessionContext?.roster || []}
            participants={participants}
            onUpdateControls={handleUpdateControls}
            onToggleRoomLock={handleToggleRoomLock}
            onMuteStudent={handleMuteStudent}
            onRemoveStudent={handleRemoveStudent}
            dir={dir}
          />
        </Suspense>
      )}

      {canOpenHarvest && (showHarvestCard || hasOpenedHarvestCard) && (
        <Suspense fallback={showHarvestCard ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4" role="status" aria-live="polite" dir={dir}>
            <div className="rounded-2xl bg-[var(--wn-surface)] p-6 text-[var(--wn-text-primary)]">
              {t.common?.loading || 'Loading…'}
            </div>
          </div>
        ) : null}>
          <InRoomHarvestCard
            isOpen={showHarvestCard}
            onClose={() => setShowHarvestCard(false)}
            sessionId={realSessionId}
            userId={String(currentUserId || '')}
            sessionType={effectiveSessionContext?.sessionType || 'regular'}
            roomProfile={roomProfile}
            currentSurahName={currentSurahObj.name}
            currentPageNum={currentPageNum}
            visitedPages={classroomState?.engagement?.visitedPages || [currentPageNum]}
            pinnedMistakes={classroomState?.mushaf?.pinnedMistakes || []}
            rosterStudents={effectiveSessionContext?.roster || []}
            onlineUserIds={onlineUserIds}
            completedStudentIds={circleQueue?.completedStudentIds || []}
            onCompletedInRoom={async () => {
              const ended = await handleHostEndRoom({ evaluatedInRoom: true });
              if (ended) setShowHarvestCard(false);
              return ended;
            }}
            onSkipAndEnd={async () => {
              const ended = await handleHostEndRoom({ evaluatedInRoom: false });
              if (ended) setShowHarvestCard(false);
              return ended;
            }}
            dir={dir}
          />
        </Suspense>
      )}

      {/* تأكيد إنهاء غرفة التدريب للجميع (للمدير فقط — يمنع الإغلاق بالخطأ) */}
      {confirmEndTraining && isTrainingRoom && canEndRoom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          dir={dir}
          onClick={() => setConfirmEndTraining(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold text-[var(--wn-heading)]">
              {t.live.trainingRoom?.confirmEndTitle || 'End training room for everyone?'}
            </h3>
            <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)]">
              {t.live.trainingRoom?.confirmEndDesc || 'This will close the live room for all connected teachers and deactivate its invite link.'}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmEndTraining(false)}
                className="wn-btn wn-btn--secondary min-h-[44px] px-4 text-xs font-bold"
              >
                {t.common?.cancel || 'Cancel'}
              </button>
              <button
                type="button"
                disabled={endingRoom}
                onClick={() => {
                  setConfirmEndTraining(false);
                  void handleHostEndRoom();
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--wn-danger)] text-white text-xs font-extrabold hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {t.live.trainingRoom?.confirmEndBtn || 'Yes, End for Everyone'}
              </button>
            </div>
          </div>
        </div>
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
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, dir, isRTL, t } = useI18n();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();

  const isEmbeddedMobile =
    searchParams.get('embed') === 'mobile' ||
    (typeof window !== 'undefined' && Boolean(window.ReactNativeWebView));
  const rawAsStudentsParam = String(searchParams.get('asStudents') || '').trim();
  const inviteParam = String(
    searchParams.get('invite') || location.state?.trainingInviteToken || ''
  ).trim();
  const isTrainingUrl = String(roomId || '').startsWith('training_');
  const sharedIdsFromUrl = useMemo(() => {
    if (!rawAsStudentsParam) return [];
    return [...new Set(rawAsStudentsParam.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 3);
  }, [rawAsStudentsParam]);
  const sharedIdsKey = sharedIdsFromUrl.join(',');
  const asStudentParam = String(searchParams.get('asStudent') || '').trim();
  const asStudent = sharedIdsFromUrl[0] || asStudentParam;

  const [trainingTicket, setTrainingTicket] = useState('');
  const [trainingUser, setTrainingUser] = useState(null);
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
  const [trainingExitState, setTrainingExitState] = useState(null);
  const [selectedSharedChildId, setSelectedSharedChildId] = useState('');
  const studentVoluntaryLeaveRef = useRef(false);
  const postedNativeEndRef = useRef(false);
  const toast = useToast();

  const activeUser = trainingUser || user;
  const isRoleMismatchForTraining = Boolean(
    isTrainingUrl &&
    inviteParam &&
    !trainingTicket &&
    isAuthenticated &&
    user?.role &&
    user.role !== 'teacher' &&
    user.role !== 'admin'
  );
  const effectiveAuthenticated = Boolean((isAuthenticated && !isRoleMismatchForTraining) || trainingTicket);
  const role = serverPermissions?.actualRole || serverPermissions?.role || activeUser?.role || '';
  const isTrainingRoom = Boolean(
    serverPermissions?.isTrainingRoom
    || sessionContext?.isTrainingRoom
    || sessionContext?.kind === 'teacher_training'
    || isTrainingUrl
  );
  const isHost = serverPermissions?.isHost !== undefined
    ? Boolean(serverPermissions.isHost)
    : (!isTrainingRoom && (role === 'teacher' || role === 'admin'));
  const canEndRoom = isTrainingRoom ? Boolean(serverPermissions?.isSuperHost) : isHost;
  const isObserver = serverPermissions?.isObserver ?? (role === 'guardian' || role === 'supervisor');
  const isChildParticipant = serverPermissions?.isChildParticipant === true;
  const isManagedKid = Boolean(user?.isManagedChild || user?.managedByGuardian);
  const isChildExperience = isChildParticipant || isManagedKid;
  const sharedChildren = useMemo(
    () => (Array.isArray(serverPermissions?.sharedChildren) ? serverPermissions.sharedChildren : []),
    [serverPermissions]
  );
  const effectiveSharedIds = useMemo(() => {
    if (sharedChildren.length >= 2) {
      return sharedChildren.map((c) => String(c.id)).filter(Boolean);
    }
    return sharedIdsFromUrl;
  }, [sharedChildren, sharedIdsFromUrl]);

  const activeChildId = useMemo(
    () => resolveActiveChildId({
      selectedChildId: selectedSharedChildId,
      permissions: serverPermissions,
      sharedChildren,
      asStudent,
    }),
    [sharedChildren, selectedSharedChildId, serverPermissions, asStudent]
  );

  const activeSharedChild = useMemo(
    () => sharedChildren.find((c) => String(c.id) === String(activeChildId)) || null,
    [sharedChildren, activeChildId]
  );

  const handleSelectActiveChild = useCallback((nextChildId) => {
    const cleanId = String(nextChildId || '').trim();
    if (!cleanId) return;
    setSelectedSharedChildId(cleanId);
    if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
      const matched = sharedChildren.find((c) => String(c.id) === cleanId);
      try {
        window.ReactNativeWebView.postMessage(
          JSON.stringify({
            type: 'WWN_ACTIVE_CHILD_CHANGED',
            childId: cleanId,
            childName: matched?.name || '',
          })
        );
      } catch {
        // ignore WebView bridge failure
      }
    }
  }, [sharedChildren]);

  const effectiveUserId = isChildParticipant
    ? activeChildId
    : String(activeUser?.id || activeUser?._id || '');
  const bootstrapParticipantName = activeUser?.name || activeUser?.email || '';
  const participantName = isChildParticipant
    ? (activeSharedChild?.name || serverPermissions?.childName || serverPermissions?.displayName || t.live.room.roleStudent)
    : (activeUser?.name
      || activeUser?.email
      || (isObserver ? t.live.room.roleObserver : isHost ? t.live.room.roleTeacher : t.live.room.roleStudent));

  const navigateAfterLearnerExit = useCallback(
    (ctx) => {
      if (isChildParticipant) {
        navigate(
          buildGuardianDashboardPath({ activeChildId, asStudent, locale }),
          { replace: true }
        );
        return;
      }
      if (isManagedKid) {
        navigate(localizedPath('/student/dashboard?tab=overview', locale), { replace: true });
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
    [sessionContext, role, navigate, locale, isChildParticipant, isManagedKid, activeChildId, asStudent]
  );

  const handleRemoteSessionEnded = useCallback(
    (ctx) => {
      const mergedCtx = ctx || sessionContext || {};
      const isTrainingEnd = Boolean(
        isTrainingRoom || mergedCtx?.isTrainingRoom || mergedCtx?.kind === 'teacher_training'
      );
      if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
        if (!postedNativeEndRef.current) {
          postedNativeEndRef.current = true;
          try {
            window.ReactNativeWebView.postMessage(
              JSON.stringify({
                type: 'WWN_SESSION_ENDED',
                isTrainingRoom: isTrainingEnd,
                sessionContext: mergedCtx,
              })
            );
            return;
          } catch {
            // fall through to web wrap-up
          }
        } else {
          return;
        }
      }
      if (isTrainingEnd) {
        toast.success(t.live.trainingRoom?.sessionEndedToast || 'Training session has ended.');
        setTrainingExitState({
          reason: 'ended',
          roomTitle: mergedCtx?.title || sessionContext?.title || '',
        });
        return;
      }
      if (isChildParticipant) {
        toast.success(t.live.room.sessionEndedBanner);
        navigate(
          buildGuardianDashboardPath({ activeChildId, asStudent, locale }),
          { replace: true }
        );
        return;
      }
      if (isManagedKid) {
        toast.success(
          isRTL
            ? 'أحسنت يا بطل القرآن! بارك الله في تلاوتك اليوم 🌟'
            : 'Great job, Quran champion! May Allah bless your recitation 🌟'
        );
        navigate(localizedPath('/student/dashboard?tab=overview', locale), { replace: true });
        return;
      }
      if (isObserver) {
        toast.success(t.live.room.sessionEndedBanner);
        navigate(dashboardPathForRole(role, locale), { replace: true });
        return;
      }
      setEndedForLearnerContext(mergedCtx);
    },
    [sessionContext, isTrainingRoom, isObserver, toast, t, navigate, role, locale, isChildParticipant, isManagedKid, isRTL, activeChildId, asStudent]
  );

  useEffect(() => {
    if (authLoading) return undefined;

    if (!effectiveAuthenticated) {
      if (isTrainingUrl && inviteParam) {
        setLoading(false);
        return undefined;
      }
      if (isEmbeddedMobile) {
        // Allow native WebView onLoadEnd a brief window to deliver wwn:mobile-token before redirecting
        const waitTimer = setTimeout(() => {
          const nextUrl = encodeURIComponent(
            `${window.location.pathname}${window.location.search}${window.location.hash}`
          );
          navigate(`${localizedPath('/login', locale)}?redirect=${nextUrl}`, { replace: true });
        }, 1400);
        return () => clearTimeout(waitTimer);
      }
      const nextUrl = encodeURIComponent(
        `${window.location.pathname}${window.location.search}${window.location.hash}`
      );
      navigate(`${localizedPath('/login', locale)}?redirect=${nextUrl}`, { replace: true });
      return undefined;
    }

    let cancelled = false;
    const fetchToken = async () => {
      try {
        setLoading(true);
        setError(null);

        let activeAuthOverride = trainingTicket;
        if (isTrainingUrl && inviteParam && isAuthenticated && !activeAuthOverride && user?.role === 'teacher') {
          try {
            const joined = await api.post(
              '/api/live/training/join',
              { roomId, invite: inviteParam },
              { auth: true }
            );
            if (joined?.trainingToken) {
              activeAuthOverride = joined.trainingToken;
              if (!cancelled) setTrainingTicket(joined.trainingToken);
            }
          } catch {
            // Let /token surface exact error if join failed
          }
        }

        const sharedList = sharedIdsKey ? sharedIdsKey.split(',').filter(Boolean) : [];
        const result = await fetchRoomBootstrapDeduped(
          roomId,
          bootstrapParticipantName,
          retryNonce,
          asStudentParam,
          sharedList,
          inviteParam,
          activeAuthOverride
        );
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
            const fallbackChildId = resolveActiveChildId({
              permissions: fallbackState.permissions,
              sharedChildren: Array.isArray(fallbackState.permissions?.sharedChildren)
                ? fallbackState.permissions.sharedChildren
                : [],
              asStudent,
            });
            if (fallbackState.permissions?.isChildParticipant && fallbackChildId) {
              toast.success(t.live.room.sessionEndedBanner);
              navigate(
                buildGuardianDashboardPath({ activeChildId: fallbackChildId, asStudent, locale }),
                { replace: true }
              );
              return;
            }
            if (isManagedKid) {
              toast.success(
                isRTL
                  ? 'أحسنت يا بطل القرآن! بارك الله في تلاوتك اليوم 🌟'
                  : 'Great job, Quran champion! May Allah bless your recitation 🌟'
              );
              navigate(localizedPath('/student/dashboard?tab=overview', locale), { replace: true });
              return;
            }
            if (fallbackState.permissions?.isTrainingRoom || fallbackState.sessionContext?.kind === 'teacher_training') {
              if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
                try {
                  window.ReactNativeWebView.postMessage(
                    JSON.stringify({
                      type: 'WWN_SESSION_ENDED',
                      isTrainingRoom: true,
                      sessionContext: fallbackState.sessionContext || {},
                    })
                  );
                  return;
                } catch {
                  // fall through to web wrap-up
                }
              }
              setTrainingExitState({
                reason: 'ended',
                roomTitle: fallbackState.sessionContext?.title || '',
              });
              return;
            }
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
        if (!cancelled) {
          setLoading(false);
          if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
            try {
              window.ReactNativeWebView.postMessage(
                JSON.stringify({ type: 'WWN_ROOM_READY', roomId })
              );
            } catch {
              // ignore WebView bridge failure
            }
          }
        }
      }
    };

    if (roomId) fetchToken();
    return () => {
      cancelled = true;
    };
  }, [roomId, bootstrapParticipantName, authLoading, effectiveAuthenticated, isAuthenticated, isEmbeddedMobile, isTrainingUrl, inviteParam, trainingTicket, user?.role, navigate, locale, retryNonce, t, asStudent, asStudentParam, sharedIdsKey, isManagedKid, isRTL, toast]);

  if (!authLoading && (!effectiveAuthenticated || isRoleMismatchForTraining) && isTrainingUrl && inviteParam) {
    return (
      <TrainingRoomJoinGate
        roomId={roomId}
        inviteToken={inviteParam}
        roleMismatchRole={isRoleMismatchForTraining ? user?.role : ''}
        dir={dir}
        onBackHome={() => navigate(localizedPath('/', locale), { replace: true })}
        onJoined={(res) => {
          if (res?.user) setTrainingUser(res.user);
          if (res?.trainingToken) {
            setTrainingTicket(res.trainingToken);
            if (typeof window !== 'undefined' && window.ReactNativeWebView?.postMessage) {
              try {
                window.ReactNativeWebView.postMessage(
                  JSON.stringify({
                    type: 'WWN_TRAINING_TICKET',
                    roomId,
                    trainingToken: res.trainingToken,
                    user: res.user || null,
                  })
                );
              } catch {
                // ignore bridge error
              }
            }
          }
          setRetryNonce((n) => n + 1);
        }}
      />
    );
  }

  if (trainingExitState) {
    const canReenter = trainingExitState.reason === 'left';
    const isPendingTicket = Boolean(trainingTicket && (!isAuthenticated || isRoleMismatchForTraining));
    return (
      <TrainingRoomWrapUpScreen
        reason={trainingExitState.reason}
        roomTitle={trainingExitState.roomTitle || sessionContext?.title || ''}
        isPendingTeacher={isPendingTicket}
        canReenter={canReenter}
        onReenter={() => {
          studentVoluntaryLeaveRef.current = false;
          setTrainingExitState(null);
          setRetryNonce((n) => n + 1);
        }}
        onGoDashboard={() => {
          if (isPendingTicket) {
            navigate(localizedPath('/register/teacher', locale), { replace: true });
          } else {
            navigate(dashboardPathForRole(role, locale), { replace: true });
          }
        }}
        onGoHome={() => navigate(localizedPath('/', locale), { replace: true })}
        dir={dir}
      />
    );
  }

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
    if (canEndRoom && activeRoom && !opts?.alreadyEndedOnServer) {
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
    if (!isTrainingRoom && role === 'teacher' && sessionContext?.sessionId) {
      if (opts?.evaluatedInRoom) {
        navigate(localizedPath('/teacher/dashboard?tab=sessions', locale));
        return;
      }
      navigate(
        localizedPath(
          `/teacher/dashboard?tab=sessions&evaluate=${encodeURIComponent(sessionContext.sessionId)}`,
          locale
        )
      );
      return;
    }
    navigate(
      trainingTicket && !isAuthenticated ? localizedPath('/', locale) : dashboardPathForRole(role, locale)
    );
  };

  if (standalonePreview) {
    return (
      <ClassroomStageCore
        isHost={isHost}
        isObserver={isObserver}
        isChildParticipant={isChildParticipant}
        isChildExperience={isChildExperience}
        currentUserId={effectiveUserId}
        participantName={participantName}
        roomId={resolvedRoomId || roomId}
        sessionContext={sessionContext}
        initialServerState={initialClassroomState}
        initialPermissions={serverPermissions}
        inviteToken={inviteParam}
        authTokenOverride={trainingTicket}
        onEndAndEvaluate={canEndRoom ? handleEndAndEvaluate : null}
        onRemoteSessionEnded={handleRemoteSessionEnded}
        onBackToDashboard={() => {
          if (isTrainingRoom && !canEndRoom) {
            setTrainingExitState({
              reason: 'left',
              roomTitle: sessionContext?.title || '',
            });
          } else if (trainingTicket && !isAuthenticated) {
            navigate(localizedPath('/', locale), { replace: true });
          } else if (isChildParticipant && selectExitChildId(activeChildId, asStudent)) {
            navigate(
              buildGuardianDashboardPath({ activeChildId, asStudent, locale }),
              { replace: true }
            );
          } else if (isManagedKid) {
            navigate(localizedPath('/student/dashboard?tab=overview', locale), { replace: true });
          } else {
            navigate(dashboardPathForRole(role, locale));
          }
        }}
        hasLiveKitMedia={false}
        isEmbeddedMobile={isEmbeddedMobile}
        asStudent={activeChildId || asStudent}
        asStudentId={activeChildId || asStudent}
        asStudentsIds={effectiveSharedIds}
        sharedChildren={sharedChildren}
        activeChildId={activeChildId}
        onSelectActiveChild={handleSelectActiveChild}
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
    if (canEndRoom) {
      navigate(dashboardPathForRole(role, locale));
      return;
    }
    if (studentVoluntaryLeaveRef.current) {
      if (isTrainingRoom && !canEndRoom) {
        setTrainingExitState({
          reason: 'left',
          roomTitle: sessionContext?.title || '',
        });
      } else if (trainingTicket && !isAuthenticated) {
        navigate(localizedPath('/', locale), { replace: true });
      } else {
        navigateAfterLearnerExit(sessionContext);
      }
      return;
    }
    try {
      const activeRoom = resolvedRoomId || roomId;
      const stateParams = new URLSearchParams();
      const exitChildId = selectExitChildId(activeChildId, asStudent);
      if (exitChildId) stateParams.set('asStudent', exitChildId);
      if (effectiveSharedIds.length >= 2) stateParams.set('asStudents', effectiveSharedIds.join(','));
      if (inviteParam) stateParams.set('invite', inviteParam);
      const querySuffix = stateParams.toString() ? `?${stateParams.toString()}` : '';
      const extraHeaders = {};
      if (inviteParam) extraHeaders['X-Room-Invite'] = inviteParam;
      if (trainingTicket) extraHeaders.Authorization = `Bearer ${trainingTicket}`;
      const st = await api.get(
        '/api/live/sessions/' + encodeURIComponent(activeRoom) + '/state' + querySuffix,
        { auth: !trainingTicket, ...(Object.keys(extraHeaders).length > 0 ? { headers: extraHeaders } : {}) }
      );
      if (st?.sessionEnded || st?.classroomState?.controls?.sessionEnded) {
        handleRemoteSessionEnded(st.sessionContext || sessionContext);
        return;
      }
    } catch {
      // ignore
    }
    if (isTrainingRoom && !canEndRoom) {
      setTrainingExitState({
        reason: 'ended',
        roomTitle: sessionContext?.title || '',
      });
    } else if (trainingTicket && !isAuthenticated) {
      navigate(localizedPath('/', locale), { replace: true });
    } else {
      navigateAfterLearnerExit(sessionContext);
    }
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
        isChildParticipant={isChildParticipant}
        isChildExperience={isChildExperience}
        currentUserId={effectiveUserId}
        participantName={participantName}
        roomId={resolvedRoomId || roomId}
        sessionContext={sessionContext}
        initialServerState={initialClassroomState}
        initialPermissions={serverPermissions}
        inviteToken={inviteParam}
        authTokenOverride={trainingTicket}
        onEndAndEvaluate={canEndRoom ? handleEndAndEvaluate : null}
        onStudentVoluntaryLeave={() => {
          studentVoluntaryLeaveRef.current = true;
        }}
        onBackToDashboard={() => {
          if (isTrainingRoom && !canEndRoom) {
            setTrainingExitState({
              reason: 'left',
              roomTitle: sessionContext?.title || '',
            });
          } else if (trainingTicket && !isAuthenticated) {
            navigate(localizedPath('/', locale), { replace: true });
          } else {
            navigateAfterLearnerExit(sessionContext);
          }
        }}
        onRemoteSessionEnded={handleRemoteSessionEnded}
        isEmbeddedMobile={isEmbeddedMobile}
        asStudent={activeChildId || asStudent}
        asStudentId={activeChildId || asStudent}
        asStudentsIds={effectiveSharedIds}
        sharedChildren={sharedChildren}
        activeChildId={activeChildId}
        onSelectActiveChild={handleSelectActiveChild}
      />
    </LiveKitRoom>
  );
}
