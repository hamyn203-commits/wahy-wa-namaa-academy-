import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BookOpen, Plus, Sparkles, Trash2, Users, X } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../context/ThemeContext';
import { api } from '../lib/api';
import { clearCircleQueueDraft, loadCircleQueueDraftRawMap } from '../lib/circleQueueBridge';
import {
  buildCircleQueueRoster,
  buildEffectiveGroupEvalRows,
  buildGroupAttendanceRoster,
  buildGroupStudentReportPayloads,
  buildInitialGroupAttendanceOverrides,
  buildTrialConversionReport,
  extractLiveHarvestForEval,
  GroupAttendanceMark,
  GroupAttendanceSyncMarker,
  GroupEvaluationScoreRow,
  mergeCircleQueueWithAttendance,
  normalizeDigits,
  normalizeTrialLevel,
  normalizeTrialTrack,
  prepareGroupAttendanceSubmission,
  resolveCircleQueueDraftEntries,
  syncGroupAttendanceBeforeComplete,
  TRIAL_LEVEL_OPTIONS,
  TRIAL_TRACK_OPTIONS,
  TrialLevelValue,
  TrialTrackValue,
} from '../lib/contracts';
import { TeacherSession } from '../types/teacher';
import { PrimaryButton } from './PrimaryButton';
import { ScoreStepper } from './ScoreStepper';
import { SurahPickerModal } from './SurahPickerModal';
import { colors, fonts, radius, spacing } from '../theme/tokens';

interface FailedFollowUpStep {
  key: string;
  label: string;
  error: string;
  run: () => Promise<void>;
}

interface ExtraHomeworkDraft {
  id: string;
  type: 'memorization' | 'review-recent' | 'review-far' | 'audio';
  description: string;
}

interface SessionEvalModalProps {
  session: TeacherSession | null;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
}

