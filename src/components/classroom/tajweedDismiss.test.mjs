import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTajweedVisibility, nextTajweedDismissed } from './tajweedDismiss.js';

test('teacher visibility always follows the server state', () => {
  assert.equal(resolveTajweedVisibility({ isHost: true, serverOpen: true, dismissed: true }), true);
  assert.equal(resolveTajweedVisibility({ isHost: true, serverOpen: false, dismissed: false }), false);
});

test('learner sees the lab only while open and not locally dismissed', () => {
  assert.equal(resolveTajweedVisibility({ isHost: false, serverOpen: true, dismissed: false }), true);
  assert.equal(resolveTajweedVisibility({ isHost: false, serverOpen: true, dismissed: true }), false);
  assert.equal(resolveTajweedVisibility({ isHost: false, serverOpen: false, dismissed: false }), false);
});

test('a fresh teacher open resets the learner local dismissal', () => {
  assert.equal(nextTajweedDismissed(true, 'none', 'makharij'), false);
});

test('a teacher tab switch resets the learner local dismissal', () => {
  assert.equal(nextTajweedDismissed(true, 'makharij', 'metronome'), false);
});

test('unchanged modal keeps the learner dismissal', () => {
  assert.equal(nextTajweedDismissed(true, 'makharij', 'makharij'), true);
  assert.equal(nextTajweedDismissed(false, 'makharij', 'makharij'), false);
});

test('closing the lab keeps the dismissal flag untouched', () => {
  assert.equal(nextTajweedDismissed(true, 'makharij', 'none'), true);
  assert.equal(nextTajweedDismissed(false, 'makharij', 'none'), false);
});