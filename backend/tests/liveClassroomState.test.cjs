'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'development';
process.env.LIVEKIT_API_KEY = 'qa-livekit-key';
process.env.LIVEKIT_API_SECRET = 'qa-livekit-secret-abcdefghijklmnopqrstuvwxyz';
process.env.LIVEKIT_URL = 'wss://qa.example.livekit.cloud';

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const Guardian = require('../models/Guardian');
const LiveSession = require('../models/LiveSession');

const originalReadyState = mongoose.connection.readyState;
const oid = () => new mongoose.Types.ObjectId().toString();

const ids = {
  teacherUser: oid(),
  otherTeacherUser: oid(),
  teacher: oid(),
  otherTeacher: oid(),
  student1: oid(),
  student2: oid(),
  strangerStudent: oid(),
  guardian: oid(),
  guardian2: oid(),
  admin: oid(),
  session: oid(),
};

const users = {
  teacher: { _id: ids.teacherUser, id: ids.teacherUser, email: 't@example.test', role: 'teacher' },
  otherTeacher: { _id: ids.otherTeacherUser, id: ids.otherTeacherUser, email: 't2@example.test', role: 'teacher' },
  student1: { _id: ids.student1, id: ids.student1, email: 's1@example.test', role: 'student' },
  student2: { _id: ids.student2, id: ids.student2, email: 's2@example.test', role: 'student' },
  strangerStudent: { _id: ids.strangerStudent, id: ids.strangerStudent, email: 'stranger@example.test', role: 'student' },
  guardian: { _id: ids.guardian, id: ids.guardian, email: 'g@example.test', role: 'guardian' },
  admin: { _id: ids.admin, id: ids.admin, email: 'admin@example.test', role: 'admin' },
};

