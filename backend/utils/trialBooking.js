'use strict';

const crypto = require('crypto');

const DIAL_CODES = Object.freeze({
  EG: '+20',
  SA: '+966',
  AE: '+971',
  KW: '+965',
  QA: '+974',
  BH: '+973',
  OM: '+968',
  JO: '+962',
  US: '+1',
  CA: '+1',
  GB: '+44',
  DE: '+49',
  FR: '+33',
  TR: '+90',
  MY: '+60',
  ID: '+62',
  MA: '+212',
  DZ: '+213',
  TN: '+216',
  SD: '+249',
  IQ: '+964',
  LB: '+961',
  PS: '+970',
  YE: '+967',
  NL: '+31',
  SE: '+46',
  AU: '+61',
});

const RELATIONS = new Set(['self_male', 'self_female', 'child', 'parent_gift']);
const GIFT_RELATIONS = new Set(['father', 'mother', 'other']);

function hashPhoneSha256(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return crypto.createHash('sha256').update(digits).digest('hex');
}

function isHoneypotTriggered(body = {}) {
  const trap = String(body.companyWebsite || body.website || body.hp_company || '').trim();
  return trap.length > 0;
}

function dialCodeForCountry(countryCode) {
  const code = String(countryCode || '').trim().toUpperCase();
  return DIAL_CODES[code] || '+20';
}

function teacherIsIjazahCertified(teacher) {
  if (!teacher || typeof teacher !== 'object') return false;
  if (teacher.documents?.ijazatAvailable === true) return true;
  if (teacher.quranInfo?.ijazatAvailable === true) return true;
  const specs = teacher.quranInfo?.specializations;
  return Array.isArray(specs) && specs.includes('ijaza');
}

function clip(value, max) {
  return String(value || '').trim().slice(0, max);
}

function resolveTrialBookingFields(body = {}) {
  const relation = RELATIONS.has(body.beneficiaryRelation) ? body.beneficiaryRelation : '';
  const giftRecipientRelation = GIFT_RELATIONS.has(body.giftRecipientRelation)
    ? body.giftRecipientRelation
    : '';

  let gender = body.gender;
  let preferredTeacherGender = body.preferredTeacherGender;
  let enrollmentSection = body.section === 'ladies' || body.enrollmentSection === 'ladies'
    ? 'ladies'
    : 'men_children';
  let age = parseInt(body.age, 10);
  let guardianName = clip(body.guardianName, 120);

  if (relation === 'self_male') {
    gender = 'male';
    preferredTeacherGender = 'male';
    enrollmentSection = 'men_children';
    if (!age) age = 25;
  } else if (relation === 'self_female') {
    gender = 'female';
    preferredTeacherGender = 'female';
    enrollmentSection = 'ladies';
    if (!age) age = 25;
  } else if (relation === 'child') {
    if (!age) age = 10;
    gender = body.gender === 'female' ? 'female' : (body.gender === 'male' ? 'male' : (enrollmentSection === 'ladies' ? 'female' : 'male'));
    if (!['male', 'female', 'any'].includes(preferredTeacherGender)) {
      preferredTeacherGender = gender === 'female' ? 'female' : 'any';
    }
    if (!guardianName) guardianName = clip(body.studentName, 120);
  } else if (relation === 'parent_gift') {
    const recipientIsMother = giftRecipientRelation === 'mother' || body.gender === 'female';
    gender = recipientIsMother ? 'female' : 'male';
    preferredTeacherGender = recipientIsMother ? 'female' : 'male';
    enrollmentSection = recipientIsMother ? 'ladies' : 'men_children';
    if (!age) age = 60;
    if (!guardianName) guardianName = clip(body.studentName, 120);
  }

  return {
    beneficiaryRelation: relation,
    giftRecipientRelation: relation === 'parent_gift' ? (giftRecipientRelation || (gender === 'female' ? 'mother' : 'father')) : '',
    wantsGiftCard: relation === 'parent_gift' ? body.wantsGiftCard !== false : Boolean(body.wantsGiftCard),
    gender,
    preferredTeacherGender: ['male', 'female', 'any'].includes(preferredTeacherGender) ? preferredTeacherGender : 'any',
    enrollmentSection,
    age,
    guardianName,
    interestedPlanId: clip(body.interestedPlanId, 40),
    utmSource: clip(body.utm_source || body.utmSource, 80),
    utmMedium: clip(body.utm_medium || body.utmMedium, 60),
    utmCampaign: clip(body.utm_campaign || body.utmCampaign, 80),
    utmContent: clip(body.utm_content || body.utmContent, 80),
    fbclid: clip(body.fbclid, 512),
    ttclid: clip(body.ttclid, 512),
    gclid: clip(body.gclid, 512),
    metaEventId: clip(body.metaEventId || body.event_id, 80),
    fbp: clip(body.fbp, 200),
    fbc: clip(body.fbc, 200),
  };
}

module.exports = {
  DIAL_CODES,
  hashPhoneSha256,
  isHoneypotTriggered,
  dialCodeForCountry,
  teacherIsIjazahCertified,
  resolveTrialBookingFields,
};
