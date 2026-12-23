import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAYOUT_IDEMPOTENCY_HEADER,
  PAYOUT_IDEMPOTENCY_KEY_PATTERN,
  PAYOUT_REQUEST_PATH,
  createPayoutIdempotencyKey,
  createPayoutIntentTracker,
  isPayoutReplayResponse,
  isUncertainPayoutFailure,
  isValidPayoutIdempotencyKey,
  payoutIntentSignature,
  submitPayoutAttempt,
} from './payoutIdempotency.js';

const basePayload = () => ({
  amount: 250,
  currency: 'EGP',
  payoutMethod: 'vodafone_cash',
  payoutDetails: { phone: '01000000000' },
});

function trackerWithSequence() {
  let sequence = 0;
  return createPayoutIntentTracker({
    generateKey: () => {
      sequence += 1;
      return `payout_test_${String(sequence).padStart(8, '0')}`;
    },
  });
}

function withStubbedCrypto(value, run) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', {
    value,
    configurable: true,
    writable: true,
  });
  try {
    return run();
  } finally {
    if (original) Object.defineProperty(globalThis, 'crypto', original);
    else delete globalThis.crypto;
  }
}

test('payout key is 128 CSPRNG bits encoded in the backend format', () => {
  const bytes = Uint8Array.from({ length: 16 }, (_, index) => index * 17);
  let requestedByteCount = 0;
  const key = createPayoutIdempotencyKey((byteCount) => {
    requestedByteCount = byteCount;
    return bytes;
  });

  assert.equal(requestedByteCount, 16);
  assert.equal(key, 'payout_00112233445566778899aabbccddeeff');
  assert.equal(key.length, 39);
  assert.match(key, PAYOUT_IDEMPOTENCY_KEY_PATTERN);
  assert.equal(isValidPayoutIdempotencyKey(key), true);
});

test('key format boundary matches the backend 8..128 character contract', () => {
  assert.equal(isValidPayoutIdempotencyKey('A1234567'), true);
  assert.equal(isValidPayoutIdempotencyKey(`A${'b'.repeat(127)}`), true);
  assert.equal(isValidPayoutIdempotencyKey('A123456'), false);
  assert.equal(isValidPayoutIdempotencyKey(`A${'b'.repeat(128)}`), false);
  assert.equal(isValidPayoutIdempotencyKey('_payout_12345678'), false);
  assert.equal(isValidPayoutIdempotencyKey(' payout_12345678'), false);
  assert.equal(isValidPayoutIdempotencyKey('payout_12345678!'), false);
  assert.equal(isValidPayoutIdempotencyKey('payout key 12345'), false);
  assert.equal(isValidPayoutIdempotencyKey(undefined), false);
  assert.equal(isValidPayoutIdempotencyKey(12345678), false);
});

test('default generator uses platform CSPRNG, is random, and never falls back to Math.random', () => {
  const originalRandom = Math.random;
  let keys;
  try {
    Math.random = () => {
      throw new Error('Math.random must not be used for payout keys');
    };
    keys = Array.from({ length: 512 }, () => createPayoutIdempotencyKey());
  } finally {
    Math.random = originalRandom;
  }

  assert.equal(new Set(keys).size, 512);
  for (const key of keys) {
    assert.match(key, PAYOUT_IDEMPOTENCY_KEY_PATTERN);
    assert.equal(key.length, 39);
    assert.match(key, /^payout_[0-9a-f]{32}$/);
  }

  let getRandomValuesCalls = 0;
  const stubbedKey = withStubbedCrypto({
    getRandomValues(array) {
      getRandomValuesCalls += 1;
      array.fill(0xab);
      return array;
    },
  }, () => createPayoutIdempotencyKey());
  assert.equal(getRandomValuesCalls, 1);
  assert.equal(stubbedKey, `payout_${'ab'.repeat(16)}`);
});

test('missing or malformed random sources fail instead of generating a weak key', () => {
  withStubbedCrypto(undefined, () => {
    assert.throws(() => createPayoutIdempotencyKey(), /cryptographically secure random source/);
  });
  assert.throws(() => createPayoutIdempotencyKey(() => new Uint8Array(8)), /requires 16 random bytes/);
  assert.throws(() => createPayoutIdempotencyKey(() => Array(16).fill(1)), /requires 16 random bytes/);
  assert.throws(() => createPayoutIdempotencyKey(() => null), /requires 16 random bytes/);
});

