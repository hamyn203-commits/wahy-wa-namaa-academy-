import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { ResizeMode, Video } from 'expo-av';
import { AlertTriangle, Camera, CheckCircle2, Clock, Film, Play, Send, Share2, ShieldCheck, Sparkles, Star, Trash2, X } from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { API_BASE_URL, SITE_URL } from '../src/lib/config';
import { buildProfileChangePayload, computeProfileCompleteness, hydrateTeacherProfileForm } from '../src/lib/contracts';
import { uploadTeacherProfilePhotoDirect, uploadTeacherPublicVideoDirect } from '../src/lib/directUpload';
import { TeacherProfileChangeRequest, TeacherProfileData } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonDashboard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

type VideoKind = 'introductionVideo' | 'recitationVideo' | 'teachingMethodVideo';

export default function TeacherProfileScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [teacher, setTeacher] = useState<TeacherProfileData | null>(null);
  const [changeReq, setChangeReq] = useState<TeacherProfileChangeRequest | null>(null);
  const [fullName, setFullName] = useState('');
  const [city, setCity] = useState('');
  const [university, setUniversity] = useState('');
  const [faculty, setFaculty] = useState('');
  const [qualification, setQualification] = useState('');
  const [experience, setExperience] = useState('0');
  const [ijazat, setIjazat] = useState('0');
  const [bio, setBio] = useState('');
  const [pickedPhoto, setPickedPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [pickedVideos, setPickedVideos] = useState<Partial<Record<VideoKind, ImagePicker.ImagePickerAsset>>>({});
  const [previewVideo, setPreviewVideo] = useState<{ title: string; uri: string } | null>(null);
  const previewVideoRef = useRef<Video | null>(null);

  const loadProfile = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [profRes, reqRes] = await Promise.all([
        api.get<{ teacher?: TeacherProfileData }>('/api/teachers/dashboard/profile', { auth: true }),
        api.get<{ request?: TeacherProfileChangeRequest | null }>('/api/teachers/dashboard/profile-change', { auth: true }),
      ]);
      const td = profRes.teacher || null;
      setTeacher(td);
      const hydrated = hydrateTeacherProfileForm(td, user?.name || '', user?.bio || '');
      setFullName(hydrated.fullName);
      setCity(hydrated.city);
      setUniversity(hydrated.university);
      setFaculty(hydrated.faculty);
      setQualification(hydrated.qualification);
      setExperience(hydrated.experience);
      setIjazat(hydrated.ijazat);
      setBio(hydrated.bio);
      setChangeReq(reqRes.request || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric, user?.bio, user?.name]);

  useEffect(() => {
    void loadProfile(false);
  }, [loadProfile]);

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'يرجى السماح بصلاحية معرض الصور.' : 'Please grant photo library permission.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.[0]) {
      setPickedPhoto(result.assets[0]);
    }
  };

  const pickVideo = async (kind: VideoKind) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        locale === 'ar' ? 'يرجى السماح بصلاحية معرض الوسائط.' : 'Please grant media library permission.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      quality: 0.8,
    });
    if (!result.canceled && result.assets?.[0]) {
      setPickedVideos((prev) => ({ ...prev, [kind]: result.assets[0] }));
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const ownerId = String(user?._id || user?.id || '');
      const media: Record<string, unknown> = {};

      if (pickedPhoto?.uri) {
        media.profilePhoto = await uploadTeacherProfilePhotoDirect({
          uri: pickedPhoto.uri,
          ownerId,
          fileName: pickedPhoto.fileName,
          mimeType: pickedPhoto.mimeType,
          fileSize: pickedPhoto.fileSize,
        });
      }

      for (const kind of ['introductionVideo', 'recitationVideo', 'teachingMethodVideo'] as const) {
        const asset = pickedVideos[kind];
        if (asset?.uri) {
          media[kind] = await uploadTeacherPublicVideoDirect({
            uri: asset.uri,
            ownerId,
            fileName: asset.fileName,
            mimeType: asset.mimeType,
            fileSize: asset.fileSize,
          });
        }
      }

      const payload = buildProfileChangePayload(
        { fullName, city, university, faculty, qualification, experience, ijazat, bio },
        media
      );

      await api.post('/api/teachers/dashboard/profile-change', payload, { auth: true });
      setPickedPhoto(null);
      setPickedVideos({});
      await loadProfile(true);
      Alert.alert(
        locale === 'ar' ? 'تم الإرسال' : 'Submitted',
        locale === 'ar'
          ? 'تم إرسال طلب تعديل الملف العام للإدارة للمراجعة.'
          : 'Your public profile update request has been sent for admin review.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const [withdrawingReq, setWithdrawingReq] = useState(false);

  const handleWithdrawPending = () => {
    Alert.alert(
      locale === 'ar' ? 'سحب طلب التعديل المعلّق؟' : 'Withdraw Pending Request?',
      locale === 'ar'
        ? 'سيتم إلغاء الطلب المعلّق وفتح النموذج لتعديل بياناتك وإرسال طلب جديد.'
        : 'This cancels your pending review request so you can edit and resubmit.',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: locale === 'ar' ? 'سحب الطلب' : 'Withdraw',
          style: 'destructive',
          onPress: () => {
            if (withdrawingReq) return;
            setWithdrawingReq(true);
            void api
              .delete('/api/teachers/dashboard/profile-change/pending', { auth: true })
              .then(async () => {
                setChangeReq(null);
                await loadProfile(true);
              })
              .catch((err) => {
                Alert.alert(
                  t.common.errorTitle,
                  err instanceof Error ? err.message : t.common.errorGeneric
                );
              })
              .finally(() => setWithdrawingReq(false));
          },
        },
      ]
    );
  };

  const completeness = computeProfileCompleteness(teacher, bio);
  const hasPending = changeReq?.status === 'pending';
  const adminNote = String(changeReq?.adminNote || changeReq?.reviewNote || '').trim();
  const inputStyle = [
    styles.input,
    {
      textAlign: align as 'left' | 'right',
      backgroundColor: palette.surfaceAlt,
      borderColor: palette.border,
      color: palette.text,
    },
  ];
  const videoLabels: Array<{ kind: VideoKind; ar: string; en: string }> = [
    { kind: 'introductionVideo', ar: 'فيديو تعريفي', en: 'Intro Video' },
    { kind: 'recitationVideo', ar: 'فيديو تلاوة', en: 'Recitation Video' },
    { kind: 'teachingMethodVideo', ar: 'فيديو أسلوب التدريس', en: 'Teaching Method Video' },
  ];

  const rawEmail = String(teacher?.user?.email || user?.email || '').trim();
  const displayEmail = rawEmail && !rawEmail.endsWith('@phone.wahywanamaa.local') ? rawEmail : '—';
  const isFemaleTeacher = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
  const shareableProfileUrl = teacher?.slug
    ? `${SITE_URL}/${locale}/t/${encodeURIComponent(teacher.slug)}`
    : teacher?._id
      ? `${SITE_URL}/${locale}/teachers/${encodeURIComponent(teacher._id)}`
      : '';

  const openInlineVideo = (titleLabel: string, rawUrl: string) => {
    const clean = String(rawUrl || '').trim();
    if (!clean) return;
    const absUri = /^https?:\/\//i.test(clean)
      ? clean
      : clean.startsWith('/')
        ? `${API_BASE_URL}${clean}`
        : `${API_BASE_URL}/${clean}`;
    setPreviewVideo({ title: titleLabel, uri: absUri });
  };

  const sharePublicProfile = async () => {
    if (!shareableProfileUrl) return;
    const msg = locale === 'ar'
      ? `تعرّف على ملفي وتلاواتي في أكاديمية وَحْيٌ وَنَمَاء واحجز حصتك التجريبية المجانية:\n${shareableProfileUrl}`
      : `Explore my Quran profile & recitations on Wahy Wa Namaa Academy and book a free trial:\n${shareableProfileUrl}`;
    await Share.share({ message: msg, url: shareableProfileUrl }).catch(() => {});
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={t.profile.title}
        subtitle={t.profile.subtitle}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadProfile(true)} tintColor={palette.emerald} />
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
              onAction={() => void loadProfile(false)}
            />
          ) : (
            <>
              {/* Living Portfolio Studio & Share Shortcut Card */}
              {teacher ? (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.emerald }]}>
                  <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                    <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6, flex: 1 }}>
                      <Film size={17} color={palette.emerald} />
                      <Text style={[styles.sectionTitle, { color: palette.text }]}>
                        {locale === 'ar' ? 'معرض أعمالي الحيّ (التلاوات والفيديوهات)' : 'Living Portfolio Studio'}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.metaLine, { textAlign: align, color: palette.textSecondary }]}>
                    {locale === 'ar'
                      ? `ارفع حتى 50 تلاوة صوتية أو فيديو (بموافقة الإدارة) وشارك رابطك الخاص · منشور: ${teacher.portfolioCounts?.approved ?? 0} · قيد المراجعة: ${teacher.portfolioCounts?.pending ?? 0}`
                      : `Upload up to 50 recitations or lesson clips (admin-reviewed) & share your short link · Live: ${teacher.portfolioCounts?.approved ?? 0} · Pending: ${teacher.portfolioCounts?.pending ?? 0}`}
                  </Text>
                  <View style={[styles.twoCol, { flexDirection: rowDir, marginTop: 4 }]}>
                    <View style={styles.flex}>
                      <PrimaryButton
                        label={locale === 'ar' ? 'فتح معرض أعمالي' : 'Open Portfolio'}
                        onPress={() => router.push('/portfolio')}
                        icon={<Film size={15} color={colors.textInverse} />}
                      />
                    </View>
                    {shareableProfileUrl ? (
                      <View style={styles.flex}>
                        <PrimaryButton
                          label={locale === 'ar' ? 'مشاركة ملفي' : 'Share Link'}
                          variant="secondary"
                          onPress={() => void sharePublicProfile()}
                          icon={<Share2 size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                        />
                      </View>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {/* Current Verified Profile Overview + Photo & Video Previews */}
              {teacher ? (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                    <View style={{ flexDirection: rowDir, alignItems: 'center', gap: spacing.sm, flex: 1 }}>
                      {teacher.media?.profilePhoto && teacher.media.profilePhoto !== 'not-provided' ? (
                        <Image
                          source={{ uri: teacher.media.profilePhoto }}
                          style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: palette.surfaceAlt }}
                        />
                      ) : null}
                      <Text style={[styles.sectionTitle, { color: palette.text, flex: 1 }]} numberOfLines={1}>
                        {teacher.personalInfo?.fullName || user?.name || ''}
                      </Text>
                    </View>
                    <View style={[styles.ratingPill, { backgroundColor: palette.goldSoft, flexDirection: rowDir }]}>
                      <Star size={13} color={palette.gold} fill={palette.gold} />
                      <Text style={[styles.ratingText, { color: isDark ? palette.gold : colors.goldDark }]}>
                        {Number(teacher.rating?.average || 0).toFixed(1)} ({teacher.rating?.count || 0})
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.metaLine, { textAlign: align, color: palette.textSecondary }]}>
                    {displayEmail} • {teacher.personalInfo?.phone || user?.phone || '—'}
                  </Text>
                  <Text style={[styles.metaLine, { textAlign: align, color: palette.textSecondary }]}>
                    {[teacher.personalInfo?.country, teacher.personalInfo?.city, teacher.academicInfo?.specialization]
                      .filter(Boolean)
                      .join(' • ') || t.common.unspecified}
                  </Text>

                  {videoLabels.some((v) => teacher.media?.[v.kind] && teacher.media?.[v.kind] !== 'not-provided') ? (
                    <View style={{ flexDirection: rowDir, flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                      {videoLabels.map((v) => {
                        const url = teacher.media?.[v.kind];
                        if (!url || url === 'not-provided') return null;
                        return (
                          <Pressable
                            key={v.kind}
                            onPress={() => openInlineVideo(locale === 'ar' ? v.ar : v.en, url)}
                            style={{
                              flexDirection: rowDir,
                              alignItems: 'center',
                              gap: 4,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: radius.pill,
                              backgroundColor: palette.emeraldSoft,
                            }}
                          >
                            <Play size={12} color={palette.emerald} />
                            <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: palette.emerald }}>
                              {locale === 'ar' ? `معاينة: ${v.ar}` : `Preview: ${v.en}`}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* Profile Completeness & Conversion Coach */}
              {teacher ? (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                    <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                      <Sparkles size={16} color={palette.gold} />
                      <Text style={[styles.sectionTitle, { color: palette.text }]}>
                        {locale === 'ar' ? 'مدرّب اكتمال الملف والتحويل' : 'Profile Conversion Coach'}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 15, fontFamily: fonts.extraBold, color: completeness.score >= 85 ? palette.emerald : palette.gold }}>
                      {completeness.score}%
                    </Text>
                  </View>
                  <View style={{ height: 8, borderRadius: radius.pill, backgroundColor: palette.surfaceAlt, overflow: 'hidden' }}>
                    <View
                      style={{
                        height: '100%',
                        width: `${Math.max(6, completeness.score)}%`,
                        backgroundColor: completeness.score >= 85 ? colors.emerald : colors.gold,
                        borderRadius: radius.pill,
                      }}
                    />
                  </View>
                  {completeness.missingTips.length === 0 ? (
                    <Text style={[styles.metaLine, { textAlign: align, color: palette.emerald }]}>
                      {locale === 'ar'
                        ? '🌟 ملفك مكتمل 100% وجاهز لأعلى معدل حجز للحصص التجريبية!'
                        : '🌟 Your profile is 100% complete and optimized for trial bookings!'}
                    </Text>
                  ) : (
                    completeness.missingTips.slice(0, 3).map((tip) => (
                      <Text key={tip.key} style={[styles.metaLine, { textAlign: align, color: palette.textSecondary }]}>
                        • {locale === 'ar' ? tip.ar : tip.en} (+{tip.weight}%)
                      </Text>
                    ))
                  )}
                </View>
              ) : null}

              {/* Edit Request Form */}
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                  {t.profile.editTitle}
                </Text>

                {changeReq ? (
                  <View
                    style={[
                      styles.statusBanner,
                      {
                        flexDirection: rowDir,
                        backgroundColor:
                          changeReq.status === 'approved'
                            ? palette.emeraldSoft
                            : changeReq.status === 'rejected'
                              ? (isDark ? '#3A1717' : colors.dangerSoft)
                              : (isDark ? '#332710' : colors.warningSoft),
                      },
                    ]}
                  >
                    {changeReq.status === 'approved' ? (
                      <CheckCircle2 size={18} color={palette.emerald} />
                    ) : changeReq.status === 'rejected' ? (
                      <AlertTriangle size={18} color={colors.danger} />
                    ) : (
                      <Clock size={18} color={isDark ? palette.gold : colors.warning} />
                    )}
                    <View style={styles.flex}>
                      <Text
                        style={[
                          styles.pendingText,
                          {
                            textAlign: align,
                            color:
                              changeReq.status === 'approved'
                                ? palette.emerald
                                : changeReq.status === 'rejected'
                                  ? (isDark ? '#FCA5A5' : colors.danger)
                                  : (isDark ? palette.gold : colors.warning),
                          },
                        ]}
                      >
                        {changeReq.status === 'pending'
                          ? t.profile.pendingBanner
                          : changeReq.status === 'approved'
                            ? (locale === 'ar' ? 'تم اعتماد آخر طلب تعديل لملفك العام.' : 'Your latest profile update was approved.')
                            : (locale === 'ar' ? 'لم يتم اعتماد آخر طلب تعديل — يمكنك التعديل وإعادة الإرسال.' : 'Your latest profile update was declined — you may edit and resubmit.')}
                      </Text>
                      {adminNote ? (
                        <Text style={[styles.noteSub, { textAlign: align, color: palette.textSecondary }]}>
                          {locale === 'ar' ? `ملاحظة الإدارة: ${adminNote}` : `Admin note: ${adminNote}`}
                        </Text>
                      ) : null}
                      {hasPending ? (
                        <Pressable
                          disabled={withdrawingReq}
                          onPress={handleWithdrawPending}
                          style={{
                            flexDirection: rowDir,
                            alignItems: 'center',
                            gap: 4,
                            marginTop: 6,
                            alignSelf: isRTL ? 'flex-end' : 'flex-start',
                          }}
                        >
                          <Trash2 size={13} color={colors.danger} />
                          <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: colors.danger }}>
                            {withdrawingReq
                              ? (locale === 'ar' ? 'جاري السحب...' : 'Withdrawing...')
                              : (locale === 'ar' ? 'سحب الطلب المعلّق والتعديل' : 'Withdraw & Edit')}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : null}

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.fullName}</Text>
                <TextInput style={inputStyle} value={fullName} onChangeText={setFullName} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.city}</Text>
                <TextInput style={inputStyle} value={city} onChangeText={setCity} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.university}</Text>
                <TextInput style={inputStyle} value={university} onChangeText={setUniversity} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.faculty}</Text>
                <TextInput style={inputStyle} value={faculty} onChangeText={setFaculty} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.qualification}</Text>
                <TextInput style={inputStyle} value={qualification} onChangeText={setQualification} editable={!hasPending} />

                <View style={[styles.twoCol, { flexDirection: rowDir }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.experience}</Text>
                    <TextInput
                      style={inputStyle}
                      value={experience}
                      onChangeText={setExperience}
                      keyboardType="number-pad"
                      editable={!hasPending}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.ijazat}</Text>
                    <TextInput
                      style={inputStyle}
                      value={ijazat}
                      onChangeText={setIjazat}
                      keyboardType="number-pad"
                      editable={!hasPending}
                    />
                  </View>
                </View>

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.bio}</Text>
                <TextInput
                  style={[
                    styles.textArea,
                    {
                      textAlign: align,
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                      color: palette.text,
                    },
                  ]}
                  value={bio}
                  onChangeText={setBio}
                  multiline
                  editable={!hasPending}
                />

                {isFemaleTeacher ? (
                  <View
                    style={[
                      styles.statusBanner,
                      { flexDirection: rowDir, backgroundColor: palette.emeraldSoft },
                    ]}
                  >
                    <ShieldCheck size={17} color={palette.emerald} />
                    <Text style={[styles.metaLine, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                      {locale === 'ar'
                        ? 'حفاظًا على خصوصية المعلمات، لا تُعرض صور شخصية للعامة — يمكنك رفع تلاواتك الصوتية في «معرض أعمالي» لتعريف الطالبات بأدائك.'
                        : 'To protect female tutor privacy, personal photos are never shown publicly — share voice recitations in your Living Portfolio instead.'}
                    </Text>
                  </View>
                ) : (
                  <PrimaryButton
                    label={pickedPhoto ? t.profile.photoSelected : t.profile.pickPhoto}
                    variant="secondary"
                    disabled={hasPending}
                    onPress={() => void pickPhoto()}
                    icon={<Camera size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                  />
                )}

                {videoLabels.map((item) => {
                  const chosen = Boolean(pickedVideos[item.kind]);
                  return (
                    <PrimaryButton
                      key={item.kind}
                      label={
                        chosen
                          ? (locale === 'ar' ? `✓ تم اختيار ${item.ar}` : `✓ ${item.en} selected`)
                          : (locale === 'ar' ? `تحديث ${item.ar} (اختياري)` : `Update ${item.en} (optional)`)
                      }
                      variant="ghost"
                      disabled={hasPending}
                      onPress={() => void pickVideo(item.kind)}
                      icon={<Film size={15} color={palette.emerald} />}
                    />
                  );
                })}

                <PrimaryButton
                  label={t.profile.submitChange}
                  disabled={hasPending}
                  loading={submitting}
                  onPress={() => void handleSubmit()}
                  icon={<Send size={16} color={colors.textInverse} />}
                />
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Inline Native Video Preview Modal */}
      <Modal
        visible={Boolean(previewVideo)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          void previewVideoRef.current?.stopAsync().catch(() => {});
          setPreviewVideo(null);
        }}
      >
        <View style={styles.videoBackdrop}>
          <View style={[styles.videoSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.sectionTitle, styles.flex, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                {previewVideo?.title || ''}
              </Text>
              <Pressable
                onPress={() => {
                  void previewVideoRef.current?.stopAsync().catch(() => {});
                  setPreviewVideo(null);
                }}
                style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            {previewVideo ? (
              <Video
                ref={previewVideoRef}
                source={{ uri: previewVideo.uri }}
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
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  sectionTitle: { fontSize: 16, fontFamily: fonts.extraBold, marginBottom: 2 },
  ratingPill: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  ratingText: { fontSize: 12, fontFamily: fonts.extraBold },
  metaLine: { fontSize: 12, fontFamily: fonts.medium },
  statusBanner: {
    alignItems: 'flex-start',
    gap: spacing.sm,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  pendingText: { fontSize: 13, fontFamily: fonts.bold, lineHeight: 20 },
  noteSub: { fontSize: 12, fontFamily: fonts.medium, marginTop: 4, lineHeight: 19 },
  label: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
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
    minHeight: 90,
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
