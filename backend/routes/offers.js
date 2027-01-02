'use strict';

const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const CampaignOffer = require('../models/CampaignOffer');
const { protect, authorize } = require('../middleware/auth');
const { isMockMode } = require('../config/runtime');
const { logAdminAction } = require('../services/adminAudit');
const { safeErrorMessage } = require('../utils/safeError');

const RESERVED_SLUGS = new Set(['admin', 'active', 'public', 'new', 'create', 'edit', 'parents-gift']);
const VALID_STATUSES = new Set(['draft', 'active', 'archived']);
const VALID_THEMES = new Set(['emerald_gold', 'royal_gold', 'ladies_plum']);
const VALID_AUDIENCES = new Set(['all', 'self_male', 'self_female', 'child', 'parent_gift']);
const VALID_PROGRAMS = new Set(['', 'assessment', 'memorization', 'tajweed', 'ijaza', 'foundation']);
const VALID_PLANS = new Set(['', 'focused', 'mini', 'private', 'private_intensive']);

const mockOffers = [];

function isDBConnected() {
  return mongoose.connection.readyState === 1;
}

function normalizeSlug(raw = '') {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

function cleanStr(val, maxLen = 160) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function cleanHighlights(val) {
  const list = Array.isArray(val)
    ? val
    : (typeof val === 'string' ? val.split(/\r?\n/) : []);
  return list
    .map((item) => cleanStr(String(item || ''), 180))
    .filter(Boolean)
    .slice(0, 6);
}

function cleanTargetCountries(val) {
  const list = Array.isArray(val)
    ? val
    : (typeof val === 'string' ? val.split(/[,\s]+/) : []);
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const code = String(raw || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= 25) break;
  }
  return out;
}

function resolveRequestCountryCode(req) {
  const candidates = [
    req.query?.country,
    req.headers?.['x-vercel-ip-country'],
    req.headers?.['cf-ipcountry'],
    req.headers?.['x-country-code'],
  ];
  for (const raw of candidates) {
    const code = String(raw || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
      return code;
    }
  }
  return '';
}

function offerMatchesCountry(offer, countryCode) {
  const targets = Array.isArray(offer?.targetCountries) ? offer.targetCountries.filter(Boolean) : [];
  if (targets.length === 0) return true;
  if (!countryCode) return false;
  return targets.includes(countryCode);
}

function isCountryTargetedMatch(offer, countryCode) {
  const targets = Array.isArray(offer?.targetCountries) ? offer.targetCountries.filter(Boolean) : [];
  return Boolean(countryCode && targets.length > 0 && targets.includes(countryCode));
}

