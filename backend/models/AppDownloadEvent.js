'use strict';

const mongoose = require('mongoose');

/**
 * Mobile app download click log (APK redirects + iOS/PWA install cues).
 * Kept completely separate from website marketing pageviews so download clicks
 * and verified installs can be measured cleanly as a 3-stage funnel:
 *   Download Clicks -> Verified Installs (AppInstallProfile) -> Active Users.
 */
const AppDownloadEventSchema = new mongoose.Schema({
  app: {
    type: String,
    enum: ['learner', 'teacher'],
    required: true,
    index: true,
  },
  platform: {
    type: String,
    enum: ['android', 'ios', 'pwa'],
    default: 'android',
    index: true,
  },
  source: { type: String, trim: true, maxlength: 80, default: 'direct' },
  campaign: { type: String, trim: true, maxlength: 80, default: '' },
  country: { type: String, trim: true, uppercase: true, maxlength: 2, default: '' },
  deviceType: { type: String, enum: ['mobile', 'tablet', 'desktop', 'unknown'], default: 'unknown' },
  visitorId: { type: String, trim: true, maxlength: 80, default: '' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  ipHash: { type: String, trim: true, maxlength: 64, default: '' },
  ipMasked: { type: String, trim: true, maxlength: 24, default: '' },
  referrerHost: { type: String, trim: true, maxlength: 120, default: '' },
  userAgentFamily: { type: String, trim: true, maxlength: 40, default: '' },
  dateKey: { type: String, required: true, maxlength: 16, index: true },
  createdAt: { type: Date, default: Date.now, index: { expires: 60 * 60 * 24 * 180 } },
}, { versionKey: false });

AppDownloadEventSchema.index({ app: 1, createdAt: -1 });
AppDownloadEventSchema.index({ app: 1, platform: 1, createdAt: -1 });
AppDownloadEventSchema.index({ country: 1, app: 1, createdAt: -1 });

module.exports = mongoose.model('AppDownloadEvent', AppDownloadEventSchema);
