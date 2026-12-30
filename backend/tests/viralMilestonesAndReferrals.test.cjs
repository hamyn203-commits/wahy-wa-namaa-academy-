'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.FRONTEND_URL = 'https://wahywanamaa.com';

const app = require('../app');
const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const MushafProgress = require('../models/MushafProgress');
const Gamification = require('../models/Gamification');
const referralsMod = require('../routes/referrals');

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

test('computeGiftSessionProgress and referral share copy compute gift milestones and direct free-trial links', () => {
  const zero = referralsMod.computeGiftSessionProgress(0);
  assert.equal(zero.earnedGiftSessions, 0);
  assert.equal(zero.pointsToNextGift, 150);

  const mid = referralsMod.computeGiftSessionProgress(200);
  assert.equal(mid.earnedGiftSessions, 1);
  assert.equal(mid.pointsIntoCurrentGift, 50);
  assert.equal(mid.pointsToNextGift, 100);

  const copy = referralsMod.buildReferralShareCopy({
    code: 'WN2026AB',
    freeTrialLink: 'https://wahywanamaa.com/ar/free-trial?ref=WN2026AB',
    referrerName: 'أحمد م.',
  });
  assert.ok(copy.ar.includes('https://wahywanamaa.com/ar/free-trial?ref=WN2026AB'));
  assert.ok(copy.ar.includes('WN2026AB'));
  assert.ok(copy.en.includes('https://wahywanamaa.com/ar/free-trial?ref=WN2026AB'));
});

test('GET /api/referrals/weekly-milestone builds branded weekly card for student and enforces guardian-child scope', async () => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function getJson(path, token) {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: {
        Origin: 'https://wahywanamaa.com',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  const originals = {
    userFindById: User.findById,
    guardianFindOne: Guardian.findOne,
    sessionFind: Session.find,
    sessionFindOne: Session.findOne,
    mushafFindOne: MushafProgress.findOne,
    gamificationFindOne: Gamification.findOne,
  };

  try {
    const studentId = '507f1f77bcf86cd799439601';
    const guardianId = '507f1f77bcf86cd799439602';
    const foreignChildId = '507f1f77bcf86cd799439699';

    User.findById = (id) => {
      if (String(id) === guardianId) {
        return chainQuery({ _id: guardianId, name: 'والد يوسف', referralCode: 'FAM77889' });
      }
      return chainQuery({ _id: studentId, name: 'يوسف أحمد', memorizedJuz: 4, referralCode: 'STU11223' });
    };
    Guardian.findOne = () => chainQuery({
      user: guardianId,
      children: [{ student: studentId }],
    });
    Session.find = () => chainQuery([
      {
        scheduledAt: new Date(),
        teacherEvaluation: { memorization: 5, tajweed: 4, surahRecited: 'سورة النبأ', fromAyah: 1, toAyah: 20 },
      },
      {
        scheduledAt: new Date(),
        teacherEvaluation: { memorization: 5, tajweed: 5, surahRecited: 'سورة النبأ', fromAyah: 21, toAyah: 40 },
      },
    ]);
    Session.findOne = () => chainQuery({
      scheduledAt: new Date(),
      teacherEvaluation: {
        memorization: 5,
        tajweed: 5,
        surahRecited: 'سورة النبأ',
        fromAyah: 21,
        toAyah: 40,
        overallNotes: 'أداء متميز وتجويد متقن ما شاء الله',
      },
    });
    MushafProgress.findOne = () => chainQuery({
      student: studentId,
      khatmahJuz: [
        { juzNumber: 30, status: 'mastered' },
        { juzNumber: 29, status: 'memorized' },
      ],
    });
    Gamification.findOne = () => chainQuery({ streakDays: 9 });

    // 1. Student fetches their own weekly milestone card
    const studentToken = generateAccessToken({ id: studentId, email: 'y@test.com', role: 'student' });
    const stuRes = await getJson('/api/referrals/weekly-milestone', studentToken);
    assert.equal(stuRes.status, 200);
    assert.equal(stuRes.data.milestone.studentName, 'يوسف أحمد');
    assert.equal(stuRes.data.milestone.sessionsThisWeek, 2);
    assert.equal(stuRes.data.milestone.memorizedJuz, 4);
    assert.equal(stuRes.data.milestone.latestSurah, 'سورة النبأ');
    assert.equal(stuRes.data.milestone.latestAyahRange, '21 - 40');
    assert.equal(stuRes.data.milestone.streakDays, 9);
    assert.equal(stuRes.data.referral.code, 'STU11223');
    assert.ok(stuRes.data.shareTextAr.includes('https://wahywanamaa.com/ar/free-trial?ref=STU11223'));

    // 2. Guardian fetches linked child's card -> gets parent's own referral code
    const guardianToken = generateAccessToken({ id: guardianId, email: 'g@test.com', role: 'guardian' });
    const guardOk = await getJson(`/api/referrals/weekly-milestone?studentId=${studentId}`, guardianToken);
    assert.equal(guardOk.status, 200);
    assert.equal(guardOk.data.milestone.studentName, 'يوسف أحمد');
    assert.equal(guardOk.data.referral.code, 'FAM77889');

    // 3. Guardian blocked from unlinked child's card (403)
    const guardDenied = await getJson(`/api/referrals/weekly-milestone?studentId=${foreignChildId}`, guardianToken);
    assert.equal(guardDenied.status, 403);
    assert.equal(guardDenied.data.code, 'GUARDIAN_CHILD_FORBIDDEN');
  } finally {
    User.findById = originals.userFindById;
    Guardian.findOne = originals.guardianFindOne;
    Session.find = originals.sessionFind;
    Session.findOne = originals.sessionFindOne;
    MushafProgress.findOne = originals.mushafFindOne;
    Gamification.findOne = originals.gamificationFindOne;
    await new Promise((resolve) => server.close(resolve));
  }
});
