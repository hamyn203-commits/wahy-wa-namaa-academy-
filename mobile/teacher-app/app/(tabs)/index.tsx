import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  Clock,
  Film,
  Megaphone,
  MessageSquare,
  Moon,
  Radio,
  Share2,
  Sparkles,
  Star,
  Sun,
  UserRound,
  Users,
  Video,
  Wallet,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { SITE_URL } from '../../src/lib/config';
import { swrCache } from '../../src/lib/cache';
import { getNextUpcomingSession, getSessionJoinGate, resolveSessionJoinError } from '../../src/lib/contracts';
import { formatCurrency, formatDateTime, getSessionTitle, isSessionLiveSoon } from '../../src/lib/formatters';
import { syncLocalSessionReminders } from '../../src/lib/reminders';
import {
  RetentionRadarResponse,
  TeacherFinanceState,
  TeacherSession,
  TeacherStats,
  TeacherTaskItem,
} from '../../src/types/teacher';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PreClassBriefModal } from '../../src/components/PreClassBriefModal';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { SkeletonDashboard } from '../../src/components/SkeletonCard';
import { StateView } from '../../src/components/StateView';
import { StatTile } from '../../src/components/StatTile';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

interface TrainingRoomInviteItem {
  roomId: string;
  title: string;
  description?: string;
  scheduledStartAt?: string | null;
  startsInMinutes?: number;
  isLive?: boolean;
  rsvpStatus?: 'pending' | 'accepted' | 'declined';
  alreadyJoined?: boolean;
  participantsCount?: number;
}

interface HomeSnapshot {
  stats: TeacherStats | null;
  pendingCount: number;
  submittedTasksCount: number;
  unreadNotifications: number;
  upcomingSessions: TeacherSession[];
  availableEgp: number;
  availableUsd: number;
}

const HOME_CACHE_KEY = 'teacher_home_v2';

function formatCountdown(targetIso: string, locale: 'ar' | 'en'): string | null {
  const diffSec = Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000);
  if (diffSec <= -1800) return null;
  if (diffSec <= 0) return locale === 'ar' ? 'الحصة بدأت الآن!' : 'Live now!';
  if (diffSec > 24 * 3600) return null;
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const clock = hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  return locale === 'ar' ? `تبدأ خلال ${clock}` : `Starts in ${clock}`;
}

/**
 * Isolated 1-second timer pill so Home screen does NOT re-render every second.
 */
const SessionCountdownPill = React.memo(function SessionCountdownPill({
  session,
  locale,
  liveBanner,
  isDark,
}: {
  session: TeacherSession | null;
  locale: 'ar' | 'en';
  liveBanner: string;
  isDark: boolean;
}) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!session?.scheduledAt) return undefined;
    const diffMs = new Date(session.scheduledAt).getTime() - Date.now();
    if (diffMs > 24 * 3600 * 1000 || diffMs < -30 * 60 * 1000) return undefined;

    const id = setInterval(() => {
      if (AppState.currentState === 'active') {
        setTick((n) => (n + 1) % 100000);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [session?.scheduledAt]);

  if (!session) return null;
  const countdownText = formatCountdown(session.scheduledAt, locale);
  const label = countdownText || (isSessionLiveSoon(session) ? liveBanner : null);
  if (!label) return null;

  return (
    <View style={[styles.countdownPill, isDark && { backgroundColor: '#3B181B' }]}>
      <Radio size={12} color={colors.danger} />
      <Text style={styles.countdownText}>{label}</Text>
    </View>
  );
});

