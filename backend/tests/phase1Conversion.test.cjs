'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const {
  hashPhoneSha256,
  hashFirstNameSha256,
  generateTrialReference,
  normalizeAdditionalLearners,
  signTrialCompletionToken,
  verifyTrialCompletionToken,
  isHoneypotTriggered,
  resolveTrialBookingFields,
  teacherIsIjazahCertified,
  dialCodeForCountry,
} = require('../utils/trialBooking');
const { sendMetaLeadEvent, sendMetaScheduleEvent, buildMetaUserData } = require('../services/metaCapi');
const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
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

test('public teacher sanitizer keeps female motion-graphic videos while stripping photos, avatars, and phones', () => {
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
      recitationVideo: '/uploads/maryam-motion-reel.mp4',
      introductionVideo: '/uploads/maryam-intro-motion.mp4',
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
  assert.equal(sanitized.media.introductionVideo, '/uploads/maryam-intro-motion.mp4');
  assert.equal(sanitized.media.recitationVideo, '/uploads/maryam-motion-reel.mp4');
  assert.equal(sanitized.user.avatar, '');
  assert.equal(sanitized.personalInfo.phone, undefined);
  assert.equal(sanitized.personalInfo.whatsapp, undefined);
  assert.equal(sanitized.user.phone, undefined);
  assert.equal(sanitized.media.recitationAudio, '/uploads/maryam.mp3');
});

test('girls aged 10-17 default to female teachers and allow male teachers only with explicit guardian consent', () => {
  const defaultGirl12 = resolveTrialBookingFields({
    beneficiaryRelation: 'child',
    studentName: 'Salma',
    guardianName: 'Khaled',
    gender: 'female',
    age: 12,
    preferredTeacherGender: 'male',
  });
  assert.equal(defaultGirl12.preferredTeacherGender, 'female');
  assert.equal(defaultGirl12.guardianMaleTeacherConsent, false);

  const consentedGirl12 = resolveTrialBookingFields({
    beneficiaryRelation: 'child',
    studentName: 'Salma',
    guardianName: 'Khaled',
    gender: 'female',
    age: 12,
    preferredTeacherGender: 'male',
    guardianMaleTeacherConsent: true,
  });
  assert.equal(consentedGirl12.preferredTeacherGender, 'male');
  assert.equal(consentedGirl12.guardianMaleTeacherConsent, true);

  assert.throws(
    () => assertGenderAndAgeCompatibility({
      student: { gender: 'female', age: 12 },
      teacher: { personalInfo: { gender: 'male' } },
      enforceGirlGuardianConsent: true,
      guardianMaleTeacherConsent: false,
    }),
    (err) => err?.code === 'GIRL_MALE_TEACHER_GUARDIAN_CONSENT_REQUIRED'
  );

  assert.equal(
    assertGenderAndAgeCompatibility({
      student: { gender: 'female', age: 12 },
      teacher: { personalInfo: { gender: 'male' } },
      enforceGirlGuardianConsent: true,
      guardianMaleTeacherConsent: true,
    }),
    true
  );

  assert.throws(
    () => assertGenderAndAgeCompatibility({
      student: { gender: 'female', age: 19 },
      teacher: { personalInfo: { gender: 'male' } },
      enforceGirlGuardianConsent: true,
      guardianMaleTeacherConsent: true,
    }),
    (err) => err?.code === 'ADULT_FEMALE_MALE_TEACHER_FORBIDDEN'
  );
});

