'use strict';

const mongoose = require('mongoose');

const CampaignOfferSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: /^[a-z0-9-]{2,80}$/,
    },
    status: {
      type: String,
      enum: ['draft', 'active', 'archived'],
      default: 'draft',
    },
    theme: {
      type: String,
      enum: ['emerald_gold', 'royal_gold', 'ladies_plum'],
      default: 'emerald_gold',
    },
    badgeAr: { type: String, trim: true, maxlength: 80, default: '' },
    badgeEn: { type: String, trim: true, maxlength: 80, default: '' },
    titleAr: { type: String, required: true, trim: true, maxlength: 160 },
    titleEn: { type: String, trim: true, maxlength: 160, default: '' },
    subtitleAr: { type: String, trim: true, maxlength: 360, default: '' },
    subtitleEn: { type: String, trim: true, maxlength: 360, default: '' },
    descriptionAr: { type: String, trim: true, maxlength: 1200, default: '' },
    descriptionEn: { type: String, trim: true, maxlength: 1200, default: '' },
    highlightsAr: {
      type: [{ type: String, trim: true, maxlength: 180 }],
      default: [],
    },
    highlightsEn: {
      type: [{ type: String, trim: true, maxlength: 180 }],
      default: [],
    },
    discountLabelAr: { type: String, trim: true, maxlength: 90, default: '' },
    discountLabelEn: { type: String, trim: true, maxlength: 90, default: '' },
    discountPercent: { type: Number, default: 0, min: 0, max: 80 },
    bonusSessions: { type: Number, default: 0, min: 0, max: 8 },
    targetCountries: {
      type: [{ type: String, trim: true, uppercase: true, maxlength: 2 }],
      default: [],
    },
    ctaLabelAr: { type: String, trim: true, maxlength: 80, default: 'احجز حصتك التجريبية المجانية الآن' },
    ctaLabelEn: { type: String, trim: true, maxlength: 80, default: 'Book Your Free Trial Now' },
    promoCode: { type: String, trim: true, uppercase: true, maxlength: 32, default: '' },
    targetAudience: {
      type: String,
      enum: ['all', 'self_male', 'self_female', 'child', 'parent_gift'],
      default: 'all',
    },
    lockedProgram: {
      type: String,
      enum: ['', 'assessment', 'memorization', 'tajweed', 'ijaza', 'foundation'],
      default: '',
    },
    recommendedPlanKey: {
      type: String,
      enum: ['', 'focused', 'mini', 'private', 'private_intensive'],
      default: '',
    },
    showAnnouncementBar: { type: Boolean, default: false },
    announcementTextAr: { type: String, trim: true, maxlength: 160, default: '' },
    announcementTextEn: { type: String, trim: true, maxlength: 160, default: '' },
    showInMobileApp: { type: Boolean, default: true },
    priority: { type: Number, default: 10, min: 0, max: 100 },
    startsAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    stats: {
      views: { type: Number, default: 0, min: 0 },
      ctaClicks: { type: Number, default: 0, min: 0 },
    },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

CampaignOfferSchema.index({ status: 1, priority: -1, createdAt: -1 });
CampaignOfferSchema.index({ status: 1, targetCountries: 1, priority: -1 });
CampaignOfferSchema.index({ showAnnouncementBar: 1, status: 1 });

module.exports = mongoose.model('CampaignOffer', CampaignOfferSchema);
