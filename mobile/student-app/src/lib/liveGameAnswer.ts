/**
 * Pure response-classification and round-scoped state helpers for the native
 * student live-classroom quick quiz.
 *
 * Backend contract (`backend/routes/live.js` + `classroomStateService.js`):
 * - POST /api/live/sessions/:roomId/game-answer
 *   - accepted: HTTP 201 `{ submission: { isCorrect, starsAwarded, ... }, classroomState }`
 *   - duplicate for the same round: HTTP 409 `{ ok: false, status: 409,
 *     code: 'ALREADY_SUBMITTED', message }`
 *   - expired round: HTTP 410 `{ code: 'GAME_ROUND_EXPIRED', message }`
 *   - other validation errors: 4xx `{ code?, message }`; server failures: 5xx
 *
 * The mobile API client resolves on 2xx and throws `ApiError` with
 * `{ status, code, data, message }` for everything else, so the quiz must only
 * treat an accepted 2xx response or an explicit duplicate-409 as answered.
 *
 * This module has no React Native imports so it can be unit-tested with Node.
 */

/** The live route answers an accepted submission with HTTP 201. */
export const GAME_ANSWER_SUCCESS_STATUS = 201;

export interface GameAnswerSubmission {
  isCorrect: boolean;
  starsAwarded: number;
}

export interface GameAnswerSuccessPayload {
  submission?: GameAnswerSubmission;
  classroomState?: unknown;
}

export type GameAnswerOutcome =
  | {
      kind: 'accepted';
      status: number;
      alreadySubmitted: boolean;
      submission?: GameAnswerSubmission;
    }
  | {
      kind: 'rejected';
      status: number;
      retryable: boolean;
      code?: string;
      message?: string;
    };

export interface GameAnswerResponseInput {
  status: number;
  data?: unknown;
}

export interface LiveGameAnswerError {
  roundId: string;
  message: string;
  retryable: boolean;
}

export interface LiveGameAnswerResult {
  roundId: string;
  isCorrect: boolean;
  starsAwarded: number;
  alreadySubmitted: boolean;
}

export interface LiveGameAnswerState {
  /** Round confirmed by the server (2xx success or explicit ALREADY_SUBMITTED 409). */
  answeredRoundId: string;
  /** Rounds with a request currently in flight (it may span a round change). */
  pendingRoundIds: string[];
  /** Last rejection, scoped to the round it belongs to. */
  error: LiveGameAnswerError | null;
  /** Confirmed result, scoped to the round it belongs to. */
  result: LiveGameAnswerResult | null;
}

export const INITIAL_LIVE_GAME_ANSWER_STATE: LiveGameAnswerState = {
  answeredRoundId: '',
  pendingRoundIds: [],
  error: null,
  result: null,
};

export type LiveGameAnswerAction =
  | { type: 'start'; roundId: string }
  | {
      type: 'resolve';
      roundId: string;
      activeRoundId: string;
      outcome: GameAnswerOutcome;
      errorMessage?: string;
    }
  | { type: 'dismiss_result' };

export interface LiveGameAnswerView {
  answered: boolean;
  submitting: boolean;
  error: LiveGameAnswerError | null;
  result: LiveGameAnswerResult | null;
}

