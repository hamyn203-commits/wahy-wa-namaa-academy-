'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');

process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const app = require('../app');
const TrialRequest = require('../models/TrialRequest');
const User = require('../models/User');
const Session = require('../models/Session');
const StudentSubscription = require('../models/StudentSubscription');
const scheduler = require('../services/scheduler');
const trialLifecycle = require('../services/trialLifecycle');
const { signTrialCompletionToken } = require('../utils/trialBooking');

function chainQuery(value) {
  const promise = Promise.resolve(value);
  const query = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    limit: () => query,
    lean: () => promise,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return query;
}

test('Trial scheduler sends 24h & 30m trial reminders, deduplicates against Session reminders, and sends 24h closing follow-up', async () => {
  const originals = {
    trialFind: TrialRequest.find,
    trialUpdateOne: TrialRequest.updateOne,
    trialFindOneAndUpdate: TrialRequest.findOneAndUpdate,
  };

  try {
    const trial24Id = '507f1f77bcf86cd799439201';
    const trialAlreadySessionRemindedId = '507f1f77bcf86cd799439202';
    const trial30Id = '507f1f77bcf86cd799439203';
    const trialClosingId = '507f1f77bcf86cd799439204';

    const updates = [];
    TrialRequest.updateOne = async (filter, updateDoc) => {
      updates.push({ filter, updateDoc });
      return { modifiedCount: 1 };
    };

    // 1. 24-hour trial reminders (one fresh, one already reminded via linked Session)
    TrialRequest.find = () => chainQuery([
      {
        _id: trial24Id,
        studentName: 'عمر خالد',
        whatsappPhone: '+201012345678',
        status: 'scheduled',
        scheduledSession: {
          _id: '507f1f77bcf86cd799439211',
          status: 'accepted',
          scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          meetingLink: '/live/trial_room_24',
          reminders: { dayBeforeSent: false },
        },
        assignedTeacher: { personalInfo: { fullName: 'الشيخ يوسف' } },
      },
      {
        _id: trialAlreadySessionRemindedId,
        studentName: 'سارة علي',
        whatsappPhone: '+201098765432',
        status: 'scheduled',
        scheduledSession: {
          _id: '507f1f77bcf86cd799439212',
          status: 'accepted',
          scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          meetingLink: '/live/trial_room_24b',
          reminders: { dayBeforeSent: true },
        },
      },
    ]);

    const sent24 = await scheduler.processTrial24HourReminders();
    assert.equal(sent24, 1, 'Should send 24h reminder only for trial not already reminded via Session');
    assert.equal(updates.length, 2, 'Should stamp both trials (1 deduped, 1 delivered)');

    // 2. 30-minute trial reminders
    updates.length = 0;
    TrialRequest.find = () => chainQuery([
      {
        _id: trial30Id,
        studentName: 'آدم محمود',
        whatsappPhone: '+201055556666',
        status: 'scheduled',
        scheduledSession: {
          _id: '507f1f77bcf86cd799439213',
          status: 'accepted',
          scheduledAt: new Date(Date.now() + 30 * 60 * 1000),
          meetingLink: '/live/trial_room_30',
          reminders: { halfHourSent: false },
        },
      },
    ]);

    const sent30 = await scheduler.processTrial30MinuteReminders();
    assert.equal(sent30, 1);
    assert.equal(updates[0].updateDoc.$set['reminders.halfHourSent'], true);

    // 3. 24-hour post-trial closing follow-up for completed, assessed, unpaid trial
    updates.length = 0;
    TrialRequest.find = () => chainQuery([
      {
        _id: trialClosingId,
        studentName: 'حفصة طارق',
        gender: 'female',
        whatsappPhone: '+966501112233',
        status: 'completed',
        assessment: {
          level: 'intermediate',
          recommendedTrack: 'memorization',
          recommendedPlanKey: 'private',
          recommendedSessionsPerMonth: 8,
          evaluatedAt: new Date(Date.now() - 26 * 60 * 60 * 1000),
        },
        assignedTeacher: { personalInfo: { fullName: 'الأستاذة هاجر' } },
      },
    ]);

    const sentClosing = await scheduler.processPostTrialClosingFollowUps();
    assert.equal(sentClosing, 1);
    assert.equal(updates[0].updateDoc.$set['reminders.closingFollowUp24hSent'], true);

    // 4. Idempotent assessment auto-delivery
    let claimCount = 0;
    TrialRequest.findOneAndUpdate = async () => {
      claimCount += 1;
      return claimCount === 1 ? { _id: trialClosingId } : null;
    };
    const firstDeliver = await trialLifecycle.deliverTrialAssessmentReady({
      _id: trialClosingId,
      studentName: 'حفصة طارق',
      whatsappPhone: '+966501112233',
      assessment: { level: 'intermediate', recommendedTrack: 'memorization' },
    });
    assert.equal(firstDeliver.attempted, true);
    assert.equal(firstDeliver.whatsappSent, true);

    const secondDeliver = await trialLifecycle.deliverTrialAssessmentReady({
      _id: trialClosingId,
      studentName: 'حفصة طارق',
      whatsappPhone: '+966501112233',
      assessment: { level: 'intermediate', recommendedTrack: 'memorization' },
    });
    assert.equal(secondDeliver.skippedAlreadyDelivered, true);
    assert.equal(secondDeliver.attempted, false);
  } finally {
    TrialRequest.find = originals.trialFind;
    TrialRequest.updateOne = originals.trialUpdateOne;
    TrialRequest.findOneAndUpdate = originals.trialFindOneAndUpdate;
  }
});

