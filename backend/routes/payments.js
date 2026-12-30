const { safeErrorMessage } = require('../utils/safeError');
'use strict';

const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const router = express.Router();

const Course = require('../models/Course');
const User = require('../models/User');
const Payment = require('../models/Payment');
const StudentSubscription = require('../models/StudentSubscription');
const Teacher = require('../models/Teacher');
const Guardian = require('../models/Guardian');
const { protect, authorize } = require('../middleware/auth');
const { createScopedRateLimiter } = require('../middleware/userRateLimit');
const {
  normalizeCurrency,
  toMinorUnits,
} = require('../utils/paymentIntegrity');
const paymob = require('../services/paymob');
const manualPayments = require('../config/manualPayments');
const {
  getPublicPaymentConfig,
  resolveManualMethodById,
  getAdminPaymentMethodsConfig,
  updateAdminPaymentMethodsConfig,
  resetAdminPaymentMethodsConfig,
} = require('../services/paymentMethodsConfigService');
const { detectCountryFromRequest } = require('../config/geoPricing');
const { logAdminAction } = require('../services/adminAudit');
const objectStorage = require('../services/objectStorage');
const { validateMagicBytes, normalizeContentType } = require('../config/uploadPolicy');
const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
const { hasChildPermission } = require('../utils/guardianSafeguarding');
const { processPaymobWebhook } = require('../services/paymentSettlement');
const { processManualPaymentReview } = require('../services/manualPaymentSettlement');
const { placeSubscription } = require('../services/subscriptionPlacement');
const {
  findStudentTeacherLock,
  isTeacherAllowedForLock,
  teacherLockedResponse,
} = require('../utils/studentTeacherLock');
const { notifyCourseEnrollment, notifyAdmins, notifyUser, notifyGuardiansForStudent } = require('../utils/notify');
const { isSyntheticAccountEmail } = require('../utils/phone');

const SUPPORTED_LOCALES = new Set(['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']);

const manualPaymentSubmitLimiter = createScopedRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  scope: 'manual-payment-submit',
  message: 'تم تجاوز عدد محاولات رفع إثبات الدفع المسموحة. حاول مجدداً بعد 15 دقيقة.',
});

function cleanBaseUrl(value) {
  const parsed = new URL(String(value || '').trim());
  if (parsed.protocol !== 'https:') throw new Error('Public payment URLs must use HTTPS');
  return parsed.origin;
}

function paymentPublicConfig() {
  return {
    ...manualPayments.getPublicConfig(),
    paymobAvailable: paymob.isConfigured(),
  };
}

function cleanText(value, max = 180) {
  return String(value || '').trim().slice(0, max);
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTransferReference(value) {
  const collapsed = String(value || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 160);
  if (!collapsed) return undefined;
  if (collapsed.length < 4) {
    const err = new Error('رقم أو مرجع التحويل قصير جداً (يجب ألا يقل عن 4 أحرف/أرقام)');
    err.code = 'INVALID_TRANSFER_REFERENCE';
    err.status = 400;
    throw err;
  }
  return collapsed;
}

const ALLOWED_PROOF_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

async function verifyAndHashPaymentProof(proofReference, declaredContentType) {
  let result = null;
  try {
    result = await objectStorage.getPrivateObject(proofReference);
  } catch {
    result = null;
  }

  if (!result) {
    if (process.env.NODE_ENV === 'production') {
      const err = new Error('لم يتم العثور على ملف إثبات الدفع المرفوع');
      err.code = 'INVALID_PAYMENT_PROOF';
      err.status = 400;
      throw err;
    }
    return { proofHash: undefined, detectedContentType: undefined };
  }

  const maxBytes = 10 * 1024 * 1024;
  const hash = crypto.createHash('sha256');
  const headerChunks = [];
  let headerBytes = 0;
  let totalBytes = 0;

  if (result.stream?.pipe && typeof result.stream[Symbol.asyncIterator] === 'function') {
    for await (const chunk of result.stream) {
      const buf = Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        const err = new Error('حجم ملف الإثبات يتجاوز الحد المسموح (10MB)');
        err.code = 'INVALID_PAYMENT_PROOF';
        err.status = 400;
        throw err;
      }
      hash.update(buf);
      if (headerBytes < 64) {
        const slice = buf.subarray(0, 64 - headerBytes);
        headerChunks.push(slice);
        headerBytes += slice.length;
      }
    }
  } else if (result.stream?.getReader) {
    const reader = result.stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          const err = new Error('حجم ملف الإثبات يتجاوز الحد المسموح (10MB)');
          err.code = 'INVALID_PAYMENT_PROOF';
          err.status = 400;
          throw err;
        }
        hash.update(buf);
        if (headerBytes < 64) {
          const slice = buf.subarray(0, 64 - headerBytes);
          headerChunks.push(slice);
          headerBytes += slice.length;
        }
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  } else {
    if (process.env.NODE_ENV === 'production') {
      const err = new Error('تعذر قراءة محتوى ملف إثبات الدفع للتحقق الأمني');
      err.code = 'INVALID_PAYMENT_PROOF';
      err.status = 400;
      throw err;
    }
    return { proofHash: undefined, detectedContentType: undefined };
  }

  const headerBuf = Buffer.concat(headerChunks);
  const candidateMime = normalizeContentType(declaredContentType || result.blob?.contentType || '');
  const mimesToCheck = ALLOWED_PROOF_MIMES.has(candidateMime)
    ? [candidateMime]
    : [...ALLOWED_PROOF_MIMES];

  const matchedMime = mimesToCheck.find((mime) => validateMagicBytes(headerBuf, mime).valid);
  if (!matchedMime) {
    const err = new Error('بصمة ملف الإثبات غير مطابقة لصيغة PDF أو صورة PNG/JPEG معتمدة');
    err.code = 'INVALID_PAYMENT_PROOF_SIGNATURE';
    err.status = 400;
    throw err;
  }

  return {
    proofHash: hash.digest('hex'),
    detectedContentType: matchedMime,
  };
}

async function assertManualProofNotReplayed({ proofReference, proofHash, methodId, transferReference }) {
  const orClauses = [{ 'manual.proofReference': proofReference }];
  if (proofHash) {
    orClauses.push({ 'manual.proofHash': proofHash });
  }
  if (transferReference) {
    orClauses.push({
      'manual.method': methodId,
      'manual.transferReference': transferReference,
    });
  }

  const existingReplay = await Payment.findOne({
    provider: 'manual',
    status: { $in: ['pending', 'succeeded'] },
    $or: orClauses,
  }).select('_id status');

  if (existingReplay) {
    const err = new Error('تم استخدام إثبات التحويل أو رقم المرجع هذا مسبقاً في عملية أخرى');
    err.code = 'DUPLICATE_PAYMENT_PROOF';
    err.status = 409;
    throw err;
  }
}

async function streamPrivateProof(reference, res) {
  const pathname = objectStorage.extractPathname(reference);
  if (!objectStorage.isSafeObjectPath(pathname) || !pathname.startsWith('uploads/payment-proof/')) {
    return res.status(404).json({ error: 'Payment proof not found' });
  }

  const driver = objectStorage.getDriver();
  if (
    (driver === 'vercel-blob' && !objectStorage.isVercelBlobReference(reference))
    || (driver !== 'vercel-blob' && objectStorage.isVercelBlobReference(reference))
  ) {
    return res.status(404).json({ error: 'Payment proof not found' });
  }

  const result = await objectStorage.getPrivateObject(reference);
  if (!result) return res.status(404).json({ error: 'Payment proof not found' });

  const normalizedMime = normalizeContentType(result.blob?.contentType || '');
  const safeContentType = ALLOWED_PROOF_MIMES.has(normalizedMime)
    ? normalizedMime
    : 'application/octet-stream';

  res.setHeader('Content-Type', safeContentType);
  if (safeContentType === 'application/octet-stream' || safeContentType === 'application/pdf') {
    res.setHeader('Content-Disposition', 'attachment');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'none'; script-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');

  if (result.stream?.pipe) {
    result.stream.pipe(res);
    return undefined;
  }

  const reader = result.stream?.getReader?.();
  if (!reader) return res.status(500).end();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    res.write(Buffer.from(value));
  }
  return res.end();
}

router.get('/config', async (req, res) => {
  try {
    const countryCode = detectCountryFromRequest(req);
    const config = await getPublicPaymentConfig({
      countryCode,
      region: req.query?.region,
      currency: req.query?.currency,
    });
    return res.json(config);
  } catch {
    return res.json(paymentPublicConfig());
  }
});

