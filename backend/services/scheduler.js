/**
 * Automated Session Reminder Scheduler — Wahy Wa Namaa Academy
 * Dispatches:
 * 1. 24-hour advance reminders (jitter-safe 23h to 25h window)
 * 2. 30-minute direct access reminders (jitter-safe 20m to 40m window)
 * Supports both 1-on-1 sessions and group_circle sessions, and only stamps
 * reminder flags when external delivery succeeds.
 */

const mongoose = require('mongoose');
const Session = require('../models/Session');
const TrialRequest = require('../models/TrialRequest');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const StudentSubscription = require('../models/StudentSubscription');
const {
  send24HourReminder,
  send30MinuteReminder,
  sendTrial24HourReminder,
  sendTrial30MinuteReminder,
  sendTrialClosingFollowUp24h,
  resolveAbsoluteRoomUrl,
} = require('./whatsapp');
const { sendEmail } = require('./notificationDispatcher');
const { isSyntheticAccountEmail } = require('../utils/phone');
const { buildSignedTrialUrl } = require('./trialLifecycle');
const { dispatchSubscriptionRenewalAlert } = require('./subscriptionRenewal');

/**
 * Helper to resolve the best recipient phone number for a student
 * Priority: Guardian phone -> User whatsappPhone -> User phone
 */
async function resolveGuardianOrStudentPhone(studentUser) {
  if (!studentUser) return null;

  // 1. Check active Guardian collection with receiveNotifications enabled
  const guardianQuery = {
    isActive: { $ne: false },
    children: {
      $elemMatch: {
        student: studentUser._id,
        'permissions.receiveNotifications': { $ne: false },
      },
    },
  };
  if (studentUser.guardian) {
    const preferredGuardianDoc = await Guardian.findOne({
      ...guardianQuery,
      user: studentUser.guardian,
    }).populate('user', 'phone whatsappPhone isActive');
    if (preferredGuardianDoc?.user && preferredGuardianDoc.user.isActive !== false) {
      const phone = preferredGuardianDoc.user.whatsappPhone
        || preferredGuardianDoc.user.phone
        || preferredGuardianDoc.notificationPreferences?.sms?.phoneNumber;
      if (phone) return phone;
    }
  }

  const guardianDoc = await Guardian.findOne(guardianQuery)
    .populate('user', 'phone whatsappPhone isActive');
  if (guardianDoc?.user && guardianDoc.user.isActive !== false) {
    const phone = guardianDoc.user.whatsappPhone
      || guardianDoc.user.phone
      || guardianDoc.notificationPreferences?.sms?.phoneNumber;
    if (phone) return phone;
  }

  // 2. Fallback to student's own phone / whatsappPhone
  return studentUser.whatsappPhone || studentUser.phone || null;
}

/**
 * Resolve all active student users participating in a session (1-on-1 or group_circle),
 * excluding students who already excused or were marked absent.
 */
async function resolveSessionStudents(session) {
  if (!session) return [];

  const skippedIds = new Set();
  const candidateIds = new Set();
  const populatedById = new Map();

  if (Array.isArray(session.attendance)) {
    for (const entry of session.attendance) {
      if (!entry?.student) continue;
      const rawId = typeof entry.student === 'object' && entry.student._id
        ? String(entry.student._id)
        : String(entry.student);
      if (entry.status === 'excused' || entry.status === 'absent') {
        skippedIds.add(rawId);
      } else {
        candidateIds.add(rawId);
        if (typeof entry.student === 'object' && entry.student._id && entry.student.name) {
          populatedById.set(rawId, entry.student);
        }
      }
    }
  }

  if (session.student) {
    const sid = typeof session.student === 'object' && session.student._id
      ? String(session.student._id)
      : String(session.student);
    if (!skippedIds.has(sid)) {
      candidateIds.add(sid);
      if (typeof session.student === 'object' && session.student._id) {
        populatedById.set(sid, session.student);
      }
    }
  }

  // Group-circle reminders (which carry the room link) go only to the
  // authoritative paid roster in `session.attendance`; circle membership alone
  // (paused / zero-credit / later-placed students) is not a seat in this lesson.

  const missingIds = Array.from(candidateIds).filter((id) => !populatedById.has(id));
  if (missingIds.length > 0) {
    const users = await User.find({ _id: { $in: missingIds } })
      .select('_id name phone whatsappPhone guardian')
      .lean();
    for (const user of users) {
      populatedById.set(String(user._id), user);
    }
  }

  return Array.from(candidateIds)
    .map((id) => populatedById.get(id))
    .filter(Boolean);
}

