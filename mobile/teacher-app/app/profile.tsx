import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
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
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { ResizeMode, Video } from 'expo-av';
import { AlertTriangle, Award, Camera, CheckCircle2, ChevronDown, Clock, Film, KeyRound, Lock, Maximize2, Play, Send, Share2, ShieldCheck, Sparkles, Star, Trash2, X } from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { API_BASE_URL, SITE_URL } from '../src/lib/config';
import { buildProfileChangePayload, computeProfileCompleteness, hydrateTeacherProfileForm } from '../src/lib/contracts';
import {
  COUNTRY_OPTIONS,
  EXPERIENCE_OPTIONS,
  IJAZAH_OPTIONS,
  formatSelectedIjazatText,
  getGovernoratesForCountry,
  parseSelectedIjazatIds,
} from '../src/lib/teacherOptions';
import { uploadTeacherProfilePhotoDirect, uploadTeacherPublicVideoDirect } from '../src/lib/directUpload';
import { TeacherProfileChangeRequest, TeacherProfileData } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonDashboard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ACADEMY_LOGO_AVATAR = require('../assets/icon.png');

type VideoKind = 'introductionVideo' | 'recitationVideo' | 'teachingMethodVideo';
type PickerKind = 'country' | 'city' | null;

export default function TeacherProfileScreen() {
  const router = useRouter();
  const { user, logout } = useAuth();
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
  const [country, setCountry] = useState('مصر');
  const [city, setCity] = useState('');
  const [university, setUniversity] = useState('');
  const [faculty, setFaculty] = useState('');
  const [qualification, setQualification] = useState('');
  const [experience, setExperience] = useState('0');
  const [ijazat, setIjazat] = useState('0');
  const [selectedIjazat, setSelectedIjazat] = useState<string[]>([]);
  const [bio, setBio] = useState('');
  const [pickerModal, setPickerModal] = useState<PickerKind>(null);
  const [pickedPhoto, setPickedPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [pickedVideos, setPickedVideos] = useState<Partial<Record<VideoKind, ImagePicker.ImagePickerAsset>>>({});
  const [previewVideo, setPreviewVideo] = useState<{ title: string; uri: string } | null>(null);
  const [previewRatio, setPreviewRatio] = useState(16 / 9);
  const previewVideoRef = useRef<Video | null>(null);

  // Account Security & Password Change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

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
      setCountry(hydrated.country || 'مصر');
      setCity(hydrated.city);
      setUniversity(hydrated.university);
      setFaculty(hydrated.faculty);
      setQualification(hydrated.qualification);
      setExperience(hydrated.experience);
      setIjazat(hydrated.ijazat);
      setSelectedIjazat(parseSelectedIjazatIds(hydrated.ijazaType));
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

      const ijazaTypeText = formatSelectedIjazatText(selectedIjazat);
      const effectiveIjazatCount = selectedIjazat.length > 0 ? String(selectedIjazat.length) : ijazat;

      const payload = buildProfileChangePayload(
        {
          fullName,
          country,
          city,
          university,
          faculty,
          qualification,
          experience,
          ijazat: effectiveIjazatCount,
          ijazaType: ijazaTypeText,
          bio,
        },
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

  const loginUsername = String(teacher?.user?.username || user?.username || '').trim();
  const passwordLockedByAdmin = Boolean(
    teacher?.user?.passwordChangeLockedByAdmin ?? user?.passwordChangeLockedByAdmin
  );

  const handleChangePassword = async () => {
    if (changingPassword || passwordLockedByAdmin) return;
    if (!currentPassword) {
      Alert.alert(t.common.errorTitle, locale === 'ar' ? 'يرجى إدخال كلمة المرور الحالية.' : 'Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert(t.common.errorTitle, locale === 'ar' ? 'كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.' : 'New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert(t.common.errorTitle, locale === 'ar' ? 'تأكيد كلمة المرور غير متطابق.' : 'Password confirmation does not match.');
      return;
    }
    setChangingPassword(true);
    try {
      await api.post('/api/auth/change-password', { currentPassword, newPassword }, { auth: true });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      Alert.alert(
        locale === 'ar' ? 'تم التحديث ✓' : 'Updated ✓',
        locale === 'ar'
          ? 'تم تغيير كلمة المرور بنجاح. يرجى تسجيل الدخول مجددًا بكلمة المرور الجديدة.'
          : 'Password changed successfully. Please sign in again.',
        [{ text: locale === 'ar' ? 'حسنًا' : 'OK', onPress: () => void logout() }]
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setChangingPassword(false);
    }
  };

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
  const isFemaleTeacher = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
  const rawPhoto = String(teacher?.media?.profilePhoto || '').trim();
  const hasRealPhoto =
    !isFemaleTeacher
    && Boolean(rawPhoto)
    && rawPhoto !== 'not-provided'
    && !rawPhoto.toLowerCase().endsWith('/default-teacher.png')
    && !rawPhoto.toLowerCase().endsWith('/assets/logo.png')
    && !rawPhoto.toLowerCase().endsWith('/brand-logo-wn.png');

  const videoLabels: Array<{ kind: VideoKind; ar: string; en: string }> = isFemaleTeacher
    ? [
        { kind: 'recitationVideo', ar: 'فيديو موشن جرافيك / تلاوة مصحف', en: 'Motion-Graphic / Mushaf Recitation' },
        { kind: 'introductionVideo', ar: 'فيديو تعريفي (موشن جرافيك)', en: 'Intro Video (Motion-Graphic)' },
        { kind: 'teachingMethodVideo', ar: 'فيديو أسلوب التدريس (موشن جرافيك)', en: 'Teaching Method (Motion-Graphic)' },
      ]
    : [
        { kind: 'introductionVideo', ar: 'فيديو تعريفي', en: 'Intro Video' },
        { kind: 'recitationVideo', ar: 'فيديو تلاوة', en: 'Recitation Video' },
        { kind: 'teachingMethodVideo', ar: 'فيديو أسلوب التدريس', en: 'Teaching Method Video' },
      ];

  const governorateOptions = getGovernoratesForCountry(country);
  const toggleIjazahId = (id: string) => {
    if (hasPending) return;
    setSelectedIjazat((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      setIjazat(String(next.length));
      return next;
    });
  };

  const rawEmail = String(teacher?.user?.email || user?.email || '').trim();
  const displayEmail = rawEmail && !rawEmail.endsWith('@phone.wahywanamaa.local') ? rawEmail : '—';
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
    setPreviewRatio(16 / 9);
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
                      ? `ارفع حتى 150 تلاوة صوتية أو فيديو أو منشورًا (بموافقة الإدارة) وشارك رابطك الخاص · منشور: ${teacher.portfolioCounts?.approved ?? 0} · قيد المراجعة: ${teacher.portfolioCounts?.pending ?? 0}`
                      : `Upload up to 150 recitations, clips or posts (admin-reviewed) & share your short link · Live: ${teacher.portfolioCounts?.approved ?? 0} · Pending: ${teacher.portfolioCounts?.pending ?? 0}`}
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
                      <View style={styles.avatarRing}>
                        <Image
                          source={hasRealPhoto ? { uri: rawPhoto } : ACADEMY_LOGO_AVATAR}
                          style={styles.avatarImage}
                          resizeMode="cover"
                        />
                      </View>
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

                <View style={[styles.twoCol, { flexDirection: rowDir }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {locale === 'ar' ? 'الدولة' : 'Country'}
                    </Text>
                    <Pressable
                      disabled={hasPending}
                      onPress={() => setPickerModal('country')}
                      style={[
                        styles.pickerBtn,
                        {
                          flexDirection: rowDir,
                          backgroundColor: palette.surfaceAlt,
                          borderColor: palette.border,
                          opacity: hasPending ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.pickerText, { color: palette.text }]} numberOfLines={1}>
                        {country || (locale === 'ar' ? 'اختر الدولة' : 'Select country')}
                      </Text>
                      <ChevronDown size={16} color={palette.textSecondary} />
                    </Pressable>
                  </View>
                  <View style={styles.flex}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {locale === 'ar' ? 'المحافظة / المدينة' : t.profile.city}
                    </Text>
                    <Pressable
                      disabled={hasPending}
                      onPress={() => setPickerModal('city')}
                      style={[
                        styles.pickerBtn,
                        {
                          flexDirection: rowDir,
                          backgroundColor: palette.surfaceAlt,
                          borderColor: palette.border,
                          opacity: hasPending ? 0.6 : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.pickerText, { color: palette.text }]} numberOfLines={1}>
                        {city || (locale === 'ar' ? 'اختر المحافظة' : 'Select city')}
                      </Text>
                      <ChevronDown size={16} color={palette.textSecondary} />
                    </Pressable>
                  </View>
                </View>

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.university}</Text>
                <TextInput style={inputStyle} value={university} onChangeText={setUniversity} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.faculty}</Text>
                <TextInput style={inputStyle} value={faculty} onChangeText={setFaculty} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.qualification}</Text>
                <TextInput style={inputStyle} value={qualification} onChangeText={setQualification} editable={!hasPending} />

                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>{t.profile.experience}</Text>
                <View style={[styles.chipsWrap, { flexDirection: rowDir }]}>
                  {EXPERIENCE_OPTIONS.map((opt) => {
                    const active = Number(experience) === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        disabled={hasPending}
                        onPress={() => setExperience(String(opt.value))}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                            borderColor: active ? colors.emerald : palette.border,
                            opacity: hasPending ? 0.6 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: active ? colors.textInverse : palette.text },
                          ]}
                        >
                          {locale === 'ar' ? opt.ar : opt.en}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 6 }]}>
                  <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                    <Award size={15} color={palette.gold} />
                    <Text style={[styles.label, { marginTop: 0, color: palette.text }]}>
                      {locale === 'ar' ? 'الإجازات والقراءات (اختياري)' : 'Ijazat & Qiraat (Optional)'}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                    {selectedIjazat.length > 0
                      ? (locale === 'ar' ? `محدّد: ${selectedIjazat.length}` : `${selectedIjazat.length} selected`)
                      : (Number(ijazat) > 0
                        ? (locale === 'ar' ? `المسجّل: ${ijazat}` : `Current: ${ijazat}`)
                        : (locale === 'ar' ? 'اختياري' : 'Optional'))}
                  </Text>
                </View>
                <View style={[styles.chipsWrap, { flexDirection: rowDir }]}>
                  {IJAZAH_OPTIONS.map((opt) => {
                    const active = selectedIjazat.includes(opt.id);
                    return (
                      <Pressable
                        key={opt.id}
                        disabled={hasPending}
                        onPress={() => toggleIjazahId(opt.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                            borderColor: active ? colors.emerald : palette.border,
                            opacity: hasPending ? 0.6 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: active ? colors.textInverse : palette.text },
                          ]}
                        >
                          {locale === 'ar' ? opt.ar : opt.en}
                        </Text>
                      </Pressable>
                    );
                  })}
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
                        ? 'حفاظًا على خصوصية المعلمات، تُخفى الصورة الشخصية خلف شعار الأكاديمية تلقائيًا — يمكنك رفع فيديوهات الموشن جرافيك (تلاوة · تعريفي · أسلوب التدريس) أدناه أو عبر «معرض أعمالي» لمراجعة الإدارة.'
                        : 'To protect female tutor privacy, personal photos remain hidden behind the Academy logo — upload motion-graphic videos below or via My Portfolio for Admin approval.'}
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

              {/* Account Security & Password Management */}
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6, flex: 1 }}>
                    <KeyRound size={17} color={palette.emerald} />
                    <Text style={[styles.sectionTitle, { color: palette.text, marginBottom: 0 }]}>
                      {locale === 'ar' ? 'أمان الحساب وبيانات الدخول' : 'Account Security & Login'}
                    </Text>
                  </View>
                  {passwordLockedByAdmin ? (
                    <View style={[styles.ratingPill, { backgroundColor: palette.goldSoft, flexDirection: rowDir }]}>
                      <Lock size={12} color={isDark ? palette.gold : colors.goldDark} />
                      <Text style={{ fontSize: 10, fontFamily: fonts.bold, color: isDark ? palette.gold : colors.goldDark }}>
                        {locale === 'ar' ? 'بإدارة الأكاديمية' : 'Admin Managed'}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {loginUsername ? (
                  <Text style={[styles.metaLine, { textAlign: align, color: palette.emerald }]}>
                    {locale === 'ar' ? `اسم المستخدم للدخول: @${loginUsername}` : `Username: @${loginUsername}`}
                  </Text>
                ) : null}

                {passwordLockedByAdmin ? (
                  <View style={[styles.statusBanner, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}>
                    <Lock size={16} color={palette.emerald} />
                    <Text style={[styles.metaLine, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                      {locale === 'ar'
                        ? 'لأغراض الأمان وتنظيم الحسابات، يتم تعديل كلمة المرور لهذا الحساب حصريًا عبر إدارة الأكاديمية.'
                        : 'Password changes for this account are managed exclusively by Academy Administration.'}
                    </Text>
                  </View>
                ) : (
                  <>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {locale === 'ar' ? 'كلمة المرور الحالية' : 'Current Password'}
                    </Text>
                    <TextInput
                      style={inputStyle}
                      value={currentPassword}
                      onChangeText={setCurrentPassword}
                      secureTextEntry
                      autoCapitalize="none"
                      editable={!changingPassword}
                    />
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {locale === 'ar' ? 'كلمة المرور الجديدة (8 أحرف فأكثر)' : 'New Password (8+ chars)'}
                    </Text>
                    <TextInput
                      style={inputStyle}
                      value={newPassword}
                      onChangeText={setNewPassword}
                      secureTextEntry
                      autoCapitalize="none"
                      editable={!changingPassword}
                    />
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {locale === 'ar' ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}
                    </Text>
                    <TextInput
                      style={inputStyle}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      secureTextEntry
                      autoCapitalize="none"
                      editable={!changingPassword}
                    />
                    <PrimaryButton
                      label={locale === 'ar' ? 'تحديث كلمة المرور' : 'Update Password'}
                      variant="secondary"
                      loading={changingPassword}
                      onPress={() => void handleChangePassword()}
                      icon={<KeyRound size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                    />
                  </>
                )}
              </View>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Structured Country / Governorate Picker Modal */}
      <Modal
        visible={Boolean(pickerModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerModal(null)}
      >
        <View style={styles.videoBackdrop}>
          <View style={[styles.pickerSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.sectionTitle, styles.flex, { textAlign: align, color: palette.text }]}>
                {pickerModal === 'country'
                  ? (locale === 'ar' ? 'اختر الدولة' : 'Select Country')
                  : (locale === 'ar' ? `اختر المحافظة / المدينة (${country})` : `Select Governorate / City (${country})`)}
              </Text>
              <Pressable
                onPress={() => setPickerModal(null)}
                style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 360 }} showsVerticalScrollIndicator={false}>
              {pickerModal === 'country'
                ? COUNTRY_OPTIONS.map((opt) => {
                    const active = country === opt.ar;
                    return (
                      <Pressable
                        key={opt.code}
                        onPress={() => {
                          setCountry(opt.ar);
                          const nextGovs = getGovernoratesForCountry(opt.ar);
                          if (!nextGovs.includes(city)) setCity(nextGovs[0] || '');
                          setPickerModal(null);
                        }}
                        style={[
                          styles.pickerOption,
                          {
                            flexDirection: rowDir,
                            backgroundColor: active ? palette.emeraldSoft : 'transparent',
                            borderBottomColor: palette.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pickerOptionText,
                            {
                              color: active ? palette.emerald : palette.text,
                              fontFamily: active ? fonts.extraBold : fonts.medium,
                            },
                          ]}
                        >
                          {locale === 'ar' ? opt.ar : `${opt.en} (${opt.ar})`}
                        </Text>
                        {active ? <CheckCircle2 size={16} color={palette.emerald} /> : null}
                      </Pressable>
                    );
                  })
                : governorateOptions.map((gov) => {
                    const active = city === gov;
                    return (
                      <Pressable
                        key={gov}
                        onPress={() => {
                          setCity(gov);
                          setPickerModal(null);
                        }}
                        style={[
                          styles.pickerOption,
                          {
                            flexDirection: rowDir,
                            backgroundColor: active ? palette.emeraldSoft : 'transparent',
                            borderBottomColor: palette.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pickerOptionText,
                            {
                              color: active ? palette.emerald : palette.text,
                              fontFamily: active ? fonts.extraBold : fonts.medium,
                            },
                          ]}
                        >
                          {gov}
                        </Text>
                        {active ? <CheckCircle2 size={16} color={palette.emerald} /> : null}
                      </Pressable>
                    );
                  })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Inline Native Adaptive Video Preview Modal */}
      <Modal
        visible={Boolean(previewVideo)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          void previewVideoRef.current?.stopAsync().catch(() => {});
          setPreviewVideo(null);
        }}
      >
        {(() => {
          const { width: screenW, height: screenH } = Dimensions.get('window');
          const safeRatio = Math.max(0.48, Math.min(2.2, previewRatio || 16 / 9));
          const maxSheetW = Math.max(260, screenW - spacing.lg * 2 - spacing.md * 2);
          const maxVideoH = Math.min(540, Math.round(screenH * 0.68));
          const computedH = Math.min(maxVideoH, Math.round(maxSheetW / safeRatio));
          const computedW = Math.min(maxSheetW, Math.round(computedH * safeRatio));

          return (
            <View style={styles.videoBackdrop}>
              <View style={[styles.videoSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <Text style={[styles.sectionTitle, styles.flex, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                    {previewVideo?.title || ''}
                  </Text>
                  <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 4 }}>
                    <Pressable
                      onPress={() => {
                        void previewVideoRef.current?.presentFullscreenPlayer().catch(() => {});
                      }}
                      style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
                      accessibilityLabel={locale === 'ar' ? 'ملء الشاشة' : 'Fullscreen'}
                    >
                      <Maximize2 size={18} color={palette.emerald} />
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        void previewVideoRef.current?.stopAsync().catch(() => {});
                        setPreviewVideo(null);
                      }}
                      style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
                      accessibilityLabel={locale === 'ar' ? 'إغلاق' : 'Close'}
                    >
                      <X size={20} color={palette.textSecondary} />
                    </Pressable>
                  </View>
                </View>
                {previewVideo ? (
                  <View style={styles.videoStage}>
                    <Video
                      ref={previewVideoRef}
                      source={{ uri: previewVideo.uri }}
                      style={[styles.videoPlayer, { width: computedW, height: computedH }]}
                      useNativeControls
                      resizeMode={ResizeMode.CONTAIN}
                      shouldPlay
                      onReadyForDisplay={(evt) => {
                        const nw = evt.naturalSize?.width || 0;
                        const nh = evt.naturalSize?.height || 0;
                        if (nw > 0 && nh > 0) setPreviewRatio(nw / nh);
                      }}
                    />
                  </View>
                ) : null}
              </View>
            </View>
          );
        })()}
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
  avatarRing: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 2,
    borderColor: colors.gold,
    backgroundColor: colors.emeraldDeep,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  pickerBtn: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  pickerText: {
    flex: 1,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  chipsWrap: {
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipText: {
    fontSize: 12,
    fontFamily: fonts.bold,
  },
  pickerSheet: {
    width: '100%',
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  pickerOption: {
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
  },
  pickerOptionText: {
    fontSize: 14,
  },
});
