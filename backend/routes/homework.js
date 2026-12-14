const { safeErrorMessage } = require('../utils/safeError');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Session = require('../models/Session');
const HomeworkSubmission = require('../models/HomeworkSubmission');
const TeacherTask = require('../models/TeacherTask');
const Teacher = require('../models/Teacher');
const User = require('../models/User');
const objectStorage = require('../services/objectStorage');
const { deleteStoredReference } = require('../utils/storageLifecycle');
const { protect, authorize } = require('../middleware/auth');
const { logAdminAction } = require('../services/adminAudit');
const { notifyUser } = require('../utils/notify');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const { isMockMode } = require('../config/runtime');
const { PURPOSES, normalizeContentType } = require('../config/uploadPolicy');
const { validateMagicBytes } = require('../utils/magicBytes');
const { hasChildPermission } = require('../utils/guardianSafeguarding');
const { isMinorStudent } = require('../services/managedChildren');
const isDBConnected = () => mongoose.connection.readyState === 1;

function submissionError(status, message, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  return error;
}

/**
 * Homework may be submitted by the student, or by the guardian of a minor child
 * (`studentId` in body/query). Adult accounts can never be impersonated.
 */
async function resolveSubmissionStudent(req) {
  if (req.user?.role !== 'guardian') {
    return { studentId: String(req.user.id), isGuardianSubmission: false };
  }
  const raw = req.body?.studentId || req.query?.studentId;
  const studentId = String(raw || '').trim();
  if (!mongoose.Types.ObjectId.isValid(studentId)) {
    throw submissionError(400, 'معرّف الطفل مطلوب لتسليم واجبه من حساب ولي الأمر', 'HOMEWORK_STUDENT_REQUIRED');
  }
  const Guardian = require('../models/Guardian');
  const guardian = await Guardian.findOne({
    user: req.user.id,
    isActive: { $ne: false },
    'children.student': studentId,
  }).select('children.student children.permissions');
  if (!guardian || !hasChildPermission(guardian, studentId, 'viewProgress')) {
    throw submissionError(403, 'هذا الطفل غير مرتبط بحساب ولي الأمر', 'CHILD_NOT_LINKED');
  }
  const child = await User.findOne({ _id: studentId, role: 'student', isActive: { $ne: false } })
    .select('age isManagedChild managedByGuardian')
    .lean();
  if (!child) {
    throw submissionError(404, 'ملف الطفل غير موجود', 'CHILD_NOT_FOUND');
  }
  if (!isMinorStudent(child)) {
    throw submissionError(
      403,
      'تسليم الواجب نيابة عن الطالب متاح للأبناء القُصّر فقط. الطالب البالغ يسلم بنفسه.',
      'HOMEWORK_ADULT_NOT_ALLOWED',
    );
  }
  if (child.managedByGuardian && String(child.managedByGuardian) !== String(req.user.id)) {
    throw submissionError(403, 'هذا الطفل غير مرتبط بحساب ولي الأمر', 'CHILD_NOT_LINKED');
  }
  return { studentId, isGuardianSubmission: true };
}

async function canGuardianAccessChildHomework(guardianUserId, studentId, { requireMinor = false } = {}) {
  if (!guardianUserId || !studentId) return false;
  const Guardian = require('../models/Guardian');
  const guardian = await Guardian.findOne({
    user: guardianUserId,
    isActive: { $ne: false },
    'children.student': studentId,
  }).select('children.student children.permissions');
  if (!guardian || !hasChildPermission(guardian, studentId, 'viewProgress')) {
    return false;
  }
  if (!requireMinor) return true;
  const child = await User.findOne({ _id: studentId, role: 'student', isActive: { $ne: false } })
    .select('age isManagedChild managedByGuardian')
    .lean();
  if (!child) return false;
  if (child.managedByGuardian && String(child.managedByGuardian) !== String(guardianUserId)) {
    return false;
  }
  return isMinorStudent(child);
}

async function resolveHomeworkFileOwners(studentId, actorId) {
  const Guardian = require('../models/Guardian');
  const guardians = await Guardian.find({
    isActive: { $ne: false },
    'children.student': studentId,
  }).select('user').lean().catch(() => []);
  return Array.from(new Set([
    String(studentId || ''),
    String(actorId || ''),
    ...(guardians || []).map((g) => String(g.user || '')),
  ].filter(Boolean)));
}