test('intent signature is stable across property order and changes for every payout field', () => {
  const payload = basePayload();
  const reordered = {
    payoutDetails: { phone: '01000000000' },
    payoutMethod: 'vodafone_cash',
    currency: 'EGP',
    amount: 250,
  };
  assert.equal(payoutIntentSignature(payload), payoutIntentSignature(reordered));
  assert.notEqual(payoutIntentSignature(payload), payoutIntentSignature({ ...payload, amount: 251 }));
  assert.notEqual(payoutIntentSignature(payload), payoutIntentSignature({ ...payload, currency: 'USD' }));
  assert.notEqual(payoutIntentSignature(payload), payoutIntentSignature({ ...payload, payoutMethod: 'instapay' }));
  assert.notEqual(
    payoutIntentSignature(payload),
    payoutIntentSignature({ ...payload, payoutDetails: { phone: '01000000001' } })
  );
  assert.notEqual(
    payoutIntentSignature(payload),
    payoutIntentSignature({
      ...payload,
      payoutDetails: { phone: '01000000000', ipaAddress: 'teacher@instapay' },
    })
  );
  assert.notEqual(
    payoutIntentSignature({ payoutDetails: { phone: '1', ipa: 'a' }, amount: 250 }),
    payoutIntentSignature({ payoutDetails: { phone: '1', ipa: 'b' }, amount: 250 })
  );
});

test('uncertain failures keep the key while definitive rejections are classified separately', () => {
  const uncertain = [
    new TypeError('Failed to fetch'),
    Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }),
    Object.assign(new Error('timed out'), { name: 'TimeoutError' }),
    { code: 'TIMEOUT' },
    { status: 408 },
    { status: 425 },
    { status: 429 },
    { status: 500 },
    { status: 502 },
    { status: 503 },
    { status: 504 },
    { status: 0 },
    {},
    undefined,
    { status: 409, code: 'PAYOUT_IDEMPOTENCY_RETRY' },
  ];
  for (const error of uncertain) {
    assert.equal(isUncertainPayoutFailure(error), true, `expected uncertain: ${JSON.stringify(error)}`);
  }

  const definitive = [
    { status: 400, code: 'INVALID_PAYOUT_INPUT' },
    { status: 401 },
    { status: 403 },
    { status: 404 },
    { status: 409, code: 'PAYOUT_ALREADY_PENDING' },
    { status: 409 },
    { status: 422 },
  ];
  for (const error of definitive) {
    assert.equal(isUncertainPayoutFailure(error), false, `expected definitive: ${JSON.stringify(error)}`);
  }
});

test('uncertain retry reuses the same Idempotency-Key header and replays as a single success', async () => {
  const tracker = trackerWithSequence();
  const calls = [];
  let serverAttempts = 0;

  const post = async (path, body, options) => {
    calls.push({ path, body, options });
    serverAttempts += 1;
    if (serverAttempts === 1) {
      const timeout = new Error('timeout');
      timeout.code = 'TIMEOUT';
      timeout.status = 408;
      throw timeout;
    }
    return { success: true, idempotentReplay: true, transaction: { _id: 'payout-1', status: 'pending' } };
  };

  const payload = basePayload();
  const first = await submitPayoutAttempt(tracker, payload, post);
  assert.equal(first.ok, false);
  assert.equal(first.uncertain, true);
  assert.equal(first.error.message, 'timeout');

  const second = await submitPayoutAttempt(tracker, payload, post);
  assert.equal(second.ok, true);
  assert.equal(second.replayed, true);
  assert.equal(isPayoutReplayResponse(second.response), true);
  assert.equal(calls.length, 2);
  assert.equal(serverAttempts, 2);

  for (const call of calls) {
    assert.equal(call.path, PAYOUT_REQUEST_PATH);
    assert.equal(call.options.headers[PAYOUT_IDEMPOTENCY_HEADER], calls[0].options.headers[PAYOUT_IDEMPOTENCY_HEADER]);
    assert.match(call.options.headers[PAYOUT_IDEMPOTENCY_HEADER], PAYOUT_IDEMPOTENCY_KEY_PATTERN);
    assert.equal(call.body, payload);
    assert.equal('idempotencyKey' in call.body, false);
    assert.equal(
      JSON.stringify(call.body).includes(call.options.headers[PAYOUT_IDEMPOTENCY_HEADER]),
      false,
      'the key belongs in the header, not the body'
    );
  }

  // A replay is confirmed success: the next payout intent must use a new key.
  const third = await submitPayoutAttempt(tracker, payload, async (path, body, options) => {
    calls.push({ path, body, options });
    return { success: true, idempotentReplay: false, transaction: { _id: 'payout-2' } };
  });
  assert.equal(third.ok, true);
  assert.equal(third.replayed, false);
  assert.notEqual(
    calls[2].options.headers[PAYOUT_IDEMPOTENCY_HEADER],
    calls[0].options.headers[PAYOUT_IDEMPOTENCY_HEADER]
  );
});

