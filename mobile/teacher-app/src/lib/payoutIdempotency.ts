/**
 * Client-side payout idempotency for POST /api/finance/teacher/request-payout.
 *
 * A key is bound to one exact payout intent. It is reused while retries follow an
 * uncertain outcome (network error, timeout, 5xx) so the backend can replay the
 * original payout instead of creating a second one. It is discarded after a
 * confirmed success (including `idempotentReplay: true`), after a definitive 4xx
 * rejection, and whenever the teacher changes any payout field.
 *
 * This module is intentionally free of Expo/React Native imports so it can be
 * compiled and tested under Node. The wallet screen injects the native CSPRNG
 * (`expo-crypto`'s `getRandomBytes`) when creating the tracker.
 */

export const PAYOUT_REQUEST_PATH = '/api/finance/teacher/request-payout';
export const PAYOUT_IDEMPOTENCY_HEADER = 'Idempotency-Key';
export const PAYOUT_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

const KEY_RANDOM_BYTES = 16;
const KEY_PREFIX = 'payout_';
const HEX = '0123456789abcdef';

export type PayoutPayload = Record<string, unknown>;
export type PayoutRandomBytes = (byteCount: number) => Uint8Array;

export interface PayoutAttempt<TPayload extends PayoutPayload = PayoutPayload> {
  key: string;
  payload: TPayload;
  headers: Record<string, string>;
}

export interface PayoutPostOptions {
  headers: Record<string, string>;
}

export type PayoutPostTransport = (
  path: string,
  payload: PayoutPayload,
  options: PayoutPostOptions
) => Promise<unknown>;

export type PayoutSubmitResult =
  | { ok: true; response: unknown; replayed: boolean }
  | { ok: false; error: unknown; uncertain: boolean };

export interface PayoutIntentTracker {
  begin<TPayload extends PayoutPayload>(payload: TPayload): PayoutAttempt<TPayload>;
  invalidate(): void;
  markSucceeded(key: string, response: unknown): { applied: boolean; replayed: boolean };
  markFailed(key: string, error: unknown): { applied: boolean; uncertain: boolean };
}

interface PayoutIntentState {
  key: string | null;
  signature: string | null;
}

interface PayoutTrackerOptions {
  generateKey?: () => string;
  randomBytes?: PayoutRandomBytes;
}

const EMPTY_INTENT: PayoutIntentState = Object.freeze({ key: null, signature: null });

function defaultRandomBytes(byteCount: number): Uint8Array {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('A cryptographically secure random source is unavailable');
  }
  const bytes = new Uint8Array(byteCount);
  cryptoApi.getRandomValues(bytes);
  return bytes;
}

export function isValidPayoutIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && PAYOUT_IDEMPOTENCY_KEY_PATTERN.test(value);
}

/**
 * Build a 128-bit random key (`payout_` + 32 hex chars, 39 chars total).
 * `randomBytes` is injectable for tests; the wallet passes `expo-crypto`'s
 * native `getRandomBytes` generator.
 */
export function createPayoutIdempotencyKey(
  randomBytes: PayoutRandomBytes = defaultRandomBytes
): string {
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

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) sorted[key] = canonicalize(entry);
    }
    return sorted;
  }
  return value;
}

/** Stable representation of every field that defines the payout intent. */
export function payoutIntentSignature(payload: unknown): string {
  return JSON.stringify(canonicalize(payload ?? {}));
}

/** The server replays an already-created payout with `idempotentReplay: true`. */
export function isPayoutReplayResponse(response: unknown): boolean {
  return Boolean(
    response
    && typeof response === 'object'
    && (response as { idempotentReplay?: unknown }).idempotentReplay === true
  );
}

/**
 * Network errors, timeouts and 5xx responses leave the outcome unknown, so the
 * same key must be retried. Definitive 4xx rejections did not create a payout and
 * release the key. The backend's explicit retry conflict keeps the key as well.
 */
export function isUncertainPayoutFailure(error: unknown): boolean {
  if (!error) return true;
  if (typeof error !== 'object') return true;
  const failure = error as {
    name?: unknown;
    code?: unknown;
    status?: unknown;
    response?: { status?: unknown } | null;
  };
  if (failure.name === 'AbortError' || failure.name === 'TimeoutError') return true;
  if (typeof failure.code === 'string' && failure.code === 'PAYOUT_IDEMPOTENCY_RETRY') return true;
  const statusValue = failure.status ?? failure.response?.status;
  const status = typeof statusValue === 'number' ? statusValue : Number(statusValue);
  if (!Number.isFinite(status) || status <= 0) return true;
  if (status === 408 || status === 425 || status === 429) return true;
  return status >= 500;
}

/**
 * Per-form intent tracker. Hold one instance in a ref for the lifetime of the
 * form; `begin` is called for each submit, `invalidate` for each field edit.
 */
export function createPayoutIntentTracker(options: PayoutTrackerOptions = {}): PayoutIntentTracker {
  const generateKey = options.generateKey ?? (() => createPayoutIdempotencyKey(options.randomBytes));
  let state: PayoutIntentState = EMPTY_INTENT;

  return {
    begin<TPayload extends PayoutPayload>(payload: TPayload): PayoutAttempt<TPayload> {
      const signature = payoutIntentSignature(payload);
      let key = state.key;
      if (!key || state.signature !== signature) {
        key = generateKey();
        state = { key, signature };
      }
      return {
        key,
        payload,
        headers: { [PAYOUT_IDEMPOTENCY_HEADER]: key },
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
export async function submitPayoutAttempt(
  tracker: PayoutIntentTracker,
  payload: PayoutPayload,
  post: PayoutPostTransport
): Promise<PayoutSubmitResult> {
  const attempt = tracker.begin(payload);
  let response: unknown;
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
