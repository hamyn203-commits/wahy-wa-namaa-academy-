import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Film,
  GraduationCap,
  LogOut,
  Mic,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/I18nProvider';
import { api } from '../lib/api';
import { SITE_URL } from '../lib/config';
import { parseLiveRoomInviteInput } from '../lib/contracts';
import {
  uploadTeacherPrivateDocDirect,
  uploadTeacherProfilePhotoDirect,
  uploadTeacherPublicVideoDirect,
} from '../lib/directUpload';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';
import { IslamicHero } from './IslamicHero';
import { PrimaryButton } from './PrimaryButton';
import { VoiceTeleprompterModal } from './VoiceTeleprompterModal';

interface GateChecklistItem {
  key: string;
  label: string;
  requiredForTeacher?: boolean;
  available?: boolean;
  status?: 'pending' | 'approved' | 'changes-requested' | 'not-applicable';
  note?: string;
}

interface MyApplicationResponse {
  teacher?: {
    _id: string;
    status: string;
    isVerified: boolean;
    fullName: string;
    gender: string;
  };
  gate?: {
    items: GateChecklistItem[];
    readiness: number;
    approvalReady: boolean;
  };
  reviewNote?: string;
  requestedChanges?: Array<{ key: string; label: string; note?: string }>;
  canSelfUpdate?: boolean;
}

type AssetField =
  | 'recitationVideo'
  | 'profilePhoto'
  | 'introductionVideo'
  | 'teachingMethodVideo'
  | 'idCardFront'
  | 'idCardBack'
  | 'graduationCertificate'
  | 'tajweedCertificates'
  | 'ijazat';

interface AssetSlotDef {
  checklistKey: string;
  field: AssetField;
  kind: 'video' | 'photo' | 'privateDoc';
  multiple?: boolean;
  hideForFemale?: boolean;
  arLabel: string;
  enLabel: string;
}

const ASSET_SLOTS: AssetSlotDef[] = [
  { checklistKey: 'recitation-video', field: 'recitationVideo', kind: 'video', arLabel: 'فيديو التلاوة / موشن جرافيك التلاوة', enLabel: 'Recitation / Motion Video' },
  { checklistKey: 'profile-photo', field: 'profilePhoto', kind: 'photo', hideForFemale: true, arLabel: 'الصورة الشخصية', enLabel: 'Profile Photo' },
  { checklistKey: 'introduction-video', field: 'introductionVideo', kind: 'video', arLabel: 'فيديو تعريفي (اختياري)', enLabel: 'Intro Video (optional)' },
  { checklistKey: 'teaching-method-video', field: 'teachingMethodVideo', kind: 'video', arLabel: 'فيديو أسلوب التدريس (اختياري)', enLabel: 'Teaching Method (optional)' },
  { checklistKey: 'id-card-front', field: 'idCardFront', kind: 'privateDoc', arLabel: 'وجه بطاقة الهوية (خاص للإدارة)', enLabel: 'ID Card Front (Private)' },
  { checklistKey: 'id-card-back', field: 'idCardBack', kind: 'privateDoc', arLabel: 'ظهر بطاقة الهوية (خاص للإدارة)', enLabel: 'ID Card Back (Private)' },
  { checklistKey: 'graduation-certificate', field: 'graduationCertificate', kind: 'privateDoc', arLabel: 'شهادة التخرج', enLabel: 'Graduation Certificate' },
  { checklistKey: 'tajweed-certificates', field: 'tajweedCertificates', kind: 'privateDoc', multiple: true, arLabel: 'شهادات التجويد', enLabel: 'Tajweed Certificates' },
  { checklistKey: 'ijazat', field: 'ijazat', kind: 'privateDoc', multiple: true, arLabel: 'صور الإجازات والسند', enLabel: 'Ijazah Scans' },
];

interface PickedAsset {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number | null;
}

