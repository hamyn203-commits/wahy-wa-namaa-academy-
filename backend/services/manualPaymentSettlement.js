'use strict';

const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const Enrollment = require('../models/Enrollment');
const Course = require('../models/Course');
const Session = require('../models/Session');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const User = require('../models/User');
const AdminAuditLog = require('../models/AdminAuditLog');
const { logAdminAction } = require('./adminAudit');
const { isRunningCircle, circleStatusForCount, operationalCapacity } = require('./subscriptionCircleLifecycle');
const { getPlan } = require('../config/subscriptionPlans');
const { assertPaymentTransition } = require('../utils/paymentIntegrity');
const { createEnrollmentForSettledPayment } = require('./paymentSettlement');
const {
  LIVE_CIRCLE_SEAT_STATUSES,
  lockCircleRevisions,
  canValidateCircleSeat,
  isStudentSeatedInCircle,
  assertCircleSeatDatabaseReady,
} = require('./circleSeatLock');

async function syncUpcomingCircleAttendance(circleId, studentId, fromDate, session) {
  if (mongoose.connection.readyState === 1 || Session.updateMany !== mongoose.Model.updateMany) {
    await Session.updateMany(
      {
        circle: circleId,
        status: { $in: ['pending', 'accepted'] },
        scheduledAt: { $gt: fromDate },
        'attendance.student': { $ne: studentId },
      },
      { $push: { attendance: { student: studentId, status: 'pending' } } },
      { session }
    );
  }
}

function isFamilyBundlePayment(payment) {
  return Boolean(
    payment?.kind === 'subscription'
    && payment?.familyBundleId
    && Array.isArray(payment?.bundleSubscriptions)
    && payment.bundleSubscriptions.length > 1
  );
}

async function validateBundleForApproval(payment, session) {
  const expectedIds = payment.bundleSubscriptions.map((id) => String(id));
  const bundleSubs = await StudentSubscription.find({
    _id: { $in: payment.bundleSubscriptions },
    familyBundleId: payment.familyBundleId,
  }).session(session);

  if (!Array.isArray(bundleSubs) || bundleSubs.length !== expectedIds.length || bundleSubs.length < 2) {
    const error = new Error('Family bundle subscriptions are incomplete or missing');
    error.code = 'BUNDLE_SUBSCRIPTIONS_INCOMPLETE';
    error.status = 409;
    throw error;
  }

  const paymentCurrency = String(payment.currency || '').toUpperCase();
  let expectedBundleMinor = 0;

  for (const sub of bundleSubs) {
    if (sub.status && !['payment_review', 'pending_payment'].includes(String(sub.status))) {
      const error = new Error('One or more family bundle subscriptions are not awaiting payment review');
      error.code = 'SUBSCRIPTION_NOT_IN_REVIEW';
      error.status = 409;
      throw error;
    }
    if (sub.currency !== undefined && String(sub.currency || '').toUpperCase() !== paymentCurrency) {
      const error = new Error('Payment currency does not match family bundle subscription currency');
      error.code = 'PAYMENT_CURRENCY_MISMATCH';
      error.status = 409;
      throw error;
    }
    expectedBundleMinor += Number(sub.totalAmountMinor);
  }

  if (!Number.isSafeInteger(expectedBundleMinor) || Number(payment.amountMinor) !== expectedBundleMinor) {
    const error = new Error('Payment amount does not match family bundle totalAmountMinor');
    error.code = 'PAYMENT_AMOUNT_MISMATCH';
    error.status = 409;
    throw error;
  }

  return bundleSubs;
}

async function approveBundleSubscriptions(payment, bundleSubs, paidAt, session) {
  for (const sub of bundleSubs) {
    sub.status = 'awaiting_placement';
    sub.payment = payment._id;
    sub.paidAt = paidAt;
    if (typeof sub.save === 'function') {
      await sub.save({ session });
    } else {
      await StudentSubscription.updateOne(
        { _id: sub._id, familyBundleId: payment.familyBundleId },
        { $set: { status: 'awaiting_placement', payment: payment._id, paidAt } },
        { session }
      );
    }
  }

  return {
    paymentId: String(payment._id),
    paymentStatus: payment.status,
    enrollmentId: null,
    enrollmentCreated: false,
    studentId: payment.student ? String(payment.student) : String(bundleSubs[0].student),
    courseId: null,
    subscriptionId: payment.subscription ? String(payment.subscription) : String(bundleSubs[0]._id),
    subscriptionStatus: 'awaiting_placement',
    awaitingPlacement: true,
    renewalQueued: false,
    renewalActivated: false,
    renewalCircleId: null,
    familyBundleId: String(payment.familyBundleId),
    bundleGuardian: payment.bundleGuardian ? String(payment.bundleGuardian) : null,
    bundleSubscriptionIds: bundleSubs.map((s) => String(s._id)),
    bundleStudentIds: [...new Set(bundleSubs.map((s) => String(s.student)).filter(Boolean))],
  };
}

