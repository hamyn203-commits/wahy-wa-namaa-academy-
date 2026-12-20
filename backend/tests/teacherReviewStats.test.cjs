'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-teacher-review-stats-route-1234567890';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Review = require('../models/Review');

// Require router BEFORE mutating mongoose.connection.readyState / model statics.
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

async function getJson(port, path, token) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'http://localhost:5173',
    },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('GET /reviews returns the latest 50 rows while stats aggregate ALL 60 approved reviews and exclude unapproved', async (t) => {
  const teacherUserId = oid();
  const teacherId = oid();
  const token = generateAccessToken({ id: String(teacherUserId), role: 'teacher' });
  const now = Date.now();

  function makeReview({
    rating,
    categories,
    isApproved = true,
    isAnonymous = false,
    studentName = 'طالب',
    comment = '',
    ageMs,
  }) {
    return {
      _id: oid(),
      teacher: teacherId,
      student: { _id: oid(), name: studentName, avatar: '' },
      session: oid(),
      rating,
      comment,
      categories,
      isApproved,
      isAnonymous,
      teacherReply: null,
      createdAt: new Date(now - ageMs),
      toObject() {
        const copy = { ...this };
        delete copy.toObject;
        return copy;
      },
    };
  }

  // Oldest 10 approved reviews (outside the latest-50 page): 1★ and low categories.
  const olderApproved = Array.from({ length: 10 }, (_, i) =>
    makeReview({
      rating: 1,
      categories: { teaching: 2, patience: 3, communication: 1, punctuality: 2 },
      ageMs: 60 * 60 * 1000 + i * 1000,
    })
  );
  // Latest 50 approved reviews: 5★ and high categories; one anonymous.
  const latestApproved = Array.from({ length: 50 }, (_, i) =>
    makeReview({
      rating: 5,
      categories: { teaching: 5, patience: 5, communication: 5, punctuality: 5 },
      isAnonymous: i === 0,
      studentName: i === 0 ? 'اسم سري لا يجب كشفه' : 'طالب',
      comment: i === 0 ? 'APPROVED_ANON_MARKER' : 'APPROVED_OK',
      ageMs: i * 1000,
    })
  );
  // Newest row overall, but UNAPPROVED: must be excluded from both list and stats.
  const unapproved = makeReview({
    rating: 1,
    categories: { teaching: 1, patience: 1, communication: 1, punctuality: 1 },
    isApproved: false,
    comment: 'UNAPPROVED_SECRET_MARKER',
    studentName: 'UNAPPROVED_SECRET_NAME',
    ageMs: -60 * 1000,
  });
  const allReviewDocs = [...olderApproved, ...latestApproved, unapproved];

  const findFilters = [];
  const origReadyState = mongoose.connection.readyState;
  const origUserFindById = User.findById;
  const origTeacherFindOne = Teacher.findOne;
  const origReviewFind = Review.find;

  t.after(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { value: origReadyState, configurable: true });
    User.findById = origUserFindById;
    Teacher.findOne = origTeacherFindOne;
    Review.find = origReviewFind;
  });

  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });

  User.findById = (id) => {
    const sid = String(id || '');
    if (sid === String(teacherUserId)) {
      return chainable({
        _id: teacherUserId,
        name: 'الشيخ حسام',
        role: 'teacher',
        isActive: true,
        tokenVersion: 0,
      });
    }
    return chainable(null);
  };

  Teacher.findOne = (query) => {
    if (query?.user && String(query.user) === String(teacherUserId)) {
      return chainable({
        _id: teacherId,
        user: teacherUserId,
        status: 'approved',
        isVerified: true,
        // Deliberately stale compared with the real 60-review aggregate;
        // /reviews must compute from all approved reviews, not this field.
        rating: { average: 4.8, count: 50 },
      });
    }
    return chainable(null);
  };

  Review.find = (filter = {}) => {
    findFilters.push(filter);
    const matched = allReviewDocs.filter((doc) => {
      if (filter.teacher !== undefined && String(doc.teacher) !== String(filter.teacher)) return false;
      if (filter.isApproved !== undefined && doc.isApproved !== filter.isApproved) return false;
      return true;
    });
    let rows = [...matched];
    const query = {
      populate() { return query; },
      select() { return query; },
      sort(spec) {
        if (spec && spec.createdAt === -1) {
          rows = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return query;
      },
      limit(n) { rows = rows.slice(0, n); return query; },
      lean() {
        return Promise.resolve(rows.map((doc) => {
          const copy = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
          return copy;
        }));
      },
      then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); },
      catch(reject) { return Promise.resolve(rows).catch(reject); },
    };
    return query;
  };

  const app = express();
  app.use(express.json());
  app.use('/api/teachers/dashboard', teacherDashboardRouter);
  const server = app.listen(0);
  t.after(() => server.close());
  const { port } = server.address();

  const res = await getJson(port, '/api/teachers/dashboard/reviews', token);
  assert.equal(res.status, 200, JSON.stringify(res.json));

  // Both queries are scoped to this teacher's approved reviews.
  assert.equal(findFilters.length, 2);
  for (const filter of findFilters) {
    assert.equal(String(filter.teacher), String(teacherId));
    assert.equal(filter.isApproved, true);
  }

  // List stays paged to the latest 50 approved rows.
  assert.equal(res.json.reviews.length, 50);
  assert.ok(res.json.reviews.every((review) => review.rating === 5));
  const serialized = JSON.stringify(res.json);
  assert.doesNotMatch(serialized, /UNAPPROVED_SECRET_MARKER/);
  assert.doesNotMatch(serialized, /UNAPPROVED_SECRET_NAME/);
  // Anonymous approved review is present but masked.
  assert.doesNotMatch(serialized, /اسم سري لا يجب كشفه/);
  assert.match(serialized, /APPROVED_ANON_MARKER/);
  assert.equal(res.json.reviews.find((review) => review.comment === 'APPROVED_ANON_MARKER').student.name, 'طالب مجهول');

  // Stats cover all 60 approved reviews (50 x 5★ + 10 x 1★), excluding the unapproved newest row.
  assert.equal(res.json.totalReviews, 60);
  assert.equal(res.json.averageRating, 4.3);
  assert.equal(res.json.ratingBreakdown['5'], 50);
  assert.equal(res.json.ratingBreakdown['4'], 0);
  assert.equal(res.json.ratingBreakdown['3'], 0);
  assert.equal(res.json.ratingBreakdown['2'], 0);
  assert.equal(res.json.ratingBreakdown['1'], 10);
  assert.equal(
    [5, 4, 3, 2, 1].reduce((sum, star) => sum + res.json.ratingBreakdown[String(star)], 0),
    60
  );
  assert.deepEqual(res.json.categoryAverages, {
    teaching: 4.5,
    patience: 4.7,
    communication: 4.3,
    punctuality: 4.5,
  });

  // Latest-50-only aggregation would have produced 5.0 / no 1★ / 5.0 categories.
  assert.notEqual(res.json.averageRating, 5);
  assert.notEqual(res.json.categoryAverages.teaching, 5);
});
