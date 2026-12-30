'use strict';

const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const PaymentWebhookEvent = require('../models/PaymentWebhookEvent');
const Enrollment = require('../models/Enrollment');
const Progress = require('../models/Progress');
const Course = require('../models/Course');
const Certificate = require('../models/Certificate');
const StudentSubscription = require('../models/StudentSubscription');
const { assertPaymentTransition } = require('../utils/paymentIntegrity');

function majorAmount(amountMinor) {
  return Number(amountMinor) / 100;
}

async function createEnrollmentForSettledPayment(payment, session) {
  const existing = await Enrollment.findOne({
    student: payment.student,
    course: payment.course,
  }).session(session);

  if (existing) {
    if (existing.status === 'cancelled') {
      existing.status = 'active';
      existing.payment = {
        amount: majorAmount(payment.amountMinor),
        currency: payment.currency,
        status: 'completed',
        transactionId: payment.providerTransactionId,
        paidAt: payment.settledAt || new Date(),
      };
      await existing.save({ session });
      await Course.updateOne(
        { _id: payment.course },
        { $inc: { 'stats.enrolled': 1 } },
        { session }
      );
      return { enrollment: existing, created: true };
    }
    return { enrollment: existing, created: false };
  }

  const docs = await Enrollment.create([{
    student: payment.student,
    course: payment.course,
    status: 'active',
    payment: {
      amount: majorAmount(payment.amountMinor),
      currency: payment.currency,
      status: 'completed',
      transactionId: payment.providerTransactionId,
      paidAt: payment.settledAt || new Date(),
    },
  }], { session });

  const enrollment = docs[0];

  await Progress.updateOne(
    { student: payment.student, course: payment.course },
    {
      $setOnInsert: {
        student: payment.student,
        course: payment.course,
        enrollment: enrollment._id,
      },
    },
    { upsert: true, session }
  );

  await Course.updateOne(
    { _id: payment.course },
    { $inc: { 'stats.enrolled': 1 } },
    { session }
  );

  return { enrollment, created: true };
}

async function fulfillSubscriptionForSettledPayment(payment, session) {
  const paidAt = payment.settledAt || new Date();

  if (
    payment.familyBundleId
    && Array.isArray(payment.bundleSubscriptions)
    && payment.bundleSubscriptions.length > 1
  ) {
    const subs = await StudentSubscription.find({
      _id: { $in: payment.bundleSubscriptions },
      familyBundleId: payment.familyBundleId,
    }).session(session);

    for (const sub of subs || []) {
      if (['pending_payment', 'payment_review'].includes(sub.status)) {
        sub.status = 'awaiting_placement';
        sub.payment = payment._id;
        sub.paidAt = paidAt;
        await sub.save({ session });
      }
    }
    return {
      subscriptionFulfilled: true,
      subscriptionStatus: 'awaiting_placement',
      subscriptionId: payment.subscription ? String(payment.subscription) : (subs?.[0]?._id ? String(subs[0]._id) : null),
    };
  }

  if (!payment.subscription) {
    return { subscriptionFulfilled: false, subscriptionStatus: null, subscriptionId: null };
  }

  const sub = await StudentSubscription.findById(payment.subscription).session(session);
  if (!sub) {
    return { subscriptionFulfilled: false, subscriptionStatus: null, subscriptionId: null };
  }

  if (['pending_payment', 'payment_review'].includes(sub.status)) {
    sub.payment = payment._id;
    sub.paidAt = paidAt;
    if (sub.renewalOf) {
      const source = await StudentSubscription.findById(sub.renewalOf).session(session);
      if (source && source.status === 'active' && Number(source.sessionsRemaining || 0) > 0) {
        sub.status = 'renewal_queued';
        sub.renewalQueuedAt = paidAt;
      } else {
        sub.status = 'active';
        sub.placedAt = sub.placedAt || paidAt;
        sub.startedAt = paidAt;
      }
    } else {
      sub.status = 'awaiting_placement';
    }
    await sub.save({ session });
  }

  return {
    subscriptionFulfilled: true,
    subscriptionStatus: sub.status,
    subscriptionId: String(sub._id),
  };
}

