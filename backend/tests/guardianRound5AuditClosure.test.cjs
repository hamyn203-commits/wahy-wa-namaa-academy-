'use strict';

/**
 * Round 5 Behavioral Audit Closure Suite
 *
 * Enforces real Mongoose `select: false` schema projection behavior on `User.schema`
 * so missing `.select('+childPinFailedAttempts')` or `.select('+childLoginCode +childPinHash')`
 * regressions fail loudly instead of passing behind naive plain-object mocks.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const User = require('../models/User');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const TeacherTask = require('../models/TeacherTask');
const TrialRequest = require('../models/TrialRequest');
const StudentSubscription = require('../models/StudentSubscription');
const Notification = require('../models/Notification');

const authRouter = require('../routes/auth');
const guardianRouter = require('../routes/guardian');
const guardiansRouter = require('../routes/guardians');
const { generateAccessToken } = require('../middleware/auth');
const {
  hashPin,
  issueKidAccess,
  isMinorStudent,
  graduateAdultManagedChildren,
} = require('../services/managedChildren');
const { canAccessStudentExport } = require('../services/minorDataExport');
const { createGuardianInvitation } = require('../services/guardianInvitations');
const GuardianInvitation = require('../models/GuardianInvitation');

const oid = () => new mongoose.Types.ObjectId();

/**
 * Real Mongoose Schema `select: false` projector.
 * Reads `Model.schema.paths` directly and drops any `select: false` field unless
 * explicitly requested with `+fieldName` in `.select(...)`.
 */
function projectWithSchema(Model, rawDoc, selectExpr = '') {
  if (!rawDoc) return null;
  const hidden = new Set();
  for (const [pathName, schemaType] of Object.entries(Model.schema.paths)) {
    if (schemaType?.options?.select === false) hidden.add(pathName);
  }
  const plusFields = new Set();
  for (const tok of String(selectExpr || '').trim().split(/\s+/).filter(Boolean)) {
    if (tok.startsWith('+')) plusFields.add(tok.slice(1));
  }
  const copy = {};
  for (const [k, v] of Object.entries(rawDoc)) {
    if (hidden.has(k) && !plusFields.has(k)) continue;
    copy[k] = v;
  }
  return copy;
}

function makeQuery(Model, resolver) {
  let selectExpr = '';
  const query = {
    select(expr) {
      selectExpr = selectExpr ? `${selectExpr} ${expr}` : String(expr || '');
      return query;
    },
    populate() { return query; },
    sort() { return query; },
    limit() { return query; },
    lean() { return query; },
    setOptions() { return query; },
    then(onFulfilled, onRejected) {
      return Promise.resolve()
        .then(() => resolver(selectExpr))
        .then((res) => {
          if (!Model) return res;
          if (Array.isArray(res)) return res.map((item) => projectWithSchema(Model, item, selectExpr));
          return projectWithSchema(Model, res, selectExpr);
        })
        .then(onFulfilled, onRejected);
    },
    catch(onRejected) {
      return query.then(undefined, onRejected);
    },
  };
  return query;
}

function createPatcher() {
  const originals = [];
  return {
    patch(target, key, value) {
      originals.push([target, key, Object.getOwnPropertyDescriptor(target, key)]);
      Object.defineProperty(target, key, { value, configurable: true, writable: true });
    },
    restore() {
      while (originals.length > 0) {
        const [target, key, desc] = originals.pop();
        if (desc) Object.defineProperty(target, key, desc);
        else delete target[key];
      }
    },
  };
}

