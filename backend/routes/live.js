const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const { AccessToken, TrackSource, RoomServiceClient } = require('livekit-server-sdk');
const LiveSession = require('../models/LiveSession');
const User = require('../models/User');
const Session = require('../models/Session');
const Teacher = require('../models/Teacher');
const Guardian = require('../models/Guardian');
const GroupCircle = require('../models/GroupCircle');
const AdminAuditLog = require('../models/AdminAuditLog');
const { verifyAccessToken, requireRole } = require('../middleware/auth');
const { sessionParticipantWindow } = require('../services/sessionAccess');
const {
  buildInitialClassroomState,
  ensureClassroomStarted,
  normalizeClassroomState,
  computeParticipantCapabilities,
  registerAdmittedStudent,
  applyParticipantModeration,
  diffClassroomAuditEvents,
  applyHostStatePatch,
  recordStudentGameAnswer,
  recordActiveListenerBell,
  recordStudentWhiteboardAction,
  recordStudentMushafPointer,
  recordStudentHandRaise,
  recordClassroomChatMessage,
  presentClassroomState,
} = require('../services/classroomStateService');

const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || '';
const LIVEKIT_URL = process.env.LIVEKIT_URL || '';

let customRoomServiceFactory = null;

function isLiveKitConfigured() {
  return Boolean(LIVEKIT_API_KEY && LIVEKIT_API_SECRET && LIVEKIT_URL);
}

function getLiveKitRoomService() {
  if (typeof customRoomServiceFactory === 'function') {
    return customRoomServiceFactory();
  }
  if (!isLiveKitConfigured() || typeof RoomServiceClient !== 'function') return null;
  if (LIVEKIT_URL.includes('.example.')) return null;
  const httpUrl = LIVEKIT_URL.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  return new RoomServiceClient(httpUrl, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
}

function withSfuTimeout(promise, ms = 1400) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]).catch(() => null);
}

async function closeLiveKitRoomIfActive(roomName) {
  if (!roomName) return;
  const roomService = getLiveKitRoomService();
  if (!roomService) return;
  await withSfuTimeout(roomService.deleteRoom(String(roomName)), 1200);
}

function collectStudentIdsForPolicy(bookedSession, normState, sfuParticipants = []) {
  const set = new Set();
  if (bookedSession?.student) set.add(String(bookedSession.student));
  if (Array.isArray(bookedSession?.attendance)) {
    for (const entry of bookedSession.attendance) {
      if (entry?.student) set.add(String(entry.student));
    }
  }
  for (const sid of normState?.moderation?.admittedStudentIds || []) {
    if (sid) set.add(String(sid));
  }
  for (const sid of normState?.moderation?.mutedStudentIds || []) {
    if (sid) set.add(String(sid));
  }
  if (Array.isArray(sfuParticipants)) {
    for (const participant of sfuParticipants) {
      const rawIdentity = String(participant?.identity || '').trim();
      if (rawIdentity.startsWith('student:')) {
        const sid = rawIdentity.slice('student:'.length).trim();
        if (sid) set.add(sid);
      }
    }
  }
  return Array.from(set);
}

function buildPublishSourcesFromCapabilities(capabilities = {}) {
  const sources = [];
  if (capabilities.canPublishMic) sources.push(TrackSource.MICROPHONE);
  if (capabilities.canPublishCamera) sources.push(TrackSource.CAMERA);
  if (capabilities.canScreenShare) {
    sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  }
  return sources;
}

async function enforceRoomMediaPolicy(liveSession, rawState, bookedSession) {
  const roomName = liveSession?.roomId ? String(liveSession.roomId) : '';
  if (!roomName) return;
  const roomService = getLiveKitRoomService();
  if (!roomService || typeof roomService.updateParticipant !== 'function') return;

  const sessionType = bookedSession?.type || '';
  const normState = normalizeClassroomState(rawState, { sessionType });
  const sessionEnded = Boolean(liveSession.endedAt || normState.controls.sessionEnded);
  const sfuParticipants = typeof roomService.listParticipants === 'function'
    ? await withSfuTimeout(roomService.listParticipants(roomName), 1200)
    : null;
  const studentIds = collectStudentIdsForPolicy(
    bookedSession,
    normState,
    Array.isArray(sfuParticipants) ? sfuParticipants : []
  );
  if (studentIds.length === 0) return;

  await Promise.all(
    studentIds.map((sid) => {
      const caps = computeParticipantCapabilities(normState, {
        role: 'student',
        userId: sid,
        isHost: false,
        isObserver: false,
        sessionEnded,
        sessionType,
      });
      const publishSources = buildPublishSourcesFromCapabilities(caps);
      const canPublish = publishSources.length > 0;
      return withSfuTimeout(
        roomService.updateParticipant(roomName, `student:${sid}`, {
          permission: {
            canSubscribe: true,
            canPublish,
            canPublishSources: publishSources,
            canPublishData: Boolean(caps.canPublishData),
          },
        }),
        1400
      );
    })
  );
}

async function createToken({
  roomName,
  identity,
  participantName,
  capabilities = {},
  isObserver = false,
  ttlMinutes = 60,
}) {
  const safeMinutes = Math.min(90, Math.max(45, Number.parseInt(ttlMinutes, 10) || 60));
  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name: isObserver ? 'مراقب ولي الأمر' : participantName,
    ttl: `${safeMinutes}m`,
  });

  const publishSources = buildPublishSourcesFromCapabilities(capabilities);
  const canPublish = !isObserver && publishSources.length > 0;

  at.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish,
    ...(canPublish ? { canPublishSources: publishSources } : {}),
    canSubscribe: true,
    canPublishData: !isObserver && Boolean(capabilities.canPublishData),
    ...(isObserver ? { hidden: true } : {}),
  });

  return at.toJwt();
}

async function sessionIncludesStudent(session, studentId) {
  if (!session || !studentId) return false;
  const id = String(studentId);

  if (session.student && String(session.student) === id) return true;
  if (session.attendance?.some((entry) => entry.student && String(entry.student) === id)) return true;

  // Group-circle lessons: `attendance` is the authoritative paid roster.
  // Circle membership alone (paused / zero-credit students) never grants a seat.
  return false;
}

async function getRoomAccess(liveSession, user, { allowEndedStateRead = false, allowHostReopen = false } = {}) {
  if (!liveSession || !user) {
    return { allowed: false, isHost: false, isObserver: false, bookedSession: null, sessionEnded: false };
  }

  if (user.role === 'admin') {
    const bookedSession = liveSession.session
      ? await Session.findById(liveSession.session).select('student teacher circle attendance scheduledAt duration timezone status type')
      : null;
    const sessionEnded = Boolean(
      liveSession.endedAt ||
      liveSession.classroomState?.controls?.sessionEnded ||
      bookedSession?.status === 'completed'
    );
    return { allowed: true, isHost: true, isObserver: false, bookedSession, sessionEnded };
  }

  if (!liveSession.session) {
    return { allowed: false, isHost: false, isObserver: false, bookedSession: null, sessionEnded: false };
  }

  const bookedSession = await Session.findById(liveSession.session)
    .select('student teacher circle attendance scheduledAt duration timezone status type');

  if (!bookedSession) {
    return { allowed: false, isHost: false, isObserver: false, bookedSession: null, sessionEnded: false };
  }

  const sessionEnded = Boolean(
    liveSession.endedAt ||
    liveSession.classroomState?.controls?.sessionEnded ||
    bookedSession.status === 'completed'
  );

  const allowedStatuses = allowEndedStateRead ? ['accepted', 'completed'] : ['accepted'];
  if (!allowedStatuses.includes(bookedSession.status)) {
    return { allowed: false, isHost: false, isObserver: false, bookedSession, sessionEnded };
  }

  if (sessionEnded && !allowEndedStateRead) {
    const canTeacherReopen = allowHostReopen && user.role === 'teacher' && bookedSession.status === 'accepted';
    if (!canTeacherReopen) {
      return { allowed: false, isHost: false, isObserver: false, bookedSession, sessionEnded: true };
    }
  }

  const withinWindow = (allowEndedStateRead && sessionEnded)
    ? true
    : sessionParticipantWindow(bookedSession).within;

  if (user.role === 'teacher') {
    const teacher = await Teacher.findOne({ user: user.id }).select('_id');
    const allowed = Boolean(teacher && String(bookedSession.teacher) === String(teacher._id)) && withinWindow;
    return { allowed, isHost: allowed, isObserver: false, bookedSession, sessionEnded };
  }

  if (user.role === 'student') {
    const assigned = await sessionIncludesStudent(bookedSession, user.id);
    const allowed = assigned && withinWindow;
    return { allowed, isHost: false, isObserver: false, bookedSession, sessionEnded };
  }

  if (user.role === 'guardian') {
    const guardian = await Guardian.findOne({ user: user.id, isActive: true }).select('children.student children.permissions');
    if (!guardian) {
      return { allowed: false, isHost: false, isObserver: true, observedChildIds: [], bookedSession, sessionEnded };
    }

    const observedChildIds = [];
    for (const child of guardian.children || []) {
      const canObserve = child?.permissions?.viewAttendance !== false;
      if (canObserve && (await sessionIncludesStudent(bookedSession, child.student))) {
        observedChildIds.push(String(child.student));
      }
    }

    const allowed = observedChildIds.length > 0 && withinWindow;
    return { allowed, isHost: false, isObserver: true, observedChildIds, bookedSession, sessionEnded };
  }

  // Supervisors need an explicit future assignment model; fail closed until then.
  return { allowed: false, isHost: false, isObserver: false, bookedSession, sessionEnded };
}

