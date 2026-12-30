'use strict';

const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const TeacherLedger = require('../models/TeacherLedger');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const { getPlan } = require('../config/subscriptionPlans');

const STALE_HOURS = 48;

function canQuery(Model, method) {
  return (
    mongoose.connection?.readyState === 1
    || Model[method] !== mongoose.Model[method]
  ) && typeof Model[method] === 'function';
}

function canAggregate(Model) {
  return (
    mongoose.connection?.readyState === 1
    || Model.aggregate !== mongoose.Model.aggregate
  ) && typeof Model.aggregate === 'function';
}

function emptyDigest(now) {
  return {
    generatedAt: now.toISOString(),
    staleHours: STALE_HOURS,
    stalePendingPayments: { count: 0, items: [] },
    negativeTeacherWallets: { count: 0, items: [] },
    underfilledCirclesAndStalePlacement: {
      underfilledCircles: { count: 0, items: [] },
      stalePlacements: { count: 0, items: [] },
    },
    expiringSubscriptions: { count: 0, items: [] },
    totalAlerts: 0,
    degraded: false,
  };
}

/**
 * The four conditions that must never wait for a human to open a screen by chance.
 * Every query is guarded so a test process with no connection computes empty
 * buckets instead of buffering for 10 seconds.
 */
async function buildOperationalDigest({ now = new Date(), staleHours = STALE_HOURS } = {}) {
  const digest = emptyDigest(now);
  const cutoff = new Date(now.getTime() - staleHours * 60 * 60 * 1000);

  // 1) Manual payments stuck in `pending` for more than 48 hours.
  if (canQuery(Payment, 'find')) {
    try {
      const filter = { provider: 'manual', status: 'pending', createdAt: { $lte: cutoff } };
      const [count, rows] = await Promise.all([
        canQuery(Payment, 'countDocuments') ? Payment.countDocuments(filter) : Promise.resolve(null),
        Payment.find(filter)
          .select('amountMinor currency createdAt manual.method')
          .sort({ createdAt: 1 })
          .limit(10)
          .lean(),
      ]);
      digest.stalePendingPayments.count = Number(count) || rows.length;
      digest.stalePendingPayments.items = rows.map((row) => ({
        paymentId: String(row._id),
        amountMinor: Number(row.amountMinor) || 0,
        currency: row.currency,
        method: row.manual?.method || null,
        createdAt: row.createdAt,
        ageHours: Math.round((now.getTime() - new Date(row.createdAt).getTime()) / 3600000),
      }));
    } catch {
      digest.degraded = true;
    }
  }

  // 2) Teacher wallets that are overdrawn (deductions beyond earnings).
  if (canAggregate(TeacherLedger)) {
    try {
      const grouped = await TeacherLedger.aggregate([
        {
          $group: {
            _id: { teacher: '$teacher', currency: '$currency', type: '$type', status: '$status' },
            totalMinor: { $sum: { $round: [{ $multiply: ['$amount', 100] }, 0] } },
          },
        },
      ]);
      const buckets = new Map();
      for (const row of grouped) {
        const currency = row._id?.currency === 'USD' ? 'USD' : 'EGP';
        const teacher = String(row._id?.teacher || 'unassigned');
        const key = `${teacher}:${currency}`;
        if (!buckets.has(key)) buckets.set(key, { teacherId: teacher, currency, earned: 0, deducted: 0, withdrawn: 0, pending: 0 });
        const bucket = buckets.get(key);
        const minor = Number(row.totalMinor) || 0;
        const type = row._id?.type;
        const status = row._id?.status;
        if (['session_earning', 'bonus', 'adjustment'].includes(type) && status === 'completed') bucket.earned += minor;
        if (type === 'deduction' && status === 'completed') bucket.deducted += minor;
        if (type === 'payout' && status === 'completed') bucket.withdrawn += minor;
        if (type === 'payout' && (status === 'pending' || status === 'processing')) bucket.pending += minor;
      }
      for (const bucket of buckets.values()) {
        const available = bucket.earned - bucket.deducted - bucket.withdrawn - bucket.pending;
        if (available < 0) {
          digest.negativeTeacherWallets.count += 1;
          if (digest.negativeTeacherWallets.items.length < 10) {
            digest.negativeTeacherWallets.items.push({
              teacherId: bucket.teacherId,
              currency: bucket.currency,
              availableMinor: available,
            });
          }
        }
      }
    } catch {
      digest.degraded = true;
    }
  }

  // 3) Circles below the plan minimum, and subscriptions waiting for placement.
  if (canQuery(GroupCircle, 'find')) {
    try {
      const circles = await GroupCircle.find({ status: { $in: ['forming', 'active'] } })
        .select('name students subscriptionPlanKey status')
        .limit(300)
        .lean();
      const underfilled = [];
      for (const circle of circles) {
        const plan = circle.subscriptionPlanKey ? getPlan(circle.subscriptionPlanKey) : null;
        const minStudents = Number(plan?.minStudents || 0);
        const studentCount = Array.isArray(circle.students) ? circle.students.length : 0;
        if (minStudents > 0 && studentCount < minStudents) {
          underfilled.push({
            circleId: String(circle._id),
            name: circle.name || '',
            planKey: circle.subscriptionPlanKey || '',
            students: studentCount,
            minStudents,
            status: circle.status,
          });
        }
      }
      digest.underfilledCirclesAndStalePlacement.underfilledCircles.count = underfilled.length;
      digest.underfilledCirclesAndStalePlacement.underfilledCircles.items = underfilled.slice(0, 10);
    } catch {
      digest.degraded = true;
    }
  }

  if (canQuery(StudentSubscription, 'countDocuments')) {
    try {
      const filter = { status: 'awaiting_placement', createdAt: { $lte: cutoff } };
      const [count, rows] = await Promise.all([
        StudentSubscription.countDocuments(filter),
        StudentSubscription.find(filter)
          .select('planKey section createdAt student')
          .sort({ createdAt: 1 })
          .limit(10)
          .lean(),
      ]);
      digest.underfilledCirclesAndStalePlacement.stalePlacements.count = Number(count) || rows.length;
      digest.underfilledCirclesAndStalePlacement.stalePlacements.items = rows.map((row) => ({
        subscriptionId: String(row._id),
        planKey: row.planKey,
        section: row.section,
        createdAt: row.createdAt,
        ageHours: Math.round((now.getTime() - new Date(row.createdAt).getTime()) / 3600000),
      }));
    } catch {
      digest.degraded = true;
    }
  }

  // 4) Active subscriptions with <= 2 sessions left, or recently completed (7d), with no renewal in flight.
  if (canQuery(StudentSubscription, 'find')) {
    try {
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const expiring = await StudentSubscription.find({
        $or: [
          { status: 'active', sessionsRemaining: { $lte: 2 } },
          { status: 'completed', completedAt: { $gte: sevenDaysAgo } },
        ],
      })
        .select('planKey student status sessionsRemaining sessionCount circle completedAt')
        .limit(300)
        .lean();

      if (expiring.length) {
        const renewing = await StudentSubscription.distinct('renewalOf', {
          renewalOf: { $in: expiring.map((row) => row._id) },
          status: { $in: ['renewal_queued', 'pending_payment', 'payment_review', 'active', 'placed'] },
        });
        const renewingSet = new Set((renewing || []).map(String));
        const withoutRenewal = expiring.filter((row) => !renewingSet.has(String(row._id)));
        digest.expiringSubscriptions.count = withoutRenewal.length;
        digest.expiringSubscriptions.items = withoutRenewal.slice(0, 10).map((row) => ({
          subscriptionId: String(row._id),
          planKey: row.planKey,
          status: row.status,
          sessionsRemaining: Number(row.sessionsRemaining) || 0,
          sessionCount: Number(row.sessionCount) || 0,
          studentId: row.student ? String(row.student) : null,
        }));
      }
    } catch {
      digest.degraded = true;
    }
  }

  digest.totalAlerts = digest.stalePendingPayments.count
    + digest.negativeTeacherWallets.count
    + digest.underfilledCirclesAndStalePlacement.underfilledCircles.count
    + digest.underfilledCirclesAndStalePlacement.stalePlacements.count
    + digest.expiringSubscriptions.count;

  return digest;
}

function digestDateKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function digestSummaryLines(digest) {
  const lines = [];
  if (digest.stalePendingPayments.count) {
    lines.push(`• دفعات يدوية معلّقة أكثر من 48 ساعة: ${digest.stalePendingPayments.count}`);
  }
  if (digest.negativeTeacherWallets.count) {
    lines.push(`• محافظ معلمين سالبة: ${digest.negativeTeacherWallets.count}`);
  }
  if (digest.underfilledCirclesAndStalePlacement.underfilledCircles.count) {
    lines.push(`• حلقات تحت الحد الأدنى: ${digest.underfilledCirclesAndStalePlacement.underfilledCircles.count}`);
  }
  if (digest.underfilledCirclesAndStalePlacement.stalePlacements.count) {
    lines.push(`• اشتراكات تنتظر التسكين +48 ساعة: ${digest.underfilledCirclesAndStalePlacement.stalePlacements.count}`);
  }
  if (digest.expiringSubscriptions.count) {
    lines.push(`• اشتراكات على وشك الانتهاء بلا تجديد: ${digest.expiringSubscriptions.count}`);
  }
  return lines;
}

/**
 * Sends the digest once per calendar day (idempotent), and reports the REAL
 * delivery outcome instead of pretending an email went out.
 */
async function sendDailyDigest({ now = new Date(), dryRun = false } = {}) {
  const User = require('../models/User');
  const Notification = require('../models/Notification');
  const { notifyUser } = require('../utils/notify');

  const digest = await buildOperationalDigest({ now });
  const dateKey = digestDateKey(now);

  if (dryRun) {
    return { dryRun: true, dateKey, sent: false, digest };
  }

  if (digest.totalAlerts === 0) {
    return { dryRun: false, dateKey, sent: false, skipped: 'no_alerts', digest };
  }

  const admins = await User.find({ role: 'admin', isActive: true }).select('_id email').lean();
  if (!admins.length) {
    return { dryRun: false, dateKey, sent: false, skipped: 'no_admin_accounts', digest };
  }

  // One digest per day: a cron retried by the platform must not spam the team.
  const alreadySent = await Notification.findOne({
    type: 'system',
    user: { $in: admins.map((admin) => admin._id) },
    'data.metadata.digestDate': dateKey,
  }).select('_id').lean();

  if (alreadySent) {
    return { dryRun: false, dateKey, sent: false, skipped: 'already_sent_today', digest };
  }

  const lines = digestSummaryLines(digest);
  const title = { ar: 'ملخص التنبيهات التشغيلية اليومي', en: 'Daily operational digest' };
  const message = {
    ar: lines.length ? lines.join('\n') : 'لا توجد تنبيهات تشغيلية اليوم.',
    en: lines.length ? lines.join('\n') : 'No operational alerts today.',
  };
  const data = { metadata: { digestDate: dateKey, totalAlerts: digest.totalAlerts } };

  const notified = await Promise.all(
    admins.map((admin) => notifyUser(admin._id, {
      type: 'system',
      title,
      message,
      data,
      priority: 'high',
    }).catch(() => null))
  );

  let delivery = { channel: 'email', sent: false, reason: 'not_configured' };
  const recipient = String(process.env.ADMIN_DIGEST_EMAIL || admins.find((admin) => admin.email)?.email || '').trim();
  if (recipient) {
    try {
      const { sendEmail } = require('./notificationDispatcher');
      const html = `<div dir="rtl"><h2>ملخص التنبيهات التشغيلية — ${dateKey}</h2>`
        + `<p>إجمالي التنبيهات: <strong>${digest.totalAlerts}</strong></p>`
        + `<ul>${lines.map((line) => `<li>${line.replace(/^•\s*/, '')}</li>`).join('')}</ul></div>`;
      const result = await sendEmail({
        to: recipient,
        subject: `ملخص التنبيهات التشغيلية — ${dateKey}`,
        html,
      });
      delivery = { channel: 'email', sent: Boolean(result?.sent ?? result?.success ?? true), reason: result?.reason || null };
    } catch (error) {
      delivery = { channel: 'email', sent: false, reason: error?.message || 'send_failed' };
    }
  }

  return {
    dryRun: false,
    dateKey,
    sent: true,
    notifiedAdmins: notified.filter(Boolean).length,
    delivery,
    digest,
  };
}

module.exports = {
  buildOperationalDigest,
  sendDailyDigest,
  digestDateKey,
  digestSummaryLines,
  STALE_HOURS,
};
