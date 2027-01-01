const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { normalizePhone, isManagedChildEmail } = require('../utils/phone');

const UserSchema = new mongoose.Schema({
  name: { 
    type: String, 
    required: [true, 'Name is required'],
    trim: true,
    minlength: [2, 'Name must be at least 2 characters'],
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
  username: {
    type: String,
    unique: true,
    sparse: true,
    lowercase: true,
    trim: true,
    minlength: [3, 'Username must be at least 3 characters'],
    maxlength: [40, 'Username cannot exceed 40 characters'],
    match: [/^[a-z0-9._-]+$/, 'Username may contain only English letters, numbers, dots, underscores, and hyphens'],
  },
  mustChangePassword: {
    type: Boolean,
    default: false,
  },
  passwordChangeLockedByAdmin: {
    type: Boolean,
    default: false,
  },
  passwordChangedAt: {
    type: Date,
    default: null,
  },
  passwordChangedBy: {
    type: String,
    enum: ['', 'self', 'admin', 'reset'],
    default: '',
  },
  email: { 
    type: String, 
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: [254, 'Email cannot exceed 254 characters'],
    validate: {
      validator: (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@]{1,64}@[^\s@]{1,189}\.[^\s@]{2,63}$/.test(value),
      message: 'Please provide a valid email',
    },
  },
  password: { 
    type: String, 
    required: [true, 'Password is required'],
    minlength: [8, 'Password must be at least 8 characters'],
    select: false
  },
  phone: {
    type: String,
    trim: true,
    maxlength: [32, 'Phone number cannot exceed 32 characters'],
    match: [/^\+?[\d\s-]{10,32}$/, 'Please provide a valid phone number']
  },
  phoneNormalized: {
    type: String,
    trim: true,
    select: false,
    index: true,
  },
  phoneVerified: {
    type: Boolean,
    default: false,
  },
  role: { 
    type: String, 
    enum: ['student', 'teacher', 'admin', 'guardian', 'supervisor'],
    default: 'student'
  },
  guardian: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  children: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  // Family-first accounts: a guardian owns the child profile outright. The child
  // never needs an email, a phone number, or a self-created account.
  managedByGuardian: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true,
  },
  isManagedChild: {
    type: Boolean,
    default: false,
    index: true,
  },
  childLoginCode: {
    type: String,
    unique: true,
    sparse: true,
    uppercase: true,
    trim: true,
    select: false,
  },
  childPinHash: {
    type: String,
    select: false,
  },
  childPinUpdatedAt: {
    type: Date,
    default: null,
  },
  childPinFailedAttempts: {
    type: Number,
    default: 0,
    select: false,
  },
  childPinLockUntil: {
    type: Date,
    default: null,
    select: false,
  },
  childQrTokenHash: {
    type: String,
    select: false,
  },
  childQrTokenExpires: {
    type: Date,
    select: false,
  },
  guardianContact: {
    name: { type: String, trim: true, maxlength: 100, default: '' },
    phone: { type: String, trim: true, default: '' },
    relationship: { type: String, enum: ['', 'father', 'mother', 'guardian', 'other'], default: '' },
  },
  onboarding: {
    required: { type: Boolean, default: false },
    completed: { type: Boolean, default: false },
    notes: { type: String, maxlength: 500, default: '' },
    teacherApplicationReady: { type: Boolean, default: false },
    trackSelected: { type: Boolean, default: false },
  },
  googleSubject: { type: String, unique: true, sparse: true, select: false },
  whatsappPhone: {
    type: String,
    trim: true
  },
  gender: {
    type: String,
    enum: ['male', 'female']
  },
  // The selected learning division is independent of a parent's role or children's genders.
  // Legacy students without this value may still select either division at checkout.
  enrollmentSection: {
    type: String,
    enum: ['men_children', 'ladies'],
    default: undefined,
  },
  age: {
    type: Number,
    min: 4,
    max: 100
  },
  memorizedJuz: { type: Number, min: 0, max: 30, default: 0 },
  memorizationDetails: { type: String, trim: true, maxlength: 500, default: '' },
  customLevel: { type: String, trim: true, maxlength: 120, default: '' },
  currentLevel: {
    type: String,
    enum: ['beginner', 'intermediate', 'advanced', 'ijazah'],
    default: 'beginner'
  },
  preferredTrack: {
    type: String,
    enum: ['memorization', 'tajweed_ijazah', 'kids_foundation'],
    default: 'memorization'
  },
  circle: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GroupCircle'
  },
  avatar: {
    type: String,
    default: ''
  },
  avatarPreset: {
    type: String,
    trim: true,
    maxlength: 40,
    default: ''
  },
  bio: {
    type: String,
    maxlength: [500, 'Bio cannot exceed 500 characters'],
    default: ''
  },
  isActive: {
    type: Boolean,
    default: true
  },
  emailVerified: {
    type: Boolean,
    default: false
  },
  emailVerificationToken: { type: String, select: false },
  emailVerificationExpires: { type: Date, select: false },
  passwordResetToken: { type: String, select: false },
  passwordResetExpires: { type: Date, select: false },
  refreshTokenVersion: { type: Number, default: 0, select: false },
  consumedRefreshJtis: { type: [String], default: [], select: false },
  revokedRefreshJtis: { type: [String], default: [], select: false },
  revokedAccessJtis: { type: [String], default: [], select: false },
  failedLoginAttempts: { type: Number, default: 0, select: false },
  lockUntil: { type: Date, default: null, select: false },
  sessionsRevokedAt: { type: Date, default: null, select: false },
  privacyConsent: {
    termsAcceptedAt: { type: Date, default: Date.now },
    parentalConsentVerified: { type: Boolean, default: false },
    parentalConsentAt: { type: Date, default: null },
    parentalConsentMethod: { type: String, trim: true, maxlength: 60, default: '' },
    parentalConsentVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    parentalConsentNote: { type: String, trim: true, maxlength: 500, default: '' },
    graduatedToAdultAt: { type: Date, default: null },
    deletionRequestedAt: { type: Date, default: null },
    deletionReason: { type: String, trim: true, maxlength: 500, default: '' },
  },
  lastLogin: Date,
  pushToken: { type: String, select: false },
  pushPlatform: String,
  pushDevices: {
    type: [{
      token: { type: String, required: true, trim: true, maxlength: 512 },
      platform: { type: String, enum: ['web', 'ios', 'android'], default: 'android' },
      appAudience: { type: String, default: '', maxlength: 40 },
      updatedAt: { type: Date, default: Date.now },
    }],
    default: [],
    select: false,
  },
  telegramId: { type: String, select: false },
  referralCode: { type: String, unique: true, sparse: true, uppercase: true },
  guardianLinkCode: {
    type: String,
    unique: true,
    sparse: true,
    uppercase: true,
    trim: true,
    select: false
  },
  referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  preferences: {
    language: { type: String, default: 'ar', enum: ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'] },
    currency: { type: String, default: 'SAR', enum: ['USD', 'EUR', 'GBP', 'SAR', 'AED', 'EGP', 'TRY', 'PKR', 'IDR'] },
    timezone: { type: String, default: 'Asia/Riyadh', maxlength: 64 },
    market: { type: String, default: 'arab-world', maxlength: 64 },
    theme: { type: String, default: 'light', enum: ['light', 'dark'] },
    notifications: {
      email: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
      telegram: { type: Boolean, default: true },
      sms: { type: Boolean, default: false }
    }
  }
}, { timestamps: true });

