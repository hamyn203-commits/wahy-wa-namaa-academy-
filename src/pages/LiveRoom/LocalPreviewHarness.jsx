// TEMPORARY local-only preview harness — delete after visual verification.
import { useEffect, useMemo, useState } from 'react';
import { ClassroomStageCore } from './LiveRoom';
import './LiveRoom.css';

export default function LocalPreviewHarness() {
  const [mountNow] = useState(() => Date.now());

  // Offline harness: keep the SSE stream pending so the reconnect loop never storms.
  useEffect(() => {
    if (window.__wnPreviewFetchPatched) return;
    window.__wnPreviewFetchPatched = true;
    const origFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/stream')) return new Promise(() => {});
      return origFetch(input, init);
    };
  }, []);
  const params = new URLSearchParams(window.location.search);
  const role = params.get('role') === 'teacher' ? 'teacher' : 'student';
  const tab = params.get('tab') || 'mushaf';
  const modal = params.get('modal') || 'none';
  const isHost = role === 'teacher';

  const initialServerState = useMemo(() => ({
    mushaf: {
      page: 1,
      surahNumber: 1,
      ayahKey: '1:2',
      wordIndex: 0,
      wordText: 'الْحَمْدُ',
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
      activeModal: modal,
      metronome: { counts: 4, tempo: 'tadweer', active: false, nonce: 0 },
      selectedLetter: 'ق',
      qaidaLetter: 'ب',
      qaidaHaraka: 'fatha',
      ritualType: 'none',
    },
    activeGame: { roundId: '', status: 'idle', mode: 'missing_word', words: [], options: [], submissions: [] },
    engagement: {
      totalStars: 12,
      studentStars: {},
      lastReaction: { id: 'r1', emoji: '🌟', label: 'ما شاء الله', stars: 1, timestamp: mountNow, targetName: 'أحمد' },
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
      activeReciterId: 'student:s1',
      activeReciterName: 'أحمد',
      turnStartedAt: mountNow - 65000,
      turnDurationSec: 240,
      timerPaused: false,
      pausedRemainingSec: 0,
      queue: [{ studentId: 's2', studentName: 'سارة' }],
      completedStudentIds: [],
      timeSpentByStudent: {},
    },
    chat: { pinnedNotice: '', messages: [] },
    controls: {
      activeStageTab: tab,
      followTeacherTab: true,
      micPolicy: 'open',
      activeReciterUserId: '',
      cameraPolicy: 'open',
      chatMode: 'teacher_only',
      allowHandRaise: true,
      studentPointerAllowed: false,
      startedAtMs: mountNow - 125000,
      sessionEnded: false,
      endedAtMs: 0,
    },
    moderation: {
      roomLocked: false,
      admittedStudentIds: ['s1', 's2'],
      mutedStudentIds: [],
      removedStudentIds: [],
    },
    updatedAtMs: mountNow,
  }), [ tab, modal, mountNow]);

  return (
    <ClassroomStageCore
      isHost={isHost}
      isObserver={false}
      currentUserId={isHost ? 'teacher:t1' : 's1'}
      participantName={isHost ? 'الشيخ محمود' : 'أحمد'}
      roomId="local-preview"
      sessionContext={{
        teacherName: 'الشيخ محمود',
        roster: [
          { userId: 's1', name: 'أحمد' },
          { userId: 's2', name: 'سارة' },
        ],
      }}
      initialServerState={initialServerState}
      hasLiveKitMedia={false}
      isEmbeddedMobile={false}
    />
  );
}