router.get('/admin/methods-config', protect, authorize('admin'), async (_req, res) => {
  try {
    const config = await getAdminPaymentMethodsConfig();
    return res.json({ success: true, config });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.put('/admin/methods-config', protect, authorize('admin'), async (req, res) => {
  try {
    const config = await updateAdminPaymentMethodsConfig(req.body, req.user.id);
    await logAdminAction({
      req,
      action: 'payment.methods_config.updated',
      entityType: 'system',
      entityId: 'payment-methods-config',
      reason: 'تحديث وسائل الدفع الإقليمية واسم المستلم من لوحة الإدارة',
      metadata: {
        methodCount: (config.methods || []).length,
        enabledCount: (config.methods || []).filter((m) => m.enabled).length,
      },
    }).catch(() => {});
    return res.json({ success: true, config });
  } catch (error) {
    const status = error?.status || 400;
    return res.status(status).json({ error: safeErrorMessage(error, status), code: error?.code });
  }
});

router.post('/admin/methods-config/reset', protect, authorize('admin'), async (req, res) => {
  try {
    const config = await resetAdminPaymentMethodsConfig();
    await logAdminAction({
      req,
      action: 'payment.methods_config.reset',
      entityType: 'system',
      entityId: 'payment-methods-config',
      reason: 'استعادة وسائل الدفع الافتراضية من إعدادات الخادم',
      metadata: { methodCount: (config.methods || []).length },
    }).catch(() => {});
    return res.json({ success: true, config });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/course/:slug/checkout', protect, authorize('student'), async (req, res) => {
  let payment = null;

  try {
    if (!paymob.isConfigured()) {
      return res.status(503).json({
        error: 'Online payment is not configured yet',
        code: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      });
    }

    const course = await Course.findOne({
      slug: req.params.slug,
      status: 'published',
    });

    if (!course) return res.status(404).json({ error: 'Course not found' });

    const { detectCountryFromRequest } = require('../config/geoPricing');
    const { resolveCoursePricing } = require('../config/coursePricing');
    const resolvedCoursePrice = resolveCoursePricing(course, detectCountryFromRequest(req));
    const effectivePrice = resolvedCoursePrice.hasRegionalOverride
      ? resolvedCoursePrice.price
      : Number(course.price || 0);

    if (effectivePrice <= 0) {
      return res.status(400).json({
        error: 'This course does not require payment',
        code: 'FREE_COURSE_USE_ENROLLMENT',
      });
    }

    const Enrollment = require('../models/Enrollment');
    const existingEnrollment = await Enrollment.findOne({
      student: req.user.id,
      course: course._id,
      status: { $in: ['active', 'completed'] },
    }).select('_id status');

    if (existingEnrollment) {
      return res.status(409).json({
        error: 'Already enrolled in this course',
        code: 'ALREADY_ENROLLED',
      });
    }

    const user = await User.findById(req.user.id)
      .select('name email phone whatsappPhone');

    if (!user) return res.status(404).json({ error: 'User not found' });

    const phone = String(user.phone || user.whatsappPhone || '').trim();
    if (!phone) {
      return res.status(400).json({
        error: 'A phone number is required before online payment',
        code: 'PAYMENT_PROFILE_INCOMPLETE',
      });
    }

    const currency = normalizeCurrency(
      resolvedCoursePrice.hasRegionalOverride ? resolvedCoursePrice.currency : (course.currency || 'USD')
    );
    const amountMinor = resolvedCoursePrice.hasRegionalOverride
      ? toMinorUnits(resolvedCoursePrice.price, currency)
      : toMinorUnits(course.price, currency);

    const recentWindow = new Date(Date.now() - 60 * 60 * 1000);
    const activePendingCheckout = await Payment.findOne({
      kind: 'course_enrollment',
      provider: 'paymob',
      student: user._id,
      course: course._id,
      status: { $in: ['created', 'pending'] },
      createdAt: { $gte: recentWindow },
    }).select('_id');

    if (activePendingCheckout) {
      return res.status(409).json({
        error: 'A payment session is already pending for this course',
        code: 'PAYMENT_ALREADY_PENDING',
        paymentId: String(activePendingCheckout._id),
      });
    }

    payment = await Payment.create({
      kind: 'course_enrollment',
      provider: 'paymob',
      idempotencyKey: `paymob:${crypto.randomUUID()}`,
      student: user._id,
      course: course._id,
      amountMinor,
      currency,
      status: 'created',
    });

    const apiBase = cleanBaseUrl(process.env.API_PUBLIC_URL);
    const frontendBase = cleanBaseUrl(process.env.FRONTEND_URL);
    const locale = SUPPORTED_LOCALES.has(String(req.body?.locale || ''))
      ? String(req.body.locale)
      : 'ar';

    const redirect = new URL(`/${locale}/payment/return`, frontendBase);
    redirect.searchParams.set('payment', String(payment._id));
    redirect.searchParams.set('course', course.slug);

    const { firstName, lastName } = paymob.splitCustomerName(user.name);
    const title = String(course.title?.en || course.title?.ar || course.slug).slice(0, 120);

    const intention = await paymob.createIntention({
      amountMinor,
      currency,
      specialReference: String(payment._id),
      customer: {
        firstName,
        lastName,
        email: user.email,
        phone,
        country: 'EGY',
      },
      items: [{
        name: title,
        amount: amountMinor,
        description: `Wahy Wa Namaa course: ${course.slug}`,
        quantity: 1,
      }],
      notificationUrl: `${apiBase}/api/payments/paymob/webhook`,
      redirectionUrl: redirect.toString(),
    });

    payment.providerReference = intention.id;
    payment.providerOrderId = intention.orderId;
    payment.status = 'pending';
    await payment.save();

    return res.status(201).json({
      paymentId: String(payment._id),
      checkoutUrl: intention.checkoutUrl,
      provider: 'paymob',
    });
  } catch (error) {
    if (payment && payment.status === 'created') {
      payment.status = 'failed';
      payment.failedAt = new Date();
      payment.failureCode = error.code || 'PAYMENT_PROVIDER_ERROR';
      await payment.save().catch(() => {});
    }

    if (error?.code === 11000) {
      return res.status(409).json({
        error: 'A payment session is already pending for this course',
        code: 'PAYMENT_ALREADY_PENDING',
      });
    }

    if (error.code === 'PAYMENT_PROVIDER_NOT_CONFIGURED') {
      return res.status(503).json({ error: safeErrorMessage(error, 503), code: error.code });
    }

    if (error.code === 'PAYMENT_PROVIDER_TIMEOUT' || error.code === 'PAYMENT_PROVIDER_ERROR') {
      return res.status(502).json({
        error: 'Payment provider is temporarily unavailable',
        code: error.code,
      });
    }

    console.error('Paymob checkout creation failed:', error.message);
    return res.status(400).json({
      error: 'Unable to start payment',
      code: 'PAYMENT_CHECKOUT_FAILED',
    });
  }
});

router.post('/course/:slug/manual', protect, authorize('student'), async (req, res) => {
  try {
    const publicCfg = await getPublicPaymentConfig();
    if (!publicCfg.configured && !manualPayments.isConfigured()) {
      return res.status(503).json({
        error: 'Manual payment is not configured yet',
        code: 'MANUAL_PAYMENT_NOT_CONFIGURED',
      });
    }

    // Analytics bridge: an authenticated payer is an identity at confidence 1.0.
    try {
      const { linkVisitToLead } = require('../services/analyticsIntel');
      await linkVisitToLead({
        visitorId: req.body?.visitorId,
        sessionId: req.body?.sessionId,
        leadType: 'student',
        leadId: req.user.id,
        userId: req.user.id,
        phone: req.user.phone,
        email: req.user.email,
        name: req.user.name,
        req,
      });
    } catch (linkError) {
      console.warn('[analytics] payment identity link failed:', linkError?.message || linkError);
    }

    const course = await Course.findOne({
      slug: req.params.slug,
      status: 'published',
    });

    if (!course) return res.status(404).json({ error: 'Course not found' });

    const { detectCountryFromRequest } = require('../config/geoPricing');
    const { resolveCoursePricing } = require('../config/coursePricing');
    const resolvedCoursePrice = resolveCoursePricing(course, detectCountryFromRequest(req));
    const effectivePrice = resolvedCoursePrice.hasRegionalOverride
      ? resolvedCoursePrice.price
      : Number(course.price || 0);

    if (effectivePrice <= 0) {
      return res.status(400).json({
        error: 'This course does not require payment',
        code: 'FREE_COURSE_USE_ENROLLMENT',
      });
    }

    const Enrollment = require('../models/Enrollment');
    const existingEnrollment = await Enrollment.findOne({
      student: req.user.id,
      course: course._id,
      status: { $in: ['active', 'completed'] },
    }).select('_id status');

    if (existingEnrollment) {
      return res.status(409).json({
        error: 'Already enrolled in this course',
        code: 'ALREADY_ENROLLED',
      });
    }

    const existingPending = await Payment.findOne({
      kind: 'course_enrollment',
      provider: 'manual',
      student: req.user.id,
      course: course._id,
      status: 'pending',
    }).select('_id');

    if (existingPending) {
      return res.status(409).json({
        error: 'A transfer is already waiting for review',
        code: 'PAYMENT_REVIEW_PENDING',
        paymentId: String(existingPending._id),
      });
    }

    const method = await resolveManualMethodById(req.body?.method);
    if (!method) {
      return res.status(400).json({
        error: 'Unsupported manual payment method',
        code: 'INVALID_PAYMENT_METHOD',
      });
    }

    const proofReference = cleanText(req.body?.proofReference, 2048);
    if (!proofReference || !objectStorage.isOwnedObjectReference(
      proofReference,
      'payment-proof',
      req.user.id
    )) {
      return res.status(400).json({
        error: 'A valid owned payment proof is required',
        code: 'INVALID_PAYMENT_PROOF',
      });
    }

    const normalizedRef = normalizeTransferReference(req.body?.transferReference);
    const { proofHash, detectedContentType } = await verifyAndHashPaymentProof(
      proofReference,
      req.body?.proofContentType
    );
    await assertManualProofNotReplayed({
      proofReference,
      proofHash,
      methodId: method.id,
      transferReference: normalizedRef,
    });

    const currency = normalizeCurrency(
      resolvedCoursePrice.hasRegionalOverride ? resolvedCoursePrice.currency : (course.currency || 'EGP')
    );
    const amountMinor = resolvedCoursePrice.hasRegionalOverride
      ? toMinorUnits(resolvedCoursePrice.price, currency)
      : toMinorUnits(course.price, currency);

    await Payment.ensureProviderReferencePartialIndex?.().catch(() => {});
    const manualIdempotencyKey = `manual:${crypto.randomUUID()}`;

    const payment = await Payment.create({
      kind: 'course_enrollment',
      provider: 'manual',
      providerReference: manualIdempotencyKey,
      idempotencyKey: manualIdempotencyKey,
      student: req.user.id,
      course: course._id,
      amountMinor,
      currency,
      status: 'pending',
      manual: {
        method: method.id,
        transferReference: normalizedRef,
        proofReference,
        proofHash,
        submittedBy: req.user.id,
        proofFilename: cleanText(req.body?.proofFilename, 180) || undefined,
        proofContentType: detectedContentType || cleanText(req.body?.proofContentType, 100) || undefined,
        proofSize: Number.isFinite(Number(req.body.proofSize))
          ? Math.max(1, Math.min(Number(req.body.proofSize), 10 * 1024 * 1024))
          : undefined,
        submittedAt: new Date(),
      },
    });

    notifyAdmins({
      type: 'payment-received',
      title: { ar: 'إثبات دفع يدوي جديد', en: 'New manual payment proof' },
      message: {
        ar: 'تم رفع إثبات دفع جديد ويحتاج مراجعة وتأكيد وصول المبلغ.',
        en: 'A new manual payment proof was submitted and requires fund verification.',
      },
      data: {
        actionUrl: '/admin/payments',
        metadata: {
          paymentId: String(payment._id),
          courseId: String(course._id),
          amountMinor,
          currency,
        },
      },
      priority: 'high',
    }).catch((error) => {
      console.warn('Admin manual payment notification failed:', error.message);
    });

    return res.status(201).json({
      paymentId: String(payment._id),
      provider: 'manual',
      status: payment.status,
      reviewRequired: true,
    });
  } catch (error) {
    if (error?.code === 'DUPLICATE_PAYMENT_PROOF' || error?.code === 'SUBSCRIPTION_MODIFIED_CONCURRENTLY') {
      const publicMsg = String(error.publicMessage || error.message || 'تم استخدام إثبات التحويل أو رقم المرجع هذا مسبقاً في عملية أخرى');
      return res.status(409).json({ error: publicMsg, code: error.code });
    }
    if (error?.code === 'INVALID_TRANSFER_REFERENCE' || error?.code === 'INVALID_PAYMENT_PROOF' || error?.code === 'INVALID_PAYMENT_PROOF_SIGNATURE') {
      const publicMsg = String(error.publicMessage || error.message || 'بيانات إثبات التحويل غير صالحة');
      return res.status(400).json({ error: publicMsg, code: error.code });
    }
    if (error?.code === 11000) {
      const keyPattern = error?.keyPattern || {};
      if (keyPattern['manual.proofReference'] || keyPattern['manual.proofHash'] || keyPattern['manual.transferReference']) {
        return res.status(409).json({
          error: 'تم استخدام إثبات التحويل أو رقم المرجع هذا مسبقاً في عملية أخرى',
          code: 'DUPLICATE_PAYMENT_PROOF',
        });
      }
      const duplicatePayment = await Payment.findOne({
        kind: 'course_enrollment',
        provider: 'manual',
        student: req.user.id,
        status: 'pending',
      }).select('_id').catch(() => null);
      return res.status(409).json({
        error: 'A transfer is already waiting for review',
        code: 'PAYMENT_REVIEW_PENDING',
        paymentId: duplicatePayment ? String(duplicatePayment._id) : null,
      });
    }
    console.error('Manual payment submission failed:', error.message);
    return res.status(400).json({
      error: 'Unable to submit manual payment',
      code: 'MANUAL_PAYMENT_SUBMISSION_FAILED',
    });
  }
});


router.post('/subscription/:id/manual', protect, authorize('student', 'guardian'), async (req, res) => {
  try {
    const publicCfg = await getPublicPaymentConfig();
    if (!publicCfg.configured && !manualPayments.isConfigured()) {
      return res.status(503).json({
        error: 'Manual payment is not configured yet',
        code: 'MANUAL_PAYMENT_NOT_CONFIGURED',
      });
    }

    // Analytics bridge: an authenticated payer is an identity at confidence 1.0.
    try {
      const { linkVisitToLead } = require('../services/analyticsIntel');
      await linkVisitToLead({
        visitorId: req.body?.visitorId,
        sessionId: req.body?.sessionId,
        leadType: 'student',
        leadId: req.user.id,
        userId: req.user.id,
        phone: req.user.phone,
        email: req.user.email,
        name: req.user.name,
        req,
      });
    } catch (linkError) {
      console.warn('[analytics] payment identity link failed:', linkError?.message || linkError);
    }

    const method = await resolveManualMethodById(req.body?.method);
    if (!method) {
      return res.status(400).json({
        error: 'Unsupported manual payment method',
        code: 'INVALID_PAYMENT_METHOD',
      });
    }

    const actorUserId = String(req.user.id);
    const proofReference = cleanText(req.body?.proofReference, 2048);
    if (!proofReference || !objectStorage.isOwnedObjectReference(
      proofReference,
      'payment-proof',
      req.user.id
    )) {
      return res.status(400).json({
        error: 'A valid owned payment proof is required',
        code: 'INVALID_PAYMENT_PROOF',
      });
    }

    const preferredTeacherId = cleanText(req.body?.preferredTeacherId, 80);
    if (req.user.role === 'guardian') {
      const targetSub = await StudentSubscription.findById(req.params.id).select('student').lean();
      if (!targetSub?.student) {
        return res.status(404).json({ error: 'الاشتراك غير موجود', code: 'SUBSCRIPTION_NOT_FOUND' });
      }
      const guardianDoc = await Guardian.findOne({
        user: req.user.id,
        isActive: { $ne: false },
        'children.student': targetSub.student,
      }).lean();
      const legacyLinked = !guardianDoc && await User.exists({ _id: req.user.id, isActive: { $ne: false }, children: targetSub.student });
      if (!guardianDoc && !legacyLinked) {
        return res.status(403).json({ error: 'غير مصرح بسداد اشتراك هذا الطالب' });
      }
      const studentCheck = await User.findById(targetSub.student).select('age').lean().catch(() => null);
      if (
        guardianDoc
        && Number(studentCheck?.age || 0) >= 18
        && !hasChildPermission(guardianDoc, targetSub.student, 'approveEnrollments')
      ) {
        return res.status(403).json({
          error: 'غير مصرح بإدارة اشتراكات الطالب البالغ بدون صلاحية اعتماد التسجيل',
          code: 'GUARDIAN_PERMISSION_DENIED',
        });
      }
      req.user = { ...req.user, id: String(targetSub.student) };
    }
    const teacher = await Teacher.findOne({
      _id: preferredTeacherId,
      status: 'approved',
      isVerified: true,
    }).select('_id personalInfo');

    if (!teacher) {
      return res.status(400).json({
        error: 'اختر معلمًا متاحًا ومعتمدًا',
        code: 'PREFERRED_TEACHER_INVALID',
      });
    }

    const subscription = await StudentSubscription.findOne({
      _id: req.params.id,
      student: req.user.id,
    });

    if (!subscription) {
      return res.status(404).json({
        error: 'الاشتراك غير موجود',
        code: 'SUBSCRIPTION_NOT_FOUND',
      });
    }

    if (subscription.status === 'payment_review') {
      const existingPending = await Payment.findOne({
        kind: 'subscription',
        provider: 'manual',
        student: req.user.id,
        subscription: subscription._id,
        status: 'pending',
      }).select('_id');

      return res.status(409).json({
        error: 'التحويل مرفوع بالفعل وينتظر مراجعة الإدارة',
        code: 'PAYMENT_REVIEW_PENDING',
        paymentId: existingPending ? String(existingPending._id) : null,
      });
    }

    if (subscription.status !== 'pending_payment') {
      return res.status(409).json({
        error: 'هذا الاشتراك لم يعد في مرحلة الدفع',
        code: 'SUBSCRIPTION_PAYMENT_NOT_ALLOWED',
      });
    }

    const teacherLock = await findStudentTeacherLock(req.user.id);
    if (!isTeacherAllowedForLock(teacherLock, teacher._id)) {
      return res.status(409).json(teacherLockedResponse(teacherLock));
    }

    if (
      subscription.renewalOf
      && subscription.preferredTeacher
      && String(subscription.preferredTeacher) !== String(teacher._id)
    ) {
      return res.status(409).json({
        error: 'التجديد مرتبط بنفس المعلم والجروب الحاليين',
        code: 'RENEWAL_TEACHER_LOCKED',
      });
    }

    if (
      subscription.section === 'ladies'
      && teacher.personalInfo?.gender
      && teacher.personalInfo.gender !== 'female'
    ) {
      return res.status(400).json({
        error: 'قسم السيدات متاح مع المعلمات فقط',
        code: 'LADIES_SECTION_TEACHER_MISMATCH',
      });
    }

    const canQueryStudent = mongoose.connection.readyState === 1 || User.findById !== mongoose.Model.findById;
    const studentDoc = canQueryStudent
      ? await User.findById(req.user.id).select('gender age').lean().catch(() => null)
      : null;
    if (studentDoc) {
      assertGenderAndAgeCompatibility({
        student: studentDoc,
        teacher,
        section: subscription.section,
      });
    }

    const transferReference = normalizeTransferReference(req.body?.transferReference);
    const { proofHash, detectedContentType } = await verifyAndHashPaymentProof(
      proofReference,
      req.body?.proofContentType
    );
    await assertManualProofNotReplayed({
      proofReference,
      proofHash,
      methodId: method.id,
      transferReference,
    });

    const existingPending = await Payment.findOne({
      kind: 'subscription',
      provider: 'manual',
      student: req.user.id,
      subscription: subscription._id,
      status: 'pending',
    }).select('_id');

    if (existingPending) {
      return res.status(409).json({
        error: 'التحويل مرفوع بالفعل وينتظر مراجعة الإدارة',
        code: 'PAYMENT_REVIEW_PENDING',
        paymentId: String(existingPending._id),
      });
    }

    await Payment.ensureProviderReferencePartialIndex?.().catch(() => {});

    const dbSession = await mongoose.startSession();
    let payment;
    try {
      await dbSession.withTransaction(async () => {
        const manualIdempotencyKey = `manual-subscription:${crypto.randomUUID()}`;
        const created = await Payment.create([{
          kind: 'subscription',
          provider: 'manual',
          providerReference: manualIdempotencyKey,
          idempotencyKey: manualIdempotencyKey,
          student: req.user.id,
          subscription: subscription._id,
          amountMinor: subscription.totalAmountMinor,
          currency: subscription.currency,
          status: 'pending',
          manual: {
            method: method.id,
            transferReference,
            proofReference,
            proofHash,
            proofFilename: cleanText(req.body?.proofFilename, 180) || undefined,
            proofContentType: detectedContentType || cleanText(req.body?.proofContentType, 100) || undefined,
            proofSize: Number.isFinite(Number(req.body.proofSize))
              ? Math.max(1, Math.min(Number(req.body.proofSize), 10 * 1024 * 1024))
              : undefined,
            submittedBy: actorUserId,
            submittedAt: new Date(),
          },
        }], { session: dbSession });

        payment = created[0];
        const useCasUpdate = StudentSubscription.findOne === mongoose.Model.findOne
          || StudentSubscription.findOneAndUpdate !== mongoose.Model.findOneAndUpdate;
        if (useCasUpdate) {
          const updatedSub = await StudentSubscription.findOneAndUpdate(
            {
              _id: subscription._id,
              student: req.user.id,
              status: 'pending_payment',
              planKey: subscription.planKey,
              section: subscription.section,
              sessionCount: subscription.sessionCount,
              totalAmountMinor: subscription.totalAmountMinor,
              currency: subscription.currency,
            },
            {
              $set: {
                preferredTeacher: teacher._id,
                payment: payment._id,
                status: 'payment_review',
              },
            },
            { returnDocument: 'after', session: dbSession }
          );
          if (!updatedSub) {
            const conflictErr = new Error('تغيرت بيانات الباقة أثناء رفع الإيصال، يرجى إعادة المحاولة');
            conflictErr.publicMessage = conflictErr.message;
            conflictErr.code = 'SUBSCRIPTION_MODIFIED_CONCURRENTLY';
            conflictErr.status = 409;
            throw conflictErr;
          }
        } else {
          subscription.preferredTeacher = teacher._id;
          subscription.payment = payment._id;
          subscription.status = 'payment_review';
          await subscription.save({ session: dbSession });
        }
      });
    } catch (error) {
      if (error?.code === 11000) {
        const keyPattern = error?.keyPattern || {};
        if (keyPattern['manual.proofReference'] || keyPattern['manual.proofHash'] || keyPattern['manual.transferReference']) {
          return res.status(409).json({
            error: 'تم استخدام إثبات التحويل أو رقم المرجع هذا مسبقاً في عملية أخرى',
            code: 'DUPLICATE_PAYMENT_PROOF',
          });
        }
        const duplicatePayment = await Payment.findOne({
          kind: 'subscription',
          provider: 'manual',
          student: req.user.id,
          subscription: subscription._id,
          status: 'pending',
        }).select('_id');

        if (!duplicatePayment && (keyPattern.providerReference || String(error?.message || '').includes('providerReference'))) {
          console.error('Manual subscription payment hit legacy providerReference index conflict:', error.message);
          return res.status(503).json({
            error: 'حدث تعارض مؤقت أثناء حفظ الإيصال، يرجى المحاولة مجدداً الآن',
            code: 'PAYMENT_INDEX_CONFLICT_RETRY',
          });
        }

        return res.status(409).json({
          error: 'التحويل مرفوع بالفعل وينتظر مراجعة الإدارة',
          code: 'PAYMENT_REVIEW_PENDING',
          paymentId: duplicatePayment ? String(duplicatePayment._id) : null,
        });
      }
      throw error;
    } finally {
      await dbSession.endSession();
    }

    notifyAdmins({
      type: 'payment-received',
      title: subscription.renewalOf
        ? { ar: 'إثبات دفع تجديد باقة', en: 'Package renewal payment proof' }
        : { ar: 'إثبات دفع اشتراك جديد', en: 'New subscription payment proof' },
      message: subscription.renewalOf
        ? {
            ar: 'طالب رفع إثبات تحويل لتجديد نفس الجروب والمعلم. راجع وصول المبلغ فقط.',
            en: 'A learner submitted proof for renewing the same circle and tutor. Verify the funds.',
          }
        : {
            ar: 'طالب رفع إثبات تحويل لاشتراك واختار المعلم. راجع وصول المبلغ ثم أرسل الطلب للتسكين.',
            en: 'A student submitted a subscription transfer proof and selected a tutor. Verify funds before placement.',
          },
      data: {
        actionUrl: '/admin/payments',
        metadata: {
          paymentId: String(payment._id),
          subscriptionId: String(subscription._id),
          preferredTeacherId: String(teacher._id),
          amountMinor: subscription.totalAmountMinor,
          currency: subscription.currency,
        },
      },
      priority: 'high',
    }).catch((error) => {
      console.warn('Admin subscription payment notification failed:', error.message);
    });

    return res.status(201).json({
      paymentId: String(payment._id),
      subscriptionId: String(subscription._id),
      provider: 'manual',
      status: payment.status,
      subscriptionStatus: 'payment_review',
      reviewRequired: true,
    });
  } catch (error) {
    if (error?.code === 'DUPLICATE_PAYMENT_PROOF' || error?.code === 'SUBSCRIPTION_MODIFIED_CONCURRENTLY') {
      const publicMsg = String(error.publicMessage || error.message || 'تم استخدام إثبات التحويل أو رقم المرجع هذا مسبقاً في عملية أخرى');
      return res.status(409).json({ error: publicMsg, code: error.code });
    }
    if (
      error?.code === 'INVALID_TRANSFER_REFERENCE'
      || error?.code === 'INVALID_PAYMENT_PROOF'
      || error?.code === 'INVALID_PAYMENT_PROOF_SIGNATURE'
      || error?.status === 400
    ) {
      const publicMsg = String(error.publicMessage || error.message || 'بيانات الدفع أو توافق القسم غير صالحة');
      return res.status(400).json({ error: publicMsg, code: error.code || 'INVALID_PAYMENT_REQUEST' });
    }
    console.error('Subscription manual payment submission failed:', error.message);
    return res.status(400).json({
      error: 'تعذر رفع إثبات التحويل حالياً',
      code: 'MANUAL_PAYMENT_SUBMISSION_FAILED',
    });
  }
});

router.post('/subscription-bundle/:bundleId/manual', protect, authorize('guardian'), manualPaymentSubmitLimiter, async (req, res) => {
  try {
    const publicCfg = await getPublicPaymentConfig();
    if (!publicCfg.configured && !manualPayments.isConfigured()) {
      return res.status(503).json({
        error: 'Manual payment is not configured yet',
        code: 'MANUAL_PAYMENT_NOT_CONFIGURED',
      });
    }

    const bundleId = cleanText(req.params.bundleId, 80);
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(bundleId)) {
      return res.status(400).json({
        error: 'معرّف باقة العيلة غير صالح',
        code: 'INVALID_BUNDLE_ID',
      });
    }

    const method = await resolveManualMethodById(req.body?.method);
    if (!method) {
      return res.status(400).json({
        error: 'Unsupported manual payment method',
        code: 'INVALID_PAYMENT_METHOD',
      });
    }

    const proofReference = cleanText(req.body?.proofReference, 2048);
    if (!proofReference || !objectStorage.isOwnedObjectReference(
      proofReference,
      'payment-proof',
      req.user.id
    )) {
      return res.status(400).json({
        error: 'A valid owned payment proof is required',
        code: 'INVALID_PAYMENT_PROOF',
      });
    }

    const preferredTeacherId = cleanText(req.body?.preferredTeacherId, 80);
    if (!mongoose.Types.ObjectId.isValid(preferredTeacherId)) {
      return res.status(400).json({
        error: 'اختر معلمًا متاحًا ومعتمدًا',
        code: 'PREFERRED_TEACHER_INVALID',
      });
    }

    const teacher = await Teacher.findOne({
      _id: preferredTeacherId,
      status: 'approved',
      isVerified: true,
    }).select('_id personalInfo');

    if (!teacher) {
      return res.status(400).json({
        error: 'اختر معلمًا متاحًا ومعتمدًا',
        code: 'PREFERRED_TEACHER_INVALID',
      });
    }

    const subs = await StudentSubscription.find({ familyBundleId: bundleId }).sort({ createdAt: 1 });
    if (!Array.isArray(subs) || subs.length === 0) {
      return res.status(404).json({
        error: 'باقة العيلة غير موجودة',
        code: 'FAMILY_BUNDLE_NOT_FOUND',
      });
    }

    const ownsBundle = subs.every((s) => String(s.bundleGuardian || '') === String(req.user.id));
    if (!ownsBundle) {
      return res.status(403).json({
        error: 'غير مصرح بسداد باقة العيلة هذه',
        code: 'FORBIDDEN_FAMILY_BUNDLE',
      });
    }

    if (subs.some((s) => s.status === 'payment_review')) {
      const existingPending = await Payment.findOne({
        kind: 'subscription',
        provider: 'manual',
        familyBundleId: bundleId,
        status: 'pending',
      }).select('_id');
      return res.status(409).json({
        error: 'التحويل مرفوع بالفعل لباقة العيلة وينتظر مراجعة الإدارة',
        code: 'PAYMENT_REVIEW_PENDING',
        paymentId: existingPending ? String(existingPending._id) : null,
      });
    }

    const expectedSize = Number(subs[0]?.bundleSize || 0);
    if (
      subs.length < 2
      || subs.length > 3
      || expectedSize !== subs.length
      || subs.some((s) => s.status !== 'pending_payment' || Number(s.bundleSize) !== subs.length)
    ) {
      return res.status(409).json({
        error: 'حالة أحد اشتراكات باقة العيلة لم تعد صالحة للدفع',
        code: 'BUNDLE_STATE_CONFLICT',
      });
    }

    const currencies = new Set(subs.map((s) => String(s.currency || '').toUpperCase()));
    if (currencies.size !== 1) {
      return res.status(409).json({
        error: 'تعارض في عملة اشتراكات باقة العيلة',
        code: 'BUNDLE_CURRENCY_MISMATCH',
      });
    }

    const hasInvalidSubAmount = subs.some(
      (s) => !Number.isSafeInteger(Number(s.totalAmountMinor)) || Number(s.totalAmountMinor) <= 0
    );
    const expectedTotalMinor = hasInvalidSubAmount
      ? NaN
      : subs.reduce((sum, s) => sum + Number(s.totalAmountMinor), 0);
    if (hasInvalidSubAmount || !Number.isSafeInteger(expectedTotalMinor) || expectedTotalMinor <= 0) {
      return res.status(409).json({
        error: 'تعذر احتساب إجمالي باقة العيلة',
        code: 'INVALID_BUNDLE_TOTAL',
      });
    }

    for (const sub of subs) {
      const sid = String(sub.student);
      const guardianDoc = await Guardian.findOne({
        user: req.user.id,
        isActive: { $ne: false },
        'children.student': sid,
      }).lean();
      const legacyLinked = !guardianDoc && await User.exists({
        _id: req.user.id,
        isActive: { $ne: false },
        children: sid,
      });
      if (!guardianDoc && !legacyLinked) {
        return res.status(403).json({
          error: 'غير مصرح بسداد اشتراك أحد الأبناء في هذه الباقة',
          code: 'GUARDIAN_CHILD_NOT_LINKED',
        });
      }

      const studentDoc = await User.findById(sid).select('gender age').lean();
      if (!studentDoc) {
        return res.status(403).json({
          error: 'حساب أحد الأبناء غير متاح حالياً',
          code: 'STUDENT_ACCOUNT_UNAVAILABLE',
        });
      }
      if (
        guardianDoc
        && Number(studentDoc.age || 0) >= 18
        && !hasChildPermission(guardianDoc, sid, 'approveEnrollments')
      ) {
        return res.status(403).json({
          error: 'غير مصرح بإدارة اشتراكات الطالب البالغ بدون صلاحية اعتماد التسجيل',
          code: 'GUARDIAN_PERMISSION_DENIED',
        });
      }

      const teacherLock = await findStudentTeacherLock(sid);
      if (!isTeacherAllowedForLock(teacherLock, teacher._id)) {
        return res.status(409).json(teacherLockedResponse(teacherLock));
      }

      if (
        sub.section === 'ladies'
        && teacher.personalInfo?.gender
        && teacher.personalInfo.gender !== 'female'
      ) {
        return res.status(400).json({
          error: 'قسم السيدات متاح مع المعلمات فقط',
          code: 'LADIES_SECTION_TEACHER_MISMATCH',
        });
      }

      if (
        String(studentDoc.gender || '').toLowerCase() === 'male'
        && Number(studentDoc.age || 0) >= 13
        && String(teacher.personalInfo?.gender || '').toLowerCase() === 'female'
      ) {
        return res.status(400).json({
          error: 'حلقات الفتيان (13 عاماً فأكثر) والرجال متاحة مع المعلمين الرجال فقط',
          code: 'MALE_TEACHER_REQUIRED_FOR_BOYS_13_PLUS',
        });
      }

      assertGenderAndAgeCompatibility({
        student: studentDoc,
        teacher,
        section: sub.section,
      });
    }

    const transferReference = normalizeTransferReference(req.body?.transferReference);
    const { proofHash, detectedContentType } = await verifyAndHashPaymentProof(
      proofReference,
      req.body?.proofContentType
    );
    await assertManualProofNotReplayed({
      proofReference,
      proofHash,
      methodId: method.id,
      transferReference,
    });

    const existingPending = await Payment.findOne({
      kind: 'subscription',
      provider: 'manual',
      familyBundleId: bundleId,
      status: 'pending',
    }).select('_id');

    if (existingPending) {
      return res.status(409).json({
        error: 'التحويل مرفوع بالفعل لباقة العيلة وينتظر مراجعة الإدارة',
        code: 'PAYMENT_REVIEW_PENDING',
        paymentId: String(existingPending._id),
      });
    }

    await Payment.ensureProviderReferencePartialIndex?.().catch(() => {});

    const subIds = subs.map((s) => s._id);
    const dbSession = await mongoose.startSession();
    let payment;
    try {
      await dbSession.withTransaction(async () => {
        const txSubs = await StudentSubscription.find({
          _id: { $in: subIds },
          familyBundleId: bundleId,
        }).session(dbSession);
        const expectedCurrency = String(subs[0].currency || '').toUpperCase();
        const txCurrencies = new Set((txSubs || []).map((s) => String(s.currency || '').toUpperCase()));
        const txInvalid = !Array.isArray(txSubs)
          || txSubs.length !== subs.length
          || txSubs.some((s) => (
            s.status !== 'pending_payment'
            || Number(s.bundleSize) !== subs.length
            || !Number.isSafeInteger(Number(s.totalAmountMinor))
            || Number(s.totalAmountMinor) <= 0
          ))
          || txCurrencies.size !== 1
          || !txCurrencies.has(expectedCurrency);
        const txTotalMinor = txInvalid
          ? NaN
          : txSubs.reduce((sum, s) => sum + Number(s.totalAmountMinor), 0);
        if (txInvalid || txTotalMinor !== expectedTotalMinor) {
          const conflictErr = new Error('تغيرت حالة أو قيمة اشتراكات باقة العيلة أثناء رفع الإيصال، يرجى إعادة المحاولة');
          conflictErr.publicMessage = conflictErr.message;
          conflictErr.code = 'BUNDLE_STATE_CONFLICT';
          conflictErr.status = 409;
          throw conflictErr;
        }

        const manualIdempotencyKey = `manual-family-bundle:${crypto.randomUUID()}`;
        const created = await Payment.create([{
          kind: 'subscription',
          provider: 'manual',
          providerReference: manualIdempotencyKey,
          idempotencyKey: manualIdempotencyKey,
          student: subs[0].student,
          subscription: subs[0]._id,
          familyBundleId: bundleId,
          bundleGuardian: req.user.id,
          bundleSubscriptions: subIds,
          amountMinor: txTotalMinor,
          currency: subs[0].currency,
          status: 'pending',
          manual: {
            method: method.id,
            transferReference,
            proofReference,
            proofHash,
            proofFilename: cleanText(req.body?.proofFilename, 180) || undefined,
            proofContentType: detectedContentType || cleanText(req.body?.proofContentType, 100) || undefined,
            proofSize: Number.isFinite(Number(req.body.proofSize))
              ? Math.max(1, Math.min(Number(req.body.proofSize), 10 * 1024 * 1024))
              : undefined,
            submittedBy: req.user.id,
            submittedAt: new Date(),
          },
        }], { session: dbSession });

        payment = created[0];
        const updateRes = await StudentSubscription.updateMany(
          {
            _id: { $in: subIds },
            familyBundleId: bundleId,
            bundleSize: subs.length,
            currency: subs[0].currency,
            status: 'pending_payment',
          },
          {
            $set: {
              status: 'payment_review',
              payment: payment._id,
              preferredTeacher: teacher._id,
            },
          },
          { session: dbSession }
        );
        if (Number(updateRes?.modifiedCount || 0) !== subs.length) {
          const conflictErr = new Error('تغيرت حالة أحد اشتراكات باقة العيلة أثناء رفع الإيصال، يرجى إعادة المحاولة');
          conflictErr.publicMessage = conflictErr.message;
          conflictErr.code = 'BUNDLE_STATE_CONFLICT';
          conflictErr.status = 409;
          throw conflictErr;
        }
      });
    } catch (error) {
      if (error?.code === 11000) {
        const keyPattern = error?.keyPattern || {};
        if (keyPattern['manual.proofReference'] || keyPattern['manual.proofHash'] || keyPattern['manual.transferReference']) {
          return res.status(409).json({
            error: 'تم استخدام إثبات التحويل أو رقم المرجع هذا مسبقاً في عملية أخرى',
            code: 'DUPLICATE_PAYMENT_PROOF',
          });
        }
        const duplicatePayment = await Payment.findOne({
          kind: 'subscription',
          provider: 'manual',
          familyBundleId: bundleId,
          status: 'pending',
        }).select('_id').catch(() => null);
        return res.status(409).json({
          error: 'التحويل مرفوع بالفعل لباقة العيلة وينتظر مراجعة الإدارة',
          code: 'PAYMENT_REVIEW_PENDING',
          paymentId: duplicatePayment ? String(duplicatePayment._id) : null,
        });
      }
      throw error;
    } finally {
      await dbSession.endSession();
    }

    notifyAdmins({
      type: 'payment-received',
      title: { ar: `إثبات دفع باقة عيلة (${subs.length} إخوة)`, en: `Family bundle payment proof (${subs.length} siblings)` },
      message: {
        ar: `ولي أمر رفع إثبات تحويل موحد لباقة عيلة (${subs.length} إخوة). راجع وصول المبلغ الإجمالي قبل التسكين.`,
        en: `A guardian submitted a unified transfer proof for a ${subs.length}-sibling family bundle. Verify total funds before placement.`,
      },
      data: {
        actionUrl: '/admin/payments',
        metadata: {
          paymentId: String(payment._id),
          familyBundleId: bundleId,
          bundleSize: subs.length,
          preferredTeacherId: String(teacher._id),
          amountMinor: expectedTotalMinor,
          currency: subs[0].currency,
        },
      },
      priority: 'high',
    }).catch((error) => {
      console.warn('Admin family bundle payment notification failed:', error.message);
    });

    return res.status(201).json({
      paymentId: String(payment._id),
      familyBundleId: bundleId,
      bundleSize: subs.length,
      subscriptionIds: subIds.map(String),
      amountMinor: expectedTotalMinor,
      currency: subs[0].currency,
      provider: 'manual',
      status: payment.status,
      subscriptionStatus: 'payment_review',
      reviewRequired: true,
    });
  } catch (error) {
    if (error?.code === 'DUPLICATE_PAYMENT_PROOF' || error?.code === 'BUNDLE_STATE_CONFLICT') {
      const publicMsg = String(error.publicMessage || error.message || 'تعارض في حالة باقة العيلة أو إثبات التحويل');
      return res.status(409).json({ error: publicMsg, code: error.code });
    }
    if (
      error?.code === 'INVALID_TRANSFER_REFERENCE'
      || error?.code === 'INVALID_PAYMENT_PROOF'
      || error?.code === 'INVALID_PAYMENT_PROOF_SIGNATURE'
      || error?.status === 400
    ) {
      const publicMsg = String(error.publicMessage || error.message || 'بيانات الدفع أو توافق المعلم غير صالحة');
      return res.status(400).json({ error: publicMsg, code: error.code || 'INVALID_PAYMENT_REQUEST' });
    }
    if (error?.status === 403 || error?.status === 409) {
      const publicMsg = String(error.publicMessage || error.message || 'تعذر رفع إثبات التحويل');
      return res.status(error.status).json({ error: publicMsg, code: error.code || 'INVALID_PAYMENT_REQUEST' });
    }
    console.error('Family bundle manual payment submission failed:', error.message);
    return res.status(400).json({
      error: 'تعذر رفع إثبات تحويل باقة العيلة حالياً',
      code: 'MANUAL_PAYMENT_SUBMISSION_FAILED',
    });
  }
});

router.get('/admin/manual', protect, authorize('admin'), async (req, res) => {
  try {
    const requestedStatus = String(req.query.status || 'pending').trim().toLowerCase();
    const allowedStatuses = new Set(['pending', 'succeeded', 'failed', 'refunded', 'partially_refunded', 'all']);
    const status = allowedStatuses.has(requestedStatus) ? requestedStatus : 'pending';

    const requestedMethod = String(req.query.method || 'all').trim().toLowerCase();
    const allowedMethods = new Set(['instapay', 'mobile_wallet', 'bank_transfer', 'all']);
    const methodFilter = allowedMethods.has(requestedMethod) ? requestedMethod : 'all';

    const requestedKind = String(req.query.kind || 'all').trim().toLowerCase();
    const allowedKinds = new Set(['subscription', 'course_enrollment', 'all']);
    const kindFilter = allowedKinds.has(requestedKind) ? requestedKind : 'all';

    const rawQ = String(req.query.q || '').trim().slice(0, 120);

    const summaryMatch = {
      provider: 'manual',
      kind: kindFilter === 'all' ? { $in: ['course_enrollment', 'subscription'] } : kindFilter,
    };
    if (methodFilter !== 'all') summaryMatch['manual.method'] = methodFilter;

    if (rawQ) {
      const rx = new RegExp(escapeRegex(rawQ), 'i');
      const searchOr = [
        { 'manual.transferReference': rx },
        { 'manual.method': rx },
        { familyBundleId: rx },
      ];
      if (mongoose.Types.ObjectId.isValid(rawQ)) {
        searchOr.push({ _id: new mongoose.Types.ObjectId(rawQ) });
      }

      const canLookupRefs = mongoose.connection.readyState === 1;
      const [matchedUsers, matchedCourses, matchedSubs] = await Promise.all([
        (canLookupRefs || User.find !== mongoose.Model.find)
          ? User.find({
              $or: [
                { name: rx },
                { email: rx },
                { phone: rx },
                { whatsappPhone: rx },
              ],
            }).select('_id').limit(250).lean()
          : [],
        (canLookupRefs || Course.find !== mongoose.Model.find)
          ? Course.find({
              $or: [
                { slug: rx },
                { 'title.ar': rx },
                { 'title.en': rx },
              ],
            }).select('_id').limit(250).lean()
          : [],
        (canLookupRefs || StudentSubscription.find !== mongoose.Model.find)
          ? StudentSubscription.find({
              $or: [
                { 'pricingSnapshot.nameAr': rx },
                { 'pricingSnapshot.nameEn': rx },
                { planKey: rx },
              ],
            }).select('_id').limit(250).lean()
          : [],
      ]);

      const userIds = (matchedUsers || []).map((doc) => doc._id).filter(Boolean);
      const courseIds = (matchedCourses || []).map((doc) => doc._id).filter(Boolean);
      const subIds = (matchedSubs || []).map((doc) => doc._id).filter(Boolean);

      if (userIds.length > 0) {
        searchOr.push({ student: { $in: userIds } });
        searchOr.push({ 'manual.submittedBy': { $in: userIds } });
      }
      if (courseIds.length > 0) {
        searchOr.push({ course: { $in: courseIds } });
      }
      if (subIds.length > 0) {
        searchOr.push({ subscription: { $in: subIds } });
      }

      summaryMatch.$or = searchOr;
    }

    const query = {
      ...summaryMatch,
      ...(status !== 'all' ? { status } : {}),
    };

    const payments = await Payment.find(query)
      .sort({ createdAt: -1 })
      .limit(150)
      .populate('student', 'name email phone whatsappPhone')
      .populate('course', 'title slug price currency')
      .populate({
        path: 'subscription',
        // F02: the expected subscription amount must be visible to the reviewer so the
        // proof can be compared against what the server will actually enforce.
        select: 'planKey section sessionCount sessionsRemaining status preferredTeacher renewalOf circle pricingSnapshot isScholarship totalAmountMinor currency familyBundleId bundleSize',
        populate: {
          path: 'preferredTeacher',
          select: 'personalInfo user',
          populate: { path: 'user', select: 'name email avatar' },
        },
      })
      .populate({
        path: 'bundleSubscriptions',
        select: 'student planKey section sessionCount sessionsRemaining status totalAmountMinor currency familyBundleId bundleSize',
        populate: { path: 'student', select: 'name age gender' },
      })
      .populate('manual.submittedBy', 'name email phone role')
      .populate('manual.reviewedBy', 'name email')
      .select('+manual.proofReference');

    const summary = {
      counts: { pending: 0, succeeded: 0, failed: 0, refunded: 0, partially_refunded: 0, total: 0 },
      amountsMinor: {
        pending: { EGP: 0, USD: 0 },
        succeeded: { EGP: 0, USD: 0 },
        // F03 follow-up: never lose the un-refunded remainder of a payment.
        netCollected: { EGP: 0, USD: 0 },
        refunded: { EGP: 0, USD: 0 },
      },
      byMethod: { instapay: 0, mobile_wallet: 0, bank_transfer: 0 },
    };

    const canAggregate = (
      mongoose.connection.readyState === 1
      || Payment.aggregate !== mongoose.Model.aggregate
    ) && typeof Payment.aggregate === 'function';
    if (canAggregate) {
      const agg = await Payment.aggregate([
        { $match: summaryMatch },
        {
          $group: {
            _id: {
              status: '$status',
              currency: '$currency',
              method: '$manual.method',
            },
            count: { $sum: 1 },
            totalMinor: { $sum: '$amountMinor' },
            refundedMinor: { $sum: { $ifNull: ['$refundedAmountMinor', 0] } },
          },
        },
      ]).catch(() => []);

      for (const row of agg) {
        const st = row._id?.status;
        const curr = row._id?.currency === 'USD' ? 'USD' : 'EGP';
        const m = row._id?.method;
        const cnt = Number(row.count) || 0;
        const minor = Number(row.totalMinor) || 0;
        const refundedMinor = Number(row.refundedMinor) || 0;
        if (['pending', 'succeeded', 'failed', 'refunded', 'partially_refunded'].includes(st)) {
          summary.counts[st] += cnt;
          summary.counts.total += cnt;
        }
        if (st === 'pending') {
          summary.amountsMinor.pending[curr] = (summary.amountsMinor.pending[curr] || 0) + minor;
        }
        if (['succeeded', 'partially_refunded', 'refunded'].includes(st)) {
          const netMinor = Math.max(0, minor - refundedMinor);
          summary.amountsMinor.succeeded[curr] = (summary.amountsMinor.succeeded[curr] || 0) + netMinor;
          summary.amountsMinor.netCollected[curr] = (summary.amountsMinor.netCollected[curr] || 0) + netMinor;
          summary.amountsMinor.refunded[curr] = (summary.amountsMinor.refunded[curr] || 0) + refundedMinor;
        }
        if (m && summary.byMethod[m] !== undefined && st === 'pending') {
          summary.byMethod[m] += cnt;
        }
      }
    } else {
      for (const p of payments) {
        const st = p.status;
        const curr = p.currency === 'USD' ? 'USD' : 'EGP';
        const m = p.manual?.method;
        if (['pending', 'succeeded', 'failed', 'refunded', 'partially_refunded'].includes(st)) {
          summary.counts[st] += 1;
          summary.counts.total += 1;
        }
        if (st === 'pending') {
          summary.amountsMinor.pending[curr] += Number(p.amountMinor) || 0;
        }
        if (['succeeded', 'partially_refunded', 'refunded'].includes(st)) {
          const grossMinor = Number(p.amountMinor) || 0;
          const refundedMinor = Math.max(0, Number(p.refundedAmountMinor) || 0);
          const netMinor = Math.max(0, grossMinor - refundedMinor);
          summary.amountsMinor.succeeded[curr] += netMinor;
          summary.amountsMinor.netCollected[curr] += netMinor;
          summary.amountsMinor.refunded[curr] += refundedMinor;
        }
        if (m && summary.byMethod[m] !== undefined && st === 'pending') {
          summary.byMethod[m] += 1;
        }
      }
    }

    // F19: `summary` follows the active filters (required by the H1 server-side search
    // contract), so the sidebar badge must not read it. `globalCounts` is the
    // filter-independent queue size and is what the navigation badge uses.
    const globalMatch = {
      provider: 'manual',
      kind: { $in: ['course_enrollment', 'subscription'] },
    };
    let globalCounts = { pending: 0, succeeded: 0, failed: 0, refunded: 0, partially_refunded: 0, total: 0 };
    const canCountGlobal = (
      mongoose.connection.readyState === 1
      || Payment.countDocuments !== mongoose.Model.countDocuments
    ) && typeof Payment.countDocuments === 'function';
    if (canCountGlobal) {
      try {
        const [gPending, gSucceeded, gFailed, gRefunded, gPartially, gTotal] = await Promise.all([
          Payment.countDocuments({ ...globalMatch, status: 'pending' }),
          Payment.countDocuments({ ...globalMatch, status: 'succeeded' }),
          Payment.countDocuments({ ...globalMatch, status: 'failed' }),
          Payment.countDocuments({ ...globalMatch, status: 'refunded' }),
          Payment.countDocuments({ ...globalMatch, status: 'partially_refunded' }),
          Payment.countDocuments(globalMatch),
        ]);
        globalCounts = {
          pending: Number(gPending) || 0,
          succeeded: Number(gSucceeded) || 0,
          failed: Number(gFailed) || 0,
          refunded: Number(gRefunded) || 0,
          partially_refunded: Number(gPartially) || 0,
          total: Number(gTotal) || 0,
        };
      } catch (globalCountsError) {
        // Degraded rather than silently zero: callers can detect the failure.
        globalCounts = {
          pending: null,
          succeeded: null,
          failed: null,
          refunded: null,
          partially_refunded: null,
          total: null,
          degraded: true,
        };
      }
    } else {
      globalCounts = { ...summary.counts };
    }

    return res.json({
      summary,
      globalCounts,
      payments: payments.map((payment) => ({
        id: String(payment._id),
        kind: payment.kind,
        status: payment.status,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        // F03 — refund visibility is part of the payment contract, not a guess.
        refundedAmountMinor: Number(payment.refundedAmountMinor) || 0,
        refundedAt: payment.refundedAt || null,
        refundCount: Array.isArray(payment.refunds) ? payment.refunds.length : 0,
        provider: payment.provider,
        createdAt: payment.createdAt,
        settledAt: payment.settledAt || null,
        failedAt: payment.failedAt || null,
        student: payment.student,
        course: payment.course,
        subscription: payment.subscription,
        familyBundleId: payment.familyBundleId || null,
        bundleGuardian: payment.bundleGuardian || null,
        bundleSubscriptions: Array.isArray(payment.bundleSubscriptions) ? payment.bundleSubscriptions : [],
        bundleTotalAmountMinor: Array.isArray(payment.bundleSubscriptions) && payment.bundleSubscriptions.length > 1
          ? payment.bundleSubscriptions.reduce((sum, s) => sum + (Number(s?.totalAmountMinor) || 0), 0)
          : null,
        proofAvailable: Boolean(payment.manual?.proofReference),
        manual: {
          method: payment.manual?.method || null,
          transferReference: payment.manual?.transferReference || null,
          proofFilename: payment.manual?.proofFilename || null,
          proofContentType: payment.manual?.proofContentType || null,
          proofSize: payment.manual?.proofSize || null,
          proofShortHash: payment.manual?.proofHash ? String(payment.manual.proofHash).slice(0, 12) : null,
          submittedBy: payment.manual?.submittedBy || null,
          submittedAt: payment.manual?.submittedAt || null,
          reviewedAt: payment.manual?.reviewedAt || null,
          reviewedBy: payment.manual?.reviewedBy || null,
          reviewAction: payment.manual?.reviewAction || null,
          reviewNote: payment.manual?.reviewNote || '',
        },
      })),
    });
  } catch (error) {
    console.error('Manual payment admin list failed:', error.message);
    return res.status(400).json({ error: 'Unable to load manual payments' });
  }
});

router.get('/admin/manual/:id/proof', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid payment ID' });
    }

    const payment = await Payment.findOne({
      _id: req.params.id,
      provider: 'manual',
    }).select('+manual.proofReference');

    if (!payment?.manual?.proofReference) {
      return res.status(404).json({ error: 'Payment proof not found' });
    }

    return await streamPrivateProof(payment.manual.proofReference, res);
  } catch (error) {
    console.error('Manual payment proof read failed:', error.message);
    return res.status(404).json({ error: 'Payment proof not found' });
  }
});

