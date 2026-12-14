'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '../..');

let childDisplay;
let arDict;
let enDict;
let localeLib;
let navigationLib;

before(async () => {
  childDisplay = await import(pathToFileURL(path.join(ROOT, 'src/utils/childDisplay.js')).href);
  arDict = (await import(pathToFileURL(path.join(ROOT, 'src/i18n/ar.js')).href)).default;
  enDict = (await import(pathToFileURL(path.join(ROOT, 'src/i18n/en.js')).href)).default;
  localeLib = await import(pathToFileURL(path.join(ROOT, 'src/lib/locale.js')).href);
  navigationLib = await import(pathToFileURL(path.join(ROOT, 'src/lib/navigation.js')).href);
});

test('formatLocalizedTeacherName localizes both direct teacher objects and session wrappers', () => {
  const { formatLocalizedTeacherName } = childDisplay;

  assert.equal(
    formatLocalizedTeacherName({ name: 'معلم الأكاديمية' }, 'en'),
    'Academy Tutor'
  );
  assert.equal(
    formatLocalizedTeacherName({ name: 'معلم الحلقة' }, 'en'),
    'Circle Tutor'
  );
  assert.equal(
    formatLocalizedTeacherName({ name: 'معلم الأكاديمية' }, 'ar'),
    'معلم الأكاديمية'
  );
  assert.equal(
    formatLocalizedTeacherName(
      { teacher: { name: 'الشيخ يوسف', nameLocalized: { ar: 'الشيخ يوسف', en: 'Sheikh Youssef' } } },
      false
    ),
    'Sheikh Youssef'
  );
  assert.equal(
    formatLocalizedTeacherName(
      { teacher: { name: 'الشيخ يوسف', nameLocalized: { ar: 'الشيخ يوسف', en: 'Sheikh Youssef' } } },
      true
    ),
    'الشيخ يوسف'
  );
  assert.equal(
    formatLocalizedTeacherName({ teacherName: 'معلم الحلقة' }, 'en'),
    'Circle Tutor'
  );
  assert.equal(
    formatLocalizedTeacherName(null, 'en', 'Fallback Tutor'),
    'Fallback Tutor'
  );
});

test('formatSessionStatus translates reschedule_requested and confirmed in both AR and EN without raw keys', () => {
  const { formatSessionStatus } = childDisplay;
  const statuses = [
    'pending',
    'accepted',
    'confirmed',
    'rejected',
    'completed',
    'cancelled',
    'reschedule_requested',
  ];

  for (const status of statuses) {
    const arLabel = formatSessionStatus(status, arDict.student.dashboard.status, true);
    const enLabel = formatSessionStatus(status, enDict.student.dashboard.status, false);
    assert.ok(arLabel && arLabel !== status, `Arabic student status must not leak raw key: ${status}`);
    assert.ok(enLabel && enLabel !== status, `English student status must not leak raw key: ${status}`);
    assert.ok(!/[\u0600-\u06FF]/.test(enLabel), `English status must not contain Arabic: ${enLabel}`);

    const arGuardian = formatSessionStatus(status, arDict.guardianPortal.sessionStatuses, true);
    const enGuardian = formatSessionStatus(status, enDict.guardianPortal.sessionStatuses, false);
    assert.ok(arGuardian && arGuardian !== status, `Arabic guardian status must not leak raw key: ${status}`);
    assert.ok(enGuardian && enGuardian !== status, `English guardian status must not leak raw key: ${status}`);
  }

  assert.equal(formatSessionStatus('reschedule_requested', {}, true), 'اقتراح موعد جديد');
  assert.equal(formatSessionStatus('reschedule_requested', {}, false), 'New time proposed');
  assert.equal(formatSessionStatus('confirmed', {}, true), 'مؤكدة');
  assert.equal(formatSessionStatus('confirmed', {}, false), 'Confirmed');
  assert.equal(formatSessionStatus('', {}, true), '—');
});

test('resolveHomeworkStatusBadge maps approved to green done badge and revision statuses cleanly', () => {
  const { resolveHomeworkStatusBadge } = childDisplay;

  const approvedAr = resolveHomeworkStatusBadge('approved', arDict.student.dashboard.hwStatus, true);
  assert.equal(approvedAr.key, 'done');
  assert.equal(approvedAr.label, 'معتمد');
  assert.match(approvedAr.cls, /--wn-emerald-soft/);

  const approvedEn = resolveHomeworkStatusBadge('approved', enDict.student.dashboard.hwStatus, false);
  assert.equal(approvedEn.key, 'done');
  assert.equal(approvedEn.label, 'Approved');

  const revReqAr = resolveHomeworkStatusBadge('revision_requested', arDict.student.dashboard.hwStatus, true);
  assert.equal(revReqAr.key, 'revision');
  assert.equal(revReqAr.label, 'يحتاج مراجعة');
  assert.match(revReqAr.cls, /--wn-danger-soft/);

  const needsRevEn = resolveHomeworkStatusBadge('needs_revision', {}, false);
  assert.equal(needsRevEn.key, 'revision');
  assert.equal(needsRevEn.label, 'Needs revision');

  const pendingAr = resolveHomeworkStatusBadge('pending', arDict.student.dashboard.hwStatus, true);
  assert.equal(pendingAr.key, 'pending');
  assert.equal(pendingAr.label, 'لم يُسلّم');
});

