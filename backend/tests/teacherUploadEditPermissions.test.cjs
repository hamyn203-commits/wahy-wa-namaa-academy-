'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_test_mocked';
process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Notification = require('../models/Notification');
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
const objectStorage = require('../services/objectStorage');
const portfolioRouter = require('../routes/teacherPortfolio');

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

describe('Teacher Portfolio Upload, Edit, Replace & Admin Notification Permissions', () => {
  let server;
  let baseUrl;
  let portfolioStore = [];
  let createdNotifications = [];
  let deletedRefs = [];

  const adminId = oid();
  const teacherUserId = oid();
  const teacherId = oid();

  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });
  const teacherToken = generateAccessToken({
    _id: teacherUserId,
    email: 'ustadha@wahy.test',
    role: 'teacher',
    refreshTokenVersion: 0,
  });

  const originals = {};

  function makePortfolioDoc(payload = {}) {
    const doc = {
      _id: payload._id || oid(),
      isPinned: false,
      playsCount: 0,
      likesCount: 0,
      galleryImages: [],
      ...payload,
      toObject() {
        return { ...doc };
      },
      async save() {
        const idx = portfolioStore.findIndex((x) => String(x._id) === String(doc._id));
        if (idx >= 0) portfolioStore[idx] = doc;
        else portfolioStore.push(doc);
        return doc;
      },
    };
    return doc;
  }

  before(async () => {
    originals.userFind = User.find;
    originals.userFindById = User.findById;
    originals.teacherFindById = Teacher.findById;
    originals.teacherFindOne = Teacher.findOne;
    originals.portfolioFindOne = TeacherPortfolioItem.findOne;
    originals.portfolioFindById = TeacherPortfolioItem.findById;
    originals.portfolioCreate = TeacherPortfolioItem.create;
    originals.portfolioCountDocuments = TeacherPortfolioItem.countDocuments;
    originals.notificationCreate = Notification.create;
    originals.notificationCreateAndSend = Notification.createAndSend;
    originals.notificationInsertMany = Notification.insertMany;
    originals.isOwnedObjectReference = objectStorage.isOwnedObjectReference;
    originals.referenceMatches = objectStorage.referenceMatches;
    originals.verifyUploadedObjectMagicBytes = objectStorage.verifyUploadedObjectMagicBytes;
    originals.deleteOwnedObject = objectStorage.deleteOwnedObject;

    const app = express();
    app.use(express.json());
    app.use('/api/teacher-portfolio', portfolioRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.find = originals.userFind;
    User.findById = originals.userFindById;
    Teacher.findById = originals.teacherFindById;
    Teacher.findOne = originals.teacherFindOne;
    TeacherPortfolioItem.findOne = originals.portfolioFindOne;
    TeacherPortfolioItem.findById = originals.portfolioFindById;
    TeacherPortfolioItem.create = originals.portfolioCreate;
    TeacherPortfolioItem.countDocuments = originals.portfolioCountDocuments;
    Notification.create = originals.notificationCreate;
    Notification.createAndSend = originals.notificationCreateAndSend;
    Notification.insertMany = originals.notificationInsertMany;
    objectStorage.isOwnedObjectReference = originals.isOwnedObjectReference;
    objectStorage.referenceMatches = originals.referenceMatches;
    objectStorage.verifyUploadedObjectMagicBytes = originals.verifyUploadedObjectMagicBytes;
    objectStorage.deleteOwnedObject = originals.deleteOwnedObject;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    portfolioStore = [];
    createdNotifications = [];
    deletedRefs = [];

    const femaleTeacher = {
      _id: teacherId,
      user: teacherUserId,
      slug: 'ustadha-hajar',
      status: 'approved',
      isVerified: true,
      personalInfo: {
        fullName: 'المعلمة هاجر وليد',
        gender: 'female',
      },
    };

    User.findById = (id) => {
      if (String(id) === adminId) {
        return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 });
      }
      if (String(id) === teacherUserId) {
        return chainable({ _id: teacherUserId, role: 'teacher', isActive: true, refreshTokenVersion: 0 });
      }
      return chainable(null);
    };

    User.find = () => chainable([{ _id: adminId, role: 'admin', isActive: true }]);
    Teacher.findOne = () => chainable(femaleTeacher);
    Teacher.findById = () => chainable(femaleTeacher);

    TeacherPortfolioItem.countDocuments = async (filter = {}) => portfolioStore.filter((item) => {
      if (filter.teacher && String(item.teacher) !== String(filter.teacher)) return false;
      if (filter.isPinned && !item.isPinned) return false;
      if (filter._id?.$ne && String(item._id) === String(filter._id.$ne)) return false;
      return true;
    }).length;

    TeacherPortfolioItem.create = async (payload) => {
      const doc = makePortfolioDoc(payload);
      portfolioStore.push(doc);
      return doc;
    };

    TeacherPortfolioItem.findOne = (filter = {}) => {
      const found = portfolioStore.find((item) => {
        if (filter._id && String(item._id) !== String(filter._id)) return false;
        if (filter.teacherUser && String(item.teacherUser) !== String(filter.teacherUser)) return false;
        return true;
      }) || null;
      return chainable(found);
    };

    TeacherPortfolioItem.findById = (id) => {
      const found = portfolioStore.find((item) => String(item._id) === String(id)) || null;
      return chainable(found);
    };

    const allowedEnum = Notification.schema.path('type').enumValues;
    Notification.createAndSend = async (userId, payload) => {
      assert.ok(
        allowedEnum.includes(payload.type),
        `Notification type "${payload.type}" must be in Notification enum`
      );
      createdNotifications.push({ user: userId, ...payload });
      return { _id: oid(), user: userId, ...payload };
    };
    Notification.create = async (payload) => {
      assert.ok(
        allowedEnum.includes(payload.type),
        `Notification type "${payload.type}" must be in Notification enum`
      );
      createdNotifications.push(payload);
      return { _id: oid(), ...payload };
    };
    Notification.insertMany = async (docs = []) => {
      for (const payload of docs) {
        assert.ok(
          allowedEnum.includes(payload.type),
          `Notification type "${payload.type}" must be in Notification enum`
        );
        createdNotifications.push(payload);
      }
      return docs.map((d) => ({ _id: oid(), ...d }));
    };

    objectStorage.isOwnedObjectReference = (ref, purpose, uid) => (
      String(ref).includes(`/${purpose}/${uid}/`)
    );
    objectStorage.referenceMatches = (ref, purpose, uid) => (
      String(ref).includes(`/${purpose}/${uid}/`)
    );
    objectStorage.verifyUploadedObjectMagicBytes = async () => ({ ok: true });
    objectStorage.deleteOwnedObject = async (ref) => {
      deletedRefs.push(ref);
      return true;
    };
  });

  it('uses only valid Notification schema enum values in teacherPortfolio.js (no silent failures)', () => {
    const src = fs.readFileSync(
      path.join(__dirname, '../routes/teacherPortfolio.js'),
      'utf8'
    );
    assert.equal(src.includes('teacher-portfolio-review'), false);
    assert.equal(src.includes('teacher-portfolio-reviewed'), false);
    const allowedEnum = Notification.schema.path('type').enumValues;
    assert.ok(allowedEnum.includes('teacher-update'));
  });

  it('POST /api/teacher-portfolio/mine submits pending work and notifies admins with valid type', async () => {
    const mediaUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/intro-motion.mp4`;
    const resp = await fetch(`${baseUrl}/api/teacher-portfolio/mine`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        type: 'video_recitation',
        title: 'فيديو تعريفي بأسلوب التدريس',
        collectionName: 'فيديو تعريفي',
        isMotionGraphicOrScreen: true,
        mediaRef: { url: mediaUrl, contentType: 'video/mp4', size: 1200000 },
      }),
    });

    assert.equal(resp.status, 201);
    const body = await resp.json();
    assert.equal(body.item.status, 'pending');
    assert.equal(body.item.collectionName, 'فيديو تعريفي');

    // Allow async notifyAdmins promise microtasks to flush
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(createdNotifications.length >= 1, 'Admin notification should be created');
    assert.equal(createdNotifications[0].type, 'teacher-update');
  });

  it('PATCH /api/teacher-portfolio/mine/:itemId edits metadata, replaces file, resets rejected->pending, cleans old file & notifies admins', async () => {
    const oldUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/old-clip.mp4`;
    const newUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/new-clip.mp4`;

    const existing = makePortfolioDoc({
      teacher: teacherId,
      teacherUser: teacherUserId,
      type: 'video_recitation',
      title: 'فيديو قديم',
      collectionName: 'تلاوة',
      description: 'وصف قديم',
      mediaUrl: oldUrl,
      mediaKind: 'video',
      mediaMime: 'video/mp4',
      status: 'rejected',
      moderationNote: 'يرجى تحسين جودة الصوت',
      isMotionGraphicOrScreen: true,
    });
    portfolioStore.push(existing);

    const resp = await fetch(`${baseUrl}/api/teacher-portfolio/mine/${existing._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        title: 'تلاوة سورة مريم — نسخة محسّنة',
        collectionName: 'تلاوات خاشعة',
        surah: 'سورة مريم',
        riwayah: 'حفص عن عاصم',
        description: 'تم تحسين جودة الصوت وإضافة الموشن جرافيك',
        isMotionGraphicOrScreen: true,
        mediaRef: { url: newUrl, contentType: 'video/mp4', size: 1850000 },
      }),
    });

    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.item.status, 'pending');
    assert.equal(body.item.title, 'تلاوة سورة مريم — نسخة محسّنة');
    assert.equal(body.item.collectionName, 'تلاوات خاشعة');
    assert.equal(existing.moderationNote, '');
    assert.equal(existing.mediaUrl, newUrl);

    await new Promise((r) => setTimeout(r, 30));
    assert.ok(deletedRefs.includes(oldUrl), 'Old replaced video file should be deleted after save');
    assert.ok(createdNotifications.some((n) => n.type === 'teacher-update'), 'Admins should be notified on resubmission');
  });

  it('PATCH /api/teacher-portfolio/mine/:itemId blocks female video replacement without motion-graphic confirmation', async () => {
    const oldUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/old-clip.mp4`;
    const newUrl = `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/new-clip.mp4`;

    const existing = makePortfolioDoc({
      teacher: teacherId,
      teacherUser: teacherUserId,
      type: 'video_recitation',
      title: 'فيديو حالي',
      mediaUrl: oldUrl,
      mediaKind: 'video',
      status: 'approved',
      isMotionGraphicOrScreen: true,
    });
    portfolioStore.push(existing);

    const resp = await fetch(`${baseUrl}/api/teacher-portfolio/mine/${existing._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        isMotionGraphicOrScreen: false,
        mediaRef: { url: newUrl, contentType: 'video/mp4', size: 900000 },
      }),
    });

    assert.equal(resp.status, 400);
    const body = await resp.json();
    assert.equal(body.code, 'FEMALE_PRIVACY_CONFIRM_REQUIRED');
    assert.equal(existing.mediaUrl, oldUrl);
  });

  it('PATCH /api/teacher-portfolio/mine/:itemId rejects unowned mediaRef from another account', async () => {
    const existing = makePortfolioDoc({
      teacher: teacherId,
      teacherUser: teacherUserId,
      type: 'audio_recitation',
      title: 'تلاوة صوتية',
      mediaUrl: `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/old.mp3`,
      mediaKind: 'audio',
      status: 'approved',
    });
    portfolioStore.push(existing);

    const otherUserId = oid();
    const resp = await fetch(`${baseUrl}/api/teacher-portfolio/mine/${existing._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({
        mediaRef: {
          url: `https://demo.blob.vercel-storage.com/uploads/teacher-public/${otherUserId}/stolen.mp3`,
          contentType: 'audio/mpeg',
          size: 400000,
        },
      }),
    });

    assert.equal(resp.status, 400);
  });

  it('PATCH /api/teacher-portfolio/mine/:itemId allows pinning an approved item without resetting status to pending', async () => {
    const existing = makePortfolioDoc({
      teacher: teacherId,
      teacherUser: teacherUserId,
      type: 'audio_recitation',
      title: 'تلاوة معتمدة',
      mediaUrl: `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/ok.mp3`,
      mediaKind: 'audio',
      status: 'approved',
      isPinned: false,
    });
    portfolioStore.push(existing);

    const resp = await fetch(`${baseUrl}/api/teacher-portfolio/mine/${existing._id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherToken}`,
      },
      body: JSON.stringify({ isPinned: true }),
    });

    assert.equal(resp.status, 200);
    assert.equal(existing.isPinned, true);
    assert.equal(existing.status, 'approved');
  });

  it('PATCH /api/teacher-portfolio/admin/:itemId/review notifies teacher with valid teacher-update type', async () => {
    const existing = makePortfolioDoc({
      teacher: teacherId,
      teacherUser: teacherUserId,
      type: 'video_recitation',
      title: 'تلاوة للمراجعة',
      mediaUrl: `https://demo.blob.vercel-storage.com/uploads/teacher-public/${teacherUserId}/review.mp4`,
      mediaKind: 'video',
      status: 'pending',
    });
    portfolioStore.push(existing);

    const resp = await fetch(`${baseUrl}/api/teacher-portfolio/admin/${existing._id}/review`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ decision: 'approved', note: 'ممتاز بارك الله فيك' }),
    });

    assert.equal(resp.status, 200);
    assert.equal(existing.status, 'approved');

    await new Promise((r) => setTimeout(r, 30));
    assert.ok(createdNotifications.some((n) => n.type === 'teacher-update' && String(n.user) === teacherUserId));
  });
});