async function rejectBundleSubscriptions(payment, session) {
  const bundleSubs = await StudentSubscription.find({
    _id: { $in: payment.bundleSubscriptions },
    familyBundleId: payment.familyBundleId,
  }).session(session);

  const validSubs = Array.isArray(bundleSubs) ? bundleSubs : [];
  for (const sub of validSubs) {
    if (
      sub.status !== 'payment_review'
      || (sub.payment && String(sub.payment) !== String(payment._id))
    ) {
      continue;
    }
    const otherPendingSub = await StudentSubscription.findOne({
      student: sub.student,
      status: 'pending_payment',
      _id: { $ne: sub._id },
    }).session(session);

    const nextSubStatus = otherPendingSub ? 'cancelled' : 'pending_payment';
    await StudentSubscription.updateOne(
      {
        _id: sub._id,
        student: sub.student,
        status: 'payment_review',
        $or: [{ payment: payment._id }, { payment: null }, { payment: { $exists: false } }],
      },
      {
        $set: { status: nextSubStatus },
        $unset: { payment: 1, paidAt: 1, preferredTeacher: 1 },
      },
      { session }
    );
  }

  return {
    familyBundleId: String(payment.familyBundleId),
    bundleGuardian: payment.bundleGuardian ? String(payment.bundleGuardian) : null,
    bundleSubscriptionIds: validSubs.map((s) => String(s._id)),
    bundleStudentIds: [...new Set(validSubs.map((s) => String(s.student)).filter(Boolean))],
  };
}

