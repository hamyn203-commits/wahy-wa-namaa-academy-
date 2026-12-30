const { safeErrorMessage } = require('../utils/safeError');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Guardian = require('../models/Guardian');
const User = require('../models/User');
const Student = require('../models/Student');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const LiveSession = require('../models/LiveSession');
const Progress = require('../models/Progress');
const TeacherTask = require('../models/TeacherTask');
const GuardianInvitation = require('../models/GuardianInvitation');
const StudentSubscription = require('../models/StudentSubscription');
const { canAutoRenewSubscription } = require('../services/subscriptionRenewal');
const { protect, authorize } = require('../middleware/auth');
const { createScopedRateLimiter } = require('../middleware/userRateLimit');
const { findChildAccess, hasChildPermission, requireActiveGuardianProfile } = require('../utils/guardianSafeguarding');
const { normalizePhone, maskPhone, isManagedChildEmail } = require('../utils/phone');
const { linkGuardianToStudent, expireStaleInvitations } = require('../services/guardianInvitations');
const { notifyUser } = require('../utils/notify');
const TrialRequest = require('../models/TrialRequest');
const {
  createManagedChild,
  updateManagedChildProfile,
  issueKidAccess,
  revokeKidAccess,
  graduateManagedChild,
  findManagedChildForGuardian,
  presentManagedChild,
  computeChildNextAction,
  isMinorStudent,
  MAX_CHILDREN_PER_GUARDIAN,
} = require('../services/managedChildren');

const linkChildLimiter = createScopedRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  scope: 'guardian-link-child',
  message: 'تم تجاوز عدد محاولات ربط الطالب المسموحة. حاول مجدداً بعد 15 دقيقة.',
});

const childCreateLimiter = createScopedRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  scope: 'guardian-create-child',
  message: 'تم تجاوز عدد محاولات إضافة الأبناء المسموحة. حاول مجدداً بعد ساعة.',
});

const childAccessLimiter = createScopedRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  scope: 'guardian-kid-access',
  message: 'تم تجاوز عدد محاولات إدارة دخول الطفل المسموحة. حاول مجدداً بعد 15 دقيقة.',
});

const childTrialLimiter = createScopedRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 8,
  scope: 'guardian-child-trial',
  message: 'تم تجاوز عدد طلبات الحصص التجريبية المسموحة. حاول مجدداً بعد ساعة.',
});

function respondManagedChildError(res, error, fallbackMessage) {
  return res.status(error?.status || 400).json({
    error: error?.message || fallbackMessage,
    ...(error?.code ? { code: error.code } : {}),
    ...(error?.details ? { details: error.details } : {}),
  });
}


const isDBConnected = () => mongoose.connection.readyState === 1;
const isValidObjectId = (id) => id && mongoose.Types.ObjectId.isValid(id);

function isWithinGuardianJoinWindow(sess, now = new Date()) {
  if (!sess || sess.status !== 'accepted' || !sess.scheduledAt) return false;
  const startMs = new Date(sess.scheduledAt).getTime();
  if (!Number.isFinite(startMs)) return false;
  const durationMs = Math.max(15, Number(sess.duration || 60)) * 60 * 1000;
  const nowMs = now.getTime();
  return nowMs >= startMs - 30 * 60 * 1000 && nowMs <= startMs + durationMs + 60 * 60 * 1000;
}

function resolveGuardianSessionMeetingLink(sess, liveRoomId, now = new Date()) {
  if (!liveRoomId || !isWithinGuardianJoinWindow(sess, now)) {
    return null;
  }
  return `/live/${liveRoomId}`;
}

async function countGuardianPhoneDuplicates(guardianUser, normalizedPhone) {
  const duplicateCandidates = await User.find({
    role: 'guardian',
    isActive: { $ne: false },
    $or: [
      { phoneNormalized: normalizedPhone },
      ...(guardianUser?.phone ? [{ phone: guardianUser.phone }] : []),
    ],
  }).select('_id');
  return new Set(duplicateCandidates.map((candidate) => String(candidate._id))).size;
}

async function verifyPhoneInvitationCodeRequirement(guardianUser, normalizedPhone, invitation, rawLinkCode) {
  const duplicateCount = await countGuardianPhoneDuplicates(guardianUser, normalizedPhone);
  const needsCode = duplicateCount > 1 || guardianUser?.phoneVerified !== true;
  if (!needsCode) return { ok: true };
  const submittedCode = String(rawLinkCode || '').trim().toUpperCase();
  const expectedCode = invitation?.linkCode ? String(invitation.linkCode).toUpperCase() : '';
  const codesMatch = Boolean(
    submittedCode
    && expectedCode
    && submittedCode.length === expectedCode.length
    && crypto.timingSafeEqual(Buffer.from(submittedCode, 'utf8'), Buffer.from(expectedCode, 'utf8'))
  );
  if (!codesMatch) {
    return {
      ok: false,
      code: 'GUARDIAN_CODE_REQUIRED',
      error: 'يتطلب قبول الدعوة إدخال كود الربط السري الخاص بالطالب لحماية بيانات الأبناء',
    };
  }
  return { ok: true };
}

async function claimPendingGuardianInvitation(invitationId, actorId, nextStatus) {
  return GuardianInvitation.findOneAndUpdate(
    { _id: invitationId, status: 'pending', expiresAt: { $gt: new Date() } },
    {
      $set: { status: nextStatus, respondedBy: actorId, respondedAt: new Date() },
      $push: { history: { action: nextStatus, actor: actorId, at: new Date() } },
    },
    { returnDocument: 'after' },
  );
}

async function matchesInvitationPhone(invitation, guardianUserId) {
  if (!invitation?.guardianPhoneNormalized) return true;
  const guardianUser = await User.findById(guardianUserId).select('phone +phoneNormalized');
  const gPhone = guardianUser?.phoneNormalized || normalizePhone(guardianUser?.phone);
  return Boolean(gPhone && invitation.guardianPhoneNormalized === gPhone);
}

function notifyInvitationRejected(studentId) {
  notifyUser(studentId, {
    type: 'system',
    title: { ar: 'تم رفض طلب ربط ولي الأمر', en: 'Guardian link request declined' },
    message: { ar: 'راجع رقم ولي الأمر أو استخدم كود ربط جديد.', en: 'Check the guardian phone or use a new link code.' },
    data: { actionUrl: '/student/dashboard?tab=account' },
    priority: 'normal',
  }).catch(() => {});
}

async function getGuardianProfile(userId, { populateChildren = false } = {}) {
  let query = Guardian.findOne({ user: userId });
  if (populateChildren) {
    query = query.populate({
      path: 'children.student',
      select: 'name email phone avatar circle currentLevel preferredTrack age gender enrollmentSection memorizedJuz avatarPreset isManagedChild managedByGuardian +childLoginCode',
    });
  }

  let guardian = await query;
  if (guardian) return guardian;

  // One-time compatibility bridge for accounts created before Guardian became
  // the canonical relationship store.
  const legacyUser = await User.findById(userId).select('children');
  if (!legacyUser?.children?.length) return guardian;

  if (!guardian) guardian = new Guardian({ user: userId, children: [] });
  const existing = new Set((guardian.children || []).map((entry) => String(entry.student)));

  for (const childId of legacyUser.children) {
    if (!existing.has(String(childId))) {
      guardian.children.push({
        student: childId,
        relationship: 'guardian',
        permissions: {
          viewProgress: true,
          viewGrades: true,
          viewAttendance: true,
          receiveNotifications: true,
          approveEnrollments: false,
        },
      });
    }
  }

  await guardian.save();
  if (populateChildren) {
    await guardian.populate({
      path: 'children.student',
      select: 'name email phone avatar circle currentLevel preferredTrack age gender enrollmentSection memorizedJuz avatarPreset isManagedChild managedByGuardian +childLoginCode',
    });
  }
  return guardian;
}

