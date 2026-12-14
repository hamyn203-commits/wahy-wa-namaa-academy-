'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-wave10-certs-1234567890';

// Require models and routes BEFORE toggling mongoose readyState
const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const Certificate = require('../models/Certificate');
const Notification = require('../models/Notification');
const Guardian = require('../models/Guardian');
const certificatesRouter = require('../routes/certificates');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/certificates', certificatesRouter);
  return app;
}

async function request(app, { method = 'GET', path, token, body } = {}) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeQuery(result) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
  };
  return q;
}

function stub(obj, key, fn) {
  const original = obj[key];
  obj[key] = fn;
  return () => {
    obj[key] = original;
  };
}

test('Wave 10A — Quran Juz & Khatmah certificate issuance RBAC, scope, idempotency, and public verification', async () => {
  const restores = [];
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');

  const teacherUserId = new mongoose.Types.ObjectId();
  const teacherId = new mongoose.Types.ObjectId();
  const studentId = new mongoose.Types.ObjectId();
  const otherStudentId = new mongoose.Types.ObjectId();
  const guardianUserId = new mongoose.Types.ObjectId();

  const teacherUserDoc = {
    _id: teacherUserId,
    id: String(teacherUserId),
    name: 'الشيخ حسام المجاز',
    role: 'teacher',
    isActive: true,
    isBanned: false,
    tokenVersion: 0,
  };
  const studentUserDoc = {
    _id: studentId,
    id: String(studentId),
    name: 'أحمد الطالب',
    email: 'secret-student@example.com',
    phone: '+201000000001',
    whatsappPhone: '+201000000001',
    role: 'student',
    isActive: true,
    isBanned: false,
    tokenVersion: 0,
  };
  const otherStudentDoc = {
    _id: otherStudentId,
    id: String(otherStudentId),
    name: 'طالب آخر',
    role: 'student',
    isActive: true,
    isBanned: false,
    tokenVersion: 0,
  };

  const teacherDoc = {
    _id: teacherId,
    user: teacherUserId,
    status: 'approved',
    isVerified: true,
    personalInfo: { fullName: 'الشيخ حسام المجاز' },
  };

  const storedCerts = [];
  const notificationsSent = [];

  try {
    Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

    restores.push(stub(User, 'findById', (id) => {
      const sid = String(id);
      if (sid === String(teacherUserId)) return makeQuery(teacherUserDoc);
      if (sid === String(studentId)) return makeQuery(studentUserDoc);
      if (sid === String(otherStudentId)) return makeQuery(otherStudentDoc);
      return makeQuery(null);
    }));

    restores.push(stub(Teacher, 'findOne', (filter) => {
      if (String(filter?.user) === String(teacherUserId)) return makeQuery(teacherDoc);
      return makeQuery(null);
    }));

    restores.push(stub(Session, 'exists', (filter) => {
      const targetIds = (filter?.$or || []).map((c) => String(c.student || c['attendance.student']));
      return Promise.resolve(targetIds.includes(String(studentId)) ? { _id: new mongoose.Types.ObjectId() } : null);
    }));

    restores.push(stub(GroupCircle, 'exists', () => Promise.resolve(null)));

    restores.push(stub(Certificate, 'findOne', (filter) => {
      if (filter?.certificateId) {
        const found = storedCerts.find((c) => c.certificateId === filter.certificateId) || null;
        if (found) {
          const plain = typeof found.toObject === 'function' ? found.toObject() : { ...found };
          return makeQuery({
            ...plain,
            student: { _id: studentId, name: studentUserDoc.name },
            verify: () => found.verify(),
          });
        }
        return makeQuery(null);
      }
      const found = storedCerts.find((c) => (
        String(c.student) === String(filter?.student)
        && c.kind === filter?.kind
        && Number(c.quranMilestone?.juzNumber) === Number(filter?.['quranMilestone.juzNumber'])
        && c.status === (filter?.status || 'active')
      )) || null;
      return makeQuery(found);
    }));

    restores.push(stub(Certificate.prototype, 'save', async function saveCert() {
      await this.validate();
      storedCerts.push(this);
      return this;
    }));

    restores.push(stub(Notification.prototype, 'save', async function saveNotif() {
      await this.validate();
      notificationsSent.push({ user: String(this.user), type: this.type, titleAr: this.title?.ar });
      return this;
    }));

    restores.push(stub(Guardian, 'find', () => makeQuery([
      { user: guardianUserId, children: [{ student: studentId }] },
    ])));
    restores.push(stub(Guardian, 'findOne', () => makeQuery(null)));

    const app = createApp();
    const teacherToken = generateAccessToken(teacherUserDoc);
    const studentToken = generateAccessToken(studentUserDoc);

    // 1. Student cannot issue Quran certificates
    const rStudent = await request(app, {
      method: 'POST',
      path: '/api/certificates/quran/issue',
      token: studentToken,
      body: { studentId: String(studentId), kind: 'quran_juz', juzNumber: 30 },
    });
    assert.equal(rStudent.status, 403);

    // 2. Invalid Juz number rejected
    const rBadJuz = await request(app, {
      method: 'POST',
      path: '/api/certificates/quran/issue',
      token: teacherToken,
      body: { studentId: String(studentId), kind: 'quran_juz', juzNumber: 31 },
    });
    assert.equal(rBadJuz.status, 400);
    assert.equal(rBadJuz.json.code, 'INVALID_JUZ_NUMBER');

    // 3. Unassigned student rejected by teacher scope guard
    const rOutOfScope = await request(app, {
      method: 'POST',
      path: '/api/certificates/quran/issue',
      token: teacherToken,
      body: { studentId: String(otherStudentId), kind: 'quran_juz', juzNumber: 30 },
    });
    assert.equal(rOutOfScope.status, 403);
    assert.equal(rOutOfScope.json.code, 'TEACHER_STUDENT_SCOPE_FORBIDDEN');

    // 4. Valid Juz 30 issuance succeeds (201), generates QR + WWN-QRN-* ID, notifies student & guardian
    const rIssue = await request(app, {
      method: 'POST',
      path: '/api/certificates/quran/issue',
      token: teacherToken,
      body: {
        studentId: String(studentId),
        kind: 'quran_juz',
        juzNumber: 30,
        notes: 'تلاوة متقنة وأحكام تجويد ممتازة',
      },
    });
    assert.equal(rIssue.status, 201);
    assert.equal(rIssue.json.alreadyIssued, false);
    assert.match(rIssue.json.certificate.certificateId, /^WWN-QRN-/);
    assert.equal(rIssue.json.certificate.kind, 'quran_juz');
    assert.equal(rIssue.json.certificate.quranMilestone.juzNumber, 30);
    assert.ok(String(rIssue.json.certificate.qrCode || '').startsWith('data:image/png;base64,'));
    assert.equal(storedCerts.length, 1);
    assert.ok(notificationsSent.some((n) => n.user === String(studentId) && n.type === 'certificate-issued'));
    assert.ok(notificationsSent.some((n) => n.user === String(guardianUserId) && n.type === 'certificate-issued'));

    // 5. Idempotent replay returns existing certificate without duplication
    const rReplay = await request(app, {
      method: 'POST',
      path: '/api/certificates/quran/issue',
      token: teacherToken,
      body: { studentId: String(studentId), kind: 'quran_juz', juzNumber: 30 },
    });
    assert.equal(rReplay.status, 200);
    assert.equal(rReplay.json.alreadyIssued, true);
    assert.equal(rReplay.json.certificate.certificateId, rIssue.json.certificate.certificateId);
    assert.equal(storedCerts.length, 1);

    // 6. Full Khatmah certificate issuance succeeds
    const rKhatmah = await request(app, {
      method: 'POST',
      path: '/api/certificates/quran/issue',
      token: teacherToken,
      body: { studentId: String(studentId), kind: 'quran_khatmah' },
    });
    assert.equal(rKhatmah.status, 201);
    assert.equal(rKhatmah.json.certificate.kind, 'quran_khatmah');
    assert.equal(rKhatmah.json.certificate.quranMilestone.juzNumber, 0);
    assert.equal(storedCerts.length, 2);

    // 7. Public verification endpoint & viewer detail endpoint work with zero student PII
    const certId = rIssue.json.certificate.certificateId;
    const rVerify = await request(app, { path: `/api/certificates/verify/${encodeURIComponent(certId)}` });
    assert.equal(rVerify.status, 200);
    assert.equal(rVerify.json.valid, true);
    assert.equal(rVerify.json.certificate.kind, 'quran_juz');
    assert.equal(rVerify.json.certificate.quranMilestone.juzNumber, 30);
    assert.equal(rVerify.json.certificate.studentName, 'أحمد الطالب');
    assert.equal(JSON.stringify(rVerify.json).includes('secret-student@example.com'), false);
    assert.equal(JSON.stringify(rVerify.json).includes('+201000000001'), false);

    const rDetail = await request(app, { path: `/api/certificates/${encodeURIComponent(certId)}` });
    assert.equal(rDetail.status, 200);
    assert.equal(rDetail.json.verification.valid, true);
    assert.equal(rDetail.json.certificate.kind, 'quran_juz');
    assert.ok(rDetail.json.certificate.course?.title?.ar);
    assert.ok(rDetail.json.certificate.course?.title?.en);
    assert.equal(rDetail.json.certificate.metadata?.instructor?.name, 'الشيخ حسام المجاز');
    assert.equal(rDetail.json.certificate.student?.email, undefined);
    assert.equal(rDetail.json.certificate.student?.phone, undefined);
  } finally {
    for (const restore of restores.reverse()) restore();
    if (origReadyState) {
      Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
    } else {
      delete mongoose.connection.readyState;
    }
  }
});