async function applyPaymobTransaction({
  payment,
  classification,
  transactionId,
  amountMinor,
  session,
}) {
  const effectiveClassification = (
    classification === 'cancelled'
    && (payment.status === 'succeeded' || payment.status === 'partially_refunded')
  )
    ? 'refunded'
    : classification;

  if (effectiveClassification === 'pending' || effectiveClassification === 'ignored') {
    return { payment, enrollment: null, enrollmentCreated: false, changed: false };
  }

  if (effectiveClassification === 'succeeded') {
    // Already-settled/refunded payments are reconciliation no-ops.
    if (['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) {
      return { payment, enrollment: null, enrollmentCreated: false, changed: false, reason: payment.status === 'refunded' ? 'ALREADY_REFUNDED' : 'ALREADY_SETTLED' };
    }
    if (payment.status === 'created') {
      assertPaymentTransition('created', 'pending');
      payment.status = 'pending';
    }
    assertPaymentTransition(payment.status, 'succeeded');
    payment.status = 'succeeded';
    payment.settledAt = new Date();
    payment.failedAt = undefined;
    payment.providerTransactionId = String(transactionId);
    payment.failureCode = undefined;
    await payment.save({ session });
    if (payment.kind !== 'subscription') {
      const fulfillment = await createEnrollmentForSettledPayment(payment, session);
      return {
        payment,
        enrollment: fulfillment.enrollment,
        enrollmentCreated: fulfillment.created,
        subscriptionFulfilled: false,
        changed: true,
      };
    }

    const subFulfill = await fulfillSubscriptionForSettledPayment(payment, session);
    return {
      payment,
      enrollment: null,
      enrollmentCreated: false,
      subscriptionFulfilled: subFulfill.subscriptionFulfilled,
      subscriptionStatus: subFulfill.subscriptionStatus,
      subscriptionId: subFulfill.subscriptionId,
      changed: true,
    };
  }

  if (effectiveClassification === 'failed') {
    if (payment.status === 'failed') {
      return {
        payment,
        enrollment: null,
        enrollmentCreated: false,
        changed: false,
        reason: 'ALREADY_FAILED',
      };
    }
    if (
      payment.status === 'succeeded'
      || payment.status === 'partially_refunded'
      || payment.status === 'refunded'
    ) {
      return {
        payment,
        enrollment: null,
        enrollmentCreated: false,
        changed: false,
        reason: payment.status === 'refunded' ? 'ALREADY_REFUNDED' : 'ALREADY_SETTLED',
      };
    }
    assertPaymentTransition(payment.status, 'failed');
    payment.status = 'failed';
    payment.failedAt = new Date();
    payment.providerTransactionId = String(transactionId);
    payment.failureCode = 'PROVIDER_REPORTED_FAILURE';
    await payment.save({ session });
    return { payment, enrollment: null, enrollmentCreated: false, changed: true };
  }

  if (effectiveClassification === 'cancelled') {
    if (payment.status === 'cancelled') {
      return { payment, enrollment: null, enrollmentCreated: false, changed: false, reason: 'ALREADY_CANCELLED' };
    }
    if (payment.status === 'created') {
      assertPaymentTransition('created', 'pending');
      payment.status = 'pending';
    }
    assertPaymentTransition(payment.status, 'cancelled');
    payment.status = 'cancelled';
    payment.cancelledAt = new Date();
    payment.providerTransactionId = String(transactionId);
    await payment.save({ session });
    return { payment, enrollment: null, enrollmentCreated: false, changed: true };
  }

  if (effectiveClassification === 'refunded') {
    if (payment.status === 'refunded') {
      return { payment, enrollment: null, enrollmentCreated: false, changed: false, reason: 'ALREADY_REFUNDED' };
    }

    const totalPaidMinor = Math.max(0, Number(payment.amountMinor || 0));
    const currentRefundedMinor = Math.max(0, Number(payment.refundedAmountMinor || 0));
    const deltaMinor = Number.isFinite(Number(amountMinor)) && Number(amountMinor) > 0
      ? Math.round(Number(amountMinor))
      : Math.max(0, totalPaidMinor - currentRefundedMinor);
    const nextRefundedMinor = Math.min(totalPaidMinor, currentRefundedMinor + deltaMinor);

    if (totalPaidMinor > 0 && nextRefundedMinor < totalPaidMinor) {
      assertPaymentTransition(payment.status, 'partially_refunded');
      payment.status = 'partially_refunded';
      payment.refundedAmountMinor = nextRefundedMinor;
      payment.refundedAt = new Date();
      payment.providerTransactionId = String(transactionId);
      await payment.save({ session });
      return { payment, enrollment: null, enrollmentCreated: false, changed: true };
    }

    assertPaymentTransition(payment.status, 'refunded');
    payment.status = 'refunded';
    payment.refundedAmountMinor = totalPaidMinor;
    payment.refundedAt = new Date();
    payment.providerTransactionId = String(transactionId);
    await payment.save({ session });

    const enrollment = await Enrollment.findOne({
      student: payment.student,
      course: payment.course,
    }).session(session);

    if (enrollment) {
      const wasActive = enrollment.status !== 'cancelled';
      enrollment.status = 'cancelled';
      enrollment.payment.status = 'refunded';
      await enrollment.save({ session });

      if (wasActive && payment.course) {
        await Course.updateOne(
          { _id: payment.course, 'stats.enrolled': { $gt: 0 } },
          { $inc: { 'stats.enrolled': -1 } },
          { session }
        );
      }
    }

    if (
      payment.student
      && payment.course
      && (mongoose.connection.readyState === 1 || Certificate.updateMany !== mongoose.Model.updateMany)
    ) {
      await Certificate.updateMany(
        { student: payment.student, course: payment.course, status: 'active' },
        {
          $set: {
            status: 'revoked',
            revokedAt: new Date(),
            revocationReason: 'Payment refunded',
          },
        },
        { session }
      );
    }

    return { payment, enrollment, enrollmentCreated: false, changed: true };
  }

  return { payment, enrollment: null, enrollmentCreated: false, changed: false };
}

async function processPaymobWebhook({
  eventId,
  eventType,
  payloadHash,
  merchantReference,
  providerOrderId,
  amountMinor,
  currency,
  classification,
  transactionId,
}) {
  const session = await mongoose.startSession();
  let result = null;
  let settledMeta = null;

  try {
    await session.withTransaction(async () => {
      const event = new PaymentWebhookEvent({
        provider: 'paymob',
        eventId: String(eventId),
        eventType: String(eventType || 'TRANSACTION'),
        payloadHash,
        status: 'received',
      });
      await event.save({ session });

      if (!mongoose.Types.ObjectId.isValid(String(merchantReference || ''))) {
        event.status = 'ignored';
        event.failureCode = 'UNKNOWN_MERCHANT_REFERENCE';
        event.processedAt = new Date();
        await event.save({ session });
        result = { accepted: true, processed: false, reason: event.failureCode };
        return;
      }

      const payment = await Payment.findOne({
        _id: merchantReference,
        provider: 'paymob',
      }).session(session);

      if (!payment) {
        event.status = 'ignored';
        event.failureCode = 'PAYMENT_NOT_FOUND';
        event.processedAt = new Date();
        await event.save({ session });
        result = { accepted: true, processed: false, reason: event.failureCode };
        return;
      }

      event.payment = payment._id;

      const isRefundEvent = classification === 'refunded'
        || (classification === 'cancelled' && (payment.status === 'succeeded' || payment.status === 'partially_refunded'));
      const remainingRefundable = Math.max(0, Number(payment.amountMinor || 0) - Number(payment.refundedAmountMinor || 0));
      const amountMatches = isRefundEvent
        ? (
          Number.isFinite(Number(amountMinor))
          && Number(amountMinor) > 0
          && Number(amountMinor) <= Number(payment.amountMinor)
          && (remainingRefundable === 0 || Number(amountMinor) <= remainingRefundable)
        )
        : Number(amountMinor) === Number(payment.amountMinor);

      if (
        !amountMatches
        || String(currency || '').toUpperCase() !== String(payment.currency || '').toUpperCase()
        || (
          payment.providerOrderId
          && String(providerOrderId || '') !== String(payment.providerOrderId)
        )
      ) {
        event.status = 'failed';
        event.failureCode = 'PAYMENT_DETAILS_MISMATCH';
        event.processedAt = new Date();
        await event.save({ session });
        result = { accepted: true, processed: false, reason: event.failureCode };
        return;
      }

      let applied;
      try {
        applied = await applyPaymobTransaction({
          payment,
          classification,
          transactionId,
          amountMinor,
          session,
        });
      } catch (txErr) {
        if (txErr?.code === 'INVALID_PAYMENT_TRANSITION') {
          event.status = 'ignored';
          event.failureCode = 'INVALID_PAYMENT_TRANSITION';
          event.processedAt = new Date();
          await event.save({ session });
          result = { accepted: true, processed: false, reason: event.failureCode };
          return;
        }
        throw txErr;
      }

      const nonEffectiveClassification = classification === 'pending' || classification === 'ignored';
      if (nonEffectiveClassification) {
        event.status = 'ignored';
      } else if (applied.changed) {
        event.status = 'processed';
        event.failureCode = undefined;
      } else {
        event.status = 'ignored';
        event.failureCode = applied.reason || 'NO_STATE_CHANGE';
      }
      event.processedAt = new Date();
      await event.save({ session });

      result = {
        accepted: true,
        processed: event.status === 'processed',
        noop: !nonEffectiveClassification && !applied.changed,
        ...(event.failureCode ? { reason: event.failureCode } : {}),
        paymentId: String(payment._id),
        paymentStatus: payment.status,
        enrollmentCreated: Boolean(applied.enrollmentCreated),
        subscriptionFulfilled: Boolean(applied.subscriptionFulfilled),
        subscriptionStatus: applied.subscriptionStatus || null,
        subscriptionId: applied.subscriptionId || (payment.subscription ? String(payment.subscription) : null),
        studentId: payment.student ? String(payment.student) : null,
        courseId: payment.course ? String(payment.course) : null,
      };
      if (event.status === 'processed' && payment.status === 'succeeded') {
        settledMeta = {
          amountMinor: Number(payment.amountMinor || 0),
          currency: String(payment.currency || 'EGP').toUpperCase(),
          kind: String(payment.kind || 'course_enrollment'),
          subscriptionId: payment.subscription ? String(payment.subscription) : null,
          settledAt: payment.settledAt || new Date(),
        };
      }
    });

    if (result?.processed && result?.paymentStatus === 'succeeded' && result?.studentId) {
      try {
        const { recordPaidConversion } = require('./paidConversionTracker');
        await recordPaidConversion({
          paymentId: result.paymentId,
          studentId: result.studentId,
          subscriptionId: settledMeta?.subscriptionId || null,
          courseId: result.courseId,
          amountMinor: settledMeta?.amountMinor || 0,
          currency: settledMeta?.currency || 'EGP',
          kind: settledMeta?.kind || 'course_enrollment',
          settledAt: settledMeta?.settledAt || new Date(),
        });
      } catch {
        // Post-settlement analytics/CAPI tracking must never fail webhook acknowledgement.
      }
    }

    return result || { accepted: true, processed: false };
  } catch (error) {
    if (error?.code === 11000) {
      return {
        accepted: true,
        processed: false,
        duplicate: true,
      };
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

module.exports = {
  majorAmount,
  createEnrollmentForSettledPayment,
  fulfillSubscriptionForSettledPayment,
  applyPaymobTransaction,
  processPaymobWebhook,
};
