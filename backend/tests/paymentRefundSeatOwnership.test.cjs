'use strict';

/**
 * US-019 — refunding a renewal/queued/awaiting-placement subscription must not
 * eject the student from the circle seat still owned by another subscription.
 *
 * These are service-level behavioral tests with in-memory model doubles (no
 * MongoDB connection is opened or required): `processPaymentRefund` runs for
 * real, and the stubs record every subscription/circle/user/session write so
 * the assertions prove both the resulting state and the absence of seat writes.
 * The companion real replica-set proof (explicit run, not part of `npm test`)
 * lives in `paymentRefundSeatOwnership.rs0.cjs`.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const Payment = require('../models/Payment');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const User = require('../models/User');
const Session = require('../models/Session');
const AdminAuditLog = require('../models/AdminAuditLog');
const { processPaymentRefund } = require('../services/paymentRefund');

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);
const includesId = (ids, id) => (ids || []).some((entry) => idEquals(entry, id));
const attendanceIncludes = (session, studentId) => (session.attendance || [])
  .some((entry) => idEquals(entry.student, studentId));

function createQuery(value) {
  const query = {
    select() { return query; },
    session() { return query; },
    lean: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    catch: (reject) => Promise.resolve(value).catch(reject),
  };
  return query;
}

function matches(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    const value = doc[key];
    if (
      condition
      && typeof condition === 'object'
      && !Array.isArray(condition)
      && !(condition instanceof Date)
      && !(condition instanceof mongoose.Types.ObjectId)
    ) {
      if ('$in' in condition && !condition.$in.map(String).includes(String(value))) return false;
      if ('$nin' in condition && condition.$nin.map(String).includes(String(value))) return false;
      if ('$ne' in condition && String(value ?? '') === String(condition.$ne ?? '')) return false;
      if ('$exists' in condition && ((value !== undefined && value !== null) !== condition.$exists)) return false;
      if ('$gt' in condition) {
        const left = value instanceof Date ? value.getTime() : value;
        const right = condition.$gt instanceof Date ? condition.$gt.getTime() : condition.$gt;
        if (!(left > right)) return false;
      }
    } else if (condition === null) {
      if (value !== null && value !== undefined) return false;
    } else if (String(value ?? '') !== String(condition)) {
      return false;
    }
  }
  return true;
}

function installRefundHarness(state) {
  const originals = [];
  const patch = (target, key, replacement) => {
    originals.push([target, key, target[key]]);
    target[key] = replacement;
  };
  const calls = {
    subscriptionWrites: [],
    subscriptionManyWrites: [],
    circleWrites: [],
    circleLocks: [],
    circlePulls: [],
    userWrites: [],
    sessionWrites: [],
    audits: [],
    paymentSaves: [],
    holderQueries: [],
    queuedRenewalQueries: [],
    transactions: 0,
    sequence: [],
  };
  const payments = state.payments || [state.payment];
  const subscriptions = state.subscriptions;
  const circles = state.circles || [state.circle];
  const users = state.users || [state.user];
  const sessions = state.sessions || [];

  for (const payment of payments) {
    payment.save = async function save(opts) {
      calls.paymentSaves.push({
        paymentId: String(this._id),
        status: this.status,
        refundedAmountMinor: this.refundedAmountMinor,
        opts,
      });
      calls.sequence.push({ type: 'paymentSave', paymentId: String(this._id) });
      return this;
    };
  }

  // Simulate a connected database so the refund takes its in-transaction
  // GroupCircle serialization write before reading co-tenants.
  patch(mongoose.connection, 'readyState', 1);

  patch(Payment, 'findById', (id) => createQuery(payments.find((row) => idEquals(row._id, id)) || null));

  patch(StudentSubscription, 'findById', (id) => createQuery(
    subscriptions.find((row) => idEquals(row._id, id)) || null
  ));
  patch(StudentSubscription, 'find', (filter = {}) => {
    const hits = subscriptions.filter((row) => matches(row, filter));
    const entry = { filter, hits: hits.map((row) => String(row._id)) };
    if (filter.status === 'renewal_queued') {
      calls.queuedRenewalQueries.push(entry);
      calls.sequence.push({ type: 'queuedRenewalQuery', filter });
    } else if (Array.isArray(filter.status?.$in)) {
      calls.holderQueries.push(entry);
      calls.sequence.push({ type: 'holderQuery', filter });
    }
    return createQuery(hits);
  });
  patch(StudentSubscription, 'updateOne', async (filter, update) => {
    const target = subscriptions.find((row) => matches(row, filter));
    calls.subscriptionWrites.push({ filter, update });
    calls.sequence.push({ type: 'subscriptionUpdate', filter, update });
    if (!target) return { modifiedCount: 0 };
    if (update.$set) Object.assign(target, update.$set);
    if (update.$unset) {
      for (const [key, flag] of Object.entries(update.$unset)) {
        if (flag) delete target[key];
      }
    }
    return { modifiedCount: 1 };
  });
  patch(StudentSubscription, 'updateMany', async (filter, update) => {
    const targets = subscriptions.filter((row) => matches(row, filter));
    calls.subscriptionManyWrites.push({ filter, update });
    calls.sequence.push({ type: 'queuedRenewalDetach', filter, update });
    for (const target of targets) {
      if (update.$set) Object.assign(target, update.$set);
      if (update.$unset) {
        for (const [key, flag] of Object.entries(update.$unset)) {
          if (flag) delete target[key];
        }
      }
    }
    return { modifiedCount: targets.length };
  });

  patch(GroupCircle, 'updateOne', async (filter, update) => {
    const target = circles.find((row) => matches(row, filter));
    calls.circleWrites.push({ filter, update });
    if (update.$inc) {
      calls.circleLocks.push({ filter, update });
      calls.sequence.push({ type: 'circleLock', circleId: String(filter._id), update });
      if (target) {
        target.subscriptionUsageVersion = Number(target.subscriptionUsageVersion || 0)
          + Number(update.$inc.subscriptionUsageVersion || 0);
      }
      return { modifiedCount: target ? 1 : 0 };
    }
    if (update.$pull && update.$pull.students !== undefined) {
      calls.circlePulls.push({ filter, update });
      calls.sequence.push({ type: 'circlePull', circleId: String(filter._id), studentId: String(update.$pull.students) });
      if (target) {
        target.students = (target.students || []).filter((id) => !idEquals(id, update.$pull.students));
      }
    }
    return { modifiedCount: target ? 1 : 0 };
  });
  patch(User, 'updateOne', async (filter, update) => {
    const target = users.find((row) => matches(row, filter));
    calls.userWrites.push({ filter, update });
    calls.sequence.push({ type: 'userCircleUnset', filter, update });
    if (!target) return { modifiedCount: 0 };
    if (update.$unset && update.$unset.circle) delete target.circle;
    return { modifiedCount: 1 };
  });
  patch(Session, 'updateMany', async (filter, update) => {
    calls.sessionWrites.push({ filter, update });
    calls.sequence.push({ type: 'sessionAttendancePull', filter, update });
    let modifiedCount = 0;
    for (const session of sessions) {
      if (!matches(session, filter)) continue;
      const before = (session.attendance || []).length;
      const pullStudent = update.$pull?.attendance?.student;
      session.attendance = (session.attendance || [])
        .filter((entry) => !idEquals(entry.student, pullStudent));
      if (session.attendance.length !== before) modifiedCount += 1;
    }
    return { modifiedCount };
  });

  patch(AdminAuditLog, 'create', async (payload) => {
    const entry = Array.isArray(payload) ? payload[0] : payload;
    calls.audits.push(entry);
    calls.sequence.push({ type: 'audit', action: entry.action });
    return Array.isArray(payload) ? [entry] : entry;
  });
  patch(mongoose, 'startSession', async () => ({
    async withTransaction(work) {
      calls.transactions += 1;
      return work();
    },
    async endSession() {},
  }));

  return {
    calls,
    subscriptions,
    circles,
    users,
    sessions,
    restore() {
      while (originals.length > 0) {
        const [target, key, original] = originals.pop();
        target[key] = original;
      }
    },
  };
}

function makePayment({ subscriptionId, studentId, amountMinor = 20000, refundedAmountMinor = 0 }) {
  return {
    _id: oid(),
    kind: 'subscription',
    provider: 'manual',
    status: refundedAmountMinor > 0 ? 'partially_refunded' : 'succeeded',
    amountMinor,
    refundedAmountMinor,
    currency: 'EGP',
    student: studentId,
    subscription: subscriptionId,
    refunds: [],
  };
}

function makeSessions(circleId, studentIds) {
  return [
    {
      _id: oid(),
      circle: circleId,
      status: 'accepted',
      scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      attendance: studentIds.map((studentId) => ({ student: studentId, status: 'pending' })),
    },
    {
      _id: oid(),
      circle: circleId,
      status: 'completed',
      scheduledAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      attendance: studentIds.map((studentId) => ({ student: studentId, status: 'attended' })),
    },
  ];
}

function refundArgs(paymentId, extra = {}) {
  return {
    paymentId,
    refundReference: 'REV-SEAT-001',
    reason: 'استرداد تجريبي لحماية مقعد الحلقة الأصلية للطالب',
    adminUserId: oid(),
    ...extra,
  };
}

for (const status of ['renewal_queued', 'awaiting_placement']) {
  test(`US-019: full refund of a ${status} subscription keeps the original active seat`, async () => {
    const studentId = oid();
    const circleId = oid();
    const sourceId = oid();
    const renewalId = oid();
    const circle = { _id: circleId, students: [studentId] };
    const user = { _id: studentId, circle: circleId };
    const sessions = makeSessions(circleId, [studentId]);
    const source = {
      _id: sourceId,
      student: studentId,
      circle: circleId,
      status: 'active',
      sessionsRemaining: 3,
      renewalOf: null,
    };
    const renewal = {
      _id: renewalId,
      student: studentId,
      circle: circleId,
      status,
      sessionsRemaining: 8,
      renewalOf: sourceId,
    };
    const payment = makePayment({ subscriptionId: renewalId, studentId });
    const harness = installRefundHarness({ payment, subscriptions: [source, renewal], circle, user, sessions });

    try {
      const result = await processPaymentRefund(refundArgs(payment._id));

      assert.equal(result.status, 'refunded');
      assert.equal(result.revokeAccess, true);
      assert.equal(result.circleSeatsRevoked, 0);
      assert.equal(result.queuedRenewalsDetached, 0);
      assert.equal(payment.status, 'refunded');
      assert.equal(payment.refundedAmountMinor, 20000);

      // The refunded renewal record is cancelled so it can never activate later.
      assert.equal(renewal.status, 'cancelled');
      assert.equal(renewal.circle, null);
      assert.ok(renewal.cancelledAt instanceof Date);

      // The original active subscription still owns the seat untouched.
      assert.equal(source.status, 'active');
      assert.equal(source.circle, circleId);
      assert.equal(source.sessionsRemaining, 3);
      assert.equal(includesId(circle.students, studentId), true);
      assert.equal(user.circle, circleId);
      assert.equal(attendanceIncludes(sessions[0], studentId), true);
      assert.equal(attendanceIncludes(sessions[1], studentId), true);

      // No circle/user/session mutation was even attempted.
      assert.equal(harness.calls.circleWrites.length, 0);
      assert.equal(harness.calls.circleLocks.length, 0);
      assert.equal(harness.calls.circlePulls.length, 0);
      assert.equal(harness.calls.userWrites.length, 0);
      assert.equal(harness.calls.sessionWrites.length, 0);
      assert.equal(harness.calls.queuedRenewalQueries.length, 0);
      assert.equal(harness.calls.subscriptionManyWrites.length, 0);

      const audit = harness.calls.audits.find((entry) => entry.action === 'payment.refunded');
      assert.ok(audit, 'full refund must be audited');
      assert.equal(audit.metadata.circleSeatsRevoked, 0);
    } finally {
      harness.restore();
    }
  });
}

test('US-019: refunding an older completed subscription does not eject the student whose active renewal holds the seat', async () => {
  const studentId = oid();
  const circleId = oid();
  const oldId = oid();
  const activeRenewalId = oid();
  const circle = { _id: circleId, students: [studentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId]);
  const oldCompleted = {
    _id: oldId,
    student: studentId,
    circle: circleId,
    status: 'completed',
    sessionsRemaining: 0,
  };
  const activeRenewal = {
    _id: activeRenewalId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 6,
    renewalOf: oldId,
  };
  const payment = makePayment({ subscriptionId: oldId, studentId });
  const harness = installRefundHarness({
    payment,
    subscriptions: [oldCompleted, activeRenewal],
    circle,
    user,
    sessions,
  });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id));

    assert.equal(result.status, 'refunded');
    assert.equal(result.circleSeatsRevoked, 0);
    assert.equal(result.queuedRenewalsDetached, 0);
    assert.equal(oldCompleted.status, 'cancelled');
    assert.equal(oldCompleted.circle, null);
    assert.equal(activeRenewal.status, 'active');
    assert.equal(activeRenewal.circle, circleId);
    assert.equal(activeRenewal.sessionsRemaining, 6);
    assert.equal(includesId(circle.students, studentId), true);
    assert.equal(user.circle, circleId);
    assert.equal(attendanceIncludes(sessions[0], studentId), true);
    assert.equal(harness.calls.circleWrites.length, 0);
    assert.equal(harness.calls.circleLocks.length, 0);
    assert.equal(harness.calls.circlePulls.length, 0);
    assert.equal(harness.calls.userWrites.length, 0);
    assert.equal(harness.calls.sessionWrites.length, 0);
    assert.equal(harness.calls.queuedRenewalQueries.length, 0);
  } finally {
    harness.restore();
  }
});

test('US-019: full refund of an active subscription releases the seat when no other live subscription holds that circle', async () => {
  const studentId = oid();
  const otherStudentId = oid();
  const circleId = oid();
  const otherCircleId = oid();
  const activeId = oid();
  const oldCompletedId = oid();
  const otherCircleSubId = oid();
  const circle = { _id: circleId, students: [studentId, otherStudentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId, otherStudentId]);
  const active = {
    _id: activeId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 3,
  };
  const oldCompleted = {
    _id: oldCompletedId,
    student: studentId,
    circle: circleId,
    status: 'completed',
    sessionsRemaining: 0,
  };
  const otherCircleSub = {
    _id: otherCircleSubId,
    student: studentId,
    circle: otherCircleId,
    status: 'active',
    sessionsRemaining: 4,
  };
  const payment = makePayment({ subscriptionId: activeId, studentId });
  const harness = installRefundHarness({
    payment,
    subscriptions: [active, oldCompleted, otherCircleSub],
    circle,
    user,
    sessions,
  });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id));

    assert.equal(result.status, 'refunded');
    assert.equal(result.circleSeatsRevoked, 1);
    assert.equal(result.queuedRenewalsDetached, 0);

    assert.equal(active.status, 'cancelled');
    assert.equal(active.circle, null);
    assert.ok(active.cancelledAt instanceof Date);
    assert.equal(oldCompleted.status, 'completed');
    assert.equal(otherCircleSub.status, 'active');
    assert.equal(otherCircleSub.circle, otherCircleId);

    assert.equal(includesId(circle.students, studentId), false);
    assert.equal(includesId(circle.students, otherStudentId), true);
    assert.equal(user.circle, undefined);
    assert.equal(attendanceIncludes(sessions[0], studentId), false);
    assert.equal(attendanceIncludes(sessions[0], otherStudentId), true);
    assert.equal(
      attendanceIncludes(sessions[1], studentId),
      true,
      'past/completed session attendance must not be rewritten'
    );

    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circlePulls.length, 1);
    assert.equal(idEquals(harness.calls.circlePulls[0].update.$pull.students, studentId), true);
    assert.equal(harness.calls.userWrites.length, 1);
    assert.equal(idEquals(harness.calls.userWrites[0].filter._id, studentId), true);
    assert.equal(idEquals(harness.calls.userWrites[0].filter.circle, circleId), true);
    assert.deepEqual(harness.calls.userWrites[0].update, { $unset: { circle: 1 } });
    assert.equal(harness.calls.sessionWrites.length, 1);
    const sessionWrite = harness.calls.sessionWrites[0];
    assert.equal(idEquals(sessionWrite.filter.circle, circleId), true);
    assert.deepEqual(sessionWrite.filter.status, { $in: ['pending', 'accepted'] });
    assert.ok(sessionWrite.filter.scheduledAt.$gt instanceof Date);
    assert.equal(idEquals(sessionWrite.update.$pull.attendance.student, studentId), true);
  } finally {
    harness.restore();
  }
});

test('US-019: full refund of a placed subscription still frees its forming-circle seat', async () => {
  const studentId = oid();
  const circleId = oid();
  const placedId = oid();
  const circle = { _id: circleId, students: [studentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId]);
  const placed = {
    _id: placedId,
    student: studentId,
    circle: circleId,
    status: 'placed',
    sessionsRemaining: 8,
  };
  const payment = makePayment({ subscriptionId: placedId, studentId });
  const harness = installRefundHarness({ payment, subscriptions: [placed], circle, user, sessions });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id));

    assert.equal(result.status, 'refunded');
    assert.equal(result.circleSeatsRevoked, 1);
    assert.equal(result.queuedRenewalsDetached, 0);
    assert.equal(placed.status, 'cancelled');
    assert.equal(placed.circle, null);
    assert.equal(includesId(circle.students, studentId), false);
    assert.equal(user.circle, undefined);
    assert.equal(attendanceIncludes(sessions[0], studentId), false);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circlePulls.length, 1);
    assert.equal(harness.calls.userWrites.length, 1);
    assert.equal(harness.calls.sessionWrites.length, 1);
  } finally {
    harness.restore();
  }
});

for (const holderStatus of ['active', 'placed', 'paused']) {
  test(`US-019: full refund of an active subscription keeps the seat when another ${holderStatus} subscription still holds it`, async () => {
    const studentId = oid();
    const circleId = oid();
    const activeId = oid();
    const holderId = oid();
    const circle = { _id: circleId, students: [studentId] };
    const user = { _id: studentId, circle: circleId };
    const sessions = makeSessions(circleId, [studentId]);
    const active = {
      _id: activeId,
      student: studentId,
      circle: circleId,
      status: 'active',
      sessionsRemaining: 2,
    };
    const holder = {
      _id: holderId,
      student: studentId,
      circle: circleId,
      status: holderStatus,
      sessionsRemaining: 6,
    };
    const payment = makePayment({ subscriptionId: activeId, studentId });
    const harness = installRefundHarness({
      payment,
      subscriptions: [active, holder],
      circle,
      user,
      sessions,
    });

    try {
      const result = await processPaymentRefund(refundArgs(payment._id));

      assert.equal(result.status, 'refunded');
      assert.equal(result.revokeAccess, true);
      assert.equal(result.circleSeatsRevoked, 0);
      assert.equal(result.queuedRenewalsDetached, 0);
      assert.equal(active.status, 'cancelled');
      assert.equal(active.circle, null);
      assert.equal(holder.status, holderStatus);
      assert.equal(holder.circle, circleId);
      assert.equal(holder.sessionsRemaining, 6);
      assert.equal(includesId(circle.students, studentId), true);
      assert.equal(user.circle, circleId);
      assert.equal(attendanceIncludes(sessions[0], studentId), true);
      assert.equal(harness.calls.circleLocks.length, 1);
      assert.equal(harness.calls.circlePulls.length, 0);
      assert.equal(harness.calls.userWrites.length, 0);
      assert.equal(harness.calls.sessionWrites.length, 0);
      assert.equal(harness.calls.holderQueries.length, 1);
      assert.deepEqual(harness.calls.holderQueries[0].hits, [String(holderId)]);
      assert.equal(harness.calls.queuedRenewalQueries.length, 0);
      assert.equal(harness.calls.subscriptionManyWrites.length, 0);
    } finally {
      harness.restore();
    }
  });
}

test('US-019: partial refund of an active subscription keeps the payment open and does not revoke the seat', async () => {
  const studentId = oid();
  const circleId = oid();
  const activeId = oid();
  const circle = { _id: circleId, students: [studentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId]);
  const active = {
    _id: activeId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 5,
  };
  const payment = makePayment({ subscriptionId: activeId, studentId });
  const harness = installRefundHarness({ payment, subscriptions: [active], circle, user, sessions });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id, { amount: 50 }));

    assert.equal(result.status, 'partially_refunded');
    assert.equal(result.refundMinor, 5000);
    assert.equal(result.refundedAmountMinor, 5000);
    assert.equal(result.remainingMinor, 15000);
    assert.equal(result.revokeAccess, false);
    assert.equal(result.circleSeatsRevoked, 0);
    assert.equal(result.queuedRenewalsDetached, 0);
    assert.equal(payment.status, 'partially_refunded');
    assert.equal(payment.refundedAmountMinor, 5000);
    assert.equal(harness.calls.paymentSaves.length, 1);

    assert.equal(active.status, 'active');
    assert.equal(active.circle, circleId);
    assert.equal(active.sessionsRemaining, 5);
    assert.equal(includesId(circle.students, studentId), true);
    assert.equal(user.circle, circleId);
    assert.equal(attendanceIncludes(sessions[0], studentId), true);
    assert.equal(harness.calls.subscriptionWrites.length, 0);
    assert.equal(harness.calls.circleWrites.length, 0);
    assert.equal(harness.calls.circleLocks.length, 0);
    assert.equal(harness.calls.userWrites.length, 0);
    assert.equal(harness.calls.sessionWrites.length, 0);

    const audit = harness.calls.audits.find((entry) => entry.action === 'payment.partially_refunded');
    assert.ok(audit, 'partial refund must be audited');
    assert.equal(audit.metadata.circleSeatsRevoked, 0);
  } finally {
    harness.restore();
  }
});

test('US-019: partial refund with explicit revokeAccess on a queued renewal cancels it without touching the active seat', async () => {
  const studentId = oid();
  const circleId = oid();
  const sourceId = oid();
  const renewalId = oid();
  const circle = { _id: circleId, students: [studentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId]);
  const source = {
    _id: sourceId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 3,
    renewalOf: null,
  };
  const renewal = {
    _id: renewalId,
    student: studentId,
    circle: circleId,
    status: 'renewal_queued',
    sessionsRemaining: 8,
    renewalOf: sourceId,
  };
  const payment = makePayment({ subscriptionId: renewalId, studentId });
  const harness = installRefundHarness({
    payment,
    subscriptions: [source, renewal],
    circle,
    user,
    sessions,
  });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id, {
      amount: 50,
      revokeAccess: true,
    }));

    assert.equal(result.status, 'partially_refunded');
    assert.equal(result.refundMinor, 5000);
    assert.equal(result.refundedAmountMinor, 5000);
    assert.equal(result.remainingMinor, 15000);
    assert.equal(result.revokeAccess, true);
    assert.equal(result.circleSeatsRevoked, 0);
    assert.equal(result.queuedRenewalsDetached, 0);
    assert.equal(payment.status, 'partially_refunded');
    assert.equal(payment.refundedAmountMinor, 5000);

    assert.equal(renewal.status, 'cancelled');
    assert.equal(renewal.circle, null);
    assert.equal(source.status, 'active');
    assert.equal(source.circle, circleId);
    assert.equal(includesId(circle.students, studentId), true);
    assert.equal(user.circle, circleId);
    assert.equal(attendanceIncludes(sessions[0], studentId), true);
    assert.equal(harness.calls.circleWrites.length, 0);
    assert.equal(harness.calls.circleLocks.length, 0);
    assert.equal(harness.calls.circlePulls.length, 0);
    assert.equal(harness.calls.userWrites.length, 0);
    assert.equal(harness.calls.sessionWrites.length, 0);
    assert.equal(harness.calls.queuedRenewalQueries.length, 0);
    assert.equal(harness.calls.subscriptionManyWrites.length, 0);
  } finally {
    harness.restore();
  }
});

test('US-019: releasing a live seat detaches only the same-student+circle paid queued renewal to awaiting_placement', async () => {
  const studentId = oid();
  const otherStudentId = oid();
  const circleId = oid();
  const otherCircleId = oid();
  const sourceId = oid();
  const renewalId = oid();
  const otherStudentQueuedId = oid();
  const otherStudentSourceId = oid();
  const otherCircleQueuedId = oid();
  const draftId = oid();
  const renewalPaymentId = oid();
  const paidAt = new Date('2026-12-01T10:00:00.000Z');
  const renewalQueuedAt = new Date('2026-12-01T10:05:00.000Z');
  const preferredTeacher = oid();
  const circle = { _id: circleId, students: [studentId, otherStudentId] };
  const otherCircle = { _id: otherCircleId, students: [] };
  const user = { _id: studentId, circle: circleId };
  const otherStudentUser = { _id: otherStudentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId, otherStudentId]);

  const source = {
    _id: sourceId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 3,
  };
  const queuedRenewal = {
    _id: renewalId,
    student: studentId,
    circle: circleId,
    status: 'renewal_queued',
    renewalOf: sourceId,
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    payment: renewalPaymentId,
    paidAt,
    renewalQueuedAt,
    preferredTeacher,
  };
  const otherStudentSource = {
    _id: otherStudentSourceId,
    student: otherStudentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 2,
  };
  const otherStudentQueued = {
    _id: otherStudentQueuedId,
    student: otherStudentId,
    circle: circleId,
    status: 'renewal_queued',
    renewalOf: otherStudentSourceId,
    sessionsRemaining: 4,
    payment: oid(),
    paidAt,
  };
  const otherCircleQueued = {
    _id: otherCircleQueuedId,
    student: studentId,
    circle: otherCircleId,
    status: 'renewal_queued',
    renewalOf: oid(),
    sessionsRemaining: 4,
    payment: oid(),
    paidAt,
  };
  const unpaidDraft = {
    _id: draftId,
    student: studentId,
    circle: circleId,
    status: 'payment_review',
    renewalOf: null,
    sessionsRemaining: 8,
    payment: oid(),
  };
  const payment = makePayment({ subscriptionId: sourceId, studentId });
  const harness = installRefundHarness({
    payment,
    subscriptions: [
      source,
      queuedRenewal,
      otherStudentSource,
      otherStudentQueued,
      otherCircleQueued,
      unpaidDraft,
    ],
    circles: [circle, otherCircle],
    users: [user, otherStudentUser],
    sessions,
  });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id));

    assert.equal(result.status, 'refunded');
    assert.equal(result.circleSeatsRevoked, 1);
    assert.equal(result.queuedRenewalsDetached, 1);

    // The refunded live source is cancelled and its seat is actually released.
    assert.equal(source.status, 'cancelled');
    assert.equal(source.circle, null);
    assert.equal(includesId(circle.students, studentId), false);
    assert.equal(includesId(circle.students, otherStudentId), true);
    assert.equal(user.circle, undefined);
    assert.equal(otherStudentUser.circle, circleId);
    assert.equal(attendanceIncludes(sessions[0], studentId), false);
    assert.equal(attendanceIncludes(sessions[0], otherStudentId), true);
    assert.equal(attendanceIncludes(sessions[1], studentId), true);

    // The prepaid queued renewal keeps its entitlement/payment state but no longer
    // points at the circle whose seat was released.
    assert.equal(queuedRenewal.status, 'awaiting_placement');
    assert.equal(queuedRenewal.circle, null);
    assert.equal(idEquals(queuedRenewal.renewalOf, sourceId), true);
    assert.equal(queuedRenewal.sessionCount, 8);
    assert.equal(queuedRenewal.sessionsUsed, 0);
    assert.equal(queuedRenewal.sessionsRemaining, 8);
    assert.equal(idEquals(queuedRenewal.payment, renewalPaymentId), true);
    assert.equal(queuedRenewal.paidAt, paidAt);
    assert.equal(queuedRenewal.renewalQueuedAt, renewalQueuedAt);
    assert.equal(idEquals(queuedRenewal.preferredTeacher, preferredTeacher), true);

    // Only the same-student+circle paid queued renewal was touched.
    assert.equal(otherStudentQueued.status, 'renewal_queued');
    assert.equal(otherStudentQueued.circle, circleId);
    assert.equal(otherCircleQueued.status, 'renewal_queued');
    assert.equal(otherCircleQueued.circle, otherCircleId);
    assert.equal(otherStudentSource.status, 'active');
    assert.equal(otherStudentSource.circle, circleId);
    assert.equal(includesId(otherCircle.students, studentId), false);
    assert.equal(unpaidDraft.status, 'payment_review');
    assert.equal(unpaidDraft.circle, circleId);
    assert.ok(unpaidDraft.payment);

    assert.equal(harness.calls.queuedRenewalQueries.length, 1);
    const queuedQuery = harness.calls.queuedRenewalQueries[0].filter;
    assert.equal(idEquals(queuedQuery.student, studentId), true);
    assert.equal(idEquals(queuedQuery.circle, circleId), true);
    assert.equal(queuedQuery.status, 'renewal_queued');
    assert.deepEqual(queuedQuery._id.$nin.map(String), [String(sourceId)]);

    assert.equal(harness.calls.subscriptionManyWrites.length, 1);
    const detachWrite = harness.calls.subscriptionManyWrites[0];
    assert.deepEqual(detachWrite.filter._id.$in.map(String), [String(renewalId)]);
    assert.equal(detachWrite.filter.status, 'renewal_queued');
    assert.deepEqual(detachWrite.update, { $set: { status: 'awaiting_placement', circle: null } });

    const audit = harness.calls.audits.find((entry) => entry.action === 'payment.refunded');
    assert.ok(audit);
    assert.equal(audit.metadata.circleSeatsRevoked, 1);
    assert.deepEqual(audit.metadata.circleSeatRevocationSubscriptionIds, [String(sourceId)]);
    assert.equal(audit.metadata.queuedRenewalsDetached, 1);
    assert.deepEqual(audit.metadata.queuedRenewalSubscriptionIds, [String(renewalId)]);

    const stepTypes = harness.calls.sequence.map((step) => step.type);
    const at = (type) => stepTypes.indexOf(type);
    assert.ok(at('circleLock') < at('holderQuery'), stepTypes.join(' -> '));
    assert.ok(at('holderQuery') < at('queuedRenewalQuery'), stepTypes.join(' -> '));
    assert.ok(at('queuedRenewalQuery') < at('audit'), stepTypes.join(' -> '));
    assert.ok(at('audit') < at('subscriptionUpdate'), stepTypes.join(' -> '));
    assert.ok(at('audit') < at('queuedRenewalDetach'), stepTypes.join(' -> '));
    assert.ok(at('audit') < at('circlePull'), stepTypes.join(' -> '));
  } finally {
    harness.restore();
  }
});

test('US-019: refund of a live source whose seat is still held by another live subscription does not detach its queued renewal', async () => {
  const studentId = oid();
  const circleId = oid();
  const sourceId = oid();
  const holderId = oid();
  const renewalId = oid();
  const circle = { _id: circleId, students: [studentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId]);
  const source = {
    _id: sourceId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 2,
  };
  const holder = {
    _id: holderId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 6,
  };
  const queuedRenewal = {
    _id: renewalId,
    student: studentId,
    circle: circleId,
    status: 'renewal_queued',
    renewalOf: sourceId,
    sessionsRemaining: 8,
    payment: oid(),
    paidAt: new Date('2026-12-01T10:00:00.000Z'),
  };
  const payment = makePayment({ subscriptionId: sourceId, studentId });
  const harness = installRefundHarness({
    payment,
    subscriptions: [source, holder, queuedRenewal],
    circle,
    user,
    sessions,
  });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id));

    assert.equal(result.status, 'refunded');
    assert.equal(result.circleSeatsRevoked, 0);
    assert.equal(result.queuedRenewalsDetached, 0);
    assert.equal(source.status, 'cancelled');
    assert.equal(source.circle, null);
    assert.equal(holder.status, 'active');
    assert.equal(holder.circle, circleId);
    assert.equal(queuedRenewal.status, 'renewal_queued');
    assert.equal(queuedRenewal.circle, circleId);
    assert.equal(includesId(circle.students, studentId), true);
    assert.equal(user.circle, circleId);
    assert.equal(attendanceIncludes(sessions[0], studentId), true);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circlePulls.length, 0);
    assert.equal(harness.calls.queuedRenewalQueries.length, 0);
    assert.equal(harness.calls.subscriptionManyWrites.length, 0);

    const audit = harness.calls.audits.find((entry) => entry.action === 'payment.refunded');
    assert.ok(audit);
    assert.equal(audit.metadata.circleSeatsRevoked, 0);
    assert.equal(audit.metadata.queuedRenewalsDetached, 0);
    assert.deepEqual(audit.metadata.queuedRenewalSubscriptionIds, []);
  } finally {
    harness.restore();
  }
});

test('US-019: live subscription refund writes the circle serialization revision before reading co-tenants and auditing', async () => {
  const studentId = oid();
  const circleId = oid();
  const activeId = oid();
  const holderId = oid();
  const circle = { _id: circleId, students: [studentId] };
  const user = { _id: studentId, circle: circleId };
  const sessions = makeSessions(circleId, [studentId]);
  const active = {
    _id: activeId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 2,
  };
  const holder = {
    _id: holderId,
    student: studentId,
    circle: circleId,
    status: 'active',
    sessionsRemaining: 6,
  };
  const payment = makePayment({ subscriptionId: activeId, studentId });
  const harness = installRefundHarness({
    payment,
    subscriptions: [active, holder],
    circle,
    user,
    sessions,
  });

  try {
    const result = await processPaymentRefund(refundArgs(payment._id));

    assert.equal(result.status, 'refunded');
    assert.equal(result.circleSeatsRevoked, 0);
    const stepTypes = harness.calls.sequence.map((step) => step.type);
    const at = (type) => stepTypes.indexOf(type);
    assert.ok(at('circleLock') >= 0, `missing circle lock: ${stepTypes.join(' -> ')}`);
    assert.ok(at('circleLock') < at('holderQuery'), stepTypes.join(' -> '));
    assert.ok(at('holderQuery') < at('audit'), stepTypes.join(' -> '));
    assert.ok(at('audit') < at('subscriptionUpdate'), stepTypes.join(' -> '));

    assert.equal(harness.calls.circleLocks.length, 1);
    const lock = harness.calls.circleLocks[0];
    assert.equal(idEquals(lock.filter._id, circleId), true);
    assert.deepEqual(lock.update, { $inc: { subscriptionUsageVersion: 1 } });
    assert.equal(circle.subscriptionUsageVersion, 1);
  } finally {
    harness.restore();
  }
});
