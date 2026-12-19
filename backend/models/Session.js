const mongoose = require('mongoose');

const SessionSchema = new mongoose.Schema({
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  circle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCircle'
  },
  teacher: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Teacher',
    required: true
  },
  type: {
    type: String,
    enum: ['trial', 'regular', 'assessment', 'group_circle'],
    default: 'regular'
  },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'rejected', 'completed', 'cancelled', 'no-show'],
    default: 'pending'
  },
  scheduledAt: {
    type: Date,
    required: true
  },
  duration: {
    type: Number,
    default: 60
  },
  timezone: {
    type: String,
    default: 'Africa/Cairo'
  },
  agreedHourlyRate: {
    type: Number,
    min: 0,
  },
  scheduledSlotKey: {
    type: String,
    trim: true,
    maxlength: 160,
  },
  meetingLink: String,
  recordingUrl: String,
  meetingProvider: { type: String, enum: ['jitsi', 'google_meet', 'zoom', 'livekit'], default: 'livekit' },
  notes: String,
  studentFeedback: {
    rating: { type: Number, min: 1, max: 5 },
    comment: String,
    wouldContinue: Boolean
  },
  studentFeedbacks: [{
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, min: 1, max: 5 },
    comment: String,
    wouldContinue: Boolean,
    submittedAt: { type: Date, default: Date.now }
  }],
  teacherEvaluation: {
    attendance: { type: Number, min: 1, max: 5 },
    memorization: { type: Number, min: 1, max: 5 },
    tajweed: { type: Number, min: 1, max: 5 },
    behavior: { type: Number, min: 1, max: 5 },
    commitment: { type: Number, min: 1, max: 5 },
    surahRecited: { type: String, maxlength: 300 },
    fromAyah: { type: Number, min: 1 },
    toAyah: { type: Number, min: 1 },
    nextHomework: { type: String, maxlength: 1500 },
    overallNotes: { type: String, maxlength: 3000 },
    recommendedLevel: { type: String, enum: ['beginner', 'intermediate', 'advanced', 'ijazah'] },
    recommendedTrack: { type: String, enum: ['memorization', 'tajweed_ijazah', 'kids_foundation'] },
    assignedHomework: [{
      type: { type: String, enum: ['memorization', 'review-recent', 'review-far', 'review', 'audio', 'test'] },
      description: String,
      dueDate: Date,
      status: { type: String, enum: ['pending', 'submitted', 'done'], default: 'pending' },
    }]
  },
  earnings: {
    amount: { type: Number, default: 0 },
    status: { type: String, enum: ['pending', 'paid', 'cancelled'], default: 'pending' }
  },
  cancellationReason: String,
  rescheduledFrom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session'
  },
  seriesId: {
    type: mongoose.Schema.Types.ObjectId,
    index: true,
  },
  seriesIndex: {
    type: Number,
    min: 1,
  },
  seriesTotal: {
    type: Number,
    min: 1,
  },
  attendance: [{
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['attended', 'absent', 'excused', 'pending', 'confirmed'], default: 'pending' },
    excuseReason: String,
    excusedAt: Date,
    eligibleForCompensation: { type: Boolean, default: false }
  }],
  studentReports: [{
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    memorizationScore: { type: Number, min: 0, max: 10 },
    tajweedScore: { type: Number, min: 0, max: 10 },
    surahRecited: String,
    fromAyah: Number,
    toAyah: Number,
    nextHomework: String,
    notes: String,
    reportVersion: { type: String, default: '' },
    sentToWhatsApp: { type: Boolean, default: false },
    sentAt: Date
  }],
  reminders: {
    dayBeforeSent: { type: Boolean, default: false },
    dayBeforeSentAt: Date,
    dayBeforeRecipients: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    halfHourSent: { type: Boolean, default: false },
    halfHourSentAt: Date,
    halfHourRecipients: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }]
  }
}, { timestamps: true });

