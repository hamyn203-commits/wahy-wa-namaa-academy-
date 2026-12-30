import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import * as jsxRuntime from 'react/jsx-runtime';
import {
  HARVEST_DRAFT_MAX_AGE_MS,
  buildHarvestDraftKey,
  buildHarvestDraftTombstoneKey,
  clearHarvestDraft,
} from './harvestDraft.js';

const source = await readFile(new URL('./InRoomHarvestCard.jsx', import.meta.url), 'utf8');
const harvestDraftSource = await readFile(new URL('./harvestDraft.js', import.meta.url), 'utf8');
const { code } = await transformWithOxc(source, 'InRoomHarvestCard.jsx', {
  jsx: { runtime: 'automatic' },
});

function nodes(tree, predicate) {
  if (Array.isArray(tree)) return tree.flatMap((child) => nodes(child, predicate));
  if (!tree || typeof tree !== 'object') return [];
  return [
    ...(predicate(tree) ? [tree] : []),
    ...nodes(tree.props?.children, predicate),
  ];
}

function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (tree == null || typeof tree === 'boolean') return '';
  if (typeof tree !== 'object') return String(tree);
  return text(tree.props?.children);
}

function createMemoryStorage(initial = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    getItem(key) { return entries.has(key) ? entries.get(key) : null; },
    setItem(key, value) { entries.set(key, String(value)); },
    removeItem(key) { entries.delete(key); },
    snapshot() { return Object.fromEntries(entries); },
  };
}

// Simulated multi-tab localStorage bridge: each tab has its own store/window
// facade over shared entries, and writes queue storage events for other tabs
// (never for the writer, mirroring the browser StorageEvent contract).
function createTabHub() {
  const entries = new Map();
  const tabs = new Set();
  const emit = (writer, key, oldValue, newValue, cleared = false) => {
    if (oldValue === newValue && !cleared) return;
    for (const tab of tabs) {
      if (tab === writer) continue;
      tab.pendingEvents.push({
        key: cleared ? null : key,
        oldValue: cleared ? null : oldValue,
        newValue: cleared ? null : newValue,
        storageArea: tab.store,
      });
    }
  };
  const write = (writer, key, value, cleared = false) => {
    const oldValue = entries.has(key) ? entries.get(key) : null;
    if (value === null) entries.delete(key);
    else entries.set(key, String(value));
    const newValue = entries.has(key) ? entries.get(key) : null;
    emit(writer, key, oldValue, newValue, cleared);
  };
  function createTab() {
    const tab = { listeners: new Set(), pendingEvents: [] };
    const store = {
      getItem(key) { return entries.has(key) ? entries.get(key) : null; },
      setItem(key, value) { write(tab, key, String(value)); },
      removeItem(key) { write(tab, key, null); },
    };
    tab.store = store;
    tab.window = {
      localStorage: store,
      addEventListener(type, listener) { if (type === 'storage') tab.listeners.add(listener); },
      removeEventListener(type, listener) { if (type === 'storage') tab.listeners.delete(listener); },
    };
    tab.dispatch = () => {
      const events = tab.pendingEvents.splice(0);
      for (const event of events) {
        for (const listener of [...tab.listeners]) listener(event);
      }
      return events.length;
    };
    tabs.add(tab);
    return tab;
  }
  return {
    entries,
    createTab,
    writeExternal(key, value) { write(null, key, value); },
    clearExternal() {
      for (const key of [...entries.keys()]) write(null, key, null, true);
    },
  };
}

async function mountHarvest(overrides = {}, failures = {}, localization = {}, options = {}) {
  const { storage, userId = '', window: windowOverride } = options;
  const windowObject = windowOverride !== undefined
    ? windowOverride
    : (storage ? { localStorage: storage } : undefined);
  let props = {
    isOpen: true,
    sessionId: 'session-1',
    userId,
    sessionType: 'group_circle',
    rosterStudents: [{ userId: 'alice', name: 'Alice' }, { userId: 'bob', name: 'Bob' }],
    onlineUserIds: new Set(['alice', 'bob']),
    completedStudentIds: [],
    pinnedMistakes: [],
    visitedPages: [1],
    ...overrides,
  };
  const slots = [];
  const effects = [];
  const calls = [];
  const successes = [];
  const errors = [];
  let cursor = 0;
  let dirty = false;
  let tree;
  let exits = 0;
  const backend = {
    status: failures.status || 'accepted',
    attendance: failures.attendance || props.rosterStudents.map((student) => ({
      student: student.userId,
      status: 'pending',
    })),
  };
  const toast = { success: (message) => successes.push(message), error: (message) => errors.push(message) };
  const api = {
    async patch(path, body, options) {
      calls.push({ method: 'PATCH', path, body, options });
      if (backend.status !== 'accepted') {
        throw Object.assign(new Error('Attendance locked'), { code: 'GROUP_ATTENDANCE_LOCKED' });
      }
      if (failures.attendanceFailures-- > 0) throw new Error('Attendance unavailable');
      backend.attendance = body.records.map((row) => ({ student: row.studentId, status: row.status }));
      return { success: true, attendance: backend.attendance };
    },
    async put(path, body, options) {
      calls.push({ method: 'PUT', path, body, options });
      if (failures.completionFailures-- > 0) throw new Error('Completion unavailable');
      backend.status = 'completed';
      if (failures.lostCompletionResponses-- > 0) throw new Error('Completion response lost');
      if (failures.completionWait) await failures.completionWait;
      return { success: true, session: { ...backend } };
    },
    async post(path, body, options) {
      calls.push({ method: 'POST', path, body, options });
      if (failures.reportFailures-- > 0) throw new Error('Reports unavailable');
      return { success: true, dispatchSummary: failures.dispatchSummary || body.studentReports.map((row) => ({
        studentId: row.student, sentToWhatsApp: false, deliveredToGuardianChat: false,
        whatsappDeliveryStatus: 'sent',
      })) };
    },
  };
  const changed = (previous, next) => !previous || next.some((value, index) => !Object.is(value, previous[index]));
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, (update) => {
        const value = typeof update === 'function' ? update(slots[index].value) : update;
        if (!Object.is(value, slots[index].value)) dirty = true;
        slots[index].value = value;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { current: initial };
      return slots[index];
    },
    useMemo(factory, dependencies) {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies)) {
        slots[index] = { value: factory(), dependencies };
      }
      return slots[index].value;
    },
    useCallback(callback, dependencies) {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies)) {
        slots[index] = { value: callback, dependencies };
      }
      return slots[index].value;
    },
    useEffect(effect, dependencies) {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies)) {
        slots[index] = { dependencies };
        effects.push(effect);
      }
    },
  };
  const dictionary = localization.dictionary || { live: { workflow: {} } };
  const context = vm.createContext({
    console,
    ...(windowObject !== undefined ? { window: windowObject } : {}),
  });
  const harvestDraftModule = new vm.SourceTextModule(harvestDraftSource, {
    context,
    identifier: 'harvestDraft.js',
  });
  await harvestDraftModule.link(() => {
    throw new Error('Unexpected harvest draft helper dependency');
  });
  await harvestDraftModule.evaluate();
  const module = new vm.SourceTextModule(code, { context });
  const mocks = {
    react: hooks,
    'react/jsx-runtime': jsxRuntime,
    'lucide-react': Object.fromEntries(['Award', 'CheckCircle2', 'Copy', 'MessageCircle', 'PhoneOff', 'Sparkles', 'Star', 'X'].map((name) => [name, name])),
    '../../lib/api': { default: api },
    '../../i18n': { useI18n: () => ({ t: dictionary, isRTL: Boolean(localization.isRTL) }) },
    '../../context/ToastProvider': { useToast: () => toast },
    '../../components/classroom/classroomQuranContent': {
      fmtTpl: (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key] || ''),
    },
    '../../components/classroom/useModalFocusTrap': { default: () => null },
    './harvestDraft.js': harvestDraftModule.namespace,
  };
  await module.link((specifier) => {
    assert.ok(mocks[specifier], 'Unexpected component dependency: ' + specifier);
    const exports = mocks[specifier];
    return new vm.SyntheticModule(Object.keys(exports), function initialize() {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value);
    }, { context });
  });
  await module.evaluate();
  const render = (updates = {}) => {
    props = { ...props, ...updates };
    let attempts = 0;
    do {
      assert.ok(attempts++ < 15, 'Component did not settle');
      dirty = false;
      cursor = 0;
      tree = module.namespace.default({ ...props, onCompletedInRoom: async () => {
        exits += 1;
        if (failures.roomEndFailures-- > 0) return false;
        return true;
      } });
      for (const effect of effects.splice(0)) effect();
    } while (dirty);
    return tree;
  };
  render();
  const find = (predicate) => nodes(tree, predicate);
  const attendanceButtons = () => find((node) => node.type === 'button' && ['Absent', 'Attended ✓'].includes(text(node)));
  return {
    calls, successes, errors, backend, render, find, attendanceButtons,
    get exits() { return exits; },
    get tree() { return tree; },
    async submit() {
      const handler = find((node) => node.type === 'form')[0].props.onSubmit;
      await handler({ preventDefault() {} });
      render();
    },
    setAttendance(index, attended) {
      const button = attendanceButtons()[index];
      assert.ok(button, 'Missing attendance control');
      if ((text(button) === 'Attended ✓') !== attended) button.props.onClick();
      render();
    },
  };
}

