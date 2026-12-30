import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Audio, ResizeMode, Video } from 'expo-av';
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Film,
  Heart,
  Link2,
  Mic,
  Pin,
  Play,
  Plus,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
  Video as VideoIcon,
  X,
} from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { API_BASE_URL, SITE_URL } from '../src/lib/config';
import {
  uploadTeacherProfilePhotoDirect,
  uploadTeacherPublicAudioDirect,
  uploadTeacherPublicVideoDirect,
} from '../src/lib/directUpload';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonDashboard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { VoiceDraft, VoiceFeedbackRecorder } from '../src/components/VoiceFeedbackRecorder';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../src/theme/tokens';

type PortfolioType = 'audio_recitation' | 'video_recitation' | 'lesson_clip' | 'credential_post';
type FilterTab = 'all' | 'approved' | 'pending' | 'rejected';

interface PortfolioTeacherMeta {
  _id: string;
  slug: string;
  fullName: string;
  gender: 'male' | 'female' | string;
  status?: string;
  isVerified?: boolean;
  portfolioStats?: {
    viewsCount?: number;
    totalPlays?: number;
    totalLikes?: number;
    referralTrialsCount?: number;
  };
}

interface PortfolioItem {
  _id: string;
  type: PortfolioType;
  title: string;
  description?: string;
  surah?: string;
  riwayah?: string;
  mediaKind?: 'none' | 'video' | 'audio' | 'image';
  mediaPlayUrl?: string;
  mediaUrl?: string;
  durationSeconds?: number;
  isPinned?: boolean;
  status: 'approved' | 'pending' | 'rejected';
  rejectionReason?: string;
  adminNote?: string;
  playsCount?: number;
  likesCount?: number;
  createdAt?: string;
}

interface PortfolioMineResponse {
  teacher?: PortfolioTeacherMeta;
  items?: PortfolioItem[];
  counts?: { approved: number; pending: number; rejected: number; total: number };
  maxItems?: number;
  maxPinned?: number;
}

function resolveAbsoluteMediaUrl(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) return `${API_BASE_URL}${clean}`;
  return `${API_BASE_URL}/${clean}`;
}

