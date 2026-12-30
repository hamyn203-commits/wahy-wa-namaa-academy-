const { safeErrorMessage } = require('../utils/safeError');
const crypto = require('crypto');
const express = require('express');
const router = express.Router();

const StudentSubscription = require('../models/StudentSubscription');
const User = require('../models/User');
const GroupCircle = require('../models/GroupCircle');
const Teacher = require('../models/Teacher');
const Guardian = require('../models/Guardian');
const Session = require('../models/Session');
const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
const { findChildAccess } = require('../utils/guardianSafeguarding');
const {
  isPrivatePlan,
  buildRenewalRescueQueue,
  dispatchSubscriptionRenewalAlert,
} = require('../services/subscriptionRenewal');

async function isGuardianLinkedToStudent(guardianUserId, studentId, { requireEnrollmentApprovalForAdults = false } = {}) {
  if (!guardianUserId || !studentId) return false;
  const guardianDoc = await Guardian.findOne({
    user: guardianUserId,
    isActive: { $ne: false },
    'children.student': studentId,
  }).select('children isActive').lean();
  if (guardianDoc) {
    const access = findChildAccess(guardianDoc, studentId);
    if (!access) return false;
    if (requireEnrollmentApprovalForAdults) {
      const studentDoc = await User.findById(studentId).select('age enrollmentSection').lean();
      const isMinor = Boolean(
        studentDoc && (
          (Number(studentDoc.age) > 0 && Number(studentDoc.age) < 18)
          || studentDoc.enrollmentSection === 'children'
        )
      );
      if (!isMinor && access.permissions.approveEnrollments !== true) {
        return false;
      }
    }
    return true;
  }
  const existingProfile = await Guardian.findOne({ user: guardianUserId }).select('_id isActive').lean();
  if (existingProfile) return false;
  const userDoc = await User.findOne({ _id: guardianUserId, isActive: { $ne: false }, children: studentId }).select('_id').lean();
  return Boolean(userDoc);
}
const mongoose = require('mongoose');
const { isMockMode } = require('../config/runtime');
const isDBConnected = () => mongoose.connection.readyState === 1;
const {
  findMockUserById,
  getMockUsers,
  findMockTeacherById,
  getMockTeachers,
  getMockCircles,
  findMockCircleById,
  addMockCircle,
  updateMockCircle,
  deleteMockCircle,
  getMockSubscriptions,
  findMockSubscriptionById,
  addMockSubscription,
  updateMockSubscription,
} = require('../mockStore');
const { protect, authorize } = require('../middleware/auth');
const {
  placeSubscription,
  startSubscriptionCircle,
  normalizeSchedule,
  circleGenderForStudent,
  ageGroupForStudent,
} = require('../services/subscriptionPlacement');
const { circleStatusForCount, operationalCapacity } = require('../services/subscriptionCircleLifecycle');
const { getPlan } = require('../config/subscriptionPlans');
const { logAdminAction } = require('../services/adminAudit');
const {
  LIVE_CIRCLE_SEAT_STATUSES,
  lockCircleRevisions,
  isStudentSeatedInCircle,
  releaseCircleSeatForSubscription,
  isSeatLockTestDouble,
} = require('../services/circleSeatLock');
const { notifyUser, notifyGuardiansForStudent } = require('../utils/notify');
const {
  PLANS,
  isActivePlan,
  isSection,
  isCompatibleStudentSection,
  publicPlanCatalog,
  quoteSubscription,
} = require('../config/subscriptionPlans');
const { REGIONAL_TIERS, detectCountryFromRequest } = require('../config/geoPricing');
const PricingConfig = require('../models/PricingConfig');
const {
  VALID_REGIONS,
  ensurePricingConfigLoaded,
  setPricingOverridesForMemory,
  invalidatePricingCache,
  applyRegionalOverrides,
  validateAndNormalizePricingPayload,
} = require('../services/pricingConfigService');

function serializeSubscription(subscription) {
  const value = typeof subscription?.toObject === 'function'
    ? subscription.toObject()
    : subscription;

  if (!value) return null;

  return {
    _id: value._id,
    planKey: value.planKey,
    section: value.section,
    sessionCount: value.sessionCount,
    sessionsUsed: value.sessionsUsed,
    sessionsRemaining: value.sessionsRemaining,
    currency: value.currency,
    pricingRegion: value.pricingRegion || 'EG',
    countryCode: value.countryCode || 'EG',
    pricePerSessionMinor: value.pricePerSessionMinor,
    totalAmountMinor: value.totalAmountMinor,
    status: value.status,
    circle: value.circle || null,
    payment: value.payment || null,
    preferredTeacher: value.preferredTeacher || null,
    renewalOf: value.renewalOf || null,
    familyBundleId: value.familyBundleId || null,
    bundleGuardian: value.bundleGuardian || null,
    bundleSize: value.bundleSize ?? null,
    pricingSnapshot: value.pricingSnapshot,
    selectedAt: value.selectedAt,
    paidAt: value.paidAt || null,
    renewalQueuedAt: value.renewalQueuedAt || null,
    placedAt: value.placedAt || null,
    startedAt: value.startedAt || null,
    completedAt: value.completedAt || null,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

router.get('/plans', async (req, res) => {
  await ensurePricingConfigLoaded();
  const countryCode = detectCountryFromRequest(req);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'x-vercel-ip-country, cf-ipcountry');
  return res.json({
    success: true,
    ...publicPlanCatalog({ countryCode }),
  });
});

// ---------------------------------------------------------------------------
// Admin Dynamic Pricing & Regional Multipliers CMS
// ---------------------------------------------------------------------------
function buildAdminPricingSnapshot(savedDoc) {
  const savedRegions = savedDoc?.regions && typeof savedDoc.regions === 'object' ? savedDoc.regions : {};
  const defaults = {};
  const effective = {};
  for (const regionKey of VALID_REGIONS) {
    const baseTier = REGIONAL_TIERS[regionKey];
    defaults[regionKey] = {
      region: baseTier.region,
      currency: baseTier.currency,
      label: baseTier.label,
      pricesMinor: baseTier.pricesMinor,
      basePricesMinor: baseTier.basePricesMinor,
      packPricesMinor: baseTier.packPricesMinor,
    };
    const merged = applyRegionalOverrides(baseTier, savedRegions[regionKey] || null);
    effective[regionKey] = {
      region: baseTier.region,
      currency: baseTier.currency,
      label: baseTier.label,
      ...merged,
    };
  }
  return {
    plans: Object.values(PLANS).map((plan) => ({
      key: plan.key,
      name: plan.name,
      durationLabel: plan.durationLabel,
      allowedSessionPacks: [...plan.allowedSessionPacks],
      minStudents: plan.minStudents,
      maxStudents: plan.maxStudents,
    })),
    defaults,
    effective,
    overrides: savedDoc
      ? {
          regions: savedRegions,
          auditNote: savedDoc.auditNote || '',
          updatedAt: savedDoc.updatedAt || null,
          updatedBy: savedDoc.updatedBy || null,
        }
      : null,
  };
}

router.get('/admin/pricing-config', protect, authorize('admin'), async (_req, res) => {
  try {
    const savedDoc = await ensurePricingConfigLoaded({ force: true });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      ...buildAdminPricingSnapshot(savedDoc),
    });
  } catch (error) {
    return res.status(500).json({ error: 'تعذّر تحميل إعدادات الأسعار والباقات' });
  }
});

router.put('/admin/pricing-config', protect, authorize('admin'), async (req, res) => {
  try {
    const validation = validateAndNormalizePricingPayload(req.body);
    if (!validation.ok) {
      return res.status(400).json({ error: validation.error, code: validation.code });
    }

    const existing = await ensurePricingConfigLoaded({ force: true });
    const mergedRegions = {
      ...(existing?.regions && typeof existing.regions === 'object' ? existing.regions : {}),
      ...validation.regions,
    };

    const updated = await PricingConfig.findOneAndUpdate(
      { key: 'default' },
      {
        $set: {
          regions: mergedRegions,
          auditNote: validation.auditNote,
          updatedBy: req.user.id,
        },
        $setOnInsert: { key: 'default' },
      },
      { returnDocument: 'after', upsert: true, runValidators: true }
    );

    const leanDoc = typeof updated?.toObject === 'function' ? updated.toObject() : updated;
    setPricingOverridesForMemory(leanDoc);

    await logAdminAction({
      req,
      action: 'pricing.config.updated',
      entityType: 'pricing_config',
      entityId: leanDoc?._id || 'default',
      metadata: {
        regionsUpdated: Object.keys(validation.regions),
        auditNote: validation.auditNote,
      },
    }).catch((err) => console.warn('[pricing] audit log warning:', err?.message || err));

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      message: 'تم حفظ وتفعيل أسعار الباقات الإقليمية بنجاح',
      ...buildAdminPricingSnapshot(leanDoc),
    });
  } catch (error) {
    console.error('[pricing] save config failed:', error?.message || error);
    return res.status(500).json({ error: 'فشل حفظ إعدادات الأسعار والباقات' });
  }
});

router.post('/admin/pricing-config/reset', protect, authorize('admin'), async (req, res) => {
  try {
    const regionRaw = String(req.body?.region || '').trim().toUpperCase();
    let leanDoc = null;

    if (regionRaw && VALID_REGIONS.includes(regionRaw)) {
      const existing = await ensurePricingConfigLoaded({ force: true });
      const nextRegions = {
        ...(existing?.regions && typeof existing.regions === 'object' ? existing.regions : {}),
      };
      delete nextRegions[regionRaw];
      if (Object.keys(nextRegions).length === 0) {
        await PricingConfig.deleteOne({ key: 'default' });
        invalidatePricingCache();
      } else {
        const updated = await PricingConfig.findOneAndUpdate(
          { key: 'default' },
          { $set: { regions: nextRegions, updatedBy: req.user.id, auditNote: `Reset ${regionRaw} to canonical defaults` } },
          { returnDocument: 'after' }
        );
        leanDoc = typeof updated?.toObject === 'function' ? updated.toObject() : updated;
        setPricingOverridesForMemory(leanDoc);
      }
    } else {
      await PricingConfig.deleteOne({ key: 'default' });
      invalidatePricingCache();
    }

    await logAdminAction({
      req,
      action: 'pricing.config.reset',
      entityType: 'pricing_config',
      entityId: 'default',
      metadata: { scope: regionRaw && VALID_REGIONS.includes(regionRaw) ? regionRaw : 'ALL' },
    }).catch((err) => console.warn('[pricing] reset audit warning:', err?.message || err));

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      message: regionRaw ? `تمت استعادة الأسعار الافتراضية للمنطقة ${regionRaw}` : 'تمت استعادة جميع الأسعار الافتراضية بنجاح',
      ...buildAdminPricingSnapshot(leanDoc),
    });
  } catch (error) {
    console.error('[pricing] reset config failed:', error?.message || error);
    return res.status(500).json({ error: 'تعذّرت استعادة الأسعار الافتراضية' });
  }
});

router.get('/me', protect, authorize('student', 'guardian'), async (req, res) => {
  try {
    let targetStudentId = String(req.user.id);
    let targetStudent = null;

    if (req.user.role === 'guardian') {
      const requestedStudentId = String(req.query.studentId || '').trim();
      if (!requestedStudentId || !mongoose.Types.ObjectId.isValid(requestedStudentId)) {
        return res.status(400).json({ error: 'معرّف الطالب مطلوب', code: 'STUDENT_ID_REQUIRED' });
      }
      if (!(await isGuardianLinkedToStudent(req.user.id, requestedStudentId))) {
        return res.status(403).json({ error: 'غير مصرح بعرض اشتراكات هذا الطالب' });
      }
      targetStudentId = requestedStudentId;
      const studentDoc = await User.findById(requestedStudentId)
        .select('name age gender enrollmentSection')
        .lean();
      if (studentDoc) {
        const resolvedSection = ['men_children', 'ladies'].includes(studentDoc.enrollmentSection)
          ? studentDoc.enrollmentSection
          : (studentDoc.gender === 'female' ? 'ladies' : 'men_children');
        targetStudent = {
          id: String(studentDoc._id),
          name: studentDoc.name || '',
          age: studentDoc.age ?? null,
          gender: studentDoc.gender || '',
          enrollmentSection: resolvedSection,
        };
      }
    }

    if (isMockMode && !isDBConnected() && StudentSubscription.find === mongoose.Model.find) {
      const mockSubs = getMockSubscriptions()
        .filter((s) => String(s.student) === String(targetStudentId))
        .map((s) => {
          const teacher = s.preferredTeacher ? findMockTeacherById(s.preferredTeacher) : null;
          const isFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
          const circle = s.circle ? findMockCircleById(s.circle) : null;
          return serializeSubscription({
            ...s,
            preferredTeacher: teacher
              ? {
                  _id: teacher._id,
                  slug: teacher.slug || null,
                  personalInfo: {
                    fullName: teacher.personalInfo?.fullName,
                    gender: teacher.personalInfo?.gender,
                    country: teacher.personalInfo?.country,
                  },
                  user: {
                    _id: teacher.user,
                    name: teacher.personalInfo?.fullName,
                    avatar: isFemale ? '' : (teacher.media?.profilePhoto || ''),
                  },
                }
              : s.preferredTeacher,
            circle: circle
              ? { _id: circle._id, name: circle.name, code: circle.code, status: circle.status }
              : s.circle,
          });
        });
      return res.json({
        success: true,
        ...(targetStudent ? { targetStudent } : {}),
        subscriptions: mockSubs,
      });
    }

    const subscriptions = await StudentSubscription.find({ student: targetStudentId })
      .sort({ createdAt: -1 })
      .limit(20)
      .populate({
        path: 'preferredTeacher',
        select: 'slug personalInfo user',
        populate: { path: 'user', select: 'name avatar' },
      })
      .populate('circle', 'name code status capacity students schedule timezone')
      .lean();

    const sanitizedSubscriptions = subscriptions.map((sub) => {
      const serialized = serializeSubscription(sub);
      if (serialized?.preferredTeacher && typeof serialized.preferredTeacher === 'object') {
        const isFemale = String(serialized.preferredTeacher.personalInfo?.gender || '').toLowerCase() === 'female';
        if (isFemale && serialized.preferredTeacher.user && typeof serialized.preferredTeacher.user === 'object') {
          serialized.preferredTeacher = {
            ...serialized.preferredTeacher,
            user: { ...serialized.preferredTeacher.user, avatar: '' },
          };
        }
      }
      return serialized;
    });

    return res.json({
      success: true,
      ...(targetStudent ? { targetStudent } : {}),
      subscriptions: sanitizedSubscriptions,
    });
  } catch (error) {
    return res.status(500).json({ error: 'فشل جلب الاشتراكات' });
  }
});

