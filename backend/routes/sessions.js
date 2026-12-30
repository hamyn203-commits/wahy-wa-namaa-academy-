const { safeErrorMessage } = require('../utils/safeError');
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Session = require('../models/Session');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const TeacherTask = require('../models/TeacherTask');
const StudentSubscription = require('../models/StudentSubscription');
const GroupCircle = require('../models/GroupCircle');
const TrialRequest = require('../models/TrialRequest');
const { protect, authorize } = require('../middleware/auth');
const meetingService = require('../services/meetingService');
const { meetingVisibleToRole, sessionParticipantWindow } = require('../services/sessionAccess');
const { calculateSessionEarning, ensureSessionEarning } = require('../services/teacherFinance');
const { settleSubscriptionUsageForSession } = require('../services/subscriptionUsage');
const {
  findStudentTeacherLock,
  isTeacherAllowedForLock,
  teacherLockedResponse,
} = require('../utils/studentTeacherLock');
const { getPlan } = require('../config/subscriptionPlans');
const {
  parseRequestedDateTime,
  teacherAvailabilityDecision,
  circleLocalDateKey,
  circleScheduleDecision,
  overlaps,
  conflictsWithGroupCircles,
  countSessionsOnLocalDate,
  normalizeAvailabilityRules,
  generateTeacherSlotStarts,
  suggestAlternativeSlots,
  safeTimeZone,
  zonedParts,
  localDateString,
} = require('../services/sessionScheduling');
const {
  notifyTeacherForSessionRequest,
  notifySessionAccepted,
  notifyGuardiansForStudent,
  notifyAdmins,
  notifyUser,
} = require('../utils/notify');

const { isMockMode } = require('../config/runtime');
const {
  assertGenderAndAgeCompatibility,
  minorHasActiveGuardian,
  MINOR_GUARDIAN_REQUIRED_RESPONSE,
} = require('../utils/safeguarding');
const { createScopedRateLimiter } = require('../middleware/userRateLimit');
const isDBConnected = () => mongoose.connection.readyState === 1;
const canWriteTrialRequest = () =>
  (isDBConnected() && Boolean(mongoose.connection?.db))
  || TrialRequest.create !== mongoose.Model.create
  || TrialRequest.updateOne !== mongoose.Model.updateOne;
const isValidObjectId = (id) => Boolean(id && mongoose.Types.ObjectId.isValid(String(id)));

const sessionReportLimiter = createScopedRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  scope: 'session-whatsapp-report',
  message: 'تم تجاوز الحد المسموح لإرسال تقارير الحصص مؤقتاً. يرجى المحاولة لاحقاً.',
});

const MAX_TRIAL_SESSIONS_PER_STUDENT = 3;
const TRIAL_CONSUMING_STATUSES = ['pending', 'accepted', 'completed'];
// Teacher-proposed reschedules must keep the student's early-excuse window
// (>= 6h before start preserves the subscription credit).
const MIN_RESCHEDULE_PROPOSAL_LEAD_MS = 12 * 60 * 60 * 1000;
const MIN_RESCHEDULED_ACCEPT_LEAD_MS = 6 * 60 * 60 * 1000;
const ONE_ON_ONE_NO_SHOW_GRACE_MS = 15 * 60 * 1000;
const inProcessStudentBookingLocks = new Map();

async function withInProcessStudentBookingLock(studentId, work) {
  const key = String(studentId || '');
  const previous = inProcessStudentBookingLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current, () => current);
  inProcessStudentBookingLocks.set(key, chained);
  await previous.catch(() => {});
  try {
    return await work();
  } finally {
    release();
    if (inProcessStudentBookingLocks.get(key) === chained) {
      inProcessStudentBookingLocks.delete(key);
    }
  }
}

