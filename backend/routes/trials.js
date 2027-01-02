const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { safeErrorMessage } = require('../utils/safeError');
const TrialRequest = require('../models/TrialRequest');
const Session = require('../models/Session');
const Teacher = require('../models/Teacher');
const GroupCircle = require('../models/GroupCircle');
const User = require('../models/User');
const { protect, authorize, readAccessTokenIfValid } = require('../middleware/auth');
const meetingService = require('../services/meetingService');
const { notifyUser, notifyAdmins, notifyTeacherForSessionRequest } = require('../utils/notify');
const { logAdminAction } = require('../services/adminAudit');
const { linkVisitToLead } = require('../services/analyticsIntel');
const StudentSubscription = require('../models/StudentSubscription');
const Guardian = require('../models/Guardian');
const IdentityLink = require('../models/IdentityLink');
const { inspectChatSafety } = require('../utils/chatSafety');
const { normalizePhone: normalizeStoredPhone, syntheticPhoneEmail, isSyntheticAccountEmail } = require('../utils/phone');
const { sendEmail } = require('../services/notificationDispatcher');
const { sendRawWhatsAppMessage } = require('../services/whatsapp');
const { getPlan: getSubscriptionTier, isActivePlan, quoteSubscription, publicPlanCatalog } = require('../config/subscriptionPlans');
const { detectCountryFromRequest } = require('../config/geoPricing');
const { ensurePricingConfigLoaded } = require('../services/pricingConfigService');
const crypto = require('crypto');
const {
  parseRequestedDateTime,
  teacherAvailabilityDecision,
  generateTeacherSlotStarts,
  overlaps,
  conflictsWithGroupCircles,
  countSessionsOnLocalDate,
  normalizeAvailabilityRules,
  localDateString,
  zonedParts,
  safeTimeZone,
} = require('../services/sessionScheduling');
const { sessionParticipantWindow } = require('../services/sessionAccess');
const { requireActiveGuardianProfile } = require('../utils/guardianSafeguarding');
const GuardianDraft = require('../models/GuardianDraft');
const rateLimit = require('express-rate-limit');
const {
  generateTrialReference,
  generateFamilyGroupId,
  VALID_FAMILY_STUDY_MODES,
  normalizeAdditionalLearners,
  signTrialCompletionToken,
  verifyTrialCompletionToken,
  isHoneypotTriggered,
  resolveTrialBookingFields,
  resolveTrialIntent,
  teacherIsIjazahCertified,
} = require('../utils/trialBooking');
const { enqueueMetaLeadEvent, enqueueMetaScheduleEvent } = require('../services/metaCapi');
const { deliverTrialAssessmentReady } = require('../services/trialLifecycle');
const {
  generateAccessToken,
  generateRefreshToken,
  isNativeMobileClient,
} = require('../middleware/auth');

const publicTrialLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.TRIAL_RATE_LIMIT_MAX || 8),
  message: { error: 'Too many trial requests. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const trialFollowUpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.TRIAL_FOLLOWUP_RATE_LIMIT_MAX || 30),
  message: { error: 'تم تجاوز عدد محاولات تحديث الموعد مؤقتاً، حاول بعد دقائق.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Step 1 of the mobile two-step funnel is a 15-second card. Its draft endpoint is
 * hit far more often than the final submit, so it gets its own tight budget and
 * answers 429 with a machine-readable code the UI can show politely.
 */
const trialDraftLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: Number(process.env.TRIAL_DRAFT_RATE_LIMIT_MAX || 12),
  message: {
    error: 'تم تجاوز عدد محاولات حفظ البيانات. حاول مجدداً بعد عدة دقائق.',
    code: 'TRIAL_DRAFT_RATE_LIMITED',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const { isMockMode } = require('../config/runtime');
const isDBConnected = () => mongoose.connection.readyState === 1;

/**
 * A new optional write must never buffer against a closed socket: it requires a
 * genuinely open database, or an explicitly stubbed model method (integration
 * suites) — otherwise it is skipped instead of waiting out the 10s buffer.
 */
function canPersistDraft(Model, method) {
  return typeof Model?.[method] === 'function'
    && (
      (mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db))
      || Model[method] !== mongoose.Model[method]
    );
}

const MOCK_TRIALS = [
  {
    _id: 'mock-trial-1',
    referenceNumber: 'WN-MOCK-1001',
    studentName: 'عمر خالد',
    guardianName: 'خالد عبد الرحمن',
    whatsappPhone: '+201012345678',
    phone: '+201012345678',
    email: 'khaled@example.com',
    age: 10,
    gender: 'male',
    preferredTrack: 'memorization',
    preferredTeacherGender: 'male',
    country: 'مصر',
    city: 'القاهرة',
    status: 'pending',
    createdAt: new Date().toISOString()
  }
];

// Phone & WhatsApp sanitization helper
function normalizePhone(rawPhone) {
  if (!rawPhone) return '';
  return String(rawPhone).replace(/[^\d+]/g, '').trim();
}

const VALID_TIME_SLOTS = new Set(['morning', 'noon', 'afternoon', 'evening', 'night', 'flexible']);
const VALID_PREFERRED_DAYS = new Set(['today', 'tomorrow', 'weekend', 'custom']);
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// The public form sends preferredPeriod/preferredDay/customDate while older
// clients send preferredTimeSlot/preferredDate. Accept both shapes.
function resolvePreferredSchedule(body = {}) {
  const rawSlot = String(body.preferredTimeSlot || body.preferredPeriod || '').trim();
  const preferredTimeSlot = VALID_TIME_SLOTS.has(rawSlot) ? rawSlot : 'evening';
  const rawDay = String(body.preferredDay || '').trim();
  const preferredDay = VALID_PREFERRED_DAYS.has(rawDay) || ISO_DAY_RE.test(rawDay) ? rawDay : '';
  const preferredTimeExact = String(body.preferredTimeExact || '').trim().slice(0, 20);
  const preferredTimezone = safeTimeZone(body.preferredTimezone || body.timezone || 'Africa/Cairo');

  let preferredDate;
  const explicit = body.preferredDate || (preferredDay === 'custom' ? body.customDate : undefined);
  if (explicit) {
    const parsed = new Date(explicit);
    if (!Number.isNaN(parsed.getTime())) preferredDate = parsed;
  } else if (ISO_DAY_RE.test(preferredDay)) {
    const parsed = new Date(`${preferredDay}T12:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime())) preferredDate = parsed;
  } else if (preferredDay) {
    const base = new Date();
    base.setHours(12, 0, 0, 0);
    if (preferredDay === 'tomorrow') base.setDate(base.getDate() + 1);
    if (preferredDay === 'weekend') {
      const daysUntilFriday = (5 - base.getDay() + 7) % 7 || 7;
      base.setDate(base.getDate() + daysUntilFriday);
    }
    preferredDate = base;
  }
  return { preferredTimeSlot, preferredDay, preferredDate, preferredTimeExact, preferredTimezone };
}

const isObjectIdLike = (value) => mongoose.Types.ObjectId.isValid(String(value || ''));

const NEGOTIATION_SLA_MS = 2 * 60 * 60 * 1000;

function resolveFrontendOrigin() {
  return String(
    process.env.SITE_URL
    || process.env.FRONTEND_URL
    || 'https://wahywanamaa.com'
  ).trim().replace(/\/+$/, '');
}

function buildTrialTrackingUrl(trialId, locale = 'ar') {
  const safeLocale = ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'].includes(locale) ? locale : 'ar';
  const token = signTrialCompletionToken(trialId);
  return `${resolveFrontendOrigin()}/${safeLocale}/trial-track/${encodeURIComponent(String(trialId))}?t=${encodeURIComponent(token)}`;
}

function computeClosingRescueMeta(trial) {
  if (!trial || typeof trial !== 'object') {
    return {
      needsRescue: false,
      urgent: false,
      hoursSinceCompleted: 0,
      paidConverted: false,
      followUpCount: 0,
      lastFollowUpAt: null,
    };
  }
  const isCompleted = trial.status === 'completed';
  const paidConverted = Boolean(trial.paidConvertedAt);
  const completedRefAt =
    trial.assessment?.evaluatedAt
    || trial.scheduledSession?.scheduledAt
    || trial.updatedAt
    || trial.createdAt;
  const refMs = completedRefAt ? new Date(completedRefAt).getTime() : 0;
  const hoursSinceCompleted = isCompleted && refMs > 0
    ? Math.max(0, Math.round(((Date.now() - refMs) / 3600000) * 10) / 10)
    : 0;
  const needsRescue = isCompleted && !paidConverted;
  return {
    needsRescue,
    urgent: needsRescue && hoursSinceCompleted >= 24,
    hoursSinceCompleted,
    paidConverted,
    followUpCount: Number(trial.closingFollowUpCount || 0),
    lastFollowUpAt: trial.lastClosingFollowUpAt || null,
  };
}

function computeNegotiationSla(trial) {
  if (!trial || typeof trial !== 'object') {
    return { overdue: false, waitingMinutes: 0, thresholdMinutes: 120, lastSender: '' };
  }
  const msgs = Array.isArray(trial.negotiationMessages) ? trial.negotiationMessages : [];
  const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
  const lastSender = trial.lastNegotiationSender || lastMsg?.sender || '';
  const lastAtRaw = trial.lastNegotiationAt || lastMsg?.createdAt || trial.updatedAt || trial.createdAt;
  const lastAtMs = lastAtRaw ? new Date(lastAtRaw).getTime() : 0;
  const waitingMinutes = lastAtMs > 0 ? Math.max(0, Math.floor((Date.now() - lastAtMs) / 60000)) : 0;
  const awaitingTeacher = trial.status === 'pending'
    && trial.scheduleMode === 'negotiate_with_teacher'
    && Boolean(trial.assignedTeacher)
    && lastSender === 'visitor';
  return {
    overdue: Boolean(awaitingTeacher && lastAtMs > 0 && (Date.now() - lastAtMs) >= NEGOTIATION_SLA_MS),
    waitingMinutes,
    thresholdMinutes: Math.round(NEGOTIATION_SLA_MS / 60000),
    lastSender,
  };
}

function hasLiveWhatsAppProvider() {
  return Boolean(
    ((process.env.WHATSAPP_CLOUD_TOKEN || process.env.WHATSAPP_TOKEN) && process.env.WHATSAPP_PHONE_NUMBER_ID)
    || (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_WHATSAPP_FROM)
  );
}

function resolveSlotFromDayAndTime(proposedSlotIso, proposedDay, proposedTime, timezone = 'Africa/Cairo') {
  if (proposedSlotIso) {
    const parsed = parseRequestedDateTime(proposedSlotIso, timezone);
    if (parsed && !Number.isNaN(parsed.getTime())) return parsed;
  }
  const cleanDay = String(proposedDay || '').trim();
  const cleanTime = String(proposedTime || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDay) && /^\d{1,2}:\d{2}$/.test(cleanTime)) {
    const [hh, mm] = cleanTime.split(':');
    const localIso = `${cleanDay}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00`;
    const parsed = parseRequestedDateTime(localIso, safeTimeZone(timezone));
    if (parsed && !Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

async function notifyVisitorAboutNegotiationUpdate(trial, { headlineAr, bodyAr, trackingUrl }) {
  if (!trial) return;
  const link = trackingUrl || buildTrialTrackingUrl(trial._id);
  const recipientEmail = String(trial.email || '').trim().toLowerCase();
  if (recipientEmail && !isSyntheticAccountEmail(recipientEmail)) {
    const safeHeadline = String(headlineAr || 'تحديث حول موعد حصتك التجريبية — أكاديمية وَحْيٌ وَنَمَاء');
    const safeBody = String(bodyAr || '');
    const html = `
      <div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#faf7f0;border:1px solid #d9d1bf;border-radius:16px;color:#0e2a20;">
        <h2 style="margin:0 0 12px;color:#041e16;">${safeHeadline}</h2>
        <p style="line-height:1.8;font-size:15px;margin:0 0 18px;">${safeBody.replace(/\n/g, '<br>')}</p>
        <p style="margin:0 0 20px;">
          <a href="${link}" style="display:inline-block;padding:12px 22px;background:#0a5c44;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;">
            فتح صفحة متابعة الحجز والرد على المعلّم
          </a>
        </p>
        <p style="font-size:12px;color:#5c6b64;margin:0;">أكاديمية وَحْيٌ وَنَمَاء — وَحْيٌ يُتلى وأثرٌ ينمو</p>
      </div>
    `;
    sendEmail({
      to: recipientEmail,
      subject: safeHeadline,
      text: `${safeHeadline}\n\n${safeBody}\n\nرابط المتابعة والرد:\n${link}`,
      html,
    }).catch((err) => console.warn('[trials] visitor email notify warning:', err?.message || err));
  }

  if (trial.whatsappPhone && hasLiveWhatsAppProvider()) {
    const waText = `${headlineAr}\n\n${bodyAr}\n\nافتح رابط المتابعة للرد أو تثبيت الموعد بضغطة واحدة:\n${link}`;
    sendRawWhatsAppMessage(trial.whatsappPhone, waText).catch((err) =>
      console.warn('[trials] visitor whatsapp notify warning:', err?.message || err)
    );
  }
}

const LEVEL_LABELS_AR = Object.freeze({
  beginner: 'مبتدئ — تأسيس وتدرّج',
  intermediate: 'متوسط — إتقان وتثبيت',
  advanced: 'متقدم — ضبط وتمكين',
  ijazah: 'مؤهّل لمسار الإجازة بالسند',
});

const TRACK_LABELS_AR = Object.freeze({
  memorization: 'تحفيظ القرآن والمراجعة المتقنة',
  tajweed_ijazah: 'التجويد وتصحيح التلاوة والإجازة',
  kids_foundation: 'تأسيس القراءة والقرآن للأطفال',
});

const COUNTRY_NAME_TO_ISO = Object.freeze({
  'مصر': 'EG',
  egypt: 'EG',
  'السعودية': 'SA',
  'المملكة العربية السعودية': 'SA',
  'saudi arabia': 'SA',
  ksa: 'SA',
  'الإمارات': 'AE',
  'الامارات': 'AE',
  uae: 'AE',
  'united arab emirates': 'AE',
  'الكويت': 'KW',
  kuwait: 'KW',
  'قطر': 'QA',
  qatar: 'QA',
  'البحرين': 'BH',
  bahrain: 'BH',
  'عُمان': 'OM',
  'عمان': 'OM',
  oman: 'OM',
  'الأردن': 'JO',
  'الاردن': 'JO',
  jordan: 'JO',
  'فلسطين': 'PS',
  palestine: 'PS',
  'لبنان': 'LB',
  lebanon: 'LB',
  'سوريا': 'SY',
  syria: 'SY',
  'العراق': 'IQ',
  iraq: 'IQ',
  'اليمن': 'YE',
  yemen: 'YE',
  'المغرب': 'MA',
  morocco: 'MA',
  'تونس': 'TN',
  tunisia: 'TN',
  'الجزائر': 'DZ',
  algeria: 'DZ',
  'ليبيا': 'LY',
  libya: 'LY',
  'السودان': 'SD',
  sudan: 'SD',
  'تركيا': 'TR',
  turkey: 'TR',
  'ماليزيا': 'MY',
  malaysia: 'MY',
  'إندونيسيا': 'ID',
  'اندونيسيا': 'ID',
  indonesia: 'ID',
  'باكستان': 'PK',
  pakistan: 'PK',
  'بريطانيا': 'GB',
  'المملكة المتحدة': 'GB',
  uk: 'GB',
  'united kingdom': 'GB',
  'أمريكا': 'US',
  'امريكا': 'US',
  'الولايات المتحدة': 'US',
  usa: 'US',
  'united states': 'US',
  'كندا': 'CA',
  canada: 'CA',
  'ألمانيا': 'DE',
  'المانيا': 'DE',
  germany: 'DE',
  'فرنسا': 'FR',
  france: 'FR',
  'أستراليا': 'AU',
  'استراليا': 'AU',
  australia: 'AU',
});

const DIAL_PREFIX_TO_ISO = Object.freeze([
  ['966', 'SA'],
  ['971', 'AE'],
  ['965', 'KW'],
  ['974', 'QA'],
  ['973', 'BH'],
  ['968', 'OM'],
  ['962', 'JO'],
  ['970', 'PS'],
  ['961', 'LB'],
  ['963', 'SY'],
  ['964', 'IQ'],
  ['967', 'YE'],
  ['212', 'MA'],
  ['216', 'TN'],
  ['213', 'DZ'],
  ['218', 'LY'],
  ['249', 'SD'],
  ['90', 'TR'],
  ['60', 'MY'],
  ['62', 'ID'],
  ['92', 'PK'],
  ['44', 'GB'],
  ['49', 'DE'],
  ['33', 'FR'],
  ['61', 'AU'],
  ['20', 'EG'],
  ['1', 'US'],
]);

function resolveCountryCodeForTrial(trial, fallbackCode = 'EG') {
  const safeFallback = /^[A-Z]{2}$/.test(String(fallbackCode || '').trim().toUpperCase())
    ? String(fallbackCode).trim().toUpperCase()
    : 'EG';
  if (!trial || typeof trial !== 'object') return safeFallback;

  const explicit = String(trial.interestedCountryCode || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(explicit)) return explicit;

  const rawCountry = String(trial.country || '').trim();
  if (/^[A-Za-z]{2}$/.test(rawCountry)) return rawCountry.toUpperCase();
  if (rawCountry) {
    const mapped = COUNTRY_NAME_TO_ISO[rawCountry] || COUNTRY_NAME_TO_ISO[rawCountry.toLowerCase()];
    if (mapped) return mapped;
  }

  const rawDigits = String(trial.whatsappPhone || trial.phone || '').replace(/\D+/g, '');
  const normalizedDigits = rawDigits.startsWith('00') ? rawDigits.slice(2) : rawDigits;
  if (normalizedDigits.startsWith('01') && normalizedDigits.length === 11) return 'EG';
  for (const [prefix, iso] of DIAL_PREFIX_TO_ISO) {
    if (normalizedDigits.startsWith(prefix)) return iso;
  }

  return safeFallback;
}

function formatClosingOfferLine(closingOffer, locale = 'ar') {
  const plan = closingOffer?.recommendedPlan;
  if (!plan) return '';
  const totalMajor = Number(plan.totalAmountMinor || 0) / 100;
  const formattedTotal = Number.isInteger(totalMajor) ? String(totalMajor) : totalMajor.toFixed(2);
  const currency = String(plan.currency || closingOffer?.currency || 'EGP').toUpperCase();
  const planName = locale === 'ar'
    ? (plan.name?.ar || plan.planKey)
    : (plan.name?.en || plan.planKey);
  const hint = closingOffer?.localCurrencyHint;
  const localNote = currency === 'USD' && hint && Number(hint.ratePerUsd) > 0
    ? (() => {
        const approx = Math.round(totalMajor * Number(hint.ratePerUsd));
        return locale === 'ar'
          ? ` (تقريباً ${approx} ${hint.symbolAr || hint.code})`
          : ` (~${approx} ${hint.symbolEn || hint.code})`;
      })()
    : '';

  if (locale !== 'ar') {
    const priceText = currency === 'USD' ? `$${formattedTotal} USD${localNote}` : `${formattedTotal} ${currency}`;
    return `Recommended Package: ${planName} (${plan.sessionCount} sessions) — ${priceText}`;
  }
  const priceText = currency === 'EGP'
    ? `${formattedTotal} ج.م`
    : (currency === 'USD' ? `$${formattedTotal} دولار${localNote}` : `${formattedTotal} ${currency}`);
  return `• الباقة المقترحة: ${planName} (${plan.sessionCount} حصص) — ${priceText}`;
}

function resolveRecommendedPlanKeyForTrial(trial) {
  const explicit = String(trial?.assessment?.recommendedPlanKey || '').trim();
  if (explicit && isActivePlan(explicit)) return explicit;
  if (trial?.assessment?.level === 'ijazah') return 'private_intensive';
  const extraCount = Array.isArray(trial?.additionalLearners) ? trial.additionalLearners.length : 0;
  if (extraCount >= 1 || trial?.familyStudyMode === 'shared_siblings') return 'mini';
  return 'private';
}

function buildPostTrialClosingOffer({ trial, countryCode = 'EG' } = {}) {
  if (!trial || typeof trial !== 'object') return null;
  const catalog = publicPlanCatalog({ countryCode });
  const planKey = resolveRecommendedPlanKeyForTrial(trial);
  const rawSessions = Number(trial?.assessment?.recommendedSessionsPerMonth || 8);
  const basePlan = getSubscriptionTier(planKey);
  const allowedPacks = Array.isArray(basePlan?.allowedSessionPacks) ? basePlan.allowedSessionPacks : [8, 12, 24];
  const sessionCount = allowedPacks.includes(rawSessions) ? rawSessions : (allowedPacks.includes(8) ? 8 : allowedPacks[0]);

  const primaryQuote = quoteSubscription({ planKey, sessionCount, countryCode });
  const altKey = planKey === 'focused' ? 'private' : 'focused';
  const altPlan = getSubscriptionTier(altKey);
  const altAllowed = Array.isArray(altPlan?.allowedSessionPacks) ? altPlan.allowedSessionPacks : [8, 12, 24];
  const altSessions = altAllowed.includes(sessionCount) ? sessionCount : (altAllowed.includes(8) ? 8 : altAllowed[0]);
  const alternativeQuote = quoteSubscription({ planKey: altKey, sessionCount: altSessions, countryCode });

  const isFemale = String(trial.gender || '').toLowerCase() === 'female'
    || String(trial.assignedTeacher?.personalInfo?.gender || trial.assignedTeacher?.gender || '').toLowerCase() === 'female';
  const section = isFemale ? 'ladies' : 'men_children';
  const programParam = trial.assessment?.level === 'ijazah'
    ? 'ijazah'
    : trial.assessment?.recommendedTrack === 'kids_foundation'
      ? 'kids'
      : trial.assessment?.recommendedTrack === 'tajweed_ijazah'
        ? 'tajweed'
        : 'hifz';

  const shapeOption = (quote) => ({
    planKey: quote.plan.key,
    name: quote.plan.name,
    durationLabel: quote.plan.durationLabel,
    minStudents: quote.plan.minStudents,
    maxStudents: quote.plan.maxStudents,
    sessionCount: quote.sessionCount,
    currency: quote.currency,
    pricePerSessionMinor: quote.pricePerSessionMinor,
    totalAmountMinor: quote.totalAmountMinor,
  });

  return {
    currency: catalog.currency,
    region: catalog.region,
    countryCode: catalog.countryCode,
    regionLabel: catalog.regionLabel,
    localCurrencyHint: catalog.localCurrencyHint || null,
    section,
    programParam,
    recommendedPlan: shapeOption(primaryQuote),
    alternativePlan: shapeOption(alternativeQuote),
  };
}

function buildPostTrialWhatsappSummary({ trial, reportUrl, closingOffer = null, locale = 'ar' } = {}) {
  if (!trial) return '';
  const studentName = String(trial.studentName || (locale === 'ar' ? 'الطالب' : 'Student')).trim();
  const teacherName = String(
    trial.assignedTeacher?.personalInfo?.fullName
    || trial.assignedTeacher?.user?.name
    || trial.assignedTeacher?.name
    || ''
  ).trim();
  const levelKey = trial.assessment?.level || 'beginner';
  const trackKey = trial.assessment?.recommendedTrack || trial.preferredTrack || 'memorization';
  const strengths = String(trial.assessment?.strengths || '').trim();
  const notes = String(trial.assessment?.notes || '').trim();
  const milestone = String(trial.assessment?.nextMilestone || '').trim();
  const effectiveOffer = closingOffer || buildPostTrialClosingOffer({
    trial,
    countryCode: resolveCountryCodeForTrial(trial, 'EG'),
  });
  const offerLine = formatClosingOfferLine(effectiveOffer, locale);

  if (locale !== 'ar') {
    return [
      `Assalamu alaikum — Trial Assessment Report for ${studentName} (Wahy Wa Namaa Academy)`,
      teacherName ? `Tutor: ${teacherName}` : '',
      `Assessed Level: ${levelKey} | Recommended Track: ${trackKey}`,
      strengths ? `Observed Strengths: ${strengths}` : '',
      milestone ? `First 30-Day Goal: ${milestone}` : '',
      offerLine,
      notes ? `Tutor Notes: ${notes}` : '',
      reportUrl ? `View full report & subscribe with one click:\n${reportUrl}` : '',
    ].filter(Boolean).join('\n');
  }

  return [
    `السلام عليكم ورحمة الله وبركاته 🌟`,
    `تم بحمد الله إتمام الحصة التجريبية للطالب/ة: *${studentName}* في أكاديمية وَحْيٌ وَنَمَاء.`,
    teacherName ? `• المعلّم: ${teacherName}` : '',
    `• المستوى المحدّد: ${LEVEL_LABELS_AR[levelKey] || levelKey}`,
    `• المسار المقترح: ${TRACK_LABELS_AR[trackKey] || trackKey}`,
    strengths ? `• أبرز نقاط التميّز: ${strengths}` : '',
    milestone ? `• هدف الشهر الأول: ${milestone}` : '',
    offerLine,
    notes ? `• ملاحظة المعلّم: ${notes}` : '',
    reportUrl ? `\n📄 رابط التقرير الكامل وإكمال الاشتراك مباشرة بضغطة واحدة:\n${reportUrl}` : '',
  ].filter(Boolean).join('\n');
}

function sanitizeTrialForVisitor(item) {
  if (!item || typeof item !== 'object') return null;
  const raw = typeof item.toObject === 'function' ? item.toObject() : { ...item };
  let assignedTeacher = null;
  if (raw.assignedTeacher && typeof raw.assignedTeacher === 'object') {
    const gender = String(raw.assignedTeacher.personalInfo?.gender || '').toLowerCase();
    const isFemale = gender === 'female' || gender === 'women';
    assignedTeacher = {
      _id: raw.assignedTeacher._id,
      slug: raw.assignedTeacher.slug || '',
      name: raw.assignedTeacher.personalInfo?.fullName || raw.assignedTeacher.user?.name || 'معلّم معتمد',
      gender: isFemale ? 'female' : (gender || 'male'),
      avatar: isFemale ? '' : (raw.assignedTeacher.media?.profilePhoto || raw.assignedTeacher.user?.avatar || ''),
      country: raw.assignedTeacher.personalInfo?.country || '',
      ijazaType: raw.assignedTeacher.quranInfo?.ijazaType || '',
      rating: raw.assignedTeacher.rating || { average: 0, count: 0 },
    };
  }
  let scheduledSession = null;
  if (raw.scheduledSession && typeof raw.scheduledSession === 'object') {
    scheduledSession = {
      _id: raw.scheduledSession._id,
      scheduledAt: raw.scheduledSession.scheduledAt,
      duration: raw.scheduledSession.duration || 30,
      status: raw.scheduledSession.status,
      timezone: raw.scheduledSession.timezone || raw.preferredTimezone || 'Africa/Cairo',
    };
  }
  const rawAssessment = raw.assessment && typeof raw.assessment === 'object' ? raw.assessment : null;
  const assessment = rawAssessment && (rawAssessment.evaluatedAt || rawAssessment.level || rawAssessment.notes)
    ? {
        level: rawAssessment.level || '',
        recommendedTrack: rawAssessment.recommendedTrack || raw.preferredTrack || 'memorization',
        recommendedPlanKey: rawAssessment.recommendedPlanKey || '',
        recommendedSessionsPerMonth: Number(rawAssessment.recommendedSessionsPerMonth || 8),
        strengths: rawAssessment.strengths || '',
        nextMilestone: rawAssessment.nextMilestone || '',
        notes: rawAssessment.notes || '',
        evaluatedAt: rawAssessment.evaluatedAt || null,
      }
    : null;
  return {
    _id: raw._id,
    referenceNumber: raw.referenceNumber || '',
    studentName: raw.studentName,
    guardianName: raw.guardianName || '',
    gender: raw.gender || 'male',
    preferredTrack: raw.preferredTrack,
    preferredDay: raw.preferredDay || '',
    preferredTimeSlot: raw.preferredTimeSlot || '',
    preferredTimeExact: raw.preferredTimeExact || '',
    preferredTimezone: raw.preferredTimezone || 'Africa/Cairo',
    requestedSlotIso: raw.requestedSlotIso || null,
    scheduleMode: raw.scheduleMode || 'academy_match',
    status: raw.status || 'pending',
    createdAt: raw.createdAt,
    lastNegotiationAt: raw.lastNegotiationAt || null,
    lastNegotiationSender: raw.lastNegotiationSender || '',
    negotiationEscalatedAt: raw.negotiationEscalatedAt || null,
    negotiationMessages: Array.isArray(raw.negotiationMessages) ? raw.negotiationMessages : [],
    sla: computeNegotiationSla(raw),
    assignedTeacher,
    scheduledSession,
    assessment,
  };
}

// Resolve the platform student account for a trial request.
// OPS-11: previously this only looked at `trial.studentUser`, so a trial whose
// student already had an account (same email/phone) could create a duplicate.
async function findStudentUserForTrial(trial) {
  if (trial?.studentUser) {
    const linked = await User.findById(trial.studentUser);
    if (linked && linked.role === 'student') return linked;
  }

  const email = String(trial?.email || '').trim().toLowerCase();
  if (email) {
    const byEmail = await User.findOne({ email, role: 'student' });
    if (byEmail) return byEmail;
  }

  const rawPhone = String(trial?.whatsappPhone || trial?.phone || '').trim();
  if (rawPhone) {
    const normalized = normalizeStoredPhone(rawPhone);
    const phoneFilter = [{ phone: rawPhone }];
    if (normalized) phoneFilter.push({ phoneNormalized: normalized });
    const byPhone = await User.findOne({ role: 'student', $or: phoneFilter });
    if (byPhone) return byPhone;
  }

  return null;
}

/* ------------------------------------------------------- early lead drafts */

const TRIAL_DRAFT_SECTIONS = new Set(['men_children', 'ladies']);

function sanitizeDraftText(value, maxLength) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

/**
 * Mark the step-1 drafts that belong to this submission as `converted`, so an
 * abandoned-lead report never counts a completed booking twice.
 *
 * Matched by visitor id first, then by the normalized WhatsApp digits. It is
 * deliberately best-effort: a bookkeeping row must never fail a real booking.
 */
async function markTrialDraftConverted({ visitorId, whatsappPhone, leadId } = {}) {
  if (!canPersistDraft(GuardianDraft, 'updateMany')) return 0;
  try {
    const conditions = [];
    const visitor = sanitizeDraftText(visitorId, 80);
    if (visitor) conditions.push({ visitorId: visitor });

    const rawPhone = String(whatsappPhone || '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length >= 8) {
      const variants = [...new Set([
        rawPhone,
        rawPhone.startsWith('+') ? rawPhone : `+${digits}`,
        digits,
      ].filter(Boolean))];
      conditions.push({ whatsapp: { $in: variants } });
      conditions.push({ phone: { $in: variants } });
    }

    if (conditions.length === 0) return 0;

    const result = await GuardianDraft.updateMany(
      { form: 'free-trial', status: { $ne: 'converted' }, $or: conditions },
      { $set: { status: 'converted', convertedLeadId: leadId || null, updatedAt: new Date() } },
    );
    return Number(result?.modifiedCount || result?.nModified || 0);
  } catch (error) {
    console.warn('[trials] draft conversion failed:', error?.message || error);
    return 0;
  }
}

// @route   POST /api/trials/draft
// @desc    Save the step-1 lead draft of the public free-trial funnel (name + WhatsApp + section)
// @access  Public (strictly rate limited; echoes nothing about existing accounts)
router.post('/draft', trialDraftLimiter, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    const visitorId = sanitizeDraftText(body.visitorId, 80);
    if (visitorId.length < 6) {
      return res.status(400).json({
        error: 'معرّف الزائر مطلوب',
        code: 'TRIAL_DRAFT_VISITOR_REQUIRED',
      });
    }

    const studentName = sanitizeDraftText(body.studentName || body.name, 100);
    if (studentName.length < 2) {
      return res.status(400).json({
        error: 'اسم الطالب مطلوب (حرفان على الأقل)',
        code: 'TRIAL_DRAFT_NAME_REQUIRED',
      });
    }

    const whatsapp = String(body.whatsappPhone || body.whatsapp || body.phone || '')
      .replace(/[^\d+]/g, '');
    if (whatsapp.replace(/\D/g, '').length < 8) {
      return res.status(400).json({
        error: 'رقم واتساب صحيح مطلوب',
        code: 'TRIAL_DRAFT_WHATSAPP_INVALID',
      });
    }

    const section = sanitizeDraftText(body.section, 24).toLowerCase();
    if (!TRIAL_DRAFT_SECTIONS.has(section)) {
      return res.status(400).json({
        error: 'يرجى تحديد القسم (أبناء ورجال / نساء)',
        code: 'TRIAL_DRAFT_SECTION_INVALID',
      });
    }

    // Without a live database there is nothing to persist — the funnel keeps working.
    if (!canPersistDraft(GuardianDraft, 'findOneAndUpdate')) {
      return res.status(202).json({ ok: true, stored: false });
    }

    const utm = body.utm && typeof body.utm === 'object' ? body.utm : {};
    const setFields = {
      visitorId,
      sessionId: sanitizeDraftText(body.sessionId, 80),
      form: 'free-trial',
      path: sanitizeDraftText(body.path, 60) || '/free-trial',
      locale: sanitizeDraftText(body.locale, 12).toLowerCase() || 'ar',
      phone: whatsapp,
      whatsapp,
      studentName,
      section,
      step: 1,
      hasName: true,
      hasChildAge: Boolean(body.hasChildAge),
      status: 'typing',
      updatedAt: new Date(),
      utm: {
        source: sanitizeDraftText(utm.source, 120),
        medium: sanitizeDraftText(utm.medium, 120),
        campaign: sanitizeDraftText(utm.campaign, 120),
        content: sanitizeDraftText(utm.content, 120),
      },
    };

    await GuardianDraft.findOneAndUpdate(
      { visitorId, form: 'free-trial' },
      { $set: setFields, $setOnInsert: { createdAt: new Date() } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    // Nothing about the visitor is echoed back: whether an account already exists
    // for this WhatsApp number must not be inferable from a public endpoint.
    return res.status(202).json({ ok: true, stored: true });
  } catch (error) {
    return res.status(500).json({
      error: 'تعذر حفظ البيانات مؤقتاً',
      code: 'TRIAL_DRAFT_SAVE_FAILED',
    });
  }
});

// @route   POST /api/trials
// @desc    Public trial booking funnel (No login required; links the account when signed in)
// @access  Public
async function createTrialRequest(req, res) {
  try {
    if (isHoneypotTriggered(req.body)) {
      return res.status(201).json({
        success: true,
        message: 'تم استقبال طلب الحصة التجريبية المجانية بنجاح! سيتواصل معك منسق الأكاديمية عبر الواتساب لتأكيد الموعد.',
      });
    }

    const booking = resolveTrialBookingFields(req.body);
    const {
      studentName,
      whatsappPhone,
      phone,
      whatsapp,
      email,
      preferredTrack,
      country,
      city,
      notes,
      visitorId,
      sessionId,
    } = req.body;
    const guardianName = booking.guardianName || req.body.guardianName;
    const age = booking.age || req.body.age;
    const gender = booking.gender || req.body.gender;
    const preferredTeacherGender = booking.preferredTeacherGender || req.body.preferredTeacherGender;

    // Strict validation
    if (!studentName || !studentName.trim()) {
      return res.status(400).json({ error: 'اسم الطالب مطلوب' });
    }

    const rawWhatsApp = whatsappPhone || whatsapp || phone;
    if (!rawWhatsApp || !String(rawWhatsApp).trim()) {
      return res.status(400).json({ error: 'رقم الواتساب مطلوب للتواصل وإرسال رابط الحصة' });
    }

    const cleanWhatsApp = normalizePhone(rawWhatsApp);
    if (cleanWhatsApp.replace(/\D/g, '').length < 8) {
      return res.status(400).json({ error: 'يرجى إدخال رقم واتساب صحيح يبدأ بكود الدولة' });
    }

    if (!gender || !['male', 'female'].includes(gender)) {
      return res.status(400).json({ error: 'يرجى تحديد جنس الطالب بدقة (male أو female)' });
    }

    const parsedAge = parseInt(age, 10);
    if (!parsedAge || parsedAge < 4 || parsedAge > 100) {
      return res.status(400).json({ error: 'يجب أن يكون عمر الطالب بين 4 سنوات و 100 سنة' });
    }

    const cleanGuardianName = String(guardianName || '').trim();
    if (parsedAge < 18 && cleanGuardianName.length < 2) {
      return res.status(400).json({
        error: 'اسم ولي الأمر مطلوب للطلاب أقل من 18 سنة'
      });
    }

    const intent = resolveTrialIntent(req.body);
    if (intent.error) return res.status(400).json({ error: intent.error, code: 'INVALID_TRIAL_INTENT' });

    const extraCheck = normalizeAdditionalLearners(req.body.additionalLearners, intent.fields.learningGoal);
    if (extraCheck.error) {
      return res.status(400).json({ error: extraCheck.error, code: 'INVALID_ADDITIONAL_LEARNERS' });
    }
    const additionalLearners = extraCheck.learners;
    const rawFamilyMode = String(req.body.familyStudyMode || '').trim();
    const familyStudyMode = additionalLearners.length > 0 && VALID_FAMILY_STUDY_MODES.has(rawFamilyMode)
      ? (rawFamilyMode || 'separate')
      : '';
    const familyGroupId = additionalLearners.length > 0 ? generateFamilyGroupId() : '';

    const validTeacherGenders = ['male', 'female', 'any'];
    const teacherGender = validTeacherGenders.includes(preferredTeacherGender) ? preferredTeacherGender : 'any';

    const { preferredTimeSlot, preferredDay, preferredDate, preferredTimeExact, preferredTimezone } = resolvePreferredSchedule(req.body);
    const bookingStage = req.body.bookingStage === 'contact_captured' ? 'contact_captured' : 'completed';
    const currentLevel = String(req.body.currentLevel || '').trim().slice(0, 40);
    const referenceNumber = generateTrialReference();
    const rawTeacherId = String(req.body.teacherId || req.body.preferredTeacherId || '').trim();

    if (isMockMode && !isDBConnected()) {
      const existingMock = bookingStage === 'contact_captured' && !rawTeacherId
        ? MOCK_TRIALS.find((t) =>
            t.whatsappPhone === cleanWhatsApp
            && t.studentName === studentName.trim()
            && t.bookingStage === 'contact_captured'
            && t.status === 'pending'
          )
        : null;
      if (existingMock) {
        Object.assign(existingMock, {
          guardianName: cleanGuardianName,
          age: parsedAge,
          gender,
          ...intent.fields,
          enrollmentSection: booking.enrollmentSection,
          preferredTeacherGender: teacherGender,
          guardianMaleTeacherConsent: booking.guardianMaleTeacherConsent,
          beneficiaryRelation: booking.beneficiaryRelation,
          giftRecipientRelation: booking.giftRecipientRelation,
          wantsGiftCard: booking.wantsGiftCard,
          preferredTimezone,
          additionalLearners,
          familyStudyMode,
          ...(familyGroupId && !existingMock.familyGroupId ? { familyGroupId } : {}),
        });
        return res.status(200).json({
          success: true,
          resumed: true,
          trialId: existingMock._id,
          referenceNumber: existingMock.referenceNumber || referenceNumber,
          completionToken: signTrialCompletionToken(existingMock._id),
          trial: existingMock,
        });
      }

      const mockTrialId = 'mock-trial-' + Date.now();
      const mockDirectSession = rawTeacherId
        ? {
            _id: 'mock-session-direct-' + Date.now(),
            teacher: rawTeacherId,
            type: 'trial',
            status: 'pending',
            scheduledAt: req.body.scheduledAt
              ? new Date(req.body.scheduledAt)
              : (preferredDate || new Date(Date.now() + 86400000)),
            duration: 30,
            timezone: preferredTimezone,
          }
        : undefined;
      const mockObj = {
        _id: mockTrialId,
        studentName: studentName.trim(),
        guardianName: cleanGuardianName,
        whatsappPhone: cleanWhatsApp,
        age: parsedAge,
        gender,
        ...intent.fields,
        enrollmentSection: booking.enrollmentSection,
        preferredTeacherGender: teacherGender,
        guardianMaleTeacherConsent: booking.guardianMaleTeacherConsent,
        beneficiaryRelation: booking.beneficiaryRelation,
        giftRecipientRelation: booking.giftRecipientRelation,
        wantsGiftCard: booking.wantsGiftCard,
        preferredTimeSlot,
        preferredTimeExact,
        preferredTimezone,
        preferredDay,
        preferredDate,
        bookingStage: rawTeacherId ? 'completed' : bookingStage,
        additionalLearners,
        familyStudyMode,
        familyGroupId,
        familySplitDone: false,
        currentLevel,
        referenceNumber,
        assignedTeacher: rawTeacherId || undefined,
        scheduledSession: mockDirectSession,
        studentUser: req.user?.role === 'student' ? req.user.id : undefined,
        submittedBy: req.user?.id,
        status: rawTeacherId ? 'scheduled' : 'pending',
        createdAt: new Date().toISOString()
      };
      MOCK_TRIALS.unshift(mockObj);
      return res.status(201).json({
        success: true,
        directTeacherAssigned: Boolean(rawTeacherId),
        message: rawTeacherId
          ? 'تم إرسال طلب الحصة التجريبية مباشرة إلى المعلم المختار بنجاح! سيصلك إشعار فور تأكيد الموعد.'
          : 'تم استقبال طلب الحصة التجريبية المجانية بنجاح! سيتواصل معك منسق الأكاديمية عبر الواتساب لتأكيد الموعد.',
        trialId: mockTrialId,
        referenceNumber,
        completionToken: signTrialCompletionToken(mockTrialId),
        trial: mockObj,
        ...(mockDirectSession ? { session: mockDirectSession } : {}),
      });
    }

    // Link the request to the signed-in account (student directly, guardian as submitter).
    const signedInId = req.user?.id && isObjectIdLike(req.user.id) ? req.user.id : undefined;

    // Teacher share-link attribution (e.g. /t/:slug?ref=slug -> /free-trial?referralSlug=slug)
    const rawReferralSlug = String(req.body?.referralSlug || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, 80);
    let referralTeacherId = null;
    if (rawReferralSlug && rawReferralSlug.length >= 3 && Teacher.findOne) {
      try {
        const refTeacher = await Teacher.findOne({
          slug: rawReferralSlug,
          status: 'approved',
          isVerified: true,
        }).select('_id').lean();
        if (refTeacher?._id) referralTeacherId = refTeacher._id;
      } catch { /* best-effort attribution */ }
    }

    // Student / Guardian referral-code attribution (e.g. /free-trial?ref=CODE)
    const rawReferralCode = String(req.body?.referralCode || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 24);
    let verifiedReferralCode = '';
    let referredByUserId = null;
    if (rawReferralCode && rawReferralCode.length >= 4 && User.findOne) {
      try {
        const refUser = await User.findOne({
          referralCode: rawReferralCode,
          isActive: true,
        }).select('_id referralCode').lean();
        if (refUser?._id && String(refUser._id) !== String(signedInId || '')) {
          verifiedReferralCode = refUser.referralCode || rawReferralCode;
          referredByUserId = refUser._id;
        }
      } catch { /* best-effort referral attribution */ }
    }

    // Direct-to-Teacher Flow: when the student/guardian explicitly selects a teacher,
    // route the trial session straight to that teacher without requiring admin assignment,
    // and send Administration an informational (FYI) notification only.
    if (rawTeacherId) {
      if (!isObjectIdLike(rawTeacherId)) {
        return res.status(400).json({ error: 'معرف المعلم المختار غير صالح', code: 'INVALID_TEACHER_ID' });
      }
      const chosenTeacher = await Teacher.findOne({
        _id: rawTeacherId,
        status: 'approved',
        isVerified: true,
      }).populate('user', 'name email');

      if (!chosenTeacher) {
        return res.status(404).json({ error: 'المعلم المختار غير موجود أو غير متاح حالياً' });
      }

      if (intent.fields.learningGoal === 'ijaza' && !teacherIsIjazahCertified(chosenTeacher)) {
        return res.status(400).json({
          error: 'جلسة الإجازة تُسند فقط إلى معلم أو معلمة مجازين.',
          code: 'IJAZAH_TEACHER_REQUIRED',
        });
      }

      const linkedStudentDoc = signedInId && req.user?.role === 'student'
        ? await User.findById(signedInId).select('gender age enrollmentSection')
        : null;

      const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
      try {
        assertGenderAndAgeCompatibility({
          student: {
            gender: linkedStudentDoc?.gender || gender,
            age: linkedStudentDoc?.age ?? parsedAge,
          },
          teacher: chosenTeacher,
          section: linkedStudentDoc?.enrollmentSection || null,
          guardianMaleTeacherConsent: booking.guardianMaleTeacherConsent,
          enforceGirlGuardianConsent: true,
        });
      } catch (sgErr) {
        return res.status(sgErr?.status || 403).json({
          error: String(sgErr?.publicMessage || sgErr?.message || 'لا يتوافق هذا الاختيار مع ضوابط الخصوصية والأمان بالأكاديمية'),
          code: sgErr?.code || 'SAFEGUARDING_VALIDATION_FAILED',
        });
      }

      const resolvedTimezone = safeTimeZone(
        req.body.timezone || chosenTeacher.availabilityTimezone || 'Africa/Cairo'
      );

      const loadActiveCirclesForTrial = async (teacherId) => {
        if (!teacherId) return [];
        if (!mongoose.connection?.db && GroupCircle.find === mongoose.Model.find) return [];
        try {
          const q = GroupCircle.find({ teacher: teacherId, status: { $in: ['active', 'full'] } });
          const sel = q && typeof q.select === 'function' ? q.select('_id name schedule timezone') : q;
          const resCircles = sel && typeof sel.lean === 'function' ? sel.lean() : sel;
          const rows = await resCircles;
          return Array.isArray(rows) ? rows : [];
        } catch {
          return [];
        }
      };

      const [activeSessions, activeCircles] = await Promise.all([
        Session.find({
          teacher: chosenTeacher._id,
          status: { $in: ['pending', 'accepted', 'completed'] },
        }).select('scheduledAt duration'),
        loadActiveCirclesForTrial(chosenTeacher._id),
      ]);

      const rules = normalizeAvailabilityRules(chosenTeacher.availabilityRules);

      let sessionDate = null;
      if (req.body.scheduledAt) {
        sessionDate = parseRequestedDateTime(req.body.scheduledAt, resolvedTimezone);
        if (!sessionDate || sessionDate.getTime() <= Date.now()) {
          return res.status(400).json({
            error: 'يرجى اختيار موعد مستقبلي صحيح للحصة التجريبية',
            code: 'INVALID_SESSION_TIME',
          });
        }
        const availability = teacherAvailabilityDecision(chosenTeacher, sessionDate, 30);
        if (!availability.allowed) {
          const availCode = availability.code || 'TEACHER_UNAVAILABLE';
          const availMessages = {
            TEACHER_ON_VACATION: 'المعلم في إجازة مؤقتة خلال هذا التاريخ — يرجى اختيار موعد آخر',
            TEACHER_DATE_BLOCKED: 'المعلم غير متاح في هذا التاريخ المحدد — يرجى اختيار يوم آخر',
            BOOKING_MIN_NOTICE: `يجب الحجز قبل الموعد بـ ${availability.minNoticeHours || 1} ساعة على الأقل`,
          };
          return res.status(409).json({
            error: availMessages[availCode] || 'هذا الموعد خارج أوقات توفر المعلم المختار — يرجى اختيار وقت آخر',
            code: availCode,
          });
        }
        if (rules.maxDailySessions > 0) {
          const teacherTz = safeTimeZone(chosenTeacher.availabilityTimezone);
          const localDayKey = localDateString(zonedParts(sessionDate, teacherTz));
          const bookedCount = countSessionsOnLocalDate(activeSessions, localDayKey, teacherTz);
          if (bookedCount >= rules.maxDailySessions) {
            return res.status(409).json({
              error: 'اكتمل الحد الأقصى لحصص المعلم في هذا اليوم — يرجى اختيار يوم آخر',
              code: 'TEACHER_DAILY_CAP_REACHED',
            });
          }
        }
        const hasConflict = (activeSessions || []).some((s) =>
          overlaps(sessionDate, 30, s.scheduledAt, s.duration || 60, rules.bufferMinutes)
        );
        if (hasConflict) {
          return res.status(409).json({
            error: rules.bufferMinutes > 0
              ? `هذا الموعد يتعارض مع حصة أخرى أو فترة الراحة (${rules.bufferMinutes} دقيقة) لدى المعلم`
              : 'هذا الموعد محجوز بالفعل لدى المعلم — يرجى اختيار موعد آخر',
            code: 'TEACHER_SLOT_CONFLICT',
          });
        }
        if (conflictsWithGroupCircles(activeCircles, sessionDate, 30, rules.bufferMinutes)) {
          return res.status(409).json({
            error: 'هذا الموعد يتعارض مع موعد حلقة جماعية منتظمة لدى المعلم',
            code: 'TEACHER_CIRCLE_CONFLICT',
          });
        }
      } else {
        // Auto-select the nearest open slot for this teacher matching preferredDate / preferredTimeSlot
        const hasConfiguredAvailability =
          Array.isArray(chosenTeacher.availability) && chosenTeacher.availability.length > 0;
        const hasBookingRules = Boolean(
          rules.vacationMode.enabled
          || rules.maxDailySessions > 0
          || (Array.isArray(chosenTeacher.availabilityOverrides) && chosenTeacher.availabilityOverrides.length > 0)
        );
        if (hasConfiguredAvailability || hasBookingRules) {
          const generated = generateTeacherSlotStarts(chosenTeacher, {
            days: 14,
            intervalMinutes: 30,
            durationMinutes: 30,
            existingSessions: activeSessions || [],
            groupCircles: activeCircles || [],
          });
          if (generated.length > 0) {
            const targetDateKey = preferredDate
              ? preferredDate.toISOString().slice(0, 10)
              : '';
            const sameDay = targetDateKey
              ? generated.find((slot) => slot.teacherLocalDate === targetDateKey)
              : null;
            sessionDate = (sameDay || generated[0]).startsAt;
          } else {
            return res.status(409).json({
              error: rules.vacationMode.enabled
                ? 'المعلم في إجازة مؤقتة ولا توجد مواعيد متاحة خلال الـ 14 يوماً القادمة — يرجى اختيار معلم آخر أو موعد بعد الإجازة'
                : 'لا توجد مواعيد متاحة لدى المعلم المختار خلال الـ 14 يوماً القادمة — يرجى اختيار معلم آخر',
              code: rules.vacationMode.enabled ? 'TEACHER_ON_VACATION' : 'NO_AVAILABLE_SLOTS',
              vacationMode: rules.vacationMode,
            });
          }
        }
        if (!sessionDate) {
          const fallbackHour =
            preferredTimeSlot === 'morning' ? 10 : preferredTimeSlot === 'afternoon' ? 15 : 19;
          const baseDay = preferredDate && preferredDate.getTime() > Date.now()
            ? new Date(preferredDate)
            : new Date(Date.now() + 24 * 60 * 60 * 1000);
          baseDay.setUTCHours(fallbackHour, 0, 0, 0);
          if (baseDay.getTime() <= Date.now() + 30 * 60 * 1000) {
            baseDay.setUTCDate(baseDay.getUTCDate() + 1);
          }
          // Shift by 30m increments if occupied
          for (let attempt = 0; attempt < 8; attempt += 1) {
            const candidate = new Date(baseDay.getTime() + attempt * 30 * 60 * 1000);
            const occupied = (activeSessions || []).some((s) =>
              overlaps(candidate, 30, s.scheduledAt, s.duration || 60, rules.bufferMinutes)
            ) || conflictsWithGroupCircles(activeCircles, candidate, 30, rules.bufferMinutes);
            if (!occupied) {
              sessionDate = candidate;
              break;
            }
          }
          if (!sessionDate) {
            sessionDate = new Date(Date.now() + 26 * 60 * 60 * 1000);
          }
        }
      }

      const directSession = await Session.create({
        teacher: chosenTeacher._id,
        student: signedInId && req.user?.role === 'student' ? signedInId : undefined,
        type: 'trial',
        status: 'pending',
        scheduledAt: sessionDate,
        duration: 30,
        timezone: resolvedTimezone,
        agreedHourlyRate: Number(chosenTeacher.hourlyRate || 50),
        notes: notes ? String(notes).slice(0, 1500) : ('حصة تجريبية للطالب: ' + studentName.trim()),
      });

      const directTrial = new TrialRequest({
        studentName: studentName.trim(),
        guardianName: cleanGuardianName,
        whatsappPhone: cleanWhatsApp,
        phone: phone ? normalizePhone(phone) : cleanWhatsApp,
        email: email ? String(email).toLowerCase().trim() : '',
        age: parsedAge,
        gender,
        ...intent.fields,
        referralSlug: rawReferralSlug || '',
        referralTeacher: referralTeacherId || undefined,
        referralCode: verifiedReferralCode || '',
        referredByUser: referredByUserId || undefined,
        preferredTeacherGender: chosenTeacher.personalInfo?.gender || teacherGender,
        guardianMaleTeacherConsent: booking.guardianMaleTeacherConsent,
        country: country || 'مصر',
        city: city || 'القاهرة',
        preferredDate: sessionDate,
        preferredTimeSlot,
        preferredDay,
        currentLevel,
        referenceNumber,
        assignedTeacher: chosenTeacher._id,
        scheduledSession: directSession._id,
        studentUser: signedInId && req.user?.role === 'student' ? signedInId : undefined,
        submittedBy: signedInId,
        status: 'scheduled',
        beneficiaryRelation: booking.beneficiaryRelation,
        giftRecipientRelation: booking.giftRecipientRelation,
        wantsGiftCard: booking.wantsGiftCard,
        enrollmentSection: booking.enrollmentSection,
        utmSource: booking.utmSource,
        utmMedium: booking.utmMedium,
        utmCampaign: booking.utmCampaign,
        utmContent: booking.utmContent,
        fbclid: booking.fbclid,
        ttclid: booking.ttclid,
        gclid: booking.gclid,
        metaEventId: booking.metaEventId,
      });

      await directTrial.save();
      if (referralTeacherId && Teacher.updateOne) {
        Teacher.updateOne({ _id: referralTeacherId }, { $inc: { 'portfolioStats.referralTrialsCount': 1 } }).catch(() => {});
      }
      enqueueMetaLeadEvent({
        eventId: booking.metaEventId,
        phone: cleanWhatsApp,
        firstName: studentName,
        eventSourceUrl: req.body.eventSourceUrl,
        fbp: booking.fbp,
        fbc: booking.fbc,
        clientIp: req.ip,
        userAgent: req.get('user-agent'),
      });

      try {
        await linkVisitToLead({
          visitorId,
          sessionId,
          leadType: 'trial',
          leadId: directTrial._id,
          userId: signedInId,
          phone: cleanWhatsApp,
          whatsapp: cleanWhatsApp,
          email: email ? String(email).toLowerCase().trim() : '',
          name: guardianName || studentName,
          req,
        });
      } catch (linkError) {
        console.warn('[analytics] trial identity link failed:', linkError?.message || linkError);
      }

      await markTrialDraftConverted({
        visitorId,
        whatsappPhone: cleanWhatsApp,
        leadId: directTrial._id,
      });

      const teacherUserId = chosenTeacher.user?._id || chosenTeacher.user;
      const teacherName = chosenTeacher.personalInfo?.fullName || chosenTeacher.user?.name || 'المعلم';
      const localWhen = sessionDate.toLocaleString('ar-EG', { timeZone: resolvedTimezone });

      if (teacherUserId) {
        notifyTeacherForSessionRequest(directSession, teacherUserId).catch((notifyErr) =>
          console.warn('Direct trial teacher notification error:', notifyErr.message)
        );
      }

      notifyAdmins({
        type: 'system',
        title: {
          ar: 'إشعار محاضرة تجريبية مباشرة (للعلم)',
          en: 'Direct trial class booked (FYI)',
        },
        message: {
          ar: `اختار الطالب ${directTrial.studentName} المعلم ${teacherName} مباشرة لحصة تجريبية في موعد ${localWhen} (${resolvedTimezone}) — أُرسلت للمعلم مباشرة ولا تتطلب تعيين معلم من الإدارة.`,
          en: `${directTrial.studentName} booked a trial directly with ${teacherName} for ${sessionDate.toISOString()} — routed directly to the teacher.`,
        },
        data: { trialId: directTrial._id, session: directSession._id, actionUrl: '/admin/trials' },
        priority: 'medium',
      }).catch((notifyErr) => console.warn('Direct trial admin notification error:', notifyErr.message));

      return res.status(201).json({
        success: true,
        directTeacherAssigned: true,
        message: `تم إرسال طلب الحصة التجريبية مباشرة إلى ${teacherName}! سيصلك إشعار فور تأكيد المعلم للموعد.`,
        trialId: directTrial._id,
        referenceNumber: directTrial.referenceNumber,
        trial: directTrial,
        session: directSession,
      });
    }

    // Smart deduplication: if the same learner/phone started a two-step lead within 24h
    // and hasn't finished selecting a slot yet, resume that exact record instead of duplicating it.
    if (bookingStage === 'contact_captured' && canPersistDraft(TrialRequest, 'findOne')) {
      const recentIncomplete = await TrialRequest.findOne({
        whatsappPhone: cleanWhatsApp,
        studentName: studentName.trim(),
        bookingStage: 'contact_captured',
        status: 'pending',
        createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      });
      if (recentIncomplete) {
        Object.assign(recentIncomplete, {
          guardianName: cleanGuardianName,
          age: parsedAge,
          gender,
          ...intent.fields,
          preferredTeacherGender: teacherGender,
          guardianMaleTeacherConsent: booking.guardianMaleTeacherConsent,
          beneficiaryRelation: booking.beneficiaryRelation,
          giftRecipientRelation: booking.giftRecipientRelation,
          wantsGiftCard: booking.wantsGiftCard,
          enrollmentSection: booking.enrollmentSection,
          preferredTimezone,
          additionalLearners,
          familyStudyMode,
          ...(familyGroupId && !recentIncomplete.familyGroupId ? { familyGroupId } : {}),
        });
        await recentIncomplete.save();
        return res.status(200).json({
          success: true,
          resumed: true,
          message: 'تم استكمال طلبك المحفوظ بنجاح.',
          trialId: recentIncomplete._id,
          referenceNumber: recentIncomplete.referenceNumber,
          completionToken: signTrialCompletionToken(recentIncomplete._id),
          trial: recentIncomplete,
        });
      }
    }

    const trial = new TrialRequest({
      studentName: studentName.trim(),
      guardianName: cleanGuardianName,
      whatsappPhone: cleanWhatsApp,
      phone: phone ? normalizePhone(phone) : cleanWhatsApp,
      email: email ? String(email).toLowerCase().trim() : '',
      age: parsedAge,
      gender,
      ...intent.fields,
      referralSlug: rawReferralSlug || '',
      referralTeacher: referralTeacherId || undefined,
      referralCode: verifiedReferralCode || '',
      referredByUser: referredByUserId || undefined,
      preferredTeacherGender: teacherGender,
      guardianMaleTeacherConsent: booking.guardianMaleTeacherConsent,
      country: country || 'مصر',
      city: city || 'القاهرة',
      preferredDate,
      preferredTimeSlot,
      preferredTimeExact,
      preferredTimezone,
      preferredDay,
      bookingStage,
      additionalLearners,
      familyStudyMode,
      familyGroupId,
      familySplitDone: false,
      currentLevel,
      referenceNumber,
      studentUser: signedInId && req.user.role === 'student' ? signedInId : undefined,
      submittedBy: signedInId,
      status: 'pending',
      beneficiaryRelation: booking.beneficiaryRelation,
      giftRecipientRelation: booking.giftRecipientRelation,
      wantsGiftCard: booking.wantsGiftCard,
      enrollmentSection: booking.enrollmentSection,
      utmSource: booking.utmSource,
      utmMedium: booking.utmMedium,
      utmCampaign: booking.utmCampaign,
      utmContent: booking.utmContent,
      fbclid: booking.fbclid,
      ttclid: booking.ttclid,
      gclid: booking.gclid,
      metaEventId: booking.metaEventId,
    });

    await trial.save();
    if (referralTeacherId && Teacher.updateOne) {
      Teacher.updateOne({ _id: referralTeacherId }, { $inc: { 'portfolioStats.referralTrialsCount': 1 } }).catch(() => {});
    }
    enqueueMetaLeadEvent({
      eventId: booking.metaEventId,
      phone: cleanWhatsApp,
      firstName: studentName,
      eventSourceUrl: req.body.eventSourceUrl,
      fbp: booking.fbp,
      fbc: booking.fbc,
      clientIp: req.ip,
      userAgent: req.get('user-agent'),
    });

    try {
      await linkVisitToLead({
        visitorId,
        sessionId,
        leadType: 'trial',
        leadId: trial._id,
        userId: signedInId,
        phone: cleanWhatsApp,
        whatsapp: cleanWhatsApp,
        email: email ? String(email).toLowerCase().trim() : '',
        name: guardianName || studentName,
        req,
      });
    } catch (linkError) {
      console.warn('[analytics] trial identity link failed:', linkError?.message || linkError);
    }

    // The funnel succeeded: the step-1 draft is no longer an abandoned lead.
    await markTrialDraftConverted({
      visitorId,
      whatsappPhone: cleanWhatsApp,
      leadId: trial._id,
    });

    const totalFamilyCount = 1 + additionalLearners.length;
    const familyLabelAr = totalFamilyCount > 1 ? ` (طلب عائلي — ${totalFamilyCount} متعلّمين)` : '';
    const familyLabelEn = totalFamilyCount > 1 ? ` (family request — ${totalFamilyCount} learners)` : '';
    notifyAdmins({
      type: 'system',
      title: bookingStage === 'contact_captured'
        ? { ar: `طلب تجريبي جديد${familyLabelAr} (بانتظار الموعد)`, en: `New trial lead${familyLabelEn} (selecting slot)` }
        : { ar: `طلب حصة تجريبية جديد${familyLabelAr}`, en: `New trial class request${familyLabelEn}` },
      message: {
        ar: bookingStage === 'contact_captured'
          ? 'تم تسجيل بيانات ' + trial.studentName + familyLabelAr + ' (' + parsedAge + ' سنة) وهو في خطوة اختيار الموعد والمعلم.'
          : 'طلب حصة تجريبية جديد للطالب ' + trial.studentName + familyLabelAr + ' (' + parsedAge + ' سنة)',
        en: bookingStage === 'contact_captured'
          ? 'Trial contact captured for ' + trial.studentName + familyLabelEn + ' (age ' + parsedAge + '), selecting time & tutor.'
          : 'New trial class request for ' + trial.studentName + familyLabelEn + ' (age ' + parsedAge + ')',
      },
      data: { trialId: trial._id, actionUrl: '/admin/trials' },
      priority: 'high',
    }).catch((notifyErr) => console.warn('Trial admin notification error:', notifyErr.message));

    res.status(201).json({
      success: true,
      message: 'تم استقبال طلب الحصة التجريبية المجانية بنجاح! سيتواصل معك منسق الأكاديمية عبر الواتساب لتأكيد الموعد.',
      trialId: trial._id,
      referenceNumber: trial.referenceNumber,
      completionToken: signTrialCompletionToken(trial._id),
      trackingUrl: buildTrialTrackingUrl(trial._id),
      trial
    });
  } catch (error) {
    res.status(400).json({ error: 'فشل تسجيل طلب الحصة التجريبية' });
  }
}

router.post('/', publicTrialLimiter, readAccessTokenIfValid, createTrialRequest);

// @route   PATCH /api/trials/:id/preferences
// @desc    Complete step 3 of the progressive trial funnel (day, exact time, timezone, direct teacher slot or safe negotiation message)
// @access  Public (protected by short-lived HMAC completionToken bound to :id)
router.patch('/:id/preferences', trialFollowUpLimiter, async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const token = req.body?.completionToken || req.get('x-trial-completion-token');
    if (!verifyTrialCompletionToken(trialId, token)) {
      return res.status(401).json({
        error: 'انتهت صلاحية جلسة استكمال الطلب، يمكنك التواصل معنا مباشرة برقم الطلب.',
        code: 'INVALID_COMPLETION_TOKEN',
      });
    }

    const { preferredTimeSlot, preferredDay, preferredDate, preferredTimeExact, preferredTimezone } = resolvePreferredSchedule(req.body);
    const rawTeacherPref = String(req.body?.teacherPreference || '').trim();
    if (rawTeacherPref && !/^[a-zA-Z0-9_-]{1,80}$/.test(rawTeacherPref)) {
      return res.status(400).json({ error: 'معرّف المعلّم المفضّل غير صالح', code: 'INVALID_TEACHER_PREFERENCE' });
    }
    const rawMode = String(req.body?.scheduleMode || 'academy_match').trim();
    const scheduleMode = ['academy_match', 'teacher_slot', 'negotiate_with_teacher'].includes(rawMode)
      ? rawMode
      : 'academy_match';
    const learnerNote = String(req.body?.learnerNote || req.body?.notes || '').trim().slice(0, 400);
    const negotiationMessage = String(req.body?.negotiationMessage || '').trim().slice(0, 600);

    let parsedSlotDate = null;
    if (req.body?.requestedSlotIso) {
      const candidate = new Date(req.body.requestedSlotIso);
      if (!Number.isNaN(candidate.getTime())) parsedSlotDate = candidate;
    }

    if (scheduleMode === 'negotiate_with_teacher') {
      if (negotiationMessage.length < 3) {
        return res.status(400).json({
          error: 'اكتب رسالة قصيرة للمعلّم بالموعد المقترح المناسب لك',
          code: 'NEGOTIATION_MESSAGE_REQUIRED',
        });
      }
      const msgSafety = inspectChatSafety(negotiationMessage);
      if (!msgSafety.isSafe) {
        return res.status(400).json({ error: msgSafety.warning, code: 'CHAT_SAFETY_BLOCKED' });
      }
    }
    if (learnerNote && rawTeacherPref) {
      const noteSafety = inspectChatSafety(learnerNote);
      if (!noteSafety.isSafe) {
        return res.status(400).json({ error: noteSafety.warning, code: 'CHAT_SAFETY_BLOCKED' });
      }
    }

    if (isMockMode && !isDBConnected()) {
      const mockTrial = MOCK_TRIALS.find((t) => String(t._id) === trialId);
      if (!mockTrial) {
        return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
      }
      const { findMockTeacherById } = require('../mockStore');
      const mockTeacher = rawTeacherPref ? findMockTeacherById(rawTeacherPref) : null;
      if (mockTeacher) {
        if (mockTrial.learningGoal === 'ijaza' && !teacherIsIjazahCertified(mockTeacher)) {
          return res.status(400).json({
            error: 'جلسة الإجازة تُسند فقط إلى معلم أو معلمة مجازين.',
            code: 'IJAZAH_TEACHER_REQUIRED',
          });
        }
        const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
        try {
          assertGenderAndAgeCompatibility({
            student: { gender: mockTrial.gender, age: mockTrial.age },
            teacher: mockTeacher,
            section: mockTrial.enrollmentSection || null,
            guardianMaleTeacherConsent: Boolean(mockTrial.guardianMaleTeacherConsent),
            enforceGirlGuardianConsent: true,
          });
        } catch (sgErr) {
          return res.status(sgErr?.status || 403).json({
            error: String(sgErr?.publicMessage || sgErr?.message || 'لا يتوافق هذا المعلّم مع ضوابط الخصوصية والأمان'),
            code: sgErr?.code || 'SAFEGUARDING_VALIDATION_FAILED',
          });
        }
      }

      mockTrial.preferredTimeSlot = preferredTimeSlot;
      mockTrial.preferredTimeExact = preferredTimeExact;
      mockTrial.preferredTimezone = preferredTimezone;
      mockTrial.preferredDay = preferredDay;
      mockTrial.preferredDate = parsedSlotDate || preferredDate;
      mockTrial.requestedSlotIso = parsedSlotDate || undefined;
      mockTrial.scheduleMode = scheduleMode;
      mockTrial.teacherPreference = rawTeacherPref || undefined;
      mockTrial.bookingStage = 'completed';

      let directTeacherAssigned = false;
      if (scheduleMode === 'teacher_slot' && mockTeacher && parsedSlotDate) {
        mockTrial.assignedTeacher = mockTeacher._id;
        mockTrial.status = 'scheduled';
        mockTrial.scheduledSession = {
          _id: `mock-session-slot-${Date.now()}`,
          teacher: mockTeacher._id,
          type: 'trial',
          status: 'pending',
          scheduledAt: parsedSlotDate,
          duration: 30,
          timezone: preferredTimezone,
        };
        directTeacherAssigned = true;
      } else if (scheduleMode === 'negotiate_with_teacher') {
        if (mockTeacher) mockTrial.assignedTeacher = mockTeacher._id;
        if (!Array.isArray(mockTrial.negotiationMessages)) mockTrial.negotiationMessages = [];
        mockTrial.negotiationMessages.push({
          _id: `neg-${Date.now()}`,
          sender: 'visitor',
          senderName: mockTrial.guardianName || mockTrial.studentName,
          text: negotiationMessage,
          proposedDay: preferredDay,
          proposedTime: preferredTimeExact || preferredTimeSlot,
          proposedSlotIso: parsedSlotDate || undefined,
          actionKind: 'message',
          createdAt: new Date().toISOString(),
        });
        mockTrial.lastNegotiationAt = new Date().toISOString();
        mockTrial.lastNegotiationSender = 'visitor';
      }

      if (learnerNote) {
        const existingNotes = String(mockTrial.notes || '').trim();
        mockTrial.notes = existingNotes ? `${existingNotes}\nملاحظة المتعلّم — ${learnerNote}` : `ملاحظة المتعلّم — ${learnerNote}`;
      }
      return res.json({
        success: true,
        directTeacherAssigned,
        trialId: mockTrial._id,
        referenceNumber: mockTrial.referenceNumber,
        trackingUrl: buildTrialTrackingUrl(mockTrial._id),
        trial: mockTrial,
      });
    }

    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
    }

    const trial = await TrialRequest.findById(trialId);
    if (!trial) {
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }
    if (['cancelled', 'completed'].includes(trial.status)) {
      return res.status(409).json({ error: 'لا يمكن تعديل هذا الطلب بعد إغلاقه' });
    }

    let chosenTeacher = null;
    if (rawTeacherPref && isObjectIdLike(rawTeacherPref)) {
      chosenTeacher = await Teacher.findOne({
        _id: rawTeacherPref,
        status: 'approved',
        isVerified: true,
      }).populate('user', 'name email');
      if (chosenTeacher) {
        if (trial.learningGoal === 'ijaza' && !teacherIsIjazahCertified(chosenTeacher)) {
          return res.status(400).json({
            error: 'جلسة الإجازة تُسند فقط إلى معلم أو معلمة مجازين.',
            code: 'IJAZAH_TEACHER_REQUIRED',
          });
        }
        const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
        try {
          assertGenderAndAgeCompatibility({
            student: { gender: trial.gender, age: trial.age },
            teacher: chosenTeacher,
            section: trial.enrollmentSection || null,
            guardianMaleTeacherConsent: Boolean(trial.guardianMaleTeacherConsent),
            enforceGirlGuardianConsent: true,
          });
        } catch (sgErr) {
          return res.status(sgErr?.status || 403).json({
            error: String(sgErr?.publicMessage || sgErr?.message || 'لا يتوافق هذا المعلّم مع ضوابط الخصوصية والأمان'),
            code: sgErr?.code || 'SAFEGUARDING_VALIDATION_FAILED',
          });
        }
      }
    }

    trial.preferredTimeSlot = preferredTimeSlot;
    trial.preferredTimeExact = preferredTimeExact;
    trial.preferredTimezone = preferredTimezone;
    trial.preferredDay = preferredDay;
    if (parsedSlotDate) {
      trial.requestedSlotIso = parsedSlotDate;
      trial.preferredDate = parsedSlotDate;
    } else if (preferredDate) {
      trial.preferredDate = preferredDate;
    }
    trial.scheduleMode = scheduleMode;
    trial.teacherPreference = rawTeacherPref || undefined;
    trial.bookingStage = 'completed';

    if (learnerNote) {
      const tag = `ملاحظة المتعلّم — ${learnerNote}`;
      const existing = String(trial.notes || '').trim();
      if (!existing.includes(tag)) {
        trial.notes = existing ? `${existing}\n${tag}` : tag;
      }
    }

    let directTeacherAssigned = false;
    let directSession = null;
    const isSingleOrShared = !Array.isArray(trial.additionalLearners)
      || trial.additionalLearners.length === 0
      || trial.familyStudyMode === 'shared_siblings';

    // Direct slot booking straight into the teacher's dashboard requests inbox
    if (scheduleMode === 'teacher_slot' && chosenTeacher && parsedSlotDate && isSingleOrShared) {
      if (parsedSlotDate.getTime() <= Date.now()) {
        return res.status(400).json({ error: 'يرجى اختيار موعد مستقبلي متاح من جدول المعلّم', code: 'INVALID_SESSION_TIME' });
      }
      const availability = teacherAvailabilityDecision(chosenTeacher, parsedSlotDate, 30);
      if (!availability.allowed) {
        return res.status(409).json({
          error: 'هذا الموعد لم يعد متاحاً في جدول المعلّم — يمكنك اختيار ساعة أخرى أو اقتراح موعد بديل.',
          code: availability.code || 'TEACHER_UNAVAILABLE',
        });
      }
      const activeSessions = await Session.find({
        teacher: chosenTeacher._id,
        status: { $in: ['pending', 'accepted', 'completed'] },
      }).select('scheduledAt duration');
      const rules = normalizeAvailabilityRules(chosenTeacher.availabilityRules);
      const hasConflict = (activeSessions || []).some((s) =>
        overlaps(parsedSlotDate, 30, s.scheduledAt, s.duration || 60, rules.bufferMinutes)
      );
      if (hasConflict) {
        return res.status(409).json({
          error: 'هذا الموعد محجوز بالفعل لدى المعلّم — يرجى اختيار وقت آخر أو اقتراح موعد بديل.',
          code: 'TEACHER_SLOT_CONFLICT',
        });
      }

      directSession = await Session.create({
        teacher: chosenTeacher._id,
        student: trial.studentUser || undefined,
        type: 'trial',
        status: 'pending',
        scheduledAt: parsedSlotDate,
        duration: 30,
        timezone: preferredTimezone,
        agreedHourlyRate: Number(chosenTeacher.hourlyRate || 50),
        notes: learnerNote
          ? `حصة تجريبية للطالب: ${trial.studentName}\n${learnerNote}`
          : `حصة تجريبية للطالب: ${trial.studentName}`,
      });
      trial.assignedTeacher = chosenTeacher._id;
      trial.scheduledSession = directSession._id;
      trial.status = 'scheduled';
      directTeacherAssigned = true;

      const teacherUserId = chosenTeacher.user?._id || chosenTeacher.user;
      if (teacherUserId) {
        notifyTeacherForSessionRequest(directSession, teacherUserId).catch((err) =>
          console.warn('Direct slot trial teacher notify error:', err.message)
        );
      }
    } else if (scheduleMode === 'negotiate_with_teacher') {
      trial.negotiationMessages = Array.isArray(trial.negotiationMessages) ? trial.negotiationMessages : [];
      trial.negotiationMessages.push({
        sender: 'visitor',
        senderName: trial.guardianName || trial.studentName,
        text: negotiationMessage,
        proposedDay: preferredDay,
        proposedTime: preferredTimeExact || preferredTimeSlot,
        proposedSlotIso: parsedSlotDate || undefined,
        actionKind: 'message',
      });
      trial.lastNegotiationAt = new Date();
      trial.lastNegotiationSender = 'visitor';
      if (chosenTeacher) {
        trial.assignedTeacher = chosenTeacher._id;
        const teacherUserId = chosenTeacher.user?._id || chosenTeacher.user;
        if (teacherUserId) {
          notifyUser(teacherUserId, {
            type: 'system',
            title: { ar: 'اقتراح موعد بديل لحصة تجريبية', en: 'Alternate time proposed for a trial class' },
            message: {
              ar: `أرسل ${trial.guardianName || trial.studentName} اقتراح موعد بديل (${preferredDay || preferredTimeSlot}${preferredTimeExact ? ' · ' + preferredTimeExact : ''}): "${negotiationMessage.slice(0, 120)}"`,
              en: `${trial.guardianName || trial.studentName} proposed an alternate trial time: "${negotiationMessage.slice(0, 120)}"`,
            },
            data: { trialId: trial._id, actionUrl: '/teacher/dashboard?tab=requests' },
            priority: 'high',
          }).catch(() => {});
        }
      }
    }

    await trial.save();

    notifyAdmins({
      type: 'system',
      title: directTeacherAssigned
        ? { ar: 'حجز تجريبي مباشر على موعد المعلّم (للعلم)', en: 'Direct teacher slot trial booked (FYI)' }
        : scheduleMode === 'negotiate_with_teacher'
          ? { ar: 'طلب اقتراح موعد بديل وتنسيق مع معلّم', en: 'Trial schedule negotiation started' }
          : { ar: 'اكتمل اختيار الموعد لطلب تجريبي', en: 'Trial schedule preferences completed' },
      message: {
        ar: scheduleMode === 'negotiate_with_teacher'
          ? `اقترح ${trial.guardianName || trial.studentName} موعداً بديلاً (${preferredDay || preferredTimeSlot}${preferredTimeExact ? ' · ' + preferredTimeExact : ''}) برسالة للمعلّم.`
          : `اختار ${trial.studentName} الموعد المفضل (${preferredDay || preferredTimeSlot}${preferredTimeExact ? ' · ' + preferredTimeExact : ''}) بتوقيت ${preferredTimezone}.`,
        en: `${trial.studentName} updated trial schedule (${scheduleMode}) — ${preferredDay || preferredTimeSlot} (${preferredTimezone}).`,
      },
      data: { trialId: trial._id, actionUrl: '/admin/trials' },
      priority: 'medium',
    }).catch((notifyErr) => console.warn('Trial preferences notify error:', notifyErr.message));

    return res.json({
      success: true,
      directTeacherAssigned,
      trialId: trial._id,
      referenceNumber: trial.referenceNumber,
      trackingUrl: buildTrialTrackingUrl(trial._id),
      trial,
      ...(directSession ? { session: directSession } : {}),
    });
  } catch (error) {
    return res.status(400).json({ error: 'تعذّر حفظ تفضيلات الموعد الآن' });
  }
});

function escapeRegexLiteral(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function phonesMatchStrictly(storedRaw, inputRaw) {
  const normA = normalizeStoredPhone(storedRaw);
  const normB = normalizeStoredPhone(inputRaw);
  if (normA && normB && normA === normB) return true;
  const digitsA = String(storedRaw || '').replace(/\D/g, '');
  const digitsB = String(inputRaw || '').replace(/\D/g, '');
  return digitsA.length >= 8 && digitsA === digitsB;
}

// @route   POST /api/trials/lookup
// @desc    Two-factor guest lookup (referenceNumber + matching whatsappPhone) returning a signed tracking session
// @access  Public (strictly rate limited; uniform 404 prevents enumeration)
router.post('/lookup', trialFollowUpLimiter, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawRef = String(body.referenceNumber || '').trim().toUpperCase().slice(0, 40);
    const rawPhone = String(body.whatsappPhone || body.phone || '').trim().slice(0, 32);
    const reqLocale = ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'].includes(String(body.locale || '').trim())
      ? String(body.locale).trim()
      : 'ar';

    if (rawRef.length < 4 || !/^[A-Z0-9_-]+$/.test(rawRef)) {
      return res.status(400).json({
        error: 'أدخل رقم الطلب بشكل صحيح (مثال: WN-123456).',
        code: 'TRIAL_LOOKUP_REF_INVALID',
      });
    }
    const cleanPhone = normalizeStoredPhone(rawPhone);
    if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 8) {
      return res.status(400).json({
        error: 'أدخل رقم الواتساب المسجّل في الحجز بشكل صحيح.',
        code: 'TRIAL_LOOKUP_PHONE_INVALID',
      });
    }

    let trial = null;
    if (isMockMode && !isDBConnected()) {
      trial = MOCK_TRIALS.find(
        (item) => String(item.referenceNumber || '').trim().toUpperCase() === rawRef
      ) || null;
    } else {
      trial = await TrialRequest.findOne({
        referenceNumber: { $regex: `^${escapeRegexLiteral(rawRef)}$`, $options: 'i' },
      })
        .populate({
          path: 'assignedTeacher',
          select: 'slug personalInfo.fullName personalInfo.gender personalInfo.country media.profilePhoto quranInfo.ijazaType rating user',
          populate: { path: 'user', select: 'name avatar' },
        })
        .populate('scheduledSession', 'scheduledAt duration status timezone')
        .lean();
    }

    const phoneVerified = Boolean(
      trial && (
        phonesMatchStrictly(trial.whatsappPhone, rawPhone)
        || phonesMatchStrictly(trial.phone, rawPhone)
      )
    );

    if (!trial || !phoneVerified) {
      return res.status(404).json({
        error: 'لم نجد طلبًا مطابقًا لرقم الطلب ورقم الواتساب، تأكد من الرقمين وحاول مجددًا.',
        code: 'TRIAL_LOOKUP_NOT_FOUND',
      });
    }

    const completionToken = signTrialCompletionToken(trial._id);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      trialId: String(trial._id),
      referenceNumber: trial.referenceNumber || rawRef,
      completionToken,
      trackingUrl: buildTrialTrackingUrl(trial._id, reqLocale),
      trial: sanitizeTrialForVisitor(trial),
    });
  } catch (error) {
    return res.status(400).json({ error: 'تعذّر البحث عن طلب الحصة التجريبية الآن' });
  }
});

// @route   GET /api/trials/:id/track
// @desc    Signed magic-link view for an unauthenticated visitor to read live teacher replies & accept proposed trial slots
// @access  Visitor (HMAC completionToken via ?t= or x-trial-completion-token header)
router.get('/:id/track', trialFollowUpLimiter, async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const token = String(req.query?.t || req.get('x-trial-completion-token') || '').trim();
    if (!verifyTrialCompletionToken(trialId, token)) {
      return res.status(401).json({
        error: 'رابط متابعة الطلب غير صالح أو غير مكتمل',
        code: 'TRACK_TOKEN_INVALID',
      });
    }

    if (isMockMode && !isDBConnected()) {
      const mockTrial = MOCK_TRIALS.find((t) => String(t._id) === trialId);
      if (!mockTrial) return res.status(404).json({ error: 'الطلب غير موجود' });
      const countryCode = detectCountryFromRequest(req);
      const showOffer = mockTrial.status === 'completed' || Boolean(mockTrial.assessment?.evaluatedAt);
      return res.json({
        success: true,
        trial: sanitizeTrialForVisitor(mockTrial),
        trackingUrl: buildTrialTrackingUrl(mockTrial._id),
        closingOffer: showOffer ? buildPostTrialClosingOffer({ trial: mockTrial, countryCode }) : null,
      });
    }

    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
    }

    const trial = await TrialRequest.findById(trialId)
      .populate({
        path: 'assignedTeacher',
        select: 'slug personalInfo.fullName personalInfo.gender personalInfo.country media.profilePhoto quranInfo.ijazaType rating user',
        populate: { path: 'user', select: 'name avatar' },
      })
      .populate('scheduledSession', 'scheduledAt duration status timezone')
      .lean();

    if (!trial) {
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }

    await ensurePricingConfigLoaded();
    const countryCode = detectCountryFromRequest(req);
    const showOffer = trial.status === 'completed' || Boolean(trial.assessment?.evaluatedAt);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      trial: sanitizeTrialForVisitor(trial),
      trackingUrl: buildTrialTrackingUrl(trial._id),
      closingOffer: showOffer ? buildPostTrialClosingOffer({ trial, countryCode }) : null,
    });
  } catch (error) {
    return res.status(400).json({ error: 'تعذّر تحميل بيانات متابعة الطلب الآن' });
  }
});

// @route   POST /api/trials/:id/direct-checkout
// @desc    Frictionless post-trial account activation + pending_payment subscription creation
//          so a parent/learner can go straight from their Trial Assessment Report to checkout
//          without a multi-step registration detour, while strictly preventing account takeover.
// @access  Visitor (HMAC completionToken) + optional existing Student/Guardian JWT
router.post('/:id/direct-checkout', trialFollowUpLimiter, readAccessTokenIfValid, async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const token = String(req.body?.completionToken || req.get('x-trial-completion-token') || '').trim();
    if (!verifyTrialCompletionToken(trialId, token)) {
      return res.status(401).json({
        error: 'رابط متابعة التقرير غير صالح أو غير مكتمل',
        code: 'TRACK_TOKEN_INVALID',
      });
    }

    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح', code: 'INVALID_TRIAL_ID' });
    }

    const trial = await TrialRequest.findById(trialId).populate({
      path: 'assignedTeacher',
      select: '_id personalInfo.gender gender',
    });
    if (!trial) {
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود', code: 'TRIAL_NOT_FOUND' });
    }

    if (['cancelled', 'no_show'].includes(trial.status)) {
      return res.status(409).json({
        error: 'لا يمكن تفعيل اشتراك لطلب تجريبي ملغى أو مسجل كغياب',
        code: 'TRIAL_NOT_ELIGIBLE',
      });
    }

    const hasCompletedOrAssessed = trial.status === 'completed' || Boolean(trial.assessment?.evaluatedAt);
    if (!hasCompletedOrAssessed) {
      return res.status(409).json({
        error: 'يُفتح الاشتراك المباشر فور اعتماد تقرير تقييم الحصة التجريبية',
        code: 'TRIAL_ASSESSMENT_REQUIRED',
      });
    }

    // Resolve and validate requested plan & regional quote server-side
    const requestedPlanKey = String(req.body?.planKey || '').trim();
    const planKey = isActivePlan(requestedPlanKey)
      ? requestedPlanKey
      : resolveRecommendedPlanKeyForTrial(trial);
    const plan = getSubscriptionTier(planKey);
    if (!plan || !isActivePlan(plan.key)) {
      return res.status(400).json({ error: 'الباقة المحددة غير متاحة حالياً', code: 'SUBSCRIPTION_PLAN_INVALID' });
    }

    const rawSessions = Number(req.body?.sessionCount || trial.assessment?.recommendedSessionsPerMonth || 8);
    const allowedPacks = Array.isArray(plan.allowedSessionPacks) ? plan.allowedSessionPacks : [8, 12, 24];
    const sessionCount = allowedPacks.includes(rawSessions)
      ? rawSessions
      : (allowedPacks.includes(8) ? 8 : allowedPacks[0]);

    await ensurePricingConfigLoaded();
    const countryCode = detectCountryFromRequest(req);
    const quote = quoteSubscription({ planKey: plan.key, sessionCount, countryCode });

    const isFemale = String(trial.gender || '').toLowerCase() === 'female'
      || String(trial.assignedTeacher?.personalInfo?.gender || trial.assignedTeacher?.gender || '').toLowerCase() === 'female';
    const trialSection = isFemale ? 'ladies' : 'men_children';

    let student = null;
    let issuedAuthPayload = null;
    let guardianUserIdForRedirect = '';

    // Case A: Already signed in as Student or Guardian
    if (req.user && ['student', 'guardian'].includes(req.user.role)) {
      if (req.user.role === 'student') {
        const currentUser = await User.findById(req.user.id);
        if (!currentUser || currentUser.role !== 'student' || currentUser.isActive === false) {
          return res.status(403).json({ error: 'حساب الطالب غير متاح', code: 'STUDENT_ACCOUNT_UNAVAILABLE' });
        }
        if (trial.studentUser && String(trial.studentUser) !== String(currentUser._id)) {
          return res.status(403).json({
            error: 'هذا التقرير مرتبط بحساب طالب آخر — سجّل الدخول بالحساب الصحيح لإتمام الاشتراك.',
            code: 'TRIAL_ACCOUNT_MISMATCH',
          });
        }
        student = currentUser;
      } else if (req.user.role === 'guardian') {
        if (!trial.studentUser) {
          return res.status(409).json({
            error: 'يرجى اختيار الباقة من لوحة ولي الأمر أو تسجيل حساب الطالب أولاً.',
            code: 'GUARDIAN_CHILD_NOT_LINKED',
          });
        }
        const guardianDoc = await Guardian.findOne({
          user: req.user.id,
          isActive: { $ne: false },
          children: { $elemMatch: { student: trial.studentUser } },
        }).select('_id');
        if (!guardianDoc) {
          return res.status(403).json({
            error: 'هذا التقرير غير مرتبط بأحد الأبناء في حساب ولي الأمر الحالي.',
            code: 'GUARDIAN_CHILD_MISMATCH',
          });
        }
        student = await User.findById(trial.studentUser);
        if (!student || student.role !== 'student' || student.isActive === false) {
          return res.status(403).json({ error: 'حساب الطالب غير متاح', code: 'STUDENT_ACCOUNT_UNAVAILABLE' });
        }
        guardianUserIdForRedirect = String(student._id);
      }
    } else {
      // Case B: Guest visitor coming from their signed Trial Report link
      let existingUser = null;
      if (trial.studentUser) {
        existingUser = await User.findById(trial.studentUser);
      }
      if (!existingUser) {
        existingUser = await findStudentUserForTrial(trial);
      }

      // Security invariant: never auto-sign-in or mutate password for an already user-activated account
      const isExistingProtectedAccount = Boolean(
        existingUser && (
          existingUser.role !== 'student'
          || existingUser.mustChangePassword !== true
          || (trial.studentUser && String(existingUser._id) !== String(trial.studentUser))
        )
      );
      if (isExistingProtectedAccount) {
        return res.status(409).json({
          error: 'يوجد حساب مفعّل بالفعل لهذا الرقم أو البريد. سجّل الدخول لإتمام الاشتراك مباشرةً.',
          code: 'EXISTING_ACCOUNT_LOGIN_REQUIRED',
        });
      }

      const rawPassword = String(req.body?.password || '');
      if (rawPassword.length < 8 || rawPassword.length > 128) {
        return res.status(400).json({
          error: 'يرجى اختيار كلمة مرور من 8 أحرف على الأقل لحماية حسابك على الموقع وتطبيق الطالب.',
          code: 'PASSWORD_INVALID',
        });
      }

      const rawPhone = String(trial.whatsappPhone || trial.phone || '').trim();
      const storedPhone = normalizeStoredPhone(rawPhone);
      const suppliedEmail = String(req.body?.email || '').trim().toLowerCase();
      if (suppliedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(suppliedEmail)) {
        return res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة', code: 'EMAIL_INVALID' });
      }
      const trialEmail = String(trial.email || '').trim().toLowerCase();
      const resolvedEmail = suppliedEmail
        || (trialEmail && !isSyntheticAccountEmail(trialEmail) ? trialEmail : '')
        || (storedPhone ? syntheticPhoneEmail(storedPhone, 'student') : '');
      if (!resolvedEmail) {
        return res.status(400).json({
          error: 'أدخل بريدك الإلكتروني لإتمام إنشاء الحساب والاشتراك',
          code: 'EMAIL_REQUIRED',
        });
      }

      const emailOwner = await User.findOne({ email: resolvedEmail }).select('_id role');
      if (emailOwner && (!existingUser || String(emailOwner._id) !== String(existingUser._id))) {
        return res.status(409).json({
          error: 'هذا البريد الإلكتروني مسجّل بالفعل — سجّل الدخول بحسابك أو اختر بريداً آخر.',
          code: 'EXISTING_ACCOUNT_LOGIN_REQUIRED',
        });
      }

      if (existingUser && existingUser.role === 'student' && existingUser.mustChangePassword === true) {
        existingUser.password = rawPassword;
        existingUser.mustChangePassword = false;
        existingUser.passwordResetToken = undefined;
        existingUser.passwordResetExpires = undefined;
        if (suppliedEmail) existingUser.email = suppliedEmail;
        if (trial.assessment?.level) existingUser.currentLevel = trial.assessment.level;
        if (trial.assessment?.recommendedTrack) existingUser.preferredTrack = trial.assessment.recommendedTrack;
        existingUser.onboarding = { required: false, completed: true };
        await existingUser.save();
        student = existingUser;
      } else {
        const isMinor = Number(trial.age) > 0 && Number(trial.age) < 18;
        student = await User.create({
          name: String(trial.studentName || 'طالب').trim().slice(0, 100),
          email: resolvedEmail,
          password: rawPassword,
          role: 'student',
          enrollmentSection: trialSection,
          phone: rawPhone || undefined,
          phoneNormalized: storedPhone || undefined,
          whatsappPhone: rawPhone || undefined,
          phoneVerified: false,
          mustChangePassword: false,
          isActive: true,
          ...(Number(trial.age) > 0 ? { age: Number(trial.age) } : {}),
          ...(trial.gender ? { gender: trial.gender } : {}),
          ...(trial.assessment?.recommendedTrack || trial.preferredTrack
            ? { preferredTrack: trial.assessment?.recommendedTrack || trial.preferredTrack }
            : {}),
          ...(trial.assessment?.level || trial.currentLevel
            ? { currentLevel: trial.assessment?.level || trial.currentLevel }
            : {}),
          ...(isMinor && trial.guardianName ? {
            guardianContact: {
              name: String(trial.guardianName).slice(0, 100),
              phone: rawPhone.slice(0, 32),
              relationship: 'guardian',
            },
          } : {}),
          onboarding: { required: false, completed: true },
        });
      }

      const accessToken = generateAccessToken(student);
      const nativeMobile = isNativeMobileClient(req);
      const refreshToken = generateRefreshToken(student, { mobile: nativeMobile });
      if (!nativeMobile) {
        const cookieName = process.env.NODE_ENV === 'production' ? '__Secure-wn_refresh' : 'wn_refresh';
        const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
        const sameSite = process.env.REFRESH_COOKIE_SAMESITE || 'Lax';
        const maxAge = Number(process.env.REFRESH_COOKIE_MAX_AGE_SECONDS || 30 * 24 * 60 * 60);
        res.setHeader(
          'Set-Cookie',
          `${cookieName}=${encodeURIComponent(refreshToken)}; Path=/api/auth; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secure}`
        );
      }

      const safeUser = typeof student.toJSON === 'function' ? student.toJSON() : { ...student };
      delete safeUser.password;
      delete safeUser.refreshTokenVersion;
      delete safeUser.consumedRefreshJtis;
      delete safeUser.revokedRefreshJtis;
      delete safeUser.revokedAccessJtis;
      delete safeUser.passwordResetToken;
      delete safeUser.passwordResetExpires;
      delete safeUser.emailVerificationToken;
      delete safeUser.emailVerificationExpires;
      delete safeUser.pushToken;
      delete safeUser.__v;

      issuedAuthPayload = {
        accessToken,
        ...(nativeMobile ? { refreshToken } : {}),
        user: safeUser,
      };
    }

    // Link trial & session to the student account
    if (!trial.studentUser) {
      trial.studentUser = student._id;
    }
    if (!trial.convertedAt) {
      trial.convertedAt = new Date();
    }
    await trial.save();

    if (trial.referralCode && student?._id) {
      const { processReferralSignup } = require('./referrals');
      void processReferralSignup(trial.referralCode, student._id).catch((refErr) =>
        console.warn('[trials] referral attribution warning:', refErr?.message || refErr)
      );
    }

    if (trial.scheduledSession) {
      await Session.updateOne(
        { _id: trial.scheduledSession, $or: [{ student: { $exists: false } }, { student: null }] },
        { $set: { student: student._id } }
      ).catch(() => {});
    }

    const effectiveSection = student.enrollmentSection === 'ladies' ? 'ladies' : trialSection;

    // Prevent overwriting an already-paid/in-review/active subscription
    const existingOpen = await StudentSubscription.findOne({
      student: student._id,
      status: { $in: ['payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active', 'paused'] },
    }).select('_id status');
    if (existingOpen) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(409).json({
        error: 'لديك اشتراك قائم أو قيد المراجعة بالفعل على هذا الحساب.',
        code: 'SUBSCRIPTION_ALREADY_OPEN',
        subscriptionId: String(existingOpen._id),
        status: existingOpen.status,
        ...(issuedAuthPayload || {}),
      });
    }

    const preferredTeacherId = trial.assignedTeacher?._id || trial.assignedTeacher || null;
    const subscriptionUpdate = {
      planKey: quote.plan.key,
      section: effectiveSection,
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
      preferredTeacher: preferredTeacherId,
      familyBundleId: null,
      bundleGuardian: null,
      bundleSize: null,
      pricingSnapshot: {
        minStudents: quote.plan.minStudents,
        maxStudents: quote.plan.maxStudents,
        durationMinMinutes: quote.plan.durationMinMinutes,
        durationMaxMinutes: quote.plan.durationMaxMinutes,
        nameAr: quote.plan.name.ar,
        nameEn: quote.plan.name.en,
        durationLabelAr: quote.plan.durationLabel.ar,
        durationLabelEn: quote.plan.durationLabel.en,
      },
      selectedAt: new Date(),
      startedAt: null,
      completedAt: null,
    };

    const subscription = await StudentSubscription.findOneAndUpdate(
      { student: student._id, status: 'pending_payment', renewalOf: null },
      { $set: subscriptionUpdate, $setOnInsert: { student: student._id } },
      { returnDocument: 'after', upsert: true, runValidators: true, setDefaultsOnInsert: true }
    );

    const checkoutQuery = new URLSearchParams({ subscription: String(subscription._id) });
    if (guardianUserIdForRedirect) checkoutQuery.set('student', guardianUserIdForRedirect);
    const checkoutPath = `/payment/manual?${checkoutQuery.toString()}`;

    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      success: true,
      message: 'تم تجهيز اشتراكك بنجاح — انتقل لإتمام الدفع وتثبيت مواعيدك.',
      alreadyAuthenticated: !issuedAuthPayload,
      subscriptionId: String(subscription._id),
      checkoutPath,
      ...(issuedAuthPayload || {}),
    });
  } catch (error) {
    console.error('[trials] direct-checkout failed:', error?.message || error);
    return res.status(500).json({ error: 'تعذّر تجهيز الاشتراك المباشر الآن، حاول مرة أخرى.' });
  }
});

// @route   POST /api/trials/:id/negotiate
// @desc    Safe, monitored scheduling negotiation thread between visitor (via completionToken), assigned teacher, or admin
// @access  Visitor (HMAC completionToken) OR Teacher/Admin (JWT)
router.post('/:id/negotiate', trialFollowUpLimiter, readAccessTokenIfValid, async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const token = req.body?.completionToken || req.get('x-trial-completion-token');
    const hasValidVisitorToken = verifyTrialCompletionToken(trialId, token);
    const isAdmin = req.user?.role === 'admin';
    const isTeacher = req.user?.role === 'teacher';

    if (!hasValidVisitorToken && !isAdmin && !isTeacher) {
      return res.status(401).json({
        error: 'غير مصرح بإرسال رسالة على هذا الطلب',
        code: 'NEGOTIATION_UNAUTHORIZED',
      });
    }

    const proposedDay = String(req.body?.proposedDay || '').trim().slice(0, 20);
    const proposedTime = String(req.body?.proposedTime || '').trim().slice(0, 20);
    const requestedTimezone = safeTimeZone(req.body?.timezone || req.body?.preferredTimezone || 'Africa/Cairo');
    const resolvedProposedSlot = resolveSlotFromDayAndTime(
      req.body?.proposedSlotIso,
      proposedDay,
      proposedTime,
      requestedTimezone
    );
    const isStructuredProposal = Boolean(
      (isTeacher || isAdmin)
      && (req.body?.actionKind === 'slot_proposal' || resolvedProposedSlot || (proposedDay && proposedTime))
    );

    const rawText = String(req.body?.text || req.body?.message || '').trim().slice(0, 600);
    const text = rawText || (
      isStructuredProposal
        ? `أقترح الموعد البديل: ${proposedDay || ''}${proposedTime ? ` الساعة ${proposedTime}` : ''} — يمكنك قبوله مباشرة بضغطة واحدة.`
        : ''
    );
    if (text.length < 2) {
      return res.status(400).json({ error: 'اكتب رسالة واضحة للتنسيق', code: 'NEGOTIATION_TEXT_REQUIRED' });
    }
    if (!isAdmin) {
      const safety = inspectChatSafety(text);
      if (!safety.isSafe) {
        return res.status(400).json({ error: safety.warning, code: 'CHAT_SAFETY_BLOCKED' });
      }
    }

    if (isStructuredProposal && resolvedProposedSlot && resolvedProposedSlot.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'يرجى اختيار موعد مقترح في وقت مستقبلي', code: 'INVALID_PROPOSED_TIME' });
    }

    if (isMockMode && !isDBConnected()) {
      const mockTrial = MOCK_TRIALS.find((t) => String(t._id) === trialId);
      if (!mockTrial) return res.status(404).json({ error: 'الطلب غير موجود' });
      const sender = isAdmin ? 'admin' : isTeacher ? 'teacher' : 'visitor';
      const senderName = isAdmin
        ? 'منسّق الأكاديمية'
        : isTeacher
          ? (req.user?.name || 'المعلّم')
          : (mockTrial.guardianName || mockTrial.studentName);
      if (!Array.isArray(mockTrial.negotiationMessages)) mockTrial.negotiationMessages = [];
      if (isStructuredProposal) {
        mockTrial.negotiationMessages.forEach((m) => {
          if (m.actionKind === 'slot_proposal' && m.proposalStatus === 'pending') {
            m.proposalStatus = 'superseded';
          }
        });
      }
      mockTrial.negotiationMessages.push({
        _id: `neg-${Date.now()}`,
        sender,
        senderName,
        text,
        proposedDay,
        proposedTime,
        proposedSlotIso: resolvedProposedSlot ? resolvedProposedSlot.toISOString() : undefined,
        actionKind: isStructuredProposal ? 'slot_proposal' : 'message',
        proposalStatus: isStructuredProposal ? 'pending' : '',
        createdAt: new Date().toISOString(),
      });
      mockTrial.scheduleMode = 'negotiate_with_teacher';
      mockTrial.lastNegotiationAt = new Date().toISOString();
      mockTrial.lastNegotiationSender = sender;
      return res.status(201).json({
        success: true,
        negotiationMessages: mockTrial.negotiationMessages,
        trial: isTeacher ? sanitizeTrialForTeacher(mockTrial) : isAdmin ? mockTrial : sanitizeTrialForVisitor(mockTrial),
      });
    }

    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
    }
    const trial = await TrialRequest.findById(trialId).populate({
      path: 'assignedTeacher',
      select: 'slug personalInfo.fullName personalInfo.gender personalInfo.country media.profilePhoto quranInfo.ijazaType rating user',
      populate: { path: 'user', select: 'name avatar' },
    });
    if (!trial) return res.status(404).json({ error: 'الطلب غير موجود' });

    let sender = 'visitor';
    let senderName = trial.guardianName || trial.studentName;
    if (isAdmin) {
      sender = 'admin';
      senderName = req.user?.name || 'منسّق الأكاديمية';
    } else if (isTeacher) {
      const teacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id personalInfo.fullName');
      const assignedId = String(trial.assignedTeacher?._id || trial.assignedTeacher || '');
      if (!teacherDoc || assignedId !== String(teacherDoc._id)) {
        return res.status(403).json({ error: 'غير مصرح بالرد على طلب غير مسند إليك' });
      }
      sender = 'teacher';
      senderName = teacherDoc.personalInfo?.fullName || req.user?.name || 'المعلّم';
    }

    trial.negotiationMessages = Array.isArray(trial.negotiationMessages) ? trial.negotiationMessages : [];
    if (isStructuredProposal) {
      for (const existingMsg of trial.negotiationMessages) {
        if (existingMsg.actionKind === 'slot_proposal' && existingMsg.proposalStatus === 'pending') {
          existingMsg.proposalStatus = 'superseded';
        }
      }
    }
    const slotInTrialTz = resolveSlotFromDayAndTime(
      req.body?.proposedSlotIso,
      proposedDay,
      proposedTime,
      req.body?.timezone || trial.preferredTimezone || 'Africa/Cairo'
    );
    trial.negotiationMessages.push({
      sender,
      senderName,
      text,
      proposedDay,
      proposedTime,
      proposedSlotIso: slotInTrialTz || undefined,
      actionKind: isStructuredProposal ? 'slot_proposal' : 'message',
      proposalStatus: isStructuredProposal ? 'pending' : '',
    });
    if (trial.scheduleMode === 'academy_match') trial.scheduleMode = 'negotiate_with_teacher';
    trial.lastNegotiationAt = new Date();
    trial.lastNegotiationSender = sender;
    await trial.save();

    const trackingUrl = buildTrialTrackingUrl(trial._id);

    if (sender === 'visitor' && trial.assignedTeacher) {
      const teacherUserId = trial.assignedTeacher.user?._id || trial.assignedTeacher.user;
      if (teacherUserId) {
        notifyUser(teacherUserId, {
          type: 'system',
          title: { ar: 'رسالة جديدة حول موعد حصة تجريبية', en: 'New trial scheduling message' },
          message: {
            ar: `${senderName}: ${text.slice(0, 120)}`,
            en: `${senderName}: ${text.slice(0, 120)}`,
          },
          data: { trialId: trial._id, actionUrl: '/teacher/dashboard?tab=requests' },
          priority: 'high',
        }).catch(() => {});
      }
    } else if (sender === 'teacher' || sender === 'admin') {
      if (sender === 'teacher') {
        notifyAdmins({
          type: 'system',
          title: {
            ar: isStructuredProposal ? 'اقترح المعلّم موعدًا بديلاً — أرسل رابط المتابعة لولي الأمر' : 'ردّ المعلّم على اقتراح موعد تجريبي',
            en: isStructuredProposal ? 'Teacher proposed an alternate trial slot' : 'Teacher replied to trial schedule proposal',
          },
          message: {
            ar: `ردّ ${senderName} على طلب ${trial.studentName}${proposedDay ? ` (${proposedDay}${proposedTime ? ` · ${proposedTime}` : ''})` : ''}: "${text.slice(0, 120)}"`,
            en: `${senderName} replied on ${trial.studentName}'s trial: "${text.slice(0, 120)}"`,
          },
          data: { trialId: trial._id, trackingUrl, actionUrl: '/admin/trials' },
          priority: 'high',
        }).catch(() => {});
      }

      notifyVisitorAboutNegotiationUpdate(trial, {
        headlineAr: isStructuredProposal
          ? `اقترح ${senderName} موعدًا بديلاً لحصتك التجريبية`
          : `وصلك رد جديد من ${senderName} حول موعد الحصة التجريبية`,
        bodyAr: `${text}${proposedDay ? `\nالموعد المقترح: ${proposedDay}${proposedTime ? ` الساعة ${proposedTime}` : ''}` : ''}`,
        trackingUrl,
      }).catch(() => {});
    }

    return res.status(201).json({
      success: true,
      negotiationMessages: trial.negotiationMessages,
      trial: isTeacher ? sanitizeTrialForTeacher(trial) : isAdmin ? trial : sanitizeTrialForVisitor(trial),
    });
  } catch (error) {
    return res.status(400).json({ error: 'تعذّر إرسال رسالة التنسيق الآن' });
  }
});