router.post('/:id/renew', protect, authorize('student', 'guardian'), async (req, res) => {
  if (req.user.role === 'guardian') {
    const targetSub = await StudentSubscription.findById(req.params.id).select('student').lean();
    if (!targetSub || !(await isGuardianLinkedToStudent(req.user.id, targetSub.student, { requireEnrollmentApprovalForAdults: true }))) {
      return res.status(403).json({ error: 'غير مصرح بتجديد اشتراك هذا الطالب' });
    }
    req.user = { ...req.user, id: String(targetSub.student) };
  }
  try {
    const source = await StudentSubscription.findOne({
      _id: req.params.id,
      student: req.user.id,
    });

    if (!source) {
      return res.status(404).json({ error: 'الاشتراك غير موجود', code: 'SUBSCRIPTION_NOT_FOUND' });
    }

    const canRenewActive = source.status === 'active' && source.sessionsRemaining <= 2;
    const canRenewCompleted = source.status === 'completed';
    if (!canRenewActive && !canRenewCompleted) {
      return res.status(409).json({
        error: 'التجديد متاح عند بقاء حصتين أو أقل أو بعد انتهاء الباقة',
        code: 'SUBSCRIPTION_NOT_RENEWABLE',
        remaining: source.sessionsRemaining,
        status: source.status,
      });
    }

    if (!source.preferredTeacher || (!isPrivatePlan(source.planKey) && !source.circle)) {
      return res.status(409).json({ error: 'لا يمكن التجديد التلقائي بدون معلم أو جروب حالي', code: 'RENEWAL_PLACEMENT_CONTEXT_MISSING' });
    }
    const sessionCount = Number(req.body?.sessionCount || source.sessionCount);
    await ensurePricingConfigLoaded();
    const renewalCountry = source.countryCode || detectCountryFromRequest(req);
    let quote;
    try {
      quote = quoteSubscription({ planKey: source.planKey, sessionCount, countryCode: renewalCountry });
    } catch (error) {
      return res.status(400).json({ error: safeErrorMessage(error, 400),
        code: error.code || 'SUBSCRIPTION_RENEWAL_INVALID',
      });
    }

    const existingRenewal = await StudentSubscription.findOne({
      renewalOf: source._id,
      status: { $in: ['pending_payment', 'payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active', 'paused'] },
    });

    if (existingRenewal) {
      return res.status(409).json({
        error: 'يوجد تجديد قائم بالفعل لهذه الباقة',
        code: 'RENEWAL_ALREADY_EXISTS',
        subscription: serializeSubscription(existingRenewal),
      });
    }

    const { plan } = quote;
    const renewal = await StudentSubscription.create({
      student: req.user.id,
      planKey: source.planKey,
      section: source.section,
      sessionCount: quote.sessionCount,
      sessionsUsed: 0,
      sessionsRemaining: quote.sessionCount,
      currency: quote.currency,
      pricingRegion: quote.region,
      countryCode: quote.countryCode,
      pricePerSessionMinor: quote.pricePerSessionMinor,
      totalAmountMinor: quote.totalAmountMinor,
      status: 'pending_payment',
      preferredTeacher: source.preferredTeacher,
      circle: source.circle,
      renewalOf: source._id,
      pricingSnapshot: {
        minStudents: plan.minStudents,
        maxStudents: plan.maxStudents,
        durationMinMinutes: plan.durationMinMinutes,
        durationMaxMinutes: plan.durationMaxMinutes,
        nameAr: plan.name.ar,
        nameEn: plan.name.en,
        durationLabelAr: plan.durationLabel.ar,
        durationLabelEn: plan.durationLabel.en,
      },
      selectedAt: new Date(),
    });

    return res.status(201).json({
      success: true,
      renewal: true,
      subscription: serializeSubscription(renewal),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        error: 'يوجد تجديد قائم بالفعل',
        code: 'RENEWAL_ALREADY_EXISTS',
      });
    }
    return res.status(500).json({ error: 'فشل إنشاء التجديد' });
  }
});

router.post('/select', protect, authorize('student', 'guardian'), async (req, res) => {
  if (req.user.role === 'guardian') {
    const requestedStudentId = String(req.body.studentId || '').trim();
    if (!requestedStudentId || !(await isGuardianLinkedToStudent(req.user.id, requestedStudentId, { requireEnrollmentApprovalForAdults: true }))) {
      return res.status(403).json({ error: 'غير مصرح باختيار باقة لهذا الطالب' });
    }
    req.user = { ...req.user, id: requestedStudentId };
  }
  try {
    const planKey = String(req.body.planKey || '').trim();
    const section = String(req.body.section || '').trim();
    const sessionCount = Number(req.body.sessionCount);

    if (!isSection(section)) {
      return res.status(400).json({
        error: 'القسم غير متاح',
        code: 'SUBSCRIPTION_SECTION_INVALID',
      });
    }

    const student = await User.findById(req.user.id).select('enrollmentSection gender age role isActive onboarding');
    if (!student || student.role !== 'student' || student.isActive === false) {
      return res.status(403).json({ error: 'حساب الطالب غير متاح', code: 'STUDENT_ACCOUNT_UNAVAILABLE' });
    }
    if (student.onboarding?.required === true && student.onboarding?.completed !== true) {
      return res.status(403).json({
        error: 'يرجى استكمال إعداد الحساب الشخصي قبل اختيار الباقة',
        code: 'ONBOARDING_REQUIRED',
      });
    }
    if (!isCompatibleStudentSection(student.enrollmentSection, section)) {
      return res.status(409).json({
        error: 'القسم المحدد لا يتطابق مع القسم المسجل في حسابك. تواصل مع الإدارة لتصحيح القسم.',
        code: 'SUBSCRIPTION_SECTION_MISMATCH',
      });
    }
    try {
      assertGenderAndAgeCompatibility({ student, section });
    } catch (safeguardErr) {
      return res.status(safeguardErr.status || 403).json({
        error: safeguardErr.publicMessage || safeguardErr.message,
        code: safeguardErr.code || 'SAFEGUARDING_VIOLATION',
      });
    }

    if (!isActivePlan(planKey)) {
      return res.status(400).json({
        error: 'هذه الباقة لم تعد متاحة للاشتراكات الجديدة. اختر إحدى الباقات المعتمدة الحالية.',
        code: 'SUBSCRIPTION_PLAN_INVALID',
      });
    }

    await ensurePricingConfigLoaded();
    const countryCode = detectCountryFromRequest(req);
    let quote;
    try {
      quote = quoteSubscription({ planKey, sessionCount, countryCode });
    } catch (error) {
      return res.status(400).json({ error: safeErrorMessage(error, 400),
        code: error.code || 'SUBSCRIPTION_SELECTION_INVALID',
      });
    }

    const pendingRenewal = await StudentSubscription.findOne({
      student: req.user.id,
      renewalOf: { $ne: null },
      status: 'pending_payment',
    }).select('_id status renewalOf');

    if (pendingRenewal) {
      return res.status(409).json({
        error: 'لديك طلب تجديد ينتظر الدفع. أكمل التجديد قبل اختيار باقة جديدة.',
        code: 'RENEWAL_PAYMENT_PENDING',
        subscriptionId: String(pendingRenewal._id),
        status: pendingRenewal.status,
      });
    }

    const existingOpen = await StudentSubscription.findOne({
      student: req.user.id,
      status: { $in: ['payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active', 'paused'] },
    }).select('_id status');

    if (existingOpen) {
      return res.status(409).json({
        error: 'لديك اشتراك قائم بالفعل. أكمل مراجعته أو تسكينه قبل إنشاء اشتراك جديد.',
        code: 'SUBSCRIPTION_ALREADY_OPEN',
        subscriptionId: String(existingOpen._id),
        status: existingOpen.status,
      });
    }

    const { plan } = quote;
    const update = {
      planKey: plan.key,
      section,
      sessionCount: quote.sessionCount,
      sessionsUsed: 0,
      sessionsRemaining: quote.sessionCount,
      currency: quote.currency,
      pricingRegion: quote.region,
      countryCode: quote.countryCode,
      pricePerSessionMinor: quote.pricePerSessionMinor,
      totalAmountMinor: quote.totalAmountMinor,
      status: 'pending_payment',
      circle: null,
      payment: null,
      preferredTeacher: null,
      familyBundleId: null,
      bundleGuardian: null,
      bundleSize: null,
      pricingSnapshot: {
        minStudents: plan.minStudents,
        maxStudents: plan.maxStudents,
        durationMinMinutes: plan.durationMinMinutes,
        durationMaxMinutes: plan.durationMaxMinutes,
        nameAr: plan.name.ar,
        nameEn: plan.name.en,
        durationLabelAr: plan.durationLabel.ar,
        durationLabelEn: plan.durationLabel.en,
      },
      selectedAt: new Date(),
      startedAt: null,
      completedAt: null,
    };

    const subscription = await StudentSubscription.findOneAndUpdate(
      { student: req.user.id, status: 'pending_payment', renewalOf: null },
      { $set: update, $setOnInsert: { student: req.user.id } },
      { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    return res.status(201).json({
      success: true,
      message: 'تم حفظ اختيار الباقة. لن يتم الخصم قبل إتمام خطوة الدفع.',
      checkoutReady: false,
      subscription: serializeSubscription(subscription),
    });
  } catch (error) {
    if (error?.status === 400 || error?.status === 403) {
      const publicMsg = String(error.publicMessage || error.message || 'القسم المحدد غير متوافق مع بيانات الطالب');
      return res.status(error.status).json({ error: publicMsg, code: error.code || 'SUBSCRIPTION_SELECTION_INVALID' });
    }
    return res.status(500).json({ error: 'فشل حفظ اختيار الاشتراك' });
  }
});

function attachQuerySession(query, dbSession) {
  if (dbSession && query && typeof query.session === 'function') {
    return query.session(dbSession);
  }
  return query;
}

async function runBundleTransaction(work) {
  const hasCustomStartSession = typeof mongoose.startSession === 'function'
    && mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession;
  const canTransact = hasCustomStartSession
    || (mongoose.connection?.readyState === 1 && typeof mongoose.startSession === 'function');
  if (!canTransact) {
    return work(null);
  }
  const dbSession = await mongoose.startSession();
  try {
    let output;
    await dbSession.withTransaction(async () => {
      output = await work(dbSession);
    });
    return output;
  } finally {
    await dbSession.endSession();
  }
}

router.post('/select-family-bundle', protect, authorize('guardian'), async (req, res) => {
  try {
    const planKey = String(req.body?.planKey || '').trim();
    if (planKey !== 'mini') {
      return res.status(400).json({
        error: 'باقة العيلة متاحة لحلقة الإخوة والثنائية (mini) فقط',
        code: 'FAMILY_BUNDLE_PLAN_INVALID',
      });
    }

    const rawIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
    const studentIds = [...new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))];
    if (
      studentIds.length < 2
      || studentIds.length > 3
      || studentIds.some((id) => !mongoose.Types.ObjectId.isValid(id))
    ) {
      return res.status(400).json({
        error: 'يجب اختيار 2 أو 3 أبناء صالحين لباقة العيلة',
        code: 'FAMILY_BUNDLE_SIZE_INVALID',
      });
    }

    const sessionCount = Number(req.body?.sessionCount);
    await ensurePricingConfigLoaded();
    const countryCode = detectCountryFromRequest(req);
    let quote;
    try {
      quote = quoteSubscription({ planKey: 'mini', sessionCount, countryCode });
    } catch (error) {
      return res.status(400).json({
        error: safeErrorMessage(error, 400),
        code: error.code || 'SUBSCRIPTION_PACK_INVALID',
      });
    }

    const students = [];
    for (const sid of studentIds) {
      const linked = await isGuardianLinkedToStudent(req.user.id, sid, {
        requireEnrollmentApprovalForAdults: true,
      });
      if (!linked) {
        return res.status(403).json({
          error: 'غير مصرح باختيار باقة لأحد الأبناء المحددين',
          code: 'GUARDIAN_CHILD_NOT_LINKED',
          studentId: sid,
        });
      }
      const studentDoc = await User.findById(sid)
        .select('name enrollmentSection gender age role isActive onboarding')
        .lean();
      if (!studentDoc || studentDoc.role !== 'student' || studentDoc.isActive === false) {
        return res.status(403).json({
          error: 'حساب أحد الطلاب غير متاح',
          code: 'STUDENT_ACCOUNT_UNAVAILABLE',
          studentId: sid,
        });
      }
      if (studentDoc.onboarding?.required === true && studentDoc.onboarding?.completed !== true) {
        return res.status(403).json({
          error: 'يرجى استكمال إعداد حساب الطالب الشخصي قبل اختيار الباقة',
          code: 'ONBOARDING_REQUIRED',
          studentId: sid,
        });
      }
      const gender = String(studentDoc.gender || '').trim().toLowerCase();
      const age = Number(studentDoc.age || 0);
      if (!['male', 'female'].includes(gender) || !(Number.isFinite(age) && age > 0)) {
        return res.status(400).json({
          error: 'يرجى استكمال العمر والجنس في الملف الشخصي لكل ابن قبل اختيار باقة العيلة',
          code: 'PROFILE_DEMOGRAPHICS_REQUIRED',
          studentId: sid,
        });
      }
      students.push({ ...studentDoc, gender, age });
    }

    const hasMinor = students.some((s) => s.age < 18);
    const hasAdult = students.some((s) => s.age >= 18);
    if (hasMinor && hasAdult) {
      return res.status(400).json({
        error: 'لا يمكن الجمع بين طالب قاصر وطالب بالغ (18 سنة فأكثر) في نفس باقة العيلة',
        code: 'SIBLING_BUNDLE_AGE_GROUP_MISMATCH',
      });
    }

    const allFemale = students.every((s) => s.gender === 'female');
    const allMale = students.every((s) => s.gender === 'male');
    let resolvedSection;
    if (allFemale) {
      resolvedSection = 'ladies';
    } else if (allMale) {
      resolvedSection = 'men_children';
    } else {
      const allKidsUnder12 = students.every((s) => s.age > 0 && s.age <= 12);
      if (!allKidsUnder12) {
        return res.status(400).json({
          error: 'الجمع بين الإخوة الذكور والإناث في نفس الحلقة مسموح للأطفال حتى 12 سنة فقط',
          code: 'SIBLING_BUNDLE_SAFEGUARDING_SPLIT',
        });
      }
      resolvedSection = 'men_children';
    }

    for (const student of students) {
      try {
        assertGenderAndAgeCompatibility({ student, section: resolvedSection });
      } catch (safeguardErr) {
        return res.status(safeguardErr.status || 403).json({
          error: safeguardErr.publicMessage || safeguardErr.message,
          code: safeguardErr.code || 'SAFEGUARDING_VIOLATION',
        });
      }
    }

    const bundleResult = await runBundleTransaction(async (dbSession) => {
      const conflicting = await attachQuerySession(
        StudentSubscription.findOne({
          student: { $in: studentIds },
          $or: [
            { status: { $in: ['payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active', 'paused'] } },
            { status: 'pending_payment', renewalOf: { $ne: null } },
          ],
        }).select('_id student status renewalOf'),
        dbSession
      );

      if (conflicting) {
        const err = new Error('أحد الأبناء لديه اشتراك قائم أو طلب تجديد ينتظر الدفع بالفعل');
        err.status = 409;
        err.code = 'STUDENT_HAS_ACTIVE_SUBSCRIPTION';
        err.conflictingStudentId = String(conflicting.student);
        err.subscriptionId = String(conflicting._id);
        err.subscriptionStatus = conflicting.status;
        throw err;
      }

      const priorPendingSubs = await attachQuerySession(
        StudentSubscription.find({
          student: { $in: studentIds },
          status: 'pending_payment',
          renewalOf: null,
          familyBundleId: { $ne: null },
        }).select('_id student familyBundleId'),
        dbSession
      );
      const oldBundleIds = [...new Set(
        (priorPendingSubs || []).map((s) => String(s?.familyBundleId || '').trim()).filter(Boolean)
      )];
      if (oldBundleIds.length > 0) {
        await StudentSubscription.updateMany(
          {
            familyBundleId: { $in: oldBundleIds },
            status: 'pending_payment',
            student: { $nin: studentIds },
          },
          {
            $set: {
              familyBundleId: null,
              bundleGuardian: null,
              bundleSize: null,
            },
          },
          dbSession ? { session: dbSession } : undefined
        );
      }

      const familyBundleId = `fb_${crypto.randomBytes(8).toString('hex')}`;
      const { plan } = quote;
      const selectedAt = new Date();
      const createdSubs = [];

      for (const sid of studentIds) {
        const update = {
          planKey: plan.key,
          section: resolvedSection,
          sessionCount: quote.sessionCount,
          sessionsUsed: 0,
          sessionsRemaining: quote.sessionCount,
          currency: quote.currency,
          pricingRegion: quote.region,
          countryCode: quote.countryCode,
          pricePerSessionMinor: quote.pricePerSessionMinor,
          totalAmountMinor: quote.totalAmountMinor,
          status: 'pending_payment',
          circle: null,
          payment: null,
          preferredTeacher: null,
          familyBundleId,
          bundleGuardian: req.user.id,
          bundleSize: studentIds.length,
          pricingSnapshot: {
            minStudents: plan.minStudents,
            maxStudents: plan.maxStudents,
            durationMinMinutes: plan.durationMinMinutes,
            durationMaxMinutes: plan.durationMaxMinutes,
            nameAr: plan.name.ar,
            nameEn: plan.name.en,
            durationLabelAr: plan.durationLabel.ar,
            durationLabelEn: plan.durationLabel.en,
          },
          selectedAt,
          startedAt: null,
          completedAt: null,
        };

        const sub = await StudentSubscription.findOneAndUpdate(
          { student: sid, status: 'pending_payment', renewalOf: null },
          { $set: update, $setOnInsert: { student: sid } },
          {
            returnDocument: 'after',
            upsert: true,
            runValidators: true,
            setDefaultsOnInsert: true,
            ...(dbSession ? { session: dbSession } : {}),
          }
        );
        createdSubs.push(sub);
      }

      const bundleTotalAmountMinor = createdSubs.reduce(
        (sum, s) => sum + Number(s.totalAmountMinor),
        0
      );
      const expectedTotalMinor = quote.totalAmountMinor * studentIds.length;
      if (
        !Number.isSafeInteger(bundleTotalAmountMinor)
        || bundleTotalAmountMinor !== expectedTotalMinor
      ) {
        const err = new Error('تعذر مطابقة إجمالي باقة العيلة');
        err.status = 500;
        err.code = 'FAMILY_BUNDLE_TOTAL_MISMATCH';
        throw err;
      }

      return {
        familyBundleId,
        bundleSize: studentIds.length,
        section: resolvedSection,
        currency: quote.currency,
        sessionCount: quote.sessionCount,
        pricePerSessionMinor: quote.pricePerSessionMinor,
        perStudentTotalAmountMinor: quote.totalAmountMinor,
        bundleTotalAmountMinor,
        subscriptions: createdSubs.map((s) => serializeSubscription(s)),
      };
    });

    return res.status(201).json({
      success: true,
      ...bundleResult,
    });
  } catch (error) {
    if (error?.code === 'STUDENT_HAS_ACTIVE_SUBSCRIPTION') {
      return res.status(409).json({
        error: error.message,
        code: error.code,
        conflictingStudentId: error.conflictingStudentId,
        subscriptionId: error.subscriptionId,
        status: error.subscriptionStatus,
      });
    }
    if (error?.code === 11000) {
      return res.status(409).json({
        error: 'يوجد اشتراك قيد الإنشاء لأحد الأبناء، يرجى المحاولة مجدداً',
        code: 'STUDENT_HAS_ACTIVE_SUBSCRIPTION',
      });
    }
    if (error?.status === 400 || error?.status === 403 || error?.status === 409) {
      const publicMsg = String(error.publicMessage || error.message || 'بيانات باقة العيلة غير صالحة');
      return res.status(error.status).json({
        error: publicMsg,
        code: error.code || 'FAMILY_BUNDLE_SELECTION_INVALID',
      });
    }
    return res.status(500).json({ error: 'فشل حفظ اختيار باقة العيلة' });
  }
});

