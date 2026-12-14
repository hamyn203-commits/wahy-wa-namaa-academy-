'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-wave9-growth-dual-currency-reviews-12345';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const TeacherTask = require('../models/TeacherTask');
const TeacherLedger = require('../models/TeacherLedger');
const TeacherProfileChangeRequest = require('../models/TeacherProfileChangeRequest');
const Review = require('../models/Review');

// Require router BEFORE mutating mongoose.connection.readyState
const teacherDashboardRouter = require('../routes/teacherDashboard');

function oid() {
  return new mongoose.Types.ObjectId();
}

function chainable(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

async function apiJson(port, method, urlPath, token, body) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'http://localhost:5173',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Wave 9: review replies preserve anonymity, category averages compute, analytics supports EGP+USD, and pending profile change can be withdrawn', async (t) => {
  const teacherUserId = oid();
  const otherTeacherUserId = oid();
  const teacherId = oid();
  const otherTeacherId = oid();
  const anonReviewId = oid();
  const pendingChangeId = oid();

  const teacherToken = generateAccessToken({ id: String(teacherUserId), role: 'teacher' });
  const otherTeacherToken = generateAccessToken({ id: String(otherTeacherUserId), role: 'teacher' });

  const teacherDoc = {
    _id: teacherId,
    user: teacherUserId,
    status: 'approved',
    isVerified: true,
    rating: { average: 4.8, count: 2 },
  };
  const otherTeacherDoc = {
    _id: otherTeacherId,
    user: otherTeacherUserId,
    status: 'approved',
    isVerified: true,
    rating: { average: 0, count: 0 },
  };

  const anonReviewDoc = {
    _id: anonReviewId,
    teacher: teacherId,
    student: { _id: oid(), name: 'اسم سري لا يجب كشفه', avatar: '' },
    session: oid(),
    rating: 5,
    comment: 'شرح رائع وتجويد متقن',
    categories: { teaching: 5, patience: 5, communication: 4, punctuality: 5 },
    isApproved: true,
    isAnonymous: true,
    teacherReply: null,
    createdAt: new Date(),
    toObject() {
      const copy = { ...this };
      delete copy.toObject;
      delete copy.save;
      return copy;
    },
    async save() { return this; },
  };

  const normalReviewDoc = {
    _id: oid(),
    teacher: teacherId,
    student: { _id: oid(), name: 'أحمد علي', avatar: '' },
    rating: 4,
    comment: 'ممتاز',
    categories: { teaching: 4, patience: 5, communication: 4, punctuality: 4 },
    isApproved: true,
    isAnonymous: false,
    createdAt: new Date(),
    toObject() {
      const copy = { ...this };
      delete copy.toObject;
      return copy;
    },
  };

  let pendingChangeActive = true;

  const origReadyState = mongoose.connection.readyState;
  const origUserFindById = User.findById;
  const origTeacherFindOne = Teacher.findOne;
  const origReviewFind = Review.find;
  const origReviewFindOne = Review.findOne;
  const origSessionFind = Session.find;
  const origTaskFind = TeacherTask.find;
  const origLedgerFind = TeacherLedger.find;
  const origLedgerAggregate = TeacherLedger.aggregate;
  const origChangeFindOne = TeacherProfileChangeRequest.findOne;
  const origChangeDeleteOne = TeacherProfileChangeRequest.deleteOne;

  t.after(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { value: origReadyState, configurable: true });
    User.findById = origUserFindById;
    Teacher.findOne = origTeacherFindOne;
    Review.find = origReviewFind;
    Review.findOne = origReviewFindOne;
    Session.find = origSessionFind;
    TeacherTask.find = origTaskFind;
    TeacherLedger.find = origLedgerFind;
    TeacherLedger.aggregate = origLedgerAggregate;
    TeacherProfileChangeRequest.findOne = origChangeFindOne;
    TeacherProfileChangeRequest.deleteOne = origChangeDeleteOne;
  });

  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

  User.findById = (id) => {
    const sid = String(id || '');
    if (sid === String(teacherUserId)) {
      return chainable({ _id: teacherUserId, name: 'الشيخ حسام', role: 'teacher', isActive: true, tokenVersion: 0 });
    }
    if (sid === String(otherTeacherUserId)) {
      return chainable({ _id: otherTeacherUserId, name: 'معلم آخر', role: 'teacher', isActive: true, tokenVersion: 0 });
    }
    return chainable(null);
  };

  Teacher.findOne = (q) => {
    if (q?.user && String(q.user) === String(teacherUserId)) return chainable(teacherDoc);
    if (q?.user && String(q.user) === String(otherTeacherUserId)) return chainable(otherTeacherDoc);
    return chainable(null);
  };

  Review.find = () => chainable([anonReviewDoc, normalReviewDoc]);
  Review.findOne = (q) => {
    if (String(q?._id) === String(anonReviewId) && String(q?.teacher) === String(teacherId)) {
      return chainable(anonReviewDoc);
    }
    return chainable(null);
  };

  Session.find = () => chainable([]);
  TeacherTask.find = () => chainable([]);
  const nowDate = new Date();
  TeacherLedger.find = () => chainable([
    { amount: 300, currency: 'EGP', createdAt: nowDate },
    { amount: 45, currency: 'USD', createdAt: nowDate },
  ]);
  TeacherLedger.aggregate = async () => [
    { _id: { currency: 'EGP', type: 'session_earning', status: 'completed' }, total: 300 },
    { _id: { currency: 'USD', type: 'session_earning', status: 'completed' }, total: 45 },
  ];

  TeacherProfileChangeRequest.findOne = () => chainable(
    pendingChangeActive ? { _id: pendingChangeId, teacher: teacherId, status: 'pending' } : null
  );
  TeacherProfileChangeRequest.deleteOne = async () => {
    pendingChangeActive = false;
    return { deletedCount: 1 };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/teachers/dashboard', teacherDashboardRouter);

  const server = app.listen(0);
  t.after(() => server.close());
  const { port } = server.address();

  // 1) GET /reviews returns categoryAverages & ratingBreakdown without revealing anonymous student
  const revListRes = await apiJson(port, 'GET', '/api/teachers/dashboard/reviews', teacherToken);
  assert.equal(revListRes.status, 200);
  assert.equal(revListRes.json.ratingBreakdown[5], 1);
  assert.equal(revListRes.json.ratingBreakdown[4], 1);
  assert.equal(revListRes.json.categoryAverages.teaching, 4.5);
  assert.equal(revListRes.json.categoryAverages.patience, 5);
  assert.doesNotMatch(JSON.stringify(revListRes.json), /اسم سري/);

  // 2) POST /reviews/:id/reply validates empty reply, enforces ownership, and preserves anonymity
  const emptyReply = await apiJson(port, 'POST', `/api/teachers/dashboard/reviews/${anonReviewId}/reply`, teacherToken, { text: '   ' });
  assert.equal(emptyReply.status, 400);

  const wrongOwnerReply = await apiJson(port, 'POST', `/api/teachers/dashboard/reviews/${anonReviewId}/reply`, otherTeacherToken, { text: 'شكراً' });
  assert.equal(wrongOwnerReply.status, 404);

  const okReply = await apiJson(port, 'POST', `/api/teachers/dashboard/reviews/${anonReviewId}/reply`, teacherToken, {
    text: 'جزاكم الله خيراً وبارك في حفظكم',
  });
  assert.equal(okReply.status, 200);
  assert.equal(okReply.json.review.teacherReply.text, 'جزاكم الله خيراً وبارك في حفظكم');
  assert.equal(okReply.json.review.student.name, 'طالب مجهول');
  assert.equal(okReply.json.review.session, undefined);

  // 3) GET /analytics returns BOTH EGP and USD earnings & monthly revenue
  const analyticsRes = await apiJson(port, 'GET', '/api/teachers/dashboard/analytics', teacherToken);
  assert.equal(analyticsRes.status, 200);
  assert.equal(analyticsRes.json.earningsByCurrency.EGP.monthly, 300);
  assert.equal(analyticsRes.json.earningsByCurrency.USD.monthly, 45);
  assert.equal(analyticsRes.json.monthlyRevenueByCurrency.USD.length, 1);
  assert.equal(analyticsRes.json.monthlyRevenueByCurrency.USD[0].amount, 45);

  // 4) DELETE /profile-change/pending withdraws pending request cleanly
  const withdrawRes = await apiJson(port, 'DELETE', '/api/teachers/dashboard/profile-change/pending', teacherToken);
  assert.equal(withdrawRes.status, 200);
  assert.equal(withdrawRes.json.success, true);

  const secondWithdrawRes = await apiJson(port, 'DELETE', '/api/teachers/dashboard/profile-change/pending', teacherToken);
  assert.equal(secondWithdrawRes.status, 404);
});
