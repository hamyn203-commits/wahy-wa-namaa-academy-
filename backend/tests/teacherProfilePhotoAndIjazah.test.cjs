const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/wahy_test_mocked';

const { generateAccessToken } = require('../middleware/auth');
const Teacher = require('../models/Teacher');
const User = require('../models/User');
const Notification = require('../models/Notification');
const AdminAuditLog = require('../models/AdminAuditLog');
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
const {
  applyTeacherProfileChange,
  mergePendingProfileChange,
  listChangedFields,
} = require('../services/teacherProfileChange');

function buildTeacherDoc(gender = 'male') {
  return new Teacher({
    user: new mongoose.Types.ObjectId(),
    personalInfo: {
      fullName: gender === 'female' ? 'المعلمة فاطمة' : 'الشيخ محمد',
      age: 30,
      gender,
      country: 'مصر',
      city: 'القاهرة',
      phone: '+201001112233',
    },
    academicInfo: {
      university: 'الأزهر',
      faculty: 'أصول الدين',
      graduationYear: 2019,
      specialization: 'القراءات',
      qualification: 'ليسانس',
    },
    media: {
      profilePhoto: '/assets/logo.png',
      recitationVideo: '/uploads/teachers/r.mp4',
    },
  });
}

test('applyTeacherProfileChange syncs userDoc.avatar with approved profilePhoto for male teachers', () => {
  const teacher = buildTeacherDoc('male');
  const userDoc = { name: 'الشيخ محمد', bio: '', avatar: '/assets/logo.png' };
  const approvedPhoto = 'https://api.wahywanamaa.com/api/uploads/public?ref=https%3A%2F%2Fx.private.blob.vercel-storage.com%2Fuploads%2Fteacher-public%2Fu1%2Favatar.jpg';

  applyTeacherProfileChange(teacher, userDoc, {
    personalInfo: { fullName: 'الشيخ محمد علي' },
    user: { bio: 'مُجاز برواية حفص عن عاصم' },
    media: { profilePhoto: approvedPhoto },
  });

  assert.equal(teacher.media.profilePhoto, approvedPhoto);
  assert.equal(userDoc.avatar, approvedPhoto);
  assert.equal(userDoc.name, 'الشيخ محمد علي');
  assert.equal(userDoc.bio, 'مُجاز برواية حفص عن عاصم');
});

test('applyTeacherProfileChange enforces official Academy logo for female teachers even if profilePhoto is present', () => {
  const teacher = buildTeacherDoc('female');
  const userDoc = { name: 'المعلمة فاطمة', bio: '', avatar: '/assets/logo.png' };

  applyTeacherProfileChange(teacher, userDoc, {
    media: { profilePhoto: 'https://example.com/should-never-publish.jpg' },
  });

  assert.equal(teacher.media.profilePhoto, '/assets/logo.png');
  assert.equal(userDoc.avatar, '/assets/logo.png');
});

test('mergePendingProfileChange combines photo/bio edits with subsequent Ijazah vault edits without data loss', () => {
  const existing = {
    personalInfo: { fullName: 'الشيخ أحمد', country: 'مصر' },
    user: { bio: 'معلم قرآن كريم وتجويد' },
    media: { profilePhoto: '/api/uploads/public?ref=photo1.jpg' },
    careerProfile: {
      headline: 'مُجاز برواية حفص',
    },
  };
  const incoming = {
    personalInfo: { city: 'الإسكندرية' },
    quranInfo: { numberOfIjazat: 2, ijazaType: 'رواية حفص عن عاصم، رواية شعبة عن عاصم' },
    media: {},
    careerProfile: {
      ijazahVault: [
        { riwayah: 'رواية حفص عن عاصم', sheikhName: 'الشيخ محمود', year: 2020, certificateUrl: '/api/uploads/public?ref=cert1.jpg', verifiedByAdmin: false },
      ],
    },
  };

  const merged = mergePendingProfileChange(existing, incoming);
  assert.equal(merged.personalInfo.fullName, 'الشيخ أحمد');
  assert.equal(merged.personalInfo.country, 'مصر');
  assert.equal(merged.personalInfo.city, 'الإسكندرية');
  assert.equal(merged.user.bio, 'معلم قرآن كريم وتجويد');
  assert.equal(merged.media.profilePhoto, '/api/uploads/public?ref=photo1.jpg');
  assert.equal(merged.careerProfile.headline, 'مُجاز برواية حفص');
  assert.equal(merged.careerProfile.ijazahVault.length, 1);

  const fields = listChangedFields(merged);
  assert.ok(fields.includes('media.profilePhoto'));
  assert.ok(fields.includes('careerProfile.ijazahVault'));
  assert.ok(fields.includes('careerProfile.headline'));
  assert.ok(fields.includes('quranInfo.ijazaType'));
});