// @route   POST /api/trials/:id/negotiate/confirm-slot
// @desc    1-tap trial slot confirmation: Teacher accepts visitor's proposed time OR Visitor accepts teacher's proposed slot
// @access  Visitor (HMAC completionToken) OR Teacher/Admin (JWT)
router.post('/:id/negotiate/confirm-slot', trialFollowUpLimiter, readAccessTokenIfValid, async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const token = req.body?.completionToken || req.get('x-trial-completion-token');
    const hasValidVisitorToken = verifyTrialCompletionToken(trialId, token);
    const isAdmin = req.user?.role === 'admin';
    const isTeacher = req.user?.role === 'teacher';

    if (!hasValidVisitorToken && !isAdmin && !isTeacher) {
      return res.status(401).json({ error: 'غير مصرح بتثبيت هذا الموعد', code: 'CONFIRM_SLOT_UNAUTHORIZED' });
    }
    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
    }

    const trial = await TrialRequest.findById(trialId).populate({
      path: 'assignedTeacher',
      select: 'slug hourlyRate availabilityRules personalInfo.fullName personalInfo.gender personalInfo.country media.profilePhoto quranInfo.ijazaType rating user',
      populate: { path: 'user', select: 'name avatar' },
    });
    if (!trial) return res.status(404).json({ error: 'الطلب غير موجود' });
    if (trial.status === 'scheduled' && trial.scheduledSession) {
      return res.status(409).json({ error: 'تم تثبيت موعد هذه الحصة بالفعل', code: 'TRIAL_ALREADY_SCHEDULED' });
    }

    let teacherDoc = trial.assignedTeacher;
    let slotDate = null;
    let confirmedBy = 'visitor';
    let actorName = trial.guardianName || trial.studentName;
    let acceptedMessage = null;
    const tz = safeTimeZone(req.body?.timezone || trial.preferredTimezone || 'Africa/Cairo');

    if (isTeacher) {
      const ownTeacher = await Teacher.findOne({ user: req.user.id }).select('_id hourlyRate availabilityRules personalInfo.fullName user');
      if (!ownTeacher || String(trial.assignedTeacher?._id || trial.assignedTeacher || '') !== String(ownTeacher._id)) {
        return res.status(403).json({ error: 'غير مصرح بتثبيت طلب غير مسند إليك' });
      }
      teacherDoc = ownTeacher;
      confirmedBy = 'teacher';
      actorName = ownTeacher.personalInfo?.fullName || req.user?.name || 'المعلّم';
      slotDate = resolveSlotFromDayAndTime(
        req.body?.slotIso || req.body?.proposedSlotIso,
        req.body?.proposedDay || trial.preferredDay,
        req.body?.proposedTime || trial.preferredTimeExact,
        tz
      ) || (trial.requestedSlotIso ? new Date(trial.requestedSlotIso) : null);
    } else if (isAdmin) {
      confirmedBy = 'admin';
      actorName = req.user?.name || 'منسّق الأكاديمية';
      if (!teacherDoc && req.body?.teacherId && isObjectIdLike(req.body.teacherId)) {
        teacherDoc = await Teacher.findById(req.body.teacherId).populate('user', 'name');
      }
      slotDate = resolveSlotFromDayAndTime(
        req.body?.slotIso || req.body?.proposedSlotIso,
        req.body?.proposedDay || trial.preferredDay,
        req.body?.proposedTime || trial.preferredTimeExact,
        tz
      );
    } else {
      // Visitor accepts a pending structured proposal from Teacher/Admin
      const targetMessageId = String(req.body?.messageId || '').trim();
      const msgs = Array.isArray(trial.negotiationMessages) ? trial.negotiationMessages : [];
      acceptedMessage = targetMessageId
        ? msgs.find((m) => String(m._id) === targetMessageId && m.actionKind === 'slot_proposal' && m.proposalStatus === 'pending')
        : [...msgs].reverse().find((m) => m.actionKind === 'slot_proposal' && m.proposalStatus === 'pending' && (m.sender === 'teacher' || m.sender === 'admin'));
      if (!acceptedMessage) {
        return res.status(400).json({
          error: 'لا يوجد موعد مقترح نشط من المعلّم لقبوله حالياً',
          code: 'NO_PENDING_PROPOSAL',
        });
      }
      slotDate = resolveSlotFromDayAndTime(
        acceptedMessage.proposedSlotIso,
        acceptedMessage.proposedDay,
        acceptedMessage.proposedTime,
        tz
      );
    }

    if (!teacherDoc) {
      return res.status(400).json({ error: 'لا يوجد معلّم مسند لهذا الطلب بعد', code: 'TEACHER_REQUIRED' });
    }
    if (!slotDate || Number.isNaN(slotDate.getTime()) || slotDate.getTime() <= Date.now()) {
      return res.status(400).json({
        error: 'يرجى تحديد تاريخ وساعة مستقبلية واضحة لتثبيت الحصة',
        code: 'INVALID_SESSION_TIME',
      });
    }

    const activeSessions = await Session.find({
      teacher: teacherDoc._id,
      status: { $in: ['pending', 'accepted', 'completed'] },
    }).select('scheduledAt duration');
    const rules = normalizeAvailabilityRules(teacherDoc.availabilityRules);
    const hasConflict = (activeSessions || []).some((s) =>
      overlaps(slotDate, 30, s.scheduledAt, s.duration || 60, rules.bufferMinutes)
    );
    if (hasConflict) {
      return res.status(409).json({
        error: 'يوجد تعارض مع حصة أخرى في جدول المعلّم بهذا التوقيت — يرجى اقتراح ساعة أخرى.',
        code: 'TEACHER_SLOT_CONFLICT',
      });
    }

    const session = await Session.create({
      teacher: teacherDoc._id,
      student: trial.studentUser || undefined,
      type: 'trial',
      status: 'accepted',
      scheduledAt: slotDate,
      duration: 30,
      timezone: tz,
      agreedHourlyRate: Number(teacherDoc.hourlyRate || 50),
      notes: `حصة تجريبية مثبّتة عبر تنسيق الموعد للطالب: ${trial.studentName}`,
    });

    if (acceptedMessage) {
      acceptedMessage.proposalStatus = 'accepted';
    }
    for (const m of (trial.negotiationMessages || [])) {
      if (m !== acceptedMessage && m.actionKind === 'slot_proposal' && m.proposalStatus === 'pending') {
        m.proposalStatus = 'superseded';
      }
    }

    const formattedSlotAr = slotDate.toLocaleString('ar-EG', {
      timeZone: tz,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });

    trial.negotiationMessages = Array.isArray(trial.negotiationMessages) ? trial.negotiationMessages : [];
    trial.negotiationMessages.push({
      sender: confirmedBy,
      senderName: actorName,
      text: confirmedBy === 'visitor'
        ? `تم قبول الموعد وتثبيت الحصة التجريبية ليوم ${formattedSlotAr} (${tz}).`
        : `وافق ${actorName} وثبّت الحصة التجريبية ليوم ${formattedSlotAr} (${tz}).`,
      proposedSlotIso: slotDate,
      actionKind: 'slot_accepted',
      proposalStatus: 'accepted',
    });
    trial.assignedTeacher = teacherDoc._id;
    trial.scheduledSession = session._id;
    trial.requestedSlotIso = slotDate;
    trial.status = 'scheduled';
    trial.lastNegotiationAt = new Date();
    trial.lastNegotiationSender = confirmedBy;
    await trial.save();

    const trackingUrl = buildTrialTrackingUrl(trial._id);
    const teacherUserId = teacherDoc.user?._id || teacherDoc.user;

    if (confirmedBy === 'visitor' && teacherUserId) {
      notifyUser(teacherUserId, {
        type: 'session-request',
        title: { ar: 'تم تأكيد الحصة التجريبية من ولي الأمر!', en: 'Trial lesson confirmed by parent!' },
        message: {
          ar: `قبل ${actorName} موعدك المقترح وتم تثبيت حصة ${trial.studentName} في ${formattedSlotAr}.`,
          en: `${actorName} accepted your proposed slot for ${trial.studentName}.`,
        },
        data: { session: session._id, trialId: trial._id, actionUrl: '/teacher/dashboard?tab=sessions' },
        priority: 'high',
      }).catch(() => {});
    }

    notifyAdmins({
      type: 'system',
      title: { ar: 'تم تثبيت موعد حصة تجريبية بعد التنسيق', en: 'Trial lesson confirmed after negotiation' },
      message: {
        ar: `تم تثبيت حصة ${trial.studentName} (${trial.referenceNumber || ''}) يوم ${formattedSlotAr}.`,
        en: `Trial confirmed for ${trial.studentName} on ${slotDate.toISOString()}.`,
      },
      data: { trialId: trial._id, sessionId: session._id, trackingUrl, actionUrl: '/admin/trials' },
      priority: 'medium',
    }).catch(() => {});

    if (confirmedBy !== 'visitor') {
      notifyVisitorAboutNegotiationUpdate(trial, {
        headlineAr: 'تم تأكيد وتثبيت موعد حصتك التجريبية المجانية!',
        bodyAr: `وافق ${actorName} على موعدك وتم تثبيت الحصة يوم ${formattedSlotAr} (${tz}).`,
        trackingUrl,
      }).catch(() => {});
    }

    await trial.populate('scheduledSession', 'scheduledAt duration status timezone');
    return res.status(201).json({
      success: true,
      session,
      trial: isTeacher ? sanitizeTrialForTeacher(trial) : isAdmin ? trial : sanitizeTrialForVisitor(trial),
    });
  } catch (error) {
    return res.status(400).json({ error: 'تعذّر تثبيت الموعد الآن' });
  }
});

