import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, Mail } from 'lucide-react-native';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../../src/theme/tokens';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    setError('');
    const clean = email.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      setError(
        locale === 'ar'
          ? 'يرجى إدخال البريد الإلكتروني المسجّل بحسابك بشكل صحيح.'
          : 'Please enter the valid email address linked to your account.'
      );
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/api/auth/forgot-password', { email: clean });
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setSubmitting(false);
    }
  };

  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <IslamicHero
            title={t.auth.forgotTitle}
            subtitle={t.auth.forgotDesc}
            isRTL={isRTL}
            onBack={() => router.back()}
          />

          <View style={styles.card}>
            {sent ? (
              <View style={styles.successWrap}>
                <View style={styles.successIcon}>
                  <CheckCircle2 size={32} color={colors.emerald} />
                </View>
                <Text style={styles.successTitle}>{t.auth.forgotSentTitle}</Text>
                <Text style={styles.successDesc}>{t.auth.forgotSentDesc}</Text>
                <PrimaryButton
                  label={t.auth.backToLogin}
                  onPress={() => router.replace('/(auth)/login')}
                  style={styles.submitBtn}
                />
              </View>
            ) : (
              <>
                {error ? (
                  <View style={styles.errorBox} accessibilityLiveRegion="assertive">
                    <Text style={styles.errorText}>{error}</Text>
                  </View>
                ) : null}

                <View style={styles.field}>
                  <Text style={[styles.label, { textAlign: align }]}>{t.auth.emailLabel}</Text>
                  <View style={[styles.inputWrap, { flexDirection: rowDir }]}>
                    <Mail size={18} color={colors.emerald} />
                    <TextInput
                      value={email}
                      onChangeText={setEmail}
                      placeholder={t.auth.emailPlaceholder}
                      placeholderTextColor={colors.textTertiary}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, { textAlign: 'left' }]}
                    />
                  </View>
                  <Text style={[styles.hint, { textAlign: align }]}>{t.auth.forgotPhoneHint}</Text>
                </View>

                <PrimaryButton
                  label={submitting ? t.auth.sendingReset : t.auth.sendResetBtn}
                  onPress={handleSubmit}
                  loading={submitting}
                  style={styles.submitBtn}
                />

                <Pressable
                  onPress={() => router.back()}
                  style={styles.backLinkBtn}
                  accessibilityRole="button"
                >
                  <Text style={styles.backLinkText}>{t.auth.backToLogin}</Text>
                </Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  flex: { flex: 1 },
  scrollContent: { flexGrow: 1, backgroundColor: colors.ivory, paddingBottom: spacing.xxl },
  card: {
    marginTop: -20,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#F3B8B2',
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { color: colors.danger, fontSize: 13, fontFamily: fonts.semiBold, textAlign: 'center' },
  field: { gap: 6 },
  label: { fontSize: 13, fontFamily: fonts.bold, color: colors.textPrimary },
  inputWrap: {
    minHeight: TOUCH_MIN + 2,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontFamily: fonts.medium,
    color: colors.textPrimary,
    paddingVertical: spacing.sm,
  },
  hint: { fontSize: 12, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 19 },
  submitBtn: { marginTop: spacing.xs },
  backLinkBtn: {
    minHeight: TOUCH_MIN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backLinkText: { fontSize: 14, fontFamily: fonts.bold, color: colors.emerald },
  successWrap: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
  successIcon: {
    width: 60,
    height: 60,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successTitle: { fontSize: 18, fontFamily: fonts.extraBold, color: colors.emeraldDark, textAlign: 'center' },
  successDesc: { fontSize: 13, fontFamily: fonts.regular, color: colors.textSecondary, textAlign: 'center', lineHeight: 21 },
});
