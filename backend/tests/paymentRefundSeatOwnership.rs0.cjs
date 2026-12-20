'use strict';

/**
 * Real MongoDB replica-set regression proof for US-019 refund seat invariants.
 *
 * This file intentionally does NOT end in `.test.cjs`, so the default
 * `npm test` suite (which runs without a database) does not discover it.
 * Run it explicitly against a disposable test database on a replica set:
 *
 *   node tests/paymentRefundSeatOwnership.rs0.cjs mongodb://127.0.0.1:27017/wahy_refund_seat_test_<unique>
 *   RS0_TEST_MONGODB_URI=... node tests/paymentRefundSeatOwnership.rs0.cjs
 *
 * The target database name must look disposable (test|e2e|playwright), the
 * server must be a writable replica-set primary, and ONLY that database is
 * dropped at the end. No `.env` file is read by this script.
 */

const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const User = require('../models/User');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const Payment = require('../models/Payment');
const AdminAuditLog = require('../models/AdminAuditLog');
const { processPaymentRefund } = require('../services/paymentRefund');

const uri = process.argv[2] || process.env.RS0_TEST_MONGODB_URI || '';
const databaseName = decodeURIComponent(String(uri).split('?')[0].split('/').pop() || '');
if (!uri || !/(test|e2e|playwright)/i.test(databaseName)) {
  console.error('Refusing to run: pass a disposable test database URI whose name contains test/e2e/playwright.');
  process.exit(2);
}

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);
let counter = 0;

async function createStudent(label) {
  counter += 1;
  return User.create({
    name: `Refund Seat ${label} ${counter}`,
    email: `refund.seat.${label}.${Date.now()}.${counter}@example.test`,
    phone: `+2010${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    password: 'RefundSeatTest123!',
    role: 'student',
    age: 21,
    gender: 'male',
    isActive: true,
  });
}

async function createPayment({ student, subscription }) {
  counter += 1;
  return Payment.create({
    kind: 'subscription',
    provider: 'manual',
    student: student._id,
    subscription: subscription._id,
    amountMinor: 20000,
    currency: 'EGP',
    status: 'succeeded',
    manual: {
      method: 'instapay',
      transferReference: `TRX-REFUND-${Date.now()}-${counter}`,
    },
  });
}

async function createSubscription({ student, circle, status, sessionsRemaining, renewalOf = null, extra = {} }) {
  return StudentSubscription.create({
    student: student._id,
    circle: circle._id,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining,
    pricePerSessionMinor: 1900,
    totalAmountMinor: 20000,
    currency: 'EGP',
    status,
    renewalOf,
    ...extra,
  });
}

async function createFutureSession({ circle, student, teacherId }) {
  return Session.create({
    circle: circle._id,
    teacher: teacherId,
    type: 'group_circle',
    status: 'accepted',
    scheduledAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
    duration: 60,
    attendance: [{ student: student._id, status: 'pending' }],
  });
}

function refundArgs(payment, adminUserId, tag) {
  return {
    paymentId: payment._id,
    refundReference: `RS0-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    reason: 'اختبار حقيقي على مجموعة النسخ المتماثلة لسلامة مقعد الحلقة عند الاسترداد',
    adminUserId,
    req: null,
  };
}

async function scenarioQueuedRenewalDetachesOnSourceRefund(adminUserId) {
  const student = await createStudent('detach');
  const teacherId = oid();
  const circle = await GroupCircle.create({
    name: `Refund detach circle ${Date.now()}`,
    teacher: teacherId,
    gender: 'men',
    students: [student._id],
    capacity: 20,
    status: 'active',
    subscriptionPlanKey: 'focused',
  });
  await User.updateOne({ _id: student._id }, { $set: { circle: circle._id } });

  const source = await createSubscription({
    student,
    circle,
    status: 'active',
    sessionsRemaining: 3,
  });
  const renewalPayment = await Payment.create({
    kind: 'subscription',
    provider: 'manual',
    student: student._id,
    subscription: oid(),
    amountMinor: 15200,
    currency: 'EGP',
    status: 'succeeded',
    manual: { method: 'instapay', transferReference: `TRX-RENEWAL-${Date.now()}-${++counter}` },
  });
  const paidAt = new Date('2026-12-01T10:00:00.000Z');
  const renewalQueuedAt = new Date('2026-12-01T10:05:00.000Z');
  const renewal = await createSubscription({
    student,
    circle,
    status: 'renewal_queued',
    sessionsRemaining: 8,
    renewalOf: source._id,
    extra: {
      payment: renewalPayment._id,
      paidAt,
      renewalQueuedAt,
    },
  });
  await Payment.updateOne({ _id: renewalPayment._id }, { $set: { subscription: renewal._id } });
  const sourcePayment = await createPayment({ student, subscription: source });
  const futureSession = await createFutureSession({ circle, student, teacherId });

  const result = await processPaymentRefund(refundArgs(sourcePayment, adminUserId, 'DETACH'));

  const [sourceAfter, renewalAfter, circleAfter, userAfter, sessionAfter, renewalPaymentAfter, auditAfter] = await Promise.all([
    StudentSubscription.findById(source._id).lean(),
    StudentSubscription.findById(renewal._id).lean(),
    GroupCircle.findById(circle._id).lean(),
    User.findById(student._id).select('circle').lean(),
    Session.findById(futureSession._id).lean(),
    Payment.findById(renewalPayment._id).lean(),
    AdminAuditLog.findOne({ entityType: 'payment', entityId: String(sourcePayment._id), action: 'payment.refunded' }).lean(),
  ]);

  assert.equal(result.status, 'refunded');
  assert.equal(result.circleSeatsRevoked, 1);
  assert.equal(result.queuedRenewalsDetached, 1);
  assert.equal(sourceAfter.status, 'cancelled');
  assert.equal(sourceAfter.circle, null);
  assert.equal(renewalAfter.status, 'awaiting_placement');
  assert.equal(renewalAfter.circle, null);
  assert.equal(idEquals(renewalAfter.renewalOf, source._id), true);
  assert.equal(renewalAfter.sessionsRemaining, 8);
  assert.equal(idEquals(renewalAfter.payment, renewalPayment._id), true);
  assert.equal(new Date(renewalAfter.paidAt).getTime(), paidAt.getTime());
  assert.equal(new Date(renewalAfter.renewalQueuedAt).getTime(), renewalQueuedAt.getTime());
  assert.equal(renewalPaymentAfter.status, 'succeeded');
  assert.equal(Number(renewalPaymentAfter.refundedAmountMinor || 0), 0);
  assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), false);
  assert.equal(userAfter.circle, undefined);
  assert.equal((sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id)), false);
  assert.ok(auditAfter, 'refund audit entry must exist');
  assert.equal(auditAfter.metadata.circleSeatsRevoked, 1);
  assert.equal(auditAfter.metadata.queuedRenewalsDetached, 1);
  assert.deepEqual(auditAfter.metadata.queuedRenewalSubscriptionIds, [String(renewal._id)]);
  assert.equal(circleAfter.subscriptionUsageVersion, 1);
}

