import test from 'node:test';
import assert from 'node:assert/strict';
import { nextMicPolicyControls } from './micPolicy.js';

test('mic policy toggles between open and reciter_only without touching cameraPolicy', () => {
  assert.deepEqual(nextMicPolicyControls('open'), { micPolicy: 'reciter_only' });
  assert.deepEqual(nextMicPolicyControls('reciter_only'), { micPolicy: 'open' });
  assert.deepEqual(nextMicPolicyControls(''), { micPolicy: 'reciter_only' });
  for (const policy of ['open', 'reciter_only', '']) {
    assert.equal('cameraPolicy' in nextMicPolicyControls(policy), false);
  }
});
