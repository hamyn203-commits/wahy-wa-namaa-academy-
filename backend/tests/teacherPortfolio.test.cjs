const test = require('node:test');
const assert = require('node:assert/strict');
const {
  slugifyTeacherName,
  validateCustomSlug,
  containsDisallowedContactLeak,
} = require('../utils/teacherSlug');
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
const { validateUploadMetadata } = require('../config/uploadPolicy');

test('slugifyTeacherName transliterates Arabic names into clean SEO handles', () => {
  assert.equal(slugifyTeacherName('أحمد منصور'), 'ahmd-mnswr');
  assert.equal(slugifyTeacherName('Sheikh Omar Al-Azhari'), 'sheikh-omar-al-azhari');
  assert.equal(slugifyTeacherName('admin'), 'tutor');
  assert.equal(slugifyTeacherName(''), 'tutor');
});

test('validateCustomSlug enforces format and reserved words', () => {
  assert.equal(validateCustomSlug('sheikh-ahmed-99').ok, true);
  assert.equal(validateCustomSlug('ab').ok, false);
  assert.equal(validateCustomSlug('admin').ok, false);
  assert.equal(validateCustomSlug('bad--slug').ok, false);
  assert.equal(validateCustomSlug('Invalid Space!').ok, false);
});

test('containsDisallowedContactLeak blocks phone numbers, WhatsApp, YouTube, emails, and handles', () => {
  assert.equal(containsDisallowedContactLeak('تلاوة سورة مريم برواية حفص عن عاصم'), false);
  assert.equal(containsDisallowedContactLeak('شرح أحكام النون الساكنة في دقيقتين'), false);
  assert.equal(containsDisallowedContactLeak('تواصل معي على 01012345678 للحجز'), true);
  assert.equal(containsDisallowedContactLeak('رقمي ٠١٠١٢٣٤٥٦٧٨'), true);
  assert.equal(containsDisallowedContactLeak('رابط القناة https://youtube.com/watch?v=abc'), true);
  assert.equal(containsDisallowedContactLeak('راسلني على واتساب الخاص'), true);
  assert.equal(containsDisallowedContactLeak('تواصل عبر @sheikh_private'), true);
  assert.equal(containsDisallowedContactLeak('email: test@example.com'), true);
});

test('TeacherPortfolioItem defaults strictly to pending moderation status', () => {
  const doc = new TeacherPortfolioItem({
    teacher: '507f1f77bcf86cd799439011',
    teacherUser: '507f1f77bcf86cd799439012',
    type: 'audio_recitation',
    title: 'سورة الشرح — تلاوة مجوّدة',
    mediaUrl: 'private/teacher-portfolio/sample.mp3',
    mediaKind: 'audio',
  });
  assert.equal(doc.status, 'pending');
  assert.equal(doc.isPinned, false);
  assert.equal(doc.playsCount, 0);
  assert.equal(doc.likesCount, 0);
  assert.equal(doc.validateSync(), undefined);
});

test('uploadPolicy permits live browser audio recording formats for teacher-public', () => {
  const webmAudio = validateUploadMetadata({
    purpose: 'teacher-public',
    role: 'teacher',
    filename: 'recitation.webm',
    contentType: 'audio/webm',
    size: 512000,
  });
  assert.equal(webmAudio.contentType, 'audio/webm');

  const m4aAudio = validateUploadMetadata({
    purpose: 'teacher-public',
    role: 'teacher',
    filename: 'surah-mulk.m4a',
    contentType: 'audio/mp4',
    size: 1024000,
  });
  assert.equal(m4aAudio.contentType, 'audio/mp4');
});

test('studentTeacherLock matches both teacherId and canonical teacherSlug', () => {
  const { isTeacherAllowedForLock, teacherLockedResponse } = require('../utils/studentTeacherLock');
  const lock = {
    teacherId: '507f1f77bcf86cd799439011',
    teacherSlug: 'sheikh-abdulrahman',
    subscriptionId: '507f1f77bcf86cd799439099',
    status: 'active',
  };
  assert.equal(isTeacherAllowedForLock(lock, '507f1f77bcf86cd799439011'), true);
  assert.equal(isTeacherAllowedForLock(lock, 'sheikh-abdulrahman'), true);
  assert.equal(isTeacherAllowedForLock(lock, 'SHEIKH-ABDULRAHMAN'), true);
  assert.equal(isTeacherAllowedForLock(lock, 'ustadha-fatima'), false);
  assert.equal(isTeacherAllowedForLock(lock, '507f1f77bcf86cd799439022'), false);
  assert.equal(isTeacherAllowedForLock(null, 'any-teacher'), true);
  const resp = teacherLockedResponse(lock);
  assert.equal(resp.lockedTeacherSlug, 'sheikh-abdulrahman');
  assert.equal(resp.lockedTeacherId, '507f1f77bcf86cd799439011');
});

test('mockStore exposes canonical slugs and female privacy fields consistently', () => {
  const { getMockTeachers, findMockTeacherById, portfolioItems } = require('../mockStore');
  const all = getMockTeachers();
  assert.ok(all.length >= 4);
  const female = findMockTeacherById('ustadha-fatima');
  assert.ok(female);
  assert.equal(female.personalInfo.gender, 'female');
  assert.equal(female.media.profilePhoto, '');
  assert.equal(female.media.introductionVideo, '');
  const maryam = findMockTeacherById('ustadha-maryam');
  assert.ok(maryam);
  assert.equal(maryam.slug, 'ustadha-maryam');
  const approvedForMale1 = portfolioItems.filter((it) => it.teacher === 'mock-teacher-1' && it.status === 'approved');
  assert.ok(approvedForMale1.length >= 3);
});