/**
 * A parent sitting next to a 6-year-old must be able to join the lesson *as the
 * child* without logging out. This resolver proves the guardian→child link,
 * that the child is a minor, and that the child owns a seat in this lesson.
 */
async function resolveGuardianChildParticipant(user, studentId, bookedSession) {
  if (!user || user.role !== 'guardian') {
    return { ok: false, status: 403, code: 'CHILD_PARTICIPANT_GUARDIAN_ONLY', message: 'هذا الوضع متاح لحساب ولي الأمر فقط' };
  }
  const targetId = String(studentId || '').trim();
  if (!mongoose.Types.ObjectId.isValid(targetId)) {
    return { ok: false, status: 400, code: 'INVALID_STUDENT_ID', message: 'معرّف الطفل غير صالح' };
  }
  if (!bookedSession || bookedSession.status !== 'accepted'
    || !(await sessionIncludesStudent(bookedSession, targetId))) {
    return { ok: false, status: 403, code: 'CHILD_NOT_IN_SESSION', message: 'هذا الطفل غير مسجل في هذه الحصة' };
  }

  const guardian = await Guardian.findOne({
    user: user.id,
    isActive: true,
    'children.student': targetId,
  }).select('children.student children.permissions').lean();
  if (!guardian) {
    return { ok: false, status: 403, code: 'CHILD_NOT_LINKED', message: 'هذا الطفل غير مرتبط بحساب ولي الأمر' };
  }

  const child = await User.findOne({ _id: targetId, role: 'student', isActive: { $ne: false } })
    .select('name age isManagedChild managedByGuardian avatar')
    .lean();
  if (!child) {
    return { ok: false, status: 404, code: 'CHILD_NOT_FOUND', message: 'ملف الطفل غير موجود' };
  }

  const age = Number(child.age);
  const isMinor = child.isManagedChild === true
    || (Number.isFinite(age) && age > 0 && age < 18);
  if (!isMinor) {
    return {
      ok: false,
      status: 403,
      code: 'CHILD_PARTICIPANT_ADULT_NOT_ALLOWED',
      message: 'الدخول باسم الطالب مخصص للأبناء القُصّر فقط. الطالب البالغ يدخل بحسابه.',
    };
  }
  if (child.managedByGuardian && String(child.managedByGuardian) !== String(user.id)) {
    return { ok: false, status: 403, code: 'CHILD_NOT_LINKED', message: 'هذا الطفل غير مرتبط بحساب ولي الأمر' };
  }

  return { ok: true, child };
}

function presentLiveSession(liveSession, access) {
  const value = typeof liveSession.toObject === 'function'
    ? liveSession.toObject()
    : { ...liveSession };

  return {
    ...value,
    scheduledAt: access?.bookedSession?.scheduledAt || value.scheduledAt,
    timezone: access?.bookedSession?.timezone || value.timezone || 'Africa/Cairo',
    canManage: Boolean(access?.isHost),
    isObserver: Boolean(access?.isObserver),
  };
}

async function buildSessionContext(liveSession, bookedSession) {
  if (!liveSession) return null;
  const studentIds = new Set();
  if (bookedSession?.student) {
    studentIds.add(String(bookedSession.student));
  }
  if (Array.isArray(bookedSession?.attendance)) {
    for (const entry of bookedSession.attendance) {
      if (entry?.student) studentIds.add(String(entry.student));
    }
  }
  let roster = [];
  if (studentIds.size > 0) {
    const users = await User.find({ _id: { $in: Array.from(studentIds) } }).select('_id name').lean().catch(() => []);
    roster = users.map((u) => ({
      id: `student:${u._id}`,
      userId: String(u._id),
      name: String(u.name || 'طالب').trim(),
      avatar: String(u.name || 'ط').trim().charAt(0) || 'ط',
    }));
  }
  let teacherId = null;
  let teacherName = '';
  if (bookedSession?.teacher) {
    if (typeof bookedSession.teacher === 'object' && bookedSession.teacher._id) {
      teacherId = String(bookedSession.teacher._id);
      teacherName = String(
        bookedSession.teacher.personalInfo?.fullName || bookedSession.teacher.user?.name || ''
      ).trim();
    } else {
      teacherId = String(bookedSession.teacher);
    }
    if (!teacherName && teacherId && (Boolean(mongoose.connection?.db) || Teacher.findById !== mongoose.Model.findById)) {
      try {
        const q = Teacher.findById(teacherId);
        const teacherDoc = typeof q?.select === 'function'
          ? await q.select('personalInfo.fullName user').lean()
          : await q;
        teacherName = String(teacherDoc?.personalInfo?.fullName || '').trim();
        if (!teacherName && teacherDoc?.user) {
          const uDoc = await User.findById(teacherDoc.user).select('name').lean().catch(() => null);
          teacherName = String(uDoc?.name || '').trim();
        }
      } catch {
        // non-blocking
      }
    }
  }
  return {
    sessionId: bookedSession?._id ? String(bookedSession._id) : null,
    sessionType: bookedSession?.type || 'regular',
    teacherId,
    teacherName,
    title: liveSession.title || 'حلقة تعليمية',
    subject: liveSession.subject || 'quran',
    scheduledAt: bookedSession?.scheduledAt || liveSession.scheduledAt || null,
    duration: bookedSession?.duration || 60,
    roster,
  };
}

async function syncBookedSessionLiveLink(bookedSession, roomId) {
  if (!bookedSession?._id || !roomId) return;
  if (!mongoose.connection?.db && Session.updateOne === mongoose.Model.updateOne) return;
  await Session.updateOne(
    { _id: bookedSession._id, status: 'accepted' },
    {
      $set: {
        meetingLink: `/live/${roomId}`,
        meetingProvider: 'livekit',
      },
    },
  );
}

async function canManageRoom(roomId, user) {
  const liveSession = await findLiveSessionByRoomOrSession(roomId);
  if (!liveSession) return { liveSession: null, access: null };

  const access = await getRoomAccess(liveSession, user);
  if (!access.allowed || !access.isHost) return { liveSession, access };

  return { liveSession, access };
}

// Booked sessions store their academy room link as `/live/session_<sessionId>`
// (meetingService) while API callers may also pass the raw 24-hex session id.
// Random provisioned rooms use `session_<32-hex>` and never collide with this.
function bookedSessionIdFromRoomName(roomName) {
  const value = String(roomName || '').trim();
  if (mongoose.Types.ObjectId.isValid(value) && /^[a-f0-9]{24}$/i.test(value)) return value;
  const match = value.match(/^session_([a-f0-9]{24})$/i);
  return match ? match[1] : null;
}

async function findLiveSessionByRoomOrSession(roomName) {
  const value = String(roomName || '').trim().slice(0, 128);
  if (!value) return null;
  let liveSession = await LiveSession.findOne({ roomId: value });
  if (liveSession) return liveSession;
  const bookedId = bookedSessionIdFromRoomName(value);
  if (bookedId) liveSession = await LiveSession.findOne({ session: bookedId });
  return liveSession || null;
}

router.get('/status', (_req, res) => {
  res.json({ configured: isLiveKitConfigured() });
});

router.post('/demo-room', verifyAccessToken, requireRole('admin'), async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'Route not found' });
  }

  try {
    const roomId = `demo-${Date.now()}`;
    const session = await LiveSession.create({
      roomId,
      createdBy: req.user.id,
      title: 'غرفة تطوير — وَحْيٌ وَنَمَاء',
      description: 'Development-only LiveKit room',
      subject: 'quran',
      isLive: false,
      participants: 0,
    });
    return res.status(201).json({
      ...presentLiveSession(session, { isHost: true, isObserver: false }),
      configured: isLiveKitConfigured(),
    });
  } catch (error) {
    return res.status(500).json({ error: 'Failed to create demo room' });
  }
});

