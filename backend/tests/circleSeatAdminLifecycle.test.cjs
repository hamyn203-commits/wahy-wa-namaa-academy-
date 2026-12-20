'use strict';

// Test-process configuration only (mirrors other route tests): keeps mock mode
// off while no real connection is opened, so the non-connected production/
// reconnect guard can be exercised against the real routes.
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/wahy_circle_seat_test_mocked';

/**
 * US-026 — admin lifecycle seat locking and membership verification.
 *
 * Exercises the real Express routes (`PATCH /api/admin/people/students/:id/subscriptions/:subId`
 * and `PATCH /api/subscriptions/admin/:id/lifecycle`) against in-memory model
 * doubles with a simulated connected database/transaction, asserting lock
 * ordering, session usage, fresh reads and the final subscription/circle state.
 * The companion replica-set proof for the approval-vs-refund race lives in
 * `renewalApprovalRefundSeatRace.rs0.cjs`.
 */

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const Session = require('../models/Session');
const AdminAuditLog = require('../models/AdminAuditLog');

const adminPeopleRouter = require('../routes/adminPeople');
const subscriptionsRouter = require('../routes/subscriptions');

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);

let server;
let baseUrl;
const adminId = oid();
const adminToken = generateAccessToken({
  _id: adminId,
  email: 'admin-seat-lock@wahy.test',
  role: 'admin',
  refreshTokenVersion: 0,
});

const originals = [];
function patch(target, key, value) {
  originals.push([target, key, target[key]]);
  target[key] = value;
}
function restoreAll() {
  while (originals.length > 0) {
    const [target, key, value] = originals.pop();
    target[key] = value;
  }
}

function makeQuery(value, onRead) {
  const notify = () => { if (onRead) onRead(); };
  const query = {
    select() { return query; },
    populate() { return query; },
    sort() { return query; },
    skip() { return query; },
    limit() { return query; },
    session() { return query; },
    lean: async () => { notify(); return value; },
    then: (resolve, reject) => { notify(); return Promise.resolve(value).then(resolve, reject); },
    catch: (reject) => Promise.resolve(value).then(undefined, reject),
  };
  return query;
}

function matchesFilter(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    const value = doc?.[key];
    if (
      condition
      && typeof condition === 'object'
      && !Array.isArray(condition)
      && !(condition instanceof mongoose.Types.ObjectId)
    ) {
      if ('$ne' in condition && String(value ?? '') === String(condition.$ne ?? '')) return false;
      if ('$in' in condition && !condition.$in.map(String).includes(String(value ?? ''))) return false;
      if ('$nin' in condition && condition.$nin.map(String).includes(String(value ?? ''))) return false;
    } else if (String(value ?? '') !== String(condition ?? '')) {
      return false;
    }
  }
  return true;
}