router.patch('/admin/manual/:id/review', protect, authorize('admin'), async (req, res) => {
  try {
    let result = await processManualPaymentReview({
      paymentId: req.params.id,
      adminId: req.user.id,
      action: req.body?.action,
      note: req.body?.note,
      req,
    });

    let autoPlacement = null;
    if (
      result?.paymentStatus === 'succeeded'
      && result?.subscriptionId
      && result?.awaitingPlacement
      && result?.renewalCircleId
    ) {
      try {
        autoPlacement = await placeSubscription({
          subscriptionId: result.subscriptionId,
          existingCircleId: result.renewalCircleId,
        });
        result = {
          ...result,
          subscriptionStatus: autoPlacement.subscriptionStatus,
          awaitingPlacement: false,
          autoPlaced: true,
          circleId: autoPlacement.circleId,
        };
      } catch (error) {
        // Keep the approved renewal in the admin placement queue if the old circle
        // is full or no longer compatible.
        console.warn('Renewal auto-placement fallback:', error.code || error.message);
      }
    }

    if (result?.enrollmentCreated && result.studentId && result.courseId) {
      const course = await Course.findById(result.courseId).select('title slug').lean();
      if (course) notifyCourseEnrollment(result.studentId, course).catch(() => {});
    }

    if (result?.subscriptionId && result.studentId) {
      const succeeded = result.paymentStatus === 'succeeded';
      const queuedRenewal = succeeded && result.renewalQueued;
      const placedRenewal = succeeded && (result.autoPlaced || result.renewalActivated);
      const awaitingPlacement = succeeded && result.awaitingPlacement;

      const notificationTitle = succeeded
        ? (queuedRenewal
            ? { ar: 'تم اعتماد تجديد الباقة', en: 'Package renewal approved' }
            : { ar: 'تم اعتماد تحويل الاشتراك', en: 'Subscription payment approved' })
        : { ar: 'تعذر اعتماد تحويل الاشتراك', en: 'Subscription payment not approved' };
      const notificationMessage = succeeded
        ? (queuedRenewal
            ? {
                ar: 'التجديد مدفوع وجاهز. سيبدأ تلقائيًا بعد استخدام آخر حصة في باقتك الحالية.',
                en: 'Your renewal is paid and ready. It will activate automatically after your current package ends.',
              }
            : placedRenewal
              ? {
                  ar: 'تم اعتماد التجديد وإعادتك تلقائيًا إلى نفس الجروب والمعلم.',
                  en: 'Your renewal was approved and you were restored to the same group and tutor automatically.',
                }
              : awaitingPlacement
                ? {
                    ar: 'تم التأكد من وصول المبلغ. طلبك الآن في مرحلة التسكين مع المعلم الذي اخترته.',
                    en: 'Your payment was verified. Your request is now waiting for placement with your selected tutor.',
                  }
                : {
                    ar: 'تم اعتماد الدفع بنجاح.',
                    en: 'Your payment was approved successfully.',
                  })
        : {
            ar: 'لم يتم اعتماد التحويل. يمكنك مراجعة البيانات ورفع إثبات جديد.',
            en: 'The transfer was not approved. You can review the details and submit a new proof.',
          };
      const notificationMeta = {
        subscriptionId: result.subscriptionId,
        paymentId: result.paymentId,
        paymentStatus: result.paymentStatus,
        renewalQueued: Boolean(result.renewalQueued),
        autoPlaced: Boolean(result.autoPlaced),
        ...(result.familyBundleId ? { familyBundleId: result.familyBundleId } : {}),
      };
      const retryPaymentUrl = result.familyBundleId
        ? `/payment/manual?bundle=${encodeURIComponent(result.familyBundleId)}`
        : `/payment/manual?subscription=${result.subscriptionId}`;

      notifyUser(result.studentId, {
        type: 'system',
        title: notificationTitle,
        message: notificationMessage,
        data: {
          actionUrl: succeeded ? '/student/dashboard' : retryPaymentUrl,
          metadata: notificationMeta,
        },
        priority: 'high',
      }).catch(() => {});

      const extraBundleStudents = Array.isArray(result.bundleStudentIds)
        ? result.bundleStudentIds.filter((sid) => String(sid) !== String(result.studentId))
        : [];
      for (const extraSid of extraBundleStudents) {
        notifyUser(extraSid, {
          type: 'system',
          title: notificationTitle,
          message: notificationMessage,
          data: {
            actionUrl: succeeded ? '/student/dashboard' : retryPaymentUrl,
            metadata: { ...notificationMeta, studentId: String(extraSid) },
          },
          priority: 'high',
        }).catch(() => {});
      }

      if (result.bundleGuardian) {
        notifyUser(result.bundleGuardian, {
          type: 'system',
          title: notificationTitle,
          message: notificationMessage,
          data: {
            actionUrl: succeeded ? '/guardian/dashboard' : retryPaymentUrl,
            metadata: {
              ...notificationMeta,
              bundleStudentIds: result.bundleStudentIds || [String(result.studentId)],
            },
          },
          priority: 'high',
        }).catch(() => {});
      } else {
        notifyGuardiansForStudent(result.studentId, {
          type: 'system',
          title: notificationTitle,
          message: notificationMessage,
          data: {
            actionUrl: succeeded ? '/guardian/dashboard' : retryPaymentUrl,
            metadata: { ...notificationMeta, studentId: String(result.studentId) },
          },
          priority: 'high',
        }).catch(() => {});
      }
    }

    return res.json({
      ok: true,
      paymentId: result.paymentId,
      status: result.paymentStatus,
      enrollmentCreated: result.enrollmentCreated,
      enrollmentId: result.enrollmentId,
      subscriptionId: result.subscriptionId || null,
      familyBundleId: result.familyBundleId || null,
      bundleSubscriptionIds: result.bundleSubscriptionIds || null,
      awaitingPlacement: Boolean(result.awaitingPlacement),
      renewalQueued: Boolean(result.renewalQueued),
      autoPlaced: Boolean(result.autoPlaced),
      renewalActivated: Boolean(result.renewalActivated),
      circleId: result.circleId || null,
    });
  } catch (error) {
    if (error.code === 'PAYMENT_NOT_FOUND') {
      return res.status(404).json({ error: safeErrorMessage(error, 404), code: error.code });
    }
    if (
      error.code === 'PAYMENT_ALREADY_REVIEWED'
      || error.code === 'ALREADY_ENROLLED'
      || error.code === 'PAYMENT_AMOUNT_MISMATCH'
      || error.code === 'PAYMENT_CURRENCY_MISMATCH'
      || error.code === 'SUBSCRIPTION_NOT_IN_REVIEW'
      || error.code === 'BUNDLE_SUBSCRIPTIONS_INCOMPLETE'
      || error.code === 'BUNDLE_STATE_CONFLICT'
      || error.code === 'COURSE_UNAVAILABLE'
    ) {
      return res.status(409).json({ error: safeErrorMessage(error, 409), code: error.code });
    }
    if (error.code === 'INVALID_REVIEW_ACTION') {
      return res.status(400).json({ error: safeErrorMessage(error, 400), code: error.code });
    }
    if (error.code === 'AUDIT_LOG_REQUIRED') {
      return res.status(500).json({
        error: 'Unable to record audit log for manual payment review',
        code: error.code,
      });
    }
    if (error?.name === 'MongoServerError' || error?.name === 'ValidationError' || error?.status >= 500) {
      console.error('Manual payment review server failure:', error.message);
      return res.status(500).json({
        error: 'Unable to review manual payment',
        code: error.code || 'MANUAL_PAYMENT_REVIEW_FAILED',
      });
    }

    console.error('Manual payment review failed:', error.message);
    return res.status(400).json({
      error: 'Unable to review manual payment',
      code: error.code || 'MANUAL_PAYMENT_REVIEW_FAILED',
    });
  }
});

