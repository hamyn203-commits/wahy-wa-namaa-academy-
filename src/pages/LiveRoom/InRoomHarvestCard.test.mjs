import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { transformWithOxc } from 'vite';
import * as jsxRuntime from 'react/jsx-runtime';

const source = await readFile(new URL('./InRoomHarvestCard.jsx', import.meta.url), 'utf8');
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

async function mountHarvest(overrides = {}, failures = {}, localization = {}) {
  let props = {
    isOpen: true,
    sessionId: 'session-1',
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
    useEffect(effect, dependencies) {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies)) {
        slots[index] = { dependencies };
        effects.push(effect);
      }
    },
  };
  const dictionary = localization.dictionary || { live: { workflow: {} } };
  const context = vm.createContext({ console });
  const module = new vm.SourceTextModule(code, { context });
  const mocks = {
    react: hooks,
    'react/jsx-runtime': jsxRuntime,
    'lucide-react': Object.fromEntries(['Award', 'CheckCircle2', 'PhoneOff', 'Sparkles', 'Star', 'X'].map((name) => [name, name])),
    '../../lib/api': { default: api },
    '../../i18n': { useI18n: () => ({ t: dictionary, isRTL: Boolean(localization.isRTL) }) },
    '../../context/ToastProvider': { useToast: () => toast },
    '../../components/classroom/classroomQuranContent': {
      fmtTpl: (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key] || ''),
    },
    '../../components/classroom/useModalFocusTrap': { default: () => null },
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

