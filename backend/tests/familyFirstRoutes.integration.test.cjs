'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';

const mongoose = require('mongoose');

// Compile the app (and every model) first, then simulate a live DB connection.
const app = require('../app');
const User = require('../models/User');
const Student = require('../models/Student');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const StudentSubscription = require('../models/StudentSubscription');
const { generateAccessToken } = require('../middleware/auth');
const {
  hashPin,
  hashQrToken,
} = require('../services/managedChildren');
const liveRouter = require('../routes/live');

mongoose.connection.readyState = 1;

const HIDDEN_USER_FIELDS = [
  'childLoginCode',
  'childPinHash',
  'childPinFailedAttempts',
  'childPinLockUntil',
  'childQrTokenHash',
  'childQrTokenExpires',
];

function projectHiddenUserFields(value, selectedSpec = '') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const isUserLike = Object.prototype.hasOwnProperty.call(value, 'isManagedChild')
    || Object.prototype.hasOwnProperty.call(value, 'childLoginCode')
    || Object.prototype.hasOwnProperty.call(value, 'childPinHash');
  if (!isUserLike) return value;
  const spec = String(selectedSpec || '');
  const clone = { ...value };
  for (const field of HIDDEN_USER_FIELDS) {
    if (!spec.includes(`+${field}`)) {
      delete clone[field];
    }
  }
  return clone;
}

function makeQuery(value) {
  let selectedSpec = '';
  const resolveProjected = () => projectHiddenUserFields(value, selectedSpec);
  const q = {
    select(spec) {
      selectedSpec = `${selectedSpec} ${String(spec || '')}`;
      return q;
    },
    populate() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(resolveProjected()); },
    then(resolve, reject) { return Promise.resolve(resolveProjected()).then(resolve, reject); },
    catch(reject) { return Promise.resolve(resolveProjected()).catch(reject); },
  };
  return q;
}

const guardianUser = {
  _id: 'guardian-a',
  id: 'guardian-a',
  name: 'أم عمر',
  role: 'guardian',
  isActive: true,
  phone: '01000000001',
  whatsappPhone: '01000000001',
  email: 'parent@example.com',
};

const otherGuardianUser = {
  _id: 'guardian-b',
  id: 'guardian-b',
  name: 'ولي أمر آخر',
  role: 'guardian',
  isActive: true,
  phone: '01000000002',
};

const childObjectId = new mongoose.Types.ObjectId().toString();
const adultObjectId = new mongoose.Types.ObjectId().toString();

let childPinHash = '';
let child = null;

const usersById = new Map([
  [guardianUser._id, guardianUser],
  [otherGuardianUser._id, otherGuardianUser],
]);

const stubs = [];
function patch(target, key, impl) {
  stubs.push({ target, key, original: target[key] });
  target[key] = impl;
}

let baseUrl = '';
let server = null;