const externalStorage =
  process.env.FILE_STORAGE_DRIVER === 'external' ||
  ['vercel-blob', 's3'].includes(objectStorage.getDriver());
const HOMEWORK_UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'homework');
const TEACHER_FEEDBACK_UPLOAD_ROOT = path.resolve(process.cwd(), 'uploads', 'teacher-feedback-audio');

const diskStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = HOMEWORK_UPLOAD_ROOT;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const cleanExt = path.extname(String(file.originalname || '')).toLowerCase().replace(/[^.a-z0-9]/g, '');
    cb(null, uniqueSuffix + cleanExt);
  }
});

const upload = multer({
  storage: externalStorage ? multer.memoryStorage() : diskStorage,
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedExts = new Set(['mp3', 'wav', 'ogg', 'm4a', 'webm', 'aac', 'mp4', 'pdf', 'jpg', 'jpeg', 'png', 'webp']);
    const ext = path.extname(String(file.originalname || '')).toLowerCase().replace('.', '');
    const normalizedMime = normalizeContentType(file.mimetype);
    const isAllowedMime = PURPOSES.homework.types.includes(normalizedMime);
    const isAllowedExt = allowedExts.has(ext);
    
    if (isAllowedExt && isAllowedMime) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported homework file type'));
    }
  }
});

const feedbackAudioDiskStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = TEACHER_FEEDBACK_UPLOAD_ROOT;
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const cleanExt = path.extname(String(file.originalname || '')).toLowerCase().replace(/[^.a-z0-9]/g, '');
    cb(null, uniqueSuffix + cleanExt);
  }
});

const feedbackAudioUpload = multer({
  storage: externalStorage ? multer.memoryStorage() : feedbackAudioDiskStorage,
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowedExts = new Set(['mp3', 'wav', 'ogg', 'm4a', 'webm', 'aac', 'mp4']);
    const ext = path.extname(String(file.originalname || '')).toLowerCase().replace('.', '');
    const normalizedMime = normalizeContentType(file.mimetype);
    const isAllowedMime = PURPOSES['teacher-feedback-audio'].types.includes(normalizedMime);
    if (allowedExts.has(ext) && isAllowedMime) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported audio feedback file type'));
    }
  }
});

function parseSessionHomeworkId(homeworkId) {
  const match = String(homeworkId).match(/^([a-f0-9]{24})-(\d+)$/);
  if (!match) return null;
  return { sessionId: match[1], index: Number(match[2]) };
}

