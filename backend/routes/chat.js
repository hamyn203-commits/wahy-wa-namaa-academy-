'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { createScopedRateLimiter } = require('../middleware/userRateLimit');
const { safeErrorMessage } = require('../utils/safeError');
const { inspectChatSafety } = require('../utils/chatSafety');
const { validateMagicBytes } = require('../utils/magicBytes');
const { PURPOSES, normalizeContentType, validateUploadMetadata } = require('../config/uploadPolicy');
const objectStorage = require('../services/objectStorage');
const { translateBatch, SUPPORTED } = require('../services/translateService');
const { doesTeacherOwnStudent } = require('../utils/teacherStudentScope');
const { canAccessSession } = require('../utils/sessionChatAccess');
const { logAdminAction } = require('../services/adminAudit');

const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ChatMessage = require('../models/ChatMessage');
const Teacher = require('../models/Teacher');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const GroupCircle = require('../models/GroupCircle');
const Session = require('../models/Session');

const {
  ALLOWED_REACTIONS,
  isValidId,
  strId,
  sanitizeWaveform,
  defaultPreviewText,
  ensureDirectConversation,
  ensureGroupCircleConversation,
  ensureTeacherChannelConversation,
  ensureGuardianTeacherConversation,
  ensureUserConversations,
  canViewerSeeMessage,
  presentMessage,
  broadcastConversationEvent,
  dispatchChatNotifications,
  clearConversationNotifications,
  getTotalUnreadCount,
} = require('../services/chatService');

const router = express.Router();

const CHAT_AUDIO_ROOT = path.resolve(process.cwd(), 'uploads', 'chat-audio');
const CHAT_MEDIA_ROOT = path.resolve(process.cwd(), 'uploads', 'chat-media');

const SAFE_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
]);

const SAFE_MEDIA_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'application/pdf',
]);

function canonicalAudioMime(rawMime) {
  const normalized = normalizeContentType(rawMime);
  if (normalized === 'audio/m4a' || normalized === 'audio/x-m4a') return 'audio/mp4';
  return normalized;
}

const multipartVoiceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.floor(3.5 * 1024 * 1024) },
  fileFilter: (_req, file, cb) => {
    const mime = canonicalAudioMime(file.mimetype);
    if (SAFE_AUDIO_MIMES.has(mime)) cb(null, true);
    else cb(new Error('صيغة الملف الصوتي غير مدعومة'));
  },
});

const multipartMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.floor(3.5 * 1024 * 1024) },
  fileFilter: (_req, file, cb) => {
    const mime = normalizeContentType(file.mimetype);
    if (SAFE_MEDIA_MIMES.has(mime)) cb(null, true);
    else cb(new Error('صيغة المرفق غير مدعومة'));
  },
});