before(async () => {
  childPinHash = await hashPin('7391');
  child = {
    _id: childObjectId,
    id: childObjectId,
    name: 'عمر',
    role: 'student',
    isActive: true,
    isManagedChild: true,
    managedByGuardian: guardianUser._id,
    guardian: guardianUser._id,
    age: 6,
    gender: 'male',
    currentLevel: 'beginner',
    preferredTrack: 'kids_foundation',
    childLoginCode: 'WN-KID-ABC234',
    childPinHash,
    childPinFailedAttempts: 0,
    childPinLockUntil: null,
    childQrTokenHash: hashQrToken('qr-token-for-test'),
    childQrTokenExpires: new Date(Date.now() + 5 * 60 * 1000),
  };
  usersById.set(child._id, child);

  // Auth middleware resolves the live session from User.findById.
  patch(User, 'findById', (id) => makeQuery(usersById.get(String(id)) || null));

  // Guardian lookups used by every guardian route and the live resolver.
  patch(Guardian, 'findOne', (filter = {}) => {
    const wantedUser = String(filter.user || '');
    const wantsChild = filter['children.student'] ? String(filter['children.student']) : '';
    const activeOnly = filter.isActive === true;
    let result = null;
    if (wantedUser === guardianUser._id) {
      result = {
        _id: 'g-a',
        user: guardianUser._id,
        isActive: true,
        children: [
          { student: child._id, relationship: 'mother', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true } },
          { student: adultObjectId, relationship: 'mother', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true } },
        ],
      };
    } else if (wantedUser === otherGuardianUser._id) {
      result = { _id: 'g-b', user: otherGuardianUser._id, isActive: true, children: [] };
    }
    if (result && wantsChild) {
      const linked = result.children.some((entry) => String(entry.student) === wantsChild);
      if (!linked) result = null;
    }
    if (result && activeOnly && result.isActive !== true) result = null;
    return makeQuery(result);
  });
  patch(Guardian, 'exists', async (filter = {}) => {
    if (String(filter.user) !== guardianUser._id) return null;
    const wanted = String(filter['children.student'] || '');
    return wanted && wanted === child._id ? { _id: 'g-a' } : null;
  });
  patch(Guardian, 'updateOne', async () => ({ acknowledged: true }));

  // Child creation pipeline.
  patch(User, 'exists', async () => null);
  patch(User, 'create', async (payload) => ({
    _id: 'child-new',
    ...payload,
    toObject() { return { ...this }; },
  }));
  patch(User, 'updateOne', async (filter = {}, update = {}) => {
    if (filter._id) {
      const target = usersById.get(String(filter._id));
      if (target) {
        if (update.$inc) {
          for (const [key, delta] of Object.entries(update.$inc)) {
            target[key] = Number(target[key] || 0) + Number(delta || 0);
          }
        }
        if (update.$unset) {
          for (const key of Object.keys(update.$unset)) {
            delete target[key];
          }
        }
        if (update.$set) {
          for (const [key, value] of Object.entries(update.$set)) {
            if (!key.includes('.')) target[key] = value;
          }
        }
      }
    }
    return { acknowledged: true };
  });
  patch(User, 'findByIdAndUpdate', (id, update) => {
    const target = usersById.get(String(id)) || child;
    if (update.$inc?.childPinFailedAttempts) {
      target.childPinFailedAttempts = Number(target.childPinFailedAttempts || 0) + 1;
    }
    if (update.$set) Object.assign(target, update.$set);
    if (update.$set?.childPinFailedAttempts === 0) target.childPinFailedAttempts = 0;
    return makeQuery(target);
  });
  patch(User, 'findOne', (filter = {}) => {
    if (filter.childQrTokenHash) {
      const candidate = child;
      if (candidate.childQrTokenHash !== filter.childQrTokenHash) return makeQuery(null);
      if (new Date(candidate.childQrTokenExpires).getTime() <= Date.now()) return makeQuery(null);
      return makeQuery({ ...candidate });
    }
    if (filter.childLoginCode) {
      if (String(filter.childLoginCode).toUpperCase() !== child.childLoginCode) return makeQuery(null);
      return makeQuery(child);
    }
    return makeQuery(usersById.get(String(filter._id)) || null);
  });

  // Adult independent student used by the live-participation gate.
  usersById.set(adultObjectId, {
    _id: adultObjectId,
    id: adultObjectId,
    name: 'طالب بالغ',
    role: 'student',
    isActive: true,
    age: 21,
    isManagedChild: false,
  });

  patch(Student, 'create', async () => ({ _id: 'student-profile-new' }));

  // Session membership for live verification.
  const session = {
    _id: 'session-1',
    student: child._id,
    attendance: [],
    status: 'accepted',
    scheduledAt: new Date(),
    duration: 60,
    type: 'regular',
  };
  patch(Session, 'findById', () => makeQuery(session));
  patch(StudentSubscription, 'find', (filter = {}) => {
    if (String(filter.student) === child._id) {
      return makeQuery([{
        _id: 'sub-child-1',
        student: child._id,
        planKey: 'individual_30',
        section: 'men_children',
        sessionCount: 8,
        sessionsUsed: 6,
        sessionsRemaining: 2,
        status: 'active',
        currency: 'EGP',
        pricePerSessionMinor: 7500,
        totalAmountMinor: 60000,
      }]);
    }
    return makeQuery([]);
  });

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const { target, key, original } of stubs.reverse()) {
    target[key] = original;
  }
  if (server) await new Promise((resolve) => server.close(resolve));
});

