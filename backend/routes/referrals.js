const { safeErrorMessage } = require('../utils/safeError');
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const router = express.Router();
const User = require('../models/User');
const Referral = require('../models/Referral');
const ReferralReward = require('../models/ReferralReward');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const MushafProgress = require('../models/MushafProgress');
const Gamification = require('../models/Gamification');
const { protect, authorize } = require('../middleware/auth');
const { isMockMode } = require('../config/runtime');

const POINTS_PER_GIFT_SESSION = 150;

function resolveSiteBase() {
  return String(process.env.SITE_URL || process.env.FRONTEND_URL || process.env.VITE_SITE_URL || 'https://wahywanamaa.com')
    .trim()
    .replace(/\/+$/, '');
}

function computeGiftSessionProgress(totalPoints = 0) {
  const safePoints = Math.max(0, Number(totalPoints) || 0);
  const earnedGiftSessions = Math.floor(safePoints / POINTS_PER_GIFT_SESSION);
  const pointsIntoCurrentGift = safePoints % POINTS_PER_GIFT_SESSION;
  const pointsToNextGift = POINTS_PER_GIFT_SESSION - pointsIntoCurrentGift;
  const progressPercent = Math.min(100, Math.round((pointsIntoCurrentGift / POINTS_PER_GIFT_SESSION) * 100));
  return {
    pointsPerGiftSession: POINTS_PER_GIFT_SESSION,
    earnedGiftSessions,
    pointsIntoCurrentGift,
    pointsToNextGift,
    progressPercent,
  };
}

function buildReferralShareCopy({ code, freeTrialLink, referrerName = '' }) {
  const cleanName = String(referrerName || '').trim();
  const introAr = cleanName
    ? `🌿 دعوة كريمة من ${cleanName} — أكاديمية وَحْيٌ وَنَمَاء`
    : '🌿 دعوة كريمة لحصة قرآنية مجانية — أكاديمية وَحْيٌ وَنَمَاء';
  return {
    ar: [
      introAr,
      'نرشّح لكم تجربة حصة تقييم قرآنية مجانية 1-on-1 مع معلّمين ومعلّمات مجيزين (قسم مستقل للسيدات، وللرجال والأطفال).',
      '',
      `🎁 احجز حصتك المجانية في 30 ثانية بدون كلمة مرور:`,
      freeTrialLink,
      code ? `رمز الدعوة: ${code}` : '',
    ].filter(Boolean).join('\n'),
    en: [
      cleanName
        ? `🌿 Personal invite from ${cleanName} — Wahy Wa Namaa Academy`
        : '🌿 Complimentary 1-on-1 Quran Trial — Wahy Wa Namaa Academy',
      'Book a free live Quran assessment with certified male & female tutors (dedicated ladies division & kids programs).',
      '',
      '🎁 Book your free trial in 30 seconds:',
      freeTrialLink,
      code ? `Invite code: ${code}` : '',
    ].filter(Boolean).join('\n'),
  };
}

function buildWeeklyMilestoneShareText({ milestone, freeTrialLink, locale = 'ar' }) {
  if (locale === 'en') {
    const lines = [
      `🌟 Weekly Quran Milestone — Wahy Wa Namaa Academy`,
      `📖 Learner: ${milestone.studentName}`,
      `✅ Sessions this week: ${milestone.sessionsThisWeek}`,
      milestone.memorizedJuz > 0 ? `📚 Memorized Juz: ${milestone.memorizedJuz} / 30` : '',
      milestone.latestSurah ? `🎙️ Latest recitation: ${milestone.latestSurah}${milestone.latestAyahRange ? ` (${milestone.latestAyahRange})` : ''}` : '',
      milestone.avgMemorizationScore > 0 ? `⭐ Avg Mastery Score: ${milestone.avgMemorizationScore}/5` : '',
      milestone.streakDays > 0 ? `🔥 Active Streak: ${milestone.streakDays} days` : '',
      '',
      '🎁 Gift your family a free 1-on-1 Quran assessment via our invite link:',
      freeTrialLink,
    ].filter(Boolean);
    return lines.join('\n');
  }

  const lines = [
    '🌟 *بطاقة إنجاز الأسبوع القرآني — أكاديمية وَحْيٌ وَنَمَاء*',
    `📖 *المتعلّم/ة:* ${milestone.studentName}`,
    `🏅 *وسام الأسبوع:* ${milestone.badgeTitleAr}`,
    `✅ *حصص هذا الأسبوع:* ${milestone.sessionsThisWeek}`,
    milestone.memorizedJuz > 0 ? `📚 *الأجزاء المحفوظة:* ${milestone.memorizedJuz} من 30 جزءاً` : '',
    milestone.latestSurah ? `🎙️ *آخر تسميع:* ${milestone.latestSurah}${milestone.latestAyahRange ? ` (${milestone.latestAyahRange})` : ''}` : '',
    milestone.avgMemorizationScore > 0 ? `⭐ *متوسط الإتقان:* ${milestone.avgMemorizationScore} / 5` : '',
    milestone.streakDays > 0 ? `🔥 *الالتزام المتواصل:* ${milestone.streakDays} أيام` : '',
    '',
    '🎁 جرّب حصة تقييم قرآنية مجانية لأبنائك أو لنفسك عبر رابطنا الخاص:',
    freeTrialLink,
  ].filter(Boolean);
  return lines.join('\n');
}