function childMatchesSession(child, session) {
  if (!child?._id || !session) return false;
  const childId = String(child._id);
  if (session.student && String(session.student) === childId) return true;
  if ((session.attendance || []).some((entry) => entry.student && String(entry.student) === childId)) return true;
  // Group-circle lessons: the child must be on that lesson's paid roster.
  return false;
}

function needsGuardianSessionRsvp(session, studentId) {
  if (!session || session.status !== 'accepted') return false;
  const row = (session.attendance || []).find((a) => a.student && String(a.student) === String(studentId));
  const status = typeof row?.rsvp === 'object' ? row?.rsvp?.status : row?.rsvp;
  return !['confirmed', 'excused'].includes(status);
}

/**
 * @route   POST /api/guardian/children
 * @desc    إنشاء ملف طفل مُدار بالكامل من حساب ولي الأمر (بدون إيميل أو هاتف للطفل)
 * @access  Private (Guardian)
 */
router.post('/children', protect, authorize('guardian'), requireActiveGuardianProfile, childCreateLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة إدارة الأبناء غير متاحة مؤقتاً' });
    }
    const child = await createManagedChild({
      guardianUserId: req.user.id,
      rawProfile: req.body || {},
    });
    return res.status(201).json({
      success: true,
      child,
      maxChildren: MAX_CHILDREN_PER_GUARDIAN,
    });
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر إنشاء ملف الطفل، حاول مرة أخرى');
  }
});

/**
 * @route   PATCH /api/guardian/children/:studentId
 * @desc    تعديل بيانات طفل أنشأه ولي الأمر (الاسم، العمر، النوع، المستوى، المسار، الصورة الرمزية)
 * @access  Private (Guardian — owner only)
 */
router.patch('/children/:studentId', protect, authorize('guardian'), requireActiveGuardianProfile, childAccessLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة إدارة الأبناء غير متاحة مؤقتاً' });
    }
    const child = await updateManagedChildProfile({
      guardianUserId: req.user.id,
      studentId: req.params.studentId,
      rawProfile: req.body || {},
    });
    return res.json({ success: true, child });
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر تعديل بيانات الطفل');
  }
});

/**
 * @route   GET /api/guardian/children/:studentId/kid-access
 * @desc    حالة دخول الطفل من جهازه (كود الدخول العائلي، هل يوجد PIN، هل يوجد QR)
 * @access  Private (Guardian — owner only)
 */
router.get('/children/:studentId/kid-access', protect, authorize('guardian'), childAccessLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة إدارة الأبناء غير متاحة مؤقتاً' });
    }
    const { child, ownsProfile } = await findManagedChildForGuardian({
      guardianUserId: req.user.id,
      studentId: req.params.studentId,
    });
    if (!ownsProfile) {
      return res.status(403).json({
        error: 'دخول الطفل من جهازه متاح فقط للأبناء الذين أنشأهم ولي الأمر',
        code: 'CHILD_LOGIN_NOT_OWNED',
      });
    }
    const withSecret = await User.findById(child._id)
      .select('+childLoginCode childPinUpdatedAt childPinLockUntil');
    const lockedUntil = withSecret?.childPinLockUntil && new Date(withSecret.childPinLockUntil) > new Date()
      ? withSecret.childPinLockUntil
      : null;
    return res.json({
      success: true,
      child: presentManagedChild(withSecret || child, {
        loginCode: withSecret?.childLoginCode || null,
      }),
      hasPin: Boolean(withSecret?.childPinUpdatedAt),
      pinLockedUntil: lockedUntil,
    });
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر قراءة إعدادات دخول الطفل');
  }
});

/**
 * @route   POST /api/guardian/children/:studentId/kid-access
 * @desc    توليد/تدوير كود دخول الطفل و PIN من 4–6 أرقام ورمز QR لمرة واحدة (5 دقائق)
 * @access  Private (Guardian — owner only)
 */
router.post('/children/:studentId/kid-access', protect, authorize('guardian'), requireActiveGuardianProfile, childAccessLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة إدارة الأبناء غير متاحة مؤقتاً' });
    }
    const appOrigin = String(
      process.env.PUBLIC_APP_URL
      || process.env.APP_URL
      || process.env.FRONTEND_URL
      || process.env.SITE_URL
      || process.env.CLIENT_URL
      || req.headers.origin
      || ''
    ).replace(/\/+$/, '');
    const result = await issueKidAccess({
      guardianUserId: req.user.id,
      studentId: req.params.studentId,
      pin: req.body?.pin,
      rotateCode: req.body?.rotateCode === true,
      createQr: req.body?.createQr === true,
      baseUrl: appOrigin,
      locale: req.body?.locale || '',
    });
    let qrDataUrl = null;
    if (result.qrLoginUrl && appOrigin) {
      try {
        const QRCode = require('qrcode');
        qrDataUrl = await QRCode.toDataURL(result.qrLoginUrl, {
          margin: 1,
          width: 320,
          errorCorrectionLevel: 'M',
        });
      } catch (qrError) {
        console.warn('Kid access QR render warning:', qrError?.message || qrError);
      }
    }
    return res.json({
      success: true,
      ...result,
      qrDataUrl,
      // Relative path only — the client composes it against the trusted app origin.
      qrLoginPath: result.qrLoginUrl || null,
    });
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر تجهيز دخول الطفل');
  }
});

/**
 * @route   DELETE /api/guardian/children/:studentId/kid-access
 * @desc    إلغاء كود الدخول و PIN و QR نهائياً (مثلاً عند تغيير الجهاز)
 * @access  Private (Guardian — owner only)
 */
router.delete('/children/:studentId/kid-access', protect, authorize('guardian'), requireActiveGuardianProfile, childAccessLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة إدارة الأبناء غير متاحة مؤقتاً' });
    }
    const result = await revokeKidAccess({
      guardianUserId: req.user.id,
      studentId: req.params.studentId,
    });
    return res.json(result);
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر إلغاء دخول الطفل');
  }
});

/**
 * @route   POST /api/guardian/children/:studentId/graduate
 * @desc    تحويل حساب الطفل المُدار إلى حساب طالب مستقل (عند بلوغ 18 أو بقرار ولي الأمر المالك)
 * @access  Private (Guardian — owner only)
 */
router.post('/children/:studentId/graduate', protect, authorize('guardian'), requireActiveGuardianProfile, childAccessLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة إدارة الأبناء غير متاحة مؤقتاً' });
    }
    const result = await graduateManagedChild({
      guardianUserId: req.user.id,
      studentId: req.params.studentId,
      actorRole: 'guardian',
    });
    return res.json(result);
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر تحويل الحساب إلى حساب مستقل');
  }
});

/**
 * @route   POST /api/guardian/children/:studentId/trial
 * @desc    حجز الحصة التجريبية للطفل بضغطة واحدة من لوحة ولي الأمر — بدون إعادة
 *          كتابة الاسم أو العمر أو رقم الواتساب، وبنفس مسار التحقق المعتمد.
 * @access  Private (Guardian — linked child, minor only)
 */