async function scenarioConcurrentRefundsRevokeSeatExactlyOnce(adminUserId) {
  const student = await createStudent('concurrent');
  const teacherId = oid();
  const circle = await GroupCircle.create({
    name: `Refund concurrent circle ${Date.now()}`,
    teacher: teacherId,
    gender: 'men',
    students: [student._id],
    capacity: 20,
    status: 'active',
    subscriptionPlanKey: 'focused',
  });
  await User.updateOne({ _id: student._id }, { $set: { circle: circle._id } });

  const subA = await createSubscription({ student, circle, status: 'active', sessionsRemaining: 2 });
  const subB = await createSubscription({ student, circle, status: 'active', sessionsRemaining: 5 });
  const payA = await createPayment({ student, subscription: subA });
  const payB = await createPayment({ student, subscription: subB });
  const futureSession = await createFutureSession({ circle, student, teacherId });

  const settled = await Promise.allSettled([
    processPaymentRefund(refundArgs(payA, adminUserId, 'CONCURRENT-A')),
    processPaymentRefund(refundArgs(payB, adminUserId, 'CONCURRENT-B')),
  ]);
  const fulfilled = settled.filter((entry) => entry.status === 'fulfilled').map((entry) => entry.value);
  const rejected = settled.filter((entry) => entry.status === 'rejected');
  if (rejected.length > 0) {
    console.error('concurrent refund rejections:', rejected.map((entry) => ({
      code: entry.reason?.code,
      message: entry.reason?.message,
      labels: entry.reason?.errorLabels,
    })));
  }

  const [subAAfter, subBAfter, circleAfter, userAfter, sessionAfter, audits, versionAfter] = await Promise.all([
    StudentSubscription.findById(subA._id).lean(),
    StudentSubscription.findById(subB._id).lean(),
    GroupCircle.findById(circle._id).lean(),
    User.findById(student._id).select('circle').lean(),
    Session.findById(futureSession._id).lean(),
    AdminAuditLog.find({ entityType: 'payment', entityId: { $in: [String(payA._id), String(payB._id)] }, action: 'payment.refunded' }).lean(),
    GroupCircle.findById(circle._id).select('subscriptionUsageVersion').lean(),
  ]);

  console.log('concurrent summary:', JSON.stringify({
    fulfilled: fulfilled.map((r) => ({ status: r.status, circleSeatsRevoked: r.circleSeatsRevoked })),
    rejected: rejected.length,
    circleStudents: (circleAfter.students || []).map(String),
    userCircle: userAfter.circle ? String(userAfter.circle) : null,
    auditCircleSeatsRevoked: audits.map((entry) => entry.metadata.circleSeatsRevoked),
    subscriptionUsageVersion: versionAfter?.subscriptionUsageVersion,
  }));

  assert.equal(rejected.length, 0, 'both concurrent refunds should complete after write-conflict retry');
  assert.equal(fulfilled.length, 2);
  assert.equal(subAAfter.status, 'cancelled');
  assert.equal(subBAfter.status, 'cancelled');
  assert.equal(subAAfter.circle, null);
  assert.equal(subBAfter.circle, null);
  assert.equal(
    fulfilled.reduce((sum, result) => sum + Number(result.circleSeatsRevoked || 0), 0),
    1,
    'exactly one concurrent refund must release the shared circle seat'
  );
  assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), false, 'circle roster must not retain the refunded student');
  assert.equal(userAfter.circle, undefined, 'User.circle must be unset once both live subscriptions are refunded');
  assert.equal(
    (sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id)),
    false,
    'future attendance must be removed once both live subscriptions are refunded'
  );
  assert.equal(audits.length, 2, 'both refunds must be audited');
  assert.equal(
    audits.reduce((sum, entry) => sum + Number(entry.metadata.circleSeatsRevoked || 0), 0),
    1,
    'audit metadata must record exactly one seat revocation across the two refunds'
  );
  assert.equal(
    Number(versionAfter?.subscriptionUsageVersion || 0),
    2,
    'both committed refunds must take exactly one circle serialization write each'
  );
}