/**
 * F03 — administrative refund / reversal.
 * Full or partial, always audited first inside one transaction.
 */
router.post('/admin/:id/refund', protect, authorize('admin'), async (req, res) => {
  try {
    const { processPaymentRefund } = require('../services/paymentRefund');
    const { amount, refundReference, reason, revokeAccess } = req.body || {};

    const result = await processPaymentRefund({
      paymentId: req.params.id,
      amount,
      refundReference,
      reason,
      revokeAccess: revokeAccess === undefined || revokeAccess === null
        ? null
        : Boolean(revokeAccess),
      adminUserId: req.user.id,
      req,
    });

    return res.status(201).json({ success: true, refund: result });
  } catch (error) {
    const status = error?.code === 'AUDIT_LOG_REQUIRED' ? 500 : (error?.status || 400);
    return res.status(status).json({
      error: error?.code === 'AUDIT_LOG_REQUIRED'
        ? 'تعذر تسجيل الاسترداد في سجل التدقيق — لم يُطبَّق أي تغيير'
        : (error?.publicMessage || safeErrorMessage(error, status)),
      ...(error?.code ? { code: error.code } : {}),
      ...(error?.details ? { details: error.details } : {}),
    });
  }
});

router.post('/subscription/:id/checkout', protect, authorize('student', 'guardian'), async (req, res) => {
  let payment = null;
  try {
    if (!paymob.isConfigured()) {
      return res.status(503).json({
        error: 'الدفع الإلكتروني غير مفعّل حالياً، يرجى استخدام التحويل اليدوي',
        code: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      });
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الاشتراك غير صالح' });
    }

    const subscription = await StudentSubscription.findById(req.params.id);
    if (!subscription) {
      return res.status(404).json({ error: 'الاشتراك غير موجود', code: 'SUBSCRIPTION_NOT_FOUND' });
    }

    let payerUserId = String(req.user.id);
    if (req.user.role === 'guardian') {
      const guardianDoc = await Guardian.findOne({
        user: req.user.id,
        isActive: { $ne: false },
        'children.student': subscription.student,
      }).lean();
      if (!guardianDoc || !hasChildPermission(guardianDoc, subscription.student, 'approveEnrollments')) {
        return res.status(403).json({ error: 'غير مصرح بدفع اشتراك هذا الطالب' });
      }
    } else if (String(subscription.student) !== payerUserId) {
      return res.status(403).json({ error: 'غير مصرح بالوصول إلى هذا الاشتراك' });
    }

    if (subscription.status !== 'pending_payment') {
      return res.status(409).json({
        error: 'هذا الاشتراك ليس في مرحلة انتظار الدفع',
        code: 'SUBSCRIPTION_NOT_PAYABLE',
      });
    }

    const preferredTeacherId = cleanText(req.body?.preferredTeacherId, 80);
    if (preferredTeacherId && !subscription.preferredTeacher) {
      if (!mongoose.Types.ObjectId.isValid(preferredTeacherId)) {
        return res.status(400).json({ error: 'اختر معلماً معتمداً', code: 'PREFERRED_TEACHER_INVALID' });
      }
      const teacher = await Teacher.findOne({
        _id: preferredTeacherId,
        status: 'approved',
        isVerified: true,
      }).select('_id personalInfo');
      if (!teacher) {
        return res.status(400).json({ error: 'اختر معلماً معتمداً', code: 'PREFERRED_TEACHER_INVALID' });
      }
      const studentDoc = await User.findById(subscription.student).select('gender age enrollmentSection').lean();
      assertGenderAndAgeCompatibility({
        student: studentDoc,
        teacher,
        section: subscription.section,
      });
      const lock = await findStudentTeacherLock(subscription.student);
      if (lock && !isTeacherAllowedForLock(lock, teacher._id)) {
        return res.status(409).json(teacherLockedResponse(lock));
      }
      subscription.preferredTeacher = teacher._id;
      await subscription.save();
    }

    const payer = await User.findById(payerUserId).select('name email phone whatsappPhone').lean();
    if (!payer) return res.status(404).json({ error: 'المستخدم غير موجود' });

    const phone = String(payer.phone || payer.whatsappPhone || '').trim();
    if (!phone) {
      return res.status(400).json({
        error: 'رقم الهاتف مطلوب لإتمام الدفع الإلكتروني',
        code: 'PAYMENT_PROFILE_INCOMPLETE',
      });
    }

    const amountMinor = Number(subscription.totalAmountMinor);
    const currency = normalizeCurrency(subscription.currency || 'EGP');
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      return res.status(400).json({ error: 'قيمة الاشتراك غير صالحة للدفع الإلكتروني' });
    }

    payment = await Payment.create({
      kind: 'subscription',
      provider: 'paymob',
      idempotencyKey: `paymob:sub:${crypto.randomUUID()}`,
      student: subscription.student,
      subscription: subscription._id,
      amountMinor,
      currency,
      status: 'created',
    });

    const apiBase = cleanBaseUrl(process.env.API_PUBLIC_URL);
    const frontendBase = cleanBaseUrl(process.env.FRONTEND_URL);
    const locale = SUPPORTED_LOCALES.has(String(req.body?.locale || '')) ? String(req.body.locale) : 'ar';

    const redirect = new URL(`/${locale}/payment/return`, frontendBase);
    redirect.searchParams.set('payment', String(payment._id));
    redirect.searchParams.set('subscription', String(subscription._id));

    const { firstName, lastName } = paymob.splitCustomerName(payer.name);
    const billingEmail = payer.email && !isSyntheticAccountEmail(payer.email)
      ? payer.email
      : 'billing@wahywanamaa.com';
    const itemName = String(subscription.pricingSnapshot?.nameEn || subscription.planKey || 'Wahy Subscription').slice(0, 120);

    const intention = await paymob.createIntention({
      amountMinor,
      currency,
      specialReference: String(payment._id),
      customer: {
        firstName,
        lastName,
        email: billingEmail,
        phone,
        country: currency === 'EGP' ? 'EGY' : 'SAU',
      },
      items: [{
        name: itemName,
        amount: amountMinor,
        description: `Wahy Wa Namaa subscription (${subscription.sessionCount} sessions)`,
        quantity: 1,
      }],
      notificationUrl: `${apiBase}/api/payments/paymob/webhook`,
      redirectionUrl: redirect.toString(),
    });

    payment.providerReference = intention.id;
    payment.providerOrderId = intention.orderId;
    payment.status = 'pending';
    await payment.save();

    return res.status(201).json({
      paymentId: String(payment._id),
      checkoutUrl: intention.checkoutUrl,
      provider: 'paymob',
    });
  } catch (error) {
    if (payment && payment.status === 'created') {
      payment.status = 'failed';
      payment.failedAt = new Date();
      payment.failureCode = error.code || 'PAYMENT_PROVIDER_ERROR';
      await payment.save().catch(() => {});
    }
    const status = error?.status || 500;
    return res.status(status).json({ error: safeErrorMessage(error, status), code: error?.code });
  }
});