router.post('/children/:studentId/trial', protect, authorize('guardian'), requireActiveGuardianProfile, childTrialLimiter, async (req, res) => {
  try {
    if (!isDBConnected()) {
      return res.status(503).json({ error: 'خدمة حجز الحصص التجريبية غير متاحة مؤقتاً' });
    }
    const { child } = await findManagedChildForGuardian({
      guardianUserId: req.user.id,
      studentId: req.params.studentId,
    });

    if (!isMinorStudent(child)) {
      return res.status(403).json({
        error: 'حجز الحصة التجريبية من لوحة الأسرة مخصص للأبناء القُصّر. الطالب البالغ يحجز من حسابه.',
        code: 'CHILD_TRIAL_ADULT_NOT_ALLOWED',
      });
    }

    const guardianUser = await User.findById(req.user.id)
      .select('name phone whatsappPhone email')
      .lean();
    const guardianWhatsapp = String(
      guardianUser?.whatsappPhone || guardianUser?.phone || ''
    ).trim();
    if (!guardianWhatsapp) {
      return res.status(400).json({
        error: 'أضف رقم واتساب لولي الأمر أولاً لنتمكن من إرسال رابط الحصة.',
        code: 'GUARDIAN_CONTACT_REQUIRED',
      });
    }
    const guardianEmail = String(guardianUser?.email || '').trim();
    const safeGuardianEmail = guardianEmail && !isManagedChildEmail(guardianEmail)
      ? guardianEmail
      : '';

    const incoming = req.body && typeof req.body === 'object' ? req.body : {};
    const trialsRouter = require('./trials');

    let proxyStatus = 200;
    let proxyPayload = null;
    const proxyRes = {
      status(code) { proxyStatus = code; return this; },
      json(data) { proxyPayload = data; return this; },
      setHeader() { return this; },
      getHeader() { return undefined; },
      end() { return this; },
    };
    const proxyReq = {
      body: {
        ...incoming,
        studentName: child.name,
        age: child.age,
        gender: child.gender,
        preferredTrack: child.preferredTrack,
        currentLevel: child.currentLevel,
        guardianName: guardianUser?.name || 'ولي الأمر',
        phone: guardianWhatsapp,
        whatsappPhone: guardianWhatsapp,
        email: safeGuardianEmail,
      },
      user: req.user,
      headers: req.headers,
      ip: req.ip,
      socket: req.socket,
      get(name) { return req.get?.(name); },
    };

    await trialsRouter.createTrialRequest(proxyReq, proxyRes);

    if (proxyStatus >= 200 && proxyStatus < 300 && proxyPayload?.trialId) {
      const trialUpdate = {
        studentUser: child._id,
        submittedBy: req.user.id,
      };
      await TrialRequest.updateOne({ _id: proxyPayload.trialId }, { $set: trialUpdate });

      const directSessionId = proxyPayload?.session?._id || proxyPayload?.trial?.scheduledSession;
      if (directSessionId) {
        // The shared pipeline only attaches `student` when the caller *is* the
        // student; for a guardian booking we must seat the child explicitly.
        const seatSession = await Session.findById(directSessionId).select('student').lean();
        if (!seatSession?.student) {
          await Session.updateOne(
            { _id: directSessionId },
            { $set: { student: child._id } },
          ).catch(() => {});
        }
      }

      const updatedTrial = await TrialRequest.findById(proxyPayload.trialId).lean();
      proxyPayload = {
        ...proxyPayload,
        trial: updatedTrial || proxyPayload.trial,
        child: presentManagedChild(child, { loginCode: child.childLoginCode || null }),
      };
    }

    return res.status(proxyStatus).json(proxyPayload || { error: 'فشل تسجيل طلب الحصة التجريبية' });
  } catch (error) {
    return respondManagedChildError(res, error, 'تعذر حجز الحصة التجريبية للطفل');
  }
});

/**
 * @route   GET /api/guardian/children
 * @desc    جلب أبناء ولي الأمر المسجلين مع تفاصيل حلقاتهم ونسب الحضور وآخر التقييمات
 * @access  Private (Guardian, Admin)
 */
/**
 * Law 151/2020 — a guardian (or the student themselves) downloads the child's
 * data record. Any other guardian/user gets a hard 403.
 */