export default function TeacherHomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { isDark, palette, toggleTheme } = useTheme();
  const { locale, isRTL, t } = useI18n();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [enteringRoom, setEnteringRoom] = useState(false);
  const [briefSession, setBriefSession] = useState<TeacherSession | null>(null);
  const [radar, setRadar] = useState<RetentionRadarResponse | null>(null);
  const [trainingInvites, setTrainingInvites] = useState<TrainingRoomInviteItem[]>([]);
  const [rsvpBusyId, setRsvpBusyId] = useState('');
  const [portfolioMeta, setPortfolioMeta] = useState<{
    slug: string;
    teacherId: string;
    viewsCount: number;
    approved: number;
    pending: number;
  } | null>(null);

  const [snapshot, setSnapshot] = useState<HomeSnapshot>({
    stats: null,
    pendingCount: 0,
    submittedTasksCount: 0,
    unreadNotifications: 0,
    upcomingSessions: [],
    availableEgp: 0,
    availableUsd: 0,
  });

  const snapshotRef = useRef<HomeSnapshot>(snapshot);
  snapshotRef.current = snapshot;
  const hasLoadedRef = useRef(false);

  const loadDashboard = useCallback(
    async (mode: 'initial' | 'refresh' | 'focus' = 'initial') => {
      if (mode === 'refresh') {
        setRefreshing(true);
      } else if (mode === 'initial') {
        const cached = await swrCache.get<HomeSnapshot>(HOME_CACHE_KEY);
        if (cached) {
          setSnapshot(cached);
          snapshotRef.current = cached;
          setLoading(false);
          hasLoadedRef.current = true;
        } else {
          setLoading(true);
        }
      }
      setLoadError(false);

      try {
        const results = await Promise.allSettled([
          api.get<TeacherStats>('/api/teachers/dashboard/stats', { auth: true }),
          api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?type=trial&status=pending', { auth: true }),
          api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?type=regular&status=pending', { auth: true }),
          api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?status=accepted&limit=30', { auth: true }),
          api.get<{ tasks?: TeacherTaskItem[] }>('/api/teachers/dashboard/tasks', { auth: true }),
          api.get<TeacherFinanceState>('/api/finance/teacher/balance', { auth: true }),
          api.get<{ count?: number; unreadCount?: number }>('/api/notifications/unread-count', { auth: true }),
          api.get<RetentionRadarResponse>('/api/teachers/dashboard/retention-radar', { auth: true }),
          api.get<{ invites?: TrainingRoomInviteItem[] }>('/api/live/training/my-invites', { auth: true }),
          api.get<{ trials?: Array<{ _id: string; scheduleMode?: string; negotiationMessages?: unknown[] }> }>('/api/trials?status=pending&limit=20', { auth: true }),
          api.get<{
            teacher?: { _id?: string; slug?: string; portfolioStats?: { viewsCount?: number } };
            counts?: { approved?: number; pending?: number };
          }>('/api/teacher-portfolio/mine', { auth: true }),
        ]);

        const [statsRes, trialsRes, regRes, upRes, tasksRes, finRes, notifRes, radarRes, trainingInvRes, trialNegRes, portfolioRes] = results;
        if (portfolioRes.status === 'fulfilled' && portfolioRes.value?.teacher) {
          setPortfolioMeta({
            slug: String(portfolioRes.value.teacher.slug || ''),
            teacherId: String(portfolioRes.value.teacher._id || ''),
            viewsCount: Number(portfolioRes.value.teacher.portfolioStats?.viewsCount || 0),
            approved: Number(portfolioRes.value.counts?.approved || 0),
            pending: Number(portfolioRes.value.counts?.pending || 0),
          });
        }
        if (radarRes.status === 'fulfilled' && radarRes.value) {
          setRadar(radarRes.value);
        }
        if (trainingInvRes.status === 'fulfilled' && Array.isArray(trainingInvRes.value?.invites)) {
          setTrainingInvites(trainingInvRes.value.invites);
        }
        const prev = snapshotRef.current;

        const allFailed = results.every((r) => r.status === 'rejected');
        if (allFailed) {
          if (!prev.stats) setLoadError(true);
          return;
        }

        const nextStats = statsRes.status === 'fulfilled' ? statsRes.value : prev.stats;
        const negTrialsCount = trialNegRes.status === 'fulfilled' && Array.isArray(trialNegRes.value?.trials)
          ? trialNegRes.value.trials.filter(
              (item) => item.scheduleMode === 'negotiate_with_teacher'
                || (Array.isArray(item.negotiationMessages) && item.negotiationMessages.length > 0)
            ).length
          : 0;
        const nextPending =
          trialsRes.status === 'fulfilled' || regRes.status === 'fulfilled' || trialNegRes.status === 'fulfilled'
            ? (trialsRes.status === 'fulfilled' ? trialsRes.value.sessions?.length || 0 : 0) +
              (regRes.status === 'fulfilled' ? regRes.value.sessions?.length || 0 : 0) +
              negTrialsCount
            : prev.pendingCount;
        const nextUpcoming =
          upRes.status === 'fulfilled'
            ? [...(upRes.value.sessions || [])].sort(
                (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
              )
            : prev.upcomingSessions;
        const nextSubmitted =
          tasksRes.status === 'fulfilled'
            ? (tasksRes.value.tasks || []).filter((item) => item.status === 'submitted').length
            : prev.submittedTasksCount;
        const nextAvailEgp =
          finRes.status === 'fulfilled'
            ? Number(finRes.value.balances?.EGP?.available || 0)
            : prev.availableEgp;
        const nextAvailUsd =
          finRes.status === 'fulfilled'
            ? Number(finRes.value.balances?.USD?.available || 0)
            : prev.availableUsd;
        const nextUnread =
          notifRes.status === 'fulfilled'
            ? Number(notifRes.value.unreadCount ?? notifRes.value.count ?? 0)
            : prev.unreadNotifications;

        const nextSnap: HomeSnapshot = {
          stats: nextStats,
          pendingCount: nextPending,
          submittedTasksCount: nextSubmitted,
          unreadNotifications: nextUnread,
          upcomingSessions: nextUpcoming,
          availableEgp: nextAvailEgp,
          availableUsd: nextAvailUsd,
        };
        setSnapshot(nextSnap);
        snapshotRef.current = nextSnap;
        hasLoadedRef.current = true;
        void swrCache.set(HOME_CACHE_KEY, nextSnap);
        void syncLocalSessionReminders(nextUpcoming, locale);
      } catch {
        if (!snapshotRef.current.stats) setLoadError(true);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [locale]
  );

  useFocusEffect(
    useCallback(() => {
      void loadDashboard(hasLoadedRef.current ? 'focus' : 'initial');
    }, [loadDashboard])
  );

  const { stats, pendingCount, submittedTasksCount, unreadNotifications, upcomingSessions, availableEgp, availableUsd } =
    snapshot;

  const nextSession = useMemo(() => getNextUpcomingSession(upcomingSessions), [upcomingSessions]);

  const todaySessions = useMemo(() => {
    const todayKey = new Date().toDateString();
    return upcomingSessions.filter((s) => new Date(s.scheduledAt).toDateString() === todayKey);
  }, [upcomingSessions]);

  const handleTrainingRsvp = async (roomId: string, status: 'accepted' | 'declined') => {
    if (rsvpBusyId) return;
    setRsvpBusyId(`${roomId}:${status}`);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    try {
      await api.post(`/api/live/sessions/${encodeURIComponent(roomId)}/training/rsvp`, { status }, { auth: true });
      setTrainingInvites((prev) =>
        prev.map((inv) => (inv.roomId === roomId ? { ...inv, rsvpStatus: status } : inv))
      );
    } catch {
      Alert.alert(t.common.errorTitle, t.common.errorGeneric);
    } finally {
      setRsvpBusyId('');
    }
  };

  const activeTrainingInvites = useMemo(
    () => trainingInvites.filter((inv) => inv.rsvpStatus !== 'declined'),
    [trainingInvites]
  );

  const handleEnterRoom = async (session: TeacherSession) => {
    if (enteringRoom) return;
    const joinGate = getSessionJoinGate(session, locale, { openLabel: t.home.enterRoom });
    if (!joinGate.canJoin) {
      Alert.alert(t.common.errorTitle, joinGate.hint || joinGate.label);
      return;
    }
    setEnteringRoom(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      const isGroup = session.type === 'group_circle';
      const room = await api.post<{ roomId?: string }>(
        '/api/live/sessions',
        {
          title: isGroup
            ? session.circle?.name || t.sessions.typeGroup
            : `${locale === 'ar' ? 'حلقة' : 'Session'} ${session.student?.name || t.common.studentFallback}`,
          description: isGroup ? t.sessions.typeGroup : t.sessions.typeRegular,
          subject: 'quran',
          sessionId: session._id,
        },
        { auth: true }
      );
      if (room.roomId) {
        router.push({
          pathname: '/live/[roomId]',
          params: { roomId: room.roomId, sessionId: session._id },
        });
      }
    } catch (err) {
      const feedback = resolveSessionJoinError(err, locale);
      Alert.alert(t.common.errorTitle, feedback.message);
      // Server rejected the join window: refresh lifecycle fields so the button matches server truth.
      if (feedback.isOutsideJoinWindow) void loadDashboard('focus');
    } finally {
      setEnteringRoom(false);
    }
  };

  const quickShortcuts = [
    { key: 'profile', label: isRTL ? 'ملفي وإجازاتي' : 'Profile & Ijazahs', route: '/profile' as const, icon: UserRound, bg: palette.emeraldSoft, color: palette.emerald },
    { key: 'portfolio', label: isRTL ? 'معرض أعمالي ومشاركته' : 'My Portfolio & Share', route: '/portfolio' as const, icon: Film, bg: palette.goldSoft, color: palette.gold },
    { key: 'mushaf', label: isRTL ? 'مصحف التصحيح' : 'Mushaf Board', route: '/mushaf-board' as const, icon: BookOpenCheck, bg: palette.emeraldSoft, color: palette.emerald },
    { key: 'queue', label: isRTL ? 'طابور التسميع' : 'Circle Queue', route: '/circle-queue' as const, icon: Users, bg: isDark ? '#123236' : colors.tealSoft, color: isDark ? '#5EEAD4' : colors.teal },
    { key: 'ai', label: isRTL ? 'المساعد الذكي AI' : 'AI Copilot', route: '/ai-copilot' as const, icon: Sparkles, bg: palette.emeraldSoft, color: palette.emerald },
    { key: 'award', label: isRTL ? 'بطاقة إنجاز' : 'Award Card', route: '/achievement-card' as const, icon: Award, bg: palette.goldSoft, color: palette.gold },
    { key: 'wallet', label: t.home.wallet, route: '/wallet' as const, icon: Wallet, bg: palette.goldSoft, color: palette.gold },
    { key: 'schedule', label: t.home.schedule, route: '/schedule' as const, icon: CalendarDays, bg: palette.emeraldSoft, color: palette.emerald },
    { key: 'updates', label: t.home.updates, route: '/updates' as const, icon: Megaphone, bg: isDark ? '#123236' : colors.tealSoft, color: isDark ? '#5EEAD4' : colors.teal },
    { key: 'analytics', label: t.home.analytics, route: '/analytics' as const, icon: BarChart3, bg: isDark ? '#142645' : colors.infoSoft, color: isDark ? '#93C5FD' : colors.info },
  ];

  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const balanceDisplay =
    availableUsd > 0
      ? `${formatCurrency(availableEgp, 'EGP', locale)} + ${formatCurrency(availableUsd, 'USD', locale)}`
      : formatCurrency(availableEgp, 'EGP', locale);
  const nextJoinGate = nextSession ? getSessionJoinGate(nextSession, locale, { openLabel: t.home.enterRoom }) : null;
  const nextJoinOpensAt = nextJoinGate?.state === 'closed_before' ? nextJoinGate.opensAt : null;

  // Ask the server to recompute lifecycle.joinOpen once the announced opening time arrives.
  useEffect(() => {
    if (!nextJoinOpensAt) return undefined;
    const delay = Date.parse(nextJoinOpensAt) - Date.now() + 1500;
    if (!Number.isFinite(delay) || delay <= 0 || delay > 24 * 60 * 60 * 1000) return undefined;
    const timer = setTimeout(() => {
      void loadDashboard('focus');
    }, delay);
    return () => clearTimeout(timer);
  }, [nextJoinOpensAt, loadDashboard]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadDashboard('refresh')}
            tintColor={palette.emerald}
            colors={[colors.emerald]}
          />
        }
      >
        <IslamicHero
          badge={t.brand.name}
          title={`${t.home.greeting} ${user?.name || ''}`}
          subtitle={t.brand.subtitle}
          isRTL={isRTL}
          rightSlot={
            <>
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  toggleTheme();
                }}
                style={styles.iconBtn}
                accessibilityRole="button"
                accessibilityLabel={isRTL ? 'تبديل المظهر' : 'Toggle Theme'}
              >
                {isDark ? <Sun size={19} color={colors.goldBright} /> : <Moon size={19} color={colors.goldBright} />}
              </Pressable>
              <Pressable
                onPress={() => router.push('/notifications')}
                style={styles.iconBtn}
                accessibilityRole="button"
                accessibilityLabel={t.home.notifications}
              >
                <Bell size={19} color={colors.textInverse} />
                {unreadNotifications > 0 ? (
                  <View style={styles.badgeCount}>
                    <Text style={styles.badgeCountText}>
                      {unreadNotifications > 9 ? '9+' : unreadNotifications}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
              <View style={styles.heroLogoRing}>
                <Image
                  source={require('../../assets/icon.png')}
                  style={styles.heroLogo}
                  resizeMode="cover"
                  accessibilityLabel={t.brand.name}
                />
              </View>
            </>
          }
        />

        <View style={styles.body}>
          {loading ? (
            <SkeletonDashboard />
          ) : loadError ? (
            <StateView
              mode="error"
              title={t.common.errorTitle}
              description={t.common.errorGeneric}
              actionLabel={t.common.retry}
              onAction={() => void loadDashboard('initial')}
            />
          ) : (
            <>
              {activeTrainingInvites.map((inv) => (
                <View
                  key={inv.roomId}
                  style={[
                    styles.trainingCard,
                    {
                      backgroundColor: isDark ? '#0E2E26' : '#ECFDF5',
                      borderColor: isDark ? '#10B981' : colors.emerald,
                    },
                  ]}
                >
                  <View style={[styles.trainingHead, { flexDirection: rowDir }]}>
                    <View style={styles.trainingLivePill}>
                      <Radio size={12} color={colors.white} />
                      <Text style={styles.trainingLivePillText}>
                        {inv.startsInMinutes && inv.startsInMinutes > 0
                          ? isRTL
                            ? `تدريب يبدأ خلال ${inv.startsInMinutes} د`
                            : `Starts in ${inv.startsInMinutes}m`
                          : isRTL
                            ? 'دعوة تدريب مباشر الآن'
                            : 'Live Training Summon'}
                      </Text>
                    </View>
                    {inv.rsvpStatus === 'accepted' ? (
                      <Text style={[styles.trainingRsvpDone, { color: palette.emerald }]}>
                        {isRTL ? 'تم تأكيد الحضور ✅' : 'Confirmed ✅'}
                      </Text>
                    ) : null}
                  </View>

                  <Text style={[styles.trainingTitle, { textAlign: align, color: palette.text }]}>
                    {inv.title}
                  </Text>
                  <Text style={[styles.trainingSub, { textAlign: align, color: palette.textSecondary }]}>
                    {isRTL
                      ? 'دعاك مدير الأكاديمية لحضور تدريب عملي على الغرفة التعليمية — اضغط للدخول المباشر.'
                      : 'Academy director invited you to a live classroom training — tap to join directly.'}
                  </Text>

                  <View style={styles.trainingActions}>
                    <PrimaryButton
                      label={isRTL ? 'دخول غرفة التدريب الآن' : 'Join Training Room Now'}
                      onPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                        router.push({ pathname: '/live/[roomId]', params: { roomId: inv.roomId } });
                      }}
                      icon={<Video size={17} color={colors.textInverse} />}
                    />
                    {inv.rsvpStatus === 'pending' ? (
                      <View style={[styles.trainingRsvpRow, { flexDirection: rowDir }]}>
                        <Pressable
                          disabled={Boolean(rsvpBusyId)}
                          onPress={() => void handleTrainingRsvp(inv.roomId, 'accepted')}
                          style={[styles.trainingRsvpBtn, { borderColor: palette.emerald, backgroundColor: palette.surface }]}
                          accessibilityRole="button"
                        >
                          <Text style={[styles.trainingRsvpBtnText, { color: palette.emerald }]}>
                            {isRTL ? 'سأحضر ✅' : 'I’ll Join ✅'}
                          </Text>
                        </Pressable>
                        <Pressable
                          disabled={Boolean(rsvpBusyId)}
                          onPress={() => void handleTrainingRsvp(inv.roomId, 'declined')}
                          style={[styles.trainingRsvpBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
                          accessibilityRole="button"
                        >
                          <Text style={[styles.trainingRsvpBtnText, { color: palette.textSecondary }]}>
                            {isRTL ? 'أعتذر الآن' : 'Decline'}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>
              ))}

              {pendingCount > 0 ? (
                <Pressable
                  onPress={() => router.push('/(tabs)/sessions')}
                  style={[
                    styles.alertCard,
                    {
                      flexDirection: rowDir,
                      backgroundColor: isDark ? '#332410' : colors.warningSoft,
                      borderColor: isDark ? '#704D1C' : '#F5D08A',
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <View style={[styles.alertIcon, { backgroundColor: palette.surface }]}>
                    <Clock size={20} color={colors.warning} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.alertTitle, { textAlign: align, color: isDark ? colors.goldBright : colors.warning }]}>
                      {t.home.pendingAlert.replace('{count}', String(pendingCount))}
                    </Text>
                  </View>
                  <View style={styles.alertChip}>
                    <Text style={styles.alertChipText}>{t.home.reviewNow}</Text>
                  </View>
                </Pressable>
              ) : null}

              {submittedTasksCount > 0 ? (
                <Pressable
                  onPress={() => router.push('/(tabs)/homework')}
                  style={[
                    styles.hwCard,
                    {
                      flexDirection: rowDir,
                      backgroundColor: palette.emeraldSoft,
                      borderColor: palette.border,
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <View style={[styles.hwIcon, { backgroundColor: palette.surface }]}>
                    <BookOpenCheck size={20} color={palette.emerald} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.hwTitle, { textAlign: align, color: palette.text }]}>
                      {t.home.pendingHomeworkTitle}
                    </Text>
                    <Text style={[styles.hwSub, { textAlign: align, color: palette.textSecondary }]}>
                      {t.home.pendingHomeworkSub.replace('{count}', String(submittedTasksCount))}
                    </Text>
                  </View>
                </Pressable>
              ) : null}

              {/* Unevaluated Ended Sessions Alert (Pending Earnings!) */}
              {radar && radar.unevaluatedSessions.count > 0 ? (
                <Pressable
                  onPress={() => {
                    const firstId = radar.unevaluatedSessions.items[0]?._id;
                    if (firstId) {
                      router.push({ pathname: '/(tabs)/sessions', params: { evalSessionId: firstId } });
                    } else {
                      router.push('/(tabs)/sessions');
                    }
                  }}
                  style={[
                    styles.alertCard,
                    {
                      flexDirection: rowDir,
                      backgroundColor: isDark ? '#332410' : colors.warningSoft,
                      borderColor: isDark ? '#704D1C' : '#F5D08A',
                    },
                  ]}
                  accessibilityRole="button"
                >
                  <View style={[styles.alertIcon, { backgroundColor: palette.surface }]}>
                    <CheckCircle2 size={20} color={colors.warning} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.alertTitle, { textAlign: align, color: isDark ? colors.goldBright : colors.warning }]}>
                      {locale === 'ar'
                        ? `${radar.unevaluatedSessions.count} حصة منتهية بانتظار التقييم`
                        : `${radar.unevaluatedSessions.count} ended session(s) awaiting evaluation`}
                    </Text>
                    {radar.unevaluatedSessions.estimatedPendingEgp > 0 ? (
                      <Text style={[styles.hwSub, { textAlign: align, color: palette.textSecondary }]}>
                        {locale === 'ar'
                          ? `قيّمها لإضافة نحو ${formatCurrency(radar.unevaluatedSessions.estimatedPendingEgp, 'EGP', locale)} لمحفظتك`
                          : `Evaluate to credit ~${formatCurrency(radar.unevaluatedSessions.estimatedPendingEgp, 'EGP', locale)}`}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              ) : null}

              {/* Next Upcoming Session + Isolated Live Countdown */}
              <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.sectionHead, { flexDirection: rowDir }]}>
                  <Text style={[styles.sectionTitle, { color: palette.text }]}>{t.home.nextSession}</Text>
                  <SessionCountdownPill
                    session={nextSession}
                    locale={locale}
                    liveBanner={t.home.liveBanner}
                    isDark={isDark}
                  />
                </View>

                {nextSession ? (
                  <View style={[styles.nextBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                    <Text style={[styles.nextName, { textAlign: align, color: palette.text }]}>
                      {getSessionTitle(nextSession, locale)}
                    </Text>
                    <Text style={[styles.nextMeta, { textAlign: align, color: palette.textSecondary }]}>
                      {formatDateTime(nextSession.scheduledAt, locale)} • {nextSession.duration || 60} {t.common.minutes}
                    </Text>
                    <View style={[styles.nextActions, { flexDirection: rowDir }]}>
                      <PrimaryButton
                        label={nextJoinGate ? nextJoinGate.label : t.home.enterRoom}
                        onPress={() => void handleEnterRoom(nextSession)}
                        loading={enteringRoom}
                        disabled={!nextJoinGate?.canJoin}
                        icon={<Video size={16} color={colors.textInverse} />}
                        style={styles.flex}
                      />
                      <PrimaryButton
                        label={locale === 'ar' ? 'التحضير' : 'Brief'}
                        variant="secondary"
                        onPress={() => setBriefSession(nextSession)}
                        icon={<BookOpenCheck size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                      />
                      <PrimaryButton
                        label={t.sessions.chat}
                        variant="secondary"
                        onPress={() => router.push(`/session-chat/${encodeURIComponent(nextSession._id)}`)}
                        icon={<MessageSquare size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                      />
                    </View>
                    {nextJoinGate && !nextJoinGate.canJoin ? (
                      <View
                        style={[
                          styles.joinNotice,
                          { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border },
                        ]}
                      >
                        <Clock size={13} color={colors.warning} />
                        <Text style={[styles.joinNoticeText, { textAlign: align, color: palette.textSecondary }]}>
                          {nextJoinGate.hint}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <View style={styles.emptyNext}>
                    <Text style={[styles.emptyNextTitle, { color: palette.text }]}>{t.home.noUpcoming}</Text>
                    <Text style={[styles.emptyNextDesc, { color: palette.textSecondary }]}>{t.home.noUpcomingDesc}</Text>
                  </View>
                )}
              </View>

              {/* Today Visual Timeline */}
              {todaySessions.length > 0 ? (
                <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                    {isRTL ? `جدول اليوم (${todaySessions.length} حصص)` : `Today's Timeline (${todaySessions.length})`}
                  </Text>
                  {todaySessions.map((sess) => {
                    const timeStr = new Date(sess.scheduledAt).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    const joinGate = getSessionJoinGate(sess, locale, { openLabel: t.home.enterRoom });
                    return (
                      <Pressable
                        key={sess._id}
                        disabled={!joinGate.canJoin}
                        onPress={() => void handleEnterRoom(sess)}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: !joinGate.canJoin }}
                        style={[
                          styles.timelineRow,
                          { flexDirection: rowDir, borderColor: palette.border },
                          !joinGate.canJoin && styles.rowDisabled,
                        ]}
                      >
                        <View style={[styles.timeBadge, { backgroundColor: palette.emeraldSoft }]}>
                          <Text style={[styles.timeBadgeText, { color: palette.emerald }]}>{timeStr}</Text>
                        </View>
                        <View style={styles.flex}>
                          <Text style={[styles.tlName, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                            {getSessionTitle(sess, locale)}
                          </Text>
                          <Text style={[styles.tlSub, { textAlign: align, color: palette.textSecondary }]} numberOfLines={2}>
                            {sess.duration || 60} {t.common.minutes}
                            {!joinGate.canJoin ? ` • ${joinGate.hint || joinGate.label}` : ''}
                          </Text>
                        </View>
                        <Video size={17} color={joinGate.canJoin ? palette.emerald : palette.textTertiary} />
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {/* Retention Early-Warning Radar */}
              {radar && radar.atRiskStudents.length > 0 ? (
                <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <View style={[styles.sectionHead, { flexDirection: rowDir }]}>
                    <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={17} color={colors.warning} />
                      <Text style={[styles.sectionTitle, { color: palette.text }]}>
                        {locale === 'ar' ? 'رادار المتابعة المبكرة للطلاب' : 'Student Retention Radar'}
                      </Text>
                    </View>
                  </View>
                  {radar.atRiskStudents.slice(0, 3).map((item) => {
                    const reason = locale === 'ar'
                      ? item.churnRisk.reasonsAr[0]
                      : item.churnRisk.reasonsEn[0];
                    return (
                      <Pressable
                        key={item.studentId}
                        onPress={() => router.push(`/student/${encodeURIComponent(item.studentId)}` as never)}
                        style={[styles.timelineRow, { flexDirection: rowDir, borderColor: palette.border }]}
                      >
                        <View
                          style={[
                            styles.timeBadge,
                            { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft },
                          ]}
                        >
                          <Text style={[styles.timeBadgeText, { color: colors.danger }]}>
                            {item.churnRisk.level === 'high'
                              ? (locale === 'ar' ? 'عاجل' : 'High')
                              : (locale === 'ar' ? 'تنبيه' : 'Watch')}
                          </Text>
                        </View>
                        <View style={styles.flex}>
                          <Text style={[styles.tlName, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                            {item.name}
                          </Text>
                          {reason ? (
                            <Text style={[styles.tlSub, { textAlign: align, color: palette.textSecondary }]} numberOfLines={1}>
                              {reason}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {/* KPI Stats Grid */}
              <View style={styles.statsGrid}>
                <StatTile
                  label={t.home.statStudents}
                  value={stats?.totalStudents ?? 0}
                  accent="emerald"
                  isRTL={isRTL}
                  icon={<Users size={20} color={palette.emerald} />}
                  onPress={() => router.push('/(tabs)/students')}
                />
                <StatTile
                  label={t.home.statCompleted}
                  value={stats?.totalSessions ?? 0}
                  accent="teal"
                  isRTL={isRTL}
                  icon={<CheckCircle2 size={20} color={isDark ? '#5EEAD4' : colors.teal} />}
                  onPress={() => router.push('/(tabs)/sessions')}
                />
                <StatTile
                  label={t.home.statAvailable}
                  value={balanceDisplay}
                  accent="gold"
                  isRTL={isRTL}
                  icon={<Wallet size={20} color={palette.gold} />}
                  onPress={() => router.push('/wallet')}
                />
                <StatTile
                  label={t.home.statRating}
                  value={(stats?.averageRating ?? 0).toFixed(1)}
                  accent="gold"
                  isRTL={isRTL}
                  icon={<Star size={20} color={palette.gold} />}
                  onPress={() => router.push('/reviews')}
                />
              </View>

              {/* Living Portfolio & Quick Share Strip */}
              <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.emerald }]}>
                <View style={[styles.sectionHead, { flexDirection: rowDir }]}>
                  <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6, flex: 1 }}>
                    <Film size={17} color={palette.emerald} />
                    <Text style={[styles.sectionTitle, { color: palette.text }]} numberOfLines={1}>
                      {isRTL ? 'معرض أعمالك ورابطك العام' : 'Your Public Portfolio & Link'}
                    </Text>
                  </View>
                  {portfolioMeta && portfolioMeta.pending > 0 ? (
                    <View style={{ backgroundColor: palette.goldSoft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill }}>
                      <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: isDark ? palette.gold : colors.goldDark }}>
                        {isRTL ? `${portfolioMeta.pending} قيد المراجعة` : `${portfolioMeta.pending} pending`}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.tlSub, { textAlign: align, color: palette.textSecondary }]}>
                  {portfolioMeta
                    ? isRTL
                      ? `${portfolioMeta.viewsCount} مشاهدة • ${portfolioMeta.approved} عمل منشور${portfolioMeta.slug ? ` • /t/${portfolioMeta.slug}` : ''}`
                      : `${portfolioMeta.viewsCount} views • ${portfolioMeta.approved} live works${portfolioMeta.slug ? ` • /t/${portfolioMeta.slug}` : ''}`
                    : isRTL
                      ? 'ارفع تلاواتك وفيديوهاتك وشارك رابط ملفك لاستقبال طلاب جدد.'
                      : 'Upload recitations and share your profile link to welcome new students.'}
                </Text>
                <View style={{ flexDirection: rowDir, gap: spacing.sm, marginTop: 4 }}>
                  <Pressable
                    onPress={() => router.push('/portfolio')}
                    style={{
                      flex: 1,
                      minHeight: 42,
                      borderRadius: radius.md,
                      backgroundColor: colors.emerald,
                      flexDirection: rowDir,
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                    }}
                    accessibilityRole="button"
                  >
                    <Film size={15} color={colors.textInverse} />
                    <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: colors.textInverse }}>
                      {isRTL ? 'فتح معرض أعمالي' : 'Open Portfolio'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      const shareUrl = portfolioMeta?.slug
                        ? `${SITE_URL}/${locale}/t/${encodeURIComponent(portfolioMeta.slug)}`
                        : portfolioMeta?.teacherId
                          ? `${SITE_URL}/${locale}/teachers/${encodeURIComponent(portfolioMeta.teacherId)}`
                          : '';
                      if (!shareUrl) {
                        router.push('/portfolio');
                        return;
                      }
                      const msg = isRTL
                        ? `السلام عليكم 🌿\nتعرّف على ملفي وتلاواتي في أكاديمية وَحْيٌ وَنَمَاء واحجز حصتك التجريبية المجانية:\n${shareUrl}`
                        : `Assalamu Alaikum 🌿\nExplore my Quran recitations and book a free trial lesson on Wahy Wa Namaa Academy:\n${shareUrl}`;
                      void Share.share({ message: msg, url: shareUrl }).catch(() => {});
                    }}
                    style={{
                      minHeight: 42,
                      paddingHorizontal: spacing.md,
                      borderRadius: radius.md,
                      borderWidth: 1,
                      borderColor: palette.border,
                      backgroundColor: palette.emeraldSoft,
                      flexDirection: rowDir,
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                    }}
                    accessibilityRole="button"
                  >
                    <Share2 size={15} color={palette.emerald} />
                    <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                      {isRTL ? 'شارك ملفي' : 'Share'}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Quick Teacher Tools */}
              <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                  {t.home.quickActions}
                </Text>
                <View style={styles.shortcutGrid}>
                  {quickShortcuts.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Pressable
                        key={item.key}
                        onPress={() => router.push(item.route)}
                        style={({ pressed }) => [
                          styles.shortcutCard,
                          { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                          pressed && styles.pressed,
                        ]}
                        accessibilityRole="button"
                      >
                        <View style={[styles.shortcutIcon, { backgroundColor: item.bg }]}>
                          <Icon size={20} color={item.color} />
                        </View>
                        <Text style={[styles.shortcutLabel, { color: palette.text }]} numberOfLines={2}>
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          )}
        </View>
      </ScrollView>

      <PreClassBriefModal
        session={briefSession}
        onClose={() => setBriefSession(null)}
        onEnterRoom={(sess) => void handleEnterRoom(sess)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { paddingBottom: spacing.xxl },
  body: { padding: spacing.lg, gap: spacing.lg, marginTop: -spacing.md },
  flex: { flex: 1 },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(212,175,107,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroLogoRing: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.gold,
    overflow: 'hidden',
    backgroundColor: colors.emeraldDeep,
  },
  heroLogo: {
    width: '100%',
    height: '100%',
  },
  badgeCount: {
    position: 'absolute',
    top: 3,
    right: 3,
    minWidth: 18,
    height: 18,
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeCountText: { color: colors.white, fontSize: 10, fontFamily: fonts.bold },
  alertCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.md,
  },
  alertIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertTitle: { fontSize: 13, fontFamily: fonts.bold },
  alertChip: {
    backgroundColor: colors.warning,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  alertChipText: { color: colors.white, fontSize: 12, fontFamily: fonts.bold },
  hwCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.md,
  },
  hwIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hwTitle: { fontSize: 14, fontFamily: fonts.bold },
  hwSub: { fontSize: 12, fontFamily: fonts.medium },
  sectionCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  sectionHead: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  sectionTitle: { fontSize: 16, fontFamily: fonts.extraBold },
  countdownPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  countdownText: { fontSize: 11, fontFamily: fonts.bold, color: colors.danger },
  nextBox: { borderRadius: radius.md, borderWidth: 1, padding: spacing.md, gap: spacing.sm },
  nextName: { fontSize: 16, fontFamily: fonts.extraBold },
  nextMeta: { fontSize: 13, fontFamily: fonts.medium },
  nextActions: { gap: spacing.sm, marginTop: spacing.xs },
  joinNotice: {
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  joinNoticeText: { flex: 1, fontSize: 12, fontFamily: fonts.medium, lineHeight: 18 },
  rowDisabled: { opacity: 0.65 },
  emptyNext: { alignItems: 'center', paddingVertical: spacing.md, gap: 4 },
  emptyNextTitle: { fontSize: 14, fontFamily: fonts.bold },
  emptyNextDesc: { fontSize: 12, fontFamily: fonts.regular, textAlign: 'center' },
  timelineRow: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
  },
  timeBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.sm,
  },
  timeBadgeText: { fontSize: 12, fontFamily: fonts.extraBold },
  tlName: { fontSize: 14, fontFamily: fonts.bold },
  tlSub: { fontSize: 11, fontFamily: fonts.medium },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  shortcutGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  shortcutCard: {
    width: '23%',
    minWidth: 74,
    flexGrow: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
    gap: spacing.xs,
  },
  pressed: { opacity: 0.8 },
  shortcutIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutLabel: { fontSize: 11, fontFamily: fonts.bold, textAlign: 'center' },
  trainingCard: {
    borderRadius: radius.xl,
    borderWidth: 2,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  trainingHead: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  trainingLivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.emerald,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  trainingLivePillText: {
    color: colors.white,
    fontSize: 11,
    fontFamily: fonts.extraBold,
  },
  trainingRsvpDone: {
    fontSize: 11,
    fontFamily: fonts.bold,
  },
  trainingTitle: {
    fontSize: 15,
    fontFamily: fonts.extraBold,
  },
  trainingSub: {
    fontSize: 12,
    fontFamily: fonts.regular,
    lineHeight: 19,
  },
  trainingActions: {
    gap: spacing.xs,
    marginTop: 4,
  },
  trainingRsvpRow: {
    gap: spacing.sm,
  },
  trainingRsvpBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  trainingRsvpBtnText: {
    fontSize: 12,
    fontFamily: fonts.bold,
  },
});
