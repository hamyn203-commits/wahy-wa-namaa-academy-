'use strict';

// The admin HTTP scenarios sign short-lived tokens with the built-in test
// fallback inside this disposable script; no real JWT secret or .env is used.
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'test';

/**
 * US-026 — real MongoDB replica-set proof that manual renewal approval and a
 * refund of the source subscription serialize on the circle seat lock.
 *
 * Explicit run only (the filename does not end in `.test.cjs`, so plain
 * `npm test` does not pick it up):
 *
 *   node backend/tests/renewalApprovalRefundSeatRace.rs0.cjs mongodb://127.0.0.1:27017/wahy_r3_renewal_race_test_<unique>?replicaSet=rs0&directConnection=true
 *   RS0_TEST_MONGODB_URI=... node backend/tests/renewalApprovalRefundSeatRace.rs0.cjs
 *
 * Safety: the target database name must contain test/e2e/playwright, the
 * shared `wahy_playwright` database is always refused, the server must be a
 * writable replica-set primary, no `.env` is read, and ONLY this script's own
 * database URI is dropped at the end.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const User = require('../models/User');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const Payment = require('../models/Payment');
const AdminAuditLog = require('../models/AdminAuditLog');
const { generateAccessToken } = require('../middleware/auth');
const adminPeopleRouter = require('../routes/adminPeople');
const subscriptionsRouter = require('../routes/subscriptions');
const { processPaymentRefund } = require('../services/paymentRefund');
const { processManualPaymentReview } = require('../services/manualPaymentSettlement');

const uri = process.argv[2] || process.env.RS0_TEST_MONGODB_URI || '';
const databaseName = decodeURIComponent(String(uri).split('?')[0].split('/').pop() || '');
if (!uri || !/(test|e2e|playwright)/i.test(databaseName) || /^wahy_playwright$/i.test(databaseName)) {
  console.error('Refusing to run: pass a disposable test database URI whose name contains test/e2e/playwright (never wahy_playwright).');
  process.exit(2);
}

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);
let counter = 0;
let circleCodeSequence = 0;

async function createStudent(label) {
  counter += 1;
  return User.create({
    name: `US-026 Student ${label} ${counter}`,
    email: `us026.${label}.${Date.now()}.${counter}@example.test`,
    phone: `+2011${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    password: 'RenewalRaceTest123!',
    role: 'student',
    age: 21,
    gender: 'male',
    isActive: true,
  });
}

async function createCircle({ label, teacherId, studentId, rosterIncludesStudent = true }) {
  const circle = await GroupCircle.create({
    name: `US-026 circle ${label} ${Date.now()} ${++counter}`,
    code: `CIR-M-${String(1000 + (++circleCodeSequence)).padStart(4, '0')}`,
    teacher: teacherId,
    gender: 'men',
    students: rosterIncludesStudent ? [studentId] : [oid()],
    capacity: 20,
    status: 'active',
    subscriptionPlanKey: 'focused',
    subscriptionSection: 'men_children',
  });
  if (rosterIncludesStudent) {
    await User.updateOne({ _id: studentId }, { $set: { circle: circle._id } });
  }
  return circle;
}

async function createSubscription({
  student, circle, teacherId, status, sessionsRemaining, sessionsUsed = 0,
  renewalOf = null, totalAmountMinor = 16000, extra = {},
}) {
  return StudentSubscription.create({
    student: student._id,
    circle: circle._id,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed,
    sessionsRemaining,
    pricePerSessionMinor: 1900,
    totalAmountMinor,
    currency: 'EGP',
    status,
    preferredTeacher: teacherId,
    renewalOf,
    ...extra,
  });
}

async function createSucceededPayment({ student, subscription, amountMinor = 16000 }) {
  counter += 1;
  return Payment.create({
    kind: 'subscription',
    provider: 'manual',
    student: student._id,
    subscription: subscription._id,
    amountMinor,
    currency: 'EGP',
    status: 'succeeded',
    manual: {
      method: 'instapay',
      transferReference: `US026-SRC-${Date.now()}-${counter}`,
    },
  });
}

async function createPendingRenewalPayment({ student, renewal, amountMinor = 16000 }) {
  counter += 1;
  return Payment.create({
    kind: 'subscription',
    provider: 'manual',
    student: student._id,
    subscription: renewal._id,
    amountMinor,
    currency: 'EGP',
    status: 'pending',
    manual: {
      method: 'instapay',
      transferReference: `US026-REN-${Date.now()}-${counter}`,
      submittedBy: student._id,
      submittedAt: new Date(),
    },
  });
}

async function createFutureSession({ circle, student, teacherId }) {
  return Session.create({
    circle: circle._id,
    teacher: teacherId,
    type: 'group_circle',
    status: 'accepted',
    scheduledAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
    duration: 60,
    attendance: [{ student: student._id, status: 'pending' }],
  });
}

function refundArgs(payment, adminUserId, tag) {
  return {
    paymentId: payment._id,
    refundReference: `US026-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    reason: 'Real rs0 proof: refund the renewal source while its manual renewal approval is in flight',
    adminUserId,
    req: null,
  };
}

function approvalArgs(payment, adminId) {
  return {
    paymentId: payment._id,
    adminId,
    action: 'approve',
    note: 'US-026 rs0 renewal approval race proof',
  };
}

function logSettled(label, settled) {
  const rejected = settled.filter((entry) => entry.status === 'rejected');
  if (rejected.length > 0) {
    console.error(`${label} rejections:`, rejected.map((entry) => ({
      message: entry.reason?.message,
      code: entry.reason?.code,
      labels: entry.reason?.errorLabels,
    })));
  }
  return {
    fulfilled: settled.filter((entry) => entry.status === 'fulfilled').map((entry) => entry.value),
    rejected,
  };
}

/**
 * Scenario 1 — source is LIVE; renewal approval and refund of the source race.
 *
 * Both transactions must take the same circle revision bump. Either order ends
 * with (b): source cancelled, clean seat, paid renewal parked in
 * awaiting_placement with no circle (never a queued/active renewal pointing at
 * a revoked seat). The circle must show exactly two committed bumps (one per
 * transaction), proving the approval participated in the same lock — without
 * the approval lock this assertion deterministically fails (version stays 1).
 */
