'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';

const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Student = require('../models/Student');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const LiveSession = require('../models/LiveSession');
const StudentSubscription = require('../models/StudentSubscription');
const { generateAccessToken } = require('../middleware/auth');

mongoose.connection.readyState = 1;

function makeQuery(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

const oid = () => new mongoose.Types.ObjectId().toString();
const guardianId = oid();
const coGuardianId = oid();
const minorChildId = oid();
const adultChildId = oid();
const unlinkedStudentId = oid();
const teacherProfileId = oid();
const teacherUserId = oid();
const defaultSessionId = oid();

const guardianUser = { _id: guardianId, id: guardianId, name: 'أبو زيد', role: 'guardian', isActive: true };
const coGuardianUser = { _id: coGuardianId, id: coGuardianId, name: 'أم زيد', role: 'guardian', isActive: true };

const minorChild = {
  _id: minorChildId, id: minorChildId, name: 'زيد الصغير',
  email: `child.${guardianId}.def456@family.wahywanamaa.local`,
  role: 'student', isActive: true, isManagedChild: true, managedByGuardian: guardianId,
  age: 8, gender: 'male', enrollmentSection: 'men_children', avatarPreset: 'star',
  currentLevel: 'beginner', preferredTrack: 'kids_foundation',
  childLoginCode: 'WN-KID-Z9X8C7', childPinHash: '', onboarding: { required: false, completed: true },
};
const adultChild = {
  _id: adultChildId, id: adultChildId, name: 'بلال البالغ',
  email: 'bilal@example.com',
  role: 'student', isActive: true, isManagedChild: false, managedByGuardian: null,
  age: 22, gender: 'male', enrollmentSection: 'men_children',
  onboarding: { required: false, completed: true },
};
const unlinkedStudent = {
  _id: unlinkedStudentId, id: unlinkedStudentId, name: 'طالب غير مرتبط',
  email: 'other@example.com', role: 'student', isActive: true, age: 10, gender: 'male',
  enrollmentSection: 'men_children',
};

const usersById = new Map([
  [guardianId, guardianUser],
  [coGuardianId, coGuardianUser],
  [minorChildId, minorChild],
  [adultChildId, adultChild],
  [unlinkedStudentId, unlinkedStudent],
]);

const stubs = [];
function patch(target, key, impl) {
  stubs.push({ target, key, original: target[key] });
  target[key] = impl;
}

let server = null;
let baseUrl = '';

async function reqJson(urlPath, user, { method = 'GET', body } = {}) {
  const token = generateAccessToken({ _id: user._id, id: user._id, role: user.role, name: user.name });
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json() };
}

