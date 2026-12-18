'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'attendance-concurrency-test-secret-2026';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const LiveSession = require('../models/LiveSession');
const finance = require('../services/teacherFinance');
const usage = require('../services/subscriptionUsage');
const notify = require('../utils/notify');
const referrals = require('../routes/referrals');

// Load the sessions router (and every model it requires) while the real, disconnected
// Mongoose connection is still in place. The harness later swaps `connection.db` for a
// fake object; compiling a model after that swap would call `db.collection()` on the fake.
require('../routes/sessions');

function clone(value) {
  if (value instanceof Date) return new Date(value);
  if (value instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(String(value));
  if (value && typeof value.toObject === 'function') return clone(value.toObject({ depopulate: true }));
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clone(entry)]));
  }
  return value;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function query(value) {
  return {
    select() { return this; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((condition) => matches(document, condition));
    const actual = document[key];
    if (expected && typeof expected === 'object' && !(expected instanceof mongoose.Types.ObjectId)) {
      if ('$exists' in expected) return (actual !== undefined) === expected.$exists;
      if ('$in' in expected) return expected.$in.some((entry) => String(entry) === String(actual));
      throw new Error(`Unsupported Mongo filter: ${key}`);
    }
    return actual !== undefined && String(actual) === String(expected);
  });
}

function changePath(document, path, value, remove = false) {
  const segments = path.split('.');
  let parent = document;
  for (const segment of segments.slice(0, -1)) parent = parent[segment] ||= {};
  if (remove) delete parent[segments.at(-1)];
  else parent[segments.at(-1)] = clone(value);
}

function applyUpdate(document, update) {
  for (const [path, value] of Object.entries(update.$set || {})) changePath(document, path, value);
  for (const path of Object.keys(update.$unset || {})) changePath(document, path, undefined, true);
  for (const [path, amount] of Object.entries(update.$inc || {})) {
    assert.equal(path, '__v', 'The Mongo fake only supports increments of the session version');
    document.__v = Number(document.__v || 0) + Number(amount);
  }
  for (const operator of Object.keys(update)) {
    assert.ok(['$set', '$unset', '$inc'].includes(operator), `Unsupported Mongo operator: ${operator}`);
  }
}

