const mongoose = require('mongoose');

/**
 * Dynamic Regional Pricing & Seasonal Promo CMS Configuration.
 * Stored as a single canonical document (`key: 'default'`).
 * All monetary amounts are strictly integer minor units (piastres for EGP, cents for USD).
 * Existing paid/active subscriptions remain immutable via their own `pricingSnapshot`.
 */
const PricingConfigSchema = new mongoose.Schema({
  key: {
    type: String,
    default: 'default',
    unique: true,
    immutable: true,
  },
  regions: {
    type: mongoose.Schema.Types.Mixed,
    default: () => ({}),
  },
  auditNote: {
    type: String,
    trim: true,
    maxlength: 240,
    default: '',
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
}, { timestamps: true });

module.exports = mongoose.model('PricingConfig', PricingConfigSchema);
