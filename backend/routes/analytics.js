const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const SiteVisit = require('../models/SiteVisit');
const TeacherFunnelSession = require('../models/TeacherFunnelSession');
const VisitorProfile = require('../models/VisitorProfile');
const IdentityLink = require('../models/IdentityLink');
const GuardianDraft = require('../models/GuardianDraft');
const CampaignSpend = require('../models/CampaignSpend');
const Payment = require('../models/Payment');
const TrialRequest = require('../models/TrialRequest');
const StudentSubscription = require('../models/StudentSubscription');
const { protect, authorize, readAccessTokenIfValid } = require('../middleware/auth');
const { resolveClientIp } = require('../middleware/userRateLimit');
const { safeErrorMessage } = require('../utils/safeError');
const { detectCountryFromRequest } = require('../config/geoPricing');
const { logAdminAction } = require('../services/adminAudit');
const { capiConfigured } = require('../services/metaCapi');
const { SUPPORTED_CURRENCIES } = require('../utils/paymentIntegrity');
const {
  isIntelEnabled,
  maskIp,
  resolveClickId,
  campaignKeyFrom,
  sanitizeIntent,
  stageName,
  applyVisitToProfile,
  uaFamily,
  normalizeWaRef,
  ensureWaRef,
  waRefFor,
  scoreProfile,
} = require('../services/analyticsIntel');

const SUPPORTED_LOCALES = new Set(['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']);
const VALID_PLATFORMS = new Set(['web', 'pwa', 'android', 'ios']);
const VALID_DEVICES = new Set(['mobile', 'tablet', 'desktop', 'unknown']);
const VALID_FUNNEL_STATUSES = new Set(['visited', 'in_progress', 'submitted']);
const ACADEMY_TIMEZONE = process.env.ANALYTICS_TIMEZONE || 'Africa/Cairo';

function cleanString(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function hashClientIp(req) {
  const ip = resolveClientIp(req) || '';
  if (!ip) return '';
  const salt = process.env.ANALYTICS_IP_SALT || process.env.JWT_SECRET || 'wn-analytics-salt';
  return crypto.createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

function detectDeviceFromUA(ua = '') {
  const lower = String(ua || '').toLowerCase();
  if (!lower) return 'unknown';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(lower)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(lower)) return 'mobile';
  return 'desktop';
}

function resolvePlatform(body, req) {
  const headerPlatform = cleanString(req.get('x-app-platform') || '', 20).toLowerCase();
  const bodyPlatform = cleanString(body?.platform || '', 20).toLowerCase();
  if (VALID_PLATFORMS.has(bodyPlatform)) return bodyPlatform;
  if (VALID_PLATFORMS.has(headerPlatform)) return headerPlatform;
  return 'web';
}

function resolveDevice(body, req, platform) {
  const raw = cleanString(body?.deviceType || '', 20).toLowerCase();
  if (VALID_DEVICES.has(raw)) return raw;
  if (platform === 'android' || platform === 'ios') return 'mobile';
  return detectDeviceFromUA(req.get('user-agent'));
}

function normalizeRoutePath(raw = '/') {
  let clean = cleanString(raw, 200);
  if (!clean) return { path: '/', rawPath: '/', detectedLocale: '' };
  clean = clean.split('?')[0].split('#')[0];
  if (!clean.startsWith('/')) clean = `/${clean}`;
  clean = clean.replace(/\/{2,}/g, '/');
  if (clean.length > 1 && clean.endsWith('/')) clean = clean.slice(0, -1);

  const segments = clean.split('/').filter(Boolean);
  let detectedLocale = '';
  let normalized = clean;
  if (segments.length > 0 && SUPPORTED_LOCALES.has(segments[0].toLowerCase())) {
    detectedLocale = segments[0].toLowerCase();
    normalized = segments.length > 1 ? `/${segments.slice(1).join('/')}` : '/';
  }

  return {
    path: normalized.slice(0, 180) || '/',
    rawPath: clean.slice(0, 200),
    detectedLocale,
  };
}

function normalizeSource(sourceRaw, referrerRaw) {
  const explicit = cleanString(sourceRaw, 80).toLowerCase();
  if (explicit) return explicit;
  const ref = cleanString(referrerRaw, 300);
  if (!ref) return 'direct';
  try {
    const host = new URL(ref).hostname.replace(/^www\./i, '').toLowerCase();
    if (!host || host.includes('wahywanamaa.com') || host === 'localhost') return 'direct';
    if (host.includes('facebook') || host.includes('fb.com') || host === 'l.facebook.com' || host === 'm.facebook.com') return 'facebook';
    if (host.includes('instagram')) return 'instagram';
    if (host.includes('whatsapp') || host === 'wa.me') return 'whatsapp';
    if (host.includes('t.me') || host.includes('telegram')) return 'telegram';
    if (host.includes('google.')) return 'google';
    if (host.includes('youtube') || host === 'youtu.be') return 'youtube';
    if (host.includes('tiktok')) return 'tiktok';
    if (host.includes('twitter') || host === 't.co' || host === 'x.com') return 'x';
    return host.slice(0, 60);
  } catch {
    return 'direct';
  }
}

/** Host only — never persist a full referrer URL (it may carry tokens in the query). */
function extractHostname(referrerRaw) {
  const value = cleanString(referrerRaw, 300);
  if (!value) return '';
  try {
    return new URL(value).hostname.replace(/^www\./i, '').toLowerCase().slice(0, 120);
  } catch {
    return '';
  }
}

function getLocalTimeParts(date = new Date()) {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: ACADEMY_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      weekday: 'short',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const map = {};
    for (const part of parts) map[part.type] = part.value;
    const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const hourNum = Number(map.hour);
    return {
      dateKey: `${map.year}-${map.month}-${map.day}`,
      hourLocal: Number.isFinite(hourNum) ? (hourNum === 24 ? 0 : hourNum) : date.getUTCHours(),
      dayOfWeek: weekdayMap[map.weekday] ?? date.getUTCDay(),
    };
  } catch {
    return {
      dateKey: date.toISOString().slice(0, 10),
      hourLocal: date.getUTCHours(),
      dayOfWeek: date.getUTCDay(),
    };
  }
}

