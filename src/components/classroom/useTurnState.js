import { useEffect, useMemo, useState } from 'react';
import { deriveTurnState, computeTurnSecondsLeft } from './turnState.js';

export function useTurnState(circleQueue, { idleSeconds = 0 } = {}) {
  // Field-level deps: the parent may pass a fresh {} fallback each render,
  // which would restart the countdown interval if we depended on object identity.
  const derived = useMemo(
    () => deriveTurnState(circleQueue),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      circleQueue?.activeReciterId,
      circleQueue?.activeReciterName,
      circleQueue?.turnStartedAt,
      circleQueue?.turnDurationSec,
      circleQueue?.timerPaused,
      circleQueue?.pausedRemainingSec,
      circleQueue?.queue,
      circleQueue?.completedStudentIds,
      circleQueue?.timeSpentByStudent,
    ]
  );
  const completedSet = useMemo(() => new Set(derived.completedIds), [derived.completedIds]);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    computeTurnSecondsLeft(derived, Date.now(), idleSeconds)
  );

  useEffect(() => {
    const tick = () => setSecondsLeft(computeTurnSecondsLeft(derived, Date.now(), idleSeconds));
    tick();
    if (!derived.activeReciterId || derived.timerPaused) return undefined;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [derived, idleSeconds]);

  return { ...derived, completedSet, secondsLeft };
}