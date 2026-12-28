import test from 'node:test';
import assert from 'node:assert/strict';
import { readTrialIntent, intentPayload } from './trialIntent.js';
import { DEFAULT_REGIONAL_PRICING } from '../../lib/regionalPricing.js';

const read = (query) => readTrialIntent(new URLSearchParams(query), DEFAULT_REGIONAL_PRICING);

test('family estimate matches the package and sends only a preference', () => {
  const state = read('plan=mini&learners=2&sessions=12&section=men_children&country=EG&teacherPreference=abc&teacherName=Test');
  assert.equal(state.plan.total, 93600);
  assert.equal(state.teacherName, 'Test');
  const payload = intentPayload(state.plan, state.teacherPreference);
  assert.equal(payload.interestedSessionCount, 12);
  assert.equal(payload.interestedLearners, 2);
  assert.equal(payload.teacherPreference, 'abc');
  assert.equal(payload.teacherId, undefined);
  assert.equal(payload.preferredTeacherId, undefined);
  assert.equal(payload.total, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(intentPayload(null, null))), {});
});

test('declines invalid combinations while supporting legacy plan-only links', () => {
  for (const query of ['plan=mini&sessions=4', 'plan=fake', 'plan=focused&learners=5', 'plan=private&country=123']) {
    assert.equal(read(query).invalidPlan, true);
    assert.equal(read(query).plan, undefined);
  }
  assert.equal(read('plan=private').plan.id, 'private');
  assert.equal(read('plan=focused&sessions=24').plan.total, 45600);
  assert.equal(read('plan=private_intensive&sessions=4').plan.total, 60000);
  assert.equal(read('plan=private&sessions=12&country=SA').plan.total, null);
});