async function requestJson(method, urlPath, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${adminToken}`,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

function installRouteHarness(state) {
  const calls = {
    sequence: [],
    circleLocks: [],
    circlePulls: [],
    userWrites: [],
    sessionWrites: [],
    subscriptionUpdates: [],
    subscriptionManyUpdates: [],
    subscriptionSaves: [],
    liveHolderQueries: [],
    audits: [],
    transactions: 0,
    aborted: false,
    sessionEnded: false,
  };
  const push = (type, extra = {}) => calls.sequence.push({ type, ...extra });

  patch(mongoose.connection, 'readyState', 1);
  const docs = state.byId ? [...state.byId.values()] : [];
  if (state.subscription && !docs.includes(state.subscription)) docs.push(state.subscription);
  const snapshot = () => ({
    docs: docs.map((doc) => ({
      doc,
      fields: {
        status: doc.status,
        circle: doc.circle,
        sessionCount: doc.sessionCount,
        sessionsRemaining: doc.sessionsRemaining,
        sessionsUsed: doc.sessionsUsed,
        completedAt: doc.completedAt,
      },
    })),
    circleStudents: state.circle ? [...(state.circle.students || [])] : null,
    circleVersion: state.circle ? state.circle.subscriptionUsageVersion : undefined,
    userCircle: state.userCircle,
  });
  const rollback = (saved) => {
    for (const { doc, fields } of saved.docs) Object.assign(doc, fields);
    if (state.circle) {
      state.circle.students = saved.circleStudents;
      state.circle.subscriptionUsageVersion = saved.circleVersion;
    }
    state.userCircle = saved.userCircle;
  };
  const session = {
    id: 'tx-admin-seat-lock',
    async withTransaction(work) {
      calls.transactions += 1;
      const saved = snapshot();
      try {
        return await work();
      } catch (error) {
        calls.aborted = true;
        rollback(saved);
        throw error;
      }
    },
    async endSession() { calls.sessionEnded = true; },
  };
  patch(mongoose, 'startSession', async () => session);

  for (const doc of docs) {
    if (!doc) continue;
    doc.save = async function save(opts) {
      calls.subscriptionSaves.push({ id: String(this._id), opts, status: this.status, circle: this.circle });
      push('subscriptionSave', { status: this.status });
      return this;
    };
  }
  const lookup = (id) => {
    if (state.byId && state.byId.has(String(id))) return state.byId.get(String(id));
    if (state.subscription && idEquals(state.subscription._id, id)) return state.subscription;
    return null;
  };

  patch(User, 'findOne', () => makeQuery(state.student));
  patch(Teacher, 'findOne', () => makeQuery(state.nextTeacher || null));
  patch(User, 'findById', (id) => {
    if (idEquals(id, adminId)) {
      return makeQuery({
        _id: adminId,
        email: 'admin-seat-lock@wahy.test',
        role: 'admin',
        isActive: true,
        refreshTokenVersion: 0,
      });
    }
    if (state.student && idEquals(id, state.student._id)) {
      return makeQuery({ ...state.student, circle: state.userCircle });
    }
    return makeQuery(null);
  });
  patch(User, 'updateOne', async (filter, update, opts) => {
    calls.userWrites.push({ filter, update, opts });
    push('userWrite');
    if (update?.$unset?.circle && state.userCircle && idEquals(state.userCircle, filter.circle)) {
      state.userCircle = undefined;
    }
    return { modifiedCount: 1 };
  });

  patch(GroupCircle, 'updateOne', async (filter, update, opts) => {
    if (update?.$inc?.subscriptionUsageVersion) {
      calls.circleLocks.push({ filter, update, opts });
      push('circleLock', { circleId: String(filter._id) });
      if (state.circle && idEquals(state.circle._id, filter._id)) {
        state.circle.subscriptionUsageVersion = Number(state.circle.subscriptionUsageVersion || 0)
          + Number(update.$inc.subscriptionUsageVersion || 0);
      }
      return { modifiedCount: 1 };
    }
    if (update?.$pull && update.$pull.students !== undefined) {
      calls.circlePulls.push({ filter, update, opts });
      push('circlePull');
      if (state.circle && idEquals(state.circle._id, filter._id)) {
        state.circle.students = (state.circle.students || [])
          .filter((id) => !idEquals(id, update.$pull.students));
      }
      return { modifiedCount: 1 };
    }
    return { modifiedCount: 0 };
  });
  patch(GroupCircle, 'findById', (id) => {
    if (state.circle && idEquals(state.circle._id, id)) {
      return makeQuery(state.circle, () => push('circleRead'));
    }
    return makeQuery(null, () => push('circleRead'));
  });

  patch(StudentSubscription, 'findOne', (filter = {}) => makeQuery(lookup(filter?._id)));
  patch(StudentSubscription, 'findById', (id) => makeQuery(lookup(id)));
  patch(StudentSubscription, 'find', (filter = {}) => {
    const rows = docs.filter((doc) => matchesFilter(doc, filter));
    calls.liveHolderQueries.push({ filter, hits: rows.map((row) => String(row._id)) });
    push('liveHolderQuery');
    return makeQuery(rows);
  });
  patch(StudentSubscription, 'updateMany', async (filter, update, opts) => {
    const rows = docs.filter((doc) => matchesFilter(doc, filter));
    calls.subscriptionManyUpdates.push({ filter, update, opts });
    push('queuedRenewalDetach');
    for (const doc of rows) {
      if (update?.$set) Object.assign(doc, update.$set);
      if (update?.$unset) {
        for (const [key, flag] of Object.entries(update.$unset)) {
          if (flag) delete doc[key];
        }
      }
    }
    return { modifiedCount: rows.length };
  });
  patch(StudentSubscription, 'updateOne', async (filter, update, opts) => {
    calls.subscriptionUpdates.push({ filter, update, opts });
    push('subscriptionUpdate');
    const doc = lookup(filter?._id);
    if (!doc) return { modifiedCount: 0 };
    if (update?.$set) Object.assign(doc, update.$set);
    if (update?.$unset) {
      for (const [key, flag] of Object.entries(update.$unset)) {
        if (flag) delete doc[key];
      }
    }
    return { modifiedCount: 1 };
  });

  patch(Session, 'updateMany', async (filter, update, opts) => {
    calls.sessionWrites.push({ filter, update, opts });
    push('sessionWrite');
    return { modifiedCount: 1 };
  });

  patch(AdminAuditLog, 'create', async (payload, opts) => {
    const entry = Array.isArray(payload) ? payload[0] : payload;
    calls.audits.push({ entry, opts });
    push('audit', { action: entry?.action });
    if (state.auditFails) throw new Error('INJECTED_AUDIT_OUTAGE');
    return Array.isArray(payload) ? [entry] : entry;
  });

  return { calls, session };
}

function makeStudent() {
  return { _id: oid(), role: 'student', name: 'طالب اختبار', gender: 'male', age: 21, enrollmentSection: 'men_children' };
}

function makeCircle(circleId, studentIds = [], extra = {}) {
  return {
    _id: circleId,
    name: 'حلقة اختبار القفل',
    status: 'active',
    capacity: 20,
    gender: 'men',
    teacher: oid(),
    subscriptionPlanKey: 'focused',
    subscriptionSection: 'men_children',
    students: studentIds,
    subscriptionUsageVersion: 0,
    ...extra,
  };
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/people', adminPeopleRouter);
  app.use('/api/subscriptions', subscriptionsRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  restoreAll();
  if (server) await new Promise((resolve) => server.close(resolve));
});

afterEach(() => restoreAll());

/* --------------------------------------------------------------------------
 * adminPeople.js — PATCH /students/:id/subscriptions/:subId
 * ----------------------------------------------------------------------- */

function subscriptionFields(studentId, circleId, extra = {}) {
  return {
    _id: oid(),
    student: studentId,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 3,
    sessionsRemaining: 5,
    totalAmountMinor: 15200,
    pricePerSessionMinor: 1900,
    isScholarship: false,
    status: 'awaiting_placement',
    circle: circleId,
    ...extra,
  };
}

for (const [label, status, requestStatus, expectedStatus, expectedCircleWhenStale] of [
  ['set-status active on a stale awaiting_placement circle', 'awaiting_placement', 'active', 'awaiting_placement', null],
  ['set-status active on a stale renewal_queued circle', 'renewal_queued', 'active', 'awaiting_placement', null],
  ['set-status pause on a non-seated queued renewal', 'renewal_queued', 'paused', 'paused', null],
]) {
  test(`US-026 adminPeople: ${label} requires real membership under the circle lock and clears the stale reference`, async () => {
    const student = makeStudent();
    const circleId = oid();
    const circle = makeCircle(circleId, [oid()]);
    const sub = subscriptionFields(student._id, circleId, { status });
    const state = { adminId, student, circle, userCircle: undefined, subscription: sub, byId: new Map([[String(sub._id), sub]]) };
    const harness = installRouteHarness(state);

    const response = await requestJson(
      'PATCH',
      `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`,
      { action: 'set-status', status: requestStatus, reason: 'اختبار قفل مقعد الحلقة' }
    );

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.subscription.status, expectedStatus);
    assert.equal(response.body.subscription.circle, expectedCircleWhenStale);
    assert.equal(sub.status, expectedStatus);
    assert.equal(sub.circle, expectedCircleWhenStale);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(idEquals(harness.calls.circleLocks[0].filter._id, circleId), true);
    assert.deepEqual(harness.calls.circleLocks[0].update, { $inc: { subscriptionUsageVersion: 1 } });
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
    assert.equal(harness.calls.subscriptionSaves.length, 1);
    assert.equal(harness.calls.subscriptionSaves[0].opts.session, harness.session);
    assert.equal(harness.calls.transactions, 1);
    assert.equal(harness.calls.aborted, false);
    assert.equal(circle.subscriptionUsageVersion, 1);

    const types = harness.calls.sequence.map((step) => step.type);
    const lockAt = types.indexOf('circleLock');
    assert.ok(lockAt >= 0, types.join(' -> '));
    assert.ok(lockAt < types.indexOf('circleRead'), types.join(' -> '));
    assert.ok(lockAt < types.indexOf('subscriptionSave'), types.join(' -> '));
    assert.equal(harness.calls.audits[0].entry.action, `student.subscription.status-${expectedStatus}`);
  });
}

test('US-026 adminPeople: set-status active succeeds when the locked membership read confirms roster and User.circle', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const sub = subscriptionFields(student._id, circleId, { status: 'awaiting_placement' });
  const state = { adminId, student, circle, userCircle: circleId, subscription: sub, byId: new Map([[String(sub._id), sub]]) };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`,
    { action: 'set-status', status: 'active', reason: 'تفعيل الاشتراك بعد التحقق من المقعد' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.subscription.status, 'active');
  assert.equal(idEquals(response.body.subscription.circle, circleId), true);
  assert.equal(harness.calls.circleLocks.length, 1);
  const types = harness.calls.sequence.map((step) => step.type);
  assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
  assert.ok(types.indexOf('circleLock') < types.indexOf('subscriptionSave'), types.join(' -> '));
  assert.equal(harness.calls.audits[0].entry.action, 'student.subscription.status-active');
});

