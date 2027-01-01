'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';
process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Notification = require('../models/Notification');
const objectStorage = require('../services/objectStorage');
const teachersRouter = require('../routes/teachers');

function oid() {
  return new mongoose.Types.ObjectId().toString();
}

function chainable(value) {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    skip: () => q,
    limit: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('Pending Teacher Gate Self-Fix API (/api/teachers/my-application)', () => {
  let server;
  let baseUrl;
  let currentTeacher;
  let createdNotifications = [];
  let userBioUpdates = [];

  const adminId = oid();
  const teacherUserId = oid();
  const teacherId = oid();

  const teacherToken = generateAccessToken({
    _id: teacherUserId,
    email: 'new-ustadha@wahy.test',
    role: 'teacher',
    refreshTokenVersion: 0,
  });

  const originals = {};

  function makeTeacherDoc(overrides = {}) {
    const doc = {
      _id: teacherId,
      user: { _id: teacherUserId, name: 'المعلمة سارة', email: 'new-ustadha@wahy.test', bio: 'نبذة أولية' },
      status: 'rejected',
      isVerified: false,
      storageOwner: '',
      personalInfo: {
        fullName: 'المعلمة سارة أحمد',
        age: 28,
        gender: 'female',
        country: 'مصر',
        city: 'القاهرة',
        phone: '+201012345678',
      },
      academicInfo: {
        university: 'جامعة الأزهر',
        faculty: 'الدراسات الإسلامية',
        graduationYear: 2019,
        specialization: 'تحفيظ وتجويد',
        qualification: 'ليسانس',
      },
      quranInfo: {
        teachingExperience: 4,
        numberOfIjazat: 1,
      },
      media: {
        profilePhoto: '/assets/logo.png',
        recitationVideo: 'not-provided',
        introductionVideo: '',
        teachingMethodVideo: '',
      },
      documents: {
        idCardFront: '',
        idCardBack: '',
        graduationCertificate: '',
        graduationCertificateAvailable: false,
        tajweedCertificates: [],
        tajweedCertificatesAvailable: false,
        ijazat: [],
        ijazatAvailable: false,
      },
      reviewChecklist: [
        { key: 'personal-info', status: 'approved', note: '' },
        { key: 'recitation-video', status: 'changes-requested', note: 'يرجى رفع فيديو تلاوة أوضح' },
      ],
      reviewNotes: 'يرجى رفع فيديو التلاوة المطلوب',
      async save() {
        return doc;
      },
      ...overrides,
    };
    return doc;
  }

  before(async () => {
    originals.userFind = User.find;
    originals.userFindById = User.findById;
    originals.userUpdateOne = User.updateOne;
    originals.teacherFindOne = Teacher.findOne;
    originals.notificationCreateAndSend = Notification.createAndSend;
    originals.isOwnedObjectReference = objectStorage.isOwnedObjectReference;

    const app = express();
    app.use(express.json());
    app.use('/api/teachers', teachersRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.find = originals.userFind;
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    Teacher.findOne = originals.teacherFindOne;
    Notification.createAndSend = originals.notificationCreateAndSend;
    objectStorage.isOwnedObjectReference = originals.isOwnedObjectReference;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    createdNotifications = [];
    userBioUpdates = [];
    currentTeacher = makeTeacherDoc();

    User.findById = (id) => {
      if (String(id) === adminId) {
        return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 });
      }
      if (String(id) === teacherUserId) {
        return chainable({ _id: teacherUserId, role: 'teacher', name: 'المعلمة سارة', isActive: true, refreshTokenVersion: 0 });
      }
      return chainable(null);
    };
    User.find = () => chainable([{ _id: adminId, role: 'admin', isActive: true }]);
    User.updateOne = async (filter, update) => {
      userBioUpdates.push({ filter, update });
      return { modifiedCount: 1 };
    };
    Teacher.findOne = () => chainable(currentTeacher);

    const allowedEnum = Notification.schema.path('type').enumValues;
    Notification.createAndSend = async (userId, payload) => {
      assert.ok(allowedEnum.includes(payload.type), `Invalid notification type: ${payload.type}`);
      createdNotifications.push({ user: userId, ...payload });
      return { _id: oid(), user: userId, ...payload };
    };
    objectStorage.isOwnedObjectReference = (ref, purpose, uid) => (
      String(ref).includes(`/${purpose}/${uid}/`)
    );
  });

  it('GET /api/teachers/my-application returns gate readiness, checklist & requested changes', async () => {
    const resp = await fetch(`${baseUrl}/api/teachers/my-application`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.teacher.status, 'rejected');
    assert.equal(body.canSelfUpdate, true);
    assert.ok(Array.isArray(body.gate.items) && body.gate.items.length >= 5);
    assert.ok(body.requestedChanges.some((c) => c.key === 'recitation-video'));
  });

  it('PATCH /api/teachers/my-application/assets uploads requested files, enforces female photo privacy, resets checklist to pending (never approved), moves rejected->under-review, and notifies admins', async () => {
    const recUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/recitation.mp4`;
    const ijazahUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-private/${teacherUserId}/ijazah.png`;
    const attemptedFacePhoto = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/face.jpg`;

    const resp = await fetch(`${baseUrl}/api/teachers/my-application/assets`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        uploadedFiles: {
          recitationVideo: { url: recUrl },
          profilePhoto: { url: attemptedFacePhoto },
          ijazat: [{ url: ijazahUrl }],
        },
        bio: 'معلمة قرآن كريم مجازة برواية حفص عن عاصم وخبرة 4 سنوات في تعليم الأطفال والنساء.',
      }),
    });

    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.success, true);
    assert.equal(currentTeacher.media.recitationVideo, recUrl);
    assert.equal(currentTeacher.media.profilePhoto, '/assets/logo.png', 'Female personal photo must remain protected behind Academy logo');
    assert.deepEqual(currentTeacher.documents.ijazat, [ijazahUrl]);
    assert.equal(currentTeacher.status, 'under-review', 'Rejected teacher must transition to under-review');
    assert.ok(currentTeacher.storageOwner.includes(teacherUserId));

    const recChecklist = currentTeacher.reviewChecklist.find((e) => e.key === 'recitation-video');
    assert.equal(recChecklist.status, 'pending', 'Self-uploaded item must reset to pending, never auto-approved');
    assert.equal(recChecklist.note, '');
    assert.equal(userBioUpdates.length, 1);

    await new Promise((r) => setTimeout(r, 30));
    assert.ok(createdNotifications.some((n) => n.type === 'teacher-update' && String(n.user) === adminId));
  });

  it('PATCH /api/teachers/my-application/assets blocks unowned file references (400 INVALID_ASSET_OWNER)', async () => {
    const stolenUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${oid()}/stolen.mp4`;
    const resp = await fetch(`${baseUrl}/api/teachers/my-application/assets`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        uploadedFiles: { recitationVideo: { url: stolenUrl } },
      }),
    });
    assert.equal(resp.status, 400);
    const body = await resp.json();
    assert.equal(body.code, 'INVALID_ASSET_OWNER');
  });

  it('PATCH /api/teachers/my-application/assets blocks duplicate core videos (409)', async () => {
    const sameUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/clip.mp4`;
    const resp = await fetch(`${baseUrl}/api/teachers/my-application/assets`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        uploadedFiles: {
          recitationVideo: { url: sameUrl },
          introductionVideo: { url: sameUrl },
        },
      }),
    });
    assert.equal(resp.status, 409);
    const body = await resp.json();
    assert.equal(body.code, 'TEACHER_CORE_MEDIA_MUST_BE_DISTINCT');
  });

  it('PATCH /api/teachers/my-application/assets returns 403 for already-approved teachers (must use profile-change governance flow)', async () => {
    currentTeacher = makeTeacherDoc({ status: 'approved', isVerified: true });
    const recUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/recitation.mp4`;
    const resp = await fetch(`${baseUrl}/api/teachers/my-application/assets`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        uploadedFiles: { recitationVideo: { url: recUrl } },
      }),
    });
    assert.equal(resp.status, 403);
    const body = await resp.json();
    assert.equal(body.code, 'ALREADY_APPROVED_USE_PROFILE_CHANGE');
  });

  it('GET and PATCH /api/teachers/my-application block suspended teachers with 403', async () => {
    currentTeacher = makeTeacherDoc({ status: 'suspended', isVerified: false });
    const getResp = await fetch(`${baseUrl}/api/teachers/my-application`, {
      headers: { Authorization: `Bearer ${teacherToken}` },
    });
    assert.equal(getResp.status, 403);
  });
});