const isDBConnected = () => mongoose.connection.readyState === 1;
const isValidObjectId = (id) => Boolean(id && mongoose.Types.ObjectId.isValid(id));

function generateReferralCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

function maskDisplayName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'طالب وحي ونماء';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[1].charAt(0)}.`;
}

async function ensureReferralCode(user) {
  if (user.referralCode) return user.referralCode;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = generateReferralCode();
    try {
      const existing = await User.findOne({ referralCode: code }).select('_id').lean();
      if (existing) continue;
      if (typeof User.findOneAndUpdate === 'function') {
        const updated = await User.findOneAndUpdate(
          {
            _id: user._id,
            $or: [{ referralCode: { $exists: false } }, { referralCode: null }, { referralCode: '' }],
          },
          { $set: { referralCode: code } },
          { returnDocument: 'after' }
        );
        if (updated?.referralCode) {
          user.referralCode = updated.referralCode;
          return updated.referralCode;
        }
        const refreshed = await User.findById(user._id).select('referralCode').lean();
        if (refreshed?.referralCode) {
          user.referralCode = refreshed.referralCode;
          return refreshed.referralCode;
        }
      } else {
        user.referralCode = code;
        await user.save();
        return code;
      }
    } catch (err) {
      if (err?.code === 11000) continue;
      throw err;
    }
  }
  throw new Error('Unable to allocate unique referral code');
}

router.get('/validate/:code', async (req, res) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase().slice(0, 24);
    if (!code) return res.status(404).json({ valid: false, error: 'رمز غير صالح' });
    const referrer = await User.findOne({ referralCode: code, isActive: true }).select('name referralCode').lean();
    if (!referrer) return res.status(404).json({ valid: false, error: 'رمز غير صالح' });
    res.json({ valid: true, referrerName: maskDisplayName(referrer.name) });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/my', protect, async (req, res) => {
  try {
    if (!isDBConnected()) {
      if (!isMockMode) {
        return res.status(503).json({ error: 'قاعدة البيانات غير متاحة حالياً' });
      }
      return res.json({
        code: null,
        link: null,
        stats: { totalInvites: 0, active: 0, pending: 0, totalPoints: 0 },
        referrals: [],
        rewards: [],
      });
    }

    if (!isValidObjectId(req.user.id)) {
      return res.status(400).json({ error: 'معرف المستخدم غير صالح' });
    }

    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
    const code = await ensureReferralCode(user);

    const userObjectId = new mongoose.Types.ObjectId(String(req.user.id));
    const [referrals, rewards, pointsAgg] = await Promise.all([
      Referral.find({ referrer: req.user.id })
        .populate('referee', 'name createdAt')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      ReferralReward.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(20).lean(),
      ReferralReward.aggregate([
        { $match: { user: userObjectId } },
        { $group: { _id: null, totalPoints: { $sum: '$points' } } },
      ]),
    ]);

    const totalPoints = Number(pointsAgg[0]?.totalPoints || 0);
    const sanitizedReferrals = referrals.map((r) => ({
      _id: r._id,
      status: r.status,
      createdAt: r.createdAt,
      referee: r.referee
        ? { name: maskDisplayName(r.referee.name), createdAt: r.referee.createdAt }
        : null,
    }));

    const siteBase = resolveSiteBase();
    const freeTrialLink = `${siteBase}/ar/free-trial?ref=${code}`;
    const giftSessions = computeGiftSessionProgress(totalPoints);
    const shareCopy = buildReferralShareCopy({
      code,
      freeTrialLink,
      referrerName: maskDisplayName(user.name),
    });

    res.json({
      code,
      link: `${siteBase}/register/student?ref=${code}`,
      freeTrialLink,
      giftSessions,
      shareCopy,
      stats: {
        totalInvites: referrals.length,
        active: referrals.filter((r) => r.status === 'active' || r.status === 'rewarded').length,
        pending: referrals.filter((r) => r.status === 'pending').length,
        totalPoints,
        earnedGiftSessions: giftSessions.earnedGiftSessions,
      },
      referrals: sanitizedReferrals,
      rewards,
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/referrals/weekly-milestone
// @desc    Generates a branded Weekly Quran Achievement Card summary + personal invite link
//          for a student (or a guardian's verified child via ?studentId=) to share on WhatsApp.
// @access  Protected (student, guardian)
router.get('/weekly-milestone', protect, authorize('student', 'guardian'), async (req, res) => {
  try {
    if (!isValidObjectId(req.user.id)) {
      return res.status(400).json({ error: 'معرف المستخدم غير صالح' });
    }

    let targetStudentId = String(req.user.id);
    if (req.user.role === 'guardian') {
      const requestedChildId = String(req.query.studentId || '').trim();
      const guardianDoc = await Guardian.findOne({
        user: req.user.id,
        isActive: { $ne: false },
      }).select('children.student').lean();
      const linkedIds = (guardianDoc?.children || [])
        .map((c) => String(c.student?._id || c.student || ''))
        .filter(Boolean);

      if (requestedChildId) {
        if (!isValidObjectId(requestedChildId) || !linkedIds.includes(requestedChildId)) {
          return res.status(403).json({
            error: 'غير مصرح بعرض بطاقة إنجاز هذا الطالب',
            code: 'GUARDIAN_CHILD_FORBIDDEN',
          });
        }
        targetStudentId = requestedChildId;
      } else if (linkedIds.length > 0) {
        targetStudentId = linkedIds[0];
      } else {
        return res.status(404).json({
          error: 'لا يوجد أبناء مرتبطون بحساب ولي الأمر بعد',
          code: 'NO_LINKED_CHILDREN',
        });
      }
    }

    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [callerUser, targetStudent, weeklySessions, latestSession, mushafDoc, gamificationDoc] = await Promise.all([
      User.findById(req.user.id).select('_id name referralCode'),
      User.findById(targetStudentId).select('_id name memorizedJuz currentLevel').lean(),
      Session.find({
        $or: [{ student: targetStudentId }, { 'attendance.student': targetStudentId }],
        status: 'completed',
        scheduledAt: { $gte: weekAgo },
      })
        .select('scheduledAt teacherEvaluation evaluation')
        .sort({ scheduledAt: -1 })
        .limit(20)
        .lean(),
      Session.findOne({
        $or: [{ student: targetStudentId }, { 'attendance.student': targetStudentId }],
        status: 'completed',
      })
        .select('scheduledAt teacherEvaluation evaluation')
        .sort({ scheduledAt: -1 })
        .lean(),
      MushafProgress.findOne({ student: targetStudentId }).select('khatmahJuz').lean().catch(() => null),
      Gamification.findOne({ user: targetStudentId }).select('streak currentStreak streakDays totalPoints badges').lean().catch(() => null),
    ]);

    if (!callerUser || !targetStudent) {
      return res.status(404).json({ error: 'بيانات الحساب غير متوفرة' });
    }

    const code = await ensureReferralCode(callerUser);
    const siteBase = resolveSiteBase();
    const freeTrialLink = `${siteBase}/ar/free-trial?ref=${code}`;

    const sessionsThisWeek = Array.isArray(weeklySessions) ? weeklySessions.length : 0;
    const scoreRows = (weeklySessions || [])
      .map((s) => s.teacherEvaluation || s.evaluation || {})
      .filter((ev) => Number(ev.memorization || ev.memorizationScore || 0) > 0 || Number(ev.tajweed || ev.tajweedScore || 0) > 0);

    const avgMem = scoreRows.length > 0
      ? Math.round((scoreRows.reduce((sum, ev) => sum + Number(ev.memorization || ev.memorizationScore || 0), 0) / scoreRows.length) * 10) / 10
      : 0;
    const avgTaj = scoreRows.length > 0
      ? Math.round((scoreRows.reduce((sum, ev) => sum + Number(ev.tajweed || ev.tajweedScore || 0), 0) / scoreRows.length) * 10) / 10
      : 0;

    const latestEval = latestSession?.teacherEvaluation || latestSession?.evaluation || {};
    const latestSurah = String(latestEval.surahRecited || latestEval.surah || '').trim();
    const latestAyahRange = latestEval.fromAyah
      ? (latestEval.toAyah ? `${latestEval.fromAyah} - ${latestEval.toAyah}` : `${latestEval.fromAyah}`)
      : '';
    const teacherNote = String(latestEval.overallNotes || latestEval.notes || '').trim().slice(0, 220);

    const khatmahEntries = Array.isArray(mushafDoc?.khatmahJuz) ? mushafDoc.khatmahJuz : [];
    const masteredJuz = khatmahEntries.filter((j) => j.status === 'mastered').length;
    const mushafMemorizedJuz = khatmahEntries.filter((j) => ['memorized', 'mastered'].includes(j.status)).length;
    const memorizedJuz = Math.min(30, Math.max(Number(targetStudent.memorizedJuz || 0), mushafMemorizedJuz));

    const streakDays = Number(
      gamificationDoc?.streakDays
      || gamificationDoc?.currentStreak
      || gamificationDoc?.streak?.current
      || 0
    );

    const badgeTitleAr = sessionsThisWeek >= 3
      ? 'نجم الالتزام القرآني هذا الأسبوع'
      : sessionsThisWeek >= 1
        ? 'وسام المثابرة في كتاب الله'
        : memorizedJuz > 0
          ? 'رفيق القرآن الكريم'
          : 'بداية مباركة في رحلة الوحي';
    const badgeTitleEn = sessionsThisWeek >= 3
      ? 'Weekly Quran Commitment Star'
      : sessionsThisWeek >= 1
        ? 'Quran Consistency Badge'
        : memorizedJuz > 0
          ? 'Quran Companion'
          : 'Blessed Quran Journey';

    const milestone = {
      studentId: String(targetStudent._id),
      studentName: String(targetStudent.name || 'طالب وحي ونماء').trim(),
      periodLabelAr: 'حصاد آخر 7 أيام',
      periodLabelEn: 'Last 7 Days Summary',
      sessionsThisWeek,
      memorizedJuz,
      masteredJuz,
      latestSurah,
      latestAyahRange,
      avgMemorizationScore: avgMem > 5 ? Math.round((avgMem / 2) * 10) / 10 : avgMem,
      avgTajweedScore: avgTaj > 5 ? Math.round((avgTaj / 2) * 10) / 10 : avgTaj,
      streakDays,
      teacherNote,
      badgeTitleAr,
      badgeTitleEn,
    };

    const shareTextAr = buildWeeklyMilestoneShareText({ milestone, freeTrialLink, locale: 'ar' });
    const shareTextEn = buildWeeklyMilestoneShareText({ milestone, freeTrialLink, locale: 'en' });

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      milestone,
      referral: {
        code,
        freeTrialLink,
      },
      shareTextAr,
      shareTextEn,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/leaderboard', async (req, res) => {
  try {
    const limit = Math.min(Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10), 50);
    const timeframe = String(req.query.timeframe || 'all-time').trim();
    const match = { status: { $in: ['active', 'rewarded'] } };
    if (timeframe === 'monthly') {
      const start = new Date();
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      match.createdAt = { $gte: start };
    } else if (timeframe === 'weekly') {
      const start = new Date();
      start.setDate(start.getDate() - 7);
      match.createdAt = { $gte: start };
    }

    const pipeline = [
      { $match: match },
      {
        $group: {
          _id: '$referrer',
          count: { $sum: 1 },
          rewarded: { $sum: { $cond: [{ $eq: ['$status', 'rewarded'] }, 1, 0] } },
        },
      },
      { $sort: { rewarded: -1, count: -1 } },
      { $limit: limit },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      { $project: { _id: 0, name: '$user.name', count: 1, rewarded: 1 } },
    ];

    const rows = await Referral.aggregate(pipeline);
    res.json({
      leaderboard: rows.map((r, i) => ({
        rank: i + 1,
        name: maskDisplayName(r.name),
        invites: r.count,
        rewarded: r.rewarded,
      })),
      timeframe: ['weekly', 'monthly'].includes(timeframe) ? timeframe : 'all-time',
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

async function awardSignupReferralIfVerified(referral) {
  if (!referral || !referral.referee) return false;
  const refereeUser = await User.findById(referral.referee).select('emailVerified isActive').lean().catch(() => null);
  if (!refereeUser || refereeUser.emailVerified !== true || refereeUser.isActive === false) {
    return false;
  }
  const exists = await ReferralReward.findOne({ referral: referral._id, type: 'signup' });
  if (exists) return false;
  try {
    await ReferralReward.create({
      user: referral.referrer,
      referral: referral._id,
      type: 'signup',
      points: 50,
      description: 'دعوة طالب جديد موثق',
    });
    if (referral.status !== 'rewarded') {
      referral.status = 'rewarded';
      await referral.save();
    }
    return true;
  } catch (error) {
    if (error?.code === 11000) return false;
    throw error;
  }
}

async function processReferralFirstSession(studentUserId) {
  const referral = await Referral.findOne({ referee: studentUserId });
  if (!referral) return null;

  const refereeUser = await User.findById(studentUserId).select('emailVerified isActive').lean().catch(() => null);
  if (!refereeUser || refereeUser.emailVerified !== true || refereeUser.isActive === false) {
    return null;
  }

  await awardSignupReferralIfVerified(referral);

  const exists = await ReferralReward.findOne({ referral: referral._id, type: 'first_session' });
  if (exists) return null;

  const points = 100;
  try {
    await ReferralReward.create({
      user: referral.referrer,
      referral: referral._id,
      type: 'first_session',
      points,
      description: 'أكمل المدعو أول حصة بحضور فعلي',
    });
    if (referral.status !== 'rewarded') {
      referral.status = 'rewarded';
      await referral.save();
    }
    return points;
  } catch (error) {
    if (error?.code === 11000) return null;
    throw error;
  }
}

async function processReferralSignup(referrerCode, newUserId) {
  if (!referrerCode || !newUserId) return null;

  const existingReferral = await Referral.findOne({ referee: newUserId });
  if (existingReferral) return existingReferral;

  const code = String(referrerCode).trim().toUpperCase().slice(0, 24);
  if (!code) return null;
  const referrer = await User.findOne({ referralCode: code, isActive: true });
  if (!referrer || referrer._id.toString() === newUserId.toString()) return null;

  const newUser = await User.findById(newUserId).select('emailVerified').lean().catch(() => null);
  const isVerified = Boolean(newUser?.emailVerified);

  let referral;
  try {
    referral = await Referral.create({
      referrer: referrer._id,
      referee: newUserId,
      code,
      status: isVerified ? 'active' : 'pending',
    });
  } catch (error) {
    if (error?.code === 11000) {
      return Referral.findOne({ referee: newUserId });
    }
    throw error;
  }

  await User.findByIdAndUpdate(newUserId, { referredBy: referrer._id });

  if (isVerified) {
    await awardSignupReferralIfVerified(referral);
  }
  return referral;
}

module.exports = router;
module.exports.processReferralSignup = processReferralSignup;
module.exports.processReferralFirstSession = processReferralFirstSession;
module.exports.awardSignupReferralIfVerified = awardSignupReferralIfVerified;
module.exports.ensureReferralCode = ensureReferralCode;
module.exports.computeGiftSessionProgress = computeGiftSessionProgress;
module.exports.buildReferralShareCopy = buildReferralShareCopy;
module.exports.buildWeeklyMilestoneShareText = buildWeeklyMilestoneShareText;