export function TeacherApprovalGate() {
  const router = useRouter();
  const { user, refreshUser, logout } = useAuth();
  const { palette, isDark } = useTheme();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [refreshing, setRefreshing] = useState(false);
  const [trainingLink, setTrainingLink] = useState('');
  const [trainingError, setTrainingError] = useState('');

  const [appData, setAppData] = useState<MyApplicationResponse | null>(null);
  const [loadingApp, setLoadingApp] = useState(false);
  const [pickedAssets, setPickedAssets] = useState<Partial<Record<AssetField, PickedAsset>>>({});
  const [showOptional, setShowOptional] = useState(false);
  const [uploadingFix, setUploadingFix] = useState(false);
  const [teleprompterOpen, setTeleprompterOpen] = useState(false);

  const loadMyApplication = useCallback(async () => {
    setLoadingApp(true);
    try {
      const res = await api.get<MyApplicationResponse>('/api/teachers/my-application', { auth: true });
      setAppData(res);
    } catch {
      setAppData(null);
    } finally {
      setLoadingApp(false);
    }
  }, []);

  useEffect(() => {
    void loadMyApplication();
  }, [loadMyApplication]);

  const status = appData?.teacher?.status || user?.teacherApprovalStatus || 'pending';
  const reviewNote = String(appData?.reviewNote ?? user?.teacherReviewNote ?? '').trim();
  const requestedChanges = Array.isArray(appData?.requestedChanges)
    ? appData.requestedChanges
    : (Array.isArray(user?.teacherRequestedChanges) ? user.teacherRequestedChanges : []);
  const gate = appData?.gate || null;
  const gateItems = Array.isArray(gate?.items) ? gate.items : [];
  const isFemale = String(appData?.teacher?.gender || '').toLowerCase() === 'female';
  const hasTeacherRecord = Boolean(appData?.teacher?._id);
  const canSelfUpdate = hasTeacherRecord && (appData?.canSelfUpdate ?? ['pending', 'under-review', 'rejected'].includes(status));
  const hasSubmittedApplication = hasTeacherRecord || status !== 'pending' || Boolean(user?.onboarding?.teacherApplicationReady);

  const statusText =
    status === 'under-review'
      ? t.gate.statusUnderReview
      : status === 'rejected'
        ? t.gate.statusRejected
        : status === 'suspended'
          ? t.gate.statusSuspended
          : t.gate.statusPending;

  const description = hasSubmittedApplication
    ? status === 'under-review' || requestedChanges.length > 0
      ? t.gate.descChanges
      : t.gate.descPending
    : t.gate.descIncomplete;

  const isWarning = status === 'under-review' || status === 'rejected' || status === 'suspended';

  const checklistByKey = new Map(gateItems.map((it) => [it.key, it]));
  const eligibleSlots = ASSET_SLOTS.filter((slot) => !(slot.hideForFemale && isFemale));
  const prioritySlots = eligibleSlots.filter((slot) => {
    const it = checklistByKey.get(slot.checklistKey);
    if (!it) return false;
    return it.status === 'changes-requested' || (it.requiredForTeacher && !it.available);
  });
  const extraSlots = eligibleSlots.filter((slot) => !prioritySlots.some((p) => p.field === slot.field));
  const pickedCount = Object.keys(pickedAssets).length;

  const handlePickSlot = async (slot: AssetSlotDef) => {
    if (uploadingFix) return;
    if (slot.kind === 'privateDoc') {
      try {
        const res = await DocumentPicker.getDocumentAsync({
          type: ['image/jpeg', 'image/png', 'application/pdf'],
          copyToCacheDirectory: true,
        });
        if (!res.canceled && res.assets?.[0]) {
          const a = res.assets[0];
          setPickedAssets((prev) => ({
            ...prev,
            [slot.field]: {
              uri: a.uri,
              name: a.name || `${slot.field}-${Date.now()}`,
              mimeType: a.mimeType,
              size: a.size,
            },
          }));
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
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: slot.kind === 'video' ? ['videos'] : ['images'],
      quality: 0.85,
    });
    if (!result.canceled && result.assets?.[0]) {
      const a = result.assets[0];
      setPickedAssets((prev) => ({
        ...prev,
        [slot.field]: {
          uri: a.uri,
          name: a.fileName || `${slot.field}-${Date.now()}${slot.kind === 'video' ? '.mp4' : '.jpg'}`,
          mimeType: a.mimeType,
          size: a.fileSize,
        },
      }));
    }
  };

  const handleSubmitDirectFixes = async () => {
    if (uploadingFix || pickedCount === 0) return;
    const ownerId = String(user?._id || user?.id || '');
    if (!ownerId) return;

    setUploadingFix(true);
    try {
      const uploadedFiles: Record<string, unknown> = {};
      for (const slot of eligibleSlots) {
        const picked = pickedAssets[slot.field];
        if (!picked) continue;
        let up;
        if (slot.kind === 'video') {
          up = await uploadTeacherPublicVideoDirect({
            uri: picked.uri,
            ownerId,
            fileName: picked.name,
            mimeType: picked.mimeType,
            fileSize: picked.size,
          });
        } else if (slot.kind === 'photo') {
          up = await uploadTeacherProfilePhotoDirect({
            uri: picked.uri,
            ownerId,
            fileName: picked.name,
            mimeType: picked.mimeType,
            fileSize: picked.size,
          });
        } else {
          up = await uploadTeacherPrivateDocDirect({
            uri: picked.uri,
            ownerId,
            fileName: picked.name,
            mimeType: picked.mimeType,
            fileSize: picked.size,
          });
        }
        const refObj = { url: up.url, pathname: up.pathname, contentType: up.contentType, size: up.size };
        uploadedFiles[slot.field] = slot.multiple ? [refObj] : refObj;
      }

      const res = await api.patch<{ message?: string }>(
        '/api/teachers/my-application/assets',
        { uploadedFiles },
        { auth: true, timeoutMs: 60000 }
      );
      setPickedAssets({});
      await Promise.all([loadMyApplication(), refreshUser()]);
      Alert.alert(
        ar ? 'تم الإرسال بنجاح ✓' : 'Submitted ✓',
        res.message || (ar ? 'تم رفع البنود المطلوبة وإرسال إشعار للإدارة.' : 'Files uploaded and sent for Admin review.')
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setUploadingFix(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshUser(), loadMyApplication()]);
    } finally {
      setRefreshing(false);
    }
  };

  const openWebApplication = () => {
    void Linking.openURL(`${SITE_URL}/${locale}/register/teacher`);
  };

  const canJoinTraining = status !== 'rejected' && status !== 'suspended';

  const handleJoinTraining = () => {
    setTrainingError('');
    const parsed = parseLiveRoomInviteInput(trainingLink);
    if (!parsed || !parsed.roomId.startsWith('training_') || !parsed.invite) {
      setTrainingError(
        isRTL
          ? 'يرجى لصق رابط دعوة غرفة التدريب الكامل المرسل من إدارة الأكاديمية.'
          : 'Please paste the full training room invite link sent by academy management.'
      );
      return;
    }
    router.push({
      pathname: '/live/[roomId]',
      params: { roomId: parsed.roomId, invite: parsed.invite },
    });
  };

  const renderSlotRow = (slot: AssetSlotDef) => {
    const it = checklistByKey.get(slot.checklistKey);
    const needsChange = it?.status === 'changes-requested';
    const picked = pickedAssets[slot.field];
    return (
      <View
        key={slot.field}
        style={[
          styles.slotCard,
          {
            backgroundColor: needsChange
              ? (isDark ? '#3B181B' : colors.dangerSoft)
              : palette.surfaceAlt,
            borderColor: needsChange ? colors.danger : palette.border,
          },
        ]}
      >
        <View style={[styles.statusHeader, { flexDirection: rowDir }]}>
          <Text style={[styles.slotLabel, { textAlign: align, color: palette.text, flex: 1 }]}>
            {ar ? slot.arLabel : slot.enLabel}
          </Text>
          {it?.status === 'approved' ? <CheckCircle2 size={15} color={palette.emerald} /> : null}
        </View>
        {needsChange && it?.note ? (
          <Text style={[styles.changeItem, { textAlign: align, color: colors.danger }]}>
            {ar ? `ملاحظة الإدارة: ${it.note}` : `Admin note: ${it.note}`}
          </Text>
        ) : null}
        <PrimaryButton
          label={
            picked
              ? `✓ ${picked.name}`
              : (ar ? 'اختيار ملف للرفع' : 'Pick File')
          }
          variant={picked ? 'secondary' : 'ghost'}
          disabled={uploadingFix}
          onPress={() => void handlePickSlot(slot)}
          icon={slot.kind === 'video' ? <Film size={15} color={palette.emerald} /> : <Upload size={15} color={palette.emerald} />}
        />
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <IslamicHero
          badge={t.brand.name}
          title={t.gate.title}
          subtitle={appData?.teacher?.fullName || user?.name || user?.email}
          isRTL={isRTL}
          compact
        />

        <View style={styles.body}>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.statusHeader, { flexDirection: rowDir }]}>
              <View
                style={[
                  styles.iconWrap,
                  isWarning
                    ? { backgroundColor: isDark ? '#3B2814' : colors.warningSoft }
                    : { backgroundColor: palette.emeraldSoft },
                ]}
              >
                {isWarning ? (
                  <AlertTriangle size={24} color={colors.warning} />
                ) : (
                  <Clock size={24} color={palette.emerald} />
                )}
              </View>
              <View style={styles.flex}>
                <Text style={[styles.statusLabel, { textAlign: align, color: palette.textTertiary }]}>
                  {t.gate.statusLabel}
                </Text>
                <Text style={[styles.statusValue, { textAlign: align, color: palette.text }]}>
                  {statusText}
                </Text>
              </View>
              {gate ? (
                <View style={[styles.readinessBadge, { backgroundColor: palette.emeraldSoft }]}>
                  <Text style={{ fontSize: 14, fontFamily: fonts.extraBold, color: palette.emerald }}>
                    {gate.readiness}%
                  </Text>
                </View>
              ) : loadingApp ? (
                <ActivityIndicator size="small" color={palette.emerald} />
              ) : null}
            </View>

            {gate ? (
              <View style={[styles.progressTrack, { backgroundColor: palette.surfaceAlt }]}>
                <View style={[styles.progressFill, { width: `${Math.max(5, gate.readiness)}%` }]} />
              </View>
            ) : null}

            <Text style={[styles.desc, { textAlign: align, color: palette.textSecondary }]}>
              {description}
            </Text>

            {reviewNote ? (
              <View
                style={[
                  styles.noteBox,
                  { backgroundColor: palette.goldSoft, borderColor: isDark ? palette.gold : colors.sand },
                ]}
              >
                <Text
                  style={[
                    styles.noteTitle,
                    { textAlign: align, color: isDark ? palette.gold : colors.goldDark },
                  ]}
                >
                  {t.gate.reviewNoteTitle}
                </Text>
                <Text style={[styles.noteBody, { textAlign: align, color: palette.text }]}>
                  {reviewNote}
                </Text>
              </View>
            ) : null}

            {requestedChanges.length > 0 ? (
              <View
                style={[
                  styles.changesBox,
                  {
                    backgroundColor: isDark ? '#3B181B' : colors.dangerSoft,
                    borderColor: isDark ? '#7F1D1D' : '#F3B8B2',
                  },
                ]}
              >
                <Text style={[styles.changesTitle, { textAlign: align }]}>
                  {t.gate.requestedChangesTitle}
                </Text>
                {requestedChanges.map((item) => (
                  <Text
                    key={item.key}
                    style={[styles.changeItem, { textAlign: align, color: palette.text }]}
                  >
                    • {item.label}{item.note ? `: ${item.note}` : ''}
                  </Text>
                ))}
              </View>
            ) : null}

            {/* Direct Targeted Self-Fix Section */}
            {canSelfUpdate ? (
              <View style={styles.fixBlock}>
                <Text style={[styles.trainingTitle, { textAlign: align, color: palette.text }]}>
                  {prioritySlots.length > 0
                    ? (ar ? 'رفع البنود المطلوبة مباشرة من الهاتف' : 'Upload Requested Files Directly')
                    : (ar ? 'استكمال أو تحديث مرفقات طلبك' : 'Update Application Files')}
                </Text>
                {isFemale ? (
                  <View style={[styles.privacyNote, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}>
                    <ShieldCheck size={16} color={palette.emerald} />
                    <Text style={[styles.changeItem, styles.flex, { textAlign: align, color: isDark ? palette.text : colors.emeraldDark }]}>
                      {ar
                        ? 'خصوصية المعلمات مفعّلة تلقائيًا — يمكنك رفع موشن جرافيك أو تسجيل صوتك بالملقّن أدناه.'
                        : 'Female privacy active — upload motion graphics or record voice via Teleprompter below.'}
                    </Text>
                  </View>
                ) : null}

                {prioritySlots.map(renderSlotRow)}

                {extraSlots.length > 0 ? (
                  <>
                    <Pressable
                      onPress={() => setShowOptional((v) => !v)}
                      style={[styles.statusHeader, { flexDirection: rowDir, paddingVertical: 4 }]}
                    >
                      {showOptional ? <ChevronUp size={16} color={palette.emerald} /> : <ChevronDown size={16} color={palette.emerald} />}
                      <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                        {showOptional
                          ? (ar ? 'إخفاء المرفقات الاختيارية' : 'Hide optional slots')
                          : (ar ? `إضافة مرفقات أخرى (${extraSlots.length} خيارات)` : `Add other files (${extraSlots.length})`)}
                      </Text>
                    </Pressable>
                    {showOptional ? extraSlots.map(renderSlotRow) : null}
                  </>
                ) : null}

                {pickedCount > 0 ? (
                  <PrimaryButton
                    label={
                      uploadingFix
                        ? (ar ? 'جاري الرفع والإرسال...' : 'Uploading...')
                        : (ar ? `رفع ${pickedCount} ملف وإرسال للمراجعة` : `Upload ${pickedCount} File(s) & Submit`)
                    }
                    loading={uploadingFix}
                    onPress={() => void handleSubmitDirectFixes()}
                    icon={<Send size={16} color={colors.textInverse} />}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Voice Teleprompter CTA directly on the Onboarding Gate */}
            {hasTeacherRecord && status !== 'suspended' ? (
              <Pressable
                onPress={() => setTeleprompterOpen(true)}
                style={[styles.teleprompterCard, { backgroundColor: colors.emeraldNight, borderColor: colors.gold }]}
                accessibilityRole="button"
              >
                <View style={[styles.statusHeader, { flexDirection: rowDir }]}>
                  <Mic size={18} color={colors.goldBright} />
                  <Text style={[styles.trainingTitle, styles.flex, { textAlign: align, color: colors.textInverse }]}>
                    {ar ? 'الملقّن الصوتي — تحويل صوتك لموشن جرافيك' : 'Voice Teleprompter Studio'}
                  </Text>
                  <Sparkles size={16} color={colors.goldBright} />
                </View>
                <Text style={[styles.changeItem, { textAlign: align, color: 'rgba(250,247,240,0.85)' }]}>
                  {ar
                    ? 'اقرأ السكريبت الجاهز وسجّل صوتك في دقيقتين — والإدارة تحوّله لفيديو موشن جرافيك لملفك.'
                    : 'Read your personalized script in 2 minutes — Admin turns it into a motion-graphic video.'}
                </Text>
              </Pressable>
            ) : null}

            {canJoinTraining ? (
              <View
                style={[
                  styles.trainingBox,
                  {
                    backgroundColor: isDark ? '#102A24' : '#ECFDF5',
                    borderColor: isDark ? '#065F46' : '#A7F3D0',
                  },
                ]}
              >
                <View style={[styles.statusHeader, { flexDirection: rowDir }]}>
                  <GraduationCap size={20} color={palette.emerald} />
                  <Text
                    style={[
                      styles.trainingTitle,
                      { textAlign: align, color: palette.text, flex: 1 },
                    ]}
                  >
                    {isRTL ? 'لديك رابط غرفة تدريب فورية؟' : 'Invited to a Live Training Room?'}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.noteBody,
                    { textAlign: align, color: palette.textSecondary },
                  ]}
                >
                  {isRTL
                    ? 'يمكنك الانضمام مباشرة لجلسة التدريب العملي مع مدير الأكاديمية أثناء مراجعة طلبك.'
                    : 'Join a live onboarding training room directly with the academy director while your application is under review.'}
                </Text>
                <TextInput
                  value={trainingLink}
                  onChangeText={(val) => {
                    setTrainingLink(val);
                    if (trainingError) setTrainingError('');
                  }}
                  placeholder={isRTL ? 'الصق رابط الدعوة هنا...' : 'Paste training invite link...'}
                  placeholderTextColor={palette.textTertiary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.trainingInput,
                    {
                      backgroundColor: palette.surface,
                      borderColor: trainingError ? colors.danger : palette.border,
                      color: palette.text,
                      textAlign: 'left',
                    },
                  ]}
                />
                {trainingError ? (
                  <Text style={[styles.changeItem, { textAlign: align, color: colors.danger }]}>
                    {trainingError}
                  </Text>
                ) : null}
                <PrimaryButton
                  label={isRTL ? 'دخول غرفة التدريب الآن' : 'Enter Training Room'}
                  onPress={handleJoinTraining}
                  disabled={!trainingLink.trim()}
                  icon={<GraduationCap size={17} color={colors.textInverse} />}
                />
              </View>
            ) : null}

            <View style={styles.actions}>
              <PrimaryButton
                label={t.gate.refreshStatusBtn}
                onPress={() => void handleRefresh()}
                loading={refreshing}
                icon={<RefreshCw size={17} color={colors.textInverse} />}
              />
              <PrimaryButton
                label={t.gate.completeAppBtn}
                variant="secondary"
                onPress={openWebApplication}
                icon={<ExternalLink size={17} color={isDark ? palette.text : colors.emeraldDark} />}
              />
              <PrimaryButton
                label={t.gate.logoutBtn}
                variant="ghost"
                onPress={() => void logout()}
                icon={<LogOut size={17} color={isDark ? palette.text : colors.emeraldDark} />}
              />
            </View>
          </View>
        </View>
      </ScrollView>

      <VoiceTeleprompterModal
        visible={teleprompterOpen}
        onClose={() => setTeleprompterOpen(false)}
        onSubmitted={() => void loadMyApplication()}
        teacherName={appData?.teacher?.fullName || user?.name || ''}
        isFemale={isFemale}
        ownerId={String(user?._id || user?.id || '')}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { paddingBottom: spacing.xxl },
  body: { padding: spacing.lg },
  flex: { flex: 1 },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.card,
  },
  statusHeader: { alignItems: 'center', gap: spacing.sm },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readinessBadge: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.md,
  },
  progressTrack: {
    height: 8,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.emerald,
    borderRadius: radius.pill,
  },
  statusLabel: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
  },
  statusValue: {
    fontSize: 16,
    fontFamily: fonts.extraBold,
  },
  desc: {
    fontSize: 14,
    fontFamily: fonts.regular,
    lineHeight: 23,
  },
  noteBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: 4,
  },
  noteTitle: {
    fontSize: 13,
    fontFamily: fonts.bold,
  },
  noteBody: {
    fontSize: 13,
    fontFamily: fonts.regular,
    lineHeight: 21,
  },
  changesBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: 6,
  },
  changesTitle: {
    fontSize: 13,
    fontFamily: fonts.bold,
    color: colors.danger,
  },
  changeItem: {
    fontSize: 12,
    fontFamily: fonts.medium,
    lineHeight: 20,
  },
  fixBlock: {
    gap: spacing.sm,
  },
  privacyNote: {
    borderRadius: radius.md,
    padding: spacing.sm,
    alignItems: 'flex-start',
    gap: 8,
  },
  slotCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: 8,
  },
  slotLabel: {
    fontSize: 13,
    fontFamily: fonts.bold,
  },
  teleprompterCard: {
    borderRadius: radius.lg,
    borderWidth: 1.5,
    padding: spacing.md,
    gap: 6,
  },
  actions: { gap: spacing.sm },
  trainingBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  trainingTitle: {
    fontSize: 14,
    fontFamily: fonts.bold,
  },
  trainingInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: fonts.regular,
  },
});