router.post('/token', verifyAccessToken, async (req, res) => {
  try {
    const { roomName } = req.body;
    if (!roomName) return res.status(400).json({ message: 'Room name is required' });

    if (!isLiveKitConfigured()) {
      return res.status(503).json({ message: 'LiveKit is not configured' });
    }

    let liveSession = await findLiveSessionByRoomOrSession(roomName);
    const bookedIdFromRoom = bookedSessionIdFromRoomName(roomName);

    if (!liveSession && bookedIdFromRoom) {
      const bookedSession = await Session.findById(bookedIdFromRoom).select('_id student circle teacher attendance scheduledAt duration timezone status type');
      if (bookedSession && bookedSession.status === 'accepted') {
        const preflightAccess = await getRoomAccess({ session: bookedSession._id }, req.user);
        if (!preflightAccess.allowed) {
          return res.status(403).json({ message: 'You are not assigned to this live session' });
        }
        const roomId = `session_${crypto.randomBytes(16).toString('hex')}`;
        try {
          liveSession = await LiveSession.create({
            roomId,
            session: bookedSession._id,
            createdBy: req.user.id,
            title: bookedSession.type === 'trial' ? 'حصة تجريبية' : 'حلقة تعليمية',
            description: 'غرفة الأكاديمية المباشرة الموحدة',
            subject: 'quran',
            isLive: false,
            participants: 0,
            classroomState: buildInitialClassroomState({ sessionType: bookedSession.type || '' }),
          });
        } catch (createError) {
          // Teacher and student may join at the same instant: the unique
          // `session` index lets exactly one room win; everyone reuses it.
          if (createError?.code !== 11000) throw createError;
          liveSession = await LiveSession.findOne({ session: bookedSession._id });
        }
        if (liveSession) await syncBookedSessionLiveLink(bookedSession, liveSession.roomId);
      }
    }

    if (!liveSession) return res.status(404).json({ message: 'Session not found' });

    const baseAccess = await getRoomAccess(liveSession, req.user, { allowHostReopen: true });

    let access = baseAccess;
    let childParticipant = null;
    const requestedMode = String(req.body?.mode || '').trim();
    const requestedStudentId = String(req.body?.studentId || req.body?.asStudent || '').trim();

    if (requestedMode === 'child_participant') {
      if (baseAccess.sessionEnded) {
        return res.status(403).json({
          message: 'انتهت هذه الحصة بالفعل',
          code: 'SESSION_ENDED',
          sessionEnded: true,
        });
      }
      // Child mode is authorized by the guardian→child link and the child's own
      // seat; a restrictive observer permission must not block a parent who owns
      // the child profile from helping them join.
      const ticket = await resolveGuardianChildParticipant(
        req.user,
        requestedStudentId,
        baseAccess.bookedSession,
      );
      if (!ticket.ok) {
        return res.status(ticket.status || 403).json({
          message: ticket.message,
          code: ticket.code,
        });
      }
      const withinWindow = baseAccess.bookedSession
        && sessionParticipantWindow(baseAccess.bookedSession).within;
      if (!withinWindow) {
        return res.status(403).json({
          message: 'تتاح القاعة قبل موعد الحصة بنصف ساعة فقط',
          code: 'LIVE_OUTSIDE_JOIN_WINDOW',
        });
      }
      childParticipant = ticket.child;
      // Same LiveKit room, student identity, full mic/camera/recitation rights.
      access = {
        ...baseAccess,
        allowed: true,
        isObserver: false,
        isChildParticipant: true,
        observedChildIds: [String(childParticipant._id)],
      };
    } else if (!baseAccess.allowed) {
      return res.status(403).json({
        message: baseAccess.sessionEnded ? 'انتهت هذه الحصة بالفعل' : 'You are not assigned to this live session',
        ...(baseAccess.sessionEnded ? { code: 'SESSION_ENDED', sessionEnded: true } : {}),
      });
    }

    // The effective actor is the child when a guardian starts the lesson for them.
    const effectiveUser = childParticipant
      ? {
        ...req.user,
        id: String(childParticipant._id),
        role: 'student',
        name: childParticipant.name,
      }
      : req.user;
    const role = effectiveUser.role;
    const effectiveUserId = String(effectiveUser.id);

    const sessionType = access.bookedSession?.type || '';

    if (access.isHost && access.sessionEnded && access.bookedSession?.status === 'accepted') {
      const reopenedState = applyHostStatePatch(
        liveSession.classroomState,
        { controls: { sessionEnded: false, endedAtMs: 0 } },
        { sessionType }
      );
      liveSession.endedAt = null;
      liveSession.endedBy = null;
      await persistClassroomState(liveSession, reopenedState);
    }

    const moderationGate = evaluateClassroomModerationGate(
      liveSession.classroomState,
      access,
      effectiveUser,
      { sessionType, allowEndedRead: false }
    );
    if (moderationGate.blocked) {
      return res.status(moderationGate.status).json({
        message: moderationGate.message,
        code: moderationGate.code,
      });
    }

    if (access.isHost) {
      const started = ensureClassroomStarted(liveSession.classroomState, { sessionType });
      if (started.changed) {
        await persistClassroomState(liveSession, started.state);
      }
    }
    if (role === 'student' && !access.isObserver) {
      const admission = registerAdmittedStudent(liveSession.classroomState, effectiveUserId, { sessionType });
      if (admission.changed) {
        await persistClassroomState(liveSession, admission.state);
      }
    }

    if (access.isObserver) {
      const becamePresent = markObserverPresence(liveSession.roomId, req.user.id);
      if (becamePresent) {
        broadcastClassroomSseState(liveSession, liveSession.classroomState);
      }
    }

    const capabilities = computeParticipantCapabilities(liveSession.classroomState, {
      role,
      userId: effectiveUserId,
      isHost: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      sessionEnded: false,
      sessionType,
    });
    const publishSources = buildPublishSourcesFromCapabilities(capabilities);
    const canPublish = !access.isObserver && publishSources.length > 0;

    // Never expose the account email to other participants; use the display name.
    const participantUser = childParticipant
      ? childParticipant
      : await User.findById(effectiveUserId).select('name').lean().catch(() => null);
    const participantName = String(
      participantUser?.name || req.body?.participantName || role
    ).trim().slice(0, 80) || role;
    const identity = `${role}:${effectiveUserId}`;

    const token = await createToken({
      roomName: liveSession.roomId,
      identity,
      participantName,
      capabilities,
      isObserver: Boolean(access.isObserver),
      ttlMinutes: 60,
    });
    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);
    return res.json({
      token,
      roomId: liveSession.roomId,
      serverUrl: LIVEKIT_URL,
      sessionContext,
      classroomState: presentClassroomState(liveSession.classroomState, {
        isHost: access.isHost,
        isObserver: access.isObserver,
        viewerUserId: effectiveUserId,
        viewerRole: role,
        observedChildIds: access.observedChildIds || [],
        observerPresent: isObserverPresentInRoom(liveSession.roomId),
        sessionEnded: false,
        sessionType,
      }),
      permissions: {
        role,
        isHost: access.isHost,
        isObserver: access.isObserver,
        isChildParticipant: Boolean(childParticipant),
        ...(childParticipant ? {
          studentId: effectiveUserId,
          childName: participantName,
          guardianId: String(req.user.id),
        } : {}),
        displayName: participantName,
        canPublish,
        canPublishMic: Boolean(capabilities.canPublishMic),
        canPublishCamera: Boolean(capabilities.canPublishCamera),
        canScreenShare: Boolean(capabilities.canScreenShare),
      },
    });
  } catch (error) {
    console.error('Token generation error:', error);
    return res.status(500).json({ message: 'Failed to generate token' });
  }
});

function evaluateRoomAccessSync(liveSession, user, { sessionMap, circleStudentsMap, teacherId, guardianChildIds }) {
  if (!liveSession || !user) {
    return { allowed: false, isHost: false, isObserver: false, bookedSession: null };
  }

  const bookedSession = liveSession.session
    ? sessionMap.get(String(liveSession.session)) || null
    : null;

  if (user.role === 'admin') {
    return { allowed: true, isHost: true, isObserver: false, bookedSession };
  }

  if (!liveSession.session || !bookedSession || bookedSession.status !== 'accepted') {
    return { allowed: false, isHost: false, isObserver: false, bookedSession };
  }

  if (!sessionParticipantWindow(bookedSession).within) {
    return {
      allowed: false,
      isHost: false,
      isObserver: user.role === 'guardian',
      bookedSession,
    };
  }

  const includesStudent = (sid) => {
    if (!sid) return false;
    const idStr = String(sid);
    if (bookedSession.student && String(bookedSession.student) === idStr) return true;
    if (bookedSession.attendance?.some((entry) => entry.student && String(entry.student) === idStr)) return true;
    return false;
  };

  if (user.role === 'teacher') {
    const allowed = Boolean(teacherId && String(bookedSession.teacher) === String(teacherId));
    return { allowed, isHost: allowed, isObserver: false, bookedSession };
  }

  if (user.role === 'student') {
    const allowed = includesStudent(user.id);
    return { allowed, isHost: false, isObserver: false, bookedSession };
  }

  if (user.role === 'guardian') {
    const allowed = (guardianChildIds || []).some((childId) => includesStudent(childId));
    return { allowed, isHost: false, isObserver: true, bookedSession };
  }

  return { allowed: false, isHost: false, isObserver: false, bookedSession };
}

