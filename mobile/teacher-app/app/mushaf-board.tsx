import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  Award,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Compass,
  Plus,
  Share2,
  Sparkles,
} from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { SITE_URL } from '../src/lib/config';
import { swrCache } from '../src/lib/cache';
import { offlineQueue } from '../src/lib/offlineQueue';
import { normalizeDigits } from '../src/lib/contracts';
import { SURAHS } from '../src/lib/surahs';
import { ActiveStudent } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { SurahPickerModal } from '../src/components/SurahPickerModal';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

type AnnotationType = 'memorization' | 'tajweed' | 'tashkeel';
type JuzStatus = 'not_started' | 'in_progress' | 'memorized' | 'mastered';

interface JuzItem {
  juzNumber: number;
  status: JuzStatus;
  certifiedByName?: string;
}

interface AnnotationItem {
  _id: string;
  surahNumber: number;
  surahName?: string;
  ayahNumber: number;
  wordText?: string;
  type: AnnotationType;
  note?: string;
  resolved?: boolean;
  createdAt?: string;
}

interface MushafProgressPayload {
  khatmahJuz: JuzItem[];
  annotations: AnnotationItem[];
  summary: {
    masteredCount: number;
    memorizedCount: number;
    completionPercent: number;
    openAnnotationsCount: number;
  };
}

const JUZ_CYCLE: JuzStatus[] = ['not_started', 'in_progress', 'memorized', 'mastered'];

function buildEmptyProgress(): MushafProgressPayload {
  return {
    khatmahJuz: Array.from({ length: 30 }).map((_, i) => ({
      juzNumber: i + 1,
      status: 'not_started',
    })),
    annotations: [],
    summary: { masteredCount: 0, memorizedCount: 0, completionPercent: 0, openAnnotationsCount: 0 },
  };
}