async function scenarioAuditFailureRollsBackCircleSerializationWrite(adminUserId) {
  const student = await createStudent('auditfail');
  const teacherId = oid();
  const circle = await GroupCircle.create({
    name: `Refund audit rollback circle ${Date.now()}`,
    teacher: teacherId,
    gender: 'men',
    students: [student._id],
    capacity: 20,
    status: 'active',
    subscriptionPlanKey: 'focused',
  });
  await User.updateOne({ _id: student._id }, { $set: { circle: circle._id } });

  const subscription = await createSubscription({ student, circle, status: 'active', sessionsRemaining: 4 });
  const payment = await createPayment({ student, subscription });
  const futureSession = await createFutureSession({ circle, student, teacherId });

  const originalAuditCreate = AdminAuditLog.create;
  AdminAuditLog.create = async () => {
    throw new Error('INJECTED_AUDIT_OUTAGE');
  };
  let failure = null;
  try {
    await processPaymentRefund(refundArgs(payment, adminUserId, 'AUDIT-FAIL'));
  } catch (error) {
    failure = error;
  } finally {
    AdminAuditLog.create = originalAuditCreate;
  }

  const [paymentAfter, subAfter, circleAfter, userAfter, sessionAfter] = await Promise.all([
    Payment.findById(payment._id).lean(),
    StudentSubscription.findById(subscription._id).lean(),
    GroupCircle.findById(circle._id).lean(),
    User.findById(student._id).select('circle').lean(),
    Session.findById(futureSession._id).lean(),
  ]);

  assert.ok(failure, 'refund must fail when the audit write fails');
  assert.equal(failure.code, 'AUDIT_LOG_REQUIRED');
  assert.equal(paymentAfter.status, 'succeeded');
  assert.equal(Number(paymentAfter.refundedAmountMinor || 0), 0);
  assert.equal((paymentAfter.refunds || []).length, 0);
  assert.equal(subAfter.status, 'active');
  assert.equal(idEquals(subAfter.circle, circle._id), true);
  assert.equal((circleAfter.students || []).some((id) => idEquals(id, student._id)), true);
  assert.equal(idEquals(userAfter.circle, circle._id), true);
  assert.equal((sessionAfter.attendance || []).some((entry) => idEquals(entry.student, student._id)), true);
  assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 0, 'the pre-audit circle revision bump must roll back with the aborted transaction');
  const audits = await AdminAuditLog.find({ entityType: 'payment', entityId: String(payment._id) }).lean();
  assert.equal(audits.length, 0);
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
    console.log(`Connected to replica set ${hello.setName}, database ${databaseName}`);

    const adminUserId = oid();
    await scenarioQueuedRenewalDetachesOnSourceRefund(adminUserId);
    console.log('PASS scenario 1 — live source refund detaches its paid queued renewal to awaiting_placement');

    await scenarioConcurrentRefundsRevokeSeatExactlyOnce(adminUserId);
    console.log('PASS scenario 2 — concurrent refunds of two live subscriptions release the shared seat exactly once');

    await scenarioAuditFailureRollsBackCircleSerializationWrite(adminUserId);
    console.log('PASS scenario 3 — audit failure rolls back the circle serialization write and every domain mutation');
  } catch (error) {
    console.error('RS0 TEST FAILED:', error?.stack || error?.message || error);
    exitCode = 1;
  } finally {
    try { await mongoose.connection.dropDatabase(); } catch {}
    await mongoose.disconnect().catch(() => {});
    process.exitCode = exitCode;
  }
}

main();
