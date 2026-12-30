const test = require('node:test');
const assert = require('node:assert/strict');
const trialsMod = require('../routes/trials');

const {
  buildPostTrialClosingOffer,
  buildPostTrialWhatsappSummary,
} = trialsMod;

test('Post-trial closing offer selects private_intensive for ijazah, mini for siblings, and private+focused by default', () => {
  const ijazahOffer = buildPostTrialClosingOffer({
    trial: {
      gender: 'male',
      assessment: { level: 'ijazah', recommendedTrack: 'tajweed_ijazah' },
    },
    countryCode: 'EG',
  });
  assert.equal(ijazahOffer.currency, 'EGP');
  assert.equal(ijazahOffer.recommendedPlan.planKey, 'private_intensive');
  assert.equal(ijazahOffer.alternativePlan.planKey, 'focused');
  assert.equal(ijazahOffer.section, 'men_children');
  assert.equal(ijazahOffer.programParam, 'ijazah');
  assert.ok(ijazahOffer.recommendedPlan.totalAmountMinor > 0);

  const siblingsOffer = buildPostTrialClosingOffer({
    trial: {
      gender: 'female',
      additionalLearners: [{ name: 'سارة', gender: 'female' }],
      assessment: { level: 'beginner', recommendedTrack: 'kids_foundation' },
    },
    countryCode: 'SA',
  });
  assert.equal(siblingsOffer.recommendedPlan.planKey, 'mini');
  assert.equal(siblingsOffer.section, 'ladies');
  assert.equal(siblingsOffer.programParam, 'kids');
  assert.equal(siblingsOffer.currency, 'USD');

  const explicitOffer = buildPostTrialClosingOffer({
    trial: {
      gender: 'male',
      assessment: {
        level: 'intermediate',
        recommendedTrack: 'memorization',
        recommendedPlanKey: 'focused',
        recommendedSessionsPerMonth: 12,
      },
    },
    countryCode: 'EG',
  });
  assert.equal(explicitOffer.recommendedPlan.planKey, 'focused');
  assert.equal(explicitOffer.recommendedPlan.sessionCount, 12);
  assert.equal(explicitOffer.alternativePlan.planKey, 'private');
});

test('Post-trial WhatsApp summary includes student, level, goal, and signed report link', () => {
  const summary = buildPostTrialWhatsappSummary({
    trial: {
      studentName: 'يوسف أحمد',
      assignedTeacher: { personalInfo: { fullName: 'الشيخ عمر' } },
      assessment: {
        level: 'intermediate',
        recommendedTrack: 'memorization',
        nextMilestone: 'إتمام جزء عمّ خلال 4 أسابيع',
        notes: 'تلاوة طيبة واستجابة سريعة',
      },
    },
    reportUrl: 'https://wahywanamaa.com/ar/trial-track/507f1f77bcf86cd799439011?t=abc',
    locale: 'ar',
  });
  assert.ok(summary.includes('يوسف أحمد'));
  assert.ok(summary.includes('الشيخ عمر'));
  assert.ok(summary.includes('إتمام جزء عمّ خلال 4 أسابيع'));
  assert.ok(summary.includes('https://wahywanamaa.com/ar/trial-track/507f1f77bcf86cd799439011?t=abc'));
});
