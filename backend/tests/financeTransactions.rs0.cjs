'use strict';

/**
 * US-021 — real MongoDB replica-set (rs0) proof for sensitive finance flows.
 *
 * Explicit run only (the filename does not end in `.test.cjs`, so plain
 * `npm test` does not discover it and no database is needed for unit tests):
 *
 *   node backend/tests/financeTransactions.rs0.cjs "mongodb://127.0.0.1:27017/wahy_us021_finance_test_<unique>?replicaSet=rs0&directConnection=true"
 *   RS0_TEST_MONGODB_URI=... node backend/tests/financeTransactions.rs0.cjs
 *
 * Scenarios (all against real MongoDB transactions / unique indexes, real
 * routers mounted on a disposable in-process Express server, no .env read):
 *   1. Two concurrent manual-payment approvals of the same payment (course
 *      enrollment + subscription): one effective settlement, no duplicates.
 *   2. Concurrent approve + reject of the same manual payment: one coherent
 *      final state and exactly one matching audit row.
 *   3. Injected audit-log outage during approval/payout completion: every
 *      domain write rolls back (payment, enrollment/progress/course stats,
 *      circle roster, User.circle, attendance, payout wallet, audit).
 *      Refund audit rollback is already covered by
 *      tests/paymentRefundSeatOwnership.rs0.cjs (scenario 3).
 *   4. Concurrent payout requests (cross-process workers + real HTTP routes),
 *      partial unique index, balance invariants, concurrent admin
 *      complete/reject processing of the same payout, and client idempotency
 *      keys (`Idempotency-Key` header / `idempotencyKey` body) on both payout
 *      request endpoints: concurrent same-key replay, retry after
 *      completion/rejection, different-key balance/one-open guards, and the
 *      additive teacher-scoped partial unique index.
 *   5. Paymob webhook replay (same event id + same payment reference) through
 *      the real /api/payments/paymob/webhook route with a disposable HMAC
 *      secret: one financial effect, including replay of a full refund event.
 *      A distinct succeeded event id for an already-settled reference is a
 *      recorded no-op (`processed:false`, `noop:true`) and never revives a
 *      refunded enrollment.
 *   6. Booking race for the same teacher slot: real POST /api/sessions/regular
 *      from two students plus a direct concurrent insert proof of the unique
 *      partial index. Every route loser must get the same 409
 *      `SLOT_ALREADY_BOOKED` (never raw 400 `code:'11000'`).
 *
 * Safety: the target database name must match the run-scoped allow-list pattern
 * `wahy_us021_finance_(test|rs0)_<unique suffix >= 8 chars>`; generic/shared
 * databases such as `team_test` or `wahy_playwright` are always refused, the
 * server must be a writable replica-set primary, an existing/non-empty target
 * database is refused, and ONLY this script's freshly created disposable
 * database is dropped at the end.
 */

const workerIndex = process.argv.indexOf('--worker');
const isWorker = workerIndex !== -1;
const workerOp = isWorker ? process.argv[workerIndex + 1] : null;
const workerArgs = isWorker ? JSON.parse(process.argv[workerIndex + 3] || '{}') : null;
const uri = isWorker
  ? (process.argv[workerIndex + 2] || '')
  : (process.argv[2] || process.env.RS0_TEST_MONGODB_URI || '');
const databaseName = decodeURIComponent(String(uri).split('?')[0].split('/').pop() || '');
const FINANCE_TEST_DB_PATTERN = /^wahy_us021_finance_(?:test|rs0)_[a-z0-9][a-z0-9_-]{7,}$/;
if (
  !uri
  || !/^mongodb(\+srv)?:\/\//i.test(uri)
  || databaseName.length > 63
  || !FINANCE_TEST_DB_PATTERN.test(databaseName)
  || /^wahy_playwright$/i.test(databaseName)
) {
  console.error(
    'Refusing to run: pass a unique disposable URI matching wahy_us021_finance_(test|rs0)_<unique-suffix>=8+ chars; shared/test generic and wahy_playwright databases are refused.'
  );
  process.exit(2);
}

// Matches the established rs0 scripts: short-lived admin tokens are signed by
// the built-in test fallback, never by a real JWT secret. No `.env` is loaded.
if (!process.env.NODE_ENV) process.env.NODE_ENV = 'test';

// Disposable, clearly fake Paymob configuration so the real webhook route
// (gated by paymob.isConfigured()) is exercised without any provider account.
process.env.PAYMOB_ENABLED = 'true';
process.env.PAYMOB_SECRET_KEY = 'rs0-disposable-secret-key';
process.env.PAYMOB_PUBLIC_KEY = 'rs0-disposable-public-key';
process.env.PAYMOB_HMAC_SECRET = 'rs0-disposable-hmac-secret';
process.env.PAYMOB_INTEGRATION_IDS = '12345';

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const express = require('express');
const mongoose = require('mongoose');
const { MongoClient } = require('mongodb');

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Course = require('../models/Course');
const Enrollment = require('../models/Enrollment');
const Progress = require('../models/Progress');
const Payment = require('../models/Payment');
const PaymentWebhookEvent = require('../models/PaymentWebhookEvent');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const Session = require('../models/Session');
const TeacherLedger = require('../models/TeacherLedger');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');
const { generateAccessToken } = require('../middleware/auth');
const paymob = require('../services/paymob');
const { processManualPaymentReview } = require('../services/manualPaymentSettlement');
const {
  requestTeacherPayout,
  processTeacherPayout,
  calculateTeacherBalance,
} = require('../services/teacherFinance');

const oid = () => new mongoose.Types.ObjectId();
let counter = 0;

function accessTokenFor(user) {
  return generateAccessToken({
    _id: user._id,
    email: user.email,
    role: user.role,
    refreshTokenVersion: 0,
  });
}

async function createUser({ role, label, gender = 'male', age = 21, extra = {} }) {
  counter += 1;
  return User.create({
    name: `US-021 ${role} ${label} ${counter}`,
    email: `us021.${role}.${label}.${Date.now()}.${counter}@example.test`,
    phone: `+2015${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    password: 'FinanceRs0Test123!',
    role,
    age,
    gender,
    isActive: true,
    // Keep persisted notifications local: no email/SMS/push provider calls.
    preferences: {
      notifications: { email: false, push: false, telegram: false, sms: false },
    },
    ...extra,
  });
}

async function createStudent(label) {
  return createUser({ role: 'student', label });
}

async function createAdmin(label) {
  const user = await createUser({ role: 'admin', label, age: 32 });
  return { user, token: accessTokenFor(user) };
}

async function createTeacher(label) {
  const user = await createUser({ role: 'teacher', label, age: 30 });
  counter += 1;
  const teacher = await Teacher.create({
    user: user._id,
    status: 'approved',
    isVerified: true,
    hourlyRate: 200,
    personalInfo: {
      fullName: `US-021 Teacher ${label} ${counter}`,
      age: 30,
      gender: 'male',
      country: 'EG',
      city: 'Cairo',
      phone: `+2016${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    },
    academicInfo: {
      university: 'Al-Azhar',
      faculty: 'Sharia',
      graduationYear: 2018,
      specialization: 'Tajweed',
      qualification: 'BA',
    },
    media: {
      profilePhoto: 'https://example.test/rs0-teacher.jpg',
      recitationVideo: 'https://example.test/rs0-teacher.mp4',
    },
    availability: [],
    availabilityTimezone: 'Africa/Cairo',
    earnings: {
      totalEarned: 0,
      pendingEarnings: 0,
      withdrawnEarnings: 0,
      ledgerMigratedAt: new Date(),
    },
  });
  return { user, teacher, token: accessTokenFor(user) };
}

async function createPublishedCourse(label, instructorId) {
  counter += 1;
  return Course.create({
    title: { ar: `دورة اختبار ${label} ${counter}`, en: `US-021 test course ${label} ${counter}` },
    description: { ar: 'دورة اختبار لمعاملات MongoDB الحقيقية', en: 'Disposable rs0 finance test course' },
    slug: `us021-rs0-${label}-${Date.now()}-${counter}`,
    category: 'quran',
    level: 'beginner',
    price: 125,
    currency: 'EGP',
    duration: '4 weeks',
    durationInHours: 8,
    instructor: instructorId,
    image: 'https://example.test/rs0-course.jpg',
    status: 'published',
    publishedAt: new Date(),
  });
}

async function createPendingManualCoursePayment({ student, course, amountMinor = 12500 }) {
  counter += 1;
  return Payment.create({
    kind: 'course_enrollment',
    provider: 'manual',
    student: student._id,
    course: course._id,
    amountMinor,
    currency: 'EGP',
    status: 'pending',
    manual: {
      method: 'instapay',
      transferReference: `US021-MANUAL-${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 8)}`,
      submittedBy: student._id,
      submittedAt: new Date(),
    },
  });
}

async function createPendingSubscription({ student, teacherId, label, amountMinor = 15200 }) {
  const subscription = await StudentSubscription.create({
    student: student._id,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    pricePerSessionMinor: 1900,
    totalAmountMinor: amountMinor,
    currency: 'EGP',
    status: 'payment_review',
    preferredTeacher: teacherId,
  });
  counter += 1;
  const payment = await Payment.create({
    kind: 'subscription',
    provider: 'manual',
    student: student._id,
    subscription: subscription._id,
    amountMinor,
    currency: 'EGP',
    status: 'pending',
    manual: {
      method: 'instapay',
      transferReference: `US021-SUB-${label}-${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 8)}`,
      submittedBy: student._id,
      submittedAt: new Date(),
    },
  });
  await StudentSubscription.updateOne({ _id: subscription._id }, { $set: { payment: payment._id } });
  return { subscription, payment };
}

async function seedTeacherEarning(teacherId, amount) {
  counter += 1;
  return TeacherLedger.create({
    idempotencyKey: `us021-rs0-earning-${Date.now()}-${counter}-${Math.random().toString(36).slice(2, 8)}`,
    teacher: teacherId,
    session: oid(),
    type: 'session_earning',
    amount,
    currency: 'EGP',
    attendeesCount: 1,
    status: 'completed',
    description: 'US-021 rs0 seeded completed earning',
  });
}