router.get('/children/:studentId/data-export', protect, authorize('guardian', 'student'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.studentId)) {
      return res.status(400).json({ error: 'معرّف الطالب غير صالح' });
    }
    const { buildStudentDataExport, canAccessStudentExport } = require('../services/minorDataExport');
    const allowed = await canAccessStudentExport({ user: req.user, studentId: req.params.studentId });
    if (!allowed) {
      return res.status(403).json({
        error: 'لا تملك صلاحية الوصول إلى بيانات هذا الطالب',
        code: 'FORBIDDEN_CHILD_DATA_EXPORT',
      });
    }
    return res.json(await buildStudentDataExport({ studentId: req.params.studentId }));
  } catch (error) {
    return res.status(error?.status || 400).json({
      error: error?.message || safeErrorMessage(error, 400),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

router.get('/children', protect, authorize('guardian'), async (req, res) => {  try {
    if (!isDBConnected() || !isValidObjectId(req.user.id)) {
      return res.status(503).json({ error: 'Guardian data is temporarily unavailable' });
    }

    let guardian = await Guardian.findOne({ user: req.user.id })
      .populate({
        path: 'children.student',
        select: 'name email phone avatar circle currentLevel preferredTrack age gender enrollmentSection memorizedJuz avatarPreset isManagedChild managedByGuardian +childLoginCode'
      });

    if (guardian && guardian.isActive === false) {
      return res.status(403).json({ error: 'حساب متابعة ولي الأمر غير مفعل' });
    }

    // If guardian document doesn't exist yet, look up in User.children
    if (!guardian) {
      const user = await User.findById(req.user.id).populate('children', 'name email phone avatar circle currentLevel preferredTrack age gender enrollmentSection memorizedJuz avatarPreset isManagedChild managedByGuardian +childLoginCode');
      if (user && user.children && user.children.length > 0) {
        guardian = new Guardian({
          user: req.user.id,
          children: user.children.map(child => ({
            student: child._id,
            relationship: 'guardian'
          }))
        });
        await guardian.save();
        await guardian.populate({
          path: 'children.student',
          select: 'name email phone avatar circle currentLevel preferredTrack age gender enrollmentSection memorizedJuz avatarPreset isManagedChild managedByGuardian +childLoginCode'
        });
      }
    }

    if (!guardian || !guardian.children || guardian.children.length === 0) {
      return res.json({
        success: true,
        maxChildrenPerGuardian: MAX_CHILDREN_PER_GUARDIAN,
        children: []
      });
    }

    const validChildItems = guardian.children.filter((item) => item?.student?._id);
    if (validChildItems.length === 0) {
      return res.json({
        success: true,
        maxChildrenPerGuardian: MAX_CHILDREN_PER_GUARDIAN,
        children: [],
      });
    }

    const childMeta = validChildItems.map((childItem) => {
      const studentUser = childItem.student;
      const studentId = studentUser._id;
      const access = findChildAccess(guardian, studentId);
      const permissions = access?.permissions || {
        viewProgress: false,
        viewGrades: false,
        viewAttendance: false,
        receiveNotifications: false,
        approveEnrollments: false,
      };
      return { childItem, studentUser, studentId, sid: String(studentId), permissions };
    });

    const allChildIds = childMeta.map((m) => m.studentId);
    const progressChildIds = childMeta.filter((m) => m.permissions.viewProgress).map((m) => m.studentId);
    const circleIds = [...new Set(
      childMeta.map((m) => m.studentUser.circle).filter(Boolean).map((id) => String(id))
    )];
    const subChildIds = childMeta
      .filter((m) => m.permissions.viewProgress || m.permissions.viewAttendance || m.permissions.approveEnrollments)
      .map((m) => m.studentId);

    const now = new Date();
    const upcomingCutoff = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    // Batched bulk queries (eliminates N+1 per-child roundtrips).
    const [
      studentProfiles,
      circles,
      allRelevantSessions,
      allProgress,
      allSubscriptions,
      allTrials,
      allTasks,
    ] = await Promise.all([
      progressChildIds.length > 0
        ? Student.find({ user: { $in: progressChildIds } })
            .select('user plan currentSurah points streak level')
            .lean()
        : Promise.resolve([]),
      circleIds.length > 0
        ? GroupCircle.find({ _id: { $in: circleIds } })
            .select('name level schedule capacity teacher')
            .populate({
              path: 'teacher',
              select: 'slug personalInfo.fullName personalInfo.gender quranInfo.teachingExperience quranInfo.numberOfIjazat quranInfo.ijazaType media.profilePhoto user',
              populate: { path: 'user', select: 'name avatar' },
            })
            .lean()
        : Promise.resolve([]),
      Session.find({
        $or: [
          { student: { $in: allChildIds } },
          { 'attendance.student': { $in: allChildIds } },
          { 'studentReports.student': { $in: allChildIds } },
        ],
        status: { $in: ['pending', 'accepted', 'completed'] },
      })
        .select('_id student teacher scheduledAt duration type status circle attendance studentReports')
        .populate({
          path: 'teacher',
          select: 'slug personalInfo.fullName personalInfo.gender quranInfo.teachingExperience quranInfo.numberOfIjazat quranInfo.ijazaType media.profilePhoto user',
          populate: { path: 'user', select: 'name avatar' },
        })
        .sort({ scheduledAt: -1 })
        .limit(Math.max(120, allChildIds.length * 60))
        .lean(),
      progressChildIds.length > 0
        ? Progress.find({ student: { $in: progressChildIds } })
            .select('student course overallProgress')
            .populate('course', 'title')
            .limit(Math.max(50, progressChildIds.length * 25))
            .lean()
        : Promise.resolve([]),
      subChildIds.length > 0
        ? StudentSubscription.find({ student: { $in: subChildIds } })
            .sort({ createdAt: -1 })
            .limit(Math.max(30, subChildIds.length * 10))
            .lean()
        : Promise.resolve([]),
      TrialRequest.find({ studentUser: { $in: allChildIds } })
        .select('studentUser status assessment preferredDate assignedTeacher scheduledSession createdAt')
        .sort({ createdAt: -1 })
        .limit(Math.max(20, allChildIds.length * 5))
        .lean(),
      TeacherTask.find({
        student: { $in: allChildIds },
        status: { $in: ['pending', 'submitted'] },
      })
        .select('student status')
        .lean(),
    ]);

    const profileByStudentId = new Map(studentProfiles.map((p) => [String(p.user), p]));
    const circleById = new Map(circles.map((c) => [String(c._id), c]));

    const progressByStudentId = new Map();
    for (const p of allProgress) {
      const key = String(p.student);
      if (!progressByStudentId.has(key)) progressByStudentId.set(key, []);
      progressByStudentId.get(key).push(p);
    }

    const latestSubByStudentId = new Map();
    const subsByStudentId = new Map();
    for (const sub of allSubscriptions) {
      const key = String(sub.student);
      if (!latestSubByStudentId.has(key)) latestSubByStudentId.set(key, sub);
      if (!subsByStudentId.has(key)) subsByStudentId.set(key, []);
      subsByStudentId.get(key).push(sub);
    }

    const latestTrialByStudentId = new Map();
    for (const tr of allTrials) {
      const key = String(tr.studentUser);
      if (!latestTrialByStudentId.has(key)) latestTrialByStudentId.set(key, tr);
    }

    const taskCountsByStudentId = new Map();
    for (const task of allTasks) {
      const key = String(task.student);
      const entry = taskCountsByStudentId.get(key) || { pending: 0, submitted: 0 };
      if (task.status === 'pending') entry.pending += 1;
      else if (task.status === 'submitted') entry.submitted += 1;
      taskCountsByStudentId.set(key, entry);
    }

    const childrenDetails = childMeta.map(({ childItem, studentUser, studentId, sid, permissions }) => {
      const studentProfile = permissions.viewProgress ? (profileByStudentId.get(sid) || null) : null;
      const circleInfo = studentUser.circle ? (circleById.get(String(studentUser.circle)) || null) : null;

      let totalSessions = 0;
      let attendedSessions = 0;
      let excusedSessions = 0;
      let absentSessions = 0;
      let latestReport = null;
      let nextSession = null;

      for (const sess of allRelevantSessions) {
        const matchesAttendance = (sess.student && String(sess.student) === sid)
          || (sess.attendance || []).some((entry) => entry.student && String(entry.student) === sid);

        if (permissions.viewAttendance && matchesAttendance && ['completed', 'accepted'].includes(sess.status)) {
          const isEligible = sess.status === 'completed' || (sess.scheduledAt && new Date(sess.scheduledAt) <= now);
          if (isEligible) {
            totalSessions += 1;
            const att = sess.attendance?.find(
              (entry) => entry.student && String(entry.student) === sid
            );
            if (att) {
              if (att.status === 'attended') attendedSessions += 1;
              else if (att.status === 'excused') excusedSessions += 1;
              else if (att.status === 'absent') absentSessions += 1;
              else if (sess.status === 'completed') attendedSessions += 1;
            } else if (sess.status === 'completed') {
              attendedSessions += 1;
            }
          }
        }

        if (permissions.viewGrades && !latestReport && Array.isArray(sess.studentReports) && sess.studentReports.length > 0) {
          const rep = sess.studentReports.find(
            (entry) => entry.student && String(entry.student) === sid
          );
          if (rep) {
            latestReport = {
              memorizationScore: rep.memorizationScore,
              tajweedScore: rep.tajweedScore,
              surahRecited: rep.surahRecited,
              fromAyah: rep.fromAyah,
              toAyah: rep.toAyah,
              nextHomework: rep.nextHomework,
              notes: rep.notes,
              date: sess.scheduledAt
            };
          }
        }

        if (
          matchesAttendance
          && ['pending', 'accepted'].includes(sess.status)
          && sess.scheduledAt
          && new Date(sess.scheduledAt) >= upcomingCutoff
        ) {
          if (!nextSession || new Date(sess.scheduledAt) < new Date(nextSession.scheduledAt)) {
            nextSession = sess;
          }
        }
      }

      const attendanceRate = permissions.viewAttendance && totalSessions > 0
        ? Math.round((attendedSessions / totalSessions) * 100)
        : null;

      const progressList = permissions.viewProgress ? (progressByStudentId.get(sid) || []) : [];
      const canViewOverview = Boolean(permissions.viewProgress || permissions.viewAttendance || permissions.viewGrades);
      const latestSubscription = (permissions.viewProgress || permissions.viewAttendance || permissions.approveEnrollments)
        ? (latestSubByStudentId.get(sid) || null)
        : null;
      const latestTrial = latestTrialByStudentId.get(sid) || null;
      const taskCounts = taskCountsByStudentId.get(sid) || { pending: 0, submitted: 0 };

      const isManagedChild = studentUser.isManagedChild === true;
      const ownsChild = isManagedChild
        && String(studentUser.managedByGuardian || '') === String(req.user.id);
      const childHasRealEmail = Boolean(
        studentUser.email && !isManagedChildEmail(studentUser.email),
      );

      const rawAssignedTeacher = nextSession?.teacher || circleInfo?.teacher || null;
      const assignedTeacherObj = rawAssignedTeacher && typeof rawAssignedTeacher === 'object' && rawAssignedTeacher._id
        ? (() => {
            const isFemale = String(rawAssignedTeacher.personalInfo?.gender || '').toLowerCase() === 'female';
            return {
              id: rawAssignedTeacher._id,
              _id: rawAssignedTeacher._id,
              slug: rawAssignedTeacher.slug || null,
              name: rawAssignedTeacher.user?.name || rawAssignedTeacher.personalInfo?.fullName || null,
              gender: rawAssignedTeacher.personalInfo?.gender || null,
              avatar: isFemale ? null : (rawAssignedTeacher.media?.profilePhoto || rawAssignedTeacher.user?.avatar || null),
              experience: Number(rawAssignedTeacher.quranInfo?.teachingExperience || 0),
              ijazat: Number(rawAssignedTeacher.quranInfo?.numberOfIjazat || 0),
              ijazaType: rawAssignedTeacher.quranInfo?.ijazaType || '',
            };
          })()
        : null;

      return {
        studentId,
        name: studentUser.name,
        email: canViewOverview && childHasRealEmail ? studentUser.email : undefined,
        hasRealEmail: childHasRealEmail,
        phone: canViewOverview ? studentUser.phone : undefined,
        avatar: studentUser.avatar,
        avatarPreset: studentUser.avatarPreset || '',
        age: studentUser.age,
        gender: studentUser.gender,
        isManagedChild,
        canManageChild: ownsChild,
        hasKidAccess: ownsChild && Boolean(studentUser.childLoginCode),
        childLoginCode: ownsChild ? (studentUser.childLoginCode || null) : null,
        preferredTrack: studentUser.preferredTrack,
        currentLevel: studentUser.currentLevel,
        memorizedJuz: studentUser.memorizedJuz,
        relationship: childItem.relationship,
        permissions,
        assignedTeacher: canViewOverview ? assignedTeacherObj : null,
        nextAction: computeChildNextAction({
          isManagedChild,
          age: studentUser.age,
          latestTrial,
          latestSubscription,
          nextSession,
          pendingHomeworkCount: taskCounts.pending,
          submittedHomeworkCount: taskCounts.submitted,
        }),
        circle: canViewOverview ? circleInfo : null,
        studentProfile: permissions.viewProgress ? {
          plan: studentProfile?.plan || 'حفظ القرآن الكريم',
          currentSurah: studentProfile?.currentSurah || 'سورة الفاتحة',
          points: studentProfile?.points || 0,
          streak: studentProfile?.streak || 0,
          level: studentProfile?.level || studentUser.currentLevel || 'مبتدئ'
        } : null,
        attendance: permissions.viewAttendance ? {
          rate: attendanceRate,
          total: totalSessions,
          attended: attendedSessions,
          excused: excusedSessions,
          absent: absentSessions
        } : null,
        latestEvaluation: permissions.viewGrades ? latestReport : null,
        coursesProgress: permissions.viewProgress ? progressList.map(p => ({
          courseTitle: p.course?.title,
          percentage: p.overallProgress?.percentage || 0
        })) : [],
        subscription: latestSubscription ? (() => {
          const childSubs = subsByStudentId.get(sid) || [];
          const openRenewal = childSubs.find((other) => (
            String(other.renewalOf || '') === String(latestSubscription._id)
            && ['pending_payment', 'payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active'].includes(other.status)
          ));
          return {
            _id: latestSubscription._id,
            planKey: latestSubscription.planKey,
            section: latestSubscription.section,
            sessionCount: latestSubscription.sessionCount,
            sessionsRemaining: latestSubscription.sessionsRemaining,
            sessionsUsed: latestSubscription.sessionsUsed,
            status: latestSubscription.status,
            currency: latestSubscription.currency || 'EGP',
            pricePerSessionMinor: latestSubscription.pricePerSessionMinor,
            totalAmountMinor: latestSubscription.totalAmountMinor,
            familyBundleId: latestSubscription.familyBundleId || null,
            bundleSize: latestSubscription.bundleSize ?? null,
            bundleGuardian: latestSubscription.bundleGuardian || null,
            canAutoRenew: canAutoRenewSubscription(latestSubscription),
            hasQueuedRenewal: Boolean(openRenewal),
            pendingRenewalId: openRenewal?.status === 'pending_payment' ? String(openRenewal._id) : null,
            expiresAt: latestSubscription.expiresAt,
            updatedAt: latestSubscription.updatedAt,
          };
        })() : null
      };
    });

    res.json({
      success: true,
      maxChildrenPerGuardian: MAX_CHILDREN_PER_GUARDIAN,
      children: childrenDetails.filter(Boolean)
    });
  } catch (error) {
    console.error('Get guardian children error:', error);
    res.status(500).json({ error: 'حدث خطأ أثناء جلب بيانات الأبناء' });
  }
});

/**
 * @route   GET /api/guardian/family-overview
 * @desc    Lightweight multi-child family command center
 * @access  Private (Guardian)
 */
router.get('/family-overview', protect, authorize('guardian'), async (req, res) => {
  try {
    if (!isDBConnected() || !isValidObjectId(req.user.id)) {
      return res.status(503).json({ error: 'Guardian data is temporarily unavailable' });
    }

    const guardian = await getGuardianProfile(req.user.id, { populateChildren: true });
    if (guardian && guardian.isActive === false) {
      return res.status(403).json({ error: 'حساب متابعة ولي الأمر غير مفعل' });
    }
    const entries = (guardian?.children || []).filter((entry) => entry.student?._id);
    if (!entries.length) {
      return res.json({
        success: true,
        summary: { totalChildren: 0, upcomingSessions: 0, pendingHomework: 0, needsAttention: 0 },
        children: [],
      });
    }

    const childIds = entries.map((entry) => entry.student._id);
    const now = new Date();

    const [futureSessions, tasks, recentCompleted, trialRequests, familySubscriptions] = await Promise.all([
      Session.find({
        $or: [
          { student: { $in: childIds } },
          { 'attendance.student': { $in: childIds } },
        ],
        scheduledAt: { $gte: now },
        status: { $in: ['pending', 'accepted'] },
      })
        .populate({
          path: 'teacher',
          select: 'slug personalInfo.fullName personalInfo.gender media.profilePhoto user',
          populate: { path: 'user', select: 'name avatar' },
        })
        .populate('circle', 'name')
        .sort({ scheduledAt: 1 })
        .limit(100)
        .lean(),
      TeacherTask.find({
        student: { $in: childIds },
        status: { $in: ['pending', 'submitted'] },
      })
        .select('student title type dueDate status teacherFeedback createdAt updatedAt')
        .sort({ dueDate: 1, createdAt: -1 })
        .lean(),
      Session.find({
        $or: [
          { student: { $in: childIds } },
          { 'studentReports.student': { $in: childIds } },
        ],
        status: 'completed',
      })
        .select('student scheduledAt attendance studentReports')
        .sort({ scheduledAt: -1 })
        .limit(200)
        .lean(),
      TrialRequest.find({ studentUser: { $in: childIds } })
        .select('studentUser status assessment preferredDate assignedTeacher scheduledSession createdAt')
        .sort({ createdAt: -1 })
        .lean(),
      StudentSubscription.find({ student: { $in: childIds } })
        .select('student planKey section status sessionCount sessionsRemaining sessionsUsed currency totalAmountMinor pricePerSessionMinor familyBundleId bundleSize bundleGuardian expiresAt createdAt')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const cards = entries.map((entry) => {
      const student = entry.student;
      const studentId = String(student._id);
      const permissions = findChildAccess(guardian, studentId)?.permissions || {};

      const canViewAttendance = Boolean(permissions.viewAttendance);
      const childSessions = canViewAttendance
        ? futureSessions.filter((session) => childMatchesSession(student, session))
        : [];
      const childTasks = tasks.filter((task) => String(task.student) === studentId);
      const pendingHomework = permissions.viewProgress
        ? childTasks.filter((task) => task.status === 'pending').length
        : null;
      const submittedHomework = permissions.viewProgress
        ? childTasks.filter((task) => task.status === 'submitted').length
        : null;

      let latestReport = null;
      if (permissions.viewGrades) {
        for (const session of recentCompleted) {
          const report = (session.studentReports || []).find(
            (item) => item.student && String(item.student) === studentId,
          );
          if (report) {
            latestReport = {
              date: session.scheduledAt,
              memorizationScore: report.memorizationScore,
              tajweedScore: report.tajweedScore,
              surahRecited: report.surahRecited,
              nextHomework: report.nextHomework,
            };
            break;
          }
        }
      }

      const next = childSessions[0] || null;
      const nextTeacherName =
        next?.teacher?.user?.name
        || next?.teacher?.personalInfo?.fullName
        || 'معلم الأكاديمية';

      const overdueHomework = permissions.viewProgress
        ? childTasks.filter((task) => (
          task.status === 'pending'
          && task.dueDate
          && new Date(task.dueDate) < now
        )).length
        : 0;

      const attentionCount = overdueHomework + (canViewAttendance && needsGuardianSessionRsvp(next, studentId) ? 1 : 0);

      const latestTrial = trialRequests.find(
        (trial) => String(trial.studentUser) === studentId,
      ) || null;
      const latestSubscription = familySubscriptions.find(
        (subscription) => String(subscription.student) === studentId,
      ) || null;

      const canManageChild = student.isManagedChild === true
        && String(student.managedByGuardian || '') === String(req.user.id);

      return {
        studentId: student._id,
        name: student.name,
        avatar: student.avatar,
        avatarPreset: student.avatarPreset || '',
        age: student.age,
        gender: student.gender,
        isManagedChild: student.isManagedChild === true,
        canManageChild,
        hasKidAccess: canManageChild && Boolean(student.childLoginCode),
        childLoginCode: canManageChild ? (student.childLoginCode || null) : null,
        relationship: entry.relationship,
        permissions,
        level: student.currentLevel,
        preferredTrack: student.preferredTrack,
        nextSession: next ? {
          _id: next._id,
          scheduledAt: next.scheduledAt,
          status: next.status,
          type: next.type,
          teacherId: next.teacher?._id || null,
          teacherSlug: next.teacher?.slug || null,
          teacherGender: next.teacher?.personalInfo?.gender || null,
          teacherName: nextTeacherName,
          circleName: next.circle?.name || null,
        } : null,
        upcomingSessions: canViewAttendance ? childSessions.length : null,
        pendingHomework,
        submittedHomework,
        overdueHomework: permissions.viewProgress ? overdueHomework : null,
        latestReport,
        latestTrial,
        subscription: latestSubscription ? {
          _id: latestSubscription._id,
          planKey: latestSubscription.planKey,
          status: latestSubscription.status,
          sessionsRemaining: latestSubscription.sessionsRemaining,
          familyBundleId: latestSubscription.familyBundleId || null,
          bundleSize: latestSubscription.bundleSize ?? null,
          bundleGuardian: latestSubscription.bundleGuardian || null,
          expiresAt: latestSubscription.expiresAt,
        } : null,
        nextAction: computeChildNextAction({
          isManagedChild: student.isManagedChild === true,
          age: student.age,
          latestTrial,
          latestSubscription,
          nextSession: next,
          pendingHomeworkCount: pendingHomework || 0,
          submittedHomeworkCount: submittedHomework || 0,
        }),
        attentionCount,
      };
    });

    return res.json({
      success: true,
      summary: {
        totalChildren: cards.length,
        upcomingSessions: cards.reduce((sum, child) => sum + (child.upcomingSessions || 0), 0),
        pendingHomework: cards.reduce((sum, child) => sum + (child.pendingHomework || 0), 0),
        needsAttention: cards.reduce((sum, child) => sum + child.attentionCount, 0),
      },
      children: cards,
    });
  } catch (error) {
    console.error('Get guardian family overview error:', error);
    return res.status(500).json({ error: 'تعذر تحميل ملخص الأسرة' });
  }
});

/**
 * @route   GET /api/guardian/homework/:studentId
 * @desc    Homework status for one linked child
 * @access  Private (Guardian)
 */
router.get('/homework/:studentId', protect, authorize('guardian'), async (req, res) => {
  try {
    const { studentId } = req.params;
    if (!isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'معرف الطالب غير صالح' });
    }

    const guardian = await Guardian.findOne({ user: req.user.id });
    if (!guardian || !hasChildPermission(guardian, studentId, 'viewProgress')) {
      return res.status(403).json({ error: 'غير مصرح بمتابعة واجبات هذا الطالب' });
    }

    const tasks = await TeacherTask.find({ student: studentId })
      .populate({
        path: 'teacher',
        select: 'personalInfo.fullName user',
        populate: { path: 'user', select: 'name' },
      })
      .select('teacher type title description dueDate status submissionFile teacherFeedback hasTeacherFeedbackAudio teacherFeedbackDuration reviewedAt createdAt updatedAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    return res.json({
      success: true,
      tasks: tasks.map(({ submissionFile, ...task }) => ({
        ...task,
        hasSubmissionFile: Boolean(submissionFile),
        hasTeacherFeedbackAudio: Boolean(task.hasTeacherFeedbackAudio),
        teacherFeedbackDuration: Number(task.teacherFeedbackDuration || 0),
        teacherName:
          task.teacher?.user?.name
          || task.teacher?.personalInfo?.fullName
          || 'معلم الأكاديمية',
      })),
    });
  } catch (error) {
    console.error('Get guardian child homework error:', error);
    return res.status(500).json({ error: 'تعذر تحميل واجبات الطالب' });
  }
});

/**
 * @route   GET /api/guardian/invitations
 * @desc    Pending child-link invitations matching this guardian phone
 * @access  Private (Guardian)
 */
router.get('/invitations', protect, authorize('guardian'), requireActiveGuardianProfile, async (req, res) => {
  try {
    const guardianUser = await User.findById(req.user.id).select('name phone phoneVerified +phoneNormalized');
    if (!guardianUser) return res.status(404).json({ error: 'Guardian account not found' });

    const normalizedPhone = guardianUser.phoneNormalized || normalizePhone(guardianUser.phone);
    if (!normalizedPhone) {
      return res.json({
        invitations: [],
        requiresCode: true,
        message: 'أضف رقم هاتف صالح إلى حسابك أو استخدم كود الربط.',
      });
    }

    const duplicateCount = await countGuardianPhoneDuplicates(guardianUser, normalizedPhone);

    if (duplicateCount > 1) {
      return res.json({
        invitations: [],
        requiresCode: true,
        message: 'يوجد أكثر من حساب ولي أمر بنفس الرقم. استخدم كود الربط لحماية بيانات الطلاب.',
      });
    }

    if (guardianUser.phoneVerified !== true) {
      return res.json({
        invitations: [],
        requiresCode: true,
        message: 'استخدم كود الربط المباشر من حساب الطالب لإتمام الربط بأمان.',
      });
    }

    await expireStaleInvitations({ guardianPhoneNormalized: normalizedPhone });

    const invitations = await GuardianInvitation.find({
      guardianPhoneNormalized: normalizedPhone,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    })
      .select('+guardianPhone +guardianPhoneNormalized')
      .populate('student', 'name avatar')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      invitations: invitations.map((invitation) => ({
        _id: invitation._id,
        student: {
          id: invitation.student?._id,
          name: invitation.student?.name || 'طالب',
          avatar: invitation.student?.avatar || '',
        },
        relationship: invitation.relationship,
        phoneMasked: maskPhone(invitation.guardianPhone),
        createdAt: invitation.createdAt,
        expiresAt: invitation.expiresAt,
      })),
      requiresCode: false,
    });
  } catch (error) {
    console.error('Guardian pending invitations error:', error);
    return res.status(500).json({ error: 'تعذر تحميل طلبات ربط الأبناء' });
  }
});