function parseDaysWindow(raw, fallback = 30) {
  const num = Number(raw);
  if ([1, 7, 14, 30, 60, 90, 180].includes(num)) return num;
  if (Number.isFinite(num) && num >= 1 && num <= 180) return Math.round(num);
  return fallback;
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Public ingestion endpoints (Web, PWA, Android & iOS mobile app compatible)
// ---------------------------------------------------------------------------

router.post('/visit', readAccessTokenIfValid, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { path, rawPath, detectedLocale } = normalizeRoutePath(body.path || body.screen || '/');

    // Internal tracking is valuable on lead forms (/free-trial, /start, /register,
    // /payment, /manual-payment): that is exactly where intent is decided.
    // Only operational surfaces with live children or staff tooling are excluded.
    if (/^\/(admin|live|meeting)(\/|$)/i.test(path)) {
      return res.status(202).json({ ok: true, ignored: true });
    }

    const platform = resolvePlatform(body, req);
    const deviceType = resolveDevice(body, req, platform);
    const ipHash = hashClientIp(req);
    const visitorId = cleanString(body.visitorId, 80) || (ipHash ? `anon-${ipHash.slice(0, 16)}` : crypto.randomUUID());
    const sessionId = cleanString(body.sessionId, 80) || visitorId;
    const rawLocale = cleanString(body.locale || detectedLocale || 'ar', 12).toLowerCase();
    const locale = SUPPORTED_LOCALES.has(rawLocale) ? rawLocale : 'ar';
    const appVersion = cleanString(body.appVersion || req.get('x-app-version') || '', 32);
    const source = normalizeSource(body.source, body.referrer);
    const medium = cleanString(body.medium, 60).toLowerCase();
    const campaign = cleanString(body.campaign, 80);
    const utmContent = cleanString(body.utmContent || body.utm_content, 80);
    const utmTerm = cleanString(body.utmTerm || body.utm_term, 80);
    const clickId = resolveClickId(body);
    const country = cleanString(detectCountryFromRequest(req), 2).toUpperCase();
    const ipMasked = maskIp(resolveClientIp(req));
    const referrerHost = extractHostname(body.referrer);
    const eventType = ['pageview', 'intent', 'heartbeat'].includes(body.eventType) ? body.eventType : 'pageview';
    const intent = sanitizeIntent(body.intent);
    const targetId = cleanString(body.targetId, 64);
    const dwellMs = Math.max(0, Math.min(3600000, Number(body.dwellMs) || 0));
    const waRef = normalizeWaRef(body.waRef || body.wa_ref);
    const waSurface = cleanString(body.waSurface || body.surface, 24);
    const userId = req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id)) ? req.user.id : null;

    const now = new Date();
    const { dateKey, hourLocal, dayOfWeek } = getLocalTimeParts(now);

    const doc = {
      visitorId,
      sessionId,
      path,
      rawPath,
      locale,
      platform,
      appVersion,
      deviceType,
      source,
      medium,
      campaign,
      utmContent,
      utmTerm,
      clickIdType: clickId.clickIdType,
      clickIdHash: clickId.clickIdHash,
      referrerHost,
      eventType,
      intent,
      targetId,
      dwellMs,
      country,
      ipMasked,
      userId,
      waRef,
      waSurface,
      userAgentFamily: uaFamily(req.get('user-agent')),
      hourLocal,
      dayOfWeek,
      dateKey,
      ipHash,
      createdAt: now,
    };

    if (!mongoose.connection?.db && SiteVisit.create === mongoose.Model.create) {
      return res.status(202).json({ ok: true, skipped: 'db_offline', waRef: waRef || waRefFor(visitorId) });
    }

    await SiteVisit.create(doc);

    // The read model must never break ingestion: a profile failure is surfaced in
    // logs but the raw event is already durable.
    let profile = null;
    if (isIntelEnabled()) {
      try {
        profile = await applyVisitToProfile(doc);
      } catch (profileError) {
        console.warn('[analytics] visitor profile update failed:', profileError?.message || profileError);
      }
    }

    // Return the visitor's stable WhatsApp reference so the CTA can put it in the
    // wa.me message BEFORE leaving the site (that is the whole attribution bridge).
    let resolvedWaRef = waRef;
    if (!resolvedWaRef && profile) {
      try {
        resolvedWaRef = await ensureWaRef(profile);
      } catch {
        resolvedWaRef = '';
      }
    }
    if (!resolvedWaRef) resolvedWaRef = waRefFor(visitorId);

    return res.status(202).json({ ok: true, waRef: resolvedWaRef });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to record visit') });
  }
});

/**
 * Batched behavioural events (intent + heartbeat). One request carries up to 20
 * events, which is what keeps the per-IP ingest budget healthy behind NAT.
 */
router.post('/event', readAccessTokenIfValid, async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const incoming = Array.isArray(body.events) ? body.events : [];
    if (incoming.length === 0) {
      return res.status(400).json({ error: 'events[] is required', code: 'NO_EVENTS' });
    }
    if (incoming.length > 20) {
      return res.status(400).json({ error: 'A batch may contain at most 20 events', code: 'BATCH_TOO_LARGE' });
    }

    const platform = resolvePlatform(body, req);
    const deviceType = resolveDevice(body, req, platform);
    const ipHash = hashClientIp(req);
    const ipMasked = maskIp(resolveClientIp(req));
    const country = cleanString(detectCountryFromRequest(req), 2).toUpperCase();
    const rawLocale = cleanString(body.locale || 'ar', 12).toLowerCase();
    const locale = SUPPORTED_LOCALES.has(rawLocale) ? rawLocale : 'ar';
    const userId = req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id)) ? req.user.id : null;
    const now = new Date();
    const { dateKey, hourLocal, dayOfWeek } = getLocalTimeParts(now);
    const batchClickId = resolveClickId(body);

    const docs = [];
    for (const raw of incoming) {
      if (!raw || typeof raw !== 'object') continue;
      const type = ['intent', 'heartbeat'].includes(raw.type) ? raw.type : '';
      if (!type) continue;
      const { path } = normalizeRoutePath(raw.path || '/');
      if (/^\/(admin|live|meeting)(\/|$)/i.test(path)) continue;

      const visitorId = cleanString(body.visitorId || raw.visitorId, 80);
      if (!visitorId) continue;

      docs.push({
        visitorId,
        sessionId: cleanString(body.sessionId || raw.sessionId, 80) || visitorId,
        path,
        rawPath: path,
        locale,
        platform,
        deviceType,
        source: normalizeSource(body.source, body.referrer),
        medium: cleanString(body.medium, 60).toLowerCase(),
        campaign: cleanString(body.campaign, 80),
        utmContent: cleanString(body.utmContent, 80),
        utmTerm: cleanString(body.utmTerm, 80),
        clickIdType: batchClickId.clickIdType,
        clickIdHash: batchClickId.clickIdHash,
        referrerHost: extractHostname(body.referrer),
        eventType: type,
        intent: type === 'intent' ? sanitizeIntent(raw.intent) : '',
        targetId: cleanString(raw.targetId, 64),
        dwellMs: Math.max(0, Math.min(3600000, Number(raw.dwellMs) || 0)),
        waRef: normalizeWaRef(raw.waRef || body.waRef),
        waSurface: cleanString(raw.waSurface || raw.surface || body.waSurface, 24),
        country,
        ipMasked,
        userId,
        userAgentFamily: uaFamily(req.get('user-agent')),
        hourLocal,
        dayOfWeek,
        dateKey,
        ipHash,
        createdAt: now,
      });
    }

    if (docs.length === 0) return res.status(202).json({ ok: true, accepted: 0 });
    if (!mongoose.connection?.db && SiteVisit.insertMany === mongoose.Model.insertMany) {
      return res.status(202).json({ ok: true, accepted: 0, skipped: 'db_offline' });
    }

    await SiteVisit.insertMany(docs, { ordered: false });

    if (isIntelEnabled()) {
      for (const doc of docs) {
        try {
          await applyVisitToProfile(doc);
        } catch (profileError) {
          console.warn('[analytics] visitor profile update failed:', profileError?.message || profileError);
        }
      }
    }

    const dropped = Math.max(0, Math.min(100000, Number(body.dropped) || 0));
    if (dropped > 0) {
      console.warn(`[analytics] client reported ${dropped} dropped events before this batch`);
    }

    return res.status(202).json({ ok: true, accepted: docs.length });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to record events') });
  }
});

/**
 * Guardian draft capture for /free-trial and /start.
 * Adult contact only — child name/age/free text are never accepted here.
 */
router.post('/draft', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const visitorId = cleanString(body.visitorId, 80);
    const form = body.form === 'start' ? 'start' : 'free-trial';
    if (!visitorId) return res.status(400).json({ error: 'visitorId is required' });

    const phone = cleanString(body.phone, 40).replace(/[^\d+]/g, '');
    const whatsapp = cleanString(body.whatsapp, 40).replace(/[^\d+]/g, '');
    const email = cleanString(body.email, 160).toLowerCase();
    // A draft without a reachable adult identifier is noise.
    if (phone.replace(/\D/g, '').length < 8 && whatsapp.replace(/\D/g, '').length < 8 && !email) {
      return res.status(202).json({ ok: true, ignored: true });
    }

    const setFields = {
      visitorId,
      sessionId: cleanString(body.sessionId, 80),
      form,
      path: cleanString(body.path, 60) || (form === 'start' ? '/start' : '/free-trial'),
      locale: SUPPORTED_LOCALES.has(cleanString(body.locale, 12).toLowerCase())
        ? cleanString(body.locale, 12).toLowerCase()
        : 'ar',
      step: Math.min(10, Math.max(1, Number(body.step) || 1)),
      hasChildAge: Boolean(body.hasChildAge),
      hasName: Boolean(body.hasName),
      status: 'typing',
      updatedAt: new Date(),
    };
    if (phone) setFields.phone = phone.slice(0, 40);
    if (whatsapp) setFields.whatsapp = whatsapp.slice(0, 40);
    if (email) setFields.email = email.slice(0, 160);
    if (body.countryCode) setFields.countryCode = cleanString(body.countryCode, 8);

    await GuardianDraft.findOneAndUpdate(
      { visitorId, form },
      { $set: setFields, $setOnInsert: { createdAt: new Date() } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );

    return res.status(202).json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to save draft') });
  }
});