async function withServer(fn) {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/guardian', guardianRouter);
  app.use('/api/guardians', guardiansRouter);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function req(method, path, { token = '', body } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, json, text };
  }

  try {
    await fn(req);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function forceDbConnected(p) {
  p.patch(mongoose.connection, 'readyState', 1);
}

test('P0-1 (Strict select:false): PIN locks with 423 after 5 failed attempts and blocks 6th valid PIN', async () => {
  assert.equal(User.schema.path('childPinFailedAttempts').options.select, false);
  const p = createPatcher();
  forceDbConnected(p);

  const guardianId = oid();
  const childId = oid();
  const validPinHash = await hashPin('7391');
  const childStore = {
    _id: childId,
    name: 'عمر',
    role: 'student',
    age: 8,
    isActive: true,
    isManagedChild: true,
    managedByGuardian: guardianId,
    childLoginCode: 'WN-KID-LOCK55',
    childPinHash: validPinHash,
    childPinFailedAttempts: 0,
    childPinLockUntil: null,
    refreshTokenVersion: 0,
  };

  p.patch(User, 'findOne', (filter) => makeQuery(User, () => {
    if (filter?.childLoginCode === childStore.childLoginCode) return { ...childStore };
    return null;
  }));
  p.patch(User, 'findByIdAndUpdate', (id, update) => makeQuery(User, () => {
    if (String(id) !== String(childId)) return null;
    if (update?.$inc?.childPinFailedAttempts) {
      childStore.childPinFailedAttempts += update.$inc.childPinFailedAttempts;
    }
    if (update?.$set) {
      Object.assign(childStore, update.$set);
    }
    return { ...childStore };
  }));
  p.patch(User, 'updateOne', async (filter, update) => {
    if (String(filter?._id) === String(childId) && update?.$set) {
      Object.assign(childStore, update.$set);
    }
    return { modifiedCount: 1 };
  });
  p.patch(Guardian, 'findOne', () => makeQuery(null, () => ({ _id: oid(), user: guardianId, isActive: true })));

  try {
    await withServer(async (req) => {
      for (let i = 1; i <= 4; i += 1) {
        const res = await req('POST', '/api/auth/child-login', {
          body: { childLoginCode: 'WN-KID-LOCK55', pin: '1111' },
        });
        assert.equal(res.status, 401, `Attempt ${i} should return 401`);
      }

      const fifth = await req('POST', '/api/auth/child-login', {
        body: { childLoginCode: 'WN-KID-LOCK55', pin: '1111' },
      });
      assert.equal(fifth.status, 423, '5th failed PIN attempt must lock with HTTP 423');
      assert.equal(fifth.json.code, 'CHILD_PIN_LOCKED');
      assert.ok(childStore.childPinLockUntil instanceof Date, 'childPinLockUntil must be persisted');

      const sixthWithValidPin = await req('POST', '/api/auth/child-login', {
        body: { childLoginCode: 'WN-KID-LOCK55', pin: '7391' },
      });
      assert.equal(sixthWithValidPin.status, 423, '6th attempt with valid PIN must remain locked');
    });
  } finally {
    p.restore();
  }
});

test('P0-2 (Strict select:false): issueKidAccess preserves existing code and PIN when rotateCode=false and pin omitted', async () => {
  assert.equal(User.schema.path('childLoginCode').options.select, false);
  assert.equal(User.schema.path('childPinHash').options.select, false);

  const p = createPatcher();
  forceDbConnected(p);

  const guardianId = oid();
  const childId = oid();
  const originalPinHash = await hashPin('7391');
  const childStore = {
    _id: childId,
    name: 'أنس',
    role: 'student',
    age: 7,
    email: `child-${childId}@family.wahywanamaa.local`,
    isActive: true,
    isManagedChild: true,
    managedByGuardian: guardianId,
    childLoginCode: 'WN-KID-KEEP99',
    childPinHash: originalPinHash,
    childPinFailedAttempts: 0,
    childPinLockUntil: null,
  };

  p.patch(Guardian, 'findOne', () => makeQuery(null, () => ({
    _id: oid(),
    user: guardianId,
    isActive: true,
    children: [{ student: childId, relationship: 'father' }],
  })));
  p.patch(User, 'findOne', (filter) => makeQuery(User, () => {
    if (String(filter?._id) === String(childId)) return { ...childStore };
    return null;
  }));
  p.patch(User, 'findByIdAndUpdate', (id, update) => makeQuery(User, () => {
    if (String(id) !== String(childId)) return null;
    if (update?.$set) Object.assign(childStore, update.$set);
    return { ...childStore };
  }));

  try {
    const result = await issueKidAccess({
      guardianUserId: guardianId,
      studentId: childId,
      rotateCode: false,
      createQr: true,
      baseUrl: 'https://wahywanamaa.com',
      locale: 'ar',
    });

    assert.equal(result.childLoginCode, 'WN-KID-KEEP99', 'Login code must NOT rotate silently');
    assert.equal(result.pin, null, 'Existing PIN must NOT be silently overwritten');
    assert.equal(childStore.childPinHash, originalPinHash, 'Stored PIN hash must stay untouched');
    assert.ok(result.qrToken, 'QR token should still be issued');
  } finally {
    p.restore();
  }
});

test('P0-3: Age-18 graduation blocks adult impersonation even if isManagedChild=true and transitions account cleanly', async () => {
  assert.equal(isMinorStudent({ isManagedChild: true, age: 18 }), false);
  assert.equal(isMinorStudent({ isManagedChild: true, age: 12 }), true);
  assert.equal(isMinorStudent({ isManagedChild: false, age: 19 }), false);

  const p = createPatcher();
  forceDbConnected(p);

  const guardianId = oid();
  const childId = oid();
  const adultManaged = {
    _id: childId,
    name: 'خالد',
    role: 'student',
    age: 18,
    email: `child-${childId}@family.wahywanamaa.local`,
    isActive: true,
    isManagedChild: true,
    managedByGuardian: guardianId,
    childLoginCode: 'WN-KID-OLD18X',
    childPinHash: await hashPin('8426'),
    refreshTokenVersion: 0,
    createdAt: new Date(),
  };

  let lastUpdateOp = null;
  const sentNotifications = [];
  p.patch(User, 'findOne', (filter) => makeQuery(User, () => {
    if (filter?.childLoginCode === adultManaged.childLoginCode || String(filter?._id) === String(childId)) {
      return { ...adultManaged };
    }
    return null;
  }));
  p.patch(User, 'find', () => makeQuery(User, () => [{ ...adultManaged }]));
  p.patch(User, 'findById', (id) => makeQuery(User, () => {
    if (String(id) === String(guardianId)) return { _id: guardianId, role: 'guardian', isActive: true, refreshTokenVersion: 0 };
    if (String(id) === String(childId)) return { ...adultManaged };
    return null;
  }));
  p.patch(User, 'updateOne', async (_filter, update) => {
    lastUpdateOp = update;
    return { modifiedCount: 1 };
  });
  p.patch(Guardian, 'findOne', () => makeQuery(null, () => ({
    _id: oid(),
    user: guardianId,
    isActive: true,
    children: [{ student: childId }],
  })));
  p.patch(Notification, 'createAndSend', async (uid, payload) => {
    sentNotifications.push({ uid: String(uid), payload });
    return { _id: oid() };
  });

  const guardianToken = generateAccessToken({ _id: guardianId, role: 'guardian', refreshTokenVersion: 0 });

  try {
    await withServer(async (req) => {
      // Child login blocked for 18-year-old
      const loginRes = await req('POST', '/api/auth/child-login', {
        body: { childLoginCode: 'WN-KID-OLD18X', pin: '8426' },
      });
      assert.equal(loginRes.status, 403);
      assert.equal(loginRes.json.code, 'CHILD_GRADUATED_TO_ADULT');

      // Trial proxy blocked for 18-year-old even though isManagedChild=true
      const trialRes = await req('POST', `/api/guardian/children/${childId}/trial`, {
        token: guardianToken,
        body: { preferredTimeSlot: 'evening' },
      });
      assert.equal(trialRes.status, 403);
      assert.equal(trialRes.json.code, 'CHILD_TRIAL_ADULT_NOT_ALLOWED');
    });

    // Graduation sweep clears isManagedChild, unsets managedByGuardian & credentials, and notifies both
    const sweep = await graduateAdultManagedChildren();
    assert.equal(sweep.graduatedCount, 1);
    assert.equal(lastUpdateOp?.$set?.isManagedChild, false);
    assert.equal(lastUpdateOp?.$unset?.managedByGuardian, 1);
    assert.equal(lastUpdateOp?.$unset?.childLoginCode, 1);
    assert.equal(lastUpdateOp?.$unset?.childPinHash, 1);
    assert.equal(lastUpdateOp?.$inc?.refreshTokenVersion, 1);
    assert.ok(lastUpdateOp?.$set?.['privacyConsent.graduatedToAdultAt'] instanceof Date);
    assert.equal(sentNotifications.length, 2, 'Both guardian and student should be notified upon graduation');
  } finally {
    p.restore();
  }
});

test('P1-1: Managed child cannot self-edit name/phone/bio on PATCH /me or call PATCH /onboarding', async () => {
  const p = createPatcher();
  forceDbConnected(p);

  const childId = oid();
  const childDoc = {
    _id: childId,
    name: 'سارة',
    role: 'student',
    age: 6,
    isActive: true,
    isManagedChild: true,
    onboarding: { completed: true },
    refreshTokenVersion: 0,
    preferences: { theme: 'light' },
  };

  p.patch(User, 'findById', (id) => makeQuery(User, () => (String(id) === String(childId) ? { ...childDoc } : null)));
  p.patch(User, 'findByIdAndUpdate', (_id, update) => makeQuery(User, () => ({ ...childDoc, ...(update?.$set || {}) })));

  const childToken = generateAccessToken({ _id: childId, role: 'student', refreshTokenVersion: 0 });

  try {
    await withServer(async (req) => {
      const editName = await req('PATCH', '/api/auth/me', {
        token: childToken,
        body: { name: 'اسم عشوائي' },
      });
      assert.equal(editName.status, 403);
      assert.equal(editName.json.code, 'MANAGED_CHILD_PROFILE_LOCKED');

      const editPhone = await req('PATCH', '/api/auth/me', {
        token: childToken,
        body: { phone: '+201099999999' },
      });
      assert.equal(editPhone.status, 403);
      assert.equal(editPhone.json.code, 'MANAGED_CHILD_PROFILE_LOCKED');

      const editTheme = await req('PATCH', '/api/auth/me', {
        token: childToken,
        body: { preferences: { theme: 'dark' } },
      });
      assert.equal(editTheme.status, 200, 'Safe UI preference updates remain permitted');

      const editOnboarding = await req('PATCH', '/api/auth/onboarding', {
        token: childToken,
        body: { guardianContact: { name: 'Fake', phone: '+201011111111', relationship: 'other' } },
      });
      assert.equal(editOnboarding.status, 403);
      assert.equal(editOnboarding.json.code, 'MANAGED_CHILD_PROFILE_LOCKED');
    });
  } finally {
    p.restore();
  }
});

test('P1-2: canAccessStudentExport respects adult age (18+) and revoked permissions', async () => {
  const p = createPatcher();
  forceDbConnected(p);

  const guardianId = oid();
  const adultStudentId = oid();
  const minorStudentId = oid();

  let currentPerms = { viewProgress: true, viewGrades: false, viewAttendance: true };
  let currentStudent = { _id: adultStudentId, age: 21, isManagedChild: false };

  p.patch(Guardian, 'findOne', () => makeQuery(null, () => ({
    _id: oid(),
    user: guardianId,
    isActive: true,
    children: [{ student: currentStudent._id, permissions: currentPerms }],
  })));
  p.patch(User, 'findById', () => makeQuery(User, () => currentStudent));

  try {
    // Adult (21) with viewGrades=false -> DENIED
    assert.equal(
      await canAccessStudentExport({ user: { id: guardianId, role: 'guardian' }, studentId: adultStudentId }),
      false,
      'Guardian must not export adult record when permissions are restricted',
    );

    // Adult (21) with all three permissions -> ALLOWED
    currentPerms = { viewProgress: true, viewGrades: true, viewAttendance: true };
    assert.equal(
      await canAccessStudentExport({ user: { id: guardianId, role: 'guardian' }, studentId: adultStudentId }),
      true,
    );

    // Minor (10) linked to non-owner guardian with ALL permissions revoked -> DENIED
    currentStudent = { _id: minorStudentId, age: 10, isManagedChild: true, managedByGuardian: oid() };
    currentPerms = { viewProgress: false, viewGrades: false, viewAttendance: false, approveEnrollments: false };
    assert.equal(
      await canAccessStudentExport({ user: { id: guardianId, role: 'guardian' }, studentId: minorStudentId }),
      false,
    );

    // Minor (10) owned by guardian -> ALLOWED
    currentStudent = { _id: minorStudentId, age: 10, isManagedChild: true, managedByGuardian: guardianId };
    assert.equal(
      await canAccessStudentExport({ user: { id: guardianId, role: 'guardian' }, studentId: minorStudentId }),
      true,
    );
  } finally {
    p.restore();
  }
});

test('P1-3: GET /api/guardians/my-children never leaks synthetic email and DELETE /remove-child clears managedByGuardian', async () => {
  const p = createPatcher();
  forceDbConnected(p);

  const guardianId = oid();
  const childId = oid();
  let detachUpdate = null;

  p.patch(User, 'findById', (id) => makeQuery(User, () => (
    String(id) === String(guardianId)
      ? { _id: guardianId, role: 'guardian', isActive: true, refreshTokenVersion: 0 }
      : null
  )));
  p.patch(User, 'findByIdAndUpdate', () => makeQuery(User, () => ({ _id: guardianId })));
  p.patch(User, 'find', () => makeQuery(User, () => []));
  p.patch(User, 'updateOne', async (filter, update) => {
    if (filter?.managedByGuardian) detachUpdate = update;
    return { modifiedCount: 1 };
  });
  p.patch(Guardian, 'findOne', (filter) => makeQuery(null, () => {
    if (filter?.user?.$ne) return null;
    return {
      _id: oid(),
      user: guardianId,
      isActive: true,
      children: [{
        student: {
          _id: childId,
          name: 'بلال',
          email: `child-${childId}@family.wahywanamaa.local`,
          avatar: '',
        },
        permissions: { viewProgress: true, viewGrades: true, viewAttendance: true },
      }],
      async removeChild() { return this; },
    };
  }));

  const token = generateAccessToken({ _id: guardianId, role: 'guardian', refreshTokenVersion: 0 });

  try {
    await withServer(async (req) => {
      const listRes = await req('GET', '/api/guardians/my-children', { token });
      assert.equal(listRes.status, 200);
      assert.ok(!listRes.text.includes('family.wahywanamaa.local'), 'Synthetic email must never leak');
      assert.equal(listRes.json[0].student.email, undefined);
      assert.equal(listRes.json[0].student.hasRealEmail, false);

      const delRes = await req('DELETE', `/api/guardians/remove-child/${childId}`, { token });
      assert.equal(delRes.status, 200);
      assert.equal(detachUpdate?.$unset?.managedByGuardian, 1, 'remove-child must unset managedByGuardian');
      assert.equal(detachUpdate?.$unset?.childLoginCode, 1, 'remove-child must revoke childLoginCode');
      assert.equal(detachUpdate?.$unset?.childPinHash, 1, 'remove-child must revoke childPinHash');
    });
  } finally {
    p.restore();
  }
});

test('P2: family-overview hides hasKidAccess from co-guardian, fixes attentionCount, and omits unused circle filter', async () => {
  const p = createPatcher();
  forceDbConnected(p);

  const ownerGuardianId = oid();
  const coGuardianId = oid();
  const childId = oid();
  const circleId = oid();
  let capturedSessionFilter = null;

  p.patch(User, 'findById', (id) => makeQuery(User, () => (
    String(id) === String(coGuardianId)
      ? { _id: coGuardianId, role: 'guardian', isActive: true, refreshTokenVersion: 0 }
      : null
  )));
  p.patch(Guardian, 'findOne', () => makeQuery(null, () => ({
    _id: oid(),
    user: coGuardianId,
    isActive: true,
    children: [{
      student: {
        _id: childId,
        name: 'مريم',
        age: 9,
        gender: 'female',
        circle: circleId,
        isManagedChild: true,
        managedByGuardian: ownerGuardianId,
        childLoginCode: 'WN-KID-SECRET',
      },
      relationship: 'mother',
      permissions: { viewProgress: true, viewGrades: true, viewAttendance: true },
    }],
  })));
  p.patch(Session, 'find', (filter) => {
    if (filter?.scheduledAt?.$gte) capturedSessionFilter = filter;
    return makeQuery(null, () => {
      if (filter?.status === 'completed') return [];
      return [{
        _id: oid(),
        student: childId,
        status: 'pending',
        scheduledAt: new Date(Date.now() + 3600_000),
        attendance: [],
      }];
    });
  });
  p.patch(TeacherTask, 'find', () => makeQuery(null, () => ([
    { _id: oid(), student: childId, status: 'submitted', dueDate: new Date(Date.now() - 86400_000) },
  ])));
  p.patch(TrialRequest, 'find', () => makeQuery(null, () => []));
  p.patch(StudentSubscription, 'find', () => makeQuery(null, () => []));

  const coToken = generateAccessToken({ _id: coGuardianId, role: 'guardian', refreshTokenVersion: 0 });

  try {
    await withServer(async (req) => {
      const res = await req('GET', '/api/guardian/family-overview', { token: coToken });
      assert.equal(res.status, 200);
      const card = res.json.children[0];
      assert.equal(card.canManageChild, false);
      assert.equal(card.hasKidAccess, false, 'Co-guardian must not learn whether tablet access exists');
      assert.equal(card.childLoginCode, null);
      assert.equal(card.attentionCount, 0, 'Submitted homework and teacher-pending sessions must not inflate attentionCount');
      assert.ok(capturedSessionFilter, 'Session query should have run');
      assert.equal(
        capturedSessionFilter.$or.some((clause) => Object.prototype.hasOwnProperty.call(clause, 'circle')),
        false,
        'Unused circle $in clause must be removed from family-overview Session.find',
      );
    });
  } finally {
    p.restore();
  }
});

test('P1-4: Unverified guardian phone invitation directs guardian to use direct link code instead of empty portal list', async () => {
  const p = createPatcher();
  forceDbConnected(p);

  const studentId = oid();
  const guardianId = oid();
  let notifiedPayload = null;

  p.patch(User, 'findOne', () => makeQuery(User, () => ({ _id: studentId, name: 'يوسف', role: 'student', phone: '+201011111111' })));
  p.patch(User, 'exists', async () => null);
  p.patch(User, 'find', () => makeQuery(User, () => [{ _id: guardianId, phoneVerified: false }]));
  p.patch(User, 'findById', () => makeQuery(User, () => ({ _id: guardianId, preferences: {} })));
  p.patch(GuardianInvitation, 'updateMany', async () => ({ modifiedCount: 0 }));
  p.patch(GuardianInvitation, 'findOne', () => makeQuery(null, () => null));
  p.patch(GuardianInvitation, 'countDocuments', async () => 0);
  p.patch(GuardianInvitation, 'exists', async () => null);
  p.patch(GuardianInvitation, 'create', async (doc) => ({ _id: oid(), ...doc }));
  p.patch(Notification, 'createAndSend', async (_uid, payload) => {
    notifiedPayload = payload;
    return { _id: oid() };
  });

  try {
    await createGuardianInvitation({
      studentId,
      guardianPhone: '+201022222222',
      relationship: 'father',
    });
    assert.ok(notifiedPayload, 'Matching guardian should be notified');
    assert.equal(notifiedPayload.data?.metadata?.requiresCode, true);
    assert.match(notifiedPayload.message.ar, /كود الربط/, 'Arabic notification must guide to link code');
    assert.match(notifiedPayload.message.en, /link code/i, 'English notification must guide to link code');
  } finally {
    p.restore();
  }
});
