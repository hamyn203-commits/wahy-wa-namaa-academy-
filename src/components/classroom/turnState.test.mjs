import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveTurnState, computeTurnSecondsLeft, formatTurnCountdown } from './turnState.js';

test('deriveTurnState returns safe defaults for an empty queue blob', () => {
  const d = deriveTurnState({});
  assert.equal(d.activeReciterId, '');
  assert.equal(d.rawActiveReciterId, '');
  assert.equal(d.activeReciterName, '');
  assert.equal(d.turnStartedAt, 0);
  assert.equal(d.turnDurationSec, 240);
  assert.equal(d.timerPaused, false);
  assert.equal(d.pausedRemainingSec, 0);
  assert.deepEqual(d.waitingQueue, []);
  assert.deepEqual(d.completedIds, []);
  assert.deepEqual(d.timeSpentByStudent, {});
});

test('deriveTurnState tolerates null/undefined input', () => {
  const d = deriveTurnState(null);
  assert.equal(d.activeReciterId, '');
  assert.equal(d.turnDurationSec, 240);
  assert.deepEqual(d.waitingQueue, []);
});

test('deriveTurnState strips the student: prefix but keeps the raw id', () => {
  const d = deriveTurnState({ activeReciterId: 'student:abc123' });
  assert.equal(d.activeReciterId, 'abc123');
  assert.equal(d.rawActiveReciterId, 'student:abc123');
});

test('deriveTurnState guards malformed queue, completed ids and time-spent map', () => {
  const d = deriveTurnState({
    queue: 'not-an-array',
    completedStudentIds: null,
    timeSpentByStudent: 42,
  });
  assert.deepEqual(d.waitingQueue, []);
  assert.deepEqual(d.completedIds, []);
  assert.deepEqual(d.timeSpentByStudent, {});
});

test('deriveTurnState coerces numeric strings and defaults duration to 240', () => {
  const d = deriveTurnState({ turnStartedAt: '1700000000000', turnDurationSec: 0 });
  assert.equal(d.turnStartedAt, 1700000000000);
  assert.equal(d.turnDurationSec, 240);
});

test('computeTurnSecondsLeft returns the idle value when nobody is reciting', () => {
  const d = deriveTurnState({});
  assert.equal(computeTurnSecondsLeft(d, Date.now()), 0);
  assert.equal(computeTurnSecondsLeft(d, Date.now(), 180), 180);
});

test('computeTurnSecondsLeft freezes at pausedRemainingSec while paused', () => {
  const now = 1700000000000;
  const d = deriveTurnState({
    activeReciterId: 'student:a',
    turnStartedAt: now - 90000,
    turnDurationSec: 240,
    timerPaused: true,
    pausedRemainingSec: 150,
  });
  assert.equal(computeTurnSecondsLeft(d, now), 150);
});

test('computeTurnSecondsLeft returns full duration when the turn has no start timestamp', () => {
  const d = deriveTurnState({ activeReciterId: 'a', turnDurationSec: 300 });
  assert.equal(computeTurnSecondsLeft(d, Date.now()), 300);
});

test('computeTurnSecondsLeft counts down whole elapsed seconds', () => {
  const now = 1700000000000;
  const d = deriveTurnState({
    activeReciterId: 'a',
    turnStartedAt: now - 65900,
    turnDurationSec: 240,
  });
  assert.equal(computeTurnSecondsLeft(d, now), 175);
});

test('computeTurnSecondsLeft never goes below zero', () => {
  const now = 1700000000000;
  const d = deriveTurnState({
    activeReciterId: 'a',
    turnStartedAt: now - 999000,
    turnDurationSec: 240,
  });
  assert.equal(computeTurnSecondsLeft(d, now), 0);
});

test('formatTurnCountdown renders zero-padded mm:ss and clamps negatives', () => {
  assert.equal(formatTurnCountdown(175), '02:55');
  assert.equal(formatTurnCountdown(0), '00:00');
  assert.equal(formatTurnCountdown(-12), '00:00');
  assert.equal(formatTurnCountdown(65.9), '01:05');
});