router.delete('/:id/draft', protect, authorize('student', 'guardian'), async (req, res) => {
  try {
    let targetStudentId = String(req.user.id);
    if (req.user.role === 'guardian') {
      const subDoc = await StudentSubscription.findById(req.params.id).select('student').lean();
      if (!subDoc?.student) {
        return res.status(404).json({ error: 'مسودة الاشتراك غير موجودة', code: 'SUBSCRIPTION_NOT_FOUND' });
      }
      if (!(await isGuardianLinkedToStudent(req.user.id, String(subDoc.student), { requireEnrollmentApprovalForAdults: true }))) {
        return res.status(403).json({ error: 'غير مصرح بإلغاء هذه المسودة' });
      }
      targetStudentId = String(subDoc.student);
    }

    const cancelled = await StudentSubscription.findOneAndUpdate(
      { _id: req.params.id, student: targetStudentId, status: 'pending_payment' },
      { $set: { status: 'cancelled' } },
      { returnDocument: 'after' }
    );
    if (!cancelled) {
      return res.status(404).json({ error: 'مسودة الاشتراك غير موجودة أو لم تعد قابلة للإلغاء', code: 'SUBSCRIPTION_DRAFT_NOT_FOUND' });
    }
    return res.json({ success: true, subscription: serializeSubscription(cancelled) });
  } catch {
    return res.status(500).json({ error: 'تعذر إلغاء مسودة الاشتراك' });
  }
});


router.get('/admin/renewal-rescue', protect, authorize('admin'), async (req, res) => {
  try {
    const requestedSection = String(req.query.section || 'all').trim().toLowerCase();
    const section = ['men_children', 'ladies'].includes(requestedSection) ? requestedSection : 'all';
    const requestedStage = String(req.query.stage || 'all').trim().toLowerCase();
    const stage = ['completed_unrenewed', 'low_balance'].includes(requestedStage) ? requestedStage : 'all';
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));

    const queue = await buildRenewalRescueQueue({ section, stage, limit });
    return res.json({ success: true, ...queue });
  } catch (error) {
    console.error('Renewal rescue queue error:', error);
    return res.status(500).json({ error: 'تعذر تحميل قائمة إنقاذ التجديدات' });
  }
});

router.post('/admin/:id/nudge-renewal', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الاشتراك غير صالح' });
    }

    const sub = await StudentSubscription.findById(req.params.id)
      .populate('student', 'name email phone whatsappPhone isManagedChild age')
      .populate({
        path: 'preferredTeacher',
        select: 'personalInfo.fullName user',
        populate: { path: 'user', select: 'name' },
      });

    if (!sub) {
      return res.status(404).json({ error: 'الاشتراك غير موجود' });
    }

    const stage = sub.status === 'completed'
      ? (sub.completedAt && (Date.now() - new Date(sub.completedAt).getTime()) >= 44 * 3600 * 1000 ? 'churn_48h' : 'completed')
      : 'low_balance';

    const result = await dispatchSubscriptionRenewalAlert({
      subscription: sub,
      student: sub.student,
      stage,
      sendNow: true,
      notifyInApp: true,
    });

    const prevCount = Number(sub.renewalReminders?.adminNudgeCount || 0);
    sub.renewalReminders = {
      ...(sub.renewalReminders?.toObject ? sub.renewalReminders.toObject() : (sub.renewalReminders || {})),
      adminNudgeCount: prevCount + 1,
      lastAdminNudgedAt: new Date(),
      lastAdminNudgedBy: req.user.id,
    };
    await sub.save();

    await logAdminAction({
      req,
      action: 'subscription.renewal.nudged',
      entityType: 'subscription',
      entityId: sub._id,
      reason: 'إرسال تذكير تجديد يدوي من لوحة إنقاذ التجديدات',
      metadata: {
        stage,
        whatsappSent: Boolean(result.delivery?.whatsapp?.sent),
        emailSent: Boolean(result.delivery?.email?.sent),
        guardianInAppSent: Boolean(result.delivery?.guardianInApp?.sent),
        nudgeCount: prevCount + 1,
      },
    }).catch(() => {});

    return res.json({
      success: true,
      stage,
      delivery: result.delivery,
      whatsappLink: result.whatsappLink,
      whatsappMessage: result.whatsappMessage,
      renewalReminders: sub.renewalReminders,
    });
  } catch (error) {
    console.error('Nudge renewal error:', error);
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/admin/ledger', protect, authorize('admin'), async (req, res) => {
  try {
    const requestedFocus = String(req.query.focus || 'all').trim().toLowerCase();
    const allowedFocus = new Set([
      'all',
      'low_balance',
      'renewal_queued',
      'pending_payment',
      'payment_review',
      'paused',
      'active',
      'scholarships',
    ]);
    const focus = allowedFocus.has(requestedFocus) ? requestedFocus : 'all';

    const requestedSection = String(req.query.section || 'all').trim().toLowerCase();
    const sectionFilter = ['men_children', 'ladies'].includes(requestedSection) ? requestedSection : 'all';
    const rawQ = String(req.query.q || '').trim().slice(0, 120).toLowerCase();

    if (isMockMode && !isDBConnected()) {
      const allSubs = getMockSubscriptions();
      const summary = {
        awaitingPlacement: allSubs.filter((s) => s.status === 'awaiting_placement').length,
        activePackages: allSubs.filter((s) => ['active', 'placed'].includes(s.status)).length,
        lowBalance: allSubs.filter((s) => ['active', 'placed'].includes(s.status) && Number(s.sessionsRemaining ?? 99) <= 2).length,
        renewalQueued: allSubs.filter((s) => s.status === 'renewal_queued').length,
        pendingPayment: allSubs.filter((s) => s.status === 'pending_payment').length,
        paymentReview: allSubs.filter((s) => s.status === 'payment_review').length,
        paused: allSubs.filter((s) => s.status === 'paused').length,
        scholarships: allSubs.filter((s) => Boolean(s.isScholarship)).length,
      };
      const filtered = allSubs
        .filter((s) => {
          if (sectionFilter !== 'all' && s.section !== sectionFilter) return false;
          if (focus === 'low_balance') return ['active', 'placed'].includes(s.status) && Number(s.sessionsRemaining ?? 99) <= 2;
          if (focus === 'scholarships') return Boolean(s.isScholarship);
          if (focus !== 'all') return s.status === focus;
          return true;
        })
        .map((s) => {
          const student = findMockUserById(s.student?._id || s.student) || { _id: s.student, name: 'طالب', email: '' };
          const teacherObj = findMockTeacherById(s.preferredTeacher?._id || s.preferredTeacher);
          const preferredTeacher = teacherObj
            ? { ...teacherObj, user: findMockUserById(teacherObj.user) || { name: teacherObj.personalInfo?.fullName } }
            : null;
          const circle = s.circle ? findMockCircleById(s.circle?._id || s.circle) : null;
          return { ...serializeSubscription(s), student, preferredTeacher, circle };
        });
      return res.json({ success: true, summary, subscriptions: filtered });
    }

    const query = {};
    if (sectionFilter !== 'all') query.section = sectionFilter;
    if (focus === 'low_balance') {
      query.status = { $in: ['active', 'placed'] };
      query.sessionsRemaining = { $lte: 2 };
    } else if (focus === 'scholarships') {
      query.isScholarship = true;
    } else if (focus !== 'all') {
      query.status = focus;
    } else {
      query.status = {
        $in: [
          'active',
          'placed',
          'awaiting_placement',
          'renewal_queued',
          'payment_review',
          'pending_payment',
          'paused',
          'completed',
        ],
      };
    }

    const [items, countsFacet] = await Promise.all([
      StudentSubscription.find(query)
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(150)
        .populate('student', 'name email phone whatsappPhone gender age currentLevel preferredTrack')
        .populate({
          path: 'preferredTeacher',
          select: 'personalInfo user status',
          populate: { path: 'user', select: 'name email' },
        })
        .populate('circle', 'name code status schedule timezone')
        .lean(),
      mongoose.connection.readyState === 1 && typeof StudentSubscription.aggregate === 'function'
        ? StudentSubscription.aggregate([
            {
              $facet: {
                byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
                lowBalance: [
                  { $match: { status: { $in: ['active', 'placed'] }, sessionsRemaining: { $lte: 2 } } },
                  { $count: 'count' },
                ],
                scholarships: [
                  { $match: { isScholarship: true, status: { $nin: ['cancelled', 'expired'] } } },
                  { $count: 'count' },
                ],
              },
            },
          ]).catch(() => [])
        : Promise.resolve([]),
    ]);

    const statusCounts = new Map();
    const facet = countsFacet?.[0] || {};
    for (const row of facet.byStatus || []) {
      statusCounts.set(row._id, Number(row.count) || 0);
    }

    const summary = {
      awaitingPlacement: statusCounts.get('awaiting_placement') || 0,
      activePackages: (statusCounts.get('active') || 0) + (statusCounts.get('placed') || 0),
      lowBalance: facet.lowBalance?.[0]?.count || 0,
      renewalQueued: statusCounts.get('renewal_queued') || 0,
      pendingPayment: statusCounts.get('pending_payment') || 0,
      paymentReview: statusCounts.get('payment_review') || 0,
      paused: statusCounts.get('paused') || 0,
      scholarships: facet.scholarships?.[0]?.count || 0,
    };

    let rows = items.map((sub) => ({
      ...serializeSubscription(sub),
      isScholarship: Boolean(sub.isScholarship),
      student: sub.student,
      preferredTeacher: sub.preferredTeacher,
      circle: sub.circle,
    }));

    if (rawQ) {
      rows = rows.filter((row) => {
        const hay = [
          row.student?.name,
          row.student?.email,
          row.student?.phone,
          row.preferredTeacher?.personalInfo?.fullName,
          row.preferredTeacher?.user?.name,
          row.circle?.name,
          row.circle?.code,
          row.pricingSnapshot?.nameAr,
          row.pricingSnapshot?.nameEn,
          row.planKey,
          row.familyBundleId,
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(rawQ);
      });
    }

    return res.json({ success: true, summary, subscriptions: rows });
  } catch (error) {
    console.error('Admin subscription ledger error:', error.message);
    return res.status(500).json({ error: 'فشل تحميل سجل الاشتراكات' });
  }
});

