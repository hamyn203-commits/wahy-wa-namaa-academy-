import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Audio, ResizeMode, Video } from 'expo-av';
import {
  Award,
  BookOpen,
  CalendarClock,
  Clock,
  Eye,
  FileText,
  FolderOpen,
  Globe,
  GraduationCap,
  Headphones,
  Heart,
  Image as ImageIcon,
  Maximize2,
  Pin,
  Play,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  Star,
  UserCheck,
  Video as VideoIcon,
  X,
} from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { API_BASE_URL, SITE_URL } from '../../src/lib/config';
import { resolveTeacherPhotoUrl, resolveTeacherVideos } from '../../src/lib/teacherMedia';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { StateView } from '../../src/components/StateView';
import { TeacherAvatar } from '../../src/components/TeacherAvatar';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../../src/theme/tokens';
import { PublicTeacher } from '../../src/types/academy';

type ShowcaseTab = 'media' | 'posts' | 'about' | 'reviews';

interface PublicPortfolioGalleryImage {
  url: string;
  mime?: string;
  caption?: string;
}

interface PublicPortfolioItem {
  _id: string;
  type: 'video_recitation' | 'audio_recitation' | 'lesson_clip' | 'credential_post' | 'article_post' | 'photo_post';
  title: string;
  description?: string;
  collectionName?: string;
  surah?: string;
  riwayah?: string;
  mediaKind?: 'none' | 'video' | 'audio' | 'image';
  mediaUrl?: string;
  galleryImages?: PublicPortfolioGalleryImage[];
  durationSeconds?: number;
  isPinned?: boolean;
  isMotionGraphicOrScreen?: boolean;
  playsCount?: number;
  likesCount?: number;
  publishedAt?: string;
  createdAt?: string;
}

interface TeacherReviewItem {
  _id?: string;
  rating?: number;
  comment?: string;
  studentName?: string;
  student?: { name?: string };
  createdAt?: string;
}

interface AvailableSlotPreview {
  startsAt: string;
}

function resolveAbsoluteUrl(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) return `${API_BASE_URL}${clean}`;
  return `${API_BASE_URL}/${clean}`;
}

