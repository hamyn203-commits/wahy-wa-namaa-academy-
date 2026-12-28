'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const TrialRequest = require('../models/TrialRequest');
const { resolveTrialIntent, resolveTrialBookingFields } = require('../utils/trialBooking');

test('trial preserves the distinct learning goal inside each placement category', async () => {
  for (const [raw, expected, category] of [
    ['tajweed', 'tajweed', 'tajweed_ijazah'],
    ['ijaza', 'ijaza', 'tajweed_ijazah'],
    ['ijazah', 'ijaza', 'tajweed_ijazah'],
    ['foundation', 'foundation', 'kids_foundation'],
    ['kids_foundation', 'foundation', 'kids_foundation'],
    ['memorization', 'memorization', 'memorization'],
    ['assessment', 'assessment', null],
  ]) {
    const { fields } = resolveTrialIntent({ preferredTrack: raw });
    const doc = new TrialRequest({ ...fields, studentName: 'Learner', gender: 'female', whatsappPhone: 'placeholder' });
    await doc.validate();
    assert.equal(doc.learningGoal, expected);
    assert.equal(doc.preferredTrack, category);
  }
  assert.ok(resolveTrialIntent({ track: 'unknown' }).error);
});

test('trial keeps family estimate separate from teacher assignment and payable quotes', async () => {
  const details = {
    interestedPlanId: 'mini', interestedLearners: 2,
    interestedSessionCount: 12, interestedCountryCode: 'EG',
    interestedSection: 'men_children', teacherPreference: 'teacher-A',
  };
  const { fields } = resolveTrialIntent({ ...details, track: 'tajweed', amount: 1 });
  const doc = new TrialRequest({ ...fields, studentName: 'Learner', gender: 'female', whatsappPhone: 'placeholder' });
  await doc.validate();
  assert.equal(doc.status, 'pending');
  assert.equal(doc.assignedTeacher, undefined);
  assert.equal(doc.scheduledSession, undefined);
  assert.equal(fields.amount, undefined);
  for (const [key, value] of Object.entries(details)) assert.equal(doc[key], value);
  assert.match(doc.notes, /التجويد/);
  for (const bad of [
    { interestedPlanId: 'unknown' }, { interestedSessionCount: 4 },
    { interestedCountryCode: '+20' }, { interestedLearners: 4 },
    { interestedSection: 'unknown' }, { teacherPreference: ' ' + 'a'.repeat(81) },
  ]) assert.ok(resolveTrialIntent({ ...details, ...bad }).error);
});

test('child gender, contact name and tutor preference are independent', () => {
  const booking = resolveTrialBookingFields({
    beneficiaryRelation: 'child', studentName: 'Girl', gender: 'female',
    guardianName: 'Guardian', preferredTeacherGender: 'any', age: 8,
  });
  assert.equal(booking.guardianName, 'Guardian');
  assert.equal(booking.gender, 'female');
  assert.equal(booking.preferredTeacherGender, 'any');
});
