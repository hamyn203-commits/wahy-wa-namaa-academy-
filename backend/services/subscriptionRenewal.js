'use strict';

const mongoose = require('mongoose');
const StudentSubscription = require('../models/StudentSubscription');
const Guardian = require('../models/Guardian');
const User = require('../models/User');
const { cleanPhoneNumber, resolveSiteUrl, sendRawWhatsAppMessage } = require('./whatsapp');
const { sendEmail } = require('./notificationDispatcher');
const { notifyUser, notifyGuardiansForStudent } = require('../utils/notify');
const { isSyntheticAccountEmail } = require('../utils/phone');

const PRIVATE_PLAN_KEYS = new Set(['private', 'private_intensive']);
const OPEN_RENEWAL_STATUSES = [
  'pending_payment',
  'payment_review',
  'renewal_queued',
  'awaiting_placement',
  'placed',
  'active',
  'paused',
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isPrivatePlan(planKey) {
  return PRIVATE_PLAN_KEYS.has(String(planKey || ''));
}

function canAutoRenewSubscription(sub) {
  if (!sub) return false;
  const activeLow = sub.status === 'active' && Number(sub.sessionsRemaining ?? 99) <= 2;
  const completed = sub.status === 'completed';
  if (!activeLow && !completed) return false;
  if (!sub.preferredTeacher) return false;
  if (!isPrivatePlan(sub.planKey) && !sub.circle) return false;
  return true;
}

function canQueryModel(Model, method = 'find') {
  return Boolean(
    Model
    && typeof Model[method] === 'function'
    && (mongoose.connection?.readyState === 1 || Model[method] !== mongoose.Model[method])
  );
}

function formatPlanNameAr(subscription) {
  if (subscription?.pricingSnapshot?.nameAr) return subscription.pricingSnapshot.nameAr;
  const map = {
    community: 'الحلقة المجتمعية',
    group: 'الحلقة الجماعية',
    focused: 'الحلقة المركّزة',
    mini: 'الحلقة المصغّرة',
    private: 'الباقة الفردية الخاصة',
    private_intensive: 'الباقة الفردية المكثفة',
  };
  return map[subscription?.planKey] || 'باقة القرآن الكريم';
}

function formatTeacherName(subscription) {
  const teacher = subscription?.preferredTeacher;
  if (!teacher || typeof teacher !== 'object') return '';
  return String(teacher.personalInfo?.fullName || teacher.user?.name || '').trim();
}

async function resolveRenewalContacts(studentUser) {
  const student = studentUser && typeof studentUser === 'object' ? studentUser : null;
  const studentId = student?._id || studentUser;

  let hydratedStudent = student;
  if ((!hydratedStudent || !hydratedStudent.name) && studentId && canQueryModel(User, 'findById')) {
    hydratedStudent = await User.findById(studentId)
      .select('name email phone whatsappPhone guardian isManagedChild age')
      .lean()
      .catch(() => hydratedStudent);
  }

  let guardianUser = null;
  let guardianSmsPhone = '';

  if (studentId && canQueryModel(Guardian, 'findOne')) {
    const guardianQuery = {
      isActive: { $ne: false },
      children: {
        $elemMatch: {
          student: studentId,
          'permissions.receiveNotifications': { $ne: false },
        },
      },
    };
    const guardianDoc = await Guardian.findOne(guardianQuery)
      .populate('user', 'name email phone whatsappPhone isActive')
      .lean()
      .catch(() => null);

    if (guardianDoc?.user && guardianDoc.user.isActive !== false) {
      guardianUser = guardianDoc.user;
      guardianSmsPhone = String(guardianDoc.notificationPreferences?.sms?.phoneNumber || '').trim();
    }
  }

  const guardianPhone = String(
    guardianUser?.whatsappPhone || guardianUser?.phone || guardianSmsPhone || ''
  ).trim();
  const guardianEmailRaw = String(guardianUser?.email || '').trim().toLowerCase();
  const guardianEmail = guardianEmailRaw && !isSyntheticAccountEmail(guardianEmailRaw) ? guardianEmailRaw : '';

  const studentPhone = String(hydratedStudent?.whatsappPhone || hydratedStudent?.phone || '').trim();
  const studentEmailRaw = String(hydratedStudent?.email || '').trim().toLowerCase();
  const studentEmail = studentEmailRaw && !isSyntheticAccountEmail(studentEmailRaw) ? studentEmailRaw : '';

  const primaryPhone = guardianPhone || studentPhone;
  const primaryEmail = guardianEmail || studentEmail;
  const allEmails = [...new Set([guardianEmail, studentEmail].filter(Boolean))];

  return {
    studentName: String(hydratedStudent?.name || 'الطالب').trim(),
    guardianName: String(guardianUser?.name || '').trim(),
    hasGuardian: Boolean(guardianUser),
    guardianPhone,
    guardianEmail,
    studentPhone,
    studentEmail,
    primaryPhone,
    primaryEmail,
    allEmails,
  };
}

function buildRenewalAlertContent({
  subscription,
  studentName = 'الطالب',
  guardianName = '',
  hasGuardian = false,
  teacherName = '',
  stage = 'low_balance',
  phone = '',
} = {}) {
  const siteUrl = resolveSiteUrl();
  const subId = subscription?._id ? String(subscription._id) : '';
  const renewalUrl = hasGuardian
    ? `${siteUrl}/ar/guardian/dashboard`
    : `${siteUrl}/ar/student/dashboard?tab=sessions${subId ? `&renew=${encodeURIComponent(subId)}` : ''}`;

  const planLabel = formatPlanNameAr(subscription);
  const remaining = Math.max(0, Number(subscription?.sessionsRemaining ?? 0));
  const sessionCount = Number(subscription?.sessionCount || 8);
  const greetingName = guardianName ? `ولي أمر الطالب/ة *${studentName}*` : `*${studentName}*`;
  const greetingPlain = guardianName ? `ولي أمر الطالب/ة ${studentName}` : studentName;
  const teacherLine = teacherName ? `👨‍🏫 *المعلّم/ة:* ${teacherName}` : '';
  const isPrivate = isPrivatePlan(subscription?.planKey);

  let heading;
  let bodyLine;
  let emailSubject;

  if (stage === 'churn_48h') {
    heading = '🌿 *نفتقدكم في حلقات أكاديمية وَحْيٌ وَنَمَاء*';
    bodyLine = `مرّت 48 ساعة منذ اكتمال باقة *${planLabel}* للطالب/ة *${studentName}*.\nجدّد اشتراكك الآن في دقيقة واحدة لتثبيت نفس المعلّم والموعد قبل امتلاء الجدول، واستمرار رحلة الحفظ والإتقان دون انقطاع 🤍.`;
    emailSubject = `لا تنقطع رحلتكم القرآنية — جدّد باقة ${studentName} مع نفس المعلم`;
  } else if (stage === 'completed') {
    heading = '✨ *اكتملت باقة الحصص بنجاح — حان وقت التجديد!*';
    bodyLine = isPrivate
      ? `بحمد الله أتمّ الطالب/ة *${studentName}* جميع حصص باقة *${planLabel}* (${sessionCount} حصص).\nجدّد الآن بضغطة واحدة للاستمرار مع نفس المعلّم على نفس المواعيد بدون انقطاع.`
      : `بحمد الله أتمّ الطالب/ة *${studentName}* جميع حصص باقة *${planLabel}* (${sessionCount} حصص).\nجدّد الآن بضغطة واحدة للحفاظ على نفس المعلّم ومقعد الحلقة قبل إتاحته لغيرك.`;
    emailSubject = `اكتملت باقة ${studentName} — جدّد الآن بضغطة واحدة`;
  } else {
    heading = `⏰ *تذكير لطيف: متبقّي ${remaining} ${remaining === 1 ? 'حصة' : 'حصص'} في باقتك*`;
    bodyLine = isPrivate
      ? `السلام عليكم ورحمة الله وبركاته، ${greetingName}،\nمتبقّي في باقة *${planLabel}* (${remaining} من ${sessionCount} حصص).\nيمكنك التجديد المبكر الآن لتتفعّل الباقة الجديدة تلقائياً فور انتهاء الحالية مع نفس المعلّم.`
      : `السلام عليكم ورحمة الله وبركاته، ${greetingName}،\nمتبقّي في باقة *${planLabel}* (${remaining} من ${sessionCount} حصص).\nجدّد اشتراكك الآن مبكراً لتثبيت مقعد الحلقة مع نفس المعلّم وتفعيل الباقة الجديدة تلقائياً فور انتهاء الحالية.`;
    emailSubject = `متبقّي ${remaining} حصص في باقة ${studentName} — جدّد مبكراً مع نفس المعلم`;
  }

  const whatsappMessage = [
    heading,
    stage !== 'low_balance' ? `السلام عليكم ورحمة الله وبركاته، ${greetingName}،` : '',
    '',
    bodyLine,
    '',
    `📦 *الباقة:* ${planLabel} (${sessionCount} حصص)`,
    teacherLine,
    '',
    `🔗 *جدّد اشتراكك الآن بضغطة واحدة:*\n${renewalUrl}`,
    '',
    'بارك الله في همّتكم وثبّت القرآن في قلوبكم 🌿.',
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n').trim();

  const waDigits = cleanPhoneNumber(phone);
  const whatsappLink = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(whatsappMessage)}`
    : '';

  const emailText = whatsappMessage.replace(/[*`]/g, '');
  const emailHtml = `
<div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #fbf9f4; border: 1px solid #e5dcc8; border-radius: 16px; overflow: hidden; color: #1b2a24;">
  <div style="background: #0f3d2e; color: #ffffff; padding: 22px 26px; text-align: right;">
    <p style="margin: 0 0 6px; font-size: 12px; color: #e2c275; font-weight: bold;">أكاديمية وَحْيٌ وَنَمَاء</p>
    <h2 style="margin: 0; font-size: 19px;">${escapeHtml(emailSubject)}</h2>
  </div>
  <div style="padding: 24px 26px; line-height: 1.85; font-size: 14px;">
    <p style="margin-top: 0;">السلام عليكم ورحمة الله وبركاته، ${escapeHtml(greetingPlain)}،</p>
    <p>${escapeHtml(bodyLine.replace(/\*/g, '')).replace(/\n/g, '<br>')}</p>
    <div style="background: #ffffff; border: 1px solid #d9e6df; border-radius: 12px; padding: 14px 18px; margin: 16px 0;">
      <p style="margin: 4px 0;"><strong>الباقة:</strong> ${escapeHtml(planLabel)} (${sessionCount} حصص)</p>
      ${teacherName ? `<p style="margin: 4px 0;"><strong>المعلّم/ة:</strong> ${escapeHtml(teacherName)}</p>` : ''}
      <p style="margin: 4px 0;"><strong>الحصص المتبقية:</strong> ${remaining}</p>
    </div>
    <div style="margin-top: 18px;">
      <a href="${escapeHtml(renewalUrl)}" style="display:inline-block;background:#0f5132;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:bold;">تجديد الباقة الآن بضغطة واحدة</a>
    </div>
  </div>
</div>`.trim();

  return {
    renewalUrl,
    whatsappMessage,
    whatsappLink,
    emailSubject,
    emailText,
    emailHtml,
  };
}