router.get('/admin/placements', protect, authorize('admin'), async (req, res) => {
  try {
    const requestedStatus = String(req.query.status || 'awaiting_placement').trim();
    const allowedStatuses = new Set(['awaiting_placement', 'placed', 'active', 'all']);
    const status = allowedStatuses.has(requestedStatus) ? requestedStatus : 'awaiting_placement';
    if (isMockMode && !isDBConnected()) {
      const mockCircles = getMockCircles().filter((c) => c.status !== 'completed');
      const mockTeachers = getMockTeachers().filter((t) => t.status === 'approved');
      const subs = getMockSubscriptions().filter((s) => (
        status === 'all' ? ['awaiting_placement', 'placed', 'active'].includes(s.status) : s.status === status
      ));
      const rows = subs.map((s) => {
        const student = findMockUserById(s.student?._id || s.student) || { _id: s.student, name: 'طالب', email: '' };
        const teacherObj = findMockTeacherById(s.preferredTeacher?._id || s.preferredTeacher);
        const preferredTeacher = teacherObj
          ? { ...teacherObj, user: findMockUserById(teacherObj.user) || { name: teacherObj.personalInfo?.fullName } }
          : null;
        const circleObj = s.circle ? findMockCircleById(s.circle?._id || s.circle) : null;
        const compatibleCircles = mockCircles
          .filter((c) => String(c.teacher) === String(teacherObj?._id || '') && c.subscriptionPlanKey === s.planKey)
          .map((c) => ({
            _id: c._id,
            name: c.name,
            code: c.code,
            status: c.status,
            capacity: c.capacity || 8,
            currentCount: (c.students || []).length,
            availableSeats: Math.max(0, (c.capacity || 8) - (c.students || []).length),
            schedule: c.schedule || [],
            timezone: c.timezone || 'Africa/Cairo',
            isFlexible: false,
          }));
        const compatibleIds = new Set(compatibleCircles.map((c) => String(c._id)));
        const flexibleCircles = mockCircles
          .filter((c) => !compatibleIds.has(String(c._id)))
          .map((c) => ({
            _id: c._id,
            name: c.name,
            code: c.code,
            status: c.status,
            teacherId: c.teacher,
            planKey: c.subscriptionPlanKey,
            capacity: c.capacity || 8,
            currentCount: (c.students || []).length,
            availableSeats: Math.max(0, (c.capacity || 8) - (c.students || []).length),
            schedule: c.schedule || [],
            timezone: c.timezone || 'Africa/Cairo',
            isFlexible: true,
          }));
        return {
          ...serializeSubscription(s),
          student,
          preferredTeacher,
          circle: circleObj,
          compatibleCircles,
          flexibleCircles,
        };
      });
      return res.json({
        subscriptions: rows,
        teachers: mockTeachers.map((t) => ({
          _id: t._id,
          name: t.personalInfo?.fullName || findMockUserById(t.user)?.name || 'معلم',
          gender: t.personalInfo?.gender || 'male',
        })),
      });
    }
    const filter = status === 'all'
      ? { status: { $in: ['awaiting_placement', 'placed', 'active'] } }
      : { status };

    const subscriptions = await StudentSubscription.find(filter)
      .sort({ paidAt: 1, createdAt: 1 })
      .limit(100)
      .populate('student', 'name email phone gender age preferredTrack currentLevel')
      .populate({
        path: 'preferredTeacher',
        select: 'personalInfo user status isVerified',
        populate: { path: 'user', select: 'name email avatar' },
      })
      .populate('circle', 'name code status capacity students schedule timezone subscriptionPlanKey teacher')
      .lean();

    const [allOpenCircles, approvedTeachers] = await Promise.all([
      GroupCircle.find({
        status: { $nin: ['completed'] },
      })
        .select('name code status capacity students schedule timezone subscriptionPlanKey subscriptionSection teacher gender targetAgeGroup track level')
        .lean(),
      Teacher.find({ status: 'approved', isVerified: true })
        .select('personalInfo.fullName personalInfo.gender user')
        .populate('user', 'name email')
        .lean(),
    ]);

    const bundleIdsInQueue = [...new Set(
      subscriptions.map((s) => String(s.familyBundleId || '').trim()).filter(Boolean)
    )];
    const bundlePeers = bundleIdsInQueue.length > 0
      ? await StudentSubscription.find({
          familyBundleId: { $in: bundleIdsInQueue },
          status: { $nin: ['cancelled', 'expired'] },
        })
          .select('familyBundleId student circle status')
          .populate('student', 'gender age')
          .lean()
      : [];
    const bundleInfoById = new Map();
    for (const peer of bundlePeers) {
      const bid = String(peer.familyBundleId || '');
      if (!bid) continue;
      if (!bundleInfoById.has(bid)) {
        bundleInfoById.set(bid, { genders: new Set(), ages: [], circleIds: new Set() });
      }
      const info = bundleInfoById.get(bid);
      if (peer.student?.gender) info.genders.add(String(peer.student.gender).toLowerCase());
      if (Number(peer.student?.age) > 0) info.ages.push(Number(peer.student.age));
      if (peer.circle) info.circleIds.add(String(peer.circle));
    }

    const rows = subscriptions.map((subscription) => {
      const student = subscription.student || {};
      const bundleInfo = subscription.familyBundleId
        ? bundleInfoById.get(String(subscription.familyBundleId))
        : null;
      const allBundleKidsUnder12 = Boolean(
        bundleInfo
        && bundleInfo.ages.length >= 2
        && bundleInfo.ages.every((a) => a > 0 && a <= 12)
      );
      const isMixedKidsBundle = Boolean(
        allBundleKidsUnder12
        && bundleInfo.genders.has('male')
        && bundleInfo.genders.has('female')
      );
      const prefTeacherGender = String(subscription.preferredTeacher?.personalInfo?.gender || '').toLowerCase();
      const useKidsMixedForBundle = isMixedKidsBundle
        || (allBundleKidsUnder12 && subscription.section === 'men_children' && prefTeacherGender === 'female');
      const expectedGender = useKidsMixedForBundle
        ? 'kids_mixed'
        : circleGenderForStudent(student, subscription.section);
      const expectedAgeGroup = ageGroupForStudent(student);
      const expectedTrack = student.preferredTrack || 'memorization';
      const expectedLevel = student.currentLevel || 'beginner';

      const compatibleCircles = allOpenCircles
        .filter((circle) => {
          const sameTeacherAndPlan = (
            String(circle.teacher) === String(subscription.preferredTeacher?._id || '')
            && circle.subscriptionPlanKey === subscription.planKey
            && (!circle.subscriptionSection || circle.subscriptionSection === subscription.section)
            && !['completed', 'paused'].includes(circle.status)
            && (circle.students || []).length < operationalCapacity(circle)
          );
          if (!sameTeacherAndPlan) return false;
          if (subscription.familyBundleId) {
            const studentAge = Number(student.age || 0);
            const genderOk = useKidsMixedForBundle
              ? circle.gender === 'kids_mixed'
              : (circle.gender === expectedGender || (studentAge > 0 && studentAge <= 12 && circle.gender === 'kids_mixed'));
            const sameBundleCircle = Boolean(bundleInfo?.circleIds?.has(String(circle._id)));
            const ageOk = (useKidsMixedForBundle || circle.gender === 'kids_mixed')
              ? (studentAge > 0 && studentAge <= 12 && ['kids_4_7', 'kids_8_12'].includes(circle.targetAgeGroup))
              : sameBundleCircle && studentAge > 0 && studentAge < 18
                ? ['kids_4_7', 'kids_8_12', 'teens_13_17'].includes(circle.targetAgeGroup)
                : circle.targetAgeGroup === expectedAgeGroup;
            return genderOk && ageOk;
          }
          return (
            circle.gender === expectedGender
            && circle.targetAgeGroup === expectedAgeGroup
            && circle.track === expectedTrack
            && circle.level === expectedLevel
          );
        })
        .map((circle) => ({
          _id: circle._id,
          name: circle.name,
          code: circle.code,
          status: circle.status,
          capacity: operationalCapacity(circle),
          currentCount: (circle.students || []).length,
          availableSeats: Math.max(0, operationalCapacity(circle) - (circle.students || []).length),
          schedule: circle.schedule || [],
          timezone: circle.timezone,
          isFlexible: false,
        }));

      const compatibleIds = new Set(compatibleCircles.map((c) => String(c._id)));
      const flexibleCircles = allOpenCircles
        .filter((circle) => (
          !compatibleIds.has(String(circle._id))
          && (circle.students || []).length < operationalCapacity(circle)
        ))
        .map((circle) => ({
          _id: circle._id,
          name: circle.name,
          code: circle.code,
          status: circle.status,
          teacherId: circle.teacher,
          planKey: circle.subscriptionPlanKey,
          capacity: operationalCapacity(circle),
          currentCount: (circle.students || []).length,
          availableSeats: Math.max(0, operationalCapacity(circle) - (circle.students || []).length),
          schedule: circle.schedule || [],
          timezone: circle.timezone,
          isFlexible: true,
        }));

      return {
        ...serializeSubscription(subscription),
        student: subscription.student,
        preferredTeacher: subscription.preferredTeacher,
        compatibleCircles,
        flexibleCircles,
      };
    });

    return res.json({
      subscriptions: rows,
      teachers: approvedTeachers.map((t) => ({
        _id: t._id,
        name: t.personalInfo?.fullName || t.user?.name || 'معلم',
        gender: t.personalInfo?.gender || 'male',
      })),
    });
  } catch (error) {
    return res.status(500).json({ error: 'فشل تحميل طلبات التسكين' });
  }
});

