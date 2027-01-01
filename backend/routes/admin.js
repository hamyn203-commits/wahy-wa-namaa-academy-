const { safeErrorMessage } = require('../utils/safeError');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { validateMagicBytes } = require('../utils/magicBytes');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Enrollment = require('../models/Enrollment');
const Blog = require('../models/Blog');
const WithdrawRequest = require('../models/WithdrawRequest');
const Payment = require('../models/Payment');
const TeacherLedger = require('../models/TeacherLedger');
const ContactMessage = require('../models/ContactMessage');
const GuardianInvitation = require('../models/GuardianInvitation');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const LiveSession = require('../models/LiveSession');
const Review = require('../models/Review');
const SupportMessage = require('../models/SupportMessage');
const AdminAuditLog = require('../models/AdminAuditLog');
const { protect, authorize, generateAccessToken } = require('../middleware/auth');
const { getTeacherAccessDecision } = require('../utils/teacherAccess');
const objectStorage = require('../services/objectStorage');
const { logAdminAction } = require('../services/adminAudit');
const { sessionParticipantWindow } = require('../services/sessionAccess');
const meetingService = require('../services/meetingService');
const { notifyUser, notifySessionAccepted } = require('../utils/notify');
const {
  calculateSessionEarning,
  ensureSessionEarning,
  processTeacherPayout,
} = require('../services/teacherFinance');
const { settleSubscriptionUsageForSession } = require('../services/subscriptionUsage');
const SubscriptionUsage = require('../models/SubscriptionUsage');
const { overlaps } = require('../services/sessionScheduling');
const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
const { normalizePhone, syntheticPhoneEmail } = require('../utils/phone');
const { buildTeacherReviewGate } = require('../services/teacherReview');
const {
  normalizeUsername,
  resolveUniqueUsername,
  generateReadablePassword,
  dispatchTeacherCredentials,
} = require('../services/teacherCredentials');

const coursesUploadDir = path.join(__dirname, '..', 'uploads', 'courses');
if (process.env.FILE_STORAGE_DRIVER !== 'external') {
  if (!fs.existsSync(coursesUploadDir)) fs.mkdirSync(coursesUploadDir, { recursive: true });
}

const ADMIN_UPLOAD_MIMES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['application/pdf', '.pdf'],
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
]);

const ADMIN_UPLOAD_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.mp4', '.webm']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const mime = String(file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    const ok = ADMIN_UPLOAD_MIMES.has(mime) && ADMIN_UPLOAD_EXTENSIONS.has(ext);
    cb(ok ? null : new Error('نوع الملف غير مدعوم'), ok);
  },
});

const { isMockMode } = require('../config/runtime');
const isDBConnected = () => mongoose.connection.readyState === 1;
const {
  addMockUser,
  findMockUserByEmail,
  findMockUserByPhone,
  findMockUserById,
  updateMockUser,
  getMockUsers,
  deleteMockUser,
  addMockTeacher,
  findMockTeacherById,
  updateMockTeacher,
  deleteMockTeacher,
  getMockTeachers,
  getMockCircles,
  getMockSubscriptions,
} = require('../mockStore');

const PLACEHOLDER = '/uploads/teachers/placeholder.jpg';
const API_PUBLIC = process.env.API_PUBLIC_URL || 'https://wahy-wa-namaa-api.vercel.app';

function buildMissingReportMongoFilter() {
  return {
    status: 'completed',
    $and: [
      {
        $or: [
          { studentReports: { $exists: false } },
          { studentReports: { $size: 0 } },
        ],
      },
      {
        $or: [
          { type: 'group_circle' },
          {
            'teacherEvaluation.memorization': { $exists: false },
            'teacherEvaluation.tajweed': { $exists: false },
            'teacherEvaluation.overallNotes': { $in: [null, ''] },
            'teacherEvaluation.surahRecited': { $in: [null, ''] },
            'teacherEvaluation.recommendedLevel': { $exists: false },
          },
        ],
      },
    ],
  };
}

function hasSessionTeacherReport(session) {
  if (!session) return false;
  if (Array.isArray(session.studentReports) && session.studentReports.length > 0) {
    return true;
  }
  if (session.type === 'group_circle') {
    return false;
  }
  const ev = session.teacherEvaluation;
  if (!ev || typeof ev !== 'object') return false;
  return Boolean(
    ev.memorization != null ||
    ev.tajweed != null ||
    ev.attendance != null ||
    ev.behavior != null ||
    ev.commitment != null ||
    (typeof ev.surahRecited === 'string' && ev.surahRecited.trim()) ||
    (typeof ev.overallNotes === 'string' && ev.overallNotes.trim()) ||
    (typeof ev.nextHomework === 'string' && ev.nextHomework.trim()) ||
    ev.recommendedLevel ||
    ev.recommendedTrack ||
    (Array.isArray(ev.assignedHomework) && ev.assignedHomework.length > 0)
  );
}

router.get('/', protect, authorize('admin'), (_req, res) => {
  res.json({ ok: true, module: 'admin', version: 2 });
});

/**
 * L-09: never let a failed metric masquerade as a reassuring zero.
 * Resolves to `{ ok: true, value }` or `{ ok: false, value: null, error }`.
 */
function settleCount(promise) {
  return Promise.resolve(promise).then(
    (value) => ({ ok: true, value: Number(value) || 0 }),
    (error) => ({
      ok: false,
      value: null,
      error: String(error?.message || error || 'query-failed').slice(0, 200),
    })
  );
}

/**
 * Proactive operational alerts for the command center strip.
 * Read-only: the cron job is what persists/sends the daily digest.
 */
router.get('/ops-digest', protect, authorize('admin'), async (_req, res) => {
  try {
    const { buildOperationalDigest } = require('../services/opsDigest');
    const digest = await buildOperationalDigest();
    return res.json({ success: true, ...digest });
  } catch (error) {
    return res.status(500).json({ error: 'تعذر تحميل التنبيهات التشغيلية حالياً' });
  }
});

