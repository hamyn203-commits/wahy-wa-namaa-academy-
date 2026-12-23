'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const sessionsRouter = require('../routes/sessions');
const Teacher = require('../models/Teacher');
const TeacherLedger = require('../models/TeacherLedger');
const Payment = require('../models/Payment');
const PaymentWebhookEvent = require('../models/PaymentWebhookEvent');
const Enrollment = require('../models/Enrollment');
const Progress = require('../models/Progress');
const Course = require('../models/Course');
const Certificate = require('../models/Certificate');
const {
  resolvePayoutIdempotencyKey,
  normalizePayoutIdempotencyKey,
  requestTeacherPayout,
} = require('../services/teacherFinance');
const {
  applyPaymobTransaction,
  processPaymobWebhook,
} = require('../services/paymentSettlement');

const oid = () => new mongoose.Types.ObjectId();

function queryOf(value) {
  const query = Promise.resolve(value);
  query.select = () => query;
  query.session = () => query;
  query.lean = () => query;
  query.populate = () => query;
  return query;
}

test('regular booking duplicate-slot mapping is a stable clean 409 SLOT_ALREADY_BOOKED', () => {
  assert.equal(sessionsRouter.SLOT_ALREADY_BOOKED_CODE, 'SLOT_ALREADY_BOOKED');

  const mappedRaceLoser = sessionsRouter.mapRegularBookingDuplicateError({
    code: 11000,
    keyPattern: { teacher: 1, scheduledAt: 1 },
    keyValue: { teacher: String(oid()), scheduledAt: new Date() },
    message: 'E11000 duplicate key error collection: test.sessions index: teacher_1_scheduledAt_1',
  });
  assert.equal(mappedRaceLoser.status, 409);
  assert.equal(mappedRaceLoser.body.code, 'SLOT_ALREADY_BOOKED');
  assert.equal(/11000|E11000|duplicate key/i.test(JSON.stringify(mappedRaceLoser.body)), false);

  const mappedPrecheck = sessionsRouter.mapRegularBookingSlotFailure({
    ok: false,
    status: 409,
    code: 'TEACHER_SLOT_CONFLICT',
    conflictKind: 'same_slot',
    error: 'generic overlap error',
  });
  assert.equal(mappedPrecheck.status, 409);
  assert.equal(mappedPrecheck.body.code, 'SLOT_ALREADY_BOOKED');
  assert.equal(mappedPrecheck.body.code, mappedRaceLoser.body.code);

  const overlap = sessionsRouter.mapRegularBookingSlotFailure({
    ok: false,
    status: 409,
    code: 'TEACHER_SLOT_CONFLICT',
    conflictKind: 'overlap',
    error: 'overlap message',
  });
  assert.equal(overlap.status, 409);
  assert.equal(overlap.body.code, 'TEACHER_SLOT_CONFLICT');

  const studentActive = sessionsRouter.mapRegularBookingDuplicateError({
    code: 11000,
    keyPattern: { student: 1, teacher: 1, type: 1 },
  });
  assert.equal(studentActive.status, 409);
  assert.equal(studentActive.body.code, 'REGULAR_SESSION_ALREADY_ACTIVE');

  const unknownDuplicate = sessionsRouter.mapRegularBookingDuplicateError({
    code: 11000,
    message: 'E11000 duplicate key error collection: private.index',
  });
  assert.equal(unknownDuplicate.status, 409);
  assert.equal(unknownDuplicate.body.code, 'BOOKING_CONFLICT');
  assert.equal(/11000|E11000|private\.index/i.test(JSON.stringify(unknownDuplicate.body)), false);
  assert.equal(sessionsRouter.mapRegularBookingDuplicateError({ code: 42 }), null);
});

