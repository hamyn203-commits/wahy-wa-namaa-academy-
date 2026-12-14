'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.NODE_ENV = 'development';
process.env.DISABLE_RATE_LIMIT = 'true';

const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const TeacherTask = require('../models/TeacherTask');
const Teacher = require('../models/Teacher');
const Notification = require('../models/Notification');
const { generateAccessToken } = require('../middleware/auth');

mongoose.connection.readyState = 1;

function makeQuery(value) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    catch(reject) { return Promise.resolve(value).catch(reject); },
  };
  return q;
}

// Valid minimal 44-byte WAV header + 0 data bytes (passes RIFF/WAVE magic byte validation)
const VALID_WAV_BUFFER = Buffer.from(
  '524946462400000057415645666d74201000000001000100401f0000803e0000020010006461746100000000',
  'hex',
);

const guardianId = new mongoose.Types.ObjectId().toString();
const restrictedGuardianId = new mongoose.Types.ObjectId().toString();
const strangerGuardianId = new mongoose.Types.ObjectId().toString();
const minorChildId = new mongoose.Types.ObjectId().toString();
const adultChildId = new mongoose.Types.ObjectId().toString();
const teacherUserId = new mongoose.Types.ObjectId().toString();
const teacherProfileId = new mongoose.Types.ObjectId().toString();

const minorTaskId = new mongoose.Types.ObjectId().toString();
const adultTaskId = new mongoose.Types.ObjectId().toString();
const minorDeleteTaskId = new mongoose.Types.ObjectId().toString();
const adultDeleteTaskId = new mongoose.Types.ObjectId().toString();

const guardianUser = { _id: guardianId, id: guardianId, name: 'أبو عمر', role: 'guardian', isActive: true };
const restrictedGuardianUser = { _id: restrictedGuardianId, id: restrictedGuardianId, name: 'ولي أمر مقيد', role: 'guardian', isActive: true };
const strangerGuardianUser = { _id: strangerGuardianId, id: strangerGuardianId, name: 'ولي أمر غير مرتبط', role: 'guardian', isActive: true };

const minorChild = {
  _id: minorChildId, id: minorChildId, name: 'عمر الصغير',
  email: `child.${guardianId}.abc123@family.wahywanamaa.local`,
  role: 'student', isActive: true, isManagedChild: true, managedByGuardian: guardianId, age: 8,
};
const adultChild = {
  _id: adultChildId, id: adultChildId, name: 'يوسف البالغ',
  email: 'youssef.adult@example.com',
  role: 'student', isActive: true, isManagedChild: false, age: 22,
};

const usersById = new Map([
  [guardianId, guardianUser],
  [restrictedGuardianId, restrictedGuardianUser],
  [strangerGuardianId, strangerGuardianUser],
  [minorChildId, minorChild],
  [adultChildId, adultChild],
]);

const stubs = [];
const createdFiles = [];
function patch(target, key, impl) {
  stubs.push({ target, key, original: target[key] });
  target[key] = impl;
}

let server = null;
let baseUrl = '';
let savedMinorTask = null;
let minorDeleteTask = null;
let adultDeleteTask = null;

