'use strict';

/**
 * US-026 — manual renewal approval must take the same circle revision lock as
 * refunds inside the same transaction BEFORE its seat decision/copy, and must
 * only keep a circle reference while the student actually owns that seat.
 * In-memory model doubles; the real replica-set proof lives in
 * `renewalApprovalRefundSeatRace.rs0.cjs`.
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
const { processManualPaymentReview } = require('../services/manualPaymentSettlement');

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);

function createQuery(value, meta = {}) {
  const query = {
    select() { return query; },
    session() { return query; },
    lean: async () => {
      if (meta.onRead) meta.onRead();
      return value;
    },
    then: (resolve, reject) => {
      if (meta.onRead) meta.onRead();
      return Promise.resolve(value).then(resolve, reject);
    },
    catch: (reject) => Promise.resolve(value).then(undefined, reject),
  };
  return query;
}

function installApprovalHarness(state) {
  const originals = [];
  const patch = (target, key, replacement) => {
    originals.push([target, key, target[key]]);
    target[key] = replacement;
  };
  const calls = {
    sequence: [],
    circleLocks: [],
    subscriptionSaves: [],
    paymentSaves: [],
    audits: [],
    attendanceSyncs: [],
    userCircleSets: [],
  };
  let session = null;
  const push = (type, extra = {}) => calls.sequence.push({ type, ...extra });

  patch(mongoose.connection, 'readyState', 1);
  session = {
    id: 'tx-manual-renewal',
    async withTransaction(work) {
      calls.txStarted = true;
      try {
        return await work();
      } catch (error) {
        calls.txAborted = true;
        throw error;
      }
    },
    async endSession() { calls.sessionEnded = true; },
  };
  patch(mongoose, 'startSession', async () => session);

  const payment = state.payment;
  const renewal = state.renewal;
  const source = state.source;
  const circle = state.circle;
  const user = state.user;

  payment.save = async function save(options) {
    calls.paymentSaves.push({ opts: options, status: this.status });
    push('paymentSave');
    return this;
  };
  renewal.save = async function save(options) {
    calls.subscriptionSaves.push({ id: String(this._id), opts: options, status: this.status, circle: this.circle });
    push('subscriptionSave', { status: this.status });
    return this;
  };
  if (circle && !circle.save) {
    circle.save = async function save(options) {
      calls.circleSaves = calls.circleSaves || [];
      calls.circleSaves.push({ opts: options, students: (this.students || []).map(String) });
      push('circleSave', { status: this.status });
      return this;
    };
  }

  patch(Payment, 'findOne', () => createQuery(payment));
  patch(StudentSubscription, 'findOne', (filter = {}) => {
    const id = String(filter?._id || '');
    if (renewal && id === String(renewal._id)) {
      return createQuery(renewal, { onRead: () => push('renewalRead') });
    }
    if (source && id === String(source._id)) {
      return createQuery(source, { onRead: () => push('sourceRead') });
    }
    return createQuery(null);
  });
  patch(GroupCircle, 'updateOne', async (filter, update, options) => {
    if (update?.$inc?.subscriptionUsageVersion) {
      const entry = { filter, update, opts: options };
      calls.circleLocks.push(entry);
      push('circleLock', { circleId: String(filter._id) });
      if (circle && idEquals(circle._id, filter._id)) {
        circle.subscriptionUsageVersion = Number(circle.subscriptionUsageVersion || 0) + 1;
      }
      return { modifiedCount: 1 };
    }
    return { modifiedCount: 0 };
  });
  patch(GroupCircle, 'findById', () => {
    if (!circle) return createQuery(null, { onRead: () => push('circleRead') });
    return createQuery(circle, { onRead: () => push('circleRead') });
  });
  patch(User, 'findById', () => {
    if (!user) return createQuery(null, { onRead: () => push('userRead') });
    return createQuery(user, { onRead: () => push('userRead') });
  });
  patch(User, 'updateOne', async (filter, update, options) => {
    calls.userCircleSets.push({ filter, update, opts: options });
    push('userCircleSet');
    if (update?.$set?.circle && user && idEquals(user._id, filter._id)) {
      user.circle = update.$set.circle;
    }
    return { modifiedCount: 1 };
  });
  patch(Session, 'updateMany', async (filter, update, options) => {
    calls.attendanceSyncs.push({ filter, update, opts: options });
    push('attendanceSync');
    return { modifiedCount: 1 };
  });
  patch(AdminAuditLog, 'create', async (payload, options) => {
    const entry = Array.isArray(payload) ? payload[0] : payload;
    calls.audits.push({ entry, opts: options });
    push('audit', { action: entry?.action });
    if (state.auditFails) throw new Error('INJECTED_AUDIT_OUTAGE');
    return Array.isArray(payload) ? [entry] : entry;
  });

  return {
    calls,
    session,
    restore() {
      while (originals.length > 0) {
        const [target, key, original] = originals.pop();
        target[key] = original;
      }
    },
  };
}

function buildRenewalState(overrides = {}) {
  const studentId = oid();
  const sourceId = oid();
  const renewalId = oid();
  const circleId = oid();
  const teacherId = oid();
  const paymentId = oid();

  const circle = {
    _id: circleId,
    students: [studentId],
    status: 'active',
    capacity: 20,
    gender: 'men',
    subscriptionPlanKey: 'focused',
    subscriptionSection: 'men_children',
    teacher: teacherId,
    ...(overrides.circle || {}),
  };
  const user = { _id: studentId, gender: 'male', age: 21, circle: circleId, ...(overrides.user || {}) };
  const payment = {
    _id: paymentId,
    provider: 'manual',
    kind: 'subscription',
    student: studentId,
    subscription: renewalId,
    amountMinor: 16000,
    currency: 'EGP',
    status: 'pending',
    manual: {},
  };
  const renewal = {
    _id: renewalId,
    student: studentId,
    renewalOf: sourceId,
    circle: overrides.renewalCircle !== undefined ? overrides.renewalCircle : circleId,
    preferredTeacher: teacherId,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    totalAmountMinor: 16000,
    currency: 'EGP',
    status: 'payment_review',
    payment: paymentId,
    paidAt: null,
    renewalQueuedAt: null,
  };
  const source = {
    _id: sourceId,
    student: studentId,
    circle: overrides.sourceCircle !== undefined ? overrides.sourceCircle : circleId,
    preferredTeacher: teacherId,
    status: 'active',
    sessionsRemaining: 2,
    ...(overrides.source || {}),
  };
  return {
    studentId, sourceId, renewalId, circleId, teacherId, paymentId,
    circle, user, payment, renewal, source,
    adminId: oid(),
  };
}

function approveArgs(state) {
  return {
    paymentId: state.paymentId,
    adminId: state.adminId,
    action: 'approve',
    note: 'Renewal funds verified in bank',
  };
}

test('US-026: renewal approval locks the circle revision before reading the source or deciding the queue and keeps audit in the same transaction', async () => {
  const state = buildRenewalState();
  const harness = installApprovalHarness(state);
  try {
    const approved = await processManualPaymentReview(approveArgs(state));

    assert.equal(approved.paymentStatus, 'succeeded');
    assert.equal(approved.renewalQueued, true);
    assert.equal(approved.subscriptionStatus, 'renewal_queued');
    assert.equal(approved.awaitingPlacement, false);
    assert.equal(approved.renewalCircleId, String(state.circleId));
    assert.equal(state.renewal.status, 'renewal_queued');
    assert.equal(idEquals(state.renewal.circle, state.circleId), true);
    assert.ok(state.renewal.renewalQueuedAt instanceof Date);
    assert.equal(state.payment.status, 'succeeded');

    const types = harness.calls.sequence.map((step) => step.type);
    const at = (type) => types.indexOf(type);
    assert.ok(at('circleLock') >= 0, `missing circle lock: ${types.join(' -> ')}`);
    assert.ok(at('circleLock') < at('sourceRead'), types.join(' -> '));
    assert.ok(at('circleLock') < at('circleRead'), types.join(' -> '));
    assert.ok(at('circleLock') < at('userRead'), types.join(' -> '));
    assert.ok(at('circleLock') < at('subscriptionSave'), types.join(' -> '));
    assert.ok(at('subscriptionSave') < at('audit'), types.join(' -> '));

    assert.equal(harness.calls.circleLocks.length, 1);
    const lock = harness.calls.circleLocks[0];
    assert.equal(idEquals(lock.filter._id, state.circleId), true);
    assert.deepEqual(lock.update, { $inc: { subscriptionUsageVersion: 1 } });
    assert.equal(lock.opts.session, harness.session);

    assert.equal(harness.calls.paymentSaves.length, 1);
    assert.equal(harness.calls.paymentSaves[0].opts.session, harness.session);
    assert.equal(harness.calls.subscriptionSaves.length, 1);
    assert.equal(harness.calls.subscriptionSaves[0].opts.session, harness.session);
    assert.equal(harness.calls.audits.length, 1);
    assert.equal(harness.calls.audits[0].entry.action, 'payment.manual.approved');
    assert.equal(harness.calls.audits[0].opts.session, harness.session);
    assert.equal(harness.calls.txAborted, undefined);
    assert.equal(harness.calls.sessionEnded, true);
    assert.equal(state.circle.subscriptionUsageVersion, 1);
  } finally {
    harness.restore();
  }
});

test('US-026: approval never queues a renewal on a circle the student no longer belongs to', async () => {
  const state = buildRenewalState();
  state.circle.students = [oid()];
  const harness = installApprovalHarness(state);
  try {
    const approved = await processManualPaymentReview(approveArgs(state));

    assert.equal(approved.paymentStatus, 'succeeded');
    assert.equal(approved.renewalQueued, false);
    assert.equal(approved.subscriptionStatus, 'awaiting_placement');
    assert.equal(approved.awaitingPlacement, true);
    // Review fix: the candidate circle is returned for the route's post-approval
    // placement retry while the persisted awaiting_placement renewal keeps circle null.
    assert.equal(approved.renewalCircleId, String(state.circleId));
    assert.equal(state.renewal.status, 'awaiting_placement');
    assert.equal(state.renewal.circle, null, 'stale circle reference must be cleared for awaiting_placement');
    assert.equal(state.payment.status, 'succeeded');
    assert.ok(state.renewal.paidAt instanceof Date, 'the paid entitlement is preserved');

    const types = harness.calls.sequence.map((step) => step.type);
    assert.ok(types.indexOf('circleLock') < types.indexOf('circleRead'), types.join(' -> '));
    assert.ok(types.indexOf('circleLock') < types.indexOf('userRead'), types.join(' -> '));
    assert.ok(types.indexOf('circleLock') < types.indexOf('subscriptionSave'), types.join(' -> '));
    assert.equal(harness.calls.audits[0].opts.session, harness.session);
  } finally {
    harness.restore();
  }
});

test('US-026: approval parks the renewal when User.circle no longer points at the renewal circle', async () => {
  const state = buildRenewalState();
  state.user.circle = oid();
  const harness = installApprovalHarness(state);
  try {
    const approved = await processManualPaymentReview(approveArgs(state));
    assert.equal(approved.renewalQueued, false);
    assert.equal(approved.subscriptionStatus, 'awaiting_placement');
    assert.equal(state.renewal.status, 'awaiting_placement');
    assert.equal(state.renewal.circle, null);
    assert.ok(harness.calls.circleLocks.length === 1);
  } finally {
    harness.restore();
  }
});

test('US-026: a live source on a different circle than the renewal copy cannot queue the renewal there', async () => {
  const state = buildRenewalState({ sourceCircle: oid() });
  const harness = installApprovalHarness(state);
  try {
    const approved = await processManualPaymentReview(approveArgs(state));
    assert.equal(approved.renewalQueued, false);
    assert.equal(approved.subscriptionStatus, 'awaiting_placement');
    assert.equal(state.renewal.status, 'awaiting_placement');
    assert.equal(state.renewal.circle, null);
    // The circle the renewal references was still locked before the decision;
    // once the source circle mismatches there is no seat claim on either circle.
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(idEquals(harness.calls.circleLocks[0].filter._id, state.circleId), true);
  } finally {
    harness.restore();
  }
});

test('US-026: completed-source renewal approval activates only after the locked circle read seats the student with User.circle and attendance', async () => {
  const otherStudent = oid();
  const state = buildRenewalState({
    source: { status: 'completed', sessionsRemaining: 0 },
    circle: { students: [otherStudent] },
    user: { circle: null },
  });
  const harness = installApprovalHarness(state);
  try {
    const approved = await processManualPaymentReview(approveArgs(state));

    assert.equal(approved.paymentStatus, 'succeeded');
    assert.equal(approved.renewalActivated, true);
    assert.equal(approved.subscriptionStatus, 'active');
    assert.equal(approved.awaitingPlacement, false);
    assert.equal(approved.renewalCircleId, String(state.circleId));
    assert.equal(state.renewal.status, 'active');
    assert.equal(idEquals(state.renewal.circle, state.circleId), true);
    assert.equal((state.circle.students || []).some((id) => idEquals(id, state.studentId)), true);
    assert.equal(idEquals(state.user.circle, state.circleId), true);
    assert.equal(harness.calls.attendanceSyncs.length, 1);
    assert.equal(harness.calls.attendanceSyncs[0].opts.session, harness.session);
    assert.equal(idEquals(harness.calls.attendanceSyncs[0].update.$push.attendance.student, state.studentId), true);
    assert.equal(harness.calls.circleSaves.length, 1);
    assert.equal(harness.calls.circleSaves[0].opts.session, harness.session);

    const types = harness.calls.sequence.map((step) => step.type);
    const at = (type) => types.indexOf(type);
    assert.ok(at('circleLock') < at('sourceRead'), types.join(' -> '));
    assert.ok(at('circleLock') < at('circleRead'), types.join(' -> '));
    assert.ok(at('circleLock') < at('circleSave'), types.join(' -> '));
    assert.ok(at('circleLock') < at('userCircleSet'), types.join(' -> '));
    assert.ok(at('circleLock') < at('attendanceSync'), types.join(' -> '));
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
  } finally {
    harness.restore();
  }
});

test('US-026: approval audit failure aborts the transaction after the circle lock bump (all writes share the transaction session)', async () => {
  const state = buildRenewalState();
  state.auditFails = true;
  const harness = installApprovalHarness(state);
  try {
    await assert.rejects(
      () => processManualPaymentReview({ ...approveArgs(state), req: { user: { id: state.adminId }, method: 'PATCH', originalUrl: '/api/payments/admin/manual/review', ip: '127.0.0.1' } }),
      (error) => {
        assert.equal(error.code, 'AUDIT_LOG_REQUIRED');
        return true;
      }
    );

    assert.equal(harness.calls.txAborted, true, 'transaction must abort so the lock bump and mutations roll back');
    assert.equal(harness.calls.sessionEnded, true);
    assert.equal(harness.calls.circleLocks.length, 1);
    assert.equal(harness.calls.circleLocks[0].opts.session, harness.session);
    assert.equal(harness.calls.paymentSaves[0].opts.session, harness.session);
    assert.equal(harness.calls.subscriptionSaves[0].opts.session, harness.session);
    assert.equal(harness.calls.audits.length, 1);
    assert.equal(harness.calls.audits[0].opts.session, harness.session);
  } finally {
    harness.restore();
  }
});
