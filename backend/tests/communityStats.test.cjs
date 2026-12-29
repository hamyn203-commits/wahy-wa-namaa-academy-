'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const StudentSubscription = require('../models/StudentSubscription');
const systemRouter = require('../routes/system');

async function startServer(t) {
  const app = express();
  app.use('/api/system', systemRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('GET /api/system/community-stats returns live DB counts and increments immediately when students or teachers join', async (t) => {
  const origUserCount = User.countDocuments;
  const origTeacherCount = Teacher.countDocuments;
  const origSessionCount = Session.countDocuments;
  const origTeacherDistinct = Teacher.distinct;
  const origSubDistinct = StudentSubscription.distinct;

  t.after(() => {
    User.countDocuments = origUserCount;
    Teacher.countDocuments = origTeacherCount;
    Session.countDocuments = origSessionCount;
    Teacher.distinct = origTeacherDistinct;
    StudentSubscription.distinct = origSubDistinct;
  });

  let studentCount = 10;
  let weeklyStudentCount = 3;
  let approvedTeacherCount = 7;
  let completedSessions = 42;

  User.countDocuments = async (filter = {}) => (filter.createdAt ? weeklyStudentCount : studentCount);
  Teacher.countDocuments = async () => approvedTeacherCount;
  Session.countDocuments = async () => completedSessions;
  Teacher.distinct = async () => ['Egypt', 'Saudi Arabia', 'egypt', ''];
  StudentSubscription.distinct = async () => ['EG', 'SA', 'US', null];

  const base = await startServer(t);

  const firstRes = await fetch(`${base}/api/system/community-stats`);
  assert.equal(firstRes.status, 200);
  assert.match(firstRes.headers.get('cache-control') || '', /public/);
  const first = await firstRes.json();
  assert.equal(first.source, 'database');
  assert.deepEqual(first.liveCounts, {
    teachers: 7,
    subscribers: 10,
    sessions: 42,
    countries: 5, // egypt, saudi arabia, eg, sa, us
    weeklyNewSubscribers: 3,
  });

  // Simulate 1 new student subscribing and 1 new teacher being approved
  studentCount += 1;
  weeklyStudentCount += 1;
  approvedTeacherCount += 1;
  completedSessions += 1;

  const secondRes = await fetch(`${base}/api/system/community-stats`);
  assert.equal(secondRes.status, 200);
  const second = await secondRes.json();
  assert.equal(second.liveCounts.subscribers, 11);
  assert.equal(second.liveCounts.weeklyNewSubscribers, 4);
  assert.equal(second.liveCounts.teachers, 8);
  assert.equal(second.liveCounts.sessions, 43);
});

test('GET /api/system/community-stats degrades gracefully when DB is disconnected', async (t) => {
  const origReadyState = mongoose.connection.readyState;
  Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });
  t.after(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { value: origReadyState, configurable: true });
  });

  const base = await startServer(t);
  const res = await fetch(`${base}/api/system/community-stats`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.source, 'fallback');
  assert.deepEqual(data.liveCounts, {
    teachers: 0,
    subscribers: 0,
    sessions: 0,
    countries: 0,
    weeklyNewSubscribers: 0,
  });
});
