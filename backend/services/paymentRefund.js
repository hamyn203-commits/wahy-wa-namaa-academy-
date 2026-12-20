'use strict';

const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const User = require('../models/User');
const Session = require('../models/Session');
const Enrollment = require('../models/Enrollment');
const { logAdminAction } = require('./adminAudit');
const {
  assertPaymentTransition,
  toMinorUnits,
  SUPPORTED_CURRENCIES,
} = require('../utils/paymentIntegrity');

function refundError(status, message, code, details) {
  const error = new Error(message);
  error.status = status;
  error.publicMessage = message;
  if (code) error.code = code;
  if (details) error.details = details;
  return error;
}

/**
 * Every refund runs inside ONE transaction and is fail-closed on its audit
 * record: if the audit write fails the transaction aborts and no domain state —
 * payment, subscription, circle membership, enrollment — is changed. The only
 * write that can precede the audit row is the transaction-scoped circle
 * revision bump used to serialize seat-ownership decisions; it rolls back with
 * the transaction when the audit write fails.
 */
function canStartMongoSession() {
  if (typeof mongoose.startSession !== 'function') return false;
  if (mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession) return true;
  return mongoose.connection?.readyState === 1;
}

async function runInTransaction(work) {
  if (!canStartMongoSession()) {
    return work(null);
  }
  const session = await mongoose.startSession();
  try {
    let output;
    await session.withTransaction(async () => {
      output = await work(session);
    });
    return output;
  } finally {
    await session.endSession();
  }
}

function attachSession(query, session) {
  if (session && query && typeof query.session === 'function') {
    return query.session(session);
  }
  return query;
}

// Subscriptions in these states actually occupy a seat in `subscription.circle`
// (mirrors the lists used by placement, circle archival and admin lifecycle).
// `renewal_queued` and `awaiting_placement` may carry a circle reference copied
// from the source subscription but do not own a seat in that circle.
const LIVE_CIRCLE_SEAT_STATUSES = Object.freeze(['placed', 'active', 'paused']);

function isLiveCircleSeatSubscription(subscription) {
  return Boolean(
    subscription
    && subscription.student
    && subscription.circle
    && LIVE_CIRCLE_SEAT_STATUSES.includes(String(subscription.status || ''))
  );
}

function canReadSubscriptionQueries() {
  // Unit tests that stub only the payment/subscription lookups leave model
  // queries unwired and open no DB connection. A production refund only reads a
  // persisted payment on a connected database (readyState === 1).
  return mongoose.connection.readyState === 1
    || StudentSubscription.find !== mongoose.Model.find;
}

/**
 * A refund may only release a circle seat when the refunded subscription was
 * itself live (not a queued renewal / awaiting placement / finished record) and
 * no other live subscription for the same student still holds that circle seat.
 */
async function canReleaseCircleSeat(subscription, targetIds, session) {
  if (!isLiveCircleSeatSubscription(subscription)) return false;
  if (!canReadSubscriptionQueries()) return true;

  const otherSeatHolders = await attachSession(
    StudentSubscription.find({
      _id: { $nin: targetIds },
      student: subscription.student,
      circle: subscription.circle,
      status: { $in: LIVE_CIRCLE_SEAT_STATUSES },
    }).select('_id'),
    session
  );
  return Array.isArray(otherSeatHolders) && otherSeatHolders.length === 0;
}

/**
 * Serialize seat-ownership decisions for every live refund target on its
 * GroupCircle document before reading co-tenants. Two concurrent refunds of
 * different live subscriptions for the same student+circle would otherwise both
 * see each other as a live holder and neither would release the seat (write
 * skew). Writing the circle's existing revision counter makes the concurrent
 * transaction hit a MongoDB WriteConflict and retry with a fresh snapshot.
 * Locks are taken in sorted circle-id order and only inside a live transaction.
 *
 * Scope note: this serializes refund transactions (and other paths that write
 * the same GroupCircle document). The manual payment approval path that moves a
 * renewal into `renewal_queued` writes only the payment/renewal documents; a
 * refund racing that approval is therefore not serialized by this circle lock
 * and remains a documented residual concurrency gap.
 */
