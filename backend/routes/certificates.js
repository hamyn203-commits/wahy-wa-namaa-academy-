const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Certificate = require('../models/Certificate');
const Enrollment = require('../models/Enrollment');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const GroupCircle = require('../models/GroupCircle');
const User = require('../models/User');
const { protect, authorize } = require('../middleware/auth');
const { logAdminAction } = require('../services/adminAudit');
const { notifyUser, notifyGuardiansForStudent } = require('../utils/notify');

const ALLOWED_CERT_LANGUAGES = new Set(['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']);
const isValidObjectId = (id) => Boolean(id && mongoose.Types.ObjectId.isValid(String(id)));

// @route   POST /api/certificates/generate
// @desc    Generate a certificate for a completed course
// @access  Private
router.post('/generate', protect, async (req, res) => {
  try {
    const { enrollmentId } = req.body || {};
    if (!isValidObjectId(enrollmentId)) {
      return res.status(400).json({ error: 'Invalid enrollment ID' });
    }

    const enrollment = await Enrollment.findById(enrollmentId)
      .populate('course')
      .populate('student');

    if (!enrollment || !enrollment.course || !enrollment.student) {
      return res.status(404).json({ error: 'Enrollment not found' });
    }

    if (enrollment.student._id.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (!enrollment.course.certificate?.enabled) {
      return res.status(400).json({ error: 'Certificates are not enabled for this course' });
    }

    const completedLessonCount = Array.isArray(enrollment.progress?.completedLessons)
      ? enrollment.progress.completedLessons.length
      : 0;
    if (
      enrollment.status !== 'completed' ||
      Number(enrollment.progress?.percentage || 0) < 100 ||
      completedLessonCount === 0
    ) {
      return res.status(400).json({ error: 'Course not completed yet' });
    }

    const certificateStudentId = enrollment.student._id || enrollment.student;

    const existingCert = await Certificate.findOne({
      student: certificateStudentId,
      course: enrollment.course._id,
      status: 'active',
    });

    if (existingCert) {
      return res.status(400).json({ error: 'Certificate already exists' });
    }

    const certificateId = Certificate.generateCertificateId();
    const verificationUrl = `${process.env.FRONTEND_URL || 'https://wahy-wa-namaa-academy.vercel.app'}/verify-certificate/${certificateId}`;
    
    const qrCode = await Certificate.generateQRCode(verificationUrl);
    const language = ALLOWED_CERT_LANGUAGES.has(req.body?.language) ? req.body.language : 'ar';

    const certificate = new Certificate({
      student: certificateStudentId,
      course: enrollment.course._id,
      enrollment: enrollmentId,
      certificateId,
      qrCode,
      metadata: {
        completionDate: enrollment.completedAt,
        score: enrollment.progress.percentage,
        instructor: enrollment.course.instructor,
        duration: enrollment.progress.timeSpent
      },
      language
    });

    await certificate.save();

    enrollment.certificate = {
      issued: true,
      issuedAt: new Date(),
      certificateId,
      qrCode
    };
    await enrollment.save();

    res.status(201).json(certificate);
  } catch (error) {
    console.error('Generate certificate error:', error);
    res.status(500).json({ error: 'Failed to generate certificate' });
  }
});

// @route   GET /api/certificates/my-certificates
// @desc    Get all certificates for the current user
// @access  Private
router.get('/my-certificates', protect, async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const isDBConnected = () => mongoose.connection.readyState === 1;
    const isValidObjectId = (id) => id && mongoose.Types.ObjectId.isValid(id);

    if (!isDBConnected() || !isValidObjectId(req.user.id)) {
      return res.json([]);
    }

    const certificates = await Certificate.find({ student: req.user.id, status: 'active' })
      .populate('course', 'title slug image')
      .sort({ issuedAt: -1 });

    res.json(certificates);
  } catch (error) {
    console.error('Get certificates error:', error);
    res.status(500).json({ error: 'Failed to fetch certificates' });
  }
});

