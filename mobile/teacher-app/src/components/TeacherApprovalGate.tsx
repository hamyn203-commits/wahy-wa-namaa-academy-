import React, { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { AlertTriangle, Clock, ExternalLink, GraduationCap, LogOut, RefreshCw } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/I18nProvider';
import { SITE_URL } from '../lib/config';
import { parseLiveRoomInviteInput } from '../lib/contracts';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';
import { IslamicHero } from './IslamicHero';
import { PrimaryButton } from './PrimaryButton';

export function TeacherApprovalGate() {
  const router = useRouter();
  const { user, refreshUser, logout } = useAuth();
  const { palette, isDark } = useTheme();
  const { locale, isRTL, t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);
  const [trainingLink, setTrainingLink] = useState('');
  const [trainingError, setTrainingError] = useState('');

  const status = user?.teacherApprovalStatus || 'pending';
  const reviewNote = String(user?.teacherReviewNote || '').trim();
  const requestedChanges = Array.isArray(user?.teacherRequestedChanges) ? user.teacherRequestedChanges : [];
  const hasSubmittedApplication = status !== 'pending' || Boolean(user?.onboarding?.teacherApplicationReady);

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

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshUser();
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

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <IslamicHero
          badge={t.brand.name}
          title={t.gate.title}
          subtitle={user?.name || user?.email}
          isRTL={isRTL}
          compact
        />

        <View style={styles.body}>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.statusHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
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
                <Text style={[styles.statusLabel, { textAlign: isRTL ? 'right' : 'left', color: palette.textTertiary }]}>
                  {t.gate.statusLabel}
                </Text>
                <Text style={[styles.statusValue, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}>
                  {statusText}
                </Text>
              </View>
            </View>

            <Text style={[styles.desc, { textAlign: isRTL ? 'right' : 'left', color: palette.textSecondary }]}>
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
                    { textAlign: isRTL ? 'right' : 'left', color: isDark ? palette.gold : colors.goldDark },
                  ]}
                >
                  {t.gate.reviewNoteTitle}
                </Text>
                <Text style={[styles.noteBody, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}>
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
                <Text style={[styles.changesTitle, { textAlign: isRTL ? 'right' : 'left' }]}>
                  {t.gate.requestedChangesTitle}
                </Text>
                {requestedChanges.map((item) => (
                  <Text
                    key={item.key}
                    style={[styles.changeItem, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}
                  >
                    • {item.label}{item.note ? `: ${item.note}` : ''}
                  </Text>
                ))}
              </View>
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
                <View style={[styles.statusHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                  <GraduationCap size={20} color={palette.emerald} />
                  <Text
                    style={[
                      styles.trainingTitle,
                      { textAlign: isRTL ? 'right' : 'left', color: palette.text, flex: 1 },
                    ]}
                  >
                    {isRTL ? 'لديك رابط غرفة تدريب فورية؟' : 'Invited to a Live Training Room?'}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.noteBody,
                    { textAlign: isRTL ? 'right' : 'left', color: palette.textSecondary },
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
                  <Text style={[styles.changeItem, { textAlign: isRTL ? 'right' : 'left', color: colors.danger }]}>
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
    gap: spacing.lg,
    ...shadows.card,
  },
  statusHeader: { alignItems: 'center', gap: spacing.md },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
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
