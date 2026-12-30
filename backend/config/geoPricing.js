'use strict';

const {
  getActivePricingOverrides,
  applyRegionalOverrides,
} = require('../services/pricingConfigService');

const GCC_COUNTRIES = new Set(['SA', 'AE', 'KW', 'QA', 'BH', 'OM']);

const WEST_COUNTRIES = new Set([
  'US', 'CA', 'GB', 'AU', 'NZ', 'IE',
  'DE', 'FR', 'NL', 'BE', 'AT', 'CH', 'LU',
  'SE', 'NO', 'DK', 'FI', 'IS',
  'ES', 'IT', 'PT', 'GR', 'MT', 'CY',
  'SG', 'JP', 'KR',
]);

// All amounts stored strictly in integer minor units (piastres for EGP, cents for USD).
const REGIONAL_TIERS = Object.freeze({
  EG: Object.freeze({
    region: 'EG',
    currency: 'EGP',
    label: Object.freeze({ ar: 'مصر', en: 'Egypt' }),
    // Lowest starting price per session (24-pack volume rate)
    pricesMinor: Object.freeze({
      focused: 1900,           // Starts at 19 EGP (24 sessions); 20 EGP on 12; 25 EGP on 8
      mini: 3500,              // Starts at 35 EGP (24 sessions); 39 EGP on 12; 45 EGP on 8
      private: 6000,           // Starts at 60 EGP (24 sessions); 69 EGP on 12; 75 EGP on 8; 85 EGP on 4
      private_intensive: 11000, // Starts at 110 EGP (24 sessions); 125 EGP on 12; 135 EGP on 8; 150 EGP on 4
      // Legacy renewal fallbacks
      community: 1000,
      group: 2000,
    }),
    // Anchor rate (smallest pack) used to compute honest volume savings %
    basePricesMinor: Object.freeze({
      focused: 2500,
      mini: 4500,
      private: 8500,
      private_intensive: 15000,
      community: 1000,
      group: 2000,
    }),
    packPricesMinor: Object.freeze({
      focused: Object.freeze({
        8: 2500,  // 25 EGP * 8 = 200 EGP/month
        12: 2000, // 20 EGP * 12 = 240 EGP/month (Save 20%)
        24: 1900, // 19 EGP * 24 = 456 EGP (Save 24%)
      }),
      mini: Object.freeze({
        8: 4500,  // 45 EGP * 8 = 360 EGP/month
        12: 3900, // 39 EGP * 12 = 468 EGP/month (Save 13%)
        24: 3500, // 35 EGP * 24 = 840 EGP (Save 22%)
      }),
      private: Object.freeze({
        4: 8500,  // 85 EGP * 4 = 340 EGP
        8: 7500,  // 75 EGP * 8 = 600 EGP/month (Save 12%)
        12: 6900, // 69 EGP * 12 = 828 EGP/month (Save 19%)
        24: 6000, // 60 EGP * 24 = 1440 EGP (Save 29%)
      }),
      private_intensive: Object.freeze({
        4: 15000, // 150 EGP * 4 = 600 EGP
        8: 13500, // 135 EGP * 8 = 1080 EGP/month (Save 10%)
        12: 12500, // 125 EGP * 12 = 1500 EGP/month (Save 17%)
        24: 11000, // 110 EGP * 24 = 2640 EGP (Save 27%)
      }),
    }),
  }),
  GCC: Object.freeze({
    region: 'GCC',
    currency: 'USD',
    label: Object.freeze({ ar: 'دول الخليج العربي', en: 'Gulf Region (GCC)' }),
    pricesMinor: Object.freeze({
      focused: 400,            // Starts at $4.00 (≈ 15 SAR on 24-pack)
      mini: 600,               // Starts at $6.00 (≈ 22.5 SAR on 24-pack)
      private: 750,            // Starts at $7.50 (≈ 28 SAR on 24-pack)
      private_intensive: 1300, // Starts at $13.00 (≈ 49 SAR on 24-pack)
      community: 250,
      group: 350,
    }),
    basePricesMinor: Object.freeze({
      focused: 500,
      mini: 750,
      private: 950,
      private_intensive: 1600,
      community: 250,
      group: 350,
    }),
    packPricesMinor: Object.freeze({
      focused: Object.freeze({
        8: 500,   // $40/mo (≈ 150 SAR)
        12: 450,  // $54/mo (≈ 203 SAR — Save 10%)
        24: 400,  // $96 (≈ 360 SAR — Save 20%)
      }),
      mini: Object.freeze({
        8: 750,   // $60/mo (≈ 225 SAR)
        12: 675,  // $81/mo (≈ 304 SAR — Save 10%)
        24: 600,  // $144 (≈ 540 SAR — Save 20%)
      }),
      private: Object.freeze({
        4: 950,   // $38 (≈ 143 SAR)
        8: 875,   // $70/mo (≈ 263 SAR — Save 8%)
        12: 800,  // $96/mo (≈ 360 SAR — Save 16%)
        24: 750,  // $180 (≈ 675 SAR — Save 21%)
      }),
      private_intensive: Object.freeze({
        4: 1600,  // $64 (≈ 240 SAR)
        8: 1500,  // $120/mo (≈ 450 SAR — Save 6%)
        12: 1400, // $168/mo (≈ 630 SAR — Save 13%)
        24: 1300, // $312 (≈ 1170 SAR — Save 19%)
      }),
    }),
  }),
  WEST: Object.freeze({
    region: 'WEST',
    currency: 'USD',
    label: Object.freeze({ ar: 'أوروبا وأمريكا وأستراليا', en: 'North America, Europe & Australia' }),
    pricesMinor: Object.freeze({
      focused: 450,            // Starts at $4.50
      mini: 700,               // Starts at $7.00
      private: 850,            // Starts at $8.50
      private_intensive: 1500, // Starts at $15.00
      community: 300,
      group: 400,
    }),
    basePricesMinor: Object.freeze({
      focused: 600,
      mini: 850,
      private: 1100,
      private_intensive: 1900,
      community: 300,
      group: 400,
    }),
    packPricesMinor: Object.freeze({
      focused: Object.freeze({
        8: 600,   // $48/mo
        12: 500,  // $60/mo (Save 17%)
        24: 450,  // $108 (Save 25%)
      }),
      mini: Object.freeze({
        8: 850,   // $68/mo
        12: 775,  // $93/mo (Save 9%)
        24: 700,  // $168 (Save 18%)
      }),
      private: Object.freeze({
        4: 1100,  // $44
        8: 1000,  // $80/mo (Save 9%)
        12: 900,  // $108/mo (Save 18%)
        24: 850,  // $204 (Save 23%)
      }),
      private_intensive: Object.freeze({
        4: 1900,  // $76
        8: 1750,  // $140/mo (Save 8%)
        12: 1650, // $198/mo (Save 13%)
        24: 1500, // $360 (Save 21%)
      }),
    }),
  }),
  INTL: Object.freeze({
    region: 'INTL',
    currency: 'USD',
    label: Object.freeze({ ar: 'الدولي (تركيا وآسيا وباقي العالم)', en: 'International (Turkey, SEA & Rest of World)' }),
    pricesMinor: Object.freeze({
      focused: 200,            // Starts at $2.00
      mini: 325,               // Starts at $3.25
      private: 400,            // Starts at $4.00
      private_intensive: 750,  // Starts at $7.50
      community: 150,
      group: 200,
    }),
    basePricesMinor: Object.freeze({
      focused: 275,
      mini: 400,
      private: 550,
      private_intensive: 950,
      community: 150,
      group: 200,
    }),
    packPricesMinor: Object.freeze({
      focused: Object.freeze({
        8: 275,   // $22/mo
        12: 225,  // $27/mo (Save 18%)
        24: 200,  // $48 (Save 27%)
      }),
      mini: Object.freeze({
        8: 400,   // $32/mo
        12: 350,  // $42/mo (Save 13%)
        24: 325,  // $78 (Save 19%)
      }),
      private: Object.freeze({
        4: 550,   // $22
        8: 500,   // $40/mo (Save 9%)
        12: 450,  // $54/mo (Save 18%)
        24: 400,  // $96 (Save 27%)
      }),
      private_intensive: Object.freeze({
        4: 950,   // $38
        8: 875,   // $70/mo (Save 8%)
        12: 800,  // $96/mo (Save 16%)
        24: 750,  // $180 (Save 21%)
      }),
    }),
  }),
});

