'use strict';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Pure, deterministic Quranic pedagogy analyzer for Teacher App & Dashboard.
 * Synthesizes:
 * - Last recited position
 * - Open Mushaf mistakes & Tajweed Weak-Spot Radar
 * - Spaced-Repetition Hifz staleness alerts (>= 14 days without revision)
 * - Suggested 3-part Wird (New Hifz + Near Review + Far Review)
 * - Student churn / disengagement early-warning risk
 * - Weekly family digest stats (last 7 days)
 */
function buildStudentPedagogyBrief({
  student = null,
  sessions = [],
  tasks = [],
  mushafProgress = null,
  now = new Date(),
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const studentId = student?._id ? String(student._id) : '';
  const sortedSessions = [...(sessions || [])].sort(
    (a, b) => new Date(b.scheduledAt || 0).getTime() - new Date(a.scheduledAt || 0).getTime()
  );

  // 1. Scan recitation history & attendance from completed/past sessions
  const surahLastSeenMs = new Map();
  let lastRecitation = null;
  let consecutiveAbsences = 0;
  let countingAbsences = true;
  let lastCompletedAtMs = 0;

  const sevenDaysAgoMs = nowMs - (7 * MS_PER_DAY);
  let weeklySessionsCompleted = 0;
  const weeklySurahsSet = new Set();
  const weeklyScores = [];

  for (const sess of sortedSessions) {
    const atMs = new Date(sess.scheduledAt || 0).getTime();
    const isGroup = sess.type === 'group_circle';
    const attEntry = isGroup && Array.isArray(sess.attendance)
      ? sess.attendance.find((a) => a?.student && String(a.student?._id || a.student) === studentId)
      : null;

    if (countingAbsences && atMs <= nowMs) {
      const wasAbsent =
        sess.status === 'no-show'
        || (isGroup && attEntry?.status === 'absent');
      const wasCompleted =
        sess.status === 'completed'
        && (!isGroup || !attEntry || attEntry.status === 'attended');
      if (wasAbsent) {
        consecutiveAbsences += 1;
      } else if (wasCompleted) {
        countingAbsences = false;
      }
    }

    if (sess.status !== 'completed') continue;
    if (isGroup && attEntry && attEntry.status !== 'attended') continue;

    if (atMs > lastCompletedAtMs) lastCompletedAtMs = atMs;

    const report = Array.isArray(sess.studentReports)
      ? sess.studentReports.find((r) => r?.student && String(r.student?._id || r.student) === studentId)
      : null;
    const ev = sess.teacherEvaluation || null;

    const surahName = String(report?.surahRecited || ev?.surahRecited || '').trim();
    const fromAyah = report?.fromAyah ?? ev?.fromAyah ?? null;
    const toAyah = report?.toAyah ?? ev?.toAyah ?? null;
    const nextHomework = String(report?.nextHomework || ev?.nextHomework || '').trim();
    const memScore = report?.memorizationScore != null
      ? Number(report.memorizationScore) / 2
      : ev?.memorization != null
        ? Number(ev.memorization)
        : null;
    const tajScore = report?.tajweedScore != null
      ? Number(report.tajweedScore) / 2
      : ev?.tajweed != null
        ? Number(ev.tajweed)
        : null;

    if (atMs >= sevenDaysAgoMs) {
      weeklySessionsCompleted += 1;
      if (surahName) weeklySurahsSet.add(surahName);
      if (memScore != null && Number.isFinite(memScore)) weeklyScores.push(memScore);
      if (tajScore != null && Number.isFinite(tajScore)) weeklyScores.push(tajScore);
    }

    if (surahName) {
      if (!lastRecitation) {
        lastRecitation = {
          surahRecited: surahName,
          fromAyah,
          toAyah,
          nextHomework,
          scheduledAt: sess.scheduledAt,
        };
      }
      const prevSeen = surahLastSeenMs.get(surahName) || 0;
      if (atMs > prevSeen) {
        surahLastSeenMs.set(surahName, atMs);
      }
    }
  }

  // 2. Spaced-Repetition Hifz staleness alerts (surahs not revised in >= 14 days)
  const staleSurahs = [];
  for (const [surahName, lastMs] of surahLastSeenMs.entries()) {
    const daysSince = Math.floor((nowMs - lastMs) / MS_PER_DAY);
    if (daysSince >= 14) {
      staleSurahs.push({
        surahName,
        daysSince,
        lastReviewedAt: new Date(lastMs).toISOString(),
        urgency: daysSince >= 30 ? 'high' : 'medium',
      });
    }
  }
  staleSurahs.sort((a, b) => b.daysSince - a.daysSince);

  // 3. Mushaf annotations & Tajweed Weak-Spot Radar
  const allAnnotations = Array.isArray(mushafProgress?.annotations) ? mushafProgress.annotations : [];
  const openAnnotations = allAnnotations.filter((a) => !a?.resolved);
  const resolvedThisWeek = allAnnotations.filter(
    (a) => a?.resolved && a.resolvedAt && new Date(a.resolvedAt).getTime() >= sevenDaysAgoMs
  ).length;

  const counts = { memorization: 0, tajweed: 0, tashkeel: 0 };
  for (const a of allAnnotations) {
    if (a?.type === 'memorization') counts.memorization += 1;
    else if (a?.type === 'tajweed') counts.tajweed += 1;
    else if (a?.type === 'tashkeel') counts.tashkeel += 1;
  }
  const totalAnn = counts.memorization + counts.tajweed + counts.tashkeel;
  const pct = (n) => (totalAnn > 0 ? Math.round((n / totalAnn) * 100) : 0);

  let dominantWeakSpot = null;
  if (totalAnn > 0) {
    const ranked = [
      { key: 'tajweed', count: counts.tajweed, pct: pct(counts.tajweed), ar: 'أحكام التجويد والمخارج', en: 'Tajweed & Makharij' },
      { key: 'memorization', count: counts.memorization, pct: pct(counts.memorization), ar: 'تثبيت الحفظ والمتشابهات', en: 'Hifz Retention' },
      { key: 'tashkeel', count: counts.tashkeel, pct: pct(counts.tashkeel), ar: 'ضبط التشكيل والحركات', en: 'Tashkeel & Vowels' },
    ].sort((a, b) => b.count - a.count);
    if (ranked[0].count > 0) dominantWeakSpot = ranked[0];
  }

  const tajweedRadar = {
    totalNotes: totalAnn,
    openNotesCount: openAnnotations.length,
    breakdown: {
      memorization: { count: counts.memorization, pct: pct(counts.memorization) },
      tajweed: { count: counts.tajweed, pct: pct(counts.tajweed) },
      tashkeel: { count: counts.tashkeel, pct: pct(counts.tashkeel) },
    },
    dominantWeakSpot,
    topOpenNotes: openAnnotations.slice(0, 5).map((a) => ({
      _id: String(a._id || ''),
      surahNumber: a.surahNumber,
      surahName: a.surahName || `سورة ${a.surahNumber}`,
      ayahNumber: a.ayahNumber,
      wordText: a.wordText || '',
      type: a.type,
      note: a.note || '',
    })),
  };

  // 4. Homework health
  const taskList = Array.isArray(tasks) ? tasks : [];
  const pendingTasks = taskList.filter((t) => t.status === 'pending');
  const submittedTasks = taskList.filter((t) => t.status === 'submitted');
  const overdueTasks = pendingTasks.filter(
    (t) => t.dueDate && new Date(t.dueDate).getTime() < (nowMs - (2 * MS_PER_DAY))
  );
  const completedTasksThisWeek = taskList.filter(
    (t) => t.status === 'done' && t.reviewedAt && new Date(t.reviewedAt).getTime() >= sevenDaysAgoMs
  ).length;

  // 5. Suggested 3-Part Quranic Wird (حفظ جديد + مراجعة قريبة + مراجعة بعيدة)
  const lastSurahLabel = lastRecitation?.surahRecited || '';
  const nextAyahStart = lastRecitation?.toAyah ? Number(lastRecitation.toAyah) + 1 : 1;
  const suggestedWird = {
    newHifz: lastSurahLabel
      ? {
          ar: `استكمال ${lastSurahLabel} بدءاً من الآية ${nextAyahStart}`,
          en: `Continue ${lastSurahLabel} starting from Ayah ${nextAyahStart}`,
        }
      : {
          ar: 'تحديد المقطع الجديد حسب مستوى الطالب في المقرر',
          en: 'Assign new memorization passage per student level',
        },
    nearReview: lastSurahLabel
      ? {
          ar: `ربط ومراجعة آخر مقطع محفوظ في ${lastSurahLabel}`,
          en: `Link and review recent passage in ${lastSurahLabel}`,
        }
      : {
          ar: 'مراجعة ورد الحصة السابقة قبل البدء بالجديد',
          en: 'Review previous session passage before new verses',
        },
    farReview: staleSurahs.length > 0
      ? {
          ar: `تثبيت ${staleSurahs[0].surahName} (لم تُراجع منذ ${staleSurahs[0].daysSince} يوماً)`,
          en: `Revise ${staleSurahs[0].surahName} (${staleSurahs[0].daysSince} days since last review)`,
        }
      : {
          ar: 'مراجعة صفحة من المحفوظ القديم لتثبيت الختمة',
          en: 'Revise 1 page of earlier memorized Juz for retention',
        },
  };

  // 6. Churn / Engagement Early-Warning Risk
  const daysSinceLastCompleted = lastCompletedAtMs > 0
    ? Math.floor((nowMs - lastCompletedAtMs) / MS_PER_DAY)
    : null;
  const reasonsAr = [];
  const reasonsEn = [];
  let riskScore = 0;

  if (consecutiveAbsences >= 2) {
    riskScore += 3;
    reasonsAr.push(`تغيّب ${consecutiveAbsences} حصص متتالية`);
    reasonsEn.push(`${consecutiveAbsences} consecutive absences`);
  } else if (consecutiveAbsences === 1) {
    riskScore += 1;
    reasonsAr.push('تغيّب عن آخر حصة');
    reasonsEn.push('Missed the last session');
  }

  if (overdueTasks.length >= 2) {
    riskScore += 2;
    reasonsAr.push(`${overdueTasks.length} واجبات متأخرة لم تُسلَّم`);
    reasonsEn.push(`${overdueTasks.length} overdue unsubmitted tasks`);
  } else if (overdueTasks.length === 1) {
    riskScore += 1;
    reasonsAr.push('واجب متأخر عن موعد التسليم');
    reasonsEn.push('1 overdue homework task');
  }

  if (daysSinceLastCompleted != null && daysSinceLastCompleted >= 14) {
    riskScore += 2;
    reasonsAr.push(`لا توجد حصة مكتملة منذ ${daysSinceLastCompleted} يوماً`);
    reasonsEn.push(`No completed session in ${daysSinceLastCompleted} days`);
  }

  const churnRisk = {
    level: riskScore >= 3 ? 'high' : riskScore >= 2 ? 'medium' : 'low',
    score: riskScore,
    consecutiveAbsences,
    overdueTasksCount: overdueTasks.length,
    daysSinceLastCompleted,
    reasonsAr,
    reasonsEn,
  };

  const avgWeeklyScore = weeklyScores.length
    ? Math.round((weeklyScores.reduce((s, n) => s + n, 0) / weeklyScores.length) * 10) / 10
    : null;

  return {
    lastRecitation,
    staleSurahs: staleSurahs.slice(0, 5),
    tajweedRadar,
    homeworkSnapshot: {
      pendingCount: pendingTasks.length,
      submittedCount: submittedTasks.length,
      overdueCount: overdueTasks.length,
    },
    suggestedWird,
    churnRisk,
    weeklyDigest: {
      sessionsCompleted: weeklySessionsCompleted,
      surahsCovered: [...weeklySurahsSet].slice(0, 5),
      resolvedMistakesCount: resolvedThisWeek,
      completedTasksCount: completedTasksThisWeek,
      avgScoreOutOf5: avgWeeklyScore,
    },
  };
}

module.exports = {
  buildStudentPedagogyBrief,
};