test('already-settled and already-refunded Paymob events are no-ops and never revive enrollment', async () => {
  const originals = {
    enrollmentFindOne: Enrollment.findOne,
    enrollmentCreate: Enrollment.create,
    progressUpdateOne: Progress.updateOne,
    courseUpdateOne: Course.updateOne,
    certificateUpdateMany: Certificate.updateMany,
  };
  let enrollmentLookups = 0;
  let paymentSaves = 0;
  try {
    Enrollment.findOne = () => {
      enrollmentLookups += 1;
      return queryOf(null);
    };
    Enrollment.create = async (docs) => docs;
    Progress.updateOne = async () => ({ modifiedCount: 1 });
    Course.updateOne = async () => ({ modifiedCount: 1 });
    Certificate.updateMany = async () => ({ modifiedCount: 1 });

    const settledPayment = {
      _id: oid(),
      status: 'succeeded',
      amountMinor: 12500,
      currency: 'EGP',
      student: oid(),
      course: oid(),
      async save() {
        paymentSaves += 1;
        return this;
      },
    };
    const settledReplay = await applyPaymobTransaction({
      payment: settledPayment,
      classification: 'succeeded',
      transactionId: 'tx-distinct-second',
      amountMinor: 12500,
      session: null,
    });
    assert.equal(settledReplay.changed, false);
    assert.equal(settledReplay.enrollmentCreated, false);
    assert.equal(settledReplay.reason, 'ALREADY_SETTLED');
    assert.equal(paymentSaves, 0);
    assert.equal(enrollmentLookups, 0, 'already-settled replay must not touch enrollment');
    assert.equal(settledPayment.providerTransactionId, undefined);

    const refundedPayment = {
      _id: oid(),
      status: 'refunded',
      amountMinor: 12500,
      refundedAmountMinor: 12500,
      currency: 'EGP',
      student: oid(),
      course: oid(),
      async save() {
        paymentSaves += 1;
        return this;
      },
    };
    const lateSucceeded = await applyPaymobTransaction({
      payment: refundedPayment,
      classification: 'succeeded',
      transactionId: 'tx-late-after-refund',
      amountMinor: 12500,
      session: null,
    });
    assert.equal(lateSucceeded.changed, false);
    assert.equal(lateSucceeded.enrollmentCreated, false);
    assert.equal(lateSucceeded.reason, 'ALREADY_REFUNDED');
    assert.equal(paymentSaves, 0);
    assert.equal(enrollmentLookups, 0, 'late succeeded event after refund must not reactivate enrollment');
    assert.equal(refundedPayment.status, 'refunded');

    const refundReplay = await applyPaymobTransaction({
      payment: refundedPayment,
      classification: 'refunded',
      transactionId: 'tx-second-refund',
      amountMinor: 12500,
      session: null,
    });
    assert.equal(refundReplay.changed, false);
    assert.equal(refundReplay.reason, 'ALREADY_REFUNDED');
    assert.equal(enrollmentLookups, 0);
    assert.equal(paymentSaves, 0);
  } finally {
    Enrollment.findOne = originals.enrollmentFindOne;
    Enrollment.create = originals.enrollmentCreate;
    Progress.updateOne = originals.progressUpdateOne;
    Course.updateOne = originals.courseUpdateOne;
    Certificate.updateMany = originals.certificateUpdateMany;
  }
});

test('Paymob full refund changes state once and a distinct refund replay is a no-op', async () => {
  const originals = {
    enrollmentFindOne: Enrollment.findOne,
    courseUpdateOne: Course.updateOne,
    certificateUpdateMany: Certificate.updateMany,
  };
  let courseDecrements = 0;
  let certRevokes = 0;
  try {
    const enrollment = {
      status: 'active',
      payment: { status: 'completed' },
      async save() { return this; },
    };
    Enrollment.findOne = () => queryOf(enrollment);
    Course.updateOne = async () => {
      courseDecrements += 1;
      return { modifiedCount: 1 };
    };
    Certificate.updateMany = async () => {
      certRevokes += 1;
      return { modifiedCount: 1 };
    };

    const payment = {
      _id: oid(),
      status: 'succeeded',
      amountMinor: 10000,
      refundedAmountMinor: 0,
      currency: 'EGP',
      student: oid(),
      course: oid(),
      async save() { return this; },
    };
    const firstRefund = await applyPaymobTransaction({
      payment,
      classification: 'refunded',
      transactionId: 'tx-refund-first',
      amountMinor: 10000,
      session: null,
    });
    assert.equal(firstRefund.changed, true);
    assert.equal(payment.status, 'refunded');
    assert.equal(payment.refundedAmountMinor, 10000);
    assert.equal(enrollment.status, 'cancelled');
    assert.equal(courseDecrements, 1);
    assert.equal(certRevokes, 1);

    const replay = await applyPaymobTransaction({
      payment,
      classification: 'refunded',
      transactionId: 'tx-refund-second',
      amountMinor: 10000,
      session: null,
    });
    assert.equal(replay.changed, false);
    assert.equal(replay.reason, 'ALREADY_REFUNDED');
    assert.equal(courseDecrements, 1);
    assert.equal(certRevokes, 1);
    assert.equal(payment.refundedAmountMinor, 10000);
  } finally {
    Enrollment.findOne = originals.enrollmentFindOne;
    Course.updateOne = originals.courseUpdateOne;
    Certificate.updateMany = originals.certificateUpdateMany;
  }
});

