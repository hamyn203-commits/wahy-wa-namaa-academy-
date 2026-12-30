const mongoose = require('mongoose');

const PORTFOLIO_TYPES = Object.freeze([
  'video_recitation',
  'audio_recitation',
  'lesson_clip',
  'credential_post',
  'article_post',
  'photo_post',
]);

const TeacherPortfolioItemSchema = new mongoose.Schema({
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
  type: {
    type: String,
    enum: PORTFOLIO_TYPES,
    required: true,
    index: true,
  },
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 140,
  },
  description: {
    type: String,
    default: '',
    trim: true,
    maxlength: 4000,
  },
  collectionName: {
    type: String,
    default: '',
    trim: true,
    maxlength: 80,
  },
  surah: {
    type: String,
    default: '',
    trim: true,
    maxlength: 80,
  },
  riwayah: {
    type: String,
    default: '',
    trim: true,
    maxlength: 80,
  },
  tags: {
    type: [{ type: String, trim: true, maxlength: 40 }],
    default: [],
    validate: {
      validator: (arr) => !arr || arr.length <= 5,
      message: 'Up to 5 tags allowed',
    },
  },
  mediaUrl: {
    type: String,
    default: '',
    trim: true,
  },
  originalAudioUrl: {
    type: String,
    default: '',
    trim: true,
  },
  mediaKind: {
    type: String,
    enum: ['none', 'video', 'audio', 'image'],
    default: 'none',
  },
  mediaMime: {
    type: String,
    default: '',
    trim: true,
    maxlength: 80,
  },
  mediaSize: {
    type: Number,
    default: 0,
    min: 0,
  },
  durationSeconds: {
    type: Number,
    default: 0,
    min: 0,
    max: 3600,
  },
  thumbnailUrl: {
    type: String,
    default: '',
    trim: true,
  },
  galleryImages: {
    type: [{
      url: { type: String, required: true, trim: true },
      mime: { type: String, default: 'image/jpeg', trim: true, maxlength: 80 },
      size: { type: Number, default: 0, min: 0 },
      caption: { type: String, default: '', trim: true, maxlength: 180 },
    }],
    default: [],
    validate: {
      validator: (arr) => !arr || arr.length <= 4,
      message: 'Up to 4 gallery images allowed per post',
    },
  },
  isMotionGraphicOrScreen: {
    type: Boolean,
    default: false,
  },
  isEducationalVisualOnly: {
    type: Boolean,
    default: false,
  },
  isPinned: {
    type: Boolean,
    default: false,
    index: true,
  },
  // Strict academy governance: every video, audio, or portfolio work MUST
  // pass Admin approval before becoming visible or publicly streamable.
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'pending',
    index: true,
  },
  moderationNote: {
    type: String,
    default: '',
    trim: true,
    maxlength: 500,
  },
  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  reviewedAt: {
    type: Date,
    default: null,
  },
  playsCount: {
    type: Number,
    default: 0,
    min: 0,
  },
  likesCount: {
    type: Number,
    default: 0,
    min: 0,
  },
  publishedAt: {
    type: Date,
    default: null,
    index: true,
  },
}, { timestamps: true });

TeacherPortfolioItemSchema.index({ teacher: 1, status: 1, isPinned: -1, publishedAt: -1, createdAt: -1 });
TeacherPortfolioItemSchema.index({ status: 1, createdAt: 1 });
TeacherPortfolioItemSchema.index({ teacher: 1, type: 1, status: 1 });

TeacherPortfolioItemSchema.statics.PORTFOLIO_TYPES = PORTFOLIO_TYPES;

module.exports = mongoose.model('TeacherPortfolioItem', TeacherPortfolioItemSchema);
