'use strict';

const mongoose = require('mongoose');

const ConversationMemberSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    index: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  role: {
    type: String,
    enum: ['teacher', 'student', 'guardian_observer', 'guardian_participant', 'admin'],
    required: true,
  },
  canSend: {
    type: Boolean,
    default: true,
  },
  /**
   * True for memberships created automatically so an administrator can oversee a
   * conversation they are not a real participant of. Supervision memberships are
   * read-only by contract and are always paired with an AdminAuditLog entry.
   */
  supervisionOnly: {
    type: Boolean,
    default: false,
  },
  lastDeliveredSeq: {
    type: Number,
    default: 0,
    min: 0,
  },
  lastReadSeq: {
    type: Number,
    default: 0,
    min: 0,
  },
  lastReadAt: {
    type: Date,
    default: null,
  },
  isPinned: {
    type: Boolean,
    default: false,
  },
  isArchived: {
    type: Boolean,
    default: false,
  },
  mutedUntil: {
    type: Date,
    default: null,
  },
  autoTranslate: {
    type: Boolean,
    default: false,
  },
  draftText: {
    type: String,
    default: '',
    maxlength: 2000,
  },
}, { timestamps: true });

ConversationMemberSchema.index({ conversation: 1, user: 1 }, { unique: true });
ConversationMemberSchema.index({ user: 1, isArchived: 1, isPinned: -1, updatedAt: -1 });

module.exports = mongoose.models.ConversationMember || mongoose.model('ConversationMember', ConversationMemberSchema);