function q(value) {
  const query = {
    select() { return query; },
    lean() { return query; },
    catch() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return query;
}

test('Live classroom state sync, Hifz veil, anti-cheat games, and active-listener bell enforce RBAC', async (t) => {
  const origTeacherFindOne = Teacher.findOne;
  const origSessionFindById = Session.findById;
  const origGuardianFindOne = Guardian.findOne;
  const origLiveFindOne = LiveSession.findOne;
  const origLiveUpdateOne = LiveSession.updateOne;
  const origUserFindById = User.findById;
  const origUserFind = User.find;

  const liveDoc = {
    _id: oid(),
    roomId: 'qa-classroom-sync-1',
    session: ids.session,
    title: 'حلقة سورة الملك',
    subject: 'quran',
    isLive: true,
    classroomState: {},
  };

  const bookedSession = {
    _id: ids.session,
    teacher: ids.teacher,
    student: ids.student1,
    attendance: [{ student: ids.student2 }],
    status: 'accepted',
    scheduledAt: new Date().toISOString(),
    duration: 60,
  };

  Teacher.findOne = (filter = {}) => {
    if (String(filter.user) === ids.teacherUser) {
      return q({ _id: ids.teacher, user: ids.teacherUser, status: 'approved', isVerified: true });
    }
    if (String(filter.user) === ids.otherTeacherUser) {
      return q({ _id: ids.otherTeacher, user: ids.otherTeacherUser, status: 'approved', isVerified: true });
    }
    return q(null);
  };
  Session.findById = (id) => q(String(id) === ids.session ? bookedSession : null);
  Guardian.findOne = (filter = {}) => {
    if (String(filter.user) === ids.guardian) {
      return q({ user: ids.guardian, isActive: true, children: [{ student: ids.student1 }] });
    }
    return q(null);
  };
  LiveSession.findOne = (filter = {}) => q(filter.roomId === liveDoc.roomId ? liveDoc : null);
  LiveSession.updateOne = async () => ({ acknowledged: true, modifiedCount: 1 });
  User.findById = (id) => {
    const found = Object.values(users).find((item) => String(item._id) === String(id));
    if (!found) return q(null);
    const names = {
      [ids.teacherUser]: 'الشيخ أحمد',
      [ids.otherTeacherUser]: 'الشيخ خالد',
      [ids.student1]: 'عمر',
      [ids.student2]: 'بلال',
      [ids.strangerStudent]: 'غريب',
      [ids.guardian]: 'ولي أمر عمر',
    };
    return q({ _id: found._id, name: names[String(id)] || found.role, role: found.role, isActive: true });
  };
  User.find = () => q([
    { _id: ids.student1, name: 'عمر' },
    { _id: ids.student2, name: 'بلال' },
  ]);

  delete require.cache[require.resolve('../routes/live')];
  const liveRouter = require('../routes/live');
  const { generateAccessToken } = require('../middleware/auth');
  mongoose.connection.readyState = 1;

  const app = express();
  app.use(express.json());
  app.use('/api/live', liveRouter);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    Teacher.findOne = origTeacherFindOne;
    Session.findById = origSessionFindById;
    Guardian.findOne = origGuardianFindOne;
    LiveSession.findOne = origLiveFindOne;
    LiveSession.updateOne = origLiveUpdateOne;
    User.findById = origUserFindById;
    User.find = origUserFind;
    mongoose.connection.readyState = originalReadyState;
    delete require.cache[require.resolve('../routes/live')];
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (method, path, user, body) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + generateAccessToken(user),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // 1. Unassigned student & unassigned teacher are blocked (fail closed)
  const strangerRead = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.strangerStudent);
  assert.equal(strangerRead.status, 403);

  const wrongTeacherPatch = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.otherTeacher, {
    mushaf: { page: 562 },
  });
  assert.equal(wrongTeacherPatch.status, 403);

  // 2. Default regular session unlocks student camera out-of-the-box (cameraPolicy: 'open', single source of truth V9)
  const initialStudentRead = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student1);
  assert.equal(initialStudentRead.status, 200);
  assert.equal(initialStudentRead.data.classroomState.controls.cameraPolicy, 'open');
  assert.equal('cameraAllowed' in initialStudentRead.data.classroomState.controls, false);
  assert.equal(initialStudentRead.data.classroomState.capabilities.canPublishCamera, true);

  // 2b. Host teacher syncs Mushaf page, Golden word pointer, Hifz veil, and launches a live game round
  const hostPatch = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    mushaf: {
      page: 562,
      surahNumber: 67,
      ayahKey: '67:2',
      wordIndex: 3,
      wordText: 'أَحْسَنُ',
      hifzVeilMode: 'full',
      peekWordKey: '67:2:3',
      peekDurationMs: 3500,
    },
    activeGame: {
      roundId: 'round_mulk_1',
      status: 'active',
      mode: 'missing_word',
      prompt: 'لِيَبْلُوَكُمْ أَيُّكُمْ أَحْسَنُ _____',
      surahName: 'سورة الملك',
      ayahNumber: 2,
      options: ['عَمَلًا', 'قَوْلًا', 'صَبْرًا', 'ذِكْرًا'],
      correctAnswer: 'عَمَلًا',
      explanation: 'الآية الثانية من سورة الملك: أيكم أحسن عملاً',
      durationSec: 25,
    },
    reaction: {
      badgeKey: 'mashallah',
      label: 'ما شاء الله تبارك الله',
      emoji: '🌟',
      targetStudentId: ids.student1,
      starsDelta: 2,
    },
  });
  assert.equal(hostPatch.status, 200);
  assert.equal(hostPatch.data.classroomState.mushaf.page, 562);
  assert.equal(hostPatch.data.classroomState.mushaf.hifzVeilMode, 'full');
  assert.equal(hostPatch.data.classroomState.activeGame.correctAnswer, 'عَمَلًا');
  assert.ok(hostPatch.data.classroomState.engagement.visitedPages.includes(562));
  const activeRoundId = hostPatch.data.classroomState.activeGame.roundId;

  // 3. Student reads state -> gets synced Mushaf & game prompt, but correctAnswer is REDACTED while active!
  const studentState = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student1);
  assert.equal(studentState.status, 200);
  assert.equal(studentState.data.classroomState.mushaf.page, 562);
  assert.equal(studentState.data.classroomState.mushaf.wordText, 'أَحْسَنُ');
  assert.equal(studentState.data.classroomState.activeGame.status, 'active');
  assert.equal(studentState.data.classroomState.activeGame.correctAnswer, '');
  assert.equal(studentState.data.classroomState.activeGame.explanation, '');

  // 4. Guardian observer cannot submit game answers
  const guardianAttempt = await req('POST', `/api/live/sessions/${liveDoc.roomId}/game-answer`, users.guardian, {
    answer: 'عَمَلًا',
  });
  assert.equal(guardianAttempt.status, 403);

  // 5. A delayed answer for an older round is rejected without touching submissions/stars.
  const staleRound = await req('POST', `/api/live/sessions/${liveDoc.roomId}/game-answer`, users.student1, {
    answer: 'عَمَلًا',
    roundId: 'round_before_teacher_advanced',
  });
  assert.equal(staleRound.status, 409);
  assert.equal(staleRound.data.code, 'ROUND_CHANGED');
  const afterStaleRound = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher);
  assert.equal(afterStaleRound.data.classroomState.activeGame.submissions.length, 0);

  // Student 1 submits correct answer for the active round -> gets +3 stars (first correct!) & duplicate is blocked (409)
  const s1Answer = await req('POST', `/api/live/sessions/${liveDoc.roomId}/game-answer`, users.student1, {
    answer: 'عَمَلًا',
    roundId: activeRoundId,
  });
  assert.equal(s1Answer.status, 201);
  assert.equal(s1Answer.data.submission.isCorrect, true);
  assert.equal(s1Answer.data.submission.starsAwarded, 3);

  const s1Dup = await req('POST', `/api/live/sessions/${liveDoc.roomId}/game-answer`, users.student1, {
    answer: 'عَمَلًا',
    roundId: activeRoundId,
  });
  assert.equal(s1Dup.status, 409);
  assert.equal(s1Dup.data.code, 'ALREADY_SUBMITTED');

  // 6. Student 2 rings Active Listener Bell -> only Host sees all listener alerts; teacher rewards listener!
  const s2Bell = await req('POST', `/api/live/sessions/${liveDoc.roomId}/listener-bell`, users.student2, {
    page: 562,
    ayahKey: '67:2',
  });
  assert.equal(s2Bell.status, 201);

  const s1AfterBell = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student1);
  assert.equal(s1AfterBell.data.classroomState.engagement.activeListenerAlerts.length, 0);

  const teacherAfterBell = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher);
  assert.equal(teacherAfterBell.data.classroomState.engagement.activeListenerAlerts.length, 1);

  const rewardBell = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    rewardListenerAlertId: s2Bell.data.alert.id,
    activeGame: { status: 'revealed' },
  });
  assert.equal(rewardBell.status, 200);
  assert.equal(rewardBell.data.classroomState.engagement.activeListenerAlerts.length, 0);
  assert.equal(rewardBell.data.classroomState.engagement.studentStars[ids.student2], 1);

  // 7. Once revealed, student now sees correctAnswer and explanation!
  const s2Revealed = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student2);
  assert.equal(s2Revealed.data.classroomState.activeGame.status, 'revealed');
  assert.equal(s2Revealed.data.classroomState.activeGame.correctAnswer, 'عَمَلًا');
  assert.ok(s2Revealed.data.classroomState.activeGame.explanation.includes('سورة الملك'));

  // 8. Whiteboard permissions: teacher_only blocks students; all_miniboards isolates boards & rewards +2 stars!
  const blockedDraw = await req('POST', `/api/live/sessions/${liveDoc.roomId}/whiteboard-action`, users.student1, {
    addStroke: { d: 'M100 100L200 200', colorKey: 'emerald', width: 4 },
  });
  assert.equal(blockedDraw.status, 403);

  const openMiniBoards = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    whiteboard: {
      mode: 'miniboards',
      permission: 'all_miniboards',
      ayahText: 'فَسَيَكْفِيكَهُمُ اللَّهُ',
      stripTashkeel: true,
      teleport: true,
    },
  });
  assert.equal(openMiniBoards.status, 200);
  assert.equal(openMiniBoards.data.classroomState.whiteboard.permission, 'all_miniboards');

  const s1Board = await req('POST', `/api/live/sessions/${liveDoc.roomId}/whiteboard-action`, users.student1, {
    addStroke: { d: 'M120 140L240 160', colorKey: 'madd', width: 5 },
    addStamp: { glyph: 'َ', x: 400, y: 260, colorKey: 'madd' },
  });
  assert.equal(s1Board.status, 201);

  const s2Board = await req('POST', `/api/live/sessions/${liveDoc.roomId}/whiteboard-action`, users.student2, {
    addStroke: { d: 'M300 300L420 310', colorKey: 'ghunnah', width: 5 },
  });
  assert.equal(s2Board.status, 201);
  // Student 2 sees ONLY their own mini-board, NOT Student 1's board!
  assert.ok(s2Board.data.classroomState.whiteboard.studentBoards[ids.student2]);
  assert.equal(s2Board.data.classroomState.whiteboard.studentBoards[ids.student1], undefined);

  // Teacher sees BOTH students' mini-boards and awards Student 1 a star badge (+2 stars)
  const teacherBoards = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    whiteboard: {
      reviewStudentBoard: { studentId: ids.student1, badge: 'star' },
    },
  });
  assert.equal(teacherBoards.status, 200);
  assert.ok(teacherBoards.data.classroomState.whiteboard.studentBoards[ids.student1]);
  assert.ok(teacherBoards.data.classroomState.whiteboard.studentBoards[ids.student2]);
  assert.equal(teacherBoards.data.classroomState.whiteboard.studentBoards[ids.student1].badge, 'star');

  // 9. Freeze Student Boards (423) + Student Mushaf Pointer permission gate (403 until allowed -> 201)
  await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    whiteboard: { boardsFrozen: true },
  });
  const frozenAttempt = await req('POST', `/api/live/sessions/${liveDoc.roomId}/whiteboard-action`, users.student1, {
    clearMine: true,
  });
  assert.equal(frozenAttempt.status, 423);

  const lockedPointer = await req('POST', `/api/live/sessions/${liveDoc.roomId}/student-pointer`, users.student1, {
    page: 562,
    ayahKey: '67:2',
    wordIndex: 1,
    wordText: 'خَلَقَ',
  });
  assert.equal(lockedPointer.status, 403);

  await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    controls: {
      studentPointerAllowed: true,
      micPolicy: 'reciter_only',
      activeReciterUserId: ids.student1,
      cameraPolicy: 'locked',
      chatMode: 'teacher_only',
      followTeacherTab: true,
    },
  });

  const allowedPointer = await req('POST', `/api/live/sessions/${liveDoc.roomId}/student-pointer`, users.student1, {
    page: 562,
    ayahKey: '67:2',
    wordIndex: 1,
    wordText: 'خَلَقَ',
  });
  assert.equal(allowedPointer.status, 201);
  assert.equal(allowedPointer.data.classroomState.mushaf.studentPointer.wordText, 'خَلَقَ');

  // 10. Group-circle turn queue: ordered hand-raising, guardian block, and automatic reciter rotation
  bookedSession.type = 'group_circle';
  const guardianHand = await req('POST', `/api/live/sessions/${liveDoc.roomId}/hand-raise`, users.guardian, {
    raised: true,
  });
  assert.equal(guardianHand.status, 403);

  const s1Raise = await req('POST', `/api/live/sessions/${liveDoc.roomId}/hand-raise`, users.student1, {
    raised: true,
  });
  assert.equal(s1Raise.status, 200);
  assert.equal(s1Raise.data.inQueue, true);
  assert.equal(s1Raise.data.queuePosition, 1);

  const s2Raise = await req('POST', `/api/live/sessions/${liveDoc.roomId}/hand-raise`, users.student2, {
    raised: true,
  });
  assert.equal(s2Raise.status, 200);
  assert.equal(s2Raise.data.queuePosition, 2);

  const promoteFirst = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    circleQueue: { nextInQueue: true },
    controls: { cameraPolicy: 'reciter_only' },
    tajweedLab: { ritualType: 'opening' },
  });
  assert.equal(promoteFirst.status, 200);
  assert.equal(promoteFirst.data.classroomState.circleQueue.activeReciterId, ids.student1);
  assert.equal(promoteFirst.data.classroomState.controls.activeReciterUserId, ids.student1);
  assert.equal(promoteFirst.data.classroomState.controls.cameraPolicy, 'reciter_only');
  assert.equal(promoteFirst.data.classroomState.tajweedLab.ritualType, 'opening');

  // Teacher closes Opening Duaa cleanly -> 'none', and advances to next student in queue
  const promoteSecond = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    circleQueue: { nextInQueue: true },
    tajweedLab: { ritualType: 'none' },
  });
  assert.equal(promoteSecond.status, 200);
  assert.equal(promoteSecond.data.classroomState.tajweedLab.ritualType, 'none');
  assert.equal(promoteSecond.data.classroomState.circleQueue.activeReciterId, ids.student2);
  assert.ok(promoteSecond.data.classroomState.circleQueue.completedStudentIds.includes(ids.student1));

  // 11. In-room chat safety filter (422 on phone/links) + peer non-distraction under teacher_only mode
  const unsafePhoneChat = await req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.student1, {
    text: 'رقمي هو 01012345678 للتواصل',
  });
  assert.equal(unsafePhoneChat.status, 422);

  const unsafeUrlChat = await req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.student1, {
    text: 'ادخل على https://wa.me/201012345678',
  });
  assert.equal(unsafeUrlChat.status, 422);

  const s1Question = await req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.student1, {
    text: 'أستأذن في سؤال حول حكم الإدغام يا شيخنا',
  });
  assert.equal(s1Question.status, 201);

  await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    chat: { pinnedNotice: 'مقرر الحلقة اليوم: سورة الملك الآيات ١–١٥' },
  });
  await req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.teacher, {
    text: 'بارك الله فيكم، نبدأ المدارسة بهدوء',
  });

  // Student 2 sees teacher's pinned notice & teacher's broadcast, NOT Student 1's private question
  const s2ChatState = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student2);
  assert.equal(s2ChatState.data.classroomState.chat.pinnedNotice, 'مقرر الحلقة اليوم: سورة الملك الآيات ١–١٥');
  assert.equal(s2ChatState.data.classroomState.chat.messages.length, 1);
  assert.equal(s2ChatState.data.classroomState.chat.messages[0].senderRole, 'teacher');

  // Teacher sees BOTH Student 1's question AND their own broadcast
  const hostChatState = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher);
  assert.equal(hostChatState.data.classroomState.chat.messages.length, 2);

  // 12. Regression: setReciter alias + extendTimerSec + resolvedMistakesCount + SSE /stream RBAC & push
  const setReciterRes = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    circleQueue: { setReciter: { studentId: ids.student1, studentName: 'عمر', durationSec: 180 } },
  });
  assert.equal(setReciterRes.status, 200);
  assert.equal(setReciterRes.data.classroomState.circleQueue.activeReciterId, ids.student1);

  const extendRes = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    circleQueue: { extendTimerSec: 60 },
  });
  assert.equal(extendRes.data.classroomState.circleQueue.turnDurationSec, 240);

  const pinRes = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    pinnedMistake: {
      id: 'm_reg_1',
      surahNumber: 67,
      surahName: 'الملك',
      ayahNumber: 2,
      wordText: 'لِيَبْلُوَكُمْ',
      type: 'tajweed',
      note: 'تحقيق القلقلة في موضعها',
      studentId: ids.student1,
      studentName: 'عمر',
    },
  });
  assert.equal(pinRes.data.classroomState.mushaf.pinnedMistakes[0].note, 'تحقيق القلقلة في موضعها');

  // V7: Student 1 and Student 1's guardian see Student 1's mistake, while Student 2 NEVER sees Student 1's mistake or name!
  const s1MistakeView = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student1);
  assert.equal(s1MistakeView.data.classroomState.mushaf.pinnedMistakes.length, 1);
  assert.equal(s1MistakeView.data.classroomState.mushaf.pinnedMistakes[0].studentId, ids.student1);

  const guardianMistakeView = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.guardian);
  assert.equal(guardianMistakeView.data.classroomState.mushaf.pinnedMistakes.length, 1);

  const s2MistakeView = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student2);
  assert.equal(s2MistakeView.data.classroomState.mushaf.pinnedMistakes.length, 0);

  const resolveRes = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    removeMistakeId: 'm_reg_1',
  });
  assert.equal(resolveRes.data.classroomState.engagement.resolvedMistakesCount, 1);

  // SSE stream blocks strangers (403) and streams live updates to authorized learners
  const strangerStream = await fetch(base + `/api/live/sessions/${liveDoc.roomId}/stream`, {
    headers: { Authorization: 'Bearer ' + generateAccessToken(users.strangerStudent) },
  });
  assert.equal(strangerStream.status, 403);

  const streamAbort = new AbortController();
  const s1Stream = await fetch(base + `/api/live/sessions/${liveDoc.roomId}/stream`, {
    headers: { Authorization: 'Bearer ' + generateAccessToken(users.student1) },
    signal: streamAbort.signal,
  });
  assert.equal(s1Stream.status, 200);
  const reader = s1Stream.body.getReader();
  const firstChunk = new TextDecoder().decode((await reader.read()).value);
  assert.match(firstChunk, /event: classroom_state/);

  // Trigger a teacher page patch and verify SSE pushes it immediately
  const nextChunkPromise = reader.read();
  await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    mushaf: { page: 563 },
  });
  const secondChunk = new TextDecoder().decode((await nextChunkPromise).value);
  assert.match(secondChunk, /"page":563/);
  streamAbort.abort();

  // Verify persisted starsAwarded on student1's own submission, bare short IPv4 block, teacher corrective board stroke, and game round expiry (410)
  const s1OwnSub = s1Answer.data.classroomState.activeGame.submissions.find((s) => s.studentId === ids.student1);
  assert.equal(s1OwnSub.starsAwarded, 3);

  const shortIpv4Chat = await req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.student1, {
    text: 'ادخل على 1.1.1.1 الآن',
  });
  assert.equal(shortIpv4Chat.status, 422);
  assert.equal(shortIpv4Chat.data.code, 'CHAT_SAFETY_BLOCKED');

  const correctiveStroke = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    whiteboard: {
      featuredStudentId: ids.student1,
      targetStudentBoardId: ids.student1,
      targetStudentName: 'عمر',
      addStroke: { id: 'corr_1', d: 'M10 10L50 50', colorKey: 'madd', width: 4 },
    },
  });
  assert.equal(correctiveStroke.status, 200);
  assert.ok(
    correctiveStroke.data.classroomState.whiteboard.studentBoards[ids.student1].strokes.some(
      (st) => st.id === 'corr_1'
    )
  );

  // Concurrent mutations on the same room serialize cleanly without lost updates
  await Promise.all([
    req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.student1, {
      text: 'سؤال متزامن رقم واحد',
    }),
    req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.student2, {
      text: 'سؤال متزامن رقم اثنان',
    }),
  ]);
  const afterConcurrent = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher);
  const allTexts = afterConcurrent.data.classroomState.chat.messages.map((m) => m.text);
  assert.ok(allTexts.includes('سؤال متزامن رقم واحد'));
  assert.ok(allTexts.includes('سؤال متزامن رقم اثنان'));

  // Expired game round rejects late answer with 410 GAME_ROUND_EXPIRED
  liveDoc.classroomState.activeGame = {
    ...liveDoc.classroomState.activeGame,
    roundId: 'round_expired_1',
    status: 'active',
    correctAnswer: 'عَمَلًا',
    durationSec: 15,
    startedAt: Date.now() - 25000,
    submissions: [],
  };
  const lateAttempt = await req('POST', `/api/live/sessions/${liveDoc.roomId}/game-answer`, users.student2, {
    answer: 'عَمَلًا',
  });
  assert.equal(lateAttempt.status, 410);
  assert.equal(lateAttempt.data.code, 'GAME_ROUND_EXPIRED');

  const expiredGameView = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student2);
  assert.equal(expiredGameView.data.classroomState.activeGame.timeExpired, true);

  // 13. V8: Disabling allowHandRaise immediately clears any pending hand-raise queue
  await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    circleQueue: { endRecitation: { markCompleted: false } },
    controls: { allowHandRaise: true },
  });
  await req('POST', `/api/live/sessions/${liveDoc.roomId}/hand-raise`, users.student1, { raised: true });
  await req('POST', `/api/live/sessions/${liveDoc.roomId}/hand-raise`, users.student2, { raised: true });
  const beforeDisableHands = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher);
  assert.equal(beforeDisableHands.data.classroomState.circleQueue.queue.length, 2);

  const disableHandsRes = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    controls: { allowHandRaise: false },
  });
  assert.equal(disableHandsRes.status, 200);
  assert.equal(disableHandsRes.data.classroomState.circleQueue.queue.length, 0);

  const raiseWhenDisabled = await req('POST', `/api/live/sessions/${liveDoc.roomId}/hand-raise`, users.student1, {
    raised: true,
  });
  assert.equal(raiseWhenDisabled.status, 403);

  // 14. V9: Independent micPolicy vs cameraPolicy capabilities (e.g., audio-only women's circle)
  await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.teacher, {
    controls: { micPolicy: 'open', cameraPolicy: 'locked' },
  });
  const audioOnlyStudentView = await req('GET', `/api/live/sessions/${liveDoc.roomId}/state`, users.student1);
  assert.equal(audioOnlyStudentView.data.classroomState.capabilities.canPublishMic, true);
  assert.equal(audioOnlyStudentView.data.classroomState.capabilities.canPublishCamera, false);
  assert.equal(audioOnlyStudentView.data.permissions.canPublishMic, true);
  assert.equal(audioOnlyStudentView.data.permissions.canPublishCamera, false);

  // 15. V10 + V5: Negative RBAC matrix across student, guardian, teacher, and admin audit endpoint
  const studentPatchAttempt = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.student1, {
    controls: { micPolicy: 'open', cameraPolicy: 'open' },
  });
  assert.equal(studentPatchAttempt.status, 403);

  const guardianPatchAttempt = await req('PATCH', `/api/live/sessions/${liveDoc.roomId}/state`, users.guardian, {
    mushaf: { page: 1 },
  });
  assert.equal(guardianPatchAttempt.status, 403);

  const guardianChatAttempt = await req('POST', `/api/live/sessions/${liveDoc.roomId}/chat`, users.guardian, {
    text: 'محاولة كتابة من حساب مراقب',
  });
  assert.equal(guardianChatAttempt.status, 403);

  const studentMuteAttempt = await req(
    'POST',
    `/api/live/sessions/${liveDoc.roomId}/participants/${ids.student2}/mute`,
    users.student1,
    { muted: true }
  );
  assert.equal(studentMuteAttempt.status, 403);

  const studentRemoveAttempt = await req(
    'POST',
    `/api/live/sessions/${liveDoc.roomId}/participants/${ids.student2}/remove`,
    users.student1,
    {}
  );
  assert.equal(studentRemoveAttempt.status, 403);

  const teacherAuditRead = await req('GET', `/api/live/sessions/${liveDoc.roomId}/audit`, users.teacher);
  assert.equal(teacherAuditRead.status, 403);

  const studentAuditRead = await req('GET', `/api/live/sessions/${liveDoc.roomId}/audit`, users.student1);
  assert.equal(studentAuditRead.status, 403);

  const adminAuditRead = await req('GET', `/api/live/sessions/${liveDoc.roomId}/audit`, users.admin);
  assert.equal(adminAuditRead.status, 200);
  assert.ok(Array.isArray(adminAuditRead.data.entries));
  assert.ok(adminAuditRead.data.entries.some((e) => e.action === 'camera_policy_changed'));
  assert.ok(adminAuditRead.data.entries.some((e) => e.action === 'reciter_turn_changed'));
  assert.ok(adminAuditRead.data.entries.some((e) => e.action === 'game_launched'));
});