async function streamPrivateFile(res, req, reference, { allowedSubdir = 'homework' } = {}) {
  if (!reference) return res.status(404).json({ error: 'File not found' });

  if (/^https?:\/\//i.test(reference)) {
    const result = await objectStorage.getPrivateObject(reference, {
      ifNoneMatch: req.headers['if-none-match'],
    });

    if (!result) return res.status(404).json({ error: 'File not found' });
    if (result.statusCode === 304) return res.status(304).end();

    const SAFE_HOMEWORK_STREAM_TYPES = new Set([
      'application/pdf',
      'image/jpeg',
      'image/png',
      'image/webp',
      'audio/mpeg',
      'audio/wav',
      'audio/ogg',
      'audio/webm',
      'audio/mp4',
      'audio/aac',
      'audio/x-m4a',
    ]);
    const rawMime = String(result.blob?.contentType || '').split(';', 1)[0].trim().toLowerCase();
    res.setHeader('Content-Type', SAFE_HOMEWORK_STREAM_TYPES.has(rawMime) ? rawMime : 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    if (result.blob?.etag) res.setHeader('ETag', result.blob.etag);

    if (result.stream?.pipe) return result.stream.pipe(res);

    const reader = result.stream?.getReader?.();
    if (!reader) return res.status(404).json({ error: 'File not found' });
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    return res.end();
  }

  const absolute = path.resolve(reference);
  const allowedRoot = path.resolve(process.cwd(), 'uploads', allowedSubdir);
  if (!absolute.startsWith(allowedRoot + path.sep)) {
    return res.status(404).json({ error: 'File not found' });
  }
  if (!fs.existsSync(absolute)) return res.status(404).json({ error: 'File not found' });

  res.setHeader('Content-Disposition', 'attachment');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  return res.sendFile(absolute);
}

async function teacherProfileIdForUser(userId) {
  const teacher = await Teacher.findOne({ user: userId }).select('_id');
  return teacher?._id || null;
}

async function notifyTeacherForHomeworkSubmission({ teacherId, studentId, taskId, title }) {
  try {
    const [teacherDoc, studentUser] = await Promise.all([
      Teacher.findById(teacherId).select('user').lean(),
      User.findById(studentId).select('name').lean(),
    ]);
    if (!teacherDoc?.user) return;
    const studentName = studentUser?.name || 'طالب';
    await notifyUser(teacherDoc.user, {
      type: 'homework-submitted',
      title: { ar: 'تسليم واجب صوتي جديد', en: 'New homework submission' },
      message: {
        ar: `أرسل ${studentName} تلاوة الواجب: ${title}`,
        en: `${studentName} submitted homework: ${title}`,
      },
      data: {
        actionUrl: '/teacher/dashboard?tab=homework',
        metadata: {
          ...(taskId ? { taskId: String(taskId) } : {}),
          studentId: String(studentId),
        },
      },
      priority: 'high',
    });
  } catch {
    // Non-blocking notification failure must not fail homework submission.
  }
}

router.get('/student', protect, authorize('student'), async (req, res) => {
  try {
    const isValidObjectId = (id) => id && mongoose.Types.ObjectId.isValid(id);

    if (!isDBConnected() || !isValidObjectId(req.user.id)) {
      return res.json({ homework: [] });
    }

    const tasks = await TeacherTask.find({ student: req.user.id })
      .populate('circle', 'name')
      .sort({ createdAt: -1 });

    const sessionsWithTasks = new Set(
      tasks.filter((task) => task.session).map((task) => String(task.session))
    );

    const sessions = await Session.find({
      student: req.user.id,
      status: 'completed',
      'teacherEvaluation.assignedHomework.0': { $exists: true },
    }).select('teacherEvaluation.assignedHomework');

    const sessionHomeworkIds = [];
    const homework = [];

    sessions.forEach((session) => {
      if (sessionsWithTasks.has(String(session._id))) return;
      if (session.teacherEvaluation?.assignedHomework) {
        session.teacherEvaluation.assignedHomework.forEach((hw, index) => {
          const id = `${session._id}-${index}`;
          sessionHomeworkIds.push(id);
          homework.push({
            _id: id,
            sessionId: session._id,
            title: hw.type === 'memorization' ? 'حفظ' :
              hw.type === 'review-recent' ? 'مراجعة قريبة' :
              hw.type === 'review-far' ? 'مراجعة بعيدة' :
              hw.type === 'review' ? 'مراجعة' :
              hw.type === 'audio' ? 'تسجيل صوتي' : 'اختبار',
            description: hw.description,
            dueDate: hw.dueDate,
            status: hw.status || 'pending',
            type: hw.type,
          });
        });
      }
    });

    if (sessionHomeworkIds.length) {
      const subs = await HomeworkSubmission.find({
        student: req.user.id,
        homeworkId: { $in: sessionHomeworkIds },
      }).select('homeworkId status');
      const subObjMap = Object.fromEntries(subs.map((s) => [s.homeworkId, s]));
      const subMap = Object.fromEntries(subs.map((s) => [s.homeworkId, s.status]));
      homework.forEach((hw) => {
        if (subMap[hw._id]) { hw.status = subMap[hw._id] === 'submitted' ? 'submitted' : hw.status; hw.submissionId = subObjMap[hw._id]?._id; }
      });
    }

    tasks.forEach((t) => {
      homework.push({
        _id: t._id,
        sessionId: t.session,
        circleName: t.circle?.name || '',
        title: t.title,
        description: t.description,
        dueDate: t.dueDate,
        status: t.status,
        type: t.type,
        teacherFeedback: t.teacherFeedback || '',
        hasTeacherFeedbackAudio: Boolean(t.hasTeacherFeedbackAudio),
        teacherFeedbackDuration: Number(t.teacherFeedbackDuration || 0),
        reviewedAt: t.reviewedAt,
        isTask: true,
      });
    });

    res.json({ homework });
  } catch (error) {
    res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

router.get('/submissions/:id/file', protect, async (req, res) => {
  try {
    const submission = await HomeworkSubmission.findById(req.params.id).select('student sessionId filePath');
    if (!submission) return res.status(404).json({ error: 'Submission not found' });

    let allowed = req.user.role === 'admin' || String(submission.student) === String(req.user.id);

    if (!allowed && req.user.role === 'teacher') {
      const teacherId = await teacherProfileIdForUser(req.user.id);
      allowed = Boolean(teacherId && await Session.exists({ _id: submission.sessionId, teacher: teacherId }));
    }
    if (!allowed && req.user.role === 'guardian') {
      allowed = await canGuardianAccessChildHomework(req.user.id, submission.student);
    }

    if (!allowed) return res.status(403).json({ error: 'Not authorized to access this file' });

    if (req.user.role === 'admin') {
      await logAdminAction({
        req,
        action: 'student.homework-submission.viewed',
        entityType: 'student',
        entityId: submission.student,
        reason: String(req.query.reason || 'student-360-review'),
        metadata: { submissionId: String(submission._id), sessionId: String(submission.sessionId || '') },
      });
    }

    return streamPrivateFile(res, req, submission.filePath);
  } catch (error) {
    console.error('Homework file download failed:', error.message);
    return res.status(500).json({ error: 'Failed to load file' });
  }
});

router.get('/tasks/:id/file', protect, async (req, res) => {
  try {
    const task = await TeacherTask.findById(req.params.id).select('student teacher submissionFile');
    if (!task || !task.submissionFile) return res.status(404).json({ error: 'Submission file not found' });

    let allowed = req.user.role === 'admin' || String(task.student) === String(req.user.id);

    if (!allowed && req.user.role === 'teacher') {
      const teacherId = await teacherProfileIdForUser(req.user.id);
      allowed = Boolean(teacherId && String(task.teacher) === String(teacherId));
    }
    if (!allowed && req.user.role === 'guardian') {
      allowed = await canGuardianAccessChildHomework(req.user.id, task.student);
    }

    if (!allowed) return res.status(403).json({ error: 'Not authorized to access this file' });

    if (req.user.role === 'admin') {
      await logAdminAction({
        req,
        action: 'student.homework-audio.viewed',
        entityType: 'student',
        entityId: task.student,
        reason: String(req.query.reason || 'student-360-review'),
        metadata: { taskId: String(task._id), teacherId: String(task.teacher || '') },
      });
    }

    return streamPrivateFile(res, req, task.submissionFile);
  } catch (error) {
    console.error('Task file download failed:', error.message);
    return res.status(500).json({ error: 'Failed to load file' });
  }
});

router.get('/tasks/:id/feedback-audio', protect, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid task id' });
    }
    const task = await TeacherTask.findById(req.params.id).select('student teacher +teacherFeedbackAudio');
    if (!task || !task.teacherFeedbackAudio) {
      return res.status(404).json({ error: 'Teacher audio feedback not found' });
    }

    let allowed = req.user.role === 'admin' || String(task.student) === String(req.user.id);
    if (!allowed && req.user.role === 'teacher') {
      const teacherId = await teacherProfileIdForUser(req.user.id);
      allowed = Boolean(teacherId && String(task.teacher) === String(teacherId));
    }
    if (!allowed && req.user.role === 'guardian') {
      allowed = await canGuardianAccessChildHomework(req.user.id, task.student);
    }

    if (!allowed) {
      return res.status(403).json({ error: 'Not authorized to access this feedback audio' });
    }

    if (req.user.role === 'admin') {
      await logAdminAction({
        req,
        action: 'teacher.homework-feedback-audio.viewed',
        entityType: 'student',
        entityId: task.student,
        reason: String(req.query.reason || 'student-360-review'),
        metadata: { taskId: String(task._id), teacherId: String(task.teacher || '') },
      });
    }

    return streamPrivateFile(res, req, task.teacherFeedbackAudio, { allowedSubdir: 'teacher-feedback-audio' });
  } catch (error) {
    console.error('Teacher feedback audio download failed:', error.message);
    return res.status(500).json({ error: 'Failed to load feedback audio' });
  }
});

router.post('/tasks/:id/feedback-audio', protect, authorize('teacher'), feedbackAudioUpload.single('audio'), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Invalid task id' });
    }
    if (externalStorage && req.file) {
      return res.status(400).json({
        error: 'Direct object-storage upload is required',
        code: 'DIRECT_UPLOAD_REQUIRED',
      });
    }
    if (!req.file || !req.file.path || !fs.existsSync(req.file.path)) {
      return res.status(400).json({ error: 'Please upload an audio feedback file' });
    }

    const teacherId = await teacherProfileIdForUser(req.user.id);
    if (!teacherId) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      return res.status(404).json({ error: 'Teacher profile not found' });
    }

    const task = await TeacherTask.findOne({ _id: req.params.id, teacher: teacherId }).select('+teacherFeedbackAudio');
    if (!task) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      return res.status(404).json({ error: 'Task not found' });
    }

    const normalizedMime = normalizeContentType(req.file.mimetype);
    const fd = fs.openSync(req.file.path, 'r');
    const header = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, header, 0, 64, 0);
    fs.closeSync(fd);
    const magicCheck = validateMagicBytes(header.subarray(0, bytesRead), normalizedMime);
    if (!magicCheck.valid) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      return res.status(400).json({ error: 'Invalid audio file signature', code: 'INVALID_FILE_MAGIC_BYTES' });
    }

    if (task.teacherFeedbackAudio) {
      await deleteStoredReference({
        reference: task.teacherFeedbackAudio,
        purpose: 'teacher-feedback-audio',
        owner: req.user.id,
        localRoot: TEACHER_FEEDBACK_UPLOAD_ROOT,
      }).catch(() => {});
    }

    task.teacherFeedbackAudio = req.file.path;
    task.hasTeacherFeedbackAudio = true;
    task.teacherFeedbackDuration = Math.min(300, Math.max(0, Math.round(Number(req.body?.durationSeconds) || 0)));
    await task.save();

    return res.json({
      success: true,
      hasTeacherFeedbackAudio: true,
      teacherFeedbackDuration: task.teacherFeedbackDuration,
    });
  } catch (error) {
    return res.status(400).json({ error: safeErrorMessage(error, 400) });
  }
});

