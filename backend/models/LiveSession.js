const mongoose = require('mongoose');

const LiveSessionSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true, index: true },
  kind: {
    type: String,
    enum: ['booked', 'demo', 'teacher_training'],
    default: 'booked',
    index: true,
  },
  session: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Session',
    unique: true,
    sparse: true,
    index: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  subject: { type: String, default: 'general' },
  isLive: { type: Boolean, default: false },
  endedAt: { type: Date, default: null },
  endedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  participants: { type: Number, default: 0 },
  training: {
    practiceHostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    practiceHostName: { type: String, default: '', maxlength: 120 },
    inviteHash: { type: String, default: '', select: false },
    inviteExpiresAt: { type: Date, default: null },
    inviteRevokedAt: { type: Date, default: null },
    allowPendingTeachers: { type: Boolean, default: true },
    maxParticipants: { type: Number, default: 25, min: 2, max: 50 },
    scheduledStartAt: { type: Date, default: null },
    invitedTeachers: [{
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null },
      name: { type: String, default: '', maxlength: 120 },
      teacherStatus: { type: String, default: 'pending', maxlength: 40 },
      phone: { type: String, default: '', maxlength: 40 },
      hasPushToken: { type: Boolean, default: false },
      pushSent: { type: Boolean, default: false },
      invitedAt: { type: Date, default: Date.now },
      remindedAt: { type: Date, default: null },
      rsvpStatus: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' },
      rsvpAt: { type: Date, default: null },
    }],
    participants: [{
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null },
      name: { type: String, default: '', maxlength: 120 },
      teacherStatus: { type: String, default: 'pending', maxlength: 40 },
      joinedAt: { type: Date, default: Date.now },
      readinessStatus: { type: String, enum: ['pending', 'ready', 'needs_followup'], default: 'pending' },
      readinessNote: { type: String, default: '', maxlength: 400 },
    }],
  },
  classroomState: {
    type: mongoose.Schema.Types.Mixed,
    default: () => ({}),
  },
  classroomAuditLog: {
    type: [mongoose.Schema.Types.Mixed],
    default: () => [],
  },
  createdAt: { type: Date, default: Date.now }
}, { timestamps: true, minimize: false });

module.exports = mongoose.model('LiveSession', LiveSessionSchema);