router.post('/teacher-funnel', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const sessionId = cleanString(body.sessionId, 80);
    if (!sessionId || sessionId.length < 6) {
      return res.status(400).json({ error: 'Valid sessionId is required' });
    }

    const platform = resolvePlatform(body, req);
    const deviceType = resolveDevice(body, req, platform);
    const ipHash = hashClientIp(req);
    const visitorId = cleanString(body.visitorId, 80) || sessionId;
    const rawLocale = cleanString(body.locale || 'ar', 12).toLowerCase();
    const locale = SUPPORTED_LOCALES.has(rawLocale) ? rawLocale : 'ar';
    const appVersion = cleanString(body.appVersion || req.get('x-app-version') || '', 32);
    const source = normalizeSource(body.source, body.referrer);
    const campaign = cleanString(body.campaign, 80);
    const entryPath = normalizeRoutePath(body.entryPath || '/register/teacher').path;
    const event = cleanString(body.event || 'progress', 60);
    const lastError = cleanString(body.lastError || '', 160);

    const parsedStep = Math.min(5, Math.max(1, Number(body.step) || 1));
    const touchedFieldsCount = Math.min(50, Math.max(0, Number(body.touchedFieldsCount) || 0));
    const filesSelectedCount = Math.min(20, Math.max(0, Number(body.filesSelectedCount) || 0));
    const emailVerified = Boolean(body.emailVerified);

    // Strictly whitelist non-sensitive lead contact fields (NEVER passwords or OTP codes).
    const fullName = cleanString(body.fullName, 120);
    const email = cleanString(body.email, 160).toLowerCase();
    const phone = cleanString(body.phone, 40);
    const whatsapp = cleanString(body.whatsapp, 40);
    const country = cleanString(body.country, 60);
    const genderRaw = cleanString(body.gender, 12).toLowerCase();
    const gender = ['male', 'female'].includes(genderRaw) ? genderRaw : '';

    const now = new Date();
    const existing = await TeacherFunnelSession.findOne({ sessionId });

    const prevMaxStep = existing?.maxStep || 1;
    const nextMaxStep = Math.max(prevMaxStep, parsedStep);
    const prevTouched = existing?.touchedFieldsCount || 0;
    const nextTouched = Math.max(prevTouched, touchedFieldsCount);
    const prevFiles = existing?.filesSelectedCount || 0;
    const nextFiles = Math.max(prevFiles, filesSelectedCount);
    const nextEmailVerified = Boolean(existing?.emailVerified || emailVerified);

    const hasLeadActivity = Boolean(
      nextMaxStep > 1
      || nextTouched > 0
      || nextFiles > 0
      || nextEmailVerified
      || fullName || existing?.fullName
      || email || existing?.email
      || phone || existing?.phone
      || whatsapp || existing?.whatsapp
    );

    let nextStatus = 'visited';
    if (existing?.status === 'submitted' || event === 'submitted') {
      nextStatus = 'submitted';
    } else if (hasLeadActivity) {
      nextStatus = 'in_progress';
    }

    const reachedSet = new Set([...(existing?.reachedSteps || [1]), parsedStep]);
    if (nextStatus === 'submitted') reachedSet.add(5);
    const reachedSteps = Array.from(reachedSet).sort((a, b) => a - b);

    const setFields = {
      visitorId: existing?.visitorId || visitorId,
      status: nextStatus,
      currentStep: nextStatus === 'submitted' ? 5 : parsedStep,
      maxStep: nextStatus === 'submitted' ? 5 : nextMaxStep,
      reachedSteps,
      touchedFieldsCount: nextTouched,
      filesSelectedCount: nextFiles,
      emailVerified: nextEmailVerified,
      platform: existing?.platform || platform,
      appVersion: appVersion || existing?.appVersion || '',
      deviceType: existing?.deviceType && existing.deviceType !== 'unknown' ? existing.deviceType : deviceType,
      locale,
      lastEvent: event,
      lastError,
      lastActiveAt: now,
    };

    if (fullName) setFields.fullName = fullName;
    if (email) setFields.email = email;
    if (phone) setFields.phone = phone;
    if (whatsapp) setFields.whatsapp = whatsapp;
    if (country) setFields.country = country;
    if (gender) setFields.gender = gender;
    if (!existing?.source || existing.source === 'direct') {
      setFields.source = source;
    }
    if (campaign && !existing?.campaign) setFields.campaign = campaign;
    if (nextStatus === 'submitted' && !existing?.submittedAt) {
      setFields.submittedAt = now;
    }

    const updated = await TeacherFunnelSession.findOneAndUpdate(
      { sessionId },
      {
        $set: setFields,
        $setOnInsert: {
          sessionId,
          entryPath,
          ipHash,
          startedAt: now,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );

    return res.status(202).json({
      ok: true,
      status: updated.status,
      maxStep: updated.maxStep,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to record teacher funnel event') });
  }
});

// ---------------------------------------------------------------------------
// Admin-only analytics dashboard endpoints
// ---------------------------------------------------------------------------

router.get('/admin/overview', protect, authorize('admin'), async (req, res) => {
  try {
    const days = parseDaysWindow(req.query.days, 30);
    const platformFilter = cleanString(String(req.query.platform || 'all'), 20).toLowerCase();

    const now = new Date();
    const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const todayKey = getLocalTimeParts(now).dateKey;

    const visitMatch = { createdAt: { $gte: since } };
    const funnelMatch = { startedAt: { $gte: since } };
    if (VALID_PLATFORMS.has(platformFilter)) {
      visitMatch.platform = platformFilter;
      funnelMatch.platform = platformFilter;
    }

    const [
      totalsAgg,
      todayAgg,
      last24hCount,
      hourlyAgg,
      dailyAgg,
      weekdayAgg,
      platformAgg,
      deviceAgg,
      topPagesAgg,
      topSourcesAgg,
      funnelStatusAgg,
    ] = await Promise.all([
      SiteVisit.aggregate([
        { $match: visitMatch },
        {
          $group: {
            _id: null,
            totalVisits: { $sum: 1 },
            uniqueVisitors: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            totalVisits: 1,
            uniqueVisitors: { $size: '$uniqueVisitors' },
          },
        },
      ]),
      SiteVisit.aggregate([
        {
          $match: {
            ...(VALID_PLATFORMS.has(platformFilter) ? { platform: platformFilter } : {}),
            dateKey: todayKey,
          },
        },
        {
          $group: {
            _id: null,
            todayVisits: { $sum: 1 },
            todayUniqueVisitors: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            todayVisits: 1,
            todayUniqueVisitors: { $size: '$todayUniqueVisitors' },
          },
        },
      ]),
      SiteVisit.countDocuments({
        ...(VALID_PLATFORMS.has(platformFilter) ? { platform: platformFilter } : {}),
        createdAt: { $gte: last24h },
      }),
      SiteVisit.aggregate([
        { $match: visitMatch },
        {
          $group: {
            _id: '$hourLocal',
            visits: { $sum: 1 },
            visitors: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            hour: '$_id',
            visits: 1,
            uniqueVisitors: { $size: '$visitors' },
          },
        },
        { $sort: { hour: 1 } },
      ]),
      SiteVisit.aggregate([
        { $match: visitMatch },
        {
          $group: {
            _id: '$dateKey',
            visits: { $sum: 1 },
            visitors: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            date: '$_id',
            visits: 1,
            uniqueVisitors: { $size: '$visitors' },
          },
        },
        { $sort: { date: 1 } },
      ]),
      SiteVisit.aggregate([
        { $match: visitMatch },
        { $group: { _id: '$dayOfWeek', visits: { $sum: 1 } } },
        { $project: { _id: 0, dayOfWeek: '$_id', visits: 1 } },
        { $sort: { dayOfWeek: 1 } },
      ]),
      SiteVisit.aggregate([
        { $match: { createdAt: { $gte: since } } },
        {
          $group: {
            _id: '$platform',
            visits: { $sum: 1 },
            visitors: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            platform: '$_id',
            visits: 1,
            uniqueVisitors: { $size: '$visitors' },
          },
        },
      ]),
      SiteVisit.aggregate([
        { $match: visitMatch },
        { $group: { _id: '$deviceType', visits: { $sum: 1 } } },
        { $project: { _id: 0, deviceType: '$_id', visits: 1 } },
        { $sort: { visits: -1 } },
      ]),
      SiteVisit.aggregate([
        { $match: visitMatch },
        {
          $group: {
            _id: '$path',
            visits: { $sum: 1 },
            visitors: { $addToSet: '$visitorId' },
          },
        },
        {
          $project: {
            _id: 0,
            path: '$_id',
            visits: 1,
            uniqueVisitors: { $size: '$visitors' },
          },
        },
        { $sort: { visits: -1 } },
        { $limit: 10 },
      ]),
      SiteVisit.aggregate([
        { $match: visitMatch },
        { $group: { _id: '$source', visits: { $sum: 1 } } },
        { $project: { _id: 0, source: '$_id', visits: 1 } },
        { $sort: { visits: -1 } },
        { $limit: 8 },
      ]),
      TeacherFunnelSession.aggregate([
        { $match: funnelMatch },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);

    const totals = totalsAgg[0] || { totalVisits: 0, uniqueVisitors: 0 };
    const today = todayAgg[0] || { todayVisits: 0, todayUniqueVisitors: 0 };

    // Build complete 0..23 hour series
    const hourMap = new Map(hourlyAgg.map((item) => [item.hour, item]));
    const hourlyDistribution = Array.from({ length: 24 }, (_, hour) => {
      const row = hourMap.get(hour);
      return {
        hour,
        label: `${String(hour).padStart(2, '0')}:00`,
        visits: row?.visits || 0,
        uniqueVisitors: row?.uniqueVisitors || 0,
      };
    });

    const peakHour = hourlyDistribution.reduce(
      (best, cur) => (cur.visits > best.visits ? cur : best),
      { hour: 0, label: '00:00', visits: 0, uniqueVisitors: 0 }
    );

    // Build complete 0..6 weekday series
    const weekdayMap = new Map(weekdayAgg.map((item) => [item.dayOfWeek, item.visits]));
    const weekdayDistribution = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      visits: weekdayMap.get(dayOfWeek) || 0,
    }));
    const peakDay = weekdayDistribution.reduce(
      (best, cur) => (cur.visits > best.visits ? cur : best),
      { dayOfWeek: 0, visits: 0 }
    );

    // Complete platform map including future native mobile apps (web, pwa, android, ios)
    const platformMap = new Map(platformAgg.map((p) => [p.platform, p]));
    const byPlatform = ['web', 'pwa', 'android', 'ios'].map((platform) => ({
      platform,
      visits: platformMap.get(platform)?.visits || 0,
      uniqueVisitors: platformMap.get(platform)?.uniqueVisitors || 0,
    }));

    const funnelCounts = { visited: 0, in_progress: 0, submitted: 0 };
    for (const row of funnelStatusAgg) {
      if (row._id in funnelCounts) funnelCounts[row._id] = row.count;
    }
    const funnelTotal = funnelCounts.visited + funnelCounts.in_progress + funnelCounts.submitted;

    const canQueryAcademyConversion =
      Boolean(mongoose.connection?.db)
      || TrialRequest.countDocuments !== mongoose.Model.countDocuments
      || StudentSubscription.countDocuments !== mongoose.Model.countDocuments;

    let academyConversion = {
      trialsRequested: 0,
      trialsScheduled: 0,
      trialsCompleted: 0,
      activeSubscriptions: 0,
      trialCompletionRate: 0,
    };
    if (canQueryAcademyConversion) {
      const [trialsRequested, trialsScheduled, trialsCompleted, activeSubscriptions] = await Promise.all([
        Promise.resolve(TrialRequest.countDocuments({ createdAt: { $gte: since } })).catch(() => 0),
        Promise.resolve(TrialRequest.countDocuments({ createdAt: { $gte: since }, status: 'scheduled' })).catch(() => 0),
        Promise.resolve(TrialRequest.countDocuments({ createdAt: { $gte: since }, status: 'completed' })).catch(() => 0),
        Promise.resolve(StudentSubscription.countDocuments({ status: 'active' })).catch(() => 0),
      ]);
      const reqCount = Number(trialsRequested || 0);
      const compCount = Number(trialsCompleted || 0);
      academyConversion = {
        trialsRequested: reqCount,
        trialsScheduled: Number(trialsScheduled || 0),
        trialsCompleted: compCount,
        activeSubscriptions: Number(activeSubscriptions || 0),
        trialCompletionRate: reqCount > 0 ? Math.round((compCount / reqCount) * 1000) / 10 : 0,
      };
    }

    return res.json({
      days,
      timezone: ACADEMY_TIMEZONE,
      platformFilter: VALID_PLATFORMS.has(platformFilter) ? platformFilter : 'all',
      summary: {
        totalVisits: totals.totalVisits,
        uniqueVisitors: totals.uniqueVisitors,
        todayVisits: today.todayVisits,
        todayUniqueVisitors: today.todayUniqueVisitors,
        visitsLast24h: last24hCount,
        avgDailyVisits: days > 0 ? Math.round((totals.totalVisits / days) * 10) / 10 : 0,
        peakHour,
        peakDay,
      },
      hourlyDistribution,
      dailyTrend: dailyAgg,
      weekdayDistribution,
      byPlatform,
      byDevice: deviceAgg,
      topPages: topPagesAgg,
      topSources: topSourcesAgg,
      teacherFunnelSummary: {
        total: funnelTotal,
        visitedOnly: funnelCounts.visited,
        inProgress: funnelCounts.in_progress,
        submitted: funnelCounts.submitted,
        completionRate: funnelTotal > 0 ? Math.round((funnelCounts.submitted / funnelTotal) * 1000) / 10 : 0,
      },
      academyConversion,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load analytics overview') });
  }
});

router.get('/admin/teacher-funnel', protect, authorize('admin'), async (req, res) => {
  try {
    const days = parseDaysWindow(req.query.days, 30);
    const statusFilter = cleanString(String(req.query.status || 'all'), 20).toLowerCase();
    const platformFilter = cleanString(String(req.query.platform || 'all'), 20).toLowerCase();
    const maxStepRaw = Number(req.query.maxStep);
    const maxStepFilter = [1, 2, 3, 4, 5].includes(maxStepRaw) ? maxStepRaw : 0;
    const search = cleanString(String(req.query.search || ''), 80);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(5, Number(req.query.limit) || 25));

    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const baseMatch = { startedAt: { $gte: since } };
    if (VALID_PLATFORMS.has(platformFilter)) {
      baseMatch.platform = platformFilter;
    }

    const listMatch = { ...baseMatch };
    if (VALID_FUNNEL_STATUSES.has(statusFilter)) {
      listMatch.status = statusFilter;
    }
    if (maxStepFilter > 0) {
      listMatch.maxStep = maxStepFilter;
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      listMatch.$or = [
        { fullName: rx },
        { email: rx },
        { phone: rx },
        { whatsapp: rx },
        { country: rx },
        { source: rx },
      ];
    }

    const [
      statusAgg,
      stepAgg,
      sourceAgg,
      totalFiltered,
      sessions,
    ] = await Promise.all([
      TeacherFunnelSession.aggregate([
        { $match: baseMatch },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            avgStep: { $avg: '$maxStep' },
          },
        },
      ]),
      TeacherFunnelSession.aggregate([
        { $match: baseMatch },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            step1: { $sum: { $cond: [{ $gte: ['$maxStep', 1] }, 1, 0] } },
            step2: { $sum: { $cond: [{ $gte: ['$maxStep', 2] }, 1, 0] } },
            step3: { $sum: { $cond: [{ $gte: ['$maxStep', 3] }, 1, 0] } },
            step4: { $sum: { $cond: [{ $gte: ['$maxStep', 4] }, 1, 0] } },
            step5: { $sum: { $cond: [{ $gte: ['$maxStep', 5] }, 1, 0] } },
            submitted: { $sum: { $cond: [{ $eq: ['$status', 'submitted'] }, 1, 0] } },
            stoppedAt1Empty: {
              $sum: { $cond: [{ $eq: ['$status', 'visited'] }, 1, 0] },
            },
            stoppedAt1Started: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'in_progress'] }, { $eq: ['$maxStep', 1] }] },
                  1,
                  0,
                ],
              },
            },
            stoppedAt2: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'in_progress'] }, { $eq: ['$maxStep', 2] }] },
                  1,
                  0,
                ],
              },
            },
            stoppedAt3: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'in_progress'] }, { $eq: ['$maxStep', 3] }] },
                  1,
                  0,
                ],
              },
            },
            stoppedAt4: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'in_progress'] }, { $eq: ['$maxStep', 4] }] },
                  1,
                  0,
                ],
              },
            },
            stoppedAt5: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ['$status', 'in_progress'] }, { $eq: ['$maxStep', 5] }] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      TeacherFunnelSession.aggregate([
        { $match: baseMatch },
        {
          $group: {
            _id: '$source',
            total: { $sum: 1 },
            submitted: { $sum: { $cond: [{ $eq: ['$status', 'submitted'] }, 1, 0] } },
          },
        },
        { $project: { _id: 0, source: '$_id', total: 1, submitted: 1 } },
        { $sort: { total: -1 } },
        { $limit: 8 },
      ]),
      TeacherFunnelSession.countDocuments(listMatch),
      TeacherFunnelSession.find(listMatch)
        .select('-ipHash')
        .sort({ lastActiveAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const counts = { visited: 0, in_progress: 0, submitted: 0 };
    for (const row of statusAgg) {
      if (row._id in counts) counts[row._id] = row.count;
    }
    const total = counts.visited + counts.in_progress + counts.submitted;
    const stepStats = stepAgg[0] || {
      total: 0,
      step1: 0,
      step2: 0,
      step3: 0,
      step4: 0,
      step5: 0,
      submitted: 0,
      stoppedAt1Empty: 0,
      stoppedAt1Started: 0,
      stoppedAt2: 0,
      stoppedAt3: 0,
      stoppedAt4: 0,
      stoppedAt5: 0,
    };

    const stepBreakdown = [
      { step: 1, key: 'step1', reached: stepStats.step1, stoppedHere: stepStats.stoppedAt1Empty + stepStats.stoppedAt1Started },
      { step: 2, key: 'step2', reached: stepStats.step2, stoppedHere: stepStats.stoppedAt2 },
      { step: 3, key: 'step3', reached: stepStats.step3, stoppedHere: stepStats.stoppedAt3 },
      { step: 4, key: 'step4', reached: stepStats.step4, stoppedHere: stepStats.stoppedAt4 },
      { step: 5, key: 'step5', reached: stepStats.step5, stoppedHere: stepStats.stoppedAt5 },
      { step: 6, key: 'submitted', reached: stepStats.submitted, stoppedHere: 0 },
    ];

    return res.json({
      days,
      summary: {
        total,
        visitedOnly: counts.visited,
        inProgress: counts.in_progress,
        submitted: counts.submitted,
        completionRate: total > 0 ? Math.round((counts.submitted / total) * 1000) / 10 : 0,
        bounceRate: total > 0 ? Math.round((counts.visited / total) * 1000) / 10 : 0,
        dropOffRate: total > 0 ? Math.round((counts.in_progress / total) * 1000) / 10 : 0,
      },
      stepBreakdown,
      bySource: sourceAgg,
      pagination: {
        page,
        limit,
        total: totalFiltered,
        totalPages: Math.max(1, Math.ceil(totalFiltered / limit)),
      },
      sessions,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load teacher funnel analytics') });
  }
});

// ---------------------------------------------------------------------------
// Visitor & campaign intelligence (visits center) — admin only
// ---------------------------------------------------------------------------

/**
 * Emergency kill switch: `ANALYTICS_INTEL_DISABLED=true` stops the intelligence
 * surface immediately (the feature is ON by default otherwise). It answers with an
 * explicit code instead of silently empty panels.
 */
function requireIntelEnabled(req, res, next) {
  if (!isIntelEnabled()) {
    return res.status(503).json({
      error: 'مركز ذكاء الزيارات معطّل مؤقتاً بواسطة مفتاح الإيقاف',
      code: 'ANALYTICS_INTEL_DISABLED',
    });
  }
  return next();
}

function serializeProfile(profile, { includeContact = true } = {}) {  const identity = profile?.identity || {};
  const flags = profile?.flags || {};
  const stage = stageName(profile?.stageRank);
  return {
    visitorId: profile?.visitorId || '',
    firstSeenAt: profile?.firstSeenAt || null,
    lastSeenAt: profile?.lastSeenAt || null,
    lastPath: profile?.lastPath || '/',
    pageviews: Number(profile?.pageviews || 0),
    sessions: Number(profile?.sessions || 0),
    intentCount: Number(profile?.intentCount || 0),
    totalDwellMs: Number(profile?.totalDwellMs || 0),
    country: profile?.country || '',
    deviceType: profile?.deviceType || 'unknown',
    platform: profile?.platform || 'web',
    campaignKey: profile?.campaignKey || 'direct|||',
    // WhatsApp attribution bridge: the short code the visitor carried into wa.me.
    waRef: profile?.waRef || '',
    firstTouch: profile?.firstTouch || null,
    lastTouch: profile?.lastTouch || null,
    stage,
    stageRank: Number(profile?.stageRank || 0),
    reach: {
      pricing: Number(profile?.reach?.pricing || 0) === 1,
      trialCta: Number(profile?.reach?.trialCta || 0) === 1,
      whatsapp: Number(profile?.reach?.whatsapp || 0) === 1,
      formStart: Number(profile?.reach?.formStart || 0) === 1,
    },
    flags: {
      isBot: Boolean(flags.isBot),
      botScore: Number(flags.botScore || 0),
      isReturning: Boolean(flags.isReturning) || Number(profile?.sessions || 0) >= 2,
      reasons: Array.isArray(flags.reasons) ? flags.reasons : [],
    },
    identity: {
      hasLead: Boolean(identity.leadType && identity.leadId),
      leadType: identity.leadType || '',
      confidence: Number(identity.confidence || 0),
      displayName: identity.name || '',
      // Approved amendment #4: a verified admin sees the adult contact directly;
      // the minor's name is never stored here in the first place.
      phone: includeContact ? (identity.phone || '') : '',
      whatsapp: includeContact ? (identity.whatsapp || '') : '',
      email: includeContact ? (identity.email || '') : '',
    },
  };
}

function buildVisitorFilter(query = {}) {
  const days = parseDaysWindow(query.days, 30);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const filter = { lastSeenAt: { $gte: since } };

  const country = cleanString(String(query.country || ''), 2).toUpperCase();
  if (country) filter.country = country;

  const device = cleanString(String(query.device || ''), 20).toLowerCase();
  if (VALID_DEVICES.has(device)) filter.deviceType = device;

  const campaign = cleanString(String(query.campaign || ''), 240);
  if (campaign && campaign !== 'all') filter.campaignKey = campaign;

  const stageNameFilter = cleanString(String(query.stage || ''), 20).toLowerCase();
  if (stageNameFilter) {
    const index = require('../services/analyticsIntel').STAGES.indexOf(stageNameFilter);
    if (index >= 0) filter.stageRank = index;
  }

  if (String(query.returning || '') === 'true') filter.sessions = { $gte: 2 };

  const klass = cleanString(String(query.class || ''), 20).toLowerCase();
  if (klass === 'bot') filter.$or = [{ 'flags.isBot': true }, { 'flags.botScore': { $gte: 60 } }];
  else if (klass === 'suspicious') {
    filter['flags.isBot'] = { $ne: true };
    filter['flags.botScore'] = { $gte: 35, $lt: 60 };
  } else if (klass === 'human') {
    // Default display: bots are excluded but never deleted (approved decision #4).
    filter['flags.isBot'] = { $ne: true };
    filter['flags.botScore'] = { $lt: 35 };
  }

  const search = cleanString(String(query.q || ''), 80);
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    filter.$and = [{
      $or: [
        { visitorId: rx },
        { 'identity.name': rx },
        { 'identity.phone': rx },
        { 'identity.whatsapp': rx },
        { 'identity.email': rx },
        // The WhatsApp attribution reference: an admin pastes `WA-XXXXXX` from a
        // chat message and lands on the visitor and its ad campaign immediately.
        { waRef: rx },
      ],
    }];
  }

  return { filter, days, since };
}

