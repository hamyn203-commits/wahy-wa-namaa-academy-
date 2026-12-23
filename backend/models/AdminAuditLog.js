const mongoose = require('mongoose');

const AdminAuditLogSchema = new mongoose.Schema({
  actor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  action: {
    type: String,
    required: true,
    trim: true,
    index: true,
  },
  entityType: {
    type: String,
    required: true,
    trim: true,
    index: true,
  },
  entityId: {
    type: String,
    required: true,
    trim: true,
    index: true,
  },
  reason: {
    type: String,
    default: '',
    trim: true,
    maxlength: 1000,
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  /** Snapshot of the relevant fields before the change (AUD-02). */
  before: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  /** Snapshot of the relevant fields after the change (AUD-02). */
  after: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  request: {
    method: String,
    path: String,
    ip: String,
    userAgent: String,
  },
}, { timestamps: true });

AdminAuditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
AdminAuditLogSchema.index({ actor: 1, createdAt: -1 });

const immutableOperations = [
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
];

for (const operation of immutableOperations) {
  AdminAuditLogSchema.pre(operation, function blockAuditMutation() {
    throw new Error('Admin audit log entries are append-only');
  });
}

AdminAuditLogSchema.pre('save', function auditLogMustBeNew() {
  if (!this.isNew) {
    throw new Error('Admin audit log entries are append-only');
  }
});

module.exports = mongoose.model('AdminAuditLog', AdminAuditLogSchema);