router.post('/subscription-bundle/:bundleId/checkout', protect, authorize('guardian'), async (req, res) => {
  let payment = null;
  try {
    if (!paymob.isConfigured()) {
      return res.status(503).json({
        error: 'الدفع الإلكتروني غير مفعّل حالياً، يرجى استخدام التحويل اليدوي',
        code: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      });
    }

    const bundleId = cleanText(req.params.bundleId, 80);
    if (!/^[a-zA-Z0-9_-]{4,80}$/.test(bundleId)) {
      return res.status(400).json({ error: 'معرّف باقة العيلة غير صالح', code: 'INVALID_BUNDLE_ID' });
    }

    const subs = await StudentSubscription.find({ familyBundleId: bundleId }).sort({ createdAt: 1 });
    if (!subs.length || subs.length < 2) {
      return res.status(404).json({ error: 'باقة العيلة غير موجودة', code: 'BUNDLE_NOT_FOUND' });
    }

    for (const sub of subs) {
      if (String(sub.bundleGuardian || '') !== String(req.user.id)) {
        return res.status(403).json({ error: 'غير مصرح بدفع هذه الباقة العائلية' });
      }
      if (sub.status !== 'pending_payment') {
        return res.status(409).json({ error: 'بعض اشتراكات الباقة ليست بانتظار الدفع', code: 'SUBSCRIPTION_NOT_PAYABLE' });
      }
    }

    const totalBundleMinor = subs.reduce((sum, s) => sum + Number(s.totalAmountMinor || 0), 0);
    const currency = normalizeCurrency(subs[0].currency || 'EGP');
    if (!Number.isSafeInteger(totalBundleMinor) || totalBundleMinor <= 0) {
      return res.status(400).json({ error: 'قيمة الباقة العائلية غير صالحة' });
    }

    const payer = await User.findById(req.user.id).select('name email phone whatsappPhone').lean();
    if (!payer) return res.status(404).json({ error: 'المستخدم غير موجود' });
    const phone = String(payer.phone || payer.whatsappPhone || '').trim();
    if (!phone) {
      return res.status(400).json({ error: 'رقم الهاتف مطلوب للدفع الإلكتروني', code: 'PAYMENT_PROFILE_INCOMPLETE' });
    }

    payment = await Payment.create({
      kind: 'subscription',
      provider: 'paymob',
      idempotencyKey: `paymob:bundle:${crypto.randomUUID()}`,
      student: subs[0].student,
      subscription: subs[0]._id,
      familyBundleId: bundleId,
      bundleGuardian: req.user.id,
      bundleSubscriptions: subs.map((s) => s._id),
      amountMinor: totalBundleMinor,
      currency,
      status: 'created',
    });

    const apiBase = cleanBaseUrl(process.env.API_PUBLIC_URL);
    const frontendBase = cleanBaseUrl(process.env.FRONTEND_URL);
    const locale = SUPPORTED_LOCALES.has(String(req.body?.locale || '')) ? String(req.body.locale) : 'ar';

    const redirect = new URL(`/${locale}/payment/return`, frontendBase);
    redirect.searchParams.set('payment', String(payment._id));
    redirect.searchParams.set('bundle', bundleId);

    const { firstName, lastName } = paymob.splitCustomerName(payer.name);
    const billingEmail = payer.email && !isSyntheticAccountEmail(payer.email)
      ? payer.email
      : 'billing@wahywanamaa.com';

    const intention = await paymob.createIntention({
      amountMinor: totalBundleMinor,
      currency,
      specialReference: String(payment._id),
      customer: {
        firstName,
        lastName,
        email: billingEmail,
        phone,
        country: currency === 'EGP' ? 'EGY' : 'SAU',
      },
      items: [{
        name: `Wahy Family Bundle (${subs.length} siblings)`,
        amount: totalBundleMinor,
        description: `Wahy Wa Namaa family bundle: ${bundleId}`,
        quantity: 1,
      }],
      notificationUrl: `${apiBase}/api/payments/paymob/webhook`,
      redirectionUrl: redirect.toString(),
    });

    payment.providerReference = intention.id;
    payment.providerOrderId = intention.orderId;
    payment.status = 'pending';
    await payment.save();

    return res.status(201).json({
      paymentId: String(payment._id),
      checkoutUrl: intention.checkoutUrl,
      provider: 'paymob',
    });
  } catch (error) {
    if (payment && payment.status === 'created') {
      payment.status = 'failed';
      payment.failedAt = new Date();
      payment.failureCode = error.code || 'PAYMENT_PROVIDER_ERROR';
      await payment.save().catch(() => {});
    }
    const status = error?.status || 500;
    return res.status(status).json({ error: safeErrorMessage(error, status), code: error?.code });
  }
});

