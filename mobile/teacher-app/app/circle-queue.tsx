import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Pause,
  Play,
  RotateCcw,
  Users,
} from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import {
  CircleQueueEvalEntry,
  flushCircleQueueDraftWrites,
  loadCircleQueueDraftRawMap,
  saveCircleQueueDraft,
  saveCircleQueueDraftEntry,
} from '../src/lib/circleQueueBridge';
import {
  buildCircleQueueHandoffSnapshot,
  buildCircleQueueRoster,
  isAcceptedGroupCircleSession,
  resolveInitialCircleQueueBinding,
  resolveCircleQueueDraftEntries,
} from '../src/lib/contracts';
import { formatDateTime, formatSeconds } from '../src/lib/formatters';
import { TeacherCircle, TeacherSession } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { ScoreStepper } from '../src/components/ScoreStepper';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { SurahPickerModal } from '../src/components/SurahPickerModal';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

const TIMER_PRESETS_MIN = [2, 3, 4, 5] as const;

function sortAcceptedSessions(sessions: TeacherSession[]): TeacherSession[] {
  return [...sessions].sort(
    (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
  );
}

export default function LiveCircleQueueScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ circleId?: string; sessionId?: string }>();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [circles, setCircles] = useState<TeacherCircle[]>([]);
  const [acceptedSessions, setAcceptedSessions] = useState<TeacherSession[]>([]);
  const [selectedCircleId, setSelectedCircleId] = useState(String(params.circleId || ''));
  const [selectedSessionId, setSelectedSessionId] = useState(String(params.sessionId || ''));
  const [queue, setQueue] = useState<CircleQueueEvalEntry[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  // Synchronous mirror of the latest queue so handoff/edits never read a stale render snapshot.
  const queueRef = useRef<CircleQueueEvalEntry[]>([]);

  // Per-student countdown timer
  const [minutesPerStudent, setMinutesPerStudent] = useState<number>(4);
  const minutesRef = useRef<number>(4);
  const [secondsLeft, setSecondsLeft] = useState<number>(4 * 60);
  const [running, setRunning] = useState(false);
  const [surahModalOpen, setSurahModalOpen] = useState(false);

  // Fetch circles + accepted sessions ONCE on mount. The queue is bound to an
  // accepted group_circle session, never to the circle's generic student list.
  const mountedRef = useRef(true);
  const loadRequestRef = useRef(0);
  const errorGenericRef = useRef(t.common.errorGeneric);
  errorGenericRef.current = t.common.errorGeneric;

  const loadInitialData = useCallback(async () => {
    // Every attempt (mount, Retry, route-param change) owns a fresh token. Only
    // the newest still-mounted attempt may apply data, error or loading flags,
    // so an older slow response can never overwrite a newer binding.
    const requestId = loadRequestRef.current + 1;
    loadRequestRef.current = requestId;
    const isCurrent = () => mountedRef.current && loadRequestRef.current === requestId;
    setLoadingData(true);
    setLoadError('');
    try {
      // Both requests are required to distinguish "no circles/sessions" from a
      // failed load; a failure here must never fall through to the empty state.
      const [circlesRes, sessionsRes] = await Promise.all([
        api.get<{ circles?: TeacherCircle[] }>('/api/teachers/dashboard/circles', { auth: true }),
        api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?status=accepted&limit=50', {
          auth: true,
        }),
      ]);
      if (!isCurrent()) return;
      const list = circlesRes?.circles || [];
      const accepted = sortAcceptedSessions(
        (sessionsRes?.sessions || []).filter(isAcceptedGroupCircleSession)
      );
      setCircles(list);
      setAcceptedSessions(accepted);

      const options = list.length > 0
        ? list
        : Array.from(
            new Map(
              accepted
                .filter((s) => s.circle?._id)
                .map((s) => [
                  s.circle!._id,
                  { _id: s.circle!._id, name: s.circle!.name || '' } as TeacherCircle,
                ])
            ).values()
          );

      const binding = resolveInitialCircleQueueBinding({
        sessions: accepted,
        circles: options,
        requestedSessionId: params.sessionId,
        requestedCircleId: params.circleId,
      });
      setSelectedCircleId(binding.circleId);
      // Never silently auto-bind an arbitrary session (Home/More shortcuts
      // and circle-only deep links require an explicit picker selection).
      setSelectedSessionId(binding.sessionId);
    } catch (err) {
      if (!isCurrent()) return;
      setLoadError(err instanceof Error && err.message ? err.message : errorGenericRef.current);
    } finally {
      if (isCurrent()) setLoadingData(false);
    }
  }, [params.circleId, params.sessionId]);

  useEffect(() => {
    mountedRef.current = true;
    void loadInitialData();
    return () => {
      mountedRef.current = false;
      // Invalidate any in-flight attempt on unmount or before the next route-param
      // load (also neutralizes the StrictMode mount→cleanup→mount replay).
      loadRequestRef.current += 1;
    };
  }, [loadInitialData]);

  const circleOptions = useMemo(() => {
    if (circles.length > 0) return circles;
    const derived = new Map<string, TeacherCircle>();
    for (const session of acceptedSessions) {
      if (session.circle?._id && !derived.has(session.circle._id)) {
        derived.set(session.circle._id, {
          _id: session.circle._id,
          name: session.circle.name || '',
        });
      }
    }
    return Array.from(derived.values());
  }, [acceptedSessions, circles]);

  const circleSessions = useMemo(
    () => acceptedSessions.filter((session) => session.circle?._id === selectedCircleId),
    [acceptedSessions, selectedCircleId]
  );

  const activeCircle = useMemo(
    () => circleOptions.find((c) => c._id === selectedCircleId) || null,
    [circleOptions, selectedCircleId]
  );

  const activeSession = useMemo(
    () =>
      acceptedSessions.find(
        (session) =>
          session._id === selectedSessionId &&
          session.circle?._id === selectedCircleId &&
          isAcceptedGroupCircleSession(session)
      ) || null,
    [acceptedSessions, selectedCircleId, selectedSessionId]
  );

  // Rebuild queue ONLY when the bound session/attendance changes — NEVER when
  // minutesPerStudent changes, and NEVER from another session's drafts.
  useEffect(() => {
    let mounted = true;
    queueRef.current = [];
    setQueue([]);
    setActiveIdx(0);
    setRunning(false);
    setSecondsLeft(minutesRef.current * 60);

    const boundSession = activeSession;
    if (!boundSession?._id || !boundSession.circle?._id) {
      setLoadingQueue(false);
      return () => {
        mounted = false;
      };
    }

    const boundSessionId = boundSession._id;
    const fallbackName = t.common.studentFallback;
    const roster = buildCircleQueueRoster(boundSession, fallbackName);
    setLoadingQueue(roster.length > 0);

    void (async () => {
      try {
        const storedByKey = roster.length > 0
          ? await loadCircleQueueDraftRawMap(
              boundSessionId,
              roster.map((row) => row.studentId)
            )
          : {};
        if (!mounted) return;
        const rows = resolveCircleQueueDraftEntries({
          session: boundSession,
          storedByKey,
          fallbackName,
        });
        queueRef.current = rows;
        setQueue(rows);
        const firstPending = rows.findIndex((r) => !r.done);
        setActiveIdx(firstPending >= 0 ? firstPending : 0);
        setRunning(false);
        setSecondsLeft(minutesRef.current * 60);
      } catch {
        if (mounted) setQueue([]);
      } finally {
        if (mounted) setLoadingQueue(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, [activeSession, t.common.studentFallback]);

  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  const currentRow = queue[activeIdx] || null;
  const completedCount = queue.filter((r) => r.done && !r.skipped).length;
  const skippedCount = queue.filter((r) => r.skipped).length;

  const selectCircle = (circleId: string) => {
    if (circleId === selectedCircleId) return;
    setSelectedCircleId(circleId);
    setSelectedSessionId('');
  };

  const selectSession = (session: TeacherSession) => {
    if (session.circle?._id) setSelectedCircleId(session.circle._id);
    setSelectedSessionId(session._id);
  };

  const persistQueue = (nextQueue: CircleQueueEvalEntry[], changedStudentId?: string) => {
    queueRef.current = nextQueue;
    setQueue(nextQueue);
    const boundSessionId = activeSession?._id;
    const boundCircleId = activeSession?.circle?._id;
    if (!boundSessionId || !boundCircleId) return;
    if (changedStudentId) {
      const changedEntry = nextQueue.find((row) => row.studentId === changedStudentId);
      if (changedEntry) {
        void saveCircleQueueDraftEntry(boundSessionId, boundCircleId, changedEntry).catch(() => {});
      }
      return;
    }
    void saveCircleQueueDraft(boundSessionId, boundCircleId, nextQueue).catch(() => {});
  };

  const updateCurrent = (patch: Partial<CircleQueueEvalEntry>) => {
    if (!currentRow) return;
    const baseQueue = queueRef.current.length > 0 ? queueRef.current : queue;
    const target = baseQueue[activeIdx] || currentRow;
    const next = baseQueue.map((row, i) => (i === activeIdx ? { ...row, ...patch } : row));
    persistQueue(next, target.studentId);
  };

  const handoffToSessionComplete = async (
    snapshotQueue: CircleQueueEvalEntry[] = queueRef.current
  ) => {
    const boundSessionId = activeSession?._id;
    const boundCircleId = activeSession?.circle?._id;
    if (!boundSessionId || !boundCircleId) return;
    // Wait for all bound drafts to land before the completion modal reads them.
    await saveCircleQueueDraft(boundSessionId, boundCircleId, snapshotQueue);
    // Also drain any earlier per-entry writes queued before this snapshot.
    await flushCircleQueueDraftWrites();
    router.push({
      pathname: '/(tabs)/sessions',
      params: { evalSessionId: boundSessionId },
    });
  };

  const markDoneAndNext = () => {
    if (!currentRow) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const baseQueue = queueRef.current.length > 0 ? queueRef.current : queue;
    const target = baseQueue[activeIdx] || currentRow;
    const nextQueue = buildCircleQueueHandoffSnapshot(baseQueue, target.studentId);
    // Snapshot/ref are updated synchronously before the alert is shown, so its
    // closure can never revert the last student's done flag on handoff.
    persistQueue(nextQueue, target.studentId);
    setRunning(false);
    setSecondsLeft(minutesPerStudent * 60);
    if (activeIdx + 1 < nextQueue.length) {
      setActiveIdx(activeIdx + 1);
    } else {
      Alert.alert(
        isRTL ? 'أحسنت! اكتمل طابور التسميع 🎉' : 'Queue Complete! 🎉',
        isRTL
          ? `تم حفظ تقييمات طلاب الحلقة (${nextQueue.filter((r) => r.done && !r.skipped).length} حاضر). هل تريد فتح نافذة إنهاء الحصة الجماعية لاعتمادها فوراً؟`
          : `Saved evaluations for ${nextQueue.filter((r) => r.done && !r.skipped).length} student(s). Open this session's completion now?`,
        [
          {
            text: isRTL ? 'اعتماد وإنهاء الحصة الآن' : 'Complete Session Now',
            onPress: () => {
              void handoffToSessionComplete(nextQueue);
            },
          },
          { text: t.common.cancel, style: 'cancel' },
        ]
      );
    }
  };

  const skipAbsentAndNext = () => {
    if (!currentRow) return;
    void Haptics.selectionAsync().catch(() => {});
    const baseQueue = queueRef.current.length > 0 ? queueRef.current : queue;
    const target = baseQueue[activeIdx] || currentRow;
    const nextQueue = baseQueue.map((row, i) =>
      (i === activeIdx ? { ...row, done: false, skipped: true } : row)
    );
    persistQueue(nextQueue, target.studentId);
    setRunning(false);
    setSecondsLeft(minutesPerStudent * 60);
    if (activeIdx + 1 < nextQueue.length) {
      setActiveIdx(activeIdx + 1);
    }
  };

  const selectPresetMinutes = (mins: number) => {
    void Haptics.selectionAsync().catch(() => {});
    minutesRef.current = mins;
    setMinutesPerStudent(mins);
    setSecondsLeft(mins * 60);
    setRunning(false);
  };

  const NextIcon = isRTL ? ChevronLeft : ChevronRight;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={isRTL ? 'طابور التسميع الحي للحلقة' : 'Live Circle Recitation Queue'}
        subtitle={
          activeSession
            ? (isRTL
                ? `مرتبط بحصة ${formatDateTime(activeSession.scheduledAt, locale)}`
                : `Bound to session ${formatDateTime(activeSession.scheduledAt, locale)}`)
            : (isRTL
                ? 'مؤقت ذكي لكل طالب + حفظ فوري للدرجات'
                : 'Per-student timer & persistent evaluations')
        }
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {loadingData ? (
            <>
              <SkeletonCard lines={2} />
              <SkeletonCard lines={3} />
            </>
          ) : loadError ? (
            <StateView
              mode="error"
              title={isRTL ? 'تعذر تحميل طابور الحلقة' : 'Could not load the circle queue'}
              description={loadError}
              actionLabel={t.common.retry}
              onAction={() => void loadInitialData()}
            />
          ) : circleOptions.length === 0 ? (
            <StateView
              mode="empty"
              title={t.students.emptyCircles}
              description={isRTL ? 'عند إسناد حلقة جماعية لك ستتمكن من إدارة طابور التسميع هنا.' : 'Assigned group circles will appear here.'}
            />
          ) : (
            <>
              {/* Circle selector */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, { flexDirection: rowDir }]}>
                {circleOptions.map((c) => {
                  const active = selectedCircleId === c._id;
                  return (
                    <Pressable
                      key={c._id}
                      onPress={() => selectCircle(c._id)}
                      style={[
                        styles.circleChip,
                        {
                          backgroundColor: active ? colors.emerald : palette.surface,
                          borderColor: active ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Users size={14} color={active ? colors.white : palette.emerald} />
                      <Text style={[styles.circleChipText, { color: active ? colors.white : palette.text }]}>{c.name}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Session binding selector — every draft belongs to ONE session */}
              {circleSessions.length > 0 ? (
                <View style={styles.sessionPickerWrap}>
                  <Text style={[styles.sessionPickerLabel, { textAlign: align, color: palette.textSecondary }]}>
                    {isRTL ? 'الحصة المرتبطة بهذا الطابور:' : 'Queue bound to session:'}
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, { flexDirection: rowDir }]}>
                    {circleSessions.map((session) => {
                      const active = activeSession?._id === session._id;
                      return (
                        <Pressable
                          key={session._id}
                          onPress={() => selectSession(session)}
                          style={[
                            styles.sessionChip,
                            {
                              backgroundColor: active ? palette.emeraldSoft : palette.surface,
                              borderColor: active ? colors.emerald : palette.border,
                            },
                          ]}
                        >
                          <Text style={[styles.sessionChipText, { color: active ? palette.emerald : palette.textSecondary }]}>
                            {formatDateTime(session.scheduledAt, locale)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              ) : null}

              {!activeSession ? (
                <StateView
                  mode="empty"
                  title={
                    circleSessions.length > 0
                      ? (isRTL ? 'اختر حصة مقبولة لربط الطابور بها' : 'Select an accepted session to bind the queue')
                      : (isRTL ? 'لا توجد حصة جماعية مقبولة لهذه الحلقة' : 'No accepted group session for this circle')
                  }
                  description={
                    isRTL
                      ? 'طابور التسميع يُربط بحصة محددة؛ اقبل الحصة أو افتح الطابور من الحصة الجارية.'
                      : 'The recitation queue must be bound to one accepted session. Accept a session or open the queue from it.'
                  }
                />
              ) : loadingQueue ? (
                <>
                  <SkeletonCard lines={2} />
                  <SkeletonCard lines={3} />
                </>
              ) : queue.length === 0 ? (
                <StateView
                  mode="empty"
                  title={isRTL ? 'لا يوجد طلاب في كشف حضور هذه الحصة' : 'No students in this session attendance roster'}
                />
              ) : (
                <>
                  <Text style={[styles.boundCircleHint, { textAlign: align, color: palette.textSecondary }]}>
                    {activeCircle?.name || activeSession.circle?.name || ''}
                    {' • '}
                    {isRTL
                      ? `${queue.length} طالباً مرتبطاً بهذه الحصة فقط`
                      : `${queue.length} student(s) bound to this session only`}
                  </Text>

                  {/* Student Roster Strip */}
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, { flexDirection: rowDir }]}>
                    {queue.map((row, idx) => {
                      const isActive = idx === activeIdx;
                      return (
                        <Pressable
                          key={row.studentId}
                          onPress={() => {
                            setActiveIdx(idx);
                            setRunning(false);
                            setSecondsLeft(minutesPerStudent * 60);
                          }}
                          style={[
                            styles.rosterPill,
                            {
                              backgroundColor: isActive
                                ? colors.emeraldDeep
                                : row.done
                                  ? palette.emeraldSoft
                                  : palette.surface,
                              borderColor: isActive
                                ? colors.gold
                                : row.done
                                  ? palette.emerald
                                  : palette.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.rosterText,
                              {
                                color: isActive
                                  ? colors.goldBright
                                  : row.done
                                    ? (isDark ? palette.text : colors.emeraldDark)
                                    : palette.textSecondary,
                              },
                            ]}
                          >
                            {row.done ? '✓ ' : `${idx + 1}. `}{row.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  {currentRow ? (
                    <>
                      {/* Live Countdown Card */}
                      <View style={styles.timerCard}>
                        <Text style={styles.turnBadge}>
                          {isRTL
                            ? `الدور الآن (${activeIdx + 1} من ${queue.length}) • أتممت ${completedCount}`
                            : `Turn ${activeIdx + 1}/${queue.length} • Done ${completedCount}`}
                        </Text>
                        <Text style={styles.activeStudentName}>{currentRow.name}</Text>
                        <Text style={[styles.clockText, secondsLeft === 0 && styles.clockEnded]}>
                          {formatSeconds(secondsLeft)}
                        </Text>

                        <View style={styles.presetRow}>
                          {TIMER_PRESETS_MIN.map((m) => (
                            <Pressable
                              key={m}
                              onPress={() => selectPresetMinutes(m)}
                              style={[styles.presetBtn, minutesPerStudent === m && styles.presetBtnActive]}
                            >
                              <Text style={[styles.presetText, minutesPerStudent === m && styles.presetTextActive]}>
                                {m} {isRTL ? 'د' : 'm'}
                              </Text>
                            </Pressable>
                          ))}
                        </View>

                        <View style={[styles.timerControls, { flexDirection: rowDir }]}>
                          <PrimaryButton
                            label={running ? (isRTL ? 'إيقاف مؤقت' : 'Pause') : (isRTL ? 'ابدأ التسميع' : 'Start Timer')}
                            variant="gold"
                            onPress={() => {
                              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                              setRunning((r) => !r);
                            }}
                            icon={running ? <Pause size={16} color={colors.emeraldDeep} /> : <Play size={16} color={colors.emeraldDeep} />}
                            style={styles.flex}
                          />
                          <Pressable
                            onPress={() => {
                              setRunning(false);
                              setSecondsLeft(minutesPerStudent * 60);
                            }}
                            style={styles.resetBtn}
                            accessibilityRole="button"
                            accessibilityLabel={isRTL ? 'إعادة المؤقت' : 'Reset Timer'}
                          >
                            <RotateCcw size={18} color={colors.white} />
                          </Pressable>
                        </View>
                      </View>

                      {/* Quick Inline Evaluation Card */}
                      <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                        <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                          <Text style={[styles.cardTitle, { color: palette.text }]}>
                            {isRTL ? `تقييم سريع لـ ${currentRow.name}` : `Quick Eval: ${currentRow.name}`}
                          </Text>
                          <Pressable
                            onPress={() => setSurahModalOpen(true)}
                            style={[styles.surahBtn, { backgroundColor: palette.emeraldSoft }]}
                          >
                            <BookOpen size={13} color={palette.emerald} />
                            <Text style={[styles.surahBtnText, { color: isDark ? palette.text : colors.emeraldDark }]}>
                              {currentRow.surah || (isRTL ? 'اختر سورة' : 'Surah')}
                            </Text>
                          </Pressable>
                        </View>

                        <ScoreStepper
                          label={t.sessions.scoreMemorization}
                          value={currentRow.memorization}
                          onChange={(val) => updateCurrent({ memorization: val })}
                          isRTL={isRTL}
                        />
                        <ScoreStepper
                          label={t.sessions.scoreTajweed}
                          value={currentRow.tajweed}
                          onChange={(val) => updateCurrent({ tajweed: val })}
                          isRTL={isRTL}
                        />

                        <TextInput
                          style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                          value={currentRow.note}
                          onChangeText={(val) => updateCurrent({ note: val })}
                          placeholder={isRTL ? 'ملاحظة سريعة لهذا الطالب...' : 'Quick note for this student...'}
                          placeholderTextColor={palette.textTertiary}
                        />

                        <PrimaryButton
                          label={
                            activeIdx + 1 < queue.length
                              ? (isRTL ? 'اعتماد والانتقال للطالب التالي' : 'Done & Next Student')
                              : (isRTL ? 'اعتماد وإتمام الطابور ✓' : 'Finish Queue ✓')
                          }
                          onPress={markDoneAndNext}
                          icon={activeIdx + 1 < queue.length ? <NextIcon size={17} color={colors.textInverse} /> : <CheckCircle2 size={17} color={colors.textInverse} />}
                        />

                        <PrimaryButton
                          label={isRTL ? 'تخطي (الطالب غائب)' : 'Skip (Student Absent)'}
                          variant="ghost"
                          onPress={skipAbsentAndNext}
                        />

                        {completedCount > 0 ? (
                          <PrimaryButton
                            label={
                              isRTL
                                ? `نقل الدرجات (${completedCount} حاضر${skippedCount > 0 ? ` • ${skippedCount} غائب` : ''}) وإنهاء الحصة`
                                : `Carry Scores (${completedCount} present${skippedCount > 0 ? ` • ${skippedCount} absent` : ''})`
                            }
                            variant="gold"
                            onPress={() => void handoffToSessionComplete()}
                            icon={<ClipboardCheck size={16} color={colors.emeraldDeep} />}
                          />
                        ) : null}

                        <PrimaryButton
                          label={isRTL ? 'فتح مصحف التصحيح لهذا الطالب' : 'Open Student Mushaf Board'}
                          variant="secondary"
                          onPress={() =>
                            router.push({
                              pathname: '/mushaf-board',
                              params: { studentId: currentRow.studentId, studentName: currentRow.name },
                            })
                          }
                        />
                      </View>
                    </>
                  ) : null}
                </>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <SurahPickerModal
        visible={surahModalOpen}
        isRTL={isRTL}
        onClose={() => setSurahModalOpen(false)}
        onSelect={(s) => updateCurrent({ surah: `سورة ${s.nameAr}` })}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  chipRow: { gap: spacing.xs, paddingVertical: 2 },
  circleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  circleChipText: { fontSize: 13, fontFamily: fonts.bold },
  sessionPickerWrap: { gap: 4 },
  sessionPickerLabel: { fontSize: 12, fontFamily: fonts.bold },
  sessionChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  sessionChipText: { fontSize: 12, fontFamily: fonts.bold },
  boundCircleHint: { fontSize: 12, fontFamily: fonts.medium },
  rosterPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  rosterText: { fontSize: 12, fontFamily: fonts.bold },
  timerCard: {
    backgroundColor: colors.emeraldDeep,
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
    ...shadows.elevated,
  },
  turnBadge: { fontSize: 12, fontFamily: fonts.bold, color: colors.mint },
  activeStudentName: { fontSize: 22, fontFamily: fonts.extraBold, color: colors.white, textAlign: 'center' },
  clockText: { fontSize: 44, fontFamily: fonts.extraBold, color: colors.goldBright, letterSpacing: 2 },
  clockEnded: { color: '#FCA5A5' },
  presetRow: { flexDirection: 'row', gap: spacing.xs },
  presetBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  presetBtnActive: { backgroundColor: colors.gold },
  presetText: { fontSize: 12, fontFamily: fonts.bold, color: colors.mint },
  presetTextActive: { color: colors.emeraldDeep },
  timerControls: { width: '100%', gap: spacing.sm, marginTop: spacing.xs },
  resetBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { borderRadius: radius.lg, borderWidth: 1, padding: spacing.lg, gap: spacing.md, ...shadows.card },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  cardTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  surahBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  surahBtnText: { fontSize: 12, fontFamily: fonts.bold },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
});