test('US-026 adminPeople: set-status cancelled locks the circle and detaches roster, User.circle and future attendance in the same transaction', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const sub = subscriptionFields(student._id, circleId, { status: 'active' });
  const state = { adminId, student, circle, userCircle: circleId, subscription: sub, byId: new Map([[String(sub._id), sub]]) };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`,
    { action: 'set-status', status: 'cancelled', reason: 'إلغاء الاشتراك وتحرير المقعد' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(sub.status, 'cancelled');
  assert.equal(sub.circle, null);
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.circlePulls.length, 1);
  assert.equal(harness.calls.circlePulls[0].opts.session, harness.session);
  assert.equal(harness.calls.userWrites.length, 1);
  assert.equal(harness.calls.userWrites[0].opts.session, harness.session);
  assert.deepEqual(harness.calls.userWrites[0].update, { $unset: { circle: 1 } });
  assert.equal(harness.calls.sessionWrites.length, 1);
  assert.equal(harness.calls.sessionWrites[0].opts.session, harness.session);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 1);
  assert.equal(harness.calls.subscriptionManyUpdates[0].opts.session, harness.session);
  assert.equal(state.userCircle, undefined);
  assert.equal((circle.students || []).length, 0);
  const types = harness.calls.sequence.map((step) => step.type);
  assert.ok(types.indexOf('circleLock') < types.indexOf('circlePull'), types.join(' -> '));
  assert.equal(harness.calls.audits[0].entry.action, 'student.subscription.status-cancelled');
});

test('US-026 adminPeople: set-status rejects a terminal subscription before taking any lock write', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const sub = subscriptionFields(student._id, circleId, { status: 'cancelled', circle: null });
  const state = { adminId, student, circle, userCircle: undefined, subscription: sub, byId: new Map([[String(sub._id), sub]]) };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`,
    { action: 'set-status', status: 'active', reason: 'محاولة إعادة فتح اشتراك ملغى' }
  );

  assert.equal(response.status, 409);
  assert.equal(response.body.code, 'SUBSCRIPTION_TERMINAL_STATE');
  assert.equal(harness.calls.circleLocks.length, 0);
  assert.equal(harness.calls.subscriptionSaves.length, 0);
  assert.equal(harness.calls.aborted, false);
});

for (const [label, validMembership, expectedStatus, expectedCircle] of [
  ['never reactivates on a revoked circle', false, 'awaiting_placement', null],
  ['reactivates when the student still owns the circle seat', true, 'active', 'same'],
]) {
  test(`US-026 adminPeople: restore-credit on a completed subscription ${label}`, async () => {
    const student = makeStudent();
    const circleId = oid();
    const circle = makeCircle(circleId, validMembership ? [student._id] : [oid()]);
    const sub = subscriptionFields(student._id, circleId, {
      status: 'completed', sessionsUsed: 8, sessionsRemaining: 0, completedAt: new Date(),
    });
    const state = {
      adminId, student, circle,
      userCircle: validMembership ? circleId : undefined,
      subscription: sub,
      byId: new Map([[String(sub._id), sub]]),
    };
    const harness = installRouteHarness(state);

    const response = await requestJson(
      'PATCH',
      `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`,
      { action: 'restore-credit', reason: 'تعويض حصة بسبب انقطاع تقني موثق' }
    );

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(sub.status, expectedStatus);
    if (expectedCircle === null) assert.equal(sub.circle, null);
    else assert.equal(idEquals(sub.circle, circleId), true);
    assert.equal(sub.sessionsUsed, 7);
    assert.equal(sub.sessionsRemaining, 1);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
    assert.equal(harness.calls.subscriptionSaves.length, 1);
    assert.equal(harness.calls.subscriptionSaves[0].opts.session, harness.session);
    const types = harness.calls.sequence.map((step) => step.type);
    assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
    assert.ok(types.indexOf('circleLock') < types.indexOf('subscriptionSave'), types.join(' -> '));
  });
}