for (const size of [1, 2, 3]) {
  test('roster of ' + size + ' does not fabricate presence', async () => {
    const card = await mountHarvest({
      rosterStudents: Array.from({ length: size }, (_, index) => ({ userId: 'student-' + index })),
      onlineUserIds: new Set(),
    });
    assert.equal(card.attendanceButtons().length, size);
    assert.ok(card.attendanceButtons().every((button) => text(button) === 'Absent'));
  });
}

test('online or completed-turn evidence suggests attendance without inventing it for others', async () => {
  const card = await mountHarvest({
    rosterStudents: [{ userId: 'alice' }, { userId: 'bob' }, { userId: 'carol' }],
    onlineUserIds: new Set(['alice']), completedStudentIds: ['bob'],
  });
  assert.deepEqual(card.attendanceButtons().map(text), ['Attended ✓', 'Attended ✓', 'Absent']);
});

test('attendance, ratings, and homework controls expose pupil-specific state', async () => {
  const card = await mountHarvest();
  const attendance = card.attendanceButtons();
  assert.equal(attendance[0].props['aria-label'], 'Alice: Attended');
  assert.equal(attendance[0].props['aria-pressed'], true);
  assert.equal(attendance[1].props['aria-label'], 'Bob: Attended');

  const homework = card.find((node) => node.type === 'input' && node.props.placeholder === 'Next homework');
  assert.deepEqual(homework.map((node) => node.props['aria-label']), ['Next homework — Alice', 'Next homework — Bob']);

  const aliceRating = card.find((node) => node.type === 'button' && node.props['aria-label'] === 'Hifz — Alice 3/5');
  assert.equal(aliceRating.length, 1);
  assert.equal(aliceRating[0].props['aria-pressed'], false);
  aliceRating[0].props.onClick();
  card.render();
  assert.equal(card.find((node) => node.props?.['aria-label'] === 'Hifz — Alice 3/5')[0].props['aria-pressed'], true);
  assert.equal(card.find((node) => node.props?.['aria-label'] === 'Hifz — Alice 5/5')[0].props['aria-pressed'], false);
  card.setAttendance(0, false);
  assert.equal(card.attendanceButtons()[0].props['aria-label'], 'Alice: Absent');
  assert.equal(card.attendanceButtons()[0].props['aria-pressed'], false);
});

test('all absent cannot fabricate an attended pupil or complete the group', async () => {
  const card = await mountHarvest();
  card.setAttendance(0, false);
  card.setAttendance(1, false);
  await card.submit();
  assert.equal(card.calls.filter((call) => call.method !== 'PATCH').length, 0);
  assert.ok(card.calls.every((call) => call.body.records.every((row) => row.status === 'absent')));
  assert.equal(card.successes.length, 0);
  assert.equal(card.exits, 0);
  assert.equal(card.errors.length, 1);
});

test('failed report stays in room and retry skips locked attendance and completion', async () => {
  const card = await mountHarvest({}, { reportFailures: 1 });
  await card.submit();
  assert.equal(card.successes.length, 0);
  assert.equal(card.exits, 0);
  assert.equal(card.errors.length, 1);
  assert.ok(card.find((node) => node.props?.role === 'alert').length);
  assert.ok(card.attendanceButtons().every((button) => button.props.disabled));
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST', 'POST']);
  assert.equal(card.exits, 1);
  assert.equal(card.successes.length, 1);
  assert.doesNotMatch(card.successes[0], /sent|delivered/i);
});

test('an unconfirmed WhatsApp result remains visible after the harvest is saved', async () => {
  const warning = 'WhatsApp delivery could not be confirmed. Check its status before sending again.';
  const card = await mountHarvest({}, {
    dispatchSummary: [
      { studentId: 'alice', whatsappDeliveryStatus: 'unknown' },
      { studentId: 'bob', whatsappDeliveryStatus: 'sent' },
    ],
  }, { dictionary: { live: { workflow: { harvestWhatsAppDeliveryWarning: warning } } } });

  await card.submit();

  assert.equal(card.exits, 1);
  assert.equal(card.successes.length, 0);
  assert.equal(card.errors.at(-1), warning);
  assert.equal(text(card.find((node) => node.props?.role === 'alert')[0]), warning);
});

test('completion failure retries before reporting without locking teacher attendance', async () => {
  const card = await mountHarvest({}, { completionFailures: 1 });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT']);
  assert.ok(card.attendanceButtons().every((button) => !button.props.disabled));
  card.setAttendance(1, false);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'PATCH', 'PUT', 'POST']);
  assert.deepEqual(Array.from(card.calls.at(-1).body.studentReports, (row) => row.student), ['alice']);
});

test('lost completion response recovers via idempotent completion after attendance locks', async () => {
  const card = await mountHarvest({}, { lostCompletionResponses: 1 });
  await card.submit();
  assert.equal(card.backend.status, 'completed');
  assert.equal(card.exits, 0);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'PATCH', 'PUT', 'POST']);
  assert.equal(card.exits, 1);
});

test('reopened completed group reconciles canonical attendance before saving reports', async () => {
  const card = await mountHarvest({}, {
    status: 'completed',
    attendance: [{ student: { _id: 'alice' }, status: 'attended' }, { student: 'bob', status: 'absent' }],
  });
  await card.submit();
  assert.equal(card.calls.filter((call) => call.method === 'POST').length, 0);
  assert.equal(card.exits, 0);
  assert.deepEqual(card.attendanceButtons().map(text), ['Attended ✓', 'Absent']);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST']);
  assert.deepEqual(Array.from(card.calls.at(-1).body.studentReports, (row) => row.student), ['alice']);
});