// @route   POST /api/trials/:id/negotiate/escalate
// @desc    Gracefully escalate to academy for an alternate available tutor (by Teacher when full, or by Visitor when waiting)
// @access  Visitor (HMAC completionToken) OR Teacher/Admin (JWT)
router.post('/:id/negotiate/escalate', trialFollowUpLimiter, readAccessTokenIfValid, async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const token = req.body?.completionToken || req.get('x-trial-completion-token');
    const hasValidVisitorToken = verifyTrialCompletionToken(trialId, token);
    const isAdmin = req.user?.role === 'admin';
    const isTeacher = req.user?.role === 'teacher';

    if (!hasValidVisitorToken && !isAdmin && !isTeacher) {
      return res.status(401).json({ error: 'غير مصرح بهذا الإجراء', code: 'ESCALATE_UNAUTHORIZED' });
    }
    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح' });
    }

    const trial = await TrialRequest.findById(trialId).populate({
      path: 'assignedTeacher',
      select: 'personalInfo.fullName user',
      populate: { path: 'user', select: 'name' },
    });
    if (!trial) return res.status(404).json({ error: 'الطلب غير موجود' });
    if (trial.status !== 'pending') {
      return res.status(409).json({ error: 'لا يمكن تحويل طلب تم جدولته أو إغلاقه بالفعل', code: 'TRIAL_NOT_PENDING' });
    }

    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    let sender = 'visitor';
    let senderName = trial.guardianName || trial.studentName;

    if (isTeacher) {
      const ownTeacher = await Teacher.findOne({ user: req.user.id }).select('_id personalInfo.fullName');
      if (!ownTeacher || String(trial.assignedTeacher?._id || trial.assignedTeacher || '') !== String(ownTeacher._id)) {
        return res.status(403).json({ error: 'غير مصرح بتحويل طلب غير مسند إليك' });
      }
      sender = 'teacher';
      senderName = ownTeacher.personalInfo?.fullName || req.user?.name || 'المعلّم';
    } else if (isAdmin) {
      sender = 'admin';
      senderName = req.user?.name || 'منسّق الأكاديمية';
    }

    const prevTeacherName = trial.assignedTeacher?.personalInfo?.fullName || trial.assignedTeacher?.user?.name || '';
    for (const m of (trial.negotiationMessages || [])) {
      if (m.actionKind === 'slot_proposal' && m.proposalStatus === 'pending') {
        m.proposalStatus = 'superseded';
      }
    }

    trial.negotiationMessages = Array.isArray(trial.negotiationMessages) ? trial.negotiationMessages : [];
    trial.negotiationMessages.push({
      sender,
      senderName,
      text: sender === 'teacher'
        ? (reason || `اعتذر ${senderName} لامتلاء جدوله في هذا التوقيت — تم تحويل طلبك عاجلاً لإدارة الأكاديمية لترشيح معلّم متقن متاح في نفس موعدك.`)
        : (reason || 'طلب وليّ الأمر ترشيح معلّم آخر متاح في نفس الموعد المقترح.'),
      actionKind: 'escalated_alternate_teacher',
    });

    trial.assignedTeacher = undefined;
    trial.scheduleMode = 'academy_match';
    trial.negotiationEscalatedAt = new Date();
    trial.negotiationEscalationReason = reason || (sender === 'teacher' ? `اعتذار المعلّم (${prevTeacherName})` : 'طلب ولي الأمر ترشيح معلّم بديل');
    trial.lastNegotiationAt = new Date();
    trial.lastNegotiationSender = sender;
    await trial.save();

    const trackingUrl = buildTrialTrackingUrl(trial._id);
    notifyAdmins({
      type: 'system',
      title: {
        ar: 'تحويل عاجل لترشيح معلّم بديل لحصة تجريبية',
        en: 'Urgent escalation: assign alternate trial tutor',
      },
      message: {
        ar: `${sender === 'teacher' ? `اعتذر ${senderName} لامتلاء جدوله` : `طلب ${senderName} معلّماً بديلاً`} لطلب ${trial.studentName} (${trial.referenceNumber || ''}) — الموعد المطلوب: ${trial.preferredDay || trial.preferredTimeSlot}${trial.preferredTimeExact ? ` · ${trial.preferredTimeExact}` : ''}.`,
        en: `Alternate tutor needed for ${trial.studentName} (${trial.referenceNumber || ''}).`,
      },
      data: { trialId: trial._id, trackingUrl, actionUrl: '/admin/trials' },
      priority: 'high',
    }).catch(() => {});

    if (sender === 'teacher') {
      notifyVisitorAboutNegotiationUpdate(trial, {
        headlineAr: 'جارٍ ترشيح معلّم بديل متاح في موعدك المقترح',
        bodyAr: 'نظرًا لامتلاء جدول المعلّم المختار في هذا التوقيت، حوّلنا طلبك فورًا لمنسّق الأكاديمية لترشيح معلّم متقن متاح في نفس موعدك دون تأخير.',
        trackingUrl,
      }).catch(() => {});
    }

    return res.json({
      success: true,
      trial: isTeacher ? sanitizeTrialForTeacher(trial) : isAdmin ? trial : sanitizeTrialForVisitor(trial),
    });
  } catch (error) {
    return res.status(400).json({ error: 'تعذّر تحويل الطلب لمعلم بديل الآن' });
  }
});

