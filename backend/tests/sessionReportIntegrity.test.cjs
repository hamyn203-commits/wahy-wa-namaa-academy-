'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'session-report-integrity-tests-secret-123456';

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const ChatMessage = require('../models/ChatMessage');
const SessionReportDelivery = require('../models/SessionReportDelivery');
const Guardian = require('../models/Guardian');
const whatsapp = require('../services/whatsapp');
const scheduler = require('../services/scheduler');
const chatService = require('../services/chatService');
const sessionsRouter = require('../routes/sessions');
const {
  createReportCardClientId,
  createReportFingerprint,
  STALE_SENDING_AFTER_MS,
} = require('../services/sessionReportDelivery');

function oid() {
  return new mongoose.Types.ObjectId();
}

function query(value) {
  const chain = {
    select() { return chain; },
    populate() { return chain; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return chain;
}

async function startFixture(t) {
  const teacherUserId = oid();
  const teacherId = oid();
  const studentId = oid();
  const otherStudentId = oid();
  const guardianUserId = oid();
  const sessionId = oid();
  const teacherToken = generateAccessToken({ id: String(teacherUserId), role: 'teacher' });
  const events = [];
  const waCalls = [];
  const chatCalls = [];
  const deliveries = new Map();
  const sessionWrites = [];
  let waSendGate = null;
  let waSendEntered = null;
  let saveCount = 0;
  let saveAttempts = 0;
  let failSaveAt = 0;
  let waResult = { success: true };
  let sessionLoadBarrier = null;
  const teacher = {
    _id: teacherId, user: teacherUserId, status: 'approved', isVerified: true,
    personalInfo: { fullName: 'Test Teacher' },
  };
  const users = new Map([
    [String(teacherUserId), { _id: teacherUserId, name: 'Teacher', role: 'teacher', isActive: true, refreshTokenVersion: 0 }],
    [String(studentId), { _id: studentId, name: 'Student One', phone: '+201001234567' }],
    [String(otherStudentId), { _id: otherStudentId, name: 'Student Two', phone: '+201001234567' }],
  ]);
  let persisted = {
    _id: sessionId,
    teacher: teacherId,
    type: 'group_circle',
    status: 'completed',
    scheduledAt: new Date(Date.now() - 60_000),
    attendance: [
      { student: studentId, status: 'attended' },
      { student: otherStudentId, status: 'attended' },
    ],
    studentReports: [],
    __v: 0,
  };
  const originals = {
    readyState: mongoose.connection.readyState,
    userFindById: User.findById,
    teacherFindOne: Teacher.findOne,
    teacherFindById: Teacher.findById,
    sessionFindById: Session.findById,
    sessionUpdateOne: Session.updateOne,
    sessionExists: Session.exists,
    deliveryCreate: SessionReportDelivery.create,
    deliveryFindById: SessionReportDelivery.findById,
    deliveryFindOneAndUpdate: SessionReportDelivery.findOneAndUpdate,
    deliveryUpdateOne: SessionReportDelivery.updateOne,
    guardianFind: Guardian.find,
    sendSessionReport: whatsapp.sendSessionReport,
    resolveGuardianOrStudentPhone: scheduler.resolveGuardianOrStudentPhone,
    publishAutomatedConversationCard: chatService.publishAutomatedConversationCard,
  };
  t.after(() => {
    Object.defineProperty(mongoose.connection, 'readyState', { value: originals.readyState, configurable: true });
    User.findById = originals.userFindById;
    Teacher.findOne = originals.teacherFindOne;
    Teacher.findById = originals.teacherFindById;
    Session.findById = originals.sessionFindById;
    Session.updateOne = originals.sessionUpdateOne;
    Session.exists = originals.sessionExists;
    SessionReportDelivery.create = originals.deliveryCreate;
    SessionReportDelivery.findById = originals.deliveryFindById;
    SessionReportDelivery.findOneAndUpdate = originals.deliveryFindOneAndUpdate;
    SessionReportDelivery.updateOne = originals.deliveryUpdateOne;
    Guardian.find = originals.guardianFind;
    whatsapp.sendSessionReport = originals.sendSessionReport;
    scheduler.resolveGuardianOrStudentPhone = originals.resolveGuardianOrStudentPhone;
    chatService.publishAutomatedConversationCard = originals.publishAutomatedConversationCard;
  });

  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
  User.findById = (id) => query(users.get(String(id)) || null);
  Teacher.findOne = ({ user } = {}) => query(String(user) === String(teacherUserId) ? teacher : null);
  Teacher.findById = (id) => query(String(id) === String(teacherId) ? teacher : null);
  SessionReportDelivery.create = async (record) => {
    if (deliveries.has(record._id)) {
      const error = new Error('duplicate delivery key');
      error.code = 11000;
      throw error;
    }
    const saved = { ...record };
    deliveries.set(record._id, saved);
    return saved;
  };
  SessionReportDelivery.findById = (id) => ({
    lean: async () => deliveries.get(String(id)) || null,
  });
  SessionReportDelivery.findOneAndUpdate = async (filter, update) => {
    const record = deliveries.get(String(filter._id));
    if (!record || record.status !== filter.status) return null;
    Object.assign(record, update.$set);
    record.attempts += update.$inc?.attempts || 0;
    return record;
  };
  SessionReportDelivery.updateOne = async (filter, update) => {
    const record = deliveries.get(String(filter._id));
    const statusMatches = filter.status === undefined
      || (typeof filter.status === 'object'
        ? filter.status.$in?.includes(record?.status)
        : record?.status === filter.status);
    if (!record || !statusMatches || (filter.claimToken && record.claimToken !== filter.claimToken)) {
      return { modifiedCount: 0 };
    }
    if (filter.lastAttemptAt?.$lt && !(record.lastAttemptAt < filter.lastAttemptAt.$lt)) {
      return { modifiedCount: 0 };
    }
    Object.assign(record, update.$set);
    for (const key of Object.keys(update.$unset || {})) delete record[key];
    return { modifiedCount: 1 };
  };
  Session.findById = (id) => {
    if (String(id) !== String(sessionId)) return query(null);
    const document = new Session(persisted);
    document.save = async function saveMock() {
      saveAttempts += 1;
      await this.validate();
      if (saveAttempts === failSaveAt) throw new Error('mock database write failed');
      persisted = this.toObject();
      saveCount += 1;
      events.push('save');
      return this;
    };
    if (sessionLoadBarrier) {
      const barrier = sessionLoadBarrier;
      barrier.readers += 1;
      if (barrier.readers === 2) {
        sessionLoadBarrier = null;
        barrier.release();
      }
      return {
        select() { return this; },
        populate() { return this; },
        lean() { return barrier.promise.then(() => document); },
        then(resolve, reject) { return barrier.promise.then(() => document).then(resolve, reject); },
        catch(reject) { return barrier.promise.then(() => document).catch(reject); },
      };
    }
    return query(document);
  };
  Session.updateOne = async (filter, update) => {
    if (String(filter._id) !== String(sessionId)) return { modifiedCount: 0 };
    sessionWrites.push({ filterVersion: filter.__v, persistedVersion: persisted.__v, hasOr: Array.isArray(filter.$or) });
    const hasVersionCondition = Number.isInteger(filter.__v) || Array.isArray(filter.$or);
    const versionMatches = !hasVersionCondition
      || (Number.isInteger(filter.__v)
        ? Number(persisted.__v || 0) === filter.__v
        : filter.$or.some((condition) => (
          condition.__v?.$exists === false ? persisted.__v == null : Number(persisted.__v || 0) === 0
        )));
    if (!versionMatches) return { modifiedCount: 0 };

    const nextSession = new Session(persisted);
    const reportMatch = filter.studentReports?.$elemMatch;
    if (reportMatch) {
      const reportIndex = (persisted.studentReports || []).findIndex((entry) => (
        String(entry.student) === String(reportMatch.student)
        && entry.reportVersion === reportMatch.reportVersion
      ));
      if (reportIndex < 0) return { modifiedCount: 0 };
      for (const [path, value] of Object.entries(update.$set || {})) {
        const match = path.match(/^studentReports\.\$\.(.+)$/);
        if (match) nextSession.studentReports[reportIndex][match[1]] = value;
      }
    } else {
      nextSession.studentReports = update.$set.studentReports;
    }

    saveAttempts += 1;
    await nextSession.validate();
    if (saveAttempts === failSaveAt) throw new Error('mock database write failed');
    if (hasVersionCondition && (
      (Number.isInteger(filter.__v) && Number(persisted.__v || 0) !== filter.__v)
      || (Array.isArray(filter.$or) && Number(persisted.__v || 0) !== 0)
    )) return { modifiedCount: 0 };
    nextSession.__v = Number(persisted.__v || 0) + Number(update.$inc?.__v || 0);
    persisted = nextSession.toObject();
    saveCount += 1;
    events.push('save');
    return { modifiedCount: 1 };
  };
  Session.exists = async (filter) => {
    if (String(filter._id) !== String(sessionId)) return null;
    const reportMatch = filter.studentReports?.$elemMatch;
    if (!reportMatch) return null;
    return (persisted.studentReports || []).some((entry) => (
      String(entry.student) === String(reportMatch.student)
      && entry.reportVersion === reportMatch.reportVersion
    )) ? { _id: sessionId } : null;
  };
  Guardian.find = () => query([{ _id: oid(), user: guardianUserId }]);
  scheduler.resolveGuardianOrStudentPhone = async () => '+201001234567';
  whatsapp.sendSessionReport = async (_session, student, report, phone) => {
    events.push('whatsapp:' + student._id);
    waCalls.push({
      studentId: String(student._id), report, phone,
      persistedReports: JSON.parse(JSON.stringify(persisted.studentReports)),
    });
    if (waSendEntered) waSendEntered();
    if (waSendGate) await waSendGate;
    return waResult;
  };
  chatService.publishAutomatedConversationCard = async (payload) => {
    events.push('chat:' + payload.studentId);
    chatCalls.push({ ...payload, persistedReportCount: persisted.studentReports.length });
    return { _id: oid() };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/sessions', sessionsRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();

  async function postBody(body) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/sessions/' + sessionId + '/report', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + teacherToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  return {
    events, waCalls, chatCalls, deliveries, sessionWrites, postBody,
    post: (studentReports) => postBody({ studentReports }),
    ids: { studentId, otherStudentId, sessionId },
    get session() { return persisted; },
    get reports() { return persisted.studentReports; },
    get saveCount() { return saveCount; },
    set waResult(value) { waResult = value; },
    set waSendGate(value) { waSendGate = value; },
    set waSendEntered(value) { waSendEntered = value; },
    set failSaveAt(value) { failSaveAt = value; },
    syncNextSessionLoads() {
      let release;
      const promise = new Promise((resolve) => { release = resolve; });
      sessionLoadBarrier = { readers: 0, promise, release };
    },
  };
}

const reportFor = (student) => ({
  student: String(student), memorizationScore: 9, tajweedScore: 8,
  surahRecited: 'Al-Mulk', fromAyah: 1, toAyah: 10,
  nextHomework: 'Review verses 1-10',
});

test('report delivery fingerprint stays compatible with existing durable claims', () => {
  const input = {
    sessionId: 'session-1',
    studentId: 'student-1',
    recipientPhone: '+201234567890',
    report: { memorizationScore: 9, notes: '', surahRecited: 'Al-Mulk' },
  };
  const canonicalReport = [
    ['memorizationScore', 9],
    ['tajweedScore', null],
    ['surahRecited', 'Al-Mulk'],
    ['fromAyah', null],
    ['toAyah', null],
    ['nextHomework', null],
    ['notes', ''],
  ];
  const expected = createHash('sha256')
    .update(JSON.stringify(['session-1', 'student-1', '+201234567890', canonicalReport]))
    .digest('hex');

  assert.equal(createReportFingerprint(input), expected);
  assert.match(createReportCardClientId({ ...input, guardianUserId: 'guardian-1' }), /^session_report_[a-f0-9]{64}$/);
  assert.notEqual(
    createReportCardClientId({ ...input, guardianUserId: 'guardian-1' }),
    createReportCardClientId({ ...input, guardianUserId: 'guardian-2' })
  );
});

test('invalid later recipient rejects the batch without persistence or notifications', async (t) => {
  const fixture = await startFixture(t);
  const response = await fixture.post([reportFor(fixture.ids.studentId), reportFor(oid())]);
  assert.equal(response.status, 403);
  assert.equal(fixture.saveCount, 0);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
  assert.equal(fixture.reports.length, 0);
});

test('missing later user rejects the batch without persistence or notifications', async (t) => {
  const fixture = await startFixture(t);
  const missingId = oid();
  fixture.session.attendance.push({ student: missingId, status: 'attended' });
  const response = await fixture.post([reportFor(fixture.ids.studentId), reportFor(missingId)]);
  assert.equal(response.status, 404);
  assert.equal(fixture.saveCount, 0);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
  assert.equal(fixture.reports.length, 0);
});

test('the whole report batch is persisted before either notification channel runs', async (t) => {
  const fixture = await startFixture(t);
  const response = await fixture.post([reportFor(fixture.ids.studentId), reportFor(fixture.ids.otherStudentId)]);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(fixture.events[0], 'save');
  assert.equal(fixture.waCalls.length, 2);
  assert.equal(fixture.chatCalls.length, 2);
  assert.ok(fixture.waCalls.every((call) => call.persistedReports.length === 2));
  assert.ok(fixture.chatCalls.every((call) => call.persistedReportCount === 2));
  assert.ok(fixture.chatCalls.every((call) => call.activityCard.cardType === 'session_summary'));
  assert.ok(fixture.chatCalls.every((call) => call.activityCard.surahRecited === 'Al-Mulk'));
  assert.ok(fixture.chatCalls.every((call) => call.activityCard.fromAyah === 1 && call.activityCard.toAyah === 10));
  const cardDocument = new ChatMessage({
    conversation: oid(),
    seq: 1,
    clientId: 'session-report-card-contract',
    sender: oid(),
    senderRole: 'teacher',
    kind: 'session_summary',
    activityCard: fixture.chatCalls[0].activityCard,
  });
  assert.equal(cardDocument.validateSync(), undefined);
  assert.equal(response.body.success, true);
  assert.equal(response.body.dispatchSummary.length, 2);
  assert.doesNotMatch(JSON.stringify(response.body), /201001234567|whatsappPhone/);
});

test('invalid score in a later report cannot notify anyone or persist part of the batch', async (t) => {
  const fixture = await startFixture(t);
  const response = await fixture.post([
    reportFor(fixture.ids.studentId),
    { ...reportFor(fixture.ids.otherStudentId), memorizationScore: 11 },
  ]);
  assert.equal(response.status, 400);
  assert.equal(fixture.saveCount, 0);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
  assert.equal(fixture.reports.length, 0);
});

test('failed initial persistence prevents all notification side effects', async (t) => {
  const fixture = await startFixture(t);
  fixture.failSaveAt = 1;
  const response = await fixture.post([reportFor(fixture.ids.studentId)]);
  assert.equal(response.status, 400);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
  assert.equal(fixture.reports.length, 0);
});

test('unchanged report retry skips acknowledged WhatsApp delivery and preserves its sent timestamp', async (t) => {
  const fixture = await startFixture(t);
  const batch = [reportFor(fixture.ids.studentId)];
  const first = await fixture.post(batch);
  assert.equal(first.status, 200);
  assert.equal(fixture.waCalls.length, 1);
  const sentAt = new Date(fixture.reports[0].sentAt).getTime();
  const second = await fixture.post(batch);
  assert.equal(second.status, 200);
  assert.equal(fixture.waCalls.length, 1);
  assert.equal(fixture.reports.length, 1);
  assert.equal(new Date(fixture.reports[0].sentAt).getTime(), sentAt);
  assert.equal(second.body.dispatchSummary[0].sentToWhatsApp, true);
  assert.equal(fixture.chatCalls[0].clientId, fixture.chatCalls[1].clientId);
});

test('failed provider result leaves durable report data and permits delivery retry', async (t) => {
  const fixture = await startFixture(t);
  fixture.waResult = { success: false };
  const batch = [reportFor(fixture.ids.studentId)];
  const first = await fixture.post(batch);
  assert.equal(first.status, 200);
  assert.equal(fixture.reports[0].sentToWhatsApp, false);
  fixture.waResult = { success: true };
  const second = await fixture.post(batch);
  assert.equal(second.status, 200);
  assert.equal(fixture.waCalls.length, 2);
  assert.equal(fixture.reports[0].sentToWhatsApp, true);
});

for (const settlementFailure of ['write rejected', 'write threw']) {
  test(`provider success stays unconfirmed when WhatsApp acknowledgment ${settlementFailure}`, async (t) => {
    const fixture = await startFixture(t);
    const originalUpdateOne = SessionReportDelivery.updateOne;
    SessionReportDelivery.updateOne = async (filter, update) => {
      if (update?.$set?.status === 'sent') {
        if (settlementFailure === 'write threw') throw new Error('mock acknowledgment write failed');
        return { modifiedCount: 0 };
      }
      return originalUpdateOne(filter, update);
    };

    const response = await fixture.post([reportFor(fixture.ids.studentId)]);

    assert.equal(response.status, 200);
    assert.equal(fixture.waCalls.length, 1);
    assert.equal(fixture.reports[0].sentToWhatsApp, false);
    assert.equal(response.body.dispatchSummary[0].sentToWhatsApp, false);
    assert.equal(response.body.dispatchSummary[0].whatsappDeliveryStatus, 'unknown');
    assert.equal([...fixture.deliveries.values()][0].status, 'unknown');

    const retry = await fixture.post([reportFor(fixture.ids.studentId)]);
    assert.equal(retry.status, 200);
    assert.equal(retry.body.dispatchSummary[0].whatsappDeliveryStatus, 'unknown');
    assert.equal(fixture.waCalls.length, 1);
  });
}

test('changed report content can dispatch again without replacing unrelated reports', async (t) => {
  const fixture = await startFixture(t);
  await fixture.post([reportFor(fixture.ids.studentId), reportFor(fixture.ids.otherStudentId)]);
  const response = await fixture.post([{ ...reportFor(fixture.ids.studentId), notes: 'Updated feedback' }]);
  assert.equal(response.status, 200);
  assert.equal(fixture.waCalls.length, 3);
  assert.equal(fixture.reports.length, 2);
  assert.equal(fixture.reports.find((report) => String(report.student) === String(fixture.ids.studentId)).notes, 'Updated feedback');
  const studentCards = fixture.chatCalls.filter((call) => call.studentId === String(fixture.ids.studentId));
  assert.equal(studentCards.length, 2);
  assert.notEqual(studentCards[0].clientId, studentCards[1].clientId);
});

test('stale sending claims become unknown and are not retried automatically', async (t) => {
  const fixture = await startFixture(t);
  const report = { ...reportFor(fixture.ids.studentId), notes: '' };
  const fingerprint = createReportFingerprint({
    sessionId: fixture.ids.sessionId,
    studentId: fixture.ids.studentId,
    report,
    recipientPhone: '+201001234567',
  });
  const id = `session_report_${fixture.ids.sessionId}_${fixture.ids.studentId}_${fingerprint}`;
  fixture.deliveries.set(id, {
    _id: id,
    session: fixture.ids.sessionId,
    student: fixture.ids.studentId,
    fingerprint,
    status: 'sending',
    claimToken: 'previous-worker-token',
    attempts: 1,
    lastAttemptAt: new Date(Date.now() - STALE_SENDING_AFTER_MS - 1),
  });

  const response = await fixture.post([report]);

  assert.equal(response.status, 200);
  assert.equal(response.body.dispatchSummary[0].whatsappDeliveryStatus, 'unknown');
  assert.equal(fixture.deliveries.get(id).status, 'unknown');
  assert.equal(fixture.waCalls.length, 0);
});

test('concurrent different report edits allow one save and reject the stale version', async (t) => {
  const fixture = await startFixture(t);
  fixture.syncNextSessionLoads();
  const [first, second] = await Promise.all([
    fixture.post([{ ...reportFor(fixture.ids.studentId), notes: 'Version A' }]),
    fixture.post([{ ...reportFor(fixture.ids.studentId), notes: 'Version B' }]),
  ]);
  const statuses = [first.status, second.status].sort();

  assert.deepEqual(statuses, [200, 409], JSON.stringify(fixture.sessionWrites));
  assert.equal(fixture.reports.length, 1);
  assert.ok(['Version A', 'Version B'].includes(fixture.reports[0].notes));
  assert.equal(fixture.waCalls.length, 1);
  const conflict = first.status === 409 ? first : second;
  assert.equal(conflict.body.code, 'SESSION_REPORT_CONCURRENT_UPDATE');
});

test('an older in-flight delivery cannot overwrite or publish over a newer report', async (t) => {
  const fixture = await startFixture(t);
  let releaseFirstSend;
  let signalFirstSend;
  const firstSendEntered = new Promise((resolve) => { signalFirstSend = resolve; });
  fixture.waSendGate = new Promise((resolve) => { releaseFirstSend = resolve; });
  fixture.waSendEntered = signalFirstSend;

  const firstRequest = fixture.post([{ ...reportFor(fixture.ids.studentId), notes: 'Older report' }]);
  await firstSendEntered;
  fixture.waSendGate = null;
  const newerResponse = await fixture.post([{ ...reportFor(fixture.ids.studentId), notes: 'Current report' }]);
  releaseFirstSend();
  const olderResponse = await firstRequest;

  assert.equal(newerResponse.status, 200);
  assert.equal(olderResponse.status, 200);
  assert.equal(fixture.reports[0].notes, 'Current report');
  assert.equal(fixture.reports[0].sentToWhatsApp, true);
  const currentCards = fixture.chatCalls.filter((call) => call.studentId === String(fixture.ids.studentId));
  assert.equal(currentCards.length, 1);
  assert.equal(currentCards[0].activityCard.notes, 'Current report');
  assert.equal(olderResponse.body.dispatchSummary[0].deliveredToGuardianChat, false);
});

for (const invalid of [null, [], 'bad-row', {}]) {
  test('malformed later batch entry is rejected before side effects: ' + JSON.stringify(invalid), async (t) => {
    const fixture = await startFixture(t);
    const response = await fixture.post([reportFor(fixture.ids.studentId), invalid]);
    assert.equal(response.status, 400);
    assert.equal(fixture.saveCount, 0);
    assert.equal(fixture.waCalls.length, 0);
    assert.equal(fixture.chatCalls.length, 0);
  });
}

test('duplicate batch recipients are rejected before persistence or notification', async (t) => {
  const fixture = await startFixture(t);
  const response = await fixture.post([reportFor(fixture.ids.studentId), reportFor(fixture.ids.studentId)]);
  assert.equal(response.status, 400);
  assert.equal(fixture.saveCount, 0);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
});

test('single-report studentId alias works for a roster-only group student', async (t) => {
  const fixture = await startFixture(t);
  const response = await fixture.postBody({ studentId: String(fixture.ids.studentId), memorizationScore: 8 });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(String(fixture.reports[0].student), String(fixture.ids.studentId));
});

test('delivery-marker save failure retries persistence without resending an acknowledged report', async (t) => {
  const fixture = await startFixture(t);
  fixture.failSaveAt = 2;
  const batch = [reportFor(fixture.ids.studentId)];
  const first = await fixture.post(batch);
  assert.equal(first.status, 400);
  assert.equal(fixture.reports.length, 1);
  assert.equal(fixture.reports[0].sentToWhatsApp, false);
  assert.equal(fixture.waCalls.length, 1);
  const second = await fixture.post(batch);
  assert.equal(second.status, 200);
  assert.equal(fixture.waCalls.length, 1);
  assert.equal(fixture.reports[0].sentToWhatsApp, true);
  assert.equal(second.body.dispatchSummary[0].whatsappDeliveryStatus, 'sent');
});

test('unknown provider delivery is retained and is not automatically resent', async (t) => {
  const fixture = await startFixture(t);
  fixture.waResult = { success: false, deliveryUnknown: true, provider: 'whatsapp-cloud' };
  const batch = [reportFor(fixture.ids.studentId)];

  const first = await fixture.post(batch);
  const second = await fixture.post(batch);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.body.dispatchSummary[0].whatsappDeliveryStatus, 'unknown');
  assert.equal(second.body.dispatchSummary[0].whatsappDeliveryStatus, 'unknown');
  assert.equal(fixture.waCalls.length, 1);
  assert.equal([...fixture.deliveries.values()][0].status, 'unknown');
});

test('concurrent identical report submissions acquire one WhatsApp delivery claim', async (t) => {
  const fixture = await startFixture(t);
  fixture.syncNextSessionLoads();
  const batch = [reportFor(fixture.ids.studentId)];
  let releaseSend;
  let signalSendEntered;
  const sendEntered = new Promise((resolve) => { signalSendEntered = resolve; });
  fixture.waSendGate = new Promise((resolve) => { releaseSend = resolve; });
  fixture.waSendEntered = signalSendEntered;

  const firstRequest = fixture.post(batch);
  const secondRequest = fixture.post(batch);
  await sendEntered;
  releaseSend();
  const [firstResponse, secondResponse] = await Promise.all([firstRequest, secondRequest]);

  assert.equal(firstResponse.status, 200);
  assert.equal(secondResponse.status, 200);
  assert.equal(fixture.waCalls.length, 1);
  assert.equal(fixture.deliveries.size, 1);
});

test('failed first delivery-marker write stops later notifications while keeping the full batch saved', async (t) => {
  const fixture = await startFixture(t);
  fixture.failSaveAt = 2;
  const response = await fixture.post([reportFor(fixture.ids.studentId), reportFor(fixture.ids.otherStudentId)]);
  assert.equal(response.status, 400);
  assert.equal(fixture.reports.length, 2);
  assert.equal(fixture.waCalls.length, 1);
  assert.equal(fixture.chatCalls.length, 0);
});

test('future session report remains forbidden with no writes or notifications', async (t) => {
  const fixture = await startFixture(t);
  fixture.session.status = 'accepted';
  fixture.session.scheduledAt = new Date(Date.now() + 60_000);
  const response = await fixture.post([reportFor(fixture.ids.studentId)]);
  assert.equal(response.status, 409);
  assert.equal(response.body.code, 'SESSION_REPORT_NOT_READY');
  assert.equal(fixture.saveCount, 0);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
});

test('another teacher cannot save or notify session reports', async (t) => {
  const fixture = await startFixture(t);
  fixture.session.teacher = oid();
  const response = await fixture.post([reportFor(fixture.ids.studentId)]);
  assert.equal(response.status, 403);
  assert.equal(fixture.saveCount, 0);
  assert.equal(fixture.waCalls.length, 0);
  assert.equal(fixture.chatCalls.length, 0);
});

test('legacy single learner report still infers the student from the session', async (t) => {
  const fixture = await startFixture(t);
  fixture.session.type = 'regular';
  fixture.session.student = fixture.ids.studentId;
  const response = await fixture.postBody({ memorizationScore: 7, nextHomework: 'Review' });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(String(fixture.reports[0].student), String(fixture.ids.studentId));
});