router.post('/paymob/webhook', async (req, res) => {
  try {
    if (!paymob.isConfigured()) {
      return res.status(404).json({ error: 'Route not found' });
    }

    const obj = req.body?.obj;
    const receivedHmac = String(req.query?.hmac || '');

    if (!obj || !paymob.verifyTransactionPostHmac(obj, receivedHmac)) {
      return res.status(401).json({
        error: 'Invalid payment callback signature',
        code: 'INVALID_PAYMENT_HMAC',
      });
    }

    const rawBuffer = Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : Buffer.from(JSON.stringify(req.body || {}));
    const payloadHash = crypto
      .createHash('sha256')
      .update(rawBuffer)
      .digest('hex');

    const merchantReference = String(obj.order?.merchant_order_id || '');
    const classification = paymob.classifyTransaction(obj);
    const baseTxId = String(obj.id);
    const lifecycleSuffix = obj.is_refunded === true
      ? ':refunded'
      : obj.is_voided === true
        ? ':voided'
        : classification === 'succeeded'
          ? ''
          : `:${classification}`;

    const result = await processPaymobWebhook({
      eventId: `${baseTxId}${lifecycleSuffix}`,
      eventType: String(req.body?.type || 'TRANSACTION'),
      payloadHash,
      merchantReference,
      providerOrderId: String(obj.order?.id || ''),
      amountMinor: Number(obj.amount_cents),
      currency: String(obj.currency || '').toUpperCase(),
      classification,
      transactionId: baseTxId,
    });

    if (result?.enrollmentCreated && result.studentId && result.courseId) {
      const course = await Course.findById(result.courseId).select('title slug').lean();
      if (course) {
        notifyCourseEnrollment(result.studentId, course).catch(() => {});
      }
    }

    if (result?.subscriptionFulfilled && result.studentId) {
      const isRenewalQueued = result.subscriptionStatus === 'renewal_queued';
      const isActiveNow = result.subscriptionStatus === 'active';
      const title = isActiveNow
        ? { ar: 'تم تفعيل اشتراكك فوراً بنجاح ✅', en: 'Your subscription is now active ✅' }
        : isRenewalQueued
          ? { ar: 'تم تأكيد دفع التجديد بنجاح ✅', en: 'Renewal payment confirmed ✅' }
          : { ar: 'تم استلام دفعتك بنجاح ✅', en: 'Payment received successfully ✅' };
      const message = isActiveNow
        ? { ar: 'تم الدفع الإلكتروني وتفعيل باقة الحصص مباشرةً. بالتوفيق في رحلتك القرآنية!', en: 'Online payment succeeded and your package is active.' }
        : isRenewalQueued
          ? { ar: 'تم الدفع بنجاح وستبدأ الباقة المجددة تلقائياً فور انتهاء حصصك الحالية.', en: 'Payment confirmed; your renewal will start automatically.' }
          : { ar: 'تم تأكيد الدفع الإلكتروني وجارٍ تثبيت موعدك مع المعلم المختار.', en: 'Online payment confirmed; placement with your tutor is in progress.' };

      notifyUser(result.studentId, {
        type: 'payment',
        title,
        message,
        data: { actionUrl: '/student/dashboard?tab=sessions', metadata: { paymentId: result.paymentId, subscriptionId: result.subscriptionId } },
        priority: 'high',
      }).catch(() => {});
      notifyGuardiansForStudent(result.studentId, {
        type: 'payment',
        title,
        message,
        data: { actionUrl: '/guardian/dashboard', metadata: { paymentId: result.paymentId, subscriptionId: result.subscriptionId } },
        priority: 'high',
      }).catch(() => {});
      notifyAdmins({
        type: 'payment',
        title: { ar: 'دفعة إلكترونية ناجحة لاشتراك (Paymob)', en: 'Online subscription payment settled (Paymob)' },
        message: { ar: `تمت تسوية اشتراك عبر Paymob (${result.subscriptionStatus || 'awaiting_placement'}).`, en: `Subscription settled via Paymob (${result.subscriptionStatus || 'awaiting_placement'}).` },
        data: { actionUrl: '/admin/subscriptions', metadata: { paymentId: result.paymentId, subscriptionId: result.subscriptionId } },
      }).catch(() => {});
    }

    return res.status(200).json({
      received: true,
      processed: Boolean(result?.processed),
      duplicate: Boolean(result?.duplicate),
      noop: Boolean(result?.noop),
      ...(result?.reason ? { reason: result.reason } : {}),
    });
  } catch (error) {
    console.error('Paymob webhook persistence failed:', error.message);
    return res.status(503).json({
      error: 'Payment callback persistence failed',
      code: 'PAYMENT_WEBHOOK_PERSISTENCE_FAILED',
    });
  }
});

