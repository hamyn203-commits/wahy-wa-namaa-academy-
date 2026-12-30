const mongoose = require('mongoose');

const TeacherProfileChangeRequestSchema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', required: true, index: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'pending',
    index: true,
  },
  proposed: {
    personalInfo: {
      fullName: String,
      country: String,
      city: String,
    },
    academicInfo: {
      university: String,
      faculty: String,
      qualification: String,
    },
    quranInfo: {
      teachingExperience: Number,
      numberOfIjazat: Number,
      ijazaType: String,
    },
    user: {
      bio: String,
    },
    media: {
      profilePhoto: String,
      introductionVideo: String,
      recitationVideo: String,
      teachingMethodVideo: String,
    },
    careerProfile: {
      headline: String,
      teachingPhilosophy: String,
      experiences: [{
        role: String,
        institution: String,
        startYear: Number,
        endYear: Number,
        current: Boolean,
        highlights: String,
      }],
      ijazahVault: [{
        riwayah: String,
        sheikhName: String,
        year: Number,
        sanadSummary: String,
        certificateUrl: String,
        verifiedByAdmin: Boolean,
      }],
      educationAwards: [{
        kind: { type: String, enum: ['degree', 'course', 'award', 'competition'] },
        title: String,
        issuer: String,
        year: Number,
      }],
    },
  },
  changedFields: [{ type: String, trim: true }],
  adminNote: { type: String, default: '', trim: true, maxlength: 1500 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
}, { timestamps: true });

TeacherProfileChangeRequestSchema.index({ teacher: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('TeacherProfileChangeRequest', TeacherProfileChangeRequestSchema);
