import React, { useCallback, useMemo, useRef, useState } from 'react';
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
import { useFocusEffect, useRouter } from 'expo-router';
import {
  BookOpen,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Edit3,
  MessageCircle,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { normalizeArabicSearch, pickPreferredCircleQueueSession } from '../../src/lib/contracts';
import { formatDateTime, toLocalDateTimeInput } from '../../src/lib/formatters';
import { ActiveStudent, TeacherCircle, TeacherSession } from '../../src/types/teacher';
import { DateTimePickerModal } from '../../src/components/DateTimePickerModal';
import { RecurringSeriesModal } from '../../src/components/RecurringSeriesModal';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { SkeletonCard } from '../../src/components/SkeletonCard';
import { StateView } from '../../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

export default function TeacherStudentsScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const [tab, setTab] = useState<'students' | 'circles'>('students');
  const [searchQuery, setSearchQuery] = useState('');
  const [studentFilter, setStudentFilter] = useState<'all' | 'to_review' | 'children' | 'upcoming'>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [students, setStudents] = useState<ActiveStudent[]>([]);
  const [circles, setCircles] = useState<TeacherCircle[]>([]);
  const [openingChatKey, setOpeningChatKey] = useState('');
  const [openingQueueKey, setOpeningQueueKey] = useState('');
  const loadedOnceRef = useRef(false);

  // Schedule Group Circle Session modal
  const [circleModal, setCircleModal] = useState<TeacherCircle | null>(null);
  const [scheduledAt, setScheduledAt] = useState('');
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [duration, setDuration] = useState('60');
  const [notes, setNotes] = useState('');
  const [savingSession, setSavingSession] = useState(false);

  // Edit Circle Metadata modal (wired to PUT /api/circles/:id)
  const [editCircleModal, setEditCircleModal] = useState<TeacherCircle | null>(null);
  const [editCircleName, setEditCircleName] = useState('');
  const [editCircleSurah, setEditCircleSurah] = useState('');
  const [editCircleNotes, setEditCircleNotes] = useState('');
  const [savingCircleEdit, setSavingCircleEdit] = useState(false);
  const [recurringStudent, setRecurringStudent] = useState<ActiveStudent | null>(null);

  const filteredStudents = useMemo(() => {
    const normQ = normalizeArabicSearch(searchQuery);
    return students.filter((s) => {
      if (studentFilter === 'to_review' && !(s.submittedHomework && s.submittedHomework > 0)) return false;
      if (studentFilter === 'children' && !s.isManagedChild) return false;
      if (studentFilter === 'upcoming' && !s.nextSession?.scheduledAt) return false;
      if (!normQ) return true;
      const hay = normalizeArabicSearch(`${s.name || ''} ${s.guardian?.name || ''}`);
      return hay.includes(normQ);
    });
  }, [students, searchQuery, studentFilter]);

  const submitCircleEdit = async () => {
    if (!editCircleModal || savingCircleEdit) return;
    setSavingCircleEdit(true);
    try {
      await api.put(
        `/api/circles/${encodeURIComponent(editCircleModal._id)}`,
        {
          ...(editCircleName.trim() ? { name: editCircleName.trim() } : {}),
          currentSurah: editCircleSurah.trim(),
          notes: editCircleNotes.trim(),
        },
        { auth: true }
      );
      setEditCircleModal(null);
      await loadData(true);
      Alert.alert(
        locale === 'ar' ? 'تم التحديث' : 'Updated',
        locale === 'ar' ? 'تم حفظ بيانات الحلقة بنجاح.' : 'Circle details updated.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingCircleEdit(false);
    }
  };

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else if (!loadedOnceRef.current) setLoading(true);
    setLoadError(false);

    try {
      const [studRes, circRes] = await Promise.all([
        api.get<{ students?: ActiveStudent[] }>('/api/teachers/dashboard/active-students', { auth: true }),
        api.get<{ circles?: TeacherCircle[] }>('/api/teachers/dashboard/circles', { auth: true }),
      ]);
      setStudents(studRes.students || []);
      setCircles(circRes.circles || []);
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

  const openChatWith = async (student: ActiveStudent, target: 'student' | 'guardian') => {
    const key = `${student._id}:${target}`;
    if (openingChatKey) return;
    setOpeningChatKey(key);
    try {
      const body =
        target === 'guardian' && student.guardian?.userId
          ? {
              type: 'guardian_teacher',
              studentId: student._id,
              guardianUserId: student.guardian.userId,
            }
          : {
              type: 'direct',
              studentId: student._id,
            };
      const res = await api.post<{ conversationId?: string }>('/api/chat/conversations/open', body, { auth: true });
      if (res?.conversationId) {
        router.push(`/chat/${encodeURIComponent(res.conversationId)}` as never);
      }
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setOpeningChatKey('');
    }
  };

  const submitCircleSession = async () => {
    if (!circleModal || savingSession) return;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(scheduledAt.trim())) {
      Alert.alert(t.common.errorTitle, t.sessions.rescheduleHint);
      return;
    }
    setSavingSession(true);
    try {
      await api.post(
        '/api/sessions/group-circle',
        {
          circleId: circleModal._id,
          scheduledAt: scheduledAt.trim(),
          timezone: circleModal.timezone || 'Africa/Cairo',
          duration: Number(duration || circleModal.durationMaxMinutes || 60),
          notes: notes.trim(),
        },
        { auth: true }
      );
      setCircleModal(null);
      setNotes('');
      Alert.alert(
        locale === 'ar' ? 'تمت الجدولة' : 'Scheduled',
        locale === 'ar'
          ? 'تم جدولة حصة الحلقة الجماعية وإشعار الطلاب بنجاح.'
          : 'Group circle session scheduled and students notified.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingSession(false);
    }
  };

  const renderStudent = useCallback(
    ({ item }: { item: ActiveStudent }) => {
      const initial = (item.name || 'ط').trim().charAt(0).toUpperCase();
      const pendingHw = item.pendingHomework ?? item.pendingTasks ?? 0;
      const submittedHw = item.submittedHomework ?? 0;

      return (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Pressable
            onPress={() => router.push(`/student/${encodeURIComponent(item._id)}`)}
            style={({ pressed }) => [styles.row, { flexDirection: rowDir }, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initial}</Text>
            </View>
            <View style={styles.flex}>
              <View style={[styles.nameRow, { flexDirection: rowDir }]}>
                <Text style={[styles.name, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                  {item.name}
                </Text>
                {item.isManagedChild ? (
                  <View style={[styles.kidBadge, { backgroundColor: palette.goldSoft }]}>
                    <Shield size={11} color={isDark ? palette.gold : colors.goldDark} />
                    <Text style={[styles.kidBadgeText, { color: isDark ? palette.gold : colors.goldDark }]}>
                      {locale === 'ar' ? 'طفل' : 'Child'}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.meta, { textAlign: align, color: palette.textSecondary }]}>
                {item.completedSessions ?? 0} {t.students.sessionsCompleted}
                {submittedHw > 0
                  ? ` • 🎙️ ${submittedHw} ${locale === 'ar' ? 'بانتظار التصحيح' : 'to review'}`
                  : ''}
                {pendingHw > 0 ? ` • ${pendingHw} ${t.students.pendingTasks}` : ''}
              </Text>
              {item.nextSession?.scheduledAt ? (
                <Text style={[styles.nextLine, { textAlign: align, color: palette.emerald }]}>
                  🗓️ {formatDateTime(item.nextSession.scheduledAt, locale)}
                </Text>
              ) : null}
            </View>
            <Chevron size={18} color={palette.textTertiary} />
          </Pressable>

          {/* Direct Student & Guardian Chat Shortcuts (T08 Family-First) */}
          <View style={[styles.quickRow, { flexDirection: rowDir }]}>
            <Pressable
              onPress={() => void openChatWith(item, 'student')}
              disabled={Boolean(openingChatKey)}
              style={[styles.quickChip, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}
              accessibilityRole="button"
            >
              <MessageCircle size={13} color={palette.emerald} />
              <Text style={[styles.quickChipText, { color: isDark ? palette.text : colors.emeraldDark }]}>
                {locale === 'ar' ? 'مراسلة الطالب' : 'Chat Student'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setRecurringStudent(item)}
              style={[styles.quickChip, { flexDirection: rowDir, backgroundColor: palette.surfaceAlt }]}
              accessibilityRole="button"
            >
              <CalendarPlus size={13} color={palette.emerald} />
              <Text style={[styles.quickChipText, { color: palette.text }]}>
                {locale === 'ar' ? 'جدول ثابت' : 'Weekly Plan'}
              </Text>
            </Pressable>
            {item.guardian?.userId ? (
              <Pressable
                onPress={() => void openChatWith(item, 'guardian')}
                disabled={Boolean(openingChatKey)}
                style={[styles.quickChip, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}
                accessibilityRole="button"
              >
                <Shield size={13} color={isDark ? palette.gold : colors.goldDark} />
                <Text style={[styles.quickChipText, { color: isDark ? palette.gold : colors.goldDark }]}>
                  {locale === 'ar' ? `ولي الأمر: ${item.guardian.name}` : `Parent: ${item.guardian.name}`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [align, isDark, locale, openingChatKey, palette, rowDir, router, t.students.pendingTasks, t.students.sessionsCompleted, Chevron]
  );

  const renderCircle = useCallback(
    ({ item }: { item: TeacherCircle }) => {
      const canSchedule = !item.status || ['active', 'full'].includes(item.status);
      return (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.row, { flexDirection: rowDir }]}>
            <View style={[styles.avatar, { backgroundColor: palette.emeraldSoft }]}>
              <Users size={20} color={palette.emerald} />
            </View>
            <View style={styles.flex}>
              <Text style={[styles.name, { textAlign: align, color: palette.text }]}>{item.name}</Text>
              <Text style={[styles.meta, { textAlign: align, color: palette.textSecondary }]}>
                {t.students.circleStudentsCount.replace('{count}', String(item.currentCount ?? item.students?.length ?? 0))}
                {item.track ? ` • ${item.track}` : ''}
                {!canSchedule ? (isRTL ? ' • قيد التشكيل' : ' • Forming') : ''}
              </Text>
            </View>
          </View>

          <View style={[styles.btnRow, { flexDirection: rowDir }]}>
            <PrimaryButton
              label={t.students.scheduleCircleSession}
              disabled={!canSchedule}
              onPress={() => {
                setCircleModal(item);
                setScheduledAt(toLocalDateTimeInput());
                setDuration(String(item.durationMaxMinutes || 60));
                setNotes('');
              }}
              icon={<CalendarPlus size={16} color={colors.textInverse} />}
              style={styles.flex}
            />
            <PrimaryButton
              label={t.students.assignTask}
              variant="secondary"
              onPress={() => router.push('/(tabs)/homework')}
              icon={<BookOpen size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
            />
          </View>
          <View style={[styles.btnRow, { flexDirection: rowDir }]}>
            <PrimaryButton
              label={isRTL ? '⏱️ طابور التسميع' : '⏱️ Recitation Queue'}
              variant="gold"
              loading={openingQueueKey === item._id}
              disabled={Boolean(openingQueueKey)}
              onPress={() => {
                if (openingQueueKey) return;
                setOpeningQueueKey(item._id);
                void (async () => {
                  try {
                    const res = await api.get<{ sessions?: TeacherSession[] }>(
                      '/api/sessions/my-sessions?status=accepted&limit=50',
                      { auth: true }
                    );
                    const preferredSession = pickPreferredCircleQueueSession(
                      res.sessions || [],
                      item._id
                    );
                    if (!preferredSession) {
                      Alert.alert(
                        locale === 'ar' ? 'لا توجد حصة جماعية مقبولة' : 'No accepted group session',
                        locale === 'ar'
                          ? 'طابور التسميع يُربط بحصة محددة. اقبل الحصة أولاً ثم افتح الطابور.'
                          : 'The recitation queue is bound to a specific session. Accept the session first, then open the queue.'
                      );
                      return;
                    }
                    router.push({
                      pathname: '/circle-queue',
                      params: { circleId: item._id, sessionId: preferredSession._id },
                    });
                  } catch (err) {
                    Alert.alert(
                      t.common.errorTitle,
                      err instanceof Error ? err.message : t.common.errorGeneric
                    );
                  } finally {
                    setOpeningQueueKey('');
                  }
                })();
              }}
              style={styles.flex}
            />
            <PrimaryButton
              label={isRTL ? 'تعديل الحلقة' : 'Edit Circle'}
              variant="ghost"
              onPress={() => {
                setEditCircleModal(item);
                setEditCircleName(item.name || '');
                setEditCircleSurah((item as TeacherCircle & { currentSurah?: string }).currentSurah || '');
                setEditCircleNotes((item as TeacherCircle & { notes?: string }).notes || '');
              }}
              icon={<Edit3 size={15} color={palette.emerald} />}
            />
          </View>
        </View>
      );
    },
    [align, isDark, isRTL, locale, openingQueueKey, palette, rowDir, router, t.common.errorGeneric, t.common.errorTitle, t.students.assignTask, t.students.circleStudentsCount, t.students.scheduleCircleSession]
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <IslamicHero
        title={t.students.title}
        subtitle={t.students.subtitle}
        isRTL={isRTL}
        compact
      />

      <View style={[styles.segmentBar, { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Pressable
          onPress={() => setTab('students')}
          style={[styles.segBtn, tab === 'students' && styles.segBtnActive]}
          accessibilityRole="tab"
        >
          <Text style={[styles.segText, { color: tab === 'students' ? colors.white : palette.textSecondary }]}>
            {t.students.tabStudents.replace('{count}', String(students.length))}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('circles')}
          style={[styles.segBtn, tab === 'circles' && styles.segBtnActive]}
          accessibilityRole="tab"
        >
          <Text style={[styles.segText, { color: tab === 'circles' ? colors.white : palette.textSecondary }]}>
            {t.students.tabCircles.replace('{count}', String(circles.length))}
          </Text>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.pad}>
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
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
      ) : tab === 'students' ? (
        <>
          <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xs, gap: 8 }}>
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
                placeholder={locale === 'ar' ? 'ابحث باسم الطالب أو ولي الأمر...' : 'Search by student or parent name...'}
                placeholderTextColor={palette.textTertiary}
              />
              {searchQuery ? (
                <Pressable onPress={() => setSearchQuery('')} hitSlop={6}>
                  <X size={15} color={palette.textSecondary} />
                </Pressable>
              ) : null}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: rowDir, gap: 6 }}>
              {(
                [
                  { key: 'all', ar: 'الكل', en: 'All' },
                  { key: 'to_review', ar: 'واجب للتصحيح', en: 'To Review' },
                  { key: 'upcoming', ar: 'حصة قادمة', en: 'Upcoming' },
                  { key: 'children', ar: 'أطفال', en: 'Children' },
                ] as const
              ).map((chip) => {
                const active = studentFilter === chip.key;
                return (
                  <Pressable
                    key={chip.key}
                    onPress={() => setStudentFilter(chip.key)}
                    style={[
                      styles.quickChip,
                      {
                        backgroundColor: active ? colors.emerald : palette.surface,
                        borderWidth: 1,
                        borderColor: active ? colors.emerald : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.quickChipText, { color: active ? colors.white : palette.textSecondary }]}>
                      {locale === 'ar' ? chip.ar : chip.en}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
          <FlatList
            data={filteredStudents}
            keyExtractor={(item) => item._id}
            renderItem={renderStudent}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} tintColor={palette.emerald} />
            }
            ListEmptyComponent={<StateView mode="empty" title={t.students.emptyStudents} />}
          />
        </>
      ) : (
        <FlatList
          data={circles}
          keyExtractor={(item) => item._id}
          renderItem={renderCircle}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} tintColor={palette.emerald} />
          }
          ListEmptyComponent={<StateView mode="empty" title={t.students.emptyCircles} />}
        />
      )}

      {/* Edit Circle Metadata Modal */}
      <Modal visible={Boolean(editCircleModal)} transparent animationType="slide" onRequestClose={() => setEditCircleModal(null)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {locale === 'ar' ? 'تعديل بيانات الحلقة' : 'Edit Circle Details'}
              </Text>
              <Pressable onPress={() => setEditCircleModal(null)} style={styles.closeBtn}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <TextInput
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              value={editCircleName}
              onChangeText={setEditCircleName}
              placeholder={locale === 'ar' ? 'اسم الحلقة' : 'Circle Name'}
              placeholderTextColor={palette.textTertiary}
            />
            <TextInput
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              value={editCircleSurah}
              onChangeText={setEditCircleSurah}
              placeholder={locale === 'ar' ? 'السورة الحالية للحلقة (مثلاً: سورة الملك)' : 'Current Surah (e.g. Al-Mulk)'}
              placeholderTextColor={palette.textTertiary}
            />
            <TextInput
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text, minHeight: 72 }]}
              value={editCircleNotes}
              onChangeText={setEditCircleNotes}
              placeholder={locale === 'ar' ? 'ملاحظات أو منهج الحلقة...' : 'Circle notes or curriculum...'}
              placeholderTextColor={palette.textTertiary}
              multiline
            />
            <PrimaryButton
              label={t.common.save}
              loading={savingCircleEdit}
              onPress={() => void submitCircleEdit()}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Schedule Group Circle Session Modal */}
      <Modal visible={Boolean(circleModal)} transparent animationType="slide" onRequestClose={() => setCircleModal(null)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>{t.students.circleModalTitle}</Text>
              <Pressable onPress={() => setCircleModal(null)} style={styles.closeBtn} accessibilityLabel={t.common.close}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.lg }} keyboardShouldPersistTaps="handled">
              <Text style={[styles.circleNameLabel, { textAlign: align, color: palette.emerald }]}>{circleModal?.name}</Text>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.students.dateTimeLabel}</Text>
              <Pressable
                onPress={() => setDatePickerOpen(true)}
                style={[styles.input, { justifyContent: 'center', backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
              >
                <Text style={{ fontFamily: fonts.bold, color: palette.emerald, textAlign: 'center' }}>
                  📅 {scheduledAt ? scheduledAt.replace('T', '  •  ') : (locale === 'ar' ? 'اختر الموعد باللمس' : 'Tap to choose date & time')}
                </Text>
              </Pressable>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.students.durationLabel}</Text>
              <TextInput
                style={[styles.input, { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={duration}
                onChangeText={setDuration}
                keyboardType="number-pad"
                placeholder="60"
                placeholderTextColor={palette.textTertiary}
              />

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.students.notesLabel}</Text>
              <TextInput
                style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={notes}
                onChangeText={setNotes}
                multiline
                placeholder="..."
                placeholderTextColor={palette.textTertiary}
              />

              <PrimaryButton
                label={t.students.scheduleCircleSession}
                onPress={() => void submitCircleSession()}
                loading={savingSession}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <DateTimePickerModal
        visible={datePickerOpen}
        initialValue={scheduledAt}
        title={t.students.circleModalTitle}
        isRTL={isRTL}
        onClose={() => setDatePickerOpen(false)}
        onConfirm={(val) => setScheduledAt(val)}
      />

      <RecurringSeriesModal
        student={recurringStudent}
        onClose={() => setRecurringStudent(null)}
        onCreated={() => void loadData(true)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  pad: { padding: spacing.lg, gap: spacing.md },
  segmentBar: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnActive: { backgroundColor: colors.emerald },
  segText: { fontSize: 13, fontFamily: fonts.bold },
  listContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  pressed: { opacity: 0.85 },
  row: { alignItems: 'center', gap: spacing.md },
  nameRow: { alignItems: 'center', gap: 6 },
  kidBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  kidBadgeText: { fontSize: 10, fontFamily: fonts.extraBold },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.goldBright, fontSize: 18, fontFamily: fonts.extraBold },
  name: { fontSize: 16, fontFamily: fonts.extraBold, flexShrink: 1 },
  meta: { fontSize: 12, fontFamily: fonts.medium },
  nextLine: { fontSize: 11, fontFamily: fonts.bold, marginTop: 2 },
  quickRow: { flexWrap: 'wrap', gap: spacing.xs },
  quickChip: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radius.pill,
    minHeight: 34,
  },
  quickChipText: { fontSize: 11, fontFamily: fonts.bold },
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
    maxHeight: '88%',
    gap: spacing.sm,
  },
  modalHead: { alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  circleNameLabel: { fontSize: 14, fontFamily: fonts.bold },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 76,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
});
