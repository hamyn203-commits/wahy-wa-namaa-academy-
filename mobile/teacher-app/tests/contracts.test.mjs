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
