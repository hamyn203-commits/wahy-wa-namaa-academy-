const mongoose = require('mongoose');
const { PAYMENT_STATUSES, SUPPORTED_CURRENCIES } = require('../utils/paymentIntegrity');

const PaymentSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: ['course_enrollment', 'subscription', 'donation'],
    required: true,
    index: true,
  },
  provider: {
    type: String,
    trim: true,
    lowercase: true,
    default: 'unassigned',
    maxlength: 64,
    index: true,
  },
  providerReference: {
    type: String,
    trim: true,
    maxlength: 256,
  },
  providerOrderId: {
    type: String,
    trim: true,
    maxlength: 256,
  },
  providerTransactionId: {
    type: String,
    trim: true,
    maxlength: 256,
  },
  idempotencyKey: {
    type: String,
    trim: true,
    maxlength: 256,
    unique: true,
    sparse: true,
    index: true,
  },
  manual: {
    method: {
      type: String,
      enum: [
        'instapay',
        'mobile_wallet',
        'bank_transfer',
        'stc_pay',
        'paypal',
        'wise',
        'western_union',
        'international_bank',
      ],
    },
    transferReference: {
      type: String,
      trim: true,
      maxlength: 160,
    },
    proofReference: {
      type: String,
      trim: true,
      maxlength: 2048,
      select: false,
    },
    proofFilename: {
      type: String,
      trim: true,
      maxlength: 180,
    },
    proofContentType: {
      type: String,
      trim: true,
      maxlength: 100,
    },
    proofSize: {
      type: Number,
      min: 1,
    },
    proofHash: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 64,
    },
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    submittedAt: Date,
    reviewedAt: Date,
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    reviewAction: {
      type: String,
      enum: ['approve', 'reject'],
    },
    reviewNote: {
      type: String,
      trim: true,
      maxlength: 500,
    },
  },
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  course: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course',
  },
  subscription: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'StudentSubscription',
  },
  familyBundleId: {
    type: String,
    trim: true,
    maxlength: 80,
    default: null,
  },
  bundleGuardian: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
  bundleSubscriptions: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'StudentSubscription',
  }],
  donation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Donation',
  },
  amountMinor: {
    type: Number,
    required: true,
    min: 1,
    validate: {
      validator: Number.isSafeInteger,
      message: 'Payment amountMinor must be a safe integer',
    },
  },
  refundedAmountMinor: {
    type: Number,
    default: 0,
    min: 0,
    validate: {
      validator: (val) => Number.isSafeInteger(val) && val >= 0,
      message: 'Payment refundedAmountMinor must be a non-negative safe integer',
    },
  },
  currency: {
    type: String,
    enum: SUPPORTED_CURRENCIES,
    required: true,
    uppercase: true,
    trim: true,
  },
  status: {
    type: String,
    enum: PAYMENT_STATUSES,
    default: 'created',
    index: true,
  },
  settledAt: Date,
  failedAt: Date,
  cancelledAt: Date,
  refundedAt: Date,
  /**
   * F03 — immutable audit trail of every refund applied to this payment.
   * Declared explicitly here so Mongoose (strict: true) never drops it.
   */
  refunds: {
    type: [new mongoose.Schema({
      amountMinor: {
        type: Number,
        required: true,
        min: 1,
        validate: { validator: Number.isSafeInteger, message: 'Refund amount must be a safe integer' },
      },
      refundReference: { type: String, trim: true, maxlength: 160, required: true },
      reason: { type: String, trim: true, maxlength: 500, required: true },
      refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      refundedAt: { type: Date, default: Date.now },
      revokedAccess: { type: Boolean, default: false },
      statusAfter: { type: String, trim: true, maxlength: 32 },
    }, { _id: false })],
    default: [],
  },
  failureCode: {
    type: String,
    trim: true,
    maxlength: 128,
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    select: false,
  },
}, { timestamps: true });