/**
 * Check and process 24-hour reminders (23 to 25 hours ahead for cron jitter safety)
 */
async function process24HourReminders() {
  let sentSessions = 0;
  try {
    const now = new Date();
    const minTime = new Date(now.getTime() + 23 * 60 * 60 * 1000);
    const maxTime = new Date(now.getTime() + 25 * 60 * 60 * 1000);

    const sessions = await Session.find({
      status: 'accepted',
      scheduledAt: { $gte: minTime, $lte: maxTime },
      $or: [
        { 'reminders.dayBeforeSent': false },
        { 'reminders.dayBeforeSent': { $exists: false } },
      ],
    }).populate('student', 'name phone whatsappPhone guardian');

    if (sessions.length > 0) {
      console.log(`⏰ [Scheduler] Found ${sessions.length} sessions for 24h reminder`);
    }

    for (const session of sessions) {
      try {
        if (mongoose.connection.readyState === 1 && typeof Session.findOneAndUpdate === 'function') {
          const claimNow = new Date();
          const claimed = await Session.findOneAndUpdate(
            {
              _id: session._id,
              $and: [
                {
                  $or: [
                    { 'reminders.dayBeforeSent': false },
                    { 'reminders.dayBeforeSent': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'reminders.dayBeforeClaimUntil': { $exists: false } },
                    { 'reminders.dayBeforeClaimUntil': { $lte: claimNow } },
                  ],
                },
              ],
            },
            { $set: { 'reminders.dayBeforeClaimUntil': new Date(claimNow.getTime() + 4 * 60 * 1000) } },
            { returnDocument: 'after' }
          );
          if (!claimed) continue;
        }
        const students = await resolveSessionStudents(session);
        if (students.length === 0) continue;

        const alreadySentIds = new Set(
          (session.reminders?.dayBeforeRecipients || []).map((id) => String(id))
        );

        let eligibleCount = 0;
        let deliveredCount = 0;
        const newlyDeliveredIds = [];

        for (const studentUser of students) {
          const studentId = String(studentUser._id);
          if (alreadySentIds.has(studentId)) {
            eligibleCount += 1;
            deliveredCount += 1;
            continue;
          }

          const recipientPhone = await resolveGuardianOrStudentPhone(studentUser);
          if (!recipientPhone) {
            console.warn(`⚠️ [Scheduler] No contact phone found for student ${studentUser.name} (${studentId})`);
            continue;
          }

          eligibleCount += 1;
          const delivery = await send24HourReminder(session, studentUser, recipientPhone);
          if (delivery?.success === true) {
            deliveredCount += 1;
            newlyDeliveredIds.push(studentUser._id);
            console.log(`✅ [Scheduler] 24h reminder sent for session ${session._id} to ${recipientPhone}`);
          } else {
            console.warn(`⚠️ [Scheduler] 24h reminder delivery failed for session ${session._id} (${studentId}): ${delivery?.reason || 'unknown'}`);
          }
        }

        if (newlyDeliveredIds.length > 0 || (eligibleCount > 0 && deliveredCount === eligibleCount)) {
          const allDelivered = eligibleCount > 0 && deliveredCount === eligibleCount;
          const updateDoc = {};
          if (newlyDeliveredIds.length > 0) {
            updateDoc.$addToSet = { 'reminders.dayBeforeRecipients': { $each: newlyDeliveredIds } };
          }
          if (allDelivered) {
            updateDoc.$set = {
              'reminders.dayBeforeSent': true,
              'reminders.dayBeforeSentAt': new Date(),
            };
            sentSessions += 1;
          }
          if (Object.keys(updateDoc).length > 0) {
            await Session.updateOne({ _id: session._id }, updateDoc);
          }
        }
      } catch (err) {
        console.error(`❌ [Scheduler] Failed to send 24h reminder for session ${session._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [Scheduler] Error processing 24-hour reminders:', err.message);
  }
  return sentSessions;
}

/**
 * Check and process 30-minute reminders (20 to 40 minutes ahead for cron jitter safety)
 */
async function process30MinuteReminders() {
  let sentSessions = 0;
  try {
    const now = new Date();
    const minTime = new Date(now.getTime() + 20 * 60 * 1000);
    const maxTime = new Date(now.getTime() + 40 * 60 * 1000);

    const sessions = await Session.find({
      status: 'accepted',
      scheduledAt: { $gte: minTime, $lte: maxTime },
      $or: [
        { 'reminders.halfHourSent': false },
        { 'reminders.halfHourSent': { $exists: false } },
      ],
    }).populate('student', 'name phone whatsappPhone guardian');

    if (sessions.length > 0) {
      console.log(`⏰ [Scheduler] Found ${sessions.length} sessions for 30m reminder`);
    }

    for (const session of sessions) {
      try {
        if (mongoose.connection.readyState === 1 && typeof Session.findOneAndUpdate === 'function') {
          const claimNow = new Date();
          const claimed = await Session.findOneAndUpdate(
            {
              _id: session._id,
              $and: [
                {
                  $or: [
                    { 'reminders.halfHourSent': false },
                    { 'reminders.halfHourSent': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'reminders.halfHourClaimUntil': { $exists: false } },
                    { 'reminders.halfHourClaimUntil': { $lte: claimNow } },
                  ],
                },
              ],
            },
            { $set: { 'reminders.halfHourClaimUntil': new Date(claimNow.getTime() + 4 * 60 * 1000) } },
            { returnDocument: 'after' }
          );
          if (!claimed) continue;
        }
        const students = await resolveSessionStudents(session);
        if (students.length === 0) continue;

        const alreadySentIds = new Set(
          (session.reminders?.halfHourRecipients || []).map((id) => String(id))
        );
        const roomUrl = resolveAbsoluteRoomUrl(session);

        let eligibleCount = 0;
        let deliveredCount = 0;
        const newlyDeliveredIds = [];

        for (const studentUser of students) {
          const studentId = String(studentUser._id);
          if (alreadySentIds.has(studentId)) {
            eligibleCount += 1;
            deliveredCount += 1;
            continue;
          }

          const recipientPhone = await resolveGuardianOrStudentPhone(studentUser);
          if (!recipientPhone) {
            console.warn(`⚠️ [Scheduler] No contact phone found for student ${studentUser.name} (${studentId})`);
            continue;
          }

          eligibleCount += 1;
          const delivery = await send30MinuteReminder(session, studentUser, recipientPhone, roomUrl);
          if (delivery?.success === true) {
            deliveredCount += 1;
            newlyDeliveredIds.push(studentUser._id);
            console.log(`✅ [Scheduler] 30m reminder sent for session ${session._id} to ${recipientPhone}`);
          } else {
            console.warn(`⚠️ [Scheduler] 30m reminder delivery failed for session ${session._id} (${studentId}): ${delivery?.reason || 'unknown'}`);
          }
        }

        if (newlyDeliveredIds.length > 0 || (eligibleCount > 0 && deliveredCount === eligibleCount)) {
          const allDelivered = eligibleCount > 0 && deliveredCount === eligibleCount;
          const updateDoc = {};
          if (newlyDeliveredIds.length > 0) {
            updateDoc.$addToSet = { 'reminders.halfHourRecipients': { $each: newlyDeliveredIds } };
          }
          if (allDelivered) {
            updateDoc.$set = {
              'reminders.halfHourSent': true,
              'reminders.halfHourSentAt': new Date(),
            };
            sentSessions += 1;
          }
          if (Object.keys(updateDoc).length > 0) {
            await Session.updateOne({ _id: session._id }, updateDoc);
          }
        }
      } catch (err) {
        console.error(`❌ [Scheduler] Failed to send 30m reminder for session ${session._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [Scheduler] Error processing 30-minute reminders:', err.message);
  }
  return sentSessions;
}

/**
 * Check and process 24-hour reminders for scheduled Free Trials (23 to 25 hours ahead).
 * Prevents double-messaging when the linked Session already received a 24h reminder.
 */
async function processTrial24HourReminders() {
  let sentTrials = 0;
  try {
    const now = new Date();
    const minTime = new Date(now.getTime() + 23 * 60 * 60 * 1000);
    const maxTime = new Date(now.getTime() + 25 * 60 * 60 * 1000);

    const trials = await TrialRequest.find({
      status: 'scheduled',
      scheduledSession: { $ne: null },
      $or: [
        { 'reminders.dayBeforeSent': false },
        { 'reminders.dayBeforeSent': { $exists: false } },
      ],
    })
      .populate('scheduledSession', 'scheduledAt status timezone meetingLink reminders')
      .populate({
        path: 'assignedTeacher',
        select: 'personalInfo.fullName user',
        populate: { path: 'user', select: 'name' },
      });

    for (const trial of trials) {
      try {
        const session = trial.scheduledSession;
        if (!session || session.status !== 'accepted' || !session.scheduledAt) continue;
        const scheduledMs = new Date(session.scheduledAt).getTime();
        if (scheduledMs < minTime.getTime() || scheduledMs > maxTime.getTime()) continue;

        if (session.reminders?.dayBeforeSent === true) {
          await TrialRequest.updateOne(
            { _id: trial._id },
            { $set: { 'reminders.dayBeforeSent': true, 'reminders.dayBeforeSentAt': new Date() } }
          );
          continue;
        }

        if (mongoose.connection.readyState === 1 && typeof TrialRequest.findOneAndUpdate === 'function') {
          const claimNow = new Date();
          const claimed = await TrialRequest.findOneAndUpdate(
            {
              _id: trial._id,
              $and: [
                {
                  $or: [
                    { 'reminders.dayBeforeSent': false },
                    { 'reminders.dayBeforeSent': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'reminders.dayBeforeClaimUntil': { $exists: false } },
                    { 'reminders.dayBeforeClaimUntil': { $lte: claimNow } },
                  ],
                },
              ],
            },
            { $set: { 'reminders.dayBeforeClaimUntil': new Date(claimNow.getTime() + 4 * 60 * 1000) } },
            { returnDocument: 'after' }
          );
          if (!claimed) continue;
        }

        const phone = String(trial.whatsappPhone || trial.phone || '').trim();
        const email = String(trial.email || '').trim().toLowerCase();
        const trackingUrl = buildSignedTrialUrl(trial._id);
        let delivered = false;

        if (phone) {
          const wa = await sendTrial24HourReminder(trial, session, phone, trackingUrl);
          if (wa?.success === true) delivered = true;
        }

        if (!delivered && email && !isSyntheticAccountEmail(email)) {
          const emailRes = await sendEmail({
            to: email,
            subject: `تذكير بموعد حصتك التجريبية غداً — أكاديمية وَحْيٌ وَنَمَاء`,
            text: `السلام عليكم ورحمة الله وبركاته،\n\nنذكّركم بموعد الحصة التجريبية للطالب/ة ${trial.studentName || 'الطالب'}.\nصفحة متابعة الحجز:\n${trackingUrl}\n\nأكاديمية وَحْيٌ وَنَمَاء`,
          }).catch(() => null);
          if (emailRes?.sent === true || emailRes?.success === true) delivered = true;
        }

        if (delivered) {
          await TrialRequest.updateOne(
            { _id: trial._id },
            { $set: { 'reminders.dayBeforeSent': true, 'reminders.dayBeforeSentAt': new Date() } }
          );
          sentTrials += 1;
        }
      } catch (err) {
        console.error(`❌ [Scheduler] Failed 24h trial reminder for ${trial._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [Scheduler] Error processing 24h trial reminders:', err.message);
  }
  return sentTrials;
}

/**
 * Check and process 30-minute reminders for scheduled Free Trials (20 to 40 minutes ahead).
 * Prevents double-messaging when the linked Session already received a 30m reminder.
 */
async function processTrial30MinuteReminders() {
  let sentTrials = 0;
  try {
    const now = new Date();
    const minTime = new Date(now.getTime() + 20 * 60 * 1000);
    const maxTime = new Date(now.getTime() + 40 * 60 * 1000);

    const trials = await TrialRequest.find({
      status: 'scheduled',
      scheduledSession: { $ne: null },
      $or: [
        { 'reminders.halfHourSent': false },
        { 'reminders.halfHourSent': { $exists: false } },
      ],
    }).populate('scheduledSession', 'scheduledAt status timezone meetingLink reminders');

    for (const trial of trials) {
      try {
        const session = trial.scheduledSession;
        if (!session || session.status !== 'accepted' || !session.scheduledAt) continue;
        const scheduledMs = new Date(session.scheduledAt).getTime();
        if (scheduledMs < minTime.getTime() || scheduledMs > maxTime.getTime()) continue;

        if (session.reminders?.halfHourSent === true) {
          await TrialRequest.updateOne(
            { _id: trial._id },
            { $set: { 'reminders.halfHourSent': true, 'reminders.halfHourSentAt': new Date() } }
          );
          continue;
        }

        if (mongoose.connection.readyState === 1 && typeof TrialRequest.findOneAndUpdate === 'function') {
          const claimNow = new Date();
          const claimed = await TrialRequest.findOneAndUpdate(
            {
              _id: trial._id,
              $and: [
                {
                  $or: [
                    { 'reminders.halfHourSent': false },
                    { 'reminders.halfHourSent': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'reminders.halfHourClaimUntil': { $exists: false } },
                    { 'reminders.halfHourClaimUntil': { $lte: claimNow } },
                  ],
                },
              ],
            },
            { $set: { 'reminders.halfHourClaimUntil': new Date(claimNow.getTime() + 4 * 60 * 1000) } },
            { returnDocument: 'after' }
          );
          if (!claimed) continue;
        }

        const phone = String(trial.whatsappPhone || trial.phone || '').trim();
        const email = String(trial.email || '').trim().toLowerCase();
        const roomUrl = resolveAbsoluteRoomUrl(session);
        const trackingUrl = buildSignedTrialUrl(trial._id);
        let delivered = false;

        if (phone) {
          const wa = await sendTrial30MinuteReminder(trial, session, phone, roomUrl, trackingUrl);
          if (wa?.success === true) delivered = true;
        }

        if (!delivered && email && !isSyntheticAccountEmail(email)) {
          const emailRes = await sendEmail({
            to: email,
            subject: `حصتك التجريبية تبدأ بعد 30 دقيقة — رابط الدخول المباشر`,
            text: `السلام عليكم ورحمة الله وبركاته،\n\nحصتكم التجريبية تبدأ خلال نصف ساعة.\nرابط الدخول المباشر للغرفة:\n${roomUrl}\n\nصفحة المتابعة:\n${trackingUrl}`,
          }).catch(() => null);
          if (emailRes?.sent === true || emailRes?.success === true) delivered = true;
        }

        if (delivered) {
          await TrialRequest.updateOne(
            { _id: trial._id },
            { $set: { 'reminders.halfHourSent': true, 'reminders.halfHourSentAt': new Date() } }
          );
          sentTrials += 1;
        }
      } catch (err) {
        console.error(`❌ [Scheduler] Failed 30m trial reminder for ${trial._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [Scheduler] Error processing 30m trial reminders:', err.message);
  }
  return sentTrials;
}

/**
 * Polite 24-hour closing follow-up for completed, assessed, still-unpaid trials
 * (targets 22h to 48h after `assessment.evaluatedAt` so parents receive one warm
 * reminder with their direct report & subscription link).
 */
async function processPostTrialClosingFollowUps() {
  let sentFollowUps = 0;
  try {
    const now = new Date();
    const minEvaluatedAt = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const maxEvaluatedAt = new Date(now.getTime() - 22 * 60 * 60 * 1000);

    const trials = await TrialRequest.find({
      status: 'completed',
      $and: [
        {
          $or: [
            { paidConvertedAt: { $exists: false } },
            { paidConvertedAt: null },
          ],
        },
        {
          $or: [
            { 'reminders.closingFollowUp24hSent': false },
            { 'reminders.closingFollowUp24hSent': { $exists: false } },
          ],
        },
      ],
      'assessment.evaluatedAt': { $gte: minEvaluatedAt, $lte: maxEvaluatedAt },
    }).populate({
      path: 'assignedTeacher',
      select: 'personalInfo.fullName user',
      populate: { path: 'user', select: 'name' },
    });

    for (const trial of trials) {
      try {
        if (mongoose.connection.readyState === 1 && typeof TrialRequest.findOneAndUpdate === 'function') {
          const claimNow = new Date();
          const claimed = await TrialRequest.findOneAndUpdate(
            {
              _id: trial._id,
              $and: [
                {
                  $or: [
                    { 'reminders.closingFollowUp24hSent': false },
                    { 'reminders.closingFollowUp24hSent': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'reminders.closingFollowUp24hClaimUntil': { $exists: false } },
                    { 'reminders.closingFollowUp24hClaimUntil': { $lte: claimNow } },
                  ],
                },
              ],
            },
            { $set: { 'reminders.closingFollowUp24hClaimUntil': new Date(claimNow.getTime() + 4 * 60 * 1000) } },
            { returnDocument: 'after' }
          );
          if (!claimed) continue;
        }

        const phone = String(trial.whatsappPhone || trial.phone || '').trim();
        const email = String(trial.email || '').trim().toLowerCase();
        const reportUrl = buildSignedTrialUrl(trial._id);
        let closingOffer = null;
        try {
          const trialsMod = require('../routes/trials');
          if (typeof trialsMod.buildPostTrialClosingOffer === 'function') {
            closingOffer = trialsMod.buildPostTrialClosingOffer({
              trial,
              countryCode: String(trial.interestedCountryCode || trial.country || 'EG').trim().toUpperCase().slice(0, 2) || 'EG',
            });
          }
        } catch {
          // Optional closing offer enrichment
        }

        let delivered = false;
        if (phone) {
          const wa = await sendTrialClosingFollowUp24h(trial, { reportUrl, closingOffer, phone });
          if (wa?.success === true) delivered = true;
        }

        if (!delivered && email && !isSyntheticAccountEmail(email)) {
          const emailRes = await sendEmail({
            to: email,
            subject: `خطتك القرآنية جاهزة للانطلاق — أكاديمية وَحْيٌ وَنَمَاء`,
            text: `السلام عليكم ورحمة الله وبركاته،\n\nتقرير تقييم الحصة التجريبية للطالب/ة ${trial.studentName || 'الطالب'} والباقة المقترحة جاهزان لإتمام الاشتراك:\n${reportUrl}\n\nأكاديمية وَحْيٌ وَنَمَاء`,
          }).catch(() => null);
          if (emailRes?.sent === true || emailRes?.success === true) delivered = true;
        }

        if (delivered) {
          await TrialRequest.updateOne(
            { _id: trial._id },
            {
              $set: {
                'reminders.closingFollowUp24hSent': true,
                'reminders.closingFollowUp24hSentAt': new Date(),
              },
            }
          );
          sentFollowUps += 1;
        }
      } catch (err) {
        console.error(`❌ [Scheduler] Failed 24h closing follow-up for trial ${trial._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [Scheduler] Error processing post-trial closing follow-ups:', err.message);
  }
  return sentFollowUps;
}

/**
 * Automated 48-hour churn-rescue follow-up for completed subscriptions whose
 * student/guardian hasn't renewed yet (44h–96h after `completedAt`).
 */
async function processSubscriptionChurnRescue48h() {
  let sentRescues = 0;
  try {
    const now = new Date();
    const minCompletedAt = new Date(now.getTime() - 96 * 60 * 60 * 1000);
    const maxCompletedAt = new Date(now.getTime() - 44 * 60 * 60 * 1000);

    const subs = await StudentSubscription.find({
      status: 'completed',
      completedAt: { $gte: minCompletedAt, $lte: maxCompletedAt },
      $or: [
        { 'renewalReminders.churn48hSent': false },
        { 'renewalReminders.churn48hSent': { $exists: false } },
      ],
    })
      .populate('student', 'name email phone whatsappPhone isManagedChild age')
      .populate({
        path: 'preferredTeacher',
        select: 'personalInfo.fullName user',
        populate: { path: 'user', select: 'name' },
      });

    for (const sub of subs) {
      try {
        const studentId = sub.student?._id || sub.student;
        if (!studentId) continue;

        // Skip if a renewal or newer active subscription already exists.
        const existingRenewal = await StudentSubscription.findOne({
          $or: [
            {
              renewalOf: sub._id,
              status: { $in: ['pending_payment', 'payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active', 'paused'] },
            },
            {
              _id: { $ne: sub._id },
              student: studentId,
              status: { $in: ['active', 'placed', 'awaiting_placement', 'renewal_queued', 'payment_review'] },
            },
          ],
        }).select('_id').lean();

        if (existingRenewal) {
          await StudentSubscription.updateOne(
            { _id: sub._id },
            { $set: { 'renewalReminders.churn48hSent': true, 'renewalReminders.churn48hSentAt': now } }
          ).catch(() => {});
          continue;
        }

        if (mongoose.connection.readyState === 1 && typeof StudentSubscription.findOneAndUpdate === 'function') {
          const claimNow = new Date();
          const claimed = await StudentSubscription.findOneAndUpdate(
            {
              _id: sub._id,
              $and: [
                {
                  $or: [
                    { 'renewalReminders.churn48hSent': false },
                    { 'renewalReminders.churn48hSent': { $exists: false } },
                  ],
                },
                {
                  $or: [
                    { 'renewalReminders.churn48hClaimUntil': { $exists: false } },
                    { 'renewalReminders.churn48hClaimUntil': null },
                    { 'renewalReminders.churn48hClaimUntil': { $lte: claimNow } },
                  ],
                },
              ],
            },
            { $set: { 'renewalReminders.churn48hClaimUntil': new Date(claimNow.getTime() + 4 * 60 * 1000) } },
            { returnDocument: 'after' }
          );
          if (!claimed) continue;
        }

        const result = await dispatchSubscriptionRenewalAlert({
          subscription: sub,
          student: sub.student,
          stage: 'churn_48h',
          sendNow: true,
          notifyInApp: true,
        });

        if (result?.delivery?.anyDelivered) {
          await StudentSubscription.updateOne(
            { _id: sub._id },
            {
              $set: {
                'renewalReminders.churn48hSent': true,
                'renewalReminders.churn48hSentAt': new Date(),
              },
            }
          );
          sentRescues += 1;
        }
      } catch (err) {
        console.error(`❌ [Scheduler] Failed 48h churn rescue for sub ${sub._id}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [Scheduler] Error processing 48h subscription churn rescues:', err.message);
  }
  return sentRescues;
}

/**
 * Run scheduler cycle
 */
async function checkUpcomingSessions() {
  if (mongoose.connection.readyState !== 1) {
    return {
      dayBeforeSent: 0,
      halfHourSent: 0,
      trialDayBeforeSent: 0,
      trialHalfHourSent: 0,
      trialClosing24hSent: 0,
      subscriptionChurn48hSent: 0,
      skipped: true,
    };
  }
  const dayBeforeSent = await process24HourReminders();
  const halfHourSent = await process30MinuteReminders();
  const trialDayBeforeSent = await processTrial24HourReminders();
  const trialHalfHourSent = await processTrial30MinuteReminders();
  const trialClosing24hSent = await processPostTrialClosingFollowUps();
  const subscriptionChurn48hSent = await processSubscriptionChurnRescue48h();
  return {
    dayBeforeSent,
    halfHourSent,
    trialDayBeforeSent,
    trialHalfHourSent,
    trialClosing24hSent,
    subscriptionChurn48hSent,
    skipped: false,
  };
}

/**
 * Starts the automated scheduler (for persistent server deployments)
 */
function startScheduler() {
  console.log('🕒 [Scheduler] Automated session reminder service initialized (interval: 5 minutes)');

  setTimeout(() => {
    checkUpcomingSessions().catch((err) => {
      console.error('❌ [Scheduler] Initial check error:', err.message);
    });
  }, 10000);

  const intervalId = setInterval(() => {
    checkUpcomingSessions().catch((err) => {
      console.error('❌ [Scheduler] Interval check error:', err.message);
    });
  }, 5 * 60 * 1000);

  return intervalId;
}

module.exports = {
  startScheduler,
  checkUpcomingSessions,
  process24HourReminders,
  process30MinuteReminders,
  processTrial24HourReminders,
  processTrial30MinuteReminders,
  processPostTrialClosingFollowUps,
  processSubscriptionChurnRescue48h,
  resolveSessionStudents,
  resolveGuardianOrStudentPhone,
};
