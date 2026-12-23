const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const router = express.Router();
const { AccessToken, TrackSource, RoomServiceClient } = require('livekit-server-sdk');
const LiveSession = require('../models/LiveSession');
const User = require('../models/User');
const Session = require('../models/Session');
const Teacher = require('../models/Teacher');
const Guardian = require('../models/Guardian');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const TrialRequest = require('../models/TrialRequest');
const MushafProgress = require('../models/MushafProgress');
const Student = require('../models/Student');
const AdminAuditLog = require('../models/AdminAuditLog');
const { resolveRoomProfile } = require('../services/classroomProfileService');
const { resolvePageFromSurahNameOrNumber } = require('../services/quranSurahPages');
const {
  verifyAccessToken,
  verifyAccessTokenString,
  verifyLiveSessionPrincipal,
  getAccessSecret,
  requireRole,
} = require('../middleware/auth');
const { createScopedRateLimiter } = require('../middleware/userRateLimit');
const { logAdminAction } = require('../services/adminAudit');
const { notifyUser } = require('../utils/notify');
const {
  generateInviteToken,
  verifyInviteTokenHash,
  signTrainingRoomToken,
  verifyTrainingRoomToken,
  isEligibleTrainingTeacherStatus,
} = require('../services/trainingInviteService');
const { sessionParticipantWindow } = require('../services/sessionAccess');
const { isMinorStudent } = require('../services/managedChildren');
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

const trainingJoinLimiter = createScopedRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  scope: 'live-training-join',
  message: 'محاولات انضمام كثيرة مؤقتاً — انتظر قليلاً ثم أعد المحاولة.',
});

function extractRequestInvite(req) {
  return String(
    req?.headers?.['x-room-invite']
    || req?.body?.invite
    || req?.query?.invite
    || ''
  ).trim().slice(0, 200);
}

function isTrainingInviteValid(liveSession, rawInvite) {
  if (!liveSession || liveSession.kind !== 'teacher_training') return false;
  const tr = liveSession.training || {};
  if (tr.inviteRevokedAt) return false;
  if (tr.inviteExpiresAt && new Date(tr.inviteExpiresAt).getTime() <= Date.now()) return false;
  return verifyInviteTokenHash(rawInvite, tr.inviteHash);
}

async function verifyLiveRoomAuth(req, res, next) {
  const authHeader = String(req.headers?.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const rawToken = authHeader.slice(7).trim();
    const decodedTraining = verifyTrainingRoomToken(rawToken);
    if (decodedTraining) {
      const targetRoom = String(
        req.params?.roomId
        || req.body?.roomName
        || req.query?.roomId
        || ''
      ).trim();
      if (!targetRoom || targetRoom !== String(decodedTraining.roomId)) {
        return res.status(403).json({
          error: 'تذكرة التدريب مخصصة لغرفة تدريب أخرى فقط',
          code: 'TRAINING_TOKEN_ROOM_MISMATCH',
        });
      }
      try {
        const principalOk = await verifyLiveSessionPrincipal(
          decodedTraining.id,
          'teacher',
          decodedTraining.iat,
          decodedTraining.v
        );
        if (!principalOk) {
          return res.status(401).json({ error: 'انتهت صلاحية جلسة التدريب', code: 'TRAINING_SESSION_REVOKED' });
        }
        const teacher = await Teacher.findOne({ user: decodedTraining.id }).select('_id status').lean();
        if (!teacher || !isEligibleTrainingTeacherStatus(teacher.status)) {
          return res.status(403).json({
            error: 'حساب المعلم غير مؤهل حالياً لدخول غرفة التدريب',
            code: 'TEACHER_NOT_ELIGIBLE_FOR_TRAINING',
          });
        }
        req.user = {
          id: String(decodedTraining.id),
          role: 'teacher',
          name: String(decodedTraining.name || ''),
        };
        req.trainingRoomId = String(decodedTraining.roomId);
        req.isTrainingTicket = true;
        return next();
      } catch {
        return res.status(503).json({ error: 'تعذر التحقق من جلسة التدريب حالياً' });
      }
    }
  }
  return verifyAccessToken(req, res, next);
}

function canPerformLearnerSandboxAction(liveSession, access, user) {
  if (!liveSession || !access?.allowed || access?.isObserver || !user) return false;
  if (liveSession.kind === 'teacher_training') {
    return user.role === 'teacher' || user.role === 'admin';
  }
  return user.role === 'student' && !access.isHost;
}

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

