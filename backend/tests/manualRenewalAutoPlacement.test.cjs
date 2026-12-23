'use strict';

/**
 * US-026 review fix — route-level proof that a manual renewal approval which
 * parks the renewal in `awaiting_placement` still returns the candidate circle
 * (`renewalCircleId`) so `PATCH /api/payments/admin/manual/:id/review` retries
 * placement through the real `placeSubscription` service.
 *
 * - compatible candidate: placement succeeds, membership/User.circle/attendance
 *   projections are written and the response reports `autoPlaced: true`;
 * - incompatible candidate (completed circle): `placeSubscription` rejects it,
 *   nothing is placed, the paid renewal stays `awaiting_placement` with no
 *   circle, and the response keeps the approved payment/subscription intact.
 */

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const notify = require('../utils/notify');
const manualSettlement = require('../services/manualPaymentSettlement');

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);

function matches(doc, filter = {}) {
  if (!doc) return false;
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      if (!condition.some((entry) => matches(doc, entry))) return false;
      continue;
    }
    const value = doc[key];
    if (
      condition
      && typeof condition === 'object'
      && !Array.isArray(condition)
      && !(condition instanceof mongoose.Types.ObjectId)
      && !(condition instanceof Date)
    ) {
      if ('$in' in condition && !condition.$in.map(String).includes(String(value ?? ''))) return false;
      if ('$nin' in condition && condition.$nin.map(String).includes(String(value ?? ''))) return false;
      if ('$ne' in condition && String(value ?? '') === String(condition.$ne ?? '')) return false;
      if ('$exists' in condition) {
        const exists = value !== undefined && value !== null;
        if (exists !== Boolean(condition.$exists)) return false;
      }
    } else if (String(value ?? '') !== String(condition ?? '')) {
      return false;
    }
  }
  return true;
}

function makeQuery(value) {
  const query = {
    select() { return query; },
    session() { return query; },
    lean: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    catch: (reject) => Promise.resolve(value).then(undefined, reject),
  };
  return query;
}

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

let server;
let baseUrl;
const adminId = oid();
const adminToken = generateAccessToken({
  _id: adminId,
  email: 'admin-autoplace@wahy.test',
  role: 'admin',
  refreshTokenVersion: 0,
});
const reviewCalls = [];
let reviewResult = null;
const originalReview = manualSettlement.processManualPaymentReview;
const originalNotify = {
  notifyUser: notify.notifyUser,
  notifyGuardiansForStudent: notify.notifyGuardiansForStudent,
  notifyAdmins: notify.notifyAdmins,
  notifyCourseEnrollment: notify.notifyCourseEnrollment,
};

