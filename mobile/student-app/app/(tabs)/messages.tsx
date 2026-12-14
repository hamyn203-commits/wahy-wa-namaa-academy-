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
import { Redirect, useRouter } from 'expo-router';
import {
  BellOff,
  Megaphone,
  MessageCircle,
  Pin,
  Search,
  Shield,
  Star,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { isManagedKidUser } from '../../src/lib/childHelpers';
import { IslamicHero } from '../../src/components/IslamicHero';
import { StateView } from '../../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

interface ConversationSummary {
  _id: string;
  type: 'direct' | 'group_circle' | 'guardian_teacher' | 'teacher_channel';
  folder: string;
  title: { ar: string; en: string };
  subtitle: { ar: string; en: string };
  myRole: string;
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
  text: string;
  kind: string;
  createdAt: string;
}

export default function StudentMessagesInboxScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const isManagedKid = isManagedKidUser(user);
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [folder, setFolder] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [starred, setStarred] = useState<StarredMessageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadInbox = useCallback(async (isPull = false) => {
    if (isManagedKid) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (isPull) setRefreshing(true);
    else setLoading(true);
    try {
      if (folder === 'starred') {
        const res = await api.get<{ messages?: StarredMessageItem[] }>(
          `/api/chat/starred?lang=${encodeURIComponent(locale)}`,
          { auth: true }
        );
        setStarred(res.messages || []);
      } else {
        const q = new URLSearchParams();
        if (folder !== 'all') q.set('folder', folder);
        if (search.trim()) q.set('q', search.trim());
        const res = await api.get<{ conversations?: ConversationSummary[] }>(
          `/api/chat/conversations?${q.toString()}`,
          { auth: true }
        );
        setConversations(res.conversations || []);
      }
    } catch {
      // Keep existing state on transient glitch
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [folder, search, locale, isManagedKid]);

  useEffect(() => {
    if (isManagedKid) return undefined;
    void loadInbox(false);
    const interval = setInterval(() => void loadInbox(true), 8000);
    return () => clearInterval(interval);
  }, [loadInbox, isManagedKid]);

  if (isManagedKid) {
    return <Redirect href="/(tabs)" />;
  }

  const folders = [
    { id: 'all', ar: 'الكل', en: 'All' },
    { id: 'unread', ar: 'غير المقروءة', en: 'Unread' },
    { id: 'direct', ar: 'معلمي', en: 'My Tutor' },
    { id: 'circle', ar: 'الحلقات', en: 'Circles' },
    { id: 'channel', ar: 'القنوات', en: 'Channels' },
    ...(user?.role === 'guardian' ? [{ id: 'guardian', ar: 'الأبناء', en: 'Family' }] : []),
    { id: 'starred', ar: '⭐ الفوائد', en: '⭐ Starred' },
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
    <SafeAreaView style={styles.safe} edges={['top']}>
      <IslamicHero
        title={locale === 'ar' ? 'المحادثات والتواصل' : 'Academy Messenger'}
        subtitle={
          locale === 'ar'
            ? 'تواصل مباشر مع معلمك وحلقاتك القرآنية بالصوت والنص والمرفقات'
            : 'Instant voice, text & study material chat with your tutor'
        }
        isRTL={isRTL}
        compact
      />

      <View style={styles.topControls}>
        <View style={[styles.searchBox, { flexDirection: rowDir }]}>
          <Search size={16} color={colors.textTertiary} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={locale === 'ar' ? 'ابحث في المحادثات...' : 'Search chats...'}
            placeholderTextColor={colors.textTertiary}
            style={[styles.searchInput, { textAlign: align }]}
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

      {folder === 'starred' ? (
        <FlatList
          data={starred}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <StateView
              mode={loading ? 'loading' : 'empty'}
              title={locale === 'ar' ? 'كشكول الفوائد المميزة بنجمة' : 'Starred Benefits'}
              description={
                locale === 'ar'
                  ? 'اضغط مطولاً على أي رسالة أو ملاحظة تجويدية لتمييزها بنجمة والرجوع إليها هنا.'
                  : 'Long-press any message in a chat to star it for quick review.'
              }
            />
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push(`/chat/${encodeURIComponent(item.conversation)}` as never)}
              style={styles.starredCard}
            >
              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <Text style={styles.starredSender}>{item.senderName}</Text>
                <Star size={14} color={colors.goldDark} fill={colors.gold} />
              </View>
              <Text style={[styles.starredBody, { textAlign: align }]} numberOfLines={3}>
                {item.text || (item.kind === 'voice' ? '🎤 رسالة صوتية' : '📎 مرفق تعليمي')}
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
                title={locale === 'ar' ? 'لا توجد محادثات بعد' : 'No conversations yet'}
                description={
                  locale === 'ar'
                    ? 'احجز حصتك التجريبية أو اشترك مع معلمك لتفعل محادثتك الدائمة تلقائياً.'
                    : 'Book a trial or enroll with a tutor to start chatting.'
                }
                actionLabel={locale === 'ar' ? 'الدعم الفني المباشر' : 'Live Support'}
                onAction={() => router.push('/support')}
              />
            )
          }
          renderItem={({ item }) => {
            const titleText = locale === 'ar' ? item.title.ar : (item.title.en || item.title.ar);
            const subText = locale === 'ar' ? item.subtitle.ar : (item.subtitle.en || item.subtitle.ar);

            return (
              <Pressable
                onPress={() => router.push(`/chat/${encodeURIComponent(item._id)}` as never)}
                style={({ pressed }) => [styles.chatRow, { flexDirection: rowDir }, pressed && { opacity: 0.88 }]}
              >
                <View style={styles.avatar}>
                  <Text style={styles.avatarLetter}>{String(titleText || 'م').trim().slice(0, 1)}</Text>
                </View>

                <View style={styles.chatBody}>
                  <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                    <View style={[styles.titleWrap, { flexDirection: rowDir }]}>
                      {item.myRole === 'guardian_observer' && <Shield size={13} color={colors.goldDark} />}
                      {item.type === 'group_circle' && <Users size={13} color={colors.emerald} />}
                      {item.type === 'teacher_channel' && <Megaphone size={13} color={colors.goldDark} />}
                      <Text style={[styles.chatTitle, { textAlign: align }]} numberOfLines={1}>
                        {titleText}
                      </Text>
                    </View>
                    <Text style={styles.timeText}>{formatTime(item.lastMessageAt)}</Text>
                  </View>

                  <Text style={[styles.subText, { textAlign: align }]} numberOfLines={1}>
                    {subText}
                  </Text>

                  <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 2 }]}>
                    {item.draftText ? (
                      <Text style={[styles.draftText, { textAlign: align }]} numberOfLines={1}>
                        {locale === 'ar' ? `مسودة: ${item.draftText}` : `Draft: ${item.draftText}`}
                      </Text>
                    ) : (
                      <Text style={[styles.previewText, { textAlign: align }]} numberOfLines={1}>
                        {item.lastMessagePreview?.text || (locale === 'ar' ? 'ابدأ المحادثة الآن...' : 'Start chatting...')}
                      </Text>
                    )}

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
      )}

      {/* Quick Floating Shortcut to Academy Support */}
      <Pressable
        onPress={() => router.push('/support')}
        style={[styles.supportFab, isRTL ? { left: spacing.lg } : { right: spacing.lg }]}
        accessibilityRole="button"
      >
        <MessageCircle size={18} color={colors.white} />
        <Text style={styles.supportFabText}>
          {locale === 'ar' ? 'الدعم الفني' : 'Support'}
        </Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ivory },
  topControls: {
    backgroundColor: colors.white,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSoft,
    gap: spacing.sm,
  },
  searchBox: {
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.textPrimary,
    paddingVertical: 6,
  },
  foldersRow: {
    gap: spacing.xs,
    paddingVertical: 2,
  },
  folderChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.ivory,
    borderWidth: 1,
    borderColor: colors.border,
  },
  folderChipActive: {
    backgroundColor: colors.emerald,
    borderColor: colors.emerald,
  },
  folderText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.textSecondary,
  },
  folderTextActive: {
    color: colors.white,
  },
  list: {
    padding: spacing.md,
    gap: spacing.sm,
    paddingBottom: 92,
  },
  chatRow: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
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
  avatarLetter: {
    fontFamily: fonts.bold,
    fontSize: 18,
    color: colors.white,
  },
  chatBody: {
    flex: 1,
    gap: 2,
  },
  rowBetween: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  titleWrap: {
    flex: 1,
    alignItems: 'center',
    gap: 5,
  },
  chatTitle: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.textPrimary,
  },
  subText: {
    fontFamily: fonts.regular,
    fontSize: 11,
    color: colors.textTertiary,
  },
  previewText: {
    flex: 1,
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.textSecondary,
  },
  draftText: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.danger,
  },
  timeText: {
    fontFamily: fonts.regular,
    fontSize: 11,
    color: colors.textTertiary,
  },
  badgesWrap: {
    alignItems: 'center',
    gap: 6,
  },
  unreadPill: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: colors.white,
  },
  starredCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.gold,
    gap: 4,
  },
  starredSender: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.emeraldDark,
  },
  starredBody: {
    fontFamily: fonts.medium,
    fontSize: 13,
    color: colors.textPrimary,
  },
  supportFab: {
    position: 'absolute',
    bottom: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingVertical: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldDark,
    ...shadows.elevated,
  },
  supportFabText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.white,
  },
});