async function requestJson(baseUrl, method, urlPath, { token, body, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 400) };
  }
  return { status: res.status, body: json };
}

function patchManualReview(baseUrl, paymentId, token, body) {
  return requestJson(baseUrl, 'PATCH', `/api/payments/admin/manual/${paymentId}/review`, { token, body });
}

async function withInjectedAuditFailure(work) {
  const originalCreate = AdminAuditLog.create;
  AdminAuditLog.create = async () => {
    throw new Error('INJECTED_RS0_AUDIT_OUTAGE');
  };
  try {
    return await work();
  } finally {
    AdminAuditLog.create = originalCreate;
  }
}

function runWorkerProcess(op, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [__filename, '--worker', op, uri, JSON.stringify(args)],
      {
        cwd: path.resolve(__dirname, '..'),
        env: { ...process.env, NODE_ENV: process.env.NODE_ENV || 'test' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`worker ${op} timed out`));
    }, 45000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const line = stdout
        .split(/\r?\n/)
        .find((entry) => entry.startsWith('RS0_WORKER_RESULT='));
      if (!line) {
        reject(new Error(`worker ${op} produced no result (exit ${code}): ${stderr.slice(-400)}`));
        return;
      }
      try {
        resolve(JSON.parse(line.slice('RS0_WORKER_RESULT='.length)));
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/payments', require('../routes/payments'));
  app.use('/api/finance', require('../routes/finance'));
  app.use('/api/teachers/dashboard', require('../routes/teacherDashboard'));
  app.use('/api/sessions', require('../routes/sessions'));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.keepAliveTimeout = 120000;
  server.headersTimeout = 125000;
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

/* -------------------------------------------------------------------------- */
/* Scenario 1 — concurrent manual approvals of the same payment               */
/* -------------------------------------------------------------------------- */

async function scenarioConcurrentManualApprovals(baseUrl, adminToken) {
  const courseOutcomes = [];
  for (let index = 0; index < 3; index += 1) {
    const student = await createStudent(`approve-course-${index}`);
    const course = await createPublishedCourse(`approve-${index}`, oid());
    const payment = await createPendingManualCoursePayment({ student, course });
    const body = { action: 'approve', note: `US-021 rs0 concurrent course approval ${index}` };

    const responses = await Promise.all([
      patchManualReview(baseUrl, payment._id, adminToken, body),
      patchManualReview(baseUrl, payment._id, adminToken, body),
    ]);
    const winners = responses.filter((entry) => entry.status === 200);
    const losers = responses.filter((entry) => entry.status !== 200);
    assert.equal(winners.length, 1, `expected exactly one approval winner: ${JSON.stringify(responses)}`);
    assert.equal(losers.length, 1);
    assert.equal(losers[0].status, 409, JSON.stringify(losers[0]));
    assert.equal(losers[0].body.code, 'PAYMENT_ALREADY_REVIEWED');
    assert.equal(winners[0].body.status, 'succeeded');
    assert.equal(winners[0].body.enrollmentCreated, true);

    const [paymentAfter, enrollments, progresses, courseAfter, audits] = await Promise.all([
      Payment.findById(payment._id).lean(),
      Enrollment.find({ student: student._id, course: course._id }).lean(),
      Progress.find({ student: student._id, course: course._id }).lean(),
      Course.findById(course._id).lean(),
      AdminAuditLog.find({ entityType: 'payment', entityId: String(payment._id) }).lean(),
    ]);

    assert.equal(paymentAfter.status, 'succeeded');
    assert.equal(paymentAfter.manual.reviewAction, 'approve');
    assert.equal(enrollments.length, 1, 'exactly one enrollment may be created');
    assert.equal(enrollments[0].status, 'active');
    assert.equal(progresses.length, 1, 'exactly one progress row may be created');
    assert.equal(courseAfter.stats.enrolled, 1, 'course enrolled stat must increment once');
    assert.equal(audits.length, 1, 'exactly one approval audit row may exist');
    assert.equal(audits[0].action, 'payment.manual.approved');
    courseOutcomes.push({
      winner: winners[0].status,
      loser: losers[0].status,
      loserCode: losers[0].body.code,
      enrollments: enrollments.length,
      enrolledStat: courseAfter.stats.enrolled,
      audits: audits.length,
    });
  }
  console.log('scenario 1a concurrent course approvals:', JSON.stringify(courseOutcomes));

  const subscriptionOutcomes = [];
  for (let index = 0; index < 2; index += 1) {
    const student = await createStudent(`approve-sub-${index}`);
    const { subscription, payment } = await createPendingSubscription({
      student,
      teacherId: oid(),
      label: `approve-sub-${index}`,
    });
    const body = { action: 'approve', note: `US-021 rs0 concurrent subscription approval ${index}` };
    const responses = await Promise.all([
      patchManualReview(baseUrl, payment._id, adminToken, body),
      patchManualReview(baseUrl, payment._id, adminToken, body),
    ]);
    const winners = responses.filter((entry) => entry.status === 200);
    const losers = responses.filter((entry) => entry.status !== 200);
    assert.equal(winners.length, 1, JSON.stringify(responses));
    assert.equal(losers.length, 1);
    assert.equal(losers[0].status, 409, JSON.stringify(losers[0]));
    assert.equal(losers[0].body.code, 'PAYMENT_ALREADY_REVIEWED');

    const [paymentAfter, subscriptionAfter, audits, enrollments] = await Promise.all([
      Payment.findById(payment._id).lean(),
      StudentSubscription.findById(subscription._id).lean(),
      AdminAuditLog.find({ entityType: 'payment', entityId: String(payment._id) }).lean(),
      Enrollment.countDocuments({ student: student._id }),
    ]);
    assert.equal(paymentAfter.status, 'succeeded');
    assert.equal(paymentAfter.manual.reviewAction, 'approve');
    assert.equal(subscriptionAfter.status, 'awaiting_placement');
    assert.equal(String(subscriptionAfter.payment), String(payment._id));
    assert.ok(subscriptionAfter.paidAt instanceof Date, 'paid entitlement timestamp must be set once');
    assert.equal(subscriptionAfter.sessionsRemaining, 8);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'payment.manual.approved');
    assert.equal(enrollments, 0, 'subscription approvals must not create course enrollments');
    subscriptionOutcomes.push({
      winner: winners[0].status,
      loser: losers[0].status,
      loserCode: losers[0].body.code,
      subscriptionStatus: subscriptionAfter.status,
      audits: audits.length,
    });
  }
  console.log('scenario 1b concurrent subscription approvals:', JSON.stringify(subscriptionOutcomes));
  console.log('PASS scenario 1 — concurrent manual approvals settle exactly once with one audit and no duplicate domain rows');
}

/* -------------------------------------------------------------------------- */
/* Scenario 2 — concurrent approve + reject on the same payment              */
/* -------------------------------------------------------------------------- */

async function scenarioApproveRejectRace(baseUrl, adminToken) {
  const outcomes = { approvedWins: 0, rejectedWins: 0 };
  for (let index = 0; index < 6; index += 1) {
    const student = await createStudent(`approve-reject-${index}`);
    const { subscription, payment } = await createPendingSubscription({
      student,
      teacherId: oid(),
      label: `approve-reject-${index}`,
    });
    const approve = () => patchManualReview(baseUrl, payment._id, adminToken, {
      action: 'approve',
      note: `US-021 rs0 approve+reject race ${index}`,
    });
    const reject = async () => {
      // The reject path saves the payment before looking up the subscription,
      // so an un-delayed simultaneous call reliably wins the write conflict.
      // Staggering every other reject by a few ms keeps the approve request
      // in flight (same payment, overlapping transactions) while letting the
      // approve decision commit first in those iterations, so both coherent
      // outcomes are exercised.
      if (index % 2 === 1) await new Promise((resolve) => setTimeout(resolve, 25));
      return patchManualReview(baseUrl, payment._id, adminToken, {
        action: 'reject',
        note: `US-021 rs0 approve+reject race ${index}`,
      });
    };
    const responses = await Promise.all([approve(), reject()]);

    const winners = responses.filter((entry) => entry.status === 200);
    const losers = responses.filter((entry) => entry.status !== 200);
    assert.equal(winners.length, 1, `approve+reject must have exactly one winner: ${JSON.stringify(responses)}`);
    assert.equal(losers.length, 1);
    assert.equal(losers[0].status, 409, JSON.stringify(losers[0]));
    assert.equal(losers[0].body.code, 'PAYMENT_ALREADY_REVIEWED');

    const [paymentAfter, subscriptionAfter, audits] = await Promise.all([
      Payment.findById(payment._id).lean(),
      StudentSubscription.findById(subscription._id).lean(),
      AdminAuditLog.find({ entityType: 'payment', entityId: String(payment._id) }).lean(),
    ]);

    assert.equal(audits.length, 1, 'exactly one decision audit row must exist');
    if (winners[0].body.status === 'succeeded') {
      outcomes.approvedWins += 1;
      assert.equal(paymentAfter.status, 'succeeded');
      assert.equal(paymentAfter.manual.reviewAction, 'approve');
      assert.equal(paymentAfter.failureCode, undefined);
      assert.equal(subscriptionAfter.status, 'awaiting_placement');
      assert.equal(String(subscriptionAfter.payment), String(payment._id));
      assert.ok(subscriptionAfter.paidAt instanceof Date);
      assert.equal(audits[0].action, 'payment.manual.approved');
    } else {
      outcomes.rejectedWins += 1;
      assert.equal(winners[0].body.status, 'failed');
      assert.equal(paymentAfter.status, 'failed');
      assert.equal(paymentAfter.manual.reviewAction, 'reject');
      assert.equal(paymentAfter.failureCode, 'MANUAL_PAYMENT_REJECTED');
      assert.equal(paymentAfter.settledAt, undefined);
      assert.equal(subscriptionAfter.status, 'pending_payment');
      assert.equal(subscriptionAfter.payment, undefined);
      assert.equal(subscriptionAfter.paidAt, undefined);
      assert.equal(subscriptionAfter.preferredTeacher, undefined);
      assert.equal(audits[0].action, 'payment.manual.rejected');
    }
  }
  assert.equal(outcomes.approvedWins + outcomes.rejectedWins, 6);
  assert.ok(outcomes.approvedWins >= 1 && outcomes.rejectedWins >= 1, `both coherent outcomes should be observed: ${JSON.stringify(outcomes)}`);
  console.log('scenario 2 approve+reject race outcomes:', JSON.stringify(outcomes));
  console.log('PASS scenario 2 — approve+reject race leaves one coherent decision with no contradictory side effects');
}

