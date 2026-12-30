'use strict';

const mongoose = require('mongoose');

const ALLOWED_MANUAL_METHOD_IDS = [
  'instapay',
  'mobile_wallet',
  'bank_transfer',
  'stc_pay',
  'paypal',
  'wise',
  'western_union',
  'international_bank',
];

const PaymentMethodEntrySchema = new mongoose.Schema({
  id: {
    type: String,
    required: true,
    enum: ALLOWED_MANUAL_METHOD_IDS,
    trim: true,
    lowercase: true,
  },
  labelAr: { type: String, required: true, trim: true, maxlength: 120 },
  labelEn: { type: String, default: '', trim: true, maxlength: 120 },
  destination: { type: String, required: true, trim: true, maxlength: 300 },
  recipientName: { type: String, default: '', trim: true, maxlength: 120 },
  instructionsAr: { type: String, default: '', trim: true, maxlength: 300 },
  instructionsEn: { type: String, default: '', trim: true, maxlength: 300 },
  regions: {
    type: [{
      type: String,
      enum: ['EG', 'GCC', 'WEST', 'INTL'],
    }],
    default: [],
  },
  currencies: {
    type: [{
      type: String,
      enum: ['EGP', 'USD'],
    }],
    default: [],
  },
  enabled: { type: Boolean, default: true },
  sortOrder: { type: Number, default: 0, min: 0, max: 100 },
}, { _id: false });

const PaymentMethodsConfigSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
    default: 'default',
  },
  recipientName: {
    type: String,
    default: '',
    trim: true,
    maxlength: 120,
  },
  methods: {
    type: [PaymentMethodEntrySchema],
    default: [],
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
}, { timestamps: true });

PaymentMethodsConfigSchema.statics.ALLOWED_MANUAL_METHOD_IDS = ALLOWED_MANUAL_METHOD_IDS;

module.exports = mongoose.model('PaymentMethodsConfig', PaymentMethodsConfigSchema);