async function storeChatBinary({ buffer, originalname, contentType, ownerId, bucket }) {
  const driver = objectStorage.getDriver();
  const safeExt = path.extname(String(originalname || '')).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
  const key = objectStorage.createObjectKey(`uploads/${bucket}/${String(ownerId)}`, `item${safeExt}`);

  if (driver === 'vercel-blob') {
    const { put } = require('@vercel/blob');
    const result = await put(key, buffer, {
      access: 'private',
      contentType,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      addRandomSuffix: false,
    });
    return result.url;
  }

  if (driver === 's3') {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const client = objectStorage.getS3Client();
    await client.send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    }));
    const endpoint = String(process.env.S3_PUBLIC_URL || process.env.S3_ENDPOINT || '').replace(/\/+$/, '');
    return endpoint ? `${endpoint}/${key}` : key;
  }

  const rootDir = bucket === 'chat-media' ? CHAT_MEDIA_ROOT : CHAT_AUDIO_ROOT;
  if (!fs.existsSync(rootDir)) {
    fs.mkdirSync(rootDir, { recursive: true });
  }
  const filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${safeExt}`;
  const fullPath = path.join(rootDir, filename);
  fs.writeFileSync(fullPath, buffer);
  return fullPath;
}

const sendMessageLimiter = createScopedRateLimiter({
  windowMs: 60 * 1000,
  max: 45,
  scope: 'chat-send',
  message: 'Too many messages sent. Please wait a moment.',
});

const typingLimiter = createScopedRateLimiter({
  windowMs: 60 * 1000,
  max: 90,
  scope: 'chat-typing',
  message: 'Too many typing events.',
});

router.use(protect);

async function loadAuthorizedConversation(req, res, { requireSend = false } = {}) {
  const convId = String(req.params.id || '').trim();
  if (!isValidId(convId)) {
    res.status(400).json({ error: 'معرّف المحادثة غير صالح' });
    return null;
  }

  const conversation = await Conversation.findById(convId);
  if (!conversation || !conversation.isActive) {
    res.status(404).json({ error: 'المحادثة غير موجودة' });
    return null;
  }

  let member = await ConversationMember.findOne({
    conversation: conversation._id,
    user: req.user.id,
  });

  // OPS-01: administrative oversight must never be silent and must never be able to write.
  // An admin who is not a real participant gets a read-only supervision membership, and the
  // access itself is recorded. If the audit record cannot be written, access is refused.
  let supervisionMember = null;
  if (!member && req.user.role === 'admin') {
    try {
      supervisionMember = await ConversationMember.create({
        conversation: conversation._id,
        user: req.user.id,
        role: 'admin',
        canSend: false,
        supervisionOnly: true,
      });
      const auditEntry = await logAdminAction({
        req,
        action: 'chat.supervision.accessed',
        entityType: 'conversation',
        entityId: String(conversation._id),
        reason: 'إشراف إداري على محادثة — وصول للقراءة فقط',
        metadata: {
          conversationType: conversation.type,
          readOnly: true,
          canSend: false,
        },
      });
      if (!auditEntry && mongoose.connection.readyState === 1) {
        const auditRequired = new Error('Supervisory access audit record could not be written');
        auditRequired.code = 'AUDIT_LOG_REQUIRED';
        throw auditRequired;
      }
      member = supervisionMember;
    } catch (supervisionError) {
      if (supervisionMember) {
        await ConversationMember.deleteOne({ _id: supervisionMember._id }).catch(() => {});
      }
      res.status(500).json({
        error: 'تعذر تسجيل الوصول الإشرافي إلى المحادثة، ولم يُمنح الوصول.',
        code: 'CHAT_SUPERVISION_AUDIT_REQUIRED',
      });
      return null;
    }
  }

  if (!member) {
    res.status(403).json({ error: 'غير مصرح لك بالوصول لهذه المحادثة', code: 'CHAT_ACCESS_DENIED' });
    return null;
  }

  if (requireSend) {
    if (member.supervisionOnly === true) {
      res.status(403).json({
        error: 'الوصول الإشرافي للقراءة فقط — لا يمكنك الإرسال في محادثة لست طرفاً فيها',
        code: 'CHAT_SEND_FORBIDDEN',
      });
      return null;
    }

    if (!member.canSend || member.role === 'guardian_observer') {
      res.status(403).json({
        error: member.role === 'guardian_observer'
          ? 'وضع متابعة ولي الأمر للقراءة والاطمئنان فقط — للتواصل مع المعلم افتح محادثة ولي الأمر المباشرة'
          : 'الإرسال غير متاح لك في هذه المحادثة حالياً',
        code: 'CHAT_SEND_FORBIDDEN',
      });
      return null;
    }

    if (conversation.chatPolicy === 'locked' && member.role !== 'teacher' && member.role !== 'admin') {
      res.status(409).json({
        error: 'المحادثة مغلقة مؤقتاً من قِبل المعلم للتركيز في التلاوة',
        code: 'CHAT_POLICY_LOCKED',
      });
      return null;
    }
  }

  return { conversation, member };
}

async function computePeerWatermarks(conversationId, viewerId) {
  const others = await ConversationMember.find({
    conversation: conversationId,
    user: { $ne: viewerId },
    role: { $ne: 'guardian_observer' },
  })
    .select('lastDeliveredSeq lastReadSeq')
    .lean();

  let peerDeliveredSeq = 0;
  let peerReadSeq = 0;
  for (const m of others || []) {
    if ((m.lastDeliveredSeq || 0) > peerDeliveredSeq) peerDeliveredSeq = m.lastDeliveredSeq;
    if ((m.lastReadSeq || 0) > peerReadSeq) peerReadSeq = m.lastReadSeq;
  }
  return { peerDeliveredSeq, peerReadSeq };
}

async function formatConversationSummary(conv, member, { teachersMap, usersMap, circlesMap }) {
  const teacherDoc = teachersMap.get(strId(conv.teacher));
  const teacherUserDoc = usersMap.get(strId(conv.teacherUser));
  const studentDoc = conv.student ? usersMap.get(strId(conv.student)) : null;
  const guardianDoc = conv.guardian ? usersMap.get(strId(conv.guardian)) : null;
  const circleDoc = conv.circle ? circlesMap.get(strId(conv.circle)) : null;

  const teacherDisplayName =
    teacherDoc?.personalInfo?.fullName || teacherUserDoc?.name || 'المعلم';
  const teacherAvatar =
    teacherDoc?.media?.profilePhoto || teacherUserDoc?.avatar || '';

  let displayTitleAr = '';
  let displayTitleEn = '';
  let subtitleAr = '';
  let subtitleEn = '';
  let avatar = '';
  let folder = 'direct';

  if (conv.type === 'group_circle') {
    folder = 'circle';
    const cName = circleDoc?.name || conv.title?.ar || 'حلقة قرآنية';
    displayTitleAr = cName;
    displayTitleEn = conv.title?.en || cName;
    const count = Array.isArray(circleDoc?.students) ? circleDoc.students.length : 0;
    subtitleAr = `حلقة جماعية • ${teacherDisplayName}${count ? ` • ${count} طلاب` : ''}`;
    subtitleEn = `Group Circle • ${teacherDisplayName}`;
    avatar = teacherAvatar;
  } else if (conv.type === 'teacher_channel') {
    folder = 'channel';
    displayTitleAr = conv.title?.ar || `قناة الشيخ ${teacherDisplayName}`;
    displayTitleEn = conv.title?.en || `${teacherDisplayName} Channel`;
    subtitleAr = 'قناة الفوائد والتنبيهات العامة';
    subtitleEn = 'Teacher Broadcast Channel';
    avatar = teacherAvatar;
  } else if (conv.type === 'guardian_teacher') {
    folder = 'guardian';
    if (member.role === 'teacher') {
      displayTitleAr = `ولي أمر ${studentDoc?.name || 'طالب'}${guardianDoc?.name ? ` (${guardianDoc.name})` : ''}`;
      displayTitleEn = `Guardian of ${studentDoc?.name || 'Student'}`;
      subtitleAr = 'تواصل مباشر مع ولي الأمر';
      subtitleEn = 'Direct Guardian Thread';
      avatar = guardianDoc?.avatar || '';
    } else {
      displayTitleAr = teacherDisplayName;
      displayTitleEn = teacherDisplayName;
      subtitleAr = `بخصوص الطالب: ${studentDoc?.name || ''}`;
      subtitleEn = `Regarding: ${studentDoc?.name || 'Student'}`;
      avatar = teacherAvatar;
    }
  } else {
    // direct
    folder = member.role === 'guardian_observer' ? 'guardian' : 'direct';
    if (member.role === 'teacher') {
      displayTitleAr = studentDoc?.name || 'طالب';
      displayTitleEn = studentDoc?.name || 'Student';
      subtitleAr = 'محادثة طالب (١-لـ-١)';
      subtitleEn = '1-on-1 Student Chat';
      avatar = studentDoc?.avatar || '';
    } else if (member.role === 'guardian_observer') {
      displayTitleAr = `${studentDoc?.name || 'الابن'} ↔ ${teacherDisplayName}`;
      displayTitleEn = `${studentDoc?.name || 'Child'} ↔ ${teacherDisplayName}`;
      subtitleAr = '🛡️ متابعة ولي الأمر (قراءة فقط)';
      subtitleEn = 'Guardian Observer (Read-only)';
      avatar = teacherAvatar;
    } else {
      displayTitleAr = teacherDisplayName;
      displayTitleEn = teacherDisplayName;
      subtitleAr = 'معلمك المعتمد • تواصل مستمر';
      subtitleEn = 'Your Assigned Tutor';
      avatar = teacherAvatar;
    }
  }

  let preview = conv.lastMessagePreview || null;
  if (
    preview?.seq &&
    preview.recipientScope === 'teacher_only' &&
    member.role === 'student' &&
    strId(preview.sender) !== strId(member.user)
  ) {
    preview = null;
  }

  const rawUnread = Math.max(0, Number(conv.lastSeq || 0) - Number(member.lastReadSeq || 0));
  const unreadCount = member.role === 'guardian_observer' ? 0 : rawUnread;

  return {
    _id: conv._id,
    type: conv.type,
    folder,
    chatPolicy: conv.chatPolicy || 'everyone',
    title: { ar: displayTitleAr, en: displayTitleEn },
    subtitle: { ar: subtitleAr, en: subtitleEn },
    avatar,
    teacherId: strId(conv.teacher),
    studentId: conv.student ? strId(conv.student) : null,
    studentName: studentDoc?.name || '',
    circleId: conv.circle ? strId(conv.circle) : null,
    myRole: member.role,
    canSend: Boolean(member.canSend && (conv.chatPolicy !== 'locked' || member.role === 'teacher' || member.role === 'admin')),
    isPinned: Boolean(member.isPinned),
    isArchived: Boolean(member.isArchived),
    isMuted: Boolean(member.mutedUntil && new Date(member.mutedUntil) > new Date()),
    autoTranslate: Boolean(member.autoTranslate),
    draftText: member.draftText || '',
    lastSeq: conv.lastSeq || 0,
    lastReadSeq: member.lastReadSeq || 0,
    unreadCount,
    pinnedMessages: conv.pinnedMessages || [],
    lastMessageAt: conv.lastMessageAt || conv.updatedAt,
    lastMessagePreview: preview?.seq
      ? {
          seq: preview.seq,
          senderId: strId(preview.sender),
          senderName: preview.senderName || '',
          isMe: strId(preview.sender) === strId(member.user),
          kind: preview.kind || 'text',
          text: preview.text || '',
          createdAt: preview.createdAt || conv.lastMessageAt,
        }
      : null,
  };
}

// @route   GET /api/chat/unread-count
// @desc    Fast O(1) watermark unread counter for navbar, dashboard tabs & mobile tab badges
router.get('/unread-count', async (req, res) => {
  try {
    const totalUnread = await getTotalUnreadCount(req.user.id);
    return res.json({ totalUnread });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/chat/conversations
// @desc    Unified WhatsApp/Telegram-grade conversation inbox
router.get('/conversations', async (req, res) => {
  try {
    if (req.query.ensure !== 'false') {
      await ensureUserConversations(req.user.id, req.user.role);
    }

    const includeArchived = req.query.archived === 'true';
    const folderFilter = String(req.query.folder || 'all').trim().toLowerCase();
    const searchQ = String(req.query.q || '').trim().toLowerCase();

    const memberships = await ConversationMember.find({
      user: req.user.id,
      isArchived: includeArchived ? true : { $ne: true },
    })
      .sort({ isPinned: -1, updatedAt: -1 })
      .limit(120)
      .lean();

    if (!memberships.length) {
      return res.json({ conversations: [], totalUnread: 0 });
    }

    const convIds = memberships.map((m) => m.conversation);
    const conversations = await Conversation.find({
      _id: { $in: convIds },
      isActive: true,
    }).lean();

    const convMap = new Map(conversations.map((c) => [strId(c._id), c]));

    const teacherIds = new Set();
    const userIds = new Set();
    const circleIds = new Set();

    for (const c of conversations) {
      if (c.teacher) teacherIds.add(strId(c.teacher));
      if (c.teacherUser) userIds.add(strId(c.teacherUser));
      if (c.student) userIds.add(strId(c.student));
      if (c.guardian) userIds.add(strId(c.guardian));
      if (c.circle) circleIds.add(strId(c.circle));
    }

    // Never select email, phone, or whatsappPhone on peer User records (safeguarding rule).
    const [teachers, users, circles] = await Promise.all([
      teacherIds.size
        ? Teacher.find({ _id: { $in: [...teacherIds] } })
            .select('_id user personalInfo.fullName media.profilePhoto')
            .lean()
        : [],
      userIds.size
        ? User.find({ _id: { $in: [...userIds] } })
            .select('_id name avatar role preferences.language')
            .lean()
        : [],
      circleIds.size
        ? GroupCircle.find({ _id: { $in: [...circleIds] } })
            .select('_id name students track level status')
            .lean()
        : [],
    ]);

    const teachersMap = new Map((teachers || []).map((t) => [strId(t._id), t]));
    const usersMap = new Map((users || []).map((u) => [strId(u._id), u]));
    const circlesMap = new Map((circles || []).map((c) => [strId(c._id), c]));

    let summaries = [];
    let totalUnread = 0;

    for (const m of memberships) {
      const conv = convMap.get(strId(m.conversation));
      if (!conv) continue;
      const summary = await formatConversationSummary(conv, m, {
        teachersMap,
        usersMap,
        circlesMap,
      });
      totalUnread += summary.unreadCount;
      summaries.push(summary);
    }

    summaries.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      const aHasMsg = Boolean(a.lastMessagePreview);
      const bHasMsg = Boolean(b.lastMessagePreview);
      if (aHasMsg !== bHasMsg) return aHasMsg ? -1 : 1;
      return new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime();
    });

    if (folderFilter === 'unread') {
      summaries = summaries.filter((s) => s.unreadCount > 0);
    } else if (['direct', 'circle', 'channel', 'guardian'].includes(folderFilter)) {
      summaries = summaries.filter((s) => s.folder === folderFilter);
    }

    if (searchQ) {
      summaries = summaries.filter((s) => (
        s.title.ar.toLowerCase().includes(searchQ) ||
        s.title.en.toLowerCase().includes(searchQ) ||
        (s.lastMessagePreview?.text || '').toLowerCase().includes(searchQ)
      ));
    }

    return res.json({
      conversations: summaries,
      totalUnread,
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/chat/conversations/by-session/:sessionId
// @desc    Resolve persistent conversation for any 1-on-1 or group_circle session
router.get('/conversations/by-session/:sessionId', async (req, res) => {
  try {
    const sessionId = String(req.params.sessionId || '').trim();
    if (!isValidId(sessionId)) {
      return res.status(400).json({ error: 'معرّف الحصة غير صالح' });
    }

    const session = await Session.findById(sessionId).lean();
    if (!session) return res.status(404).json({ error: 'الحصة غير موجودة' });

    const allowed = await canAccessSession(session, req.user.id, req.user.role, { allowGuardianRead: true });
    if (!allowed) {
      return res.status(403).json({ error: 'غير مصرح لك بالوصول لمحادثة هذه الحصة' });
    }

    const teacherDoc = await Teacher.findById(session.teacher)
      .select('_id user personalInfo.fullName media.profilePhoto')
      .lean();
    if (!teacherDoc) {
      return res.status(404).json({ error: 'ملف المعلم غير موجود' });
    }

    let conversation = null;
    if (session.type === 'group_circle' && session.circle) {
      const circleDoc = await GroupCircle.findById(session.circle)
        .select('_id name teacher students status')
        .lean();
      if (circleDoc) {
        conversation = await ensureGroupCircleConversation(circleDoc, teacherDoc);
      }
    } else if (session.student) {
      conversation = await ensureDirectConversation({
        teacherDoc,
        studentId: session.student,
      });
    }

    if (!conversation) {
      return res.status(404).json({ error: 'تعذر فتح المحادثة المرتبطة بالحصة' });
    }

    return res.json({ conversationId: strId(conversation._id) });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/open
// @desc    Open or create an authorized conversation (direct, guardian_teacher, circle, channel)
router.post('/conversations/open', async (req, res) => {
  try {
    const {
      type = 'direct',
      teacherId,
      studentId,
      circleId,
    } = req.body || {};

    if (type === 'group_circle') {
      if (!isValidId(circleId)) return res.status(400).json({ error: 'معرّف الحلقة غير صالح' });
      const circleDoc = await GroupCircle.findById(circleId).lean();
      if (!circleDoc) return res.status(404).json({ error: 'الحلقة غير موجودة' });
      const teacherDoc = await Teacher.findById(circleDoc.teacher).select('_id user personalInfo.fullName').lean();
      if (!teacherDoc) return res.status(404).json({ error: 'المعلم غير موجود' });

      const isTeacherOwner = req.user.role === 'teacher' && strId(teacherDoc.user) === strId(req.user.id);
      const isEnrolledStudent = req.user.role === 'student' && (circleDoc.students || []).some((s) => strId(s) === strId(req.user.id));
      if (!isTeacherOwner && !isEnrolledStudent && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'غير مصرح لك بدخول محادثة هذه الحلقة' });
      }
      const conv = await ensureGroupCircleConversation(circleDoc, teacherDoc);
      return res.status(200).json({ conversationId: strId(conv._id) });
    }

    if (type === 'guardian_teacher') {
      if (req.user.role !== 'guardian' && req.user.role !== 'teacher' && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'غير مصرح بفتح محادثة ولي الأمر' });
      }
      const resolvedGuardianUserId = req.user.role === 'guardian' ? req.user.id : req.body?.guardianUserId;
      let teacherDoc = null;
      if (req.user.role === 'teacher') {
        teacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id user personalInfo.fullName').lean();
      } else {
        if (!isValidId(teacherId)) {
          return res.status(400).json({ error: 'بيانات محادثة ولي الأمر غير مكتملة' });
        }
        teacherDoc = await Teacher.findById(teacherId).select('_id user personalInfo.fullName').lean();
      }
      if (!teacherDoc || !isValidId(studentId) || !isValidId(resolvedGuardianUserId)) {
        return res.status(400).json({ error: 'بيانات محادثة ولي الأمر غير مكتملة' });
      }
      const guardian = await Guardian.findOne({
        user: resolvedGuardianUserId,
        isActive: { $ne: false },
        'children.student': studentId,
      }).lean();
      if (!guardian) {
        return res.status(403).json({ error: 'هذا الطالب غير مرتبط بحساب ولي الأمر' });
      }
      if (req.user.role !== 'admin' && !(await doesTeacherOwnStudent(teacherDoc._id, studentId))) {
        return res.status(403).json({ error: 'لا توجد علاقة دراسية معتمدة بين المعلم والطالب' });
      }
      const conv = await ensureGuardianTeacherConversation({
        teacherDoc,
        guardianUserId: resolvedGuardianUserId,
        studentId,
      });
      return res.status(200).json({ conversationId: strId(conv._id) });
    }

    // Default: direct Teacher <-> Student
    let targetTeacherDoc = null;
    let targetStudentId = null;

    if (req.user.role === 'teacher') {
      targetTeacherDoc = await Teacher.findOne({ user: req.user.id }).select('_id user personalInfo.fullName').lean();
      targetStudentId = studentId;
    } else if (req.user.role === 'student') {
      if (!isValidId(teacherId)) return res.status(400).json({ error: 'معرّف المعلم غير صالح' });
      targetTeacherDoc = await Teacher.findById(teacherId).select('_id user personalInfo.fullName').lean();
      targetStudentId = req.user.id;
    } else if (req.user.role === 'admin') {
      if (!isValidId(teacherId) || !isValidId(studentId)) {
        return res.status(400).json({ error: 'حدد المعلم والطالب لفتح المحادثة' });
      }
      targetTeacherDoc = await Teacher.findById(teacherId).select('_id user personalInfo.fullName').lean();
      targetStudentId = studentId;
    } else {
      return res.status(403).json({ error: 'غير مصرح بفتح هذه المحادثة' });
    }

    if (!targetTeacherDoc || !isValidId(targetStudentId)) {
      return res.status(404).json({ error: 'تعذر العثور على أطراف المحادثة' });
    }

    if (req.user.role !== 'admin') {
      const owns = await doesTeacherOwnStudent(targetTeacherDoc._id, targetStudentId);
      if (!owns) {
        return res.status(403).json({
          error: 'المحادثة متاحة فقط بين الطالب ومعلمه المعتمد في الأكاديمية',
          code: 'TEACHER_STUDENT_SCOPE_VIOLATION',
        });
      }
    }

    const conv = await ensureDirectConversation({
      teacherDoc: targetTeacherDoc,
      studentId: targetStudentId,
    });
    return res.status(200).json({ conversationId: strId(conv._id) });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/chat/starred
// @desc    Starred messages ("كشكول الفوائد القرآنية")
router.get('/starred', async (req, res) => {
  try {
    const memberships = await ConversationMember.find({ user: req.user.id })
      .select('conversation role')
      .lean();
    if (!memberships.length) return res.json({ messages: [] });

    const roleByConv = new Map(memberships.map((m) => [strId(m.conversation), m.role]));
    const convIds = memberships.map((m) => m.conversation);
    const conversations = await Conversation.find({ _id: { $in: convIds } }).lean();
    const convMap = new Map(conversations.map((c) => [strId(c._id), c]));

    const starred = await ChatMessage.find({
      conversation: { $in: convIds },
      starredBy: req.user.id,
      deletedForEveryoneAt: null,
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const viewerLang = String(req.query.lang || req.user.preferences?.language || 'ar');
    const out = [];
    for (const msg of starred) {
      const cid = strId(msg.conversation);
      const role = roleByConv.get(cid) || 'student';
      const conv = convMap.get(cid);
      if (!canViewerSeeMessage(msg, req.user.id, role, conv)) continue;
      out.push(presentMessage(msg, { viewerId: req.user.id, viewerLang, conversationId: cid }));
    }

    return res.json({ messages: out });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/chat/conversations/:id/messages
// @desc    Fetch messages with delta sync (?afterSeq) or cursor pagination (?beforeSeq)
router.get('/conversations/:id/messages', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;

    const afterSeq = req.query.afterSeq !== undefined ? Number(req.query.afterSeq) : null;
    const beforeSeq = req.query.beforeSeq !== undefined ? Number(req.query.beforeSeq) : null;
    const kindFilter = String(req.query.kind || '').trim();
    const searchQ = String(req.query.q || '').trim();
    const limit = Math.min(80, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));

    const filter = { conversation: conversation._id };
    if (member.role === 'student') {
      filter.$or = [
        { recipientScope: { $ne: 'teacher_only' } },
        { sender: new mongoose.Types.ObjectId(String(req.user.id)) },
      ];
    }

    if (Number.isFinite(afterSeq) && afterSeq >= 0) {
      filter.seq = { $gt: afterSeq };
    } else if (Number.isFinite(beforeSeq) && beforeSeq > 0) {
      filter.seq = { $lt: beforeSeq };
    }

    if (kindFilter && ['text', 'voice', 'image', 'video', 'pdf', 'ayah_card', 'homework_card', 'session_summary'].includes(kindFilter)) {
      filter.kind = kindFilter;
    }

    if (searchQ) {
      const escaped = searchQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80);
      filter.text = { $regex: escaped, $options: 'i' };
      filter.deletedForEveryoneAt = null;
    }

    const isForwardDelta = Number.isFinite(afterSeq) && afterSeq >= 0;
    const rawRows = await ChatMessage.find(filter)
      .sort({ seq: isForwardDelta ? 1 : -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = rawRows.length > limit;
    const slice = rawRows.slice(0, limit);
    const ordered = isForwardDelta ? slice : slice.reverse();

    if (
      member.role !== 'guardian_observer' &&
      conversation.lastSeq > (member.lastDeliveredSeq || 0)
    ) {
      await ConversationMember.updateOne(
        { _id: member._id, lastDeliveredSeq: { $lt: conversation.lastSeq } },
        { $set: { lastDeliveredSeq: conversation.lastSeq } }
      );
      const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
      broadcastConversationEvent(
        conversation,
        members,
        {
          type: 'chat:receipt',
          userId: strId(req.user.id),
          deliveredSeq: conversation.lastSeq,
          readSeq: member.lastReadSeq || 0,
        },
        { excludeUserId: req.user.id }
      ).catch(() => {});
    }

    const { peerDeliveredSeq, peerReadSeq } = await computePeerWatermarks(conversation._id, req.user.id);
    const viewerLang = String(req.query.lang || req.user.preferences?.language || 'ar');

    const presented = ordered
      .filter((m) => canViewerSeeMessage(m, req.user.id, member.role, conversation))
      .map((m) => presentMessage(m, {
        viewerId: req.user.id,
        viewerLang,
        peerReadSeq,
        peerDeliveredSeq,
        conversationId: conversation._id,
      }));

    return res.json({
      messages: presented,
      hasMore,
      nextBeforeSeq: (!isForwardDelta && hasMore && presented.length > 0) ? presented[0].seq : null,
      lastSeq: conversation.lastSeq || 0,
      peerDeliveredSeq,
      peerReadSeq,
      chatPolicy: conversation.chatPolicy,
      pinnedMessages: conversation.pinnedMessages || [],
      myRole: member.role,
      canSend: Boolean(member.canSend && (conversation.chatPolicy !== 'locked' || member.role === 'teacher' || member.role === 'admin')),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

async function createAndFanoutMessage({
  req,
  conversation,
  member,
  clientId,
  kind,
  cleanText,
  fromLang,
  translationsMap = {},
  replySnapshot = undefined,
  audio = undefined,
  attachment = undefined,
  ayahCard = undefined,
}) {
  const existing = await ChatMessage.findOne({ sender: req.user.id, clientId });
  if (existing) {
    const { peerDeliveredSeq, peerReadSeq } = await computePeerWatermarks(conversation._id, req.user.id);
    return presentMessage(existing, {
      viewerId: req.user.id,
      viewerLang: fromLang,
      peerReadSeq,
      peerDeliveredSeq,
      conversationId: conversation._id,
    });
  }

  const recipientScope =
    conversation.type === 'group_circle' &&
    conversation.chatPolicy === 'teacher_only' &&
    member.role === 'student'
      ? 'teacher_only'
      : 'everyone';

  const senderRoleMap = {
    teacher: 'teacher',
    student: 'student',
    guardian_participant: 'guardian',
    admin: 'admin',
  };
  const resolvedSenderRole = senderRoleMap[member.role] || (req.user.role === 'guardian' ? 'guardian' : req.user.role);

  const updatedConv = await Conversation.findByIdAndUpdate(
    conversation._id,
    { $inc: { lastSeq: 1 } },
    { returnDocument: 'after' }
  );
  const seq = updatedConv.lastSeq;
  const previewText = defaultPreviewText(kind, cleanText || ayahCard?.uthmaniText || '');

  let created;
  try {
    created = await ChatMessage.create({
      conversation: conversation._id,
      seq,
      clientId,
      sender: req.user.id,
      senderRole: resolvedSenderRole,
      senderName: req.user.name || '',
      recipientScope,
      kind,
      text: cleanText,
      lang: fromLang,
      translations: translationsMap,
      replyTo: replySnapshot,
      audio,
      attachment,
      ayahCard,
    });
  } catch (err) {
    if (err?.code === 11000) {
      const dup = await ChatMessage.findOne({ sender: req.user.id, clientId });
      if (dup) {
        const { peerDeliveredSeq, peerReadSeq } = await computePeerWatermarks(conversation._id, req.user.id);
        return presentMessage(dup, {
          viewerId: req.user.id,
          viewerLang: fromLang,
          peerReadSeq,
          peerDeliveredSeq,
          conversationId: conversation._id,
        });
      }
    }
    throw err;
  }

  const now = created.createdAt || new Date();
  await Promise.all([
    Conversation.updateOne(
      { _id: conversation._id },
      {
        $set: {
          lastMessageAt: now,
          lastMessagePreview: {
            messageId: created._id,
            seq: created.seq,
            sender: created.sender,
            senderRole: created.senderRole,
            senderName: created.senderName,
            recipientScope,
            kind: created.kind,
            text: previewText,
            createdAt: now,
          },
        },
      }
    ),
    ConversationMember.updateOne(
      { _id: member._id },
      {
        $set: {
          lastDeliveredSeq: seq,
          lastReadSeq: seq,
          lastReadAt: now,
          draftText: '',
        },
      }
    ),
  ]);

  const members = await ConversationMember.find({ conversation: conversation._id })
    .select('user role mutedUntil')
    .lean();

  const publicBroadcastDto = presentMessage(created, {
    viewerId: null,
    viewerLang: fromLang,
    peerReadSeq: 0,
    peerDeliveredSeq: 0,
    conversationId: conversation._id,
  });

  broadcastConversationEvent(
    conversation,
    members,
    {
      type: 'chat:message',
      message: publicBroadcastDto,
    },
    { messageForScopeCheck: created }
  ).catch(() => {});

  dispatchChatNotifications({
    conversation: updatedConv,
    members,
    senderUser: req.user,
    message: created,
  }).catch(() => {});

  const { peerDeliveredSeq, peerReadSeq } = await computePeerWatermarks(conversation._id, req.user.id);
  return presentMessage(created, {
    viewerId: req.user.id,
    viewerLang: fromLang,
    peerReadSeq,
    peerDeliveredSeq,
    conversationId: conversation._id,
  });
}

// @route   POST /api/chat/conversations/:id/messages
// @desc    Send text, voice (direct storage), media (direct storage), or interactive ayah_card
router.post('/conversations/:id/messages', sendMessageLimiter, async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
    if (!ctx) return;
    const { conversation, member } = ctx;

    const {
      kind = 'text',
      text = '',
      clientId: rawClientId,
      lang,
      replyToId,
      storageFile,
      durationSeconds = 0,
      waveform = [],
      ayahCard: rawAyahCard,
    } = req.body || {};

    const clientId = String(rawClientId || `srv_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`).trim();
    if (!/^[a-zA-Z0-9_.:-]{6,80}$/.test(clientId)) {
      return res.status(400).json({ error: 'معرّف الإرسال غير صالح' });
    }

    if (!['text', 'voice', 'image', 'video', 'pdf', 'ayah_card'].includes(kind)) {
      return res.status(400).json({ error: 'نوع الرسالة غير مدعوم' });
    }

    const fromLang = SUPPORTED.includes(lang) ? lang : (req.user.preferences?.language || 'ar');
    let cleanText = String(text || '').trim();
    if (cleanText.length > 3000) {
      return res.status(400).json({ error: 'النص يتجاوز الحد الأقصى المسموح به (3000 حرف)' });
    }

    if (cleanText) {
      const safety = inspectChatSafety(cleanText);
      if (!safety.isSafe) {
        return res.status(400).json({
          error: safety.warning,
          code: 'CHAT_SAFETY_VIOLATION',
          reason: safety.reason,
        });
      }
    }

    let replySnapshot;
    if (replyToId && isValidId(replyToId)) {
      const targetMsg = await ChatMessage.findOne({
        _id: replyToId,
        conversation: conversation._id,
        deletedForEveryoneAt: null,
      }).lean();
      if (targetMsg && canViewerSeeMessage(targetMsg, req.user.id, member.role, conversation)) {
        replySnapshot = {
          messageId: targetMsg._id,
          seq: targetMsg.seq,
          senderName: targetMsg.senderName || '',
          kind: targetMsg.kind,
          textSnippet: defaultPreviewText(targetMsg.kind, targetMsg.text).slice(0, 180),
        };
      }
    }

    let translationsMap = {};
    let audio;
    let attachment;
    let ayahCard;

    if (kind === 'text') {
      if (!cleanText) {
        return res.status(400).json({ error: 'اكتب نص الرسالة أولاً' });
      }
      if (conversation.type === 'direct' && conversation.student) {
        const peerUsers = await User.find({
          _id: { $in: [conversation.teacherUser, conversation.student] },
        })
          .select('preferences.language')
          .lean();
        const targetLangs = [...new Set(
          (peerUsers || [])
            .map((u) => u?.preferences?.language)
            .filter((code) => code && SUPPORTED.includes(code) && code !== fromLang)
        )];
        if (targetLangs.length > 0) {
          const rawTrans = await translateBatch(cleanText, fromLang, targetLangs).catch(() => ({}));
          for (const [k, v] of Object.entries(rawTrans || {})) {
            if (v && inspectChatSafety(v).isSafe) {
              translationsMap[k] = v;
            }
          }
        }
      }
    } else if (kind === 'voice') {
      if (!storageFile?.url || !storageFile?.name || !storageFile?.contentType || !storageFile?.size) {
        return res.status(400).json({ error: 'مرجع التسجيل الصوتي مطلوب' });
      }
      const allowedPurposes = ['chat-audio', 'session-chat-audio'];
      const matchedPurpose = allowedPurposes.find((p) =>
        objectStorage.isOwnedObjectReference(storageFile.url, p, req.user.id)
      );
      if (!matchedPurpose) {
        return res.status(400).json({ error: 'ملف الصوت لا يخص هذا المستخدم', code: 'CHAT_AUDIO_OWNERSHIP_INVALID' });
      }
      const normalizedMime = canonicalAudioMime(storageFile.contentType);
      validateUploadMetadata({
        purpose: matchedPurpose,
        role: req.user.role,
        filename: storageFile.name,
        contentType: normalizedMime,
        size: storageFile.size,
      });
      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(
        storageFile.url,
        normalizedMime,
        15 * 1024 * 1024
      );
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error, code: magicVerify.code });
      }
      const dur = Math.max(1, Math.min(300, Math.round(Number(durationSeconds) || 1)));
      audio = {
        reference: storageFile.url,
        contentType: normalizedMime,
        size: Number(storageFile.size),
        durationSeconds: dur,
        waveform: sanitizeWaveform(waveform),
        listenedBy: [],
        timestampNotes: [],
      };
    } else if (['image', 'video', 'pdf'].includes(kind)) {
      if (!storageFile?.url || !storageFile?.name || !storageFile?.contentType || !storageFile?.size) {
        return res.status(400).json({ error: 'مرجع الملف المرفق مطلوب' });
      }
      const safeNameCheck = inspectChatSafety(storageFile.name);
      if (!safeNameCheck.isSafe) {
        return res.status(400).json({ error: safeNameCheck.warning, code: 'CHAT_SAFETY_VIOLATION' });
      }
      if (!objectStorage.isOwnedObjectReference(storageFile.url, 'chat-media', req.user.id)) {
        return res.status(400).json({ error: 'الملف المرفق لا يخص هذا المستخدم', code: 'CHAT_MEDIA_OWNERSHIP_INVALID' });
      }
      const normalizedMime = normalizeContentType(storageFile.contentType);
      validateUploadMetadata({
        purpose: 'chat-media',
        role: req.user.role,
        filename: storageFile.name,
        contentType: normalizedMime,
        size: storageFile.size,
      });
      const magicVerify = await objectStorage.verifyUploadedObjectMagicBytes(
        storageFile.url,
        normalizedMime,
        25 * 1024 * 1024
      );
      if (!magicVerify.ok) {
        return res.status(400).json({ error: magicVerify.error, code: magicVerify.code });
      }
      attachment = {
        reference: storageFile.url,
        contentType: normalizedMime,
        name: String(storageFile.name).trim().slice(0, 180),
        size: Number(storageFile.size),
      };
    } else if (kind === 'ayah_card') {
      const surahNumber = Number(rawAyahCard?.surahNumber || 0);
      const fromAyah = Number(rawAyahCard?.fromAyah || 1);
      const toAyah = Number(rawAyahCard?.toAyah || fromAyah);
      if (!Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
        return res.status(400).json({ error: 'رقم السورة غير صالح' });
      }
      if (!Number.isInteger(fromAyah) || fromAyah < 1 || toAyah < fromAyah || toAyah > 286) {
        return res.status(400).json({ error: 'نطاق الآيات غير صالح' });
      }
      const note = String(rawAyahCard?.note || '').trim().slice(0, 500);
      if (note) {
        const noteSafety = inspectChatSafety(note);
        if (!noteSafety.isSafe) {
          return res.status(400).json({ error: noteSafety.warning, code: 'CHAT_SAFETY_VIOLATION' });
        }
      }
      ayahCard = {
        surahNumber,
        surahNameAr: String(rawAyahCard?.surahNameAr || '').trim().slice(0, 80),
        surahNameEn: String(rawAyahCard?.surahNameEn || '').trim().slice(0, 80),
        fromAyah,
        toAyah,
        uthmaniText: String(rawAyahCard?.uthmaniText || '').trim().slice(0, 2500),
        page: Math.max(1, Math.min(604, Number(rawAyahCard?.page) || 1)),
        note,
      };
    }

    const messageDto = await createAndFanoutMessage({
      req,
      conversation,
      member,
      clientId,
      kind,
      cleanText,
      fromLang,
      translationsMap,
      replySnapshot,
      audio,
      attachment,
      ayahCard,
    });

    return res.status(201).json({ message: messageDto });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/multipart-voice
// @desc    Fallback <= 3.5 MB multipart voice upload with magic-byte verification
router.post(
  '/conversations/:id/multipart-voice',
  sendMessageLimiter,
  (req, res, next) => {
    multipartVoiceUpload.single('audio')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'تعذر رفع التسجيل الصوتي' });
      return next();
    });
  },
  async (req, res) => {
    try {
      const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
      if (!ctx) return;
      const { conversation, member } = ctx;

      if (!req.file?.buffer?.length) {
        return res.status(400).json({ error: 'يرجى إرفاق تسجيل صوتي صالح' });
      }
      const clientId = String(req.body?.clientId || `mp_aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).trim();
      if (!/^[a-zA-Z0-9_.:-]{6,80}$/.test(clientId)) {
        return res.status(400).json({ error: 'معرّف الإرسال غير صالح' });
      }

      const normalizedMime = canonicalAudioMime(req.file.mimetype);
      const magicCheck = validateMagicBytes(req.file.buffer.subarray(0, 64), normalizedMime);
      if (!magicCheck.valid) {
        return res.status(400).json({ error: 'توقيع الملف الصوتي غير صالح', code: 'INVALID_FILE_MAGIC_BYTES' });
      }

      const cleanText = String(req.body?.text || '').trim().slice(0, 1000);
      if (cleanText) {
        const safety = inspectChatSafety(cleanText);
        if (!safety.isSafe) {
          return res.status(400).json({ error: safety.warning, code: 'CHAT_SAFETY_VIOLATION' });
        }
      }

      let rawWaveform = [];
      if (typeof req.body?.waveform === 'string') {
        try { rawWaveform = JSON.parse(req.body.waveform); } catch { rawWaveform = []; }
      }

      const storedRef = await storeChatBinary({
        buffer: req.file.buffer,
        originalname: req.file.originalname || 'voice.m4a',
        contentType: normalizedMime,
        ownerId: req.user.id,
        bucket: 'chat-audio',
      });

      const dur = Math.max(1, Math.min(300, Math.round(Number(req.body?.durationSeconds) || 1)));
      const messageDto = await createAndFanoutMessage({
        req,
        conversation,
        member,
        clientId,
        kind: 'voice',
        cleanText,
        fromLang: req.user.preferences?.language || 'ar',
        audio: {
          reference: storedRef,
          contentType: normalizedMime,
          size: req.file.buffer.length,
          durationSeconds: dur,
          waveform: sanitizeWaveform(rawWaveform),
          listenedBy: [],
          timestampNotes: [],
        },
      });

      return res.status(201).json({ message: messageDto });
    } catch (error) {
      return res.status(500).json({ error: safeErrorMessage(error, 500) });
    }
  }
);