/* -------------------------------------------------------------------------- */
/* Scenario 3 — injected audit failure rolls back every domain write         */
/* -------------------------------------------------------------------------- */

async function scenarioAuditFailureRollsBackWrites(adminId) {
  // 3a — course enrollment approval: payment, enrollment, progress, course stats.
  {
    const student = await createStudent('audit-course');
    const course = await createPublishedCourse('audit-course', oid());
    const payment = await createPendingManualCoursePayment({ student, course });
    let failure = null;
    try {
      await withInjectedAuditFailure(() => processManualPaymentReview({
        paymentId: payment._id,
        adminId,
        action: 'approve',
        note: 'US-021 rs0 course approval must roll back on audit outage',
      }));
    } catch (error) {
      failure = error;
    }
    assert.ok(failure, 'course approval must fail when the audit write fails');
    assert.equal(failure.code, 'AUDIT_LOG_REQUIRED');

    const [paymentAfter, enrollments, progresses, courseAfter, audits] = await Promise.all([
      Payment.findById(payment._id).lean(),
      Enrollment.countDocuments({ student: student._id, course: course._id }),
      Progress.countDocuments({ student: student._id, course: course._id }),
      Course.findById(course._id).lean(),
      AdminAuditLog.find({ entityId: String(payment._id) }).lean(),
    ]);
    assert.equal(paymentAfter.status, 'pending');
    assert.equal(paymentAfter.manual.reviewAction, undefined);
    assert.equal(paymentAfter.manual.reviewedAt, undefined);
    assert.equal(paymentAfter.settledAt, undefined);
    assert.equal(enrollments, 0, 'no enrollment may survive the aborted approval');
    assert.equal(progresses, 0, 'no progress row may survive the aborted approval');
    assert.equal(courseAfter.stats.enrolled, 0, 'course stats must not increment');
    assert.equal(audits.length, 0, 'no audit row may be left behind');
    console.log('PASS scenario 3a — course approval audit failure rolls back payment/enrollment/progress/course stats');
  }

  // 3b — completed-source renewal approval activates the renewal (roster,
  // User.circle, attendance) and must roll all of it back when audit fails.
  {
    const student = await createStudent('audit-renewal');
    const teacherId = oid();
    const circle = await GroupCircle.create({
      name: `US-021 renewal rollback circle ${Date.now()} ${++counter}`,
      teacher: teacherId,
      gender: 'men',
      students: [oid()],
      capacity: 20,
      status: 'active',
      subscriptionPlanKey: 'focused',
      subscriptionSection: 'men_children',
    });
    const source = await StudentSubscription.create({
      student: student._id,
      circle: circle._id,
      planKey: 'focused',
      section: 'men_children',
      preferredTeacher: teacherId,
      sessionCount: 8,
      sessionsUsed: 8,
      sessionsRemaining: 0,
      pricePerSessionMinor: 1900,
      totalAmountMinor: 15200,
      currency: 'EGP',
      status: 'completed',
      completedAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    const renewal = await StudentSubscription.create({
      student: student._id,
      circle: circle._id,
      planKey: 'focused',
      section: 'men_children',
      preferredTeacher: teacherId,
      sessionCount: 8,
      sessionsUsed: 0,
      sessionsRemaining: 8,
      pricePerSessionMinor: 1900,
      totalAmountMinor: 15200,
      currency: 'EGP',
      status: 'payment_review',
      renewalOf: source._id,
    });
    counter += 1;
    const renewalPayment = await Payment.create({
      kind: 'subscription',
      provider: 'manual',
      student: student._id,
      subscription: renewal._id,
      amountMinor: 15200,
      currency: 'EGP',
      status: 'pending',
      manual: {
        method: 'instapay',
        transferReference: `US021-REN-ROLLBACK-${Date.now()}-${counter}`,
        submittedBy: student._id,
        submittedAt: new Date(),
      },
    });
    await StudentSubscription.updateOne({ _id: renewal._id }, { $set: { payment: renewalPayment._id } });
    const futureSession = await Session.create({
      circle: circle._id,
      teacher: teacherId,
      type: 'group_circle',
      status: 'accepted',
      scheduledAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
      duration: 60,
      attendance: [],
    });

    let failure = null;
    try {
      await withInjectedAuditFailure(() => processManualPaymentReview({
        paymentId: renewalPayment._id,
        adminId,
        action: 'approve',
        note: 'US-021 rs0 renewal activation must roll back on audit outage',
      }));
    } catch (error) {
      failure = error;
    }
    assert.ok(failure, 'renewal approval must fail when the audit write fails');
    assert.equal(failure.code, 'AUDIT_LOG_REQUIRED');

    const [paymentAfter, renewalAfter, circleAfter, userAfter, sessionAfter, audits] = await Promise.all([
      Payment.findById(renewalPayment._id).lean(),
      StudentSubscription.findById(renewal._id).lean(),
      GroupCircle.findById(circle._id).lean(),
      User.findById(student._id).select('circle').lean(),
      Session.findById(futureSession._id).lean(),
      AdminAuditLog.find({ entityId: String(renewalPayment._id) }).lean(),
    ]);
    assert.equal(paymentAfter.status, 'pending');
    assert.equal(paymentAfter.manual.reviewAction, undefined);
    assert.equal(renewalAfter.status, 'payment_review');
    assert.equal(String(renewalAfter.circle), String(circle._id));
    assert.equal(renewalAfter.paidAt, undefined);
    assert.equal(renewalAfter.placedAt, undefined);
    assert.equal(renewalAfter.startedAt, undefined);
    assert.equal(renewalAfter.sessionsRemaining, 8);
    assert.equal((circleAfter.students || []).some((id) => String(id) === String(student._id)), false, 'circle roster push must roll back');
    assert.equal(Number(circleAfter.subscriptionUsageVersion || 0), 0, 'circle revision bump must roll back');
    assert.equal(userAfter.circle, undefined, 'User.circle write must roll back');
    assert.equal((sessionAfter.attendance || []).some((entry) => String(entry.student) === String(student._id)), false, 'attendance sync must roll back');
    assert.equal(audits.length, 0);
    console.log('PASS scenario 3b — renewal activation audit failure rolls back circle roster/User.circle/attendance/subscription/payment');
  }

  // 3c — payout completion: payout row, Teacher earnings wallet, audit.
  {
    const { teacher } = await createTeacher('audit-payout');
    await seedTeacherEarning(teacher._id, 300);
    const payout = await requestTeacherPayout({
      teacherId: teacher._id,
      amount: 150,
      currency: 'EGP',
      payoutMethod: 'instapay',
      payoutDetails: { ipaAddress: 'payout-audit@example.test' },
      notes: 'US-021 rs0 payout audit rollback proof',
    });
    const lockBefore = await Teacher.findById(teacher._id).select('+ledgerLockVersion').lean();

    let failure = null;
    try {
      await withInjectedAuditFailure(() => processTeacherPayout({
        payoutId: payout._id,
        targetStatus: 'completed',
        adminUserId: adminId,
        referenceNumber: 'US021-AUDIT-FAIL',
        notes: 'US-021 rs0 payout completion must roll back on audit outage',
      }));
    } catch (error) {
      failure = error;
    }
    assert.ok(failure, 'payout completion must fail when the audit write fails');
    assert.equal(failure.code, 'AUDIT_LOG_REQUIRED');

    const [payoutAfter, teacherAfter, balances, audits] = await Promise.all([
      TeacherLedger.findById(payout._id).lean(),
      Teacher.findById(teacher._id).select('earnings +ledgerLockVersion').lean(),
      calculateTeacherBalance(teacher._id),
      AdminAuditLog.find({ entityType: 'TeacherLedger', entityId: String(payout._id) }).lean(),
    ]);
    assert.equal(payoutAfter.status, 'pending');
    assert.equal(payoutAfter.processedAt, undefined);
    assert.equal(Number(teacherAfter.earnings.withdrawnEarnings || 0), 0, 'legacy withdrawn earnings wallet must roll back');
    assert.equal(Number(teacherAfter.ledgerLockVersion), Number(lockBefore.ledgerLockVersion), 'ledger lock bump must roll back');
    assert.equal(balances.EGP.available, 150);
    assert.equal(balances.EGP.pending, 150);
    assert.equal(balances.EGP.withdrawn, 0);
    assert.equal(balances.EGP.totalEarned, 300);
    assert.equal(audits.length, 0);
    console.log('PASS scenario 3c — payout completion audit failure rolls back payout status, wallet/earnings and ledger lock bump');
  }
}

/* -------------------------------------------------------------------------- */
/* Scenario 4 — concurrent payout/withdrawal requests (real DB + cross-proc)  */
/* -------------------------------------------------------------------------- */

function egpBalance(balances) {
  return {
    available: balances.EGP.available,
    pending: balances.EGP.pending,
    withdrawn: balances.EGP.withdrawn,
    totalEarned: balances.EGP.totalEarned,
  };
}

async function scenarioConcurrentPayouts(baseUrl, admin, adminToken) {
  // 4a — four independent Node processes request the full EGP balance at the
  // same time. They share no in-process lock: only MongoDB transactions, the
  // Teacher.ledgerLockVersion bump and the partial unique index serialize them.
  {
    const { teacher } = await createTeacher('payout-worker-race');
    await seedTeacherEarning(teacher._id, 300);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => runWorkerProcess('request-payout', {
        teacherId: String(teacher._id),
        amount: 300,
      }))
    );
    const winners = results.filter((entry) => entry.ok);
    const losers = results.filter((entry) => !entry.ok);
    assert.equal(winners.length, 1, `exactly one cross-process payout request may win: ${JSON.stringify(results)}`);
    assert.equal(losers.length, 3);
    for (const loser of losers) {
      assert.equal(loser.code, 'PAYOUT_ALREADY_PENDING', JSON.stringify(loser));
    }

    const [payouts, balances, teacherAfter] = await Promise.all([
      TeacherLedger.find({ teacher: teacher._id, type: 'payout' }).lean(),
      calculateTeacherBalance(teacher._id),
      Teacher.findById(teacher._id).select('+ledgerLockVersion').lean(),
    ]);
    assert.equal(payouts.length, 1, 'only one pending payout row may exist');
    assert.equal(payouts[0].status, 'pending');
    assert.equal(payouts[0].amount, 300);
    assert.deepEqual(egpBalance(balances), { available: 0, pending: 300, withdrawn: 0, totalEarned: 300 });
    assert.equal(Number(teacherAfter.ledgerLockVersion), Number(payouts[0].ledgerLockVersion || 0) || Number(teacherAfter.ledgerLockVersion));
    assert.equal(Number(teacherAfter.ledgerLockVersion || 0) >= 1, true, 'the winning payout transaction must bump the teacher ledger lock once');
    assert.equal(Number(teacherAfter.ledgerLockVersion), 1, 'aborted concurrent payout requests must roll back their ledger lock bumps');

    // Direct DB guard proof: even bypassing the service lock, a second open
    // payout for the same teacher+currency is rejected by the partial index.
    let duplicateError = null;
    try {
      await TeacherLedger.create({
        teacher: teacher._id,
        type: 'payout',
        amount: 100,
        currency: 'EGP',
        status: 'pending',
        payoutMethod: 'instapay',
        payoutDetails: { ipaAddress: 'dup@example.test' },
      });
    } catch (error) {
      duplicateError = error;
    }
    assert.ok(duplicateError, 'a second open payout must be rejected by the DB unique partial index');
    assert.equal(duplicateError.code, 11000);
    console.log('scenario 4a cross-process payout request outcomes:', JSON.stringify(results));
  }

  // 4b — concurrent HTTP requests across both real payout surfaces for one
  // teacher whose balance is 300 but whose three requests sum to 600.
  {
    const { teacher, token } = await createTeacher('payout-http-race');
    await seedTeacherEarning(teacher._id, 300);
    const responses = await Promise.all([
      requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
        token,
        body: {
          amount: 250,
          currency: 'EGP',
          payoutMethod: 'instapay',
          payoutDetails: { ipaAddress: 'http-race@example.test' },
          notes: 'US-021 rs0 http payout race',
        },
      }),
      requestJson(baseUrl, 'POST', '/api/teachers/dashboard/withdrawals', {
        token,
        body: { amount: 200, method: 'instapay', accountInfo: 'http-race@example.test' },
      }),
      requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
        token,
        body: {
          amount: 150,
          currency: 'EGP',
          payoutMethod: 'instapay',
          payoutDetails: { ipaAddress: 'http-race@example.test' },
          notes: 'US-021 rs0 http payout race',
        },
      }),
    ]);
    const winners = responses.filter((entry) => entry.status === 201);
    const conflicts = responses.filter((entry) => entry.status === 409 && entry.body.code === 'PAYOUT_ALREADY_PENDING');
    assert.equal(winners.length, 1, JSON.stringify(responses));
    assert.equal(conflicts.length, 2, JSON.stringify(responses));

    const [payouts, balances] = await Promise.all([
      TeacherLedger.find({ teacher: teacher._id, type: 'payout' }).lean(),
      calculateTeacherBalance(teacher._id),
    ]);
    assert.equal(payouts.length, 1);
    const payout = payouts[0];
    assert.equal(payout.status, 'pending');
    assert.ok(payout.amount <= 300);
    assert.deepEqual(egpBalance(balances), {
      available: 300 - payout.amount,
      pending: payout.amount,
      withdrawn: 0,
      totalEarned: 300,
    });
    assert.ok(balances.EGP.available >= 0);

    // Admin completes the one payout; wallet balances must stay non-negative.
    const completion = await requestJson(baseUrl, 'PUT', `/api/finance/admin/payouts/${payout._id}/process`, {
      token: adminToken,
      body: {
        action: 'approve',
        referenceNumber: `US021-PAYOUT-${Date.now()}`,
        notes: 'US-021 rs0 payout completion',
      },
    });
    assert.equal(completion.status, 200, JSON.stringify(completion.body));
    assert.equal(completion.body.payout.status, 'completed');
    const [balancesAfter, teacherAfter, auditAfter, duplicateAfter] = await Promise.all([
      calculateTeacherBalance(teacher._id),
      Teacher.findById(teacher._id).lean(),
      AdminAuditLog.find({ entityType: 'TeacherLedger', entityId: String(payout._id), action: 'payout_processed' }).lean(),
      requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
        token,
        body: {
          amount: (300 - payout.amount) + 100,
          currency: 'EGP',
          payoutMethod: 'instapay',
          payoutDetails: { ipaAddress: 'http-race@example.test' },
        },
      }),
    ]);
    assert.deepEqual(egpBalance(balancesAfter), {
      available: 300 - payout.amount,
      pending: 0,
      withdrawn: payout.amount,
      totalEarned: 300,
    });
    assert.ok(balancesAfter.EGP.available >= 0);
    assert.equal(Number(teacherAfter.earnings.withdrawnEarnings || 0), payout.amount);
    assert.equal(auditAfter.length, 1);
    assert.equal(duplicateAfter.status, 400, JSON.stringify(duplicateAfter.body));
    assert.equal(duplicateAfter.body.code, 'INSUFFICIENT_TEACHER_BALANCE');
    assert.equal(await TeacherLedger.countDocuments({ teacher: teacher._id, type: 'payout' }), 1);
    console.log('scenario 4b http payout outcomes:', JSON.stringify({
      statuses: responses.map((entry) => ({
        status: entry.status,
        code: entry.body.code || null,
      })),
      payoutAmount: payout.amount,
      balanceAfterCompletion: egpBalance(balancesAfter),
      overdrawAttempt: { status: duplicateAfter.status, code: duplicateAfter.body.code },
    }));
  }

  // 4c — two independent processes try to complete and reject the same
  // pending payout at once. Exactly one terminal transition and one audit.
  {
    const { teacher } = await createTeacher('payout-process-race');
    await seedTeacherEarning(teacher._id, 500);
    const payout = await requestTeacherPayout({
      teacherId: teacher._id,
      amount: 200,
      currency: 'EGP',
      payoutMethod: 'instapay',
      payoutDetails: { ipaAddress: 'process-race@example.test' },
      notes: 'US-021 rs0 process race payout',
    });
    const [completeResult, rejectResult] = await Promise.all([
      runWorkerProcess('process-payout', {
        payoutId: String(payout._id),
        targetStatus: 'completed',
        adminUserId: String(admin.user._id),
        referenceNumber: 'US021-RACE-COMPLETE',
        notes: 'US-021 rs0 process race complete',
      }),
      runWorkerProcess('process-payout', {
        payoutId: String(payout._id),
        targetStatus: 'rejected',
        adminUserId: String(admin.user._id),
        notes: 'US-021 rs0 process race reject',
      }),
    ]);
    const winners = [completeResult, rejectResult].filter((entry) => entry.ok);
    const losers = [completeResult, rejectResult].filter((entry) => !entry.ok);
    assert.equal(winners.length, 1, JSON.stringify({ completeResult, rejectResult }));
    assert.equal(losers.length, 1);
    assert.equal(losers[0].code, 'PAYOUT_ALREADY_FINALIZED');

    const [payoutAfter, teacherAfter, balances, audits] = await Promise.all([
      TeacherLedger.findById(payout._id).lean(),
      Teacher.findById(teacher._id).lean(),
      calculateTeacherBalance(teacher._id),
      AdminAuditLog.find({ entityType: 'TeacherLedger', entityId: String(payout._id), action: 'payout_processed' }).lean(),
    ]);
    assert.equal(audits.length, 1, 'exactly one payout processing audit may be committed');
    assert.equal(audits[0].metadata.status, payoutAfter.status);
    if (payoutAfter.status === 'completed') {
      assert.equal(Number(teacherAfter.earnings.withdrawnEarnings || 0), 200);
      assert.deepEqual(egpBalance(balances), { available: 300, pending: 0, withdrawn: 200, totalEarned: 500 });
    } else {
      assert.equal(payoutAfter.status, 'rejected');
      assert.equal(Number(teacherAfter.earnings.withdrawnEarnings || 0), 0);
      assert.deepEqual(egpBalance(balances), { available: 500, pending: 0, withdrawn: 0, totalEarned: 500 });
    }
    console.log('scenario 4c cross-process payout processing race:', JSON.stringify({
      completeResult,
      rejectResult,
      finalStatus: payoutAfter.status,
      balances: egpBalance(balances),
      audits: audits.length,
    }));
  }

  // 4d — client idempotency key: four independent Node processes send the
  // same key. Only one payout row may exist and every process must receive
  // that same payout id (the losers replay the committed winning row).
  {
    const { teacher } = await createTeacher('payout-idem-workers');
    await seedTeacherEarning(teacher._id, 300);
    const idempotencyKey = `rs0-worker-idem-${Date.now()}-${++counter}`;
    const results = await Promise.all(
      Array.from({ length: 4 }, () => runWorkerProcess('request-payout', {
        teacherId: String(teacher._id),
        amount: 300,
        idempotencyKey,
      }))
    );
    assert.equal(results.every((entry) => entry.ok), true, JSON.stringify(results));
    const payoutIds = new Set(results.map((entry) => entry.payoutId));
    assert.equal(payoutIds.size, 1, `same-key workers must return the same payout id: ${JSON.stringify(results)}`);
    assert.equal(results.filter((entry) => entry.replayed === false).length, 1, JSON.stringify(results));
    assert.equal(results.filter((entry) => entry.replayed === true).length, 3, JSON.stringify(results));

    const [payouts, balances, teacherAfter] = await Promise.all([
      TeacherLedger.find({ teacher: teacher._id, type: 'payout' }).lean(),
      calculateTeacherBalance(teacher._id),
      Teacher.findById(teacher._id).select('+ledgerLockVersion').lean(),
    ]);
    assert.equal(payouts.length, 1, 'concurrent same-key workers may create only one payout row');
    assert.equal(String(payouts[0]._id), [...payoutIds][0]);
    assert.equal(payouts[0].payoutIdempotencyKey, idempotencyKey);
    assert.equal(payouts[0].amount, 300);
    assert.equal(payouts[0].status, 'pending');
    assert.deepEqual(egpBalance(balances), { available: 0, pending: 300, withdrawn: 0, totalEarned: 300 });
    assert.equal(Number(teacherAfter.ledgerLockVersion), 1, 'replayed/losing same-key transactions must not leave ledger lock bumps');

    // The same client key used by a different teacher is allowed because the
    // partial unique index is scoped to (teacher, payoutIdempotencyKey).
    const { teacher: otherTeacher } = await createTeacher('payout-idem-other-teacher');
    await seedTeacherEarning(otherTeacher._id, 150);
    const otherPayout = await requestTeacherPayout({
      teacherId: otherTeacher._id,
      amount: 150,
      currency: 'EGP',
      payoutMethod: 'instapay',
      payoutDetails: { ipaAddress: 'other-teacher@example.test' },
      notes: 'US-028 same key different teacher',
      idempotencyKey,
    });
    assert.equal(otherPayout.payoutIdempotencyKey, idempotencyKey);
    assert.notEqual(String(otherPayout._id), [...payoutIds][0]);
    assert.equal(await TeacherLedger.countDocuments({ teacher: otherTeacher._id, type: 'payout' }), 1);
    console.log('scenario 4d cross-process same-key payout idempotency:', JSON.stringify({
      key: idempotencyKey,
      payoutIds: [...payoutIds],
      replays: results.map((entry) => entry.replayed),
      otherTeacherSameKeyAllowed: true,
    }));
  }

  // 4e — both real HTTP payout surfaces accept `Idempotency-Key` header or
  // `idempotencyKey` body. Concurrent same-key requests return the same id;
  // retries after completion/rejection replay the original payout; different
  // keys still obey balance and single-open-payout rules.
  {
    const { teacher, token } = await createTeacher('payout-idem-http');
    await seedTeacherEarning(teacher._id, 500);
    const key = `rs0-http-idem-${Date.now()}-${++counter}`;
    const payoutBody = {
      amount: 200,
      currency: 'EGP',
      payoutMethod: 'instapay',
      payoutDetails: { ipaAddress: 'http-idem@example.test' },
      notes: 'US-028 rs0 http payout idempotency',
    };
    const concurrent = await Promise.all([
      requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
        token,
        headers: { 'Idempotency-Key': key },
        body: payoutBody,
      }),
      requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
        token,
        headers: { 'Idempotency-Key': key },
        body: { ...payoutBody, idempotencyKey: key },
      }),
      requestJson(baseUrl, 'POST', '/api/teachers/dashboard/withdrawals', {
        token,
        headers: { 'Idempotency-Key': key },
        body: { ...payoutBody, accountInfo: 'http-idem@example.test' },
      }),
      requestJson(baseUrl, 'POST', '/api/teachers/dashboard/withdrawals', {
        token,
        headers: { 'Idempotency-Key': key },
        body: {
          amount: 200,
          currency: 'EGP',
          method: 'instapay',
          accountInfo: 'http-idem@example.test',
          idempotencyKey: key,
        },
      }),
    ]);
    assert.equal(concurrent.every((entry) => entry.status === 201), true, JSON.stringify(concurrent));
    const ids = new Set(concurrent.map((entry) => String(entry.body?.transaction?._id || '')));
    assert.equal(ids.size, 1, `same-key HTTP requests must return the same payout id: ${JSON.stringify(concurrent)}`);
    const payoutId = [...ids][0];
    assert.ok(payoutId && payoutId !== 'undefined');
    assert.equal(concurrent.filter((entry) => entry.body.idempotentReplay === false).length, 1, JSON.stringify(concurrent.map((entry) => entry.body.idempotentReplay)));
    assert.equal(concurrent.filter((entry) => entry.body.idempotentReplay === true).length, 3, JSON.stringify(concurrent.map((entry) => entry.body.idempotentReplay)));
    assert.equal(concurrent.every((entry) => entry.body.idempotencyKey === key), true);

    let [payouts, balances] = await Promise.all([
      TeacherLedger.find({ teacher: teacher._id, type: 'payout' }).lean(),
      calculateTeacherBalance(teacher._id),
    ]);
    assert.equal(payouts.length, 1);
    assert.equal(String(payouts[0]._id), payoutId);
    assert.equal(payouts[0].payoutIdempotencyKey, key);
    assert.equal(payouts[0].status, 'pending');
    assert.equal(payouts[0].amount, 200);
    assert.deepEqual(egpBalance(balances), { available: 300, pending: 200, withdrawn: 0, totalEarned: 500 });

    // Invalid/mismatched keys fail closed before touching the ledger.
    const invalidKeyRes = await requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
      token,
      headers: { 'Idempotency-Key': 'bad key!' },
      body: payoutBody,
    });
    assert.equal(invalidKeyRes.status, 400, JSON.stringify(invalidKeyRes.body));
    assert.equal(invalidKeyRes.body.code, 'INVALID_IDEMPOTENCY_KEY');
    assert.equal(String(invalidKeyRes.body.error || '').includes('bad key!'), false);
    const mismatchRes = await requestJson(baseUrl, 'POST', '/api/teachers/dashboard/withdrawals', {
      token,
      headers: { 'Idempotency-Key': `${key}-other` },
      body: { ...payoutBody, idempotencyKey: key },
    });
    assert.equal(mismatchRes.status, 400, JSON.stringify(mismatchRes.body));
    assert.equal(mismatchRes.body.code, 'IDEMPOTENCY_KEY_MISMATCH');
    assert.equal(await TeacherLedger.countDocuments({ teacher: teacher._id, type: 'payout' }), 1);

    // Complete the first payout, then retry the same key on both surfaces.
    const completion = await requestJson(baseUrl, 'PUT', `/api/finance/admin/payouts/${payoutId}/process`, {
      token: adminToken,
      body: {
        action: 'approve',
        referenceNumber: `US028-PAYOUT-${Date.now()}`,
        notes: 'US-028 rs0 payout completion',
      },
    });
    assert.equal(completion.status, 200, JSON.stringify(completion.body));
    assert.equal(completion.body.payout.status, 'completed');

    const financeRetry = await requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
      token,
      headers: { 'Idempotency-Key': key },
      body: payoutBody,
    });
    assert.equal(financeRetry.status, 201, JSON.stringify(financeRetry.body));
    assert.equal(String(financeRetry.body.transaction._id), payoutId);
    assert.equal(financeRetry.body.transaction.status, 'completed');
    assert.equal(financeRetry.body.idempotentReplay, true);
    const dashboardRetry = await requestJson(baseUrl, 'POST', '/api/teachers/dashboard/withdrawals', {
      token,
      headers: { 'Idempotency-Key': key },
      body: { ...payoutBody, accountInfo: 'http-idem@example.test' },
    });
    assert.equal(dashboardRetry.status, 201, JSON.stringify(dashboardRetry.body));
    assert.equal(String(dashboardRetry.body.withdrawal._id), payoutId);
    assert.equal(dashboardRetry.body.idempotentReplay, true);
    assert.equal(dashboardRetry.body.withdrawal.payoutIdempotencyKey, key);
    assert.equal(await TeacherLedger.countDocuments({ teacher: teacher._id, type: 'payout' }), 1);

    // Direct DB guard: even a completed payout with the same teacher+key is
    // protected by the additive partial unique index (status is not pending).
    let directKeyDuplicate = null;
    try {
      await TeacherLedger.create({
        teacher: teacher._id,
        type: 'payout',
        amount: 150,
        currency: 'EGP',
        status: 'rejected',
        payoutMethod: 'instapay',
        payoutDetails: { ipaAddress: 'dup-key@example.test' },
        payoutIdempotencyKey: key,
      });
    } catch (error) {
      directKeyDuplicate = error;
    }
    assert.ok(directKeyDuplicate, 'same teacher+key must be rejected even after the prior payout completed');
    assert.equal(directKeyDuplicate.code, 11000);
    assert.ok(directKeyDuplicate.keyPattern?.payoutIdempotencyKey, JSON.stringify(directKeyDuplicate.keyPattern || {}));

    // Different key: balance and single-open-payout guards still apply.
    const overdraw = await requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
      token,
      headers: { 'Idempotency-Key': `${key}-overdraw` },
      body: { ...payoutBody, amount: 301 },
    });
    assert.equal(overdraw.status, 400, JSON.stringify(overdraw.body));
    assert.equal(overdraw.body.code, 'INSUFFICIENT_TEACHER_BALANCE');
    assert.equal(await TeacherLedger.countDocuments({ teacher: teacher._id, type: 'payout' }), 1);

    const secondKey = `${key}-second`;
    const secondRes = await requestJson(baseUrl, 'POST', '/api/teachers/dashboard/withdrawals', {
      token,
      headers: { 'Idempotency-Key': secondKey },
      body: { amount: 250, currency: 'EGP', method: 'instapay', accountInfo: 'http-idem@example.test' },
    });
    assert.equal(secondRes.status, 201, JSON.stringify(secondRes.body));
    const secondPayoutId = String(secondRes.body.transaction._id);
    assert.notEqual(secondPayoutId, payoutId);
    assert.equal(secondRes.body.transaction.status, 'pending');
    assert.equal(secondRes.body.transaction.amount, 250);
    assert.equal(secondRes.body.idempotentReplay, false);

    const thirdWhileOpen = await requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
      token,
      headers: { 'Idempotency-Key': `${key}-third` },
      body: { ...payoutBody, amount: 100 },
    });
    assert.equal(thirdWhileOpen.status, 409, JSON.stringify(thirdWhileOpen.body));
    assert.equal(thirdWhileOpen.body.code, 'PAYOUT_ALREADY_PENDING');
    assert.equal(await TeacherLedger.countDocuments({ teacher: teacher._id, type: 'payout' }), 2);

    // Reject the second payout; retry with its key replays the rejected row
    // instead of creating a new payout (and without balance re-check).
    const rejection = await requestJson(baseUrl, 'PUT', `/api/finance/admin/payouts/${secondPayoutId}/process`, {
      token: adminToken,
      body: { action: 'reject', notes: 'US-028 rs0 reject for idempotent replay' },
    });
    assert.equal(rejection.status, 200, JSON.stringify(rejection.body));
    assert.equal(rejection.body.payout.status, 'rejected');

    const rejectedRetry = await requestJson(baseUrl, 'POST', '/api/finance/teacher/request-payout', {
      token,
      headers: { 'Idempotency-Key': secondKey },
      body: { ...payoutBody, amount: 250 },
    });
    assert.equal(rejectedRetry.status, 201, JSON.stringify(rejectedRetry.body));
    assert.equal(String(rejectedRetry.body.transaction._id), secondPayoutId);
    assert.equal(rejectedRetry.body.transaction.status, 'rejected');
    assert.equal(rejectedRetry.body.idempotentReplay, true);

    [payouts, balances] = await Promise.all([
      TeacherLedger.find({ teacher: teacher._id, type: 'payout' }).lean(),
      calculateTeacherBalance(teacher._id),
    ]);
    assert.equal(payouts.length, 2, 'same-key retries must never add payout rows');
    assert.deepEqual(egpBalance(balances), { available: 300, pending: 0, withdrawn: 200, totalEarned: 500 });

    const ledgerIndexes = await TeacherLedger.collection.indexes();
    const payoutKeyIndex = ledgerIndexes.find((index) => index.name === 'teacher_payout_idempotency_unique');
    assert.ok(payoutKeyIndex, 'TeacherLedger.init() must create the payout idempotency index');
    assert.equal(payoutKeyIndex.unique, true);
    assert.deepEqual(payoutKeyIndex.key, { teacher: 1, payoutIdempotencyKey: 1 });
    assert.equal(payoutKeyIndex.partialFilterExpression?.type, 'payout');
    assert.equal(payoutKeyIndex.partialFilterExpression?.payoutIdempotencyKey?.$type, 'string');

    console.log('scenario 4e http payout idempotency:', JSON.stringify({
      concurrentStatuses: concurrent.map((entry) => entry.status),
      payoutId,
      replays: concurrent.map((entry) => entry.body.idempotentReplay),
      invalidKey: { status: invalidKeyRes.status, code: invalidKeyRes.body.code },
      mismatch: { status: mismatchRes.status, code: mismatchRes.body.code },
      replayAfterCompleted: { status: financeRetry.status, sameId: true },
      replayAfterRejected: { status: rejectedRetry.status, sameId: true },
      differentKeyOverdraw: { status: overdraw.status, code: overdraw.body.code },
      differentKeyWhileOpen: { status: thirdWhileOpen.status, code: thirdWhileOpen.body.code },
      finalPayoutIds: payouts.map((entry) => `${entry._id}:${entry.status}`),
      finalBalances: egpBalance(balances),
    }));
  }
  console.log('PASS scenario 4 — concurrent payout requests/processing never overdraw or duplicate a payout; DB unique indexes and payout idempotency keys hold');
}

