import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Audio } from 'expo-av';
import {
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { normalizeArabicSearch, submissionAudioCacheKey } from '../../src/lib/contracts';
import { uploadTeacherFeedbackAudio } from '../../src/lib/directUpload';
import { formatSeconds, formatShortDate } from '../../src/lib/formatters';
import { ActiveStudent, TeacherCircle, TeacherTaskItem } from '../../src/types/teacher';
import { DateTimePickerModal } from '../../src/components/DateTimePickerModal';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { SkeletonCard } from '../../src/components/SkeletonCard';
import { StateView } from '../../src/components/StateView';
import { SurahPickerModal } from '../../src/components/SurahPickerModal';
import { VoiceDraft, VoiceFeedbackRecorder } from '../../src/components/VoiceFeedbackRecorder';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

type FilterStatus = 'all' | 'submitted' | 'pending' | 'overdue' | 'done';
const TASK_TYPES = ['memorization', 'review-recent', 'review-far', 'audio', 'test'] as const;

const FEEDBACK_PRESETS_AR = [
  'أحسنت بارك الله فيك، تلاوة متقنة ومخارج صافية 🌟',
  'ممتاز في الحفظ، راجع أحكام الغنة والمدود 🎙️',
  'أداء طيب، أعد مراجعة الآيات الأخيرة لزيادة التثبيت 📖',
  'يرجى إعادة التسجيل بصوت أوضح وببطء أكثر 🔄',
];

const FEEDBACK_PRESETS_EN = [
  'Excellent recitation and clear articulation! 🌟',
  'Great memorization — review Ghunnah & Madd lengths 🎙️',
  'Good progress, please review the last few ayahs again 📖',
  'Please re-record a bit slower and clearer 🔄',
];

export default function TeacherHomeworkScreen() {
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [filter, setFilter] = useState<FilterStatus>('submitted');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [batchApproving, setBatchApproving] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [tasks, setTasks] = useState<TeacherTaskItem[]>([]);
  const [students, setStudents] = useState<ActiveStudent[]>([]);
  const [circles, setCircles] = useState<TeacherCircle[]>([]);
  const loadedOnceRef = useRef(false);

  // Audio playback state (supports both student submission & teacher feedback replay!)
  const [playingKey, setPlayingKey] = useState('');
  const [loadingAudioKey, setLoadingAudioKey] = useState('');
  const soundRef = useRef<Audio.Sound | null>(null);

  // Per-task written feedback & recorded voice drafts
  const [feedbackMap, setFeedbackMap] = useState<Record<string, string>>({});
  const [voiceMap, setVoiceMap] = useState<Record<string, VoiceDraft | null>>({});
  const [reviewingId, setReviewingId] = useState('');
  const [analyzingTaskId, setAnalyzingTaskId] = useState('');
  const [customSnippets, setCustomSnippets] = useState<Array<{ _id: string; title: string; text: string; category?: string }>>([]);
  const [savingSnippetId, setSavingSnippetId] = useState('');

  // Create Task Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [targetMode, setTargetMode] = useState<'student' | 'circle'>('student');
  const [targetId, setTargetId] = useState('');
  const [taskType, setTaskType] = useState<(typeof TASK_TYPES)[number]>('memorization');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [duePickerOpen, setDuePickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [surahModalOpen, setSurahModalOpen] = useState(false);

  const openCreateModal = () => {
    setCreateOpen(true);
    if (targetMode === 'student' && students.length > 0 && !targetId) {
      setTargetId(students[0]._id);
    } else if (targetMode === 'circle' && circles.length > 0 && !targetId) {
      setTargetId(circles[0]._id);
    }
  };

  const applyGameChallengePreset = (gameName: string) => {
    setTaskType('test');
    if (locale === 'ar') {
      setTitle(`🎮 تحدي لعبة: ${gameName}`);
      setDescription(`افتح «عالم الألعاب القرآنية» في تطبيق الطالب وأكمل تحدي (${gameName}) لرفع نقاطك وتنمية حديقتك القرآنية!`);
    } else {
      setTitle(`🎮 Game Challenge: ${gameName}`);
      setDescription(`Open the Quran Games hub in the Student App and complete (${gameName}) to grow your score!`);
    }
  };

  useEffect(() => {
    return () => {
      if (soundRef.current) {
        void soundRef.current.unloadAsync().catch(() => {});
      }
    };
  }, []);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else if (!loadedOnceRef.current) setLoading(true);
    setLoadError(false);

    try {
      const [tasksRes, studRes, circRes, snipRes] = await Promise.all([
        api.get<{ tasks?: TeacherTaskItem[] }>('/api/teachers/dashboard/tasks', { auth: true }),
        api.get<{ students?: ActiveStudent[] }>('/api/teachers/dashboard/active-students', { auth: true }),
        api.get<{ circles?: TeacherCircle[] }>('/api/teachers/dashboard/circles', { auth: true }),
        api.get<{ snippets?: Array<{ _id: string; title: string; text: string; category?: string }> }>(
          '/api/teachers/dashboard/feedback-snippets',
          { auth: true }
        ).catch(() => ({ snippets: [] })),
      ]);
      const loadedTasks = tasksRes.tasks || [];
      setTasks(loadedTasks);
      setStudents(studRes.students || []);
      setCircles(circRes.circles || []);
      setCustomSnippets(Array.isArray(snipRes?.snippets) ? snipRes.snippets : []);
      if (!loadedOnceRef.current && loadedTasks.filter((item) => item.status === 'submitted').length === 0) {
        setFilter('all');
      }
      loadedOnceRef.current = true;
    } catch {
      if (!loadedOnceRef.current) setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadData(loadedOnceRef.current);
    }, [loadData])
  );

  const filteredTasks = useMemo(() => {
    const now = Date.now();
    const normQ = normalizeArabicSearch(searchQuery);
    return tasks.filter((item) => {
      if (filter === 'overdue') {
        if (item.status === 'done' || !item.dueDate || Date.parse(item.dueDate) >= now) return false;
      } else if (filter !== 'all' && item.status !== filter) {
        return false;
      }
      if (!normQ) return true;
      const haystack = normalizeArabicSearch(
        `${item.title || ''} ${item.student?.name || ''} ${item.circle?.name || ''} ${item.description || ''}`
      );
      return haystack.includes(normQ);
    });
  }, [filter, searchQuery, tasks]);

  const submittedVisibleIds = useMemo(
    () => filteredTasks.filter((item) => item.status === 'submitted').map((item) => item._id),
    [filteredTasks]
  );

  const toggleBatchSelect = (taskId: string) => {
    setSelectedBatchIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const handleBatchApprove = async () => {
    if (batchApproving || selectedBatchIds.length === 0) return;
    setBatchApproving(true);
    let okCount = 0;
    let failCount = 0;
    try {
      for (const taskId of selectedBatchIds) {
        try {
          await api.patch(
            `/api/teachers/dashboard/tasks/${taskId}`,
            {
              action: 'approve',
              teacherFeedback:
                (feedbackMap[taskId] || '').trim()
                || (locale === 'ar' ? 'أحسنت بارك الله فيك، تم اعتماد الواجب 🌟' : 'Well done! Homework approved 🌟'),
            },
            { auth: true }
          );
          okCount += 1;
        } catch {
          failCount += 1;
        }
      }
      setSelectedBatchIds([]);
      await loadData(true);
      Alert.alert(
        locale === 'ar' ? 'الاعتماد الجماعي' : 'Batch Approve',
        failCount > 0
          ? (locale === 'ar'
              ? `تم اعتماد ${okCount} واجب وتعذّر اعتماد ${failCount}.`
              : `Approved ${okCount} task(s), ${failCount} failed.`)
          : (locale === 'ar'
              ? `تم اعتماد ${okCount} واجب بنجاح 🌟`
              : `Approved ${okCount} homework task(s) 🌟`)
      );
    } finally {
      setBatchApproving(false);
    }
  };

  const cyclePlaybackRate = async () => {
    const nextRate: 1 | 1.5 | 2 = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
    setPlaybackRate(nextRate);
    if (soundRef.current) {
      await soundRef.current.setRateAsync(nextRate, true).catch(() => {});
    }
  };

  const handleAnalyzeRecitation = async (item: TeacherTaskItem) => {
    if (analyzingTaskId) return;
    setAnalyzingTaskId(item._id);
    try {
      const res = await api.post<{ suggestedFeedback?: string }>(
        '/api/ai/homework-recitation-analyze',
        { taskId: item._id, locale },
        { auth: true, timeoutMs: 35000 }
      );
      if (res?.suggestedFeedback) {
        setFeedbackMap((prev) => ({
          ...prev,
          [item._id]: prev[item._id] ? `${prev[item._id]}\n${res.suggestedFeedback}` : res.suggestedFeedback!,
        }));
      }
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setAnalyzingTaskId('');
    }
  };

  const handleSaveCustomSnippet = async (taskId: string) => {
    const text = (feedbackMap[taskId] || '').trim();
    if (!text || savingSnippetId) return;
    setSavingSnippetId(taskId);
    try {
      const title = text.slice(0, 34);
      const res = await api.post<{ snippets?: Array<{ _id: string; title: string; text: string; category?: string }> }>(
        '/api/teachers/dashboard/feedback-snippets',
        { title, text, category: 'tajweed' },
        { auth: true }
      );
      if (Array.isArray(res?.snippets)) setCustomSnippets(res.snippets);
      Alert.alert(
        locale === 'ar' ? 'تم الحفظ في مكتبتك ✓' : 'Saved to Library ✓',
        locale === 'ar' ? 'ستظهر هذه الملاحظة دائماً بنقرة واحدة عند تصحيح أي واجب.' : 'Available for 1-tap reuse on all homework reviews.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingSnippetId('');
    }
  };

  const handleDeleteCustomSnippet = (snippet: { _id: string; title: string }) => {
    Alert.alert(
      locale === 'ar' ? 'حذف الملاحظة الجاهزة' : 'Delete Snippet',
      locale === 'ar' ? `حذف «${snippet.title}» من مكتبتك؟` : `Remove "${snippet.title}" from your library?`,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: locale === 'ar' ? 'حذف' : 'Delete',
          style: 'destructive',
          onPress: () => {
            void api
              .delete<{ snippets?: Array<{ _id: string; title: string; text: string; category?: string }> }>(
                `/api/teachers/dashboard/feedback-snippets/${encodeURIComponent(snippet._id)}`,
                { auth: true }
              )
              .then((res) => {
                if (Array.isArray(res?.snippets)) setCustomSnippets(res.snippets);
              })
              .catch(() => {});
          },
        },
      ]
    );
  };

  const stopAudio = async () => {
    if (soundRef.current) {
      await soundRef.current.stopAsync().catch(() => {});
      await soundRef.current.unloadAsync().catch(() => {});
      soundRef.current = null;
    }
    setPlayingKey('');
  };

  const playAudioTrack = async (key: string, apiPath: string, filename: string) => {
    if (playingKey === key) {
      await stopAudio();
      return;
    }
    await stopAudio();
    setLoadingAudioKey(key);
    try {
      const localUri = await api.downloadAuthenticatedFile(apiPath, filename, false, key);
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      const { sound } = await Audio.Sound.createAsync(
        { uri: localUri },
        { shouldPlay: true, rate: playbackRate, shouldCorrectPitch: true },
        (status) => {
          if (status.isLoaded && status.didJustFinish) {
            setPlayingKey('');
            void sound.unloadAsync().catch(() => {});
            soundRef.current = null;
          }
        }
      );
      soundRef.current = sound;
      setPlayingKey(key);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoadingAudioKey('');
    }
  };

  const handleReview = async (task: TeacherTaskItem, action: 'approve' | 'request-revision') => {
    if (reviewingId) return;
    setReviewingId(task._id);
    try {
      const voiceDraft = voiceMap[task._id];
      let directAudioPayload: Record<string, unknown> | undefined;

      if (voiceDraft?.uri) {
        const ownerId = String(user?._id || user?.id || '');
        const uploadRes = await uploadTeacherFeedbackAudio({
          taskId: task._id,
          uri: voiceDraft.uri,
          ownerId,
          durationSeconds: voiceDraft.durationSeconds,
        });
        if (uploadRes.mode === 'direct') {
          directAudioPayload = uploadRes.feedbackAudio as unknown as Record<string, unknown>;
        }
      }

      await api.patch(
        `/api/teachers/dashboard/tasks/${task._id}`,
        {
          action,
          teacherFeedback: (feedbackMap[task._id] || '').trim(),
          ...(directAudioPayload ? { feedbackAudio: directAudioPayload } : {}),
        },
        { auth: true }
      );

      setFeedbackMap((prev) => {
        const copy = { ...prev };
        delete copy[task._id];
        return copy;
      });
      setVoiceMap((prev) => {
        const copy = { ...prev };
        delete copy[task._id];
        return copy;
      });
      await loadData(true);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setReviewingId('');
    }
  };

  const handleCreateTask = async () => {
    if (creating) return;
    if (!targetId || !title.trim()) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'اختر الطالب أو الحلقة وأدخل عنوان الواجب.' : 'Pick a student or circle and enter a title.'
      );
      return;
    }
    setCreating(true);
    try {
      await api.post(
        '/api/teachers/dashboard/tasks',
        {
          ...(targetMode === 'student' ? { studentId: targetId } : { circleId: targetId }),
          type: taskType,
          title: title.trim(),
          description: description.trim(),
          ...(dueDate.trim() ? { dueDate: dueDate.trim() } : {}),
        },
        { auth: true }
      );
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setDueDate('');
      await loadData(true);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setCreating(false);
    }
  };

  const typeLabel = (tp: TeacherTaskItem['type']) => {
    switch (tp) {
      case 'memorization': return t.homework.typeMemorization;
      case 'review-recent': return t.homework.typeReviewRecent;
      case 'review-far': return t.homework.typeReviewFar;
      case 'audio': return t.homework.typeAudio;
      case 'test': return t.homework.typeTest;
    }
  };

  const renderTask = useCallback(
    ({ item }: { item: TeacherTaskItem }) => {
      const isSubmitted = item.status === 'submitted';
      const isDone = item.status === 'done';
      const subKey = submissionAudioCacheKey(item);
      const fbKey = `fb_${item._id}`;
      const isSubPlaying = playingKey === subKey;
      const isSubLoading = loadingAudioKey === subKey;
      const isFbPlaying = playingKey === fbKey;
      const isFbLoading = loadingAudioKey === fbKey;
      const isReviewing = reviewingId === item._id;
      const isSelectedBatch = selectedBatchIds.includes(item._id);
      const presets = locale === 'ar' ? FEEDBACK_PRESETS_AR : FEEDBACK_PRESETS_EN;

      return (
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.surface,
              borderColor: isSelectedBatch ? colors.emerald : palette.border,
            },
          ]}
        >
          <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
            <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 8 }}>
              {isSubmitted ? (
                <Pressable
                  onPress={() => toggleBatchSelect(item._id)}
                  hitSlop={6}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isSelectedBatch }}
                >
                  {isSelectedBatch ? (
                    <CheckSquare size={20} color={colors.emerald} />
                  ) : (
                    <Square size={20} color={palette.textTertiary} />
                  )}
                </Pressable>
              ) : null}
              <View
                style={[
                  styles.statusBadge,
                  {
                    backgroundColor: isDone
                      ? palette.emeraldSoft
                      : isSubmitted
                        ? (isDark ? '#36230F' : colors.warningSoft)
                        : palette.surfaceAlt,
                  },
                ]}
              >
              <Text
                style={[
                  styles.statusText,
                  {
                    color: isDone
                      ? palette.emerald
                      : isSubmitted
                        ? (isDark ? '#FDBA74' : colors.warning)
                        : palette.textSecondary,
                  },
                ]}
              >
                {isDone ? t.homework.filterDone : isSubmitted ? t.homework.filterSubmitted : t.homework.filterPending}
              </Text>
              </View>
            </View>
            <Text style={[styles.typeChip, { color: palette.textTertiary }]}>{typeLabel(item.type)}</Text>
          </View>

          <Text style={[styles.taskTitle, { textAlign: align, color: palette.text }]}>{item.title}</Text>
          <Text style={[styles.meta, { textAlign: align, color: palette.textSecondary }]}>
            {item.student?.name || t.common.studentFallback}
            {item.circle?.name ? ` • ${item.circle.name}` : ''}
            {item.dueDate ? ` • ${formatShortDate(item.dueDate, locale)}` : ''}
          </Text>

          {item.description ? (
            <Text style={[styles.desc, { textAlign: align, color: palette.textSecondary }]}>{item.description}</Text>
          ) : null}

          {item.submissionFile ? (
            <View style={[styles.btnRow, { flexDirection: rowDir }]}>
              <PrimaryButton
                label={
                  isSubLoading
                    ? t.homework.loadingAudio
                    : isSubPlaying
                      ? t.homework.stopAudio
                      : t.homework.playStudentAudio
                }
                variant={isSubPlaying ? 'danger' : 'secondary'}
                loading={isSubLoading}
                onPress={() =>
                  void playAudioTrack(subKey, `/api/homework/tasks/${item._id}/file`, `task-${item._id}.m4a`)
                }
                icon={
                  isSubPlaying ? (
                    <Square size={15} color={colors.danger} />
                  ) : (
                    <Play size={15} color={isDark ? palette.emerald : colors.emeraldDark} />
                  )
                }
                style={styles.flex}
              />
              <Pressable
                onPress={() => void cyclePlaybackRate()}
                style={[
                  styles.filterPill,
                  { backgroundColor: palette.emeraldSoft, borderColor: palette.border, justifyContent: 'center' },
                ]}
                accessibilityLabel={locale === 'ar' ? 'سرعة التشغيل' : 'Playback speed'}
              >
                <Text style={[styles.filterText, { color: palette.emerald }]}>{playbackRate}x</Text>
              </Pressable>
            </View>
          ) : null}

          {isSubmitted ? (
            <View style={[styles.reviewBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
              {/* Wave 10B: AI Recitation Analysis + Teacher Reusable Tajweed Library */}
              {item.submissionFile ? (
                <PrimaryButton
                  label={
                    analyzingTaskId === item._id
                      ? (locale === 'ar' ? 'جاري تحليل التلاوة بالذكاء الاصطناعي…' : 'Analyzing recitation…')
                      : (locale === 'ar' ? '✨ تحليل تلاوة الطالب بالذكاء الاصطناعي' : '✨ AI Recitation Analysis')
                  }
                  variant="gold"
                  loading={analyzingTaskId === item._id}
                  disabled={Boolean(analyzingTaskId)}
                  onPress={() => void handleAnalyzeRecitation(item)}
                  icon={<Sparkles size={14} color={colors.emeraldDeep} />}
                />
              ) : null}

              {/* 1-Tap Editable Feedback Templates + Saved Teacher Library */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ flexDirection: rowDir, gap: 6 }}
              >
                {customSnippets.map((snip) => (
                  <Pressable
                    key={snip._id}
                    onPress={() =>
                      setFeedbackMap((prev) => ({
                        ...prev,
                        [item._id]: prev[item._id] ? `${prev[item._id]} ${snip.text}` : snip.text,
                      }))
                    }
                    onLongPress={() => handleDeleteCustomSnippet(snip)}
                    style={[
                      styles.chip,
                      { backgroundColor: palette.goldSoft, borderColor: palette.gold },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: isDark ? palette.gold : colors.goldDark }]} numberOfLines={1}>
                      ★ {snip.title.slice(0, 24)}
                    </Text>
                  </Pressable>
                ))}
                {presets.map((preset) => (
                  <Pressable
                    key={preset}
                    onPress={() =>
                      setFeedbackMap((prev) => ({
                        ...prev,
                        [item._id]: prev[item._id] ? `${prev[item._id]} ${preset}` : preset,
                      }))
                    }
                    style={[
                      styles.chip,
                      { backgroundColor: palette.emeraldSoft, borderColor: palette.border },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: palette.emerald }]} numberOfLines={1}>
                      + {preset.slice(0, 26)}…
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>

              <TextInput
                style={[
                  styles.feedbackInput,
                  {
                    textAlign: align,
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    color: palette.text,
                  },
                ]}
                value={feedbackMap[item._id] || ''}
                onChangeText={(val) => setFeedbackMap((prev) => ({ ...prev, [item._id]: val }))}
                placeholder={t.homework.feedbackPlaceholder}
                placeholderTextColor={palette.textTertiary}
                multiline
              />

              {(feedbackMap[item._id] || '').trim().length >= 6 ? (
                <Pressable
                  onPress={() => void handleSaveCustomSnippet(item._id)}
                  disabled={Boolean(savingSnippetId)}
                  style={[
                    styles.chip,
                    {
                      alignSelf: isRTL ? 'flex-end' : 'flex-start',
                      flexDirection: rowDir,
                      gap: 5,
                      backgroundColor: palette.surface,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <BookmarkPlus size={13} color={palette.emerald} />
                  <Text style={[styles.chipText, { color: palette.emerald }]}>
                    {locale === 'ar' ? 'حفظ الملاحظة في مكتبتي الجاهزة' : 'Save to My Snippet Library'}
                  </Text>
                </Pressable>
              ) : null}

              <VoiceFeedbackRecorder
                draft={voiceMap[item._id] || null}
                onChange={(draft) => setVoiceMap((prev) => ({ ...prev, [item._id]: draft }))}
              />

              <View style={[styles.btnRow, { flexDirection: rowDir }]}>
                <PrimaryButton
                  label={t.homework.approveBtn}
                  onPress={() => void handleReview(item, 'approve')}
                  loading={isReviewing}
                  icon={<CheckCircle2 size={15} color={colors.textInverse} />}
                  style={styles.flex}
                />
                <PrimaryButton
                  label={t.homework.revisionBtn}
                  variant="danger"
                  disabled={isReviewing}
                  onPress={() => void handleReview(item, 'request-revision')}
                  icon={<RotateCcw size={15} color={colors.danger} />}
                />
              </View>
            </View>
          ) : (item.teacherFeedback || item.hasTeacherFeedbackAudio) ? (
            <View style={[styles.doneFeedback, { backgroundColor: palette.emeraldSoft }]}>
              {item.teacherFeedback ? (
                <Text style={[styles.doneFeedbackText, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                  💬 {item.teacherFeedback}
                </Text>
              ) : null}
              {item.hasTeacherFeedbackAudio ? (
                <PrimaryButton
                  label={
                    isFbLoading
                      ? t.homework.loadingAudio
                      : isFbPlaying
                        ? t.homework.stopAudio
                        : (locale === 'ar'
                            ? `سماع تعليقك الصوتي${item.teacherFeedbackDuration ? ` (${formatSeconds(item.teacherFeedbackDuration)})` : ''}`
                            : `Replay Your Voice Note${item.teacherFeedbackDuration ? ` (${formatSeconds(item.teacherFeedbackDuration)})` : ''}`)
                  }
                  variant={isFbPlaying ? 'danger' : 'ghost'}
                  loading={isFbLoading}
                  onPress={() =>
                    void playAudioTrack(fbKey, `/api/homework/tasks/${item._id}/feedback-audio`, `fb-${item._id}.m4a`)
                  }
                  icon={
                    isFbPlaying ? (
                      <Square size={14} color={colors.danger} />
                    ) : (
                      <Volume2 size={15} color={palette.emerald} />
                    )
                  }
                />
              ) : null}
            </View>
          ) : null}
        </View>
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [align, isDark, rowDir, locale, palette, playingKey, loadingAudioKey, reviewingId, analyzingTaskId, customSnippets, savingSnippetId, feedbackMap, voiceMap, selectedBatchIds, playbackRate, t]
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <IslamicHero
        title={t.homework.title}
        subtitle={t.homework.subtitle}
        isRTL={isRTL}
        compact
        rightSlot={
          <Pressable
            onPress={openCreateModal}
            style={styles.addBtn}
            accessibilityRole="button"
            accessibilityLabel={t.homework.newTaskBtn}
          >
            <Plus size={18} color={colors.emeraldDeep} />
          </Pressable>
        }
      />

      {/* Search & Filter Pills */}
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.xs }}>
        <View
          style={{
            flexDirection: rowDir,
            alignItems: 'center',
            gap: 8,
            backgroundColor: palette.surface,
            borderColor: palette.border,
            borderWidth: 1,
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
            minHeight: 42,
          }}
        >
          <Search size={16} color={palette.textTertiary} />
          <TextInput
            style={{ flex: 1, textAlign: align, color: palette.text, fontFamily: fonts.medium, fontSize: 13 }}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={locale === 'ar' ? 'ابحث باسم الطالب أو عنوان الواجب...' : 'Search by student or homework title...'}
            placeholderTextColor={palette.textTertiary}
          />
          {searchQuery ? (
            <Pressable onPress={() => setSearchQuery('')} hitSlop={6}>
              <X size={15} color={palette.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.filterBar, { flexDirection: rowDir }]}
      >
        {(
          [
            { key: 'submitted', label: t.homework.filterSubmitted },
            { key: 'pending', label: t.homework.filterPending },
            { key: 'overdue', label: locale === 'ar' ? 'متأخر' : 'Overdue' },
            { key: 'done', label: t.homework.filterDone },
            { key: 'all', label: t.homework.filterAll },
          ] as const
        ).map((item) => {
          const active = filter === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => setFilter(item.key)}
              style={[
                styles.filterPill,
                {
                  backgroundColor: active ? colors.emerald : palette.surface,
                  borderColor: active ? colors.emerald : palette.border,
                },
              ]}
            >
              <Text style={[styles.filterText, { color: active ? colors.white : palette.textSecondary }]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {submittedVisibleIds.length > 0 ? (
        <View
          style={{
            flexDirection: rowDir,
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: spacing.lg,
            paddingBottom: spacing.xs,
            gap: 8,
          }}
        >
          <Pressable
            onPress={() =>
              setSelectedBatchIds((prev) =>
                prev.length === submittedVisibleIds.length ? [] : submittedVisibleIds
              )
            }
            style={[styles.chip, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={[styles.chipText, { color: palette.emerald }]}>
              {selectedBatchIds.length === submittedVisibleIds.length
                ? (locale === 'ar' ? 'إلغاء تحديد الكل' : 'Clear All')
                : (locale === 'ar' ? `تحديد الكل (${submittedVisibleIds.length})` : `Select All (${submittedVisibleIds.length})`)}
            </Text>
          </Pressable>
          {selectedBatchIds.length > 0 ? (
            <PrimaryButton
              label={
                locale === 'ar'
                  ? `اعتماد المحدد (${selectedBatchIds.length})`
                  : `Approve Selected (${selectedBatchIds.length})`
              }
              loading={batchApproving}
              onPress={() => void handleBatchApprove()}
              icon={<CheckCircle2 size={14} color={colors.textInverse} />}
            />
          ) : null}
        </View>
      ) : null}

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {loading ? (
          <View style={styles.pad}>
            <SkeletonCard lines={3} />
            <SkeletonCard lines={3} />
          </View>
        ) : loadError ? (
          <View style={styles.pad}>
            <StateView
              mode="error"
              title={t.common.errorTitle}
              description={t.common.errorGeneric}
              actionLabel={t.common.retry}
              onAction={() => void loadData(false)}
            />
          </View>
        ) : (
          <FlatList
            data={filteredTasks}
            keyExtractor={(item) => item._id}
            renderItem={renderTask}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} tintColor={palette.emerald} />
            }
            ListEmptyComponent={
              <StateView
                mode="empty"
                title={t.homework.empty}
                actionLabel={t.homework.newTaskBtn}
                onAction={openCreateModal}
              />
            }
          />
        )}
      </KeyboardAvoidingView>

      {/* Assign New Task Modal */}
      <Modal visible={createOpen} transparent animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>{t.homework.createModalTitle}</Text>
              <Pressable onPress={() => setCreateOpen(false)} style={styles.closeBtn} accessibilityLabel={t.common.close}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.modalScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={[styles.btnRow, { flexDirection: rowDir }]}>
                <Pressable
                  onPress={() => {
                    setTargetMode('student');
                    setTargetId(students[0]?._id || '');
                  }}
                  style={[
                    styles.modeBtn,
                    {
                      backgroundColor: targetMode === 'student' ? colors.emerald : palette.surfaceAlt,
                      borderColor: targetMode === 'student' ? colors.emerald : palette.border,
                    },
                  ]}
                >
                  <Text style={[styles.modeText, { color: targetMode === 'student' ? colors.white : palette.textSecondary }]}>
                    {t.homework.targetStudent}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setTargetMode('circle');
                    setTargetId(circles[0]?._id || '');
                  }}
                  style={[
                    styles.modeBtn,
                    {
                      backgroundColor: targetMode === 'circle' ? colors.emerald : palette.surfaceAlt,
                      borderColor: targetMode === 'circle' ? colors.emerald : palette.border,
                    },
                  ]}
                >
                  <Text style={[styles.modeText, { color: targetMode === 'circle' ? colors.white : palette.textSecondary }]}>
                    {t.homework.targetCircle}
                  </Text>
                </Pressable>
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.homework.selectTarget}</Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {(targetMode === 'student' ? students : circles).map((entry) => {
                  const selected = targetId === entry._id;
                  return (
                    <Pressable
                      key={entry._id}
                      onPress={() => setTargetId(entry._id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected ? colors.emerald : palette.surfaceAlt,
                          borderColor: selected ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: selected ? colors.white : palette.textSecondary }]}>
                        {entry.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.homework.taskType}</Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {TASK_TYPES.map((tp) => {
                  const selected = taskType === tp;
                  return (
                    <Pressable
                      key={tp}
                      onPress={() => setTaskType(tp)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected ? colors.emerald : palette.surfaceAlt,
                          borderColor: selected ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: selected ? colors.white : palette.textSecondary }]}>
                        {typeLabel(tp)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? '🎮 أو اختر تحدي لعبة تفاعلية سريع:' : '🎮 Quick Interactive Game Challenge:'}
              </Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {(locale === 'ar'
                  ? ['رتّب الآية 🧩', 'الكلمة المفقودة 🔍', 'صائد التجويد ⚡', 'التحدي اليومي 🔥']
                  : ['Order the Ayah 🧩', 'Missing Word 🔍', 'Tajweed Hunter ⚡', 'Daily Challenge 🔥']
                ).map((g) => (
                  <Pressable
                    key={g}
                    onPress={() => applyGameChallengePreset(g)}
                    style={[styles.chip, { backgroundColor: palette.goldSoft, borderColor: isDark ? palette.border : colors.sand }]}
                  >
                    <Text style={[styles.chipText, { color: isDark ? palette.gold : colors.goldDark }]}>{g}</Text>
                  </Pressable>
                ))}
              </View>

              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.homework.titleLabel}</Text>
                <Pressable
                  onPress={() => setSurahModalOpen(true)}
                  style={[styles.chip, { backgroundColor: palette.emeraldSoft, borderColor: palette.border }]}
                >
                  <Text style={[styles.chipText, { color: isDark ? palette.text : colors.emeraldDark }]}>
                    {locale === 'ar' ? 'اختر سورة 📖' : 'Pick Surah 📖'}
                  </Text>
                </Pressable>
              </View>
              <TextInput
                style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={title}
                onChangeText={setTitle}
                placeholder={t.homework.titlePlaceholder}
                placeholderTextColor={palette.textTertiary}
              />

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.homework.descLabel}</Text>
              <TextInput
                style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={description}
                onChangeText={setDescription}
                multiline
                placeholder="..."
                placeholderTextColor={palette.textTertiary}
              />

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.homework.dueLabel}</Text>
              <Pressable
                onPress={() => setDuePickerOpen(true)}
                style={[styles.duePickerBtn, { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
              >
                <Calendar size={16} color={palette.emerald} />
                <Text style={[styles.duePickerText, { color: dueDate ? palette.text : palette.textTertiary }]}>
                  {dueDate || (locale === 'ar' ? 'اضغط لاختيار تاريخ التسليم (اختياري)' : 'Tap to pick due date (optional)')}
                </Text>
                {dueDate ? (
                  <Pressable onPress={() => setDueDate('')} hitSlop={8}>
                    <X size={15} color={palette.textSecondary} />
                  </Pressable>
                ) : null}
              </Pressable>

              <PrimaryButton
                label={t.homework.newTaskBtn}
                onPress={() => void handleCreateTask()}
                loading={creating}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <DateTimePickerModal
        visible={duePickerOpen}
        initialValue={dueDate ? `${dueDate}T18:00` : undefined}
        title={t.homework.dueLabel}
        isRTL={isRTL}
        onClose={() => setDuePickerOpen(false)}
        onConfirm={(val) => setDueDate(val.split('T')[0] || '')}
      />

      <SurahPickerModal
        visible={surahModalOpen}
        isRTL={isRTL}
        onClose={() => setSurahModalOpen(false)}
        onSelect={(s) => {
          setTitle(locale === 'ar' ? `حفظ ومراجعة سورة ${s.nameAr}` : `Memorize & review Surah ${s.nameEn}`);
          if (!description) {
            setDescription(
              locale === 'ar'
                ? `من آية 1 إلى ${Math.min(10, s.ayahs)} مع إتقان أحكام التجويد.`
                : `Ayah 1 to ${Math.min(10, s.ayahs)} with Tajweed mastery.`
            );
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  pad: { padding: spacing.lg, gap: spacing.md },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBar: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
    alignItems: 'center',
  },
  filterPill: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  filterText: { fontSize: 12, fontFamily: fonts.bold },
  listContent: { paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  statusBadge: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.pill },
  statusText: { fontSize: 11, fontFamily: fonts.bold },
  typeChip: { fontSize: 11, fontFamily: fonts.semiBold },
  taskTitle: { fontSize: 16, fontFamily: fonts.extraBold },
  meta: { fontSize: 12, fontFamily: fonts.medium },
  desc: { fontSize: 13, fontFamily: fonts.regular, lineHeight: 20 },
  reviewBox: {
    marginTop: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  feedbackInput: {
    minHeight: 62,
    borderRadius: radius.sm,
    borderWidth: 1,
    padding: spacing.sm,
    fontSize: 13,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
  doneFeedback: {
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.sm,
  },
  doneFeedbackText: { fontSize: 13, fontFamily: fonts.medium, lineHeight: 20 },
  btnRow: { gap: spacing.sm },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 39, 29, 0.58)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    maxHeight: '90%',
    gap: spacing.md,
  },
  modalScroll: { gap: spacing.sm, paddingBottom: spacing.xl },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  modeBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeText: { fontSize: 13, fontFamily: fonts.bold },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 74,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
  duePickerBtn: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  duePickerText: { flex: 1, fontSize: 13, fontFamily: fonts.bold },
});
