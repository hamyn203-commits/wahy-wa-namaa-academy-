import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const surahs = require('../.tmp-test-build/lib/surahs.js');
const contracts = require('../.tmp-test-build/lib/contracts.js');

test('Quran catalog has 114 surahs totaling canonical 6,236 ayahs and Surah 41 = 54', () => {
  assert.equal(surahs.SURAHS.length, 114);
  assert.equal(surahs.JUZ_CATALOG.length, 30);

  const totalAyahs = surahs.SURAHS.reduce((sum, s) => sum + s.ayahs, 0);
  assert.equal(totalAyahs, 6236);

  const fussilat = surahs.SURAHS.find((s) => s.number === 41);
  assert.ok(fussilat);
  assert.equal(fussilat.nameAr, 'فصلت');
  assert.equal(fussilat.ayahs, 54);
});

test('Profile hydration and nested change payload match backend/services/teacherProfileChange.js', () => {
  const form = contracts.hydrateTeacherProfileForm(
    {
      _id: 't1',
      user: { name: 'الشيخ يوسف', bio: 'حافظ ومجاز بالقراءات العشر' },
      personalInfo: { fullName: 'الشيخ يوسف أحمد', city: 'القاهرة' },
      academicInfo: { university: 'الأزهر', faculty: 'أصول الدين', qualification: 'ليسانس' },
      quranInfo: { teachingExperience: 9, numberOfIjazat: 3 },
    },
    'fallback',
    ''
  );
  assert.equal(form.experience, '9');
  assert.equal(form.ijazat, '3');
  assert.equal(form.bio, 'حافظ ومجاز بالقراءات العشر');

  const payload = contracts.buildProfileChangePayload(
    { ...form, experience: '١٢', ijazat: '٤' },
    { profilePhoto: { url: 'https://blob.example/p.jpg' } }
  );
  assert.equal(payload.changes.personalInfo.fullName, 'الشيخ يوسف أحمد');
  assert.equal(payload.changes.quranInfo.teachingExperience, 12);
  assert.equal(payload.changes.quranInfo.numberOfIjazat, 4);
  assert.equal(payload.changes.user.bio, 'حافظ ومجاز بالقراءات العشر');
  assert.equal(payload.media.profilePhoto.url, 'https://blob.example/p.jpg');
});

test('normalizeStudentSummary maps actual backend /students/:id/summary contract including T08 guardian', () => {
  const normalized = contracts.normalizeStudentSummary({
    student: { _id: 's1', name: 'عمر', isManagedChild: true, age: 9 },
    guardian: { userId: 'g1', name: 'والد عمر' },
    circles: [{ _id: 'c1', name: 'حلقة الفجر' }],
    summary: { completedSessions: 14, upcomingSessions: 2, pendingHomework: 1, submittedHomework: 3 },
    quranSummary: {
      avgMemorizationOutOf5: 4.8,
      avgTajweedOutOf5: 4.5,
      recitedSurahs: ['سورة الملك', 'سورة القلم'],
      lastRecitation: { surahRecited: 'سورة الملك', fromAyah: 1, toAyah: 15 },
    },
    sessions: [{ _id: 'sess1', type: 'regular', status: 'completed', scheduledAt: '2026-01-01T10:00:00Z' }],
    tasks: [],
  });

  assert.equal(normalized.completedSessions, 14);
  assert.equal(normalized.upcomingSessions, 2);
  assert.equal(normalized.pendingHomework, 1);
  assert.equal(normalized.submittedHomework, 3);
  assert.equal(normalized.avgMemorization, 4.8);
  assert.equal(normalized.avgTajweed, 4.5);
  assert.equal(normalized.currentSurah, 'سورة الملك');
  assert.equal(normalized.guardian.userId, 'g1');
  assert.equal(normalized.sessions.length, 1);
});