before(async () => {
  const feedbackDir = path.resolve(process.cwd(), 'uploads', 'teacher-feedback-audio');
  const homeworkDir = path.resolve(process.cwd(), 'uploads', 'homework');
  fs.mkdirSync(feedbackDir, { recursive: true });
  fs.mkdirSync(homeworkDir, { recursive: true });

  const stamp = Date.now();
  const feedbackAudioPath = path.join(feedbackDir, `sprint1-feedback-${stamp}.wav`);
  const minorSubPath = path.join(homeworkDir, `sprint1-minor-del-${stamp}.wav`);
  const adultSubPath = path.join(homeworkDir, `sprint1-adult-del-${stamp}.wav`);
  fs.writeFileSync(feedbackAudioPath, VALID_WAV_BUFFER);
  fs.writeFileSync(minorSubPath, VALID_WAV_BUFFER);
  fs.writeFileSync(adultSubPath, VALID_WAV_BUFFER);
  createdFiles.push(feedbackAudioPath, minorSubPath, adultSubPath);

  savedMinorTask = {
    _id: minorTaskId, student: minorChildId, teacher: teacherProfileId,
    title: 'تسميع سورة الضحى', status: 'pending', submissionFile: '',
    teacherFeedbackAudio: feedbackAudioPath, hasTeacherFeedbackAudio: true,
    async save() { return this; },
  };
  const adultTask = {
    _id: adultTaskId, student: adultChildId, teacher: teacherProfileId,
    title: 'تسميع سورة الملك', status: 'pending', submissionFile: '',
    teacherFeedbackAudio: feedbackAudioPath, hasTeacherFeedbackAudio: true,
    async save() { return this; },
  };
  minorDeleteTask = {
    _id: minorDeleteTaskId, student: minorChildId, teacher: teacherProfileId,
    title: 'تسميع سورة الشرح', status: 'submitted', submissionFile: minorSubPath,
    async save() { return this; },
  };
  adultDeleteTask = {
    _id: adultDeleteTaskId, student: adultChildId, teacher: teacherProfileId,
    title: 'تسميع سورة القلم', status: 'submitted', submissionFile: adultSubPath,
    async save() { return this; },
  };

  const tasksById = new Map([
    [minorTaskId, savedMinorTask],
    [adultTaskId, adultTask],
    [minorDeleteTaskId, minorDeleteTask],
    [adultDeleteTaskId, adultDeleteTask],
  ]);

  patch(User, 'findById', (id) => makeQuery(usersById.get(String(id)) || null));
  patch(User, 'findOne', (filter = {}) => makeQuery(filter._id ? (usersById.get(String(filter._id)) || null) : null));

  patch(Guardian, 'findOne', (filter = {}) => {
    const uid = String(filter.user || '');
    const wantedChild = filter['children.student'] ? String(filter['children.student']) : '';
    let doc = null;
    if (uid === guardianId) {
      doc = {
        _id: 'g-primary', user: guardianId, isActive: true,
        children: [
          { student: minorChildId, relationship: 'father', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true } },
          { student: adultChildId, relationship: 'father', permissions: { viewAttendance: true, viewProgress: true, viewGrades: true } },
        ],
      };
    } else if (uid === restrictedGuardianId) {
      doc = {
        _id: 'g-restricted', user: restrictedGuardianId, isActive: true,
        children: [{ student: minorChildId, relationship: 'guardian', permissions: { viewAttendance: true, viewProgress: false, viewGrades: false } }],
      };
    } else if (uid === strangerGuardianId) {
      doc = { _id: 'g-stranger', user: strangerGuardianId, isActive: true, children: [] };
    }
    if (doc && wantedChild && !doc.children.some((c) => String(c.student) === wantedChild)) {
      doc = null;
    }
    return makeQuery(doc);
  });
  patch(Guardian, 'find', () => makeQuery([{ user: guardianId }]));

  patch(TeacherTask, 'findById', (id) => makeQuery(tasksById.get(String(id)) || null));
  patch(TeacherTask, 'findOne', (filter = {}) => {
    const task = tasksById.get(String(filter._id || ''));
    if (task && (!filter.student || String(task.student) === String(filter.student))) return makeQuery(task);
    return makeQuery(null);
  });
  patch(Teacher, 'findById', () => makeQuery({ _id: teacherProfileId, user: teacherUserId }));
  patch(Notification, 'create', async (payload) => ({ _id: 'notif-hw', ...payload }));
  patch(Notification, 'createAndSend', async (_userId, payload) => ({ _id: 'notif-hw', ...payload }));

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const { target, key, original } of stubs.reverse()) target[key] = original;
  for (const filePath of createdFiles) {
    try { fs.unlinkSync(filePath); } catch { /* already deleted */ }
  }
  if (server) await new Promise((resolve) => server.close(resolve));
});

