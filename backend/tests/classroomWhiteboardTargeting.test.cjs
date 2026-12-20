'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  buildInitialClassroomState,
  applyHostStatePatch,
} = require('../services/classroomStateService');

const stamp = (id, glyph = 'َ') => ({ id, glyph, x: 300, y: 200, colorKey: 'madd' });

function seedState() {
  const initial = buildInitialClassroomState({});
  return {
    ...initial,
    updatedAtMs: 1000,
    whiteboard: {
      ...initial.whiteboard,
      permission: 'all_miniboards',
      featuredStudentId: 'student-a',
      stamps: [stamp('main-keep'), stamp('shared-id')],
      studentBoards: {
        'student-a': {
          studentId: 'student-a',
          studentName: 'عمر',
          strokes: [],
          stamps: [stamp('a-old'), stamp('shared-id')],
          badge: '',
          updatedAt: 1000,
        },
        'student-b': {
          studentId: 'student-b',
          studentName: 'سارة',
          strokes: [],
          stamps: [stamp('b-old'), stamp('shared-id')],
          badge: '',
          updatedAt: 1000,
        },
      },
    },
  };
}

test('US-018 addStamp with targetStudentBoardId lands on the reviewed student board, not the main board', () => {
  const before = seedState();
  const next = applyHostStatePatch(before, {
    whiteboard: {
      targetStudentBoardId: 'student-a',
      addStamp: stamp('teacher-mark-a'),
    },
  });

  const boardA = next.whiteboard.studentBoards['student-a'];
  const boardB = next.whiteboard.studentBoards['student-b'];
  assert.ok(boardA.stamps.some((s) => s.id === 'teacher-mark-a'));
  assert.equal(boardB.stamps.some((s) => s.id === 'teacher-mark-a'), false);
  assert.deepEqual(next.whiteboard.stamps.map((s) => s.id), ['main-keep', 'shared-id']);
  assert.equal(boardA.updatedAt > 1000, true);
  assert.ok(next.updatedAtMs > 1000);
});

test('US-018 removeStampId with targetStudentBoardId erases only the reviewed student board stamp', () => {
  const before = seedState();
  const next = applyHostStatePatch(before, {
    whiteboard: {
      targetStudentBoardId: 'student:student-a',
      removeStampId: 'shared-id',
    },
  });

  const ids = (list) => list.map((s) => s.id);
  assert.deepEqual(ids(next.whiteboard.studentBoards['student-a'].stamps), ['a-old']);
  assert.deepEqual(ids(next.whiteboard.studentBoards['student-b'].stamps), ['b-old', 'shared-id']);
  assert.deepEqual(ids(next.whiteboard.stamps), ['main-keep', 'shared-id']);
});

test('US-018 untargeted addStamp/removeStampId still operate on the main board only', () => {
  const before = seedState();
  const added = applyHostStatePatch(before, {
    whiteboard: { addStamp: stamp('main-new') },
  });
  assert.deepEqual(added.whiteboard.stamps.map((s) => s.id), ['main-keep', 'shared-id', 'main-new']);
  assert.equal(added.whiteboard.studentBoards['student-a'].stamps.some((s) => s.id === 'main-new'), false);

  const removed = applyHostStatePatch(added, {
    whiteboard: { removeStampId: 'shared-id' },
  });
  assert.deepEqual(removed.whiteboard.stamps.map((s) => s.id), ['main-keep', 'main-new']);
  assert.deepEqual(
    removed.whiteboard.studentBoards['student-a'].stamps.map((s) => s.id),
    ['a-old', 'shared-id']
  );
  assert.deepEqual(
    removed.whiteboard.studentBoards['student-b'].stamps.map((s) => s.id),
    ['b-old', 'shared-id']
  );
});

test('US-018 invalid or missing target boards fail with INVALID_WHITEBOARD_TARGET without mutating the main board', () => {
  const before = seedState();
  const frozen = JSON.stringify(before);
  for (const target of ['ghost-student', '$ne', 'student.a', 'student:']) {
    for (const action of [
      { addStamp: stamp(`bad-${target}`) },
      { removeStampId: 'shared-id' },
      { addStroke: { id: 'bad-stroke', d: 'M10 10L20 20', colorKey: 'emerald', width: 4 } },
      { undoLastStroke: true },
      { clearMainBoard: true },
    ]) {
      assert.throws(
        () =>
          applyHostStatePatch(before, {
            whiteboard: { targetStudentBoardId: target, ...action },
          }),
        (error) => error.code === 'INVALID_WHITEBOARD_TARGET' && error.status === 409,
        `target ${JSON.stringify(target)} should be rejected for ${Object.keys(action)[0]}`
      );
    }
  }
  assert.equal(JSON.stringify(before), frozen, 'failed target validation must not mutate the stored state');
});

test('US-018 capacity caps apply per student board without trimming the main board stamps', () => {
  let state = seedState();
  for (let index = 0; index < 20; index += 1) {
    state = applyHostStatePatch(state, {
      whiteboard: {
        targetStudentBoardId: 'student-a',
        addStamp: stamp(`a-${index}`),
      },
    });
  }
  assert.equal(state.whiteboard.studentBoards['student-a'].stamps.length, 15);
  assert.equal(state.whiteboard.stamps.length, 2);
  assert.equal(state.whiteboard.studentBoards['student-b'].stamps.length, 2);
});

test('US-018 rejects prototype-chain target keys and never pollutes Object.prototype', () => {
  const before = seedState();
  const frozen = JSON.stringify(before);
  const protoBefore = Object.getOwnPropertyNames(Object.prototype).sort().join(',');
  for (const key of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf']) {
    for (const action of [
      { addStamp: stamp('pollute-stamp') },
      { removeStampId: 'shared-id' },
      { addStroke: { id: 'pollute-stroke', d: 'M10 10L20 20', colorKey: 'emerald', width: 4 } },
      { undoLastStroke: true },
      { clearMainBoard: true },
    ]) {
      assert.throws(
        () => applyHostStatePatch(before, { whiteboard: { targetStudentBoardId: key, ...action } }),
        (error) => error.code === 'INVALID_WHITEBOARD_TARGET' && error.status === 409,
        `prototype-chain target ${key} must be rejected for ${Object.keys(action)[0]}`
      );
    }
    assert.throws(
      () => applyHostStatePatch(before, { whiteboard: { reviewStudentBoard: { studentId: key, badge: 'star' } } }),
      (error) => error.code === 'INVALID_WHITEBOARD_TARGET' && error.status === 409,
      `prototype-chain review target ${key} must be rejected`
    );
  }
  assert.equal(Object.prototype.stamps, undefined);
  assert.equal({}.stamps, undefined);
  assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(','), protoBefore);
  assert.equal(JSON.stringify(before), frozen);

  // A raw persisted key named __proto__ must be dropped by normalization instead of mutating prototypes.
  const rawJson = JSON.stringify(before).replace(
    '"studentBoards":{',
    '"studentBoards":{"__proto__":{"studentId":"__proto__","studentName":"evil","strokes":[],"stamps":[{"id":"evil","glyph":"x","x":10,"y":10,"colorKey":"madd"}]},'
  );
  const normalized = applyHostStatePatch(JSON.parse(rawJson), { mushaf: { page: 2 } });
  assert.equal(Object.prototype.hasOwnProperty.call(normalized.whiteboard.studentBoards, '__proto__'), false);
  assert.equal(Object.prototype.stamps, undefined);
  assert.deepEqual(Object.keys(normalized.whiteboard.studentBoards).sort(), ['student-a', 'student-b']);
});