test('formatAiCopilotOutput cleanly renders all 4 AI endpoints without raw JSON or [object Object]', () => {
  const hwOut = contracts.formatAiCopilotOutput(
    'homework',
    {
      assignments: [
        { title: { ar: 'تسميع سورة الملك', en: 'Recite Al-Mulk' }, description: { ar: 'الآيات 1-10', en: 'Ayahs 1-10' }, type: 'recitation' },
      ],
    },
    'ar'
  );
  assert.match(hwOut, /تسميع سورة الملك/);
  assert.doesNotMatch(hwOut, /\[object Object\]|\{"/);

  const examOut = contracts.formatAiCopilotOutput(
    'exam',
    {
      questions: [
        {
          question: { ar: 'ما حكم النون الساكنة؟', en: 'What is the Noon rule?' },
          options: [
            { text: { ar: 'إخفاء حقيقي', en: 'Ikhfa' }, isCorrect: true },
            { text: { ar: 'إظهار', en: 'Izhar' }, isCorrect: false },
          ],
        },
      ],
    },
    'ar'
  );
  assert.match(examOut, /إخفاء حقيقي ✓/);
  assert.doesNotMatch(examOut, /\[object Object\]|\{"/);

  const reportOut = contracts.formatAiCopilotOutput(
    'report',
    {
      windowDays: 30,
      counts: { sessionsAttended: 8, sessionsEvaluated: 8, tasksCompleted: 6, tasksAssigned: 7 },
      summary: { attendance: 100, homeworkCompletion: 86, averageScore: 94, progress: 40 },
      note: 'أداء مميز ومستمر.',
    },
    'ar',
    'عمر'
  );
  assert.match(reportOut, /عمر/);
  assert.match(reportOut, /100%/);
  assert.doesNotMatch(reportOut, /\[object Object\]|\{"/);

  const assistantOut = contracts.formatAiCopilotOutput(
    'assistant',
    { lessonPlan: 'ابدأ بمراجعة سورة القلم ثم تثبيت أحكام المد.' },
    'ar'
  );
  assert.match(assistantOut, /أحكام المد/);
});

test('Trial level and track options match backend Mongoose schema enums', () => {
  assert.deepEqual(
    contracts.TRIAL_LEVEL_OPTIONS.map((o) => o.value),
    ['beginner', 'intermediate', 'advanced', 'ijazah']
  );
  assert.deepEqual(
    contracts.TRIAL_TRACK_OPTIONS.map((o) => o.value),
    ['memorization', 'tajweed_ijazah', 'kids_foundation']
  );
  assert.equal(contracts.normalizeTrialTrack('tajweed'), 'tajweed_ijazah');
  assert.equal(contracts.normalizeTrialTrack('arabic'), 'kids_foundation');
});

test('validatePayoutSubmission enforces bounds, decimals, Arabic digits, and method details', () => {
  const tooLow = contracts.validatePayoutSubmission({
    rawAmount: '50',
    currency: 'EGP',
    available: 500,
    minPayout: 100,
    payoutMethod: 'vodafone_cash',
    phone: '01012345678',
    ipaAddress: '',
    bankName: '',
    bankAccountNumber: '',
    paypalEmail: '',
    locale: 'ar',
  });
  assert.equal(tooLow.valid, false);

  const overAvail = contracts.validatePayoutSubmission({
    rawAmount: '600',
    currency: 'EGP',
    available: 500,
    minPayout: 100,
    payoutMethod: 'vodafone_cash',
    phone: '01012345678',
    ipaAddress: '',
    bankName: '',
    bankAccountNumber: '',
    paypalEmail: '',
    locale: 'ar',
  });
  assert.equal(overAvail.valid, false);

  const okArabicDigits = contracts.validatePayoutSubmission({
    rawAmount: '٢٥٠.٥٠',
    currency: 'EGP',
    available: 500,
    minPayout: 100,
    payoutMethod: 'vodafone_cash',
    phone: '٠١٠١٢٣٤٥٦٧٨',
    ipaAddress: '',
    bankName: '',
    bankAccountNumber: '',
    paypalEmail: '',
    locale: 'ar',
  });
  assert.equal(okArabicDigits.valid, true);
  assert.equal(okArabicDigits.amount, 250.5);
  assert.equal(okArabicDigits.payoutDetails.phone, '01012345678');
});

test('validateAvailabilitySlots and suggestNextSlot reject overlaps/bad formats and avoid duplicates', () => {
  const suggested = contracts.suggestNextSlot([{ startTime: '16:00', endTime: '18:00' }]);
  assert.equal(suggested.startTime, '18:00');
  assert.equal(suggested.endTime, '20:00');

  const overlap = contracts.validateAvailabilitySlots({
    monday: [
      { startTime: '16:00', endTime: '18:00' },
      { startTime: '17:30', endTime: '19:00' },
    ],
  });
  assert.equal(overlap.valid, false);

  const inverted = contracts.validateAvailabilitySlots({
    monday: [{ startTime: '20:00', endTime: '18:00' }],
  });
  assert.equal(inverted.valid, false);

  const valid = contracts.validateAvailabilitySlots({
    monday: [{ startTime: '١٦:٠٠', endTime: '١٨:٠٠' }],
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.normalized.monday, [{ startTime: '16:00', endTime: '18:00' }]);
});

test('extractLiveHarvestForEval, normalizeArabicSearch, getNextUpcomingSession, and deep-link routing', () => {
  const harvest = contracts.extractLiveHarvestForEval({
    mushaf: {
      page: 562,
      pinnedMistakes: [{ wordText: 'تَفَاوُتٍ' }],
    },
    engagement: {
      totalStars: 5,
      visitedPages: [562, 563],
      resolvedMistakesCount: 2,
    },
  });
  assert.ok(harvest);
  assert.match(harvest.surahRecited, /سورة الملك/);
  assert.match(harvest.overallNotes, /5/);
  assert.match(harvest.nextHomework, /تَفَاوُتٍ/);

  assert.equal(contracts.normalizeArabicSearch('آل عمران'), contracts.normalizeArabicSearch('ال عمران'));
  assert.equal(contracts.normalizeArabicSearch('البقرة'), contracts.normalizeArabicSearch('البقره'));

  const now = Date.parse('2026-06-01T12:00:00Z');
  const next = contracts.getNextUpcomingSession(
    [
      { _id: 'past', type: 'regular', status: 'accepted', scheduledAt: '2026-06-01T08:00:00Z', duration: 60 },
      { _id: 'soon', type: 'regular', status: 'accepted', scheduledAt: '2026-06-01T13:00:00Z', duration: 45 },
      { _id: 'later', type: 'regular', status: 'accepted', scheduledAt: '2026-06-01T16:00:00Z', duration: 45 },
    ],
    now
  );
  assert.equal(next?._id, 'soon');

  assert.equal(
    contracts.resolveTeacherNotificationRoute({ data: { metadata: { conversationId: 'conv123' } } }),
    '/chat/conv123'
  );
  assert.equal(
    contracts.resolveTeacherNotificationRoute({ type: 'homework-submitted', data: {} }),
    '/(tabs)/homework'
  );
  assert.equal(
    contracts.resolveTeacherNotificationRoute({ type: 'payout-approved', data: {} }),
    '/wallet'
  );
});

test('Wave 5 helpers: prayer windows, date override validation, trial conversion report, and weekly family digest', () => {
  const prayers = contracts.getEstimatedPrayerWindows('Asia/Riyadh');
  assert.equal(prayers.length, 5);
  assert.equal(prayers[0].key, 'fajr');

  const badDate = contracts.validateDateOverrides([{ date: '25-12-2026', unavailable: true, slots: [] }], 'ar');
  assert.equal(badDate.valid, false);

  const okOverride = contracts.validateDateOverrides(
    [{ date: '٢٠٢٦-١٢-٢٥', unavailable: false, note: 'رمضان', slots: [{ startTime: '١٩:٠٠', endTime: '٢١:٠٠' }] }],
    'ar'
  );
  assert.equal(okOverride.valid, true);
  assert.equal(okOverride.normalized[0].date, '2026-12-25');
  assert.deepEqual(okOverride.normalized[0].slots, [{ startTime: '19:00', endTime: '21:00' }]);

  const trialReport = contracts.buildTrialConversionReport({
    studentName: 'عمر',
    teacherName: 'الشيخ أحمد',
    recommendedLevel: 'beginner',
    recommendedTrack: 'kids_foundation',
    surahRecited: 'سورة الفاتحة',
    overallNotes: 'استعداد ممتاز للحفظ',
    nextHomework: 'سورة الإخلاص',
    locale: 'ar',
  });
  assert.match(trialReport, /عمر/);
  assert.match(trialReport, /تأسيس الأطفال/);
  assert.doesNotMatch(trialReport, /undefined/);

  const digest = contracts.buildWeeklyFamilyDigest({
    studentName: 'عمر',
    teacherName: 'الشيخ أحمد',
    locale: 'ar',
    brief: {
      staleSurahs: [],
      tajweedRadar: {
        totalNotes: 1,
        openNotesCount: 0,
        breakdown: {
          memorization: { count: 0, pct: 0 },
          tajweed: { count: 1, pct: 100 },
          tashkeel: { count: 0, pct: 0 },
        },
        topOpenNotes: [],
      },
      homeworkSnapshot: { pendingCount: 0, submittedCount: 0, overdueCount: 0 },
      suggestedWird: {
        newHifz: { ar: 'سورة القلم 1-10', en: 'Al-Qalam 1-10' },
        nearReview: { ar: 'سورة الملك', en: 'Al-Mulk' },
        farReview: { ar: 'جزء عم', en: 'Juz Amma' },
      },
      churnRisk: { level: 'low', score: 0, consecutiveAbsences: 0, overdueTasksCount: 0, daysSinceLastCompleted: 2, reasonsAr: [], reasonsEn: [] },
      weeklyDigest: {
        sessionsCompleted: 3,
        surahsCovered: ['سورة الملك'],
        resolvedMistakesCount: 2,
        completedTasksCount: 2,
        avgScoreOutOf5: 4.8,
      },
    },
  });
  assert.match(digest, /عمر/);
  assert.match(digest, /4\.8 \/ 5/);
  assert.doesNotMatch(digest, /undefined/);
});

test('Wave 6 helpers: Europe/Paris & America/Toronto prayer windows, cross-TZ reschedule resolution, and Circle Queue attendance merge', () => {
  const paris = contracts.getEstimatedPrayerWindows('Europe/Paris');
  const toronto = contracts.getEstimatedPrayerWindows('America/Toronto');
  const cairo = contracts.getEstimatedPrayerWindows('Africa/Cairo');
  assert.equal(paris.length, 5);
  assert.equal(toronto.length, 5);
  assert.notEqual(paris[1].time, cairo[1].time);
  assert.notEqual(toronto[1].time, cairo[1].time);

  // Always prefer teacher slot timezone over student session timezone when provided
  assert.equal(
    contracts.resolveRescheduleTimezone('Africa/Cairo', 'America/New_York'),
    'Africa/Cairo'
  );
  assert.equal(
    contracts.resolveRescheduleTimezone('', 'Asia/Riyadh'),
    'Asia/Riyadh'
  );
  assert.equal(contracts.resolveRescheduleTimezone('', ''), 'Africa/Cairo');

  // Circle Queue students graded without pre-tapping "Attended" must be preserved and flagged for attendance sync
  const merged = contracts.mergeCircleQueueWithAttendance(
    [
      { student: { _id: 's1', name: 'أحمد' }, status: 'attended' },
      { student: { _id: 's2', name: 'يوسف' }, status: 'pending' },
      { student: { _id: 's3', name: 'عمر' }, status: 'pending' },
    ],
    [
      { studentId: 's1', name: 'أحمد', memorizationScore: 5, tajweedScore: 5, notes: 'ممتاز' },
      { studentId: 's2', name: 'يوسف', memorizationScore: 4, tajweedScore: 3, notes: 'راجع الغنة' },
      { studentId: 's3', name: 'عمر', memorizationScore: 1, tajweedScore: 1, skipped: true },
    ]
  );

  assert.equal(merged.length, 2);
  const s1 = merged.find((r) => r.studentId === 's1');
  const s2 = merged.find((r) => r.studentId === 's2');
  assert.equal(s1?.needsAttendanceSync, false);
  assert.equal(s2?.needsAttendanceSync, true);
  assert.equal(s2?.memorizationScore, 4);
  assert.equal(merged.some((r) => r.studentId === 's3'), false);
});

test('Wave 7 helpers: live session clock phases, 4-mode Hifz veil cycle, quick mistake pin, and Qari audio patch', () => {
  const start = Date.parse('2026-12-13T16:00:00Z');
  const normal = contracts.computeLiveSessionClock({
    scheduledAt: '2026-12-13T16:00:00Z',
    durationMinutes: 60,
    enteredAtMs: start,
    nowMs: start + 20 * 60 * 1000,
  });
  assert.equal(normal.phase, 'normal');
  assert.equal(normal.elapsedLabel, '20:00');
  assert.equal(normal.remainingLabel, '40:00');

  const wrapup = contracts.computeLiveSessionClock({
    scheduledAt: '2026-12-13T16:00:00Z',
    durationMinutes: 60,
    enteredAtMs: start,
    nowMs: start + 56 * 60 * 1000,
  });
  assert.equal(wrapup.phase, 'wrapup');
  assert.equal(wrapup.remainingLabel, '04:00');

  const overrun = contracts.computeLiveSessionClock({
    scheduledAt: '2026-12-13T16:00:00Z',
    durationMinutes: 30,
    enteredAtMs: start,
    nowMs: start + 32 * 60 * 1000 + 15 * 1000,
  });
  assert.equal(overrun.phase, 'overrun');
  assert.equal(overrun.overrunSec, 135);
  assert.equal(overrun.remainingLabel, '+02:15');

  // 4-mode Hifz veil cycle including alternating
  assert.equal(contracts.nextHifzVeilMode('none'), 'heads');
  assert.equal(contracts.nextHifzVeilMode('heads'), 'alternating');
  assert.equal(contracts.nextHifzVeilMode('alternating'), 'full');
  assert.equal(contracts.nextHifzVeilMode('full'), 'none');

  assert.equal(contracts.parseAyahFromKey('67:14', 1), 14);
  assert.equal(contracts.parseAyahFromKey('', 3), 3);

  const pinPatch = contracts.buildQuickMistakePinPatch({
    surahNumber: 67,
    surahName: 'سورة الملك',
    ayahNumber: 99,
    maxAyahs: 30,
    type: 'tajweed',
    wordText: 'تَفَاوُتٍ',
    note: 'مد طبيعي',
    studentId: 'stu1',
    studentName: 'عمر',
  });
  assert.equal(pinPatch.pinnedMistake.surahNumber, 67);
  assert.equal(pinPatch.pinnedMistake.ayahNumber, 30);
  assert.equal(pinPatch.pinnedMistake.type, 'tajweed');

  const qariPatch = contracts.buildQariAudioPatch({
    playing: true,
    surah: 67,
    ayah: 3,
    repeat: 2,
    pauseAfterEach: true,
  });
  assert.equal(qariPatch.mushaf.qariAudio.reciter, 'Husary_Muallim_128kbps');
  assert.equal(qariPatch.mushaf.qariAudio.playing, true);
  assert.equal(qariPatch.mushaf.qariAudio.repeat, 2);
});

test('Wave 8 helpers: copyDaySlotsToWeek and Ramadan schedule preset validate cleanly', () => {
  const copied = contracts.copyDaySlotsToWeek([
    { startTime: '16:00', endTime: '19:00' },
  ]);
  assert.equal(Object.keys(copied).length, 7);
  assert.deepEqual(copied.monday, [{ startTime: '16:00', endTime: '19:00' }]);
  assert.deepEqual(copied.friday, [{ startTime: '16:00', endTime: '19:00' }]);
  // Mutating one day must not mutate another (deep copy)
  copied.monday[0].startTime = '17:00';
  assert.equal(copied.tuesday[0].startTime, '16:00');

  const ramadan = contracts.buildRamadanSchedulePreset();
  assert.equal(ramadan.saturday.length, 2);
  assert.equal(ramadan.friday.length, 1);
  const validated = contracts.validateAvailabilitySlots(ramadan, 'ar');
  assert.equal(validated.valid, true);
});

test('Wave 9 helpers: Profile Conversion Coach completeness score and Review category averages', () => {
  const empty = contracts.computeProfileCompleteness({});
  assert.equal(empty.score, 0);
  assert.equal(empty.missingTips[0].key, 'introVideo');

  const full = contracts.computeProfileCompleteness({
    academicInfo: { university: 'الأزهر الشريف' },
    quranInfo: { numberOfIjazat: 2 },
    media: {
      profilePhoto: 'https://cdn.example/p.jpg',
      introductionVideo: 'https://cdn.example/i.mp4',
      recitationVideo: 'https://cdn.example/r.mp4',
      teachingMethodVideo: 'https://cdn.example/t.mp4',
    },
    user: { bio: 'معلم قرآن كريم مجاز بالقراءات العشر وخبرة تزيد عن عشر سنوات في التحفيظ والتجويد' },
  });
  assert.equal(full.score, 100);
  assert.equal(full.missingTips.length, 0);

  const catAvgs = contracts.computeReviewCategoryAverages([
    { categories: { teaching: 5, patience: 4, communication: 5, punctuality: 5 } },
    { categories: { teaching: 4, patience: 5, communication: 3, punctuality: 5 } },
  ]);
  assert.deepEqual(catAvgs, { teaching: 4.5, patience: 4.5, communication: 4, punctuality: 5 });
});

test('Wave 10B helpers: offline queue deduplication, retryable network detection, and FIFO flush', async () => {
  const offlineLogic = require('../.tmp-test-build/lib/offlineQueueLogic.js');

  assert.equal(offlineLogic.isRetryableNetworkError(new Error('Network request failed')), true);
  assert.equal(offlineLogic.isRetryableNetworkError({ status: 503, message: 'Service Unavailable' }), true);
  assert.equal(offlineLogic.isRetryableNetworkError({ status: 403, message: 'Forbidden' }), false);

  let q = [];
  q = offlineLogic.upsertOfflineItem(q, {
    method: 'PUT',
    path: '/api/mushaf-progress/student/s1/khatmah/30',
    body: { status: 'memorized' },
    dedupeKey: 'khatmah:s1:30',
  });
  q = offlineLogic.upsertOfflineItem(q, {
    method: 'PUT',
    path: '/api/mushaf-progress/student/s1/khatmah/30',
    body: { status: 'mastered' },
    dedupeKey: 'khatmah:s1:30',
  });
  q = offlineLogic.upsertOfflineItem(q, {
    method: 'POST',
    path: '/api/mushaf-progress/student/s1/annotations',
    body: { surahNumber: 67, ayahNumber: 1 },
  });
  assert.equal(q.length, 2);
  assert.deepEqual(q[0].body, { status: 'mastered' });

  // First item succeeds, second hits 400 (dropped, not stuck retrying)
  const res1 = await offlineLogic.processOfflineQueue(q, async (item) => {
    if (item.method === 'POST') throw { status: 400, message: 'Bad request' };
  });
  assert.equal(res1.succeeded, 1);
  assert.equal(res1.dropped, 1);
  assert.equal(res1.remaining.length, 0);

  // Network error preserves FIFO order and increments attempt count
  const res2 = await offlineLogic.processOfflineQueue(q, async () => {
    throw new Error('Network request failed');
  });
  assert.equal(res2.succeeded, 0);
  assert.equal(res2.remaining.length, 2);
  assert.equal(res2.remaining[0].attempts, 1);
});

test('Instant Teacher Training Room link parsing & notification invite preservation', () => {
  // Full web HTTPS invite link (with locale prefix)
  assert.deepEqual(
    contracts.parseLiveRoomInviteInput('https://wahywanamaa.com/ar/live/training_ab12cd34?invite=tok_999'),
    { roomId: 'training_ab12cd34', invite: 'tok_999' }
  );

  // Mobile custom-scheme deep link
  assert.deepEqual(
    contracts.parseLiveRoomInviteInput('wahywanamaateacher://live/training_xy89?invite=secret_abc'),
    { roomId: 'training_xy89', invite: 'secret_abc' }
  );

  // Relative path
  assert.deepEqual(
    contracts.parseLiveRoomInviteInput('/live/training_rel01?invite=rel_tok'),
    { roomId: 'training_rel01', invite: 'rel_tok' }
  );

  // Bare roomId without invite
  assert.deepEqual(
    contracts.parseLiveRoomInviteInput('training_bare99'),
    { roomId: 'training_bare99' }
  );

  // Multi-line WhatsApp Arabic greeting message containing the invite URL
  assert.deepEqual(
    contracts.parseLiveRoomInviteInput(
      'السلام عليكم ورحمة الله،\nندعوكم للانضمام الآن لغرفة التدريب:\nhttps://wahywanamaa.com/ar/live/training_wa77?invite=wa_tok_55\nبارك الله فيكم'
    ),
    { roomId: 'training_wa77', invite: 'wa_tok_55' }
  );

  // Rejects invalid / unrelated URLs
  assert.equal(contracts.parseLiveRoomInviteInput('https://evil.example/not-a-room'), null);
  assert.equal(contracts.parseLiveRoomInviteInput('   '), null);

  // Notification deep-link preserves ?invite=...
  assert.equal(
    contracts.resolveTeacherNotificationRoute({
      data: { actionUrl: '/ar/live/training_push123?invite=push_tok_77' },
    }),
    '/live/training_push123?invite=push_tok_77'
  );
});

test('LiveRoom WebView reliability: safe timeout prevents infinite hang and token script scopes strictly to Wahy Wa Namaa origins', async () => {
  // Never-resolving promise must settle cleanly to fallback via withSafeTimeout
  const neverResolves = new Promise(() => {});
  const timedOut = await contracts.withSafeTimeout(neverResolves, 120, 'fallback_ok');
  assert.equal(timedOut, 'fallback_ok');

  // Rejecting promise must settle cleanly to fallback without throwing
  const rejected = await contracts.withSafeTimeout(Promise.reject(new Error('net')), 200, 'recovered');
  assert.equal(rejected, 'recovered');

  // Trusted WebView origins include apex and www HTTPS origins
  const origins = contracts.resolveTrustedWebViewOrigins('https://wahywanamaa.com');
  assert.ok(origins.includes('https://wahywanamaa.com'));
  assert.ok(origins.includes('https://www.wahywanamaa.com'));
  assert.equal(origins.includes('https://evil.example'), false);

  // Injection script includes origin check, sessionStorage token, and optional CustomEvent
  const script = contracts.buildMobileWebViewTokenInjectionScript('aaa.bbb.ccc', 'https://wahywanamaa.com', true);
  assert.match(script, /wwn_mobile_token/);
  assert.match(script, /wwn:mobile-token/);
  assert.match(script, /https:\/\/www\.wahywanamaa\.com/);
  assert.equal(contracts.buildMobileWebViewTokenInjectionScript('', 'https://wahywanamaa.com', true), 'true;');
});

test('Unified LiveRoom Workflow contract: resolveMobileWorkflowStepLabel formats plan-aware step pills in AR & EN', () => {
  assert.equal(
    contracts.resolveMobileWorkflowStepLabel(
      { profileKey: 'private', activeStepId: 'recitation' },
      { profileKey: 'private', steps: ['opening', 'recitation', 'coaching', 'harvest'] },
      'ar'
    ),
    '2/4 • التسميع'
  );
  assert.equal(
    contracts.resolveMobileWorkflowStepLabel(
      { profileKey: 'family_mini', activeStepId: 'sibling_turns' },
      { profileKey: 'family_mini', steps: ['opening', 'sibling_turns', 'shared_coaching', 'family_challenge', 'harvest'] },
      'ar'
    ),
    '2/5 • تسميع الإخوة'
  );
  assert.equal(
    contracts.resolveMobileWorkflowStepLabel(
      { profileKey: 'trial', activeStepId: 'placement' },
      { profileKey: 'trial' },
      'en'
    ),
    '4/4 • Placement'
  );
});

test('Live room ending only reports success after the canonical request or its legacy fallback succeeds', async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const primaryOk = await contracts.endLiveRoomWithFallback(
    async () => { primaryCalls += 1; },
    async () => { fallbackCalls += 1; }
  );
  assert.equal(primaryOk, true);
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 0);

  const fallbackOk = await contracts.endLiveRoomWithFallback(
    async () => { throw new Error('primary failed'); },
    async () => { fallbackCalls += 1; }
  );
  assert.equal(fallbackOk, true);
  assert.equal(fallbackCalls, 1);

  const bothFailed = await contracts.endLiveRoomWithFallback(
    async () => { throw new Error('primary failed'); },
    async () => { throw new Error('fallback failed'); }
  );
  assert.equal(bothFailed, false);
});

test('Homework submission audio cache key changes with each new submission and stays filesystem-safe', () => {
  const first = contracts.submissionAudioCacheKey({
    _id: 'task-1',
    submittedAt: '2026-12-19T21:10:00.000Z',
    submissionFile: 'uploads/old.m4a',
  });
  const revised = contracts.submissionAudioCacheKey({
    _id: 'task-1',
    submittedAt: '2026-12-19T21:25:00.000Z',
    submissionFile: 'uploads/new.m4a',
  });
  const same = contracts.submissionAudioCacheKey({
    _id: 'task-1',
    submittedAt: '2026-12-19T21:10:00.000Z',
    submissionFile: 'uploads/old.m4a',
  });
  const sameTimestampNewFile = contracts.submissionAudioCacheKey({
    _id: 'task-1',
    submittedAt: '2026-12-19T21:10:00.000Z',
    submissionFile: 'uploads/new.m4a',
  });
  assert.notEqual(first, revised);
  assert.equal(first, same);
  assert.notEqual(first, sameTimestampNewFile);
  assert.match(first, /^sub_task-1_[a-zA-Z0-9]+$/);
  assert.match(revised, /^sub_task-1_[a-zA-Z0-9]+$/);
});

test('Notification preferences: failed load keeps modal open, blocks save, retries cleanly, and late/stale GETs never clobber edits', () => {
  let state = contracts.INITIAL_NOTIFICATION_PREFERENCES_STATE;
  assert.equal(state.open, false);
  assert.notEqual(state.status, 'ready');

  // Open modal -> explicit loading state with defaults, before any GET resolves.
  assert.deepEqual(contracts.DEFAULT_NOTIFICATION_PREFERENCES, { email: true, push: true, telegram: true, sms: false });
  state = contracts.notificationPreferencesReducer(state, { type: 'open', requestId: 1 });
  assert.equal(state.open, true);
  assert.equal(state.status, 'loading');
  assert.deepEqual(state.values, { email: true, push: true, telegram: true, sms: false });

  // Failed GET keeps the modal open with the error and is not save-ready.
  state = contracts.notificationPreferencesReducer(state, { type: 'load_error', requestId: 1, message: 'Network down' });
  assert.equal(state.open, true);
  assert.equal(state.status, 'error');
  assert.equal(state.error, 'Network down');
  assert.notEqual(state.status, 'ready');

  // Retry starts a new request token; a late response from the failed attempt is ignored.
  state = contracts.notificationPreferencesReducer(state, { type: 'load_start', requestId: 2 });
  assert.equal(state.status, 'loading');
  assert.equal(state.error, '');
  const stale = contracts.notificationPreferencesReducer(state, {
    type: 'load_success',
    requestId: 1,
    preferences: { email: true, push: true, telegram: true, sms: false },
  });
  assert.equal(stale, state);
  assert.equal(stale.status, 'loading');

  // A partial load_success payload must never mark the modal ready or fill missing keys with defaults.
  const partial = contracts.notificationPreferencesReducer(state, {
    type: 'load_success',
    requestId: 2,
    preferences: { email: true, push: false },
  });
  assert.equal(partial, state);
  assert.equal(partial.status, 'loading');

  // Teacher edits while the retrying GET is still in flight.
  state = contracts.notificationPreferencesReducer(state, { type: 'edit', key: 'email', value: false });
  assert.deepEqual(state.editedKeys, ['email']);

  // The real response succeeds: untouched keys take server values, the edited key is preserved.
  state = contracts.notificationPreferencesReducer(state, {
    type: 'load_success',
    requestId: 2,
    preferences: { email: true, push: false, telegram: false, sms: true },
  });
  assert.equal(state.status, 'ready');
  assert.deepEqual(state.values, { email: false, push: false, telegram: false, sms: true });

  // A late response from an even older request cannot overwrite a ready state.
  const lateOld = contracts.notificationPreferencesReducer(state, {
    type: 'load_success',
    requestId: 1,
    preferences: contracts.DEFAULT_NOTIFICATION_PREFERENCES,
  });
  assert.equal(lateOld, state);

  // Reopening/reloading after edits: a fresh GET cannot overwrite the new edit either.
  state = contracts.notificationPreferencesReducer(state, { type: 'load_start', requestId: 3 });
  state = contracts.notificationPreferencesReducer(state, { type: 'edit', key: 'push', value: true });
  state = contracts.notificationPreferencesReducer(state, {
    type: 'load_success',
    requestId: 3,
    preferences: { email: true, push: false, telegram: true, sms: false },
  });
  assert.deepEqual(state.values, { email: false, push: true, telegram: true, sms: false });

  // Closing invalidates in-flight responses and resets to idle.
  state = contracts.notificationPreferencesReducer(state, { type: 'load_start', requestId: 4 });
  state = contracts.notificationPreferencesReducer(state, { type: 'close' });
  assert.equal(state.open, false);
  assert.equal(state.status, 'idle');
  const afterClose = contracts.notificationPreferencesReducer(state, {
    type: 'load_success',
    requestId: 4,
    preferences: { email: false, push: false, telegram: false, sms: false },
  });
  assert.equal(afterClose.status, 'idle');
  assert.deepEqual(afterClose.values, state.values);
});

test('normalizeNotificationPreferences requires all four canonical boolean keys and never pads partial payloads with defaults', () => {
  assert.equal(contracts.normalizeNotificationPreferences(null), null);
  assert.equal(contracts.normalizeNotificationPreferences(undefined), null);
  assert.equal(contracts.normalizeNotificationPreferences('ok'), null);
  assert.equal(contracts.normalizeNotificationPreferences([]), null);
  assert.equal(contracts.normalizeNotificationPreferences({}), null);
  assert.equal(contracts.normalizeNotificationPreferences({ email: 'yes', push: 1 }), null);

  // Partial payloads (any canonical key missing or non-boolean) are rejected, not filled with defaults.
  assert.equal(contracts.normalizeNotificationPreferences({ email: false, push: false }), null);
  assert.equal(contracts.normalizeNotificationPreferences({ email: true, push: true, telegram: true }), null);
  assert.equal(contracts.normalizeNotificationPreferences({ email: true, push: true, sms: false }), null);
  assert.equal(contracts.normalizeNotificationPreferences({ push: true, telegram: true, sms: false }), null);
  assert.equal(contracts.normalizeNotificationPreferences({ email: true, push: true, telegram: true, sms: 'false' }), null);
  assert.equal(contracts.normalizeNotificationPreferences({ email: null, push: true, telegram: true, sms: false }), null);
  // Exact backend GET default/response shape.
  const serverDefault = contracts.normalizeNotificationPreferences({ email: true, push: true, telegram: true, sms: false });
  assert.deepEqual(serverDefault, { email: true, push: true, telegram: true, sms: false });
  assert.deepEqual(
    contracts.normalizeNotificationPreferences({ email: false, push: true, telegram: false, sms: true }),
    { email: false, push: true, telegram: false, sms: true }
  );
  // Extra / legacy mobile-only keys are ignored and never leak into the canonical payload.
  const withExtras = contracts.normalizeNotificationPreferences({
    email: false,
    push: true,
    telegram: false,
    sms: true,
    whatsapp: false,
    inApp: false,
  });
  assert.deepEqual(withExtras, { email: false, push: true, telegram: false, sms: true });
  assert.deepEqual(Object.keys(withExtras).sort(), ['email', 'push', 'sms', 'telegram']);
  // Legacy-only payloads are rejected because canonical keys are missing.
  assert.equal(contracts.normalizeNotificationPreferences({ email: false, whatsapp: false, inApp: false }), null);
});

test('Notification preferences PUT body matches backend contract: wrapped in { preferences } with canonical keys', () => {
  const prefs = { email: false, push: true, telegram: false, sms: true };
  const body = contracts.buildNotificationPreferencesPutBody(prefs);
  assert.deepEqual(body, {
    preferences: { email: false, push: true, telegram: false, sms: true },
  });
  // Wrapped, not flat.
  assert.equal(body.email, undefined);
  assert.equal(body.push, undefined);
  assert.deepEqual(Object.keys(body), ['preferences']);
  assert.deepEqual(Object.keys(body.preferences).sort(), ['email', 'push', 'sms', 'telegram']);
  // Defensive copy so later local edits cannot mutate an in-flight request body.
  prefs.email = true;
  assert.equal(body.preferences.email, false);
});

test('Notification save staleness guard: old results are ignored after close/reopen or a newer save generation', () => {
  const base = { saveGeneration: 1, currentSaveGeneration: 1, requestId: 3, currentRequestId: 3 };
  assert.equal(contracts.isNotificationPreferencesSaveCurrent(base), true);
  // Modal closed/reopened: request token advanced, old PUT success must not close the new modal.
  assert.equal(contracts.isNotificationPreferencesSaveCurrent({ ...base, currentRequestId: 4 }), false);
  // A newer save generation started: the older payload/result must not win.
  assert.equal(contracts.isNotificationPreferencesSaveCurrent({ ...base, currentSaveGeneration: 2 }), false);
  assert.equal(
    contracts.isNotificationPreferencesSaveCurrent({
      ...base,
      currentRequestId: 5,
      currentSaveGeneration: 3,
    }),
    false
  );

  // Simulated overlapping sessions: save A (session 1) resolves after close/reopen and save B start.
  let currentRequestId = 1;
  let currentGeneration = 0;
  const bindSaveToCurrentSession = () => {
    const requestId = currentRequestId;
    const saveGeneration = currentGeneration;
    return () =>
      contracts.isNotificationPreferencesSaveCurrent({
        saveGeneration,
        currentSaveGeneration: currentGeneration,
        requestId,
        currentRequestId,
      });
  };
  const isSaveAStillCurrent = bindSaveToCurrentSession();
  // Close/reopen advances both modal request token and save generation.
  currentRequestId += 1;
  currentGeneration += 1;
  assert.equal(isSaveAStillCurrent(), false);

  const isSaveBStillCurrent = bindSaveToCurrentSession();
  assert.equal(isSaveBStillCurrent(), true);
  // Starting save C invalidates save B's callback even before C resolves.
  currentGeneration += 1;
  assert.equal(isSaveBStillCurrent(), false);
  const isSaveCStillCurrent = bindSaveToCurrentSession();
  assert.equal(isSaveCStillCurrent(), true);
});

test('Chat pagination: >50 messages merge older pages without duplicates, keep order, preserve edits, and stop when hasMore is false', () => {
  const makeMsg = (seq, patch = {}) => ({ _id: `m${seq}`, seq, clientId: `c${seq}`, text: `msg-${seq}`, ...patch });
  const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => makeMsg(from + i));

  // Initial page: latest 50 of a 120-message conversation.
  const latest = range(71, 120);
  let meta = contracts.resolveOlderChatPageMeta({ hasMore: true, nextBeforeSeq: 71, messages: latest });
  assert.deepEqual(meta, { hasMore: true, nextBeforeSeq: 71 });
  let messages = contracts.mergeChatMessages([], latest, { replace: true });
  assert.equal(messages.length, 50);
  assert.equal(messages[0].seq, 71);
  assert.equal(messages[messages.length - 1].seq, 120);

  // Load older page using the returned cursor; merge prepends and keeps ascending order.
  const olderPage = range(21, 70);
  meta = contracts.resolveOlderChatPageMeta({
    hasMore: true,
    nextBeforeSeq: 21,
    messages: olderPage,
    requestedBeforeSeq: meta.nextBeforeSeq,
  });
  assert.deepEqual(meta, { hasMore: true, nextBeforeSeq: 21 });
  messages = contracts.mergeChatMessages(messages, olderPage);
  assert.equal(messages.length, 100);
  assert.deepEqual(messages.map((m) => m.seq), range(21, 120).map((m) => m.seq));

  // Final page: hasMore=false stops pagination.
  const firstPage = range(1, 20);
  const finalMeta = contracts.resolveOlderChatPageMeta({
    hasMore: false,
    nextBeforeSeq: null,
    messages: firstPage,
    requestedBeforeSeq: 21,
  });
  assert.deepEqual(finalMeta, { hasMore: false, nextBeforeSeq: null });
  messages = contracts.mergeChatMessages(messages, firstPage);
  assert.equal(messages.length, 120);
  assert.equal(new Set(messages.map((m) => m._id)).size, 120);
  assert.deepEqual(messages.map((m) => m.seq), range(1, 120).map((m) => m.seq));

  // Overlapping re-fetch is deduped, keeps 120 rows, and applies incoming server truth.
  messages = contracts.mergeChatMessages(messages, [
    makeMsg(15),
    makeMsg(20, { text: 'msg-20-edited' }),
    makeMsg(21),
  ]);
  assert.equal(messages.length, 120);
  assert.equal(new Set(messages.map((m) => m._id)).size, 120);
  assert.equal(messages.find((m) => m.seq === 20).text, 'msg-20-edited');

  // Periodic delta poll appends new messages without dropping older loaded pages.
  const delta = range(121, 123);
  messages = contracts.mergeChatMessages(messages, delta);
  assert.equal(messages.length, 123);
  assert.equal(messages[0].seq, 1);
  assert.equal(messages[messages.length - 1].seq, 123);
  assert.equal(messages.filter((m) => m.seq <= 50).length, 50);

  // Periodic syncWindow (latest 50, no cursor) also preserves older pages.
  messages = contracts.mergeChatMessages(messages, range(74, 123));
  assert.equal(messages.length, 123);
  assert.equal(messages[0].seq, 1);
  assert.equal(messages.filter((m) => m.seq <= 50).length, 50);

  // A fresh initial/replace load resets to the fresh page only.
  const replaced = contracts.mergeChatMessages(messages, range(74, 123), { replace: true });
  assert.equal(replaced.length, 50);
  assert.equal(replaced[0].seq, 74);

  // Non-advancing cursor stops (prevents re-requesting the same window forever).
  assert.deepEqual(
    contracts.resolveOlderChatPageMeta({ hasMore: true, nextBeforeSeq: 21, messages: olderPage, requestedBeforeSeq: 21 }),
    { hasMore: false, nextBeforeSeq: null }
  );
  // Empty page or missing cursor cannot advance either; oldest seq is a safe fallback cursor.
  assert.deepEqual(
    contracts.resolveOlderChatPageMeta({ hasMore: true, nextBeforeSeq: 21, messages: [], requestedBeforeSeq: 21 }),
    { hasMore: false, nextBeforeSeq: null }
  );
  assert.deepEqual(
    contracts.resolveOlderChatPageMeta({ hasMore: true, nextBeforeSeq: null, messages: olderPage, requestedBeforeSeq: 71 }),
    { hasMore: true, nextBeforeSeq: 21 }
  );
});

test('mergeChatMessages replaces a pending optimistic message with its confirmed server copy and preserves in-flight ones', () => {
  const optimistic = {
    _id: 'opt_new-1',
    seq: 100.1,
    clientId: 'new-1',
    text: 'hello',
    _optimistic: true,
  };
  const confirmed = {
    _id: 'm101',
    seq: 101,
    clientId: 'new-1',
    text: 'hello',
  };
  const base = [
    { _id: 'm99', seq: 99, clientId: 'c99', text: 'older' },
    { _id: 'm100', seq: 100, clientId: 'c100', text: 'latest' },
  ];

  // Pending optimistic row survives a delta poll for unrelated messages.
  const withOptimistic = contracts.mergeChatMessages([...base, optimistic], [{ _id: 'm100', seq: 100, clientId: 'c100', text: 'latest' }]);
  assert.equal(withOptimistic.length, 3);
  assert.equal(withOptimistic[2]._id, 'opt_new-1');

  // When the server echoes the same clientId, only the confirmed message remains.
  const confirmedOnly = contracts.mergeChatMessages(withOptimistic, [confirmed]);
  assert.deepEqual(confirmedOnly.map((m) => m._id), ['m99', 'm100', 'm101']);
  assert.equal(confirmedOnly.some((m) => m._optimistic), false);

  // Order of arrival does not matter: optimistic incoming + confirmed existing still dedupes.
  const reverse = contracts.mergeChatMessages([...base, confirmed], [{ ...optimistic, seq: 101.1 }]);
  assert.deepEqual(reverse.map((m) => m._id), ['m99', 'm100', 'm101']);

  // Replace mode keeps still-pending optimistic rows but drops confirmed old pages.
  const afterFreshPage = contracts.mergeChatMessages(withOptimistic, base, { replace: true });
  assert.deepEqual(afterFreshPage.map((m) => m._id), ['m99', 'm100', 'opt_new-1']);
});

test('Chat scroll anchoring helpers: live merges defer during older-page load/anchor, auto-scroll is suppressed, and anchor offset uses the prepend delta only', () => {
  // Live/delta merges are deferred while older fetch or its layout anchor is pending...
  assert.equal(contracts.shouldDeferChatMergeForOlderPage({ mode: 'delta', loadingOlder: true, pendingScrollAnchor: false }), true);
  assert.equal(contracts.shouldDeferChatMergeForOlderPage({ mode: 'syncWindow', loadingOlder: false, pendingScrollAnchor: true }), true);
  assert.equal(contracts.shouldDeferChatMergeForOlderPage({ mode: 'delta', loadingOlder: true, pendingScrollAnchor: true }), true);
  // ...but the initial page load always applies, and idle polling merges normally.
  assert.equal(contracts.shouldDeferChatMergeForOlderPage({ mode: 'initial', loadingOlder: true, pendingScrollAnchor: true }), false);
  assert.equal(contracts.shouldDeferChatMergeForOlderPage({ mode: 'delta', loadingOlder: false, pendingScrollAnchor: false }), false);
  assert.equal(contracts.shouldDeferChatMergeForOlderPage({ mode: 'syncWindow', loadingOlder: false, pendingScrollAnchor: false }), false);

  // Polling may not scroll to latest while older load/anchor is pending.
  assert.equal(contracts.canAutoScrollChatToLatest({ loadingOlder: true, pendingScrollAnchor: false }), false);
  assert.equal(contracts.canAutoScrollChatToLatest({ loadingOlder: false, pendingScrollAnchor: true }), false);
  assert.equal(contracts.canAutoScrollChatToLatest({ loadingOlder: false, pendingScrollAnchor: false }), true);

  // Prepending 900px at the top moves offset +900 (only the prepended growth; appended rows are deferred).
  assert.deepEqual(
    contracts.resolveChatScrollAnchor({ anchorHeight: 2000, nextContentHeight: 2900, currentOffset: 0 }),
    { offset: 900, clearAnchor: true }
  );
  assert.deepEqual(
    contracts.resolveChatScrollAnchor({ anchorHeight: 2000, nextContentHeight: 2900, currentOffset: 120 }),
    { offset: 1020, clearAnchor: true }
  );
  // No pending anchor (e.g. appended polling row): never adjust offset.
  assert.deepEqual(
    contracts.resolveChatScrollAnchor({ anchorHeight: null, nextContentHeight: 3500, currentOffset: 0 }),
    { offset: null, clearAnchor: false }
  );
  // Unchanged, shrunk, or unusable anchor height clears the anchor without scrolling.
  assert.deepEqual(
    contracts.resolveChatScrollAnchor({ anchorHeight: 2000, nextContentHeight: 2000, currentOffset: 40 }),
    { offset: null, clearAnchor: true }
  );
  assert.deepEqual(
    contracts.resolveChatScrollAnchor({ anchorHeight: 2000, nextContentHeight: 1800, currentOffset: 40 }),
    { offset: null, clearAnchor: true }
  );
  assert.deepEqual(
    contracts.resolveChatScrollAnchor({ anchorHeight: 0, nextContentHeight: 500, currentOffset: 0 }),
    { offset: null, clearAnchor: true }
  );
});

test('Group attendance roster/helpers: pending+confirmed block, excused is locked and never sent, zero attendance blocks, queue seeds sync', () => {
  const session = {
    attendance: [
      { student: { _id: 's1', name: 'أحمد' }, status: 'pending' },
      { student: { _id: 's2', name: 'يوسف' }, status: 'confirmed' },
      { student: { _id: 's3', name: 'عمر' }, status: 'excused', eligibleForCompensation: true, excuseReason: 'سفر' },
      { student: 's4', status: 'attended' },
    ],
  };

  const roster = contracts.buildGroupAttendanceRoster(session.attendance, {}, 'Student');
  assert.deepEqual(
    roster.map((row) => [row.studentId, row.status, row.editable]),
    [
      ['s1', 'pending', true],
      ['s2', 'confirmed', true],
      ['s3', 'excused', false],
      ['s4', 'attended', true],
    ]
  );
  assert.equal(roster[3].name, 'Student');

  // Unresolved blocks before any attendance/complete request could be sent.
  const blocked = contracts.prepareGroupAttendanceSubmission(session, {});
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'unresolved_attendance');
  assert.deepEqual(blocked.unresolvedStudentIds, ['s1', 's2']);
  assert.deepEqual(blocked.unresolvedNames, ['أحمد', 'يوسف']);

  // Resolving both pending students works; attempting to override excused is ignored and it is never sent.
  const resolved = contracts.prepareGroupAttendanceSubmission(session, {
    s1: 'attended',
    s2: 'absent',
    s3: 'attended',
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.attendedCount, 2); // s1 + already-attended s4; s3 stays excused
  assert.deepEqual(resolved.records, [
    { studentId: 's1', status: 'attended' },
    { studentId: 's2', status: 'absent' },
  ]);
  assert.equal(resolved.records.some((record) => record.studentId === 's3'), false);
  assert.equal(
    contracts.buildGroupAttendanceRoster(session.attendance, { s3: 'attended' }, 'Student').find((r) => r.studentId === 's3').status,
    'excused'
  );

  // No student attended -> blocked even though every row is resolved.
  const noneAttended = contracts.prepareGroupAttendanceSubmission(
    {
      attendance: [
        { student: { _id: 'a', name: 'A' }, status: 'pending' },
        { student: { _id: 'b', name: 'B' }, status: 'pending' },
        { student: { _id: 'c', name: 'C' }, status: 'excused' },
      ],
    },
    { a: 'absent', b: 'absent' }
  );
  assert.equal(noneAttended.ok, false);
  assert.equal(noneAttended.code, 'no_attendance');

  // All-excused or already-absent roster -> nobody attended -> blocked.
  const allExcused = contracts.prepareGroupAttendanceSubmission(
    { attendance: [{ student: { _id: 'c', name: 'C' }, status: 'excused', eligibleForCompensation: true }] },
    {}
  );
  assert.equal(allExcused.ok, false);
  assert.equal(allExcused.code, 'no_attendance');
  const allAbsent = contracts.prepareGroupAttendanceSubmission(
    { attendance: [{ student: { _id: 'a', name: 'A' }, status: 'absent' }] },
    {}
  );
  assert.equal(allAbsent.ok, false);
  assert.equal(allAbsent.code, 'no_attendance');

  // Empty roster (attendance array missing/empty) blocks instead of letting backend reject silently.
  const noRoster = contracts.prepareGroupAttendanceSubmission({ attendance: [] }, {});
  assert.equal(noRoster.ok, false);
  assert.equal(noRoster.code, 'no_attendance');

  // Queue seeds: graded -> attended, skipped -> absent, excused untouched, unknown ids ignored.
  const seeded = contracts.buildInitialGroupAttendanceOverrides(session.attendance, {
    attendedStudentIds: ['s2', 'ghost'],
    skippedStudentIds: ['s1', 's3', 'ghost'],
  });
  assert.deepEqual(seeded, { s2: 'attended', s1: 'absent' });
  const seededCheck = contracts.prepareGroupAttendanceSubmission(session, seeded);
  assert.equal(seededCheck.ok, true);
  assert.equal(seededCheck.attendedCount, 2); // seeded s2 + already-attended s4
  assert.deepEqual(seededCheck.records, [
    { studentId: 's1', status: 'absent' },
    { studentId: 's2', status: 'attended' },
  ]);
});

test('Group completion flow: two pending students are resolved, attendance is PATCHed, then completion PUT succeeds', async () => {
  const serverSession = {
    _id: 'sess-group-1',
    type: 'group_circle',
    status: 'accepted',
    attendance: [
      { student: { _id: 's1', name: 'أحمد' }, status: 'pending' },
      { student: { _id: 's2', name: 'يوسف' }, status: 'pending' },
      { student: { _id: 's3', name: 'عمر' }, status: 'excused', eligibleForCompensation: true },
    ],
  };
  const calls = [];

  // Emulates backend PUT/PATCH /api/sessions/:id/attendance and PUT /complete gates.
  const patchAttendance = async (sessionId, records) => {
    calls.push({ method: 'PATCH', path: `/api/sessions/${sessionId}/attendance`, records });
    for (const record of records) {
      assert.ok(['attended', 'absent'].includes(record.status));
      const entry = serverSession.attendance.find((e) => e.student._id === record.studentId);
      assert.ok(entry, 'student must belong to the session roster');
      if (entry.status === 'excused' && entry.eligibleForCompensation && record.status === 'absent') continue;
      entry.status = record.status;
    }
  };
  const completeSession = async (sessionId) => {
    calls.push({ method: 'PUT', path: `/api/sessions/${sessionId}/complete` });
    const unresolved = serverSession.attendance.filter((e) => ['pending', 'confirmed'].includes(e.status));
    if (unresolved.length) throw new Error('ATTENDANCE_INCOMPLETE');
    if (!serverSession.attendance.some((e) => e.status === 'attended')) {
      throw new Error('SESSION_ATTENDANCE_NOT_ELIGIBLE');
    }
    serverSession.status = 'completed';
  };
  const submit = async (overrides) => {
    const check = contracts.prepareGroupAttendanceSubmission(serverSession, overrides, 'Student');
    if (!check.ok) return check;
    if (check.records.length > 0) await patchAttendance(serverSession._id, check.records);
    await completeSession(serverSession._id);
    return check;
  };

  // 1) Two pending students: local gate blocks and neither PATCH nor complete PUT is called.
  const blocked = await submit({});
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'unresolved_attendance');
  assert.deepEqual(blocked.unresolvedStudentIds, ['s1', 's2']);
  assert.equal(calls.length, 0);
  assert.equal(serverSession.status, 'accepted');

  // 2) Resolving only one still blocks and names the remaining unresolved student.
  const stillBlocked = await submit({ s1: 'attended' });
  assert.equal(stillBlocked.ok, false);
  assert.deepEqual(stillBlocked.unresolvedStudentIds, ['s2']);
  assert.equal(calls.length, 0);

  // 3) Resolve both: PATCH attendance once (never including excused), then complete.
  const resolved = await submit({ s1: 'attended', s2: 'absent', s3: 'attended' });
  assert.equal(resolved.ok, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    method: 'PATCH',
    path: '/api/sessions/sess-group-1/attendance',
    records: [
      { studentId: 's1', status: 'attended' },
      { studentId: 's2', status: 'absent' },
    ],
  });
  assert.deepEqual(calls[1], { method: 'PUT', path: '/api/sessions/sess-group-1/complete' });
  assert.equal(serverSession.status, 'completed');
  assert.equal(serverSession.attendance.find((e) => e.student._id === 's3').status, 'excused');
  assert.equal(serverSession.attendance.find((e) => e.student._id === 's3').eligibleForCompensation, true);
});

test('Group evaluation roster follows effective attendance: pending→attended adds row/report, attended→absent removes them, excused/outsiders excluded', () => {
  const attendance = [
    { student: { _id: 's1', name: 'أحمد' }, status: 'pending' },
    { student: { _id: 's2', name: 'يوسف' }, status: 'attended' },
    { student: { _id: 's3', name: 'عمر' }, status: 'excused', eligibleForCompensation: true },
    { student: { _id: 's4', name: 'خالد' }, status: 'confirmed' },
    { student: 's9', status: 'pending' },
  ];
  const scoreBank = [
    { studentId: 's2', name: 'يوسف', memorization: 5, tajweed: 4, note: 'ممتاز' },
    { studentId: 's3', name: 'عمر', memorization: 5, tajweed: 5, note: 'معذور' },
    { studentId: 's4', name: 'خالد', memorization: 2, tajweed: 3, note: '' },
    { studentId: 'ghost', name: 'غير مسجل', memorization: 3, tajweed: 3, note: 'خارج الكشف' },
  ];
  const reportCommon = {
    surahRecited: 'سورة الملك',
    fromAyah: 1,
    toAyah: 10,
    nextHomework: 'مراجعة',
    overallNotes: 'ملاحظة عامة',
  };

  // Initial effective attendance: only s2 attended; unresolved/excused/outside rows never appear.
  let rows = contracts.buildEffectiveGroupEvalRows(attendance, {}, scoreBank, { fallbackName: 'Student' });
  assert.deepEqual(rows.map((r) => r.studentId), ['s2']);
  assert.deepEqual(rows[0], { studentId: 's2', name: 'يوسف', memorization: 5, tajweed: 4, note: 'ممتاز' });

  // pending -> attended creates a default 4/4 row and a report payload even with no queue grade.
  rows = contracts.buildEffectiveGroupEvalRows(attendance, { s1: 'attended' }, scoreBank, { fallbackName: 'Student' });
  assert.deepEqual(rows.map((r) => r.studentId), ['s1', 's2']);
  assert.deepEqual(rows.find((r) => r.studentId === 's1'), {
    studentId: 's1',
    name: 'أحمد',
    memorization: 4,
    tajweed: 4,
    note: '',
  });
  let reports = contracts.buildGroupStudentReportPayloads(rows, reportCommon);
  assert.deepEqual(reports.map((r) => r.student), ['s1', 's2']);
  assert.deepEqual(reports[0], {
    student: 's1',
    memorizationScore: 8,
    tajweedScore: 8,
    surahRecited: 'سورة الملك',
    fromAyah: 1,
    toAyah: 10,
    nextHomework: 'مراجعة',
    notes: 'ملاحظة عامة',
  });
  assert.deepEqual(reports[1], {
    student: 's2',
    memorizationScore: 10,
    tajweedScore: 8,
    surahRecited: 'سورة الملك',
    fromAyah: 1,
    toAyah: 10,
    nextHomework: 'مراجعة',
    notes: 'ممتاز',
  });
  // Average uses effective rows only: (4 + 5) / 2 = 4.5 -> 5; excused/outsider rows would distort it.
  assert.equal(Math.round(rows.reduce((sum, r) => sum + r.memorization, 0) / rows.length), 5);

  // confirmed -> attended uses the queue score-bank row (not a default row).
  rows = contracts.buildEffectiveGroupEvalRows(attendance, { s4: 'attended' }, scoreBank, { fallbackName: 'Student' });
  assert.deepEqual(rows.map((r) => r.studentId), ['s2', 's4']);
  assert.deepEqual(rows.find((r) => r.studentId === 's4'), {
    studentId: 's4',
    name: 'خالد',
    memorization: 2,
    tajweed: 3,
    note: '',
  });

  // attended -> absent removes the originally attended student from rows, averages, and reports.
  rows = contracts.buildEffectiveGroupEvalRows(attendance, { s1: 'attended', s2: 'absent' }, scoreBank, { fallbackName: 'Student' });
  assert.deepEqual(rows.map((r) => r.studentId), ['s1']);
  reports = contracts.buildGroupStudentReportPayloads(rows, reportCommon);
  assert.deepEqual(reports.map((r) => r.student), ['s1']);
  assert.equal(reports.some((r) => r.student === 's2'), false);

  // Graded queue student kept/forced excused and queue outsiders never enter rows/reports.
  rows = contracts.buildEffectiveGroupEvalRows(
    attendance,
    { s1: 'attended', s2: 'attended', s3: 'attended', s9: 'attended' },
    scoreBank,
    { fallbackName: 'Student' }
  );
  assert.deepEqual(rows.map((r) => r.studentId), ['s1', 's2', 's9']);
  assert.equal(rows.some((r) => r.studentId === 's3'), false);
  assert.equal(rows.some((r) => r.studentId === 'ghost'), false);
  assert.equal(rows.find((r) => r.studentId === 's9').name, 'Student');
  reports = contracts.buildGroupStudentReportPayloads(rows, reportCommon);
  assert.deepEqual(reports.map((r) => r.student), ['s1', 's2', 's9']);

  // Score-bank edits persist across absent -> attended toggles (bank row is joined again).
  rows = contracts.buildEffectiveGroupEvalRows(attendance, { s2: 'absent' }, scoreBank, { fallbackName: 'Student' });
  assert.equal(rows.length, 0);
  rows = contracts.buildEffectiveGroupEvalRows(attendance, { s2: 'attended' }, scoreBank, { fallbackName: 'Student' });
  assert.deepEqual(rows[0], { studentId: 's2', name: 'يوسف', memorization: 5, tajweed: 4, note: 'ممتاز' });

  // Report builder clamps doubled scores to 0..10 and omits absent optional ayah fields.
  const clamped = contracts.buildGroupStudentReportPayloads(
    [
      { studentId: 'x', name: 'X', memorization: 9, tajweed: -2, note: '  ' },
      { studentId: 'y', name: 'Y', memorization: 4, tajweed: 4, note: ' خاص ' },
    ],
    { overallNotes: ' عام ' }
  );
  assert.deepEqual(clamped[0], {
    student: 'x',
    memorizationScore: 10,
    tajweedScore: 0,
    surahRecited: '',
    nextHomework: '',
    notes: 'عام',
  });
  assert.equal('fromAyah' in clamped[0], false);
  assert.equal(clamped[1].notes, 'خاص');
});

test('Group completion retry: accepted attendance PATCH is skipped for the same plan and 409 GROUP_ATTENDANCE_LOCKED still reaches idempotent /complete', async () => {
  // Signature is order-insensitive; locked-conflict detection requires 409 + the specific code.
  assert.equal(
    contracts.buildGroupAttendanceSignature([
      { studentId: 'b', status: 'absent' },
      { studentId: 'a', status: 'attended' },
    ]),
    contracts.buildGroupAttendanceSignature([
      { studentId: 'a', status: 'attended' },
      { studentId: 'b', status: 'absent' },
    ])
  );
  assert.equal(contracts.isGroupAttendanceLockedConflict({ status: 409, code: 'GROUP_ATTENDANCE_LOCKED' }), true);
  assert.equal(contracts.isGroupAttendanceLockedConflict({ status: 409, data: { code: 'GROUP_ATTENDANCE_LOCKED' } }), true);
  assert.equal(contracts.isGroupAttendanceLockedConflict({ status: 409, code: 'ATTENDANCE_SESSION_CHANGED' }), false);
  assert.equal(contracts.isGroupAttendanceLockedConflict({ status: 500, code: 'GROUP_ATTENDANCE_LOCKED' }), false);
  assert.equal(contracts.isGroupAttendanceLockedConflict(null), false);

  // Simulated backend: PATCH only while accepted; /complete commits then loses its first response.
  const server = {
    _id: 'sess-retry-1',
    status: 'accepted',
    attendance: { s1: 'pending', s2: 'pending' },
  };
  const records = [
    { studentId: 's1', status: 'attended' },
    { studentId: 's2', status: 'absent' },
  ];
  const patchCalls = [];
  const patchAttendance = async (payload) => {
    patchCalls.push(payload);
    if (server.status !== 'accepted') {
      throw { status: 409, code: 'GROUP_ATTENDANCE_LOCKED', message: 'attendance locked' };
    }
    for (const record of payload) server.attendance[record.studentId] = record.status;
  };
  let completeAttempts = 0;
  const completeSession = async () => {
    completeAttempts += 1;
    const unresolved = Object.values(server.attendance).filter((s) => ['pending', 'confirmed'].includes(s));
    if (unresolved.length) throw new Error('ATTENDANCE_INCOMPLETE');
    if (!Object.values(server.attendance).includes('attended')) throw new Error('SESSION_ATTENDANCE_NOT_ELIGIBLE');
    server.status = 'completed'; // server commits
    if (completeAttempts === 1) throw new Error('response lost after commit');
  };

  // Attempt 1: PATCH accepted, then /complete commits but its response is lost.
  let synced = null;
  const firstSync = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: server._id,
    records,
    synced,
    patchAttendance,
  });
  synced = firstSync.synced;
  assert.equal(firstSync.skipped, false);
  assert.equal(firstSync.lockedConflict, false);
  assert.equal(patchCalls.length, 1);
  await assert.rejects(() => completeSession(), /response lost/);
  assert.equal(server.status, 'completed');

  // Attempt 2 (same plan, order swapped): PATCH is skipped so no 409 blocks the idempotent /complete retry.
  const retrySync = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: server._id,
    records: [{ studentId: 's2', status: 'absent' }, { studentId: 's1', status: 'attended' }],
    synced,
    patchAttendance: async () => { throw new Error('PATCH must be skipped on retry'); },
  });
  synced = retrySync.synced;
  assert.equal(retrySync.skipped, true);
  assert.equal(patchCalls.length, 1);
  await completeSession();
  assert.equal(completeAttempts, 2);
  assert.equal(server.status, 'completed');
  assert.deepEqual(server.attendance, { s1: 'attended', s2: 'absent' });

  // Without a local marker (cold retry/new app instance), 409 GROUP_ATTENDANCE_LOCKED still falls through to /complete.
  const lockedSync = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: server._id,
    records,
    synced: null,
    patchAttendance,
  });
  assert.equal(lockedSync.lockedConflict, true);
  assert.equal(lockedSync.skipped, false);
  assert.equal(patchCalls.length, 2);
  await completeSession(); // already completed -> idempotent success
  assert.equal(completeAttempts, 3);

  // Marker from the locked conflict lets the next retry skip the doomed PATCH.
  const afterLocked = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: server._id,
    records,
    synced: lockedSync.synced,
    patchAttendance: async () => { throw new Error('PATCH must be skipped after locked marker'); },
  });
  assert.equal(afterLocked.skipped, true);

  // A changed attendance plan is re-synced (new signature) while the session is still accepted.
  const acceptedSessionId = 'sess-retry-2';
  let syncedOther = {
    sessionId: acceptedSessionId,
    signature: contracts.buildGroupAttendanceSignature([{ studentId: 's1', status: 'attended' }]),
  };
  const changedPatchCalls = [];
  const changed = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: acceptedSessionId,
    records: [{ studentId: 's1', status: 'absent' }],
    synced: syncedOther,
    patchAttendance: async (payload) => { changedPatchCalls.push(payload); },
  });
  assert.equal(changed.skipped, false);
  assert.equal(changed.lockedConflict, false);
  assert.deepEqual(changedPatchCalls, [[{ studentId: 's1', status: 'absent' }]]);
  // The same marker is scoped to its session ID.
  const otherSession = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: 'sess-retry-3',
    records: [{ studentId: 's1', status: 'attended' }],
    synced: syncedOther,
    patchAttendance: async () => {},
  });
  assert.equal(otherSession.skipped, false);

  // Unrelated PATCH errors still propagate and never return a marker for completion.
  await assert.rejects(
    () =>
      contracts.syncGroupAttendanceBeforeComplete({
        sessionId: 'sess-retry-4',
        records: [{ studentId: 's1', status: 'attended' }],
        synced: null,
        patchAttendance: async () => {
          throw { status: 409, code: 'ATTENDANCE_SESSION_CHANGED' };
        },
      }),
    (err) => err.status === 409 && err.code === 'ATTENDANCE_SESSION_CHANGED'
  );
  // Empty plan needs no PATCH and returns the marker unchanged.
  const empty = await contracts.syncGroupAttendanceBeforeComplete({
    sessionId: 'sess-retry-4',
    records: [],
    synced: null,
    patchAttendance: async () => { throw new Error('PATCH must not be called for an empty plan'); },
  });
  assert.equal(empty.skipped, true);
  assert.equal(empty.lockedConflict, false);
});