router.get('/sessions', verifyAccessToken, async (req, res) => {
  try {
    let liveFilter = {};
    const [teacherDoc, guardianDoc] = await Promise.all([
      req.user.role === 'teacher'
        ? Teacher.findOne({ user: req.user.id }).select('_id').lean()
        : Promise.resolve(null),
      req.user.role === 'guardian'
        ? Guardian.findOne({ user: req.user.id, isActive: true }).select('children.student children.permissions').lean()
        : Promise.resolve(null),
    ]);

    let preloadedSessions = null;
    if (req.user.role !== 'admin') {
      let candidateSessionFilter = null;
      if (req.user.role === 'teacher') {
        if (!teacherDoc?._id) return res.json([]);
        candidateSessionFilter = { teacher: teacherDoc._id, status: 'accepted' };
      } else if (req.user.role === 'student') {
        const circles = await GroupCircle.find({ students: req.user.id }).select('_id').lean();
        const circleIdsForStudent = circles.map((c) => c._id);
        candidateSessionFilter = {
          status: 'accepted',
          $or: [
            { student: req.user.id },
            { 'attendance.student': req.user.id },
            ...(circleIdsForStudent.length ? [{ circle: { $in: circleIdsForStudent } }] : []),
          ],
        };
      } else if (req.user.role === 'guardian') {
        const permittedChildIds = (guardianDoc?.children || [])
          .filter((c) => c?.student && c?.permissions?.viewAttendance !== false)
          .map((c) => c.student);
        if (!permittedChildIds.length) return res.json([]);
        const circles = await GroupCircle.find({ students: { $in: permittedChildIds } }).select('_id').lean();
        const circleIdsForChildren = circles.map((c) => c._id);
        candidateSessionFilter = {
          status: 'accepted',
          $or: [
            { student: { $in: permittedChildIds } },
            { 'attendance.student': { $in: permittedChildIds } },
            ...(circleIdsForChildren.length ? [{ circle: { $in: circleIdsForChildren } }] : []),
          ],
        };
      } else {
        return res.json([]);
      }

      preloadedSessions = await Session.find(candidateSessionFilter)
        .select('student teacher circle attendance scheduledAt duration timezone status')
        .lean();
      if (!preloadedSessions.length) return res.json([]);
      liveFilter = { session: { $in: preloadedSessions.map((s) => s._id) } };
    }

    const allSessions = await LiveSession.find(liveFilter).sort({ createdAt: -1 }).limit(100);
    if (allSessions.length === 0) {
      return res.json([]);
    }

    const bookedIds = Array.from(
      new Set(allSessions.map((ls) => (ls.session ? String(ls.session) : null)).filter(Boolean))
    );

    const bookedDocs = preloadedSessions
      ? preloadedSessions.filter((s) => bookedIds.includes(String(s._id)))
      : (bookedIds.length > 0
          ? await Session.find({ _id: { $in: bookedIds } })
              .select('student teacher circle attendance scheduledAt duration timezone status')
              .lean()
          : []);

    const sessionMap = new Map(bookedDocs.map((s) => [String(s._id), s]));
    const circleIds = Array.from(
      new Set(bookedDocs.map((s) => (s.circle ? String(s.circle) : null)).filter(Boolean))
    );

    const circleDocs = circleIds.length > 0
      ? await GroupCircle.find({ _id: { $in: circleIds } }).select('students').lean()
      : [];
    const circleStudentsMap = new Map(
      circleDocs.map((c) => [String(c._id), new Set((c.students || []).map((id) => String(id)))])
    );

    const teacherId = teacherDoc?._id ? String(teacherDoc._id) : null;
    const guardianChildIds = (guardianDoc?.children || [])
      .filter((c) => c?.student && c?.permissions?.viewAttendance !== false)
      .map((c) => String(c.student))
      .filter(Boolean);

    const visible = [];
    for (const liveSession of allSessions) {
      const access = evaluateRoomAccessSync(liveSession, req.user, {
        sessionMap,
        circleStudentsMap,
        teacherId,
        guardianChildIds,
      });
      if (access.allowed) {
        visible.push(presentLiveSession(liveSession, access));
      }
    }

    return res.json(visible);
  } catch (error) {
    console.error('Live session list error:', error.message);
    return res.status(500).json({ message: 'Failed to fetch sessions' });
  }
});

router.post('/sessions', verifyAccessToken, requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const { title, description, subject, sessionId } = req.body;
    if (!title) return res.status(400).json({ message: 'Title is required' });

    let bookedSession = null;

    if (req.user.role === 'teacher') {
      if (!sessionId) {
        return res.status(400).json({ message: 'A booked session is required for teacher live rooms' });
      }

      const teacher = await Teacher.findOne({ user: req.user.id }).select('_id');
      if (!teacher) return res.status(404).json({ message: 'Teacher profile not found' });

      bookedSession = await Session.findOne({
        _id: sessionId,
        teacher: teacher._id,
        status: 'accepted',
      }).select('_id student circle teacher scheduledAt duration status type');

      if (!bookedSession) {
        return res.status(403).json({ message: 'This booked session is not assigned to you or is not accepted' });
      }
      const accessWindow = sessionParticipantWindow(bookedSession);
      if (!accessWindow.within) {
        return res.status(403).json({
          message: 'The academy room opens 30 minutes before the lesson and closes one hour after its duration',
          code: 'MEETING_OUTSIDE_JOIN_WINDOW',
          opensAt: accessWindow.opensAt,
          closesAt: accessWindow.closesAt,
        });
      }
    } else if (sessionId) {
      bookedSession = await Session.findById(sessionId).select('_id student circle teacher scheduledAt status type');
      if (!bookedSession) return res.status(404).json({ message: 'Booked session not found' });
    }

    if (bookedSession) {
      const existing = await LiveSession.findOne({ session: bookedSession._id });
      if (existing) {
        await syncBookedSessionLiveLink(bookedSession, existing.roomId);
        const access = await getRoomAccess(existing, req.user);
        return res.status(200).json(presentLiveSession(existing, access));
      }
    }

    const roomId = `session_${crypto.randomBytes(16).toString('hex')}`;
    const liveSession = await LiveSession.create({
      roomId,
      session: bookedSession?._id,
      createdBy: req.user.id,
      title: String(title).slice(0, 160),
      description: String(description || '').slice(0, 1000),
      subject: String(subject || 'general').slice(0, 80),
      isLive: false,
      participants: 0,
      classroomState: buildInitialClassroomState({ sessionType: bookedSession?.type || '' }),
    });

    if (bookedSession) {
      await syncBookedSessionLiveLink(bookedSession, liveSession.roomId);
    }

    const access = await getRoomAccess(liveSession, req.user);
    return res.status(201).json(presentLiveSession(liveSession, access));
  } catch (error) {
    console.error('Create live session error:', error.message);
    return res.status(500).json({ message: 'Failed to create session' });
  }
});

router.get('/sessions/:roomId', verifyAccessToken, async (req, res) => {
  try {
    const liveSession = await findLiveSessionByRoomOrSession(req.params.roomId);
    if (!liveSession) return res.status(404).json({ message: 'Session not found' });

    const access = await getRoomAccess(liveSession, req.user, { allowEndedStateRead: true });
    if (!access.allowed) {
      return res.status(403).json({ message: 'You are not assigned to this live session' });
    }

    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);
    return res.json({
      ...presentLiveSession(liveSession, access),
      sessionEnded: Boolean(access.sessionEnded),
      sessionContext,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to get session' });
  }
});

router.delete('/sessions/:roomId', verifyAccessToken, requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const { liveSession, access } = await canManageRoom(req.params.roomId, req.user);
    if (!liveSession) return res.status(404).json({ message: 'Session not found' });
    if (!access?.allowed || !access?.isHost) return res.status(403).json({ message: 'Not authorized' });

    const linkedSessionId = liveSession.session;
    const deletedRoomPath = `/live/${liveSession.roomId}`;
    await liveSession.deleteOne();
    if (linkedSessionId) {
      await Session.updateOne(
        { _id: linkedSessionId, meetingLink: deletedRoomPath },
        { $unset: { meetingLink: 1 } }
      ).catch(() => {});
    }
    return res.json({ message: 'Session deleted successfully' });
  } catch {
    return res.status(500).json({ message: 'Failed to delete session' });
  }
});

async function endLiveSessionRoom(liveSession, actorUser = null, req = null, sessionType = '') {
  const now = Date.now();
  const prevState = liveSession.classroomState;
  const endedByUserId = typeof actorUser === 'object' && actorUser ? actorUser.id : actorUser;
  const nextState = applyHostStatePatch(
    prevState,
    { controls: { sessionEnded: true, endedAtMs: now } },
    { sessionType }
  );
  liveSession.isLive = false;
  liveSession.endedAt = new Date(now);
  if (endedByUserId && mongoose.Types.ObjectId.isValid(String(endedByUserId))) {
    liveSession.endedBy = endedByUserId;
  }
  const auditEvents = diffClassroomAuditEvents(prevState, nextState, { sessionType });
  await appendClassroomAuditEntries(liveSession, actorUser, auditEvents, req);
  await persistClassroomState(liveSession, nextState);
  await closeLiveKitRoomIfActive(liveSession.roomId);
  return nextState;
}

router.patch('/sessions/:roomId/live', verifyAccessToken, requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const wantsLive = Boolean(req.body.isLive);
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      { allowEndedStateRead: !wantsLive }
    );
    if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
    if (!access?.allowed || !access?.isHost) return res.status(403).json({ message: 'Not authorized' });

    const sessionType = access.bookedSession?.type || '';
    if (!wantsLive && req.body.endSession !== false) {
      await endLiveSessionRoom(liveSession, req.user, req, sessionType);
    } else {
      liveSession.isLive = wantsLive;
      if (wantsLive) {
        const started = ensureClassroomStarted(liveSession.classroomState, { sessionType });
        if (started.changed) {
          liveSession.classroomState = started.state;
          if (typeof liveSession.markModified === 'function') {
            liveSession.markModified('classroomState');
          }
          broadcastClassroomSseState(liveSession, started.state);
        }
      }
      if (typeof liveSession.save === 'function') {
        await liveSession.save();
      }
    }

    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);
    return res.json({
      ...presentLiveSession(liveSession, access),
      sessionEnded: !wantsLive && req.body.endSession !== false,
      sessionContext,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to update session' });
  }
});