function tokenFor(user) {
  return generateAccessToken({ _id: user._id, id: user._id, role: user.role, name: user.name });
}

test('GET /api/homework/tasks/:id/feedback-audio enforces guardian viewProgress RBAC and student access', async () => {
  const allowedRes = await fetch(`${baseUrl}/api/homework/tasks/${minorTaskId}/feedback-audio`, {
    headers: { Authorization: `Bearer ${tokenFor(guardianUser)}` },
  });
  assert.equal(allowedRes.status, 200);
  assert.equal(Buffer.from(await allowedRes.arrayBuffer()).subarray(0, 4).toString('ascii'), 'RIFF');

  const studentRes = await fetch(`${baseUrl}/api/homework/tasks/${minorTaskId}/feedback-audio`, {
    headers: { Authorization: `Bearer ${tokenFor(minorChild)}` },
  });
  assert.equal(studentRes.status, 200);

  const restrictedRes = await fetch(`${baseUrl}/api/homework/tasks/${minorTaskId}/feedback-audio`, {
    headers: { Authorization: `Bearer ${tokenFor(restrictedGuardianUser)}` },
  });
  assert.equal(restrictedRes.status, 403);

  const strangerRes = await fetch(`${baseUrl}/api/homework/tasks/${minorTaskId}/feedback-audio`, {
    headers: { Authorization: `Bearer ${tokenFor(strangerGuardianUser)}` },
  });
  assert.equal(strangerRes.status, 403);
});

test('POST /api/homework/:id/submit enforces minor safeguarding for guardians', async () => {
  const adultForm = new FormData();
  adultForm.append('studentId', adultChildId);
  adultForm.append('submission', new Blob([VALID_WAV_BUFFER], { type: 'audio/wav' }), 'recitation.wav');
  const adultRes = await fetch(`${baseUrl}/api/homework/${adultTaskId}/submit`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokenFor(guardianUser)}` }, body: adultForm,
  });
  assert.equal(adultRes.status, 403);
  assert.equal((await adultRes.json()).code, 'HOMEWORK_ADULT_NOT_ALLOWED');

  const strangerForm = new FormData();
  strangerForm.append('studentId', minorChildId);
  strangerForm.append('submission', new Blob([VALID_WAV_BUFFER], { type: 'audio/wav' }), 'recitation.wav');
  const strangerRes = await fetch(`${baseUrl}/api/homework/${minorTaskId}/submit`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokenFor(strangerGuardianUser)}` }, body: strangerForm,
  });
  assert.equal(strangerRes.status, 403);
  assert.equal((await strangerRes.json()).code, 'CHILD_NOT_LINKED');

  const minorForm = new FormData();
  minorForm.append('studentId', minorChildId);
  minorForm.append('submission', new Blob([VALID_WAV_BUFFER], { type: 'audio/wav' }), 'recitation.wav');
  const minorRes = await fetch(`${baseUrl}/api/homework/${minorTaskId}/submit`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokenFor(guardianUser)}` }, body: minorForm,
  });
  const minorJson = await minorRes.json();
  assert.equal(minorRes.status, 200);
  assert.equal(minorJson.success, true);
  assert.equal(savedMinorTask.status, 'submitted');
  assert.ok(savedMinorTask.submissionFile);
  createdFiles.push(savedMinorTask.submissionFile);
});

test('DELETE /api/homework/tasks/:id/submission allows linked minor guardian and blocks adult/stranger guardians', async () => {
  const adultDelRes = await fetch(`${baseUrl}/api/homework/tasks/${adultDeleteTaskId}/submission`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${tokenFor(guardianUser)}` },
  });
  assert.equal(adultDelRes.status, 403);
  assert.equal(adultDeleteTask.status, 'submitted');
  assert.ok(adultDeleteTask.submissionFile);

  const strangerDelRes = await fetch(`${baseUrl}/api/homework/tasks/${minorDeleteTaskId}/submission`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${tokenFor(strangerGuardianUser)}` },
  });
  assert.equal(strangerDelRes.status, 403);
  assert.equal(minorDeleteTask.status, 'submitted');
  assert.ok(minorDeleteTask.submissionFile);

  const deletedPath = minorDeleteTask.submissionFile;
  const minorDelRes = await fetch(`${baseUrl}/api/homework/tasks/${minorDeleteTaskId}/submission`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${tokenFor(guardianUser)}` },
  });
  const minorDelJson = await minorDelRes.json();
  assert.equal(minorDelRes.status, 200);
  assert.equal(minorDelJson.success, true);
  assert.equal(minorDeleteTask.status, 'pending');
  assert.equal(minorDeleteTask.submissionFile, '');
  assert.equal(fs.existsSync(deletedPath), false);
});