async function scenarioConcurrentApprovalAndSourceRefund(adminId, iterations = 6) {
  const outcomes = { queuedThenDetached: 0, refundFirst: 0 };
  for (let index = 0; index < iterations; index += 1) {
    const student = await createStudent(`live-${index}`);
    const teacherId = oid();
    const circle = await createCircle({ label: `live-${index}`, teacherId, studentId: student._id });
    const source = await createSubscription({
      student, circle, teacherId, status: 'active', sessionsRemaining: 3, sessionsUsed: 5, totalAmountMinor: 15200,
    });
    const renewal = await createSubscription({
      student, circle, teacherId, status: 'payment_review', sessionsRemaining: 8, renewalOf: source._id,
    });
    const renewalPayment = await createPendingRenewalPayment({ student, renewal });
    await StudentSubscription.updateOne({ _id: renewal._id }, { $set: { payment: renewalPayment._id } });
    const sourcePayment = await createSucceededPayment({ student, subscription: source, amountMinor: 15200 });
    const futureSession = await createFutureSession({ circle, student, teacherId });

    const settled = await Promise.allSettled([
      processManualPaymentReview(approvalArgs(renewalPayment, adminId)),
      processPaymentRefund(refundArgs(sourcePayment, adminId, `LIVE-${index}`)),
    ]);
    const { fulfilled, rejected } = logSettled(`live iteration ${index}`, settled);
    assert.equal(rejected.length, 0, `iteration ${index}: both transactions must complete after write-conflict retry`);
    assert.equal(fulfilled.length, 2);

    const [sourceAfter, renewalAfter, circleAfter, userAfter, sessionAfter, renewalPaymentAfter, sourcePaymentAfter, audits] = await Promise.all([
      StudentSubscription.findById(source._id).lean(),
      StudentSubscription.findById(renewal._id).lean(),
      GroupCircle.findById(circle._id).lean(),
      User.findById(student._id).select('circle').lean(),
      Session.findById(futureSession._id).lean(),
      Payment.findById(renewalPayment._id).lean(),
      Payment.findById(sourcePayment._id).lean(),
      AdminAuditLog.find({
        entityId: { $in: [String(sourcePayment._id), String(renewalPayment._id)] },
        action: { $in: ['payment.refunded', 'payment.manual.approved'] },
      }).lean(),
    ]);

    const context = JSON.stringify({
      iteration: index,
      renewalStatus: renewalAfter?.status,
      renewalCircle: renewalAfter?.circle ? String(renewalAfter.circle) : null,
      circleVersion: circleAfter?.subscriptionUsageVersion,
      audits: audits.map((entry) => ({ action: entry.action, metadata: entry.metadata })),
    });

    assert.equal(sourceAfter.status, 'cancelled', context);
    assert.equal(sourceAfter.circle, null, context);
    assert.equal(sourcePaymentAfter.status, 'refunded', context);
    assert.equal(renewalPaymentAfter.status, 'succeeded', context);
    assert.equal(renewalPaymentAfter.refundedAmountMinor, 0, context);
    assert.ok(renewalAfter.paidAt instanceof Date, `paid entitlement must be recorded: ${context}`);
    assert.equal(renewalAfter.sessionsRemaining, 8, context);
    assert.equal(idEquals(renewalAfter.renewalOf, source._id), true, context);
    assert.equal(idEquals(renewalAfter.payment, renewalPayment._id), true, context);

    // Either order ends without any active/queued seat claim on the revoked seat.
    assert.equal(renewalAfter.status, 'awaiting_placement', context);
    assert.equal(renewalAfter.circle, null, `no circle reference may survive a revoked-seat approval: ${context}`);
    assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), false, context);
    assert.equal(userAfter.circle, undefined, context);
    assert.equal((sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id)), false, context);
    assert.equal(
      await StudentSubscription.countDocuments({ student: student._id, status: { $in: ['active', 'placed', 'paused', 'renewal_queued'] } }),
      0,
      `no live or queued renewal may remain: ${context}`
    );

    assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 2, `approval + refund must each take exactly one circle lock bump: ${context}`);

    const approvalAudit = audits.find((entry) => entry.action === 'payment.manual.approved');
    const refundAudit = audits.find((entry) => entry.action === 'payment.refunded');
    assert.ok(approvalAudit, `approval audit missing: ${context}`);
    assert.ok(refundAudit, `refund audit missing: ${context}`);
    assert.equal(refundAudit.metadata.circleSeatsRevoked, 1, context);
    assert.equal(Number(approvalAudit.metadata.queuedRenewalsDetached || 0), 0, context);
    if (refundAudit.metadata.queuedRenewalsDetached === 1) outcomes.queuedThenDetached += 1;
    else if (refundAudit.metadata.queuedRenewalsDetached === 0) outcomes.refundFirst += 1;
    else assert.fail(`unexpected queuedRenewalsDetached in ${context}`);
  }
  console.log('live-source race outcomes:', JSON.stringify(outcomes));
}

