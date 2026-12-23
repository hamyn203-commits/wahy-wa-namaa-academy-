import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { normalizeClassroomActionError } from './classroomActionError.js';

const source = (await readFile(new URL('./useClassroomSync.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\r?\n/gm, '')
  .replace('export default function useClassroomSync', 'function useClassroomSync');

const snapshot = (version, page) => ({
  updatedAtMs: version, mushaf: { page }, workflow: { activeStepId: 'opening' },
  controls: { activeStageTab: 'mushaf' },
});
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
};
const settle = async () => { for (let turn = 0; turn < 15; turn += 1) await Promise.resolve(); };

function mount({
  isHost = false, get, post, patch, fetch, publish, initial = snapshot(100, 1),
  override = '', clockStep = 1, refresh, token = 'token',
} = {}) {
  const slots = [];
  const effects = [];
  const timers = new Map();
  const listeners = new Map();
  const packets = [];
  const requests = [];
  let cursor = 0;
  let timerId = 0;
  let clock = 1000;
  let fetchCalls = 0;
  let refreshCalls = 0;
  const room = {
    on(event, listener) { listeners.set(event, listener); },
    off(event, listener) { if (listeners.get(event) === listener) listeners.delete(event); },
  };
  const options = {
    roomId: 'sync-regression', room, isHost, initialServerState: initial,
    authTokenOverride: override,
    localParticipant: { localParticipant: { publishData(data) {
      const packet = JSON.parse(new TextDecoder().decode(data));
      packets.push(packet); publish?.(packet);
    } } },
  };
  const sameDeps = (left, right) => left && right && left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
  const context = vm.createContext({
    TextEncoder, TextDecoder, URLSearchParams, AbortController,
    normalizeClassroomActionError,
    Date: class extends Date { static now() { clock += clockStep; return clock; } },
    window: {}, API_BASE_URL: '',
    api: {
      get: get || (async () => ({ classroomState: initial })),
      post: post || (async () => ({})),
      patch: patch || (async () => ({ classroomState: initial })),
    },
    getAccessToken: () => token,
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return refresh ? refresh() : 'refreshed';
    },
    fetch: async (...args) => {
      fetchCalls += 1;
      requests.push({ url: args[0], options: args[1] });
      return fetch ? fetch(...args) : { ok: true, body: { getReader: () => ({ read: () => new Promise(() => {}) }) } };
    },
    setTimeout(callback) { timerId += 1; timers.set(timerId, callback); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    setInterval: () => 0, clearInterval() {},
    useState(initialValue) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initialValue === 'function' ? initialValue() : initialValue };
      return [slots[index].value, (value) => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; }];
    },
    useRef(initialValue) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { current: initialValue };
      return slots[index];
    },
    useCallback(callback, deps) {
      const index = cursor++;
      if (!slots[index] || !sameDeps(slots[index].deps, deps)) slots[index] = { callback, deps };
      return slots[index].callback;
    },
    useEffect(callback, deps) {
      const index = cursor++;
      if (!slots[index] || !sameDeps(slots[index].deps, deps)) {
        const previous = slots[index];
        const slot = { deps };
        slots[index] = slot;
        effects.push(() => { previous?.cleanup?.(); slot.cleanup = callback(); });
      }
    },
  });
  vm.runInContext(`${source}\nglobalThis.hook = useClassroomSync;`, context);
  function render() {
    cursor = 0;
    const result = context.hook(options);
    for (const effect of effects.splice(0)) effect();
    return result;
  }
  render();
  return {
    read: render, packets, timers, requests,
    get fetchCalls() { return fetchCalls; },
    get refreshCalls() { return refreshCalls; },
    receive(packet, identity = 'teacher:host') {
      listeners.get('dataReceived')?.(new TextEncoder().encode(JSON.stringify(packet)), { identity });
    },
    async runTimer() {
      const entry = timers.entries().next().value;
      if (!entry) return;
      timers.delete(entry[0]); entry[1](); await settle();
    },
    close() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

test('delayed fast packets cannot overwrite newer canonical state', async (testContext) => {
  const client = mount(); testContext.after(() => client.close()); await settle();
  client.read().applyExternalSnapshot({ classroomState: snapshot(500, 5) });
  client.receive({ type: 'CLASSROOM_SYNC', ts: 400, publicMushaf: { page: 4 } });
  assert.equal(client.read().classroomState.mushaf.page, 5);
});

test('server base version rejects delayed packets despite host clock skew', async (testContext) => {
  const client = mount(); testContext.after(() => client.close()); await settle();
  client.read().applyExternalSnapshot({ classroomState: snapshot(500, 5) });
  client.receive({ type: 'CLASSROOM_SYNC', ts: 90000, baseVersion: 100, publicMushaf: { page: 4 } });
  assert.equal(client.read().classroomState.mushaf.page, 5);
});

test('reverse PATCH completion order cannot regress host state', async (testContext) => {
  const first = deferred(); const second = deferred(); let calls = 0;
  const client = mount({ isHost: true, patch: () => (++calls === 1 ? first.promise : second.promise) });
  testContext.after(() => client.close()); await settle();
  const updateFirst = client.read().updateClassroomState({ mushaf: { page: 2 } });
  const updateSecond = client.read().updateClassroomState({ mushaf: { page: 3 } });
  second.resolve({ classroomState: snapshot(300, 3) }); await updateSecond;
  first.resolve({ classroomState: snapshot(200, 2) }); await updateFirst;
  assert.equal(client.read().classroomState.mushaf.page, 3);
  assert.equal(client.read().classroomState.updatedAtMs, 300);
});

test('rejected optimistic PATCH corrects host and recipients without broadcasting private state', async (testContext) => {
  const learner = mount();
  const host = mount({ isHost: true, patch: async () => { throw new Error('forbidden'); }, publish: (packet) => learner.receive(packet) });
  testContext.after(() => { host.close(); learner.close(); }); await settle();
  await host.read().updateClassroomState({ mushaf: { page: 8 }, activeGame: { correctAnswer: 'private' } });
  await settle();
  assert.equal(host.read().classroomState.mushaf.page, 1);
  assert.equal(learner.read().classroomState.mushaf.page, 1);
  assert.ok(host.packets.some((packet) => packet.nudge === 'REFRESH_STATE'));
  assert.equal(JSON.stringify(host.packets).includes('private'), false);
});

for (const status of [403, 404]) {
  test(`terminal SSE ${status} stops without a reconnect timer`, async (testContext) => {
    const client = mount({ fetch: async () => ({ ok: false, status }) });
    testContext.after(() => client.close()); await settle();
    assert.equal(client.timers.size, 0);
    assert.equal(client.fetchCalls, 1);
    assert.equal(client.refreshCalls, 0);
  });
}

test('transient SSE error schedules exactly one reconnect and cleanup cancels it', async () => {
  const client = mount({ fetch: async () => ({ ok: false, status: 503 }) }); await settle();
  assert.equal(client.timers.size, 1);
  await client.runTimer();
  assert.equal(client.fetchCalls, 2);
  assert.equal(client.timers.size, 1);
  client.close();
  assert.equal(client.timers.size, 0);
});

test('learners cannot mutate or publish optimistic state', async (testContext) => {
  let patches = 0;
  const client = mount({ patch: async () => { patches += 1; } });
  testContext.after(() => client.close()); await settle();
  await client.read().updateClassroomState({ mushaf: { page: 7 } });
  assert.equal(patches, 0);
  assert.equal(client.packets.length, 0);
});

test('failed primary and fallback closure never signal room ended', async (testContext) => {
  const learner = mount();
  let fallbackCalls = 0;
  const host = mount({
    isHost: true,
    post: async () => { throw new Error('primary unavailable'); },
    patch: async () => { fallbackCalls += 1; throw new Error('fallback unavailable'); },
    publish: (packet) => learner.receive(packet),
  });
  testContext.after(() => { host.close(); learner.close(); }); await settle();
  assert.equal(await host.read().endClassroomForAll(), false);
  assert.equal(fallbackCalls, 1);
  assert.equal(host.packets.some((packet) => packet.roomEnded), false);
  assert.equal(learner.read().sessionEnded, false);
});

test('fallback closure signals room ended only after fallback confirms success', async (testContext) => {
  const pending = deferred();
  const host = mount({
    isHost: true,
    post: async () => { throw new Error('primary unavailable'); },
    patch: () => pending.promise,
  });
  testContext.after(() => host.close()); await settle();
  const closing = host.read().endClassroomForAll(); await settle();
  assert.equal(host.packets.some((packet) => packet.roomEnded), false);
  pending.resolve({});
  assert.equal(await closing, true);
  assert.equal(host.packets.filter((packet) => packet.roomEnded).length, 1);
});

test('SSE canonical state fences off delayed fast packets', async (testContext) => {
  const frame = deferred(); let reads = 0;
  const client = mount({ fetch: async () => ({
    ok: true, body: { getReader: () => ({ read: () => (++reads === 1 ? frame.promise : new Promise(() => {})) }) },
  }) });
  testContext.after(() => client.close()); await settle();
  frame.resolve({ done: false, value: new TextEncoder().encode(`data: ${JSON.stringify({ classroomState: snapshot(600, 6) })}\n\n`) });
  await settle();
  client.receive({ type: 'CLASSROOM_SYNC', ts: 550, baseVersion: 100, publicMushaf: { page: 4 } });
  assert.equal(client.read().classroomState.mushaf.page, 6);
});

test('forced refresh cannot regress a newer canonical state', async (testContext) => {
  const delayed = deferred(); let gets = 0;
  const client = mount({ get: async () => (++gets === 1 ? { classroomState: snapshot(100, 1) } : delayed.promise) });
  testContext.after(() => client.close()); await settle();
  client.read().applyExternalSnapshot({ classroomState: snapshot(500, 5) });
  client.receive({ type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' });
  delayed.resolve({ classroomState: snapshot(200, 2) }); await settle();
  assert.equal(client.read().classroomState.mushaf.page, 5);
});

test('fresh trusted projection updates all public sections and duplicate packets are ignored', async (testContext) => {
  const client = mount({ initial: snapshot(5000, 1) }); testContext.after(() => client.close()); await settle();
  client.receive({ type: 'CLASSROOM_SYNC', ts: 10, baseVersion: 5000,
    publicMushaf: { page: 2 }, publicWorkflow: { activeStepId: 'practice' }, publicStageTab: 'whiteboard' });
  assert.equal(client.read().classroomState.mushaf.page, 2);
  assert.equal(client.read().classroomState.workflow.activeStepId, 'practice');
  assert.equal(client.read().classroomState.controls.activeStageTab, 'whiteboard');
  client.receive({ type: 'CLASSROOM_SYNC', ts: 10, baseVersion: 5000, publicMushaf: { page: 9 } });
  assert.equal(client.read().classroomState.mushaf.page, 2);
});

test('untrusted and timestamp-free packets cannot change the stage', async (testContext) => {
  const client = mount(); testContext.after(() => client.close()); await settle();
  client.receive({ type: 'CLASSROOM_SYNC', ts: 1000, baseVersion: 100, publicMushaf: { page: 9 } }, 'student:one');
  client.receive({ type: 'CLASSROOM_SYNC', publicMushaf: { page: 8 } });
  assert.equal(client.read().classroomState.mushaf.page, 1);
});

test('two same-millisecond updates have distinct monotonic packet timestamps', async (testContext) => {
  const pending = deferred();
  const client = mount({ isHost: true, clockStep: 0, patch: () => pending.promise });
  testContext.after(() => client.close()); await settle();
  const first = client.read().updateClassroomState({ mushaf: { page: 2 } });
  const second = client.read().updateClassroomState({ mushaf: { page: 3 } });
  assert.equal(client.packets[0].baseVersion, 100);
  assert.ok(client.packets[1].ts > client.packets[0].ts);
  pending.resolve({ classroomState: snapshot(200, 3) }); await Promise.all([first, second]);
});

test('five concurrent PATCH responses preserve the highest server version', async (testContext) => {
  const requests = Array.from({ length: 5 }, deferred); let calls = 0;
  const client = mount({ isHost: true, patch: () => requests[calls++].promise });
  testContext.after(() => client.close()); await settle();
  const updates = requests.map((request, index) => client.read().updateClassroomState({ mushaf: { page: index + 2 } }));
  for (let index = requests.length - 1; index >= 0; index -= 1) {
    requests[index].resolve({ classroomState: snapshot(200 + index, index + 2) });
    await settle();
  }
  await Promise.all(updates);
  assert.equal(client.read().classroomState.updatedAtMs, 204);
  assert.equal(client.read().classroomState.mushaf.page, 6);
});

test('primary closure success signals once only after confirmation without fallback', async (testContext) => {
  const pending = deferred(); let fallbacks = 0;
  const client = mount({ isHost: true, post: () => pending.promise, patch: async () => { fallbacks += 1; } });
  testContext.after(() => client.close()); await settle();
  const closing = client.read().endClassroomForAll();
  assert.equal(client.packets.length, 0);
  pending.resolve({});
  assert.equal(await closing, true);
  assert.equal(client.packets.filter((packet) => packet.roomEnded).length, 1);
  assert.equal(fallbacks, 0);
});

test('learners cannot close a classroom', async (testContext) => {
  let calls = 0;
  const client = mount({ post: async () => { calls += 1; }, patch: async () => { calls += 1; } });
  testContext.after(() => client.close()); await settle();
  assert.equal(await client.read().endClassroomForAll(), false);
  assert.equal(calls, 0);
  assert.equal(client.packets.length, 0);
});

test('terminal 401 with a fixed auth override does not refresh an unrelated token', async (testContext) => {
  const client = mount({ override: 'fixed-room-token', fetch: async () => ({ ok: false, status: 401 }) });
  testContext.after(() => client.close()); await settle();
  assert.equal(client.refreshCalls, 0);
  assert.equal(client.timers.size, 0);
  assert.equal(client.fetchCalls, 1);
  assert.equal(client.requests[0].options.headers.Authorization, 'Bearer fixed-room-token');
});

test('401 without a fixed token refreshes once and reopens SSE with the new token', async (testContext) => {
  const frame = deferred();
  let streamCalls = 0;
  let reads = 0;
  const client = mount({
    token: 'expired-token',
    refresh: async () => 'fresh-token',
    fetch: async () => {
      streamCalls += 1;
      if (streamCalls === 1) return { ok: false, status: 401 };
      return {
        ok: true,
        body: { getReader: () => ({ read: () => (++reads === 1 ? frame.promise : new Promise(() => {})) }) },
      };
    },
  });
  testContext.after(() => client.close());
  await settle();
  assert.equal(client.refreshCalls, 1);
  assert.equal(client.fetchCalls, 2);
  assert.equal(client.requests[0].options.headers.Authorization, 'Bearer expired-token');
  assert.equal(client.requests[1].options.headers.Authorization, 'Bearer fresh-token');
  assert.equal(client.timers.size, 0);
  assert.equal(client.read().sseConnected, true);
  assert.equal(client.read().syncConnected, true);

  frame.resolve({ done: false, value: new TextEncoder().encode(`data: ${JSON.stringify({ classroomState: snapshot(600, 6) })}\n\n`) });
  await settle();
  assert.equal(client.read().classroomState.mushaf.page, 6);
});

test('401 stops when token refresh fails', async (testContext) => {
  const client = mount({
    token: 'expired-token',
    fetch: async () => ({ ok: false, status: 401 }),
    refresh: async () => { throw new Error('refresh failed'); },
  });
  testContext.after(() => client.close());
  await settle();
  assert.equal(client.refreshCalls, 1);
  assert.equal(client.fetchCalls, 1);
  assert.equal(client.timers.size, 0);
  assert.equal(client.read().sseConnected, false);
});

test('401 stops when token refresh returns no token', async (testContext) => {
  const client = mount({
    token: 'expired-token',
    fetch: async () => ({ ok: false, status: 401 }),
    refresh: async () => '',
  });
  testContext.after(() => client.close());
  await settle();
  assert.equal(client.refreshCalls, 1);
  assert.equal(client.fetchCalls, 1);
  assert.equal(client.timers.size, 0);
});

test('401 after a refresh retry remains bounded with no timer or second refresh', async (testContext) => {
  const client = mount({
    token: 'expired-token',
    fetch: async () => ({ ok: false, status: 401 }),
    refresh: async () => 'still-rejected-token',
  });
  testContext.after(() => client.close());
  await settle();
  assert.equal(client.refreshCalls, 1);
  assert.equal(client.fetchCalls, 2);
  assert.equal(client.requests[0].options.headers.Authorization, 'Bearer expired-token');
  assert.equal(client.requests[1].options.headers.Authorization, 'Bearer still-rejected-token');
  assert.equal(client.timers.size, 0);
  assert.equal(client.read().sseConnected, false);
});

test('network failure retries once per cycle and cleanup prevents another cycle', async () => {
  const client = mount({ fetch: async () => { throw new Error('offline'); } }); await settle();
  assert.equal(client.timers.size, 1);
  await client.runTimer(); assert.equal(client.fetchCalls, 2);
  assert.equal(client.timers.size, 1);
  client.close(); assert.equal(client.timers.size, 0);
});

test('rejected optimistic PATCH and failed GET restore the confirmed host snapshot privately', async (testContext) => {
  let rejected = false;
  const initial = {
    ...snapshot(100, 1),
    activeGame: { correctAnswer: 'host-only-answer' },
    hostSignals: { privateNote: 'host-only-note' },
  };
  const client = mount({
    isHost: true, initial,
    get: async () => {
      if (rejected) throw new Error('reconciliation unavailable');
      return { classroomState: initial };
    },
    patch: async () => { rejected = true; throw new Error('update rejected'); },
  });
  testContext.after(() => client.close()); await settle();
  const hook = client.read(); await settle();
  const failedUpdate = await hook.updateClassroomState({
    mushaf: { page: 8 }, workflow: { setStepId: 'practice' }, controls: { activeStageTab: 'whiteboard' },
  });
  assert.equal(failedUpdate.ok, false);
  assert.equal(failedUpdate.error.message, 'update rejected');
  assert.equal(failedUpdate.error.retryable, true);
  const restored = client.read().classroomState;
  assert.equal(restored.updatedAtMs, 100);
  assert.equal(restored.mushaf.page, 1);
  assert.equal(restored.workflow.activeStepId, 'opening');
  assert.equal(restored.controls.activeStageTab, 'mushaf');
  assert.equal(restored.activeGame.correctAnswer, 'host-only-answer');
  assert.equal(restored.hostSignals.privateNote, 'host-only-note');
  assert.deepEqual(client.packets.filter((packet) => packet.nudge), [
    { type: 'CLASSROOM_SYNC', nudge: 'REFRESH_STATE' },
  ]);
  assert.equal(JSON.stringify(client.packets).includes('host-only'), false);
});

test('failed reconciliation restores the latest confirmed success rather than the initial state', async (testContext) => {
  let rejected = false;
  const client = mount({
    isHost: true,
    get: async () => {
      if (rejected) throw new Error('reconciliation unavailable');
      return { classroomState: snapshot(100, 1) };
    },
    patch: async (url, patch) => {
      if (patch.mushaf.page === 2) return { classroomState: snapshot(200, 2) };
      rejected = true;
      throw new Error('update rejected');
    },
  });
  testContext.after(() => client.close()); await settle();
  const hook = client.read(); await settle();
  await hook.updateClassroomState({ mushaf: { page: 2 } });
  await hook.updateClassroomState({ mushaf: { page: 9 } });
  assert.equal(client.read().classroomState.updatedAtMs, 200);
  assert.equal(client.read().classroomState.mushaf.page, 2);
});

test('an older rejection cannot erase a newer optimistic update while its PATCH is pending', async (testContext) => {
  const older = deferred();
  const newer = deferred();
  let calls = 0;
  let rejected = false;
  const client = mount({
    isHost: true,
    get: async () => {
      if (rejected) throw new Error('reconciliation unavailable');
      return { classroomState: snapshot(100, 1) };
    },
    patch: () => (++calls === 1 ? older.promise : newer.promise),
  });
  testContext.after(() => client.close()); await settle();
  const hook = client.read(); await settle();
  const first = hook.updateClassroomState({ mushaf: { page: 8 } });
  const second = hook.updateClassroomState({ mushaf: { page: 9 } });
  rejected = true; older.reject(new Error('older update rejected')); await first;
  assert.equal(client.read().classroomState.mushaf.page, 9);
  newer.resolve({ classroomState: snapshot(300, 9) }); await second;
  assert.equal(client.read().classroomState.updatedAtMs, 300);
});

for (const reconciliationOutcome of ['failure', 'stale success']) {
  test(`older failed operation cannot overwrite newer confirmed state after reconciliation ${reconciliationOutcome}`, async (testContext) => {
    const older = deferred();
    const newer = deferred();
    const reconciliation = deferred();
    let calls = 0;
    let rejected = false;
    let reconciliationCalls = 0;
    const client = mount({
      isHost: true,
      get: async () => {
        if (rejected) { reconciliationCalls += 1; return reconciliation.promise; }
        return { classroomState: snapshot(100, 1) };
      },
      patch: () => (++calls === 1 ? older.promise : newer.promise),
    });
    testContext.after(() => client.close()); await settle();
    const hook = client.read(); await settle();
    const first = hook.updateClassroomState({ mushaf: { page: 8 } });
    const second = hook.updateClassroomState({ mushaf: { page: 9 } });
    rejected = true; older.reject(new Error('older update rejected')); await settle();
    assert.equal(reconciliationCalls, 1);
    newer.resolve({ classroomState: snapshot(300, 9) }); await second;
    if (reconciliationOutcome === 'failure') reconciliation.reject(new Error('GET unavailable'));
    else reconciliation.resolve({ classroomState: snapshot(200, 2) });
    await first;
    assert.equal(client.read().classroomState.updatedAtMs, 300);
    assert.equal(client.read().classroomState.mushaf.page, 9);
  });
}

test('updateClassroomState returns an explicit 503 failure, rolls back optimistic state, and confirms retry', async (testContext) => {
  let attempts = 0;
  const client = mount({
    isHost: true,
    patch: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw Object.assign(new Error('Service unavailable'), { status: 503, code: 'SERVICE_UNAVAILABLE' });
      }
      return { classroomState: snapshot(200, 2) };
    },
  });
  testContext.after(() => client.close());
  await settle();
  const first = await client.read().updateClassroomState({ mushaf: { page: 2 } });
  assert.equal(first.ok, false);
  assert.equal(first.error.status, 503);
  assert.equal(first.error.code, 'SERVICE_UNAVAILABLE');
  assert.equal(first.error.retryable, true);
  assert.equal(client.read().classroomState.mushaf.page, 1);

  const retried = await client.read().updateClassroomState({ mushaf: { page: 2 } });
  assert.equal(retried.ok, true);
  assert.equal(retried.classroomState.updatedAtMs, 200);
  assert.equal(client.read().classroomState.mushaf.page, 2);
});

test('updateClassroomState reports 409 conflict after reconciling canonical state instead of false success', async (testContext) => {
  let gets = 0;
  let patchCalls = 0;
  const client = mount({
    isHost: true,
    get: async () => ({ classroomState: ++gets === 1 ? snapshot(100, 1) : snapshot(250, 4) }),
    patch: async () => {
      patchCalls += 1;
      throw Object.assign(new Error('Room state moved'), { status: 409, code: 'LIVE_SESSION_CHANGED' });
    },
  });
  testContext.after(() => client.close());
  await settle();
  const result = await client.read().updateClassroomState({ mushaf: { page: 9 } });
  assert.equal(result.ok, false);
  assert.equal(result.error.status, 409);
  assert.equal(result.error.code, 'LIVE_SESSION_CHANGED');
  assert.equal(result.error.retryable, true);
  assert.equal(result.error.conflict, true);
  assert.equal(result.error.autoRetryable, false);
  assert.equal(patchCalls, 1, 'relative operations must not be replayed automatically after a 409');
  assert.equal(client.read().classroomState.mushaf.page, 4);
  assert.equal(client.read().classroomState.updatedAtMs, 250);
  assert.ok(client.packets.some((packet) => packet.nudge === 'REFRESH_STATE'));
});

test('updateClassroomState rejects a response without canonical confirmation', async (testContext) => {
  const client = mount({ isHost: true, patch: async () => ({}) });
  testContext.after(() => client.close());
  await settle();
  const result = await client.read().updateClassroomState({ mushaf: { page: 5 } });
  assert.equal(result.ok, false);
  assert.equal(result.error.status, 502);
  assert.equal(result.error.code, 'UNCONFIRMED_STATE_UPDATE');
  assert.equal(result.error.retryable, true);
  assert.equal(client.read().classroomState.mushaf.page, 1);
});

test('learner action APIs reject unconfirmed success payloads instead of returning silent null', async (testContext) => {
  const client = mount({ post: async () => ({}) });
  testContext.after(() => client.close());
  await settle();
  const hook = client.read();
  const calls = [
    () => hook.submitGameAnswer('answer'),
    () => hook.ringListenerBell(1, '1:1'),
    () => hook.submitWhiteboardStudentAction({ addStamp: { glyph: 'َ', x: 10, y: 10, colorKey: 'madd' } }),
    () => hook.submitStudentPointer({ page: 1, ayahKey: '1:1', wordIndex: 0, wordText: 'بِسْمِ' }),
    () => hook.toggleStudentHandRaise(true),
    () => hook.sendClassroomChatMessage({ text: 'hello' }),
  ];
  for (const call of calls) {
    await assert.rejects(call(), (error) => error.status === 502 && error.code === 'UNCONFIRMED_STATE_UPDATE');
  }
});

test('pinStudentMistake rejects with annotation context on 503 and retry does not duplicate the student-log POST', async (testContext) => {
  let posts = 0;
  let patches = 0;
  const payload = {
    surahNumber: 1,
    surahName: 'الفاتحة',
    ayahNumber: 1,
    wordText: 'بِسْمِ',
    type: 'tajweed',
    studentId: 'student-1',
    studentName: 'طالب',
  };
  const client = mount({
    isHost: true,
    get: async (url) => (
      String(url).includes('/mushaf-progress/')
        ? { annotations: [] }
        : { classroomState: snapshot(100, 1) }
    ),
    post: async () => {
      posts += 1;
      return { annotation: { _id: 'ann-503' } };
    },
    patch: async (_url, patch) => {
      patches += 1;
      if (patches === 1) {
        throw Object.assign(new Error('Service unavailable'), { status: 503, code: 'SERVICE_UNAVAILABLE' });
      }
      return {
        classroomState: {
          ...snapshot(200, 2),
          mushaf: { page: 2, pinnedMistakes: [patch.pinnedMistake] },
        },
      };
    },
  });
  testContext.after(() => client.close());
  await settle();
  await assert.rejects(
    client.read().pinStudentMistake(payload),
    (error) => error.status === 503 && error.annotationId === 'ann-503'
  );
  const retried = await client.read().pinStudentMistake({ ...payload, annotationId: 'ann-503' });
  assert.equal(retried.ok, true);
  assert.equal(posts, 1);
  assert.equal(client.read().classroomState.mushaf.pinnedMistakes[0].annotationId, 'ann-503');
});

test('a partial canonical update cannot confirm fields from a rejected optimistic projection', async (testContext) => {
  const pending = deferred();
  let rejected = false;
  const client = mount({
    isHost: true,
    get: async () => {
      if (rejected) throw new Error('reconciliation unavailable');
      return { classroomState: snapshot(100, 1) };
    },
    patch: () => pending.promise,
  });
  testContext.after(() => client.close()); await settle();
  const hook = client.read(); await settle();
  const update = hook.updateClassroomState({ mushaf: { page: 8 }, workflow: { setStepId: 'practice' } });
  hook.applyExternalSnapshot({ classroomState: { updatedAtMs: 200, controls: { activeStageTab: 'tajweed' } } });
  rejected = true; pending.reject(new Error('update rejected')); await update;
  const restored = client.read().classroomState;
  assert.equal(restored.updatedAtMs, 200);
  assert.equal(restored.mushaf.page, 1);
  assert.equal(restored.workflow.activeStepId, 'opening');
  assert.equal(restored.controls.activeStageTab, 'tajweed');
});

for (const confirmationSource of ['PATCH', 'external snapshot']) {
  test(`older PATCH rejection preserves newer ${confirmationSource} confirmation when GET also fails`, async (testContext) => {
    const older = deferred();
    let calls = 0;
    let rejected = false;
    const client = mount({
      isHost: true,
      get: async () => {
        if (rejected) throw new Error('reconciliation unavailable');
        return { classroomState: snapshot(100, 1) };
      },
      patch: () => (++calls === 1 ? older.promise : Promise.resolve({ classroomState: snapshot(300, 9) })),
    });
    testContext.after(() => client.close()); await settle();
    const hook = client.read(); await settle();
    const first = hook.updateClassroomState({ mushaf: { page: 8 } });
    if (confirmationSource === 'PATCH') await hook.updateClassroomState({ mushaf: { page: 9 } });
    else hook.applyExternalSnapshot({ classroomState: snapshot(300, 9) });
    rejected = true;
    older.reject(new Error('older operation rejected'));
    await first;
    assert.equal(client.read().classroomState.updatedAtMs, 300);
    assert.equal(client.read().classroomState.mushaf.page, 9);
  });
}
