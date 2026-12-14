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
  BookOpen,
  BookOpenCheck,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  Eye,
  Flag,
  Gamepad2,
  Lock,
  MessageSquare,
  PhoneOff,
  Radio,
  ShieldCheck,
  SkipForward,
  Snowflake,
  Sparkles,
  Trophy,
  Unlock,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { SITE_URL } from '../../src/lib/config';
import {
  buildMobileWebViewTokenInjectionScript,
  buildQariAudioPatch,
  computeLiveSessionClock,
  HifzVeilMode,
  nextHifzVeilMode,
  parseAyahFromKey,
  resolveTrustedWebViewOrigins,
  withSafeTimeout,
} from '../../src/lib/contracts';
import { getJuzByPage, getSurahByPage, SurahMeta } from '../../src/lib/surahs';
import { TeacherSession } from '../../src/types/teacher';
import {
  LivePinnedMistakeItem,
  LiveQuickMistakeModal,
} from '../../src/components/LiveQuickMistakeModal';
import {
  LiveRosterModerationModal,
  LiveRosterStudent,
} from '../../src/components/LiveRosterModerationModal';
import { PreClassBriefModal } from '../../src/components/PreClassBriefModal';
import { StateView } from '../../src/components/StateView';
import { SurahPickerModal } from '../../src/components/SurahPickerModal';
import { colors, fonts, radius, spacing } from '../../src/theme/tokens';

interface ListenerAlertItem {
  id: string;
  studentId: string;
  studentName: string;
  page: number;
}

interface QueueStudentItem {
  studentId: string;
  studentName: string;
}

interface RemoteSessionContext {
  sessionId?: string | null;
  sessionType?: 'trial' | 'regular' | 'group_circle';
  title?: string;
  scheduledAt?: string | null;
  duration?: number;
  roster?: LiveRosterStudent[];
}

interface RemoteClassroomState {
  mushaf?: {
    page?: number;
    surahNumber?: number;
    ayahKey?: string;
    hifzVeilMode?: HifzVeilMode;
    qariAudio?: {
      reciter?: string;
      surah?: number;
      ayah?: number;
      repeat?: number;
      pauseAfterEach?: boolean;
      playing?: boolean;
    };
    pinnedMistakes?: LivePinnedMistakeItem[];
  };
  tajweedLab?: {
    activeModal?: 'none' | 'metronome' | 'makharij' | 'qaida' | 'ritual';
    metronome?: {
      counts?: number;
      tempo?: 'tahqeeq' | 'tadweer' | 'hadr';
      active?: boolean;
    };
    ritualType?: 'none' | 'opening' | 'closing' | 'sajdah';
  };
  activeGame?: {
    roundId?: string;
    status?: 'idle' | 'active' | 'revealed';
    submissions?: Array<{ studentName: string; isCorrect: boolean }>;
  };
  engagement?: {
    totalStars?: number;
    activeListenerAlerts?: ListenerAlertItem[];
  };
  whiteboard?: {
    mode?: string;
    permission?: string;
    boardsFrozen?: boolean;
  };
  circleQueue?: {
    activeReciterId?: string;
    activeReciterName?: string;
    timerPaused?: boolean;
    queue?: QueueStudentItem[];
  };
  controls?: {
    activeStageTab?: 'mushaf' | 'whiteboard' | 'games' | 'circle' | 'video';
    followTeacherTab?: boolean;
    micPolicy?: 'open' | 'reciter_only' | 'locked';
    cameraPolicy?: 'open' | 'reciter_only' | 'locked';
    chatMode?: 'everyone' | 'teacher_only' | 'locked';
  };
  moderation?: {
    roomLocked?: boolean;
    mutedStudentIds?: string[];
    removedStudentIds?: string[];
  };
  hostSignals?: {
    observerPresent?: boolean;
  };
}

const QUICK_MOBILE_CHALLENGES = [
  {
    mode: 'missing_word',
    labelAr: '🎯 الكلمة المفقودة',
    labelEn: '🎯 Missing Word',
    surahName: 'سورة الملك',
    ayahNumber: 2,
    prompt: 'لِيَبْلُوَكُمْ أَيُّكُمْ أَحْسَنُ _____',
    options: ['عَمَلًا', 'قَوْلًا', 'صَبْرًا', 'ذِكْرًا'],
    correctAnswer: 'عَمَلًا',
    explanation: 'الآية الثانية من سورة الملك: أيكم أحسن عملاً.',
  },
  {
    mode: 'tajweed_hunter',
    labelAr: '🎙️ صائد التجويد',
    labelEn: '🎙️ Tajweed Hunter',
    surahName: 'سورة الفاتحة',
    ayahNumber: 7,
    prompt: 'ما نوع المد في كلمة: «الضَّالِّينَ»؟',
    options: ['مد لازم كلمي مثقّل (6 حركات)', 'مد واجب متصل', 'مد عارض للسكون', 'مد طبيعي'],
    correctAnswer: 'مد لازم كلمي مثقّل (6 حركات)',
    explanation: 'حرف مد تلاه حرف مشدد في كلمة واحدة فيُمد 6 حركات لزوماً.',
  },
  {
    mode: 'intruder_word',
    labelAr: '🕵️ الكلمة الدخيلة',
    labelEn: '🕵️ Intruder Word',
    surahName: 'سورة العاديات',
    ayahNumber: 11,
    prompt: 'أين اللفظ الدخيل في: «إِنَّ رَبَّهُم بِهِمْ يَوْمَئِذٍ لَّبَصِيرٌ»؟',
    options: ['لَّبَصِيرٌ (الصواب: لَّخَبِيرٌ)', 'رَبَّهُم', 'بِهِمْ', 'يَوْمَئِذٍ'],
    correctAnswer: 'لَّبَصِيرٌ (الصواب: لَّخَبِيرٌ)',
    explanation: 'خاتمة سورة العاديات: «إِنَّ رَبَّهُم بِهِمْ يَوْمَئِذٍ لَّخَبِيرٌ».',
  },
];

/**
 * In-App Teacher Live Classroom Screen V4.0
 * - Origin-guarded token bridge + WWN_SESSION_ENDED -> Evaluation Handoff
 * - Guardian silent observer indicator (hostSignals.observerPresent)
 * - Room lock, classroom chat mode, synced whiteboard tab switching, 114-surah navigator
 * - Confirmed session end, AppState-paused polling, Android render-crash recovery
 */