test('presence and page updates preserve draft edits, including close and reopen after report failure', async () => {
  const card = await mountHarvest({}, { reportFailures: 1 });
  card.setAttendance(1, false);
  card.find((node) => node.props?.id === 'wn-harvest-group-notes')[0].props.onChange({ target: { value: 'Teacher draft' } });
  card.render({ onlineUserIds: new Set(), currentPageNum: 12 });
  assert.deepEqual(card.attendanceButtons().map(text), ['Attended ✓', 'Absent']);
  assert.equal(card.find((node) => node.props?.id === 'wn-harvest-group-notes')[0].props.value, 'Teacher draft');
  await card.submit();
  card.render({ isOpen: false });
  card.render({ isOpen: true });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST', 'POST']);
  assert.equal(card.calls.at(-1).body.studentReports[0].notes, 'Teacher draft');
});

test('single pupil group still records attendance and an individual report', async () => {
  const card = await mountHarvest({ rosterStudents: [{ userId: 'alice' }] });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST']);
  assert.equal(card.calls.at(-1).body.studentReports.length, 1);
});

test('family reports retry without group-only attendance requests', async () => {
  const card = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' } }, { reportFailures: 1 });
  await card.submit();
  assert.equal(card.exits, 0);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PUT', 'POST', 'POST']);
  assert.equal(card.exits, 1);
});

test('rapid duplicate submit invokes completion and reporting once', async () => {
  let release;
  const completionWait = new Promise((resolve) => { release = resolve; });
  const card = await mountHarvest({}, { completionWait });
  const handler = card.find((node) => node.type === 'form')[0].props.onSubmit;
  const first = handler({ preventDefault() {} });
  const second = handler({ preventDefault() {} });
  card.render();
  assert.equal(card.find((node) => node.type === 'form')[0].props['aria-busy'], true);
  assert.equal(card.find((node) => node.type === 'fieldset')[0].props.disabled, true);
  release();
  await Promise.all([first, second]);
  card.render();
  assert.equal(card.find((node) => node.type === 'form')[0].props['aria-busy'], false);
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST']);
});

test('family report retry keeps the completed recipient list locked', async () => {
  const card = await mountHarvest({
    sessionType: 'regular', roomProfile: { profileKey: 'family_mini' },
  }, { reportFailures: 1 });
  await card.submit();
  assert.ok(card.attendanceButtons().every((button) => button.props.disabled));
  await card.submit();
  assert.equal(card.calls.at(-1).body.studentReports.length, 2);
});

test('completed canonical roster must be complete before reports can finish', async () => {
  const card = await mountHarvest({}, {
    status: 'completed',
    attendance: [
      { student: 'alice', status: 'attended' },
      { student: 'bob', status: 'attended' },
      { student: 'carol', status: 'attended' },
    ],
  });
  await card.submit();
  assert.equal(card.calls.filter((call) => call.method === 'POST').length, 0);
  assert.equal(card.exits, 0);
  card.render({ rosterStudents: [
    { userId: 'alice' }, { userId: 'bob' }, { userId: 'carol' },
  ] });
  await card.submit();
  assert.equal(card.calls.at(-1).body.studentReports.length, 3);
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST']);
  assert.equal(card.exits, 1);
});

test('attendance failure stops completion and reporting, then remains retryable', async () => {
  const card = await mountHarvest({}, { attendanceFailures: 1 });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH']);
  assert.equal(card.exits, 0);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PATCH', 'PUT', 'POST']);
  assert.equal(card.exits, 1);
});

test('empty group roster cannot complete without resolved attendance', async () => {
  const card = await mountHarvest({ rosterStudents: [] });
  await card.submit();
  assert.equal(card.calls.length, 0);
  assert.equal(card.errors.length, 1);
  assert.equal(card.exits, 0);
});

test('new session resets saved completion and report progress', async () => {
  const card = await mountHarvest();
  await card.submit();
  card.backend.status = 'accepted';
  card.render({ sessionId: 'session-2' });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST', 'PATCH', 'PUT', 'POST']);
  assert.ok(card.calls.slice(3).every((call) => call.path.includes('/session-2/')));
  assert.equal(card.exits, 2);
});

for (const sessionType of ['regular', 'trial']) {
  test(sessionType + ' single learner completion remains intact', async () => {
    const card = await mountHarvest({ sessionType, rosterStudents: [{ userId: 'alice' }] });
    await card.submit();
    assert.deepEqual(card.calls.map((call) => call.method), ['PUT']);
    assert.equal(card.calls[0].options.auth, true);
    assert.equal(card.exits, 1);
  });
}

for (const sessionType of ['group_circle', 'regular', 'trial']) {
  test(sessionType + ' retries room closure without resaving confirmed harvest', async () => {
    const card = await mountHarvest({ sessionType, onSkipAndEnd: () => {} }, { roomEndFailures: 1 });
    assert.equal(card.find((node) => node.type === 'button' && text(node) === 'End & evaluate later').length, 1);
    await card.submit();
    const persistedCalls = card.calls.length;
    assert.equal(card.exits, 1);
    assert.equal(card.successes.length, 0);
    assert.match(text(card.find((node) => node.props?.role === 'alert')[0]), /Harvest saved.*room could not be ended/);
    assert.equal(card.find((node) => node.type === 'fieldset')[0].props.disabled, true);
    assert.equal(card.find((node) => node.type === 'button' && text(node) === 'End & evaluate later').length, 0);
    assert.equal(text(card.find((node) => node.type === 'button' && node.props.type === 'submit')[0]), 'End session');
    await card.submit();
    assert.equal(card.calls.length, persistedCalls);
    assert.equal(card.exits, 2);
    assert.equal(card.successes.length, 1);
  });
}

test('empty family roster blocks completion and remains editable for a later retry', async () => {
  const card = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' }, rosterStudents: [] });
  await card.submit();
  assert.equal(card.calls.length, 0);
  assert.equal(card.exits, 0);
  assert.match(card.errors[0], /Wait for the student roster/);
  assert.equal(card.find((node) => node.type === 'fieldset')[0].props.disabled, false);
});

test('family roster arriving after an early submit saves individual reports before ending', async () => {
  const card = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' }, rosterStudents: [] });
  await card.submit();
  assert.equal(card.calls.length, 0);
  card.render({ rosterStudents: [{ userId: 'alice' }, { userId: 'bob' }] });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PUT', 'POST']);
  assert.deepEqual([...card.calls.at(-1).body.studentReports.map((report) => report.student)], ['alice', 'bob']);
  assert.equal(card.exits, 1);
});

test('all-absent family cannot mark harvest saved and can retry after confirming a pupil', async () => {
  const card = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' }, onlineUserIds: new Set() });
  await card.submit();
  assert.equal(card.calls.length, 0);
  assert.equal(card.exits, 0);
  assert.equal(card.successes.length, 0);
  assert.match(card.errors[0], /family.*at least one pupil attending/);
  assert.equal(card.find((node) => node.type === 'fieldset')[0].props.disabled, false);
  card.setAttendance(1, true);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PUT', 'POST']);
  assert.deepEqual(card.calls.at(-1).body.studentReports.map((report) => report.student), ['bob']);
  assert.equal(card.exits, 1);
});

test('late all-absent family roster stays retryable until attendance is confirmed', async () => {
  const card = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' }, rosterStudents: [], onlineUserIds: new Set() });
  await card.submit();
  card.render({ rosterStudents: [{ userId: 'alice' }, { userId: 'bob' }] });
  await card.submit();
  assert.equal(card.calls.length, 0);
  assert.equal(card.exits, 0);
  card.setAttendance(0, true);
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PUT', 'POST']);
  assert.equal(card.calls.at(-1).body.studentReports[0].student, 'alice');
});

test('family profile with one loaded attending pupil still saves an individual report', async () => {
  const card = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' }, rosterStudents: [{ userId: 'alice' }] });
  await card.submit();
  assert.deepEqual(card.calls.map((call) => call.method), ['PUT', 'POST']);
  assert.equal(card.calls.at(-1).body.studentReports[0].student, 'alice');
  assert.equal(card.exits, 1);
});

