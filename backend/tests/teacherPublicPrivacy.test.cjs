const test = require('node:test');
const assert = require('node:assert/strict');
const teachersRouter = require('../routes/teachers');

test('sanitizePublicTeacher strips age, memorizedParts, academicInfo, documents, and career clutter while exposing bio, videos, and verified Ijazah images', () => {
  const sanitized = teachersRouter.sanitizePublicTeacher({
    _id: '507f1f77bcf86cd799439088',
    status: 'approved',
    isVerified: true,
    isPublic: true,
    user: {
      _id: '507f1f77bcf86cd799439011',
      name: 'الشيخ عبد الرحمن',
      avatar: '/uploads/teachers/public/avatar.jpg',
      bio: 'معلّم قرآن كريم ومُجاز برواية حفص عن عاصم، أُبسّط أحكام التجويد بأسلوب عملي ميسّر.',
    },
    personalInfo: {
      fullName: 'الشيخ عبد الرحمن',
      age: 34,
      gender: 'male',
      country: 'مصر',
      city: 'القاهرة',
      address: 'مدينة نصر',
      phone: '+201000000000',
      whatsapp: '+201000000000',
    },
    academicInfo: {
      university: 'جامعة الأزهر',
      faculty: 'كلية القرآن الكريم',
      graduationYear: 2016,
      specialization: 'القراءات',
      qualification: 'ليسانس',
    },
    quranInfo: {
      memorizedParts: 30,
      teachingExperience: 8,
      numberOfIjazat: 2,
      specializations: ['tajweed', 'ijaza'],
      ijazaType: 'حفص عن عاصم',
    },
    careerProfile: {
      headline: 'مُجاز برواية حفص عن عاصم',
      teachingPhilosophy: 'التعليم بالتطبيق العملي والتدرج',
      experiences: [{ role: 'محفظ', institution: 'أكاديمية سابقة', startYear: 2019 }],
      educationAwards: [{ kind: 'degree', title: 'ليسانس أصول دين', issuer: 'الأزهر', year: 2016 }],
      ijazahVault: [
        {
          riwayah: 'حفص عن عاصم',
          sheikhName: 'الشيخ محمد',
          year: 2018,
          certificateUrl: '/api/uploads/public?ref=ijazah-vault-1.png',
          verifiedByAdmin: true,
        },
      ],
    },
    documents: {
      idCardFront: 'private/teachers/secret-id-front.jpg',
      graduationCertificate: 'private/teachers/secret-grad.jpg',
      ijazat: [
        'private/teachers/ijazah-scan-1.jpg',
        'private/teachers/ijazah-scan-2.pdf',
        'private/teachers/ijazah-scan-3.png',
      ],
    },
    media: {
      profilePhoto: '/uploads/teachers/public/photo.jpg',
      recitationVideo: '/uploads/teachers/public/recitation.mp4',
    },
  });

  // Admin-only fields MUST be stripped from student-facing payload
  assert.equal(sanitized.personalInfo.age, undefined);
  assert.equal(sanitized.personalInfo.address, undefined);
  assert.equal(sanitized.personalInfo.phone, undefined);
  assert.equal(sanitized.personalInfo.whatsapp, undefined);
  assert.equal(sanitized.academicInfo, undefined);
  assert.equal(sanitized.quranInfo.memorizedParts, undefined);
  assert.equal(sanitized.documents, undefined);
  assert.equal(sanitized.careerProfile.experiences, undefined);
  assert.equal(sanitized.careerProfile.educationAwards, undefined);

  // Student-facing fields MUST remain intact: Bio + Videos + Verified Ijazah Images
  assert.equal(
    sanitized.user.bio,
    'معلّم قرآن كريم ومُجاز برواية حفص عن عاصم، أُبسّط أحكام التجويد بأسلوب عملي ميسّر.'
  );
  assert.equal(sanitized.media.recitationVideo, '/uploads/teachers/public/recitation.mp4');
  assert.equal(sanitized.careerProfile.ijazahVault.length, 1);
  assert.deepEqual(sanitized.publicIjazahImages, [
    '/api/uploads/public?ref=ijazah-vault-1.png',
    '/api/teachers/507f1f77bcf86cd799439088/ijazah-image/0',
    '/api/teachers/507f1f77bcf86cd799439088/ijazah-image/2',
  ]);
});

