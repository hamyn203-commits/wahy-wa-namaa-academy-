const mongoose = require('mongoose');

const VALID_PLATFORMS = ['web', 'pwa', 'android', 'ios'];
const VALID_DEVICES = ['mobile', 'tablet', 'desktop', 'unknown'];
const VALID_EVENT_TYPES = ['pageview', 'intent', 'heartbeat', 'scroll', 'exit', 'app_open', 'app_screen'];
const VALID_AUDIENCE_TYPES = ['prospect', 'teacher_applicant', 'student_guardian', 'teacher', 'admin', 'bot', 'unknown'];
const VALID_APP_NAMES = ['', 'web', 'learner', 'teacher'];

const siteVisitSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, trim: true, maxlength: 80, index: true },
  sessionId: { type: String, required: true, trim: true, maxlength: 80, index: true },
  path: { type: String, required: true, trim: true, maxlength: 180, index: true },
  rawPath: { type: String, trim: true, maxlength: 200, default: '' },
  locale: { type: String, trim: true, maxlength: 12, default: 'ar' },
  platform: { type: String, enum: VALID_PLATFORMS, default: 'web', index: true },
  appVersion: { type: String, trim: true, maxlength: 32, default: '' },
  deviceType: { type: String, enum: VALID_DEVICES, default: 'unknown', index: true },
  source: { type: String, trim: true, maxlength: 80, default: 'direct', index: true },
  medium: { type: String, trim: true, maxlength: 60, default: '' },
  campaign: { type: String, trim: true, maxlength: 80, default: '' },
  hourLocal: { type: Number, min: 0, max: 23, required: true, index: true },
  dayOfWeek: { type: Number, min: 0, max: 6, required: true },
  dateKey: { type: String, required: true, maxlength: 16, index: true },
  ipHash: { type: String, trim: true, maxlength: 64, default: '' },
  createdAt: { type: Date, default: Date.now, index: { expires: 60 * 60 * 24 * 120 } },

  // ---- Visitor & campaign intelligence (batch 1) -------------------------
  eventType: {
    type: String,
    enum: VALID_EVENT_TYPES,
    default: 'pageview',
    index: true,
  },
  /** Authenticated visitor — lets the journey join a real account without a form. */
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  /** Host only (no full URL with query strings, which may carry tokens). */
  referrerHost: { type: String, trim: true, maxlength: 120, default: '' },

  // Deeper ad attribution.
  utmContent: { type: String, trim: true, maxlength: 80, default: '' },
  utmTerm: { type: String, trim: true, maxlength: 80, default: '' },
  clickIdType: { type: String, trim: true, maxlength: 12, default: '' },
  /** SHA-256 of the ad click id — the raw identifier is never stored. */
  clickIdHash: { type: String, trim: true, maxlength: 64, default: '' },

  /**
   * WhatsApp attribution bridge: the short reference the visitor carries into
   * `wa.me` (e.g. WA-7F3K9Q), so a campaign click can be joined to the message.
   */
  waRef: { type: String, trim: true, uppercase: true, maxlength: 16, default: '' },
  waSurface: { type: String, trim: true, maxlength: 24, default: '' },

  // Behavioural signals.
  intent: { type: String, trim: true, maxlength: 40, default: '' },
  targetId: { type: String, trim: true, maxlength: 64, default: '' },
  dwellMs: { type: Number, min: 0, max: 3600000, default: 0 },
  scrollDepth: { type: Number, min: 0, max: 100, default: 0 },
  isExit: { type: Boolean, default: false },
  currency: { type: String, trim: true, uppercase: true, maxlength: 6, default: '' },

  // Audience & app separation (prevents internal staff/teachers/apps polluting marketing traffic).
  audienceType: {
    type: String,
    enum: VALID_AUDIENCE_TYPES,
    default: 'prospect',
    index: true,
  },
  appName: {
    type: String,
    enum: VALID_APP_NAMES,
    default: '',
  },
  installId: { type: String, trim: true, maxlength: 80, default: '' },

  // Context.
  country: { type: String, trim: true, uppercase: true, maxlength: 2, default: '' },
  /** CIDR /24 (IPv4) or /48 (IPv6) — safe for ad-platform exclusion lists. */
  ipMasked: { type: String, trim: true, maxlength: 24, default: '' },
  isBot: { type: Boolean, default: false, index: true },
  botScore: { type: Number, min: 0, max: 100, default: 0 },
}, {
  versionKey: false,
});

siteVisitSchema.index({ createdAt: -1 });
siteVisitSchema.index({ dateKey: 1, visitorId: 1 });
siteVisitSchema.index({ platform: 1, createdAt: -1 });
siteVisitSchema.index({ path: 1, createdAt: -1 });
siteVisitSchema.index({ hourLocal: 1, createdAt: -1 });
// Intelligence indexes.
siteVisitSchema.index({ visitorId: 1, createdAt: -1 });
siteVisitSchema.index({ sessionId: 1, createdAt: 1 });
siteVisitSchema.index({ createdAt: -1, eventType: 1 });
siteVisitSchema.index({ createdAt: -1, eventType: 1, audienceType: 1, isBot: 1 });
siteVisitSchema.index({ ipHash: 1, createdAt: -1 });
siteVisitSchema.index({ source: 1, campaign: 1, createdAt: -1 });
siteVisitSchema.index({ waRef: 1, createdAt: -1 }, { name: 'sitevisit_wa_ref_created' });
siteVisitSchema.index({ country: 1, audienceType: 1, createdAt: -1 });

siteVisitSchema.statics.VALID_PLATFORMS = VALID_PLATFORMS;
siteVisitSchema.statics.VALID_DEVICES = VALID_DEVICES;
siteVisitSchema.statics.VALID_EVENT_TYPES = VALID_EVENT_TYPES;
siteVisitSchema.statics.VALID_AUDIENCE_TYPES = VALID_AUDIENCE_TYPES;

module.exports = mongoose.model('SiteVisit', siteVisitSchema);