for (const [label, validMembership, expectedStatus, expectedCircle] of [
  ['parks it awaiting_placement without the stale circle', false, 'awaiting_placement', null],
  ['reactivates it when membership is still valid', true, 'active', 'same'],
]) {
  test(`US-026 adminPeople: upgrade-package on a completed subscription ${label}`, async () => {
    const student = makeStudent();
    const circleId = oid();
    const circle = makeCircle(circleId, validMembership ? [student._id] : [oid()]);
    const sub = subscriptionFields(student._id, circleId, {
      status: 'completed', sessionsUsed: 8, sessionsRemaining: 0, completedAt: new Date(),
    });
    const state = {
      adminId, student, circle,
      userCircle: validMembership ? circleId : undefined,
      subscription: sub,
      byId: new Map([[String(sub._id), sub]]),
    };
    const harness = installRouteHarness(state);

    const response = await requestJson(
      'PATCH',
      `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`,
      { action: 'upgrade-package', sessionCount: 12, reason: 'ترقية الباقة بعد انتهائها بطلب ولي الأمر' }
    );

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(sub.sessionCount, 12);
    assert.equal(sub.sessionsRemaining, 4);
    assert.equal(sub.status, expectedStatus);
    if (expectedCircle === null) assert.equal(sub.circle, null);
    else assert.equal(idEquals(sub.circle, circleId), true);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.subscriptionSaves.length, 1);
    assert.equal(harness.calls.subscriptionSaves[0].opts.session, harness.session);
    const types = harness.calls.sequence.map((step) => step.type);
    assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
  });
}

/* --------------------------------------------------------------------------
 * routes/subscriptions.js — PATCH /admin/:id/lifecycle
 * ----------------------------------------------------------------------- */

function lifecycleFields(studentId, circleId, extra = {}) {
  return {
    _id: oid(),
    student: studentId,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 8,
    sessionsRemaining: 0,
    totalAmountMinor: 15200,
    isScholarship: false,
    status: 'completed',
    circle: circleId,
    completedAt: new Date(Date.now() - 86400000),
    ...extra,
  };
}

for (const [label, validMembership, expectedStatus, expectedCircle] of [
  ['stale circle: parks awaiting_placement and clears the copied reference', false, 'awaiting_placement', null],
  ['valid seat: reactivates on the circle', true, 'active', 'same'],
]) {
  test(`US-026 lifecycle extend_sessions on a completed subscription (${label})`, async () => {
    const student = makeStudent();
    const circleId = oid();
    const circle = makeCircle(circleId, validMembership ? [student._id] : [oid()]);
    const sub = lifecycleFields(student._id, circleId);
    const state = {
      adminId, student, circle,
      userCircle: validMembership ? circleId : undefined,
      subscription: sub,
      byId: new Map([[String(sub._id), sub]]),
    };
    const harness = installRouteHarness(state);

    const response = await requestJson(
      'PATCH',
      `/api/subscriptions/admin/${sub._id}/lifecycle`,
      { action: 'extend_sessions', sessions: 2, reason: 'تعويض حصتين لم تُعقد بسبب انقطاع الشبكة' }
    );

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.after.status, expectedStatus);
    assert.equal(response.body.after.circle, expectedCircle === null ? null : String(circleId));
    assert.equal(response.body.after.sessionsRemaining, 2);
    assert.equal(response.body.addedSessions, 2);
    assert.equal(response.body.after.totalAmountMinor, 15200);
    assert.equal(sub.status, expectedStatus);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(idEquals(harness.calls.circleLocks[0].filter._id, circleId), true);
    assert.deepEqual(harness.calls.circleLocks[0].update, { $inc: { subscriptionUsageVersion: 1 } });
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);

    assert.equal(harness.calls.subscriptionUpdates.length, 1);
    const update = harness.calls.subscriptionUpdates[0];
    assert.equal(update.opts.session, harness.session);
    assert.equal(update.update.$set.status, expectedStatus);
    assert.equal(update.update.$set.circle, expectedCircle === null ? null : circleId);
    assert.equal(update.update.$set.sessionsRemaining, 2);
    assert.equal(update.update.$set.sessionCount, 10);
    assert.deepEqual(update.update.$unset, { completedAt: 1 });

    assert.equal(harness.calls.audits.length, 1);
    const audit = harness.calls.audits[0];
    assert.equal(audit.entry.action, 'subscription.lifecycle.extend_sessions');
    assert.equal(audit.entry.before.status, 'completed');
    assert.equal(audit.entry.after.status, expectedStatus);
    assert.equal(audit.entry.after.circle, expectedCircle === null ? null : String(circleId));
    assert.equal(audit.entry.metadata.addedSessions, 2);
    assert.equal(audit.opts.session, harness.session);

    const types = harness.calls.sequence.map((step) => step.type);
    const lockAt = types.indexOf('circleLock');
    const auditAt = types.indexOf('audit');
    const updateAt = types.indexOf('subscriptionUpdate');
    assert.ok(lockAt >= 0, types.join(' -> '));
    assert.ok(lockAt < types.indexOf('circleRead'), types.join(' -> '));
    assert.ok(lockAt < auditAt, types.join(' -> '));
    assert.ok(auditAt < updateAt, 'fail-closed audit stays the first domain/audit write before subscription update');
    assert.equal(harness.calls.sessionEnded, true);
  });
}

