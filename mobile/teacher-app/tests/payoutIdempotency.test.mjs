import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const payout = require('../.tmp-test-build/lib/payoutIdempotency.js');

const {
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
} = payout;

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

test('mobile payout key is 128 CSPRNG bits encoded in the backend format', () => {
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

  assert.equal(isValidPayoutIdempotencyKey('A1234567'), true);
  assert.equal(isValidPayoutIdempotencyKey(`A${'b'.repeat(127)}`), true);
  assert.equal(isValidPayoutIdempotencyKey('A123456'), false);
  assert.equal(isValidPayoutIdempotencyKey(`A${'b'.repeat(128)}`), false);
  assert.equal(isValidPayoutIdempotencyKey('_payout_12345678'), false);
  assert.equal(isValidPayoutIdempotencyKey('payout_12345678!'), false);
  assert.equal(isValidPayoutIdempotencyKey(undefined), false);
});

test('mobile default generator uses CSPRNG, is random, and fails closed without one', () => {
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

  let calls = 0;
  const stubbed = withStubbedCrypto({
    getRandomValues(array) {
      calls += 1;
      array.fill(0xcd);
      return array;
    },
  }, () => createPayoutIdempotencyKey());
  assert.equal(calls, 1);
  assert.equal(stubbed, `payout_${'cd'.repeat(16)}`);

  withStubbedCrypto(undefined, () => {
    assert.throws(() => createPayoutIdempotencyKey(), /cryptographically secure random source/);
  });
  assert.throws(() => createPayoutIdempotencyKey(() => new Uint8Array(8)), /requires 16 random bytes/);
  assert.throws(() => createPayoutIdempotencyKey(() => Array(16).fill(1)), /requires 16 random bytes/);
});

test('mobile intent signature is stable across key order and changes for every payout field', () => {
  const payload = basePayload();
  assert.equal(
    payoutIntentSignature(payload),
    payoutIntentSignature({ payoutDetails: { phone: '01000000000' }, payoutMethod: 'vodafone_cash', currency: 'EGP', amount: 250 })
  );
  assert.notEqual(payoutIntentSignature(payload), payoutIntentSignature({ ...payload, amount: 251 }));
  assert.notEqual(payoutIntentSignature(payload), payoutIntentSignature({ ...payload, currency: 'USD' }));
  assert.notEqual(payoutIntentSignature(payload), payoutIntentSignature({ ...payload, payoutMethod: 'instapay' }));
  assert.notEqual(
    payoutIntentSignature(payload),
    payoutIntentSignature({ ...payload, payoutDetails: { phone: '01000000001' } })
  );
  assert.notEqual(
    payoutIntentSignature(payload),
    payoutIntentSignature({ ...payload, payoutDetails: { phone: '01000000000', ipaAddress: 'teacher@instapay' } })
  );
});