test('hashFirstNameSha256, server trial reference, and Meta Lead CAPI fallback eventId work cleanly', async () => {
  assert.match(generateTrialReference(), /^WAHY-TR-\d{6}$/);
  const fnHash = hashFirstNameSha256('  Ahmed Khaled ');
  assert.equal(fnHash, crypto.createHash('sha256').update('ahmed').digest('hex'));
  const userData = buildMetaUserData({ phone: '+201012345678', firstName: 'Ahmed' });
  assert.equal(userData.fn[0], fnHash);

  const previousPixel = process.env.META_PIXEL_ID;
  const previousToken = process.env.META_CAPI_ACCESS_TOKEN;
  delete process.env.META_PIXEL_ID;
  delete process.env.META_CAPI_ACCESS_TOKEN;
  const leadRes = await sendMetaLeadEvent({ phone: '+201012345678', firstName: 'Ahmed' });
  assert.equal(leadRes.skipped, true);
  assert.equal(leadRes.eventName, 'Lead');
  assert.ok(leadRes.eventId && leadRes.eventId.length >= 16);
  if (previousPixel === undefined) delete process.env.META_PIXEL_ID;
  else process.env.META_PIXEL_ID = previousPixel;
  if (previousToken === undefined) delete process.env.META_CAPI_ACCESS_TOKEN;
  else process.env.META_CAPI_ACCESS_TOKEN = previousToken;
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

test('trial completion tokens bind to trialId, enforce 24h TTL, and reject tampering', () => {
  const now = 1767000000000;
  const tok = signTrialCompletionToken('trial-abc-123', now);
  assert.equal(verifyTrialCompletionToken('trial-abc-123', tok, now + 60_000), true);
  assert.equal(verifyTrialCompletionToken('trial-other-999', tok, now + 60_000), false);
  assert.equal(verifyTrialCompletionToken('trial-abc-123', `${tok.slice(0, -2)}00`, now + 60_000), false);
  assert.equal(verifyTrialCompletionToken('trial-abc-123', tok, now + 25 * 60 * 60 * 1000), false);
});

test('two-stage trial capture saves contact_captured lead, deduplicates resume, and completes via PATCH /:id/preferences', async () => {
  const http = require('http');
  process.env.DISABLE_RATE_LIMIT = 'true';
  process.env.MOCK_MODE = 'true';
  const app = require('../app');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const sendReq = (method, urlPath, body) => new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body || {}), 'utf8');
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers: {
        Origin: 'http://127.0.0.1:5173',
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });

  try {
    // 1. Step 2 immediate capture
    const step2 = await sendReq('POST', '/api/trials', {
      bookingStage: 'contact_captured',
      beneficiaryRelation: 'self_female',
      studentName: 'سارة عبد الله',
      whatsapp: '+966501234567',
      track: 'foundation',
      preferredTimezone: 'Asia/Riyadh',
    });
    assert.equal(step2.status, 201);
    assert.equal(step2.json?.trial?.bookingStage, 'contact_captured');
    assert.ok(step2.json?.completionToken);
    assert.match(step2.json?.referenceNumber || '', /^WAHY-TR-\d{6}$/);

    // 2. Smart deduplication when same learner + phone retries Step 2
    const retryStep2 = await sendReq('POST', '/api/trials', {
      bookingStage: 'contact_captured',
      beneficiaryRelation: 'self_female',
      studentName: 'سارة عبد الله',
      whatsapp: '+966501234567',
      track: 'tajweed',
      preferredTimezone: 'Asia/Riyadh',
    });
    assert.equal(retryStep2.status, 200);
    assert.equal(retryStep2.json?.resumed, true);
    assert.equal(retryStep2.json?.trialId, step2.json?.trialId);

    // 3. Invalid completion token fails closed with 401
    const badPatch = await sendReq('PATCH', `/api/trials/${step2.json.trialId}/preferences`, {
      completionToken: '1234567890.' + 'a'.repeat(64),
      preferredDay: '2026-12-30',
      preferredPeriod: 'evening',
    });
    assert.equal(badPatch.status, 401);
    assert.equal(badPatch.json?.code, 'INVALID_COMPLETION_TOKEN');

    // 4. Valid completion token completes schedule, timezone, and learner note on same record
    const step3 = await sendReq('PATCH', `/api/trials/${step2.json.trialId}/preferences`, {
      completionToken: step2.json.completionToken,
      preferredDay: '2026-12-30',
      preferredPeriod: 'evening',
      preferredTimeExact: '19:00',
      preferredTimezone: 'Asia/Riyadh',
      learnerNote: 'أفضّل البدء من جزء عمّ',
    });
    assert.equal(step3.status, 200);
    assert.equal(step3.json?.trial?.bookingStage, 'completed');
    assert.equal(step3.json?.trial?.preferredDay, '2026-12-30');
    assert.equal(step3.json?.trial?.preferredTimeExact, '19:00');
    assert.equal(step3.json?.trial?.preferredTimezone, 'Asia/Riyadh');
    assert.match(step3.json?.trial?.notes || '', /جزء عمّ/);

    // 5. Family multi-child + parent booking persists additionalLearners & enforces Girls 10+ safeguarding per child
    const normCheck = normalizeAdditionalLearners([
      { name: 'مريم', relation: 'child', age: 12, gender: 'female', preferredTeacherGender: 'male', guardianMaleTeacherConsent: false },
      { name: 'الأم سلمى', relation: 'self_female', gender: 'female', learningGoal: 'memorization' },
    ], 'foundation');
    assert.equal(normCheck.error, undefined);
    assert.equal(normCheck.learners.length, 2);
    assert.equal(normCheck.learners[0].preferredTeacherGender, 'female');
    assert.equal(normCheck.learners[0].guardianMaleTeacherConsent, false);
    assert.equal(normCheck.learners[1].preferredTeacherGender, 'female');
    assert.equal(normCheck.learners[1].age, 25);

    const familyRes = await sendReq('POST', '/api/trials', {
      bookingStage: 'contact_captured',
      beneficiaryRelation: 'child',
      studentName: 'عمر خالد',
      guardianName: 'خالد أحمد',
      whatsapp: '+201022334455',
      age: 8,
      gender: 'male',
      track: 'foundation',
      familyStudyMode: 'separate',
      additionalLearners: [
        { name: 'مريم خالد', relation: 'child', age: 12, gender: 'female', learningGoal: 'memorization', preferredTeacherGender: 'male', guardianMaleTeacherConsent: false },
        { name: 'خالد أحمد', relation: 'self_male', gender: 'male', learningGoal: 'tajweed' },
      ],
    });
    assert.equal(familyRes.status, 201);
    assert.equal(familyRes.json?.trial?.additionalLearners?.length, 2);
    assert.equal(familyRes.json?.trial?.additionalLearners?.[0]?.preferredTeacherGender, 'female');
    assert.equal(familyRes.json?.trial?.familyStudyMode, 'separate');
    assert.match(familyRes.json?.trial?.familyGroupId || '', /^FAM-\d{6}$/);

    // 6. Schedule negotiation with phone number is blocked by inspectChatSafety
    const unsafeNeg = await sendReq('PATCH', `/api/trials/${familyRes.json.trialId}/preferences`, {
      completionToken: familyRes.json.completionToken,
      scheduleMode: 'negotiate_with_teacher',
      teacherPreference: 'mock-teacher-1',
      preferredDay: '2026-12-31',
      preferredPeriod: 'evening',
      negotiationMessage: 'كلمني على 01012345678 لتحديد الموعد',
    });
    assert.equal(unsafeNeg.status, 400);
    assert.equal(unsafeNeg.json?.code, 'CHAT_SAFETY_BLOCKED');

    // 7. Safe negotiation message saves thread & follow-up POST /:id/negotiate appends cleanly
    const safeNeg = await sendReq('PATCH', `/api/trials/${familyRes.json.trialId}/preferences`, {
      completionToken: familyRes.json.completionToken,
      scheduleMode: 'negotiate_with_teacher',
      teacherPreference: 'mock-teacher-1',
      preferredDay: '2026-12-31',
      preferredPeriod: 'evening',
      preferredTimeExact: '20:00',
      negotiationMessage: 'هل يناسبكم يوم الخميس الساعة 8 مساء بتوقيت القاهرة؟',
    });
    assert.equal(safeNeg.status, 200);
    assert.equal(safeNeg.json?.trial?.scheduleMode, 'negotiate_with_teacher');
    assert.equal(safeNeg.json?.trial?.negotiationMessages?.length, 1);

    const followUp = await sendReq('POST', `/api/trials/${familyRes.json.trialId}/negotiate`, {
      completionToken: familyRes.json.completionToken,
      text: 'ممكن أيضاً يوم الجمعة بعد العصر إن أمكن.',
    });
    assert.equal(followUp.status, 201);
    assert.equal(followUp.json?.negotiationMessages?.length, 2);

    // 8. Direct teacher slot booking via PATCH /:id/preferences marks directTeacherAssigned & scheduled
    const slotLead = await sendReq('POST', '/api/trials', {
      bookingStage: 'contact_captured',
      beneficiaryRelation: 'self_female',
      studentName: 'هند سمير',
      whatsapp: '+966509998877',
      track: 'ijaza',
    });
    assert.equal(slotLead.status, 201);
    const futureSlot = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const bookedSlot = await sendReq('PATCH', `/api/trials/${slotLead.json.trialId}/preferences`, {
      completionToken: slotLead.json.completionToken,
      scheduleMode: 'teacher_slot',
      teacherPreference: 'mock-teacher-2',
      requestedSlotIso: futureSlot,
      preferredTimezone: 'Asia/Riyadh',
    });
    assert.equal(bookedSlot.status, 200);
    assert.equal(bookedSlot.json?.directTeacherAssigned, true);
    assert.equal(bookedSlot.json?.trial?.status, 'scheduled');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