function sanitizeTrialForTeacher(item) {
  if (!item || typeof item !== 'object') return item;
  const raw = typeof item.toObject === 'function' ? item.toObject() : { ...item };
  delete raw.phone;
  delete raw.whatsappPhone;
  delete raw.email;
  delete raw.trackingUrl;
  raw.negotiationSla = computeNegotiationSla(raw);
  if (raw.studentUser && typeof raw.studentUser === 'object') {
    raw.studentUser = {
      _id: raw.studentUser._id,
      name: raw.studentUser.name,
    };
  }
  if (raw.scheduledSession && typeof raw.scheduledSession === 'object') {
    const canSeeMeeting = raw.scheduledSession.status === 'accepted'
      && sessionParticipantWindow(raw.scheduledSession).within;
    if (!canSeeMeeting) {
      const { meetingLink, ...restSession } = raw.scheduledSession;
      raw.scheduledSession = restSession;
    }
  }
  return raw;
}

// @route   GET /api/trials
// @desc    Get all trial requests with filters (status, track, gender, q, preferredTeacherGender)
// @access  Protected (admin, teacher)
router.get('/', protect, authorize('admin', 'teacher'), async (req, res) => {
  const { status, track, gender, preferredTeacherGender, stage, q, page = 1, limit = 20 } = req.query;
  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
  const cleanSearch = String(q || '').trim().slice(0, 80);

  if (isMockMode && !isDBConnected()) {
    let filtered = [...MOCK_TRIALS];
    if (status && status !== 'all') filtered = filtered.filter((t) => t.status === status);
    if (track && track !== 'all') filtered = filtered.filter((t) => t.preferredTrack === track);
    if (gender && gender !== 'all') filtered = filtered.filter((t) => t.gender === gender);
    if (stage === 'incomplete') {
      filtered = filtered.filter((t) => t.bookingStage === 'contact_captured' && t.status === 'pending');
    } else if (stage === 'closing_rescue') {
      filtered = filtered.filter((t) => t.status === 'completed' && !t.paidConvertedAt);
    } else if (stage === 'completed') {
      filtered = filtered.filter((t) => t.bookingStage !== 'contact_captured');
    }
    if (preferredTeacherGender && preferredTeacherGender !== 'all') {
      filtered = filtered.filter((t) => t.preferredTeacherGender === preferredTeacherGender);
    }
    if (cleanSearch) {
      const term = cleanSearch.toLowerCase();
      filtered = filtered.filter((t) =>
        [t.studentName, t.guardianName, t.whatsappPhone, t.email, t.referenceNumber]
          .some((val) => String(val || '').toLowerCase().includes(term))
      );
    }
    const completedMockCount = MOCK_TRIALS.filter((t) => t.status === 'completed').length;
    const convertedPaidMockCount = MOCK_TRIALS.filter((t) => Boolean(t.paidConvertedAt)).length;
    const mockSummary = {
      totalAll: MOCK_TRIALS.length,
      pending: MOCK_TRIALS.filter((t) => t.status === 'pending').length,
      incompleteLeads: MOCK_TRIALS.filter((t) => t.bookingStage === 'contact_captured' && t.status === 'pending').length,
      closingRescue: MOCK_TRIALS.filter((t) => t.status === 'completed' && !t.paidConvertedAt).length,
      convertedPaid: convertedPaidMockCount,
      trialToPaidRate: completedMockCount > 0 ? Math.round((convertedPaidMockCount / completedMockCount) * 1000) / 10 : 0,
      scheduled: MOCK_TRIALS.filter((t) => t.status === 'scheduled').length,
      completed: completedMockCount,
      no_show: MOCK_TRIALS.filter((t) => t.status === 'no_show').length,
      cancelled: MOCK_TRIALS.filter((t) => t.status === 'cancelled').length,
      linkedStudents: MOCK_TRIALS.filter((t) => Boolean(t.studentUser)).length,
    };
    return res.json({
      success: true,
      trials: filtered,
      ...(req.user.role === 'admin' ? { summary: mockSummary } : {}),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: filtered.length,
        pages: 1,
      },
    });
  }
  try {
    const filter = {};

    if (status && status !== 'all') filter.status = status;
    if (track && track !== 'all') filter.preferredTrack = track;
    if (gender && gender !== 'all') filter.gender = gender;
    if (req.user.role === 'admin' && stage === 'incomplete') {
      filter.bookingStage = 'contact_captured';
      filter.status = 'pending';
    } else if (req.user.role === 'admin' && stage === 'closing_rescue') {
      filter.status = 'completed';
      filter.paidConvertedAt = null;
    } else if (req.user.role === 'admin' && stage === 'completed') {
      filter.bookingStage = { $ne: 'contact_captured' };
    }
    if (
      req.user.role === 'admin'
      && preferredTeacherGender
      && ['male', 'female', 'any'].includes(String(preferredTeacherGender))
    ) {
      filter.preferredTeacherGender = String(preferredTeacherGender);
    }

    // Teachers may only access trial requests explicitly assigned to them.
    if (req.user.role === 'teacher') {
      const teacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacherDoc) {
        return res.status(403).json({ error: 'Teacher profile is required' });
      }
      filter.assignedTeacher = teacherDoc._id;
    }

    if (cleanSearch) {
      const escaped = cleanSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escaped, 'i');
      filter.$or = req.user.role === 'admin'
        ? [
            { studentName: rx },
            { guardianName: rx },
            { whatsappPhone: rx },
            { phone: rx },
            { email: rx },
            { referenceNumber: rx },
          ]
        : [
            { studentName: rx },
            { guardianName: rx },
            { referenceNumber: rx },
          ];
    }

    const skip = (pageNum - 1) * limitNum;
    const canAggregateSummary =
      req.user.role === 'admin'
      && typeof TrialRequest.aggregate === 'function'
      && (Boolean(mongoose.connection?.db) || TrialRequest.aggregate !== mongoose.Model.aggregate);

    const [trials, total, aggRows] = await Promise.all([
      TrialRequest.find(filter)
        .populate({
          path: 'assignedTeacher',
          select: 'personalInfo academicInfo rating',
          populate: { path: 'user', select: 'name email' }
        })
        .populate('scheduledSession', 'scheduledAt meetingLink status meetingProvider')
        .populate('assessment.assignedCircle', 'name code track level')
        .populate('studentUser', 'name email')
        .sort(stage === 'closing_rescue' ? { 'assessment.evaluatedAt': 1, updatedAt: 1 } : { createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      TrialRequest.countDocuments(filter),
      canAggregateSummary
        ? Promise.resolve(
            TrialRequest.aggregate([
              {
                $group: {
                  _id: null,
                  totalAll: { $sum: 1 },
                  pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
                  incompleteLeads: {
                    $sum: {
                      $cond: [
                        { $and: [{ $eq: ['$bookingStage', 'contact_captured'] }, { $eq: ['$status', 'pending'] }] },
                        1,
                        0,
                      ],
                    },
                  },
                  closingRescue: {
                    $sum: {
                      $cond: [
                        { $and: [{ $eq: ['$status', 'completed'] }, { $eq: [{ $ifNull: ['$paidConvertedAt', null] }, null] }] },
                        1,
                        0,
                      ],
                    },
                  },
                  convertedPaid: {
                    $sum: {
                      $cond: [{ $ne: [{ $ifNull: ['$paidConvertedAt', null] }, null] }, 1, 0],
                    },
                  },
                  scheduled: { $sum: { $cond: [{ $eq: ['$status', 'scheduled'] }, 1, 0] } },
                  completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
                  no_show: { $sum: { $cond: [{ $eq: ['$status', 'no_show'] }, 1, 0] } },
                  cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
                  linkedStudents: {
                    $sum: {
                      $cond: [{ $ne: [{ $ifNull: ['$studentUser', null] }, null] }, 1, 0],
                    },
                  },
                },
              },
            ])
          ).catch(() => [])
        : Promise.resolve(null),
    ]);

    const presentedTrials = req.user.role === 'teacher'
      ? (trials || []).map(sanitizeTrialForTeacher)
      : (trials || []).map((t) => {
          const trackingUrl = buildTrialTrackingUrl(t._id, 'ar');
          const trackingUrlEn = buildTrialTrackingUrl(t._id, 'en');
          const closingRescue = computeClosingRescueMeta(t);
          const isReadyToClose = t.status === 'completed' || Boolean(t.assessment?.evaluatedAt);
          const closingOffer = isReadyToClose
            ? buildPostTrialClosingOffer({ trial: t, countryCode: resolveCountryCodeForTrial(t, 'EG') })
            : null;
          return {
            ...t,
            trackingUrl,
            negotiationSla: computeNegotiationSla(t),
            closingRescue,
            ...(isReadyToClose
              ? {
                  closingOffer,
                  closingWhatsAppMessage: buildPostTrialWhatsappSummary({ trial: t, reportUrl: trackingUrl, closingOffer, locale: 'ar' }),
                  closingWhatsAppMessageEn: buildPostTrialWhatsappSummary({ trial: t, reportUrl: trackingUrlEn, closingOffer, locale: 'en' }),
                }
              : {}),
          };
        });

    let summary;
    if (req.user.role === 'admin') {
      const row = Array.isArray(aggRows) && aggRows[0] ? aggRows[0] : null;
      const list = Array.isArray(trials) ? trials : [];
      if (row) {
        const completedCount = Number(row.completed || 0);
        const convertedPaidCount = Number(row.convertedPaid || 0);
        summary = {
          totalAll: Number(row.totalAll || 0),
          pending: Number(row.pending || 0),
          incompleteLeads: Number(row.incompleteLeads || 0),
          closingRescue: Number(row.closingRescue || 0),
          convertedPaid: convertedPaidCount,
          trialToPaidRate: completedCount > 0 ? Math.round((convertedPaidCount / completedCount) * 1000) / 10 : 0,
          scheduled: Number(row.scheduled || 0),
          completed: completedCount,
          no_show: Number(row.no_show || 0),
          cancelled: Number(row.cancelled || 0),
          linkedStudents: Number(row.linkedStudents || 0),
        };
      } else {
        const completedCount = list.filter((t) => t.status === 'completed').length;
        const convertedPaidCount = list.filter((t) => Boolean(t.paidConvertedAt)).length;
        summary = {
          totalAll: Number(total || list.length),
          pending: list.filter((t) => t.status === 'pending').length,
          incompleteLeads: list.filter((t) => t.bookingStage === 'contact_captured' && t.status === 'pending').length,
          closingRescue: list.filter((t) => t.status === 'completed' && !t.paidConvertedAt).length,
          convertedPaid: convertedPaidCount,
          trialToPaidRate: completedCount > 0 ? Math.round((convertedPaidCount / completedCount) * 1000) / 10 : 0,
          scheduled: list.filter((t) => t.status === 'scheduled').length,
          completed: completedCount,
          no_show: list.filter((t) => t.status === 'no_show').length,
          cancelled: list.filter((t) => t.status === 'cancelled').length,
          linkedStudents: list.filter((t) => Boolean(t.studentUser)).length,
        };
      }
    }

    res.json({
      success: true,
      trials: presentedTrials,
      ...(summary ? { summary } : {}),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum) || 1
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'فشل جلب طلبات الحصص التجريبية' });
  }
});

