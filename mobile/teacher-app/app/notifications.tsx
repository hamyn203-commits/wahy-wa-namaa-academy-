import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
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
import { resolveTeacherNotificationRoute } from '../src/lib/contracts';
import { formatDateTime, getLocalizedText } from '../src/lib/formatters';
import { NotificationItem } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

interface NotifPrefs {
  email: boolean;
  whatsapp: boolean;
  push: boolean;
  inApp: boolean;
}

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
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefs, setPrefs] = useState<NotifPrefs>({ email: true, whatsapp: true, push: true, inApp: true });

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

  const openPreferences = async () => {
    setPrefsOpen(true);
    try {
      const res = await api.get<{ preferences?: Partial<NotifPrefs> }>('/api/notifications/preferences', { auth: true });
      if (res?.preferences) {
        setPrefs((prev) => ({
          email: res.preferences?.email ?? prev.email,
          whatsapp: res.preferences?.whatsapp ?? prev.whatsapp,
          push: res.preferences?.push ?? prev.push,
          inApp: res.preferences?.inApp ?? prev.inApp,
        }));
      }
    } catch {
      // Keep defaults
    }
  };

  const savePreferences = async () => {
    if (savingPrefs) return;
    setSavingPrefs(true);
    try {
      await api.put('/api/notifications/preferences', prefs, { auth: true });
      setPrefsOpen(false);
      Alert.alert(ar ? 'تم الحفظ' : 'Saved', ar ? 'تم تحديث تفضيلات الإشعارات بنجاح.' : 'Notification preferences saved.');
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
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
              onPress={() => void openPreferences()}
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
      <Modal visible={prefsOpen} transparent animationType="slide" onRequestClose={() => setPrefsOpen(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {ar ? 'تفضيلات قنوات الإشعارات' : 'Notification Channels'}
              </Text>
              <Pressable onPress={() => setPrefsOpen(false)} style={styles.closeBtn}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            {(
              [
                { key: 'push', ar: 'إشعارات الهاتف (Push)', en: 'Mobile Push Alerts' },
                { key: 'whatsapp', ar: 'رسائل واتساب', en: 'WhatsApp Messages' },
                { key: 'email', ar: 'البريد الإلكتروني', en: 'Email Notifications' },
                { key: 'inApp', ar: 'التنبيهات داخل التطبيق', en: 'In-App Alerts' },
              ] as const
            ).map((row) => (
              <View key={row.key} style={[styles.prefRow, { flexDirection: rowDir, borderColor: palette.border }]}>
                <Text style={[styles.title, { color: palette.text }]}>{ar ? row.ar : row.en}</Text>
                <Switch
                  value={prefs[row.key]}
                  onValueChange={(val) => setPrefs((p) => ({ ...p, [row.key]: val }))}
                  trackColor={{ false: palette.border, true: colors.emerald }}
                  thumbColor={colors.white}
                />
              </View>
            ))}
            <PrimaryButton
              label={t.common.save}
              loading={savingPrefs}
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
  },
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