test('src/utils/audioRecorder.js normalizes iOS Safari mp4 and codecs metadata accurately', async () => {
  const modUrl = pathToFileURL(path.resolve(__dirname, '../../src/utils/audioRecorder.js')).href;
  const { pickPreferredRecorderMime, resolveAudioFileMetadata } = await import(modUrl);

  assert.deepEqual(resolveAudioFileMetadata({ type: 'audio/mp4;codecs=mp4a.40.2' }), { mime: 'audio/mp4', ext: 'm4a' });
  assert.deepEqual(resolveAudioFileMetadata({ type: 'audio/webm;codecs=opus' }), { mime: 'audio/webm', ext: 'webm' });
  assert.deepEqual(resolveAudioFileMetadata({ type: 'audio/ogg;codecs=opus' }), { mime: 'audio/ogg', ext: 'ogg' });
  assert.deepEqual(resolveAudioFileMetadata({ type: 'audio/x-m4a' }), { mime: 'audio/x-m4a', ext: 'm4a' });
  assert.deepEqual(resolveAudioFileMetadata({}), { mime: 'audio/webm', ext: 'webm' });

  const originalMR = global.MediaRecorder;
  try {
    delete global.MediaRecorder;
    assert.equal(pickPreferredRecorderMime(), '');
    global.MediaRecorder = { isTypeSupported: (type) => type === 'audio/mp4' };
    assert.equal(pickPreferredRecorderMime(), 'audio/mp4');
  } finally {
    if (originalMR === undefined) delete global.MediaRecorder;
    else global.MediaRecorder = originalMR;
  }
});

test('src/utils/childDisplay.js maps avatars and localizes student levels', async () => {
  const modUrl = pathToFileURL(path.resolve(__dirname, '../../src/utils/childDisplay.js')).href;
  const { AVATAR_EMOJI_MAP, getAvatarEmoji, formatStudentLevel } = await import(modUrl);

  assert.equal(AVATAR_EMOJI_MAP.rocket, '🚀');
  assert.equal(Object.keys(AVATAR_EMOJI_MAP).length, 10);
  assert.equal(getAvatarEmoji('crown', 'ع'), '👑');
  assert.equal(getAvatarEmoji('unknown', 'ع'), 'ع');
  assert.equal(getAvatarEmoji('', ''), '⭐');

  assert.equal(formatStudentLevel('beginner', 'ar'), 'مبتدئ');
  assert.equal(formatStudentLevel('intermediate', 'ar-EG'), 'متوسط');
  assert.equal(formatStudentLevel('advanced', 'en'), 'Advanced');
  assert.equal(formatStudentLevel('ijazah', 'ar'), 'مجاز');
  assert.equal(formatStudentLevel('مبتدئ', 'en'), 'Beginner');
  assert.equal(formatStudentLevel('', 'ar'), 'غير محدد');
  assert.equal(formatStudentLevel('', 'en'), 'Unspecified');
});
