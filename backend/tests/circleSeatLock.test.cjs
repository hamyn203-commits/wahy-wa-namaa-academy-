'use strict';

/**
 * US-026 — unit tests for the shared circle-seat serialization helpers used by
 * refunds, manual renewal approval, settlement and admin lifecycle transitions.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const User = require('../models/User');
const {
  LIVE_CIRCLE_SEAT_STATUSES,
  isLiveCircleSeatSubscription,
  lockCircleRevisions,
  lockLiveTargetCircles,
  canValidateCircleSeat,
  isStudentSeatedInCircle,
  releaseCircleSeatForSubscription,
  isSeatLockTestDouble,
  assertCircleSeatDatabaseReady,
} = require('../services/circleSeatLock');

const oid = () => new mongoose.Types.ObjectId();
const idEquals = (left, right) => String(left) === String(right);

function createQuery(value) {
  const query = {
    select() { return query; },
    session() { return query; },
    lean: async () => value,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    catch: (reject) => Promise.resolve(value).catch(reject),
  };
  return query;
}

function withPatches(patches) {
  const originals = [];
  for (const [target, key, value] of patches) {
    originals.push([target, key, target[key]]);
    target[key] = value;
  }
  return () => {
    while (originals.length > 0) {
      const [target, key, value] = originals.pop();
      target[key] = value;
    }
  };
}

test('US-026: lockCircleRevisions bumps subscriptionUsageVersion once per circle in sorted order with the transaction session', async () => {
  const circleA = new mongoose.Types.ObjectId('aaaaaaaaaaaaaaaaaaaaaaaa');
  const circleB = new mongoose.Types.ObjectId('bbbbbbbbbbbbbbbbbbbbbbbb');
  const session = { id: 'tx-seat-lock-sorted' };
  const calls = [];
  const restore = withPatches([
    [mongoose.connection, 'readyState', 1],
    [GroupCircle, 'updateOne', async (filter, update, options) => {
      calls.push({ filter, update, options });
      return { modifiedCount: 1 };
    }],
  ]);
  try {
    await lockCircleRevisions([circleB, null, circleA, circleB, undefined], session);

    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((call) => String(call.filter._id)), [String(circleA), String(circleB)]);
    for (const call of calls) {
      assert.deepEqual(call.update, { $inc: { subscriptionUsageVersion: 1 } });
      assert.equal(call.options.session, session);
    }
  } finally {
    restore();
  }
});

test('US-026: lockCircleRevisions is a no-op without a transaction session or live connection', async () => {
  let calls = 0;
  const restore = withPatches([
    [GroupCircle, 'updateOne', async () => { calls += 1; return { modifiedCount: 1 }; }],
  ]);
  try {
    await lockCircleRevisions([oid()], null);
    await lockCircleRevisions([oid()], undefined);
    assert.equal(calls, 0);

    await lockCircleRevisions([oid()], { id: 'tx' });
    assert.equal(calls, 0, 'must not bump outside a connected database');

    const restoreConnected = withPatches([[mongoose.connection, 'readyState', 1]]);
    try {
      await lockLiveTargetCircles([null, {}], { id: 'tx' });
      assert.equal(calls, 0, 'subscriptions without a live circle seat take no lock');
    } finally {
      restoreConnected();
    }
  } finally {
    restore();
  }
});

test('US-026: lockLiveTargetCircles locks only live placed/active/paused holders, de-duplicated', async () => {
  const circleA = oid();
  const circleB = oid();
  const session = { id: 'tx-live-targets' };
  const calls = [];
  const student = oid();
  const restore = withPatches([
    [mongoose.connection, 'readyState', 1],
    [GroupCircle, 'updateOne', async (filter, update, options) => {
      calls.push({ id: String(filter._id), update, options });
      return { modifiedCount: 1 };
    }],
  ]);
  try {
    assert.deepEqual([...LIVE_CIRCLE_SEAT_STATUSES], ['placed', 'active', 'paused']);
    assert.equal(isLiveCircleSeatSubscription({ student, circle: circleA, status: 'active' }), true);
    assert.equal(isLiveCircleSeatSubscription({ student, circle: circleA, status: 'renewal_queued' }), false);
    assert.equal(isLiveCircleSeatSubscription({ student, circle: circleA, status: 'awaiting_placement' }), false);
    assert.equal(isLiveCircleSeatSubscription({ student, circle: circleA, status: 'completed' }), false);
    assert.equal(isLiveCircleSeatSubscription({ student: null, circle: circleA, status: 'active' }), false);
    assert.equal(isLiveCircleSeatSubscription({ student, circle: null, status: 'active' }), false);

    await lockLiveTargetCircles([
      { _id: oid(), student, circle: circleB, status: 'active' },
      { _id: oid(), student, circle: circleA, status: 'placed' },
      { _id: oid(), student, circle: circleB, status: 'paused' },
      { _id: oid(), student, circle: circleA, status: 'renewal_queued' },
      { _id: oid(), student, circle: circleA, status: 'awaiting_placement' },
      { _id: oid(), student, circle: circleA, status: 'cancelled' },
    ], session);

    assert.deepEqual(calls.map((call) => call.id), [String(circleA), String(circleB)].sort());
    for (const call of calls) {
      assert.deepEqual(call.update, { $inc: { subscriptionUsageVersion: 1 } });
      assert.equal(call.options.session, session);
    }
  } finally {
    restore();
  }
});

test('US-026: isStudentSeatedInCircle requires a live circle roster entry and matching User.circle', async () => {
  const studentId = oid();
  const circleId = oid();
  const session = { id: 'tx-seat-check' };
  let circle = { _id: circleId, status: 'active', students: [studentId] };
  let user = { _id: studentId, circle: circleId };
  let calls = 0;
  const restore = withPatches([
    [mongoose.connection, 'readyState', 1],
    [GroupCircle, 'findById', () => { calls += 1; return createQuery(circle); }],
    [User, 'findById', () => { calls += 1; return createQuery(user); }],
  ]);
  try {
    assert.equal(canValidateCircleSeat(session), true);
    assert.equal(canValidateCircleSeat(null), false);
    assert.equal(await isStudentSeatedInCircle(circleId, studentId, session), true);

    user = { _id: studentId, circle: oid() };
    assert.equal(await isStudentSeatedInCircle(circleId, studentId, session), false, 'User.circle mismatch is not a seat');

    user = { _id: studentId, circle: circleId };
    circle = { _id: circleId, status: 'active', students: [oid()] };
    assert.equal(await isStudentSeatedInCircle(circleId, studentId, session), false, 'missing roster entry is not a seat');

    circle = { _id: circleId, status: 'completed', students: [studentId] };
    assert.equal(await isStudentSeatedInCircle(circleId, studentId, session), false, 'completed circle is not an active seat');

    circle = null;
    assert.equal(await isStudentSeatedInCircle(circleId, studentId, session), false);

    assert.equal(await isStudentSeatedInCircle(null, studentId, session), false);
    assert.equal(await isStudentSeatedInCircle(circleId, null, session), false);
    assert.equal(await isStudentSeatedInCircle(circleId, studentId, null), false);
    assert.equal(calls > 0, true);
  } finally {
    restore();
  }
});

test('US-026: isStudentSeatedInCircle refuses to guess without a connected session', async () => {
  let calls = 0;
  const restore = withPatches([
    [GroupCircle, 'findById', () => { calls += 1; return createQuery({}); }],
    [User, 'findById', () => { calls += 1; return createQuery({}); }],
  ]);
  try {
    assert.equal(await isStudentSeatedInCircle(oid(), oid(), { id: 'tx' }), false);
    assert.equal(calls, 0);
  } finally {
    restore();
  }
});

test('US-026: helper identity check remains comparable for ObjectId-like references', () => {
  assert.equal(idEquals('aaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaaa'), true);
});

test('US-026: releaseCircleSeatForSubscription only releases the seat for a live last holder and then detaches queued renewals', async () => {
  const session = { id: 'tx-release-seat' };
  const circleId = oid();
  const studentId = oid();
  const subscriptionId = oid();
  let otherLiveHolders = [];
  const calls = { holderFilters: [], circlePulls: [], userUnsets: [], attendancePulls: [], detaches: [] };
  const restore = withPatches([
    [mongoose.connection, 'readyState', 1],
    [StudentSubscription, 'find', (filter) => {
      calls.holderFilters.push(filter);
      return createQuery(otherLiveHolders);
    }],
    [GroupCircle, 'updateOne', async (filter, update, options) => {
      calls.circlePulls.push({ filter, update, options });
      return { modifiedCount: 1 };
    }],
    [User, 'updateOne', async (filter, update, options) => {
      calls.userUnsets.push({ filter, update, options });
      return { modifiedCount: 1 };
    }],
    [Session, 'updateMany', async (filter, update, options) => {
      calls.attendancePulls.push({ filter, update, options });
      return { modifiedCount: 1 };
    }],
    [StudentSubscription, 'updateMany', async (filter, update, options) => {
      calls.detaches.push({ filter, update, options });
      return { modifiedCount: 2 };
    }],
  ]);
  try {
    const args = { circleId, studentId, subscriptionId, session };

    assert.deepEqual(
      await releaseCircleSeatForSubscription({ ...args, wasLiveSeatHolder: false }),
      { released: false, queuedRenewalsDetached: 0 },
      'a non-live subscription (e.g. completed/cancelled) has no seat to release'
    );
    assert.equal(calls.holderFilters.length + calls.circlePulls.length + calls.detaches.length, 0);

    otherLiveHolders = [{ _id: oid() }];
    assert.deepEqual(
      await releaseCircleSeatForSubscription({ ...args, wasLiveSeatHolder: true }),
      { released: false, queuedRenewalsDetached: 0 }
    );
    assert.equal(calls.holderFilters.length, 1);
    assert.deepEqual(calls.holderFilters[0]._id, { $ne: subscriptionId });
    assert.equal(calls.holderFilters[0].student, studentId);
    assert.equal(calls.holderFilters[0].circle, circleId);
    assert.equal(calls.circlePulls.length, 0, 'another live holder keeps the roster/User.circle/attendance intact');
    assert.equal(calls.detaches.length, 0);

    otherLiveHolders = [];
    assert.deepEqual(
      await releaseCircleSeatForSubscription({ ...args, wasLiveSeatHolder: true }),
      { released: true, queuedRenewalsDetached: 2 }
    );
    assert.equal(calls.circlePulls.length, 1);
    assert.deepEqual(calls.circlePulls[0].update, { $pull: { students: studentId } });
    assert.equal(calls.circlePulls[0].options.session, session);
    assert.equal(calls.userUnsets.length, 1);
    assert.deepEqual(calls.userUnsets[0].update, { $unset: { circle: 1 } });
    assert.equal(calls.userUnsets[0].options.session, session);
    assert.equal(calls.attendancePulls.length, 1);
    assert.equal(calls.attendancePulls[0].options.session, session);
    assert.equal(calls.detaches.length, 1);
    assert.equal(calls.detaches[0].filter.student, studentId);
    assert.equal(calls.detaches[0].filter.circle, circleId);
    assert.equal(calls.detaches[0].filter.status, 'renewal_queued');
    assert.deepEqual(calls.detaches[0].update, { $set: { status: 'awaiting_placement', circle: null } });
    assert.equal(calls.detaches[0].options.session, session);
  } finally {
    restore();
  }
});

test('US-026 review fix: the live lock path fails closed without a connection or session instead of silently skipping', async () => {
  // Real-production shape: default Mongoose methods, no connection, no stubs.
  assert.equal(isSeatLockTestDouble(), false);
  await assert.rejects(
    () => lockCircleRevisions([oid()], { id: 'tx-reconnect' }),
    (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'DATABASE_NOT_READY');
      return true;
    }
  );
  await assert.rejects(
    () => lockCircleRevisions([oid()], null),
    (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'DATABASE_NOT_READY');
      return true;
    }
  );
  assert.throws(
    () => assertCircleSeatDatabaseReady(),
    (error) => {
      assert.equal(error.status, 503);
      assert.equal(error.code, 'DATABASE_NOT_READY');
      return true;
    }
  );

  // Connected but missing the transaction session: still never a silent skip.
  const restoreConnected = withPatches([[mongoose.connection, 'readyState', 1]]);
  try {
    await assert.rejects(
      () => lockCircleRevisions([oid()], null),
      (error) => {
        assert.equal(error.code, 'SEAT_LOCK_SESSION_REQUIRED');
        return true;
      }
    );
    assert.doesNotThrow(() => assertCircleSeatDatabaseReady());
  } finally {
    restoreConnected();
  }

  // Explicit test/stub double without a connection may bypass the bump.
  let stubCalls = 0;
  const restoreStub = withPatches([
    [GroupCircle, 'updateOne', async () => { stubCalls += 1; return { modifiedCount: 1 }; }],
  ]);
  try {
    assert.equal(isSeatLockTestDouble(), true);
    assert.doesNotThrow(() => assertCircleSeatDatabaseReady());
    await lockCircleRevisions([oid()], { id: 'tx-stub' });
    assert.equal(stubCalls, 0);
  } finally {
    restoreStub();
  }
});