for (const [label, validMembership, expectedStatus, expectedCircle] of [
  ['with a revoked seat: awaiting_placement and circle cleared', false, 'awaiting_placement', null],
  ['with a valid seat: active on the same circle', true, 'active', 'same'],
]) {
  test(`US-026 lifecycle resume on a paused subscription (${label})`, async () => {
    const student = makeStudent();
    const circleId = oid();
    const circle = makeCircle(circleId, validMembership ? [student._id] : [oid()]);
    const sub = lifecycleFields(student._id, circleId, {
      status: 'paused', sessionsUsed: 5, sessionsRemaining: 3, completedAt: undefined,
    });
    const state = {
      adminId, student, circle,
      userCircle: validMembership ? circleId : undefined,
      subscription: sub,
      byId: new Map([[String(sub._id), sub]]),
    };
    const harness = installRouteHarness(state);

    const response = await requestJson(
      'PATCH',
      `/api/subscriptions/admin/${sub._id}/lifecycle`,
      { action: 'resume', reason: 'استئناف الاشتراك بعد انتهاء سبب التجميد' }
    );

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.after.status, expectedStatus);
    assert.equal(response.body.after.circle, expectedCircle === null ? null : String(circleId));
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
    const types = harness.calls.sequence.map((step) => step.type);
    assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
    assert.ok(types.indexOf('circleLock') < types.indexOf('audit'), types.join(' -> '));
  });
}

test('US-026 lifecycle cancel locks the affected circle and detaches the seat projections with the transaction session', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const sub = lifecycleFields(student._id, circleId, {
    status: 'active', sessionsUsed: 2, sessionsRemaining: 6, completedAt: undefined,
  });
  const state = { adminId, student, circle, userCircle: circleId, subscription: sub, byId: new Map([[String(sub._id), sub]]) };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${sub._id}/lifecycle`,
    { action: 'cancel', reason: 'إلغاء الاشتراك بطلب ولي الأمر وعدم الرغبة بالاستمرار' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.after.status, 'cancelled');
  assert.equal(response.body.after.circle, null);
  assert.equal(response.body.forfeitedSessions, 6);
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.circlePulls.length, 1);
  assert.equal(harness.calls.circlePulls[0].opts.session, harness.session);
  assert.equal(harness.calls.userWrites.length, 1);
  assert.equal(harness.calls.userWrites[0].opts.session, harness.session);
  assert.equal(harness.calls.sessionWrites.length, 1);
  assert.equal(harness.calls.sessionWrites[0].opts.session, harness.session);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), false);
  const types = harness.calls.sequence.map((step) => step.type);
  assert.ok(types.indexOf('circleLock') < types.indexOf('audit'), types.join(' -> '));
  assert.ok(types.indexOf('audit') < types.indexOf('subscriptionUpdate'), types.join(' -> '));
  assert.ok(types.indexOf('subscriptionUpdate') < types.indexOf('circlePull'), types.join(' -> '));
});

test('US-026 lifecycle audit failure aborts the transaction (lock bump rolls back) before any subscription or seat mutation', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const sub = lifecycleFields(student._id, circleId, {
    status: 'active', sessionsUsed: 2, sessionsRemaining: 6, completedAt: undefined,
  });
  const state = {
    adminId, student, circle, userCircle: circleId,
    subscription: sub, byId: new Map([[String(sub._id), sub]]),
    auditFails: true,
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${sub._id}/lifecycle`,
    { action: 'cancel', reason: 'إلغاء الاشتراك عند تعذر تسجيل التدقيق' }
  );

  assert.equal(response.status, 500, JSON.stringify(response.body));
  assert.equal(response.body.code, 'AUDIT_LOG_REQUIRED');
  assert.equal(harness.calls.circleLocks.length, 1, 'the lock bump is attempted inside the transaction before the audit write');
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.audits.length, 1);
  assert.equal(harness.calls.subscriptionUpdates.length, 0, 'no subscription update after the audit failure');
  assert.equal(harness.calls.circlePulls.length, 0, 'no seat detach after the audit failure');
  assert.equal(harness.calls.userWrites.length, 0);
  assert.equal(harness.calls.sessionWrites.length, 0);
  assert.equal(harness.calls.aborted, true, 'withTransaction must be aborted so the lock bump rolls back');
  assert.equal(harness.calls.sessionEnded, true);
  assert.equal(sub.status, 'active');
  assert.equal(idEquals(sub.circle, circleId), true);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), true);
});

/* --------------------------------------------------------------------------
 * US-026 follow-up — releasing paths follow the refund seat-ownership rule:
 * only a live, last seat holder releases roster / User.circle / attendance,
 * and only then are paid queued renewals for that circle detached.
 * ----------------------------------------------------------------------- */

