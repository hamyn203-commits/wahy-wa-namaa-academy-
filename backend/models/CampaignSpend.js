'use strict';

const mongoose = require('mongoose');
const { SUPPORTED_CURRENCIES } = require('../utils/paymentIntegrity');

/**
 * Campaign spend budget — the missing half of ROAS.
 *
 * One row per `campaignKey` (the same key stored on VisitorProfile). Amount is
 * kept in MINOR units as a safe integer so money math never touches floats.
 */
const CampaignSpendSchema = new mongoose.Schema({
  campaignKey: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    maxlength: 240,
    index: true,
  },
  amountMinor: {
    type: Number,
    required: true,
    min: 0,
    validate: {
      validator: Number.isSafeInteger,
      message: 'Campaign spend must be a non-negative safe integer (minor units)',
    },
  },
  currency: {
    type: String,
    enum: SUPPORTED_CURRENCIES,
    default: 'EGP',
    uppercase: true,
    trim: true,
    required: true,
  },
  notes: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
}, { timestamps: true, versionKey: false });

CampaignSpendSchema.index({ updatedAt: -1 });

module.exports = mongoose.model('CampaignSpend', CampaignSpendSchema);
