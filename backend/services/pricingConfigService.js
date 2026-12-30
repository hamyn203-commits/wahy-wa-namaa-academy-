'use strict';

const mongoose = require('mongoose');
const PricingConfig = require('../models/PricingConfig');

const VALID_REGIONS = Object.freeze(['EG', 'GCC', 'WEST', 'INTL']);
const VALID_ACTIVE_PLANS = Object.freeze(['focused', 'mini', 'private', 'private_intensive']);
const PLAN_ALLOWED_PACKS = Object.freeze({
  focused: [8, 12, 24],
  mini: [8, 12, 24],
  private: [4, 8, 12, 24],
  private_intensive: [4, 8, 12, 24],
});
const MIN_PRICE_MINOR = 100;       // 1.00 EGP / $1.00
const MAX_PRICE_MINOR = 500000;    // 5,000.00 EGP / $5,000.00
const MAX_SEASONAL_DISCOUNT = 50;  // Never allow accidental >50% site-wide markdown
const CACHE_TTL_MS = 60 * 1000;

let cachedOverrides = null;
let cachedAtMs = 0;

function getActivePricingOverrides() {
  return cachedOverrides;
}

function setPricingOverridesForMemory(doc) {
  if (!doc || typeof doc !== 'object') {
    cachedOverrides = null;
  } else {
    cachedOverrides = {
      regions: doc.regions && typeof doc.regions === 'object' ? doc.regions : {},
      auditNote: String(doc.auditNote || ''),
      updatedAt: doc.updatedAt || null,
      updatedBy: doc.updatedBy || null,
    };
  }
  cachedAtMs = Date.now();
}

function invalidatePricingCache() {
  cachedOverrides = null;
  cachedAtMs = 0;
}

async function ensurePricingConfigLoaded({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedAtMs > 0 && (now - cachedAtMs) < CACHE_TTL_MS) {
    return cachedOverrides;
  }

  const canQueryDb =
    mongoose.connection.readyState === 1
    || PricingConfig.findOne !== mongoose.Model.findOne;

  if (!canQueryDb) {
    return cachedOverrides;
  }

  try {
    const query = PricingConfig.findOne({ key: 'default' });
    const doc = query && typeof query.lean === 'function' ? await query.lean() : await query;
    setPricingOverridesForMemory(doc || null);
  } catch (err) {
    console.warn('[pricingConfig] failed to refresh dynamic pricing overrides:', err?.message || err);
  }
  return cachedOverrides;
}

/**
 * Pure deterministic merge of canonical REGIONAL_TIERS[region] + admin region override.
 * Never mutates baseTier.
 */
function applyRegionalOverrides(baseTier, regionOverride) {
  if (!baseTier || !regionOverride || typeof regionOverride !== 'object') {
    return {
      pricesMinor: baseTier?.pricesMinor || {},
      basePricesMinor: baseTier?.basePricesMinor || baseTier?.pricesMinor || {},
      packPricesMinor: baseTier?.packPricesMinor || {},
      seasonalDiscountPercent: 0,
      seasonalBadge: null,
    };
  }

  const discountPct = Number.isInteger(Number(regionOverride.seasonalDiscountPercent))
    ? Math.min(MAX_SEASONAL_DISCOUNT, Math.max(0, Number(regionOverride.seasonalDiscountPercent)))
    : 0;

  const rawBadgeAr = String(regionOverride.seasonalBadge?.ar || '').trim().slice(0, 80);
  const rawBadgeEn = String(regionOverride.seasonalBadge?.en || '').trim().slice(0, 80);
  const seasonalBadge = (discountPct > 0 || rawBadgeAr || rawBadgeEn)
    ? {
        ar: rawBadgeAr || (discountPct > 0 ? `خصم موسمي ${discountPct}%` : ''),
        en: rawBadgeEn || (discountPct > 0 ? `${discountPct}% Seasonal Offer` : ''),
      }
    : null;

  const nextPackPrices = {};
  const nextPricesMinor = { ...(baseTier.pricesMinor || {}) };
  const nextBasePricesMinor = { ...(baseTier.basePricesMinor || baseTier.pricesMinor || {}) };

  const customPacksByPlan = regionOverride.packPricesMinor && typeof regionOverride.packPricesMinor === 'object'
    ? regionOverride.packPricesMinor
    : {};

  for (const planKey of VALID_ACTIVE_PLANS) {
    const allowedPacks = PLAN_ALLOWED_PACKS[planKey];
    const basePlanPacks = baseTier.packPricesMinor?.[planKey] || {};
    const customPlanPacks = customPacksByPlan[planKey] && typeof customPacksByPlan[planKey] === 'object'
      ? customPacksByPlan[planKey]
      : {};

    const mergedPlanPacks = {};
    let maxAnchorMinor = 0;
    let minEffectiveMinor = Infinity;

    for (const pack of allowedPacks) {
      const candidate = Number(customPlanPacks[pack] ?? customPlanPacks[String(pack)]);
      const baseVal = Number(basePlanPacks[pack] ?? baseTier.pricesMinor?.[planKey] ?? 0);
      const preDiscountMinor = (Number.isSafeInteger(candidate) && candidate >= MIN_PRICE_MINOR && candidate <= MAX_PRICE_MINOR)
        ? candidate
        : baseVal;

      if (preDiscountMinor > maxAnchorMinor) {
        maxAnchorMinor = preDiscountMinor;
      }

      const effectiveMinor = discountPct > 0
        ? Math.max(MIN_PRICE_MINOR, Math.round((preDiscountMinor * (100 - discountPct)) / 100))
        : preDiscountMinor;

      mergedPlanPacks[pack] = effectiveMinor;
      if (effectiveMinor > 0 && effectiveMinor < minEffectiveMinor) {
        minEffectiveMinor = effectiveMinor;
      }
    }

    nextPackPrices[planKey] = mergedPlanPacks;
    if (Number.isFinite(minEffectiveMinor)) {
      nextPricesMinor[planKey] = minEffectiveMinor;
    }
    if (maxAnchorMinor > 0) {
      nextBasePricesMinor[planKey] = maxAnchorMinor;
    }
  }

  return {
    pricesMinor: nextPricesMinor,
    basePricesMinor: nextBasePricesMinor,
    packPricesMinor: nextPackPrices,
    seasonalDiscountPercent: discountPct,
    seasonalBadge,
  };
}

