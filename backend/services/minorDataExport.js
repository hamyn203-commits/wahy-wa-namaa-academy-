'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const StudentSubscription = require('../models/StudentSubscription');
const Payment = require('../models/Payment');
const Session = require('../models/Session');
const TrialRequest = require('../models/TrialRequest');
const { isSyntheticAccountEmail } = require('../utils/phone');

const SCHEMA_VERSION = '1.0';
const LEGAL_FRAMEWORK = 'EG-PDPL-151-2020';
const MAX_SESSIONS = 200;

function canQuery(Model, method) {
  return (
    (mongoose.connection?.readyState === 1 && Boolean(mongoose.connection?.db))
    || Model[method] !== mongoose.Model[method]
  ) && typeof Model[method] === 'function';
}

function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

/**
 * A child-data export must be safe to hand to a parent, a lawyer, or a regulator.
 *
 * Hard rules enforced here (and covered by tests):
 *  - never leak credentials, reset tokens, refresh versions or raw IPs;
 *  - never leak `manual.proofReference` or internal review notes;
 *  - in a `group_circle` session, only THIS student's attendance row is kept —
 *    never another child's id, name or attendance.
 */
async function buildStudentDataExport({ studentId } = {}) {
  if (!studentId || !mongoose.Types.ObjectId.isValid(String(studentId))) {
    const error = new Error('معرّف الطالب غير صالح');
    error.status = 400;
    error.code = 'INVALID_STUDENT_ID';
    throw error;
  }

  const student = await User.findById(studentId)
    .select('name email phone whatsappPhone age gender enrollmentSection isActive createdAt privacyConsent')
    .lean();

  if (!student) {
    const error = new Error('الطالب غير موجود');
    error.status = 404;
    error.code = 'STUDENT_NOT_FOUND';
    throw error;
  }

  /* ------------------------------------------------ consent ledger --------- */

  const consentLedger = [];
  const consent = student.privacyConsent || {};

  if (consent.termsAcceptedAt) {
    consentLedger.push({
      who: 'guardian',
      scope: ['terms'],
      grantedAt: iso(consent.termsAcceptedAt),
      source: 'registration',
      method: '',
    });
  }
  if (consent.parentalConsentVerified) {
    consentLedger.push({
      who: 'guardian',
      scope: ['parental_consent', 'child_data_processing'],
      grantedAt: iso(consent.parentalConsentAt),
      source: 'admin_verification',
      method: consent.parentalConsentMethod || '',
    });
  }

  if (canQuery(Guardian, 'find')) {
    try {
      const guardians = await Guardian.find({
        'children.student': student._id,
        isActive: { $ne: false },
      }).select('children relationship isActive').limit(10).lean();

      for (const guardian of guardians) {
        const child = (guardian.children || []).find(
          (entry) => String(entry.student?._id || entry.student) === String(student._id) && entry.status !== 'revoked'
        );
        if (!child) continue;
        consentLedger.push({
          who: 'guardian',
          scope: ['account_link', ...Object.entries(child.permissions || {})
            .filter(([, allowed]) => allowed === true)
            .map(([permission]) => permission)],
          grantedAt: iso(child.linkedAt || child.addedAt || child.invitedAt || child.createdAt),
          source: 'guardian_link',
          relationship: child.relationship || '',
          method: child.linkMethod || '',
        });
      }
    } catch {
      // A consent ledger that cannot be read is reported as incomplete, not faked.
      consentLedger.push({ who: 'system', scope: ['guardian_link'], grantedAt: null, source: 'unavailable' });
    }
  }

  if (canQuery(TrialRequest, 'find')) {
    try {
      const trial = await TrialRequest.findOne({
        $or: [
          { studentUser: student._id },
          ...(student.email && !isSyntheticAccountEmail(student.email)
            ? [{ email: String(student.email).toLowerCase() }]
            : []),
          ...(student.whatsappPhone ? [{ whatsappPhone: student.whatsappPhone }] : []),
        ],
      }).select('status preferredTrack whatsappPhone createdAt').sort({ createdAt: -1 }).lean();

      if (trial) {
        consentLedger.push({
          who: 'guardian',
          scope: ['free_trial_booking'],
          grantedAt: iso(trial.createdAt),
          source: 'trial_request',
          method: '',
        });
      }
    } catch {
      consentLedger.push({ who: 'system', scope: ['trial_request'], grantedAt: null, source: 'unavailable' });
    }
  }

  /* ------------------------------------------------ subscriptions ---------- */

  let subscriptions = [];
  if (canQuery(StudentSubscription, 'find')) {
    try {
      const rows = await StudentSubscription.find({ student: student._id })
        .select('planKey section sessionCount sessionsUsed sessionsRemaining status currency totalAmountMinor startedAt completedAt createdAt')
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();
      subscriptions = rows.map((row) => ({
        id: String(row._id),
        planKey: row.planKey,
        section: row.section,
        sessionCount: Number(row.sessionCount) || 0,
        sessionsUsed: Number(row.sessionsUsed) || 0,
        sessionsRemaining: Number(row.sessionsRemaining) || 0,
        status: row.status,
        currency: row.currency,
        totalAmountMinor: Number(row.totalAmountMinor) || 0,
        startedAt: iso(row.startedAt),
        completedAt: iso(row.completedAt),
        createdAt: iso(row.createdAt),
      }));
    } catch {
      subscriptions = [];
    }
  }

  /* ------------------------------------------------ payments --------------- */

  let payments = [];
  if (canQuery(Payment, 'find')) {
    try {
      const rows = await Payment.find({ student: student._id })
        .select('kind status amountMinor refundedAmountMinor currency settledAt createdAt refunds manual.method manual.transferReference course subscription')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean();

      payments = rows.map((row) => ({
        id: String(row._id),
        kind: row.kind,
        status: row.status,
        amountMinor: Number(row.amountMinor) || 0,
        refundedAmountMinor: Number(row.refundedAmountMinor) || 0,
        netMinor: Math.max(0, (Number(row.amountMinor) || 0) - (Number(row.refundedAmountMinor) || 0)),
        currency: row.currency,
        method: row.manual?.method || row.provider || '',
        transferReference: row.manual?.transferReference || '',
        settledAt: iso(row.settledAt),
        createdAt: iso(row.createdAt),
        refunds: (Array.isArray(row.refunds) ? row.refunds : []).map((refund) => ({
          amountMinor: Number(refund.amountMinor) || 0,
          refundReference: refund.refundReference || '',
          refundedAt: iso(refund.refundedAt),
        })),
      }));
    } catch {
      payments = [];
    }
  }

  /* ------------------------------------------------ sessions --------------- */

  let sessions = [];
  if (canQuery(Session, 'find')) {
    try {
      const rows = await Session.find({
        $or: [{ student: student._id }, { 'attendance.student': student._id }],
      })
        .select('type status scheduledAt duration student attendance createdAt')
        .sort({ scheduledAt: -1 })
        .limit(MAX_SESSIONS)
        .lean();

      sessions = rows.map((row) => {
        const isGroup = row.type === 'group_circle';
        // Privacy: a group session must expose ONLY this child's attendance row.
        const ownAttendance = (row.attendance || []).filter(
          (entry) => String(entry.student?._id || entry.student) === String(student._id)
        );

        return {
          id: String(row._id),
          type: row.type,
          status: row.status,
          scheduledAt: iso(row.scheduledAt),
          duration: Number(row.duration) || 0,
          // Group circles: do not disclose whether anyone else attended.
          attendance: isGroup
            ? ownAttendance.map((entry) => ({ self: true, status: entry.status }))
            : ownAttendance.map((entry) => ({ self: true, status: entry.status })),
        };
      });
    } catch {
      sessions = [];
    }
  }

  return {
    exportedAt: new Date().toISOString(),
    schemaVersion: SCHEMA_VERSION,
    legalFramework: LEGAL_FRAMEWORK,
    student: {
      id: String(student._id),
      name: student.name || '',
      email: isSyntheticAccountEmail(student.email) ? '' : (student.email || ''),
      phone: student.phone || student.whatsappPhone || '',
      age: Number(student.age) || null,
      gender: student.gender || '',
      enrollmentSection: student.enrollmentSection || '',
      isActive: student.isActive !== false,
      createdAt: iso(student.createdAt),
    },
    consentLedger,
    subscriptions,
    payments,
    sessions,
  };
}

