'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.MANUAL_PAYMENT_ENABLED = 'true';
process.env.MANUAL_PAYMENT_INSTAPAY = 'wahy@instapay';

const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const Teacher = require('../models/Teacher');
const GroupCircle = require('../models/GroupCircle');
const Session = require('../models/Session');
const StudentSubscription = require('../models/StudentSubscription');
const Payment = require('../models/Payment');
const AdminAuditLog = require('../models/AdminAuditLog');
const Notification = require('../models/Notification');
const objectStorage = require('../services/objectStorage');
const analyticsIntel = require('../services/analyticsIntel');
const { generateAccessToken } = require('../middleware/auth');
const { processManualPaymentReview } = require('../services/manualPaymentSettlement');
const { processPaymentRefund } = require('../services/paymentRefund');
const { placeSubscription } = require('../services/subscriptionPlacement');

mongoose.connection.readyState = 1;
const oid = () => new mongoose.Types.ObjectId().toString();
const makeQ = (v) => {
  const q = {
    select: () => q, populate: () => q, sort: () => q, limit: () => q, session: () => q,
    lean: () => Promise.resolve(v),
    then: (res, rej) => Promise.resolve(v).then(res, rej),
    catch: (rej) => Promise.resolve(v).catch(rej),
  };
  return q;
};

const [gId, strangerGId, adminId, teacherId, femaleTeacherId, teacherUserId] = [oid(), oid(), oid(), oid(), oid(), oid()];
const [boy6Id, girl10Id, boy10Id, boy14Id, girl15Id, adult19Id, activeKidId, oldSibId] = [oid(), oid(), oid(), oid(), oid(), oid(), oid(), oid()];

const users = new Map([
  [gId, { _id: gId, id: gId, name: 'ولي الأمر', role: 'guardian', isActive: true }],
  [strangerGId, { _id: strangerGId, id: strangerGId, name: 'غريب', role: 'guardian', isActive: true }],
  [adminId, { _id: adminId, id: adminId, name: 'الإدارة', role: 'admin', isActive: true }],
  [boy6Id, { _id: boy6Id, name: 'عمر', role: 'student', isActive: true, gender: 'male', age: 6, enrollmentSection: 'men_children', preferredTrack: 'memorization', currentLevel: 'beginner', async save() { return this; } }],
  [girl10Id, { _id: girl10Id, name: 'سلمى', role: 'student', isActive: true, gender: 'female', age: 10, enrollmentSection: 'men_children', preferredTrack: 'memorization', currentLevel: 'intermediate', async save() { return this; } }],
  [boy10Id, { _id: boy10Id, name: 'معاذ', role: 'student', isActive: true, gender: 'male', age: 10, enrollmentSection: 'men_children', preferredTrack: 'memorization', currentLevel: 'beginner', async save() { return this; } }],
  [boy14Id, { _id: boy14Id, name: 'يوسف', role: 'student', isActive: true, gender: 'male', age: 14, enrollmentSection: 'men_children', preferredTrack: 'memorization', currentLevel: 'intermediate', async save() { return this; } }],
  [girl15Id, { _id: girl15Id, name: 'مريم', role: 'student', isActive: true, gender: 'female', age: 15, enrollmentSection: 'ladies' }],
  [adult19Id, { _id: adult19Id, name: 'خالد', role: 'student', isActive: true, gender: 'male', age: 19, enrollmentSection: 'men_children' }],
  [activeKidId, { _id: activeKidId, name: 'أنس', role: 'student', isActive: true, gender: 'male', age: 9, enrollmentSection: 'men_children' }],
  [oldSibId, { _id: oldSibId, name: 'حمزة', role: 'student', isActive: true, gender: 'male', age: 8, enrollmentSection: 'men_children' }],
]);
const linkedIds = [boy6Id, girl10Id, boy10Id, boy14Id, girl15Id, adult19Id, activeKidId, oldSibId];
const subsStore = [];
const paymentsStore = [];
const circlesStore = [];
const stubs = [];
let forceAuditFail = false;
let server;
let baseUrl;

const patch = (obj, key, fn) => { stubs.push({ obj, key, orig: obj[key] }); obj[key] = fn; };
const wrapDoc = (store, doc) => ({
  ...doc,
  toObject() { return { ...this }; },
  async save() {
    const idx = store.findIndex((item) => String(item._id) === String(this._id));
    if (idx >= 0) store[idx] = this;
    else store.push(this);
    return this;
  },
});

