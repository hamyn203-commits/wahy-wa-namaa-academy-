import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  BellOff,
  Megaphone,
  Pin,
  Search,
  Shield,
  Star,
  Users,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { IslamicHero } from '../../src/components/IslamicHero';
import { StateView } from '../../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

interface ConversationSummary {
  _id: string;
  type: 'direct' | 'group_circle' | 'guardian_teacher' | 'teacher_channel';
  folder: string;
  title: { ar: string; en: string };
  subtitle: { ar: string; en: string };
  isPinned: boolean;
  isMuted: boolean;
  draftText: string;
  unreadCount: number;
  lastMessageAt: string;
  lastMessagePreview?: {
    text: string;
    kind: string;
    isMe: boolean;
  } | null;
}

export default function TeacherMessagesInboxScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [folder, setFolder] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadInbox = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true);
    else setLoading(true);
    try {
      const q = new URLSearchParams();
      if (folder !== 'all') q.set('folder', folder);
      if (search.trim()) q.set('q', search.trim());
      const res = await api.get<{ conversations?: ConversationSummary[] }>(
        `/api/chat/conversations?${q.toString()}`,
        { auth: true }
      );
      setConversations(res.conversations || []);
    } catch {
      // Keep cached items
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [folder, search]);

  useEffect(() => {
    void loadInbox(false);
    const interval = setInterval(() => void loadInbox(true), 7000);
    return () => clearInterval(interval);
  }, [loadInbox]);

  const folders = [
    { id: 'all', ar: 'الكل', en: 'All' },
    { id: 'unread', ar: 'غير المقروءة', en: 'Unread' },
    { id: 'direct', ar: 'طلابي (١-لـ-١)', en: 'Students' },
    { id: 'circle', ar: 'الحلقات الجماعية', en: 'Circles' },
    { id: 'channel', ar: 'قناتي الإرشادية', en: 'My Channel' },
    { id: 'guardian', ar: 'أولياء الأمور', en: 'Guardians' },
  ];

  const formatTime = (iso?: string) => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <IslamicHero
        title={locale === 'ar' ? 'مركز محادثات المعلم' : 'Teacher Messenger'}
        subtitle={
          locale === 'ar'
            ? 'تابع تسميع طلابك وحلقاتك وقناتك الإرشادية في مكان واحد'
            : 'Manage student recitations, circles & guardian threads'
        }
        isRTL={isRTL}
        compact
      />

      <View style={[styles.topControls, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}>
        <View style={[styles.searchBox, { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
          <Search size={16} color={palette.textTertiary} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={locale === 'ar' ? 'ابحث باسم الطالب أو الحلقة...' : 'Search students or circles...'}
            placeholderTextColor={palette.textTertiary}
            style={[styles.searchInput, { textAlign: align, color: palette.text }]}
          />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.foldersRow}>
          {folders.map((f) => {
            const active = folder === f.id;
            return (
              <Pressable
                key={f.id}
                onPress={() => setFolder(f.id)}
                style={[styles.folderChip, active && styles.folderChipActive]}
              >
                <Text style={[styles.folderText, active && styles.folderTextActive]}>
                  {locale === 'ar' ? f.ar : f.en}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={conversations}
        keyExtractor={(item) => item._id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadInbox(true)}
            tintColor={colors.emerald}
            colors={[colors.emerald]}
          />
        }
        ListEmptyComponent={
          loading ? (
            <StateView mode="loading" title={t.common.loading} />
          ) : (
            <StateView
              mode="empty"
              title={locale === 'ar' ? 'لا توجد محادثات مطابقة' : 'No matching conversations'}
            />
          )
        }
        renderItem={({ item }) => {
          const titleText = locale === 'ar' ? item.title.ar : (item.title.en || item.title.ar);
          const subText = locale === 'ar' ? item.subtitle.ar : (item.subtitle.en || item.subtitle.ar);

          return (
            <Pressable
              onPress={() => router.push(`/chat/${encodeURIComponent(item._id)}` as never)}
              style={({ pressed }) => [
                styles.chatRow,
                { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border },
                pressed && { opacity: 0.88 },
              ]}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarLetter}>{String(titleText || 'ط').trim().slice(0, 1)}</Text>
              </View>

              <View style={styles.chatBody}>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <View style={[styles.titleWrap, { flexDirection: rowDir }]}>
                    {item.type === 'guardian_teacher' && <Shield size={13} color={colors.goldDark} />}
                    {item.type === 'group_circle' && <Users size={13} color={colors.emerald} />}
                    {item.type === 'teacher_channel' && <Megaphone size={13} color={colors.goldDark} />}
                    <Text style={[styles.chatTitle, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                      {titleText}
                    </Text>
                  </View>
                  <Text style={styles.timeText}>{formatTime(item.lastMessageAt)}</Text>
                </View>

                <Text style={[styles.subText, { textAlign: align }]} numberOfLines={1}>
                  {subText}
                </Text>

                <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 2 }]}>
                  <Text style={[styles.previewText, { textAlign: align, color: palette.textSecondary }]} numberOfLines={1}>
                    {item.lastMessagePreview?.text || (locale === 'ar' ? 'اضغط لبدء التوجيه والمحادثة...' : 'Tap to message...')}
                  </Text>

                  <View style={[styles.badgesWrap, { flexDirection: rowDir }]}>
                    {item.isMuted && <BellOff size={13} color={colors.textTertiary} />}
                    {item.isPinned && <Pin size={13} color={colors.goldDark} />}
                    {item.unreadCount > 0 && (
                      <View style={styles.unreadPill}>
                        <Text style={styles.unreadText}>
                          {item.unreadCount > 99 ? '99+' : item.unreadCount}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topControls: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    gap: spacing.sm,
  },
  searchBox: {
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    paddingVertical: 6,
  },
  foldersRow: { gap: spacing.xs, paddingVertical: 2 },
  folderChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.ivory,
    borderWidth: 1,
    borderColor: colors.border,
  },
  folderChipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  folderText: { fontFamily: fonts.bold, fontSize: 12, color: colors.textSecondary },
  folderTextActive: { color: colors.white },
  list: { padding: spacing.md, gap: spacing.sm, paddingBottom: 40 },
  chatRow: {
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.md,
    borderWidth: 1,
    ...shadows.card,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: { fontFamily: fonts.bold, fontSize: 18, color: colors.white },
  chatBody: { flex: 1, gap: 2 },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  titleWrap: { flex: 1, alignItems: 'center', gap: 5 },
  chatTitle: { flex: 1, fontFamily: fonts.bold, fontSize: 15 },
  subText: { fontFamily: fonts.regular, fontSize: 11, color: colors.textTertiary },
  previewText: { flex: 1, fontFamily: fonts.medium, fontSize: 13 },
  timeText: { fontFamily: fonts.regular, fontSize: 11, color: colors.textTertiary },
  badgesWrap: { alignItems: 'center', gap: 6 },
  unreadPill: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: { fontFamily: fonts.bold, fontSize: 11, color: colors.white },
});