export default function TeacherLiveClassroomScreen() {
  useKeepAwake();
  const router = useRouter();
  const { roomId, sessionId, invite } = useLocalSearchParams<{ roomId: string; sessionId?: string; invite?: string }>();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';

  const [ready, setReady] = useState(false);
  const [webLoading, setWebLoading] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [trainingTicket, setTrainingTicket] = useState<string>('');
  const [webStudentPreviewActive, setWebStudentPreviewActive] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [webViewKey, setWebViewKey] = useState(0);
  const [dockExpanded, setDockExpanded] = useState(false);
  const [dockGroup, setDockGroup] = useState<'recitation' | 'manage' | 'motivate'>('recitation');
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
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [navigatorTab, setNavigatorTab] = useState<'surahs' | 'juz'>('surahs');
  const [mistakeModalOpen, setMistakeModalOpen] = useState(false);
  const [rosterModalOpen, setRosterModalOpen] = useState(false);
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

  const rawRoom = String(roomId || '').trim();
  const rawSessionId = String(sessionId || '').trim();
  const rawInvite = String(invite || '').trim();
  const isTrainingRoom = Boolean(roomPermissions?.isTrainingRoom || rawRoom.startsWith('training_'));
  const mobileIsHost = roomPermissions?.isHost !== undefined ? Boolean(roomPermissions.isHost) : !isTrainingRoom;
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
    }, 2400);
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

  const pushTokenToWebView = useCallback(
    (nextToken: string | null, force = false) => {
      if (!nextToken || (!force && nextToken === pushedWebTokenRef.current) || !webViewRef.current) return;
      pushedWebTokenRef.current = nextToken;
      webViewRef.current.injectJavaScript(
        buildMobileWebViewTokenInjectionScript(nextToken, SITE_URL, true)
      );
    },
    []
  );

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

  const navigateToPostSessionEval = useCallback(() => {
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
    if (rawSessionId) {
      router.replace({
        pathname: '/(tabs)/sessions',
        params: { evalSessionId: rawSessionId },
      });
    } else {
      router.replace('/(tabs)/sessions');
    }
  }, [isTrainingRoom, rawSessionId, router]);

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
      }>(
        `/api/live/sessions/${encodeURIComponent(rawRoom)}/state${inviteQuery}`,
        { auth: !trainingTicket, ...(inviteHeaders ? { headers: inviteHeaders } : {}) }
      );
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
    }, 3000);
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

  const jumpTeacherMushafToPage = useCallback(
    (targetPage: number, surahMeta?: SurahMeta) => {
      const clamped = Math.max(1, Math.min(604, Math.floor(targetPage) || 1));
      const resolvedSurah = surahMeta || getSurahByPage(clamped);
      const resolvedJuz = getJuzByPage(clamped);
      setRoomState((prev) => ({
        ...prev,
        mushaf: { ...(prev.mushaf || {}), page: clamped, surahNumber: resolvedSurah.number },
      }));
      void sendHostPatch(
        {
          mushaf: {
            page: clamped,
            surahNumber: resolvedSurah.number,
            ayahKey: '',
            wordIndex: -1,
            wordText: '',
            spotlightWord: '',
          },
          controls: {
            activeStageTab: 'mushaf',
            followTeacherTab: true,
          },
        },
        ar
          ? `تم فتح سورة ${resolvedSurah.nameAr} • الجزء ${resolvedJuz} • ص ${clamped} 📖`
          : `Opened ${resolvedSurah.nameEn} • Juz ${resolvedJuz} • p.${clamped} 📖`
      );
    },
    [ar, sendHostPatch]
  );

  const endSessionForEveryone = useCallback(async () => {
    if (!rawRoom || endingSession) return;
    setEndingSession(true);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    try {
      await api.post(`/api/live/sessions/${encodeURIComponent(rawRoom)}/end`, {}, { auth: true });
    } catch {
      try {
        await api.patch(
          `/api/live/sessions/${encodeURIComponent(rawRoom)}/live`,
          { isLive: false, endSession: true },
          { auth: true }
        );
      } catch {
        // non-blocking
      }
    }
    navigateToPostSessionEval();
  }, [rawRoom, endingSession, navigateToPostSessionEval]);

  const confirmEndSession = useCallback(() => {
    Alert.alert(
      ar ? 'إنهاء الحصة للجميع؟' : 'End Session for All?',
      ar
        ? 'سيتم إغلاق القاعة لجميع الطلاب والانتقال مباشرة لشاشة تقييم الحصة وحصاد التلاوة.'
        : 'This closes the classroom for all learners and opens the post-session evaluation.',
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

  const handleToggleMuteStudent = useCallback(
    async (studentId: string, studentName: string, nextMuted: boolean) => {
      if (!rawRoom) return;
      try {
        const res = await api.post<{ classroomState?: RemoteClassroomState }>(
          `/api/live/sessions/${encodeURIComponent(rawRoom)}/participants/${encodeURIComponent(studentId)}/mute${inviteQuery}`,
          { muted: nextMuted },
          { auth: !trainingTicket, ...(inviteHeaders ? { headers: inviteHeaders } : {}) }
        );
        if (res?.classroomState) setRoomState(res.classroomState);
        showFeedback(
          nextMuted
            ? ar ? `تم كتم ميكروفون ${studentName} 🔇` : `Muted ${studentName} 🔇`
            : ar ? `تم السماح بالميكروفون لـ ${studentName} 🎙️` : `Unmuted ${studentName} 🎙️`
        );
      } catch {
        showFeedback(ar ? 'تعذر تحديث حالة الكتم' : 'Could not update mute state');
      }
    },
    [ar, rawRoom, inviteQuery, inviteHeaders, trainingTicket, showFeedback]
  );

  const handleToggleRemoveStudent = useCallback(
    async (studentId: string, studentName: string, restore: boolean) => {
      if (!rawRoom || !mobileCanEndRoom) return;
      try {
        const res = await api.post<{ classroomState?: RemoteClassroomState }>(
          `/api/live/sessions/${encodeURIComponent(rawRoom)}/participants/${encodeURIComponent(studentId)}/remove${inviteQuery}`,
          { restore },
          { auth: !trainingTicket, ...(inviteHeaders ? { headers: inviteHeaders } : {}) }
        );
        if (res?.classroomState) setRoomState(res.classroomState);
        showFeedback(
          restore
            ? ar ? `تمت إعادة ${studentName} للقاعة ✅` : `Restored ${studentName} ✅`
            : ar ? `تم إخراج ${studentName} من القاعة` : `Removed ${studentName} from room`
        );
      } catch {
        showFeedback(ar ? 'تعذر تحديث حالة المشارك' : 'Could not update participant');
      }
    },
    [ar, rawRoom, mobileCanEndRoom, inviteQuery, inviteHeaders, trainingTicket, showFeedback]
  );

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const parsed = JSON.parse(event.nativeEvent.data || '{}') as {
          type?: string;
          trainingToken?: string;
          active?: boolean;
        };
        if (parsed?.type === 'WWN_SESSION_ENDED') {
          navigateToPostSessionEval();
        } else if (parsed?.type === 'WWN_ROOM_READY') {
          setWebLoading(false);
        } else if (parsed?.type === 'WWN_TRAINING_TICKET' && parsed.trainingToken) {
          setTrainingTicket(String(parsed.trainingToken));
        } else if (parsed?.type === 'WWN_STUDENT_PREVIEW') {
          const previewOn = Boolean(parsed.active);
          setWebStudentPreviewActive(previewOn);
          if (previewOn) setDockExpanded(false);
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
      (await withSafeTimeout(api.refreshAccessToken().catch(() => null), 8000, null))
      || (await withSafeTimeout(api.hydrateToken().catch(() => null), 6000, fallback))
      || fallback;
    pushedWebTokenRef.current = null;
    setToken(freshToken);
    setLoadFailed(false);
    setWebLoading(true);
    setWebViewKey((k) => k + 1);
  }, []);

  const classroomUrl = `${SITE_URL}/${locale}/live/${cleanRoom}?embed=mobile${rawInvite ? `&invite=${encodeURIComponent(rawInvite)}` : ''}`;
  const injectedAuthJs = useMemo(
    () => buildMobileWebViewTokenInjectionScript(token, SITE_URL, true),
    [token]
  );

  const activePage = roomState.mushaf?.page || 1;
  const activeSurah = getSurahByPage(activePage);
  const activeJuz = getJuzByPage(activePage);
  const activeAyahNumber = parseAyahFromKey(roomState.mushaf?.ayahKey, 1);
  const pinnedMistakes = roomState.mushaf?.pinnedMistakes || [];
  const qariPlaying = Boolean(roomState.mushaf?.qariAudio?.playing);
  const totalStars = roomState.engagement?.totalStars ?? 0;
  const currentVeil = roomState.mushaf?.hifzVeilMode || 'none';
  const currentRitual = roomState.tajweedLab?.ritualType || 'none';
  const currentTajweedModal = roomState.tajweedLab?.activeModal || 'none';
  const listenerAlerts = roomState.engagement?.activeListenerAlerts || [];
  const waitingQueue = roomState.circleQueue?.queue || [];
  const activeReciterId = roomState.circleQueue?.activeReciterId || '';
  const activeReciterName = roomState.circleQueue?.activeReciterName || '';
  const turnTimerPaused = Boolean(roomState.circleQueue?.timerPaused);
  const roster = sessionContext?.roster || [];
  const effectiveSessionId = rawSessionId || String(sessionContext?.sessionId || '');
  const activeGameStatus = roomState.activeGame?.status || 'idle';
  const curMicPolicy = roomState.controls?.micPolicy || 'open';
  const curCamPolicy = roomState.controls?.cameraPolicy || 'open';
  const curChatMode = roomState.controls?.chatMode || 'teacher_only';
  const roomLocked = Boolean(roomState.moderation?.roomLocked);
  const mutedStudentIds = roomState.moderation?.mutedStudentIds || [];
  const removedStudentIds = roomState.moderation?.removedStudentIds || [];
  const observerPresent = Boolean(roomState.hostSignals?.observerPresent);
  const isMiniBoardsOpen = roomState.whiteboard?.permission === 'all_miniboards';
  const boardsFrozen = Boolean(roomState.whiteboard?.boardsFrozen);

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
      showFeedback(ar ? '⏱ متبقي 5 دقائق على نهاية الحصة — وقت المراجعة والختام' : '⏱ 5 minutes remaining — time to wrap up');
    } else if (sessionClock.phase === 'overrun' && !overrunHapticFiredRef.current) {
      overrunHapticFiredRef.current = true;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      showFeedback(ar ? '⏰ انتهى وقت الحصة المجدول — يمكنك إنهاؤها الآن' : '⏰ Scheduled lesson time reached');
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
      student: primaryStudent ? { _id: primaryStudent.userId, name: primaryStudent.name } : undefined,
    };
  }, [briefOpen, effectiveSessionId, roster, sessionContext]);

  const activeMistakeStudentId = activeReciterId || roster[0]?.userId || '';
  const activeMistakeStudentName = activeReciterName || roster[0]?.name || '';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={[styles.topBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <View style={[styles.liveBadge, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Radio size={14} color={colors.goldBright} />
          {isTrainingRoom ? (
            <View style={styles.clockChip}>
              <Text style={styles.clockChipText}>
                {mobileIsHost
                  ? (ar ? 'تدريب • دور المعلم' : 'Training • Practice Host')
                  : (ar ? 'تدريب • شاشة الطالب' : 'Training • Trainee')}
              </Text>
            </View>
          ) : (
            <>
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
              <View style={styles.starsChip}>
                <Trophy size={11} color={colors.goldBright} />
                <Text style={styles.starsText}>{totalStars}</Text>
              </View>
            </>
          )}
          {observerPresent ? (
            <View
              style={styles.observerChip}
              accessibilityLabel={ar ? 'ولي أمر مراقب متصل بصمت' : 'Guardian observer silently connected'}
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
              style={({ pressed }) => [styles.dockToggleBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={ar ? 'ملخص التحضير' : 'Pre-Class Brief'}
            >
              <BookOpenCheck size={13} color={colors.mint} />
            </Pressable>
          ) : null}

          {mobileIsHost && !webStudentPreviewActive ? (
            <Pressable
              onPress={() => setDockExpanded((v) => !v)}
              hitSlop={4}
              style={({ pressed }) => [styles.dockToggleBtn, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Sparkles size={13} color={colors.goldBright} />
              <Text style={styles.dockToggleText}>{ar ? 'أدواتي' : 'Tools'}</Text>
              {dockExpanded ? (
                <ChevronUp size={13} color={colors.goldBright} />
              ) : (
                <ChevronDown size={13} color={colors.goldBright} />
              )}
            </Pressable>
          ) : null}

          {mobileCanEndRoom ? (
            <Pressable
              disabled={endingSession}
              onPress={confirmEndSession}
              hitSlop={4}
              style={({ pressed }) => [styles.endRoomBtn, (pressed || endingSession) && styles.pressed]}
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

      {/* Active Reciter Spotlight Strip */}
      {activeReciterName ? (
        <Pressable
          onPress={() => setRosterModalOpen(true)}
          style={[styles.reciterBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}
        >
          <Text style={styles.reciterBarText} numberOfLines={1}>
            {ar
              ? `🎙️ يقرأ الآن: ${activeReciterName}${waitingQueue.length > 0 ? ` • بالانتظار: ${waitingQueue.length}` : ''}`
              : `🎙️ Reciting: ${activeReciterName}${waitingQueue.length > 0 ? ` • Waiting: ${waitingQueue.length}` : ''}`}
          </Text>
          <Text style={styles.reciterBarAction}>{ar ? 'إدارة الدور ▾' : 'Manage ▾'}</Text>
        </Pressable>
      ) : null}

      {/* Active Listener Bell Alerts */}
      {listenerAlerts.length > 0 ? (
        <View style={[styles.listenerBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Bell size={14} color={colors.emeraldDeep} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.listenerScroll}>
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

      {/* Teacher Quick Command Dock — organized into 3 clean step groups, collapsed by default for full-screen Mushaf */}
      {mobileIsHost && !webStudentPreviewActive && dockExpanded ? (
        <View style={styles.quickDock}>
          {statusFeedback ? <Text style={styles.feedbackToast}>{statusFeedback}</Text> : null}

          <View style={[styles.dockGroupTabs, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
            {(
              [
                { key: 'recitation', ar: '📖 التلاوة والمصحف', en: '📖 Recitation' },
                { key: 'manage', ar: '👥 الأدوار والإدارة', en: '👥 Manage' },
                { key: 'motivate', ar: '✨ التحفيز والتحدي', en: '✨ Motivate' },
              ] as const
            ).map((grp) => {
              const active = dockGroup === grp.key;
              return (
                <Pressable
                  key={grp.key}
                  onPress={() => setDockGroup(grp.key)}
                  style={[styles.dockGroupTab, active && styles.dockGroupTabActive]}
                >
                  <Text style={[styles.dockGroupTabText, active && styles.dockGroupTabTextActive]}>
                    {ar ? grp.ar : grp.en}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dockRow}>
            {dockGroup === 'recitation' ? (
              <>
                <Pressable
                  onPress={() => jumpTeacherMushafToPage(activePage - 1)}
                  disabled={activePage <= 1}
                  hitSlop={4}
                  style={[styles.navStepBtn, activePage <= 1 && { opacity: 0.35 }]}
                  accessibilityLabel={ar ? 'الصفحة السابقة' : 'Previous Page'}
                >
                  {isRTL ? <ChevronRight size={16} color={colors.goldBright} /> : <ChevronLeft size={16} color={colors.goldBright} />}
                </Pressable>

                <Pressable
                  onPress={() => {
                    setNavigatorTab('surahs');
                    setNavigatorOpen(true);
                  }}
                  style={styles.mushafNavBtn}
                >
                  <BookOpen size={13} color={colors.emeraldNight} />
                  <Text style={styles.mushafNavBtnText}>
                    {ar
                      ? `سورة ${activeSurah.nameAr} • ص ${activePage} ▾`
                      : `${activeSurah.nameEn} • p.${activePage} ▾`}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setNavigatorTab('juz');
                    setNavigatorOpen(true);
                  }}
                  style={styles.juzNavBtn}
                >
                  <Compass size={13} color={colors.goldBright} />
                  <Text style={styles.juzNavBtnText}>
                    {ar ? `الجزء ${activeJuz} ▾` : `Juz ${activeJuz} ▾`}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => jumpTeacherMushafToPage(activePage + 1)}
                  disabled={activePage >= 604}
                  hitSlop={4}
                  style={[styles.navStepBtn, activePage >= 604 && { opacity: 0.35 }]}
                  accessibilityLabel={ar ? 'الصفحة التالية' : 'Next Page'}
                >
                  {isRTL ? <ChevronLeft size={16} color={colors.goldBright} /> : <ChevronRight size={16} color={colors.goldBright} />}
                </Pressable>

                <Pressable
                  onPress={() => setMistakeModalOpen(true)}
                  style={[styles.veilBtn, pinnedMistakes.length > 0 && styles.veilBtnActive]}
                >
                  <Flag size={13} color={pinnedMistakes.length > 0 ? colors.emeraldNight : colors.danger} />
                  <Text style={[styles.veilBtnText, pinnedMistakes.length > 0 && styles.veilBtnTextActive]}>
                    {ar
                      ? `تثبيت خطأ${pinnedMistakes.length > 0 ? ` (${pinnedMistakes.length})` : ''}`
                      : `Pin Note${pinnedMistakes.length > 0 ? ` (${pinnedMistakes.length})` : ''}`}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const nextPlay = !qariPlaying;
                    void sendHostPatch(
                      buildQariAudioPatch({
                        playing: nextPlay,
                        surah: activeSurah.number,
                        ayah: activeAyahNumber,
                        repeat: 2,
                        pauseAfterEach: true,
                      }),
                      nextPlay
                        ? ar
                          ? `تشغيل المصحف المعلم (الحصري) — ${activeSurah.nameAr} آية ${activeAyahNumber} 🔊`
                          : `Playing Al-Husary Muallim — ${activeSurah.nameEn} #${activeAyahNumber} 🔊`
                        : ar
                          ? 'تم إيقاف المصحف المعلم 🔇'
                          : 'Stopped Qari audio 🔇'
                    );
                  }}
                  style={[styles.veilBtn, qariPlaying && styles.veilBtnActive]}
                >
                  {qariPlaying ? (
                    <VolumeX size={13} color={colors.emeraldNight} />
                  ) : (
                    <Volume2 size={13} color={colors.mint} />
                  )}
                  <Text style={[styles.veilBtnText, qariPlaying && styles.veilBtnTextActive]}>
                    {qariPlaying
                      ? ar ? 'إيقاف الحصري' : 'Stop Qari'
                      : ar ? 'الحصري المعلم' : 'Qari Audio'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const nextVeil = nextHifzVeilMode(currentVeil);
                    const veilMsg =
                      nextVeil === 'heads'
                        ? ar ? 'تم تفعيل ستار رؤوس الآيات للطالب' : 'Ayah heads veil enabled'
                        : nextVeil === 'alternating'
                          ? ar ? 'تم تفعيل ستار الآيات التبادلي للطالب' : 'Alternating ayah veil enabled'
                          : nextVeil === 'full'
                            ? ar ? 'تم تفعيل الاختبار الغيبي الكامل للطالب' : 'Full memory veil enabled'
                            : ar ? 'تم إظهار المصحف كاملاً' : 'Full Mushaf visible';
                    void sendHostPatch({ mushaf: { hifzVeilMode: nextVeil } }, veilMsg);
                  }}
                  style={[styles.veilBtn, currentVeil !== 'none' && styles.veilBtnActive]}
                >
                  <Eye size={13} color={currentVeil !== 'none' ? colors.emeraldNight : colors.mint} />
                  <Text style={[styles.veilBtnText, currentVeil !== 'none' && styles.veilBtnTextActive]}>
                    {currentVeil === 'none'
                      ? ar ? 'ستار: كامل' : 'Veil: Off'
                      : currentVeil === 'heads'
                        ? ar ? 'ستار: رؤوس الآيات' : 'Veil: Heads'
                        : currentVeil === 'alternating'
                          ? ar ? 'ستار: تبادلي' : 'Veil: Alt'
                          : ar ? 'ستار: غيبي' : 'Veil: Full'}
                  </Text>
                </Pressable>
              </>
            ) : dockGroup === 'manage' ? (
              <>
                <Pressable
                  onPress={() => setRosterModalOpen(true)}
                  style={[styles.veilBtn, (waitingQueue.length > 0 || mutedStudentIds.length > 0) && styles.veilBtnActive]}
                >
                  <Users
                    size={13}
                    color={waitingQueue.length > 0 || mutedStudentIds.length > 0 ? colors.emeraldNight : colors.mint}
                  />
                  <Text
                    style={[
                      styles.veilBtnText,
                      (waitingQueue.length > 0 || mutedStudentIds.length > 0) && styles.veilBtnTextActive,
                    ]}
                  >
                    {ar
                      ? `الطلاب / الدور (${roster.length || waitingQueue.length})`
                      : `Students (${roster.length || waitingQueue.length})`}
                  </Text>
                </Pressable>

                {waitingQueue.length > 0 ? (
                  <Pressable
                    onPress={() =>
                      void sendHostPatch(
                        { circleQueue: { nextInQueue: true } },
                        ar
                          ? `بدأ دور التسميع للطالب ${waitingQueue[0].studentName} 🎙️`
                          : `Now reciting: ${waitingQueue[0].studentName} 🎙️`
                      )
                    }
                    style={styles.revealBtn}
                  >
                    <SkipForward size={13} color={colors.white} />
                    <Text style={styles.revealBtnText}>
                      {ar ? `التالي: ${waitingQueue[0].studentName}` : `Next: ${waitingQueue[0].studentName}`}
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  onPress={() => {
                    const nextMic =
                      curMicPolicy === 'open' ? 'reciter_only' : curMicPolicy === 'reciter_only' ? 'locked' : 'open';
                    const msg =
                      nextMic === 'reciter_only'
                        ? ar ? 'المايك مفتوح لصاحب الدور فقط 🎙️' : 'Mic: Reciter only 🎙️'
                        : nextMic === 'locked'
                          ? ar ? 'تم قفل ميكروفونات جميع الطلاب 🔇' : 'All student mics muted 🔇'
                          : ar ? 'الميكروفونات متاحة الآن' : 'Mics open for learners';
                    void sendHostPatch({ controls: { micPolicy: nextMic } }, msg);
                  }}
                  style={[styles.veilBtn, curMicPolicy !== 'open' && styles.veilBtnActive]}
                >
                  <Text style={[styles.veilBtnText, curMicPolicy !== 'open' && styles.veilBtnTextActive]}>
                    {curMicPolicy === 'open'
                      ? ar ? '🎙️ المايك: متاح' : '🎙️ Mic: Open'
                      : curMicPolicy === 'reciter_only'
                        ? ar ? '🎙️ المايك: للدور' : '🎙️ Mic: Reciter'
                        : ar ? '🔇 المايك: مقفل' : '🔇 Mic: Locked'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const nextCam =
                      curCamPolicy === 'open' ? 'reciter_only' : curCamPolicy === 'reciter_only' ? 'locked' : 'open';
                    const msg =
                      nextCam === 'open'
                        ? ar ? 'الكاميرا متاحة للطالب الآن 📷' : 'Camera open for learners 📷'
                        : nextCam === 'reciter_only'
                          ? ar ? 'الكاميرا متاحة لصاحب الدور فقط 🎯' : 'Camera: Reciter only 🎯'
                          : ar ? 'تم قفل كاميرات الطلاب 🔒' : 'Student cameras locked 🔒';
                    void sendHostPatch({ controls: { cameraPolicy: nextCam } }, msg);
                  }}
                  style={[styles.veilBtn, curCamPolicy === 'open' && styles.veilBtnActive]}
                >
                  <Video size={13} color={curCamPolicy === 'open' ? colors.emeraldNight : colors.mint} />
                  <Text style={[styles.veilBtnText, curCamPolicy === 'open' && styles.veilBtnTextActive]}>
                    {curCamPolicy === 'open'
                      ? ar ? '📷 الكاميرا: متاحة' : '📷 Cam: Open'
                      : curCamPolicy === 'reciter_only'
                        ? ar ? '🎯 الكاميرا: للدور' : '🎯 Cam: Reciter'
                        : ar ? '🔒 الكاميرا: مقفلة' : '🔒 Cam: Locked'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const nextChat =
                      curChatMode === 'teacher_only' ? 'everyone' : curChatMode === 'everyone' ? 'locked' : 'teacher_only';
                    const msg =
                      nextChat === 'everyone'
                        ? ar ? 'شات القاعة مفتوح للجميع 💬' : 'Room chat: Everyone 💬'
                        : nextChat === 'locked'
                          ? ar ? 'تم إغلاق شات القاعة مؤقتاً 🔕' : 'Room chat locked 🔕'
                          : ar ? 'شات القاعة خاص بالمعلم فقط 🛡️' : 'Room chat: Teacher only 🛡️';
                    void sendHostPatch({ controls: { chatMode: nextChat } }, msg);
                  }}
                  style={[styles.veilBtn, curChatMode === 'locked' && styles.veilBtnActive]}
                >
                  <MessageSquare size={12} color={curChatMode === 'locked' ? colors.emeraldNight : colors.mint} />
                  <Text style={[styles.veilBtnText, curChatMode === 'locked' && styles.veilBtnTextActive]}>
                    {curChatMode === 'everyone'
                      ? ar ? 'الشات: للجميع' : 'Chat: All'
                      : curChatMode === 'locked'
                        ? ar ? 'الشات: مغلق' : 'Chat: Off'
                        : ar ? 'الشات: للمعلم' : 'Chat: Host'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const nextLocked = !roomLocked;
                    void sendHostPatch(
                      { moderation: { roomLocked: nextLocked } },
                      nextLocked
                        ? ar ? 'تم قفل دخول القاعة أمام الجدد 🔒' : 'Room locked 🔒'
                        : ar ? 'تم فتح القاعة لدخول الطلاب 🔓' : 'Room unlocked 🔓'
                    );
                  }}
                  style={[styles.veilBtn, roomLocked && styles.veilBtnActive]}
                >
                  {roomLocked ? (
                    <Lock size={12} color={colors.emeraldNight} />
                  ) : (
                    <Unlock size={12} color={colors.mint} />
                  )}
                  <Text style={[styles.veilBtnText, roomLocked && styles.veilBtnTextActive]}>
                    {roomLocked ? (ar ? 'القاعة مقفلة' : 'Locked') : ar ? 'قفل القاعة' : 'Lock Room'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const opening = !isMiniBoardsOpen;
                    void sendHostPatch(
                      {
                        whiteboard: {
                          mode: 'miniboards',
                          permission: opening ? 'all_miniboards' : 'teacher_only',
                          teleport: opening,
                        },
                        controls: {
                          activeStageTab: opening ? 'whiteboard' : 'mushaf',
                          followTeacherTab: true,
                        },
                      },
                      opening
                        ? ar ? 'تم فتح ألواح الكتابة المستقلة لجميع طلاب الحلقة 🧩' : 'Opened student mini-boards 🧩'
                        : ar ? 'عادت الشاشة للمصحف وشرح المعلم 📖' : 'Switched back to Mushaf 📖'
                    );
                  }}
                  style={[styles.veilBtn, isMiniBoardsOpen && styles.veilBtnActive]}
                >
                  <Text style={[styles.veilBtnText, isMiniBoardsOpen && styles.veilBtnTextActive]}>
                    {isMiniBoardsOpen
                      ? ar ? '🧩 إغلاق الألواح' : '🧩 Close Boards'
                      : ar ? '🎨 ألواح الطلاب' : '🎨 Student Boards'}
                  </Text>
                </Pressable>

                {isMiniBoardsOpen ? (
                  <Pressable
                    onPress={() => {
                      const nextFrozen = !boardsFrozen;
                      void sendHostPatch(
                        { whiteboard: { boardsFrozen: nextFrozen } },
                        nextFrozen
                          ? ar ? 'تم تجميد ألواح الطلاب للمراجعة ❄️' : 'Student boards frozen ❄️'
                          : ar ? 'تم فك تجميد ألواح الطلاب ✏️' : 'Student boards unfrozen ✏️'
                      );
                    }}
                    style={[styles.veilBtn, boardsFrozen && styles.veilBtnActive]}
                  >
                    <Snowflake size={12} color={boardsFrozen ? colors.emeraldNight : colors.mint} />
                    <Text style={[styles.veilBtnText, boardsFrozen && styles.veilBtnTextActive]}>
                      {boardsFrozen ? (ar ? 'الألواح مجمدة' : 'Frozen') : (ar ? 'تجميد الألواح' : 'Freeze')}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : (
              <>
                {currentRitual !== 'none' ? (
                  <Pressable
                    onPress={() =>
                      void sendHostPatch(
                        { tajweedLab: { ritualType: 'none' } },
                        ar ? 'تم إغلاق نافذة الدعاء والعودة للمصحف ✅' : 'Closed prayer overlay ✅'
                      )
                    }
                    style={styles.closeRitualBtn}
                  >
                    <X size={13} color={colors.white} />
                    <Text style={styles.closeRitualText}>{ar ? 'إغلاق الدعاء' : 'Close Prayer'}</Text>
                  </Pressable>
                ) : null}

                {(
                  [
                    { key: 'metronome', ar: '⏱ المترونوم', en: '⏱ Metronome' },
                    { key: 'makharij', ar: '🗣️ المخارج', en: '🗣️ Makharij' },
                    { key: 'qaida', ar: '🔤 القاعدة', en: '🔤 Qaida' },
                  ] as const
                ).map((tool) => {
                  const active = currentTajweedModal === tool.key;
                  return (
                    <Pressable
                      key={tool.key}
                      onPress={() => {
                        const nextModal = active ? 'none' : tool.key;
                        void sendHostPatch(
                          {
                            tajweedLab: {
                              activeModal: nextModal,
                              ...(tool.key === 'metronome'
                                ? { metronome: { active: !active, counts: 4, tempo: 'tadweer' } }
                                : {}),
                            },
                          },
                          active
                            ? ar ? `تم إغلاق ${tool.ar}` : `Closed ${tool.en}`
                            : ar ? `تم فتح ${tool.ar} للطلاب` : `Opened ${tool.en}`
                        );
                      }}
                      style={[styles.badgeBtn, active && styles.veilBtnActive]}
                    >
                      <Text style={[styles.badgeBtnText, active && styles.veilBtnTextActive]}>
                        {ar ? tool.ar : tool.en}
                      </Text>
                    </Pressable>
                  );
                })}

                <Pressable
                  onPress={() =>
                    void sendHostPatch(
                      { reaction: { badgeKey: 'mashallah', label: 'ما شاء الله تبارك الله!', emoji: '🌟', starsDelta: 2 } },
                      ar ? 'أُرسل وسام: ما شاء الله 🌟' : 'Sent badge: Mashallah 🌟'
                    )
                  }
                  style={styles.badgeBtn}
                >
                  <Text style={styles.badgeBtnText}>{ar ? '🌟 ما شاء الله' : '🌟 Mashallah'}</Text>
                </Pressable>

                <Pressable
                  onPress={() =>
                    void sendHostPatch(
                      { reaction: { badgeKey: 'tajweed', label: 'تجويد متقن ومخارج صافية', emoji: '🎙️', starsDelta: 2 } },
                      ar ? 'أُرسل وسام: تجويد متقن 🎙️' : 'Sent badge: Great Tajweed 🎙️'
                    )
                  }
                  style={styles.badgeBtn}
                >
                  <Text style={styles.badgeBtnText}>{ar ? '🎙️ تجويد متقن' : '🎙️ Great Tajweed'}</Text>
                </Pressable>

                <Pressable
                  onPress={() =>
                    void sendHostPatch(
                      { tajweedLab: { ritualType: currentRitual === 'opening' ? 'none' : 'opening' } },
                      currentRitual === 'opening'
                        ? ar ? 'تم إغلاق دعاء الافتتاح' : 'Closed opening prayer'
                        : ar ? 'تم فتح دعاء بداية الحصة 🤲' : 'Opened session prayer 🤲'
                    )
                  }
                  style={[styles.badgeBtn, currentRitual === 'opening' && styles.veilBtnActive]}
                >
                  <Text style={[styles.badgeBtnText, currentRitual === 'opening' && styles.veilBtnTextActive]}>
                    {currentRitual === 'opening'
                      ? ar ? '✕ إغلاق الافتتاح' : '✕ Close Opening'
                      : ar ? '🤲 دعاء الافتتاح' : '🤲 Opening Duaa'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() =>
                    void sendHostPatch(
                      { tajweedLab: { ritualType: currentRitual === 'closing' ? 'none' : 'closing' } },
                      currentRitual === 'closing'
                        ? ar ? 'تم إغلاق دعاء الختام' : 'Closed closing prayer'
                        : ar ? 'تم فتح حصاد ودعاء الختام 📜' : 'Opened closing prayer 📜'
                    )
                  }
                  style={[styles.badgeBtn, currentRitual === 'closing' && styles.veilBtnActive]}
                >
                  <Text style={[styles.badgeBtnText, currentRitual === 'closing' && styles.veilBtnTextActive]}>
                    {currentRitual === 'closing'
                      ? ar ? '✕ إغلاق الختام' : '✕ Close Closing'
                      : ar ? '📜 دعاء الختام' : '📜 Closing Duaa'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() =>
                    void sendHostPatch(
                      { tajweedLab: { ritualType: currentRitual === 'sajdah' ? 'none' : 'sajdah' } },
                      currentRitual === 'sajdah'
                        ? ar ? 'تم إغلاق سجدة التلاوة' : 'Closed Sajdah card'
                        : ar ? 'تم فتح دعاء سجدة التلاوة 🕌' : 'Opened Sajdah prayer 🕌'
                    )
                  }
                  style={[styles.badgeBtn, currentRitual === 'sajdah' && styles.veilBtnActive]}
                >
                  <Text style={[styles.badgeBtnText, currentRitual === 'sajdah' && styles.veilBtnTextActive]}>
                    {currentRitual === 'sajdah'
                      ? ar ? '✕ إغلاق السجود' : '✕ Close Sajdah'
                      : ar ? '🕌 سجدة التلاوة' : '🕌 Sajdah'}
                  </Text>
                </Pressable>

                {activeGameStatus === 'active' ? (
                  <Pressable
                    onPress={() =>
                      void sendHostPatch(
                        { activeGame: { status: 'revealed' } },
                        ar ? 'تم كشف الإجابة الصحيحة للطلاب ✅' : 'Revealed correct answer ✅'
                      )
                    }
                    style={styles.revealBtn}
                  >
                    <Text style={styles.revealBtnText}>
                      {ar
                        ? `✅ كشف الإجابة (${roomState.activeGame?.submissions?.length || 0})`
                        : `✅ Reveal (${roomState.activeGame?.submissions?.length || 0})`}
                    </Text>
                  </Pressable>
                ) : (
                  QUICK_MOBILE_CHALLENGES.map((ch) => {
                    const label = ar ? ch.labelAr : ch.labelEn;
                    return (
                      <Pressable
                        key={ch.mode}
                        onPress={() =>
                          void sendHostPatch(
                            {
                              activeGame: {
                                roundId: `mob_${ch.mode}_${Date.now()}`,
                                status: 'active',
                                mode: ch.mode,
                                label: ch.labelAr,
                                surahName: ch.surahName,
                                ayahNumber: ch.ayahNumber,
                                prompt: ch.prompt,
                                options: ch.options,
                                correctAnswer: ch.correctAnswer,
                                explanation: ch.explanation,
                                durationSec: 25,
                              },
                            },
                            ar ? `انطلق تحدي: ${label}` : `Started challenge: ${label}`
                          )
                        }
                        style={styles.gameBtn}
                      >
                        <Gamepad2 size={13} color={colors.goldBright} />
                        <Text style={styles.gameBtnText}>{label}</Text>
                      </Pressable>
                    );
                  })
                )}
              </>
            )}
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
                ar ? 'تأكد من اتصال الإنترنت وحاول إعادة الدخول.' : 'Check your internet connection and retry.'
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
                  {ar ? 'جاري تجهيز قاعة الحلقة التفاعلية...' : 'Preparing interactive classroom...'}
                </Text>
              </View>
            ) : null}
          </>
        )}
      </View>

      {/* 114-Surah / 30-Juz / 604-Page Synced Navigator */}
      <SurahPickerModal
        visible={navigatorOpen}
        isRTL={isRTL}
        initialTab={navigatorTab}
        currentPage={activePage}
        onClose={() => setNavigatorOpen(false)}
        onSelect={(s) => jumpTeacherMushafToPage(s.startPage, s)}
        onSelectPage={(page, s) => jumpTeacherMushafToPage(page, s)}
      />

      {/* Quick Live Mistake Pinning Modal */}
      <LiveQuickMistakeModal
        visible={mistakeModalOpen}
        surahNumber={activeSurah.number}
        surahName={ar ? `سورة ${activeSurah.nameAr}` : activeSurah.nameEn}
        maxAyahs={activeSurah.ayahs}
        initialAyah={activeAyahNumber}
        studentId={activeMistakeStudentId}
        studentName={activeMistakeStudentName}
        pinnedMistakes={pinnedMistakes}
        onClose={() => setMistakeModalOpen(false)}
        onPinMistake={(patch, msg) => sendHostPatch(patch, msg)}
        onResolveMistake={(mistakeId) =>
          sendHostPatch(
            { removeMistakeId: mistakeId, resolvedAnnotation: true },
            ar ? 'تم اعتماد إتقان الملاحظة ✅' : 'Marked note as mastered ✅'
          )
        }
      />

      {/* Active Reciter Picker & Per-Student Moderation Modal */}
      <LiveRosterModerationModal
        visible={rosterModalOpen}
        roster={roster}
        waitingQueue={waitingQueue}
        activeReciterId={activeReciterId}
        activeReciterName={activeReciterName}
        timerPaused={turnTimerPaused}
        mutedStudentIds={mutedStudentIds}
        removedStudentIds={removedStudentIds}
        onClose={() => setRosterModalOpen(false)}
        onStartReciter={(sid, sname) =>
          sendHostPatch(
            { circleQueue: { startReciter: { studentId: sid, studentName: sname } } },
            ar ? `بدأ دور التسميع للطالب ${sname} 🎙️` : `Now reciting: ${sname} 🎙️`
          )
        }
        onEndRecitation={() =>
          sendHostPatch(
            { circleQueue: { endRecitation: { markCompleted: true } } },
            ar ? 'تم إنهاء دور التسميع الحالي ✅' : 'Ended current recitation turn ✅'
          )
        }
        onToggleTurnPause={() =>
          sendHostPatch(
            { circleQueue: { togglePauseTimer: true } },
            turnTimerPaused ? (ar ? 'تم استئناف مؤقت الدور' : 'Resumed turn timer') : (ar ? 'تم إيقاف مؤقت الدور مؤقتاً' : 'Paused turn timer')
          )
        }
        onExtendTurn60s={() =>
          sendHostPatch(
            { circleQueue: { extendTimerSec: 60 } },
            ar ? 'تمت إضافة دقيقة لدور التسميع +1m ⏱' : 'Added +1 minute to turn timer ⏱'
          )
        }
        onToggleMuteStudent={handleToggleMuteStudent}
        onToggleRemoveStudent={handleToggleRemoveStudent}
      />

      {/* In-Room Pre-Class Pedagogy Brief Peek */}
      <PreClassBriefModal session={briefSessionStub} onClose={() => setBriefOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  topBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    backgroundColor: colors.emeraldDeep,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(212, 175, 107, 0.25)',
    gap: spacing.xs,
  },
  liveBadge: { alignItems: 'center', gap: 5, flex: 1 },
  liveTitle: { color: colors.textInverse, fontSize: 12, fontFamily: fonts.bold, flexShrink: 1 },
  starsChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(212, 175, 107, 0.2)',
  },
  starsText: { color: colors.goldBright, fontSize: 11, fontFamily: fonts.bold },
  clockChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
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
  reciterBar: {
    backgroundColor: colors.emerald,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  reciterBarText: { color: colors.white, fontSize: 12, fontFamily: fonts.bold, flex: 1 },
  reciterBarAction: { color: colors.goldBright, fontSize: 11, fontFamily: fonts.extraBold },
  observerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.mint,
  },
  observerChipText: { color: colors.emeraldNight, fontSize: 10, fontFamily: fonts.extraBold },
  headerBtns: { alignItems: 'center', gap: 5 },
  dockToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 36,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.35)',
  },
  dockToggleText: { color: colors.goldBright, fontSize: 11, fontFamily: fonts.bold },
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
    paddingHorizontal: 10,
    borderRadius: radius.pill,
  },
  pressed: { opacity: 0.8 },
  exitText: { color: colors.white, fontSize: 11, fontFamily: fonts.bold },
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
  quickDock: {
    backgroundColor: colors.emeraldNight,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(212, 175, 107, 0.2)',
    gap: 6,
  },
  dockGroupTabs: {
    paddingHorizontal: spacing.sm,
    gap: 6,
    alignItems: 'center',
  },
  dockGroupTab: {
    flex: 1,
    minHeight: 30,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  dockGroupTabActive: {
    backgroundColor: colors.goldBright,
    borderColor: colors.goldBright,
  },
  dockGroupTabText: {
    color: colors.mint,
    fontSize: 11,
    fontFamily: fonts.bold,
  },
  dockGroupTabTextActive: {
    color: colors.emeraldNight,
    fontFamily: fonts.extraBold,
  },
  feedbackToast: {
    color: colors.goldBright,
    fontSize: 11,
    fontFamily: fonts.bold,
    textAlign: 'center',
    marginBottom: 4,
  },
  dockRow: { paddingHorizontal: spacing.md, gap: 6, alignItems: 'center' },
  navStepBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mushafNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.goldBright,
  },
  mushafNavBtnText: { color: colors.emeraldNight, fontSize: 11, fontFamily: fonts.bold },
  juzNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(212, 175, 107, 0.18)',
    borderWidth: 1,
    borderColor: colors.gold,
  },
  juzNavBtnText: { color: colors.goldBright, fontSize: 11, fontFamily: fonts.bold },
  closeRitualBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
  },
  closeRitualText: { color: colors.white, fontSize: 11, fontFamily: fonts.bold },
  badgeBtn: {
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    justifyContent: 'center',
  },
  badgeBtnText: { color: colors.textInverse, fontSize: 11, fontFamily: fonts.semiBold },
  veilBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(15, 107, 79, 0.35)',
    borderWidth: 1,
    borderColor: colors.mint,
  },
  veilBtnActive: { backgroundColor: colors.goldBright, borderColor: colors.goldBright },
  veilBtnText: { color: colors.mint, fontSize: 11, fontFamily: fonts.bold },
  veilBtnTextActive: { color: colors.emeraldNight },
  gameBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(212, 175, 107, 0.16)',
    borderWidth: 1,
    borderColor: colors.gold,
  },
  gameBtnText: { color: colors.goldBright, fontSize: 11, fontFamily: fonts.bold },
  revealBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.emerald,
  },
  revealBtnText: { color: colors.white, fontSize: 11, fontFamily: fonts.bold },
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
  errorWrap: { flex: 1, justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.emeraldNight },
});
