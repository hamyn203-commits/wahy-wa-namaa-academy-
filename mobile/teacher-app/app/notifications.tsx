import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Bell, CheckCheck, ChevronLeft, ChevronRight, Sliders, Trash2, X } from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import {
  buildNotificationPreferencesPutBody,
  INITIAL_NOTIFICATION_PREFERENCES_STATE,
  isNotificationPreferencesSaveCurrent,
  normalizeNotificationPreferences,
  notificationPreferencesReducer,
  NotificationPreferenceKey,
  resolveTeacherNotificationRoute,
} from '../src/lib/contracts';
import { formatDateTime, getLocalizedText } from '../src/lib/formatters';
import { NotificationItem } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

export default function TeacherNotificationsScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);

  // Channel Preferences Modal
  const [prefsState, dispatchPrefs] = useReducer(
    notificationPreferencesReducer,
    INITIAL_NOTIFICATION_PREFERENCES_STATE
  );
  const prefsRequestRef = useRef(0);
  const saveGenerationRef = useRef(0);
  const savingPrefsRef = useRef(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const loadNotifications = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await api.get<{ notifications?: NotificationItem[] }>('/api/notifications?limit=60', { auth: true });
      setItems(res.notifications || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric]);

  useEffect(() => {
    void loadNotifications(false);
  }, [loadNotifications]);

  const fetchPreferences = useCallback(async (requestId: number) => {
    try {
      const res = await api.get<{ preferences?: unknown }>('/api/notifications/preferences', { auth: true });
      const loaded = normalizeNotificationPreferences(res?.preferences);
      if (!loaded) {
        dispatchPrefs({
          type: 'load_error',
          requestId,
          message: ar
            ? 'تعذر تحميل تفضيلاتك الحقيقية — أعد المحاولة قبل الحفظ.'
            : 'Could not load your real preferences — retry before saving.',
        });
        return;
      }
      dispatchPrefs({ type: 'load_success', requestId, preferences: loaded });
    } catch (err) {
      dispatchPrefs({
        type: 'load_error',
        requestId,
        message: err instanceof Error ? err.message : t.common.errorGeneric,
      });
    }
  }, [ar, t.common.errorGeneric]);

  const openPreferences = () => {
    const requestId = prefsRequestRef.current + 1;
    prefsRequestRef.current = requestId;
    // Starting a new modal session invalidates any earlier PUT's success/error callback.
    saveGenerationRef.current += 1;
    dispatchPrefs({ type: 'open', requestId });
    void fetchPreferences(requestId);
  };

  const retryPreferences = () => {
    if (!prefsState.open) return;
    const requestId = prefsRequestRef.current + 1;
    prefsRequestRef.current = requestId;
    dispatchPrefs({ type: 'load_start', requestId });
    void fetchPreferences(requestId);
  };

  const closePreferences = () => {
    // Never dismiss/switch the modal while its PUT is in flight: the bound save
    // would otherwise be able to close a reopened modal or race a newer payload.
    if (savingPrefsRef.current) return;
    // Invalidate any in-flight GET so a late response cannot land after close/reopen.
    prefsRequestRef.current += 1;
    saveGenerationRef.current += 1;
    dispatchPrefs({ type: 'close' });
  };

  const setPreference = (key: NotificationPreferenceKey, value: boolean) => {
    if (savingPrefsRef.current) return;
    dispatchPrefs({ type: 'edit', key, value });
  };

  const savePreferences = async () => {
    if (savingPrefsRef.current) return;
    // Never PUT defaults: saving is only allowed after the real GET succeeded.
    if (!prefsState.open || prefsState.status !== 'ready') return;
    const saveGeneration = saveGenerationRef.current;
    const requestId = prefsRequestRef.current;
    const payload = buildNotificationPreferencesPutBody(prefsState.values);
    savingPrefsRef.current = true;
    setSavingPrefs(true);
    try {
      await api.put('/api/notifications/preferences', payload, { auth: true });
      // Bind this result to the modal session + save generation that started it.
      if (
        !isNotificationPreferencesSaveCurrent({
          saveGeneration,
          currentSaveGeneration: saveGenerationRef.current,
          requestId,
          currentRequestId: prefsRequestRef.current,
        })
      ) {
        return;
      }
      // Close only this modal session; advance both tokens so no older callback can land.
      prefsRequestRef.current += 1;
      saveGenerationRef.current += 1;
      dispatchPrefs({ type: 'close' });
      Alert.alert(ar ? 'تم الحفظ' : 'Saved', ar ? 'تم تحديث تفضيلات الإشعارات بنجاح.' : 'Notification preferences saved.');
    } catch (err) {
      if (
        !isNotificationPreferencesSaveCurrent({
          saveGeneration,
          currentSaveGeneration: saveGenerationRef.current,
          requestId,
          currentRequestId: prefsRequestRef.current,
        })
      ) {
        return;
      }
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      savingPrefsRef.current = false;
      setSavingPrefs(false);
    }
  };

  const handleOpenNotification = async (item: NotificationItem) => {
    const isRead = Boolean(item.read || item.isRead);
    if (!isRead) {
      setItems((prev) => prev.map((n) => (n._id === item._id ? { ...n, read: true, isRead: true } : n)));
      api.put(`/api/notifications/${item._id}/read`, {}, { auth: true }).catch(() => {
        setItems((prev) => prev.map((n) => (n._id === item._id ? { ...n, read: false, isRead: false } : n)));
      });
    }

    const target = resolveTeacherNotificationRoute({
      type: item.type,
      data: (item.data || {}) as Record<string, unknown>,
    });
    if (target) {
      router.push(target as never);
    }
  };

  const deleteNotification = (itemId: string) => {
    const prev = items;
    setItems((list) => list.filter((n) => n._id !== itemId));
    api.delete(`/api/notifications/${encodeURIComponent(itemId)}`, { auth: true }).catch(() => {
      setItems(prev);
    });
  };

  const confirmClearAll = () => {
    if (items.length === 0) return;
    Alert.alert(
      ar ? 'مسح جميع الإشعارات؟' : 'Clear All Notifications?',
      ar ? 'سيتم حذف جميع الإشعارات المقروءة وغير المقروءة.' : 'This removes all notifications from your inbox.',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: ar ? 'مسح الكل' : 'Clear All',
          style: 'destructive',
          onPress: () => {
            const prev = items;
            setItems([]);
            api.delete('/api/notifications/clear-all', { auth: true }).catch(() => {
              setItems(prev);
            });
          },
        },
      ]
    );
  };

  const markAllRead = async () => {
    const prevSnapshot = items;
    setItems((prev) => prev.map((n) => ({ ...n, read: true, isRead: true })));
    try {
      await api.put('/api/notifications/read-all', {}, { auth: true });
    } catch (err) {
      setItems(prevSnapshot);
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const visibleItems = useMemo(
    () => (unreadOnly ? items.filter((n) => !n.read && !n.isRead) : items),
    [items, unreadOnly]
  );

  const renderItem = useCallback(
    ({ item }: { item: NotificationItem }) => {
      const isRead = Boolean(item.read || item.isRead);
      const hasTarget = Boolean(
        resolveTeacherNotificationRoute({
          type: item.type,
          data: (item.data || {}) as Record<string, unknown>,
        })
      );

      return (
        <Pressable
          onPress={() => void handleOpenNotification(item)}
          style={[
            styles.card,
            {
              flexDirection: rowDir,
              backgroundColor: isRead ? palette.surface : palette.emeraldSoft,
              borderColor: isRead ? palette.border : palette.emerald,
            },
          ]}
          accessibilityRole="button"
        >
          <View
            style={[
              styles.iconBox,
              { backgroundColor: isRead ? palette.surfaceAlt : palette.surface },
            ]}
          >
            <Bell size={18} color={isRead ? palette.textTertiary : palette.emerald} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.title, { textAlign: align, color: palette.text }]}>
              {getLocalizedText(item.title, locale)}
            </Text>
            <Text style={[styles.msg, { textAlign: align, color: palette.textSecondary }]}>
              {getLocalizedText(item.message, locale)}
            </Text>
            <Text style={[styles.time, { textAlign: align, color: palette.textTertiary }]}>
              {formatDateTime(item.createdAt, locale)}
            </Text>
          </View>
          <View style={{ alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Pressable
              onPress={() => deleteNotification(item._id)}
              hitSlop={6}
              accessibilityLabel={t.common.delete}
            >
              <Trash2 size={14} color={palette.textTertiary} />
            </Pressable>
            {hasTarget ? <Chevron size={16} color={palette.textTertiary} /> : null}
          </View>
        </Pressable>
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [align, locale, palette, rowDir, Chevron]
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={t.notifications.title}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
        rightSlot={
          <View style={{ flexDirection: rowDir, gap: 6 }}>
            <Pressable
              onPress={openPreferences}
              style={[styles.markAllBtn, { flexDirection: rowDir }]}
              accessibilityRole="button"
              accessibilityLabel={ar ? 'تفضيلات الإشعارات' : 'Notification Preferences'}
            >
              <Sliders size={15} color={colors.goldBright} />
            </Pressable>
            <Pressable
              onPress={() => void markAllRead()}
              style={[styles.markAllBtn, { flexDirection: rowDir }]}
              accessibilityRole="button"
            >
              <CheckCheck size={15} color={colors.goldBright} />
            </Pressable>
          </View>
        }
      />

      {/* Filter & Clear Bar */}
      <View style={[styles.filterBar, { flexDirection: rowDir }]}>
        <View style={{ flexDirection: rowDir, gap: 6 }}>
          <Pressable
            onPress={() => setUnreadOnly(false)}
            style={[
              styles.pill,
              {
                backgroundColor: !unreadOnly ? colors.emerald : palette.surface,
                borderColor: !unreadOnly ? colors.emerald : palette.border,
              },
            ]}
          >
            <Text style={[styles.pillText, { color: !unreadOnly ? colors.white : palette.textSecondary }]}>
              {ar ? `الكل (${items.length})` : `All (${items.length})`}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setUnreadOnly(true)}
            style={[
              styles.pill,
              {
                backgroundColor: unreadOnly ? colors.emerald : palette.surface,
                borderColor: unreadOnly ? colors.emerald : palette.border,
              },
            ]}
          >
            <Text style={[styles.pillText, { color: unreadOnly ? colors.white : palette.textSecondary }]}>
              {ar ? 'غير المقروءة' : 'Unread'}
            </Text>
          </Pressable>
        </View>
        {items.length > 0 ? (
          <Pressable onPress={confirmClearAll} hitSlop={6}>
            <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: colors.danger }}>
              {ar ? 'مسح الكل' : 'Clear All'}
            </Text>
          </Pressable>
        ) : null}
      </View>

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
            onAction={() => void loadNotifications(false)}
          />
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={(item) => item._id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadNotifications(true)} tintColor={palette.emerald} />
          }
          ListEmptyComponent={<StateView mode="empty" title={t.notifications.empty} />}
        />
      )}

      {/* Channel Preferences Modal */}
      <Modal visible={prefsState.open} transparent animationType="slide" onRequestClose={closePreferences}>
        <View style={styles.backdrop}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {ar ? 'تفضيلات قنوات الإشعارات' : 'Notification Channels'}
              </Text>
              <Pressable
                onPress={closePreferences}
                disabled={savingPrefs}
                style={[styles.closeBtn, savingPrefs && styles.disabledControl]}
                accessibilityRole="button"
                accessibilityLabel={ar ? 'إغلاق' : 'Close'}
                accessibilityState={{ disabled: savingPrefs }}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalScroll} showsVerticalScrollIndicator={false} contentContainerStyle={styles.modalScrollContent}>
              {prefsState.status === 'loading' ? (
                <View
                  style={[
                    styles.prefsNotice,
                    { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                  ]}
                >
                  <ActivityIndicator size="small" color={palette.emerald} />
                  <Text style={[styles.prefsNoticeText, { textAlign: align, color: palette.textSecondary }]}>
                    {ar ? 'جارٍ تحميل تفضيلاتك الحالية...' : 'Loading your current preferences...'}
                  </Text>
                </View>
              ) : null}
              {prefsState.status === 'error' ? (
                <StateView
                  mode="error"
                  title={ar ? 'تعذر تحميل تفضيلات الإشعارات' : 'Could not load notification preferences'}
                  description={prefsState.error || t.common.errorGeneric}
                  actionLabel={t.common.retry}
                  onAction={retryPreferences}
                />
              ) : null}
              {(
                [
                  { key: 'email', ar: 'البريد الإلكتروني', en: 'Email' },
                  { key: 'push', ar: 'الإشعارات الفورية (Push)', en: 'Push Notifications' },
                  { key: 'telegram', ar: 'رسائل تيليجرام (Telegram)', en: 'Telegram' },
                  { key: 'sms', ar: 'الرسائل النصية (SMS)', en: 'SMS' },
                ] as const
              ).map((row) => (
                <View key={row.key} style={[styles.prefRow, { flexDirection: rowDir, borderColor: palette.border }]}>
                  <Text style={[styles.title, { color: palette.text }]}>{ar ? row.ar : row.en}</Text>
                  <Switch
                    value={prefsState.values[row.key]}
                    onValueChange={(val) => setPreference(row.key, val)}
                    disabled={savingPrefs}
                    trackColor={{ false: palette.border, true: colors.emerald }}
                    thumbColor={colors.white}
                  />
                </View>
              ))}
              {prefsState.status !== 'ready' ? (
                <Text style={[styles.prefsHint, { textAlign: align, color: palette.textTertiary }]}>
                  {prefsState.status === 'error'
                    ? ar
                      ? 'أعد المحاولة لتحميل تفضيلاتك الحقيقية قبل الحفظ.'
                      : 'Retry loading your real preferences before saving.'
                    : ar
                      ? 'لن يتوفر الحفظ حتى تُحمّل تفضيلاتك الحالية.'
                      : 'Saving is enabled once your current preferences finish loading.'}
                </Text>
              ) : null}
            </ScrollView>
            <PrimaryButton
              label={t.common.save}
              loading={savingPrefs}
              disabled={prefsState.status !== 'ready'}
              onPress={() => void savePreferences()}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  pad: { padding: spacing.lg, gap: spacing.md },
  filterBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  pillText: { fontSize: 12, fontFamily: fonts.bold },
  listContent: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl },
  markAllBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadows.card,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 14, fontFamily: fonts.bold },
  msg: { fontSize: 12, fontFamily: fonts.regular, lineHeight: 18 },
  time: { fontSize: 11, fontFamily: fonts.medium, marginTop: 2 },
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.6)', justifyContent: 'flex-end' },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
    maxHeight: '90%',
  },
  modalScroll: { flexShrink: 1 },
  modalScrollContent: { gap: spacing.md },
  prefsNotice: {
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  prefsNoticeText: { flex: 1, fontSize: 12, fontFamily: fonts.medium, lineHeight: 18 },
  prefsHint: { fontSize: 11, fontFamily: fonts.regular, lineHeight: 17 },
  disabledControl: { opacity: 0.4 },
  modalHead: { alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontSize: 16, fontFamily: fonts.extraBold },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  prefRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
  },
});
