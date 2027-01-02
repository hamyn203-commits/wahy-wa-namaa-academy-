'use strict';

const mongoose = require('mongoose');

/**
 * Visitor read model — ONE document per visitor.
 *
 * Why this exists: the visitor list, the live board and the campaign board must
 * never scan the raw event log. A single indexed document per visitor keeps every
 * one of those screens O(rows on screen) instead of O(events in window).
 *
 * Privacy: this model holds NO IP and NO ad click identifier. It only holds the
 * hashed campaign key and (after an explicit identity link) adult contact details.
 */
const TouchSchema = new mongoose.Schema({
  source: { type: String, default: '' },
  medium: { type: String, default: '' },
  campaign: { type: String, default: '' },
  content: { type: String, default: '' },
  term: { type: String, default: '' },
  clickIdType: { type: String, default: '' },
  clickIdHash: { type: String, default: '' },
  at: { type: Date, default: null },
}, { _id: false });

const VisitorProfileSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, unique: true, trim: true, maxlength: 80 },

  firstSeenAt: { type: Date, default: Date.now, index: true },
  // TTL: the aggregate survives longer than any personal identifier (see retention policy).
  lastSeenAt: { type: Date, default: Date.now, index: true, expires: 60 * 60 * 24 * 400 },

  lastPath: { type: String, default: '/', maxlength: 180 },
  lastSessionId: { type: String, default: '', maxlength: 80 },

  pageviews: { type: Number, default: 0, min: 0 },
  sessions: { type: Number, default: 0, min: 0 },
  intentCount: { type: Number, default: 0, min: 0 },
  totalDwellMs: { type: Number, default: 0, min: 0 },
  pricingDwellMs: { type: Number, default: 0, min: 0 },
  pricingCurrency: { type: String, trim: true, uppercase: true, maxlength: 6, default: '' },
  maxScrollDepth: { type: Number, default: 0, min: 0, max: 100 },
  lastExitPath: { type: String, default: '', maxlength: 180 },
  audienceType: {
    type: String,
    enum: ['prospect', 'teacher_applicant', 'student_guardian', 'teacher', 'admin', 'bot', 'unknown'],
    default: 'prospect',
    index: true,
  },

  country: { type: String, default: '', maxlength: 2 },
  deviceType: { type: String, default: 'unknown', maxlength: 20 },
  platform: { type: String, default: 'web', maxlength: 20 },
  userAgentFamily: { type: String, default: '', maxlength: 40 },

  firstTouch: { type: TouchSchema, default: () => ({}) },
  lastTouch: { type: TouchSchema, default: () => ({}) },
  campaignKey: { type: String, default: 'direct|||', maxlength: 240 },

  // 0..6 index into STAGES (bystander → subscribed). Stored as a rank so a single
  // $max can advance it atomically without reading the document first.
  stageRank: { type: Number, default: 0, min: 0, max: 6, index: true },
  reach: {
    pricing: { type: Number, default: 0 },
    trialCta: { type: Number, default: 0 },
    whatsapp: { type: Number, default: 0 },
    formStart: { type: Number, default: 0 },
  },

  // WhatsApp attribution reference — persisted once per visitor so the ad click
  // can still be joined to the campaign after the visitor leaves for wa.me.
  waRef: { type: String, trim: true, uppercase: true, maxlength: 16, default: '' },

  // Filled ONLY through IdentityLink (never inferred from an IP).
  identity: {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    name: { type: String, default: '', maxlength: 120 },
    phone: { type: String, default: '', maxlength: 40 },
    whatsapp: { type: String, default: '', maxlength: 40 },
    email: { type: String, default: '', maxlength: 160 },
    leadType: { type: String, enum: ['', 'trial', 'contact', 'student', 'teacher', 'draft', 'subscribed'], default: '' },
    leadId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // 0..1 — how sure we are that this contact belongs to this visitor.
    confidence: { type: Number, default: 0, min: 0, max: 1 },
    linkedAt: { type: Date, default: null },
  },

  flags: {
    isBot: { type: Boolean, default: false },
    botScore: { type: Number, default: 0, min: 0, max: 100 },
    isReturning: { type: Boolean, default: false },
    reasons: { type: [String], default: [] },
  },
  scoreVersion: { type: String, default: 'v1' },

  mergedInto: { type: String, default: '' },

  /**
   * S7 (rapid_geo_hop) — the last few countries seen for this visitor, capped at
   * 10 so the document cannot grow without bound. Scoring looks at the last hour.
   */
  recentCountries: {
    type: [new mongoose.Schema({
      country: { type: String, trim: true, uppercase: true, maxlength: 2 },
      at: { type: Date, default: Date.now },
    }, { _id: false })],
    default: [],
  },
}, { versionKey: false, minimize: false });

VisitorProfileSchema.index({ lastSeenAt: -1 });
VisitorProfileSchema.index({ campaignKey: 1, lastSeenAt: -1 });
VisitorProfileSchema.index({ stageRank: 1, lastSeenAt: -1 });
VisitorProfileSchema.index({ audienceType: 1, lastSeenAt: -1 });
VisitorProfileSchema.index({ country: 1, audienceType: 1, firstSeenAt: -1 });
VisitorProfileSchema.index({ 'identity.phone': 1 });
VisitorProfileSchema.index({ 'identity.userId': 1 });
VisitorProfileSchema.index({ 'flags.botScore': -1 });
// Explicit name: an auto-generated name would collide with any future index on
// the same key and break Model.init() on a real replica set.
VisitorProfileSchema.index({ waRef: 1 }, { name: 'visitorprofile_wa_ref', sparse: true });

module.exports = mongoose.model('VisitorProfile', VisitorProfileSchema);