async function processManualPaymentReview({
  paymentId,
  adminId,
  action,
  note = '',
  req = null,
}) {
  const normalizedAction = String(action || '').trim().toLowerCase();
  if (!['approve', 'reject'].includes(normalizedAction)) {
    const error = new Error('Invalid manual payment review action');
    error.code = 'INVALID_REVIEW_ACTION';
    throw error;
  }

  // A production reconnect must fail closed (503) instead of buffering an
  // unlocked read or starting a non-transactional review. Unit-test doubles
  // that stub the models/session without a connection are still allowed.
  assertCircleSeatDatabaseReady();

  const shouldWriteAudit = Boolean(
    req
    || mongoose.connection.readyState === 1
    || AdminAuditLog.create !== mongoose.Model.create
  );

  const session = await mongoose.startSession();
  let result = null;
  let settledMeta = null;

  try {
    await session.withTransaction(async () => {
      const payment = await Payment.findOne({
        _id: paymentId,
        provider: 'manual',
        kind: { $in: ['course_enrollment', 'subscription'] },
      }).session(session);

      if (!payment) {
        const error = new Error('Payment not found');
        error.code = 'PAYMENT_NOT_FOUND';
        throw error;
      }

      if (payment.status !== 'pending') {
        const error = new Error('Payment has already been reviewed');
        error.code = 'PAYMENT_ALREADY_REVIEWED';
        throw error;
      }

      payment.manual.reviewedAt = new Date();
      payment.manual.reviewedBy = adminId;
      payment.manual.reviewAction = normalizedAction;
      payment.manual.reviewNote = String(note || '').trim().slice(0, 500);

      if (normalizedAction === 'approve') {
        let subscription = null;
        let bundleSubs = null;
        const isBundle = isFamilyBundlePayment(payment);
        if (payment.kind === 'course_enrollment') {
          if (mongoose.connection.readyState === 1 || Course.findOne !== mongoose.Model.findOne) {
            const targetCourse = await Course.findOne({
              _id: payment.course,
              status: 'published',
            }).session(session);
            if (!targetCourse) {
              const error = new Error('Course is no longer published or available');
              error.code = 'COURSE_UNAVAILABLE';
              error.status = 409;
              throw error;
            }
          }
          const alreadyEnrolled = await Enrollment.findOne({
            student: payment.student,
            course: payment.course,
          }).session(session);
          if (alreadyEnrolled && alreadyEnrolled.status !== 'cancelled') {
            const error = new Error('Student is already enrolled in this course');
            error.code = 'ALREADY_ENROLLED';
            throw error;
          }
        } else if (payment.kind === 'subscription' && isBundle) {
          bundleSubs = await validateBundleForApproval(payment, session);
        } else if (payment.kind === 'subscription') {
          subscription = await StudentSubscription.findOne({
            _id: payment.subscription,
            student: payment.student,
          }).session(session);

          if (!subscription) {
            const error = new Error('Subscription not found for payment');
            error.code = 'SUBSCRIPTION_NOT_FOUND';
            throw error;
          }

          if (
            subscription.status
            && !['payment_review', 'pending_payment'].includes(String(subscription.status))
          ) {
            const error = new Error('Subscription is not awaiting payment review');
            error.code = 'SUBSCRIPTION_NOT_IN_REVIEW';
            error.status = 409;
            throw error;
          }

          if (
            subscription.totalAmountMinor !== undefined
            && Number(payment.amountMinor) !== Number(subscription.totalAmountMinor)
          ) {
            const error = new Error('Payment amount does not match subscription totalAmountMinor');
            error.code = 'PAYMENT_AMOUNT_MISMATCH';
            error.status = 409;
            throw error;
          }

          if (
            subscription.currency !== undefined
            && String(payment.currency || '').toUpperCase() !== String(subscription.currency || '').toUpperCase()
          ) {
            const error = new Error('Payment currency does not match subscription currency');
            error.code = 'PAYMENT_CURRENCY_MISMATCH';
            error.status = 409;
            throw error;
          }
        }

        assertPaymentTransition(payment.status, 'succeeded');
        payment.status = 'succeeded';
        payment.settledAt = new Date();
        payment.providerTransactionId = `manual-review:${payment._id}`;
        payment.failureCode = undefined;
        await payment.save({ session });

        settledMeta = {
          amountMinor: Number(payment.amountMinor || 0),
          currency: String(payment.currency || 'EGP').toUpperCase(),
          kind: String(payment.kind || 'subscription'),
          settledAt: payment.settledAt,
        };

        if (payment.kind === 'subscription' && isBundle && bundleSubs) {
          result = await approveBundleSubscriptions(payment, bundleSubs, new Date(), session);
        } else if (payment.kind === 'subscription') {

          const paidAt = new Date();
          let renewalQueued = false;
          let renewalActivated = false;
          // US-026 review fix: remember the candidate circle from the freshly
          // read renewal BEFORE any awaiting_placement branch clears
          // `subscription.circle`. The route uses this candidate to retry
          // placement through `placeSubscription`, which re-validates teacher,
          // compatibility, capacity and writes the full seat projections; the
          // persisted renewal keeps `circle: null` until placement succeeds.
          const renewalCircleId = subscription.circle ? String(subscription.circle) : null;

          if (subscription.renewalOf) {
            // US-026: the renewal approval is a seat decision. Take the shared
            // circle revision lock inside this transaction BEFORE reading the
            // source or deciding whether the source still holds the seat / which
            // circle reference to keep. A refund of the source bumps the same
            // circle in its own transaction whenever the source still holds that
            // seat, so the two transactions serialize: either the refund commits
            // first and this approval retries against a fresh snapshot (source
            // cancelled -> awaiting_placement, no circle), or this approval
            // commits first and the refund sees the queued renewal and detaches
            // it. The bump rolls back with the transaction on failure.
            await lockCircleRevisions([subscription.circle], session);
            const source = await StudentSubscription.findOne({
              _id: subscription.renewalOf,
              student: payment.student,
            }).session(session);

            // A queued renewal keeps pointing at the circle only while the live
            // source actually owns that seat: same circle reference AND current
            // membership (circle roster + User.circle) read under the lock.
            const seatVerified = !canValidateCircleSeat(session)
              || await isStudentSeatedInCircle(subscription.circle, payment.student, session);
            const sourceHoldsSeat = Boolean(
              source
              && LIVE_CIRCLE_SEAT_STATUSES.includes(String(source.status))
              && Number(source.sessionsRemaining || 0) > 0
              && subscription.circle
              && String(source.circle || '') === String(subscription.circle)
              && seatVerified
            );

            if (sourceHoldsSeat) {
              subscription.status = 'renewal_queued';
              subscription.renewalQueuedAt = paidAt;
              renewalQueued = true;
            } else if (source?.status === 'completed' && subscription.circle) {
              const circle = await GroupCircle.findById(subscription.circle).session(session);
              const plan = getPlan(subscription.planKey);

              // Safeguarding parity with subscriptionPlacement.placeSubscription:
              // never seat a student in a circle whose gender/age group excludes them.
              const circleGender = String(circle?.gender || '');
              const studentDoc = circle
                ? await User.findById(payment.student).select('gender age').session(session).lean()
                : null;
              const sGender = String(studentDoc?.gender || '');
              const sAge = Number(studentDoc?.age || 0);
              const circleMatchesStudent = !circleGender
                || (['boys', 'men'].includes(circleGender) && sGender === 'male'
                  && !(circleGender === 'boys' && sAge >= 18)
                  && !(circleGender === 'men' && sAge < 18))
                || (['girls', 'women'].includes(circleGender) && sGender === 'female'
                  && !(circleGender === 'girls' && sAge >= 18)
                  && !(circleGender === 'women' && sAge < 18))
                || (circleGender === 'kids_mixed' && sAge > 0 && sAge <= 12);

              if (
                circle
                && plan
                && circleMatchesStudent
                && !['paused', 'completed'].includes(circle.status)
                && circle.subscriptionPlanKey === subscription.planKey
                && (!circle.subscriptionSection || circle.subscriptionSection === subscription.section)
                && String(circle.teacher) === String(subscription.preferredTeacher)
                && (circle.students || []).length < operationalCapacity(circle, plan)
              ) {
                const alreadyMember = (circle.students || []).some(
                  (studentId) => String(studentId) === String(payment.student)
                );
                if (!alreadyMember) circle.students.push(payment.student);

                circle.capacity = operationalCapacity(circle, plan);
                circle.status = circleStatusForCount(circle, plan);

                await circle.save({ session });
                await User.updateOne(
                  { _id: payment.student },
                  { $set: { circle: circle._id } },
                  { session }
                );

                subscription.placedAt = paidAt;
                subscription.status = isRunningCircle(circle) ? 'active' : 'placed';
                if (subscription.status === 'active') {
                  subscription.startedAt = paidAt;
                  renewalActivated = true;
                  await syncUpcomingCircleAttendance(circle._id, payment.student, paidAt, session);
                }
              } else {
                subscription.status = 'awaiting_placement';
                subscription.circle = null;
              }
            } else {
              subscription.status = 'awaiting_placement';
              subscription.circle = null;
            }
          } else {
            subscription.status = 'awaiting_placement';
          }

          subscription.payment = payment._id;
          subscription.paidAt = paidAt;
          await subscription.save({ session });

          result = {
            paymentId: String(payment._id),
            paymentStatus: payment.status,
            enrollmentId: null,
            enrollmentCreated: false,
            studentId: payment.student ? String(payment.student) : null,
            courseId: null,
            subscriptionId: String(subscription._id),
            subscriptionStatus: subscription.status,
            awaitingPlacement: subscription.status === 'awaiting_placement',
            renewalQueued,
            renewalActivated,
            renewalCircleId,
          };
        } else {
          const fulfillment = await createEnrollmentForSettledPayment(payment, session);
          result = {
            paymentId: String(payment._id),
            paymentStatus: payment.status,
            enrollmentId: fulfillment.enrollment ? String(fulfillment.enrollment._id) : null,
            enrollmentCreated: fulfillment.created,
            studentId: payment.student ? String(payment.student) : null,
            courseId: payment.course ? String(payment.course) : null,
            subscriptionId: null,
            awaitingPlacement: false,
          };
        }
      } else {
        assertPaymentTransition(payment.status, 'failed');
        payment.status = 'failed';
        payment.failedAt = new Date();
        payment.failureCode = 'MANUAL_PAYMENT_REJECTED';
        await payment.save({ session });

        let bundleRejectInfo = null;
        if (isFamilyBundlePayment(payment)) {
          bundleRejectInfo = await rejectBundleSubscriptions(payment, session);
        } else if (payment.kind === 'subscription' && payment.subscription) {
          let shouldResetSubscription = true;
          let nextSubStatus = 'pending_payment';
          let isRenewal = false;

          if (mongoose.connection.readyState === 1 || StudentSubscription.findOne !== mongoose.Model.findOne) {
            const targetSub = await StudentSubscription.findOne({
              _id: payment.subscription,
              student: payment.student,
            }).session(session);
            if (
              !targetSub
              || targetSub.status !== 'payment_review'
              || (targetSub.payment && String(targetSub.payment) !== String(payment._id))
            ) {
              shouldResetSubscription = false;
            } else {
              isRenewal = Boolean(targetSub?.renewalOf);

              const otherPendingSub = await StudentSubscription.findOne({
                student: payment.student,
                status: 'pending_payment',
                _id: { $ne: payment.subscription },
              }).session(session);

              if (otherPendingSub) {
                nextSubStatus = 'cancelled';
              }
            }
          }

          if (shouldResetSubscription) {
            await StudentSubscription.updateOne(
              {
                _id: payment.subscription,
                student: payment.student,
                status: 'payment_review',
                $or: [{ payment: payment._id }, { payment: null }, { payment: { $exists: false } }],
              },
              {
                $set: { status: nextSubStatus },
                $unset: {
                  payment: 1,
                  paidAt: 1,
                  ...(!isRenewal ? { preferredTeacher: 1 } : {}),
                },
              },
              { session }
            );
          }
        }

        result = {
          paymentId: String(payment._id),
          paymentStatus: payment.status,
          enrollmentId: null,
          enrollmentCreated: false,
          studentId: payment.student ? String(payment.student) : null,
          courseId: payment.course ? String(payment.course) : null,
          subscriptionId: payment.subscription ? String(payment.subscription) : null,
          awaitingPlacement: false,
          ...(bundleRejectInfo || {}),
        };
      }

      if (shouldWriteAudit) {
        const isApproved = result.paymentStatus === 'succeeded';
        let auditEntry;
        try {
          auditEntry = await logAdminAction({
            req,
            actorId: adminId,
            action: isApproved ? 'payment.manual.approved' : 'payment.manual.rejected',
            entityType: 'payment',
            entityId: result.paymentId || paymentId,
            reason: String(note || '').trim() || (isApproved ? 'اعتماد تحويل يدوي' : 'رفض تحويل يدوي'),
            metadata: {
              paymentStatus: result.paymentStatus,
              studentId: result.studentId ? String(result.studentId) : undefined,
              subscriptionId: result.subscriptionId ? String(result.subscriptionId) : undefined,
              courseId: result.courseId ? String(result.courseId) : undefined,
              familyBundleId: result.familyBundleId || undefined,
              bundleSubscriptionIds: result.bundleSubscriptionIds || undefined,
            },
            session,
          });
        } catch (auditWriteError) {
          if (auditWriteError && typeof auditWriteError === 'object' && !auditWriteError.code) {
            auditWriteError.code = 'AUDIT_LOG_REQUIRED';
          }
          throw auditWriteError;
        }
        if (!auditEntry) {
          const auditError = new Error('Manual payment review audit record could not be written');
          auditError.code = 'AUDIT_LOG_REQUIRED';
          throw auditError;
        }
      }
    });

    if (result?.paymentStatus === 'succeeded' && result?.studentId) {
      try {
        const { recordPaidConversion } = require('./paidConversionTracker');
        await recordPaidConversion({
          paymentId: result.paymentId,
          studentId: result.studentId,
          bundleStudentIds: Array.isArray(result.bundleStudentIds) ? result.bundleStudentIds : [],
          subscriptionId: result.subscriptionId,
          courseId: result.courseId,
          amountMinor: settledMeta?.amountMinor || 0,
          currency: settledMeta?.currency || 'EGP',
          kind: settledMeta?.kind || 'subscription',
          settledAt: settledMeta?.settledAt || new Date(),
        });
      } catch {
        // Analytics/CAPI enrichment must never fail a committed financial settlement.
      }
    }

    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = {
  processManualPaymentReview,
};
