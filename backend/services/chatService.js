'use strict';

const mongoose = require('mongoose');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ChatMessage = require('../models/ChatMessage');
const SessionChatMessage = require('../models/SessionChatMessage');
const Session = require('../models/Session');
const Teacher = require('../models/Teacher');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Notification = require('../models/Notification');
const {
  getTeacherStudentScope,
  doesTeacherOwnStudent,
  getStudentVisibleTeacherIds,
} = require('../utils/teacherStudentScope');
const { findStudentTeacherLock } = require('../utils/studentTeacherLock');
const { publishRealtimeNotification } = require('./realtimeNotificationBus');
const { notifyUser } = require('../utils/notify');

const ALLOWED_REACTIONS = new Set(['🌟', '✅', '🤲', '❤️', '👍', '👏']);

function isValidId(value) {
  return Boolean(value && mongoose.Types.ObjectId.isValid(String(value)));
}

function strId(value) {
  if (!value) return '';
  return String(value._id || value.id || value);
}

function sanitizeWaveform(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 64)
    .map((n) => {
      const val = Number(n);
      if (!Number.isFinite(val)) return 15;
      return Math.max(4, Math.min(100, Math.round(val)));
    });
}

function defaultPreviewText(kind, text = '') {
  const clean = String(text || '').trim();
  if (clean) return clean.slice(0, 200);
  switch (kind) {
    case 'voice':
      return '🎤 رسالة صوتية';
    case 'image':
      return '📷 صورة مرفقة';
    case 'video':
      return '🎬 مقطع فيديو';
    case 'pdf':
      return '📄 ملف PDF تعليمي';
    case 'ayah_card':
      return '📖 بطاقة آية قرآنية';
    case 'homework_card':
      return '📝 بطاقة واجب وتسميع';
    case 'session_summary':
      return '✨ ملخص حصة مكتملة';
    default:
      return '';
  }
}

