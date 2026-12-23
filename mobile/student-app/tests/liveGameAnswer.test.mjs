import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const gameAnswer = require('../.tmp-test-build/lib/liveGameAnswer.js');

const {
  GAME_ANSWER_SUCCESS_STATUS,
  INITIAL_LIVE_GAME_ANSWER_STATE,
  buildGameAnswerRequestBody,
  classifyGameAnswerError,
  classifyGameAnswerResponse,
  getGameAnswerErrorMessage,
  getGameAnswerResultText,
  isAlreadySubmittedConflict,
  liveGameAnswerReducer,
  selectLiveGameAnswerView,
} = gameAnswer;

function run(actions, initial = INITIAL_LIVE_GAME_ANSWER_STATE) {
  let state = initial;
  for (const action of actions) {
    state = liveGameAnswerReducer(state, action);
  }
  return state;
}

function resolveAction(roundId, activeRoundId, outcome, errorMessage) {
  return {
    type: 'resolve',
    roundId,
    activeRoundId,
    outcome,
    ...(errorMessage ? { errorMessage } : {}),
  };
}

function acceptedResponse(isCorrect, starsAwarded) {
  return classifyGameAnswerResponse({
    status: 201,
    data: {
      submission: { isCorrect, starsAwarded },
      classroomState: { activeGame: { roundId: 'ignored-by-client' } },
    },
  });
}

function alreadySubmittedApiError() {
  return Object.assign(new Error('تم إرسال إجابتك لهذه الجولة بالفعل'), {
    name: 'ApiError',
    status: 409,
    code: 'ALREADY_SUBMITTED',
    data: {
      ok: false,
      status: 409,
      code: 'ALREADY_SUBMITTED',
      message: 'تم إرسال إجابتك لهذه الجولة بالفعل',
    },
  });
}

test('201 accepted answer is classified with submission details', () => {
  assert.equal(GAME_ANSWER_SUCCESS_STATUS, 201);
  const outcome = acceptedResponse(true, 3);
  assert.equal(outcome.kind, 'accepted');
  assert.equal(outcome.status, 201);
  assert.equal(outcome.alreadySubmitted, false);
  assert.deepEqual(outcome.submission, { isCorrect: true, starsAwarded: 3 });

  const wrong = acceptedResponse(false, 0);
  assert.equal(wrong.kind, 'accepted');
  assert.equal(wrong.alreadySubmitted, false);
  assert.deepEqual(wrong.submission, { isCorrect: false, starsAwarded: 0 });
});

test('other 2xx confirmations without submission still count as sent, with no fake correctness', () => {
  for (const status of [200, 201, 204]) {
    const outcome = classifyGameAnswerResponse({ status, data: {} });
    assert.equal(outcome.kind, 'accepted');
    assert.equal(outcome.status, status);
    assert.equal(outcome.alreadySubmitted, false);
    assert.equal(outcome.submission, undefined);
  }

  const malformed = classifyGameAnswerResponse({
    status: 201,
    data: { submission: { isCorrect: 'yes', starsAwarded: 'many' } },
  });
  assert.equal(malformed.kind, 'accepted');
  assert.equal(malformed.submission, undefined);
});

test('explicit ALREADY_SUBMITTED 409 from the ApiError shape counts as accepted', () => {
  const outcome = classifyGameAnswerError(alreadySubmittedApiError());
  assert.equal(outcome.kind, 'accepted');
  assert.equal(outcome.status, 409);
  assert.equal(outcome.alreadySubmitted, true);

  const codeOnly = classifyGameAnswerError({ status: 409, code: 'ALREADY_SUBMITTED' });
  assert.equal(codeOnly.kind, 'accepted');
  assert.equal(codeOnly.alreadySubmitted, true);

  const bodyOnly = classifyGameAnswerResponse({
    status: 409,
    data: { ok: false, status: 409, code: 'ALREADY_SUBMITTED', message: 'Duplicate' },
  });
  assert.equal(bodyOnly.kind, 'accepted');
  assert.equal(bodyOnly.alreadySubmitted, true);
});

