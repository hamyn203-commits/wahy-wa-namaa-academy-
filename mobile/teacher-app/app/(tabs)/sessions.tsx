import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Award,
  BookOpenCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  MessageSquare,
  Sparkles,
  UserX,
  Video,
  X,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import {
  getSessionEvaluation,
  getSessionJoinGate,
  resolveRescheduleTimezone,
  resolveSessionJoinError,
} from '../../src/lib/contracts';
import { formatDateTime, getSessionTitle, toLocalDateTimeInput } from '../../src/lib/formatters';
import { AlternativeSlotItem, TeacherSession } from '../../src/types/teacher';
import { DateTimePickerModal } from '../../src/components/DateTimePickerModal';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PreClassBriefModal } from '../../src/components/PreClassBriefModal';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { SessionEvalModal } from '../../src/components/SessionEvalModal';
import { SkeletonCard } from '../../src/components/SkeletonCard';
import { StateView } from '../../src/components/StateView';
import { TrialAssessmentModal } from '../../src/components/TrialAssessmentModal';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

type Segment = 'pending' | 'upcoming' | 'completed';

interface TrialNegotiationMessage {
  _id?: string;
  sender: 'visitor' | 'teacher' | 'admin';
  senderName?: string;
  text: string;
  proposedDay?: string;
  proposedTime?: string;
  proposedSlotIso?: string;
  actionKind?: string;
  proposalStatus?: string;
  createdAt?: string;
}

interface TrialNegotiationItem {
  _id: string;
  studentName: string;
  age?: number;
  preferredDay?: string;
  preferredTimeExact?: string;
  preferredTimeSlot?: string;
  preferredTimezone?: string;
  scheduleMode?: string;
  negotiationMessages?: TrialNegotiationMessage[];
  negotiationSla?: {
    overdue?: boolean;
    waitingMinutes?: number;
  };
}

const REJECT_PRESETS_AR = [
  'تعارض في الموعد، يرجى اختيار وقت آخر من جدولي المتاح',
  'أعتذر لظرف طارئ، سأقترح موعداً بديلاً قريباً',
  'الموعد خارج ساعات التفرغ المتاحة حالياً',
];

const REJECT_PRESETS_EN = [
  'Schedule conflict — please pick another available slot',
  'Apologies for an unexpected conflict — happy to reschedule',
  'Outside my current availability window',
];

