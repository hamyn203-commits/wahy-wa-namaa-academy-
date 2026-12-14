import { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Hand,
  Clock,
  Play,
  Pause,
  RotateCcw,
  VolumeX,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Award,
  Mic,
  MicOff,
  Lock,
  Unlock,
  UserX,
  UserCheck,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import EmptyState from '../shared/EmptyState';
import { fmtTpl } from './classroomQuranContent';
import { useTurnState } from './useTurnState';
import './classroom.css';

const DURATION_PRESETS = [120, 180, 240, 300]; // 2m, 3m, 4m, 5m

/**
 * Server-Backed Turn-Based Halaqah Queue — localized across all 9 locales.
 */
export default function CircleTurnManager({
  participants = [],
  isTeacher = false,
  isObserver = false,
  currentUserId = '',
  currentUserName = '',
  rosterStudents = [],
  circleQueue = {},
  micPolicy = 'open',
  allowHandRaise = true,
  roomLocked = false,
  mutedStudentIds = [],
  removedStudentIds = [],
  onHostQueueAction,
  onToggleHandRaise,
  onLockMicsToReciter,
  onToggleRoomLock,
  onMuteStudent,
  onRemoveStudent,
  compact = false,
}) {
  const { isRTL, t } = useI18n();
  const c = t.live?.circle || {};
  const studentFallback = c.studentFallback || 'Student';
  const cleanMe = String(currentUserId || '').replace(/^student:/, '');
  const mutedSet = useMemo(
    () => new Set(Array.isArray(mutedStudentIds) ? mutedStudentIds : []),
    [mutedStudentIds]
  );
  const removedSet = useMemo(
    () => new Set(Array.isArray(removedStudentIds) ? removedStudentIds : []),
    [removedStudentIds]
  );

  const [selectedDuration, setSelectedDuration] = useState(
    Number(circleQueue?.turnDurationSec) || 240
  );
  const {
    rawActiveReciterId: activeReciterId,
    activeReciterName,
    turnDurationSec,
    timerPaused,
    waitingQueue,
    completedSet,
    timeSpentByStudent: timeSpentMap,
    secondsLeft: timeLeft,
  } = useTurnState(circleQueue, { idleSeconds: selectedDuration });

  useEffect(() => {
    setSelectedDuration(turnDurationSec);
  }, [turnDurationSec]);

  const isHandRaised = useMemo(
    () => Boolean(cleanMe && waitingQueue.some((item) => item.studentId === cleanMe)),
    [cleanMe, waitingQueue]
  );

  const circleStudents = useMemo(() => {
    const onlineIds = new Set();
    const liveStudentsMap = new Map();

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
      liveStudentsMap.set(bareId, String(p.name || studentFallback).trim());
    }
    if (cleanMe && !isObserver) {
      onlineIds.add(cleanMe);
    }

    const mergedMap = new Map();
    for (const st of Array.isArray(rosterStudents) ? rosterStudents : []) {
      const bareId = String(st.userId || st.id || '').replace(/^student:/, '');
      if (!bareId) continue;
      const nm = liveStudentsMap.get(bareId) || st.name || studentFallback;
      mergedMap.set(bareId, {
        userId: bareId,
        name: nm,
        avatar: st.avatar || String(nm).trim().charAt(0) || studentFallback.charAt(0) || 'S',
      });
    }
    for (const [bareId, pName] of liveStudentsMap.entries()) {
      if (!mergedMap.has(bareId)) {
        mergedMap.set(bareId, {
          userId: bareId,
          name: pName,
          avatar: pName.charAt(0) || studentFallback.charAt(0) || 'S',
        });
      }
    }

    return Array.from(mergedMap.values()).map((st) => {
      const qIdx = waitingQueue.findIndex((q) => q.studentId === st.userId);
      return {
        ...st,
        isOnline: onlineIds.has(st.userId),
        isRecitingNow: activeReciterId === st.userId,
        inQueue: qIdx !== -1,
        queueNumber: qIdx !== -1 ? qIdx + 1 : null,
        isCompleted: completedSet.has(st.userId),
        timeSpent: Number(timeSpentMap[st.userId]) || 0,
      };
    });
  }, [
    participants,
    cleanMe,
    isObserver,
    rosterStudents,
    waitingQueue,
    activeReciterId,
    completedSet,
    timeSpentMap,
    studentFallback,
  ]);

  const formatTime = (seconds) => {
    const mins = Math.floor(Math.max(0, seconds) / 60);
    const secs = Math.max(0, seconds) % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const progressPercent = activeReciterId
    ? Math.max(0, Math.min(100, (timeLeft / Math.max(1, turnDurationSec)) * 100))
    : 100;

  return (
    <div className={`circle-manager-card ${compact ? 'is-compact' : ''}`}>
      <div className="circle-manager-header">
        <div className="circle-manager-title">
          <Users size={17} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
          <h3>
            {t.live.circle.title}
            <span className="circle-count-badge">
              {circleStudents.filter((s) => s.isOnline).length}/{circleStudents.length}
            </span>
          </h3>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {isTeacher ? (
            <>
              {onToggleRoomLock && (
                <button
                  type="button"
                  onClick={() => onToggleRoomLock(!roomLocked)}
                  aria-pressed={roomLocked}
                  className={`btn-mute-all min-h-[40px] ${roomLocked ? 'is-active' : ''}`}
                  title={c.lockRoomTitle || 'Lock room after recitation starts to block late entry'}
                >
                  {roomLocked ? <Lock size={14} aria-hidden="true" /> : <Unlock size={14} aria-hidden="true" />}
                  <span>{roomLocked ? (c.roomLockedBtn || '🔒 Locked') : (c.lockRoomBtn || 'Lock room')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onLockMicsToReciter}
                className={`btn-mute-all min-h-[40px] ${micPolicy === 'reciter_only' ? 'is-active' : ''}`}
                title={c.reciterOnlyTitle || 'Restrict microphone and camera to the active reciter'}
                aria-label={c.reciterOnlyAria || 'Restrict microphone and camera to the active reciter'}
                aria-pressed={micPolicy === 'reciter_only'}
              >
                <VolumeX size={14} aria-hidden="true" />
                <span>
                  {micPolicy === 'reciter_only' ? (c.reciterOnlyActive || '🎙️ Reciter only ✓') : t.live.circle.muteAll}
                </span>
              </button>
            </>
          ) : !isObserver && allowHandRaise ? (
            <button
              type="button"
              onClick={() => onToggleHandRaise?.(!isHandRaised)}
              aria-pressed={isHandRaised}
              className={`btn-raise-hand min-h-[40px] ${isHandRaised ? 'is-raised' : ''}`}
            >
              <Hand size={14} aria-hidden="true" />
              <span>{isHandRaised ? t.live.circle.lowerHand : t.live.circle.raiseHand}</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Recitation timer & duration selector */}
      <div
        className={`recitation-timer-banner ${
          activeReciterId && timeLeft < 30
            ? 'timer-critical'
            : activeReciterId && timeLeft < 60
              ? 'timer-warning'
              : 'timer-active'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Clock size={18} className="text-[var(--wn-heading)] shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="text-xs text-[var(--wn-text-secondary)] font-bold truncate">
              {activeReciterId
                ? `${t.live.circle.recitingNow}: ${activeReciterName}`
                : t.live.circle.noActiveReciter}
            </div>
            <div className="timer-clock">{formatTime(timeLeft)}</div>
          </div>
        </div>

        {isTeacher && (
          <div className="flex items-center gap-1 flex-wrap">
            {DURATION_PRESETS.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => {
                  setSelectedDuration(sec);
                  onHostQueueAction?.({ durationSec: sec });
                }}
                className={`min-h-[36px] px-2.5 rounded-md text-xs font-bold border cursor-pointer ${
                  selectedDuration === sec
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                    : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                }`}
              >
                {fmtTpl(c.minutePreset || '{m}m', { m: sec / 60 })}
              </button>
            ))}

            {activeReciterId && (
              <>
                <button
                  type="button"
                  onClick={() => onHostQueueAction?.({ togglePauseTimer: true })}
                  aria-label={timerPaused ? t.live.circle.resumeTimer : t.live.circle.pauseTimer}
                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer"
                >
                  {timerPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  onClick={() => onHostQueueAction?.({ resetTimer: { durationSec: selectedDuration } })}
                  aria-label={t.live.circle.resetTimer}
                  className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer"
                >
                  <RotateCcw size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onHostQueueAction?.({ endRecitation: { markCompleted: true } })}
                  aria-label={c.doneTurnAria || t.live.circle.endRecitation}
                  className="min-h-[38px] px-2.5 bg-[var(--wn-emerald)] text-[var(--wn-white)] rounded-lg text-xs font-bold cursor-pointer"
                >
                  {c.doneTurnBtn || '✓ Done'}
                </button>
              </>
            )}
          </div>
        )}

        <div className="timer-progress-bar">
          <div className="timer-progress-fill" style={{ width: `${progressPercent}%` }} />
        </div>
      </div>

      {/* Waiting queue strip */}
      {waitingQueue.length > 0 && (
        <div className="p-2 px-3 bg-[var(--wn-gold-soft)] border-b border-[var(--wn-border)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-[var(--wn-badge-gold-text)] min-w-0 flex-1">
            <Hand size={13} className="shrink-0" aria-hidden="true" />
            <span>{t.live.circle.queueLabel} ({waitingQueue.length}):</span>
            {waitingQueue.map((item, idx) => (
              <span
                key={item.studentId}
                className="bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-primary)] px-2 py-0.5 rounded text-xs whitespace-nowrap"
              >
                #{idx + 1} {item.studentName}
              </span>
            ))}
          </div>
          {isTeacher && (
            <button
              type="button"
              onClick={() => onHostQueueAction?.({ nextInQueue: true })}
              className="min-h-[38px] px-3 bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{t.live.circle.nextInQueue}</span>
              {isRTL ? <ChevronLeft size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            </button>
          )}
        </div>
      )}

      {/* Circle student seats */}
      {circleStudents.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-5">
          <EmptyState icon={Users} title={t.live.circle.emptyRoster || currentUserName} />
        </div>
      ) : (
        <div className={`students-circle-grid ${compact ? 'is-single-col' : ''}`}>
          {circleStudents.map((student, idx) => (
            <div
              key={student.userId}
              className={`student-seat-card ${student.isRecitingNow ? 'is-reciting' : ''} ${
                student.isOnline ? 'is-online' : 'is-offline'
              }`}
            >
              <div className="seat-avatar-wrap">
                <span>{student.avatar}</span>
                <span className="seat-number-chip">{idx + 1}</span>
              </div>

              <div className="seat-info">
                <p className="seat-name">
                  {student.name}
                  {student.userId === cleanMe ? ` (${c.youSuffix || 'You'})` : ''}
                </p>
                <div className="seat-status-row">
                  <span
                    className={`status-dot ${
                      student.isRecitingNow
                        ? 'status-dot-reciting'
                        : student.isOnline
                          ? 'status-dot-online'
                          : 'status-dot-offline'
                    }`}
                  />
                  <span className="text-[var(--wn-text-secondary)]">
                    {student.isRecitingNow
                      ? t.live.circle.recitingBadge
                      : student.isCompleted
                        ? (c.completedBadge || 'Completed ✓')
                        : student.isOnline
                          ? t.live.circle.onlineStatus
                          : t.live.circle.offlineStatus}
                  </span>
                  {student.timeSpent > 0 && (
                    <span className="text-[var(--wn-text-accent)] font-mono">
                      ({formatTime(student.timeSpent)})
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {student.isCompleted && !student.isRecitingNow && (
                  <CheckCircle2 size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                )}
                {student.inQueue && (
                  <span className="raised-hand-badge" title={t.live.circle.inQueueTitle}>
                    <Hand size={11} aria-hidden="true" />
                    #{student.queueNumber}
                  </span>
                )}
                {isTeacher && student.userId !== cleanMe && !student.isRecitingNow && !removedSet.has(student.userId) && (
                  <button
                    type="button"
                    onClick={() =>
                      onHostQueueAction?.({
                        startReciter: {
                          studentId: student.userId,
                          studentName: student.name,
                          durationSec: selectedDuration,
                        },
                      })
                    }
                    className="min-h-[38px] px-2.5 rounded-lg bg-[var(--wn-emerald-soft)] hover:bg-[var(--wn-mint)] text-[var(--wn-badge-emerald-text)] text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <Mic size={12} aria-hidden="true" />
                    <span>{t.live.circle.reciteBtn}</span>
                  </button>
                )}
                {isTeacher && student.userId !== cleanMe && onMuteStudent && !removedSet.has(student.userId) && (
                  <button
                    type="button"
                    onClick={() => onMuteStudent(student.userId, !mutedSet.has(student.userId))}
                    aria-label={
                      mutedSet.has(student.userId)
                        ? fmtTpl(c.unmuteStudentAria || 'Unmute {name}', { name: student.name })
                        : fmtTpl(c.muteStudentAria || 'Mute {name}', { name: student.name })
                    }
                    title={
                      mutedSet.has(student.userId)
                        ? (c.unmuteStudentTitle || 'Unmute student')
                        : (c.muteStudentTitle || 'Mute student')
                    }
                    className={`min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg border cursor-pointer ${
                      mutedSet.has(student.userId)
                        ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border-[var(--wn-gold)]'
                        : 'bg-[var(--wn-surface)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                    }`}
                  >
                    {mutedSet.has(student.userId) ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
                  </button>
                )}
                {isTeacher && student.userId !== cleanMe && onRemoveStudent && (
                  <button
                    type="button"
                    onClick={() => onRemoveStudent(student.userId, removedSet.has(student.userId))}
                    aria-label={
                      removedSet.has(student.userId)
                        ? fmtTpl(c.restoreStudentAria || 'Readmit {name}', { name: student.name })
                        : fmtTpl(c.removeStudentAria || 'Remove {name}', { name: student.name })
                    }
                    title={
                      removedSet.has(student.userId)
                        ? (c.restoreStudentTitle || 'Readmit student to circle')
                        : (c.removeStudentTitle || 'Remove student from circle')
                    }
                    className={`min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg border cursor-pointer ${
                      removedSet.has(student.userId)
                        ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border-[var(--wn-emerald)]'
                        : 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)] border-[var(--wn-danger)]'
                    }`}
                  >
                    {removedSet.has(student.userId) ? <UserCheck size={14} aria-hidden="true" /> : <UserX size={14} aria-hidden="true" />}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="p-2 px-3 bg-[var(--wn-surface-soft)] border-t border-[var(--wn-border)] text-xs text-[var(--wn-text-secondary)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Award size={14} className="text-[var(--wn-text-gold)] shrink-0" aria-hidden="true" />
          <span>
            {fmtTpl(c.completedSummary || 'Completed turns: {done}/{total}', {
              done: circleStudents.filter((s) => s.isCompleted).length,
              total: circleStudents.length,
            })}
          </span>
        </div>
        {isTeacher && completedSet.size > 0 && (
          <button
            type="button"
            onClick={() => onHostQueueAction?.({ resetCompleted: true })}
            className="text-xs font-bold text-[var(--wn-emerald)] hover:underline cursor-pointer"
          >
            {c.newRecitationCycle || 'Start new recitation round'}
          </button>
        )}
      </div>
    </div>
  );
}