function guardianToken(user = guardianUser) {
  return generateAccessToken({ _id: user._id, id: user._id, role: user.role, name: user.name });
}

async function call(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
}

test('guardian creates a managed child without email or phone for the child', async () => {
  const res = await call('/api/guardian/children', {
    method: 'POST',
    token: guardianToken(),
    body: { name: 'سلمى', age: 9, gender: 'female' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.child.name, 'سلمى');
  assert.equal(res.body.child.hasRealEmail, false);
  assert.equal(res.body.child.email, undefined);
  assert.equal(res.body.child.enrollmentSection, 'ladies');
});

test('a guardian cannot modify a child that belongs to another guardian (IDOR)', async () => {
  const res = await call(`/api/guardian/children/${child._id}`, {
    method: 'PATCH',
    token: guardianToken(otherGuardianUser),
    body: { name: 'محاولة اختراق' },
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'CHILD_NOT_LINKED');
});

test('a guardian cannot mint kid access for another guardian child (IDOR)', async () => {
  const res = await call(`/api/guardian/children/${child._id}/kid-access`, {
    method: 'POST',
    token: guardianToken(otherGuardianUser),
    body: { createQr: true },
  });
  assert.equal(res.status, 403);
});

test('a guardian cannot book a trial for another guardian child (IDOR)', async () => {
  const res = await call(`/api/guardian/children/${child._id}/trial`, {
    method: 'POST',
    token: guardianToken(otherGuardianUser),
    body: {},
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'CHILD_NOT_LINKED');
});

test('weak child PINs are rejected before hashing', async () => {
  const res = await call(`/api/guardian/children/${child._id}/kid-access`, {
    method: 'POST',
    token: guardianToken(),
    body: { pin: '1234' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'CHILD_PIN_WEAK');
});

test('child login rejects code+PIN without leaking whether the code exists', async () => {
  const wrongCode = await call('/api/auth/child-login', {
    method: 'POST',
    body: { childLoginCode: 'WN-KID-ZZZ999', pin: '7391' },
  });
  const wrongPin = await call('/api/auth/child-login', {
    method: 'POST',
    body: { childLoginCode: child.childLoginCode, pin: '8642' },
  });
  assert.equal(wrongCode.status, 401);
  assert.equal(wrongPin.status, 401);
  assert.equal(wrongCode.body.code, 'CHILD_LOGIN_INVALID');
  assert.equal(wrongPin.body.code, 'CHILD_LOGIN_INVALID');
});

test('child login locks the PIN after five failed attempts', async () => {
  child.childPinFailedAttempts = 0;
  child.childPinLockUntil = null;
  let last;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    last = await call('/api/auth/child-login', {
      method: 'POST',
      body: { childLoginCode: child.childLoginCode, pin: '8642' },
    });
  }
  assert.equal(last.status, 423);
  assert.equal(last.body.code, 'CHILD_PIN_LOCKED');
});

test('child login unlocks only after the guardian resets the PIN', async () => {
  child.childPinLockUntil = new Date(Date.now() + 15 * 60 * 1000);
  const locked = await call('/api/auth/child-login', {
    method: 'POST',
    body: { childLoginCode: child.childLoginCode, pin: '7391' },
  });
  assert.equal(locked.status, 423);
  assert.equal(locked.body.code, 'CHILD_PIN_LOCKED');
});

test('child login succeeds with the correct PIN and never returns a synthetic email', async () => {
  child.childPinFailedAttempts = 0;
  child.childPinLockUntil = null;
  const res = await call('/api/auth/child-login', {
    method: 'POST',
    body: { childLoginCode: child.childLoginCode, pin: '7391' },
  });
  assert.equal(res.status, 200);
  assert.ok(res.body.accessToken);
  assert.equal(res.body.user.email, undefined);
  assert.equal(res.body.user.role, 'student');
  assert.equal(res.body.user.isManagedChild, true);
  assert.equal(res.body.user.hasRealEmail, false);
});

test('one-time QR token logs the child in without the PIN', async () => {
  const res = await call('/api/auth/child-login', {
    method: 'POST',
    body: { qrToken: 'qr-token-for-test' },
  });
  assert.equal(res.status, 200);
  assert.ok(res.body.accessToken);
  assert.equal(res.body.user.email, undefined);
});

test('live child-participant mode refuses adult independent students', async () => {
  const { __resolveGuardianChildParticipantForTests: resolve } = liveRouter;
  const result = await resolve(
    { id: guardianUser._id, role: 'guardian' },
    adultObjectId,
    { student: adultObjectId, attendance: [], status: 'accepted' },
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'CHILD_PARTICIPANT_ADULT_NOT_ALLOWED');
});

test('live child-participant mode allows a linked minor in their own lesson', async () => {
  const { __resolveGuardianChildParticipantForTests: resolve } = liveRouter;
  const result = await resolve(
    { id: guardianUser._id, role: 'guardian' },
    child._id,
    { student: child._id, attendance: [], status: 'accepted' },
  );
  assert.equal(result.ok, true);
  assert.equal(String(result.child._id), child._id);
});

test('live child-participant mode refuses a guardian acting for an unlinked minor', async () => {
  const { __resolveGuardianChildParticipantForTests: resolve } = liveRouter;
  const result = await resolve(
    { id: otherGuardianUser._id, role: 'guardian' },
    child._id,
    { student: child._id, attendance: [], status: 'accepted' },
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'CHILD_NOT_LINKED');
});

test('validation errors return structured field details for invalid child input', async () => {
  const res = await call('/api/guardian/children', {
    method: 'POST',
    token: guardianToken(),
    body: { name: 'س', age: 2, gender: 'female' },
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'CHILD_PROFILE_INVALID');
  assert.ok(res.body.details?.name);
  assert.ok(res.body.details?.age);
});

test('generating a QR code preserves the existing childLoginCode and custom PIN under select:false', async () => {
  const originalCode = child.childLoginCode;
  const originalPinHash = child.childPinHash;

  const qrRes = await call(`/api/guardian/children/${child._id}/kid-access`, {
    method: 'POST',
    token: guardianToken(),
    body: { createQr: true, rotateCode: false, locale: 'ar', baseUrl: 'https://wahy.example' },
  });
  assert.equal(qrRes.status, 200);
  assert.equal(qrRes.body.childLoginCode, originalCode);
  assert.equal(qrRes.body.pin, null);
  assert.equal(qrRes.body.pinSet, true);
  assert.equal(child.childPinHash, originalPinHash);
  assert.match(String(qrRes.body.qrLoginPath || ''), /\/ar\/login\?child=WN-KID-ABC234&qr=/);

  const patchRes = await call(`/api/guardian/children/${child._id}`, {
    method: 'PATCH',
    token: guardianToken(),
    body: { avatarPreset: 'rocket' },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.child.avatarPreset, 'rocket');
  assert.equal(patchRes.body.child.hasKidAccess, true);
  assert.equal(patchRes.body.child.childLoginCode, originalCode);
});

test('guardian can fetch linked child subscriptions for renewal & section matching, while unlinked guardian gets 403', async () => {
  const okRes = await call(`/api/subscriptions/me?studentId=${child._id}`, {
    method: 'GET',
    token: guardianToken(),
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.targetStudent?.id, child._id);
  assert.equal(okRes.body.subscriptions?.length, 1);
  assert.equal(okRes.body.subscriptions[0]._id, 'sub-child-1');

  const forbiddenRes = await call(`/api/subscriptions/me?studentId=${child._id}`, {
    method: 'GET',
    token: guardianToken(otherGuardianUser),
  });
  assert.equal(forbiddenRes.status, 403);
});

test('revoking kid access invalidates refreshTokenVersion and sessionsRevokedAt immediately', async () => {
  const beforeVersion = Number(child.refreshTokenVersion || 0);
  const res = await call(`/api/guardian/children/${child._id}/kid-access`, {
    method: 'DELETE',
    token: guardianToken(),
  });
  assert.equal(res.status, 200);
  assert.equal(res.body.revoked, true);
  assert.equal(Number(child.refreshTokenVersion || 0), beforeVersion + 1);
  assert.ok(child.sessionsRevokedAt instanceof Date);
  assert.equal(child.childLoginCode, undefined);
});