async function loadTeacherActiveCirclesForScheduling(teacherId) {
  if (!teacherId) return [];
  if (!isDBConnected() && GroupCircle.find === mongoose.Model.find) return [];
  try {
    const query = GroupCircle.find({
      teacher: teacherId,
      status: { $in: ['active', 'full'] },
    });
    const selected = query && typeof query.select === 'function' ? query.select('_id name schedule timezone') : query;
    const resolved = selected && typeof selected.lean === 'function' ? selected.lean() : selected;
    const rows = await resolved;
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

const SLOT_ALREADY_BOOKED_CODE = 'SLOT_ALREADY_BOOKED';
const REGULAR_SESSION_ALREADY_ACTIVE_CODE = 'REGULAR_SESSION_ALREADY_ACTIVE';
const SLOT_ALREADY_BOOKED_MESSAGE = 'هذا الموعد محجوز بالفعل لدى المعلم — يرجى اختيار موعد آخر';

function mapRegularBookingSlotFailure(booking) {
  const duplicateSlot = booking.code === 'TEACHER_SLOT_CONFLICT' && booking.conflictKind === 'same_slot';
  return {
    status: booking.status,
    body: {
      error: duplicateSlot ? SLOT_ALREADY_BOOKED_MESSAGE : booking.error,
      code: duplicateSlot ? SLOT_ALREADY_BOOKED_CODE : booking.code,
      teacherTimezone: booking.teacherTimezone,
    },
  };
}

function mapRegularBookingDuplicateError(error) {
  if (error?.code !== 11000) return null;
  const keyPattern = error?.keyPattern && typeof error.keyPattern === 'object' ? error.keyPattern : {};
  const keyValue = error?.keyValue && typeof error.keyValue === 'object' ? error.keyValue : {};
  const message = String(error?.message || '');
  const slotConflict = (
    (keyPattern.teacher !== undefined && keyPattern.scheduledAt !== undefined)
    || (keyValue.teacher !== undefined && keyValue.scheduledAt !== undefined)
    || /teacher_1_scheduledAt_1|teacher.*scheduledAt/i.test(message)
  );
  if (slotConflict) {
    return {
      status: 409,
      body: {
        error: SLOT_ALREADY_BOOKED_MESSAGE,
        code: SLOT_ALREADY_BOOKED_CODE,
      },
    };
  }
  const activeRegularConflict = (
    (keyPattern.student !== undefined && keyPattern.teacher !== undefined && keyPattern.type !== undefined)
    || (keyValue.student !== undefined && keyValue.teacher !== undefined && keyValue.type !== undefined && keyValue.type === 'regular')
    || /student_teacher_regular_active_unique/i.test(message)
  );
  if (activeRegularConflict) {
    return {
      status: 409,
      body: {
        error: 'لديك حصة منتظمة قيد الانتظار أو مقبولة مع هذا المعلم',
        code: REGULAR_SESSION_ALREADY_ACTIVE_CODE,
      },
    };
  }
  return {
    status: 409,
    body: {
      error: 'تعذر إتمام الحجز بسبب تعارض في الحجز — يرجى إعادة المحاولة',
      code: 'BOOKING_CONFLICT',
    },
  };
}

async function validateBookingSlot({
  teacher,
  scheduledAt,
  timezone,
  duration = 60,
  ignoreCircleId = null,
  excludeSessionId = null,
  ignoreMinNotice = false,
}) {
  const resolved = parseRequestedDateTime(scheduledAt, timezone);
  if (!resolved) {
    return {
      ok: false,
      status: 400,
      error: 'موعد الحصة غير صحيح',
      code: 'INVALID_SESSION_TIME',
    };
  }

  if (resolved.getTime() <= Date.now()) {
    return {
      ok: false,
      status: 400,
      error: 'اختر موعدًا مستقبليًا للحصة',
      code: 'SESSION_TIME_IN_PAST',
    };
  }

  const availability = teacherAvailabilityDecision(teacher, resolved, duration, { ignoreMinNotice });
  if (!availability.allowed) {
    const code = availability.code || 'TEACHER_UNAVAILABLE';
    const messageByCode = {
      TEACHER_ON_VACATION: 'المعلم في إجازة مؤقتة خلال هذا التاريخ — يرجى اختيار موعد آخر',
      TEACHER_DATE_BLOCKED: 'المعلم غير متاح في هذا التاريخ المحدد — يرجى اختيار يوم آخر',
      BOOKING_MIN_NOTICE: `يجب الحجز قبل الموعد بـ ${availability.minNoticeHours || 1} ساعة على الأقل`,
    };
    return {
      ok: false,
      status: 409,
      error: messageByCode[code] || 'هذا الموعد خارج أوقات توفر المعلم',
      code,
      teacherTimezone: availability.timeZone,
    };
  }

  const rules = normalizeAvailabilityRules(teacher?.availabilityRules);

  const [activeSessions, activeCircles] = await Promise.all([
    Session.find({
      ...(excludeSessionId ? { _id: { $ne: excludeSessionId } } : {}),
      teacher: teacher._id,
      status: { $in: ['pending', 'accepted', 'completed'] },
    }).select('scheduledAt duration'),
    loadTeacherActiveCirclesForScheduling(teacher._id),
  ]);

  if (rules.maxDailySessions > 0) {
    const teacherTz = safeTimeZone(teacher?.availabilityTimezone);
    const localDayKey = localDateString(zonedParts(resolved, teacherTz));
    const bookedCount = countSessionsOnLocalDate(activeSessions, localDayKey, teacherTz);
    if (bookedCount >= rules.maxDailySessions) {
      return {
        ok: false,
        status: 409,
        error: 'اكتمل الحد الأقصى لحصص المعلم في هذا اليوم — يرجى اختيار يوم آخر',
        code: 'TEACHER_DAILY_CAP_REACHED',
        teacherTimezone: teacherTz,
      };
    }
  }

  const conflict = (activeSessions || []).find((session) => (
    overlaps(
      resolved,
      duration,
      session.scheduledAt,
      session.duration || 60,
      rules.bufferMinutes,
    )
  ));

  if (conflict) {
    const sameSlotConflict = new Date(conflict.scheduledAt).getTime() === resolved.getTime();
    return {
      ok: false,
      status: 409,
      error: rules.bufferMinutes > 0
        ? `هذا الموعد يتعارض مع حصة أخرى أو فترة الراحة (${rules.bufferMinutes} دقيقة) لدى المعلم`
        : 'هذا الموعد يتعارض مع حصة أخرى لدى المعلم',
      code: 'TEACHER_SLOT_CONFLICT',
      conflictKind: sameSlotConflict ? 'same_slot' : 'overlap',
    };
  }

  const circleConflict = conflictsWithGroupCircles(
    activeCircles,
    resolved,
    duration,
    rules.bufferMinutes,
    ignoreCircleId,
  );
  if (circleConflict) {
    return {
      ok: false,
      status: 409,
      error: 'هذا الموعد يتعارض مع موعد حلقة جماعية منتظمة لدى المعلم',
      code: 'TEACHER_CIRCLE_CONFLICT',
    };
  }

  return {
    ok: true,
    scheduledAt: resolved,
    timezone: timezone || availability.timeZone || safeTimeZone(teacher.availabilityTimezone),
  };
}

router.get('/available-slots/:teacherId', async (req, res) => {
  try {
    const days = Math.min(21, Math.max(1, Number(req.query.days || 14)));
    const requestedDuration = Number(req.query.duration);
    const duration = [30, 45, 60, 90].includes(requestedDuration) ? requestedDuration : 60;

    if (
      isMockMode
      && !isDBConnected()
      && Teacher.findOne === mongoose.Model.findOne
      && Session.find === mongoose.Model.find
    ) {
      const { findMockTeacherById } = require('../mockStore');
      const mockTeacher = findMockTeacherById(req.params.teacherId);
      if (!mockTeacher || mockTeacher.status !== 'approved' || mockTeacher.isVerified !== true) {
        return res.status(404).json({ error: 'Teacher not found or not available' });
      }
      const generatedMock = generateTeacherSlotStarts(mockTeacher, {
        days,
        intervalMinutes: 30,
        durationMinutes: duration,
      });
      return res.json({
        configured: Array.isArray(mockTeacher.availability) && mockTeacher.availability.length > 0,
        teacherTimezone: safeTimeZone(mockTeacher.availabilityTimezone),
        bookingPolicy: normalizeAvailabilityRules(mockTeacher.availabilityRules),
        slots: generatedMock.map((slot) => ({
          startsAt: slot.startsAt.toISOString(),
          duration: slot.duration,
          teacherLocalDate: slot.teacherLocalDate,
          teacherLocalTime: slot.teacherLocalTime,
        })),
      });
    }

    const teacher = await Teacher.findOne({
      _id: req.params.teacherId,
      status: 'approved',
      isVerified: true,
    }).select('availability availabilityTimezone availabilityRules availabilityOverrides');

    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found or not available' });
    }

    const rules = normalizeAvailabilityRules(teacher.availabilityRules);
    const [activeSessions, activeCircles] = await Promise.all([
      Session.find({
        teacher: teacher._id,
        status: { $in: ['pending', 'accepted', 'completed'] },
      }).select('scheduledAt duration'),
      loadTeacherActiveCirclesForScheduling(teacher._id),
    ]);

    const generated = generateTeacherSlotStarts(teacher, {
      days,
      intervalMinutes: 30,
      durationMinutes: duration,
      existingSessions: activeSessions || [],
      groupCircles: activeCircles || [],
    });

    const configured =
      (Array.isArray(teacher.availability) && teacher.availability.length > 0)
      || (Array.isArray(teacher.availabilityOverrides) && teacher.availabilityOverrides.length > 0);

    return res.json({
      configured,
      teacherTimezone: safeTimeZone(teacher.availabilityTimezone),
      bookingPolicy: rules,
      slots: generated.map((slot) => ({
        startsAt: slot.startsAt.toISOString(),
        duration: slot.duration,
        teacherLocalDate: slot.teacherLocalDate,
        teacherLocalTime: slot.teacherLocalTime,
      })),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/sessions/:sessionId/alternative-slots
// @desc    Suggest up to 5 conflict-free alternative slots from teacher's smart schedule for 1-tap rescheduling
router.get('/:sessionId/alternative-slots', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const sessionId = String(req.params.sessionId || '').trim();
    if (!isValidObjectId(sessionId)) {
      return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
    }

    const session = await Session.findById(sessionId).select('teacher duration scheduledAt status');
    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    let teacher = null;
    if (req.user.role === 'teacher') {
      teacher = await Teacher.findOne({ user: req.user.id })
        .select('_id availability availabilityTimezone availabilityRules availabilityOverrides');
      if (!teacher || String(teacher._id) !== String(session.teacher)) {
        return res.status(403).json({ error: 'لا يمكنك عرض مواعيد بديلة لحصة معلم آخر' });
      }
    } else {
      teacher = await Teacher.findById(session.teacher)
        .select('_id availability availabilityTimezone availabilityRules availabilityOverrides');
    }
    if (!teacher) {
      return res.status(404).json({ error: 'ملف المعلم غير موجود' });
    }

    const [activeSessions, activeCircles] = await Promise.all([
      Session.find({
        teacher: teacher._id,
        _id: { $ne: session._id },
        status: { $in: ['pending', 'accepted', 'completed'] },
      }).select('scheduledAt duration'),
      loadTeacherActiveCirclesForScheduling(teacher._id),
    ]);

    const slots = suggestAlternativeSlots(teacher, {
      days: 10,
      durationMinutes: Number(session.duration) || 60,
      minLeadMs: MIN_RESCHEDULE_PROPOSAL_LEAD_MS,
      existingSessions: activeSessions || [],
      groupCircles: activeCircles || [],
      limit: 5,
    });

    return res.json({
      teacherTimezone: safeTimeZone(teacher.availabilityTimezone),
      slots,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

async function sessionIncludesStudent(session, studentId) {
  if (!session || !studentId) return false;
  const id = String(studentId);

  if (session.student && String(session.student) === id) return true;
  if (session.attendance?.some((entry) => entry.student && String(entry.student) === id)) return true;

  // Group-circle lessons: `attendance` is the authoritative paid roster that is
  // filled at scheduling time and on paid placement. Circle membership alone
  // (paused / zero-credit / later-placed students) must not grant RSVP,
  // feedback, live-room or history access to a lesson.
  return false;
}


router.post('/trial', protect, authorize('student'), async (req, res) => {
  try {
    const student = await User.findById(req.user.id).select('name phone whatsappPhone email gender age enrollmentSection onboarding preferredTrack currentLevel');
    if (!student?.name?.trim() || !student?.phone?.trim()
        || (student.onboarding?.required && !student.onboarding.completed)) {
      return res.status(403).json({ code: 'PROFILE_INCOMPLETE', error: 'Complete your student profile before booking' });
    }
    if (student.onboarding?.trackSelected !== true) {
      if (!student.preferredTrack) student.preferredTrack = 'memorization';
      if (typeof student.set === 'function') {
        student.set('onboarding.trackSelected', true);
      } else {
        student.onboarding = { ...(student.onboarding || {}), trackSelected: true };
      }
      if (typeof student.save === 'function') {
        await student.save().catch(() => {});
      }
    }

    const { teacherId, scheduledAt, timezone, notes } = req.body;

    const teacher = await Teacher.findOne({ 
      _id: teacherId, 
      status: 'approved', 
      isVerified: true 
    }).populate('user', 'name');

    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found or not available' });
    }

    assertGenderAndAgeCompatibility({
      student,
      teacher,
      section: student.enrollmentSection || null,
    });

    if (!(await minorHasActiveGuardian(student))) {
      return res.status(403).json(MINOR_GUARDIAN_REQUIRED_RESPONSE);
    }

    const teacherLock = await findStudentTeacherLock(req.user.id);
    if (!isTeacherAllowedForLock(teacherLock, teacher._id)) {
      return res.status(409).json(teacherLockedResponse(teacherLock));
    }

    const outcome = await withInProcessStudentBookingLock(req.user.id, async () => {
      const trialUsed = await Session.countDocuments({
        student: req.user.id,
        type: 'trial',
        status: { $in: TRIAL_CONSUMING_STATUSES },
      });
      const trialRemaining = Math.max(0, MAX_TRIAL_SESSIONS_PER_STUDENT - trialUsed);

      if (trialUsed >= MAX_TRIAL_SESSIONS_PER_STUDENT) {
        return {
          status: 409,
          body: {
            error: 'لقد استخدمت الحد الأقصى من الحصص التجريبية. اشترك للاستمرار في رحلتك.',
            code: 'TRIAL_LIMIT_REACHED',
            trialAllowance: {
              limit: MAX_TRIAL_SESSIONS_PER_STUDENT,
              used: trialUsed,
              remaining: 0,
            },
            nextActions: ['subscribe', 'continue-with-teacher'],
          },
        };
      }

      const completedTrial = await Session.findOne({
        student: req.user.id,
        teacher: teacherId,
        type: 'trial',
        status: 'completed',
      });

      if (completedTrial) {
        return {
          status: 409,
          body: {
            error: 'Trial already completed with this teacher',
            code: 'TRIAL_ALREADY_COMPLETED_WITH_TEACHER',
            existingSession: {
              _id: completedTrial._id,
              teacher: completedTrial.teacher,
              status: completedTrial.status,
              scheduledAt: completedTrial.scheduledAt,
              type: completedTrial.type,
            },
            nextActions: ['continue-with-teacher', 'try-another-teacher'],
          },
        };
      }

      const existingTrial = await Session.findOne({
        student: req.user.id,
        teacher: teacherId,
        type: 'trial',
        status: { $in: ['pending', 'accepted'] },
      });

      if (existingTrial) {
        return {
          status: 409,
          body: {
            error: 'You already have an active trial session with this teacher',
            code: 'TRIAL_ALREADY_EXISTS',
            existingSession: {
              _id: existingTrial._id,
              teacher: existingTrial.teacher,
              status: existingTrial.status,
              scheduledAt: existingTrial.scheduledAt,
              timezone: existingTrial.timezone,
              type: existingTrial.type,
            },
          },
        };
      }

      const booking = await validateBookingSlot({
        teacher,
        scheduledAt,
        timezone,
        duration: 30,
      });
      if (!booking.ok) {
        return {
          status: booking.status,
          body: {
            error: booking.error,
            code: booking.code,
            teacherTimezone: booking.teacherTimezone,
          },
        };
      }

      const createdSession = await Session.create({
        student: req.user.id,
        teacher: teacherId,
        type: 'trial',
        scheduledAt: booking.scheduledAt,
        duration: 30,
        timezone: booking.timezone || timezone || 'Africa/Cairo',
        agreedHourlyRate: Number(teacher.hourlyRate || 50),
        notes: notes ? String(notes).slice(0, 1500) : notes,
        status: 'pending',
      });

      return { status: 201, session: createdSession, trialUsed, trialRemaining };
    });

    if (outcome.status !== 201) {
      return res.status(outcome.status).json(outcome.body);
    }

    const { session, trialUsed, trialRemaining } = outcome;
    const teacherUserId = teacher.user?._id || teacher.user;
    const teacherDisplayName = teacher.personalInfo?.fullName || teacher.user?.name || 'المعلم';
    const sessionTz = String(session.timezone || timezone || 'Africa/Cairo');
    const formattedWhen = new Date(session.scheduledAt).toLocaleString('ar-EG', { timeZone: sessionTz });

    // Create a linked TrialRequest already assigned to the chosen teacher so:
    // 1. Admin sees it in /admin/trials as already assigned (no manual teacher selection needed)
    // 2. Teacher can submit level assessment via /api/trials/by-session/:sessionId after completion
    if (canWriteTrialRequest()) {
      await TrialRequest.create({
        studentName: student.name.trim(),
        phone: student.phone,
        whatsappPhone: student.whatsappPhone || student.phone,
        email: student.email || '',
        age: student.age,
        gender: student.gender || 'male',
        preferredTrack: ['memorization', 'tajweed_ijazah', 'kids_foundation'].includes(student.preferredTrack)
          ? student.preferredTrack
          : 'memorization',
        preferredTeacherGender: teacher.personalInfo?.gender || 'any',
        currentLevel: student.currentLevel || '',
        preferredDate: session.scheduledAt,
        assignedTeacher: teacher._id,
        scheduledSession: session._id,
        studentUser: student._id,
        submittedBy: student._id,
        status: 'scheduled',
        notes: notes ? String(notes).slice(0, 1500) : '',
      }).catch((err) => {
        console.warn('TrialRequest sync warning:', err?.message);
      });
    }

    try {
      if (teacherUserId) {
        await notifyTeacherForSessionRequest(session, teacherUserId);
      }
    } catch (e) {
      console.warn('Session request notification:', e.message);
    }

    notifyAdmins({
      type: 'system',
      title: {
        ar: 'إشعار حصة تجريبية مباشرة (للعلم)',
        en: 'Direct trial session booked (FYI)',
      },
      message: {
        ar: `حجز الطالب ${student.name} حصة تجريبية مباشرة مع المعلم ${teacherDisplayName} في موعد ${formattedWhen} (${sessionTz}) — أُرسلت للمعلم مباشرة دون حاجة لتعيين يدوي.`,
        en: `Student ${student.name} booked a direct trial session with ${teacherDisplayName} for ${new Date(session.scheduledAt).toISOString()} — routed directly to the teacher.`,
      },
      data: { session: session._id, actionUrl: '/admin/trials' },
      priority: 'medium',
    }).catch((e) => console.warn('Admin trial FYI notification:', e.message));

    res.status(201).json({
      success: true,
      message: 'Trial session request sent successfully',
      session,
      trialAllowance: {
        limit: MAX_TRIAL_SESSIONS_PER_STUDENT,
        used: trialUsed + 1,
        remaining: Math.max(0, trialRemaining - 1),
      },
    });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});


router.post('/group-circle', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const { circleId, scheduledAt, timezone, duration, notes } = req.body;
    const circle = await GroupCircle.findById(circleId);

    if (!circle) {
      return res.status(404).json({ error: 'الحلقة غير موجودة', code: 'CIRCLE_NOT_FOUND' });
    }
    if (!['active', 'full'].includes(circle.status)) {
      return res.status(409).json({
        error: 'لا يمكن جدولة حصة قبل تحديد المواعيد وبدء الحلقة من الإدارة',
        code: 'CIRCLE_NOT_ACTIVE',
        status: circle.status,
      });
    }

    const teacher = await Teacher.findOne({
      _id: circle.teacher,
      status: 'approved',
      isVerified: true,
    });

    if (!teacher) {
      return res.status(409).json({ error: 'معلم الحلقة غير متاح', code: 'CIRCLE_TEACHER_UNAVAILABLE' });
    }

    if (req.user.role === 'teacher' && String(teacher.user) !== String(req.user.id)) {
      return res.status(403).json({ error: 'غير مصرح بجدولة حصة لهذه الحلقة' });
    }

    const plan = getPlan(circle.subscriptionPlanKey);
    if (!plan) {
      return res.status(400).json({ error: 'خطة الحلقة غير صحيحة', code: 'CIRCLE_PLAN_INVALID' });
    }

    const requestedDuration = Number(duration || plan.durationMinMinutes || plan.durationMaxMinutes || 60);
    const minDuration = Number(plan.durationMinMinutes || 1);
    const maxDuration = Number(plan.durationMaxMinutes || 60);

    if (
      !Number.isFinite(requestedDuration)
      || requestedDuration < minDuration
      || requestedDuration > maxDuration
    ) {
      return res.status(400).json({
        error: `مدة الحصة لهذه الخطة يجب أن تكون بين ${minDuration} و${maxDuration} دقيقة`,
        code: 'GROUP_SESSION_DURATION_INVALID',
        minDuration,
        maxDuration,
      });
    }

    const booking = await validateBookingSlot({
      teacher,
      scheduledAt,
      timezone,
      duration: requestedDuration,
      ignoreCircleId: circle._id,
      ignoreMinNotice: true,
    });

    if (!booking.ok) {
      return res.status(booking.status).json({
        error: booking.error,
        code: booking.code,
        teacherTimezone: booking.teacherTimezone,
      });
    }

    const resolvedCircleTz = circle.timezone || booking.timezone || timezone || 'Africa/Cairo';
    if (req.user.role === 'teacher' && Array.isArray(circle.schedule) && circle.schedule.length > 0) {
      const scheduleCheck = circleScheduleDecision(circle, booking.scheduledAt, requestedDuration);
      if (!scheduleCheck.allowed) {
        return res.status(409).json({
          error: 'موعد الحصة لا يتوافق مع أيام ومواعيد الحلقة المعتمدة من الإدارة',
          code: 'CIRCLE_SCHEDULE_MISMATCH',
        });
      }
    }

    const scheduledSlotKey = circleLocalDateKey(circle._id, booking.scheduledAt, resolvedCircleTz);

    const duplicate = await Session.findOne({
      circle: circle._id,
      $or: [
        { scheduledAt: booking.scheduledAt },
        ...(scheduledSlotKey ? [{ scheduledSlotKey }] : []),
      ],
      status: { $in: ['pending', 'accepted', 'completed'] },
    }).select('_id');

    if (duplicate) {
      return res.status(409).json({
        error: 'يوجد بالفعل حصة لهذه الحلقة في نفس اليوم أو الموعد',
        code: 'GROUP_SESSION_ALREADY_EXISTS',
        sessionId: String(duplicate._id),
      });
    }

    const activeSubscriptions = await StudentSubscription.find({ circle: circle._id, student: { $in: circle.students }, status: 'active', sessionsRemaining: { $gt: 0 } }).select('student').lean();
    const rosterIds = [...new Set(activeSubscriptions.map(item => String(item.student)))];
    if (!rosterIds.length) return res.status(409).json({ error: 'لا يوجد طلاب برصيد نشط لجدولة هذه الحصة', code: 'CIRCLE_NO_ACTIVE_STUDENTS' });
    const attendance = rosterIds.map((studentId) => ({
      student: studentId,
      status: 'pending',
      eligibleForCompensation: false,
    }));

    const session = await Session.create({
      circle: circle._id,
      teacher: teacher._id,
      type: 'group_circle',
      status: 'accepted',
      scheduledAt: booking.scheduledAt,
      scheduledSlotKey: scheduledSlotKey || undefined,
      agreedHourlyRate: Number(teacher.hourlyRate || 50),
      timezone: booking.timezone || timezone || circle.timezone || 'Africa/Cairo',
      duration: requestedDuration,
      notes: String(notes || '').trim().slice(0, 1500),
      attendance,
    });

    meetingService.attachToSession(session, req.body.provider || process.env.DEFAULT_MEETING_PROVIDER || 'livekit');
    await session.save();

    const notifications = rosterIds.map((studentId) => (
      notifySessionAccepted(session, studentId, session.meetingLink)
    ));
    await Promise.allSettled(notifications);

    if (req.user.role === 'admin') {
      notifyUser(teacher.user, {
        type: 'system',
        title: { ar: 'تم جدولة حصة جديدة لحلقتك', en: 'A new circle session was scheduled' },
        message: {
          ar: `تمت جدولة حصة جديدة لـ ${circle.name} بواسطة الإدارة.`,
          en: `Administration scheduled a new session for ${circle.name}.`,
        },
        data: {
          actionUrl: '/teacher/dashboard?tab=sessions',
          metadata: { circleId: String(circle._id), sessionId: String(session._id) },
        },
      }).catch(() => {});
    }

    return res.status(201).json({ success: true, session });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل جدولة حصة الحلقة',
      code: error.code || 'GROUP_SESSION_CREATE_FAILED',
    });
  }
});

// Wave 10B: Fixed Weekly Recurring Session Series for regular 1-on-1 students
const RECURRING_WEEKDAY_INDEX = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

router.post('/recurring-series', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const {
      studentId,
      teacherId: bodyTeacherId,
      daysOfWeek,
      time,
      startDate,
      weeks = 4,
      duration = 60,
      timezone,
      notes = '',
    } = req.body || {};

    if (!studentId || !mongoose.Types.ObjectId.isValid(String(studentId))) {
      return res.status(400).json({ error: 'معرّف الطالب غير صالح', code: 'INVALID_STUDENT_ID' });
    }

    const cleanDays = Array.isArray(daysOfWeek)
      ? [...new Set(daysOfWeek.map((d) => String(d || '').trim().toLowerCase()).filter((d) => d in RECURRING_WEEKDAY_INDEX))]
      : [];
    if (cleanDays.length === 0 || cleanDays.length > 3) {
      return res.status(400).json({ error: 'اختر من يوم واحد إلى 3 أيام أسبوعياً', code: 'INVALID_WEEKDAYS' });
    }

    const cleanTime = String(time || '').trim();
    if (!/^\d{2}:\d{2}$/.test(cleanTime)) {
      return res.status(400).json({ error: 'صيغة الوقت يجب أن تكون HH:MM', code: 'INVALID_TIME' });
    }
    const [hh, mm] = cleanTime.split(':').map(Number);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
      return res.status(400).json({ error: 'وقت الحصة غير صالح', code: 'INVALID_TIME' });
    }

    const safeWeeks = Math.max(1, Math.min(8, Number.parseInt(String(weeks || 4), 10) || 4));
    const safeDuration = [30, 45, 60, 90].includes(Number(duration)) ? Number(duration) : 60;

    let teacher = null;
    if (req.user.role === 'teacher') {
      teacher = await Teacher.findOne({ user: req.user.id });
    } else if (bodyTeacherId && mongoose.Types.ObjectId.isValid(String(bodyTeacherId))) {
      teacher = await Teacher.findById(bodyTeacherId);
    }
    if (!teacher) {
      return res.status(404).json({ error: 'ملف المعلم غير موجود' });
    }

    const student = await User.findById(studentId).select('_id name isManagedChild gender age enrollmentSection');
    if (!student) {
      return res.status(404).json({ error: 'الطالب غير موجود' });
    }

    const [priorSession, activePrivateSub] = await Promise.all([
      Session.exists({
        teacher: teacher._id,
        student: student._id,
        status: { $in: ['accepted', 'completed'] },
      }),
      StudentSubscription.findOne({
        student: student._id,
        planKey: 'private',
        status: { $in: ['active', 'placed'] },
        sessionsRemaining: { $gt: 0 },
      }),
    ]);

    const subMatchesTeacher = Boolean(
      activePrivateSub
      && (!activePrivateSub.preferredTeacher || String(activePrivateSub.preferredTeacher) === String(teacher._id))
    );

    if (req.user.role === 'teacher' && !priorSession && !subMatchesTeacher) {
      return res.status(403).json({
        error: 'غير مصرح بجدولة سلسلة حصص لطالب خارج طلابك المسجلين',
        code: 'TEACHER_STUDENT_SCOPE_FORBIDDEN',
      });
    }

    if (!activePrivateSub || !subMatchesTeacher) {
      return res.status(403).json({
        error: 'يتطلب الجدول الثابت اشتراكاً فردياً نشطاً للطالب برصيد حصص متاح مع هذا المعلم',
        code: 'SUBSCRIPTION_REQUIRED',
      });
    }

    const openRegularCount = await Session.countDocuments({
      student: student._id,
      type: 'regular',
      status: { $in: ['pending', 'accepted'] },
    });
    const availableCredits = Math.max(0, Number(activePrivateSub.sessionsRemaining || 0) - openRegularCount);
    if (availableCredits <= 0) {
      return res.status(409).json({
        error: 'جميع حصص اشتراك الطالب الفردي مجدولة بالفعل',
        code: 'INSUFFICIENT_SUBSCRIPTION_CREDITS',
        availableCredits: 0,
      });
    }

    const seriesTz = safeTimeZone(timezone || teacher.availabilityTimezone || 'Africa/Cairo');
    const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(String(startDate || '').trim())
      ? new Date(`${String(startDate).trim()}T12:00:00Z`)
      : new Date();
    const startUtcDay = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;

    const candidateLocalStrings = [];
    const totalDaysWindow = safeWeeks * 7;
    for (let offset = 0; offset < totalDaysWindow && candidateLocalStrings.length < 12; offset += 1) {
      const d = new Date(startUtcDay.getTime() + offset * 24 * 60 * 60 * 1000);
      const yyyy = d.getUTCFullYear();
      const mon = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dayNum = String(d.getUTCDate()).padStart(2, '0');
      const weekdayIdx = d.getUTCDay();
      const matchesWeekday = cleanDays.some((dayName) => RECURRING_WEEKDAY_INDEX[dayName] === weekdayIdx);
      if (matchesWeekday) {
        candidateLocalStrings.push(`${yyyy}-${mon}-${dayNum}T${cleanTime}`);
      }
    }

    const validSlots = [];
    const skippedConflicts = [];

    for (const candidateStr of candidateLocalStrings) {
      const check = await validateBookingSlot({
        teacher,
        scheduledAt: candidateStr,
        timezone: seriesTz,
        duration: safeDuration,
        ignoreMinNotice: true,
      });
      if (!check.ok) {
        skippedConflicts.push({ dateTime: candidateStr, code: check.code, reason: check.error });
        continue;
      }
      validSlots.push({ scheduledAt: check.scheduledAt, localStr: candidateStr });
    }

    if (validSlots.length === 0) {
      return res.status(409).json({
        error: 'تعذر إيجاد مواعيد خالية من التعارض في الأيام المختارة',
        code: 'NO_AVAILABLE_OCCURRENCES',
        skippedConflicts,
      });
    }

    const boundedSlots = validSlots.slice(0, availableCredits);
    const seriesId = new mongoose.Types.ObjectId();
    const cleanNotes = String(notes || '').trim().slice(0, 1500);
    const agreedRate = Number(teacher.hourlyRate || 50);
    const createdSessions = [];

    for (let idx = 0; idx < boundedSlots.length; idx += 1) {
      const slot = boundedSlots[idx];
      const sessionDoc = new Session({
        student: student._id,
        teacher: teacher._id,
        type: 'regular',
        status: 'accepted',
        scheduledAt: slot.scheduledAt,
        duration: safeDuration,
        timezone: seriesTz,
        agreedHourlyRate: agreedRate,
        notes: cleanNotes,
        seriesId,
        seriesIndex: idx + 1,
        seriesTotal: boundedSlots.length,
        attendance: [{ student: student._id, status: 'pending' }],
      });
      meetingService.attachToSession(sessionDoc, process.env.DEFAULT_MEETING_PROVIDER || 'livekit');
      await sessionDoc.save();
      createdSessions.push(sessionDoc);
    }

    try {
      const teacherName = teacher.personalInfo?.fullName || req.user.name || 'المعلم';
      const firstDateStr = new Date(createdSessions[0].scheduledAt).toLocaleDateString('ar-EG', {
        timeZone: seriesTz,
        dateStyle: 'medium',
      });
      const notifPayload = {
        type: 'session-accepted',
        title: {
          ar: `تم تثبيت جدول أسبوعي منتظم (${createdSessions.length} حصص)`,
          en: `Recurring Weekly Schedule Confirmed (${createdSessions.length} sessions)`,
        },
        message: {
          ar: `ثبّت المعلم ${teacherName} ${createdSessions.length} حصص أسبوعية تبدأ من ${firstDateStr} الساعة ${cleanTime} (${seriesTz}).`,
          en: `${teacherName} scheduled ${createdSessions.length} recurring sessions starting ${firstDateStr} at ${cleanTime} (${seriesTz}).`,
        },
        data: {
          actionUrl: '/student/dashboard?tab=sessions',
          metadata: { seriesId: String(seriesId), count: createdSessions.length },
        },
        priority: 'high',
      };
      await notifyUser(student._id, notifPayload);
      await notifyGuardiansForStudent(student._id, {
        ...notifPayload,
        data: {
          ...notifPayload.data,
          actionUrl: '/guardian/dashboard',
          metadata: { studentId: String(student._id), seriesId: String(seriesId) },
        },
      });
    } catch {
      // Non-blocking notification
    }

    return res.status(201).json({
      success: true,
      seriesId,
      createdCount: createdSessions.length,
      sessions: createdSessions,
      skippedConflicts,
      cappedByCredits: validSlots.length > boundedSlots.length,
      availableCreditsAfter: Math.max(0, availableCredits - createdSessions.length),
    });
  } catch (error) {
    return res.status(400).json({
      error: safeErrorMessage(error, 400) || 'تعذر إنشاء السلسلة الأسبوعية',
      code: error.code || 'RECURRING_SERIES_CREATE_FAILED',
    });
  }
});

router.get('/recurring-series', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
    if (!teacher && req.user.role === 'teacher') {
      return res.status(404).json({ error: 'ملف المعلم غير موجود' });
    }
    const filter = {
      seriesId: { $exists: true, $ne: null },
      status: { $in: ['pending', 'accepted'] },
      scheduledAt: { $gte: new Date() },
      ...(teacher ? { teacher: teacher._id } : {}),
    };
    const upcoming = await Session.find(filter)
      .populate('student', 'name avatarPreset isManagedChild')
      .sort({ scheduledAt: 1 })
      .limit(200)
      .lean();

    const groups = new Map();
    for (const s of upcoming || []) {
      const sid = String(s.seriesId);
      if (!groups.has(sid)) {
        groups.set(sid, {
          seriesId: sid,
          student: s.student ? { _id: s.student._id, name: s.student.name } : null,
          duration: s.duration || 60,
          timezone: s.timezone || 'Africa/Cairo',
          upcomingCount: 0,
          nextScheduledAt: s.scheduledAt,
          seriesTotal: s.seriesTotal || 0,
        });
      }
      groups.get(sid).upcomingCount += 1;
    }

    return res.json({ series: [...groups.values()] });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.delete('/recurring-series/:seriesId', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const { seriesId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(String(seriesId))) {
      return res.status(400).json({ error: 'معرّف السلسلة غير صالح' });
    }
    const teacher = req.user.role === 'teacher'
      ? await Teacher.findOne({ user: req.user.id }).select('_id personalInfo.fullName')
      : null;
    if (req.user.role === 'teacher' && !teacher) {
      return res.status(404).json({ error: 'ملف المعلم غير موجود' });
    }

    const futureSessions = await Session.find({
      seriesId,
      ...(teacher ? { teacher: teacher._id } : {}),
      status: { $in: ['pending', 'accepted'] },
      scheduledAt: { $gt: new Date() },
    });

    if (!futureSessions || futureSessions.length === 0) {
      return res.status(404).json({ error: 'لا توجد حصص قادمة في هذه السلسلة لإلغائها' });
    }

    const reason = String(req.body?.reason || 'تم إلغاء الحصص المتبقية في السلسلة الأسبوعية من قِبل المعلم').trim().slice(0, 300);
    for (const sess of futureSessions) {
      sess.status = 'cancelled';
      sess.cancellationReason = reason;
      await sess.save();
    }

    const studentId = futureSessions[0].student;
    try {
      if (studentId) {
        const payload = {
          type: 'session-cancelled',
          title: {
            ar: `تم إلغاء ${futureSessions.length} حصص متبقية في الجدول الأسبوعي`,
            en: `${futureSessions.length} Remaining Recurring Sessions Cancelled`,
          },
          message: { ar: reason, en: reason },
          data: { actionUrl: '/student/dashboard?tab=sessions', metadata: { seriesId: String(seriesId) } },
          priority: 'high',
        };
        await notifyUser(studentId, payload);
        await notifyGuardiansForStudent(studentId, payload);
      }
    } catch {
      // Non-blocking notification
    }

    return res.json({ success: true, seriesId, cancelledCount: futureSessions.length });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/regular', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student') {
      return res.status(403).json({ error: 'Access denied' });
    }

    const student = await User.findById(req.user.id).select('name phone gender age enrollmentSection onboarding');
    if (!student?.name?.trim() || !student?.phone?.trim()
        || (student.onboarding?.required && !student.onboarding.completed)) {
      return res.status(403).json({ code: 'PROFILE_INCOMPLETE', error: 'Complete your student profile before booking' });
    }

    const { teacherId, scheduledAt, timezone, notes } = req.body;
    const teacher = await Teacher.findOne({ _id: teacherId, status: 'approved', isVerified: true });
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher not found or not available' });
    }

    assertGenderAndAgeCompatibility({
      student,
      teacher,
      section: student.enrollmentSection || null,
    });

    if (!(await minorHasActiveGuardian(student))) {
      return res.status(403).json(MINOR_GUARDIAN_REQUIRED_RESPONSE);
    }

    const teacherLock = await findStudentTeacherLock(req.user.id);
    if (!isTeacherAllowedForLock(teacherLock, teacher._id)) {
      return res.status(409).json(teacherLockedResponse(teacherLock));
    }

    const prior = await Session.findOne({
      student: req.user.id,
      teacher: teacherId,
      status: 'completed',
    });
    if (!prior) {
      return res.status(400).json({ error: 'يجب إجراء حصة تجريبية أو حصة سابقة مع هذا المعلم أولاً' });
    }

    const regularOutcome = await withInProcessStudentBookingLock(req.user.id, async () => {
      const activePrivateSub = await StudentSubscription.findOne({
        student: req.user.id,
        planKey: 'private',
        status: { $in: ['active', 'placed'] },
        sessionsRemaining: { $gt: 0 },
      });
      if (
        !activePrivateSub
        || !(Number(activePrivateSub.sessionsRemaining) > 0)
        || (activePrivateSub.preferredTeacher && String(activePrivateSub.preferredTeacher) !== String(teacher._id))
      ) {
        return {
          status: 403,
          body: {
            error: 'يتطلب حجز الحصص الفردية اشتراكاً فردياً نشطاً برصيد حصص متاح مع هذا المعلم',
            code: 'SUBSCRIPTION_REQUIRED',
          },
        };
      }

      const openRegularCount = await Session.countDocuments({
        student: req.user.id,
        type: 'regular',
        status: { $in: ['pending', 'accepted'] },
      });
      if (openRegularCount >= Number(activePrivateSub.sessionsRemaining)) {
        return {
          status: 409,
          body: {
            error: 'لديك حصص مجدولة بالفعل بعدد الحصص المتبقية في اشتراكك الفردي',
            code: 'SUBSCRIPTION_CREDITS_RESERVED',
          },
        };
      }

      const existing = await Session.findOne({
        student: req.user.id,
        teacher: teacherId,
        type: 'regular',
        status: { $in: ['pending', 'accepted'] },
      });
      if (existing) {
        return {
          status: 400,
          body: { error: 'لديك حصة منتظمة قيد الانتظار أو مقبولة مع هذا المعلم' },
        };
      }

      const booking = await validateBookingSlot({
        teacher,
        scheduledAt,
        timezone,
        duration: 60,
      });
      if (!booking.ok) {
        return mapRegularBookingSlotFailure(booking);
      }

      const autoAccept = Boolean(teacher.availabilityRules?.autoAcceptReturning);
      const created = await Session.create({
        student: req.user.id,
        teacher: teacherId,
        type: 'regular',
        scheduledAt: booking.scheduledAt,
        agreedHourlyRate: Number(teacher.hourlyRate || 50),
        timezone: booking.timezone || timezone || 'Africa/Cairo',
        notes: notes ? String(notes).slice(0, 1500) : notes,
        status: autoAccept ? 'accepted' : 'pending',
      });

      if (autoAccept) {
        meetingService.attachToSession(created, process.env.DEFAULT_MEETING_PROVIDER || 'livekit');
        if (typeof created.save === 'function') {
          await created.save();
        }
      }

      return { status: 201, session: created, autoAccepted: autoAccept };
    });

    if (regularOutcome.status !== 201) {
      return res.status(regularOutcome.status).json(regularOutcome.body);
    }
    const { session, autoAccepted } = regularOutcome;

    try {
      if (autoAccepted) {
        await Promise.allSettled([
          notifySessionAccepted(session, req.user.id, session.meetingLink),
          notifyUser(teacher.user, {
            type: 'session-accepted',
            title: { ar: 'تم تأكيد حصة تلقائياً', en: 'Session auto-confirmed' },
            message: {
              ar: `تم قبول حجز ${student.name || 'الطالب'} تلقائياً ضمن أوقات تفرغك المعتمدة.`,
              en: `${student.name || 'Student'} booked inside your auto-accept availability window.`,
            },
            data: {
              session: session._id,
              actionUrl: `/teacher/dashboard?tab=sessions&session=${session._id}`,
            },
            priority: 'high',
          }),
        ]);
      } else {
        await notifyTeacherForSessionRequest(session, teacher.user);
      }
    } catch (e) {
      console.warn('Regular session notification:', e.message);
    }

    res.status(201).json({
      success: true,
      autoAccepted: Boolean(autoAccepted),
      message: autoAccepted ? 'تم تأكيد الحصة تلقائياً ضمن أوقات المعلم المتاحة' : 'تم إرسال طلب الحصة',
      session,
    });
  } catch (error) {
    const duplicateOutcome = mapRegularBookingDuplicateError(error);
    if (duplicateOutcome) {
      return res.status(duplicateOutcome.status).json(duplicateOutcome.body);
    }
    const status = error.status || 400;
    res.status(status).json({
      error: safeErrorMessage(error, status),
      ...(typeof error.code === 'string' ? { code: error.code } : {}),
    });
  }
});

