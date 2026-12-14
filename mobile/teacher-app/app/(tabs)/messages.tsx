import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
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
import { useFocusEffect, useRouter } from 'expo-router';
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

interface StarredMessageItem {
  _id: string;
  conversation: string;
  senderName: string;
  kind: string;
  text: string;
  createdAt: string;
}

export default function TeacherMessagesInboxScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [folder, setFolder] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [starredMessages, setStarredMessages] = useState<StarredMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const appStateRef = useRef(AppState.currentState);
  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      appStateRef.current = next;
    });
    return () => sub.remove();
  }, []);

  const loadInbox = useCallback(
    async (mode: 'initial' | 'pull' | 'silent' = 'initial') => {
      if (mode === 'silent' && appStateRef.current !== 'active') return;
      if (mode === 'pull') setRefreshing(true);
      else if (mode === 'initial') setLoading(true);

      try {
        if (folder === 'starred') {
          const res = await api.get<{ messages?: StarredMessageItem[] }>(
            `/api/chat/starred?lang=${locale}`,
            { auth: true }
          );
          const allStarred = res.messages || [];
          const filtered = debouncedSearch
            ? allStarred.filter((m) =>
                `${m.senderName || ''} ${m.text || ''}`
                  .toLowerCase()
                  .includes(debouncedSearch.toLowerCase())
              )
            : allStarred;
          setStarredMessages(filtered);
          setError('');
        } else {
          const q = new URLSearchParams();
          if (folder !== 'all') q.set('folder', folder);
          if (debouncedSearch) q.set('q', debouncedSearch);
          if (mode === 'silent') q.set('ensure', 'false');
          const res = await api.get<{ conversations?: ConversationSummary[] }>(
            `/api/chat/conversations?${q.toString()}`,
            { auth: true }
          );
          setConversations(res.conversations || []);
          setError('');
        }
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (!hasLoadedOnceRef.current || mode !== 'silent') {
          setError(err instanceof Error ? err.message : t.common.errorGeneric);
        }
      } finally {
        if (mode === 'initial') setLoading(false);
        if (mode === 'pull') setRefreshing(false);
      }
    },
    [debouncedSearch, folder, locale, t.common.errorGeneric]
  );

  useFocusEffect(
    useCallback(() => {
      void loadInbox(hasLoadedOnceRef.current ? 'silent' : 'initial');
      const interval = setInterval(() => {
        if (appStateRef.current === 'active') {
          void loadInbox('silent');
        }
      }, 7000);
      return () => clearInterval(interval);
    }, [loadInbox])
  );

  useEffect(() => {
    void loadInbox('initial');
  }, [folder, debouncedSearch, loadInbox]);

  const folders = [
    { id: 'all', ar: 'الكل', en: 'All' },
    { id: 'unread', ar: 'غير المقروءة', en: 'Unread' },
    { id: 'direct', ar: 'طلابي (١-لـ-١)', en: 'Students' },
    { id: 'circle', ar: 'الحلقات الجماعية', en: 'Circles' },
    { id: 'guardian', ar: 'أولياء الأمور', en: 'Guardians' },
    { id: 'channel', ar: 'قناتي الإرشادية', en: 'My Channel' },
    { id: 'starred', ar: '⭐ المميزة', en: '⭐ Starred' },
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

  const isStarredMode = folder === 'starred';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <IslamicHero
        title={locale === 'ar' ? 'مركز محادثات المعلم' : 'Teacher Messenger'}
        subtitle={
          locale === 'ar'
            ? 'تابع تسميع طلابك وحلقاتك وأولياء الأمور في مكان واحد'
            : 'Manage student recitations, circles & guardian threads'
        }
        isRTL={isRTL}
        compact
      />

      <View style={[styles.topControls, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}>
        <View
          style={[
            styles.searchBox,
            { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
          ]}
        >
          <Search size={16} color={palette.textTertiary} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={
              isStarredMode
                ? locale === 'ar' ? 'ابحث في الرسائل المميزة...' : 'Search starred messages...'
                : locale === 'ar' ? 'ابحث باسم الطالب أو الحلقة...' : 'Search students or circles...'
            }
            placeholderTextColor={palette.textTertiary}
            style={[styles.searchInput, { textAlign: align, color: palette.text }]}
          />
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.foldersRow, { flexDirection: rowDir }]}
        >
          {folders.map((f) => {
            const active = folder === f.id;
            return (
              <Pressable
                key={f.id}
                onPress={() => setFolder(f.id)}
                style={[
                  styles.folderChip,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                  active && styles.folderChipActive,
                ]}
                accessibilityRole="button"
              >
                <Text
                  style={[
                    styles.folderText,
                    { color: palette.textSecondary },
                    active && styles.folderTextActive,
                  ]}
                >
                  {locale === 'ar' ? f.ar : f.en}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {isStarredMode ? (
        <FlatList
          data={starredMessages}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadInbox('pull')}
              tintColor={palette.emerald}
              colors={[colors.emerald]}
            />
          }
          ListEmptyComponent={
            loading ? (
              <StateView mode="loading" title={t.common.loading} />
            ) : error ? (
              <StateView
                mode="error"
                title={t.common.errorTitle}
                description={error}
                actionLabel={t.common.retry}
                onAction={() => void loadInbox('initial')}
              />
            ) : (
              <StateView
                mode="empty"
                title={locale === 'ar' ? 'لا توجد رسائل مميزة بنجمة بعد' : 'No starred messages yet'}
                description={
                  locale === 'ar'
                    ? 'اضغط مطولاً على أي رسالة مهمة داخل المحادثة لحفظها في كشكول الفوائد.'
                    : 'Long-press any message in a thread to bookmark it here.'
                }
              />
            )
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push(`/chat/${encodeURIComponent(item.conversation)}` as never)}
              style={({ pressed }) => [
                styles.starredCard,
                { backgroundColor: palette.surface, borderColor: palette.border },
                pressed && { opacity: 0.88 },
              ]}
            >
              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <View style={[styles.titleWrap, { flexDirection: rowDir }]}>
                  <Star size={14} color={palette.gold} fill={palette.gold} />
                  <Text style={[styles.chatTitle, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                    {item.senderName || (locale === 'ar' ? 'رسالة مميزة' : 'Starred Message')}
                  </Text>
                </View>
                <Text style={[styles.timeText, { color: palette.textTertiary }]}>
                  {formatTime(item.createdAt)}
                </Text>
              </View>
              <Text style={[styles.previewText, { textAlign: align, color: palette.textSecondary }]} numberOfLines={3}>
                {item.text || (item.kind === 'voice' ? '🎤 رسالة صوتية' : '📎 مرفق')}
              </Text>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={conversations}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadInbox('pull')}
              tintColor={palette.emerald}
              colors={[colors.emerald]}
            />
          }
          ListEmptyComponent={
            loading ? (
              <StateView mode="loading" title={t.common.loading} />
            ) : error ? (
              <StateView
                mode="error"
                title={t.common.errorTitle}
                description={error}
                actionLabel={t.common.retry}
                onAction={() => void loadInbox('initial')}
              />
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
            const hasDraft = Boolean(item.draftText && item.draftText.trim());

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
                      {item.type === 'guardian_teacher' && <Shield size={13} color={palette.gold} />}
                      {item.type === 'group_circle' && <Users size={13} color={palette.emerald} />}
                      {item.type === 'teacher_channel' && <Megaphone size={13} color={palette.gold} />}
                      <Text style={[styles.chatTitle, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                        {titleText}
                      </Text>
                    </View>
                    <Text style={[styles.timeText, { color: palette.textTertiary }]}>
                      {formatTime(item.lastMessageAt)}
                    </Text>
                  </View>

                  <Text style={[styles.subText, { textAlign: align, color: palette.textTertiary }]} numberOfLines={1}>
                    {subText}
                  </Text>

                  <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 2 }]}>
                    {hasDraft ? (
                      <Text style={[styles.draftText, { textAlign: align }]} numberOfLines={1}>
                        {locale === 'ar' ? `مسودة: ${item.draftText}` : `Draft: ${item.draftText}`}
                      </Text>
                    ) : (
                      <Text
                        style={[styles.previewText, { textAlign: align, color: palette.textSecondary }]}
                        numberOfLines={1}
                      >
                        {item.lastMessagePreview?.text ||
                          (locale === 'ar' ? 'اضغط لبدء التوجيه والمحادثة...' : 'Tap to message...')}
                      </Text>
                    )}

                    <View style={[styles.badgesWrap, { flexDirection: rowDir }]}>
                      {item.isMuted && <BellOff size={13} color={palette.textTertiary} />}
                      {item.isPinned && <Pin size={13} color={palette.gold} />}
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
      )}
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
    minHeight: 44,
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
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderChipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  folderText: { fontFamily: fonts.bold, fontSize: 12 },
  folderTextActive: { color: colors.white },
  list: { padding: spacing.md, gap: spacing.sm, paddingBottom: 40 },
  chatRow: {
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.md,
    borderWidth: 1,
    ...shadows.card,
  },
  starredCard: {
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: 6,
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
  subText: { fontFamily: fonts.regular, fontSize: 11 },
  previewText: { flex: 1, fontFamily: fonts.medium, fontSize: 13 },
  draftText: { flex: 1, fontFamily: fonts.bold, fontSize: 13, color: colors.warning },
  timeText: { fontFamily: fonts.regular, fontSize: 11 },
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