router.get('/admin/live', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const windowSec = Math.max(60, Math.min(900, Number(req.query.windowSec) || 300));
    const since = new Date(Date.now() - windowSec * 1000);

    // Read the aggregated read model directly: no .limit() truncation of the
    // raw event log, so identities and stages are complete (approved amendment #5).
    const [profiles, pageviewsLastWindow, botCount] = await Promise.all([
      VisitorProfile.find({ lastSeenAt: { $gte: since }, mergedInto: '' })
        .sort({ lastSeenAt: -1 })
        .limit(200)
        .lean(),
      SiteVisit.countDocuments({ createdAt: { $gte: since }, eventType: 'pageview' }),
      VisitorProfile.countDocuments({ lastSeenAt: { $gte: since }, 'flags.isBot': true }),
    ]);

    const human = profiles.filter((p) => !p?.flags?.isBot);
    const byCountryMap = new Map();
    const byCampaignMap = new Map();
    for (const profile of human) {
      const country = profile.country || '—';
      byCountryMap.set(country, (byCountryMap.get(country) || 0) + 1);
      const key = profile.campaignKey || 'direct|||';
      byCampaignMap.set(key, (byCampaignMap.get(key) || 0) + 1);
    }

    return res.json({
      asOf: new Date().toISOString(),
      windowSec,
      summary: {
        activeVisitors: human.length,
        activeSessions: new Set(human.map((p) => p.lastSessionId).filter(Boolean)).size,
        pageviewsLastWindow: Number(pageviewsLastWindow) || 0,
        botShare: profiles.length > 0 ? Math.round((Number(botCount) / profiles.length) * 1000) / 1000 : 0,
      },
      byCountry: [...byCountryMap.entries()]
        .map(([country, visitors]) => ({ country, visitors }))
        .sort((a, b) => b.visitors - a.visitors)
        .slice(0, 10),
      byCampaign: [...byCampaignMap.entries()]
        .map(([campaignKey, visitors]) => ({ campaignKey, visitors }))
        .sort((a, b) => b.visitors - a.visitors)
        .slice(0, 10),
      visitors: human.slice(0, 100).map((profile) => ({
        ...serializeProfile(profile),
        secondsAgo: Math.max(0, Math.round((Date.now() - new Date(profile.lastSeenAt).getTime()) / 1000)),
      })),
      degraded: false,
      partialErrors: [],
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load live visitors') });
  }
});

