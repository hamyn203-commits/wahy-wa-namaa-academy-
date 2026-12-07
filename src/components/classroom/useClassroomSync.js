import { useState, useEffect, useCallback, useRef } from 'react';
import { API_BASE_URL } from '../../config';
import { getAccessToken, refreshAccessToken } from '../../lib/authSession';
import api from '../../lib/api';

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
  updatedAtMs: 0,
};

/**
 * محرك المزامنة المزدوج للغرفة المباشرة (LiveKit DataChannel + REST State Sync)
 */
export default function useClassroomSync({
  roomId,
  room = null,
  localParticipant = null,
  isHost = false,
  isObserver = false,
  initialServerState = null,
  primaryStudentUserId = '',
  asStudent = '',
}) {
  const childQuery = asStudent ? `?asStudent=${encodeURIComponent(asStudent)}` : '';
  const [classroomState, setClassroomState] = useState(() => initialServerState || INITIAL_CLASSROOM_STATE);
  const [studentOpenMistakes, setStudentOpenMistakes] = useState([]);
  const [syncConnected, setSyncConnected] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(() => Boolean(initialServerState?.controls?.sessionEnded));
  const [removedFromRoom, setRemovedFromRoom] = useState(() => Boolean(initialServerState?.capabilities?.isRemoved));
  const [syncedSessionContext, setSyncedSessionContext] = useState(null);
  const latestVersionRef = useRef(initialServerState?.updatedAtMs || 0);

  const applyIncomingState = useCallback((incoming, force = false) => {
    if (!incoming || typeof incoming !== 'object') return;
    if (incoming.controls?.sessionEnded) {
      setSessionEnded(true);
    }
    if (!isHost && incoming.capabilities?.isRemoved) {
      setRemovedFromRoom(true);
    }
    const incomingTs = Number(incoming.updatedAtMs) || 0;
    if (!force && incomingTs > 0 && incomingTs < latestVersionRef.current) {
      return;
    }
    if (incomingTs > latestVersionRef.current) {
      latestVersionRef.current = incomingTs;
    }
    setClassroomState((prev) => {
      const next = {
        ...prev,
        ...incoming,
        mushaf: { ...prev.mushaf, ...(incoming.mushaf || {}) },
        tajweedLab: { ...prev.tajweedLab, ...(incoming.tajweedLab || {}) },
        activeGame: { ...prev.activeGame, ...(incoming.activeGame || {}) },
        engagement: { ...prev.engagement, ...(incoming.engagement || {}) },
        whiteboard: { ...prev.whiteboard, ...(incoming.whiteboard || {}) },
        circleQueue: { ...prev.circleQueue, ...(incoming.circleQueue || {}) },
        chat: { ...prev.chat, ...(incoming.chat || {}) },
        controls: { ...prev.controls, ...(incoming.controls || {}) },
        moderation: { ...(prev.moderation || {}), ...(incoming.moderation || {}) },
      };
      if (!isHost) {
        delete next.hostSignals;
      }
      return next;
    });
  }, [isHost]);

  const fetchServerState = useCallback(async (force = false) => {
    if (!roomId) return null;
    try {
      const res = await api.get(`/api/live/sessions/${encodeURIComponent(roomId)}/state${childQuery}`, { auth: true });
      if (res?.sessionContext) {
        setSyncedSessionContext(res.sessionContext);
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
      if (!isHost && (err?.code === 'STUDENT_REMOVED_FROM_ROOM' || err?.data?.code === 'STUDENT_REMOVED_FROM_ROOM')) {
        setRemovedFromRoom(true);
      }
      if (!sseConnected) {
        setSyncConnected(false);
      }
      return null;
    }
  }, [roomId, applyIncomingState, sseConnected, isHost, childQuery]);

  useEffect(() => {
    fetchServerState(true);
  }, [fetchServerState]);

  // Real-time Server-Sent Events (SSE) push channel (< 50ms sync even without WebRTC/LiveKit)
  useEffect(() => {
    if (!roomId || typeof window === 'undefined') return undefined;
    let cancelled = false;
    let currentAbort = null;
    let reconnectTimer = null;

    const connectStream = async () => {
      if (cancelled) return;
      const controller = new AbortController();
      currentAbort = controller;

      try {
        let token = getAccessToken();
        if (!token) {
          try {
            token = await refreshAccessToken();
          } catch {
            token = null;
          }
        }
        if (cancelled) return;

        const baseUrl = String(API_BASE_URL || '').replace(/\/$/, '');
        const url = `${baseUrl}/api/live/sessions/${encodeURIComponent(roomId)}/stream${childQuery}`;
        const headers = { Accept: 'text/event-stream' };
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch(url, {
          method: 'GET',
          headers,
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          setSseConnected(false);
          if (res.status === 401 && !cancelled) {
            try {
              await refreshAccessToken();
            } catch {
              // fallback to next cycle
            }
            if (!cancelled) {
              reconnectTimer = setTimeout(connectStream, 400);
            }
            return;
          }
          if (!cancelled && res.status !== 403 && res.status !== 404) {
            reconnectTimer = setTimeout(connectStream, 3500);
          }
          return;
        }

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
      } catch {
        // aborted or disconnected
      } finally {
        if (!cancelled) {
          setSseConnected(false);
          reconnectTimer = setTimeout(connectStream, 2500);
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
  }, [roomId, applyIncomingState, childQuery]);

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
          } else if (fromHost && msg.publicMushaf && !isHost) {
            setClassroomState((prev) => ({
              ...prev,
              mushaf: { ...prev.mushaf, ...msg.publicMushaf },
            }));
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
    if (!effectiveStudentUserId) return;
    try {
      const data = await api.get(`/api/mushaf-progress/student/${encodeURIComponent(effectiveStudentUserId)}`, { auth: true });
      const openList = Array.isArray(data?.annotations)
        ? data.annotations.filter((a) => !a.resolved).slice(0, 12)
        : [];
      setStudentOpenMistakes(openList);
    } catch {
      // non-blocking if student has no MushafProgress yet
    }
  }, [effectiveStudentUserId]);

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
    if (!isHost || !roomId) return null;
    try {
      const res = await api.patch(`/api/live/sessions/${encodeURIComponent(roomId)}/state`, patch, { auth: true });
      if (res?.classroomState) {
        applyIncomingState(res.classroomState, true);
        // Never broadcast raw host state over WebRTC DataChannel (protects game answers, private chat & student boards)
        publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
      }
      return res?.classroomState || null;
    } catch {
      return null;
    }
  }, [isHost, roomId, applyIncomingState, publishRealtimePacket]);

  const submitGameAnswer = useCallback(async (answer) => {
    if (isObserver || isHost || !roomId) return null;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/game-answer${childQuery}`,
      { answer },
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res?.submission || null;
  }, [isObserver, isHost, roomId, applyIncomingState, publishRealtimePacket, childQuery]);

  const ringListenerBell = useCallback(async (page, ayahKey) => {
    if (isObserver || isHost || !roomId) return null;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/listener-bell${childQuery}`,
      { page, ayahKey },
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res?.alert || null;
  }, [isObserver, isHost, roomId, applyIncomingState, publishRealtimePacket, childQuery]);

  const submitWhiteboardStudentAction = useCallback(async (actionPayload) => {
    if (isObserver || isHost || !roomId) return null;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/whiteboard-action${childQuery}`,
      actionPayload,
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res?.classroomState || null;
  }, [isObserver, isHost, roomId, applyIncomingState, publishRealtimePacket, childQuery]);

  const submitStudentPointer = useCallback(async (pointerPayload) => {
    if (isObserver || isHost || !roomId) return null;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/student-pointer${childQuery}`,
      pointerPayload,
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res?.classroomState || null;
  }, [isObserver, isHost, roomId, applyIncomingState, publishRealtimePacket, childQuery]);

  const toggleStudentHandRaise = useCallback(async (raised) => {
    if (isObserver || isHost || !roomId) return null;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/hand-raise${childQuery}`,
      { raised: Boolean(raised) },
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res || null;
  }, [isObserver, isHost, roomId, applyIncomingState, publishRealtimePacket, childQuery]);

  const sendClassroomChatMessage = useCallback(async ({ text, replyToStudentId = '' }) => {
    if (isObserver || !roomId) return null;
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/chat${childQuery}`,
      { text, replyToStudentId },
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
    }
    publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    return res?.messageItem || null;
  }, [isObserver, roomId, applyIncomingState, publishRealtimePacket, childQuery]);

  const pinStudentMistake = useCallback(async ({ surahNumber, surahName, ayahNumber, wordText, type, note = '', studentId = '', studentName = '' }) => {
    if (!isHost) return null;
    const targetSid = studentId || effectiveStudentUserId;
    let annotationId = '';
    if (targetSid) {
      try {
        const saved = await api.post(
          `/api/mushaf-progress/student/${encodeURIComponent(targetSid)}/annotations`,
          { surahNumber, surahName, ayahNumber, wordText, type, note },
          { auth: true }
        );
        annotationId = String(saved?.annotation?._id || '');
        refreshStudentMemory();
      } catch {
        // Still pin inside live room even if student scope save fails
      }
    }
    await updateClassroomState({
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
    return annotationId;
  }, [isHost, effectiveStudentUserId, updateClassroomState, refreshStudentMemory]);

  const undoOrResolveMistake = useCallback(async ({ mistakeId = '', annotationId = '', studentId = '' }) => {
    if (!isHost) return;
    const targetSid = studentId || effectiveStudentUserId;
    if (targetSid && annotationId) {
      try {
        await api.patch(
          `/api/mushaf-progress/student/${encodeURIComponent(targetSid)}/annotations/${encodeURIComponent(annotationId)}`,
          { resolved: true },
          { auth: true }
        );
        refreshStudentMemory();
      } catch {
        // ignore
      }
    }
    if (mistakeId || annotationId) {
      await updateClassroomState({
        removeMistakeId: mistakeId || annotationId,
        resolvedAnnotation: Boolean(annotationId),
      });
    }
  }, [isHost, effectiveStudentUserId, updateClassroomState, refreshStudentMemory]);

  const endClassroomForAll = useCallback(async () => {
    if (!isHost || !roomId) return false;
    publishRealtimePacket({
      type: 'CLASSROOM_SYNC',
      roomEnded: true,
    });
    try {
      await api.post(`/api/live/sessions/${encodeURIComponent(roomId)}/end`, {}, { auth: true });
      return true;
    } catch {
      try {
        await api.patch(
          `/api/live/sessions/${encodeURIComponent(roomId)}/live`,
          { isLive: false, endSession: true },
          { auth: true }
        );
        return true;
      } catch {
        return false;
      }
    }
  }, [isHost, roomId, publishRealtimePacket]);

  const muteClassroomStudent = useCallback(async (studentId, muted = true) => {
    if (!isHost || !roomId || !studentId) return null;
    const cleanId = String(studentId).replace(/^student:/, '').trim();
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(cleanId)}/mute`,
      { muted: Boolean(muted) },
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
      publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    }
    return res || null;
  }, [isHost, roomId, applyIncomingState, publishRealtimePacket]);

  const removeClassroomStudent = useCallback(async (studentId, restore = false) => {
    if (!isHost || !roomId || !studentId) return null;
    const cleanId = String(studentId).replace(/^student:/, '').trim();
    const res = await api.post(
      `/api/live/sessions/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(cleanId)}/remove`,
      { restore: Boolean(restore) },
      { auth: true }
    );
    if (res?.classroomState) {
      applyIncomingState(res.classroomState, true);
      publishRealtimePacket({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
    }
    return res || null;
  }, [isHost, roomId, applyIncomingState, publishRealtimePacket]);

  return {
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
    refreshStudentMemory,
  };
}