router.get('/admin/circles', protect, authorize('admin'), async (_req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const mockTeachers = getMockTeachers().filter((t) => t.status === 'approved');
      const mockStudents = getMockUsers().filter((u) => u.role === 'student' && u.isActive !== false);
      const mockCircles = getMockCircles().filter((c) => c.status !== 'completed');
      const mockSubs = getMockSubscriptions();
      return res.json({
        success: true,
        teachers: mockTeachers.map((t) => ({
          _id: t._id,
          name: t.personalInfo?.fullName || findMockUserById(t.user)?.name || 'معلم',
          gender: t.personalInfo?.gender || 'male',
        })),
        students: mockStudents.map((s) => ({
          _id: s._id,
          name: s.name,
          email: s.email,
          gender: s.gender,
          currentLevel: s.currentLevel,
          circleId: s.circle || null,
        })),
        circles: mockCircles.map((circle) => {
          const plan = getPlan(circle.subscriptionPlanKey || 'group');
          const teacherDoc = findMockTeacherById(circle.teacher?._id || circle.teacher);
          const hydratedTeacher = teacherDoc
            ? { ...teacherDoc, user: findMockUserById(teacherDoc.user) || { name: teacherDoc.personalInfo?.fullName } }
            : null;
          const studentDocs = (circle.students || [])
            .map((sid) => findMockUserById(sid?._id || sid))
            .filter(Boolean);
          const roster = studentDocs.map((s) => {
            const sub = mockSubs.find((item) => String(item.student?._id || item.student) === String(s._id) && String(item.circle) === String(circle._id));
            return {
              _id: sub?._id || `direct-${s._id}`,
              student: { _id: s._id, name: s.name, email: s.email },
              status: sub?.status || (['active', 'full'].includes(circle.status) ? 'active' : 'placed'),
              sessionsRemaining: sub ? (sub.sessionsRemaining ?? null) : null,
              sessionCount: sub ? (sub.sessionCount ?? null) : null,
              sessionsUsed: sub ? (sub.sessionsUsed ?? null) : null,
              hasSubscription: Boolean(sub),
            };
          });
          return {
            _id: circle._id,
            name: circle.name,
            code: circle.code,
            status: circleStatusForCount(circle, plan),
            teacher: hydratedTeacher,
            plan,
            section: circle.subscriptionSection || 'men_children',
            studentCount: studentDocs.length,
            capacity: operationalCapacity(circle, plan),
            minimumToStart: plan.minStudents,
            missingToStart: Math.max(0, plan.minStudents - studentDocs.length),
            schedule: circle.schedule || [],
            timezone: circle.timezone || 'Africa/Cairo',
            startedAt: circle.startedAt || null,
            roster,
          };
        }),
      });
    }
    const [circles, approvedTeachers, allStudents] = await Promise.all([
      GroupCircle.find({ subscriptionPlanKey: { $in: ['community', 'group', 'focused', 'mini', 'private', 'private_intensive'] }, status: { $ne: 'completed' } })
        .sort({ createdAt: -1 }).limit(100)
        .populate({ path: 'teacher', select: 'personalInfo user', populate: { path: 'user', select: 'name' } })
        .populate('students', 'name email phone gender age currentLevel')
        .lean(),
      Teacher.find({ status: 'approved', isVerified: true })
        .select('personalInfo.fullName personalInfo.gender user')
        .populate('user', 'name email')
        .lean(),
      User.find({ role: 'student', isActive: { $ne: false } })
        .sort({ createdAt: -1 })
        .limit(200)
        .select('name email phone gender age currentLevel circle')
        .lean(),
    ]);
    const subscriptions = await StudentSubscription.find({ circle: { $in: circles.map(item => item._id) }, status: { $in: ['placed', 'active', 'paused', 'renewal_queued'] } })
      .populate('student', 'name email').lean();
    return res.json({
      success: true,
      teachers: approvedTeachers.map((t) => ({
        _id: t._id,
        name: t.personalInfo?.fullName || t.user?.name || 'معلم',
        gender: t.personalInfo?.gender || 'male',
      })),
      students: allStudents.map((s) => ({
        _id: s._id,
        name: s.name,
        email: s.email,
        gender: s.gender,
        currentLevel: s.currentLevel,
        circleId: s.circle || null,
      })),
      circles: circles.map(circle => {
        const plan = getPlan(circle.subscriptionPlanKey || 'group');
        const rawStudentDocs = Array.isArray(circle.students) ? circle.students : [];
        const subRoster = subscriptions.filter(item => String(item.circle) === String(circle._id) && rawStudentDocs.some(s => String(s?._id || s) === String(item.student?._id)));
        const subStudentIds = new Set(subRoster.map(item => String(item.student?._id)));
        const fallbackRoster = rawStudentDocs
          .filter(s => s && typeof s === 'object' && s._id && !subStudentIds.has(String(s._id)))
          .map(s => ({
            _id: `direct-${s._id}`,
            student: { _id: s._id, name: s.name, email: s.email },
            status: ['active', 'full'].includes(circle.status) ? 'active' : 'placed',
            // F13: students placed directly in the circle have no subscription record.
            // Never invent a plan balance for them — say explicitly that none is linked.
            sessionsRemaining: null,
            sessionCount: null,
            sessionsUsed: null,
            hasSubscription: false,
          }));
        const fullRoster = [
          ...subRoster.map(item => ({ ...serializeSubscription(item), student: item.student })),
          ...fallbackRoster,
        ];
        return {
          _id: circle._id, name: circle.name, code: circle.code, status: circleStatusForCount(circle, plan),
          teacher: circle.teacher, plan, section: circle.subscriptionSection || subRoster[0]?.section,
          studentCount: rawStudentDocs.length, capacity: operationalCapacity(circle, plan),
          minimumToStart: plan.minStudents, missingToStart: Math.max(0, plan.minStudents - rawStudentDocs.length),
          schedule: circle.schedule, timezone: circle.timezone, startedAt: circle.startedAt || null,
          roster: fullRoster,
        };
      }),
    });
  } catch (error) { return res.status(500).json({ error: 'فشل تحميل الحلقات' }); }
});

router.post('/admin/circles/:id/start', protect, authorize('admin'), async (req, res) => {
  try {
    const allowUnderMinimum = Boolean(req.body?.allowUnderMinimum);
    if (isMockMode && !isDBConnected()) {
      const circle = findMockCircleById(req.params.id);
      if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      const rows = normalizeSchedule(req.body.schedule);
      if (rows.length) circle.schedule = rows;
      if (req.body.timezone) circle.timezone = String(req.body.timezone).trim();
      circle.startedAt = circle.startedAt || new Date();
      circle.status = 'active';
      getMockSubscriptions()
        .filter((s) => String(s.circle) === String(circle._id) && s.status === 'placed')
        .forEach((s) => { s.status = 'active'; s.startedAt = new Date(); });
      return res.json({
        success: true,
        circleId: String(circle._id),
        circleName: circle.name,
        circleStatus: circle.status,
        schedule: circle.schedule,
        timezone: circle.timezone,
        startedAt: circle.startedAt,
        activatedStudentIds: circle.students || [],
      });
    }
    const result = await startSubscriptionCircle({
      circleId: req.params.id,
      schedule: req.body.schedule,
      timezone: req.body.timezone,
      allowUnderMinimum,
    });
    await logAdminAction({ req, action: 'subscription-circle.started', entityType: 'group-circle', entityId: result.circleId,
      reason: allowUnderMinimum ? 'تم تحديد المواعيد وبدء الحلقة بقرار إداري قبل اكتمال الحد الأدنى.' : 'تم تحديد المواعيد وبدء الحلقة بعد اكتمال الاشتراكات المدفوعة.',
      metadata: { studentCount: result.activatedStudentIds.length, allowUnderMinimum } }).catch(() => {});
    const recipients = [...result.activatedStudentIds, result.teacherUserId].filter(Boolean);
    await Promise.allSettled(recipients.map(id => notifyUser(id, {
      type: 'system', title: { ar: 'تم بدء الحلقة وتحديد مواعيدها', en: 'Your circle has started' },
      message: { ar: `بدأت حلقة ${result.circleName}. راجع المواعيد في لوحة المتابعة. لا تخصم الحصص إلا بعد إتمامها.`, en: `${result.circleName} has started. Check your dashboard for the schedule. Credits are consumed after session completion.` },
      data: { actionUrl: id === result.teacherUserId ? '/teacher/dashboard' : '/student/dashboard', metadata: { circleId: result.circleId } }, priority: 'high',
    })));
    return res.json({ success: true, ...result });
  } catch (error) {
    const startErrorText = String(error.publicMessage || error.message || 'فشل بدء الحلقة');
    return res.status(error.code === 'CIRCLE_NOT_FOUND' ? 404 : error.code?.includes('INVALID') ? 400 : 409)
      .json({ error: startErrorText, code: error.code || 'CIRCLE_START_FAILED' });
  }
});

router.put('/admin/circles/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const circle = findMockCircleById(req.params.id);
      if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      const { name, teacherId, schedule, timezone, capacity } = req.body || {};
      if (typeof name === 'string' && name.trim()) circle.name = name.trim().slice(0, 120);
      if (teacherId) circle.teacher = teacherId;
      if (capacity !== undefined && Number.isFinite(Number(capacity))) circle.capacity = Number(capacity);
      if (timezone && typeof timezone === 'string' && timezone.trim()) circle.timezone = timezone.trim();
      if (Array.isArray(schedule)) circle.schedule = normalizeSchedule(schedule);
      return res.json({ success: true, circle });
    }
    const circle = await GroupCircle.findById(req.params.id);
    if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });

    const { name, teacherId, schedule, timezone, capacity } = req.body || {};
    const changedFields = [];

    if (typeof name === 'string' && name.trim()) {
      circle.name = name.trim().slice(0, 120);
      changedFields.push('name');
    }

    if (teacherId && String(teacherId) !== String(circle.teacher)) {
      const nextTeacher = await Teacher.findById(teacherId);
      if (!nextTeacher || nextTeacher.status !== 'approved' || !nextTeacher.isVerified) {
        return res.status(404).json({ error: 'المعلم المختار غير موجود أو غير معتمد' });
      }
      assertGenderAndAgeCompatibility({
        teacher: nextTeacher,
        circleGender: circle.gender,
        section: circle.subscriptionSection,
      });
      circle.teacher = nextTeacher._id;
      await Promise.all([
        StudentSubscription.updateMany(
          { circle: circle._id, status: { $in: ['placed', 'active', 'paused', 'renewal_queued'] } },
          { $set: { preferredTeacher: nextTeacher._id } }
        ),
        Session.updateMany(
          {
            circle: circle._id,
            status: { $in: ['pending', 'accepted'] },
            scheduledAt: { $gt: new Date() },
          },
          { $set: { teacher: nextTeacher._id } }
        ),
      ]);
      changedFields.push('teacher');
    }

    if (capacity !== undefined && Number.isFinite(Number(capacity)) && Number(capacity) >= 1 && Number(capacity) <= 20) {
      circle.capacity = Number(capacity);
      changedFields.push('capacity');
    }

    if (timezone && typeof timezone === 'string' && timezone.trim()) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: timezone.trim() }).format();
        circle.timezone = timezone.trim();
        changedFields.push('timezone');
      } catch {
        return res.status(400).json({ error: 'المنطقة الزمنية غير صحيحة', code: 'CIRCLE_TIMEZONE_INVALID' });
      }
    }

    if (Array.isArray(schedule)) {
      const rows = normalizeSchedule(schedule);
      if (schedule.length > 0 && (!rows.length || rows.length !== schedule.length)) {
        return res.status(400).json({
          error: 'حدد أيامًا وأوقاتًا صحيحة، على أن تكون النهاية بعد البداية',
          code: 'CIRCLE_SCHEDULE_INVALID',
        });
      }
      const seen = new Set();
      for (const row of rows) {
        if (seen.has(row.day)) {
          return res.status(400).json({ error: 'حدد موعدًا واحدًا لكل يوم', code: 'CIRCLE_SCHEDULE_INVALID' });
        }
        seen.add(row.day);
      }
      circle.schedule = rows;
      changedFields.push('schedule');
    }

    await circle.save();

    await logAdminAction({
      req,
      action: 'subscription-circle.updated',
      entityType: 'group-circle',
      entityId: String(circle._id),
      reason: 'تعديل بيانات أو مواعيد أو معلم الحلقة من الإدارة',
      metadata: { changedFields, circleName: circle.name },
    }).catch(() => {});

    if (changedFields.includes('schedule') && (circle.students || []).length > 0) {
      await Promise.allSettled(
        circle.students.map((studentId) => notifyUser(studentId, {
          type: 'system',
          title: { ar: 'تحديث مواعيد الحلقة', en: 'Circle schedule updated' },
          message: {
            ar: `تم تحديث مواعيد حلقة ${circle.name}. راجع المواعيد الجديدة في لوحة المتابعة.`,
            en: `The schedule for ${circle.name} has been updated.`,
          },
          data: { actionUrl: '/student/dashboard', metadata: { circleId: String(circle._id) } },
          priority: 'high',
        }))
      );
    }

    return res.json({ success: true, circle });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل تحديث بيانات الحلقة' });
  }
});