router.get('/command-center', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    return res.json({
      summary: {
        totalPendingActions: 0,
        criticalActions: 0,
        degraded: false,
        partialErrors: [],
      },
      livePulse: {
        liveRoomsNow: 0,
        todaySessionsTotal: 0,
        todaySessionsCompleted: 0,
        unreadSupportMessages: 0,
        newContactMessages: 0,
        lowBalanceSubscriptions: 0,
      },
      actions: [],
      recentAudit: [],
    });
  }

  try {
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);

    const [
      pendingTeachers,
      pendingManualPayments,
      pendingPayouts,
      newMessages,
      pendingGuardianInvitations,
      overdueAcceptedSessions,
      completedWithoutReports,
      recentTeachers,
      recentAudit,
      pendingTrialRequests,
      awaitingPlacementSubscriptions,
      unreadSupportMessages,
      lowBalanceSubscriptions,
      liveRoomsNow,
      todaySessionsTotal,
      todaySessionsCompleted,
    ] = await Promise.all([
      Teacher.countDocuments({ status: { $in: ['pending', 'under-review'] } }),
      Payment.countDocuments({
        provider: 'manual',
        kind: { $in: ['course_enrollment', 'subscription'] },
        status: 'pending',
      }),
      TeacherLedger.countDocuments({
        type: 'payout',
        status: { $in: ['pending', 'processing'] },
      }),
      ContactMessage.countDocuments({ status: 'new' }),
      GuardianInvitation.countDocuments({
        status: 'pending',
        expiresAt: { $gt: now },
      }),
      Session.countDocuments({
        status: 'accepted',
        scheduledAt: { $lt: now },
      }),
      Session.countDocuments(buildMissingReportMongoFilter()),
      Teacher.find({ status: { $in: ['pending', 'under-review'] } })
        .populate('user', 'name email')
        .select('user personalInfo status createdAt reviewStartedAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      AdminAuditLog.find()
        .populate('actor', 'name email')
        .sort({ createdAt: -1 })
        .limit(12)
        .lean(),
      require('../models/TrialRequest').countDocuments({ status: 'pending' }),
      StudentSubscription.countDocuments({ status: 'awaiting_placement' }),
      settleCount(SupportMessage.countDocuments({ senderRole: 'student', readAt: null })),
      settleCount(
        StudentSubscription.countDocuments({
          status: 'active',
          sessionsRemaining: { $gt: 0, $lte: 2 },
        })
      ),
      settleCount(LiveSession.countDocuments({ isLive: true, endedAt: null, kind: { $ne: 'teacher_training' } })),
      settleCount(
        Session.countDocuments({ scheduledAt: { $gte: startOfToday, $lt: endOfToday } })
      ),
      settleCount(
        Session.countDocuments({
          scheduledAt: { $gte: startOfToday, $lt: endOfToday },
          status: 'completed',
        })
      ),
    ]);

    // L-09: a failing metric must surface as "unknown" (null), never as a reassuring 0.
    const partialErrors = [];
    const readSettledCount = (entry, metric) => {
      if (!entry) return null;
      if (entry.ok) return entry.value;
      partialErrors.push({ metric, error: entry.error });
      return null;
    };
    const unreadSupportMessagesValue = readSettledCount(unreadSupportMessages, 'unreadSupportMessages');
    const lowBalanceSubscriptionsValue = readSettledCount(lowBalanceSubscriptions, 'lowBalanceSubscriptions');
    const liveRoomsNowValue = readSettledCount(liveRoomsNow, 'liveRoomsNow');
    const todaySessionsTotalValue = readSettledCount(todaySessionsTotal, 'todaySessionsTotal');
    const todaySessionsCompletedValue = readSettledCount(todaySessionsCompleted, 'todaySessionsCompleted');

    const actions = [
      {
        id: 'teacher-review',
        label: 'معلمون ينتظرون المراجعة',
        count: pendingTeachers,
        severity: pendingTeachers ? 'high' : 'ok',
        actionUrl: '/admin?tab=teachers',
      },
      {
        id: 'manual-payments',
        label: 'إثباتات دفع تحتاج مراجعة',
        count: pendingManualPayments,
        severity: pendingManualPayments ? 'high' : 'ok',
        actionUrl: '/admin/payments',
      },
      {
        id: 'payouts',
        label: 'سحوبات المعلمين',
        count: pendingPayouts,
        severity: pendingPayouts ? 'medium' : 'ok',
        actionUrl: '/admin?tab=withdrawals',
      },
      {
        id: 'support-unread',
        label: 'محادثات دعم طلاب غير مقروءة',
        count: unreadSupportMessagesValue,
        severity: unreadSupportMessagesValue ? 'high' : 'ok',
        actionUrl: '/admin?tab=messages',
      },
      {
        id: 'messages',
        label: 'رسائل تواصل جديدة',
        count: newMessages,
        severity: newMessages ? 'medium' : 'ok',
        actionUrl: '/admin?tab=messages',
      },
      {
        id: 'guardian-links',
        label: 'طلبات ربط أولياء الأمور',
        count: pendingGuardianInvitations,
        severity: 'info',
        actionUrl: '/admin?tab=people&focus=guardian-links',
      },
      {
        id: 'overdue-sessions',
        label: 'حصص انتهى موعدها ولم تُغلق',
        count: overdueAcceptedSessions,
        severity: overdueAcceptedSessions ? 'high' : 'ok',
        actionUrl: '/admin?tab=sessions&focus=overdue',
      },
      {
        id: 'missing-session-reports',
        label: 'حصص مكتملة بدون تقرير طالب',
        count: completedWithoutReports,
        severity: completedWithoutReports ? 'medium' : 'ok',
        actionUrl: '/admin?tab=sessions&focus=missing-reports',
      },
      {
        id: 'trial-requests',
        label: 'طلبات حصص تجريبية بانتظار تعيين معلم',
        count: pendingTrialRequests,
        severity: pendingTrialRequests ? 'high' : 'ok',
        actionUrl: '/admin/trials',
      },
      {
        id: 'awaiting-placement',
        label: 'اشتراكات مدفوعة بانتظار التسكين في حلقة',
        count: awaitingPlacementSubscriptions,
        severity: awaitingPlacementSubscriptions ? 'high' : 'ok',
        actionUrl: '/admin/subscriptions',
      },
      {
        id: 'low-balance-subscriptions',
        label: 'باقات طلاب قاربت على النفاد (حصتان أو أقل)',
        count: lowBalanceSubscriptionsValue,
        severity: lowBalanceSubscriptionsValue ? 'medium' : 'ok',
        actionUrl: '/admin/subscriptions',
      },
    ];

    const totalPendingActions = actions.reduce((sum, item) => sum + Number(item.count || 0), 0);
    const criticalActions = actions
      .filter((item) => item.severity === 'high')
      .reduce((sum, item) => sum + Number(item.count || 0), 0);

    return res.json({
      summary: {
        totalPendingActions,
        criticalActions,
        degraded: partialErrors.length > 0,
        partialErrors,
      },
      livePulse: {
        liveRoomsNow: liveRoomsNowValue,
        todaySessionsTotal: todaySessionsTotalValue,
        todaySessionsCompleted: todaySessionsCompletedValue,
        unreadSupportMessages: unreadSupportMessagesValue,
        newContactMessages: Number(newMessages || 0),
        lowBalanceSubscriptions: lowBalanceSubscriptionsValue,
      },
      degraded: partialErrors.length > 0,
      partialErrors,
      actions,
      recentTeachers,
      recentAudit: recentAudit.map((entry) => ({
        _id: entry._id,
        actor: entry.actor,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        reason: entry.reason,
        createdAt: entry.createdAt,
      })),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/session-control', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const focus = String(req.query.focus || 'all').trim();
    return res.json({
      focus,
      count: 0,
      summary: {
        liveCount: 0,
        todayTotal: 0,
        todayCompleted: 0,
        overdueCount: 0,
        pendingCount: 0,
        missingReportsCount: 0,
        avgRating: 0,
        ratedCount: 0,
      },
      sessions: [],
    });
  }
  try {
    const now = new Date();
    const allowedFocuses = new Set(['all', 'live', 'today', 'overdue', 'pending', 'missing-reports']);
    const focus = String(req.query.focus || 'all').trim();
    if (!allowedFocuses.has(focus)) {
      return res.status(400).json({ error: 'Invalid session control focus' });
    }

    const typeFilter = String(req.query.type || 'all').trim();
    const statusFilter = String(req.query.status || 'all').trim();
    const searchQuery = String(req.query.q || '').trim().slice(0, 120);
    const limitNum = Math.min(200, Math.max(20, Number.parseInt(req.query.limit, 10) || 150));

    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);

    const canQueryAuxModels =
      Boolean(mongoose.connection?.db) ||
      LiveSession.find !== mongoose.Model.find;

    // Discover actively live room session IDs first (fast indexed query)
    let activeLiveDocs = [];
    if (canQueryAuxModels) {
      activeLiveDocs = await LiveSession.find({
        isLive: true,
        endedAt: null,
        session: { $ne: null },
      })
        .select('session roomId isLive endedAt classroomState updatedAt')
        .lean()
        .catch(() => []);
    }
    const activeLiveSessionIds = activeLiveDocs
      .filter((ls) => !ls?.classroomState?.controls?.sessionEnded && ls?.session)
      .map((ls) => ls.session);

    const filter = {};
    if (focus === 'overdue') {
      Object.assign(filter, { status: 'accepted', scheduledAt: { $lt: now } });
    } else if (focus === 'pending') {
      filter.status = 'pending';
    } else if (focus === 'today') {
      filter.scheduledAt = { $gte: startOfToday, $lt: endOfToday };
    } else if (focus === 'live') {
      const windowLookback = new Date(now.getTime() - 120 * 60 * 1000);
      const windowLookahead = new Date(now.getTime() + 30 * 60 * 1000);
      filter.$or = [
        ...(activeLiveSessionIds.length ? [{ _id: { $in: activeLiveSessionIds } }] : []),
        {
          status: 'accepted',
          scheduledAt: { $gte: windowLookback, $lte: windowLookahead },
        },
      ];
    } else if (focus === 'missing-reports') {
      Object.assign(filter, buildMissingReportMongoFilter());
    }

    if (typeFilter !== 'all' && ['trial', 'regular', 'group_circle', 'assessment'].includes(typeFilter)) {
      filter.type = typeFilter;
    }
    if (
      statusFilter !== 'all' &&
      ['pending', 'accepted', 'completed', 'cancelled', 'rejected', 'no-show'].includes(statusFilter)
    ) {
      filter.status = statusFilter;
    }

    const [
      sessions,
      todayTotal,
      todayCompleted,
      overdueCount,
      pendingCount,
      missingReportsCount,
    ] = await Promise.all([
      Session.find(filter)
        .populate('student', 'name email phone avatar')
        .populate({
          path: 'teacher',
          select: 'personalInfo.fullName user media.profilePhoto hourlyRate',
          populate: { path: 'user', select: 'name email avatar' },
        })
        .populate('circle', 'name code')
        .populate('attendance.student', 'name email avatar')
        .sort({ scheduledAt: ['overdue', 'pending', 'today', 'live'].includes(focus) ? 1 : -1 })
        .limit(limitNum)
        .lean(),
      Session.countDocuments({ scheduledAt: { $gte: startOfToday, $lt: endOfToday } }),
      Session.countDocuments({
        scheduledAt: { $gte: startOfToday, $lt: endOfToday },
        status: 'completed',
      }),
      Session.countDocuments({ status: 'accepted', scheduledAt: { $lt: now } }),
      Session.countDocuments({ status: 'pending' }),
      Session.countDocuments(buildMissingReportMongoFilter()),
    ]);

    const sessionIds = sessions.map((s) => s._id).filter(Boolean);
    const [liveDocs, reviewDocs] =
      sessionIds.length > 0 && canQueryAuxModels
        ? await Promise.all([
            LiveSession.find({ session: { $in: sessionIds } })
              .select('session roomId isLive endedAt classroomState updatedAt')
              .lean()
              .catch(() => []),
            Review.find({ session: { $in: sessionIds } })
              .select('session student rating comment createdAt')
              .lean()
              .catch(() => []),
          ])
        : [[], []];

    const liveBySessionId = new Map(liveDocs.map((ls) => [String(ls.session), ls]));
    const reviewsBySessionId = new Map();
    for (const rev of reviewDocs) {
      const key = String(rev.session);
      if (!reviewsBySessionId.has(key)) reviewsBySessionId.set(key, []);
      reviewsBySessionId.get(key).push(rev);
    }

    let ratingSumAll = 0;
    let ratedSessionsCount = 0;

    let rows = sessions.map((session) => {
      const sid = String(session._id);
      const liveDoc = liveBySessionId.get(sid) || null;
      const roomEnded = Boolean(liveDoc?.endedAt || liveDoc?.classroomState?.controls?.sessionEnded);
      const isActivelyLive = Boolean(liveDoc?.isLive && !roomEnded && session.status === 'accepted');
      const win = sessionParticipantWindow(session);
      const canObserveLive = Boolean(
        session.status === 'accepted' && !roomEnded && (isActivelyLive || win.within)
      );

      const attendanceList = Array.isArray(session.attendance) ? session.attendance : [];
      const attendanceSummary = {
        total: attendanceList.length,
        attended: attendanceList.filter((e) => e?.status === 'attended').length,
        absent: attendanceList.filter((e) => e?.status === 'absent').length,
        excused: attendanceList.filter((e) => e?.status === 'excused').length,
        unresolved: attendanceList.filter((e) =>
          ['pending', 'confirmed'].includes(String(e?.status || 'pending'))
        ).length,
      };

      const hasReport = hasSessionTeacherReport(session);
      const reportCount =
        (session.studentReports || []).length || (hasReport ? 1 : 0);

      // Combine Review collection + Session inline studentFeedback/studentFeedbacks
      const revs = reviewsBySessionId.get(sid) || [];
      let ratingAvg = 0;
      let ratingCount = 0;
      let primaryComment = '';
      let wouldContinue = null;

      if (revs.length > 0) {
        ratingCount = revs.length;
        ratingAvg =
          Math.round((revs.reduce((acc, r) => acc + Number(r.rating || 0), 0) / revs.length) * 10) / 10;
        primaryComment = revs.find((r) => r.comment)?.comment || '';
      } else if (session.type === 'group_circle' && Array.isArray(session.studentFeedbacks) && session.studentFeedbacks.length > 0) {
        ratingCount = session.studentFeedbacks.length;
        ratingAvg =
          Math.round(
            (session.studentFeedbacks.reduce((acc, f) => acc + Number(f.rating || 0), 0) / ratingCount) * 10
          ) / 10;
        primaryComment = session.studentFeedbacks.find((f) => f.comment)?.comment || '';
      } else if (session.studentFeedback?.rating) {
        ratingCount = 1;
        ratingAvg = Number(session.studentFeedback.rating);
        primaryComment = session.studentFeedback.comment || '';
      }

      if (session.studentFeedback && typeof session.studentFeedback.wouldContinue === 'boolean') {
        wouldContinue = session.studentFeedback.wouldContinue;
      } else if (Array.isArray(session.studentFeedbacks) && session.studentFeedbacks.length > 0) {
        const cont = session.studentFeedbacks.find((f) => typeof f.wouldContinue === 'boolean');
        if (cont) wouldContinue = cont.wouldContinue;
      }

      if (ratingCount > 0 && ratingAvg > 0) {
        ratingSumAll += ratingAvg;
        ratedSessionsCount += 1;
      }

      const ev = session.teacherEvaluation || null;
      const teacherEvaluationSummary = hasReport && ev
        ? {
            memorization: ev.memorization ?? null,
            tajweed: ev.tajweed ?? null,
            attendance: ev.attendance ?? null,
            surahRecited: ev.surahRecited || '',
            fromAyah: ev.fromAyah ?? null,
            toAyah: ev.toAyah ?? null,
            nextHomework: ev.nextHomework || '',
            overallNotes: ev.overallNotes || '',
            recommendedLevel: ev.recommendedLevel || '',
            recommendedTrack: ev.recommendedTrack || '',
          }
        : null;

      return {
        _id: session._id,
        shortCode: `#${sid.slice(-4).toUpperCase()}`,
        type: session.type || 'regular',
        status: session.status,
        scheduledAt: session.scheduledAt,
        duration: session.duration || 60,
        timezone: session.timezone || 'Africa/Cairo',
        student: session.student
          ? {
              _id: session.student._id,
              name: session.student.name,
              email: session.student.email,
              phone: session.student.phone,
              avatar: session.student.avatar,
            }
          : null,
        teacher: session.teacher
          ? {
              _id: session.teacher._id,
              userId: session.teacher.user?._id || session.teacher.user || null,
              name: session.teacher.user?.name || session.teacher.personalInfo?.fullName || 'معلم',
              email: session.teacher.user?.email || '',
              avatar: session.teacher.media?.profilePhoto || session.teacher.user?.avatar || '',
            }
          : null,
        circle: session.circle ? { _id: session.circle._id, name: session.circle.name, code: session.circle.code || '' } : null,
        attendance: attendanceList.map((entry) => ({
          studentId: entry?.student?._id || entry?.student || null,
          studentName: entry?.student?.name || 'طالب',
          studentEmail: entry?.student?.email || '',
          status: entry?.status || 'pending',
          excuseReason: entry?.excuseReason || '',
          eligibleForCompensation: Boolean(entry?.eligibleForCompensation),
        })),
        attendanceCount: attendanceList.length,
        attendanceSummary,
        hasTeacherReport: hasReport,
        reportCount,
        teacherEvaluation: teacherEvaluationSummary,
        studentRating:
          ratingCount > 0
            ? {
                count: ratingCount,
                average: ratingAvg,
                comment: primaryComment,
                wouldContinue,
              }
            : null,
        liveRoom: {
          provisioned: Boolean(liveDoc),
          roomId: liveDoc?.roomId || session.roomId || sid,
          isLive: isActivelyLive,
          sessionEnded: roomEnded,
          mushafPage: liveDoc?.classroomState?.mushaf?.page || null,
          totalStars: liveDoc?.classroomState?.engagement?.totalStars || 0,
          endedAt: liveDoc?.endedAt || null,
        },
        canObserveLive,
        joinWindowPhase: !win.valid
          ? 'invalid'
          : now.getTime() < win.opensAt.getTime()
            ? 'early'
            : now.getTime() > win.closesAt.getTime()
              ? 'expired'
              : 'open',
        meetingAvailable: Boolean(session.meetingLink),
        roomId: liveDoc?.roomId || session.roomId || sid,
        recordingAvailable: Boolean(session.recordingUrl),
        financial: {
          amount: Number(session.earnings?.amount || 0),
          status: session.earnings?.status || 'pending',
          agreedHourlyRate: session.agreedHourlyRate ?? session.teacher?.hourlyRate ?? null,
        },
        cancellationReason: session.cancellationReason || '',
        notes: session.notes || '',
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      };
    });

    if (focus === 'live') {
      rows = rows.filter((r) => r.liveRoom.isLive || r.canObserveLive);
    }

    if (searchQuery) {
      const needle = searchQuery.toLowerCase().replace(/^#/, '');
      rows = rows.filter((r) => {
        const hay = [
          String(r._id),
          r.shortCode,
          r.student?.name,
          r.student?.email,
          r.student?.phone,
          r.teacher?.name,
          r.teacher?.email,
          r.circle?.name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    await logAdminAction({
      req,
      action: 'session-control.viewed',
      entityType: 'session-control',
      entityId: focus,
      reason: `Admin opened session control: ${focus}`,
      metadata: { focus, resultCount: rows.length },
    }).catch(() => {});

    return res.json({
      focus,
      count: rows.length,
      summary: {
        liveCount: activeLiveSessionIds.length,
        todayTotal,
        todayCompleted,
        overdueCount,
        pendingCount,
        missingReportsCount,
        avgRating: ratedSessionsCount > 0 ? Math.round((ratingSumAll / ratedSessionsCount) * 10) / 10 : 0,
        ratedCount: ratedSessionsCount,
      },
      sessions: rows,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.put('/session-control/:id/status', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid session id' });
    }
    const session = await Session.findById(req.params.id);
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });

    const { status, reason, resolvePendingAttendanceAs } = req.body || {};
    if (!['accepted', 'completed', 'cancelled', 'no-show'].includes(status)) {
      return res.status(400).json({ error: 'حالة الحصة غير مدعومة' });
    }

    const wasAlreadyCompleted = session.status === 'completed';

    if (wasAlreadyCompleted && status !== 'completed') {
      return res.status(409).json({
        error: 'لا يمكن إلغاء أو تعديل حالة حصة مكتملة بعد تسويتها مالياً',
        code: 'COMPLETED_SESSION_IMMUTABLE',
      });
    }

    let subscriptionUsage = null;

    if (status === 'accepted') {
      if (session.status !== 'pending') {
        return res.status(409).json({
          error: 'يمكن تأكيد الحصص المعلقة فقط',
          code: 'SESSION_NOT_PENDING',
        });
      }
      session.status = 'accepted';
      if (!session.meetingLink) {
        meetingService.attachToSession(session);
      }
      await session.save();
      if (Boolean(mongoose.connection?.db) && session.student) {
        notifySessionAccepted(session, session.student, session.meetingLink).catch(() => {});
      }
    } else if (status === 'completed') {
      if (!wasAlreadyCompleted && session.status !== 'accepted') {
        return res.status(409).json({
          error: 'لا يمكن إغلاق الحصة كمكتملة إلا إذا كانت مقبولة ومجدولة (accepted)',
          code: 'SESSION_NOT_ACCEPTED',
          currentStatus: session.status,
        });
      }
      if (!wasAlreadyCompleted && session.scheduledAt && new Date(session.scheduledAt).getTime() > Date.now()) {
        return res.status(409).json({
          error: 'لا يمكن إنهاء الحصة قبل موعد بدايتها',
          code: 'SESSION_NOT_STARTED',
          scheduledAt: session.scheduledAt,
        });
      }

      if (session.type === 'group_circle' && !wasAlreadyCompleted) {
        const unresolved = (session.attendance || []).filter(
          (entry) => ['pending', 'confirmed'].includes(String(entry.status || 'pending'))
        );
        if (unresolved.length) {
          if (['attended', 'absent'].includes(resolvePendingAttendanceAs)) {
            for (const entry of session.attendance || []) {
              if (['pending', 'confirmed'].includes(String(entry.status || 'pending'))) {
                entry.status = resolvePendingAttendanceAs;
              }
            }
          } else {
            return res.status(409).json({
              error: 'يجب حسم حضور طلاب الحلقة قبل إغلاق الحصة كمكتملة',
              code: 'GROUP_ATTENDANCE_INCOMPLETE',
              unresolvedCount: unresolved.length,
            });
          }
        }
      }

      const teacher = session.teacher ? await Teacher.findById(session.teacher) : null;
      const hourlyRate = Number(session.agreedHourlyRate ?? teacher?.hourlyRate ?? 50);
      const sessionDuration = Math.max(1, Number(session.duration || 60));
      const sessionRate = calculateSessionEarning(hourlyRate, sessionDuration);
      const attendedCount = (session.attendance || []).filter((entry) => entry.status === 'attended').length;
      const oneOnOneStudentAttendance = session.student
        ? (session.attendance || []).find(
            (entry) => entry.student && String(entry.student) === String(session.student)
          )
        : null;
      const hasEligibleRegularExcuse = Boolean(
        session.type === 'regular'
        && oneOnOneStudentAttendance?.status === 'excused'
        && oneOnOneStudentAttendance?.eligibleForCompensation === true
      );

      // A 1-on-1 lesson the student excused early (credit preserved) never took
      // place: closing it as "completed" would pay the teacher while the
      // student keeps the credit. The admin must cancel it instead.
      if (!wasAlreadyCompleted && hasEligibleRegularExcuse) {
        return res.status(409).json({
          error: 'اعتذر الطالب مبكراً عن هذه الحصة الفردية؛ لا يمكن إغلاقها كمكتملة. استخدم الإلغاء بدلاً من ذلك.',
          code: 'SESSION_EXCUSED_IN_ADVANCE',
        });
      }

      if (!wasAlreadyCompleted) {
        session.status = 'completed';
        session.earnings = session.earnings || {};
        session.earnings.amount = (session.type === 'group_circle' && attendedCount === 0)
          ? 0
          : (session.earnings.amount || sessionRate);
        session.earnings.status = session.earnings.status === 'paid' ? 'paid' : 'pending';
        if (typeof session.validate === 'function') {
          await session.validate();
        }
      }

      if (
        (session.type === 'group_circle' || session.type === 'regular')
        && !hasEligibleRegularExcuse
      ) {
        subscriptionUsage = await settleSubscriptionUsageForSession(session);
      }

      if (!wasAlreadyCompleted) {
        await session.save();
      }

      if (session.teacher && !(session.type === 'group_circle' && attendedCount === 0)) {
        await ensureSessionEarning({
          sessionId: session._id,
          teacherId: session.teacher,
          amount: session.earnings?.amount || sessionRate,
          currency: 'EGP',
          attendeesCount: session.student ? 1 : Math.max(0, attendedCount),
          notes: session.type === 'trial'
            ? 'حصة تجريبية مكتملة (إغلاق إداري)'
            : session.type === 'group_circle'
              ? 'حصة جماعية مكتملة (إغلاق إداري)'
              : 'حصة منتظمة مكتملة (إغلاق إداري)',
        });
      }

      if (teacher?._id) {
        const [completedCount, durationAgg] = await Promise.all([
          Session.countDocuments({ teacher: teacher._id, status: 'completed' }),
          Session.aggregate([
            { $match: { teacher: teacher._id, status: 'completed' } },
            { $group: { _id: null, totalMinutes: { $sum: { $ifNull: ['$duration', 60] } } } },
          ]),
        ]);
        await Teacher.findByIdAndUpdate(teacher._id, {
          $set: {
            'stats.totalSessions': completedCount,
            'stats.totalHours': Math.round(((durationAgg[0]?.totalMinutes || 0) / 60) * 100) / 100,
          },
        });
      }

      if (!wasAlreadyCompleted) {
        const { processReferralFirstSession } = require('./referrals');
        if (
          session.student
          && (!oneOnOneStudentAttendance || !['absent', 'excused'].includes(oneOnOneStudentAttendance.status))
        ) {
          processReferralFirstSession(String(session.student)).catch(() => {});
        } else if (session.type === 'group_circle') {
          for (const entry of session.attendance || []) {
            if (entry.status === 'attended' && entry.student) {
              processReferralFirstSession(String(entry.student)).catch(() => {});
            }
          }
        }
      }
    } else {
      session.status = status;
      if (status === 'cancelled' && reason) {
        session.cancellationReason = String(reason).trim().slice(0, 500);
      }
      await session.save();
    }

    // Close any open LiveSession room when admin finalizes a session
    if (['completed', 'cancelled', 'no-show'].includes(status) && Boolean(mongoose.connection?.db)) {
      try {
        const ls = await LiveSession.findOne({ session: session._id });
        if (ls && (ls.isLive || !ls.endedAt)) {
          const { applyHostStatePatch } = require('../services/classroomStateService');
          ls.isLive = false;
          ls.endedAt = ls.endedAt || new Date();
          ls.classroomState = applyHostStatePatch(ls.classroomState, {
            controls: { sessionEnded: true, endedAtMs: Date.now() },
          });
          if (typeof ls.markModified === 'function') ls.markModified('classroomState');
          await ls.save();
        }
      } catch {
        // non-blocking
      }
    }

    await logAdminAction({
      req,
      action: `session-control.status.${status}`,
      entityType: 'session',
      entityId: String(session._id),
      reason: String(reason || `تحديث حالة الحصة إلى ${status} من مركز التحكم`).trim().slice(0, 200),
      metadata: { status, wasAlreadyCompleted },
    }).catch(() => {});

    return res.json({
      success: true,
      session,
      ...(subscriptionUsage ? { subscriptionUsage } : {}),
    });
  } catch (error) {
    console.error('Admin session-control status update error:', error);
    return res.status(400).json({ error: 'تعذر تحديث حالة الحصة حالياً' });
  }
});

/**
 * Runs `work` inside one Mongo transaction when available. Every sensitive admin
 * action below writes its audit row FIRST inside this scope, so a failed audit
 * leaves exactly zero modifications behind.
 */
function canStartAdminTransaction() {
  if (typeof mongoose.startSession !== 'function') return false;
  if (mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession) return true;
  return mongoose.connection?.readyState === 1;
}

function attachAdminSession(query, dbSession) {
  if (dbSession && query && typeof query.session === 'function') {
    return query.session(dbSession);
  }
  return query;
}

async function runAdminTransaction(work) {
  if (!canStartAdminTransaction()) {
    return work(null);
  }
  const session = await mongoose.startSession();
  try {
    let output;
    await session.withTransaction(async () => {
      output = await work(session);
    });
    return output;
  } finally {
    await session.endSession();
  }
}

/**
 * OPS-06 — administrative reschedule. Moves a pending/accepted session to a new
 * future slot after checking the teacher's calendar, and resets its reminders.
 */
router.post('/session-control/:id/reschedule', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
    }

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 10) {
      return res.status(400).json({
        error: 'سبب إعادة الجدولة إلزامي (10 أحرف على الأقل)',
        code: 'RESCHEDULE_REASON_REQUIRED',
      });
    }

    const nextStart = new Date(req.body?.scheduledAt);
    if (Number.isNaN(nextStart.getTime()) || nextStart.getTime() <= Date.now()) {
      return res.status(400).json({
        error: 'الموعد الجديد يجب أن يكون تاريخاً صالحاً في المستقبل',
        code: 'INVALID_SCHEDULE_TIME',
      });
    }

    const requestedDuration = req.body?.duration === undefined
      ? null
      : Number(req.body.duration);
    if (requestedDuration !== null && (!Number.isFinite(requestedDuration) || requestedDuration < 15 || requestedDuration > 180)) {
      return res.status(400).json({
        error: 'مدة الحصة يجب أن تكون بين 15 و180 دقيقة',
        code: 'INVALID_SESSION_DURATION',
      });
    }

    const session = await Session.findById(req.params.id);
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });

    if (!['pending', 'accepted'].includes(session.status)) {
      return res.status(409).json({
        error: 'لا يمكن إعادة جدولة إلا الحصص المعلقة أو المقبولة',
        code: 'SESSION_NOT_RESCHEDULABLE',
        currentStatus: session.status,
      });
    }

    const nextDuration = requestedDuration !== null
      ? Math.round(requestedDuration)
      : Math.max(15, Number(session.duration) || 60);

    // Teacher calendar conflict.
    if (session.teacher) {
      const candidates = await Session.find({
        _id: { $ne: session._id },
        teacher: session.teacher,
        status: { $in: ['pending', 'accepted'] },
        scheduledAt: {
          $gte: new Date(nextStart.getTime() - 180 * 60 * 1000),
          $lte: new Date(nextStart.getTime() + 180 * 60 * 1000),
        },
      }).select('_id scheduledAt duration').limit(20).lean();

      const clash = candidates.find((row) => overlaps(
        nextStart,
        nextDuration,
        row.scheduledAt,
        row.duration
      ));
      if (clash) {
        return res.status(409).json({
          error: 'الموعد الجديد يتعارض مع حصة أخرى لنفس المعلم',
          code: 'TEACHER_SLOT_CONFLICT',
          conflictSessionId: String(clash._id),
        });
      }
    }

    const before = {
      scheduledAt: session.scheduledAt,
      duration: session.duration,
      status: session.status,
    };

    const result = await runAdminTransaction(async (dbSession) => {
      // FAIL-CLOSED: the audit row is the first write of the transaction.
      let auditEntry;
      try {
        auditEntry = await logAdminAction({
          req,
          action: 'session-control.rescheduled',
          entityType: 'session',
          entityId: String(session._id),
          reason,
          metadata: {
            teacherId: session.teacher ? String(session.teacher) : null,
            studentId: session.student ? String(session.student) : null,
          },
          before,
          after: { scheduledAt: nextStart, duration: nextDuration, status: session.status },
          session: dbSession,
        });
      } catch (auditError) {
        if (auditError && typeof auditError === 'object' && !auditError.code) {
          auditError.code = 'AUDIT_LOG_REQUIRED';
        }
        throw auditError;
      }
      if (!auditEntry && mongoose.connection.readyState === 1) {
        const err = new Error('Reschedule audit record could not be written');
        err.code = 'AUDIT_LOG_REQUIRED';
        throw err;
      }

      const update = {
        $set: {
          scheduledAt: nextStart,
          duration: nextDuration,
          // New slot → notifications must fire again.
          'reminders.dayBeforeSent': false,
          'reminders.halfHourSent': false,
        },
        $unset: {
          'reminders.dayBeforeSentAt': 1,
        },
      };
      await Session.updateOne({ _id: session._id }, update, dbSession ? { session: dbSession } : undefined);

      return { scheduledAt: nextStart, duration: nextDuration };
    });

    return res.json({
      success: true,
      sessionId: String(session._id),
      before,
      after: { ...result, status: session.status },
      remindersReset: true,
    });
  } catch (error) {
    const status = error?.code === 'AUDIT_LOG_REQUIRED' ? 500 : 400;
    return res.status(status).json({
      error: error?.code === 'AUDIT_LOG_REQUIRED'
        ? 'تعذر تسجيل إعادة الجدولة — لم يُطبَّق أي تغيير'
        : safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

/**
 * OPS-09 — reverse a session that was completed by mistake.
 * Restores the student's credit and appends a reversing ledger entry (the original
 * earning is never deleted: the ledger is append-only).
 */
router.post('/session-control/:id/reverse-completion', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
    }

    const targetStatus = String(req.body?.targetStatus || '').trim();
    if (!['accepted', 'cancelled', 'no-show'].includes(targetStatus)) {
      return res.status(400).json({
        error: 'الحالة البديلة يجب أن تكون accepted أو cancelled أو no-show',
        code: 'INVALID_TARGET_STATUS',
      });
    }

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 15) {
      return res.status(400).json({
        error: 'سبب عكس الإغلاق إلزامي (15 حرفاً على الأقل)',
        code: 'REVERSE_REASON_REQUIRED',
      });
    }

    if (String(req.body?.confirmationText || '').trim().toUpperCase() !== 'REVERSE') {
      return res.status(400).json({
        error: 'عكس الإغلاق يتطلب تأكيداً صريحاً بكتابة REVERSE',
        code: 'REVERSE_CONFIRMATION_REQUIRED',
      });
    }

    const session = await Session.findById(req.params.id);
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });

    if (session.status !== 'completed') {
      return res.status(409).json({
        error: 'لا يمكن عكس الإغلاق إلا لحصة مكتملة',
        code: 'SESSION_NOT_COMPLETED',
        currentStatus: session.status,
      });
    }

    const now = new Date();
    const before = {
      status: session.status,
      earningsAmount: Number(session.earnings?.amount || 0),
      earningsStatus: session.earnings?.status || null,
    };

    const result = await runAdminTransaction(async (dbSession) => {
      const opts = dbSession ? { session: dbSession } : undefined;

      // FAIL-CLOSED: audit first.
      let auditEntry;
      try {
        auditEntry = await logAdminAction({
          req,
          action: 'session-control.completion-reversed',
          entityType: 'session',
          entityId: String(session._id),
          reason,
          metadata: {
            targetStatus,
            teacherId: session.teacher ? String(session.teacher) : null,
            studentId: session.student ? String(session.student) : null,
          },
          before,
          after: { status: targetStatus, earningsStatus: 'cancelled' },
          session: dbSession,
        });
      } catch (auditError) {
        if (auditError && typeof auditError === 'object' && !auditError.code) {
          auditError.code = 'AUDIT_LOG_REQUIRED';
        }
        throw auditError;
      }
      if (!auditEntry && mongoose.connection.readyState === 1) {
        const err = new Error('Completion reversal audit record could not be written');
        err.code = 'AUDIT_LOG_REQUIRED';
        throw err;
      }

      // 1) Restore student credits for every usage row of this session.
      const usages = await attachAdminSession(
        SubscriptionUsage.find({
          session: session._id,
          outcome: { $ne: 'reversed' },
        }).limit(200),
        dbSession
      );

      let reversedSubscriptions = 0;
      for (const usage of usages) {
        if (usage.outcome === 'consumed') {
          const subscription = await attachAdminSession(
            StudentSubscription.findById(usage.subscription),
            dbSession
          );
          if (subscription) {
            const used = Math.max(0, Number(subscription.sessionsUsed || 0) - 1);
            const remaining = Number(subscription.sessionsRemaining || 0) + 1;
            const setFields = { sessionsUsed: used, sessionsRemaining: remaining };

            const restoredCircleId = subscription.circle || usage.circle || null;
            if (subscription.status === 'completed') {
              const isPrivatePlan = String(subscription.planKey || '').startsWith('private');
              setFields.status = (restoredCircleId || isPrivatePlan || subscription.startedAt)
                ? 'active'
                : 'awaiting_placement';
              if (restoredCircleId && !subscription.circle) {
                setFields.circle = restoredCircleId;
              }
            }
            const update = { $set: setFields };
            if (subscription.status === 'completed') update.$unset = { completedAt: 1 };

            await StudentSubscription.updateOne({ _id: subscription._id }, update, opts);
            const canRestoreCircleRoster = mongoose.connection?.readyState === 1
              || GroupCircle.updateOne !== mongoose.Model?.updateOne;
            if (subscription.status === 'completed' && restoredCircleId && subscription.student && canRestoreCircleRoster) {
              await Promise.all([
                GroupCircle.updateOne(
                  { _id: restoredCircleId },
                  { $addToSet: { students: subscription.student } },
                  opts
                ),
                User.updateOne(
                  { _id: subscription.student },
                  { $set: { circle: restoredCircleId } },
                  opts
                ),
              ]);
            }
            reversedSubscriptions += 1;
          }
        }

        await SubscriptionUsage.updateOne(
          { _id: usage._id },
          {
            $set: {
              outcome: 'reversed',
              reason: 'completion_reversed',
              reversedAt: now,
              reversedBy: req.user.id,
            },
          },
          opts
        );
      }

      // 2) Append-only financial reversal for the teacher (cycle-aware so a
      // reopened session that is later taught for real can still earn cleanly).
      let ledgerReversed = false;
      const earningQuery = TeacherLedger.findOne({
        session: session._id,
        type: 'session_earning',
        status: 'completed',
      });
      const earning = await attachAdminSession(
        typeof earningQuery?.sort === 'function' ? earningQuery.sort({ createdAt: -1 }) : earningQuery,
        dbSession
      );

      if (earning && Number(earning.amount) > 0) {
        const cycleSuffix = earning.idempotencyKey && earning.idempotencyKey.includes(':r')
          ? earning.idempotencyKey.slice(earning.idempotencyKey.indexOf(':r'))
          : '';
        const reversalKey = `reversal:session:${session._id}${cycleSuffix}`;
        const existingReversal = await attachAdminSession(
          TeacherLedger.findOne({ idempotencyKey: reversalKey }),
          dbSession
        );
        if (!existingReversal) {
          try {
            await TeacherLedger.create([{
              teacher: earning.teacher,
              type: 'deduction',
              amount: earning.amount,
              currency: earning.currency,
              status: 'completed',
              session: session._id,
              attendeesCount: earning.attendeesCount || 0,
              notes: reason,
              description: 'قيد عكسي لعكس إغلاق حصة مكتملة بالخطأ',
              processedBy: req.user.id,
              processedAt: now,
              idempotencyKey: reversalKey,
            }], dbSession ? { session: dbSession } : undefined);
            ledgerReversed = true;
          } catch (ledgerError) {
            if (ledgerError?.code !== 11000) throw ledgerError;
            // Concurrent reversal already wrote it — idempotent success.
          }
        }
      }

      // 3) Mark the session itself.
      const sessionUpdate = {
        $set: {
          status: targetStatus,
          'earnings.status': 'cancelled',
          ...(targetStatus === 'cancelled' ? { cancellationReason: reason.slice(0, 500) } : {}),
        },
      };
      await Session.updateOne({ _id: session._id }, sessionUpdate, opts);

      return { reversedSubscriptions, ledgerReversed, usages: usages.length };
    });

    return res.json({
      success: true,
      sessionId: String(session._id),
      before,
      after: { status: targetStatus, earningsStatus: 'cancelled' },
      ...result,
    });
  } catch (error) {
    const status = error?.code === 'AUDIT_LOG_REQUIRED' ? 500 : 400;
    return res.status(status).json({
      error: error?.code === 'AUDIT_LOG_REQUIRED'
        ? 'تعذر تسجيل عكس الإغلاق — لم يُطبَّق أي تغيير'
        : safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

router.post('/session-control/:id/nudge-teacher', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid session id' });
    }
    const session = await Session.findById(req.params.id)
      .populate('teacher', 'user personalInfo.fullName')
      .populate('student', 'name')
      .populate('circle', 'name')
      .lean();
    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }
    const teacherUserId = session.teacher?.user?._id || session.teacher?.user;
    if (!teacherUserId) {
      return res.status(400).json({ error: 'لا يوجد حساب معلم مرتبط بهذه الحصة' });
    }

    const learnerLabel = session.circle?.name || session.student?.name || 'الطالب';
    const customNote = String(req.body?.note || '').trim().slice(0, 300);
    const titleAr =
      session.status === 'pending'
        ? 'تذكير إداري: تأكيد موعد حصة معلّقة'
        : session.status === 'accepted'
          ? 'تذكير إداري: إغلاق الحصة ورصد التقييم'
          : 'تذكير إداري: استكمال التقرير التربوي للحصة';
    const msgAr =
      customNote ||
      (session.status === 'pending'
        ? `يرجى مراجعة وتأكيد حصة (${learnerLabel}) المعلقة في أقرب وقت.`
        : `يرجى استكمال إجراءات الإغلاق والتقييم التربوي لحصة (${learnerLabel}).`);

    const Notification = require('../models/Notification');
    if (Boolean(mongoose.connection?.db) || Notification.create !== mongoose.Model.create) {
      await notifyUser(teacherUserId, {
        type: 'system',
        title: { ar: titleAr, en: 'Admin Reminder: Session Follow-up' },
        message: { ar: msgAr, en: msgAr },
        data: {
          session: session._id,
          actionUrl: `/teacher/dashboard?tab=sessions&evaluate=${session._id}`,
        },
        priority: 'high',
      }).catch(() => {});
    }

    await logAdminAction({
      req,
      action: 'session-control.nudge-teacher',
      entityType: 'session',
      entityId: String(session._id),
      reason: msgAr.slice(0, 200),
      metadata: { status: session.status, teacherId: String(session.teacher?._id || '') },
    }).catch(() => {});

    return res.json({ success: true, message: 'تم إرسال التذكير الفوري للمعلم بنجاح' });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/audit', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    return res.json({ entries: [], total: 0 });
  }
  try {
    const filter = {};
    if (req.query.entityType && req.query.entityType !== 'all') {
      filter.entityType = String(req.query.entityType);
    }
    if (req.query.entityId) filter.entityId = String(req.query.entityId);
    if (req.query.action) filter.action = String(req.query.action);

    const cleanSearch = String(req.query.q || '').trim().slice(0, 80);
    if (cleanSearch) {
      const escaped = cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escaped, 'i');
      filter.$or = [
        { action: rx },
        { entityType: rx },
        { entityId: rx },
        { reason: rx },
        { 'request.path': rx },
      ];
    }

    const limit = Math.max(1, Math.min(300, Number(req.query.limit) || 150));
    const canCount = mongoose.connection.readyState === 1 || AdminAuditLog.countDocuments !== mongoose.Model.countDocuments;
    const [entries, totalCount] = await Promise.all([
      AdminAuditLog.find(filter)
        .populate('actor', 'name email')
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean(),
      canCount ? AdminAuditLog.countDocuments(filter) : Promise.resolve(null),
    ]);

    return res.json({
      entries,
      total: typeof totalCount === 'number' ? totalCount : (Array.isArray(entries) ? entries.length : 0),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/stats', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const mockUsers = getMockUsers();
    const mockTeachers = getMockTeachers();
    const mockCircles = getMockCircles();
    return res.json({
      totalStudents: mockUsers.filter((u) => u.role === 'student').length,
      totalTeachers: mockTeachers.filter((t) => t.status === 'approved').length,
      totalSessions: 0,
      totalCourses: 0,
      totalEnrollments: 0,
      pendingTeachers: mockTeachers.filter((t) => ['pending', 'under-review'].includes(t.status)).length,
      totalCircles: mockCircles.length,
      pendingTrials: 0,
      totalHours: 0,
      totalEarnings: 0,
    });
  }
  try {
    const GroupCircle = require('../models/GroupCircle');
    const TrialRequest = require('../models/TrialRequest');
    const [totalStudents, approvedTeachers, pendingTeachers, totalSessions, totalCourses, totalEnrollments, totalCircles, pendingTrials] = await Promise.all([
      User.countDocuments({ role: 'student' }),
      Teacher.countDocuments({ status: 'approved', isVerified: true }),
      Teacher.countDocuments({ status: { $in: ['pending', 'under-review'] } }),
      Session.countDocuments({ status: 'completed' }),
      Course.countDocuments({ status: 'published' }),
      Enrollment.countDocuments({ status: 'active' }),
      GroupCircle.countDocuments({ status: { $ne: 'completed' } }),
      TrialRequest.countDocuments({ status: 'pending' }),
    ]);
    const completedAgg = await Session.aggregate([
      { $match: { status: 'completed' } },
      {
        $group: {
          _id: null,
          totalMinutes: { $sum: { $ifNull: ['$duration', 60] } },
          totalEarnings: {
            $sum: {
              $cond: [{ $gt: ['$earnings.amount', 0] }, '$earnings.amount', 0],
            },
          },
        },
      },
    ]);
    const totalMinutes = Number(completedAgg[0]?.totalMinutes) || 0;
    const totalHours = Math.round((totalMinutes / 60) * 10) / 10;

    // CMD-01: `totalEarnings` is the teachers' cost, not the academy's revenue.
    // Collected revenue is the money actually settled through Payment.
    // F03 follow-up: a partially refunded payment still left real money in the
    // treasury, so revenue must be GROSS − REFUNDED, never "succeeded only".
    const revenueByCurrency = { EGP: 0, USD: 0 };
    const grossRevenueByCurrency = { EGP: 0, USD: 0 };
    const refundedByCurrency = { EGP: 0, USD: 0 };
    const canAggregatePayments = (
      mongoose.connection.readyState === 1
      || Payment.aggregate !== mongoose.Model.aggregate
    ) && typeof Payment.aggregate === 'function';
    if (canAggregatePayments) {
      try {
        const revenueAgg = await Payment.aggregate([
          { $match: { status: { $in: ['succeeded', 'partially_refunded', 'refunded'] } } },
          {
            $group: {
              _id: '$currency',
              grossMinor: { $sum: '$amountMinor' },
              refundedMinor: { $sum: { $ifNull: ['$refundedAmountMinor', 0] } },
              netMinor: {
                $sum: {
                  $max: [0, { $subtract: ['$amountMinor', { $ifNull: ['$refundedAmountMinor', 0] }] }],
                },
              },
            },
          },
        ]);
        for (const row of revenueAgg || []) {
          const currency = row?._id === 'USD' ? 'USD' : 'EGP';
          grossRevenueByCurrency[currency] = Math.round(Number(row?.grossMinor) || 0) / 100;
          refundedByCurrency[currency] = Math.round(Number(row?.refundedMinor) || 0) / 100;
          revenueByCurrency[currency] = Math.round(Number(row?.netMinor) || 0) / 100;
        }
      } catch (revenueError) {
        // Degraded: expose null rather than a fake zero.
        revenueByCurrency.EGP = null;
        revenueByCurrency.USD = null;
        grossRevenueByCurrency.EGP = null;
        grossRevenueByCurrency.USD = null;
        refundedByCurrency.EGP = null;
        refundedByCurrency.USD = null;
      }
    }

    res.json({
      totalStudents,
      totalTeachers: approvedTeachers,
      totalSessions,
      totalCourses,
      totalEnrollments,
      pendingTeachers,
      totalCircles,
      pendingTrials,
      totalHours,
      totalEarnings: completedAgg[0]?.totalEarnings || 0,
      totalTeacherEarnings: completedAgg[0]?.totalEarnings || 0,
      revenueByCurrency,
      grossRevenueByCurrency,
      refundedByCurrency,
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/teachers/approved', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const list = getMockTeachers()
      .filter((t) => t.status === 'approved')
      .map((t) => ({
        ...t,
        user: findMockUserById(t.user?._id || t.user) || { _id: t.user, name: t.personalInfo?.fullName || 'معلم', email: '' },
      }));
    return res.json(list);
  }
  try {
    const teachers = await Teacher.find({ status: 'approved', isVerified: true })
      .select('-documents -storageOwner')
      .populate('user', 'name email avatar')
      .sort({ createdAt: -1 })
      .limit(200);
    res.json(teachers);
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/teachers/pending', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const list = getMockTeachers()
      .filter((t) => ['pending', 'under-review'].includes(t.status))
      .map((t) => ({
        ...t,
        user: findMockUserById(t.user?._id || t.user) || { _id: t.user, name: t.personalInfo?.fullName || 'معلم', email: '' },
      }));
    return res.json(list);
  }
  try {
    const teachers = await Teacher.find({ status: { $in: ['pending', 'under-review'] } })
      .select('-documents -storageOwner')
      .populate('user', 'name email avatar')
      .sort({ createdAt: -1 })
      .limit(200);
    res.json(teachers);
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/teachers/directory', protect, authorize('admin'), async (req, res) => {
  try {
    const requestedStatus = String(req.query.status || 'approved').trim();
    const gender = ['male', 'female'].includes(req.query.gender) ? req.query.gender : 'all';
    const visibility = ['public', 'hidden'].includes(req.query.visibility) ? req.query.visibility : 'all';
    const q = String(req.query.q || '').trim().slice(0, 120);
    const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
    // OPS-03: the previous ceiling of 60 silently hid every teacher beyond the sixtieth.
    const limit = Math.max(1, Math.min(200, Number.parseInt(req.query.limit, 10) || 24));

    if (isMockMode && !isDBConnected()) {
      const allTeachers = getMockTeachers().map((t) => ({
        ...t,
        user: findMockUserById(t.user?._id || t.user) || { _id: t.user, name: t.personalInfo?.fullName || 'معلم', email: '' },
      }));
      const counts = {
        approved: allTeachers.filter((t) => t.status === 'approved').length,
        pendingReview: allTeachers.filter((t) => ['pending', 'under-review'].includes(t.status)).length,
        suspended: allTeachers.filter((t) => t.status === 'suspended').length,
        rejected: allTeachers.filter((t) => t.status === 'rejected').length,
      };
      const filtered = allTeachers.filter((t) => {
        if (requestedStatus === 'approved' && t.status !== 'approved') return false;
        if (requestedStatus === 'pending' && !['pending', 'under-review'].includes(t.status)) return false;
        if (requestedStatus === 'archived' && !['suspended', 'rejected'].includes(t.status)) return false;
        if (['suspended', 'rejected', 'under-review'].includes(requestedStatus) && t.status !== requestedStatus) return false;
        if (gender !== 'all' && t.personalInfo?.gender !== gender) return false;
        if (visibility === 'public' && t.isPublic === false) return false;
        if (visibility === 'hidden' && t.isPublic !== false) return false;
        if (q) {
          const lower = q.toLowerCase();
          return [t.personalInfo?.fullName, t.user?.name, t.user?.email, t.personalInfo?.country, t.personalInfo?.city]
            .some((val) => String(val || '').toLowerCase().includes(lower));
        }
        return true;
      });
      const total = filtered.length;
      const teachers = filtered.slice((page - 1) * limit, page * limit).map((t) => ({
        ...t,
        operationalMetrics: {
          activeCirclesCount: 0,
          enrolledStudentsCount: 0,
          lockedSubscriptionsCount: 0,
          pendingSessionsCount: 0,
          overdueSessionsCount: 0,
          missingReportsCount: 0,
        },
      }));
      return res.json({
        teachers,
        total,
        page,
        limit,
        pages: Math.max(1, Math.ceil(total / limit)),
        hasMore: page * limit < total,
        counts,
      });
    }

    const filter = {};
    if (requestedStatus === 'approved') {
      filter.status = 'approved';
      filter.isVerified = true;
    } else if (requestedStatus === 'pending') {
      filter.status = { $in: ['pending', 'under-review'] };
    } else if (requestedStatus === 'archived') {
      filter.status = { $in: ['suspended', 'rejected'] };
    } else if (['suspended', 'rejected', 'under-review'].includes(requestedStatus)) {
      filter.status = requestedStatus;
    }

    if (gender !== 'all') {
      filter['personalInfo.gender'] = gender;
    }
    if (visibility === 'public') {
      filter.isPublic = { $ne: false };
    } else if (visibility === 'hidden') {
      filter.isPublic = false;
    }

    if (q) {
      const escaped = q.replace(/[|\\{}()[\]^$+*?.-]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      const matchedUsers = await User.find({
        role: 'teacher',
        $or: [{ name: regex }, { email: regex }, { phone: regex }],
      }).select('_id').limit(100).lean();
      const matchedUserIds = matchedUsers.map((u) => u._id);
      filter.$or = [
        { 'personalInfo.fullName': regex },
        { 'personalInfo.country': regex },
        { 'personalInfo.city': regex },
        { 'personalInfo.phone': regex },
        ...(matchedUserIds.length ? [{ user: { $in: matchedUserIds } }] : []),
        ...(mongoose.Types.ObjectId.isValid(q) ? [{ _id: q }] : []),
      ];
    }

    const [
      rawTeachers,
      total,
      approvedCount,
      pendingReviewCount,
      suspendedCount,
      rejectedCount,
    ] = await Promise.all([
      Teacher.find(filter)
        .select('-documents -storageOwner')
        .populate('user', 'name email phone avatar isActive lastLogin')
        .sort({ isFeatured: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Teacher.countDocuments(filter),
      Teacher.countDocuments({ status: 'approved', isVerified: true }),
      Teacher.countDocuments({ status: { $in: ['pending', 'under-review'] } }),
      Teacher.countDocuments({ status: 'suspended' }),
      Teacher.countDocuments({ status: 'rejected' }),
    ]);

    const teacherIds = rawTeachers.map((t) => t._id);
    const now = new Date();
    const canAggregate = Boolean(mongoose.connection?.db) || GroupCircle.aggregate !== mongoose.Model.aggregate;

    const [circleAgg, subAgg, pendingSessAgg, overdueSessAgg, missingReportAgg] = teacherIds.length && canAggregate
      ? await Promise.all([
          GroupCircle.aggregate([
            { $match: { teacher: { $in: teacherIds }, status: { $nin: ['completed', 'cancelled'] } } },
            {
              $group: {
                _id: '$teacher',
                circlesCount: { $sum: 1 },
                studentsCount: { $sum: { $size: { $ifNull: ['$students', []] } } },
              },
            },
          ]).catch(() => []),
          StudentSubscription.aggregate([
            {
              $match: {
                preferredTeacher: { $in: teacherIds },
                status: { $in: ['awaiting_placement', 'placed', 'active', 'paused'] },
              },
            },
            { $group: { _id: '$preferredTeacher', count: { $sum: 1 } } },
          ]).catch(() => []),
          Session.aggregate([
            { $match: { teacher: { $in: teacherIds }, status: 'pending' } },
            { $group: { _id: '$teacher', count: { $sum: 1 } } },
          ]).catch(() => []),
          Session.aggregate([
            { $match: { teacher: { $in: teacherIds }, status: 'accepted', scheduledAt: { $lt: now } } },
            { $group: { _id: '$teacher', count: { $sum: 1 } } },
          ]).catch(() => []),
          Session.aggregate([
            { $match: { teacher: { $in: teacherIds }, ...buildMissingReportMongoFilter() } },
            { $group: { _id: '$teacher', count: { $sum: 1 } } },
          ]).catch(() => []),
        ])
      : [[], [], [], [], []];

    const circleMap = new Map(circleAgg.map((r) => [String(r._id), r]));
    const subMap = new Map(subAgg.map((r) => [String(r._id), r.count]));
    const pendingSessMap = new Map(pendingSessAgg.map((r) => [String(r._id), r.count]));
    const overdueSessMap = new Map(overdueSessAgg.map((r) => [String(r._id), r.count]));
    const missingRepMap = new Map(missingReportAgg.map((r) => [String(r._id), r.count]));

    const teachers = rawTeachers.map((t) => {
      const tid = String(t._id);
      const circleStats = circleMap.get(tid);
      return {
        ...t,
        operationalMetrics: {
          activeCirclesCount: circleStats?.circlesCount || 0,
          enrolledStudentsCount: circleStats?.studentsCount || 0,
          lockedSubscriptionsCount: subMap.get(tid) || 0,
          pendingSessionsCount: pendingSessMap.get(tid) || 0,
          overdueSessionsCount: overdueSessMap.get(tid) || 0,
          missingReportsCount: missingRepMap.get(tid) || 0,
        },
      };
    });

    return res.json({
      teachers,
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      // OPS-03: callers can tell the difference between "these are all of them"
      // and "there are more than we returned".
      hasMore: page * limit < total,
      counts: {
        approved: approvedCount,
        pendingReview: pendingReviewCount,
        suspended: suspendedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/teachers/:id/impact', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const mockTeacher = findMockTeacherById(req.params.id);
      if (!mockTeacher) return res.status(404).json({ error: 'المعلم غير موجود' });
      const circles = getMockCircles().filter((c) => String(c.teacher) === String(mockTeacher._id) && c.status !== 'completed');
      const compatibleTeachers = getMockTeachers()
        .filter((t) => String(t._id) !== String(mockTeacher._id) && t.status === 'approved' && t.personalInfo?.gender === mockTeacher.personalInfo?.gender)
        .map((t) => ({ _id: t._id, name: t.personalInfo?.fullName || 'معلم', gender: t.personalInfo?.gender }));
      return res.json({
        teacherId: String(mockTeacher._id),
        circles: circles.map((c) => ({ _id: c._id, name: c.name, studentCount: (c.students || []).length, status: c.status })),
        activeCirclesCount: circles.length,
        futureSessionsCount: 0,
        upcomingSessionsCount: 0,
        lockedSubscriptionsCount: getMockSubscriptions().filter((s) => String(s.preferredTeacher) === String(mockTeacher._id)).length,
        replacementTeachers: compatibleTeachers,
        compatibleTeachers,
      });
    }
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid teacher id' });
    }
    const teacher = await Teacher.findById(req.params.id).select('personalInfo status isVerified').lean();
    if (!teacher) return res.status(404).json({ error: 'المعلم غير موجود' });

    const [circles, upcomingSessionsCount, lockedSubscriptionsCount, compatibleTeachers] = await Promise.all([
      GroupCircle.find({ teacher: teacher._id, status: { $nin: ['completed', 'cancelled'] } })
        .select('_id name code status gender subscriptionSection students')
        .lean(),
      Session.countDocuments({
        teacher: teacher._id,
        status: { $in: ['pending', 'accepted'] },
        scheduledAt: { $gt: new Date() },
      }),
      StudentSubscription.countDocuments({
        preferredTeacher: teacher._id,
        status: { $nin: ['cancelled', 'expired', 'completed'] },
      }),
      Teacher.find({
        _id: { $ne: teacher._id },
        status: 'approved',
        isVerified: true,
        ...(teacher.personalInfo?.gender ? { 'personalInfo.gender': teacher.personalInfo.gender } : {}),
      })
        .select('_id personalInfo.fullName personalInfo.gender user')
        .populate('user', 'name email')
        .sort({ isFeatured: -1, createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    const formattedCompatible = compatibleTeachers.map((t) => ({
      _id: t._id,
      name: t.personalInfo?.fullName || t.user?.name || 'معلم',
      email: t.user?.email || '',
      gender: t.personalInfo?.gender || 'male',
    }));

    return res.json({
      teacherId: String(teacher._id),
      circles: circles.map((c) => ({
        _id: c._id,
        name: c.name,
        code: c.code,
        status: c.status,
        studentCount: Array.isArray(c.students) ? c.students.length : 0,
      })),
      activeCirclesCount: circles.length,
      futureSessionsCount: upcomingSessionsCount,
      upcomingSessionsCount,
      lockedSubscriptionsCount,
      replacementTeachers: formattedCompatible,
      compatibleTeachers: formattedCompatible,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/donations', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    return res.json({ donations: [], pagination: { page: 1, limit: 20, total: 0 } });
  }
  try {
    const Donation = require('../models/Donation');
    const donations = await Donation.find().sort({ createdAt: -1 }).limit(50);
    res.json({ donations, pagination: { page: 1, limit: 50, total: donations.length } });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

const VALID_TEACHER_SPECIALIZATIONS = new Set([
  'children', 'adults', 'women', 'non-arabic', 'tajweed', 'ijaza', 'arabic-language',
]);
const VALID_TEACHER_LANGUAGES = new Set([
  'arabic', 'english', 'french', 'german', 'turkish', 'urdu', 'indonesian', 'malay', 'kurdish',
]);
const VALID_TEACHER_STATUSES = new Set([
  'pending', 'under-review', 'approved', 'rejected', 'suspended',
]);

const DEFAULT_ACADEMY_AVATAR = '/assets/logo.png';

router.post('/teachers', protect, authorize('admin'), async (req, res) => {
  try {
    const {
      name, email, username = '', password = '', phone = '', whatsapp = '', telegram = '',
      country = 'مصر', city = 'القاهرة', address = '',
      gender = 'male', age = 30, bio = '',
      university = 'جامعة الأزهر الشريف', faculty = 'الدراسات الإسلامية', graduationYear = 2018,
      specialization = 'تحفيظ وتجويد', qualification = 'إجازة / بكالوريوس',
      memorizedParts = 30, teachingExperience = 3, numberOfIjazat = 0,
      selectedIjazat = [], ijazaType = '', sheikhName = '', sanad = '',
      specializations = ['tajweed', 'children'],
      languages = ['arabic'],
      hourlyRate = 50, isFeatured = false, isPublic = true, autoApprove = false,
      autoGeneratePassword = false, autoGenerateUsername = true,
      mustChangePassword = true,
      sendCredentials = true,
      deliveryChannels = { whatsapp: true, email: true },
    } = req.body;

    const cleanName = String(name || '').trim();
    const rawEmail = String(email || '').trim().toLowerCase();
    const rawPhone = String(phone || '').trim();
    const normalizedPhone = normalizePhone(rawPhone);
    const effectivePhone = normalizedPhone || rawPhone;
    const effectiveWhatsapp = String(whatsapp || effectivePhone || '').trim();

    if (rawEmail && (rawEmail.length > 254 || !/^[^\s@]{1,64}@[^\s@]{1,189}\.[^\s@]{2,63}$/.test(rawEmail))) {
      return res.status(400).json({ error: 'البريد الإلكتروني غير صالح' });
    }
    const effectiveEmail = rawEmail || (normalizedPhone ? syntheticPhoneEmail(normalizedPhone, 'teacher') : '');

    if (!cleanName || !effectiveEmail) {
      return res.status(400).json({ error: 'الاسم ورقم الهاتف (أو البريد الإلكتروني) مطلوبان' });
    }

    const rawPassword = String(password || '').trim();
    const effectivePassword = (autoGeneratePassword || !rawPassword)
      ? generateReadablePassword()
      : rawPassword;
    const passwordWasAutoGenerated = Boolean(autoGeneratePassword || !rawPassword);

    if (effectivePassword.length < 8) {
      return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' });
    }

    const rawDesiredUsername = String(username || '').trim();
    if (rawDesiredUsername && !normalizeUsername(rawDesiredUsername)) {
      return res.status(400).json({
        error: 'اسم المستخدم يجب أن يكون من 3 إلى 36 حرفاً إنجليزياً أو أرقاماً أو (._-) بدون مسافات',
      });
    }

    const cleanSelectedIjazat = Array.isArray(selectedIjazat)
      ? [...new Set(selectedIjazat.map((item) => String(item || '').trim()).filter(Boolean))].slice(0, 20)
      : [];
    const resolvedIjazatCount = cleanSelectedIjazat.length > 0
      ? cleanSelectedIjazat.length
      : Math.max(0, Number(numberOfIjazat ?? 0));
    const resolvedIjazaType = String(ijazaType || '').trim()
      || (cleanSelectedIjazat.length > 0 ? cleanSelectedIjazat.join('، ') : '');

    const normalizedSpecs = Array.isArray(specializations)
      ? specializations.filter((item) => VALID_TEACHER_SPECIALIZATIONS.has(item))
      : ['tajweed', 'children'];
    const normalizedLangs = Array.isArray(languages)
      ? languages.filter((item) => VALID_TEACHER_LANGUAGES.has(item))
      : ['arabic'];

    const normalizedGender = gender === 'female' ? 'female' : 'male';
    const safeAge = Math.min(80, Math.max(18, Number(age) || 30));

    if (isMockMode && !isDBConnected()) {
      if (findMockUserByEmail(effectiveEmail) || (!rawEmail && normalizedPhone && findMockUserByPhone(normalizedPhone))) {
        return res.status(409).json({ error: 'البريد أو رقم الهاتف مسجل مسبقاً' });
      }
      const mockUsername = rawDesiredUsername
        ? normalizeUsername(rawDesiredUsername)
        : (autoGenerateUsername !== false ? await resolveUniqueUsername(null, { fullName: cleanName, phone: effectivePhone }) : '');
      const mockUser = addMockUser({
        name: cleanName,
        username: mockUsername || undefined,
        mustChangePassword: Boolean(mustChangePassword),
        email: effectiveEmail,
        password: effectivePassword,
        phone: effectivePhone || '+201000000000',
        whatsappPhone: effectiveWhatsapp,
        gender: normalizedGender,
        age: safeAge,
        bio: String(bio || '').trim().slice(0, 500),
        role: 'teacher',
        isActive: true,
        emailVerified: true,
      });
      const mockTeacher = addMockTeacher({
        user: mockUser._id,
        personalInfo: {
          fullName: cleanName,
          age: safeAge,
          gender: normalizedGender,
          country: String(country || 'مصر').trim(),
          city: String(city || 'القاهرة').trim(),
          address: String(address || '').trim(),
          phone: effectivePhone || '+201000000000',
          whatsapp: effectiveWhatsapp,
          telegram: String(telegram || '').trim(),
        },
        academicInfo: {
          university: String(university || 'جامعة الأزهر الشريف').trim(),
          faculty: String(faculty || 'الدراسات الإسلامية').trim(),
          graduationYear: Number(graduationYear) || 2018,
          specialization: String(specialization || 'تحفيظ وتجويد').trim(),
          qualification: String(qualification || 'إجازة / بكالوريوس').trim(),
        },
        quranInfo: {
          memorizedParts: Math.min(30, Math.max(0, Number(memorizedParts ?? 30))),
          teachingExperience: Math.max(0, Number(teachingExperience ?? 3)),
          numberOfIjazat: resolvedIjazatCount,
          ijazaType: resolvedIjazaType,
          sheikhName: String(sheikhName || '').trim(),
          sanad: String(sanad || '').trim(),
          specializations: normalizedSpecs.length ? normalizedSpecs : ['tajweed', 'children'],
        },
        documents: { idCard: 'not-provided', graduationCertificate: 'not-provided', ijazatAvailable: false, ijazat: [] },
        media: {
          profilePhoto: DEFAULT_ACADEMY_AVATAR,
          introductionVideo: '',
          recitationVideo: PLACEHOLDER,
          teachingMethodVideo: '',
        },
        status: 'pending',
        isVerified: false,
        hourlyRate: Math.max(0, Number(hourlyRate ?? 50)),
        isFeatured: Boolean(isFeatured),
        isPublic: isPublic !== false,
        languages: normalizedLangs.length ? normalizedLangs : ['arabic'],
      });
      const dispatch = await dispatchTeacherCredentials({
        teacher: mockTeacher,
        user: mockUser,
        password: effectivePassword,
        channels: deliveryChannels,
        isApproved: false,
        isReset: false,
        mustChangePassword: Boolean(mustChangePassword),
        sendNow: sendCredentials !== false,
      });
      return res.status(201).json({
        user: { id: mockUser._id, name: mockUser.name, username: mockUser.username || '', email: mockUser.email, phone: mockUser.phone },
        teacher: { ...mockTeacher, user: mockUser },
        reviewRequired: true,
        gate: buildTeacherReviewGate(mockTeacher),
        credentialsCard: dispatch.credentialsCard,
        delivery: dispatch.delivery,
      });
    }

    const existingTeacherUser = await User.findOne({
      $or: [
        { email: effectiveEmail },
        ...(normalizedPhone ? [{ role: 'teacher', phoneNormalized: normalizedPhone }] : []),
      ],
    });
    if (existingTeacherUser) {
      return res.status(409).json({ error: 'البريد أو رقم الهاتف مسجل مسبقاً' });
    }

    let resolvedUsername = '';
    if (rawDesiredUsername || autoGenerateUsername !== false) {
      resolvedUsername = await resolveUniqueUsername(User, {
        desiredUsername: rawDesiredUsername,
        fullName: cleanName,
        phone: effectivePhone,
      });
    }

    const uploadedFiles = req.body?.uploadedFiles && typeof req.body.uploadedFiles === 'object'
      ? req.body.uploadedFiles
      : {};
    const resolveAdminUpload = (field, purpose, fallback) => {
      const ref = String(uploadedFiles[field]?.url || uploadedFiles[field]?.pathname || uploadedFiles[field] || '').trim();
      if (!ref) return fallback;
      if (!objectStorage.isOwnedObjectReference(ref, purpose, req.user.id)) {
        const err = new Error('ملف مرفوع غير صالح أو لا يخص جلسة الإدارة الحالية');
        err.status = 400;
        throw err;
      }
      return ref;
    };
    const resolveAdminUploadArray = (field, purpose) => {
      const rawList = Array.isArray(uploadedFiles[field]) ? uploadedFiles[field] : [];
      const out = [];
      for (const item of rawList.slice(0, 10)) {
        const ref = String(item?.url || item?.pathname || item || '').trim();
        if (!ref) continue;
        if (!objectStorage.isOwnedObjectReference(ref, purpose, req.user.id)) {
          const err = new Error('ملف إجازة مرفوع غير صالح أو لا يخص جلسة الإدارة الحالية');
          err.status = 400;
          throw err;
        }
        out.push(ref);
      }
      return out;
    };

    const rawPortfolioItems = Array.isArray(req.body?.portfolioItems) ? req.body.portfolioItems.slice(0, 10) : [];
    const allowedPortfolioTypes = new Set([
      'video_recitation',
      'audio_recitation',
      'lesson_clip',
      'credential_post',
      'article_post',
    ]);
    const validatedPortfolioEntries = [];
    for (const rawItem of rawPortfolioItems) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const itemTitle = String(rawItem.title || '').trim().slice(0, 140);
      const refObj = typeof rawItem.mediaRef === 'string' ? { url: rawItem.mediaRef } : rawItem.mediaRef;
      const refUrl = String(refObj?.url || refObj?.pathname || '').trim();
      if (!refUrl) continue;
      if (!objectStorage.isOwnedObjectReference(refUrl, 'teacher-public', req.user.id)) {
        const err = new Error('أحد ملفات الفيديو أو التلاوة المرفوعة غير صالح أو لا يخص جلسة الإدارة الحالية');
        err.status = 400;
        throw err;
      }
      const itemMime = String(refObj?.contentType || 'video/mp4').split(';', 1)[0].trim().toLowerCase();
      const mediaKind = itemMime.startsWith('audio/')
        ? 'audio'
        : itemMime.startsWith('video/')
          ? 'video'
          : itemMime.startsWith('image/')
            ? 'image'
            : 'video';
      const rawType = String(rawItem.type || '').trim();
      const type = allowedPortfolioTypes.has(rawType)
        ? rawType
        : (mediaKind === 'audio' ? 'audio_recitation' : 'video_recitation');
      if (normalizedGender === 'female' && mediaKind === 'image' && !['credential_post', 'article_post'].includes(type)) {
        continue;
      }
      const rawDur = Number(rawItem.durationSeconds || 0);
      const durationSeconds = Number.isFinite(rawDur) && rawDur > 0 && rawDur <= 3600 ? Math.round(rawDur) : 0;
      const itemTags = Array.isArray(rawItem.tags)
        ? [...new Set(rawItem.tags.map((x) => String(x || '').trim().slice(0, 40)).filter(Boolean))].slice(0, 5)
        : [];
      validatedPortfolioEntries.push({
        type,
        title: itemTitle.length >= 2
          ? itemTitle
          : (mediaKind === 'audio' ? `مقطع صوتي — ${cleanName}` : `فيديو — ${cleanName}`),
        description: String(rawItem.description || '').trim().slice(0, 4000),
        surah: String(rawItem.surah || '').trim().slice(0, 80),
        riwayah: String(rawItem.riwayah || '').trim().slice(0, 80),
        collectionName: String(rawItem.collectionName || '').trim().slice(0, 80),
        tags: itemTags,
        mediaUrl: refUrl,
        mediaKind,
        mediaMime: itemMime,
        mediaSize: Math.max(0, Number(refObj?.size || 0)),
        durationSeconds,
        isMotionGraphicOrScreen: normalizedGender === 'female' && mediaKind === 'video'
          ? true
          : Boolean(rawItem.isMotionGraphicOrScreen),
        isPinned: Boolean(rawItem.isPinned),
        isPrimaryRecitation: Boolean(rawItem.isPrimaryRecitation),
      });
    }

    const primaryPortfolioMedia = validatedPortfolioEntries.find((e) => e.isPrimaryRecitation && ['video', 'audio'].includes(e.mediaKind))
      || validatedPortfolioEntries.find((e) => ['video', 'audio'].includes(e.mediaKind))
      || null;

    const uploadedProfilePhoto = resolveAdminUpload('profilePhoto', 'teacher-public', '');
    // Automatic Academy Logo for female teachers or when no personal photo is provided.
    const resolvedProfilePhoto = normalizedGender === 'female'
      ? DEFAULT_ACADEMY_AVATAR
      : (uploadedProfilePhoto || DEFAULT_ACADEMY_AVATAR);
    const explicitRecitationVideo = resolveAdminUpload('recitationVideo', 'teacher-public', PLACEHOLDER);
    const resolvedRecitationVideo = explicitRecitationVideo !== PLACEHOLDER
      ? explicitRecitationVideo
      : (primaryPortfolioMedia?.mediaUrl || PLACEHOLDER);
    const resolvedIntroVideo = resolveAdminUpload('introductionVideo', 'teacher-public', '');
    const resolvedMethodVideo = resolveAdminUpload('teachingMethodVideo', 'teacher-public', '');
    const resolvedIdFront = resolveAdminUpload('idCardFront', 'teacher-private', 'not-provided');
    const resolvedIdBack = resolveAdminUpload('idCardBack', 'teacher-private', 'not-provided');
    const resolvedIjazatFiles = resolveAdminUploadArray('ijazat', 'teacher-private');

    const hasAdminExternalAsset = [
      uploadedProfilePhoto,
      resolvedRecitationVideo,
      resolvedIntroVideo,
      resolvedMethodVideo,
      resolvedIdFront,
      resolvedIdBack,
      ...resolvedIjazatFiles,
      ...validatedPortfolioEntries.map((e) => e.mediaUrl),
    ].some((v) => v && v !== PLACEHOLDER && v !== 'not-provided' && v !== DEFAULT_ACADEMY_AVATAR);

    const user = await User.create({
      name: cleanName,
      ...(resolvedUsername ? { username: resolvedUsername } : {}),
      mustChangePassword: Boolean(mustChangePassword),
      email: effectiveEmail,
      password: effectivePassword,
      phone: effectivePhone || '+201000000000',
      whatsappPhone: effectiveWhatsapp,
      gender: normalizedGender,
      age: safeAge,
      bio: String(bio || '').trim().slice(0, 500),
      role: 'teacher',
      isActive: true,
      emailVerified: true,
    });

    const teacher = await Teacher.create({
      user: user._id,
      personalInfo: {
        fullName: cleanName,
        age: safeAge,
        gender: normalizedGender,
        country: String(country || 'مصر').trim(),
        city: String(city || 'القاهرة').trim(),
        address: String(address || '').trim(),
        phone: effectivePhone || '+201000000000',
        whatsapp: effectiveWhatsapp,
        telegram: String(telegram || '').trim(),
      },
      academicInfo: {
        university: String(university || 'جامعة الأزهر الشريف').trim(),
        faculty: String(faculty || 'الدراسات الإسلامية').trim(),
        graduationYear: Number(graduationYear) || 2018,
        specialization: String(specialization || 'تحفيظ وتجويد').trim(),
        qualification: String(qualification || 'إجازة / بكالوريوس').trim(),
      },
      quranInfo: {
        memorizedParts: Math.min(30, Math.max(0, Number(memorizedParts ?? 30))),
        teachingExperience: Math.max(0, Number(teachingExperience ?? 3)),
        numberOfIjazat: resolvedIjazatCount,
        ijazaType: resolvedIjazaType,
        sheikhName: String(sheikhName || '').trim(),
        sanad: String(sanad || '').trim(),
        specializations: normalizedSpecs.length ? normalizedSpecs : ['tajweed', 'children'],
      },
      documents: {
        idCard: resolvedIdFront !== 'not-provided' ? resolvedIdFront : 'not-provided',
        idCardFront: resolvedIdFront,
        idCardBack: resolvedIdBack,
        graduationCertificate: 'not-provided',
        ijazatAvailable: resolvedIjazatFiles.length > 0,
        ijazat: resolvedIjazatFiles,
      },
      media: {
        profilePhoto: resolvedProfilePhoto,
        introductionVideo: resolvedIntroVideo,
        recitationVideo: resolvedRecitationVideo,
        teachingMethodVideo: resolvedMethodVideo,
      },
      ...(hasAdminExternalAsset ? { storageOwner: String(req.user.id) } : {}),
      status: 'pending',
      isVerified: false,
      hourlyRate: Math.max(0, Number(hourlyRate ?? 50)),
      isFeatured: Boolean(isFeatured),
      isPublic: isPublic !== false,
      languages: normalizedLangs.length ? normalizedLangs : ['arabic'],
    });

    const createdPortfolioItems = [];
    if (validatedPortfolioEntries.length > 0) {
      const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
      const now = new Date();
      let pinnedUsed = 0;
      for (const entry of validatedPortfolioEntries) {
        const allowPin = entry.isPinned && pinnedUsed < 3;
        if (allowPin) pinnedUsed += 1;
        const createdItem = await TeacherPortfolioItem.create({
          teacher: teacher._id,
          teacherUser: user._id,
          type: entry.type,
          title: entry.title,
          description: entry.description,
          surah: entry.surah,
          riwayah: entry.riwayah,
          collectionName: entry.collectionName,
          tags: entry.tags,
          mediaUrl: entry.mediaUrl,
          mediaKind: entry.mediaKind,
          mediaMime: entry.mediaMime,
          mediaSize: entry.mediaSize,
          durationSeconds: entry.durationSeconds,
          isMotionGraphicOrScreen: entry.isMotionGraphicOrScreen,
          isPinned: allowPin,
          status: 'approved',
          publishedAt: now,
          reviewedBy: req.user.id,
          reviewedAt: now,
          moderationNote: 'تم النشر تلقائياً عند إنشاء ملف المعلم من لوحة الإدارة.',
        });
        createdPortfolioItems.push({
          _id: createdItem._id,
          title: createdItem.title,
          type: createdItem.type,
          mediaKind: createdItem.mediaKind,
          isPinned: createdItem.isPinned,
        });
      }
    }

    const dispatch = await dispatchTeacherCredentials({
      teacher,
      user,
      password: effectivePassword,
      channels: deliveryChannels,
      isApproved: false,
      isReset: false,
      mustChangePassword: Boolean(mustChangePassword),
      sendNow: sendCredentials !== false,
    });

    if (sendCredentials !== false) {
      teacher.credentialsDispatch = {
        lastSentAt: new Date(),
        lastSentBy: req.user.id,
        lastChannels: dispatch.delivery.channelsSent,
        lastDeliveryStatus: dispatch.delivery.statusLabel,
        sendCount: 1,
      };
      await teacher.save().catch(() => {});
    }

    await logAdminAction({
      req,
      action: 'teacher.created-by-admin',
      entityType: 'teacher',
      entityId: teacher._id,
      reason: 'تم إنشاء ملف معلم من الإدارة بحالة pending بانتظار استكمال المراجعة.',
      metadata: {
        requestedAutoApprove: Boolean(autoApprove),
        status: teacher.status,
        autoGeneratedCredentials: passwordWasAutoGenerated,
        usernameAssigned: Boolean(resolvedUsername),
        ijazatCount: resolvedIjazatCount,
        whatsappDelivered: Boolean(dispatch.delivery.whatsapp.sent),
        emailDelivered: Boolean(dispatch.delivery.email.sent),
      },
    }).catch(() => {});

    res.status(201).json({
      user: {
        id: user._id,
        name: user.name,
        username: user.username || '',
        email: user.email,
        phone: user.phone,
        mustChangePassword: Boolean(user.mustChangePassword),
      },
      teacher,
      reviewRequired: true,
      gate: buildTeacherReviewGate(teacher),
      portfolioItemsCreated: createdPortfolioItems,
      credentialsCard: dispatch.credentialsCard,
      delivery: dispatch.delivery,
    });
  } catch (error) {
    const status = error?.status || (error?.code === 11000 ? 409 : 400);
    res.status(status).json({ error: safeErrorMessage(error, status) });
  }
});

router.post('/teachers/:id/dispatch-credentials', protect, authorize('admin'), async (req, res) => {
  try {
    const {
      resetPassword = true,
      newPassword = '',
      username,
      mustChangePassword = true,
      deliveryChannels = { whatsapp: true, email: true },
      sendNow = true,
    } = req.body || {};

    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) return res.status(404).json({ error: 'المعلم غير موجود' });

    const userDoc = await User.findById(teacher.user).select('+password +refreshTokenVersion +sessionsRevokedAt');
    if (!userDoc) return res.status(404).json({ error: 'حساب المستخدم الخاص بالمعلم غير موجود' });

    if (username !== undefined && String(username).trim()) {
      const cleanedUsername = normalizeUsername(username);
      if (!cleanedUsername) {
        return res.status(400).json({
          error: 'اسم المستخدم يجب أن يكون من 3 إلى 36 حرفاً إنجليزياً أو أرقاماً أو (._-) بدون مسافات',
        });
      }
      if (cleanedUsername !== userDoc.username) {
        userDoc.username = await resolveUniqueUsername(User, {
          desiredUsername: cleanedUsername,
          excludeUserId: userDoc._id,
        });
      }
    } else if (!userDoc.username) {
      userDoc.username = await resolveUniqueUsername(User, {
        fullName: teacher.personalInfo?.fullName || userDoc.name,
        phone: teacher.personalInfo?.phone || userDoc.phone,
        excludeUserId: userDoc._id,
      });
    }

    let plainPasswordForDelivery = '';
    if (resetPassword) {
      const rawNew = String(newPassword || '').trim();
      if (rawNew && rawNew.length < 8) {
        return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل' });
      }
      plainPasswordForDelivery = rawNew || generateReadablePassword();
      userDoc.password = plainPasswordForDelivery;
      userDoc.mustChangePassword = userDoc.passwordChangeLockedByAdmin ? false : Boolean(mustChangePassword);
      userDoc.passwordChangedAt = new Date();
      userDoc.passwordChangedBy = 'admin';
      userDoc.refreshTokenVersion = Number(userDoc.refreshTokenVersion || 0) + 1;
      userDoc.sessionsRevokedAt = new Date();
    }

    await userDoc.save();

    const isApproved = teacher.status === 'approved' && teacher.isVerified === true;
    const dispatch = await dispatchTeacherCredentials({
      teacher,
      user: userDoc,
      password: plainPasswordForDelivery,
      channels: deliveryChannels,
      isApproved,
      isReset: Boolean(resetPassword),
      mustChangePassword: Boolean(userDoc.mustChangePassword),
      sendNow: sendNow !== false,
    });

    const prevCount = Number(teacher.credentialsDispatch?.sendCount || 0);
    teacher.credentialsDispatch = {
      lastSentAt: new Date(),
      lastSentBy: req.user.id,
      lastChannels: dispatch.delivery.channelsSent,
      lastDeliveryStatus: dispatch.delivery.statusLabel,
      sendCount: prevCount + 1,
    };
    await teacher.save();

    await logAdminAction({
      req,
      action: 'teacher.credentials.dispatched',
      entityType: 'teacher',
      entityId: teacher._id,
      reason: resetPassword
        ? 'تم توليد كلمة مرور جديدة وإرسال بيانات الدخول للمعلم.'
        : 'تم إرسال تذكير ببيانات الدخول واسم المستخدم للمعلم.',
      metadata: {
        rotatedCredentials: Boolean(resetPassword),
        isApproved,
        whatsappDelivered: Boolean(dispatch.delivery.whatsapp.sent),
        emailDelivered: Boolean(dispatch.delivery.email.sent),
        deliveryStatus: dispatch.delivery.statusLabel,
      },
    }).catch(() => {});

    return res.json({
      success: true,
      user: {
        id: userDoc._id,
        name: userDoc.name,
        username: userDoc.username || '',
        email: userDoc.email,
        phone: userDoc.phone,
        mustChangePassword: Boolean(userDoc.mustChangePassword),
        passwordChangeLockedByAdmin: Boolean(userDoc.passwordChangeLockedByAdmin),
        passwordChangedAt: userDoc.passwordChangedAt || null,
        passwordChangedBy: userDoc.passwordChangedBy || '',
      },
      credentialsCard: dispatch.credentialsCard,
      delivery: dispatch.delivery,
      credentialsDispatch: teacher.credentialsDispatch,
    });
  } catch (error) {
    const status = error?.status || (error?.code === 11000 ? 409 : 400);
    return res.status(status).json({ error: safeErrorMessage(error, status) });
  }
});

// Unified Admin Teacher Account Access Control:
// - Independently update username (without touching password)
// - Optionally set custom password OR auto-generate a strong password
// - Toggle admin-managed password-change lock (prevents teacher self-change/reset)
// - Optionally dispatch updated credentials card via WhatsApp/Email
router.put('/teachers/:id/account-access', protect, authorize('admin'), async (req, res) => {
  try {
    const {
      username,
      passwordAction = 'keep', // 'keep' | 'custom' | 'generate'
      newPassword = '',
      passwordChangeLockedByAdmin,
      mustChangePassword,
      sendCredentials = false,
      deliveryChannels = { whatsapp: true, email: true },
    } = req.body || {};

    if (!['keep', 'custom', 'generate'].includes(passwordAction)) {
      return res.status(400).json({ error: 'إجراء كلمة المرور غير صالح' });
    }

    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) return res.status(404).json({ error: 'المعلم غير موجود' });

    const userDoc = await User.findById(teacher.user).select('+password +refreshTokenVersion +sessionsRevokedAt');
    if (!userDoc) return res.status(404).json({ error: 'حساب المستخدم الخاص بالمعلم غير موجود' });

    const changedParts = [];

    if (username !== undefined && String(username).trim()) {
      const cleanedUsername = normalizeUsername(username);
      if (!cleanedUsername) {
        return res.status(400).json({
          error: 'اسم المستخدم يجب أن يكون من 3 إلى 36 حرفاً إنجليزياً أو أرقاماً أو (._-) بدون مسافات',
        });
      }
      if (cleanedUsername !== userDoc.username) {
        userDoc.username = await resolveUniqueUsername(User, {
          desiredUsername: cleanedUsername,
          excludeUserId: userDoc._id,
        });
        changedParts.push('username');
      }
    }

    if (typeof passwordChangeLockedByAdmin === 'boolean' && passwordChangeLockedByAdmin !== Boolean(userDoc.passwordChangeLockedByAdmin)) {
      userDoc.passwordChangeLockedByAdmin = passwordChangeLockedByAdmin;
      if (passwordChangeLockedByAdmin) {
        // Locked accounts must never be trapped behind a forced self-change screen
        userDoc.mustChangePassword = false;
      }
      changedParts.push(passwordChangeLockedByAdmin ? 'password_lock_enabled' : 'password_lock_disabled');
    }

    let plainPasswordForCard = '';
    if (passwordAction === 'custom' || passwordAction === 'generate') {
      const rawCustom = String(newPassword || '').trim();
      if (passwordAction === 'custom') {
        if (rawCustom.length < 8) {
          return res.status(400).json({ error: 'كلمة المرور المخصصة يجب أن تكون 8 أحرف على الأقل' });
        }
        plainPasswordForCard = rawCustom;
      } else {
        plainPasswordForCard = generateReadablePassword();
      }
      userDoc.password = plainPasswordForCard;
      userDoc.passwordChangedAt = new Date();
      userDoc.passwordChangedBy = 'admin';
      userDoc.mustChangePassword = userDoc.passwordChangeLockedByAdmin
        ? false
        : Boolean(mustChangePassword);
      userDoc.refreshTokenVersion = Number(userDoc.refreshTokenVersion || 0) + 1;
      userDoc.sessionsRevokedAt = new Date();
      changedParts.push(passwordAction === 'custom' ? 'password_custom' : 'password_generated');
    } else if (typeof mustChangePassword === 'boolean' && !userDoc.passwordChangeLockedByAdmin) {
      userDoc.mustChangePassword = mustChangePassword;
    }

    await userDoc.save();

    let credentialsCard = null;
    let delivery = null;
    const isApproved = teacher.status === 'approved' && teacher.isVerified === true;

    if (sendCredentials || Boolean(plainPasswordForCard)) {
      const dispatch = await dispatchTeacherCredentials({
        teacher,
        user: userDoc,
        password: plainPasswordForCard,
        channels: deliveryChannels,
        isApproved,
        isReset: Boolean(plainPasswordForCard),
        mustChangePassword: Boolean(userDoc.mustChangePassword),
        sendNow: Boolean(sendCredentials),
      });
      credentialsCard = dispatch.credentialsCard;
      delivery = dispatch.delivery;
      if (sendCredentials) {
        const prevCount = Number(teacher.credentialsDispatch?.sendCount || 0);
        teacher.credentialsDispatch = {
          lastSentAt: new Date(),
          lastSentBy: req.user.id,
          lastChannels: dispatch.delivery.channelsSent,
          lastDeliveryStatus: dispatch.delivery.statusLabel,
          sendCount: prevCount + 1,
        };
        await teacher.save();
      }
    }

    await logAdminAction({
      req,
      action: 'teacher.account-access.updated',
      entityType: 'teacher',
      entityId: teacher._id,
      reason: 'تحديث إعدادات حساب ودخول المعلم من لوحة الإدارة.',
      metadata: {
        changedParts,
        username: userDoc.username || '',
        passwordChanged: Boolean(plainPasswordForCard),
        passwordChangeLockedByAdmin: Boolean(userDoc.passwordChangeLockedByAdmin),
        sentCredentials: Boolean(sendCredentials),
      },
    }).catch(() => {});

    return res.json({
      success: true,
      changedParts,
      user: {
        id: userDoc._id,
        name: userDoc.name,
        username: userDoc.username || '',
        email: userDoc.email,
        phone: userDoc.phone,
        mustChangePassword: Boolean(userDoc.mustChangePassword),
        passwordChangeLockedByAdmin: Boolean(userDoc.passwordChangeLockedByAdmin),
        passwordChangedAt: userDoc.passwordChangedAt || null,
        passwordChangedBy: userDoc.passwordChangedBy || '',
      },
      credentialsCard,
      delivery,
      credentialsDispatch: teacher.credentialsDispatch || null,
    });
  } catch (error) {
    const status = error?.status || (error?.code === 11000 ? 409 : 400);
    return res.status(status).json({ error: safeErrorMessage(error, status) });
  }
});

// Audited 1-Click Teacher Support Login (Admin Impersonation)
// Strictly limited to active teacher accounts; never modifies the teacher's password or
// touches the admin's HttpOnly refresh cookie; expires automatically in 45 minutes.
router.post('/teachers/:id/impersonate', protect, authorize('admin'), async (req, res) => {
  try {
    if (req.user?.imp) {
      return res.status(403).json({
        code: 'NESTED_IMPERSONATION_FORBIDDEN',
        error: 'لا يمكن بدء جلسة دعم جديدة من داخل جلسة معاينة نشطة.',
      });
    }

    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) return res.status(404).json({ error: 'المعلم غير موجود' });

    const userDoc = await User.findById(teacher.user).select('+refreshTokenVersion');
    if (!userDoc) return res.status(404).json({ error: 'حساب المستخدم الخاص بالمعلم غير موجود' });

    if (userDoc.role !== 'teacher') {
      return res.status(403).json({
        code: 'IMPERSONATION_ROLE_FORBIDDEN',
        error: 'وضع الدعم والمعاينة متاح لحسابات المعلمين فقط.',
      });
    }

    if (userDoc.isActive === false) {
      return res.status(409).json({
        code: 'TEACHER_ACCOUNT_DEACTIVATED',
        error: 'حساب هذا المعلم موقوف حالياً — قم بتفعيله أولاً قبل الدخول بوضع الدعم.',
      });
    }

    const adminUser = await User.findById(req.user.id).select('name email').lean().catch(() => null);
    const adminName = String(adminUser?.name || req.user.email || 'الإدارة').trim();
    const teacherName = String(teacher.personalInfo?.fullName || userDoc.name || '').trim();
    const startedAt = new Date().toISOString();

    const impersonationMeta = {
      adminId: String(req.user.id),
      adminName,
      teacherId: String(teacher._id),
      teacherName,
      startedAt,
    };

    const accessToken = generateAccessToken(userDoc, {
      expiresIn: '45m',
      impersonatedBy: impersonationMeta,
    });

    const decision = await getTeacherAccessDecision(userDoc._id).catch(() => ({
      allowed: teacher.status === 'approved' && teacher.isVerified === true,
      status: teacher.status || 'pending',
      reviewNote: '',
      requestedChanges: [],
    }));

    await logAdminAction({
      req,
      action: 'teacher.support-session.started',
      entityType: 'teacher',
      entityId: teacher._id,
      reason: 'بدء جلسة معاينة ودعم مؤقتة لحساب المعلم من لوحة الإدارة.',
      metadata: {
        teacherId: String(teacher._id),
        teacherUserId: String(userDoc._id),
        teacherName,
        expiresInMinutes: 45,
      },
    }).catch(() => {});

    return res.json({
      success: true,
      accessToken,
      expiresInSeconds: 2700,
      impersonation: impersonationMeta,
      user: {
        _id: userDoc._id,
        id: userDoc._id,
        name: userDoc.name,
        username: userDoc.username || '',
        email: userDoc.email,
        phone: userDoc.phone || '',
        role: userDoc.role,
        avatar: userDoc.avatar || '',
        bio: userDoc.bio || '',
        gender: userDoc.gender,
        isActive: userDoc.isActive !== false,
        mustChangePassword: Boolean(userDoc.mustChangePassword),
        passwordChangeLockedByAdmin: Boolean(userDoc.passwordChangeLockedByAdmin),
        passwordChangedAt: userDoc.passwordChangedAt || null,
        passwordChangedBy: userDoc.passwordChangedBy || '',
        teacherApproved: decision.allowed,
        teacherApprovalStatus: decision.status,
        teacherReviewNote: decision.reviewNote || '',
        teacherRequestedChanges: decision.requestedChanges || [],
      },
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.put('/teachers/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const mockTeacher = findMockTeacherById(req.params.id);
      if (!mockTeacher) return res.status(404).json({ error: 'المعلم غير موجود' });
      const {
        name, fullName, email, newPassword, bio, isActive,
        hourlyRate, isFeatured, isPublic, gender, status, isVerified,
        country, city, address, phone, whatsapp, telegram, age,
        university, faculty, graduationYear, specialization, qualification,
        memorizedParts, teachingExperience, numberOfIjazat, ijazaType, sheikhName, sanad,
        specializations, languages, availabilityTimezone,
        personalInfo = {}, academicInfo = {}, quranInfo = {},
        adminDirectOverride = false,
      } = req.body;

      if (status === 'approved' && mockTeacher.status !== 'approved') {
        return res.status(409).json({
          error: 'اعتماد المعلم يتم فقط من مركز المراجعة بعد إكمال Approval Gate',
          code: 'USE_TEACHER_REVIEW_GATE',
        });
      }
      const mockUser = findMockUserById(mockTeacher.user?._id || mockTeacher.user);
      const resolvedName = String(fullName ?? name ?? personalInfo.fullName ?? '').trim();
      const resolvedEmail = email !== undefined ? String(email).toLowerCase().trim() : undefined;
      if (mockUser) {
        if (resolvedEmail && resolvedEmail !== mockUser.email) mockUser.email = resolvedEmail;
        if (resolvedName) mockUser.name = resolvedName;
        if (phone ?? personalInfo.phone) mockUser.phone = String(phone ?? personalInfo.phone).trim();
        if (whatsapp ?? personalInfo.whatsapp) mockUser.whatsappPhone = String(whatsapp ?? personalInfo.whatsapp).trim();
        if (bio !== undefined) mockUser.bio = String(bio || '').trim().slice(0, 500);
        if (typeof isActive === 'boolean') mockUser.isActive = isActive;
        if (newPassword && String(newPassword).trim().length >= 8) mockUser.password = String(newPassword).trim();
      }
      mockTeacher.personalInfo = {
        ...mockTeacher.personalInfo,
        ...personalInfo,
        ...(resolvedName ? { fullName: resolvedName } : {}),
        ...(phone !== undefined ? { phone } : {}),
        ...(whatsapp !== undefined ? { whatsapp } : {}),
        ...(telegram !== undefined ? { telegram } : {}),
        ...(country !== undefined ? { country } : {}),
        ...(city !== undefined ? { city } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(gender !== undefined ? { gender } : {}),
        ...(age !== undefined ? { age: Number(age) } : {}),
      };
      mockTeacher.academicInfo = {
        ...mockTeacher.academicInfo,
        ...academicInfo,
        ...(university !== undefined ? { university } : {}),
        ...(faculty !== undefined ? { faculty } : {}),
        ...(graduationYear !== undefined ? { graduationYear: Number(graduationYear) } : {}),
        ...(specialization !== undefined ? { specialization } : {}),
        ...(qualification !== undefined ? { qualification } : {}),
      };
      mockTeacher.quranInfo = {
        ...mockTeacher.quranInfo,
        ...quranInfo,
        ...(memorizedParts !== undefined ? { memorizedParts: Number(memorizedParts) } : {}),
        ...(teachingExperience !== undefined ? { teachingExperience: Number(teachingExperience) } : {}),
        ...(numberOfIjazat !== undefined ? { numberOfIjazat: Number(numberOfIjazat) } : {}),
        ...(ijazaType !== undefined ? { ijazaType } : {}),
        ...(sheikhName !== undefined ? { sheikhName } : {}),
        ...(sanad !== undefined ? { sanad } : {}),
        ...(Array.isArray(specializations) ? { specializations } : {}),
      };
      if (Array.isArray(languages) && languages.length) mockTeacher.languages = languages;
      if (availabilityTimezone) mockTeacher.availabilityTimezone = availabilityTimezone;
      if (hourlyRate !== undefined) mockTeacher.hourlyRate = Number(hourlyRate);
      if (typeof isFeatured === 'boolean') mockTeacher.isFeatured = isFeatured;
      if (typeof isPublic === 'boolean') mockTeacher.isPublic = isPublic;
      if (status && VALID_TEACHER_STATUSES.has(status)) {
        mockTeacher.status = status;
        mockTeacher.isVerified = typeof isVerified === 'boolean' ? isVerified : status === 'approved';
      }
      return res.json({ ...mockTeacher, user: mockUser });
    }

    const teacher = await Teacher.findById(req.params.id);
    if (!teacher) return res.status(404).json({ error: 'المعلم غير موجود' });

    const {
      name, fullName, email, username, newPassword, bio, isActive,
      hourlyRate, isFeatured, isPublic, gender, status, isVerified,
      country, city, address, phone, whatsapp, telegram, age,
      university, faculty, graduationYear, specialization, qualification,
      memorizedParts, teachingExperience, numberOfIjazat, ijazaType, sheikhName, sanad,
      specializations, languages, availabilityTimezone,
      personalInfo = {}, academicInfo = {}, quranInfo = {},
      adminDirectOverride = false,
    } = req.body;

    if (status === 'approved' && teacher.status !== 'approved') {
      return res.status(409).json({
        error: 'اعتماد المعلم يتم فقط من مركز المراجعة بعد إكمال Approval Gate',
        code: 'USE_TEACHER_REVIEW_GATE',
      });
    }

    const userDoc = await User.findById(teacher.user).select('+password +refreshTokenVersion +sessionsRevokedAt');
    const resolvedName = String(fullName ?? name ?? personalInfo.fullName ?? '').trim();
    const resolvedEmail = email !== undefined ? String(email).toLowerCase().trim() : undefined;
    const resolvedPhone = phone ?? personalInfo.phone;
    const resolvedWhatsapp = whatsapp ?? personalInfo.whatsapp;
    const resolvedTelegram = telegram ?? personalInfo.telegram;
    const resolvedCountry = country ?? personalInfo.country;
    const resolvedCity = city ?? personalInfo.city;
    const resolvedAddress = address ?? personalInfo.address;
    const resolvedGender = gender ?? personalInfo.gender;
    const resolvedAge = age ?? personalInfo.age;

    if (userDoc) {
      if (resolvedEmail && resolvedEmail !== userDoc.email) {
        const existingEmail = await User.findOne({ email: resolvedEmail, _id: { $ne: userDoc._id } });
        if (existingEmail) {
          return res.status(409).json({ error: 'البريد الإلكتروني مستخدم بالفعل لحساب آخر' });
        }
        userDoc.email = resolvedEmail;
        userDoc.googleSubject = undefined;
        userDoc.emailVerified = false;
      }
      if (username !== undefined && String(username).trim()) {
        const cleanedUsername = normalizeUsername(username);
        if (!cleanedUsername) {
          return res.status(400).json({
            error: 'اسم المستخدم يجب أن يكون من 3 إلى 36 حرفاً إنجليزياً أو أرقاماً أو (._-) بدون مسافات',
          });
        }
        if (cleanedUsername !== userDoc.username) {
          userDoc.username = await resolveUniqueUsername(User, {
            desiredUsername: cleanedUsername,
            excludeUserId: userDoc._id,
          });
        }
      }
      if (resolvedName) userDoc.name = resolvedName;
      if (resolvedPhone !== undefined && String(resolvedPhone).trim()) {
        userDoc.phone = String(resolvedPhone).trim();
      }
      if (resolvedWhatsapp !== undefined) {
        userDoc.whatsappPhone = String(resolvedWhatsapp || '').trim();
      }
      if (bio !== undefined) {
        userDoc.bio = String(bio || '').trim().slice(0, 500);
      }
      if (resolvedGender === 'male' || resolvedGender === 'female') {
        userDoc.gender = resolvedGender;
      }
      if (resolvedAge !== undefined && Number.isFinite(Number(resolvedAge))) {
        userDoc.age = Math.min(80, Math.max(18, Number(resolvedAge)));
      }
      let shouldRevokeSessions = false;
      if (typeof isActive === 'boolean') {
        if (isActive === false && userDoc.isActive !== false) {
          shouldRevokeSessions = true;
        }
        userDoc.isActive = isActive;
      }
      if (status && ['suspended', 'rejected', 'pending', 'under-review'].includes(status) && teacher.status === 'approved') {
        shouldRevokeSessions = true;
      }
      if (newPassword && String(newPassword).trim()) {
        if (String(newPassword).trim().length < 8) {
          return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل' });
        }
        userDoc.password = String(newPassword).trim();
        userDoc.passwordChangedAt = new Date();
        userDoc.passwordChangedBy = 'admin';
        shouldRevokeSessions = true;
      }
      if (shouldRevokeSessions) {
        userDoc.refreshTokenVersion = Number(userDoc.refreshTokenVersion || 0) + 1;
        userDoc.sessionsRevokedAt = new Date();
      }
      await userDoc.save();
    }

    if (resolvedName) teacher.personalInfo.fullName = resolvedName;
    if (resolvedPhone !== undefined && String(resolvedPhone).trim()) {
      teacher.personalInfo.phone = String(resolvedPhone).trim();
    }
    if (resolvedWhatsapp !== undefined) {
      teacher.personalInfo.whatsapp = String(resolvedWhatsapp || '').trim();
    }
    if (resolvedTelegram !== undefined) {
      teacher.personalInfo.telegram = String(resolvedTelegram || '').trim();
    }
    if (resolvedCountry !== undefined && String(resolvedCountry).trim()) {
      teacher.personalInfo.country = String(resolvedCountry).trim();
    }
    if (resolvedCity !== undefined && String(resolvedCity).trim()) {
      teacher.personalInfo.city = String(resolvedCity).trim();
    }
    if (resolvedAddress !== undefined) {
      teacher.personalInfo.address = String(resolvedAddress || '').trim();
    }
    if (resolvedGender === 'male' || resolvedGender === 'female') {
      if (resolvedGender !== teacher.personalInfo?.gender) {
        const canQueryModel = (Model) => Boolean(require('mongoose').connection?.db) || Model.find !== require('mongoose').Model.find;
        const existingCircles = !canQueryModel(GroupCircle) ? [] : await GroupCircle.find({
          teacher: teacher._id,
          status: { $nin: ['completed', 'cancelled'] },
        }).select('gender subscriptionSection');
        const candidateTeacher = { personalInfo: { gender: resolvedGender } };
        try {
          for (const circle of existingCircles) {
            assertGenderAndAgeCompatibility({
              teacher: candidateTeacher,
              circleGender: circle.gender,
              section: circle.subscriptionSection,
            });
          }
          // Open 1-on-1 lessons and tutor-locked subscriptions must remain
          // gender-compatible with the teacher's new gender as well.
          const openOneToOne = !canQueryModel(Session) ? [] : await Session.find({
            teacher: teacher._id,
            type: { $in: ['trial', 'regular'] },
            status: { $in: ['pending', 'accepted'] },
          }).populate('student', 'gender age enrollmentSection');
          for (const openSession of openOneToOne || []) {
            if (!openSession?.student) continue;
            assertGenderAndAgeCompatibility({
              student: openSession.student,
              teacher: candidateTeacher,
              section: openSession.student.enrollmentSection || null,
            });
          }
          const lockedSubscriptions = !canQueryModel(StudentSubscription) ? [] : await StudentSubscription.find({
            preferredTeacher: teacher._id,
            status: { $nin: ['cancelled', 'expired', 'exhausted'] },
          }).populate('student', 'gender age enrollmentSection');
          for (const lockedSub of lockedSubscriptions || []) {
            if (!lockedSub?.student) continue;
            assertGenderAndAgeCompatibility({
              student: lockedSub.student,
              teacher: candidateTeacher,
              section: lockedSub.section || lockedSub.student.enrollmentSection || null,
            });
          }
        } catch (safeguardErr) {
          return res.status(409).json({
            error: safeguardErr.publicMessage || 'لا يمكن تغيير جنس المعلم لوجود حلقات أو حصص أو اشتراكات نشطة غير متوافقة',
            code: safeguardErr.code || 'GENDER_SEPARATION_VIOLATION',
          });
        }
      }
      teacher.personalInfo.gender = resolvedGender;
    }
    if (resolvedAge !== undefined && Number.isFinite(Number(resolvedAge))) {
      teacher.personalInfo.age = Math.min(80, Math.max(18, Number(resolvedAge)));
    }

    const resolvedUniversity = university ?? academicInfo.university;
    const resolvedFaculty = faculty ?? academicInfo.faculty;
    const resolvedGradYear = graduationYear ?? academicInfo.graduationYear;
    const resolvedSpec = specialization ?? academicInfo.specialization;
    const resolvedQual = qualification ?? academicInfo.qualification;

    if (resolvedUniversity !== undefined && String(resolvedUniversity).trim()) {
      teacher.academicInfo.university = String(resolvedUniversity).trim();
    }
    if (resolvedFaculty !== undefined && String(resolvedFaculty).trim()) {
      teacher.academicInfo.faculty = String(resolvedFaculty).trim();
    }
    if (resolvedGradYear !== undefined && Number.isFinite(Number(resolvedGradYear))) {
      teacher.academicInfo.graduationYear = Number(resolvedGradYear);
    }
    if (resolvedSpec !== undefined && String(resolvedSpec).trim()) {
      teacher.academicInfo.specialization = String(resolvedSpec).trim();
    }
    if (resolvedQual !== undefined && String(resolvedQual).trim()) {
      teacher.academicInfo.qualification = String(resolvedQual).trim();
    }

    const resolvedMemParts = memorizedParts ?? quranInfo.memorizedParts;
    const resolvedExp = teachingExperience ?? quranInfo.teachingExperience;
    const resolvedIjazatCount = numberOfIjazat ?? quranInfo.numberOfIjazat;
    const resolvedIjazaType = ijazaType ?? quranInfo.ijazaType;
    const resolvedSheikh = sheikhName ?? quranInfo.sheikhName;
    const resolvedSanad = sanad ?? quranInfo.sanad;
    const resolvedSpecsList = specializations ?? quranInfo.specializations;

    if (resolvedMemParts !== undefined && Number.isFinite(Number(resolvedMemParts))) {
      teacher.quranInfo.memorizedParts = Math.min(30, Math.max(0, Number(resolvedMemParts)));
    }
    if (resolvedExp !== undefined && Number.isFinite(Number(resolvedExp))) {
      teacher.quranInfo.teachingExperience = Math.max(0, Number(resolvedExp));
    }
    if (resolvedIjazatCount !== undefined && Number.isFinite(Number(resolvedIjazatCount))) {
      teacher.quranInfo.numberOfIjazat = Math.max(0, Number(resolvedIjazatCount));
    }
    if (resolvedIjazaType !== undefined) {
      teacher.quranInfo.ijazaType = String(resolvedIjazaType || '').trim();
    }
    if (resolvedSheikh !== undefined) {
      teacher.quranInfo.sheikhName = String(resolvedSheikh || '').trim();
    }
    if (resolvedSanad !== undefined) {
      teacher.quranInfo.sanad = String(resolvedSanad || '').trim();
    }
    if (Array.isArray(resolvedSpecsList)) {
      teacher.quranInfo.specializations = resolvedSpecsList.filter((item) => VALID_TEACHER_SPECIALIZATIONS.has(item));
    }

    if (Array.isArray(languages)) {
      const filteredLangs = languages.filter((item) => VALID_TEACHER_LANGUAGES.has(item));
      if (filteredLangs.length) teacher.languages = filteredLangs;
    }
    if (availabilityTimezone && String(availabilityTimezone).trim()) {
      teacher.availabilityTimezone = String(availabilityTimezone).trim();
    }
    if (hourlyRate != null && Number.isFinite(Number(hourlyRate)) && Number(hourlyRate) >= 0) {
      teacher.hourlyRate = Number(hourlyRate);
    }
    if (typeof isFeatured === 'boolean') teacher.isFeatured = isFeatured;
    if (typeof isPublic === 'boolean') teacher.isPublic = isPublic;

    if (status && VALID_TEACHER_STATUSES.has(status)) {
      teacher.status = status;
      teacher.isVerified = status === 'approved' ? (typeof isVerified === 'boolean' ? isVerified : true) : false;
      if (status === 'approved' && !teacher.reviewCompletedAt) {
        teacher.reviewCompletedAt = new Date();
      }
      if (['suspended', 'rejected'].includes(status)) {
        if (userDoc) {
          userDoc.refreshTokenVersion = Number(userDoc.refreshTokenVersion || 0) + 1;
          userDoc.sessionsRevokedAt = new Date();
          await userDoc.save();
        }
        const replacementTeacherId = String(req.body?.replacementTeacherId || '').trim();
        if (replacementTeacherId && mongoose.Types.ObjectId.isValid(replacementTeacherId)) {
          if (String(replacementTeacherId) === String(teacher._id)) {
            return res.status(400).json({ error: 'لا يمكن تعيين نفس المعلم الموقوف كبديل' });
          }
          const replacement = await Teacher.findById(replacementTeacherId);
          if (!replacement || replacement.status !== 'approved' || replacement.isVerified !== true) {
            return res.status(409).json({
              error: 'يجب أن يكون المعلم البديل معتمداً وموثقاً قبل نقل الحلقات والطلاب إليه',
              code: 'REPLACEMENT_TEACHER_NOT_APPROVED',
            });
          }
          const activeCircles = await GroupCircle.find({
            teacher: teacher._id,
            status: { $nin: ['completed', 'cancelled'] },
          }).select('gender subscriptionSection');
          for (const circle of activeCircles) {
            try {
              assertGenderAndAgeCompatibility({
                teacher: replacement,
                circleGender: circle.gender,
                section: circle.subscriptionSection,
              });
            } catch (safeguardErr) {
              return res.status(409).json({
                error: safeguardErr.publicMessage || 'جنس المعلم البديل غير متوافق مع إحدى حلقات المعلم',
                code: 'GENDER_SEPARATION_VIOLATION',
              });
            }
          }
          await Promise.all([
            GroupCircle.updateMany(
              { teacher: teacher._id, status: { $nin: ['completed', 'cancelled'] } },
              { $set: { teacher: replacement._id } }
            ),
            Session.updateMany(
              {
                teacher: teacher._id,
                status: { $in: ['pending', 'accepted'] },
                scheduledAt: { $gt: new Date() },
              },
              { $set: { teacher: replacement._id } }
            ),
            StudentSubscription.updateMany(
              {
                preferredTeacher: teacher._id,
                status: { $nin: ['cancelled', 'expired', 'completed'] },
              },
              { $set: { preferredTeacher: replacement._id } }
            ),
          ]);
        } else {
          if (Boolean(require('mongoose').connection?.db) || Session.updateMany !== require('mongoose').Model.updateMany) {
            await Session.updateMany(
              {
                teacher: teacher._id,
                status: { $in: ['pending', 'accepted'] },
                scheduledAt: { $gt: new Date() },
              },
              { $set: { status: 'cancelled', cancellationReason: 'Teacher deactivated' } }
            ).catch(() => {});
          }
          if (Boolean(require('mongoose').connection?.db) || StudentSubscription.updateMany !== require('mongoose').Model.updateMany) {
            await StudentSubscription.updateMany(
              {
                preferredTeacher: teacher._id,
                status: { $nin: ['cancelled', 'expired'] },
              },
              { $set: { preferredTeacher: null } }
            ).catch(() => {});
          }
        }
      }
    } else if (typeof isVerified === 'boolean') {
      if (isVerified === true && teacher.status !== 'approved') {
        return res.status(409).json({
          error: 'لا يمكن توثيق المعلم قبل اعتماده عبر بوابة المراجعة',
          code: 'USE_TEACHER_REVIEW_GATE',
        });
      }
      teacher.isVerified = isVerified;
    }

    await teacher.save();

    await logAdminAction({
      req,
      action: 'teacher.admin-profile.updated',
      entityType: 'teacher',
      entityId: teacher._id,
      reason: String(req.body.adminReason || 'تحديث شامل لملف المعلم من الإدارة').trim(),
      metadata: {
        fields: Object.keys(req.body).filter((key) => !['newPassword', 'password', 'adminReason'].includes(key)),
        passwordChanged: Boolean(newPassword && String(newPassword).trim()),
      },
    }).catch(() => {});

    const populatedTeacher = await Teacher.findById(teacher._id)
      .populate('user', 'name email phone whatsappPhone avatar bio isActive createdAt lastLogin');
    res.json(populatedTeacher || teacher);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/teachers/:id', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const mockTeacher = findMockTeacherById(req.params.id);
    if (!mockTeacher) return res.status(404).json({ error: 'المعلم غير موجود' });
    const userId = mockTeacher.user?._id || mockTeacher.user;
    deleteMockTeacher(req.params.id);
    if (userId) deleteMockUser(userId);
    return res.json({ success: true, deletedId: String(req.params.id) });
  }

  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'معرف المعلم غير صالح', code: 'INVALID_TEACHER_ID' });
  }

  const replacementTeacherId = req.body?.replacementTeacherId || undefined;
  if (replacementTeacherId && !mongoose.Types.ObjectId.isValid(replacementTeacherId)) {
    return res.status(400).json({ error: 'معرف المعلم البديل غير صالح', code: 'INVALID_REPLACEMENT_TEACHER_ID' });
  }
  const forceDelete = req.body?.force === true;
  const deleteReason = String(req.body?.reason || '').trim();

  if (forceDelete && !deleteReason) {
    return res.status(400).json({
      error: 'يجب إدخال سبب واضح عند الحذف الشامل لحساب المعلم',
      code: 'FORCE_DELETE_REASON_REQUIRED',
    });
  }

  const dbSession = await mongoose.startSession();
  let deletedTeacherId = null;
  let assetsToPurge = [];

  try {
    await dbSession.withTransaction(async () => {
      const teacher = await Teacher.findById(req.params.id)
        .select('+storageOwner documents media personalInfo status user isVerified')
        .populate('user', 'name email role')
        .session(dbSession);
      if (!teacher) {
        const err = new Error('المعلم غير موجود');
        err.httpStatus = 404;
        err.payload = { error: 'المعلم غير موجود' };
        throw err;
      }

      const teacherCircles = await GroupCircle.find({ teacher: teacher._id }).session(dbSession);

      if (teacherCircles.length > 0) {
        if (replacementTeacherId) {
          if (String(replacementTeacherId) === String(teacher._id)) {
            const err = new Error('لا يمكن تعيين نفس المعلم المحذوف كبديل');
            err.httpStatus = 400;
            err.payload = { error: 'لا يمكن تعيين نفس المعلم المحذوف كبديل' };
            throw err;
          }
          const replacement = await Teacher.findById(replacementTeacherId).session(dbSession);
          if (!replacement) {
            const err = new Error('المعلم البديل غير موجود');
            err.httpStatus = 404;
            err.payload = { error: 'المعلم البديل غير موجود' };
            throw err;
          }
          if (replacement.status !== 'approved' || replacement.isVerified !== true) {
            const err = new Error('يجب أن يكون المعلم البديل معتمداً وموثقاً قبل نقل الحلقات إليه');
            err.httpStatus = 409;
            err.payload = {
              error: 'يجب أن يكون المعلم البديل معتمداً وموثقاً قبل نقل الحلقات إليه',
              code: 'REPLACEMENT_TEACHER_NOT_APPROVED',
            };
            throw err;
          }
          for (const circle of teacherCircles) {
            try {
              assertGenderAndAgeCompatibility({
                teacher: replacement,
                circleGender: circle.gender,
                section: circle.subscriptionSection,
              });
            } catch (safeguardErr) {
              const err = new Error(safeguardErr.publicMessage || 'جنس المعلم البديل غير متوافق مع جنس إحدى الحلقات المسجلة');
              err.httpStatus = 409;
              err.payload = {
                error: safeguardErr.publicMessage || 'جنس المعلم البديل غير متوافق مع جنس إحدى الحلقات المسجلة',
                code: 'GENDER_SEPARATION_VIOLATION',
              };
              throw err;
            }
          }
          await GroupCircle.updateMany(
            { teacher: teacher._id },
            { $set: { teacher: replacement._id } },
            { session: dbSession }
          );
          await Session.updateMany(
            { teacher: teacher._id, status: { $in: ['pending', 'accepted', 'scheduled'] } },
            { $set: { teacher: replacement._id } },
            { session: dbSession }
          );
        } else {
          const activeWithStudents = teacherCircles.filter((c) => Array.isArray(c.students) && c.students.length > 0);
          if (activeWithStudents.length > 0 && !forceDelete) {
            const err = new Error('TEACHER_HAS_ACTIVE_CIRCLES');
            err.httpStatus = 409;
            err.payload = {
              error: `لا يمكن حذف المعلم لأن لديه ${activeWithStudents.length} حلقة مسجل بها طلاب. يمكنك تغيير معلم الحلقة أولاً أو تأكيد الحذف الشامل.`,
              code: 'TEACHER_HAS_ACTIVE_CIRCLES',
              circlesCount: activeWithStudents.length,
            };
            throw err;
          }
          const circleIds = teacherCircles.map((c) => c._id);
          await User.updateMany(
            { circle: { $in: circleIds } },
            { $unset: { circle: 1 } },
            { session: dbSession }
          );
          await StudentSubscription.updateMany(
            { circle: { $in: circleIds }, status: { $in: ['placed', 'active', 'paused'] } },
            { $set: { circle: null, status: 'awaiting_placement' } },
            { session: dbSession }
          );
          await GroupCircle.deleteMany({ _id: { $in: circleIds } }, { session: dbSession });
        }
      }

      await StudentSubscription.updateMany(
        { preferredTeacher: teacher._id },
        { $set: { preferredTeacher: null } },
        { session: dbSession }
      );
      if (!replacementTeacherId) {
        await Session.updateMany(
          { teacher: teacher._id, status: { $in: ['pending', 'accepted', 'scheduled'] } },
          { $set: { status: 'cancelled' } },
          { session: dbSession }
        );
      }

      const teacherId = String(teacher._id);
      const teacherName = teacher.personalInfo?.fullName || teacher.user?.name || '';
      const teacherEmail = teacher.user?.email || '';
      const linkedUserId = teacher.user?._id || teacher.user;

      try {
        const { resolveOwnedTeacherAssets } = require('../utils/teacherAssetLifecycle');
        const lifecycle = resolveOwnedTeacherAssets({ teacher, user: teacher.user });
        assetsToPurge = Array.isArray(lifecycle?.resolved) ? lifecycle.resolved : [];
      } catch {
        assetsToPurge = [];
      }

      await Teacher.findByIdAndDelete(teacher._id, { session: dbSession });
      if (linkedUserId) {
        await User.deleteOne({ _id: linkedUserId, role: 'teacher' }, { session: dbSession });
      }

      const auditEntry = await logAdminAction({
        req,
        action: 'teacher.deleted-by-admin',
        entityType: 'teacher',
        entityId: teacherId,
        reason: deleteReason || 'حذف حساب المعلم من الإدارة',
        metadata: {
          teacherName,
          teacherEmail,
          forceDelete,
          replacementTeacherId: replacementTeacherId ? String(replacementTeacherId) : undefined,
        },
        session: dbSession,
      });
      if (!auditEntry) {
        const err = new Error('Teacher deletion audit log could not be written');
        err.httpStatus = 500;
        err.payload = {
          error: 'تعذر توثيق سجل حذف المعلم، تم التراجع عن العملية بالكامل',
          code: 'AUDIT_LOG_REQUIRED',
        };
        throw err;
      }

      deletedTeacherId = teacherId;
    });

    if (assetsToPurge.length > 0) {
      try {
        await Promise.allSettled(
          assetsToPurge.map((asset) => objectStorage.deleteOwnedObject(asset.reference, asset.purpose, asset.owner))
        );
      } catch {
        // Best-effort storage purge AFTER DB transaction commit.
      }
    }

    return res.json({ success: true, deletedId: deletedTeacherId });
  } catch (error) {
    if (error?.httpStatus && error?.payload) {
      return res.status(error.httpStatus).json(error.payload);
    }
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  } finally {
    await dbSession.endSession();
  }
});

router.post('/upload', protect, authorize('admin'), (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: safeErrorMessage(err, status) });
    }
    return next();
  });
}, async (req, res) => {
  const directFile = req.body?.storageFile && typeof req.body.storageFile === 'object'
    ? req.body.storageFile
    : null;

  if (directFile?.url) {
    if (!objectStorage.isOwnedObjectReference(directFile.url, 'course-media', req.user.id)) {
      return res.status(400).json({ error: 'Invalid uploaded media reference' });
    }
    const directMime = String(directFile.contentType || '').split(';', 1)[0].trim().toLowerCase();
    const directExt = path.extname(objectStorage.extractPathname(directFile.url)).toLowerCase();
    if (!ADMIN_UPLOAD_MIMES.has(directMime) || !ADMIN_UPLOAD_EXTENSIONS.has(directExt)) {
      return res.status(400).json({ error: 'نوع الملف غير مدعوم' });
    }
    return res.json({
      url: objectStorage.publicProxyUrl(directFile.url),
      source: objectStorage.getDriver(),
      filename: String(directFile.name || 'media').slice(0, 180),
      mimetype: directMime,
      size: Number(directFile.size || 0),
    });
  }

  if (!req.file) return res.status(400).json({ error: 'لم يُرفع ملف' });
  const normalizedMime = String(req.file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
  const canonicalExt = ADMIN_UPLOAD_MIMES.get(normalizedMime);
  if (!canonicalExt) {
    return res.status(400).json({ error: 'نوع الملف غير مدعوم' });
  }
  const magicCheck = validateMagicBytes(req.file.buffer, normalizedMime);
  if (!magicCheck.valid) {
    return res.status(400).json({ error: 'محتوى الملف لا يطابق الصيغة المعلنة', code: 'INVALID_FILE_MAGIC_BYTES' });
  }

  const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${canonicalExt}`;
  try {
    if (process.env.FILE_STORAGE_DRIVER === 'external' || ['vercel-blob', 's3'].includes(objectStorage.getDriver())) {
      return res.status(503).json({ error: 'External file storage is not configured yet', code: 'FILE_STORAGE_NOT_READY' });
    }

    const filePath = path.join(coursesUploadDir, filename);
    fs.writeFileSync(filePath, req.file.buffer);
    const rel = `/uploads/courses/${filename}`;
    const url = `${API_PUBLIC}${rel}`;
    return res.json({ url, path: rel, source: 'local', filename, mimetype: normalizedMime, size: req.file.size });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/courses', protect, authorize('admin'), async (req, res) => {
  try {
    const courses = await Course.find()
      .populate({ path: 'instructor', populate: { path: 'user', select: 'name' } })
      .sort({ updatedAt: -1 });
    res.json(courses);
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/courses', protect, authorize('admin'), async (req, res) => {
  try {
    const {
      titleAr, titleEn, descAr, descEn, slug, category = 'quran', level = 'beginner',
      price = 0, priceEgp, compareAtUsd, compareAtEgp,
      instructorId, image = '/courses/default.jpg', status = 'published', programs = [],
    } = req.body;

    const cleanTitleAr = String(titleAr || '').trim();
    const cleanSlug = String(slug || '').trim().toLowerCase().replace(/\s+/g, '-');
    if (!cleanTitleAr || !cleanSlug || !instructorId) {
      return res.status(400).json({ error: 'العنوان والرابط والمعلم مطلوبة' });
    }
    if (!mongoose.Types.ObjectId.isValid(instructorId)) {
      return res.status(400).json({ error: 'معرف المعلم غير صالح' });
    }

    const { buildRegionalCoursePrices } = require('../config/coursePricing');
    const { regionalPrices, compareAtPrices } = buildRegionalCoursePrices({
      priceUsd: price,
      priceEgp,
      compareAtUsd,
      compareAtEgp,
    });

    const course = await Course.create({
      title: { ar: cleanTitleAr, en: String(titleEn || cleanTitleAr).trim() },
      description: { ar: String(descAr || cleanTitleAr).trim(), en: String(descEn || titleEn || cleanTitleAr).trim() },
      slug: cleanSlug,
      category,
      level,
      price: Math.max(0, Number(price || 0)),
      currency: 'USD',
      ...(regionalPrices ? { regionalPrices } : {}),
      ...(compareAtPrices ? { compareAtPrices } : {}),
      duration: '3 months',
      durationInHours: 20,
      instructor: instructorId,
      image,
      status,
      programs: Array.isArray(programs) ? programs : [],
      publishedAt: status === 'published' ? new Date() : undefined,
      certificate: { enabled: true },
      stats: { enrolled: 0, rating: { average: 0, count: 0 } },
    });
    await logAdminAction({
      req,
      action: 'course.created',
      entityType: 'course',
      entityId: course._id,
      metadata: { slug: course.slug, status: course.status },
    });
    res.status(201).json(course);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.post('/courses/seed-official-catalog', protect, authorize('admin'), async (req, res) => {
  try {
    const requestedInstructorId = req.body?.instructorId;
    let instructor = null;
    if (requestedInstructorId && mongoose.Types.ObjectId.isValid(String(requestedInstructorId))) {
      instructor = await Teacher.findOne({ _id: requestedInstructorId, status: 'approved' }).select('_id');
    }
    if (!instructor) {
      instructor = await Teacher.findOne({ status: 'approved' }).sort({ isFeatured: -1, createdAt: 1 }).select('_id');
    }
    if (!instructor) {
      return res.status(400).json({
        error: 'يجب اعتماد معلم واحد على الأقل قبل نشر كتالوج الدورات الرسمي',
        code: 'APPROVED_INSTRUCTOR_REQUIRED',
      });
    }

    const { OFFICIAL_ACADEMY_COURSES } = require('../config/coursePricing');
    let createdCount = 0;
    let updatedCount = 0;

    for (const spec of OFFICIAL_ACADEMY_COURSES) {
      let course = await Course.findOne({ slug: spec.slug });
      if (!course) {
        course = await Course.create({
          title: spec.title,
          description: spec.description,
          slug: spec.slug,
          category: spec.category,
          programs: [...spec.programs],
          level: spec.level,
          price: spec.price,
          currency: spec.currency,
          regionalPrices: spec.regionalPrices ? { ...spec.regionalPrices } : undefined,
          compareAtPrices: spec.compareAtPrices ? { ...spec.compareAtPrices } : undefined,
          duration: spec.duration,
          durationInHours: spec.durationInHours,
          instructor: instructor._id,
          image: spec.image,
          learningOutcomes: spec.learningOutcomes,
          status: 'published',
          publishedAt: new Date(),
          certificate: { enabled: true },
          stats: { enrolled: 0, completed: 0, rating: { average: 0, count: 0 } },
        });
        createdCount += 1;
      } else {
        course.title = spec.title;
        course.description = spec.description;
        course.category = spec.category;
        course.programs = [...spec.programs];
        course.level = spec.level;
        course.price = spec.price;
        course.currency = spec.currency;
        course.regionalPrices = spec.regionalPrices ? { ...spec.regionalPrices } : undefined;
        course.compareAtPrices = spec.compareAtPrices ? { ...spec.compareAtPrices } : undefined;
        course.duration = spec.duration;
        course.durationInHours = spec.durationInHours;
        course.image = spec.image;
        course.learningOutcomes = spec.learningOutcomes;
        if (!course.publishedAt) course.publishedAt = new Date();
        course.status = 'published';
        await course.save();
        updatedCount += 1;
      }

      const existingLessonsCount = await Lesson.countDocuments({ course: course._id });
      if (existingLessonsCount === 0 && Array.isArray(spec.starterLessons) && spec.starterLessons.length > 0) {
        const insertedLessons = await Lesson.insertMany(
          spec.starterLessons.map((lessonSpec) => ({
            title: lessonSpec.title,
            slug: lessonSpec.slug,
            course: course._id,
            order: lessonSpec.order,
            type: lessonSpec.type || 'text',
            duration: lessonSpec.duration || 15,
            isFree: Boolean(lessonSpec.isFree),
            isPublished: true,
            publishedAt: new Date(),
            content: { text: lessonSpec.text },
          }))
        );
        course.lessons = insertedLessons.map((item) => item._id);
        await course.save();
      }
    }

    await logAdminAction({
      req,
      action: 'course.official_catalog_seeded',
      entityType: 'course',
      entityId: instructor._id,
      metadata: { createdCount, updatedCount, totalCatalog: OFFICIAL_ACADEMY_COURSES.length },
    });

    return res.status(200).json({
      message: 'تم نشر وتحديث كتالوج الدورات الرسمي بنجاح',
      createdCount,
      updatedCount,
      totalCatalog: OFFICIAL_ACADEMY_COURSES.length,
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.put('/courses/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الدورة غير صالح' });
    }
    const course = await Course.findById(req.params.id);
    if (!course) return res.status(404).json({ error: 'الدورة غير موجودة' });

    const {
      titleAr, titleEn, descAr, descEn, slug, instructorId, programs,
      category, level, price, priceEgp, compareAtUsd, compareAtEgp, status, image,
    } = req.body;

    if (instructorId !== undefined && instructorId !== '') {
      if (!mongoose.Types.ObjectId.isValid(String(instructorId))) {
        return res.status(400).json({ error: 'معرف المعلم غير صالح' });
      }
      course.instructor = instructorId;
    }
    if (typeof slug === 'string' && slug.trim()) {
      course.slug = slug.trim().toLowerCase().replace(/\s+/g, '-');
    }
    if (titleAr) { course.title.ar = String(titleAr).trim(); if (!titleEn) course.title.en = String(titleAr).trim(); }
    if (titleEn) course.title.en = String(titleEn).trim();
    if (typeof descAr === 'string') course.description.ar = descAr.trim();
    if (typeof descEn === 'string') course.description.en = descEn.trim();
    if (Array.isArray(programs)) {
      const validPrograms = new Set(['kids', 'reverts', 'women', 'general']);
      course.programs = programs.filter((p) => validPrograms.has(String(p)));
    }
    if (category) course.category = String(category).trim();
    if (level) course.level = String(level).trim();
    if (price != null) course.price = Math.max(0, Number(price));
    if (priceEgp !== undefined) {
      const { buildRegionalCoursePrices } = require('../config/coursePricing');
      const { regionalPrices, compareAtPrices } = buildRegionalCoursePrices({
        priceUsd: price != null ? price : course.price,
        priceEgp,
        compareAtUsd,
        compareAtEgp,
      });
      if (regionalPrices) course.regionalPrices = regionalPrices;
      if (compareAtPrices) course.compareAtPrices = compareAtPrices;
    }
    if (image) course.image = image;
    if (status) {
      course.status = status;
      if (status === 'published' && !course.publishedAt) course.publishedAt = new Date();
    }
    await course.save();
    await logAdminAction({
      req,
      action: 'course.updated',
      entityType: 'course',
      entityId: course._id,
      metadata: { slug: course.slug, status: course.status },
    });
    res.json(course);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/courses/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الدورة غير صالح' });
    }
    const existingCourse = await Course.findById(req.params.id);
    if (!existingCourse) return res.status(404).json({ error: 'الدورة غير موجودة' });

    const [hasEnrollment, hasPayment] = await Promise.all([
      Enrollment.exists({ course: req.params.id, status: { $in: ['active', 'completed'] } }),
      Payment.exists({ course: req.params.id, status: { $in: ['pending', 'succeeded'] } }),
    ]);
    if (hasEnrollment || hasPayment) {
      await Course.findByIdAndUpdate(req.params.id, { $set: { status: 'archived' } });
      await logAdminAction({
        req,
        action: 'course.archived',
        entityType: 'course',
        entityId: req.params.id,
        metadata: { slug: existingCourse.slug },
      });
      return res.json({
        message: 'تمت أرشفة الدورة بدلاً من الحذف النهائي لوجود طلاب أو مدفوعات مرتبطة بها',
        archived: true,
      });
    }
    await Lesson.deleteMany({ course: req.params.id });
    await Course.findByIdAndDelete(req.params.id);
    await logAdminAction({
      req,
      action: 'course.deleted',
      entityType: 'course',
      entityId: req.params.id,
      metadata: { slug: existingCourse.slug },
    });
    res.json({ message: 'تم حذف الدورة' });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/courses/:id/lessons', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الدورة غير صالح' });
    }
    const lessons = await Lesson.find({ course: req.params.id }).sort({ order: 1 });
    res.json(lessons);
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

function isSafeLessonVideoSource(raw) {
  const val = String(raw || '').trim();
  if (!val) return true;
  if (val.startsWith('/uploads/') || val.startsWith('uploads/course-media/')) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

router.post('/courses/:id/lessons', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الدورة غير صالح' });
    }
    const course = await Course.findById(req.params.id);
    if (!course) return res.status(404).json({ error: 'الدورة غير موجودة' });

    const {
      titleAr, titleEn, slug, type = 'video', duration = 10,
      videoUrl, youtubeUrl, textAr, textEn, order, isPublished = true,
    } = req.body;

    const cleanTitleAr = String(titleAr || '').trim();
    if (!cleanTitleAr) {
      return res.status(400).json({ error: 'عنوان الدرس مطلوب' });
    }

    const count = await Lesson.countDocuments({ course: course._id });
    const videoSrc = String(videoUrl || youtubeUrl || '').trim();
    if (type === 'video' && videoSrc && !isSafeLessonVideoSource(videoSrc)) {
      return res.status(400).json({ error: 'رابط الفيديو غير آمن. استخدم رابط HTTPS صالح أو ملف الدورة المرفوع' });
    }
    const provider = youtubeUrl || videoSrc.includes('youtube') ? 'youtube' : 'self-hosted';

    const lesson = await Lesson.create({
      title: { ar: cleanTitleAr, en: String(titleEn || cleanTitleAr).trim() },
      slug: String(slug || `lesson-${count + 1}`).trim().toLowerCase(),
      course: course._id,
      order: order ?? count + 1,
      type,
      duration,
      isPublished,
      publishedAt: isPublished ? new Date() : undefined,
      content: type === 'video'
        ? { video: { url: videoSrc, provider, duration: duration * 60 } }
        : { text: { ar: textAr || '', en: textEn || '' } },
    });

    course.lessons.push(lesson._id);
    await course.save();
    await logAdminAction({
      req,
      action: 'lesson.created',
      entityType: 'lesson',
      entityId: lesson._id,
      metadata: { courseId: String(course._id), type },
    });
    res.status(201).json(lesson);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.put('/lessons/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الدرس غير صالح' });
    }
    const lesson = await Lesson.findById(req.params.id);
    if (!lesson) return res.status(404).json({ error: 'الدرس غير موجود' });

    const { titleAr, titleEn, videoUrl, textAr, isPublished, order } = req.body;
    if (titleAr) lesson.title.ar = titleAr;
    if (titleEn) lesson.title.en = titleEn;
    if (order != null) lesson.order = order;
    if (isPublished != null) {
      lesson.isPublished = isPublished;
      if (isPublished) lesson.publishedAt = new Date();
    }
    if (videoUrl && lesson.type === 'video') {
      if (!isSafeLessonVideoSource(videoUrl)) {
        return res.status(400).json({ error: 'رابط الفيديو غير آمن. استخدم رابط HTTPS صالح أو ملف الدورة المرفوع' });
      }
      lesson.content.video = { ...lesson.content.video, url: String(videoUrl).trim() };
    }
    if (textAr && lesson.type === 'text') {
      lesson.content.text = { ...lesson.content.text, ar: textAr };
    }
    await lesson.save();
    await logAdminAction({
      req,
      action: 'lesson.updated',
      entityType: 'lesson',
      entityId: lesson._id,
      metadata: { courseId: String(lesson.course || '') },
    });
    res.json(lesson);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/lessons/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الدرس غير صالح' });
    }
    const lesson = await Lesson.findByIdAndDelete(req.params.id);
    if (!lesson) return res.status(404).json({ error: 'الدرس غير موجود' });
    await Course.updateOne({ _id: lesson.course }, { $pull: { lessons: lesson._id } });
    await logAdminAction({
      req,
      action: 'lesson.deleted',
      entityType: 'lesson',
      entityId: lesson._id,
      metadata: { courseId: String(lesson.course || '') },
    });
    res.json({ message: 'تم حذف الدرس' });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/blog', protect, authorize('admin'), async (req, res) => {
  try {
    const posts = await Blog.find().sort({ createdAt: -1 });
    res.json(posts);
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/blog', protect, authorize('admin'), async (req, res) => {
  try {
    const { slug, titleAr, titleEn, excerptAr, contentAr, coverImage, category, featured, status = 'published' } = req.body;
    const cleanTitleAr = String(titleAr || '').trim();
    const cleanSlug = String(slug || '').trim().toLowerCase().replace(/\s+/g, '-');
    if (!cleanTitleAr || !cleanSlug) {
      return res.status(400).json({ error: 'العنوان والرابط مطلوبان' });
    }
    let authorName = req.user.name;
    if (!authorName) {
      const adminUser = await User.findById(req.user.id).select('name').lean();
      authorName = adminUser?.name || 'إدارة الأكاديمية';
    }
    const payload = {
      slug: cleanSlug,
      title: { ar: cleanTitleAr, en: String(titleEn || cleanTitleAr).trim() },
      excerpt: { ar: excerptAr || '', en: excerptAr || '' },
      content: { ar: contentAr || '', en: contentAr || '' },
      coverImage: coverImage || '',
      category: category || 'general',
      featured: Boolean(featured),
      author: req.user.id,
      authorName,
      status,
    };
    let post;
    try {
      post = await Blog.create(payload);
    } catch (createErr) {
      if (String(createErr?.message || '').includes('of text index contains an array')) {
        await Blog.collection?.dropIndex?.('title.ar_text_title.en_text_tags_1').catch(() => {});
        post = await Blog.create(payload);
      } else {
        throw createErr;
      }
    }
    await logAdminAction({
      req,
      action: 'blog.created',
      entityType: 'blog',
      entityId: post._id,
      metadata: { slug: post.slug, status: post.status },
    });
    res.status(201).json(post);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.put('/blog/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف المقال غير صالح' });
    }
    const post = await Blog.findById(req.params.id);
    if (!post) return res.status(404).json({ error: 'المقال غير موجود' });
    const { slug, titleAr, titleEn, contentAr, excerptAr, category, status, featured, coverImage } = req.body;
    if (typeof slug === 'string' && slug.trim()) {
      post.slug = slug.trim().toLowerCase().replace(/\s+/g, '-');
    }
    if (titleAr) {
      post.title.ar = String(titleAr).trim();
      if (!titleEn && !post.title?.en) post.title.en = String(titleAr).trim();
    }
    if (titleEn) post.title.en = String(titleEn).trim();
    if (typeof contentAr === 'string' && contentAr.trim()) {
      post.content = post.content || {};
      post.content.ar = contentAr;
    }
    if (typeof excerptAr === 'string') {
      post.excerpt = post.excerpt || {};
      post.excerpt.ar = excerptAr;
    }
    if (category) post.category = String(category).trim();
    if (status) post.status = status;
    if (featured != null) post.featured = Boolean(featured);
    if (coverImage !== undefined) post.coverImage = coverImage;
    await post.save();
    await logAdminAction({
      req,
      action: 'blog.updated',
      entityType: 'blog',
      entityId: post._id,
      metadata: { slug: post.slug, status: post.status },
    });
    res.json(post);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/blog/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف المقال غير صالح' });
    }
    const post = await Blog.findByIdAndDelete(req.params.id);
    if (!post) return res.status(404).json({ error: 'المقال غير موجود' });
    await logAdminAction({
      req,
      action: 'blog.deleted',
      entityType: 'blog',
      entityId: post._id,
      metadata: { slug: post.slug },
    });
    res.json({ message: 'تم حذف المقال' });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/withdrawals', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected() && process.env.FORCE_REAL_FINANCE_IN_TEST !== 'true') {
    return res.json({ withdrawals: [] });
  }
  try {
    const rawStatus = String(req.query.status || 'pending').trim();
    const mappedStatus = rawStatus === 'approved' ? 'completed' : rawStatus;
    const filter = {
      type: 'payout',
      ...(mappedStatus === 'all' ? {} : { status: mappedStatus }),
    };
    const entries = await TeacherLedger.find(filter)
      .populate({ path: 'teacher', populate: { path: 'user', select: 'name email' } })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    const withdrawals = entries.map((entry) => ({
      ...entry,
      method: entry.payoutMethod === 'bank_transfer' ? 'bank' : entry.payoutMethod,
      accountInfo: entry.payoutDetails?.phone
        || entry.payoutDetails?.ipaAddress
        || entry.payoutDetails?.bankAccountNumber
        || entry.payoutDetails?.paypalEmail
        || '',
      status: entry.status === 'completed' ? 'approved' : entry.status,
      adminNote: entry.notes || '',
    }));
    res.json({ withdrawals });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.patch('/withdrawals/:id', protect, authorize('admin'), async (req, res) => {
  if (isMockMode && !isDBConnected() && process.env.FORCE_REAL_FINANCE_IN_TEST !== 'true') {
    return res.json({
      success: true,
      withdrawal: {
        _id: req.params.id,
        status: req.body.action === 'approve' ? 'approved' : 'rejected',
        adminNote: req.body.adminNote || ''
      }
    });
  }
  try {
    const { action, adminNote, referenceNumber, receiptUrl } = req.body || {};
    const targetStatus = action === 'approve'
      ? 'completed'
      : action === 'reject'
        ? 'rejected'
        : action === 'processing'
          ? 'processing'
          : null;
    if (!targetStatus) {
      return res.status(400).json({ error: 'action يجب أن يكون approve أو reject' });
    }

    const payout = await processTeacherPayout({
      payoutId: req.params.id,
      targetStatus,
      adminUserId: req.user.id,
      referenceNumber,
      receiptUrl,
      notes: adminNote,
      req,
    });

    // The audit record is written inside the payout transaction (fail-closed).

    res.json({
      success: true,
      withdrawal: {
        _id: payout._id,
        teacher: payout.teacher,
        amount: payout.amount,
        currency: payout.currency,
        method: payout.payoutMethod === 'bank_transfer' ? 'bank' : payout.payoutMethod,
        status: payout.status === 'completed' ? 'approved' : payout.status,
        adminNote: payout.notes || '',
        referenceNumber: payout.referenceNumber || '',
      },
      payout,
    });
  } catch (error) {
    const status = error?.status || 400;
    res.status(status).json({
      error: error?.publicMessage || safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

module.exports = router;