/* -------------------------------------------------------------------------- */
/* Scenario 5 — Paymob webhook replay through the real route                  */
/* -------------------------------------------------------------------------- */

function buildPaymobTransaction({ payment, transactionId, orderId, amountMinor, currency = 'EGP', refunded = false }) {
  return {
    amount_cents: amountMinor,
    created_at: '2026-12-20T00:00:00Z',
    currency,
    error_occured: false,
    has_parent_transaction: false,
    id: transactionId,
    integration_id: 12345,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: refunded,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: orderId, merchant_order_id: String(payment._id) },
    owner: 'us021-rs0-owner',
    pending: false,
    source_data: { pan: '4242', sub_type: 'Visa', type: 'card' },
    success: true,
  };
}

async function postPaymobWebhook(baseUrl, obj) {
  const hmac = paymob.computeTransactionHmac(obj, paymob.getConfig().hmacSecret);
  assert.equal(hmac.length, 128, 'test HMAC must be computed with the disposable secret');
  return requestJson(baseUrl, 'POST', `/api/payments/paymob/webhook?hmac=${hmac}`, {
    body: { type: 'TRANSACTION', obj },
  });
}

async function scenarioWebhookReplay(baseUrl) {
  const student = await createStudent('webhook-replay');
  const course = await createPublishedCourse('webhook-replay', oid());
  const amountMinor = 12500;
  const transactionId = `us021-tx-${Date.now()}-${++counter}`;
  const orderId = `us021-order-${Date.now()}-${counter}`;
  counter += 1;
  const payment = await Payment.create({
    kind: 'course_enrollment',
    provider: 'paymob',
    student: student._id,
    course: course._id,
    providerOrderId: orderId,
    providerReference: `us021-ref-${Date.now()}-${counter}`,
    amountMinor,
    currency: 'EGP',
    status: 'created',
    idempotencyKey: `us021-webhook-payment-${Date.now()}-${counter}`,
  });
  assert.equal(paymob.isConfigured(), true, 'disposable Paymob test configuration must enable the real webhook route');

  const succeededObj = buildPaymobTransaction({
    payment,
    transactionId,
    orderId,
    amountMinor,
  });

  // Same provider event id, four concurrent deliveries.
  const concurrent = await Promise.all(
    Array.from({ length: 4 }, () => postPaymobWebhook(baseUrl, succeededObj))
  );
  assert.equal(concurrent.every((entry) => entry.status === 200), true, JSON.stringify(concurrent));
  const processed = concurrent.filter((entry) => entry.body.processed === true);
  const duplicates = concurrent.filter((entry) => entry.body.duplicate === true);
  assert.equal(processed.length, 1, `exactly one concurrent webhook delivery may process: ${JSON.stringify(concurrent)}`);
  assert.equal(duplicates.length, 3, JSON.stringify(concurrent));
  assert.equal(processed[0].body.noop, false);
  assert.equal(concurrent.every((entry) => entry.body.noop === false), true);

  const [paymentAfter, eventsAfter, enrollmentsAfter, progressesAfter, courseAfter] = await Promise.all([
    Payment.findById(payment._id).lean(),
    PaymentWebhookEvent.find({ provider: 'paymob' }).lean(),
    Enrollment.find({ student: student._id, course: course._id }).lean(),
    Progress.find({ student: student._id, course: course._id }).lean(),
    Course.findById(course._id).lean(),
  ]);
  assert.equal(paymentAfter.status, 'succeeded');
  assert.equal(paymentAfter.providerTransactionId, transactionId);
  assert.ok(paymentAfter.settledAt instanceof Date);
  assert.equal(eventsAfter.length, 1);
  assert.equal(eventsAfter[0].eventId, transactionId);
  assert.equal(eventsAfter[0].status, 'processed');
  assert.equal(enrollmentsAfter.length, 1);
  assert.equal(enrollmentsAfter[0].status, 'active');
  assert.equal(progressesAfter.length, 1);
  assert.equal(courseAfter.stats.enrolled, 1);

  // Same event id sequential replay: duplicate, no new financial effect.
  const sequentialReplay = await postPaymobWebhook(baseUrl, succeededObj);
  assert.equal(sequentialReplay.status, 200);
  assert.equal(sequentialReplay.body.processed, false);
  assert.equal(sequentialReplay.body.duplicate, true);
  assert.equal(sequentialReplay.body.noop, false);

  // Different provider event id but the same payment reference: the settled
  // payment is not re-charged / re-enrolled / re-counted AND the webhook must
  // not claim `processed:true` because no state changed.
  const settledAtBeforeSecondEvent = new Date(paymentAfter.settledAt).getTime();
  const secondTxId = `${transactionId}-b`;
  const secondEventObj = buildPaymobTransaction({
    payment,
    transactionId: secondTxId,
    orderId,
    amountMinor,
  });
  const secondEvent = await postPaymobWebhook(baseUrl, secondEventObj);
  assert.equal(secondEvent.status, 200, JSON.stringify(secondEvent.body));
  assert.equal(secondEvent.body.processed, false, `distinct no-op event must not report processed:true: ${JSON.stringify(secondEvent.body)}`);
  assert.equal(secondEvent.body.duplicate, false);
  assert.equal(secondEvent.body.noop, true);
  assert.equal(secondEvent.body.reason, 'ALREADY_SETTLED');
  const [paymentAfterSecond, enrollmentsAfterSecond, progressesAfterSecond, courseAfterSecond, eventsAfterSecond] = await Promise.all([
    Payment.findById(payment._id).lean(),
    Enrollment.countDocuments({ student: student._id, course: course._id }),
    Progress.countDocuments({ student: student._id, course: course._id }),
    Course.findById(course._id).lean(),
    PaymentWebhookEvent.find({ provider: 'paymob' }).lean(),
  ]);
  assert.equal(paymentAfterSecond.providerTransactionId, transactionId, 'already-settled payment must keep its first provider transaction id');
  assert.equal(new Date(paymentAfterSecond.settledAt).getTime(), settledAtBeforeSecondEvent, 'settledAt must not change on a no-op replay');
  assert.equal(Number(paymentAfterSecond.refundedAmountMinor || 0), 0);
  assert.equal(enrollmentsAfterSecond, 1);
  assert.equal(progressesAfterSecond, 1);
  assert.equal(courseAfterSecond.stats.enrolled, 1);
  assert.equal(eventsAfterSecond.length, 2);
  const secondEventRecord = eventsAfterSecond.find((entry) => entry.eventId === secondTxId);
  assert.ok(secondEventRecord, 'the distinct no-op event must still be recorded for audit/idempotency');
  assert.equal(secondEventRecord.status, 'ignored');
  assert.equal(secondEventRecord.failureCode, 'ALREADY_SETTLED');
  assert.equal(String(secondEventRecord.payment), String(payment._id));

  // Full refund event replay: first delivery reverses enrollment/stats once,
  // same-event replays are duplicates, and a second distinct refund event id
  // cannot decrement the course counter a second time.
  const refundObj = buildPaymobTransaction({
    payment,
    transactionId,
    orderId,
    amountMinor,
    refunded: true,
  });
  const refundDeliveries = await Promise.all([
    postPaymobWebhook(baseUrl, refundObj),
    postPaymobWebhook(baseUrl, refundObj),
    postPaymobWebhook(baseUrl, refundObj),
  ]);
  assert.equal(refundDeliveries.every((entry) => entry.status === 200), true, JSON.stringify(refundDeliveries));
  assert.equal(refundDeliveries.filter((entry) => entry.body.processed === true).length, 1);
  assert.equal(refundDeliveries.filter((entry) => entry.body.duplicate === true).length, 2);
  assert.equal(refundDeliveries.filter((entry) => entry.body.processed === true)[0].body.noop, false);

  const [refundedPayment, refundedEnrollment, courseAfterRefund, refundEvents] = await Promise.all([
    Payment.findById(payment._id).lean(),
    Enrollment.findOne({ student: student._id, course: course._id }).lean(),
    Course.findById(course._id).lean(),
    PaymentWebhookEvent.find({ provider: 'paymob' }).lean(),
  ]);
  assert.equal(refundedPayment.status, 'refunded');
  assert.equal(refundedPayment.refundedAmountMinor, amountMinor);
  assert.equal(refundedEnrollment.status, 'cancelled');
  assert.equal(refundedEnrollment.payment.status, 'refunded');
  assert.equal(courseAfterRefund.stats.enrolled, 0);
  assert.equal(refundEvents.length, 3, 'succeeded + duplicate tx id + refund event id');
  assert.equal(refundEvents.find((entry) => entry.eventId === `${transactionId}:refunded`)?.status, 'processed');

  const secondRefundObj = buildPaymobTransaction({
    payment,
    transactionId: `${transactionId}-r2`,
    orderId,
    amountMinor,
    refunded: true,
  });
  const secondRefund = await postPaymobWebhook(baseUrl, secondRefundObj);
  assert.equal(secondRefund.status, 200, JSON.stringify(secondRefund.body));
  assert.equal(secondRefund.body.processed, false, JSON.stringify(secondRefund.body));
  assert.equal(secondRefund.body.duplicate, false);
  assert.equal(secondRefund.body.noop, true);
  assert.equal(secondRefund.body.reason, 'ALREADY_REFUNDED');
  const [paymentAfterSecondRefund, enrollmentAfterSecondRefund, courseAfterSecondRefund] = await Promise.all([
    Payment.findById(payment._id).lean(),
    Enrollment.findOne({ student: student._id, course: course._id }).lean(),
    Course.findById(course._id).lean(),
  ]);
  assert.equal(paymentAfterSecondRefund.status, 'refunded');
  assert.equal(paymentAfterSecondRefund.refundedAmountMinor, amountMinor);
  assert.equal(enrollmentAfterSecondRefund.status, 'cancelled');
  assert.equal(courseAfterSecondRefund.stats.enrolled, 0, 'a second refund event must not decrement enrolled stats below zero');
  assert.equal(await Progress.countDocuments({ student: student._id, course: course._id }), 1);
  const secondRefundEventRecord = await PaymentWebhookEvent.findOne({
    provider: 'paymob',
    eventId: `${transactionId}-r2:refunded`,
  }).lean();
  assert.ok(secondRefundEventRecord);
  assert.equal(secondRefundEventRecord.status, 'ignored');
  assert.equal(secondRefundEventRecord.failureCode, 'ALREADY_REFUNDED');
  assert.equal(await PaymentWebhookEvent.countDocuments({ provider: 'paymob' }), 4);

  // A late distinct succeeded event arriving after the full refund must be a
  // recorded no-op too: refund precedence is never undone by out-of-order
  // success delivery and enrollment is never resurrected.
  const lateSucceededObj = buildPaymobTransaction({
    payment,
    transactionId: `${transactionId}-late-success`,
    orderId,
    amountMinor,
  });
  const lateSucceeded = await postPaymobWebhook(baseUrl, lateSucceededObj);
  assert.equal(lateSucceeded.status, 200, JSON.stringify(lateSucceeded.body));
  assert.equal(lateSucceeded.body.processed, false, JSON.stringify(lateSucceeded.body));
  assert.equal(lateSucceeded.body.duplicate, false);
  assert.equal(lateSucceeded.body.noop, true);
  assert.equal(lateSucceeded.body.reason, 'ALREADY_REFUNDED');
  const [paymentAfterLateSucceeded, enrollmentAfterLateSucceeded, courseAfterLateSucceeded] = await Promise.all([
    Payment.findById(payment._id).lean(),
    Enrollment.findOne({ student: student._id, course: course._id }).lean(),
    Course.findById(course._id).lean(),
  ]);
  assert.equal(paymentAfterLateSucceeded.status, 'refunded');
  assert.equal(paymentAfterLateSucceeded.providerTransactionId, transactionId, 'late success must not overwrite the settled transaction id');
  assert.equal(paymentAfterLateSucceeded.refundedAmountMinor, amountMinor);
  assert.equal(enrollmentAfterLateSucceeded.status, 'cancelled', 'late success must not revive refunded enrollment');
  assert.equal(enrollmentAfterLateSucceeded.payment.status, 'refunded');
  assert.equal(courseAfterLateSucceeded.stats.enrolled, 0, 'late success must not increment course stats');
  assert.equal(await Progress.countDocuments({ student: student._id, course: course._id }), 1);
  const lateSucceededRecord = await PaymentWebhookEvent.findOne({
    provider: 'paymob',
    eventId: `${transactionId}-late-success`,
  }).lean();
  assert.ok(lateSucceededRecord);
  assert.equal(lateSucceededRecord.status, 'ignored');
  assert.equal(lateSucceededRecord.failureCode, 'ALREADY_REFUNDED');
  assert.equal(await PaymentWebhookEvent.countDocuments({ provider: 'paymob' }), 5);

  console.log('scenario 5 webhook replay summary:', JSON.stringify({
    concurrentSettlement: concurrent.map((entry) => ({ processed: entry.body.processed, duplicate: entry.body.duplicate, noop: entry.body.noop })),
    sequentialReplay: sequentialReplay.body,
    differentEventId: secondEvent.body,
    refundConcurrent: refundDeliveries.map((entry) => ({ processed: entry.body.processed, duplicate: entry.body.duplicate, noop: entry.body.noop })),
    secondDistinctRefund: secondRefund.body,
    lateSuccessAfterRefund: lateSucceeded.body,
    finalPaymentStatus: paymentAfterSecondRefund.status,
    finalEnrollmentStatus: enrollmentAfterSecondRefund.status,
    finalEnrolledStat: courseAfterSecondRefund.stats.enrolled,
    events: await PaymentWebhookEvent.countDocuments({ provider: 'paymob' }),
  }));
  console.log('PASS scenario 5 — real Paymob webhook replay settles/enrolls once and reverses once; distinct already-settled/already-refunded event ids are recorded no-ops (processed:false) and late success never revives refunded access');
}

