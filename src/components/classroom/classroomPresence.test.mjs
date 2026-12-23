import test from 'node:test';
import assert from 'node:assert/strict';
import { collectOnlineUserIds } from './classroomPresence.js';

test('shared-family connection marks every connected child as present', () => {
  const presence = collectOnlineUserIds([{ identity: 'family:child-one+child-two' }], 'teacher-id');
  assert.deepEqual([...presence].sort(), ['child-one', 'child-two', 'teacher-id']);
  assert.equal(presence.has('family:child-one+child-two'), false);
});

test('individual participant roles retain their existing bare user IDs', () => {
  const presence = collectOnlineUserIds([
    { identity: 'student:learner' },
    { identity: 'teacher:teacher-id' },
    { identity: 'guardian:guardian-id' },
    { identity: 'admin:admin-id' },
    { identity: 'supervisor:supervisor-id' },
  ]);
  assert.deepEqual([...presence].sort(), ['admin-id', 'guardian-id', 'learner', 'supervisor-id', 'teacher-id']);
  assert.equal(presence.has('unconnected-child'), false);
});

test('empty entries are ignored and shared IDs are deduplicated', () => {
  const presence = collectOnlineUserIds([
    null, {}, { identity: '' }, { identity: 'family: child-one + +child-two+child-one' },
    { identity: 'student:child-one' },
  ], 'child-one');
  assert.deepEqual([...presence].sort(), ['child-one', 'child-two']);
});

test('a missing participant list still includes the local user', () => {
  assert.deepEqual([...collectOnlineUserIds(null, 'student:local-child')], ['local-child']);
  assert.equal(collectOnlineUserIds().size, 0);
});