router.post('/sessions/:roomId/end', verifyAccessToken, requireRole('teacher', 'admin'), async (req, res) => {
  try {
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      { allowEndedStateRead: true }
    );
    if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
    if (!access?.allowed || !access?.isHost) {
      return res.status(403).json({ message: 'Not authorized to end this live session' });
    }

    const sessionType = access.bookedSession?.type || '';
    const nextState = await endLiveSessionRoom(liveSession, req.user, req, sessionType);
    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);

    return res.json({
      ok: true,
      roomId: liveSession.roomId,
      sessionEnded: true,
      sessionContext,
      classroomState: presentClassroomState(nextState, {
        isHost: true,
        viewerUserId: req.user.id,
        viewerRole: req.user.role,
        observerPresent: isObserverPresentInRoom(liveSession.roomId),
        sessionEnded: true,
        sessionType,
      }),
    });
  } catch {
    return res.status(500).json({ message: 'Failed to end live session' });
  }
});

async function resolveAuthorizedRoomForState(roomName, user, accessOptions = {}) {
  let liveSession = await findLiveSessionByRoomOrSession(roomName);
  const bookedIdFromRoom = bookedSessionIdFromRoomName(roomName);

  if (!liveSession && bookedIdFromRoom) {
    const bookedSession = await Session.findById(bookedIdFromRoom)
      .select('_id student circle teacher attendance scheduledAt duration timezone status type');
    if (bookedSession && bookedSession.status === 'accepted') {
      const preflightAccess = await getRoomAccess({ session: bookedSession._id }, user);
      if (!preflightAccess.allowed) {
        return { liveSession: null, access: preflightAccess, notFound: false };
      }
      const roomId = `session_${crypto.randomBytes(16).toString('hex')}`;
      try {
          liveSession = await LiveSession.create({
            roomId,
            session: bookedSession._id,
            createdBy: user.id,
            title: bookedSession.type === 'trial' ? 'حصة تجريبية' : 'حلقة تعليمية',
            description: 'غرفة الأكاديمية المباشرة الموحدة',
            subject: 'quran',
            isLive: false,
            participants: 0,
            classroomState: buildInitialClassroomState({ sessionType: bookedSession.type || '' }),
          });
      } catch (createError) {
        if (createError?.code !== 11000) throw createError;
        liveSession = await LiveSession.findOne({ session: bookedSession._id });
      }
      if (liveSession) await syncBookedSessionLiveLink(bookedSession, liveSession.roomId);
    }
  }

  if (!liveSession) {
    return { liveSession: null, access: null, notFound: true };
  }

  const access = await getRoomAccess(liveSession, user, accessOptions);
  return { liveSession, access, notFound: false };
}

// Process-local realtime coordination structures.
// IMPORTANT: Single-instance Node runtime constraint applies until migrated to Redis
// (Pub/Sub for SSE fan-out, SET NX PX for per-room write lock, TTL keys for observer presence).
// See docs/CLASSROOM_REALTIME_ARCHITECTURE.md before enabling horizontal scale-out (>1 replica).
const roomSseSubscribers = new Map();
const roomWriteQueues = new Map();
const observerHeartbeats = new Map();

function isObserverPresentInRoom(roomId) {
  const key = String(roomId || '').trim();
  if (!key) return false;

  const subs = roomSseSubscribers.get(key);
  if (subs) {
    for (const client of subs) {
      if (client.isObserver) return true;
    }
  }

  const roomHeartbeats = observerHeartbeats.get(key);
  if (!roomHeartbeats || roomHeartbeats.size === 0) return false;
  const now = Date.now();
  for (const [uid, expiresAt] of roomHeartbeats.entries()) {
    if (expiresAt <= now) {
      roomHeartbeats.delete(uid);
    }
  }
  if (roomHeartbeats.size === 0) {
    observerHeartbeats.delete(key);
    return false;
  }
  return true;
}

function markObserverPresence(roomId, userId, ttlMs = 90000) {
  const key = String(roomId || '').trim();
  const uid = String(userId || '').trim();
  if (!key || !uid) return false;
  const wasPresent = isObserverPresentInRoom(key);
  let roomHeartbeats = observerHeartbeats.get(key);
  if (!roomHeartbeats) {
    roomHeartbeats = new Map();
    observerHeartbeats.set(key, roomHeartbeats);
  }
  roomHeartbeats.set(uid, Date.now() + ttlMs);
  return !wasPresent;
}

function clearObserverPresence(roomId, userId) {
  const key = String(roomId || '').trim();
  const uid = String(userId || '').trim();
  if (!key || !uid) return false;
  const roomHeartbeats = observerHeartbeats.get(key);
  if (roomHeartbeats) {
    roomHeartbeats.delete(uid);
    if (roomHeartbeats.size === 0) observerHeartbeats.delete(key);
  }
  return !isObserverPresentInRoom(key);
}

function evaluateClassroomModerationGate(
  rawState,
  access,
  user,
  { sessionType = '', allowEndedRead = false } = {}
) {
  if (!user || access?.isHost || user.role !== 'student') {
    return { blocked: false };
  }
  const norm = normalizeClassroomState(rawState, { sessionType });
  const uid = String(user.id || '').replace(/^student:/, '').trim();
  if (!uid) return { blocked: false };

  if (norm.moderation.removedStudentIds.includes(uid)) {
    return {
      blocked: true,
      status: 403,
      code: 'STUDENT_REMOVED_FROM_ROOM',
      message: 'تم إخراجك من هذه الحلقة بواسطة المعلم',
    };
  }

  const sessionEnded = Boolean(access?.sessionEnded || norm.controls.sessionEnded);
  if (
    !sessionEnded &&
    !allowEndedRead &&
    norm.moderation.roomLocked &&
    !norm.moderation.admittedStudentIds.includes(uid)
  ) {
    return {
      blocked: true,
      status: 403,
      code: 'ROOM_LOCKED',
      message: 'الغرفة مقفلة حالياً بعد بدء التسميع — استأذن المعلم لفتحها',
    };
  }

  return { blocked: false };
}

async function appendClassroomAuditEntries(liveSession, actorUser, events = [], req = null) {
  if (!liveSession || !Array.isArray(events) || events.length === 0) return [];
  const actorId = typeof actorUser === 'object' && actorUser ? String(actorUser.id || '') : String(actorUser || '');
  const actorRole = typeof actorUser === 'object' && actorUser ? String(actorUser.role || 'teacher') : 'teacher';
  const nowIso = new Date().toISOString();

  const builtEntries = events.map((ev) => ({
    id: `aud_${crypto.randomBytes(6).toString('hex')}`,
    roomId: String(liveSession.roomId || ''),
    actorId,
    actorRole,
    action: String(ev.action || ''),
    targetId: String(ev.targetId || ''),
    before: ev.before !== undefined ? ev.before : null,
    after: ev.after !== undefined ? ev.after : null,
    at: nowIso,
  }));

  const existingLog = Array.isArray(liveSession.classroomAuditLog)
    ? liveSession.classroomAuditLog
    : [];
  liveSession.classroomAuditLog = [...existingLog, ...builtEntries].slice(-500);
  if (typeof liveSession.markModified === 'function') {
    liveSession.markModified('classroomAuditLog');
  }

  const canWriteAuditCollection =
    (Boolean(mongoose.connection?.db) || AdminAuditLog.create !== mongoose.Model.create) &&
    mongoose.Types.ObjectId.isValid(actorId);

  if (canWriteAuditCollection) {
    await Promise.all(
      builtEntries.map((entry) =>
        AdminAuditLog.create({
          actor: actorId,
          action: `classroom.${entry.action}`,
          entityType: 'live_session',
          entityId: entry.roomId || String(liveSession._id || ''),
          reason: entry.targetId ? `target:${entry.targetId}` : '',
          metadata: entry,
          request: req
            ? {
                method: req.method,
                path: req.originalUrl,
                ip: req.ip,
                userAgent: typeof req.get === 'function' ? req.get('user-agent') : '',
              }
            : undefined,
        }).catch(() => null)
      )
    );
  }

  return builtEntries;
}

function didMediaOrTurnPolicyChange(prevRaw, nextRaw, sessionType = '') {
  const prev = normalizeClassroomState(prevRaw, { sessionType });
  const next = normalizeClassroomState(nextRaw, { sessionType });
  const prevReciter = prev.circleQueue.activeReciterId || prev.controls.activeReciterUserId || '';
  const nextReciter = next.circleQueue.activeReciterId || next.controls.activeReciterUserId || '';
  return (
    prev.controls.micPolicy !== next.controls.micPolicy ||
    prev.controls.cameraPolicy !== next.controls.cameraPolicy ||
    prev.controls.chatMode !== next.controls.chatMode ||
    prev.controls.sessionEnded !== next.controls.sessionEnded ||
    prevReciter !== nextReciter
  );
}