router.post('/admin/circles/:id/students', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const circle = findMockCircleById(req.params.id);
      if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      const { studentId, sessionCount = 8 } = req.body || {};
      const student = findMockUserById(studentId);
      if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
      circle.students = Array.isArray(circle.students) ? circle.students : [];
      if (!circle.students.some((id) => String(id) === String(student._id))) {
        circle.students.push(student._id);
      }
      student.circle = circle._id;
      const isRunning = ['active', 'full'].includes(circle.status) || Boolean(circle.startedAt);
      const targetSubStatus = isRunning ? 'active' : 'placed';
      let sub = getMockSubscriptions().find((s) => String(s.student?._id || s.student) === String(student._id) && ['awaiting_placement', 'placed', 'active'].includes(s.status));
      if (sub) {
        sub.circle = circle._id;
        sub.preferredTeacher = circle.teacher;
        sub.status = targetSubStatus;
        sub.placedAt = sub.placedAt || new Date();
      } else {
        sub = addMockSubscription({
          student: student._id,
          planKey: circle.subscriptionPlanKey || 'group',
          section: circle.subscriptionSection || 'men_children',
          sessionCount: Number(sessionCount) || 8,
          sessionsUsed: 0,
          sessionsRemaining: Number(sessionCount) || 8,
          status: targetSubStatus,
          preferredTeacher: circle.teacher,
          circle: circle._id,
          placedAt: new Date(),
        });
      }
      return res.json({ success: true, circle, subscription: serializeSubscription(sub) });
    }
    const circle = await GroupCircle.findById(req.params.id);
    if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });

    const { studentId, sessionCount = 8 } = req.body || {};
    if (!studentId) return res.status(400).json({ error: 'اختر الطالب المراد إضافته للحلقة' });

    const student = await User.findOne({ _id: studentId, role: 'student' });
    if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });

    const circleTeacher = circle.teacher
      ? await Teacher.findById(circle.teacher).select('personalInfo').lean().catch(() => null)
      : null;
    assertGenderAndAgeCompatibility({
      student,
      teacher: circleTeacher,
      circleGender: circle.gender,
      section: circle.subscriptionSection,
    });

    const plan = getPlan(circle.subscriptionPlanKey || 'group');
    const maxCap = operationalCapacity(circle, plan);
    const alreadyInCircle = (circle.students || []).some((id) => String(id) === String(student._id));

    if (!alreadyInCircle) {
      if ((circle.students || []).length >= maxCap) {
        return res.status(409).json({ error: 'الحلقة مكتملة العدد بالفعل', code: 'CIRCLE_FULL' });
      }
      circle.students.push(student._id);
    }

    const isRunning = ['active', 'full'].includes(circle.status) || Boolean(circle.startedAt);
    const targetSubStatus = isRunning ? 'active' : 'placed';
    const now = new Date();

    let sub = await StudentSubscription.findOne({
      student: student._id,
      status: { $in: ['awaiting_placement', 'placed', 'active'] },
    }).sort({ createdAt: -1 });

    if (sub) {
      const targetPlanKey = circle.subscriptionPlanKey || 'group';
      const targetSection = circle.subscriptionSection || (student.gender === 'female' ? 'ladies' : 'men_children');
      if (sub.planKey !== targetPlanKey || sub.section !== targetSection) {
        return res.status(409).json({
          error: 'باقة الطالب الحالية أو قسمها لا يتطابق مع نوع وقسم هذه الحلقة',
          code: 'SUBSCRIPTION_PLAN_CIRCLE_MISMATCH',
        });
      }
      if (sub.circle && String(sub.circle) !== String(circle._id)) {
        await Promise.all([
          GroupCircle.updateOne({ _id: sub.circle }, { $pull: { students: student._id } }),
          Session.updateMany(
            {
              circle: sub.circle,
              status: { $in: ['pending', 'accepted'] },
              scheduledAt: { $gt: now },
            },
            { $pull: { attendance: { student: student._id } } }
          ),
        ]);
      }
      sub.circle = circle._id;
      sub.preferredTeacher = circle.teacher;
      sub.placedAt = sub.placedAt || now;
      sub.status = targetSubStatus;
      if (targetSubStatus === 'active' && !sub.startedAt) sub.startedAt = now;
      await sub.save();
    } else {
      const grantScholarship = Boolean(req.body?.grantScholarship);
      if (!grantScholarship) {
        return res.status(409).json({
          error: 'لا يمكن إضافة طالب للحلقة بدون اشتراك مدفوع؛ استخدم خيار المنحة الدراسية الصريح (grantScholarship) عند الحاجة',
          code: 'PAID_SUBSCRIPTION_REQUIRED',
        });
      }
      const validCount = [4, 8, 12, 24].includes(Number(sessionCount)) ? Number(sessionCount) : 8;
      sub = await StudentSubscription.create({
        student: student._id,
        planKey: circle.subscriptionPlanKey || 'group',
        section: circle.subscriptionSection || (student.gender === 'female' ? 'ladies' : 'men_children'),
        sessionCount: validCount,
        sessionsUsed: 0,
        sessionsRemaining: validCount,
        currency: 'EGP',
        pricePerSessionMinor: 0,
        totalAmountMinor: 0,
        isScholarship: true,
        status: targetSubStatus,
        preferredTeacher: circle.teacher,
        circle: circle._id,
        placedAt: now,
        startedAt: targetSubStatus === 'active' ? now : undefined,
        pricingSnapshot: plan ? {
          minStudents: plan.minStudents,
          maxStudents: plan.maxStudents,
          durationMinMinutes: plan.durationMinMinutes,
          durationMaxMinutes: plan.durationMaxMinutes,
          nameAr: plan.name?.ar || plan.nameAr,
          nameEn: plan.name?.en || plan.nameEn,
          durationLabelAr: plan.durationLabel?.ar || plan.durationLabelAr,
          durationLabelEn: plan.durationLabel?.en || plan.durationLabelEn,
        } : undefined,
      });
    }

    circle.status = circleStatusForCount(circle, plan);
    await circle.save();

    student.circle = circle._id;
    await student.save();

    if (isRunning) {
      await Session.updateMany(
        {
          circle: circle._id,
          status: { $in: ['pending', 'accepted'] },
          scheduledAt: { $gt: now },
          'attendance.student': { $ne: student._id },
        },
        { $push: { attendance: { student: student._id, status: 'pending' } } }
      );
    }

    await logAdminAction({
      req,
      action: 'subscription-circle.student-added',
      entityType: 'group-circle',
      entityId: String(circle._id),
      reason: 'إضافة طالب إلى الحلقة من الإدارة',
      metadata: { studentId: String(student._id), studentName: student.name },
    }).catch(() => {});

    return res.json({ success: true, circle, subscription: serializeSubscription(sub) });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل إضافة الطالب للحلقة' });
  }
});

router.delete('/admin/circles/:id/students/:studentId', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const circle = findMockCircleById(req.params.id);
      if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      const { studentId } = req.params;
      circle.students = (circle.students || []).filter((id) => String(id) !== String(studentId));
      const student = findMockUserById(studentId);
      if (student && String(student.circle) === String(circle._id)) student.circle = null;
      getMockSubscriptions()
        .filter((s) => String(s.student?._id || s.student) === String(studentId) && String(s.circle) === String(circle._id))
        .forEach((s) => { s.status = 'awaiting_placement'; s.circle = null; });
      return res.json({ success: true, circle });
    }
    const circle = await GroupCircle.findById(req.params.id);
    if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });

    const { studentId } = req.params;
    circle.students = (circle.students || []).filter((id) => String(id) !== String(studentId));

    const plan = getPlan(circle.subscriptionPlanKey || 'group');
    circle.status = circleStatusForCount(circle, plan);
    await circle.save();

    await Promise.all([
      User.updateOne({ _id: studentId, circle: circle._id }, { $unset: { circle: 1 } }),
      StudentSubscription.updateMany(
        { student: studentId, circle: circle._id, status: { $in: ['placed', 'active', 'paused'] } },
        { $set: { status: 'awaiting_placement', circle: null } }
      ),
      StudentSubscription.updateMany(
        { student: studentId, circle: circle._id, status: 'renewal_queued' },
        { $set: { circle: null } }
      ),
      Session.updateMany(
        {
          circle: circle._id,
          status: { $in: ['pending', 'accepted'] },
          scheduledAt: { $gt: new Date() },
        },
        { $pull: { attendance: { student: studentId } } }
      ),
    ]);

    await logAdminAction({
      req,
      action: 'subscription-circle.student-removed',
      entityType: 'group-circle',
      entityId: String(circle._id),
      reason: 'إزالة طالب من الحلقة من الإدارة وإعادته لطابور التسكين',
      metadata: { studentId: String(studentId) },
    }).catch(() => {});

    return res.json({ success: true, circle });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل إزالة الطالب من الحلقة' });
  }
});

router.post('/admin/circles', protect, authorize('admin'), async (req, res) => {
  try {
    const {
      name,
      teacherId,
      planKey = 'group',
      section = 'men_children',
      track = 'memorization',
      level = 'beginner',
      gender = 'men',
      targetAgeGroup = 'adults',
      schedule = [],
      timezone = 'Africa/Cairo',
    } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'اسم المجموعة مطلوب' });
    }
    if (!teacherId) {
      return res.status(400).json({ error: 'اختر المعلم المسؤول عن المجموعة' });
    }
    if (isMockMode && !isDBConnected()) {
      const plan = getPlan(planKey) || getPlan('group');
      const circle = addMockCircle({
        name: String(name).trim().slice(0, 120),
        track: ['memorization', 'tajweed_ijazah', 'kids_foundation'].includes(track) ? track : 'memorization',
        level: ['beginner', 'intermediate', 'advanced', 'ijazah'].includes(level) ? level : 'beginner',
        gender: ['boys', 'girls', 'men', 'women', 'kids_mixed'].includes(gender) ? gender : (section === 'ladies' ? 'women' : 'men'),
        targetAgeGroup: ['kids_4_7', 'kids_8_12', 'teens_13_17', 'adults'].includes(targetAgeGroup) ? targetAgeGroup : 'adults',
        capacity: plan.maxStudents || 8,
        subscriptionSection: section === 'ladies' ? 'ladies' : 'men_children',
        teacher: teacherId,
        students: [],
        schedule: normalizeSchedule(schedule),
        timezone: String(timezone || 'Africa/Cairo').trim().slice(0, 80) || 'Africa/Cairo',
        status: 'forming',
        subscriptionPlanKey: plan.key,
      });
      return res.status(201).json({ success: true, circle });
    }
    const teacher = await Teacher.findById(teacherId);
    if (!teacher || teacher.status !== 'approved' || !teacher.isVerified) {
      return res.status(404).json({ error: 'المعلم غير موجود أو غير معتمد' });
    }

    const resolvedSection = section === 'ladies' ? 'ladies' : 'men_children';
    const resolvedGender = ['boys', 'girls', 'men', 'women', 'kids_mixed'].includes(gender)
      ? gender
      : (resolvedSection === 'ladies' ? 'women' : 'men');
    assertGenderAndAgeCompatibility({
      teacher,
      circleGender: resolvedGender,
      section: resolvedSection,
    });

    const plan = getPlan(planKey) || getPlan('group');
    const normalizedSchedule = normalizeSchedule(schedule);

    const circle = await GroupCircle.create({
      name: String(name).trim().slice(0, 120),
      track: ['memorization', 'tajweed_ijazah', 'kids_foundation'].includes(track) ? track : 'memorization',
      level: ['beginner', 'intermediate', 'advanced', 'ijazah'].includes(level) ? level : 'beginner',
      gender: resolvedGender,
      targetAgeGroup: ['kids_4_7', 'kids_8_12', 'teens_13_17', 'adults'].includes(targetAgeGroup) ? targetAgeGroup : 'adults',
      capacity: plan.maxStudents || 8,
      subscriptionSection: resolvedSection,
      teacher: teacher._id,
      students: [],
      schedule: normalizedSchedule,
      timezone: String(timezone || 'Africa/Cairo').trim().slice(0, 80) || 'Africa/Cairo',
      status: 'forming',
      pricePerSession: {
        egp: (plan.pricePerSessionMinor || 5500) / 100,
        usd: 1,
      },
      subscriptionPlanKey: plan.key,
    });

    await logAdminAction({
      req,
      action: 'subscription-circle.created-by-admin',
      entityType: 'group-circle',
      entityId: String(circle._id),
      reason: 'إنشاء مجموعة جديدة من لوحة الإدارة',
      metadata: { name: circle.name, planKey: circle.subscriptionPlanKey },
    }).catch(() => {});

    return res.status(201).json({ success: true, circle });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل إنشاء المجموعة' });
  }
});

/**
 * F16 — what will actually be cancelled if this circle is deleted?
 * Shown in the confirmation dialog before the destructive click.
 */