const ALREADY_SUBMITTED_CODES = new Set([
  'ALREADY_SUBMITTED',
  'ALREADY_ANSWERED',
  'ANSWER_ALREADY_SUBMITTED',
  'DUPLICATE_SUBMISSION',
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readNonEmptyString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeRoundId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseSubmission(value: unknown): GameAnswerSubmission | undefined {
  const record = asRecord(value);
  if (typeof record.isCorrect !== 'boolean') return undefined;
  const stars = typeof record.starsAwarded === 'number' && Number.isFinite(record.starsAwarded)
    ? Math.max(0, Math.trunc(record.starsAwarded))
    : 0;
  return { isCorrect: record.isCorrect, starsAwarded: stars };
}

function looksLikeAlreadySubmittedMessage(message: string | undefined): boolean {
  if (!message) return false;
  return (
    /\balready\s+(?:been\s+)?(?:submitted|answered)\b/i.test(message)
    || /\bduplicate\s+(?:answer|submission)\b/i.test(message)
    || /(?:تم\s+إرسال\s+إجابتك|تمت?\s+الإجابة)[\s\S]*(?:بالفعل|مسبقاً|مسبقا|سابقاً|سابقا)/.test(message)
  );
}

/**
 * A 409 only counts as an accepted answer when the response explicitly says the
 * answer was already submitted. A generic 409 (invalid target, expired game,
 * etc.) must stay a rejection.
 */
export function isAlreadySubmittedConflict(
  status: number,
  code?: string,
  message?: string
): boolean {
  if (status !== 409) return false;
  const normalizedCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (normalizedCode && ALREADY_SUBMITTED_CODES.has(normalizedCode)) return true;
  return looksLikeAlreadySubmittedMessage(message);
}

/** Network failures, timeouts, rate limits and 5xx are transient and safe to retry. */
export function isRetryableGameAnswerStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || (status >= 500 && status < 600);
}

/** Classify a wire-like `{ status, data }` response (also used for error bodies). */
export function classifyGameAnswerResponse(response: GameAnswerResponseInput): GameAnswerOutcome {
  const rawStatus = asRecord(response).status;
  const status = typeof rawStatus === 'number' && Number.isFinite(rawStatus)
    ? Math.trunc(rawStatus)
    : 0;
  const body = asRecord(asRecord(response).data);
  const submission = parseSubmission(body.submission);

  if (status >= 200 && status < 300) {
    return {
      kind: 'accepted',
      status,
      alreadySubmitted: false,
      ...(submission ? { submission } : {}),
    };
  }

  const code =
    readNonEmptyString(body, 'code')
    ?? readNonEmptyString(body, 'errorCode')
    ?? readNonEmptyString(body, 'reason');
  const message =
    readNonEmptyString(body, 'message')
    ?? readNonEmptyString(body, 'error')
    ?? readNonEmptyString(body, 'detail');
  const explicitAlreadySubmitted = body.alreadySubmitted === true || body.duplicate === true;

  if (
    status === 409
    && (explicitAlreadySubmitted || isAlreadySubmittedConflict(status, code, message))
  ) {
    return {
      kind: 'accepted',
      status,
      alreadySubmitted: true,
      ...(submission ? { submission } : {}),
    };
  }

  return {
    kind: 'rejected',
    status,
    retryable: isRetryableGameAnswerStatus(status),
    ...(code ? { code } : {}),
    ...(message ? { message } : {}),
  };
}

/**
 * Classify anything thrown by `api.post` (normally an `ApiError` with
 * `{ status, code, data, message }`, or a plain transport `Error`).
 */
export function classifyGameAnswerError(error: unknown): GameAnswerOutcome {
  const record = asRecord(error);
  const rawStatus = record.status;
  const hasStatus = typeof rawStatus === 'number' && Number.isFinite(rawStatus);
  const status = hasStatus ? Math.trunc(rawStatus as number) : 0;
  const data = asRecord(record.data);
  const errorCode = readNonEmptyString(record, 'code') ?? readNonEmptyString(data, 'code');
  const errorMessage =
    readNonEmptyString(data, 'message')
    ?? readNonEmptyString(data, 'error')
    ?? readNonEmptyString(record, 'message');

  if (!hasStatus && Object.keys(data).length === 0) {
    // Plain thrown Error (e.g. a fetch TypeError): transport failure, retryable.
    return {
      kind: 'rejected',
      status: 0,
      retryable: true,
      code: 'NETWORK_ERROR',
      ...(errorMessage ? { message: errorMessage } : {}),
    };
  }

  return classifyGameAnswerResponse({
    status,
    data: {
      ...data,
      ...(errorCode ? { code: errorCode } : {}),
      ...(errorMessage ? { message: errorMessage } : {}),
    },
  });
}

/** Round-scoped reducer for the quiz UI. Only a confirmed current-round acceptance marks it answered. */
export function liveGameAnswerReducer(
  state: LiveGameAnswerState,
  action: LiveGameAnswerAction
): LiveGameAnswerState {
  switch (action.type) {
    case 'start': {
      const roundId = normalizeRoundId(action.roundId);
      if (!roundId) return state;
      if (state.answeredRoundId === roundId || state.pendingRoundIds.includes(roundId)) {
        return state;
      }
      return {
        ...state,
        pendingRoundIds: [...state.pendingRoundIds, roundId],
        error: state.error?.roundId === roundId ? null : state.error,
      };
    }
    case 'resolve': {
      const roundId = normalizeRoundId(action.roundId);
      const activeRoundId = normalizeRoundId(action.activeRoundId);
      if (!roundId) return state;

      const pendingRoundIds = state.pendingRoundIds.filter((id) => id !== roundId);
      const isCurrentRound = Boolean(activeRoundId) && roundId === activeRoundId;

      if (action.outcome.kind === 'accepted') {
        const clearedError = state.error?.roundId === roundId ? null : state.error;
        if (!isCurrentRound) {
          // Late confirmation for a round that is no longer active: never mark
          // the currently active round answered and never show its result there.
          return { ...state, pendingRoundIds, error: clearedError };
        }
        return {
          answeredRoundId: roundId,
          pendingRoundIds,
          error: clearedError,
          result: {
            roundId,
            isCorrect: action.outcome.submission?.isCorrect === true,
            starsAwarded: action.outcome.submission?.starsAwarded ?? 0,
            alreadySubmitted: action.outcome.alreadySubmitted,
          },
        };
      }

      if (!isCurrentRound) {
        // Late failure for an old round must not surface as an error on the new round.
        return { ...state, pendingRoundIds };
      }

      const message =
        (action.errorMessage || action.outcome.message || '').trim()
        || 'Could not submit your answer — please try again.';
      return {
        ...state,
        pendingRoundIds,
        error: { roundId, message, retryable: action.outcome.retryable },
      };
    }
    case 'dismiss_result':
      return state.result ? { ...state, result: null } : state;
    default:
      return state;
  }
}

/** Derive everything the active round's quiz may show from round-scoped state. */
export function selectLiveGameAnswerView(
  state: LiveGameAnswerState,
  activeRoundId: string | undefined | null
): LiveGameAnswerView {
  const roundId = normalizeRoundId(activeRoundId);
  if (!roundId) {
    return { answered: false, submitting: false, error: null, result: null };
  }
  return {
    answered: state.answeredRoundId === roundId,
    submitting: state.pendingRoundIds.includes(roundId),
    error: state.error && state.error.roundId === roundId ? state.error : null,
    result:
      state.answeredRoundId === roundId && state.result && state.result.roundId === roundId
        ? state.result
        : null,
  };
}

/** Localized, actionable error copy for rejected submissions. */
export function getGameAnswerErrorMessage(
  outcome: GameAnswerOutcome,
  locale: string | undefined
): string {
  if (outcome.kind === 'accepted') return '';
  const isAr = (locale || '').toLowerCase().startsWith('ar');
  if (outcome.retryable) {
    return isAr
      ? 'تعذر إرسال الإجابة — تحقق من اتصالك بالإنترنت ثم أعد المحاولة'
      : 'Could not send your answer — check your connection and try again';
  }
  if (outcome.code === 'GAME_ROUND_EXPIRED') {
    return isAr
      ? 'انتهى وقت هذه الجولة — انتظر كشف النتيجة أو الجولة التالية'
      : 'This round has ended — wait for the result or the next round';
  }
  if (outcome.code === 'STUDENT_REMOVED_FROM_ROOM') {
    return isAr
      ? 'تم إيقاف صلاحيتك في هذه الجلسة'
      : 'You are no longer allowed to participate in this session';
  }
  return isAr
    ? 'لم يتم قبول الإجابة — يمكنك المحاولة مرة أخرى'
    : 'Your answer was not accepted — you can try again';
}

/** Text shown in the existing result pill after a confirmed answer. */
export function getGameAnswerResultText(result: LiveGameAnswerResult): string {
  if (result.alreadySubmitted) return 'تم إرسال إجابتك بالفعل';
  if (result.isCorrect) {
    return `ما شاء الله! إجابة صحيحة 🌟 (+${result.starsAwarded} نجوم)`;
  }
  return 'تم إرسال إجابتك — تابع كشف النتيجة مع المعلم';
}