// @route   POST /api/certificates/quran/issue
// @desc    Teacher or Admin issues a verified Quran Juz or full Khatmah mastery certificate
// @access  Private (Teacher, Admin)
router.post('/quran/issue', protect, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const { studentId, kind = 'quran_juz', juzNumber, surahRange = '', notes = '', language } = req.body || {};
    if (!isValidObjectId(studentId)) {
      return res.status(400).json({ error: 'معرّف الطالب غير صالح', code: 'INVALID_STUDENT_ID' });
    }
    if (!['quran_juz', 'quran_khatmah'].includes(kind)) {
      return res.status(400).json({ error: 'نوع الشهادة غير مدعوم', code: 'INVALID_CERTIFICATE_KIND' });
    }

    const parsedJuz = kind === 'quran_khatmah' ? 0 : Number.parseInt(String(juzNumber || ''), 10);
    if (kind === 'quran_juz' && (!Number.isInteger(parsedJuz) || parsedJuz < 1 || parsedJuz > 30)) {
      return res.status(400).json({ error: 'رقم الجزء يجب أن يكون بين 1 و 30', code: 'INVALID_JUZ_NUMBER' });
    }

    const studentUser = await User.findById(studentId).select('_id name');
    if (!studentUser) {
      return res.status(404).json({ error: 'الطالب غير موجود' });
    }

    let teacherDoc = null;
    if (req.user.role === 'teacher') {
      teacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id personalInfo.fullName status isVerified');
      if (!teacherDoc) {
        return res.status(404).json({ error: 'Teacher profile not found' });
      }
      const [hasSession, hasCircle] = await Promise.all([
        Session.exists({
          teacher: teacherDoc._id,
          $or: [{ student: studentId }, { 'attendance.student': studentId }],
        }),
        GroupCircle.exists({ teacher: teacherDoc._id, students: studentId }),
      ]);
      if (!hasSession && !hasCircle) {
        return res.status(403).json({
          error: 'غير مصرح بإصدار شهادة لطالب خارج طلابك المسجلين',
          code: 'TEACHER_STUDENT_SCOPE_FORBIDDEN',
        });
      }
    }

    // Idempotent check: return existing active certificate for the same milestone
    const existing = await Certificate.findOne({
      student: studentId,
      kind,
      'quranMilestone.juzNumber': parsedJuz,
      status: 'active',
    });
    if (existing) {
      return res.json({
        success: true,
        alreadyIssued: true,
        certificate: existing,
        verifyPath: `/verify-certificate/${existing.certificateId}`,
      });
    }

    const certificateId = `WWN-QRN-${Certificate.generateCertificateId().replace(/^CERT-/, '')}`;
    const baseFrontend = (process.env.FRONTEND_URL || 'https://wahywanamaa.com').replace(/\/$/, '');
    const verificationUrl = `${baseFrontend}/verify-certificate/${certificateId}`;
    const qrCode = await Certificate.generateQRCode(verificationUrl);
    const certLang = ALLOWED_CERT_LANGUAGES.has(language) ? language : 'ar';

    const titleAr = kind === 'quran_khatmah'
      ? 'شهادة إتمام وإتقان ختم القرآن الكريم كاملاً'
      : `شهادة إتقان وحفظ الجزء (${parsedJuz}) من القرآن الكريم`;
    const titleEn = kind === 'quran_khatmah'
      ? 'Certificate of Complete Quran Khatmah Mastery'
      : `Certificate of Quran Memorization Mastery — Juz ${parsedJuz}`;
    const teacherName = String(teacherDoc?.personalInfo?.fullName || req.user.name || 'المعلم').trim().slice(0, 140);

    const certificate = new Certificate({
      kind,
      student: studentId,
      certificateId,
      qrCode,
      language: certLang,
      template: kind === 'quran_khatmah' ? 'khatmah' : 'quran_juz',
      quranMilestone: {
        juzNumber: parsedJuz,
        titleAr,
        titleEn,
        surahRange: String(surahRange || '').trim().slice(0, 200),
        notes: String(notes || '').trim().slice(0, 500),
        teacherName,
      },
      metadata: {
        completionDate: new Date(),
        score: 100,
        instructor: teacherDoc?._id || undefined,
      },
    });
    await certificate.save();

    try {
      const payload = {
        type: 'certificate-issued',
        title: {
          ar: kind === 'quran_khatmah' ? 'مبارك! صدرت شهادة ختم القرآن الكريم 🏅' : `مبارك! صدرت شهادة إتقان الجزء ${parsedJuz} 🏅`,
          en: kind === 'quran_khatmah' ? 'Quran Khatmah Certificate Issued 🏅' : `Juz ${parsedJuz} Mastery Certificate Issued 🏅`,
        },
        message: {
          ar: `اعتمد المعلم ${teacherName} ${titleAr} للطالب ${studentUser.name}.`,
          en: `${teacherName} issued ${titleEn} for ${studentUser.name}.`,
        },
        data: {
          certificateId,
          actionUrl: `/verify-certificate/${certificateId}`,
        },
        priority: 'high',
      };
      await notifyUser(studentId, payload);
      await notifyGuardiansForStudent(studentId, {
        ...payload,
        data: {
          ...payload.data,
          metadata: { studentId: String(studentId), certificateId },
        },
      });
    } catch {
      // Non-blocking notification
    }

    return res.status(201).json({
      success: true,
      alreadyIssued: false,
      certificate,
      verifyPath: `/verify-certificate/${certificateId}`,
    });
  } catch (error) {
    console.error('Issue Quran certificate error:', error);
    return res.status(500).json({ error: 'تعذر إصدار الشهادة حالياً' });
  }
});