async function withRoomStateLock(roomKey, task) {
  const key = String(roomKey || '').trim();
  if (!key) return task();
  const prev = roomWriteQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  roomWriteQueues.set(key, chained);
  try {
    await prev;
    return await task();
  } finally {
    release();
    if (roomWriteQueues.get(key) === chained) {
      roomWriteQueues.delete(key);
    }
  }
}

function broadcastClassroomSseState(liveSession, nextState) {
  if (!liveSession?.roomId) return;
  const subs = roomSseSubscribers.get(String(liveSession.roomId));
  if (!subs || subs.size === 0) return;

  const sessionEnded = Boolean(
    liveSession.endedAt || nextState?.controls?.sessionEnded
  );
  const observerPresent = isObserverPresentInRoom(liveSession.roomId);

  for (const client of subs) {
    try {
      const presented = presentClassroomState(nextState, {
        isHost: client.isHost,
        isObserver: client.isObserver,
        viewerUserId: client.userId,
        viewerRole: client.role || '',
        observedChildIds: client.observedChildIds || [],
        observerPresent,
        sessionEnded,
        sessionType: client.sessionType || '',
      });
      if (sessionEnded) {
        presented.controls = {
          ...(presented.controls || {}),
          sessionEnded: true,
          endedAtMs:
            presented.controls?.endedAtMs ||
            (liveSession.endedAt ? new Date(liveSession.endedAt).getTime() : Date.now()),
        };
      }
      client.res.write(
        `event: classroom_state\ndata: ${JSON.stringify({
          roomId: liveSession.roomId,
          sessionEnded,
          classroomState: presented,
        })}\n\n`
      );
      if (!client.isHost && presented.capabilities?.isRemoved) {
        subs.delete(client);
        try {
          client.res.end();
        } catch {
          // ignore stream close error
        }
      }
    } catch {
      subs.delete(client);
    }
  }
  if (subs.size === 0) {
    roomSseSubscribers.delete(String(liveSession.roomId));
  }
}

async function persistClassroomState(liveSession, nextState) {
  liveSession.classroomState = nextState;
  if (typeof liveSession.markModified === 'function') {
    liveSession.markModified('classroomState');
  }
  if (typeof liveSession.save === 'function') {
    await liveSession.save();
  } else if (
    liveSession._id &&
    typeof LiveSession.updateOne === 'function' &&
    (Boolean(mongoose.connection?.db) || LiveSession.updateOne !== mongoose.Model.updateOne)
  ) {
    await LiveSession.updateOne(
      { _id: liveSession._id },
      {
        $set: {
          classroomState: nextState,
          ...(Array.isArray(liveSession.classroomAuditLog)
            ? { classroomAuditLog: liveSession.classroomAuditLog }
            : {}),
          isLive: Boolean(liveSession.isLive),
          ...(liveSession.endedAt !== undefined ? { endedAt: liveSession.endedAt } : {}),
        },
      }
    ).catch(() => {});
  }
  broadcastClassroomSseState(liveSession, nextState);
}

/**
 * Express middleware for in-class student actions (hand raise, mushaf pointer,
 * chat, game answers…): a guardian accompanying a minor may act *as that child*
 * by passing `asStudent=<id>` (query/body/header). Adult students' accounts can
 * never be impersonated this way.
 */
async function allowGuardianAsChild(req, res, next) {
  if (req.user?.role !== 'guardian') return next();
  const rawTarget = req.query?.asStudent
    || req.body?.asStudent
    || req.body?.studentId
    || req.get('X-Child-Participant');
  const studentId = String(rawTarget || '').trim();
  if (!studentId) return next();

  if (!mongoose.Types.ObjectId.isValid(studentId)) {
    return res.status(400).json({ code: 'INVALID_STUDENT_ID', message: 'معرّف الطفل غير صالح' });
  }

  try {
    const guardianLinked = await Guardian.exists({
      user: req.user.id,
      isActive: true,
      'children.student': studentId,
    });
    if (!guardianLinked) {
      return res.status(403).json({
        code: 'CHILD_NOT_LINKED',
        message: 'هذا الطفل غير مرتبط بحساب ولي الأمر',
      });
    }
    const child = await User.findOne({ _id: studentId, role: 'student', isActive: { $ne: false } })
      .select('name age isManagedChild managedByGuardian')
      .lean();
    if (!child) {
      return res.status(404).json({ code: 'CHILD_NOT_FOUND', message: 'ملف الطفل غير موجود' });
    }
    const age = Number(child.age);
    const isMinor = child.isManagedChild === true
      || (Number.isFinite(age) && age > 0 && age < 18);
    if (!isMinor) {
      return res.status(403).json({
        code: 'CHILD_PARTICIPANT_ADULT_NOT_ALLOWED',
        message: 'الدخول باسم الطالب مخصص للأبناء القُصّر فقط.',
      });
    }
    if (child.managedByGuardian && String(child.managedByGuardian) !== String(req.user.id)) {
      return res.status(403).json({
        code: 'CHILD_NOT_LINKED',
        message: 'هذا الطفل غير مرتبط بحساب ولي الأمر',
      });
    }

    req.guardianUserId = String(req.user.id);
    req.childParticipant = child;
    req.user = {
      ...req.user,
      id: String(child._id),
      role: 'student',
      name: child.name,
    };
    return next();
  } catch {
    return res.status(503).json({ message: 'تعذر التحقق من صلاحية مرافقة الطفل حالياً' });
  }
}