router.get('/admin/circles/:id/impact', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الحلقة غير صالح' });
    }
    const circle = await GroupCircle.findById(req.params.id).select('name code students status').lean();
    if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });

    const now = new Date();
    const [upcomingSessions, activeSubscriptions, renewalQueued] = await Promise.all([
      Session.countDocuments({
        circle: circle._id,
        status: { $in: ['pending', 'accepted'] },
        scheduledAt: { $gte: now },
      }),
      StudentSubscription.countDocuments({
        circle: circle._id,
        status: { $in: ['placed', 'active', 'paused'] },
      }),
      StudentSubscription.countDocuments({ circle: circle._id, status: 'renewal_queued' }),
    ]);

    return res.json({
      circleId: String(circle._id),
      circleName: circle.name || '',
      circleCode: circle.code || '',
      impact: {
        students: Array.isArray(circle.students) ? circle.students.length : 0,
        upcomingSessions: Number(upcomingSessions) || 0,
        activeSubscriptions: Number(activeSubscriptions) || 0,
        renewalQueued: Number(renewalQueued) || 0,
      },
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/admin/circles/:id', protect, authorize('admin'), async (req, res) => {
  try {
    // F16: deletion cancels future sessions — a written reason is mandatory.
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 10) {
      return res.status(400).json({
        error: 'سبب حذف الحلقة إلزامي (10 أحرف على الأقل)',
        code: 'CIRCLE_DELETE_REASON_REQUIRED',
      });
    }

    if (isMockMode && !isDBConnected()) {
      const circle = findMockCircleById(req.params.id);
      if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      getMockUsers().forEach((u) => {
        if (String(u.circle) === String(circle._id)) u.circle = null;
      });
      getMockSubscriptions().forEach((s) => {
        if (String(s.circle) === String(circle._id)) {
          s.circle = null;
          s.status = 'awaiting_placement';
        }
      });
      deleteMockCircle(circle._id);
      return res.json({ success: true, deletedId: String(circle._id) });
    }
    const circle = await GroupCircle.findById(req.params.id);
    if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });

    const circleId = circle._id;
    const circleName = circle.name;
    const now = new Date();

    const [upcomingSessions, activeSubscriptions] = await Promise.all([
      Session.countDocuments({
        circle: circleId,
        status: { $in: ['pending', 'accepted'] },
        scheduledAt: { $gte: now },
      }),
      StudentSubscription.countDocuments({ circle: circleId, status: { $in: ['placed', 'active', 'paused'] } }),
    ]);

    const runDeleteCircle = async (session) => {
      const opts = session ? { session } : undefined;

      // Fail-closed FIRST: no circle disappears without its audit row.
      let auditEntry;
      try {
        auditEntry = await logAdminAction({
          req,
          action: 'subscription-circle.deleted-by-admin',
          entityType: 'group-circle',
          entityId: String(circleId),
          reason,
          metadata: {
            circleName,
            cancelledSessions: Number(upcomingSessions) || 0,
            affectedSubscriptions: Number(activeSubscriptions) || 0,
          },
          before: {
            name: circleName,
            status: circle.status,
            students: Array.isArray(circle.students) ? circle.students.length : 0,
          },
          after: null,
          session,
        });
      } catch (auditError) {
        if (auditError && typeof auditError === 'object' && !auditError.code) {
          auditError.code = 'AUDIT_LOG_REQUIRED';
        }
        throw auditError;
      }
      if (!auditEntry && mongoose.connection.readyState === 1) {
        const err = new Error('Circle deletion audit record could not be written');
        err.code = 'AUDIT_LOG_REQUIRED';
        throw err;
      }

      await Promise.all([
        User.updateMany({ circle: circleId }, { $unset: { circle: 1 } }, opts),
        StudentSubscription.updateMany(
          { circle: circleId, status: { $in: ['placed', 'active', 'paused'] } },
          { $set: { status: 'awaiting_placement', circle: null } },
          opts
        ),
        StudentSubscription.updateMany(
          { circle: circleId, status: 'renewal_queued' },
          { $set: { circle: null } },
          opts
        ),
        Session.updateMany(
          { circle: circleId, status: { $in: ['pending', 'accepted'] } },
          {
            $set: {
              status: 'cancelled',
              cancellationReason: `تم حذف الحلقة من الإدارة: ${reason}`.slice(0, 240),
            },
          },
          opts
        ),
      ]);

      await GroupCircle.findByIdAndDelete(circleId, opts);
    };

    const canTransact = mongoose.connection.readyState === 1 && typeof mongoose.startSession === 'function';
    if (canTransact) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(() => runDeleteCircle(session));
      } finally {
        await session.endSession();
      }
    } else {
      await runDeleteCircle(null);
    }

    return res.json({
      success: true,
      deletedId: String(circleId),
      cancelledSessions: Number(upcomingSessions) || 0,
      affectedSubscriptions: Number(activeSubscriptions) || 0,
    });
  } catch (error) {
    const status = error?.code === 'AUDIT_LOG_REQUIRED' ? 500 : 400;
    return res.status(status).json({
      error: error?.code === 'AUDIT_LOG_REQUIRED'
        ? 'تعذر تسجيل حذف الحلقة — أُلغيت العملية'
        : (safeErrorMessage(error, status) || 'فشل حذف الحلقة'),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

router.put('/admin/circles/:id/status', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const circle = findMockCircleById(req.params.id);
      if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      const requestedStatus = String(req.body?.status || '').trim();
      if (!['active', 'paused'].includes(requestedStatus)) {
        return res.status(400).json({ error: 'الحالة المطلوبة غير صحيحة' });
      }
      circle.status = requestedStatus;
      return res.json({ success: true, circle });
    }
    const circle = await GroupCircle.findById(req.params.id);
    if (!circle) return res.status(404).json({ error: 'الحلقة غير موجودة' });

    const requestedStatus = String(req.body?.status || '').trim();
    if (!['active', 'paused'].includes(requestedStatus)) {
      return res.status(400).json({ error: 'الحالة المطلوبة غير صحيحة' });
    }

    const plan = getPlan(circle.subscriptionPlanKey);
    if (requestedStatus === 'paused') {
      circle.status = 'paused';
    } else {
      const probeCircle = {
        status: circle.startedAt ? 'active' : 'forming',
        students: circle.students,
        capacity: circle.capacity,
        subscriptionPlanKey: circle.subscriptionPlanKey,
      };
      circle.status = circleStatusForCount(probeCircle, plan);
    }
    await circle.save();

    await logAdminAction({
      req,
      action: requestedStatus === 'paused' ? 'subscription-circle.paused' : 'subscription-circle.resumed',
      entityType: 'group-circle',
      entityId: String(circle._id),
      reason: String(req.body?.reason || (requestedStatus === 'paused' ? 'إيقاف مؤقت للحلقة من الإدارة' : 'استئناف الحلقة من الإدارة')).slice(0, 200),
      metadata: { status: circle.status },
    }).catch(() => {});

    return res.json({ success: true, circle });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) || 'فشل تحديث حالة الحلقة' });
  }
});

router.post('/admin/:id/place', protect, authorize('admin'), async (req, res) => {
  try {
    if (isMockMode && !isDBConnected()) {
      const sub = findMockSubscriptionById(req.params.id);
      if (!sub) return res.status(404).json({ error: 'الاشتراك غير موجود' });
      let circle = req.body?.existingCircleId ? findMockCircleById(req.body.existingCircleId) : null;
      if (!circle) {
        const plan = getPlan(sub.planKey || 'group');
        circle = addMockCircle({
          name: String(req.body?.circleName || '').trim() || `مجموعة ${plan?.name?.ar || 'القرآن الكريم'}`,
          subscriptionPlanKey: sub.planKey || 'group',
          subscriptionSection: sub.section || 'men_children',
          capacity: plan?.maxStudents || 8,
          teacher: req.body?.teacherId || sub.preferredTeacher || 'mock-teacher-1',
          students: [],
          schedule: normalizeSchedule(req.body?.schedule || []),
          timezone: String(req.body?.timezone || 'Africa/Cairo').trim(),
          status: req.body?.startImmediately ? 'active' : 'forming',
          startedAt: req.body?.startImmediately ? new Date() : null,
        });
      } else {
        if (req.body?.circleName && String(req.body.circleName).trim()) {
          circle.name = String(req.body.circleName).trim();
        }
        if (Array.isArray(req.body?.schedule) && req.body.schedule.length) {
          circle.schedule = normalizeSchedule(req.body.schedule);
        }
        if (req.body?.timezone) circle.timezone = String(req.body.timezone).trim();
        if (req.body?.startImmediately) {
          circle.status = 'active';
          circle.startedAt = circle.startedAt || new Date();
        }
      }
      const studentId = sub.student?._id || sub.student;
      if (studentId && !circle.students.some((id) => String(id) === String(studentId))) {
        circle.students.push(studentId);
      }
      const student = findMockUserById(studentId);
      if (student) student.circle = circle._id;
      const isActive = ['active', 'full'].includes(circle.status) || Boolean(circle.startedAt);
      sub.circle = circle._id;
      sub.status = isActive ? 'active' : 'placed';
      sub.placedAt = new Date();
      if (isActive) sub.startedAt = new Date();
      return res.json({
        success: true,
        subscriptionId: String(sub._id),
        subscriptionStatus: sub.status,
        circleId: String(circle._id),
        circleName: circle.name,
        circleCode: circle.code,
        circleStatus: circle.status,
        createdCircle: !req.body?.existingCircleId,
        currentStudentsCount: circle.students.length,
        capacity: circle.capacity || 8,
        schedule: circle.schedule || [],
        timezone: circle.timezone || 'Africa/Cairo',
      });
    }
    const result = await placeSubscription({
      subscriptionId: req.params.id,
      existingCircleId: req.body?.existingCircleId,
      circleName: req.body?.circleName,
      schedule: req.body?.schedule,
      timezone: req.body?.timezone,
      teacherId: req.body?.teacherId,
      allowFlexibleCircle: Boolean(req.body?.allowFlexibleCircle),
    });

    if (req.body?.startImmediately && Array.isArray(req.body?.schedule) && req.body.schedule.length > 0 && !['active', 'full'].includes(result.circleStatus)) {
      const started = await startSubscriptionCircle({
        circleId: result.circleId,
        schedule: req.body.schedule,
        timezone: req.body.timezone || 'Africa/Cairo',
        allowUnderMinimum: true,
      });
      result.circleStatus = started.circleStatus || 'active';
      result.subscriptionStatus = 'active';
      result.activatedStudentIds = started.activatedStudentIds || [result.studentId];
    }

    await logAdminAction({
      req,
      action: 'subscription.placed',
      entityType: 'student-subscription',
      entityId: req.params.id,
      reason: 'تم تسكين الطالب في حلقة الاشتراك بعد اعتماد الدفع.',
      metadata: {
        circleId: result.circleId,
        teacherId: result.teacherId,
        circleStatus: result.circleStatus,
      },
    }).catch(() => {});

    if (result.subscriptionStatus === 'active') {
      const targetStudentIds = result.activatedStudentIds || [result.studentId];
      await Promise.allSettled([
        ...targetStudentIds.map((studentId) => notifyUser(studentId, {
          type: 'system',
          title: { ar: 'تم انضمامك للحلقة النشطة', en: 'You joined an active circle' },
          message: {
            ar: `تم انضمامك لحلقة ${result.circleName || 'الاشتراك'} الجارية وتفعيل اشتراكك.`,
            en: `You joined ${result.circleName || 'your circle'} and your subscription is now active.`,
          },
          data: {
            actionUrl: '/student/dashboard',
            metadata: {
              subscriptionId: result.subscriptionId,
              circleId: result.circleId,
              status: 'active',
            },
          },
          priority: 'high',
        })),
        ...targetStudentIds.map((studentId) => notifyGuardiansForStudent(studentId, {
          type: 'system',
          title: { ar: 'تم تفعيل حلقة طفلك', en: "Your child's circle is now active" },
          message: {
            ar: `تم انضمام طفلك لحلقة ${result.circleName || 'الاشتراك'} الجارية وتفعيل الاشتراك.`,
            en: `Your child joined ${result.circleName || 'the active circle'} and the subscription is now active.`,
          },
          data: {
            actionUrl: '/guardian/dashboard',
            metadata: {
              subscriptionId: result.subscriptionId,
              circleId: result.circleId,
              studentId: String(studentId),
              status: 'active',
            },
          },
          priority: 'high',
        })),
      ]);
    } else {
      await notifyUser(result.studentId, {
        type: 'system',
        title: { ar: 'تم تسكينك في الحلقة', en: 'You have been placed in a circle' },
        message: {
          ar: `تم وضعك في ${result.circleName || 'الحلقة'} مع المعلم الذي اخترته. سيتم تحديد المواعيد وبدء الحلقة من الإدارة بعد اكتمال العدد.`,
          en: `You were placed in ${result.circleName || 'the circle'} with your selected tutor. Administration will set the schedule and start the circle after its minimum size is reached.`,
        },
        data: {
          actionUrl: '/student/dashboard',
          metadata: {
            subscriptionId: result.subscriptionId,
            circleId: result.circleId,
            status: result.subscriptionStatus,
          },
        },
        priority: 'high',
      }).catch(() => {});

      notifyGuardiansForStudent(result.studentId, {
        type: 'system',
        title: { ar: 'تم تسكين طفلك في الحلقة', en: 'Your child has been placed in a circle' },
        message: {
          ar: `تم وضع طفلك في ${result.circleName || 'الحلقة'} مع المعلم المختار، وسيتم إشعارك فور اعتماد جدول المواعيد.`,
          en: `Your child was placed in ${result.circleName || 'the circle'} with your selected tutor. You will be notified once the schedule starts.`,
        },
        data: {
          actionUrl: '/guardian/dashboard',
          metadata: {
            subscriptionId: result.subscriptionId,
            circleId: result.circleId,
            studentId: String(result.studentId),
            status: result.subscriptionStatus,
          },
        },
        priority: 'high',
      }).catch(() => {});
    }

    if (result.teacherUserId) {
      notifyUser(result.teacherUserId, {
        type: 'system',
        title: { ar: 'طالب جديد في حلقة الاشتراك', en: 'New learner in your subscription circle' },
        message: {
          ar: `تم تسكين طالب جديد في ${result.circleName || 'إحدى حلقاتك'} بواسطة الإدارة.`,
          en: `Administration placed a new learner in ${result.circleName || 'one of your circles'}.`,
        },
        data: {
          actionUrl: '/teacher/dashboard',
          metadata: {
            circleId: result.circleId,
            subscriptionId: result.subscriptionId,
          },
        },
      }).catch(() => {});
    }

    return res.json({ success: true, ...result });
  } catch (error) {
    const statusByCode = {
      SUBSCRIPTION_NOT_FOUND: 404,
      STUDENT_NOT_FOUND: 404,
      PREFERRED_TEACHER_UNAVAILABLE: 409,
      SUBSCRIPTION_NOT_READY_FOR_PLACEMENT: 409,
      PREFERRED_TEACHER_REQUIRED: 409,
      CIRCLE_NOT_COMPATIBLE: 409,
      LADIES_SECTION_STUDENT_MISMATCH: 400,
      CIRCLE_FULL: 409,
      SUBSCRIPTION_PLAN_INVALID: 400,
    };
    const placeErrorText = String(error.publicMessage || error.message || 'فشل تسكين الطالب');
    return res.status(statusByCode[error.code] || 400).json({
      error: placeErrorText,
      code: error.code || 'SUBSCRIPTION_PLACEMENT_FAILED',
    });
  }
});

/**
 * F15 — one admin lifecycle endpoint for a subscription: pause / resume /
 * extend_sessions / cancel. Every action requires a written reason and writes an
 * audit row with `before` and `after` snapshots (fail-closed inside a transaction).
 */
const LIFECYCLE_ACTIONS = new Set(['pause', 'resume', 'extend_sessions', 'cancel']);

function serializeLifecycleSnapshot(sub) {
  return {
    status: sub.status,
    circle: sub.circle ? String(sub.circle) : null,
    sessionCount: Number(sub.sessionCount || 0),
    sessionsUsed: Number(sub.sessionsUsed || 0),
    sessionsRemaining: Number(sub.sessionsRemaining || 0),
    totalAmountMinor: Number(sub.totalAmountMinor || 0),
    isScholarship: Boolean(sub.isScholarship),
  };
}

function lifecycleTransitionError(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.lifecycleReject = { status, code, message };
  return error;
}

/**
 * Apply an admin lifecycle action to a freshly read subscription document.
 * `seatedInCircle` is the real circle-ownership check read under the circle
 * revision lock. When it is false, `subscription.circle` is only a stale copied
 * reference: transitions that would (re)enter a live circle status park the
 * subscription in `awaiting_placement` and clear the reference so no refund
 * co-tenancy check, settlement or later lifecycle call can treat it as a seat
 * holder. Returns an `error` descriptor for rejected transitions without
 * mutating the document.
 */
