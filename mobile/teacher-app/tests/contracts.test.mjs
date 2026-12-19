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
