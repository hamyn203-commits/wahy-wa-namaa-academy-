import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Audio } from 'expo-av';
import {
  CheckCircle2,
  Edit3,
  Film,
  Mic,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Type,
  X,
} from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/I18nProvider';
import { api } from '../lib/api';
import { uploadTeacherPublicAudioDirect } from '../lib/directUpload';
import { formatSeconds } from '../lib/formatters';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';

interface VoiceTeleprompterModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmitted: () => void;
  teacherName: string;
  isFemale: boolean;
  ownerId: string;
}

type ScriptPresetId = 'professionals' | 'kids' | 'ijazah' | 'tajweed' | 'custom';
type ScrollSpeed = 0 | 1 | 2 | 3;

function buildPresetScript(id: ScriptPresetId, teacherName: string, isFemale: boolean, ar: boolean): string {
  const cleanName = teacherName.trim() || (isFemale ? 'المعلّمة' : 'المعلّم');
  const roleAr = isFemale ? 'المعلّمة' : 'المعلّم';
  const roleEn = isFemale ? 'Teacher' : 'Tutor';

  if (!ar) {
    switch (id) {
      case 'professionals':
        return `Assalamu Alaikum! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nI know you may be a busy doctor, engineer, university student, or dedicated parent who doesn't have hours to read thick Tajweed manuals—yet you want to recite Allah's Book accurately and calmly.\n\nIn our 30 or 45-minute sessions, I translate every rule into clear, practical steps we apply directly while reciting. Book your free evaluation lesson and experience how smooth and uplifting learning the Quran can be.`;
      case 'kids':
        return `Assalamu Alaikum dear parents! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nTeaching children the Quran starts with love, patience, and gentle encouragement. In every lesson, we combine proper pronunciation, joyful revision, and clear weekly progress so your child looks forward to their Quran class every week.\n\nReserve a complimentary evaluation session today so we can build a personalized plan for your child.`;
      case 'ijazah':
        return `Assalamu Alaikum! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nIf you aspire to master precise recitation and earn an authenticated Ijazah with a connected chain of transmission, I guide you step by step through Makharij, Sifaat, and structured Khatmah review.\n\nBook your complimentary placement session to begin your Sanad journey.`;
      case 'tajweed':
        return `Assalamu Alaikum! I am ${roleEn} ${cleanName} at Wahy Wa Namaa Academy.\n\nWe start with Surah Al-Fatiha and practical daily Tajweed rules so your recitation becomes confident and serene from the very first week.\n\nBook your free assessment lesson today.`;
      default:
        return '';
    }
  }

  switch (id) {
    case 'professionals':
      return `السلام عليكم ورحمة الله وبركاته أهل الخير والعطاء.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nأعلم أنك طبيب أو مهندس أو أمٌ مشغولة أو طالب جامعة لا تملك وقتاً لدراسة مجلدات متخصصة في علم التجويد، لكنك تريد أن تقرأ كتاب ربك قراءة صحيحة ترضي الله عز وجل.\n\nولهذا صمّمت أسلوبي على تبسيط التجويد بلغة عصرية واضحة تمنحك الخلاصة العملية بلا إثقال ولا عناء.\nداخل أكاديمية وَحْيٌ وَنَمَاء أُترجم لك القاعدة إلى خطوات قصيرة ملموسة نطبقها مباشرة خلال ثلاثين أو خمس وأربعين دقيقة، فتشعر أن التجويد قريب وسهل وممتع مهما كان انشغالك.\n\nتجويد عملي راقٍ يحترم وقتك ينتظرك في أكاديمية وَحْيٌ وَنَمَاء — احجز حصتك التجريبية المجانية الآن.`;
    case 'kids':
      return `السلام عليكم ورحمة الله وبركاته أولياء الأمور الكرام.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nتحفيظ الأطفال للقرآن يبدأ بالمحبة والرفق واللطف، حتى يُقبل طفلك على الحصة بحماس وشوق لا بإجبار.\nفي حصصنا نجمع بين تصحيح النطق بالقاعدة النورانية، والحفظ المتقن والمراجعة الذكية، مع متابعة واضحة لولي الأمر بعد كل حصة.\n\nاحجز حصة تقييم مجانية لطفلك الآن لنبدأ معاً خطة حفظ هادئة ومحبّبة تناسب عمره ووقته.`;
    case 'ijazah':
      return `السلام عليكم ورحمة الله وبركاته طلاب كتاب الله الكرام.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nإن كنت تطمح لإتقان التلاوة وضبط المخارج والصفات والارتقاء نحو نيل الإجازة بالسند المتصل، فنحن نضع لك برنامج عرض ومراجعة متدرّجاً يجمع بين دقّة الأداء ومرونة المواعيد.\n\nابدأ الآن بطلب جلسة اختبار وتحديد مستوى مجانية في أكاديمية وَحْيٌ وَنَمَاء.`;
    case 'tajweed':
      return `السلام عليكم ورحمة الله وبركاته.\nأنا ${roleAr} ${cleanName} في أكاديمية وَحْيٌ وَنَمَاء.\n\nنبدأ معك من تصحيح سورة الفاتحة وقصار السور ثم التدرّج العملي في أحكام النون الساكنة والمدود والمخارج، بتطبيق مباشر داخل الحصة حتى تلمس الفرق في قراءتك من أول أسبوع.\n\nيسعدني استقبالك في حصة تقييم مجانية الآن.`;
    default:
      return '';
  }
}

