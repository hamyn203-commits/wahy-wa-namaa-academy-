const { safeErrorMessage } = require('../utils/safeError');
const express = require('express');
const path = require('path');
const router = express.Router();
const Session = require('../models/Session');
const Teacher = require('../models/Teacher');
const TeacherPortfolioItem = require('../models/TeacherPortfolioItem');
const TeacherProfileChangeRequest = require('../models/TeacherProfileChangeRequest');
const { findMockTeacherByUserId, portfolioItems: mockPortfolioItems } = require('../mockStore');
const TeacherTask = require('../models/TeacherTask');
const GroupCircle = require('../models/GroupCircle');
const Guardian = require('../models/Guardian');
const User = require('../models/User');
const mongoose = require('mongoose');
const TeacherLedger = require('../models/TeacherLedger');
const {
  calculateTeacherBalance,
  requestTeacherPayout,
  resolvePayoutIdempotencyKey,
} = require('../services/teacherFinance');
const { protect, authorize } = require('../middleware/auth');
const { notifyAdmins, notifyUser, notifyGuardiansForStudent } = require('../utils/notify');
const { deleteStoredReference } = require('../utils/storageLifecycle');
const objectStorage = require('../services/objectStorage');
const {
  sanitizeTeacherProfileChange,
  listChangedFields,
  mergePendingProfileChange,
} = require('../services/teacherProfileChange');
const { doesTeacherOwnStudent } = require('../utils/teacherStudentScope');
const { aggregateTeacherReviewStats } = require('../services/teacherReviewStats');

const SESSION_RATE = 50;
const HOMEWORK_UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'homework');
const TEACHER_FEEDBACK_UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'teacher-feedback-audio');
const ALLOWED_TASK_TYPES = new Set(['memorization', 'review-recent', 'review-far', 'audio', 'test']);

function normalizeTaskType(rawType) {
  const value = String(rawType || '').trim();
  if (value === 'review') return 'review-recent';
  return ALLOWED_TASK_TYPES.has(value) ? value : null;
}

function serializeTaskForResponse(task) {
  const obj = typeof task?.toObject === 'function' ? task.toObject() : { ...(task || {}) };
  const hasAudio = Boolean(obj.hasTeacherFeedbackAudio || obj.teacherFeedbackAudio);
  delete obj.teacherFeedbackAudio;
  return {
    ...obj,
    hasTeacherFeedbackAudio: hasAudio,
    teacherFeedbackDuration: Number(obj.teacherFeedbackDuration || 0),
  };
}
const { isMockMode } = require('../config/runtime');
const {
  safeTimeZone,
  normalizeAvailabilityRules,
  isDateInVacation,
  zonedParts,
  localDateString,
} = require('../services/sessionScheduling');
const MushafProgress = require('../models/MushafProgress');
const { buildStudentPedagogyBrief } = require('../services/quranPedagogyService');

async function safeLoadMushafProgress(studentId) {
  if (!studentId) return null;
  if (!mongoose.connection?.db && MushafProgress.findOne === mongoose.Model.findOne) return null;
  try {
    const q = MushafProgress.findOne({ student: studentId });
    const resolved = q && typeof q.lean === 'function' ? q.lean() : q;
    return await resolved;
  } catch {
    return null;
  }
}

async function safeLoadMushafProgressMap(studentIds) {
  const map = new Map();
  if (!Array.isArray(studentIds) || !studentIds.length) return map;
  if (!mongoose.connection?.db && MushafProgress.find === mongoose.Model.find) return map;
  try {
    const q = MushafProgress.find({ student: { $in: studentIds } });
    const resolved = q && typeof q.lean === 'function' ? q.lean() : q;
    const rows = await resolved;
    for (const row of rows || []) {
      if (row?.student) map.set(String(row.student), row);
    }
  } catch {
    // non-blocking
  }
  return map;
}

const shouldUseMockTeacherDashboard = () => (
  isMockMode
  && mongoose.connection.readyState !== 1
  && process.env.FORCE_REAL_FINANCE_IN_TEST !== 'true'
  && process.env.FORCE_REAL_TEACHER_DASHBOARD_IN_TEST !== 'true'
);

// Simple mock-mode fallbacks so the teacher dashboard works in local dev without DB.
router.use((req, res, next) => {
  if (!shouldUseMockTeacherDashboard()) return next();
  const key = `${req.method} ${req.path}`;
  if (key === 'GET /profile') {
    return protect(req, res, () => authorize('teacher')(req, res, () => {
      const seeded = findMockTeacherByUserId(req.user.id);
      const teacher = seeded ? {
        ...seeded,
        earnings: seeded.earnings || { pendingEarnings: 0, totalEarned: 0, withdrawnEarnings: 0 },
        stats: seeded.stats || { totalStudents: 0, totalHours: 0, totalSessions: 0 },
        rating: seeded.rating || { average: 0, count: 0 },
        availability: seeded.availability || [],
        portfolioStats: seeded.portfolioStats || { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 },
      } : {
        _id: `mock-teacher-${req.user.id}`,
        slug: '',
        personalInfo: { fullName: req.user.name || 'معلم تجريبي', phone: '', country: '' },
        academicInfo: {},
        quranInfo: {},
        earnings: { pendingEarnings: 0, totalEarned: 0, withdrawnEarnings: 0 },
        stats: { totalStudents: 0, totalHours: 0, totalSessions: 0 },
        rating: { average: 0, count: 0 },
        portfolioStats: { viewsCount: 0, totalPlays: 0, totalLikes: 0, referralTrialsCount: 0 },
        availability: [],
      };
      const ownItems = mockPortfolioItems.filter((it) => String(it.teacher) === String(teacher._id));
      const portfolioCounts = {
        approved: ownItems.filter((it) => it.status === 'approved').length,
        pending: ownItems.filter((it) => it.status === 'pending').length,
        rejected: ownItems.filter((it) => it.status === 'rejected').length,
      };
      return res.json({
        teacher: { ...teacher, portfolioCounts },
        wallet: { sessionRate: Number(teacher.hourlyRate || SESSION_RATE), sessionDurationMinutes: 60, pendingEarnings: 0, totalEarned: 0, withdrawn: 0, completedSessions: Number(teacher.stats?.completedSessions || 0) },
      });
    }));
  }
  if (key === 'GET /active-students') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ students: [] })));
  if (key === 'GET /tasks') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ tasks: [] })));
  if (key === 'POST /tasks') return protect(req, res, () => authorize('teacher')(req, res, () => res.status(201).json({ success: true, task: { _id: `mock-task-${Date.now()}`, ...req.body } })));
  if (req.method === 'PATCH' && req.path.startsWith('/tasks/')) return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ success: true, task: { _id: req.params.id, ...req.body } })));
  if (key === 'GET /stats') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ totalStudents: 0, totalSessions: 0, totalHours: 0, pendingEarnings: 0, totalEarnings: 0, averageRating: 0, sessionRate: SESSION_RATE })));
  if (key === 'GET /students') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ students: [] })));
  if (key === 'GET /analytics') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ monthlySessions: [], totalCompleted: 0, averageRating: 0, totalStudents: 0, earnings: { daily: 0, weekly: 0, monthly: 0, pending: 0 } })));
  if (key === 'GET /withdrawals') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ withdrawals: [], available: 0 })));
  if (key === 'POST /withdrawals') return protect(req, res, () => authorize('teacher')(req, res, () => res.status(201).json({ success: true, withdrawal: { _id: `mock-withdraw-${Date.now()}`, amount: req.body.amount, method: req.body.method, accountInfo: req.body.accountInfo, status: 'pending' } })));
  if (key === 'GET /availability') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ availability: [] })));
  if (key === 'PUT /availability') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ success: true, availability: req.body.availability || [] })));
  if (key === 'GET /reviews') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({
    reviews: [],
    averageRating: 0,
    totalReviews: 0,
    ratingBreakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    categoryAverages: { teaching: 0, patience: 0, communication: 0, punctuality: 0 },
  })));
  if (key === 'GET /circles') return protect(req, res, () => authorize('teacher')(req, res, () => res.json({ circles: [] })));
  return next();
});

function normalizeDashboardPublicMedia(value) {
  const raw = String(value || '').trim();
  if (!raw || raw === 'not-provided') return raw;
  if (/^https:\/\/[a-z0-9]+\.private\.blob\.vercel-storage\.com\/uploads\/(?:teacher-public|student-avatar)\//i.test(raw)) {
    return objectStorage.publicProxyUrl(raw);
  }
  return raw;
}

