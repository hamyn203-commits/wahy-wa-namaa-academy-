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
const TeacherProfileChangeRequest = require('../models/TeacherProfileChangeRequest');
const AdminAuditLog = require('../models/AdminAuditLog');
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

describe('Admin Full Approval Authority in Review Queue & Profile Changes', () => {
  let server;
  let baseUrl;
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
  let activeTeacherDoc;
  let activeTeacherUserDoc;
  let activeChangeRequest;

  before(async () => {
    originals.userFindById = User.findById;
    originals.userFindByIdAndUpdate = User.findByIdAndUpdate;
    originals.teacherFindById = Teacher.findById;
    originals.teacherFindOne = Teacher.findOne;
    originals.changeFindOne = TeacherProfileChangeRequest.findOne;
    originals.auditCreate = AdminAuditLog.create;
    originals.notifCreate = Notification.create;
    originals.notifProtoSave = Notification.prototype.save;
    originals.isOwnedObjectReference = objectStorage.isOwnedObjectReference;

    const app = express();
    app.use(express.json());
    app.use('/api/teachers', teachersRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.findById = originals.userFindById;
    User.findByIdAndUpdate = originals.userFindByIdAndUpdate;
    Teacher.findById = originals.teacherFindById;
    Teacher.findOne = originals.teacherFindOne;
    TeacherProfileChangeRequest.findOne = originals.changeFindOne;
    AdminAuditLog.create = originals.auditCreate;
    Notification.create = originals.notifCreate;
    Notification.prototype.save = originals.notifProtoSave;
    objectStorage.isOwnedObjectReference = originals.isOwnedObjectReference;
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  beforeEach(() => {
    auditLogs = [];
    activeTeacherUserDoc = {
      _id: teacherUserId,
      name: 'المعلمة سارة علي',
      email: 'sara@wahy.test',
      phone: '+201012345678',
      bio: 'نبذة أولية',
      role: 'teacher',
      isActive: true,
      refreshTokenVersion: 0,
      async validate() { return true; },
      async save() { return this; },
    };

    activeTeacherDoc = {
      _id: teacherId,
      user: teacherUserId,
      status: 'pending',
      isVerified: false,
      personalInfo: {
        fullName: 'المعلمة سارة علي',
        gender: 'female',
        country: 'مصر',
        city: 'القاهرة',
        phone: '+201012345678',
        age: 28,
      },
      academicInfo: {
        university: 'الأزهر',
        faculty: '',
        graduationYear: 2020,
        specialization: '',
        qualification: '',
      },
      quranInfo: {
        teachingExperience: 4,
        specializations: ['tajweed'],
      },
      media: {
        profilePhoto: '/default-teacher.png',
        recitationVideo: 'not-provided',
      },
      documents: {},
      reviewChecklist: [],
      reviewNotes: [],
      set(pathStr, val) {
        const parts = String(pathStr).split('.');
        let cur = this;
        for (let i = 0; i < parts.length - 1; i += 1) {
          if (!cur[parts[i]]) cur[parts[i]] = {};
          cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = val;
      },
      markModified() {},
      toObject() { return { ...this }; },
      async validate() { return true; },
      async save() { return this; },
    };

    activeChangeRequest = {
      _id: oid(),
      teacher: teacherId,
      user: teacherUserId,
      status: 'pending',
      changedFields: ['bio'],
      proposed: {
        user: { bio: 'نبذة محدثة جديدة للمعلمة سارة بدون تعديل فيديو' },
        personalInfo: { city: 'الجيزة' },
      },
      async save() { return this; },
    };

    User.findById = (id) => {
      const idStr = String(id);
      if (idStr === adminId) {
        return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0, name: 'Admin' });
      }
      if (idStr === teacherUserId) {
        return chainable(activeTeacherUserDoc);
      }
      return chainable(null);
    };
    User.findByIdAndUpdate = () => chainable(activeTeacherUserDoc);
    Teacher.findById = (id) => chainable(String(id) === teacherId ? activeTeacherDoc : null);
    Teacher.findOne = () => chainable(activeTeacherDoc);
    TeacherProfileChangeRequest.findOne = () => chainable(activeChangeRequest);
    AdminAuditLog.create = async (entry) => {
      auditLogs.push(entry);
      return entry;
    };
    Notification.create = async (n) => n;
    Notification.prototype.save = async function save() { return this; };
    objectStorage.isOwnedObjectReference = (_ref, purpose, owner) => (
      (purpose === 'teacher-public' || purpose === 'teacher-private') && String(owner) === adminId
    );
  });

  async function req(method, urlPath, token, body) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }

  it('Preserves 409 gate without override, and approves incomplete teacher immediately with adminDirectOverride: true', async () => {
    const blocked = await req('PUT', `/api/teachers/admin/${teacherId}/review`, adminToken, {
      action: 'approve',
      note: 'محاولة بدون تجاوز صريح',
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'TEACHER_REVIEW_GATE_INCOMPLETE');
    assert.equal(activeTeacherDoc.status, 'pending');

    const approved = await req('PUT', `/api/teachers/admin/${teacherId}/review`, adminToken, {
      action: 'approve',
      adminDirectOverride: true,
      note: 'اعتماد فوري من طابور المراجعة بصلاحية الإدارة الكاملة',
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    assert.equal(activeTeacherDoc.status, 'approved');
    assert.equal(activeTeacherDoc.isVerified, true);
    assert.equal(activeTeacherDoc.media.profilePhoto, '/assets/logo.png');
    assert.ok(activeTeacherDoc.reviewChecklist.length >= 5);

    const approvalAudit = auditLogs.find((a) => a.action === 'teacher.review.approve');
    assert.ok(approvalAudit, 'Must write teacher.review.approve audit entry');
    assert.equal(approvalAudit.metadata.adminDirectOverride, true);
    assert.ok(Array.isArray(approvalAudit.metadata.overriddenBlockers));
    assert.ok(approvalAudit.metadata.overriddenBlockers.length > 0);
  });

  it('Allows admin to approve or waive any checklist item (single or bulk) with adminDirectOverride: true', async () => {
    const single = await req('PUT', `/api/teachers/admin/${teacherId}/review-checklist/recitation-video`, adminToken, {
      status: 'not-applicable',
      adminDirectOverride: true,
      note: 'تجاوز مؤقت لحين رفع الموشن جرافيك',
    });
    assert.equal(single.status, 200, JSON.stringify(single.data));
    assert.equal(
      activeTeacherDoc.reviewChecklist.find((i) => i.key === 'recitation-video')?.status,
      'not-applicable'
    );

    const bulk = await req('PUT', `/api/teachers/admin/${teacherId}/review-checklist-bulk`, adminToken, {
      keys: ['personal-info', 'academic-info', 'quran-profile', 'profile-photo', 'recitation-video'],
      adminDirectOverride: true,
      note: 'اعتماد جماعي مباشر',
    });
    assert.equal(bulk.status, 200, JSON.stringify(bulk.data));
    assert.equal(bulk.data.appliedKeys.length, 5);
  });

  it('Allows admin to approve a text/bio profile change even when teacher has no videos uploaded yet', async () => {
    const res = await req('PUT', `/api/teachers/admin/${teacherId}/profile-change/review`, adminToken, {
      action: 'approve',
      adminDirectOverride: true,
      note: 'اعتماد التعديل من الطابور',
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(activeChangeRequest.status, 'approved');
    assert.equal(activeTeacherUserDoc.bio, 'نبذة محدثة جديدة للمعلمة سارة بدون تعديل فيديو');
    assert.equal(activeTeacherDoc.personalInfo.city, 'الجيزة');
  });

  it('Allows admin to upload ID, Tajweed & Ijazah files directly from Review Gate even with 0 videos and auto-approves checklist', async () => {
    const res = await req('PUT', `/api/teachers/admin/${teacherId}/assets`, adminToken, {
      uploadedFiles: {
        idCardFront: { url: `https://blob.example/uploads/teacher-private/${adminId}/id-front.png` },
        ijazat: [{ url: `https://blob.example/uploads/teacher-private/${adminId}/ijazah-1.png` }],
        tajweedCertificates: [{ url: `https://blob.example/uploads/teacher-private/${adminId}/tajweed-1.png` }],
        profilePhoto: '/assets/logo.png',
      },
      autoApproveChecklist: true,
      reason: 'رفع وثائق المعلمة مباشرة من بوابة الاعتماد',
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.ok(res.data.updatedFields.includes('documents.idCardFront'));
    assert.ok(res.data.updatedFields.includes('documents.ijazat'));
    assert.ok(res.data.updatedFields.includes('documents.tajweedCertificates'));
    assert.equal(activeTeacherDoc.media.profilePhoto, '/assets/logo.png');
    assert.equal(activeTeacherDoc.documents.ijazat.length, 1);
    assert.equal(activeTeacherDoc.documents.ijazatAvailable, true);
    assert.equal(activeTeacherDoc.reviewChecklist.find((i) => i.key === 'id-card-front')?.status, 'approved');
    assert.equal(activeTeacherDoc.reviewChecklist.find((i) => i.key === 'ijazat')?.status, 'approved');
    assert.equal(activeTeacherDoc.reviewChecklist.find((i) => i.key === 'profile-photo')?.status, 'approved');
  });

  it('Blocks non-admin users with 403 even if they pass adminDirectOverride: true', async () => {
    const res = await req('PUT', `/api/teachers/admin/${teacherId}/review`, teacherToken, {
      action: 'approve',
      adminDirectOverride: true,
    });
    assert.equal(res.status, 403);
  });
});
