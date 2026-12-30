'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const offersRouter = require('../routes/offers');

test('normalizeSlug produces safe URL-friendly campaign slugs and rejects reserved slugs', () => {
  assert.equal(offersRouter.normalizeSlug('  Ramadan 2027 Offer!! '), 'ramadan-2027-offer');
  const reserved = offersRouter.sanitizeOfferInput({ slug: 'parents-gift', titleAr: 'عرض مكرر' });
  assert.equal(reserved.code, 'RESERVED_SLUG');
  const invalid = offersRouter.sanitizeOfferInput({ slug: '!', titleAr: 'عرض' });
  assert.equal(invalid.code, 'INVALID_SLUG');
});

test('sanitizeOfferInput validates dates, audience, program, promoCode, and highlights cleanly', () => {
  const res = offersRouter.sanitizeOfferInput({
    slug: 'ramadan-2027',
    status: 'active',
    titleAr: 'عرض رمضان المبارك لتحفيظ القرآن',
    titleEn: 'Ramadan Quran Memorization Offer',
    discountLabelAr: 'خصم 20% لأول شهر',
    promoCode: 'ramadan20!',
    targetAudience: 'child',
    lockedProgram: 'memorization',
    recommendedPlanKey: 'private',
    showAnnouncementBar: true,
    showInMobileApp: true,
    highlightsAr: 'معلّم مجاز\nمرونة كاملة في المواعيد\n\nتقييم مجاني',
    startsAt: '2026-12-01T00:00:00.000Z',
    endsAt: '2027-04-01T00:00:00.000Z',
  });

  assert.equal(res.error, undefined);
  assert.equal(res.data.slug, 'ramadan-2027');
  assert.equal(res.data.promoCode, 'RAMADAN20');
  assert.equal(res.data.targetAudience, 'child');
  assert.equal(res.data.lockedProgram, 'memorization');
  assert.equal(res.data.recommendedPlanKey, 'private');
  assert.deepEqual(res.data.highlightsAr, ['معلّم مجاز', 'مرونة كاملة في المواعيد', 'تقييم مجاني']);

  const badDates = offersRouter.sanitizeOfferInput({
    slug: 'bad-dates',
    titleAr: 'عرض بتواريخ خاطئة',
    startsAt: '2027-05-01T00:00:00.000Z',
    endsAt: '2027-04-01T00:00:00.000Z',
  });
  assert.equal(badDates.code, 'INVALID_DATE_RANGE');
});

test('isOfferLiveNow respects status and startsAt/endsAt schedule window', () => {
  const now = Date.parse('2026-12-30T12:00:00.000Z');
  assert.equal(offersRouter.isOfferLiveNow({ status: 'draft' }, now), false);
  assert.equal(offersRouter.isOfferLiveNow({ status: 'archived' }, now), false);
  assert.equal(offersRouter.isOfferLiveNow({ status: 'active' }, now), true);
  assert.equal(
    offersRouter.isOfferLiveNow({ status: 'active', startsAt: '2027-01-05T00:00:00.000Z' }, now),
    false
  );
  assert.equal(
    offersRouter.isOfferLiveNow({ status: 'active', endsAt: '2026-12-29T00:00:00.000Z' }, now),
    false
  );
  assert.equal(
    offersRouter.isOfferLiveNow(
      { status: 'active', startsAt: '2026-12-20T00:00:00.000Z', endsAt: '2027-01-10T00:00:00.000Z' },
      now
    ),
    true
  );
});