test('Paymob webhook records no-op replay coherently and keeps duplicate-event semantics', async () => {
  const originals = {
    startSession: mongoose.startSession,
    paymentFindOne: Payment.findOne,
    eventSave: PaymentWebhookEvent.prototype.save,
    enrollmentFindOne: Enrollment.findOne,
    enrollmentCreate: Enrollment.create,
    progressUpdateOne: Progress.updateOne,
    courseUpdateOne: Course.updateOne,
    certificateUpdateMany: Certificate.updateMany,
  };
  const payloadHash = 'a'.repeat(64);
  const savedEvents = [];
  let paymentSaves = 0;
  try {
    mongoose.startSession = async () => ({
      async withTransaction(work) { return work(); },
      async endSession() {},
    });
    PaymentWebhookEvent.prototype.save = async function saveEvent() {
      savedEvents.push({
        eventId: this.eventId,
        status: this.status,
        failureCode: this.failureCode,
        processedAt: this.processedAt,
        payment: this.payment,
        document: this,
      });
      return this;
    };
    Enrollment.findOne = () => queryOf(null);
    Enrollment.create = async (docs) => docs;
    Progress.updateOne = async () => ({ modifiedCount: 1 });
    Course.updateOne = async () => ({ modifiedCount: 1 });
    Certificate.updateMany = async () => ({ modifiedCount: 1 });

    const settledPayment = {
      _id: oid(),
      status: 'succeeded',
      amountMinor: 12500,
      currency: 'EGP',
      providerOrderId: 'order-settled',
      student: oid(),
      course: oid(),
      async save() {
        paymentSaves += 1;
        return this;
      },
    };
    Payment.findOne = () => queryOf(settledPayment);

    const noopResult = await processPaymobWebhook({
      eventId: 'tx-distinct-succeeded-2',
      eventType: 'TRANSACTION',
      payloadHash,
      merchantReference: String(settledPayment._id),
      providerOrderId: 'order-settled',
      amountMinor: 12500,
      currency: 'EGP',
      classification: 'succeeded',
      transactionId: 'tx-distinct-succeeded-2',
    });
    assert.equal(noopResult.accepted, true);
    assert.equal(noopResult.processed, false);
    assert.equal(noopResult.noop, true);
    assert.equal(noopResult.reason, 'ALREADY_SETTLED');
    assert.equal(noopResult.enrollmentCreated, false);
    assert.equal(noopResult.paymentStatus, 'succeeded');
    assert.equal(paymentSaves, 0);
    assert.equal(savedEvents.length, 2, 'webhook event insert + final status update');
    assert.equal(savedEvents[0].status, 'received');
    const finalNoopEvent = savedEvents[savedEvents.length - 1];
    assert.equal(finalNoopEvent.status, 'ignored');
    assert.equal(finalNoopEvent.failureCode, 'ALREADY_SETTLED');
    assert.ok(finalNoopEvent.processedAt instanceof Date);
    assert.equal(String(finalNoopEvent.payment), String(settledPayment._id));
    assert.equal(finalNoopEvent.document.validateSync(), undefined);

    const createdPayment = {
      _id: oid(),
      status: 'created',
      amountMinor: 12500,
      currency: 'EGP',
      providerOrderId: 'order-first',
      student: oid(),
      course: oid(),
      async save() {
        paymentSaves += 1;
        return this;
      },
    };
    Payment.findOne = () => queryOf(createdPayment);
    savedEvents.length = 0;
    const firstResult = await processPaymobWebhook({
      eventId: 'tx-first-settlement',
      eventType: 'TRANSACTION',
      payloadHash,
      merchantReference: String(createdPayment._id),
      providerOrderId: 'order-first',
      amountMinor: 12500,
      currency: 'EGP',
      classification: 'succeeded',
      transactionId: 'tx-first-settlement',
    });
    assert.equal(firstResult.accepted, true);
    assert.equal(firstResult.processed, true);
    assert.equal(firstResult.noop, false);
    assert.equal(firstResult.enrollmentCreated, true);
    assert.equal(createdPayment.status, 'succeeded');
    assert.equal(paymentSaves, 1);
    assert.equal(savedEvents.length, 2);
    const finalProcessedEvent = savedEvents[savedEvents.length - 1];
    assert.equal(finalProcessedEvent.status, 'processed');
    assert.equal(finalProcessedEvent.failureCode, undefined);
    assert.equal(finalProcessedEvent.document.validateSync(), undefined);

    PaymentWebhookEvent.prototype.save = async function duplicateEvent() {
      const error = new Error('E11000 duplicate event');
      error.code = 11000;
      throw error;
    };
    const duplicateResult = await processPaymobWebhook({
      eventId: 'tx-first-settlement',
      eventType: 'TRANSACTION',
      payloadHash,
      merchantReference: String(createdPayment._id),
      providerOrderId: 'order-first',
      amountMinor: 12500,
      currency: 'EGP',
      classification: 'succeeded',
      transactionId: 'tx-first-settlement',
    });
    assert.deepEqual(duplicateResult, { accepted: true, processed: false, duplicate: true });
  } finally {
    mongoose.startSession = originals.startSession;
    Payment.findOne = originals.paymentFindOne;
    PaymentWebhookEvent.prototype.save = originals.eventSave;
    Enrollment.findOne = originals.enrollmentFindOne;
    Enrollment.create = originals.enrollmentCreate;
    Progress.updateOne = originals.progressUpdateOne;
    Course.updateOne = originals.courseUpdateOne;
    Certificate.updateMany = originals.certificateUpdateMany;
  }
});