before(async () => {
  const defaultSession = {
    _id: defaultSessionId,
    student: minorChildId,
    attendance: [{ student: minorChildId, status: 'confirmed' }],
    status: 'accepted',
    type: 'regular',
    scheduledAt: new Date(Date.now() + 10 * 60 * 1000),
    duration: 30,
    circle: null,
    teacher: {
      _id: teacherProfileId,
      personalInfo: { fullName: '', phone: '+201077777777' },
      media: { profilePhoto: '' },
      user: { _id: teacherUserId, name: '', phone: '+201077777777', avatar: '' },
    },
  };

  patch(User, 'findById', (id) => makeQuery(usersById.get(String(id)) || null));
  patch(User, 'findOne', (filter = {}) => makeQuery(filter._id ? (usersById.get(String(filter._id)) || null) : null));
  patch(User, 'find', (filter = {}) => makeQuery((filter._id?.$in || []).map((id) => usersById.get(String(id))).filter(Boolean)));
  patch(User, 'exists', async () => null);
  patch(User, 'findByIdAndUpdate', (id, update = {}) => {
    const existing = usersById.get(String(id));
    if (!existing) return makeQuery(null);
    Object.assign(existing, update.$set || {});
    return makeQuery(existing);
  });
  patch(Student, 'updateOne', () => Promise.resolve({ modifiedCount: 1 }));

  patch(Guardian, 'findOne', (filter = {}) => {
    const uid = String(filter.user || '');
    const wantedChild = filter['children.student'] ? String(filter['children.student']) : '';
    let doc = null;
    if (uid === guardianId) {
      doc = {
        _id: 'g-owner', user: guardianId, isActive: true,
        children: [
          { student: minorChildId, relationship: 'father', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true, approveEnrollments: true } },
          { student: adultChildId, relationship: 'father', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true, approveEnrollments: false } },
        ],
      };
    } else if (uid === coGuardianId) {
      doc = {
        _id: 'g-co', user: coGuardianId, isActive: true,
        children: [
          { student: minorChildId, relationship: 'mother', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true, approveEnrollments: true } },
        ],
      };
    }
    if (doc && wantedChild && !doc.children.some((c) => String(c.student) === wantedChild)) doc = null;
    return makeQuery(doc);
  });

  patch(Session, 'find', () => makeQuery([defaultSession]));
  patch(LiveSession, 'find', () => makeQuery([{ session: defaultSessionId, roomId: 'room_sprint2_loc' }]));
  patch(StudentSubscription, 'findOne', () => makeQuery(null));
  patch(StudentSubscription, 'findOneAndUpdate', (_filter, update = {}) => makeQuery({
    _id: oid(),
    student: minorChildId,
    ...(update.$set || {}),
  }));

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const { target, key, original } of stubs.reverse()) target[key] = original;
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('GET /api/guardian/upcoming-sessions returns localized default circle/teacher names with zero PII leak', async () => {
  const { status, json } = await reqJson('/api/guardian/upcoming-sessions', guardianUser);
  assert.equal(status, 200);
  const raw = JSON.stringify(json);
  assert.equal(raw.includes('teacherPhone'), false);
  assert.equal(raw.includes('+201077777777'), false);
  assert.equal(raw.includes('@family.wahywanamaa.local'), false);

  assert.equal(json.sessions.length, 1);
  const s = json.sessions[0];
  assert.equal(s.isDefaultCircleName, true);
  assert.deepEqual(s.circleNameLocalized, { ar: 'حلقة فردية', en: 'Private 1-on-1 Session' });
  assert.equal(s.teacher.isDefaultName, true);
  assert.deepEqual(s.teacher.nameLocalized, { ar: 'معلم الأكاديمية', en: 'Academy Tutor' });
});

test('POST /api/subscriptions/select as guardian allows linked minor and blocks unlinked or unapproved adult', async () => {
  const okRes = await reqJson('/api/subscriptions/select', guardianUser, {
    method: 'POST',
    body: { planKey: 'private', section: 'men_children', sessionCount: 8, studentId: minorChildId },
  });
  assert.ok([200, 201].includes(okRes.status));
  assert.equal(okRes.json.success, true);
  assert.equal(okRes.json.subscription.planKey, 'private');
  assert.equal(okRes.json.subscription.section, 'men_children');

  const unlinkedRes = await reqJson('/api/subscriptions/select', guardianUser, {
    method: 'POST',
    body: { planKey: 'private', section: 'men_children', sessionCount: 8, studentId: unlinkedStudentId },
  });
  assert.equal(unlinkedRes.status, 403);

  const adultRes = await reqJson('/api/subscriptions/select', guardianUser, {
    method: 'POST',
    body: { planKey: 'private', section: 'men_children', sessionCount: 8, studentId: adultChildId },
  });
  assert.equal(adultRes.status, 403);
});

test('PATCH child profile & POST kid-access PIN enforce owner RBAC and reject weak PINs', async () => {
  const patchOk = await reqJson(`/api/guardian/children/${minorChildId}`, guardianUser, {
    method: 'PATCH',
    body: { name: 'زيد الحافظ', age: 9, avatarPreset: 'rocket' },
  });
  assert.equal(patchOk.status, 200);
  assert.equal(patchOk.json.child.name, 'زيد الحافظ');
  assert.equal(patchOk.json.child.age, 9);
  assert.equal(patchOk.json.child.avatarPreset, 'rocket');

  const patchCoForbidden = await reqJson(`/api/guardian/children/${minorChildId}`, coGuardianUser, {
    method: 'PATCH',
    body: { name: 'تعديل غير مصرح' },
  });
  assert.equal(patchCoForbidden.status, 403);

  const weakPinRes = await reqJson(`/api/guardian/children/${minorChildId}/kid-access`, guardianUser, {
    method: 'POST',
    body: { pin: '1234', createQr: false },
  });
  assert.equal(weakPinRes.status, 400);
  assert.equal(weakPinRes.json.code, 'CHILD_PIN_WEAK');

  const strongPinRes = await reqJson(`/api/guardian/children/${minorChildId}/kid-access`, guardianUser, {
    method: 'POST',
    body: { pin: '4829', createQr: false },
  });
  assert.equal(strongPinRes.status, 200);
  assert.equal(strongPinRes.json.pinSet, true);
  assert.equal(strongPinRes.json.pin, '4829');
  assert.equal(strongPinRes.json.childLoginCode, 'WN-KID-Z9X8C7');

  const nonOwnerPinRes = await reqJson(`/api/guardian/children/${minorChildId}/kid-access`, coGuardianUser, {
    method: 'POST',
    body: { pin: '7391', createQr: false },
  });
  assert.equal(nonOwnerPinRes.status, 403);
});