/**
 * Scenario 2 — source is COMPLETED (seat already released); approval may
 * auto-activate the renewal into the circle while the source is refunded.
 *
 * Expected final states:
 *   (a) active renewal WITH roster membership, User.circle and synced future
 *       attendance (approval seated the student before/while the source refund
 *       committed; the non-live completed source never releases that new seat);
 *   (b) no active renewal, paid renewal parked in awaiting_placement with no
 *       circle and a clean seat.
 * Anything else (active/queued renewal pointing at a circle without membership)
 * fails the proof.
 */
async function scenarioConcurrentApprovalAndCompletedSourceRefund(adminId, iterations = 6) {
  const outcomes = { activeWithValidSeat: 0, parkedCleanSeat: 0 };
  for (let index = 0; index < iterations; index += 1) {
    const student = await createStudent(`completed-${index}`);
    const teacherId = oid();
    const circle = await createCircle({ label: `completed-${index}`, teacherId, studentId: student._id, rosterIncludesStudent: false });
    const source = await createSubscription({
      student, circle, teacherId, status: 'completed', sessionsRemaining: 0, sessionsUsed: 8, totalAmountMinor: 15200,
      extra: { completedAt: new Date(Date.now() - 60 * 60 * 1000) },
    });
    const renewal = await createSubscription({
      student, circle, teacherId, status: 'payment_review', sessionsRemaining: 8, renewalOf: source._id,
    });
    const renewalPayment = await createPendingRenewalPayment({ student, renewal });
    await StudentSubscription.updateOne({ _id: renewal._id }, { $set: { payment: renewalPayment._id } });
    const sourcePayment = await createSucceededPayment({ student, subscription: source, amountMinor: 15200 });
    const futureSession = await createFutureSession({ circle, student, teacherId });

    const settled = await Promise.allSettled([
      processManualPaymentReview(approvalArgs(renewalPayment, adminId)),
      processPaymentRefund(refundArgs(sourcePayment, adminId, `COMPLETED-${index}`)),
    ]);
    const { rejected } = logSettled(`completed iteration ${index}`, settled);
    assert.equal(rejected.length, 0, `iteration ${index}: both transactions must complete`);

    const [renewalAfter, circleAfter, userAfter, sessionAfter, renewalPaymentAfter, sourceAfter] = await Promise.all([
      StudentSubscription.findById(renewal._id).lean(),
      GroupCircle.findById(circle._id).lean(),
      User.findById(student._id).select('circle').lean(),
      Session.findById(futureSession._id).lean(),
      Payment.findById(renewalPayment._id).lean(),
      StudentSubscription.findById(source._id).lean(),
    ]);

    const context = JSON.stringify({
      iteration: index,
      renewalStatus: renewalAfter?.status,
      renewalCircle: renewalAfter?.circle ? String(renewalAfter.circle) : null,
      sourceStatus: sourceAfter?.status,
      rosterHasStudent: (circleAfter?.students || []).some((id) => idEquals(id, student._id)),
      userCircle: userAfter?.circle ? String(userAfter.circle) : null,
      attendanceHasStudent: (sessionAfter?.attendance || []).some((entry) => idEquals(entry.student, student._id)),
      circleVersion: circleAfter?.subscriptionUsageVersion,
    });

    assert.equal(sourceAfter.status, 'cancelled', context);
    assert.equal(renewalPaymentAfter.status, 'succeeded', context);
    assert.ok(renewalAfter.paidAt instanceof Date, context);
    const rosterHasStudent = (circleAfter.students || []).some((id) => idEquals(id, student._id));
    const userHasCircle = idEquals(userAfter.circle, circle._id);
    const attendanceHasStudent = (sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id));

    if (renewalAfter.status === 'active') {
      assert.equal(idEquals(renewalAfter.circle, circle._id), true, `active renewal must point at its circle: ${context}`);
      assert.equal(rosterHasStudent, true, `active renewal requires circle membership: ${context}`);
      assert.equal(userHasCircle, true, `active renewal requires User.circle: ${context}`);
      assert.equal(attendanceHasStudent, true, `active renewal requires synced attendance: ${context}`);
      outcomes.activeWithValidSeat += 1;
    } else {
      assert.equal(renewalAfter.status, 'awaiting_placement', `unexpected renewal status: ${context}`);
      assert.equal(renewalAfter.circle, null, `parked renewal must not keep a circle reference: ${context}`);
      assert.equal(rosterHasStudent, false, `parked renewal leaves a clean roster: ${context}`);
      assert.equal(userHasCircle, false, `parked renewal leaves User.circle clean: ${context}`);
      assert.equal(attendanceHasStudent, false, `parked renewal leaves attendance clean: ${context}`);
      outcomes.parkedCleanSeat += 1;
    }
    assert.equal(
      await StudentSubscription.countDocuments({ student: student._id, status: 'renewal_queued' }),
      0,
      `no queued renewal may survive: ${context}`
    );
    // The approval always participates in the circle lock, so the revision is
    // bumped once by the approval (the completed-source refund is not a live
    // seat target and takes no circle lock).
    assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 1, context);
  }
  console.log('completed-source race outcomes:', JSON.stringify(outcomes));
}

