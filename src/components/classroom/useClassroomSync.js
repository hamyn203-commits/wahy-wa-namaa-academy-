import { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE_URL } from '../../config';
import { getAccessToken, refreshAccessToken } from '../../lib/authSession';
import api from '../../lib/api';
import { normalizeClassroomActionError } from './classroomActionError';

function toClassroomActionError(error, fallbackMessage) {
  const info = normalizeClassroomActionError(error, fallbackMessage);
  return Object.assign(new Error(info.message), info);
}

function unconfirmedUpdateError(message) {
  return Object.assign(new Error(message), { status: 502, code: 'UNCONFIRMED_STATE_UPDATE' });
}

const INITIAL_CLASSROOM_STATE = {
  mushaf: {
    page: 1,
    surahNumber: 1,
    ayahKey: '',
    wordIndex: -1,
    wordText: '',
    spotlightWord: '',
    displayMode: 'stream',
    hifzVeilMode: 'none',
    peekWordKey: '',
    peekExpiresAt: 0,
    allowIndependent: false,
    studentPointer: null,
    qariAudio: { reciter: 'Husary_Muallim_128kbps', surah: 1, ayah: 1, repeat: 1, playing: false, nonce: 0 },
    pinnedMistakes: [],
  },
  tajweedLab: {
    activeModal: 'none',
    metronome: { counts: 4, tempo: 'tadweer', active: false, nonce: 0 },
    selectedLetter: 'ق',
    qaidaLetter: 'ب',
    qaidaHaraka: 'fatha',
    ritualType: 'none',
  },
  activeGame: {
    roundId: '',
    status: 'idle',
    mode: 'missing_word',
    prompt: '',
    surahName: '',
    ayahNumber: 0,
    words: [],
    options: [],
    correctAnswer: '',
    explanation: '',
    durationSec: 25,
    startedAt: 0,
    submissions: [],
  },
  engagement: {
    totalStars: 0,
    studentStars: {},
    lastReaction: null,
    activeListenerAlerts: [],
    visitedPages: [1],
    resolvedMistakesCount: 0,
  },
  whiteboard: {
    mode: 'ayah',
    permission: 'teacher_only',
    boardsFrozen: false,
    delegatedStudentId: '',
    delegatedStudentName: '',
    featuredStudentId: '',
    ayahText: '',
    compareText: '',
    stripTashkeel: false,
    syllableMode: false,
    tracingLetter: 'ب',
    strokes: [],
    stamps: [],
    studentBoards: {},
    teleportNonce: 0,
  },
  circleQueue: {
    activeReciterId: '',
    activeReciterName: '',
    turnStartedAt: 0,
    turnDurationSec: 240,
    timerPaused: false,
    pausedRemainingSec: 0,
    queue: [],
    completedStudentIds: [],
    timeSpentByStudent: {},
  },
  chat: {
    pinnedNotice: '',
    messages: [],
  },
  controls: {
    activeStageTab: 'mushaf',
    followTeacherTab: true,
    micPolicy: 'open',
    activeReciterUserId: '',
    cameraPolicy: 'open',
    chatMode: 'teacher_only',
    allowHandRaise: true,
    studentPointerAllowed: false,
    sessionEnded: false,
    endedAtMs: 0,
  },
  moderation: {
    roomLocked: false,
    admittedStudentIds: [],
    mutedStudentIds: [],
    removedStudentIds: [],
  },
  workflow: {
    profileKey: 'private',
    activeStepId: 'opening',
    completedStepIds: [],
    stepStartedAtMs: 0,
  },
  updatedAtMs: 0,
};

const SAFE_PUBLIC_MUSHAF_KEYS = [
  'page',
  'surahNumber',
  'ayahKey',
  'wordIndex',
  'wordText',
  'spotlightWord',
  'displayMode',
  'hifzVeilMode',
  'allowIndependent',
];
const VALID_PUBLIC_STAGE_TABS = new Set(['mushaf', 'whiteboard', 'tajweed', 'game']);