test('US-012 circle queue is bound to one accepted session: roster from session attendance, per-(session,student) draft keys, no cross-session mixing, legacy drafts rejected', () => {
  const circle = {
    _id: 'circle-1',
    name: 'حلقة الفجر',
    // Deliberately includes students that are not on a given session's roster.
    students: [
      { _id: 's1', name: 'أحمد' },
      { _id: 's2', name: 'يوسف' },
      { _id: 's3', name: 'عمر' },
      { _id: 's4', name: 'خالد' },
    ],
  };
  const sessionA = {
    _id: 'session-A',
    type: 'group_circle',
    status: 'accepted',
    circle,
    scheduledAt: '2026-12-20T08:00:00.000Z',
    attendance: [
      { student: { _id: 's1', name: 'أحمد' }, status: 'pending' },
      { student: { _id: 's2', name: 'يوسف' }, status: 'pending' },
      { student: { _id: 's3', name: 'عمر' }, status: 'excused' },
    ],
  };
  const sessionB = {
    _id: 'session-B',
    type: 'group_circle',
    status: 'accepted',
    circle,
    scheduledAt: '2026-12-21T08:00:00.000Z',
    attendance: [
      { student: { _id: 's2', name: 'يوسف' }, status: 'pending' },
      { student: { _id: 's4', name: 'خالد' }, status: 'pending' },
    ],
  };

  assert.equal(contracts.isAcceptedGroupCircleSession(sessionA), true);
  assert.equal(contracts.isAcceptedGroupCircleSession(sessionB), true);
  assert.equal(contracts.isAcceptedGroupCircleSession({ ...sessionA, status: 'completed' }), false);
  assert.equal(contracts.isAcceptedGroupCircleSession({ ...sessionA, type: 'regular' }), false);

  // Roster strictly follows each session's attendance (excused excluded), never circle.students.
  assert.deepEqual(contracts.buildCircleQueueRoster(sessionA, 'Student').map((r) => r.studentId), ['s1', 's2']);
  assert.deepEqual(contracts.buildCircleQueueRoster(sessionB, 'Student').map((r) => r.studentId), ['s2', 's4']);

  // Draft keys include both session and student; legacy circle-only keys are never produced.
  const keyA1 = contracts.getCircleQueueDraftKey('session-A', 's1');
  const keyA2 = contracts.getCircleQueueDraftKey('session-A', 's2');
  const keyB2 = contracts.getCircleQueueDraftKey('session-B', 's2');
  const keyB4 = contracts.getCircleQueueDraftKey('session-B', 's4');
  assert.match(keyA1, /^circle_queue_draft_v2_[0-9a-z]+_[0-9a-z]+$/);
  assert.equal(new Set([keyA1, keyA2, keyB2, keyB4]).size, 4);
  assert.notEqual(keyA1, 'circle_queue_draft_circle-1');
  assert.equal(contracts.getCircleQueueDraftKey('', 's1'), '');
  assert.equal(contracts.getCircleQueueDraftKey('session-A', ''), '');

  const stored = {};
  // Session A: s1 graded, s2 skipped.
  stored[keyA1] = {
    version: 2,
    sessionId: 'session-A',
    circleId: 'circle-1',
    studentId: 's1',
    updatedAt: 1,
    entry: {
      studentId: 's1',
      name: 'أحمد',
      done: true,
      skipped: false,
      memorization: 3,
      tajweed: 2,
      surah: 'سورة الملك',
      note: 'ملاحظة الحصة الأولى',
    },
  };
  stored[keyA2] = {
    version: 2,
    sessionId: 'session-A',
    circleId: 'circle-1',
    studentId: 's2',
    updatedAt: 2,
    entry: {
      studentId: 's2',
      name: 'يوسف',
      done: false,
      skipped: true,
      memorization: 5,
      tajweed: 5,
      surah: '',
      note: '',
    },
  };
  // Session B: s4 graded differently.
  stored[keyB4] = {
    version: 2,
    sessionId: 'session-B',
    circleId: 'circle-1',
    studentId: 's4',
    updatedAt: 3,
    entry: {
      studentId: 's4',
      name: 'خالد',
      done: true,
      skipped: false,
      memorization: 1,
      tajweed: 1,
      surah: 'سورة القلم',
      note: 'ملاحظة الحصة الثانية',
    },
  };
  // Legacy circle-only draft key and legacy unbound payload must never load.
  stored['circle_queue_draft_circle-1'] = {
    circleId: 'circle-1',
    updatedAt: 4,
    entries: [{ studentId: 's4', name: 'خالد', done: true, memorization: 1, tajweed: 1 }],
  };
  stored[keyB2] = {
    circleId: 'circle-1',
    updatedAt: 5,
    entries: [{ studentId: 's2', name: 'يوسف', done: true, memorization: 1, tajweed: 1 }],
  };
  assert.equal(
    contracts.normalizeCircleQueueBoundDraft(stored['circle_queue_draft_circle-1'], {
      sessionId: 'session-A',
      circleId: 'circle-1',
      studentId: 's1',
    }),
    null
  );
  assert.equal(
    contracts.normalizeCircleQueueBoundDraft(stored[keyB2], {
      sessionId: 'session-B',
      circleId: 'circle-1',
      studentId: 's2',
    }),
    null
  );
  // A payload for session A is rejected even if it were copied onto session B's key.
  assert.equal(
    contracts.normalizeCircleQueueBoundDraft(stored[keyA1], {
      sessionId: 'session-B',
      circleId: 'circle-1',
      studentId: 's1',
    }),
    null
  );

  const rowsA = contracts.resolveCircleQueueDraftEntries({
    session: sessionA,
    storedByKey: stored,
    fallbackName: 'Student',
  });
  const rowsB = contracts.resolveCircleQueueDraftEntries({
    session: sessionB,
    storedByKey: stored,
    fallbackName: 'Student',
  });

  // Session A sees only A's roster and A's grades; no session-B student/grade leaks in.
  assert.deepEqual(rowsA.map((r) => r.studentId), ['s1', 's2']);
  assert.deepEqual(rowsA[0], {
    studentId: 's1',
    name: 'أحمد',
    done: true,
    skipped: false,
    memorization: 3,
    tajweed: 2,
    surah: 'سورة الملك',
    note: 'ملاحظة الحصة الأولى',
  });
  assert.equal(rowsA[1].skipped, true);
  assert.equal(rowsA[1].memorization, 5);
  assert.equal(rowsA.some((r) => r.studentId === 's4'), false);

  // Session B sees only B's roster; its poisoned/legacy s2 draft is ignored and B's s4 grade stays separate.
  assert.deepEqual(rowsB.map((r) => r.studentId), ['s2', 's4']);
  assert.equal(rowsB[0].done, false);
  assert.equal(rowsB[0].skipped, false);
  assert.equal(rowsB[0].memorization, 5);
  assert.equal(rowsB[0].note, '');
  assert.deepEqual(rowsB[1], {
    studentId: 's4',
    name: 'خالد',
    done: true,
    skipped: false,
    memorization: 1,
    tajweed: 1,
    surah: 'سورة القلم',
    note: 'ملاحظة الحصة الثانية',
  });
  assert.equal(rowsB.some((r) => r.studentId === 's1'), false);

  // Existing queue -> attendance seeding (graded→attended, skipped→absent) applies only within its bound session.
  const seedsA = contracts.buildInitialGroupAttendanceOverrides(sessionA.attendance, {
    attendedStudentIds: rowsA.filter((r) => r.done && !r.skipped).map((r) => r.studentId),
    skippedStudentIds: rowsA.filter((r) => r.skipped).map((r) => r.studentId),
  });
  assert.deepEqual(seedsA, { s1: 'attended', s2: 'absent' });
  const seedsB = contracts.buildInitialGroupAttendanceOverrides(sessionB.attendance, {
    attendedStudentIds: rowsB.filter((r) => r.done && !r.skipped).map((r) => r.studentId),
    skippedStudentIds: rowsB.filter((r) => r.skipped).map((r) => r.studentId),
  });
  assert.deepEqual(seedsB, { s4: 'attended' });
  assert.equal('s2' in seedsB, false);
});