test('duplicate 409 only accepts the explicit contract: code ALREADY_SUBMITTED or strict alreadySubmitted flag', () => {
  for (const data of [
    { code: 'ALREADY_SUBMITTED' },
    { code: 'already_submitted' },
    { code: 'ALREADY_SUBMITTED', message: 'Anything' },
    { ok: false, status: 409, code: 'ALREADY_SUBMITTED' },
    { ok: false, alreadySubmitted: true },
    { alreadySubmitted: true },
  ]) {
    const outcome = classifyGameAnswerResponse({ status: 409, data });
    assert.equal(outcome.kind, 'accepted', JSON.stringify(data));
    assert.equal(outcome.alreadySubmitted, true, JSON.stringify(data));
  }

  assert.equal(isAlreadySubmittedConflict(409, 'ALREADY_SUBMITTED'), true);
  assert.equal(isAlreadySubmittedConflict(409, ' already_submitted '), true);
  assert.equal(isAlreadySubmittedConflict(409, undefined, true), true);
  assert.equal(isAlreadySubmittedConflict(400, 'ALREADY_SUBMITTED'), false);
  assert.equal(isAlreadySubmittedConflict(409, 'INVALID_TARGET'), false);
  assert.equal(isAlreadySubmittedConflict(409, 'ROUND_CHANGED'), false);
  assert.equal(isAlreadySubmittedConflict(409, undefined, false), false);
  assert.equal(isAlreadySubmittedConflict(409, ''), false);

  const non409 = classifyGameAnswerResponse({
    status: 400,
    data: { code: 'ALREADY_SUBMITTED', message: 'Already submitted' },
  });
  assert.equal(non409.kind, 'rejected');
  assert.equal(non409.alreadySubmitted, undefined);
});

test('free-text prose, alias codes and loose duplicate flags on 409 are rejected', () => {
  for (const data of [
    { message: 'Your answer was already submitted' },
    { message: 'This round has already been answered' },
    { message: 'Duplicate submission detected' },
    { message: 'تم إرسال إجابتك لهذه الجولة بالفعل' },
    { ok: false, status: 409, message: 'Already submitted' },
    { code: 'ALREADY_ANSWERED' },
    { code: 'ANSWER_ALREADY_SUBMITTED' },
    { code: 'DUPLICATE_SUBMISSION' },
    { code: 'ALREADY_SUBMITTED_PREVIOUSLY' },
    { code: 'INVALID_TARGET', message: 'Your answer was already submitted' },
    { code: 'ROUND_CHANGED', message: 'Your answer was already submitted to a previous round' },
    { alreadySubmitted: 'true' },
    { alreadySubmitted: 1 },
    { duplicate: true },
  ]) {
    const outcome = classifyGameAnswerResponse({ status: 409, data });
    assert.equal(outcome.kind, 'rejected', JSON.stringify(data));
    assert.equal(outcome.status, 409, JSON.stringify(data));
    assert.equal(outcome.retryable, false, JSON.stringify(data));
    assert.equal(outcome.alreadySubmitted, undefined, JSON.stringify(data));
  }

  const apiError = Object.assign(new Error('Your answer was already submitted'), {
    name: 'ApiError',
    status: 409,
    data: { ok: false, status: 409, message: 'Your answer was already submitted' },
  });
  const fromError = classifyGameAnswerError(apiError);
  assert.equal(fromError.kind, 'rejected');
  assert.equal(fromError.alreadySubmitted, undefined);
});

test('generic 409 is rejected, never accepted (invalid target, expired game, empty body)', () => {
  for (const data of [
    { ok: false, status: 409, code: 'INVALID_TARGET', message: 'Invalid target' },
    { ok: false, status: 409, code: 'GAME_ROUND_EXPIRED', message: 'Round expired' },
    { ok: false, status: 409, message: 'Target student does not match' },
    { ok: false, status: 409, code: 'ROUND_CHANGED' },
    { ok: false, status: 409 },
    {},
    null,
    undefined,
  ]) {
    const outcome = classifyGameAnswerResponse({ status: 409, data });
    assert.equal(outcome.kind, 'rejected', JSON.stringify(data));
    assert.equal(outcome.status, 409);
    assert.equal(outcome.retryable, false);
  }

  const apiError = Object.assign(new Error('Invalid target'), {
    status: 409,
    code: 'INVALID_TARGET',
    data: { ok: false, status: 409, code: 'INVALID_TARGET', message: 'Invalid target' },
  });
  const fromError = classifyGameAnswerError(apiError);
  assert.equal(fromError.kind, 'rejected');
  assert.equal(fromError.code, 'INVALID_TARGET');
  assert.equal(fromError.retryable, false);
});

