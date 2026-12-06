'use strict';

const mongoose = require('mongoose');

const PinnedMessageEntrySchema = new mongoose.Schema({
  message: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage', required: true },
  seq: { type: Number, default: 0 },
  kind: { type: String, default: 'text' },
  textSnippet: { type: String, default: '', trim: true, maxlength: 240 },
  pinnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  pinnedAt: { type: Date, default: Date.now },
}, { _id: false });

const LastMessagePreviewSchema = new mongoose.Schema({
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage', default: null },
  seq: { type: Number, default: 0 },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  senderRole: { type: String, default: '' },
  senderName: { type: String, default: '', maxlength: 120 },
  recipientScope: { type: String, enum: ['everyone', 'teacher_only'], default: 'everyone' },
  kind: { type: String, default: 'text' },
  text: { type: String, default: '', maxlength: 240 },
  createdAt: { type: Date, default: null },
}, { _id: false });

const ConversationSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ['direct', 'group_circle', 'guardian_teacher', 'teacher_channel'],
    required: true,
    index: true,
  },
  pairKey: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    maxlength: 180,
  },
  teacher: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Teacher',
    required: true,
    index: true,
  },
  teacherUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true,
  },
  guardian: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true,
  },
  circle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCircle',
    default: null,
    index: true,
  },
  title: {
    ar: { type: String, default: '', trim: true, maxlength: 140 },
    en: { type: String, default: '', trim: true, maxlength: 140 },
  },
  chatPolicy: {
    type: String,
    enum: ['everyone', 'teacher_only', 'locked'],
    default: 'everyone',
  },
  lastSeq: {
    type: Number,
    default: 0,
    min: 0,
  },
  lastMessageAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
  lastMessagePreview: {
    type: LastMessagePreviewSchema,
    default: () => ({}),
  },
  pinnedMessages: {
    type: [PinnedMessageEntrySchema],
    default: [],
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true,
  },
}, { timestamps: true });

ConversationSchema.index({ teacherUser: 1, lastMessageAt: -1 });
ConversationSchema.index({ student: 1, lastMessageAt: -1 });

module.exports = mongoose.models.Conversation || mongoose.model('Conversation', ConversationSchema);