test('US-012 draft keys are injective and filename-safe even for adversarial IDs', () => {
  const pairs = [
    ['a_b', 'c'],
    ['a', 'b_c'],
    ['a:b', 'c'],
    ['a', 'b:c'],
    ['a%5Fb', 'c'],
    ['a', 'b%5Fc'],
    ['a b', 'c'],
    ['a', 'b c'],
    ['a_ب', 'c'],
    ['a', 'ب_c'],
  ];
  const keys = pairs.map(([sessionId, studentId]) =>
    contracts.getCircleQueueDraftKey(sessionId, studentId)
  );
  assert.equal(new Set(keys).size, pairs.length);
  for (const key of keys) {
    assert.match(key, /^circle_queue_draft_v2_[0-9a-z]+_[0-9a-z]+$/);
    // The cache filename sanitizer must be a no-op on our key (nothing to replace).
    assert.equal(key.replace(/[^a-zA-Z0-9_-]/g, '_'), key);
  }
  // 24-char ObjectIds must still fit the filesystem's 255-char filename limit
  // after the cache wrapper appends `.json`.
  const objectIdKey = contracts.getCircleQueueDraftKey(
    '507f1f77bcf86cd799439011',
    '507f1f77bcf86cd799439012'
  );
  assert.ok(objectIdKey.length + '.json'.length <= 255);
  // The adversarial underscore pair that the old encodeURIComponent key collided on.
  assert.notEqual(keys[0], keys[1]);
  assert.notEqual(keys[2], keys[3]);
  assert.notEqual(keys[4], keys[5]);
  assert.ok(keys.every((key) => !key.startsWith('circle_queue_draft_circle')));
});