/* -------------------------------------------------------------------------- */
/* Scenario 6 — two students booking the same teacher slot                   */
/* -------------------------------------------------------------------------- */

async function scenarioBookingRace(baseUrl, teacher) {
  const indexList = await Session.collection.indexes();
  const slotIndex = indexList.find((index) => index.key?.teacher === 1 && index.key?.scheduledAt === 1 && index.unique);
  assert.ok(slotIndex, 'teacher+scheduledAt unique index must exist');
  assert.ok(slotIndex.partialFilterExpression, 'slot unique index must be partial on active trial/regular sessions');

  const routeOutcomes = [];
  for (let index = 0; index < 4; index += 1) {
    const studentA = await createStudent(`booking-a-${index}`);
    const studentB = await createStudent(`booking-b-${index}`);
    for (const student of [studentA, studentB]) {
      await StudentSubscription.create({
        student: student._id,
        planKey: 'private',
        section: 'men_children',
        sessionCount: 4,
        sessionsUsed: 0,
        sessionsRemaining: 4,
        pricePerSessionMinor: 6000,
        totalAmountMinor: 24000,
        currency: 'EGP',
        status: 'active',
        preferredTeacher: teacher._id,
      });
      await Session.create({
        student: student._id,
        teacher: teacher._id,
        type: 'regular',
        status: 'completed',
        scheduledAt: new Date(Date.now() - (10 + index) * 24 * 60 * 60 * 1000),
        duration: 60,
      });
    }

    const slot = new Date(Date.now() + (3 + index * 2) * 24 * 60 * 60 * 1000);
    slot.setUTCMinutes(0, 0, 0);
    const [resA, resB] = await Promise.all([
      requestJson(baseUrl, 'POST', '/api/sessions/regular', {
        token: accessTokenFor(studentA),
        body: { teacherId: String(teacher._id), scheduledAt: slot.toISOString(), timezone: 'Africa/Cairo', notes: 'US-021 rs0 booking race A' },
      }),
      requestJson(baseUrl, 'POST', '/api/sessions/regular', {
        token: accessTokenFor(studentB),
        body: { teacherId: String(teacher._id), scheduledAt: slot.toISOString(), timezone: 'Africa/Cairo', notes: 'US-021 rs0 booking race B' },
      }),
    ]);
    const winners = [resA, resB].filter((entry) => entry.status === 201);
    const losers = [resA, resB].filter((entry) => entry.status !== 201);
    assert.equal(winners.length, 1, `exactly one student may book the slot: ${JSON.stringify([resA, resB])}`);
    assert.equal(losers.length, 1);
    assert.equal(losers[0].status, 409, `every concurrent route loser must get HTTP 409: ${JSON.stringify(losers[0])}`);
    assert.equal(losers[0].body.code, 'SLOT_ALREADY_BOOKED', `every concurrent route loser must get the stable public code: ${JSON.stringify(losers[0])}`);
    assert.equal(losers[0].body.code === '11000' || losers[0].body.code === 11000, false);
    assert.equal(/11000|E11000|duplicate key/i.test(JSON.stringify(losers[0].body)), false, `no raw duplicate-key DB detail may leak: ${JSON.stringify(losers[0])}`);

    const [sessions, studentASessions, studentBSessions] = await Promise.all([
      Session.find({ teacher: teacher._id, scheduledAt: slot, status: { $in: ['pending', 'accepted'] } }).lean(),
      Session.countDocuments({ student: studentA._id, type: 'regular', status: { $in: ['pending', 'accepted'] } }),
      Session.countDocuments({ student: studentB._id, type: 'regular', status: { $in: ['pending', 'accepted'] } }),
    ]);
    assert.equal(sessions.length, 1, 'unique index must leave exactly one active booking for the teacher slot');
    assert.equal(sessions[0].type, 'regular');
    assert.equal(sessions[0].status, 'pending');
    assert.equal(studentASessions + studentBSessions, 1, 'exactly one of the two students owns the booking');
    routeOutcomes.push({
      statuses: [resA.status, resB.status],
      loserCode: losers[0].body.code || null,
      activeBookings: sessions.length,
      winnerStudent: studentASessions === 1 ? 'A' : 'B',
    });
  }
  console.log('scenario 6a booking race route outcomes:', JSON.stringify(routeOutcomes));

  // Direct concurrent inserts bypass the route pre-check: only the unique
  // partial index on (teacher, scheduledAt) can stop the second booking.
  const directA = await createStudent('booking-direct-a');
  const directB = await createStudent('booking-direct-b');
  const directSlot = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000);
  directSlot.setUTCMinutes(0, 0, 0);
  const directResults = await Promise.allSettled([
    Session.create({
      student: directA._id,
      teacher: teacher._id,
      type: 'regular',
      status: 'pending',
      scheduledAt: directSlot,
      duration: 60,
    }),
    Session.create({
      student: directB._id,
      teacher: teacher._id,
      type: 'regular',
      status: 'pending',
      scheduledAt: directSlot,
      duration: 60,
    }),
  ]);
  const directFulfilled = directResults.filter((entry) => entry.status === 'fulfilled');
  const directRejected = directResults.filter((entry) => entry.status === 'rejected');
  assert.equal(directFulfilled.length, 1, 'exactly one of two concurrent raw inserts may commit');
  assert.equal(directRejected.length, 1);
  assert.equal(directRejected[0].reason?.code, 11000, `the losing raw insert must hit the unique index: ${directRejected[0].reason?.message}`);
  assert.equal(
    await Session.countDocuments({ teacher: teacher._id, scheduledAt: directSlot, status: { $in: ['pending', 'accepted'] } }),
    1
  );
  console.log('scenario 6 direct unique-index race:', JSON.stringify({
    index: slotIndex.name,
    fulfilled: directFulfilled.length,
    rejectedCode: directRejected[0].reason?.code,
    activeBookings: 1,
  }));
  console.log('PASS scenario 6 — concurrent bookings for the same teacher slot yield exactly one active session (route + unique partial index)');
}