test('savedTabletChildren.js strictly strips secrets and familySummaryShare.js respects viewGrades & privacy', async () => {
  const tabletMod = await import(pathToFileURL(path.resolve(__dirname, '../../src/utils/savedTabletChildren.js')).href);
  const clean = tabletMod.sanitizeTabletChildRecord({
    code: ' wn-kid-abc123 ',
    name: 'زيد',
    avatarPreset: 'ROCKET',
    pin: '4829',
    password: 'secret',
    token: 'jwt-abc',
    refreshToken: 'ref-xyz',
    email: 'child@family.wahywanamaa.local',
    qrToken: 'qr-secret',
  });
  assert.deepEqual(clean, { code: 'WN-KID-ABC123', name: 'زيد', avatarPreset: 'rocket' });
  assert.deepEqual(Object.keys(clean).sort(), ['avatarPreset', 'code', 'name']);
  assert.equal(tabletMod.sanitizeTabletChildRecord({ code: 'bad!' }), null);

  const mem = new Map();
  const mockStorage = { getItem: (k) => mem.get(k) || null, setItem: (k, v) => mem.set(k, v) };
  tabletMod.saveTabletChild({ code: 'WN-KID-1111', name: 'عمر', avatarPreset: 'star', pin: '9081' }, mockStorage);
  assert.equal(mem.get(tabletMod.SAVED_TABLET_CHILDREN_KEY).includes('9081'), false);
  assert.equal(tabletMod.removeSavedTabletChild('WN-KID-1111', mockStorage).length, 0);

  const shareMod = await import(pathToFileURL(path.resolve(__dirname, '../../src/utils/familySummaryShare.js')).href);
  const childPayload = {
    name: 'زيد الصغير',
    email: 'child.123@family.wahywanamaa.local',
    phone: '+201000000000',
    childLoginCode: 'WN-KID-Z9X8C7',
    pin: '4829',
    avatarPreset: 'rocket',
    currentLevel: 'beginner',
    attendance: { rate: 95 },
    latestEvaluation: { memorizationScore: 9, tajweedScore: 8 },
    pendingHomework: 1,
  };

  const withGrades = shareMod.buildFamilyWeeklySummaryText({
    child: { ...childPayload, permissions: { viewGrades: true, viewAttendance: true, viewProgress: true } },
    locale: 'en',
  });
  assert.ok(withGrades.includes('9/10'));
  assert.ok(withGrades.includes('95%'));
  assert.equal(withGrades.includes('@family.wahywanamaa.local'), false);
  assert.equal(withGrades.includes('WN-KID-Z9X8C7'), false);
  assert.equal(withGrades.includes('4829'), false);
  assert.equal(withGrades.includes('+201000000000'), false);

  const withoutGrades = shareMod.buildFamilyWeeklySummaryText({
    child: { ...childPayload, permissions: { viewGrades: false, viewAttendance: true, viewProgress: true } },
    locale: 'ar',
  });
  assert.equal(withoutGrades.includes('9/10'), false);
  assert.equal(withoutGrades.includes('8/10'), false);
  assert.ok(withoutGrades.includes('95%'));

  const displayMod = await import(pathToFileURL(path.resolve(__dirname, '../../src/utils/childDisplay.js')).href);
  assert.equal(displayMod.formatLocalizedCircleName({ circleName: 'حصة تجريبية مجانية' }, false), 'Free Trial Lesson');
  assert.equal(displayMod.formatLocalizedCircleName({ circleName: 'حلقة فردية', circleNameLocalized: { ar: 'حلقة فردية', en: 'Private 1-on-1 Session' } }, false), 'Private 1-on-1 Session');
  assert.equal(displayMod.formatLocalizedTeacherName({ teacher: { name: 'معلم الأكاديمية' } }, false), 'Academy Tutor');
  assert.equal(displayMod.formatLocalizedTeacherName({ teacher: { name: 'معلم الحلقة' } }, true), 'معلم الحلقة');
});
