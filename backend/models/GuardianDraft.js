'use strict';

const mongoose = require('mongoose');

/**
 * Light-weight draft capture for the guardian-facing forms (`/free-trial`, `/start`).
 *
 * Purpose: a hot parent types their WhatsApp number and stops before submitting.
 * Today that lead is lost. We keep ONLY the adult contact so the admin can follow up.
 * No child age, no free-text medical/behaviour notes: those are never read here.
 * The first-step name is the only child field kept (the public form already
 * collects it) so an abandoned step-1 can be followed up by the admin.
 *
 * TTL 30 days (approved) — short-lived by design, it is an operational queue, not a CRM.
 */
const GuardianDraftSchema = new mongoose.Schema({
  visitorId: { type: String, required: true, trim: true, maxlength: 80, index: true },
  sessionId: { type: String, default: '', maxlength: 80 },

  phone: { type: String, default: '', maxlength: 40 },
  whatsapp: { type: String, default: '', maxlength: 40 },
  email: { type: String, default: '', maxlength: 160 },
  countryCode: { type: String, default: '', maxlength: 8 },

  studentName: { type: String, default: '', maxlength: 100 },
  section: { type: String, enum: ['', 'men_children', 'ladies'], default: '' },
  path: { type: String, default: '', maxlength: 60 },
  utm: {
    source: { type: String, default: '', maxlength: 120 },
    medium: { type: String, default: '', maxlength: 120 },
    campaign: { type: String, default: '', maxlength: 120 },
    content: { type: String, default: '', maxlength: 120 },
  },

  locale: { type: String, default: 'ar', maxlength: 12 },
  form: { type: String, enum: ['free-trial', 'start'], default: 'free-trial', index: true },

  /** Coarse progress only — never field values. */
  step: { type: Number, default: 1, min: 1, max: 10 },
  hasChildAge: { type: Boolean, default: false },
  hasName: { type: Boolean, default: false },

  status: { type: String, enum: ['typing', 'submitted', 'converted', 'abandoned'], default: 'typing', index: true },
  convertedLeadId: { type: mongoose.Schema.Types.ObjectId, default: null },

  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 30 },
}, { versionKey: false });

// One live draft per visitor per form: repeated typing must not create rows.
GuardianDraftSchema.index({ visitorId: 1, form: 1 }, { unique: true });
GuardianDraftSchema.index({ status: 1, updatedAt: -1 });

module.exports = mongoose.model('GuardianDraft', GuardianDraftSchema);