async function dispatchSubscriptionRenewalAlert({
  subscription,
  student,
  teacherName = '',
  stage = 'low_balance',
  sendNow = true,
  notifyInApp = true,
} = {}) {
  const studentId = student?._id || subscription?.student?._id || subscription?.student;
  const contacts = await resolveRenewalContacts(student || studentId);
  const resolvedTeacherName = teacherName || formatTeacherName(subscription);

  const content = buildRenewalAlertContent({
    subscription,
    studentName: contacts.studentName,
    guardianName: contacts.guardianName,
    hasGuardian: contacts.hasGuardian,
    teacherName: resolvedTeacherName,
    stage,
    phone: contacts.primaryPhone,
  });

  const delivery = {
    whatsapp: { attempted: false, sent: false, provider: 'skipped', reason: '' },
    email: { attempted: false, sent: false, provider: 'skipped', reason: '' },
    guardianInApp: { attempted: false, sent: false },
    channelsSent: [],
    anyDelivered: false,
  };

  if (notifyInApp && studentId && mongoose.connection?.readyState === 1) {
    delivery.guardianInApp.attempted = true;
    const remaining = Math.max(0, Number(subscription?.sessionsRemaining ?? 0));
    const title = stage === 'churn_48h'
      ? { ar: `لا تنقطع رحلة ${contacts.studentName} القرآنية`, en: `Continue ${contacts.studentName}'s Quran journey` }
      : stage === 'completed'
        ? { ar: `اكتملت باقة ${contacts.studentName} — جدّد الآن`, en: `${contacts.studentName}'s package is complete` }
        : { ar: `متبقّي ${remaining} حصص في باقة ${contacts.studentName}`, en: `${remaining} sessions left for ${contacts.studentName}` };
    const message = stage === 'completed' || stage === 'churn_48h'
      ? {
          ar: `اكتملت حصص باقة ${formatPlanNameAr(subscription)}. جدّد بضغطة واحدة للاستمرار مع نفس المعلم دون انقطاع.`,
          en: 'All sessions in this package have been used. Renew in one tap to keep the same teacher.',
        }
      : {
          ar: `متبقّي ${remaining} حصص في باقة ${formatPlanNameAr(subscription)}. جدّد الآن مبكراً لتثبيت نفس المعلم والموعد.`,
          en: `${remaining} session(s) remaining. Renew early to keep your teacher and schedule.`,
        };

    try {
      const guardianResults = await notifyGuardiansForStudent(studentId, {
        type: 'system',
        title,
        message,
        data: {
          actionUrl: '/guardian/dashboard',
          metadata: {
            subscriptionId: subscription?._id ? String(subscription._id) : '',
            studentId: String(studentId),
            stage,
            remainingSessions: remaining,
          },
        },
        priority: stage === 'low_balance' ? 'medium' : 'high',
      });
      if (Array.isArray(guardianResults) && guardianResults.length > 0) {
        delivery.guardianInApp.sent = true;
        delivery.channelsSent.push('guardian_app');
      }
    } catch {
      // Non-blocking
    }

    if (stage === 'churn_48h') {
      await notifyUser(studentId, {
        type: 'system',
        title,
        message,
        data: {
          actionUrl: '/student/dashboard?tab=sessions',
          metadata: {
            subscriptionId: subscription?._id ? String(subscription._id) : '',
            stage,
          },
        },
        priority: 'high',
      }).catch(() => {});
    }
  }

  if (sendNow) {
    if (contacts.primaryPhone) {
      delivery.whatsapp.attempted = true;
      try {
        const waRes = await sendRawWhatsAppMessage(contacts.primaryPhone, content.whatsappMessage);
        delivery.whatsapp.sent = Boolean(waRes?.success);
        delivery.whatsapp.provider = waRes?.provider || 'unknown';
        delivery.whatsapp.reason = waRes?.reason || '';
        if (delivery.whatsapp.sent) delivery.channelsSent.push('whatsapp');
      } catch (err) {
        delivery.whatsapp.sent = false;
        delivery.whatsapp.provider = 'error';
        delivery.whatsapp.reason = err?.message || 'WhatsApp failed';
      }
    }

    if (contacts.allEmails.length > 0) {
      delivery.email.attempted = true;
      let anyEmailSent = false;
      for (const recipientEmail of contacts.allEmails) {
        try {
          const mailRes = await sendEmail({
            to: recipientEmail,
            subject: content.emailSubject,
            text: content.emailText,
            html: content.emailHtml,
          });
          if (mailRes?.sent) {
            anyEmailSent = true;
            delivery.email.provider = mailRes.provider || 'smtp';
          }
        } catch (err) {
          delivery.email.reason = err?.message || 'Email send failed';
        }
      }
      delivery.email.sent = anyEmailSent;
      if (anyEmailSent) delivery.channelsSent.push('email');
    }
  }

  delivery.anyDelivered = delivery.channelsSent.length > 0;

  return {
    renewalUrl: content.renewalUrl,
    whatsappMessage: content.whatsappMessage,
    whatsappLink: content.whatsappLink,
    contacts,
    delivery,
  };
}