async function upsertMember({ conversationId, userId, role, canSend = true }) {
  if (!isValidId(conversationId) || !isValidId(userId)) return null;
  try {
    return await ConversationMember.findOneAndUpdate(
      { conversation: conversationId, user: userId },
      {
        $set: { role, canSend },
        $setOnInsert: {
          lastDeliveredSeq: 0,
          lastReadSeq: 0,
          isPinned: false,
          isArchived: false,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      return ConversationMember.findOne({ conversation: conversationId, user: userId });
    }
    throw err;
  }
}

async function syncGuardianObserversForStudent(conversationId, studentId) {
  if (!isValidId(conversationId) || !isValidId(studentId)) return;
  const guardians = await Guardian.find({
    isActive: { $ne: false },
    children: {
      $elemMatch: {
        student: studentId,
      },
    },
  })
    .select('user children')
    .lean();

  for (const g of guardians || []) {
    if (!g?.user) continue;
    const childEntry = (g.children || []).find((c) => strId(c.student) === strId(studentId));
    const canObserve =
      childEntry &&
      (childEntry.permissions?.viewAttendance !== false || childEntry.permissions?.viewProgress !== false);
    if (canObserve) {
      await upsertMember({
        conversationId,
        userId: g.user,
        role: 'guardian_observer',
        canSend: false,
      });
    }
  }
}

async function migrateLegacySessionMessages(conversation, teacherId, studentId) {
  if (!conversation?._id || !isValidId(teacherId) || !isValidId(studentId)) return;
  const sessions = await Session.find({
    teacher: teacherId,
    student: studentId,
  })
    .select('_id')
    .lean();
  if (!sessions?.length) return;

  const sessionIds = sessions.map((s) => s._id);
  const legacyMessages = await SessionChatMessage.find({
    session: { $in: sessionIds },
  })
    .select('+audio.reference')
    .sort({ createdAt: 1 })
    .limit(200)
    .lean();

  if (!legacyMessages?.length) return;

  const existingLegacy = await ChatMessage.find({
    conversation: conversation._id,
    legacySessionMessageId: { $in: legacyMessages.map((m) => m._id) },
  })
    .select('legacySessionMessageId')
    .lean();
  const migratedSet = new Set((existingLegacy || []).map((m) => strId(m.legacySessionMessageId)));

  for (const legacy of legacyMessages) {
    if (migratedSet.has(strId(legacy._id))) continue;
    const updatedConv = await Conversation.findByIdAndUpdate(
      conversation._id,
      { $inc: { lastSeq: 1 } },
      { returnDocument: 'after' }
    );
    if (!updatedConv) break;

    const senderIsTeacher = strId(legacy.user) === strId(conversation.teacherUser);
    const kind = legacy.kind === 'audio' ? 'voice' : 'text';
    const preview = defaultPreviewText(kind, legacy.text);
    const clientId = `legacy_sess_${strId(legacy._id)}`;

    try {
      const created = await ChatMessage.create({
        conversation: conversation._id,
        seq: updatedConv.lastSeq,
        clientId,
        sender: legacy.user,
        senderRole: senderIsTeacher ? 'teacher' : 'student',
        senderName: legacy.userName || '',
        recipientScope: 'everyone',
        kind,
        text: legacy.text || '',
        lang: legacy.lang || 'ar',
        translations: legacy.translations || {},
        audio: kind === 'voice' && legacy.audio?.reference
          ? {
              reference: legacy.audio.reference,
              contentType: legacy.audio.contentType || 'audio/mp4',
              size: Number(legacy.audio.size || 0),
              durationSeconds: Number(legacy.audio.durationSeconds || 0),
              waveform: [],
              listenedBy: [],
              timestampNotes: [],
            }
          : undefined,
        sessionRef: legacy.session,
        legacySessionMessageId: legacy._id,
        createdAt: legacy.createdAt,
        updatedAt: legacy.updatedAt || legacy.createdAt,
      });

      await Conversation.updateOne(
        { _id: conversation._id },
        {
          $set: {
            lastMessageAt: legacy.createdAt || new Date(),
            lastMessagePreview: {
              messageId: created._id,
              seq: created.seq,
              sender: created.sender,
              senderRole: created.senderRole,
              senderName: created.senderName,
              recipientScope: 'everyone',
              kind: created.kind,
              text: preview,
              createdAt: legacy.createdAt || created.createdAt,
            },
          },
        }
      );
    } catch (err) {
      if (err?.code !== 11000) {
        // Non-fatal during lazy migration
      }
    }
  }
}

async function ensureDirectConversation({ teacherDoc, studentId }) {
  if (!teacherDoc?._id || !teacherDoc?.user || !isValidId(studentId)) return null;
  const tId = strId(teacherDoc._id);
  const tUserId = strId(teacherDoc.user);
  const sId = strId(studentId);
  const pairKey = `direct:${tId}:${sId}`;

  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      { pairKey },
      {
        $setOnInsert: {
          type: 'direct',
          pairKey,
          teacher: teacherDoc._id,
          teacherUser: teacherDoc.user,
          student: studentId,
          chatPolicy: 'everyone',
          lastSeq: 0,
          lastMessageAt: new Date(),
          isActive: true,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      conversation = await Conversation.findOne({ pairKey });
    } else {
      throw err;
    }
  }
  if (!conversation) return null;

  await Promise.all([
    upsertMember({ conversationId: conversation._id, userId: tUserId, role: 'teacher', canSend: true }),
    upsertMember({ conversationId: conversation._id, userId: sId, role: 'student', canSend: true }),
    syncGuardianObserversForStudent(conversation._id, sId),
  ]);

  if (conversation.lastSeq === 0) {
    await migrateLegacySessionMessages(conversation, tId, sId);
    conversation = await Conversation.findById(conversation._id);
  }

  return conversation;
}

async function ensureGroupCircleConversation(circleDoc, teacherDoc) {
  if (!circleDoc?._id || !teacherDoc?._id || !teacherDoc?.user) return null;
  const pairKey = `circle:${strId(circleDoc._id)}`;

  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      { pairKey },
      {
        $set: {
          title: {
            ar: circleDoc.name || 'حلقة قرآنية',
            en: circleDoc.name || 'Quran Circle',
          },
        },
        $setOnInsert: {
          type: 'group_circle',
          pairKey,
          teacher: teacherDoc._id,
          teacherUser: teacherDoc.user,
          circle: circleDoc._id,
          chatPolicy: 'teacher_only',
          lastSeq: 0,
          lastMessageAt: new Date(),
          isActive: true,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      conversation = await Conversation.findOne({ pairKey });
    } else {
      throw err;
    }
  }
  if (!conversation) return null;

  await upsertMember({
    conversationId: conversation._id,
    userId: teacherDoc.user,
    role: 'teacher',
    canSend: true,
  });

  const canStudentsSend = conversation.chatPolicy !== 'locked';
  for (const sid of circleDoc.students || []) {
    if (!isValidId(sid)) continue;
    await upsertMember({
      conversationId: conversation._id,
      userId: sid,
      role: 'student',
      canSend: canStudentsSend,
    });
  }

  return conversation;
}

async function ensureTeacherChannelConversation(teacherDoc, studentIds = []) {
  if (!teacherDoc?._id || !teacherDoc?.user) return null;
  const pairKey = `channel:${strId(teacherDoc._id)}`;
  const teacherName = teacherDoc.personalInfo?.fullName || 'المعلم';

  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      { pairKey },
      {
        $setOnInsert: {
          type: 'teacher_channel',
          pairKey,
          teacher: teacherDoc._id,
          teacherUser: teacherDoc.user,
          title: {
            ar: `قناة الشيخ ${teacherName}`,
            en: `${teacherName} Broadcast Channel`,
          },
          chatPolicy: 'locked',
          lastSeq: 0,
          lastMessageAt: new Date(),
          isActive: true,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      conversation = await Conversation.findOne({ pairKey });
    } else {
      throw err;
    }
  }
  if (!conversation) return null;

  await upsertMember({
    conversationId: conversation._id,
    userId: teacherDoc.user,
    role: 'teacher',
    canSend: true,
  });

  for (const sid of studentIds) {
    if (!isValidId(sid)) continue;
    await upsertMember({
      conversationId: conversation._id,
      userId: sid,
      role: 'student',
      canSend: false,
    });
  }

  return conversation;
}

async function ensureGuardianTeacherConversation({ teacherDoc, guardianUserId, studentId }) {
  if (!teacherDoc?._id || !teacherDoc?.user || !isValidId(guardianUserId) || !isValidId(studentId)) {
    return null;
  }
  const pairKey = `guardian:${strId(teacherDoc._id)}:${strId(guardianUserId)}:${strId(studentId)}`;
  let conversation;
  try {
    conversation = await Conversation.findOneAndUpdate(
      { pairKey },
      {
        $setOnInsert: {
          type: 'guardian_teacher',
          pairKey,
          teacher: teacherDoc._id,
          teacherUser: teacherDoc.user,
          student: studentId,
          guardian: guardianUserId,
          chatPolicy: 'everyone',
          lastSeq: 0,
          lastMessageAt: new Date(),
          isActive: true,
        },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      conversation = await Conversation.findOne({ pairKey });
    } else {
      throw err;
    }
  }
  if (!conversation) return null;

  await Promise.all([
    upsertMember({ conversationId: conversation._id, userId: teacherDoc.user, role: 'teacher', canSend: true }),
    upsertMember({ conversationId: conversation._id, userId: guardianUserId, role: 'guardian_participant', canSend: true }),
  ]);

  return conversation;
}

async function ensureUserConversations(userId, userRole) {
  if (!isValidId(userId)) return;

  if (userRole === 'student') {
    const [visibleTeacherIds, lock, activeSubs] = await Promise.all([
      getStudentVisibleTeacherIds(userId),
      findStudentTeacherLock(userId),
      StudentSubscription.find({
        student: userId,
        status: { $in: ['placed', 'active', 'paused', 'completed'] },
      })
        .select('preferredTeacher assignedCircle')
        .lean(),
    ]);

    const teacherIdSet = new Set((visibleTeacherIds || []).map(String));
    if (lock?.teacherId) teacherIdSet.add(String(lock.teacherId));
    for (const sub of activeSubs || []) {
      if (sub?.preferredTeacher) teacherIdSet.add(strId(sub.preferredTeacher));
    }

    if (teacherIdSet.size > 0) {
      const teachers = await Teacher.find({
        _id: { $in: [...teacherIdSet] },
        status: 'approved',
      })
        .select('_id user personalInfo.fullName')
        .lean();

      for (const tDoc of teachers || []) {
        await ensureDirectConversation({ teacherDoc: tDoc, studentId: userId });
        await ensureTeacherChannelConversation(tDoc, [userId]);
      }
    }

    const circles = await GroupCircle.find({
      students: userId,
      status: { $in: ['active', 'full'] },
    })
      .select('_id name teacher students status')
      .lean();

    for (const circle of circles || []) {
      if (!circle?.teacher) continue;
      const tDoc = await Teacher.findById(circle.teacher).select('_id user personalInfo.fullName').lean();
      if (tDoc) {
        await ensureGroupCircleConversation(circle, tDoc);
      }
    }
    return;
  }

  if (userRole === 'teacher') {
    const teacherDoc = await Teacher.findOne({ user: userId })
      .select('_id user personalInfo.fullName status')
      .lean();
    if (!teacherDoc) return;

    const scope = await getTeacherStudentScope(teacherDoc._id);
    const studentIds = [...scope.studentIds];

    const lockedSubs = await StudentSubscription.find({
      preferredTeacher: teacherDoc._id,
      status: { $in: ['placed', 'active', 'paused', 'awaiting_placement'] },
    })
      .select('student')
      .lean();
    for (const sub of lockedSubs || []) {
      if (sub?.student) studentIds.push(strId(sub.student));
    }
    const uniqueStudents = [...new Set(studentIds.filter(isValidId))];

    await ensureTeacherChannelConversation(teacherDoc, uniqueStudents);

    const slicedStudents = uniqueStudents.slice(0, 60);
    for (const sid of slicedStudents) {
      await ensureDirectConversation({ teacherDoc, studentId: sid });
    }

    // Auto-provision guardian_teacher threads for linked guardians of the teacher's active students (T08 Family-First).
    if (slicedStudents.length > 0) {
      const studentSet = new Set(slicedStudents);
      const linkedGuardians = await Guardian.find({
        isActive: { $ne: false },
        'children.student': { $in: slicedStudents },
      })
        .select('user children.student')
        .lean();

      for (const g of linkedGuardians || []) {
        const gUserId = strId(g?.user);
        if (!isValidId(gUserId)) continue;
        for (const ch of g.children || []) {
          const cid = strId(ch?.student);
          if (cid && studentSet.has(cid)) {
            await ensureGuardianTeacherConversation({
              teacherDoc,
              guardianUserId: gUserId,
              studentId: cid,
            });
          }
        }
      }
    }

    const fullCircles = await GroupCircle.find({
      teacher: teacherDoc._id,
      status: { $in: ['active', 'full'] },
    })
      .select('_id name teacher students status')
      .lean();

    for (const circle of fullCircles || []) {
      await ensureGroupCircleConversation(circle, teacherDoc);
    }
    return;
  }

  if (userRole === 'guardian') {
    const guardian = await Guardian.findOne({ user: userId, isActive: { $ne: false } })
      .select('children.student children.permissions')
      .lean();
    for (const child of guardian?.children || []) {
      const sid = strId(child?.student);
      if (!isValidId(sid)) continue;
      const canObserve =
        child?.permissions?.viewAttendance !== false || child?.permissions?.viewProgress !== false;
      if (!canObserve) continue;

      await ensureUserConversations(sid, 'student');
      const childDirects = await Conversation.find({
        type: 'direct',
        student: sid,
        isActive: true,
      })
        .select('_id teacher')
        .lean();

      for (const conv of childDirects || []) {
        await upsertMember({
          conversationId: conv._id,
          userId,
          role: 'guardian_observer',
          canSend: false,
        });
        const tDoc = await Teacher.findById(conv.teacher).select('_id user personalInfo.fullName').lean();
        if (tDoc) {
          await ensureGuardianTeacherConversation({
            teacherDoc: tDoc,
            guardianUserId: userId,
            studentId: sid,
          });
        }
      }
    }
  }
}

function canViewerSeeMessage(message, viewerId, memberRole, conversation) {
  if (!message) return false;
  if (memberRole === 'admin' || memberRole === 'teacher') return true;
  if (message.recipientScope !== 'teacher_only') return true;
  // In teacher_only scope (e.g. group_circle private recitation), only the sender,
  // teacher, admin, or guardian observer in a direct thread may view it.
  if (strId(message.sender) === strId(viewerId)) return true;
  if (memberRole === 'guardian_observer' && conversation?.type === 'direct') return true;
  return false;
}

function presentMessage(rawMsg, { viewerId, viewerLang = 'ar', peerReadSeq = 0, peerDeliveredSeq = 0, conversationId }) {
  const msg = rawMsg?.toObject ? rawMsg.toObject() : rawMsg;
  const isDeleted = Boolean(msg.deletedForEveryoneAt);
  const isMe = strId(msg.sender) === strId(viewerId);
  const transMap = msg.translations instanceof Map
    ? Object.fromEntries(msg.translations)
    : (msg.translations || {});

  let deliveryStatus = 'sent';
  if (isMe) {
    if (peerReadSeq >= msg.seq) deliveryStatus = 'read';
    else if (peerDeliveredSeq >= msg.seq) deliveryStatus = 'delivered';
  }

  const convIdStr = strId(conversationId || msg.conversation);
  const mediaBase = `/api/chat/conversations/${convIdStr}/messages/${strId(msg._id)}/media`;

  const listenedByOthers = Array.isArray(msg.audio?.listenedBy)
    ? msg.audio.listenedBy.some((entry) => strId(entry?.user) !== strId(msg.sender))
    : false;
  const listenedByMe = Array.isArray(msg.audio?.listenedBy)
    ? msg.audio.listenedBy.some((entry) => strId(entry?.user) === strId(viewerId))
    : false;

  return {
    _id: msg._id,
    conversation: convIdStr,
    seq: msg.seq,
    clientId: msg.clientId,
    sender: strId(msg.sender),
    senderRole: msg.senderRole,
    senderName: msg.senderName || '',
    recipientScope: msg.recipientScope || 'everyone',
    isMe,
    kind: isDeleted ? 'text' : (msg.kind || 'text'),
    isDeleted,
    text: isDeleted ? '' : (msg.text || ''),
    lang: msg.lang || 'ar',
    translation: (!isDeleted && msg.kind === 'text') ? (transMap[viewerLang] || '') : '',
    replyTo: isDeleted ? null : (msg.replyTo || null),
    audio: (!isDeleted && msg.kind === 'voice')
      ? {
          url: mediaBase,
          contentType: msg.audio?.contentType || 'audio/mp4',
          size: msg.audio?.size || 0,
          durationSeconds: msg.audio?.durationSeconds || 0,
          waveform: msg.audio?.waveform || [],
          isListened: isMe ? listenedByOthers : listenedByMe,
          timestampNotes: (msg.audio?.timestampNotes || []).map((n) => ({
            _id: n._id,
            second: n.second,
            author: strId(n.author),
            authorName: n.authorName,
            text: n.text,
            createdAt: n.createdAt,
          })),
        }
      : null,
    attachment: (!isDeleted && ['image', 'video', 'pdf'].includes(msg.kind))
      ? {
          url: mediaBase,
          contentType: msg.attachment?.contentType || '',
          name: msg.attachment?.name || 'attachment',
          size: msg.attachment?.size || 0,
        }
      : null,
    ayahCard: (!isDeleted && msg.kind === 'ayah_card') ? (msg.ayahCard || null) : null,
    activityCard: (!isDeleted && ['session_summary', 'homework_card'].includes(msg.kind))
      ? (msg.activityCard || null)
      : null,
    reactions: isDeleted ? [] : (msg.reactions || []).map((r) => ({
      emoji: r.emoji,
      user: strId(r.user),
      userName: r.userName,
    })),
    isStarred: Array.isArray(msg.starredBy)
      ? msg.starredBy.some((u) => strId(u) === strId(viewerId))
      : false,
    deliveryStatus,
    editedAt: msg.editedAt || null,
    deletedForEveryoneAt: msg.deletedForEveryoneAt || null,
    createdAt: msg.createdAt,
  };
}

async function broadcastConversationEvent(conversation, members, eventPayload, { excludeUserId = null, messageForScopeCheck = null } = {}) {
  const deliveries = [];
  for (const m of members || []) {
    const uid = strId(m.user);
    if (!uid || (excludeUserId && uid === strId(excludeUserId))) continue;
    if (messageForScopeCheck && !canViewerSeeMessage(messageForScopeCheck, uid, m.role, conversation)) {
      continue;
    }
    deliveries.push(
      publishRealtimeNotification(uid, {
        ...eventPayload,
        conversationId: strId(conversation._id),
      })
    );
  }
  await Promise.allSettled(deliveries);
}

async function dispatchChatNotifications({ conversation, members, senderUser, message }) {
  const now = new Date();
  const preview = defaultPreviewText(message.kind, message.text);
  const senderLabel = senderUser?.name || message.senderName || 'رسالة جديدة';

  const tasks = [];
  for (const m of members || []) {
    const targetId = strId(m.user);
    if (!targetId || targetId === strId(senderUser?.id || senderUser?._id || message.sender)) continue;
    if (m.role === 'guardian_observer') continue;
    if (!canViewerSeeMessage(message, targetId, m.role, conversation)) continue;
    if (m.mutedUntil && new Date(m.mutedUntil) > now) continue;

    let actionUrl = `/messages?c=${strId(conversation._id)}`;
    if (m.role === 'teacher') actionUrl = `/teacher/dashboard?tab=messages&c=${strId(conversation._id)}`;
    else if (m.role === 'student') actionUrl = `/student/dashboard?tab=messages&c=${strId(conversation._id)}`;
    else if (m.role.startsWith('guardian')) actionUrl = `/guardian/dashboard?tab=messages&c=${strId(conversation._id)}`;

    tasks.push(
      notifyUser(targetId, {
        type: 'chat-message',
        title: {
          ar: conversation.type === 'group_circle'
            ? `${conversation.title?.ar || 'حلقة قرآنية'} — ${senderLabel}`
            : `رسالة من ${senderLabel}`,
          en: `New message from ${senderLabel}`,
        },
        message: {
          ar: preview.slice(0, 160),
          en: preview.slice(0, 160),
        },
        data: {
          actionUrl,
          metadata: {
            conversationId: strId(conversation._id),
            messageId: strId(message._id),
            seq: message.seq,
            kind: message.kind,
          },
        },
        priority: 'high',
        channels: {
          inApp: { enabled: true },
          push: { enabled: true },
          email: { enabled: false },
          telegram: { enabled: false },
          sms: { enabled: false },
        },
      }).catch(() => null)
    );
  }

  await Promise.allSettled(tasks);
}

async function clearConversationNotifications(userId, conversationId) {
  if (!isValidId(userId) || !isValidId(conversationId)) return;
  await Notification.updateMany(
    {
      user: userId,
      type: { $in: ['chat-message', 'session-chat-message'] },
      'data.metadata.conversationId': String(conversationId),
      isRead: false,
    },
    {
      $set: { isRead: true, readAt: new Date() },
    }
  );
}

async function getTotalUnreadCount(userId) {
  if (!isValidId(userId)) return 0;
  const memberships = await ConversationMember.find({
    user: userId,
    isArchived: { $ne: true },
    role: { $ne: 'guardian_observer' },
  })
    .select('conversation lastReadSeq role')
    .limit(150)
    .lean();
  if (!memberships.length) return 0;

  const convIds = memberships.map((m) => m.conversation);
  const convs = await Conversation.find({
    _id: { $in: convIds },
    isActive: true,
    lastSeq: { $gt: 0 },
  })
    .select('_id lastSeq lastMessagePreview')
    .lean();

  const convMap = new Map(convs.map((c) => [strId(c._id), c]));
  let total = 0;
  for (const m of memberships) {
    const conv = convMap.get(strId(m.conversation));
    if (!conv) continue;
    if (
      conv.lastMessagePreview?.recipientScope === 'teacher_only' &&
      m.role === 'student' &&
      strId(conv.lastMessagePreview.sender) !== strId(userId) &&
      Number(conv.lastSeq || 0) - Number(m.lastReadSeq || 0) === 1
    ) {
      continue;
    }
    total += Math.max(0, Number(conv.lastSeq || 0) - Number(m.lastReadSeq || 0));
  }
  return total;
}

async function publishAutomatedConversationCard({
  teacherDoc,
  studentId = null,
  guardianUserId = null,
  circleDoc = null,
  senderUserId,
  senderName = 'المعلم',
  kind,
  text = '',
  activityCard,
  clientId,
}) {
  if (!teacherDoc?._id || !teacherDoc?.user) return null;
  if (!['session_summary', 'homework_card'].includes(kind) || !activityCard) return null;

  let conversation = null;
  if (isValidId(guardianUserId) && isValidId(studentId)) {
    conversation = await ensureGuardianTeacherConversation({ teacherDoc, guardianUserId, studentId });
  } else if (circleDoc?._id) {
    conversation = await ensureGroupCircleConversation(circleDoc, teacherDoc);
  } else if (isValidId(studentId)) {
    conversation = await ensureDirectConversation({ teacherDoc, studentId });
  }
  if (!conversation) return null;

  const resolvedSender = isValidId(senderUserId) ? senderUserId : teacherDoc.user;
  const dedupeClientId = String(clientId || `auto_${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).slice(0, 80);

  const existing = await ChatMessage.findOne({ sender: resolvedSender, clientId: dedupeClientId }).lean();
  if (existing) return existing;

  const updatedConv = await Conversation.findByIdAndUpdate(
    conversation._id,
    { $inc: { lastSeq: 1 } },
    { returnDocument: 'after' }
  );
  if (!updatedConv) return null;

  const previewText = defaultPreviewText(kind, text || activityCard.title || '');
  let created;
  try {
    created = await ChatMessage.create({
      conversation: conversation._id,
      seq: updatedConv.lastSeq,
      clientId: dedupeClientId,
      sender: resolvedSender,
      senderRole: 'teacher',
      senderName,
      recipientScope: 'everyone',
      kind,
      text: String(text || '').slice(0, 2000),
      lang: 'ar',
      activityCard: { ...activityCard, cardType: activityCard.cardType || kind },
      sessionRef: activityCard.sessionId || null,
    });
  } catch (createError) {
    if (createError?.code !== 11000) throw createError;
    const concurrentlyCreated = await ChatMessage.findOne({ sender: resolvedSender, clientId: dedupeClientId }).lean();
    if (concurrentlyCreated) {
      await Conversation.updateOne(
        { _id: conversation._id, lastSeq: updatedConv.lastSeq },
        { $inc: { lastSeq: -1 } }
      ).catch(() => {});
      return concurrentlyCreated;
    }
    throw createError;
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
            senderRole: 'teacher',
            senderName,
            recipientScope: 'everyone',
            kind: created.kind,
            text: previewText,
            createdAt: now,
          },
        },
      }
    ),
    ConversationMember.updateOne(
      { conversation: conversation._id, user: resolvedSender },
      { $max: { lastDeliveredSeq: created.seq, lastReadSeq: created.seq } }
    ),
  ]);

  const members = await ConversationMember.find({ conversation: conversation._id })
    .select('user role mutedUntil')
    .lean();

  const publicBroadcastDto = presentMessage(created, {
    viewerId: null,
    viewerLang: 'ar',
    peerReadSeq: 0,
    peerDeliveredSeq: 0,
    conversationId: conversation._id,
  });

  broadcastConversationEvent(conversation, members, {
    type: 'chat:message',
    message: publicBroadcastDto,
  }).catch(() => {});

  return created;
}

module.exports = {
  ALLOWED_REACTIONS,
  isValidId,
  strId,
  sanitizeWaveform,
  defaultPreviewText,
  upsertMember,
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
  publishAutomatedConversationCard,
};