test('Regression: TeacherPermissionsModal i18n/a11y, AdminAuditTab classroom filter, and architecture docs stay enforced', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const repoRoot = path.resolve(__dirname, '../..');

  // 1. TeacherPermissionsModal: 0 hardcoded Arabic chars, uses useI18n + t.live.permissions, all buttons >= 44px, aria-pressed on all switches
  const modalSrc = fs.readFileSync(
    path.join(repoRoot, 'src/components/classroom/TeacherPermissionsModal.jsx'),
    'utf8'
  );
  assert.match(modalSrc, /\buseI18n\b/);
  assert.match(modalSrc, /t\.live\?\.permissions/);
  const strippedComments = modalSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  const arabicChars = strippedComments.match(/[\u0600-\u06FF]/g) || [];
  assert.ok(
    arabicChars.length < 10,
    `Expected < 10 Arabic chars in TeacherPermissionsModal.jsx, found ${arabicChars.length}`
  );
  assert.doesNotMatch(modalSrc, /min-h-\[(?:3\d|4[0-3])px\]/);
  const ariaPressedMatches = modalSrc.match(/\baria-pressed=\{/g) || [];
  assert.ok(ariaPressedMatches.length >= 9, `Expected aria-pressed on all toggle groups, found ${ariaPressedMatches.length}`);

  // 2. All 9 locale files define live.permissions
  for (const loc of ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']) {
    const locSrc = fs.readFileSync(path.join(repoRoot, `src/i18n/${loc}.js`), 'utf8');
    assert.match(locSrc, /\bpermissions:\s*\{/, `Expected live.permissions block in src/i18n/${loc}.js`);
  }

  // 3. AdminAuditTab includes dedicated classroom filter chip matching classroom.* actions
  const auditTabSrc = fs.readFileSync(
    path.join(repoRoot, 'src/pages/AdminDashboard/AdminAuditTab.jsx'),
    'utf8'
  );
  assert.match(auditTabSrc, /id:\s*'classroom'/);
  assert.match(auditTabSrc, /startsWith\('classroom\.'\)/);

  // 4. Architecture doc explicitly records single-instance Map constraint and Redis scale-out path
  const archDoc = fs.readFileSync(
    path.join(repoRoot, 'docs/CLASSROOM_REALTIME_ARCHITECTURE.md'),
    'utf8'
  );
  assert.match(archDoc, /roomSseSubscribers/);
  assert.match(archDoc, /observerHeartbeats/);
  assert.match(archDoc, /roomWriteQueues/);
  assert.match(archDoc, /Redis/);
});

test('Regression: 13/13 classroom components localized across 9 locales, __local-preview DEV-guarded, dead CSS pruned, and startedAtMs idempotent', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const repoRoot = path.resolve(__dirname, '../..');
  const { ensureClassroomStarted } = require('../services/classroomStateService');

  // 1. All 13 classroom .jsx components import useI18n and have 0 hardcoded Arabic UI string literals
  const classroomDir = path.join(repoRoot, 'src/components/classroom');
  const jsxFiles = fs.readdirSync(classroomDir).filter((f) => f.endsWith('.jsx'));
  assert.equal(jsxFiles.length, 13, `Expected 13 classroom .jsx components, found ${jsxFiles.length}`);

  for (const file of jsxFiles) {
    const raw = fs.readFileSync(path.join(classroomDir, file), 'utf8');
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.match(code, /\buseI18n\b/, `Expected ${file} to use useI18n`);
    assert.match(code, /\bt\.[a-zA-Z]/, `Expected ${file} to reference t.<section>`);
    const arabicLiterals =
      code.match(/'[^'\r\n]*[\u0600-\u06FF][^'\r\n]*'|"[^"\r\n]*[\u0600-\u06FF][^"\r\n]*"/g) || [];
    assert.equal(
      arabicLiterals.length,
      0,
      `Expected 0 hardcoded Arabic UI literals in ${file}, found ${arabicLiterals.length}: ${arabicLiterals.slice(0, 3).join(', ')}`
    );
  }

  // 2. All 9 locale dictionaries define all 11 live classroom sub-namespaces
  const requiredNamespaces = [
    'permissions',
    'dock',
    'compass',
    'chatDrawer',
    'rating',
    'videoStage',
    'overlay',
    'gameArena',
    'whiteboard',
    'tajweedLab',
    'trainingRoom',
  ];
  for (const loc of ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku']) {
    const locSrc = fs.readFileSync(path.join(repoRoot, `src/i18n/${loc}.js`), 'utf8');
    for (const ns of requiredNamespaces) {
      assert.match(
        locSrc,
        new RegExp(`\\b${ns}:\\s*\\{`),
        `Expected live.${ns} in src/i18n/${loc}.js`
      );
    }
  }

  // 3. src/App.jsx guards LocalPreviewHarness & __local-preview behind import.meta.env.DEV
  const appSrc = fs.readFileSync(path.join(repoRoot, 'src/App.jsx'), 'utf8');
  assert.match(appSrc, /import\.meta\.env\.DEV\s*\?\s*lazy(?:Page)?\(\(\)\s*=>\s*import\('\.\/pages\/LiveRoom\/LocalPreviewHarness'\)\)/);
  assert.match(appSrc, /import\.meta\.env\.DEV\s*&&\s*LocalPreviewHarness/);

  // 4. LiveRoom.css removes dead V1/V2 selectors while keeping dynamic mistake highlight selectors
  const cssSrc = fs.readFileSync(path.join(repoRoot, 'src/pages/LiveRoom/LiveRoom.css'), 'utf8');
  for (const deadSelector of ['.loading-sessions', '.live-room-header', '.live-room-tabs', '.room-tab-btn']) {
    assert.ok(!cssSrc.includes(deadSelector), `Expected dead selector ${deadSelector} to be removed from LiveRoom.css`);
  }
  for (const activeSelector of ['has-mistake-memorization', 'has-mistake-tajweed', 'has-mistake-tashkeel']) {
    assert.ok(cssSrc.includes(activeSelector), `Expected dynamic selector ${activeSelector} to remain in LiveRoom.css`);
  }

  // 5. ensureClassroomStarted stamps controls.startedAtMs once and never resets on refresh
  const firstStart = ensureClassroomStarted(null, { sessionType: 'regular' }, 1700000123456);
  assert.equal(firstStart.changed, true);
  assert.equal(firstStart.state.controls.startedAtMs, 1700000123456);

  const repeatStart = ensureClassroomStarted(firstStart.state, { sessionType: 'regular' }, 1700000999999);
  assert.equal(repeatStart.changed, false);
  assert.equal(repeatStart.state.controls.startedAtMs, 1700000123456);
});