export default function TeacherSessionsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ evalSessionId?: string; evalCircleId?: string }>();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [segment, setSegment] = useState<Segment>('pending');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [pendingList, setPendingList] = useState<TeacherSession[]>([]);
  const [trialNegList, setTrialNegList] = useState<TrialNegotiationItem[]>([]);
  const [upcomingList, setUpcomingList] = useState<TeacherSession[]>([]);
  const [completedList, setCompletedList] = useState<TeacherSession[]>([]);
  const [busyId, setBusyId] = useState('');

  // Trial Negotiation Modal (Confirm visitor slot OR propose structured alternate slot)
  const [activeNegTrial, setActiveNegTrial] = useState<TrialNegotiationItem | null>(null);
  const [negModalMode, setNegModalMode] = useState<'confirm' | 'propose'>('propose');
  const [negDateTime, setNegDateTime] = useState('');
  const [negMessage, setNegMessage] = useState('');
  const [negPickerOpen, setNegPickerOpen] = useState(false);

  // Reject Modal
  const [rejectSession, setRejectSession] = useState<TeacherSession | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Reschedule Modal + Smart Alternative Slots
  const [rescheduleSession, setRescheduleSession] = useState<TeacherSession | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTz, setRescheduleTz] = useState('');
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [altSlots, setAltSlots] = useState<AlternativeSlotItem[]>([]);
  const [altSlotsTimezone, setAltSlotsTimezone] = useState('');
  const [loadingAltSlots, setLoadingAltSlots] = useState(false);

  // Evaluation & Pre-Class Brief Modals
  const [evalSession, setEvalSession] = useState<TeacherSession | null>(null);
  const [trialAssessSession, setTrialAssessSession] = useState<TeacherSession | null>(null);
  const [briefSession, setBriefSession] = useState<TeacherSession | null>(null);

  useEffect(() => {
    if (!rescheduleSession?._id) {
      setAltSlots([]);
      setAltSlotsTimezone('');
      setLoadingAltSlots(false);
      return;
    }
    let active = true;
    setLoadingAltSlots(true);
    void api
      .get<{ slots?: AlternativeSlotItem[]; teacherTimezone?: string }>(
        `/api/sessions/${encodeURIComponent(rescheduleSession._id)}/alternative-slots`,
        { auth: true }
      )
      .then((res) => {
        if (active) {
          setAltSlots(res.slots || []);
          setAltSlotsTimezone(res.teacherTimezone || '');
        }
      })
      .catch(() => {
        if (active) {
          setAltSlots([]);
          setAltSlotsTimezone('');
        }
      })
      .finally(() => {
        if (active) setLoadingAltSlots(false);
      });
    return () => {
      active = false;
    };
  }, [rescheduleSession?._id]);
  const consumedAutoEvalRef = useRef('');
  const initialLoadedRef = useRef(false);

  const loadSessions = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else if (!initialLoadedRef.current) setLoading(true);
    setLoadError(false);

    try {
      const [trials, pendReg, accepted, completed, trialNegRes] = await Promise.all([
        api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?type=trial&status=pending&limit=50', { auth: true }),
        api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?type=regular&status=pending&limit=50', { auth: true }),
        api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?status=accepted&limit=50', { auth: true }),
        api.get<{ sessions?: TeacherSession[] }>('/api/sessions/my-sessions?status=completed&limit=50', { auth: true }),
        api.get<{ trials?: TrialNegotiationItem[] }>('/api/trials?status=pending&limit=20', { auth: true }).catch(() => ({ trials: [] })),
      ]);

      const mergedPending = [...(trials.sessions || []), ...(pendReg.sessions || [])].sort(
        (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
      const activeNegotiations = (trialNegRes?.trials || []).filter(
        (item) => item.scheduleMode === 'negotiate_with_teacher'
          || (Array.isArray(item.negotiationMessages) && item.negotiationMessages.length > 0)
      );
      const sortedUpcoming = [...(accepted.sessions || [])].sort(
        (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
      );
      const sortedCompleted = [...(completed.sessions || [])].sort(
        (a, b) => new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime()
      );

      setPendingList(mergedPending);
      setTrialNegList(activeNegotiations);
      setUpcomingList(sortedUpcoming);
      setCompletedList(sortedCompleted);
      if (!initialLoadedRef.current && mergedPending.length === 0 && activeNegotiations.length === 0 && sortedUpcoming.length > 0) {
        setSegment('upcoming');
      }
      initialLoadedRef.current = true;
    } catch {
      if (!initialLoadedRef.current) setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadSessions(initialLoadedRef.current);
    }, [loadSessions])
  );

  // Seamless handoff from Live Classroom (evalSessionId) or Live Circle Queue (evalCircleId)
  useEffect(() => {
    const key = `${params.evalSessionId || ''}:${params.evalCircleId || ''}`;
    if (key === ':' || consumedAutoEvalRef.current === key || upcomingList.length === 0) return;

    const target = params.evalSessionId
      ? upcomingList.find((s) => s._id === params.evalSessionId)
      : params.evalCircleId
        ? upcomingList.find((s) => s.type === 'group_circle' && s.circle?._id === params.evalCircleId)
        : undefined;

    if (target) {
      consumedAutoEvalRef.current = key;
      setSegment('upcoming');
      setEvalSession(target);
    }
  }, [params.evalSessionId, params.evalCircleId, upcomingList]);

  const activeData = useMemo(() => {
    if (segment === 'pending') return pendingList;
    if (segment === 'upcoming') return upcomingList;
    return completedList;
  }, [segment, pendingList, upcomingList, completedList]);

  const nextJoinOpeningAt = useMemo(() => {
    const nowMs = Date.now();
    const upcomingOpenings = upcomingList
      .map((item) => getSessionJoinGate(item, locale, { nowMs, openLabel: t.sessions.enterRoom }))
      .filter((gate) => gate.state === 'closed_before' && gate.opensAt)
      .map((gate) => Date.parse(gate.opensAt as string))
      .filter((ms) => Number.isFinite(ms) && ms > nowMs);
    return upcomingOpenings.length > 0 ? Math.min(...upcomingOpenings) : null;
  }, [upcomingList, locale, t.sessions.enterRoom]);

  // Ask the server to recompute lifecycle.joinOpen once the announced opening time arrives.
  useEffect(() => {
    if (!nextJoinOpeningAt) return undefined;
    const delay = nextJoinOpeningAt - Date.now() + 1500;
    if (!Number.isFinite(delay) || delay <= 0 || delay > 24 * 60 * 60 * 1000) return undefined;
    const timer = setTimeout(() => {
      void loadSessions(false);
    }, delay);
    return () => clearTimeout(timer);
  }, [nextJoinOpeningAt, loadSessions]);

  const respondSession = async (
    session: TeacherSession,
    action: 'accept' | 'reject' | 'reschedule',
    extra: { reason?: string; rescheduledDate?: string; rescheduleTimezone?: string } = {}
  ) => {
    if (busyId) return;
    setBusyId(session._id);
    try {
      const effectiveTimezone = resolveRescheduleTimezone(
        extra.rescheduleTimezone,
        session.timezone,
        'Africa/Cairo'
      );
      await api.put(
        `/api/sessions/${session._id}/respond`,
        {
          action,
          provider: action === 'accept' ? 'livekit' : undefined,
          reason: extra.reason,
          rescheduledDate: extra.rescheduledDate,
          rescheduleTimezone: effectiveTimezone,
        },
        { auth: true }
      );
      setRejectSession(null);
      setRejectReason('');
      setRescheduleSession(null);
      setRescheduleDate('');
      setRescheduleTz('');
      await loadSessions(true);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setBusyId('');
    }
  };

  const confirmMarkNoShow = (session: TeacherSession) => {
    Alert.alert(
      locale === 'ar' ? 'تسجيل غياب الطالب (No-Show)' : 'Record Student No-Show',
      locale === 'ar'
        ? 'هل انتهى وقت الانتظار (15 دقيقة) ولم يحضر الطالب؟ سيتم إغلاق الحصة كغياب وإتاحة حجز موعد جديد للطالب.'
        : 'Did the 15-minute waiting grace period pass without the student joining? The session will be closed as no-show and the booking lock released.',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: locale === 'ar' ? 'تأكيد الغياب' : 'Confirm No-Show',
          style: 'destructive',
          onPress: () => {
            if (busyId) return;
            setBusyId(session._id);
            void api
              .post(`/api/sessions/${encodeURIComponent(session._id)}/no-show`, {}, { auth: true })
              .then(async () => {
                Alert.alert(
                  locale === 'ar' ? 'تم التسجيل' : 'Recorded',
                  locale === 'ar'
                    ? 'تم تسجيل غياب الطالب وتحرير إمكانية حجز موعد جديد.'
                    : 'Student no-show recorded and booking lock released.'
                );
                await loadSessions(true);
              })
              .catch((err) => {
                Alert.alert(
                  t.common.errorTitle,
                  err instanceof Error ? err.message : t.common.errorGeneric
                );
              })
              .finally(() => setBusyId(''));
          },
        },
      ]
    );
  };

  const handleEnterRoom = async (session: TeacherSession) => {
    if (busyId) return;
    const joinGate = getSessionJoinGate(session, locale, { openLabel: t.sessions.enterRoom });
    if (!joinGate.canJoin) {
      Alert.alert(t.common.errorTitle, joinGate.hint || joinGate.label);
      return;
    }
    setBusyId(session._id);
    try {
      const isGroup = session.type === 'group_circle';
      const room = await api.post<{ roomId?: string }>(
        '/api/live/sessions',
        {
          title: isGroup
            ? (session.circle?.name || t.sessions.typeGroup)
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
      if (feedback.isOutsideJoinWindow) void loadSessions(false);
    } finally {
      setBusyId('');
    }
  };

  const markAttendance = async (
    session: TeacherSession,
    studentId: string,
    status: 'attended' | 'absent' | 'excused'
  ) => {
    try {
      const result = await api.patch<{ attendance?: TeacherSession['attendance'] }>(
        `/api/sessions/${session._id}/attendance`,
        { records: [{ studentId, status }] },
        { auth: true }
      );
      setUpcomingList((prev) =>
        prev.map((item) =>
          item._id === session._id
            ? { ...item, attendance: result.attendance || item.attendance }
            : item
        )
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const sessionTypeBadge = (type: TeacherSession['type']) => {
    if (type === 'trial') return { label: t.sessions.typeTrial, bg: palette.goldSoft, color: isDark ? palette.gold : colors.goldDark };
    if (type === 'group_circle') return { label: t.sessions.typeGroup, bg: isDark ? '#142645' : colors.infoSoft, color: isDark ? '#93C5FD' : colors.info };
    return { label: t.sessions.typeRegular, bg: palette.emeraldSoft, color: isDark ? palette.text : colors.emeraldDark };
  };

  const renderSessionCard = useCallback(
    ({ item }: { item: TeacherSession }) => {
      const badge = sessionTypeBadge(item.type);
      const isBusy = busyId === item._id;
      const evalData = getSessionEvaluation(item);
      const canComplete = item.lifecycle?.canComplete !== false;
      const rsvp = item.studentRsvp;
      const joinGate = getSessionJoinGate(item, locale, { openLabel: t.sessions.enterRoom });

      return (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.cardHead, { flexDirection: rowDir }]}>
            <View style={[styles.typeBadge, { backgroundColor: badge.bg }]}>
              <Text style={[styles.typeBadgeText, { color: badge.color }]}>{badge.label}</Text>
            </View>
            <Text style={[styles.dateText, { color: palette.textSecondary }]}>
              {formatDateTime(item.scheduledAt, locale)}
            </Text>
          </View>

          <Text style={[styles.studentName, { textAlign: align, color: palette.text }]}>
            {getSessionTitle(item, locale)}
          </Text>

          <Text style={[styles.metaLine, { textAlign: align, color: palette.textSecondary }]}>
            {item.duration || 60} {t.common.minutes}
            {item.notes ? ` • ${item.notes}` : ''}
          </Text>

          {/* Rescheduled proposal indicator */}
          {item.rescheduledFrom ? (
            <View style={[styles.rsvpChip, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
              <Clock size={12} color={isDark ? palette.gold : colors.goldDark} />
              <Text style={[styles.rsvpText, { color: isDark ? palette.gold : colors.goldDark }]}>
                {locale === 'ar' ? 'بانتظار تأكيد الطالب للموعد المقترح' : 'Awaiting student confirmation for proposed time'}
              </Text>
            </View>
          ) : null}

          {/* 1-on-1 Student RSVP status */}
          {rsvp?.status && rsvp.status !== 'pending' ? (
            <View
              style={[
                styles.rsvpChip,
                {
                  flexDirection: rowDir,
                  backgroundColor:
                    rsvp.status === 'confirmed' ? palette.emeraldSoft : (isDark ? '#36230F' : colors.warningSoft),
                },
              ]}
            >
              <Text
                style={[
                  styles.rsvpText,
                  {
                    color:
                      rsvp.status === 'confirmed'
                        ? palette.emerald
                        : (isDark ? '#FDBA74' : colors.warning),
                  },
                ]}
              >
                {rsvp.status === 'confirmed'
                  ? (locale === 'ar' ? '✓ الطالب أكّد الحضور' : '✓ Student confirmed attendance')
                  : (locale === 'ar'
                      ? `⚠ الطالب اعتذر${rsvp.excuseReason ? `: ${rsvp.excuseReason}` : ''}`
                      : `⚠ Student excused${rsvp.excuseReason ? `: ${rsvp.excuseReason}` : ''}`)}
              </Text>
            </View>
          ) : null}

          {segment === 'pending' ? (
            <>
              <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                <PrimaryButton
                  label={t.sessions.accept}
                  onPress={() => void respondSession(item, 'accept')}
                  loading={isBusy}
                  icon={<Check size={15} color={colors.textInverse} />}
                  style={styles.flex}
                />
                <PrimaryButton
                  label={t.sessions.reschedule}
                  variant="secondary"
                  onPress={() => {
                    setRescheduleSession(item);
                    setRescheduleDate(toLocalDateTimeInput());
                  }}
                />
                <PrimaryButton
                  label={t.sessions.reject}
                  variant="danger"
                  onPress={() => {
                    setRejectSession(item);
                    setRejectReason('');
                  }}
                />
              </View>
              <PrimaryButton
                label={t.sessions.chat}
                variant="ghost"
                onPress={() => router.push(`/session-chat/${encodeURIComponent(item._id)}`)}
                icon={<MessageSquare size={15} color={palette.emerald} />}
              />
            </>
          ) : null}

          {segment === 'upcoming' ? (
            <>
              {item.type === 'group_circle' && Array.isArray(item.attendance) && item.attendance.length > 0 ? (
                <View style={[styles.attendanceBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                  <Text style={[styles.attendanceTitle, { textAlign: align, color: palette.text }]}>
                    {t.sessions.attendance}
                  </Text>
                  {item.attendance.map((entry, idx) => {
                    const sid = typeof entry.student === 'string' ? entry.student : entry.student?._id || String(idx);
                    const sname = typeof entry.student === 'object' ? entry.student?.name : t.common.studentFallback;
                    return (
                      <View key={sid} style={[styles.attRow, { flexDirection: rowDir }]}>
                        <View style={styles.flex}>
                          <Text style={[styles.attName, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                            {sname}
                          </Text>
                          {entry.status === 'excused' && entry.eligibleForCompensation ? (
                            <Text style={[styles.compTag, { textAlign: align, color: palette.gold }]}>
                              {locale === 'ar' ? 'معذور مسبقاً (مؤهل للتعويض)' : 'Excused (compensation eligible)'}
                            </Text>
                          ) : null}
                        </View>
                        <View style={[styles.attPills, { flexDirection: rowDir }]}>
                          {(['attended', 'absent', 'excused'] as const).map((st) => {
                            const active = entry.status === st;
                            return (
                              <Pressable
                                key={st}
                                onPress={() => void markAttendance(item, sid, st)}
                                style={[
                                  styles.attPill,
                                  {
                                    backgroundColor: active ? colors.emerald : palette.surface,
                                    borderColor: active ? colors.emerald : palette.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.attPillText, { color: active ? colors.white : palette.textSecondary }]}>
                                  {st === 'attended' ? t.sessions.attended : st === 'absent' ? t.sessions.absent : t.sessions.excused}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                <PrimaryButton
                  label={joinGate.label}
                  onPress={() => void handleEnterRoom(item)}
                  loading={isBusy}
                  disabled={!joinGate.canJoin}
                  icon={<Video size={15} color={colors.textInverse} />}
                  style={styles.flex}
                />
                <PrimaryButton
                  label={locale === 'ar' ? 'التحضير' : 'Brief'}
                  variant="secondary"
                  onPress={() => setBriefSession(item)}
                  icon={<BookOpenCheck size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                />
                <PrimaryButton
                  label={t.sessions.chat}
                  variant="secondary"
                  onPress={() => router.push(`/session-chat/${encodeURIComponent(item._id)}`)}
                  icon={<MessageSquare size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                />
              </View>
              {!joinGate.canJoin ? (
                <View
                  style={[
                    styles.joinNotice,
                    { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                  ]}
                >
                  <Clock size={13} color={colors.warning} />
                  <Text style={[styles.joinNoticeText, { textAlign: align, color: palette.textSecondary }]}>
                    {joinGate.hint}
                  </Text>
                </View>
              ) : null}
              <PrimaryButton
                label={
                  canComplete
                    ? t.sessions.completeEval
                    : (locale === 'ar' ? 'يُفتح التقييم عند بدء موعد الحصة' : 'Evaluation opens at session start')
                }
                variant="gold"
                disabled={!canComplete}
                onPress={() => setEvalSession(item)}
                icon={<CheckCircle2 size={16} color={colors.emeraldDeep} />}
              />
              {item.type !== 'group_circle' ? (
                <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                  {(item.lifecycle?.canReschedule ?? !canComplete) ? (
                    <PrimaryButton
                      label={locale === 'ar' ? 'تغيير الموعد' : 'Reschedule'}
                      variant="ghost"
                      onPress={() => {
                        setRescheduleSession(item);
                        setRescheduleDate(toLocalDateTimeInput());
                        setRescheduleTz('');
                      }}
                      icon={<CalendarClock size={15} color={palette.emerald} />}
                      style={styles.flex}
                    />
                  ) : null}
                  {(item.lifecycle?.canMarkNoShow
                    ?? (canComplete
                      && Date.now() - new Date(item.scheduledAt).getTime() >= 15 * 60 * 1000
                      && rsvp?.status !== 'excused')) ? (
                    <PrimaryButton
                      label={locale === 'ar' ? 'الطالب لم يحضر' : 'Mark No-Show'}
                      variant="danger"
                      loading={isBusy}
                      onPress={() => confirmMarkNoShow(item)}
                      icon={<UserX size={15} color={colors.textInverse} />}
                      style={styles.flex}
                    />
                  ) : null}
                </View>
              ) : null}
            </>
          ) : null}

          {segment === 'completed' ? (
            <View style={[styles.evalSummary, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
              {evalData?.surahRecited ? (
                <Text style={[styles.evalSummaryLine, { textAlign: align, color: palette.emerald }]}>
                  📖 {evalData.surahRecited}
                  {evalData.fromAyah ? ` (${evalData.fromAyah} - ${evalData.toAyah || ''})` : ''}
                </Text>
              ) : null}
              {evalData ? (
                <Text style={[styles.evalSummaryMeta, { textAlign: align, color: palette.textSecondary }]}>
                  {t.sessions.scoreMemorization}: {evalData.memorization ?? '-'}/5 • {t.sessions.scoreTajweed}: {evalData.tajweed ?? '-'}/5
                </Text>
              ) : null}
              {evalData?.overallNotes ? (
                <Text style={[styles.evalSummaryMeta, { textAlign: align, color: palette.textSecondary }]}>
                  {evalData.overallNotes}
                </Text>
              ) : null}
              {item.type === 'trial' ? (
                <PrimaryButton
                  label={
                    locale === 'ar'
                      ? '📋 تقرير التقييم ورابط الاشتراك'
                      : '📋 Trial Report & Subscribe Link'
                  }
                  onPress={() => setTrialAssessSession(item)}
                  icon={<Sparkles size={15} color={colors.textInverse} />}
                />
              ) : null}
              {item.student?._id ? (
                <PrimaryButton
                  label={locale === 'ar' ? '🏅 إرسال بطاقة إنجاز لولي الأمر' : '🏅 Send Award Card'}
                  variant="gold"
                  onPress={() =>
                    router.push({
                      pathname: '/achievement-card',
                      params: {
                        studentId: item.student?._id || '',
                        studentName: item.student?.name || '',
                        surah: evalData?.surahRecited || (locale === 'ar' ? 'القرآن الكريم' : 'Holy Quran'),
                      },
                    })
                  }
                  icon={<Award size={15} color={colors.emeraldDeep} />}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyId, isDark, locale, palette, rowDir, align, segment, t]
  );

  const openNegotiationModal = (item: TrialNegotiationItem, mode: 'confirm' | 'propose') => {
    setActiveNegTrial(item);
    setNegModalMode(mode);
    const hasDay = /^\d{4}-\d{2}-\d{2}$/.test(String(item.preferredDay || ''));
    const hasTime = /^\d{1,2}:\d{2}$/.test(String(item.preferredTimeExact || ''));
    if (hasDay && hasTime) {
      const [hh, mm] = String(item.preferredTimeExact).split(':');
      setNegDateTime(`${item.preferredDay}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
    } else {
      setNegDateTime(toLocalDateTimeInput());
    }
    setNegMessage('');
  };

  const submitNegotiationAction = async () => {
    if (!activeNegTrial || busyId) return;
    const trimmedDt = negDateTime.trim();
    const dtMatch = trimmedDt.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/);
    if (negModalMode === 'confirm' && !dtMatch) {
      Alert.alert(t.common.errorTitle, t.sessions.rescheduleHint);
      return;
    }
    if (negModalMode === 'propose' && !dtMatch && !negMessage.trim()) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'اختر موعدًا بديلاً أو اكتب رسالة واضحة لولي الأمر.' : 'Pick an alternate slot or enter a message.'
      );
      return;
    }
    setBusyId(activeNegTrial._id);
    try {
      const tz = activeNegTrial.preferredTimezone || 'Africa/Cairo';
      if (negModalMode === 'confirm' && dtMatch) {
        await api.post(`/api/trials/${encodeURIComponent(activeNegTrial._id)}/negotiate/confirm-slot`, {
          proposedDay: dtMatch[1],
          proposedTime: dtMatch[2],
          timezone: tz,
        }, { auth: true });
        Alert.alert(
          locale === 'ar' ? 'تم تثبيت الحصة' : 'Slot confirmed',
          locale === 'ar' ? 'تم قبول الموعد وتثبيت الحصة التجريبية في جدولك بنجاح.' : 'The trial session has been confirmed on your schedule.'
        );
      } else {
        await api.post(`/api/trials/${encodeURIComponent(activeNegTrial._id)}/negotiate`, {
          text: negMessage.trim(),
          ...(dtMatch ? {
            proposedDay: dtMatch[1],
            proposedTime: dtMatch[2],
            timezone: tz,
            actionKind: 'slot_proposal',
          } : {}),
        }, { auth: true });
        Alert.alert(
          locale === 'ar' ? 'تم إرسال الرد' : 'Proposal sent',
          locale === 'ar' ? 'تم إرسال الموعد المقترح لولي الأمر ليقبله بضغطة واحدة.' : 'Your proposed slot was sent to the parent.'
        );
      }
      setActiveNegTrial(null);
      await loadSessions(true);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setBusyId('');
    }
  };

  const confirmEscalateNegotiation = (item: TrialNegotiationItem) => {
    Alert.alert(
      locale === 'ar' ? 'تحويل لمعلم بديل' : 'Hand off to another tutor',
      locale === 'ar'
        ? `هل جدولك ممتلئ وتريد تحويل طلب ${item.studentName} بلطف إلى إدارة الأكاديمية لترشيح معلم متاح؟`
        : `Schedule full? Politely hand off ${item.studentName} to the coordinator to match another tutor?`,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: locale === 'ar' ? 'نعم، تحويل للإدارة' : 'Yes, hand off',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusyId(item._id);
              try {
                await api.post(`/api/trials/${encodeURIComponent(item._id)}/negotiate/escalate`, {}, { auth: true });
                await loadSessions(true);
              } catch (err) {
                Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
              } finally {
                setBusyId('');
              }
            })();
          },
        },
      ]
    );
  };

  const rejectPresets = locale === 'ar' ? REJECT_PRESETS_AR : REJECT_PRESETS_EN;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <IslamicHero
        title={t.sessions.title}
        subtitle={t.sessions.subtitle}
        isRTL={isRTL}
        compact
      />

      {/* Segmented Control */}
      <View style={[styles.segmentBar, { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border }]}>
        {(
          [
            { key: 'pending', label: t.sessions.tabPending.replace('{count}', String(pendingList.length + trialNegList.length)) },
            { key: 'upcoming', label: t.sessions.tabUpcoming.replace('{count}', String(upcomingList.length)) },
            { key: 'completed', label: t.sessions.tabCompleted.replace('{count}', String(completedList.length)) },
          ] as const
        ).map((tabItem) => {
          const active = segment === tabItem.key;
          return (
            <Pressable
              key={tabItem.key}
              onPress={() => setSegment(tabItem.key)}
              style={[styles.segBtn, active && styles.segBtnActive]}
              accessibilityRole="tab"
            >
              <Text style={[styles.segText, { color: active ? colors.white : palette.textSecondary }]} numberOfLines={1}>
                {tabItem.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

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
            onAction={() => void loadSessions(false)}
          />
        </View>
      ) : (
        <FlatList
          data={activeData}
          keyExtractor={(item) => item._id}
          renderItem={renderSessionCard}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadSessions(true)}
              tintColor={palette.emerald}
            />
          }
          ListHeaderComponent={
            segment === 'pending' && trialNegList.length > 0 ? (
              <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
                {trialNegList.map((neg) => {
                  const isBusy = busyId === neg._id;
                  const msgs = Array.isArray(neg.negotiationMessages) ? neg.negotiationMessages : [];
                  return (
                    <View
                      key={neg._id}
                      style={[
                        styles.card,
                        { backgroundColor: palette.surface, borderColor: colors.gold },
                      ]}
                    >
                      <View style={[styles.cardHead, { flexDirection: rowDir }]}>
                        <View style={[styles.typeBadge, { backgroundColor: palette.goldSoft }]}>
                          <Text style={[styles.typeBadgeText, { color: isDark ? palette.gold : colors.goldDark }]}>
                            {locale === 'ar' ? 'اقتراح موعد بديل (تجريبية)' : 'Alternate trial proposal'}
                          </Text>
                        </View>
                        {neg.negotiationSla?.overdue ? (
                          <View style={[styles.typeBadge, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}>
                            <Text style={[styles.typeBadgeText, { color: colors.danger }]}>
                              {locale === 'ar' ? 'عاجل (+2 ساعة)' : 'Urgent (2h+)'}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text style={[styles.studentName, { textAlign: align, color: palette.text }]}>
                        {neg.studentName}{neg.age ? ` (${neg.age})` : ''}
                      </Text>

                      <Text style={[styles.metaLine, { textAlign: align, color: palette.textSecondary }]}>
                        {neg.preferredDay || neg.preferredTimeSlot || ''}
                        {neg.preferredTimeExact ? ` • ${neg.preferredTimeExact}` : ''}
                        {neg.preferredTimezone ? ` (${neg.preferredTimezone})` : ''}
                      </Text>

                      {msgs.slice(-3).map((m, idx) => (
                        <View
                          key={m._id || idx}
                          style={{
                            borderRadius: radius.sm,
                            borderWidth: 1,
                            borderColor: palette.border,
                            backgroundColor: palette.surfaceAlt,
                            paddingHorizontal: spacing.sm,
                            paddingVertical: 6,
                          }}
                        >
                          <Text style={[styles.metaLine, { textAlign: align, color: palette.text }]}>
                            <Text style={{ fontFamily: fonts.bold }}>
                              {m.senderName || (m.sender === 'teacher' ? (locale === 'ar' ? 'أنت' : 'You') : (locale === 'ar' ? 'وليّ الأمر' : 'Parent'))}:{' '}
                            </Text>
                            {m.text}
                          </Text>
                        </View>
                      ))}

                      <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                        <PrimaryButton
                          label={locale === 'ar' ? 'قبول وتثبيت' : 'Accept & Book'}
                          loading={isBusy}
                          onPress={() => openNegotiationModal(neg, 'confirm')}
                          icon={<CheckCircle2 size={15} color={colors.textInverse} />}
                          style={styles.flex}
                        />
                        <PrimaryButton
                          label={locale === 'ar' ? 'اقترح بديلاً' : 'Propose slot'}
                          variant="secondary"
                          onPress={() => openNegotiationModal(neg, 'propose')}
                          icon={<CalendarClock size={15} color={palette.emerald} />}
                          style={styles.flex}
                        />
                      </View>
                      <PrimaryButton
                        label={locale === 'ar' ? 'الجدول ممتلئ — تحويل لمعلم بديل' : 'Schedule full — hand off'}
                        variant="ghost"
                        onPress={() => confirmEscalateNegotiation(neg)}
                      />
                    </View>
                  );
                })}
              </View>
            ) : null
          }
          ListEmptyComponent={
            segment === 'pending' && trialNegList.length > 0 ? null : (
              <StateView
                mode="empty"
                title={
                  segment === 'pending'
                    ? t.sessions.emptyPending
                    : segment === 'upcoming'
                      ? t.sessions.emptyUpcoming
                      : t.sessions.emptyCompleted
                }
              />
            )
          }
        />
      )}

      {/* Reject Modal */}
      <Modal visible={Boolean(rejectSession)} transparent animationType="slide" onRequestClose={() => setRejectSession(null)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>{t.sessions.rejectTitle}</Text>
              <Pressable onPress={() => setRejectSession(null)} style={styles.closeBtn} accessibilityLabel={t.common.close}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <View style={{ gap: 6 }}>
              {rejectPresets.map((preset) => (
                <Pressable
                  key={preset}
                  onPress={() => setRejectReason(preset)}
                  style={[styles.presetChip, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                >
                  <Text style={[styles.presetText, { textAlign: align, color: palette.textSecondary }]}>{preset}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.sessions.rejectReasonLabel}</Text>
            <TextInput
              style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              value={rejectReason}
              onChangeText={setRejectReason}
              placeholder={t.sessions.rejectReasonPlaceholder}
              placeholderTextColor={palette.textTertiary}
              multiline
            />
            <View style={[styles.actionRow, { flexDirection: rowDir }]}>
              <PrimaryButton
                label={t.common.confirm}
                variant="danger"
                loading={Boolean(busyId)}
                onPress={() => {
                  if (rejectSession) void respondSession(rejectSession, 'reject', { reason: rejectReason.trim() });
                }}
                style={styles.flex}
              />
              <PrimaryButton label={t.common.cancel} variant="ghost" onPress={() => setRejectSession(null)} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Reschedule Modal */}
      <Modal visible={Boolean(rescheduleSession)} transparent animationType="slide" onRequestClose={() => setRescheduleSession(null)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>{t.sessions.rescheduleTitle}</Text>
              <Pressable onPress={() => setRescheduleSession(null)} style={styles.closeBtn} accessibilityLabel={t.common.close}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <Text style={[styles.hintText, { textAlign: align, color: palette.textSecondary }]}>{t.sessions.rescheduleHint}</Text>

            {/* Smart Conflict-Free Alternative Slots from Teacher's Schedule */}
            {loadingAltSlots ? (
              <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6, paddingVertical: 4 }}>
                <ActivityIndicator size="small" color={palette.emerald} />
                <Text style={{ fontSize: 12, fontFamily: fonts.medium, color: palette.textSecondary }}>
                  {locale === 'ar' ? 'جاري اقتراح مواعيد فاضية من جدولك...' : 'Finding free slots from your schedule...'}
                </Text>
              </View>
            ) : altSlots.length > 0 ? (
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 5 }}>
                  <Sparkles size={13} color={palette.gold} />
                  <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.text }}>
                    {locale === 'ar'
                      ? `مواعيد مقترحة متاحة في جدولك${altSlotsTimezone ? ` (${altSlotsTimezone})` : ''}:`
                      : `Suggested free slots${altSlotsTimezone ? ` (${altSlotsTimezone})` : ''}:`}
                  </Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexDirection: rowDir, gap: 6 }}>
                  {altSlots.map((slot) => {
                    const valueStr = `${slot.teacherLocalDate}T${slot.teacherLocalTime}`;
                    const selected = rescheduleDate === valueStr;
                    return (
                      <Pressable
                        key={slot.startsAt}
                        onPress={() => {
                          setRescheduleDate(valueStr);
                          setRescheduleTz(altSlotsTimezone || '');
                        }}
                        style={[
                          styles.presetChip,
                          {
                            backgroundColor: selected ? colors.emerald : palette.emeraldSoft,
                            borderColor: selected ? colors.emerald : palette.border,
                          },
                        ]}
                      >
                        <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: selected ? colors.white : palette.emerald }}>
                          {slot.teacherLocalDate.slice(5)} • {slot.teacherLocalTime}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            <Pressable
              onPress={() => setDatePickerOpen(true)}
              style={[styles.input, { justifyContent: 'center', backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
            >
              <Text style={{ fontFamily: fonts.bold, color: palette.emerald, textAlign: 'center' }}>
                📅 {rescheduleDate ? rescheduleDate.replace('T', '  •  ') : (locale === 'ar' ? 'اضغط لاختيار اليوم والوقت' : 'Tap to pick date & time')}
              </Text>
            </Pressable>
            <View style={[styles.actionRow, { flexDirection: rowDir }]}>
              <PrimaryButton
                label={t.common.submit}
                loading={Boolean(busyId)}
                onPress={() => {
                  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(rescheduleDate.trim())) {
                    Alert.alert(t.common.errorTitle, t.sessions.rescheduleHint);
                    return;
                  }
                  if (rescheduleSession) {
                    void respondSession(rescheduleSession, 'reschedule', {
                      rescheduledDate: rescheduleDate.trim(),
                      rescheduleTimezone: rescheduleTz || altSlotsTimezone || undefined,
                    });
                  }
                }}
                icon={<CalendarClock size={16} color={colors.textInverse} />}
                style={styles.flex}
              />
              <PrimaryButton label={t.common.cancel} variant="ghost" onPress={() => setRescheduleSession(null)} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Trial Negotiation Confirm / Propose Modal */}
      <Modal
        visible={Boolean(activeNegTrial)}
        transparent
        animationType="slide"
        onRequestClose={() => setActiveNegTrial(null)}
      >
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {negModalMode === 'confirm'
                  ? (locale === 'ar' ? 'تأكيد وتثبيت الحصة التجريبية' : 'Confirm & book trial lesson')
                  : (locale === 'ar' ? 'اقتراح موعد بديل لولي الأمر' : 'Propose alternate trial slot')}
              </Text>
              <Pressable onPress={() => setActiveNegTrial(null)} style={styles.closeBtn} accessibilityLabel={t.common.close}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
              {locale === 'ar'
                ? `التاريخ والوقت (${activeNegTrial?.preferredTimezone || 'Africa/Cairo'})`
                : `Date & Time (${activeNegTrial?.preferredTimezone || 'Africa/Cairo'})`}
            </Text>
            <Pressable
              onPress={() => setNegPickerOpen(true)}
              style={[
                styles.presetChip,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                  flexDirection: rowDir,
                  alignItems: 'center',
                  justifyContent: 'space-between',
                },
              ]}
            >
              <CalendarClock size={17} color={palette.emerald} />
              <Text style={[styles.presetText, { color: palette.text, fontFamily: fonts.bold }]}>
                {negDateTime || (locale === 'ar' ? 'اضغط لاختيار اليوم والساعة' : 'Tap to pick date & time')}
              </Text>
            </Pressable>

            {negModalMode === 'propose' ? (
              <>
                <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                  {locale === 'ar' ? 'رسالة توضيحية لولي الأمر (بدون أرقام هواتف)' : 'Note to parent (no phone numbers)'}
                </Text>
                <TextInput
                  style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                  value={negMessage}
                  onChangeText={setNegMessage}
                  placeholder={locale === 'ar' ? 'مثال: هذا الموعد مناسب جدًا لي، يمكنك القبول بضغطة واحدة.' : 'e.g. This slot works great for me, tap to confirm.'}
                  placeholderTextColor={palette.textTertiary}
                  multiline
                />
              </>
            ) : null}

            <View style={[styles.actionRow, { flexDirection: rowDir }]}>
              <PrimaryButton
                label={
                  negModalMode === 'confirm'
                    ? (locale === 'ar' ? 'تثبيت الحصة الآن' : 'Confirm lesson now')
                    : (locale === 'ar' ? 'إرسال الموعد المقترح' : 'Send proposal')
                }
                loading={Boolean(busyId)}
                onPress={() => void submitNegotiationAction()}
                icon={
                  negModalMode === 'confirm'
                    ? <CheckCircle2 size={16} color={colors.textInverse} />
                    : <CalendarClock size={16} color={colors.textInverse} />
                }
                style={styles.flex}
              />
              <PrimaryButton label={t.common.cancel} variant="ghost" onPress={() => setActiveNegTrial(null)} />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <DateTimePickerModal
        visible={negPickerOpen}
        initialValue={negDateTime}
        title={locale === 'ar' ? 'اختيار موعد الحصة التجريبية' : 'Select trial slot'}
        isRTL={isRTL}
        onClose={() => setNegPickerOpen(false)}
        onConfirm={(val) => setNegDateTime(val)}
      />

      <DateTimePickerModal
        visible={datePickerOpen}
        initialValue={rescheduleDate}
        title={t.sessions.rescheduleTitle}
        isRTL={isRTL}
        onClose={() => setDatePickerOpen(false)}
        onConfirm={(val) => {
          setRescheduleDate(val);
          setRescheduleTz(altSlotsTimezone || '');
        }}
      />

      <PreClassBriefModal
        session={briefSession}
        onClose={() => setBriefSession(null)}
        onEnterRoom={(sess) => void handleEnterRoom(sess)}
      />

      <SessionEvalModal
        session={evalSession}
        onClose={() => setEvalSession(null)}
        onCompleted={() => loadSessions(true)}
      />

      <TrialAssessmentModal
        session={trialAssessSession}
        onClose={() => setTrialAssessSession(null)}
        onSaved={() => loadSessions(true)}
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
    paddingHorizontal: 4,
  },
  segBtnActive: { backgroundColor: colors.emerald },
  segText: { fontSize: 12, fontFamily: fonts.bold },
  listContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  cardHead: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  typeBadge: { paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.pill },
  typeBadgeText: { fontSize: 11, fontFamily: fonts.bold },
  dateText: { fontSize: 12, fontFamily: fonts.semiBold },
  studentName: { fontSize: 16, fontFamily: fonts.extraBold },
  metaLine: { fontSize: 12, fontFamily: fonts.medium },
  rsvpChip: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.md,
  },
  rsvpText: { flex: 1, fontSize: 12, fontFamily: fonts.bold },
  actionRow: { gap: spacing.sm },
  joinNotice: {
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  joinNoticeText: { flex: 1, fontSize: 12, fontFamily: fonts.medium, lineHeight: 18 },
  attendanceBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  attendanceTitle: { fontSize: 13, fontFamily: fonts.extraBold },
  attRow: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  attName: { fontSize: 13, fontFamily: fonts.bold },
  compTag: { fontSize: 10, fontFamily: fonts.bold },
  attPills: { gap: 4 },
  attPill: {
    paddingHorizontal: 9,
    paddingVertical: 7,
    minHeight: 34,
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
  },
  attPillText: { fontSize: 11, fontFamily: fonts.bold },
  evalSummary: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  evalSummaryLine: { fontSize: 13, fontFamily: fonts.extraBold },
  evalSummaryMeta: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 39, 29, 0.58)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
  },
  modalHeader: { alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold },
  hintText: { fontSize: 12, fontFamily: fonts.medium },
  presetChip: {
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  presetText: { fontSize: 12, fontFamily: fonts.medium },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 78,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
});