export default function TeacherMushafBoardScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ studentId?: string; studentName?: string }>();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [mode, setMode] = useState<'annotations' | 'khatmah'>('annotations');
  const [students, setStudents] = useState<ActiveStudent[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(true);
  const [studentsError, setStudentsError] = useState('');
  const [loadingProgress, setLoadingProgress] = useState(false);
  const [progressError, setProgressError] = useState('');
  const [hasProgressData, setHasProgressData] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState(String(params.studentId || ''));
  const [progress, setProgress] = useState<MushafProgressPayload>(buildEmptyProgress);
  const [refreshing, setRefreshing] = useState(false);
  const mountedRef = useRef(true);
  const studentsRequestRef = useRef(0);
  const loadRequestRef = useRef(0);
  const progressRequestRef = useRef(0);
  const selectedStudentIdRef = useRef(selectedStudentId);
  selectedStudentIdRef.current = selectedStudentId;
  const errorGenericRef = useRef(t.common.errorGeneric);
  errorGenericRef.current = t.common.errorGeneric;

  // Latest state owner across progress loads and mutations. Any newer load or
  // mutation invalidates older in-flight responses, so a late response for
  // student A can never render/cache under the currently selected student B.
  const beginProgressMutation = (sid: string): number | null => {
    if (!mountedRef.current || selectedStudentIdRef.current !== sid) return null;
    const token = progressRequestRef.current + 1;
    progressRequestRef.current = token;
    return token;
  };
  const isProgressOwner = (sid: string, token: number): boolean =>
    mountedRef.current
    && selectedStudentIdRef.current === sid
    && progressRequestRef.current === token;

  // Add Annotation Form
  const [surahNumber, setSurahNumber] = useState(67);
  const [surahName, setSurahName] = useState('سورة الملك');
  const [ayahNumber, setAyahNumber] = useState('1');
  const [wordText, setWordText] = useState('');
  const [noteType, setNoteType] = useState<AnnotationType>('memorization');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [surahModalOpen, setSurahModalOpen] = useState(false);
  const [pickerInitialTab, setPickerInitialTab] = useState<'surahs' | 'juz'>('surahs');
  const [issuingCertKey, setIssuingCertKey] = useState<string | null>(null);
  const [lastIssuedCert, setLastIssuedCert] = useState<{
    certificateId: string;
    label: string;
    verifyUrl: string;
  } | null>(null);

  const currentSurahMeta = SURAHS.find((s) => s.number === surahNumber) || SURAHS[66];
  const stepSurah = (delta: number) => {
    const nextNum = Math.max(1, Math.min(114, surahNumber + delta));
    const found = SURAHS.find((s) => s.number === nextNum);
    if (found) {
      void Haptics.selectionAsync().catch(() => {});
      setSurahNumber(found.number);
      setSurahName(`سورة ${found.nameAr}`);
      setAyahNumber('1');
    }
  };

  // Load students once on mount (do NOT depend on selectedStudentId!)
  const loadStudents = useCallback(async () => {
    const requestId = studentsRequestRef.current + 1;
    studentsRequestRef.current = requestId;
    const isCurrent = () => mountedRef.current && studentsRequestRef.current === requestId;
    setLoadingStudents(true);
    setStudentsError('');
    try {
      const res = await api.get<{ students?: ActiveStudent[] }>('/api/teachers/dashboard/active-students', { auth: true });
      if (!isCurrent()) return;
      const list = res.students || [];
      setStudents(list);
      setSelectedStudentId((prev) => prev || list[0]?._id || '');
    } catch (err) {
      if (!isCurrent()) return;
      setStudentsError(err instanceof Error && err.message ? err.message : errorGenericRef.current);
    } finally {
      if (isCurrent()) setLoadingStudents(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadStudents();
    return () => {
      mountedRef.current = false;
    };
  }, [loadStudents]);

  const loadStudentProgress = useCallback(async (sid: string, isRefresh = false) => {
    if (!sid) return;
    const loadId = loadRequestRef.current + 1;
    loadRequestRef.current = loadId;
    const stateToken = progressRequestRef.current + 1;
    progressRequestRef.current = stateToken;
    const isLatestForStudent = () =>
      mountedRef.current
      && loadRequestRef.current === loadId
      && selectedStudentIdRef.current === sid;
    const isStateOwner = () => isLatestForStudent() && progressRequestRef.current === stateToken;

    if (isRefresh) {
      setRefreshing(true);
    } else {
      // A fresh student load must not inherit a stale refresh spinner.
      setRefreshing(false);
      setLoadingProgress(true);
    }
    const cacheKey = `mushaf_board_${sid}`;
    if (!isRefresh) {
      setProgressError('');
      const cached = await swrCache.get<MushafProgressPayload>(cacheKey);
      if (!isLatestForStudent()) return;
      // Do not let a cache read started before an optimistic mutation overwrite it.
      if (progressRequestRef.current === stateToken) {
        if (cached?.khatmahJuz) {
          setProgress(cached);
          setHasProgressData(true);
        } else {
          // Never render the default "empty" board before a server or cache answer.
          setProgress(buildEmptyProgress());
          setHasProgressData(false);
        }
      }
    }

    try {
      const res = await api.get<MushafProgressPayload>(
        `/api/mushaf-progress/student/${encodeURIComponent(sid)}`,
        { auth: true }
      );
      if (!isStateOwner()) return;
      if (res?.khatmahJuz) {
        setProgress(res);
        setHasProgressData(true);
        setProgressError('');
        void swrCache.set(cacheKey, res);
      } else {
        setProgressError(errorGenericRef.current);
      }
    } catch (err) {
      if (!isStateOwner()) return;
      const message = err instanceof Error && err.message ? err.message : errorGenericRef.current;
      if (isRefresh) {
        Alert.alert(t.common.errorTitle, message);
      } else {
        // Cached/loaded rows remain visible; the inline error + Retry explains the failure.
        setProgressError(message);
      }
    } finally {
      // Loading flags belong to the latest load for the selected student; a
      // mutation bumping the state token must not leave pull-to-refresh stuck.
      if (isLatestForStudent()) {
        setRefreshing(false);
        setLoadingProgress(false);
      }
    }
  }, [t.common.errorGeneric, t.common.errorTitle]);

  useEffect(() => {
    if (selectedStudentId) {
      void loadStudentProgress(selectedStudentId, false);
    }
  }, [selectedStudentId, loadStudentProgress]);

  const handleAddAnnotation = async () => {
    const sid = selectedStudentId;
    if (!sid || saving) return;
    const rawAyah = Number.parseInt(normalizeDigits(ayahNumber).trim(), 10);
    if (!Number.isInteger(rawAyah) || rawAyah < 1 || rawAyah > currentSurahMeta.ayahs) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar'
          ? `رقم الآية في سورة ${currentSurahMeta.nameAr} يجب أن يكون بين 1 و${currentSurahMeta.ayahs}.`
          : `Ayah number for ${currentSurahMeta.nameEn} must be between 1 and ${currentSurahMeta.ayahs}.`
      );
      return;
    }

    const token = beginProgressMutation(sid);
    if (token === null) return;
    setSaving(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    try {
      const res = await api.post<MushafProgressPayload>(
        `/api/mushaf-progress/student/${encodeURIComponent(sid)}/annotations`,
        {
          surahNumber,
          surahName,
          ayahNumber: rawAyah,
          wordText: wordText.trim(),
          type: noteType,
          note: note.trim(),
        },
        { auth: true }
      );
      if (!isProgressOwner(sid, token)) return;
      if (res?.khatmahJuz) {
        setProgress(res);
        setProgressError('');
        setHasProgressData(true);
        void swrCache.set(`mushaf_board_${sid}`, res);
      }
      // Only clear the composer when it still belongs to the student who submitted it.
      setWordText('');
      setNote('');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      if (!mountedRef.current || selectedStudentIdRef.current !== sid) return;
      Alert.alert(
        t.common.errorTitle,
        err instanceof Error ? err.message : (locale === 'ar' ? 'تعذر حفظ علامة التصحيح على الخادم.' : 'Failed to save correction.')
      );
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const toggleResolve = async (item: AnnotationItem) => {
    const sid = selectedStudentId;
    if (!sid) return;
    const token = beginProgressMutation(sid);
    if (token === null) return;
    const prevSnapshot = progress;
    const nextResolved = !item.resolved;
    void Haptics.selectionAsync().catch(() => {});
    const updatedList = progress.annotations.map((a) =>
      a._id === item._id ? { ...a, resolved: nextResolved } : a
    );
    const nextState: MushafProgressPayload = {
      ...progress,
      annotations: updatedList,
      summary: {
        ...progress.summary,
        openAnnotationsCount: updatedList.filter((a) => !a.resolved).length,
      },
    };
    setProgress(nextState);

    try {
      const res = await api.patch<MushafProgressPayload>(
        `/api/mushaf-progress/student/${encodeURIComponent(sid)}/annotations/${encodeURIComponent(item._id)}`,
        { resolved: nextResolved },
        { auth: true }
      );
      if (!isProgressOwner(sid, token)) return;
      if (res?.khatmahJuz) {
        setProgress(res);
        setProgressError('');
        setHasProgressData(true);
        void swrCache.set(`mushaf_board_${sid}`, res);
      } else {
        setProgressError('');
        setHasProgressData(true);
        void swrCache.set(`mushaf_board_${sid}`, nextState);
      }
    } catch (err) {
      if (offlineQueue.isRetryableNetworkError(err)) {
        await offlineQueue.enqueue({
          method: 'PATCH',
          path: `/api/mushaf-progress/student/${encodeURIComponent(sid)}/annotations/${encodeURIComponent(item._id)}`,
          body: { resolved: nextResolved },
          dedupeKey: `ann:${sid}:${item._id}`,
          labelAr: `حالة ملاحظة ${item.surahName || ''}`,
          labelEn: `Annotation resolve`,
        });
        if (isProgressOwner(sid, token)) {
          setHasProgressData(true);
          void swrCache.set(`mushaf_board_${sid}`, nextState);
        }
        return;
      }
      if (!isProgressOwner(sid, token)) return;
      setProgress(prevSnapshot);
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const cycleJuzStatus = async (juz: JuzItem) => {
    const sid = selectedStudentId;
    if (!sid) return;
    const token = beginProgressMutation(sid);
    if (token === null) return;
    const prevSnapshot = progress;
    const currentIdx = JUZ_CYCLE.indexOf(juz.status);
    const nextStatus = JUZ_CYCLE[(currentIdx + 1) % JUZ_CYCLE.length];
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    const updatedJuz = progress.khatmahJuz.map((j) =>
      j.juzNumber === juz.juzNumber ? { ...j, status: nextStatus } : j
    );
    const memorizedCount = updatedJuz.filter((j) => j.status === 'memorized' || j.status === 'mastered').length;
    const masteredCount = updatedJuz.filter((j) => j.status === 'mastered').length;
    const nextState: MushafProgressPayload = {
      ...progress,
      khatmahJuz: updatedJuz,
      summary: {
        ...progress.summary,
        memorizedCount,
        masteredCount,
        completionPercent: Math.round((memorizedCount / 30) * 100),
      },
    };
    setProgress(nextState);

    try {
      const res = await api.put<MushafProgressPayload>(
        `/api/mushaf-progress/student/${encodeURIComponent(sid)}/khatmah/${juz.juzNumber}`,
        { status: nextStatus },
        { auth: true }
      );
      if (!isProgressOwner(sid, token)) return;
      if (res?.khatmahJuz) {
        setProgress(res);
        setProgressError('');
        setHasProgressData(true);
        void swrCache.set(`mushaf_board_${sid}`, res);
      } else {
        setProgressError('');
        setHasProgressData(true);
        void swrCache.set(`mushaf_board_${sid}`, nextState);
      }
    } catch (err) {
      if (offlineQueue.isRetryableNetworkError(err)) {
        await offlineQueue.enqueue({
          method: 'PUT',
          path: `/api/mushaf-progress/student/${encodeURIComponent(sid)}/khatmah/${juz.juzNumber}`,
          body: { status: nextStatus },
          dedupeKey: `khatmah:${sid}:${juz.juzNumber}`,
          labelAr: `حالة الجزء ${juz.juzNumber}`,
          labelEn: `Juz ${juz.juzNumber} status`,
        });
        if (isProgressOwner(sid, token)) {
          setHasProgressData(true);
          void swrCache.set(`mushaf_board_${sid}`, nextState);
        }
        return;
      }
      if (!isProgressOwner(sid, token)) return;
      setProgress(prevSnapshot);
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const issueQuranCertificate = async (kind: 'quran_juz' | 'quran_khatmah', juzNumber?: number) => {
    if (!selectedStudentId || issuingCertKey) return;
    const key = kind === 'quran_khatmah' ? 'khatmah' : `juz_${juzNumber}`;
    setIssuingCertKey(key);
    try {
      const res = await api.post<{
        alreadyIssued?: boolean;
        verifyPath?: string;
        verifyUrl?: string;
        certificate?: { certificateId?: string; quranMilestone?: { titleAr?: string; titleEn?: string } };
      }>(
        '/api/certificates/quran/issue',
        {
          studentId: selectedStudentId,
          kind,
          ...(kind === 'quran_juz' ? { juzNumber } : {}),
        },
        { auth: true }
      );
      const certId = String(res?.certificate?.certificateId || '');
      const verifyUrl = `${SITE_URL}${res?.verifyPath || res?.verifyUrl || `/verify-certificate/${encodeURIComponent(certId)}`}`;
      const label = isRTL
        ? (res?.certificate?.quranMilestone?.titleAr || (kind === 'quran_khatmah' ? 'شهادة الختمة الكاملة' : `شهادة الجزء ${juzNumber}`))
        : (res?.certificate?.quranMilestone?.titleEn || (kind === 'quran_khatmah' ? 'Full Khatmah Certificate' : `Juz ${juzNumber} Certificate`));
      setLastIssuedCert({ certificateId: certId, label, verifyUrl });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Alert.alert(
        isRTL
          ? (res?.alreadyIssued ? 'الشهادة مُصدرة مسبقاً ✓' : 'تم إصدار الشهادة المعتمدة 🏅')
          : (res?.alreadyIssued ? 'Certificate Already Issued ✓' : 'Verified Certificate Issued 🏅'),
        isRTL
          ? `${label}\nرقم التحقق: ${certId}\nتم إرسال إشعار تلقائي للطالب وولي الأمر.`
          : `${label}\nID: ${certId}\nStudent and guardian have been notified.`,
        [
          { text: isRTL ? 'حسناً' : 'Done', style: 'cancel' },
          {
            text: isRTL ? 'مشاركة الرابط' : 'Share Link',
            onPress: () => {
              void Share.share({
                message: isRTL
                  ? `🏅 ${label}\nرقم الشهادة: ${certId}\nرابط التحقق الرسمي:\n${verifyUrl}`
                  : `🏅 ${label}\nCertificate ID: ${certId}\nVerify here:\n${verifyUrl}`,
                url: verifyUrl,
              }).catch(() => {});
            },
          },
        ]
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setIssuingCertKey(null);
    }
  };

  const typeMeta = (tp: AnnotationType) => {
    if (tp === 'memorization') return { label: isRTL ? '🔴 خطأ حفظ' : '🔴 Hifz', bg: isDark ? '#3A1717' : colors.dangerSoft, color: isDark ? '#FCA5A5' : colors.danger };
    if (tp === 'tajweed') return { label: isRTL ? '🟢 تجويد' : '🟢 Tajweed', bg: isDark ? '#0E3629' : colors.emeraldSoft, color: isDark ? '#6EE7B7' : colors.emerald };
    return { label: isRTL ? '🟡 تشكيل' : '🟡 Tashkeel', bg: isDark ? '#36230F' : colors.warningSoft, color: isDark ? '#FDBA74' : colors.warning };
  };

  const juzColors = (st: JuzStatus) => {
    if (st === 'mastered') return { bg: colors.emerald, border: colors.gold, text: colors.white, tag: '🏆' };
    if (st === 'memorized') return { bg: palette.emeraldSoft, border: palette.emerald, text: isDark ? palette.text : colors.emeraldDark, tag: '✓' };
    if (st === 'in_progress') return { bg: palette.goldSoft, border: palette.gold, text: isDark ? palette.gold : colors.goldDark, tag: '◐' };
    return { bg: palette.surfaceAlt, border: palette.border, text: palette.textSecondary, tag: '' };
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={isRTL ? 'مصحف التصحيح وخريطة الختمة' : 'Mushaf Board & Khatmah Map'}
        subtitle={isRTL ? 'سجّل أخطاء الحفظ والتجويد بالألوان واعتمد أجزاء الختمة الـ 30' : 'Color-coded corrections & 30-Juz mastery tracker'}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadStudentProgress(selectedStudentId, true)}
              tintColor={palette.emerald}
            />
          }
        >
          {loadingStudents ? (
            <>
              <SkeletonCard lines={2} />
              <SkeletonCard lines={3} />
            </>
          ) : studentsError && students.length === 0 && !selectedStudentId ? (
            <StateView
              mode="error"
              title={isRTL ? 'تعذر تحميل قائمة الطلاب' : 'Could not load students'}
              description={studentsError}
              actionLabel={t.common.retry}
              onAction={() => void loadStudents()}
            />
          ) : students.length === 0 && !selectedStudentId ? (
            <StateView
              mode="empty"
              title={t.students.emptyStudents}
              description={isRTL ? 'عند ارتباط طلاب بحصصك ستتمكن من تدوين ملاحظات المصحف واعتماد أجزاء الختمة.' : 'Assigned students will appear here.'}
            />
          ) : (
            <>
              {studentsError && students.length === 0 ? (
                <StateView
                  mode="error"
                  title={isRTL ? 'تعذر تحميل قائمة الطلاب' : 'Could not load students'}
                  description={studentsError}
                  actionLabel={t.common.retry}
                  onAction={() => void loadStudents()}
                />
              ) : null}
              {/* Student selector */}
              {students.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, { flexDirection: rowDir }]}>
                  {students.map((st) => {
                    const active = selectedStudentId === st._id;
                    return (
                      <Pressable
                        key={st._id}
                        onPress={() => setSelectedStudentId(st._id)}
                        style={[
                          styles.studentChip,
                          {
                            backgroundColor: active ? colors.emerald : palette.surface,
                            borderColor: active ? colors.emerald : palette.border,
                          },
                        ]}
                      >
                        <Text style={[styles.studentChipText, { color: active ? colors.white : palette.textSecondary }]}>
                          {st.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {/* Mode Toggle */}
              {loadingProgress || (progressError && !hasProgressData) ? null : (
              <View style={[styles.segBar, { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Pressable
                  onPress={() => setMode('annotations')}
                  style={[styles.segBtn, mode === 'annotations' && styles.segBtnActive]}
                >
                  <Text style={[styles.segText, { color: mode === 'annotations' ? colors.white : palette.textSecondary }]}>
                    {isRTL ? `مصحف التصحيح (${progress.summary.openAnnotationsCount})` : `Corrections (${progress.summary.openAnnotationsCount})`}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setMode('khatmah')}
                  style={[styles.segBtn, mode === 'khatmah' && styles.segBtnActive]}
                >
                  <Text style={[styles.segText, { color: mode === 'khatmah' ? colors.white : palette.textSecondary }]}>
                    {isRTL ? `خريطة الختمة (${progress.summary.memorizedCount}/30)` : `Khatmah (${progress.summary.memorizedCount}/30)`}
                  </Text>
                </Pressable>
              </View>
              )}

              {progressError && hasProgressData ? (
                <StateView
                  mode="error"
                  title={isRTL ? 'تعذر تحديث سجل المصحف' : 'Could not refresh mushaf progress'}
                  description={`${progressError} ${isRTL ? '— تُعرض آخر بيانات محفوظة.' : '— showing the last saved data.'}`}
                  actionLabel={t.common.retry}
                  onAction={() => void loadStudentProgress(selectedStudentId, false)}
                />
              ) : null}
              {loadingProgress ? (
                <SkeletonCard lines={3} />
              ) : progressError && !hasProgressData ? (
                <StateView
                  mode="error"
                  title={isRTL ? 'تعذر تحميل سجل المصحف' : 'Could not load mushaf progress'}
                  description={progressError}
                  actionLabel={t.common.retry}
                  onAction={() => void loadStudentProgress(selectedStudentId, false)}
                />
              ) : mode === 'annotations' ? (
                <>
                  {/* Quick Add Color-Coded Correction */}
                  <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <View style={[styles.rowBetween, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
                      <Text style={[styles.sectionTitle, { color: palette.text }]}>
                        {isRTL ? 'إضافة علامة تصحيح على المصحف' : 'Add Mushaf Correction'}
                      </Text>
                      <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Pressable
                          onPress={() => stepSurah(-1)}
                          disabled={surahNumber <= 1}
                          style={[styles.surahBtn, { backgroundColor: palette.emeraldSoft }, surahNumber <= 1 && { opacity: 0.4 }]}
                          accessibilityLabel={isRTL ? 'السورة السابقة' : 'Previous Surah'}
                        >
                          {isRTL ? <ChevronRight size={14} color={palette.emerald} /> : <ChevronLeft size={14} color={palette.emerald} />}
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setPickerInitialTab('surahs');
                            setSurahModalOpen(true);
                          }}
                          style={[styles.surahBtn, { backgroundColor: palette.emeraldSoft }]}
                        >
                          <BookOpen size={14} color={palette.emerald} />
                          <Text style={[styles.surahBtnText, { color: isDark ? palette.text : colors.emeraldDark }]}>{surahName} ▾</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => stepSurah(1)}
                          disabled={surahNumber >= 114}
                          style={[styles.surahBtn, { backgroundColor: palette.emeraldSoft }, surahNumber >= 114 && { opacity: 0.4 }]}
                          accessibilityLabel={isRTL ? 'السورة التالية' : 'Next Surah'}
                        >
                          {isRTL ? <ChevronLeft size={14} color={palette.emerald} /> : <ChevronRight size={14} color={palette.emerald} />}
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setPickerInitialTab('juz');
                            setSurahModalOpen(true);
                          }}
                          style={[styles.surahBtn, { backgroundColor: palette.goldSoft }]}
                        >
                          <Compass size={13} color={isDark ? palette.gold : colors.goldDark} />
                          <Text style={[styles.surahBtnText, { color: isDark ? palette.gold : colors.goldDark }]}>
                            {isRTL ? `الجزء ${currentSurahMeta.juz} ▾` : `Juz ${currentSurahMeta.juz} ▾`}
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                      {(['memorization', 'tajweed', 'tashkeel'] as const).map((tp) => {
                        const meta = typeMeta(tp);
                        const active = noteType === tp;
                        return (
                          <Pressable
                            key={tp}
                            onPress={() => setNoteType(tp)}
                            style={[
                              styles.typeChip,
                              { backgroundColor: active ? colors.emerald : meta.bg, borderColor: active ? colors.emerald : meta.color },
                            ]}
                          >
                            <Text style={[styles.typeChipText, { color: active ? colors.white : meta.color }]}>
                              {meta.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <View style={[styles.twoCol, { flexDirection: rowDir }]}>
                      <View style={styles.ayahBox}>
                        <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                          {isRTL ? `الآية (1-${currentSurahMeta.ayahs})` : `Ayah (1-${currentSurahMeta.ayahs})`}
                        </Text>
                        <TextInput
                          style={[styles.input, { textAlign: 'center', backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                          value={ayahNumber}
                          onChangeText={setAyahNumber}
                          keyboardType="number-pad"
                        />
                      </View>
                      <View style={styles.flex}>
                        <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                          {isRTL ? 'الكلمة أو الموضع' : 'Word / Phrase'}
                        </Text>
                        <TextInput
                          style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                          value={wordText}
                          onChangeText={setWordText}
                          placeholder={isRTL ? 'مثال: مِن تَفَاوُتٍ' : 'e.g. min tafawut'}
                          placeholderTextColor={palette.textTertiary}
                        />
                      </View>
                    </View>

                    <TextInput
                      style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                      value={note}
                      onChangeText={setNote}
                      placeholder={isRTL ? 'ملاحظة التصحيح (مثال: أطل الغنة حركتين)...' : 'Correction note...'}
                      placeholderTextColor={palette.textTertiary}
                    />

                    <PrimaryButton
                      label={isRTL ? 'تثبيت العلامة على مصحف الطالب' : 'Pin Correction on Mushaf'}
                      loading={saving}
                      onPress={() => void handleAddAnnotation()}
                      icon={<Plus size={16} color={colors.textInverse} />}
                    />
                  </View>

                  {/* Existing Annotations */}
                  <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                      {isRTL ? 'سجل مواضع المراجعة والتصحيح' : 'Student Review Heatmap'}
                    </Text>
                    {progress.annotations.length === 0 ? (
                      <Text style={[styles.emptyText, { textAlign: align, color: palette.textSecondary }]}>
                        {isRTL ? 'لا توجد ملاحظات مسجلة لهذا الطالب بعد — أضف أول علامة بالأعلى.' : 'No corrections pinned yet.'}
                      </Text>
                    ) : (
                      progress.annotations.map((ann) => {
                        const meta = typeMeta(ann.type);
                        return (
                          <View
                            key={ann._id}
                            style={[
                              styles.annRow,
                              { backgroundColor: palette.surfaceAlt, borderColor: ann.resolved ? palette.emerald : meta.color },
                              ann.resolved && styles.annResolved,
                            ]}
                          >
                            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                              <View style={[styles.smallTag, { backgroundColor: meta.bg }]}>
                                <Text style={[styles.smallTagText, { color: meta.color }]}>{meta.label}</Text>
                              </View>
                              <Text style={[styles.annLoc, { color: palette.text }]}>
                                {ann.surahName || `سورة ${ann.surahNumber}`} • {isRTL ? `آية ${ann.ayahNumber}` : `Ayah ${ann.ayahNumber}`}
                              </Text>
                            </View>
                            {ann.wordText ? (
                              <Text style={[styles.annWord, { textAlign: align, color: isDark ? palette.gold : colors.emeraldDark }]}>
                                ﴿ {ann.wordText} ﴾
                              </Text>
                            ) : null}
                            {ann.note ? (
                              <Text style={[styles.annNote, { textAlign: align, color: palette.textSecondary }]}>{ann.note}</Text>
                            ) : null}
                            <Pressable
                              onPress={() => void toggleResolve(ann)}
                              style={[
                                styles.resolveBtn,
                                {
                                  alignSelf: isRTL ? 'flex-end' : 'flex-start',
                                  flexDirection: rowDir,
                                  backgroundColor: ann.resolved ? palette.emeraldSoft : palette.goldSoft,
                                },
                              ]}
                            >
                              {ann.resolved ? (
                                <CheckCircle2 size={15} color={palette.emerald} />
                              ) : (
                                <CircleDot size={15} color={isDark ? palette.gold : colors.goldDark} />
                              )}
                              <Text
                                style={[
                                  styles.resolveText,
                                  { color: ann.resolved ? palette.emerald : (isDark ? palette.gold : colors.goldDark) },
                                ]}
                              >
                                {ann.resolved
                                  ? (isRTL ? 'تم الإتقان والمراجعة ✓' : 'Mastered ✓')
                                  : (isRTL ? 'تحديد كـ «تم الإتقان»' : 'Mark as Mastered')}
                              </Text>
                            </Pressable>
                          </View>
                        );
                      })
                    )}
                  </View>
                </>
              ) : (
                /* 30-Juz Visual Khatmah Grid */
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                    <Text style={[styles.sectionTitle, { color: palette.text }]}>
                      {isRTL ? 'خريطة الختمة التفاعلية (30 جزءاً)' : '30-Juz Interactive Khatmah'}
                    </Text>
                    <View style={[styles.pctBadge, { backgroundColor: palette.goldSoft }]}>
                      <Sparkles size={13} color={isDark ? palette.gold : colors.goldDark} />
                      <Text style={[styles.pctText, { color: isDark ? palette.gold : colors.goldDark }]}>
                        {progress.summary.completionPercent}%
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.legendText, { textAlign: align, color: palette.textSecondary }]}>
                    {isRTL
                      ? 'اضغط على أي جزء لتحديث حالته: لم يبدأ ← ◐ قيد الحفظ ← ✓ محفوظ ← 🏆 متقن ومُجاز'
                      : 'Tap any Juz to cycle: Not started → In progress → Memorized → Mastered 🏆'}
                  </Text>

                  <View style={styles.juzGrid}>
                    {progress.khatmahJuz.map((juz) => {
                      const jc = juzColors(juz.status);
                      return (
                        <Pressable
                          key={juz.juzNumber}
                          onPress={() => void cycleJuzStatus(juz)}
                          style={[styles.juzTile, { backgroundColor: jc.bg, borderColor: jc.border }]}
                          accessibilityRole="button"
                          accessibilityLabel={isRTL ? `الجزء ${juz.juzNumber}` : `Juz ${juz.juzNumber}`}
                        >
                          <Text style={[styles.juzNum, { color: jc.text }]}>{juz.juzNumber}</Text>
                          <Text style={[styles.juzSub, { color: jc.text }]}>
                            {jc.tag || (isRTL ? 'جزء' : 'Juz')}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {/* Wave 10A: Verified Quran Certificates (QR) */}
                  <View style={[styles.certPanel, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                    <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                      <View style={[styles.certTitleRow, { flexDirection: rowDir }]}>
                        <Award size={16} color={isDark ? palette.gold : colors.goldDark} />
                        <Text style={[styles.sectionTitle, { color: palette.text }]}>
                          {isRTL ? 'إصدار شهادة إتقان معتمدة (QR)' : 'Issue Verified Quran Certificate (QR)'}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.legendText, { textAlign: align, color: palette.textSecondary }]}>
                      {isRTL
                        ? 'أصدر شهادة رسمية برمز QR ورابط تحقق فوري لأي جزء مُتقَن أو للختمة الكاملة، ويصل إشعارها فوراً للطالب وولي الأمر.'
                        : 'Issue an official QR-verified certificate for any mastered Juz or full Khatmah; student & guardian are notified instantly.'}
                    </Text>

                    {progress.khatmahJuz.some((j) => j.status === 'mastered') ? (
                      <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                        {progress.khatmahJuz
                          .filter((j) => j.status === 'mastered')
                          .map((j) => {
                            const busy = issuingCertKey === `juz_${j.juzNumber}`;
                            return (
                              <Pressable
                                key={`cert-juz-${j.juzNumber}`}
                                disabled={Boolean(issuingCertKey)}
                                onPress={() => void issueQuranCertificate('quran_juz', j.juzNumber)}
                                style={[
                                  styles.certPill,
                                  { backgroundColor: palette.emeraldSoft, borderColor: palette.emerald },
                                  busy && { opacity: 0.6 },
                                ]}
                              >
                                <Award size={13} color={palette.emerald} />
                                <Text style={[styles.certPillText, { color: palette.emerald }]}>
                                  {busy
                                    ? (isRTL ? 'جارٍ الإصدار...' : 'Issuing...')
                                    : (isRTL ? `شهادة الجزء ${j.juzNumber}` : `Cert: Juz ${j.juzNumber}`)}
                                </Text>
                              </Pressable>
                            );
                          })}
                      </View>
                    ) : (
                      <Text style={[styles.legendText, { textAlign: align, color: palette.textTertiary }]}>
                        {isRTL
                          ? 'اضغط على أي جزء في الخريطة حتى يصل لحالة «🏆 متقن» ليظهر زر شهادته هنا فوراً.'
                          : 'Mark any Juz as "🏆 Mastered" above to unlock its 1-tap certificate button.'}
                      </Text>
                    )}

                    <PrimaryButton
                      label={
                        issuingCertKey === 'khatmah'
                          ? (isRTL ? 'جارٍ إصدار شهادة الختمة...' : 'Issuing Khatmah Certificate...')
                          : (isRTL
                              ? `إصدار شهادة الختمة الكاملة (${progress.summary.masteredCount}/30 متقن)`
                              : `Issue Full Khatmah Certificate (${progress.summary.masteredCount}/30 mastered)`)
                      }
                      loading={issuingCertKey === 'khatmah'}
                      disabled={Boolean(issuingCertKey)}
                      onPress={() => {
                        if (progress.summary.masteredCount < 30) {
                          Alert.alert(
                            isRTL ? 'تأكيد شهادة الختمة الكاملة' : 'Confirm Full Khatmah Certificate',
                            isRTL
                              ? `عدد الأجزاء المُتقنة المسجّلة حالياً ${progress.summary.masteredCount} من 30. هل تؤكد إصدار شهادة الختمة الكاملة للطالب؟`
                              : `Currently ${progress.summary.masteredCount}/30 Juz are marked mastered. Confirm issuing the full Khatmah certificate?`,
                            [
                              { text: isRTL ? 'إلغاء' : 'Cancel', style: 'cancel' },
                              {
                                text: isRTL ? 'إصدار الشهادة' : 'Issue Certificate',
                                onPress: () => void issueQuranCertificate('quran_khatmah'),
                              },
                            ]
                          );
                          return;
                        }
                        void issueQuranCertificate('quran_khatmah');
                      }}
                      icon={<Award size={16} color={colors.textInverse} />}
                    />

                    {lastIssuedCert ? (
                      <View style={[styles.lastCertBox, { backgroundColor: palette.surface, borderColor: palette.gold }]}>
                        <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.lastCertTitle, { textAlign: align, color: palette.text }]}>
                              {lastIssuedCert.label}
                            </Text>
                            <Text style={[styles.lastCertCode, { textAlign: align, color: palette.emerald }]}>
                              {lastIssuedCert.certificateId}
                            </Text>
                          </View>
                          <Pressable
                            onPress={() =>
                              void Share.share({
                                message: `${lastIssuedCert.label}\n${lastIssuedCert.certificateId}\n${lastIssuedCert.verifyUrl}`,
                                url: lastIssuedCert.verifyUrl,
                              }).catch(() => {})
                            }
                            style={[styles.surahBtn, { backgroundColor: palette.goldSoft }]}
                          >
                            <Share2 size={14} color={isDark ? palette.gold : colors.goldDark} />
                            <Text style={[styles.surahBtnText, { color: isDark ? palette.gold : colors.goldDark }]}>
                              {isRTL ? 'مشاركة' : 'Share'}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>
                </View>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <SurahPickerModal
        visible={surahModalOpen}
        isRTL={isRTL}
        initialTab={pickerInitialTab}
        onClose={() => setSurahModalOpen(false)}
        onSelect={(s) => {
          setSurahNumber(s.number);
          setSurahName(`سورة ${s.nameAr}`);
          setAyahNumber('1');
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  chipRow: { gap: spacing.xs, flexWrap: 'wrap' },
  studentChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  studentChipText: { fontSize: 13, fontFamily: fonts.bold },
  segBar: { flexDirection: 'row', borderRadius: radius.md, borderWidth: 1, padding: 4, gap: 4 },
  segBtn: { flex: 1, minHeight: 42, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  segBtnActive: { backgroundColor: colors.emerald },
  segText: { fontSize: 13, fontFamily: fonts.bold },
  card: { borderRadius: radius.lg, borderWidth: 1, padding: spacing.lg, gap: spacing.md, ...shadows.card },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sectionTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  surahBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  surahBtnText: { fontSize: 12, fontFamily: fonts.bold },
  typeChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  typeChipText: { fontSize: 12, fontFamily: fonts.bold },
  twoCol: { gap: spacing.sm },
  ayahBox: { width: 108 },
  label: { fontSize: 12, fontFamily: fonts.bold, marginBottom: 4 },
  input: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  emptyText: { fontSize: 13, fontFamily: fonts.medium, lineHeight: 21 },
  annRow: { borderRadius: radius.md, borderWidth: 1.2, padding: spacing.md, gap: 6 },
  annResolved: { opacity: 0.7 },
  smallTag: { paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill },
  smallTagText: { fontSize: 11, fontFamily: fonts.bold },
  annLoc: { fontSize: 12, fontFamily: fonts.bold },
  annWord: { fontSize: 18, fontFamily: fonts.quranBold },
  annNote: { fontSize: 13, fontFamily: fonts.medium, lineHeight: 20 },
  resolveBtn: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  resolveText: { fontSize: 11, fontFamily: fonts.bold },
  pctBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  pctText: { fontSize: 13, fontFamily: fonts.extraBold },
  legendText: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
  juzGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, justifyContent: 'center' },
  juzTile: {
    width: '18%',
    minWidth: 54,
    aspectRatio: 1,
    borderRadius: radius.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  juzNum: { fontSize: 16, fontFamily: fonts.extraBold },
  juzSub: { fontSize: 10, fontFamily: fonts.bold },
  certPanel: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  certTitleRow: { alignItems: 'center', gap: 6 },
  certPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  certPillText: { fontSize: 12, fontFamily: fonts.bold },
  lastCertBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
  },
  lastCertTitle: { fontSize: 12, fontFamily: fonts.bold },
  lastCertCode: { fontSize: 12, fontFamily: fonts.extraBold, marginTop: 2 },
});