const harvestMessageKeys = [
  'harvestRosterPending', 'harvestAttendanceRequired', 'harvestFamilyAttendanceRequired',
  'harvestAttendanceUnverified', 'harvestAttendanceRestored', 'harvestAttendeesPending',
  'harvestRoomEndFailed', 'harvestSaveFailed', 'harvestSavedOnlyToast', 'harvestReportsPending',
  'harvestWhatsAppDeliveryWarning',
  'endSessionBtn', 'retryHarvestReportsBtn',
];

for (const locale of ['ar', 'en', 'de', 'fr', 'tr', 'ur', 'id', 'ms', 'ku']) {
  test(locale + ' translates roster validation, partial saves, and closure-only retries', async () => {
    const dictionary = (await import(new URL(`../../i18n/${locale}.js`, import.meta.url))).default;
    const workflow = dictionary.live.workflow;
    for (const key of harvestMessageKeys) assert.ok(typeof workflow[key] === 'string' && workflow[key].trim(), locale + ': ' + key);
    const localization = { dictionary, isRTL: ['ar', 'ur', 'ku'].includes(locale) };
    const empty = await mountHarvest({ sessionType: 'regular', roomProfile: { profileKey: 'family_mini' }, rosterStudents: [] }, {}, localization);
    await empty.submit();
    assert.equal(empty.errors[0], workflow.harvestRosterPending);
    assert.equal(empty.calls.length, 0);
    const card = await mountHarvest({}, { reportFailures: 1, roomEndFailures: 1 }, localization);
    await card.submit();
    assert.ok(card.find((node) => node.props?.role === 'status').some((node) => text(node) === workflow.harvestReportsPending));
    assert.equal(text(card.find((node) => node.type === 'button' && node.props.type === 'submit')[0]), workflow.retryHarvestReportsBtn);
    await card.submit();
    const savedCalls = card.calls.length;
    assert.equal(text(card.find((node) => node.props?.role === 'alert')[0]), workflow.harvestRoomEndFailed);
    assert.equal(text(card.find((node) => node.type === 'button' && node.props.type === 'submit')[0]), workflow.endSessionBtn);
    assert.ok(card.find((node) => node.props?.role === 'status').some((node) => text(node) === workflow.harvestSavedOnlyToast));
    await card.submit();
    assert.equal(card.calls.length, savedCalls);
    assert.equal(card.successes.at(-1), workflow.harvestSavedOnlyToast);
  });
}

const groupNotes = (card) => card.find((node) => node.props?.id === 'wn-harvest-group-notes')[0];
const fillHarvestField = (card, id, value) => {
  const field = card.find((node) => node.props?.id === id)[0];
  assert.ok(field, 'Missing harvest field ' + id);
  field.props.onChange({ target: { value } });
  card.render();
};
const harvestFieldValue = (card, id) => card.find((node) => node.props?.id === id)[0].props.value;

test('harvest draft round-trips through storage and a fresh mount after reload', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  assert.equal(key, 'wn_harvest_draft:v1:teacher-1:session-1');

  const card = await mountHarvest({}, {}, {}, { storage, userId });
  assert.equal(storage.getItem(key), null, 'untouched defaults do not create a draft');
  card.setAttendance(1, false);
  card.find((node) => node.props?.['aria-label'] === 'Hifz — Alice 3/5')[0].props.onClick();
  card.render();
  card.find((node) => node.type === 'input' && node.props?.['aria-label'] === 'Next homework — Alice')[0]
    .props.onChange({ target: { value: 'Review Al-Fatiha 1-7' } });
  card.render();
  fillHarvestField(card, 'wn-harvest-group-notes', 'Draft survives reload');

  const saved = JSON.parse(storage.getItem(key));
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.userId, userId);
  assert.equal(saved.sessionId, 'session-1');
  assert.equal(saved.draft.overallNotes, 'Draft survives reload');

  card.render({ isOpen: false });
  card.render({ isOpen: true });
  assert.equal(harvestFieldValue(card, 'wn-harvest-group-notes'), 'Draft survives reload');
  assert.ok(storage.getItem(key), 'closing the modal keeps the draft');

  const reloaded = await mountHarvest({}, {}, {}, { storage, userId });
  assert.deepEqual(reloaded.attendanceButtons().map(text), ['Attended ✓', 'Absent']);
  assert.equal(reloaded.find((node) => node.props?.['aria-label'] === 'Hifz — Alice 3/5')[0].props['aria-pressed'], true);
  assert.equal(
    reloaded.find((node) => node.type === 'input' && node.props?.['aria-label'] === 'Next homework — Alice')[0].props.value,
    'Review Al-Fatiha 1-7'
  );
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-group-notes'), 'Draft survives reload');
});

test('harvest draft is scoped by user and session and never falls back to a shared key', async () => {
  const storage = createMemoryStorage();
  const first = await mountHarvest({}, {}, {}, { storage, userId: 'teacher-1' });
  fillHarvestField(first, 'wn-harvest-group-notes', 'Teacher one note');
  const key = buildHarvestDraftKey({ userId: 'teacher-1', sessionId: 'session-1' });
  assert.ok(storage.getItem(key));

  const unscoped = await mountHarvest({}, {}, {}, { storage });
  assert.equal(harvestFieldValue(unscoped, 'wn-harvest-group-notes'), '');
  fillHarvestField(unscoped, 'wn-harvest-group-notes', 'No user scope');
  assert.deepEqual(Object.keys(storage.snapshot()), [key], 'missing user id never persists or reads a draft');

  const otherUser = await mountHarvest({}, {}, {}, { storage, userId: 'teacher-2' });
  assert.equal(harvestFieldValue(otherUser, 'wn-harvest-group-notes'), '');
  const otherSession = await mountHarvest({ sessionId: 'session-2' }, {}, {}, { storage, userId: 'teacher-1' });
  assert.equal(harvestFieldValue(otherSession, 'wn-harvest-group-notes'), '');

  const restored = await mountHarvest({}, {}, {}, { storage, userId: 'teacher-1' });
  assert.equal(harvestFieldValue(restored, 'wn-harvest-group-notes'), 'Teacher one note');
});

test('restored draft merges with newer server roster rows without clobbering them', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const first = await mountHarvest({}, {}, {}, { storage, userId });
  first.setAttendance(1, false);
  fillHarvestField(first, 'wn-harvest-group-notes', 'Draft note kept');

  const newerRoster = [
    { userId: 'alice', name: 'Alice Updated' },
    { userId: 'bob', name: 'Bob' },
    { userId: 'carol', name: 'Carol' },
  ];
  const reloaded = await mountHarvest({
    rosterStudents: newerRoster,
    onlineUserIds: new Set(['alice', 'bob', 'carol']),
  }, {}, {}, { storage, userId });
  assert.deepEqual(reloaded.attendanceButtons().map(text), ['Attended ✓', 'Absent', 'Attended ✓']);
  assert.equal(reloaded.attendanceButtons()[0].props['aria-label'], 'Alice Updated: Attended');
  assert.equal(
    reloaded.find((node) => node.type === 'input' && node.props['aria-label'] === 'Next homework — Carol').length,
    1
  );
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-group-notes'), 'Draft note kept');

  const lateRoster = await mountHarvest({ rosterStudents: [], onlineUserIds: new Set() }, {}, {}, { storage, userId });
  assert.deepEqual(lateRoster.attendanceButtons().map(text), ['Attended ✓', 'Absent']);
  lateRoster.render({ rosterStudents: newerRoster, onlineUserIds: new Set(['alice', 'carol']) });
  assert.deepEqual(lateRoster.attendanceButtons().map(text), ['Attended ✓', 'Absent', 'Attended ✓']);
  assert.equal(harvestFieldValue(lateRoster, 'wn-harvest-group-notes'), 'Draft note kept');
  assert.ok(
    JSON.parse(storage.getItem(key)).draft.studentRows.some((row) => row.studentId === 'carol'),
    'server row joined after mount is persisted alongside draft rows'
  );
});