test('sanitizePublicTeacher preserves female photo privacy while keeping all approved videos, verified Ijazah certificate images, and bio', () => {
  const sanitized = teachersRouter.sanitizePublicTeacher({
    _id: '507f1f77bcf86cd799439099',
    status: 'approved',
    isVerified: true,
    isPublic: true,
    user: {
      _id: '507f1f77bcf86cd799439022',
      name: 'الأستاذة هاجر وليد',
      avatar: '/uploads/teachers/public/female-avatar.jpg',
      bio: 'معلّمة قرآن وتجويد للسيدات والأطفال.',
    },
    personalInfo: {
      fullName: 'الأستاذة هاجر وليد',
      age: 29,
      gender: 'female',
      country: 'مصر',
      city: 'القاهرة',
    },
    academicInfo: { university: 'الأزهر', graduationYear: 2019 },
    quranInfo: { memorizedParts: 30, teachingExperience: 5, numberOfIjazat: 1 },
    documents: {
      ijazat: ['private/teachers/female-ijazah.png'],
    },
    media: {
      profilePhoto: '/uploads/teachers/public/female-face.jpg',
      introductionVideo: '/uploads/teachers/public/female-intro-motion.mp4',
      recitationVideo: '/uploads/teachers/public/female-motion-graphic.mp4',
      teachingMethodVideo: '/uploads/teachers/public/female-method-motion.mp4',
    },
  });

  assert.equal(sanitized.personalInfo.age, undefined);
  assert.equal(sanitized.academicInfo, undefined);
  assert.equal(sanitized.quranInfo.memorizedParts, undefined);
  assert.equal(sanitized.media.profilePhoto, '');
  assert.equal(sanitized.user.avatar, '');
  assert.equal(sanitized.media.recitationVideo, '/uploads/teachers/public/female-motion-graphic.mp4');
  assert.equal(sanitized.media.introductionVideo, '/uploads/teachers/public/female-intro-motion.mp4');
  assert.equal(sanitized.media.teachingMethodVideo, '/uploads/teachers/public/female-method-motion.mp4');
  assert.equal(sanitized.user.bio, 'معلّمة قرآن وتجويد للسيدات والأطفال.');
  assert.deepEqual(sanitized.publicIjazahImages, [
    '/api/teachers/507f1f77bcf86cd799439099/ijazah-image/0',
  ]);

  const previewClips = teachersRouter.buildTeacherPreviewClips(sanitized, [
    {
      _id: '507f1f77bcf86cd7994390aa',
      status: 'approved',
      type: 'video_recitation',
      title: 'كلمة ترحيبية وموشن جرافيك',
      mediaKind: 'video',
      mediaUrl: '/uploads/teachers/public/female-studio-clip.mp4',
      isPinned: true,
    },
  ]);
  assert.equal(previewClips.length, 4);
  assert.equal(previewClips[0].title, 'كلمة ترحيبية وموشن جرافيك');
  assert.deepEqual(
    previewClips.map((c) => c.mediaUrl),
    [
      '/uploads/teachers/public/female-studio-clip.mp4',
      '/uploads/teachers/public/female-motion-graphic.mp4',
      '/uploads/teachers/public/female-intro-motion.mp4',
      '/uploads/teachers/public/female-method-motion.mp4',
    ]
  );
});

test('sanitizePublicTeacher does not expose registration ijazah image proxy URLs for unapproved or unverified teachers', () => {
  const pending = teachersRouter.sanitizePublicTeacher({
    _id: '507f1f77bcf86cd799439077',
    status: 'pending',
    isVerified: false,
    documents: {
      ijazat: ['private/teachers/unapproved-ijazah.jpg'],
    },
  });

  assert.equal(pending.documents, undefined);
  assert.deepEqual(pending.publicIjazahImages, []);
});