router.delete('/submissions/:id', protect, authorize('student', 'guardian', 'admin'), async (req, res) => {
  try {
    const submission = await HomeworkSubmission.findById(req.params.id)
      .select('student sessionId homeworkId filePath status');

    if (!submission) return res.status(404).json({ error: 'Submission not found' });

    if (req.user.role === 'student') {
      if (String(submission.student) !== String(req.user.id)) {
        return res.status(403).json({ error: 'Not authorized to delete this submission' });
      }
      if (submission.status && submission.status !== 'submitted') {
        return res.status(400).json({ error: 'Reviewed homework submissions cannot be deleted' });
      }
    } else if (req.user.role === 'guardian') {
      const allowed = await canGuardianAccessChildHomework(req.user.id, submission.student, { requireMinor: true });
      if (!allowed) {
        return res.status(403).json({ error: 'Not authorized to delete this submission' });
      }
      if (submission.status && submission.status !== 'submitted') {
        return res.status(400).json({ error: 'Reviewed homework submissions cannot be deleted' });
      }
    }

    const candidateOwners = await resolveHomeworkFileOwners(submission.student, req.user.id);
    await deleteStoredReference({
      reference: submission.filePath,
      purpose: 'homework',
      owner: submission.student,
      alternateOwners: candidateOwners,
      localRoot: HOMEWORK_UPLOAD_ROOT,
    });

    await submission.deleteOne();

    const parsed = parseSessionHomeworkId(submission.homeworkId);
    if (parsed) {
      const session = await Session.findOne({
        _id: parsed.sessionId,
        student: submission.student,
      });

      const homework = session?.teacherEvaluation?.assignedHomework?.[parsed.index];
      if (homework) {
        homework.status = 'pending';
        await session.save();
      }
    }

    return res.json({ success: true, message: 'Homework submission deleted' });
  } catch (error) {
    console.error('Homework submission delete failed:', error.message);
    return res.status(500).json({ error: 'Failed to delete homework submission' });
  }
});