// @route   GET /api/certificates/verify/:certificateId
router.get('/verify/:certificateId', async (req, res) => {
  try {
    const certificate = await Certificate.findOne({ certificateId: req.params.certificateId })
      .populate('student', 'name')
      .populate('course', 'title');

    if (!certificate) {
      return res.status(404).json({ valid: false, error: 'Certificate not found' });
    }

    const verification = certificate.verify();
    const isQuran = certificate.kind && certificate.kind !== 'course';
    res.json({
      valid: verification.valid,
      reason: verification.reason || null,
      certificate: {
        id: certificate.certificateId,
        kind: certificate.kind || 'course',
        studentName: certificate.student?.name || '',
        courseTitle: isQuran
          ? {
              ar: certificate.quranMilestone?.titleAr || '',
              en: certificate.quranMilestone?.titleEn || '',
            }
          : (certificate.course?.title || null),
        quranMilestone: isQuran ? certificate.quranMilestone : null,
        issuedAt: certificate.issuedAt,
        status: certificate.status,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to verify certificate' });
  }
});

// @route   GET /api/certificates/:certificateId
// @desc    Get a specific certificate by ID
// @access  Public
router.get('/:certificateId', async (req, res) => {
  try {
    const certificate = await Certificate.findOne({ certificateId: req.params.certificateId })
      .populate('student', 'name')
      .populate('course', 'title slug')
      .populate('metadata.instructor', 'name personalInfo.fullName');

    if (!certificate) {
      return res.status(404).json({ error: 'Certificate not found' });
    }

    const verification = certificate.verify();
    const isQuran = certificate.kind && certificate.kind !== 'course';
    const instructorName =
      certificate.quranMilestone?.teacherName
      || certificate.metadata?.instructor?.personalInfo?.fullName
      || certificate.metadata?.instructor?.name
      || '';

    res.json({
      certificate: {
        certificateId: certificate.certificateId,
        kind: certificate.kind || 'course',
        student: certificate.student ? { name: certificate.student.name } : null,
        course: isQuran
          ? {
              title: {
                ar: certificate.quranMilestone?.titleAr || '',
                en: certificate.quranMilestone?.titleEn || '',
              },
              slug: '',
            }
          : certificate.course
            ? {
                title: certificate.course.title,
                slug: certificate.course.slug,
              }
            : null,
        quranMilestone: isQuran ? certificate.quranMilestone : null,
        qrCode: certificate.qrCode,
        issuedAt: certificate.issuedAt,
        status: certificate.status,
        language: certificate.language,
        metadata: {
          completionDate: certificate.metadata?.completionDate,
          score: certificate.metadata?.score,
          instructor: instructorName ? { name: instructorName } : null,
          duration: certificate.metadata?.duration,
        },
      },
      verification
    });
  } catch (error) {
    console.error('Get certificate error:', error);
    res.status(500).json({ error: 'Failed to fetch certificate' });
  }
});

// @route   PUT /api/certificates/:id/revoke
// @desc    Revoke a certificate (Admin only)
// @access  Private (Admin)
router.put('/:id/revoke', protect, authorize('admin'), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid certificate ID' });
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    const certificate = await Certificate.findById(req.params.id);

    if (!certificate) {
      return res.status(404).json({ error: 'Certificate not found' });
    }

    await certificate.revoke(reason);
    await logAdminAction({
      req,
      action: 'certificate.revoked',
      entityType: 'certificate',
      entityId: certificate._id,
      metadata: { certificateId: certificate.certificateId, reason },
    }).catch(() => {});

    res.json({ message: 'Certificate revoked successfully', certificate });
  } catch (error) {
    console.error('Revoke certificate error:', error);
    res.status(500).json({ error: 'Failed to revoke certificate' });
  }
});

// @route   DELETE /api/certificates/:id
// @desc    Delete a certificate (Admin only)
// @access  Private (Admin)
router.delete('/:id', protect, authorize('admin'), async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid certificate ID' });
    }
    const certificate = await Certificate.findById(req.params.id);

    if (!certificate) {
      return res.status(404).json({ error: 'Certificate not found' });
    }

    const certMeta = { certificateId: certificate.certificateId, student: String(certificate.student || '') };
    await certificate.deleteOne();
    await logAdminAction({
      req,
      action: 'certificate.deleted',
      entityType: 'certificate',
      entityId: req.params.id,
      metadata: certMeta,
    }).catch(() => {});

    res.json({ message: 'Certificate deleted successfully' });
  } catch (error) {
    console.error('Delete certificate error:', error);
    res.status(500).json({ error: 'Failed to delete certificate' });
  }
});

