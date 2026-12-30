'use strict';

const mongoose = require('mongoose');
const PaymentMethodsConfig = require('../models/PaymentMethodsConfig');
const manualPayments = require('../config/manualPayments');
const paymob = require('./paymob');
const { resolveRegionForCountry } = require('../config/geoPricing');

const ALLOWED_METHOD_IDS = new Set([
  'instapay',
  'mobile_wallet',
  'bank_transfer',
  'stc_pay',
  'paypal',
  'wise',
  'western_union',
  'international_bank',
]);
const ALLOWED_REGIONS = new Set(['EG', 'GCC', 'WEST', 'INTL']);
const ALLOWED_CURRENCIES = new Set(['EGP', 'USD']);

const METHOD_PRESET_LABELS = Object.freeze({
  instapay: { ar: 'إنستا باي (InstaPay)', en: 'InstaPay (Egypt)', defaultRegions: ['EG'], defaultCurrencies: ['EGP'] },
  mobile_wallet: { ar: 'محفظة إلكترونية (فودافون / اتصالات / أورنج)', en: 'Mobile Wallet (Egypt)', defaultRegions: ['EG'], defaultCurrencies: ['EGP'] },
  bank_transfer: { ar: 'تحويل بنكي (IBAN / محلي)', en: 'Bank Transfer (IBAN)', defaultRegions: ['EG', 'GCC'], defaultCurrencies: ['EGP', 'USD'] },
  stc_pay: { ar: 'STC Pay (السعودية)', en: 'STC Pay (KSA)', defaultRegions: ['GCC'], defaultCurrencies: ['USD'] },
  paypal: { ar: 'باي بال (PayPal دولي)', en: 'PayPal (International)', defaultRegions: ['GCC', 'WEST', 'INTL'], defaultCurrencies: ['USD'] },
  wise: { ar: 'وايز (Wise تحويل دولي)', en: 'Wise (International)', defaultRegions: ['WEST', 'INTL', 'GCC'], defaultCurrencies: ['USD'] },
  western_union: { ar: 'ويسترن يونيون (Western Union)', en: 'Western Union', defaultRegions: ['GCC', 'WEST', 'INTL'], defaultCurrencies: ['USD'] },
  international_bank: { ar: 'تحويل بنكي دولي (SWIFT / IBAN)', en: 'International Bank (SWIFT / IBAN)', defaultRegions: ['GCC', 'WEST', 'INTL'], defaultCurrencies: ['USD'] },
});

const CACHE_TTL_MS = 60 * 1000;
let cachedDoc = null;
let cachedAt = 0;

function canQueryDb() {
  return Boolean(
    mongoose.connection?.readyState === 1
    || PaymentMethodsConfig.findOne !== mongoose.Model.findOne
  );
}

function invalidatePaymentMethodsCache() {
  cachedDoc = null;
  cachedAt = 0;
}

function buildEnvFallbackConfig() {
  const envCfg = manualPayments.getPublicConfig();
  return {
    source: 'env',
    recipientName: envCfg.recipientName || '',
    methods: (envCfg.methods || []).map((m, idx) => {
      const preset = METHOD_PRESET_LABELS[m.id] || {};
      return {
        id: m.id,
        label: m.label || preset.en || m.id,
        labelAr: preset.ar || m.label || m.id,
        labelEn: m.label || preset.en || m.id,
        destination: m.destination,
        recipientName: envCfg.recipientName || '',
        instructionsAr: '',
        instructionsEn: '',
        regions: preset.defaultRegions || ['EG'],
        currencies: preset.defaultCurrencies || ['EGP'],
        enabled: true,
        sortOrder: idx,
      };
    }),
    updatedAt: null,
  };
}