function matchesFilter(doc, filter = {}) {
  for (const [k, v] of Object.entries(filter)) {
    if (k === '$or') {
      if (!v.some((c) => matchesFilter(doc, c))) return false;
      continue;
    }
    const val = k.includes('.') ? k.split('.').reduce((o, p) => o?.[p], doc) : doc[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof mongoose.Types.ObjectId)) {
      if ('$in' in v && !v.$in.map(String).includes(String(val))) return false;
      if ('$nin' in v && v.$nin.map(String).includes(String(val))) return false;
      if ('$ne' in v && String(val ?? '') === String(v.$ne ?? '')) return false;
      if ('$exists' in v && Boolean(val !== undefined) !== v.$exists) return false;
    } else if (v === null) {
      if (val !== null && val !== undefined) return false;
    } else if (String(val ?? '') !== String(v)) return false;
  }
  return true;
}

const reqJson = async (urlPath, actor, { method = 'GET', body } = {}) => {
  const token = generateAccessToken({ _id: actor._id, id: actor._id, role: actor.role, name: actor.name });
  const headers = { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json() };
};

const selectBundle = (studentIds, sessionCount = 8) => reqJson('/api/subscriptions/select-family-bundle', users.get(gId), {
  method: 'POST', body: { planKey: 'mini', studentIds, sessionCount },
});
const payBundle = (bId, ref, file, preferredTeacherId) => reqJson(`/api/payments/subscription-bundle/${bId}/manual`, users.get(gId), {
  method: 'POST', body: { method: 'instapay', transferReference: ref, proofReference: `uploads/payment-proof/${gId}/${file}`, preferredTeacherId },
});

