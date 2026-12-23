'use strict';

/**
 * Stage-2 transaction proof — runs ONLY against the isolated replica set used by
 * CI (`mongo:7.0 --replSet rs0`). It exercises the real MongoDB transaction
 * engine, not mocks:
 *
 *  1. Audit-first rollback: inject a failure AFTER the audit row is written and
 *     prove the engine removed it and every other write.
 *  2. Concurrent refunds: two parallel full refunds can never double-refund.
 *  3. Session lifecycle: complete → reverse → complete leaves exactly ONE
 *     consumed session and ONE session's pay in the teacher ledger.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Payment = require('../models/Payment');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const TeacherLedger = require('../models/TeacherLedger');
const AdminAuditLog = require('../models/AdminAuditLog');
const SubscriptionUsage = require('../models/SubscriptionUsage');
const { processPaymentRefund } = require('../services/paymentRefund');
const { generateAccessToken } = require('../middleware/auth');

const ADMIN_PASSWORD = 'TransactionProof123!';

async function assertReplicaSet() {
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  assert.ok(hello.setName, 'a replica set is required for transaction checks');
  return hello.setName;
}

async function createStudent(label) {
  return User.create({
    name: `Stage2 ${label}`,
    email: `stage2.${label}.${Date.now()}@example.test`,
    phone: `+2010${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
    password: ADMIN_PASSWORD,
    role: 'student',
    age: 21,
    gender: 'male',
    isActive: true,
  });
}

async function createPayment({ student, subscription, amountMinor = 20000, status = 'succeeded' }) {
  // `Payment.pre('validate')` rejects a subscription payment without a
  // subscription id, so it must be present at create time (not patched after).
  return Payment.create({
    kind: 'subscription',
    provider: 'manual',
    student: student._id,
    subscription: subscription._id,
    amountMinor,
    currency: 'EGP',
    status,
    manual: {
      method: 'instapay',
      // The provider-reference index is unique: a millisecond-only suffix can
      // collide between two documents created in the same tick.
      transferReference: `TRX-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    },
  });
}

async function scenarioAuditRollback(adminUser) {
  const student = await createStudent('rollback');
  const subscription = await StudentSubscription.create({
    student: student._id,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    pricePerSessionMinor: 1900,
    totalAmountMinor: 15200,
    currency: 'EGP',
    status: 'active',
  });
  const payment = await createPayment({ student, subscription });

  const originalUpdateOne = StudentSubscription.updateOne;
  let injected = false;
  StudentSubscription.updateOne = function injectedUpdateOne(...args) {
    if (!injected) {
      injected = true;
      throw new Error('INJECTED_FAILURE_AFTER_AUDIT');
    }
    return originalUpdateOne.apply(this, args);
  };

  let failed = false;
  try {
    await processPaymentRefund({
      paymentId: payment._id,
      refundReference: 'TRX-ROLLBACK-1',
      reason: 'اختبار التراجع: فشل مُحقَن بعد كتابة سجل التدقيق',
      revokeAccess: true,
      adminUserId: adminUser._id,
      req: null,
    });
  } catch {
    failed = true;
  } finally {
    StudentSubscription.updateOne = originalUpdateOne;
  }

  assert.ok(failed, 'the injected failure must abort the refund');
  assert.ok(injected, 'the failure must have been injected');

  const auditCount = await AdminAuditLog.countDocuments({
    entityType: 'payment',
    entityId: String(payment._id),
  });
  assert.equal(auditCount, 0, 'the audit row written first must be rolled back');

  const afterPayment = await Payment.findById(payment._id).lean();
  assert.equal(afterPayment.status, 'succeeded', 'payment status must be untouched');
  assert.equal(Number(afterPayment.refundedAmountMinor), 0, 'nothing may be refunded');
  assert.equal(Number((afterPayment.refunds || []).length), 0);

  const afterSubscription = await StudentSubscription.findById(subscription._id).lean();
  assert.equal(afterSubscription.status, 'active', 'subscription must not be cancelled');
  assert.equal(afterSubscription.circle, null);

  console.log('✓ scenario 1 — audit-first rollback left 0 rows changed');
}

async function scenarioConcurrentRefunds(adminUser) {
  const student = await createStudent('concurrent');
  const subscription = await StudentSubscription.create({
    student: student._id,
    planKey: 'focused',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    pricePerSessionMinor: 1900,
    totalAmountMinor: 15200,
    currency: 'EGP',
    status: 'active',
  });
  const payment = await createPayment({ student, subscription });

  const attempt = () => processPaymentRefund({
    paymentId: payment._id,
    refundReference: `TRX-RACE-${Math.random().toString(36).slice(2, 8)}`,
    reason: 'اختبار التزاحم: استردادان كاملان في نفس اللحظة',
    adminUserId: adminUser._id,
    req: null,
  });

  const results = await Promise.allSettled([attempt(), attempt()]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.equal(fulfilled.length, 1, 'exactly one concurrent refund may succeed');
  assert.equal(rejected.length, 1);
  const reason = rejected[0].reason;
  // MongoDB retries a transaction that hit a transient write conflict, so the
  // losing attempt re-reads the payment as already `refunded` and fails with
  // PAYMENT_NOT_REFUNDABLE instead of REFUND_EXCEEDS_REMAINING_AMOUNT.
  assert.ok(
    ['REFUND_EXCEEDS_REMAINING_AMOUNT', 'PAYMENT_NOT_REFUNDABLE'].includes(reason?.code)
    || /WriteConflict|TransientTransactionError|conflict/i.test(String(reason?.message || '')),
    `the losing refund must fail cleanly, got: ${reason?.code || reason?.message}`
  );

  const after = await Payment.findById(payment._id).lean();
  assert.equal(Number(after.refundedAmountMinor), 20000, 'the payment can never be refunded twice');
  assert.equal(after.status, 'refunded');
  assert.equal((after.refunds || []).length, 1);

  console.log('✓ scenario 2 — concurrent refunds settled at exactly 20000 minor');
}

async function scenarioSessionLifecycle(adminUser, baseUrl, token) {
  let teacher = await Teacher.findOne({ status: 'approved', isVerified: true });
  if (!teacher) {
    const teacherUser = await User.create({
      name: 'Stage2 Teacher',
      email: `stage2.teacher.${Date.now()}@example.test`,
      password: ADMIN_PASSWORD,
      role: 'teacher',
      isActive: true,
    });
    teacher = await Teacher.create({
      user: teacherUser._id,
      status: 'approved',
      isVerified: true,
      hourlyRate: 100,
      personalInfo: {
        fullName: 'Stage2 Teacher',
        age: 30,
        gender: 'male',
        country: 'EG',
        city: 'Cairo',
        phone: '+201000009999',
      },
      academicInfo: {
        university: 'Al-Azhar',
        faculty: 'Sharia',
        graduationYear: 2018,
        specialization: 'Tajweed',
        qualification: 'BA',
      },
      media: {
        profilePhoto: 'https://example.test/p.jpg',
        recitationVideo: 'https://example.test/v.mp4',
      },
    });
  }
  const student = await createStudent('lifecycle');
  const circle = await GroupCircle.create({
    name: 'Stage2 lifecycle circle',
    teacher: teacher._id,
    gender: 'men',
    students: [student._id],
    capacity: 20,
    status: 'active',
    subscriptionPlanKey: 'focused',
  });
  const subscription = await StudentSubscription.create({
    student: student._id,
    circle: circle._id,
    planKey: 'focused',
    section: 'men_children',
    preferredTeacher: teacher._id,
    sessionCount: 4,
    sessionsUsed: 0,
    sessionsRemaining: 4,
    pricePerSessionMinor: 1000,
    totalAmountMinor: 4000,
    currency: 'EGP',
    status: 'active',
  });
  const session = await Session.create({
    teacher: teacher._id,
    circle: circle._id,
    student: student._id,
    type: 'group_circle',
    status: 'accepted',
    scheduledAt: new Date(Date.now() - 90 * 60 * 1000),
    duration: 60,
    attendance: [{ student: student._id, status: 'attended' }],
  });

  const call = async (method, path, body) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json };
  };

  const first = await call('PUT', `/api/admin/session-control/${session._id}/status`, { status: 'completed' });
  assert.equal(first.status, 200, `first completion failed: ${JSON.stringify(first.json)}`);

  const afterFirst = await StudentSubscription.findById(subscription._id).lean();
  assert.equal(Number(afterFirst.sessionsUsed), 1, 'a completed session consumes one credit');

  const reversed = await call('POST', `/api/admin/session-control/${session._id}/reverse-completion`, {
    targetStatus: 'accepted',
    reason: 'اختبار دورة الحياة: عكس إغلاق حصة أُغلقت بالخطأ ثم إعادة إغلاقها',
    confirmationText: 'REVERSE',
  });
  assert.equal(reversed.status, 200, `reversal failed: ${JSON.stringify(reversed.json)}`);

  const afterReverse = await StudentSubscription.findById(subscription._id).lean();
  assert.equal(Number(afterReverse.sessionsUsed), 0, 'the reversal must restore the credit');

  const second = await call('PUT', `/api/admin/session-control/${session._id}/status`, { status: 'completed' });
  assert.equal(second.status, 200, `second completion failed: ${JSON.stringify(second.json)}`);

  const finalSubscription = await StudentSubscription.findById(subscription._id).lean();
  assert.equal(Number(finalSubscription.sessionsUsed), 1, 'exactly one session stays consumed');
  assert.equal(Number(finalSubscription.sessionsRemaining), 3);

  const ledger = await TeacherLedger.find({ session: session._id }).lean();
  const netMinor = ledger.reduce((sum, row) => {
    const minor = Math.round(Number(row.amount || 0) * 100);
    if (['session_earning', 'bonus', 'adjustment'].includes(row.type) && row.status === 'completed') return sum + minor;
    if (row.type === 'deduction' && row.status === 'completed') return sum - minor;
    return sum;
  }, 0);

  const earnings = ledger.filter((row) => row.type === 'session_earning' && row.status === 'completed');
  assert.ok(earnings.length >= 1, 'the completion must create at least one earning row');
  const amounts = new Set(earnings.map((row) => Math.round(Number(row.amount) * 100)));
  assert.equal(amounts.size, 1, 'every earning row for one session must carry the same amount');
  const expected = [...amounts][0];
  const reversals = ledger.filter((row) => row.type === 'deduction');
  assert.equal(reversals.length, 1, 'exactly one reversing deduction may exist');
  assert.equal(netMinor, expected, 'the ledger net must equal exactly one session pay');

  const usage = await SubscriptionUsage.find({ session: session._id }).lean();
  assert.equal(usage.length, 1, 'one usage row per session, re-consumed instead of duplicated');
  assert.equal(usage[0].outcome, 'consumed');

  console.log('✓ scenario 3 — complete → reverse → complete nets exactly one session');
}

async function main() {
  const uri = process.env.MONGODB_URI;
  const database = String(uri || '').split('?')[0].split('/').pop();
  if (!uri || !/(playwright|e2e|test)/i.test(database)) {
    throw new Error('An isolated test database is required');
  }

  await mongoose.connect(uri);
  // Prove the self-heal runs before Session.init(): persistent databases may
  // still carry the legacy index with the same name but a narrower old filter.
  await Session.ensureRegularSessionUniqueIndex?.();
  await Promise.all([
    User.init(),
    Teacher.init(),
    GroupCircle.init(),
    StudentSubscription.init(),
    Session.init(),
    Payment.init(),
    AdminAuditLog.init(),
    SubscriptionUsage.init(),
    TeacherLedger.init(),
  ]);
  const setName = await assertReplicaSet();

  // A one-off regular session must stay unique per student/teacher through a
  // REAL partial index. Partial-index filters cannot express $exists:false;
  // seriesId:null covers both null and missing values and excludes recurring
  // series occurrences (which carry an ObjectId seriesId).
  const sessionIndexes = await Session.collection.indexes();
  const activeRegularIndex = sessionIndexes.find(
    (index) => index.name === 'student_teacher_regular_active_unique'
  );
  assert.ok(activeRegularIndex?.unique, 'regular one-off session unique index must exist');
  assert.equal(
    activeRegularIndex.partialFilterExpression?.seriesId,
    null,
    'regular one-off session unique index must stay scoped away from recurring series'
  );
  console.log('✓ scenario 0 — regular one-off session unique partial index exists on ' + setName);

  // Fresh slice of the test database for this run.
  await Promise.all([
    Payment.deleteMany({ 'manual.transferReference': /^TRX-/ }),
    StudentSubscription.deleteMany({ planKey: { $in: ['focused', 'community'] }, status: { $in: ['active', 'cancelled'] }, createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) } }),
    Session.deleteMany({ 'attendance.0': { $exists: true }, createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) } }),
  ]);

  const adminUser = await User.create({
    name: 'Stage2 Admin',
    email: `stage2.admin.${Date.now()}@example.test`,
    password: ADMIN_PASSWORD,
    role: 'admin',
    isActive: true,
  });

  await scenarioAuditRollback(adminUser);
  await scenarioConcurrentRefunds(adminUser);

  const app = require('../app');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const token = generateAccessToken({
    _id: adminUser._id,
    email: adminUser.email,
    role: 'admin',
    refreshTokenVersion: 0,
  });

  try {
    await scenarioSessionLifecycle(adminUser, baseUrl, token);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  console.log(`All stage-2 transaction scenarios passed on replica set "${setName}".`);
}

main()
  .then(() => mongoose.disconnect())
  .catch(async (error) => {
    console.error('STAGE2 TRANSACTION CHECK FAILED:', error?.message || error);
    await mongoose.disconnect();
    process.exitCode = 1;
  });