export function VoiceTeleprompterModal({
  visible,
  onClose,
  onSubmitted,
  teacherName,
  isFemale,
  ownerId,
}: VoiceTeleprompterModalProps) {
  const { palette } = useTheme();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [preset, setPreset] = useState<ScriptPresetId>('professionals');
  const [scriptText, setScriptText] = useState('');
  const [title, setTitle] = useState('');
  const [editingScript, setEditingScript] = useState(false);
  const [fontSize, setFontSize] = useState<17 | 20 | 24>(20);
  const [scrollSpeed, setScrollSpeed] = useState<ScrollSpeed>(1);

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [recordedUri, setRecordedUri] = useState('');
  const [recordedDuration, setRecordedDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const recRef = useRef<Audio.Recording | null>(null);
  const soundRef = useRef<Audio.Sound | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoScrollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scrollViewRef = useRef<ScrollView | null>(null);
  const scrollOffsetRef = useRef(0);
  const secondsRef = useRef(0);
  const startingRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    const defaultScript = buildPresetScript('professionals', teacherName, isFemale, ar);
    setPreset('professionals');
    setScriptText(defaultScript);
    setTitle(
      ar
        ? `تعريف ${isFemale ? 'المعلّمة' : 'المعلّم'} ${teacherName.trim() || ''} — للموشن جرافيك`.trim()
        : `Intro Voiceover — ${teacherName.trim() || 'Tutor'}`
    );
    setEditingScript(false);
    setRecordedUri('');
    setRecordedDuration(0);
    setSeconds(0);
    scrollOffsetRef.current = 0;
  }, [ar, isFemale, teacherName, visible]);

  const stopAutoScroll = () => {
    if (autoScrollRef.current) {
      clearInterval(autoScrollRef.current);
      autoScrollRef.current = null;
    }
  };

  const stopPlayback = async () => {
    if (soundRef.current) {
      await soundRef.current.stopAsync().catch(() => {});
      await soundRef.current.unloadAsync().catch(() => {});
      soundRef.current = null;
    }
    setPlaying(false);
  };

  const cleanupRecording = async () => {
    stopAutoScroll();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recRef.current) {
      await recRef.current.stopAndUnloadAsync().catch(() => {});
      recRef.current = null;
    }
    setRecording(false);
  };

  useEffect(() => {
    if (!visible) {
      void stopPlayback();
      void cleanupRecording();
    }
    return () => {
      void stopPlayback();
      void cleanupRecording();
    };
  }, [visible]);

  useEffect(() => {
    stopAutoScroll();
    if (!recording || scrollSpeed === 0 || editingScript) return undefined;
    const stepPx = scrollSpeed === 1 ? 1.2 : scrollSpeed === 2 ? 2.2 : 3.5;
    autoScrollRef.current = setInterval(() => {
      scrollOffsetRef.current += stepPx;
      scrollViewRef.current?.scrollTo({ y: scrollOffsetRef.current, animated: false });
    }, 60);
    return stopAutoScroll;
  }, [editingScript, recording, scrollSpeed]);

  const presetChips = useMemo(
    () => [
      { id: 'professionals' as const, label: ar ? 'المشغولين والمهنيين ⭐' : 'Busy Professionals ⭐' },
      { id: 'kids' as const, label: ar ? 'الأطفال والأسرة' : 'Kids & Family' },
      { id: 'ijazah' as const, label: ar ? 'الإجازة والسند' : 'Ijazah & Sanad' },
      { id: 'tajweed' as const, label: ar ? 'الفاتحة والتجويد' : 'Fatiha & Tajweed' },
      { id: 'custom' as const, label: ar ? 'نص حر' : 'Custom' },
    ],
    [ar]
  );

  const handleSelectPreset = (id: ScriptPresetId) => {
    if (recording) return;
    setPreset(id);
    if (id === 'custom') {
      setEditingScript(true);
    } else {
      setScriptText(buildPresetScript(id, teacherName, isFemale, ar));
      setEditingScript(false);
      scrollOffsetRef.current = 0;
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    }
  };

  const handleStartRecording = async () => {
    if (recording || startingRef.current) return;
    startingRef.current = true;
    try {
      await stopPlayback();
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          t.common.errorTitle,
          ar ? 'يرجى السماح بصلاحية الميكروفون لبدء التسجيل الصوتي.' : 'Please grant microphone permission.'
        );
        return;
      }
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
      });
      const { recording: created } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      recRef.current = created;
      secondsRef.current = 0;
      setSeconds(0);
      setRecordedUri('');
      setRecordedDuration(0);
      setEditingScript(false);
      scrollOffsetRef.current = 0;
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      setRecording(true);

      timerRef.current = setInterval(() => {
        secondsRef.current += 1;
        setSeconds(secondsRef.current);
        if (secondsRef.current >= 180) {
          void handleStopRecording();
        }
      }, 1000);
    } catch {
      Alert.alert(t.common.errorTitle, t.common.errorGeneric);
    } finally {
      startingRef.current = false;
    }
  };

  const handleStopRecording = async () => {
    stopAutoScroll();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const activeRec = recRef.current;
    recRef.current = null;
    setRecording(false);
    if (!activeRec) return;
    try {
      await activeRec.stopAndUnloadAsync();
      const uri = activeRec.getURI();
      if (uri) {
        setRecordedUri(uri);
        setRecordedDuration(Math.max(1, secondsRef.current));
      }
    } catch {
      // ignore unload error
    }
  };

  const handleTogglePreview = async () => {
    if (!recordedUri) return;
    if (playing) {
      await stopPlayback();
      return;
    }
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
      });
      const { sound } = await Audio.Sound.createAsync(
        { uri: recordedUri },
        { shouldPlay: true },
        (status) => {
          if (status.isLoaded && status.didJustFinish) void stopPlayback();
        }
      );
      soundRef.current = sound;
      setPlaying(true);
    } catch {
      Alert.alert(t.common.errorTitle, ar ? 'تعذّر تشغيل التسجيل للمعاينة.' : 'Could not play preview.');
    }
  };

  const handleSubmitToAdmin = async () => {
    if (!recordedUri || submitting) return;
    const cleanTitle = title.trim() || (ar ? 'تسجيل تعريفي للموشن جرافيك' : 'Motion-Graphic Voiceover');
    if (!ownerId) {
      Alert.alert(t.common.errorTitle, ar ? 'يرجى تسجيل الدخول مجدداً.' : 'Please sign in again.');
      return;
    }

    setSubmitting(true);
    try {
      await stopPlayback();
      const uploaded = await uploadTeacherPublicAudioDirect({
        uri: recordedUri,
        ownerId,
        fileName: `teleprompter-intro-${Date.now()}.m4a`,
        mimeType: 'audio/mp4',
      });

      await api.post(
        '/api/teacher-portfolio/mine',
        {
          type: 'audio_recitation',
          title: cleanTitle.slice(0, 140),
          collectionName: ar ? 'فيديوهات التعريف والموشن' : 'Motion Intro Studio',
          description: scriptText.trim().slice(0, 4000),
          durationSeconds: Math.max(1, Math.round(recordedDuration)),
          isMotionGraphicOrScreen: true,
          mediaRef: {
            url: uploaded.url,
            pathname: uploaded.pathname,
            contentType: uploaded.contentType,
            size: uploaded.size,
          },
        },
        { auth: true }
      );

      Alert.alert(
        ar ? 'تم الإرسال بنجاح ✓' : 'Submitted Successfully ✓',
        ar
          ? 'وصل تسجيلك الصوتي والسكريبت مباشرةً لإدارة الأكاديمية لتحويله إلى فيديو موشن جرافيك ونشره في ملفك!'
          : 'Your voice recording and script were sent directly to Admin for motion-graphic video production!'
      );
      onSubmitted();
      onClose();
    } catch (err) {
      Alert.alert(
        t.common.errorTitle,
        err instanceof Error ? err.message : (ar ? 'تعذّر رفع التسجيل الآن.' : 'Could not upload recording.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
        {/* Header */}
        <View style={[styles.header, { flexDirection: rowDir, borderBottomColor: palette.border }]}>
          <View style={[styles.rowInline, { flexDirection: rowDir, flex: 1 }]}>
            <Film size={19} color={colors.goldDark} />
            <Text style={[styles.headerTitle, { color: palette.text, textAlign: align }]} numberOfLines={1}>
              {ar ? 'استوديو التسجيل والـ Teleprompter' : 'Voice Studio & Teleprompter'}
            </Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn} accessibilityRole="button">
            <X size={20} color={palette.textSecondary} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          {/* 1. Script Presets */}
          <View style={styles.section}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.label, { color: palette.text }]}>
                {ar ? '١) اختر سكريبت جاهز (مكتوب باسمك تلقائياً)' : '1) Choose a Ready Script'}
              </Text>
              <Pressable
                onPress={() => setEditingScript((v) => !v)}
                disabled={recording}
                style={[styles.miniPill, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}
              >
                <Edit3 size={12} color={palette.emerald} />
                <Text style={[styles.miniPillText, { color: palette.emerald }]}>
                  {editingScript ? (ar ? 'وضع القراءة' : 'Read Mode') : (ar ? 'تعديل النص' : 'Edit Text')}
                </Text>
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetRow}>
              {presetChips.map((chip) => {
                const active = preset === chip.id;
                return (
                  <Pressable
                    key={chip.id}
                    onPress={() => handleSelectPreset(chip.id)}
                    style={[
                      styles.presetChip,
                      {
                        backgroundColor: active ? colors.emerald : palette.surface,
                        borderColor: active ? colors.emerald : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.presetText, { color: active ? colors.textInverse : palette.text }]}>
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {/* 2. Sovereign Teleprompter Reading Window */}
          <View style={styles.prompterBox}>
            <View style={[styles.prompterToolbar, { flexDirection: rowDir }]}>
              <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                <Type size={13} color={colors.goldBright} />
                {([17, 20, 24] as const).map((sz) => (
                  <Pressable
                    key={sz}
                    onPress={() => setFontSize(sz)}
                    style={[styles.toolChip, fontSize === sz && styles.toolChipActive]}
                  >
                    <Text style={[styles.toolChipText, fontSize === sz && styles.toolChipTextActive]}>
                      {sz === 17 ? 'A-' : sz === 20 ? 'A' : 'A+'}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                <Text style={styles.speedLbl}>{ar ? 'تمرير:' : 'Scroll:'}</Text>
                {([0, 1, 2, 3] as const).map((spd) => (
                  <Pressable
                    key={spd}
                    onPress={() => setScrollSpeed(spd)}
                    style={[styles.toolChip, scrollSpeed === spd && styles.toolChipActive]}
                  >
                    <Text style={[styles.toolChipText, scrollSpeed === spd && styles.toolChipTextActive]}>
                      {spd === 0 ? (ar ? 'يدوي' : 'Off') : `${spd}x`}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {editingScript ? (
              <TextInput
                value={scriptText}
                onChangeText={setScriptText}
                multiline
                placeholder={ar ? 'اكتب النص الذي ستقرؤه أثناء التسجيل...' : 'Write your script here...'}
                placeholderTextColor="rgba(250,247,240,0.5)"
                style={[styles.prompterInput, { fontSize, textAlign: align }]}
              />
            ) : (
              <ScrollView
                ref={scrollViewRef}
                style={styles.prompterScroll}
                nestedScrollEnabled
                onScroll={(e) => {
                  scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
                }}
                scrollEventThrottle={100}
              >
                <Text
                  style={[
                    styles.prompterText,
                    { fontSize, lineHeight: Math.round(fontSize * 1.75), textAlign: align },
                  ]}
                >
                  {scriptText || (ar ? 'اضغط "تعديل النص" لكتابة نصك الخاص.' : 'Tap "Edit Text" to write your script.')}
                </Text>
                <View style={{ height: 120 }} />
              </ScrollView>
            )}
          </View>

          {/* 3. Studio Recording Controls */}
          <View style={[styles.recorderCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                <View style={[styles.recDot, recording && styles.recDotLive]} />
                <Text style={[styles.timerText, { color: palette.text }]}>
                  {recording
                    ? `${ar ? 'جارٍ التسجيل' : 'Recording'} · ${formatSeconds(seconds)}`
                    : recordedUri
                      ? `${ar ? 'تسجيل جاهز للمراجعة' : 'Recording ready'} · ${formatSeconds(recordedDuration)}`
                      : (ar ? 'جاهز للتسجيل (حتى 3 دقائق)' : 'Ready to record (up to 3 min)')}
                </Text>
              </View>
            </View>

            {!recordedUri ? (
              <Pressable
                onPress={() => void (recording ? handleStopRecording() : handleStartRecording())}
                style={[
                  styles.mainRecBtn,
                  { flexDirection: rowDir, backgroundColor: recording ? colors.danger : colors.emerald },
                ]}
                accessibilityRole="button"
              >
                {recording ? (
                  <Square size={18} color={colors.white} fill={colors.white} />
                ) : (
                  <Mic size={20} color={colors.white} />
                )}
                <Text style={styles.mainRecBtnText}>
                  {recording
                    ? (ar ? 'إيقاف وحفظ التسجيل' : 'Stop & Save Recording')
                    : (ar ? 'ابدأ التسجيل واقرأ من الشاشة' : 'Start Recording & Read')}
                </Text>
              </Pressable>
            ) : (
              <View style={styles.reviewBox}>
                <View style={[styles.reviewBtnRow, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() => void handleTogglePreview()}
                    style={[styles.secondaryBtn, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}
                  >
                    {playing ? (
                      <Square size={15} color={palette.emerald} fill={palette.emerald} />
                    ) : (
                      <Play size={15} color={palette.emerald} fill={palette.emerald} />
                    )}
                    <Text style={[styles.secondaryBtnText, { color: palette.emerald }]}>
                      {playing ? (ar ? 'إيقاف الاستماع' : 'Stop') : (ar ? 'استمع لتسجيلك' : 'Listen Back')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      void stopPlayback();
                      setRecordedUri('');
                      setRecordedDuration(0);
                      setSeconds(0);
                    }}
                    style={[styles.secondaryBtn, { flexDirection: rowDir, backgroundColor: palette.surfaceAlt }]}
                  >
                    <RotateCcw size={15} color={palette.textSecondary} />
                    <Text style={[styles.secondaryBtnText, { color: palette.textSecondary }]}>
                      {ar ? 'إعادة التسجيل' : 'Re-record'}
                    </Text>
                  </Pressable>
                </View>

                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  placeholder={ar ? 'عنوان الفيديو المقترح...' : 'Suggested video title...'}
                  placeholderTextColor={palette.textTertiary}
                  style={[
                    styles.titleInput,
                    {
                      textAlign: align,
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                      color: palette.text,
                    },
                  ]}
                />

                <Pressable
                  onPress={() => void handleSubmitToAdmin()}
                  disabled={submitting}
                  style={[styles.submitBtn, { flexDirection: rowDir, opacity: submitting ? 0.65 : 1 }]}
                  accessibilityRole="button"
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color={colors.emeraldNight} />
                  ) : (
                    <Send size={16} color={colors.emeraldNight} />
                  )}
                  <Text style={styles.submitBtnText}>
                    {submitting
                      ? (ar ? 'جارٍ رفع التسجيل للإدارة...' : 'Uploading to Admin...')
                      : (ar ? 'إرسال للإدارة لتحويله لموشن جرافيك' : 'Send to Admin for Motion Video')}
                  </Text>
                </Pressable>

                <View style={[styles.hintRow, { flexDirection: rowDir }]}>
                  <CheckCircle2 size={13} color={palette.emerald} />
                  <Text style={[styles.hintText, { color: palette.textSecondary, textAlign: align }]}>
                    {ar
                      ? 'سيصل صوتك + النص المكتوب للإدارة لتحويله لفيديو موشن جرافيك احترافي ونشره تلقائياً في ملفك.'
                      : 'Your audio + exact script go straight to Admin for motion-graphic production.'}
                  </Text>
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    gap: spacing.sm,
  },
  rowInline: { alignItems: 'center', gap: 6 },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headerTitle: { fontSize: 16, fontFamily: fonts.extraBold },
  closeBtn: { padding: 6 },
  body: { padding: spacing.lg, gap: spacing.md, paddingBottom: 32 },
  section: { gap: 8 },
  label: { fontSize: 13, fontFamily: fonts.extraBold },
  miniPill: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  miniPillText: { fontSize: 11, fontFamily: fonts.bold },
  presetRow: { gap: 8, paddingVertical: 2 },
  presetChip: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  presetText: { fontSize: 12, fontFamily: fonts.bold },
  prompterBox: {
    backgroundColor: colors.emeraldNight,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.gold,
    overflow: 'hidden',
    ...shadows.elevated,
  },
  prompterToolbar: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(200,160,75,0.28)',
    gap: 6,
  },
  speedLbl: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldBright },
  toolChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(200,160,75,0.4)',
  },
  toolChipActive: { backgroundColor: colors.goldBright, borderColor: colors.goldBright },
  toolChipText: { fontSize: 11, fontFamily: fonts.bold, color: colors.textInverse },
  toolChipTextActive: { color: colors.emeraldNight },
  prompterScroll: { height: 245, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  prompterText: { fontFamily: fonts.semiBold, color: colors.textInverse },
  prompterInput: {
    height: 245,
    padding: spacing.lg,
    fontFamily: fonts.semiBold,
    color: colors.textInverse,
    textAlignVertical: 'top',
  },
  recorderCard: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.textTertiary },
  recDotLive: { backgroundColor: colors.danger },
  timerText: { fontSize: 13, fontFamily: fonts.bold },
  mainRecBtn: {
    minHeight: 50,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing.lg,
  },
  mainRecBtnText: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.white },
  reviewBox: { gap: spacing.sm },
  reviewBtnRow: { gap: spacing.sm },
  secondaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  secondaryBtnText: { fontSize: 12, fontFamily: fonts.bold },
  titleInput: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    fontSize: 13,
    fontFamily: fonts.medium,
  },
  submitBtn: {
    minHeight: 48,
    borderRadius: radius.lg,
    backgroundColor: colors.goldBright,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
  },
  submitBtnText: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emeraldNight },
  hintRow: { alignItems: 'flex-start', gap: 6 },
  hintText: { flex: 1, fontSize: 11, fontFamily: fonts.medium, lineHeight: 17 },
});