async function startHarness(t) {
  const ids = {
    user: new mongoose.Types.ObjectId(),
    teacher: new mongoose.Types.ObjectId(),
    session: new mongoose.Types.ObjectId(),
    circle: new mongoose.Types.ObjectId(),
    students: Array.from({ length: 5 }, () => new mongoose.Types.ObjectId()),
  };
  const teacher = { _id: ids.teacher, user: ids.user, status: 'approved', isVerified: true, hourlyRate: 60 };
  const actor = { _id: ids.user, role: 'teacher', isActive: true, refreshTokenVersion: 0 };
  const token = generateAccessToken({ id: String(ids.user), role: 'teacher' });
  const restored = [];
  let state;
  let server;

  function replace(target, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key);
    restored.push(() => {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else delete target[key];
    });
    Object.defineProperty(target, key, { configurable: true, writable: true, value });
  }

  t.after(async () => {
    state?.releaseReads.resolve();
    state?.releaseWrite.resolve();
    if (server) {
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections?.();
      });
    }
    for (const restore of restored.reverse()) restore();
  });

  async function write(filter, update, source) {
    const current = state;
    const kind = Object.keys(update.$set || {}).some((path) => path === 'attendance' || path.startsWith('attendance.'))
      ? 'attendance'
      : update.$set?.status === 'completed' ? 'completion' : 'other';
    if (current.hold === kind) {
      current.writeReached.resolve();
      await current.releaseWrite.promise;
    }
    const before = clone(current.persisted);
    const matched = matches(current.persisted, filter);
    if (matched) applyUpdate(current.persisted, update);
    current.writes.push({ kind, source, filter: clone(filter), update: clone(update), before, matched });
    return { acknowledged: true, matchedCount: Number(matched), modifiedCount: Number(matched) };
  }

  async function read(filter) {
    const current = state;
    const snapshot = clone(current.persisted);
    current.reads.push({ status: snapshot.status, version: snapshot.__v });
    if (current.reads.length === current.readTarget) current.releaseReads.resolve();
    await current.releaseReads.promise;
    if (!matches(snapshot, filter)) return null;
    const document = Session.hydrate(snapshot);
    document.populate = async () => document;
    document.save = async () => {
      await document.validate();
      const delta = document.$__delta();
      if (delta) {
        const result = await write(delta[0], delta[1], 'save');
        if (!result.matchedCount) throw new mongoose.Error.VersionError(document, document.__v, document.modifiedPaths());
      }
      return document;
    };
    return document;
  }

  replace(mongoose.connection, 'readyState', 1);
  replace(mongoose.connection, 'db', {});
  replace(User, 'findById', (id) => query(String(id) === String(ids.user) ? actor : null));
  replace(Teacher, 'findOne', ({ user } = {}) => query(String(user) === String(ids.user) ? teacher : null));
  replace(Teacher, 'findByIdAndUpdate', async () => teacher);
  replace(Session, 'findById', (id) => read({ _id: id }));
  replace(Session, 'findOne', read);
  replace(Session, 'updateOne', (filter, update) => write(filter, update, 'updateOne'));
  replace(Session, 'countDocuments', async () => state.persisted.status === 'completed' ? 1 : 0);
  replace(Session, 'aggregate', async () => []);
  replace(LiveSession, 'findOne', async () => null);
  replace(finance, 'ensureSessionEarning', async (payload) => { state.effects.earnings.push(clone(payload)); });
  replace(usage, 'settleSubscriptionUsageForSession', async (session) => {
    state.effects.settlements.push({
      status: session.status,
      persistedStatus: state.persisted.status,
      attendance: clone(session.attendance),
    });
    return { processed: true, usages: [] };
  });
  replace(notify, 'notifyUser', async (studentId) => {
    state.effects.notifications.push({ kind: 'student', studentId: String(studentId) });
  });
  replace(notify, 'notifyGuardiansForStudent', async (studentId) => {
    state.effects.notifications.push({ kind: 'guardian', studentId: String(studentId) });
  });
  replace(referrals, 'processReferralFirstSession', async (studentId) => { state.effects.referrals.push(studentId); });

  const routerPath = require.resolve('../routes/sessions');
  const originalRouter = require.cache[routerPath];
  delete require.cache[routerPath];
  restored.push(() => {
    if (originalRouter) require.cache[routerPath] = originalRouter;
    else delete require.cache[routerPath];
  });
  const app = express();
  app.use(express.json());
  app.use('/api/sessions', require(routerPath));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const origin = `http://127.0.0.1:${server.address().port}`;

  function reset({ version = 7, readTarget = 2, hold = null, legacyVersion = false } = {}) {
    const persisted = new Session({
      _id: ids.session,
      teacher: ids.teacher,
      circle: ids.circle,
      type: 'group_circle',
      status: 'accepted',
      scheduledAt: new Date(Date.now() - 60_000),
      duration: 60,
      agreedHourlyRate: 60,
      attendance: ids.students.map((student) => ({ student, status: 'attended' })),
      earnings: { amount: 0, status: 'pending' },
    }).toObject();
    if (legacyVersion) delete persisted.__v;
    else persisted.__v = version;
    state = {
      persisted: clone(persisted), readTarget, hold,
      reads: [], writes: [],
      releaseReads: deferred(), writeReached: deferred(), releaseWrite: deferred(),
      effects: { settlements: [], earnings: [], notifications: [], referrals: [] },
    };
    return state;
  }

  async function request(method, action, studentIndex = 0) {
    const response = await fetch(`${origin}/api/sessions/${ids.session}/${action}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'complete'
        ? { evaluation: { attendance: 5, memorization: 4, tajweed: 4, behavior: 5, commitment: 5 } }
        : { records: [{ studentId: String(ids.students[studentIndex]), status: 'absent' }] }),
      signal: AbortSignal.timeout(5_000),
    });
    const text = await response.text();
    return { status: response.status, body: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  }

  return { reset, request, ids };
}

async function attendanceVersusCompletion(harness, method, attendanceFirst) {
  const state = harness.reset({ hold: attendanceFirst ? 'completion' : 'attendance' });
  const attendance = harness.request(method, 'attendance');
  const completion = harness.request('PUT', 'complete');
  try {
    const first = attendanceFirst ? await attendance : await completion;
    assert.equal(first.status, 200, JSON.stringify(first));
    await state.writeReached.promise;
    const beforeRelease = clone(state.persisted);
    state.releaseWrite.resolve();
    const second = attendanceFirst ? await completion : await attendance;
    assert.equal(second.status, 409, JSON.stringify(second));
    assert.equal(second.body.code, attendanceFirst ? 'SESSION_COMPLETION_IN_PROGRESS' : 'ATTENDANCE_SESSION_CHANGED');
    assert.deepEqual(state.persisted, beforeRelease, 'The stale write must not change persisted data');
    assert.deepEqual(state.reads, Array.from({ length: 2 }, () => ({ status: 'accepted', version: 7 })));
    assert.deepEqual(state.writes.filter((write) => write.source === 'updateOne').map((write) => [write.kind, write.matched]),
      attendanceFirst ? [['attendance', true], ['completion', false]] : [['completion', true], ['attendance', false]]);
    assert.equal(state.persisted.status, attendanceFirst ? 'accepted' : 'completed');
    assert.equal(state.persisted.attendance[0].status, attendanceFirst ? 'absent' : 'attended');
    assert.equal(state.persisted.attendance.slice(1).every((entry) => entry.status === 'attended'), true);
    assert.equal(state.effects.settlements.length, attendanceFirst ? 0 : 1);
    assert.equal(state.effects.earnings.length, attendanceFirst ? 0 : 1);
    assert.equal(state.effects.notifications.length, attendanceFirst ? 0 : harness.ids.students.length * 2);
    assert.equal(state.effects.referrals.length, attendanceFirst ? 0 : harness.ids.students.length);
    if (attendanceFirst) {
      assert.equal(state.persisted.__v, 8);
      assert.equal(state.persisted.earnings.amount, 0);
    } else {
      assert.equal(state.effects.settlements[0].persistedStatus, 'completed');
      assert.equal(state.effects.settlements[0].attendance.every((entry) => entry.status === 'attended'), true);
      assert.equal(state.effects.earnings[0].attendeesCount, harness.ids.students.length);
    }
  } finally {
    state.releaseWrite.resolve();
    state.releaseReads.resolve();
    await Promise.allSettled([attendance, completion]);
  }
}

async function fiveAttendanceWrites(harness, methods, options = {}) {
  const state = harness.reset({ ...options, readTarget: 5 });
  const initialVersion = state.persisted.__v;
  const results = await Promise.all(Array.from({ length: 5 }, (_, index) => (
    harness.request(methods[index % methods.length], 'attendance', index)
  )));
  assert.deepEqual(state.reads.map((read) => read.version), Array(5).fill(initialVersion));
  assert.equal(results.filter((result) => result.status === 200).length, 1, JSON.stringify(results));
  assert.equal(results.filter((result) => result.status === 409).length, 4);
  assert.equal(results.filter((result) => result.body.code === 'ATTENDANCE_SESSION_CHANGED').length, 4);
  assert.equal(state.persisted.status, 'accepted');
  assert.equal(state.persisted.__v, (initialVersion ?? 0) + 1);
  const winnerIndex = results.findIndex((result) => result.status === 200);
  assert.deepEqual(state.persisted.attendance.map((entry) => entry.status),
    Array.from({ length: 5 }, (_, index) => index === winnerIndex ? 'absent' : 'attended'));
  assert.equal(state.writes.filter((write) => write.matched).length, 1);
  assert.equal(state.writes.filter((write) => !write.matched).length, 4);
  assert.equal(state.effects.settlements.length, 0);
  assert.equal(state.effects.earnings.length, 0);
  assert.equal(state.effects.notifications.length, 0);
}

test('actual attendance and completion Express routes serialize status/version races', { timeout: 30_000 }, async (t) => {
  const harness = await startHarness(t);
  await t.test('POST complete is not registered; the real completion endpoint uses PUT', async () => {
    const state = harness.reset({ readTarget: 1 });
    const result = await harness.request('POST', 'complete');
    assert.equal(result.status, 404);
    assert.equal(state.reads.length, 0);
    assert.equal(state.writes.length, 0);
  });
  for (const method of ['PUT', 'PATCH']) {
    await t.test(`${method} attendance wins before the stale completion claim`, async () => {
      await attendanceVersusCompletion(harness, method, true);
    });
    await t.test(`completion claim wins before stale ${method} attendance`, async () => {
      await attendanceVersusCompletion(harness, method, false);
    });
    await t.test(`five ${method} attendance writes from version 7 allow exactly one`, async () => {
      await fiveAttendanceWrites(harness, [method]);
    });
  }
  await t.test('five mixed PUT/PATCH attendance writes share the same version lock', async () => {
    await fiveAttendanceWrites(harness, ['PUT', 'PATCH']);
  });
  await t.test('five mixed attendance writes accept legacy missing __v only once', async () => {
    await fiveAttendanceWrites(harness, ['PUT', 'PATCH'], { legacyVersion: true });
  });
  await t.test('five mixed attendance writes accept explicit __v zero only once', async () => {
    await fiveAttendanceWrites(harness, ['PUT', 'PATCH'], { version: 0 });
  });
});