test('malformed draft JSON and unavailable storage never break the harvest card', async () => {
  const key = buildHarvestDraftKey({ userId: 'teacher-1', sessionId: 'session-1' });
  const storage = createMemoryStorage({ [key]: '{broken json' });
  const card = await mountHarvest({}, {}, {}, { storage, userId: 'teacher-1' });
  assert.equal(harvestFieldValue(card, 'wn-harvest-group-notes'), '');
  assert.equal(storage.getItem(key), null, 'corrupt draft entry is discarded');
  fillHarvestField(card, 'wn-harvest-group-notes', 'Recovered draft');
  const restored = await mountHarvest({}, {}, {}, { storage, userId: 'teacher-1' });
  assert.equal(harvestFieldValue(restored, 'wn-harvest-group-notes'), 'Recovered draft');

  const throwingStorage = {
    getItem() { throw new Error('storage denied'); },
    setItem() { throw new Error('quota exceeded'); },
    removeItem() { throw new Error('storage denied'); },
  };
  const resilient = await mountHarvest({}, {}, {}, { storage: throwingStorage, userId: 'teacher-1' });
  fillHarvestField(resilient, 'wn-harvest-group-notes', 'Works without storage');
  assert.equal(harvestFieldValue(resilient, 'wn-harvest-group-notes'), 'Works without storage');
  await resilient.submit();
  assert.equal(resilient.exits, 1);
  assert.equal(resilient.calls.at(-1).body.studentReports[0].notes, 'Works without storage');

  const blockedWindow = {};
  Object.defineProperty(blockedWindow, 'localStorage', { get() { throw new Error('blocked'); } });
  const blocked = await mountHarvest({}, {}, {}, { window: blockedWindow, userId: 'teacher-1' });
  fillHarvestField(blocked, 'wn-harvest-group-notes', 'No storage getter');
  assert.equal(harvestFieldValue(blocked, 'wn-harvest-group-notes'), 'No storage getter');
});

test('failed save keeps the draft, reload restores it, and confirmed save clears it', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const first = await mountHarvest({}, { reportFailures: 1 }, {}, { storage, userId });
  first.setAttendance(1, false);
  fillHarvestField(first, 'wn-harvest-group-notes', 'Keep until confirmed');
  await first.submit();
  assert.equal(first.exits, 0);
  assert.ok(storage.getItem(key), 'failed report save keeps the draft');
  assert.equal(JSON.parse(storage.getItem(key)).draft.overallNotes, 'Keep until confirmed');

  const reloaded = await mountHarvest({}, {}, {}, { storage, userId });
  assert.deepEqual(reloaded.attendanceButtons().map(text), ['Attended ✓', 'Absent']);
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-group-notes'), 'Keep until confirmed');
  await reloaded.submit();
  assert.equal(reloaded.exits, 1);
  assert.deepEqual(Array.from(reloaded.calls.at(-1).body.studentReports, (report) => report.student), ['alice']);
  assert.equal(reloaded.calls.at(-1).body.studentReports[0].notes, 'Keep until confirmed');
  assert.equal(storage.getItem(key), null, 'draft clears after the final save is confirmed');

  reloaded.render({ isOpen: false });
  reloaded.render({ isOpen: true });
  assert.equal(storage.getItem(key), null, 'saved harvest is not re-persisted as a draft');
});

test('draft survives failed room closure after harvest save and clears on confirmed closure', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const card = await mountHarvest({}, { roomEndFailures: 1 }, {}, { storage, userId });
  fillHarvestField(card, 'wn-harvest-group-notes', 'Keep through closure retry');
  await card.submit();
  assert.equal(card.exits, 1);
  assert.equal(card.successes.length, 0);
  assert.ok(storage.getItem(key), 'draft stays until final closure is confirmed');

  await card.submit();
  assert.equal(card.exits, 2);
  assert.equal(card.successes.length, 1);
  assert.equal(storage.getItem(key), null, 'draft clears once closure succeeds');
});

test('server canonical attendance from a completed session wins over a stale draft', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const first = await mountHarvest({}, {}, {}, { storage, userId });
  fillHarvestField(first, 'wn-harvest-group-notes', 'Teacher draft note');

  const reloaded = await mountHarvest({}, {
    status: 'completed',
    attendance: [
      { student: { _id: 'alice' }, status: 'attended' },
      { student: 'bob', status: 'absent' },
    ],
  }, {}, { storage, userId });
  assert.deepEqual(reloaded.attendanceButtons().map(text), ['Attended ✓', 'Attended ✓']);
  await reloaded.submit();
  assert.equal(reloaded.exits, 0);
  assert.equal(reloaded.calls.filter((call) => call.method === 'POST').length, 0);
  assert.deepEqual(reloaded.attendanceButtons().map(text), ['Attended ✓', 'Absent']);
  assert.match(reloaded.errors.at(-1), /already completed/i);
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-group-notes'), 'Teacher draft note');
});

test('skip and evaluate later never clears the harvest draft', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  let skipped = 0;
  const card = await mountHarvest({
    onSkipAndEnd: () => {
      skipped += 1;
      card.render({ isOpen: false });
    },
  }, {}, {}, { storage, userId });
  fillHarvestField(card, 'wn-harvest-group-notes', 'Keep after skip');
  card.find((node) => node.type === 'button' && text(node) === 'End & evaluate later')[0].props.onClick();
  card.render();
  assert.equal(skipped, 1);
  assert.equal(JSON.parse(storage.getItem(key)).draft.overallNotes, 'Keep after skip');
});

test('single learner draft restores surah, ayah range, homework, and notes', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const overrides = { sessionType: 'regular', rosterStudents: [] };
  const first = await mountHarvest(overrides, {}, {}, { storage, userId });
  fillHarvestField(first, 'wn-harvest-surah', 'Al-Baqarah');
  fillHarvestField(first, 'wn-harvest-from', '1');
  fillHarvestField(first, 'wn-harvest-to', '5');
  fillHarvestField(first, 'wn-harvest-hw', 'Memorize 1-5');
  fillHarvestField(first, 'wn-harvest-1on1-notes', 'Good recitation');

  const reloaded = await mountHarvest(overrides, {}, {}, { storage, userId });
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-surah'), 'Al-Baqarah');
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-from'), '1');
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-to'), '5');
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-hw'), 'Memorize 1-5');
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-1on1-notes'), 'Good recitation');
});

test('trial placement draft restores scores, recommended level, track, and notes', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const overrides = { sessionType: 'trial', rosterStudents: [] };
  const first = await mountHarvest(overrides, {}, {}, { storage, userId });
  first.find((node) => node.props?.['aria-label'] === 'Memorization 4/5')[0].props.onClick();
  first.find((node) => node.type === 'button' && text(node) === 'intermediate')[0].props.onClick();
  first.render();
  first.find((node) => node.type === 'button' && text(node) === 'tajweed_ijazah')[0].props.onClick();
  first.render();
  fillHarvestField(first, 'wn-harvest-notes', 'Placement trial notes');

  const reloaded = await mountHarvest(overrides, {}, {}, { storage, userId });
  assert.equal(reloaded.find((node) => node.props?.['aria-label'] === 'Memorization 4/5')[0].props['aria-pressed'], true);
  assert.equal(reloaded.find((node) => node.type === 'button' && text(node) === 'intermediate')[0].props['aria-pressed'], true);
  assert.equal(reloaded.find((node) => node.type === 'button' && text(node) === 'tajweed_ijazah')[0].props['aria-pressed'], true);
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-notes'), 'Placement trial notes');
});

