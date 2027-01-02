import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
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
  Edit3,
  Eye,
  FileText,
  Film,
  FolderOpen,
  Heart,
  Image as ImageIcon,
  Link2,
  Maximize2,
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
  uploadTeacherPortfolioImageDirect,
  uploadTeacherPublicAudioDirect,
  uploadTeacherPublicVideoDirect,
} from '../src/lib/directUpload';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonDashboard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { VoiceDraft, VoiceFeedbackRecorder } from '../src/components/VoiceFeedbackRecorder';
import { VoiceTeleprompterModal } from '../src/components/VoiceTeleprompterModal';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../src/theme/tokens';

type PortfolioType =
  | 'audio_recitation'
  | 'video_recitation'
  | 'lesson_clip'
  | 'article_post'
  | 'photo_post'
  | 'credential_post';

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

interface GalleryImageItem {
  url: string;
  mime?: string;
  caption?: string;
}

interface PortfolioItem {
  _id: string;
  type: PortfolioType;
  title: string;
  description?: string;
  collectionName?: string;
  surah?: string;
  riwayah?: string;
  mediaKind?: 'none' | 'video' | 'audio' | 'image';
  mediaPlayUrl?: string;
  mediaUrl?: string;
  galleryImages?: GalleryImageItem[];
  durationSeconds?: number;
  isPinned?: boolean;
  status: 'approved' | 'pending' | 'rejected';
  rejectionReason?: string;
  moderationNote?: string;
  adminNote?: string;
  playsCount?: number;
  likesCount?: number;
  createdAt?: string;
}

interface PortfolioMineResponse {
  teacher?: PortfolioTeacherMeta;
  items?: PortfolioItem[];
  collections?: string[];
  counts?: { approved: number; pending: number; rejected: number; total: number };
  maxItems?: number;
  maxPinned?: number;
}

interface PickedGalleryImage {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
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
  const [collections, setCollections] = useState<string[]>([]);
  const [counts, setCounts] = useState({ approved: 0, pending: 0, rejected: 0, total: 0 });
  const [maxItems, setMaxItems] = useState(150);