router.get('/admin/visitors', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const { filter } = buildVisitorFilter(req.query);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(5, Number(req.query.limit) || 25));
    const sortKey = String(req.query.sort || 'lastSeenAt');
    const sort = sortKey === 'totalDwellMs' ? { totalDwellMs: -1 }
      : sortKey === 'sessions' ? { sessions: -1 }
        : { lastSeenAt: -1 };

    const [items, total, humanCount, botCount, suspiciousCount] = await Promise.all([
      VisitorProfile.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      VisitorProfile.countDocuments(filter),
      VisitorProfile.countDocuments({ ...filter, 'flags.isBot': { $ne: true }, 'flags.botScore': { $lt: 35 } }),
      VisitorProfile.countDocuments({ ...filter, $or: [{ 'flags.isBot': true }, { 'flags.botScore': { $gte: 60 } }] }),
      VisitorProfile.countDocuments({
        ...filter,
        'flags.isBot': { $ne: true },
        'flags.botScore': { $gte: 35, $lt: 60 },
      }),
    ]);

    return res.json({
      items: items.map((profile) => serializeProfile(profile)),
      total,
      page,
      limit,
      hasMore: page * limit < total,
      // Both numbers are always shown; nothing is deleted (approved decision #4).
      counts: { human: humanCount, suspicious: suspiciousCount, bot: botCount, total: humanCount + suspiciousCount + botCount },
      degraded: false,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load visitors') });
  }
});