test('expired or malformed harvest drafts are ignored and cleared on reload', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const first = await mountHarvest({}, {}, {}, { storage, userId });
  fillHarvestField(first, 'wn-harvest-group-notes', 'Fresh draft note');
  const saved = JSON.parse(storage.getItem(key));

  storage.setItem(key, JSON.stringify({ ...saved, savedAt: Date.now() - HARVEST_DRAFT_MAX_AGE_MS - 1 }));
  const expired = await mountHarvest({}, {}, {}, { storage, userId });
  assert.equal(harvestFieldValue(expired, 'wn-harvest-group-notes'), '');
  assert.equal(storage.getItem(key), null, 'expired draft is cleared on load');

  storage.setItem(key, JSON.stringify({ ...saved, savedAt: 'not-a-timestamp' }));
  const malformed = await mountHarvest({}, {}, {}, { storage, userId });
  assert.equal(harvestFieldValue(malformed, 'wn-harvest-group-notes'), '');
  assert.equal(storage.getItem(key), null, 'malformed savedAt is cleared on load');

  storage.setItem(key, JSON.stringify(saved));
  const fresh = await mountHarvest({}, {}, {}, { storage, userId });
  assert.equal(harvestFieldValue(fresh, 'wn-harvest-group-notes'), 'Fresh draft note');
});

test('draft rows for pupils removed from a non-empty current roster are not resurrected', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const first = await mountHarvest({}, {}, {}, { storage, userId });
  first.find((node) => node.props?.['aria-label'] === 'Hifz — Bob 3/5')[0].props.onClick();
  first.render();
  fillHarvestField(first, 'wn-harvest-group-notes', 'Roster change note');
  assert.ok(JSON.parse(storage.getItem(key)).draft.studentRows.some((row) => row.studentId === 'bob'));

  const reloaded = await mountHarvest({
    rosterStudents: [
      { userId: 'alice', name: 'Alice' },
      { userId: 'carol', name: 'Carol' },
    ],
    onlineUserIds: new Set(['alice', 'carol']),
  }, {}, {}, { storage, userId });
  assert.deepEqual(reloaded.attendanceButtons().map(text), ['Attended ✓', 'Attended ✓']);
  assert.ok(reloaded.attendanceButtons().every((button) => !button.props['aria-label'].startsWith('Bob')));
  assert.equal(reloaded.find((node) => node.props?.['aria-label'] === 'Hifz — Bob 3/5').length, 0);
  assert.equal(reloaded.find((node) => node.type === 'input' && node.props['aria-label'] === 'Next homework — Bob').length, 0);
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-group-notes'), 'Roster change note');

  await reloaded.submit();
  assert.equal(reloaded.exits, 1);
  assert.equal(reloaded.calls[0].body.records.some((row) => row.studentId === 'bob'), false);
  assert.deepEqual(Array.from(reloaded.calls.at(-1).body.studentReports, (row) => row.student), ['alice', 'carol']);
});

test('a late non-empty roster prunes removed draft pupils after empty-roster hydration', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const first = await mountHarvest({}, {}, {}, { storage, userId });
  first.find((node) => node.props?.['aria-label'] === 'Hifz — Bob 3/5')[0].props.onClick();
  first.render();
  fillHarvestField(first, 'wn-harvest-group-notes', 'Late roster note');

  const late = await mountHarvest({ rosterStudents: [], onlineUserIds: new Set() }, {}, {}, { storage, userId });
  assert.deepEqual(late.attendanceButtons().map(text), ['Attended ✓', 'Attended ✓']);
  assert.equal(harvestFieldValue(late, 'wn-harvest-group-notes'), 'Late roster note');
  late.render({
    rosterStudents: [
      { userId: 'alice', name: 'Alice' },
      { userId: 'carol', name: 'Carol' },
    ],
    onlineUserIds: new Set(['alice', 'carol']),
  });
  assert.deepEqual(late.attendanceButtons().map(text), ['Attended ✓', 'Attended ✓']);
  assert.ok(late.attendanceButtons().every((button) => !button.props['aria-label'].startsWith('Bob')));
  assert.equal(harvestFieldValue(late, 'wn-harvest-group-notes'), 'Late roster note');

  await late.submit();
  assert.equal(late.exits, 1);
  assert.equal(late.calls[0].body.records.some((row) => row.studentId === 'bob'), false);
  assert.deepEqual(Array.from(late.calls.at(-1).body.studentReports, (row) => row.student), ['alice', 'carol']);
});

test('reload after harvest API saves succeed but closure fails retries only closure', async () => {
  const storage = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const first = await mountHarvest({}, { roomEndFailures: 1 }, {}, { storage, userId });
  fillHarvestField(first, 'wn-harvest-group-notes', 'Saved before closure failure');
  await first.submit();
  assert.equal(first.exits, 1);
  assert.equal(first.successes.length, 0);
  assert.deepEqual(first.calls.map((call) => call.method), ['PATCH', 'PUT', 'POST']);
  const saved = JSON.parse(storage.getItem(key));
  assert.equal(saved.draft.serverSaved, true);
  assert.equal(saved.draft.overallNotes, 'Saved before closure failure');

  const reloaded = await mountHarvest({}, {}, {}, { storage, userId });
  assert.equal(reloaded.find((node) => node.type === 'fieldset')[0].props.disabled, true, 'restored harvest is locked as saved');
  assert.equal(harvestFieldValue(reloaded, 'wn-harvest-group-notes'), 'Saved before closure failure');
  assert.equal(text(reloaded.find((node) => node.type === 'button' && node.props.type === 'submit')[0]), 'End session');
  await reloaded.submit();
  assert.equal(reloaded.calls.length, 0, 'attendance, completion, and reports are not replayed after reload');
  assert.equal(reloaded.exits, 1);
  assert.equal(reloaded.successes.length, 1);
  assert.equal(storage.getItem(key), null, 'draft clears once closure is confirmed');
});

const fieldsetDisabled = (card) => card.find((node) => node.type === 'fieldset')[0].props.disabled;
const hasStatusText = (card, expected) => card
  .find((node) => node.props?.role === 'status')
  .some((node) => text(node) === expected);

test('storage events refresh a stale tab with the newer draft and ignore unrelated keys', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const tabB = hub.createTab();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const cardA = await mountHarvest({}, {}, {}, { storage: tabA.store, window: tabA.window, userId });
  const cardB = await mountHarvest({}, {}, {}, { storage: tabB.store, window: tabB.window, userId });
  assert.equal(tabA.listeners.size, 1, 'card A subscribes to storage events');
  assert.equal(tabB.listeners.size, 1, 'card B subscribes to storage events');

  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Draft from A');
  const afterA = JSON.parse(hub.entries.get(key));
  assert.equal(afterA.revision, 1);
  assert.equal(afterA.draft.overallNotes, 'Draft from A');

  // Tab B writes before processing A's storage event: its base revision is stale.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Stale overwrite from B');
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Draft from A', 'stale tab refreshes to the newer draft');
  const afterRejectedB = JSON.parse(hub.entries.get(key));
  assert.equal(afterRejectedB.revision, 1, 'rejected stale save does not advance or overwrite storage');
  assert.equal(afterRejectedB.draft.overallNotes, 'Draft from A');

  // Processing the queued event for the already-known revision is a no-op.
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Draft from A');

  // A newer edit in tab A reaches tab B through the storage listener.
  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Fresh draft from A');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 2);
  const revisionBeforeBRefresh = hub.entries.get(key);
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Fresh draft from A');
  assert.equal(hub.entries.get(key), revisionBeforeBRefresh, 'refreshing from storage never writes back');

  // Events for unrelated keys must not clobber or refresh the card.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'B valid local follow-up');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 3);
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'B keeps editing');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 4);
  hub.writeExternal('wn_unrelated_key', 'ignored');
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'B keeps editing');
  assert.equal(JSON.parse(hub.entries.get(key)).draft.overallNotes, 'B keeps editing');
});