export default function TeacherPortfolioScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { palette, isDark } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [teacherMeta, setTeacherMeta] = useState<PortfolioTeacherMeta | null>(null);
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [counts, setCounts] = useState({ approved: 0, pending: 0, rejected: 0, total: 0 });
  const [maxItems, setMaxItems] = useState(50);

  // Filter & Slug editing
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  // Add Work Modal Composer
  const [composerOpen, setComposerOpen] = useState(false);
  const [workType, setWorkType] = useState<PortfolioType>('audio_recitation');
  const [title, setTitle] = useState('');
  const [surah, setSurah] = useState('');
  const [riwayah, setRiwayah] = useState('');
  const [description, setDescription] = useState('');
  const [isMotionGraphicOrScreen, setIsMotionGraphicOrScreen] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraft | null>(null);
  const [pickedFile, setPickedFile] = useState<{
    uri: string;
    name: string;
    mimeType?: string;
    size?: number;
    kind: 'audio' | 'video' | 'image';
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Native Inline Audio & Video Playback
  const [playingAudioId, setPlayingAudioId] = useState('');
  const [loadingAudioId, setLoadingAudioId] = useState('');
  const soundRef = useRef<Audio.Sound | null>(null);
  const [videoPreviewItem, setVideoPreviewItem] = useState<PortfolioItem | null>(null);
  const videoRef = useRef<Video | null>(null);

  const [actionBusyId, setActionBusyId] = useState('');

  const stopAudioPlayback = useCallback(async () => {
    if (soundRef.current) {
      await soundRef.current.stopAsync().catch(() => {});
      await soundRef.current.unloadAsync().catch(() => {});
      soundRef.current = null;
    }
    setPlayingAudioId('');
    setLoadingAudioId('');
  }, []);

  useEffect(() => {
    return () => {
      void stopAudioPlayback();
    };
  }, [stopAudioPlayback]);

  const loadPortfolio = useCallback(
    async (isPull = false) => {
      if (isPull) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const res = await api.get<PortfolioMineResponse>('/api/teacher-portfolio/mine', { auth: true });
        if (res.teacher) {
          setTeacherMeta(res.teacher);
          setSlugDraft(res.teacher.slug || '');
        }
        setItems(Array.isArray(res.items) ? res.items : []);
        if (res.counts) setCounts(res.counts);
        if (res.maxItems) setMaxItems(res.maxItems);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t.common.errorGeneric]
  );

  useEffect(() => {
    void loadPortfolio(false);
  }, [loadPortfolio]);

  const isFemale = String(teacherMeta?.gender || '').toLowerCase() === 'female';
  const publicUrl = teacherMeta?.slug
    ? `${SITE_URL}/${locale}/t/${encodeURIComponent(teacherMeta.slug)}`
    : teacherMeta?._id
      ? `${SITE_URL}/${locale}/teachers/${encodeURIComponent(teacherMeta._id)}`
      : '';

  const handleCopyLink = async () => {
    if (!publicUrl) return;
    await Clipboard.setStringAsync(publicUrl);
    setCopiedSlug(true);
    setTimeout(() => setCopiedSlug(false), 2400);
  };

  const handleShareProfile = async () => {
    if (!publicUrl) return;
    const msg = ar
      ? `السلام عليكم ورحمة الله وبركاته 🌿\nيسعدني استقبالكم في حلقات القرآن الكريم عبر أكاديمية وَحْيٌ وَنَمَاء.\nتعرّف على ملفي وتلاواتي واحجز حصتك التجريبية المجانية مباشرة:\n${publicUrl}`
      : `Assalamu Alaikum 🌿\nExplore my Quran recitations and book a free trial lesson directly on Wahy Wa Namaa Academy:\n${publicUrl}`;
    await Share.share({ message: msg, url: publicUrl }).catch(() => {});
  };

  const handleSaveSlug = async () => {
    const clean = slugDraft.trim().toLowerCase();
    if (clean.length < 3 || savingSlug) return;
    setSavingSlug(true);
    try {
      const res = await api.patch<{ slug?: string }>(
        '/api/teacher-portfolio/mine/slug',
        { slug: clean },
        { auth: true }
      );
      if (res.slug) {
        setTeacherMeta((prev) => (prev ? { ...prev, slug: res.slug! } : prev));
        setSlugDraft(res.slug);
      }
      setEditingSlug(false);
      Alert.alert(
        ar ? 'تم التحديث' : 'Updated',
        ar ? 'تم تحديث رابط ملفك المختصر بنجاح.' : 'Your custom portfolio link has been updated.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingSlug(false);
    }
  };

  const resetComposer = () => {
    setTitle('');
    setSurah('');
    setRiwayah('');
    setDescription('');
    setIsMotionGraphicOrScreen(false);
    setVoiceDraft(null);
    setPickedFile(null);
  };

  const handlePickVideo = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى السماح بصلاحية معرض الوسائط لاختيار فيديو.' : 'Please grant media library permission.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.[0]) {
      const asset = result.assets[0];
      setVoiceDraft(null);
      setPickedFile({
        uri: asset.uri,
        name: asset.fileName || `video-${Date.now()}.mp4`,
        mimeType: asset.mimeType || 'video/mp4',
        size: asset.fileSize || undefined,
        kind: 'video',
      });
    }
  };

  const handlePickAudioFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
      });
      if (!res.canceled && res.assets?.[0]) {
        const asset = res.assets[0];
        setVoiceDraft(null);
        setPickedFile({
          uri: asset.uri,
          name: asset.name || `recitation-${Date.now()}.mp3`,
          mimeType: asset.mimeType || 'audio/mpeg',
          size: asset.size || undefined,
          kind: 'audio',
        });
      }
    } catch {
      // cancelled
    }
  };

  const handlePickCredentialImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.[0]) {
      const asset = result.assets[0];
      setPickedFile({
        uri: asset.uri,
        name: asset.fileName || `credential-${Date.now()}.jpg`,
        mimeType: asset.mimeType || 'image/jpeg',
        size: asset.fileSize || undefined,
        kind: 'image',
      });
    }
  };

  const handleCreateWork = async () => {
    if (submitting) return;
    const cleanTitle = title.trim();
    if (cleanTitle.length < 3) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة عنوان واضح للعمل (3 أحرف على الأقل).' : 'Please enter a clear title (at least 3 characters).'
      );
      return;
    }

    if (isFemale && (workType === 'video_recitation' || workType === 'lesson_clip') && !isMotionGraphicOrScreen) {
      Alert.alert(
        ar ? 'تأكيد الخصوصية مطلوب' : 'Privacy Confirmation Required',
        ar
          ? 'حفاظًا على خصوصية المعلمات، يرجى تفعيل تأكيد أن الفيديو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي.'
          : 'To protect female tutor privacy, please confirm the video is motion graphics or screen-only without personal appearance.'
      );
      return;
    }

    const needsMedia = workType !== 'credential_post';
    if (needsMedia && !voiceDraft?.uri && !pickedFile?.uri) {
      Alert.alert(
        t.common.errorTitle,
        workType === 'audio_recitation'
          ? (ar ? 'سجّل تلاوتك بالميكروفون أو اختر ملفًا صوتيًا أولاً.' : 'Record a recitation or pick an audio file first.')
          : (ar ? 'اختر ملف الفيديو من هاتفك أولاً.' : 'Please pick a video file first.')
      );
      return;
    }

    setSubmitting(true);
    try {
      const ownerId = String(user?._id || user?.id || '');
      let mediaRef: { url: string; pathname: string; contentType: string; size: number } | undefined;
      let durationSeconds = 0;

      if (workType === 'audio_recitation' && voiceDraft?.uri) {
        const up = await uploadTeacherPublicAudioDirect({
          uri: voiceDraft.uri,
          ownerId,
          fileName: `recitation-${Date.now()}.m4a`,
          mimeType: 'audio/mp4',
        });
        mediaRef = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        durationSeconds = Math.max(1, Math.round(voiceDraft.durationSeconds || 0));
      } else if (pickedFile?.uri) {
        if (pickedFile.kind === 'video') {
          const up = await uploadTeacherPublicVideoDirect({
            uri: pickedFile.uri,
            ownerId,
            fileName: pickedFile.name,
            mimeType: pickedFile.mimeType,
            fileSize: pickedFile.size,
          });
          mediaRef = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        } else if (pickedFile.kind === 'audio') {
          const up = await uploadTeacherPublicAudioDirect({
            uri: pickedFile.uri,
            ownerId,
            fileName: pickedFile.name,
            mimeType: pickedFile.mimeType,
            fileSize: pickedFile.size,
          });
          mediaRef = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        } else {
          const up = await uploadTeacherProfilePhotoDirect({
            uri: pickedFile.uri,
            ownerId,
            fileName: pickedFile.name,
            mimeType: pickedFile.mimeType,
            fileSize: pickedFile.size,
          });
          mediaRef = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        }
      }

      await api.post(
        '/api/teacher-portfolio/mine',
        {
          type: workType,
          title: cleanTitle,
          description: description.trim(),
          surah: surah.trim(),
          riwayah: riwayah.trim(),
          durationSeconds,
          isMotionGraphicOrScreen,
          ...(mediaRef ? { mediaRef } : {}),
        },
        { auth: true, timeoutMs: 45000 }
      );

      resetComposer();
      setComposerOpen(false);
      await loadPortfolio(true);
      Alert.alert(
        ar ? 'تم الإرسال لمراجعة الإدارة' : 'Sent for Admin Review',
        ar
          ? 'تم رفع عملك بنجاح! سيظهر تلقائيًا في ملفك العام فور اعتماده من الإدارة.'
          : 'Uploaded successfully! It will appear on your public profile once approved by admin.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePlayAudio = async (item: PortfolioItem) => {
    const uri = resolveAbsoluteMediaUrl(item.mediaPlayUrl || item.mediaUrl);
    if (!uri) return;
    if (playingAudioId === item._id) {
      await stopAudioPlayback();
      return;
    }
    await stopAudioPlayback();
    setLoadingAudioId(item._id);
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: false,
        playsInSilentModeIOS: true,
        shouldDuckAndroid: true,
      });
      const { sound } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: true },
        (status) => {
          if (status.isLoaded && status.didJustFinish) {
            void stopAudioPlayback();
          }
        }
      );
      soundRef.current = sound;
      setPlayingAudioId(item._id);
    } catch {
      Alert.alert(t.common.errorTitle, ar ? 'تعذّر تشغيل التسجيل الصوتي الآن.' : 'Could not play audio right now.');
    } finally {
      setLoadingAudioId('');
    }
  };

  const handleTogglePin = async (item: PortfolioItem) => {
    if (actionBusyId) return;
    setActionBusyId(item._id);
    try {
      await api.patch(
        `/api/teacher-portfolio/mine/${encodeURIComponent(item._id)}`,
        { isPinned: !item.isPinned },
        { auth: true }
      );
      await loadPortfolio(true);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setActionBusyId('');
    }
  };

  const handleDeleteItem = (item: PortfolioItem) => {
    Alert.alert(
      ar ? 'حذف العمل من المعرض؟' : 'Delete Portfolio Work?',
      ar ? `سيتم حذف «${item.title}» نهائيًا من معرض أعمالك.` : `Permanently delete "${item.title}"?`,
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: ar ? 'حذف' : 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setActionBusyId(item._id);
              try {
                if (playingAudioId === item._id) await stopAudioPlayback();
                await api.delete(`/api/teacher-portfolio/mine/${encodeURIComponent(item._id)}`, { auth: true });
                await loadPortfolio(true);
              } catch (err) {
                Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
              } finally {
                setActionBusyId('');
              }
            })();
          },
        },
      ]
    );
  };

  const filteredItems = useMemo(() => {
    if (filterTab === 'all') return items;
    return items.filter((it) => it.status === filterTab);
  }, [filterTab, items]);

  const stats = teacherMeta?.portfolioStats || {
    viewsCount: 0,
    totalPlays: 0,
    totalLikes: 0,
    referralTrialsCount: 0,
  };

  const typeOptions: Array<{ key: PortfolioType; arLabel: string; enLabel: string; icon: typeof Mic }> = [
    { key: 'audio_recitation', arLabel: 'تلاوة صوتية', enLabel: 'Audio Recitation', icon: Mic },
    { key: 'video_recitation', arLabel: 'فيديو تلاوة', enLabel: 'Video Recitation', icon: VideoIcon },
    { key: 'lesson_clip', arLabel: 'مقطع شرح', enLabel: 'Lesson Clip', icon: Film },
    { key: 'credential_post', arLabel: 'إجازة / إنجاز', enLabel: 'Credential', icon: Award },
  ];

  const inputStyle = [
    styles.input,
    {
      textAlign: align as 'left' | 'right',
      backgroundColor: palette.surfaceAlt,
      borderColor: palette.border,
      color: palette.text,
    },
  ];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={ar ? 'معرض أعمالي ومشاركة ملفي' : 'My Portfolio & Share Link'}
        subtitle={
          ar
            ? 'ارفع تلاواتك وفيديوهاتك التعليمية وشارك رابطك الخاص لاستقبال طلاب جدد.'
            : 'Upload recitations & teaching clips and share your public link to attract new students.'
        }
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadPortfolio(true)} tintColor={palette.emerald} />
        }
      >
        {loading ? (
          <SkeletonDashboard />
        ) : error ? (
          <StateView
            mode="error"
            title={t.common.errorTitle}
            description={error}
            actionLabel={t.common.retry}
            onAction={() => void loadPortfolio(false)}
          />
        ) : (
          <>
            {/* 1. Shareable Public Link Card */}
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.emerald }]}>
              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                  <Link2 size={17} color={palette.emerald} />
                  <Text style={[styles.sectionTitle, { color: palette.text }]}>
                    {ar ? 'رابط ملفك العام المختصر' : 'Your Public Profile Link'}
                  </Text>
                </View>
                <Pressable onPress={() => setEditingSlug((v) => !v)} style={styles.smallLinkBtn}>
                  <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                    {editingSlug ? t.common.cancel : (ar ? 'تخصيص الرابط' : 'Edit Link')}
                  </Text>
                </Pressable>
              </View>

              <View
                style={[
                  styles.urlBox,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                ]}
              >
                <Text style={[styles.urlText, { color: palette.emerald }]} numberOfLines={1}>
                  {publicUrl || '—'}
                </Text>
              </View>

              {editingSlug ? (
                <View style={styles.slugEditor}>
                  <Text style={[styles.hint, { textAlign: align, color: palette.textSecondary }]}>
                    {ar ? 'اكتب اسمًا مختصرًا بالإنجليزية (حروف وأرقام وشرطة -)' : 'Choose a clean lowercase slug (letters, numbers, hyphen)'}
                  </Text>
                  <View style={[styles.slugRow, { flexDirection: rowDir }]}>
                    <TextInput
                      value={slugDraft}
                      onChangeText={(txt) => setSlugDraft(txt.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                      placeholder="sheikh-ahmed"
                      placeholderTextColor={palette.textTertiary}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, styles.flex, { textAlign: 'left', backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                    />
                    <Pressable
                      onPress={() => void handleSaveSlug()}
                      disabled={savingSlug}
                      style={styles.slugSaveBtn}
                    >
                      {savingSlug ? (
                        <ActivityIndicator size="small" color={colors.textInverse} />
                      ) : (
                        <Check size={18} color={colors.textInverse} />
                      )}
                    </Pressable>
                  </View>
                </View>
              ) : null}

              <View style={[styles.shareRow, { flexDirection: rowDir }]}>
                <Pressable
                  onPress={() => void handleShareProfile()}
                  style={[styles.sharePrimaryBtn, { flexDirection: rowDir }]}
                  accessibilityRole="button"
                >
                  <Share2 size={15} color={colors.textInverse} />
                  <Text style={styles.sharePrimaryText}>
                    {ar ? 'مشاركة ملفي (واتساب)' : 'Share Profile'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleCopyLink()}
                  style={[
                    styles.shareSecondaryBtn,
                    { flexDirection: rowDir, backgroundColor: palette.emeraldSoft, borderColor: palette.border },
                  ]}
                  accessibilityRole="button"
                >
                  {copiedSlug ? <Check size={15} color={palette.emerald} /> : <Copy size={15} color={palette.emerald} />}
                  <Text style={[styles.shareSecondaryText, { color: palette.emerald }]}>
                    {copiedSlug ? (ar ? 'تم النسخ ✓' : 'Copied ✓') : (ar ? 'نسخ الرابط' : 'Copy Link')}
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* 2. Impact Stats Strip */}
            <View style={[styles.statsRow, { flexDirection: rowDir }]}>
              {[
                { icon: Eye, val: stats.viewsCount || 0, label: ar ? 'مشاهدة' : 'Views', color: palette.emerald },
                { icon: Play, val: stats.totalPlays || 0, label: ar ? 'تشغيل' : 'Plays', color: colors.teal },
                { icon: Heart, val: stats.totalLikes || 0, label: ar ? 'إعجاب' : 'Likes', color: colors.goldDark },
                { icon: UserPlus, val: stats.referralTrialsCount || 0, label: ar ? 'حجز مباشر' : 'Referrals', color: palette.emerald },
              ].map((s) => {
                const Icon = s.icon;
                return (
                  <View
                    key={s.label}
                    style={[styles.statMiniCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Icon size={15} color={s.color} />
                    <Text style={[styles.statMiniVal, { color: palette.text }]}>{s.val}</Text>
                    <Text style={[styles.statMiniLbl, { color: palette.textSecondary }]}>{s.label}</Text>
                  </View>
                );
              })}
            </View>

            {/* 3. Add New Work Primary CTA */}
            <PrimaryButton
              label={
                ar
                  ? `إضافة تلاوة أو فيديو جديد (${counts.total}/${maxItems})`
                  : `Add New Recitation or Video (${counts.total}/${maxItems})`
              }
              variant="gold"
              onPress={() => {
                resetComposer();
                setComposerOpen(true);
              }}
              icon={<Plus size={18} color={colors.emeraldNight} />}
            />

            {/* 4. Filter Tabs */}
            <View style={[styles.filterRow, { flexDirection: rowDir }]}>
              {(
                [
                  { key: 'all', label: ar ? `الكل (${counts.total})` : `All (${counts.total})` },
                  { key: 'approved', label: ar ? `منشور (${counts.approved})` : `Live (${counts.approved})` },
                  { key: 'pending', label: ar ? `مراجعة (${counts.pending})` : `Pending (${counts.pending})` },
                  { key: 'rejected', label: ar ? `مرفوض (${counts.rejected})` : `Declined (${counts.rejected})` },
                ] as const
              ).map((tab) => {
                const active = filterTab === tab.key;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => setFilterTab(tab.key)}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? colors.emerald : palette.surface,
                        borderColor: active ? colors.emerald : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        { color: active ? colors.textInverse : palette.textSecondary },
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 5. Portfolio Items List */}
            {filteredItems.length === 0 ? (
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border, alignItems: 'center', paddingVertical: spacing.xl }]}>
                <Sparkles size={26} color={palette.gold} />
                <Text style={[styles.sectionTitle, { color: palette.text, textAlign: 'center' }]}>
                  {ar ? 'معرض أعمالك جاهز لأول تلاوة!' : 'Your portfolio is ready for its first work!'}
                </Text>
                <Text style={[styles.hint, { color: palette.textSecondary, textAlign: 'center' }]}>
                  {ar
                    ? 'سجّل تلاوة صوتية مباشرة أو ارفع مقطع شرح قصير ليظهر لآلاف الزوار وأولياء الأمور فور اعتماد الإدارة.'
                    : 'Record a recitation or upload a short lesson clip — once approved by admin it appears on your public page.'}
                </Text>
              </View>
            ) : (
              filteredItems.map((item) => {
                const isVideo = item.mediaKind === 'video' || item.type === 'video_recitation' || item.type === 'lesson_clip';
                const isAudio = item.mediaKind === 'audio' || item.type === 'audio_recitation';
                const mediaUri = resolveAbsoluteMediaUrl(item.mediaPlayUrl || item.mediaUrl);
                const isThisPlaying = playingAudioId === item._id;
                const isThisLoading = loadingAudioId === item._id;

                const badgeBg =
                  item.status === 'approved'
                    ? palette.emeraldSoft
                    : item.status === 'rejected'
                      ? (isDark ? '#3B181B' : colors.dangerSoft)
                      : (isDark ? '#332710' : colors.warningSoft);
                const badgeFg =
                  item.status === 'approved'
                    ? palette.emerald
                    : item.status === 'rejected'
                      ? colors.danger
                      : (isDark ? palette.gold : colors.warning);
                const badgeLabel =
                  item.status === 'approved'
                    ? (ar ? 'معتمد ومنشور' : 'Live')
                    : item.status === 'rejected'
                      ? (ar ? 'مرفوض' : 'Declined')
                      : (ar ? 'بانتظار مراجعة الإدارة' : 'Pending Admin Review');

                return (
                  <View
                    key={item._id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.surface,
                        borderColor: item.isPinned ? palette.gold : palette.border,
                      },
                    ]}
                  >
                    <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                      <View style={[styles.statusBadge, { backgroundColor: badgeBg, flexDirection: rowDir }]}>
                        {item.status === 'approved' ? (
                          <CheckCircle2 size={13} color={badgeFg} />
                        ) : item.status === 'rejected' ? (
                          <AlertTriangle size={13} color={badgeFg} />
                        ) : (
                          <Clock size={13} color={badgeFg} />
                        )}
                        <Text style={[styles.statusBadgeText, { color: badgeFg }]}>{badgeLabel}</Text>
                      </View>
                      {item.isPinned ? (
                        <View style={[styles.pinBadge, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                          <Pin size={11} color={isDark ? palette.gold : colors.goldDark} />
                          <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: isDark ? palette.gold : colors.goldDark }}>
                            {ar ? 'مثبّت' : 'Pinned'}
                          </Text>
                        </View>
                      ) : null}
                    </View>

                    <Text style={[styles.itemTitle, { textAlign: align, color: palette.text }]}>{item.title}</Text>
                    {item.surah || item.riwayah ? (
                      <Text style={[styles.hint, { textAlign: align, color: palette.emerald }]}>
                        {[item.surah, item.riwayah].filter(Boolean).join(' • ')}
                      </Text>
                    ) : null}
                    {item.description ? (
                      <Text style={[styles.hint, { textAlign: align, color: palette.textSecondary }]} numberOfLines={3}>
                        {item.description}
                      </Text>
                    ) : null}

                    {item.status === 'rejected' && (item.rejectionReason || item.adminNote) ? (
                      <View style={[styles.rejectBox, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}>
                        <Text style={[styles.rejectText, { textAlign: align }]}>
                          {ar
                            ? `سبب المراجعة: ${item.rejectionReason || item.adminNote}`
                            : `Review note: ${item.rejectionReason || item.adminNote}`}
                        </Text>
                      </View>
                    ) : null}

                    <View style={[styles.itemFooter, { flexDirection: rowDir, borderTopColor: palette.border }]}>
                      <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                        {mediaUri && isVideo ? (
                          <Pressable
                            onPress={() => {
                              void stopAudioPlayback();
                              setVideoPreviewItem(item);
                            }}
                            style={[styles.playPill, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}
                          >
                            <Play size={13} color={palette.emerald} />
                            <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                              {ar ? 'تشغيل الفيديو' : 'Play Video'}
                            </Text>
                          </Pressable>
                        ) : null}

                        {mediaUri && isAudio ? (
                          <Pressable
                            onPress={() => void handleTogglePlayAudio(item)}
                            style={[styles.playPill, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}
                          >
                            {isThisLoading ? (
                              <ActivityIndicator size="small" color={palette.emerald} />
                            ) : isThisPlaying ? (
                              <Square size={12} color={colors.danger} />
                            ) : (
                              <Play size={13} color={palette.emerald} />
                            )}
                            <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: isThisPlaying ? colors.danger : palette.emerald }}>
                              {isThisPlaying ? (ar ? 'إيقاف' : 'Stop') : (ar ? 'تشغيل الصوت' : 'Play Audio')}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>

                      <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                        {item.status === 'approved' ? (
                          <Pressable
                            onPress={() => void handleTogglePin(item)}
                            disabled={actionBusyId === item._id}
                            style={[styles.iconActionBtn, { backgroundColor: palette.surfaceAlt }]}
                            accessibilityLabel={ar ? 'تثبيت' : 'Pin'}
                          >
                            <Pin size={15} color={item.isPinned ? colors.gold : palette.textSecondary} />
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => handleDeleteItem(item)}
                          disabled={actionBusyId === item._id}
                          style={[styles.iconActionBtn, { backgroundColor: palette.surfaceAlt }]}
                          accessibilityLabel={ar ? 'حذف' : 'Delete'}
                        >
                          <Trash2 size={15} color={colors.danger} />
                        </Pressable>
                      </View>
                    </View>
                  </View>
                );
              })
            )}
          </>
        )}
      </ScrollView>

      {/* Add Portfolio Work Composer Modal */}
      <Modal
        visible={composerOpen}
        animationType="slide"
        onRequestClose={() => !submitting && setComposerOpen(false)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={[styles.modalHeader, { flexDirection: rowDir, borderBottomColor: palette.border, backgroundColor: palette.surface }]}>
              <Text style={[styles.sectionTitle, { color: palette.text }]}>
                {ar ? 'إضافة عمل جديد لمعرضك' : 'Add New Portfolio Work'}
              </Text>
              <Pressable
                onPress={() => !submitting && setComposerOpen(false)}
                style={styles.closeBtn}
                accessibilityRole="button"
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
              <View style={[styles.govBanner, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}>
                <ShieldCheck size={17} color={palette.emerald} />
                <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                  {ar
                    ? 'كل فيديو أو تسجيل صوتي يمر على مراجعة الإدارة أولاً قبل ظهوره للطلاب. يُمنع إدراج أرقام هواتف أو روابط خارجية.'
                    : 'Every video or audio item is reviewed by academy management before publishing. No external contact info allowed.'}
                </Text>
              </View>

              {/* Work Type Selector */}
              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'نوع العمل' : 'Work Type'}
              </Text>
              <View style={[styles.typeGrid, { flexDirection: rowDir }]}>
                {typeOptions.map((opt) => {
                  const Icon = opt.icon;
                  const active = workType === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => {
                        setWorkType(opt.key);
                        setPickedFile(null);
                        setVoiceDraft(null);
                      }}
                      style={[
                        styles.typeChip,
                        {
                          flexDirection: rowDir,
                          backgroundColor: active ? palette.emeraldSoft : palette.surface,
                          borderColor: active ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Icon size={15} color={active ? colors.emerald : palette.textSecondary} />
                      <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: active ? colors.emerald : palette.textSecondary }}>
                        {ar ? opt.arLabel : opt.enLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Media Upload / Live Mic Recorder */}
              {workType === 'audio_recitation' ? (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                    {ar ? 'سجّل تلاوتك مباشرة بالميكروفون' : 'Record Recitation Live'}
                  </Text>
                  <VoiceFeedbackRecorder
                    draft={voiceDraft}
                    onChange={(next) => {
                      setVoiceDraft(next);
                      if (next) setPickedFile(null);
                    }}
                  />
                  <Text style={[styles.hint, { textAlign: 'center', color: palette.textTertiary }]}>
                    {ar ? '— أو —' : '— or —'}
                  </Text>
                  <PrimaryButton
                    label={
                      pickedFile?.kind === 'audio'
                        ? (ar ? `✓ ${pickedFile.name}` : `✓ ${pickedFile.name}`)
                        : (ar ? 'اختيار ملف صوتي من الهاتف (MP3 / M4A)' : 'Pick Audio File from Phone')
                    }
                    variant="secondary"
                    onPress={() => void handlePickAudioFile()}
                    icon={<Upload size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                  />
                </View>
              ) : workType === 'video_recitation' || workType === 'lesson_clip' ? (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <PrimaryButton
                    label={
                      pickedFile?.kind === 'video'
                        ? `✓ ${pickedFile.name}`
                        : (ar ? 'اختيار فيديو من معرض الهاتف (حتى 60 MB)' : 'Pick Video from Gallery (up to 60 MB)')
                    }
                    variant="secondary"
                    onPress={() => void handlePickVideo()}
                    icon={<Film size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                  />
                  {isFemale ? (
                    <View style={[styles.privacySwitchRow, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                      <Switch
                        value={isMotionGraphicOrScreen}
                        onValueChange={setIsMotionGraphicOrScreen}
                        trackColor={{ false: palette.border, true: colors.emerald }}
                      />
                      <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                        {ar
                          ? 'أؤكد أن الفيديو موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي (حفاظًا على خصوصية المعلمات).'
                          : 'I confirm this video is motion graphics / digital Mushaf screen only with no personal appearance.'}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <PrimaryButton
                    label={
                      pickedFile?.kind === 'image'
                        ? `✓ ${pickedFile.name}`
                        : (ar ? 'إرفاق صورة شهادة أو إجازة (اختياري)' : 'Attach Certificate Image (Optional)')
                    }
                    variant="secondary"
                    onPress={() => void handlePickCredentialImage()}
                    icon={<Award size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                  />
                </View>
              )}

              {/* Metadata Fields */}
              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'عنوان العمل *' : 'Title *'}
              </Text>
              <TextInput
                style={inputStyle}
                value={title}
                onChangeText={setTitle}
                placeholder={ar ? 'مثال: تلاوة خاشعة من سورة مريم برواية حفص' : 'e.g. Recitation from Surah Maryam'}
                placeholderTextColor={palette.textTertiary}
                editable={!submitting}
              />

              <View style={[styles.twoCol, { flexDirection: rowDir }]}>
                <View style={styles.flex}>
                  <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                    {ar ? 'السورة (اختياري)' : 'Surah (Optional)'}
                  </Text>
                  <TextInput
                    style={inputStyle}
                    value={surah}
                    onChangeText={setSurah}
                    placeholder={ar ? 'سورة مريم' : 'Surah Maryam'}
                    placeholderTextColor={palette.textTertiary}
                    editable={!submitting}
                  />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                    {ar ? 'الرواية (اختياري)' : 'Riwayah (Optional)'}
                  </Text>
                  <TextInput
                    style={inputStyle}
                    value={riwayah}
                    onChangeText={setRiwayah}
                    placeholder={ar ? 'حفص عن عاصم' : 'Hafs an Asim'}
                    placeholderTextColor={palette.textTertiary}
                    editable={!submitting}
                  />
                </View>
              </View>

              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'وصف مختصر (اختياري)' : 'Description (Optional)'}
              </Text>
              <TextInput
                style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={description}
                onChangeText={setDescription}
                placeholder={ar ? 'نبذة عن التلاوة أو النقطة التعليمية المشروحة...' : 'Short note about this recitation or lesson...'}
                placeholderTextColor={palette.textTertiary}
                multiline
                editable={!submitting}
              />

              <PrimaryButton
                label={
                  submitting
                    ? (ar ? 'جاري الرفع والإرسال للإدارة...' : 'Uploading & submitting...')
                    : (ar ? 'رفع وإرسال لمراجعة الإدارة' : 'Upload & Submit for Admin Review')
                }
                loading={submitting}
                onPress={() => void handleCreateWork()}
                icon={<Upload size={16} color={colors.textInverse} />}
              />
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Native In-App Video Preview Modal */}
      <Modal
        visible={Boolean(videoPreviewItem)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          void videoRef.current?.stopAsync().catch(() => {});
          setVideoPreviewItem(null);
        }}
      >
        <View style={styles.videoBackdrop}>
          <View style={[styles.videoSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.sectionTitle, styles.flex, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                {videoPreviewItem?.title || ''}
              </Text>
              <Pressable
                onPress={() => {
                  void videoRef.current?.stopAsync().catch(() => {});
                  setVideoPreviewItem(null);
                }}
                style={styles.closeBtn}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            {videoPreviewItem ? (
              <Video
                ref={videoRef}
                source={{ uri: resolveAbsoluteMediaUrl(videoPreviewItem.mediaPlayUrl || videoPreviewItem.mediaUrl) }}
                style={styles.videoPlayer}
                useNativeControls
                resizeMode={ResizeMode.CONTAIN}
                shouldPlay
              />
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl + 16 },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  rowInline: { alignItems: 'center', gap: 6 },
  sectionTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  smallLinkBtn: { paddingVertical: 4, paddingHorizontal: 6 },
  urlBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  urlText: { fontSize: 12, fontFamily: fonts.bold, textAlign: 'left' },
  slugEditor: { gap: 6 },
  slugRow: { alignItems: 'center', gap: spacing.sm },
  slugSaveBtn: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareRow: { gap: spacing.sm, marginTop: 2 },
  sharePrimaryBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
  },
  sharePrimaryText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textInverse },
  shareSecondaryBtn: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
  },
  shareSecondaryText: { fontSize: 12, fontFamily: fonts.bold },
  statsRow: { gap: spacing.xs },
  statMiniCard: {
    flex: 1,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 3,
  },
  statMiniVal: { fontSize: 16, fontFamily: fonts.extraBold },
  statMiniLbl: { fontSize: 10, fontFamily: fonts.bold },
  filterRow: { flexWrap: 'wrap', gap: 6 },
  filterChip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  filterChipText: { fontSize: 12, fontFamily: fonts.bold },
  statusBadge: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  statusBadgeText: { fontSize: 11, fontFamily: fonts.bold },
  pinBadge: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  itemTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  hint: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
  rejectBox: { borderRadius: radius.md, padding: spacing.sm },
  rejectText: { fontSize: 12, fontFamily: fonts.bold, color: colors.danger, lineHeight: 19 },
  itemFooter: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
    marginTop: 4,
    borderTopWidth: 1,
  },
  playPill: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  iconActionBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalHeader: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
  },
  closeBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  govBanner: {
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  label: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
  typeGrid: { flexWrap: 'wrap', gap: spacing.xs },
  typeChip: {
    width: '48%',
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  privacySwitchRow: {
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  twoCol: { gap: spacing.sm },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 88,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
  videoBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  videoSheet: {
    width: '100%',
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  videoPlayer: {
    width: '100%',
    height: 240,
    borderRadius: radius.md,
    backgroundColor: '#000',
  },
});
