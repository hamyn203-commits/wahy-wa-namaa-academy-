'use strict';

const mongoose = require('mongoose');

const SessionReportDeliverySchema = new mongoose.Schema({
  _id: { type: String, required: true },
  session: { type: mongoose.Schema.Types.ObjectId, ref: 'Session', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  fingerprint: { type: String, required: true },
  status: {
    type: String,
    enum: ['sending', 'sent', 'unknown', 'failed'],
    default: 'sending',
    required: true,
  },
  claimToken: { type: String, default: '' },
  attempts: { type: Number, default: 1, min: 1 },
  provider: { type: String, default: '' },
  providerMessageId: { type: String, default: '' },
  lastError: { type: String, default: '' },
  lastAttemptAt: { type: Date, required: true },
  sentAt: Date,
}, { timestamps: true, versionKey: false });

SessionReportDeliverySchema.index({ status: 1, lastAttemptAt: -1 });
SessionReportDeliverySchema.index({ session: 1, student: 1, status: 1 });

module.exports = mongoose.models.SessionReportDelivery
  || mongoose.model('SessionReportDelivery', SessionReportDeliverySchema);