test('ROUND_CHANGED 409 is a non-retryable rejection with clear bilingual copy, never accepted', () => {
  const serverMessage = 'تغيّرت الجولة قبل احتساب الإجابة';
  const apiError = Object.assign(new Error(serverMessage), {
    name: 'ApiError',
    status: 409,
    code: 'ROUND_CHANGED',
    data: { ok: false, status: 409, code: 'ROUND_CHANGED', message: serverMessage },
  });
  const outcomes = [
    classifyGameAnswerError(apiError),
    classifyGameAnswerResponse({
      status: 409,
      data: { ok: false, status: 409, code: 'ROUND_CHANGED', message: serverMessage },
    }),
  ];
  for (const outcome of outcomes) {
    assert.equal(outcome.kind, 'rejected');
    assert.equal(outcome.status, 409);
    assert.equal(outcome.code, 'ROUND_CHANGED');
    assert.equal(outcome.retryable, false);
    assert.equal(outcome.alreadySubmitted, undefined);
  }

  const fromError = classifyGameAnswerError(apiError);
  assert.match(getGameAnswerErrorMessage(fromError, 'en'), /round changed/i);
  assert.match(getGameAnswerErrorMessage(fromError, 'en'), /not counted/i);
  assert.match(getGameAnswerErrorMessage(fromError, 'ar'), /تغيّرت الجولة/);
  assert.match(getGameAnswerErrorMessage(fromError, 'ar'), /لم تُحتسب الإجابة/);
  assert.notEqual(getGameAnswerErrorMessage(fromError, 'ar'), getGameAnswerErrorMessage(fromError, 'en'));
});

test('game-answer POST body always carries the roundId captured at submit start', () => {
  assert.deepEqual(
    buildGameAnswerRequestBody({ roundId: ' round-A ', answer: 'خيار ١', asStudent: ' child-1 ' }),
    { answer: 'خيار ١', roundId: 'round-A', asStudent: 'child-1' }
  );

  const direct = buildGameAnswerRequestBody({ roundId: 'round-A', answer: 'خيار ٢', asStudent: '' });
  assert.deepEqual(direct, { answer: 'خيار ٢', roundId: 'round-A' });
  assert.equal('asStudent' in direct, false);
  assert.equal(
    'asStudent' in buildGameAnswerRequestBody({ roundId: 'r', answer: 'a', asStudent: null }),
    false
  );
  assert.throws(() => buildGameAnswerRequestBody({ roundId: '   ', answer: 'a' }), /roundId/);
});

test('network errors, timeouts, 429 and 5xx are rejected as retryable', () => {
  const network = classifyGameAnswerError({
    status: 0,
    code: 'NETWORK_ERROR',
    data: { code: 'NETWORK_ERROR' },
    message: 'تعذر الاتصال بالخادم — تحقق من اتصالك بالإنترنت.',
  });
  assert.equal(network.kind, 'rejected');
  assert.equal(network.status, 0);
  assert.equal(network.retryable, true);

  const plain = classifyGameAnswerError(new TypeError('Network request failed'));
  assert.equal(plain.kind, 'rejected');
  assert.equal(plain.status, 0);
  assert.equal(plain.retryable, true);
  assert.equal(plain.code, 'NETWORK_ERROR');

  const timeout = classifyGameAnswerError({
    status: 408,
    code: 'TIMEOUT',
    data: { code: 'TIMEOUT' },
  });
  assert.equal(timeout.kind, 'rejected');
  assert.equal(timeout.retryable, true);
  assert.equal(timeout.code, 'TIMEOUT');

  const rateLimited = classifyGameAnswerResponse({ status: 429, data: { message: 'Slow down' } });
  assert.equal(rateLimited.kind, 'rejected');
  assert.equal(rateLimited.retryable, true);

  for (const status of [500, 502, 503, 504]) {
    const serverError = classifyGameAnswerError({
      status,
      data: { message: 'Failed to submit game answer' },
    });
    assert.equal(serverError.kind, 'rejected');
    assert.equal(serverError.status, status);
    assert.equal(serverError.retryable, true);
    assert.equal(serverError.message, 'Failed to submit game answer');
  }
});

