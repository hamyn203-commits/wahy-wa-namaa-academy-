import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { useKeepAwake } from 'expo-keep-awake';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import {
  Award,
  Bell,
  BookOpenCheck,
  CheckCircle,
  Clock,
  PhoneOff,
  Radio,
  ShieldCheck,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { SITE_URL } from '../../src/lib/config';
import {
  buildMobileWebViewTokenInjectionScript,
  computeLiveSessionClock,
  endLiveRoomWithFallback,
  resolveMobileWorkflowStepLabel,
  resolveTrustedWebViewOrigins,
  RoomProfileContract,
  withSafeTimeout,
  WorkflowStateContract,
} from '../../src/lib/contracts';
import { TeacherSession } from '../../src/types/teacher';
import { LiveRosterStudent } from '../../src/components/LiveRosterModerationModal';
import { PreClassBriefModal } from '../../src/components/PreClassBriefModal';
import { StateView } from '../../src/components/StateView';
import { colors, fonts, radius, spacing } from '../../src/theme/tokens';

interface ListenerAlertItem {
  id: string;
  studentId: string;
  studentName: string;
  page: number;
}

interface RemoteSessionContext {
  sessionId?: string | null;
  sessionType?: 'trial' | 'regular' | 'group_circle';
  planKey?: string;
  title?: string;
  scheduledAt?: string | null;
  duration?: number;
  roster?: LiveRosterStudent[];
  roomProfile?: RoomProfileContract;
}

interface RemoteClassroomState {
  engagement?: {
    totalStars?: number;
    activeListenerAlerts?: ListenerAlertItem[];
  };
  workflow?: WorkflowStateContract;
  hostSignals?: {
    observerPresent?: boolean;
  };
}

/**
 * In-App Teacher Live Classroom Screen V5.0 (Unified Single-Chrome Adaptive Architecture)
 * - Slim 46px native SafeAreaView header (Live dot + Clock + Synced Step pill + Guardian shield + Pre-Class Brief + End/Leave)
 * - Eliminates duplicate native toolbars above the WebView; embedded adaptive WebView owns the single plan-aware UI
 * - Preserves sequential Android permission fix, WebView token bridge, WWN_HAPTIC, and In-Room Harvest handoff
 */
export default function TeacherLiveClassroomScreen() {
  useKeepAwake();
  const router = useRouter();
  const { roomId, sessionId, invite } = useLocalSearchParams<{
    roomId: string;
    sessionId?: string;
    invite?: string;
  }>();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';

  const [ready, setReady] = useState(false);
  const [webLoading, setWebLoading] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [trainingTicket, setTrainingTicket] = useState<string>('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [webViewKey, setWebViewKey] = useState(0);
  const [roomState, setRoomState] = useState<RemoteClassroomState>({});
  const [sessionContext, setSessionContext] = useState<RemoteSessionContext | null>(null);
  const [roomPermissions, setRoomPermissions] = useState<{
    isHost?: boolean;
    canEndRoom?: boolean;
    isTrainingRoom?: boolean;
    isPracticeHost?: boolean;
  } | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string>('');
  const [endingSession, setEndingSession] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const enteredAtRef = useRef(Date.now());
  const wrapupHapticFiredRef = useRef(false);
  const overrunHapticFiredRef = useRef(false);
  const prevAlertsCountRef = useRef(0);
  const webViewRef = useRef<WebView | null>(null);
  const pushedWebTokenRef = useRef<string | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appStateRef = useRef(AppState.currentState);
  const hasExitedRef = useRef(false);
  const screenActiveRef = useRef(true);

  useEffect(() => {
    screenActiveRef.current = true;
    return () => {
      screenActiveRef.current = false;
    };
  }, []);

  const rawRoom = String(roomId || '').trim();
  const rawSessionId = String(sessionId || '').trim();
  const rawInvite = String(invite || '').trim();
  const isTrainingRoom = Boolean(
    roomPermissions?.isTrainingRoom || rawRoom.startsWith('training_')
  );
  const mobileIsHost =
    roomPermissions?.isHost !== undefined ? Boolean(roomPermissions.isHost) : !isTrainingRoom;
  const mobileCanEndRoom = isTrainingRoom ? Boolean(roomPermissions?.canEndRoom) : mobileIsHost;
  const cleanRoom = encodeURIComponent(rawRoom);
  const inviteQuery = rawInvite ? `?invite=${encodeURIComponent(rawInvite)}` : '';
  const inviteHeaders = useMemo(() => {
    const h: Record<string, string> = {};
    if (rawInvite) h['X-Room-Invite'] = rawInvite;
    if (trainingTicket) h.Authorization = `Bearer ${trainingTicket}`;
    return Object.keys(h).length > 0 ? h : undefined;
  }, [rawInvite, trainingTicket]);

  const siteOrigin = useMemo(() => {
    try {
      return new URL(SITE_URL).origin;
    } catch {
      return 'https://wahywanamaa.com';
    }
  }, []);

  const allowedOrigins = useMemo(() => {
    const list = ['https://wahywanamaa.com', 'https://*.wahywanamaa.com', 'about:blank'];
    for (const origin of resolveTrustedWebViewOrigins(SITE_URL)) {
      if (!list.includes(origin)) {
        list.push(origin);
      }
    }
    return list;
  }, []);

  const showFeedback = useCallback((msg: string) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setStatusFeedback(msg);
    feedbackTimerRef.current = setTimeout(() => {
      setStatusFeedback('');
      feedbackTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      if (webViewRef.current) {
        try {
          webViewRef.current.injectJavaScript(
            `try { window.sessionStorage.removeItem('wwn_mobile_token'); } catch (e) {} true;`
          );
        } catch {
          // ignore on unmount
        }
      }
    };
  }, []);

  const pushTokenToWebView = useCallback((nextToken: string | null, force = false) => {
    if (!nextToken || (!force && nextToken === pushedWebTokenRef.current) || !webViewRef.current) {
      return;
    }
    pushedWebTokenRef.current = nextToken;
    webViewRef.current.injectJavaScript(
      buildMobileWebViewTokenInjectionScript(nextToken, SITE_URL, true)
    );
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        // Request OS media permissions safely: on Android, ONLY a single requestMultiple call
        // (concurrent requestPermissions calls collide on Android Activity and can deadlock forever).
        if (Platform.OS === 'android') {
          await withSafeTimeout(
            PermissionsAndroid.requestMultiple([
              PermissionsAndroid.PERMISSIONS.CAMERA,
              PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            ]),
            4000,
            null
          );
        } else {
          await withSafeTimeout(Audio.requestPermissionsAsync(), 4000, null);
          await withSafeTimeout(ImagePicker.requestCameraPermissionsAsync(), 4000, null);
        }
      } catch {
        // Non-blocking
      }

      let accessToken: string | null = api.getAccessToken();
      try {
        const hydrated = await withSafeTimeout(api.hydrateToken(), 8000, accessToken);
        if (hydrated) accessToken = hydrated;
      } catch {
        // Fall back to in-memory token or allow training invite flow
      } finally {
        if (active) {
          pushedWebTokenRef.current = null;
          setToken(accessToken);
          setReady(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Watchdog: never leave the teacher staring at an infinite loading spinner if WebView stalls silently
  useEffect(() => {
    if (!ready || loadFailed || !webLoading) return undefined;
    const timer = setTimeout(() => {
      setWebLoading(false);
      setLoadFailed(true);
    }, 22000);
    return () => clearTimeout(timer);
  }, [ready, loadFailed, webLoading, webViewKey]);

  const effectiveSessionId = rawSessionId || String(sessionContext?.sessionId || '');

  const navigateToPostSessionEval = useCallback(
    (evaluatedInRoom = false) => {
      if (hasExitedRef.current) return;
      hasExitedRef.current = true;
      if (isTrainingRoom) {
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/(tabs)');
        }
        return;
      }
      if (!evaluatedInRoom && effectiveSessionId) {
        router.replace({
          pathname: '/(tabs)/sessions',
          params: { evalSessionId: effectiveSessionId },
        });
      } else {
        router.replace('/(tabs)/sessions');
      }
    },
    [isTrainingRoom, effectiveSessionId, router]
  );

  const syncStateFromServer = useCallback(async () => {
    if (!rawRoom || loadFailed || appStateRef.current !== 'active') return;
    if (!token && !trainingTicket) return;
    try {
      const res = await api.get<{
        classroomState?: RemoteClassroomState;
        sessionContext?: RemoteSessionContext;
        permissions?: {
          isHost?: boolean;
          canEndRoom?: boolean;
          isTrainingRoom?: boolean;
          isPracticeHost?: boolean;
        };
      }>(`/api/live/sessions/${encodeURIComponent(rawRoom)}/state${inviteQuery}`, {
        auth: !trainingTicket,
        ...(inviteHeaders ? { headers: inviteHeaders } : {}),
      });
      pushTokenToWebView(api.getAccessToken());
      if (res?.permissions) {
        setRoomPermissions(res.permissions);
      }
      if (res?.sessionContext) {
        setSessionContext(res.sessionContext);
      }
      if (res?.classroomState) {
        const nextAlerts = res.classroomState.engagement?.activeListenerAlerts || [];
        if (nextAlerts.length > prevAlertsCountRef.current) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
        prevAlertsCountRef.current = nextAlerts.length;
        setRoomState(res.classroomState);
      }
    } catch {
      // Room may still be provisioning
    }
  }, [loadFailed, pushTokenToWebView, rawRoom, inviteQuery, inviteHeaders, token, trainingTicket]);

  // Live 1-second session clock for wrap-up & overrun alerts
  useEffect(() => {
    const tick = setInterval(() => {
      if (appStateRef.current === 'active') {
        setNowMs(Date.now());
      }
    }, 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      appStateRef.current = next;
      if (next === 'active') {
        void syncStateFromServer();
      }
    });
    return () => sub.remove();
  }, [syncStateFromServer]);

  useEffect(() => {
    if (!ready || !rawRoom || loadFailed) return undefined;
    void syncStateFromServer();
    const timer = setInterval(() => {
      if (appStateRef.current === 'active') {
        void syncStateFromServer();
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [loadFailed, ready, rawRoom, syncStateFromServer]);

  const sendHostPatch = useCallback(
    async (patch: Record<string, unknown>, feedbackText: string) => {
      if (!rawRoom || !mobileIsHost) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      try {
        const res = await api.patch<{ classroomState?: RemoteClassroomState }>(
          `/api/live/sessions/${encodeURIComponent(rawRoom)}/state${inviteQuery}`,
          patch,
          { auth: !trainingTicket, ...(inviteHeaders ? { headers: inviteHeaders } : {}) }
        );
        if (res?.classroomState) {
          setRoomState(res.classroomState);
        }
        showFeedback(feedbackText);
      } catch {
        showFeedback(ar ? 'تعذر إرسال الأمر للغرفة حالياً' : 'Could not update classroom right now');
      }
    },
    [ar, rawRoom, mobileIsHost, inviteQuery, inviteHeaders, trainingTicket, showFeedback]
  );

  const endSessionForEveryone = useCallback(async () => {
    if (!rawRoom || endingSession) return;
    setEndingSession(true);
    const requestOptions = {
      auth: !trainingTicket,
      timeoutMs: 20000,
      ...(inviteHeaders ? { headers: inviteHeaders } : {}),
    };
    let ended = false;
    try {
      ended = await endLiveRoomWithFallback(
        () => api.post(`/api/live/sessions/${encodeURIComponent(rawRoom)}/end`, {}, requestOptions),
        () => api.patch(
          `/api/live/sessions/${encodeURIComponent(rawRoom)}/live`,
          { isLive: false, endSession: true },
          requestOptions
        )
      );
    } finally {
      if (screenActiveRef.current) setEndingSession(false);
    }
    if (!screenActiveRef.current) return;
    if (!ended) {
      showFeedback(
        ar
          ? 'تعذر إنهاء الحصة. ما زالت الغرفة مفتوحة؛ حاول مرة أخرى.'
          : 'Could not end the session. The room is still open — try again.'
      );
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    navigateToPostSessionEval(false);
  }, [rawRoom, endingSession, trainingTicket, inviteHeaders, ar, showFeedback, navigateToPostSessionEval]);

  const confirmEndSession = useCallback(() => {
    Alert.alert(
      ar ? 'إنهاء الحصة للجميع؟' : 'End Session for All?',
      ar
        ? 'يمكنك أيضاً اعتماد حصاد الحصة الفوري من شريط الخطوات داخل الغرفة، أو إنهاء الحصة الآن والتقييم من لوحة الحصص.'
        : 'You can complete the instant harvest inside the room step bar, or end now and evaluate from Sessions.',
      [
        {
          text: ar ? 'إنهاء الحصة والانتقال للتقييم' : 'End & Evaluate',
          style: 'destructive',
          onPress: () => void endSessionForEveryone(),
        },
        { text: ar ? 'البقاء في القاعة' : 'Stay', style: 'cancel' },
      ]
    );
  }, [ar, endSessionForEveryone]);

  const confirmTemporaryLeave = useCallback(() => {
    if (isTrainingRoom && !mobileCanEndRoom) {
      Alert.alert(
        ar ? 'مغادرة غرفة التدريب؟' : 'Leave Training Room?',
        ar
          ? 'ستغادر غرفة التدريب الآن مع بقائها مفتوحة إذا أردت العودة لاحقاً عبر الرابط.'
          : 'You will leave the training room while it remains open if you wish to rejoin via the invite link.',
        [
          { text: ar ? 'مغادرة التدريب' : 'Leave Training', onPress: () => router.back() },
          { text: ar ? 'البقاء' : 'Stay', style: 'cancel' },
        ]
      );
      return;
    }
    Alert.alert(
      ar ? 'مغادرة مؤقتة للقاعة؟' : 'Leave Room Temporarily?',
      ar
        ? 'ستخرج من الشاشة مع بقاء القاعة مفتوحة للطلاب حتى تعود أو تنهيها لاحقاً.'
        : 'You will step out while the room stays open so you can rejoin or end it later.',
      [
        {
          text: ar ? 'مغادرة مؤقتة' : 'Leave Temporarily',
          onPress: () => router.back(),
        },
        ...(mobileCanEndRoom
          ? [
              {
                text: ar ? 'إنهاء الحصة للجميع' : 'End for All',
                style: 'destructive' as const,
                onPress: () => void endSessionForEveryone(),
              },
            ]
          : []),
        { text: ar ? 'البقاء' : 'Stay', style: 'cancel' },
      ]
    );
  }, [ar, isTrainingRoom, mobileCanEndRoom, endSessionForEveryone, router]);

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const parsed = JSON.parse(event.nativeEvent.data || '{}') as {
          type?: string;
          trainingToken?: string;
          evaluatedInRoom?: boolean;
          style?: string;
        };
        if (parsed?.type === 'WWN_SESSION_ENDED') {
          navigateToPostSessionEval(Boolean(parsed.evaluatedInRoom));
        } else if (parsed?.type === 'WWN_ROOM_READY') {
          setWebLoading(false);
        } else if (parsed?.type === 'WWN_TRAINING_TICKET' && parsed.trainingToken) {
          setTrainingTicket(String(parsed.trainingToken));
        } else if (parsed?.type === 'WWN_HAPTIC') {
          if (parsed.style === 'selection') {
            void Haptics.selectionAsync().catch(() => {});
          } else if (parsed.style === 'medium') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
          } else if (parsed.style === 'success') {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          } else {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          }
        }
      } catch {
        // Non-JSON bridge messages are ignored
      }
    },
    [navigateToPostSessionEval]
  );

  const handleRetryWebView = useCallback(async () => {
    const fallback = api.getAccessToken();
    const freshToken =
      (await withSafeTimeout(api.refreshAccessToken().catch(() => null), 8000, null)) ||
      (await withSafeTimeout(api.hydrateToken().catch(() => null), 6000, fallback)) ||
      fallback;
    pushedWebTokenRef.current = null;
    setToken(freshToken);
    setLoadFailed(false);
    setWebLoading(true);
    setWebViewKey((k) => k + 1);
  }, []);

  const classroomUrl = `${SITE_URL}/${locale}/live/${cleanRoom}?embed=mobile${
    rawInvite ? `&invite=${encodeURIComponent(rawInvite)}` : ''
  }`;
  const injectedAuthJs = useMemo(
    () => buildMobileWebViewTokenInjectionScript(token, SITE_URL, true),
    [token]
  );

  const listenerAlerts = roomState.engagement?.activeListenerAlerts || [];
  const showListenerBar = Boolean(
    sessionContext?.roomProfile?.features?.listenerBell && listenerAlerts.length > 0
  );
  const roster = sessionContext?.roster || [];
  const observerPresent = Boolean(roomState.hostSignals?.observerPresent);
  const stepPillLabel = useMemo(
    () => resolveMobileWorkflowStepLabel(roomState.workflow, sessionContext?.roomProfile, locale),
    [roomState.workflow, sessionContext?.roomProfile, locale]
  );

  const sessionClock = useMemo(
    () =>
      computeLiveSessionClock({
        scheduledAt: sessionContext?.scheduledAt || null,
        durationMinutes: sessionContext?.duration || 60,
        enteredAtMs: enteredAtRef.current,
        nowMs,
      }),
    [sessionContext?.scheduledAt, sessionContext?.duration, nowMs]
  );

  useEffect(() => {
    if (isTrainingRoom) return;
    if (sessionClock.phase === 'wrapup' && !wrapupHapticFiredRef.current) {
      wrapupHapticFiredRef.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      showFeedback(
        ar
          ? '⏱ متبقي 5 دقائق على نهاية الحصة — وقت المراجعة وحصاد الحصة'
          : '⏱ 5 minutes remaining — time for Session Harvest'
      );
    } else if (sessionClock.phase === 'overrun' && !overrunHapticFiredRef.current) {
      overrunHapticFiredRef.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      showFeedback(
        ar
          ? '⏰ انتهى وقت الحصة المجدول — يمكنك اعتماد الحصاد الآن'
          : '⏰ Scheduled lesson time reached'
      );
    }
  }, [isTrainingRoom, sessionClock.phase, ar, showFeedback]);

  const briefSessionStub = useMemo<TeacherSession | null>(() => {
    if (!briefOpen || !effectiveSessionId) return null;
    const primaryStudent = roster[0];
    return {
      _id: effectiveSessionId,
      type: sessionContext?.sessionType || 'regular',
      status: 'accepted',
      scheduledAt: sessionContext?.scheduledAt || new Date().toISOString(),
      duration: sessionContext?.duration || 60,
      student: primaryStudent
        ? { _id: primaryStudent.userId, name: primaryStudent.name }
        : undefined,
    };
  }, [briefOpen, effectiveSessionId, roster, sessionContext]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={[styles.topBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <View style={[styles.liveBadge, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Radio size={13} color={colors.goldBright} />
          {isTrainingRoom ? (
            <View style={styles.clockChip}>
              <Text style={styles.clockChipText} numberOfLines={1}>
                {mobileIsHost
                  ? ar
                    ? 'تدريب • دور المعلم'
                    : 'Training • Host'
                  : ar
                    ? 'تدريب • متدرب'
                    : 'Training • Trainee'}
              </Text>
            </View>
          ) : (
            <View
              style={[
                styles.clockChip,
                sessionClock.phase === 'overrun'
                  ? styles.clockChipOverrun
                  : sessionClock.phase === 'wrapup'
                    ? styles.clockChipWrapup
                    : null,
              ]}
            >
              <Clock
                size={11}
                color={sessionClock.phase === 'normal' ? colors.mint : colors.emeraldNight}
              />
              <Text
                style={[
                  styles.clockChipText,
                  sessionClock.phase !== 'normal' && { color: colors.emeraldNight },
                ]}
              >
                {sessionClock.remainingLabel}
              </Text>
            </View>
          )}

          <View style={styles.stepChip}>
            <Text style={styles.stepChipText} numberOfLines={1}>
              {stepPillLabel}
            </Text>
          </View>

          {observerPresent ? (
            <View
              style={styles.observerChip}
              accessibilityLabel={
                ar ? 'ولي أمر مراقب متصل بصمت' : 'Guardian observer silently connected'
              }
            >
              <ShieldCheck size={11} color={colors.emeraldNight} />
              <Text style={styles.observerChipText}>{ar ? 'ولي أمر' : 'Parent'}</Text>
            </View>
          ) : null}
        </View>

        <View style={[styles.headerBtns, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          {effectiveSessionId ? (
            <Pressable
              onPress={() => setBriefOpen(true)}
              hitSlop={4}
              style={({ pressed }) => [styles.briefBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={ar ? 'ملخص التحضير' : 'Pre-Class Brief'}
            >
              <BookOpenCheck size={14} color={colors.mint} />
            </Pressable>
          ) : null}

          {mobileCanEndRoom ? (
            <Pressable
              disabled={endingSession}
              onPress={confirmEndSession}
              hitSlop={4}
              style={({ pressed }) => [
                styles.endRoomBtn,
                (pressed || endingSession) && styles.pressed,
              ]}
              accessibilityRole="button"
            >
              <CheckCircle size={13} color={colors.emeraldNight} />
              <Text style={styles.endRoomText}>
                {endingSession ? (ar ? 'إنهاء…' : 'Ending…') : ar ? 'إنهاء' : 'End'}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={confirmTemporaryLeave}
            hitSlop={4}
            style={({ pressed }) => [styles.exitBtn, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <PhoneOff size={13} color={colors.white} />
            <Text style={styles.exitText}>{ar ? 'خروج' : 'Leave'}</Text>
          </Pressable>
        </View>
      </View>

      {statusFeedback ? (
        <View style={styles.feedbackBar}>
          <Text style={styles.feedbackToast}>{statusFeedback}</Text>
        </View>
      ) : null}

      {/* Active Listener Bell Alerts (Group Circles Only) */}
      {showListenerBar ? (
        <View style={[styles.listenerBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Bell size={14} color={colors.emeraldDeep} />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.listenerScroll}
          >
            {listenerAlerts.map((al) => (
              <Pressable
                key={al.id}
                onPress={() =>
                  void sendHostPatch(
                    { rewardListenerAlertId: al.id },
                    ar
                      ? `تم منح نجمة المستمع اليقظ لـ ${al.studentName} 🌟`
                      : `Awarded active-listener star to ${al.studentName} 🌟`
                  )
                }
                style={styles.listenerChip}
              >
                <Award size={12} color={colors.emerald} />
                <Text style={styles.listenerChipText}>
                  {al.studentName} ({ar ? `ص ${al.page}` : `p.${al.page}`}) +⭐
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.webWrap}>
        {!ready ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.gold} />
            <Text style={styles.loadingText}>{t.common.loading}</Text>
          </View>
        ) : loadFailed ? (
          <View style={styles.errorWrap}>
            <StateView
              mode="error"
              title={ar ? 'تعذر تحميل القاعة المباشرة' : 'Unable to load classroom'}
              description={
                ar
                  ? 'تأكد من اتصال الإنترنت وحاول إعادة الدخول.'
                  : 'Check your internet connection and retry.'
              }
              actionLabel={t.common.retry}
              onAction={() => void handleRetryWebView()}
            />
          </View>
        ) : (
          <>
            <WebView
              key={webViewKey}
              ref={webViewRef}
              source={{ uri: classroomUrl }}
              injectedJavaScriptBeforeContentLoaded={injectedAuthJs}
              javaScriptEnabled
              domStorageEnabled
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
              allowsFullscreenVideo
              originWhitelist={allowedOrigins}
              onMessage={handleWebViewMessage}
              onLoadStart={() => setWebLoading(true)}
              onLoadEnd={() => {
                setWebLoading(false);
                pushTokenToWebView(token || api.getAccessToken(), true);
              }}
              onError={() => {
                setWebLoading(false);
                setLoadFailed(true);
              }}
              onHttpError={(syntheticEvent) => {
                const { statusCode, url } = syntheticEvent.nativeEvent;
                if (statusCode >= 500 && url?.startsWith(siteOrigin)) {
                  setWebLoading(false);
                  setLoadFailed(true);
                }
              }}
              onRenderProcessGone={() => {
                setWebLoading(false);
                setLoadFailed(true);
              }}
            />
            {webLoading ? (
              <View style={styles.overlayLoad} pointerEvents="none">
                <ActivityIndicator size="large" color={colors.gold} />
                <Text style={styles.loadingText}>
                  {ar
                    ? 'جاري تجهيز قاعة الحلقة التفاعلية...'
                    : 'Preparing interactive classroom...'}
                </Text>
              </View>
            ) : null}
          </>
        )}
      </View>

      {/* In-Room Pre-Class Pedagogy Brief Peek */}
      <PreClassBriefModal session={briefSessionStub} onClose={() => setBriefOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  topBar: {
    minHeight: 46,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    backgroundColor: colors.emeraldDeep,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(212, 175, 107, 0.25)',
    gap: 6,
  },
  liveBadge: { alignItems: 'center', gap: 5, flex: 1, minWidth: 0 },
  clockChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(15, 107, 79, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.3)',
  },
  clockChipWrapup: {
    backgroundColor: colors.goldBright,
    borderColor: colors.goldBright,
  },
  clockChipOverrun: {
    backgroundColor: '#FCA5A5',
    borderColor: colors.danger,
  },
  clockChipText: { color: colors.mint, fontSize: 11, fontFamily: fonts.extraBold },
  stepChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(212, 175, 107, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.38)',
    flexShrink: 1,
  },
  stepChipText: {
    color: colors.goldBright,
    fontSize: 10,
    fontFamily: fonts.bold,
  },
  observerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.mint,
  },
  observerChipText: { color: colors.emeraldNight, fontSize: 10, fontFamily: fonts.extraBold },
  headerBtns: { alignItems: 'center', gap: 5 },
  briefBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  endRoomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    backgroundColor: colors.goldBright,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
  },
  endRoomText: { color: colors.emeraldNight, fontSize: 11, fontFamily: fonts.bold },
  exitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    backgroundColor: colors.danger,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
  },
  pressed: { opacity: 0.8 },
  exitText: { color: colors.white, fontSize: 11, fontFamily: fonts.bold },
  feedbackBar: {
    backgroundColor: colors.emeraldNight,
    paddingVertical: 4,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(212, 175, 107, 0.2)',
  },
  feedbackToast: {
    color: colors.goldBright,
    fontSize: 11,
    fontFamily: fonts.bold,
    textAlign: 'center',
  },
  listenerBar: {
    backgroundColor: colors.goldBright,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    alignItems: 'center',
    gap: spacing.xs,
  },
  listenerScroll: { gap: 6, alignItems: 'center' },
  listenerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.white,
    paddingHorizontal: 10,
    minHeight: 32,
    borderRadius: radius.pill,
  },
  listenerChipText: { color: colors.emeraldDeep, fontSize: 11, fontFamily: fonts.bold },
  webWrap: { flex: 1, backgroundColor: colors.emeraldNight },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  overlayLoad: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.emeraldNight,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: { color: colors.mint, fontSize: 14, fontFamily: fonts.semiBold },
  errorWrap: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.xl,
    backgroundColor: colors.emeraldNight,
  },
});