async function loadRawPaymentMethodsConfig({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedDoc !== null && (now - cachedAt) < CACHE_TTL_MS) {
    return cachedDoc;
  }

  if (!canQueryDb()) {
    return buildEnvFallbackConfig();
  }

  try {
    const doc = await PaymentMethodsConfig.findOne({ key: 'default' }).lean();
    if (doc && Array.isArray(doc.methods) && doc.methods.length > 0) {
      const normalized = {
        source: 'cms',
        recipientName: String(doc.recipientName || '').trim(),
        methods: doc.methods
          .map((m, idx) => {
            const preset = METHOD_PRESET_LABELS[m.id] || {};
            return {
              id: m.id,
              label: m.labelEn || m.labelAr || preset.en || m.id,
              labelAr: m.labelAr || preset.ar || m.id,
              labelEn: m.labelEn || preset.en || m.labelAr || m.id,
              destination: String(m.destination || '').trim(),
              recipientName: String(m.recipientName || doc.recipientName || '').trim(),
              instructionsAr: String(m.instructionsAr || '').trim(),
              instructionsEn: String(m.instructionsEn || '').trim(),
              regions: Array.isArray(m.regions) ? m.regions.filter((r) => ALLOWED_REGIONS.has(r)) : [],
              currencies: Array.isArray(m.currencies) ? m.currencies.filter((c) => ALLOWED_CURRENCIES.has(c)) : [],
              enabled: m.enabled !== false,
              sortOrder: Number.isFinite(Number(m.sortOrder)) ? Number(m.sortOrder) : idx,
            };
          })
          .sort((a, b) => a.sortOrder - b.sortOrder),
        updatedAt: doc.updatedAt || null,
      };
      cachedDoc = normalized;
      cachedAt = now;
      return normalized;
    }
  } catch {
    // Fallback cleanly to env defaults
  }

  const fallback = buildEnvFallbackConfig();
  cachedDoc = fallback;
  cachedAt = now;
  return fallback;
}

function normalizeMethodInput(raw, idx = 0) {
  const id = String(raw?.id || '').trim().toLowerCase();
  if (!ALLOWED_METHOD_IDS.has(id)) {
    const err = new Error(`وسيلة دفع غير مدعومة: ${id || 'غير محدد'}`);
    err.status = 400;
    err.code = 'INVALID_PAYMENT_METHOD_ID';
    throw err;
  }
  const destination = String(raw?.destination || '').trim().slice(0, 300);
  if (!destination || destination.length < 3) {
    const err = new Error(`يرجى إدخال رقم أو عنوان التحويل لوسيلة الدفع (${id})`);
    err.status = 400;
    err.code = 'PAYMENT_METHOD_DESTINATION_REQUIRED';
    throw err;
  }
  const preset = METHOD_PRESET_LABELS[id] || {};
  const labelAr = String(raw?.labelAr || preset.ar || id).trim().slice(0, 120);
  const labelEn = String(raw?.labelEn || preset.en || labelAr).trim().slice(0, 120);
  const regions = Array.isArray(raw?.regions)
    ? [...new Set(raw.regions.map((r) => String(r || '').trim().toUpperCase()).filter((r) => ALLOWED_REGIONS.has(r)))]
    : (preset.defaultRegions || []);
  const currencies = Array.isArray(raw?.currencies)
    ? [...new Set(raw.currencies.map((c) => String(c || '').trim().toUpperCase()).filter((c) => ALLOWED_CURRENCIES.has(c)))]
    : (preset.defaultCurrencies || []);

  return {
    id,
    labelAr,
    labelEn,
    destination,
    recipientName: String(raw?.recipientName || '').trim().slice(0, 120),
    instructionsAr: String(raw?.instructionsAr || '').trim().slice(0, 300),
    instructionsEn: String(raw?.instructionsEn || '').trim().slice(0, 300),
    regions,
    currencies,
    enabled: raw?.enabled !== false,
    sortOrder: Number.isFinite(Number(raw?.sortOrder)) ? Math.max(0, Math.min(100, Math.round(Number(raw.sortOrder)))) : idx,
  };
}

async function getPublicPaymentConfig({ countryCode = '', region = '', currency = '' } = {}) {
  const raw = await loadRawPaymentMethodsConfig();
  const normalizedRegion = ALLOWED_REGIONS.has(String(region || '').toUpperCase())
    ? String(region).toUpperCase()
    : (countryCode ? resolveRegionForCountry(countryCode) : '');
  const normalizedCurrency = ALLOWED_CURRENCIES.has(String(currency || '').toUpperCase())
    ? String(currency).toUpperCase()
    : '';

  const enabledMethods = (raw.methods || []).filter((m) => m.enabled && m.destination);

  let selectedMethods = enabledMethods;
  if (normalizedRegion || normalizedCurrency) {
    const matched = enabledMethods.filter((m) => {
      const regionMatch = !normalizedRegion || !m.regions?.length || m.regions.includes(normalizedRegion);
      const currencyMatch = !normalizedCurrency || !m.currencies?.length || m.currencies.includes(normalizedCurrency);
      return regionMatch && currencyMatch;
    });
    // Only narrow if at least one method matches; otherwise return all enabled methods so checkout never dead-ends.
    if (matched.length > 0) {
      selectedMethods = matched;
    }
  }

  return {
    provider: 'manual',
    configured: selectedMethods.length > 0,
    checkoutMode: paymob.isConfigured() ? 'hybrid' : 'manual-review',
    recipientName: raw.recipientName || '',
    region: normalizedRegion || null,
    currency: normalizedCurrency || null,
    source: raw.source,
    methods: selectedMethods.map((m) => ({
      id: m.id,
      label: m.labelEn || m.labelAr,
      labelAr: m.labelAr,
      labelEn: m.labelEn,
      destination: m.destination,
      recipientName: m.recipientName || raw.recipientName || '',
      instructionsAr: m.instructionsAr || '',
      instructionsEn: m.instructionsEn || '',
      regions: m.regions || [],
      currencies: m.currencies || [],
    })),
    paymobAvailable: paymob.isConfigured(),
  };
}