test('network failures, timeouts, and 5xx responses all keep the key for retry', async () => {
  const cases = [
    new TypeError('Failed to fetch'),
    Object.assign(new Error('aborted'), { name: 'AbortError' }),
    Object.assign(new Error('Service Unavailable'), { status: 503 }),
    Object.assign(new Error('Internal Server Error'), { status: 500 }),
  ];

  for (const failure of cases) {
    const tracker = trackerWithSequence();
    const usedKeys = [];
    let shouldFail = true;
    const post = async (_path, _body, options) => {
      usedKeys.push(options.headers[PAYOUT_IDEMPOTENCY_HEADER]);
      if (shouldFail) {
        shouldFail = false;
        throw failure;
      }
      return { success: true, idempotentReplay: false, transaction: { _id: 'payout-ok' } };
    };

    const first = await submitPayoutAttempt(tracker, basePayload(), post);
    assert.equal(first.ok, false);
    assert.equal(first.uncertain, true);
    const second = await submitPayoutAttempt(tracker, basePayload(), post);
    assert.equal(second.ok, true);
    assert.equal(second.replayed, false);
    assert.equal(usedKeys.length, 2);
    assert.equal(usedKeys[0], usedKeys[1], `key must be reused after ${failure.message}`);

    await submitPayoutAttempt(tracker, basePayload(), post);
    assert.equal(usedKeys.length, 3);
    assert.notEqual(usedKeys[2], usedKeys[1], 'confirmed success must rotate the key');
  }
});

test('definitive 4xx rejections release the key so the next attempt gets a fresh one', async () => {
  const tracker = trackerWithSequence();
  const usedKeys = [];
  const post = async (_path, _body, options) => {
    usedKeys.push(options.headers[PAYOUT_IDEMPOTENCY_HEADER]);
    throw Object.assign(new Error('لديك طلب سحب قيد المراجعة بالفعل'), {
      status: 409,
      code: 'PAYOUT_ALREADY_PENDING',
    });
  };

  const first = await submitPayoutAttempt(tracker, basePayload(), post);
  assert.equal(first.ok, false);
  assert.equal(first.uncertain, false);
  const second = await submitPayoutAttempt(tracker, basePayload(), post);
  assert.equal(second.ok, false);
  assert.equal(usedKeys.length, 2);
  assert.notEqual(usedKeys[0], usedKeys[1]);
});

test('key rotates after confirmed success even when the payload is unchanged', async () => {
  const tracker = trackerWithSequence();
  const usedKeys = [];
  const post = async (_path, _body, options) => {
    usedKeys.push(options.headers[PAYOUT_IDEMPOTENCY_HEADER]);
    return { success: true, idempotentReplay: false, transaction: { _id: `payout-${usedKeys.length}` } };
  };

  const first = await submitPayoutAttempt(tracker, basePayload(), post);
  const second = await submitPayoutAttempt(tracker, basePayload(), post);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(usedKeys.length, 2);
  assert.notEqual(usedKeys[0], usedKeys[1]);
});