router.get('/my-sessions', protect, async (req, res) => {
  try {
    const { status, type, page = 1, limit = 10 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));

    if (isMockMode && !isDBConnected()) {
      return res.json({
        sessions: [],
        pagination: { page: pageNum, limit: limitNum, total: 0, pages: 0 },
      });
    }

    const filter = {};

    if (req.user.role === 'student') {
      // Group-circle lessons are visible only when the student is on that
      // lesson's paid roster (`attendance`), never by circle membership alone.
      filter.$or = [
        { student: req.user.id },
        { 'attendance.student': req.user.id },
      ];
    } else if (req.user.role === 'teacher') {
      const teacher = await Teacher.findOne({ user: req.user.id });
      if (!teacher) {
        return res.status(404).json({ error: 'Teacher profile not found' });
      }
      filter.teacher = teacher._id;
    } else {
      return res.status(403).json({ error: 'Access denied' });
    }


    if (status) filter.status = String(status);
    if (type) filter.type = String(type);

    const skip = (pageNum - 1) * limitNum;

    const [sessions, total] = await Promise.all([
      Session.find(filter)
        .populate('student', 'name avatar')
        .populate({
          path: 'teacher',
          select: 'personalInfo.fullName personalInfo.gender personalInfo.country personalInfo.city media.profilePhoto rating user',
          populate: { path: 'user', select: 'name avatar' }
        })
        .populate('attendance.student', 'name avatar')
        .populate('circle', 'name code status schedule timezone subscriptionPlanKey')
        .sort({ scheduledAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Session.countDocuments(filter)
    ]);

    const callerId = String(req.user.id);
    const presentedSessions = sessions.map((session) => {
      const value = typeof session.toObject === 'function' ? session.toObject() : { ...session };
      if (req.user.role === 'student') {
        delete value.earnings;
        if (Array.isArray(value.attendance)) {
          value.attendance = value.attendance.filter((entry) => {
            const sid = entry?.student?._id || entry?.student;
            return sid && String(sid) === callerId;
          });
        }
        if (Array.isArray(value.studentReports)) {
          value.studentReports = value.studentReports.filter((entry) => {
            const sid = entry?.student?._id || entry?.student;
            return sid && String(sid) === callerId;
          });
        }
        if (Array.isArray(value.studentFeedbacks)) {
          value.studentFeedbacks = value.studentFeedbacks.filter((entry) => {
            const sid = entry?.student?._id || entry?.student;
            return sid && String(sid) === callerId;
          });
        }
        if (value.teacher?.user && typeof value.teacher.user === 'object') {
          delete value.teacher.user.email;
        }
      }
      const meetingVisible = meetingVisibleToRole(value, req.user.role);
      const windowState = sessionParticipantWindow(value);
      const started = Boolean(value.scheduledAt) && new Date(value.scheduledAt).getTime() <= Date.now();
      const elapsedSinceStartMs = value.scheduledAt
        ? Date.now() - new Date(value.scheduledAt).getTime()
        : -1;
      let studentRsvp = null;
      if (value.type !== 'group_circle' && value.student && Array.isArray(value.attendance)) {
        const studentIdStr = String(value.student._id || value.student);
        const rsvpEntry = value.attendance.find((entry) => {
          const sid = entry?.student?._id || entry?.student;
          return sid && String(sid) === studentIdStr;
        });
        if (rsvpEntry) {
          studentRsvp = {
            status: rsvpEntry.status || 'pending',
            excuseReason: rsvpEntry.excuseReason || '',
            excusedAt: rsvpEntry.excusedAt || null,
            eligibleForCompensation: Boolean(rsvpEntry.eligibleForCompensation),
          };
        }
      }
      const phase = !windowState.valid
        ? 'invalid'
        : Date.now() < windowState.opensAt.getTime()
          ? 'early'
          : Date.now() > windowState.closesAt.getTime()
            ? 'expired'
            : 'open';

      return {
        ...value,
        studentRsvp,
        ...(req.user.role === 'student'
          ? {
              myFeedback:
                value.type === 'group_circle'
                  ? value.studentFeedbacks?.[0] || null
                  : value.studentFeedback?.rating
                    ? value.studentFeedback
                    : null,
            }
          : {}),
        meetingAvailable: Boolean(value.meetingLink) && meetingVisible,
        meetingLink: meetingVisible ? value.meetingLink : undefined,
        lifecycle: {
          serverNow: new Date().toISOString(),
          started,
          canComplete: req.user.role === 'teacher' && value.status === 'accepted' && started,
          canMarkNoShow:
            req.user.role === 'teacher'
            && value.type !== 'group_circle'
            && value.status === 'accepted'
            && elapsedSinceStartMs >= ONE_ON_ONE_NO_SHOW_GRACE_MS
            && studentRsvp?.status !== 'excused',
          canReschedule:
            req.user.role === 'teacher'
            && value.type !== 'group_circle'
            && (value.status === 'pending' || (value.status === 'accepted' && !started)),
          joinPhase: phase,
          joinOpen: value.status === 'accepted' && windowState.within,
          opensAt: windowState.opensAt,
          closesAt: windowState.closesAt,
        },
      };
    });

    res.json({
      sessions: presentedSessions,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

async function persistAcceptedSessionAttendance(session) {
  const attendanceWriteEnabled = Boolean(mongoose.connection?.db)
    && typeof Session.updateOne === 'function';
  if (!attendanceWriteEnabled) {
    await session.save();
    return true;
  }

  const attendanceVersion = Number.isInteger(session.__v) ? session.__v : 0;
  const attendanceWrite = await Session.updateOne(
    {
      _id: session._id,
      status: 'accepted',
      $or: [
        { __v: attendanceVersion },
        ...(attendanceVersion === 0 ? [{ __v: { $exists: false } }] : []),
      ],
    },
    { $set: { attendance: session.attendance }, $inc: { __v: 1 } }
  );
  const updated = Number(attendanceWrite?.modifiedCount ?? attendanceWrite?.nModified ?? 0) === 1;
  if (updated) session.__v = attendanceVersion + 1;
  return updated;
}

router.put('/:id/attendance', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const records = Array.isArray(req.body?.records) ? req.body.records : [];
    if (!records.length) {
      return res.status(400).json({ error: 'أرسل حالة حضور طالب واحد على الأقل', code: 'ATTENDANCE_RECORDS_REQUIRED' });
    }

    const session = await Session.findById(req.params.id);
    if (!session || session.type !== 'group_circle') {
      return res.status(404).json({ error: 'الحصة الجماعية غير موجودة', code: 'GROUP_SESSION_NOT_FOUND' });
    }
    if (session.status !== 'accepted') {
      return res.status(409).json({ error: 'لا يمكن تعديل الحضور بعد إغلاق الحصة', code: 'ATTENDANCE_SESSION_CLOSED' });
    }
    if (new Date(session.scheduledAt).getTime() > Date.now()) {
      return res.status(409).json({
        error: 'تسجيل الحضور يفتح عند بداية موعد الحصة',
        code: 'ATTENDANCE_NOT_OPEN',
      });
    }

    if (req.user.role === 'teacher') {
      const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacher || String(teacher._id) !== String(session.teacher)) {
        return res.status(403).json({ error: 'غير مصرح بتعديل حضور هذه الحلقة' });
      }
    }

    const rosterIds = new Set(
      (session.attendance || [])
        .filter((entry) => entry.student)
        .map((entry) => String(entry.student?._id || entry.student))
    );

    for (const record of records) {
      const studentId = String(record?.studentId || '');
      const status = String(record?.status || '');
      if (!rosterIds.has(studentId)) {
        return res.status(400).json({ error: 'الطالب غير موجود في كشف هذه الحصة', code: 'ATTENDANCE_STUDENT_NOT_IN_ROSTER' });
      }
      if (!['attended', 'absent'].includes(status)) {
        return res.status(400).json({ error: 'حالة الحضور يجب أن تكون حضر أو غاب', code: 'ATTENDANCE_STATUS_INVALID' });
      }

      const entry = session.attendance.find(
        (item) => item.student && String(item.student?._id || item.student) === studentId
      );
      if (!entry) continue;

      if (status === 'absent' && entry.status === 'excused' && entry.eligibleForCompensation) {
        continue;
      }

      entry.status = status;
      if (status === 'attended') {
        entry.eligibleForCompensation = false;
        entry.excuseReason = undefined;
        entry.excusedAt = undefined;
      }
    }

    if (!(await persistAcceptedSessionAttendance(session))) {
      return res.status(409).json({
        error: 'Session changed while saving attendance. Refresh and retry.',
        code: 'ATTENDANCE_SESSION_CHANGED',
      });
    }
    await session.populate('attendance.student', req.user.role === 'admin' ? 'name email avatar' : 'name avatar');

    return res.json({
      success: true,
      attendance: session.attendance,
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل تحديث الحضور' });
  }
});

router.put('/:id/respond', protect, authorize('teacher'), async (req, res) => {
  try {
    const { action, rescheduledDate, rescheduleTimezone, reason } = req.body;

    if (!['accept', 'reject', 'reschedule'].includes(action)) {
      return res.status(400).json({ error: 'Invalid session response action' });
    }

    const teacher = await Teacher.findOne({ user: req.user.id });

    if (!teacher) {
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const session = await Session.findOne({
      _id: req.params.id,
      teacher: teacher._id
    });

    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }

    // Pending requests can be accepted, rejected, or rescheduled.
    // Accepted upcoming 1-on-1 sessions can also be rescheduled by the teacher
    // (creating a new pending proposal for the student so credits stay protected).
    const allowAcceptedReschedule =
      action === 'reschedule'
      && session.status === 'accepted'
      && session.type !== 'group_circle';

    if (session.status !== 'pending' && !allowAcceptedReschedule) {
      if (action === 'accept' && session.status === 'accepted') {
        return res.json({ success: true, session, alreadyAccepted: true });
      }
      return res.status(409).json({
        error: 'لا يمكن تعديل قرار الحصة بعد تغيّر حالتها',
        code: 'SESSION_ALREADY_DECIDED',
        status: session.status,
      });
    }

    if (action === 'accept') {
      // A teacher-proposed new time must leave the student the full early-excuse
      // window (>= 6h, credit preserved). Otherwise a teacher could propose an
      // imminent slot and immediately self-accept it, trapping the credit.
      if (session.rescheduledFrom
          && new Date(session.scheduledAt).getTime() - Date.now() < MIN_RESCHEDULED_ACCEPT_LEAD_MS) {
        return res.status(409).json({
          error: 'لا يمكن اعتماد موعد مُعاد جدولته يبدأ خلال أقل من 6 ساعات؛ اقترح موعداً أبعد',
          code: 'RESCHEDULE_TOO_SOON',
        });
      }
      session.status = 'accepted';
      const provider = req.body.provider || process.env.DEFAULT_MEETING_PROVIDER || 'livekit';
      meetingService.attachToSession(session, provider);
    } else if (action === 'reject') {
      session.status = 'rejected';
      session.cancellationReason = reason;
      if (session.type === 'trial' && canWriteTrialRequest()) {
        await TrialRequest.updateOne(
          { scheduledSession: session._id, status: 'scheduled' },
          { $set: { status: 'cancelled' } }
        ).catch(() => {});
      }
    } else if (action === 'reschedule') {
      const timezone = safeTimeZone(
        rescheduleTimezone
        || session.timezone
        || teacher.availabilityTimezone
        || 'Africa/Cairo'
      );
      const proposedDate = parseRequestedDateTime(rescheduledDate, timezone);
      if (!proposedDate || proposedDate.getTime() <= Date.now()) {
        return res.status(400).json({
          error: 'A valid future reschedule date is required',
          code: 'INVALID_RESCHEDULE_TIME',
          timezone,
        });
      }
      if (proposedDate.getTime() - Date.now() < MIN_RESCHEDULE_PROPOSAL_LEAD_MS) {
        return res.status(400).json({
          error: 'يجب أن يكون الموعد المقترح بعد 12 ساعة على الأقل ليتمكن الطالب من الاعتذار مع الاحتفاظ برصيده',
          code: 'RESCHEDULE_TOO_SOON',
          timezone,
        });
      }

      const slotValidation = await validateBookingSlot({
        teacher,
        scheduledAt: rescheduledDate,
        timezone,
        duration: session.duration || 60,
        excludeSessionId: session._id,
        ignoreMinNotice: true,
      });
      if (!slotValidation.ok) {
        return res.status(slotValidation.status || 409).json({
          error: slotValidation.error,
          code: slotValidation.code || 'TEACHER_UNAVAILABLE',
          teacherTimezone: slotValidation.teacherTimezone || timezone,
        });
      }

      const source = session.toObject();
      delete source._id;
      delete source.createdAt;
      delete source.updatedAt;
      delete source.meetingLink;
      delete source.recordingUrl;

      const previousStatus = session.status;
      const previousCancellationReason = session.cancellationReason;
      session.status = 'cancelled';
      session.cancellationReason = 'Rescheduled';
      await session.save();

      let newSession;
      try {
        newSession = await Session.create({
          ...source,
          scheduledAt: proposedDate,
          timezone,
          status: 'pending',
          rescheduledFrom: session._id,
          cancellationReason: undefined,
        });
        if (session.type === 'trial' && canWriteTrialRequest()) {
          await TrialRequest.updateOne(
            { scheduledSession: session._id },
            { $set: { scheduledSession: newSession._id, preferredDate: proposedDate } }
          ).catch(() => {});
        }
      } catch (createErr) {
        session.status = previousStatus;
        session.cancellationReason = previousCancellationReason;
        await session.save().catch(() => {});
        throw createErr;
      }

      try {
        const arTime = proposedDate.toLocaleString('ar-EG', { timeZone: timezone });
        const enTime = proposedDate.toLocaleString('en-US', { timeZone: timezone });
        const payload = {
          type: 'session-rescheduled',
          title: { ar: 'اقتراح موعد جديد للحصة', en: 'New session time proposed' },
          message: {
            ar: `اقترح المعلم موعدًا جديدًا: ${arTime} (${timezone})`,
            en: `Your tutor proposed a new time: ${enTime} (${timezone})`,
          },
          data: {
            session: newSession._id,
            actionUrl: `/student/dashboard?tab=${newSession.type === 'trial' ? 'trials' : 'sessions'}&session=${newSession._id}`,
          },
          priority: 'high',
        };
        await notifyUser(session.student, payload);
        await notifyGuardiansForStudent(session.student, {
          ...payload,
          data: {
            ...payload.data,
            actionUrl: `/guardian/dashboard?child=${encodeURIComponent(String(session.student))}`,
            metadata: {
              studentId: String(session.student),
              sessionId: String(session._id),
            },
          },
        });
      } catch (e) {
        console.warn('Session reschedule notification:', e.message);
      }

      return res.json({ success: true, session: newSession });
    }

    await session.save();

    try {
      if (action === 'accept') {
        await notifySessionAccepted(session, session.student, session.meetingLink);
      } else if (action === 'reject') {
        const payload = {
          type: 'session-rejected',
          title: { ar: 'تم رفض الحصة', en: 'Session rejected' },
          message: {
            ar: reason || 'لم يتم قبول طلب الحصة',
            en: reason || 'Your session request was not accepted',
          },
          data: {
            session: session._id,
            actionUrl: `/student/dashboard?tab=${session.type === 'trial' ? 'trials' : 'sessions'}`,
          },
        };
        await notifyUser(session.student, payload);
        await notifyGuardiansForStudent(session.student, {
          ...payload,
          data: {
            ...payload.data,
            actionUrl: `/guardian/dashboard?child=${encodeURIComponent(String(session.student))}`,
            metadata: {
              studentId: String(session.student),
              sessionId: String(session._id),
            },
          },
        });
      }
    } catch (e) {
      console.warn('Session respond notification:', e.message);
    }

    res.json({ success: true, session });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

// Teacher marks an accepted 1-on-1 session as student no-show after the 15-minute grace window.
// Releases the active regular booking lock so the student can book again without admin intervention.
router.post('/:id/no-show', protect, authorize('teacher'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid session id' });
    }

    const teacher = await Teacher.findOne({ user: req.user.id });
    if (!teacher) {
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const session = await Session.findOne({
      _id: req.params.id,
      teacher: teacher._id,
    });
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }

    if (session.type === 'group_circle') {
      return res.status(400).json({
        error: 'لحصص الحلقات الجماعية استخدم سجل حضور الطلاب الفردي لكل طالب',
        code: 'ONE_ON_ONE_NO_SHOW_ONLY',
      });
    }

    if (session.status === 'no-show') {
      return res.json({ success: true, session, alreadyMarked: true, bookingLockReleased: true });
    }

    if (session.status !== 'accepted') {
      return res.status(409).json({
        error: 'يمكن تسجيل غياب الطالب للحصص المقبولة فقط',
        code: 'SESSION_NOT_ACCEPTED',
        status: session.status,
      });
    }

    const scheduledMs = session.scheduledAt ? new Date(session.scheduledAt).getTime() : 0;
    const elapsedMs = Date.now() - scheduledMs;
    if (!scheduledMs || elapsedMs < ONE_ON_ONE_NO_SHOW_GRACE_MS) {
      const remainingMinutes = Math.max(1, Math.ceil((ONE_ON_ONE_NO_SHOW_GRACE_MS - elapsedMs) / 60000));
      return res.status(409).json({
        error: `يمكن تسجيل غياب الطالب بعد مرور 15 دقيقة على بداية الحصة (متبقي ${remainingMinutes} دقيقة)`,
        code: 'NO_SHOW_TOO_EARLY',
        remainingMinutes,
      });
    }

    const studentIdStr = session.student ? String(session.student) : '';
    const existingEntry = studentIdStr
      ? (session.attendance || []).find((a) => String(a?.student?._id || a?.student || '') === studentIdStr)
      : null;
    if (existingEntry?.status === 'excused') {
      return res.status(409).json({
        error: 'الطالب اعتذر مسبقاً عن هذه الحصة؛ لا يمكن تسجيلها كغياب بدون عذر',
        code: 'SESSION_ALREADY_EXCUSED',
      });
    }

    const cleanReason = String(req.body?.reason || '').trim().slice(0, 400);
    session.status = 'no-show';
    session.cancellationReason = cleanReason || 'غياب الطالب عن الحصة (No-Show)';

    if (session.student) {
      if (!Array.isArray(session.attendance)) session.attendance = [];
      if (existingEntry) {
        existingEntry.status = 'absent';
      } else {
        session.attendance.push({ student: session.student, status: 'absent' });
      }
    }

    await session.save();

    if (session.type === 'trial' && canWriteTrialRequest()) {
      await TrialRequest.updateOne(
        { scheduledSession: session._id, status: { $in: ['pending', 'scheduled'] } },
        { $set: { status: 'no_show' } }
      ).catch(() => {});
    }

    // Close any open LiveSession room when marking no-show
    if (Boolean(mongoose.connection?.db)) {
      try {
        const LiveSession = require('../models/LiveSession');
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

    try {
      if (session.student) {
        const payload = {
          type: 'session-no-show',
          title: { ar: 'تسجيل غياب عن الحصة', en: 'Missed session recorded' },
          message: {
            ar: 'سجّل المعلم عدم حضورك للحصة بعد انتهاء مهلة الانتظار. يمكنك حجز موعد جديد الآن.',
            en: 'Your teacher recorded a no-show after the waiting grace window. You can book a new slot now.',
          },
          data: {
            session: session._id,
            actionUrl: `/student/dashboard?tab=${session.type === 'trial' ? 'trials' : 'sessions'}`,
          },
          priority: 'high',
        };
        await notifyUser(session.student, payload);
        await notifyGuardiansForStudent(session.student, {
          ...payload,
          data: {
            ...payload.data,
            actionUrl: `/guardian/dashboard?child=${encodeURIComponent(String(session.student))}`,
            metadata: {
              studentId: String(session.student),
              sessionId: String(session._id),
            },
          },
        });
      }
    } catch (e) {
      console.warn('No-show notification:', e.message);
    }

    return res.json({
      success: true,
      session,
      bookingLockReleased: true,
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.put('/:id/complete', protect, authorize('teacher'), async (req, res) => {
  try {
    const { evaluation } = req.body;
    const teacher = await Teacher.findOne({ user: req.user.id });

    if (!teacher) {
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const session = await Session.findOne({
      _id: req.params.id,
      teacher: teacher._id,
      status: { $in: ['accepted', 'completed'] },
    });

    if (!session) {
      return res.status(404).json({ error: 'Session not found or unavailable for completion' });
    }

    const HOURLY_RATE = Number(session.agreedHourlyRate ?? teacher.hourlyRate ?? 50);
    const sessionDuration = Math.max(1, Number(session.duration || 60));
    const SESSION_RATE = calculateSessionEarning(HOURLY_RATE, sessionDuration);
    const scheduledAt = new Date(session.scheduledAt);
    const now = new Date();

    if (scheduledAt.getTime() > now.getTime()) {
      return res.status(409).json({
        error: 'لا يمكن إنهاء الحصة قبل موعد بدايتها',
        code: 'SESSION_NOT_STARTED',
        scheduledAt: session.scheduledAt,
      });
    }

    if (session.type === 'group_circle') {
      const unresolved = (session.attendance || []).filter((entry) => (
        ['pending', 'confirmed'].includes(String(entry.status || 'pending'))
      ));
      if (unresolved.length) {
        return res.status(409).json({
          error: 'حدّد حضر أو غاب لكل طالب قبل إنهاء الحصة',
          code: 'ATTENDANCE_INCOMPLETE',
          unresolvedStudentIds: unresolved.map((entry) => String(entry.student?._id || entry.student)),
        });
      }
      if (session.status !== 'completed') {
        const attendedCount = (session.attendance || []).filter((entry) => entry.status === 'attended').length;
        if (attendedCount === 0) {
          return res.status(409).json({
            error: 'لا يمكن للمعلم إتمام حصة جماعية بدون حضور فعلي لأي طالب',
            code: 'SESSION_ATTENDANCE_NOT_ELIGIBLE',
          });
        }
      }
    }

    const blockedAttendance = session.student
      ? session.attendance?.find((entry) => (
          entry.student
          && String(entry.student) === String(session.student)
          && ['absent', 'excused'].includes(entry.status)
        ))
      : null;

    if (session.status !== 'completed' && blockedAttendance) {
      return res.status(409).json({
        error: 'لا يمكن اعتماد الحصة كحصة مكتملة لأن حالة الطالب غياب/اعتذار',
        code: 'SESSION_ATTENDANCE_NOT_ELIGIBLE',
        attendanceStatus: blockedAttendance.status,
      });
    }

    const wasAlreadyCompleted = session.status === 'completed';

    if (!wasAlreadyCompleted) {
      session.status = 'completed';
      session.teacherEvaluation = evaluation || {};
      session.earnings.amount = SESSION_RATE;
      session.earnings.status = 'pending';
      if (typeof session.validate === 'function') {
        await session.validate();
      }
    }

    // Atomically claim the accepted -> completed transition (after the
    // evaluation validated) so concurrent "complete" clicks cannot both run
    // settlement side effects and dispatch duplicate completion notifications.
    const atomicClaimEnabled = !wasAlreadyCompleted
      && Boolean(mongoose.connection?.db)
      && typeof Session.updateOne === 'function';
    if (atomicClaimEnabled) {
      const completionVersion = Number.isInteger(session.__v) ? session.__v : 0;
      const claim = await Session.updateOne(
        {
          _id: session._id,
          status: 'accepted',
          $or: [
            { __v: completionVersion },
            ...(completionVersion === 0 ? [{ __v: { $exists: false } }] : []),
          ],
        },
        { $set: { status: 'completed' } }
      );
      if (!claim?.modifiedCount) {
        return res.status(409).json({
          error: 'تمت معالجة إنهاء هذه الحصة بالفعل',
          code: 'SESSION_COMPLETION_IN_PROGRESS',
        });
      }
    }

    let subscriptionUsage = null;
    try {
      subscriptionUsage = (session.type === 'regular' || session.type === 'group_circle')
        ? await settleSubscriptionUsageForSession(session)
        : null;
      if (!wasAlreadyCompleted) {
        await session.save();
      }
    } catch (completionError) {
      if (atomicClaimEnabled) {
        // Release the claim so the teacher can retry instead of leaving a
        // "completed" lesson without its evaluation and earning.
        await Session.updateOne(
          { _id: session._id, status: 'completed' },
          { $set: { status: 'accepted' } }
        ).catch(() => {});
      }
      throw completionError;
    }

    let trialReportPayload = null;
    if (!wasAlreadyCompleted) {
      if (session.type === 'trial') {
        const validLevels = ['beginner', 'intermediate', 'advanced', 'ijazah'];
        const validTracks = ['memorization', 'tajweed_ijazah', 'kids_foundation'];
        const validPlans = ['focused', 'mini', 'private', 'private_intensive'];
        const recLevel = validLevels.includes(evaluation?.recommendedLevel) ? evaluation.recommendedLevel : undefined;
        const recTrack = validTracks.includes(evaluation?.recommendedTrack) ? evaluation.recommendedTrack : undefined;
        const recPlan = validPlans.includes(String(evaluation?.recommendedPlanKey || '').trim())
          ? String(evaluation.recommendedPlanKey).trim()
          : undefined;
        const recSessions = [4, 8, 12, 24].includes(Number(evaluation?.recommendedSessionsPerMonth))
          ? Number(evaluation.recommendedSessionsPerMonth)
          : undefined;
        const recStrengths = String(evaluation?.strengths || '').trim().slice(0, 400);
        const recMilestone = String(evaluation?.nextMilestone || '').trim().slice(0, 300);

        if (session.student && (recLevel || recTrack)) {
          const userUpdate = {};
          if (recLevel) userUpdate.currentLevel = recLevel;
          if (recTrack) userUpdate.preferredTrack = recTrack;
          await User.findByIdAndUpdate(session.student, { $set: userUpdate }).catch(() => {});
        }
        try {
          const TrialRequest = require('../models/TrialRequest');
          const updatedTrial = await TrialRequest.findOneAndUpdate(
            { scheduledSession: session._id },
            {
              $set: {
                status: 'completed',
                'assessment.evaluatedBy': teacher._id,
                ...(recLevel ? { 'assessment.level': recLevel } : {}),
                ...(recTrack ? { 'assessment.recommendedTrack': recTrack } : {}),
                ...(recPlan ? { 'assessment.recommendedPlanKey': recPlan } : {}),
                ...(recSessions ? { 'assessment.recommendedSessionsPerMonth': recSessions } : {}),
                ...(recStrengths ? { 'assessment.strengths': recStrengths } : {}),
                ...(recMilestone ? { 'assessment.nextMilestone': recMilestone } : {}),
                ...(evaluation?.overallNotes ? { 'assessment.notes': String(evaluation.overallNotes).slice(0, 2000) } : {}),
                'assessment.evaluatedAt': new Date(),
              },
            },
            { new: true }
          );
          if (updatedTrial?._id) {
            const trialsMod = require('./trials');
            const reportUrl = typeof trialsMod.buildTrialTrackingUrl === 'function'
              ? trialsMod.buildTrialTrackingUrl(updatedTrial._id)
              : '';
            const whatsappSummary = typeof trialsMod.buildPostTrialWhatsappSummary === 'function'
              ? trialsMod.buildPostTrialWhatsappSummary({
                  trial: {
                    ...(updatedTrial.toObject ? updatedTrial.toObject() : updatedTrial),
                    assignedTeacher: teacher,
                  },
                  reportUrl,
                  locale: 'ar',
                })
              : '';
            trialReportPayload = {
              trialId: String(updatedTrial._id),
              referenceNumber: updatedTrial.referenceNumber || '',
              reportUrl,
              whatsappSummary,
            };
            const { deliverTrialAssessmentReady } = require('../services/trialLifecycle');
            const closingOffer = typeof trialsMod.buildPostTrialClosingOffer === 'function'
              ? trialsMod.buildPostTrialClosingOffer({
                  trial: {
                    ...(updatedTrial.toObject ? updatedTrial.toObject() : updatedTrial),
                    assignedTeacher: teacher,
                  },
                  countryCode: String(updatedTrial.interestedCountryCode || updatedTrial.country || 'EG').trim().toUpperCase().slice(0, 2) || 'EG',
                })
              : null;
            void deliverTrialAssessmentReady(
              {
                ...(updatedTrial.toObject ? updatedTrial.toObject() : updatedTrial),
                assignedTeacher: teacher,
              },
              { reportUrl, closingOffer }
            ).catch((deliverErr) => console.warn('[sessions] trial assessment delivery warning:', deliverErr?.message || deliverErr));
          }
        } catch { /* ignore if no TrialRequest */ }
      }

      const validHomeworks = Array.isArray(evaluation?.assignedHomework)
        ? evaluation.assignedHomework.filter((hw) => String(hw?.description || '').trim())
        : [];
      if (session.student && validHomeworks.length && (Boolean(mongoose.connection?.db) || TeacherTask.create !== mongoose.Model.create)) {
        const alreadyHasTasks = typeof TeacherTask.exists === 'function'
          ? await TeacherTask.exists({ session: session._id })
          : false;
        if (!alreadyHasTasks) {
          const typeTitles = {
            memorization: 'حفظ جديد',
            'review-recent': 'مراجعة قريبة',
            'review-far': 'مراجعة بعيدة',
            audio: 'تسجيل صوتي',
            test: 'اختبار',
          };
          for (const hw of validHomeworks) {
            const rawType = String(hw.type || '').trim();
            const mappedType = rawType === 'review' ? 'review-recent' : rawType;
            const taskType = ['memorization', 'review-recent', 'review-far', 'audio', 'test'].includes(mappedType)
              ? mappedType
              : 'memorization';
            const parsedDue = hw.dueDate ? new Date(hw.dueDate) : undefined;
            await TeacherTask.create({
              teacher: teacher._id,
              student: session.student,
              session: session._id,
              type: taskType,
              title: typeTitles[taskType] || 'واجب الحصة',
              description: String(hw.description).trim().slice(0, 1500),
              dueDate: parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : undefined,
            });
          }
          const hwDesc = String(validHomeworks[0].description).trim().slice(0, 140);
          await notifyUser(session.student, {
            type: 'homework-assigned',
            title: { ar: 'واجب جديد بعد الحصة', en: 'New post-session homework' },
            message: {
              ar: hwDesc,
              en: hwDesc,
            },
            data: {
              actionUrl: '/student/dashboard?tab=homework',
              metadata: { sessionId: String(session._id) },
            },
            priority: 'normal',
          }).catch(() => {});
          const studentQuery = User.findById(session.student);
          const studentSelected = studentQuery && typeof studentQuery.select === 'function'
            ? studentQuery.select('name')
            : studentQuery;
          const studentDoc = await Promise.resolve(
            studentSelected && typeof studentSelected.lean === 'function' ? studentSelected.lean() : studentSelected
          ).catch(() => null);
          const childNameAr = String(studentDoc?.name || '').trim() || 'طفلك';
          const childNameEn = String(studentDoc?.name || '').trim() || 'your child';
          const childIdStr = String(session.student);
          await notifyGuardiansForStudent(session.student, {
            type: 'homework-assigned',
            title: {
              ar: `واجب جديد لـ ${childNameAr} بعد الحصة`,
              en: `New post-session homework for ${childNameEn}`,
            },
            message: {
              ar: hwDesc,
              en: hwDesc,
            },
            data: {
              actionUrl: `/guardian/dashboard?child=${encodeURIComponent(childIdStr)}&tab=homework`,
              metadata: { sessionId: String(session._id), studentId: childIdStr },
            },
            priority: 'normal',
          }).catch(() => {});
        }
      }
    }

    // Ledger is the canonical source of truth for all new teacher earnings.
    const attendedGroupCount = (session.attendance || []).filter((entry) => entry.status === 'attended').length;
    await ensureSessionEarning({
      sessionId: session._id,
      teacherId: teacher._id,
      amount: session.earnings?.amount || SESSION_RATE,
      currency: 'EGP',
      attendeesCount: session.student ? 1 : Math.max(1, attendedGroupCount),
      notes: session.type === 'trial'
        ? 'حصة تجريبية مكتملة'
        : session.type === 'group_circle'
          ? 'حصة جماعية مكتملة'
          : 'حصة منتظمة مكتملة',
    });

    // Keep non-financial teacher counters deterministic and retry-safe.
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

    // Ensure any linked live classroom is immediately marked ended so learners disconnect cleanly
    try {
      const LiveSession = require('../models/LiveSession');
      if (Boolean(mongoose.connection?.db) || LiveSession.findOne !== mongoose.Model.findOne) {
        const linkedLive = await LiveSession.findOne({ session: session._id });
        if (linkedLive) {
          const { applyHostStatePatch } = require('../services/classroomStateService');
          const endedState = applyHostStatePatch(linkedLive.classroomState, {
            controls: { sessionEnded: true, endedAtMs: Date.now() },
          });
          linkedLive.isLive = false;
          linkedLive.endedAt = linkedLive.endedAt || new Date();
          linkedLive.classroomState = endedState;
          if (typeof linkedLive.markModified === 'function') linkedLive.markModified('classroomState');
          if (typeof linkedLive.save === 'function') {
            await linkedLive.save();
          } else if (linkedLive._id && typeof LiveSession.updateOne === 'function') {
            await LiveSession.updateOne(
              { _id: linkedLive._id },
              { $set: { isLive: false, endedAt: linkedLive.endedAt, classroomState: endedState } }
            ).catch(() => {});
          }
          const lkKey = process.env.LIVEKIT_API_KEY || '';
          const lkSecret = process.env.LIVEKIT_API_SECRET || '';
          const lkUrl = process.env.LIVEKIT_URL || '';
          if (linkedLive.roomId && lkKey && lkSecret && lkUrl && !lkUrl.includes('.example.')) {
            const { RoomServiceClient } = require('livekit-server-sdk');
            const httpUrl = lkUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
            const svc = new RoomServiceClient(httpUrl, lkKey, lkSecret);
            await Promise.race([
              svc.deleteRoom(String(linkedLive.roomId)),
              new Promise((r) => setTimeout(r, 1200)),
            ]).catch(() => {});
          }
        }
      }
    } catch {
      // Non-blocking if LiveSession is unavailable in unit tests
    }

    if (wasAlreadyCompleted) {
      return res.json({
        success: true,
        session,
        subscriptionUsage,
        alreadyCompleted: true,
        message: 'الحصة مكتملة بالفعل وتم التحقق من استحقاقها المالي',
      });
    }

    const { processReferralFirstSession } = require('./referrals');
    if (session.student) {
      processReferralFirstSession(session.student.toString()).catch(() => {});
    } else if (session.type === 'group_circle') {
      for (const entry of session.attendance || []) {
        if (entry.student && entry.status === 'attended') {
          processReferralFirstSession(String(entry.student)).catch(() => {});
        }
      }
    }

    try {
      const isTrial = session.type === 'trial';
      const trialUsed = isTrial
        ? await Session.countDocuments({
            student: session.student,
            type: 'trial',
            status: { $in: TRIAL_CONSUMING_STATUSES },
          })
        : 0;
      const trialRemaining = isTrial
        ? Math.max(0, MAX_TRIAL_SESSIONS_PER_STUDENT - trialUsed)
        : 0;
      const payload = {
        type: 'session-completed',
        title: {
          ar: isTrial ? 'اكتملت حصتك التجريبية' : 'اكتملت حصتك',
          en: isTrial ? 'Your trial session is complete' : 'Your session is complete',
        },
        message: {
          ar: isTrial
            ? (trialRemaining > 0
              ? `أحسنت. يمكنك الاشتراك والاستمرار مع نفس المعلم، أو استخدام ${trialRemaining} حصة تجريبية متبقية مع معلمين آخرين.`
              : 'أحسنت. استخدمت حصصك التجريبية الثلاث. اشترك الآن للاستمرار مع المعلم المناسب.')
            : 'تم تسجيل الحصة كمكتملة ويمكنك مراجعة التقييم والواجب.',
          en: isTrial
            ? (trialRemaining > 0
              ? `You can subscribe and continue with this tutor, or use your ${trialRemaining} remaining trial session(s) with other tutors.`
              : 'You have used all three trial sessions. Subscribe to continue with your tutor.')
            : 'The session is complete. Review your evaluation and homework.',
        },
        data: {
          session: session._id,
          rateSessionId: String(session._id),
          teacherId: String(teacher._id),
          actionUrl: isTrial
            ? `/student/dashboard?tab=trials&postTrial=${session._id}&rateSession=${session._id}`
            : `/student/dashboard?tab=sessions&rateSession=${session._id}`,
          ...(isTrial ? {
            trialAllowance: {
              limit: MAX_TRIAL_SESSIONS_PER_STUDENT,
              used: trialUsed,
              remaining: trialRemaining,
            },
          } : {}),
        },
        priority: 'high',
      };

      if (session.student) {
        await notifyUser(session.student, payload);
        await notifyGuardiansForStudent(session.student, {
          ...payload,
          title: {
            ar: isTrial ? 'اكتملت الحصة التجريبية للطالب' : 'اكتملت حصة الطالب',
            en: isTrial ? 'Student trial session completed' : 'Student session completed',
          },
          data: { ...payload.data, actionUrl: '/guardian/dashboard' },
        });
        if (!wasAlreadyCompleted) {
          const { publishAutomatedConversationCard } = require('../services/chatService');
          const ev = evaluation || session.teacherEvaluation || {};
          publishAutomatedConversationCard({
            teacherDoc: teacher,
            studentId: session.student,
            senderUserId: req.user.id,
            senderName: teacher?.personalInfo?.fullName || req.user.name || 'المعلم',
            kind: 'session_summary',
            clientId: `sess_sum_${String(session._id)}`,
            activityCard: {
              cardType: 'session_summary',
              sessionId: session._id,
              title: isTrial ? 'ملخص الحصة التجريبية المكتملة' : 'ملخص إنجاز الحصة القرآنية',
              surahRecited: String(ev.surahRecited || '').slice(0, 120),
              fromAyah: Number(ev.fromAyah) || null,
              toAyah: Number(ev.toAyah) || null,
              memorizationScore: ev.memorization ? Math.min(10, Number(ev.memorization) * 2) : null,
              tajweedScore: ev.tajweed ? Math.min(10, Number(ev.tajweed) * 2) : null,
              nextHomework: String(ev.nextHomework || '').slice(0, 500),
              notes: String(ev.overallNotes || '').slice(0, 800),
            },
          }).catch(() => {});
        }
      } else if (session.type === 'group_circle') {
        const studentIds = [...new Set(
          (session.attendance || [])
            .filter((entry) => entry.student)
            .map((entry) => String(entry.student))
        )];

        await Promise.allSettled(
          studentIds.flatMap((studentId) => ([
            notifyUser(studentId, {
              ...payload,
              title: { ar: 'اكتملت حصة الحلقة', en: 'Circle session completed' },
              message: {
                ar: 'تم تسجيل حصة الحلقة كمكتملة وتحديث رصيد حصصك حسب حالة الحضور.',
                en: 'The circle session was completed and your session balance was updated based on attendance.',
              },
              data: { ...payload.data, actionUrl: `/student/dashboard?tab=sessions&rateSession=${session._id}` },
            }),
            notifyGuardiansForStudent(studentId, {
              ...payload,
              title: { ar: 'اكتملت حصة الحلقة للطالب', en: 'Student circle session completed' },
              message: {
                ar: 'تم تسجيل حصة الحلقة كمكتملة وتحديث رصيد الطالب حسب الحضور.',
                en: 'The circle session was completed and the learner balance was updated based on attendance.',
              },
              data: { ...payload.data, actionUrl: '/guardian/dashboard' },
            }),
          ]))
        );
      }
    } catch (e) {
      console.warn('Session completion notification:', e.message);
    }

    return res.json({
      success: true,
      session,
      subscriptionUsage,
      ...(trialReportPayload ? { trialReport: trialReportPayload } : {}),
    });
  } catch (error) {
    const status = error.status || 400;
    return res.status(status).json({ error: safeErrorMessage(error, status), ...(error.code ? { code: error.code } : {}) });
  }
});

router.put('/:id/feedback', protect, authorize('student'), async (req, res) => {
  try {
    const { rating, comment, wouldContinue } = req.body;
    const numericRating = Number(rating);
    if (!Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
      return res.status(400).json({ error: 'التقييم يجب أن يكون بين 1 و 5' });
    }
    const cleanComment = comment ? String(comment).trim().slice(0, 1000) : '';
    const cleanWouldContinue = typeof wouldContinue === 'boolean' ? wouldContinue : undefined;

    const session = await Session.findOne({
      _id: req.params.id,
      status: { $in: ['accepted', 'completed'] },
    });

    if (!session || !(await sessionIncludesStudent(session, req.user.id))) {
      return res.status(404).json({ error: 'Completed session not found' });
    }

    if (session.status === 'accepted') {
      const hasStarted = session.scheduledAt && new Date(session.scheduledAt).getTime() <= Date.now();
      let liveEnded = false;
      if (!hasStarted) {
        try {
          const LiveSession = require('../models/LiveSession');
          if (Boolean(mongoose.connection?.db) || LiveSession.findOne !== mongoose.Model.findOne) {
            const ls = await LiveSession.findOne({ session: session._id });
            liveEnded = Boolean(ls?.endedAt || ls?.classroomState?.controls?.sessionEnded);
          }
        } catch {
          liveEnded = false;
        }
      }
      if (!hasStarted && !liveEnded) {
        return res.status(404).json({ error: 'Completed session not found' });
      }
    }

    let savedFeedback;
    if (session.type === 'group_circle') {
      if (!Array.isArray(session.studentFeedbacks)) session.studentFeedbacks = [];
      const existingIndex = session.studentFeedbacks.findIndex(
        (entry) => entry.student && String(entry.student) === String(req.user.id)
      );
      const feedback = {
        student: req.user.id,
        rating: numericRating,
        comment: cleanComment,
        wouldContinue: cleanWouldContinue,
        submittedAt: new Date(),
      };
      if (existingIndex >= 0) {
        session.studentFeedbacks[existingIndex] = feedback;
      } else {
        session.studentFeedbacks.push(feedback);
      }
      savedFeedback = feedback;
    } else {
      if (!session.student || String(session.student) !== String(req.user.id)) {
        return res.status(403).json({ error: 'Not your session' });
      }
      savedFeedback = { rating: numericRating, comment: cleanComment, wouldContinue: cleanWouldContinue };
      session.studentFeedback = savedFeedback;
    }

    await session.save();

    const sanitizedSession = {
      _id: session._id,
      type: session.type,
      status: session.status,
      scheduledAt: session.scheduledAt,
      studentFeedback: savedFeedback,
    };

    res.json({ success: true, session: sanitizedSession, studentFeedback: savedFeedback });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.get('/admin/all', protect, authorize('admin'), async (req, res) => {
  try {
    const { status, type, page = 1, limit = 20 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const filter = {};

    if (status) filter.status = String(status);
    if (type) filter.type = String(type);

    const skip = (pageNum - 1) * limitNum;

    const [sessions, total] = await Promise.all([
      Session.find(filter)
        .populate('student', 'name email')
        .populate({
          path: 'teacher',
          populate: { path: 'user', select: 'name email' }
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Session.countDocuments(filter)
    ]);

    res.json({
      sessions,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   PATCH /api/sessions/:id/attendance
// @desc    Teacher/admin final attendance manager for group sessions
// @access  Private (Teacher, Admin)
router.patch('/:id/attendance', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const session = await Session.findById(req.params.id);

    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة', code: 'SESSION_NOT_FOUND' });
    }
    if (session.type !== 'group_circle') {
      return res.status(400).json({
        error: 'إدارة الحضور الجماعي متاحة لحصص الجروب فقط',
        code: 'GROUP_ATTENDANCE_ONLY',
      });
    }
    if (session.status !== 'accepted') {
      return res.status(409).json({
        error: 'لا يمكن تعديل الحضور بعد إغلاق الحصة',
        code: 'GROUP_ATTENDANCE_LOCKED',
      });
    }
    if (session.scheduledAt && new Date(session.scheduledAt).getTime() > Date.now()) {
      return res.status(409).json({
        error: 'لا يمكن رصد الحضور النهائي قبل بدء موعد الحصة',
        code: 'SESSION_NOT_STARTED',
        scheduledAt: session.scheduledAt,
      });
    }

    if (req.user.role === 'teacher') {
      const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacher || String(session.teacher) !== String(teacher._id)) {
        return res.status(403).json({ error: 'غير مصرح بإدارة حضور هذه الحلقة' });
      }
    }

    const records = Array.isArray(req.body?.records) ? req.body.records : [];
    if (!records.length) {
      return res.status(400).json({
        error: 'أرسل حالات الحضور للطلاب',
        code: 'ATTENDANCE_RECORDS_REQUIRED',
      });
    }

    const allowed = new Set(['attended', 'absent', 'excused']);
    const rosterIds = new Set(
      (session.attendance || [])
        .filter((entry) => entry.student)
        .map((entry) => String(entry.student?._id || entry.student))
    );

    for (const record of records) {
      const studentId = String(record?.studentId || '').trim();
      const nextStatus = String(record?.status || '').trim();

      if (!rosterIds.has(studentId)) {
        return res.status(403).json({
          error: 'لا يمكن تعديل حضور طالب غير مسجل في هذه الحصة',
          code: 'ATTENDANCE_STUDENT_NOT_IN_ROSTER',
        });
      }
      if (!allowed.has(nextStatus)) {
        return res.status(400).json({
          error: 'حالة الحضور غير صحيحة',
          code: 'ATTENDANCE_STATUS_INVALID',
        });
      }

      const entry = session.attendance.find(
        (item) => item.student && String(item.student?._id || item.student) === studentId
      );
      if (!entry) continue;

      const protectedEligibleExcuse = entry.status === 'excused' && entry.eligibleForCompensation === true;

      if (nextStatus === 'attended') {
        entry.status = 'attended';
        entry.eligibleForCompensation = false;
        entry.excuseReason = '';
        entry.excusedAt = undefined;
      } else if (nextStatus === 'absent') {
        if (protectedEligibleExcuse) {
          entry.status = 'excused';
          entry.eligibleForCompensation = true;
        } else {
          entry.status = 'absent';
          entry.eligibleForCompensation = false;
          entry.excuseReason = '';
          entry.excusedAt = undefined;
        }
      } else {
        entry.status = 'excused';
        entry.excuseReason = String(record?.excuseReason || entry.excuseReason || 'اعتذار مسجل بواسطة المعلم')
          .trim()
          .slice(0, 500);
        entry.excusedAt = entry.excusedAt || new Date();
        entry.eligibleForCompensation = protectedEligibleExcuse;
      }
    }

    if (!(await persistAcceptedSessionAttendance(session))) {
      return res.status(409).json({
        error: 'تغيرت الحصة أثناء حفظ الحضور. حدّث البيانات ثم أعد المحاولة.',
        code: 'ATTENDANCE_SESSION_CHANGED',
      });
    }
    await session.populate('attendance.student', req.user.role === 'admin' ? 'name email avatar' : 'name avatar');

    return res.json({
      success: true,
      attendance: session.attendance,
      unresolved: session.attendance.filter((entry) => ['pending', 'confirmed'].includes(entry.status)).length,
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل تحديث الحضور',
      code: error.code || 'GROUP_ATTENDANCE_UPDATE_FAILED',
    });
  }
});

async function resolveRsvpStudentForCaller(session, user, requestedStudentId) {
  if (!session || !user) return { studentId: null, errorStatus: 401, errorMessage: 'غير مصرح' };

  let candidateId = requestedStudentId || null;

  if (!candidateId && user.role === 'student') {
    candidateId = user.id;
  }

  if (!candidateId && user.role === 'admin') {
    candidateId = session.student ? String(session.student) : null;
  }

  if (user.role === 'guardian') {
    const Guardian = require('../models/Guardian');
    const { hasChildPermission } = require('../utils/guardianSafeguarding');
    const guardian = await Guardian.findOne({ user: user.id, isActive: { $ne: false } }).select('children isActive').lean();
    if (!guardian) {
      return { studentId: null, errorStatus: 403, errorMessage: 'غير مصرح بتعديل حضور هذا الطالب' };
    }
    const permittedChildIds = (guardian.children || [])
      .filter((c) => c?.student && hasChildPermission(guardian, c.student, 'viewAttendance'))
      .map((c) => String(c.student));
    if (candidateId) {
      if (!permittedChildIds.includes(String(candidateId))) {
        return { studentId: null, errorStatus: 403, errorMessage: 'غير مصرح بتعديل حضور هذا الطالب' };
      }
    } else {
      for (const cid of permittedChildIds) {
        if (await sessionIncludesStudent(session, cid)) {
          candidateId = cid;
          break;
        }
      }
      if (!candidateId) {
        return { studentId: null, errorStatus: 403, errorMessage: 'غير مصرح بتعديل حضور هذا الطالب' };
      }
    }
  }

  if (!candidateId) {
    candidateId = user.id;
  }

  const belongsToSession = await sessionIncludesStudent(session, candidateId);
  if (!belongsToSession) {
    return { studentId: null, errorStatus: 403, errorMessage: 'الطالب غير مسجل في هذه الحصة' };
  }

  if (user.role !== 'admin' && user.role !== 'guardian' && String(user.id) !== String(candidateId)) {
    return { studentId: null, errorStatus: 403, errorMessage: 'غير مصرح بتعديل حضور هذا الطالب' };
  }

  return { studentId: String(candidateId), errorStatus: null, errorMessage: null };
}

// @route   GET /api/sessions/:id/rsvp
// @desc    Inspect session RSVP summary for student, guardian, or admin
// @access  Private (Student, Guardian, Admin)
router.get('/:id/rsvp', protect, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }
    const session = await Session.findById(req.params.id)
      .populate({ path: 'teacher', select: 'name user', populate: { path: 'user', select: 'name' } });
    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    const resolved = await resolveRsvpStudentForCaller(session, req.user, req.query.studentId);
    if (!resolved.studentId) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }

    const studentUser = await User.findById(resolved.studentId).select('name').lean();
    const existingEntry = (session.attendance || []).find(
      (entry) => entry?.student && String(entry.student) === String(resolved.studentId)
    );
    const diffHours = (new Date(session.scheduledAt).getTime() - Date.now()) / (1000 * 60 * 60);

    return res.json({
      sessionId: String(session._id),
      type: session.type,
      status: session.status,
      scheduledAt: session.scheduledAt,
      duration: session.duration || 60,
      timezone: session.timezone || 'Africa/Cairo',
      teacherName: session.teacher?.user?.name || session.teacher?.name || 'معلم الأكاديمية',
      studentId: resolved.studentId,
      studentName: studentUser?.name || 'الطالب',
      rsvpStatus: existingEntry?.status || 'pending',
      excuseReason: existingEntry?.excuseReason || '',
      canCompensateIfExcusedNow: diffHours >= 6,
      diffHours: Math.round(diffHours * 10) / 10,
    });
  } catch {
    return res.status(500).json({ error: 'تعذر تحميل بيانات تأكيد الحضور' });
  }
});

// @route   POST /api/sessions/:id/rsvp
// @desc    Confirm attendance or excuse absence (with 6-hour policy check)
// @access  Private (Student, Guardian, Admin)
router.post('/:id/rsvp', protect, async (req, res) => {
  try {
    const { status, excuseReason } = req.body;
    const requestedStudentId = req.body.studentId || req.query.studentId;

    if (!status || !['confirmed', 'excused'].includes(status)) {
      return res.status(400).json({ error: 'الحالة غير صالحة. يجب أن تكون confirmed أو excused' });
    }

    if (isMockMode && (!isDBConnected() || !isValidObjectId(req.params.id))) {
      const studentId = requestedStudentId || req.user.id;
      const now = new Date();
      const scheduledTime = new Date(now.getTime() + 48 * 60 * 60 * 1000);
      const diffHours = (scheduledTime.getTime() - now.getTime()) / (1000 * 60 * 60);
      const eligibleForCompensation = status === 'excused' && diffHours >= 6;

      const { setMockSessionRsvp } = require('../mockStore');
      setMockSessionRsvp(req.params.id, {
        status: status === 'confirmed' ? 'confirmed' : 'excused',
        excuseReason: excuseReason || (status === 'confirmed' ? 'تأكيد الحضور مسبقاً' : ''),
        eligibleForCompensation
      });

      return res.json({
        success: true,
        message: status === 'confirmed'
          ? 'تم تأكيد الحضور بنجاح'
          : (eligibleForCompensation
              ? 'تم قبول الاعتذار مسبقاً واحتساب حق التعويض (قبل الموعد بأكثر من 6 ساعات)'
              : 'تم تسجيل الاعتذار المتأخر (أقل من 6 ساعات - لا يشمل التعويض)'),
        status,
        eligibleForCompensation,
        compensationEligible: eligibleForCompensation,
        lateExcuse: status === 'excused' && !eligibleForCompensation,
        diffHours: Math.round(diffHours * 10) / 10,
        attendance: {
          student: studentId,
          status: status === 'confirmed' ? 'confirmed' : 'excused',
          eligibleForCompensation,
          compensationEligible: eligibleForCompensation,
          excuseReason: excuseReason || (status === 'confirmed' ? 'تأكيد الحضور مسبقاً' : '')
        }
      });
    }

    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    const session = await Session.findById(req.params.id);
    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }
    if (session.status !== 'accepted') {
      return res.status(409).json({ error: 'تأكيد الحضور والاعتذار متاح للحصص المقبولة فقط', code: 'SESSION_RSVP_NOT_OPEN' });
    }

    const resolved = await resolveRsvpStudentForCaller(session, req.user, requestedStudentId);
    if (!resolved.studentId) {
      return res.status(resolved.errorStatus).json({ error: resolved.errorMessage });
    }
    const studentId = resolved.studentId;

    const now = new Date();
    const scheduledTime = new Date(session.scheduledAt);
    if (scheduledTime.getTime() <= now.getTime()) {
      return res.status(409).json({ error: 'انتهى وقت تأكيد الحضور أو الاعتذار بعد بدء موعد الحصة', code: 'SESSION_ALREADY_STARTED' });
    }
    const diffHours = (scheduledTime.getTime() - now.getTime()) / (1000 * 60 * 60);

    let eligibleForCompensation = false;
    let lateExcuse = false;

    if (status === 'excused') {
      if (diffHours >= 6) {
        eligibleForCompensation = true;
      } else {
        lateExcuse = true;
      }
    }

    // Update or insert attendance record for this student
    if (!session.attendance) {
      session.attendance = [];
    }

    const existingIndex = session.attendance.findIndex(
      (a) => a.student && a.student.toString() === studentId.toString()
    );

    const attendanceStatus = status === 'confirmed' ? 'confirmed' : 'excused';
    const cleanReason = String(excuseReason || '').trim().slice(0, 500);

    const attendanceRecord = {
      student: studentId,
      status: attendanceStatus,
      excuseReason: cleanReason || (status === 'confirmed' ? 'تأكيد الحضور مسبقاً' : ''),
      excusedAt: status === 'excused' ? now : undefined,
      eligibleForCompensation
    };

    if (existingIndex > -1) {
      session.attendance[existingIndex].status = attendanceStatus;
      session.attendance[existingIndex].excuseReason = attendanceRecord.excuseReason;
      if (status === 'excused') {
        session.attendance[existingIndex].excusedAt = now;
        session.attendance[existingIndex].eligibleForCompensation = eligibleForCompensation;
      } else {
        session.attendance[existingIndex].excusedAt = undefined;
        session.attendance[existingIndex].eligibleForCompensation = false;
      }
    } else {
      session.attendance.push(attendanceRecord);
    }

    await session.save();

    // Update student model if exists
    const Student = require('../models/Student');
    const studentRecord = await Student.findOne({ user: studentId });
    if (studentRecord) {
      studentRecord.lastUpdate = status === 'excused' ? (eligibleForCompensation ? 'معتذر (مستحق تعويض)' : 'معتذر (متأخر)') : 'مؤكد الحضور';
      await studentRecord.save();
    }

    try {
      const [teacherDoc, studentUser] = await Promise.all([
        Teacher.findById(session.teacher).select('user').lean(),
        User.findById(studentId).select('name').lean(),
      ]);
      if (teacherDoc?.user) {
        const studentName = studentUser?.name || 'طالب';
        await notifyUser(teacherDoc.user, {
          type: 'session-reminder',
          title: {
            ar: status === 'confirmed' ? 'تأكيد حضور طالب' : 'اعتذار مسبق من طالب',
            en: status === 'confirmed' ? 'Student confirmed attendance' : 'Student advance excuse',
          },
          message: {
            ar: status === 'confirmed'
              ? `أكد ${studentName} حضوره للحصة.`
              : `اعتذر ${studentName} عن الحصة${cleanReason ? `: ${cleanReason}` : ''}.`,
            en: status === 'confirmed'
              ? `${studentName} confirmed attendance.`
              : `${studentName} submitted an advance excuse.`,
          },
          data: {
            session: session._id,
            actionUrl: '/teacher/dashboard?tab=sessions',
            metadata: { rsvpStatus: status, studentId: String(studentId), eligibleForCompensation },
          },
          priority: status === 'excused' ? 'high' : 'normal',
          channels: { inApp: { enabled: true } },
        });
      }
    } catch {
      // Non-blocking notification failure must not break student RSVP.
    }

    res.json({
      success: true,
      message: status === 'confirmed'
        ? 'تم تأكيد الحضور بنجاح'
        : (eligibleForCompensation
            ? 'تم قبول الاعتذار بنجاح ومستحق لحصة تعويضية (قبل 6 ساعات)'
            : 'تم تسجيل الاعتذار، ولكنه اعتذار متأخر (أقل من 6 ساعات قبل موعد الحصة)'),
      status,
      eligibleForCompensation,
      compensationEligible: eligibleForCompensation,
      lateExcuse,
      diffHours: Math.round(diffHours * 10) / 10
    });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

// @route   POST /api/sessions/:id/report
// @desc    Save session evaluation report and immediately dispatch WhatsApp report card
// @access  Private (Teacher, Admin)
router.post('/:id/report', protect, authorize('teacher', 'admin'), sessionReportLimiter, async (req, res) => {
  try {
    const { studentReports } = req.body;
    let session = await Session.findById(req.params.id);

    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }
    if (
      session.status !== 'completed'
      && !(session.status === 'accepted' && new Date(session.scheduledAt).getTime() <= Date.now())
    ) {
      return res.status(409).json({
        error: 'لا يمكن إرسال تقرير الحصة قبل بدء موعدها واعتمادها',
        code: 'SESSION_REPORT_NOT_READY',
      });
    }

    if (req.user.role === 'teacher') {
      const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacher || String(session.teacher) !== String(teacher._id)) {
        return res.status(403).json({ error: 'غير مصرح بكتابة تقرير لهذه الحصة' });
      }
    }

    if (studentReports !== undefined && !Array.isArray(studentReports)) {
      return res.status(400).json({ error: 'بيانات التقرير أو معرف الطالب مطلوبة' });
    }
    const reportsInput = Array.isArray(studentReports) ? studentReports : [req.body];
    if (reportsInput.length === 0) {
      return res.status(400).json({ error: 'بيانات التقرير أو معرف الطالب مطلوبة' });
    }
    const preparedReports = [];
    const recipientIds = new Set();
    const reportFields = [
      'memorizationScore', 'tajweedScore', 'surahRecited', 'fromAyah',
      'toAyah', 'nextHomework', 'notes',
    ];
    const { createReportContentFingerprint } = require('../services/sessionReportDelivery');

    for (const reportItem of reportsInput) {
      if (!reportItem || typeof reportItem !== 'object' || Array.isArray(reportItem)) {
        return res.status(400).json({ error: 'بيانات التقرير أو معرف الطالب مطلوبة' });
      }
      const studentId = String(reportItem.student || reportItem.studentId || session.student || '').trim();
      if (!isValidObjectId(studentId)) {
        return res.status(400).json({ error: 'بيانات التقرير أو معرف الطالب مطلوبة' });
      }
      if (recipientIds.has(studentId)) {
        return res.status(400).json({
          error: 'أرسل تقريراً واحداً فقط لكل طالب في الطلب',
          code: 'SESSION_REPORT_DUPLICATE_STUDENT',
        });
      }
      recipientIds.add(studentId);

      if (!(await sessionIncludesStudent(session, studentId))) {
        return res.status(403).json({ error: 'لا يمكن إضافة تقرير لطالب غير مسجل في هذه الحصة' });
      }

      const studentUser = await User.findById(studentId).select('name phone whatsappPhone guardian');
      if (!studentUser) {
        return res.status(404).json({ error: 'الطالب غير موجود' });
      }

      const memScore = reportItem.memorizationScore != null ? Number(reportItem.memorizationScore) : undefined;
      const tajScore = reportItem.tajweedScore != null ? Number(reportItem.tajweedScore) : undefined;

      const reportData = {
        student: studentId,
        memorizationScore: memScore,
        tajweedScore: tajScore,
        surahRecited: reportItem.surahRecited || '',
        fromAyah: reportItem.fromAyah ? Number(reportItem.fromAyah) : undefined,
        toAyah: reportItem.toAyah ? Number(reportItem.toAyah) : undefined,
        nextHomework: reportItem.nextHomework || reportItem.homework || '',
        notes: reportItem.notes || '',
        sentToWhatsApp: false,
        sentAt: undefined
      };
      reportData.reportVersion = createReportContentFingerprint({
        sessionId: session._id,
        studentId,
        report: reportData,
      });

      const previousReport = session.studentReports?.find(
        (entry) => String(entry.student) === studentId
      );
      const unchanged = previousReport && reportFields.every(
        (field) => String(previousReport[field] ?? '') === String(reportData[field] ?? '')
      );
      if (unchanged && previousReport.sentToWhatsApp) {
        reportData.sentToWhatsApp = true;
        reportData.sentAt = previousReport.sentAt;
      }
      preparedReports.push({ studentId, studentUser, reportData });
    }

    const nextReports = Array.from(session.studentReports || [], (entry) =>
      typeof entry.toObject === 'function' ? entry.toObject() : { ...entry }
    );
    for (const { studentId, reportData } of preparedReports) {
      const existingIdx = nextReports.findIndex(
        (entry) => String(entry.student) === studentId
      );
      if (existingIdx > -1) {
        nextReports[existingIdx] = { ...nextReports[existingIdx], ...reportData };
      } else {
        nextReports.push(reportData);
      }
    }

    const expectedVersion = Number.isInteger(session.__v) ? session.__v : null;
    const versionFilter = expectedVersion === null
      ? { $or: [{ __v: { $exists: false } }, { __v: 0 }] }
      : { __v: expectedVersion };
    const reportWrite = await Session.updateOne(
      { _id: session._id, ...versionFilter },
      { $set: { studentReports: nextReports }, $inc: { __v: 1 } },
      { runValidators: true }
    );
    if (Number(reportWrite?.modifiedCount ?? reportWrite?.nModified ?? 0) !== 1) {
      const latestSession = await Session.findById(session._id);
      const hasSameReportVersions = latestSession && preparedReports.every(({ studentId, reportData }) => (
        latestSession.studentReports?.some((entry) => (
          String(entry.student) === studentId
          && entry.reportVersion === reportData.reportVersion
        ))
      ));
      if (!hasSameReportVersions) {
        return res.status(409).json({
          error: 'تم تعديل تقرير الحصة في طلب آخر. حدّث الصفحة ثم أعد المحاولة.',
          code: 'SESSION_REPORT_CONCURRENT_UPDATE',
        });
      }
      session = latestSession;
    } else {
      session.studentReports = nextReports;
      session.__v = (expectedVersion ?? 0) + 1;
    }

    const { sendSessionReport } = require('../services/whatsapp');
    const {
      claimSessionReportDelivery,
      createReportCardClientId,
      settleSessionReportDelivery,
    } = require('../services/sessionReportDelivery');
    const { resolveGuardianOrStudentPhone } = require('../services/scheduler');
    const { publishAutomatedConversationCard } = require('../services/chatService');
    const Guardian = require('../models/Guardian');
    const markReportDelivered = async (studentId, reportData, sentAt) => {
      const result = await Session.updateOne(
        {
          _id: session._id,
          studentReports: {
            $elemMatch: {
              student: studentId,
              reportVersion: reportData.reportVersion,
            },
          },
        },
        {
          $set: {
            'studentReports.$.sentToWhatsApp': true,
            'studentReports.$.sentAt': sentAt,
          },
          $inc: { __v: 1 },
        }
      );
      const updated = Number(result?.modifiedCount ?? result?.nModified ?? 0) === 1;
      if (updated) {
        reportData.sentToWhatsApp = true;
        reportData.sentAt = sentAt;
        session.__v = Number(session.__v || 0) + 1;
      }
      return updated;
    };
    const teacherFull = session.teacher
      ? await Teacher.findById(session.teacher).select('_id user personalInfo.fullName').lean().catch(() => null)
      : null;
    const results = [];

    for (const { studentId, studentUser } of preparedReports) {
      const reportData = session.studentReports.find((entry) => String(entry.student) === studentId);
      const memScore = reportData.memorizationScore;
      const tajScore = reportData.tajweedScore;

      let whatsappDeliveryStatus = reportData.sentToWhatsApp ? 'sent' : 'pending';
      if (!reportData.sentToWhatsApp) {
        let recipientPhone = '';
        try {
          recipientPhone = await resolveGuardianOrStudentPhone(studentUser);
        } catch (phoneError) {
          console.warn('⚠️ [Session Report] Could not resolve recipient phone:', phoneError.message);
        }

        if (recipientPhone) {
          let claim = null;
          try {
            claim = await claimSessionReportDelivery({
              sessionId: session._id,
              studentId,
              report: reportData,
              recipientPhone,
            });
          } catch (claimError) {
            console.error('❌ [Session Report] Could not claim WhatsApp delivery:', claimError.message);
          }

          if (claim && !claim.acquired) {
            whatsappDeliveryStatus = claim.record.status;
            if (claim.record.status === 'sent') {
              await markReportDelivered(studentId, reportData, claim.record.sentAt || new Date());
            }
          } else if (claim?.acquired) {
            const isCurrentVersion = await Session.exists({
              _id: session._id,
              studentReports: {
                $elemMatch: {
                  student: studentId,
                  reportVersion: reportData.reportVersion,
                },
              },
            });
            let waResult = { success: false, reason: 'Report was superseded before delivery' };
            if (isCurrentVersion) {
              try {
                waResult = await sendSessionReport(session, studentUser, reportData, recipientPhone);
              } catch (waError) {
                console.error('❌ [Session Report] WhatsApp dispatch failed:', waError.message);
                waResult = { success: false, deliveryUnknown: true, reason: 'Delivery result is unknown' };
              }
            } else {
              whatsappDeliveryStatus = 'superseded';
            }

            if (waResult?.success) {
              const sentAt = new Date();
              let deliveryAcknowledged = false;
              try {
                deliveryAcknowledged = await settleSessionReportDelivery({
                  id: claim.record._id,
                  claimToken: claim.claimToken,
                  status: 'sent',
                  provider: waResult.provider || '',
                  providerMessageId: waResult.data?.messages?.[0]?.id || waResult.data?.sid || '',
                  sentAt,
                });
              } catch (settleError) {
                console.error('❌ [Session Report] Could not persist WhatsApp acknowledgment:', settleError.message);
              }
              if (deliveryAcknowledged) {
                whatsappDeliveryStatus = 'sent';
                await markReportDelivered(studentId, reportData, sentAt);
              } else {
                whatsappDeliveryStatus = 'unknown';
                try {
                  await settleSessionReportDelivery({
                    id: claim.record._id,
                    claimToken: claim.claimToken,
                    status: 'unknown',
                    provider: waResult.provider || '',
                    providerMessageId: waResult.data?.messages?.[0]?.id || waResult.data?.sid || '',
                    lastError: 'WhatsApp provider accepted the message but its acknowledgment was not persisted',
                  });
                } catch (unknownError) {
                  console.error('❌ [Session Report] Could not persist unknown WhatsApp outcome:', unknownError.message);
                }
              }
            } else {
              if (isCurrentVersion) whatsappDeliveryStatus = waResult?.deliveryUnknown ? 'unknown' : 'failed';
              try {
                await settleSessionReportDelivery({
                  id: claim.record._id,
                  claimToken: claim.claimToken,
                  status: isCurrentVersion ? whatsappDeliveryStatus : 'failed',
                  provider: waResult?.provider || '',
                  lastError: waResult?.reason || '',
                });
              } catch (settleError) {
                console.error('❌ [Session Report] Could not persist WhatsApp outcome:', settleError.message);
              }
            }
          }
        } else {
          console.warn(`⚠️ [Session Report] No phone found for student ${studentUser?.name} (${studentId})`);
        }
      }

      let deliveredToGuardianChat = false;
      if (teacherFull?._id && teacherFull?.user && (Boolean(mongoose.connection?.db) || Guardian.find !== mongoose.Model.find)) {
        try {
          const isCurrentVersion = await Session.exists({
            _id: session._id,
            studentReports: {
              $elemMatch: {
                student: studentId,
                reportVersion: reportData.reportVersion,
              },
            },
          });
          if (!isCurrentVersion) {
            results.push({
              studentId,
              studentName: studentUser?.name,
              sentToWhatsApp: reportData.sentToWhatsApp,
              whatsappDeliveryStatus,
              deliveredToGuardianChat: false,
            });
            continue;
          }
          const gQuery = Guardian.find({
            isActive: { $ne: false },
            'children.student': studentId,
          });
          const gSelected = gQuery && typeof gQuery.select === 'function' ? gQuery.select('user') : gQuery;
          const gLean = gSelected && typeof gSelected.lean === 'function' ? gSelected.lean() : gSelected;
          const guardians = await gLean;
          const summaryParts = [
            `📋 تقرير حصة ${studentUser.name || 'الطالب'}`,
            reportData.surahRecited
              ? `📖 ${reportData.surahRecited}${reportData.fromAyah ? ` (${reportData.fromAyah}-${reportData.toAyah || ''})` : ''}`
              : '',
            memScore != null || tajScore != null
              ? `⭐ الحفظ: ${memScore ?? '-'}/10 • التجويد: ${tajScore ?? '-'}/10`
              : '',
            reportData.nextHomework ? `📝 الواجب القادم: ${reportData.nextHomework}` : '',
            reportData.notes ? `💬 ملاحظة المعلم: ${reportData.notes}` : '',
          ].filter(Boolean);
          const cardText = summaryParts.join('\n');

          for (const gDoc of Array.isArray(guardians) ? guardians : []) {
            if (!gDoc?.user) continue;
            const posted = await publishAutomatedConversationCard({
              teacherDoc: teacherFull,
              studentId: String(studentId),
              guardianUserId: String(gDoc.user),
              senderUserId: String(req.user.id),
              senderName: teacherFull.personalInfo?.fullName || 'المعلم',
              kind: 'session_summary',
              text: cardText,
              clientId: createReportCardClientId({
                sessionId: session._id,
                studentId,
                guardianUserId: gDoc.user,
                report: reportData,
              }),
              activityCard: {
                cardType: 'session_summary',
                sessionId: session._id,
                title: `تقرير حصة ${studentUser.name || ''}`.trim(),
                surahRecited: reportData.surahRecited || '',
                fromAyah: reportData.fromAyah || null,
                toAyah: reportData.toAyah || null,
                memorizationScore: memScore,
                tajweedScore: tajScore,
                nextHomework: reportData.nextHomework || '',
                notes: reportData.notes || '',
              },
            });
            if (posted) deliveredToGuardianChat = true;
          }
        } catch (chatErr) {
          console.warn('⚠️ [Session Report] Guardian in-app card delivery failed:', chatErr.message);
        }
      }

      results.push({
        studentId,
        studentName: studentUser?.name,
        sentToWhatsApp: reportData.sentToWhatsApp,
        whatsappDeliveryStatus,
        deliveredToGuardianChat,
      });
    }

    let latestReports = session.studentReports;
    try {
      const latestSession = await Session.findById(session._id).select('studentReports').lean();
      if (Array.isArray(latestSession?.studentReports)) latestReports = latestSession.studentReports;
    } catch {
      // Keep the saved request snapshot if refreshing the response state fails.
    }

    res.json({
      success: true,
      message: 'تم حفظ تقرير الحصة بنجاح',
      sessionReports: latestReports,
      dispatchSummary: results
    });
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.post('/:id/accept-reschedule', protect, authorize('student'), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    const session = await Session.findOne({ _id: req.params.id, student: req.user.id });
    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    if (session.status !== 'pending' || !session.rescheduledFrom) {
      return res.status(409).json({
        error: 'لا يمكن تأكيد هذه الحصة كموعد مُعاد جدولته',
        code: 'RESCHEDULE_NOT_ACCEPTABLE',
      });
    }

    if (new Date(session.scheduledAt).getTime() <= Date.now()) {
      return res.status(400).json({
        error: 'انتهى وقت الموعد المقترح',
        code: 'RESCHEDULE_TIME_PASSED',
      });
    }

    session.status = 'accepted';
    if (!session.meetingLink) {
      meetingService.attachToSession(session, process.env.DEFAULT_MEETING_PROVIDER || 'livekit');
    }
    await session.save();

    try {
      const [teacherDoc, studentUser] = await Promise.all([
        Teacher.findById(session.teacher).select('user').lean(),
        User.findById(req.user.id).select('name').lean(),
      ]);
      const studentName = studentUser?.name || 'الطالب';
      const tz = safeTimeZone(session.timezone);
      if (teacherDoc?.user) {
        await notifyUser(teacherDoc.user, {
          type: 'session-accepted',
          title: { ar: 'وافق الطالب على الموعد الجديد', en: 'Student accepted proposed time' },
          message: {
            ar: `أكد ${studentName} الموعد المقترح (${new Date(session.scheduledAt).toLocaleString('ar-EG', { timeZone: tz })}).`,
            en: `${studentName} accepted the proposed session time.`,
          },
          data: {
            session: session._id,
            actionUrl: '/teacher/dashboard?tab=sessions',
          },
          priority: 'high',
        });
      }
      await notifyGuardiansForStudent(req.user.id, {
        type: 'session-accepted',
        title: { ar: 'تم تأكيد الموعد الجديد للحصة', en: 'Rescheduled session confirmed' },
        message: {
          ar: `تم تأكيد موعد الحصة الجديد بتاريخ ${new Date(session.scheduledAt).toLocaleString('ar-EG', { timeZone: tz })}.`,
          en: 'The proposed session time was confirmed.',
        },
        data: { session: session._id, actionUrl: '/guardian/dashboard' },
      });
    } catch {
      // Non-blocking notification failure.
    }

    return res.json({ success: true, session });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.post('/:id/cancel-request', protect, authorize('student'), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    const session = await Session.findOne({ _id: req.params.id, student: req.user.id });
    if (!session) {
      return res.status(404).json({ error: 'الحصة غير موجودة' });
    }

    if (session.status !== 'pending') {
      return res.status(409).json({
        error: 'يمكن إلغاء طلبات الحصص قيد الانتظار فقط',
        code: 'SESSION_NOT_PENDING',
      });
    }

    session.status = 'cancelled';
    session.cancellationReason = String(req.body?.reason || 'ألغى الطالب الطلب قبل الاعتماد').trim().slice(0, 500);
    await session.save();

    try {
      const [teacherDoc, studentUser] = await Promise.all([
        Teacher.findById(session.teacher).select('user').lean(),
        User.findById(req.user.id).select('name').lean(),
      ]);
      if (teacherDoc?.user) {
        const studentName = studentUser?.name || 'الطالب';
        await notifyUser(teacherDoc.user, {
          type: 'session-cancelled',
          title: { ar: 'ألغى الطالب طلب الحصة', en: 'Student cancelled session request' },
          message: {
            ar: `ألغى ${studentName} طلب الحصة المعلّق.`,
            en: `${studentName} cancelled the pending session request.`,
          },
          data: {
            session: session._id,
            actionUrl: '/teacher/dashboard?tab=requests',
          },
          priority: 'normal',
          channels: { inApp: { enabled: true } },
        });
      }
    } catch {
      // Non-blocking notification failure.
    }

    return res.json({ success: true, session });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

module.exports = router;
module.exports.SLOT_ALREADY_BOOKED_CODE = SLOT_ALREADY_BOOKED_CODE;
module.exports.mapRegularBookingSlotFailure = mapRegularBookingSlotFailure;
module.exports.mapRegularBookingDuplicateError = mapRegularBookingDuplicateError;
module.exports.validateBookingSlot = validateBookingSlot;
