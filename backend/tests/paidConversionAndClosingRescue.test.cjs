'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const metaCapi = require('../services/metaCapi');
const { recordPaidConversion } = require('../services/paidConversionTracker');
const trialsRouter = require('../routes/trials');
const User = require('../models/User');
const TrialRequest = require('../models/TrialRequest');
const IdentityLink = require('../models/IdentityLink');
const VisitorProfile = require('../models/VisitorProfile');

test('metaCapi hashes email/externalId and formats fbclid into Meta fbc string', () => {
  const userData = metaCapi.buildMetaUserData({
    phone: '+201012345678',
    firstName: 'أحمد محمد',
    email: ' Ahmed@Example.com ',
    externalId: '507f1f77bcf86cd799439011',
    fbclid: 'IwAR3testClickId',
    fbclidAt: '2026-12-20T10:00:00.000Z',
  });

  assert.ok(Array.isArray(userData.ph) && userData.ph[0].length === 64);
  assert.ok(Array.isArray(userData.fn) && userData.fn[0].length === 64);
  assert.ok(Array.isArray(userData.em) && userData.em[0].length === 64);
  assert.ok(Array.isArray(userData.external_id) && userData.external_id[0].length === 64);
  assert.equal(userData.em[0], metaCapi.hashEmailSha256('ahmed@example.com'));
  assert.equal(userData.fbc, `fb.1.${Date.parse('2026-12-20T10:00:00.000Z')}.IwAR3testClickId`);
});

test('sendMetaPurchaseEvent produces deterministic idempotent eventId and customData even when skipped without credentials', async () => {
  const prevPixel = process.env.META_PIXEL_ID;
  const prevToken = process.env.META_CAPI_ACCESS_TOKEN;
  delete process.env.META_PIXEL_ID;
  delete process.env.META_CAPI_ACCESS_TOKEN;

  try {
    const res = await metaCapi.sendMetaPurchaseEvent({
      paymentId: '507f1f77bcf86cd799439055',
      amountMinor: 49900,
      currency: 'egp',
      contentType: 'subscription',
      contentIds: ['507f1f77bcf86cd799439066'],
      phone: '+201012345678',
      email: 'parent@example.com',
    });

    assert.equal(res.skipped, true);
    assert.equal(res.eventName, 'Purchase');
    assert.equal(res.eventId, 'purchase:507f1f77bcf86cd799439055');
    assert.deepEqual(res.customData, {
      value: 499,
      currency: 'EGP',
      order_id: '507f1f77bcf86cd799439055',
      content_type: 'subscription',
      content_ids: ['507f1f77bcf86cd799439066'],
    });
  } finally {
    if (prevPixel !== undefined) process.env.META_PIXEL_ID = prevPixel;
    if (prevToken !== undefined) process.env.META_CAPI_ACCESS_TOKEN = prevToken;
  }
});

test('recordPaidConversion stamps TrialRequest.paidConvertedAt and returns Purchase eventId without throwing', async () => {
  const originals = {
    userFindById: User.findById,
    trialFindOne: TrialRequest.findOne,
    trialUpdateMany: TrialRequest.updateMany,
    idLinkFindOne: IdentityLink.findOne,
    visitorFindOne: VisitorProfile.findOne,
  };

  let capturedUpdate = null;

  User.findById = () => ({
    select: () => ({
      lean: async () => ({
        _id: '507f1f77bcf86cd799439011',
        name: 'ولي الأمر حسام',
        email: 'parent@wahy.test',
        phone: '+201012345678',
        whatsappPhone: '+201012345678',
      }),
    }),
  });
  TrialRequest.findOne = () => ({
    sort: () => ({
      select: () => ({
        lean: async () => ({
          _id: '507f1f77bcf86cd799439022',
          whatsappPhone: '+201012345678',
          studentName: 'عمر',
          fbclid: 'fbclid_abc_123',
          createdAt: new Date('2026-12-25T10:00:00.000Z'),
        }),
      }),
    }),
  });
  TrialRequest.updateMany = async (filter, update) => {
    capturedUpdate = { filter, update };
    return { modifiedCount: 1 };
  };
  IdentityLink.findOne = () => ({
    sort: () => ({ select: () => ({ lean: async () => null }) }),
  });
  VisitorProfile.findOne = () => ({
    select: () => ({ lean: async () => null }),
  });

  try {
    const out = await recordPaidConversion({
      paymentId: '507f1f77bcf86cd799439055',
      studentId: '507f1f77bcf86cd799439011',
      subscriptionId: '507f1f77bcf86cd799439066',
      amountMinor: 120000,
      currency: 'EGP',
      kind: 'subscription',
    });

    assert.equal(out.tracked, true);
    assert.equal(out.eventId, 'purchase:507f1f77bcf86cd799439055');
    assert.equal(out.trialsStamped, 1);
    assert.equal(out.hasFbclid, true);
    assert.ok(capturedUpdate);
    assert.equal(capturedUpdate.filter.paidConvertedAt, null);
    assert.equal(capturedUpdate.update.$set.paidAmountMinor, 120000);
    assert.equal(capturedUpdate.update.$set.paidCurrency, 'EGP');
  } finally {
    User.findById = originals.userFindById;
    TrialRequest.findOne = originals.trialFindOne;
    TrialRequest.updateMany = originals.trialUpdateMany;
    IdentityLink.findOne = originals.idLinkFindOne;
    VisitorProfile.findOne = originals.visitorFindOne;
  }
});

test('computeClosingRescueMeta flags completed unconverted trials >=24h as urgent and clears once paidConvertedAt is set', () => {
  const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000);
  const urgentMeta = trialsRouter.computeClosingRescueMeta({
    status: 'completed',
    assessment: { evaluatedAt: twoDaysAgo },
    closingFollowUpCount: 1,
  });
  assert.equal(urgentMeta.needsRescue, true);
  assert.equal(urgentMeta.urgent, true);
  assert.ok(urgentMeta.hoursSinceCompleted >= 47);
  assert.equal(urgentMeta.followUpCount, 1);

  const paidMeta = trialsRouter.computeClosingRescueMeta({
    status: 'completed',
    paidConvertedAt: new Date(),
    assessment: { evaluatedAt: twoDaysAgo },
  });
  assert.equal(paidMeta.needsRescue, false);
  assert.equal(paidMeta.urgent, false);
  assert.equal(paidMeta.paidConverted, true);
});