test('payout idempotency key accepts Idempotency-Key header or idempotencyKey body with strict validation', () => {
  assert.equal(
    resolvePayoutIdempotencyKey({ headers: { 'idempotency-key': '  payout-key-0001  ' }, body: {} }),
    'payout-key-0001'
  );
  assert.equal(
    resolvePayoutIdempotencyKey({ headers: {}, body: { idempotencyKey: 'payout.key_01:abc-DEF' } }),
    'payout.key_01:abc-DEF'
  );
  assert.equal(
    resolvePayoutIdempotencyKey({
      headers: { 'Idempotency-Key': 'payout-key-0003' },
      body: { idempotencyKey: 'payout-key-0003' },
    }),
    'payout-key-0003'
  );
  assert.equal(resolvePayoutIdempotencyKey({ headers: {}, body: {} }), undefined);
  assert.equal(resolvePayoutIdempotencyKey({ headers: { 'idempotency-key': '   ' }, body: {} }), undefined);
  assert.equal(normalizePayoutIdempotencyKey(undefined), undefined);
  assert.equal(normalizePayoutIdempotencyKey('payout-key-0004'), 'payout-key-0004');

  for (const badKey of ['short', 'a'.repeat(129), 'bad key with spaces', 'key/slash/value', '<script>alert(1)</script>']) {
    assert.throws(
      () => resolvePayoutIdempotencyKey({ headers: { 'idempotency-key': badKey }, body: {} }),
      (error) => error.status === 400 && error.code === 'INVALID_IDEMPOTENCY_KEY' && !String(error.publicMessage).includes(badKey),
      `expected invalid idempotency key rejection for ${JSON.stringify(badKey)}`
    );
  }
  assert.throws(
    () => resolvePayoutIdempotencyKey({ headers: {}, body: { idempotencyKey: 12345678 } }),
    (error) => error.status === 400 && error.code === 'INVALID_IDEMPOTENCY_KEY'
  );
  assert.throws(
    () => resolvePayoutIdempotencyKey({
      headers: { 'idempotency-key': 'payout-key-aaaa' },
      body: { idempotencyKey: 'payout-key-bbbb' },
    }),
    (error) => error.status === 400 && error.code === 'IDEMPOTENCY_KEY_MISMATCH'
  );
});