// @route   POST /api/certificates/batch-generate
// @desc    Generate certificates in batch for all completed courses
// @access  Private
router.post('/batch-generate', protect, async (req, res) => {
  try {
    const enrollments = await Enrollment.find({
      student: req.user.id,
      status: 'completed',
      'certificate.issued': { $ne: true }
    }).populate('course');

    if (!enrollments.length) {
      return res.json({ message: 'No new certificates to generate', certificates: [] });
    }

    const generated = [];
    const language = ALLOWED_CERT_LANGUAGES.has(req.body?.language) ? req.body.language : 'ar';

    for (const enrollment of enrollments) {
      const completedLessonCount = Array.isArray(enrollment.progress?.completedLessons)
        ? enrollment.progress.completedLessons.length
        : 0;
      if (
        !enrollment.course ||
        !enrollment.course.certificate?.enabled ||
        Number(enrollment.progress?.percentage || 0) < 100 ||
        completedLessonCount === 0
      ) {
        continue;
      }

      const existingCert = await Certificate.findOne({
        student: req.user.id,
        course: enrollment.course._id,
        status: 'active',
      });

      if (existingCert) {
        enrollment.certificate = {
          issued: true,
          issuedAt: existingCert.issuedAt || new Date(),
          certificateId: existingCert.certificateId,
          qrCode: existingCert.qrCode
        };
        await enrollment.save();
        generated.push(existingCert);
        continue;
      }

      const certificateId = Certificate.generateCertificateId();
      const verificationUrl = `${process.env.FRONTEND_URL || 'https://wahy-wa-namaa-academy.vercel.app'}/verify-certificate/${certificateId}`;
      const qrCode = await Certificate.generateQRCode(verificationUrl);

      const certificate = new Certificate({
        student: req.user.id,
        course: enrollment.course._id,
        enrollment: enrollment._id,
        certificateId,
        qrCode,
        metadata: {
          completionDate: enrollment.completedAt || new Date(),
          score: enrollment.progress.percentage || 100,
          instructor: enrollment.course.instructor,
          duration: enrollment.progress.timeSpent || 0
        },
        language
      });

      await certificate.save();

      enrollment.certificate = {
        issued: true,
        issuedAt: new Date(),
        certificateId,
        qrCode
      };
      await enrollment.save();

      generated.push(certificate);
    }

    res.status(201).json({
      message: `Successfully generated ${generated.length} certificate(s)`,
      certificates: generated
    });
  } catch (error) {
    console.error('Batch generate certificates error:', error);
    res.status(500).json({ error: 'Failed to generate batch certificates' });
  }
});

module.exports = router;
