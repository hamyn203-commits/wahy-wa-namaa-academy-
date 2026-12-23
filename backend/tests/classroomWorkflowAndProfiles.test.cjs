'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');

process.env.NODE_ENV = 'development';
process.env.LIVEKIT_API_KEY = 'qa-livekit-key';
process.env.LIVEKIT_API_SECRET = 'qa-livekit-secret-abcdefghijklmnopqrstuvwxyz';
process.env.LIVEKIT_URL = 'wss://qa.example.livekit.cloud';

const {
  resolveRoomProfile,
  getProfileSteps,
  nextStepId,
  prevStepId,
} = require('../services/classroomProfileService');
const {
  resolvePageFromSurahNameOrNumber,
  getSurahForPageBackend,
} = require('../services/quranSurahPages');
const {
  buildInitialClassroomState,
  applyHostStatePatch,
  diffClassroomAuditEvents,
} = require('../services/classroomStateService');

const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Session = require('../models/Session');
const StudentSubscription = require('../models/StudentSubscription');
const MushafProgress = require('../models/MushafProgress');
const Guardian = require('../models/Guardian');
const LiveSession = require('../models/LiveSession');

const originalReadyState = mongoose.connection.readyState;
const oid = () => new mongoose.Types.ObjectId().toString();

function q(value) {
  const query = {
    select() { return query; },
    sort() { return query; },
    lean() { return query; },
    catch() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
  return query;
}

test('classroomProfileService maps all 6 plans, track layers, and Uthmani surah pages accurately', () => {
  // 1. 1-on-1 private (30 min): NO turnQueue, NO handRaise, NO listenerBell
  const priv = resolveRoomProfile({ sessionType: 'regular', planKey: 'private', duration: 30 });
  assert.equal(priv.profileKey, 'private');
  assert.deepEqual(priv.steps, ['opening', 'recitation', 'coaching', 'harvest']);
  assert.equal(priv.features.turnQueue, false);
  assert.equal(priv.features.handRaise, false);
  assert.equal(priv.features.listenerBell, false);
  assert.equal(priv.features.defaultMicPolicy, 'open');

  // 2. Intensive 1-on-1 (60 min)
  const intensive = resolveRoomProfile({ sessionType: 'regular', duration: 60, track: 'tajweed_ijazah' });
  assert.equal(intensive.profileKey, 'private_intensive');
  assert.deepEqual(intensive.steps, ['opening', 'major_review', 'new_recitation', 'tajweed_stop', 'harvest']);
  assert.equal(intensive.features.qaida, false);
  assert.equal(intensive.features.makharij, true);

  // 3. Family mini bundle: siblingSwitcher ON, turnQueue OFF, micPolicy stays OPEN for shared devices
  const family = resolveRoomProfile({
    sessionType: 'group_circle',
    planKey: 'mini',
    isFamilyBundle: true,
    rosterCount: 2,
    targetAgeGroup: 'kids_4_7',
  });
  assert.equal(family.profileKey, 'family_mini');
  assert.deepEqual(family.steps, ['opening', 'sibling_turns', 'shared_coaching', 'family_challenge', 'harvest']);
  assert.equal(family.features.siblingSwitcher, true);
  assert.equal(family.features.turnQueue, false);
  assert.equal(family.features.defaultMicPolicy, 'open');
  assert.equal(family.features.qaida, true);

  // 4. Focused group circle: turnQueue ON, handRaise ON, listenerBell ON, reciter_only mic default
  const group = resolveRoomProfile({ sessionType: 'group_circle', planKey: 'focused', rosterCount: 4 });
  assert.equal(group.profileKey, 'group_focused');
  assert.equal(group.features.turnQueue, true);
  assert.equal(group.features.handRaise, true);
  assert.equal(group.features.listenerBell, true);
  assert.equal(group.features.defaultMicPolicy, 'reciter_only');

  // 5. Trial assessment: placement ON, hifzVeil OFF, games OFF
  const trial = resolveRoomProfile({ sessionType: 'trial' });
  assert.equal(trial.profileKey, 'trial');
  assert.deepEqual(trial.steps, ['welcome', 'reading_check', 'hifz_tajweed_check', 'placement']);
  assert.equal(trial.features.trialPlacement, true);
  assert.equal(trial.features.hifzVeil, false);
  assert.equal(trial.features.games, false);

  // 6. Teacher training room
  const training = resolveRoomProfile({ isTrainingRoom: true });
  assert.equal(training.profileKey, 'teacher_training');
  assert.deepEqual(training.steps, [
    'summon_welcome',
    'tools_walkthrough',
    'practice_handoff',
    'readiness_signoff',
  ]);
  assert.equal(training.features.trainingControls, true);

  // Surah page lookup
  assert.equal(resolvePageFromSurahNameOrNumber('سورة الملك')?.page, 562);
  assert.equal(resolvePageFromSurahNameOrNumber('الملك')?.page, 562);
  assert.equal(resolvePageFromSurahNameOrNumber(18)?.page, 293);
  assert.equal(getSurahForPageBackend(562).id, 67);
});

test('classroomStateService workflow state machine transitions steps and preserves family open-mic policy', () => {
  const famInitial = buildInitialClassroomState({
    sessionType: 'group_circle',
    profileKey: 'family_mini',
    initialPage: 293,
  });
  assert.equal(famInitial.workflow.profileKey, 'family_mini');
  assert.equal(famInitial.workflow.activeStepId, 'opening');
  assert.equal(famInitial.controls.micPolicy, 'open');
  assert.equal(famInitial.mushaf.page, 293);
  assert.equal(famInitial.mushaf.surahNumber, 18);

  const step2 = applyHostStatePatch(
    famInitial,
    { workflow: { nextStep: true } },
    { sessionType: 'group_circle', profileKey: 'family_mini' }
  );
  assert.equal(step2.workflow.activeStepId, 'sibling_turns');
  assert.deepEqual(step2.workflow.completedStepIds, ['opening']);

  const events = diffClassroomAuditEvents(famInitial, step2);
  assert.equal(events.some((e) => e.action === 'workflow_step_changed'), true);

  // Invalid step for profile is ignored safely
  const ignored = applyHostStatePatch(
    step2,
    { workflow: { setStepId: 'non_existent_step' } },
    { sessionType: 'group_circle', profileKey: 'family_mini' }
  );
  assert.equal(ignored.workflow.activeStepId, 'sibling_turns');

  // Direct jump to harvest marks current step completed
  const jumped = applyHostStatePatch(
    step2,
    { workflow: { setStepId: 'harvest' } },
    { sessionType: 'group_circle', profileKey: 'family_mini' }
  );
  assert.equal(jumped.workflow.activeStepId, 'harvest');
  assert.equal(jumped.workflow.completedStepIds.includes('sibling_turns'), true);

  // Step helpers
  assert.equal(getProfileSteps('trial').length, 4);
  assert.equal(nextStepId('trial', 'welcome'), 'reading_check');
  assert.equal(prevStepId('trial', 'reading_check'), 'welcome');
});

test('classroomStateService updatedAtMs advances when the server clock stalls or moves backward', () => {
  const originalNow = Date.now;
  try {
    Date.now = () => 500;
    const first = applyHostStatePatch({ updatedAtMs: 500 }, { mushaf: { page: 2 } });
    assert.equal(first.updatedAtMs, 501);

    Date.now = () => 400;
    const second = applyHostStatePatch(first, { mushaf: { page: 3 } });
    assert.equal(second.updatedAtMs, 502);
  } finally {
    Date.now = originalNow;
  }
});

test('HTTP /api/live/sessions/:roomId/state hydrates plan profile, auto-resume memory, and enforces 403 RBAC on workflow patches', async (t) => {
  const origTeacherFindOne = Teacher.findOne;
  const origSessionFindById = Session.findById;
  const origSessionFindOne = Session.findOne;
  const origSubFind = StudentSubscription.find;
  const origMushafFindOne = MushafProgress.findOne;
  const origGuardianFindOne = Guardian.findOne;
  const origLiveFindOne = LiveSession.findOne;
  const origLiveCreate = LiveSession.create;
  const origLiveUpdateOne = LiveSession.updateOne;
  const origUserFindById = User.findById;
  const origUserFind = User.find;

  const ids = {
    teacherUser: oid(),
    teacher: oid(),
    child1: oid(),
    child2: oid(),
    guardian: oid(),
    session: oid(),
  };

  const users = {
    teacher: { _id: ids.teacherUser, id: ids.teacherUser, email: 'tfam@example.test', role: 'teacher' },
    child1: { _id: ids.child1, id: ids.child1, email: 'c1@example.test', role: 'student' },
    guardian: { _id: ids.guardian, id: ids.guardian, email: 'gfam@example.test', role: 'guardian' },
  };

  let storedLiveDoc = null;

  Teacher.findOne = (filter = {}) =>
    String(filter.user) === ids.teacherUser
      ? q({ _id: ids.teacher, user: ids.teacherUser, status: 'approved', isVerified: true })
      : q(null);

  Session.findById = (id) =>
    q(
      String(id) === ids.session
        ? {
            _id: ids.session,
            type: 'group_circle',
            teacher: ids.teacher,
            attendance: [{ student: ids.child1, status: 'confirmed' }, { student: ids.child2, status: 'confirmed' }],
            status: 'accepted',
            scheduledAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
            duration: 45,
          }
        : null
    );

  // Previous completed session for auto-resume memory
  Session.findOne = (filter = {}) => {
    if (filter && filter.status === 'completed') {
      return q({
        teacherEvaluation: {
          surahRecited: 'سورة الملك',
          fromAyah: 1,
          toAyah: 15,
          nextHomework: 'مراجعة سورة الملك الآيات 1-15',
        },
        studentReports: [],
      });
    }
    return q(null);
  };

  StudentSubscription.find = () => q([{ student: ids.child1, planKey: 'mini', familyBundleId: oid() }]);
  MushafProgress.findOne = () =>
    q({
      annotations: [
        { surahNumber: 67, surahName: 'سورة الملك', ayahNumber: 4, resolved: false },
        { surahNumber: 67, surahName: 'سورة الملك', ayahNumber: 8, resolved: true },
      ],
    });
  Guardian.findOne = (filter = {}) =>
    String(filter.user) === ids.guardian
      ? q({ user: ids.guardian, isActive: true, children: [{ student: ids.child1 }, { student: ids.child2 }] })
      : q(null);

  LiveSession.findOne = (filter = {}) => {
    if (storedLiveDoc && (filter.roomId === storedLiveDoc.roomId || String(filter.session) === ids.session)) {
      return q(storedLiveDoc);
    }
    return q(null);
  };
  LiveSession.create = async (payload) => {
    storedLiveDoc = { _id: oid(), ...payload };
    return storedLiveDoc;
  };
  LiveSession.updateOne = async (_filter, update) => {
    if (storedLiveDoc && update?.$set?.classroomState) {
      storedLiveDoc.classroomState = update.$set.classroomState;
    }
    return { acknowledged: true, modifiedCount: 1 };
  };

  User.findById = (id) => {
    const sid = String(id);
    if (sid === ids.teacherUser) return q({ _id: ids.teacherUser, name: 'الشيخ محمود', role: 'teacher', isActive: true });
    if (sid === ids.child1) return q({ _id: ids.child1, name: 'سارة', role: 'student', preferredTrack: 'memorization', isActive: true });
    if (sid === ids.child2) return q({ _id: ids.child2, name: 'يوسف', role: 'student', preferredTrack: 'kids_foundation', isActive: true });
    if (sid === ids.guardian) return q({ _id: ids.guardian, name: 'والد سارة', role: 'guardian', isActive: true });
    return q(null);
  };
  User.find = () =>
    q([
      { _id: ids.child1, name: 'سارة' },
      { _id: ids.child2, name: 'يوسف' },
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
    Session.findOne = origSessionFindOne;
    StudentSubscription.find = origSubFind;
    MushafProgress.findOne = origMushafFindOne;
    Guardian.findOne = origGuardianFindOne;
    LiveSession.findOne = origLiveFindOne;
    LiveSession.create = origLiveCreate;
    LiveSession.updateOne = origLiveUpdateOne;
    User.findById = origUserFindById;
    User.find = origUserFind;
    mongoose.connection.readyState = originalReadyState;
    delete require.cache[require.resolve('../routes/live')];
  });

  const base = 'http://127.0.0.1:' + server.address().port;
  const req = async (method, urlPath, user, body) => {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + generateAccessToken(user),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };

  // 1. Initial GET /state provisions the room with family_mini profile & auto-resumed Mushaf page 562!
  const roomName = `session_${ids.session}`;
  const teacherState = await req('GET', `/api/live/sessions/${roomName}/state`, users.teacher);
  assert.equal(teacherState.status, 200);
  assert.equal(teacherState.data.sessionContext.planKey, 'mini');
  assert.equal(teacherState.data.sessionContext.isFamilyBundle, true);
  assert.equal(teacherState.data.sessionContext.roomProfile.profileKey, 'family_mini');
  assert.equal(teacherState.data.sessionContext.resumeMemory.page, 562);
  assert.equal(teacherState.data.sessionContext.resumeMemory.openMistakesCount, 1);
  assert.equal(teacherState.data.classroomState.mushaf.page, 562);
  assert.equal(teacherState.data.classroomState.workflow.profileKey, 'family_mini');
  assert.equal(teacherState.data.classroomState.workflow.activeStepId, 'opening');
  assert.equal(teacherState.data.classroomState.controls.micPolicy, 'open');

  // 2. Host advances workflow step -> sibling_turns
  const hostAdvance = await req('PATCH', `/api/live/sessions/${roomName}/state`, users.teacher, {
    workflow: { nextStep: true },
  });
  assert.equal(hostAdvance.status, 200);
  assert.equal(hostAdvance.data.classroomState.workflow.activeStepId, 'sibling_turns');
  assert.deepEqual(hostAdvance.data.classroomState.workflow.completedStepIds, ['opening']);

  // 2b. US-018: a targeted whiteboard stamp for an unknown/stale board returns 409 and never leaks to the main board
  const invalidBoardStamp = await req('PATCH', `/api/live/sessions/${roomName}/state`, users.teacher, {
    whiteboard: {
      featuredStudentId: 'unknown-student',
      targetStudentBoardId: 'unknown-student',
      addStamp: { id: 'sp_bad_target', glyph: 'َ', x: 120, y: 140, colorKey: 'madd' },
    },
  });
  assert.equal(invalidBoardStamp.status, 409);
  assert.equal(invalidBoardStamp.data.code, 'INVALID_WHITEBOARD_TARGET');
  const afterInvalidBoardStamp = await req('GET', `/api/live/sessions/${roomName}/state`, users.teacher);
  assert.equal(afterInvalidBoardStamp.status, 200);
  assert.deepEqual(afterInvalidBoardStamp.data.classroomState.whiteboard.stamps, []);
  assert.equal(afterInvalidBoardStamp.data.classroomState.whiteboard.featuredStudentId, '');

  // 3. Student & Guardian observer cannot mutate workflow (HTTP 403 RBAC)
  const studentPatch = await req('PATCH', `/api/live/sessions/${roomName}/state`, users.child1, {
    workflow: { setStepId: 'harvest' },
  });
  assert.equal(studentPatch.status, 403);

  const guardianPatch = await req('PATCH', `/api/live/sessions/${roomName}/state`, users.guardian, {
    workflow: { nextStep: true },
  });
  assert.equal(guardianPatch.status, 403);

  // 4. Guardian observer still reads synced workflow step cleanly
  const guardianRead = await req('GET', `/api/live/sessions/${roomName}/state`, users.guardian);
  assert.equal(guardianRead.status, 200);
  assert.equal(guardianRead.data.classroomState.workflow.activeStepId, 'sibling_turns');
});

test('All 9 locales define live.workflow and all new LiveRoom components have 0 hardcoded Arabic literals', () => {
  const repoRoot = path.resolve(__dirname, '../..');
  const locales = ['ar', 'en', 'fr', 'de', 'tr', 'ur', 'id', 'ms', 'ku'];
  for (const loc of locales) {
    const content = fs.readFileSync(path.join(repoRoot, `src/i18n/${loc}.js`), 'utf8');
    assert.match(content, /workflow:\s*\{/, `Missing live.workflow in src/i18n/${loc}.js`);
    assert.match(content, /submitHarvestBtn:/, `Missing submitHarvestBtn in src/i18n/${loc}.js`);
    assert.match(content, /sibling_turns:/, `Missing sibling_turns step in src/i18n/${loc}.js`);
  }

  const newComponents = [
    'src/pages/LiveRoom/ClassroomWorkflowBar.jsx',
    'src/pages/LiveRoom/ClassroomActionDrawer.jsx',
    'src/pages/LiveRoom/InRoomHarvestCard.jsx',
  ];
  const arabicStringLiteral = /(['"])(?:(?!\1)[^\n\\]|\\.)*[\u0600-\u06FF](?:(?!\1)[^\n\\]|\\.)*\1/;
  for (const rel of newComponents) {
    const src = fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    assert.match(src, /useI18n/, `${rel} must use useI18n`);
    assert.equal(arabicStringLiteral.test(src), false, `${rel} must contain 0 hardcoded Arabic string literals`);
  }
});