function extractOptimisticBroadcast(patch) {
  if (!patch || typeof patch !== 'object') return null;
  let publicMushaf = null;
  let publicWorkflow = null;
  let publicStageTab = '';

  if (patch.mushaf && typeof patch.mushaf === 'object') {
    const picked = {};
    for (const key of SAFE_PUBLIC_MUSHAF_KEYS) {
      if (patch.mushaf[key] !== undefined) {
        picked[key] = patch.mushaf[key];
      }
    }
    if (Object.keys(picked).length > 0) {
      publicMushaf = picked;
    }
  }

  if (patch.workflow && typeof patch.workflow === 'object') {
    const requestedStep = String(patch.workflow.setStepId || patch.workflow.activeStepId || '').trim();
    if (requestedStep) {
      publicWorkflow = { activeStepId: requestedStep };
    }
  }

  if (
    patch.controls &&
    typeof patch.controls === 'object' &&
    VALID_PUBLIC_STAGE_TABS.has(patch.controls.activeStageTab)
  ) {
    publicStageTab = patch.controls.activeStageTab;
  }

  if (!publicMushaf && !publicWorkflow && !publicStageTab) return null;
  return { publicMushaf, publicWorkflow, publicStageTab };
}

/**
 * محرك المزامنة المزدوج للغرفة المباشرة (LiveKit DataChannel + REST State Sync)
 */