/* -------------------------------------------------------------------------- */
/* Worker mode — independent Node process using the real payout services      */
/* -------------------------------------------------------------------------- */

async function runWorker() {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  let result;
  try {
    if (workerOp === 'request-payout') {
      try {
        const payout = await requestTeacherPayout({
          teacherId: new mongoose.Types.ObjectId(workerArgs.teacherId),
          amount: workerArgs.amount,
          currency: 'EGP',
          payoutMethod: 'instapay',
          payoutDetails: { ipaAddress: 'worker-payout@example.test' },
          notes: 'US-021 rs0 cross-process payout request race',
          ...(workerArgs.idempotencyKey ? { idempotencyKey: workerArgs.idempotencyKey } : {}),
        });
        result = {
          ok: true,
          payoutId: String(payout._id),
          amount: payout.amount,
          replayed: Boolean(payout?.$locals?.idempotentReplay),
        };
      } catch (error) {
        result = {
          ok: false,
          code: error?.code || null,
          status: error?.status || null,
          message: String(error?.publicMessage || error?.message || error).slice(0, 200),
        };
      }
    } else if (workerOp === 'process-payout') {
      try {
        const payout = await processTeacherPayout({
          payoutId: new mongoose.Types.ObjectId(workerArgs.payoutId),
          targetStatus: workerArgs.targetStatus,
          adminUserId: new mongoose.Types.ObjectId(workerArgs.adminUserId),
          referenceNumber: workerArgs.referenceNumber || '',
          notes: workerArgs.notes || 'US-021 rs0 cross-process payout processing race',
        });
        result = { ok: true, payoutId: String(payout._id), status: payout.status, amount: payout.amount };
      } catch (error) {
        result = {
          ok: false,
          code: error?.code || null,
          status: error?.status || null,
          message: String(error?.publicMessage || error?.message || error).slice(0, 200),
        };
      }
    } else {
      throw new Error(`Unknown worker operation: ${workerOp}`);
    }
    console.log(`RS0_WORKER_RESULT=${JSON.stringify(result)}`);
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

// Freshness must be checked before Mongoose connects: autoIndex immediately
// creates collections/indexes which would trip a post-connect "non-empty"
// guard on CI (and make the script refuse its own brand-new target database).
async function assertFreshDatabaseBeforeMongooseConnect() {
  const preflight = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await preflight.connect();
  try {
    const databases = await preflight.db('admin').command({ listDatabases: 1, nameOnly: true });
    if ((databases.databases || []).some((entry) => entry.name === databaseName)) {
      const error = new Error(`Refusing to run: target database already exists: ${databaseName}`);
      error.code = 'DISPOSABLE_DB_EXISTS';
      throw error;
    }
  } finally {
    await preflight.close().catch(() => {});
  }
}

async function main() {
  let exitCode = 0;
  let ownsDatabase = false;
  let server = null;
  try {
    await assertFreshDatabaseBeforeMongooseConnect();
  } catch (error) {
    console.error(error?.code === 'DISPOSABLE_DB_EXISTS'
      ? error.message
      : `Could not preflight MongoDB: ${error?.message || error}`);
    process.exitCode = error?.code === 'DISPOSABLE_DB_EXISTS' ? 2 : 1;
    return;
  }
  const connected = await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 }).then(() => true).catch((error) => {
    console.error('Could not connect to MongoDB:', error.message);
    exitCode = 1;
    return false;
  });
  if (!connected) {
    process.exitCode = exitCode;
    return;
  }

  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(hello.setName, 'This test needs a replica set (transactions are required)');
    assert.ok(hello.isWritablePrimary, 'This test needs the replica-set primary');
    assert.equal(mongoose.connection.name, databaseName, 'connected database must match the guarded disposable name');
    console.log(`Connected to replica set ${hello.setName} (primary), disposable database ${databaseName}`);

    ownsDatabase = true;

    await Promise.all([
      User.init(),
      Teacher.init(),
      Course.init(),
      Enrollment.init(),
      Progress.init(),
      Payment.init(),
      PaymentWebhookEvent.init(),
      StudentSubscription.init(),
      GroupCircle.init(),
      Session.init(),
      TeacherLedger.init(),
      AdminAuditLog.init(),
      Notification.init(),
    ]);
    await Session.ensureRegularSessionUniqueIndex?.();

    const admin = await createAdmin('rs0-admin');
    const sessionServer = await startServer();
    server = sessionServer.server;
    const { baseUrl } = sessionServer;

    await scenarioConcurrentManualApprovals(baseUrl, admin.token);
    await scenarioApproveRejectRace(baseUrl, admin.token);
    await scenarioAuditFailureRollsBackWrites(admin.user._id);
    await scenarioConcurrentPayouts(baseUrl, admin, admin.token);
    await scenarioWebhookReplay(baseUrl);
    const { teacher: bookingTeacher } = await createTeacher('booking-teacher');
    await scenarioBookingRace(baseUrl, bookingTeacher);
  } catch (error) {
    console.error('RS0 US-021 FINANCE TEST FAILED:', error?.stack || error?.message || error);
    exitCode = 1;
  } finally {
    if (server) {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    try {
      if (ownsDatabase && mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName) {
        await mongoose.connection.dropDatabase();
        console.log(`Dropped only disposable database ${databaseName}`);
      }
    } catch (dropError) {
      console.error('Failed to drop disposable database:', dropError.message);
      exitCode = 1;
    }
    await mongoose.disconnect().catch(() => {});
    process.exitCode = exitCode;
  }
}

if (isWorker) {
  runWorker().catch((error) => {
    console.error('RS0 WORKER FAILED:', error?.stack || error?.message || error);
    process.exitCode = 1;
  });
} else {
  main();
}