router.get('/admin/visitors/:visitorId', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const visitorId = cleanString(req.params.visitorId, 80);
    if (!visitorId) return res.status(400).json({ error: 'visitorId is required' });

    const profile = await VisitorProfile.findOne({ visitorId }).lean();
    if (!profile) return res.status(404).json({ error: 'Visitor not found' });

    const [timeline, links] = await Promise.all([
      SiteVisit.find({ visitorId })
        .sort({ createdAt: -1 })
        .limit(200)
        .select('createdAt eventType path intent targetId dwellMs source medium campaign utmContent utmTerm country deviceType ipMasked')
        .lean(),
      IdentityLink.find({ visitorId }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);

    return res.json({
      profile: serializeProfile(profile),
      // Chronological (oldest → newest) is what a journey drawer reads naturally.
      timeline: timeline.reverse().map((row) => ({
        at: row.createdAt,
        eventType: row.eventType || 'pageview',
        path: row.path,
        intent: row.intent || '',
        targetId: row.targetId || '',
        dwellMs: Number(row.dwellMs || 0),
        source: row.source || 'direct',
        medium: row.medium || '',
        campaign: row.campaign || '',
        content: row.utmContent || '',
        country: row.country || '',
        deviceType: row.deviceType || 'unknown',
        ipMasked: row.ipMasked || '',
      })),
      links: links.map((link) => ({
        leadType: link.leadType,
        leadId: String(link.leadId || ''),
        matchedBy: link.matchedBy,
        confidence: Number(link.confidence || 0),
        createdAt: link.createdAt,
      })),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load visitor journey') });
  }
});

router.get('/admin/ips', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const days = parseDaysWindow(req.query.days, 30);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const rows = await SiteVisit.aggregate([
      { $match: { createdAt: { $gte: since }, ipHash: { $ne: '' } } },
      {
        $group: {
          _id: '$ipHash',
          ipMasked: { $last: '$ipMasked' },
          sessions: { $addToSet: '$sessionId' },
          visitors: { $addToSet: '$visitorId' },
          pageviews: { $sum: 1 },
          firstSeenAt: { $min: '$createdAt' },
          lastSeenAt: { $max: '$createdAt' },
        },
      },
      { $project: {
        ipMasked: 1,
        sessionCount: { $size: '$sessions' },
        visitorCount: { $size: '$visitors' },
        pageviews: 1,
        firstSeenAt: 1,
        lastSeenAt: 1,
      } },
      { $sort: { pageviews: -1 } },
      { $limit: 200 },
    ]);

    return res.json({
      days,
      items: rows.map((row) => ({
        ipHash8: String(row._id || '').slice(0, 8),
        ipMasked: row.ipMasked || '',
        sessions: Number(row.sessionCount || 0),
        visitors: Number(row.visitorCount || 0),
        pageviews: Number(row.pageviews || 0),
        firstSeenAt: row.firstSeenAt,
        lastSeenAt: row.lastSeenAt,
        suspicious: Number(row.sessionCount || 0) >= 6,
      })),
      total: rows.length,
      hasMore: rows.length >= 200,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load ip explorer') });
  }
});

async function buildCampaignRows(days) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const rows = await VisitorProfile.aggregate([
    { $match: { firstSeenAt: { $gte: since }, mergedInto: '' } },
    {
      $group: {
        _id: '$campaignKey',
        visitors: { $sum: 1 },
        returning: { $sum: { $cond: [{ $gte: [{ $ifNull: ['$sessions', 0] }, 2] }, 1, 0] } },
        pricing: { $sum: { $cond: [{ $gte: [{ $ifNull: ['$reach.pricing', 0] }, 1] }, 1, 0] } },
        leadStarted: { $sum: { $cond: [{ $gte: [{ $ifNull: ['$stageRank', 0] }, 3] }, 1, 0] } },
        leads: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$identity.confidence', 0] }, 0] }, 1, 0] } },
        trials: { $sum: { $cond: [{ $gte: [{ $ifNull: ['$stageRank', 0] }, 5] }, 1, 0] } },
        paid: { $sum: { $cond: [{ $gte: [{ $ifNull: ['$stageRank', 0] }, 6] }, 1, 0] } },
        bots: { $sum: { $cond: [{ $eq: ['$flags.isBot', true] }, 1, 0] } },
      },
    },
    { $sort: { visitors: -1 } },
    { $limit: 200 },
  ]);

  return rows.map((row) => {
    const key = String(row._id || 'direct|||');
    const [source = 'direct', medium = '', campaign = '', content = ''] = key.split('|');
    const visitors = Number(row.visitors || 0);
    const leads = Number(row.leads || 0);
    const trials = Number(row.trials || 0);
    const paid = Number(row.paid || 0);
    const rate = (num) => (visitors > 0 ? Math.round((num / visitors) * 1000) / 10 : 0);
    return {
      campaignKey: key,
      source,
      medium,
      campaign,
      content,
      visitors,
      returning: Number(row.returning || 0),
      pricing: Number(row.pricing || 0),
      leadStarted: Number(row.leadStarted || 0),
      leads,
      trials,
      paid,
      rates: {
        leadRate: rate(leads),
        trialRate: rate(trials),
        paidRate: rate(paid),
        pricingRate: rate(Number(row.pricing || 0)),
      },
      quality: { botShare: visitors > 0 ? Math.round((Number(row.bots || 0) / visitors) * 1000) / 10 : 0 },
    };
  });
}

/**
 * Campaign spend + honest unit economics.
 *
 * Money is kept in minor units. Revenue is gross minus refunds, and ROAS is only
 * computed when the spend currency equals the single revenue currency of that
 * campaign — mixing EGP and USD into one ratio would be a lie.
 */
async function enrichCampaignRows(days, rows) {
  if (!rows.length) return { rows, spendCurrencyMismatch: [] };

  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const keys = rows.map((row) => row.campaignKey);

  const spends = await CampaignSpend.find({ campaignKey: { $in: keys } }).lean();
  const spendByKey = new Map(spends.map((row) => [row.campaignKey, row]));

  // visitorId → studentId per campaign (only converted visitors).
  let links = [];
  try {
    links = await IdentityLink.aggregate([
      { $match: { leadType: 'student' } },
      {
        $lookup: {
          from: 'visitorprofiles',
          localField: 'visitorId',
          foreignField: 'visitorId',
          as: 'profile',
        },
      },
      { $unwind: '$profile' },
      { $match: { 'profile.firstSeenAt': { $gte: since }, 'profile.mergedInto': '' } },
      { $group: { _id: { campaignKey: '$profile.campaignKey', studentId: '$leadId' } } },
    ]);
  } catch (linkError) {
    console.warn('[analytics] campaign revenue join failed:', linkError?.message || linkError);
  }

  const studentToCampaign = new Map();
  for (const row of links) {
    const studentId = row?._id?.studentId ? String(row._id.studentId) : '';
    const campaignKey = row?._id?.campaignKey || 'direct|||';
    if (studentId && mongoose.Types.ObjectId.isValid(studentId)) {
      studentToCampaign.set(studentId, campaignKey);
    }
  }

  // WhatsApp CTA clicks per campaign — the bridge that turns "ad → chat" into a
  // measurable conversion instead of a blind wa.me jump.
  //
  // This is an optional enrichment on a shared admin read path: it must never
  // touch the driver unless a real connection is open (no 10s offline buffering),
  // and it must stay stub-able for the integration suites.
  const canAggregateVisits = typeof SiteVisit?.aggregate === 'function'
    && (
      (mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db))
      || SiteVisit.aggregate !== mongoose.Model.aggregate
    );
  const clicksByCampaign = new Map();
  if (canAggregateVisits) {
    try {
      const clickRows = await SiteVisit.aggregate([
        { $match: { intent: 'whatsapp_cta_click', createdAt: { $gte: since } } },
        { $group: { _id: '$visitorId', clicks: { $sum: 1 } } },
        { $limit: 5000 },
      ]);
      const visitorIds = clickRows.map((row) => row._id).filter(Boolean);
      if (visitorIds.length) {
        const profiles = await VisitorProfile.find({ visitorId: { $in: visitorIds } })
          .select('visitorId campaignKey')
          .limit(5000)
          .lean();
        const keyByVisitor = new Map(profiles.map((row) => [row.visitorId, row.campaignKey]));
        for (const row of clickRows) {
          const key = keyByVisitor.get(row._id);
          if (!key) continue;
          clicksByCampaign.set(key, (clicksByCampaign.get(key) || 0) + (Number(row.clicks) || 0));
        }
      }
    } catch (clickError) {
      console.warn('[analytics] whatsapp click aggregate failed:', clickError?.message || clickError);
    }
  }

  const revenueByCampaign = new Map(); // campaignKey -> { EGP: minor, USD: minor }
  if (studentToCampaign.size > 0) {
    try {
      const payments = await Payment.aggregate([
        {
          $match: {
            student: { $in: [...studentToCampaign.keys()].map((id) => new mongoose.Types.ObjectId(id)) },
            status: { $in: ['succeeded', 'partially_refunded', 'refunded'] },
          },
        },
        {
          $group: {
            _id: { student: '$student', currency: '$currency' },
            grossMinor: { $sum: '$amountMinor' },
            refundedMinor: { $sum: { $ifNull: ['$refundedAmountMinor', 0] } },
          },
        },
      ]);

      for (const row of payments) {
        const campaignKey = studentToCampaign.get(String(row._id.student));
        if (!campaignKey) continue;
        const currency = row._id.currency === 'USD' ? 'USD' : row._id.currency;
        const net = Math.max(0, (Number(row.grossMinor) || 0) - (Number(row.refundedMinor) || 0));
        if (!revenueByCampaign.has(campaignKey)) revenueByCampaign.set(campaignKey, {});
        const bucket = revenueByCampaign.get(campaignKey);
        bucket[currency] = (bucket[currency] || 0) + net;
      }
    } catch (paymentError) {
      console.warn('[analytics] campaign revenue aggregate failed:', paymentError?.message || paymentError);
    }
  }

  const completedTrialsByCampaign = new Map();
  const canAggregateTrials = typeof TrialRequest?.aggregate === 'function'
    && (
      (mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db))
      || TrialRequest.aggregate !== mongoose.Model.aggregate
    );
  if (canAggregateTrials) {
    try {
      const completedTrialRows = await TrialRequest.aggregate([
        { $match: { status: 'completed', createdAt: { $gte: since } } },
        {
          $group: {
            _id: {
              source: { $ifNull: ['$utmSource', ''] },
              medium: { $ifNull: ['$utmMedium', ''] },
              campaign: { $ifNull: ['$utmCampaign', ''] },
              content: { $ifNull: ['$utmContent', ''] },
            },
            completedTrials: { $sum: 1 },
          },
        },
        { $limit: 500 },
      ]);
      for (const row of completedTrialRows) {
        const key = campaignKeyFrom({
          source: row?._id?.source || 'direct',
          medium: row?._id?.medium || '',
          campaign: row?._id?.campaign || '',
          content: row?._id?.content || '',
        });
        completedTrialsByCampaign.set(key, (completedTrialsByCampaign.get(key) || 0) + Number(row.completedTrials || 0));
      }
    } catch (trialAggError) {
      console.warn('[analytics] completed trials aggregate failed:', trialAggError?.message || trialAggError);
    }
  }

  const spendCurrencyMismatch = [];
  const enriched = rows.map((row) => {
    const spend = spendByKey.get(row.campaignKey);
    const revenueByCurrency = revenueByCampaign.get(row.campaignKey) || {};
    const completedTrials = Number(completedTrialsByCampaign.get(row.campaignKey) || 0);
    const trialToPaidRate = row.trials > 0 ? Math.round((row.paid / row.trials) * 1000) / 10 : 0;

    const spendMinor = spend ? Number(spend.amountMinor) || 0 : null;
    const spendCurrency = spend ? spend.currency : null;

    const cplMinor = spend && spendMinor !== null && row.leads > 0
      ? Math.round(spendMinor / row.leads)
      : null;
    const cacMinor = spend && spendMinor !== null && row.paid > 0
      ? Math.round(spendMinor / row.paid)
      : null;

    const revenueCurrencies = Object.entries(revenueByCurrency)
      .filter(([, minor]) => Number(minor) > 0)
      .map(([currency]) => currency);

    let roas = null;
    let roasUnavailableReason = null;
    if (!spend) {
      roasUnavailableReason = 'no_spend';
    } else if (revenueCurrencies.length === 0) {
      roasUnavailableReason = 'no_revenue';
    } else if (revenueCurrencies.length > 1) {
      roasUnavailableReason = 'multiple_revenue_currencies';
    } else if (revenueCurrencies[0] !== spendCurrency) {
      roasUnavailableReason = 'currency_mismatch';
      spendCurrencyMismatch.push({
        campaignKey: row.campaignKey,
        spendCurrency,
        revenueCurrency: revenueCurrencies[0],
      });
    } else if (spendMinor > 0) {
      roas = Math.round((Number(revenueByCurrency[revenueCurrencies[0]]) / spendMinor) * 100) / 100;
    } else {
      roasUnavailableReason = 'zero_spend';
    }

    return {
      ...row,
      completedTrials,
      trialToPaidRate,
      whatsappClicks: Number(clicksByCampaign.get(row.campaignKey) || 0),
      spend: spend ? { amountMinor: spendMinor, currency: spendCurrency, notes: spend.notes || '' } : null,
      cplMinor,
      cacMinor,
      revenueByCurrency,
      roas,
      roasUnavailableReason,
    };
  });

  return { rows: enriched, spendCurrencyMismatch };
}