export default function useClassroomSync({
  roomId,
  room = null,
  localParticipant = null,
  isHost = false,
  canHostMutate = undefined,
  canActAsLearner = undefined,
  isTrainingRoom = false,
  inviteToken = '',
  authTokenOverride = '',
  isObserver = false,
  initialServerState = null,
  primaryStudentUserId = '',
  asStudent = '',
  asStudentId = '',
  asStudentsIds = [],
}) {
  const effectiveCanHostMutate = canHostMutate !== undefined ? Boolean(canHostMutate) : Boolean(isHost);
  const effectiveCanActAsLearner = canActAsLearner !== undefined ? Boolean(canActAsLearner) : (!isObserver && !isHost);
  const effectiveAsStudent = String(asStudentId || asStudent || '').trim();
  const cleanInvite = String(inviteToken || '').trim();
  const cleanAuthOverride = String(authTokenOverride || '').trim();
  const normalizedSharedIds = Array.isArray(asStudentsIds)
    ? asStudentsIds.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  const sharedIdsParam = normalizedSharedIds.length >= 2 ? normalizedSharedIds.join(',') : '';
  const stateParams = new URLSearchParams();
  if (effectiveAsStudent) stateParams.set('asStudent', effectiveAsStudent);
  if (sharedIdsParam) stateParams.set('asStudents', sharedIdsParam);
  if (cleanInvite) stateParams.set('invite', cleanInvite);
  const stateQuery = stateParams.toString() ? `?${stateParams.toString()}` : '';
  const buildReqOpts = useCallback(
    (extraHeaders = {}) => {
      const headers = { ...extraHeaders };
      if (cleanInvite) headers['X-Room-Invite'] = cleanInvite;
      if (cleanAuthOverride) headers.Authorization = `Bearer ${cleanAuthOverride}`;
      return {
        auth: !cleanAuthOverride,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      };
    },
    [cleanInvite, cleanAuthOverride]
  );
  const [classroomState, setClassroomState] = useState(() => initialServerState || INITIAL_CLASSROOM_STATE);
  const [studentOpenMistakes, setStudentOpenMistakes] = useState([]);
  const [syncConnected, setSyncConnected] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(() => Boolean(initialServerState?.controls?.sessionEnded));
  const [removedFromRoom, setRemovedFromRoom] = useState(() => Boolean(initialServerState?.capabilities?.isRemoved));
  const [syncedSessionContext, setSyncedSessionContext] = useState(null);
  const [syncedPermissions, setSyncedPermissions] = useState(null);
  const latestVersionRef = useRef(initialServerState?.updatedAtMs || 0);
  const lastFastSyncTsRef = useRef(0);
  const confirmedStateRef = useRef(initialServerState || INITIAL_CLASSROOM_STATE);

  const applyIncomingState = useCallback((incoming) => {
    if (!incoming || typeof incoming !== 'object') return;
    const incomingTs = Number(incoming.updatedAtMs) || 0;
    if (incomingTs > 0 && incomingTs < latestVersionRef.current) {
      return;
    }
    if (incoming.controls?.sessionEnded) {
      setSessionEnded(true);
    }
    if (!isHost && incoming.capabilities?.isRemoved) {
      setRemovedFromRoom(true);
    }
    if (incomingTs > latestVersionRef.current) {
      latestVersionRef.current = incomingTs;
    }
    const confirmed = confirmedStateRef.current;
    const next = {
      ...confirmed,
      ...incoming,
      mushaf: { ...confirmed.mushaf, ...(incoming.mushaf || {}) },
      tajweedLab: { ...confirmed.tajweedLab, ...(incoming.tajweedLab || {}) },
      activeGame: { ...confirmed.activeGame, ...(incoming.activeGame || {}) },
      engagement: { ...confirmed.engagement, ...(incoming.engagement || {}) },
      whiteboard: { ...confirmed.whiteboard, ...(incoming.whiteboard || {}) },
      circleQueue: { ...confirmed.circleQueue, ...(incoming.circleQueue || {}) },
      chat: { ...confirmed.chat, ...(incoming.chat || {}) },
      controls: { ...confirmed.controls, ...(incoming.controls || {}) },
      moderation: { ...(confirmed.moderation || {}), ...(incoming.moderation || {}) },
      workflow: { ...(confirmed.workflow || {}), ...(incoming.workflow || {}) },
    };
    if (!isHost) {
      delete next.hostSignals;
    }
    confirmedStateRef.current = next;
    setClassroomState(next);
  }, [isHost]);

  const fetchServerState = useCallback(async (force = false) => {
    if (!roomId) return null;
    try {
      const res = await api.get(
        `/api/live/sessions/${encodeURIComponent(roomId)}/state${stateQuery}`,
        buildReqOpts(effectiveAsStudent ? { 'X-Child-Participant': effectiveAsStudent } : {})
      );
      if (res?.sessionContext) {
        setSyncedSessionContext(res.sessionContext);
      }
      if (res?.permissions) {
        setSyncedPermissions(res.permissions);
      }
      if (res?.sessionEnded || res?.classroomState?.controls?.sessionEnded) {
        setSessionEnded(true);
      }
      if (res?.classroomState) {
        applyIncomingState(res.classroomState, force);
        setSyncConnected(true);
      }
      return res;
    } catch (err) {
      if (!effectiveCanHostMutate && (err?.code === 'STUDENT_REMOVED_FROM_ROOM' || err?.data?.code === 'STUDENT_REMOVED_FROM_ROOM')) {
        setRemovedFromRoom(true);
      }
      if (!sseConnected) {
        setSyncConnected(false);
      }
      return null;
    }
  }, [roomId, applyIncomingState, sseConnected, effectiveCanHostMutate, stateQuery, effectiveAsStudent, buildReqOpts]);

  useEffect(() => {
    fetchServerState(true);
  }, [fetchServerState]);

  // Real-time Server-Sent Events (SSE) push channel (< 50ms sync even without WebRTC/LiveKit)
  useEffect(() => {
    if (!roomId || typeof window === 'undefined') return undefined;
    let cancelled = false;
    let currentAbort = null;
    let reconnectTimer = null;
    let authRefreshAttempts = 0;
    let refreshedToken = '';

    const connectStream = async () => {
      if (cancelled) return;
      let shouldReconnect = true;

      try {
        while (!cancelled) {
          const controller = new AbortController();
          currentAbort = controller;
          let token = cleanAuthOverride || refreshedToken || getAccessToken();
          if (!token) {
            authRefreshAttempts += 1;
            try {
              token = await refreshAccessToken();
              if (token) refreshedToken = token;
            } catch {
              token = null;
            }
          }
          if (cancelled) return;

          const baseUrl = String(API_BASE_URL || '').replace(/\/$/, '');
          const url = `${baseUrl}/api/live/sessions/${encodeURIComponent(roomId)}/stream${stateQuery}`;
          const headers = { Accept: 'text/event-stream' };
          if (token) headers.Authorization = `Bearer ${token}`;
          if (effectiveAsStudent) headers['X-Child-Participant'] = effectiveAsStudent;
          if (cleanInvite) headers['X-Room-Invite'] = cleanInvite;

          const res = await fetch(url, {
            method: 'GET',
            headers,
            credentials: 'include',
            cache: 'no-store',
            signal: controller.signal,
          });

          if (!res.ok || !res.body) {
            setSseConnected(false);
            if (res.status === 401 && !cleanAuthOverride && authRefreshAttempts < 1) {
              authRefreshAttempts += 1;
              try {
                const nextToken = await refreshAccessToken();
                if (cancelled) return;
                if (nextToken) {
                  refreshedToken = nextToken;
                  continue;
                }
              } catch {
                // Refresh failed: stop reconnecting with an expired session.
              }
            }
            shouldReconnect = ![401, 403, 404].includes(res.status);
            return;
          }

          // A live stream confirms auth; allow one refresh on a future expiry.
          authRefreshAttempts = 0;
          refreshedToken = '';
          setSseConnected(true);
          setSyncConnected(true);

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split('\n\n');
            buffer = blocks.pop() || '';

            for (const block of blocks) {
              const lines = block.split('\n');
              for (const line of lines) {
                if (line.startsWith('data:')) {
                  const rawJson = line.slice(5).trim();
                  if (!rawJson) continue;
                  try {
                    const parsed = JSON.parse(rawJson);
                    if (parsed?.sessionContext) {
                      setSyncedSessionContext(parsed.sessionContext);
                    }
                    if (parsed?.permissions) {
                      setSyncedPermissions(parsed.permissions);
                    }
                    if (parsed?.sessionEnded || parsed?.classroomState?.controls?.sessionEnded) {
                      setSessionEnded(true);
                    }
                    if (parsed?.classroomState) {
                      applyIncomingState(parsed.classroomState, false);
                    }
                  } catch {
                    // ignore malformed frame
                  }
                }
              }
            }
          }
          break;
        }
      } catch {
        // aborted or disconnected
      } finally {
        if (!cancelled) {
          setSseConnected(false);
          if (shouldReconnect) {
            reconnectTimer = setTimeout(connectStream, 2500);
          }
        }
      }
    };

    connectStream();

    return () => {
      cancelled = true;
      setSseConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (currentAbort) {
        try {
          currentAbort.abort();
        } catch {
          // ignore
        }
      }
    };
  }, [roomId, applyIncomingState, stateQuery, effectiveAsStudent, cleanAuthOverride, cleanInvite]);

  // Safety fallback polling: quiet (12s) when SSE or LiveKit is active; fast (2.5s) only if both are offline
  useEffect(() => {
    if (!roomId) return undefined;
    const isInteractiveLive =
      classroomState.activeGame?.status === 'active' ||
      classroomState.whiteboard?.permission === 'all_miniboards' ||
      classroomState.whiteboard?.permission === 'delegated';
    const intervalMs = sseConnected ? 12000 : !room || isInteractiveLive ? 2500 : 6000;
    const timer = setInterval(() => {
      fetchServerState(false);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [roomId, room, sseConnected, classroomState.activeGame?.status, classroomState.whiteboard?.permission, fetchServerState]);

  // Listen to instant LiveKit DataChannel CLASSROOM_SYNC broadcasts
  useEffect(() => {
    if (!room) return undefined;
    const onData = (payload, participant) => {
      try {
        const msg = JSON.parse(new TextDecoder().decode(payload));
        if (msg?.type === 'CLASSROOM_SYNC') {
          const senderId = String(participant?.identity || '');
          const fromHost = senderId.startsWith('teacher:') || senderId.startsWith('admin:');
          if (fromHost && (msg.roomEnded || msg.state?.controls?.sessionEnded)) {
            setSessionEnded(true);
          }
          if (msg.nudge === 'REFRESH_STATE') {
            fetchServerState(true);
          }
          if (fromHost && !isHost) {
            const packetTs = Number(msg.ts) || 0;
            const matchesCanonical = Number.isFinite(msg.baseVersion)
              ? msg.baseVersion >= latestVersionRef.current
              : packetTs > latestVersionRef.current;
            if (Number.isFinite(packetTs) && packetTs > lastFastSyncTsRef.current && matchesCanonical) {
              lastFastSyncTsRef.current = packetTs;
              if (msg.publicMushaf || msg.publicWorkflow || msg.publicStageTab) {
                setClassroomState((prev) => ({
                  ...prev,
                  ...(msg.publicMushaf ? { mushaf: { ...prev.mushaf, ...msg.publicMushaf } } : {}),
                  ...(msg.publicWorkflow
                    ? { workflow: { ...(prev.workflow || {}), ...msg.publicWorkflow } }
                    : {}),
                  ...(msg.publicStageTab
                    ? { controls: { ...prev.controls, activeStageTab: msg.publicStageTab } }
                    : {}),
                }));
              }
            }
          }
        }
      } catch {
        // ignore non-JSON payloads
      }
    };
    room.on('dataReceived', onData);
    return () => room.off('dataReceived', onData);
  }, [room, isHost, applyIncomingState, fetchServerState]);

  const activeReciterCleanId = String(
    classroomState?.circleQueue?.activeReciterId || ''
  ).replace(/^student:/, '');
  const effectiveStudentUserId =
    isHost && activeReciterCleanId ? activeReciterCleanId : primaryStudentUserId;

  // Load Student Memory HUD (open mistakes from previous sessions) for Teacher or Student
  const refreshStudentMemory = useCallback(async () => {
    if (isTrainingRoom || !effectiveStudentUserId) return;
    try {
      const data = await api.get(`/api/mushaf-progress/student/${encodeURIComponent(effectiveStudentUserId)}`, { auth: true });
      const openList = Array.isArray(data?.annotations)
        ? data.annotations.filter((a) => !a.resolved).slice(0, 12)
        : [];
      setStudentOpenMistakes(openList);
    } catch {
      // non-blocking if student has no MushafProgress yet
    }
  }, [effectiveStudentUserId, isTrainingRoom]);

  useEffect(() => {
    refreshStudentMemory();
  }, [refreshStudentMemory]);

  const publishRealtimePacket = useCallback((packet) => {
    if (!room || !localParticipant?.localParticipant) return;
    try {
      localParticipant.localParticipant.publishData(
        new TextEncoder().encode(JSON.stringify(packet)),
        { reliable: true }
      );
    } catch {
      // fallback handled by server state polling
    }
  }, [room, localParticipant]);

  const updateClassroomState = useCallback(async (patch) => {
    if (!effectiveCanHostMutate || !roomId) {
      return {
        ok: false,
        error: {
          status: 403,
          code: 'CLASSROOM_MUTATION_NOT_ALLOWED',
          retryable: false,
          isNetwork: false,
          message: 'Not allowed to update classroom state.',
        },
        classroomState: confirmedStateRef.current,
      };
    }
    const fastSync = extractOptimisticBroadcast(patch);
    const packetTs = fastSync ? Math.max(Date.now(), lastFastSyncTsRef.current + 1) : 0;
    if (fastSync) {
      lastFastSyncTsRef.current = packetTs;
      setClassroomState((prev) => ({
        ...prev,
        ...(fastSync.publicMushaf ? { mushaf: { ...prev.mushaf, ...fastSync.publicMushaf } } : {}),
        ...(fastSync.publicWorkflow
          ? { workflow: { ...(prev.workflow || {}), ...fastSync.publicWorkflow } }
          : {}),
        ...(fastSync.publicStageTab
          ? { controls: { ...prev.controls, activeStageTab: fastSync.publicStageTab } }
          : {}),
      }));
      // Instant (<80ms) public-safe projection over LiveKit DataChannel; never leaks game answers, chat, or student boards
      publishRealtimePacket({
        type: 'CLASSROOM_SYNC',
        ts: packetTs,
        baseVersion: latestVersionRef.current,
        ...(fastSync.publicMushaf ? { publicMushaf: fastSync.publicMushaf } : {}),
        ...(fastSync.publicWorkflow ? { publicWorkflow: fastSync.publicWorkflow } : {}),
        ...(fastSync.publicStageTab ? { publicStageTab: fastSync.publicStageTab } : {}),
      });
    }
    try {
      const res = await api.patch(
        `/api/live/sessions/${encodeURIComponent(roomId)}/state${stateQuery}`,
        patch,
        buildReqOpts()
      );
      if (!res?.classroomState) {
        throw unconfirmedUpdateError('Server did not confirm the classroom state update.');
      }
      applyIncomingState(res.classroomState);
      // Never broadcast raw host state over WebRTC DataChannel (protects game answers, private chat & student boards)
      publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
      return { ok: true, classroomState: res.classroomState, updatedAtMs: res.classroomState.updatedAtMs };
    } catch (error) {
      const failure = normalizeClassroomActionError(error, 'Could not update classroom state.');
      if (fastSync) {
        if (lastFastSyncTsRef.current === packetTs) {
          setClassroomState(confirmedStateRef.current);
        }
        publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
        await fetchServerState(false);
      } else if (failure.status === 409) {
        // Room state moved underneath us: reconcile before offering a retry.
        await fetchServerState(false);
      }
      return { ok: false, error: failure, classroomState: confirmedStateRef.current };
    }
  }, [effectiveCanHostMutate, roomId, stateQuery, buildReqOpts, applyIncomingState, publishRealtimePacket, fetchServerState]);

  const submitGameAnswer = useCallback(async (answer) => {
    if (!effectiveCanActAsLearner || !roomId) return null;
    const actionHeaders = {};
    if (effectiveAsStudent) actionHeaders['X-Child-Participant'] = effectiveAsStudent;
    if (sharedIdsParam) actionHeaders['X-Shared-Children'] = sharedIdsParam;
    let res;
    try {
      res = await api.post(
        `/api/live/sessions/${encodeURIComponent(roomId)}/game-answer${stateQuery}`,
        { answer },
        buildReqOpts(actionHeaders)
      );
    } catch (error) {
      if (Number(error?.status) === 409 && error?.code !== 'SESSION_ENDED') {
        // Already answered (or another canonical conflict): refresh the round so the UI mirrors the server.
        await fetchServerState(true);
      }
      throw error;
    }
    if (!res?.classroomState || !res?.submission) {
      throw unconfirmedUpdateError('Server did not confirm the game answer.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res.submission;
  }, [effectiveCanActAsLearner, roomId, applyIncomingState, publishRealtimePacket, stateQuery, effectiveAsStudent, sharedIdsParam, buildReqOpts, fetchServerState]);

  const ringListenerBell = useCallback(async (page, ayahKey) => {
    if (!effectiveCanActAsLearner || !roomId) return null;
    const actionHeaders = {};
    if (effectiveAsStudent) actionHeaders['X-Child-Participant'] = effectiveAsStudent;
    if (sharedIdsParam) actionHeaders['X-Shared-Children'] = sharedIdsParam;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/listener-bell${stateQuery}`,
      { page, ayahKey },
      buildReqOpts(actionHeaders)
    );
    if (!res?.classroomState || !res?.alert) {
      throw unconfirmedUpdateError('Server did not confirm the listener alert.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res.alert;
  }, [effectiveCanActAsLearner, roomId, applyIncomingState, publishRealtimePacket, stateQuery, effectiveAsStudent, sharedIdsParam, buildReqOpts]);

  const submitWhiteboardStudentAction = useCallback(async (actionPayload) => {
    if (!effectiveCanActAsLearner || !roomId) return null;
    const actionHeaders = {};
    if (effectiveAsStudent) actionHeaders['X-Child-Participant'] = effectiveAsStudent;
    if (sharedIdsParam) actionHeaders['X-Shared-Children'] = sharedIdsParam;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/whiteboard-action${stateQuery}`,
      actionPayload,
      buildReqOpts(actionHeaders)
    );
    if (!res?.classroomState) {
      throw unconfirmedUpdateError('Server did not confirm the whiteboard action.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res.classroomState;
  }, [effectiveCanActAsLearner, roomId, applyIncomingState, publishRealtimePacket, stateQuery, effectiveAsStudent, sharedIdsParam, buildReqOpts]);

  const submitStudentPointer = useCallback(async (pointerPayload) => {
    if (!effectiveCanActAsLearner || !roomId) return null;
    const actionHeaders = {};
    if (effectiveAsStudent) actionHeaders['X-Child-Participant'] = effectiveAsStudent;
    if (sharedIdsParam) actionHeaders['X-Shared-Children'] = sharedIdsParam;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/student-pointer${stateQuery}`,
      pointerPayload,
      buildReqOpts(actionHeaders)
    );
    if (!res?.classroomState) {
      throw unconfirmedUpdateError('Server did not confirm the student pointer.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res.classroomState;
  }, [effectiveCanActAsLearner, roomId, applyIncomingState, publishRealtimePacket, stateQuery, effectiveAsStudent, sharedIdsParam, buildReqOpts]);

  const toggleStudentHandRaise = useCallback(async (raised) => {
    if (!effectiveCanActAsLearner || !roomId) return null;
    const actionHeaders = {};
    if (effectiveAsStudent) actionHeaders['X-Child-Participant'] = effectiveAsStudent;
    if (sharedIdsParam) actionHeaders['X-Shared-Children'] = sharedIdsParam;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/hand-raise${stateQuery}`,
      { raised: Boolean(raised) },
      buildReqOpts(actionHeaders)
    );
    if (!res?.classroomState) {
      throw unconfirmedUpdateError('Server did not confirm the hand-raise update.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res;
  }, [effectiveCanActAsLearner, roomId, applyIncomingState, publishRealtimePacket, stateQuery, effectiveAsStudent, sharedIdsParam, buildReqOpts]);

  const sendClassroomChatMessage = useCallback(async ({ text, replyToStudentId = '' }) => {
    if (isObserver || !roomId) return null;
    const actionHeaders = {};
    if (effectiveAsStudent) actionHeaders['X-Child-Participant'] = effectiveAsStudent;
    if (sharedIdsParam) actionHeaders['X-Shared-Children'] = sharedIdsParam;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/chat${stateQuery}`,
      { text, replyToStudentId },
      buildReqOpts(actionHeaders)
    );
    if (!res?.classroomState || !res?.messageItem) {
      throw unconfirmedUpdateError('Server did not confirm the chat message.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res.messageItem;
  }, [isObserver, roomId, applyIncomingState, publishRealtimePacket, stateQuery, effectiveAsStudent, sharedIdsParam, buildReqOpts]);

  const pinStudentMistake = useCallback(async ({ surahNumber, surahName, ayahNumber, wordText, type, note = '', studentId = '', studentName = '', annotationId: existingAnnotationId = '' }) => {
    if (!effectiveCanHostMutate) {
      return {
        ok: false,
        error: {
          status: 403,
          code: 'CLASSROOM_MUTATION_NOT_ALLOWED',
          retryable: false,
          isNetwork: false,
          message: 'Not allowed to pin notes.',
        },
        annotationId: '',
      };
    }
    const targetSid = studentId || effectiveStudentUserId;
    let annotationId = String(existingAnnotationId || '');
    let annotationError = null;
    if (!isTrainingRoom && targetSid && !annotationId) {
      try {
        const saved = await api.post(
          `/api/mushaf-progress/student/${encodeURIComponent(targetSid)}/annotations`,
          { surahNumber, surahName, ayahNumber, wordText, type, note },
          { auth: true }
        );
        annotationId = String(saved?.annotation?._id || '');
        refreshStudentMemory();
      } catch (error) {
        // Keep the in-room pin resilient, but report the failed student-log save truthfully.
        annotationError = normalizeClassroomActionError(error, 'Could not save the note in the student log.');
      }
    }
    const result = await updateClassroomState({
      pinnedMistake: {
        surahNumber,
        surahName,
        ayahNumber,
        wordText,
        type,
        note,
        studentId: targetSid,
        studentName,
        annotationId,
      },
    });
    if (!result?.ok) {
      const error = toClassroomActionError(result?.error || {}, 'Could not save the note.');
      error.annotationId = annotationId;
      throw error;
    }
    if (annotationError) {
      return { ok: false, error: annotationError, annotationId, partial: true };
    }
    return { ok: true, annotationId };
  }, [effectiveCanHostMutate, isTrainingRoom, effectiveStudentUserId, updateClassroomState, refreshStudentMemory]);

  const undoOrResolveMistake = useCallback(async ({ mistakeId = '', annotationId = '', studentId = '' }) => {
    if (!effectiveCanHostMutate) {
      return {
        ok: false,
        error: {
          status: 403,
          code: 'CLASSROOM_MUTATION_NOT_ALLOWED',
          retryable: false,
          isNetwork: false,
          message: 'Not allowed to resolve notes.',
        },
      };
    }
    const targetSid = studentId || effectiveStudentUserId;
    if (!isTrainingRoom && targetSid && annotationId) {
      try {
        await api.patch(
          `/api/mushaf-progress/student/${encodeURIComponent(targetSid)}/annotations/${encodeURIComponent(annotationId)}`,
          { resolved: true },
          { auth: true }
        );
        refreshStudentMemory();
      } catch (error) {
        throw toClassroomActionError(error, 'Could not update the student log note.');
      }
    }
    if (mistakeId || annotationId) {
      const result = await updateClassroomState({
        removeMistakeId: mistakeId || annotationId,
        resolvedAnnotation: Boolean(annotationId),
      });
      if (!result?.ok) {
        throw toClassroomActionError(result?.error || {}, 'Could not resolve the note.');
      }
    }
    return { ok: true };
  }, [effectiveCanHostMutate, isTrainingRoom, effectiveStudentUserId, updateClassroomState, refreshStudentMemory]);

  const endClassroomForAll = useCallback(async () => {
    if (!effectiveCanHostMutate || !roomId) return false;
    try {
      await api.post(`/api/live/sessions/${encodeURIComponent(roomId)}/end${stateQuery}`, {}, buildReqOpts());
    } catch {
      try {
        await api.patch(
          `/api/live/sessions/${encodeURIComponent(roomId)}/live${stateQuery}`,
          { isLive: false, endSession: true },
          buildReqOpts()
        );
      } catch {
        return false;
      }
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', roomEnded: true });
    return true;
  }, [effectiveCanHostMutate, roomId, stateQuery, buildReqOpts, publishRealtimePacket]);

  const muteClassroomStudent = useCallback(async (studentId, muted = true) => {
    if (!effectiveCanHostMutate || !roomId || !studentId) {
      throw toClassroomActionError(
        { status: 403, code: 'CLASSROOM_MUTATION_NOT_ALLOWED' },
        'Not allowed to update student audio state.'
      );
    }
    const cleanId = String(studentId).replace(/^student:/, '').trim();
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(cleanId)}/mute${stateQuery}`,
      { muted: Boolean(muted) },
      buildReqOpts()
    );
    if (!res?.classroomState) {
      throw unconfirmedUpdateError('Server did not confirm the student audio update.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res;
  }, [effectiveCanHostMutate, roomId, stateQuery, buildReqOpts, applyIncomingState, publishRealtimePacket]);

  const removeClassroomStudent = useCallback(async (studentId, restore = false) => {
    if (!effectiveCanHostMutate || !roomId || !studentId) {
      throw toClassroomActionError(
        { status: 403, code: 'CLASSROOM_MUTATION_NOT_ALLOWED' },
        'Not allowed to update circle membership.'
      );
    }
    const cleanId = String(studentId).replace(/^student:/, '').trim();
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(cleanId)}/remove${stateQuery}`,
      { restore: Boolean(restore) },
      buildReqOpts()
    );
    if (!res?.classroomState) {
      throw unconfirmedUpdateError('Server did not confirm the membership update.');
    }
    applyIncomingState(res.classroomState, true);
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res;
  }, [effectiveCanHostMutate, roomId, stateQuery, buildReqOpts, applyIncomingState, publishRealtimePacket]);

  const applyExternalSnapshot = useCallback((snapshot) => {
    if (!snapshot) return;
    if (snapshot.sessionContext) setSyncedSessionContext(snapshot.sessionContext);
    if (snapshot.permissions) setSyncedPermissions(snapshot.permissions);
    if (snapshot.classroomState) {
      applyIncomingState(snapshot.classroomState, true);
      publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    }
  }, [applyIncomingState, publishRealtimePacket]);

  return {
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
    refreshStudentMemory,
  };
}
