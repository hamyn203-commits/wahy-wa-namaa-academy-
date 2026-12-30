'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTeacherReviewGate } = require('../services/teacherReview');

test('buildTeacherReviewGate accepts automatic Academy Logo (/assets/logo.png) and does not require memorizedParts', () => {
  const teacher = {
    personalInfo: {
      fullName: 'الأستاذة مريم السيد',
      age: 27,
      gender: 'female',
      country: 'مصر',
      city: 'الإسكندرية',
      phone: '+201012345678',
    },
    academicInfo: {
      university: 'جامعة الأزهر الشريف',
      faculty: '—',
      graduationYear: 2021,
      specialization: 'تحفيظ قرآن',
      qualification: 'خريج',
    },
    quranInfo: {
      teachingExperience: 4,
      numberOfIjazat: 2,
      ijazaType: 'رواية حفص عن عاصم، متن المقدمة الجزرية',
      specializations: ['tajweed', 'women', 'ijaza'],
    },
    documents: {
      idCardFront: 'not-provided',
      idCardBack: 'not-provided',
      graduationCertificateAvailable: false,
      tajweedCertificatesAvailable: false,
      ijazatAvailable: false,
    },
    media: {
      profilePhoto: '/assets/logo.png',
      recitationVideo: '/uploads/teachers/public/female-recitation.m4a',
      introductionVideo: '',
      teachingMethodVideo: '',
    },
    reviewChecklist: [
      { key: 'personal-info', status: 'approved' },
      { key: 'academic-info', status: 'approved' },
      { key: 'quran-profile', status: 'approved' },
      { key: 'profile-photo', status: 'approved' },
      { key: 'recitation-video', status: 'approved' },
    ],
  };

  const gate = buildTeacherReviewGate(teacher);
  assert.equal(gate.approvalReady, true, 'Teacher using automatic Academy Logo without memorizedParts should be approval-ready');
  assert.equal(gate.readiness, 100);
  assert.deepEqual(gate.blockers, []);
});

test('buildTeacherReviewGate still rejects legacy /default-teacher.png placeholder when not upgraded to Academy Logo', () => {
  const teacher = {
    personalInfo: {
      fullName: 'الشيخ يوسف',
      age: 30,
      gender: 'male',
      country: 'مصر',
      city: 'القاهرة',
      phone: '+201099988877',
    },
    academicInfo: {
      university: 'جامعة الأزهر الشريف',
      faculty: '—',
      graduationYear: 2019,
      specialization: 'تحفيظ قرآن',
      qualification: 'خريج',
    },
    quranInfo: { teachingExperience: 5 },
    media: {
      profilePhoto: '/default-teacher.png',
      recitationVideo: '/uploads/teachers/public/recite.mp4',
    },
    reviewChecklist: [
      { key: 'personal-info', status: 'approved' },
      { key: 'academic-info', status: 'approved' },
      { key: 'quran-profile', status: 'approved' },
      { key: 'profile-photo', status: 'approved' },
      { key: 'recitation-video', status: 'approved' },
    ],
  };
  const gate = buildTeacherReviewGate(teacher);
  assert.equal(gate.approvalReady, false);
  assert.ok(gate.blockers.some((b) => b.key === 'profile-photo'));
});