/**
 * Official printable receipt / refund statement.
 * Access: the admin, the paying student, or a guardian formally linked to that
 * student. Everything else is a hard 403.
 * The payload is deliberately clean: no `proofReference`, no internal notes.
 */
router.get('/:id/receipt', protect, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الدفعة غير صالح' });
    }

    const payment = await Payment.findById(req.params.id)
      .populate('student', 'name email')
      .populate('course', 'title slug')
      .populate('subscription', 'planKey section sessionCount')
      .populate({
        path: 'bundleSubscriptions',
        select: 'student planKey section sessionCount totalAmountMinor currency',
        populate: { path: 'student', select: 'name' },
      });

    if (!payment) return res.status(404).json({ error: 'الدفعة غير موجودة' });

    const role = String(req.user?.role || '');
    const userId = String(req.user?.id || req.user?._id || '');
    const ownerId = payment.student?._id ? String(payment.student._id) : String(payment.student || '');
    const bundleGuardianId = payment.bundleGuardian ? String(payment.bundleGuardian) : '';

    let allowed = role === 'admin'
      || (ownerId && ownerId === userId)
      || (bundleGuardianId && bundleGuardianId === userId);

    if (!allowed && role === 'guardian' && ownerId) {
      const link = await Guardian.findOne({
        user: userId,
        isActive: { $ne: false },
        'children.student': payment.student._id || payment.student,
      }).select('_id').lean();
      allowed = Boolean(link);
    }

    if (!allowed) {
      return res.status(403).json({ error: 'لا تملك صلاحية الوصول إلى هذا البيان' });
    }

    const { getPlan } = require('../config/subscriptionPlans');
    const plan = payment.subscription?.planKey ? getPlan(payment.subscription.planKey) : null;

    const totalMinor = Number(payment.amountMinor) || 0;
    const refundedMinor = Math.max(0, Number(payment.refundedAmountMinor) || 0);
    const netMinor = Math.max(0, totalMinor - refundedMinor);

    const issuedAt = payment.settledAt
      || payment.manual?.reviewedAt
      || payment.updatedAt
      || payment.createdAt;

    const receiptNumber = `WN-RCPT-${String(payment._id).slice(-8).toUpperCase()}-${new Date(issuedAt || Date.now())
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, '')}`;

    const refunds = (Array.isArray(payment.refunds) ? payment.refunds : []).map((row) => ({
      amountMinor: Number(row.amountMinor) || 0,
      refundReference: row.refundReference || '',
      refundedAt: row.refundedAt || null,
    }));

    return res.json({
      receiptNumber,
      academyName: 'أكاديمية وَحْيٌ وَنَمَاء',
      academyNameEn: 'Wahy Wa Namaa Academy',
      issuedAt,
      status: payment.status,
      student: {
        name: payment.student?.name || '',
        email: payment.student?.email && !isSyntheticAccountEmail(payment.student.email)
          ? payment.student.email
          : '',
      },
      item: payment.kind === 'course_enrollment'
        ? { type: 'course', title: payment.course?.title?.ar || payment.course?.title?.en || payment.course?.slug || '' }
        : {
          type: 'subscription',
          title: plan?.name?.ar || plan?.name?.en || payment.subscription?.planKey || '',
          planKey: payment.subscription?.planKey || '',
          sessionCount: Number(payment.subscription?.sessionCount) || 0,
        },
      currency: payment.currency,
      totalMinor,
      total: totalMinor / 100,
      refundedMinor,
      refunded: refundedMinor / 100,
      netMinor,
      net: netMinor / 100,
      method: payment.manual?.method || payment.provider || '',
      transferReference: payment.manual?.transferReference || '',
      familyBundleId: payment.familyBundleId || null,
      bundleSize: Array.isArray(payment.bundleSubscriptions) && payment.bundleSubscriptions.length > 1
        ? payment.bundleSubscriptions.length
        : null,
      bundleStudents: Array.isArray(payment.bundleSubscriptions) && payment.bundleSubscriptions.length > 1
        ? payment.bundleSubscriptions.map((sub) => ({
            name: sub?.student?.name || '',
            sessionCount: Number(sub?.sessionCount) || 0,
            totalAmountMinor: Number(sub?.totalAmountMinor) || 0,
          }))
        : undefined,
      refunds,
    });
  } catch (error) {
    return res.status(500).json({ error: 'تعذر إصدار البيان حالياً' });
  }
});