test('mobile uncertain failures keep the key; definitive rejections are classified separately', () => {
  const uncertain = [
    new TypeError('Failed to fetch'),
    Object.assign(new Error('aborted'), { name: 'AbortError' }),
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

test('mobile uncertain retry reuses the same Idempotency-Key header and treats replay as success once', async () => {
  const tracker = trackerWithSequence();
  const calls = [];
  let serverAttempts = 0;

  const post = async (path, body, options) => {
    calls.push({ path, body, options });
    serverAttempts += 1;
    if (serverAttempts === 1) {
      throw Object.assign(new Error('تعذر الاتصال بالخادم'), { status: 0, code: 'NETWORK_ERROR' });
    }
    return { success: true, idempotentReplay: true, transaction: { _id: 'payout-1', status: 'pending' } };
  };

  const payload = basePayload();
  const first = await submitPayoutAttempt(tracker, payload, post);
  assert.equal(first.ok, false);
  assert.equal(first.uncertain, true);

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

test('mobile network, timeout, and 5xx failures keep the key; success rotates it', async () => {
  const cases = [
    new TypeError('Network request failed'),
    Object.assign(new Error('aborted'), { name: 'AbortError' }),
    Object.assign(new Error('انتهت مهلة الاتصال'), { status: 408, code: 'TIMEOUT' }),
    Object.assign(new Error('HTTP 500'), { status: 500 }),
    Object.assign(new Error('HTTP 503'), { status: 503 }),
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
    assert.equal(usedKeys.length, 2);
    assert.equal(usedKeys[0], usedKeys[1], `key must be reused after ${failure.message}`);

    await submitPayoutAttempt(tracker, basePayload(), post);
    assert.equal(usedKeys.length, 3);
    assert.notEqual(usedKeys[2], usedKeys[1], 'confirmed success must rotate the key');
  }
});

test('mobile definitive 4xx releases the key and a replayed payout settles as success once', async () => {
  const tracker = trackerWithSequence();
  const usedKeys = [];
  let fail = true;
  const post = async (_path, _body, options) => {
    usedKeys.push(options.headers[PAYOUT_IDEMPOTENCY_HEADER]);
    if (fail) {
      throw Object.assign(new Error('طلب سحب قيد المراجعة'), { status: 409, code: 'PAYOUT_ALREADY_PENDING' });
    }
    return { success: true, idempotentReplay: true, transaction: { _id: 'payout-replay' } };
  };

  const rejected = await submitPayoutAttempt(tracker, basePayload(), post);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.uncertain, false);
  fail = false;
  const replay = await submitPayoutAttempt(tracker, basePayload(), post);
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(usedKeys.length, 2);
  assert.notEqual(usedKeys[0], usedKeys[1], 'a definitive 4xx must not reuse its key');

  const next = await submitPayoutAttempt(tracker, basePayload(), post);
  assert.equal(next.ok, true);
  assert.equal(replay.ok && next.replayed, true);
  assert.equal(usedKeys.length, 3);
  assert.notEqual(usedKeys[2], usedKeys[1], 'a replay is confirmed success and must rotate the next key');

  assert.equal(isPayoutReplayResponse({ idempotentReplay: true }), true);
  for (const response of [{}, { idempotentReplay: false }, { idempotentReplay: 'true' }, { idempotentReplay: 1 }, null, undefined]) {
    assert.equal(isPayoutReplayResponse(response), false);
  }
});

test('mobile key rotates on intent change, explicit invalidation, and stale failures never resurrect it', () => {
  const tracker = trackerWithSequence();
  const base = basePayload();
  const keyFor = (payload) => tracker.begin(payload).headers[PAYOUT_IDEMPOTENCY_HEADER];

  const original = keyFor(base);
  assert.equal(keyFor({ ...base }), original);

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
  const afterCurrency = keyFor({
    ...base,
    amount: 300,
    currency: 'USD',
    payoutMethod: 'instapay',
    payoutDetails: { phone: '01000000000', ipaAddress: 'teacher@instapay' },
  });
  assert.notEqual(afterCurrency, afterDetails);

  const beforeEdit = tracker.begin(base);
  tracker.invalidate();
  const restored = tracker.begin(base);
  assert.notEqual(restored.key, beforeEdit.key, 'any field edit rotates the key');

  // In-flight edit invalidates the key; the stale uncertain failure must not restore it.
  const inFlight = tracker.begin(base);
  tracker.invalidate();
  tracker.markFailed(inFlight.key, new TypeError('Network request failed'));
  const afterStaleFailure = tracker.begin(base);
  assert.notEqual(afterStaleFailure.key, inFlight.key);

  // A stale settlement must not clear a newer intent's key.
  const newer = tracker.begin({ ...base, amount: 400 });
  tracker.markSucceeded(inFlight.key, { success: true, idempotentReplay: false });
  tracker.markFailed(inFlight.key, new TypeError('Network request failed'));
  assert.equal(tracker.begin({ ...base, amount: 400 }).key, newer.key);
});
