'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_MODE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-wave5-smart-scheduling-pedagogy-12345';

const {
  localDateTimeToUtc,
  teacherAvailabilityDecision,
  overlaps,
  conflictsWithGroupCircles,
  generateTeacherSlotStarts,
  suggestAlternativeSlots,
} = require('../services/sessionScheduling');
const { buildStudentPedagogyBrief } = require('../services/quranPedagogyService');
const { generateAccessToken } = require('../middleware/auth');

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const TeacherTask = require('../models/TeacherTask');
const TeacherLedger = require('../models/TeacherLedger');
const Guardian = require('../models/Guardian');
const MushafProgress = require('../models/MushafProgress');

function oid() {
  return new mongoose.Types.ObjectId();
}

function chainable(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    limit() { return q; },
    skip() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

async function apiJson(port, method, urlPath, token, body) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'http://localhost:5173',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Smart Availability Engine honors vacation mode, date overrides, minNoticeHours, bufferMinutes, daily cap, and GroupCircle conflicts', () => {
  const baseTeacher = {
    availabilityTimezone: 'Africa/Cairo',
    availability: [
      { day: 'monday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'tuesday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
    ],
    availabilityRules: {
      bufferMinutes: 15,
      minNoticeHours: 3,
      maxDailySessions: 2,
      autoAcceptReturning: true,
      vacationMode: { enabled: true, from: '2026-10-12', to: '2026-10-13', reason: 'سفر' },
    },
    availabilityOverrides: [
      { date: '2026-10-19', unavailable: true, note: 'ارتباط خاص', slots: [] },
      { date: '2026-10-20', unavailable: false, note: 'ساعات مسائية خاصة', slots: [{ startTime: '20:00', endTime: '22:00' }] },
    ],
  };

  const now = localDateTimeToUtc('2026-10-12T10:00:00', 'Africa/Cairo');

  // 1) Vacation blocks 2026-10-12 (Monday)
  const monVac = localDateTimeToUtc('2026-10-12T17:00:00', 'Africa/Cairo');
  const vacCheck = teacherAvailabilityDecision(baseTeacher, monVac, 60, { now });
  assert.equal(vacCheck.allowed, false);
  assert.equal(vacCheck.code, 'TEACHER_ON_VACATION');

  // 2) Date override unavailable blocks 2026-10-19 (Monday) without touching weekly template
  const monBlocked = localDateTimeToUtc('2026-10-19T17:00:00', 'Africa/Cairo');
  const blockedCheck = teacherAvailabilityDecision(baseTeacher, monBlocked, 60, { now });
  assert.equal(blockedCheck.allowed, false);
  assert.equal(blockedCheck.code, 'TEACHER_DATE_BLOCKED');

  // 3) Custom date override on 2026-10-20 (Tuesday) replaces 16-20 with 20-22
  const tueOld = localDateTimeToUtc('2026-10-20T17:00:00', 'Africa/Cairo');
  const tueCustom = localDateTimeToUtc('2026-10-20T20:30:00', 'Africa/Cairo');
  assert.equal(teacherAvailabilityDecision(baseTeacher, tueOld, 60, { now }).allowed, false);
  assert.equal(teacherAvailabilityDecision(baseTeacher, tueCustom, 60, { now }).allowed, true);

  // 4) minNoticeHours rejects booking only 1 hour ahead
  const noVacTeacher = {
    ...baseTeacher,
    availabilityRules: { ...baseTeacher.availabilityRules, vacationMode: { enabled: false, from: '', to: '', reason: '' } },
  };
  const nowMon15 = localDateTimeToUtc('2026-10-12T15:00:00', 'Africa/Cairo');
  const mon16 = localDateTimeToUtc('2026-10-12T16:00:00', 'Africa/Cairo');
  const noticeCheck = teacherAvailabilityDecision(noVacTeacher, mon16, 60, { now: nowMon15 });
  assert.equal(noticeCheck.allowed, false);
  assert.equal(noticeCheck.code, 'BOOKING_MIN_NOTICE');

  // 5) bufferMinutes detects back-to-back collision within 15m
  const s1 = localDateTimeToUtc('2026-10-12T16:00:00', 'Africa/Cairo');
  const s2 = localDateTimeToUtc('2026-10-12T17:00:00', 'Africa/Cairo');
  const s3 = localDateTimeToUtc('2026-10-12T17:30:00', 'Africa/Cairo');
  assert.equal(overlaps(s1, 60, s2, 60, 0), false);
  assert.equal(overlaps(s1, 60, s2, 60, 15), true);
  assert.equal(overlaps(s1, 60, s3, 60, 15), false);

  // 6) GroupCircle recurring schedule conflict blocks student booking even without materialized Session docs
  const activeCircles = [{
    _id: oid(),
    name: 'حلقة المغرب',
    timezone: 'Africa/Cairo',
    schedule: [{ day: 'Monday', startTime: '18:00', endTime: '19:00' }],
  }];
  const mon1830 = localDateTimeToUtc('2026-10-26T18:30:00', 'Africa/Cairo');
  assert.ok(conflictsWithGroupCircles(activeCircles, mon1830, 60, 15));

  // 7) generateTeacherSlotStarts respects buffer, circle conflict, and maxDailySessions
  const mon1600 = localDateTimeToUtc('2026-10-26T16:00:00', 'Africa/Cairo');
  const slotsWithCircle = generateTeacherSlotStarts(noVacTeacher, {
    days: 1,
    intervalMinutes: 30,
    durationMinutes: 60,
    now: localDateTimeToUtc('2026-10-26T09:00:00', 'Africa/Cairo'),
    existingSessions: [{ scheduledAt: mon1600, duration: 60 }],
    groupCircles: activeCircles,
  });
  // 16:00 booked (blocks up to 17:15 with 15m buffer), circle 18:00-19:00 (blocks 17:45-19:15) -> 0 valid 60m slots left!
  assert.equal(slotsWithCircle.length, 0);

  // 8) maxDailySessions=2 blocks day completely when 2 sessions already exist on that date
  const slotsAtCap = generateTeacherSlotStarts(noVacTeacher, {
    days: 1,
    intervalMinutes: 30,
    durationMinutes: 60,
    now: localDateTimeToUtc('2026-10-26T09:00:00', 'Africa/Cairo'),
    existingSessions: [
      { scheduledAt: localDateTimeToUtc('2026-10-26T09:30:00', 'Africa/Cairo'), duration: 30 },
      { scheduledAt: localDateTimeToUtc('2026-10-26T11:00:00', 'Africa/Cairo'), duration: 30 },
    ],
    groupCircles: [],
  });
  assert.equal(slotsAtCap.length, 0);

  // 9) suggestAlternativeSlots picks well-spaced slots >= minLeadMs
  const alt = suggestAlternativeSlots(noVacTeacher, {
    days: 7,
    durationMinutes: 60,
    now: localDateTimeToUtc('2026-10-12T08:00:00', 'Africa/Cairo'),
    minLeadMs: 12 * 60 * 60 * 1000,
    existingSessions: [],
    groupCircles: [],
    limit: 3,
  });
  assert.equal(alt.length, 3);
  assert.equal(alt[0].teacherLocalDate, '2026-10-13');
});

