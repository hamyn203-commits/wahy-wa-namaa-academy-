'use strict';

const mongoose = require('mongoose');

/**
 * Mobile App Install Read Model — ONE document per unique random `installId`.
 *
 * Powers the Admin "App Analytics & Big List" screen in O(rows) without scanning
 * raw events, and stays 100% compliant with Apple/Google/COPPA privacy rules
 * (random app-generated UUID only; zero IDFA, IMEI, or raw IP stored).
 */
const ScreenStatSchema = new mongoose.Schema({
  screen: { type: String, trim: true, maxlength: 120, required: true },
  views: { type: Number, default: 1, min: 0 },
}, { _id: false });

const AppInstallProfileSchema = new mongoose.Schema({
  installId: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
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
  appVersion: { type: String, trim: true, maxlength: 32, default: '' },
  osVersion: { type: String, trim: true, maxlength: 40, default: '' },
  deviceType: { type: String, enum: ['mobile', 'tablet', 'desktop', 'unknown'], default: 'mobile' },
  country: { type: String, trim: true, uppercase: true, maxlength: 2, default: '' },
  locale: { type: String, trim: true, maxlength: 12, default: 'ar' },

  // Populated when the device signs into an authenticated academy account.
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  userRole: {
    type: String,
    enum: ['', 'student', 'guardian', 'teacher', 'admin', 'supervisor'],
    default: '',
  },
  displayName: { type: String, trim: true, maxlength: 120, default: '' },

  firstOpenedAt: { type: Date, default: Date.now, index: true },
  lastOpenedAt: { type: Date, default: Date.now, index: true },

  openCount: { type: Number, default: 0, min: 0 },
  screenViewCount: { type: Number, default: 0, min: 0 },
  totalDwellMs: { type: Number, default: 0, min: 0 },
  lastScreen: { type: String, trim: true, maxlength: 120, default: '/' },

  // Capped list of top screens used on this install (keeps doc size bounded).
  topScreens: { type: [ScreenStatSchema], default: [] },
  // Distinct YYYY-MM-DD dateKeys active (capped to last 90 active days for DAU/WAU/MAU).
  activeDays: { type: [String], default: [] },
}, { versionKey: false, minimize: false });

AppInstallProfileSchema.index({ app: 1, lastOpenedAt: -1 });
AppInstallProfileSchema.index({ app: 1, firstOpenedAt: -1 });
AppInstallProfileSchema.index({ app: 1, appVersion: 1 });
AppInstallProfileSchema.index({ app: 1, country: 1 });

module.exports = mongoose.model('AppInstallProfile', AppInstallProfileSchema);