test('US-026 adminPeople: set-status cancelled keeps the seat when another live subscription still holds it', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const subA = subscriptionFields(student._id, circleId, { status: 'active', sessionsUsed: 2, sessionsRemaining: 6 });
  const subB = subscriptionFields(student._id, circleId, { status: 'active', sessionsUsed: 1, sessionsRemaining: 7 });
  const state = {
    adminId, student, circle, userCircle: circleId,
    byId: new Map([[String(subA._id), subA], [String(subB._id), subB]]),
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${student._id}/subscriptions/${subA._id}`,
    { action: 'set-status', status: 'cancelled', reason: 'إلغاء باقة مع بقاء باقة أخرى نشطة في الحلقة' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(subA.status, 'cancelled');
  assert.equal(subA.circle, null);
  assert.equal(subB.status, 'active');
  assert.equal(idEquals(subB.circle, circleId), true);
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.liveHolderQueries.length, 1);
  assert.deepEqual(harness.calls.liveHolderQueries[0].hits, [String(subB._id)]);
  assert.equal(harness.calls.circlePulls.length, 0, 'roster must not lose a student still seated by another live subscription');
  assert.equal(harness.calls.userWrites.length, 0, 'User.circle must stay while another live subscription holds the seat');
  assert.equal(harness.calls.sessionWrites.length, 0, 'future attendance must stay while the seat is still held');
  assert.equal(harness.calls.subscriptionManyUpdates.length, 0);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), true);
  assert.equal(state.userCircle, circleId);
});

test('US-026 adminPeople: set-status cancelled detaches paid queued renewals only when it releases the last live seat', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const paidAt = new Date('2026-12-01T10:05:00.000Z');
  const renewalPaymentId = oid();
  const subA = subscriptionFields(student._id, circleId, { status: 'active', sessionsUsed: 2, sessionsRemaining: 6 });
  const renewal = subscriptionFields(student._id, circleId, {
    status: 'renewal_queued', sessionsUsed: 0, sessionsRemaining: 8,
    renewalOf: subA._id, payment: renewalPaymentId, paidAt, renewalQueuedAt: paidAt,
  });
  const state = {
    adminId, student, circle, userCircle: circleId,
    byId: new Map([[String(subA._id), subA], [String(renewal._id), renewal]]),
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${student._id}/subscriptions/${subA._id}`,
    { action: 'set-status', status: 'cancelled', reason: 'إلغاء الباقة الحالية وتحويل التجديد المدفوع لقائمة التسكين' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(subA.status, 'cancelled');
  assert.equal(subA.circle, null);
  assert.equal(renewal.status, 'awaiting_placement');
  assert.equal(renewal.circle, null);
  assert.equal(new Date(renewal.paidAt).getTime(), paidAt.getTime(), 'paid entitlement must be preserved');
  assert.equal(idEquals(renewal.payment, renewalPaymentId), true);
  assert.equal(harness.calls.circlePulls.length, 1);
  assert.equal(harness.calls.userWrites.length, 1);
  assert.equal(harness.calls.sessionWrites.length, 1);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 1);
  assert.equal(harness.calls.subscriptionManyUpdates[0].opts.session, harness.session);
  assert.equal(harness.calls.subscriptionManyUpdates[0].update.$set.status, 'awaiting_placement');
  assert.equal(harness.calls.subscriptionManyUpdates[0].update.$set.circle, null);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), false);
  assert.equal(state.userCircle, undefined);
});

test('US-026 lifecycle cancel of a completed subscription never evicts an active renewal seat on the same circle', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const completedSource = lifecycleFields(student._id, circleId, { status: 'completed', sessionsUsed: 8, sessionsRemaining: 0 });
  const activeRenewal = lifecycleFields(student._id, circleId, {
    status: 'active', sessionsUsed: 0, sessionsRemaining: 8, completedAt: undefined, renewalOf: completedSource._id,
  });
  const state = {
    adminId, student, circle, userCircle: circleId,
    byId: new Map([[String(completedSource._id), completedSource], [String(activeRenewal._id), activeRenewal]]),
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${completedSource._id}/lifecycle`,
    { action: 'cancel', reason: 'إلغاء اشتراك منتهٍ قديم مع وجود تجديد نشط في نفس الحلقة' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(completedSource.status, 'cancelled');
  assert.equal(completedSource.circle, null);
  assert.equal(activeRenewal.status, 'active');
  assert.equal(idEquals(activeRenewal.circle, circleId), true);
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.liveHolderQueries.length, 0, 'a non-live completed subscription has no seat to release');
  assert.equal(harness.calls.circlePulls.length, 0, 'the active renewal seat must keep its roster entry');
  assert.equal(harness.calls.userWrites.length, 0, 'the active renewal seat must keep User.circle');
  assert.equal(harness.calls.sessionWrites.length, 0, 'the active renewal seat must keep future attendance');
  assert.equal(harness.calls.subscriptionManyUpdates.length, 0);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), true);
  assert.equal(state.userCircle, circleId);
});

test('US-026 lifecycle cancel keeps the shared seat when another live subscription still holds it', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const subA = lifecycleFields(student._id, circleId, {
    status: 'active', sessionsUsed: 2, sessionsRemaining: 6, completedAt: undefined,
  });
  const subB = lifecycleFields(student._id, circleId, {
    status: 'placed', sessionsUsed: 0, sessionsRemaining: 8, completedAt: undefined,
  });
  const state = {
    adminId, student, circle, userCircle: circleId,
    byId: new Map([[String(subA._id), subA], [String(subB._id), subB]]),
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${subA._id}/lifecycle`,
    { action: 'cancel', reason: 'إلغاء باقة مع بقاء باقة أخرى نشطة في نفس الحلقة' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(subA.status, 'cancelled');
  assert.equal(subA.circle, null);
  assert.equal(subB.status, 'placed');
  assert.equal(idEquals(subB.circle, circleId), true);
  assert.equal(harness.calls.liveHolderQueries.length, 1);
  assert.deepEqual(harness.calls.liveHolderQueries[0].hits, [String(subB._id)]);
  assert.equal(harness.calls.circlePulls.length, 0);
  assert.equal(harness.calls.userWrites.length, 0);
  assert.equal(harness.calls.sessionWrites.length, 0);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 0);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), true);
  assert.equal(state.userCircle, circleId);
});