test('POST /api/trials/:id/direct-checkout enforces HMAC token, prevents account takeover, and activates + prepares checkout for guest', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function postJson(path, body) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Origin: 'https://wahywanamaa.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, headers: res.headers, data };
  }

  const originals = {
    trialFindById: TrialRequest.findById,
    userFindById: User.findById,
    userFindOne: User.findOne,
    userCreate: User.create,
    sessionUpdateOne: Session.updateOne,
    subFindOne: StudentSubscription.findOne,
    subFindOneAndUpdate: StudentSubscription.findOneAndUpdate,
  };

  try {
    const trialId = '507f1f77bcf86cd799439301';
    const teacherId = '507f1f77bcf86cd799439302';
    const validToken = signTrialCompletionToken(trialId);

    // 1. Invalid token -> 401
    const badTok = await postJson(`/api/trials/${trialId}/direct-checkout`, {
      completionToken: 'invalid-token',
      password: 'Password123!',
    });
    assert.equal(badTok.status, 401);
    assert.equal(badTok.data.code, 'TRACK_TOKEN_INVALID');

    // 2. Unassessed trial -> 409
    TrialRequest.findById = () => chainQuery({
      _id: trialId,
      status: 'scheduled',
      studentName: 'أحمد',
      gender: 'male',
      whatsappPhone: '+201011122233',
      assessment: {},
    });
    const unassessed = await postJson(`/api/trials/${trialId}/direct-checkout`, {
      completionToken: validToken,
      password: 'Password123!',
    });
    assert.equal(unassessed.status, 409);
    assert.equal(unassessed.data.code, 'TRIAL_ASSESSMENT_REQUIRED');

    // 3. Existing password-protected account -> 409 EXISTING_ACCOUNT_LOGIN_REQUIRED (no takeover!)
    const assessedTrial = {
      _id: trialId,
      status: 'completed',
      studentName: 'مريم محمود',
      gender: 'female',
      whatsappPhone: '+201099988877',
      email: 'mariam@example.com',
      assignedTeacher: { _id: teacherId, personalInfo: { gender: 'female' } },
      assessment: {
        level: 'intermediate',
        recommendedTrack: 'memorization',
        recommendedPlanKey: 'private',
        recommendedSessionsPerMonth: 8,
        evaluatedAt: new Date(),
      },
      save: async () => {},
    };
    TrialRequest.findById = () => chainQuery(assessedTrial);
    User.findOne = () => chainQuery({
      _id: '507f1f77bcf86cd799439310',
      role: 'student',
      email: 'mariam@example.com',
      mustChangePassword: false,
    });
    const takeoverAttempt = await postJson(`/api/trials/${trialId}/direct-checkout`, {
      completionToken: validToken,
      password: 'AttackerPassword123!',
    });
    assert.equal(takeoverAttempt.status, 409);
    assert.equal(takeoverAttempt.data.code, 'EXISTING_ACCOUNT_LOGIN_REQUIRED');
    assert.equal(takeoverAttempt.data.accessToken, undefined);

    // 4. Short password -> 400 PASSWORD_INVALID
    User.findOne = () => chainQuery(null);
    const weakPw = await postJson(`/api/trials/${trialId}/direct-checkout`, {
      completionToken: validToken,
      password: '123',
    });
    assert.equal(weakPw.status, 400);
    assert.equal(weakPw.data.code, 'PASSWORD_INVALID');

    // 5. Happy path: guest activates account + receives pending_payment subscription with locked teacher
    const createdStudentId = new mongoose.Types.ObjectId();
    const createdSubId = new mongoose.Types.ObjectId();
    let capturedUserDoc = null;
    let capturedSubUpdate = null;

    User.findOne = () => chainQuery(null);
    User.create = async (doc) => {
      capturedUserDoc = doc;
      return {
        ...doc,
        _id: createdStudentId,
        id: String(createdStudentId),
        toJSON() { return { ...doc, _id: createdStudentId }; },
      };
    };
    Session.updateOne = async () => ({ modifiedCount: 1 });
    StudentSubscription.findOne = () => chainQuery(null);
    StudentSubscription.findOneAndUpdate = async (_filter, updateDoc) => {
      capturedSubUpdate = updateDoc.$set;
      return { _id: createdSubId, ...updateDoc.$set };
    };

    const okRes = await postJson(`/api/trials/${trialId}/direct-checkout`, {
      completionToken: validToken,
      planKey: 'private',
      sessionCount: 12,
      password: 'StrongPassword2026!',
    });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.data.success, true);
    assert.ok(okRes.data.accessToken, 'Should return accessToken');
    assert.equal(okRes.data.user.password, undefined, 'Must never return password');
    assert.equal(okRes.data.subscriptionId, String(createdSubId));
    assert.equal(okRes.data.checkoutPath, `/payment/manual?subscription=${createdSubId}`);
    assert.equal(capturedUserDoc.enrollmentSection, 'ladies', 'Female trial must map to ladies section');
    assert.equal(String(capturedSubUpdate.preferredTeacher), teacherId, 'Must lock trial teacher onto subscription');
    assert.equal(capturedSubUpdate.sessionCount, 12);
    assert.ok(String(okRes.headers.get('set-cookie') || '').includes('HttpOnly'), 'Must set HttpOnly refresh cookie');
  } finally {
    TrialRequest.findById = originals.trialFindById;
    User.findById = originals.userFindById;
    User.findOne = originals.userFindOne;
    User.create = originals.userCreate;
    Session.updateOne = originals.sessionUpdateOne;
    StudentSubscription.findOne = originals.subFindOne;
    StudentSubscription.findOneAndUpdate = originals.subFindOneAndUpdate;
    await new Promise((resolve) => server.close(resolve));
  }
});