before(async () => {
  subsStore.push(
    wrapDoc(subsStore, { _id: oid(), student: activeKidId, planKey: 'mini', section: 'men_children', sessionCount: 8, sessionsRemaining: 8, status: 'active', totalAmountMinor: 28000, currency: 'EGP' }),
    wrapDoc(subsStore, { _id: oid(), student: boy6Id, planKey: 'mini', section: 'men_children', sessionCount: 8, sessionsRemaining: 8, status: 'pending_payment', renewalOf: null, familyBundleId: 'fb_old000000000001', bundleGuardian: gId, bundleSize: 2, totalAmountMinor: 28000, currency: 'EGP' }),
    wrapDoc(subsStore, { _id: oid(), student: oldSibId, planKey: 'mini', section: 'men_children', sessionCount: 8, sessionsRemaining: 8, status: 'pending_payment', renewalOf: null, familyBundleId: 'fb_old000000000001', bundleGuardian: gId, bundleSize: 2, totalAmountMinor: 28000, currency: 'EGP' })
  );

  patch(mongoose, 'startSession', async () => ({ async withTransaction(fn) { return fn(); }, async endSession() {} }));
  patch(User, 'findById', (id) => makeQ(users.get(String(id)) || null));
  patch(User, 'find', (f = {}) => makeQ(Array.from(users.values()).filter((u) => matchesFilter(u, f))));
  patch(User, 'updateOne', async () => ({ acknowledged: true, modifiedCount: 1 }));
  patch(User, 'exists', async () => null);
  patch(Guardian, 'findOne', (f = {}) => {
    if (String(f.user) !== gId) return makeQ(null);
    if (f['children.student'] && !linkedIds.includes(String(f['children.student']))) return makeQ(null);
    return makeQ({ _id: 'g-doc', user: gId, isActive: true, children: linkedIds.map((sid) => ({ student: sid, permissions: { approveEnrollments: true, viewProgress: true, viewAttendance: true } })) });
  });
  patch(Teacher, 'findOne', (f = {}) => {
    const id = String(f._id || '');
    if (id === teacherId) return makeQ({ _id: teacherId, user: teacherUserId, status: 'approved', isVerified: true, personalInfo: { fullName: 'الشيخ محمود', gender: 'male' } });
    if (id === femaleTeacherId) return makeQ({ _id: femaleTeacherId, user: oid(), status: 'approved', isVerified: true, personalInfo: { fullName: 'المعلمة عائشة', gender: 'female' } });
    return makeQ(null);
  });

  patch(StudentSubscription, 'findOne', (f = {}) => makeQ(subsStore.find((s) => matchesFilter(s, f)) || null));
  patch(StudentSubscription, 'findById', (id) => makeQ(subsStore.find((s) => String(s._id) === String(id)) || null));
  patch(StudentSubscription, 'find', (f = {}) => makeQ(subsStore.filter((s) => matchesFilter(s, f))));
  patch(StudentSubscription, 'exists', (f = {}) => { const hit = subsStore.find((s) => matchesFilter(s, f)); return makeQ(hit ? { _id: hit._id } : null); });
  patch(StudentSubscription, 'findOneAndUpdate', async (f, upd) => {
    const existing = subsStore.find((s) => matchesFilter(s, f));
    if (existing) { Object.assign(existing, upd.$set || {}); return existing; }
    const created = wrapDoc(subsStore, { _id: oid(), ...(upd.$setOnInsert || {}), ...(upd.$set || {}), renewalOf: null });
    subsStore.push(created);
    return created;
  });
  patch(StudentSubscription, 'updateOne', async (f, upd) => {
    const t = subsStore.find((s) => matchesFilter(s, f));
    if (!t) return { modifiedCount: 0 };
    if (upd.$set) Object.assign(t, upd.$set);
    if (upd.$unset) Object.keys(upd.$unset).forEach((k) => { delete t[k]; });
    return { modifiedCount: 1 };
  });
  patch(StudentSubscription, 'updateMany', async (f, upd) => {
    let n = 0;
    subsStore.forEach((s) => { if (matchesFilter(s, f)) { if (upd.$set) Object.assign(s, upd.$set); n += 1; } });
    return { modifiedCount: n };
  });

  patch(Payment, 'ensureProviderReferencePartialIndex', async () => false);
  patch(Payment, 'findOne', (f = {}) => makeQ(paymentsStore.find((p) => matchesFilter(p, f)) || null));
  patch(Payment, 'findById', (id) => makeQ(paymentsStore.find((p) => String(p._id) === String(id)) || null));
  patch(Payment, 'create', async (docs) => (Array.isArray(docs) ? docs : [docs]).map((d) => {
    const w = wrapDoc(paymentsStore, { _id: oid(), refundedAmountMinor: 0, refunds: [], ...d });
    paymentsStore.push(w);
    return w;
  }));

  patch(GroupCircle, 'create', async (docs) => (Array.isArray(docs) ? docs : [docs]).map((d) => {
    const c = { _id: oid(), students: [], ...d, async save() { return this; } };
    circlesStore.push(c);
    return c;
  }));
  patch(GroupCircle, 'findOne', (f = {}) => makeQ(circlesStore.find((c) => matchesFilter(c, f)) || null));
  patch(GroupCircle, 'updateOne', async (f, upd) => {
    const c = circlesStore.find((item) => matchesFilter(item, f));
    if (c && upd.$pull?.students) c.students = c.students.filter((sid) => String(sid) !== String(upd.$pull.students));
    return { modifiedCount: c ? 1 : 0 };
  });

  patch(Session, 'findOne', () => makeQ(null));
  patch(Session, 'updateMany', async () => ({ modifiedCount: 0 }));
  patch(Notification, 'create', async (d) => ({ _id: oid(), ...d }));
  patch(Notification, 'createAndSend', async (_u, d) => ({ _id: oid(), ...d }));
  patch(objectStorage, 'isOwnedObjectReference', (ref, purpose, uid) => String(ref).includes(`uploads/${purpose}/${uid}/`));
  patch(objectStorage, 'getPrivateObject', async () => null);
  patch(analyticsIntel, 'markVisitorSubscribed', async () => null);
  patch(AdminAuditLog, 'create', async (docs) => {
    if (forceAuditFail) throw new Error('audit db down');
    return Array.isArray(docs) ? docs.map((d) => ({ _id: oid(), ...d })) : { _id: oid(), ...docs };
  });

  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const { obj, key, orig } of stubs.reverse()) obj[key] = orig;
  if (server) await new Promise((r) => server.close(r));
});

let bundleId = '';
let subIds = [];