router.delete('/tasks/:id/submission', protect, authorize('student', 'guardian', 'admin'), async (req, res) => {
  try {
    const task = await TeacherTask.findById(req.params.id).select('student submissionFile status');
    if (!task) return res.status(404).json({ error: 'Task not found' });
    if (!task.submissionFile) return res.status(404).json({ error: 'Submission file not found' });

    if (req.user.role === 'student') {
      if (String(task.student) !== String(req.user.id)) {
        return res.status(403).json({ error: 'Not authorized to delete this submission' });
      }
      if (!['pending', 'submitted'].includes(task.status)) {
        return res.status(400).json({ error: 'Reviewed task submissions cannot be deleted' });
      }
    } else if (req.user.role === 'guardian') {
      const allowed = await canGuardianAccessChildHomework(req.user.id, task.student, { requireMinor: true });
      if (!allowed) {
        return res.status(403).json({ error: 'Not authorized to delete this submission' });
      }
      if (!['pending', 'submitted'].includes(task.status)) {
        return res.status(400).json({ error: 'Reviewed task submissions cannot be deleted' });
      }
    }

    const candidateOwners = await resolveHomeworkFileOwners(task.student, req.user.id);
    await deleteStoredReference({
      reference: task.submissionFile,
      purpose: 'homework',
      owner: task.student,
      alternateOwners: candidateOwners,
      localRoot: HOMEWORK_UPLOAD_ROOT,
    });

    task.submissionFile = '';
    task.status = 'pending';
    await task.save();

    return res.json({ success: true, message: 'Task submission deleted' });
  } catch (error) {
    console.error('Task submission delete failed:', error.message);
    return res.status(500).json({ error: 'Failed to delete task submission' });
  }
});