/**
 * @route   POST /api/guardian/invitations/:id/respond
 * @desc    Confirm or reject a phone-matched child invitation
 * @access  Private (Guardian)
 */
router.post('/invitations/:id/respond', protect, authorize('guardian'), requireActiveGuardianProfile, linkChildLimiter, async (req, res) => {
  try {
    const guardianUser = await User.findById(req.user.id).select('phone phoneVerified +phoneNormalized');
    const normalizedPhone = guardianUser?.phoneNormalized || normalizePhone(guardianUser?.phone);
    if (!normalizedPhone) {
      return res.status(400).json({ error: 'لا يوجد رقم هاتف صالح في حساب ولي الأمر' });
    }

    const invitation = await GuardianInvitation.findOne({
      _id: req.params.id,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    }).select('+linkCode +guardianPhone +guardianPhoneNormalized');

    if (!invitation) {
      return res.status(404).json({ error: 'طلب الربط غير موجود أو انتهت صلاحيته' });
    }

    if (invitation.guardianPhoneNormalized !== normalizedPhone) {
      return res.status(403).json({ error: 'طلب الربط لا يخص رقم الهاتف المسجل في حسابك' });
    }

    const action = req.body.action === 'reject' ? 'reject' : 'accept';
    if (action === 'accept') {
      const codeCheck = await verifyPhoneInvitationCodeRequirement(guardianUser, normalizedPhone, invitation, req.body?.linkCode);
      if (!codeCheck.ok) {
        return res.status(403).json({ error: codeCheck.error, code: codeCheck.code });
      }
    }

    if (action === 'reject') {
      if (!await claimPendingGuardianInvitation(invitation._id, req.user.id, 'rejected')) {
        return res.status(409).json({ error: 'تمت معالجة طلب الربط مسبقاً' });
      }
      notifyInvitationRejected(invitation.student);
      return res.json({ success: true, status: 'rejected' });
    }

    if (!await claimPendingGuardianInvitation(invitation._id, req.user.id, 'accepted')) {
      return res.status(409).json({ error: 'تمت معالجة طلب الربط مسبقاً' });
    }

    const linked = await linkGuardianToStudent({
      guardianUserId: req.user.id,
      studentId: invitation.student,
      relationship: invitation.relationship,
    });

    await GuardianInvitation.updateMany(
      {
        student: invitation.student,
        guardianPhoneNormalized: normalizedPhone,
        status: 'pending',
        _id: { $ne: invitation._id },
      },
      {
        $set: { status: 'cancelled' },
        $push: { history: { action: 'cancelled', actor: req.user.id, at: new Date() } },
      },
    );

    notifyUser(invitation.student, {
      type: 'system',
      title: { ar: 'تم ربط ولي الأمر بنجاح', en: 'Guardian linked successfully' },
      message: { ar: 'أصبح ولي الأمر قادرًا على متابعة الحصص والتقارير حسب الصلاحيات.', en: 'Your guardian can now follow your learning progress.' },
      data: { actionUrl: '/student/dashboard?tab=account' },
      priority: 'normal',
    }).catch(() => {});

    return res.json({
      success: true,
      status: 'accepted',
      child: { id: linked.student._id, name: linked.student.name },
    });
  } catch (error) {
    console.error('Guardian invitation response error:', error);
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

/**
 * @route   POST /api/guardian/link-child
 * @desc    ربط حساب طالب بحساب ولي الأمر بواسطة كود الطالب أو إيميله
 * @access  Private (Guardian, Admin)
 */
router.post('/link-child', protect, authorize('guardian'), requireActiveGuardianProfile, linkChildLimiter, async (req, res) => {
  try {
    const { studentCode, relationship = 'guardian' } = req.body;
    const normalizedCode = String(studentCode || '').trim().toUpperCase();

    if (!/^WN-[A-F0-9]{8}$/.test(normalizedCode)) {
      return res.status(400).json({ error: 'كود ربط الطالب غير صالح' });
    }

    if (!isDBConnected() || !isValidObjectId(req.user.id)) {
      return res.status(503).json({ error: 'ربط ولي الأمر يتطلب اتصال قاعدة البيانات' });
    }

    const invitation = await GuardianInvitation.findOne({
      linkCode: normalizedCode,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    }).select('+linkCode +guardianPhone +guardianPhoneNormalized');

    if (invitation) {
      if (!await matchesInvitationPhone(invitation, req.user.id)) {
        return res.status(403).json({ error: 'كود الربط مخصص لرقم هاتف ولي أمر مختلف' });
      }
      if (!await claimPendingGuardianInvitation(invitation._id, req.user.id, 'accepted')) {
        return res.status(409).json({ error: 'كود الربط تم استخدامه من قبل' });
      }

      const linked = await linkGuardianToStudent({
        guardianUserId: req.user.id,
        studentId: invitation.student,
        relationship: invitation.relationship || relationship,
      });

      notifyUser(invitation.student, {
        type: 'system',
        title: { ar: 'تم ربط ولي الأمر بنجاح', en: 'Guardian linked successfully' },
        message: { ar: 'تم استخدام كود الربط لربط حساب ولي الأمر بحسابك.', en: 'A guardian account was linked using your link code.' },
        data: { actionUrl: '/student/dashboard?tab=account' },
        priority: 'normal',
      }).catch(() => {});

      return res.status(201).json({
        success: true,
        message: `تم ربط الطالب ${linked.student.name} بحسابك بنجاح`,
        child: {
          id: linked.student._id,
          name: linked.student.name,
          relationship: invitation.relationship || relationship,
        },
        totalChildren: linked.guardianProfile.children.length,
      });
    }

    const student = await User.findOneAndUpdate(
      {
        role: 'student',
        guardianLinkCode: normalizedCode,
        age: { $gte: 18 },
        enrollmentSection: { $ne: 'children' },
        'onboarding.completed': { $ne: false },
      },
      { $unset: { guardianLinkCode: 1 } },
      { returnDocument: 'before' },
    ).select('+guardianLinkCode guardian name age enrollmentSection onboarding');

    if (!student) {
      const minorCandidate = await User.findOne({
        role: 'student',
        guardianLinkCode: normalizedCode,
      }).select('_id age enrollmentSection onboarding');
      if (minorCandidate) {
        return res.status(403).json({
          error: 'ربط حسابات الطلاب القُصَّر يتطلب دعوة موجهة لرقم هاتف ولي الأمر المسجل',
          code: 'MINOR_INVITATION_REQUIRED',
        });
      }
      return res.status(404).json({ error: 'كود الربط غير صحيح أو تم استخدامه من قبل' });
    }

    if (
      !Number.isFinite(Number(student.age))
      || Number(student.age) < 18
      || student.enrollmentSection === 'children'
      || student.onboarding?.completed === false
    ) {
      await User.updateOne({ _id: student._id }, { $set: { guardianLinkCode: normalizedCode } }).catch(() => {});
      return res.status(403).json({
        error: 'ربط حسابات الطلاب القُصَّر يتطلب دعوة موجهة لرقم هاتف ولي الأمر المسجل',
        code: 'MINOR_INVITATION_REQUIRED',
      });
    }

    if (!student) {
      return res.status(404).json({ error: 'كود الربط غير صحيح أو تم استخدامه من قبل' });
    }

    const linked = await linkGuardianToStudent({
      guardianUserId: req.user.id,
      studentId: student._id,
      relationship,
    });

    notifyUser(student._id, {
      type: 'system',
      title: { ar: 'تم ربط ولي الأمر بنجاح', en: 'Guardian linked successfully' },
      message: { ar: 'تم ربط حساب ولي الأمر بحسابك عبر كود الربط.', en: 'A guardian account was linked to your profile.' },
      data: { actionUrl: '/student/dashboard?tab=account' },
      priority: 'normal',
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      message: `تم ربط الطالب ${student.name} بحسابك بنجاح`,
      child: {
        id: student._id,
        name: student.name,
        relationship,
      },
      totalChildren: linked.guardianProfile.children.length,
    });
  } catch (error) {
    console.error('Link child error:', error);
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

/**
 * @route   GET /api/guardian/reports/:studentId
 * @desc    جلب التاريخ الكامل لتقارير الطالب
 * @access  Private (Guardian, Admin)
 */
router.get('/reports/:studentId', protect, authorize('guardian', 'admin'), async (req, res) => {
  try {
    const { studentId } = req.params;

    if (!isDBConnected() || !isValidObjectId(req.user.id) || !isValidObjectId(studentId)) {
      return res.status(503).json({ error: 'Guardian reports are temporarily unavailable' });
    }

    // Reports contain grades/evaluations, so linked-child membership alone is not enough.
    if (req.user.role !== 'admin') {
      const guardian = await Guardian.findOne({
        user: req.user.id,
        'children.student': studentId
      });

      if (!guardian || !hasChildPermission(guardian, studentId, 'viewGrades')) {
        return res.status(403).json({ error: 'غير مصرح بالاطلاع على تقييمات هذا الطالب' });
      }
    }

    const studentUser = await User.findById(studentId).select('name email');
    if (!studentUser) {
      return res.status(404).json({ error: 'الطالب غير موجود' });
    }

    // Fetch all sessions containing reports for this student
    const sessions = await Session.find({
      $or: [
        { student: studentId },
        { 'studentReports.student': studentId }
      ],
      'studentReports.0': { $exists: true }
    })
    .populate({ path: 'teacher', select: 'personalInfo.fullName user', populate: { path: 'user', select: 'name' } })
    .sort({ scheduledAt: -1 })
    .lean();

    const reportsHistory = [];

    sessions.forEach(sess => {
      const rep = sess.studentReports?.find(
        r => r.student && r.student.toString() === studentId.toString()
      );
      if (rep) {
        reportsHistory.push({
          sessionId: sess._id,
          scheduledAt: sess.scheduledAt,
          teacherName: sess.teacher?.user?.name || sess.teacher?.personalInfo?.fullName || sess.teacher?.name || 'المعلم',
          memorizationScore: rep.memorizationScore,
          tajweedScore: rep.tajweedScore,
          surahRecited: rep.surahRecited,
          fromAyah: rep.fromAyah,
          toAyah: rep.toAyah,
          nextHomework: rep.nextHomework,
          notes: rep.notes,
          sentToWhatsApp: rep.sentToWhatsApp,
          sentAt: rep.sentAt
        });
      }
    });

    res.json({
      success: true,
      student: {
        id: studentUser._id,
        name: studentUser.name,
        ...(studentUser.email && !isManagedChildEmail(studentUser.email) ? { email: studentUser.email } : {}),
      },
      reportsCount: reportsHistory.length,
      reports: reportsHistory
    });
  } catch (error) {
    console.error('Get student reports error:', error);
    res.status(500).json({ error: 'حدث خطأ أثناء جلب تاريخ التقارير' });
  }
});

/**
 * @route   GET /api/guardian/upcoming-sessions
 * @desc    جلب الحصص والحلقات القادمة لجميع أبناء ولي الأمر مع حالة الحضور والاعتذار
 * @access  Private (Guardian, Admin)
 */
router.get('/upcoming-sessions', protect, authorize('guardian'), async (req, res) => {
  try {
    if (!isDBConnected() || !isValidObjectId(req.user.id)) {
      return res.status(503).json({ error: 'Guardian sessions are temporarily unavailable' });
    }

    const guardian = await getGuardianProfile(req.user.id);
    if (guardian && guardian.isActive === false) {
      return res.status(403).json({ error: 'حساب متابعة ولي الأمر غير مفعل' });
    }
    let childIds = (guardian?.children || []).map((entry) => entry.student);

    const requestedStudentId = String(req.query.studentId || '').trim();
    if (requestedStudentId) {
      if (!isValidObjectId(requestedStudentId)) {
        return res.status(400).json({ error: 'معرف الطالب غير صالح' });
      }

      const linked = childIds.some((childId) => String(childId) === requestedStudentId);
      if (!linked) {
        return res.status(403).json({ error: 'هذا الطالب غير مرتبط بحساب ولي الأمر' });
      }
      childIds = [requestedStudentId];
    }

    childIds = childIds.filter((childId) => {
      const access = guardian ? findChildAccess(guardian, childId) : null;
      if (!access) return true;
      return Boolean(access.permissions?.viewAttendance);
    });

    if (childIds.length === 0) {
      return res.json({ success: true, sessions: [] });
    }

    const attendancePermissionByChild = new Map(
      childIds.map((childId) => {
        const access = guardian ? findChildAccess(guardian, childId) : null;
        // Legacy User.children links predate granular permissions; preserve access until migrated.
        return [String(childId), access ? access.permissions.viewAttendance : true];
      })
    );

    // Group-circle lessons are matched only through the child's paid roster seat.
    const childrenUsers = await User.find({ _id: { $in: childIds } }).select('_id name circle avatarPreset isManagedChild age');

    const now = new Date();
    // Fetch upcoming sessions from 2 hours ago to future
    const threshold = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    const upcoming = await Session.find({
      $or: [
        { student: { $in: childIds } },
        { 'attendance.student': { $in: childIds } }
      ],
      scheduledAt: { $gte: threshold },
      status: { $in: ['pending', 'accepted'] }
    })
    .populate({
      path: 'teacher',
      select: 'slug personalInfo.fullName personalInfo.gender quranInfo.teachingExperience quranInfo.numberOfIjazat quranInfo.ijazaType media.profilePhoto user',
      populate: { path: 'user', select: 'name avatar' }
    })
    .populate('circle', 'name level schedule capacity')
    .sort({ scheduledAt: 1 })
    .limit(requestedStudentId ? 25 : 100)
    .lean();

    const liveSessions = await LiveSession.find({
      session: { $in: upcoming.map((session) => session._id) }
    }).select('session roomId').lean();

    const liveRoomBySession = new Map(
      liveSessions.map((live) => [String(live.session), live.roomId])
    );

    const resolveSessionDisplayMeta = (sess) => {
      const resolvedTeacher = sess.teacher?.user?.name || sess.teacher?.personalInfo?.fullName || '';
      const customCircle = sess.circle?.name || '';
      const circleAr = customCircle || (sess.type === 'trial' ? 'حصة تجريبية مجانية' : 'حلقة فردية');
      const circleEn = customCircle || (sess.type === 'trial' ? 'Free Trial Lesson' : 'Private 1-on-1 Session');
      return {
        isDefaultTeacherName: !resolvedTeacher,
        teacherNameAr: resolvedTeacher || 'معلم الأكاديمية',
        teacherNameEn: resolvedTeacher || 'Academy Tutor',
        isDefaultCircleName: !customCircle,
        circleNameAr: circleAr,
        circleNameEn: circleEn,
      };
    };

    // Expand a shared circle session once per linked child. The old implementation
    // picked the first matching child, which made siblings in the same circle
    // disappear from the guardian dashboard.
    const formattedSessions = upcoming.flatMap((sess) => {
      const affectedChildren = childrenUsers.filter((child) => childMatchesSession(child, sess));
      const meta = resolveSessionDisplayMeta(sess);
      const diffHours = (new Date(sess.scheduledAt).getTime() - now.getTime()) / (1000 * 60 * 60);

      return affectedChildren.map((child) => {
        const att = sess.attendance?.find(
          (entry) => entry.student && String(entry.student) === String(child._id)
        );
        const liveRoomId = liveRoomBySession.get(String(sess._id)) || null;
        const meetingLink = resolveGuardianSessionMeetingLink(sess, liveRoomId, now);

        return {
          _id: sess._id,
          instanceKey: `${sess._id}:${child._id}`,
          scheduledAt: sess.scheduledAt,
          duration: sess.duration,
          meetingLink,
          roomId: meetingLink ? liveRoomId : null,
          type: sess.type,
          status: sess.status,
          circleName: meta.circleNameAr,
          isDefaultCircleName: meta.isDefaultCircleName,
          circleNameLocalized: { ar: meta.circleNameAr, en: meta.circleNameEn },
          child: {
            id: child._id,
            name: child.name,
            avatarPreset: child.avatarPreset || '',
            isManagedChild: child.isManagedChild === true,
            age: child.age ?? null,
          },
          teacher: (() => {
            const isFemale = String(sess.teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
            return {
              id: sess.teacher?._id || null,
              slug: sess.teacher?.slug || null,
              gender: sess.teacher?.personalInfo?.gender || null,
              experience: Number(sess.teacher?.quranInfo?.teachingExperience || 0),
              ijazat: Number(sess.teacher?.quranInfo?.numberOfIjazat || 0),
              ijazaType: sess.teacher?.quranInfo?.ijazaType || '',
              name: meta.teacherNameAr,
              isDefaultName: meta.isDefaultTeacherName,
              nameLocalized: { ar: meta.teacherNameAr, en: meta.teacherNameEn },
              avatar: isFemale ? null : (sess.teacher?.media?.profilePhoto || sess.teacher?.user?.avatar || null),
            };
          })(),
          rsvp: attendancePermissionByChild.get(String(child._id))
            ? (att ? att.status : 'pending')
            : null,
          canExcuseWithCompensation: diffHours >= 6,
          hoursUntilSession: Math.round(diffHours * 10) / 10
        };
      });
    });

    res.json({ success: true, sessions: formattedSessions });
  } catch (error) {
    console.error('Get upcoming sessions error:', error);
    res.status(500).json({ error: 'حدث خطأ أثناء جلب الحصص القادمة' });
  }
});

module.exports = router;
module.exports.isWithinGuardianJoinWindow = isWithinGuardianJoinWindow;
module.exports.resolveGuardianSessionMeetingLink = resolveGuardianSessionMeetingLink;
module.exports.verifyPhoneInvitationCodeRequirement = verifyPhoneInvitationCodeRequirement;

