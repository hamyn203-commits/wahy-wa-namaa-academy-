const test = require('node:test');
const assert = require('node:assert/strict');
const portfolioRouter = require('../routes/teacherPortfolio');

const { buildDiscoverClipsPayload } = portfolioRouter;

test('Wave 3 /discover enforces female photo privacy, max 2 clips per teacher, and cold-start fallback', () => {
  const maleTeacher = {
    _id: '507f1f77bcf86cd799439011',
    slug: 'sheikh-omar',
    status: 'approved',
    isVerified: true,
    isPublic: true,
    personalInfo: { fullName: 'الشيخ عمر', gender: 'male', country: 'Egypt' },
    quranInfo: { teachingExperience: 9, numberOfIjazat: 2, ijazaType: 'حفص عن عاصم', specializations: ['tajweed', 'ijaza'] },
    careerProfile: { headline: 'مُجاز بالسند المتصل', ijazahVault: [{ riwayah: 'حفص' }] },
    rating: { average: 4.9, count: 15 },
    media: {
      profilePhoto: '/uploads/teachers/public/omar.jpg',
      recitationVideo: '/uploads/teachers/public/omar-rec.mp4',
    },
  };

  const femaleTeacher = {
    _id: '507f1f77bcf86cd799439012',
    slug: 'ustadha-hajar',
    status: 'approved',
    isVerified: true,
    isPublic: true,
    personalInfo: { fullName: 'المعلمة هاجر', gender: 'female', country: 'Egypt' },
    quranInfo: { teachingExperience: 6, numberOfIjazat: 1, ijazaType: 'حفص', specializations: ['women', 'children'] },
    rating: { average: 5, count: 9 },
    media: {
      profilePhoto: '/uploads/teachers/public/should-never-leak.jpg',
      recitationVideo: '/uploads/teachers/public/hajar-motion.mp4',
    },
  };

  const portfolioItems = [1, 2, 3].map((n) => ({
    _id: `507f1f77bcf86cd79943902${n}`,
    teacher: maleTeacher,
    status: 'approved',
    type: 'audio_recitation',
    mediaKind: 'audio',
    mediaUrl: `/uploads/private/teacher-portfolio/clip-${n}.mp3`,
    title: `تلاوة ${n}`,
    surah: 'سورة الملك',
    playsCount: 10 * n,
    likesCount: 3 * n,
    isPinned: n === 1,
  }));

  const clips = buildDiscoverClipsPayload({
    portfolioItems,
    fallbackTeachers: [maleTeacher, femaleTeacher],
    gender: 'all',
    limit: 6,
  });

  // Male teacher capped at 2 portfolio clips + Female teacher appended via cold-start fallback
  assert.equal(clips.length, 3);
  const maleClips = clips.filter((c) => c.teacher._id === maleTeacher._id);
  assert.equal(maleClips.length, 2);
  assert.equal(maleClips[0].teacher.avatar, '/uploads/teachers/public/omar.jpg');

  const femaleClip = clips.find((c) => c.teacher._id === femaleTeacher._id);
  assert.ok(femaleClip);
  assert.equal(femaleClip.source, 'legacy');
  assert.equal(femaleClip.teacher.isFemale, true);
  assert.equal(femaleClip.teacher.avatar, '');

  // Gender filter = female returns only female clip
  const ladiesOnly = buildDiscoverClipsPayload({
    portfolioItems,
    fallbackTeachers: [maleTeacher, femaleTeacher],
    gender: 'female',
    limit: 6,
  });
  assert.equal(ladiesOnly.length, 1);
  assert.equal(ladiesOnly[0].teacher.isFemale, true);
  assert.equal(ladiesOnly[0].teacher.avatar, '');
});