// @route   POST /api/chat/conversations/:id/multipart-media
// @desc    Fallback <= 3.5 MB multipart image/PDF upload with magic-byte verification
router.post(
  '/conversations/:id/multipart-media',
  sendMessageLimiter,
  (req, res, next) => {
    multipartMediaUpload.single('media')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'تعذر رفع الملف المرفق' });
      return next();
    });
  },
  async (req, res) => {
    try {
      const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
      if (!ctx) return;
      const { conversation, member } = ctx;

      if (!req.file?.buffer?.length) {
        return res.status(400).json({ error: 'يرجى إرفاق ملف صالح' });
      }
      const clientId = String(req.body?.clientId || `mp_med_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).trim();
      if (!/^[a-zA-Z0-9_.:-]{6,80}$/.test(clientId)) {
        return res.status(400).json({ error: 'معرّف الإرسال غير صالح' });
      }

      const normalizedMime = normalizeContentType(req.file.mimetype);
      const magicCheck = validateMagicBytes(req.file.buffer.subarray(0, 64), normalizedMime);
      if (!magicCheck.valid) {
        return res.status(400).json({ error: 'توقيع الملف غير صالح', code: 'INVALID_FILE_MAGIC_BYTES' });
      }

      const cleanText = String(req.body?.text || '').trim().slice(0, 1000);
      if (cleanText) {
        const safety = inspectChatSafety(cleanText);
        if (!safety.isSafe) {
          return res.status(400).json({ error: safety.warning, code: 'CHAT_SAFETY_VIOLATION' });
        }
      }

      const storedRef = await storeChatBinary({
        buffer: req.file.buffer,
        originalname: req.file.originalname || 'attachment',
        contentType: normalizedMime,
        ownerId: req.user.id,
        bucket: 'chat-media',
      });

      const resolvedKind = normalizedMime === 'application/pdf'
        ? 'pdf'
        : normalizedMime.startsWith('video/')
          ? 'video'
          : 'image';

      const messageDto = await createAndFanoutMessage({
        req,
        conversation,
        member,
        clientId,
        kind: resolvedKind,
        cleanText,
        fromLang: req.user.preferences?.language || 'ar',
        attachment: {
          reference: storedRef,
          contentType: normalizedMime,
          name: String(req.file.originalname || 'attachment').trim().slice(0, 180),
          size: req.file.buffer.length,
        },
      });

      return res.status(201).json({ message: messageDto });
    } catch (error) {
      return res.status(500).json({ error: safeErrorMessage(error, 500) });
    }
  }
);

// @route   PUT /api/chat/conversations/:id/read
// @desc    Mark messages read up to seq and broadcast double-check receipt
router.put('/conversations/:id/read', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;

    const targetSeq = Math.min(
      conversation.lastSeq || 0,
      Math.max(0, Number(req.body?.seq ?? conversation.lastSeq ?? 0) || 0)
    );

    if (member.role !== 'guardian_observer' && targetSeq > (member.lastReadSeq || 0)) {
      await ConversationMember.updateOne(
        { _id: member._id },
        {
          $max: {
            lastReadSeq: targetSeq,
            lastDeliveredSeq: targetSeq,
          },
          $set: { lastReadAt: new Date() },
        }
      );

      const members = await ConversationMember.find({ conversation: conversation._id })
        .select('user role')
        .lean();

      broadcastConversationEvent(
        conversation,
        members,
        {
          type: 'chat:receipt',
          userId: strId(req.user.id),
          deliveredSeq: targetSeq,
          readSeq: targetSeq,
        },
        { excludeUserId: req.user.id }
      ).catch(() => {});
    }

    await clearConversationNotifications(req.user.id, conversation._id);
    return res.json({ ok: true, readSeq: targetSeq });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/typing
// @desc    Broadcast ephemeral typing / recording_audio indicator (< 40ms via LiveKit)
router.post('/conversations/:id/typing', typingLimiter, async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
    if (!ctx) return;
    const { conversation } = ctx;

    const mode = ['typing', 'recording_audio', 'idle'].includes(req.body?.mode)
      ? req.body.mode
      : 'typing';

    const members = await ConversationMember.find({ conversation: conversation._id })
      .select('user role')
      .lean();

    await broadcastConversationEvent(
      conversation,
      members,
      {
        type: 'chat:typing',
        userId: strId(req.user.id),
        userName: req.user.name || '',
        mode,
        at: Date.now(),
      },
      { excludeUserId: req.user.id }
    );

    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   PATCH /api/chat/conversations/:id/preferences
// @desc    Pin/archive/mute/draft/autoTranslate or teacher chatPolicy update
router.patch('/conversations/:id/preferences', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;

    const { isPinned, isArchived, muted, autoTranslate, draftText, chatPolicy } = req.body || {};
    const memberSet = {};

    if (typeof isPinned === 'boolean') memberSet.isPinned = isPinned;
    if (typeof isArchived === 'boolean') memberSet.isArchived = isArchived;
    if (typeof autoTranslate === 'boolean') memberSet.autoTranslate = autoTranslate;
    if (typeof muted === 'boolean') {
      memberSet.mutedUntil = muted ? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) : null;
    }
    if (typeof draftText === 'string') {
      memberSet.draftText = draftText.slice(0, 2000);
    }

    if (Object.keys(memberSet).length > 0) {
      await ConversationMember.updateOne({ _id: member._id }, { $set: memberSet });
    }

    if (chatPolicy !== undefined) {
      if (member.role !== 'teacher' && member.role !== 'admin') {
        return res.status(403).json({ error: 'فقط المعلم أو الإدارة يمكنهم تغيير سياسة المحادثة' });
      }
      if (!['everyone', 'teacher_only', 'locked'].includes(chatPolicy)) {
        return res.status(400).json({ error: 'سياسة المحادثة غير صالحة' });
      }
      conversation.chatPolicy = chatPolicy;
      await conversation.save();

      if (conversation.type === 'group_circle') {
        await ConversationMember.updateMany(
          { conversation: conversation._id, role: 'student' },
          { $set: { canSend: chatPolicy !== 'locked' } }
        );
      }

      const members = await ConversationMember.find({ conversation: conversation._id })
        .select('user role')
        .lean();
      broadcastConversationEvent(conversation, members, {
        type: 'chat:policy',
        chatPolicy,
      }).catch(() => {});
    }

    return res.json({ ok: true, chatPolicy: conversation.chatPolicy });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   PATCH /api/chat/conversations/:id/messages/:messageId
// @desc    Edit own text message within 30 minutes (preserving safeguarding audit history)
router.patch('/conversations/:id/messages/:messageId', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
    if (!ctx) return;
    const { conversation } = ctx;

    const msgId = String(req.params.messageId || '');
    if (!isValidId(msgId)) return res.status(400).json({ error: 'معرّف الرسالة غير صالح' });

    const cleanText = String(req.body?.text || '').trim();
    if (!cleanText || cleanText.length > 3000) {
      return res.status(400).json({ error: 'النص المعدل يجب أن يكون بين 1 و 3000 حرف' });
    }
    const safety = inspectChatSafety(cleanText);
    if (!safety.isSafe) {
      return res.status(400).json({ error: safety.warning, code: 'CHAT_SAFETY_VIOLATION', reason: safety.reason });
    }

    const msg = await ChatMessage.findOne({
      _id: msgId,
      conversation: conversation._id,
      deletedForEveryoneAt: null,
    }).select('+editHistory');

    if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });
    if (strId(msg.sender) !== strId(req.user.id)) {
      return res.status(403).json({ error: 'يمكنك تعديل رسائلك فقط' });
    }
    if (msg.kind !== 'text') {
      return res.status(400).json({ error: 'يمكن تعديل الرسائل النصية فقط' });
    }
    if (Date.now() - new Date(msg.createdAt).getTime() > 30 * 60 * 1000) {
      return res.status(409).json({ error: 'انتهت مهلة تعديل الرسالة (30 دقيقة)' });
    }

    if (msg.text !== cleanText) {
      msg.editHistory = [...(msg.editHistory || []), { text: msg.text, editedAt: new Date() }];
      msg.text = cleanText;
      msg.editedAt = new Date();
      await msg.save();

      if (conversation.lastMessagePreview?.seq === msg.seq) {
        await Conversation.updateOne(
          { _id: conversation._id, 'lastMessagePreview.seq': msg.seq },
          { $set: { 'lastMessagePreview.text': defaultPreviewText('text', cleanText) } }
        );
      }

      const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
      broadcastConversationEvent(
        conversation,
        members,
        {
          type: 'chat:message-updated',
          messageId: strId(msg._id),
          seq: msg.seq,
          text: msg.text,
          editedAt: msg.editedAt,
        },
        { messageForScopeCheck: msg }
      ).catch(() => {});
    }

    const { peerDeliveredSeq, peerReadSeq } = await computePeerWatermarks(conversation._id, req.user.id);
    return res.json({
      message: presentMessage(msg, {
        viewerId: req.user.id,
        viewerLang: req.user.preferences?.language || 'ar',
        peerReadSeq,
        peerDeliveredSeq,
        conversationId: conversation._id,
      }),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   DELETE /api/chat/conversations/:id/messages/:messageId
// @desc    Soft-delete message for everyone (retains encrypted/hidden audit copy for safeguarding)
router.delete('/conversations/:id/messages/:messageId', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
    if (!ctx) return;
    const { conversation, member } = ctx;

    const msgId = String(req.params.messageId || '');
    if (!isValidId(msgId)) return res.status(400).json({ error: 'معرّف الرسالة غير صالح' });

    const msg = await ChatMessage.findOne({
      _id: msgId,
      conversation: conversation._id,
    }).select('+originalTextAudit');

    if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });

    const canModerate = member.role === 'teacher' || member.role === 'admin';
    if (strId(msg.sender) !== strId(req.user.id) && !canModerate) {
      return res.status(403).json({ error: 'لا تملك صلاحية حذف هذه الرسالة' });
    }

    if (!msg.deletedForEveryoneAt) {
      msg.originalTextAudit = msg.text || '';
      msg.deletedForEveryoneAt = new Date();
      msg.deletedBy = req.user.id;
      await msg.save();

      if (conversation.lastMessagePreview?.seq === msg.seq) {
        await Conversation.updateOne(
          { _id: conversation._id, 'lastMessagePreview.seq': msg.seq },
          { $set: { 'lastMessagePreview.text': '🚫 تم حذف هذه الرسالة', 'lastMessagePreview.kind': 'text' } }
        );
      }

      const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
      broadcastConversationEvent(
        conversation,
        members,
        {
          type: 'chat:message-deleted',
          messageId: strId(msg._id),
          seq: msg.seq,
          deletedForEveryoneAt: msg.deletedForEveryoneAt,
        },
        { messageForScopeCheck: msg }
      ).catch(() => {});
    }

    return res.json({ ok: true, messageId: strId(msg._id) });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/messages/:messageId/reactions
// @desc    Toggle quick emoji reaction on a message
router.post('/conversations/:id/messages/:messageId/reactions', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;
    if (member.role === 'guardian_observer') {
      return res.status(403).json({ error: 'وضع ولي الأمر للمشاهدة فقط' });
    }

    const emoji = String(req.body?.emoji || '').trim();
    if (!ALLOWED_REACTIONS.has(emoji)) {
      return res.status(400).json({ error: 'رمز التفاعل غير مدعوم' });
    }

    const msg = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
      deletedForEveryoneAt: null,
    });
    if (!msg || !canViewerSeeMessage(msg, req.user.id, member.role, conversation)) {
      return res.status(404).json({ error: 'الرسالة غير موجودة' });
    }

    const existingIdx = (msg.reactions || []).findIndex(
      (r) => strId(r.user) === strId(req.user.id) && r.emoji === emoji
    );

    if (existingIdx >= 0) {
      msg.reactions.splice(existingIdx, 1);
    } else {
      msg.reactions = (msg.reactions || []).filter((r) => strId(r.user) !== strId(req.user.id));
      msg.reactions.push({
        emoji,
        user: req.user.id,
        userName: req.user.name || '',
        createdAt: new Date(),
      });
    }
    await msg.save();

    const reactionsDto = msg.reactions.map((r) => ({
      emoji: r.emoji,
      user: strId(r.user),
      userName: r.userName,
    }));

    const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
    broadcastConversationEvent(
      conversation,
      members,
      {
        type: 'chat:reactions',
        messageId: strId(msg._id),
        reactions: reactionsDto,
      },
      { messageForScopeCheck: msg }
    ).catch(() => {});

    return res.json({ reactions: reactionsDto });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/messages/:messageId/star
// @desc    Toggle star / bookmark ("كشكول الفوائد")
router.post('/conversations/:id/messages/:messageId/star', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;

    const msg = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
      deletedForEveryoneAt: null,
    });
    if (!msg || !canViewerSeeMessage(msg, req.user.id, member.role, conversation)) {
      return res.status(404).json({ error: 'الرسالة غير موجودة' });
    }

    const already = (msg.starredBy || []).some((u) => strId(u) === strId(req.user.id));
    if (already) {
      msg.starredBy = msg.starredBy.filter((u) => strId(u) !== strId(req.user.id));
    } else {
      msg.starredBy.push(req.user.id);
    }
    await msg.save();

    return res.json({ isStarred: !already });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/messages/:messageId/pin
// @desc    Pin / unpin message at top of conversation (up to 5 pins like Telegram)
router.post('/conversations/:id/messages/:messageId/pin', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
    if (!ctx) return;
    const { conversation, member } = ctx;

    if (
      (conversation.type === 'group_circle' || conversation.type === 'teacher_channel') &&
      member.role !== 'teacher' &&
      member.role !== 'admin'
    ) {
      return res.status(403).json({ error: 'تثبيت الرسائل في الحلقة متاح للمعلم فقط' });
    }

    const msg = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
      deletedForEveryoneAt: null,
    }).lean();
    if (!msg || msg.recipientScope === 'teacher_only') {
      return res.status(404).json({ error: 'لا يمكن تثبيت هذه الرسالة' });
    }

    const existing = conversation.pinnedMessages || [];
    const isPinned = existing.some((p) => strId(p.message) === strId(msg._id));

    let nextPins;
    if (isPinned) {
      nextPins = existing.filter((p) => strId(p.message) !== strId(msg._id));
    } else {
      nextPins = [
        {
          message: msg._id,
          seq: msg.seq,
          kind: msg.kind,
          textSnippet: defaultPreviewText(msg.kind, msg.text).slice(0, 200),
          pinnedBy: req.user.id,
          pinnedAt: new Date(),
        },
        ...existing,
      ].slice(0, 5);
    }

    conversation.pinnedMessages = nextPins;
    await conversation.save();

    const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
    broadcastConversationEvent(conversation, members, {
      type: 'chat:pins',
      pinnedMessages: nextPins,
    }).catch(() => {});

    return res.json({ pinnedMessages: nextPins, isPinned: !isPinned });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/messages/:messageId/listen
// @desc    Mark voice note as played/listened (WhatsApp blue/emerald mic indicator)
router.post('/conversations/:id/messages/:messageId/listen', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;
    if (member.role === 'guardian_observer') return res.json({ ok: true });

    const msg = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
      kind: 'voice',
    });
    if (!msg) return res.status(404).json({ error: 'الرسالة الصوتية غير موجودة' });

    const already = (msg.audio?.listenedBy || []).some((entry) => strId(entry.user) === strId(req.user.id));
    if (!already) {
      msg.audio.listenedBy.push({ user: req.user.id, at: new Date() });
      await msg.save();

      if (strId(msg.sender) !== strId(req.user.id)) {
        const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
        broadcastConversationEvent(
          conversation,
          members,
          {
            type: 'chat:voice-listened',
            messageId: strId(msg._id),
            listenerId: strId(req.user.id),
          },
          { messageForScopeCheck: msg }
        ).catch(() => {});
      }
    }

    return res.json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   POST /api/chat/conversations/:id/messages/:messageId/timestamp-notes
// @desc    Quranic Superpower: Attach a timestamped Tajweed note at a specific second on a voice note
router.post('/conversations/:id/messages/:messageId/timestamp-notes', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res, { requireSend: true });
    if (!ctx) return;
    const { conversation, member } = ctx;

    if (member.role !== 'teacher' && member.role !== 'admin') {
      return res.status(403).json({ error: 'إضافة ملاحظات التجويد الموقّتة متاحة للمعلم فقط' });
    }

    const second = Math.max(0, Math.min(600, Math.round(Number(req.body?.second) || 0)));
    const noteText = String(req.body?.text || '').trim().slice(0, 400);
    if (!noteText) {
      return res.status(400).json({ error: 'اكتب ملاحظة التجويد أولاً' });
    }

    const safety = inspectChatSafety(noteText);
    if (!safety.isSafe) {
      return res.status(400).json({ error: safety.warning, code: 'CHAT_SAFETY_VIOLATION', reason: safety.reason });
    }

    const msg = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
      kind: 'voice',
      deletedForEveryoneAt: null,
    });
    if (!msg) return res.status(404).json({ error: 'الرسالة الصوتية غير موجودة' });

    if ((msg.audio?.timestampNotes || []).length >= 20) {
      return res.status(400).json({ error: 'تم الوصول للحد الأقصى من الملاحظات على هذا التسجيل' });
    }

    msg.audio.timestampNotes.push({
      second,
      author: req.user.id,
      authorName: req.user.name || 'المعلم',
      text: noteText,
      createdAt: new Date(),
    });
    msg.audio.timestampNotes.sort((a, b) => a.second - b.second);
    await msg.save();

    const notesDto = msg.audio.timestampNotes.map((n) => ({
      _id: n._id,
      second: n.second,
      author: strId(n.author),
      authorName: n.authorName,
      text: n.text,
      createdAt: n.createdAt,
    }));

    const members = await ConversationMember.find({ conversation: conversation._id }).select('user role').lean();
    broadcastConversationEvent(
      conversation,
      members,
      {
        type: 'chat:timestamp-notes',
        messageId: strId(msg._id),
        timestampNotes: notesDto,
      },
      { messageForScopeCheck: msg }
    ).catch(() => {});

    return res.status(201).json({ timestampNotes: notesDto });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/chat/conversations/:id/shared-media
// @desc    Categorized shared voice recitations, photos/videos, PDFs, and Ayah cards for conversation drawer
router.get('/conversations/:id/shared-media', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;

    const filter = {
      conversation: conversation._id,
      deletedForEveryoneAt: null,
      kind: { $in: ['voice', 'image', 'video', 'pdf', 'ayah_card'] },
    };
    if (member.role === 'student') {
      filter.$or = [
        { recipientScope: { $ne: 'teacher_only' } },
        { sender: new mongoose.Types.ObjectId(String(req.user.id)) },
      ];
    }

    const rows = await ChatMessage.find(filter)
      .sort({ seq: -1 })
      .limit(120)
      .lean();

    const viewerLang = String(req.query.lang || req.user.preferences?.language || 'ar');
    const items = rows
      .filter((m) => canViewerSeeMessage(m, req.user.id, member.role, conversation))
      .map((m) => presentMessage(m, {
        viewerId: req.user.id,
        viewerLang,
        peerReadSeq: 0,
        peerDeliveredSeq: 0,
        conversationId: conversation._id,
      }));

    return res.json({
      voices: items.filter((i) => i.kind === 'voice'),
      media: items.filter((i) => i.kind === 'image' || i.kind === 'video'),
      files: items.filter((i) => i.kind === 'pdf'),
      ayahs: items.filter((i) => i.kind === 'ayah_card'),
    });
  } catch (error) {
    return res.status(500).json({ error: safeErrorMessage(error, 500) });
  }
});

// @route   GET /api/chat/conversations/:id/messages/:messageId/media
// @desc    Authenticated private media streaming / signed URL resolution
router.get('/conversations/:id/messages/:messageId/media', async (req, res) => {
  try {
    const ctx = await loadAuthorizedConversation(req, res);
    if (!ctx) return;
    const { conversation, member } = ctx;

    if (!isValidId(req.params.messageId)) {
      return res.status(400).json({ error: 'معرّف الرسالة غير صالح' });
    }

    const msg = await ChatMessage.findOne({
      _id: req.params.messageId,
      conversation: conversation._id,
      deletedForEveryoneAt: null,
    })
      .select('+audio.reference +attachment.reference')
      .lean();

    if (!msg || !canViewerSeeMessage(msg, req.user.id, member.role, conversation)) {
      return res.status(404).json({ error: 'الملف غير موجود' });
    }

    const isVoice = msg.kind === 'voice';
    const reference = isVoice ? msg.audio?.reference : msg.attachment?.reference;
    const fallbackMime = isVoice
      ? (msg.audio?.contentType || 'audio/mp4')
      : (msg.attachment?.contentType || 'application/octet-stream');

    if (!reference) {
      return res.status(404).json({ error: 'الملف غير موجود' });
    }

    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; media-src 'self'; img-src 'self' data: blob:; sandbox");

    if (/^https?:\/\//i.test(reference)) {
      if (String(req.query?.mode || '').toLowerCase() === 'json') {
        const signed = await objectStorage.createTemporaryReadUrl(reference, { expiresIn: 15 * 60 }).catch(() => null);
        if (signed?.url) {
          return res.json({ url: signed.url, mimeType: fallbackMime, expiresAt: signed.expiresAt });
        }
      }

      if (msg.kind === 'video') {
        const signed = await objectStorage.createTemporaryReadUrl(reference, { expiresIn: 15 * 60 }).catch(() => null);
        if (signed?.url) {
          return res.redirect(302, signed.url);
        }
      }

      const result = await objectStorage.getPrivateObject(reference, {
        ifNoneMatch: req.headers['if-none-match'],
      });
      if (!result) return res.status(404).end();
      if (result.statusCode === 304) return res.status(304).end();

      const rawMime = isVoice
        ? canonicalAudioMime(result.blob?.contentType || fallbackMime)
        : normalizeContentType(result.blob?.contentType || fallbackMime);
      const allowedSet = isVoice ? SAFE_AUDIO_MIMES : SAFE_MEDIA_MIMES;
      res.setHeader('Content-Type', allowedSet.has(rawMime) ? rawMime : 'application/octet-stream');
      if (result.blob?.etag) res.setHeader('ETag', result.blob.etag);

      if (result.stream?.pipe) return result.stream.pipe(res);
      const reader = result.stream?.getReader?.();
      if (!reader) return res.status(404).end();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      return res.end();
    }

    const allowedRoot = isVoice ? CHAT_AUDIO_ROOT : CHAT_MEDIA_ROOT;
    const absolute = path.resolve(reference);
    if (!absolute.startsWith(allowedRoot + path.sep) || !fs.existsSync(absolute)) {
      return res.status(404).json({ error: 'الملف غير موجود' });
    }
    const normalizedFallback = isVoice ? canonicalAudioMime(fallbackMime) : normalizeContentType(fallbackMime);
    const allowedSet = isVoice ? SAFE_AUDIO_MIMES : SAFE_MEDIA_MIMES;
    res.setHeader('Content-Type', allowedSet.has(normalizedFallback) ? normalizedFallback : 'application/octet-stream');
    return res.sendFile(absolute);
  } catch {
    return res.status(404).end();
  }
});

module.exports = router;