// @route   GET /api/trials/my
// @desc    Trial requests submitted by / linked to the signed-in student or guardian
// @access  Protected (student, guardian)
router.get('/my', protect, authorize('student', 'guardian'), requireActiveGuardianProfile, async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const mine = MOCK_TRIALS.filter((t) => String(t.studentUser || '') === String(req.user.id) || String(t.submittedBy || '') === String(req.user.id));
    return res.json({ success: true, trials: mine });
  }
  try {
    if (!isObjectIdLike(req.user.id)) return res.json({ success: true, trials: [] });
    const trials = await TrialRequest.find({
      $or: [{ studentUser: req.user.id }, { submittedBy: req.user.id }]
    })
      .select('studentName age gender preferredTrack preferredTimeSlot preferredDay preferredDate status referenceNumber scheduledSession assignedTeacher assessment.level assessment.recommendedTrack createdAt')
      .populate({ path: 'assignedTeacher', select: 'personalInfo.fullName user', populate: { path: 'user', select: 'name' } })
      .populate('scheduledSession', 'scheduledAt status meetingLink meetingProvider duration')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    const safeTrials = (trials || []).map((item) => {
      if (!item?.scheduledSession || typeof item.scheduledSession !== 'object') return item;
      const canSeeMeeting = item.scheduledSession.status === 'accepted'
        && sessionParticipantWindow(item.scheduledSession).within;
      if (canSeeMeeting) return item;
      const { meetingLink, ...restSession } = item.scheduledSession;
      return { ...item, scheduledSession: restSession };
    });
    return res.json({ success: true, trials: safeTrials });
  } catch (error) {
    return res.status(500).json({ error: 'تعذر تحميل طلبات الحصص التجريبية' });
  }
});

// @route   GET /api/trials/by-session/:sessionId
// @desc    Resolve the trial request behind a trial Session (for the teacher evaluation flow)
// @access  Protected (teacher assigned to the trial, admin)
router.get('/by-session/:sessionId', protect, authorize('admin', 'teacher'), async (req, res) => {
  if (isMockMode && !isDBConnected()) {
    const trial = MOCK_TRIALS.find((t) => String(t.scheduledSession?._id || t.scheduledSession || '') === String(req.params.sessionId));
    return trial ? res.json({ success: true, trial }) : res.status(404).json({ error: 'لا يوجد طلب تجريبي مرتبط بهذه الحصة' });
  }
  try {
    if (!isObjectIdLike(req.params.sessionId)) return res.status(400).json({ error: 'معرف الحصة غير صالح' });
    const rawTrial = await TrialRequest.findOne({ scheduledSession: req.params.sessionId })
      .select('studentName guardianName age gender country interestedCountryCode whatsappPhone phone additionalLearners familyStudyMode preferredTrack currentLevel assignedTeacher status assessment notes')
      .lean();
    if (!rawTrial) return res.status(404).json({ error: 'لا يوجد طلب تجريبي مرتبط بهذه الحصة' });
    if (req.user.role === 'teacher') {
      const teacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacherDoc || String(rawTrial.assignedTeacher || '') !== String(teacherDoc._id)) {
        return res.status(403).json({ error: 'غير مصرح بالاطلاع على هذا الطلب' });
      }
    }
    await ensurePricingConfigLoaded();
    const reportUrl = buildTrialTrackingUrl(rawTrial._id);
    const hasAssessment = rawTrial.status === 'completed' || Boolean(rawTrial.assessment?.evaluatedAt);
    const closingOffer = buildPostTrialClosingOffer({
      trial: rawTrial,
      countryCode: resolveCountryCodeForTrial(rawTrial, 'EG'),
    });
    const whatsappSummary = hasAssessment
      ? buildPostTrialWhatsappSummary({ trial: rawTrial, reportUrl, closingOffer, locale: 'ar' })
      : '';
    // Never expose raw parent/student contact numbers to teacher role
    const safeTrial = { ...rawTrial };
    delete safeTrial.whatsappPhone;
    delete safeTrial.phone;
    return res.json({
      success: true,
      trial: safeTrial,
      reportUrl,
      closingOffer,
      ...(whatsappSummary ? { whatsappSummary } : {}),
    });
  } catch (error) {
    return res.status(500).json({ error: 'تعذر تحميل بيانات الحصة التجريبية' });
  }
});

