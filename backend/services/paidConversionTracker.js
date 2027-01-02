'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const TrialRequest = require('../models/TrialRequest');
const IdentityLink = require('../models/IdentityLink');
const VisitorProfile = require('../models/VisitorProfile');
const { markVisitorSubscribed } = require('./analyticsIntel');
const { enqueueMetaPurchaseEvent } = require('./metaCapi');

function canQueryModel(Model, method = 'findOne') {
  return Boolean(
    Model
    && typeof Model[method] === 'function'
    && (
      (mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db))
      || Model[method] !== mongoose.Model[method]
    )
  );
}

function normalizePhoneDigits(raw = '') {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
  return digits;
}

/**
 * Post-settlement conversion hook (runs strictly AFTER a payment transaction commits):
 * 1. Marks the linked VisitorProfile as `subscribed` (for campaign ROAS).
 * 2. Auto-stamps `TrialRequest.paidConvertedAt` on matching trial(s) so the
 *    Post-Trial Closing Rescue Queue removes converted students immediately.
 * 3. Fires an idempotent Meta CAPI `Purchase` event (`purchase:<paymentId>`)
 *    with hashed customer signals + fbclid/fbc + exact paid amount and currency.
 *
 * Must NEVER throw into a financial settlement path.
 */
async function recordPaidConversion({
  paymentId,
  studentId,
  bundleStudentIds = [],
  subscriptionId = null,
  courseId = null,
  amountMinor = 0,
  currency = 'EGP',
  kind = 'subscription',
  settledAt = null,
} = {}) {
  const cleanPaymentId = String(paymentId || '').trim();
  const primaryStudentId = String(studentId || '').trim();
  const allStudentIds = Array.from(
    new Set(
      [primaryStudentId, ...(Array.isArray(bundleStudentIds) ? bundleStudentIds : [])]
        .map((id) => String(id || '').trim())
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
    )
  );

  if (!cleanPaymentId || allStudentIds.length === 0) {
    return { tracked: false, reason: 'missing_identifiers' };
  }

  const paidAt = settledAt ? new Date(settledAt) : new Date();
  const safeMinor = Math.max(0, Number(amountMinor || 0));
  const safeCurrency = String(currency || 'EGP').trim().toUpperCase().slice(0, 8) || 'EGP';

  // 1. Mark VisitorProfile(s) subscribed for Campaign ROAS tracking
  for (const sid of allStudentIds) {
    try {
      await markVisitorSubscribed({
        userId: sid,
        paymentId: cleanPaymentId,
        subscriptionId: subscriptionId || undefined,
      });
    } catch {
      // Never fail post-settlement enrichment
    }
  }

  let userDoc = null;
  if (canQueryModel(User, 'findById')) {
    try {
      userDoc = await User.findById(allStudentIds[0])
        .select('name email phone whatsappPhone phoneNormalized')
        .lean();
    } catch {
      userDoc = null;
    }
  }

  const studentObjectIds = allStudentIds.map((id) => new mongoose.Types.ObjectId(id));
  const phoneCandidates = [];
  if (userDoc) {
    for (const candidate of [userDoc.whatsappPhone, userDoc.phone, userDoc.phoneNormalized]) {
      const clean = String(candidate || '').trim();
      if (clean) phoneCandidates.push(clean);
      const digits = normalizePhoneDigits(clean);
      if (digits && digits.length >= 8) {
        phoneCandidates.push(digits, `+${digits}`);
      }
    }
  }

  // 2. Auto-stamp matching TrialRequest(s) with paidConvertedAt and grab ad attribution
  let matchedTrial = null;
  let trialsStamped = 0;
  if (canQueryModel(TrialRequest, 'findOne') && canQueryModel(TrialRequest, 'updateMany')) {
    try {
      const trialMatchOr = [
        { studentUser: { $in: studentObjectIds } },
        { submittedBy: { $in: studentObjectIds } },
      ];
      const uniquePhones = Array.from(new Set(phoneCandidates)).slice(0, 8);
      if (uniquePhones.length > 0) {
        trialMatchOr.push({ whatsappPhone: { $in: uniquePhones } });
        trialMatchOr.push({ phone: { $in: uniquePhones } });
      }

      matchedTrial = await TrialRequest.findOne({ $or: trialMatchOr })
        .sort({ createdAt: -1 })
        .select('_id whatsappPhone phone studentName guardianName email fbclid utmSource utmCampaign createdAt paidConvertedAt')
        .lean();

      const updatePayload = {
        paidConvertedAt: paidAt,
        paidAmountMinor: safeMinor,
        paidCurrency: safeCurrency,
        closingStage: 'won',
      };
      if (mongoose.Types.ObjectId.isValid(cleanPaymentId)) {
        updatePayload.paidPaymentId = new mongoose.Types.ObjectId(cleanPaymentId);
      }

      const updateRes = await TrialRequest.updateMany(
        {
          $or: trialMatchOr,
          paidConvertedAt: null,
        },
        { $set: updatePayload }
      );
      trialsStamped = Number(updateRes?.modifiedCount || 0);
    } catch {
      // Never fail post-settlement enrichment
    }
  }

  // Fallback attribution lookup via IdentityLink -> VisitorProfile if trial had no fbclid
  let fbclid = String(matchedTrial?.fbclid || '').trim();
  let fbclidAt = matchedTrial?.createdAt || null;
  if (!fbclid && canQueryModel(IdentityLink, 'findOne') && canQueryModel(VisitorProfile, 'findOne')) {
    try {
      const link = await IdentityLink.findOne({
        leadType: 'student',
        leadId: { $in: studentObjectIds },
      })
        .sort({ createdAt: -1 })
        .select('visitorId')
        .lean();
      if (link?.visitorId) {
        const profile = await VisitorProfile.findOne({ visitorId: link.visitorId })
          .select('fbclid firstSeenAt')
          .lean();
        if (profile?.fbclid) {
          fbclid = String(profile.fbclid).trim();
          fbclidAt = profile.firstSeenAt || null;
        }
      }
    } catch {
      // Ignore optional attribution lookup errors
    }
  }

  // 3. Dispatch idempotent Meta CAPI Purchase event (non-blocking)
  const customerPhone = userDoc?.whatsappPhone || userDoc?.phone || matchedTrial?.whatsappPhone || matchedTrial?.phone || '';
  const customerName = userDoc?.name || matchedTrial?.guardianName || matchedTrial?.studentName || '';
  const customerEmail = userDoc?.email || matchedTrial?.email || '';
  const contentType = kind === 'subscription' ? 'subscription' : 'course';
  const contentIds = [subscriptionId, courseId, cleanPaymentId].map((x) => String(x || '').trim()).filter(Boolean).slice(0, 3);

  enqueueMetaPurchaseEvent({
    paymentId: cleanPaymentId,
    amountMinor: safeMinor,
    currency: safeCurrency,
    contentType,
    contentName: kind === 'subscription' ? 'Academy Quran Subscription' : 'Academy Course Enrollment',
    contentIds,
    phone: customerPhone,
    firstName: customerName,
    email: customerEmail,
    externalId: allStudentIds[0],
    fbclid,
    fbclidAt,
  });

  return {
    tracked: true,
    paymentId: cleanPaymentId,
    eventId: `purchase:${cleanPaymentId}`,
    trialsStamped,
    hasFbclid: Boolean(fbclid),
  };
}

module.exports = {
  recordPaidConversion,
};