test('US-012 session selection: no silent auto-bind without explicit sessionId; Students prefer current/next accepted session', () => {
  const now = Date.parse('2026-12-20T10:30:00.000Z');
  const make = (id, scheduledAt, patch = {}) => ({
    _id: id,
    type: 'group_circle',
    status: 'accepted',
    circle: { _id: 'c1', name: 'حلقة الفجر' },
    scheduledAt,
    duration: 60,
    attendance: [{ student: { _id: 's1', name: 'أحمد' }, status: 'pending' }],
    ...patch,
  });
  const pastOld = make('past-old', '2026-12-18T10:00:00.000Z');
  const recentlyEnded = make('recently-ended', '2026-12-20T09:00:00.000Z');
  const current = make('current', '2026-12-20T10:00:00.000Z');
  const next = make('next', '2026-12-20T12:00:00.000Z');
  const otherCircle = make('other-circle', '2026-12-20T10:05:00.000Z', {
    circle: { _id: 'c2', name: 'حلقة أخرى' },
  });
  const pendingSession = make('pending', '2026-12-20T10:05:00.000Z', { status: 'pending' });
  const regularSession = make('regular', '2026-12-20T10:05:00.000Z', { type: 'regular' });
  const all = [pastOld, recentlyEnded, next, current, otherCircle, pendingSession, regularSession];

  // Prefer a currently running session, then nearest upcoming, then most recently ended (never oldest).
  const pick = (sessions, circleId = 'c1', nowMs = now) =>
    contracts.pickPreferredCircleQueueSession(sessions, circleId, nowMs)?._id || null;
  assert.equal(pick(all), 'current');
  assert.equal(pick(all.filter((session) => session._id !== 'current')), 'next');
  assert.equal(
    pick([pastOld, recentlyEnded, otherCircle, pendingSession, regularSession]),
    'recently-ended'
  );
  assert.equal(pick([otherCircle, pastOld]), 'past-old');
  assert.equal(pick([otherCircle, pendingSession, regularSession]), null);
  assert.equal(pick(all, 'c2'), 'other-circle');
  assert.equal(pick(all, 'missing-circle'), null);

  // Home/More (no sessionId) and circle-only links stay unbound; an explicit valid session binds.
  const circles = [{ _id: 'c1' }, { _id: 'c2' }];
  const unbound = contracts.resolveInitialCircleQueueBinding({
    sessions: all,
    circles,
    requestedSessionId: '',
    requestedCircleId: '',
  });
  assert.equal(unbound.circleId, 'c1');
  assert.equal(unbound.sessionId, '');
  assert.equal(unbound.activeSession, null);
  const circleOnly = contracts.resolveInitialCircleQueueBinding({
    sessions: all,
    circles,
    requestedCircleId: 'c1',
  });
  assert.equal(circleOnly.circleId, 'c1');
  assert.equal(circleOnly.sessionId, '');
  assert.equal(circleOnly.activeSession, null);
  const explicit = contracts.resolveInitialCircleQueueBinding({
    sessions: all,
    circles,
    requestedSessionId: 'next',
    requestedCircleId: 'c1',
  });
  assert.equal(explicit.circleId, 'c1');
  assert.equal(explicit.sessionId, 'next');
  assert.equal(explicit.activeSession._id, 'next');
  const explicitNoCircle = contracts.resolveInitialCircleQueueBinding({
    sessions: all,
    circles,
    requestedSessionId: 'other-circle',
  });
  assert.equal(explicitNoCircle.circleId, 'c2');
  assert.equal(explicitNoCircle.sessionId, 'other-circle');
  const mismatched = contracts.resolveInitialCircleQueueBinding({
    sessions: all,
    circles,
    requestedSessionId: 'other-circle',
    requestedCircleId: 'c1',
  });
  assert.equal(mismatched.circleId, 'c1');
  assert.equal(mismatched.sessionId, '');
  assert.equal(mismatched.activeSession, null);
  for (const badSessionId of ['gone', 'pending', 'regular']) {
    const invalid = contracts.resolveInitialCircleQueueBinding({
      sessions: all,
      circles,
      requestedSessionId: badSessionId,
      requestedCircleId: '',
    });
    assert.equal(invalid.circleId, 'c1');
    assert.equal(invalid.sessionId, '');
    assert.equal(invalid.activeSession, null);
  }
  assert.deepEqual(contracts.resolveInitialCircleQueueBinding({ sessions: [], circles: [] }), {
    circleId: '',
    sessionId: '',
    activeSession: null,
  });
});