function startPortfolioApp() {
  const portfolioRouter = require('../routes/teacherPortfolio');
  const app = express();
  app.use(express.json());
  app.use('/api/teacher-portfolio', portfolioRouter);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function postJson(port, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body || {});
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(raw || '{}') });
          } catch {
            resolve({ status: res.statusCode, body: { raw } });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

test('POST /api/teacher-portfolio/admin/:itemId/set-as-profile-photo promotes male portrait to profilePhoto + User.avatar and removes portfolio item', async () => {
  const adminId = new mongoose.Types.ObjectId();
  const teacherUserId = new mongoose.Types.ObjectId();
  const teacherId = new mongoose.Types.ObjectId();
  const itemId = new mongoose.Types.ObjectId();
  const imageUrl = 'https://blob.example/uploads/teacher-public/portrait.jpg';

  const adminToken = generateAccessToken({
    _id: String(adminId),
    email: 'admin@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });

  const origUserFindById = User.findById;
  const origUserUpdateOne = User.updateOne;
  const origItemFindById = TeacherPortfolioItem.findById;
  const origItemDeleteOne = TeacherPortfolioItem.deleteOne;
  const origTeacherFindById = Teacher.findById;
  const origNotifCreate = Notification.create;
  const origAuditCreate = AdminAuditLog.create;

  let savedTeacherPhoto = '';
  let updatedUserAvatar = '';
  let deletedPortfolioId = '';

  const fakeTeacher = {
    _id: teacherId,
    user: teacherUserId,
    personalInfo: { gender: 'male', fullName: 'الشيخ يوسف' },
    media: { profilePhoto: '/assets/logo.png' },
    async save() {
      savedTeacherPhoto = this.media.profilePhoto;
      return this;
    },
  };

  const makeChain = (val) => {
    const q = {
      select: () => q,
      lean: async () => val,
      then: (res, rej) => Promise.resolve(val).then(res, rej),
    };
    return q;
  };

  User.findById = (id) => makeChain(
    String(id) === String(adminId)
      ? { _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 }
      : null
  );
  Notification.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc });
  AdminAuditLog.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), ...doc });
  User.updateOne = async (_filter, update) => {
    updatedUserAvatar = update?.$set?.avatar || '';
    return { modifiedCount: 1 };
  };
  TeacherPortfolioItem.findById = async (id) => (
    String(id) === String(itemId)
      ? {
          _id: itemId,
          teacher: teacherId,
          teacherUser: teacherUserId,
          type: 'photo_post',
          title: 'صورتي الشخصية',
          mediaKind: 'image',
          mediaUrl: imageUrl,
          galleryImages: [{ url: imageUrl, mime: 'image/jpeg' }],
        }
      : null
  );
  TeacherPortfolioItem.deleteOne = async (filter) => {
    deletedPortfolioId = String(filter?._id || '');
    return { deletedCount: 1 };
  };
  Teacher.findById = async (id) => (String(id) === String(teacherId) ? fakeTeacher : null);

  const { server, port } = await startPortfolioApp();
  try {
    const res = await postJson(
      port,
      `/api/teacher-portfolio/admin/${itemId}/set-as-profile-photo`,
      { galleryIndex: 0, removeFromPortfolio: true },
      adminToken
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.removedFromPortfolio, true);
    assert.ok(savedTeacherPhoto.includes('portrait.jpg'));
    assert.equal(updatedUserAvatar, savedTeacherPhoto);
    assert.equal(deletedPortfolioId, String(itemId));

    // Female teacher must be blocked with 403 FEMALE_PROFILE_PHOTO_FORBIDDEN
    fakeTeacher.personalInfo.gender = 'female';
    const femaleRes = await postJson(
      port,
      `/api/teacher-portfolio/admin/${itemId}/set-as-profile-photo`,
      { galleryIndex: 0 },
      adminToken
    );
    assert.equal(femaleRes.status, 403);
    assert.equal(femaleRes.body.code, 'FEMALE_PROFILE_PHOTO_FORBIDDEN');
  } finally {
    server.close();
    User.findById = origUserFindById;
    User.updateOne = origUserUpdateOne;
    TeacherPortfolioItem.findById = origItemFindById;
    TeacherPortfolioItem.deleteOne = origItemDeleteOne;
    Teacher.findById = origTeacherFindById;
    Notification.create = origNotifCreate;
    AdminAuditLog.create = origAuditCreate;
  }
});