PaymentSchema.index(
  { provider: 1, providerReference: 1 },
  {
    unique: true,
    partialFilterExpression: { providerReference: { $type: 'string' } },
  }
);
PaymentSchema.index({ student: 1, course: 1, status: 1 });
PaymentSchema.index({ student: 1, subscription: 1, status: 1 });
PaymentSchema.index(
  { student: 1, course: 1, provider: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: {
      kind: 'course_enrollment',
      provider: 'manual',
      status: 'pending',
    },
  }
);
PaymentSchema.index(
  { student: 1, subscription: 1, provider: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: {
      kind: 'subscription',
      provider: 'manual',
      status: 'pending',
    },
  }
);
PaymentSchema.index(
  { familyBundleId: 1, provider: 1, status: 1 },
  {
    name: 'family_bundle_manual_pending_unique',
    unique: true,
    partialFilterExpression: {
      kind: 'subscription',
      provider: 'manual',
      status: 'pending',
      familyBundleId: { $type: 'string' },
    },
  }
);
PaymentSchema.index(
  { 'manual.proofReference': 1 },
  {
    unique: true,
    partialFilterExpression: {
      provider: 'manual',
      status: { $in: ['pending', 'succeeded'] },
      'manual.proofReference': { $type: 'string' },
    },
  }
);
PaymentSchema.index(
  { 'manual.proofHash': 1 },
  {
    unique: true,
    partialFilterExpression: {
      provider: 'manual',
      status: { $in: ['pending', 'succeeded'] },
      'manual.proofHash': { $type: 'string' },
    },
  }
);
PaymentSchema.index(
  { 'manual.method': 1, 'manual.transferReference': 1 },
  {
    unique: true,
    partialFilterExpression: {
      provider: 'manual',
      status: { $in: ['pending', 'succeeded'] },
      'manual.transferReference': { $type: 'string' },
    },
  }
);
PaymentSchema.index(
  { student: 1, course: 1, provider: 1 },
  {
    unique: true,
    partialFilterExpression: {
      kind: 'course_enrollment',
      provider: 'paymob',
      status: { $in: ['created', 'pending'] },
    },
  }
);
PaymentSchema.index({ provider: 1, status: 1, createdAt: -1 });
PaymentSchema.index({ donation: 1, status: 1 });

PaymentSchema.pre('validate', function paymentRelationValidation() {
  if (this.kind === 'course_enrollment') {
    if (!this.student || !this.course) {
      throw new Error('Course payments require student and course');
    }
  }

  if (this.kind === 'subscription') {
    if (!this.student || !this.subscription) {
      throw new Error('Subscription payments require student and subscription');
    }
  }

  if (this.kind === 'donation' && !this.donation) {
    throw new Error('Donation payments require a donation reference');
  }
});

const Payment = mongoose.model('Payment', PaymentSchema);

let providerRefIndexReadyPromise = null;

async function ensureProviderReferencePartialIndex() {
  if (mongoose.connection.readyState !== 1 || !Payment.collection) return false;
  if (!providerRefIndexReadyPromise) {
    providerRefIndexReadyPromise = (async () => {
      try {
        const indexes = await Payment.collection.indexes();
        const legacy = indexes.find(
          (idx) =>
            idx.name === 'provider_1_providerReference_1'
            && idx.sparse === true
            && !idx.partialFilterExpression
        );
        if (legacy) {
          await Payment.collection.dropIndex('provider_1_providerReference_1').catch(() => {});
          await Payment.collection.createIndex(
            { provider: 1, providerReference: 1 },
            {
              name: 'provider_1_providerReference_1',
              unique: true,
              partialFilterExpression: { providerReference: { $type: 'string' } },
            }
          );
          return true;
        }
        return false;
      } catch {
        providerRefIndexReadyPromise = null;
        return false;
      }
    })();
  }
  return providerRefIndexReadyPromise;
}

Payment.ensureProviderReferencePartialIndex = ensureProviderReferencePartialIndex;

module.exports = Payment;