router.post('/:homeworkId/submit', protect, authorize('student', 'guardian'), upload.single('submission'), async (req, res) => {
  try {
    const { homeworkId } = req.params;
    const { studentId } = await resolveSubmissionStudent(req);
    const uploadOwners = Array.from(new Set([String(req.user.id), String(studentId)]));
    const directFile = req.body?.storageFile && typeof req.body.storageFile === 'object'
      ? req.body.storageFile
      : null;

    if (externalStorage && req.file) {
      return res.status(400).json({
        error: 'Direct object-storage upload is required',
        code: 'DIRECT_UPLOAD_REQUIRED'
      });
    }

    if (directFile) {
      const reference = directFile.url || directFile.pathname;
      const driver = objectStorage.getDriver();
      const validReference =
        Boolean(reference) &&
        uploadOwners.some((owner) => objectStorage.referenceMatches(reference, 'homework', owner)) &&
        ((driver !== 'vercel-blob' && driver !== 's3')
          || uploadOwners.some((owner) => objectStorage.isOwnedObjectReference(reference, 'homework', owner)));

      if (!validReference) {
        return res.status(400).json({ error: 'Invalid homework upload reference' });
      }

      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(
        reference,
        directFile.contentType,
        25 * 1024 * 1024
      );
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error, code: magicVerify.code });
      }
    }

    if (!directFile && req.file && req.file.path && fs.existsSync(req.file.path)) {
      const normalizedMime = normalizeContentType(req.file.mimetype);
      const fd = fs.openSync(req.file.path, 'r');
      const header = Buffer.alloc(64);
      const bytesRead = fs.readSync(fd, header, 0, 64, 0);
      fs.closeSync(fd);
      const magicCheck = validateMagicBytes(header.subarray(0, bytesRead), normalizedMime);
      if (!magicCheck.valid) {
        try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        return res.status(400).json({ error: 'Invalid homework file signature', code: 'INVALID_FILE_MAGIC_BYTES' });
      }
    }

    const submittedFile = directFile
      ? {
          path: directFile.url || directFile.pathname,
          originalname: directFile.name || 'submission',
          size: Number(directFile.size || 0),
          mimetype: directFile.contentType || 'application/octet-stream',
        }
      : req.file;

    if (!submittedFile) {
      if (isMockMode && !isDBConnected() || String(homeworkId).startsWith('mock-')) {
        return res.json({
          success: true,
          message: 'تم تسليم الواجب بنجاح',
          submission: {
            homeworkId,
            notes: req.body?.notes || 'تم تسليم الواجب',
            audioUrl: '/uploads/homework/mock-audio.mp3',
            fileName: 'submission.mp3',
            fileSize: 1024,
            status: 'submitted',
            submittedAt: new Date()
          }
        });
      }
      return res.status(400).json({ error: 'Please upload an audio file' });
    }

    if (!isDBConnected() || !mongoose.Types.ObjectId.isValid(studentId) || String(homeworkId).startsWith('mock-')) {
      return res.json({
        success: true,
        message: 'تم تسليم الواجب الصوتي بنجاح',
        submission: {
          homeworkId,
          audioUrl: `/uploads/homework/${path.basename(submittedFile.path)}`,
          fileName: submittedFile.originalname,
          fileSize: submittedFile.size,
          status: 'submitted',
          submittedAt: new Date()
        }
      });
    }

    if (mongoose.Types.ObjectId.isValid(homeworkId)) {
      const task = await TeacherTask.findOne({ _id: homeworkId, student: studentId });
      if (task) {
        if (task.submissionFile) {
          return res.status(409).json({
            error: 'A submission already exists. Delete it before uploading a replacement.',
            code: 'SUBMISSION_EXISTS'
          });
        }

        if (!['pending', 'submitted'].includes(task.status)) {
          return res.status(400).json({ error: 'This task no longer accepts submissions' });
        }

        task.status = 'submitted';
        task.submissionFile = submittedFile.path;
        await task.save();

        await notifyTeacherForHomeworkSubmission({
          teacherId: task.teacher,
          studentId: studentId,
          taskId: task._id,
          title: task.title,
        });

        return res.json({ success: true, message: 'تم تسليم الواجب', task });
      }
    }

    const parsed = parseSessionHomeworkId(homeworkId);
    if (parsed) {
      const session = await Session.findOne({ _id: parsed.sessionId, student: studentId });
      if (!session?.teacherEvaluation?.assignedHomework?.[parsed.index]) {
        return res.status(404).json({ error: 'Homework not found' });
      }

      const existing = await HomeworkSubmission.findOne({ homeworkId, student: studentId });
      if (existing) {
        return res.status(400).json({ error: 'تم تسليم هذا الواجب مسبقاً' });
      }

      const submission = await HomeworkSubmission.create({
        homeworkId,
        sessionId: parsed.sessionId,
        student: studentId,
        filePath: submittedFile.path,
        fileName: submittedFile.originalname,
        fileSize: submittedFile.size,
      });

      session.teacherEvaluation.assignedHomework[parsed.index].status = 'submitted';
      await session.save();

      await notifyTeacherForHomeworkSubmission({
        teacherId: session.teacher,
        studentId: studentId,
        title: session.teacherEvaluation.assignedHomework[parsed.index].description || 'واجب الحصة',
      });

      return res.json({
        success: true,
        message: 'تم تسليم الواجب بنجاح',
        submission,
      });
    }

    const sessionId = req.body.sessionId;
    if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) {
      return res.status(400).json({ error: 'Invalid homework reference' });
    }

    const ownedSession = await Session.findOne({ _id: sessionId, student: studentId }).select('_id');
    if (!ownedSession) {
      return res.status(403).json({ error: 'This session does not belong to the authenticated student' });
    }

    const submission = await HomeworkSubmission.create({
      homeworkId,
      sessionId,
      student: studentId,
      filePath: submittedFile.path,
      fileName: submittedFile.originalname,
      fileSize: submittedFile.size,
    });

    res.json({
      success: true,
      message: 'Homework submitted successfully',
      submission,
    });
  } catch (error) {
    res.status(error?.status || 400).json({
      error: safeErrorMessage(error, error?.status || 400),
      ...(error?.code ? { code: error.code } : {}),
    });
  }
});

module.exports = router;