test('select-family-bundle enforces safeguarding, conflicts, old bundle cleanup, and bundle read RBAC', async () => {
  const guardian = users.get(gId);
  const badPlan = await reqJson('/api/subscriptions/select-family-bundle', guardian, {
    method: 'POST', body: { planKey: 'focused', studentIds: [boy6Id, girl10Id], sessionCount: 8 },
  });
  assert.equal(badPlan.status, 400);
  assert.equal(badPlan.json.code, 'FAMILY_BUNDLE_PLAN_INVALID');

  const badSize = await selectBundle([boy6Id]);
  assert.equal(badSize.status, 400);
  assert.equal(badSize.json.code, 'FAMILY_BUNDLE_SIZE_INVALID');

  const mixedAge = await selectBundle([boy6Id, adult19Id]);
  assert.equal(mixedAge.status, 400);
  assert.equal(mixedAge.json.code, 'SIBLING_BUNDLE_AGE_GROUP_MISMATCH');

  const teenMixed = await selectBundle([boy14Id, girl10Id]);
  assert.equal(teenMixed.status, 400);
  assert.equal(teenMixed.json.code, 'SIBLING_BUNDLE_SAFEGUARDING_SPLIT');

  const conflict = await selectBundle([boy6Id, activeKidId]);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.code, 'STUDENT_HAS_ACTIVE_SUBSCRIPTION');
  assert.equal(conflict.json.conflictingStudentId, activeKidId);

  const ok = await selectBundle([boy6Id, girl10Id]);
  assert.equal(ok.status, 201);
  assert.equal(ok.json.section, 'men_children');
  assert.equal(ok.json.bundleTotalAmountMinor, ok.json.perStudentTotalAmountMinor * 2);
  bundleId = ok.json.familyBundleId;
  subIds = ok.json.subscriptions.map((s) => String(s._id));

  const stale = subsStore.find((s) => String(s.student) === oldSibId);
  assert.equal(stale.familyBundleId, null);
  assert.equal(stale.bundleSize, null);

  assert.equal((await reqJson(`/api/subscriptions/bundle/${bundleId}`, guardian)).status, 200);
  assert.equal((await reqJson(`/api/subscriptions/bundle/${bundleId}`, users.get(strangerGId))).status, 403);
});

test('manual bundle payment review (tampered 409, reject, approve), kids_mixed placement, and fail-closed refund', async () => {
  const pay1 = await payBundle(bundleId, 'INSTA-FAM-9001', 'r1.png', teacherId);
  assert.equal(pay1.status, 201);
  assert.equal(subsStore.filter((s) => subIds.includes(String(s._id))).every((s) => s.status === 'payment_review'), true);

  const pDoc = paymentsStore.find((p) => String(p._id) === pay1.json.paymentId);
  const realMinor = pDoc.amountMinor;
  pDoc.amountMinor = realMinor - 100;
  await assert.rejects(
    () => processManualPaymentReview({ paymentId: pay1.json.paymentId, adminId, action: 'approve' }),
    (err) => err.code === 'PAYMENT_AMOUNT_MISMATCH' && err.status === 409
  );
  pDoc.amountMinor = realMinor;

  const rej = await processManualPaymentReview({ paymentId: pay1.json.paymentId, adminId, action: 'reject', note: 'إيصال غير واضح' });
  assert.equal(rej.paymentStatus, 'failed');
  assert.equal(subsStore.filter((s) => subIds.includes(String(s._id))).every((s) => s.status === 'pending_payment'), true);

  const pay2 = await payBundle(bundleId, 'INSTA-FAM-9002', 'r2.png', teacherId);
  assert.equal(pay2.status, 201);

  const appr = await processManualPaymentReview({ paymentId: pay2.json.paymentId, adminId, action: 'approve', note: 'تم التحقق' });
  assert.equal(appr.paymentStatus, 'succeeded');
  assert.equal(appr.bundleSubscriptionIds.length, 2);
  assert.equal(subsStore.filter((s) => subIds.includes(String(s._id))).every((s) => s.status === 'awaiting_placement'), true);

  const placed1 = await placeSubscription({ subscriptionId: subIds[0], circleName: 'حلقة عمر وسلمى' });
  const circle = circlesStore.find((c) => String(c._id) === placed1.circleId);
  assert.equal(circle.gender, 'kids_mixed');
  const placed2 = await placeSubscription({ subscriptionId: subIds[1], existingCircleId: placed1.circleId });
  assert.equal(placed2.circleId, placed1.circleId);
  assert.equal(circle.students.length, 2);

  forceAuditFail = true;
  await assert.rejects(
    () => processPaymentRefund({ paymentId: pay2.json.paymentId, refundReference: 'REV-001', reason: 'استرداد تجريبي يفشل بالتدقيق', adminUserId: adminId }),
    (err) => err.code === 'AUDIT_LOG_REQUIRED'
  );
  assert.equal(paymentsStore.find((p) => String(p._id) === pay2.json.paymentId).status, 'succeeded');
  assert.equal(circle.students.length, 2);

  forceAuditFail = false;
  const ref = await processPaymentRefund({ paymentId: pay2.json.paymentId, refundReference: 'REV-002', reason: 'استرداد كامل لباقة العيلة بطلب ولي الأمر', adminUserId: adminId });
  assert.equal(ref.status, 'refunded');
  assert.equal(ref.droppedSessions, 16);
  assert.equal(subsStore.filter((s) => subIds.includes(String(s._id))).every((s) => s.status === 'cancelled'), true);
  assert.equal(circle.students.length, 0);
});