export function SessionEvalModal({ session, onClose, onCompleted }: SessionEvalModalProps) {
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [attendanceScore, setAttendanceScore] = useState(5);
  const [memScore, setMemScore] = useState(5);
  const [tajweedScore, setTajweedScore] = useState(5);
  const [behaviorScore, setBehaviorScore] = useState(5);
  const [commitScore, setCommitScore] = useState(5);
  const [surahRecited, setSurahRecited] = useState('');
  const [fromAyah, setFromAyah] = useState('');
  const [toAyah, setToAyah] = useState('');
  const [nextHomework, setNextHomework] = useState('');
  const [overallNotes, setOverallNotes] = useState('');
  const [recommendedLevel, setRecommendedLevel] = useState<TrialLevelValue>('beginner');
  const [recommendedTrack, setRecommendedTrack] = useState<TrialTrackValue>('memorization');
  const [recommendedPlanKey, setRecommendedPlanKey] = useState<string>('private');
  const [recommendedSessionsPerMonth, setRecommendedSessionsPerMonth] = useState<number>(8);
  const [strengths, setStrengths] = useState('');
  const [nextMilestone, setNextMilestone] = useState('');
  const [assignToCircle, setAssignToCircle] = useState(true);
  const [trialRequestId, setTrialRequestId] = useState('');
  const [selectedSurahMaxAyahs, setSelectedSurahMaxAyahs] = useState<number | null>(null);
  const [surahPickerOpen, setSurahPickerOpen] = useState(false);

  // Score bank for group circles (Web parity + Circle Queue handoff). The rows that
  // are actually averaged/reported are derived from the live effective attendance.
  const [groupScoreBank, setGroupScoreBank] = useState<GroupEvaluationScoreRow[]>([]);
  const [attendanceOverrides, setAttendanceOverrides] = useState<Record<string, GroupAttendanceMark>>({});
  const attendanceSyncRef = useRef<GroupAttendanceSyncMarker | null>(null);
  const [skippedQueueStudentIds, setSkippedQueueStudentIds] = useState<string[]>([]);
  const [loadedFromQueue, setLoadedFromQueue] = useState(false);
  const [harvestedBanner, setHarvestedBanner] = useState(false);
  const [failedFollowUps, setFailedFollowUps] = useState<FailedFollowUpStep[]>([]);
  const [retryingFollowUps, setRetryingFollowUps] = useState(false);

  // Structured post-session homework list (for 1-on-1 T08 guardian notifications)
  const [extraHomeworks, setExtraHomeworks] = useState<ExtraHomeworkDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!session) return;
    let active = true;
    attendanceSyncRef.current = null;
    setAttendanceScore(5);
    setMemScore(5);
    setTajweedScore(5);
    setBehaviorScore(5);
    setCommitScore(5);
    setSurahRecited('');
    setFromAyah('');
    setToAyah('');
    setNextHomework('');
    setOverallNotes('');
    setRecommendedLevel('beginner');
    setRecommendedTrack('memorization');
    setRecommendedPlanKey('private');
    setRecommendedSessionsPerMonth(8);
    setStrengths('');
    setNextMilestone('');
    setAssignToCircle(true);
    setTrialRequestId('');
    setSelectedSurahMaxAyahs(null);
    setExtraHomeworks([]);
    setGroupScoreBank([]);
    setAttendanceOverrides({});
    setSkippedQueueStudentIds([]);
    setFailedFollowUps([]);
    setRetryingFollowUps(false);
    setLoadedFromQueue(false);
    setHarvestedBanner(false);

    const isGroup = session.type === 'group_circle';

    void (async () => {
      // 1. Pre-populate per-student rows for group circles (merging saved Circle Queue draft safely!)
      if (isGroup) {
        const circleId = session.circle?._id || '';
        const rosterStudentIds = buildCircleQueueRoster(session, t.common.studentFallback).map(
          (row) => row.studentId
        );
        const storedDraftsByKey = circleId
          ? await loadCircleQueueDraftRawMap(session._id, rosterStudentIds)
          : {};
        if (!active) return;
        const draftEntries = resolveCircleQueueDraftEntries({
          session,
          storedByKey: storedDraftsByKey,
          fallbackName: t.common.studentFallback,
        });
        const gradedDraftEntries = draftEntries.filter((e) => e.done && !e.skipped);
        const skippedIds = draftEntries.filter((e) => e.skipped).map((e) => e.studentId);
        setSkippedQueueStudentIds(skippedIds);

        const merged = mergeCircleQueueWithAttendance(
          session.attendance || [],
          gradedDraftEntries.map((e) => ({
            studentId: e.studentId,
            name: e.name,
            memorizationScore: e.memorization,
            tajweedScore: e.tajweed,
            surah: e.surah,
            notes: e.note,
            skipped: e.skipped,
          })),
          t.common.studentFallback
        );
        const scoreBank: GroupEvaluationScoreRow[] = merged.map((row) => ({
          studentId: row.studentId,
          name: row.name,
          memorization: row.memorizationScore,
          tajweed: row.tajweedScore,
          note: row.notes,
        }));
        setGroupScoreBank(scoreBank);
        // Keep the Circle Queue handoff: graded queue students are marked attended and
        // skipped ones absent, while previously excused students stay untouched.
        const seededOverrides = buildInitialGroupAttendanceOverrides(session.attendance || [], {
          attendedStudentIds: merged.filter((r) => r.needsAttendanceSync).map((r) => r.studentId),
          skippedStudentIds: skippedIds,
        });
        // Never clobber an attendance pick the teacher already made while the queue draft loaded.
        setAttendanceOverrides((prev) => ({ ...seededOverrides, ...prev }));
        if (gradedDraftEntries.length > 0) {
          setLoadedFromQueue(true);
          const firstSurah = gradedDraftEntries.find((e) => e.surah)?.surah;
          if (firstSurah) setSurahRecited(firstSurah);
        }
      } else {
        setGroupScoreBank([]);
      }

      // 2. Auto-harvest Live Classroom state (Web parity: extractClassroomHarvestSummary)
      try {
        const roomLookup = session.liveRoomId || `session_${session._id}`;
        const stateRes = await api.get<{ classroomState?: unknown }>(
          `/api/live/sessions/${encodeURIComponent(roomLookup)}/state`,
          { auth: true }
        );
        if (!active) return;
        const harvest = extractLiveHarvestForEval(stateRes?.classroomState);
        if (harvest) {
          if (harvest.surahRecited) setSurahRecited((prev) => prev || harvest.surahRecited);
          if (harvest.overallNotes) setOverallNotes((prev) => prev || harvest.overallNotes);
          if (harvest.nextHomework) setNextHomework((prev) => prev || harvest.nextHomework);
          setHarvestedBanner(true);
        }
      } catch {
        // Optional — session may not have used live classroom state
      }

      // 3. Trial request lookup + pre-fill level/track
      if (session.type === 'trial') {
        try {
          const res = await api.get<{
            trial?: { _id?: string; currentLevel?: string; preferredTrack?: string };
            trialRequest?: { _id?: string; currentLevel?: string; preferredTrack?: string };
          }>(`/api/trials/by-session/${session._id}`, { auth: true });
          if (!active) return;
          const tr = res.trial || res.trialRequest;
          if (tr?._id) setTrialRequestId(tr._id);
          if (tr?.currentLevel) setRecommendedLevel(normalizeTrialLevel(tr.currentLevel));
          if (tr?.preferredTrack) setRecommendedTrack(normalizeTrialTrack(tr.preferredTrack));
        } catch {
          // Optional
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [session, t.common.studentFallback]);

  const isGroupSession = session?.type === 'group_circle';
  const groupAttendanceRows = isGroupSession
    ? buildGroupAttendanceRoster(session?.attendance || [], attendanceOverrides, t.common.studentFallback)
    : [];
  // Effective evaluation rows follow the same overrides as the attendance roster:
  // pending→attended adds a (default or queued) row, attended→absent/excused removes it,
  // and queue grades for students outside the roster never enter averages or reports.
  const effectiveGroupScores = isGroupSession
    ? buildEffectiveGroupEvalRows(
        session?.attendance || [],
        attendanceOverrides,
        groupScoreBank,
        { fallbackName: t.common.studentFallback }
      )
    : [];

  const updateGroupRow = (studentId: string, patch: Partial<GroupEvaluationScoreRow>) => {
    setGroupScoreBank((prev) => {
      if (prev.some((r) => r.studentId === studentId)) {
        return prev.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r));
      }
      const base = effectiveGroupScores.find((r) => r.studentId === studentId);
      if (!base) return prev;
      return [...prev, { ...base, ...patch }];
    });
  };

  const setAttendanceOverride = (studentId: string, status: GroupAttendanceMark) => {
    setAttendanceOverrides((prev) => ({ ...prev, [studentId]: status }));
  };

  const groupAttendanceCheck = isGroupSession
    ? prepareGroupAttendanceSubmission(session, attendanceOverrides, t.common.studentFallback)
    : null;
  const groupAttendanceIssue =
    groupAttendanceCheck && !groupAttendanceCheck.ok
      ? groupAttendanceCheck.code === 'unresolved_attendance'
        ? locale === 'ar'
          ? `ما زال ${groupAttendanceCheck.unresolvedStudentIds?.length || 0} طالب دون حضور أو غياب. حدّد الحالة قبل الإنهاء.`
          : `${groupAttendanceCheck.unresolvedStudentIds?.length || 0} student(s) still need an attendance mark before completing.`
        : locale === 'ar'
          ? 'يجب تسجيل حضور طالب واحد على الأقل قبل إنهاء الحلقة الجماعية.'
          : 'At least one student must be marked attended before completing the group session.'
      : '';

  const addHomeworkDraft = () => {
    setExtraHomeworks((prev) => [
      ...prev,
      { id: `hw_${Date.now()}_${prev.length}`, type: 'memorization', description: '' },
    ]);
  };

  const submitComplete = async () => {
    if (!session || submitting) return;
    const isGroup = session.type === 'group_circle';

    const cleanFrom = normalizeDigits(fromAyah).trim();
    const cleanTo = normalizeDigits(toAyah).trim();
    const fromNum = cleanFrom ? Number.parseInt(cleanFrom, 10) : undefined;
    const toNum = cleanTo ? Number.parseInt(cleanTo, 10) : undefined;

    if (fromNum !== undefined && (!Number.isInteger(fromNum) || fromNum < 1)) {
      Alert.alert(t.common.errorTitle, locale === 'ar' ? 'أدخل رقم آية بداية صحيح.' : 'Enter a valid start Ayah.');
      return;
    }
    if (toNum !== undefined && (!Number.isInteger(toNum) || toNum < 1)) {
      Alert.alert(t.common.errorTitle, locale === 'ar' ? 'أدخل رقم آية نهاية صحيح.' : 'Enter a valid end Ayah.');
      return;
    }
    if (fromNum !== undefined && toNum !== undefined && toNum < fromNum) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar'
          ? 'يجب أن تكون آية النهاية أكبر من أو تساوي آية البداية.'
          : 'End Ayah must be greater than or equal to Start Ayah.'
      );
      return;
    }
    if (selectedSurahMaxAyahs && toNum !== undefined && toNum > selectedSurahMaxAyahs) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar'
          ? `عدد آيات السورة المختارة ${selectedSurahMaxAyahs} آية فقط.`
          : `Selected Surah has only ${selectedSurahMaxAyahs} ayahs.`
      );
      return;
    }

    // Resolve group attendance locally (same rules as backend completion) before any write.
    let groupAttendanceRecords: Array<{ studentId: string; status: GroupAttendanceMark }> = [];
    if (isGroup) {
      const attendanceCheck = prepareGroupAttendanceSubmission(
        session,
        attendanceOverrides,
        t.common.studentFallback
      );
      if (!attendanceCheck.ok) {
        if (attendanceCheck.code === 'unresolved_attendance') {
          const names = (attendanceCheck.unresolvedNames || []).filter(Boolean);
          Alert.alert(
            locale === 'ar' ? 'الحضور غير مكتمل' : 'Attendance incomplete',
            locale === 'ar'
              ? `حدّد حضور أو غياب كل الطلاب قبل إنهاء الحلقة${names.length ? `: ${names.join('، ')}` : ''}.`
              : `Mark every student attended or absent before completing${names.length ? `: ${names.join(', ')}` : ''}.`
          );
        } else {
          Alert.alert(
            locale === 'ar' ? 'لا يوجد حضور مسجل' : 'No attendance recorded',
            locale === 'ar'
              ? 'يجب تسجيل حضور طالب واحد على الأقل قبل إنهاء الحلقة الجماعية.'
              : 'At least one student must be marked attended before completing the group session.'
          );
        }
        return;
      }
      groupAttendanceRecords = attendanceCheck.records;
    }

    setSubmitting(true);
    try {
      const avgMem =
        isGroup && effectiveGroupScores.length > 0
          ? Math.round(
              effectiveGroupScores.reduce((acc, r) => acc + r.memorization, 0) / effectiveGroupScores.length
            )
          : memScore;
      const avgTaj =
        isGroup && effectiveGroupScores.length > 0
          ? Math.round(
              effectiveGroupScores.reduce((acc, r) => acc + r.tajweed, 0) / effectiveGroupScores.length
            )
          : tajweedScore;

      const structuredHomeworks = [
        ...(nextHomework.trim() && !isGroup
          ? [{ type: 'memorization', description: nextHomework.trim() }]
          : []),
        ...extraHomeworks
          .filter((hw) => hw.description.trim())
          .map((hw) => ({ type: hw.type, description: hw.description.trim() })),
      ];

      // Persist resolved roster attendance (including queue-derived marks) once per plan
      // before completing. A retry after a lost `/complete` response skips the PATCH, and a
      // 409 GROUP_ATTENDANCE_LOCKED still falls through to the idempotent PUT `/complete`.
      if (isGroup) {
        const syncResult = await syncGroupAttendanceBeforeComplete({
          sessionId: session._id,
          records: groupAttendanceRecords,
          synced: attendanceSyncRef.current,
          patchAttendance: (records) =>
            api.patch(`/api/sessions/${session._id}/attendance`, { records }, { auth: true }),
        });
        attendanceSyncRef.current = syncResult.synced;
      }

      let capturedReportUrl = '';
      let capturedWhatsappSummary = '';

      const completeRes = await api.put<{
        trialReport?: { reportUrl?: string; whatsappSummary?: string };
      }>(
        `/api/sessions/${session._id}/complete`,
        {
          evaluation: {
            attendance: attendanceScore,
            memorization: avgMem,
            tajweed: avgTaj,
            behavior: behaviorScore,
            commitment: commitScore,
            surahRecited: surahRecited.trim(),
            fromAyah: fromNum,
            toAyah: toNum,
            nextHomework: nextHomework.trim(),
            ...(structuredHomeworks.length > 0 ? { assignedHomework: structuredHomeworks } : {}),
            overallNotes:
              overallNotes.trim()
              || (isGroup
                ? (locale === 'ar' ? 'تم إغلاق الحصة الجماعية من تطبيق المعلم' : 'Group session completed from Teacher App')
                : ''),
            ...(session.type === 'trial'
              ? {
                  recommendedLevel,
                  recommendedTrack,
                  recommendedPlanKey,
                  recommendedSessionsPerMonth,
                  strengths: strengths.trim(),
                  nextMilestone: nextMilestone.trim(),
                }
              : {}),
          },
        },
        { auth: true }
      );
      if (completeRes?.trialReport?.reportUrl) {
        capturedReportUrl = completeRes.trialReport.reportUrl;
      }
      if (completeRes?.trialReport?.whatsappSummary) {
        capturedWhatsappSummary = completeRes.trialReport.whatsappSummary;
      }

      const followUpTasks: Array<{ key: string; label: string; run: () => Promise<void> }> = [];
      if (isGroup) {
        if (effectiveGroupScores.length > 0) {
          followUpTasks.push({
            key: 'group_report',
            label: locale === 'ar' ? 'إرسال تقارير طلاب الحلقة' : 'Send circle student reports',
            run: async () => {
              await api.post(
                `/api/sessions/${session._id}/report`,
                {
                  studentReports: buildGroupStudentReportPayloads(effectiveGroupScores, {
                    surahRecited,
                    fromAyah: fromNum,
                    toAyah: toNum,
                    nextHomework,
                    overallNotes,
                  }),
                },
                { auth: true }
              );
            },
          });
        }
        if (assignToCircle && nextHomework.trim() && session.circle?._id) {
          const circleId = session.circle._id;
          const circleName = session.circle.name;
          followUpTasks.push({
            key: 'circle_task',
            label: locale === 'ar' ? 'إنشاء واجب الحلقة' : 'Assign circle homework',
            run: async () => {
              await api.post(
                '/api/teachers/dashboard/tasks',
                {
                  circleId,
                  sessionId: session._id,
                  type: 'memorization',
                  title: `${locale === 'ar' ? 'واجب' : 'Homework'} ${surahRecited.trim() || circleName}`,
                  description: nextHomework.trim(),
                },
                { auth: true }
              );
            },
          });
        }
      } else {
        followUpTasks.push({
          key: 'student_report',
          label: locale === 'ar' ? 'إرسال تقرير الحصة للطالب وولي الأمر' : 'Send session report',
          run: async () => {
            await api.post(
              `/api/sessions/${session._id}/report`,
              {
                studentId: session.student?._id,
                memorizationScore: Math.min(10, memScore * 2),
                tajweedScore: Math.min(10, tajweedScore * 2),
                surahRecited: surahRecited.trim(),
                fromAyah: fromNum,
                toAyah: toNum,
                nextHomework: nextHomework.trim(),
                notes: overallNotes.trim(),
              },
              { auth: true }
            );
          },
        });
        if (session.type === 'trial' && trialRequestId) {
          const tid = trialRequestId;
          followUpTasks.push({
            key: 'trial_assess',
            label: locale === 'ar' ? 'حفظ تقييم المستوى للطلب التجريبي' : 'Save trial level assessment',
            run: async () => {
              const assessRes = await api.put<{
                reportUrl?: string;
                whatsappSummary?: string;
              }>(
                `/api/trials/${tid}/assess`,
                {
                  level: recommendedLevel,
                  recommendedLevel,
                  recommendedTrack,
                  recommendedPlanKey,
                  recommendedSessionsPerMonth,
                  strengths: strengths.trim(),
                  nextMilestone: nextMilestone.trim(),
                  notes: overallNotes.trim(),
                  assessmentNotes: overallNotes.trim(),
                },
                { auth: true }
              );
              if (assessRes?.reportUrl) capturedReportUrl = assessRes.reportUrl;
              if (assessRes?.whatsappSummary) capturedWhatsappSummary = assessRes.whatsappSummary;
            },
          });
        }
      }

      const failed: FailedFollowUpStep[] = [];
      for (const step of followUpTasks) {
        try {
          await step.run();
        } catch (stepErr) {
          failed.push({
            ...step,
            error: stepErr instanceof Error ? stepErr.message : t.common.errorGeneric,
          });
        }
      }

      if (failed.length > 0) {
        setFailedFollowUps(failed);
        await onCompleted();
        Alert.alert(
          locale === 'ar' ? 'تم إنهاء الحصة مع تعذر بعض الخطوات' : 'Session Completed — Partial Follow-Up Failure',
          locale === 'ar'
            ? 'تم اعتماد إنهاء الحصة، لكن تعذّر إكمال بعض الخطوات اللاحقة. يمكنك إعادة المحاولة بضغطة واحدة أدناه دون فقدان بياناتك.'
            : 'The session was marked completed, but some follow-up actions failed. Use the Retry button below without losing your data.'
        );
        return;
      }

      if (isGroup && session.circle?._id) {
        await clearCircleQueueDraft(
          session._id,
          buildCircleQueueRoster(session, t.common.studentFallback).map((row) => row.studentId)
        );
      }

      const completedTrial = session.type === 'trial';
      const fallbackTrialReport = completedTrial
        ? buildTrialConversionReport({
            studentName: session.student?.name || '',
            teacherName: user?.name || '',
            recommendedLevel,
            recommendedTrack,
            surahRecited: surahRecited.trim(),
            overallNotes: overallNotes.trim(),
            nextHomework: nextHomework.trim(),
            locale,
          })
        : '';
      const trialReportText = completedTrial
        ? (capturedWhatsappSummary
          || (capturedReportUrl
            ? `${fallbackTrialReport}\n\n${locale === 'ar' ? '📄 رابط التقرير والاشتراك المباشر:' : '📄 Full report & subscribe link:'}\n${capturedReportUrl}`
            : fallbackTrialReport))
        : '';

      onClose();
      await onCompleted();
      if (completedTrial && trialReportText) {
        Alert.alert(
          locale === 'ar' ? 'تم إنهاء التجريبية بنجاح 🌟' : 'Trial Completed 🌟',
          locale === 'ar'
            ? 'تم تجهيز تقرير المستوى والباقة المقترحة برابط الاشتراك المباشر. هل تود إرساله لولي الأمر على واتساب الآن؟'
            : 'Assessment & direct subscription link are ready. Share with the parent now?',
          [
            {
              text: locale === 'ar' ? 'مشاركة التقرير ورابط الاشتراك' : 'Share Report & Subscribe Link',
              onPress: () => void Share.share({ message: trialReportText, ...(capturedReportUrl ? { url: capturedReportUrl } : {}) }).catch(() => {}),
            },
            { text: locale === 'ar' ? 'لاحقاً' : 'Later', style: 'cancel' },
          ]
        );
      } else {
        Alert.alert(
          locale === 'ar' ? 'تم بنجاح' : 'Completed',
          locale === 'ar'
            ? 'تم إنهاء الحصة وحفظ التقييم وإشعار الطالب وولي الأمر بنجاح.'
            : 'Session completed and evaluation saved.'
        );
      }
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const retryFailedFollowUps = async () => {
    if (retryingFollowUps || failedFollowUps.length === 0) return;
    setRetryingFollowUps(true);
    const stillFailed: FailedFollowUpStep[] = [];
    for (const step of failedFollowUps) {
      try {
        await step.run();
      } catch (err) {
        stillFailed.push({
          ...step,
          error: err instanceof Error ? err.message : t.common.errorGeneric,
        });
      }
    }
    setFailedFollowUps(stillFailed);
    setRetryingFollowUps(false);
    if (stillFailed.length === 0) {
      if (session?.type === 'group_circle' && session.circle?._id) {
        await clearCircleQueueDraft(
          session._id,
          buildCircleQueueRoster(session, t.common.studentFallback).map((row) => row.studentId)
        );
      }
      onClose();
      await onCompleted();
      Alert.alert(
        locale === 'ar' ? 'تم استكمال جميع الخطوات' : 'All Follow-Ups Completed',
        locale === 'ar' ? 'تم حفظ وإرسال جميع التقارير بنجاح.' : 'All pending reports and follow-ups succeeded.'
      );
    }
  };

  const inputStyle = [
    styles.input,
    {
      backgroundColor: palette.surfaceAlt,
      borderColor: palette.border,
      color: palette.text,
    },
  ];

  return (
    <>
      <Modal visible={Boolean(session)} transparent animationType="slide" onRequestClose={onClose}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {session?.type === 'group_circle' ? t.sessions.evalGroupTitle : t.sessions.evalTitle}
              </Text>
              <Pressable
                onPress={onClose}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel={t.common.close}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.evalScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {harvestedBanner ? (
                <View style={[styles.infoChip, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                  <Sparkles size={14} color={isDark ? palette.gold : colors.goldDark} />
                  <Text style={[styles.infoChipText, { textAlign: align, color: isDark ? palette.gold : colors.goldDark }]}>
                    {locale === 'ar'
                      ? 'تم استيراد حصاد القاعة المباشرة (السورة والنجوم والتنبيهات) تلقائياً.'
                      : 'Classroom harvest imported automatically.'}
                  </Text>
                </View>
              ) : null}

              {loadedFromQueue ? (
                <View style={[styles.infoChip, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}>
                  <Users size={14} color={palette.emerald} />
                  <Text style={[styles.infoChipText, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                    {locale === 'ar'
                      ? 'تم استيراد درجات الطلاب من طابور التسميع الحي!'
                      : 'Student scores loaded from Live Circle Queue!'}
                  </Text>
                </View>
              ) : null}

              {/* Group session roster & attendance resolution before completion */}
              {session?.type === 'group_circle' ? (
                <View style={styles.groupBox}>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar'
                      ? `حضور طلاب الحلقة (${groupAttendanceRows.length})`
                      : `Circle Attendance (${groupAttendanceRows.length})`}
                  </Text>
                  {groupAttendanceRows.length === 0 ? (
                    <Text style={[styles.hintText, { textAlign: align, color: colors.warning }]}>
                      {locale === 'ar'
                        ? 'لا يوجد كشف طلاب لهذه الحلقة — لا يمكن إنهاء الحصة دون حضور طالب واحد على الأقل.'
                        : 'No student roster is available — the session cannot be completed without at least one attended student.'}
                    </Text>
                  ) : null}
                  {groupAttendanceRows.map((row, idx) => {
                    const statusLabel =
                      row.status === 'attended'
                        ? t.sessions.attended
                        : row.status === 'absent'
                          ? t.sessions.absent
                          : row.status === 'excused'
                            ? t.sessions.excused
                            : locale === 'ar'
                              ? 'لم يُحسم'
                              : 'Unresolved';
                    const statusColor =
                      row.status === 'attended'
                        ? palette.emerald
                        : row.status === 'absent'
                          ? colors.danger
                          : row.status === 'excused'
                            ? isDark
                              ? palette.gold
                              : colors.goldDark
                            : colors.warning;
                    return (
                      <View
                        key={`${row.studentId}-${idx}`}
                        style={[styles.groupRow, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                      >
                        <View style={[styles.attendanceHead, { flexDirection: rowDir }]}>
                          <Text
                            style={[styles.groupStudentName, styles.flex, { textAlign: align, color: palette.text }]}
                            numberOfLines={1}
                          >
                            {row.name}
                          </Text>
                          <View
                            style={[
                              styles.attendanceBadge,
                              { backgroundColor: palette.surface, borderColor: statusColor },
                            ]}
                          >
                            <Text style={[styles.attendanceBadgeText, { color: statusColor }]}>{statusLabel}</Text>
                          </View>
                        </View>
                        {row.editable ? (
                          <View style={[styles.attendanceActions, { flexDirection: rowDir }]}>
                            {(['attended', 'absent'] as const).map((st) => {
                              const active = row.status === st;
                              const activeBg = st === 'attended' ? colors.emerald : colors.danger;
                              return (
                                <Pressable
                                  key={st}
                                  onPress={() => setAttendanceOverride(row.studentId, st)}
                                  accessibilityRole="button"
                                  accessibilityState={{ selected: active }}
                                  style={[
                                    styles.attendanceBtn,
                                    {
                                      backgroundColor: active ? activeBg : palette.surface,
                                      borderColor: active ? activeBg : palette.border,
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[styles.attendanceBtnText, { color: active ? colors.white : palette.textSecondary }]}
                                  >
                                    {st === 'attended' ? t.sessions.attended : t.sessions.absent}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        ) : (
                          <Text style={[styles.hintText, { textAlign: align, color: palette.textSecondary }]}>
                            {locale === 'ar'
                              ? 'معذور مسبقاً — تبقى حالته كما هي ولا تُرسل ضمن سجل الحضور.'
                              : 'Previously excused — kept as-is and never sent as attended/absent.'}
                          </Text>
                        )}
                      </View>
                    );
                  })}
                  {groupAttendanceIssue ? (
                    <Text style={[styles.hintText, { textAlign: align, color: colors.warning }]}>
                      ⚠ {groupAttendanceIssue}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {session?.type !== 'group_circle' ? (
                <>
                  <ScoreStepper label={t.sessions.scoreMemorization} value={memScore} onChange={setMemScore} isRTL={isRTL} />
                  <ScoreStepper label={t.sessions.scoreTajweed} value={tajweedScore} onChange={setTajweedScore} isRTL={isRTL} />
                  <ScoreStepper label={t.sessions.scoreAttendance} value={attendanceScore} onChange={setAttendanceScore} isRTL={isRTL} />
                  <ScoreStepper label={t.sessions.scoreBehavior} value={behaviorScore} onChange={setBehaviorScore} isRTL={isRTL} />
                  <ScoreStepper label={t.sessions.scoreCommitment} value={commitScore} onChange={setCommitScore} isRTL={isRTL} />
                </>
              ) : null}

              {/* Per-Student Group Circle Scores (Web Parity) */}
              {session?.type === 'group_circle' && effectiveGroupScores.length > 0 ? (
                <View style={styles.groupBox}>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar'
                      ? `تقييم كل طالب حاضر (${effectiveGroupScores.length})`
                      : `Per-student Evaluation (${effectiveGroupScores.length})`}
                  </Text>
                  {effectiveGroupScores.map((row) => (
                    <View
                      key={row.studentId}
                      style={[styles.groupRow, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                    >
                      <Text style={[styles.groupStudentName, { textAlign: align, color: palette.text }]}>
                        {row.name}
                      </Text>
                      <ScoreStepper
                        label={t.sessions.scoreMemorization}
                        value={row.memorization}
                        onChange={(v) => updateGroupRow(row.studentId, { memorization: v })}
                        isRTL={isRTL}
                      />
                      <ScoreStepper
                        label={t.sessions.scoreTajweed}
                        value={row.tajweed}
                        onChange={(v) => updateGroupRow(row.studentId, { tajweed: v })}
                        isRTL={isRTL}
                      />
                      <TextInput
                        style={[...inputStyle, { textAlign: align, minHeight: 40 }]}
                        value={row.note}
                        onChangeText={(val) => updateGroupRow(row.studentId, { note: val })}
                        placeholder={
                          locale === 'ar' ? `ملاحظة خاصة لـ ${row.name} (اختياري)` : `Private note for ${row.name}`
                        }
                        placeholderTextColor={palette.textTertiary}
                      />
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
                <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.surahLabel}</Text>
                <Pressable
                  onPress={() => setSurahPickerOpen(true)}
                  style={[styles.pickBtn, { backgroundColor: palette.emeraldSoft }]}
                >
                  <BookOpen size={13} color={palette.emerald} />
                  <Text style={[styles.pickBtnText, { color: isDark ? palette.text : colors.emeraldDark }]}>
                    {locale === 'ar' ? 'قائمة السور (114)' : 'Pick Surah'}
                  </Text>
                </Pressable>
              </View>
              <TextInput
                style={[...inputStyle, { textAlign: align }]}
                value={surahRecited}
                onChangeText={setSurahRecited}
                placeholder={t.sessions.surahPlaceholder}
                placeholderTextColor={palette.textTertiary}
              />
              {selectedSurahMaxAyahs ? (
                <Text style={[styles.hintText, { textAlign: align, color: palette.textSecondary }]}>
                  {locale === 'ar' ? `عدد آيات السورة المختارة: ${selectedSurahMaxAyahs} آية` : `Surah max ayahs: ${selectedSurahMaxAyahs}`}
                </Text>
              ) : null}

              <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                <View style={styles.flex}>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.fromAyah}</Text>
                  <TextInput
                    style={[...inputStyle, { textAlign: 'center' }]}
                    value={fromAyah}
                    onChangeText={setFromAyah}
                    keyboardType="number-pad"
                    placeholder="1"
                    placeholderTextColor={palette.textTertiary}
                  />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.toAyah}</Text>
                  <TextInput
                    style={[...inputStyle, { textAlign: 'center' }]}
                    value={toAyah}
                    onChangeText={setToAyah}
                    keyboardType="number-pad"
                    placeholder="15"
                    placeholderTextColor={palette.textTertiary}
                  />
                </View>
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.nextHomeworkLabel}</Text>
              <TextInput
                style={[...inputStyle, { textAlign: align }]}
                value={nextHomework}
                onChangeText={setNextHomework}
                placeholder={t.sessions.nextHomeworkPlaceholder}
                placeholderTextColor={palette.textTertiary}
              />

              {/* Additional structured homeworks for 1-on-1 sessions */}
              {session?.type !== 'group_circle' ? (
                <View style={{ gap: spacing.xs }}>
                  {extraHomeworks.map((hw) => (
                    <View key={hw.id} style={[styles.actionRow, { flexDirection: rowDir, alignItems: 'center' }]}>
                      <TextInput
                        style={[...inputStyle, styles.flex, { textAlign: align }]}
                        value={hw.description}
                        onChangeText={(val) =>
                          setExtraHomeworks((prev) => prev.map((x) => (x.id === hw.id ? { ...x, description: val } : x)))
                        }
                        placeholder={locale === 'ar' ? 'واجب إضافي (مراجعة/تلاوة)...' : 'Additional homework task...'}
                        placeholderTextColor={palette.textTertiary}
                      />
                      <Pressable
                        onPress={() => setExtraHomeworks((prev) => prev.filter((x) => x.id !== hw.id))}
                        style={styles.delHwBtn}
                        accessibilityLabel={t.common.delete}
                      >
                        <Trash2 size={16} color={colors.danger} />
                      </Pressable>
                    </View>
                  ))}
                  <Pressable
                    onPress={addHomeworkDraft}
                    style={[styles.addHwBtn, { flexDirection: rowDir, borderColor: palette.border }]}
                  >
                    <Plus size={14} color={palette.emerald} />
                    <Text style={[styles.addHwText, { color: palette.emerald }]}>
                      {locale === 'ar' ? 'إضافة واجب إضافي للجلسة' : 'Add extra homework task'}
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {session?.type === 'group_circle' ? (
                <View style={[styles.switchRow, { flexDirection: rowDir }]}>
                  <Text style={[styles.switchText, { textAlign: align, color: palette.text }]}>{t.sessions.assignToCircle}</Text>
                  <Switch
                    value={assignToCircle}
                    onValueChange={setAssignToCircle}
                    trackColor={{ true: colors.emerald, false: colors.borderStrong }}
                  />
                </View>
              ) : null}

              {session?.type === 'trial' ? (
                <>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.recommendedLevel}</Text>
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {TRIAL_LEVEL_OPTIONS.map((lvl) => {
                      const active = recommendedLevel === lvl.value;
                      return (
                        <Pressable
                          key={lvl.value}
                          onPress={() => setRecommendedLevel(lvl.value)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                              borderColor: active ? colors.emerald : palette.border,
                            },
                          ]}
                        >
                          <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                            {locale === 'ar' ? lvl.ar : lvl.en}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.recommendedTrack}</Text>
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {TRIAL_TRACK_OPTIONS.map((trk) => {
                      const active = recommendedTrack === trk.value;
                      return (
                        <Pressable
                          key={trk.value}
                          onPress={() => setRecommendedTrack(trk.value)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                              borderColor: active ? colors.emerald : palette.border,
                            },
                          ]}
                        >
                          <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                            {locale === 'ar' ? trk.ar : trk.en}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar' ? 'الباقة المقترحة للاشتراك' : 'Recommended Plan'}
                  </Text>
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {[
                      { value: 'private', ar: 'فردية 30د', en: 'Private 30m' },
                      { value: 'private_intensive', ar: 'فردية 60د / إجازة', en: 'Intensive / Ijazah' },
                      { value: 'mini', ar: 'حلقة إخوة', en: 'Siblings' },
                      { value: 'focused', ar: 'جماعية مركّزة', en: 'Focused Group' },
                    ].map((pl) => {
                      const active = recommendedPlanKey === pl.value;
                      return (
                        <Pressable
                          key={pl.value}
                          onPress={() => setRecommendedPlanKey(pl.value)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? colors.goldDark : palette.surfaceAlt,
                              borderColor: active ? colors.goldDark : palette.border,
                            },
                          ]}
                        >
                          <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                            {locale === 'ar' ? pl.ar : pl.en}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar' ? 'عدد الحصص الشهري المقترح' : 'Recommended Monthly Sessions'}
                  </Text>
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {[4, 8, 12, 24].map((count) => {
                      const active = recommendedSessionsPerMonth === count;
                      return (
                        <Pressable
                          key={count}
                          onPress={() => setRecommendedSessionsPerMonth(count)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? colors.goldDark : palette.surfaceAlt,
                              borderColor: active ? colors.goldDark : palette.border,
                            },
                          ]}
                        >
                          <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                            {locale === 'ar' ? `${count} حصص` : `${count} sessions`}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar' ? 'نقاط القوة والتميّز (تظهر في التقرير)' : 'Observed Strengths (shown in report)'}
                  </Text>
                  <TextInput
                    style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                    value={strengths}
                    onChangeText={setStrengths}
                    maxLength={400}
                    placeholder={locale === 'ar' ? 'مثال: صوت هادئ، سرعة حفظ، استجابة ممتازة' : 'e.g. Calm tone, quick retention, attentive'}
                    placeholderTextColor={palette.textTertiary}
                  />

                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar' ? 'هدف الشهر الأول للطالب (يظهر في التقرير)' : 'First 30-Day Goal (shown in report)'}
                  </Text>
                  <TextInput
                    style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                    value={nextMilestone}
                    onChangeText={setNextMilestone}
                    maxLength={300}
                    placeholder={locale === 'ar' ? 'مثال: إتمام جزء عمّ مع تصحيح المخارج' : 'e.g. Complete Juz Amma with Tajweed'}
                    placeholderTextColor={palette.textTertiary}
                  />
                </>
              ) : null}

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.notesLabel}</Text>
              <TextInput
                style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={overallNotes}
                onChangeText={setOverallNotes}
                placeholder={t.sessions.notesPlaceholder}
                placeholderTextColor={palette.textTertiary}
                multiline
              />

              {failedFollowUps.length > 0 ? (
                <View
                  style={{
                    borderRadius: radius.md,
                    borderWidth: 1,
                    borderColor: colors.warning,
                    backgroundColor: palette.surfaceAlt,
                    padding: spacing.md,
                    gap: spacing.sm,
                  }}
                >
                  <Text style={[styles.fieldLabel, { textAlign: align, color: colors.warning }]}>
                    {locale === 'ar'
                      ? '⚠ الحصة أُغلقت لكن تعذّر إتمام الخطوات التالية:'
                      : '⚠ Session closed, but these follow-up steps failed:'}
                  </Text>
                  {failedFollowUps.map((step) => (
                    <Text key={step.key} style={[styles.hintText, { textAlign: align, color: palette.text }]}>
                      • {step.label}: {step.error}
                    </Text>
                  ))}
                  <PrimaryButton
                    label={locale === 'ar' ? 'إعادة محاولة الخطوات الفاشلة' : 'Retry Failed Steps'}
                    onPress={() => void retryFailedFollowUps()}
                    loading={retryingFollowUps}
                  />
                  <PrimaryButton
                    label={locale === 'ar' ? 'إغلاق بدون إعادة' : 'Dismiss'}
                    variant="ghost"
                    onPress={onClose}
                  />
                </View>
              ) : (
                <PrimaryButton
                  label={t.sessions.completeEval}
                  onPress={() => void submitComplete()}
                  loading={submitting}
                />
              )}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <SurahPickerModal
        visible={surahPickerOpen}
        isRTL={isRTL}
        onClose={() => setSurahPickerOpen(false)}
        onSelect={(surah) => {
          setSurahRecited(`سورة ${surah.nameAr}`);
          setSelectedSurahMaxAyahs(surah.ayahs);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 39, 29, 0.58)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    maxHeight: '92%',
    gap: spacing.md,
  },
  modalHeader: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  evalScroll: { gap: spacing.md, paddingBottom: spacing.xl },
  infoChip: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
  },
  infoChipText: { flex: 1, fontSize: 12, fontFamily: fonts.bold, lineHeight: 18 },
  groupBox: { gap: spacing.sm },
  groupRow: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  attendanceHead: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  attendanceBadge: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  attendanceBadgeText: { fontSize: 11, fontFamily: fonts.bold },
  attendanceActions: { gap: spacing.sm },
  attendanceBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  attendanceBtnText: { fontSize: 12, fontFamily: fonts.bold },
  groupStudentName: { fontSize: 14, fontFamily: fonts.extraBold },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold },
  hintText: { fontSize: 12, fontFamily: fonts.medium },
  pickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  pickBtnText: { fontSize: 11, fontFamily: fonts.bold },
  input: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 80,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
  actionRow: { gap: spacing.sm },
  flex: { flex: 1 },
  delHwBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addHwBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addHwText: { fontSize: 12, fontFamily: fonts.bold },
  switchRow: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  switchText: { flex: 1, fontSize: 13, fontFamily: fonts.semiBold },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
});