test('a stale tab cannot resurrect a draft cleared by another tab and the storage event locks it', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const tabB = hub.createTab();
  const tabC = hub.createTab();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const tombstoneKey = buildHarvestDraftTombstoneKey({ userId, sessionId: 'session-1' });
  const cardA = await mountHarvest({}, {}, {}, { storage: tabA.store, window: tabA.window, userId });
  const cardB = await mountHarvest({}, {}, {}, { storage: tabB.store, window: tabB.window, userId });

  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Draft before completion');
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Draft before completion');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 1);

  // Tab A completes the harvest and the room end is confirmed -> tombstone.
  await cardA.submit();
  assert.equal(cardA.exits, 1);
  assert.equal(cardA.successes.length, 1);
  assert.equal(hub.entries.has(key), false, 'draft entry is removed after confirmed completion');
  const tombstone = JSON.parse(hub.entries.get(tombstoneKey));
  assert.equal(tombstone.revision, 3, 'serverSaved save advanced to revision 2, then clear wrote tombstone revision 3');
  assert.equal(tombstone.kind, 'wn_harvest_draft_cleared');

  // Tab B edits before its queued storage events are processed: guarded save
  // must be rejected but never write the draft back.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Stale resurrection attempt');
  assert.equal(hub.entries.has(key), false, 'stale autosave never recreates the cleared draft');
  assert.equal(fieldsetDisabled(cardB), true, 'stale tab locks as saved once it observes the clear');
  assert.equal(hasStatusText(cardB, 'Session harvest saved'), true);
  cardB.render();
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(hub.entries.has(key), false, 'late storage events keep the tab clear');
  assert.equal(fieldsetDisabled(cardB), true);
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Edit after lock');
  assert.equal(hub.entries.has(key), false, 'a locked completed tab never autosaves');

  // A fresh tab opened after the clear hydrates as completed/saved and cannot write.
  const cardC = await mountHarvest({}, {}, {}, { storage: tabC.store, window: tabC.window, userId });
  assert.equal(fieldsetDisabled(cardC), true);
  assert.equal(hub.entries.has(key), false);
  await cardC.submit();
  assert.equal(hub.entries.has(key), false, 'a fresh post-clear tab cannot resurrect a draft through submit');
  assert.equal(JSON.parse(hub.entries.get(tombstoneKey)).revision >= 2, true);
});

test('external storage wipe is not auto-written back and the next explicit edit starts fresh', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const card = await mountHarvest({}, {}, {}, { storage: tabA.store, window: tabA.window, userId });

  fillHarvestField(card, 'wn-harvest-group-notes', 'Before external wipe');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 1);

  hub.clearExternal();
  assert.equal(hub.entries.has(key), false);
  assert.ok(tabA.dispatch() > 0);
  card.render();
  assert.equal(hub.entries.has(key), false, 'observing an external wipe does not recreate the old draft');
  assert.equal(harvestFieldValue(card, 'wn-harvest-group-notes'), 'Before external wipe');

  fillHarvestField(card, 'wn-harvest-group-notes', 'Fresh edit after wipe');
  const recreated = JSON.parse(hub.entries.get(key));
  assert.equal(recreated.revision, 1, 'new edits start a fresh revision after an external wipe');
  assert.equal(recreated.draft.overallNotes, 'Fresh edit after wipe');
});

test('a rev2 tab rebases to a lower stored revision 1 after wipe/fresh draft instead of overwriting or ignoring it', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const tabB = hub.createTab();
  const userId = 'teacher-1';
  const sessionId = 'session-1';
  const key = buildHarvestDraftKey({ userId, sessionId });
  const cardA = await mountHarvest({}, {}, {}, { storage: tabA.store, window: tabA.window, userId });
  const cardB = await mountHarvest({}, {}, {}, { storage: tabB.store, window: tabB.window, userId });

  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Rev 1 from A');
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Rev 2 from A');
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Rev 2 from A');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 2);

  const freshPayload = (overallNotes, revision) => JSON.stringify({
    kind: 'wn_harvest_draft',
    schemaVersion: 1,
    userId,
    sessionId,
    savedAt: Date.now(),
    updatedAt: Date.now(),
    revision,
    draft: {
      memorization: 4,
      tajweed: 4,
      surahRecited: '',
      fromAyah: '',
      toAyah: '',
      nextHomework: '',
      overallNotes,
      recommendedLevel: 'beginner',
      recommendedTrack: 'memorization',
      studentRows: [],
    },
  });

  // External wipe + fresh tab writes revision 1 before B processes its events.
  hub.clearExternal();
  hub.writeExternal(key, freshPayload('Fresh tab revision 1', 1));
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 1);

  // B still has cached revision 2 and tries to autosave: exact-equality guard
  // rejects the lower stored revision, and B refreshes/rebases to stored rev 1.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Stale rev 2 overwrite');
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Fresh tab revision 1');
  const afterStaleSave = JSON.parse(hub.entries.get(key));
  assert.equal(afterStaleSave.revision, 1, 'stale rev 2 tab did not overwrite fresh rev 1');
  assert.equal(afterStaleSave.draft.overallNotes, 'Fresh tab revision 1');

  // Queued events from the wipe/fresh write do not regress or re-save anything.
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Fresh tab revision 1');

  // The next edit commits against rebased revision 1 -> revision 2.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Rebased edit rev 2');
  const rebased = JSON.parse(hub.entries.get(key));
  assert.equal(rebased.revision, 2);
  assert.equal(rebased.draft.overallNotes, 'Rebased edit rev 2');

  // An unsolicited storage event carrying a LOWER revision resets the view too.
  hub.writeExternal(key, freshPayload('Second fresh revision 1', 1));
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Second fresh revision 1');
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'After event rebase');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 2);
  assert.equal(JSON.parse(hub.entries.get(key)).draft.overallNotes, 'After event rebase');
});

test('a newer serverSaved draft locks the stale tab as saved and only retries closure', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const tabB = hub.createTab();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const cardA = await mountHarvest({}, { roomEndFailures: 1 }, {}, { storage: tabA.store, window: tabA.window, userId });
  const cardB = await mountHarvest({}, {}, {}, { storage: tabB.store, window: tabB.window, userId });

  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Saved before room close failure');
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(harvestFieldValue(cardB, 'wn-harvest-group-notes'), 'Saved before room close failure');

  await cardA.submit();
  assert.equal(cardA.exits, 1);
  assert.equal(cardA.successes.length, 0);
  const savedByA = JSON.parse(hub.entries.get(key));
  assert.equal(savedByA.draft.serverSaved, true);
  assert.equal(savedByA.revision, 2);

  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(fieldsetDisabled(cardB), true, 'tab B locks as saved when adopting the serverSaved draft');
  assert.equal(hasStatusText(cardB, 'Session harvest saved'), true);
  assert.equal(text(cardB.find((node) => node.type === 'button' && node.props.type === 'submit')[0]), 'End session');

  // A programmatic edit in the locked tab cannot autosave or drop the marker.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Attempted edit after remote save');
  const afterEdit = JSON.parse(hub.entries.get(key));
  assert.equal(afterEdit.revision, 2);
  assert.equal(afterEdit.draft.serverSaved, true);
  assert.equal(afterEdit.draft.overallNotes, 'Saved before room close failure');

  // Closure-only retry: no attendance/completion/report APIs are replayed.
  await cardB.submit();
  assert.equal(cardB.calls.length, 0, 'no API calls on the closure-only retry');
  assert.equal(cardB.exits, 1);
  assert.equal(cardB.successes.length, 1);
  assert.equal(hub.entries.has(key), false, 'draft clears after closure succeeds');
});

