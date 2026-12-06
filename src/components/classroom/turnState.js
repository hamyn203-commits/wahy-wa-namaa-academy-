export function deriveTurnState(circleQueue) {
  const rawActiveReciterId = String(circleQueue?.activeReciterId || '');
  const rawTimeSpent = circleQueue?.timeSpentByStudent;
  return {
    activeReciterId: rawActiveReciterId.replace(/^student:/, ''),
    rawActiveReciterId,
    activeReciterName: circleQueue?.activeReciterName || '',
    turnStartedAt: Number(circleQueue?.turnStartedAt) || 0,
    turnDurationSec: Number(circleQueue?.turnDurationSec) || 240,
    timerPaused: Boolean(circleQueue?.timerPaused),
    pausedRemainingSec: Number(circleQueue?.pausedRemainingSec) || 0,
    waitingQueue: Array.isArray(circleQueue?.queue) ? circleQueue.queue : [],
    completedIds: Array.isArray(circleQueue?.completedStudentIds) ? circleQueue.completedStudentIds : [],
    timeSpentByStudent: rawTimeSpent && typeof rawTimeSpent === 'object' ? rawTimeSpent : {},
  };
}

export function computeTurnSecondsLeft(derived, nowMs, idleSeconds = 0) {
  if (!derived.activeReciterId) return idleSeconds;
  if (derived.timerPaused) return derived.pausedRemainingSec;
  if (!derived.turnStartedAt) return derived.turnDurationSec;
  const elapsed = Math.max(0, Math.floor((nowMs - derived.turnStartedAt) / 1000));
  return Math.max(0, derived.turnDurationSec - elapsed);
}

export function formatTurnCountdown(sec) {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}