test('TeacherLedger adds a partial unique teacher-scoped payout idempotency index and field validation', () => {
  const indexes = TeacherLedger.schema.indexes();
  const payoutIdempotencyIndex = indexes.find(
    ([fields]) => fields.teacher === 1 && fields.payoutIdempotencyKey === 1
  );
  assert.ok(payoutIdempotencyIndex, 'payout idempotency index must be declared');
  const [fields, options] = payoutIdempotencyIndex;
  assert.equal(fields.teacher, 1);
  assert.equal(fields.payoutIdempotencyKey, 1);
  assert.equal(options.unique, true);
  assert.equal(options.name, 'teacher_payout_idempotency_unique');
  assert.equal(options.partialFilterExpression.type, 'payout');
  assert.deepEqual(options.partialFilterExpression.payoutIdempotencyKey, { $type: 'string' });

  const existingOpenPayoutIndex = indexes.find(
    ([indexFields]) => indexFields.teacher === 1 && indexFields.currency === 1 && indexFields.type === 1
  );
  assert.ok(existingOpenPayoutIndex?.[1]?.unique, 'existing single-open-payout unique index must remain');
  const existingSparseKeyIndex = indexes.find(([indexFields]) => Object.keys(indexFields).length === 1 && indexFields.idempotencyKey === 1);
  assert.equal(existingSparseKeyIndex?.[1]?.unique, true);
  assert.equal(existingSparseKeyIndex?.[1]?.sparse, true);

  const base = {
    teacher: oid(),
    type: 'payout',
    amount: 200,
    currency: 'EGP',
    status: 'completed',
    payoutMethod: 'instapay',
    payoutDetails: { ipaAddress: 'unit@example.test' },
  };
  assert.equal(new TeacherLedger({ ...base, payoutIdempotencyKey: 'payout-key-ok' }).validateSync(), undefined);
  assert.equal(new TeacherLedger(base).validateSync(), undefined);
  assert.ok(new TeacherLedger({ ...base, payoutIdempotencyKey: 'short' }).validateSync()?.errors?.payoutIdempotencyKey);
  assert.ok(new TeacherLedger({ ...base, payoutIdempotencyKey: 'bad key with spaces' }).validateSync()?.errors?.payoutIdempotencyKey);
  assert.ok(new TeacherLedger({ ...base, payoutIdempotencyKey: 'a'.repeat(129) }).validateSync()?.errors?.payoutIdempotencyKey);
});

function installPayoutHarness({ earnings = 500 } = {}) {
  const teacherId = oid();
  const store = [{
    _id: oid(),
    teacher: teacherId,
    type: 'session_earning',
    amount: earnings,
    currency: 'EGP',
    status: 'completed',
    createdAt: new Date(),
  }];
  const teacherDoc = {
    _id: teacherId,
    earnings: { totalEarned: 0, pendingEarnings: 0, withdrawnEarnings: 0, ledgerMigratedAt: new Date() },
  };
  const originals = {
    teacherFindById: Teacher.findById,
    teacherUpdateOne: Teacher.updateOne,
    ledgerFindOne: TeacherLedger.findOne,
    ledgerFind: TeacherLedger.find,
    ledgerCreate: TeacherLedger.create,
    ledgerExists: TeacherLedger.exists,
  };
  const matches = (entry, filter = {}) => Object.entries(filter).every(([key, expected]) => {
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if (expected.$in) return expected.$in.includes(entry[key]);
      if (expected.$regex) return new RegExp(expected.$regex).test(String(entry[key] || ''));
      return true;
    }
    return String(entry[key]) === String(expected);
  });

  Teacher.findById = () => queryOf(teacherDoc);
  Teacher.updateOne = async () => ({ modifiedCount: 1 });
  TeacherLedger.exists = async () => store.length > 0;
  TeacherLedger.findOne = (filter = {}) => queryOf(store.find((entry) => matches(entry, filter)) || null);
  TeacherLedger.find = (filter = {}) => queryOf(
    store.filter((entry) => matches(entry, filter)).map((entry) => ({ ...entry }))
  );
  TeacherLedger.create = async (docs) => {
    const list = Array.isArray(docs) ? docs : [docs];
    const created = list.map((doc) => {
      const entry = { _id: oid(), createdAt: new Date(), ...doc };
      if (
        entry.type === 'payout'
        && ['pending', 'processing'].includes(entry.status)
        && store.some((existing) => (
          existing.type === 'payout'
          && String(existing.teacher) === String(entry.teacher)
          && existing.currency === entry.currency
          && ['pending', 'processing'].includes(existing.status)
        ))
      ) {
        const error = new Error('E11000 duplicate key error: teacher_1_currency_1_type_1');
        error.code = 11000;
        error.keyPattern = { teacher: 1, currency: 1, type: 1 };
        throw error;
      }
      if (
        entry.type === 'payout'
        && typeof entry.payoutIdempotencyKey === 'string'
        && store.some((existing) => (
          existing.type === 'payout'
          && String(existing.teacher) === String(entry.teacher)
          && existing.payoutIdempotencyKey === entry.payoutIdempotencyKey
        ))
      ) {
        const error = new Error('E11000 duplicate key error: teacher_1_payoutIdempotencyKey_1');
        error.code = 11000;
        error.keyPattern = { teacher: 1, payoutIdempotencyKey: 1 };
        throw error;
      }
      store.push(entry);
      return entry;
    });
    return Array.isArray(docs) ? created : created[0];
  };

  return {
    teacherId,
    store,
    payouts: () => store.filter((entry) => entry.type === 'payout'),
    restore() {
      Teacher.findById = originals.teacherFindById;
      Teacher.updateOne = originals.teacherUpdateOne;
      TeacherLedger.findOne = originals.ledgerFindOne;
      TeacherLedger.find = originals.ledgerFind;
      TeacherLedger.create = originals.ledgerCreate;
      TeacherLedger.exists = originals.ledgerExists;
    },
  };
}