function applyLifecycleTransition(subscription, { action, requestedSessions, now, seatedInCircle }) {
  let forfeitedSessions = 0;
  let addedSessions = 0;
  let oldCircleId = null;
  const liveSeatHolder = LIVE_CIRCLE_SEAT_STATUSES.includes(String(subscription.status || ''));

  if (action === 'pause') {
    if (subscription.status !== 'active' && subscription.status !== 'placed') {
      return { error: {
        status: 409,
        code: 'SUBSCRIPTION_NOT_PAUSABLE',
        message: 'لا يمكن تجميد اشتراك في حالته الحالية',
      } };
    }
    subscription.status = 'paused';
    // US-026 review fix: `paused` counts as a live circle seat holder. A stale
    // or unverifiable circle reference must not become a phantom co-tenant that
    // blocks refunds/release — keep the pause but drop the unowned circle.
    if (!subscription.circle || !seatedInCircle) {
      subscription.circle = null;
    }
  } else if (action === 'resume') {
    if (subscription.status !== 'paused') {
      return { error: {
        status: 409,
        code: 'SUBSCRIPTION_NOT_PAUSED',
        message: 'لا يمكن استئناف اشتراك غير مجمّد',
      } };
    }
    if (subscription.circle && seatedInCircle) {
      subscription.status = 'active';
    } else {
      subscription.status = 'awaiting_placement';
      subscription.circle = null;
    }
  } else if (action === 'extend_sessions') {
    const requested = Number(requestedSessions);
    if (!Number.isInteger(requested) || requested < 1 || requested > 24) {
      return { error: {
        status: 400,
        code: 'INVALID_EXTENSION_AMOUNT',
        message: 'عدد الحصص التعويضية يجب أن يكون رقماً بين 1 و24',
      } };
    }
    addedSessions = requested;
    subscription.sessionCount = Number(subscription.sessionCount || 0) + requested;
    subscription.sessionsRemaining = Number(subscription.sessionsRemaining || 0) + requested;
    // Free compensation sessions: the price snapshot is intentionally untouched.
    if (['completed', 'expired'].includes(subscription.status) && subscription.sessionsRemaining > 0) {
      if (subscription.circle && seatedInCircle) {
        subscription.status = 'active';
      } else {
        subscription.status = 'awaiting_placement';
        subscription.circle = null;
      }
      subscription.completedAt = undefined;
    }
  } else {
    if (['cancelled', 'expired'].includes(subscription.status)) {
      return { error: {
        status: 409,
        code: 'SUBSCRIPTION_TERMINAL_STATE',
        message: 'الاشتراك ملغى أو منتهٍ بالفعل',
      } };
    }
    forfeitedSessions = Number(subscription.sessionsRemaining || 0);
    oldCircleId = subscription.circle;
    subscription.status = 'cancelled';
    subscription.circle = null;
    subscription.cancelledAt = now;
  }

  return { forfeitedSessions, addedSessions, oldCircleId, liveSeatHolder };
}

router.patch('/admin/:id/lifecycle', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الاشتراك غير صالح', code: 'INVALID_SUBSCRIPTION_ID' });
    }

    const action = String(req.body?.action || '').trim();
    if (!LIFECYCLE_ACTIONS.has(action)) {
      return res.status(400).json({
        error: 'الإجراء يجب أن يكون: pause أو resume أو extend_sessions أو cancel',
        code: 'INVALID_LIFECYCLE_ACTION',
      });
    }

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 10) {
      return res.status(400).json({
        error: 'سبب تعديل الاشتراك إلزامي (10 أحرف على الأقل)',
        code: 'SUBSCRIPTION_LIFECYCLE_REASON_REQUIRED',
      });
    }

    const canTransact = mongoose.connection.readyState === 1 && typeof mongoose.startSession === 'function';
    if (!canTransact && !isSeatLockTestDouble()) {
      // Production/reconnect guard: never fall through to the unlocked legacy
      // path or buffer a query while the database is not ready.
      return res.status(503).json({
        error: 'قاعدة البيانات غير جاهزة لتنفيذ عملية على الاشتراك؛ حاول مرة أخرى',
        code: 'DATABASE_NOT_READY',
      });
    }

    const now = new Date();

    const runLifecycle = async (subscription, session, validateSeat) => {
      const opts = session ? { session } : undefined;
      const before = serializeLifecycleSnapshot(subscription);

      // US-026: take the shared circle revision lock inside the transaction
      // BEFORE deciding whether this transition may activate, retain or release
      // the circle seat. When connected, membership is read after the lock so a
      // concurrent refund of a source/co-tenant serializes on the circle
      // document (WriteConflict -> withTransaction retries with a fresh
      // snapshot and re-reads the subscription too).
      await lockCircleRevisions([subscription.circle], session);
      const seatedInCircle = validateSeat && subscription.circle
        ? await isStudentSeatedInCircle(subscription.circle, subscription.student, session)
        : true;
      const applied = applyLifecycleTransition(subscription, {
        action,
        requestedSessions: req.body?.sessions,
        now,
        seatedInCircle,
      });
      if (applied.error) {
        throw lifecycleTransitionError(applied.error.status, applied.error.code, applied.error.message);
      }
      const after = serializeLifecycleSnapshot(subscription);

      // Fail-closed FIRST: write the audit record before mutating subscription/circle state.
      let auditEntry;
      try {
        auditEntry = await logAdminAction({
          req,
          action: `subscription.lifecycle.${action}`,
          entityType: 'student-subscription',
          entityId: String(subscription._id),
          reason,
          metadata: {
            action,
            studentId: String(subscription.student || ''),
            forfeitedSessions: applied.forfeitedSessions,
            addedSessions: applied.addedSessions,
            billed: action === 'extend_sessions' ? false : undefined,
          },
          before,
          after,
          session,
        });
      } catch (auditError) {
        if (auditError && typeof auditError === 'object' && !auditError.code) {
          auditError.code = 'AUDIT_LOG_REQUIRED';
        }
        throw auditError;
      }
      if (!auditEntry && mongoose.connection.readyState === 1) {
        const err = new Error('Subscription lifecycle audit record could not be written');
        err.code = 'AUDIT_LOG_REQUIRED';
        throw err;
      }

      const setFields = {
        status: subscription.status,
        circle: subscription.circle ?? null,
        sessionCount: subscription.sessionCount,
        sessionsRemaining: subscription.sessionsRemaining,
      };
      if (action === 'cancel') setFields.cancelledAt = now;
      const update = { $set: setFields };
      if (subscription.completedAt === undefined) update.$unset = { completedAt: 1 };

      await StudentSubscription.updateOne({ _id: subscription._id }, update, opts);

      if (action === 'cancel' && applied.oldCircleId) {
        const studentId = subscription.student;
        if (session) {
          // US-026: do not evict a seat still held by another live subscription
          // for the same student+circle (e.g. an active renewal that settlement
          // just activated). Only a live cancelled holder that is the last live
          // holder releases the roster/User.circle/attendance projections, and
          // then detaches its paid queued renewals exactly like a refund.
          await releaseCircleSeatForSubscription({
            circleId: applied.oldCircleId,
            studentId,
            subscriptionId: subscription._id,
            wasLiveSeatHolder: applied.liveSeatHolder,
            session,
          });
        } else {
          // Non-transactional mock/unit path: previous unconditional detach.
          await Promise.all([
            GroupCircle.updateOne({ _id: applied.oldCircleId }, { $pull: { students: studentId } }, opts),
            User.updateOne({ _id: studentId, circle: applied.oldCircleId }, { $unset: { circle: 1 } }, opts),
            Session.updateMany(
              { circle: applied.oldCircleId, status: { $in: ['pending', 'accepted'] }, scheduledAt: { $gt: now } },
              { $pull: { attendance: { student: studentId } } },
              opts
            ),
          ]);
        }
      }
      return {
        success: true,
        action,
        subscriptionId: String(subscription._id),
        before,
        after,
        forfeitedSessions: applied.forfeitedSessions,
        addedSessions: applied.addedSessions,
        billed: action === 'extend_sessions' ? false : null,
      };
    };

    if (canTransact) {
      const session = await mongoose.startSession();
      let body = null;
      try {
        await session.withTransaction(async () => {
          const subscription = await StudentSubscription.findById(req.params.id).session(session);
          if (!subscription) {
            throw lifecycleTransitionError(404, 'SUBSCRIPTION_NOT_FOUND', 'الاشتراك غير موجود');
          }
          body = await runLifecycle(subscription, session, true);
        });
      } catch (error) {
        if (error?.lifecycleReject) {
          return res.status(error.lifecycleReject.status).json({
            error: error.lifecycleReject.message,
            code: error.lifecycleReject.code,
          });
        }
        throw error;
      } finally {
        await session.endSession();
      }
      return res.json(body);
    }

    const subscription = await StudentSubscription.findById(req.params.id);
    if (!subscription) {
      return res.status(404).json({ error: 'الاشتراك غير موجود', code: 'SUBSCRIPTION_NOT_FOUND' });
    }
    try {
      // No connection/session (mock mode, model-stubbed unit tests): legacy
      // decision path; locking and membership verification need a real session.
      return res.json(await runLifecycle(subscription, null, false));
    } catch (error) {
      if (error?.lifecycleReject) {
        return res.status(error.lifecycleReject.status).json({
          error: error.lifecycleReject.message,
          code: error.lifecycleReject.code,
        });
      }
      throw error;
    }
  } catch (error) {
    const status = error?.code === 'AUDIT_LOG_REQUIRED' ? 500 : (error?.status || 400);
    return res.status(status).json({
      error: error?.code === 'AUDIT_LOG_REQUIRED'
        ? 'تعذر تسجيل تعديل الاشتراك — لم يُطبَّق أي تغيير'
        : safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

router.get('/bundle/:bundleId', protect, authorize('guardian', 'admin'), async (req, res) => {
  try {
    const bundleId = String(req.params.bundleId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(bundleId)) {
      return res.status(400).json({ error: 'معرّف باقة العيلة غير صالح', code: 'INVALID_BUNDLE_ID' });
    }

    const subs = await StudentSubscription.find({ familyBundleId: bundleId })
      .sort({ createdAt: 1 })
      .populate('student', 'name age gender avatarPreset')
      .populate({
        path: 'preferredTeacher',
        select: 'personalInfo user rating status isVerified',
        populate: { path: 'user', select: 'name avatar' },
      })
      .populate('circle', 'name code status schedule timezone')
      .lean();

    if (!Array.isArray(subs) || subs.length === 0) {
      return res.status(404).json({ error: 'باقة العيلة غير موجودة', code: 'FAMILY_BUNDLE_NOT_FOUND' });
    }

    if (req.user.role !== 'admin') {
      const ownsAll = subs.every((s) => String(s.bundleGuardian || '') === String(req.user.id));
      if (!ownsAll) {
        return res.status(403).json({ error: 'غير مصرح بعرض باقة العيلة هذه', code: 'FORBIDDEN_FAMILY_BUNDLE' });
      }
      for (const s of subs) {
        const sid = s.student?._id || s.student;
        if (!(await isGuardianLinkedToStudent(req.user.id, sid))) {
          return res.status(403).json({ error: 'غير مصرح بعرض باقة العيلة هذه', code: 'FORBIDDEN_FAMILY_BUNDLE' });
        }
      }
    }

    const bundleTotalAmountMinor = subs.reduce((sum, s) => sum + Number(s.totalAmountMinor || 0), 0);
    return res.json({
      success: true,
      familyBundleId: bundleId,
      bundleSize: subs[0].bundleSize || subs.length,
      section: subs[0].section,
      planKey: subs[0].planKey,
      currency: subs[0].currency,
      sessionCount: subs[0].sessionCount,
      pricePerSessionMinor: subs[0].pricePerSessionMinor,
      perStudentTotalAmountMinor: subs[0].totalAmountMinor,
      bundleTotalAmountMinor,
      status: subs[0].status,
      payment: subs[0].payment || null,
      preferredTeacher: subs[0].preferredTeacher || null,
      subscriptions: subs.map((s) => ({
        ...serializeSubscription(s),
        student: s.student?._id
          ? {
              id: String(s.student._id),
              _id: s.student._id,
              name: s.student.name || '',
              age: s.student.age ?? null,
              gender: s.student.gender || '',
              avatarPreset: s.student.avatarPreset || '',
            }
          : null,
      })),
    });
  } catch {
    return res.status(400).json({ error: 'فشل جلب بيانات باقة العيلة' });
  }
});

router.get('/:id', protect, authorize('student', 'guardian', 'admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرف الاشتراك غير صالح', code: 'INVALID_SUBSCRIPTION_ID' });
    }

    const subscription = await StudentSubscription.findById(req.params.id)
      .populate('student', 'name age gender')
      .populate({
        path: 'preferredTeacher',
        select: 'personalInfo user rating status isVerified',
        populate: { path: 'user', select: 'name avatar' },
      })
      .populate('circle', 'name code status schedule timezone');

    if (!subscription) {
      return res.status(404).json({ error: 'الاشتراك غير موجود', code: 'SUBSCRIPTION_NOT_FOUND' });
    }

    const subscriptionStudentId = subscription.student?._id || subscription.student;
    const isLinkedGuardian = req.user.role === 'guardian' && (await isGuardianLinkedToStudent(req.user.id, subscriptionStudentId));
    if (req.user.role !== 'admin' && !isLinkedGuardian && String(subscriptionStudentId) !== String(req.user.id)) {
      return res.status(403).json({ error: 'غير مصرح بعرض هذا الاشتراك' });
    }

    const targetStudent = subscription.student?._id
      ? {
          id: String(subscription.student._id),
          name: subscription.student.name || '',
          age: subscription.student.age ?? null,
          gender: subscription.student.gender || '',
        }
      : null;

    return res.json({
      success: true,
      subscription: serializeSubscription(subscription),
      ...(targetStudent ? { targetStudent } : {}),
    });
  } catch (error) {
    return res.status(400).json({ error: 'فشل جلب بيانات الاشتراك' });
  }
});

module.exports = router;