test('4xx validation failures are rejected and not retryable', () => {
  const expired = classifyGameAnswerError({
    status: 410,
    code: 'GAME_ROUND_EXPIRED',
    data: { code: 'GAME_ROUND_EXPIRED', message: 'انتهى وقت الجولة' },
  });
  assert.equal(expired.kind, 'rejected');
  assert.equal(expired.status, 410);
  assert.equal(expired.retryable, false);
  assert.equal(expired.code, 'GAME_ROUND_EXPIRED');

  const removed = classifyGameAnswerResponse({
    status: 403,
    data: { code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك' },
  });
  assert.equal(removed.kind, 'rejected');
  assert.equal(removed.retryable, false);
  assert.equal(removed.code, 'STUDENT_REMOVED_FROM_ROOM');

  const badRequest = classifyGameAnswerResponse({
    status: 400,
    data: { message: 'الإجابة مطلوبة' },
  });
  assert.equal(badRequest.kind, 'rejected');
  assert.equal(badRequest.status, 400);
  assert.equal(badRequest.retryable, false);
});

test('reducer keeps a round un-answered while in flight and unlocks it after a failure', () => {
  let state = liveGameAnswerReducer(INITIAL_LIVE_GAME_ANSWER_STATE, {
    type: 'start',
    roundId: 'round-1',
  });
  assert.equal(state.answeredRoundId, '');
  assert.deepEqual(state.pendingRoundIds, ['round-1']);

  let view = selectLiveGameAnswerView(state, 'round-1');
  assert.equal(view.answered, false);
  assert.equal(view.submitting, true);
  assert.equal(view.error, null);
  assert.equal(view.result, null);

  // A second tap while the request is in flight is ignored.
  const duplicateStart = liveGameAnswerReducer(state, { type: 'start', roundId: 'round-1' });
  assert.strictEqual(duplicateStart, state);
  assert.deepEqual(state.pendingRoundIds, ['round-1']);

  const rejected = classifyGameAnswerError(new TypeError('Network request failed'));
  const message = getGameAnswerErrorMessage(rejected, 'en');
  assert.match(message, /try again/i);

  state = liveGameAnswerReducer(
    state,
    resolveAction('round-1', 'round-1', rejected, message)
  );
  assert.equal(state.answeredRoundId, '');
  assert.deepEqual(state.pendingRoundIds, []);
  view = selectLiveGameAnswerView(state, 'round-1');
  assert.equal(view.answered, false);
  assert.equal(view.submitting, false);
  assert.equal(view.result, null);
  assert.deepEqual(view.error, {
    roundId: 'round-1',
    message,
    retryable: true,
  });
});

test('failed attempt can retry the same option and only the confirmed round is marked answered', () => {
  const serverError = classifyGameAnswerError({
    status: 500,
    data: { message: 'Failed to submit game answer' },
  });
  let state = run([
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', serverError, getGameAnswerErrorMessage(serverError, 'ar')),
  ]);
  let view = selectLiveGameAnswerView(state, 'r1');
  assert.equal(view.answered, false);
  assert.equal(view.submitting, false);
  assert.equal(view.error?.retryable, true);
  assert.ok(view.error?.message.includes('أعد المحاولة'));

  // Retry the same option: the old error clears and the round is pending again.
  state = liveGameAnswerReducer(state, { type: 'start', roundId: 'r1' });
  view = selectLiveGameAnswerView(state, 'r1');
  assert.equal(view.submitting, true);
  assert.equal(view.error, null);
  assert.equal(view.answered, false);

  // A 201 now confirms the retry.
  state = liveGameAnswerReducer(state, resolveAction('r1', 'r1', acceptedResponse(true, 3)));
  view = selectLiveGameAnswerView(state, 'r1');
  assert.equal(state.answeredRoundId, 'r1');
  assert.equal(view.answered, true);
  assert.equal(view.submitting, false);
  assert.equal(view.error, null);
  assert.deepEqual(view.result, {
    roundId: 'r1',
    isCorrect: true,
    starsAwarded: 3,
    alreadySubmitted: false,
  });
  assert.equal(getGameAnswerResultText(view.result), 'ما شاء الله! إجابة صحيحة 🌟 (+3 نجوم)');

  // A confirmed wrong answer preserves the existing "sent, wait for reveal" text.
  let wrongState = run([
    { type: 'start', roundId: 'r9' },
    resolveAction('r9', 'r9', acceptedResponse(false, 0)),
  ]);
  const wrongView = selectLiveGameAnswerView(wrongState, 'r9');
  assert.equal(wrongView.answered, true);
  assert.deepEqual(wrongView.result, {
    roundId: 'r9',
    isCorrect: false,
    starsAwarded: 0,
    alreadySubmitted: false,
  });
  assert.equal(
    getGameAnswerResultText(wrongView.result),
    'تم إرسال إجابتك — تابع كشف النتيجة مع المعلم'
  );
});

test('retry that gets ALREADY_SUBMITTED 409 is treated as success', () => {
  const network = classifyGameAnswerError(new TypeError('Network request failed'));
  let state = run([
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', network, getGameAnswerErrorMessage(network, 'en')),
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', classifyGameAnswerError(alreadySubmittedApiError())),
  ]);
  const view = selectLiveGameAnswerView(state, 'r1');
  assert.equal(state.answeredRoundId, 'r1');
  assert.equal(view.answered, true);
  assert.equal(view.submitting, false);
  assert.equal(view.error, null);
  assert.equal(view.result.roundId, 'r1');
  assert.equal(view.result.alreadySubmitted, true);
  assert.equal(view.result.isCorrect, false);
  assert.equal(getGameAnswerResultText(view.result), 'تم إرسال إجابتك بالفعل');
});

test('late accepted response for an old round does not mark the new active round answered', () => {
  let state = liveGameAnswerReducer(INITIAL_LIVE_GAME_ANSWER_STATE, {
    type: 'start',
    roundId: 'r1',
  });

  // Round changes while r1 is still in flight: the new round is immediately answerable.
  let newView = selectLiveGameAnswerView(state, 'r2');
  assert.equal(newView.answered, false);
  assert.equal(newView.submitting, false);
  assert.equal(newView.error, null);
  assert.equal(newView.result, null);

  // Late 201 for r1 arrives now.
  state = liveGameAnswerReducer(state, resolveAction('r1', 'r2', acceptedResponse(true, 3)));
  newView = selectLiveGameAnswerView(state, 'r2');
  assert.equal(newView.answered, false);
  assert.equal(newView.submitting, false);
  assert.equal(newView.result, null);
  assert.equal(state.answeredRoundId, '');
  assert.deepEqual(state.pendingRoundIds, []);

  // r2 can still be submitted and confirmed.
  state = liveGameAnswerReducer(state, { type: 'start', roundId: 'r2' });
  assert.equal(selectLiveGameAnswerView(state, 'r2').submitting, true);
  state = liveGameAnswerReducer(state, resolveAction('r2', 'r2', acceptedResponse(false, 0)));
  assert.equal(selectLiveGameAnswerView(state, 'r2').answered, true);
  assert.equal(state.answeredRoundId, 'r2');
});

test('late rejection for an old round does not show an error on the new round', () => {
  let state = liveGameAnswerReducer(INITIAL_LIVE_GAME_ANSWER_STATE, {
    type: 'start',
    roundId: 'r1',
  });
  const network = classifyGameAnswerError(new TypeError('Network request failed'));
  state = liveGameAnswerReducer(
    state,
    resolveAction('r1', 'r2', network, getGameAnswerErrorMessage(network, 'en'))
  );
  const view = selectLiveGameAnswerView(state, 'r2');
  assert.deepEqual(view, { answered: false, submitting: false, error: null, result: null });
  assert.deepEqual(state.pendingRoundIds, []);
});

test('delayed old-round request answered with ROUND_CHANGED never marks round B and leaves it answerable', () => {
  const roundChanged = classifyGameAnswerError({
    status: 409,
    code: 'ROUND_CHANGED',
    data: {
      ok: false,
      status: 409,
      code: 'ROUND_CHANGED',
      message: 'تغيّرت الجولة قبل احتساب الإجابة',
    },
  });
  let state = liveGameAnswerReducer(INITIAL_LIVE_GAME_ANSWER_STATE, {
    type: 'start',
    roundId: 'r1',
  });

  // Polling already moved the active round to r2 when the delayed r1 response settles.
  state = liveGameAnswerReducer(
    state,
    resolveAction('r1', 'r2', roundChanged, getGameAnswerErrorMessage(roundChanged, 'en'))
  );
  assert.equal(state.answeredRoundId, '');
  assert.deepEqual(state.pendingRoundIds, []);
  assert.deepEqual(selectLiveGameAnswerView(state, 'r2'), {
    answered: false,
    submitting: false,
    error: null,
    result: null,
  });
  assert.deepEqual(selectLiveGameAnswerView(state, 'r1'), {
    answered: false,
    submitting: false,
    error: null,
    result: null,
  });

  // r2 is immediately answerable and can be confirmed.
  state = liveGameAnswerReducer(state, { type: 'start', roundId: 'r2' });
  assert.equal(selectLiveGameAnswerView(state, 'r2').submitting, true);
  state = liveGameAnswerReducer(state, resolveAction('r2', 'r2', acceptedResponse(true, 2)));
  const view = selectLiveGameAnswerView(state, 'r2');
  assert.equal(state.answeredRoundId, 'r2');
  assert.equal(view.answered, true);
  assert.equal(view.submitting, false);
  assert.equal(view.error, null);
  assert.equal(view.result.roundId, 'r2');
  assert.deepEqual(state.pendingRoundIds, []);
});

test('ROUND_CHANGED received before polling switches rounds leaves the old round un-answered and the new round clean', () => {
  const roundChanged = classifyGameAnswerResponse({
    status: 409,
    data: { ok: false, status: 409, code: 'ROUND_CHANGED', message: 'Round changed' },
  });
  let state = run([
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', roundChanged, getGameAnswerErrorMessage(roundChanged, 'ar')),
  ]);
  let view = selectLiveGameAnswerView(state, 'r1');
  assert.equal(state.answeredRoundId, '');
  assert.equal(view.answered, false);
  assert.equal(view.submitting, false);
  assert.equal(view.result, null);
  assert.equal(view.error?.roundId, 'r1');
  assert.equal(view.error?.retryable, false);
  assert.match(view.error.message, /تغيّرت الجولة/);

  // Next poll delivers r2: no stale error, un-answered, answerable.
  view = selectLiveGameAnswerView(state, 'r2');
  assert.deepEqual(view, { answered: false, submitting: false, error: null, result: null });
  state = liveGameAnswerReducer(state, { type: 'start', roundId: 'r2' });
  assert.equal(selectLiveGameAnswerView(state, 'r2').submitting, true);
  state = liveGameAnswerReducer(state, resolveAction('r2', 'r2', acceptedResponse(false, 0)));
  const finalView = selectLiveGameAnswerView(state, 'r2');
  assert.equal(finalView.answered, true);
  assert.equal(finalView.result.roundId, 'r2');
  assert.equal(state.answeredRoundId, 'r2');
});

test('new round can be submitted while an old round request is still in flight; late old success cannot clobber it', () => {
  let state = run([
    { type: 'start', roundId: 'r1' },
    { type: 'start', roundId: 'r2' },
  ]);
  assert.deepEqual(state.pendingRoundIds, ['r1', 'r2']);
  assert.equal(selectLiveGameAnswerView(state, 'r2').submitting, true);

  state = liveGameAnswerReducer(state, resolveAction('r2', 'r2', acceptedResponse(false, 0)));
  assert.deepEqual(state.pendingRoundIds, ['r1']);
  const beforeLateResponse = selectLiveGameAnswerView(state, 'r2');
  assert.equal(beforeLateResponse.answered, true);
  assert.equal(beforeLateResponse.result.roundId, 'r2');

  state = liveGameAnswerReducer(state, resolveAction('r1', 'r2', acceptedResponse(true, 3)));
  const afterLateResponse = selectLiveGameAnswerView(state, 'r2');
  assert.deepEqual(afterLateResponse, beforeLateResponse);
  assert.equal(state.answeredRoundId, 'r2');
  assert.deepEqual(state.pendingRoundIds, []);
});

test('round change resets the quiz view while keeping per-round answered and error scoping', () => {
  const expired = classifyGameAnswerResponse({
    status: 410,
    data: { code: 'GAME_ROUND_EXPIRED', message: 'انتهى وقت الجولة' },
  });
  let expiredState = run([
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', expired, getGameAnswerErrorMessage(expired, 'ar')),
  ]);
  assert.ok(selectLiveGameAnswerView(expiredState, 'r1').error);
  assert.equal(selectLiveGameAnswerView(expiredState, 'r2').error, null);
  assert.equal(selectLiveGameAnswerView(expiredState, 'r2').answered, false);

  let state = run([
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', acceptedResponse(true, 3)),
  ]);
  assert.equal(selectLiveGameAnswerView(state, 'r1').answered, true);
  assert.deepEqual(selectLiveGameAnswerView(state, 'r2'), {
    answered: false,
    submitting: false,
    error: null,
    result: null,
  });

  state = liveGameAnswerReducer(state, { type: 'start', roundId: 'r2' });
  assert.equal(selectLiveGameAnswerView(state, 'r2').submitting, true);
  assert.equal(selectLiveGameAnswerView(state, 'r1').answered, true);
});

test('dismissing the result pill hides it without re-opening the quiz for the same round', () => {
  let state = run([
    { type: 'start', roundId: 'r1' },
    resolveAction('r1', 'r1', acceptedResponse(true, 3)),
  ]);
  state = liveGameAnswerReducer(state, { type: 'dismiss_result' });
  const view = selectLiveGameAnswerView(state, 'r1');
  assert.equal(view.answered, true);
  assert.equal(view.result, null);
  assert.equal(view.error, null);
  assert.equal(state.answeredRoundId, 'r1');

  const again = liveGameAnswerReducer(state, { type: 'dismiss_result' });
  assert.strictEqual(again, state);
});

test('empty or missing round ids never create answered or pending state', () => {
  const untouched = liveGameAnswerReducer(INITIAL_LIVE_GAME_ANSWER_STATE, {
    type: 'start',
    roundId: '   ',
  });
  assert.strictEqual(untouched, INITIAL_LIVE_GAME_ANSWER_STATE);
  assert.deepEqual(selectLiveGameAnswerView(INITIAL_LIVE_GAME_ANSWER_STATE, ''), {
    answered: false,
    submitting: false,
    error: null,
    result: null,
  });
  assert.deepEqual(selectLiveGameAnswerView(INITIAL_LIVE_GAME_ANSWER_STATE, undefined), {
    answered: false,
    submitting: false,
    error: null,
    result: null,
  });
  const unknownResolve = liveGameAnswerReducer(
    INITIAL_LIVE_GAME_ANSWER_STATE,
    resolveAction('', '', acceptedResponse(true, 3))
  );
  assert.strictEqual(unknownResolve, INITIAL_LIVE_GAME_ANSWER_STATE);
});

test('error and result copy stay clear, bilingual and aligned with the existing Arabic result strings', () => {
  const network = classifyGameAnswerError(new TypeError('Network request failed'));
  assert.match(getGameAnswerErrorMessage(network, 'en'), /check your connection and try again/i);
  assert.match(getGameAnswerErrorMessage(network, 'ar'), /أعد المحاولة/);
  assert.equal(getGameAnswerErrorMessage(network, 'ar'), getGameAnswerErrorMessage(network, 'ar-SA'));
  assert.notEqual(getGameAnswerErrorMessage(network, 'ar'), getGameAnswerErrorMessage(network, 'en'));

  const expired = classifyGameAnswerResponse({ status: 410, data: { code: 'GAME_ROUND_EXPIRED' } });
  assert.match(getGameAnswerErrorMessage(expired, 'en'), /round has ended/i);
  assert.match(getGameAnswerErrorMessage(expired, 'ar'), /انتهى وقت هذه الجولة/);

  const removed = classifyGameAnswerResponse({ status: 403, data: { code: 'STUDENT_REMOVED_FROM_ROOM' } });
  assert.match(getGameAnswerErrorMessage(removed, 'en'), /no longer allowed/i);
  assert.match(getGameAnswerErrorMessage(removed, 'ar'), /تم إيقاف صلاحيتك/);

  const genericConflict = classifyGameAnswerResponse({ status: 409, data: { message: 'Invalid target' } });
  assert.match(getGameAnswerErrorMessage(genericConflict, 'en'), /not accepted/i);
  assert.match(getGameAnswerErrorMessage(genericConflict, 'ar'), /لم يتم قبول الإجابة/);

  assert.equal(
    getGameAnswerErrorMessage(acceptedResponse(true, 3), 'en'),
    ''
  );

  assert.equal(
    getGameAnswerResultText({ roundId: 'r', isCorrect: true, starsAwarded: 2, alreadySubmitted: false }),
    'ما شاء الله! إجابة صحيحة 🌟 (+2 نجوم)'
  );
  assert.equal(
    getGameAnswerResultText({ roundId: 'r', isCorrect: false, starsAwarded: 0, alreadySubmitted: false }),
    'تم إرسال إجابتك — تابع كشف النتيجة مع المعلم'
  );
  assert.equal(
    getGameAnswerResultText({ roundId: 'r', isCorrect: false, starsAwarded: 0, alreadySubmitted: true }),
    'تم إرسال إجابتك بالفعل'
  );
});