router.get('/admin/campaigns', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const days = parseDaysWindow(req.query.days, 30);
    const baseRows = await buildCampaignRows(days);
    const { rows, spendCurrencyMismatch } = await enrichCampaignRows(days, baseRows);
    const netRevenueByCurrency = {};
    const totals = rows.reduce((acc, row) => {
      for (const [curr, minor] of Object.entries(row.revenueByCurrency || {})) {
        netRevenueByCurrency[curr] = (netRevenueByCurrency[curr] || 0) + Number(minor || 0);
      }
      return {
        visitors: acc.visitors + row.visitors,
        leads: acc.leads + row.leads,
        trials: acc.trials + row.trials,
        completedTrials: acc.completedTrials + Number(row.completedTrials || 0),
        paid: acc.paid + row.paid,
      };
    }, { visitors: 0, leads: 0, trials: 0, completedTrials: 0, paid: 0 });
    totals.trialToPaidRate = totals.trials > 0
      ? Math.round((totals.paid / totals.trials) * 1000) / 10
      : 0;
    totals.netRevenueByCurrency = netRevenueByCurrency;

    return res.json({
      days,
      rows,
      totals,
      spendCurrencyMismatch,
      metaCapi: {
        configured: capiConfigured(),
        events: ['Lead', 'Schedule', 'Purchase'],
      },
      degraded: false,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load campaigns') });
  }
});

