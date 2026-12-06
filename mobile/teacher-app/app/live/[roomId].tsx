import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { WebView } from 'react-native-webview';
import { useKeepAwake } from 'expo-keep-awake';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import {
  Award,
  Bell,
  BookOpen,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Compass,
  Eye,
  Gamepad2,
  PhoneOff,
  Radio,
  SkipForward,
  Sparkles,
  Trophy,
  Video,
  X,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { SITE_URL } from '../../src/lib/config';
import { getJuzByPage, getSurahByPage, SurahMeta } from '../../src/lib/surahs';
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

interface RemoteClassroomState {
  mushaf?: {
    page?: number;
    surahNumber?: number;
    hifzVeilMode?: 'none' | 'heads' | 'alternating' | 'full';
  };
  tajweedLab?: {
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
    queue?: QueueStudentItem[];
  };
  controls?: {
    micPolicy?: 'open' | 'reciter_only' | 'locked';
    cameraPolicy?: 'open' | 'reciter_only' | 'locked';
    cameraAllowed?: boolean;
  };
}

const QUICK_MOBILE_CHALLENGES = [
  {
    mode: 'missing_word',
    label: '🎯 الكلمة المفقودة',
    surahName: 'سورة الملك',
    ayahNumber: 2,
    prompt: 'لِيَبْلُوَكُمْ أَيُّكُمْ أَحْسَنُ _____',
    options: ['عَمَلًا', 'قَوْلًا', 'صَبْرًا', 'ذِكْرًا'],
    correctAnswer: 'عَمَلًا',
    explanation: 'الآية الثانية من سورة الملك: أيكم أحسن عملاً.',
  },
  {
    mode: 'tajweed_hunter',
    label: '🎙️ صائد التجويد',
    surahName: 'سورة الفاتحة',
    ayahNumber: 7,
    prompt: 'ما نوع المد في كلمة: «الضَّالِّينَ»؟',
    options: ['مد لازم كلمي مثقّل (6 حركات)', 'مد واجب متصل', 'مد عارض للسكون', 'مد طبيعي'],
    correctAnswer: 'مد لازم كلمي مثقّل (6 حركات)',
    explanation: 'حرف مد تلاه حرف مشدد في كلمة واحدة فيُمد 6 حركات لزوماً.',
  },
  {
    mode: 'intruder_word',
    label: '🕵️ الكلمة الدخيلة',
    surahName: 'سورة العاديات',
    ayahNumber: 11,
    prompt: 'أين اللفظ الدخيل في: «إِنَّ رَبَّهُم بِهِمْ يَوْمَئِذٍ لَّبَصِيرٌ»؟',
    options: ['لَّبَصِيرٌ (الصواب: لَّخَبِيرٌ)', 'رَبَّهُم', 'بِهِمْ', 'يَوْمَئِذٍ'],
    correctAnswer: 'لَّبَصِيرٌ (الصواب: لَّخَبِيرٌ)',
    explanation: 'خاتمة سورة العاديات: «إِنَّ رَبَّهُم بِهِمْ يَوْمَئِذٍ لَّخَبِيرٌ».',
  },
];

/**
 * In-App Teacher Live Classroom Screen V3.0
 * - Full 114-Surah, 30-Juz & 604-Page instant synced navigator
 * - 3-mode Camera & Mic policy controls + Turn Queue rotation
 * - Instant Opening/Closing Duaa launch & guaranteed 1-tap exit
 */
export default function TeacherLiveClassroomScreen() {
  useKeepAwake();
  const router = useRouter();
  const { roomId } = useLocalSearchParams<{ roomId: string }>();
  const { locale, isRTL, t } = useI18n();

  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [dockExpanded, setDockExpanded] = useState(true);
  const [roomState, setRoomState] = useState<RemoteClassroomState>({});
  const [statusFeedback, setStatusFeedback] = useState<string>('');
  const [endingSession, setEndingSession] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [navigatorTab, setNavigatorTab] = useState<'surahs' | 'juz'>('surahs');

  const prevAlertsCountRef = useRef(0);
  const webViewRef = useRef<WebView | null>(null);
  const pushedWebTokenRef = useRef<string | null>(null);

  const rawRoom = String(roomId || '').trim();
  const cleanRoom = encodeURIComponent(rawRoom);

  const allowedOrigins = useMemo(() => {
    const list = ['https://wahywanamaa.com', 'https://*.wahywanamaa.com', 'about:blank'];
    try {
      const parsed = new URL(SITE_URL);
      if (parsed.origin && !list.includes(parsed.origin)) {
        list.push(parsed.origin);
      }
    } catch {
      // ignore
    }
    return list;
  }, []);

  const pushTokenToWebView = useCallback((nextToken: string | null) => {
    if (!nextToken || nextToken === pushedWebTokenRef.current || !webViewRef.current) return;
    pushedWebTokenRef.current = nextToken;
    const escaped = JSON.stringify(nextToken);
    webViewRef.current.injectJavaScript(
      `try { window.sessionStorage.setItem('wwn_mobile_token', ${escaped}); window.dispatchEvent(new CustomEvent('wwn:mobile-token', { detail: { token: ${escaped} } })); } catch (e) {} true;`
    );
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await Promise.allSettled([
          Audio.requestPermissionsAsync(),
          ImagePicker.requestCameraPermissionsAsync(),
          ...(Platform.OS === 'android'
            ? [
                PermissionsAndroid.requestMultiple([
                  PermissionsAndroid.PERMISSIONS.CAMERA,
                  PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
                ]),
              ]
            : []),
        ]);
      } catch {
        // Non-blocking
      }
      const accessToken = await api.hydrateToken();
      if (active) {
        pushedWebTokenRef.current = accessToken;
        setToken(accessToken);
        setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const syncStateFromServer = useCallback(async () => {
    if (!rawRoom) return;
    try {
      const res = await api.get<{ classroomState?: RemoteClassroomState }>(
        `/api/live/sessions/${encodeURIComponent(rawRoom)}/state`,
        { auth: true }
      );
      pushTokenToWebView(api.getAccessToken());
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
  }, [pushTokenToWebView, rawRoom]);

  useEffect(() => {
    if (!ready || !rawRoom) return undefined;
    void syncStateFromServer();
    const timer = setInterval(() => {
      void syncStateFromServer();
    }, 3000);
    return () => clearInterval(timer);
  }, [ready, rawRoom, syncStateFromServer]);

  const sendHostPatch = useCallback(
    async (patch: Record<string, unknown>, feedbackAr: string) => {
      if (!rawRoom) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      try {
        const res = await api.patch<{ classroomState?: RemoteClassroomState }>(
          `/api/live/sessions/${encodeURIComponent(rawRoom)}/state`,
          patch,
          { auth: true }
        );
        if (res?.classroomState) {
          setRoomState(res.classroomState);
        }
        setStatusFeedback(feedbackAr);
        setTimeout(() => setStatusFeedback(''), 2400);
      } catch {
        setStatusFeedback('تعذر إرسال الأمر للغرفة حالياً');
        setTimeout(() => setStatusFeedback(''), 2400);
      }
    },
    [rawRoom]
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
        },
        `تم فتح سورة ${resolvedSurah.nameAr} • الجزء ${resolvedJuz} • ص ${clamped} 📖`
      );
    },
    [sendHostPatch]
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
    router.replace('/(tabs)/sessions');
  }, [rawRoom, endingSession, router]);

  const confirmLeaveOrEnd = useCallback(() => {
    Alert.alert(
      locale === 'ar' ? 'إنهاء الحصة المباشرة؟' : 'End Live Session?',
      locale === 'ar'
        ? 'اختر «إنهاء الحصة للجميع» لإغلاق الغرفة عند الطلاب وإرسال طلب التقييم لهم فوراً، أو «مغادرة مؤقتة» للخروج دون إغلاق الغرفة.'
        : 'Choose "End Session for All" to close the room for learners and prompt rating, or "Leave Temporarily".',
      [
        {
          text: locale === 'ar' ? 'إنهاء الحصة للجميع' : 'End Session for All',
          style: 'destructive',
          onPress: () => void endSessionForEveryone(),
        },
        {
          text: locale === 'ar' ? 'مغادرة مؤقتة' : 'Leave Temporarily',
          onPress: () => router.back(),
        },
        {
          text: locale === 'ar' ? 'البقاء' : 'Stay',
          style: 'cancel',
        },
      ]
    );
  }, [locale, endSessionForEveryone, router]);

  const classroomUrl = `${SITE_URL}/${locale}/live/${cleanRoom}?embed=mobile`;
  const injectedAuthJs = token
    ? `try { window.sessionStorage.setItem('wwn_mobile_token', ${JSON.stringify(token)}); } catch (e) {} true;`
    : 'true;';

  const activePage = roomState.mushaf?.page || 1;
  const activeSurah = getSurahByPage(activePage);
  const activeJuz = getJuzByPage(activePage);
  const totalStars = roomState.engagement?.totalStars ?? 0;
  const currentVeil = roomState.mushaf?.hifzVeilMode || 'none';
  const currentRitual = roomState.tajweedLab?.ritualType || 'none';
  const listenerAlerts = roomState.engagement?.activeListenerAlerts || [];
  const waitingQueue = roomState.circleQueue?.queue || [];
  const activeGameStatus = roomState.activeGame?.status || 'idle';
  const curMicPolicy = roomState.controls?.micPolicy || 'open';
  const curCamPolicy =
    roomState.controls?.cameraPolicy || (roomState.controls?.cameraAllowed ? 'open' : 'locked');

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={[styles.topBar, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <View style={[styles.liveBadge, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Radio size={14} color={colors.goldBright} />
          <Text style={styles.liveTitle} numberOfLines={1}>
            {locale === 'ar' ? 'قاعة المعلم الذكية' : 'Smart Teacher Room'}
          </Text>
          <View style={styles.starsChip}>
            <Trophy size={11} color={colors.goldBright} />
            <Text style={styles.starsText}>{totalStars}</Text>
          </View>
        </View>

        <View style={[styles.headerBtns, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          <Pressable
            onPress={() => setDockExpanded((v) => !v)}
            style={({ pressed }) => [styles.dockToggleBtn, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Sparkles size={13} color={colors.goldBright} />
            <Text style={styles.dockToggleText}>{locale === 'ar' ? 'أدواتي' : 'Tools'}</Text>
            {dockExpanded ? (
              <ChevronUp size={13} color={colors.goldBright} />
            ) : (
              <ChevronDown size={13} color={colors.goldBright} />
            )}
          </Pressable>

          <Pressable
            disabled={endingSession}
            onPress={() => void endSessionForEveryone()}
            style={({ pressed }) => [styles.endRoomBtn, (pressed || endingSession) && styles.pressed]}
            accessibilityRole="button"
          >
            <CheckCircle size={13} color={colors.emeraldNight} />
            <Text style={styles.endRoomText}>
              {endingSession
                ? locale === 'ar' ? 'إنهاء…' : 'Ending…'
                : locale === 'ar' ? 'إنهاء الحصة' : 'End'}
            </Text>
          </Pressable>

          <Pressable
            onPress={confirmLeaveOrEnd}
            style={({ pressed }) => [styles.exitBtn, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <PhoneOff size={13} color={colors.white} />
            <Text style={styles.exitText}>{locale === 'ar' ? 'خروج' : 'Leave'}</Text>
          </Pressable>
        </View>
      </View>

      {/* تنبيه فوري للمستمع اليقظ في الحلقات الجماعية */}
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
                    `تم منح نجمة المستمع اليقظ لـ ${al.studentName} 🌟`
                  )
                }
                style={styles.listenerChip}
              >
                <Award size={12} color={colors.emerald} />
                <Text style={styles.listenerChipText}>
                  {al.studentName} (ص {al.page}) +⭐
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      {/* شريط التحكم السريع للمعلم: التنقل بين السور والأجزاء والصفحات + الأدوار + الكاميرا + الأدعية */}
      {dockExpanded ? (
        <View style={styles.quickDock}>
          {statusFeedback ? <Text style={styles.feedbackToast}>{statusFeedback}</Text> : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dockRow}>
            {/* ١. شريط التنقل الفوري بين السور الـ 114 والأجزاء الـ 30 والصفحات */}
            <Pressable
              onPress={() => jumpTeacherMushafToPage(activePage - 1)}
              disabled={activePage <= 1}
              style={[styles.navStepBtn, activePage <= 1 && { opacity: 0.35 }]}
              accessibilityLabel="الصفحة السابقة"
            >
              {isRTL ? <ChevronRight size={15} color={colors.goldBright} /> : <ChevronLeft size={15} color={colors.goldBright} />}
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
                سورة {activeSurah.nameAr} • ص {activePage} ▾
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
              <Text style={styles.juzNavBtnText}>الجزء {activeJuz} ▾</Text>
            </Pressable>

            <Pressable
              onPress={() => jumpTeacherMushafToPage(activePage + 1)}
              disabled={activePage >= 604}
              style={[styles.navStepBtn, activePage >= 604 && { opacity: 0.35 }]}
              accessibilityLabel="الصفحة التالية"
            >
              {isRTL ? <ChevronLeft size={15} color={colors.goldBright} /> : <ChevronRight size={15} color={colors.goldBright} />}
            </Pressable>

            {/* ٢. زر إغلاق فوري إذا كان دعاء الافتتاح أو الختام مفتوحاً */}
            {currentRitual !== 'none' ? (
              <Pressable
                onPress={() => void sendHostPatch({ tajweedLab: { ritualType: 'none' } }, 'تم إغلاق نافذة الدعاء والعودة للمصحف ✅')}
                style={styles.closeRitualBtn}
              >
                <X size={13} color={colors.white} />
                <Text style={styles.closeRitualText}>إغلاق نافذة الدعاء</Text>
              </Pressable>
            ) : null}

            {/* ٣. الانتقال للطالب التالي في طابور التسميع بضغطة واحدة */}
            {waitingQueue.length > 0 ? (
              <Pressable
                onPress={() =>
                  void sendHostPatch(
                    { circleQueue: { nextInQueue: true } },
                    `بدأ دور التسميع للطالب ${waitingQueue[0].studentName} 🎙️`
                  )
                }
                style={styles.revealBtn}
              >
                <SkipForward size={13} color={colors.white} />
                <Text style={styles.revealBtnText}>
                  التالي في الدور ({waitingQueue.length})
                </Text>
              </Pressable>
            ) : null}

            {/* ٤. سياسة الميكروفون + سياسة الكاميرا */}
            <Pressable
              onPress={() => {
                const nextMic = curMicPolicy === 'open' ? 'reciter_only' : curMicPolicy === 'reciter_only' ? 'locked' : 'open';
                const msg =
                  nextMic === 'reciter_only'
                    ? 'المايك مفتوح لصاحب الدور فقط 🎙️'
                    : nextMic === 'locked'
                      ? 'تم قفل ميكروفونات جميع الطلاب 🔇'
                      : 'الميكروفونات متاحة الآن';
                void sendHostPatch({ controls: { micPolicy: nextMic } }, msg);
              }}
              style={[styles.veilBtn, curMicPolicy !== 'open' && styles.veilBtnActive]}
            >
              <Text style={[styles.veilBtnText, curMicPolicy !== 'open' && styles.veilBtnTextActive]}>
                {curMicPolicy === 'open'
                  ? '🎙️ المايك: متاح'
                  : curMicPolicy === 'reciter_only'
                    ? '🎙️ المايك: للدور'
                    : '🔇 المايك: مقفل'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const nextCam = curCamPolicy === 'open' ? 'reciter_only' : curCamPolicy === 'reciter_only' ? 'locked' : 'open';
                const msg =
                  nextCam === 'open'
                    ? 'الكاميرا متاحة للطالب الآن 📷'
                    : nextCam === 'reciter_only'
                      ? 'الكاميرا متاحة لصاحب الدور فقط 🎯'
                      : 'تم قفل كاميرات الطلاب 🔒';
                void sendHostPatch({ controls: { cameraPolicy: nextCam } }, msg);
              }}
              style={[styles.veilBtn, curCamPolicy === 'open' && styles.veilBtnActive]}
            >
              <Video size={13} color={curCamPolicy === 'open' ? colors.emeraldNight : colors.mint} />
              <Text style={[styles.veilBtnText, curCamPolicy === 'open' && styles.veilBtnTextActive]}>
                {curCamPolicy === 'open'
                  ? '📷 الكاميرا: متاحة'
                  : curCamPolicy === 'reciter_only'
                    ? '🎯 الكاميرا: للدور'
                    : '🔒 الكاميرا: مقفلة'}
              </Text>
            </Pressable>

            {/* ٥. ستار الحفظ الغيبي + ألواح الطلاب */}
            <Pressable
              onPress={() =>
                void sendHostPatch(
                  { mushaf: { hifzVeilMode: currentVeil === 'none' ? 'heads' : currentVeil === 'heads' ? 'full' : 'none' } },
                  currentVeil === 'none'
                    ? 'تم تفعيل ستار رؤوس الآيات للطالب'
                    : currentVeil === 'heads'
                      ? 'تم تفعيل الاختبار الغيبي الكامل للطالب'
                      : 'تم إظهار المصحف كاملاً'
                )
              }
              style={[styles.veilBtn, currentVeil !== 'none' && styles.veilBtnActive]}
            >
              <Eye size={13} color={currentVeil !== 'none' ? colors.emeraldNight : colors.mint} />
              <Text style={[styles.veilBtnText, currentVeil !== 'none' && styles.veilBtnTextActive]}>
                {currentVeil === 'none'
                  ? 'ستار: كامل'
                  : currentVeil === 'heads'
                    ? 'ستار: رؤوس الآيات'
                    : 'ستار: غيبي'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() =>
                void sendHostPatch(
                  {
                    whiteboard: {
                      mode: 'miniboards',
                      permission: roomState.whiteboard?.permission === 'all_miniboards' ? 'teacher_only' : 'all_miniboards',
                      teleport: true,
                    },
                  },
                  roomState.whiteboard?.permission === 'all_miniboards'
                    ? 'عادت السبورة لشرح المعلم فقط'
                    : 'تم فتح ألواح الكتابة المستقلة لجميع طلاب الحلقة 🧩'
                )
              }
              style={[styles.veilBtn, roomState.whiteboard?.permission === 'all_miniboards' && styles.veilBtnActive]}
            >
              <Text
                style={[
                  styles.veilBtnText,
                  roomState.whiteboard?.permission === 'all_miniboards' && styles.veilBtnTextActive,
                ]}
              >
                {roomState.whiteboard?.permission === 'all_miniboards' ? '🧩 إغلاق الألواح' : '🎨 فتح ألواح الطلاب'}
              </Text>
            </Pressable>

            {/* ٦. أوسمة تشجيع سريعة + دعاء بداية/ختام الحصة */}
            <Pressable
              onPress={() =>
                void sendHostPatch(
                  { reaction: { badgeKey: 'mashallah', label: 'ما شاء الله تبارك الله!', emoji: '🌟', starsDelta: 2 } },
                  'أُرسل وسام: ما شاء الله 🌟'
                )
              }
              style={styles.badgeBtn}
            >
              <Text style={styles.badgeBtnText}>🌟 ما شاء الله</Text>
            </Pressable>

            <Pressable
              onPress={() =>
                void sendHostPatch(
                  { reaction: { badgeKey: 'tajweed', label: 'تجويد متقن ومخارج صافية', emoji: '🎙️', starsDelta: 2 } },
                  'أُرسل وسام: تجويد متقن 🎙️'
                )
              }
              style={styles.badgeBtn}
            >
              <Text style={styles.badgeBtnText}>🎙️ تجويد متقن</Text>
            </Pressable>

            <Pressable
              onPress={() =>
                void sendHostPatch(
                  { tajweedLab: { ritualType: currentRitual === 'opening' ? 'none' : 'opening' } },
                  currentRitual === 'opening' ? 'تم إغلاق دعاء الافتتاح' : 'تم فتح دعاء بداية الحصة 🤲'
                )
              }
              style={[styles.badgeBtn, currentRitual === 'opening' && styles.veilBtnActive]}
            >
              <Text style={[styles.badgeBtnText, currentRitual === 'opening' && styles.veilBtnTextActive]}>
                {currentRitual === 'opening' ? '✕ إغلاق الافتتاح' : '🤲 دعاء الافتتاح'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() =>
                void sendHostPatch(
                  { tajweedLab: { ritualType: currentRitual === 'closing' ? 'none' : 'closing' } },
                  currentRitual === 'closing' ? 'تم إغلاق دعاء الختام' : 'تم فتح حصاد ودعاء الختام 📜'
                )
              }
              style={[styles.badgeBtn, currentRitual === 'closing' && styles.veilBtnActive]}
            >
              <Text style={[styles.badgeBtnText, currentRitual === 'closing' && styles.veilBtnTextActive]}>
                {currentRitual === 'closing' ? '✕ إغلاق الختام' : '📜 دعاء الختام'}
              </Text>
            </Pressable>

            {activeGameStatus === 'active' ? (
              <Pressable
                onPress={() => void sendHostPatch({ activeGame: { status: 'revealed' } }, 'تم كشف الإجابة الصحيحة للطلاب ✅')}
                style={styles.revealBtn}
              >
                <Text style={styles.revealBtnText}>
                  ✅ كشف الإجابة ({roomState.activeGame?.submissions?.length || 0})
                </Text>
              </Pressable>
            ) : (
              QUICK_MOBILE_CHALLENGES.map((ch) => (
                <Pressable
                  key={ch.mode}
                  onPress={() =>
                    void sendHostPatch(
                      {
                        activeGame: {
                          roundId: `mob_${ch.mode}_${Date.now()}`,
                          status: 'active',
                          ...ch,
                          durationSec: 25,
                        },
                      },
                      `انطلق تحدي: ${ch.label}`
                    )
                  }
                  style={styles.gameBtn}
                >
                  <Gamepad2 size={13} color={colors.goldBright} />
                  <Text style={styles.gameBtnText}>{ch.label}</Text>
                </Pressable>
              ))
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
              title={locale === 'ar' ? 'تعذر تحميل القاعة المباشرة' : 'Unable to load classroom'}
              description={locale === 'ar' ? 'تأكد من اتصال الإنترنت وحاول إعادة الدخول.' : 'Check your internet connection and retry.'}
              actionLabel={t.common.retry}
              onAction={() => setLoadFailed(false)}
            />
          </View>
        ) : (
          <WebView
            ref={webViewRef}
            source={{
              uri: classroomUrl,
              headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            }}
            injectedJavaScriptBeforeContentLoaded={injectedAuthJs}
            javaScriptEnabled
            domStorageEnabled
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
            allowsFullscreenVideo
            originWhitelist={allowedOrigins}
            onError={() => setLoadFailed(true)}
            startInLoadingState
            renderLoading={() => (
              <View style={styles.overlayLoad}>
                <ActivityIndicator size="large" color={colors.gold} />
                <Text style={styles.loadingText}>
                  {locale === 'ar' ? 'جاري تجهيز قاعة الحلقة التفاعلية...' : 'Preparing interactive classroom...'}
                </Text>
              </View>
            )}
          />
        )}
      </View>

      {/* محدّد السور (114) والأجزاء (30) والصفحات (604) للمعلم داخل القاعة */}
      <SurahPickerModal
        visible={navigatorOpen}
        isRTL={isRTL}
        initialTab={navigatorTab}
        currentPage={activePage}
        onClose={() => setNavigatorOpen(false)}
        onSelect={(s) => jumpTeacherMushafToPage(s.startPage, s)}
        onSelectPage={(page, s) => jumpTeacherMushafToPage(page, s)}
      />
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
  liveBadge: { alignItems: 'center', gap: 6, flex: 1 },
  liveTitle: { color: colors.textInverse, fontSize: 13, fontFamily: fonts.bold, flexShrink: 1 },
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
  headerBtns: { alignItems: 'center', gap: 5 },
  dockToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 5,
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
    backgroundColor: colors.goldBright,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  endRoomText: { color: colors.emeraldNight, fontSize: 11, fontFamily: fonts.bold },
  exitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.danger,
    paddingHorizontal: 10,
    paddingVertical: 5,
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
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  listenerChipText: { color: colors.emeraldDeep, fontSize: 11, fontFamily: fonts.bold },
  quickDock: {
    backgroundColor: colors.emeraldNight,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(212, 175, 107, 0.2)',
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
    width: 32,
    height: 32,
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
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.goldBright,
  },
  mushafNavBtnText: { color: colors.emeraldNight, fontSize: 11, fontFamily: fonts.bold },
  juzNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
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
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
  },
  closeRitualText: { color: colors.white, fontSize: 11, fontFamily: fonts.bold },
  badgeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  badgeBtnText: { color: colors.textInverse, fontSize: 11, fontFamily: fonts.semiBold },
  veilBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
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
    paddingHorizontal: 10,
    paddingVertical: 6,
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
    paddingHorizontal: 11,
    paddingVertical: 6,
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
  errorWrap: { flex: 1, justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.ivory },
});