function parseOptionalDate(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isOfferLiveNow(offer, nowMs = Date.now()) {
  if (!offer || offer.status !== 'active') return false;
  if (offer.startsAt) {
    const startMs = new Date(offer.startsAt).getTime();
    if (Number.isFinite(startMs) && startMs > nowMs) return false;
  }
  if (offer.endsAt) {
    const endMs = new Date(offer.endsAt).getTime();
    if (Number.isFinite(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

function sanitizeOfferInput(body = {}, { isUpdate = false } = {}) {
  const out = {};

  if (!isUpdate || body.slug !== undefined) {
    const slug = normalizeSlug(body.slug);
    if (!slug || !/^[a-z0-9-]{2,80}$/.test(slug)) {
      return { error: 'الرابط المختصر (slug) يجب أن يتكون من أحرف إنجليزية وأرقام وشرطات فقط (2–80 حرفاً)', code: 'INVALID_SLUG' };
    }
    if (RESERVED_SLUGS.has(slug)) {
      return { error: 'هذا الرابط محجوز لصفحة أساسية بالموقع — اختر رابطاً آخر للعرض', code: 'RESERVED_SLUG' };
    }
    out.slug = slug;
  }

  if (!isUpdate || body.titleAr !== undefined) {
    const titleAr = cleanStr(body.titleAr, 160);
    if (!titleAr || titleAr.length < 3) {
      return { error: 'عنوان العرض بالعربية مطلوب (3 أحرف على الأقل)', code: 'TITLE_REQUIRED' };
    }
    out.titleAr = titleAr;
  }

  if (body.status !== undefined) {
    const st = String(body.status).trim().toLowerCase();
    out.status = VALID_STATUSES.has(st) ? st : 'draft';
  }
  if (body.theme !== undefined) {
    const th = String(body.theme).trim().toLowerCase();
    out.theme = VALID_THEMES.has(th) ? th : 'emerald_gold';
  }
  if (body.badgeAr !== undefined) out.badgeAr = cleanStr(body.badgeAr, 80);
  if (body.badgeEn !== undefined) out.badgeEn = cleanStr(body.badgeEn, 80);
  if (body.titleEn !== undefined) out.titleEn = cleanStr(body.titleEn, 160);
  if (body.subtitleAr !== undefined) out.subtitleAr = cleanStr(body.subtitleAr, 360);
  if (body.subtitleEn !== undefined) out.subtitleEn = cleanStr(body.subtitleEn, 360);
  if (body.descriptionAr !== undefined) out.descriptionAr = cleanStr(body.descriptionAr, 1200);
  if (body.descriptionEn !== undefined) out.descriptionEn = cleanStr(body.descriptionEn, 1200);
  if (body.highlightsAr !== undefined) out.highlightsAr = cleanHighlights(body.highlightsAr);
  if (body.highlightsEn !== undefined) out.highlightsEn = cleanHighlights(body.highlightsEn);
  if (body.discountLabelAr !== undefined) out.discountLabelAr = cleanStr(body.discountLabelAr, 90);
  if (body.discountLabelEn !== undefined) out.discountLabelEn = cleanStr(body.discountLabelEn, 90);
  if (body.discountPercent !== undefined) {
    const pct = Number(body.discountPercent);
    out.discountPercent = Number.isFinite(pct) ? Math.min(80, Math.max(0, Math.round(pct))) : 0;
  }
  if (body.bonusSessions !== undefined) {
    const bonus = Number(body.bonusSessions);
    out.bonusSessions = Number.isFinite(bonus) ? Math.min(8, Math.max(0, Math.round(bonus))) : 0;
  }
  if (body.targetCountries !== undefined) {
    out.targetCountries = cleanTargetCountries(body.targetCountries);
  }
  if (body.ctaLabelAr !== undefined) out.ctaLabelAr = cleanStr(body.ctaLabelAr, 80) || 'احجز حصتك التجريبية المجانية الآن';
  if (body.ctaLabelEn !== undefined) out.ctaLabelEn = cleanStr(body.ctaLabelEn, 80) || 'Book Your Free Trial Now';
  if (body.promoCode !== undefined) out.promoCode = cleanStr(body.promoCode, 32).toUpperCase().replace(/[^A-Z0-9_-]/g, '');

  if (body.targetAudience !== undefined) {
    const aud = String(body.targetAudience).trim().toLowerCase();
    out.targetAudience = VALID_AUDIENCES.has(aud) ? aud : 'all';
  }
  if (body.lockedProgram !== undefined) {
    const prog = String(body.lockedProgram).trim().toLowerCase();
    out.lockedProgram = VALID_PROGRAMS.has(prog) ? prog : '';
  }
  if (body.recommendedPlanKey !== undefined) {
    const pk = String(body.recommendedPlanKey).trim().toLowerCase();
    out.recommendedPlanKey = VALID_PLANS.has(pk) ? pk : '';
  }
  if (body.showAnnouncementBar !== undefined) out.showAnnouncementBar = Boolean(body.showAnnouncementBar);
  if (body.announcementTextAr !== undefined) out.announcementTextAr = cleanStr(body.announcementTextAr, 160);
  if (body.announcementTextEn !== undefined) out.announcementTextEn = cleanStr(body.announcementTextEn, 160);
  if (body.showInMobileApp !== undefined) out.showInMobileApp = Boolean(body.showInMobileApp);
  if (body.priority !== undefined) {
    const num = Number(body.priority);
    out.priority = Number.isFinite(num) ? Math.min(100, Math.max(0, Math.round(num))) : 10;
  }
  if (body.startsAt !== undefined) out.startsAt = parseOptionalDate(body.startsAt);
  if (body.endsAt !== undefined) out.endsAt = parseOptionalDate(body.endsAt);

  if (out.startsAt && out.endsAt && out.endsAt <= out.startsAt) {
    return { error: 'تاريخ انتهاء العرض يجب أن يكون بعد تاريخ البداية', code: 'INVALID_DATE_RANGE' };
  }

  return { data: out };
}

function presentPublicOffer(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const raw = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    _id: String(raw._id || ''),
    slug: raw.slug,
    theme: raw.theme || 'emerald_gold',
    badgeAr: raw.badgeAr || '',
    badgeEn: raw.badgeEn || '',
    titleAr: raw.titleAr || '',
    titleEn: raw.titleEn || '',
    subtitleAr: raw.subtitleAr || '',
    subtitleEn: raw.subtitleEn || '',
    descriptionAr: raw.descriptionAr || '',
    descriptionEn: raw.descriptionEn || '',
    highlightsAr: Array.isArray(raw.highlightsAr) ? raw.highlightsAr : [],
    highlightsEn: Array.isArray(raw.highlightsEn) ? raw.highlightsEn : [],
    discountLabelAr: raw.discountLabelAr || '',
    discountLabelEn: raw.discountLabelEn || '',
    discountPercent: Number(raw.discountPercent || 0),
    bonusSessions: Number(raw.bonusSessions || 0),
    targetCountries: Array.isArray(raw.targetCountries) ? raw.targetCountries : [],
    ctaLabelAr: raw.ctaLabelAr || 'احجز حصتك التجريبية المجانية الآن',
    ctaLabelEn: raw.ctaLabelEn || 'Book Your Free Trial Now',
    promoCode: raw.promoCode || '',
    targetAudience: raw.targetAudience || 'all',
    lockedProgram: raw.lockedProgram || '',
    recommendedPlanKey: raw.recommendedPlanKey || '',
    showAnnouncementBar: Boolean(raw.showAnnouncementBar),
    announcementTextAr: raw.announcementTextAr || '',
    announcementTextEn: raw.announcementTextEn || '',
    showInMobileApp: raw.showInMobileApp !== false,
    priority: Number(raw.priority || 10),
    startsAt: raw.startsAt || null,
    endsAt: raw.endsAt || null,
  };
}

// ─── Public Routes ────────────────────────────────────────────────────────────

router.get('/active', async (req, res) => {
  try {
    const now = new Date();
    const nowMs = now.getTime();
    const detectedCountry = resolveRequestCountryCode(req);
    let liveOffers = [];

    if (isMockMode && !isDBConnected() && CampaignOffer.find === mongoose.Model.find) {
      liveOffers = mockOffers
        .filter((o) => isOfferLiveNow(o, nowMs))
        .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0));
    } else if (isDBConnected() || CampaignOffer.find !== mongoose.Model.find) {
      const docs = await CampaignOffer.find({
        status: 'active',
        $and: [
          { $or: [{ startsAt: null }, { startsAt: { $exists: false } }, { startsAt: { $lte: now } }] },
          { $or: [{ endsAt: null }, { endsAt: { $exists: false } }, { endsAt: { $gt: now } }] },
        ],
      })
        .sort({ priority: -1, createdAt: -1 })
        .limit(40)
        .lean();
      liveOffers = (docs || []).filter((o) => isOfferLiveNow(o, nowMs));
    }

    const matchingOffers = liveOffers
      .filter((o) => offerMatchesCountry(o, detectedCountry))
      .sort((a, b) => {
        const aGeo = isCountryTargetedMatch(a, detectedCountry) ? 1 : 0;
        const bGeo = isCountryTargetedMatch(b, detectedCountry) ? 1 : 0;
        if (bGeo !== aGeo) return bGeo - aGeo;
        return Number(b.priority || 0) - Number(a.priority || 0);
      });

    const presented = matchingOffers.map(presentPublicOffer).filter(Boolean);
    const announcementBar = presented.find((o) => o.showAnnouncementBar) || null;
    const mobileSpotlight = presented.find((o) => o.showInMobileApp) || null;
    const geoOffer =
      presented.find((o) => isCountryTargetedMatch(o, detectedCountry))
      || presented.find((o) => o.discountPercent > 0 || o.bonusSessions > 0 || Boolean(o.promoCode))
      || null;

    res.setHeader('Vary', 'X-Vercel-IP-Country, CF-IPCountry');
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return res.json({
      offers: presented,
      announcementBar,
      mobileSpotlight,
      geoOffer,
      detectedCountry: detectedCountry || null,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/public/:slug', async (req, res) => {
  try {
    const slug = normalizeSlug(req.params.slug);
    if (!slug) return res.status(404).json({ error: 'العرض غير موجود' });

    let doc = null;
    if (isMockMode && !isDBConnected() && CampaignOffer.findOne === mongoose.Model.findOne) {
      doc = mockOffers.find((o) => o.slug === slug) || null;
    } else if (isDBConnected() || CampaignOffer.findOne !== mongoose.Model.findOne) {
      doc = await CampaignOffer.findOne({ slug }).lean();
    }

    if (!doc || !isOfferLiveNow(doc)) {
      return res.status(404).json({ error: 'هذا العرض غير متاح حالياً أو انتهت مدته', code: 'OFFER_UNAVAILABLE' });
    }

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return res.json({ offer: presentPublicOffer(doc) });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/public/:slug/track', async (req, res) => {
  try {
    const slug = normalizeSlug(req.params.slug);
    const action = String(req.body?.action || '').trim().toLowerCase();
    if (!slug || !['view', 'cta_click'].includes(action)) {
      return res.status(400).json({ error: 'Invalid offer tracking event' });
    }

    const field = action === 'cta_click' ? 'stats.ctaClicks' : 'stats.views';
    if (isMockMode && !isDBConnected() && CampaignOffer.updateOne === mongoose.Model.updateOne) {
      const target = mockOffers.find((o) => o.slug === slug);
      if (target) {
        target.stats = target.stats || { views: 0, ctaClicks: 0 };
        if (action === 'cta_click') target.stats.ctaClicks += 1;
        else target.stats.views += 1;
      }
      return res.status(202).json({ ok: true });
    }

    if (isDBConnected() || CampaignOffer.updateOne !== mongoose.Model.updateOne) {
      await CampaignOffer.updateOne({ slug, status: 'active' }, { $inc: { [field]: 1 } });
    }
    return res.status(202).json({ ok: true });
  } catch {
    return res.status(202).json({ ok: true });
  }
});

// ─── Admin CMS Routes ─────────────────────────────────────────────────────────

router.get('/admin/list', protect, authorize('admin'), async (_req, res) => {
  try {
    let rows = [];
    if (isMockMode && !isDBConnected() && CampaignOffer.find === mongoose.Model.find) {
      rows = [...mockOffers].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    } else {
      rows = await CampaignOffer.find({})
        .sort({ priority: -1, createdAt: -1 })
        .limit(100)
        .lean();
    }

    const nowMs = Date.now();
    const enriched = rows.map((row) => ({
      ...row,
      isLiveNow: isOfferLiveNow(row, nowMs),
      isExpired: Boolean(row.endsAt && new Date(row.endsAt).getTime() <= nowMs),
    }));
    return res.json({ offers: enriched });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.post('/admin', protect, authorize('admin'), async (req, res) => {
  try {
    const parsed = sanitizeOfferInput(req.body, { isUpdate: false });
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error, code: parsed.code });
    }

    const payload = {
      ...parsed.data,
      createdBy: req.user?.id || null,
      updatedBy: req.user?.id || null,
    };

    if (isMockMode && !isDBConnected() && CampaignOffer.create === mongoose.Model.create) {
      if (mockOffers.some((o) => o.slug === payload.slug)) {
        return res.status(409).json({ error: 'يوجد عرض آخر بنفس الرابط المختصر (slug)', code: 'DUPLICATE_SLUG' });
      }
      const doc = {
        _id: new mongoose.Types.ObjectId().toString(),
        status: 'draft',
        theme: 'emerald_gold',
        targetAudience: 'all',
        lockedProgram: '',
        recommendedPlanKey: '',
        showAnnouncementBar: false,
        showInMobileApp: true,
        priority: 10,
        stats: { views: 0, ctaClicks: 0 },
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockOffers.push(doc);
      return res.status(201).json({ offer: { ...doc, isLiveNow: isOfferLiveNow(doc) } });
    }

    const created = await CampaignOffer.create(payload);
    await logAdminAction({
      req,
      action: 'campaign_offer.created',
      entityType: 'campaign_offer',
      entityId: String(created._id),
      reason: `إنشاء عرض جديد: ${created.slug}`,
      metadata: { slug: created.slug, status: created.status },
    }).catch(() => {});

    const plain = typeof created.toObject === 'function' ? created.toObject() : created;
    return res.status(201).json({ offer: { ...plain, isLiveNow: isOfferLiveNow(plain) } });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'يوجد عرض آخر بنفس الرابط المختصر (slug)', code: 'DUPLICATE_SLUG' });
    }
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.put('/admin/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'معرّف العرض غير صالح' });
    }
    const parsed = sanitizeOfferInput(req.body, { isUpdate: true });
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error, code: parsed.code });
    }

    if (isMockMode && !isDBConnected() && CampaignOffer.findByIdAndUpdate === mongoose.Model.findByIdAndUpdate) {
      const idx = mockOffers.findIndex((o) => String(o._id) === String(req.params.id));
      if (idx === -1) return res.status(404).json({ error: 'العرض غير موجود' });
      mockOffers[idx] = { ...mockOffers[idx], ...parsed.data, updatedAt: new Date() };
      return res.json({ offer: { ...mockOffers[idx], isLiveNow: isOfferLiveNow(mockOffers[idx]) } });
    }

    const updated = await CampaignOffer.findByIdAndUpdate(
      req.params.id,
      { $set: { ...parsed.data, updatedBy: req.user?.id || null } },
      { new: true, runValidators: true }
    ).lean();
    if (!updated) {
      return res.status(404).json({ error: 'العرض غير موجود' });
    }

    await logAdminAction({
      req,
      action: 'campaign_offer.updated',
      entityType: 'campaign_offer',
      entityId: String(updated._id),
      reason: `تحديث العرض: ${updated.slug}`,
      metadata: { slug: updated.slug, status: updated.status },
    }).catch(() => {});

    return res.json({ offer: { ...updated, isLiveNow: isOfferLiveNow(updated) } });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'يوجد عرض آخر بنفس الرابط المختصر (slug)', code: 'DUPLICATE_SLUG' });
    }
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/admin/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'معرّف العرض غير صالح' });
    }

    if (isMockMode && !isDBConnected() && CampaignOffer.findByIdAndDelete === mongoose.Model.findByIdAndDelete) {
      const idx = mockOffers.findIndex((o) => String(o._id) === String(req.params.id));
      if (idx === -1) return res.status(404).json({ error: 'العرض غير موجود' });
      mockOffers.splice(idx, 1);
      return res.json({ success: true });
    }

    const deleted = await CampaignOffer.findByIdAndDelete(req.params.id).lean();
    if (!deleted) return res.status(404).json({ error: 'العرض غير موجود' });

    await logAdminAction({
      req,
      action: 'campaign_offer.deleted',
      entityType: 'campaign_offer',
      entityId: String(deleted._id),
      reason: `حذف العرض: ${deleted.slug}`,
      metadata: { slug: deleted.slug },
    }).catch(() => {});

    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.normalizeSlug = normalizeSlug;
router.sanitizeOfferInput = sanitizeOfferInput;
router.isOfferLiveNow = isOfferLiveNow;
module.exports = router;