/**
 * Strictly validates Admin PUT /api/subscriptions/admin/pricing-config payload.
 * Returns { ok: true, regions, auditNote } or { ok: false, error, code }.
 */
function validateAndNormalizePricingPayload(body = {}) {
  const inputRegions = body?.regions;
  if (!inputRegions || typeof inputRegions !== 'object' || Array.isArray(inputRegions)) {
    return {
      ok: false,
      code: 'PRICING_REGIONS_INVALID',
      error: 'بيانات المناطق السعرية غير صالحة',
    };
  }

  const normalizedRegions = {};

  for (const [regionKeyRaw, rawRegion] of Object.entries(inputRegions)) {
    const regionKey = String(regionKeyRaw || '').trim().toUpperCase();
    if (!VALID_REGIONS.includes(regionKey)) {
      return {
        ok: false,
        code: 'PRICING_REGION_UNKNOWN',
        error: `منطقة سعرية غير معروفة: ${regionKeyRaw}`,
      };
    }
    if (!rawRegion || typeof rawRegion !== 'object' || Array.isArray(rawRegion)) {
      continue;
    }

    const regionEntry = {
      packPricesMinor: {},
      seasonalDiscountPercent: 0,
      seasonalBadge: { ar: '', en: '' },
    };

    if (rawRegion.seasonalDiscountPercent !== undefined && rawRegion.seasonalDiscountPercent !== '') {
      const pct = Number(rawRegion.seasonalDiscountPercent);
      if (!Number.isInteger(pct) || pct < 0 || pct > MAX_SEASONAL_DISCOUNT) {
        return {
          ok: false,
          code: 'SEASONAL_DISCOUNT_INVALID',
          error: `نسبة الخصم الموسمي للمنطقة ${regionKey} يجب أن تكون عدداً صحيحاً بين 0 و ${MAX_SEASONAL_DISCOUNT}%`,
        };
      }
      regionEntry.seasonalDiscountPercent = pct;
    }

    if (rawRegion.seasonalBadge && typeof rawRegion.seasonalBadge === 'object') {
      regionEntry.seasonalBadge = {
        ar: String(rawRegion.seasonalBadge.ar || '').trim().slice(0, 80),
        en: String(rawRegion.seasonalBadge.en || '').trim().slice(0, 80),
      };
    }

    if (rawRegion.packPricesMinor && typeof rawRegion.packPricesMinor === 'object') {
      for (const [planKeyRaw, rawPacks] of Object.entries(rawRegion.packPricesMinor)) {
        const planKey = String(planKeyRaw || '').trim();
        if (!VALID_ACTIVE_PLANS.includes(planKey)) {
          return {
            ok: false,
            code: 'PRICING_PLAN_UNKNOWN',
            error: `معرّف باقة غير معروف: ${planKeyRaw}`,
          };
        }
        if (!rawPacks || typeof rawPacks !== 'object' || Array.isArray(rawPacks)) continue;

        const allowedPacks = PLAN_ALLOWED_PACKS[planKey];
        const cleanPacks = {};
        for (const [packKeyRaw, rawAmount] of Object.entries(rawPacks)) {
          const packCount = Number(packKeyRaw);
          if (!allowedPacks.includes(packCount)) {
            return {
              ok: false,
              code: 'PRICING_PACK_UNKNOWN',
              error: `عدد الحصص ${packKeyRaw} غير متاح لباقة ${planKey}`,
            };
          }
          const amountMinor = Number(rawAmount);
          if (!Number.isSafeInteger(amountMinor) || amountMinor < MIN_PRICE_MINOR || amountMinor > MAX_PRICE_MINOR) {
            return {
              ok: false,
              code: 'PRICING_AMOUNT_INVALID',
              error: `قيمة سعر الحصة غير صالحة (${regionKey}/${planKey}/${packCount}) — يجب أن تكون بين 1 و 5000 وحدة عملة`,
            };
          }
          cleanPacks[packCount] = amountMinor;
        }
        if (Object.keys(cleanPacks).length > 0) {
          regionEntry.packPricesMinor[planKey] = cleanPacks;
        }
      }
    }

    normalizedRegions[regionKey] = regionEntry;
  }

  return {
    ok: true,
    regions: normalizedRegions,
    auditNote: String(body?.auditNote || '').trim().slice(0, 240),
  };
}

module.exports = {
  VALID_REGIONS,
  VALID_ACTIVE_PLANS,
  PLAN_ALLOWED_PACKS,
  MIN_PRICE_MINOR,
  MAX_PRICE_MINOR,
  MAX_SEASONAL_DISCOUNT,
  getActivePricingOverrides,
  setPricingOverridesForMemory,
  invalidatePricingCache,
  ensurePricingConfigLoaded,
  applyRegionalOverrides,
  validateAndNormalizePricingPayload,
};