test('family bundle placement aligns boys<=12 with female teacher (kids_mixed), rejects boys 13+ with female teacher, and places 10+14 brothers together', async () => {
  const kidsBoys = await selectBundle([boy6Id, boy10Id]);
  assert.equal(kidsBoys.status, 201);
  const b1Subs = kidsBoys.json.subscriptions.map((s) => String(s._id));
  const payFemaleOk = await payBundle(kidsBoys.json.familyBundleId, 'INSTA-FAM-9010', 'r10.png', femaleTeacherId);
  assert.equal(payFemaleOk.status, 201);
  await processManualPaymentReview({ paymentId: payFemaleOk.json.paymentId, adminId, action: 'approve' });
  const p1 = await placeSubscription({ subscriptionId: b1Subs[0], circleName: 'براعم عمر ومعاذ' });
  const c1 = circlesStore.find((c) => String(c._id) === p1.circleId);
  assert.equal(c1.gender, 'kids_mixed');
  const p2 = await placeSubscription({ subscriptionId: b1Subs[1], existingCircleId: p1.circleId });
  assert.equal(p2.circleId, p1.circleId);
  assert.equal(c1.students.length, 2);
  subsStore.filter((s) => b1Subs.includes(String(s._id))).forEach((s) => { s.status = 'cancelled'; });

  const teenBoys = await selectBundle([boy10Id, boy14Id]);
  assert.equal(teenBoys.status, 201);
  const b2Id = teenBoys.json.familyBundleId;
  const b2Subs = teenBoys.json.subscriptions.map((s) => String(s._id));
  const payFemaleReject = await payBundle(b2Id, 'INSTA-FAM-9011', 'r11.png', femaleTeacherId);
  assert.equal(payFemaleReject.status, 400);
  assert.equal(payFemaleReject.json.code, 'MALE_TEACHER_REQUIRED_FOR_BOYS_13_PLUS');

  const payMaleOk = await payBundle(b2Id, 'INSTA-FAM-9012', 'r12.png', teacherId);
  assert.equal(payMaleOk.status, 201);
  await processManualPaymentReview({ paymentId: payMaleOk.json.paymentId, adminId, action: 'approve' });
  const tp1 = await placeSubscription({ subscriptionId: b2Subs[0], circleName: 'حلقة معاذ ويوسف' });
  const c2 = circlesStore.find((c) => String(c._id) === tp1.circleId);
  assert.equal(c2.gender, 'boys');
  const tp2 = await placeSubscription({ subscriptionId: b2Subs[1], existingCircleId: tp1.circleId });
  assert.equal(tp2.circleId, tp1.circleId);
  assert.equal(c2.students.length, 2);

  // (C) Fail-closed missing studentDoc (403) + invalid sub amount (409) on manual bundle submit
  subsStore.filter((s) => b2Subs.includes(String(s._id))).forEach((s) => { s.status = 'pending_payment'; });
  const savedBoy14 = users.get(boy14Id);
  users.delete(boy14Id);
  const missingStudentRes = await payBundle(b2Id, 'INSTA-FAM-9013', 'r13.png', teacherId);
  users.set(boy14Id, savedBoy14);
  assert.equal(missingStudentRes.status, 403);
  assert.equal(missingStudentRes.json.code, 'STUDENT_ACCOUNT_UNAVAILABLE');

  const subToTamper = subsStore.find((s) => String(s._id) === b2Subs[0]);
  const origMinor = subToTamper.totalAmountMinor;
  subToTamper.totalAmountMinor = -50;
  const badAmtRes = await payBundle(b2Id, 'INSTA-FAM-9014', 'r14.png', teacherId);
  subToTamper.totalAmountMinor = origMinor;
  assert.equal(badAmtRes.status, 409);
  assert.equal(badAmtRes.json.code, 'INVALID_BUNDLE_TOTAL');
});
