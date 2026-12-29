'use strict';

const mongoose = require('mongoose');
const StudentSubscription = require('../models/StudentSubscription');
const Teacher = require('../models/Teacher');

// Once a student commits to a tutor (the tutor is recorded on a subscription
// when the transfer proof is submitted), the student stays with that tutor.
// Only cancelled or expired subscriptions release the lock; changing tutor
// afterwards is an admin decision.
const TEACHER_LOCK_STATUSES = Object.freeze([
  'payment_review',
  'renewal_queued',
  'awaiting_placement',
  'placed',
  'active',
  'paused',
  'completed',
]);

function teacherIdOf(value) {
  if (!value) return '';
  return String(value._id || value);
}

async function findStudentTeacherLock(studentId) {
  if (!studentId) return null;
  const subscription = await StudentSubscription.findOne({
    student: studentId,
    preferredTeacher: { $ne: null },
    status: { $in: TEACHER_LOCK_STATUSES },
  })
    .sort({ createdAt: -1 })
    .select('_id preferredTeacher status')
    .lean();

  if (!subscription?.preferredTeacher) return null;
  const lockedTeacherId = teacherIdOf(subscription.preferredTeacher);

  let teacherSlug = null;
  if (Boolean(mongoose.connection?.db) || Teacher.findById !== mongoose.Model.findById) {
    const teacherDoc = await Teacher.findById(lockedTeacherId).select('status isVerified slug');
    if (teacherDoc && (teacherDoc.status !== 'approved' || teacherDoc.isVerified === false)) {
      return null;
    }
    if (teacherDoc?.slug) {
      teacherSlug = String(teacherDoc.slug);
    }
  }

  return {
    teacherId: lockedTeacherId,
    ...(teacherSlug ? { teacherSlug } : {}),
    subscriptionId: String(subscription._id),
    status: subscription.status,
  };
}

function isTeacherAllowedForLock(lock, teacherIdOrSlug) {
  if (!lock) return true;
  const candidate = teacherIdOf(teacherIdOrSlug);
  if (!candidate) return false;
  if (lock.teacherId === candidate) return true;
  if (lock.teacherSlug && lock.teacherSlug.toLowerCase() === candidate.toLowerCase()) return true;
  return false;
}

function teacherLockedResponse(lock) {
  return {
    error: 'تم تسكينك مع معلمك بالفعل. لتغيير المعلم تواصل مع إدارة الأكاديمية.',
    code: 'STUDENT_TEACHER_LOCKED',
    lockedTeacherId: lock?.teacherId || null,
    lockedTeacherSlug: lock?.teacherSlug || null,
  };
}

module.exports = {
  TEACHER_LOCK_STATUSES,
  findStudentTeacherLock,
  isTeacherAllowedForLock,
  teacherLockedResponse,
};