router.get('/sessions/:roomId/stream', verifyAccessToken, allowGuardianAsChild, async (req, res) => {
  try {
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      { allowEndedStateRead: true }
    );
    if (notFound) return res.status(404).json({ message: 'Session not found' });
    if (!access?.allowed) {
      return res.status(403).json({ message: 'You are not assigned to this live session' });
    }

    const sessionEnded = Boolean(
      access.sessionEnded ||
        liveSession.endedAt ||
        liveSession.classroomState?.controls?.sessionEnded ||
        access.bookedSession?.status === 'completed'
    );
    const sessionType = access.bookedSession?.type || '';
    const moderationGate = evaluateClassroomModerationGate(
      liveSession.classroomState,
      { ...access, sessionEnded },
      req.user,
      { sessionType, allowEndedRead: sessionEnded }
    );
    if (moderationGate.blocked) {
      return res.status(moderationGate.status).json({
        message: moderationGate.message,
        code: moderationGate.code,
      });
    }

    const roomKey = String(liveSession.roomId);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    if (!roomSseSubscribers.has(roomKey)) {
      roomSseSubscribers.set(roomKey, new Set());
    }
    const subs = roomSseSubscribers.get(roomKey);
    if (subs.size >= 80) {
      const oldest = subs.values().next().value;
      if (oldest) subs.delete(oldest);
    }
    const subEntry = {
      res,
      userId: String(req.user.id),
      role: req.user.role,
      isHost: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      observedChildIds: access.observedChildIds || [],
      sessionType,
    };
    subs.add(subEntry);

    if (access.isObserver) {
      markObserverPresence(roomKey, req.user.id);
      broadcastClassroomSseState(liveSession, liveSession.classroomState);
    }

    const initialPresented = presentClassroomState(liveSession.classroomState, {
      isHost: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      viewerUserId: req.user.id,
      viewerRole: req.user.role,
      observedChildIds: access.observedChildIds || [],
      observerPresent: isObserverPresentInRoom(roomKey),
      sessionEnded,
      sessionType,
    });
    if (sessionEnded) {
      initialPresented.controls = {
        ...(initialPresented.controls || {}),
        sessionEnded: true,
        endedAtMs:
          initialPresented.controls?.endedAtMs ||
          (liveSession.endedAt ? new Date(liveSession.endedAt).getTime() : Date.now()),
      };
    }
    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);
    res.write(
      `event: classroom_state\ndata: ${JSON.stringify({
        roomId: liveSession.roomId,
        sessionEnded,
        sessionContext,
        classroomState: initialPresented,
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        subs.delete(subEntry);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      subs.delete(subEntry);
      if (subs.size === 0) {
        roomSseSubscribers.delete(roomKey);
      }
      if (subEntry.isObserver) {
        const allObserversGone = clearObserverPresence(roomKey, subEntry.userId);
        if (allObserversGone) {
          broadcastClassroomSseState(liveSession, liveSession.classroomState);
        }
      }
    });
  } catch {
    if (!res.headersSent) {
      return res.status(500).json({ message: 'Failed to open classroom stream' });
    }
    res.end();
  }
});

router.get('/sessions/:roomId/state', verifyAccessToken, allowGuardianAsChild, async (req, res) => {
  try {
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      { allowEndedStateRead: true }
    );
    if (notFound) return res.status(404).json({ message: 'Session not found' });
    if (!access?.allowed) {
      return res.status(403).json({ message: 'You are not assigned to this live session' });
    }

    const sessionEnded = Boolean(
      access.sessionEnded ||
      liveSession.endedAt ||
      liveSession.classroomState?.controls?.sessionEnded ||
      access.bookedSession?.status === 'completed'
    );
    const sessionType = access.bookedSession?.type || '';
    const moderationGate = evaluateClassroomModerationGate(
      liveSession.classroomState,
      { ...access, sessionEnded },
      req.user,
      { sessionType, allowEndedRead: sessionEnded }
    );
    if (moderationGate.blocked) {
      return res.status(moderationGate.status).json({
        message: moderationGate.message,
        code: moderationGate.code,
      });
    }

    if (access.isObserver && !sessionEnded) {
      const becamePresent = markObserverPresence(liveSession.roomId, req.user.id);
      if (becamePresent) {
        broadcastClassroomSseState(liveSession, liveSession.classroomState);
      }
    }

    const presentedState = presentClassroomState(liveSession.classroomState, {
      isHost: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      viewerUserId: req.user.id,
      viewerRole: req.user.role,
      observedChildIds: access.observedChildIds || [],
      observerPresent: isObserverPresentInRoom(liveSession.roomId),
      sessionEnded,
      sessionType,
    });
    if (sessionEnded) {
      presentedState.controls = {
        ...(presentedState.controls || {}),
        sessionEnded: true,
        endedAtMs: presentedState.controls?.endedAtMs || (liveSession.endedAt ? new Date(liveSession.endedAt).getTime() : Date.now()),
      };
    }

    const caps = presentedState.capabilities || {};
    const canPublish =
      !access.isObserver &&
      !sessionEnded &&
      Boolean(caps.canPublishMic || caps.canPublishCamera || caps.canScreenShare);

    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);
    return res.json({
      roomId: liveSession.roomId,
      sessionEnded,
      canManage: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      permissions: {
        role: req.user.role,
        isHost: Boolean(access.isHost),
        isObserver: Boolean(access.isObserver),
        canPublish,
        canPublishMic: Boolean(caps.canPublishMic),
        canPublishCamera: Boolean(caps.canPublishCamera),
        canScreenShare: Boolean(caps.canScreenShare),
      },
      sessionContext,
      classroomState: presentedState,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to load classroom state' });
  }
});

router.patch('/sessions/:roomId/state', verifyAccessToken, requireRole('teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || !access?.isHost) {
        return res.status(403).json({ message: 'Not authorized to manage classroom state' });
      }

      const sessionType = access.bookedSession?.type || '';
      const prevState = liveSession.classroomState;
      const nextState = applyHostStatePatch(prevState, req.body || {}, { sessionType });
      const auditEvents = diffClassroomAuditEvents(prevState, nextState, { sessionType });
      const shouldEnforceSfu = didMediaOrTurnPolicyChange(prevState, nextState, sessionType);

      await appendClassroomAuditEntries(liveSession, req.user, auditEvents, req);
      await persistClassroomState(liveSession, nextState);
      if (shouldEnforceSfu) {
        await enforceRoomMediaPolicy(liveSession, nextState, access.bookedSession);
      }

      return res.json({
        roomId: liveSession.roomId,
        classroomState: presentClassroomState(nextState, {
          isHost: true,
          viewerUserId: req.user.id,
          viewerRole: req.user.role,
          observerPresent: isObserverPresentInRoom(liveSession.roomId),
          sessionEnded: Boolean(nextState.controls?.sessionEnded),
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update classroom state' });
    }
  });
});

router.post(
  ['/sessions/:roomId/participants/:studentId/mute', '/sessions/:roomId/participant/:studentId/mute'],
  verifyAccessToken,
  requireRole('teacher', 'admin'),
  async (req, res) => {
    return withRoomStateLock(req.params.roomId, async () => {
      try {
        const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
        if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
        if (!access?.allowed || !access?.isHost) {
          return res.status(403).json({ message: 'Not authorized to moderate classroom participants' });
        }

        const cleanStudentId = String(req.params.studentId || '').replace(/^student:/, '').trim();
        if (!cleanStudentId) {
          return res.status(400).json({ message: 'معرّف الطالب مطلوب' });
        }
        if (access.bookedSession && !(await sessionIncludesStudent(access.bookedSession, cleanStudentId))) {
          return res.status(404).json({ message: 'الطالب غير مسجل في هذه الحلقة' });
        }

        const sessionType = access.bookedSession?.type || '';
        const muted = req.body?.muted !== undefined ? Boolean(req.body.muted) : true;
        const prevNorm = normalizeClassroomState(liveSession.classroomState, { sessionType });
        const wasMuted = prevNorm.moderation.mutedStudentIds.includes(cleanStudentId);

        const outcome = applyParticipantModeration(liveSession.classroomState, {
          action: muted ? 'mute' : 'unmute',
          studentId: cleanStudentId,
          sessionType,
        });
        if (!outcome.ok) {
          return res.status(outcome.status || 400).json({ message: outcome.message });
        }

        await appendClassroomAuditEntries(
          liveSession,
          req.user,
          [
            {
              action: muted ? 'student_muted' : 'student_unmuted',
              targetId: cleanStudentId,
              before: wasMuted,
              after: muted,
            },
          ],
          req
        );
        await persistClassroomState(liveSession, outcome.state);

        const roomService = getLiveKitRoomService();
        if (muted && roomService && typeof roomService.mutePublishedTrack === 'function') {
          let tracks = [];
          if (typeof roomService.getParticipant === 'function') {
            const pInfo = await withSfuTimeout(
              roomService.getParticipant(String(liveSession.roomId), `student:${cleanStudentId}`),
              1200
            );
            tracks = Array.isArray(pInfo?.tracks) ? pInfo.tracks : [];
          }
          const audioTracks = tracks.filter(
            (t) =>
              t?.sid &&
              (t.source === TrackSource.MICROPHONE ||
                t.source === 'MICROPHONE' ||
                t.type === 0 ||
                t.type === 'AUDIO')
          );
          await Promise.all(
            audioTracks.map((t) =>
              withSfuTimeout(
                roomService.mutePublishedTrack(
                  String(liveSession.roomId),
                  `student:${cleanStudentId}`,
                  t.sid,
                  true
                ),
                1200
              )
            )
          );
        }
        await enforceRoomMediaPolicy(liveSession, outcome.state, access.bookedSession);

        return res.json({
          ok: true,
          roomId: liveSession.roomId,
          studentId: cleanStudentId,
          muted,
          classroomState: presentClassroomState(outcome.state, {
            isHost: true,
            viewerUserId: req.user.id,
            viewerRole: req.user.role,
            observerPresent: isObserverPresentInRoom(liveSession.roomId),
            sessionType,
          }),
        });
      } catch {
        return res.status(500).json({ message: 'Failed to update student mute state' });
      }
    });
  }
);

router.post(
  ['/sessions/:roomId/participants/:studentId/remove', '/sessions/:roomId/participant/:studentId/remove'],
  verifyAccessToken,
  requireRole('teacher', 'admin'),
  async (req, res) => {
    return withRoomStateLock(req.params.roomId, async () => {
      try {
        const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
        if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
        if (!access?.allowed || !access?.isHost) {
          return res.status(403).json({ message: 'Not authorized to remove classroom participants' });
        }

        const cleanStudentId = String(req.params.studentId || '').replace(/^student:/, '').trim();
        if (!cleanStudentId) {
          return res.status(400).json({ message: 'معرّف الطالب مطلوب' });
        }
        if (access.bookedSession && !(await sessionIncludesStudent(access.bookedSession, cleanStudentId))) {
          return res.status(404).json({ message: 'الطالب غير مسجل في هذه الحلقة' });
        }

        const sessionType = access.bookedSession?.type || '';
        const restore = Boolean(req.body?.restore);
        const prevNorm = normalizeClassroomState(liveSession.classroomState, { sessionType });
        const wasRemoved = prevNorm.moderation.removedStudentIds.includes(cleanStudentId);

        const outcome = applyParticipantModeration(liveSession.classroomState, {
          action: restore ? 'restore' : 'remove',
          studentId: cleanStudentId,
          sessionType,
        });
        if (!outcome.ok) {
          return res.status(outcome.status || 400).json({ message: outcome.message });
        }

        let nextState = outcome.state;
        if (restore) {
          nextState = registerAdmittedStudent(nextState, cleanStudentId, { sessionType }).state;
        }

        await appendClassroomAuditEntries(
          liveSession,
          req.user,
          [
            {
              action: restore ? 'student_restored' : 'student_removed',
              targetId: cleanStudentId,
              before: wasRemoved,
              after: !restore,
            },
          ],
          req
        );
        await persistClassroomState(liveSession, nextState);

        const roomService = getLiveKitRoomService();
        if (!restore && roomService && typeof roomService.removeParticipant === 'function') {
          await withSfuTimeout(
            roomService.removeParticipant(String(liveSession.roomId), `student:${cleanStudentId}`),
            1400
          );
        } else if (restore) {
          await enforceRoomMediaPolicy(liveSession, nextState, access.bookedSession);
        }

        return res.json({
          ok: true,
          roomId: liveSession.roomId,
          studentId: cleanStudentId,
          removed: !restore,
          classroomState: presentClassroomState(nextState, {
            isHost: true,
            viewerUserId: req.user.id,
            viewerRole: req.user.role,
            observerPresent: isObserverPresentInRoom(liveSession.roomId),
            sessionType,
          }),
        });
      } catch {
        return res.status(500).json({ message: 'Failed to update student room membership' });
      }
    });
  }
);

router.get('/sessions/:roomId/audit', verifyAccessToken, requireRole('admin'), async (req, res) => {
  try {
    const liveSession = await findLiveSessionByRoomOrSession(req.params.roomId);
    if (!liveSession) return res.status(404).json({ message: 'Session not found' });
    const entries = Array.isArray(liveSession.classroomAuditLog)
      ? liveSession.classroomAuditLog
      : [];
    return res.json({
      roomId: liveSession.roomId,
      count: entries.length,
      entries,
    });
  } catch {
    return res.status(500).json({ message: 'Failed to read classroom audit log' });
  }
});

router.post('/sessions/:roomId/game-answer', verifyAccessToken, allowGuardianAsChild, requireRole('student'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }

      const sessionType = access.bookedSession?.type || '';
      const moderationGate = evaluateClassroomModerationGate(liveSession.classroomState, access, req.user, {
        sessionType,
      });
      if (moderationGate.blocked) {
        return res.status(moderationGate.status).json({
          message: moderationGate.message,
          code: moderationGate.code,
        });
      }

      const participantUser = await User.findById(req.user.id).select('name').lean().catch(() => null);
      const studentName = String(participantUser?.name || req.user.name || 'طالب').trim().slice(0, 80);

      const outcome = recordStudentGameAnswer(liveSession.classroomState, {
        studentId: req.user.id,
        studentName,
        answer: req.body?.answer,
      });

      if (!outcome.ok) {
        return res.status(outcome.status || 400).json({
          message: outcome.message,
          ...(outcome.code ? { code: outcome.code } : {}),
        });
      }

      await persistClassroomState(liveSession, outcome.state);

      return res.status(201).json({
        submission: outcome.submission,
        classroomState: presentClassroomState(outcome.state, {
          isHost: false,
          viewerUserId: req.user.id,
          viewerRole: 'student',
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to submit game answer' });
    }
  });
});

router.post('/sessions/:roomId/listener-bell', verifyAccessToken, allowGuardianAsChild, requireRole('student'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }

      const sessionType = access.bookedSession?.type || '';
      const moderationGate = evaluateClassroomModerationGate(liveSession.classroomState, access, req.user, {
        sessionType,
      });
      if (moderationGate.blocked) {
        return res.status(moderationGate.status).json({
          message: moderationGate.message,
          code: moderationGate.code,
        });
      }

      const participantUser = await User.findById(req.user.id).select('name').lean().catch(() => null);
      const studentName = String(participantUser?.name || req.user.name || 'طالب').trim().slice(0, 80);

      const outcome = recordActiveListenerBell(liveSession.classroomState, {
        studentId: req.user.id,
        studentName,
        page: req.body?.page,
        ayahKey: req.body?.ayahKey,
      });

      if (!outcome.ok) {
        return res.status(outcome.status || 400).json({
          message: outcome.message,
          ...(outcome.code ? { code: outcome.code } : {}),
        });
      }

      await persistClassroomState(liveSession, outcome.state);

      return res.status(201).json({
        alert: outcome.alert,
        classroomState: presentClassroomState(outcome.state, {
          isHost: false,
          viewerUserId: req.user.id,
          viewerRole: 'student',
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to send active listener alert' });
    }
  });
});

router.post('/sessions/:roomId/whiteboard-action', verifyAccessToken, allowGuardianAsChild, requireRole('student'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }

      const sessionType = access.bookedSession?.type || '';
      const moderationGate = evaluateClassroomModerationGate(liveSession.classroomState, access, req.user, {
        sessionType,
      });
      if (moderationGate.blocked) {
        return res.status(moderationGate.status).json({
          message: moderationGate.message,
          code: moderationGate.code,
        });
      }

      const participantUser = await User.findById(req.user.id).select('name').lean().catch(() => null);
      const studentName = String(participantUser?.name || req.user.name || 'طالب').trim().slice(0, 80);

      const outcome = recordStudentWhiteboardAction(liveSession.classroomState, {
        studentId: req.user.id,
        studentName,
        actionPayload: req.body || {},
      });

      if (!outcome.ok) {
        return res.status(outcome.status || 400).json({
          message: outcome.message,
          ...(outcome.code ? { code: outcome.code } : {}),
        });
      }

      await persistClassroomState(liveSession, outcome.state);

      return res.status(201).json({
        classroomState: presentClassroomState(outcome.state, {
          isHost: false,
          viewerUserId: req.user.id,
          viewerRole: 'student',
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update whiteboard' });
    }
  });
});

router.post('/sessions/:roomId/student-pointer', verifyAccessToken, allowGuardianAsChild, requireRole('student'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }

      const sessionType = access.bookedSession?.type || '';
      const moderationGate = evaluateClassroomModerationGate(liveSession.classroomState, access, req.user, {
        sessionType,
      });
      if (moderationGate.blocked) {
        return res.status(moderationGate.status).json({
          message: moderationGate.message,
          code: moderationGate.code,
        });
      }

      const participantUser = await User.findById(req.user.id).select('name').lean().catch(() => null);
      const studentName = String(participantUser?.name || req.user.name || 'طالب').trim().slice(0, 80);

      const outcome = recordStudentMushafPointer(liveSession.classroomState, {
        studentId: req.user.id,
        studentName,
        pointerPayload: req.body || {},
      });

      if (!outcome.ok) {
        return res.status(outcome.status || 400).json({
          message: outcome.message,
          ...(outcome.code ? { code: outcome.code } : {}),
        });
      }

      await persistClassroomState(liveSession, outcome.state);

      return res.status(201).json({
        classroomState: presentClassroomState(outcome.state, {
          isHost: false,
          viewerUserId: req.user.id,
          viewerRole: 'student',
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update student pointer' });
    }
  });
});

router.post('/sessions/:roomId/hand-raise', verifyAccessToken, allowGuardianAsChild, requireRole('student'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }

      const sessionType = access.bookedSession?.type || '';
      const moderationGate = evaluateClassroomModerationGate(liveSession.classroomState, access, req.user, {
        sessionType,
      });
      if (moderationGate.blocked) {
        return res.status(moderationGate.status).json({
          message: moderationGate.message,
          code: moderationGate.code,
        });
      }

      const participantUser = await User.findById(req.user.id).select('name').lean().catch(() => null);
      const studentName = String(participantUser?.name || req.user.name || 'طالب').trim().slice(0, 80);
      const raised = req.body?.raised !== undefined ? Boolean(req.body.raised) : true;

      const outcome = recordStudentHandRaise(liveSession.classroomState, {
        studentId: req.user.id,
        studentName,
        raised,
        sessionType,
      });

      if (!outcome.ok) {
        return res.status(outcome.status || 400).json({
          message: outcome.message,
          ...(outcome.code ? { code: outcome.code } : {}),
        });
      }

      await persistClassroomState(liveSession, outcome.state);

      return res.status(200).json({
        inQueue: outcome.inQueue,
        queuePosition: outcome.queuePosition,
        alreadyReciting: Boolean(outcome.alreadyReciting),
        classroomState: presentClassroomState(outcome.state, {
          isHost: false,
          viewerUserId: req.user.id,
          viewerRole: 'student',
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update hand-raise queue' });
    }
  });
});

router.post('/sessions/:roomId/chat', verifyAccessToken, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user);
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not authorized to send chat messages in this session' });
      }

      const sessionType = access.bookedSession?.type || '';
      const moderationGate = evaluateClassroomModerationGate(liveSession.classroomState, access, req.user, {
        sessionType,
      });
      if (moderationGate.blocked) {
        return res.status(moderationGate.status).json({
          message: moderationGate.message,
          code: moderationGate.code,
        });
      }

      const participantUser = await User.findById(req.user.id).select('name').lean().catch(() => null);
      const senderName = String(
        participantUser?.name || req.user.name || (access.isHost ? 'المعلم' : 'طالب')
      ).trim().slice(0, 80);

      const outcome = recordClassroomChatMessage(liveSession.classroomState, {
        senderId: req.user.id,
        senderName,
        senderRole: req.user.role,
        isHost: Boolean(access.isHost),
        text: String(req.body?.text || ''),
        replyToStudentId: req.body?.replyToStudentId ? String(req.body.replyToStudentId) : '',
        sessionType,
      });

      if (!outcome.ok) {
        return res.status(outcome.status || 400).json({
          message: outcome.message,
          ...(outcome.code ? { code: outcome.code, reason: outcome.reason } : {}),
        });
      }

      await persistClassroomState(liveSession, outcome.state);

      return res.status(201).json({
        messageItem: outcome.messageItem,
        classroomState: presentClassroomState(outcome.state, {
          isHost: Boolean(access.isHost),
          viewerUserId: req.user.id,
          viewerRole: req.user.role,
          observerPresent: isObserverPresentInRoom(liveSession.roomId),
          sessionType,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to send classroom chat message' });
    }
  });
});

router.__setRoomServiceFactoryForTests = (factoryFn) => {
  customRoomServiceFactory = typeof factoryFn === 'function' ? factoryFn : null;
};

router.__resetClassroomRuntimeStateForTests = () => {
  customRoomServiceFactory = null;
  observerHeartbeats.clear();
  roomSseSubscribers.clear();
};

module.exports = router;
module.exports.__resolveGuardianChildParticipantForTests = resolveGuardianChildParticipant;
module.exports.__allowGuardianAsChildForTests = allowGuardianAsChild;
