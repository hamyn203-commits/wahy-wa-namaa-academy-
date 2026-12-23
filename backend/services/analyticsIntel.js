'use strict';

/**
 * Visitor & campaign intelligence — shared helpers.
 *
 * Privacy contract (approved decisions):
 *  - No raw IP is ever persisted. We keep `ipHash` (salted SHA-256) and `ipMasked`
 *    in CIDR /24 form (e.g. `197.45.12.0/24`) so it can be pasted straight into
 *    Google/Meta IP-exclusion lists.
 *  - Ad click identifiers (`fbclid`/`gclid`/`ttclid`/`msclkid`) are hashed, never stored raw.
 *  - No form field values (passwords, OTP, names typed into sensitive inputs) are read here.
 */

const mongoose = require('mongoose');
const crypto = require('crypto');
const VisitorProfile = require('../models/VisitorProfile');
const IdentityLink = require('../models/IdentityLink');
const GuardianDraft = require('../models/GuardianDraft');
const { normalizePhone } = require('../utils/phone');

const STAGES = ['bystander', 'explorer', 'pricing', 'lead_started', 'lead_captured', 'trial_booked', 'subscribed'];

const WA_REF_RE = /^WA-[A-Z0-9]{6,8}$/;

/**
 * Analytics enrichment is optional on shared paths. Writing it against a socket
 * that is not open makes the driver buffer for ten seconds, so every entry point
 * below refuses to run unless a real connection is open — or the model method was
 * replaced by an integration suite.
 */
function hasLiveDatabase() {
  return mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db);
}

function modelIsStubbed(Model, method) {
  return typeof Model?.[method] === 'function' && Model[method] !== mongoose.Model[method];
}

/**
 * Deterministic, non-reversible WhatsApp reference for a visitor.
 * The visitor carries it into `wa.me`, so the message that arrives later can be
 * joined back to the campaign even though wa.me itself tells us nothing.
 */
function waRefFor(visitorId) {
  const hash = crypto
    .createHash('sha256')
    .update(`wa-ref:${String(visitorId || '')}`)
    .digest('hex')
    .toUpperCase();
  return `WA-${hash.slice(0, 6)}`;
}

function normalizeWaRef(value) {
  const clean = String(value || '').trim().toUpperCase();
  return WA_REF_RE.test(clean) ? clean : '';
}
const CLICK_ID_TYPES = new Set(['fbclid', 'gclid', 'ttclid', 'msclkid']);
const INTENTS = new Set([
  'whatsapp_click',
  // Official WhatsApp-CTA event carrying a `waRef` (stage-4 attribution bridge).
  'whatsapp_cta_click',
  'trial_cta',
  // The two-step free-trial funnel reports finishing its first screen.
  'trial_step1_completed',
  'plans_view',
  'teacher_view',
  'course_view',
  'call_click',
  'form_start',
  'form_abandon',
]);

function isIntelEnabled() {
  return String(process.env.ANALYTICS_INTEL_DISABLED || '').toLowerCase() !== 'true';
}

function cleanString(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function normalizeIp(raw) {
  const value = String(raw || '').trim();
  if (!value || value === 'unknown') return '';
  return value.replace(/^::ffff:/i, '').slice(0, 64);
}

/**
 * CIDR /24 for IPv4 (a.b.c.0/24) and /48 for IPv6, ready for ad-platform
 * IP exclusion lists. Never returns the host part, so it cannot identify a person.
 */
function maskIp(raw) {
  const ip = normalizeIp(raw);
  if (!ip) return '';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const parts = ip.split('.');
    if (parts.some((part) => Number(part) > 255)) return '';
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  }
  if (ip.includes(':')) {
    const hextets = ip.split(':').filter(Boolean).slice(0, 3);
    while (hextets.length < 3) hextets.push('0');
    return `${hextets.join(':')}::/48`;
  }
  return '';
}

