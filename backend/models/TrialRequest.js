const mongoose = require('mongoose');

const TrialRequestSchema = new mongoose.Schema({
  studentName: {
    type: String,
    required: [true, 'Student name is required'],
    trim: true
  },
  guardianName: {
    type: String,
    trim: true
  },
  phone: {
    type: String,
    trim: true
  },
  whatsappPhone: {
    type: String,
    required: [true, 'WhatsApp number is required for notifications'],
    trim: true
  },
  email: {
    type: String,
    lowercase: true,
    trim: true
  },
  country: {
    type: String,
    default: 'مصر'
  },
  city: {
    type: String,
    default: 'القاهرة'
  },
  age: {
    type: Number,
    min: 4,
    max: 100
  },
  gender: {
    type: String,
    enum: ['male', 'female'],
    required: true
  },
  preferredTrack: {
    type: String,
    enum: ['memorization', 'tajweed_ijazah', 'kids_foundation'],
    default: 'memorization'
  },
  preferredTeacherGender: {
    type: String,
    enum: ['male', 'female', 'any'],
    default: 'any'
  },
  guardianMaleTeacherConsent: {
    type: Boolean,
    default: false
  },
  preferredDate: {
    type: Date
  },
  preferredTimeSlot: {
    type: String,
    default: 'evening'
  },
  preferredTimeExact: {
    type: String,
    trim: true,
    maxlength: 20,
    default: ''
  },
  preferredTimezone: {
    type: String,
    trim: true,
    maxlength: 64,
    default: 'Africa/Cairo'
  },
  bookingStage: {
    type: String,
    enum: ['contact_captured', 'completed'],
    default: 'completed'
  },
  requestedSlotIso: {
    type: Date
  },
  scheduleMode: {
    type: String,
    enum: ['academy_match', 'teacher_slot', 'negotiate_with_teacher'],
    default: 'academy_match'
  },
  negotiationMessages: [{
    sender: {
      type: String,
      enum: ['visitor', 'teacher', 'admin'],
      required: true
    },
    senderName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: ''
    },
    text: {
      type: String,
      trim: true,
      maxlength: 600,
      required: true
    },
    proposedDay: {
      type: String,
      trim: true,
      maxlength: 20,
      default: ''
    },
    proposedTime: {
      type: String,
      trim: true,
      maxlength: 20,
      default: ''
    },
    proposedSlotIso: {
      type: Date
    },
    actionKind: {
      type: String,
      enum: ['message', 'slot_proposal', 'slot_accepted', 'escalated_alternate_teacher'],
      default: 'message'
    },
    proposalStatus: {
      type: String,
      enum: ['', 'pending', 'accepted', 'declined', 'superseded'],
      default: ''
    },
    createdAt: {
      type: Date,
      default: Date.now
    }
  }],
  lastNegotiationAt: {
    type: Date
  },
  lastNegotiationSender: {
    type: String,
    enum: ['', 'visitor', 'teacher', 'admin'],
    default: ''
  },
  negotiationEscalatedAt: {
    type: Date
  },
  negotiationEscalationReason: {
    type: String,
    trim: true,
    maxlength: 300,
    default: ''
  },
  additionalLearners: [{
    name: { type: String, trim: true, maxlength: 120, default: '' },
    relation: {
      type: String,
      enum: ['child', 'self_male', 'self_female', 'parent_gift'],
      default: 'child'
    },
    age: { type: Number, min: 4, max: 100 },
    gender: { type: String, enum: ['male', 'female'], required: true },
    learningGoal: {
      type: String,
      enum: ['assessment', 'memorization', 'tajweed', 'ijaza', 'foundation', 'tajweed_ijazah'],
      default: 'assessment'
    },
    preferredTeacherGender: {
      type: String,
      enum: ['male', 'female', 'any'],
      default: 'any'
    },
    guardianMaleTeacherConsent: { type: Boolean, default: false }
  }],
  familyStudyMode: {
    type: String,
    enum: ['', 'separate', 'shared_siblings'],
    default: ''
  },
  familyGroupId: {
    type: String,
    trim: true,
    maxlength: 40,
    default: ''
  },
  familySplitDone: {
    type: Boolean,
    default: false
  },
  scheduledSession: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session'
  },
  assignedTeacher: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Teacher'
  },
  status: {
    type: String,
    enum: ['pending', 'scheduled', 'completed', 'no_show', 'cancelled'],
    default: 'pending'
  },
  assessment: {
    evaluatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Teacher'
    },
    level: {
      type: String,
      enum: ['beginner', 'intermediate', 'advanced', 'ijazah']
    },
    recommendedTrack: {
      type: String,
      enum: ['memorization', 'tajweed_ijazah', 'kids_foundation']
    },
    recommendedPlanKey: {
      type: String,
      enum: ['', 'focused', 'mini', 'private', 'private_intensive'],
      default: ''
    },
    recommendedSessionsPerMonth: {
      type: Number,
      enum: [4, 8, 12, 24],
      default: 8
    },
    strengths: {
      type: String,
      trim: true,
      maxlength: 400,
      default: ''
    },
    nextMilestone: {
      type: String,
      trim: true,
      maxlength: 300,
      default: ''
    },
    notes: String,
    assignedCircle: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'GroupCircle'
    },
    evaluatedAt: Date
  },
  // Linked platform account (set when the request is submitted while signed in,
  // or when the admin assigns the trial and a matching account is found).
  studentUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  submittedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  currentLevel: {
    type: String,
    trim: true,
    maxlength: 40,
    default: ''
  },
  preferredDay: {
    type: String,
    trim: true,
    maxlength: 20,
    default: ''
  },
  referenceNumber: {
    type: String,
    trim: true,
    maxlength: 40
  },
  notes: {
    type: String,
    default: ''
  },
  convertedAt: {
    type: Date
  },
  convertedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  paidConvertedAt: {
    type: Date
  },
  paidPaymentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Payment'
  },
  paidAmountMinor: {
    type: Number,
    min: 0
  },
  paidCurrency: {
    type: String,
    trim: true,
    uppercase: true,
    maxlength: 8,
    default: ''
  },
  closingFollowUpCount: {
    type: Number,
    default: 0,
    min: 0
  },
  lastClosingFollowUpAt: {
    type: Date
  },
  closingFollowUpNote: {
    type: String,
    trim: true,
    maxlength: 300,
    default: ''
  },
  closingStage: {
    type: String,
    enum: ['', 'new_completed', 'contacted', 'hesitant', 'negotiating', 'promised_to_pay', 'won', 'lost'],
    default: ''
  },
  hesitationReason: {
    type: String,
    enum: ['', 'price', 'schedule', 'parent_approval', 'change_teacher', 'busy_now', 'no_response', 'other'],
    default: ''
  },
  nextFollowUpAt: {
    type: Date,
    default: null
  },
  closingHistory: {
    type: [{
      at: { type: Date, default: Date.now },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      stage: { type: String, trim: true, maxlength: 32, default: '' },
      hesitationReason: { type: String, trim: true, maxlength: 32, default: '' },
      note: { type: String, trim: true, maxlength: 300, default: '' },
    }],
    default: []
  },
  reminders: {
    dayBeforeSent: { type: Boolean, default: false },
    dayBeforeSentAt: { type: Date },
    dayBeforeClaimUntil: { type: Date },
    halfHourSent: { type: Boolean, default: false },
    halfHourSentAt: { type: Date },
    halfHourClaimUntil: { type: Date },
    assessmentDeliveredAt: { type: Date },
    closingFollowUp24hSent: { type: Boolean, default: false },
    closingFollowUp24hSentAt: { type: Date },
    closingFollowUp24hClaimUntil: { type: Date }
  },
  beneficiaryRelation: {
    type: String,
    enum: ['', 'self_male', 'self_female', 'child', 'parent_gift'],
    default: ''
  },
  giftRecipientRelation: {
    type: String,
    enum: ['', 'father', 'mother', 'other'],
    default: ''
  },
  wantsGiftCard: {
    type: Boolean,
    default: false
  },
  enrollmentSection: {
    type: String,
    enum: ['men_children', 'ladies'],
    default: 'men_children'
  },
  interestedPlanId: {
    type: String,
    trim: true,
    maxlength: 40,
    default: ''
  },
  learningGoal: { type: String, enum: ['assessment', 'memorization', 'tajweed', 'ijaza', 'foundation', 'tajweed_ijazah'] },
  teacherPreference: { type: String, maxlength: 80 },
  referralSlug: { type: String, trim: true, lowercase: true, maxlength: 80, default: '' },
  referralTeacher: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null },
  referralCode: { type: String, trim: true, uppercase: true, maxlength: 24, default: '' },
  referredByUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  interestedSessionCount: { type: Number, enum: [4, 8, 12, 24] },
  interestedLearners: { type: Number, enum: [1, 2, 3] },
  interestedCountryCode: { type: String, maxlength: 2 },
  interestedSection: { type: String, enum: ['ladies', 'men_children'] },
  utmSource: { type: String, trim: true, maxlength: 80, default: '' },
  utmMedium: { type: String, trim: true, maxlength: 60, default: '' },
  utmCampaign: { type: String, trim: true, maxlength: 80, default: '' },
  utmContent: { type: String, trim: true, maxlength: 80, default: '' },
  fbclid: { type: String, trim: true, maxlength: 512, default: '' },
  ttclid: { type: String, trim: true, maxlength: 512, default: '' },
  gclid: { type: String, trim: true, maxlength: 512, default: '' },
  metaEventId: { type: String, trim: true, maxlength: 80, default: '' }
}, { timestamps: true });

TrialRequestSchema.index({ status: 1 });
TrialRequestSchema.index({ status: 1, paidConvertedAt: 1, 'assessment.evaluatedAt': 1 });
TrialRequestSchema.index({ status: 1, paidConvertedAt: 1, updatedAt: -1 });
TrialRequestSchema.index({ paidConvertedAt: 1, nextFollowUpAt: 1 });
TrialRequestSchema.index({ bookingStage: 1, createdAt: -1 });
TrialRequestSchema.index({ familyGroupId: 1 });
TrialRequestSchema.index({ whatsappPhone: 1 });
TrialRequestSchema.index({ assignedTeacher: 1 });
TrialRequestSchema.index({ studentUser: 1, createdAt: -1 });
TrialRequestSchema.index({ submittedBy: 1, createdAt: -1 });
TrialRequestSchema.index({ scheduledSession: 1 });

module.exports = mongoose.model('TrialRequest', TrialRequestSchema);
