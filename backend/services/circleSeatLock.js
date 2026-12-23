'use strict';

/**
 * US-026 — shared circle-seat serialization helpers.
 *
 * A circle seat is a document in `GroupCircle.students`, mirrored on
 * `User.circle` and in upcoming-session attendance. Every code path that can
 * activate, queue, retain or release a seat must take the same circle revision
 * lock (a transaction-scoped `$inc` on `GroupCircle.subscriptionUsageVersion`)
 * before reading the seat state it decides on. Two transactions that touch the
 * same circle then collide on that document and MongoDB aborts/retries one of
 * them with a fresh snapshot, so the decision is always made against committed
 * seat state.
 *
 * The bump is only a serialization write: it rolls back with the transaction
 * when the transaction aborts (for example when a fail-closed audit write
 * fails) and never replaces the caller's own audit ordering.
 */

const mongoose = require('mongoose');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const User = require('../models/User');

// Subscriptions in these states actually occupy a seat in `subscription.circle`
// (mirrors the lists used by placement, circle archival and admin lifecycle).
// `renewal_queued` and `awaiting_placement` may carry a circle reference copied
// from the source subscription but do not own a seat in that circle.
const LIVE_CIRCLE_SEAT_STATUSES = Object.freeze(['placed', 'active', 'paused']);

function isLiveCircleSeatSubscription(subscription) {
  return Boolean(
    subscription
    && subscription.student
    && subscription.circle
    && LIVE_CIRCLE_SEAT_STATUSES.includes(String(subscription.status || ''))
  );
}

function createCircleSeatDatabaseNotReadyError() {
  const error = new Error('Database is not ready for a transactional circle seat operation');
  error.status = 503;
  error.code = 'DATABASE_NOT_READY';
  error.publicMessage = error.message;
  return error;
}

/**
 * Explicit test/stub doubles are the ONLY callers allowed to bypass the
 * connected-database requirement. A production process during a reconnect has
 * the default Mongoose methods, so this returns false and every seat-affecting
 * path fails closed instead of falling through to an unlocked legacy path or
 * buffering a non-transactional query.
 */
function isSeatLockTestDouble() {
  const base = mongoose.Model || {};
  const defaultStartSession = mongoose.Mongoose?.prototype?.startSession;
  if (
    typeof mongoose.startSession === 'function'
    && typeof defaultStartSession === 'function'
    && mongoose.startSession !== defaultStartSession
  ) {
    return true;
  }
  return [GroupCircle, StudentSubscription, User, Session].some((Model) => {
    if (!Model) return false;
    for (const method of ['findOne', 'findById', 'updateOne', 'updateMany']) {
      if (
        typeof Model[method] === 'function'
        && typeof base[method] === 'function'
        && Model[method] !== base[method]
      ) {
        return true;
      }
    }
    return false;
  });
}

/**
 * Fail closed (503) when a real database is not connected. Test/stub doubles
 * without a connection keep the legacy in-memory path.
 */
function assertCircleSeatDatabaseReady() {
  if (mongoose.connection?.readyState === 1) return;
  if (isSeatLockTestDouble()) return;
  throw createCircleSeatDatabaseNotReadyError();
}

/**
 * Serialize seat-ownership decisions for the given circles: bump each circle's
 * existing revision counter, sorted and de-duplicated to keep a stable lock
 * order. Requires a transaction session on a connected database: a live path
 * never silently skips the lock. Only explicit test/stub doubles may bypass
 * the bump when no connection exists.
 */
async function lockCircleRevisions(circleIds, session) {
  const circlesById = new Map();
  for (const circleId of circleIds || []) {
    if (!circleId) continue;
    circlesById.set(String(circleId), circleId);
  }
  if (circlesById.size === 0) return;

  const connected = mongoose.connection?.readyState === 1;
  if (!session) {
    if (connected) {
      const error = new Error('A transaction session is required to lock circle seat revisions');
      error.status = 500;
      error.code = 'SEAT_LOCK_SESSION_REQUIRED';
      throw error;
    }
    assertCircleSeatDatabaseReady();
    return;
  }
  if (!connected) {
    assertCircleSeatDatabaseReady();
    return;
  }

  for (const circleKey of [...circlesById.keys()].sort()) {
    await GroupCircle.updateOne(
      { _id: circlesById.get(circleKey) },
      { $inc: { subscriptionUsageVersion: 1 } },
      { session }
    );
  }
}

/**
 * Lock every live refund target's circle before reading co-tenants. Two
 * concurrent refunds of different live subscriptions for the same
 * student+circle would otherwise both see each other as a live holder and
 * neither would release the seat (write skew). Round-2 behavior is preserved
 * verbatim: sorted circle-id order, live targets only, inside the transaction.
 */
