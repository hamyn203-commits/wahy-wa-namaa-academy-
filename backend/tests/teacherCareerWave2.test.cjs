const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Teacher = require('../models/Teacher');
const TeacherProfileChangeRequest = require('../models/TeacherProfileChangeRequest');
const {
  sanitizeTeacherProfileChange,
  listChangedFields,
  applyTeacherProfileChange,
} = require('../services/teacherProfileChange');

test('Wave 2 sanitizeTeacherProfileChange preserves backwards compatibility when careerProfile is absent', () => {
  const proposed = sanitizeTeacherProfileChange({
    personalInfo: { fullName: 'الشيخ أحمد محمد' },
    quranInfo: { teachingExperience: 8 },
  });
  assert.equal(proposed.careerProfile, undefined);
  assert.deepEqual(listChangedFields(proposed), ['personalInfo.fullName', 'quranInfo.teachingExperience']);
});

test('Wave 2 careerProfile sanitization bounds arrays, strips incomplete entries, and stamps verifiedByAdmin on approval', () => {
  const proposed = sanitizeTeacherProfileChange({
    careerProfile: {
      headline: 'مُجاز بالقراءات العشر ومعلّم تأسيس للأطفال',
      teachingPhilosophy: 'أبدأ بتصحيح المخارج خطوة بخطوة مع تشجيع مستمر وتقارير لولي الأمر.',
      experiences: [
        { role: 'معلّم قرآن', institution: 'أكاديمية وَحْيٌ وَنَمَاء', startYear: 2021, current: true, highlights: 'تحفيظ 120 طالباً' },
        { role: '', institution: 'مؤسسة ناقصة' },
      ],
      ijazahVault: [
        {
          riwayah: 'حفص عن عاصم',
          sheikhName: 'فضيلة الشيخ محمود عبد الله',
          year: 2019,
          sanadSummary: 'بسند متصل إلى رسول الله ﷺ من طريق الشاطبية',
          certificateUrl: '/api/uploads/public?ref=https%3A%2F%2Fexample.blob.vercel-storage.com%2Fuploads%2Fteacher-public%2Fcert.jpg',
        },
        { riwayah: 'مفقود المجيز', sheikhName: '' },
      ],
      educationAwards: [
        { kind: 'degree', title: 'إجازة عالية في القراءات', issuer: 'الأزهر الشريف', year: 2018 },
        { kind: 'invalid_kind', title: 'جائزة المسابقة الدولية', issuer: 'وزارة الأوقاف', year: 2022 },
      ],
    },
  });

  assert.equal(proposed.careerProfile.experiences.length, 1);
  assert.equal(proposed.careerProfile.experiences[0].endYear, null);
  assert.equal(proposed.careerProfile.ijazahVault.length, 1);
  assert.equal(proposed.careerProfile.ijazahVault[0].verifiedByAdmin, false);
  assert.equal(proposed.careerProfile.educationAwards.length, 2);
  assert.equal(proposed.careerProfile.educationAwards[1].kind, 'degree');

  const changed = listChangedFields(proposed);
  assert.ok(changed.includes('careerProfile.headline'));
  assert.ok(changed.includes('careerProfile.experiences'));
  assert.ok(changed.includes('careerProfile.ijazahVault'));
  assert.ok(changed.includes('careerProfile.educationAwards'));

  const teacher = new Teacher({
    user: new mongoose.Types.ObjectId(),
    personalInfo: {
      fullName: 'الشيخ أحمد',
      age: 32,
      gender: 'male',
      country: 'Egypt',
      city: 'Cairo',
      phone: '+201001234567',
    },
    academicInfo: {
      university: 'Al-Azhar',
      faculty: 'Quranic Studies',
      graduationYear: 2018,
      specialization: 'Qiraat',
      qualification: 'BA',
    },
    media: {
      profilePhoto: '/uploads/teachers/public/p.jpg',
      recitationVideo: '/uploads/teachers/public/r.mp4',
    },
  });

  applyTeacherProfileChange(teacher, null, proposed);
  assert.equal(teacher.careerProfile.headline, 'مُجاز بالقراءات العشر ومعلّم تأسيس للأطفال');
  assert.equal(teacher.careerProfile.ijazahVault.length, 1);
  assert.equal(teacher.careerProfile.ijazahVault[0].verifiedByAdmin, true);
  assert.equal(teacher.quranInfo.numberOfIjazat, 1);
  assert.equal(teacher.validateSync(), undefined);

  const reqDoc = new TeacherProfileChangeRequest({
    teacher: teacher._id,
    user: teacher.user,
    proposed,
    changedFields: changed,
  });
  assert.equal(reqDoc.validateSync(), undefined);
});

test('Structured profile change sanitizes, persists, and applies personalInfo.country and quranInfo.ijazaType', () => {
  const proposed = sanitizeTeacherProfileChange({
    personalInfo: { country: 'السعودية', city: 'الرياض' },
    quranInfo: { numberOfIjazat: 2, ijazaType: 'رواية حفص عن عاصم، متن المقدمة الجزرية' },
  });

  assert.equal(proposed.personalInfo.country, 'السعودية');
  assert.equal(proposed.personalInfo.city, 'الرياض');
  assert.equal(proposed.quranInfo.numberOfIjazat, 2);
  assert.equal(proposed.quranInfo.ijazaType, 'رواية حفص عن عاصم، متن المقدمة الجزرية');

  const changed = listChangedFields(proposed);
  assert.deepEqual(changed, [
    'personalInfo.country',
    'personalInfo.city',
    'quranInfo.numberOfIjazat',
    'quranInfo.ijazaType',
  ]);

  const teacher = new Teacher({
    user: new mongoose.Types.ObjectId(),
    personalInfo: {
      fullName: 'الشيخ يوسف',
      age: 30,
      gender: 'male',
      country: 'مصر',
      city: 'القاهرة',
      phone: '+201009998877',
    },
    academicInfo: {
      university: 'جامعة الأزهر الشريف',
      faculty: 'الدراسات الإسلامية',
      graduationYear: 2019,
      specialization: 'تحفيظ وتجويد',
      qualification: 'بكالوريوس',
    },
    media: {
      profilePhoto: '/assets/logo.png',
      recitationVideo: '/uploads/teachers/public/r.mp4',
    },
  });

  applyTeacherProfileChange(teacher, null, proposed);
  assert.equal(teacher.personalInfo.country, 'السعودية');
  assert.equal(teacher.personalInfo.city, 'الرياض');
  assert.equal(teacher.quranInfo.numberOfIjazat, 2);
  assert.equal(teacher.quranInfo.ijazaType, 'رواية حفص عن عاصم، متن المقدمة الجزرية');
  assert.equal(teacher.validateSync(), undefined);

  const reqDoc = new TeacherProfileChangeRequest({
    teacher: teacher._id,
    user: teacher.user,
    proposed,
    changedFields: changed,
  });
  assert.equal(reqDoc.validateSync(), undefined);
  assert.equal(reqDoc.proposed.personalInfo.country, 'السعودية');
  assert.equal(reqDoc.proposed.quranInfo.ijazaType, 'رواية حفص عن عاصم، متن المقدمة الجزرية');
});