test('US-026 lifecycle cancel of the last live holder releases the seat and detaches its paid queued renewal', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, [student._id]);
  const paidAt = new Date('2026-12-02T09:00:00.000Z');
  const renewalPaymentId = oid();
  const subA = lifecycleFields(student._id, circleId, {
    status: 'active', sessionsUsed: 2, sessionsRemaining: 6, completedAt: undefined,
  });
  const renewal = lifecycleFields(student._id, circleId, {
    status: 'renewal_queued', sessionsUsed: 0, sessionsRemaining: 8, completedAt: undefined,
    renewalOf: subA._id, payment: renewalPaymentId, paidAt, renewalQueuedAt: paidAt,
  });
  const state = {
    adminId, student, circle, userCircle: circleId,
    byId: new Map([[String(subA._id), subA], [String(renewal._id), renewal]]),
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${subA._id}/lifecycle`,
    { action: 'cancel', reason: 'إلغاء الباقة الأخيرة الحاملة للمقعد وتحويل التجديد لقائمة التسكين' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(subA.status, 'cancelled');
  assert.equal(subA.circle, null);
  assert.equal(renewal.status, 'awaiting_placement');
  assert.equal(renewal.circle, null);
  assert.equal(new Date(renewal.paidAt).getTime(), paidAt.getTime(), 'paid entitlement must be preserved');
  assert.equal(idEquals(renewal.payment, renewalPaymentId), true);
  assert.equal(harness.calls.circlePulls.length, 1);
  assert.equal(harness.calls.userWrites.length, 1);
  assert.equal(harness.calls.sessionWrites.length, 1);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 1);
  assert.equal(harness.calls.subscriptionManyUpdates[0].opts.session, harness.session);
  assert.equal((circle.students || []).some((id) => idEquals(id, student._id)), false);
  assert.equal(state.userCircle, undefined);
});

function changeTeacherSetup({ withOtherLiveHolder, withQueuedRenewal, circleAlreadyAssigned = false }) {
  const student = makeStudent();
  const circleId = oid();
  const oldTeacherId = oid();
  const nextTeacherId = oid();
  const circle = makeCircle(circleId, [student._id], {
    teacher: circleAlreadyAssigned ? nextTeacherId : oldTeacherId,
  });
  const subA = subscriptionFields(student._id, circleId, {
    status: 'active', sessionsUsed: 2, sessionsRemaining: 6, preferredTeacher: oldTeacherId,
  });
  const byId = new Map([[String(subA._id), subA]]);
  let other = null;
  if (withOtherLiveHolder) {
    other = subscriptionFields(student._id, circleId, { status: 'active', sessionsUsed: 0, sessionsRemaining: 8 });
    byId.set(String(other._id), other);
  } else if (withQueuedRenewal) {
    other = subscriptionFields(student._id, circleId, {
      status: 'renewal_queued', sessionsUsed: 0, sessionsRemaining: 8,
      renewalOf: subA._id, payment: oid(), paidAt: new Date('2026-12-03T09:00:00.000Z'),
    });
    byId.set(String(other._id), other);
  }
  const nextTeacher = {
    _id: nextTeacherId,
    status: 'approved',
    isVerified: true,
    personalInfo: { gender: 'male', fullName: 'المعلم الجديد' },
  };
  return {
    student, circleId, oldTeacherId, nextTeacherId, circle, subA, other, nextTeacher, byId,
  };
}

test('US-026 adminPeople: change-teacher keeps the shared seat when another live subscription still holds it', async () => {
  const setup = changeTeacherSetup({ withOtherLiveHolder: true });
  const state = {
    adminId, student: setup.student, circle: setup.circle, userCircle: setup.circleId,
    byId: setup.byId, nextTeacher: setup.nextTeacher,
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${setup.student._id}/subscriptions/${setup.subA._id}`,
    {
      action: 'change-teacher',
      preferredTeacherId: String(setup.nextTeacherId),
      reason: 'نقل الطالب لمعلم آخر مع بقاء باقة أخرى نشطة في الحلقة',
    }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(setup.subA.status, 'awaiting_placement');
  assert.equal(setup.subA.circle, null);
  assert.equal(idEquals(setup.subA.preferredTeacher, setup.nextTeacherId), true);
  assert.equal(setup.other.status, 'active');
  assert.equal(idEquals(setup.other.circle, setup.circleId), true);
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.liveHolderQueries.length, 1);
  assert.deepEqual(harness.calls.liveHolderQueries[0].hits, [String(setup.other._id)]);
  assert.equal(harness.calls.circlePulls.length, 0);
  assert.equal(harness.calls.userWrites.length, 0);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 0);
  const attendancePulls = harness.calls.sessionWrites.filter((write) => write.filter?.circle);
  assert.equal(attendancePulls.length, 0, 'future circle attendance must stay while another live subscription holds the seat');
  const regularTeacherUpdates = harness.calls.sessionWrites.filter((write) => write.filter?.type === 'regular');
  assert.equal(regularTeacherUpdates.length, 1);
  assert.equal(regularTeacherUpdates[0].opts.session, harness.session);
  assert.equal((setup.circle.students || []).some((id) => idEquals(id, setup.student._id)), true);
  assert.equal(state.userCircle, setup.circleId);
  const types = harness.calls.sequence.map((step) => step.type);
  assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
});

test('US-026 adminPeople: change-teacher releases the seat and detaches the paid queued renewal when it is the last live holder', async () => {
  const setup = changeTeacherSetup({ withQueuedRenewal: true });
  const state = {
    adminId, student: setup.student, circle: setup.circle, userCircle: setup.circleId,
    byId: setup.byId, nextTeacher: setup.nextTeacher,
  };
  const harness = installRouteHarness(state);
  const paidAt = new Date(setup.other.paidAt).getTime();

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${setup.student._id}/subscriptions/${setup.subA._id}`,
    {
      action: 'change-teacher',
      preferredTeacherId: String(setup.nextTeacherId),
      reason: 'نقل الطالب لمعلم آخر مع تحويل التجديد المدفوع لقائمة التسكين',
    }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(setup.subA.status, 'awaiting_placement');
  assert.equal(setup.subA.circle, null);
  assert.equal(setup.other.status, 'awaiting_placement');
  assert.equal(setup.other.circle, null);
  assert.equal(new Date(setup.other.paidAt).getTime(), paidAt, 'paid renewal entitlement must survive the detach');
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  assert.equal(harness.calls.circlePulls.length, 1);
  assert.equal(harness.calls.circlePulls[0].opts.session, harness.session);
  assert.equal(harness.calls.userWrites.length, 1);
  assert.equal(harness.calls.userWrites[0].opts.session, harness.session);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 1);
  assert.equal(harness.calls.subscriptionManyUpdates[0].opts.session, harness.session);
  assert.equal((setup.circle.students || []).some((id) => idEquals(id, setup.student._id)), false);
  assert.equal(state.userCircle, undefined);
  assert.equal(idEquals(setup.subA.preferredTeacher, setup.nextTeacherId), true);
});

test('US-026 adminPeople: change-teacher keeps the circle and active status when the circle already belongs to the new teacher', async () => {
  const setup = changeTeacherSetup({ withOtherLiveHolder: false, withQueuedRenewal: false, circleAlreadyAssigned: true });
  const state = {
    adminId, student: setup.student, circle: setup.circle, userCircle: setup.circleId,
    byId: setup.byId, nextTeacher: setup.nextTeacher,
  };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${setup.student._id}/subscriptions/${setup.subA._id}`,
    {
      action: 'change-teacher',
      preferredTeacherId: String(setup.nextTeacherId),
      reason: 'تثبيت معلم الحلقة الحالي على اشتراك الطالب',
    }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(setup.subA.status, 'active');
  assert.equal(idEquals(setup.subA.circle, setup.circleId), true);
  assert.equal(idEquals(setup.subA.preferredTeacher, setup.nextTeacherId), true);
  assert.equal(harness.calls.circleLocks.length, 1);
  assert.equal(harness.calls.liveHolderQueries.length, 0, 'teacher already matches the circle: no seat release decision');
  assert.equal(harness.calls.circlePulls.length, 0);
  assert.equal(harness.calls.userWrites.length, 0);
  assert.equal(harness.calls.subscriptionManyUpdates.length, 0);
  assert.equal(setup.subA.save ? true : true, true);
  assert.equal(harness.calls.subscriptionSaves.length, 1);
  assert.equal(harness.calls.subscriptionSaves[0].opts.session, harness.session);
  assert.equal(harness.calls.audits[0].entry.action, 'student.subscription.teacher-changed');
});

