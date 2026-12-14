import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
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
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { Film, Play, Plus, Send, Trash2, Users, Video, X } from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { API_BASE_URL } from '../src/lib/config';
import { uploadTeacherUpdateVideoDirect } from '../src/lib/directUpload';
import { formatDateTime } from '../src/lib/formatters';
import { ActiveStudent, TeacherCircle, TeacherUpdateItem } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

const MAX_TITLE_LEN = 140;
const MAX_MSG_LEN = 2000;
const MAX_VIDEOS = 5;

export default function TeacherUpdatesScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [updates, setUpdates] = useState<TeacherUpdateItem[]>([]);
  const [students, setStudents] = useState<ActiveStudent[]>([]);
  const [circles, setCircles] = useState<TeacherCircle[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [audienceMode, setAudienceMode] = useState<'all-active' | 'selected'>('all-active');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pickedVideos, setPickedVideos] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [publishing, setPublishing] = useState(false);

  const loadUpdates = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [updRes, studRes, circRes] = await Promise.all([
        api.get<{ updates?: TeacherUpdateItem[] }>('/api/teacher-updates/teacher', { auth: true }),
        api.get<{ students?: ActiveStudent[] }>('/api/teachers/dashboard/active-students', { auth: true }),
        api.get<{ circles?: TeacherCircle[] }>('/api/teachers/dashboard/circles', { auth: true }).catch(() => ({
          circles: [],
        })),
      ]);
      setUpdates(updRes.updates || []);
      setStudents(studRes.students || []);
      setCircles(circRes.circles || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric]);

  useEffect(() => {
    void loadUpdates(false);
  }, [loadUpdates]);

  const toggleStudent = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleCircleStudents = (circle: TeacherCircle) => {
    const memberIds = (circle.students || []).map((st) => String(st._id)).filter(Boolean);
    if (!memberIds.length) return;
    setSelectedIds((prev) => {
      const allSelected = memberIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !memberIds.includes(id));
      }
      return Array.from(new Set([...prev, ...memberIds]));
    });
  };

  const pickVideo = async () => {
    if (pickedVideos.length >= MAX_VIDEOS) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar'
          ? `يمكنك إرفاق ${MAX_VIDEOS} فيديوهات كحد أقصى في التحديث الواحد.`
          : `You can attach up to ${MAX_VIDEOS} videos per update.`
      );
      return;
    }
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'يرجى السماح بصلاحية معرض الوسائط.' : 'Please grant media library permission.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      quality: 0.8,
    });
    if (!result.canceled && result.assets?.[0]) {
      setPickedVideos((prev) => [...prev, result.assets[0]].slice(0, MAX_VIDEOS));
    }
  };

  const removePickedVideo = (index: number) => {
    setPickedVideos((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handlePublish = async () => {
    if (publishing) return;
    const cleanTitle = title.trim();
    const cleanMsg = message.trim();
    if (!cleanTitle) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'عنوان الرسالة مطلوب.' : 'Update title is required.'
      );
      return;
    }
    if (audienceMode === 'selected' && selectedIds.length === 0) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'اختر طالباً واحداً على الأقل لإرسال الرسالة.' : 'Select at least one student.'
      );
      return;
    }

    setPublishing(true);
    try {
      const ownerId = String(user?._id || user?.id || '');
      const uploadedVideos: Array<{ reference: string; name: string; size: number; contentType: string }> = [];
      for (const asset of pickedVideos) {
        if (!asset?.uri) continue;
        const uploaded = await uploadTeacherUpdateVideoDirect({
          uri: asset.uri,
          ownerId,
          fileName: asset.fileName,
          mimeType: asset.mimeType,
          fileSize: asset.fileSize,
        });
        uploadedVideos.push({
          reference: uploaded.url,
          name: uploaded.name,
          size: uploaded.size,
          contentType: uploaded.contentType,
        });
      }

      await api.post(
        '/api/teacher-updates/teacher',
        {
          title: cleanTitle,
          message: cleanMsg,
          audienceMode,
          studentIds: audienceMode === 'selected' ? selectedIds : [],
          videos: uploadedVideos,
        },
        { auth: true }
      );
      setModalOpen(false);
      setTitle('');
      setMessage('');
      setSelectedIds([]);
      setPickedVideos([]);
      await loadUpdates(true);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setPublishing(false);
    }
  };

  const confirmDelete = useCallback(
    (item: TeacherUpdateItem) => {
      Alert.alert(t.common.delete, t.teacherUpdates.deleteConfirm, [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await api.delete(`/api/teacher-updates/teacher/${item._id}`, { auth: true });
                await loadUpdates(true);
              } catch (err) {
                Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
              }
            })();
          },
        },
      ]);
    },
    [loadUpdates, t.common.cancel, t.common.delete, t.common.errorGeneric, t.common.errorTitle, t.teacherUpdates.deleteConfirm]
  );

  const openUpdateVideo = useCallback(
    async (updateId: string, index: number) => {
      try {
        const res = await api.post<{ streamUrl?: string }>(
          `/api/teacher-updates/${encodeURIComponent(updateId)}/videos/${index}/access`,
          {},
          { auth: true }
        );
        if (res?.streamUrl) {
          const fullUrl = res.streamUrl.startsWith('http')
            ? res.streamUrl
            : `${API_BASE_URL}${res.streamUrl}`;
          await Linking.openURL(fullUrl);
        }
      } catch (err) {
        Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
      }
    },
    [t.common.errorGeneric, t.common.errorTitle]
  );

  const renderUpdate = useCallback(
    ({ item }: { item: TeacherUpdateItem }) => {
      const audienceCount = item.audience?.students?.length ?? 0;
      const audienceLabel =
        item.audience?.mode === 'selected'
          ? locale === 'ar'
            ? `${audienceCount} طلاب محددين`
            : `${audienceCount} selected`
          : locale === 'ar'
            ? `جميع الطلاب (${audienceCount})`
            : `All students (${audienceCount})`;
      const videoCount = item.videos?.length ?? 0;

      return (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
            <Text style={[styles.dateText, { color: palette.textTertiary }]}>
              {formatDateTime(item.publishedAt || item.createdAt, locale)}
            </Text>
            <Pressable
              onPress={() => confirmDelete(item)}
              style={styles.delBtn}
              accessibilityRole="button"
              accessibilityLabel={t.common.delete}
            >
              <Trash2 size={16} color={colors.danger} />
            </Pressable>
          </View>
          <Text style={[styles.title, { textAlign: align, color: palette.text }]}>{item.title}</Text>
          {item.message ? (
            <Text style={[styles.body, { textAlign: align, color: palette.textSecondary }]}>{item.message}</Text>
          ) : null}
          <View style={[styles.badgeRow, { flexDirection: rowDir }]}>
            <View style={[styles.metaPill, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}>
              <Users size={12} color={palette.emerald} />
              <Text style={[styles.metaPillText, { color: palette.emerald }]}>{audienceLabel}</Text>
            </View>
            {videoCount > 0 ? (
              (item.videos || []).map((_, vIdx) => (
                <Pressable
                  key={`${item._id}_v_${vIdx}`}
                  onPress={() => void openUpdateVideo(item._id, vIdx)}
                  style={[styles.metaPill, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}
                >
                  <Play size={11} color={palette.gold} />
                  <Text style={[styles.metaPillText, { color: palette.gold }]}>
                    {locale === 'ar' ? `تشغيل فيديو ${vIdx + 1}` : `Play Video ${vIdx + 1}`}
                  </Text>
                </Pressable>
              ))
            ) : null}
          </View>
        </View>
      );
    },
    [align, confirmDelete, locale, openUpdateVideo, palette, rowDir, t.common.delete]
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={t.teacherUpdates.title}
        subtitle={t.teacherUpdates.subtitle}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
        rightSlot={
          <Pressable
            onPress={() => setModalOpen(true)}
            style={styles.addBtn}
            accessibilityRole="button"
            accessibilityLabel={t.teacherUpdates.newBtn}
          >
            <Plus size={18} color={colors.emeraldDeep} />
          </Pressable>
        }
      />

      {loading ? (
        <View style={styles.pad}>
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </View>
      ) : error ? (
        <View style={styles.pad}>
          <StateView
            mode="error"
            title={t.common.errorTitle}
            description={error}
            actionLabel={t.common.retry}
            onAction={() => void loadUpdates(false)}
          />
        </View>
      ) : (
        <FlatList
          data={updates}
          keyExtractor={(item) => item._id}
          renderItem={renderUpdate}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadUpdates(true)} tintColor={palette.emerald} />
          }
          ListEmptyComponent={
            <StateView
              mode="empty"
              title={t.teacherUpdates.empty}
              actionLabel={t.teacherUpdates.newBtn}
              onAction={() => setModalOpen(true)}
            />
          }
        />
      )}

      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>{t.teacherUpdates.newBtn}</Text>
              <Pressable
                onPress={() => setModalOpen(false)}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel={t.common.close}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={[styles.modeRow, { flexDirection: rowDir }]}>
                <Pressable
                  onPress={() => setAudienceMode('all-active')}
                  style={[
                    styles.modeBtn,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                    audienceMode === 'all-active' && styles.modeBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.modeText,
                      { color: palette.textSecondary },
                      audienceMode === 'all-active' && styles.modeTextActive,
                    ]}
                  >
                    {t.teacherUpdates.audienceAll}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setAudienceMode('selected')}
                  style={[
                    styles.modeBtn,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                    audienceMode === 'selected' && styles.modeBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.modeText,
                      { color: palette.textSecondary },
                      audienceMode === 'selected' && styles.modeTextActive,
                    ]}
                  >
                    {t.teacherUpdates.audienceSelected}
                  </Text>
                </Pressable>
              </View>

              {audienceMode === 'selected' ? (
                <View style={styles.audienceSection}>
                  {circles.length > 0 ? (
                    <>
                      <Text style={[styles.subHint, { textAlign: align, color: palette.textSecondary }]}>
                        {locale === 'ar' ? 'تحديد سريع حسب الحلقة:' : 'Quick-select by circle:'}
                      </Text>
                      <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                        {circles.map((circle) => {
                          const memberIds = (circle.students || []).map((st) => String(st._id)).filter(Boolean);
                          const allSelected =
                            memberIds.length > 0 && memberIds.every((id) => selectedIds.includes(id));
                          return (
                            <Pressable
                              key={circle._id}
                              onPress={() => toggleCircleStudents(circle)}
                              style={[
                                styles.chip,
                                { backgroundColor: palette.goldSoft, borderColor: palette.gold },
                                allSelected && styles.chipActive,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  { color: palette.gold },
                                  allSelected && styles.chipTextActive,
                                ]}
                              >
                                {circle.name} ({memberIds.length})
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </>
                  ) : null}

                  <Text style={[styles.subHint, { textAlign: align, color: palette.textSecondary }]}>
                    {locale === 'ar'
                      ? `الطلاب المختارون (${selectedIds.length}):`
                      : `Selected students (${selectedIds.length}):`}
                  </Text>
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {students.map((st) => {
                      const active = selectedIds.includes(st._id);
                      return (
                        <Pressable
                          key={st._id}
                          onPress={() => toggleStudent(st._id)}
                          style={[
                            styles.chip,
                            { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                            active && styles.chipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: palette.textSecondary },
                              active && styles.chipTextActive,
                            ]}
                          >
                            {st.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <Text style={[styles.fieldLabel, { color: palette.text }]}>{t.teacherUpdates.titleLabel}</Text>
                <Text style={[styles.counterText, { color: palette.textTertiary }]}>
                  {title.length}/{MAX_TITLE_LEN}
                </Text>
              </View>
              <TextInput
                style={[
                  styles.input,
                  {
                    textAlign: align,
                    backgroundColor: palette.surfaceAlt,
                    borderColor: palette.border,
                    color: palette.text,
                  },
                ]}
                value={title}
                onChangeText={setTitle}
                maxLength={MAX_TITLE_LEN}
                placeholder="..."
                placeholderTextColor={palette.textTertiary}
              />

              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <Text style={[styles.fieldLabel, { color: palette.text }]}>{t.teacherUpdates.messageLabel}</Text>
                <Text style={[styles.counterText, { color: palette.textTertiary }]}>
                  {message.length}/{MAX_MSG_LEN}
                </Text>
              </View>
              <TextInput
                style={[
                  styles.textArea,
                  {
                    textAlign: align,
                    backgroundColor: palette.surfaceAlt,
                    borderColor: palette.border,
                    color: palette.text,
                  },
                ]}
                value={message}
                onChangeText={setMessage}
                maxLength={MAX_MSG_LEN}
                multiline
                placeholder="..."
                placeholderTextColor={palette.textTertiary}
              />

              {/* Video Attachments */}
              <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 4 }]}>
                <Text style={[styles.fieldLabel, { marginTop: 0, color: palette.text }]}>
                  {locale === 'ar'
                    ? `فيديوهات مرفقة (${pickedVideos.length}/${MAX_VIDEOS})`
                    : `Attached Videos (${pickedVideos.length}/${MAX_VIDEOS})`}
                </Text>
                <Pressable
                  onPress={() => void pickVideo()}
                  style={[
                    styles.attachBtn,
                    { flexDirection: rowDir, backgroundColor: palette.emeraldSoft, borderColor: palette.border },
                  ]}
                  accessibilityRole="button"
                >
                  <Video size={14} color={palette.emerald} />
                  <Text style={[styles.attachBtnText, { color: palette.emerald }]}>
                    {locale === 'ar' ? 'إضافة فيديو' : 'Add Video'}
                  </Text>
                </Pressable>
              </View>

              {pickedVideos.length > 0 ? (
                <View style={styles.videoList}>
                  {pickedVideos.map((vid, idx) => (
                    <View
                      key={`${vid.uri}-${idx}`}
                      style={[
                        styles.videoRow,
                        {
                          flexDirection: rowDir,
                          backgroundColor: palette.surfaceAlt,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      <Film size={15} color={palette.emerald} />
                      <Text style={[styles.videoName, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                        {vid.fileName || (locale === 'ar' ? `فيديو ${idx + 1}` : `Video ${idx + 1}`)}
                      </Text>
                      <Pressable
                        onPress={() => removePickedVideo(idx)}
                        style={styles.removeVidBtn}
                        accessibilityRole="button"
                        accessibilityLabel={t.common.delete}
                      >
                        <X size={16} color={colors.danger} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              <PrimaryButton
                label={t.teacherUpdates.publishBtn}
                onPress={() => void handlePublish()}
                loading={publishing}
                icon={<Send size={16} color={colors.textInverse} />}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  pad: { padding: spacing.lg, gap: spacing.md },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.xs,
    ...shadows.card,
  },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between' },
  dateText: { fontSize: 11, fontFamily: fonts.semiBold },
  delBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontFamily: fonts.extraBold },
  body: { fontSize: 13, fontFamily: fonts.regular, lineHeight: 21 },
  badgeRow: { flexWrap: 'wrap', gap: spacing.xs, marginTop: 4 },
  metaPill: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  metaPillText: { fontSize: 11, fontFamily: fonts.bold },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.55)', justifyContent: 'flex-end' },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    padding: spacing.xl,
    maxHeight: '90%',
    gap: spacing.md,
  },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  modalScroll: { gap: spacing.sm, paddingBottom: spacing.xl },
  modeRow: { gap: spacing.sm },
  modeBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  modeText: { fontSize: 12, fontFamily: fonts.bold },
  modeTextActive: { color: colors.white },
  audienceSection: { gap: spacing.xs },
  subHint: { fontSize: 12, fontFamily: fonts.semiBold },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
  chipTextActive: { color: colors.white },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
  counterText: { fontSize: 11, fontFamily: fonts.medium },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 96,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
  attachBtn: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  attachBtnText: { fontSize: 12, fontFamily: fonts.bold },
  videoList: { gap: 6 },
  videoRow: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  videoName: { flex: 1, fontSize: 12, fontFamily: fonts.semiBold },
  removeVidBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
});