test('US-012 handoff snapshot marks last student done and store serializes writes, awaits pending handoff, isolates sessions, and clears safely', async () => {
  const { createCircleQueueDraftStore } = require('../.tmp-test-build/lib/circleQueueDraftStore.js');
  const circle = { _id: 'circle-1', name: 'حلقة الفجر' };
  const session = {
    _id: 'session-A',
    type: 'group_circle',
    status: 'accepted',
    circle,
    attendance: [
      { student: { _id: 's1', name: 'أحمد' }, status: 'pending' },
      { student: { _id: 's2', name: 'يوسف' }, status: 'pending' },
    ],
  };
  const sessionB = {
    _id: 'session-B',
    type: 'group_circle',
    status: 'accepted',
    circle,
    attendance: [{ student: { _id: 's2', name: 'يوسف' }, status: 'pending' }],
  };
  const initial = contracts.buildCircleQueueRoster(session, 'Student');

  // Simulate: s1 already graded; last student s2 marked done in the same render.
  const beforeLastDone = initial.map((row, idx) =>
    idx === 0 ? { ...row, done: true, memorization: 4 } : row
  );
  const handoffSnapshot = contracts.buildCircleQueueHandoffSnapshot(beforeLastDone, 's2');
  assert.equal(handoffSnapshot.find((row) => row.studentId === 's2').done, true);
  assert.equal(handoffSnapshot.find((row) => row.studentId === 's2').skipped, false);
  assert.equal(handoffSnapshot.find((row) => row.studentId === 's1').memorization, 4);
  // The stale pre-completion snapshot would have lost s2's grade on handoff.
  assert.equal(beforeLastDone.find((row) => row.studentId === 's2').done, false);

  const data = new Map();
  let delayPlanner = null;
  let setCalls = 0;
  const storage = {
    async get(key) {
      const raw = data.get(key);
      return raw === undefined ? null : JSON.parse(raw);
    },
    async set(key, value) {
      setCalls += 1;
      const delay = delayPlanner ? delayPlanner(setCalls, key, value) : 0;
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      data.set(key, JSON.stringify(value));
    },
    async clear(key) {
      data.delete(key);
    },
  };
  const store = createCircleQueueDraftStore(storage);
  const keyA1 = contracts.getCircleQueueDraftKey('session-A', 's1');
  const keyA2 = contracts.getCircleQueueDraftKey('session-A', 's2');

  // Handoff snapshot is persisted and reloads with the last student done:true.
  await store.saveCircleQueueDraft('session-A', 'circle-1', handoffSnapshot);
  const rawA = await store.loadCircleQueueDraftRawMap('session-A', ['s1', 's2']);
  const resolvedA = contracts.resolveCircleQueueDraftEntries({
    session,
    storedByKey: rawA,
    fallbackName: 'Student',
  });
  assert.equal(resolvedA.find((row) => row.studentId === 's1').memorization, 4);
  assert.equal(resolvedA.find((row) => row.studentId === 's2').done, true);
  assert.equal(resolvedA.find((row) => row.studentId === 's2').skipped, false);

  // Per-session isolation through the bridge store: B can never overwrite/read A.
  await store.saveCircleQueueDraft('session-B', 'circle-1', [
    { ...initial[0], studentId: 's2', name: 'يوسف', memorization: 1, done: true },
  ]);
  const rawB = await store.loadCircleQueueDraftRawMap('session-B', ['s1', 's2']);
  assert.deepEqual(Object.keys(rawB), [contracts.getCircleQueueDraftKey('session-B', 's2')]);
  const resolvedB = contracts.resolveCircleQueueDraftEntries({
    session: sessionB,
    storedByKey: rawB,
    fallbackName: 'Student',
  });
  assert.equal(resolvedB.length, 1);
  assert.equal(resolvedB[0].studentId, 's2');
  assert.equal(resolvedB[0].memorization, 1);
  const rawAAgain = await store.loadCircleQueueDraftRawMap('session-A', ['s1', 's2']);
  assert.equal(rawAAgain[keyA1].entry.memorization, 4);
  assert.equal(rawAAgain[keyA2].entry.done, true);
  // A legacy/unbound draft inserted under the old key stays unreadable.
  data.set('circle_queue_draft_circle-1', JSON.stringify({ circleId: 'circle-1', entries: [] }));
  const rawAfterLegacy = await store.loadCircleQueueDraftRawMap('session-A', ['s1', 's2']);
  assert.deepEqual(Object.keys(rawAfterLegacy).sort(), [keyA1, keyA2].sort());

  // Overlapping writes: the first storage write is slow, the second fast; serialization
  // guarantees the newer payload lands last instead of being overwritten by the old one.
  delayPlanner = (call) => (call === 1 ? 35 : 5);
  setCalls = 0;
  const slowOld = store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 1,
    note: 'older-slow',
  });
  const fastNew = store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 5,
    note: 'newer-fast',
  });
  await Promise.all([slowOld, fastNew]);
  let read = await store.loadCircleQueueDraftRawMap('session-A', ['s1']);
  assert.equal(read[keyA1].entry.memorization, 5);
  assert.equal(read[keyA1].entry.note, 'newer-fast');

  // Handoff saveAll is queued after an earlier slow edit and awaits it before resolving.
  delayPlanner = (call) => (call === 1 ? 35 : 0);
  setCalls = 0;
  const pendingEdit = store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 2,
    note: 'pending-before-handoff',
  });
  let handoffResolved = false;
  const handoffPromise = store
    .saveCircleQueueDraft(
      'session-A',
      'circle-1',
      handoffSnapshot.map((row) =>
        row.studentId === 's1' ? { ...row, memorization: 5, note: 'handoff-snapshot' } : row
      )
    )
    .then(() => {
      handoffResolved = true;
    });
  await pendingEdit;
  await handoffPromise;
  assert.equal(handoffResolved, true);
  read = await store.loadCircleQueueDraftRawMap('session-A', ['s1', 's2']);
  assert.equal(read[keyA1].entry.memorization, 5);
  assert.equal(read[keyA1].entry.note, 'handoff-snapshot');
  assert.equal(read[keyA2].entry.done, true);

  // Fire-and-forget writes are drained by flush, and load waits for pending writes.
  delayPlanner = (call) => (call === 1 ? 30 : 5);
  setCalls = 0;
  store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 1,
    note: 'fire-older',
  });
  store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 4,
    note: 'fire-newer',
  });
  await store.flushCircleQueueDraftWrites();
  read = await store.loadCircleQueueDraftRawMap('session-A', ['s1']);
  assert.equal(read[keyA1].entry.memorization, 4);
  assert.equal(read[keyA1].entry.note, 'fire-newer');

  delayPlanner = () => 25;
  setCalls = 0;
  const pendingRead = store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 3,
    note: 'read-after-pending',
  });
  const readWhilePending = await store.loadCircleQueueDraftRawMap('session-A', ['s1']);
  assert.equal(readWhilePending[keyA1].entry.memorization, 3);
  assert.equal(readWhilePending[keyA1].entry.note, 'read-after-pending');
  await pendingRead;

  // Clearing A waits for its in-flight write and never touches session B.
  delayPlanner = (call) => (call === 1 ? 30 : 0);
  setCalls = 0;
  const slowBeforeClear = store.saveCircleQueueDraftEntry('session-A', 'circle-1', {
    ...initial[0],
    memorization: 1,
    note: 'must-not-resurrect',
  });
  const clearPromise = store.clearCircleQueueDraft('session-A', ['s1', 's2']);
  await Promise.all([slowBeforeClear, clearPromise]);
  assert.deepEqual(await store.loadCircleQueueDraftRawMap('session-A', ['s1', 's2']), {});
  const rawBAfterClear = await store.loadCircleQueueDraftRawMap('session-B', ['s2']);
  assert.deepEqual(Object.keys(rawBAfterClear), [contracts.getCircleQueueDraftKey('session-B', 's2')]);
});

