import { useMemo } from 'react';
import { TrackToggle } from '@livekit/components-react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Monitor,
  MonitorOff,
  Hand,
  Bell,
  MessageSquare,
  Shield,
  CheckCircle2,
  SkipForward,
  PhoneOff,
  Eye,
  Lock,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { extractArabicPersonBadge, fmtTpl } from './classroomQuranContent';
import { useTurnState } from './useTurnState';
import { formatTurnCountdown as formatCountdown } from './turnState.js';

/**
 * Crescent Halaqah Arc Dock — localized across all 9 supported academy locales.
 */
export default function CrescentHalaqahDock({
  roomProfile = null,
  isHost = false,
  canEndRoom,
  isTrainingRoom = false,
  isObserver = false,
  hasLiveKitMedia = false,
  currentUserId = '',
  participantName = '',
  teacherName = '',
  rosterStudents = [],
  participants = [],
  circleQueue = {},
  canUseMic = true,
  canUseCamera = true,
  micPolicy = 'open',
  cameraPolicy = 'open',
  allowHandRaise = true,
  observerPresent = false,
  roomLocked = false,
  mutedStudentIds = [],
  unreadCount = 0,
  bellSentNotice = false,
  isEmbeddedMobile = false,
  onHostQueueAction,
  onMuteStudent,
  onToggleHandRaise,
  onRingListenerBell,
  onOpenChat,
  onOpenPermissions,
  onExplainLockedMic,
  onExplainLockedCamera,
  onEndOrLeave,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const d = t.live?.dock || {};
  const tr = t.live?.trainingRoom || {};
  const resolvedCanEndRoom = canEndRoom !== undefined ? Boolean(canEndRoom) : Boolean(isHost);
  const showEndButton = resolvedCanEndRoom && (!isTrainingRoom || isHost);
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const showTurnArc = roomProfile ? Boolean(roomProfile?.features?.turnQueue) : true;
  const showHandRaise = Boolean(
    allowHandRaise && (roomProfile ? roomProfile?.features?.handRaise : true)
  );
  const showListenerBell = Boolean(
    allowHandRaise && (roomProfile ? roomProfile?.features?.listenerBell : true)
  );
  const studentFallback = d.studentFallback || t.live?.circle?.studentFallback || 'Student';
  const youLabel = d.youLabel || 'You';
  const reciterFallback = d.reciterFallback || 'Reciter';
  const resolvedTeacherName = teacherName || d.teacherFallback || t.live?.room?.roleTeacher || 'Tutor';

  const cleanMe = String(currentUserId || '').replace(/^student:/, '');
  const {
    activeReciterId,
    activeReciterName,
    timerPaused,
    waitingQueue,
    completedSet,
    timeSpentByStudent: timeSpentMap,
    secondsLeft,
  } = useTurnState(circleQueue);

  const studentsList = useMemo(() => {
    const map = new Map();
    for (const s of Array.isArray(rosterStudents) ? rosterStudents : []) {
      const bareId = String(s.userId || s.id || '').replace(/^student:/, '');
      if (!bareId) continue;
      // Never list the active host/practice-host again as a student seat beside their own Sheikh seat
      if (isHost && cleanMe && bareId === cleanMe) continue;
      const nm = s.name || studentFallback;
      const badge = extractArabicPersonBadge(nm, studentFallback.charAt(0) || 'S');
      map.set(bareId, {
        userId: bareId,
        name: badge.shortName || nm,
        initial: badge.initial,
      });
    }
    const onlineIds = new Set();
    for (const p of participants) {
      const rawId = String(p?.identity || '');
      if (!rawId || rawId.startsWith('teacher:') || rawId.startsWith('admin:') || rawId.startsWith('guardian:')) {
        continue;
      }
      if (rawId.startsWith('family:')) {
        const memberIds = rawId.slice('family:'.length).split('+').map((s) => s.trim()).filter(Boolean);
        for (const mid of memberIds) {
          onlineIds.add(mid);
        }
        continue;
      }
      const bareId = rawId.replace(/^student:/, '');
      onlineIds.add(bareId);
      if (!map.has(bareId)) {
        const nm = String(p.name || studentFallback).trim();
        map.set(bareId, {
          userId: bareId,
          name: nm,
          initial: nm.charAt(0) || studentFallback.charAt(0) || 'S',
        });
      }
    }
    if (!isHost && !isObserver && cleanMe && !map.has(cleanMe)) {
      const nm = String(participantName || youLabel).trim();
      const badge = extractArabicPersonBadge(nm, youLabel.charAt(0) || 'S');
      map.set(cleanMe, {
        userId: cleanMe,
        name: badge.shortName || nm,
        initial: badge.initial,
      });
    }
    return Array.from(map.values()).map((entry) => ({
      ...entry,
      isOnline: onlineIds.has(entry.userId),
    }));
  }, [rosterStudents, participants, isHost, isObserver, cleanMe, participantName, studentFallback, youLabel]);

  const activeReciterObj = useMemo(() => {
    if (!activeReciterId) return null;
    return (
      studentsList.find((s) => s.userId === activeReciterId) || {
        userId: activeReciterId,
        name: activeReciterName || reciterFallback,
        initial: (activeReciterName || reciterFallback).trim().charAt(0) || 'R',
      }
    );
  }, [activeReciterId, activeReciterName, studentsList, reciterFallback]);

  const sideStudents = useMemo(
    () => studentsList.filter((s) => s.userId !== activeReciterId).slice(0, 4),
    [studentsList, activeReciterId]
  );

  const myQueueIndex = cleanMe ? waitingQueue.findIndex((q) => q.studentId === cleanMe) : -1;
  const isMyHandRaised = myQueueIndex !== -1;
  const isMeReciting = Boolean(cleanMe && activeReciterId === cleanMe);
  const nextQueuedStudent = waitingQueue[0] || null;

  const sheikhDisplayName = isHost ? (participantName || resolvedTeacherName) : resolvedTeacherName;
  const sheikhBadge = useMemo(
    () => extractArabicPersonBadge(sheikhDisplayName, resolvedTeacherName.charAt(0) || 'T'),
    [sheikhDisplayName, resolvedTeacherName]
  );

  if (isObserver && !showTurnArc && isEmbeddedMobile) {
    return null;
  }

  return (
    <footer
      className={`wn-crescent-dock ${!showTurnArc ? 'is-slim-capsule' : ''}`}
      dir={resolvedDir}
      aria-label={d.dockAria || 'Circle dock and quick controls'}
    >
      {showTurnArc && (
        <>
          <svg className="wn-crescent-arc-svg" viewBox="0 0 920 92" fill="none" aria-hidden="true">
            <path
              d="M 36 82 Q 460 -10 884 82"
              stroke="var(--wn-gold)"
              strokeWidth="1.4"
              strokeDasharray="5 7"
              opacity="0.34"
            />
          </svg>

          <div className="wn-crescent-seats">
        {/* Completed student seats */}
        {sideStudents
          .filter((st) => completedSet.has(st.userId))
          .slice(0, 2)
          .map((st) => {
            const spentSec = Number(timeSpentMap[st.userId]) || 0;
            const mins = Math.max(1, Math.round(spentSec / 60));
            return (
              <button
                key={st.userId}
                type="button"
                disabled={!isHost}
                onClick={() =>
                  isHost &&
                  onHostQueueAction?.({
                    startReciter: { studentId: st.userId, studentName: st.name },
                  })
                }
                className="wn-seat-node is-outer"
                title={isHost ? fmtTpl(d.reassignTurnTitle || 'Return turn to {name}', { name: st.name }) : st.name}
              >
                <span className="wn-seat-avatar is-completed">
                  <span className="wn-seat-pill is-done">{d.completedPill || '✓ Done'}</span>
                  <span>{st.initial}</span>
                </span>
                <span className="wn-seat-name">{st.name.split(' ')[0]}</span>
                {isHost && spentSec > 0 && (
                  <span className="wn-seat-sub">{fmtTpl(d.minutesSpent || '{m}m', { m: mins })}</span>
                )}
              </button>
            );
          })}

        {/* Teacher / Sheikh seat */}
        <button
          type="button"
          onClick={() => (isHost ? onOpenPermissions?.() : undefined)}
          className={`wn-seat-node is-inner ${isHost ? 'cursor-pointer' : 'cursor-default'}`}
          title={isHost ? (d.managePermissionsTitle || 'Manage circle & mic permissions') : sheikhDisplayName}
        >
          <span className="wn-seat-avatar is-sheikh">
            <span className="wn-seat-pill is-host">
              {hasLiveKitMedia ? (d.sheikhLivePill || 'Tutor 🎙️') : (d.sheikhPill || 'Tutor')}
            </span>
            <span>{sheikhBadge.initial}</span>
          </span>
          <span className="wn-seat-name">{sheikhBadge.shortName || sheikhDisplayName}</span>
          {isHost && (
            <span className="wn-seat-sub">
              {roomLocked ? (d.permissionsLocked || '🔒 Permissions') : (d.permissionsLabel || 'Permissions')}
            </span>
          )}
        </button>

        {/* Center crest: Active reciter */}
        {activeReciterObj ? (
          <button
            type="button"
            disabled={!isHost}
            onClick={() => isHost && onHostQueueAction?.({ endRecitation: { markCompleted: true } })}
            className={`wn-seat-node is-center ${isHost ? 'cursor-pointer' : 'cursor-default'}`}
            title={isHost ? (d.completeReciterTitle || 'Mark current recitation as complete') : activeReciterObj.name}
          >
            <span className="wn-seat-avatar is-reciter">
              <span className="wn-seat-pill is-reciting">
                {timerPaused
                  ? (d.pausedPill || '⏸ Paused')
                  : isMeReciting
                    ? (d.yourTurnPill || 'Your turn')
                    : (d.recitingNowPill || 'Reciting')}{' '}
                • {formatCountdown(secondsLeft)}
              </span>
              <span>{activeReciterObj.initial}</span>
            </span>
            <span className="wn-seat-name is-highlight">
              {isMeReciting
                ? fmtTpl(d.meWithName || '{name} ({you})', { name: activeReciterObj.name.split(' ')[0], you: youLabel })
                : activeReciterObj.name}
            </span>
            {isHost ? (
              <span className="wn-seat-sub is-gold">{d.tapToCompleteSub || 'Tap to finish turn ✓'}</span>
            ) : (
              <span className="wn-seat-sub">{d.currentReciterSub || 'Current reciter'}</span>
            )}
          </button>
        ) : isHost && nextQueuedStudent ? (
          <button
            type="button"
            onClick={() => onHostQueueAction?.({ nextInQueue: true })}
            className="wn-seat-node is-center cursor-pointer"
          >
            <span className="wn-seat-avatar is-reciter">
              <span className="wn-seat-pill is-hand">{d.startTurnPill || 'Start turn'}</span>
              <SkipForward size={22} aria-hidden="true" />
            </span>
            <span className="wn-seat-name is-highlight">
              {fmtTpl(d.reciteStudentLabel || 'Recite: {name}', { name: nextQueuedStudent.studentName.split(' ')[0] })}
            </span>
          </button>
        ) : null}

        {/* Waiting / present student seats */}
        {sideStudents
          .filter((st) => !completedSet.has(st.userId))
          .slice(0, 2)
          .map((st) => {
            const qIdx = waitingQueue.findIndex((q) => q.studentId === st.userId);
            const inQueue = qIdx !== -1;
            const isSelf = st.userId === cleanMe;
            const spentSec = Number(timeSpentMap[st.userId]) || 0;
            const mins = Math.max(1, Math.round(spentSec / 60));
            return (
              <button
                key={st.userId}
                type="button"
                disabled={!isHost}
                onClick={() => {
                  if (isHost) {
                    onHostQueueAction?.({
                      startReciter: { studentId: st.userId, studentName: st.name },
                    });
                  }
                }}
                className={`wn-seat-node is-inner ${isHost ? 'cursor-pointer' : 'cursor-default'}`}
                title={isHost ? fmtTpl(d.giveTurnTitle || 'Give mic & turn to {name}', { name: st.name }) : st.name}
              >
                <span className={`wn-seat-avatar ${inQueue ? 'is-waiting' : ''}`}>
                  {inQueue && (
                    <span className="wn-seat-pill is-hand">
                      {fmtTpl(d.nextRankPill || '✋ Next #{rank}', { rank: qIdx + 1 })}
                    </span>
                  )}
                  <span>{st.initial}</span>
                </span>
                <span className="wn-seat-name">{isSelf ? youLabel : st.name.split(' ')[0]}</span>
                {isHost && (
                  <span className="wn-seat-sub">
                    {spentSec > 0
                      ? fmtTpl(d.minutesStartSub || '{m}m • Start', { m: mins })
                      : (d.tapToStartSub || 'Tap to start turn')}
                  </span>
                )}
              </button>
            );
          })}

        {/* Learner hand-raise & attentive listener bell */}
        {!isHost && !isObserver && showHandRaise && !isMeReciting && (
          <button
            type="button"
            onClick={() => onToggleHandRaise?.(!isMyHandRaised)}
            className="wn-seat-node is-outer cursor-pointer"
          >
            <span className={`wn-seat-avatar ${isMyHandRaised ? 'is-waiting' : ''}`}>
              {isMyHandRaised && <span className="wn-seat-pill is-hand">#{myQueueIndex + 1}</span>}
              <Hand size={20} aria-hidden="true" />
            </span>
            <span className="wn-seat-name">
              {isMyHandRaised ? (d.lowerHandLabel || 'Lower hand') : (d.requestTurnLabel || 'Request turn')}
            </span>
          </button>
        )}

        {!isHost && !isObserver && showListenerBell && (
          <button
            type="button"
            onClick={onRingListenerBell}
            className="wn-seat-node is-outer cursor-pointer"
            title={d.listenerBellTitle || 'Silently notify your tutor that you are following along'}
          >
            <span className="wn-seat-avatar">
              {bellSentNotice && <span className="wn-seat-pill is-done">✓</span>}
              <Bell size={19} aria-hidden="true" />
            </span>
            <span className="wn-seat-name">{d.attentiveListenerLabel || 'Attentive'}</span>
          </button>
        )}

        {/* Circle chat trigger */}
        <button
          type="button"
          onClick={onOpenChat}
          className="wn-seat-node is-outer cursor-pointer"
          aria-label={d.openChatAria || 'Open circle chat'}
        >
          <span className="wn-seat-avatar">
            {unreadCount > 0 && <span className="wn-seat-pill is-alert">{unreadCount}</span>}
            <MessageSquare size={19} aria-hidden="true" />
          </span>
          <span className="wn-seat-name">{d.circleChatLabel || t.live?.chat || 'Chat'}</span>
        </button>
      </div>
        </>
      )}

      {/* Compact media & leave capsule */}
      {(hasLiveKitMedia || !isEmbeddedMobile || !showTurnArc) && (
        <div className="wn-arc-media-capsule">
          {!isObserver && hasLiveKitMedia && (
            <>
              {canUseMic ? (
                <TrackToggle source="microphone" title={d.toggleMicTitle || 'Toggle microphone'}>
                  {(isEnabled) => (isEnabled ? <Mic size={17} /> : <MicOff size={17} />)}
                </TrackToggle>
              ) : (
                <button
                  type="button"
                  onClick={onExplainLockedMic}
                  className="wn-arc-mini-btn is-locked"
                >
                  <MicOff size={15} aria-hidden="true" />
                  <span>
                    {micPolicy === 'reciter_only'
                      ? (d.micForTurnLabel || 'Turn mic')
                      : (d.lockedLabel || 'Locked')}
                  </span>
                </button>
              )}

              {canUseCamera ? (
                <TrackToggle source="camera" title={d.toggleCameraTitle || 'Toggle camera'}>
                  {(isEnabled) => (isEnabled ? <Video size={17} /> : <VideoOff size={17} />)}
                </TrackToggle>
              ) : (
                <button
                  type="button"
                  onClick={onExplainLockedCamera}
                  className="wn-arc-mini-btn is-locked"
                >
                  <VideoOff size={15} aria-hidden="true" />
                  <span>
                    {cameraPolicy === 'reciter_only'
                      ? (d.camForTurnLabel || 'Turn cam')
                      : (d.lockedCameraLabel || 'Locked')}
                  </span>
                </button>
              )}

              {isHost && (
                <span className="hidden sm:inline-flex">
                  <TrackToggle source="screen_share" title={d.screenShareTitle || 'Share screen'}>
                    {(isEnabled) => (isEnabled ? <Monitor size={17} /> : <MonitorOff size={17} />)}
                  </TrackToggle>
                </span>
              )}
            </>
          )}

          {isHost && showTurnArc && activeReciterObj && (
            <>
              <button
                type="button"
                onClick={() => onHostQueueAction?.({ togglePauseTimer: true })}
                className="wn-arc-mini-btn"
              >
                <span>
                  {timerPaused ? (d.resumeTimerBtn || '▶ Resume timer') : (d.pauseTimerBtn || '⏸ Pause timer')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onHostQueueAction?.({ extendTimerSec: 60 })}
                className="wn-arc-mini-btn"
              >
                <span>{d.plusOneMinuteBtn || '+1m'}</span>
              </button>
              {onMuteStudent && (
                <button
                  type="button"
                  onClick={() => {
                    const isReciterMuted =
                      Array.isArray(mutedStudentIds) && mutedStudentIds.includes(activeReciterObj.userId);
                    onMuteStudent(activeReciterObj.userId, !isReciterMuted);
                  }}
                  className="wn-arc-mini-btn"
                  title={d.muteReciterTitle || 'Mute or unmute active reciter on server'}
                >
                  {Array.isArray(mutedStudentIds) && mutedStudentIds.includes(activeReciterObj.userId) ? (
                    <>
                      <Mic size={13} aria-hidden="true" />
                      <span>{d.unmuteReciterBtn || 'Unmute reciter'}</span>
                    </>
                  ) : (
                    <>
                      <MicOff size={13} aria-hidden="true" />
                      <span>{d.muteReciterBtn || 'Mute reciter'}</span>
                    </>
                  )}
                </button>
              )}
            </>
          )}

          {isHost && observerPresent && (
            <span
              className="wn-arc-mini-btn"
              role="status"
              title={d.guardianWatchingTitle || 'A parent/guardian is silently observing the circle'}
            >
              <Eye size={13} aria-hidden="true" />
              <span>{d.guardianWatchingBadge || 'Guardian watching'}</span>
            </span>
          )}

          {isHost && roomLocked && (
            <span className="wn-arc-mini-btn" title={d.roomLockedTitle || 'Room is locked against late entry'}>
              <Lock size={13} aria-hidden="true" />
              <span>{d.lockedCameraLabel || 'Locked'}</span>
            </span>
          )}

          {!hasLiveKitMedia && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-[var(--wn-sand)]">
              {d.instantMushafSyncNotice || 'Live Mushaf sync (no live audio)'}
            </span>
          )}

          {isHost && showTurnArc && !hasLiveKitMedia && (
            <button type="button" onClick={onOpenPermissions} className="wn-arc-mini-btn">
              <Shield size={14} aria-hidden="true" />
              <span>{d.permissionsLabel || 'Permissions'}</span>
            </button>
          )}

          {!showTurnArc && !isObserver && onOpenChat && (
            <button
              type="button"
              onClick={onOpenChat}
              className="wn-arc-mini-btn relative"
              aria-label={d.openChatAria || 'Open circle chat'}
            >
              <MessageSquare size={14} aria-hidden="true" />
              <span>{d.circleChatLabel || t.live?.chat || 'Chat'}</span>
              {unreadCount > 0 && <span className="header-unread-badge">{unreadCount}</span>}
            </button>
          )}

          {!isEmbeddedMobile && onEndOrLeave && (
            <button
              type="button"
              onClick={onEndOrLeave}
              className="wn-arc-mini-btn is-leave"
            >
              {showEndButton ? <CheckCircle2 size={14} aria-hidden="true" /> : <PhoneOff size={14} aria-hidden="true" />}
              <span>
                {showEndButton
                  ? (isTrainingRoom ? (tr.endTrainingBtn || d.endSessionBtn || 'End training') : (d.endSessionBtn || 'End session'))
                  : (isTrainingRoom ? (tr.leaveTrainingBtn || t.live?.leave || 'Leave') : (t.live?.leave || 'Leave'))}
              </span>
            </button>
          )}
        </div>
      )}
    </footer>
  );
}