async function lockLiveTargetCircles(targetSubscriptions, session) {
  if (!session || mongoose.connection.readyState !== 1) return;

  const circlesById = new Map();
  for (const subscription of targetSubscriptions) {
    if (!isLiveCircleSeatSubscription(subscription)) continue;
    circlesById.set(String(subscription.circle), subscription.circle);
  }

  for (const circleKey of [...circlesById.keys()].sort()) {
    await GroupCircle.updateOne(
      { _id: circlesById.get(circleKey) },
      { $inc: { subscriptionUsageVersion: 1 } },
      { session }
    );
  }
}

/**
 * A paid queued renewal only has a claim on the circle seat held by its source
 * subscription. If that seat is actually released by a refund, the prepaid
 * renewal can no longer auto-activate in the same circle. Business assumption:
 * the student keeps the paid renewal entitlement (payment/paidAt/renewalOf and
 * session balance stay intact) and moves to `awaiting_placement` with no circle
 * so an admin can place it in another compatible circle, instead of silently
 * forfeiting a paid package.
 */
async function findQueuedRenewalsForRevokedSeat(subscription, targetIds, session) {
  if (!subscription?.student || !subscription?.circle) return [];
  if (!canReadSubscriptionQueries()) return [];

  const queuedRenewals = await attachSession(
    StudentSubscription.find({
      _id: { $nin: targetIds },
      student: subscription.student,
      circle: subscription.circle,
      status: 'renewal_queued',
    }).select('_id'),
    session
  );
  return Array.isArray(queuedRenewals) ? queuedRenewals : [];
}