test('US-014 wallet payout sign, styling tone, and label depend on type+status (pending/completed/rejected/cancelled)', () => {
  const tx = (status) => ({ type: 'payout', status, amount: 250, currency: 'EGP' });

  const completed = contracts.getFinanceTransactionDisplay(tx('completed'), 'en');
  assert.equal(completed.flow, 'out');
  assert.equal(completed.isDeducted, true);
  assert.equal(completed.sign, '-');
  assert.equal(completed.amountTone, 'negative');
  assert.match(completed.label, /Completed payout/i);

  const pending = contracts.getFinanceTransactionDisplay(tx('pending'), 'en');
  assert.equal(pending.flow, 'pending');
  assert.equal(pending.isDeducted, false);
  assert.equal(pending.sign, '');
  assert.equal(pending.amountTone, 'pending');
  assert.notEqual(pending.amountTone, 'negative');
  assert.match(pending.label, /pending review/i);

  const rejected = contracts.getFinanceTransactionDisplay(tx('rejected'), 'en');
  assert.equal(rejected.flow, 'neutral');
  assert.equal(rejected.isDeducted, false);
  assert.equal(rejected.sign, '');
  assert.equal(rejected.amountTone, 'neutral');
  assert.match(rejected.label, /rejected.*not deducted/i);

  const cancelled = contracts.getFinanceTransactionDisplay(tx('cancelled'), 'en');
  assert.equal(cancelled.flow, 'neutral');
  assert.equal(cancelled.isDeducted, false);
  assert.equal(cancelled.sign, '');
  assert.equal(cancelled.amountTone, 'neutral');
  assert.match(cancelled.label, /cancelled.*not deducted/i);

  // Arabic labels clearly state not-deducted for rejected/cancelled payouts.
  const rejectedAr = contracts.getFinanceTransactionDisplay(tx('rejected'), 'ar');
  assert.equal(rejectedAr.sign, '');
  assert.equal(rejectedAr.amountTone, 'neutral');
  assert.match(rejectedAr.label, /لم يُخصم/);
  const cancelledAr = contracts.getFinanceTransactionDisplay(tx('cancelled'), 'ar');
  assert.equal(cancelledAr.sign, '');
  assert.match(cancelledAr.label, /لم يُخصم/);

  // Deductions follow the same type+status rules; earnings stay credits only when completed.
  const deductionDone = contracts.getFinanceTransactionDisplay({ type: 'deduction', status: 'completed' }, 'en');
  assert.equal(deductionDone.sign, '-');
  assert.equal(deductionDone.isDeducted, true);
  const deductionRejected = contracts.getFinanceTransactionDisplay({ type: 'deduction', status: 'rejected' }, 'en');
  assert.equal(deductionRejected.sign, '');
  assert.equal(deductionRejected.isDeducted, false);
  assert.equal(deductionRejected.amountTone, 'neutral');
  const earning = contracts.getFinanceTransactionDisplay({ type: 'session_earning', status: 'completed' }, 'en');
  assert.equal(earning.flow, 'in');
  assert.equal(earning.sign, '+');
  assert.equal(earning.amountTone, 'positive');
  const pendingEarning = contracts.getFinanceTransactionDisplay({ type: 'session_earning', status: 'pending' }, 'en');
  assert.equal(pendingEarning.sign, '');
  assert.equal(pendingEarning.amountTone, 'pending');
});

test('US-014 reviews: paged >50-review response uses all-time server aggregates instead of recomputing from the latest 50', () => {
  const latestFifty = Array.from({ length: 50 }, (_, i) => ({
    _id: `r${i}`,
    rating: 5,
    categories: { teaching: 5, patience: 5, communication: 5, punctuality: 5 },
  }));
  const serverSummary = contracts.resolveTeacherReviewSummary({
    reviews: latestFifty,
    averageRating: 4.3,
    totalReviews: 60,
    ratingBreakdown: { 5: 50, 4: 0, 3: 0, 2: 0, 1: 10 },
    categoryAverages: { teaching: 4.2, patience: 4.8, communication: 4.6, punctuality: 4.9 },
  });
  assert.equal(serverSummary.usedServerBreakdown, true);
  assert.equal(serverSummary.usedServerCategoryAverages, true);
  assert.equal(serverSummary.totalReviews, 60);
  assert.equal(serverSummary.averageRating, 4.3);
  assert.deepEqual(serverSummary.ratingBreakdown, { 5: 50, 4: 0, 3: 0, 2: 0, 1: 10 });
  assert.equal([5, 4, 3, 2, 1].reduce((sum, s) => sum + serverSummary.ratingBreakdown[s], 0), 60);
  assert.deepEqual(serverSummary.categoryAverages, {
    teaching: 4.2,
    patience: 4.8,
    communication: 4.6,
    punctuality: 4.9,
  });
  // Recomputing from the 50-item page would wrongly show 5.0 and no 1★ reviews.
  assert.notEqual(serverSummary.averageRating, 5);
  assert.equal(serverSummary.ratingBreakdown[5], 50);
  assert.equal(serverSummary.ratingBreakdown[1], 10);

  // Legacy server without aggregate fields still falls back to the loaded page for backwards compatibility.
  const legacy = contracts.resolveTeacherReviewSummary({
    reviews: [
      { rating: 5, categories: { teaching: 5, patience: 4, communication: 5, punctuality: 5 } },
      { rating: 4, categories: { teaching: 4, patience: 5, communication: 3, punctuality: 5 } },
    ],
    averageRating: 4.5,
    totalReviews: 2,
  });
  assert.equal(legacy.usedServerBreakdown, false);
  assert.equal(legacy.usedServerCategoryAverages, false);
  assert.deepEqual(legacy.ratingBreakdown, { 5: 1, 4: 1, 3: 0, 2: 0, 1: 0 });
  assert.deepEqual(legacy.categoryAverages, { teaching: 4.5, patience: 4.5, communication: 4, punctuality: 5 });
});

test('US-014 backend aggregate covers ALL teacher reviews (>50), not just the latest 50-row page', () => {
  const { aggregateTeacherReviewStats } = require('../../../backend/services/teacherReviewStats.js');
  const reviews = [];
  // 10 older reviews (outside the latest-50 page): 1★, low categories.
  for (let i = 0; i < 10; i += 1) {
    reviews.push({
      rating: 1,
      categories: { teaching: 2, patience: 3, communication: 1, punctuality: 2 },
    });
  }
  // Latest 50 reviews: 5★, high categories.
  for (let i = 0; i < 50; i += 1) {
    reviews.push({
      rating: 5,
      categories: { teaching: 5, patience: 5, communication: 5, punctuality: 5 },
    });
  }
  const stats = aggregateTeacherReviewStats(reviews);
  assert.equal(stats.totalReviews, 60);
  assert.deepEqual(stats.ratingBreakdown, { 5: 50, 4: 0, 3: 0, 2: 0, 1: 10 });
  assert.equal(stats.averageRating, 4.3); // (50*5 + 10*1) / 60 = 4.333 -> 4.3
  assert.deepEqual(stats.categoryAverages, {
    teaching: 4.5, // (50*5 + 10*2) / 60
    patience: 4.7, // (50*5 + 10*3) / 60 = 4.666 -> 4.7
    communication: 4.3, // (50*5 + 10*1) / 60 = 4.333 -> 4.3
    punctuality: 4.5,
  });

  // Prove this differs from aggregating only the latest-50 page.
  const latestPageStats = aggregateTeacherReviewStats(reviews.slice(-50));
  assert.equal(latestPageStats.totalReviews, 50);
  assert.equal(latestPageStats.ratingBreakdown[1], 0);
  assert.equal(latestPageStats.averageRating, 5);
  assert.notDeepEqual(latestPageStats.categoryAverages, stats.categoryAverages);

  // Empty teacher stays zeroed.
  assert.deepEqual(aggregateTeacherReviewStats([]), {
    ratingBreakdown: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    categoryAverages: { teaching: 0, patience: 0, communication: 0, punctuality: 0 },
    averageRating: 0,
    totalReviews: 0,
  });
});

test('US-015 join gate: lifecycle.joinOpen is authoritative; closed-before labels the opening time; closed-after/ended and missing lifecycle stay disabled', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  const opensAt = '2026-12-20T10:20:00Z';
  const closesAt = '2026-12-20T12:00:00Z';
  const pastOpensAt = '2026-12-20T07:30:00Z';
  const pastClosesAt = '2026-12-20T09:30:00Z';
  const iso = (value) => new Date(value).toISOString();
  const clock = (iso, locale) =>
    new Date(iso).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' });
  const gate = (session, locale, extra = {}) =>
    contracts.getSessionJoinGate(session, locale, { nowMs: now, ...extra });

  // Open: server joinOpen=true wins even if the local scheduledAt looks far in the future.
  const openSession = {
    status: 'accepted',
    scheduledAt: '2027-01-01T00:00:00Z',
    lifecycle: { joinOpen: true, joinPhase: 'open', opensAt, closesAt },
  };
  const openEn = gate(openSession, 'en');
  assert.equal(openEn.state, 'open');
  assert.equal(openEn.canJoin, true);
  assert.equal(openEn.label, 'Join Room');
  assert.equal(openEn.opensAt, iso(opensAt));
  assert.equal(openEn.closesAt, iso(closesAt));
  assert.equal(gate(openSession, 'ar').label, 'دخول القاعة');
  assert.equal(gate(openSession, 'ar', { openLabel: 'دخول قاعة الحلقة' }).label, 'دخول قاعة الحلقة');
  assert.equal(gate(openSession, 'en', { openLabel: 'Enter Classroom' }).canJoin, true);

  // joinOpen=false wins over any local startAt heuristic (even with joinPhase='open' and scheduledAt=now).
  const explicitlyClosed = {
    status: 'accepted',
    scheduledAt: new Date(now).toISOString(),
    lifecycle: { joinOpen: false, joinPhase: 'open', opensAt: pastOpensAt, closesAt },
  };
  assert.equal(gate(explicitlyClosed, 'en').state, 'closed_after');
  assert.equal(gate(explicitlyClosed, 'en').canJoin, false);

  // Closed before opening: disabled label carries the opening time in both languages.
  const beforeOpen = {
    status: 'accepted',
    scheduledAt: '2026-12-20T10:50:00Z',
    lifecycle: { joinOpen: false, joinPhase: 'early', opensAt, closesAt },
  };
  const beforeAr = gate(beforeOpen, 'ar');
  const beforeEn = gate(beforeOpen, 'en');
  assert.equal(beforeAr.state, 'closed_before');
  assert.equal(beforeAr.canJoin, false);
  assert.ok(beforeAr.label.includes(clock(opensAt, 'ar')));
  assert.match(beforeAr.label, /^يفتح الدخول/);
  assert.ok(beforeAr.hint.includes(clock(opensAt, 'ar')));
  assert.equal(beforeEn.state, 'closed_before');
  assert.equal(beforeEn.canJoin, false);
  assert.equal(beforeEn.label, `Opens at ${clock(opensAt, 'en')}`);
  assert.ok(beforeEn.hint.includes(clock(opensAt, 'en')));
  assert.match(beforeEn.hint, /30 minutes before/);

  // Without joinPhase, timestamps still explain why the server closed the gate (joinOpen stays false).
  const beforeOpenNoPhase = {
    status: 'accepted',
    scheduledAt: '2026-12-20T10:50:00Z',
    lifecycle: { joinOpen: false, opensAt, closesAt },
  };
  assert.equal(gate(beforeOpenNoPhase, 'en').state, 'closed_before');
  assert.equal(gate(beforeOpenNoPhase, 'en').label, `Opens at ${clock(opensAt, 'en')}`);

  // Closed after/expired: never offers a future "opens at" prompt.
  const afterClose = {
    status: 'accepted',
    scheduledAt: '2026-12-20T08:00:00Z',
    lifecycle: { joinOpen: false, joinPhase: 'expired', opensAt: pastOpensAt, closesAt: pastClosesAt },
  };
  const afterAr = gate(afterClose, 'ar');
  const afterEn = gate(afterClose, 'en');
  assert.equal(afterAr.state, 'closed_after');
  assert.equal(afterAr.canJoin, false);
  assert.equal(afterAr.label, 'انتهت نافذة الدخول');
  assert.ok(afterAr.hint.includes(clock(pastOpensAt, 'ar')));
  assert.match(afterAr.hint, /انتهت نافذة الدخول/);
  assert.equal(afterEn.state, 'closed_after');
  assert.equal(afterEn.canJoin, false);
  assert.equal(afterEn.label, 'Join window closed');
  assert.match(afterEn.hint, /ended/);
  assert.ok(afterEn.hint.includes(clock(pastOpensAt, 'en')));

  // Without joinPhase, closesAt in the past still resolves to closed_after.
  const afterNoPhase = {
    status: 'accepted',
    lifecycle: { joinOpen: false, opensAt: pastOpensAt, closesAt: pastClosesAt },
  };
  assert.equal(gate(afterNoPhase, 'en').state, 'closed_after');
  // Bare closed lifecycle (no timestamps) still disables the button with a closed label.
  const bareClosed = gate({ status: 'accepted', lifecycle: { joinOpen: false } }, 'en');
  assert.equal(bareClosed.state, 'closed_after');
  assert.equal(bareClosed.canJoin, false);
  assert.equal(bareClosed.label, 'Join window closed');
  assert.equal(bareClosed.opensAt, null);

  // Ended and non-accepted sessions are disabled for their own reasons (not "opens at").
  const completed = gate(
    { status: 'completed', lifecycle: { joinOpen: false, joinPhase: 'expired', opensAt: pastOpensAt, closesAt: pastClosesAt } },
    'en'
  );
  assert.equal(completed.state, 'ended');
  assert.equal(completed.canJoin, false);
  assert.equal(completed.label, 'Session ended');
  assert.ok(completed.hint.includes(clock(pastOpensAt, 'en')));
  assert.equal(
    gate({ status: 'completed', lifecycle: { joinOpen: false } }, 'ar').label,
    'انتهت الحصة'
  );
  for (const status of ['rejected', 'cancelled', 'no-show']) {
    const ended = gate({ status, lifecycle: { joinOpen: false, opensAt, closesAt } }, 'en');
    assert.equal(ended.state, 'ended');
    assert.equal(ended.canJoin, false);
    assert.equal(ended.label, 'Session not open for joining');
  }
  const pending = gate({ status: 'pending', lifecycle: { joinOpen: false, joinPhase: 'early', opensAt, closesAt } }, 'en');
  assert.equal(pending.state, 'unavailable');
  assert.equal(pending.canJoin, false);
  assert.equal(pending.label, 'Awaiting acceptance');
  assert.doesNotMatch(pending.label, /Opens at/);

  // Missing/legacy/malformed lifecycle fails closed even when scheduledAt is inside the join window.
  const withinWindowStart = new Date(now + 5 * 60 * 1000).toISOString();
  const missingCases = [
    { status: 'accepted', scheduledAt: withinWindowStart },
    { status: 'accepted', scheduledAt: withinWindowStart, lifecycle: null },
    { status: 'accepted', scheduledAt: withinWindowStart, lifecycle: {} },
    { status: 'accepted', scheduledAt: withinWindowStart, lifecycle: { joinOpen: 'true', opensAt } },
    null,
    undefined,
  ];
  for (const session of missingCases) {
    const arGate = gate(session, 'ar');
    const enGate = gate(session, 'en');
    assert.equal(arGate.state, 'missing_lifecycle');
    assert.equal(arGate.canJoin, false);
    assert.equal(arGate.label, 'نافذة الدخول غير متاحة');
    assert.match(arGate.hint, /حدّث الصفحة/);
    assert.equal(enGate.state, 'missing_lifecycle');
    assert.equal(enGate.canJoin, false);
    assert.equal(enGate.label, 'Join window unavailable');
    assert.match(enGate.hint, /Refresh/);
  }
});

