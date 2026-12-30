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
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
const AdminAuditLog = require('../models/AdminAuditLog');
const objectStorage = require('../services/objectStorage');
const adminRouter = require('../routes/admin');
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

describe('Admin Teacher Media & Portfolio Publisher Studio', () => {
  let server;
  let baseUrl;
  let portfolioStore = [];
  let createdTeachers = [];
  let auditLogs = [];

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
    email: 'teacher@wahy.test',
    role: 'teacher',
    refreshTokenVersion: 0,
  });

  const originals = {};

  function makeTeacherDoc(overrides = {}) {
    const doc = {
      _id: overrides._id || teacherId,
      user: overrides.user || teacherUserId,
      slug: overrides.slug || 'hajar-waleed',
      status: 'approved',
      isVerified: true,
      personalInfo: {
        fullName: overrides.fullName || 'المعلمة هاجر وليد',
        gender: overrides.gender || 'female',
      },
      media: {
        recitationVideo: overrides.recitationVideo || 'not-provided',
      },
      set(pathStr, val) {
        const parts = String(pathStr).split('.');
        let cur = doc;
        for (let i = 0; i < parts.length - 1; i += 1) {
          if (!cur[parts[i]]) cur[parts[i]] = {};
          cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = val;
      },
      async save() {
        return doc;
      },
      ...overrides,
    };
    return doc;
  }

  function makePortfolioDoc(payload = {}) {
    const doc = {
      _id: payload._id || oid(),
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
    originals.userFindOne = User.findOne;
    originals.userFindById = User.findById;
    originals.userCreate = User.create;
    originals.teacherCreate = Teacher.create;
    originals.teacherFindById = Teacher.findById;
    originals.teacherFindOne = Teacher.findOne;
    originals.portfolioFind = TeacherPortfolioItem.find;
    originals.portfolioFindById = TeacherPortfolioItem.findById;
    originals.portfolioCreate = TeacherPortfolioItem.create;
    originals.portfolioCountDocuments = TeacherPortfolioItem.countDocuments;
    originals.portfolioDeleteOne = TeacherPortfolioItem.deleteOne;
    originals.auditCreate = AdminAuditLog.create;
    originals.isOwnedObjectReference = objectStorage.isOwnedObjectReference;
    originals.verifyUploadedObjectMagicBytes = objectStorage.verifyUploadedObjectMagicBytes;

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/teacher-portfolio', portfolioRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.findOne = originals.userFindOne;
    User.findById = originals.userFindById;
    User.create = originals.userCreate;
    Teacher.create = originals.teacherCreate;
    Teacher.findById = originals.teacherFindById;
    Teacher.findOne = originals.teacherFindOne;
    TeacherPortfolioItem.find = originals.portfolioFind;
    TeacherPortfolioItem.findById = originals.portfolioFindById;
    TeacherPortfolioItem.create = originals.portfolioCreate;
    TeacherPortfolioItem.countDocuments = originals.portfolioCountDocuments;
    TeacherPortfolioItem.deleteOne = originals.portfolioDeleteOne;
    AdminAuditLog.create = originals.auditCreate;
    objectStorage.isOwnedObjectReference = originals.isOwnedObjectReference;
    objectStorage.verifyUploadedObjectMagicBytes = originals.verifyUploadedObjectMagicBytes;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    portfolioStore = [];
    createdTeachers = [];
    auditLogs = [];

    const activeTeacherDoc = makeTeacherDoc();

    User.findById = (id) => {
      const idStr = String(id);
      if (idStr === adminId) {
        return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0, name: 'Admin' });
      }
      if (idStr === teacherUserId) {
        return chainable({ _id: teacherUserId, role: 'teacher', isActive: true, refreshTokenVersion: 0, name: 'Teacher' });
      }
      return chainable(null);
    };
    User.findOne = () => chainable(null);
    User.create = async (data) => ({
      _id: oid(),
      ...data,
      async save() { return this; },
    });

    Teacher.create = async (data) => {
      const doc = makeTeacherDoc({ _id: oid(), ...data });
      createdTeachers.push(doc);
      return doc;
    };
    Teacher.findById = (id) => {
      if (String(id) === teacherId) return chainable(activeTeacherDoc);
      const found = createdTeachers.find((t) => String(t._id) === String(id));
      return chainable(found || null);
    };
    Teacher.findOne = () => chainable(activeTeacherDoc);

    TeacherPortfolioItem.find = (query = {}) => {
      const matched = portfolioStore.filter((item) => (
        !query.teacher || String(item.teacher) === String(query.teacher)
      ));
      return chainable(matched);
    };
    TeacherPortfolioItem.findById = (id) => {
      const found = portfolioStore.find((item) => String(item._id) === String(id)) || null;
      return chainable(found);
    };
    TeacherPortfolioItem.countDocuments = async (query = {}) => (
      portfolioStore.filter((item) => {
        if (query.teacher && String(item.teacher) !== String(query.teacher)) return false;
        if (query.isPinned !== undefined && Boolean(item.isPinned) !== Boolean(query.isPinned)) return false;
        if (query._id?.$ne && String(item._id) === String(query._id.$ne)) return false;
        return true;
      }).length
    );
    TeacherPortfolioItem.create = async (payload) => {
      const doc = makePortfolioDoc(payload);
      portfolioStore.push(doc);
      return doc;
    };
    TeacherPortfolioItem.deleteOne = async ({ _id }) => {
      portfolioStore = portfolioStore.filter((i) => String(i._id) !== String(_id));
      return { deletedCount: 1 };
    };

    AdminAuditLog.create = async (entry) => {
      auditLogs.push(entry);
      return entry;
    };

    objectStorage.isOwnedObjectReference = (ref, purpose, owner) => (
      String(ref).includes(`uploads/${purpose}/${owner}/`)
    );
    objectStorage.verifyUploadedObjectMagicBytes = async () => ({ ok: true });
  });

  async function req(method, urlPath, token, body) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  it('POST /api/admin/teachers publishes initial portfolio videos with title & description and mirrors primary clip', async () => {
    const clipUrl = `https://blob.example/uploads/teacher-public/${adminId}/intro-motion.mp4`;
    const res = await req('POST', '/api/admin/teachers', adminToken, {
      name: 'الأستاذة مريم علي',
      phone: '+201099887766',
      gender: 'female',
      sendCredentials: false,
      portfolioItems: [
        {
          title: 'فيديو تعريفي — تبسيط أحكام التجويد',
          description: 'شرح منهجي مبسط يناسب الطالبات والمشغولات مع تطبيق عملي خلال 30 دقيقة.',
          type: 'video_recitation',
          surah: 'سورة الشرح',
          riwayah: 'حفص عن عاصم',
          collectionName: 'فيديوهات تعريفية',
          durationSeconds: 78,
          isPinned: true,
          isPrimaryRecitation: true,
          mediaRef: { url: clipUrl, contentType: 'video/mp4', size: 2450000 },
        },
      ],
    });

    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.equal(res.data.portfolioItemsCreated.length, 1);
    assert.equal(res.data.portfolioItemsCreated[0].title, 'فيديو تعريفي — تبسيط أحكام التجويد');
    assert.equal(res.data.portfolioItemsCreated[0].isPinned, true);

    assert.equal(portfolioStore.length, 1);
    assert.equal(portfolioStore[0].status, 'approved');
    assert.equal(portfolioStore[0].description, 'شرح منهجي مبسط يناسب الطالبات والمشغولات مع تطبيق عملي خلال 30 دقيقة.');
    assert.equal(portfolioStore[0].isMotionGraphicOrScreen, true);
    assert.equal(createdTeachers[0].media.recitationVideo, clipUrl);
  });

  it('Admin Studio supports publishing, listing, editing title/description, pinning, and deleting items', async () => {
    const audioUrl = `https://blob.example/uploads/teacher-public/${adminId}/recitation-1.mp3`;
    const created = await req('POST', `/api/teacher-portfolio/admin/teacher/${teacherId}`, adminToken, {
      title: 'تلاوة خاشعة من سورة الرحمن',
      description: 'نموذج صوتي لتلاوة برواية حفص عن عاصم.',
      type: 'audio_recitation',
      surah: 'سورة الرحمن',
      riwayah: 'حفص عن عاصم',
      isPinned: true,
      setAsPrimaryRecitation: true,
      mediaRef: { url: audioUrl, contentType: 'audio/mpeg', size: 950000 },
    });

    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.item.status, 'approved');
    assert.equal(created.data.item.isPinned, true);
    const itemId = String(created.data.item._id);

    const listRes = await req('GET', `/api/teacher-portfolio/admin/teacher/${teacherId}`, adminToken);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.counts.total, 1);
    assert.equal(listRes.data.counts.approved, 1);
    assert.ok(listRes.data.items[0].motionGraphicPrompt.includes('WAHY WA NAMAA'));

    const motionUrl = `https://blob.example/uploads/teacher-public/${adminId}/motion-final.mp4`;
    const patched = await req('PATCH', `/api/teacher-portfolio/admin/item/${itemId}`, adminToken, {
      title: 'تلاوة موشن جرافيك — سورة الرحمن',
      description: 'تم تحويل التلاوة لفيديو موشن جرافيك احترافي مع وصف واضح لأسلوب المعلمة.',
      type: 'video_recitation',
      mediaRef: { url: motionUrl, contentType: 'video/mp4', size: 4200000 },
      isPinned: false,
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.data));
    assert.equal(patched.data.item.title, 'تلاوة موشن جرافيك — سورة الرحمن');
    assert.equal(patched.data.item.mediaKind, 'video');
    assert.equal(patched.data.item.isMotionGraphicOrScreen, true);
    assert.equal(patched.data.item.isPinned, false);

    const deleted = await req('DELETE', `/api/teacher-portfolio/admin/item/${itemId}`, adminToken);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.deletedId, itemId);
    assert.equal(portfolioStore.length, 0);
  });

  it('Admin can publish any non-recitation video with custom free-form title and badge without Surah/Riwayah', async () => {
    const customVideoUrl = `https://blob.example/uploads/teacher-public/${adminId}/welcome-intro.mp4`;
    const created = await req('POST', `/api/teacher-portfolio/admin/teacher/${teacherId}`, adminToken, {
      title: 'كلمة ترحيبية — لماذا تختار أكاديمية وحي ونماء؟',
      description: 'فيديو عام يوضح طريقة التواصل مع ولي الأمر وخطة المتابعة الأسبوعية.',
      collectionName: 'فيديو تعريفي',
      mediaRef: { url: customVideoUrl, contentType: 'video/mp4', size: 2500000 },
      autoApprove: true,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.item.title, 'كلمة ترحيبية — لماذا تختار أكاديمية وحي ونماء؟');
    assert.equal(created.data.item.collectionName, 'فيديو تعريفي');
    assert.equal(created.data.item.surah, '');
    assert.equal(created.data.item.riwayah, '');
    assert.equal(created.data.item.mediaKind, 'video');
    assert.equal(created.data.item.status, 'approved');

    // Short custom 2-char title update is allowed
    const patched = await req('PATCH', `/api/teacher-portfolio/admin/item/${created.data.item._id}`, adminToken, {
      title: 'بدء',
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.data));
    assert.equal(patched.data.item.title, 'بدء');
  });

  it('Non-admin users receive 403 on all Admin Teacher Portfolio Studio endpoints', async () => {
    const getRes = await req('GET', `/api/teacher-portfolio/admin/teacher/${teacherId}`, teacherToken);
    assert.equal(getRes.status, 403);

    const postRes = await req('POST', `/api/teacher-portfolio/admin/teacher/${teacherId}`, teacherToken, {
      title: 'محاولة غير مصرح بها',
    });
    assert.equal(postRes.status, 403);

    const delRes = await req('DELETE', `/api/teacher-portfolio/admin/item/${oid()}`, teacherToken);
    assert.equal(delRes.status, 403);
  });
});
