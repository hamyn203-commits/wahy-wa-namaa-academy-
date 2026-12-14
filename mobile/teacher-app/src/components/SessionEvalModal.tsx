import React, { useEffect, useState } from 'react';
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
import { clearCircleQueueDraft, loadCircleQueueDraft } from '../lib/circleQueueBridge';
import {
  buildTrialConversionReport,
  extractLiveHarvestForEval,
  mergeCircleQueueWithAttendance,
  normalizeDigits,
  normalizeTrialLevel,
  normalizeTrialTrack,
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

interface StudentGroupScoreRow {
  studentId: string;
  name: string;
  memorization: number;
  tajweed: number;
  note: string;
  needsAttendanceSync?: boolean;
}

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
  const [assignToCircle, setAssignToCircle] = useState(true);
  const [trialRequestId, setTrialRequestId] = useState('');
  const [selectedSurahMaxAyahs, setSelectedSurahMaxAyahs] = useState<number | null>(null);
  const [surahPickerOpen, setSurahPickerOpen] = useState(false);

  // Per-student scores for group circles (Web parity + Circle Queue handoff)
  const [groupScores, setGroupScores] = useState<StudentGroupScoreRow[]>([]);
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
    setAssignToCircle(true);
    setTrialRequestId('');
    setSelectedSurahMaxAyahs(null);
    setExtraHomeworks([]);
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
        const draft = circleId ? await loadCircleQueueDraft(circleId) : null;
        if (!active) return;
        const draftEntries = draft?.entries || [];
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
        const rows: StudentGroupScoreRow[] = merged.map((row) => ({
          studentId: row.studentId,
          name: row.name,
          memorization: row.memorizationScore,
          tajweed: row.tajweedScore,
          note: row.notes,
          needsAttendanceSync: row.needsAttendanceSync,
        }));
        setGroupScores(rows);
        if (gradedDraftEntries.length > 0) {
          setLoadedFromQueue(true);
          const firstSurah = gradedDraftEntries.find((e) => e.surah)?.surah;
          if (firstSurah) setSurahRecited(firstSurah);
        }
      } else {
        setGroupScores([]);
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

  const updateGroupRow = (studentId: string, patch: Partial<StudentGroupScoreRow>) => {
    setGroupScores((prev) => prev.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r)));
  };

  const addHomeworkDraft = () => {
    setExtraHomeworks((prev) => [
      ...prev,
      { id: `hw_${Date.now()}_${prev.length}`, type: 'memorization', description: '' },
    ]);
  };

  const submitComplete = async () => {
    if (!session || submitting) return;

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

    setSubmitting(true);
    try {
      const isGroup = session.type === 'group_circle';
      const avgMem =
        isGroup && groupScores.length > 0
          ? Math.round(groupScores.reduce((acc, r) => acc + r.memorization, 0) / groupScores.length)
          : memScore;
      const avgTaj =
        isGroup && groupScores.length > 0
          ? Math.round(groupScores.reduce((acc, r) => acc + r.tajweed, 0) / groupScores.length)
          : tajweedScore;

      const structuredHomeworks = [
        ...(nextHomework.trim() && !isGroup
          ? [{ type: 'memorization', description: nextHomework.trim() }]
          : []),
        ...extraHomeworks
          .filter((hw) => hw.description.trim())
          .map((hw) => ({ type: hw.type, description: hw.description.trim() })),
      ];

      // Auto-sync attendance for students graded in Circle Queue so scores & earnings are never dropped
      if (isGroup) {
        const syncRecords: Array<{ studentId: string; status: 'attended' | 'absent' }> = [];
        for (const row of groupScores) {
          if (row.needsAttendanceSync && row.studentId) {
            syncRecords.push({ studentId: row.studentId, status: 'attended' });
          }
        }
        for (const absentSid of skippedQueueStudentIds) {
          if (absentSid && !syncRecords.some((r) => r.studentId === absentSid)) {
            syncRecords.push({ studentId: absentSid, status: 'absent' });
          }
        }
        if (syncRecords.length > 0) {
          await api.patch(
            `/api/sessions/${session._id}/attendance`,
            { records: syncRecords },
            { auth: true }
          );
        }
      }

      await api.put(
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
              ? { recommendedLevel, recommendedTrack }
              : {}),
          },
        },
        { auth: true }
      );

      const followUpTasks: Array<{ key: string; label: string; run: () => Promise<void> }> = [];
      if (isGroup) {
        if (groupScores.length > 0) {
          followUpTasks.push({
            key: 'group_report',
            label: locale === 'ar' ? 'إرسال تقارير طلاب الحلقة' : 'Send circle student reports',
            run: async () => {
              await api.post(
                `/api/sessions/${session._id}/report`,
                {
                  studentReports: groupScores.map((row) => ({
                    student: row.studentId,
                    memorizationScore: Math.min(10, Math.max(0, row.memorization * 2)),
                    tajweedScore: Math.min(10, Math.max(0, row.tajweed * 2)),
                    surahRecited: surahRecited.trim(),
                    fromAyah: fromNum,
                    toAyah: toNum,
                    nextHomework: nextHomework.trim(),
                    notes: row.note.trim() || overallNotes.trim(),
                  })),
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
              await api.put(
                `/api/trials/${tid}/assess`,
                {
                  level: recommendedLevel,
                  recommendedLevel,
                  recommendedTrack,
                  notes: overallNotes.trim(),
                  assessmentNotes: overallNotes.trim(),
                },
                { auth: true }
              );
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
        await clearCircleQueueDraft(session.circle._id);
      }

      const completedTrial = session.type === 'trial';
      const trialReportText = completedTrial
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

      onClose();
      await onCompleted();
      if (completedTrial && trialReportText) {
        Alert.alert(
          locale === 'ar' ? 'تم إنهاء التجريبية بنجاح 🌟' : 'Trial Completed 🌟',
          locale === 'ar'
            ? 'تم حفظ تقييم المستوى. هل تود مشاركة تقرير المستوى وخطة الختمة المقترحة مع ولي الأمر الآن؟'
            : 'Assessment saved. Share the level report & proposed plan with the parent now?',
          [
            {
              text: locale === 'ar' ? 'مشاركة التقرير لولي الأمر' : 'Share Trial Plan',
              onPress: () => void Share.share({ message: trialReportText }).catch(() => {}),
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
        await clearCircleQueueDraft(session.circle._id);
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
              {session?.type === 'group_circle' && groupScores.length > 0 ? (
                <View style={styles.groupBox}>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                    {locale === 'ar'
                      ? `تقييم كل طالب حاضر (${groupScores.length})`
                      : `Per-student Evaluation (${groupScores.length})`}
                  </Text>
                  {groupScores.map((row) => (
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