router.get('/profile', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id })
      .populate('user', 'name username email phone avatar bio passwordChangeLockedByAdmin passwordChangedAt passwordChangedBy');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const teacherValue = teacher.toObject();
    const isFemaleTeacher = String(teacherValue.personalInfo?.gender || '').toLowerCase() === 'female';
    if (teacherValue.media && typeof teacherValue.media === 'object') {
      for (const key of ['profilePhoto', 'introductionVideo', 'recitationVideo', 'teachingMethodVideo']) {
        if (teacherValue.media[key]) {
          teacherValue.media[key] = normalizeDashboardPublicMedia(teacherValue.media[key]);
        }
      }
      if (isFemaleTeacher) {
        teacherValue.media.profilePhoto = '/assets/logo.png';
      }
    }
    if (teacherValue.user && typeof teacherValue.user === 'object' && teacherValue.user.avatar) {
      teacherValue.user.avatar = isFemaleTeacher
        ? '/assets/logo.png'
        : normalizeDashboardPublicMedia(teacherValue.user.avatar);
    }
    if (Array.isArray(teacherValue.careerProfile?.ijazahVault)) {
      teacherValue.careerProfile.ijazahVault = teacherValue.careerProfile.ijazahVault.map((entry) => ({
        ...entry,
        certificateUrl: entry?.certificateUrl ? normalizeDashboardPublicMedia(entry.certificateUrl) : '',
      }));
    }
    const reviewCount = Number(teacherValue.rating?.count || 0);
    teacherValue.rating = {
      ...(teacherValue.rating || {}),
      average: reviewCount > 0 ? Number(teacherValue.rating?.average || 0) : 0,
      count: reviewCount,
    };

    const [balances, portfolioAgg] = await Promise.all([
      (mongoose.connection.readyState === 1 || TeacherLedger.find !== mongoose.Model.find)
        ? calculateTeacherBalance(teacher._id).catch(() => null)
        : Promise.resolve(null),
      (mongoose.connection.readyState === 1 && TeacherPortfolioItem.aggregate)
        ? TeacherPortfolioItem.aggregate([
            { $match: { teacher: teacher._id } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
          ]).catch(() => [])
        : Promise.resolve([]),
    ]);

    const portfolioCounts = { approved: 0, pending: 0, rejected: 0 };
    for (const row of portfolioAgg || []) {
      if (row?._id && Object.prototype.hasOwnProperty.call(portfolioCounts, row._id)) {
        portfolioCounts[row._id] = Number(row.count || 0);
      }
    }
    teacherValue.portfolioCounts = portfolioCounts;

    res.json({
      teacher: teacherValue,
      wallet: {
        sessionRate: Number(teacher.hourlyRate || SESSION_RATE),
        sessionDurationMinutes: 60,
        pendingEarnings: balances ? balances.EGP.pending : teacher.earnings.pendingEarnings,
        totalEarned: balances ? balances.EGP.available : teacher.earnings.totalEarned,
        grossTotalEarned: balances ? balances.EGP.totalEarned : (teacher.earnings.totalEarned + teacher.earnings.withdrawnEarnings),
        withdrawn: balances ? balances.EGP.withdrawn : teacher.earnings.withdrawnEarnings,
        balances: balances || undefined,
        completedSessions: teacher.stats.totalSessions,
      },
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/profile-change', protect, authorize('teacher'), async (req, res) => {
  try {
    if (isMockMode && require('mongoose').connection.readyState !== 1) {
      return res.json({ request: null });
    }

    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id status isVerified');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const request = await TeacherProfileChangeRequest.findOne({ teacher: teacher._id })
      .sort({ createdAt: -1 })
      .populate('reviewedBy', 'name')
      .lean();

    return res.json({ request: request || null });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.delete('/profile-change/pending', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const pending = await TeacherProfileChangeRequest.findOne({
      teacher: teacher._id,
      status: 'pending',
    });
    if (!pending) {
      return res.status(404).json({ error: 'لا يوجد طلب تعديل معلّق لإلغائه' });
    }
    await TeacherProfileChangeRequest.deleteOne({ _id: pending._id, teacher: teacher._id, status: 'pending' });
    return res.json({ success: true, withdrawnId: String(pending._id) });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/profile-change', protect, authorize('teacher'), async (req, res) => {
  try {
    if (isMockMode && require('mongoose').connection.readyState !== 1) {
      return res.status(201).json({
        success: true,
        request: { _id: 'mock-profile-change', status: 'pending', proposed: req.body?.changes || {}, createdAt: new Date() },
      });
    }

    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id status isVerified personalInfo.gender media careerProfile');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });
    if (teacher.status !== 'approved' || teacher.isVerified !== true) {
      return res.status(403).json({ error: 'Only approved tutors can submit public profile changes', code: 'TEACHER_NOT_APPROVED' });
    }

    const mergePending = Boolean(req.body?.mergePending);
    const existing = await TeacherProfileChangeRequest.findOne({ teacher: teacher._id, status: 'pending' });
    if (existing && !mergePending) {
      return res.status(409).json({
        error: 'لديك طلب تعديل قيد مراجعة الإدارة بالفعل',
        code: 'TEACHER_PROFILE_CHANGE_PENDING',
        request: typeof existing.toObject === 'function' ? existing.toObject() : existing,
      });
    }

    const isFemaleTeacher = String(teacher.personalInfo?.gender || '').toLowerCase() === 'female';
    const proposed = sanitizeTeacherProfileChange(req.body?.changes || {});
    const incomingMedia = req.body?.media || {};
    const mediaKinds = ['profilePhoto', 'introductionVideo', 'recitationVideo', 'teachingMethodVideo'];

    if (isFemaleTeacher && incomingMedia.profilePhoto) {
      return res.status(400).json({
        error: 'حفاظًا على خصوصية قسم السيدات، لا يُسمح برفع صورة شخصية للمعلمة — يظهر شعار الأكاديمية الرسمي تلقائيًا.',
        code: 'FEMALE_PROFILE_PHOTO_FORBIDDEN',
      });
    }

    for (const kind of mediaKinds) {
      const value = incomingMedia[kind];
      if (!value) continue;
      const reference = value?.url || value?.pathname || String(value || '');
      if (
        !reference
        || !objectStorage.referenceMatches(reference, 'teacher-public', req.user.id)
        || (objectStorage.getDriver() === 'vercel-blob' && !objectStorage.isVercelBlobReference(reference))
      ) {
        return res.status(400).json({
          error: 'One or more profile media files do not belong to this tutor account',
          code: 'INVALID_TEACHER_PROFILE_MEDIA',
        });
      }
      proposed.media[kind] = objectStorage.publicProxyUrl(reference);
    }

    // Validate scanned Ijazah certificate references inside careerProfile.ijazahVault
    if (Array.isArray(proposed.careerProfile?.ijazahVault)) {
      const existingApprovedCerts = new Set([
        ...(teacher.careerProfile?.ijazahVault || []).map((item) =>
          objectStorage.unwrapPublicProxyReference(item?.certificateUrl || '')
        ),
        ...(existing?.proposed?.careerProfile?.ijazahVault || []).map((item) =>
          objectStorage.unwrapPublicProxyReference(item?.certificateUrl || '')
        ),
      ].filter(Boolean));
      for (const entry of proposed.careerProfile.ijazahVault) {
        if (!entry.certificateUrl) continue;
        const unwrapped = objectStorage.unwrapPublicProxyReference(entry.certificateUrl);
        const alreadyApproved = existingApprovedCerts.has(unwrapped);
        const ownedFresh =
          objectStorage.referenceMatches(unwrapped, 'teacher-public', req.user.id)
          && (objectStorage.getDriver() !== 'vercel-blob' || objectStorage.isVercelBlobReference(unwrapped));
        if (!alreadyApproved && !ownedFresh) {
          return res.status(400).json({
            error: 'One or more Ijazah certificate files do not belong to this tutor account',
            code: 'INVALID_IJAZAH_CERTIFICATE_MEDIA',
          });
        }
        entry.certificateUrl = objectStorage.publicProxyUrl(unwrapped);
      }
    }

    const changedFields = listChangedFields(proposed);
    if (!changedFields.length) {
      return res.status(400).json({ error: 'No profile changes were supplied', code: 'NO_PROFILE_CHANGES' });
    }

    if (existing && mergePending) {
      const prevPendingMedia = { ...(existing.proposed?.media?.toObject?.() || existing.proposed?.media || {}) };
      const existingPlain = typeof existing.proposed?.toObject === 'function'
        ? existing.proposed.toObject()
        : (existing.proposed || {});
      const mergedProposed = mergePendingProfileChange(existingPlain, proposed);
      const mergedFields = listChangedFields(mergedProposed);

      existing.proposed = mergedProposed;
      existing.changedFields = mergedFields;
      await existing.save();

      for (const kind of mediaKinds) {
        const oldPendingRef = prevPendingMedia[kind];
        const nextPendingRef = mergedProposed.media?.[kind];
        if (oldPendingRef && nextPendingRef && oldPendingRef !== nextPendingRef) {
          const unwrappedOld = objectStorage.unwrapPublicProxyReference(oldPendingRef);
          if (unwrappedOld && unwrappedOld !== objectStorage.unwrapPublicProxyReference(teacher.media?.[kind] || '')) {
            await deleteStoredReference({
              reference: unwrappedOld,
              purpose: 'teacher-public',
              owner: String(req.user.id),
            }).catch(() => {});
          }
        }
      }

      return res.status(200).json({ success: true, merged: true, request: existing });
    }

    const request = await TeacherProfileChangeRequest.create({
      teacher: teacher._id,
      user: req.user.id,
      proposed,
      changedFields,
      status: 'pending',
    });

    notifyAdmins({
      type: 'system',
      title: { ar: 'طلب تعديل ملف معلم', en: 'Tutor profile change request' },
      message: {
        ar: 'أرسل معلم معتمد تعديلات جديدة على ملفه العام وتحتاج مراجعة الإدارة قبل النشر.',
        en: 'An approved tutor submitted public profile changes that require admin review before publishing.',
      },
      data: {
        actionUrl: '/admin?tab=teachers',
        metadata: { teacherId: String(teacher._id), profileChangeRequestId: String(request._id) },
      },
      priority: 'high',
    }).catch((error) => console.warn('Teacher profile change admin notification failed:', error.message));

    return res.status(201).json({ success: true, request });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.get('/active-students', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const [sessions, circles, tasks] = await Promise.all([
      Session.find({
        teacher: teacher._id,
        type: { $in: ['regular', 'group_circle'] },
        status: { $in: ['accepted', 'completed'] },
      })
        .populate('student', 'name avatar avatarPreset age isManagedChild currentLevel preferredTrack')
        .populate('attendance.student', 'name avatar avatarPreset age isManagedChild currentLevel preferredTrack')
        .populate('circle', 'name status')
        .sort({ scheduledAt: -1 })
        .lean(),
      GroupCircle.find({
        teacher: teacher._id,
        status: { $in: ['active', 'full'] },
      })
        .populate('students', 'name avatar avatarPreset age isManagedChild currentLevel preferredTrack')
        .select('name status track level students')
        .lean(),
      TeacherTask.find({ teacher: teacher._id })
        .select('student status dueDate updatedAt')
        .lean(),
    ]);

    const now = Date.now();
    const map = new Map();

    const ensureRecord = (studentDoc) => {
      if (!studentDoc?._id) return null;
      const id = String(studentDoc._id);
      if (!map.has(id)) {
        map.set(id, {
          _id: studentDoc._id,
          name: studentDoc.name || 'طالب',
          avatar: studentDoc.avatar || '',
          avatarPreset: studentDoc.avatarPreset || '',
          age: typeof studentDoc.age === 'number' ? studentDoc.age : undefined,
          isManagedChild: Boolean(studentDoc.isManagedChild),
          guardian: null,
          currentLevel: studentDoc.currentLevel || 'beginner',
          preferredTrack: studentDoc.preferredTrack || 'memorization',
          circles: [],
          sessionCount: 0,
          completedSessions: 0,
          nextSession: null,
          lastSession: null,
          pendingHomework: 0,
          submittedHomework: 0,
          lastProgress: null,
        });
      }
      return map.get(id);
    };

    const attachCircle = (record, circleDoc) => {
      if (!record || !circleDoc?._id || !circleDoc?.name) return;
      const cid = String(circleDoc._id);
      if (!record.circles.some((item) => String(item._id) === cid)) {
        record.circles.push({ _id: circleDoc._id, name: circleDoc.name });
      }
    };

    for (const circle of circles || []) {
      for (const studentDoc of circle.students || []) {
        const record = ensureRecord(studentDoc);
        attachCircle(record, circle);
      }
    }

    const applySessionToRecord = (record, session, studentId, { isCompletedForStudent, isUpcomingForStudent }) => {
      if (!record) return;
      record.sessionCount += 1;
      const at = new Date(session.scheduledAt).getTime();

      if (isCompletedForStudent) {
        record.completedSessions += 1;
        if (!record.lastSession || at > new Date(record.lastSession.scheduledAt).getTime()) {
          record.lastSession = {
            _id: session._id,
            scheduledAt: session.scheduledAt,
            type: session.type,
          };
        }

        const matchedReport = (session.studentReports || []).find(
          (report) => report.student && String(report.student) === studentId,
        );
        const ev = session.teacherEvaluation;
        const progressCandidate = matchedReport
          ? {
              scheduledAt: session.scheduledAt,
              memorizationScore: matchedReport.memorizationScore,
              tajweedScore: matchedReport.tajweedScore,
              surahRecited: matchedReport.surahRecited || ev?.surahRecited || '',
              nextHomework: matchedReport.nextHomework || ev?.nextHomework || '',
              notes: matchedReport.notes || ev?.overallNotes || '',
            }
          : ev && (ev.surahRecited || ev.memorization != null || ev.tajweed != null || ev.nextHomework)
            ? {
                scheduledAt: session.scheduledAt,
                memorizationScore: ev.memorization != null ? ev.memorization * 2 : undefined,
                tajweedScore: ev.tajweed != null ? ev.tajweed * 2 : undefined,
                surahRecited: ev.surahRecited || '',
                nextHomework: ev.nextHomework || '',
                notes: ev.overallNotes || '',
              }
            : null;

        if (progressCandidate && (!record.lastProgress || at > new Date(record.lastProgress.scheduledAt).getTime())) {
          record.lastProgress = progressCandidate;
        }
      }

      if (isUpcomingForStudent && at >= now) {
        if (!record.nextSession || at < new Date(record.nextSession.scheduledAt).getTime()) {
          record.nextSession = {
            _id: session._id,
            scheduledAt: session.scheduledAt,
            type: session.type,
            ...(session.circle?.name ? { circleName: session.circle.name } : {}),
          };
        }
      }
    };

    for (const session of sessions) {
      if (session.type === 'group_circle') {
        for (const entry of session.attendance || []) {
          const studentDoc = entry?.student;
          if (!studentDoc?._id) continue;
          const sid = String(studentDoc._id);
          const record = ensureRecord(studentDoc);
          attachCircle(record, session.circle);
          applySessionToRecord(record, session, sid, {
            isCompletedForStudent: session.status === 'completed' && entry.status === 'attended',
            isUpcomingForStudent: session.status === 'accepted' && entry.status !== 'excused',
          });
        }
        continue;
      }

      if (!session.student?._id) continue;
      const sid = String(session.student._id);
      const record = ensureRecord(session.student);
      applySessionToRecord(record, session, sid, {
        isCompletedForStudent: session.status === 'completed',
        isUpcomingForStudent: session.status === 'accepted',
      });
    }

    for (const task of tasks) {
      const record = map.get(String(task.student));
      if (!record) continue;
      if (task.status === 'submitted') record.submittedHomework += 1;
      if (task.status === 'pending') record.pendingHomework += 1;
    }

    const activeStudentIds = [...map.keys()].filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (activeStudentIds.length > 0) {
      const linkedGuardians = await Guardian.find({
        isActive: { $ne: false },
        'children.student': { $in: activeStudentIds },
      })
        .populate('user', 'name')
        .select('user children.student')
        .lean()
        .catch(() => []);

      for (const g of linkedGuardians || []) {
        const guardianUserId = g?.user?._id ? String(g.user._id) : g?.user ? String(g.user) : '';
        if (!guardianUserId) continue;
        const guardianName = (typeof g.user === 'object' && g.user?.name) ? String(g.user.name) : 'ولي الأمر';
        for (const ch of g.children || []) {
          const cid = ch?.student ? String(ch.student) : '';
          const rec = map.get(cid);
          if (rec && !rec.guardian) {
            rec.guardian = { userId: guardianUserId, name: guardianName };
          }
        }
      }
    }

    const students = [...map.values()].sort((a, b) => {
      const aNext = a.nextSession ? new Date(a.nextSession.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
      const bNext = b.nextSession ? new Date(b.nextSession.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
      return aNext - bNext || String(a.name || '').localeCompare(String(b.name || ''), 'ar');
    });

    return res.json({ students });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/students/:studentId/summary', protect, authorize('teacher'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.studentId || ''))) {
      return res.status(400).json({ error: 'معرّف الطالب غير صالح' });
    }

    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const studentId = String(req.params.studentId);
    const ownsStudent = await doesTeacherOwnStudent(teacher._id, studentId);
    if (!ownsStudent) {
      return res.status(403).json({ error: 'لا يمكنك فتح ملف طالب غير مرتبط بحصصك' });
    }

    const [studentDoc, circles, sessions, tasks, linkedGuardian, mushafProgress] = await Promise.all([
      User.findById(studentId).select('name avatar avatarPreset age isManagedChild currentLevel preferredTrack').lean(),
      GroupCircle.find({
        teacher: teacher._id,
        students: studentId,
        status: { $in: ['active', 'full'] },
      })
        .select('_id name status track level')
        .lean(),
      Session.find({
        teacher: teacher._id,
        status: { $in: ['accepted', 'completed', 'no-show'] },
        $or: [
          { student: studentId },
          { type: 'group_circle', 'attendance.student': studentId },
        ],
      })
        .select('type status scheduledAt duration circle teacherEvaluation studentReports attendance')
        .populate('circle', 'name')
        .sort({ scheduledAt: -1 })
        .limit(50)
        .lean(),
      TeacherTask.find({
        teacher: teacher._id,
        student: studentId,
      })
        .select('type title description dueDate status teacherFeedback hasTeacherFeedbackAudio teacherFeedbackDuration reviewedAt createdAt updatedAt')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      Guardian.findOne({
        isActive: { $ne: false },
        'children.student': studentId,
      })
        .populate('user', 'name')
        .select('user')
        .lean()
        .catch(() => null),
      safeLoadMushafProgress(studentId),
    ]);

    if (!studentDoc) {
      return res.status(404).json({ error: 'الطالب غير موجود' });
    }

    const surahsSet = new Set();
    let lastRecitation = null;
    let memSum = 0;
    let memCount = 0;
    let tajSum = 0;
    let tajCount = 0;

    const timeline = sessions.map((session) => {
      const studentAttendance = Array.isArray(session.attendance)
        ? session.attendance.find((entry) => entry?.student && String(entry.student) === studentId)
        : null;
      const progressReport = (session.studentReports || []).find(
        (report) => report.student && String(report.student) === studentId,
      ) || null;
      const ev = session.teacherEvaluation || null;

      if (session.status === 'completed') {
        const surah = String(progressReport?.surahRecited || ev?.surahRecited || '').trim();
        if (surah) surahsSet.add(surah);
        if (!lastRecitation && (surah || progressReport?.nextHomework || ev?.nextHomework || progressReport?.notes || ev?.overallNotes)) {
          lastRecitation = {
            surahRecited: surah,
            fromAyah: progressReport?.fromAyah ?? ev?.fromAyah ?? null,
            toAyah: progressReport?.toAyah ?? ev?.toAyah ?? null,
            nextHomework: progressReport?.nextHomework || ev?.nextHomework || '',
            notes: progressReport?.notes || ev?.overallNotes || '',
            scheduledAt: session.scheduledAt,
          };
        }
        const mem5 = ev?.memorization != null
          ? Number(ev.memorization)
          : progressReport?.memorizationScore != null
            ? Number(progressReport.memorizationScore) / 2
            : null;
        const taj5 = ev?.tajweed != null
          ? Number(ev.tajweed)
          : progressReport?.tajweedScore != null
            ? Number(progressReport.tajweedScore) / 2
            : null;
        if (Number.isFinite(mem5)) {
          memSum += mem5;
          memCount += 1;
        }
        if (Number.isFinite(taj5)) {
          tajSum += taj5;
          tajCount += 1;
        }
      }

      return {
        _id: session._id,
        type: session.type,
        status: session.status,
        scheduledAt: session.scheduledAt,
        duration: session.duration,
        circle: session.circle ? { _id: session.circle._id, name: session.circle.name } : undefined,
        attendanceStatus: studentAttendance?.status || null,
        evaluation: ev,
        progressReport,
      };
    });

    const completedSessionsCount = sessions.filter((session) => {
      if (session.status !== 'completed') return false;
      if (session.type !== 'group_circle') return true;
      const entry = (session.attendance || []).find((item) => item?.student && String(item.student) === studentId);
      return entry?.status === 'attended';
    }).length;

    const guardianSummary = linkedGuardian?.user
      ? {
          userId: String(linkedGuardian.user._id || linkedGuardian.user),
          name: (typeof linkedGuardian.user === 'object' && linkedGuardian.user?.name)
            ? String(linkedGuardian.user.name)
            : 'ولي الأمر',
        }
      : null;

    const pedagogyBrief = buildStudentPedagogyBrief({
      student: studentDoc,
      sessions,
      tasks,
      mushafProgress,
    });

    return res.json({
      student: studentDoc,
      guardian: guardianSummary,
      circles: circles || [],
      quranSummary: {
        recitedSurahs: [...surahsSet],
        lastRecitation,
        avgMemorizationOutOf5: memCount ? Math.round((memSum / memCount) * 10) / 10 : null,
        avgTajweedOutOf5: tajCount ? Math.round((tajSum / tajCount) * 10) / 10 : null,
      },
      pedagogyBrief,
      summary: {
        totalSessions: sessions.length,
        completedSessions: completedSessionsCount,
        upcomingSessions: sessions.filter((session) => (
          session.status === 'accepted' && new Date(session.scheduledAt) >= new Date()
        )).length,
        pendingHomework: tasks.filter((task) => task.status === 'pending').length,
        submittedHomework: tasks.filter((task) => task.status === 'submitted').length,
      },
      sessions: timeline,
      tasks: tasks.map(serializeTaskForResponse),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/teachers/dashboard/sessions/:sessionId/pre-class-brief
// @desc    5-minute Pre-Class Brief: last recitation, open Mushaf notes, Tajweed radar, spaced-repetition alerts, 3-part Wird
router.get('/sessions/:sessionId/pre-class-brief', protect, authorize('teacher'), async (req, res) => {
  try {
    const sessionId = String(req.params.sessionId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(sessionId)) {
      return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
    }

    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const session = await Session.findOne({ _id: sessionId, teacher: teacher._id })
      .populate('student', 'name avatar avatarPreset age isManagedChild currentLevel preferredTrack')
      .populate('attendance.student', 'name avatar avatarPreset age isManagedChild currentLevel preferredTrack')
      .populate('circle', 'name track level currentSurah')
      .lean();

    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة أو لا تخص هذا المعلم' });
    }

    const studentDocs = [];
    if (session.type === 'group_circle') {
      for (const entry of session.attendance || []) {
        if (entry?.student?._id) studentDocs.push(entry.student);
      }
    } else if (session.student?._id) {
      studentDocs.push(session.student);
    }

    const studentIds = [...new Set(studentDocs.map((s) => String(s._id)))];
    if (!studentIds.length) {
      return res.json({
        session: {
          _id: session._id,
          type: session.type,
          scheduledAt: session.scheduledAt,
          duration: session.duration || 60,
          circle: session.circle || null,
        },
        learners: [],
      });
    }

    const [historySessions, allTasks, mushafMap, linkedGuardians] = await Promise.all([
      Session.find({
        teacher: teacher._id,
        status: { $in: ['completed', 'no-show'] },
        $or: [
          { student: { $in: studentIds } },
          { type: 'group_circle', 'attendance.student': { $in: studentIds } },
        ],
      })
        .select('type status scheduledAt student attendance teacherEvaluation studentReports')
        .sort({ scheduledAt: -1 })
        .limit(120)
        .lean(),
      TeacherTask.find({
        teacher: teacher._id,
        student: { $in: studentIds },
      })
        .select('student status dueDate reviewedAt title type')
        .sort({ createdAt: -1 })
        .limit(120)
        .lean(),
      safeLoadMushafProgressMap(studentIds),
      Guardian.find({
        isActive: { $ne: false },
        'children.student': { $in: studentIds },
      })
        .populate('user', 'name')
        .select('user children.student')
        .lean()
        .catch(() => []),
    ]);

    const guardianByStudent = new Map();
    for (const g of linkedGuardians || []) {
      const uid = g?.user?._id ? String(g.user._id) : g?.user ? String(g.user) : '';
      if (!uid) continue;
      const gName = (typeof g.user === 'object' && g.user?.name) ? String(g.user.name) : 'ولي الأمر';
      for (const ch of g.children || []) {
        const cid = ch?.student ? String(ch.student) : '';
        if (cid && !guardianByStudent.has(cid)) {
          guardianByStudent.set(cid, { userId: uid, name: gName });
        }
      }
    }

    const learners = studentDocs.slice(0, 15).map((st) => {
      const sid = String(st._id);
      const stSessions = (historySessions || []).filter((s) => {
        if (s.student && String(s.student) === sid) return true;
        return Array.isArray(s.attendance) && s.attendance.some((a) => a?.student && String(a.student) === sid);
      });
      const stTasks = (allTasks || []).filter((t) => String(t.student) === sid);
      const brief = buildStudentPedagogyBrief({
        student: st,
        sessions: stSessions,
        tasks: stTasks,
        mushafProgress: mushafMap.get(sid) || null,
      });

      return {
        student: {
          _id: st._id,
          name: st.name || 'طالب',
          avatarPreset: st.avatarPreset || '',
          age: typeof st.age === 'number' ? st.age : undefined,
          isManagedChild: Boolean(st.isManagedChild),
          currentLevel: st.currentLevel || 'beginner',
          preferredTrack: st.preferredTrack || 'memorization',
        },
        guardian: guardianByStudent.get(sid) || null,
        brief,
      };
    });

    return res.json({
      session: {
        _id: session._id,
        type: session.type,
        scheduledAt: session.scheduledAt,
        duration: session.duration || 60,
        circle: session.circle || null,
      },
      learners,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/teachers/dashboard/retention-radar
// @desc    Teacher Retention Radar: at-risk students + unevaluated past sessions + monthly earnings forecast
router.get('/retention-radar', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id hourlyRate');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const now = new Date();
    const nowMs = now.getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    const sessionRate = Math.max(1, Number(teacher.hourlyRate || SESSION_RATE));

    const [sessions, tasks, ledgerThisMonth] = await Promise.all([
      Session.find({
        teacher: teacher._id,
        status: { $in: ['accepted', 'completed', 'no-show'] },
      })
        .populate('student', 'name avatarPreset age isManagedChild')
        .populate('attendance.student', 'name avatarPreset age isManagedChild')
        .populate('circle', 'name')
        .sort({ scheduledAt: -1 })
        .limit(400)
        .lean(),
      TeacherTask.find({ teacher: teacher._id })
        .select('student status dueDate reviewedAt')
        .sort({ createdAt: -1 })
        .limit(400)
        .lean(),
      TeacherLedger.find({
        teacher: teacher._id,
        type: 'session_earning',
        status: 'completed',
        createdAt: { $gte: monthStart, $lte: monthEnd },
      })
        .select('amount currency')
        .lean()
        .catch(() => []),
    ]);

    // 1. Unevaluated past accepted sessions (ended already, teacher hasn't marked complete/evaluated yet)
    const unevaluated = [];
    let projectedUpcomingThisMonthEgp = 0;
    let remainingSessionsThisMonth = 0;

    const studentMap = new Map();
    const ensureStudent = (doc) => {
      if (!doc?._id) return null;
      const id = String(doc._id);
      if (!studentMap.has(id)) {
        studentMap.set(id, { doc, sessions: [], tasks: [] });
      }
      return studentMap.get(id);
    };

    for (const sess of sessions || []) {
      const startMs = new Date(sess.scheduledAt || 0).getTime();
      const durMin = Math.max(15, Number(sess.duration || 60));
      const endMs = startMs + (durMin * 60 * 1000);
      const estEarning = Math.round((Number(sess.agreedHourlyRate || sessionRate) * durMin) / 60);

      if (sess.status === 'accepted') {
        if (endMs <= nowMs) {
          unevaluated.push({
            _id: sess._id,
            type: sess.type,
            scheduledAt: sess.scheduledAt,
            title: sess.type === 'group_circle'
              ? (sess.circle?.name || 'حلقة جماعية')
              : (sess.student?.name || 'طالب'),
            estimatedEgp: sess.type === 'trial' ? 0 : estEarning,
          });
        } else if (startMs >= nowMs && startMs <= monthEnd.getTime()) {
          remainingSessionsThisMonth += 1;
          if (sess.type !== 'trial') {
            projectedUpcomingThisMonthEgp += estEarning;
          }
        }
      }

      if (sess.type === 'group_circle') {
        for (const entry of sess.attendance || []) {
          const rec = ensureStudent(entry?.student);
          if (rec) rec.sessions.push(sess);
        }
      } else {
        const rec = ensureStudent(sess.student);
        if (rec) rec.sessions.push(sess);
      }
    }

    for (const task of tasks || []) {
      const rec = studentMap.get(String(task.student));
      if (rec) rec.tasks.push(task);
    }

    const allStudentIds = [...studentMap.keys()].filter((id) => mongoose.Types.ObjectId.isValid(id));
    const linkedGuardians = allStudentIds.length
      ? await Guardian.find({
          isActive: { $ne: false },
          'children.student': { $in: allStudentIds },
        })
          .populate('user', 'name')
          .select('user children.student')
          .lean()
          .catch(() => [])
      : [];

    const guardianByStudent = new Map();
    for (const g of linkedGuardians || []) {
      const uid = g?.user?._id ? String(g.user._id) : g?.user ? String(g.user) : '';
      if (!uid) continue;
      const gName = (typeof g.user === 'object' && g.user?.name) ? String(g.user.name) : 'ولي الأمر';
      for (const ch of g.children || []) {
        const cid = ch?.student ? String(ch.student) : '';
        if (cid && !guardianByStudent.has(cid)) {
          guardianByStudent.set(cid, { userId: uid, name: gName });
        }
      }
    }

    const atRiskStudents = [];
    for (const [sid, entry] of studentMap.entries()) {
      const brief = buildStudentPedagogyBrief({
        student: entry.doc,
        sessions: entry.sessions,
        tasks: entry.tasks,
        now,
      });
      if (brief.churnRisk.level !== 'low') {
        atRiskStudents.push({
          studentId: sid,
          name: entry.doc.name || 'طالب',
          isManagedChild: Boolean(entry.doc.isManagedChild),
          guardian: guardianByStudent.get(sid) || null,
          churnRisk: brief.churnRisk,
        });
      }
    }
    atRiskStudents.sort((a, b) => b.churnRisk.score - a.churnRisk.score);

    const realizedThisMonthEgp = (ledgerThisMonth || [])
      .filter((e) => (e.currency || 'EGP') === 'EGP')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const realizedThisMonthUsd = (ledgerThisMonth || [])
      .filter((e) => String(e.currency || '').toUpperCase() === 'USD')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    const unevaluatedEstimatedEgp = unevaluated.reduce((sum, item) => sum + item.estimatedEgp, 0);

    return res.json({
      atRiskStudents: atRiskStudents.slice(0, 10),
      unevaluatedSessions: {
        count: unevaluated.length,
        estimatedPendingEgp: unevaluatedEstimatedEgp,
        items: unevaluated.slice(0, 5),
      },
      earningsForecast: {
        realizedThisMonthEgp: Math.round(realizedThisMonthEgp),
        projectedUpcomingThisMonthEgp: Math.round(projectedUpcomingThisMonthEgp),
        unevaluatedPendingEgp: Math.round(unevaluatedEstimatedEgp),
        totalForecastThisMonthEgp: Math.round(realizedThisMonthEgp + projectedUpcomingThisMonthEgp + unevaluatedEstimatedEgp),
        remainingSessionsThisMonth,
        sessionRate,
      },
      earningsForecastByCurrency: {
        EGP: {
          realized: Math.round(realizedThisMonthEgp),
          projectedUpcoming: Math.round(projectedUpcomingThisMonthEgp),
          unevaluatedPending: Math.round(unevaluatedEstimatedEgp),
          totalForecast: Math.round(realizedThisMonthEgp + projectedUpcomingThisMonthEgp + unevaluatedEstimatedEgp),
        },
        USD: {
          realized: Math.round(realizedThisMonthUsd * 100) / 100,
          projectedUpcoming: 0,
          unevaluatedPending: 0,
          totalForecast: Math.round(realizedThisMonthUsd * 100) / 100,
        },
      },
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/tasks', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const tasks = await TeacherTask.find({ teacher: teacher._id })
      .populate('student', 'name avatar')
      .populate('circle', 'name')
      .sort({ createdAt: -1 });
    res.json({ tasks: tasks.map(serializeTaskForResponse) });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/tasks', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const { studentId, circleId, sessionId, type: rawType, title: rawTitle, description, dueDate } = req.body || {};
    const type = normalizeTaskType(rawType);
    const title = String(rawTitle || '').trim().slice(0, 200);
    if ((!studentId && !circleId) || !type || !title) {
      return res.status(400).json({ error: 'studentId أو circleId مع type و title مطلوبة' });
    }

    const cleanDescription = String(description || '').trim().slice(0, 1500);
    const parsedDueDate = dueDate ? new Date(dueDate) : undefined;
    if (parsedDueDate && Number.isNaN(parsedDueDate.getTime())) {
      return res.status(400).json({ error: 'تاريخ التسليم غير صحيح' });
    }

    if (studentId) {
      if (!mongoose.Types.ObjectId.isValid(String(studentId))) {
        return res.status(400).json({ error: 'معرّف الطالب غير صالح' });
      }
      const ownsStudent = await doesTeacherOwnStudent(teacher._id, studentId);
      if (!ownsStudent) {
        return res.status(403).json({ error: 'لا يمكن تعيين واجب لطالب غير مرتبط بهذا المعلم' });
      }

      if (sessionId) {
        if (!mongoose.Types.ObjectId.isValid(String(sessionId))) {
          return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
        }
        const ownedSession = await Session.findOne({
          _id: sessionId,
          teacher: teacher._id,
          $or: [
            { student: studentId },
            { type: 'group_circle', 'attendance.student': studentId },
          ],
        }).select('_id');
        if (!ownedSession) {
          return res.status(403).json({ error: 'الحصة المحددة لا تخص هذا المعلم والطالب' });
        }
      }

      const task = await TeacherTask.create({
        teacher: teacher._id,
        student: studentId,
        session: sessionId || undefined,
        type,
        title,
        description: cleanDescription,
        dueDate: parsedDueDate,
      });

      const studentUser = await User.findById(studentId).select('name');
      const studentName = studentUser?.name || 'الطالب';

      await Promise.allSettled([
        notifyUser(studentId, {
          type: 'homework-assigned',
          title: { ar: 'واجب جديد من معلمك', en: 'New homework from your tutor' },
          message: { ar: title, en: title },
          data: {
            actionUrl: '/student/dashboard?tab=homework',
            metadata: { taskId: String(task._id) },
          },
          priority: 'normal',
        }),
        notifyGuardiansForStudent(studentId, {
          type: 'homework-assigned',
          title: { ar: `واجب جديد لـ ${studentName}`, en: `New homework for ${studentName}` },
          message: {
            ar: `${title}${dueDate ? ' — راجع موعد التسليم من لوحة ولي الأمر.' : ''}`,
            en: title,
          },
          data: {
            actionUrl: '/guardian/dashboard',
            metadata: { taskId: String(task._id), studentId: String(studentId) },
          },
          priority: 'normal',
        }),
      ]);

      if (Boolean(mongoose.connection?.db)) {
        try {
          const { publishAutomatedConversationCard } = require('../services/chatService');
          publishAutomatedConversationCard({
            teacherDoc: teacher,
            studentId,
            senderUserId: req.user.id,
            senderName: teacher?.personalInfo?.fullName || req.user.name || 'المعلم',
            kind: 'homework_card',
            clientId: `hw_card_${String(task._id)}`,
            activityCard: {
              cardType: 'homework_card',
              taskId: task._id,
              title: String(title || '').slice(0, 220),
              nextHomework: String(cleanDescription || title || '').slice(0, 500),
              dueDate: parsedDueDate || null,
            },
          }).catch(() => {});
        } catch {
          // Non-blocking messenger card side-effect
        }
      }

      return res.status(201).json({ success: true, task: serializeTaskForResponse(task) });
    }

    if (!mongoose.Types.ObjectId.isValid(String(circleId))) {
      return res.status(400).json({ error: 'معرّف الحلقة غير صالح' });
    }
    const circle = await GroupCircle.findOne({
      _id: circleId,
      teacher: teacher._id,
      status: { $in: ['active', 'full'] },
    }).select('_id name students').lean();

    if (!circle) {
      return res.status(403).json({ error: 'لا يمكنك إسناد واجب لحلقة غير مسندة إليك' });
    }

    let targetStudentIds = (circle.students || []).map(String).filter(Boolean);
    if (sessionId) {
      if (!mongoose.Types.ObjectId.isValid(String(sessionId))) {
        return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
      }
      const ownedGroupSession = await Session.findOne({
        _id: sessionId,
        teacher: teacher._id,
        circle: circle._id,
        type: 'group_circle',
      }).select('status attendance').lean();
      if (!ownedGroupSession) {
        return res.status(403).json({ error: 'الحصة المحددة لا تخص هذه الحلقة' });
      }
      if (ownedGroupSession.status === 'completed') {
        const attendedIds = (ownedGroupSession.attendance || [])
          .filter((entry) => entry.student && entry.status === 'attended')
          .map((entry) => String(entry.student));
        if (attendedIds.length) {
          targetStudentIds = attendedIds;
        }
      }
    }

    targetStudentIds = [...new Set(targetStudentIds)];
    if (!targetStudentIds.length) {
      return res.status(400).json({ error: 'لا يوجد طلاب نشطون في هذه الحلقة لإسناد الواجب إليهم' });
    }

    const createdTasks = [];
    for (const sid of targetStudentIds) {
      const created = await TeacherTask.create({
        teacher: teacher._id,
        student: sid,
        session: sessionId || undefined,
        circle: circle._id,
        type,
        title,
        description: cleanDescription,
        dueDate: parsedDueDate,
      });
      createdTasks.push(created);
    }

    const canQueryUsers = Boolean(mongoose.connection?.db) || User.find !== mongoose.Model.find;
    const studentUsers = canQueryUsers
      ? await User.find({ _id: { $in: targetStudentIds } }).select('name').lean().catch(() => [])
      : [];
    const studentNameById = new Map((studentUsers || []).map((u) => [String(u._id), u.name || 'الطالب']));

    await Promise.allSettled(
      createdTasks.flatMap((task) => {
        const sid = String(task.student);
        const studentName = studentNameById.get(sid) || 'الطالب';
        return [
          notifyUser(sid, {
            type: 'homework-assigned',
            title: { ar: `واجب جديد — ${circle.name}`, en: 'New homework from your tutor' },
            message: { ar: title, en: title },
            data: {
              actionUrl: '/student/dashboard?tab=homework',
              metadata: { taskId: String(task._id), circleId: String(circle._id) },
            },
            priority: 'normal',
          }),
          notifyGuardiansForStudent(sid, {
            type: 'homework-assigned',
            title: { ar: `واجب جديد لـ ${studentName}`, en: `New homework for ${studentName}` },
            message: {
              ar: `${title}${dueDate ? ' — راجع موعد التسليم من لوحة ولي الأمر.' : ''}`,
              en: title,
            },
            data: {
              actionUrl: '/guardian/dashboard',
              metadata: { taskId: String(task._id), studentId: sid },
            },
            priority: 'normal',
          }),
        ];
      })
    );

    if (Boolean(mongoose.connection?.db)) {
      try {
        const { publishAutomatedConversationCard } = require('../services/chatService');
        publishAutomatedConversationCard({
          teacherDoc: teacher,
          circleDoc: circle,
          senderUserId: req.user.id,
          senderName: teacher?.personalInfo?.fullName || req.user.name || 'المعلم',
          kind: 'homework_card',
          clientId: `hw_circle_${String(circle._id)}_${String(createdTasks[0]?._id || Date.now())}`,
          activityCard: {
            cardType: 'homework_card',
            taskId: createdTasks[0]?._id || null,
            title: String(title || '').slice(0, 220),
            nextHomework: String(cleanDescription || title || '').slice(0, 500),
            dueDate: parsedDueDate || null,
          },
        }).catch(() => {});
      } catch {
        // Non-blocking messenger card side-effect
      }
    }

    const safeTasks = createdTasks.map(serializeTaskForResponse);
    return res.status(201).json({
      success: true,
      count: safeTasks.length,
      tasks: safeTasks,
      task: safeTasks[0] || null,
    });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.patch('/tasks/:id', protect, authorize('teacher'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'معرّف الواجب غير صالح' });
    }
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const task = await TeacherTask.findOne({
      _id: req.params.id,
      teacher: teacher._id,
    }).select('+teacherFeedbackAudio');
    if (!task) return res.status(404).json({ error: 'Task not found' });

    const action = req.body.action || (req.body.status === 'done' ? 'approve' : null);
    const teacherFeedback = String(req.body.teacherFeedback || '').trim().slice(0, 1500);

    if (action === 'approve') {
      if (task.status !== 'submitted' && task.status !== 'done') {
        return res.status(409).json({
          error: 'لا يمكن اعتماد واجب لم يرسله الطالب بعد',
          code: 'TASK_NOT_SUBMITTED',
        });
      }
      task.status = 'done';
      task.teacherFeedback = teacherFeedback;
      task.reviewedAt = new Date();
    } else if (action === 'request-revision') {
      if (task.status !== 'submitted') {
        return res.status(409).json({
          error: 'لا يمكن طلب إعادة واجب غير مُسلّم',
          code: 'TASK_NOT_SUBMITTED',
        });
      }

      if (task.submissionFile) {
        await deleteStoredReference({
          reference: task.submissionFile,
          purpose: 'homework',
          owner: task.student,
          localRoot: HOMEWORK_UPLOAD_ROOT,
        });
      }

      task.submissionFile = '';
      task.status = 'pending';
      task.teacherFeedback = teacherFeedback || 'يرجى إعادة التسجيل بعد مراجعة ملاحظات المعلم.';
      task.reviewedAt = new Date();
    } else {
      return res.status(400).json({ error: 'action يجب أن يكون approve أو request-revision' });
    }

    const feedbackAudio = req.body?.feedbackAudio && typeof req.body.feedbackAudio === 'object'
      ? req.body.feedbackAudio
      : null;
    if (feedbackAudio) {
      const reference = String(feedbackAudio.url || feedbackAudio.pathname || '').trim();
      const driver = objectStorage.getDriver();
      const validRef = Boolean(reference)
        && objectStorage.referenceMatches(reference, 'teacher-feedback-audio', req.user.id)
        && ((driver !== 'vercel-blob' && driver !== 's3')
          || objectStorage.isOwnedObjectReference(reference, 'teacher-feedback-audio', req.user.id));

      if (!validRef) {
        return res.status(400).json({
          error: 'مرجع التعليق الصوتي غير صالح أو لا يخص هذا المعلم',
          code: 'INVALID_TEACHER_FEEDBACK_AUDIO',
        });
      }

      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(
        reference,
        feedbackAudio.contentType || 'audio/webm',
        10 * 1024 * 1024
      );
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error, code: magicVerify.code });
      }

      if (task.teacherFeedbackAudio && task.teacherFeedbackAudio !== reference) {
        await deleteStoredReference({
          reference: task.teacherFeedbackAudio,
          purpose: 'teacher-feedback-audio',
          owner: req.user.id,
          localRoot: TEACHER_FEEDBACK_UPLOAD_ROOT,
        }).catch(() => {});
      }

      task.teacherFeedbackAudio = reference;
      task.hasTeacherFeedbackAudio = true;
      task.teacherFeedbackDuration = Math.min(300, Math.max(0, Math.round(Number(feedbackAudio.durationSeconds) || 0)));
    }

    await task.save();

    notifyUser(task.student, {
      type: 'homework-assigned',
      title: {
        ar: action === 'approve' ? 'تم اعتماد واجبك' : 'مطلوب إعادة الواجب',
        en: action === 'approve' ? 'Homework approved' : 'Homework revision requested',
      },
      message: {
        ar: task.teacherFeedback || (task.hasTeacherFeedbackAudio
          ? (action === 'approve' ? 'تم اعتماد الواجب وأرفق المعلم تعليقاً صوتياً.' : 'راجع التعليق الصوتي من المعلم وأعد التسليم.')
          : (action === 'approve' ? 'أحسنت، تم اعتماد الواجب.' : 'راجع ملاحظات المعلم وأعد التسليم.')),
        en: action === 'approve' ? 'Your homework was approved.' : 'Please review the tutor feedback and resubmit.',
      },
      data: {
        actionUrl: '/student/dashboard?tab=homework',
        metadata: { taskId: String(task._id), hasAudioFeedback: Boolean(task.hasTeacherFeedbackAudio) },
      },
      priority: 'normal',
    }).catch(() => {});

    try {
      const studentQuery = User.findById(task.student);
      const studentSelected = studentQuery && typeof studentQuery.select === 'function'
        ? studentQuery.select('name')
        : studentQuery;
      const studentUser = await Promise.resolve(
        studentSelected && typeof studentSelected.lean === 'function' ? studentSelected.lean() : studentSelected
      ).catch(() => null);
      const studentNameAr = String(studentUser?.name || '').trim() || 'الطالب';
      const studentNameEn = String(studentUser?.name || '').trim() || 'your child';
      const hasAudio = Boolean(task.hasTeacherFeedbackAudio);
      const baseText = String(task.teacherFeedback || '').trim();
      const messageAr = hasAudio
        ? (baseText
          ? `${baseText} — أرفق المعلم تعليقاً صوتياً.`
          : (action === 'approve'
            ? 'تم اعتماد الواجب وأرفق المعلم تعليقاً صوتياً.'
            : 'أرفق المعلم تعليقاً صوتياً وملاحظات لإعادة الواجب من لوحة ولي الأمر.'))
        : (baseText || (action === 'approve' ? 'تم اعتماد الواجب.' : 'راجع ملاحظات المعلم من لوحة ولي الأمر.'));
      const messageEn = hasAudio
        ? (baseText
          ? `${baseText} — includes tutor voice feedback.`
          : (action === 'approve'
            ? 'Homework approved with voice feedback from the tutor.'
            : 'Tutor left voice feedback for homework revision in the family dashboard.'))
        : (baseText || (action === 'approve' ? 'Homework approved.' : 'Homework revision requested.'));
      const studentIdStr = String(task.student);
      await notifyGuardiansForStudent(task.student, {
        type: 'homework-assigned',
        title: {
          ar: action === 'approve'
            ? `تم اعتماد واجب ${studentNameAr}`
            : `مطلوب إعادة واجب ${studentNameAr}`,
          en: action === 'approve'
            ? `Homework approved for ${studentNameEn}`
            : `Homework revision requested for ${studentNameEn}`,
        },
        message: {
          ar: messageAr,
          en: messageEn,
        },
        data: {
          actionUrl: `/guardian/dashboard?child=${encodeURIComponent(studentIdStr)}&tab=homework`,
          metadata: {
            taskId: String(task._id),
            studentId: studentIdStr,
            hasAudioFeedback: hasAudio,
          },
        },
        priority: 'normal',
      }).catch(() => {});
    } catch {
      // non-blocking
    }

    return res.json({ success: true, task: serializeTaskForResponse(task) });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.get('/stats', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const totalSessions = await Session.countDocuments({ teacher: teacher._id });
    const completedSessions = await Session.countDocuments({ 
      teacher: teacher._id, 
      status: 'completed' 
    });

    const [balances, portfolioAgg] = await Promise.all([
      (mongoose.connection.readyState === 1 || TeacherLedger.find !== mongoose.Model.find)
        ? calculateTeacherBalance(teacher._id).catch(() => null)
        : Promise.resolve(null),
      (mongoose.connection.readyState === 1 && TeacherPortfolioItem.aggregate)
        ? TeacherPortfolioItem.aggregate([
            { $match: { teacher: teacher._id } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
          ]).catch(() => [])
        : Promise.resolve([]),
    ]);

    const portfolioCounts = { approved: 0, pending: 0, rejected: 0 };
    for (const row of portfolioAgg || []) {
      if (row?._id && Object.prototype.hasOwnProperty.call(portfolioCounts, row._id)) {
        portfolioCounts[row._id] = Number(row.count || 0);
      }
    }
    teacherValue.portfolioCounts = portfolioCounts;

    const totalHours = Math.round(teacher.stats.totalHours);
    const totalEarnings = balances
      ? balances.EGP.totalEarned
      : (teacher.earnings.totalEarned + teacher.earnings.withdrawnEarnings);
    const pendingEarnings = balances
      ? balances.EGP.pending
      : teacher.earnings.pendingEarnings;

    res.json({
      totalStudents: teacher.stats.totalStudents,
      totalSessions: completedSessions,
      totalHours,
      pendingEarnings,
      availableEarnings: balances ? balances.EGP.available : teacher.earnings.totalEarned,
      totalEarnings,
      averageRating: Number(teacher.rating?.count || 0) > 0 ? Number(teacher.rating?.average || 0) : 0,
      sessionRate: Number(teacher.hourlyRate || SESSION_RATE),
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/circles', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });
    const GroupCircle = require('../models/GroupCircle');
    const { getPlan } = require('../config/subscriptionPlans');
    const circles = await GroupCircle.find({ teacher: teacher._id, status: { $ne: 'completed' } })
      .populate('students', 'name avatar')
      .sort({ createdAt: -1 })
      .lean();
    const enriched = circles.map((circle) => {
      const plan = circle.subscriptionPlanKey ? getPlan(circle.subscriptionPlanKey) : null;
      return {
        ...circle,
        currentCount: Array.isArray(circle.students) ? circle.students.length : 0,
        durationMinMinutes: Number(plan?.durationMinMinutes || 30),
        durationMaxMinutes: Number(plan?.durationMaxMinutes || 60),
      };
    });
    return res.json({ circles: enriched });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/students', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const sessions = await Session.find({ 
      teacher: teacher._id, 
      status: 'completed' 
    }).populate('student', 'name avatar');

    const studentMap = {};
    sessions.forEach(session => {
      if (!session.student?._id) return;
      const studentId = session.student._id.toString();
      if (!studentMap[studentId]) {
        studentMap[studentId] = {
          _id: session.student._id,
          name: session.student.name,
          avatar: session.student.avatar,
          sessionCount: 0
        };
      }
      studentMap[studentId].sessionCount++;
    });

    const students = Object.values(studentMap);
    res.json({ students });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/analytics', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const now = new Date();
    const sixMonthsAgo = new Date(now);
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
    const weekStart = new Date(now); weekStart.setDate(now.getDate() - 7);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const sevenDaysAhead = new Date(now.getTime() + (7 * 24 * 60 * 60 * 1000));

    const [allSessions, tasks, ledgerEntries, balances, portfolioItems] = await Promise.all([
      Session.find({ teacher: teacher._id })
        .sort({ scheduledAt: -1 })
        .limit(2000)
        .select('student attendance.student type status scheduledAt updatedAt duration')
        .lean(),
      TeacherTask.find({ teacher: teacher._id }).sort({ createdAt: -1 }).limit(1000).select('status').lean(),
      TeacherLedger.find({
        teacher: teacher._id,
        type: 'session_earning',
        status: 'completed',
        createdAt: { $gte: sixMonthsAgo },
      }).sort({ createdAt: -1 }).limit(2000).select('amount currency createdAt').lean(),
      calculateTeacherBalance(teacher._id),
      (mongoose.connection.readyState === 1 && typeof TeacherPortfolioItem.find === 'function')
        ? TeacherPortfolioItem.find({ teacher: teacher._id })
            .select('_id type title surah status playsCount likesCount isPinned')
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const recentCompleted = allSessions.filter((session) => (
      session.status === 'completed'
      && new Date(session.updatedAt || session.scheduledAt) >= sixMonthsAgo
    ));

    const monthly = {};
    for (const session of recentCompleted) {
      const date = new Date(session.updatedAt || session.scheduledAt);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      monthly[key] = (monthly[key] || 0) + 1;
    }

    const earnings = { daily: 0, weekly: 0, monthly: 0 };
    const earningsUsd = { daily: 0, weekly: 0, monthly: 0 };
    const monthlyRevEgp = {};
    const monthlyRevUsd = {};
    for (const entry of ledgerEntries) {
      const cur = String(entry.currency || 'EGP').toUpperCase();
      const date = new Date(entry.createdAt);
      const mKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const amount = Number(entry.amount) || 0;
      if (cur === 'USD') {
        monthlyRevUsd[mKey] = Math.round(((monthlyRevUsd[mKey] || 0) + amount) * 100) / 100;
        if (date >= dayStart) earningsUsd.daily += amount;
        if (date >= weekStart) earningsUsd.weekly += amount;
        if (date >= monthStart) earningsUsd.monthly += amount;
      } else {
        monthlyRevEgp[mKey] = Math.round(((monthlyRevEgp[mKey] || 0) + amount) * 100) / 100;
        if (date >= dayStart) earnings.daily += amount;
        if (date >= weekStart) earnings.weekly += amount;
        if (date >= monthStart) earnings.monthly += amount;
      }
    }

    const completedTrials = allSessions.filter((session) => (
      session.type === 'trial' && session.status === 'completed' && session.student
    ));
    const trialStudentIds = new Set(completedTrials.map((session) => String(session.student)));
    const continuingStudentIds = new Set();
    for (const session of allSessions) {
      if (!['accepted', 'completed'].includes(session.status)) continue;
      if (session.type === 'regular' && session.student) {
        continuingStudentIds.add(String(session.student));
      } else if (session.type === 'group_circle') {
        for (const entry of session.attendance || []) {
          if (entry?.student) continuingStudentIds.add(String(entry.student));
        }
      }
    }
    const convertedCount = [...trialStudentIds].filter((id) => continuingStudentIds.has(id)).length;
    const trialConversionRate = trialStudentIds.size
      ? Math.round((convertedCount / trialStudentIds.size) * 100)
      : 0;

    const completedTasks = tasks.filter((task) => task.status === 'done').length;
    const homeworkCompletionRate = tasks.length
      ? Math.round((completedTasks / tasks.length) * 100)
      : 0;

    const upcomingSevenDays = allSessions.filter((session) => {
      if (session.status !== 'accepted') return false;
      const scheduledAt = new Date(session.scheduledAt);
      return scheduledAt >= now && scheduledAt <= sevenDaysAhead;
    }).length;

    const approvedPortfolio = (portfolioItems || []).filter((it) => it.status === 'approved');
    const pendingPortfolioCount = (portfolioItems || []).filter((it) => it.status === 'pending').length;
    const topPortfolioItems = [...approvedPortfolio]
      .sort((a, b) => (Number(b.playsCount || 0) + Number(b.likesCount || 0) * 3) - (Number(a.playsCount || 0) + Number(a.likesCount || 0) * 3))
      .slice(0, 5)
      .map((it) => ({
        _id: String(it._id),
        type: it.type,
        title: it.title,
        surah: it.surah || '',
        playsCount: Number(it.playsCount || 0),
        likesCount: Number(it.likesCount || 0),
        isPinned: Boolean(it.isPinned),
      }));

    return res.json({
      monthlySessions: Object.entries(monthly)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, count]) => ({ month, count })),
      totalCompleted: recentCompleted.length,
      lifetimeCompleted: allSessions.filter((session) => session.status === 'completed').length,
      averageRating: Number(teacher.rating?.count || 0) > 0 ? Number(teacher.rating?.average || 0) : 0,
      totalStudents: continuingStudentIds.size,
      trialConversion: {
        completedTrials: trialStudentIds.size,
        converted: convertedCount,
        rate: trialConversionRate,
      },
      homework: {
        total: tasks.length,
        completed: completedTasks,
        completionRate: homeworkCompletionRate,
      },
      upcomingSevenDays,
      earnings: {
        ...earnings,
        available: balances?.EGP?.available || 0,
        pendingPayouts: balances?.EGP?.pending || 0,
      },
      earningsByCurrency: {
        EGP: {
          daily: Math.round(earnings.daily * 100) / 100,
          weekly: Math.round(earnings.weekly * 100) / 100,
          monthly: Math.round(earnings.monthly * 100) / 100,
          available: balances?.EGP?.available || 0,
          pendingPayouts: balances?.EGP?.pending || 0,
        },
        USD: {
          daily: Math.round(earningsUsd.daily * 100) / 100,
          weekly: Math.round(earningsUsd.weekly * 100) / 100,
          monthly: Math.round(earningsUsd.monthly * 100) / 100,
          available: balances?.USD?.available || 0,
          pendingPayouts: balances?.USD?.pending || 0,
        },
      },
      monthlyRevenueByCurrency: {
        EGP: Object.entries(monthlyRevEgp)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, amount]) => ({ month, amount })),
        USD: Object.entries(monthlyRevUsd)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, amount]) => ({ month, amount })),
      },
      portfolioInsights: {
        slug: String(teacher.slug || ''),
        viewsCount: Number(teacher.portfolioStats?.viewsCount || 0),
        totalPlays: Number(teacher.portfolioStats?.totalPlays || 0),
        totalLikes: Number(teacher.portfolioStats?.totalLikes || 0),
        referralTrialsCount: Number(teacher.portfolioStats?.referralTrialsCount || 0),
        publishedCount: approvedPortfolio.length,
        pendingCount: pendingPortfolioCount,
        topItems: topPortfolioItems,
      },
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

function serializeLegacyWithdrawal(entry) {
  const details = entry?.payoutDetails || {};
  const accountInfo = details.phone || details.ipaAddress || details.bankAccountNumber || details.paypalEmail || '';
  return {
    _id: entry._id,
    teacher: entry.teacher,
    amount: entry.amount,
    currency: entry.currency || 'EGP',
    method: entry.payoutMethod === 'bank_transfer' ? 'bank' : (entry.payoutMethod || 'vodafone_cash'),
    payoutMethod: entry.payoutMethod,
    payoutDetails: details,
    accountInfo,
    status: entry.status === 'completed' ? 'approved' : entry.status,
    ledgerStatus: entry.status,
    adminNote: entry.notes || '',
    referenceNumber: entry.referenceNumber || '',
    payoutIdempotencyKey: entry.payoutIdempotencyKey || null,
    createdAt: entry.createdAt,
    processedAt: entry.processedAt,
  };
}

router.get('/withdrawals', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const balances = await calculateTeacherBalance(teacher._id);
    const ledgerEntries = await TeacherLedger.find({ teacher: teacher._id, type: 'payout' })
      .sort({ createdAt: -1 })
      .limit(100);
    const withdrawals = (Array.isArray(ledgerEntries) ? ledgerEntries : []).map(serializeLegacyWithdrawal);
    res.json({
      withdrawals,
      available: balances?.EGP?.available || 0,
      balances,
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/withdrawals', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const {
      amount,
      currency = 'EGP',
      method,
      payoutMethod: rawPayoutMethod,
      accountInfo,
      payoutDetails: rawPayoutDetails,
      notes,
    } = req.body || {};
    const idempotencyKey = resolvePayoutIdempotencyKey({
      headers: req.headers,
      body: req.body,
    });

    const cleanAccount = String(accountInfo || '').trim();
    const mappedMethod = rawPayoutMethod || (method === 'bank' ? 'bank_transfer' : (method || 'vodafone_cash'));
    const resolvedDetails = rawPayoutDetails && typeof rawPayoutDetails === 'object'
      ? rawPayoutDetails
      : mappedMethod === 'bank_transfer'
        ? { bankName: String(req.body?.bankName || 'Bank Transfer').trim(), bankAccountNumber: cleanAccount }
        : mappedMethod === 'instapay'
          ? { ipaAddress: cleanAccount, phone: cleanAccount }
          : mappedMethod === 'paypal'
            ? { paypalEmail: cleanAccount }
            : { phone: cleanAccount };

    const transaction = await requestTeacherPayout({
      teacherId: teacher._id,
      amount,
      currency,
      payoutMethod: mappedMethod,
      payoutDetails: resolvedDetails,
      notes,
      idempotencyKey,
    });
    const idempotentReplay = Boolean(transaction?.$locals?.idempotentReplay);

    if (!idempotentReplay) {
      notifyAdmins({
        type: 'system',
        title: { ar: 'طلب سحب أرباح جديد', en: 'New withdrawal request' },
        message: {
          ar: `طلب معلم سحب ${transaction.amount} ${transaction.currency} ويحتاج مراجعة الإدارة.`,
          en: `A tutor requested a withdrawal of ${transaction.amount} ${transaction.currency} and it needs admin review.`,
        },
        data: {
          actionUrl: '/admin?tab=withdrawals',
          metadata: { withdrawalId: String(transaction._id), amount: transaction.amount },
        },
        priority: 'high',
      }).catch((error) => {
        console.warn('Admin withdrawal notification failed:', error.message);
      });
    }

    res.status(201).json({
      success: true,
      idempotentReplay,
      withdrawal: serializeLegacyWithdrawal(transaction),
      transaction,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  } catch (error) {
    const status = error?.status || 400;
    res.status(status).json({
      error: error?.publicMessage || safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

const VALID_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function timeToMinutes(value) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))) return null;
  const [hours, minutes] = String(value).split(':').map(Number);
  return (hours * 60) + minutes;
}

function normalizeAvailabilityDays(availability) {
  const normalized = [];

  for (const day of availability || []) {
    if (!VALID_DAYS.includes(day?.day)) continue;

    const slots = [];
    for (const slot of day.slots || []) {
      const start = timeToMinutes(slot?.startTime);
      const end = timeToMinutes(slot?.endTime);
      if (start == null || end == null || start >= end) {
        const error = new Error('كل فترة متاحة يجب أن تحتوي وقت بداية ونهاية صحيحين وأن تكون النهاية بعد البداية');
        error.code = 'INVALID_AVAILABILITY_SLOT';
        throw error;
      }
      slots.push({
        startTime: slot.startTime,
        endTime: slot.endTime,
        isBooked: false,
        start,
        end,
      });
    }

    slots.sort((a, b) => a.start - b.start);
    for (let index = 1; index < slots.length; index += 1) {
      if (slots[index].start < slots[index - 1].end) {
        const error = new Error('لا يمكن حفظ فترات متداخلة في اليوم نفسه');
        error.code = 'OVERLAPPING_AVAILABILITY_SLOTS';
        throw error;
      }
    }

    if (slots.length) {
      normalized.push({
        day: day.day,
        slots: slots.map(({ startTime, endTime, isBooked }) => ({ startTime, endTime, isBooked })),
      });
    }
  }

  return normalized;
}

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function normalizeAvailabilityOverrides(rawOverrides) {
  if (!Array.isArray(rawOverrides)) return [];
  const byDate = new Map();

  for (const item of rawOverrides.slice(0, 60)) {
    const dateKey = String(item?.date || '').trim();
    if (!DATE_KEY_REGEX.test(dateKey)) {
      const error = new Error('تاريخ الاستثناء يجب أن يكون بصيغة YYYY-MM-DD');
      error.code = 'INVALID_OVERRIDE_DATE';
      throw error;
    }

    const unavailable = item?.unavailable !== false && (!Array.isArray(item?.slots) || item.slots.length === 0);
    const note = String(item?.note || '').trim().slice(0, 160);
    const slots = [];

    if (!unavailable) {
      for (const slot of item.slots || []) {
        const start = timeToMinutes(slot?.startTime);
        const end = timeToMinutes(slot?.endTime);
        if (start == null || end == null || start >= end) {
          const error = new Error('فترات الاستثناء المخصصة يجب أن تحتوي وقت بداية ونهاية صحيحين');
          error.code = 'INVALID_AVAILABILITY_SLOT';
          throw error;
        }
        slots.push({ startTime: slot.startTime, endTime: slot.endTime, start, end });
      }
      slots.sort((a, b) => a.start - b.start);
      for (let i = 1; i < slots.length; i += 1) {
        if (slots[i].start < slots[i - 1].end) {
          const error = new Error('لا يمكن حفظ فترات متداخلة في تاريخ الاستثناء نفسه');
          error.code = 'OVERLAPPING_AVAILABILITY_SLOTS';
          throw error;
        }
      }
    }

    byDate.set(dateKey, {
      date: dateKey,
      unavailable,
      note,
      slots: slots.map(({ startTime, endTime }) => ({ startTime, endTime })),
    });
  }

  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function findVacationSessionConflicts(teacher) {
  const rules = normalizeAvailabilityRules(teacher?.availabilityRules);
  if (!rules.vacationMode.enabled) return [];
  if (!mongoose.connection?.db && Session.find === mongoose.Model.find) return [];
  try {
    const teacherTz = safeTimeZone(teacher?.availabilityTimezone);
    const q = Session.find({
      teacher: teacher._id,
      status: { $in: ['pending', 'accepted'] },
      scheduledAt: { $gte: new Date() },
    });
    const populated = q && typeof q.populate === 'function' ? q.populate('student', 'name') : q;
    const selected = populated && typeof populated.select === 'function'
      ? populated.select('_id student type status scheduledAt duration timezone')
      : populated;
    const sorted = selected && typeof selected.sort === 'function' ? selected.sort({ scheduledAt: 1 }) : selected;
    const rows = await sorted;
    if (!Array.isArray(rows)) return [];
    const conflicts = [];
    for (const s of rows) {
      if (!s?.scheduledAt) continue;
      const dateStr = localDateString(zonedParts(new Date(s.scheduledAt), teacherTz));
      if (isDateInVacation(dateStr, rules.vacationMode)) {
        conflicts.push({
          _id: String(s._id),
          studentName: String(s.student?.name || ''),
          type: s.type || 'regular',
          status: s.status || 'accepted',
          scheduledAt: s.scheduledAt,
          duration: Number(s.duration || 60),
          localDate: dateStr,
        });
      }
    }
    return conflicts;
  } catch {
    return [];
  }
}

router.get('/availability', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id })
      .select('availability availabilityTimezone availabilityRules availabilityOverrides');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });
    const vacationConflicts = await findVacationSessionConflicts(teacher);
    res.json({
      availability: teacher.availability || [],
      timezone: safeTimeZone(teacher.availabilityTimezone),
      rules: normalizeAvailabilityRules(teacher.availabilityRules),
      overrides: Array.isArray(teacher.availabilityOverrides) ? teacher.availabilityOverrides : [],
      vacationConflicts,
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.put('/availability', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const { availability, timezone, rules, overrides } = req.body || {};
    if (!Array.isArray(availability)) {
      return res.status(400).json({ error: 'availability must be an array' });
    }

    const cleaned = normalizeAvailabilityDays(availability);
    const normalizedTimezone = safeTimeZone(timezone || teacher.availabilityTimezone);

    teacher.availability = cleaned;
    teacher.availabilityTimezone = normalizedTimezone;

    if (rules !== undefined) {
      const normalizedRules = normalizeAvailabilityRules(rules);
      if (
        normalizedRules.vacationMode.enabled
        && normalizedRules.vacationMode.from
        && normalizedRules.vacationMode.to
        && normalizedRules.vacationMode.to < normalizedRules.vacationMode.from
      ) {
        return res.status(400).json({ error: 'تاريخ نهاية الإجازة يجب أن يكون بعد تاريخ البداية' });
      }
      teacher.availabilityRules = normalizedRules;
    }

    if (overrides !== undefined) {
      teacher.availabilityOverrides = normalizeAvailabilityOverrides(overrides);
    }

    await teacher.save();
    const vacationConflicts = await findVacationSessionConflicts(teacher);
    res.json({
      success: true,
      availability: teacher.availability,
      timezone: teacher.availabilityTimezone,
      rules: normalizeAvailabilityRules(teacher.availabilityRules),
      overrides: Array.isArray(teacher.availabilityOverrides) ? teacher.availabilityOverrides : [],
      vacationConflicts,
    });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.get('/reviews', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const Review = require('../models/Review');
    const [rawReviews, allReviewStatsRows] = await Promise.all([
      Review.find({ teacher: teacher._id, isApproved: true })
        .populate('student', 'name avatar')
        .sort({ createdAt: -1 })
        .limit(50),
      // Complete projection over ALL approved reviews for this teacher (the
      // list above is only the latest 50). Rating/category aggregates must
      // never be derived from the paged list alone.
      Review.find({ teacher: teacher._id, isApproved: true })
        .select('rating categories')
        .lean(),
    ]);
    const stats = aggregateTeacherReviewStats(allReviewStatsRows);

    // Respect the student's anonymity choice: the reviewed teacher must never
    // learn the identity or the exact session behind an anonymous review.
    const reviews = rawReviews.map((review) => {
      const obj = typeof review?.toObject === 'function' ? review.toObject() : { ...review };

      if (obj.isAnonymous) {
        delete obj.session;
        obj.student = { name: 'طالب مجهول', avatar: '' };
      } else if (obj.student && typeof obj.student === 'object') {
        obj.student = { name: obj.student.name || '', avatar: obj.student.avatar || '' };
      }
      return obj;
    });

    res.json({
      reviews,
      averageRating: stats.averageRating,
      totalReviews: stats.totalReviews,
      ratingBreakdown: stats.ratingBreakdown,
      categoryAverages: stats.categoryAverages,
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/reviews/:reviewId/reply', protect, authorize('teacher'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.reviewId)) {
      return res.status(400).json({ error: 'Invalid review id' });
    }
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const replyText = String(req.body?.text || '').trim();
    if (!replyText || replyText.length > 500) {
      return res.status(400).json({
        error: 'يجب كتابة رد بين 1 و 500 حرف',
        code: 'INVALID_REVIEW_REPLY',
      });
    }

    const Review = require('../models/Review');
    const review = await Review.findOne({
      _id: req.params.reviewId,
      teacher: teacher._id,
      isApproved: true,
    }).populate('student', 'name avatar');

    if (!review) {
      return res.status(404).json({ error: 'التقييم غير موجود' });
    }

    review.teacherReply = {
      text: replyText,
      repliedAt: new Date(),
    };
    await review.save();

    const presented = typeof review.toObject === 'function' ? review.toObject() : { ...review };
    if (presented.isAnonymous) {
      delete presented.session;
      presented.student = { name: 'طالب مجهول', avatar: '' };
    } else if (presented.student && typeof presented.student === 'object') {
      presented.student = { name: presented.student.name || '', avatar: presented.student.avatar || '' };
    }

    return res.json({ success: true, review: presented });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

// Wave 10B: Reusable Teacher Tajweed & Feedback Snippet Library (teacher-private)
const ALLOWED_SNIPPET_CATEGORIES = new Set(['tajweed', 'memorization', 'encouragement', 'revision', 'general']);
const MAX_FEEDBACK_SNIPPETS = 30;

router.get('/feedback-snippets', protect, authorize('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('+feedbackSnippets');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });
    const snippets = Array.isArray(teacher.feedbackSnippets) ? teacher.feedbackSnippets : [];
    return res.json({ snippets });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/feedback-snippets', protect, authorize('teacher'), async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim().slice(0, 80);
    const text = String(req.body?.text || '').trim().slice(0, 600);
    const rawCat = String(req.body?.category || 'tajweed').trim().toLowerCase();
    const category = ALLOWED_SNIPPET_CATEGORIES.has(rawCat) ? rawCat : 'tajweed';

    if (!title || !text) {
      return res.status(400).json({
        error: 'يرجى إدخال عنوان ونص الملاحظة',
        code: 'INVALID_SNIPPET',
      });
    }

    const teacher = await Teacher.findOne({ user: req.user.id }).select('+feedbackSnippets');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const current = Array.isArray(teacher.feedbackSnippets) ? teacher.feedbackSnippets : [];
    if (current.length >= MAX_FEEDBACK_SNIPPETS) {
      return res.status(409).json({
        error: `الحد الأقصى لمكتبة الملاحظات هو ${MAX_FEEDBACK_SNIPPETS} ملاحظة`,
        code: 'SNIPPET_LIMIT_REACHED',
      });
    }

    current.push({ title, category, text, createdAt: new Date() });
    teacher.feedbackSnippets = current;
    await teacher.save();

    const created = teacher.feedbackSnippets[teacher.feedbackSnippets.length - 1];
    return res.status(201).json({
      success: true,
      snippet: created,
      snippets: teacher.feedbackSnippets,
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/feedback-snippets/:snippetId', protect, authorize('teacher'), async (req, res) => {
  try {
    const snippetId = String(req.params.snippetId || '').trim();
    if (!mongoose.Types.ObjectId.isValid(snippetId)) {
      return res.status(400).json({ error: 'معرّف الملاحظة غير صالح' });
    }
    const teacher = await Teacher.findOne({ user: req.user.id }).select('+feedbackSnippets');
    if (!teacher) return res.status(404).json({ error: 'Teacher profile not found' });

    const before = Array.isArray(teacher.feedbackSnippets) ? teacher.feedbackSnippets : [];
    const next = before.filter((item) => String(item._id) !== snippetId);
    if (next.length === before.length) {
      return res.status(404).json({ error: 'الملاحظة غير موجودة' });
    }

    teacher.feedbackSnippets = next;
    await teacher.save();
    return res.json({ success: true, snippets: teacher.feedbackSnippets });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

module.exports = router;
