'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  hashPhoneSha256,
  isHoneypotTriggered,
  resolveTrialBookingFields,
  teacherIsIjazahCertified,
  dialCodeForCountry,
} = require('../utils/trialBooking');
const { sendMetaScheduleEvent } = require('../services/metaCapi');
const teachersRouter = require('../routes/teachers');

test('hashPhoneSha256 normalizes digits and never returns the raw phone', () => {
  const hashed = hashPhoneSha256('+20 101 234 5678');
  const expected = crypto.createHash('sha256').update('201012345678').digest('hex');
  assert.equal(hashed, expected);
  assert.equal(hashed.includes('201012345678'), false);
});

test('honeypot rejects filled hidden company fields', () => {
  assert.equal(isHoneypotTriggered({ companyWebsite: 'https://spam.test' }), true);
  assert.equal(isHoneypotTriggered({ companyWebsite: '' }), false);
  assert.equal(isHoneypotTriggered({}), false);
});

test('resolveTrialBookingFields maps beneficiary relations onto gender, teacher lock, and default ages', () => {
  const male = resolveTrialBookingFields({
    beneficiaryRelation: 'self_male',
    studentName: 'Ahmed',
    whatsappPhone: '+201000000001',
  });
  assert.equal(male.gender, 'male');
  assert.equal(male.preferredTeacherGender, 'male');
  assert.equal(male.age, 25);
  assert.equal(male.enrollmentSection, 'men_children');

  const female = resolveTrialBookingFields({
    beneficiaryRelation: 'self_female',
    studentName: 'Fatima',
    whatsappPhone: '+201000000002',
  });
  assert.equal(female.gender, 'female');
  assert.equal(female.preferredTeacherGender, 'female');
  assert.equal(female.enrollmentSection, 'ladies');

  const child = resolveTrialBookingFields({
    beneficiaryRelation: 'child',
    studentName: 'Omar',
    age: 9,
    preferredTeacherGender: 'female',
    whatsappPhone: '+201000000003',
  });
  assert.equal(child.age, 9);
  assert.equal(child.guardianName, 'Omar');
  assert.equal(child.preferredTeacherGender, 'female');

  const gift = resolveTrialBookingFields({
    beneficiaryRelation: 'parent_gift',
    giftRecipientRelation: 'mother',
    wantsGiftCard: true,
    studentName: 'Mother Aisha',
    whatsappPhone: '+201000000004',
  });
  assert.equal(gift.gender, 'female');
  assert.equal(gift.preferredTeacherGender, 'female');
  assert.equal(gift.wantsGiftCard, true);
  assert.equal(gift.giftRecipientRelation, 'mother');
});

test('ijazah teachers are detected from documents or quran specializations', () => {
  assert.equal(teacherIsIjazahCertified({ documents: { ijazatAvailable: true } }), true);
  assert.equal(teacherIsIjazahCertified({ quranInfo: { specializations: ['ijaza'] } }), true);
  assert.equal(teacherIsIjazahCertified({ quranInfo: { specializations: ['tajweed'] } }), false);
});

test('dialCodeForCountry maps IP country codes used by the trial form', () => {
  assert.equal(dialCodeForCountry('EG'), '+20');
  assert.equal(dialCodeForCountry('SA'), '+966');
  assert.equal(dialCodeForCountry('AE'), '+971');
  assert.equal(dialCodeForCountry(''), '+20');
});

test('public teacher sanitizer strips female photos, avatars, and phone fields', () => {
  const sanitized = teachersRouter.sanitizePublicTeacher({
    personalInfo: {
      fullName: 'Ustadha Maryam',
      gender: 'female',
      country: 'EG',
      city: 'Cairo',
      phone: '+201000000099',
      whatsapp: '+201000000099',
    },
    media: {
      profilePhoto: '/uploads/maryam.jpg',
      recitationAudio: '/uploads/maryam.mp3',
      introductionVideo: '/uploads/maryam.mp4',
    },
    user: {
      _id: 'u1',
      name: 'Maryam',
      avatar: '/uploads/maryam-avatar.jpg',
      phone: '+201000000099',
      bio: 'Tajweed teacher',
    },
  });

  assert.equal(sanitized.media.profilePhoto, '');
  assert.equal(sanitized.user.avatar, '');
  assert.equal(sanitized.personalInfo.phone, undefined);
  assert.equal(sanitized.personalInfo.whatsapp, undefined);
  assert.equal(sanitized.user.phone, undefined);
  assert.equal(sanitized.media.recitationAudio, '/uploads/maryam.mp3');
});

test('male public teachers may keep a profile photo and still hide phones', () => {
  const sanitized = teachersRouter.sanitizePublicTeacher({
    personalInfo: {
      fullName: 'Sheikh Ali',
      gender: 'male',
      country: 'EG',
      city: 'Cairo',
      phone: '+201000000088',
    },
    media: { profilePhoto: '/uploads/ali.jpg' },
    user: { _id: 'u2', name: 'Ali', avatar: '/uploads/ali.jpg', phone: '+201000000088' },
  });
  assert.equal(sanitized.media.profilePhoto, '/uploads/ali.jpg');
  assert.equal(sanitized.personalInfo.phone, undefined);
  assert.equal(sanitized.user.phone, undefined);
});

test('Meta CAPI stays non-blocking and skips when credentials are missing', async () => {
  const previousPixel = process.env.META_PIXEL_ID;
  const previousToken = process.env.META_CAPI_ACCESS_TOKEN;
  delete process.env.META_PIXEL_ID;
  delete process.env.META_CAPI_ACCESS_TOKEN;
  const result = await sendMetaScheduleEvent({
    eventId: 'evt_test',
    phone: '+201000000001',
    eventSourceUrl: 'https://wahywanamaa.com/ar/free-trial',
  });
  assert.equal(result.skipped, true);
  if (previousPixel === undefined) delete process.env.META_PIXEL_ID;
  else process.env.META_PIXEL_ID = previousPixel;
  if (previousToken === undefined) delete process.env.META_CAPI_ACCESS_TOKEN;
  else process.env.META_CAPI_ACCESS_TOKEN = previousToken;
});