async function resolveManualMethodById(methodId) {
  const cleanId = String(methodId || '').trim().toLowerCase();
  if (!cleanId) return null;
  const raw = await loadRawPaymentMethodsConfig();
  const cmsMatch = (raw.methods || []).find((m) => m.enabled && m.id === cleanId && m.destination);
  if (cmsMatch) return cmsMatch;
  // Backward compatibility: allow env-defined methods even if not yet mirrored in CMS
  return manualPayments.getMethod(cleanId);
}

async function getAdminPaymentMethodsConfig() {
  const raw = await loadRawPaymentMethodsConfig({ forceRefresh: true });
  return {
    source: raw.source,
    recipientName: raw.recipientName,
    methods: raw.methods,
    updatedAt: raw.updatedAt,
    paymobAvailable: paymob.isConfigured(),
    presets: METHOD_PRESET_LABELS,
  };
}

async function updateAdminPaymentMethodsConfig(payload, adminId) {
  const recipientName = String(payload?.recipientName || '').trim().slice(0, 120);
  const rawMethods = Array.isArray(payload?.methods) ? payload.methods : [];
  if (rawMethods.length === 0) {
    const err = new Error('يرجى إضافة وسيلة دفع واحدة على الأقل قبل الحفظ');
    err.status = 400;
    err.code = 'PAYMENT_METHODS_REQUIRED';
    throw err;
  }
  if (rawMethods.length > 20) {
    const err = new Error('الحد الأقصى لوسائل الدفع هو 20 وسيلة');
    err.status = 400;
    err.code = 'PAYMENT_METHODS_LIMIT_EXCEEDED';
    throw err;
  }

  const normalizedMethods = rawMethods.map((item, idx) => normalizeMethodInput(item, idx));
  const seen = new Set();
  for (const m of normalizedMethods) {
    if (seen.has(m.id)) {
      const err = new Error(`لا يمكن تكرار نفس نوع وسيلة الدفع (${m.id}) مرتين`);
      err.status = 400;
      err.code = 'DUPLICATE_PAYMENT_METHOD_ID';
      throw err;
    }
    seen.add(m.id);
  }
  if (!normalizedMethods.some((m) => m.enabled)) {
    const err = new Error('يجب تفعيل وسيلة دفع واحدة على الأقل');
    err.status = 400;
    err.code = 'NO_ENABLED_PAYMENT_METHODS';
    throw err;
  }

  const updated = await PaymentMethodsConfig.findOneAndUpdate(
    { key: 'default' },
    {
      $set: {
        key: 'default',
        recipientName,
        methods: normalizedMethods,
        updatedBy: adminId || null,
      },
    },
    { upsert: true, returnDocument: 'after', runValidators: true }
  );

  invalidatePaymentMethodsCache();
  return getAdminPaymentMethodsConfig().catch(() => ({
    source: 'cms',
    recipientName: updated?.recipientName || recipientName,
    methods: normalizedMethods,
    updatedAt: updated?.updatedAt || new Date(),
    paymobAvailable: paymob.isConfigured(),
    presets: METHOD_PRESET_LABELS,
  }));
}

async function resetAdminPaymentMethodsConfig() {
  await PaymentMethodsConfig.deleteOne({ key: 'default' });
  invalidatePaymentMethodsCache();
  return getAdminPaymentMethodsConfig();
}

module.exports = {
  ALLOWED_METHOD_IDS,
  METHOD_PRESET_LABELS,
  invalidatePaymentMethodsCache,
  getPublicPaymentConfig,
  resolveManualMethodById,
  getAdminPaymentMethodsConfig,
  updateAdminPaymentMethodsConfig,
  resetAdminPaymentMethodsConfig,
};
