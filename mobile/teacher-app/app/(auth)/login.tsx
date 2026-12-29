import React, { useEffect, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Eye, EyeOff, Globe, GraduationCap, Lock, Mail, X } from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { SITE_URL } from '../../src/lib/config';
import { parseLiveRoomInviteInput } from '../../src/lib/contracts';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../../src/theme/tokens';

export default function TeacherLoginScreen() {
  const router = useRouter();
  const { login } = useAuth();
  const { palette, isDark } = useTheme();
  const { locale, isRTL, t, toggleLocale } = useI18n();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [trainingModalOpen, setTrainingModalOpen] = useState(false);
  const [trainingLink, setTrainingLink] = useState('');
  const [trainingLinkError, setTrainingLinkError] = useState('');

  const handleJoinTrainingRoom = () => {
    setTrainingLinkError('');
    const parsed = parseLiveRoomInviteInput(trainingLink);
    if (!parsed || !parsed.roomId.startsWith('training_') || !parsed.invite) {
      setTrainingLinkError(
        isRTL
          ? 'يرجى لصق رابط دعوة غرفة التدريب الكامل المرسل من مدير الأكاديمية.'
          : 'Please paste the full training room invite link sent by the academy director.'
      );
      return;
    }
    setTrainingModalOpen(false);
    setTrainingLink('');
    router.push({
      pathname: '/live/[roomId]',
      params: { roomId: parsed.roomId, invite: parsed.invite },
    });
  };

  // Silently wake up the serverless API while the teacher enters credentials.
  useEffect(() => {
    void api.get('/api/health', { timeoutMs: 25000 }).catch(() => {});
  }, []);

  const handleLogin = async () => {
    if (submitting) return;
    setError('');
    if (!email.trim() || !password) {
      setError(t.auth.missingFields);
      return;
    }
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      router.replace('/(tabs)');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <IslamicHero
            badge={t.brand.name}
            title={t.auth.loginTitle}
            subtitle={t.auth.loginSubtitle}
            isRTL={isRTL}
            rightSlot={
              <Pressable onPress={toggleLocale} style={styles.langBtn} accessibilityRole="button">
                <Globe size={15} color={colors.goldBright} />
                <Text style={styles.langText}>{locale === 'ar' ? 'EN' : 'عربي'}</Text>
              </Pressable>
            }
          />

          <View style={styles.body}>
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <View style={styles.logoFrame}>
                <Image
                  source={require('../../assets/icon.png')}
                  style={styles.logoImage}
                  resizeMode="cover"
                  accessibilityLabel={t.brand.name}
                />
              </View>

              {error ? (
                <View
                  style={[
                    styles.errorBox,
                    {
                      backgroundColor: isDark ? '#3B181B' : colors.dangerSoft,
                      borderColor: isDark ? '#7F1D1D' : '#F3B8B2',
                    },
                  ]}
                >
                  <Text style={[styles.errorText, { textAlign: isRTL ? 'right' : 'left' }]}>{error}</Text>
                </View>
              ) : null}

              <View style={styles.field}>
                <Text style={[styles.label, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}>
                  {t.auth.emailLabel}
                </Text>
                <View
                  style={[
                    styles.inputWrap,
                    {
                      flexDirection: isRTL ? 'row-reverse' : 'row',
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <Mail size={18} color={palette.textTertiary} />
                  <TextInput
                    style={[styles.input, styles.ltrInput, { color: palette.text }]}
                    value={email}
                    onChangeText={setEmail}
                    placeholder={t.auth.emailPlaceholder}
                    placeholderTextColor={palette.textTertiary}
                    keyboardType="default"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!submitting}
                  />
                </View>
              </View>

              <View style={styles.field}>
                <Text style={[styles.label, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}>
                  {t.auth.passwordLabel}
                </Text>
                <View
                  style={[
                    styles.inputWrap,
                    {
                      flexDirection: isRTL ? 'row-reverse' : 'row',
                      backgroundColor: palette.surfaceAlt,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <Lock size={18} color={palette.textTertiary} />
                  <TextInput
                    style={[styles.input, styles.ltrInput, { color: palette.text }]}
                    value={password}
                    onChangeText={setPassword}
                    placeholder={t.auth.passwordPlaceholder}
                    placeholderTextColor={palette.textTertiary}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!submitting}
                    onSubmitEditing={() => void handleLogin()}
                  />
                  <Pressable
                    onPress={() => setShowPassword((prev) => !prev)}
                    style={styles.eyeBtn}
                    accessibilityRole="button"
                    accessibilityLabel={
                      showPassword
                        ? locale === 'ar' ? 'إخفاء كلمة المرور' : 'Hide password'
                        : locale === 'ar' ? 'إظهار كلمة المرور' : 'Show password'
                    }
                  >
                    {showPassword ? (
                      <EyeOff size={18} color={palette.textTertiary} />
                    ) : (
                      <Eye size={18} color={palette.textTertiary} />
                    )}
                  </Pressable>
                </View>
                {/\s/.test(password) ? (
                  <Text style={[styles.spaceHint, { textAlign: isRTL ? 'right' : 'left' }]}>
                    {t.auth.passwordSpacesHint}
                  </Text>
                ) : null}
              </View>

              <Pressable
                onPress={() => void Linking.openURL(`${SITE_URL}/${locale}/forgot-password`)}
                style={styles.forgotWrap}
                accessibilityRole="link"
              >
                <Text style={[styles.forgotText, { textAlign: isRTL ? 'right' : 'left', color: palette.emerald }]}>
                  {t.auth.forgotPassword}
                </Text>
              </Pressable>

              <PrimaryButton
                label={t.auth.loginBtn}
                onPress={() => void handleLogin()}
                loading={submitting}
              />

              <View style={[styles.divider, { backgroundColor: palette.border }]} />

              <View
                style={[
                  styles.trainingPromptBox,
                  {
                    backgroundColor: isDark ? '#102A24' : '#ECFDF5',
                    borderColor: isDark ? '#065F46' : '#A7F3D0',
                  },
                ]}
              >
                <Text style={[styles.trainingPromptTitle, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}>
                  {isRTL ? 'مدعو لغرفة تدريب فورية؟ (للمعلمين الجدد والمعتمدين)' : 'Invited to a Live Training Room?'}
                </Text>
                <Text style={[styles.trainingPromptDesc, { textAlign: isRTL ? 'right' : 'left', color: palette.textSecondary }]}>
                  {isRTL
                    ? 'حتى لو كان طلبك ما زال قيد المراجعة، يمكنك الدخول مباشرة عبر رابط الدعوة المرسل من المدير.'
                    : 'Even while your teacher application is under review, join directly using the director invite link.'}
                </Text>
                <PrimaryButton
                  label={isRTL ? 'دخول غرفة تدريب برابط الدعوة' : 'Join Training Room via Invite Link'}
                  variant="secondary"
                  onPress={() => {
                    setTrainingLinkError('');
                    setTrainingModalOpen(true);
                  }}
                  icon={<GraduationCap size={17} color={isDark ? palette.text : colors.emeraldDark} />}
                />
              </View>

              <Text style={[styles.applyPrompt, { color: palette.textSecondary }]}>{t.auth.applyPrompt}</Text>
              <PrimaryButton
                label={t.auth.applyBtn}
                variant="secondary"
                onPress={() => void Linking.openURL(`${SITE_URL}/${locale}/register/teacher`)}
              />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={trainingModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTrainingModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.modalHeader, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <GraduationCap size={20} color={palette.emerald} />
              <Text style={[styles.modalTitle, { textAlign: isRTL ? 'right' : 'left', color: palette.text }]}>
                {isRTL ? 'دخول غرفة التدريب الفورية' : 'Join Instant Training Room'}
              </Text>
              <Pressable
                onPress={() => setTrainingModalOpen(false)}
                style={styles.eyeBtn}
                accessibilityRole="button"
                accessibilityLabel={t.common.cancel}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <Text style={[styles.trainingPromptDesc, { textAlign: isRTL ? 'right' : 'left', color: palette.textSecondary }]}>
              {isRTL
                ? 'الصق رابط الدعوة أو رسالة واتساب المرسلة من مدير الأكاديمية:'
                : 'Paste the invite link or WhatsApp message sent by your director:'}
            </Text>
            <TextInput
              value={trainingLink}
              onChangeText={(val) => {
                setTrainingLink(val);
                if (trainingLinkError) setTrainingLinkError('');
              }}
              placeholder="https://.../live/training_...?invite=..."
              placeholderTextColor={palette.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.modalInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: trainingLinkError ? colors.danger : palette.border,
                  color: palette.text,
                },
              ]}
            />
            {trainingLinkError ? (
              <Text style={[styles.errorText, { textAlign: isRTL ? 'right' : 'left' }]}>{trainingLinkError}</Text>
            ) : null}
            <PrimaryButton
              label={isRTL ? 'فتح غرفة التدريب الآن' : 'Open Training Room'}
              onPress={handleJoinTrainingRoom}
              disabled={!trainingLink.trim()}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { paddingBottom: spacing.xxl },
  langBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.35)',
  },
  langText: {
    color: colors.textInverse,
    fontSize: 12,
    fontFamily: fonts.bold,
  },
  body: {
    paddingHorizontal: spacing.lg,
    marginTop: -spacing.lg,
  },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  logoFrame: {
    width: 72,
    height: 72,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.gold,
    backgroundColor: colors.emeraldDeep,
    overflow: 'hidden',
    alignSelf: 'center',
    marginBottom: spacing.xs,
    ...shadows.gold,
  },
  logoImage: {
    width: '100%',
    height: '100%',
  },
  errorBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontFamily: fonts.semiBold,
    lineHeight: 20,
  },
  trainingPromptBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.xs,
  },
  trainingPromptTitle: {
    fontSize: 13,
    fontFamily: fonts.extraBold,
  },
  trainingPromptDesc: {
    fontSize: 12,
    fontFamily: fonts.regular,
    lineHeight: 19,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  modalHeader: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalTitle: {
    flex: 1,
    fontSize: 15,
    fontFamily: fonts.extraBold,
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 13,
    fontFamily: fonts.regular,
    textAlign: 'left',
  },
  field: { gap: spacing.xs },
  label: {
    fontSize: 13,
    fontFamily: fonts.bold,
  },
  inputWrap: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontFamily: fonts.medium,
    paddingVertical: spacing.sm,
  },
  ltrInput: {
    textAlign: 'left',
    writingDirection: 'ltr',
  },
  spaceHint: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.warning,
    marginTop: 2,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  forgotWrap: { paddingVertical: 4 },
  forgotText: {
    fontSize: 13,
    fontFamily: fonts.bold,
  },
  divider: {
    height: 1,
    marginVertical: spacing.xs,
  },
  applyPrompt: {
    fontSize: 13,
    fontFamily: fonts.medium,
    textAlign: 'center',
  },
});