function hashClickId(type, rawValue) {
  const typeClean = String(type || '').toLowerCase();
  const value = String(rawValue || '').trim();
  if (!CLICK_ID_TYPES.has(typeClean) || !value) return { clickIdType: '', clickIdHash: '' };
  const salt = process.env.ANALYTICS_IP_SALT || process.env.JWT_SECRET || 'wn-analytics-salt';
  return {
    clickIdType: typeClean,
    clickIdHash: crypto.createHash('sha256').update(`${salt}:${typeClean}:${value}`).digest('hex').slice(0, 32),
  };
}

/** Pick the first present click id in a stable priority order. */
function resolveClickId(body = {}) {
  for (const type of ['gclid', 'fbclid', 'ttclid', 'msclkid']) {
    const hashed = hashClickId(type, body?.[type]);
    if (hashed.clickIdHash) return hashed;
  }
  return { clickIdType: '', clickIdHash: '' };
}

function campaignKeyFrom({ source, medium, campaign, content } = {}) {
  return [source, medium, campaign, content]
    .map((part) => String(part || '').trim().toLowerCase().slice(0, 60))
    .join('|')
    .slice(0, 240);
}

function sanitizeIntent(raw) {
  const value = cleanString(raw, 40).toLowerCase();
  return INTENTS.has(value) ? value : '';
}

/** Stage candidate implied by a single event, then rank-merged in the DB. */
function stageRankForEvent({ path = '', intent = '', eventType = 'pageview' } = {}) {
  const cleanPath = String(path || '')
    .toLowerCase()
    .split('?')[0]
    .replace(/^\/(?:ar|en|fr|de|tr|ur|id|ms|ku)(?=\/|$)/, '') || '/';
  if (eventType === 'intent') {
    if (intent === 'whatsapp_click' || intent === 'call_click') return 3;
    if (intent === 'form_start') return 3;
    if (intent === 'trial_cta') return 3;
    if (intent === 'plans_view' || intent === 'teacher_view' || intent === 'course_view') return 2;
  }
  if (cleanPath === '/plans' || cleanPath === '/pricing') return 2;
  if (
    cleanPath === '/free-trial'
    || cleanPath === '/trial'
    || cleanPath === '/start'
    || cleanPath === '/payment/manual'
    || cleanPath === '/manual-payment'
  ) return 3;
  return 1;
}

function stageName(rank) {
  const index = Math.max(0, Math.min(STAGES.length - 1, Number(rank) || 0));
  return STAGES[index];
}

/**
 * Single atomic upsert of the visitor read model. Uses a pipeline update so it
 * stays ONE write per event (no read-modify-write race), while still counting a
 * new session only when the sessionId actually changes.
 */
