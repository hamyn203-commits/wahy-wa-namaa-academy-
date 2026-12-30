'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  resolveCountryCodeForTrial,
  buildPostTrialClosingOffer,
  buildPostTrialWhatsappSummary,
} = require('../routes/trials');

test('resolveCountryCodeForTrial resolves ISO codes, Arabic country names, and WhatsApp prefixes accurately', () => {
  assert.equal(resolveCountryCodeForTrial({ interestedCountryCode: 'ae', country: 'مصر' }), 'AE');
  assert.equal(resolveCountryCodeForTrial({ country: 'السعودية' }), 'SA');
  assert.equal(resolveCountryCodeForTrial({ country: 'الإمارات' }), 'AE');
  assert.equal(resolveCountryCodeForTrial({ country: 'بريطانيا' }), 'GB');
  assert.equal(resolveCountryCodeForTrial({ country: 'أمريكا' }), 'US');
  assert.equal(resolveCountryCodeForTrial({ country: 'مصر' }), 'EG');
  assert.equal(resolveCountryCodeForTrial({ country: '', whatsappPhone: '+966501234567' }), 'SA');
  assert.equal(resolveCountryCodeForTrial({ country: '', whatsappPhone: '00971501234567' }), 'AE');
  assert.equal(resolveCountryCodeForTrial({ country: '', whatsappPhone: '+447911123456' }), 'GB');
  assert.equal(resolveCountryCodeForTrial({ country: '', whatsappPhone: '01012345678' }), 'EG');
  assert.equal(resolveCountryCodeForTrial({}, 'KW'), 'KW');
});

test('buildPostTrialClosingOffer prices Saudi trial in GCC USD with SAR hint and Egypt trial in EGP', () => {
  const saTrial = {
    studentName: 'عمر خالد',
    gender: 'male',
    country: 'السعودية',
    whatsappPhone: '+966551234567',
    assessment: {
      level: 'intermediate',
      recommendedTrack: 'memorization',
      recommendedPlanKey: 'private',
      recommendedSessionsPerMonth: 8,
      strengths: 'حفظ سريع وصوت ندي',
      nextMilestone: 'إتمام سورة الملك والقلم',
      notes: 'ممتاز ومواظب',
    },
  };

  const saCode = resolveCountryCodeForTrial(saTrial);
  assert.equal(saCode, 'SA');
  const saOffer = buildPostTrialClosingOffer({ trial: saTrial, countryCode: saCode });
  assert.equal(saOffer.region, 'GCC');
  assert.equal(saOffer.currency, 'USD');
  assert.equal(saOffer.recommendedPlan.planKey, 'private');
  assert.equal(saOffer.recommendedPlan.sessionCount, 8);
  assert.equal(saOffer.localCurrencyHint?.code, 'SAR');
  assert.ok(saOffer.recommendedPlan.totalAmountMinor > 0);

  const egTrial = {
    studentName: 'مريم أحمد',
    gender: 'female',
    country: 'مصر',
    whatsappPhone: '+201012345678',
    assessment: {
      level: 'ijazah',
      recommendedTrack: 'tajweed_ijazah',
      recommendedPlanKey: 'private_intensive',
      recommendedSessionsPerMonth: 12,
    },
  };
  const egOffer = buildPostTrialClosingOffer({
    trial: egTrial,
    countryCode: resolveCountryCodeForTrial(egTrial),
  });
  assert.equal(egOffer.region, 'EG');
  assert.equal(egOffer.currency, 'EGP');
  assert.equal(egOffer.section, 'ladies');
  assert.equal(egOffer.recommendedPlan.planKey, 'private_intensive');
  assert.equal(egOffer.recommendedPlan.sessionCount, 12);
});

test('buildPostTrialWhatsappSummary embeds strengths, 30-day goal, regional package price, and direct checkout URL', () => {
  const trial = {
    studentName: 'عمر خالد',
    gender: 'male',
    country: 'السعودية',
    whatsappPhone: '+966551234567',
    assignedTeacher: { personalInfo: { fullName: 'الشيخ محمود حسن' } },
    assessment: {
      level: 'intermediate',
      recommendedTrack: 'memorization',
      recommendedPlanKey: 'private',
      recommendedSessionsPerMonth: 8,
      strengths: 'تركيز عالٍ ومخارج واضحة',
      nextMilestone: 'إتمام نصف جزء عمّ خلال 30 يوماً',
      notes: 'استجابة رائعة للتوجيه',
    },
  };

  const reportUrl = 'https://wahywanamaa.com/ar/free-trial?track=abc123&token=tok123';
  const closingOffer = buildPostTrialClosingOffer({ trial, countryCode: 'SA' });

  const arMsg = buildPostTrialWhatsappSummary({ trial, reportUrl, closingOffer, locale: 'ar' });
  assert.match(arMsg, /عمر خالد/);
  assert.match(arMsg, /الشيخ محمود حسن/);
  assert.match(arMsg, /تركيز عالٍ ومخارج واضحة/);
  assert.match(arMsg, /إتمام نصف جزء عمّ خلال 30 يوماً/);
  assert.match(arMsg, /8 حصص/);
  assert.match(arMsg, /دولار/);
  assert.match(arMsg, /ر\.س/);
  assert.ok(arMsg.includes(reportUrl));

  const enMsg = buildPostTrialWhatsappSummary({ trial, reportUrl, closingOffer, locale: 'en' });
  assert.match(enMsg, /Observed Strengths:/);
  assert.match(enMsg, /First 30-Day Goal:/);
  assert.match(enMsg, /Recommended Package:/);
  assert.match(enMsg, /USD/);
  assert.ok(enMsg.includes(reportUrl));
});