test('US-015 join error mapping: MEETING_OUTSIDE_JOIN_WINDOW becomes a clear bilingual message; other errors pass through', () => {
  const now = Date.parse('2026-12-20T10:00:00Z');
  const futureOpensAt = '2026-12-20T10:20:00Z';
  const futureClosesAt = '2026-12-20T12:00:00Z';
  const pastOpensAt = '2026-12-20T07:30:00Z';
  const pastClosesAt = '2026-12-20T09:30:00Z';
  const iso = (value) => new Date(value).toISOString();
  const clock = (iso, locale) =>
    new Date(iso).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' });

  // Raw backend shape from backend/routes/meetings.js.
  const rawBefore = {
    error: 'Meeting access is available only near the scheduled session time',
    code: 'MEETING_OUTSIDE_JOIN_WINDOW',
    opensAt: futureOpensAt,
    closesAt: futureClosesAt,
  };
  const beforeAr = contracts.resolveSessionJoinError(rawBefore, 'ar', now);
  const beforeEn = contracts.resolveSessionJoinError(rawBefore, 'en', now);
  assert.equal(beforeAr.isOutsideJoinWindow, true);
  assert.equal(beforeAr.code, 'MEETING_OUTSIDE_JOIN_WINDOW');
  assert.equal(beforeAr.opensAt, iso(futureOpensAt));
  assert.equal(beforeAr.closesAt, iso(futureClosesAt));
  assert.match(beforeAr.message, /لم تُفتح القاعة بعد/);
  assert.ok(beforeAr.message.includes(clock(futureOpensAt, 'ar')));
  assert.doesNotMatch(beforeAr.message, /Meeting access is available/);
  assert.equal(beforeEn.isOutsideJoinWindow, true);
  assert.match(beforeEn.message, /not open yet/);
  assert.ok(beforeEn.message.includes(clock(futureOpensAt, 'en')));
  assert.match(beforeEn.message, /30 minutes before/);

  // ApiError shape thrown by src/lib/api.ts (backend/routes/live.js puts message+code on the body).
  const apiError = Object.assign(new Error('The academy room opens 30 minutes before the lesson'), {
    status: 403,
    code: 'MEETING_OUTSIDE_JOIN_WINDOW',
    data: { code: 'MEETING_OUTSIDE_JOIN_WINDOW', opensAt: futureOpensAt, closesAt: futureClosesAt },
  });
  const apiEn = contracts.resolveSessionJoinError(apiError, 'en', now);
  assert.equal(apiEn.isOutsideJoinWindow, true);
  assert.equal(apiEn.opensAt, iso(futureOpensAt));
  assert.ok(apiEn.message.includes(clock(futureOpensAt, 'en')));
  assert.doesNotMatch(apiEn.message, /academy room opens/);
  const nestedRaw = { message: 'outside window', data: { code: 'MEETING_OUTSIDE_JOIN_WINDOW', opensAt: futureOpensAt, closesAt: futureClosesAt } };
  assert.equal(contracts.resolveSessionJoinError(nestedRaw, 'ar', now).opensAt, iso(futureOpensAt));

  // Expired window: closed message, not a future opening prompt.
  const expired = {
    error: 'Meeting access is available only near the scheduled session time',
    code: 'MEETING_OUTSIDE_JOIN_WINDOW',
    opensAt: pastOpensAt,
    closesAt: pastClosesAt,
  };
  const expiredAr = contracts.resolveSessionJoinError(expired, 'ar', now);
  const expiredEn = contracts.resolveSessionJoinError(expired, 'en', now);
  assert.equal(expiredAr.isOutsideJoinWindow, true);
  assert.match(expiredAr.message, /انتهت نافذة الدخول/);
  assert.doesNotMatch(expiredAr.message, /لم تُفتح/);
  assert.equal(expiredEn.isOutsideJoinWindow, true);
  assert.match(expiredEn.message, /has closed/);
  assert.doesNotMatch(expiredEn.message, /not open yet/);

  // Window error without timestamps still explains the join window in both languages.
  const bareWindowError = { code: 'MEETING_OUTSIDE_JOIN_WINDOW' };
  const bareAr = contracts.resolveSessionJoinError(bareWindowError, 'ar', now);
  const bareEn = contracts.resolveSessionJoinError(bareWindowError, 'en', now);
  assert.equal(bareAr.isOutsideJoinWindow, true);
  assert.match(bareAr.message, /نافذة الحصة/);
  assert.equal(bareEn.isOutsideJoinWindow, true);
  assert.match(bareEn.message, /session window/);
  assert.match(bareEn.message, /30 minutes before/);

  // Window error without closesAt but with a future opensAt uses the opening time.
  const opensOnly = contracts.resolveSessionJoinError(
    { code: 'MEETING_OUTSIDE_JOIN_WINDOW', data: { opensAt: futureOpensAt } },
    'en',
    now
  );
  assert.equal(opensOnly.isOutsideJoinWindow, true);
  assert.ok(opensOnly.message.includes(clock(futureOpensAt, 'en')));

  // Other backend errors pass through with their own message and are never mislabeled.
  const suspended = contracts.resolveSessionJoinError(
    { code: 'TEACHER_SUSPENDED', message: 'Your account is suspended' },
    'ar',
    now
  );
  assert.equal(suspended.isOutsideJoinWindow, false);
  assert.equal(suspended.code, 'TEACHER_SUSPENDED');
  assert.equal(suspended.message, 'Your account is suspended');
  const network = contracts.resolveSessionJoinError(new Error('Network request failed'), 'en', now);
  assert.equal(network.isOutsideJoinWindow, false);
  assert.equal(network.code, '');
  assert.equal(network.message, 'Network request failed');

  // Missing/empty errors fall back to a localized generic room-entry message.
  assert.match(contracts.resolveSessionJoinError(null, 'ar', now).message, /تعذر فتح القاعة/);
  assert.match(contracts.resolveSessionJoinError({}, 'en', now).message, /Could not open the room/);
  assert.match(contracts.resolveSessionJoinError(new Error(''), 'en', now).message, /Could not open the room/);
});

test('US-015 Home next-session keeps joinable sessions for the full server window (final 30 minutes + short sessions)', () => {
  const { sessionParticipantWindow } = require('../../../backend/services/sessionAccess.js');
  const startIso = '2026-12-20T08:00:00Z';
  const startMs = Date.parse(startIso);
  const at = (minutesAfterStart) => startMs + minutesAfterStart * 60 * 1000;

  // 60-minute session: server closes at +120 min (60 duration + 60 late grace),
  // while the old Home heuristic dropped it at +90 min.
  const full = {
    _id: 'full',
    type: 'regular',
    status: 'accepted',
    scheduledAt: startIso,
    duration: 60,
    lifecycle: {
      joinOpen: true,
      joinPhase: 'open',
      opensAt: '2026-12-20T07:30:00Z',
      closesAt: '2026-12-20T10:00:00Z',
    },
  };
  const serverFull = sessionParticipantWindow({ scheduledAt: startIso, duration: 60 }, at(100));
  assert.equal(serverFull.within, true);
  assert.equal(serverFull.closesAt.getTime(), at(120));
  assert.equal(contracts.resolveSessionJoinClosesAtMs(full), at(120));
  // 09:40 (+100 min): inside the final 30 minutes that Home used to drop.
  assert.equal(contracts.getNextUpcomingSession([full], at(100))?._id, 'full');
  assert.equal(
    contracts.getNextUpcomingSession(
      [{ ...full, lifecycle: { ...full.lifecycle, joinOpen: false } }],
      at(100)
    )?._id,
    'full'
  );
  // The close boundary is inclusive on the server (within = clock <= closesAt).
  assert.equal(
    contracts.getNextUpcomingSession(
      [{ ...full, lifecycle: { ...full.lifecycle, joinOpen: false } }],
      at(120)
    )?._id,
    'full'
  );
  // One millisecond past closesAt with joinOpen=false the session leaves Home.
  assert.equal(
    contracts.getNextUpcomingSession(
      [{ ...full, lifecycle: { ...full.lifecycle, joinOpen: false } }],
      at(120) + 1
    ),
    null
  );
  // Server joinOpen=true stays authoritative over local close-time arithmetic.
  assert.equal(contracts.getNextUpcomingSession([full], at(300))?._id, 'full');

  // Short session duration=5: server enforces the 15-minute floor, so it closes
  // at +75 min; the old heuristic closed it at +35 min (5 duration + 30 grace).
  const shortSession = { _id: 'short', type: 'regular', status: 'accepted', scheduledAt: startIso, duration: 5 };
  const serverShort = sessionParticipantWindow({ scheduledAt: startIso, duration: 5 }, at(70));
  assert.equal(serverShort.within, true);
  assert.equal(serverShort.closesAt.getTime(), at(75));
  assert.equal(contracts.resolveSessionJoinClosesAtMs(shortSession), serverShort.closesAt.getTime());
  assert.equal(contracts.getNextUpcomingSession([shortSession], at(70))?._id, 'short');
  assert.equal(contracts.getNextUpcomingSession([shortSession], at(75))?._id, 'short');
  assert.equal(contracts.getNextUpcomingSession([shortSession], at(75) + 1), null);

  // Missing/zero duration falls back to the server default of 60 min → closes at +120.
  const noDuration = { _id: 'default', type: 'regular', status: 'accepted', scheduledAt: startIso };
  assert.equal(sessionParticipantWindow({ scheduledAt: startIso, duration: 0 }, at(110)).within, true);
  assert.equal(contracts.resolveSessionJoinClosesAtMs(noDuration), at(120));
  assert.equal(contracts.getNextUpcomingSession([noDuration], at(110))?._id, 'default');
  assert.equal(contracts.getNextUpcomingSession([noDuration], at(120) + 1), null);

  // lifecycle.closesAt is authoritative over local duration arithmetic (even when earlier).
  const customClose = {
    _id: 'custom',
    type: 'regular',
    status: 'accepted',
    scheduledAt: startIso,
    duration: 300,
    lifecycle: { joinOpen: false, closesAt: '2026-12-20T09:15:00.000Z' },
  };
  assert.equal(contracts.resolveSessionJoinClosesAtMs(customClose), Date.parse('2026-12-20T09:15:00.000Z'));
  assert.equal(contracts.getNextUpcomingSession([customClose], at(74))?._id, 'custom');
  assert.equal(contracts.getNextUpcomingSession([customClose], at(75) + 1), null);

  // Invalid lifecycle.closesAt falls back to the same server rule; non-accepted
  // statuses are still excluded from Home's next-session selector.
  const invalidClose = { ...full, lifecycle: { joinOpen: false, closesAt: 'not-a-date' } };
  assert.equal(contracts.resolveSessionJoinClosesAtMs(invalidClose), at(120));
  assert.equal(contracts.getNextUpcomingSession([invalidClose], at(110))?._id, 'full');
  assert.equal(contracts.getNextUpcomingSession([{ ...full, status: 'pending' }], at(60)), null);
  assert.equal(contracts.getNextUpcomingSession([{ ...full, status: 'completed' }], at(60)), null);
});