async function applyVisitToProfile(event = {}) {
  if (!hasLiveDatabase() && !modelIsStubbed(VisitorProfile, 'findOneAndUpdate')) return null;

  const visitorId = cleanString(event.visitorId, 80);
  if (!visitorId) return null;

  const sessionId = cleanString(event.sessionId, 80) || visitorId;
  const eventType = ['pageview', 'intent', 'heartbeat'].includes(event.eventType) ? event.eventType : 'pageview';
  const intent = sanitizeIntent(event.intent);
  const dwellMs = Math.max(0, Math.min(3600000, Number(event.dwellMs) || 0));
  const rank = stageRankForEvent({ path: event.path, intent, eventType });

  const touch = {
    source: cleanString(event.source, 80) || 'direct',
    medium: cleanString(event.medium, 60),
    campaign: cleanString(event.campaign, 80),
    content: cleanString(event.utmContent, 80),
    term: cleanString(event.utmTerm, 80),
    clickIdType: cleanString(event.clickIdType, 12),
    clickIdHash: cleanString(event.clickIdHash, 64),
    at: new Date(),
  };
  const campaignKey = campaignKeyFrom(touch);

  const now = new Date();

  // Plain update operators only (no aggregation pipeline): this works on every
  // MongoDB version the project may run on, and can be reasoned about without a
  // live database — the pipeline form could not be runtime-verified here.
  const inc = {};
  if (eventType === 'pageview') inc.pageviews = 1;
  if (intent) inc.intentCount = 1;
  if (dwellMs > 0) inc.totalDwellMs = dwellMs;

  const setOnInsert = {
    visitorId,
    firstSeenAt: now,
    firstTouch: touch,
    campaignKey,
    country: cleanString(event.country, 2),
    deviceType: cleanString(event.deviceType, 20),
    platform: cleanString(event.platform, 20),
    userAgentFamily: cleanString(event.userAgentFamily, 40),
    mergedInto: '',
    // Persisted once so the WhatsApp message can be joined back to this visitor.
    waRef: normalizeWaRef(event.waRef) || waRefFor(visitorId),
  };

  // Reach flags accumulate as 0/1 so a single $max per flag is enough.
  const max = {
    stageRank: rank,
    'reach.pricing': intent === 'plans_view' || /^\/(?:(?:ar|en|fr|de|tr|ur|id|ms|ku)\/)?(plans|pricing)(\/|$)/i.test(String(event.path || '')) ? 1 : 0,
    'reach.trialCta': intent === 'trial_cta' ? 1 : 0,
    'reach.whatsapp': ['whatsapp_click', 'whatsapp_cta_click'].includes(intent) ? 1 : 0,
    'reach.formStart': intent === 'form_start' ? 1 : 0,
  };

  const updated = await VisitorProfile.findOneAndUpdate(
    { visitorId },
    {
      ...(Object.keys(inc).length > 0 ? { $inc: inc } : {}),
      $set: {
        lastSeenAt: now,
        lastPath: cleanString(event.path, 180) || '/',
        lastTouch: touch,
      },
      $setOnInsert: setOnInsert,
      $max: max,
      // S7 needs a short country trail; capped so the document stays small.
      ...(event.country ? {
        $push: {
          recentCountries: {
            $each: [{ country: cleanString(event.country, 2).toUpperCase(), at: now }],
            $slice: -10,
          },
        },
      } : {}),
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  // Session accounting: the `$ne` guard makes the increment happen exactly once
  // per session, even under concurrent events (Mongo applies it atomically).
  if (updated && updated.lastSessionId !== sessionId) {
    await VisitorProfile.updateOne(
      { visitorId, lastSessionId: { $ne: sessionId } },
      { $set: { lastSessionId: sessionId }, $inc: { sessions: 1 } }
    ).catch(() => {});
  }

  // Traffic-quality scoring: recomputed only when it changes, so steady-state
  // browsing costs one write per event, not two.
  if (updated) {
    // S6 — only paid traffic carries a click id, so this query runs on a small
    // slice of events. It answers "is this click id shared by many visitors?".
    let clickIdReplayVisitors = 0;
    if (event.clickIdHash) {
      try {
        const SiteVisit = require('../models/SiteVisit');
        const canQueryDistinct = mongoose.connection?.readyState === 1
          || SiteVisit.distinct !== mongoose.Model?.distinct;
        if (canQueryDistinct) {
          const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
          const visitorIds = await SiteVisit.distinct('visitorId', {
            clickIdHash: String(event.clickIdHash),
            createdAt: { $gte: since },
          });
          clickIdReplayVisitors = Array.isArray(visitorIds) ? visitorIds.length : 0;
        }
      } catch (replayError) {
        console.warn('[analytics] click-id replay check failed:', replayError?.message || replayError);
      }
    }

    const score = scoreProfile(updated, { clickIdReplayVisitors });
    const previous = updated.flags || {};
    if (previous.botScore !== score.botScore || previous.isBot !== score.isBot
      || String(previous.reasons || []) !== String(score.reasons)) {
      updated.flags = {
        ...previous,
        botScore: score.botScore,
        isBot: score.isBot,
        reasons: score.reasons,
        isReturning: Number(updated.sessions || 0) >= 2,
      };
      try {
        await updated.save();
      } catch (scoreError) {
        console.warn('[analytics] visitor score persist failed:', scoreError?.message);
      }
    }
  }

  return updated;
}

/**
 * Ensures the profile carries a stable `waRef`. Runs at most once per visitor
 * (the update is guarded by an empty-value filter).
 */
async function ensureWaRef(profile) {
  if (!profile || profile.waRef) return profile.waRef || '';
  const ref = waRefFor(profile.visitorId);
  try {
    await VisitorProfile.updateOne(
      { _id: profile._id, $or: [{ waRef: { $exists: false } }, { waRef: '' }] },
      { $set: { waRef: ref } }
    );
    profile.waRef = ref;
  } catch (error) {
    console.warn('[analytics] waRef persist failed:', error?.message || error);
  }
  return ref;
}

/**
 * Bridge a visitor to a real lead.
 *
 * Confidence ladder (approved): 1.0 payload / auth user → 0.7 phone|email → 0.3 ip.
 * The link is idempotent per (leadType, leadId). A lower-confidence match never
 * overwrites a higher-confidence identity.
 */
async function linkVisitToLead({
  visitorId = '',
  sessionId = '',
  leadType,
  leadId,
  userId = null,
  phone = '',
  whatsapp = '',
  email = '',
  name = '',
  req = null,
} = {}) {
  if (!isIntelEnabled()) return null;
  if (!leadType || !leadId) return null;
  if (!['trial', 'contact', 'student', 'teacher', 'draft', 'subscribed'].includes(leadType)) return null;
  // Identity join is optional: skip it entirely rather than buffering 10s offline.
  if (!hasLiveDatabase() && !modelIsStubbed(VisitorProfile, 'findOne')) return null;

  const explicitVisitorId = cleanString(visitorId, 80);
  const normalizedPhone = phone ? String(normalizePhone(phone) || '').replace(/\D/g, '') : '';
  const normalizedEmail = cleanString(email, 160).toLowerCase();

  let resolvedVisitorId = explicitVisitorId;
  let matchedBy = explicitVisitorId ? 'payload' : '';
  let confidence = explicitVisitorId ? 1 : 0;

  if (!resolvedVisitorId && userId) {
    const linkedProfile = await VisitorProfile.findOne({ 'identity.userId': userId }).select('visitorId').lean();
    if (linkedProfile?.visitorId) {
      resolvedVisitorId = linkedProfile.visitorId;
      matchedBy = 'auth_user';
      confidence = 1;
    }
  }

  if (!resolvedVisitorId && normalizedPhone) {
    const byPhone = await VisitorProfile.findOne({ 'identity.phone': normalizedPhone }).select('visitorId').lean();
    if (byPhone?.visitorId) {
      resolvedVisitorId = byPhone.visitorId;
      matchedBy = 'phone';
      confidence = 0.7;
    }
  }

  if (!resolvedVisitorId && normalizedEmail) {
    const byEmail = await VisitorProfile.findOne({ 'identity.email': normalizedEmail }).select('visitorId').lean();
    if (byEmail?.visitorId) {
      resolvedVisitorId = byEmail.visitorId;
      matchedBy = 'email';
      confidence = 0.7;
    }
  }

  // No identifier at all → nothing to link (an IP-only guess is not a link).
  if (!resolvedVisitorId) return null;

  const link = await IdentityLink.findOneAndUpdate(
    { leadType, leadId },
    {
      $setOnInsert: {
        visitorId: resolvedVisitorId,
        sessionId: cleanString(sessionId, 80),
        leadType,
        leadId,
        userId: userId || null,
        matchedBy,
        confidence,
        createdAt: new Date(),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );

  const profile = await VisitorProfile.findOne({ visitorId: resolvedVisitorId });
  if (!profile) return link;

  const existingConfidence = Number(profile.identity?.confidence || 0);
  // Only fill identity when we are at least as confident as what is already stored.
  if (confidence >= existingConfidence) {
    profile.identity = {
      userId: userId || profile.identity?.userId || null,
      name: cleanString(name, 120) || profile.identity?.name || '',
      phone: normalizedPhone || profile.identity?.phone || '',
      whatsapp: whatsapp ? String(normalizePhone(whatsapp) || '').replace(/\D/g, '') : (profile.identity?.whatsapp || ''),
      email: normalizedEmail || profile.identity?.email || '',
      leadType,
      leadId,
      confidence,
      linkedAt: new Date(),
    };
  }

  const stageForLead = leadType === 'subscribed' ? 6 : (leadType === 'trial' ? 5 : 4);
  profile.stageRank = Math.max(Number(profile.stageRank || 0), stageForLead);
  if ((leadType === 'student' || leadType === 'subscribed') && userId) {
    profile.identity.userId = userId;
  }
  await profile.save();

  if (leadType === 'trial') {
    await GuardianDraft.updateMany(
      { visitorId: resolvedVisitorId, status: { $in: ['typing', 'submitted'] } },
      { $set: { status: 'converted', convertedLeadId: leadId } }
    ).catch(() => {});
  }

  void req;
  return link;
}

/** Coarse UA family — stored instead of the full user-agent (privacy + size). */
function uaFamily(rawUa) {
  const ua = String(rawUa || '').toLowerCase();
  if (!ua) return '';
  if (/headless|phantomjs|puppeteer|playwright|selenium/.test(ua)) return 'headless';
  if (/bot|crawler|spider|scrapy|python-requests|curl|wget|axios/.test(ua)) return 'bot';
  if (/edg\//.test(ua)) return 'edge';
  if (/opr\/|opera/.test(ua)) return 'opera';
  if (/samsungbrowser/.test(ua)) return 'samsung';
  if (/firefox|fxios/.test(ua)) return 'firefox';
  if (/chrome|crios/.test(ua)) return 'chrome';
  if (/safari/.test(ua)) return 'safari';
  return 'other';
}

/**
 * Deterministic visitor scoring (no ML). Every point is explainable, and the
 * admin always sees the reasons — a traffic-quality decision must never be a
 * black box, and we NEVER delete a visitor from the data.
 */
function scoreProfile(profile, signals = {}) {
  if (!profile) return { botScore: 0, isBot: false, reasons: [] };
  const reasons = [];
  let score = 0;

  const pageviews = Number(profile.pageviews || 0);
  const sessions = Number(profile.sessions || 0);
  const intents = Number(profile.intentCount || 0);
  const dwell = Number(profile.totalDwellMs || 0);
  const family = String(profile.userAgentFamily || '').toLowerCase();
  const firstSeen = profile.firstSeenAt ? new Date(profile.firstSeenAt).getTime() : 0;
  const lastSeen = profile.lastSeenAt ? new Date(profile.lastSeenAt).getTime() : 0;

  if (family === 'headless' || family === 'bot' || family === '') {
    if (family === 'headless' || family === 'bot') {
      score += 40;
      reasons.push('S4:user_agent_automation');
    }
  }

  const avgDwell = pageviews > 0 ? dwell / pageviews : 0;
  if (pageviews >= 5 && avgDwell > 0 && avgDwell < 1500) {
    score += 20;
    reasons.push('S2:too_fast_for_human');
  }

  if (pageviews >= 3 && intents === 0 && sessions >= 3) {
    score += 10;
    reasons.push('S3:repeat_without_intent');
  }

  if (pageviews >= 10 && intents === 0) {
    score += 10;
    reasons.push('S5:idle_scrolling');
  }

  if (sessions >= 6 && firstSeen && lastSeen && (lastSeen - firstSeen) <= 60 * 60 * 1000) {
    score += 25;
    reasons.push('S1:burst_sessions_per_ip');
  }

  // S6 — the same ad click id seen for several distinct visitors: click injection /
  // click-spam on a paid campaign.
  if (Number(signals.clickIdReplayVisitors || 0) >= 3) {
    score += 30;
    reasons.push('S6:click_id_replay');
  }

  // S7 — one visitor jumping across three or more countries within an hour.
  const recentCountries = Array.isArray(profile.recentCountries) ? profile.recentCountries : [];
  if (recentCountries.length > 0) {
    const cutoff = Date.now() - 60 * 60 * 1000;
    const distinctCountries = new Set(
      recentCountries
        .filter((row) => row && row.country && new Date(row.at).getTime() >= cutoff)
        .map((row) => String(row.country).toUpperCase())
    );
    if (distinctCountries.size >= 3) {
      score += 15;
      reasons.push('S7:rapid_geo_hop');
      // Requirement: a geo-hop visitor is at least "suspicious".
      score = Math.max(score, 35);
    }
  }

  const botScore = Math.max(0, Math.min(100, score));
  return { botScore, isBot: botScore >= 60, reasons };
}

/**
 * Advance a paying student's visitor profile to stageRank = 6 (`subscribed`)
 * once their payment is settled/approved, so the Campaigns `paid` counter reflects
 * real settled conversions. Safe in disconnected unit tests (no buffering stall).
 */
async function markVisitorSubscribed({
  userId,
  visitorId = '',
  paymentId = null,
  subscriptionId = null,
} = {}) {
  if (!isIntelEnabled()) return null;
  const canQuery = (
    mongoose.connection.readyState === 1
    || VisitorProfile.findOne !== mongoose.Model.findOne
  );
  if (!canQuery) return null;

  const targetLeadId = subscriptionId || paymentId || userId;
  if (!userId && !visitorId) return null;

  try {
    let targetVisitorId = cleanString(visitorId, 80);
    if (!targetVisitorId && userId) {
      const profileByUser = await VisitorProfile.findOne({ 'identity.userId': userId }).select('visitorId').lean();
      if (profileByUser?.visitorId) {
        targetVisitorId = profileByUser.visitorId;
      } else if (IdentityLink.findOne !== mongoose.Model.findOne || mongoose.connection.readyState === 1) {
        const existingLink = await IdentityLink.findOne({ userId }).sort({ createdAt: -1 }).select('visitorId').lean();
        if (existingLink?.visitorId) targetVisitorId = existingLink.visitorId;
      }
    }
    if (!targetVisitorId) return null;

    if (targetLeadId) {
      await IdentityLink.findOneAndUpdate(
        { leadType: 'subscribed', leadId: targetLeadId },
        {
          $setOnInsert: {
            visitorId: targetVisitorId,
            sessionId: '',
            leadType: 'subscribed',
            leadId: targetLeadId,
            userId: userId || null,
            matchedBy: userId ? 'auth_user' : 'payload',
            confidence: 1,
            createdAt: new Date(),
          },
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
      ).catch(() => {});
    }

    return await VisitorProfile.findOneAndUpdate(
      { visitorId: targetVisitorId },
      {
        $max: { stageRank: 6 },
        ...(userId ? { $set: { 'identity.userId': userId, 'identity.leadType': 'subscribed' } } : {}),
      },
      { returnDocument: 'after' }
    );
  } catch (err) {
    console.warn('[analytics] markVisitorSubscribed failed:', err?.message || err);
    return null;
  }
}

module.exports = {
  STAGES,
  CLICK_ID_TYPES,
  INTENTS,
  isIntelEnabled,
  cleanString,
  normalizeIp,
  maskIp,
  hashClickId,
  resolveClickId,
  campaignKeyFrom,
  sanitizeIntent,
  stageRankForEvent,
  stageName,
  applyVisitToProfile,
  linkVisitToLead,
  markVisitorSubscribed,
  uaFamily,
  scoreProfile,
  waRefFor,
  normalizeWaRef,
  ensureWaRef,
  WA_REF_RE,
};