  // Filter & Slug editing
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [selectedCollection, setSelectedCollection] = useState('');
  const [editingSlug, setEditingSlug] = useState(false);
  const [slugDraft, setSlugDraft] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  // Add Work Modal Composer
  const [composerOpen, setComposerOpen] = useState(false);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);
  const [workType, setWorkType] = useState<PortfolioType>('audio_recitation');
  const [title, setTitle] = useState('');
  const [collectionName, setCollectionName] = useState('');
  const [surah, setSurah] = useState('');
  const [riwayah, setRiwayah] = useState('');
  const [description, setDescription] = useState('');
  const [isMotionGraphicOrScreen, setIsMotionGraphicOrScreen] = useState(false);
  const [isEducationalVisualOnly, setIsEducationalVisualOnly] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState<VoiceDraft | null>(null);
  const [pickedFile, setPickedFile] = useState<{
    uri: string;
    name: string;
    mimeType?: string;
    size?: number;
    kind: 'audio' | 'video' | 'image';
  } | null>(null);
  const [pickedGallery, setPickedGallery] = useState<PickedGalleryImage[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Native Inline Audio & Video Playback
  const [playingAudioId, setPlayingAudioId] = useState('');
  const [loadingAudioId, setLoadingAudioId] = useState('');
  const soundRef = useRef<Audio.Sound | null>(null);
  const [videoPreviewItem, setVideoPreviewItem] = useState<PortfolioItem | null>(null);
  const [videoRatio, setVideoRatio] = useState(16 / 9);
  const videoRef = useRef<Video | null>(null);

  // Edit & Resubmit Existing Work Modal
  const [editingItem, setEditingItem] = useState<PortfolioItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCollectionName, setEditCollectionName] = useState('');
  const [editSurah, setEditSurah] = useState('');
  const [editRiwayah, setEditRiwayah] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editIsMotion, setEditIsMotion] = useState(false);
  const [editIsVisualOnly, setEditIsVisualOnly] = useState(false);
  const [editReplacementFile, setEditReplacementFile] = useState<{
    uri: string;
    name: string;
    mimeType?: string;
    size?: number;
    kind: 'audio' | 'video' | 'image';
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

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
        setCollections(Array.isArray(res.collections) ? res.collections.filter(Boolean) : []);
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
      ? `السلام عليكم ورحمة الله وبركاته 🌿\nيسعدني استقبالكم في حلقات القرآن الكريم عبر أكاديمية وَحْيٌ وَنَمَاء.\nتعرّف على ملفي وتلاواتي ومنشوراتي واحجز حصتك التجريبية المجانية مباشرة:\n${publicUrl}`
      : `Assalamu Alaikum 🌿\nExplore my Quran recitations, scholarly posts & portfolio and book a free trial directly on Wahy Wa Namaa Academy:\n${publicUrl}`;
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
    setCollectionName('');
    setSurah('');
    setRiwayah('');
    setDescription('');
    setIsMotionGraphicOrScreen(false);
    setIsEducationalVisualOnly(false);
    setVoiceDraft(null);
    setPickedFile(null);
    setPickedGallery([]);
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

  const handlePickGalleryPhotos = async (maxCount = 4) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى السماح بصلاحية معرض الصور.' : 'Please grant photo library permission.'
      );
      return;
    }
    const remaining = Math.max(1, maxCount - pickedGallery.length);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: remaining > 1,
      selectionLimit: remaining,
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.length) {
      const added: PickedGalleryImage[] = result.assets.slice(0, remaining).map((asset, idx) => ({
        uri: asset.uri,
        name: asset.fileName || `photo-${Date.now()}-${idx}.jpg`,
        mimeType: asset.mimeType || 'image/jpeg',
        size: asset.fileSize || undefined,
      }));
      setPickedGallery((prev) => [...prev, ...added].slice(0, maxCount));
    }
  };

  const handleCreateWork = async () => {
    if (submitting) return;
    const cleanTitle = title.trim();
    const cleanDesc = description.trim();
    if (cleanTitle.length < 3) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة عنوان واضح للعمل (3 أحرف على الأقل).' : 'Please enter a clear title (at least 3 characters).'
      );
      return;
    }

    if (workType === 'article_post' && cleanDesc.length < 20) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة نص المنشور أو الفائدة العلمية (20 حرفًا على الأقل).' : 'Please write at least 20 characters for your post.'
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

    const hasAlbumImages = pickedGallery.length > 0;
    if (workType === 'photo_post' && !hasAlbumImages) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى اختيار صورة واحدة على الأقل (حتى 4 صور) لمنشور الصور.' : 'Please select at least 1 photo (up to 4).'
      );
      return;
    }

    if (
      isFemale
      && (workType === 'photo_post' || (workType === 'article_post' && hasAlbumImages))
      && !isEducationalVisualOnly
    ) {
      Alert.alert(
        ar ? 'تأكيد الخصوصية مطلوب' : 'Privacy Confirmation Required',
        ar
          ? 'حفاظًا على خصوصية المعلمات، يُسمح بصور الشهادات والإجازات واللوحات التعليمية فقط — يرجى تأكيد خلو الصور من أي ظهور شخصي.'
          : 'For female tutor privacy, only certificates, Ijazah scans, or educational visuals are permitted — please confirm.'
      );
      return;
    }

    const needsMedia = ['audio_recitation', 'video_recitation', 'lesson_clip'].includes(workType);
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
      let galleryRefs: Array<{ url: string; pathname: string; contentType: string; size: number }> = [];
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
        }
      }

      if (pickedGallery.length > 0) {
        const uploadedImgs: Array<{ url: string; pathname: string; contentType: string; size: number }> = [];
        for (const photo of pickedGallery.slice(0, 4)) {
          const up = await uploadTeacherPortfolioImageDirect({
            uri: photo.uri,
            ownerId,
            fileName: photo.name,
            mimeType: photo.mimeType,
            fileSize: photo.size,
          });
          uploadedImgs.push({
            url: up.url,
            pathname: up.pathname,
            contentType: up.contentType,
            size: up.size,
          });
        }
        galleryRefs = uploadedImgs;
      }

      await api.post(
        '/api/teacher-portfolio/mine',
        {
          type: workType,
          title: cleanTitle,
          description: cleanDesc,
          collectionName: collectionName.trim(),
          surah: surah.trim(),
          riwayah: riwayah.trim(),
          durationSeconds,
          isMotionGraphicOrScreen,
          isEducationalVisualOnly,
          ...(mediaRef ? { mediaRef } : {}),
          ...(galleryRefs.length > 0 ? { galleryRefs } : {}),
        },
        { auth: true, timeoutMs: 60000 }
      );

      resetComposer();
      setComposerOpen(false);
      await loadPortfolio(true);
      Alert.alert(
        ar ? 'تم الإرسال لمراجعة الإدارة' : 'Sent for Admin Review',
        ar
          ? 'تم إرسال عملك بنجاح! سيظهر تلقائيًا في ملفك العام وعلى تطبيق الطالب فور اعتماده من الإدارة.'
          : 'Submitted successfully! It will go live on the web & student app once approved by admin.'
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

  const openEditModal = (item: PortfolioItem) => {
    setEditingItem(item);
    setEditTitle(item.title || '');
    setEditCollectionName(item.collectionName || '');
    setEditSurah(item.surah || '');
    setEditRiwayah(item.riwayah || '');
    setEditDescription(item.description || '');
    setEditIsMotion(Boolean(isFemale && ['video_recitation', 'lesson_clip'].includes(item.type)));
    setEditIsVisualOnly(Boolean(isFemale && ['photo_post', 'credential_post', 'article_post'].includes(item.type)));
    setEditReplacementFile(null);
  };

  const handlePickReplacementFile = async () => {
    if (!editingItem) return;
    if (editingItem.type === 'audio_recitation') {
      try {
        const res = await DocumentPicker.getDocumentAsync({
          type: ['audio/*'],
          copyToCacheDirectory: true,
        });
        if (!res.canceled && res.assets?.[0]) {
          const asset = res.assets[0];
          setEditReplacementFile({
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
      return;
    }

    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى السماح بصلاحية معرض الوسائط.' : 'Please grant media library permission.'
      );
      return;
    }

    const isVideo = ['video_recitation', 'lesson_clip'].includes(editingItem.type);
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: isVideo ? ['videos'] : ['images'],
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.[0]) {
      const asset = result.assets[0];
      setEditReplacementFile({
        uri: asset.uri,
        name: asset.fileName || (isVideo ? `video-${Date.now()}.mp4` : `photo-${Date.now()}.jpg`),
        mimeType: asset.mimeType || (isVideo ? 'video/mp4' : 'image/jpeg'),
        size: asset.fileSize || undefined,
        kind: isVideo ? 'video' : 'image',
      });
    }
  };

  const handleSaveEdit = async () => {
    if (!editingItem || savingEdit) return;
    const cleanTitle = editTitle.trim();
    if (cleanTitle.length < 2) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة عنوان واضح للعمل (حرفين على الأقل).' : 'Please enter a clear title (at least 2 characters).'
      );
      return;
    }

    const isVideoItem = ['video_recitation', 'lesson_clip'].includes(editingItem.type);
    const isImageItem = ['photo_post', 'credential_post', 'article_post'].includes(editingItem.type);

    if (editReplacementFile && isFemale && isVideoItem && !editIsMotion) {
      Alert.alert(
        ar ? 'تأكيد الخصوصية مطلوب' : 'Privacy Confirmation Required',
        ar
          ? 'يرجى تأكيد أن الفيديو البديل موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي.'
          : 'Please confirm the replacement video contains no personal appearance.'
      );
      return;
    }

    if (editReplacementFile && isFemale && isImageItem && !editIsVisualOnly) {
      Alert.alert(
        ar ? 'تأكيد الخصوصية مطلوب' : 'Privacy Confirmation Required',
        ar
          ? 'يرجى تأكيد أن الصورة البديلة هي شهادة أو لوحة تعليمية فقط بدون ظهور شخصي.'
          : 'Please confirm the replacement image is educational or certificate only.'
      );
      return;
    }

    setSavingEdit(true);
    try {
      const ownerId = String(user?._id || user?.id || '');
      let mediaRef: { url: string; pathname: string; contentType: string; size: number } | undefined;
      let galleryRefs: Array<{ url: string; pathname: string; contentType: string; size: number }> | undefined;

      if (editReplacementFile?.uri) {
        if (editReplacementFile.kind === 'video') {
          const up = await uploadTeacherPublicVideoDirect({
            uri: editReplacementFile.uri,
            ownerId,
            fileName: editReplacementFile.name,
            mimeType: editReplacementFile.mimeType,
            fileSize: editReplacementFile.size,
          });
          mediaRef = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        } else if (editReplacementFile.kind === 'audio') {
          const up = await uploadTeacherPublicAudioDirect({
            uri: editReplacementFile.uri,
            ownerId,
            fileName: editReplacementFile.name,
            mimeType: editReplacementFile.mimeType,
            fileSize: editReplacementFile.size,
          });
          mediaRef = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        } else if (editReplacementFile.kind === 'image') {
          const up = await uploadTeacherPortfolioImageDirect({
            uri: editReplacementFile.uri,
            ownerId,
            fileName: editReplacementFile.name,
            mimeType: editReplacementFile.mimeType,
            fileSize: editReplacementFile.size,
          });
          const uploadedObj = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
          if (editingItem.type === 'photo_post') {
            galleryRefs = [uploadedObj];
          } else {
            mediaRef = uploadedObj;
          }
        }
      }

      await api.patch(
        `/api/teacher-portfolio/mine/${encodeURIComponent(editingItem._id)}`,
        {
          title: cleanTitle,
          collectionName: editCollectionName.trim(),
          surah: editSurah.trim(),
          riwayah: editRiwayah.trim(),
          description: editDescription.trim(),
          ...(editReplacementFile && isVideoItem ? { isMotionGraphicOrScreen: editIsMotion } : {}),
          ...(editReplacementFile && isImageItem ? { isEducationalVisualOnly: editIsVisualOnly } : {}),
          ...(mediaRef ? { mediaRef } : {}),
          ...(galleryRefs ? { galleryRefs } : {}),
        },
        { auth: true, timeoutMs: 60000 }
      );

      setEditingItem(null);
      setEditReplacementFile(null);
      await loadPortfolio(true);
      Alert.alert(
        ar ? 'تم حفظ التعديلات وإرسالها للمراجعة' : 'Saved & Resubmitted',
        ar
          ? 'تم تحديث عملك وإرساله تلقائيًا لمراجعة الإدارة قبل نشره.'
          : 'Your work was updated and resubmitted for Admin review.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingEdit(false);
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
    let list = filterTab === 'all' ? items : items.filter((it) => it.status === filterTab);
    if (selectedCollection) {
      list = list.filter((it) => it.collectionName === selectedCollection);
    }
    return list;
  }, [filterTab, items, selectedCollection]);

  const stats = teacherMeta?.portfolioStats || {
    viewsCount: 0,
    totalPlays: 0,
    totalLikes: 0,
    referralTrialsCount: 0,
  };

  const typeOptions: Array<{ key: PortfolioType; arLabel: string; enLabel: string; icon: typeof Mic }> = [
    { key: 'audio_recitation', arLabel: 'تلاوة صوتية', enLabel: 'Audio', icon: Mic },
    { key: 'video_recitation', arLabel: 'فيديو تلاوة', enLabel: 'Video', icon: VideoIcon },
    { key: 'lesson_clip', arLabel: 'مقطع شرح', enLabel: 'Lesson', icon: Film },
    { key: 'article_post', arLabel: 'منشور وفائدة', enLabel: 'Post', icon: FileText },
    { key: 'photo_post', arLabel: 'صور / ألبوم', enLabel: 'Photos', icon: ImageIcon },
    { key: 'credential_post', arLabel: 'إجازة / شهادة', enLabel: 'Ijazah', icon: Award },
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
        title={ar ? 'معرض أعمالي ومنصتي' : 'My Portfolio & Studio'}
        subtitle={
          ar
            ? 'انشر تلاواتك، منشوراتك العلمية، فيديوهاتك، وصور شهاداتك وشارك رابطك الخاص.'
            : 'Publish recitations, scholarly posts, videos & photo albums and share your link.'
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

              <View style={[styles.urlBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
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
                    <Pressable onPress={() => void handleSaveSlug()} disabled={savingSlug} style={styles.slugSaveBtn}>
                      {savingSlug ? <ActivityIndicator size="small" color={colors.textInverse} /> : <Check size={18} color={colors.textInverse} />}
                    </Pressable>
                  </View>
                </View>
              ) : null}

              <View style={[styles.shareRow, { flexDirection: rowDir }]}>
                <Pressable onPress={() => void handleShareProfile()} style={[styles.sharePrimaryBtn, { flexDirection: rowDir }]} accessibilityRole="button">
                  <Share2 size={15} color={colors.textInverse} />
                  <Text style={styles.sharePrimaryText}>{ar ? 'مشاركة ملفي (واتساب)' : 'Share Profile'}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleCopyLink()}
                  style={[styles.shareSecondaryBtn, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft, borderColor: palette.border }]}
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
                  <View key={s.label} style={[styles.statMiniCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Icon size={15} color={s.color} />
                    <Text style={[styles.statMiniVal, { color: palette.text }]}>{s.val}</Text>
                    <Text style={[styles.statMiniLbl, { color: palette.textSecondary }]}>{s.label}</Text>
                  </View>
                );
              })}
            </View>

            {/* 3. Voice Studio & Teleprompter CTA (Motion-Graphic Production Pipeline) */}
            <Pressable
              onPress={() => setTeleprompterOpen(true)}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: colors.emeraldNight,
                  borderColor: colors.gold,
                  opacity: pressed ? 0.92 : 1,
                },
              ]}
              accessibilityRole="button"
            >
              <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                <View style={[styles.rowInline, { flexDirection: rowDir, flex: 1 }]}>
                  <Mic size={18} color={colors.goldBright} />
                  <Text style={[styles.sectionTitle, { color: colors.textInverse, textAlign: align, flex: 1 }]}>
                    {ar ? 'استوديو التسجيل والـ Teleprompter (لموشن جرافيك)' : 'Voice Studio & Teleprompter'}
                  </Text>
                </View>
                <Sparkles size={16} color={colors.goldBright} />
              </View>
              <Text style={[styles.hint, { color: 'rgba(250,247,240,0.84)', textAlign: align }]}>
                {ar
                  ? 'اقرأ سكريبتك الجاهز أمام الشاشة وسجّل صوتك بضغطة واحدة، وستحوّله الإدارة لفيديو موشن جرافيك وتنشره على ملفك!'
                  : 'Read your personalized script on-screen and record in 1 tap — Admin transforms it into a motion-graphic video!'}
              </Text>
            </Pressable>

            {/* 3b. Add New Work Primary CTA */}
            <PrimaryButton
              label={
                ar
                  ? `نشر عمل جديد: تلاوة · فيديو · منشور · صور (${counts.total}/${maxItems})`
                  : `Publish New Work (${counts.total}/${maxItems})`
              }
              variant="gold"
              onPress={() => {
                resetComposer();
                setComposerOpen(true);
              }}
              icon={<Plus size={18} color={colors.emeraldNight} />}
            />

            {/* 4. Status Filter Tabs */}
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
                    <Text style={[styles.filterChipText, { color: active ? colors.textInverse : palette.textSecondary }]}>
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* 4b. Collections / Series Filter Strip */}
            {collections.length > 0 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.collectionScroll}>
                <Pressable
                  onPress={() => setSelectedCollection('')}
                  style={[
                    styles.collectionChip,
                    {
                      backgroundColor: !selectedCollection ? palette.goldSoft : palette.surface,
                      borderColor: !selectedCollection ? colors.gold : palette.border,
                    },
                  ]}
                >
                  <FolderOpen size={13} color={colors.goldDark} />
                  <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: palette.text }}>
                    {ar ? 'كل السلاسل' : 'All Series'}
                  </Text>
                </Pressable>
                {collections.map((col) => {
                  const active = selectedCollection === col;
                  return (
                    <Pressable
                      key={col}
                      onPress={() => setSelectedCollection(active ? '' : col)}
                      style={[
                        styles.collectionChip,
                        {
                          backgroundColor: active ? palette.goldSoft : palette.surface,
                          borderColor: active ? colors.gold : palette.border,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: palette.text }}>{col}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}

            {/* 5. Portfolio Items List */}
            {filteredItems.length === 0 ? (
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border, alignItems: 'center', paddingVertical: spacing.xl }]}>
                <Sparkles size={26} color={palette.gold} />
                <Text style={[styles.sectionTitle, { color: palette.text, textAlign: 'center' }]}>
                  {ar ? 'منصتك جاهزة لأول عمل أو منشور!' : 'Your studio is ready for its first post!'}
                </Text>
                <Text style={[styles.hint, { color: palette.textSecondary, textAlign: 'center' }]}>
                  {ar
                    ? 'انشر تلاوة صوتية، منشورًا تجويديًا، مقطع فيديو، أو ألبوم صور لشهاداتك ليراه الطلاب على الموقع وتطبيق الطالب فور اعتماد الإدارة.'
                    : 'Share a recitation, scholarly article, video clip, or photo album — once approved by admin it appears on Web & Student App.'}
                </Text>
              </View>
            ) : (
              filteredItems.map((item) => {
                const isVideo = item.mediaKind === 'video' || item.type === 'video_recitation' || item.type === 'lesson_clip';
                const isAudio = item.mediaKind === 'audio' || item.type === 'audio_recitation';
                const mediaUri = resolveAbsoluteMediaUrl(item.mediaPlayUrl || item.mediaUrl);
                const galleryList = Array.isArray(item.galleryImages) && item.galleryImages.length > 0
                  ? item.galleryImages.map((g) => resolveAbsoluteMediaUrl(g.url)).filter(Boolean)
                  : (item.mediaKind === 'image' && mediaUri ? [mediaUri] : []);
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

                const typeMeta = typeOptions.find((o) => o.key === item.type);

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
                      <View style={[styles.rowInline, { flexDirection: rowDir, flexWrap: 'wrap', flex: 1 }]}>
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
                        {typeMeta ? (
                          <View style={[styles.typeBadge, { backgroundColor: palette.surfaceAlt }]}>
                            <Text style={{ fontSize: 10, fontFamily: fonts.bold, color: palette.textSecondary }}>
                              {ar ? typeMeta.arLabel : typeMeta.enLabel}
                            </Text>
                          </View>
                        ) : null}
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

                    {item.collectionName || item.surah || item.riwayah ? (
                      <Text style={[styles.hint, { textAlign: align, color: palette.emerald }]}>
                        {[item.collectionName ? `📁 ${item.collectionName}` : '', item.surah, item.riwayah]
                          .filter(Boolean)
                          .join(' • ')}
                      </Text>
                    ) : null}

                    {item.description ? (
                      <Text
                        style={[styles.hint, { textAlign: align, color: palette.textSecondary }]}
                        numberOfLines={item.type === 'article_post' ? 6 : 3}
                      >
                        {item.description}
                      </Text>
                    ) : null}

                    {galleryList.length > 0 ? (
                      <View style={[styles.albumGrid, { flexDirection: rowDir }]}>
                        {galleryList.slice(0, 4).map((imgUri, idx) => (
                          <Image
                            key={`${item._id}-img-${idx}`}
                            source={{ uri: imgUri }}
                            style={[styles.albumThumb, galleryList.length === 1 && styles.albumThumbSingle]}
                            resizeMode="cover"
                          />
                        ))}
                      </View>
                    ) : null}

                    {item.status === 'rejected' && (item.rejectionReason || item.moderationNote || item.adminNote) ? (
                      <View style={[styles.rejectBox, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}>
                        <Text style={[styles.rejectText, { textAlign: align }]}>
                          {ar
                            ? `سبب المراجعة: ${item.rejectionReason || item.moderationNote || item.adminNote}`
                            : `Review note: ${item.rejectionReason || item.moderationNote || item.adminNote}`}
                        </Text>
                      </View>
                    ) : null}

                    <View style={[styles.itemFooter, { flexDirection: rowDir, borderTopColor: palette.border }]}>
                      <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                        {mediaUri && isVideo ? (
                          <Pressable
                            onPress={() => {
                              void stopAudioPlayback();
                              setVideoRatio(16 / 9);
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
                        <Pressable
                          onPress={() => openEditModal(item)}
                          disabled={actionBusyId === item._id}
                          style={[
                            styles.editActionPill,
                            {
                              flexDirection: rowDir,
                              backgroundColor: item.status === 'rejected' ? colors.emerald : palette.surfaceAlt,
                            },
                          ]}
                          accessibilityLabel={ar ? 'تعديل العمل' : 'Edit work'}
                        >
                          <Edit3 size={13} color={item.status === 'rejected' ? colors.textInverse : palette.emerald} />
                          <Text
                            style={{
                              fontSize: 11,
                              fontFamily: fonts.bold,
                              color: item.status === 'rejected' ? colors.textInverse : palette.text,
                            }}
                          >
                            {item.status === 'rejected'
                              ? (ar ? 'تعديل وإعادة إرسال' : 'Edit & Resubmit')
                              : (ar ? 'تعديل' : 'Edit')}
                          </Text>
                        </Pressable>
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
                {ar ? 'إضافة عمل أو منشور جديد' : 'Publish New Portfolio Work'}
              </Text>
              <Pressable onPress={() => !submitting && setComposerOpen(false)} style={styles.closeBtn} accessibilityRole="button">
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
              <View style={[styles.govBanner, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}>
                <ShieldCheck size={17} color={palette.emerald} />
                <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                  {ar
                    ? 'كل منشور أو صورة أو تسجيل أو فيديو يمر على مراجعة الإدارة أولاً قبل نشره للطلاب. يُمنع إدراج أرقام هواتف أو روابط خارجية.'
                    : 'Every post, photo, audio, or video passes admin review before going live. No external contact info allowed.'}
                </Text>
              </View>

              {/* 6-Type Selector */}
              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'اختر نوع المحتوى' : 'Choose Content Type'}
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
                        setPickedGallery([]);
                      }}
                      style={[
                        styles.typeChip3,
                        {
                          flexDirection: rowDir,
                          backgroundColor: active ? palette.emeraldSoft : palette.surface,
                          borderColor: active ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Icon size={14} color={active ? colors.emerald : palette.textSecondary} />
                      <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: active ? colors.emerald : palette.textSecondary }} numberOfLines={1}>
                        {ar ? opt.arLabel : opt.enLabel}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Media Upload Area per Type */}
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
                        ? `✓ ${pickedFile.name}`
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
                        : (ar ? 'اختيار فيديو من معرض الهاتف (حتى 100 MB)' : 'Pick Video from Gallery')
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
                  {!isFemale && workType === 'photo_post' ? (
                    <View
                      style={[
                        styles.govBanner,
                        { flexDirection: rowDir, backgroundColor: palette.emeraldSoft, borderWidth: 1, borderColor: palette.emerald },
                      ]}
                    >
                      <ImageIcon size={17} color={palette.emerald} />
                      <View style={styles.flex}>
                        <Text style={[styles.hint, { textAlign: align, color: palette.text, fontFamily: fonts.bold }]}>
                          {ar
                            ? 'تنبيه مهم: هذه الصور تُنشر في معرض الأعمال (Portfolio) فقط ولا تغيّر صورتك الشخصية.'
                            : 'Note: Photos added here publish to your Portfolio gallery and do NOT change your profile photo.'}
                        </Text>
                        <Pressable
                          onPress={() => {
                            setComposerOpen(false);
                            router.push('/profile');
                          }}
                          style={{ marginTop: 6, alignSelf: isRTL ? 'flex-end' : 'flex-start' }}
                        >
                          <Text style={{ fontSize: 12, fontFamily: fonts.extraBold, color: palette.emerald }}>
                            {ar ? 'لتغيير صورتك الشخصية الرسمية اضغط هنا ←' : 'Tap here to change your official profile photo →'}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : workType === 'credential_post' ? (
                    <View
                      style={[
                        styles.govBanner,
                        { flexDirection: rowDir, backgroundColor: palette.goldSoft, borderWidth: 1, borderColor: palette.gold },
                      ]}
                    >
                      <Award size={17} color={colors.goldDark} />
                      <View style={styles.flex}>
                        <Text style={[styles.hint, { textAlign: align, color: palette.text }]}>
                          {ar
                            ? 'لتوثيق إجازتك بختم الأكاديمية الرسمي داخل خزانة الإجازات بملفك العام، يمكنك رفعها مباشرة من شاشة «ملفي وإجازاتي».'
                            : 'To add a verified Ijazah seal to your official Ijazah Vault, upload it directly in Profile & Ijazahs.'}
                        </Text>
                        <Pressable
                          onPress={() => {
                            setComposerOpen(false);
                            router.push('/profile');
                          }}
                          style={{ marginTop: 6, alignSelf: isRTL ? 'flex-end' : 'flex-start' }}
                        >
                          <Text style={{ fontSize: 12, fontFamily: fonts.extraBold, color: colors.goldDark }}>
                            {ar ? 'فتح شاشة ملفي وإجازاتي ←' : 'Open Profile & Ijazahs →'}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : null}

                  <PrimaryButton
                    label={
                      pickedGallery.length >= 4
                        ? (ar ? 'تم اختيار 4 صور (الحد الأقصى)' : '4 photos selected (max)')
                        : workType === 'photo_post'
                          ? (ar ? `اختيار صور الألبوم (${pickedGallery.length}/4)` : `Pick Album Photos (${pickedGallery.length}/4)`)
                          : (ar ? `إرفاق صورة شهادة أو لوحة تعليمية — اختياري (${pickedGallery.length}/2)` : `Attach Optional Visual (${pickedGallery.length}/2)`)
                    }
                    variant="secondary"
                    disabled={pickedGallery.length >= (workType === 'photo_post' ? 4 : 2)}
                    onPress={() => void handlePickGalleryPhotos(workType === 'photo_post' ? 4 : 2)}
                    icon={<ImageIcon size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                  />

                  {pickedGallery.length > 0 ? (
                    <View style={[styles.albumGrid, { flexDirection: rowDir }]}>
                      {pickedGallery.map((img, idx) => (
                        <View key={`${img.uri}-${idx}`} style={styles.pickedThumbWrap}>
                          <Image source={{ uri: img.uri }} style={styles.pickedThumb} resizeMode="cover" />
                          <Pressable
                            onPress={() => setPickedGallery((prev) => prev.filter((_, i) => i !== idx))}
                            style={styles.removeThumbBtn}
                          >
                            <X size={13} color={colors.white} />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {isFemale && (workType === 'photo_post' || pickedGallery.length > 0) ? (
                    <View style={[styles.privacySwitchRow, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                      <Switch
                        value={isEducationalVisualOnly}
                        onValueChange={setIsEducationalVisualOnly}
                        trackColor={{ false: palette.border, true: colors.emerald }}
                      />
                      <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                        {ar
                          ? 'أؤكد أن الصور هي شهادات أو إجازات أو لوحات تعليمية فقط بدون أي صور شخصية.'
                          : 'I confirm these images are certificates, Ijazah scans, or educational graphics only (no personal photos).'}
                      </Text>
                    </View>
                  ) : null}
                </View>
              )}

              {/* Metadata Fields */}
              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'عنوان العمل أو المنشور *' : 'Title *'}
              </Text>
              <TextInput
                style={inputStyle}
                value={title}
                onChangeText={setTitle}
                placeholder={
                  workType === 'article_post'
                    ? (ar ? 'مثال: 3 خطوات عملية لإتقان أحكام الغنة في 5 دقائق' : 'e.g. 3 practical tips to master Ghunnah')
                    : workType === 'photo_post'
                      ? (ar ? 'مثال: تكريمي في مسابقة القرآن الكريم السنوية' : 'e.g. Quran competition certificate & award')
                      : (ar ? 'مثال: تلاوة خاشعة من سورة مريم برواية حفص' : 'e.g. Recitation from Surah Maryam')
                }
                placeholderTextColor={palette.textTertiary}
                editable={!submitting}
              />

              {/* Series / Collection Name */}
              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'السلسلة أو التصنيف (اختياري — ينظّم معرضك للطلاب)' : 'Series / Collection (Optional)'}
              </Text>
              <TextInput
                style={inputStyle}
                value={collectionName}
                onChangeText={setCollectionName}
                placeholder={ar ? 'مثال: سلسلة جزء عمّ · دقائق في التجويد · إجازاتي' : 'e.g. Juz Amma Series · Tajweed Tips'}
                placeholderTextColor={palette.textTertiary}
                editable={!submitting}
              />
              {collections.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.collectionScroll}>
                  {collections.map((col) => (
                    <Pressable
                      key={col}
                      onPress={() => setCollectionName(col)}
                      style={[
                        styles.collectionChip,
                        { backgroundColor: collectionName === col ? palette.emeraldSoft : palette.surfaceAlt, borderColor: palette.border },
                      ]}
                    >
                      <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: palette.text }}>{col}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}

              {['audio_recitation', 'video_recitation', 'lesson_clip'].includes(workType) ? (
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
              ) : null}

              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {workType === 'article_post'
                  ? (ar ? 'محتوى المنشور والفائدة العلمية *' : 'Post Content *')
                  : (ar ? 'وصف مختصر (اختياري)' : 'Description (Optional)')}
              </Text>
              <TextInput
                style={[
                  styles.textArea,
                  workType === 'article_post' && { minHeight: 150 },
                  { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
                ]}
                value={description}
                onChangeText={setDescription}
                placeholder={
                  workType === 'article_post'
                    ? (ar ? 'اكتب فائدة تجويدية، نصيحة لحفظ القرآن، أو قصة نجاح مع طلابك...' : 'Share a Tajweed insight, Hifz guide, or teaching note...')
                    : (ar ? 'نبذة عن العمل أو المناسبة...' : 'Short note about this work...')
                }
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

      {/* Edit & Resubmit Portfolio Work Modal */}
      <Modal
        visible={Boolean(editingItem)}
        animationType="slide"
        onRequestClose={() => !savingEdit && setEditingItem(null)}
      >
        <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
          <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={[styles.modalHeader, { flexDirection: rowDir, borderBottomColor: palette.border, backgroundColor: palette.surface }]}>
              <Text style={[styles.sectionTitle, { color: palette.text }]}>
                {ar ? 'تعديل العمل / استبدال الملف' : 'Edit Work / Replace File'}
              </Text>
              <Pressable onPress={() => !savingEdit && setEditingItem(null)} style={styles.closeBtn} accessibilityRole="button">
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
              <View style={[styles.govBanner, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                <ShieldCheck size={17} color={colors.goldDark} />
                <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                  {ar
                    ? 'أي تعديل على البيانات أو استبدال للملف سيُعيد العمل تلقائيًا لمراجعة الإدارة أولًا قبل نشره للطلاب.'
                    : 'Saving changes or replacing the file automatically resubmits this item for Admin review.'}
                </Text>
              </View>

              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'عنوان العمل *' : 'Title *'}
              </Text>
              <TextInput
                style={inputStyle}
                value={editTitle}
                onChangeText={setEditTitle}
                placeholderTextColor={palette.textTertiary}
                editable={!savingEdit}
              />

              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'السلسلة / التصنيف (اختياري)' : 'Series / Collection (Optional)'}
              </Text>
              <TextInput
                style={inputStyle}
                value={editCollectionName}
                onChangeText={setEditCollectionName}
                placeholder={ar ? 'مثال: فيديو تعريفي · تلاوات خاشعة' : 'e.g. Self Intro · Recitations'}
                placeholderTextColor={palette.textTertiary}
                editable={!savingEdit}
              />

              {editingItem && ['audio_recitation', 'video_recitation', 'lesson_clip'].includes(editingItem.type) ? (
                <View style={[styles.twoCol, { flexDirection: rowDir }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {ar ? 'السورة (اختياري)' : 'Surah (Optional)'}
                    </Text>
                    <TextInput
                      style={inputStyle}
                      value={editSurah}
                      onChangeText={setEditSurah}
                      placeholderTextColor={palette.textTertiary}
                      editable={!savingEdit}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {ar ? 'الرواية (اختياري)' : 'Riwayah (Optional)'}
                    </Text>
                    <TextInput
                      style={inputStyle}
                      value={editRiwayah}
                      onChangeText={setEditRiwayah}
                      placeholderTextColor={palette.textTertiary}
                      editable={!savingEdit}
                    />
                  </View>
                </View>
              ) : null}

              <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                {ar ? 'الوصف / المحتوى' : 'Description / Content'}
              </Text>
              <TextInput
                style={[
                  styles.textArea,
                  editingItem?.type === 'article_post' && { minHeight: 150 },
                  { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
                ]}
                value={editDescription}
                onChangeText={setEditDescription}
                multiline
                editable={!savingEdit}
              />

              {/* Optional Replacement File */}
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <PrimaryButton
                  label={
                    editReplacementFile
                      ? `✓ ${editReplacementFile.name}`
                      : (ar ? 'استبدال الملف الحالي بملف جديد (اختياري)' : 'Replace Current File (Optional)')
                  }
                  variant="secondary"
                  disabled={savingEdit}
                  onPress={() => void handlePickReplacementFile()}
                  icon={<Upload size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                />
                {editReplacementFile ? (
                  <Pressable onPress={() => setEditReplacementFile(null)} style={{ alignSelf: isRTL ? 'flex-start' : 'flex-end' }}>
                    <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: colors.danger }}>
                      {ar ? 'إلغاء استبدال الملف' : 'Keep original file'}
                    </Text>
                  </Pressable>
                ) : null}

                {editReplacementFile && isFemale && editingItem && ['video_recitation', 'lesson_clip'].includes(editingItem.type) ? (
                  <View style={[styles.privacySwitchRow, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                    <Switch
                      value={editIsMotion}
                      onValueChange={setEditIsMotion}
                      trackColor={{ false: palette.border, true: colors.emerald }}
                    />
                    <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                      {ar
                        ? 'أؤكد أن الفيديو البديل موشن جرافيك أو شرح مصحف رقمي دون ظهور شخصي.'
                        : 'I confirm the replacement video contains no personal appearance.'}
                    </Text>
                  </View>
                ) : null}

                {editReplacementFile && isFemale && editingItem && ['photo_post', 'credential_post', 'article_post'].includes(editingItem.type) ? (
                  <View style={[styles.privacySwitchRow, { flexDirection: rowDir, backgroundColor: palette.goldSoft }]}>
                    <Switch
                      value={editIsVisualOnly}
                      onValueChange={setEditIsVisualOnly}
                      trackColor={{ false: palette.border, true: colors.emerald }}
                    />
                    <Text style={[styles.hint, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                      {ar
                        ? 'أؤكد أن الصورة البديلة شهادة أو لوحة تعليمية فقط بدون ظهور شخصي.'
                        : 'I confirm the replacement image is educational or certificate only.'}
                    </Text>
                  </View>
                ) : null}
              </View>

              <PrimaryButton
                label={
                  savingEdit
                    ? (ar ? 'جاري حفظ التعديلات...' : 'Saving changes...')
                    : (ar ? 'حفظ وإرسال لمراجعة الإدارة' : 'Save & Resubmit for Review')
                }
                loading={savingEdit}
                onPress={() => void handleSaveEdit()}
                icon={<Check size={16} color={colors.textInverse} />}
              />
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Native In-App Adaptive Video Preview Modal (Portrait 9:16 Reels + Landscape 16:9 + Fullscreen) */}
      <Modal
        visible={Boolean(videoPreviewItem)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          void videoRef.current?.stopAsync().catch(() => {});
          setVideoPreviewItem(null);
        }}
      >
        {(() => {
          const { width: screenW, height: screenH } = Dimensions.get('window');
          const safeRatio = Math.max(0.48, Math.min(2.2, videoRatio || 16 / 9));
          const maxSheetW = Math.max(260, screenW - spacing.lg * 2 - spacing.md * 2);
          const maxVideoH = Math.min(540, Math.round(screenH * 0.68));
          const computedH = Math.min(maxVideoH, Math.round(maxSheetW / safeRatio));
          const computedW = Math.min(maxSheetW, Math.round(computedH * safeRatio));

          return (
            <View style={styles.videoBackdrop}>
              <View style={[styles.videoSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <Text style={[styles.sectionTitle, styles.flex, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                    {videoPreviewItem?.title || ''}
                  </Text>
                  <View style={[styles.rowInline, { flexDirection: rowDir }]}>
                    <Pressable
                      onPress={() => {
                        void videoRef.current?.presentFullscreenPlayer().catch(() => {});
                      }}
                      style={styles.closeBtn}
                      accessibilityLabel={ar ? 'ملء الشاشة' : 'Fullscreen'}
                    >
                      <Maximize2 size={18} color={palette.emerald} />
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        void videoRef.current?.stopAsync().catch(() => {});
                        setVideoPreviewItem(null);
                      }}
                      style={styles.closeBtn}
                      accessibilityLabel={ar ? 'إغلاق' : 'Close'}
                    >
                      <X size={20} color={palette.textSecondary} />
                    </Pressable>
                  </View>
                </View>
                {videoPreviewItem ? (
                  <View style={styles.videoStage}>
                    <Video
                      ref={videoRef}
                      source={{ uri: resolveAbsoluteMediaUrl(videoPreviewItem.mediaPlayUrl || videoPreviewItem.mediaUrl) }}
                      style={[styles.videoPlayer, { width: computedW, height: computedH }]}
                      useNativeControls
                      resizeMode={ResizeMode.CONTAIN}
                      shouldPlay
                      onReadyForDisplay={(evt) => {
                        const nw = evt.naturalSize?.width || 0;
                        const nh = evt.naturalSize?.height || 0;
                        if (nw > 0 && nh > 0) setVideoRatio(nw / nh);
                      }}
                    />
                  </View>
                ) : null}
              </View>
            </View>
          );
        })()}
      </Modal>

      <VoiceTeleprompterModal
        visible={teleprompterOpen}
        onClose={() => setTeleprompterOpen(false)}
        onSubmitted={() => void loadPortfolio(true)}
        teacherName={teacherMeta?.fullName || user?.name || ''}
        isFemale={isFemale}
        ownerId={String(user?._id || user?.id || '')}
      />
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
  collectionScroll: { gap: 6, paddingVertical: 2 },
  collectionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  statusBadge: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  statusBadgeText: { fontSize: 11, fontFamily: fonts.bold },
  typeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  pinBadge: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  itemTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  hint: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
  albumGrid: { flexWrap: 'wrap', gap: 6, marginTop: 4 },
  albumThumb: {
    width: '48%',
    height: 110,
    borderRadius: radius.md,
    backgroundColor: colors.cream,
  },
  albumThumbSingle: { width: '100%', height: 180 },
  pickedThumbWrap: { position: 'relative', width: '48%', height: 106 },
  pickedThumb: { width: '100%', height: '100%', borderRadius: radius.md },
  removeThumbBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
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
  editActionPill: {
    height: 36,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  modalHeader: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
  },
  closeBtn: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  govBanner: {
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  label: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
  typeGrid: { flexWrap: 'wrap', gap: spacing.xs },
  typeChip3: {
    width: '31.5%',
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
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
  videoStage: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: '#04120d',
  },
  videoPlayer: {
    borderRadius: radius.md,
    backgroundColor: '#04120d',
  },
});