/**
 * Scenario 3 — fail-closed approval audit: the circle revision bump taken
 * before the seat decision must roll back when the approval transaction aborts.
 */
async function scenarioApprovalAuditFailureRollsBackCircleLock(adminId) {
  const student = await createStudent('audit-fail');
  const teacherId = oid();
  const circle = await createCircle({ label: 'audit-fail', teacherId, studentId: student._id });
  const source = await createSubscription({
    student, circle, teacherId, status: 'active', sessionsRemaining: 2, sessionsUsed: 6, totalAmountMinor: 15200,
  });
  const renewal = await createSubscription({
    student, circle, teacherId, status: 'payment_review', sessionsRemaining: 8, renewalOf: source._id,
  });
  const renewalPayment = await createPendingRenewalPayment({ student, renewal });
  await StudentSubscription.updateOne({ _id: renewal._id }, { $set: { payment: renewalPayment._id } });
  const futureSession = await createFutureSession({ circle, student, teacherId });

  const originalAuditCreate = AdminAuditLog.create;
  AdminAuditLog.create = async () => {
    throw new Error('INJECTED_US026_AUDIT_OUTAGE');
  };
  let failure = null;
  try {
    await processManualPaymentReview(approvalArgs(renewalPayment, adminId));
  } catch (error) {
    failure = error;
  } finally {
    AdminAuditLog.create = originalAuditCreate;
  }

  const [paymentAfter, renewalAfter, sourceAfter, circleAfter, userAfter, sessionAfter] = await Promise.all([
    Payment.findById(renewalPayment._id).lean(),
    StudentSubscription.findById(renewal._id).lean(),
    StudentSubscription.findById(source._id).lean(),
    GroupCircle.findById(circle._id).lean(),
    User.findById(student._id).select('circle').lean(),
    Session.findById(futureSession._id).lean(),
  ]);

  assert.ok(failure, 'approval must fail when its audit write fails');
  assert.equal(failure.code, 'AUDIT_LOG_REQUIRED');
  assert.equal(paymentAfter.status, 'pending');
  assert.equal(paymentAfter.manual?.reviewedAt, undefined);
  assert.equal((paymentAfter.manual?.reviewAction), undefined);
  assert.equal(renewalAfter.status, 'payment_review');
  assert.equal(idEquals(renewalAfter.circle, circle._id), true);
  assert.equal(renewalAfter.renewalQueuedAt, undefined);
  assert.equal(renewalAfter.paidAt, undefined);
  assert.equal(sourceAfter.status, 'active');
  assert.equal(idEquals(sourceAfter.circle, circle._id), true);
  assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), true);
  assert.equal(idEquals(userAfter.circle, circle._id), true);
  assert.equal((sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id)), true);
  assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 0, 'the pre-decision circle revision bump must roll back with the aborted approval');
  const audits = await AdminAuditLog.find({ entityId: String(renewalPayment._id) }).lean();
  assert.equal(audits.length, 0);
}