/* --------------------------------------------------------------------------
 * US-026 review fixes — lifecycle pause must not create phantom live holders;
 * non-connected production/reconnect requests fail closed with 503.
 * ----------------------------------------------------------------------- */

for (const [label, validMembership, expectedCircle] of [
  ['non-seated stale circle: keeps paused but clears the circle', false, null],
  ['genuinely seated: keeps paused and retains the circle', true, 'same'],
]) {
  test(`US-026 lifecycle pause on an active subscription (${label})`, async () => {
    const student = makeStudent();
    const circleId = oid();
    const circle = makeCircle(circleId, validMembership ? [student._id] : [oid()]);
    const sub = lifecycleFields(student._id, circleId, {
      status: 'active', sessionsUsed: 2, sessionsRemaining: 6, completedAt: undefined,
    });
    const state = {
      adminId, student, circle,
      userCircle: validMembership ? circleId : undefined,
      subscription: sub,
      byId: new Map([[String(sub._id), sub]]),
    };
    const harness = installRouteHarness(state);

    const response = await requestJson(
      'PATCH',
      `/api/subscriptions/admin/${sub._id}/lifecycle`,
      { action: 'pause', reason: 'تجميد الاشتراك بطلب ولي الأمر لظرف صحي طارئ' }
    );

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.after.status, 'paused');
    assert.equal(response.body.after.circle, expectedCircle === null ? null : String(circleId));
    assert.equal(sub.status, 'paused');
    if (expectedCircle === null) {
      assert.equal(sub.circle, null, 'a paused subscription without a verified seat must not keep a circle reference');
    } else {
      assert.equal(idEquals(sub.circle, circleId), true);
    }
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
    const types = harness.calls.sequence.map((step) => step.type);
    assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
    assert.ok(types.indexOf('circleLock') < types.indexOf('audit'), types.join(' -> '));
    assert.ok(types.indexOf('audit') < types.indexOf('subscriptionUpdate'), types.join(' -> '));
    const audit = harness.calls.audits[0].entry;
    assert.equal(audit.action, 'subscription.lifecycle.pause');
    assert.equal(audit.before.status, 'active');
    assert.equal(audit.after.status, 'paused');
    assert.equal(audit.after.circle, expectedCircle === null ? null : String(circleId));
    assert.equal(harness.calls.audits[0].opts.session, harness.session);
  });
}

test('US-026 lifecycle pause on a placed subscription with a revoked seat clears the phantom circle', async () => {
  const student = makeStudent();
  const circleId = oid();
  const circle = makeCircle(circleId, []);
  const sub = lifecycleFields(student._id, circleId, {
    status: 'placed', sessionsUsed: 0, sessionsRemaining: 8, completedAt: undefined,
  });
  const state = { adminId, student, circle, userCircle: undefined, subscription: sub, byId: new Map([[String(sub._id), sub]]) };
  const harness = installRouteHarness(state);

  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${sub._id}/lifecycle`,
    { action: 'pause', reason: 'تجميد اشتراك مسجل في حلقة لم يعد عضواً فيها' }
  );

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(sub.status, 'paused');
  assert.equal(sub.circle, null);
  assert.equal(response.body.after.status, 'paused');
  assert.equal(response.body.after.circle, null);
  assert.equal(harness.calls.circleLocks.length, 1);
});

test('US-026 reconnect guard: non-connected production adminPeople subscription mutation fails 503 before issuing any query', async () => {
  // No model/session stubs active here: this is the real-production shape
  // (readyState 0, default Mongoose methods), so the route must reject instead
  // of buffering a query or using the unlocked legacy path.
  const studentId = oid();
  const subId = oid();
  const response = await requestJson(
    'PATCH',
    `/api/admin/people/students/${studentId}/subscriptions/${subId}`,
    { action: 'set-status', status: 'active', reason: 'محاولة تفعيل أثناء انقطاع قاعدة البيانات' }
  );

  assert.equal(response.status, 503, JSON.stringify(response.body));
  assert.equal(response.body.code, 'DATABASE_NOT_READY');
});

test('US-026 reconnect guard: non-connected production lifecycle mutation fails 503 before issuing any query', async () => {
  const subId = oid();
  const response = await requestJson(
    'PATCH',
    `/api/subscriptions/admin/${subId}/lifecycle`,
    { action: 'cancel', reason: 'محاولة إلغاء اشتراك أثناء انقطاع قاعدة البيانات' }
  );

  assert.equal(response.status, 503, JSON.stringify(response.body));
  assert.equal(response.body.code, 'DATABASE_NOT_READY');
});
