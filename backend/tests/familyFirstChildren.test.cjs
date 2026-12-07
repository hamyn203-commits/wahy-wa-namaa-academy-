'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  validateChildProfileInput,
  computeChildNextAction,
  isWeakPin,
  normalizeChildLoginCode,
  generateChildLoginCode,
  presentManagedChild,
} = require('../services/managedChildren');
const {
  syntheticManagedChildEmail,
  isManagedChildEmail,
  isSyntheticAccountEmail,
} = require('../utils/phone');

test('managed child profile validation accepts the 20-second family card', () => {
  const result = validateChildProfileInput({
    name: '  عمر   أحمد ',
    age: 6,
    gender: 'male',
    preferredTrack: 'kids_foundation',
    currentLevel: 'beginner',
    avatarPreset: 'rocket',
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.name, 'عمر أحمد');
  assert.equal(result.value.age, 6);
  assert.equal(result.value.avatarPreset, 'rocket');
});

test('managed child validation rejects an out-of-range age and missing gender', () => {
  const tooYoung = validateChildProfileInput({ name: 'سلمى', age: 3, gender: 'female' });
  assert.equal(tooYoung.ok, false);
  assert.ok(tooYoung.errors.age);

  const tooOld = validateChildProfileInput({ name: 'سلمى', age: 18, gender: 'female' });
  assert.equal(tooOld.ok, false);
  assert.ok(tooOld.errors.age);

  const noGender = validateChildProfileInput({ name: 'سلمى', age: 9 });
  assert.equal(noGender.ok, false);
  assert.ok(noGender.errors.gender);
});

test('partial profile validation only touches provided fields', () => {
  const result = validateChildProfileInput({ age: 9 }, { partial: true });
  assert.equal(result.ok, true);
  assert.equal(result.value.age, 9);
  assert.equal(result.value.name, undefined);
});

test('weak child PINs are rejected (repeated and sequential digits)', () => {
  assert.equal(isWeakPin('0000'), true);
  assert.equal(isWeakPin('1111'), true);
  assert.equal(isWeakPin('1234'), true);
  assert.equal(isWeakPin('4321'), true);
  assert.equal(isWeakPin('12'), true);
  assert.equal(isWeakPin('abcd'), true);
  assert.equal(isWeakPin('7391'), false);
});

test('child login codes are prefixed, uppercase and never ambiguous', () => {
  const code = generateChildLoginCode();
  assert.match(code, /^WN-KID-[A-Z2-9]{6}$/);
  assert.equal(code, normalizeChildLoginCode(` ${code.toLowerCase()} `));
  const suffix = code.slice('WN-KID-'.length);
  assert.equal(suffix.includes('O'), false);
  assert.equal(suffix.includes('I'), false);
});

test('synthetic managed-child emails never look like real inboxes', () => {
  const email = syntheticManagedChildEmail('507f1f77bcf86cd799439011', 'abcdef123456');
  assert.match(email, /@family\.wahywanamaa\.local$/);
  assert.equal(isManagedChildEmail(email), true);
  assert.equal(isSyntheticAccountEmail(email), true);
  assert.equal(isManagedChildEmail('parent@example.com'), false);
  assert.equal(syntheticManagedChildEmail('', ''), '');
});

test('presentManagedChild never leaks the synthetic email and reports hasRealEmail', () => {
  const child = presentManagedChild({
    _id: 'child-1',
    name: 'عمر',
    email: 'child-abc-token@family.wahywanamaa.local',
    age: 6,
    gender: 'male',
    isManagedChild: true,
  });
  assert.equal(child.hasRealEmail, false);
  assert.equal(child.email, undefined);
  assert.equal(child.studentId, 'child-1');
});

test('smart compass prioritises the live join window over every other step', () => {
  const action = computeChildNextAction({
    nextSession: {
      _id: 's1',
      scheduledAt: new Date(Date.now() + 5 * 60 * 1000),
      duration: 60,
    },
    latestTrial: { status: 'pending' },
    pendingHomeworkCount: 3,
  });
  assert.equal(action.code, 'join_session');
  assert.equal(action.isJoinWindow, true);
});

test('smart compass orders receipt, trial and payment states correctly', () => {
  const receipt = computeChildNextAction({
    latestSubscription: { _id: 'sub1', status: 'pending_payment' },
  });
  assert.equal(receipt.code, 'upload_receipt');

  const review = computeChildNextAction({
    latestSubscription: { _id: 'sub1', status: 'payment_review' },
  });
  assert.equal(review.code, 'await_payment_review');

  const trial = computeChildNextAction({ latestTrial: { status: 'pending' } });
  assert.equal(trial.code, 'wait_trial');

  const assessed = computeChildNextAction({
    latestTrial: { status: 'completed', assessment: { level: 'beginner', recommendedTrack: 'kids_foundation' } },
  });
  assert.equal(assessed.code, 'choose_plan');
  assert.equal(assessed.recommendedTrack, 'kids_foundation');
});

test('smart compass sends a brand-new managed child to a trial, never to checkout', () => {
  const action = computeChildNextAction({ isManagedChild: true, age: 6 });
  assert.equal(action.code, 'book_trial');

  const homework = computeChildNextAction({
    latestSubscription: { status: 'active' },
    pendingHomeworkCount: 2,
  });
  assert.equal(homework.code, 'submit_homework');

  const done = computeChildNextAction({ latestSubscription: { status: 'active' } });
  assert.equal(done.code, 'all_set');
});