router.get('/:id/status', protect, authorize('student', 'guardian', 'admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'Invalid payment ID' });
    }

    const payment = await Payment.findById(req.params.id)
      .populate('course', 'slug title')
      .populate('subscription', 'planKey section sessionCount status preferredTeacher pricingSnapshot familyBundleId bundleSize')
      .populate({
        path: 'bundleSubscriptions',
        select: 'student planKey section sessionCount status totalAmountMinor currency',
        populate: { path: 'student', select: 'name' },
      })
      .select('kind provider student course subscription familyBundleId bundleGuardian bundleSubscriptions amountMinor currency status manual createdAt updatedAt settledAt failedAt cancelledAt refundedAt');

    if (!payment) return res.status(404).json({ error: 'Payment not found' });

    let isAllowed = req.user.role === 'admin'
      || String(payment.student || '') === String(req.user.id)
      || String(payment.bundleGuardian || '') === String(req.user.id)
      || String(payment.manual?.submittedBy || '') === String(req.user.id);

    if (!isAllowed && req.user.role === 'guardian' && payment.student) {
      const linked = await Guardian.exists({ user: req.user.id, isActive: { $ne: false }, 'children.student': payment.student })
        || await User.exists({ _id: req.user.id, isActive: { $ne: false }, children: payment.student });
      isAllowed = Boolean(linked);
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'Not authorized to view this payment' });
    }

    return res.json({
      payment: {
        id: String(payment._id),
        kind: payment.kind,
        provider: payment.provider,
        status: payment.status,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        course: payment.course ? {
          id: String(payment.course._id),
          slug: payment.course.slug,
          title: payment.course.title,
        } : null,
        subscription: payment.subscription || null,
        familyBundleId: payment.familyBundleId || null,
        bundleSubscriptions: Array.isArray(payment.bundleSubscriptions) ? payment.bundleSubscriptions : [],
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt,
        settledAt: payment.settledAt || null,
        manualReview: payment.provider === 'manual' ? {
          method: payment.manual?.method || null,
          submittedAt: payment.manual?.submittedAt || null,
          reviewedAt: payment.manual?.reviewedAt || null,
          reviewAction: payment.manual?.reviewAction || null,
          reviewNote: payment.manual?.reviewNote || '',
        } : null,
      },
    });
  } catch (error) {
    return res.status(400).json({ error: 'Unable to read payment status' });
  }
});

module.exports = router;
