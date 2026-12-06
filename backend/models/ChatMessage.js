'use strict';

const mongoose = require('mongoose');

const TimestampNoteSchema = new mongoose.Schema({
  second: { type: Number, required: true, min: 0, max: 600 },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  authorName: { type: String, default: '', trim: true, maxlength: 120 },
  text: { type: String, required: true, trim: true, maxlength: 400 },
  createdAt: { type: Date, default: Date.now },
});

const ReactionSchema = new mongoose.Schema({
  emoji: { type: String, required: true, trim: true, maxlength: 16 },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: { type: String, default: '', trim: true, maxlength: 120 },
  createdAt: { type: Date, default: Date.now },
}, { _id: false });

const ReplySnapshotSchema = new mongoose.Schema({
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChatMessage', required: true },
  seq: { type: Number, default: 0 },
  senderName: { type: String, default: '', maxlength: 120 },
  kind: { type: String, default: 'text' },
  textSnippet: { type: String, default: '', maxlength: 220 },
}, { _id: false });

const AyahCardSchema = new mongoose.Schema({
  surahNumber: { type: Number, min: 1, max: 114, required: true },
  surahNameAr: { type: String, default: '', maxlength: 80 },
  surahNameEn: { type: String, default: '', maxlength: 80 },
  fromAyah: { type: Number, min: 1, max: 286, required: true },
  toAyah: { type: Number, min: 1, max: 286, required: true },
  uthmaniText: { type: String, default: '', maxlength: 2500 },
  page: { type: Number, min: 1, max: 604, default: 1 },
  note: { type: String, default: '', maxlength: 500 },
}, { _id: false });

const ActivityCardSchema = new mongoose.Schema({
  cardType: { type: String, enum: ['session_summary', 'homework_card'], required: true },
  sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Session', default: null },
  taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'TeacherTask', default: null },
  title: { type: String, default: '', maxlength: 220 },
  surahRecited: { type: String, default: '', maxlength: 120 },
  fromAyah: { type: Number, default: null },
  toAyah: { type: Number, default: null },
  memorizationScore: { type: Number, default: null },
  tajweedScore: { type: Number, default: null },
  nextHomework: { type: String, default: '', maxlength: 500 },
  dueDate: { type: Date, default: null },
  notes: { type: String, default: '', maxlength: 800 },
}, { _id: false });

const ChatMessageSchema = new mongoose.Schema({
  conversation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Conversation',
    required: true,
    index: true,
  },
  seq: {
    type: Number,
    required: true,
    min: 1,
  },
  clientId: {
    type: String,
    required: true,
    trim: true,
    maxlength: 80,
  },
  sender: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  senderRole: {
    type: String,
    enum: ['teacher', 'student', 'guardian', 'admin', 'system'],
    required: true,
  },
  senderName: {
    type: String,
    default: '',
    trim: true,
    maxlength: 120,
  },
  recipientScope: {
    type: String,
    enum: ['everyone', 'teacher_only'],
    default: 'everyone',
  },
  kind: {
    type: String,
    enum: ['text', 'voice', 'image', 'video', 'pdf', 'ayah_card', 'homework_card', 'session_summary'],
    default: 'text',
  },
  text: {
    type: String,
    default: '',
    trim: true,
    maxlength: 4000,
  },
  lang: {
    type: String,
    default: 'ar',
    maxlength: 12,
  },
  translations: {
    type: Map,
    of: String,
    default: {},
  },
  replyTo: {
    type: ReplySnapshotSchema,
    default: undefined,
  },
  audio: {
    reference: { type: String, default: '', select: false },
    contentType: { type: String, default: '' },
    size: { type: Number, default: 0, min: 0 },
    durationSeconds: { type: Number, default: 0, min: 0, max: 300 },
    waveform: { type: [Number], default: [] },
    listenedBy: {
      type: [{
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        at: { type: Date, default: Date.now },
      }],
      default: [],
    },
    timestampNotes: {
      type: [TimestampNoteSchema],
      default: [],
    },
  },
  attachment: {
    reference: { type: String, default: '', select: false },
    contentType: { type: String, default: '' },
    name: { type: String, default: '', maxlength: 180 },
    size: { type: Number, default: 0, min: 0 },
  },
  ayahCard: {
    type: AyahCardSchema,
    default: undefined,
  },
  activityCard: {
    type: ActivityCardSchema,
    default: undefined,
  },
  sessionRef: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session',
    default: null,
  },
  reactions: {
    type: [ReactionSchema],
    default: [],
  },
  starredBy: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    default: [],
    index: true,
  },
  editedAt: {
    type: Date,
    default: null,
  },
  editHistory: {
    type: [{
      text: { type: String, default: '' },
      editedAt: { type: Date, default: Date.now },
    }],
    default: [],
    select: false,
  },
  deletedForEveryoneAt: {
    type: Date,
    default: null,
  },
  deletedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  originalTextAudit: {
    type: String,
    default: '',
    select: false,
  },
  legacySessionMessageId: {
    type: mongoose.Schema.Types.ObjectId,
    unique: true,
    sparse: true,
  },
}, { timestamps: true });

ChatMessageSchema.index({ conversation: 1, seq: -1 }, { unique: true });
ChatMessageSchema.index({ sender: 1, clientId: 1 }, { unique: true });
ChatMessageSchema.index({ conversation: 1, createdAt: -1 });

module.exports = mongoose.models.ChatMessage || mongoose.model('ChatMessage', ChatMessageSchema);