test('a failed tombstone write keeps the draft, surfaces an error instead of success, and retries only the clear', async () => {
  const backing = createMemoryStorage();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  const tombstoneKey = buildHarvestDraftTombstoneKey({ userId, sessionId: 'session-1' });
  let failTombstone = true;
  const flakyStorage = {
    getItem: (itemKey) => backing.getItem(itemKey),
    setItem(itemKey, value) {
      if (itemKey === tombstoneKey && failTombstone) throw new Error('tombstone quota exceeded');
      backing.setItem(itemKey, value);
    },
    removeItem: (itemKey) => backing.removeItem(itemKey),
  };
  const card = await mountHarvest({}, {}, {}, { storage: flakyStorage, userId });
  fillHarvestField(card, 'wn-harvest-group-notes', 'Keep draft when clear fails');
  await card.submit();
  assert.equal(card.exits, 1, 'room closure ran once');
  assert.equal(card.successes.length, 0, 'no false success toast');
  assert.equal(card.errors.length, 1);
  assert.match(card.errors[0], /Could not save harvest/);
  assert.equal(hasStatusText(card, 'Session harvest saved'), false, 'no saved status while clear is pending');
  const alert = card.find((node) => node.props?.role === 'alert')[0];
  assert.ok(alert, 'error is surfaced in the card');
  assert.match(text(alert), /Could not save harvest/);
  const retained = JSON.parse(backing.getItem(key));
  assert.ok(retained, 'serverSaved draft is retained when the tombstone write fails');
  assert.equal(retained.draft.serverSaved, true);
  assert.equal(retained.revision, 2);
  assert.equal(backing.getItem(tombstoneKey), null, 'no tombstone was persisted');
  const callsAfterFailure = card.calls.length;

  failTombstone = false;
  await card.submit();
  assert.equal(card.errors.length, 1, 'successful retry adds no further error toast');
  assert.equal(card.successes.length, 1, 'success is announced only after the clear succeeds');
  assert.equal(card.calls.length, callsAfterFailure, 'retry-clear does not replay harvest APIs');
  assert.equal(card.exits, 1, 'retry-clear does not end the room again');
  assert.equal(backing.getItem(key), null, 'draft is removed after the retry tombstone succeeds');
  const tombstone = JSON.parse(backing.getItem(tombstoneKey));
  assert.equal(tombstone.revision, 3);
  assert.equal(tombstone.kind, 'wn_harvest_draft_cleared');
  assert.equal(card.find((node) => node.props?.role === 'alert').length, 0, 'error cleared after success');
  assert.equal(hasStatusText(card, 'Session harvest saved'), true, 'saved status appears only after the clear is durable');
});

test('a stale post-save commit during submit refreshes to newer content, preserves its marker, and does not mark saved', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const tabB = hub.createTab();
  const userId = 'teacher-1';
  const key = buildHarvestDraftKey({ userId, sessionId: 'session-1' });
  let releaseCompletion;
  const completionWait = new Promise((resolve) => { releaseCompletion = resolve; });
  const cardA = await mountHarvest({}, { completionWait }, {}, { storage: tabA.store, window: tabA.window, userId });
  const cardB = await mountHarvest({}, {}, {}, { storage: tabB.store, window: tabB.window, userId });

  fillHarvestField(cardA, 'wn-harvest-group-notes', 'Initial submission note');
  assert.ok(tabB.dispatch() > 0);
  cardB.render();
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 1);

  const pending = cardA.submit();
  for (let attempt = 0; attempt < 100 && !cardA.calls.some((call) => call.method === 'PUT'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.ok(cardA.calls.some((call) => call.method === 'PUT'), 'completion API is in flight');

  // Tab B advances the draft while tab A's API calls are in flight.
  fillHarvestField(cardB, 'wn-harvest-group-notes', 'Edited by B during A submit');
  const advanced = JSON.parse(hub.entries.get(key));
  assert.equal(advanced.revision, 2);
  assert.equal(advanced.draft.serverSaved, undefined);
  assert.equal(advanced.draft.overallNotes, 'Edited by B during A submit');

  releaseCompletion();
  await pending;
  assert.equal(cardA.exits, 0, 'closure is not attempted after a stale post-save commit');
  assert.equal(cardA.successes.length, 0, 'no success toast on conflict');
  assert.equal(cardA.errors.length, 1);
  assert.match(cardA.errors[0], /Could not save harvest/);
  assert.equal(harvestFieldValue(cardA, 'wn-harvest-group-notes'), 'Edited by B during A submit');
  assert.equal(fieldsetDisabled(cardA), false, 'conflict does not lock tab A as saved');
  assert.equal(text(cardA.find((node) => node.type === 'button' && node.props.type === 'submit')[0]), 'Approve Harvest & End Session');
  const afterConflict = JSON.parse(hub.entries.get(key));
  assert.equal(afterConflict.revision, 2, 'newer draft revision is preserved');
  assert.equal(afterConflict.draft.serverSaved, undefined, 'newer unsaved draft marker is preserved as-is');
  assert.equal(afterConflict.draft.overallNotes, 'Edited by B during A submit');

  // A retry replays the APIs with the refreshed newer content and then clears.
  await cardA.submit();
  const reports = cardA.calls.filter((call) => call.method === 'POST');
  assert.equal(reports.length, 2);
  assert.equal(reports.at(-1).body.studentReports[0].notes, 'Edited by B during A submit');
  assert.equal(cardA.successes.length, 1);
  assert.equal(cardA.exits, 1);
  assert.equal(hub.entries.has(key), false, 'draft clears after the retried submit succeeds');
});

test('a cleared slot during submit locks the tab without success and never resurrects the draft', async () => {
  const hub = createTabHub();
  const tabA = hub.createTab();
  const userId = 'teacher-1';
  const sessionId = 'session-1';
  const key = buildHarvestDraftKey({ userId, sessionId });
  const tombstoneKey = buildHarvestDraftTombstoneKey({ userId, sessionId });
  let releaseCompletion;
  const completionWait = new Promise((resolve) => { releaseCompletion = resolve; });
  const card = await mountHarvest({}, { completionWait }, {}, { storage: tabA.store, window: tabA.window, userId });

  fillHarvestField(card, 'wn-harvest-group-notes', 'Will be cleared elsewhere');
  assert.equal(JSON.parse(hub.entries.get(key)).revision, 1);
  const pending = card.submit();
  for (let attempt = 0; attempt < 100 && !card.calls.some((call) => call.method === 'PUT'); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.ok(card.calls.some((call) => call.method === 'PUT'), 'completion API is in flight');

  // Another tab completes and clears the slot while this tab is in flight.
  assert.equal(clearHarvestDraft({ userId, sessionId, storage: tabA.store }), true);
  assert.equal(hub.entries.has(key), false);
  assert.equal(JSON.parse(hub.entries.get(tombstoneKey)).revision, 2);

  releaseCompletion();
  await pending;
  assert.equal(card.exits, 0, 'closure is not attempted after the slot was cleared elsewhere');
  assert.equal(card.successes.length, 0, 'no success toast for the conflicting submit');
  assert.equal(card.errors.length, 1);
  assert.match(card.errors[0], /Could not save harvest/);
  assert.equal(hub.entries.has(key), false, 'stale submit never recreates the cleared draft');
  assert.equal(fieldsetDisabled(card), true, 'card locks from the authoritative cleared state');
  assert.equal(hasStatusText(card, 'Session harvest saved'), true);
});
