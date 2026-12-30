const mongoose = require('mongoose');

const TeacherSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  slug: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 80,
    unique: true,
    sparse: true,
  },
  personalInfo: {
    fullName: { type: String, required: true, trim: true },
    age: { type: Number, required: true, min: 18, max: 80 },
    gender: { type: String, required: true, enum: ['male', 'female'] },
    country: { type: String, required: true },
    city: { type: String, required: true },
    address: { type: String },
    phone: { type: String, required: true },
    whatsapp: { type: String },
    telegram: { type: String }
  },
  academicInfo: {
    university: { type: String, required: true },
    faculty: { type: String, required: true },
    graduationYear: { type: Number, required: true },
    specialization: { type: String, required: true },
    qualification: { type: String, required: true }
  },
  quranInfo: {
    numberOfIjazat: { type: Number, default: 0 },
    ijazaType: { type: String },
    sheikhName: { type: String },
    sanad: { type: String },
    memorizedParts: { type: Number, min: 0, max: 30, default: 30 },
    teachingExperience: { type: Number, default: 0 },
    specializations: [{
      type: String,
      enum: ['children', 'adults', 'women', 'non-arabic', 'tajweed', 'ijaza', 'arabic-language']
    }]
  },
  careerProfile: {
    headline: { type: String, trim: true, maxlength: 160, default: '' },
    teachingPhilosophy: { type: String, trim: true, maxlength: 600, default: '' },
    experiences: {
      type: [{
        role: { type: String, required: true, trim: true, maxlength: 120 },
        institution: { type: String, required: true, trim: true, maxlength: 140 },
        startYear: { type: Number, min: 1960, max: 2035 },
        endYear: { type: Number, min: 1960, max: 2035, default: null },
        current: { type: Boolean, default: false },
        highlights: { type: String, trim: true, maxlength: 300, default: '' },
      }],
      default: [],
    },
    ijazahVault: {
      type: [{
        riwayah: { type: String, required: true, trim: true, maxlength: 140 },
        sheikhName: { type: String, required: true, trim: true, maxlength: 140 },
        year: { type: Number, min: 1960, max: 2035, default: null },
        sanadSummary: { type: String, trim: true, maxlength: 400, default: '' },
        certificateUrl: { type: String, trim: true, maxlength: 600, default: '' },
        verifiedByAdmin: { type: Boolean, default: false },
      }],
      default: [],
    },
    educationAwards: {
      type: [{
        kind: { type: String, enum: ['degree', 'course', 'award', 'competition'], default: 'degree' },
        title: { type: String, required: true, trim: true, maxlength: 140 },
        issuer: { type: String, trim: true, maxlength: 140, default: '' },
        year: { type: Number, min: 1960, max: 2035, default: null },
      }],
      default: [],
    },
  },
  documents: {
    // idCard is kept for backwards compatibility with legacy teacher records.
    idCard: { type: String, default: 'not-provided' },
    idCardFront: { type: String, default: 'not-provided' },
    idCardBack: { type: String, default: 'not-provided' },
    graduationCertificateAvailable: { type: Boolean, default: false },
    graduationCertificate: { type: String, default: 'not-provided' },
    tajweedCertificatesAvailable: { type: Boolean, default: false },
    tajweedCertificates: [String],
    ijazatAvailable: { type: Boolean, default: false },
    ijazat: [String]
  },
  media: {
    profilePhoto: { type: String, required: true },
    introductionVideo: { type: String, default: '' },
    recitationVideo: { type: String, required: true },
    teachingMethodVideo: { type: String, default: '' },
    additionalVideos: [String],
    audioRecordings: [String]
  },
  status: {
    type: String,
    enum: ['pending', 'under-review', 'approved', 'rejected', 'suspended'],
    default: 'pending'
  },
  reviewNotes: [{
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    note: String,
    date: { type: Date, default: Date.now }
  }],
  reviewChecklist: [{
    key: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['pending', 'approved', 'changes-requested', 'not-applicable'],
      default: 'pending',
    },
    note: { type: String, default: '', trim: true, maxlength: 1000 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: Date,
  }],
  reviewStartedAt: Date,
  reviewCompletedAt: Date,
  rating: {
    average: { type: Number, default: 0, min: 0, max: 5 },
    count: { type: Number, default: 0 }
  },
  stats: {
    totalStudents: { type: Number, default: 0 },
    totalSessions: { type: Number, default: 0 },
    totalHours: { type: Number, default: 0 },
    completionRate: { type: Number, default: 0 }
  },
  portfolioStats: {
    viewsCount: { type: Number, default: 0, min: 0 },
    totalPlays: { type: Number, default: 0, min: 0 },
    totalLikes: { type: Number, default: 0, min: 0 },
    referralTrialsCount: { type: Number, default: 0, min: 0 },
  },
  earnings: {
    totalEarned: { type: Number, default: 0 },
    pendingEarnings: { type: Number, default: 0 },
    withdrawnEarnings: { type: Number, default: 0 },
    ledgerMigratedAt: { type: Date, default: null }
  },
  hourlyRate: { type: Number, default: 50 },
  availabilityTimezone: { type: String, default: 'Africa/Cairo', trim: true },
  availability: [{
    day: { type: String, enum: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] },
    slots: [{
      startTime: String,
      endTime: String,
      isBooked: { type: Boolean, default: false }
    }]
  }],
  availabilityRules: {
    bufferMinutes: { type: Number, default: 0, min: 0, max: 60 },
    minNoticeHours: { type: Number, default: 0, min: 0, max: 72 },
    maxDailySessions: { type: Number, default: 0, min: 0, max: 20 },
    autoAcceptReturning: { type: Boolean, default: false },
    vacationMode: {
      enabled: { type: Boolean, default: false },
      from: { type: String, default: '', trim: true, maxlength: 10 },
      to: { type: String, default: '', trim: true, maxlength: 10 },
      reason: { type: String, default: '', trim: true, maxlength: 200 },
    },
  },
  availabilityOverrides: [{
    date: { type: String, required: true, trim: true, maxlength: 10 }, // YYYY-MM-DD in teacher's timezone
    unavailable: { type: Boolean, default: true },
    note: { type: String, default: '', trim: true, maxlength: 160 },
    slots: [{
      startTime: String,
      endTime: String,
    }],
  }],
  languages: [{
    type: String,
    enum: ['arabic', 'english', 'french', 'german', 'turkish', 'urdu', 'indonesian', 'malay', 'kurdish']
  }],
  feedbackSnippets: {
    type: [{
      title: { type: String, required: true, trim: true, maxlength: 80 },
      category: {
        type: String,
        enum: ['tajweed', 'memorization', 'encouragement', 'revision', 'general'],
        default: 'tajweed',
      },
      text: { type: String, required: true, trim: true, maxlength: 600 },
      createdAt: { type: Date, default: Date.now },
    }],
    select: false,
  },
  isVerified: { type: Boolean, default: false },
  isFeatured: { type: Boolean, default: false },
  isPublic: { type: Boolean, default: true },
  credentialsDispatch: {
    lastSentAt: { type: Date, default: null },
    lastSentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    lastChannels: { type: [String], default: [] },
    lastDeliveryStatus: { type: String, trim: true, maxlength: 80, default: '' },
    sendCount: { type: Number, default: 0, min: 0 },
  },
  onboardingTraining: {
    status: {
      type: String,
      enum: ['not_started', 'attended', 'ready', 'needs_followup'],
      default: 'not_started',
    },
    completedAt: { type: Date, default: null },
    attendedCount: { type: Number, default: 0, min: 0 },
    lastRoomId: { type: String, trim: true, maxlength: 120, default: '' },
    lastRoomTitle: { type: String, trim: true, maxlength: 160, default: '' },
    evaluatorNote: { type: String, trim: true, maxlength: 400, default: '' },
    evaluatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    evaluatedAt: { type: Date, default: null },
  },
  ledgerLockVersion: { type: Number, default: 0, select: false },
  storageOwner: { type: String, trim: true, select: false },
  assetsPurgedAt: { type: Date }
}, { timestamps: true });

TeacherSchema.index({ status: 1 });
TeacherSchema.index({ 'personalInfo.country': 1 });
TeacherSchema.index({ 'quranInfo.specializations': 1 });
TeacherSchema.index({ 'rating.average': -1 });
TeacherSchema.index({ status: 1, isVerified: 1, isPublic: 1 });
TeacherSchema.index({ status: 1, isVerified: 1, 'rating.average': -1 });
TeacherSchema.index({ status: 1, isVerified: 1, 'media.profilePhoto': 1 });
TeacherSchema.index({ status: 1, createdAt: -1 });
TeacherSchema.index({ status: 1, 'personalInfo.gender': 1 });

module.exports = mongoose.model('Teacher', TeacherSchema);