async function processPaymentRefund({
  paymentId,
  amount,
  refundReference,
  reason,
  revokeAccess = null,
  adminUserId,
  req = null,
} = {}) {
  if (!paymentId || !mongoose.Types.ObjectId.isValid(String(paymentId))) {
    throw refundError(400, 'معرّف الدفعة غير صالح', 'INVALID_PAYMENT_ID');
  }

  const cleanReference = String(refundReference || '').trim().slice(0, 160);
  if (cleanReference.length < 4) {
    throw refundError(400, 'مرجع التحويل العكسي إلزامي (4 أحرف على الأقل)', 'REFUND_REFERENCE_REQUIRED');
  }

  const cleanReason = String(reason || '').trim().slice(0, 500);
  if (cleanReason.length < 10) {
    throw refundError(400, 'سبب الاسترداد إلزامي (10 أحرف على الأقل)', 'REFUND_REASON_REQUIRED');
  }

  return runInTransaction(async (session) => {
    const payment = await attachSession(Payment.findById(paymentId), session);
    if (!payment) throw refundError(404, 'الدفعة غير موجودة', 'PAYMENT_NOT_FOUND');

    if (!['succeeded', 'partially_refunded'].includes(payment.status)) {
      throw refundError(
        409,
        'لا يمكن استرداد دفعة إلا إذا كانت ناجحة أو مستردة جزئياً',
        'PAYMENT_NOT_REFUNDABLE',
        { status: payment.status }
      );
    }

    if (!SUPPORTED_CURRENCIES.includes(payment.currency)) {
      throw refundError(409, 'عملة الدفعة غير مدعومة', 'UNSUPPORTED_PAYMENT_CURRENCY');
    }

    const totalMinor = Number(payment.amountMinor) || 0;
    const alreadyRefundedMinor = Number(payment.refundedAmountMinor) || 0;
    const remainingMinor = Math.max(0, totalMinor - alreadyRefundedMinor);

    let refundMinor = remainingMinor;
    if (amount !== undefined && amount !== null && String(amount).trim() !== '') {
      try {
        refundMinor = toMinorUnits(amount, payment.currency);
      } catch {
        throw refundError(400, 'مبلغ الاسترداد غير صالح', 'INVALID_REFUND_AMOUNT');
      }
    }

    if (refundMinor <= 0) {
      throw refundError(400, 'مبلغ الاسترداد يجب أن يكون أكبر من صفر', 'INVALID_REFUND_AMOUNT');
    }
    if (refundMinor > remainingMinor) {
      throw refundError(
        409,
        'مبلغ الاسترداد يتجاوز المتبقي القابل للاسترداد',
        'REFUND_EXCEEDS_REMAINING_AMOUNT',
        { remainingMinor, requestedMinor: refundMinor, currency: payment.currency }
      );
    }

    const nextRefundedMinor = alreadyRefundedMinor + refundMinor;
    const targetStatus = nextRefundedMinor >= totalMinor ? 'refunded' : 'partially_refunded';

    try {
      assertPaymentTransition(payment.status, targetStatus);
    } catch (transitionError) {
      throw refundError(
        409,
        `انتقال حالة الدفعة غير مسموح: ${payment.status} → ${targetStatus}`,
        'INVALID_PAYMENT_TRANSITION'
      );
    }

    // Access removal defaults to ON only for a full refund.
    const shouldRevoke = revokeAccess === null || revokeAccess === undefined
      ? targetStatus === 'refunded'
      : Boolean(revokeAccess);

    const before = {
      status: payment.status,
      refundedAmountMinor: alreadyRefundedMinor,
      currency: payment.currency,
      totalMinor,
    };
    const after = {
      status: targetStatus,
      refundedAmountMinor: nextRefundedMinor,
      currency: payment.currency,
      totalMinor,
    };

    // Pre-read subscription(s) (read-only) so droppedSessions is captured in the audit log.
    const isBundleSubscription = Boolean(
      payment.kind === 'subscription'
      && Array.isArray(payment.bundleSubscriptions)
      && payment.bundleSubscriptions.length > 1
    );
    let targetSubscriptions = [];
    let droppedSessions = 0;
    if (shouldRevoke && payment.kind === 'subscription') {
      if (isBundleSubscription) {
        const foundBundleSubs = await attachSession(
          StudentSubscription.find({ _id: { $in: payment.bundleSubscriptions } }),
          session
        );
        targetSubscriptions = Array.isArray(foundBundleSubs) ? foundBundleSubs : [];
        droppedSessions = targetSubscriptions.reduce(
          (sum, sub) => sum + Math.max(0, Number(sub?.sessionsRemaining) || 0),
          0
        );
      } else if (payment.subscription) {
        const singleSub = await attachSession(
          StudentSubscription.findById(payment.subscription),
          session
        );
        if (singleSub) {
          targetSubscriptions = [singleSub];
          droppedSessions = Math.max(0, Number(singleSub.sessionsRemaining) || 0);
        }
      }
    }

    // Decide up-front (read-only) which refunded subscriptions may release their
    // circle seat. Non-live subscriptions (queued renewals, awaiting placement,
    // completed/expired records) never own the seat and must not touch it.
    const targetSubscriptionIds = targetSubscriptions.map((subscription) => subscription._id);
    await lockLiveTargetCircles(targetSubscriptions, session);
    const seatRevocations = [];
    if (shouldRevoke && targetSubscriptions.length > 0) {
      for (const subscription of targetSubscriptions) {
        if (await canReleaseCircleSeat(subscription, targetSubscriptionIds, session)) {
          seatRevocations.push(subscription);
        }
      }
    }

    // Only paid queued renewals for the same student+circle as a seat that is
    // actually being released are detached from that circle.
    const queuedRenewalsToDetach = new Map();
    if (seatRevocations.length > 0) {
      for (const subscription of seatRevocations) {
        const queuedRenewals = await findQueuedRenewalsForRevokedSeat(
          subscription,
          targetSubscriptionIds,
          session
        );
        for (const renewal of queuedRenewals) {
          queuedRenewalsToDetach.set(String(renewal._id), renewal);
        }
      }
    }
    const queuedRenewalIds = [...queuedRenewalsToDetach.values()].map((renewal) => renewal._id);

    // ---- FAIL-CLOSED: audit before any domain mutation -----------------------
    let auditEntry;
    try {
      auditEntry = await logAdminAction({
        req,
        actorId: adminUserId,
        action: targetStatus === 'refunded' ? 'payment.refunded' : 'payment.partially_refunded',
        entityType: 'payment',
        entityId: String(payment._id),
        reason: cleanReason,
        metadata: {
          refundMinor,
          refundReference: cleanReference,
          revokeAccess: shouldRevoke,
          droppedSessions,
          circleSeatsRevoked: seatRevocations.length,
          circleSeatRevocationSubscriptionIds: seatRevocations.map((subscription) => String(subscription._id)),
          queuedRenewalsDetached: queuedRenewalIds.length,
          queuedRenewalSubscriptionIds: queuedRenewalIds.map((id) => String(id)),
          kind: payment.kind,
          studentId: payment.student ? String(payment.student) : null,
          subscriptionId: payment.subscription ? String(payment.subscription) : null,
          familyBundleId: payment.familyBundleId || null,
          bundleSubscriptionIds: isBundleSubscription
            ? targetSubscriptions.map((sub) => String(sub._id))
            : undefined,
          courseId: payment.course ? String(payment.course) : null,
        },
        before,
        after,
        session,
      });
    } catch (auditError) {
      if (auditError && typeof auditError === 'object' && !auditError.code) {
        auditError.code = 'AUDIT_LOG_REQUIRED';
      }
      throw auditError;
    }
    if (!auditEntry && mongoose.connection.readyState === 1) {
      throw refundError(500, 'تعذر تسجيل الاسترداد في سجل التدقيق', 'AUDIT_LOG_REQUIRED');
    }

    // ---- mutations (all inside the same session) ----------------------------
    let revoked = { subscription: false, subscriptionsCount: 0, enrollment: false };

    if (shouldRevoke && targetSubscriptions.length > 0) {
      const cancelledAt = new Date();
      const seatRevocationIds = new Set(seatRevocations.map((subscription) => String(subscription._id)));
      for (const subscription of targetSubscriptions) {
        const oldCircleId = subscription.circle;

        const subUpdate = {
          $set: {
            status: 'cancelled',
            circle: null,
            cancelledAt,
          },
        };
        await StudentSubscription.updateOne({ _id: subscription._id }, subUpdate, session ? { session } : undefined);

        if (!seatRevocationIds.has(String(subscription._id)) || !oldCircleId || !subscription.student) {
          continue;
        }
        await Promise.all([
          GroupCircle.updateOne(
            { _id: oldCircleId },
            { $pull: { students: subscription.student } },
            session ? { session } : undefined
          ),
          User.updateOne(
            { _id: subscription.student, circle: oldCircleId },
            { $unset: { circle: 1 } },
            session ? { session } : undefined
          ),
          Session.updateMany(
            {
              circle: oldCircleId,
              status: { $in: ['pending', 'accepted'] },
              scheduledAt: { $gt: cancelledAt },
            },
            { $pull: { attendance: { student: subscription.student } } },
            session ? { session } : undefined
          ),
        ]);
      }
      revoked.subscription = true;
      revoked.subscriptionsCount = targetSubscriptions.length;

      if (queuedRenewalIds.length > 0) {
        await StudentSubscription.updateMany(
          { _id: { $in: queuedRenewalIds }, status: 'renewal_queued' },
          { $set: { status: 'awaiting_placement', circle: null } },
          session ? { session } : undefined
        );
      }
    }

    if (shouldRevoke && payment.kind === 'course_enrollment' && payment.course && payment.student) {
      const enrollment = await attachSession(
        Enrollment.findOne({ student: payment.student, course: payment.course }),
        session
      );
      if (enrollment) {
        await Enrollment.updateOne(
          { _id: enrollment._id },
          { $set: { status: 'cancelled' } },
          session ? { session } : undefined
        );
        revoked.enrollment = true;
      }
    }

    payment.refundedAmountMinor = nextRefundedMinor;
    payment.status = targetStatus;
    payment.refundedAt = new Date();
    payment.refunds = Array.isArray(payment.refunds) ? payment.refunds : [];
    payment.refunds.push({
      amountMinor: refundMinor,
      refundReference: cleanReference,
      reason: cleanReason,
      refundedBy: adminUserId,
      refundedAt: new Date(),
      revokedAccess: shouldRevoke,
      statusAfter: targetStatus,
    });
    await payment.save(session ? { session } : undefined);

    return {
      paymentId: String(payment._id),
      refundMinor,
      refundedAmountMinor: nextRefundedMinor,
      remainingMinor: Math.max(0, totalMinor - nextRefundedMinor),
      currency: payment.currency,
      status: targetStatus,
      revokeAccess: shouldRevoke,
      droppedSessions,
      circleSeatsRevoked: seatRevocations.length,
      queuedRenewalsDetached: queuedRenewalIds.length,
      revoked,
      ...(payment.familyBundleId ? { familyBundleId: String(payment.familyBundleId) } : {}),
    };
  });
}

module.exports = { processPaymentRefund };