test('quranPedagogyService computes Tajweed weak-spot radar, spaced-repetition staleness, 3-part Wird, and churn risk', () => {
  const now = new Date('2026-10-20T12:00:00Z');
  const studentId = oid();

  const brief = buildStudentPedagogyBrief({
    student: { _id: studentId, name: 'يوسف' },
    now,
    sessions: [
      { status: 'no-show', type: 'regular', scheduledAt: '2026-10-19T12:00:00Z' },
      { status: 'no-show', type: 'regular', scheduledAt: '2026-10-17T12:00:00Z' },
      {
        status: 'completed',
        type: 'regular',
        scheduledAt: '2026-10-01T12:00:00Z', // 19 days ago -> stale + inactivity risk
        teacherEvaluation: {
          surahRecited: 'سورة الملك',
          fromAyah: 1,
          toAyah: 15,
          memorization: 4,
          tajweed: 3,
        },
      },
    ],
    tasks: [
      { status: 'pending', dueDate: '2026-10-10T12:00:00Z' },
      { status: 'pending', dueDate: '2026-10-12T12:00:00Z' },
      { status: 'submitted', dueDate: '2026-10-22T12:00:00Z' },
    ],
    mushafProgress: {
      annotations: [
        { _id: oid(), surahNumber: 67, surahName: 'سورة الملك', ayahNumber: 3, type: 'tajweed', note: 'غنة الإخفاء', resolved: false },
        { _id: oid(), surahNumber: 67, surahName: 'سورة الملك', ayahNumber: 5, type: 'tajweed', note: 'مد متصل', resolved: false },
        { _id: oid(), surahNumber: 67, surahName: 'سورة الملك', ayahNumber: 9, type: 'memorization', note: 'تردد في الآية', resolved: true, resolvedAt: '2026-10-18T12:00:00Z' },
      ],
    },
  });

  assert.equal(brief.lastRecitation.surahRecited, 'سورة الملك');
  assert.equal(brief.staleSurahs.length, 1);
  assert.equal(brief.staleSurahs[0].surahName, 'سورة الملك');
  assert.ok(brief.staleSurahs[0].daysSince >= 19);

  assert.equal(brief.tajweedRadar.openNotesCount, 2);
  assert.equal(brief.tajweedRadar.dominantWeakSpot.key, 'tajweed');
  assert.equal(brief.tajweedRadar.breakdown.tajweed.pct, 67);
  assert.equal(brief.tajweedRadar.breakdown.memorization.pct, 33);

  assert.match(brief.suggestedWird.newHifz.ar, /الآية 16/);
  assert.match(brief.suggestedWird.farReview.ar, /سورة الملك/);

  assert.equal(brief.churnRisk.level, 'high');
  assert.equal(brief.churnRisk.consecutiveAbsences, 2);
  assert.equal(brief.churnRisk.overdueTasksCount, 2);
  assert.equal(brief.weeklyDigest.resolvedMistakesCount, 1);
});