async function buildRenewalRescueQueue({ section = 'all', stage = 'all', limit = 100 } = {}) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));
  if (!canQueryModel(StudentSubscription, 'find')) {
    return {
      items: [],
      summary: {
        totalAtRisk: 0,
        completedUnrenewed: 0,
        lowBalance: 0,
        atRiskRevenueEgp: 0,
        atRiskRevenueUsd: 0,
      },
    };
  }

  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const filter = {
    $or: [
      { status: 'active', sessionsRemaining: { $lte: 2 } },
      { status: 'completed', completedAt: { $gte: thirtyDaysAgo } },
      { status: 'completed', completedAt: null, updatedAt: { $gte: thirtyDaysAgo } },
    ],
  };
  if (section === 'men_children' || section === 'ladies') {
    filter.section = section;
  }

  const candidates = await StudentSubscription.find(filter)
    .populate('student', 'name email phone whatsappPhone isManagedChild age')
    .populate({
      path: 'preferredTeacher',
      select: 'personalInfo.fullName user',
      populate: { path: 'user', select: 'name' },
    })
    .populate('circle', 'name code status')
    .sort({ status: -1, completedAt: -1, sessionsRemaining: 1, updatedAt: -1 })
    .limit(safeLimit * 2)
    .lean();

  if (!candidates.length) {
    return {
      items: [],
      summary: {
        totalAtRisk: 0,
        completedUnrenewed: 0,
        lowBalance: 0,
        atRiskRevenueEgp: 0,
        atRiskRevenueUsd: 0,
      },
    };
  }

  const candidateIds = candidates.map((c) => c._id);
  const studentIds = [...new Set(candidates.map((c) => c.student?._id || c.student).filter(Boolean))];

  const [existingRenewals, newerActiveSubs, guardianDocs] = await Promise.all([
    StudentSubscription.distinct('renewalOf', {
      renewalOf: { $in: candidateIds },
      status: { $in: OPEN_RENEWAL_STATUSES },
    }).catch(() => []),
    StudentSubscription.find({
      student: { $in: studentIds },
      status: { $in: ['active', 'placed', 'awaiting_placement', 'renewal_queued', 'payment_review'] },
    }).select('_id student status createdAt').lean().catch(() => []),
    canQueryModel(Guardian, 'find')
      ? Guardian.find({
          isActive: { $ne: false },
          'children.student': { $in: studentIds },
        })
          .populate('user', 'name email phone whatsappPhone isActive')
          .select('user children.student notificationPreferences.sms.phoneNumber')
          .lean()
          .catch(() => [])
      : [],
  ]);

  const renewedSet = new Set((existingRenewals || []).map(String));
  const activeSubsByStudent = new Map();
  for (const sub of newerActiveSubs || []) {
    const sid = String(sub.student);
    if (!activeSubsByStudent.has(sid)) activeSubsByStudent.set(sid, []);
    activeSubsByStudent.get(sid).push(sub);
  }

  const guardianByStudent = new Map();
  for (const gDoc of guardianDocs || []) {
    if (!gDoc?.user || gDoc.user.isActive === false) continue;
    for (const ch of gDoc.children || []) {
      const sid = String(ch.student || '');
      if (sid && !guardianByStudent.has(sid)) {
        guardianByStudent.set(sid, {
          name: gDoc.user.name || '',
          phone: gDoc.user.whatsappPhone || gDoc.user.phone || gDoc.notificationPreferences?.sms?.phoneNumber || '',
          email: gDoc.user.email && !isSyntheticAccountEmail(gDoc.user.email) ? gDoc.user.email : '',
        });
      }
    }
  }

  const nowMs = Date.now();
  const items = [];
  let completedUnrenewed = 0;
  let lowBalance = 0;
  let atRiskRevenueEgpMinor = 0;
  let atRiskRevenueUsdMinor = 0;

  for (const sub of candidates) {
    if (renewedSet.has(String(sub._id))) continue;
    const sid = String(sub.student?._id || sub.student || '');

    // If completed, skip if the student already started a different active/queued subscription
    if (sub.status === 'completed') {
      const otherActive = (activeSubsByStudent.get(sid) || []).some((other) => String(other._id) !== String(sub._id));
      if (otherActive) continue;
    }

    const itemStage = sub.status === 'completed' ? 'completed_unrenewed' : 'low_balance';
    if (stage !== 'all' && stage !== itemStage) continue;

    const guardian = guardianByStudent.get(sid) || null;
    const studentPhone = String(sub.student?.whatsappPhone || sub.student?.phone || '').trim();
    const primaryPhone = guardian?.phone || studentPhone;
    const teacherName = formatTeacherName(sub);
    const completedRef = sub.completedAt || sub.updatedAt;
    const hoursSinceCompleted = sub.status === 'completed' && completedRef
      ? Math.max(0, Math.round((nowMs - new Date(completedRef).getTime()) / 3600000))
      : 0;

    const alertStage = sub.status === 'completed'
      ? (hoursSinceCompleted >= 44 ? 'churn_48h' : 'completed')
      : 'low_balance';

    const content = buildRenewalAlertContent({
      subscription: sub,
      studentName: sub.student?.name || 'الطالب',
      guardianName: guardian?.name || '',
      hasGuardian: Boolean(guardian),
      teacherName,
      stage: alertStage,
      phone: primaryPhone,
    });

    if (itemStage === 'completed_unrenewed') completedUnrenewed += 1;
    else lowBalance += 1;

    if (sub.currency === 'USD') atRiskRevenueUsdMinor += Number(sub.totalAmountMinor || 0);
    else atRiskRevenueEgpMinor += Number(sub.totalAmountMinor || 0);

    items.push({
      _id: String(sub._id),
      stage: itemStage,
      alertStage,
      planKey: sub.planKey,
      planNameAr: formatPlanNameAr(sub),
      section: sub.section,
      status: sub.status,
      sessionCount: sub.sessionCount,
      sessionsUsed: sub.sessionsUsed || 0,
      sessionsRemaining: sub.sessionsRemaining || 0,
      currency: sub.currency || 'EGP',
      totalAmountMinor: Number(sub.totalAmountMinor || 0),
      completedAt: sub.completedAt || null,
      hoursSinceCompleted,
      canAutoRenew: canAutoRenewSubscription(sub),
      student: sub.student
        ? {
            _id: String(sub.student._id),
            name: sub.student.name || '',
            phone: studentPhone,
            email: sub.student.email && !isSyntheticAccountEmail(sub.student.email) ? sub.student.email : '',
          }
        : null,
      guardian,
      primaryPhone,
      teacherName,
      circle: sub.circle ? { _id: String(sub.circle._id), name: sub.circle.name, code: sub.circle.code } : null,
      renewalReminders: sub.renewalReminders || {},
      whatsappLink: content.whatsappLink,
      whatsappMessage: content.whatsappMessage,
    });

    if (items.length >= safeLimit) break;
  }

  return {
    items,
    summary: {
      totalAtRisk: items.length,
      completedUnrenewed,
      lowBalance,
      atRiskRevenueEgp: Math.round(atRiskRevenueEgpMinor / 100),
      atRiskRevenueUsd: Math.round(atRiskRevenueUsdMinor / 100),
    },
  };
}

module.exports = {
  PRIVATE_PLAN_KEYS,
  isPrivatePlan,
  canAutoRenewSubscription,
  resolveRenewalContacts,
  buildRenewalAlertContent,
  dispatchSubscriptionRenewalAlert,
  buildRenewalRescueQueue,
};