test('payout requests replay by key across pending/completed/rejected states and preserve no-key guards', async () => {
  const harness = installPayoutHarness({ earnings: 500 });
  const { teacherId } = harness;
  const baseInput = {
    teacherId,
    amount: 200,
    currency: 'EGP',
    payoutMethod: 'instapay',
    payoutDetails: { ipaAddress: 'payout-unit@example.test' },
    notes: 'round 5 payout idempotency unit',
  };
  try {
    const first = await requestTeacherPayout({ ...baseInput, idempotencyKey: 'payout-key-0001' });
    assert.equal(first.payoutIdempotencyKey, 'payout-key-0001');
    assert.equal(first.status, 'pending');
    assert.equal(Boolean(first.$locals?.idempotentReplay), false);
    assert.equal(harness.payouts().length, 1);

    const pendingReplay = await requestTeacherPayout({ ...baseInput, idempotencyKey: 'payout-key-0001' });
    assert.equal(String(pendingReplay._id), String(first._id));
    assert.equal(pendingReplay.$locals?.idempotentReplay, true);
    assert.equal(harness.payouts().length, 1);

    harness.payouts()[0].status = 'completed';
    const completedReplay = await requestTeacherPayout({
      ...baseInput,
      amount: 300,
      idempotencyKey: 'payout-key-0001',
    });
    assert.equal(String(completedReplay._id), String(first._id));
    assert.equal(completedReplay.status, 'completed');
    assert.equal(completedReplay.amount, 200);
    assert.equal(completedReplay.$locals?.idempotentReplay, true);
    assert.equal(harness.payouts().length, 1, 'completed payout retry with same key must not create another row');

    await assert.rejects(
      () => requestTeacherPayout({ ...baseInput, amount: 301, idempotencyKey: 'payout-key-0002' }),
      (error) => error.status === 400 && error.code === 'INSUFFICIENT_TEACHER_BALANCE'
    );
    assert.equal(harness.payouts().length, 1);

    const second = await requestTeacherPayout({ ...baseInput, amount: 300, idempotencyKey: 'payout-key-0002' });
    assert.notEqual(String(second._id), String(first._id));
    assert.equal(second.status, 'pending');
    assert.equal(harness.payouts().length, 2);

    await assert.rejects(
      () => requestTeacherPayout({ ...baseInput, amount: 100, idempotencyKey: 'payout-key-0003' }),
      (error) => error.status === 409 && error.code === 'PAYOUT_ALREADY_PENDING'
    );
    assert.equal(harness.payouts().length, 2);

    harness.payouts()[1].status = 'rejected';
    const rejectedReplay = await requestTeacherPayout({
      ...baseInput,
      amount: 250,
      idempotencyKey: 'payout-key-0002',
    });
    assert.equal(String(rejectedReplay._id), String(second._id));
    assert.equal(rejectedReplay.status, 'rejected');
    assert.equal(rejectedReplay.amount, 300);
    assert.equal(rejectedReplay.$locals?.idempotentReplay, true);
    assert.equal(harness.payouts().length, 2, 'rejected payout retry with same key must not create another row');

    const noKey = await requestTeacherPayout({ ...baseInput, amount: 100 });
    assert.equal(noKey.status, 'pending');
    assert.equal(noKey.payoutIdempotencyKey, undefined);
    assert.equal(harness.payouts().length, 3);
    await assert.rejects(
      () => requestTeacherPayout({ ...baseInput, amount: 100 }),
      (error) => error.status === 409 && error.code === 'PAYOUT_ALREADY_PENDING'
    );
    assert.equal(harness.payouts().length, 3);
  } finally {
    harness.restore();
  }
});