function parseRequestedStudentIds(raw) {
  const items = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(',') : []);
  const seen = new Set();
  const out = [];
  for (const entry of items) {
    const clean = String(entry || '').replace(/^student:/, '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function parseFamilyIdentityMembers(rawIdentity) {
  const str = String(rawIdentity || '').trim();
  if (!str.startsWith('family:')) return [];
  return [...new Set(
    str.slice('family:'.length).split('+').map((s) => s.trim()).filter(Boolean)
  )];
}

function computeUnionStudentCapabilities(
  rawState,
  studentIds = [],
  { sessionEnded = false, sessionType = '' } = {}
) {
  const normState = normalizeClassroomState(rawState, { sessionType });
  const removedSet = new Set(normState.moderation.removedStudentIds || []);
  const cleanIds = [...new Set(
    (Array.isArray(studentIds) ? studentIds : [])
      .map((id) => String(id || '').replace(/^student:/, '').trim())
      .filter(Boolean)
  )];
  const activeMemberIds = cleanIds.filter((sid) => !removedSet.has(sid));
  if (activeMemberIds.length === 0) {
    return {
      activeMemberIds: [],
      capabilities: {
        canPublishMic: false,
        canPublishCamera: false,
        canScreenShare: false,
        canPublishData: false,
        canChat: false,
        canRaiseHand: false,
        canUsePointer: false,
        canDrawWhiteboard: false,
        isMutedByHost: true,
        isRemoved: true,
      },
    };
  }
  const perMember = activeMemberIds.map((sid) =>
    computeParticipantCapabilities(normState, {
      role: 'student',
      userId: sid,
      isHost: false,
      isObserver: false,
      sessionEnded,
      sessionType,
    })
  );
  return {
    activeMemberIds,
    capabilities: {
      canPublishMic: perMember.some((c) => c.canPublishMic),
      canPublishCamera: perMember.some((c) => c.canPublishCamera),
      canScreenShare: false,
      canPublishData: perMember.some((c) => c.canPublishData),
      canChat: perMember.some((c) => c.canChat),
      canRaiseHand: perMember.some((c) => c.canRaiseHand),
      canUsePointer: perMember.some((c) => c.canUsePointer),
      canDrawWhiteboard: perMember.some((c) => c.canDrawWhiteboard),
      isMutedByHost: perMember.every((c) => c.isMutedByHost),
      isRemoved: false,
    },
  };
}

function resolveSfuIdentityCapabilities(
  rawState,
  rawIdentity,
  { sessionEnded = false, sessionType = '', practiceHostId = '' } = {}
) {
  const identity = String(rawIdentity || '').trim();
  if (identity.startsWith('family:')) {
    const memberIds = parseFamilyIdentityMembers(identity);
    if (memberIds.length === 0) return null;
    const { activeMemberIds, capabilities } = computeUnionStudentCapabilities(rawState, memberIds, {
      sessionEnded,
      sessionType,
    });
    return {
      kind: 'family',
      identity,
      memberIds,
      activeMemberIds,
      capabilities,
    };
  }
  if (identity.startsWith('student:')) {
    const sid = identity.slice('student:'.length).trim();
    if (!sid) return null;
    const isPracticeHost = Boolean(practiceHostId && String(sid) === String(practiceHostId));
    const capabilities = computeParticipantCapabilities(rawState, {
      role: isPracticeHost ? 'teacher' : 'student',
      userId: sid,
      isHost: isPracticeHost,
      isObserver: false,
      sessionEnded,
      sessionType,
    });
    return {
      kind: 'student',
      identity,
      memberIds: [sid],
      activeMemberIds: capabilities.isRemoved ? [] : [sid],
      capabilities,
    };
  }
  return null;
}

function collectStudentIdsForPolicy(bookedSession, normState, sfuParticipants = [], liveSession = null) {
  const set = new Set();
  if (bookedSession?.student) set.add(String(bookedSession.student));
  if (Array.isArray(bookedSession?.attendance)) {
    for (const entry of bookedSession.attendance) {
      if (entry?.student) set.add(String(entry.student));
    }
  }
  if (liveSession?.kind === 'teacher_training' && Array.isArray(liveSession?.training?.participants)) {
    for (const p of liveSession.training.participants) {
      if (p?.user) set.add(String(p.user));
    }
  }
  if (normState?.controls?.practiceHostId) {
    set.add(String(normState.controls.practiceHostId));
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
  const practiceHostId = liveSession.kind === 'teacher_training'
    ? String(liveSession.training?.practiceHostId || normState.controls?.practiceHostId || '')
    : '';
  const sfuParticipants = typeof roomService.listParticipants === 'function'
    ? await withSfuTimeout(roomService.listParticipants(roomName), 1200)
    : null;
  const participantList = Array.isArray(sfuParticipants) ? sfuParticipants : [];
  const studentIds = collectStudentIdsForPolicy(bookedSession, normState, participantList, liveSession);
  const familyIdentities = [...new Set(
    participantList
      .map((p) => String(p?.identity || '').trim())
      .filter((id) => id.startsWith('family:') && parseFamilyIdentityMembers(id).length > 0)
  )];

  const targetIdentities = [
    ...studentIds.map((sid) => `student:${sid}`),
    ...familyIdentities,
  ];
  if (targetIdentities.length === 0) return;

  await Promise.all(
    targetIdentities.map((identity) => {
      const resolved = resolveSfuIdentityCapabilities(normState, identity, {
        sessionEnded,
        sessionType,
        practiceHostId,
      });
      if (!resolved) return Promise.resolve(null);
      const caps = resolved.capabilities;
      const publishSources = buildPublishSourcesFromCapabilities(caps);
      const canPublish = publishSources.length > 0;
      return withSfuTimeout(
        roomService.updateParticipant(roomName, identity, {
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

async function getRoomAccess(
  liveSession,
  user,
  { allowEndedStateRead = false, allowHostReopen = false, trainingRoomId = '', inviteToken = '' } = {}
) {
  if (!liveSession || !user) {
    return { allowed: false, isHost: false, isObserver: false, bookedSession: null, sessionEnded: false };
  }

  if (liveSession.kind === 'teacher_training') {
    const sessionEnded = Boolean(
      liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded
    );
    const practiceHostId = String(
      liveSession.training?.practiceHostId || liveSession.classroomState?.controls?.practiceHostId || ''
    );
    const practiceHostName = String(
      liveSession.training?.practiceHostName || liveSession.classroomState?.controls?.practiceHostName || ''
    );

    if (user.role === 'admin') {
      return {
        allowed: true,
        isHost: true,
        isSuperHost: true,
        isPracticeHost: false,
        isObserver: false,
        isTrainingRoom: true,
        classroomRole: 'admin',
        practiceHostId,
        practiceHostName,
        bookedSession: null,
        sessionEnded,
      };
    }

    if (user.role === 'teacher') {
      const participants = Array.isArray(liveSession.training?.participants)
        ? liveSession.training.participants
        : [];
      const isParticipant = participants.some((p) => String(p?.user) === String(user.id));
      const invitedList = Array.isArray(liveSession.training?.invitedTeachers)
        ? liveSession.training.invitedTeachers
        : [];
      const isExplicitlyInvited = invitedList.some((inv) => String(inv?.user) === String(user.id));
      const inviteWindowOpen = !liveSession.training?.inviteRevokedAt && (
        !liveSession.training?.inviteExpiresAt ||
        new Date(liveSession.training.inviteExpiresAt).getTime() > Date.now()
      );
      const hasTicketForRoom = Boolean(trainingRoomId && String(trainingRoomId) === String(liveSession.roomId));
      let hasValidInvite = false;
      if (!isParticipant && !hasTicketForRoom && !(isExplicitlyInvited && inviteWindowOpen) && inviteToken) {
        const hashDoc = liveSession.training?.inviteHash
          ? liveSession
          : await LiveSession.findById(liveSession._id).select('+training.inviteHash kind training').lean().catch(() => null);
        hasValidInvite = Boolean(hashDoc && isTrainingInviteValid(hashDoc, inviteToken));
      }

      if (!isParticipant && !hasTicketForRoom && !(isExplicitlyInvited && inviteWindowOpen) && !hasValidInvite) {
        return {
          allowed: false,
          isHost: false,
          isSuperHost: false,
          isPracticeHost: false,
          isObserver: false,
          isTrainingRoom: true,
          bookedSession: null,
          sessionEnded,
        };
      }

      const teacher = await Teacher.findOne({ user: user.id }).select('_id status').lean().catch(() => null);
      if (!teacher || !isEligibleTrainingTeacherStatus(teacher.status)) {
        return {
          allowed: false,
          isHost: false,
          isSuperHost: false,
          isPracticeHost: false,
          isObserver: false,
          isTrainingRoom: true,
          bookedSession: null,
          sessionEnded,
        };
      }

      if (sessionEnded && !allowEndedStateRead) {
        return {
          allowed: false,
          isHost: false,
          isSuperHost: false,
          isPracticeHost: false,
          isObserver: false,
          isTrainingRoom: true,
          bookedSession: null,
          sessionEnded: true,
        };
      }

      const isPracticeHost = Boolean(practiceHostId && String(user.id) === practiceHostId);
      return {
        allowed: true,
        isHost: isPracticeHost,
        isSuperHost: false,
        isPracticeHost,
        isObserver: false,
        isTrainingRoom: true,
        classroomRole: isPracticeHost ? 'teacher' : 'student',
        practiceHostId,
        practiceHostName,
        bookedSession: null,
        sessionEnded,
      };
    }

    return {
      allowed: false,
      isHost: false,
      isSuperHost: false,
      isPracticeHost: false,
      isObserver: false,
      isTrainingRoom: true,
      bookedSession: null,
      sessionEnded,
    };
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
    return { allowed: true, isHost: true, isSuperHost: true, isObserver: false, bookedSession, sessionEnded };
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
    const guardian = await Guardian.findOne({ user: user.id, isActive: { $ne: false } }).select('children.student children.permissions');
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
    isActive: { $ne: false },
    'children.student': targetId,
  }).select('children.student children.permissions').lean();
  if (!guardian) {
    return { ok: false, status: 403, code: 'CHILD_NOT_LINKED', message: 'هذا الطفل غير مرتبط بحساب ولي الأمر' };
  }

  const child = await User.findOne({ _id: targetId, role: 'student', isActive: { $ne: false } })
    .select('name age isManagedChild managedByGuardian avatar avatarPreset')
    .lean();
  if (!child) {
    return { ok: false, status: 404, code: 'CHILD_NOT_FOUND', message: 'ملف الطفل غير موجود' };
  }

  if (!isMinorStudent(child)) {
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

async function resolveGuardianSharedChildren(user, studentIds, bookedSession) {
  if (!user || user.role !== 'guardian') {
    return { ok: false, status: 403, code: 'CHILD_PARTICIPANT_GUARDIAN_ONLY', message: 'هذا الوضع متاح لحساب ولي الأمر فقط' };
  }
  const cleanIds = parseRequestedStudentIds(studentIds);
  if (cleanIds.length === 0) {
    return { ok: false, status: 400, code: 'INVALID_STUDENT_ID', message: 'معرّف الطفل غير صالح' };
  }
  if (cleanIds.length > 3) {
    return {
      ok: false,
      status: 400,
      code: 'TOO_MANY_SHARED_STUDENTS',
      message: 'يمكن دخول حتى 3 إخوة فقط من نفس الجهاز المشترك',
    };
  }
  const children = [];
  for (const sid of cleanIds) {
    const ticket = await resolveGuardianChildParticipant(user, sid, bookedSession);
    if (!ticket.ok) return ticket;
    children.push(ticket.child);
  }
  return { ok: true, children };
}

function presentLiveSession(liveSession, access) {
  const value = typeof liveSession.toObject === 'function'
    ? liveSession.toObject()
    : { ...liveSession };

  if (value.training && typeof value.training === 'object') {
    const { inviteHash: _omittedHash, ...safeTraining } = value.training;
    value.training = safeTraining;
  }

  return {
    ...value,
    kind: value.kind || 'booked',
    isTrainingRoom: value.kind === 'teacher_training',
    scheduledAt: access?.bookedSession?.scheduledAt || value.scheduledAt,
    timezone: access?.bookedSession?.timezone || value.timezone || 'Africa/Cairo',
    canManage: Boolean(access?.isHost),
    canEndRoom: value.kind === 'teacher_training' ? Boolean(access?.isSuperHost) : Boolean(access?.isHost),
    isSuperHost: Boolean(access?.isSuperHost),
    isPracticeHost: Boolean(access?.isPracticeHost),
    isObserver: Boolean(access?.isObserver),
  };
}

async function recordTeacherTrainingAttendance(teacherId, roomId, roomTitle) {
  if (!teacherId) return;
  try {
    const teacherDoc = await Teacher.findById(teacherId).select('onboardingTraining').lean().catch(() => null);
    const currentStatus = teacherDoc?.onboardingTraining?.status || 'not_started';
    const nextStatus = currentStatus === 'not_started' ? 'attended' : currentStatus;
    await Teacher.updateOne(
      { _id: teacherId },
      {
        $inc: { 'onboardingTraining.attendedCount': 1 },
        $set: {
          'onboardingTraining.status': nextStatus,
          'onboardingTraining.lastRoomId': String(roomId || '').slice(0, 120),
          'onboardingTraining.lastRoomTitle': String(roomTitle || '').slice(0, 160),
        },
      }
    ).catch(() => {});
  } catch {
    // non-blocking onboarding stats update
  }
}

async function ensureInvitedTrainingParticipantEnrolled(liveSession, effectiveUser, access) {
  if (!liveSession || liveSession.kind !== 'teacher_training') return false;
  if (!effectiveUser || effectiveUser.role !== 'teacher') return false;
  if (!access || !access.allowed || access.isSuperHost || access.sessionEnded) return false;
  if (liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded) return false;

  const effectiveUserId = String(effectiveUser.id || '');
  if (!effectiveUserId) return false;

  const tr = liveSession.training || (liveSession.training = {});
  const trParticipants = Array.isArray(tr.participants) ? tr.participants : [];
  if (trParticipants.some((p) => String(p?.user) === effectiveUserId)) {
    return false;
  }

  const invitedList = Array.isArray(tr.invitedTeachers) ? tr.invitedTeachers : [];
  const invMatch = invitedList.find((i) => String(i?.user) === effectiveUserId);
  const teacherDoc = await Teacher.findOne({ user: effectiveUserId })
    .select('_id status personalInfo.fullName')
    .lean()
    .catch(() => null);
  if (!teacherDoc || !isEligibleTrainingTeacherStatus(teacherDoc.status)) {
    return false;
  }

  const maxParticipants = Number(tr.maxParticipants || 25);
  if (trParticipants.length >= maxParticipants) {
    return false;
  }

  const displayName = String(
    teacherDoc.personalInfo?.fullName || invMatch?.name || effectiveUser.name || 'معلم متدرب'
  ).trim().slice(0, 120);

  trParticipants.push({
    user: effectiveUserId,
    teacher: teacherDoc._id,
    name: displayName,
    teacherStatus: teacherDoc.status,
    joinedAt: new Date(),
    readinessStatus: 'pending',
    readinessNote: '',
  });
  tr.participants = trParticipants;
  liveSession.participants = trParticipants.length;

  if (invMatch && invMatch.rsvpStatus === 'pending') {
    invMatch.rsvpStatus = 'accepted';
    invMatch.rsvpAt = new Date();
  }
  if (typeof liveSession.markModified === 'function') {
    liveSession.markModified('training');
  }
  await liveSession.save().catch(() => {});
  await recordTeacherTrainingAttendance(teacherDoc._id, liveSession.roomId, liveSession.title);
  broadcastClassroomSseState(liveSession, liveSession.classroomState);
  return true;
}

function serializeTrainingInvitedTeachers(liveSession) {
  const participants = Array.isArray(liveSession?.training?.participants) ? liveSession.training.participants : [];
  const joinedSet = new Set(participants.map((p) => String(p?.user || '')));
  const invited = Array.isArray(liveSession?.training?.invitedTeachers) ? liveSession.training.invitedTeachers : [];
  return invited.map((inv) => ({
    userId: String(inv.user),
    teacherId: inv.teacher ? String(inv.teacher) : '',
    name: String(inv.name || 'معلم').trim(),
    teacherStatus: String(inv.teacherStatus || 'pending'),
    phone: String(inv.phone || ''),
    hasPushToken: Boolean(inv.hasPushToken),
    pushSent: Boolean(inv.pushSent),
    rsvpStatus: String(inv.rsvpStatus || 'pending'),
    rsvpAt: inv.rsvpAt || null,
    invitedAt: inv.invitedAt || null,
    remindedAt: inv.remindedAt || null,
    joined: joinedSet.has(String(inv.user)),
  }));
}

function canQueryModel(Model, method) {
  return Boolean(
    mongoose.connection?.db
    || (Model && typeof Model[method] === 'function' && Model[method] !== mongoose.Model[method])
  );
}

async function safeOptionalQuery(Model, method, queryFn, timeoutMs = 800) {
  if (!canQueryModel(Model, method)) return null;
  try {
    return await Promise.race([
      Promise.resolve(queryFn()).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

async function buildStudentResumeMemory(sid, circleCurrentSurah = '') {
  const [lastSession, mushafProg, studentDoc] = await Promise.all([
    safeOptionalQuery(Session, 'findOne', () =>
      Session.findOne({
        $or: [{ student: sid }, { 'attendance.student': sid }],
        status: 'completed',
      })
        .select('teacherEvaluation studentReports scheduledAt')
        .sort({ scheduledAt: -1 })
        .lean()
    ),
    safeOptionalQuery(MushafProgress, 'findOne', () =>
      MushafProgress.findOne({ student: sid }).select('annotations').lean()
    ),
    safeOptionalQuery(Student, 'findOne', () =>
      Student.findOne({ user: sid }).select('currentSurah homework').lean()
    ),
  ]);

  const annotations = Array.isArray(mushafProg?.annotations) ? mushafProg.annotations : [];
  const openMistakes = annotations.filter((a) => !a?.resolved);
  const latestMistake = openMistakes[openMistakes.length - 1] || null;

  const matchedReport = Array.isArray(lastSession?.studentReports)
    ? lastSession.studentReports.find((r) => String(r?.student || '') === String(sid))
    : null;
  const ev = lastSession?.teacherEvaluation || null;

  const evalSurah = String(matchedReport?.surahRecited || ev?.surahRecited || '').trim();
  const fromAyah = Number(matchedReport?.fromAyah ?? ev?.fromAyah ?? 0) || null;
  const toAyah = Number(matchedReport?.toAyah ?? ev?.toAyah ?? 0) || null;
  const lastHomework = String(
    matchedReport?.nextHomework || ev?.nextHomework || studentDoc?.homework || ''
  ).trim().slice(0, 400);

  const surahCandidate =
    evalSurah
    || latestMistake?.surahNumber
    || latestMistake?.surahName
    || String(studentDoc?.currentSurah || '').trim()
    || String(circleCurrentSurah || '').trim();

  const resolvedPage = resolvePageFromSurahNameOrNumber(surahCandidate);
  const hasMeaningfulHistory = Boolean(
    resolvedPage || evalSurah || openMistakes.length > 0 || lastHomework
  );
  if (!hasMeaningfulHistory) return null;

  return {
    page: resolvedPage?.page || 1,
    surahNumber: resolvedPage?.surahNumber || Number(latestMistake?.surahNumber || 1) || 1,
    surahName: resolvedPage?.surahName || evalSurah || String(latestMistake?.surahName || '').trim(),
    fromAyah,
    toAyah,
    lastHomework,
    openMistakesCount: openMistakes.length,
    lastSessionAt: lastSession?.scheduledAt || null,
  };
}

async function buildSessionContext(liveSession, bookedSession, options = {}) {
  if (!liveSession) return null;
  const isSharedFamilyDevice = Boolean(options?.isSharedFamilyDevice);

  if (liveSession.kind === 'teacher_training') {
    const participants = Array.isArray(liveSession.training?.participants)
      ? liveSession.training.participants
      : [];
    const roster = participants.map((p) => {
      const displayName = String(p?.name || 'معلم متدرب').trim();
      return {
        id: `student:${p.user}`,
        userId: String(p.user),
        teacherId: p.teacher ? String(p.teacher) : '',
        name: displayName,
        avatar: displayName.charAt(0) || 'م',
        teacherStatus: String(p?.teacherStatus || 'pending'),
        readinessStatus: String(p?.readinessStatus || 'pending'),
        readinessNote: String(p?.readinessNote || ''),
      };
    });
    const practiceHostId = String(
      liveSession.training?.practiceHostId || liveSession.classroomState?.controls?.practiceHostId || ''
    );
    const practiceHostName = String(
      liveSession.training?.practiceHostName || liveSession.classroomState?.controls?.practiceHostName || ''
    );
    const roomProfile = resolveRoomProfile({
      kind: 'teacher_training',
      sessionType: 'teacher_training',
      planKey: 'teacher_training',
      rosterCount: roster.length,
    });
    return {
      sessionId: null,
      kind: 'teacher_training',
      sessionType: 'teacher_training',
      planKey: 'teacher_training',
      track: 'memorization',
      isFamilyBundle: false,
      isTrainingRoom: true,
      practiceHostId,
      practiceHostName,
      inviteExpiresAt: liveSession.training?.inviteExpiresAt || null,
      scheduledStartAt: liveSession.training?.scheduledStartAt || null,
      invitedTeachers: serializeTrainingInvitedTeachers(liveSession),
      teacherId: null,
      teacherName: practiceHostName || 'مدير الأكاديمية',
      title: liveSession.title || 'غرفة تدريب المعلمين الفورية',
      subject: liveSession.subject || 'quran',
      scheduledAt: liveSession.createdAt || null,
      duration: 90,
      roster,
      roomProfile,
      resumeMemory: null,
    };
  }
  const studentIds = new Set();
  if (bookedSession?.student) {
    studentIds.add(String(bookedSession.student));
  }
  if (Array.isArray(bookedSession?.attendance)) {
    for (const entry of bookedSession.attendance) {
      if (entry?.student) studentIds.add(String(entry.student));
    }
  }
  const studentIdList = Array.from(studentIds);
  let roster = [];
  if (studentIdList.length > 0) {
    const users = await User.find({ _id: { $in: studentIdList } }).select('_id name').lean().catch(() => []);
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

  const [circleDoc, activeSubs, trialDoc, resumeList] = await Promise.all([
    bookedSession?.circle
      ? safeOptionalQuery(GroupCircle, 'findById', () =>
          GroupCircle.findById(bookedSession.circle)
            .select('subscriptionPlanKey track level targetAgeGroup currentSurah capacity name')
            .lean()
        )
      : Promise.resolve(null),
    studentIdList.length > 0
      ? safeOptionalQuery(StudentSubscription, 'find', () =>
          StudentSubscription.find({
            student: { $in: studentIdList },
            status: { $in: ['active', 'placed', 'awaiting_placement'] },
          })
            .select('student planKey familyBundleId section preferredTeacher circle')
            .sort({ updatedAt: -1 })
            .lean()
        )
      : Promise.resolve([]),
    bookedSession?.type === 'trial' && bookedSession?._id
      ? safeOptionalQuery(TrialRequest, 'findOne', () =>
          TrialRequest.findOne({ scheduledSession: bookedSession._id })
            .select('preferredTrack currentLevel age')
            .lean()
        )
      : Promise.resolve(null),
    roster.length > 0
      ? Promise.all(
          roster.slice(0, 6).map(async (r) => ({
            userId: r.userId,
            resume: await buildStudentResumeMemory(r.userId, ''),
          }))
        ).catch(() => [])
      : Promise.resolve([]),
  ]);

  const subsArray = Array.isArray(activeSubs) ? activeSubs : [];
  const primarySub = subsArray[0] || null;
  const circlePlanKey = String(circleDoc?.subscriptionPlanKey || '').trim();
  const hasBundle = Boolean(
    subsArray.some((s) => Boolean(s?.familyBundleId))
    || isSharedFamilyDevice
    || liveSession?.classroomState?.workflow?.profileKey === 'family_mini'
  );
  const rawType = String(bookedSession?.type || 'regular').trim();
  const durationNum = Number(bookedSession?.duration || 60);

  let planKey = circlePlanKey || String(primarySub?.planKey || '').trim();
  if (!planKey) {
    if (rawType === 'trial' || rawType === 'assessment') planKey = 'trial';
    else if (hasBundle) planKey = 'mini';
    else if (rawType === 'group_circle') planKey = 'focused';
    else planKey = durationNum >= 55 ? 'private_intensive' : 'private';
  }

  const track = String(circleDoc?.track || trialDoc?.preferredTrack || 'memorization').trim() || 'memorization';
  const targetAgeGroup = String(
    circleDoc?.targetAgeGroup
    || (trialDoc?.age && Number(trialDoc.age) <= 7
        ? 'kids_4_7'
        : trialDoc?.age && Number(trialDoc.age) <= 12
          ? 'kids_8_12'
          : '')
  ).trim();

  const resumeByUser = new Map((Array.isArray(resumeList) ? resumeList : []).map((x) => [x.userId, x.resume]));
  const enrichedRoster = roster.map((r) => {
    let resume = resumeByUser.get(r.userId) || null;
    if (!resume && circleDoc?.currentSurah) {
      const circlePage = resolvePageFromSurahNameOrNumber(circleDoc.currentSurah);
      if (circlePage) {
        resume = {
          page: circlePage.page,
          surahNumber: circlePage.surahNumber,
          surahName: circlePage.surahName,
          fromAyah: null,
          toAyah: null,
          lastHomework: '',
          openMistakesCount: 0,
          lastSessionAt: null,
        };
      }
    }
    return resume ? { ...r, resume } : r;
  });

  const roomProfile = resolveRoomProfile({
    sessionType: rawType,
    kind: liveSession.kind || 'booked',
    planKey,
    isFamilyBundle: hasBundle,
    isSharedFamilyDevice: hasBundle,
    track,
    targetAgeGroup,
    duration: durationNum,
    rosterCount: enrichedRoster.length,
  });

  const resumeMemory = enrichedRoster.find((r) => r.resume)?.resume || null;

  return {
    sessionId: bookedSession?._id ? String(bookedSession._id) : null,
    sessionType: rawType || 'regular',
    planKey,
    isFamilyBundle: hasBundle,
    track,
    targetAgeGroup,
    teacherId,
    teacherName,
    title: liveSession.title || 'حلقة تعليمية',
    subject: liveSession.subject || 'quran',
    scheduledAt: bookedSession?.scheduledAt || liveSession.scheduledAt || null,
    duration: durationNum || 60,
    roster: enrichedRoster,
    roomProfile,
    resumeMemory,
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

// ════════════════════════════════════════════════════════════════════════════
// Instant Teacher Onboarding & Training Rooms (kind: 'teacher_training')
// ════════════════════════════════════════════════════════════════════════════

router.get('/training/candidates', verifyAccessToken, requireRole('admin'), async (_req, res) => {
  try {
    const teachers = await Teacher.find({ status: { $in: ['approved', 'pending', 'under-review'] } })
      .select('_id user status personalInfo.fullName personalInfo.phone onboardingTraining createdAt')
      .sort({ createdAt: -1 })
      .limit(120)
      .lean();

    const userIds = (teachers || []).map((tDoc) => tDoc.user).filter(Boolean);
    const teacherIds = (teachers || []).map((tDoc) => tDoc._id).filter(Boolean);

    const [userDocs, activeSessions] = await Promise.all([
      userIds.length > 0
        ? User.find({ _id: { $in: userIds }, isActive: { $ne: false } })
            .select('_id name email phone pushToken')
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
      teacherIds.length > 0
        ? Session.find({
            teacher: { $in: teacherIds },
            status: 'accepted',
            scheduledAt: {
              $gte: new Date(Date.now() - 65 * 60 * 1000),
              $lte: new Date(Date.now() + 20 * 60 * 1000),
            },
          })
            .select('teacher scheduledAt duration')
            .lean()
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const userById = new Map((userDocs || []).map((u) => [String(u._id), u]));
    const nowMs = Date.now();
    const busyTeacherIds = new Set();
    for (const s of activeSessions || []) {
      const startMs = new Date(s.scheduledAt).getTime();
      const endMs = startMs + Math.max(20, Number(s.duration || 60)) * 60 * 1000;
      if (nowMs >= startMs - 10 * 60 * 1000 && nowMs <= endMs) {
        busyTeacherIds.add(String(s.teacher));
      }
    }

    const candidates = [];
    for (const tDoc of teachers || []) {
      const u = userById.get(String(tDoc.user));
      if (!u) continue;
      const ot = tDoc.onboardingTraining || {};
      candidates.push({
        teacherId: String(tDoc._id),
        userId: String(u._id),
        name: String(tDoc.personalInfo?.fullName || u.name || 'معلم').trim(),
        email: String(u.email || ''),
        phone: String(tDoc.personalInfo?.phone || u.phone || ''),
        status: String(tDoc.status || 'pending'),
        hasPushToken: Boolean(u.pushToken),
        isInLiveSessionNow: busyTeacherIds.has(String(tDoc._id)),
        onboardingTraining: {
          status: String(ot.status || 'not_started'),
          attendedCount: Number(ot.attendedCount || 0),
          completedAt: ot.completedAt || null,
          lastRoomTitle: String(ot.lastRoomTitle || ''),
          evaluatorNote: String(ot.evaluatorNote || ''),
        },
        createdAt: tDoc.createdAt || null,
      });
    }

    return res.json({ candidates });
  } catch (error) {
    console.error('Load training candidates error:', error?.message);
    return res.status(500).json({ error: 'تعذر تحميل قائمة المعلمين المؤهلين للتدريب' });
  }
});

router.get('/training/my-invites', verifyAccessToken, requireRole('teacher'), async (req, res) => {
  try {
    const teacher = await Teacher.findOne({ user: req.user.id }).select('_id status').lean();
    if (!teacher || !isEligibleTrainingTeacherStatus(teacher.status)) {
      return res.json({ invites: [] });
    }

    const now = new Date();
    const rooms = await LiveSession.find({
      kind: 'teacher_training',
      isLive: true,
      endedAt: null,
      $or: [
        { 'training.invitedTeachers.user': req.user.id },
        { 'training.participants.user': req.user.id },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    const invites = [];
    for (const r of rooms || []) {
      const tr = r.training || {};
      if (r.endedAt || r.classroomState?.controls?.sessionEnded) continue;
      if (tr.inviteRevokedAt) continue;
      if (tr.inviteExpiresAt && new Date(tr.inviteExpiresAt).getTime() <= now.getTime()) continue;

      const invEntry = (Array.isArray(tr.invitedTeachers) ? tr.invitedTeachers : []).find(
        (i) => String(i?.user) === String(req.user.id)
      );
      const alreadyJoined = (Array.isArray(tr.participants) ? tr.participants : []).some(
        (p) => String(p?.user) === String(req.user.id)
      );
      const scheduledStartAt = tr.scheduledStartAt ? new Date(tr.scheduledStartAt) : null;
      const startsInMinutes = scheduledStartAt
        ? Math.max(0, Math.ceil((scheduledStartAt.getTime() - now.getTime()) / 60000))
        : 0;

      invites.push({
        roomId: r.roomId,
        title: r.title || 'غرفة تدريب المعلمين الفورية',
        description: r.description || '',
        scheduledStartAt: scheduledStartAt ? scheduledStartAt.toISOString() : null,
        startsInMinutes,
        isLive: Boolean(r.isLive),
        rsvpStatus: invEntry?.rsvpStatus || (alreadyJoined ? 'accepted' : 'pending'),
        alreadyJoined,
        participantsCount: Array.isArray(tr.participants) ? tr.participants.length : 0,
        createdAt: r.createdAt || null,
      });
    }

    return res.json({ invites });
  } catch (error) {
    console.error('Load my training invites error:', error?.message);
    return res.status(500).json({ error: 'تعذر تحميل دعوات التدريب الحالية' });
  }
});

router.post('/sessions/:roomId/training/rsvp', verifyAccessToken, requireRole('teacher'), async (req, res) => {
  try {
    const status = String(req.body?.status || '').trim();
    if (!['accepted', 'declined'].includes(status)) {
      return res.status(400).json({ error: 'حالة التأكيد غير صالحة (accepted أو declined)' });
    }
    const liveSession = await LiveSession.findOne({
      roomId: String(req.params.roomId || '').trim(),
      kind: 'teacher_training',
    });
    if (!liveSession) return res.status(404).json({ error: 'غرفة التدريب غير موجودة' });
    if (liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded) {
      return res.status(410).json({ error: 'انتهت جلسة التدريب بالفعل' });
    }

    const invited = Array.isArray(liveSession.training?.invitedTeachers) ? liveSession.training.invitedTeachers : [];
    const match = invited.find((i) => String(i.user) === String(req.user.id));
    if (!match) {
      return res.status(403).json({ error: 'لست ضمن قائمة المدعوين لهذه الغرفة' });
    }

    match.rsvpStatus = status;
    match.rsvpAt = new Date();
    if (typeof liveSession.markModified === 'function') {
      liveSession.markModified('training');
    }
    await liveSession.save();
    broadcastClassroomSseState(liveSession, liveSession.classroomState);

    return res.json({ ok: true, roomId: liveSession.roomId, rsvpStatus: status });
  } catch {
    return res.status(500).json({ error: 'تعذر حفظ رد الحضور' });
  }
});

router.post('/training/rooms', verifyAccessToken, requireRole('admin'), async (req, res) => {
  try {
    const rawTitle = String(req.body?.title || '').trim().slice(0, 140);
    const title = rawTitle || 'غرفة استقبال وتدريب المعلمين الجدد — وَحْيٌ وَنَمَاء';
    const description = String(req.body?.description || 'غرفة تدريبية فورية لشرح أدوات الفصل المباشر والمصحف والسبورة').trim().slice(0, 500);
    const expiresHours = Math.max(1, Math.min(24, Number.parseInt(String(req.body?.expiresHours || 6), 10) || 6));
    const maxParticipants = Math.max(2, Math.min(50, Number.parseInt(String(req.body?.maxParticipants || 25), 10) || 25));
    const startsInMinutes = Math.max(0, Math.min(60, Number.parseInt(String(req.body?.startsInMinutes || 0), 10) || 0));
    const notifyPendingTeachers = Boolean(req.body?.notifyPendingTeachers);
    const notifyTeacherIds = Array.isArray(req.body?.notifyTeacherIds)
      ? req.body.notifyTeacherIds.map((id) => String(id || '').trim()).filter((id) => mongoose.Types.ObjectId.isValid(id)).slice(0, 40)
      : [];

    const roomId = `training_${crypto.randomBytes(10).toString('hex')}`;
    const { token: inviteToken, hash: inviteHash } = generateInviteToken();
    const inviteExpiresAt = new Date(Date.now() + expiresHours * 60 * 60 * 1000);
    const scheduledStartAt = startsInMinutes > 0 ? new Date(Date.now() + startsInMinutes * 60 * 1000) : null;

    const initialState = buildInitialClassroomState({ sessionType: 'group_circle', profileKey: 'teacher_training' });
    initialState.controls.micPolicy = 'open';
    initialState.controls.cameraPolicy = 'open';
    initialState.controls.chatMode = 'everyone';
    initialState.controls.startedAtMs = Date.now();

    const invitePath = `/live/${roomId}?invite=${encodeURIComponent(inviteToken)}`;

    // Resolve invited teachers (explicitly picked + optional pending teachers) with push capability
    const targetTeacherDocsByUser = new Map();
    try {
      if (notifyPendingTeachers) {
        const pendingTeachers = await Teacher.find({ status: { $in: ['pending', 'under-review'] } })
          .select('_id user status personalInfo.fullName personalInfo.phone')
          .limit(30)
          .lean()
          .catch(() => []);
        for (const tDoc of pendingTeachers || []) {
          if (tDoc?.user) targetTeacherDocsByUser.set(String(tDoc.user), tDoc);
        }
      }
      if (notifyTeacherIds.length > 0) {
        const explicitTeachers = await Teacher.find({
          $or: [{ _id: { $in: notifyTeacherIds } }, { user: { $in: notifyTeacherIds } }],
          status: { $in: ['approved', 'pending', 'under-review'] },
        })
          .select('_id user status personalInfo.fullName personalInfo.phone')
          .limit(40)
          .lean()
          .catch(() => []);
        for (const tDoc of explicitTeachers || []) {
          if (tDoc?.user) targetTeacherDocsByUser.set(String(tDoc.user), tDoc);
        }
      }
    } catch {
      // non-blocking candidate lookup
    }

    const invitedUserIds = Array.from(targetTeacherDocsByUser.keys());
    const invitedUsers = invitedUserIds.length > 0
      ? await User.find({ _id: { $in: invitedUserIds }, isActive: { $ne: false } })
          .select('_id name phone pushToken')
          .lean()
          .catch(() => [])
      : [];
    const invitedUserMap = new Map((invitedUsers || []).map((u) => [String(u._id), u]));

    const invitedTeachersPayload = [];
    for (const [uid, tDoc] of targetTeacherDocsByUser.entries()) {
      const u = invitedUserMap.get(uid);
      if (!u) continue;
      invitedTeachersPayload.push({
        user: u._id,
        teacher: tDoc._id,
        name: String(tDoc.personalInfo?.fullName || u.name || 'معلم').trim().slice(0, 120),
        teacherStatus: String(tDoc.status || 'pending'),
        phone: String(tDoc.personalInfo?.phone || u.phone || '').slice(0, 40),
        hasPushToken: Boolean(u.pushToken),
        pushSent: Boolean(u.pushToken),
        invitedAt: new Date(),
        remindedAt: null,
        rsvpStatus: 'pending',
        rsvpAt: null,
      });
    }

    // IMPORTANT: Omit `session` (undefined, never null) to respect LiveSession's unique+sparse index.
    const liveSession = await LiveSession.create({
      roomId,
      kind: 'teacher_training',
      createdBy: req.user.id,
      title,
      description,
      subject: 'quran',
      isLive: true,
      participants: 0,
      training: {
        practiceHostId: null,
        practiceHostName: '',
        inviteHash,
        inviteExpiresAt,
        inviteRevokedAt: null,
        allowPendingTeachers: true,
        maxParticipants,
        scheduledStartAt,
        invitedTeachers: invitedTeachersPayload,
        participants: [],
      },
      classroomState: initialState,
    });

    let notifiedCount = 0;
    let pushSentCount = 0;
    const timingLabelAr = startsInMinutes > 0 ? `تبدأ خلال ${startsInMinutes} دقيقة` : 'تبدأ الآن فوراً';
    const timingLabelEn = startsInMinutes > 0 ? `starting in ${startsInMinutes} min` : 'live right now';
    try {
      for (const inv of invitedTeachersPayload) {
        await notifyUser(inv.user, {
          type: 'system',
          title: {
            ar: startsInMinutes > 0
              ? `دعوة لتدريب معلمين خلال ${startsInMinutes} دقيقة 🎓`
              : 'دعوة فورية لحضور تدريب المعلمين الآن 🎓',
            en: startsInMinutes > 0
              ? `Teacher Training Starting in ${startsInMinutes} Min 🎓`
              : 'Join Live Teacher Training Now 🎓',
          },
          message: {
            ar: `دعاك مدير الأكاديمية لحضور «${title}» (${timingLabelAr}). اضغط للدخول المباشر للغرفة.`,
            en: `Academy director invited you to "${title}" (${timingLabelEn}). Tap to join directly.`,
          },
          data: {
            actionUrl: invitePath,
            metadata: { roomId, invite: inviteToken, kind: 'teacher_training', startsInMinutes },
          },
          priority: 'high',
        }).catch(() => {});
        notifiedCount += 1;
        if (inv.hasPushToken) pushSentCount += 1;
      }
    } catch {
      // Non-blocking notifications
    }

    await logAdminAction(req, {
      action: 'training_room.create',
      entityType: 'live_session',
      entityId: roomId,
      metadata: { title, expiresHours, maxParticipants, startsInMinutes, notifiedCount, pushSentCount },
    }).catch(() => {});

    return res.status(201).json({
      ok: true,
      roomId,
      inviteToken,
      invitePath,
      expiresAt: inviteExpiresAt.toISOString(),
      scheduledStartAt: scheduledStartAt ? scheduledStartAt.toISOString() : null,
      startsInMinutes,
      notifiedCount,
      pushSentCount,
      invitedTeachers: serializeTrainingInvitedTeachers(liveSession),
      configured: isLiveKitConfigured(),
      room: presentLiveSession(liveSession, {
        allowed: true,
        isHost: true,
        isSuperHost: true,
        isObserver: false,
        isTrainingRoom: true,
      }),
    });
  } catch (error) {
    console.error('Create training room error:', error?.message);
    return res.status(500).json({ error: 'تعذر إنشاء غرفة التدريب الفورية' });
  }
});

router.post('/sessions/:roomId/training/invite-teachers', verifyAccessToken, requireRole('admin'), async (req, res) => {
  try {
    const liveSession = await LiveSession.findOne({
      roomId: String(req.params.roomId || '').trim(),
      kind: 'teacher_training',
    });
    if (!liveSession) return res.status(404).json({ error: 'غرفة التدريب غير موجودة' });
    if (liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded) {
      return res.status(409).json({ error: 'غرفة التدريب منتهية بالفعل' });
    }

    const rawIds = Array.isArray(req.body?.teacherIds) ? req.body.teacherIds : [];
    const cleanIds = rawIds
      .map((id) => String(id || '').trim())
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .slice(0, 30);
    const remindExisting = Boolean(req.body?.remindExisting);
    if (cleanIds.length === 0) {
      return res.status(400).json({ error: 'اختر معلماً واحداً على الأقل للاستدعاء' });
    }

    const teacherDocs = await Teacher.find({
      $or: [{ _id: { $in: cleanIds } }, { user: { $in: cleanIds } }],
      status: { $in: ['approved', 'pending', 'under-review'] },
    })
      .select('_id user status personalInfo.fullName personalInfo.phone')
      .limit(30)
      .lean();

    const userIds = teacherDocs.map((tDoc) => tDoc.user).filter(Boolean);
    const userDocs = userIds.length > 0
      ? await User.find({ _id: { $in: userIds }, isActive: { $ne: false } })
          .select('_id name phone pushToken')
          .lean()
      : [];
    const userMap = new Map(userDocs.map((u) => [String(u._id), u]));

    const invitedList = Array.isArray(liveSession.training?.invitedTeachers) ? liveSession.training.invitedTeachers : [];
    const now = new Date();
    let notifiedCount = 0;
    let pushSentCount = 0;
    let skippedCooldown = 0;
    const directRoomPath = `/live/${liveSession.roomId}`;

    for (const tDoc of teacherDocs) {
      const u = userMap.get(String(tDoc.user));
      if (!u) continue;
      const existing = invitedList.find((inv) => String(inv.user) === String(u._id));
      if (existing) {
        if (!remindExisting) continue;
        const lastPing = new Date(existing.remindedAt || existing.invitedAt || 0).getTime();
        if (now.getTime() - lastPing < 60 * 1000) {
          skippedCooldown += 1;
          continue;
        }
        existing.remindedAt = now;
        existing.hasPushToken = Boolean(u.pushToken);
        existing.pushSent = Boolean(u.pushToken);
      } else {
        invitedList.push({
          user: u._id,
          teacher: tDoc._id,
          name: String(tDoc.personalInfo?.fullName || u.name || 'معلم').trim().slice(0, 120),
          teacherStatus: String(tDoc.status || 'pending'),
          phone: String(tDoc.personalInfo?.phone || u.phone || '').slice(0, 40),
          hasPushToken: Boolean(u.pushToken),
          pushSent: Boolean(u.pushToken),
          invitedAt: now,
          remindedAt: null,
          rsvpStatus: 'pending',
          rsvpAt: null,
        });
      }

      await notifyUser(u._id, {
        type: 'system',
        title: {
          ar: existing ? 'تذكير: غرفة التدريب مفتوحة الآن 🎓' : 'استدعاء فوري لغرفة تدريب المعلمين الآن 🎓',
          en: existing ? 'Reminder: Training Room is Live Now 🎓' : 'Summon: Join Live Teacher Training Now 🎓',
        },
        message: {
          ar: `مدير الأكاديمية ينتظرك الآن داخل «${liveSession.title}». اضغط للانضمام المباشر.`,
          en: `Academy director is waiting for you inside "${liveSession.title}". Tap to join now.`,
        },
        data: {
          actionUrl: directRoomPath,
          metadata: { roomId: liveSession.roomId, kind: 'teacher_training' },
        },
        priority: 'high',
      }).catch(() => {});
      notifiedCount += 1;
      if (u.pushToken) pushSentCount += 1;
    }

    liveSession.training.invitedTeachers = invitedList;
    if (typeof liveSession.markModified === 'function') {
      liveSession.markModified('training');
    }
    await liveSession.save();
    broadcastClassroomSseState(liveSession, liveSession.classroomState);

    await logAdminAction(req, {
      action: 'training_room.invite_teachers',
      entityType: 'live_session',
      entityId: liveSession.roomId,
      metadata: { notifiedCount, pushSentCount, skippedCooldown, remindExisting },
    }).catch(() => {});

    return res.json({
      ok: true,
      roomId: liveSession.roomId,
      notifiedCount,
      pushSentCount,
      skippedCooldown,
      invitedTeachers: serializeTrainingInvitedTeachers(liveSession),
    });
  } catch (error) {
    console.error('Invite training teachers error:', error?.message);
    return res.status(500).json({ error: 'تعذر استدعاء المعلمين للغرفة' });
  }
});

router.post('/sessions/:roomId/training/readiness', verifyAccessToken, requireRole('admin'), async (req, res) => {
  try {
    const liveSession = await LiveSession.findOne({
      roomId: String(req.params.roomId || '').trim(),
      kind: 'teacher_training',
    });
    if (!liveSession) return res.status(404).json({ error: 'غرفة التدريب غير موجودة' });

    const targetUserId = String(req.body?.userId || '').replace(/^student:/, '').trim();
    const readinessStatus = String(req.body?.status || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 400);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      return res.status(400).json({ error: 'معرّف المعلم غير صالح' });
    }
    if (!['ready', 'needs_followup'].includes(readinessStatus)) {
      return res.status(400).json({ error: 'حالة الجاهزية يجب أن تكون ready أو needs_followup' });
    }

    const teacher = await Teacher.findOne({ user: targetUserId }).select('_id status onboardingTraining').lean();
    if (!teacher) return res.status(404).json({ error: 'ملف المعلم غير موجود' });

    const now = new Date();
    const updateSet = {
      'onboardingTraining.status': readinessStatus,
      'onboardingTraining.evaluatorNote': note,
      'onboardingTraining.evaluatedBy': req.user.id,
      'onboardingTraining.evaluatedAt': now,
      'onboardingTraining.lastRoomId': liveSession.roomId,
      'onboardingTraining.lastRoomTitle': liveSession.title || '',
    };
    if (readinessStatus === 'ready') {
      updateSet['onboardingTraining.completedAt'] = now;
    }

    await Teacher.updateOne({ _id: teacher._id }, { $set: updateSet });

    const participants = Array.isArray(liveSession.training?.participants) ? liveSession.training.participants : [];
    const matchedParticipant = participants.find((p) => String(p.user) === targetUserId);
    if (matchedParticipant) {
      matchedParticipant.readinessStatus = readinessStatus;
      matchedParticipant.readinessNote = note;
      if (typeof liveSession.markModified === 'function') {
        liveSession.markModified('training');
      }
      await liveSession.save();
      broadcastClassroomSseState(liveSession, liveSession.classroomState);
    }

    await logAdminAction(req, {
      action: 'training_room.evaluate_readiness',
      entityType: 'teacher',
      entityId: String(teacher._id),
      metadata: { roomId: liveSession.roomId, readinessStatus, note },
    }).catch(() => {});

    return res.json({
      ok: true,
      roomId: liveSession.roomId,
      userId: targetUserId,
      teacherId: String(teacher._id),
      readinessStatus,
      note,
    });
  } catch (error) {
    console.error('Evaluate training readiness error:', error?.message);
    return res.status(500).json({ error: 'تعذر حفظ تقييم الجاهزية التدريبية' });
  }
});

router.get('/training/rooms', verifyAccessToken, requireRole('admin'), async (_req, res) => {
  try {
    const rooms = await LiveSession.find({ kind: 'teacher_training' })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();

    const items = (rooms || []).map((r) => {
      const tr = r.training || {};
      const ended = Boolean(r.endedAt || r.classroomState?.controls?.sessionEnded);
      const expired = Boolean(tr.inviteExpiresAt && new Date(tr.inviteExpiresAt).getTime() <= Date.now());
      return {
        _id: String(r._id),
        roomId: r.roomId,
        title: r.title,
        description: r.description || '',
        isLive: Boolean(r.isLive && !ended),
        sessionEnded: ended,
        inviteExpired: expired,
        inviteRevoked: Boolean(tr.inviteRevokedAt),
        inviteExpiresAt: tr.inviteExpiresAt || null,
        scheduledStartAt: tr.scheduledStartAt || null,
        maxParticipants: tr.maxParticipants || 25,
        invitedTeachers: serializeTrainingInvitedTeachers(r),
        invitedCount: Array.isArray(tr.invitedTeachers) ? tr.invitedTeachers.length : 0,
        participantsCount: Array.isArray(tr.participants) ? tr.participants.length : 0,
        participants: Array.isArray(tr.participants)
          ? tr.participants.map((p) => ({
              userId: String(p.user),
              teacherId: p.teacher ? String(p.teacher) : '',
              name: p.name || 'معلم',
              teacherStatus: p.teacherStatus || 'pending',
              readinessStatus: p.readinessStatus || 'pending',
              readinessNote: p.readinessNote || '',
              joinedAt: p.joinedAt,
            }))
          : [],
        practiceHostId: tr.practiceHostId ? String(tr.practiceHostId) : '',
        practiceHostName: tr.practiceHostName || '',
        roomLocked: Boolean(r.classroomState?.moderation?.roomLocked),
        createdAt: r.createdAt,
        endedAt: r.endedAt || null,
      };
    });

    return res.json({ rooms: items, configured: isLiveKitConfigured() });
  } catch {
    return res.status(500).json({ error: 'تعذر تحميل غرف التدريب' });
  }
});

router.post('/sessions/:roomId/training/rotate-invite', verifyAccessToken, requireRole('admin'), async (req, res) => {
  try {
    const liveSession = await LiveSession.findOne({ roomId: String(req.params.roomId || '').trim(), kind: 'teacher_training' })
      .select('+training.inviteHash');
    if (!liveSession) return res.status(404).json({ error: 'غرفة التدريب غير موجودة' });
    if (liveSession.endedAt) return res.status(409).json({ error: 'تم إنهاء غرفة التدريب بالفعل' });

    const expiresHours = Math.max(1, Math.min(24, Number.parseInt(String(req.body?.expiresHours || 6), 10) || 6));
    const { token: inviteToken, hash: inviteHash } = generateInviteToken();
    const inviteExpiresAt = new Date(Date.now() + expiresHours * 60 * 60 * 1000);

    liveSession.training = {
      ...(liveSession.training?.toObject ? liveSession.training.toObject() : (liveSession.training || {})),
      inviteHash,
      inviteExpiresAt,
      inviteRevokedAt: null,
    };
    await liveSession.save();

    await logAdminAction(req, {
      action: 'training_room.rotate_invite',
      entityType: 'live_session',
      entityId: liveSession.roomId,
      metadata: { expiresHours },
    }).catch(() => {});

    return res.json({
      ok: true,
      roomId: liveSession.roomId,
      inviteToken,
      invitePath: `/live/${liveSession.roomId}?invite=${encodeURIComponent(inviteToken)}`,
      expiresAt: inviteExpiresAt.toISOString(),
    });
  } catch {
    return res.status(500).json({ error: 'تعذر تجديد رابط الدعوة' });
  }
});

router.post('/sessions/:roomId/training/practice-host', verifyAccessToken, requireRole('admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const liveSession = await LiveSession.findOne({
        roomId: String(req.params.roomId || '').trim(),
        kind: 'teacher_training',
      });
      if (!liveSession) return res.status(404).json({ error: 'غرفة التدريب غير موجودة' });
      if (liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded) {
        return res.status(409).json({ error: 'غرفة التدريب منتهية بالفعل' });
      }

      const requestedId = String(req.body?.userId || '').replace(/^student:/, '').trim();
      let nextPracticeHostId = null;
      let nextPracticeHostName = '';

      if (requestedId) {
        if (!mongoose.Types.ObjectId.isValid(requestedId)) {
          return res.status(400).json({ error: 'معرّف المعلم المتدرب غير صالح' });
        }
        const participants = Array.isArray(liveSession.training?.participants) ? liveSession.training.participants : [];
        const match = participants.find((p) => String(p.user) === requestedId);
        if (!match) {
          return res.status(404).json({ error: 'هذا المعلم غير منضم لغرفة التدريب حالياً' });
        }
        nextPracticeHostId = match.user;
        nextPracticeHostName = String(match.name || 'معلم متدرب').trim().slice(0, 80);
      }

      const prevState = liveSession.classroomState;
      const nextState = normalizeClassroomState(prevState, { sessionType: 'group_circle' });
      nextState.controls.practiceHostId = nextPracticeHostId ? String(nextPracticeHostId) : '';
      nextState.controls.practiceHostName = nextPracticeHostName;
      nextState.updatedAtMs = Date.now();

      liveSession.training.practiceHostId = nextPracticeHostId;
      liveSession.training.practiceHostName = nextPracticeHostName;
      if (typeof liveSession.markModified === 'function') {
        liveSession.markModified('training');
      }

      const auditEvents = diffClassroomAuditEvents(prevState, nextState, { sessionType: 'group_circle' });
      await appendClassroomAuditEntries(liveSession, req.user, auditEvents, req);
      await persistClassroomState(liveSession, nextState);
      await enforceRoomMediaPolicy(liveSession, nextState, null);

      const sessionContext = await buildSessionContext(liveSession, null);
      return res.json({
        ok: true,
        roomId: liveSession.roomId,
        practiceHostId: nextPracticeHostId ? String(nextPracticeHostId) : '',
        practiceHostName: nextPracticeHostName,
        sessionContext,
        classroomState: presentClassroomState(nextState, {
          isHost: true,
          viewerUserId: req.user.id,
          viewerRole: 'admin',
          observerPresent: false,
          sessionEnded: false,
          sessionType: 'group_circle',
        }),
      });
    } catch {
      return res.status(500).json({ error: 'تعذر تحديث المعلم المتدرب' });
    }
  });
});

router.get('/training/invite-info', trainingJoinLimiter, async (req, res) => {
  try {
    const roomId = String(req.query?.roomId || '').trim();
    const invite = extractRequestInvite(req);
    if (!roomId || !invite) {
      return res.status(400).json({ valid: false, error: 'رابط الدعوة غير مكتمل' });
    }

    const liveSession = await LiveSession.findOne({ roomId, kind: 'teacher_training' })
      .select('+training.inviteHash roomId kind title description isLive endedAt training.inviteExpiresAt training.inviteRevokedAt classroomState.controls.sessionEnded classroomState.moderation.roomLocked')
      .lean();
    if (!liveSession) {
      return res.status(404).json({ valid: false, error: 'غرفة التدريب غير موجودة' });
    }
    const ended = Boolean(liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded);
    if (ended) {
      return res.status(410).json({ valid: false, sessionEnded: true, error: 'انتهت جلسة التدريب بالفعل' });
    }
    if (!isTrainingInviteValid(liveSession, invite)) {
      return res.status(403).json({ valid: false, error: 'رابط الدعوة غير صالح أو انتهت صلاحيته' });
    }

    return res.json({
      valid: true,
      roomId: liveSession.roomId,
      title: liveSession.title,
      description: liveSession.description || '',
      isLive: Boolean(liveSession.isLive),
      roomLocked: Boolean(liveSession.classroomState?.moderation?.roomLocked),
      expiresAt: liveSession.training?.inviteExpiresAt || null,
    });
  } catch {
    return res.status(500).json({ valid: false, error: 'تعذر التحقق من رابط الدعوة' });
  }
});

router.post('/training/join', trainingJoinLimiter, async (req, res) => {
  try {
    const roomId = String(req.body?.roomId || '').trim();
    const invite = extractRequestInvite(req);
    if (!roomId) {
      return res.status(400).json({ error: 'معرّف غرفة التدريب مطلوب', code: 'MISSING_ROOM_ID' });
    }

    const liveSession = await LiveSession.findOne({ roomId, kind: 'teacher_training' })
      .select('+training.inviteHash');
    if (!liveSession) {
      return res.status(404).json({ error: 'غرفة التدريب غير موجودة', code: 'TRAINING_ROOM_NOT_FOUND' });
    }
    const ended = Boolean(liveSession.endedAt || liveSession.classroomState?.controls?.sessionEnded);
    if (ended) {
      return res.status(410).json({ error: 'انتهت جلسة التدريب بالفعل', code: 'SESSION_ENDED' });
    }

    // Resolve user via (A) existing Bearer access token, (B) teacher-application-status token, or (C) email/phone + password
    let userDoc = null;
    const authHeader = String(req.headers?.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      const rawBearer = authHeader.slice(7).trim();
      try {
        const { decoded } = await verifyAccessTokenString(rawBearer);
        userDoc = await User.findById(decoded.id).select('_id name role isActive lockUntil refreshTokenVersion').lean();
      } catch {
        // Fall through to credential / applicationStatusToken auth if provided
      }
    }

    if (!userDoc && req.body?.applicationStatusToken) {
      try {
        const decodedApp = jwt.verify(String(req.body.applicationStatusToken), getAccessSecret(), { algorithms: ['HS256'] });
        if (decodedApp?.purpose === 'teacher-application-status' && decodedApp?.userId) {
          userDoc = await User.findById(decodedApp.userId).select('_id name role isActive lockUntil refreshTokenVersion').lean();
        }
      } catch {
        // Invalid application status token
      }
    }

    if (!userDoc && req.body?.identifier && req.body?.password) {
      const rawIdent = String(req.body.identifier || '').trim();
      const rawPassword = String(req.body.password || '');
      const identLower = rawIdent.toLowerCase();
      const candidate = await User.findOne({
        $or: [{ email: identLower }, { phone: rawIdent }],
      }).select('+password _id name role isActive lockUntil refreshTokenVersion');

      if (!candidate || !candidate.password) {
        return res.status(401).json({ error: 'بيانات الدخول غير صحيحة', code: 'INVALID_CREDENTIALS' });
      }
      if (candidate.isActive === false) {
        return res.status(403).json({ error: 'تم تعطيل هذا الحساب', code: 'ACCOUNT_DEACTIVATED' });
      }
      if (candidate.lockUntil && new Date(candidate.lockUntil).getTime() > Date.now()) {
        return res.status(423).json({ error: 'الحساب مقفل مؤقتاً بسبب محاولات دخول متكررة', code: 'ACCOUNT_LOCKED' });
      }
      const passwordOk = await bcrypt.compare(rawPassword, candidate.password);
      if (!passwordOk) {
        return res.status(401).json({ error: 'بيانات الدخول غير صحيحة', code: 'INVALID_CREDENTIALS' });
      }
      userDoc = candidate;
    }

    if (!userDoc) {
      return res.status(401).json({
        error: 'يرجى تسجيل الدخول بحساب المعلم للانضمام لغرفة التدريب',
        code: 'TRAINING_AUTH_REQUIRED',
      });
    }

    if (userDoc.isActive === false) {
      return res.status(403).json({ error: 'تم تعطيل هذا الحساب', code: 'ACCOUNT_DEACTIVATED' });
    }

    if (userDoc.role === 'admin') {
      return res.json({
        ok: true,
        roomId: liveSession.roomId,
        isSuperHost: true,
        trainingToken: null,
        user: { id: String(userDoc._id), name: userDoc.name, role: 'admin' },
      });
    }

    if (userDoc.role !== 'teacher') {
      return res.status(403).json({
        error: 'غرفة التدريب مخصصة للمعلمين وإدارة الأكاديمية فقط',
        code: 'TRAINING_ROOM_TEACHERS_ONLY',
      });
    }

    const invitedList = Array.isArray(liveSession.training?.invitedTeachers) ? liveSession.training.invitedTeachers : [];
    const isExplicitlyInvited = invitedList.some((inv) => String(inv?.user) === String(userDoc._id));
    const inviteWindowOpen = !liveSession.training?.inviteRevokedAt && (
      !liveSession.training?.inviteExpiresAt ||
      new Date(liveSession.training.inviteExpiresAt).getTime() > Date.now()
    );
    if (!isTrainingInviteValid(liveSession, invite) && !(isExplicitlyInvited && inviteWindowOpen)) {
      return res.status(403).json({
        error: 'رابط الدعوة غير صالح أو انتهت صلاحيته',
        code: 'INVALID_TRAINING_INVITE',
      });
    }

    const teacher = await Teacher.findOne({ user: userDoc._id })
      .select('_id status personalInfo.fullName')
      .lean();
    if (!teacher || !isEligibleTrainingTeacherStatus(teacher.status)) {
      return res.status(403).json({
        error: 'حساب المعلم غير مؤهل لدخول غرفة التدريب (مرفوض أو موقوف)',
        code: 'TEACHER_NOT_ELIGIBLE_FOR_TRAINING',
        applicationStatus: teacher?.status || 'none',
      });
    }

    const participants = Array.isArray(liveSession.training?.participants) ? liveSession.training.participants : [];
    const alreadyIn = participants.some((p) => String(p.user) === String(userDoc._id));
    const roomLocked = Boolean(liveSession.classroomState?.moderation?.roomLocked);
    if (roomLocked && !alreadyIn) {
      return res.status(403).json({
        error: 'غرفة التدريب مقفلة حالياً بواسطة المدير',
        code: 'ROOM_LOCKED',
      });
    }
    const maxP = Number(liveSession.training?.maxParticipants || 25);
    if (!alreadyIn && participants.length >= maxP) {
      return res.status(409).json({
        error: 'اكتمل العدد الأقصى للمتدربين في هذه الغرفة',
        code: 'TRAINING_ROOM_FULL',
      });
    }

    const displayName = String(teacher.personalInfo?.fullName || userDoc.name || 'معلم متدرب').trim().slice(0, 120);
    if (!alreadyIn) {
      participants.push({
        user: userDoc._id,
        teacher: teacher._id,
        name: displayName,
        teacherStatus: teacher.status,
        joinedAt: new Date(),
        readinessStatus: 'pending',
        readinessNote: '',
      });
      liveSession.training.participants = participants;
      liveSession.participants = participants.length;
      const matchedInv = invitedList.find((inv) => String(inv.user) === String(userDoc._id));
      if (matchedInv && matchedInv.rsvpStatus === 'pending') {
        matchedInv.rsvpStatus = 'accepted';
        matchedInv.rsvpAt = new Date();
      }
      if (typeof liveSession.markModified === 'function') {
        liveSession.markModified('training');
      }
      await liveSession.save();
      await recordTeacherTrainingAttendance(teacher._id, liveSession.roomId, liveSession.title);
      broadcastClassroomSseState(liveSession, liveSession.classroomState);
    }

    const trainingToken = signTrainingRoomToken({
      userId: userDoc._id,
      roomId: liveSession.roomId,
      name: displayName,
      refreshTokenVersion: userDoc.refreshTokenVersion || 0,
    });

    return res.json({
      ok: true,
      roomId: liveSession.roomId,
      isSuperHost: false,
      trainingToken,
      user: {
        id: String(userDoc._id),
        name: displayName,
        role: 'teacher',
        teacherStatus: teacher.status,
      },
    });
  } catch (error) {
    console.error('Training join error:', error?.message);
    return res.status(500).json({ error: 'تعذر الانضمام لغرفة التدريب حالياً' });
  }
});

router.post('/token', verifyLiveRoomAuth, async (req, res) => {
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
        const preflightCtx = await buildSessionContext({ kind: 'booked', createdAt: new Date() }, bookedSession);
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
            classroomState: buildInitialClassroomState({
              sessionType: bookedSession.type || '',
              profileKey: preflightCtx?.roomProfile?.profileKey,
              initialPage: preflightCtx?.resumeMemory?.page || 1,
              initialSurahNumber: preflightCtx?.resumeMemory?.surahNumber || 1,
            }),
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

    return await withRoomStateLock(liveSession.roomId, async () => {
      // Concurrent first joins (teacher + student) must apply started/admitted
      // state onto the latest document version while holding the per-room lock.
      liveSession = await LiveSession.findOne({ roomId: liveSession.roomId });
      if (!liveSession) return res.status(404).json({ message: 'Session not found' });
      const baseAccess = await getRoomAccess(liveSession, req.user, {
        allowHostReopen: true,
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });

      let access = baseAccess;
      let childParticipant = null;
      let sharedChildrenDocs = [];
      const requestedMode = String(req.body?.mode || '').trim();
      const rawSharedInput = req.body?.studentIds !== undefined
        ? req.body.studentIds
        : req.body?.asStudents;
      const requestedSharedIds = rawSharedInput !== undefined ? parseRequestedStudentIds(rawSharedInput) : [];
      const requestedStudentId = String(req.body?.studentId || req.body?.asStudent || '').trim();
      const isChildParticipantRequest = requestedMode === 'child_participant'
        || rawSharedInput !== undefined
        || (req.user.role === 'guardian' && Boolean(requestedStudentId));

      if (isChildParticipantRequest) {
        if (baseAccess.sessionEnded) {
          return res.status(403).json({
            message: 'انتهت هذه الحصة بالفعل',
            code: 'SESSION_ENDED',
            sessionEnded: true,
          });
        }
        const targetIds = requestedSharedIds.length > 0
          ? requestedSharedIds
          : (requestedStudentId ? [requestedStudentId] : []);
        const ticket = await resolveGuardianSharedChildren(
          req.user,
          targetIds,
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
        sharedChildrenDocs = ticket.children;
        childParticipant = sharedChildrenDocs[0];
        access = {
          ...baseAccess,
          allowed: true,
          isObserver: false,
          isChildParticipant: true,
          observedChildIds: sharedChildrenDocs.map((c) => String(c._id)),
        };
      } else if (!baseAccess.allowed) {
        return res.status(403).json({
          message: baseAccess.sessionEnded ? 'انتهت هذه الحصة بالفعل' : 'You are not assigned to this live session',
          ...(baseAccess.sessionEnded ? { code: 'SESSION_ENDED', sessionEnded: true } : {}),
        });
      }

      const isSharedFamilyDevice = sharedChildrenDocs.length >= 2;

      // The effective actor is the primary child when a guardian starts the lesson for them.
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
      const isTrainingRoom = Boolean(access.isTrainingRoom || liveSession.kind === 'teacher_training');
      const classroomRole = isTrainingRoom ? (access.classroomRole || (access.isHost ? role : 'student')) : role;
      const liveKitIdentityRole = isTrainingRoom && !access.isSuperHost ? 'student' : role;

      const sessionType = isTrainingRoom ? 'group_circle' : (access.bookedSession?.type || '');

      // Auto-enroll explicitly invited approved teachers entering via 1-tap Live Banner
      if (isTrainingRoom && !access.isSuperHost && role === 'teacher') {
        await ensureInvitedTrainingParticipantEnrolled(liveSession, effectiveUser, access);
      }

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

      let activeSharedChildren = sharedChildrenDocs;
      if (isSharedFamilyDevice) {
        const normState = normalizeClassroomState(liveSession.classroomState, { sessionType });
        const removedSet = new Set(normState.moderation.removedStudentIds || []);
        activeSharedChildren = sharedChildrenDocs.filter((c) => !removedSet.has(String(c._id)));
        if (activeSharedChildren.length === 0) {
          return res.status(403).json({
            message: 'تم إخراجك من هذه الحلقة بواسطة المعلم',
            code: 'STUDENT_REMOVED_FROM_ROOM',
          });
        }
        if (
          normState.moderation.roomLocked
          && !activeSharedChildren.some((c) => normState.moderation.admittedStudentIds.includes(String(c._id)))
        ) {
          return res.status(403).json({
            message: 'الغرفة مقفلة حالياً بعد بدء التسميع — استأذن المعلم لفتحها',
            code: 'ROOM_LOCKED',
          });
        }
      } else {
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
      }

      if (access.isHost) {
        const started = ensureClassroomStarted(liveSession.classroomState, { sessionType });
        if (started.changed) {
          await persistClassroomState(liveSession, started.state);
        }
      }
      if ((role === 'student' || (isTrainingRoom && !access.isSuperHost)) && !access.isObserver) {
        const idsToAdmit = isSharedFamilyDevice
          ? activeSharedChildren.map((c) => String(c._id))
          : [effectiveUserId];
        let nextState = liveSession.classroomState;
        let anyChanged = false;
        for (const sid of idsToAdmit) {
          const admission = registerAdmittedStudent(nextState, sid, { sessionType });
          if (admission.changed) {
            nextState = admission.state;
            anyChanged = true;
          }
        }
        if (anyChanged) {
          await persistClassroomState(liveSession, nextState);
        }
      }

      if (access.isObserver) {
        const becamePresent = markObserverPresence(liveSession.roomId, req.user.id);
        if (becamePresent) {
          broadcastClassroomSseState(liveSession, liveSession.classroomState);
        }
      }

      const activeSharedIds = activeSharedChildren.map((c) => String(c._id));
      const useFamilyIdentity = activeSharedChildren.length >= 2;
      const capabilities = useFamilyIdentity
        ? computeUnionStudentCapabilities(liveSession.classroomState, activeSharedIds, {
            sessionEnded: false,
            sessionType,
          }).capabilities
        : computeParticipantCapabilities(liveSession.classroomState, {
            role: classroomRole,
            userId: useFamilyIdentity ? activeSharedIds[0] : (activeSharedChildren[0] ? String(activeSharedChildren[0]._id) : effectiveUserId),
            isHost: Boolean(access.isHost),
            isObserver: Boolean(access.isObserver),
            sessionEnded: false,
            sessionType,
          });
      const publishSources = buildPublishSourcesFromCapabilities(capabilities);
      const canPublish = !access.isObserver && publishSources.length > 0;

      // Never expose the account email to other participants; use the display name.
      let participantName;
      let identity;
      if (useFamilyIdentity) {
        const sortedIds = [...activeSharedIds].sort();
        identity = `family:${sortedIds.join('+')}`;
        const firstNames = activeSharedChildren.map(
          (c) => String(c.name || '').trim().split(/\s+/)[0] || String(c.name || 'طالب').trim()
        );
        participantName = firstNames.join(' + ').slice(0, 80) || 'عائلة';
      } else {
        const singleChild = activeSharedChildren[0] || childParticipant;
        const singleId = singleChild ? String(singleChild._id) : effectiveUserId;
        const participantUser = singleChild
          ? singleChild
          : await User.findById(singleId).select('name').lean().catch(() => null);
        participantName = String(
          participantUser?.name || req.body?.participantName || role
        ).trim().slice(0, 80) || role;
        identity = `${liveKitIdentityRole}:${singleId}`;
      }

      const token = await createToken({
        roomName: liveSession.roomId,
        identity,
        participantName,
        capabilities,
        isObserver: Boolean(access.isObserver),
        ttlMinutes: 60,
      });
      const sessionContext = await buildSessionContext(liveSession, access.bookedSession, {
        isSharedFamilyDevice: Boolean(isSharedFamilyDevice),
      });
      const profileKey = sessionContext?.roomProfile?.profileKey || '';
      const primaryActiveChild = activeSharedChildren[0] || childParticipant;
      const primaryActiveId = primaryActiveChild ? String(primaryActiveChild._id) : effectiveUserId;
      const presentedState = presentClassroomState(liveSession.classroomState, {
        isHost: access.isHost,
        isObserver: access.isObserver,
        viewerUserId: primaryActiveId,
        viewerRole: classroomRole,
        observedChildIds: access.observedChildIds || [],
        observerPresent: isObserverPresentInRoom(liveSession.roomId),
        sessionEnded: false,
        sessionType,
        profileKey,
      });
      if (useFamilyIdentity) {
        presentedState.capabilities = {
          ...(presentedState.capabilities || {}),
          canPublishMic: Boolean(capabilities.canPublishMic),
          canPublishCamera: Boolean(capabilities.canPublishCamera),
          canPublishData: Boolean(capabilities.canPublishData),
          canScreenShare: false,
          isMutedByHost: Boolean(capabilities.isMutedByHost),
          isRemoved: Boolean(capabilities.isRemoved),
        };
      }
      const sharedChildrenPayload = useFamilyIdentity
        ? activeSharedChildren.map((c) => ({
            id: String(c._id),
            name: String(c.name || '').trim(),
            avatarPreset: String(c.avatarPreset || ''),
          }))
        : undefined;

      return res.json({
        token,
        roomId: liveSession.roomId,
        serverUrl: LIVEKIT_URL,
        sessionContext,
        classroomState: presentedState,
        permissions: {
          role: classroomRole,
          actualRole: role,
          isHost: Boolean(access.isHost),
          isSuperHost: Boolean(access.isSuperHost),
          canEndRoom: isTrainingRoom ? Boolean(access.isSuperHost) : Boolean(access.isHost),
          isTrainingRoom,
          isPracticeHost: Boolean(access.isPracticeHost),
          practiceHostId: access.practiceHostId || '',
          practiceHostName: access.practiceHostName || '',
          isObserver: Boolean(access.isObserver),
          isChildParticipant: Boolean(childParticipant),
          ...(childParticipant ? {
            studentId: primaryActiveId,
            activeStudentId: primaryActiveId,
            childName: String(primaryActiveChild?.name || participantName),
            guardianId: String(req.user.id),
            isSharedFamilyDevice: Boolean(useFamilyIdentity),
            ...(sharedChildrenPayload ? { sharedChildren: sharedChildrenPayload } : {}),
          } : {}),
          displayName: participantName,
          canPublish,
          canPublishMic: Boolean(capabilities.canPublishMic),
          canPublishCamera: Boolean(capabilities.canPublishCamera),
          canScreenShare: Boolean(capabilities.canScreenShare),
        },
      });
    });
  } catch (error) {
    if (error?.code === 'LIVE_SESSION_CHANGED') {
      return res.status(409).json({ message: 'تغيرت حالة الغرفة، حدّث الصفحة ثم أعد المحاولة.', code: 'LIVE_SESSION_CHANGED' });
    }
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
        ? Guardian.findOne({ user: req.user.id, isActive: { $ne: false } }).select('children.student children.permissions').lean()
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

    const preflightCtx = bookedSession
      ? await buildSessionContext({ kind: 'booked', createdAt: new Date() }, bookedSession)
      : null;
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
      classroomState: buildInitialClassroomState({
        sessionType: bookedSession?.type || '',
        profileKey: preflightCtx?.roomProfile?.profileKey,
        initialPage: preflightCtx?.resumeMemory?.page || 1,
        initialSurahNumber: preflightCtx?.resumeMemory?.surahNumber || 1,
      }),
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

router.get('/sessions/:roomId', verifyLiveRoomAuth, async (req, res) => {
  try {
    const liveSession = await findLiveSessionByRoomOrSession(req.params.roomId);
    if (!liveSession) return res.status(404).json({ message: 'Session not found' });

    const access = await getRoomAccess(liveSession, req.user, {
      allowEndedStateRead: true,
      trainingRoomId: req.trainingRoomId || '',
      inviteToken: extractRequestInvite(req),
    });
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
    const canDelete = liveSession.kind === 'teacher_training'
      ? Boolean(access?.allowed && access?.isSuperHost)
      : Boolean(access?.allowed && access?.isHost);
    if (!canDelete) return res.status(403).json({ message: 'Not authorized' });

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

router.patch('/sessions/:roomId/live', verifyLiveRoomAuth, requireRole('teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
    const wantsLive = Boolean(req.body.isLive);
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      {
        allowEndedStateRead: !wantsLive,
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      }
    );
    if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
    const canToggleLive = liveSession.kind === 'teacher_training'
      ? Boolean(access?.allowed && access?.isSuperHost)
      : Boolean(access?.allowed && access?.isHost);
    if (!canToggleLive) return res.status(403).json({ message: 'Not authorized' });

    const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
      await persistClassroomState(liveSession, liveSession.classroomState);
    }

    const sessionContext = await buildSessionContext(liveSession, access.bookedSession);
    return res.json({
      ...presentLiveSession(liveSession, access),
      sessionEnded: !wantsLive && req.body.endSession !== false,
      sessionContext,
    });
    } catch (error) {
      if (error?.code === 'LIVE_SESSION_CHANGED') {
        return res.status(409).json({ message: 'تغيرت حالة الغرفة، حدّث الصفحة ثم أعد المحاولة.', code: error.code });
      }
      return res.status(500).json({ message: 'Failed to update session' });
    }
  });
});

router.post('/sessions/:roomId/end', verifyLiveRoomAuth, requireRole('teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      {
        allowEndedStateRead: true,
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      }
    );
    if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
    const canEnd = liveSession.kind === 'teacher_training'
      ? Boolean(access?.allowed && access?.isSuperHost)
      : Boolean(access?.allowed && access?.isHost);
    if (!canEnd) {
      return res.status(403).json({ message: 'Not authorized to end this live session' });
    }

    const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
    } catch (error) {
      if (error?.code === 'LIVE_SESSION_CHANGED') {
        return res.status(409).json({ message: 'تغيرت حالة الغرفة، حدّث الصفحة ثم أعد المحاولة.', code: error.code });
      }
      return res.status(500).json({ message: 'Failed to end live session' });
    }
  });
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
      const preflightCtx = await buildSessionContext({ kind: 'booked', createdAt: new Date() }, bookedSession);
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
            classroomState: buildInitialClassroomState({
              sessionType: bookedSession.type || '',
              profileKey: preflightCtx?.roomProfile?.profileKey,
              initialPage: preflightCtx?.resumeMemory?.page || 1,
              initialSurahNumber: preflightCtx?.resumeMemory?.surahNumber || 1,
            }),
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
  const isTrainingLearner = Boolean(access?.isTrainingRoom && !access?.isHost && !access?.isSuperHost && !access?.isObserver);
  if (!user || access?.isHost || (user.role !== 'student' && !isTrainingLearner)) {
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
    prev.controls.practiceHostId !== next.controls.practiceHostId ||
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
  const isTrainingRoom = liveSession.kind === 'teacher_training';
  const practiceHostId = isTrainingRoom
    ? String(nextState?.controls?.practiceHostId || liveSession.training?.practiceHostId || '')
    : '';
  const practiceHostName = isTrainingRoom
    ? String(nextState?.controls?.practiceHostName || liveSession.training?.practiceHostName || '')
    : '';

  for (const client of subs) {
    try {
      const effectiveIsHost = isTrainingRoom
        ? Boolean(client.isSuperHost || (practiceHostId && String(client.userId) === practiceHostId))
        : Boolean(client.isHost);
      const effectiveIsPracticeHost = Boolean(isTrainingRoom && !client.isSuperHost && practiceHostId && String(client.userId) === practiceHostId);
      const effectiveViewerRole = isTrainingRoom
        ? (effectiveIsHost ? (client.actualRole || client.role || 'teacher') : 'student')
        : (client.role || '');

      const presented = presentClassroomState(nextState, {
        isHost: effectiveIsHost,
        isObserver: client.isObserver,
        viewerUserId: client.userId,
        viewerRole: effectiveViewerRole,
        observedChildIds: client.observedChildIds || [],
        observerPresent,
        sessionEnded,
        sessionType: client.sessionType || '',
        profileKey: isTrainingRoom ? 'teacher_training' : (client.profileKey || ''),
      });
      if (Array.isArray(client.sharedChildIds) && client.sharedChildIds.length >= 2) {
        const union = computeUnionStudentCapabilities(nextState, client.sharedChildIds, {
          sessionEnded,
          sessionType: client.sessionType || '',
        }).capabilities;
        presented.capabilities = {
          ...(presented.capabilities || {}),
          canPublishMic: Boolean(union.canPublishMic),
          canPublishCamera: Boolean(union.canPublishCamera),
          canPublishData: Boolean(union.canPublishData),
          canScreenShare: false,
          isMutedByHost: Boolean(union.isMutedByHost),
          isRemoved: Boolean(union.isRemoved),
        };
      }
      if (sessionEnded) {
        presented.controls = {
          ...(presented.controls || {}),
          sessionEnded: true,
          endedAtMs:
            presented.controls?.endedAtMs ||
            (liveSession.endedAt ? new Date(liveSession.endedAt).getTime() : Date.now()),
        };
      }
      const caps = presented.capabilities || {};
      const trainingPermissions = isTrainingRoom
        ? {
            role: effectiveViewerRole,
            actualRole: client.actualRole || client.role || 'teacher',
            isHost: effectiveIsHost,
            isSuperHost: Boolean(client.isSuperHost),
            canEndRoom: Boolean(client.isSuperHost),
            isTrainingRoom: true,
            isPracticeHost: effectiveIsPracticeHost,
            practiceHostId,
            practiceHostName,
            isObserver: Boolean(client.isObserver),
            canPublishMic: Boolean(caps.canPublishMic),
            canPublishCamera: Boolean(caps.canPublishCamera),
            canScreenShare: Boolean(caps.canScreenShare),
          }
        : undefined;
      const trainingRoster = isTrainingRoom && Array.isArray(liveSession.training?.participants)
        ? liveSession.training.participants.map((p) => {
            const displayName = String(p?.name || 'معلم متدرب').trim();
            return {
              id: `student:${p.user}`,
              userId: String(p.user),
              teacherId: p.teacher ? String(p.teacher) : '',
              name: displayName,
              avatar: displayName.charAt(0) || 'م',
              teacherStatus: String(p?.teacherStatus || 'pending'),
              readinessStatus: String(p?.readinessStatus || 'pending'),
              readinessNote: String(p?.readinessNote || ''),
            };
          })
        : undefined;
      client.res.write(
        `event: classroom_state\ndata: ${JSON.stringify({
          roomId: liveSession.roomId,
          sessionEnded,
          classroomState: presented,
          ...(trainingPermissions ? { permissions: trainingPermissions } : {}),
          ...(trainingRoster ? {
            sessionContext: {
              sessionId: null,
              kind: 'teacher_training',
              sessionType: 'teacher_training',
              isTrainingRoom: true,
              practiceHostId,
              practiceHostName,
              scheduledStartAt: liveSession.training?.scheduledStartAt || null,
              invitedTeachers: serializeTrainingInvitedTeachers(liveSession),
              teacherName: practiceHostName || 'مدير الأكاديمية',
              title: liveSession.title || 'غرفة تدريب المعلمين الفورية',
              subject: liveSession.subject || 'quran',
              roster: trainingRoster,
            },
          } : {}),
        })}\n\n`
      );
      if (!effectiveIsHost && presented.capabilities?.isRemoved) {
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
  const canUseAtomicWrite = liveSession._id
    && typeof LiveSession.updateOne === 'function'
    && (Boolean(mongoose.connection?.db) || LiveSession.updateOne !== mongoose.Model.updateOne);
  const expectedVersion = Number.isInteger(liveSession.__v) ? liveSession.__v : 0;
  const versionFilter = Number.isInteger(liveSession.__v)
    ? { __v: expectedVersion }
    : { $or: [{ __v: { $exists: false } }, { __v: 0 }] };

  if (canUseAtomicWrite) {
    const result = await LiveSession.updateOne(
      { _id: liveSession._id, ...versionFilter },
      {
        $set: {
          classroomState: nextState,
          ...(Array.isArray(liveSession.classroomAuditLog)
            ? { classroomAuditLog: liveSession.classroomAuditLog }
            : {}),
          isLive: Boolean(liveSession.isLive),
          ...(liveSession.endedAt !== undefined ? { endedAt: liveSession.endedAt } : {}),
          ...(liveSession.endedBy !== undefined ? { endedBy: liveSession.endedBy } : {}),
        },
        $inc: { __v: 1 },
      }
    );
    const updated = Number(result?.modifiedCount ?? result?.nModified ?? 0) === 1;
    if (!updated) {
      const error = new Error('Live session changed while saving classroom state');
      error.code = 'LIVE_SESSION_CHANGED';
      throw error;
    }
    liveSession.__v = expectedVersion + 1;
  } else if (typeof liveSession.save === 'function') {
    liveSession.classroomState = nextState;
    if (typeof liveSession.markModified === 'function') {
      liveSession.markModified('classroomState');
    }
    await liveSession.save();
  }
  liveSession.classroomState = nextState;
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
  const rawShared = req.query?.asStudents
    || req.body?.asStudents
    || req.get?.('X-Shared-Children')
    || '';
  const sharedIds = parseRequestedStudentIds(rawShared);
  const rawTarget = req.query?.asStudent
    || req.body?.asStudent
    || req.body?.studentId
    || req.get?.('X-Child-Participant');
  const explicitTargetId = String(rawTarget || '').trim();

  if (sharedIds.length === 0 && !explicitTargetId) return next();

  if (sharedIds.length > 3) {
    return res.status(400).json({
      code: 'TOO_MANY_SHARED_STUDENTS',
      message: 'يمكن دخول حتى 3 إخوة فقط من نفس الجهاز المشترك',
    });
  }

  const idsToVerify = sharedIds.length > 0
    ? [...new Set([...sharedIds, ...(explicitTargetId ? [explicitTargetId] : [])])]
    : [explicitTargetId];

  if (idsToVerify.some((sid) => !mongoose.Types.ObjectId.isValid(sid))) {
    return res.status(400).json({ code: 'INVALID_STUDENT_ID', message: 'معرّف الطفل غير صالح' });
  }

  try {
    const verifiedChildren = [];
    for (const sid of idsToVerify) {
      const guardianLinked = await Guardian.exists({
        user: req.user.id,
        isActive: { $ne: false },
        'children.student': sid,
      });
      if (!guardianLinked) {
        return res.status(403).json({
          code: 'CHILD_NOT_LINKED',
          message: 'هذا الطفل غير مرتبط بحساب ولي الأمر',
        });
      }
      const child = await User.findOne({ _id: sid, role: 'student', isActive: { $ne: false } })
        .select('name age isManagedChild managedByGuardian avatarPreset')
        .lean();
      if (!child) {
        return res.status(404).json({ code: 'CHILD_NOT_FOUND', message: 'ملف الطفل غير موجود' });
      }
      if (!isMinorStudent(child)) {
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
      verifiedChildren.push(child);
    }

    const activeChildId = explicitTargetId || sharedIds[0];
    const activeChild = verifiedChildren.find((c) => String(c._id) === String(activeChildId))
      || verifiedChildren[0];

    req.guardianUserId = String(req.user.id);
    req.childParticipant = activeChild;
    if (sharedIds.length >= 2) {
      req.sharedChildIds = sharedIds;
      req.sharedChildParticipants = sharedIds
        .map((sid) => verifiedChildren.find((c) => String(c._id) === String(sid)))
        .filter(Boolean);
    }
    req.user = {
      ...req.user,
      id: String(activeChild._id),
      role: 'student',
      name: activeChild.name,
    };
    return next();
  } catch {
    return res.status(503).json({ message: 'تعذر التحقق من صلاحية مرافقة الطفل حالياً' });
  }
}

router.get('/sessions/:roomId/stream', verifyLiveRoomAuth, allowGuardianAsChild, async (req, res) => {
  try {
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      {
        allowEndedStateRead: true,
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      }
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
    const isTrainingRoom = Boolean(access.isTrainingRoom || liveSession.kind === 'teacher_training');
    const sessionType = isTrainingRoom ? 'group_circle' : (access.bookedSession?.type || '');
    const viewerRole = isTrainingRoom ? (access.classroomRole || (access.isHost ? req.user.role : 'student')) : req.user.role;
    const sharedChildIds = Array.isArray(req.sharedChildIds) && req.sharedChildIds.length >= 2
      ? req.sharedChildIds
      : [];
    if (sharedChildIds.length >= 2 && access.bookedSession) {
      for (const sid of sharedChildIds) {
        if (!(await sessionIncludesStudent(access.bookedSession, sid))) {
          return res.status(403).json({
            code: 'CHILD_NOT_IN_SESSION',
            message: 'أحد الأطفال غير مسجل في هذه الحصة',
          });
        }
      }
    }
    const moderationGate = sharedChildIds.length >= 2
      ? (() => {
          const unionRes = computeUnionStudentCapabilities(liveSession.classroomState, sharedChildIds, {
            sessionEnded,
            sessionType,
          });
          if (unionRes.activeMemberIds.length === 0) {
            return {
              blocked: true,
              status: 403,
              code: 'STUDENT_REMOVED_FROM_ROOM',
              message: 'تم إخراجك من هذه الحلقة بواسطة المعلم',
            };
          }
          return { blocked: false };
        })()
      : evaluateClassroomModerationGate(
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
      role: viewerRole,
      actualRole: req.user.role,
      isHost: Boolean(access.isHost),
      isSuperHost: Boolean(access.isSuperHost),
      isObserver: Boolean(access.isObserver),
      observedChildIds: sharedChildIds.length >= 2 ? sharedChildIds : (access.observedChildIds || []),
      sharedChildIds,
      sessionType,
    };
    subs.add(subEntry);

    if (access.isObserver) {
      markObserverPresence(roomKey, req.user.id);
      broadcastClassroomSseState(liveSession, liveSession.classroomState);
    }

    const sessionContext = await buildSessionContext(liveSession, access.bookedSession, {
      isSharedFamilyDevice: sharedChildIds.length >= 2,
    });
    const profileKey = sessionContext?.roomProfile?.profileKey || '';
    subEntry.profileKey = profileKey;
    const initialPresented = presentClassroomState(liveSession.classroomState, {
      isHost: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      viewerUserId: req.user.id,
      viewerRole,
      observedChildIds: sharedChildIds.length >= 2 ? sharedChildIds : (access.observedChildIds || []),
      observerPresent: isObserverPresentInRoom(roomKey),
      sessionEnded,
      sessionType,
      profileKey,
    });
    if (sharedChildIds.length >= 2) {
      const unionCaps = computeUnionStudentCapabilities(liveSession.classroomState, sharedChildIds, {
        sessionEnded,
        sessionType,
      }).capabilities;
      initialPresented.capabilities = {
        ...(initialPresented.capabilities || {}),
        canPublishMic: Boolean(unionCaps.canPublishMic),
        canPublishCamera: Boolean(unionCaps.canPublishCamera),
        canPublishData: Boolean(unionCaps.canPublishData),
        canScreenShare: false,
        isMutedByHost: Boolean(unionCaps.isMutedByHost),
        isRemoved: Boolean(unionCaps.isRemoved),
      };
    }
    if (sessionEnded) {
      initialPresented.controls = {
        ...(initialPresented.controls || {}),
        sessionEnded: true,
        endedAtMs:
          initialPresented.controls?.endedAtMs ||
          (liveSession.endedAt ? new Date(liveSession.endedAt).getTime() : Date.now()),
      };
    }
    const initialCaps = initialPresented.capabilities || {};
    const initialTrainingPerms = isTrainingRoom
      ? {
          role: viewerRole,
          actualRole: req.user.role,
          isHost: Boolean(access.isHost),
          isSuperHost: Boolean(access.isSuperHost),
          canEndRoom: Boolean(access.isSuperHost),
          isTrainingRoom: true,
          isPracticeHost: Boolean(access.isPracticeHost),
          practiceHostId: access.practiceHostId || '',
          practiceHostName: access.practiceHostName || '',
          isObserver: Boolean(access.isObserver),
          canPublishMic: Boolean(initialCaps.canPublishMic),
          canPublishCamera: Boolean(initialCaps.canPublishCamera),
          canScreenShare: Boolean(initialCaps.canScreenShare),
        }
      : undefined;
    res.write(
      `event: classroom_state\ndata: ${JSON.stringify({
        roomId: liveSession.roomId,
        sessionEnded,
        sessionContext,
        classroomState: initialPresented,
        ...(initialTrainingPerms ? { permissions: initialTrainingPerms } : {}),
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

router.get('/sessions/:roomId/state', verifyLiveRoomAuth, allowGuardianAsChild, async (req, res) => {
  try {
    const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(
      req.params.roomId,
      req.user,
      {
        allowEndedStateRead: true,
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      }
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
    const isTrainingRoom = Boolean(access.isTrainingRoom || liveSession.kind === 'teacher_training');
    const sessionType = isTrainingRoom ? 'group_circle' : (access.bookedSession?.type || '');
    const viewerRole = isTrainingRoom ? (access.classroomRole || (access.isHost ? req.user.role : 'student')) : req.user.role;
    const sharedChildIds = Array.isArray(req.sharedChildIds) && req.sharedChildIds.length >= 2
      ? req.sharedChildIds
      : [];
    if (sharedChildIds.length >= 2 && access.bookedSession) {
      for (const sid of sharedChildIds) {
        if (!(await sessionIncludesStudent(access.bookedSession, sid))) {
          return res.status(403).json({
            code: 'CHILD_NOT_IN_SESSION',
            message: 'أحد الأطفال غير مسجل في هذه الحصة',
          });
        }
      }
    }
    const moderationGate = sharedChildIds.length >= 2
      ? (() => {
          const unionRes = computeUnionStudentCapabilities(liveSession.classroomState, sharedChildIds, {
            sessionEnded,
            sessionType,
          });
          if (unionRes.activeMemberIds.length === 0) {
            return {
              blocked: true,
              status: 403,
              code: 'STUDENT_REMOVED_FROM_ROOM',
              message: 'تم إخراجك من هذه الحلقة بواسطة المعلم',
            };
          }
          return { blocked: false };
        })()
      : evaluateClassroomModerationGate(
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

    // Ensure explicitly invited teachers entering via 1-tap Live Banner are registered in attendance immediately
    if (isTrainingRoom && !access.isSuperHost && !sessionEnded && req.user.role === 'teacher') {
      await ensureInvitedTrainingParticipantEnrolled(liveSession, req.user, access);
    }

    const sessionContext = await buildSessionContext(liveSession, access.bookedSession, {
      isSharedFamilyDevice: sharedChildIds.length >= 2,
    });
    const profileKey = sessionContext?.roomProfile?.profileKey || '';
    const presentedState = presentClassroomState(liveSession.classroomState, {
      isHost: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      viewerUserId: req.user.id,
      viewerRole,
      observedChildIds: sharedChildIds.length >= 2 ? sharedChildIds : (access.observedChildIds || []),
      observerPresent: isObserverPresentInRoom(liveSession.roomId),
      sessionEnded,
      sessionType,
      profileKey,
    });
    if (sharedChildIds.length >= 2) {
      const unionCaps = computeUnionStudentCapabilities(liveSession.classroomState, sharedChildIds, {
        sessionEnded,
        sessionType,
      }).capabilities;
      presentedState.capabilities = {
        ...(presentedState.capabilities || {}),
        canPublishMic: Boolean(unionCaps.canPublishMic),
        canPublishCamera: Boolean(unionCaps.canPublishCamera),
        canPublishData: Boolean(unionCaps.canPublishData),
        canScreenShare: false,
        isMutedByHost: Boolean(unionCaps.isMutedByHost),
        isRemoved: Boolean(unionCaps.isRemoved),
      };
    }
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

    const sharedChildrenPayload = Array.isArray(req.sharedChildParticipants) && req.sharedChildParticipants.length >= 2
      ? req.sharedChildParticipants.map((c) => ({
          id: String(c._id),
          name: String(c.name || '').trim(),
          avatarPreset: String(c.avatarPreset || ''),
        }))
      : undefined;

    return res.json({
      roomId: liveSession.roomId,
      sessionEnded,
      canManage: Boolean(access.isHost),
      isObserver: Boolean(access.isObserver),
      permissions: {
        role: viewerRole,
        actualRole: req.user.role,
        isHost: Boolean(access.isHost),
        isSuperHost: Boolean(access.isSuperHost),
        canEndRoom: isTrainingRoom ? Boolean(access.isSuperHost) : Boolean(access.isHost),
        isTrainingRoom,
        isPracticeHost: Boolean(access.isPracticeHost),
        practiceHostId: access.practiceHostId || '',
        practiceHostName: access.practiceHostName || '',
        isObserver: Boolean(access.isObserver),
        ...(req.childParticipant ? {
          isChildParticipant: true,
          studentId: String(req.childParticipant._id),
          activeStudentId: String(req.childParticipant._id),
          childName: req.childParticipant.name,
          displayName: req.childParticipant.name,
          isSharedFamilyDevice: Boolean(sharedChildrenPayload),
          ...(sharedChildrenPayload ? { sharedChildren: sharedChildrenPayload } : {}),
        } : {}),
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

router.patch('/sessions/:roomId/state', verifyLiveRoomAuth, requireRole('teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || !access?.isHost) {
        return res.status(403).json({ message: 'Not authorized to manage classroom state' });
      }

      const isTrainingRoom = Boolean(access.isTrainingRoom || liveSession.kind === 'teacher_training');
      const sessionType = isTrainingRoom ? 'group_circle' : (access.bookedSession?.type || '');
      const patchProfileKey = isTrainingRoom ? 'teacher_training' : '';
      const prevState = liveSession.classroomState;
      if (liveSession.endedAt || prevState?.controls?.sessionEnded) {
        return res.status(409).json({ message: 'انتهت الغرفة ولا يمكن تعديل حالتها.', code: 'SESSION_ENDED' });
      }
      const sanitizedPatch = { ...(req.body || {}) };
      if (isTrainingRoom && !access.isSuperHost && sanitizedPatch.controls && typeof sanitizedPatch.controls === 'object') {
        // Delegated practiceHost cannot end the training room via PATCH /state
        delete sanitizedPatch.controls.sessionEnded;
        delete sanitizedPatch.controls.endedAtMs;
      }
      const nextState = applyHostStatePatch(prevState, sanitizedPatch, { sessionType, profileKey: patchProfileKey });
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
          profileKey: patchProfileKey,
        }),
      });
    } catch (error) {
      if (error?.code === 'LIVE_SESSION_CHANGED') {
        return res.status(409).json({ message: 'تغيرت حالة الغرفة، حدّث الصفحة ثم أعد المحاولة.', code: error.code });
      }
      if (error?.code === 'INVALID_WHITEBOARD_TARGET') {
        return res.status(error.status || 409).json({
          message: error.message || 'لوح الطالب المطلوب غير موجود في هذه الجلسة.',
          code: error.code,
        });
      }
      return res.status(500).json({ message: 'Failed to update classroom state' });
    }
  });
});

router.post(
  ['/sessions/:roomId/participants/:studentId/mute', '/sessions/:roomId/participant/:studentId/mute'],
  verifyLiveRoomAuth,
  requireRole('teacher', 'admin'),
  async (req, res) => {
    return withRoomStateLock(req.params.roomId, async () => {
      try {
        const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
          trainingRoomId: req.trainingRoomId || '',
          inviteToken: extractRequestInvite(req),
        });
        if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
        if (!access?.allowed || !access?.isHost) {
          return res.status(403).json({ message: 'Not authorized to moderate classroom participants' });
        }

        const cleanStudentId = String(req.params.studentId || '').replace(/^student:/, '').trim();
        if (!cleanStudentId) {
          return res.status(400).json({ message: 'معرّف الطالب مطلوب' });
        }
        if (liveSession.kind === 'teacher_training') {
          if (cleanStudentId === String(req.user.id) || cleanStudentId === String(liveSession.createdBy)) {
            return res.status(403).json({ message: 'لا يمكن كتم مدير غرفة التدريب' });
          }
          const inTraining = (liveSession.training?.participants || []).some((p) => String(p.user) === cleanStudentId);
          if (!inTraining) {
            return res.status(404).json({ message: 'المتدرب غير مسجل في هذه الغرفة' });
          }
        }
        if (access.bookedSession && !(await sessionIncludesStudent(access.bookedSession, cleanStudentId))) {
          return res.status(404).json({ message: 'الطالب غير مسجل في هذه الحلقة' });
        }

        const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
          const muteTargets = [`student:${cleanStudentId}`];
          if (typeof roomService.listParticipants === 'function') {
            const sfuList = await withSfuTimeout(roomService.listParticipants(String(liveSession.roomId)), 1200);
            for (const p of Array.isArray(sfuList) ? sfuList : []) {
              const rawId = String(p?.identity || '').trim();
              if (!rawId.startsWith('family:')) continue;
              const members = parseFamilyIdentityMembers(rawId);
              if (!members.includes(cleanStudentId)) continue;
              const famCaps = resolveSfuIdentityCapabilities(outcome.state, rawId, {
                sessionEnded: false,
                sessionType,
              });
              // Only mute the shared device track if NO remaining sibling is allowed to speak.
              if (!famCaps?.capabilities?.canPublishMic) {
                muteTargets.push(rawId);
              }
            }
          }
          for (const targetIdentity of muteTargets) {
            let tracks = [];
            if (typeof roomService.getParticipant === 'function') {
              const pInfo = await withSfuTimeout(
                roomService.getParticipant(String(liveSession.roomId), targetIdentity),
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
                    targetIdentity,
                    t.sid,
                    true
                  ),
                  1200
                )
              )
            );
          }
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
  verifyLiveRoomAuth,
  requireRole('teacher', 'admin'),
  async (req, res) => {
    return withRoomStateLock(req.params.roomId, async () => {
      try {
        const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
          trainingRoomId: req.trainingRoomId || '',
          inviteToken: extractRequestInvite(req),
        });
        if (notFound || !liveSession) return res.status(404).json({ message: 'Session not found' });
        const canRemove = liveSession.kind === 'teacher_training'
          ? Boolean(access?.allowed && access?.isSuperHost)
          : Boolean(access?.allowed && access?.isHost);
        if (!canRemove) {
          return res.status(403).json({ message: 'Not authorized to remove classroom participants' });
        }

        const cleanStudentId = String(req.params.studentId || '').replace(/^student:/, '').trim();
        if (!cleanStudentId) {
          return res.status(400).json({ message: 'معرّف الطالب مطلوب' });
        }
        if (liveSession.kind === 'teacher_training') {
          if (cleanStudentId === String(req.user.id) || cleanStudentId === String(liveSession.createdBy)) {
            return res.status(403).json({ message: 'لا يمكن إخراج مدير غرفة التدريب' });
          }
          const inTraining = (liveSession.training?.participants || []).some((p) => String(p.user) === cleanStudentId);
          if (!inTraining) {
            return res.status(404).json({ message: 'المتدرب غير مسجل في هذه الغرفة' });
          }
        }
        if (access.bookedSession && !(await sessionIncludesStudent(access.bookedSession, cleanStudentId))) {
          return res.status(404).json({ message: 'الطالب غير مسجل في هذه الحلقة' });
        }

        const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
          let hasActiveSiblingOnFamilyDevice = false;
          if (typeof roomService.listParticipants === 'function') {
            const sfuList = await withSfuTimeout(roomService.listParticipants(String(liveSession.roomId)), 1200);
            for (const p of Array.isArray(sfuList) ? sfuList : []) {
              const rawId = String(p?.identity || '').trim();
              if (!rawId.startsWith('family:')) continue;
              const members = parseFamilyIdentityMembers(rawId);
              if (!members.includes(cleanStudentId)) continue;
              const famInfo = resolveSfuIdentityCapabilities(nextState, rawId, {
                sessionEnded: false,
                sessionType,
              });
              if (!famInfo || famInfo.activeMemberIds.length === 0) {
                await withSfuTimeout(
                  roomService.removeParticipant(String(liveSession.roomId), rawId),
                  1400
                );
              } else {
                hasActiveSiblingOnFamilyDevice = true;
              }
            }
          }
          if (hasActiveSiblingOnFamilyDevice) {
            await enforceRoomMediaPolicy(liveSession, nextState, access.bookedSession);
          }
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

async function resolveValidatedSharedChildrenForAction(req, access) {
  const sharedChildIds = !access?.isHost && Array.isArray(req.sharedChildIds) && req.sharedChildIds.length >= 2
    ? req.sharedChildIds
    : [];
  if (sharedChildIds.length >= 2 && access?.bookedSession) {
    for (const sid of sharedChildIds) {
      if (!(await sessionIncludesStudent(access.bookedSession, sid))) {
        return {
          ok: false,
          status: 403,
          code: 'CHILD_NOT_IN_SESSION',
          message: 'أحد الأطفال غير مسجل في هذه الحصة',
        };
      }
    }
  }
  return { ok: true, sharedChildIds };
}

function presentActionClassroomState(state, {
  req,
  liveSession,
  sharedChildIds = [],
  sessionType = '',
  isHost = false,
  observerPresent = false,
}) {
  const presented = presentClassroomState(state, {
    isHost,
    viewerUserId: req.user.id,
    viewerRole: isHost ? req.user.role : 'student',
    ...(observerPresent ? { observerPresent: true } : {}),
    sessionType,
  });
  if (!isHost && sharedChildIds.length >= 2) {
    const sessionEnded = Boolean(liveSession?.endedAt || state?.controls?.sessionEnded);
    const unionCaps = computeUnionStudentCapabilities(state, sharedChildIds, {
      sessionEnded,
      sessionType,
    }).capabilities;
    presented.capabilities = {
      ...(presented.capabilities || {}),
      canPublishMic: Boolean(unionCaps.canPublishMic),
      canPublishCamera: Boolean(unionCaps.canPublishCamera),
      canPublishData: Boolean(unionCaps.canPublishData),
      canScreenShare: false,
      isMutedByHost: Boolean(unionCaps.isMutedByHost),
      isRemoved: Boolean(unionCaps.isRemoved),
    };
  }
  return presented;
}

router.post('/sessions/:roomId/game-answer', verifyLiveRoomAuth, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!canPerformLearnerSandboxAction(liveSession, access, req.user)) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }
      const sharedCheck = await resolveValidatedSharedChildrenForAction(req, access);
      if (!sharedCheck.ok) {
        return res.status(sharedCheck.status).json({ code: sharedCheck.code, message: sharedCheck.message });
      }

      const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
        roundId: req.body?.roundId,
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
        classroomState: presentActionClassroomState(outcome.state, {
          req,
          liveSession,
          sharedChildIds: sharedCheck.sharedChildIds,
          sessionType,
          isHost: false,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to submit game answer' });
    }
  });
});

router.post('/sessions/:roomId/listener-bell', verifyLiveRoomAuth, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!canPerformLearnerSandboxAction(liveSession, access, req.user)) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }
      const sharedCheck = await resolveValidatedSharedChildrenForAction(req, access);
      if (!sharedCheck.ok) {
        return res.status(sharedCheck.status).json({ code: sharedCheck.code, message: sharedCheck.message });
      }

      const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
        classroomState: presentActionClassroomState(outcome.state, {
          req,
          liveSession,
          sharedChildIds: sharedCheck.sharedChildIds,
          sessionType,
          isHost: false,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to send active listener alert' });
    }
  });
});

router.post('/sessions/:roomId/whiteboard-action', verifyLiveRoomAuth, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!canPerformLearnerSandboxAction(liveSession, access, req.user)) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }
      const sharedCheck = await resolveValidatedSharedChildrenForAction(req, access);
      if (!sharedCheck.ok) {
        return res.status(sharedCheck.status).json({ code: sharedCheck.code, message: sharedCheck.message });
      }

      const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
        classroomState: presentActionClassroomState(outcome.state, {
          req,
          liveSession,
          sharedChildIds: sharedCheck.sharedChildIds,
          sessionType,
          isHost: false,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update whiteboard' });
    }
  });
});

router.post('/sessions/:roomId/student-pointer', verifyLiveRoomAuth, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!canPerformLearnerSandboxAction(liveSession, access, req.user)) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }
      const sharedCheck = await resolveValidatedSharedChildrenForAction(req, access);
      if (!sharedCheck.ok) {
        return res.status(sharedCheck.status).json({ code: sharedCheck.code, message: sharedCheck.message });
      }

      const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
        classroomState: presentActionClassroomState(outcome.state, {
          req,
          liveSession,
          sharedChildIds: sharedCheck.sharedChildIds,
          sessionType,
          isHost: false,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update student pointer' });
    }
  });
});

router.post('/sessions/:roomId/hand-raise', verifyLiveRoomAuth, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!canPerformLearnerSandboxAction(liveSession, access, req.user)) {
        return res.status(403).json({ message: 'You are not assigned as an active learner in this session' });
      }
      const sharedCheck = await resolveValidatedSharedChildrenForAction(req, access);
      if (!sharedCheck.ok) {
        return res.status(sharedCheck.status).json({ code: sharedCheck.code, message: sharedCheck.message });
      }

      const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
        classroomState: presentActionClassroomState(outcome.state, {
          req,
          liveSession,
          sharedChildIds: sharedCheck.sharedChildIds,
          sessionType,
          isHost: false,
        }),
      });
    } catch {
      return res.status(500).json({ message: 'Failed to update hand-raise queue' });
    }
  });
});

router.post('/sessions/:roomId/chat', verifyLiveRoomAuth, allowGuardianAsChild, requireRole('student', 'teacher', 'admin'), async (req, res) => {
  return withRoomStateLock(req.params.roomId, async () => {
    try {
      const { liveSession, access, notFound } = await resolveAuthorizedRoomForState(req.params.roomId, req.user, {
        trainingRoomId: req.trainingRoomId || '',
        inviteToken: extractRequestInvite(req),
      });
      if (notFound) return res.status(404).json({ message: 'Session not found' });
      if (!access?.allowed || access?.isObserver) {
        return res.status(403).json({ message: 'You are not authorized to send chat messages in this session' });
      }
      const sharedCheck = await resolveValidatedSharedChildrenForAction(req, access);
      if (!sharedCheck.ok) {
        return res.status(sharedCheck.status).json({ code: sharedCheck.code, message: sharedCheck.message });
      }

      const sessionType = liveSession.kind === 'teacher_training' ? 'group_circle' : (access.bookedSession?.type || '');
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
        classroomState: presentActionClassroomState(outcome.state, {
          req,
          liveSession,
          sharedChildIds: sharedCheck.sharedChildIds,
          sessionType,
          isHost: Boolean(access.isHost),
          observerPresent: isObserverPresentInRoom(liveSession.roomId),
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
module.exports.resolveSfuIdentityCapabilities = resolveSfuIdentityCapabilities;
module.exports.__enforceRoomMediaPolicyForTests = enforceRoomMediaPolicy;
module.exports.__resolveGuardianChildParticipantForTests = resolveGuardianChildParticipant;
module.exports.__allowGuardianAsChildForTests = allowGuardianAsChild;