function formatDuration(sec?: number): string {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (!s) return '';
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatSlotShort(iso: string, locale: 'ar' | 'en'): string {
  try {
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export default function StudentTeacherPortfolioScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const teacherKey = String(Array.isArray(params.id) ? params.id[0] || '' : params.id || '').trim();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [teacher, setTeacher] = useState<(PublicTeacher & { slug?: string }) | null>(null);
  const [portfolioItems, setPortfolioItems] = useState<PublicPortfolioItem[]>([]);
  const [collections, setCollections] = useState<string[]>([]);
  const [reviews, setReviews] = useState<TeacherReviewItem[]>([]);
  const [nextSlotIso, setNextSlotIso] = useState('');

  const [activeTab, setActiveTab] = useState<ShowcaseTab>('media');
  const [selectedCollection, setSelectedCollection] = useState('');
  const [expandedPostIds, setExpandedPostIds] = useState<Record<string, boolean>>({});
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [likeDelta, setLikeDelta] = useState<Record<string, number>>({});

  // Inline Playback & Lightbox state
  const [activeVideoId, setActiveVideoId] = useState('');
  const [videoAspectRatios, setVideoAspectRatios] = useState<Record<string, number>>({});
  const [playingAudioId, setPlayingAudioId] = useState('');
  const [loadingAudioId, setLoadingAudioId] = useState('');
  const soundRef = useRef<Audio.Sound | null>(null);
  const videoRef = useRef<Video | null>(null);
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number; title: string } | null>(null);
  const viewedOnceRef = useRef('');

  const stopAudio = useCallback(async () => {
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
      void stopAudio();
      void videoRef.current?.stopAsync().catch(() => {});
    };
  }, [stopAudio]);

  const loadAll = useCallback(
    async (isPull = false) => {
      if (!teacherKey) return;
      if (isPull) setRefreshing(true);
      else setLoading(true);
      setError('');

      try {
        const [tRes, pRes, rRes, sRes] = await Promise.allSettled([
          api.get<PublicTeacher & { slug?: string }>(`/api/teachers/${encodeURIComponent(teacherKey)}`),
          api.get<{ items?: PublicPortfolioItem[]; collections?: string[]; slug?: string }>(
            `/api/teacher-portfolio/public/${encodeURIComponent(teacherKey)}?limit=30`
          ),
          api.get<{ reviews?: TeacherReviewItem[] } | TeacherReviewItem[]>(
            `/api/reviews/teacher/${encodeURIComponent(teacherKey)}`
          ),
          api.get<{ slots?: AvailableSlotPreview[] }>(
            `/api/sessions/available-slots/${encodeURIComponent(teacherKey)}?days=14`
          ),
        ]);

        if (tRes.status !== 'fulfilled' || !tRes.value?._id) {
          throw new Error(ar ? 'تعذّر تحميل ملف المعلم الآن.' : 'Could not load teacher profile.');
        }

        const resolvedTeacher = tRes.value;
        const portfolioSlug = pRes.status === 'fulfilled' ? pRes.value?.slug : '';
        setTeacher({ ...resolvedTeacher, slug: resolvedTeacher.slug || portfolioSlug || '' });

        if (pRes.status === 'fulfilled') {
          setPortfolioItems(Array.isArray(pRes.value?.items) ? pRes.value.items : []);
          setCollections(Array.isArray(pRes.value?.collections) ? pRes.value.collections.filter(Boolean) : []);
        }
        if (rRes.status === 'fulfilled') {
          const rawReviews = rRes.value;
          setReviews(Array.isArray(rawReviews) ? rawReviews : rawReviews?.reviews || []);
        }
        if (sRes.status === 'fulfilled' && Array.isArray(sRes.value?.slots) && sRes.value.slots[0]?.startsAt) {
          setNextSlotIso(sRes.value.slots[0].startsAt);
        }

        if (viewedOnceRef.current !== resolvedTeacher._id) {
          viewedOnceRef.current = resolvedTeacher._id;
          void api
            .post(`/api/teacher-portfolio/public/${encodeURIComponent(resolvedTeacher._id)}/view`, {})
            .catch(() => {});
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t.home.loadError);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [ar, t.home.loadError, teacherKey]
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  const isFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
  const teacherName = teacher?.personalInfo?.fullName || teacher?.user?.name || (ar ? 'معلّم معتمد' : 'Certified Tutor');
  const careerProfile = teacher?.careerProfile;
  const careerIjazahVault = useMemo(
    () => (Array.isArray(careerProfile?.ijazahVault) ? careerProfile.ijazahVault : []),
    [careerProfile?.ijazahVault]
  );
  const extraIjazahImages = useMemo(() => {
    const vaultSet = new Set(
      careerIjazahVault
        .map((ij) => resolveAbsoluteUrl(ij.certificateUrl))
        .filter(Boolean)
    );
    const raw = Array.isArray(teacher?.publicIjazahImages) ? teacher.publicIjazahImages : [];
    return Array.from(
      new Set(
        raw
          .map((u) => resolveAbsoluteUrl(u))
          .filter((u) => Boolean(u) && !vaultSet.has(u))
      )
    );
  }, [careerIjazahVault, teacher?.publicIjazahImages]);
  const ijazatDisplayCount = Math.max(
    Number(teacher?.quranInfo?.numberOfIjazat || 0),
    careerIjazahVault.length,
    extraIjazahImages.length
  );
  const safePhotoUrl = isFemale ? '' : resolveTeacherPhotoUrl(teacher);
  const legacyVideos = useMemo(() => resolveTeacherVideos(teacher), [teacher]);

  // Combine Living Portfolio items with legacy fallback videos (deduplicated)
  const allMediaItems = useMemo(() => {
    const out: PublicPortfolioItem[] = [];
    const seen = new Set<string>();
    for (const item of portfolioItems) {
      if (['video_recitation', 'audio_recitation', 'lesson_clip'].includes(item.type)) {
        const abs = resolveAbsoluteUrl(item.mediaUrl);
        if (abs) seen.add(abs);
        out.push({ ...item, mediaUrl: abs });
      }
    }
    for (const v of legacyVideos) {
      const abs = resolveAbsoluteUrl(v.url);
      if (!abs || seen.has(abs)) continue;
      seen.add(abs);
      out.push({
        _id: `legacy-${v.id}`,
        type: v.id === 'recitation' ? 'video_recitation' : 'lesson_clip',
        title: ar ? v.labelAr : v.labelEn,
        mediaKind: 'video',
        mediaUrl: abs,
        isMotionGraphicOrScreen: isFemale,
      });
    }
    return out;
  }, [ar, isFemale, legacyVideos, portfolioItems]);

  const postAndPhotoItems = useMemo(
    () =>
      portfolioItems.filter((it) => ['article_post', 'photo_post', 'credential_post'].includes(it.type)),
    [portfolioItems]
  );

  // Signature Featured Clip (first pinned media OR first video/audio clip) — 5-second immediate trust!
  const signatureClip = useMemo(() => {
    const pinned = allMediaItems.find((m) => m.isPinned && m.mediaUrl);
    return pinned || allMediaItems.find((m) => Boolean(m.mediaUrl)) || null;
  }, [allMediaItems]);

  const filteredMediaItems = useMemo(() => {
    const rest = signatureClip ? allMediaItems.filter((m) => m._id !== signatureClip._id) : allMediaItems;
    if (!selectedCollection) return rest;
    return rest.filter((m) => m.collectionName === selectedCollection);
  }, [allMediaItems, selectedCollection, signatureClip]);

  const handleToggleAudio = async (item: PublicPortfolioItem) => {
    const uri = resolveAbsoluteUrl(item.mediaUrl);
    if (!uri) return;
    if (playingAudioId === item._id) {
      await stopAudio();
      return;
    }
    await stopAudio();
    void videoRef.current?.stopAsync().catch(() => {});
    setActiveVideoId('');
    setLoadingAudioId(item._id);
    try {
      await Audio.setAudioModeAsync({
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
        shouldDuckAndroid: true,
      });
      const { sound } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: true },
        (status) => {
          if (status.isLoaded && status.didJustFinish) void stopAudio();
        }
      );
      soundRef.current = sound;
      setPlayingAudioId(item._id);
      if (!item._id.startsWith('legacy-')) {
        void api
          .post(`/api/teacher-portfolio/public/${encodeURIComponent(item._id)}/engage`, { action: 'play' })
          .catch(() => {});
      }
    } catch {
      // ignore playback error cleanly
    } finally {
      setLoadingAudioId('');
    }
  };

  const handlePlayVideo = (item: PublicPortfolioItem) => {
    void stopAudio();
    setActiveVideoId(item._id);
    if (!item._id.startsWith('legacy-')) {
      void api
        .post(`/api/teacher-portfolio/public/${encodeURIComponent(item._id)}/engage`, { action: 'play' })
        .catch(() => {});
    }
  };

  const handleLike = (item: PublicPortfolioItem) => {
    if (item._id.startsWith('legacy-') || likedIds[item._id]) return;
    setLikedIds((prev) => ({ ...prev, [item._id]: true }));
    setLikeDelta((prev) => ({ ...prev, [item._id]: (prev[item._id] || 0) + 1 }));
    void api
      .post(`/api/teacher-portfolio/public/${encodeURIComponent(item._id)}/engage`, { action: 'like' })
      .catch(() => {});
  };

  const handleShareProfile = async () => {
    if (!teacher?._id) return;
    const shareUrl = teacher.slug
      ? `${SITE_URL}/${locale}/t/${encodeURIComponent(teacher.slug)}`
      : `${SITE_URL}/${locale}/teachers/${encodeURIComponent(teacher._id)}`;
    const msg = ar
      ? `استمع لتلاوات ومقاطع ${teacherName} في أكاديمية وَحْيٌ وَنَمَاء واحجز حصة تجريبية مجانية:\n${shareUrl}`
      : `Explore ${teacherName}'s recitations & portfolio on Wahy Wa Namaa Academy:\n${shareUrl}`;
    await Share.share({ message: msg, url: shareUrl }).catch(() => {});
  };

  const handleBookNow = () => {
    if (!teacher?._id) return;
    void stopAudio();
    void videoRef.current?.stopAsync().catch(() => {});
    router.push({
      pathname: '/teachers',
      params: { tab: 'trial', teacherId: teacher._id },
    });
  };

  const tabs: Array<{ key: ShowcaseTab; label: string; count?: number }> = [
    { key: 'media', label: ar ? 'التلاوات والفيديو' : 'Media', count: allMediaItems.length },
    ...(postAndPhotoItems.length > 0
      ? [{ key: 'posts' as const, label: ar ? 'المنشورات والصور' : 'Posts & Photos', count: postAndPhotoItems.length }]
      : []),
    { key: 'about', label: ar ? 'النبذة والإجازات' : 'Bio & Ijazah' },
    { key: 'reviews', label: ar ? 'آراء الطلاب' : 'Reviews', count: reviews.length },
  ];

  const renderInlineMediaCard = (item: PublicPortfolioItem, featured = false) => {
    const isAudio = item.mediaKind === 'audio' || item.type === 'audio_recitation';
    const isThisVideoPlaying = activeVideoId === item._id;
    const isThisAudioPlaying = playingAudioId === item._id;
    const isThisAudioLoading = loadingAudioId === item._id;
    const isLiked = Boolean(likedIds[item._id]);
    const totalLikes = Number(item.likesCount || 0) + (likeDelta[item._id] || 0);
    const dur = formatDuration(item.durationSeconds);

    return (
      <View key={item._id} style={[styles.mediaCard, featured && styles.mediaCardFeatured]}>
        {featured ? (
          <View style={[styles.featuredTagRow, { flexDirection: rowDir }]}>
            <View style={[styles.featuredPill, { flexDirection: rowDir }]}>
              <Sparkles size={12} color={colors.goldDark} />
              <Text style={styles.featuredPillText}>
                {ar ? 'اسمع أسلوب المعلم في 15 ثانية' : 'Hear the tutor in 15 seconds'}
              </Text>
            </View>
            {item.isPinned ? (
              <View style={[styles.pinMini, { flexDirection: rowDir }]}>
                <Pin size={11} color={colors.emeraldDark} />
                <Text style={styles.pinMiniText}>{ar ? 'مثبّت' : 'Pinned'}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {isAudio ? (
          /* Spotify-style Sovereign Audio Deck */
          <View style={styles.audioDeck}>
            <View style={[styles.audioTopRow, { flexDirection: rowDir }]}>
              <View style={[styles.audioTypeChip, { flexDirection: rowDir }]}>
                <Headphones size={12} color={colors.goldBright} />
                <Text style={styles.audioTypeText}>
                  {item.collectionName || (item.surah ? (ar ? 'تلاوة صوتية' : 'Audio Recitation') : (ar ? 'مقطع صوتي' : 'Audio Clip'))}
                </Text>
              </View>
              {dur ? <Text style={styles.audioDur}>{dur}</Text> : null}
            </View>
            <Text style={[styles.audioTitle, { textAlign: align }]}>{item.title}</Text>
            {item.surah || item.riwayah ? (
              <Text style={[styles.audioMeta, { textAlign: align }]}>
                {[item.surah, item.riwayah].filter(Boolean).join(' ✦ ')}
              </Text>
            ) : null}
            <Pressable
              onPress={() => void handleToggleAudio(item)}
              style={[styles.audioPlayBtn, { flexDirection: rowDir }]}
              accessibilityRole="button"
            >
              {isThisAudioLoading ? (
                <ActivityIndicator size="small" color={colors.emeraldNight} />
              ) : isThisAudioPlaying ? (
                <Square size={14} color={colors.emeraldNight} fill={colors.emeraldNight} />
              ) : (
                <Play size={15} color={colors.emeraldNight} fill={colors.emeraldNight} />
              )}
              <Text style={styles.audioPlayText}>
                {isThisAudioPlaying
                  ? (ar ? 'إيقاف التشغيل' : 'Stop')
                  : (ar ? 'استمع الآن داخل الصفحة' : 'Listen Inline Now')}
              </Text>
            </Pressable>
          </View>
        ) : (
          /* Inline Native Video Player (auto-adapts to 9:16 portrait Reels or 16:9 landscape!) */
          <View style={styles.videoWrap}>
            {isThisVideoPlaying && item.mediaUrl ? (() => {
              const detectedRatio = videoAspectRatios[item._id] || 16 / 9;
              const isPortraitClip = detectedRatio < 0.92;
              return (
                <View
                  style={[
                    styles.videoActiveBox,
                    {
                      aspectRatio: detectedRatio,
                      maxHeight: isPortraitClip ? 540 : 320,
                    },
                  ]}
                >
                  <Video
                    ref={videoRef}
                    source={{ uri: item.mediaUrl }}
                    style={styles.videoPlayer}
                    useNativeControls
                    resizeMode={ResizeMode.CONTAIN}
                    shouldPlay
                    onReadyForDisplay={(event) => {
                      const w = Number(event?.naturalSize?.width || 0);
                      const h = Number(event?.naturalSize?.height || 0);
                      if (w > 0 && h > 0) {
                        const clamped = Math.max(0.54, Math.min(1.85, w / h));
                        setVideoAspectRatios((prev) => (prev[item._id] === clamped ? prev : { ...prev, [item._id]: clamped }));
                      }
                    }}
                  />
                  <View style={styles.videoTopActions}>
                    <Pressable
                      onPress={() => void videoRef.current?.presentFullscreenPlayer().catch(() => {})}
                      style={styles.closeVideoPill}
                      accessibilityLabel={ar ? 'ملء الشاشة' : 'Fullscreen'}
                    >
                      <Maximize2 size={14} color={colors.white} />
                    </Pressable>
                    <Pressable
                      onPress={() => setActiveVideoId('')}
                      style={styles.closeVideoPill}
                      accessibilityLabel={ar ? 'إغلاق المشغل' : 'Close player'}
                    >
                      <X size={15} color={colors.white} />
                    </Pressable>
                  </View>
                </View>
              );
            })() : (
              <Pressable onPress={() => handlePlayVideo(item)} style={styles.videoPoster} accessibilityRole="button">
                <View style={[styles.videoPosterTop, { flexDirection: rowDir }]}>
                  <View style={[styles.audioTypeChip, { flexDirection: rowDir }]}>
                    {item.type === 'lesson_clip' ? (
                      <GraduationCap size={12} color={colors.goldBright} />
                    ) : (
                      <VideoIcon size={12} color={colors.goldBright} />
                    )}
                    <Text style={styles.audioTypeText}>
                      {item.collectionName || (item.type === 'lesson_clip' ? (ar ? 'مقطع شرح' : 'Lesson Clip') : item.surah ? (ar ? 'فيديو تلاوة' : 'Recitation Video') : (ar ? 'فيديو' : 'Video'))}
                    </Text>
                  </View>
                  {dur ? <Text style={styles.audioDur}>{dur}</Text> : null}
                </View>
                <View style={styles.playCircle}>
                  <Play size={22} color={colors.emeraldNight} fill={colors.emeraldNight} />
                </View>
                <Text style={styles.posterTitle} numberOfLines={2}>
                  {item.title || item.surah}
                </Text>
                <Text style={styles.posterSub}>
                  {ar ? 'اضغط للتشغيل مباشرة داخل التطبيق' : 'Tap to play inline'}
                </Text>
              </Pressable>
            )}
          </View>
        )}

        <View style={styles.cardBody}>
          {!isAudio ? <Text style={[styles.cardTitle, { textAlign: align }]}>{item.title}</Text> : null}
          {item.collectionName ? (
            <View style={[styles.collectionBadge, { flexDirection: rowDir, alignSelf: isRTL ? 'flex-end' : 'flex-start' }]}>
              <FolderOpen size={11} color={colors.goldDark} />
              <Text style={styles.collectionBadgeText}>{item.collectionName}</Text>
            </View>
          ) : null}
          {item.description ? (
            <Text style={[styles.cardDesc, { textAlign: align }]} numberOfLines={3}>
              {item.description}
            </Text>
          ) : null}
          {!item._id.startsWith('legacy-') ? (
            <View style={[styles.engageRow, { flexDirection: rowDir }]}>
              <Pressable
                onPress={() => handleLike(item)}
                style={[styles.likePill, { flexDirection: rowDir }]}
                accessibilityRole="button"
              >
                <Heart
                  size={14}
                  color={isLiked ? colors.danger : colors.textSecondary}
                  fill={isLiked ? colors.danger : 'none'}
                />
                <Text style={[styles.likeText, isLiked && { color: colors.danger }]}>{totalLikes}</Text>
              </Pressable>
              {Number(item.playsCount || 0) > 0 ? (
                <Text style={styles.playsText}>
                  {item.playsCount} {ar ? 'تشغيل' : 'plays'}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <IslamicHero
        title={teacherName}
        subtitle={
          teacher?.careerProfile?.headline
          || (isFemale
            ? (ar ? 'معلّمة قرآن كريم وتجويد معتمدة · قسم السيدات' : 'Certified Female Quran Tutor · Ladies Section')
            : (ar ? 'معلّم قرآن كريم وتجويد معتمد' : 'Certified Quran & Tajweed Tutor'))
        }
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
        rightSlot={
          <Pressable onPress={() => void handleShareProfile()} style={styles.heroIconBtn} accessibilityRole="button">
            <Share2 size={17} color={colors.goldBright} />
          </Pressable>
        }
      />

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.emerald} />
          <Text style={styles.loadingText}>{t.common.loading}</Text>
        </View>
      ) : error || !teacher ? (
        <View style={styles.centerBox}>
          <StateView
            mode="error"
            title={t.brandShort}
            description={error || (ar ? 'تعذّر فتح ملف المعلم.' : 'Could not open profile.')}
            actionLabel={t.common.retry}
            onAction={() => void loadAll(false)}
          />
        </View>
      ) : (
        <>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadAll(true)} tintColor={colors.emerald} />}
          >
            {/* 1. Sovereign Identity & Trust Proof Strip */}
            <View style={styles.identityCard}>
              <View style={[styles.identityTop, { flexDirection: rowDir }]}>
                <TeacherAvatar uri={safePhotoUrl} name={teacherName} size={64} />
                <View style={styles.flex}>
                  <View style={[styles.nameLine, { flexDirection: rowDir }]}>
                    <Text style={[styles.identityName, { textAlign: align }]} numberOfLines={2}>
                      {teacherName}
                    </Text>
                    {teacher.isVerified ? <UserCheck size={16} color={colors.emerald} /> : null}
                  </View>
                  {careerProfile?.headline ? (
                    <Text style={[styles.identityHeadline, { textAlign: align }]} numberOfLines={2}>
                      {careerProfile.headline}
                    </Text>
                  ) : null}
                  <View style={[styles.pillsWrap, { flexDirection: rowDir }]}>
                    <View style={styles.goldChip}>
                      <Star size={12} color={colors.goldDark} fill={colors.gold} />
                      <Text style={styles.goldChipText}>
                        {Number(teacher.rating?.average || 5).toFixed(1)}
                        {teacher.rating?.count ? ` (${teacher.rating.count})` : ''}
                      </Text>
                    </View>
                    {teacher.personalInfo?.country ? (
                      <View style={styles.metaChip}>
                        <Globe size={11} color={colors.emerald} />
                        <Text style={styles.metaChipText}>{teacher.personalInfo.country}</Text>
                      </View>
                    ) : null}
                    {Number(teacher.quranInfo?.teachingExperience || 0) > 0 ? (
                      <View style={styles.metaChip}>
                        <Clock size={11} color={colors.emerald} />
                        <Text style={styles.metaChipText}>
                          {teacher.quranInfo?.teachingExperience} {ar ? 'سنوات خبرة' : 'yrs'}
                        </Text>
                      </View>
                    ) : null}
                    {ijazatDisplayCount > 0 || teacher.quranInfo?.ijazaType ? (
                      <View style={styles.metaChip}>
                        <Award size={11} color={colors.emerald} />
                        <Text style={styles.metaChipText}>
                          {ijazatDisplayCount > 0
                            ? `${ijazatDisplayCount} ${ar ? 'إجازة' : 'Ijazah'}`
                            : (ar ? 'مجاز بالسند' : 'Sanad')}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </View>

            {/* 2. Above-the-Fold 5-Second Signature Clip (Instant Play!) */}
            {signatureClip ? renderInlineMediaCard(signatureClip, true) : null}

            {/* 3. Clean 4-Tab Bar */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.tabRow, { flexDirection: rowDir }]}
            >
              {tabs.map((tb) => {
                const active = activeTab === tb.key;
                return (
                  <Pressable
                    key={tb.key}
                    onPress={() => setActiveTab(tb.key)}
                    style={[styles.tabPill, active && styles.tabPillActive]}
                  >
                    <Text style={[styles.tabPillText, active && styles.tabPillTextActive]}>
                      {tb.label}
                      {tb.count !== undefined && tb.count > 0 ? ` (${tb.count})` : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* 4. Tab Content */}
            {activeTab === 'media' ? (
              <View style={styles.stack}>
                {collections.length > 0 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.colScroll}>
                    <Pressable
                      onPress={() => setSelectedCollection('')}
                      style={[styles.colChip, !selectedCollection && styles.colChipActive]}
                    >
                      <FolderOpen size={12} color={colors.goldDark} />
                      <Text style={styles.colChipText}>{ar ? 'كل السلاسل' : 'All Series'}</Text>
                    </Pressable>
                    {collections.map((col) => (
                      <Pressable
                        key={col}
                        onPress={() => setSelectedCollection(selectedCollection === col ? '' : col)}
                        style={[styles.colChip, selectedCollection === col && styles.colChipActive]}
                      >
                        <Text style={styles.colChipText}>{col}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : null}

                {filteredMediaItems.length === 0 && !signatureClip ? (
                  <View style={styles.emptyBox}>
                    <BookOpen size={24} color={colors.emerald} />
                    <Text style={styles.emptyText}>
                      {ar ? 'يمكنك حجز حصة تقييم مجانية مباشرة للاستماع إلى المعلم والتعرّف على أسلوبه.' : 'Book a free assessment lesson directly to meet this tutor.'}
                    </Text>
                  </View>
                ) : (
                  filteredMediaItems.map((item) => renderInlineMediaCard(item, false))
                )}
              </View>
            ) : activeTab === 'posts' ? (
              <View style={styles.stack}>
                {postAndPhotoItems.map((item) => {
                  const isExpanded = Boolean(expandedPostIds[item._id]);
                  const isLong = String(item.description || '').length > 220;
                  const galleryUrls = Array.isArray(item.galleryImages) && item.galleryImages.length > 0
                    ? item.galleryImages.map((g) => resolveAbsoluteUrl(g.url)).filter(Boolean)
                    : (item.mediaKind === 'image' && item.mediaUrl ? [resolveAbsoluteUrl(item.mediaUrl)] : []);
                  const isLiked = Boolean(likedIds[item._id]);
                  const totalLikes = Number(item.likesCount || 0) + (likeDelta[item._id] || 0);

                  return (
                    <View key={item._id} style={styles.postCard}>
                      <View style={[styles.postTopRow, { flexDirection: rowDir }]}>
                        <View style={[styles.postTypeBadge, { flexDirection: rowDir }]}>
                          {item.type === 'photo_post' ? (
                            <ImageIcon size={12} color={colors.emeraldDark} />
                          ) : item.type === 'credential_post' ? (
                            <Award size={12} color={colors.goldDark} />
                          ) : (
                            <FileText size={12} color={colors.emeraldDark} />
                          )}
                          <Text style={styles.postTypeText}>
                            {item.type === 'photo_post'
                              ? (ar ? 'ألبوم صور' : 'Photo Album')
                              : item.type === 'credential_post'
                                ? (ar ? 'إجازة وشهادة' : 'Credential')
                                : (ar ? 'منشور وفائدة علمية' : 'Scholarly Post')}
                          </Text>
                        </View>
                        {item.collectionName ? (
                          <Text style={styles.postCollection}>📁 {item.collectionName}</Text>
                        ) : null}
                      </View>

                      <Text style={[styles.postTitle, { textAlign: align }]}>{item.title}</Text>

                      {item.description ? (
                        <View style={{ gap: 4 }}>
                          <Text
                            style={[styles.postBody, { textAlign: align }]}
                            numberOfLines={!isExpanded && isLong ? 5 : undefined}
                          >
                            {item.description}
                          </Text>
                          {isLong ? (
                            <Pressable
                              onPress={() =>
                                setExpandedPostIds((prev) => ({ ...prev, [item._id]: !prev[item._id] }))
                              }
                            >
                              <Text style={[styles.readMoreText, { textAlign: align }]}>
                                {isExpanded ? (ar ? 'عرض أقل' : 'Show less') : (ar ? 'اقرأ المنشور كاملًا' : 'Read full post')}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}

                      {galleryUrls.length > 0 ? (
                        <View style={[styles.albumGrid, { flexDirection: rowDir }]}>
                          {galleryUrls.map((imgUri, idx) => (
                            <Pressable
                              key={`${item._id}-g-${idx}`}
                              onPress={() => setLightbox({ images: galleryUrls, index: idx, title: item.title })}
                              style={[styles.albumCell, galleryUrls.length === 1 && styles.albumCellFull]}
                            >
                              <Image source={{ uri: imgUri }} style={styles.albumImg} resizeMode="cover" />
                            </Pressable>
                          ))}
                        </View>
                      ) : null}

                      <View style={[styles.engageRow, { flexDirection: rowDir }]}>
                        <Pressable onPress={() => handleLike(item)} style={[styles.likePill, { flexDirection: rowDir }]}>
                          <Heart
                            size={14}
                            color={isLiked ? colors.danger : colors.textSecondary}
                            fill={isLiked ? colors.danger : 'none'}
                          />
                          <Text style={[styles.likeText, isLiked && { color: colors.danger }]}>{totalLikes}</Text>
                        </Pressable>
                        {item.publishedAt ? (
                          <Text style={styles.playsText}>
                            {new Date(item.publishedAt).toLocaleDateString(ar ? 'ar-EG' : 'en-US')}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : activeTab === 'about' ? (
              <View style={styles.stack}>
                {/* Teacher Public Bio (Strictly what the tutor wrote for students) */}
                <View style={styles.postCard}>
                  <Text style={[styles.postTitle, { textAlign: align }]}>
                    {ar ? 'النبذة التعريفية' : 'About the Tutor'}
                  </Text>
                  <Text style={[styles.postBody, { textAlign: align }]}>
                    {teacher.user?.bio
                      || (ar
                        ? 'معلّم معتمد في أكاديمية وَحْيٌ وَنَمَاء لتعليم القرآن الكريم والتجويد بخطة متدرّجة تراعي عمر الطالب ووقته.'
                        : 'Certified tutor at Wahy Wa Namaa Academy teaching Quran memorization and Tajweed with structured plans.')}
                  </Text>
                </View>

                {/* Teaching Philosophy Quote */}
                {careerProfile?.teachingPhilosophy ? (
                  <View style={styles.philosophyCard}>
                    <Text style={[styles.philosophyLabel, { textAlign: align }]}>
                      {ar ? 'منهجية المعلّم في التدريس' : 'Teaching Philosophy'}
                    </Text>
                    <Text style={[styles.philosophyBody, { textAlign: align }]}>
                      “{careerProfile.teachingPhilosophy}”
                    </Text>
                  </View>
                ) : null}

                {/* Verified Ijazah & Sanad Vault */}
                {careerIjazahVault.length > 0 ? (
                  <View style={styles.stack}>
                    <View style={[styles.postTopRow, { flexDirection: rowDir }]}>
                      <View style={[styles.inlineRow, { flexDirection: rowDir }]}>
                        <Award size={18} color={colors.goldDark} />
                        <Text style={[styles.sanadTitle, { textAlign: align }]}>
                          {ar ? 'خزانة الإجازات والأسانيد الموثّقة' : 'Verified Ijazah & Sanad Vault'}
                        </Text>
                      </View>
                    </View>
                    {careerIjazahVault.map((ij, idx) => {
                      const certUri = resolveAbsoluteUrl(ij.certificateUrl);
                      return (
                        <View key={`${ij.riwayah}-${idx}`} style={styles.sanadCard}>
                          <View style={[styles.postTopRow, { flexDirection: rowDir }]}>
                            <View style={[styles.verifiedPill, { flexDirection: rowDir }]}>
                              <ShieldCheck size={12} color={colors.goldDark} />
                              <Text style={styles.verifiedPillText}>
                                {ij.verifiedByAdmin
                                  ? (ar ? 'إجازة موثّقة من الإدارة' : 'Admin Verified')
                                  : (ar ? 'إجازة بالسند' : 'Sanad Ijazah')}
                              </Text>
                            </View>
                            {ij.year ? <Text style={styles.postCollection}>{ij.year}</Text> : null}
                          </View>
                          <Text style={[styles.postTitle, { textAlign: align }]}>{ij.riwayah}</Text>
                          <Text style={[styles.metaBio, { textAlign: align }]}>
                            {ar ? `المُجيز: ${ij.sheikhName}` : `Certifying Sheikh: ${ij.sheikhName}`}
                          </Text>
                          {ij.sanadSummary ? (
                            <Text style={[styles.cardDesc, { textAlign: align }]}>{ij.sanadSummary}</Text>
                          ) : null}
                          {certUri ? (
                            <Pressable
                              onPress={() =>
                                setLightbox({
                                  images: [certUri],
                                  index: 0,
                                  title: `${ij.riwayah} — ${ij.sheikhName}`,
                                })
                              }
                              style={[styles.viewCertBtn, { flexDirection: rowDir }]}
                              accessibilityRole="button"
                            >
                              <Eye size={14} color={colors.emeraldDark} />
                              <Text style={styles.viewCertBtnText}>
                                {ar ? 'عرض صورة الإجازة الموثّقة' : 'View Verified Certificate'}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : teacher.quranInfo?.ijazaType || teacher.quranInfo?.sanad ? (
                  <View style={styles.sanadCard}>
                    <View style={[styles.postTopRow, { flexDirection: rowDir }]}>
                      <Award size={18} color={colors.goldDark} />
                      <Text style={[styles.sanadTitle, { textAlign: align }]}>
                        {ar ? 'الإجازات والسند القرآني' : 'Ijazah & Quranic Sanad'}
                      </Text>
                    </View>
                    {teacher.quranInfo?.ijazaType ? (
                      <Text style={[styles.postBody, { textAlign: align }]}>{teacher.quranInfo.ijazaType}</Text>
                    ) : null}
                    {teacher.quranInfo?.sanad ? (
                      <Text style={[styles.cardDesc, { textAlign: align }]}>{teacher.quranInfo.sanad}</Text>
                    ) : null}
                  </View>
                ) : null}

                {/* Verified Ijazah Certificate Images Gallery */}
                {extraIjazahImages.length > 0 ? (
                  <View style={styles.sanadCard}>
                    <View style={[styles.postTopRow, { flexDirection: rowDir }]}>
                      <View style={[styles.inlineRow, { flexDirection: rowDir }]}>
                        <Award size={18} color={colors.goldDark} />
                        <Text style={[styles.sanadTitle, { textAlign: align }]}>
                          {ar ? 'صور الإجازات الموثّقة' : 'Verified Ijazah Certificates'}
                        </Text>
                      </View>
                    </View>
                    <View style={[styles.albumGrid, { flexDirection: rowDir }]}>
                      {extraIjazahImages.map((imgUri, idx) => (
                        <Pressable
                          key={`ijazah-img-${idx}`}
                          onPress={() =>
                            setLightbox({
                              images: extraIjazahImages,
                              index: idx,
                              title: ar ? 'صور الإجازات الموثّقة' : 'Verified Ijazah Certificates',
                            })
                          }
                          style={[styles.albumCell, extraIjazahImages.length === 1 && styles.albumCellFull]}
                          accessibilityRole="button"
                        >
                          <Image source={{ uri: imgUri }} style={styles.albumImg} resizeMode="cover" />
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.stack}>
                {reviews.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Star size={24} color={colors.gold} />
                    <Text style={styles.emptyText}>
                      {ar ? 'كن أول من يجرّب حصة مجانية مع هذا المعلّم ويشارك رأيه!' : 'Be the first to try a free lesson with this tutor!'}
                    </Text>
                  </View>
                ) : (
                  reviews.map((rev, idx) => (
                    <View key={rev._id || String(idx)} style={styles.postCard}>
                      <View style={[styles.postTopRow, { flexDirection: rowDir }]}>
                        <Text style={styles.reviewAuthor}>
                          {rev.studentName || rev.student?.name || (ar ? 'طالب بالأكاديمية' : 'Academy Student')}
                        </Text>
                        <View style={styles.goldChip}>
                          <Star size={11} color={colors.goldDark} fill={colors.gold} />
                          <Text style={styles.goldChipText}>{Number(rev.rating || 5).toFixed(1)}</Text>
                        </View>
                      </View>
                      {rev.comment ? (
                        <Text style={[styles.postBody, { textAlign: align }]}>{rev.comment}</Text>
                      ) : null}
                    </View>
                  ))
                )}
              </View>
            )}
          </ScrollView>

          {/* 5. Always-Visible Sticky Booking Footer */}
          <View style={styles.stickyFooter}>
            {nextSlotIso ? (
              <View style={[styles.nextSlotStrip, { flexDirection: rowDir }]}>
                <CalendarClock size={14} color={colors.emeraldDark} />
                <Text style={styles.nextSlotText}>
                  {ar
                    ? `أقرب موعد متاح: ${formatSlotShort(nextSlotIso, locale)}`
                    : `Next available slot: ${formatSlotShort(nextSlotIso, locale)}`}
                </Text>
              </View>
            ) : null}
            <PrimaryButton
              label={ar ? `احجز حصّة تجريبية مجانية مع ${teacherName.split(' ')[0]}` : `Book Free Trial with ${teacherName.split(' ')[0]}`}
              variant="gold"
              onPress={handleBookNow}
            />
          </View>
        </>
      )}

      {/* Fullscreen Photo Album Zoom Lightbox */}
      <Modal visible={Boolean(lightbox)} transparent animationType="fade" onRequestClose={() => setLightbox(null)}>
        <View style={styles.lightboxBg}>
          <View style={[styles.lightboxHead, { flexDirection: rowDir }]}>
            <Text style={styles.lightboxTitle} numberOfLines={1}>
              {lightbox ? `${lightbox.title} (${lightbox.index + 1}/${lightbox.images.length})` : ''}
            </Text>
            <Pressable onPress={() => setLightbox(null)} style={styles.lightboxClose}>
              <X size={20} color={colors.white} />
            </Pressable>
          </View>
          {lightbox ? (
            <Image source={{ uri: lightbox.images[lightbox.index] }} style={styles.lightboxImg} resizeMode="contain" />
          ) : null}
          {lightbox && lightbox.images.length > 1 ? (
            <View style={[styles.lightboxNav, { flexDirection: rowDir }]}>
              <Pressable
                onPress={() =>
                  setLightbox((prev) =>
                    prev ? { ...prev, index: (prev.index - 1 + prev.images.length) % prev.images.length } : null
                  )
                }
                style={styles.lightboxBtn}
              >
                <Text style={styles.lightboxBtnText}>{ar ? 'السابق' : 'Prev'}</Text>
              </Pressable>
              <Pressable
                onPress={() =>
                  setLightbox((prev) =>
                    prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : null
                  )
                }
                style={styles.lightboxBtn}
              >
                <Text style={styles.lightboxBtnText}>{ar ? 'التالي' : 'Next'}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  flex: { flex: 1 },
  heroIconBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.4)',
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: { flex: 1, backgroundColor: colors.ivory, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  loadingText: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary },
  scrollContent: {
    flexGrow: 1,
    backgroundColor: colors.ivory,
    padding: spacing.lg,
    gap: spacing.md,
    paddingBottom: spacing.xxl,
  },
  identityCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderMint,
    padding: spacing.lg,
    ...shadows.card,
  },
  identityTop: { alignItems: 'center', gap: spacing.md },
  nameLine: { alignItems: 'center', gap: 6 },
  identityName: { fontSize: 18, fontFamily: fonts.extraBold, color: colors.emeraldDark, flexShrink: 1 },
  pillsWrap: { flexWrap: 'wrap', gap: 6, marginTop: 6 },
  goldChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.goldSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  goldChipText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.goldDark },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  metaChipText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  mediaCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    overflow: 'hidden',
    ...shadows.card,
  },
  mediaCardFeatured: {
    borderColor: colors.gold,
    borderWidth: 1.5,
  },
  featuredTagRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    backgroundColor: colors.goldSoft,
  },
  featuredPill: { alignItems: 'center', gap: 5 },
  featuredPillText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.goldDark },
  pinMini: { alignItems: 'center', gap: 4 },
  pinMiniText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  audioDeck: {
    backgroundColor: colors.emeraldDeep,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  audioTopRow: { alignItems: 'center', justifyContent: 'space-between' },
  audioTypeChip: {
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(212, 175, 107, 0.16)',
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  audioTypeText: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldBright },
  audioDur: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldBright },
  audioTitle: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.textInverse },
  audioMeta: { fontSize: 12, fontFamily: fonts.medium, color: 'rgba(249,245,236,0.82)' },
  audioPlayBtn: {
    marginTop: 4,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.goldBright,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
  },
  audioPlayText: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emeraldNight },
  videoWrap: { width: '100%', backgroundColor: colors.emeraldNight, alignItems: 'center' },
  videoActiveBox: { position: 'relative', width: '100%', minHeight: 220, backgroundColor: colors.emeraldNight },
  videoPlayer: { width: '100%', height: '100%' },
  videoTopActions: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  closeVideoPill: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(4,30,22,0.78)',
    borderWidth: 1,
    borderColor: 'rgba(212,175,107,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoPoster: {
    minHeight: 190,
    padding: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: colors.emeraldDeep,
  },
  videoPosterTop: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  playCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.goldBright,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  posterTitle: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.textInverse, textAlign: 'center' },
  posterSub: { fontSize: 11, fontFamily: fonts.medium, color: 'rgba(249,245,236,0.78)' },
  cardBody: { padding: spacing.md, gap: 6 },
  cardTitle: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.textPrimary },
  cardDesc: { fontSize: 12, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 19 },
  collectionBadge: {
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.goldSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  collectionBadgeText: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldDark },
  engageRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    marginTop: 4,
  },
  likePill: { alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 6 },
  likeText: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary },
  playsText: { fontSize: 11, fontFamily: fonts.medium, color: colors.textTertiary },
  tabRow: { gap: spacing.xs, paddingVertical: 2 },
  tabPill: {
    minHeight: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPillActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  tabPillText: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary },
  tabPillTextActive: { color: colors.textInverse },
  colScroll: { gap: 6, paddingBottom: 4 },
  colChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.white,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  colChipActive: { backgroundColor: colors.goldSoft, borderColor: colors.gold },
  colChipText: { fontSize: 11, fontFamily: fonts.bold, color: colors.textPrimary },
  stack: { gap: spacing.md },
  postCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  sanadCard: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.xl,
    borderWidth: 1.2,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sanadTitle: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.goldDark, flex: 1 },
  postTopRow: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  postTypeBadge: {
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  postTypeText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  postCollection: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldDark },
  postTitle: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  postBody: { fontSize: 13, fontFamily: fonts.regular, color: colors.textPrimary, lineHeight: 22 },
  metaBio: { fontSize: 12, fontFamily: fonts.bold, color: colors.emerald },
  readMoreText: { fontSize: 12, fontFamily: fonts.extraBold, color: colors.emerald },
  albumGrid: { flexWrap: 'wrap', gap: 6, marginTop: 4 },
  albumCell: { width: '48%', height: 132, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.cream },
  albumCellFull: { width: '100%', height: 210 },
  albumImg: { width: '100%', height: '100%' },
  reviewAuthor: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.textPrimary },
  emptyBox: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyText: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary, textAlign: 'center', lineHeight: 20 },
  stickyFooter: {
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: 8,
    ...shadows.elevated,
  },
  nextSlotStrip: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.pill,
    paddingVertical: 5,
    paddingHorizontal: 12,
  },
  nextSlotText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  lightboxBg: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    justifyContent: 'space-between',
    paddingVertical: 48,
    paddingHorizontal: spacing.lg,
  },
  lightboxHead: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  lightboxTitle: { flex: 1, color: colors.white, fontSize: 14, fontFamily: fonts.bold },
  lightboxClose: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  lightboxImg: { width: '100%', height: '72%' },
  lightboxNav: { justifyContent: 'center', gap: spacing.md },
  lightboxBtn: {
    minHeight: 42,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxBtnText: { color: colors.white, fontSize: 13, fontFamily: fonts.bold },
  identityHeadline: { fontSize: 12.5, fontFamily: fonts.bold, color: colors.emerald, marginTop: 2, marginBottom: 4 },
  philosophyCard: {
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderMint,
    padding: spacing.lg,
    gap: 6,
  },
  philosophyLabel: { fontSize: 11.5, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  philosophyBody: { fontSize: 13.5, fontFamily: fonts.semiBold, color: colors.textPrimary, lineHeight: 22 },
  inlineRow: { alignItems: 'center', gap: spacing.xs },
  verifiedPill: {
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.white,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.gold,
  },
  verifiedPillText: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldDark },
  viewCertBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 4,
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  viewCertBtnText: { fontSize: 12, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  timelineItem: {
    alignItems: 'flex-start',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.gold,
    borderWidth: 2,
    borderColor: colors.emerald,
    marginTop: 6,
  },
  timelineRole: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.textPrimary },
  awardsList: { gap: 8, marginTop: 4, marginBottom: 6 },
  awardItem: { alignItems: 'flex-start', gap: 8 },
});