before(async () => {
  // Patch the destructured dependencies BEFORE loading the payments router so
  // the route under test wires our controlled review result to the REAL
  // placeSubscription service and runs without external notifications.
  manualSettlement.processManualPaymentReview = async (args) => {
    reviewCalls.push(args);
    return reviewResult;
  };
  notify.notifyUser = async () => null;
  notify.notifyGuardiansForStudent = async () => null;
  notify.notifyAdmins = async () => null;
  notify.notifyCourseEnrollment = async () => null;
  delete require.cache[require.resolve('../routes/payments')];
  const paymentsRouter = require('../routes/payments');

  const app = express();
  app.use(express.json());
  app.use('/api/payments', paymentsRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  manualSettlement.processManualPaymentReview = originalReview;
  Object.assign(notify, originalNotify);
  delete require.cache[require.resolve('../routes/payments')];
  if (server) await new Promise((resolve) => server.close(resolve));
});

afterEach(() => {
  restoreAll();
  reviewCalls.length = 0;
  reviewResult = null;
});

function buildState({ candidateCircle }) {
  const studentId = oid();
  const teacherId = oid();
  const renewalId = oid();
  const paymentId = oid();
  const renewalPaymentId = oid();
  const paidAt = new Date('2026-12-10T10:00:00.000Z');

  const adminUser = {
    _id: adminId,
    email: 'admin-autoplace@wahy.test',
    role: 'admin',
    isActive: true,
    refreshTokenVersion: 0,
  };
  const student = {
    _id: studentId,
    name: 'طالب اختبار التسكين التلقائي',
    role: 'student',
    gender: 'male',
    age: 21,
    preferredTrack: 'memorization',
    currentLevel: 'beginner',
    circle: null,
  };
  const teacher = {
    _id: teacherId,
    status: 'approved',
    isVerified: true,
    personalInfo: { gender: 'male', fullName: 'معلم الحلقة' },
  };
  const compatibleCircle = {
    _id: oid(),
    name: 'حلقة متوافقة',
    teacher: teacherId,
    subscriptionPlanKey: 'focused',
    subscriptionSection: 'men_children',
    gender: 'men',
    targetAgeGroup: 'adults',
    track: 'memorization',
    level: 'beginner',
    status: 'active',
    capacity: 20,
    students: [],
  };
  const completedCircle = candidateCircle === 'completed'
    ? {
        _id: oid(),
        name: 'حلقة مكتملة',
        teacher: teacherId,
        subscriptionPlanKey: 'focused',
        subscriptionSection: 'men_children',
        gender: 'men',
        targetAgeGroup: 'adults',
        track: 'memorization',
        level: 'beginner',
        status: 'completed',
        capacity: 20,
        students: [],
      }
    : null;
  const circles = completedCircle ? [compatibleCircle, completedCircle] : [compatibleCircle];
  const renewal = {
    _id: renewalId,
    student: studentId,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    totalAmountMinor: 16000,
    currency: 'EGP',
    status: 'awaiting_placement',
    circle: null,
    preferredTeacher: teacherId,
    renewalOf: oid(),
    payment: renewalPaymentId,
    paidAt,
  };
  return {
    studentId, teacherId, renewalId, paymentId, renewalPaymentId, paidAt,
    adminUser, student, teacher, compatibleCircle, completedCircle, circles, renewal,
    candidateCircle: completedCircle || compatibleCircle,
  };
}

function installPlacementHarness(state) {
  const calls = {
    circleFinds: [],
    attendancePushes: [],
    circleSaves: [],
    studentSaves: [],
    renewalSaves: [],
  };
  patch(mongoose.connection, 'readyState', 1);
  const session = {
    id: 'tx-auto-placement',
    async withTransaction(work) { return work(); },
    async endSession() {},
  };
  patch(mongoose, 'startSession', async () => session);

  state.renewal.save = async function save(opts) {
    calls.renewalSaves.push({ opts, status: this.status, circle: this.circle });
    return this;
  };
  state.student.save = async function save(opts) {
    calls.studentSaves.push({ opts, circle: this.circle });
    return this;
  };
  for (const circle of state.circles) {
    circle.save = async function save(opts) {
      calls.circleSaves.push({ opts, id: String(this._id), status: this.status, students: (this.students || []).map(String) });
      return this;
    };
  }

  patch(User, 'findById', (id) => {
    if (idEquals(id, adminId)) return makeQuery(state.adminUser);
    if (idEquals(id, state.studentId)) return makeQuery(state.student);
    return makeQuery(null);
  });
  patch(Teacher, 'findOne', (filter = {}) => makeQuery(matches(state.teacher, filter) ? state.teacher : null));
  patch(GroupCircle, 'findOne', (filter = {}) => {
    calls.circleFinds.push(filter);
    const found = state.circles.find((circle) => matches(circle, filter)) || null;
    return makeQuery(found);
  });
  patch(StudentSubscription, 'findById', (id) => makeQuery(idEquals(id, state.renewalId) ? state.renewal : null));
  patch(StudentSubscription, 'exists', () => makeQuery(null));
  patch(Session, 'updateMany', async (filter, update, opts) => {
    calls.attendancePushes.push({ filter, update, opts });
    return { modifiedCount: 1 };
  });
  return { calls, session };
}

async function approveViaRoute(state) {
  const res = await fetch(`${baseUrl}/api/payments/admin/manual/${state.paymentId}/review`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ action: 'approve', note: 'US-026 auto-placement retry after awaiting_placement' }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function awaitingRenewalReviewResult(state) {
  return {
    paymentId: String(state.paymentId),
    paymentStatus: 'succeeded',
    enrollmentId: null,
    enrollmentCreated: false,
    studentId: String(state.studentId),
    courseId: null,
    subscriptionId: String(state.renewalId),
    subscriptionStatus: 'awaiting_placement',
    awaitingPlacement: true,
    renewalQueued: false,
    renewalActivated: false,
    renewalCircleId: String(state.candidateCircle._id),
  };
}

test('US-026 route: awaiting renewal with a compatible candidate circle is auto-placed through placeSubscription', async () => {
  const state = buildState({ candidateCircle: 'compatible' });
  const harness = installPlacementHarness(state);
  reviewResult = awaitingRenewalReviewResult(state);

  const response = await approveViaRoute(state);

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.ok, true);
  assert.equal(response.body.status, 'succeeded');
  assert.equal(response.body.subscriptionId, String(state.renewalId));
  assert.equal(response.body.autoPlaced, true, 'compatible candidate must be placed');
  assert.equal(response.body.awaitingPlacement, false);
  assert.equal(response.body.circleId, String(state.compatibleCircle._id));
  assert.equal(reviewCalls.length, 1);
  assert.equal(reviewCalls[0].paymentId, String(state.paymentId));
  assert.equal(reviewCalls[0].action, 'approve');
  assert.equal(reviewCalls[0].adminId, String(adminId));

  // Real placeSubscription validated the candidate query (teacher/plan/section/
  // gender/age/track/level/status) and wrote the full seat projections.
  assert.equal(harness.calls.circleFinds.length, 1);
  assert.equal(idEquals(harness.calls.circleFinds[0]._id, state.compatibleCircle._id), true, 'must retry the candidate circle returned by approval');
  assert.equal(idEquals(harness.calls.circleFinds[0].teacher, state.teacherId), true);
  assert.equal(state.renewal.status, 'active');
  assert.equal(idEquals(state.renewal.circle, state.compatibleCircle._id), true);
  assert.equal((state.compatibleCircle.students || []).some((id) => idEquals(id, state.studentId)), true);
  assert.equal(idEquals(state.student.circle, state.compatibleCircle._id), true);
  assert.equal(harness.calls.attendancePushes.length, 1);
  assert.equal(harness.calls.attendancePushes[0].opts.session, harness.session);
  assert.equal(idEquals(harness.calls.attendancePushes[0].update.$push.attendance.student, state.studentId), true);
  assert.equal(idEquals(harness.calls.attendancePushes[0].filter.circle, state.compatibleCircle._id), true);
  assert.equal(harness.calls.renewalSaves.length, 1);
  assert.equal(harness.calls.renewalSaves[0].opts.session, harness.session);
});

test('US-026 route: incompatible candidate circle is attempted but not placed; approved paid renewal stays awaiting_placement with nothing lost', async () => {
  const state = buildState({ candidateCircle: 'completed' });
  const harness = installPlacementHarness(state);
  reviewResult = awaitingRenewalReviewResult(state);

  const response = await approveViaRoute(state);

  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.ok, true);
  assert.equal(response.body.status, 'succeeded', 'the payment approval itself must not be rolled back by a failed auto-placement');
  assert.equal(response.body.subscriptionId, String(state.renewalId));
  assert.equal(response.body.autoPlaced, false);
  assert.equal(response.body.awaitingPlacement, true);
  assert.equal(response.body.circleId, null);
  assert.equal(reviewCalls.length, 1);

  // placeSubscription attempted the candidate circle (real eligibility query)
  // and rejected it because the circle is completed.
  assert.equal(harness.calls.circleFinds.length, 1);
  assert.equal(idEquals(harness.calls.circleFinds[0]._id, state.completedCircle._id), true);
  assert.equal(harness.calls.attendancePushes.length, 0);
  assert.equal(harness.calls.studentSaves.length, 0);
  assert.equal(harness.calls.circleSaves.length, 0);
  assert.equal(harness.calls.renewalSaves.length, 0);

  // Nothing lost: the paid renewal is still intact in the placement queue with
  // no circle reference and no seat projections on the rejected circle.
  assert.equal(state.renewal.status, 'awaiting_placement');
  assert.equal(state.renewal.circle, null);
  assert.equal(state.renewal.sessionsRemaining, 8);
  assert.equal(new Date(state.renewal.paidAt).getTime(), state.paidAt.getTime());
  assert.equal(idEquals(state.renewal.payment, state.renewalPaymentId), true);
  assert.equal(state.student.circle, null);
  assert.equal((state.completedCircle.students || []).some((id) => idEquals(id, state.studentId)), false);
  assert.equal((state.compatibleCircle.students || []).some((id) => idEquals(id, state.studentId)), false);
});
