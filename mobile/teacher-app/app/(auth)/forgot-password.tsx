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
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { CheckCircle2, Mail } from 'lucide-react-native';
import { useTheme } from '../../src/context/ThemeContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../../src/theme/tokens';

export default function TeacherForgotPasswordScreen() {
  const router = useRouter();
  const { palette, isDark } = useTheme();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    setError('');
    const clean = email.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      setError(
        ar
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
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <IslamicHero
            title={ar ? 'استعادة كلمة المرور' : 'Reset Password'}
            subtitle={
              ar
                ? 'أدخل بريدك الإلكتروني المسجّل وسنرسل لك رابطًا آمنًا لإعادة التعيين.'
                : 'Enter your registered email to receive a secure password reset link.'
            }
            isRTL={isRTL}
            onBack={() => router.back()}
            compact
          />

          <View style={styles.body}>
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              {sent ? (
                <View style={styles.successWrap}>
                  <View style={[styles.successIcon, { backgroundColor: palette.emeraldSoft }]}>
                    <CheckCircle2 size={32} color={palette.emerald} />
                  </View>
                  <Text style={[styles.successTitle, { color: palette.text }]}>
                    {ar ? 'تم إرسال الرابط بنجاح' : 'Reset Link Sent'}
                  </Text>
                  <Text style={[styles.successDesc, { color: palette.textSecondary }]}>
                    {ar
                      ? 'راجع بريدك الوارد (أو مجلد الرسائل غير المرغوب فيها) واتبع الرابط لتعيين كلمة مرور جديدة.'
                      : 'Check your inbox (or spam folder) and follow the link to choose a new password.'}
                  </Text>
                  <PrimaryButton
                    label={ar ? 'العودة لتسجيل الدخول' : 'Back to Sign In'}
                    onPress={() => router.replace('/(auth)/login')}
                  />
                </View>
              ) : (
                <>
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
                      <Text style={[styles.errorText, { textAlign: align }]}>{error}</Text>
                    </View>
                  ) : null}

                  <View style={styles.field}>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {ar ? 'البريد الإلكتروني' : 'Email Address'}
                    </Text>
                    <View
                      style={[
                        styles.inputWrap,
                        {
                          flexDirection: rowDir,
                          backgroundColor: palette.surfaceAlt,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      <Mail size={18} color={palette.textTertiary} />
                      <TextInput
                        value={email}
                        onChangeText={setEmail}
                        placeholder="teacher@example.com"
                        placeholderTextColor={palette.textTertiary}
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!submitting}
                        style={[styles.input, { color: palette.text }]}
                      />
                    </View>
                    <Text style={[styles.hint, { textAlign: align, color: palette.textSecondary }]}>
                      {ar
                        ? 'إذا كان حسابك مسجّلاً برقم الهاتف فقط، تواصل مع إدارة الأكاديمية لإعادة تعيين كلمة المرور فورًا.'
                        : 'If your account uses a phone number only, contact academy administration for immediate password reset.'}
                    </Text>
                  </View>

                  <PrimaryButton
                    label={
                      submitting
                        ? (ar ? 'جاري الإرسال...' : 'Sending...')
                        : (ar ? 'إرسال رابط الاستعادة' : 'Send Reset Link')
                    }
                    onPress={() => void handleSubmit()}
                    loading={submitting}
                  />

                  <Pressable onPress={() => router.back()} style={styles.backBtn} accessibilityRole="button">
                    <Text style={[styles.backText, { color: palette.emerald }]}>
                      {ar ? 'العودة لتسجيل الدخول' : 'Back to Sign In'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, paddingBottom: spacing.xxl },
  body: { padding: spacing.lg },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  errorBox: { borderRadius: radius.md, borderWidth: 1, padding: spacing.md },
  errorText: { color: colors.danger, fontSize: 13, fontFamily: fonts.semiBold },
  field: { gap: 6 },
  label: { fontSize: 13, fontFamily: fonts.bold },
  inputWrap: {
    minHeight: TOUCH_MIN + 2,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    fontSize: 15,
    fontFamily: fonts.medium,
    paddingVertical: spacing.sm,
    textAlign: 'left',
  },
  hint: { fontSize: 12, fontFamily: fonts.regular, lineHeight: 19 },
  backBtn: { minHeight: TOUCH_MIN, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 14, fontFamily: fonts.bold },
  successWrap: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  successIcon: {
    width: 60,
    height: 60,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successTitle: { fontSize: 18, fontFamily: fonts.extraBold, textAlign: 'center' },
  successDesc: { fontSize: 13, fontFamily: fonts.regular, textAlign: 'center', lineHeight: 21 },
});
