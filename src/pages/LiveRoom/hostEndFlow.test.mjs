import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./LiveRoom.jsx', import.meta.url), 'utf8');
const callbackStart = source.indexOf('const handleHostEndRoom = useCallback(') + 'const handleHostEndRoom = useCallback('.length;
const callbackEnd = source.indexOf('\n  }, [canEndRoom,', callbackStart) + '\n  }'.length;
const callbackSource = source.slice(callbackStart, callbackEnd);

function createEndFlow(overrides = {}) {
  const events = [];
  const context = {
    canEndRoom: true,
    endingRoomRef: { current: false },
    setEndingRoom: (busy) => events.push(['busy', busy]),
    endClassroomForAll: async () => true,
    room: { disconnect: () => events.push(['disconnect']) },
    effectiveSessionContext: { sessionId: 'session' },
    onEndAndEvaluate: async (options) => events.push(['navigate', options]),
    toast: { error: (message) => events.push(['error', message]) },
    isRTL: false,
    ...overrides,
  };
  const handle = vm.runInNewContext(`(${callbackSource})`, context);
  return { handle, events, context };
}

test('failed server end keeps participants connected and releases the retry guard', async () => {
  const { handle, events, context } = createEndFlow({ endClassroomForAll: async () => false });
  assert.equal(await handle(), false);
  assert.equal(events.some(([kind]) => kind === 'disconnect' || kind === 'navigate'), false);
  assert.equal(events.filter(([kind]) => kind === 'error').length, 1);
  assert.equal(context.endingRoomRef.current, false);
  assert.deepEqual(events.at(-1), ['busy', false]);
});

test('successful server end disconnects before forwarding completion options', async () => {
  const { handle, events } = createEndFlow();
  assert.equal(await handle({ evaluatedInRoom: true }), true);
  assert.deepEqual(events.map(([kind]) => kind), ['busy', 'disconnect', 'navigate', 'busy']);
  assert.equal(events[2][1].evaluatedInRoom, true);
  assert.equal(events[2][1].alreadyEndedOnServer, true);
});

test('repeated clicks share the in-flight guard and do not duplicate the end request', async () => {
  let finishEnd;
  let calls = 0;
  const { handle } = createEndFlow({ endClassroomForAll: () => {
    calls += 1;
    return new Promise((resolve) => { finishEnd = resolve; });
  } });
  const pending = handle();
  assert.equal(await handle(), false);
  assert.equal(calls, 1);
  finishEnd(true);
  assert.equal(await pending, true);
});

test('thrown server error allows a subsequent successful retry', async () => {
  let calls = 0;
  const { handle, events } = createEndFlow({ endClassroomForAll: async () => {
    calls += 1;
    if (calls === 1) throw new Error('Connection interrupted');
    return true;
  } });
  assert.equal(await handle(), false);
  assert.equal(await handle(), true);
  assert.equal(events.filter(([kind]) => kind === 'disconnect').length, 1);
});

test('evaluated mobile exit posts the confirmed completion without web navigation', async () => {
  const messages = [];
  const { handle, events } = createEndFlow({ window: { ReactNativeWebView: { postMessage: (payload) => messages.push(JSON.parse(payload)) } } });
  assert.equal(await handle({ evaluatedInRoom: true }), true);
  assert.equal(messages[0].type, 'WWN_SESSION_ENDED');
  assert.equal(events.some(([kind]) => kind === 'navigate'), false);
});