UserSchema.index({ role: 1 });
UserSchema.index(
  { role: 1, phoneNormalized: 1 },
  {
    unique: true,
    partialFilterExpression: {
      role: 'guardian',
      isActive: true,
      phoneNormalized: { $type: 'string' },
    },
  }
);

UserSchema.pre('save', async function prepareUserBeforeSave() {
  if (this.isModified('phone')) {
    this.phoneNormalized = normalizePhone(this.phone) || undefined;
    if (!this.$locals?.preservePhoneVerified) {
      this.phoneVerified = false;
    }
  }

  if (!this.isNew) {
    if (this.isModified('email')) {
      this.googleSubject = undefined;
      if (!this.isModified('emailVerified')) {
        this.emailVerified = false;
      }
    }
    if (this.isModified('password') || this.isModified('role') || this.isModified('email')) {
      if (!this.isModified('refreshTokenVersion')) {
        this.refreshTokenVersion = Number(this.refreshTokenVersion || 0) + 1;
      }
      if (!this.isModified('sessionsRevokedAt')) {
        this.sessionsRevokedAt = new Date();
      }
      this.consumedRefreshJtis = [];
    }
  }

  if (!this.isModified('password')) return;

  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

UserSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

UserSchema.methods.generateEmailVerificationToken = function() {
  const token = crypto.randomBytes(32).toString('hex');
  this.emailVerificationToken = crypto.createHash('sha256').update(token).digest('hex');
  this.emailVerificationExpires = Date.now() + 24 * 60 * 60 * 1000;
  return token;
};

UserSchema.methods.generatePasswordResetToken = function() {
  const token = crypto.randomBytes(32).toString('hex');
  this.passwordResetToken = crypto.createHash('sha256').update(token).digest('hex');
  this.passwordResetExpires = Date.now() + 60 * 60 * 1000;
  return token;
};

UserSchema.methods.toJSON = function() {
  const obj = this.toObject();
  delete obj.password;
  delete obj.emailVerificationToken;
  delete obj.emailVerificationExpires;
  delete obj.passwordResetToken;
  delete obj.passwordResetExpires;
  delete obj.refreshTokenVersion;
  delete obj.consumedRefreshJtis;
  delete obj.failedLoginAttempts;
  delete obj.lockUntil;
  delete obj.sessionsRevokedAt;
  delete obj.guardianLinkCode;
  delete obj.childLoginCode;
  delete obj.childPinHash;
  delete obj.childPinFailedAttempts;
  delete obj.childPinLockUntil;
  delete obj.childQrTokenHash;
  delete obj.childQrTokenExpires;
  // Managed children have no real inbox: never expose the synthetic index address.
  if (obj.email && isManagedChildEmail(obj.email)) {
    delete obj.email;
  }
  delete obj.pushToken;
  delete obj.telegramId;
  delete obj.__v;
  return obj;
};

module.exports = mongoose.model('User', UserSchema);