/**
 * Campaign budget entry. Audited first inside one transaction (fail-closed).
 */
router.put('/admin/campaigns/spend', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const campaignKey = cleanString(String(req.body?.campaignKey || ''), 240);
    if (!campaignKey) {
      return res.status(400).json({ error: 'مفتاح الحملة مطلوب', code: 'CAMPAIGN_KEY_REQUIRED' });
    }

    const rawAmount = Number(req.body?.amount);
    if (!Number.isFinite(rawAmount) || rawAmount < 0) {
      return res.status(400).json({ error: 'المبلغ يجب أن يكون رقماً غير سالب', code: 'INVALID_SPEND_AMOUNT' });
    }
    const amountMinor = Math.round(rawAmount * 100);
    if (!Number.isSafeInteger(amountMinor)) {
      return res.status(400).json({ error: 'المبلغ خارج النطاق المدعوم', code: 'INVALID_SPEND_AMOUNT' });
    }

    const currency = String(req.body?.currency || 'EGP').trim().toUpperCase();
    if (!SUPPORTED_CURRENCIES.includes(currency)) {
      return res.status(400).json({ error: 'العملة غير مدعومة', code: 'INVALID_SPEND_CURRENCY' });
    }

    const notes = cleanString(String(req.body?.notes || ''), 500);
    const reason = cleanString(String(req.body?.reason || 'تحديث ميزانية الحملة الإعلانية'), 200);

    const existing = await CampaignSpend.findOne({ campaignKey });
    const before = existing
      ? { amountMinor: existing.amountMinor, currency: existing.currency, notes: existing.notes || '' }
      : null;
    const after = { amountMinor, currency, notes };

    const canStartSession = typeof mongoose.startSession === 'function'
      && (mongoose.startSession !== mongoose.Mongoose?.prototype?.startSession || mongoose.connection?.readyState === 1);
    const session = canStartSession ? await mongoose.startSession() : null;
    try {
      const run = async (dbSession) => {
        let auditEntry;
        try {
          auditEntry = await logAdminAction({
            req,
            action: 'analytics.campaign_spend.updated',
            entityType: 'campaign-spend',
            entityId: String(campaignKey),
            reason,
            metadata: { campaignKey },
            before,
            after,
            session: dbSession,
          });
        } catch (auditError) {
          if (auditError && typeof auditError === 'object' && !auditError.code) {
            auditError.code = 'AUDIT_LOG_REQUIRED';
          }
          throw auditError;
        }
        if (!auditEntry && mongoose.connection.readyState === 1) {
          const err = new Error('Campaign spend audit record could not be written');
          err.code = 'AUDIT_LOG_REQUIRED';
          throw err;
        }

        await CampaignSpend.updateOne(
          { campaignKey },
          {
            $set: { amountMinor, currency, notes, updatedBy: req.user.id },
            $setOnInsert: { campaignKey },
          },
          { upsert: true, ...(dbSession ? { session: dbSession } : {}) }
        );
      };

      if (session) {
        await session.withTransaction(() => run(session));
      } else {
        await run(null);
      }
    } finally {
      if (session) await session.endSession();
    }

    return res.json({ success: true, campaignKey, before, after });
  } catch (error) {
    const status = error?.code === 'AUDIT_LOG_REQUIRED' ? 500 : 400;
    return res.status(status).json({
      error: error?.code === 'AUDIT_LOG_REQUIRED'
        ? 'تعذر تسجيل تحديث الميزانية — لم يُطبَّق أي تغيير'
        : safeErrorMessage(error, status),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

router.get('/admin/campaigns/export.csv', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    // Bulk export is the ONE place where a written reason + audit trail is mandatory
    // (approved amendment #4).
    const reason = cleanString(String(req.query.reason || ''), 200);
    if (reason.length < 10) {
      return res.status(400).json({
        error: 'سبب التصدير إلزامي (10 أحرف على الأقل)',
        code: 'EXPORT_REASON_REQUIRED',
      });
    }

    const days = parseDaysWindow(req.query.days, 30);
    const baseRows = await buildCampaignRows(days);
    const { rows } = await enrichCampaignRows(days, baseRows);

    const csvEscape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const headers = ['campaignKey', 'source', 'medium', 'campaign', 'content', 'visitors', 'returning', 'pricing', 'leads', 'trials', 'paid', 'leadRate', 'trialRate', 'paidRate', 'botShare', 'spendMinor', 'spendCurrency', 'cplMinor', 'cacMinor', 'roas'];
    const lines = rows.map((row) => [
      row.campaignKey, row.source, row.medium, row.campaign, row.content,
      row.visitors, row.returning, row.pricing, row.leads, row.trials, row.paid,
      row.rates.leadRate, row.rates.trialRate, row.rates.paidRate, row.quality.botShare,
      row.spend ? row.spend.amountMinor : '',
      row.spend ? row.spend.currency : '',
      row.cplMinor === null ? '' : row.cplMinor,
      row.cacMinor === null ? '' : row.cacMinor,
      row.roas === null ? '' : row.roas,
    ].map(csvEscape).join(','));

    const { logAdminAction } = require('../services/adminAudit');
    await logAdminAction({
      req,
      action: 'analytics.campaigns.exported',
      entityType: 'analytics',
      entityId: `campaigns:${days}d`,
      reason,
      metadata: { days, rows: rows.length, format: 'csv' },
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="campaigns-${days}d-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(`\uFEFF${headers.map(csvEscape).join(',')}\n${lines.join('\n')}`);
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to export campaigns') });
  }
});

router.get('/admin/drafts', protect, authorize('admin'), requireIntelEnabled, async (req, res) => {
  try {
    const days = parseDaysWindow(req.query.days, 7);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const limit = Math.min(200, Math.max(5, Number(req.query.limit) || 50));

    const [items, total] = await Promise.all([
      GuardianDraft.find({ updatedAt: { $gte: since }, status: { $in: ['typing', 'submitted'] } })
        .sort({ updatedAt: -1 })
        .limit(limit)
        .lean(),
      GuardianDraft.countDocuments({ updatedAt: { $gte: since }, status: { $in: ['typing', 'submitted'] } }),
    ]);

    return res.json({
      days,
      items: items.map((draft) => ({
        id: String(draft._id),
        form: draft.form,
        phone: draft.phone || '',
        whatsapp: draft.whatsapp || '',
        email: draft.email || '',
        countryCode: draft.countryCode || '',
        step: Number(draft.step || 1),
        hasChildAge: Boolean(draft.hasChildAge),
        hasName: Boolean(draft.hasName),
        updatedAt: draft.updatedAt,
      })),
      total,
      hasMore: items.length >= limit,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 'Failed to load guardian drafts') });
  }
});

module.exports = router;