async function lockLiveTargetCircles(targetSubscriptions, session) {
  const circleIds = [];
  for (const subscription of targetSubscriptions || []) {
    if (!isLiveCircleSeatSubscription(subscription)) continue;
    circleIds.push(subscription.circle);
  }
  return lockCircleRevisions(circleIds, session);
}

/**
 * Membership can only be verified against a real session/connection. Unit
 * tests that stub the models without connecting keep the legacy decision.
 */
function canValidateCircleSeat(session) {
  return Boolean(session) && mongoose.connection?.readyState === 1;
}

function readLeanById(Model, id, projection, session) {
  let query = Model.findById(id);
  if (query && typeof query.select === 'function') query = query.select(projection);
  if (session && query && typeof query.session === 'function') query = query.session(session);
  if (query && typeof query.lean === 'function') query = query.lean();
  return query;
}

/**
 * True only when the student actually owns a seat in the circle: the circle
 * still exists and is not completed, its roster lists the student, and
 * `User.circle` points at the same circle. Must be called INSIDE the
 * transaction AFTER the circle revision lock so the reads belong to the
 * serialized attempt; a concurrent refund that revokes the seat either commits
 * before the snapshot (and this returns false) or collides on the circle
 * document and forces a retry.
 */
async function isStudentSeatedInCircle(circleId, studentId, session) {
  if (!circleId || !studentId || !canValidateCircleSeat(session)) return false;

  const [circle, user] = await Promise.all([
    readLeanById(GroupCircle, circleId, 'students status', session),
    readLeanById(User, studentId, 'circle', session),
  ]);
  if (!circle || !user) return false;
  if (String(circle.status || '') === 'completed') return false;
  const onRoster = (circle.students || []).some((id) => String(id) === String(studentId));
  return onRoster && String(user.circle || '') === String(circleId);
}

/**
 * Release the circle-seat projections of a subscription that is giving up its
 * seat (admin cancel / teacher change), using the same ownership rule as a
 * refund: only a subscription that was itself live may release the seat, and
 * only while no other live subscription for the same student+circle remains.
 * When the seat is actually released, paid queued renewals for that
 * student+circle are detached to `awaiting_placement` with no circle (their
 * payment/paidAt entitlement stays intact). Must run INSIDE the transaction
 * AFTER `lockCircleRevisions()` and a fresh read of the subscription state.
 *
 * Returns `{ released, queuedRenewalsDetached }`.
 */
async function releaseCircleSeatForSubscription({
  circleId,
  studentId,
  subscriptionId,
  wasLiveSeatHolder,
  session,
} = {}) {
  if (!circleId || !studentId || !wasLiveSeatHolder || !canValidateCircleSeat(session)) {
    return { released: false, queuedRenewalsDetached: 0 };
  }

  let holderQuery = StudentSubscription.find({
    _id: { $ne: subscriptionId },
    student: studentId,
    circle: circleId,
    status: { $in: LIVE_CIRCLE_SEAT_STATUSES },
  });
  if (holderQuery && typeof holderQuery.select === 'function') holderQuery = holderQuery.select('_id');
  if (holderQuery && typeof holderQuery.session === 'function') holderQuery = holderQuery.session(session);
  const otherHolders = await holderQuery;
  if (Array.isArray(otherHolders) && otherHolders.length > 0) {
    return { released: false, queuedRenewalsDetached: 0 };
  }

  const now = new Date();
  await Promise.all([
    GroupCircle.updateOne({ _id: circleId }, { $pull: { students: studentId } }, { session }),
    User.updateOne({ _id: studentId, circle: circleId }, { $unset: { circle: 1 } }, { session }),
    Session.updateMany(
      { circle: circleId, status: { $in: ['pending', 'accepted'] }, scheduledAt: { $gt: now } },
      { $pull: { attendance: { student: studentId } } },
      { session }
    ),
  ]);

  const detached = await StudentSubscription.updateMany(
    {
      _id: { $ne: subscriptionId },
      student: studentId,
      circle: circleId,
      status: 'renewal_queued',
    },
    { $set: { status: 'awaiting_placement', circle: null } },
    { session }
  );

  return {
    released: true,
    queuedRenewalsDetached: Number(detached?.modifiedCount || 0),
  };
}

module.exports = {
  LIVE_CIRCLE_SEAT_STATUSES,
  isLiveCircleSeatSubscription,
  lockCircleRevisions,
  lockLiveTargetCircles,
  canValidateCircleSeat,
  isStudentSeatedInCircle,
  releaseCircleSeatForSubscription,
  isSeatLockTestDouble,
  assertCircleSeatDatabaseReady,
};