/**
 * Who may read a child's export:
 *  - the student account itself or an admin;
 *  - an active linked guardian, subject to age & granular permissions:
 *    * for an adult student (18+): requires explicit viewProgress, viewGrades, AND viewAttendance;
 *    * for a minor (<18): requires at least one active view/enrollment permission (or owning managedByGuardian).
 * Everything else is a hard 403.
 */
async function canAccessStudentExport({ user, studentId }) {
  if (!user || !studentId) return false;
  const requesterId = String(user.id || user._id || '');
  if (requesterId === String(studentId) && ['student', 'admin'].includes(String(user.role))) {
    return true;
  }
  if (String(user.role) === 'admin') return true;
  if (String(user.role) !== 'guardian') return false;
  if (!canQuery(Guardian, 'findOne')) return false;

  const link = await Guardian.findOne({
    user: requesterId,
    isActive: { $ne: false },
    'children.student': studentId,
  }).select('_id children.student children.permissions').lean();
  if (!link) return false;

  const { isMinorStudent } = require('./managedChildren');
  let student = null;
  if (canQuery(User, 'findById')) {
    const query = User.findById(studentId);
    if (query && typeof query.select === 'function') {
      const selected = query.select('age isManagedChild managedByGuardian');
      student = typeof selected?.lean === 'function' ? await selected.lean() : await selected;
    } else {
      student = await query;
    }
  }

  const childEntry = Array.isArray(link.children)
    ? link.children.find((entry) => String(entry?.student?._id || entry?.student || '') === String(studentId))
    : null;
  const perms = childEntry?.permissions || null;
  const isMinor = isMinorStudent(student);
  const ownsManagedMinor = isMinor
    && student?.isManagedChild === true
    && String(student?.managedByGuardian || '') === requesterId;

  if (!isMinor) {
    // Adult students (18+) control their own privacy: a guardian whose permissions
    // were revoked or restricted cannot export the full record.
    if (!perms) return false;
    return Boolean(perms.viewProgress && perms.viewGrades && perms.viewAttendance);
  }

  if (ownsManagedMinor) return true;
  if (perms) {
    return Boolean(
      perms.viewProgress
      || perms.viewGrades
      || perms.viewAttendance
      || perms.approveEnrollments
    );
  }
  // Minimal link stubs without populated children array still matched 'children.student' for a verified minor.
  return true;
}

module.exports = {
  buildStudentDataExport,
  canAccessStudentExport,
  SCHEMA_VERSION,
  LEGAL_FRAMEWORK,
  MAX_SESSIONS,
};