test('key rotates when amount, currency, method, or payout details change', () => {
  const tracker = trackerWithSequence();
  const base = basePayload();
  const keyFor = (payload) => tracker.begin(payload).headers[PAYOUT_IDEMPOTENCY_HEADER];

  const original = keyFor(base);
  assert.equal(keyFor({ ...base }), original, 'same intent reuses the key');
  assert.equal(
    keyFor({ payoutDetails: { phone: '01000000000' }, payoutMethod: 'vodafone_cash', currency: 'EGP', amount: 250 }),
    original,
    'same intent in another property order reuses the key'
  );

  const afterAmount = keyFor({ ...base, amount: 300 });
  assert.notEqual(afterAmount, original);

  const afterMethod = keyFor({ ...base, amount: 300, payoutMethod: 'instapay' });
  assert.notEqual(afterMethod, afterAmount);

  const afterDetails = keyFor({
    ...base,
    amount: 300,
    payoutMethod: 'instapay',
    payoutDetails: { phone: '01000000000', ipaAddress: 'teacher@instapay' },
  });
  assert.notEqual(afterDetails, afterMethod);

  const afterDetailEdit = keyFor({
    ...base,
    amount: 300,
    payoutMethod: 'instapay',
    payoutDetails: { phone: '01000000000', ipaAddress: 'other@instapay' },
  });
  assert.notEqual(afterDetailEdit, afterDetails);

  const afterCurrency = keyFor({
    ...base,
    amount: 300,
    currency: 'USD',
    payoutMethod: 'instapay',
    payoutDetails: { phone: '01000000000', ipaAddress: 'other@instapay' },
  });
  assert.notEqual(afterCurrency, afterDetailEdit);
});

test('explicit invalidation on a user edit rotates the key even if the values are restored', () => {
  const tracker = trackerWithSequence();
  const base = basePayload();
  const first = tracker.begin(base);
  tracker.invalidate();
  const restored = tracker.begin(base);
  assert.notEqual(restored.key, first.key);
  assert.notEqual(
    restored.headers[PAYOUT_IDEMPOTENCY_HEADER],
    first.headers[PAYOUT_IDEMPOTENCY_HEADER]
  );
});

test('a stale failure from an invalidated or replaced intent cannot resurrect or clear another key', () => {
  const tracker = trackerWithSequence();
  const first = tracker.begin(basePayload());
  tracker.invalidate();
  tracker.markFailed(first.key, new TypeError('Failed to fetch'));

  const afterEdit = tracker.begin(basePayload());
  assert.notEqual(afterEdit.key, first.key, 'editing during an in-flight request must not restore the old key');

  const newer = tracker.begin({ ...basePayload(), amount: 300 });
  tracker.markFailed(first.key, new TypeError('Failed to fetch'));
  tracker.markSucceeded(first.key, { success: true, idempotentReplay: false });
  const stillNewer = tracker.begin({ ...basePayload(), amount: 300 });
  assert.equal(stillNewer.key, newer.key, 'a settled stale attempt must leave the newer intent untouched');
});

test('idempotentReplay handling only accepts strict true and settles replay as success exactly once', async () => {
  assert.equal(isPayoutReplayResponse({ idempotentReplay: true }), true);
  for (const response of [{}, { idempotentReplay: false }, { idempotentReplay: 'true' }, { idempotentReplay: 1 }, null, undefined]) {
    assert.equal(isPayoutReplayResponse(response), false);
  }

  const tracker = trackerWithSequence();
  const usedKeys = [];
  let postCalls = 0;
  const replayPost = async (_path, _body, options) => {
    postCalls += 1;
    usedKeys.push(options.headers[PAYOUT_IDEMPOTENCY_HEADER]);
    return { success: true, idempotentReplay: true, transaction: { _id: 'payout-replay' } };
  };

  const replay = await submitPayoutAttempt(tracker, basePayload(), replayPost);
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(postCalls, 1, 'handling a replay response must not send another request');

  const next = await submitPayoutAttempt(tracker, basePayload(), replayPost);
  assert.equal(next.ok, true);
  assert.equal(postCalls, 2);
  assert.notEqual(usedKeys[1], usedKeys[0], 'a replayed payout is settled and must rotate the key');
});