// @route   POST /api/trials/admin/:id/split-family
// @desc    Split a multi-learner family trial into individual linked TrialRequests so each learner can be assigned their own teacher
// @access  Protected (admin)
router.post('/admin/:id/split-family', protect, authorize('admin'), async (req, res) => {
  try {
    const trialId = String(req.params.id || '').trim();
    const goalToCategory = (goal) => {
      if (goal === 'memorization') return 'memorization';
      if (goal === 'tajweed' || goal === 'ijaza' || goal === 'tajweed_ijazah') return 'tajweed_ijazah';
      if (goal === 'foundation') return 'kids_foundation';
      return null;
    };

    if (isMockMode && !isDBConnected()) {
      const parent = MOCK_TRIALS.find((t) => String(t._id) === trialId);
      if (!parent) return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
      const extras = Array.isArray(parent.additionalLearners) ? parent.additionalLearners : [];
      if (extras.length === 0) return res.status(400).json({ error: 'هذا الطلب لا يحتوي على متعلّمين إضافيين للفصل' });
      if (parent.familySplitDone) return res.status(409).json({ error: 'تم فصل متعلّمي هذه الأسرة بالفعل', code: 'FAMILY_ALREADY_SPLIT' });
      const groupId = parent.familyGroupId || generateFamilyGroupId();
      parent.familyGroupId = groupId;
      parent.familySplitDone = true;
      const created = extras.map((member, idx) => {
        const childDoc = {
          _id: `mock-trial-fam-${Date.now()}-${idx}`,
          studentName: member.name || `${parent.guardianName || parent.studentName} — متعلّم ${idx + 2}`,
          guardianName: parent.guardianName || parent.studentName,
          whatsappPhone: parent.whatsappPhone,
          phone: parent.phone || parent.whatsappPhone,
          age: member.age,
          gender: member.gender,
          beneficiaryRelation: member.relation || 'child',
          learningGoal: member.learningGoal || 'assessment',
          preferredTrack: goalToCategory(member.learningGoal),
          preferredTeacherGender: member.preferredTeacherGender || 'any',
          guardianMaleTeacherConsent: Boolean(member.guardianMaleTeacherConsent),
          enrollmentSection: member.relation === 'self_female' ? 'ladies' : 'men_children',
          preferredDate: parent.preferredDate,
          preferredDay: parent.preferredDay,
          preferredTimeSlot: parent.preferredTimeSlot,
          preferredTimeExact: parent.preferredTimeExact,
          preferredTimezone: parent.preferredTimezone,
          bookingStage: parent.bookingStage || 'completed',
          country: parent.country || 'مصر',
          city: parent.city || 'القاهرة',
          referenceNumber: generateTrialReference(),
          familyGroupId: groupId,
          familyStudyMode: parent.familyStudyMode || 'separate',
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        MOCK_TRIALS.unshift(childDoc);
        return childDoc;
      });
      return res.status(201).json({ success: true, familyGroupId: groupId, createdCount: created.length, trials: created });
    }

    if (!isObjectIdLike(trialId)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح', code: 'INVALID_TRIAL_ID' });
    }
    const parent = await TrialRequest.findById(trialId);
    if (!parent) return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    const extras = Array.isArray(parent.additionalLearners) ? parent.additionalLearners : [];
    if (extras.length === 0) {
      return res.status(400).json({ error: 'هذا الطلب لا يحتوي على متعلّمين إضافيين للفصل', code: 'NO_ADDITIONAL_LEARNERS' });
    }
    if (parent.familySplitDone) {
      return res.status(409).json({ error: 'تم فصل متعلّمي هذه الأسرة بالفعل', code: 'FAMILY_ALREADY_SPLIT' });
    }

    const groupId = parent.familyGroupId || generateFamilyGroupId();
    parent.familyGroupId = groupId;
    parent.familySplitDone = true;

    const created = [];
    for (let idx = 0; idx < extras.length; idx += 1) {
      const member = extras[idx];
      const childDoc = new TrialRequest({
        studentName: member.name || `${parent.guardianName || parent.studentName} — متعلّم ${idx + 2}`,
        guardianName: parent.guardianName || parent.studentName,
        whatsappPhone: parent.whatsappPhone,
        phone: parent.phone || parent.whatsappPhone,
        email: parent.email || '',
        age: member.age,
        gender: member.gender,
        beneficiaryRelation: member.relation || 'child',
        learningGoal: member.learningGoal || 'assessment',
        preferredTrack: goalToCategory(member.learningGoal),
        preferredTeacherGender: member.preferredTeacherGender || 'any',
        guardianMaleTeacherConsent: Boolean(member.guardianMaleTeacherConsent),
        enrollmentSection: member.relation === 'self_female' ? 'ladies' : 'men_children',
        preferredDate: parent.preferredDate,
        preferredDay: parent.preferredDay,
        preferredTimeSlot: parent.preferredTimeSlot,
        preferredTimeExact: parent.preferredTimeExact,
        preferredTimezone: parent.preferredTimezone,
        bookingStage: parent.bookingStage || 'completed',
        country: parent.country || 'مصر',
        city: parent.city || 'القاهرة',
        referenceNumber: generateTrialReference(),
        familyGroupId: groupId,
        familyStudyMode: parent.familyStudyMode || 'separate',
        interestedPlanId: parent.interestedPlanId,
        interestedSessionCount: parent.interestedSessionCount,
        interestedLearners: parent.interestedLearners,
        interestedCountryCode: parent.interestedCountryCode,
        utmSource: parent.utmSource,
        utmMedium: parent.utmMedium,
        utmCampaign: parent.utmCampaign,
        utmContent: parent.utmContent,
        notes: `جزء من طلب عائلي (${groupId}) مرتبط بالمرجع ${parent.referenceNumber || ''}`,
        status: 'pending',
      });
      await childDoc.save();
      created.push(childDoc);
    }
    await parent.save();

    logAdminAction({
      adminId: req.user.id,
      action: 'split_family_trial',
      targetType: 'TrialRequest',
      targetId: parent._id,
      metadata: { familyGroupId: groupId, createdCount: created.length },
    }).catch(() => {});

    return res.status(201).json({
      success: true,
      familyGroupId: groupId,
      createdCount: created.length,
      trials: created,
    });
  } catch (error) {
    return res.status(500).json({ error: 'تعذّر فصل طلبات الأسرة الآن' });
  }
});

// @route   GET /api/trials/:id
// @desc    Get trial request details
// @access  Protected (admin, teacher)
/**
 * OPS-11 — turn a trial request into a real student account (and optionally an
 * initial `pending_payment` subscription), in one admin action.
 */
router.post('/admin/:id/convert-to-student', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: 'معرّف الطلب غير صالح', code: 'INVALID_TRIAL_ID' });
    }

    const trial = await TrialRequest.findById(req.params.id);
    if (!trial) return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود', code: 'TRIAL_NOT_FOUND' });

    if (['cancelled'].includes(trial.status)) {
      return res.status(409).json({
        error: 'لا يمكن تحويل طلب تجريبي ملغى إلى طالب',
        code: 'TRIAL_CANCELLED',
      });
    }

    // Idempotency: an already-converted trial must not create a second account.
    if (trial.studentUser) {
      const already = await User.findById(trial.studentUser).select('_id name email').lean();
      if (already) {
        return res.status(409).json({
          error: 'هذا الطلب التجريبي مرتبط بحساب طالب بالفعل',
          code: 'TRIAL_ALREADY_CONVERTED',
          studentId: String(already._id),
        });
      }
    }

    const shouldCreateSubscription = req.body?.createSubscription !== false;
    let selectedQuote = null;
    if (shouldCreateSubscription) {
      const explicitPlan = String(req.body?.planKey || '').trim();
      const planKey = explicitPlan || resolveRecommendedPlanKeyForTrial(trial);
      const plan = isActivePlan(planKey) ? getSubscriptionTier(planKey) : null;
      if (!plan) {
        return res.status(400).json({ error: 'باقة الاشتراك غير معروفة', code: 'INVALID_PLAN_KEY' });
      }
      const requestedPack = Number(req.body?.sessionCount || trial.assessment?.recommendedSessionsPerMonth || 0);
      const sessionCount = plan.allowedSessionPacks.includes(requestedPack)
        ? requestedPack
        : plan.allowedSessionPacks[0];
      const countryCode = resolveCountryCodeForTrial(trial, 'EG');
      await ensurePricingConfigLoaded();
      selectedQuote = quoteSubscription({ planKey: plan.key, sessionCount, countryCode });
    }

    const rawPhone = String(trial.whatsappPhone || trial.phone || '').trim();
    const storedPhone = normalizeStoredPhone(rawPhone);
    const email = String(trial.email || '').trim().toLowerCase();
    const enrollmentSection = trial.gender === 'female' ? 'ladies' : 'men_children';

    let student = await findStudentUserForTrial(trial);
    let createdAccount = false;
    let rawSetupToken = '';

    if (!student) {
      const accountEmail = email || (storedPhone ? syntheticPhoneEmail(storedPhone, 'student') : '');
      if (!accountEmail) {
        return res.status(400).json({
          error: 'لا يوجد بريد أو رقم هاتف صالح لإنشاء حساب الطالب',
          code: 'TRIAL_CONTACT_MISSING',
        });
      }

      const emailOwner = await User.findOne({ email: accountEmail }).select('role');
      if (emailOwner && emailOwner.role !== 'student') {
        return res.status(409).json({
          error: 'البريد مستخدم بحساب آخر غير الطلاب — استخدم بريداً مختلفاً',
          code: 'EMAIL_IN_USE_BY_OTHER_ROLE',
        });
      }

      const isMinor = Number(trial.age) > 0 && Number(trial.age) < 18;
      // Random placeholder password; a 72h single-use setup token lets the learner/parent
      // set their own password directly from WhatsApp (works even for phone-only trials).
      const generatedPassword = crypto.randomBytes(24).toString('base64url');
      rawSetupToken = crypto.randomBytes(32).toString('hex');
      const hashedSetupToken = crypto.createHash('sha256').update(rawSetupToken).digest('hex');

      student = await User.create({
        name: String(trial.studentName || 'طالب').trim().slice(0, 100),
        email: accountEmail,
        password: generatedPassword,
        role: 'student',
        enrollmentSection,
        phone: rawPhone || undefined,
        phoneNormalized: storedPhone || undefined,
        whatsappPhone: rawPhone || undefined,
        phoneVerified: false,
        mustChangePassword: true,
        passwordResetToken: hashedSetupToken,
        passwordResetExpires: new Date(Date.now() + 72 * 60 * 60 * 1000),
        isActive: true,
        ...(Number(trial.age) > 0 ? { age: Number(trial.age) } : {}),
        ...(trial.gender ? { gender: trial.gender } : {}),
        ...(trial.preferredTrack ? { preferredTrack: trial.preferredTrack } : {}),
        ...(trial.currentLevel ? { currentLevel: trial.currentLevel } : {}),
        ...(isMinor && trial.guardianName ? {
          guardianContact: {
            name: String(trial.guardianName).slice(0, 100),
            phone: rawPhone.slice(0, 32),
            relationship: 'guardian',
          },
        } : {}),
        onboarding: { required: false, completed: true },
      });
      createdAccount = true;
    }

    const previousStudentUser = trial.studentUser ? String(trial.studentUser) : null;

    trial.studentUser = student._id;
    trial.convertedAt = new Date();
    trial.convertedBy = req.user.id;
    await trial.save();

    if (trial.referralCode && student?._id) {
      const { processReferralSignup } = require('./referrals');
      void processReferralSignup(trial.referralCode, student._id).catch((refErr) =>
        console.warn('[trials] convert referral attribution warning:', refErr?.message || refErr)
      );
    }

    // Attach the (already scheduled) trial session to the new account.
    if (trial.scheduledSession) {
      await Session.updateOne(
        { _id: trial.scheduledSession, $or: [{ student: { $exists: false } }, { student: null }] },
        { $set: { student: student._id } }
      ).catch(() => {});
    }

    // For minor / child trials, automatically provision & link the Guardian account so the parent
    // immediately gains GuardianDashboard oversight and Family Bundle access without manual relinking.
    let guardianUserId = null;
    const isChildTrial = (Number(trial.age) > 0 && Number(trial.age) < 18) || trial.beneficiaryRelation === 'child';
    if (isChildTrial && storedPhone && canPersistDraft(Guardian, 'findOne')) {
      try {
        const guardianEmail = syntheticPhoneEmail(storedPhone, 'guardian');
        let guardianUser = await User.findOne({
          role: 'guardian',
          $or: [{ phoneNormalized: storedPhone }, { email: guardianEmail }],
        });
        if (!guardianUser && guardianEmail) {
          const emailTaken = await User.findOne({ email: guardianEmail }).select('_id');
          if (!emailTaken) {
            guardianUser = await User.create({
              name: String(trial.guardianName || trial.studentName || 'ولي أمر').trim().slice(0, 100),
              email: guardianEmail,
              password: crypto.randomBytes(24).toString('base64url'),
              role: 'guardian',
              phone: rawPhone || undefined,
              phoneNormalized: storedPhone,
              whatsappPhone: rawPhone || undefined,
              mustChangePassword: true,
              isActive: true,
              onboarding: { required: false, completed: true },
            });
          }
        }
        if (guardianUser) {
          guardianUserId = String(guardianUser._id);
          let guardianDoc = await Guardian.findOne({ user: guardianUser._id });
          if (!guardianDoc) {
            guardianDoc = await Guardian.create({
              user: guardianUser._id,
              children: [{
                student: student._id,
                relationship: 'guardian',
                permissions: {
                  viewProgress: true,
                  viewGrades: true,
                  viewAttendance: true,
                  receiveNotifications: true,
                  approveEnrollments: true,
                },
              }],
            });
          } else {
            const alreadyLinked = (guardianDoc.children || []).some(
              (c) => String(c.student?._id || c.student) === String(student._id)
            );
            if (!alreadyLinked) {
              guardianDoc.children.push({
                student: student._id,
                relationship: 'guardian',
                permissions: {
                  viewProgress: true,
                  viewGrades: true,
                  viewAttendance: true,
                  receiveNotifications: true,
                  approveEnrollments: true,
                },
              });
              await guardianDoc.save();
            }
          }
        }
      } catch (guardianLinkErr) {
        console.warn('[trials] automatic guardian link failed:', guardianLinkErr?.message || guardianLinkErr);
      }
    }

    // Bridge the analytics identity: visit → trial lead → student account.
    try {
      const trialLink = await IdentityLink.findOne({ leadType: 'trial', leadId: trial._id }).lean();
      if (trialLink?.visitorId) {
        await linkVisitToLead({
          visitorId: trialLink.visitorId,
          sessionId: trialLink.sessionId,
          leadType: 'student',
          leadId: student._id,
          userId: student._id,
          phone: student.phone,
          email: student.email,
          name: student.name,
          req,
        });
      }
    } catch (linkError) {
      console.warn('[analytics] trial→student identity link failed:', linkError?.message || linkError);
    }

    let subscription = null;
    if (shouldCreateSubscription && selectedQuote) {
      const existingPending = await StudentSubscription.findOne({
        student: student._id,
        status: 'pending_payment',
      });

      if (existingPending) {
        subscription = existingPending;
      } else {
        const { plan } = selectedQuote;
        subscription = await StudentSubscription.create({
          student: student._id,
          planKey: plan.key,
          section: enrollmentSection,
          sessionCount: selectedQuote.sessionCount,
          sessionsUsed: 0,
          sessionsRemaining: selectedQuote.sessionCount,
          currency: selectedQuote.currency,
          pricingRegion: selectedQuote.region,
          countryCode: selectedQuote.countryCode,
          pricePerSessionMinor: selectedQuote.pricePerSessionMinor,
          totalAmountMinor: selectedQuote.totalAmountMinor,
          status: 'pending_payment',
          preferredTeacher: trial.assignedTeacher || undefined,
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
      }
    }

    const paymentPath = subscription
      ? `/payment/manual?subscription=${subscription._id}&student=${student._id}`
      : '';
    const passwordSetupPath = createdAccount && rawSetupToken
      ? `/reset-password#token=${encodeURIComponent(rawSetupToken)}${paymentPath ? `&next=${encodeURIComponent(paymentPath)}` : ''}`
      : '';

    await logAdminAction({
      req,
      action: 'trial.converted_to_student',
      entityType: 'trial',
      entityId: String(trial._id),
      reason: 'تحويل طلب حصة تجريبية إلى حساب طالب',
      metadata: {
        studentId: String(student._id),
        createdAccount,
        subscriptionId: subscription ? String(subscription._id) : null,
        planKey: subscription ? subscription.planKey : null,
      },
      before: { studentUser: previousStudentUser, status: trial.status },
      after: { studentId: String(student._id), subscriptionStatus: subscription ? subscription.status : null },
    });

    return res.json({
      success: true,
      trialId: String(trial._id),
      studentId: String(student._id),
      guardianUserId,
      createdAccount,
      linkedExistingAccount: !createdAccount,
      subscriptionId: subscription ? String(subscription._id) : null,
      paymentPath,
      ...(passwordSetupPath ? { passwordSetupPath } : {}),
      student: {
        _id: student._id,
        name: student.name,
        email: student.email,
        phone: student.phone || '',
      },
    });
  } catch (error) {
    const status = error?.status || 400;
    return res.status(status).json({
      error: safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

const VALID_CLOSING_STAGES = new Set([
  '',
  'new_completed',
  'contacted',
  'hesitant',
  'negotiating',
  'promised_to_pay',
  'won',
  'lost',
]);

const VALID_HESITATION_REASONS = new Set([
  '',
  'price',
  'schedule',
  'parent_approval',
  'change_teacher',
  'busy_now',
  'no_response',
  'other',
]);

function normalizeClosingCountryKey(trial) {
  const iso = String(trial?.interestedCountryCode || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(iso)) return iso;
  const raw = String(trial?.country || '').trim();
  const map = {
    'مصر': 'EG',
    Egypt: 'EG',
    'السعودية': 'SA',
    'المملكة العربية السعودية': 'SA',
    'Saudi Arabia': 'SA',
    'الإمارات': 'AE',
    'الامارات': 'AE',
    UAE: 'AE',
    'الكويت': 'KW',
    Kuwait: 'KW',
    'قطر': 'QA',
    Qatar: 'QA',
    'البحرين': 'BH',
    Bahrain: 'BH',
    'عُمان': 'OM',
    'عمان': 'OM',
    Oman: 'OM',
    'الأردن': 'JO',
    Jordan: 'JO',
    'أمريكا': 'US',
    USA: 'US',
    'بريطانيا': 'GB',
    UK: 'GB',
    'ألمانيا': 'DE',
    Germany: 'DE',
    'فرنسا': 'FR',
    France: 'FR',
    'كندا': 'CA',
    Canada: 'CA',
    'أستراليا': 'AU',
    Australia: 'AU',
    'تركيا': 'TR',
    Turkey: 'TR',
  };
  return map[raw] || raw || 'UNKNOWN';
}

router.get('/admin/closing-roi', protect, authorize('admin'), async (req, res) => {
  try {
    const rawDays = String(req.query?.days || '30').trim().toLowerCase();
    const isAll = rawDays === 'all';
    const parsedDays = Number.parseInt(rawDays, 10);
    const windowDays = isAll ? 0 : Math.min(365, Math.max(1, Number.isFinite(parsedDays) ? parsedDays : 30));
    const now = new Date();
    const nowMs = now.getTime();
    const since = windowDays > 0 ? new Date(nowMs - windowDays * 24 * 60 * 60 * 1000) : null;

    let rows = [];
    if (isMockMode && mongoose.connection.readyState !== 1 && TrialRequest.find === mongoose.Model.find) {
      rows = MOCK_TRIALS.filter((t) => !since || new Date(t.createdAt || 0) >= since);
    } else {
      const filter = since ? { createdAt: { $gte: since } } : {};
      rows = await TrialRequest.find(filter)
        .select(
          '_id status bookingStage country interestedCountryCode assignedTeacher paidConvertedAt paidAmountMinor paidCurrency closingStage hesitationReason nextFollowUpAt closingFollowUpCount utmSource utmCampaign assessment.evaluatedAt createdAt updatedAt'
        )
        .populate({
          path: 'assignedTeacher',
          select: 'personalInfo.fullName user',
          populate: { path: 'user', select: 'name' },
        })
        .sort({ createdAt: -1 })
        .limit(2500)
        .lean();
    }

    let totalTrials = 0;
    let bookedTrials = 0;
    let incompleteLeads = 0;
    let scheduled = 0;
    let completed = 0;
    let paidConverted = 0;
    let unpaidCompleted = 0;
    let urgentRescueCount = 0;
    let overdueFollowUpsCount = 0;
    let convertHoursSum = 0;
    let convertHoursCount = 0;

    const revenueMap = new Map();
    const hesitationMap = new Map();
    const teacherMap = new Map();
    const countryMap = new Map();
    const campaignMap = new Map();

    const bumpRev = (map, currencyRaw, minorRaw) => {
      const minor = Number(minorRaw || 0);
      if (!Number.isFinite(minor) || minor <= 0) return;
      const cur = String(currencyRaw || 'EGP').trim().toUpperCase() || 'EGP';
      const entry = map.get(cur) || { currency: cur, totalMinor: 0, count: 0 };
      entry.totalMinor += minor;
      entry.count += 1;
      map.set(cur, entry);
    };

    for (const row of rows || []) {
      totalTrials += 1;
      const isIncomplete = row.bookingStage === 'contact_captured' && row.status === 'pending';
      const isCompleted = row.status === 'completed';
      const isScheduled = row.status === 'scheduled';
      const isPaid = Boolean(row.paidConvertedAt);

      if (isIncomplete) incompleteLeads += 1;
      else bookedTrials += 1;
      if (isScheduled) scheduled += 1;
      if (isCompleted) completed += 1;
      if (isPaid) {
        paidConverted += 1;
        bumpRev(revenueMap, row.paidCurrency, row.paidAmountMinor);
        const startAnchor = row.assessment?.evaluatedAt || row.createdAt;
        if (startAnchor) {
          const hrs = (new Date(row.paidConvertedAt).getTime() - new Date(startAnchor).getTime()) / 3600000;
          if (Number.isFinite(hrs) && hrs >= 0 && hrs <= 24 * 60) {
            convertHoursSum += hrs;
            convertHoursCount += 1;
          }
        }
      } else {
        if (isCompleted) {
          unpaidCompleted += 1;
          const meta = computeClosingRescueMeta(row);
          if (meta.urgent) urgentRescueCount += 1;
        }
        if (row.nextFollowUpAt && new Date(row.nextFollowUpAt).getTime() <= nowMs) {
          overdueFollowUpsCount += 1;
        }
        if (isCompleted || isIncomplete || row.hesitationReason) {
          const reasonKey = String(row.hesitationReason || '').trim() || (isCompleted ? 'unspecified' : '');
          if (reasonKey) {
            hesitationMap.set(reasonKey, (hesitationMap.get(reasonKey) || 0) + 1);
          }
        }
      }

      // Country breakdown
      const countryKey = normalizeClosingCountryKey(row);
      const cRec = countryMap.get(countryKey) || {
        country: countryKey,
        trials: 0,
        incomplete: 0,
        completed: 0,
        paid: 0,
        revenueMap: new Map(),
      };
      cRec.trials += 1;
      if (isIncomplete) cRec.incomplete += 1;
      if (isCompleted) cRec.completed += 1;
      if (isPaid) {
        cRec.paid += 1;
        bumpRev(cRec.revenueMap, row.paidCurrency, row.paidAmountMinor);
      }
      countryMap.set(countryKey, cRec);

      // Campaign breakdown
      const campaignKey = String(row.utmCampaign || '').trim() || String(row.utmSource || '').trim() || 'direct';
      const sourceKey = String(row.utmSource || '').trim() || 'direct';
      const campId = `${sourceKey}::${campaignKey}`;
      const campRec = campaignMap.get(campId) || {
        campaign: campaignKey,
        source: sourceKey,
        trials: 0,
        completed: 0,
        paid: 0,
      };
      campRec.trials += 1;
      if (isCompleted) campRec.completed += 1;
      if (isPaid) campRec.paid += 1;
      campaignMap.set(campId, campRec);

      // Teacher closing leaderboard (only trials with an assigned teacher)
      if (row.assignedTeacher && (isCompleted || isPaid)) {
        const tId = String(row.assignedTeacher?._id || row.assignedTeacher);
        const tName = row.assignedTeacher?.personalInfo?.fullName
          || row.assignedTeacher?.user?.name
          || 'معلم';
        const tRec = teacherMap.get(tId) || {
          teacherId: tId,
          teacherName: tName,
          completed: 0,
          paid: 0,
          unpaidRescue: 0,
          convertHoursSum: 0,
          convertHoursCount: 0,
        };
        if (isCompleted) tRec.completed += 1;
        if (isPaid) {
          tRec.paid += 1;
          const anchor = row.assessment?.evaluatedAt || row.createdAt;
          if (anchor) {
            const hrs = (new Date(row.paidConvertedAt).getTime() - new Date(anchor).getTime()) / 3600000;
            if (Number.isFinite(hrs) && hrs >= 0 && hrs <= 24 * 60) {
              tRec.convertHoursSum += hrs;
              tRec.convertHoursCount += 1;
            }
          }
        } else if (isCompleted) {
          tRec.unpaidRescue += 1;
        }
        teacherMap.set(tId, tRec);
      }
    }

    const formatRevList = (map) =>
      Array.from(map.values())
        .map((r) => ({
          currency: r.currency,
          totalMajor: Math.round((r.totalMinor / 100) * 100) / 100,
          count: r.count,
        }))
        .sort((a, b) => b.count - a.count);

    const totalHesitations = Array.from(hesitationMap.values()).reduce((sum, n) => sum + n, 0);
    const hesitationBreakdown = Array.from(hesitationMap.entries())
      .map(([reason, count]) => ({
        reason,
        count,
        sharePct: totalHesitations > 0 ? Math.round((count / totalHesitations) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const byTeacher = Array.from(teacherMap.values())
      .map((t) => {
        const denom = Math.max(t.completed, t.paid);
        return {
          teacherId: t.teacherId,
          teacherName: t.teacherName,
          completed: t.completed,
          paid: t.paid,
          unpaidRescue: t.unpaidRescue,
          conversionRate: denom > 0 ? Math.round((t.paid / denom) * 1000) / 10 : 0,
          avgHoursToConvert: t.convertHoursCount > 0 ? Math.round((t.convertHoursSum / t.convertHoursCount) * 10) / 10 : null,
        };
      })
      .sort((a, b) => b.paid - a.paid || b.conversionRate - a.conversionRate || b.completed - a.completed)
      .slice(0, 25);

    const byCountry = Array.from(countryMap.values())
      .map((c) => {
        const denom = Math.max(c.completed, c.paid);
        return {
          country: c.country,
          trials: c.trials,
          incomplete: c.incomplete,
          completed: c.completed,
          paid: c.paid,
          conversionRate: denom > 0 ? Math.round((c.paid / denom) * 1000) / 10 : 0,
          revenueByCurrency: formatRevList(c.revenueMap),
        };
      })
      .sort((a, b) => b.trials - a.trials)
      .slice(0, 25);

    const byCampaign = Array.from(campaignMap.values())
      .map((c) => {
        const denom = Math.max(c.completed, c.paid);
        return {
          campaign: c.campaign,
          source: c.source,
          trials: c.trials,
          completed: c.completed,
          paid: c.paid,
          conversionRate: denom > 0 ? Math.round((c.paid / denom) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.paid - a.paid || b.trials - a.trials)
      .slice(0, 25);

    const completedDenom = Math.max(completed, paidConverted);
    return res.json({
      windowDays,
      summary: {
        totalTrials,
        bookedTrials,
        incompleteLeads,
        scheduled,
        completed,
        paidConverted,
        unpaidCompleted,
        urgentRescueCount,
        overdueFollowUpsCount,
        trialToPaidRate: bookedTrials > 0 ? Math.round((paidConverted / bookedTrials) * 1000) / 10 : 0,
        completedToPaidRate: completedDenom > 0 ? Math.round((paidConverted / completedDenom) * 1000) / 10 : 0,
        avgHoursToConvert: convertHoursCount > 0 ? Math.round((convertHoursSum / convertHoursCount) * 10) / 10 : null,
        revenueByCurrency: formatRevList(revenueMap),
      },
      hesitationBreakdown,
      byTeacher,
      byCountry,
      byCampaign,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/admin/:id/closing-followup', protect, authorize('admin'), async (req, res) => {
  try {
    if (!isObjectIdLike(req.params.id)) {
      return res.status(400).json({ error: 'معرف الطلب غير صالح' });
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : undefined;
    const rawStage = req.body?.closingStage !== undefined ? String(req.body.closingStage || '').trim() : undefined;
    const rawReason = req.body?.hesitationReason !== undefined ? String(req.body.hesitationReason || '').trim() : undefined;
    const logContact = req.body?.logContact !== false;

    if (rawStage !== undefined && !VALID_CLOSING_STAGES.has(rawStage)) {
      return res.status(400).json({ error: 'حالة متابعة الإغلاق غير صالحة' });
    }
    if (rawReason !== undefined && !VALID_HESITATION_REASONS.has(rawReason)) {
      return res.status(400).json({ error: 'سبب التردد غير صالح' });
    }

    let nextFollowUpAtValue;
    if (req.body?.nextFollowUpAt !== undefined) {
      if (req.body.nextFollowUpAt === null || req.body.nextFollowUpAt === '') {
        nextFollowUpAtValue = null;
      } else {
        const parsedNext = new Date(req.body.nextFollowUpAt);
        if (Number.isNaN(parsedNext.getTime())) {
          return res.status(400).json({ error: 'تاريخ المتابعة القادم غير صالح' });
        }
        nextFollowUpAtValue = parsedNext;
      }
    }

    const now = new Date();
    const setFields = {};
    if (logContact) {
      setFields.lastClosingFollowUpAt = now;
    }
    if (note !== undefined && (note || req.body?.clearNote)) {
      setFields.closingFollowUpNote = note;
    }
    if (rawStage !== undefined) {
      setFields.closingStage = rawStage;
    } else if (logContact) {
      setFields.closingStage = rawReason ? 'hesitant' : 'contacted';
    }
    if (rawReason !== undefined) {
      setFields.hesitationReason = rawReason;
    }
    if (nextFollowUpAtValue !== undefined) {
      setFields.nextFollowUpAt = nextFollowUpAtValue;
    }

    const update = {
      ...(logContact ? { $inc: { closingFollowUpCount: 1 } } : {}),
      ...(Object.keys(setFields).length > 0 ? { $set: setFields } : {}),
      $push: {
        closingHistory: {
          $each: [{
            at: now,
            by: req.user.id,
            stage: setFields.closingStage || '',
            hesitationReason: rawReason || '',
            note: note || '',
          }],
          $slice: -20,
        },
      },
    };
    const updated = await TrialRequest.findByIdAndUpdate(req.params.id, update, { new: true })
      .select('_id status closingFollowUpCount lastClosingFollowUpAt closingFollowUpNote closingStage hesitationReason nextFollowUpAt closingHistory paidConvertedAt')
      .lean();
    if (!updated) {
      return res.status(404).json({ error: 'الطلب التجريبي غير موجود' });
    }

    await logAdminAction({
      req,
      action: 'trial.closing_followup_logged',
      entityType: 'trial',
      entityId: String(updated._id),
      reason: note || 'تسجيل متابعة إغلاق الاشتراك بعد التقييم',
      metadata: {
        closingFollowUpCount: updated.closingFollowUpCount,
        closingStage: updated.closingStage || '',
        hesitationReason: updated.hesitationReason || '',
        nextFollowUpAt: updated.nextFollowUpAt || null,
      },
    }).catch(() => {});

    return res.json({
      success: true,
      trialId: String(updated._id),
      closingFollowUpCount: Number(updated.closingFollowUpCount || 0),
      lastClosingFollowUpAt: updated.lastClosingFollowUpAt || null,
      closingFollowUpNote: updated.closingFollowUpNote || '',
      closingStage: updated.closingStage || '',
      hesitationReason: updated.hesitationReason || '',
      nextFollowUpAt: updated.nextFollowUpAt || null,
      closingHistory: Array.isArray(updated.closingHistory) ? updated.closingHistory : [],
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/admin/:id/mark-paid', protect, authorize('admin'), async (req, res) => {
  try {
    if (!isObjectIdLike(req.params.id)) {
      return res.status(400).json({ error: 'معرف الطلب غير صالح' });
    }
    const markPaid = req.body?.paid !== false;
    const now = new Date();
    const update = markPaid
      ? { $set: { paidConvertedAt: now, closingStage: 'won', nextFollowUpAt: null } }
      : {
          $set: { closingStage: 'contacted' },
          $unset: { paidConvertedAt: 1, paidPaymentId: 1, paidAmountMinor: 1, paidCurrency: 1 },
        };

    const updated = await TrialRequest.findByIdAndUpdate(req.params.id, update, { new: true })
      .select('_id paidConvertedAt closingStage')
      .lean();
    if (!updated) {
      return res.status(404).json({ error: 'الطلب التجريبي غير موجود' });
    }

    await logAdminAction({
      req,
      action: markPaid ? 'trial.marked_paid_converted' : 'trial.unmarked_paid_converted',
      entityType: 'trial',
      entityId: String(updated._id),
      reason: markPaid ? 'تأكيد إتمام الاشتراك المدفوع للطلب التجريبي' : 'إلغاء علامة الاشتراك المدفوع عن الطلب التجريبي',
    }).catch(() => {});

    return res.json({
      success: true,
      trialId: String(updated._id),
      paidConvertedAt: updated.paidConvertedAt || null,
      closingStage: updated.closingStage || '',
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/:id', protect, authorize('admin', 'teacher'), async (req, res) => {
  try {
    if (!isObjectIdLike(req.params.id)) {
      return res.status(400).json({ error: 'معرف الطلب غير صالح' });
    }
    const trial = await TrialRequest.findById(req.params.id)
      .populate({
        path: 'assignedTeacher',
        select: 'personalInfo academicInfo rating user',
        populate: { path: 'user', select: 'name email phone' }
      })
      .populate('scheduledSession')
      .populate('assessment.assignedCircle')
      .populate('assessment.evaluatedBy', 'personalInfo user');

    if (!trial) {
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }

    if (req.user.role === 'teacher') {
      const teacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacherDoc || !trial.assignedTeacher || String(trial.assignedTeacher._id || trial.assignedTeacher) !== String(teacherDoc._id)) {
        return res.status(403).json({ error: 'غير مصرح بالاطلاع على هذا الطلب' });
      }
      return res.json({
        success: true,
        trial: sanitizeTrialForTeacher(trial),
      });
    }

    res.json({
      success: true,
      trial
    });
  } catch (error) {
    res.status(500).json({ error: 'فشل جلب تفاصيل الحصة التجريبية' });
  }
});

// @route   PUT /api/trials/:id/assign
// @desc    Assign teacher, schedule session & create Session record (Admin only)
// @access  Protected (admin only)
router.put('/:id/assign', protect, authorize('admin'), async (req, res) => {
  try {
    const { teacherId, scheduledAt, timezone, meetingProvider, notes } = req.body;

    if (!teacherId || !scheduledAt) {
      return res.status(400).json({ error: 'يجب تحديد المعلم وموعد الجلسة' });
    }

    if (isMockMode && !isDBConnected()) {
      const trial = MOCK_TRIALS.find(t => t._id === req.params.id) || MOCK_TRIALS[0];
      if (trial) {
        const mockTimezone = safeTimeZone(timezone || 'Africa/Cairo');
        const mockScheduledAt = parseRequestedDateTime(scheduledAt, mockTimezone);
        if (!mockScheduledAt || mockScheduledAt.getTime() <= Date.now()) {
          return res.status(400).json({ error: 'يجب اختيار موعد مستقبلي صحيح', code: 'INVALID_SESSION_TIME' });
        }
        trial.assignedTeacher = teacherId;
        trial.status = 'scheduled';
        const mockSessionId = 'mock-session-trial-' + Date.now();
        const session = {
          _id: mockSessionId,
          teacher: teacherId,
          type: 'trial',
          status: 'accepted',
          scheduledAt: mockScheduledAt,
          duration: 30,
          timezone: mockTimezone,
          meetingLink: `/live/session_${mockSessionId}`,
          meetingProvider: meetingProvider === 'zoom' && process.env.ZOOM_MEETING_BASE_URL ? 'zoom' : 'livekit'
        };
        trial.scheduledSession = session;
        if (notes) trial.notes = notes;
        return res.json({
          success: true,
          message: 'تم تعيين المعلم وجدولة الحصة التجريبية بنجاح',
          trial,
          session
        });
      }
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }

    if (!isObjectIdLike(req.params.id) || !isObjectIdLike(teacherId)) {
      return res.status(400).json({ error: 'معرف الطلب أو المعلم غير صالح' });
    }

    const trial = await TrialRequest.findById(req.params.id);
    if (!trial) {
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }
    if (['completed', 'cancelled'].includes(trial.status)) {
      return res.status(409).json({ error: 'لا يمكن جدولة طلب مكتمل أو ملغى', code: 'TRIAL_NOT_SCHEDULABLE' });
    }

    const teacher = await Teacher.findOne({
      _id: teacherId,
      status: 'approved',
      isVerified: true
    }).populate('user');
    if (!teacher) {
      return res.status(404).json({ error: 'المعلم المحدد غير موجود أو غير متاح' });
    }

    if (trial.learningGoal === 'ijaza' && !teacherIsIjazahCertified(teacher)) {
      return res.status(400).json({
        error: 'جلسة الإجازة تُسند فقط إلى معلم أو معلمة مجازين.',
        code: 'IJAZAH_TEACHER_REQUIRED',
      });
    }

    // Attempt to match or find student User account (explicit link, email, or phone)
    const studentUser = await findStudentUserForTrial(trial);

    const { assertGenderAndAgeCompatibility } = require('../utils/safeguarding');
    assertGenderAndAgeCompatibility({
      student: {
        gender: trial.gender || studentUser?.gender,
        age: trial.age ?? studentUser?.age,
      },
      teacher,
      guardianMaleTeacherConsent: Boolean(trial.guardianMaleTeacherConsent),
      enforceGirlGuardianConsent: true,
    });
    if (studentUser && (studentUser.gender || studentUser.age != null)) {
      assertGenderAndAgeCompatibility({
        student: {
          gender: studentUser.gender || trial.gender,
          age: studentUser.age ?? trial.age,
        },
        teacher,
        guardianMaleTeacherConsent: Boolean(trial.guardianMaleTeacherConsent),
        enforceGirlGuardianConsent: true,
      });
    }

    const resolvedTimezone = safeTimeZone(timezone || teacher.availabilityTimezone || 'Africa/Cairo');
    const sessionDate = parseRequestedDateTime(scheduledAt, resolvedTimezone);
    if (!sessionDate || sessionDate.getTime() <= Date.now()) {
      return res.status(400).json({
        error: 'يجب اختيار موعد مستقبلي صحيح',
        code: 'INVALID_SESSION_TIME',
        timezone: resolvedTimezone,
      });
    }

    const availability = teacherAvailabilityDecision(teacher, sessionDate, 30);
    if (!availability.allowed) {
      return res.status(409).json({
        error: 'هذا الموعد خارج أوقات توفر المعلم',
        code: availability.code || 'TEACHER_UNAVAILABLE',
        teacherTimezone: availability.timeZone || resolvedTimezone,
      });
    }

    const activeSessions = await Session.find({
      teacher: teacher._id,
      status: { $in: ['pending', 'accepted', 'completed'] },
      // A rescheduled trial must not conflict with its own previous session.
      ...(trial.scheduledSession ? { _id: { $ne: trial.scheduledSession } } : {}),
    }).select('scheduledAt duration');
    const conflict = (activeSessions || []).find((active) => overlaps(
      sessionDate,
      30,
      active.scheduledAt,
      active.duration || 60,
    ));
    if (conflict) {
      return res.status(409).json({
        error: 'هذا الموعد يتعارض مع حصة أخرى لدى المعلم',
        code: 'TEACHER_SLOT_CONFLICT',
      });
    }

    // Rescheduling: cancel the previously generated session so it does not linger.
    const previousSessionId = trial.scheduledSession;
    if (previousSessionId) {
      await Session.findByIdAndUpdate(previousSessionId, { status: 'cancelled' });
    }

    const provider = meetingProvider || process.env.DEFAULT_MEETING_PROVIDER || 'livekit';

    // Create session record in Session model
    const session = new Session({
      teacher: teacher._id,
      student: studentUser ? studentUser._id : undefined,
      type: 'trial',
      status: 'accepted',
      scheduledAt: sessionDate,
      duration: 30, // Free trial standard duration: 30 mins
      timezone: resolvedTimezone,
      notes: notes || ('حصة تجريبية للطالب: ' + trial.studentName)
    });

    // Attach meeting link using meetingService
    meetingService.attachToSession(session, provider);
    await session.save();

    // Update TrialRequest record
    trial.assignedTeacher = teacher._id;
    trial.scheduledSession = session._id;
    if (studentUser && !trial.studentUser) trial.studentUser = studentUser._id;
    trial.status = 'scheduled';
    if (notes) trial.notes = notes;
    await trial.save();

    enqueueMetaScheduleEvent({
      eventId: trial.metaEventId ? `${trial.metaEventId}_scheduled` : undefined,
      phone: trial.whatsappPhone || trial.phone,
      firstName: trial.studentName,
      clientIp: req.ip,
      userAgent: req.get('user-agent'),
    });

    await logAdminAction({
      req,
      action: previousSessionId ? 'trial.rescheduled' : 'trial.assigned',
      entityType: 'trial_request',
      entityId: trial._id,
      reason: notes || '',
      metadata: {
        teacherId: String(teacher._id),
        sessionId: String(session._id),
        scheduledAt: sessionDate.toISOString(),
        studentLinked: Boolean(studentUser),
      },
    }).catch((auditErr) => console.warn('Trial assign audit error:', auditErr.message));

    const localWhen = sessionDate.toLocaleString('ar-EG', { timeZone: resolvedTimezone });

    // Notify teacher if user object exists
    if (teacher.user) {
      try {
        await notifyUser(teacher.user._id || teacher.user, {
          type: 'session-accepted',
          title: { ar: 'حصة تجريبية جديدة مسندة إليك', en: 'New trial class assigned to you' },
          message: {
            ar: 'تم تعيين حصة تجريبية للطالب ' + trial.studentName + ' في موعد ' + localWhen + ' (' + resolvedTimezone + ')',
            en: 'A trial class with ' + trial.studentName + ' was scheduled for ' + sessionDate.toISOString() + ' (' + resolvedTimezone + ')',
          },
          data: { session: session._id, trialId: trial._id, actionUrl: '/teacher/dashboard' }
        });
      } catch (notifyErr) {
        console.warn('Trial assign notification error:', notifyErr.message);
      }
    }

    // Notify the student account (and its linked guardians through the notification service)
    const notifyTargets = new Set();
    if (studentUser) notifyTargets.add(String(studentUser._id));
    if (trial.submittedBy) notifyTargets.add(String(trial.submittedBy));
    for (const targetId of notifyTargets) {
      notifyUser(targetId, {
        type: 'session-accepted',
        title: { ar: 'تم تأكيد موعد الحصة التجريبية', en: 'Your trial class is scheduled' },
        message: {
          ar: 'موعد الحصة التجريبية للطالب ' + trial.studentName + ': ' + localWhen + ' (' + resolvedTimezone + ')',
          en: 'Trial class for ' + trial.studentName + ' is scheduled for ' + sessionDate.toISOString() + ' (' + resolvedTimezone + ')',
        },
        data: { session: session._id, trialId: trial._id },
        priority: 'high',
      }).catch((notifyErr) => console.warn('Trial student notification error:', notifyErr.message));
    }

    res.json({
      success: true,
      message: 'تم تعيين المعلم وجدولة الحصة التجريبية بنجاح',
      trial,
      session,
      studentLinked: Boolean(studentUser),
    });
  } catch (error) {
    if (error?.status === 400 || error?.status === 403) {
      return res.status(error.status).json({
        error: String(error.publicMessage || error.message || 'تعذر تعيين المعلم بسبب ضوابط الحماية'),
        code: error.code || 'SAFEGUARDING_VALIDATION_FAILED',
      });
    }
    res.status(500).json({ error: 'فشل تعيين المعلم وجدولة الحصة' });
  }
});

// @route   PUT /api/trials/:id/status
// @desc    Mark a trial request as cancelled or no-show (Admin only)
// @access  Protected (admin only)
router.put('/:id/status', protect, authorize('admin'), async (req, res) => {
  const nextStatus = String(req.body?.status || '');
  const reason = String(req.body?.reason || '').trim().slice(0, 500);
  if (!['cancelled', 'no_show', 'pending'].includes(nextStatus)) {
    return res.status(400).json({ error: 'حالة غير صالحة', code: 'INVALID_TRIAL_STATUS' });
  }
  if (isMockMode && !isDBConnected()) {
    const trial = MOCK_TRIALS.find(t => t._id === req.params.id);
    if (!trial) return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    trial.status = nextStatus;
    return res.json({ success: true, trial });
  }
  try {
    if (!isObjectIdLike(req.params.id)) return res.status(400).json({ error: 'معرف الطلب غير صالح' });
    const trial = await TrialRequest.findById(req.params.id);
    if (!trial) return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    if (trial.status === 'completed') {
      return res.status(409).json({ error: 'لا يمكن تعديل حالة حصة مكتملة', code: 'TRIAL_ALREADY_COMPLETED' });
    }
    if (nextStatus === 'cancelled' && trial.scheduledSession) {
      await Session.findByIdAndUpdate(trial.scheduledSession, { status: 'cancelled' });
    }
    trial.status = nextStatus;
    if (reason) trial.notes = [trial.notes, reason].filter(Boolean).join('\n');
    await trial.save();
    await logAdminAction({
      req,
      action: 'trial.status.' + nextStatus,
      entityType: 'trial_request',
      entityId: trial._id,
      reason,
    }).catch((auditErr) => console.warn('Trial status audit error:', auditErr.message));
    return res.json({ success: true, trial });
  } catch (error) {
    return res.status(500).json({ error: 'تعذر تحديث حالة الطلب' });
  }
});

// @route   PUT /api/trials/:id/assess
// @desc    Record teacher assessment, mark trial completed, and auto-enroll into circle if provided
// @access  Protected (teacher, admin)
router.put('/:id/assess', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const {
      level,
      recommendedTrack,
      recommendedPlanKey,
      recommendedSessionsPerMonth,
      strengths,
      nextMilestone,
      notes,
      assignedCircleId,
    } = req.body;
    const cleanPlanKey = isActivePlan(recommendedPlanKey) ? String(recommendedPlanKey).trim() : '';
    const parsedSessions = [4, 8, 12, 24].includes(Number(recommendedSessionsPerMonth))
      ? Number(recommendedSessionsPerMonth)
      : 8;
    const cleanStrengths = String(strengths || '').trim().slice(0, 400);
    const cleanMilestone = String(nextMilestone || '').trim().slice(0, 300);

    if (isMockMode && !isDBConnected()) {
      const trial = MOCK_TRIALS.find(t => t._id === req.params.id) || MOCK_TRIALS[0];
      if (trial) {
        trial.status = 'completed';
        trial.assessment = {
          level: level || 'intermediate',
          recommendedTrack: recommendedTrack || trial.preferredTrack || 'memorization',
          recommendedPlanKey: cleanPlanKey,
          recommendedSessionsPerMonth: parsedSessions,
          strengths: cleanStrengths,
          nextMilestone: cleanMilestone,
          notes: notes || '',
          assignedCircle: assignedCircleId || 'mock-circle-1',
          evaluatedAt: new Date()
        };
        const reportUrl = buildTrialTrackingUrl(trial._id);
        return res.json({
          success: true,
          message: 'تم تسجيل تقييم الحصة التجريبية بنجاح وتحديث حالتها إلى مكتملة',
          trial,
          reportUrl,
          closingOffer: buildPostTrialClosingOffer({ trial, countryCode: detectCountryFromRequest(req) }),
          whatsappSummary: buildPostTrialWhatsappSummary({ trial, reportUrl, locale: 'ar' }),
          enrolledCircle: assignedCircleId ? { circleId: assignedCircleId, name: 'حلقة الإتقان' } : null,
          enrollmentNote: assignedCircleId ? 'تم إلحاق الطالب بالحلقة الجماعية بنجاح' : ''
        });
      }
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }

    if (!isObjectIdLike(req.params.id)) {
      return res.status(400).json({ error: 'معرف الطلب غير صالح' });
    }
    if (assignedCircleId && !isObjectIdLike(assignedCircleId)) {
      return res.status(400).json({ error: 'معرف الحلقة غير صالح' });
    }
    const validLevels = ['beginner', 'intermediate', 'advanced', 'ijazah'];
    const validTracks = ['memorization', 'tajweed_ijazah', 'kids_foundation'];
    if (level && !validLevels.includes(level)) {
      return res.status(400).json({ error: 'مستوى غير صالح' });
    }
    if (recommendedTrack && !validTracks.includes(recommendedTrack)) {
      return res.status(400).json({ error: 'مسار غير صالح' });
    }

    const trial = await TrialRequest.findById(req.params.id);
    if (!trial) {
      return res.status(404).json({ error: 'طلب الحصة التجريبية غير موجود' });
    }

    // Resolve teacher profile
    let teacherProfileId = null;
    if (req.user.role === 'teacher') {
      const teacherDoc = await Teacher.findOne({ user: req.user.id });
      if (!teacherDoc) {
        return res.status(400).json({ error: 'لم يتم العثور على بروفايل المعلم الخاص بك' });
      }
      if (!trial.assignedTeacher || String(trial.assignedTeacher) !== String(teacherDoc._id)) {
        return res.status(403).json({ error: 'هذا الطلب التجريبي غير مسند إليك' });
      }
      teacherProfileId = teacherDoc._id;
    } else if (trial.assignedTeacher) {
      teacherProfileId = trial.assignedTeacher;
    }

    // Only a scheduled (or re-assessed completed) trial may be assessed. A
    // cancelled / no-show / never-scheduled request must never flip to
    // "completed" or overwrite the learner's level.
    if (!['scheduled', 'completed'].includes(trial.status)) {
      return res.status(409).json({
        error: 'لا يمكن تقييم طلب تجريبي غير مجدول أو ملغى أو مسجل كغياب',
        code: 'TRIAL_NOT_ASSESSABLE',
        status: trial.status,
      });
    }

    // Build assessment object
    trial.assessment = {
      evaluatedBy: teacherProfileId,
      level: level || 'beginner',
      recommendedTrack: recommendedTrack || trial.preferredTrack || 'memorization',
      recommendedPlanKey: cleanPlanKey,
      recommendedSessionsPerMonth: parsedSessions,
      strengths: cleanStrengths,
      nextMilestone: cleanMilestone,
      notes: String(notes || '').slice(0, 2000),
      assignedCircle: assignedCircleId || undefined,
      evaluatedAt: new Date()
    };

    trial.status = 'completed';

    // The linked booked session must be completed through the session
    // completion flow (teacher evaluation + earning ledger) before assessment.
    if (trial.scheduledSession) {
      const linkedSession = await Session.findById(trial.scheduledSession);
      if (linkedSession) {
        if (linkedSession.scheduledAt && new Date(linkedSession.scheduledAt).getTime() > Date.now()) {
          return res.status(409).json({
            error: 'لا يمكن اعتماد تقييم الحصة التجريبية قبل موعد انعقادها',
            code: 'SESSION_NOT_STARTED',
          });
        }
        const absentOrExcused = (linkedSession.attendance || []).some(
          (entry) => ['absent', 'excused'].includes(String(entry.status || ''))
        );
        if (absentOrExcused || ['cancelled', 'no-show', 'rejected'].includes(linkedSession.status)) {
          return res.status(409).json({
            error: 'لا يمكن إكمال تقييم حصة تجريبية ملغاة أو مسجل بها غياب الطالب',
            code: 'SESSION_ATTENDANCE_NOT_ELIGIBLE',
          });
        }
        if (linkedSession.status !== 'completed') {
          return res.status(409).json({
            error: 'أنهِ الحصة التجريبية أولاً من لوحة الحصص (إنهاء + تقرير) ثم سجّل التقييم',
            code: 'SESSION_NOT_COMPLETED',
            sessionStatus: linkedSession.status,
          });
        }
      }
    }

    let enrolledCircle = null;
    let enrollmentNote = '';

    // Record circle recommendation only — actual circle enrollment strictly requires paid subscription placement.
    if (assignedCircleId) {
      const circle = await GroupCircle.findById(assignedCircleId).select('_id name code teacher status');
      if (!circle) {
        return res.status(404).json({ error: 'الحلقة المرشحة غير موجودة' });
      }
      if (
        req.user.role === 'teacher' &&
        String(circle.teacher) !== String(teacherProfileId)
      ) {
        return res.status(403).json({ error: 'لا يمكنك ترشيح حلقة لا تديرها' });
      }
      trial.assessment.assignedCircle = circle._id;
      enrollmentNote = 'تم حفظ توصية الحلقة ضمن التقييم؛ يتم التسكين الفعلي فور تفعيل الاشتراك المدفوع.';
    } else {
      trial.assessment.assignedCircle = undefined;
    }

    const studentUser = await findStudentUserForTrial(trial);
    if (studentUser && level) {
      studentUser.currentLevel = level;
      await studentUser.save();
    }

    await trial.save();

    if (req.user.role === 'admin') {
      await logAdminAction({
        req,
        action: 'trial.assessed',
        entityType: 'trial_request',
        entityId: trial._id,
        metadata: { level: trial.assessment.level, recommendedTrack: trial.assessment.recommendedTrack },
      }).catch((auditErr) => console.warn('Trial assess audit error:', auditErr.message));
    }

    await ensurePricingConfigLoaded();
    const reportUrl = buildTrialTrackingUrl(trial._id);
    const closingOffer = buildPostTrialClosingOffer({
      trial,
      countryCode: resolveCountryCodeForTrial(trial, detectCountryFromRequest(req)),
    });
    const whatsappSummary = buildPostTrialWhatsappSummary({
      trial,
      reportUrl,
      closingOffer,
      locale: 'ar',
    });

    // Fire-and-forget automatic WhatsApp + Email + in-app report delivery (idempotent once per trial)
    void deliverTrialAssessmentReady(trial, { reportUrl, closingOffer }).catch((deliverErr) =>
      console.warn('[trials] automatic assessment delivery warning:', deliverErr?.message || deliverErr)
    );

    res.json({
      success: true,
      message: 'تم تسجيل تقييم الحصة التجريبية بنجاح وتحديث حالتها إلى مكتملة',
      trial,
      reportUrl,
      closingOffer,
      whatsappSummary,
      enrolledCircle,
      enrollmentNote
    });
  } catch (error) {
    res.status(500).json({ error: 'فشل تسجيل تقييم الحصة التجريبية' });
  }
});

module.exports = router;
// Reused by the guardian dashboard so a parent books the child's trial through
// the exact same validated pipeline (direct-teacher flow included).
module.exports.createTrialRequest = createTrialRequest;
module.exports.buildTrialTrackingUrl = buildTrialTrackingUrl;
module.exports.buildPostTrialClosingOffer = buildPostTrialClosingOffer;
module.exports.buildPostTrialWhatsappSummary = buildPostTrialWhatsappSummary;
module.exports.resolveCountryCodeForTrial = resolveCountryCodeForTrial;
module.exports.computeClosingRescueMeta = computeClosingRescueMeta;