// Display-only approximate local currency hints for USD-billed visitors.
const LOCAL_CURRENCY_HINTS = Object.freeze({
  SA: Object.freeze({ code: 'SAR', ratePerUsd: 3.75, symbolAr: 'ر.س', symbolEn: 'SAR' }),
  AE: Object.freeze({ code: 'AED', ratePerUsd: 3.67, symbolAr: 'د.إ', symbolEn: 'AED' }),
  KW: Object.freeze({ code: 'KWD', ratePerUsd: 0.31, symbolAr: 'د.ك', symbolEn: 'KWD' }),
  QA: Object.freeze({ code: 'QAR', ratePerUsd: 3.64, symbolAr: 'ر.ق', symbolEn: 'QAR' }),
  BH: Object.freeze({ code: 'BHD', ratePerUsd: 0.38, symbolAr: 'د.ب', symbolEn: 'BHD' }),
  OM: Object.freeze({ code: 'OMR', ratePerUsd: 0.385, symbolAr: 'ر.ع', symbolEn: 'OMR' }),
  GB: Object.freeze({ code: 'GBP', ratePerUsd: 0.79, symbolAr: '£', symbolEn: '£' }),
  DE: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  FR: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  NL: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  BE: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  AT: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  ES: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  IT: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  PT: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  IE: Object.freeze({ code: 'EUR', ratePerUsd: 0.92, symbolAr: '€', symbolEn: '€' }),
  CA: Object.freeze({ code: 'CAD', ratePerUsd: 1.38, symbolAr: 'C$', symbolEn: 'CAD' }),
  AU: Object.freeze({ code: 'AUD', ratePerUsd: 1.53, symbolAr: 'A$', symbolEn: 'AUD' }),
  TR: Object.freeze({ code: 'TRY', ratePerUsd: 34, symbolAr: '₺', symbolEn: 'TRY' }),
  MY: Object.freeze({ code: 'MYR', ratePerUsd: 4.4, symbolAr: 'RM', symbolEn: 'MYR' }),
  ID: Object.freeze({ code: 'IDR', ratePerUsd: 15800, symbolAr: 'Rp', symbolEn: 'IDR' }),
  PK: Object.freeze({ code: 'PKR', ratePerUsd: 278, symbolAr: 'PKR', symbolEn: 'PKR' }),
  JO: Object.freeze({ code: 'JOD', ratePerUsd: 0.71, symbolAr: 'د.أ', symbolEn: 'JOD' }),
  MA: Object.freeze({ code: 'MAD', ratePerUsd: 10, symbolAr: 'د.م', symbolEn: 'MAD' }),
});