test('Wave 5 teacher APIs enforce RBAC isolation, zero PII leakage, and return pre-class brief, retention radar, and alternative slots', async (t) => {
  const teacherAUserId = oid();
  const teacherAId = oid();
  const teacherBUserId = oid();
  const teacherBId = oid();
  const studentId = oid();
  const guardianUserId = oid();
  const sessionId = oid();

  const teacherAToken = generateAccessToken({ _id: teacherAUserId, role: 'teacher', name: 'الشيخ أحمد' });
  const teacherBToken = generateAccessToken({ _id: teacherBUserId, role: 'teacher', name: 'معلم آخر' });

  const prevReadyState = mongoose.connection.readyState;
  const originals = {
    UserFindById: User.findById,
    TeacherFindOne: Teacher.findOne,
    SessionFindOne: Session.findOne,
    SessionFindById: Session.findById,
    SessionFind: Session.find,
    GroupCircleFind: GroupCircle.find,
    TeacherTaskFind: TeacherTask.find,
    TeacherLedgerFind: TeacherLedger.find,
    GuardianFind: Guardian.find,
    MushafProgressFind: MushafProgress.find,
  };

  const teacherADoc = {
    _id: teacherAId,
    user: teacherAUserId,
    status: 'approved',
    isVerified: true,
    hourlyRate: 100,
    availabilityTimezone: 'Africa/Cairo',
    availability: [
      { day: 'sunday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'monday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'tuesday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'wednesday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'thursday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'friday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'saturday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
    ],
    availabilityRules: { bufferMinutes: 15, minNoticeHours: 2, maxDailySessions: 6, autoAcceptReturning: false, vacationMode: { enabled: false, from: '', to: '', reason: '' } },
    availabilityOverrides: [],
    async save() { return this; },
  };

  User.findById = (id) => {
    const sid = String(id);
    if (sid === String(teacherAUserId)) return chainable({ _id: teacherAUserId, role: 'teacher', name: 'الشيخ أحمد', isActive: true });
    if (sid === String(teacherBUserId)) return chainable({ _id: teacherBUserId, role: 'teacher', name: 'معلم آخر', isActive: true });
    return chainable(null);
  };

  Teacher.findOne = (filter) => {
    if (String(filter?.user) === String(teacherAUserId)) return chainable(teacherADoc);
    if (String(filter?.user) === String(teacherBUserId)) {
      return chainable({ _id: teacherBId, user: teacherBUserId, status: 'approved', isVerified: true });
    }
    return chainable(null);
  };

  Session.findOne = (filter) => {
    if (String(filter?._id) === String(sessionId) && String(filter?.teacher) === String(teacherAId)) {
      return chainable({
        _id: sessionId,
        teacher: teacherAId,
        type: 'regular',
        status: 'accepted',
        scheduledAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        duration: 60,
        student: { _id: studentId, name: 'عمر', isManagedChild: true, age: 9 },
      });
    }
    return chainable(null);
  };

  Session.findById = (id) => {
    if (String(id) === String(sessionId)) {
      return chainable({
        _id: sessionId,
        teacher: teacherAId,
        duration: 60,
        status: 'accepted',
        scheduledAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
      });
    }
    return chainable(null);
  };

  const pastEndedAccepted = {
    _id: oid(),
    teacher: teacherAId,
    type: 'regular',
    status: 'accepted',
    scheduledAt: new Date(Date.now() - 4 * 3600 * 1000).toISOString(),
    duration: 60,
    agreedHourlyRate: 100,
    student: { _id: studentId, name: 'عمر', isManagedChild: true },
  };
  const pastNoShow1 = {
    _id: oid(),
    teacher: teacherAId,
    type: 'regular',
    status: 'no-show',
    scheduledAt: new Date(Date.now() - 2 * 86400 * 1000).toISOString(),
    duration: 60,
    student: { _id: studentId, name: 'عمر', isManagedChild: true },
  };
  const pastNoShow2 = {
    _id: oid(),
    teacher: teacherAId,
    type: 'regular',
    status: 'no-show',
    scheduledAt: new Date(Date.now() - 4 * 86400 * 1000).toISOString(),
    duration: 60,
    student: { _id: studentId, name: 'عمر', isManagedChild: true },
  };

  Session.find = () => chainable([pastEndedAccepted, pastNoShow1, pastNoShow2]);
  GroupCircle.find = () => chainable([]);
  TeacherTask.find = () => chainable([]);
  TeacherLedger.find = () => chainable([{ amount: 400, currency: 'EGP' }]);
  Guardian.find = () =>
    chainable([
      {
        user: { _id: guardianUserId, name: 'والد عمر' },
        children: [{ student: studentId }],
      },
    ]);
  MushafProgress.find = () =>
    chainable([
      {
        student: studentId,
        annotations: [
          { _id: oid(), surahNumber: 67, surahName: 'سورة الملك', ayahNumber: 2, type: 'tajweed', note: 'قلقلة', resolved: false },
        ],
      },
    ]);

  const teacherDashboardRouter = require('../routes/teacherDashboard');
  const sessionsRouter = require('../routes/sessions');
  mongoose.connection.readyState = 1;

  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/teachers/dashboard', teacherDashboardRouter);
  testApp.use('/api/sessions', sessionsRouter);

  const server = await new Promise((resolve, reject) => {
    const srv = testApp.listen(0, '127.0.0.1', () => resolve(srv));
    srv.once('error', reject);
  });
  const port = server.address().port;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    mongoose.connection.readyState = prevReadyState;
    User.findById = originals.UserFindById;
    Teacher.findOne = originals.TeacherFindOne;
    Session.findOne = originals.SessionFindOne;
    Session.findById = originals.SessionFindById;
    Session.find = originals.SessionFind;
    GroupCircle.find = originals.GroupCircleFind;
    TeacherTask.find = originals.TeacherTaskFind;
    TeacherLedger.find = originals.TeacherLedgerFind;
    Guardian.find = originals.GuardianFind;
    MushafProgress.find = originals.MushafProgressFind;
  });

  // 1) Owner teacher gets Pre-Class Brief with Tajweed radar & safe guardian (zero PII)
  const briefOk = await apiJson(port, 'GET', `/api/teachers/dashboard/sessions/${sessionId}/pre-class-brief`, teacherAToken);
  assert.equal(briefOk.status, 200);
  assert.equal(briefOk.json.learners.length, 1);
  assert.equal(briefOk.json.learners[0].brief.tajweedRadar.openNotesCount, 1);
  assert.deepEqual(briefOk.json.learners[0].guardian, { userId: String(guardianUserId), name: 'والد عمر' });
  assert.equal(briefOk.json.learners[0].guardian.phone, undefined);

  // 2) Another teacher CANNOT view Teacher A's Pre-Class Brief or alternative slots
  const briefForbidden = await apiJson(port, 'GET', `/api/teachers/dashboard/sessions/${sessionId}/pre-class-brief`, teacherBToken);
  assert.equal(briefForbidden.status, 404);

  const altForbidden = await apiJson(port, 'GET', `/api/sessions/${sessionId}/alternative-slots`, teacherBToken);
  assert.equal(altForbidden.status, 403);

  // 3) Owner teacher gets conflict-free alternative slots for 1-tap reschedule
  const altOk = await apiJson(port, 'GET', `/api/sessions/${sessionId}/alternative-slots`, teacherAToken);
  assert.equal(altOk.status, 200);
  assert.ok(Array.isArray(altOk.json.slots));
  assert.ok(altOk.json.slots.length > 0);

  // 4) Retention Radar returns at-risk student, unevaluated ended session, and forecast
  const radarRes = await apiJson(port, 'GET', '/api/teachers/dashboard/retention-radar', teacherAToken);
  assert.equal(radarRes.status, 200);
  assert.equal(radarRes.json.atRiskStudents.length, 1);
  assert.equal(radarRes.json.atRiskStudents[0].churnRisk.level, 'high');
  assert.equal(radarRes.json.unevaluatedSessions.count, 1);
  assert.equal(radarRes.json.unevaluatedSessions.estimatedPendingEgp, 100);
  assert.equal(radarRes.json.earningsForecast.realizedThisMonthEgp, 400);
  assert.equal(radarRes.json.earningsForecast.totalForecastThisMonthEgp, 500);

  // 5) PUT /availability persists smart rules and date overrides cleanly
  const putAvail = await apiJson(port, 'PUT', '/api/teachers/dashboard/availability', teacherAToken, {
    availability: [{ day: 'monday', slots: [{ startTime: '16:00', endTime: '20:00' }] }],
    timezone: 'Asia/Riyadh',
    rules: {
      bufferMinutes: 15,
      minNoticeHours: 4,
      maxDailySessions: 5,
      autoAcceptReturning: true,
      vacationMode: { enabled: false, from: '', to: '', reason: '' },
    },
    overrides: [{ date: '2026-12-25', unavailable: true, note: 'إجازة', slots: [] }],
  });
  assert.equal(putAvail.status, 200);
  assert.equal(putAvail.json.rules.bufferMinutes, 15);
  assert.equal(putAvail.json.rules.autoAcceptReturning, true);
  assert.equal(putAvail.json.overrides.length, 1);
  assert.equal(putAvail.json.overrides[0].date, '2026-12-25');
});