SessionSchema.index({ student: 1, scheduledAt: -1 });
SessionSchema.index({ teacher: 1, scheduledAt: -1 });
SessionSchema.index({ circle: 1, scheduledAt: -1 });
SessionSchema.index({ status: 1, scheduledAt: 1 });
SessionSchema.index({ type: 1 });
SessionSchema.index({ teacher: 1, status: 1, scheduledAt: 1 });
SessionSchema.index({ student: 1, status: 1, scheduledAt: 1 });
SessionSchema.index({ 'attendance.student': 1, scheduledAt: -1 });
SessionSchema.index(
  { student: 1, teacher: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: {
      type: 'trial',
      status: { $in: ['pending', 'accepted'] },
    },
  }
);
SessionSchema.index(
  { teacher: 1, scheduledAt: 1 },
  {
    unique: true,
    partialFilterExpression: {
      type: { $in: ['trial', 'regular'] },
      status: { $in: ['pending', 'accepted'] },
    },
  }
);
SessionSchema.index(
  { student: 1, teacher: 1, type: 1 },
  {
    name: 'student_teacher_regular_active_unique',
    unique: true,
    partialFilterExpression: {
      type: 'regular',
      status: { $in: ['pending', 'accepted'] },
      // Partial-index filters support $exists: true but not $exists: false.
      // Equality to null matches both null and missing values, so it covers
      // one-off regular sessions while ObjectId series occurrences stay out.
      seriesId: null,
    },
  }
);
SessionSchema.index(
  { circle: 1, scheduledSlotKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      type: 'group_circle',
      scheduledSlotKey: { $type: 'string' },
      status: { $in: ['pending', 'accepted', 'completed'] },
    },
  }
);

const Session = mongoose.model('Session', SessionSchema);

let regularActiveIndexPromise = null;

/**
 * Databases created before the partial-filter fix may still have a legacy
 * `student_teacher_regular_active_unique` index whose filter omits seriesId
 * (it applied to every regular session, including series occurrences). The
 * invalid $exists:false revision never built a new index, so that legacy index
 * can survive. Creating the corrected spec under the same name raises
 * IndexOptionsConflict, so drop/recreate once before the first business API
 * request and before the stage-2 proof calls Session.init().
 *
 * Existing duplicate one-off regular sessions (possible only if the legacy
 * index was absent) cannot be auto-resolved safely; the failure is logged and
 * the API keeps running without the DB-level guard until operations clean it.
 */
async function ensureRegularSessionUniqueIndex() {
  if (mongoose.connection.readyState !== 1 || !Session.collection) return false;
  if (!regularActiveIndexPromise) {
    regularActiveIndexPromise = (async () => {
      const name = 'student_teacher_regular_active_unique';
      const partialFilterExpression = {
        type: 'regular',
        status: { $in: ['pending', 'accepted'] },
        seriesId: null,
      };
      let indexes = [];
      try {
        indexes = await Session.collection.indexes();
      } catch (error) {
        if (error?.code !== 26) throw error;
      }
      const existing = indexes.find((index) => index.name === name);
      const matchesDesired =
        existing?.unique === true
        && existing?.key?.student === 1
        && existing?.key?.teacher === 1
        && existing?.key?.type === 1
        && existing?.partialFilterExpression?.type === 'regular'
        && existing?.partialFilterExpression?.seriesId === null;
      if (matchesDesired) return true;
      if (existing) {
        await Session.collection.dropIndex(name);
      }
      await Session.collection.createIndex(
        { student: 1, teacher: 1, type: 1 },
        { name, unique: true, partialFilterExpression, background: true }
      );
      return true;
    })().catch((error) => {
      console.warn('[session-index] regular-session unique index could not be rebuilt:', error?.message || error);
      return false;
    });
  }
  return regularActiveIndexPromise;
}

Session.ensureRegularSessionUniqueIndex = ensureRegularSessionUniqueIndex;

module.exports = Session;
