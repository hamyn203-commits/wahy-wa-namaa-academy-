import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Audio, ResizeMode, Video } from 'expo-av';
import {
  Headphones,
  Heart,
  Play,
  ShieldCheck,
  Square,
  Star,
  X,
} from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { api } from '../lib/api';
import { API_BASE_URL } from '../lib/config';
import { TeacherAvatar } from './TeacherAvatar';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';

interface DiscoverClipItem {
  _id: string;
  source: 'portfolio' | 'legacy';
  type: string;
  mediaKind: 'audio' | 'video';
  mediaUrl: string;
  title: string;
  surah?: string;
  riwayah?: string;
  playsCount?: number;
  likesCount?: number;
  teacher: {
    _id: string;
    slug?: string;
    name: string;
    gender: 'male' | 'female';
    isFemale: boolean;
    avatar?: string;
    headline?: string;
    ijazaType?: string;
    ratingAverage?: number;
    ratingCount?: number;
  };
}

type GenderFilter = 'all' | 'male' | 'female';

function resolveMediaUrl(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) return `${API_BASE_URL}${clean}`;
  return `${API_BASE_URL}/${clean}`;
}

export function ListenToTutorsStrip() {
  const router = useRouter();
  const { locale, isRTL } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [gender, setGender] = useState<GenderFilter>('all');
  const [clips, setClips] = useState<DiscoverClipItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [playingAudioId, setPlayingAudioId] = useState('');
  const [loadingAudioId, setLoadingAudioId] = useState('');
  const [playingVideoId, setPlayingVideoId] = useState('');
  const soundRef = useRef<Audio.Sound | null>(null);
  const videoRef = useRef<Video | null>(null);

  const stopAll = useCallback(async () => {
    if (soundRef.current) {
      await soundRef.current.stopAsync().catch(() => {});
      await soundRef.current.unloadAsync().catch(() => {});
      soundRef.current = null;
    }
    setPlayingAudioId('');
    setLoadingAudioId('');
    setPlayingVideoId('');
  }, []);

  useEffect(() => {
    return () => {
      void stopAll();
    };
  }, [stopAll]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void stopAll();
    const qs = gender === 'all' ? 'limit=8' : `gender=${encodeURIComponent(gender)}&limit=8`;
    api
      .get<{ clips?: DiscoverClipItem[] }>(`/api/teacher-portfolio/discover?${qs}`)
      .then((res) => {
        if (!active) return;
        setClips(Array.isArray(res?.clips) ? res.clips : []);
      })
      .catch(() => {
        if (active) setClips([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gender, stopAll]);

  const recordPlay = (clip: DiscoverClipItem) => {
    if (clip.source !== 'portfolio') return;
    void api
      .post(`/api/teacher-portfolio/public/${encodeURIComponent(clip._id)}/engage`, { action: 'play' })
      .catch(() => {});
  };

  const handleTogglePlay = async (clip: DiscoverClipItem) => {
    const absUrl = resolveMediaUrl(clip.mediaUrl);
    if (!absUrl) return;

    if (clip.mediaKind === 'video') {
      if (playingVideoId === clip._id) {
        setPlayingVideoId('');
        return;
      }
      await stopAll();
      setPlayingVideoId(clip._id);
      recordPlay(clip);
      return;
    }

    if (playingAudioId === clip._id) {
      await stopAll();
      return;
    }

    await stopAll();
    setLoadingAudioId(clip._id);
    try {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const { sound } = await Audio.Sound.createAsync(
        { uri: absUrl },
        { shouldPlay: true }
      );
      soundRef.current = sound;
      setPlayingAudioId(clip._id);
      recordPlay(clip);
      sound.setOnPlaybackStatusUpdate((st) => {
        if (st.isLoaded && st.didJustFinish) {
          setPlayingAudioId('');
          void sound.unloadAsync().catch(() => {});
          soundRef.current = null;
        }
      });
    } catch {
      setPlayingAudioId('');
    } finally {
      setLoadingAudioId('');
    }
  };

  if (!loading && clips.length === 0 && gender === 'all') {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={[styles.headerRow, { flexDirection: rowDir }]}>
        <View style={styles.flex}>
          <View style={[styles.kickerPill, { flexDirection: rowDir, alignSelf: isRTL ? 'flex-end' : 'flex-start' }]}>
            <Headphones size={12} color={colors.emeraldNight} />
            <Text style={styles.kickerText}>
              {ar ? 'استمع قبل أن تختار' : 'Listen before you choose'}
            </Text>
          </View>
          <Text style={[styles.heading, { textAlign: align }]}>
            {ar ? 'استمع لأصوات معلمينا المجازين' : 'Hear our certified tutors recite'}
          </Text>
        </View>
      </View>

      <View style={[styles.filterRow, { flexDirection: rowDir }]}>
        {(
          [
            { id: 'all', ar: 'الكل', en: 'All' },
            { id: 'male', ar: 'معلّمون', en: 'Men' },
            { id: 'female', ar: 'معلّمات', en: 'Ladies' },
          ] as const
        ).map((item) => {
          const active = gender === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => setGender(item.id)}
              style={[styles.filterChip, active && styles.filterChipActive]}
            >
              <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                {ar ? item.ar : item.en}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color={colors.goldBright} />
        </View>
      ) : clips.length === 0 ? (
        <Text style={[styles.emptyHint, { textAlign: align }]}>
          {ar ? 'لا توجد مقاطع في هذا القسم حالياً.' : 'No clips in this division yet.'}
        </Text>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.rail}
        >
          {clips.map((clip) => {
            const tutor = clip.teacher;
            const isFemale = Boolean(tutor?.isFemale);
            const safeAvatar = isFemale ? '' : resolveMediaUrl(tutor?.avatar);
            const isAudioPlaying = playingAudioId === clip._id;
            const isAudioLoading = loadingAudioId === clip._id;
            const isVideoPlaying = playingVideoId === clip._id;
            const isPlayingAny = isAudioPlaying || isVideoPlaying;
            const videoUri = resolveMediaUrl(clip.mediaUrl);

            return (
              <View key={clip._id} style={[styles.card, isPlayingAny && styles.cardActive]}>
                <View style={[styles.cardTop, { flexDirection: rowDir }]}>
                  <TeacherAvatar uri={safeAvatar} name={tutor.name} size={42} />
                  <View style={styles.flex}>
                    <Text style={[styles.tutorName, { textAlign: align }]} numberOfLines={1}>
                      {tutor.name}
                    </Text>
                    <View style={[styles.metaRow, { flexDirection: rowDir }]}>
                      {isFemale ? (
                        <View style={[styles.privRow, { flexDirection: rowDir }]}>
                          <ShieldCheck size={11} color={colors.goldBright} />
                          <Text style={styles.tutorSub} numberOfLines={1}>
                            {ar ? 'قسم السيدات' : 'Ladies'}
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.tutorSub} numberOfLines={1}>
                          {tutor.headline || tutor.ijazaType || (ar ? 'معلّم معتمد' : 'Certified Tutor')}
                        </Text>
                      )}
                      {Number(tutor.ratingAverage || 0) > 0 ? (
                        <View style={[styles.privRow, { flexDirection: rowDir }]}>
                          <Star size={10} color={colors.goldBright} fill={colors.goldBright} />
                          <Text style={styles.ratingText}>{Number(tutor.ratingAverage).toFixed(1)}</Text>
                        </View>
                      ) : null}
                    </View>
                  </View>

                  <Pressable
                    onPress={() => void handleTogglePlay(clip)}
                    style={[styles.playBtn, isPlayingAny && styles.playBtnActive]}
                    accessibilityRole="button"
                    accessibilityLabel={ar ? 'تشغيل التلاوة' : 'Play recitation'}
                  >
                    {isAudioLoading ? (
                      <ActivityIndicator size="small" color={colors.emeraldNight} />
                    ) : isPlayingAny ? (
                      <Square size={13} color={colors.emeraldNight} fill={colors.emeraldNight} />
                    ) : (
                      <Play size={14} color={colors.emeraldNight} fill={colors.emeraldNight} />
                    )}
                  </Pressable>
                </View>

                <View style={[styles.clipLine, { flexDirection: rowDir }]}>
                  <Text style={[styles.clipTitle, { textAlign: align }]} numberOfLines={1}>
                    {clip.surah || clip.title}
                  </Text>
                  {Number(clip.likesCount || 0) > 0 ? (
                    <View style={[styles.privRow, { flexDirection: rowDir }]}>
                      <Heart size={11} color={colors.goldBright} />
                      <Text style={styles.ratingText}>{clip.likesCount}</Text>
                    </View>
                  ) : null}
                </View>

                {isVideoPlaying && videoUri ? (
                  <View style={styles.videoBox}>
                    <Video
                      ref={videoRef}
                      source={{ uri: videoUri }}
                      style={styles.video}
                      useNativeControls
                      resizeMode={ResizeMode.CONTAIN}
                      shouldPlay
                    />
                    <Pressable onPress={() => setPlayingVideoId('')} style={styles.videoClose}>
                      <X size={13} color={colors.white} />
                    </Pressable>
                  </View>
                ) : null}

                <View style={[styles.actionsRow, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() => {
                      void stopAll();
                      router.push(`/teacher/${encodeURIComponent(tutor._id)}` as never);
                    }}
                    style={styles.profileBtn}
                  >
                    <Text style={styles.profileBtnText}>{ar ? 'عرض الملف' : 'Profile'}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      void stopAll();
                      router.push({
                        pathname: '/teachers',
                        params: { tab: 'trial', teacherId: tutor._id },
                      });
                    }}
                    style={styles.bookBtn}
                  >
                    <Text style={styles.bookBtnText}>{ar ? 'احجز مجاناً' : 'Free Trial'}</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: radius.xl,
    backgroundColor: colors.emeraldDeep,
    borderWidth: 1.5,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.elevated,
  },
  flex: { flex: 1 },
  headerRow: { alignItems: 'center', gap: spacing.sm },
  kickerPill: {
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.goldBright,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginBottom: 6,
  },
  kickerText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.emeraldNight },
  heading: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.ivory },
  filterRow: { gap: 6 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  filterChipActive: {
    backgroundColor: colors.goldBright,
    borderColor: colors.goldBright,
  },
  filterChipText: { fontSize: 11.5, fontFamily: fonts.bold, color: colors.mint },
  filterChipTextActive: { color: colors.emeraldNight },
  loadingBox: { paddingVertical: spacing.lg, alignItems: 'center' },
  emptyHint: { fontSize: 12.5, fontFamily: fonts.medium, color: colors.mint },
  rail: { gap: spacing.sm, paddingVertical: 2 },
  card: {
    width: 266,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(4, 30, 22, 0.72)',
    padding: spacing.md,
    gap: 10,
  },
  cardActive: { borderColor: colors.goldBright },
  cardTop: { alignItems: 'center', gap: 10 },
  tutorName: { fontSize: 13.5, fontFamily: fonts.extraBold, color: colors.ivory },
  metaRow: { alignItems: 'center', gap: 8, marginTop: 2 },
  privRow: { alignItems: 'center', gap: 3 },
  tutorSub: { fontSize: 11, fontFamily: fonts.medium, color: colors.mint, flexShrink: 1 },
  ratingText: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldBright },
  playBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.goldBright,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnActive: { backgroundColor: colors.ivory },
  clipLine: { alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  clipTitle: { flex: 1, fontSize: 12, fontFamily: fonts.bold, color: colors.goldBright },
  videoBox: {
    position: 'relative',
    width: '100%',
    height: 152,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  video: { width: '100%', height: '100%' },
  videoClose: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsRow: {
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  profileBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
  },
  profileBtnText: { fontSize: 11.5, fontFamily: fonts.bold, color: colors.ivory },
  bookBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.goldBright,
    alignItems: 'center',
  },
  bookBtnText: { fontSize: 11.5, fontFamily: fonts.extraBold, color: colors.emeraldNight },
});