function normalizeCountryCode(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(clean) && clean !== 'XX' && clean !== 'T1') {
    return clean;
  }
  return '';
}

function resolveRegionForCountry(countryCode) {
  const code = normalizeCountryCode(countryCode) || 'EG';
  if (code === 'EG') return 'EG';
  if (GCC_COUNTRIES.has(code)) return 'GCC';
  if (WEST_COUNTRIES.has(code)) return 'WEST';
  return 'INTL';
}

function getTierForCountry(countryCode) {
  const normalizedCode = normalizeCountryCode(countryCode) || 'EG';
  const region = resolveRegionForCountry(normalizedCode);
  const tier = REGIONAL_TIERS[region] || REGIONAL_TIERS.EG;
  const activeOverrides = getActivePricingOverrides();
  const regionOverride = activeOverrides?.regions?.[region] || null;
  const effective = applyRegionalOverrides(tier, regionOverride);
  return {
    countryCode: normalizedCode,
    region: tier.region,
    currency: tier.currency,
    regionLabel: tier.label,
    pricesMinor: effective.pricesMinor,
    basePricesMinor: effective.basePricesMinor,
    packPricesMinor: effective.packPricesMinor,
    seasonalDiscountPercent: effective.seasonalDiscountPercent,
    seasonalBadge: effective.seasonalBadge,
    localCurrencyHint: tier.currency === 'USD' ? (LOCAL_CURRENCY_HINTS[normalizedCode] || null) : null,
  };
}

/**
 * Server-enforced Geo-IP country resolution:
 * - Production trusts ONLY platform edge headers (Vercel / Cloudflare) so users cannot
 *   spoof Egypt pricing via query strings or custom browser headers.
 * - Development/test allows ?country=SA or x-mock-country for local QA testing.
 */
function detectCountryFromRequest(req) {
  const headers = req?.headers || {};
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const queryCountry = normalizeCountryCode(req?.query?.country);
    if (queryCountry) return queryCountry;
    const mockHeader = normalizeCountryCode(headers['x-mock-country']);
    if (mockHeader) return mockHeader;
  }

  const vercelCountry = normalizeCountryCode(headers['x-vercel-ip-country']);
  if (vercelCountry) return vercelCountry;

  const cfCountry = normalizeCountryCode(headers['cf-ipcountry']);
  if (cfCountry) return cfCountry;

  if (process.env.TRUST_PROXY_COUNTRY_HEADER === 'true') {
    const proxyCountry = normalizeCountryCode(headers['x-country-code']);
    if (proxyCountry) return proxyCountry;
  }

  return normalizeCountryCode(process.env.DEFAULT_PRICING_COUNTRY) || 'EG';
}

module.exports = {
  GCC_COUNTRIES,
  WEST_COUNTRIES,
  REGIONAL_TIERS,
  LOCAL_CURRENCY_HINTS,
  normalizeCountryCode,
  resolveRegionForCountry,
  getTierForCountry,
  detectCountryFromRequest,
};