test('formatSafeDate and formatSafeTime never return Invalid Date for missing or malformed inputs', () => {
  const { formatSafeDate, formatSafeTime } = childDisplay;
  const badInputs = [null, undefined, '', 'not-a-date', NaN, {}, '2026-99-99'];

  for (const input of badInputs) {
    const d = formatSafeDate(input, 'ar-EG', { dateStyle: 'full' });
    const t = formatSafeTime(input, 'en-US', { hour: '2-digit', minute: '2-digit' });
    assert.equal(d, '');
    assert.equal(t, '');
    assert.ok(!d.includes('Invalid Date'));
    assert.ok(!t.includes('Invalid Date'));
  }

  const validIso = '2026-05-10T15:30:00.000Z';
  const validDate = formatSafeDate(validIso, 'en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  const validTime = formatSafeTime(validIso, 'en-US', { hour: '2-digit', minute: '2-digit' });
  assert.ok(validDate.length > 0 && !validDate.includes('Invalid Date'));
  assert.ok(validTime.length > 0 && !validTime.includes('Invalid Date'));
});

test('i18n dictionaries close EN Arabic leaks, remove (RSVP) in Arabic, and keep onboarding paths safe', () => {
  assert.equal(arDict.guardianPortal.family.colDataRecord, 'سجل البيانات');
  assert.equal(enDict.guardianPortal.family.colDataRecord, 'Data Record');
  assert.ok(!/[\u0600-\u06FF]/.test(enDict.guardianPortal.family.colDataRecord));

  assert.ok(!arDict.guardianPortal.sessions.heading.includes('RSVP'));

  assert.equal(localeLib.localizedPath('/login?mode=child', 'ar'), '/ar/login?mode=child');
  assert.equal(localeLib.localizedPath('/login?mode=child', 'en'), '/en/login?mode=child');
  assert.equal(navigationLib.isOnboardingPath('/ar/start'), true);
  assert.equal(navigationLib.isOnboardingPath('/en/register/student'), true);
});

function loadMobileSavedTabletChildren(storeMap) {
  const tsPath = path.join(ROOT, 'mobile/student-app/src/lib/savedTabletChildren.ts');
  const rawTs = fs.readFileSync(tsPath, 'utf8');
  let jsCode;
  if (typeof Module.stripTypeScriptTypes === 'function') {
    jsCode = Module.stripTypeScriptTypes(rawTs, { mode: 'strip' });
  } else {
    const ts = require(path.join(ROOT, 'mobile/student-app/node_modules/typescript'));
    jsCode = ts.transpileModule(rawTs, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  }
  const runnable = jsCode
    .replace(/import\s+\*\s+as\s+SecureStore\s+from\s+['"]expo-secure-store['"];?/, '')
    .replace(/import\s+\{\s*Platform\s*\}\s+from\s+['"]react-native['"];?/, '')
    .replace(/export\s+async\s+function\s+(\w+)/g, 'async function $1')
    .replace(/export\s+function\s+(\w+)/g, 'function $1')
    + '\nObject.assign(exports, { sanitizeSavedTabletChild, loadSavedTabletChildren, saveTabletChild, removeSavedTabletChild });';
  const mockSecureStore = {
    AFTER_FIRST_UNLOCK: 'after_first_unlock',
    getItemAsync: async (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItemAsync: async (k, v) => { storeMap.set(k, String(v)); },
    deleteItemAsync: async (k) => { storeMap.delete(k); },
  };
  const exportsObj = {};
  const fn = new Function('SecureStore', 'Platform', 'exports', runnable);
  fn(mockSecureStore, { OS: 'ios' }, exportsObj);
  return exportsObj;
}

test('mobile savedTabletChildren enforces strict allow-list, strips secrets, and caps at 8 children', async () => {
  const storeMap = new Map();
  const mod = loadMobileSavedTabletChildren(storeMap);

  assert.equal(mod.sanitizeSavedTabletChild(null), null);
  assert.equal(mod.sanitizeSavedTabletChild({ name: 'No Code' }), null);

  const dirty = {
    code: '  wn-kid-abc123  ',
    name: `  ${'عمر'.repeat(20)}  `,
    avatarPreset: '  LION  ',
    pin: '4829',
    token: 'jwt-secret-1',
    accessToken: 'jwt-access-2',
    refreshToken: 'jwt-refresh-3',
    qrToken: 'qr-secret-4',
    email: 'child@family.wahywanamaa.local',
    password: 'Password123!',
  };
  const clean = mod.sanitizeSavedTabletChild(dirty);
  assert.deepEqual(Object.keys(clean).sort(), ['avatarPreset', 'code', 'name']);
  assert.equal(clean.code, 'WN-KID-ABC123');
  assert.equal(clean.avatarPreset, 'lion');
  assert.equal(clean.name.length, 40);

  await mod.saveTabletChild(dirty);
  const storedRaw = storeMap.get('wn_tablet_children_v1') || '';
  for (const forbidden of ['pin', '4829', 'token', 'accessToken', 'refreshToken', 'qrToken', 'email', 'password', 'family.wahywanamaa.local']) {
    assert.ok(!storedRaw.includes(forbidden), `SecureStore payload must not leak "${forbidden}"`);
  }

  for (let i = 1; i <= 10; i += 1) {
    await mod.saveTabletChild({ code: `WN-KID-00${i}`, name: `Child ${i}`, avatarPreset: 'star', pin: `900${i}` });
  }
  const list = await mod.loadSavedTabletChildren();
  assert.equal(list.length, 8);
  assert.equal(list[0].code, 'WN-KID-0010');

  const afterRemove = await mod.removeSavedTabletChild('wn-kid-0010');
  assert.equal(afterRemove.length, 7);
  assert.ok(!afterRemove.some((item) => item.code === 'WN-KID-0010'));
});
