'use strict';

const crypto = require('crypto');

const { getSurahForPageBackend } = require('./quranSurahPages');
const {
  inferProfileKeyFromSessionType,
  getProfileSteps,
  isValidStepForProfile,
  nextStepId,
  prevStepId,
} = require('./classroomProfileService');

const ALLOWED_VEIL_MODES = new Set(['none', 'heads', 'alternating', 'full']);
const ALLOWED_MUSHAF_DISPLAY_MODES = new Set(['stream', 'manuscript']);
const ALLOWED_MODALS = new Set(['none', 'metronome', 'makharij', 'qaida', 'ritual']);
const ALLOWED_TEMPOS = new Set(['tahqeeq', 'tadweer', 'hadr']);
const ALLOWED_RITUALS = new Set(['none', 'opening', 'closing', 'sajdah']);
const ALLOWED_GAME_STATUSES = new Set(['idle', 'active', 'revealed']);
const ALLOWED_GAME_MODES = new Set([
  'ayah_puzzle',
  'missing_word',
  'intruder_word',
  'next_ayah',
  'tajweed_hunter',
  'mutashabihat',
]);
const ALLOWED_MISTAKE_TYPES = new Set(['memorization', 'tajweed', 'tashkeel']);
const ALLOWED_WB_MODES = new Set(['ayah', 'tracing', 'miniboards']);
const ALLOWED_WB_PERMISSIONS = new Set(['teacher_only', 'delegated', 'all_miniboards']);
const ALLOWED_PEN_COLORS = new Set(['madd', 'ghunnah', 'qalqalah', 'silent', 'emerald', 'laser']);
const ALLOWED_BOARD_BADGES = new Set(['', 'star', 'retry']);
const ALLOWED_STAGE_TABS = new Set(['mushaf', 'whiteboard', 'games', 'circle', 'video']);
const ALLOWED_MIC_POLICIES = new Set(['open', 'reciter_only', 'locked']);
const ALLOWED_CAMERA_POLICIES = new Set(['open', 'reciter_only', 'locked']);
const ALLOWED_CHAT_MODES = new Set(['teacher_only', 'everyone', 'locked']);
const ALLOWED_CHAT_SCOPES = new Set(['everyone', 'teacher_only']);
const ALLOWED_SENDER_ROLES = new Set(['teacher', 'student', 'admin']);

function stripStudentPrefix(rawId) {
  const clean = cleanStr(rawId, 64, '');
  return clean.startsWith('student:') ? clean.slice('student:'.length) : clean;
}