async function withAdminRoutes(work) {
  const app = express();
  app.use(express.json());
  app.use('/api/admin/people', adminPeopleRouter);
  app.use('/api/subscriptions', subscriptionsRouter);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // This proof performs real DB setup between HTTP calls. Keep idle keep-alive
  // sockets open for the whole block so a slow machine cannot make fetch reuse
  // a socket the server already closed (reported as a transient "fetch failed").
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  try {
    return await work(`http://127.0.0.1:${server.address().port}`);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function patchAdminJson(baseUrl, urlPath, token, body) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

/**
 * Scenario 4 — admin seat-affecting routes against the real replica set:
 *   a) adminPeople set-status active on a stale circle reference must park the
 *      subscription in awaiting_placement and clear the circle;
 *   b) set-status active on a genuinely seated renewal activates it;
 *   c) lifecycle extend_sessions on a completed subscription with a stale
 *      circle reference must not reactivate it on that circle;
 *   d) lifecycle extend_sessions on a completed subscription whose seat is
 *      still real reactivates it;
 *   e) concurrent admin set-status active on a queued renewal + refund of its
 *      live source serializes on the circle lock and leaves either an active
 *      renewal with full membership/User.circle/attendance or a clean seat and
 *      a parked renewal — never an active/queued renewal without a seat.
 */
async function scenarioAdminLifecycleSeatGuardsOnRealDb() {
  const admin = await User.create({
    name: 'US-026 rs0 admin',
    email: `us026.admin.${Date.now()}@example.test`,
    phone: `+2013${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    password: 'RenewalRaceTest123!',
    role: 'admin',
    isActive: true,
  });
  const adminToken = generateAccessToken({
    _id: admin._id,
    email: admin.email,
    role: 'admin',
    refreshTokenVersion: 0,
  });

  const outcomes = { adminFirstActiveWithSeat: 0, refundFirstParkedCleanSeat: 0 };
  await withAdminRoutes(async (baseUrl) => {
    // (a) set-status active on a stale circle it does not own.
    {
      const student = await createStudent('admin-stale');
      const teacherId = oid();
      const circle = await createCircle({ label: 'admin-stale', teacherId, studentId: student._id, rosterIncludesStudent: false });
      const sub = await createSubscription({
        student, circle, teacherId, status: 'awaiting_placement', sessionsRemaining: 5, sessionsUsed: 3, totalAmountMinor: 15200,
      });
      const res = await patchAdminJson(baseUrl, `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`, adminToken, {
        action: 'set-status', status: 'active', reason: 'US-026 rs0 stale seat activation attempt',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.subscription.status, 'awaiting_placement');
      assert.equal(res.body.subscription.circle, null);
      const [subAfter, circleAfter, userAfter] = await Promise.all([
        StudentSubscription.findById(sub._id).lean(),
        GroupCircle.findById(circle._id).lean(),
        User.findById(student._id).select('circle').lean(),
      ]);
      assert.equal(subAfter.status, 'awaiting_placement');
      assert.equal(subAfter.circle, null);
      assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), false);
      assert.equal(userAfter.circle, undefined);
      assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 1, 'set-status must take exactly one circle lock bump');
    }

    // (b) set-status active on a circle the renewal truly owns (roster + User.circle).
    {
      const student = await createStudent('admin-seated');
      const teacherId = oid();
      const circle = await createCircle({ label: 'admin-seated', teacherId, studentId: student._id });
      const sub = await createSubscription({
        student, circle, teacherId, status: 'renewal_queued', sessionsRemaining: 8, totalAmountMinor: 16000,
      });
      const res = await patchAdminJson(baseUrl, `/api/admin/people/students/${student._id}/subscriptions/${sub._id}`, adminToken, {
        action: 'set-status', status: 'active', reason: 'US-026 rs0 activation of a genuinely seated renewal',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.subscription.status, 'active');
      assert.equal(idEquals(res.body.subscription.circle, circle._id), true);
      const [subAfter, circleAfter] = await Promise.all([
        StudentSubscription.findById(sub._id).lean(),
        GroupCircle.findById(circle._id).lean(),
      ]);
      assert.equal(subAfter.status, 'active');
      assert.equal(idEquals(subAfter.circle, circle._id), true);
      assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 1);
    }

    // (c) lifecycle extend_sessions on a completed subscription with a stale circle copy.
    {
      const student = await createStudent('lifecycle-stale');
      const teacherId = oid();
      const circle = await createCircle({ label: 'lifecycle-stale', teacherId, studentId: student._id, rosterIncludesStudent: false });
      const sub = await createSubscription({
        student, circle, teacherId, status: 'completed', sessionsRemaining: 0, sessionsUsed: 8, totalAmountMinor: 15200,
        extra: { completedAt: new Date(Date.now() - 3600000) },
      });
      const res = await patchAdminJson(baseUrl, `/api/subscriptions/admin/${sub._id}/lifecycle`, adminToken, {
        action: 'extend_sessions', sessions: 2, reason: 'US-026 rs0 stale completed circle extension attempt',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.after.status, 'awaiting_placement');
      assert.equal(res.body.after.circle, null);
      assert.equal(res.body.after.sessionsRemaining, 2);
      const [subAfter, circleAfter, userAfter, audit] = await Promise.all([
        StudentSubscription.findById(sub._id).lean(),
        GroupCircle.findById(circle._id).lean(),
        User.findById(student._id).select('circle').lean(),
        AdminAuditLog.findOne({ action: 'subscription.lifecycle.extend_sessions', entityId: String(sub._id) }).lean(),
      ]);
      assert.equal(subAfter.status, 'awaiting_placement');
      assert.equal(subAfter.circle, null);
      assert.equal(subAfter.sessionsRemaining, 2);
      assert.equal(subAfter.sessionCount, 10);
      assert.equal(subAfter.completedAt, undefined);
      assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), false);
      assert.equal(userAfter.circle, undefined);
      assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 1);
      assert.ok(audit, 'lifecycle audit must be written');
      assert.equal(audit.before.status, 'completed');
      assert.equal(audit.after.status, 'awaiting_placement');
    }

    // (d) lifecycle extend_sessions on a completed subscription whose seat is still real.
    {
      const student = await createStudent('lifecycle-seated');
      const teacherId = oid();
      const circle = await createCircle({ label: 'lifecycle-seated', teacherId, studentId: student._id });
      const sub = await createSubscription({
        student, circle, teacherId, status: 'completed', sessionsRemaining: 0, sessionsUsed: 8, totalAmountMinor: 15200,
        extra: { completedAt: new Date(Date.now() - 3600000) },
      });
      const res = await patchAdminJson(baseUrl, `/api/subscriptions/admin/${sub._id}/lifecycle`, adminToken, {
        action: 'extend_sessions', sessions: 2, reason: 'US-026 rs0 compensation for a seated subscription owner',
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.after.status, 'active');
      assert.equal(idEquals(res.body.after.circle, circle._id), true);
      const [subAfter, circleAfter] = await Promise.all([
        StudentSubscription.findById(sub._id).lean(),
        GroupCircle.findById(circle._id).lean(),
      ]);
      assert.equal(subAfter.status, 'active');
      assert.equal(idEquals(subAfter.circle, circle._id), true);
      assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 1);
    }

    // (e) concurrent admin set-status active vs refund of the live source.
    const adminUserId = oid();
    for (let index = 0; index < 4; index += 1) {
      const student = await createStudent(`admin-race-${index}`);
      const teacherId = oid();
      const circle = await createCircle({ label: `admin-race-${index}`, teacherId, studentId: student._id });
      const source = await createSubscription({
        student, circle, teacherId, status: 'active', sessionsRemaining: 3, sessionsUsed: 5, totalAmountMinor: 15200,
      });
      const renewal = await createSubscription({
        student, circle, teacherId, status: 'renewal_queued', sessionsRemaining: 8, renewalOf: source._id,
      });
      const renewalPayment = await createPendingRenewalPayment({ student, renewal });
      await StudentSubscription.updateOne({ _id: renewal._id }, { $set: { payment: renewalPayment._id, paidAt: new Date() } });
      const sourcePayment = await createSucceededPayment({ student, subscription: source, amountMinor: 15200 });
      const futureSession = await createFutureSession({ circle, student, teacherId });

      const [adminSettled, refundSettled] = await Promise.all([
        patchAdminJson(baseUrl, `/api/admin/people/students/${student._id}/subscriptions/${renewal._id}`, adminToken, {
          action: 'set-status', status: 'active', reason: 'US-026 rs0 concurrent admin activation against source refund',
        }).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        ),
        processPaymentRefund(refundArgs(sourcePayment, adminUserId, `ADMIN-RACE-${index}`)).then(
          (value) => ({ status: 'fulfilled', value }),
          (reason) => ({ status: 'rejected', reason })
        ),
      ]);
      assert.equal(adminSettled.status, 'fulfilled', String(adminSettled.reason?.stack || ''));
      assert.equal(refundSettled.status, 'fulfilled', String(refundSettled.reason?.stack || ''));
      assert.equal(adminSettled.value.status, 200, JSON.stringify(adminSettled.value.body));
      assert.equal(refundSettled.value.status, 'refunded');

      const [sourceAfter, renewalAfter, circleAfter, userAfter, sessionAfter] = await Promise.all([
        StudentSubscription.findById(source._id).lean(),
        StudentSubscription.findById(renewal._id).lean(),
        GroupCircle.findById(circle._id).lean(),
        User.findById(student._id).select('circle').lean(),
        Session.findById(futureSession._id).lean(),
      ]);
      const context = JSON.stringify({
        iteration: index,
        sourceStatus: sourceAfter?.status,
        renewalStatus: renewalAfter?.status,
        renewalCircle: renewalAfter?.circle ? String(renewalAfter.circle) : null,
        circleVersion: circleAfter?.subscriptionUsageVersion,
        adminBody: adminSettled.value.body,
      });
      assert.equal(sourceAfter.status, 'cancelled', context);
      const rosterHasStudent = (circleAfter.students || []).some((id) => idEquals(id, student._id));
      const userHasCircle = idEquals(userAfter.circle, circle._id);
      const attendanceHasStudent = (sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id));

      if (renewalAfter.status === 'active') {
        assert.equal(idEquals(renewalAfter.circle, circle._id), true, `active renewal must keep its circle: ${context}`);
        assert.equal(rosterHasStudent, true, `active renewal requires circle membership: ${context}`);
        assert.equal(userHasCircle, true, `active renewal requires User.circle: ${context}`);
        assert.equal(attendanceHasStudent, true, `active renewal requires synced attendance: ${context}`);
        assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 2, `admin + refund bumps expected: ${context}`);
        outcomes.adminFirstActiveWithSeat += 1;
      } else {
        assert.equal(renewalAfter.status, 'awaiting_placement', `unexpected renewal status: ${context}`);
        assert.equal(renewalAfter.circle, null, `parked renewal must not keep a circle reference: ${context}`);
        assert.equal(rosterHasStudent, false, `parked renewal must leave a clean roster: ${context}`);
        assert.equal(userHasCircle, false, `parked renewal must leave User.circle clean: ${context}`);
        assert.equal(attendanceHasStudent, false, `parked renewal must leave attendance clean: ${context}`);
        assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 1, `refund bumped; admin retry had no circle to lock: ${context}`);
        outcomes.refundFirstParkedCleanSeat += 1;
      }
    }
  });
  console.log('admin set-status vs refund outcomes:', JSON.stringify(outcomes));
}

async function main() {
  let exitCode = 0;
  const connected = await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 }).then(() => true).catch((error) => {
    console.error('Could not connect to MongoDB:', error.message);
    exitCode = 1;
    return false;
  });
  if (!connected) {
    process.exitCode = exitCode;
    return;
  }

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName, 'This test needs a replica set (transactions are required)');
    assert.ok(hello.isWritablePrimary, 'This test needs the replica-set primary');
    console.log(`Connected to replica set ${hello.setName}, disposable database ${databaseName}`);

    const adminId = oid();
    await scenarioConcurrentApprovalAndSourceRefund(adminId);
    console.log('PASS scenario 1 — concurrent live-source renewal approval + source refund serialize on the circle lock: paid renewal parked with no circle, clean seat, two circle bumps');

    await scenarioConcurrentApprovalAndCompletedSourceRefund(adminId);
    console.log('PASS scenario 2 — concurrent completed-source approval + source refund leaves either an active renewal with membership/User.circle/attendance or a parked paid renewal on a clean seat');

    await scenarioApprovalAuditFailureRollsBackCircleLock(adminId);
    console.log('PASS scenario 3 — approval audit failure rolls back the circle revision bump and every seat/payment mutation');

    await scenarioAdminLifecycleSeatGuardsOnRealDb();
    console.log('PASS scenario 4 — real-DB admin set-status/lifecycle guards: stale circles park with no seat, valid seats activate, concurrent set-status vs refund never leaves an active renewal without membership');
  } catch (error) {
    console.error('RS0 US-026 TEST FAILED:', error?.stack || error?.message || error);
    exitCode = 1;
  } finally {
    try { await mongoose.connection.dropDatabase(); } catch {}
    await mongoose.disconnect().catch(() => {});
    process.exitCode = exitCode;
  }
}

main();
