/**
 * Post-Trial Lifecycle Delivery Service — Wahy Wa Namaa Academy
 * Handles idempotent automatic delivery of the teacher's post-trial assessment
 * report and direct subscription link via WhatsApp, Email (if non-synthetic),
 * and in-app notification (if linked to a user account).
 */

const mongoose = require('mongoose');
const TrialRequest = require('../models/TrialRequest');
const { sendTrialAssessmentReadyMessage, resolveSiteUrl } = require('./whatsapp');
const { sendEmail } = require('./notificationDispatcher');
const { notifyUser } = require('../utils/notify');
const { isSyntheticAccountEmail } = require('../utils/phone');
const { signTrialCompletionToken } = require('../utils/trialBooking');

function buildSignedTrialUrl(trialId, locale = 'ar') {
  const safeLocale = ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'].includes(locale) ? locale : 'ar';
  const token = signTrialCompletionToken(trialId);
  return `${resolveSiteUrl()}/${safeLocale}/trial-track/${encodeURIComponent(String(trialId))}?t=${encodeURIComponent(token)}`;
}

function escapeHtml(value = '') {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildAssessmentReadyEmailHtml({ trial, reportUrl, closingOffer }) {
  const studentName = escapeHtml(trial?.studentName || 'الطالب');
  const milestone = escapeHtml(trial?.assessment?.nextMilestone || '');
  const notes = escapeHtml(trial?.assessment?.notes || '');
  const planName = escapeHtml(closingOffer?.recommendedPlan?.name?.ar || '');
  return `
    <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#faf7f0;border:1px solid #d9d1bf;border-radius:16px;color:#0e2a20;">
      <h2 style="margin:0 0 12px;color:#041e16;">تقرير تقييم الحصة التجريبية جاهز — ${studentName}</h2>
      <p style="line-height:1.8;font-size:15px;margin:0 0 14px;">
        السلام عليكم ورحمة الله وبركاته،<br>
        تم اعتماد تقرير تقييم الحصة التجريبية وخطة الانطلاق القرآنية المقترحة لكم.
      </p>
      ${milestone ? `<p style="margin:0 0 10px;font-size:14px;"><strong>هدف الشهر الأول:</strong> ${milestone}</p>` : ''}
      ${planName ? `<p style="margin:0 0 10px;font-size:14px;"><strong>الباقة المقترحة:</strong> ${planName}</p>` : ''}
      ${notes ? `<p style="margin:0 0 16px;font-size:14px;color:#354a42;"><strong>ملاحظة المعلّم:</strong> ${notes}</p>` : ''}
      <p style="margin:0 0 20px;">
        <a href="${escapeHtml(reportUrl)}" style="display:inline-block;padding:12px 22px;background:#0a5c44;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;">
          فتح التقرير الكامل وإتمام الاشتراك
        </a>
      </p>
      <p style="font-size:12px;color:#5c6b64;margin:0;">أكاديمية وَحْيٌ وَنَمَاء — وَحْيٌ يُتلى وأثرٌ ينمو</p>
    </div>
  `;
}

/**
 * Automatically delivers the post-trial assessment report + direct checkout link
 * once per trial (guarded atomically by `reminders.assessmentDeliveredAt`).
 * Never throws so teacher assessment saves cannot be blocked by external gateways.
 */
async function deliverTrialAssessmentReady(trial, { reportUrl = '', closingOffer = null, force = false } = {}) {
  const result = {
    attempted: false,
    skippedAlreadyDelivered: false,
    whatsappSent: false,
    emailSent: false,
    inAppSent: false,
  };
  if (!trial?._id) return result;

  const canQueryDb =
    mongoose.connection.readyState === 1
    || TrialRequest.findOneAndUpdate !== mongoose.Model.findOneAndUpdate;

  // Idempotent guard: only auto-deliver once unless explicitly forced.
  if (!force) {
    if (trial.reminders?.assessmentDeliveredAt) {
      result.skippedAlreadyDelivered = true;
      return result;
    }
    if (canQueryDb && typeof TrialRequest.findOneAndUpdate === 'function') {
      try {
        const claimed = await TrialRequest.findOneAndUpdate(
          {
            _id: trial._id,
            $or: [
              { 'reminders.assessmentDeliveredAt': { $exists: false } },
              { 'reminders.assessmentDeliveredAt': null },
            ],
          },
          { $set: { 'reminders.assessmentDeliveredAt': new Date() } },
          { returnDocument: 'after' }
        );
        if (!claimed) {
          result.skippedAlreadyDelivered = true;
          return result;
        }
      } catch (err) {
        console.warn('[trialLifecycle] atomic delivery guard warning:', err?.message || err);
      }
    }
  }

  result.attempted = true;
  const resolvedUrl = reportUrl || buildSignedTrialUrl(trial._id);
  const phone = String(trial.whatsappPhone || trial.phone || '').trim();
  const email = String(trial.email || '').trim().toLowerCase();

  // 1. WhatsApp delivery
  if (phone) {
    try {
      const wa = await sendTrialAssessmentReadyMessage(trial, {
        reportUrl: resolvedUrl,
        closingOffer,
        phone,
      });
      result.whatsappSent = Boolean(wa?.success === true);
    } catch (err) {
      console.warn('[trialLifecycle] WhatsApp assessment delivery failed:', err?.message || err);
    }
  }

  // 2. Email delivery (real, non-synthetic addresses only)
  if (email && !isSyntheticAccountEmail(email)) {
    try {
      const emailRes = await sendEmail({
        to: email,
        subject: `تقرير تقييم الحصة التجريبية جاهز — ${trial.studentName || 'أكاديمية وَحْيٌ وَنَمَاء'}`,
        text: `السلام عليكم ورحمة الله وبركاته،\n\nتقرير تقييم الحصة التجريبية وخطة الانطلاق المقترحة جاهزان الآن.\nافتح التقرير وأكمل الاشتراك مباشرة:\n${resolvedUrl}\n\nأكاديمية وَحْيٌ وَنَمَاء`,
        html: buildAssessmentReadyEmailHtml({ trial, reportUrl: resolvedUrl, closingOffer }),
      });
      result.emailSent = Boolean(emailRes?.sent === true || emailRes?.success === true);
    } catch (err) {
      console.warn('[trialLifecycle] Email assessment delivery failed:', err?.message || err);
    }
  }

  // 3. In-app notification when linked to a registered account
  if (trial.studentUser) {
    try {
      await notifyUser(trial.studentUser, {
        type: 'trial_assessment_ready',
        title: {
          ar: 'تقرير تقييم حصتك التجريبية جاهز 🌟',
          en: 'Your Trial Assessment Report is Ready 🌟',
        },
        message: {
          ar: 'اطّلع على تقييم المعلّم والباقة المقترحة وأكمل اشتراكك في دقيقة واحدة.',
          en: 'Review your tutor evaluation and recommended plan to start your journey.',
        },
        data: {
          trialId: String(trial._id),
          reportUrl: resolvedUrl,
          actionUrl: `/trial-track/${encodeURIComponent(String(trial._id))}?t=${encodeURIComponent(signTrialCompletionToken(trial._id))}`,
        },
      });
      result.inAppSent = true;
    } catch (err) {
      console.warn('[trialLifecycle] in-app notification failed:', err?.message || err);
    }
  }

  // If neither WhatsApp nor Email delivered (e.g. transient outage), clear the stamp
  // so an admin/retry can re-trigger without silent loss.
  if (
    !result.whatsappSent
    && !result.emailSent
    && canQueryDb
    && typeof TrialRequest.updateOne === 'function'
  ) {
    await TrialRequest.updateOne(
      { _id: trial._id },
      { $unset: { 'reminders.assessmentDeliveredAt': 1 } }
    ).catch(() => {});
  }

  return result;
}

module.exports = {
  buildSignedTrialUrl,
  deliverTrialAssessmentReady,
};
