import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classroomActionErrorMessage,
  classroomActionFailure,
  normalizeClassroomActionError,
} from './classroomActionError.js';

const labels = {
  actionConflict: 'conflict-retry',
  actionNetwork: 'network-retry',
  actionUnavailable: 'unavailable-retry',
  actionForbidden: 'forbidden',
  actionFailed: 'failed-retry',
};

test('normalizes API statuses, network rejections, and retryability', () => {
  const unavailable = normalizeClassroomActionError({ status: 503, message: 'Service Unavailable' }, 'fallback');
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.retryable, true);
  assert.equal(unavailable.isNetwork, false);
  assert.equal(unavailable.message, 'Service Unavailable');

  const conflict = normalizeClassroomActionError({ status: 409, code: 'SNAPSHOT_CONFLICT', data: { message: 'stale' } });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.code, 'SNAPSHOT_CONFLICT');
  assert.equal(conflict.retryable, true);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.autoRetryable, false);
  assert.equal(conflict.message, 'stale');

  const offline = normalizeClassroomActionError(new TypeError('Failed to fetch'), 'offline');
  assert.equal(offline.status, 0);
  assert.equal(offline.code, 'NETWORK_ERROR');
  assert.equal(offline.retryable, true);
  assert.equal(offline.statusUnknown, true);
  assert.equal(offline.isNetwork, true);
  assert.equal(offline.message, 'Failed to fetch');

  for (const status of [400, 401, 403, 404]) {
    const terminal = normalizeClassroomActionError({ status, message: 'nope' });
    assert.equal(terminal.retryable, false, `HTTP ${status} must not be blindly retryable`);
  }
  for (const status of [408, 409, 425, 429, 500, 502, 503, 504]) {
    assert.equal(normalizeClassroomActionError({ status }).retryable, true, `HTTP ${status} should be retryable`);
  }
  for (const status of [408, 502, 504]) {
    const ambiguous = normalizeClassroomActionError({ status });
    assert.equal(ambiguous.statusUnknown, true, `HTTP ${status} outcome is unknown`);
    assert.equal(ambiguous.autoRetryable, false, `HTTP ${status} must not auto-replay relative work`);
  }
  for (const status of [500, 503]) {
    assert.equal(normalizeClassroomActionError({ status }).statusUnknown, false);
  }
});

test('validation 409 (invalid whiteboard target) is non-retryable and keeps the real reason', () => {
  const invalidTarget = normalizeClassroomActionError({
    status: 409,
    code: 'INVALID_WHITEBOARD_TARGET',
    message: 'لوح الطالب المطلوب غير موجود في هذه الجلسة.',
  });
  assert.equal(invalidTarget.status, 409);
  assert.equal(invalidTarget.conflict, false);
  assert.equal(invalidTarget.validation, true);
  assert.equal(invalidTarget.retryable, false);
  assert.equal(invalidTarget.autoRetryable, false);
  assert.equal(
    classroomActionErrorMessage(invalidTarget, labels),
    'لوح الطالب المطلوب غير موجود في هذه الجلسة.'
  );

  const sessionEnded = normalizeClassroomActionError({ status: 409, code: 'SESSION_ENDED', message: 'ended' });
  assert.equal(sessionEnded.retryable, false);
  assert.equal(sessionEnded.autoRetryable, false);
});

test('concurrency 409 asks for explicit reapplication and never offers automatic replay', () => {
  const conflict = normalizeClassroomActionError({ status: 409, code: 'LIVE_SESSION_CHANGED', message: 'moved' });
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.retryable, true);
  assert.equal(conflict.autoRetryable, false);
  assert.equal(classroomActionErrorMessage(conflict, labels), 'conflict-retry');
  // A 409 without a code still defaults to the concurrency-conflict family.
  const generic = normalizeClassroomActionError({ status: 409 });
  assert.equal(generic.conflict, true);
  assert.equal(generic.autoRetryable, false);
});

test('maps failures to localized actionable messages without losing server detail for 4xx', () => {
  assert.equal(classroomActionErrorMessage({ status: 409, message: 'stale' }, labels), 'conflict-retry');
  assert.equal(classroomActionErrorMessage({ status: 503, message: 'down' }, labels), 'unavailable-retry');
  assert.equal(classroomActionErrorMessage({ status: 0, code: 'NETWORK_ERROR' }, labels), 'network-retry');
  assert.equal(classroomActionErrorMessage({ status: 403, message: 'no' }, labels), 'forbidden');
  assert.equal(classroomActionErrorMessage({ status: 400, message: 'Round finished' }, labels), 'Round finished');
  assert.equal(classroomActionErrorMessage({ status: 400 }, labels), 'failed-retry');
  // Already-normalized objects take the same path and honor missing labels via fallbacks.
  assert.equal(
    classroomActionErrorMessage(normalizeClassroomActionError(new TypeError('offline')), {}, 'default-failure'),
    'offline'
  );
});

test('classroomActionFailure keeps explicit ok:false and extra context', () => {
  const result = classroomActionFailure({ status: 503, message: 'down' }, 'fallback', { payload: { id: 'stamp-1' } });
  assert.equal(result.ok, false);
  assert.equal(result.error.status, 503);
  assert.equal(result.error.retryable, true);
  assert.deepEqual(result.payload, { id: 'stamp-1' });
});