function cleanStudentIdList(rawList, maxItems = 40) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const sid = stripStudentPrefix(item);
    if (!sid || sid.startsWith('$') || sid.includes('.') || seen.has(sid)) continue;
    seen.add(sid);
    out.push(sid);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeSafetyText(text = '') {
  return String(text || '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF\u0640\u00AD\u061C\u180E\u034F]/g, '')
    .replace(/[。．｡]/g, '.')
    .replace(/[＠﹫]/g, '@')
    .replace(/[／⁄∕]/g, '/')
    .replace(/[：﹕]/g, ':')
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
}

function inspectClassroomChatText(rawText = '') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return { ok: false, reason: 'empty', message: 'نص الرسالة مطلوب' };
  const norm = normalizeSafetyText(trimmed);
  const lower = norm.toLowerCase();

  if (
    /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i.test(lower) ||
    /[a-z0-9._%+-]+\s*(?:@|\[at\]|\(at\)|\sat\s|آت)\s*[a-z0-9.-]+\s*(?:\.|\sdot\s|دوت)\s*[a-z]{2,}/i.test(lower)
  ) {
    return {
      ok: false,
      reason: 'email',
      message: 'حفاظاً على الخصوصية، يُمنع مشاركة البريد الإلكتروني داخل الغرفة',
    };
  }

  const blockedDomains = [
    'wa.me', 'api.whatsapp.com', 'chat.whatsapp.com', 't.me', 'telegram.me',
    'bit.ly', 'tinyurl.com', 'zoom.us', 'meet.google.com', 'teams.microsoft.com',
    'facebook.com', 'instagram.com', 'tiktok.com', 'discord.gg',
  ];
  const ipv4Pattern = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/;
  if (
    /https?:\/\/|ftp:\/\/|www\.[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(lower) ||
    ipv4Pattern.test(lower) ||
    blockedDomains.some((d) => lower.includes(d)) ||
    /\b[a-z0-9\-_]{2,}\.(com|org|net|edu|gov|io|me|app|ai|co|live|eg|sa|ae|kw|qa|jo|tr|pk|id|my|uk|us|de|fr)\b/i.test(lower)
  ) {
    return {
      ok: false,
      reason: 'url',
      message: 'حفاظاً على سلامة الحلقة، يُمنع مشاركة الروابط الخارجية داخل الغرفة',
    };
  }

  const stripped = norm.replace(/[\s\-._/()+,]/g, '');
  const compact = norm.replace(/[^\p{L}\p{N}]+/gu, '');
  if (
    /\d{7,}/.test(stripped) ||
    /\d{9,}/.test(compact) ||
    /(?:\+|00)\s*(?:\d[\s\-._/]*){7,15}(?=[^\d]|$)/.test(norm)
  ) {
    return {
      ok: false,
      reason: 'phone',
      message: 'حفاظاً على خصوصية الطلاب والمعلمين، يُمنع مشاركة أرقام الهواتف داخل الغرفة',
    };
  }

  return { ok: true, cleanText: trimmed.slice(0, 600) };
}

function clampInt(val, min, max, fallback) {
  const parsed = Number.parseInt(val, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function cleanStr(val, maxLen = 120, fallback = '') {
  if (val === undefined || val === null) return fallback;
  return String(val).trim().slice(0, maxLen);
}

function isSafeMapKey(key) {
  return (
    Boolean(key) &&
    key !== '__proto__' &&
    key !== 'prototype' &&
    key !== 'constructor' &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, key)
  );
}

function targetBoardError() {
  const targetError = new Error('لوح الطالب المطلوب غير موجود في هذه الجلسة.');
  targetError.code = 'INVALID_WHITEBOARD_TARGET';
  targetError.status = 409;
  return targetError;
}

function normalizeAnswerText(val) {
  if (Array.isArray(val)) {
    return val.map((w) => cleanStr(w, 80)).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }
  return cleanStr(val, 400).replace(/\s+/g, ' ').trim();
}

function sanitizeSvgPath(d) {
  return String(d || '').replace(/[^ML0-9 .\-]/g, '').trim().slice(0, 650);
}

function normalizeStrokes(rawList, maxItems = 60, now = Date.now()) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const s of rawList) {
    if (!s || typeof s !== 'object') continue;
    const d = sanitizeSvgPath(s.d);
    if (!d) continue;
    const expiresAt = Number(s.expiresAt) || 0;
    if (expiresAt > 0 && expiresAt < now) continue;
    out.push({
      id: cleanStr(s.id, 48, `st_${crypto.randomBytes(4).toString('hex')}`),
      colorKey: ALLOWED_PEN_COLORS.has(s.colorKey) ? s.colorKey : 'emerald',
      width: clampInt(s.width, 2, 14, 4),
      d,
      expiresAt,
      authorId: cleanStr(s.authorId, 64, ''),
    });
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeStamps(rawList, maxItems = 30) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const st of rawList) {
    if (!st || typeof st !== 'object') continue;
    const glyph = cleanStr(st.glyph, 16, '');
    if (!glyph) continue;
    out.push({
      id: cleanStr(st.id, 48, `sp_${crypto.randomBytes(4).toString('hex')}`),
      glyph,
      x: clampInt(st.x, 20, 980, 500),
      y: clampInt(st.y, 20, 580, 300),
      colorKey: ALLOWED_PEN_COLORS.has(st.colorKey) ? st.colorKey : 'madd',
      authorId: cleanStr(st.authorId, 64, ''),
    });
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeClassroomState(raw = {}, options = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const m = src.mushaf && typeof src.mushaf === 'object' ? src.mushaf : {};
  const t = src.tajweedLab && typeof src.tajweedLab === 'object' ? src.tajweedLab : {};
  const g = src.activeGame && typeof src.activeGame === 'object' ? src.activeGame : {};
  const e = src.engagement && typeof src.engagement === 'object' ? src.engagement : {};
  const wb = src.whiteboard && typeof src.whiteboard === 'object' ? src.whiteboard : {};
  const cq = src.circleQueue && typeof src.circleQueue === 'object' ? src.circleQueue : {};
  const ch = src.chat && typeof src.chat === 'object' ? src.chat : {};
  const ctrl = src.controls && typeof src.controls === 'object' ? src.controls : {};
  const mod = src.moderation && typeof src.moderation === 'object' ? src.moderation : {};
  const wf = src.workflow && typeof src.workflow === 'object' ? src.workflow : {};
  const sessionType = cleanStr(options?.sessionType, 32, '');
  const resolvedProfileKey = inferProfileKeyFromSessionType(
    sessionType,
    options?.profileKey || wf.profileKey
  );
  const profileSteps = getProfileSteps(resolvedProfileKey);
  const rawActiveStep = cleanStr(wf.activeStepId, 48, '');
  const resolvedActiveStepId = profileSteps.includes(rawActiveStep)
    ? rawActiveStep
    : (isValidStepForProfile(resolvedProfileKey, rawActiveStep) && !options?.profileKey
        ? rawActiveStep
        : profileSteps[0]);
  const completedStepIds = Array.isArray(wf.completedStepIds)
    ? [...new Set(wf.completedStepIds.map((s) => cleanStr(s, 48, '')).filter((s) => s && isValidStepForProfile(resolvedProfileKey, s)))].slice(0, 20)
    : [];
  const isGroupDefault = sessionType === 'group_circle' && resolvedProfileKey !== 'family_mini';
  const now = Date.now();

  const rawBoards = wb.studentBoards && typeof wb.studentBoards === 'object' ? wb.studentBoards : {};
  const studentBoards = {};
  for (const [sid, bVal] of Object.entries(rawBoards).slice(0, 15)) {
    const cleanSid = cleanStr(sid, 64, '');
    if (!isSafeMapKey(cleanSid) || cleanSid.startsWith('$') || cleanSid.includes('.') || !bVal || typeof bVal !== 'object') continue;
    studentBoards[cleanSid] = {
      studentId: cleanSid,
      studentName: cleanStr(bVal.studentName, 80, 'طالب'),
      strokes: normalizeStrokes(bVal.strokes, 25, now),
      stamps: normalizeStamps(bVal.stamps, 15),
      badge: ALLOWED_BOARD_BADGES.has(bVal.badge) ? bVal.badge : '',
      updatedAt: Number(bVal.updatedAt) || now,
    };
  }

  const page = clampInt(m.page, 1, 604, 1);
  const visitedRaw = Array.isArray(e.visitedPages) ? e.visitedPages : [page];
  const visitedSet = new Set();
  for (const p of visitedRaw) {
    const validP = clampInt(p, 1, 604, null);
    if (validP) visitedSet.add(validP);
    if (visitedSet.size >= 50) break;
  }
  if (!visitedSet.has(page) && visitedSet.size < 50) {
    visitedSet.add(page);
  }

  const rawStars = e.studentStars && typeof e.studentStars === 'object' ? e.studentStars : {};
  const studentStars = {};
  for (const [k, v] of Object.entries(rawStars).slice(0, 40)) {
    const cleanKey = cleanStr(k, 80);
    if (isSafeMapKey(cleanKey) && !cleanKey.startsWith('$') && !cleanKey.includes('.')) {
      studentStars[cleanKey] = clampInt(v, 0, 9999, 0);
    }
  }

  return {
    mushaf: {
      page,
      surahNumber: clampInt(m.surahNumber, 1, 114, 1),
      ayahKey: cleanStr(m.ayahKey, 32, ''),
      wordIndex: clampInt(m.wordIndex, -1, 250, -1),
      wordText: cleanStr(m.wordText, 100, ''),
      spotlightWord: cleanStr(m.spotlightWord, 100, ''),
      displayMode: ALLOWED_MUSHAF_DISPLAY_MODES.has(m.displayMode) ? m.displayMode : 'stream',
      hifzVeilMode: ALLOWED_VEIL_MODES.has(m.hifzVeilMode) ? m.hifzVeilMode : 'none',
      peekWordKey: cleanStr(m.peekWordKey, 48, ''),
      peekExpiresAt: Number.isFinite(Number(m.peekExpiresAt)) ? Number(m.peekExpiresAt) : 0,
      allowIndependent: Boolean(m.allowIndependent),
      studentPointer: m.studentPointer && typeof m.studentPointer === 'object' && m.studentPointer.studentId
        ? {
            studentId: cleanStr(m.studentPointer.studentId, 64, ''),
            studentName: cleanStr(m.studentPointer.studentName, 80, 'طالب'),
            page: clampInt(m.studentPointer.page, 1, 604, page),
            ayahKey: cleanStr(m.studentPointer.ayahKey, 32, ''),
            wordIndex: clampInt(m.studentPointer.wordIndex, -1, 250, -1),
            wordText: cleanStr(m.studentPointer.wordText, 100, ''),
            timestamp: Number(m.studentPointer.timestamp) || now,
          }
        : null,
      qariAudio: m.qariAudio && typeof m.qariAudio === 'object'
        ? {
            reciter: cleanStr(m.qariAudio.reciter, 60, 'Husary_Muallim_128kbps'),
            surah: clampInt(m.qariAudio.surah, 1, 114, 1),
            ayah: clampInt(m.qariAudio.ayah, 1, 286, 1),
            repeat: clampInt(m.qariAudio.repeat, 1, 5, 1),
            pauseAfterEach: Boolean(m.qariAudio.pauseAfterEach),
            playing: Boolean(m.qariAudio.playing),
            nonce: clampInt(m.qariAudio.nonce, 0, 1e9, 0),
          }
        : { reciter: 'Husary_Muallim_128kbps', surah: 1, ayah: 1, repeat: 1, pauseAfterEach: false, playing: false, nonce: 0 },
      pinnedMistakes: Array.isArray(m.pinnedMistakes)
        ? m.pinnedMistakes.slice(0, 40).map((item) => ({
            id: cleanStr(item?.id, 48, crypto.randomBytes(6).toString('hex')),
            surahNumber: clampInt(item?.surahNumber, 1, 114, 1),
            surahName: cleanStr(item?.surahName, 80, ''),
            ayahNumber: clampInt(item?.ayahNumber, 1, 286, 1),
            wordText: cleanStr(item?.wordText, 100, ''),
            type: ALLOWED_MISTAKE_TYPES.has(item?.type) ? item.type : 'tajweed',
            note: cleanStr(item?.note, 140, ''),
            studentId: cleanStr(item?.studentId, 64, ''),
            studentName: cleanStr(item?.studentName, 80, ''),
            annotationId: cleanStr(item?.annotationId, 64, ''),
            timestamp: Number(item?.timestamp) || Date.now(),
          }))
        : [],
    },
    tajweedLab: {
      activeModal: ALLOWED_MODALS.has(t.activeModal) ? t.activeModal : 'none',
      metronome: {
        counts: [2, 4, 5, 6].includes(Number(t.metronome?.counts)) ? Number(t.metronome.counts) : 4,
        tempo: ALLOWED_TEMPOS.has(t.metronome?.tempo) ? t.metronome.tempo : 'tadweer',
        active: Boolean(t.metronome?.active),
        nonce: clampInt(t.metronome?.nonce, 0, 1e9, 0),
      },
      selectedLetter: cleanStr(t.selectedLetter, 8, 'ق'),
      qaidaLetter: cleanStr(t.qaidaLetter, 8, 'ب'),
      qaidaHaraka: cleanStr(t.qaidaHaraka, 20, 'fatha'),
      ritualType: ALLOWED_RITUALS.has(t.ritualType) ? t.ritualType : 'none',
    },
    activeGame: {
      roundId: cleanStr(g.roundId, 64, ''),
      status: ALLOWED_GAME_STATUSES.has(g.status) ? g.status : 'idle',
      mode: ALLOWED_GAME_MODES.has(g.mode) ? g.mode : 'missing_word',
      prompt: cleanStr(g.prompt, 500, ''),
      surahName: cleanStr(g.surahName, 80, ''),
      ayahNumber: clampInt(g.ayahNumber, 0, 286, 0),
      words: Array.isArray(g.words)
        ? g.words.slice(0, 30).map((w) => cleanStr(w, 80)).filter(Boolean)
        : [],
      options: Array.isArray(g.options)
        ? g.options.slice(0, 8).map((o) => cleanStr(o, 200)).filter(Boolean)
        : [],
      correctAnswer: normalizeAnswerText(g.correctAnswer),
      explanation: cleanStr(g.explanation, 400, ''),
      durationSec: clampInt(g.durationSec, 10, 120, 25),
      startedAt: Number(g.startedAt) || 0,
      submissions: Array.isArray(g.submissions)
        ? g.submissions.slice(0, 25).map((sub) => ({
            studentId: cleanStr(sub?.studentId, 64, ''),
            studentName: cleanStr(sub?.studentName, 80, 'طالب'),
            answer: normalizeAnswerText(sub?.answer),
            isCorrect: Boolean(sub?.isCorrect),
            starsAwarded: clampInt(sub?.starsAwarded, 0, 5, sub?.isCorrect ? 2 : 0),
            timeMs: clampInt(sub?.timeMs, 0, 120000, 0),
            submittedAt: Number(sub?.submittedAt) || Date.now(),
          }))
        : [],
    },
    engagement: {
      totalStars: clampInt(e.totalStars, 0, 99999, 0),
      studentStars,
      lastReaction: e.lastReaction && typeof e.lastReaction === 'object' && e.lastReaction.id
        ? {
            id: cleanStr(e.lastReaction.id, 48, ''),
            badgeKey: cleanStr(e.lastReaction.badgeKey, 40, 'mashallah'),
            label: cleanStr(e.lastReaction.label, 120, 'ما شاء الله تبارك الله'),
            emoji: cleanStr(e.lastReaction.emoji, 16, '🌟'),
            targetName: cleanStr(e.lastReaction.targetName, 80, ''),
            timestamp: Number(e.lastReaction.timestamp) || Date.now(),
          }
        : null,
      activeListenerAlerts: Array.isArray(e.activeListenerAlerts)
        ? e.activeListenerAlerts.slice(0, 20).map((al) => ({
            id: cleanStr(al?.id, 48, ''),
            studentId: cleanStr(al?.studentId, 64, ''),
            studentName: cleanStr(al?.studentName, 80, 'طالب'),
            page: clampInt(al?.page, 1, 604, 1),
            ayahKey: cleanStr(al?.ayahKey, 32, ''),
            timestamp: Number(al?.timestamp) || Date.now(),
          }))
        : [],
      visitedPages: Array.from(visitedSet),
      resolvedMistakesCount: clampInt(e.resolvedMistakesCount, 0, 9999, 0),
    },
    whiteboard: {
      mode: ALLOWED_WB_MODES.has(wb.mode) ? wb.mode : 'ayah',
      permission: ALLOWED_WB_PERMISSIONS.has(wb.permission) ? wb.permission : 'teacher_only',
      boardsFrozen: Boolean(wb.boardsFrozen),
      delegatedStudentId: cleanStr(wb.delegatedStudentId, 64, ''),
      delegatedStudentName: cleanStr(wb.delegatedStudentName, 80, ''),
      featuredStudentId: cleanStr(wb.featuredStudentId, 64, ''),
      ayahText: cleanStr(wb.ayahText, 400, ''),
      compareText: cleanStr(wb.compareText, 400, ''),
      stripTashkeel: Boolean(wb.stripTashkeel),
      syllableMode: Boolean(wb.syllableMode),
      tracingLetter: cleanStr(wb.tracingLetter, 8, 'ب'),
      strokes: normalizeStrokes(wb.strokes, 60, now),
      stamps: normalizeStamps(wb.stamps, 30),
      studentBoards,
      teleportNonce: clampInt(wb.teleportNonce, 0, 1e9, 0),
    },
    circleQueue: (() => {
      const activeReciterId = stripStudentPrefix(cq.activeReciterId);
      const rawQueue = Array.isArray(cq.queue) ? cq.queue : [];
      const seenQueue = new Set();
      const normalizedQueue = [];
      for (const item of rawQueue) {
        const sid = stripStudentPrefix(item?.studentId);
        if (!sid || sid.startsWith('$') || sid.includes('.') || seenQueue.has(sid) || sid === activeReciterId) continue;
        seenQueue.add(sid);
        normalizedQueue.push({
          studentId: sid,
          studentName: cleanStr(item?.studentName, 80, 'طالب'),
          raisedAt: Number(item?.raisedAt) || now,
        });
        if (normalizedQueue.length >= 25) break;
      }
      const rawCompleted = Array.isArray(cq.completedStudentIds) ? cq.completedStudentIds : [];
      const completedSet = new Set();
      for (const cid of rawCompleted) {
        const cleanCid = stripStudentPrefix(cid);
        if (cleanCid && !cleanCid.startsWith('$') && !cleanCid.includes('.')) completedSet.add(cleanCid);
        if (completedSet.size >= 40) break;
      }
      const rawSpent = cq.timeSpentByStudent && typeof cq.timeSpentByStudent === 'object' ? cq.timeSpentByStudent : {};
      const timeSpentByStudent = {};
      for (const [k, v] of Object.entries(rawSpent).slice(0, 40)) {
        const cleanK = stripStudentPrefix(k);
        if (cleanK && !cleanK.startsWith('$') && !cleanK.includes('.')) {
          timeSpentByStudent[cleanK] = clampInt(v, 0, 7200, 0);
        }
      }
      return {
        activeReciterId,
        activeReciterName: activeReciterId ? cleanStr(cq.activeReciterName, 80, 'طالب') : '',
        turnStartedAt: activeReciterId ? (Number(cq.turnStartedAt) || 0) : 0,
        turnDurationSec: clampInt(cq.turnDurationSec, 30, 1800, 240),
        timerPaused: Boolean(cq.timerPaused),
        pausedRemainingSec: clampInt(cq.pausedRemainingSec, 0, 1800, 0),
        queue: normalizedQueue,
        completedStudentIds: Array.from(completedSet),
        timeSpentByStudent,
      };
    })(),
    chat: {
      pinnedNotice: cleanStr(ch.pinnedNotice, 300, ''),
      messages: Array.isArray(ch.messages)
        ? ch.messages.slice(-50).map((msg) => ({
            id: cleanStr(msg?.id, 48, `msg_${crypto.randomBytes(5).toString('hex')}`),
            senderId: cleanStr(msg?.senderId, 64, ''),
            senderName: cleanStr(msg?.senderName, 80, 'مشارك'),
            senderRole: ALLOWED_SENDER_ROLES.has(msg?.senderRole) ? msg.senderRole : 'student',
            recipientScope: ALLOWED_CHAT_SCOPES.has(msg?.recipientScope) ? msg.recipientScope : 'everyone',
            replyToStudentId: stripStudentPrefix(msg?.replyToStudentId),
            text: cleanStr(msg?.text, 600, ''),
            createdAt: Number(msg?.createdAt) || now,
          })).filter((mItem) => Boolean(mItem.text))
        : [],
    },
    controls: (() => {
      const resolvedMicPolicy = ALLOWED_MIC_POLICIES.has(ctrl.micPolicy)
        ? ctrl.micPolicy
        : (isGroupDefault ? 'reciter_only' : 'open');
      const resolvedCameraPolicy = ALLOWED_CAMERA_POLICIES.has(ctrl.cameraPolicy)
        ? ctrl.cameraPolicy
        : (isGroupDefault ? 'reciter_only' : 'open');
      const activeReciterFromCtrl = stripStudentPrefix(ctrl.activeReciterUserId || cq.activeReciterId);
      return {
        activeStageTab: ALLOWED_STAGE_TABS.has(ctrl.activeStageTab) ? ctrl.activeStageTab : 'mushaf',
        followTeacherTab: ctrl.followTeacherTab !== undefined ? Boolean(ctrl.followTeacherTab) : true,
        micPolicy: resolvedMicPolicy,
        activeReciterUserId: activeReciterFromCtrl,
        cameraPolicy: resolvedCameraPolicy,
        chatMode: ALLOWED_CHAT_MODES.has(ctrl.chatMode) ? ctrl.chatMode : 'teacher_only',
        allowHandRaise: ctrl.allowHandRaise !== undefined ? Boolean(ctrl.allowHandRaise) : true,
        studentPointerAllowed: Boolean(ctrl.studentPointerAllowed),
        startedAtMs: Math.max(0, Number(ctrl.startedAtMs) || 0),
        sessionEnded: Boolean(ctrl.sessionEnded),
        endedAtMs: Number(ctrl.endedAtMs) || 0,
        practiceHostId: stripStudentPrefix(ctrl.practiceHostId),
        practiceHostName: cleanStr(ctrl.practiceHostName, 80, ''),
      };
    })(),
    moderation: {
      roomLocked: Boolean(mod.roomLocked),
      admittedStudentIds: cleanStudentIdList(mod.admittedStudentIds, 40),
      mutedStudentIds: cleanStudentIdList(mod.mutedStudentIds, 40),
      removedStudentIds: cleanStudentIdList(mod.removedStudentIds, 40),
    },
    workflow: {
      profileKey: resolvedProfileKey,
      activeStepId: resolvedActiveStepId,
      completedStepIds,
      stepStartedAtMs: Number(wf.stepStartedAtMs) || 0,
    },
    updatedAtMs: Number(src.updatedAtMs) || 0,
  };
}

function buildInitialClassroomState(options = {}) {
  const base = {};
  const initPage = clampInt(options?.initialPage, 1, 604, 0);
  const explicitSurah = clampInt(options?.initialSurahNumber, 1, 114, 0);
  const initSurah =
    explicitSurah > 0
      ? explicitSurah
      : initPage > 0
        ? getSurahForPageBackend(initPage).id
        : 0;
  if (initPage > 0 || initSurah > 0) {
    base.mushaf = {
      ...(initPage > 0 ? { page: initPage } : {}),
      ...(initSurah > 0 ? { surahNumber: initSurah } : {}),
    };
  }
  if (options?.profileKey) {
    base.workflow = { profileKey: options.profileKey };
  }
  return normalizeClassroomState(base, options);
}

function nextUpdatedAtMs(state, now = Date.now()) {
  const previous = Number(state?.updatedAtMs);
  const serverTime = Number(now);
  return Math.max(
    Number.isFinite(serverTime) ? serverTime : 0,
    Number.isFinite(previous) ? previous + 1 : 1,
    1
  );
}

function ensureClassroomStarted(existingRaw = {}, options = {}, startedAtMs = Date.now()) {
  const next = normalizeClassroomState(existingRaw, options);
  if (next.controls.startedAtMs > 0) {
    return { state: next, changed: false };
  }
  const stamp = Math.max(1, Number(startedAtMs) || Date.now());
  next.controls.startedAtMs = stamp;
  next.updatedAtMs = nextUpdatedAtMs(next, stamp);
  return { state: next, changed: true };
}

function applyHostStatePatch(existingRaw = {}, patch = {}, options = {}) {
  const next = normalizeClassroomState(existingRaw, options);
  if (!patch || typeof patch !== 'object') return next;
  const now = Date.now();

  if (patch.mushaf && typeof patch.mushaf === 'object') {
    const pm = patch.mushaf;
    if (pm.page !== undefined) {
      next.mushaf.page = clampInt(pm.page, 1, 604, next.mushaf.page);
      next.mushaf.studentPointer = null;
      if (!next.engagement.visitedPages.includes(next.mushaf.page) && next.engagement.visitedPages.length < 50) {
        next.engagement.visitedPages.push(next.mushaf.page);
      }
    }
    if (pm.surahNumber !== undefined) next.mushaf.surahNumber = clampInt(pm.surahNumber, 1, 114, next.mushaf.surahNumber);
    if (pm.ayahKey !== undefined) next.mushaf.ayahKey = cleanStr(pm.ayahKey, 32, '');
    if (pm.wordIndex !== undefined) next.mushaf.wordIndex = clampInt(pm.wordIndex, -1, 250, -1);
    if (pm.wordText !== undefined) next.mushaf.wordText = cleanStr(pm.wordText, 100, '');
    if (pm.spotlightWord !== undefined) next.mushaf.spotlightWord = cleanStr(pm.spotlightWord, 100, '');
    if (pm.displayMode !== undefined && ALLOWED_MUSHAF_DISPLAY_MODES.has(pm.displayMode)) {
      next.mushaf.displayMode = pm.displayMode;
    }
    if (pm.hifzVeilMode !== undefined && ALLOWED_VEIL_MODES.has(pm.hifzVeilMode)) {
      next.mushaf.hifzVeilMode = pm.hifzVeilMode;
    }
    if (pm.peekWordKey !== undefined) {
      const cleanPeek = cleanStr(pm.peekWordKey, 48, '');
      next.mushaf.peekWordKey = cleanPeek;
      next.mushaf.peekExpiresAt = cleanPeek ? now + clampInt(pm.peekDurationMs, 1500, 8000, 3500) : 0;
    }
    if (pm.allowIndependent !== undefined) {
      next.mushaf.allowIndependent = Boolean(pm.allowIndependent);
    }
    if (pm.qariAudio && typeof pm.qariAudio === 'object') {
      next.mushaf.qariAudio = {
        reciter: cleanStr(pm.qariAudio.reciter, 60, next.mushaf.qariAudio.reciter),
        surah: clampInt(pm.qariAudio.surah, 1, 114, next.mushaf.surahNumber),
        ayah: clampInt(pm.qariAudio.ayah, 1, 286, 1),
        repeat: clampInt(pm.qariAudio.repeat, 1, 5, 1),
        pauseAfterEach: Boolean(pm.qariAudio.pauseAfterEach),
        playing: Boolean(pm.qariAudio.playing),
        nonce: (next.mushaf.qariAudio.nonce || 0) + 1,
      };
    }
  }

  if (patch.pinnedMistake && typeof patch.pinnedMistake === 'object') {
    const item = patch.pinnedMistake;
    if (ALLOWED_MISTAKE_TYPES.has(item.type)) {
      const nextSurah = clampInt(item.surahNumber, 1, 114, next.mushaf.surahNumber);
      const nextAyah = clampInt(item.ayahNumber, 1, 286, 1);
      const nextWord = cleanStr(item.wordText, 100, '');
      const nextStudentId = cleanStr(item.studentId, 64, '');
      const filteredExisting = next.mushaf.pinnedMistakes.filter(
        (m) =>
          !(
            m.surahNumber === nextSurah &&
            m.ayahNumber === nextAyah &&
            m.wordText === nextWord &&
            m.type === item.type &&
            m.studentId === nextStudentId
          )
      );
      next.mushaf.pinnedMistakes = [
        {
          id: cleanStr(item.id, 48, crypto.randomBytes(6).toString('hex')),
          surahNumber: nextSurah,
          surahName: cleanStr(item.surahName, 80, ''),
          ayahNumber: nextAyah,
          wordText: nextWord,
          type: item.type,
          note: cleanStr(item.note, 140, ''),
          studentId: nextStudentId,
          studentName: cleanStr(item.studentName, 80, ''),
          annotationId: cleanStr(item.annotationId, 64, ''),
          timestamp: now,
        },
        ...filteredExisting,
      ].slice(0, 40);
    }
  }

  if (patch.removeMistakeId) {
    const targetId = cleanStr(patch.removeMistakeId, 64, '');
    const beforeCount = next.mushaf.pinnedMistakes.length;
    next.mushaf.pinnedMistakes = next.mushaf.pinnedMistakes.filter(
      (m) => m.id !== targetId && m.annotationId !== targetId
    );
    if (next.mushaf.pinnedMistakes.length < beforeCount || patch.resolvedAnnotation) {
      next.engagement.resolvedMistakesCount = clampInt(
        (next.engagement.resolvedMistakesCount || 0) + 1,
        0,
        9999,
        0
      );
    }
  } else if (patch.resolvedAnnotation) {
    next.engagement.resolvedMistakesCount = clampInt(
      (next.engagement.resolvedMistakesCount || 0) + 1,
      0,
      9999,
      0
    );
  }

  if (patch.tajweedLab && typeof patch.tajweedLab === 'object') {
    const pt = patch.tajweedLab;
    if (pt.activeModal !== undefined && ALLOWED_MODALS.has(pt.activeModal)) {
      next.tajweedLab.activeModal = pt.activeModal;
    }
    if (pt.metronome && typeof pt.metronome === 'object') {
      next.tajweedLab.metronome = {
        counts: [2, 4, 5, 6].includes(Number(pt.metronome.counts))
          ? Number(pt.metronome.counts)
          : next.tajweedLab.metronome.counts,
        tempo: ALLOWED_TEMPOS.has(pt.metronome.tempo)
          ? pt.metronome.tempo
          : next.tajweedLab.metronome.tempo,
        active: pt.metronome.active !== undefined ? Boolean(pt.metronome.active) : next.tajweedLab.metronome.active,
        nonce: (next.tajweedLab.metronome.nonce || 0) + 1,
      };
    }
    if (pt.selectedLetter !== undefined) next.tajweedLab.selectedLetter = cleanStr(pt.selectedLetter, 8, 'ق');
    if (pt.qaidaLetter !== undefined) next.tajweedLab.qaidaLetter = cleanStr(pt.qaidaLetter, 8, 'ب');
    if (pt.qaidaHaraka !== undefined) next.tajweedLab.qaidaHaraka = cleanStr(pt.qaidaHaraka, 20, 'fatha');
    if (pt.ritualType !== undefined && ALLOWED_RITUALS.has(pt.ritualType)) {
      next.tajweedLab.ritualType = pt.ritualType;
    }
  }

  if (patch.activeGame && typeof patch.activeGame === 'object') {
    const pg = patch.activeGame;
    if (pg.status === 'idle') {
      next.activeGame.status = 'idle';
      next.activeGame.roundId = '';
      next.activeGame.submissions = [];
    } else if (pg.status === 'revealed') {
      if (next.activeGame.roundId) {
        next.activeGame.status = 'revealed';
      }
    } else if (pg.status === 'active' || pg.roundId) {
      const roundId = cleanStr(pg.roundId, 64, '') || `round_${crypto.randomBytes(6).toString('hex')}`;
      const isNewRound = roundId !== next.activeGame.roundId;
      next.activeGame = {
        roundId,
        status: 'active',
        mode: ALLOWED_GAME_MODES.has(pg.mode) ? pg.mode : 'missing_word',
        prompt: cleanStr(pg.prompt, 500, ''),
        surahName: cleanStr(pg.surahName, 80, ''),
        ayahNumber: clampInt(pg.ayahNumber, 0, 286, 0),
        words: Array.isArray(pg.words)
          ? pg.words.slice(0, 30).map((w) => cleanStr(w, 80)).filter(Boolean)
          : [],
        options: Array.isArray(pg.options)
          ? pg.options.slice(0, 8).map((o) => cleanStr(o, 200)).filter(Boolean)
          : [],
        correctAnswer: normalizeAnswerText(pg.correctAnswer),
        explanation: cleanStr(pg.explanation, 400, ''),
        durationSec: clampInt(pg.durationSec, 10, 120, 25),
        startedAt: isNewRound ? now : (next.activeGame.startedAt || now),
        submissions: isNewRound ? [] : next.activeGame.submissions,
      };
    }
  }

  if (patch.reaction && typeof patch.reaction === 'object') {
    const r = patch.reaction;
    const starsDelta = clampInt(r.starsDelta, 1, 5, 1);
    next.engagement.totalStars = clampInt(next.engagement.totalStars + starsDelta, 0, 99999, 0);
    const targetStudentId = cleanStr(r.targetStudentId, 64, '');
    if (targetStudentId && !targetStudentId.startsWith('$') && !targetStudentId.includes('.')) {
      next.engagement.studentStars[targetStudentId] = clampInt(
        (next.engagement.studentStars[targetStudentId] || 0) + starsDelta,
        0,
        9999,
        0
      );
    }
    next.engagement.lastReaction = {
      id: `rx_${crypto.randomBytes(6).toString('hex')}`,
      badgeKey: cleanStr(r.badgeKey, 40, 'mashallah'),
      label: cleanStr(r.label, 120, 'ما شاء الله تبارك الله'),
      emoji: cleanStr(r.emoji, 16, '🌟'),
      targetName: cleanStr(r.targetName, 80, ''),
      timestamp: now,
    };
  }

  if (patch.rewardListenerAlertId) {
    const alertId = cleanStr(patch.rewardListenerAlertId, 48, '');
    const target = next.engagement.activeListenerAlerts.find((a) => a.id === alertId);
    if (target) {
      next.engagement.totalStars = clampInt(next.engagement.totalStars + 1, 0, 99999, 0);
      if (target.studentId && !target.studentId.startsWith('$') && !target.studentId.includes('.')) {
        next.engagement.studentStars[target.studentId] = clampInt(
          (next.engagement.studentStars[target.studentId] || 0) + 1,
          0,
          9999,
          0
        );
      }
      next.engagement.lastReaction = {
        id: `rx_${crypto.randomBytes(6).toString('hex')}`,
        badgeKey: 'active_listener',
        label: `نجمة المستمع اليقظ — ${target.studentName}`,
        emoji: '🔔',
        targetName: target.studentName,
        timestamp: now,
      };
      next.engagement.activeListenerAlerts = next.engagement.activeListenerAlerts.filter((a) => a.id !== alertId);
    }
  }

  if (patch.clearListenerAlerts) {
    next.engagement.activeListenerAlerts = [];
  }

  if (patch.whiteboard && typeof patch.whiteboard === 'object') {
    const pw = patch.whiteboard;
    if (pw.mode !== undefined && ALLOWED_WB_MODES.has(pw.mode)) next.whiteboard.mode = pw.mode;
    if (pw.permission !== undefined && ALLOWED_WB_PERMISSIONS.has(pw.permission)) {
      next.whiteboard.permission = pw.permission;
    }
    if (pw.boardsFrozen !== undefined) {
      next.whiteboard.boardsFrozen = Boolean(pw.boardsFrozen);
    }
    if (pw.delegatedStudentId !== undefined) {
      next.whiteboard.delegatedStudentId = cleanStr(pw.delegatedStudentId, 64, '');
    }
    if (pw.delegatedStudentName !== undefined) {
      next.whiteboard.delegatedStudentName = cleanStr(pw.delegatedStudentName, 80, '');
    }
    if (pw.featuredStudentId !== undefined) {
      next.whiteboard.featuredStudentId = cleanStr(pw.featuredStudentId, 64, '');
    }
    if (pw.ayahText !== undefined) {
      next.whiteboard.ayahText = cleanStr(pw.ayahText, 400, '');
      if (pw.teleport) {
        next.whiteboard.teleportNonce = (next.whiteboard.teleportNonce || 0) + 1;
      }
    }
    if (pw.compareText !== undefined) next.whiteboard.compareText = cleanStr(pw.compareText, 400, '');
    if (pw.stripTashkeel !== undefined) next.whiteboard.stripTashkeel = Boolean(pw.stripTashkeel);
    if (pw.syllableMode !== undefined) next.whiteboard.syllableMode = Boolean(pw.syllableMode);
    if (pw.tracingLetter !== undefined) next.whiteboard.tracingLetter = cleanStr(pw.tracingLetter, 8, 'ب');

    const rawTargetBoardId =
      pw.targetStudentBoardId === undefined || pw.targetStudentBoardId === null
        ? ''
        : String(pw.targetStudentBoardId).trim();
    const targetBoardSid = stripStudentPrefix(rawTargetBoardId);
    const validTargetBoardSid =
      targetBoardSid && !targetBoardSid.startsWith('$') && !targetBoardSid.includes('.')
        ? targetBoardSid
        : '';

    // US-018: target-board actions must never leak onto the main board. The target
    // must be a real student board already present in this session; invalid or
    // stale targets fail the whole PATCH (HTTP 409 via INVALID_WHITEBOARD_TARGET).
    const resolveTargetStudentBoard = () => {
      const board =
        validTargetBoardSid &&
        isSafeMapKey(validTargetBoardSid) &&
        Object.prototype.hasOwnProperty.call(next.whiteboard.studentBoards, validTargetBoardSid)
          ? next.whiteboard.studentBoards[validTargetBoardSid]
          : null;
      if (!board) throw targetBoardError();
      return board;
    };

    if (pw.clearMainBoard) {
      if (rawTargetBoardId) {
        const targetBoard = resolveTargetStudentBoard();
        targetBoard.strokes = [];
        targetBoard.updatedAt = now;
      } else {
        next.whiteboard.strokes = [];
        next.whiteboard.stamps = [];
      }
    }
    if (pw.clearStudentBoards) {
      next.whiteboard.studentBoards = {};
      next.whiteboard.featuredStudentId = '';
      next.whiteboard.boardsFrozen = false;
    }
    if (pw.addStroke && typeof pw.addStroke === 'object') {
      const targetBoard = rawTargetBoardId ? resolveTargetStudentBoard() : null;
      const normalized = normalizeStrokes(
        [
          {
            ...pw.addStroke,
            expiresAt: pw.addStroke.colorKey === 'laser' ? now + 3500 : 0,
          },
        ],
        1,
        now
      );
      if (normalized.length > 0) {
        if (targetBoard) {
          targetBoard.strokes = [...(targetBoard.strokes || []), normalized[0]].slice(-50);
          targetBoard.updatedAt = now;
        } else {
          next.whiteboard.strokes = [...next.whiteboard.strokes, normalized[0]].slice(-60);
        }
      }
    }
    if (pw.undoLastStroke) {
      if (rawTargetBoardId) {
        const targetBoard = resolveTargetStudentBoard();
        targetBoard.strokes = (targetBoard.strokes || []).slice(0, -1);
        targetBoard.updatedAt = now;
      } else {
        next.whiteboard.strokes = next.whiteboard.strokes.slice(0, -1);
      }
    }
    if (pw.addStamp && typeof pw.addStamp === 'object') {
      if (rawTargetBoardId) {
        const targetBoard = resolveTargetStudentBoard();
        const normalized = normalizeStamps([pw.addStamp], 1);
        if (normalized.length > 0) {
          targetBoard.stamps = [...(targetBoard.stamps || []), normalized[0]].slice(-15);
          targetBoard.updatedAt = now;
        }
      } else {
        const normalized = normalizeStamps([pw.addStamp], 1);
        if (normalized.length > 0) {
          next.whiteboard.stamps = [...next.whiteboard.stamps, normalized[0]].slice(-30);
        }
      }
    }
    if (pw.removeStampId) {
      const sid = cleanStr(pw.removeStampId, 48, '');
      if (rawTargetBoardId) {
        const targetBoard = resolveTargetStudentBoard();
        targetBoard.stamps = (targetBoard.stamps || []).filter((s) => s.id !== sid);
        targetBoard.updatedAt = now;
      } else {
        next.whiteboard.stamps = next.whiteboard.stamps.filter((s) => s.id !== sid);
      }
    }
    if (pw.reviewStudentBoard && typeof pw.reviewStudentBoard === 'object') {
      const targetSid = cleanStr(pw.reviewStudentBoard.studentId, 64, '');
      const badge = ALLOWED_BOARD_BADGES.has(pw.reviewStudentBoard.badge) ? pw.reviewStudentBoard.badge : '';
      if (targetSid) {
        if (!isSafeMapKey(targetSid) || !Object.prototype.hasOwnProperty.call(next.whiteboard.studentBoards, targetSid)) {
          throw targetBoardError();
        }
        const prevBadge = next.whiteboard.studentBoards[targetSid].badge;
        next.whiteboard.studentBoards[targetSid].badge = badge;
        if (badge === 'star' && prevBadge !== 'star') {
          next.engagement.totalStars = clampInt(next.engagement.totalStars + 2, 0, 99999, 0);
          next.engagement.studentStars[targetSid] = clampInt(
            (next.engagement.studentStars[targetSid] || 0) + 2,
            0,
            9999,
            0
          );
          next.engagement.lastReaction = {
            id: `rx_${crypto.randomBytes(6).toString('hex')}`,
            badgeKey: 'board_star',
            label: `إتقان رائع على اللوح — ${next.whiteboard.studentBoards[targetSid].studentName}`,
            emoji: '🎨',
            targetName: next.whiteboard.studentBoards[targetSid].studentName,
            timestamp: now,
          };
        }
      }
    }
  }

  if (patch.circleQueue && typeof patch.circleQueue === 'object') {
    const pq = patch.circleQueue;
    const accumulateCurrentReciter = () => {
      const prevId = next.circleQueue.activeReciterId;
      if (!prevId) return;
      let elapsedSec = 0;
      if (next.circleQueue.timerPaused) {
        elapsedSec = Math.max(0, (next.circleQueue.turnDurationSec || 240) - (next.circleQueue.pausedRemainingSec || 0));
      } else if (next.circleQueue.turnStartedAt > 0) {
        elapsedSec = Math.min(
          next.circleQueue.turnDurationSec || 240,
          Math.max(0, Math.floor((now - next.circleQueue.turnStartedAt) / 1000))
        );
      }
      if (elapsedSec > 0) {
        next.circleQueue.timeSpentByStudent[prevId] = clampInt(
          (next.circleQueue.timeSpentByStudent[prevId] || 0) + elapsedSec,
          0,
          7200,
          0
        );
      }
    };

    if (pq.durationSec !== undefined) {
      next.circleQueue.turnDurationSec = clampInt(pq.durationSec, 30, 1800, next.circleQueue.turnDurationSec || 240);
    }

    const startReciterReq =
      pq.startReciter && typeof pq.startReciter === 'object'
        ? pq.startReciter
        : pq.setReciter && typeof pq.setReciter === 'object'
          ? pq.setReciter
          : null;

    if (startReciterReq) {
      accumulateCurrentReciter();
      if (next.circleQueue.activeReciterId && !next.circleQueue.completedStudentIds.includes(next.circleQueue.activeReciterId)) {
        next.circleQueue.completedStudentIds = [
          ...next.circleQueue.completedStudentIds,
          next.circleQueue.activeReciterId,
        ].slice(-40);
      }
      const nextSid = stripStudentPrefix(startReciterReq.studentId);
      const nextSname = cleanStr(startReciterReq.studentName, 80, 'طالب');
      const dur = clampInt(startReciterReq.durationSec, 30, 1800, next.circleQueue.turnDurationSec || 240);
      if (nextSid && !nextSid.startsWith('$') && !nextSid.includes('.')) {
        next.circleQueue.activeReciterId = nextSid;
        next.circleQueue.activeReciterName = nextSname;
        next.circleQueue.turnDurationSec = dur;
        next.circleQueue.turnStartedAt = now;
        next.circleQueue.timerPaused = false;
        next.circleQueue.pausedRemainingSec = 0;
        next.circleQueue.queue = next.circleQueue.queue.filter((item) => item.studentId !== nextSid);
        next.controls.activeReciterUserId = nextSid;
      }
    } else if (pq.nextInQueue) {
      accumulateCurrentReciter();
      if (next.circleQueue.activeReciterId && !next.circleQueue.completedStudentIds.includes(next.circleQueue.activeReciterId)) {
        next.circleQueue.completedStudentIds = [
          ...next.circleQueue.completedStudentIds,
          next.circleQueue.activeReciterId,
        ].slice(-40);
      }
      const [firstInLine, ...restQueue] = next.circleQueue.queue;
      if (firstInLine) {
        next.circleQueue.activeReciterId = firstInLine.studentId;
        next.circleQueue.activeReciterName = firstInLine.studentName;
        next.circleQueue.turnStartedAt = now;
        next.circleQueue.timerPaused = false;
        next.circleQueue.pausedRemainingSec = 0;
        next.circleQueue.queue = restQueue;
        next.controls.activeReciterUserId = firstInLine.studentId;
      } else {
        next.circleQueue.activeReciterId = '';
        next.circleQueue.activeReciterName = '';
        next.circleQueue.turnStartedAt = 0;
        next.circleQueue.timerPaused = false;
        next.circleQueue.pausedRemainingSec = 0;
        next.controls.activeReciterUserId = '';
      }
    } else if (pq.endRecitation) {
      accumulateCurrentReciter();
      const markDone = typeof pq.endRecitation === 'object' ? pq.endRecitation.markCompleted !== false : true;
      if (markDone && next.circleQueue.activeReciterId && !next.circleQueue.completedStudentIds.includes(next.circleQueue.activeReciterId)) {
        next.circleQueue.completedStudentIds = [
          ...next.circleQueue.completedStudentIds,
          next.circleQueue.activeReciterId,
        ].slice(-40);
      }
      next.circleQueue.activeReciterId = '';
      next.circleQueue.activeReciterName = '';
      next.circleQueue.turnStartedAt = 0;
      next.circleQueue.timerPaused = false;
      next.circleQueue.pausedRemainingSec = 0;
      next.controls.activeReciterUserId = '';
    }

    if (pq.togglePauseTimer && next.circleQueue.activeReciterId) {
      if (!next.circleQueue.timerPaused) {
        const elapsed = next.circleQueue.turnStartedAt > 0
          ? Math.max(0, Math.floor((now - next.circleQueue.turnStartedAt) / 1000))
          : 0;
        next.circleQueue.pausedRemainingSec = Math.max(0, (next.circleQueue.turnDurationSec || 240) - elapsed);
        next.circleQueue.timerPaused = true;
      } else {
        const rem = next.circleQueue.pausedRemainingSec || next.circleQueue.turnDurationSec || 240;
        const alreadyElapsed = Math.max(0, (next.circleQueue.turnDurationSec || 240) - rem);
        next.circleQueue.turnStartedAt = now - alreadyElapsed * 1000;
        next.circleQueue.timerPaused = false;
        next.circleQueue.pausedRemainingSec = 0;
      }
    }

    if (pq.extendTimerSec && next.circleQueue.activeReciterId) {
      const addSec = clampInt(pq.extendTimerSec, 15, 600, 60);
      next.circleQueue.turnDurationSec = clampInt(
        (next.circleQueue.turnDurationSec || 240) + addSec,
        30,
        1800,
        300
      );
      if (next.circleQueue.timerPaused) {
        next.circleQueue.pausedRemainingSec = clampInt(
          (next.circleQueue.pausedRemainingSec || 0) + addSec,
          0,
          1800,
          60
        );
      }
    }

    if (pq.resetTimer && next.circleQueue.activeReciterId) {
      if (typeof pq.resetTimer === 'object' && pq.resetTimer.durationSec !== undefined) {
        next.circleQueue.turnDurationSec = clampInt(pq.resetTimer.durationSec, 30, 1800, next.circleQueue.turnDurationSec || 240);
      }
      next.circleQueue.turnStartedAt = now;
      next.circleQueue.timerPaused = false;
      next.circleQueue.pausedRemainingSec = 0;
    }

    if (pq.removeFromQueueId) {
      const rmId = stripStudentPrefix(pq.removeFromQueueId);
      next.circleQueue.queue = next.circleQueue.queue.filter((item) => item.studentId !== rmId);
    }
    if (pq.clearQueue) {
      next.circleQueue.queue = [];
    }
    if (pq.resetCompleted) {
      next.circleQueue.completedStudentIds = [];
    }
  }

  if (patch.chat && typeof patch.chat === 'object') {
    const pch = patch.chat;
    if (pch.pinnedNotice !== undefined) {
      const cleanPin = cleanStr(pch.pinnedNotice, 300, '');
      if (!cleanPin) {
        next.chat.pinnedNotice = '';
      } else {
        const check = inspectClassroomChatText(cleanPin);
        if (check.ok) next.chat.pinnedNotice = check.cleanText.slice(0, 300);
      }
    }
    if (pch.clearMessages) {
      next.chat.messages = [];
    }
  }

  if (patch.controls && typeof patch.controls === 'object') {
    const pc = patch.controls;
    if (pc.activeStageTab !== undefined && ALLOWED_STAGE_TABS.has(pc.activeStageTab)) {
      next.controls.activeStageTab = pc.activeStageTab;
    }
    if (pc.followTeacherTab !== undefined) {
      next.controls.followTeacherTab = Boolean(pc.followTeacherTab);
    }
    if (pc.micPolicy !== undefined && ALLOWED_MIC_POLICIES.has(pc.micPolicy)) {
      next.controls.micPolicy = pc.micPolicy;
    }
    if (pc.activeReciterUserId !== undefined) {
      next.controls.activeReciterUserId = stripStudentPrefix(pc.activeReciterUserId);
    }
    if (pc.cameraPolicy !== undefined && ALLOWED_CAMERA_POLICIES.has(pc.cameraPolicy)) {
      next.controls.cameraPolicy = pc.cameraPolicy;
    }
    if (pc.chatMode !== undefined && ALLOWED_CHAT_MODES.has(pc.chatMode)) {
      next.controls.chatMode = pc.chatMode;
    }
    if (pc.allowHandRaise !== undefined) {
      next.controls.allowHandRaise = Boolean(pc.allowHandRaise);
      if (!next.controls.allowHandRaise) {
        next.circleQueue.queue = [];
      }
    }
    if (pc.studentPointerAllowed !== undefined) {
      next.controls.studentPointerAllowed = Boolean(pc.studentPointerAllowed);
      if (!next.controls.studentPointerAllowed) {
        next.mushaf.studentPointer = null;
      }
    }
    if (pc.sessionEnded !== undefined) {
      next.controls.sessionEnded = Boolean(pc.sessionEnded);
      next.controls.endedAtMs = next.controls.sessionEnded ? (Number(pc.endedAtMs) || now) : 0;
    }
  }

  if (patch.moderation && typeof patch.moderation === 'object') {
    const pmod = patch.moderation;
    if (pmod.roomLocked !== undefined) {
      next.moderation.roomLocked = Boolean(pmod.roomLocked);
    }
  }

  if (patch.workflow && typeof patch.workflow === 'object') {
    const pwf = patch.workflow;
    const nextProfileKey = inferProfileKeyFromSessionType(
      cleanStr(options?.sessionType, 32, ''),
      pwf.profileKey || options?.profileKey || next.workflow.profileKey
    );
    next.workflow.profileKey = nextProfileKey;
    const stepsForProfile = getProfileSteps(nextProfileKey);
    if (pwf.resetSteps) {
      next.workflow.activeStepId = stepsForProfile[0];
      next.workflow.completedStepIds = [];
      next.workflow.stepStartedAtMs = now;
    } else if (pwf.nextStep) {
      const prevStep = next.workflow.activeStepId;
      const targetStep = nextStepId(nextProfileKey, prevStep);
      if (prevStep && prevStep !== targetStep && !next.workflow.completedStepIds.includes(prevStep)) {
        next.workflow.completedStepIds = [...next.workflow.completedStepIds, prevStep].slice(-20);
      }
      next.workflow.activeStepId = targetStep;
      next.workflow.stepStartedAtMs = now;
    } else if (pwf.prevStep) {
      next.workflow.activeStepId = prevStepId(nextProfileKey, next.workflow.activeStepId);
      next.workflow.stepStartedAtMs = now;
    } else if (pwf.activeStepId !== undefined || pwf.setStepId !== undefined) {
      const reqStep = cleanStr(pwf.activeStepId !== undefined ? pwf.activeStepId : pwf.setStepId, 48, '');
      if (reqStep && isValidStepForProfile(nextProfileKey, reqStep)) {
        const prevStep = next.workflow.activeStepId;
        if (prevStep && prevStep !== reqStep && !next.workflow.completedStepIds.includes(prevStep)) {
          next.workflow.completedStepIds = [...next.workflow.completedStepIds, prevStep].slice(-20);
        }
        next.workflow.activeStepId = reqStep;
        next.workflow.stepStartedAtMs = now;
      }
    }
  }

  next.updatedAtMs = nextUpdatedAtMs(next, now);
  return next;
}

function recordStudentMushafPointer(existingRaw = {}, { studentId, studentName, pointerPayload = {} }) {
  const next = normalizeClassroomState(existingRaw);
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Invalid student identifier' };
  }
  if (next.moderation.removedStudentIds.includes(cleanId)) {
    return { ok: false, status: 403, code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك في هذه الجلسة' };
  }
  if (!next.controls.studentPointerAllowed) {
    return { ok: false, status: 403, message: 'مؤشر الطالب مقفل — يفتحه المعلم فقط عند السؤال' };
  }
  const now = Date.now();
  next.mushaf.studentPointer = {
    studentId: cleanId,
    studentName: cleanStr(studentName, 80, 'طالب'),
    page: clampInt(pointerPayload.page, 1, 604, next.mushaf.page),
    ayahKey: cleanStr(pointerPayload.ayahKey, 32, ''),
    wordIndex: clampInt(pointerPayload.wordIndex, -1, 250, -1),
    wordText: cleanStr(pointerPayload.wordText, 100, ''),
    timestamp: now,
  };
  next.updatedAtMs = nextUpdatedAtMs(next, now);
  return { ok: true, state: next };
}

function recordStudentWhiteboardAction(existingRaw = {}, { studentId, studentName, actionPayload = {} }) {
  const next = normalizeClassroomState(existingRaw);
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId || cleanId.startsWith('$') || cleanId.includes('.')) {
    return { ok: false, status: 400, message: 'Invalid student identifier' };
  }
  if (next.moderation.removedStudentIds.includes(cleanId)) {
    return { ok: false, status: 403, code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك في هذه الجلسة' };
  }
  if (next.whiteboard.boardsFrozen) {
    return { ok: false, status: 423, message: 'قام المعلم بتجميد الألواح للمراجعة والتصحيح' };
  }
  const now = Date.now();
  const perm = next.whiteboard.permission;

  if (perm === 'delegated' && next.whiteboard.delegatedStudentId === cleanId) {
    if (actionPayload.addStroke) {
      const normalized = normalizeStrokes(
        [{ ...actionPayload.addStroke, authorId: cleanId, expiresAt: actionPayload.addStroke.colorKey === 'laser' ? now + 3500 : 0 }],
        1,
        now
      );
      if (normalized.length > 0) {
        next.whiteboard.strokes = [...next.whiteboard.strokes, normalized[0]].slice(-60);
      }
    }
    if (actionPayload.addStamp) {
      const normalized = normalizeStamps([{ ...actionPayload.addStamp, authorId: cleanId }], 1);
      if (normalized.length > 0) {
        next.whiteboard.stamps = [...next.whiteboard.stamps, normalized[0]].slice(-30);
      }
    }
    if (actionPayload.clearMine) {
      next.whiteboard.strokes = next.whiteboard.strokes.filter((s) => s.authorId !== cleanId);
      next.whiteboard.stamps = next.whiteboard.stamps.filter((s) => s.authorId !== cleanId);
    }
    next.updatedAtMs = nextUpdatedAtMs(next, now);
    return { ok: true, state: next };
  }

  if (perm === 'all_miniboards') {
    const currentBoard = next.whiteboard.studentBoards[cleanId] || {
      studentId: cleanId,
      studentName: cleanStr(studentName, 80, 'طالب'),
      strokes: [],
      stamps: [],
      badge: '',
      updatedAt: now,
    };
    currentBoard.studentName = cleanStr(studentName, 80, currentBoard.studentName);
    if (actionPayload.clearMine) {
      currentBoard.strokes = [];
      currentBoard.stamps = [];
      currentBoard.badge = '';
    }
    if (actionPayload.addStroke) {
      const normalized = normalizeStrokes([{ ...actionPayload.addStroke, authorId: cleanId }], 1, now);
      if (normalized.length > 0) {
        currentBoard.strokes = [...currentBoard.strokes, normalized[0]].slice(-25);
      }
    }
    if (actionPayload.addStamp) {
      const normalized = normalizeStamps([{ ...actionPayload.addStamp, authorId: cleanId }], 1);
      if (normalized.length > 0) {
        currentBoard.stamps = [...currentBoard.stamps, normalized[0]].slice(-15);
      }
    }
    currentBoard.updatedAt = now;
    next.whiteboard.studentBoards[cleanId] = currentBoard;
    next.updatedAtMs = nextUpdatedAtMs(next, now);
    return { ok: true, state: next };
  }

  return { ok: false, status: 403, message: 'الكتابة على السبورة متاحة للمعلم حالياً' };
}

function recordStudentGameAnswer(existingRaw = {}, { studentId, studentName, answer, roundId }) {
  const next = normalizeClassroomState(existingRaw);
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Invalid student identifier' };
  }
  if (next.moderation.removedStudentIds.includes(cleanId)) {
    return { ok: false, status: 403, code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك في هذه الجلسة' };
  }
  if (next.activeGame.status !== 'active' || !next.activeGame.roundId) {
    return { ok: false, status: 400, message: 'لا توجد جولة تحدي نشطة حالياً' };
  }
  // The client must say which round it answered. Without this check a request
  // delayed across a teacher advancing the round would be recorded against the
  // new round (possibly with the wrong answer/stars). Legacy clients that omit
  // roundId keep their previous behavior until they update.
  const submittedRoundId = String(roundId || '').trim();
  const activeRoundId = String(next.activeGame.roundId || '');
  if (submittedRoundId && submittedRoundId !== activeRoundId) {
    return {
      ok: false,
      status: 409,
      code: 'ROUND_CHANGED',
      message: 'انتهت هذه الجولة — انتظر الجولة التالية ثم أعد الإجابة',
    };
  }
  if (next.activeGame.submissions.some((s) => s.studentId === cleanId)) {
    return {
      ok: false,
      status: 409,
      code: 'ALREADY_SUBMITTED',
      message: 'تم إرسال إجابتك لهذه الجولة بالفعل',
    };
  }

  const normalizedSubmitted = normalizeAnswerText(answer);
  if (!normalizedSubmitted) {
    return { ok: false, status: 400, message: 'الإجابة مطلوبة' };
  }

  const now = Date.now();
  const graceWindowMs = ((Number(next.activeGame.durationSec) || 25) + 5) * 1000;
  if (next.activeGame.startedAt && now - next.activeGame.startedAt > graceWindowMs) {
    return {
      ok: false,
      status: 410,
      code: 'GAME_ROUND_EXPIRED',
      message: 'انتهى وقت الجولة — انتظر كشف الشيخ للإجابة والجولة القادمة',
    };
  }

  const isCorrect = normalizedSubmitted === next.activeGame.correctAnswer;
  const hadAnyCorrectBefore = next.activeGame.submissions.some((s) => s.isCorrect);
  const starsAwarded = isCorrect ? (hadAnyCorrectBefore ? 2 : 3) : 0;

  const submission = {
    studentId: cleanId,
    studentName: cleanStr(studentName, 80, 'طالب'),
    answer: normalizedSubmitted,
    isCorrect,
    starsAwarded,
    timeMs: clampInt(now - (next.activeGame.startedAt || now), 0, 120000, 0),
    submittedAt: now,
  };

  next.activeGame.submissions = [...next.activeGame.submissions, submission].slice(0, 25);
  if (starsAwarded > 0) {
    next.engagement.totalStars = clampInt(next.engagement.totalStars + starsAwarded, 0, 99999, 0);
    next.engagement.studentStars[cleanId] = clampInt(
      (next.engagement.studentStars[cleanId] || 0) + starsAwarded,
      0,
      9999,
      0
    );
  }
  next.updatedAtMs = nextUpdatedAtMs(next, now);

  return {
    ok: true,
    state: next,
    submission: {
      isCorrect,
      starsAwarded,
      timeMs: submission.timeMs,
    },
  };
}

function recordActiveListenerBell(existingRaw = {}, { studentId, studentName, page, ayahKey }) {
  const next = normalizeClassroomState(existingRaw);
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId) {
    return { ok: false, status: 400, message: 'Invalid student identifier' };
  }
  if (next.moderation.removedStudentIds.includes(cleanId)) {
    return { ok: false, status: 403, code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك في هذه الجلسة' };
  }
  const now = Date.now();
  const recentFromSame = next.engagement.activeListenerAlerts.find(
    (a) => a.studentId === cleanId && now - (a.timestamp || 0) < 12000
  );
  if (recentFromSame) {
    return { ok: false, status: 429, message: 'تم إرسال تنبيهك للمعلم بالفعل، انتظر قليلاً' };
  }

  const alertEntry = {
    id: `bell_${crypto.randomBytes(5).toString('hex')}`,
    studentId: cleanId,
    studentName: cleanStr(studentName, 80, 'طالب'),
    page: clampInt(page, 1, 604, next.mushaf.page),
    ayahKey: cleanStr(ayahKey, 32, next.mushaf.ayahKey),
    timestamp: now,
  };

  next.engagement.activeListenerAlerts = [alertEntry, ...next.engagement.activeListenerAlerts].slice(0, 20);
  next.updatedAtMs = nextUpdatedAtMs(next, now);
  return { ok: true, state: next, alert: alertEntry };
}

function recordStudentHandRaise(existingRaw = {}, { studentId, studentName, raised = true, sessionType = '' }) {
  const next = normalizeClassroomState(existingRaw, { sessionType });
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId || cleanId.startsWith('$') || cleanId.includes('.')) {
    return { ok: false, status: 400, message: 'Invalid student identifier' };
  }
  if (next.moderation.removedStudentIds.includes(cleanId)) {
    return { ok: false, status: 403, code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك في هذه الجلسة' };
  }

  const now = Date.now();
  if (!raised) {
    next.circleQueue.queue = next.circleQueue.queue.filter((item) => item.studentId !== cleanId);
    next.updatedAtMs = nextUpdatedAtMs(next, now);
    return { ok: true, state: next, inQueue: false, queuePosition: null };
  }

  if (!next.controls.allowHandRaise) {
    return { ok: false, status: 403, message: 'طلب الدور موقوف مؤقتاً من المعلم' };
  }

  if (next.circleQueue.activeReciterId === cleanId) {
    return { ok: true, state: next, inQueue: false, queuePosition: 0, alreadyReciting: true };
  }

  const existingIdx = next.circleQueue.queue.findIndex((item) => item.studentId === cleanId);
  if (existingIdx !== -1) {
    return { ok: true, state: next, inQueue: true, queuePosition: existingIdx + 1 };
  }

  const entry = {
    studentId: cleanId,
    studentName: cleanStr(studentName, 80, 'طالب'),
    raisedAt: now,
  };
  next.circleQueue.queue = [...next.circleQueue.queue, entry].slice(0, 25);
  next.updatedAtMs = nextUpdatedAtMs(next, now);
  return {
    ok: true,
    state: next,
    inQueue: true,
    queuePosition: next.circleQueue.queue.length,
  };
}

function recordClassroomChatMessage(
  existingRaw = {},
  { senderId, senderName, senderRole = 'student', isHost = false, text = '', replyToStudentId = '', sessionType = '' }
) {
  const next = normalizeClassroomState(existingRaw, { sessionType });
  const cleanSenderId = stripStudentPrefix(senderId);
  if (!cleanSenderId || cleanSenderId.startsWith('$') || cleanSenderId.includes('.')) {
    return { ok: false, status: 400, message: 'Invalid sender identifier' };
  }
  if (!isHost && next.moderation.removedStudentIds.includes(cleanSenderId)) {
    return { ok: false, status: 403, code: 'STUDENT_REMOVED_FROM_ROOM', message: 'تم إيقاف صلاحيتك في هذه الجلسة' };
  }

  if (!isHost && next.controls.chatMode === 'locked') {
    return { ok: false, status: 403, message: 'المحادثة مغلقة من المعلم حالياً لمنع التشتيت' };
  }

  const safety = inspectClassroomChatText(text);
  if (!safety.ok) {
    return {
      ok: false,
      status: safety.reason === 'empty' ? 400 : 422,
      code: 'CHAT_SAFETY_BLOCKED',
      reason: safety.reason,
      message: safety.message,
    };
  }

  const now = Date.now();
  const normalizedRole = isHost
    ? (senderRole === 'admin' ? 'admin' : 'teacher')
    : 'student';
  const cleanReplyTarget = isHost ? stripStudentPrefix(replyToStudentId) : '';
  const recipientScope = isHost
    ? (cleanReplyTarget ? 'teacher_only' : 'everyone')
    : (next.controls.chatMode === 'everyone' ? 'everyone' : 'teacher_only');

  const messageItem = {
    id: `msg_${crypto.randomBytes(6).toString('hex')}`,
    senderId: cleanSenderId,
    senderName: cleanStr(senderName, 80, isHost ? 'المعلم' : 'طالب'),
    senderRole: normalizedRole,
    recipientScope,
    replyToStudentId: cleanReplyTarget,
    text: safety.cleanText,
    createdAt: now,
  };

  next.chat.messages = [...next.chat.messages, messageItem].slice(-50);
  next.updatedAtMs = nextUpdatedAtMs(next, now);
  return { ok: true, state: next, messageItem };
}

function computeParticipantCapabilities(
  rawState = {},
  {
    role = 'student',
    userId = '',
    isHost = false,
    isObserver = false,
    sessionEnded = false,
    sessionType = '',
  } = {}
) {
  const state = normalizeClassroomState(rawState, { sessionType });
  const uid = stripStudentPrefix(userId);
  const ended = Boolean(sessionEnded || state.controls.sessionEnded);

  if (isHost) {
    return {
      canPublishMic: !ended,
      canPublishCamera: !ended,
      canScreenShare: !ended,
      canPublishData: !ended,
      canChat: !ended,
      canRaiseHand: false,
      canUsePointer: !ended,
      canDrawWhiteboard: !ended,
      isMutedByHost: false,
      isRemoved: false,
    };
  }

  if (isObserver || role === 'guardian') {
    return {
      canPublishMic: false,
      canPublishCamera: false,
      canScreenShare: false,
      canPublishData: false,
      canChat: false,
      canRaiseHand: false,
      canUsePointer: false,
      canDrawWhiteboard: false,
      isMutedByHost: false,
      isRemoved: false,
    };
  }

  const isRemoved = Boolean(uid && state.moderation.removedStudentIds.includes(uid));
  const isMutedByHost = Boolean(uid && state.moderation.mutedStudentIds.includes(uid));

  if (ended || isRemoved || role !== 'student') {
    return {
      canPublishMic: false,
      canPublishCamera: false,
      canScreenShare: false,
      canPublishData: false,
      canChat: false,
      canRaiseHand: false,
      canUsePointer: false,
      canDrawWhiteboard: false,
      isMutedByHost,
      isRemoved,
    };
  }

  const activeReciterId = stripStudentPrefix(
    state.circleQueue.activeReciterId || state.controls.activeReciterUserId
  );
  const isReciter = Boolean(uid && activeReciterId && uid === activeReciterId);
  const micPolicy = state.controls.micPolicy;
  const cameraPolicy = state.controls.cameraPolicy;

  const canPublishMic =
    !isMutedByHost &&
    (micPolicy === 'open' || (micPolicy === 'reciter_only' && isReciter));
  const canPublishCamera =
    cameraPolicy === 'open' || (cameraPolicy === 'reciter_only' && isReciter);

  const wbPerm = state.whiteboard.permission;
  const canDrawWhiteboard =
    !state.whiteboard.boardsFrozen &&
    (wbPerm === 'all_miniboards' ||
      (wbPerm === 'delegated' && stripStudentPrefix(state.whiteboard.delegatedStudentId) === uid));

  return {
    canPublishMic,
    canPublishCamera,
    canScreenShare: false,
    canPublishData: state.controls.chatMode !== 'locked',
    canChat: state.controls.chatMode !== 'locked',
    canRaiseHand: Boolean(state.controls.allowHandRaise),
    canUsePointer: Boolean(state.controls.studentPointerAllowed),
    canDrawWhiteboard,
    isMutedByHost,
    isRemoved,
  };
}

function registerAdmittedStudent(existingRaw = {}, studentId, options = {}) {
  const next = normalizeClassroomState(existingRaw, options);
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId || cleanId.startsWith('$') || cleanId.includes('.')) {
    return { changed: false, state: next };
  }
  if (next.moderation.admittedStudentIds.includes(cleanId)) {
    return { changed: false, state: next };
  }
  next.moderation.admittedStudentIds = [...next.moderation.admittedStudentIds, cleanId].slice(-40);
  return { changed: true, state: next };
}

function applyParticipantModeration(
  existingRaw = {},
  { action, studentId, sessionType = '' } = {}
) {
  const next = normalizeClassroomState(existingRaw, { sessionType });
  const cleanId = stripStudentPrefix(studentId);
  if (!cleanId || cleanId.startsWith('$') || cleanId.includes('.')) {
    return { ok: false, status: 400, message: 'معرّف الطالب غير صالح' };
  }

  const now = Date.now();
  const prevMuted = new Set(next.moderation.mutedStudentIds);
  const prevRemoved = new Set(next.moderation.removedStudentIds);

  if (action === 'mute') {
    prevMuted.add(cleanId);
    next.moderation.mutedStudentIds = Array.from(prevMuted).slice(-40);
  } else if (action === 'unmute') {
    prevMuted.delete(cleanId);
    next.moderation.mutedStudentIds = Array.from(prevMuted);
  } else if (action === 'remove') {
    prevRemoved.add(cleanId);
    prevMuted.add(cleanId);
    next.moderation.removedStudentIds = Array.from(prevRemoved).slice(-40);
    next.moderation.mutedStudentIds = Array.from(prevMuted).slice(-40);
    next.circleQueue.queue = next.circleQueue.queue.filter((item) => item.studentId !== cleanId);
    if (next.circleQueue.activeReciterId === cleanId) {
      next.circleQueue.activeReciterId = '';
      next.circleQueue.activeReciterName = '';
      next.circleQueue.turnStartedAt = 0;
      next.circleQueue.timerPaused = false;
      next.circleQueue.pausedRemainingSec = 0;
      next.controls.activeReciterUserId = '';
    }
  } else if (action === 'restore') {
    prevRemoved.delete(cleanId);
    prevMuted.delete(cleanId);
    next.moderation.removedStudentIds = Array.from(prevRemoved);
    next.moderation.mutedStudentIds = Array.from(prevMuted);
  } else {
    return { ok: false, status: 400, message: 'إجراء غير مدعوم' };
  }

  next.updatedAtMs = nextUpdatedAtMs(next, now);
  return { ok: true, state: next, targetStudentId: cleanId };
}

function diffClassroomAuditEvents(prevRaw = {}, nextRaw = {}, { sessionType = '' } = {}) {
  const prev = normalizeClassroomState(prevRaw, { sessionType });
  const next = normalizeClassroomState(nextRaw, { sessionType });
  const events = [];

  if (prev.controls.micPolicy !== next.controls.micPolicy) {
    events.push({
      action: 'mic_policy_changed',
      targetId: '',
      before: prev.controls.micPolicy,
      after: next.controls.micPolicy,
    });
  }
  if (prev.controls.cameraPolicy !== next.controls.cameraPolicy) {
    events.push({
      action: 'camera_policy_changed',
      targetId: '',
      before: prev.controls.cameraPolicy,
      after: next.controls.cameraPolicy,
    });
  }
  if (prev.moderation.roomLocked !== next.moderation.roomLocked) {
    events.push({
      action: next.moderation.roomLocked ? 'room_locked' : 'room_unlocked',
      targetId: '',
      before: prev.moderation.roomLocked,
      after: next.moderation.roomLocked,
    });
  }
  const prevReciter = prev.circleQueue.activeReciterId || prev.controls.activeReciterUserId || '';
  const nextReciter = next.circleQueue.activeReciterId || next.controls.activeReciterUserId || '';
  if (prevReciter !== nextReciter) {
    events.push({
      action: 'reciter_turn_changed',
      targetId: nextReciter || prevReciter,
      before: prevReciter,
      after: nextReciter,
    });
  }
  if (
    prev.whiteboard.permission !== next.whiteboard.permission ||
    prev.whiteboard.delegatedStudentId !== next.whiteboard.delegatedStudentId
  ) {
    events.push({
      action: 'whiteboard_delegated',
      targetId: next.whiteboard.delegatedStudentId || '',
      before: {
        permission: prev.whiteboard.permission,
        delegatedStudentId: prev.whiteboard.delegatedStudentId,
      },
      after: {
        permission: next.whiteboard.permission,
        delegatedStudentId: next.whiteboard.delegatedStudentId,
      },
    });
  }
  if (prev.activeGame.roundId !== next.activeGame.roundId && next.activeGame.status === 'active') {
    events.push({
      action: 'game_launched',
      targetId: next.activeGame.roundId,
      before: prev.activeGame.roundId || '',
      after: {
        roundId: next.activeGame.roundId,
        mode: next.activeGame.mode,
        durationSec: next.activeGame.durationSec,
      },
    });
  }
  if (prev.controls.practiceHostId !== next.controls.practiceHostId) {
    events.push({
      action: 'practice_host_changed',
      targetId: next.controls.practiceHostId || '',
      before: prev.controls.practiceHostId || '',
      after: {
        practiceHostId: next.controls.practiceHostId || '',
        practiceHostName: next.controls.practiceHostName || '',
      },
    });
  }
  if (prev.workflow?.activeStepId !== next.workflow?.activeStepId) {
    events.push({
      action: 'workflow_step_changed',
      targetId: next.workflow?.activeStepId || '',
      before: prev.workflow?.activeStepId || '',
      after: next.workflow?.activeStepId || '',
    });
  }
  if (!prev.controls.sessionEnded && next.controls.sessionEnded) {
    events.push({
      action: 'session_ended',
      targetId: '',
      before: false,
      after: true,
    });
  }

  return events;
}

function presentClassroomState(
  raw = {},
  {
    isHost = false,
    isObserver = false,
    viewerUserId = '',
    viewerRole = '',
    observedChildIds = [],
    observerPresent = false,
    sessionEnded = false,
    sessionType = '',
  } = {}
) {
  const state = normalizeClassroomState(raw, { sessionType });
  const viewerIdStr = stripStudentPrefix(viewerUserId);
  const now = Date.now();

  // Auto-mark expired active game rounds
  if (state.activeGame.status === 'active' && state.activeGame.startedAt) {
    const graceMs = ((Number(state.activeGame.durationSec) || 25) + 5) * 1000;
    state.activeGame = {
      ...state.activeGame,
      timeExpired: now - state.activeGame.startedAt > graceMs,
    };
  }

  // Redact activeListenerAlerts for non-hosts so students don't distract the reciter
  if (!isHost) {
    state.engagement.activeListenerAlerts = state.engagement.activeListenerAlerts.filter(
      (a) => a.studentId === viewerIdStr
    );
  }

  // V7: Redact peer pinnedMistakes & student names for non-hosts (safeguarding & dignity)
  if (!isHost && Array.isArray(state.mushaf?.pinnedMistakes)) {
    const childSet = new Set((observedChildIds || []).map((id) => stripStudentPrefix(id)).filter(Boolean));
    state.mushaf = {
      ...state.mushaf,
      pinnedMistakes: state.mushaf.pinnedMistakes
        .filter((m) => {
          const targetSid = stripStudentPrefix(m.studentId);
          if (!targetSid) return true;
          if (isObserver) return childSet.has(targetSid);
          return targetSid === viewerIdStr;
        })
        .map((m) => {
          const targetSid = stripStudentPrefix(m.studentId);
          if (!targetSid) return { ...m, studentName: '' };
          return m;
        }),
    };
  }

  // Redact private / teacher-only chat messages so learners are never distracted by peers' questions
  if (!isHost && state.chat?.messages) {
    state.chat = {
      ...state.chat,
      messages: state.chat.messages.filter((msg) => {
        const fromHost = msg.senderRole === 'teacher' || msg.senderRole === 'admin';
        if (isObserver) {
          return fromHost && !msg.replyToStudentId;
        }
        if (fromHost) {
          return !msg.replyToStudentId || msg.replyToStudentId === viewerIdStr;
        }
        if (msg.senderId === viewerIdStr) return true;
        return msg.recipientScope === 'everyone';
      }),
    };
  }

  // Anti-cheat: while a game round is actively running, hide correctAnswer & others' answers from non-hosts
  if (!isHost && state.activeGame.status === 'active') {
    state.activeGame = {
      ...state.activeGame,
      correctAnswer: '',
      explanation: '',
      submissions: state.activeGame.submissions.map((sub) =>
        sub.studentId === viewerIdStr
          ? sub
          : {
              studentId: sub.studentId,
              studentName: sub.studentName,
              answer: '',
              isCorrect: false,
              starsAwarded: 0,
              timeMs: sub.timeMs,
              submittedAt: sub.submittedAt,
            }
      ),
    };
  }

  // Isolate individual student mini-boards for non-hosts (only own board + teacher-featured board)
  if (!isHost && state.whiteboard?.studentBoards) {
    const featuredId = state.whiteboard.featuredStudentId;
    const filteredBoards = {};
    if (viewerIdStr && state.whiteboard.studentBoards[viewerIdStr]) {
      filteredBoards[viewerIdStr] = state.whiteboard.studentBoards[viewerIdStr];
    }
    if (featuredId && state.whiteboard.studentBoards[featuredId]) {
      filteredBoards[featuredId] = state.whiteboard.studentBoards[featuredId];
    }
    state.whiteboard = {
      ...state.whiteboard,
      studentBoards: filteredBoards,
    };
  }

  // Redact peer moderation lists for non-hosts
  if (!isHost) {
    state.moderation = {
      roomLocked: Boolean(state.moderation.roomLocked),
    };
  }

  // V6: Expose silent guardian-observer presence ONLY to the host teacher/admin
  if (isHost) {
    state.hostSignals = {
      observerPresent: Boolean(observerPresent),
    };
  }

  const resolvedRole = viewerRole || (isHost ? 'teacher' : isObserver ? 'guardian' : 'student');
  state.capabilities = computeParticipantCapabilities(raw, {
    role: resolvedRole,
    userId: viewerIdStr,
    isHost,
    isObserver,
    sessionEnded,
    sessionType,
  });

  return state;
}

module.exports = {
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
};
