/**
 * Client-side payout idempotency for POST /api/finance/teacher/request-payout.
 *
 * A key is bound to one exact payout intent. It is reused while retries follow an
 * uncertain outcome (network error, timeout, 5xx) so the backend can replay the
 * original payout instead of creating a second one. It is discarded after a
 * confirmed success (including `idempotentReplay: true`), after a definitive 4xx
 * rejection, and whenever the teacher changes any payout field.
 */

export const PAYOUT_REQUEST_PATH = '/api/finance/teacher/request-payout';
export const PAYOUT_IDEMPOTENCY_HEADER = 'Idempotency-Key';
export const PAYOUT_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

const KEY_RANDOM_BYTES = 16;
const KEY_PREFIX = 'payout_';
const HEX = '0123456789abcdef';
const EMPTY_INTENT = Object.freeze({ key: null, signature: null });

function defaultRandomBytes(byteCount) {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('A cryptographically secure random source is unavailable');
  }
  const bytes = new Uint8Array(byteCount);
  cryptoApi.getRandomValues(bytes);
  return bytes;
}

export function isValidPayoutIdempotencyKey(value) {
  return typeof value === 'string' && PAYOUT_IDEMPOTENCY_KEY_PATTERN.test(value);
}

/**
 * Build a 128-bit random key (`payout_` + 32 hex chars, 39 chars total).
 * `randomBytes` is injectable for tests; production callers use the platform CSPRNG.
 */
export function createPayoutIdempotencyKey(randomBytes = defaultRandomBytes) {
  const bytes = randomBytes(KEY_RANDOM_BYTES);
  if (!(bytes instanceof Uint8Array) || bytes.length < KEY_RANDOM_BYTES) {
    throw new Error('Payout idempotency key generation requires 16 random bytes');
  }
  let entropy = '';
  for (let index = 0; index < KEY_RANDOM_BYTES; index += 1) {
    const byte = bytes[index] & 0xff;
    entropy += HEX[byte >> 4] + HEX[byte & 0x0f];
  }
  const key = `${KEY_PREFIX}${entropy}`;
  if (!isValidPayoutIdempotencyKey(key)) {
    throw new Error('Generated payout idempotency key is invalid');
  }
  return key;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) sorted[key] = canonicalize(value[key]);
    }
    return sorted;
  }
  return value;
}

/** Stable representation of every field that defines the payout intent. */
export function payoutIntentSignature(payload) {
  return JSON.stringify(canonicalize(payload ?? {}));
}

/** The server replays an already-created payout with `idempotentReplay: true`. */
export function isPayoutReplayResponse(response) {
  return response?.idempotentReplay === true;
}

/**
 * Network errors, timeouts and 5xx responses leave the outcome unknown, so the
 * same key must be retried. Definitive 4xx rejections did not create a payout and
 * release the key. The backend's explicit retry conflict keeps the key as well.
 */
export function isUncertainPayoutFailure(error) {
  if (!error) return true;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  const code = typeof error.code === 'string' ? error.code : '';
  if (code === 'PAYOUT_IDEMPOTENCY_RETRY') return true;
  const statusValue = error.status ?? error.response?.status;
  const status = typeof statusValue === 'number' ? statusValue : Number(statusValue);
  if (!Number.isFinite(status) || status <= 0) return true;
  if (status === 408 || status === 425 || status === 429) return true;
  return status >= 500;
}

/**
 * Per-form intent tracker. Hold one instance in a ref for the lifetime of the
 * form; `begin` is called for each submit, `invalidate` for each field edit.
 */
export function createPayoutIntentTracker(options = {}) {
  const { generateKey = () => createPayoutIdempotencyKey(options.randomBytes) } = options;
  let state = EMPTY_INTENT;

  return {
    begin(payload) {
      const signature = payoutIntentSignature(payload);
      if (!state.key || state.signature !== signature) {
        state = { key: generateKey(), signature };
      }
      return {
        key: state.key,
        payload,
        headers: { [PAYOUT_IDEMPOTENCY_HEADER]: state.key },
      };
    },

    invalidate() {
      state = EMPTY_INTENT;
    },

    markSucceeded(key, response) {
      const replayed = isPayoutReplayResponse(response);
      if (!state.key || state.key !== key) return { applied: false, replayed };
      state = EMPTY_INTENT;
      return { applied: true, replayed };
    },

    markFailed(key, error) {
      const uncertain = isUncertainPayoutFailure(error);
      if (!state.key || state.key !== key) return { applied: false, uncertain };
      if (!uncertain) state = EMPTY_INTENT;
      return { applied: true, uncertain };
    },
  };
}

/**
 * Runs one payout attempt: attaches the idempotency header, keeps the key on an
 * uncertain failure, and settles the key on confirmed success (fresh payout or
 * `idempotentReplay: true` replay) or a definitive rejection. Never logs the key.
 */
export async function submitPayoutAttempt(tracker, payload, post) {
  const attempt = tracker.begin(payload);
  let response;
  try {
    response = await post(PAYOUT_REQUEST_PATH, attempt.payload, {
      headers: { ...attempt.headers },
    });
  } catch (error) {
    const { uncertain } = tracker.markFailed(attempt.key, error);
    return { ok: false, error, uncertain };
  }
  const { replayed } = tracker.markSucceeded(attempt.key, response);
  return { ok: true, response, replayed };
}
