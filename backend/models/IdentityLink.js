'use strict';

const mongoose = require('mongoose');

/**
 * Bridge between an anonymous visitor and a real lead.
 *
 * We deliberately did NOT add campaign fields to TrialRequest / ContactMessage /
 * StudentSubscription: those models are used by finance, admin and safeguarding
 * flows and are not worth the blast radius. One link collection gives the same
 * join with a single unique index and is idempotent by construction.
 */
const IdentityLinkSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, trim: true, maxlength: 80, index: true },
  sessionId: { type: String, default: '', maxlength: 80 },

  leadType: {
    type: String,
    required: true,
    enum: ['trial', 'contact', 'student', 'teacher', 'draft', 'subscribed'],
    index: true,
  },
  leadId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

  matchedBy: {
    type: String,
    required: true,
    enum: ['payload', 'auth_user', 'phone', 'email', 'ip'],
  },
  /** 1.0 = the visitor itself submitted this lead; lower values are inferences. */
  confidence: { type: Number, min: 0, max: 1, default: 0 },

  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 400, index: true },
}, { versionKey: false });

// Idempotency: re-submitting the same form must never create a second link.
IdentityLinkSchema.index({ leadType: 1, leadId: 1 }, { unique: true });
IdentityLinkSchema.index({ visitorId: 1, createdAt: -1 });

module.exports = mongoose.model('IdentityLink', IdentityLinkSchema);
