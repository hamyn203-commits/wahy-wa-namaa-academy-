const crypto = require('crypto');
const mongoose = require('mongoose');

const CertificateSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: ['course', 'quran_juz', 'quran_khatmah'],
    default: 'course'
  },
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  course: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course',
    required() {
      return !this.kind || this.kind === 'course';
    }
  },
  enrollment: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Enrollment',
    required() {
      return !this.kind || this.kind === 'course';
    }
  },
  quranMilestone: {
    juzNumber: { type: Number, min: 0, max: 30 },
    titleAr: { type: String, maxlength: 200 },
    titleEn: { type: String, maxlength: 200 },
    surahRange: { type: String, maxlength: 200 },
    notes: { type: String, maxlength: 500 },
    teacherName: { type: String, maxlength: 140 },
  },
  certificateId: {
    type: String,
    required: true,
    unique: true
  },
  qrCode: {
    type: String,
    required: true
  },
  issuedAt: {
    type: Date,
    default: Date.now
  },
  expiresAt: {
    type: Date
  },
  status: {
    type: String,
    enum: ['active', 'expired', 'revoked'],
    default: 'active'
  },
  revokedAt: {
    type: Date
  },
  revocationReason: {
    type: String,
    maxlength: 500
  },
  metadata: {
    completionDate: Date,
    score: Number,
    instructor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Teacher'
    },
    duration: Number
  },
  template: {
    type: String,
    default: 'default'
  },
  language: {
    type: String,
    enum: ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'],
    default: 'ar'
  }
}, {
  timestamps: true
});

CertificateSchema.index(
  { student: 1, course: 1 },
  { unique: true, partialFilterExpression: { status: 'active', course: { $exists: true, $type: 'objectId' } } }
);
CertificateSchema.index(
  { student: 1, kind: 1, 'quranMilestone.juzNumber': 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: 'active',
      kind: { $in: ['quran_juz', 'quran_khatmah'] },
    },
  }
);
CertificateSchema.index({ status: 1 });

CertificateSchema.statics.generateCertificateId = function() {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `CERT-${timestamp}-${random}`;
};

CertificateSchema.statics.generateQRCode = async function(verificationUrl) {
  const QRCode = require('qrcode');
  try {
    const qrCodeDataUrl = await QRCode.toDataURL(verificationUrl, {
      errorCorrectionLevel: 'H',
      type: 'image/png',
      quality: 0.92,
      margin: 1,
      width: 300,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      }
    });
    return qrCodeDataUrl;
  } catch (error) {
    console.error('QR Code generation error:', error);
    throw error;
  }
};

CertificateSchema.methods.verify = function() {
  if (this.status !== 'active') {
    return { valid: false, reason: 'Certificate is not active' };
  }
  
  if (this.expiresAt && this.expiresAt < new Date()) {
    this.status = 'expired';
    if (typeof this.save === 'function') {
      Promise.resolve(this.save()).catch(() => {});
    }
    return { valid: false, reason: 'Certificate has expired' };
  }
  
  return { valid: true };
};

CertificateSchema.methods.revoke = function(reason) {
  this.status = 'revoked';
  this.revokedAt = new Date();
  this.revocationReason = reason;
  return this.save();
};

module.exports = mongoose.model('Certificate', CertificateSchema);
