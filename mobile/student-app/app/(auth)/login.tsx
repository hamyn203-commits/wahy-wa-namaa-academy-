import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Eye, EyeOff, Globe, KeyRound, Lock, Mail, Sparkles, Users, X } from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { getMobileAvatarEmoji } from '../../src/lib/childHelpers';
import {
  loadSavedTabletChildren,
  removeSavedTabletChild,
  SavedTabletChild,
  saveTabletChild,
} from '../../src/lib/savedTabletChildren';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { IslamicHero } from '../../src/components/IslamicHero';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../../src/theme/tokens';

export default function LoginScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; child?: string }>();
  const { login, childLogin } = useAuth();
  const { locale, isRTL, t, setLocale } = useI18n();

  const paramMode = String(Array.isArray(params.mode) ? params.mode[0] || '' : params.mode || '').trim().toLowerCase();
  const paramChild = String(Array.isArray(params.child) ? params.child[0] || '' : params.child || '').trim().toUpperCase();

  const [mode, setMode] = useState<'account' | 'child'>(
    paramMode === 'child' || Boolean(paramChild) ? 'child' : 'account'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [childCode, setChildCode] = useState(paramChild);
  const [childPin, setChildPin] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showChildPin, setShowChildPin] = useState(false);
  const [savedChildren, setSavedChildren] = useState<SavedTabletChild[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const pinInputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (paramMode === 'child' || paramChild) {
      setMode('child');
    }
    if (paramChild) {
      setChildCode(paramChild);
    }
  }, [paramMode, paramChild]);

  useEffect(() => {
    let active = true;
    void loadSavedTabletChildren().then((list) => {
      if (active) setSavedChildren(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectSavedChild = (entry: SavedTabletChild) => {
    setChildCode(entry.code);
    setChildPin('');
    setError('');
    setTimeout(() => {
      pinInputRef.current?.focus();
    }, 60);
  };

  const handleRemoveSavedChild = async (code: string) => {
    const next = await removeSavedTabletChild(code);
    setSavedChildren(next);
  };

  const handleSubmit = async () => {
    setError('');
    if (mode === 'child') {
      if (!childCode.trim() || !childPin.trim()) {
        setError(locale === 'ar' ? 'أدخل كود الطفل والرمز السري (PIN).' : 'Enter the child login code and PIN.');
        return;
      }
      setSubmitting(true);
      try {
        const loggedUser = await childLogin(childCode, childPin);
        const nextSaved = await saveTabletChild({
          code: childCode.trim().toUpperCase(),
          name: loggedUser?.name || '',
          avatarPreset: loggedUser?.avatarPreset || '',
        });
        setSavedChildren(nextSaved);
        router.replace('/(tabs)');
      } catch (err) {
        setError(err instanceof Error ? err.message : t.home.loadError);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!email.trim() || !password) {
      setError(t.auth.missingFields);
      return;
    }
    setSubmitting(true);
    try {
      await login(email, password);
      router.replace('/(tabs)');
    } catch (err) {
      setError(err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setSubmitting(false);
    }
  };

  const align = isRTL ? 'right' : 'left';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <IslamicHero
            isRTL={isRTL}
            rightSlot={
              <Pressable
                onPress={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
                style={styles.langPill}
                accessibilityRole="button"
                accessibilityLabel={t.profile.languageLabel}
              >
                <Globe size={15} color={colors.goldBright} />
                <Text style={styles.langText}>{locale === 'ar' ? 'EN' : 'عربي'}</Text>
              </Pressable>
            }
          >
            <View style={styles.brandCenter}>
              <View style={styles.logoFrame}>
                <Image
                  source={require('../../assets/icon.png')}
                  style={styles.logo}
                  resizeMode="cover"
                  accessibilityLabel={t.brand}
                />
              </View>
              <Text style={styles.brandTitle}>{t.brand}</Text>
              <View style={styles.subtitlePill}>
                <Sparkles size={13} color={colors.goldBright} />
                <Text style={styles.brandSubtitle}>{t.appSubtitle}</Text>
              </View>
            </View>
          </IslamicHero>

          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={[styles.heading, { textAlign: align }]}>{t.auth.welcomeTitle}</Text>
              <Text style={[styles.desc, { textAlign: align }]}>{t.auth.welcomeDesc}</Text>
            </View>

            <View style={[styles.modeRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <Pressable
                onPress={() => { setMode('account'); setError(''); }}
                style={[styles.modeTab, mode === 'account' && styles.modeTabActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === 'account' }}
              >
                <Users size={15} color={mode === 'account' ? colors.emeraldDark : colors.textSecondary} />
                <Text style={[styles.modeTabText, mode === 'account' && styles.modeTabTextActive]}>
                  {locale === 'ar' ? 'ولي الأمر / الطالب' : 'Parent / Student'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => { setMode('child'); setError(''); }}
                style={[styles.modeTab, mode === 'child' && styles.modeTabActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === 'child' }}
              >
                <KeyRound size={15} color={mode === 'child' ? colors.emeraldDark : colors.textSecondary} />
                <Text style={[styles.modeTabText, mode === 'child' && styles.modeTabTextActive]}>
                  {locale === 'ar' ? 'دخول الأبناء' : 'Kid Login'}
                </Text>
              </Pressable>
            </View>

            {error ? (
              <View style={styles.errorBox} accessibilityLiveRegion="assertive">
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {mode === 'account' ? (
              <>
                <View style={styles.field}>
                  <Text style={[styles.label, { textAlign: align }]}>
                    {locale === 'ar' ? 'رقم الهاتف أو البريد الإلكتروني' : 'Phone or Email'}
                  </Text>
                  <View style={[styles.inputWrap, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <Mail size={18} color={colors.emerald} />
                    <TextInput
                      value={email}
                      onChangeText={setEmail}
                      placeholder={locale === 'ar' ? '+201000000000 أو name@email.com' : t.auth.emailPlaceholder}
                      placeholderTextColor={colors.textTertiary}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, { textAlign: 'left' }]}
                    />
                  </View>
                </View>

                <View style={styles.field}>
                  <Text style={[styles.label, { textAlign: align }]}>{t.auth.passwordLabel}</Text>
                  <View style={[styles.inputWrap, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <Lock size={18} color={colors.emerald} />
                    <TextInput
                      value={password}
                      onChangeText={setPassword}
                      placeholder={t.auth.passwordPlaceholder}
                      placeholderTextColor={colors.textTertiary}
                      secureTextEntry={!showPassword}
                      textContentType="password"
                      style={[styles.input, { textAlign: align }]}
                    />
                    <Pressable
                      onPress={() => setShowPassword((v) => !v)}
                      hitSlop={10}
                      accessibilityRole="button"
                    >
                      {showPassword ? (
                        <EyeOff size={18} color={colors.textTertiary} />
                      ) : (
                        <Eye size={18} color={colors.textTertiary} />
                      )}
                    </Pressable>
                  </View>
                  <View style={[styles.forgotRow, { justifyContent: isRTL ? 'flex-start' : 'flex-end' }]}>
                    <Link href="/(auth)/forgot-password" asChild>
                      <Pressable style={styles.forgotTouch} accessibilityRole="link">
                        <Text style={styles.forgotText}>{t.auth.forgotLink}</Text>
                      </Pressable>
                    </Link>
                  </View>
                </View>
              </>
            ) : (
              <>
                {savedChildren.length > 0 ? (
                  <View style={styles.savedWrap}>
                    <Text style={[styles.savedTitle, { textAlign: align }]}>
                      {locale === 'ar' ? 'الأبناء على هذا الهاتف' : 'Children on this phone'}
                    </Text>
                    <View style={[styles.savedRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                      {savedChildren.map((item) => {
                        const active = childCode.trim().toUpperCase() === item.code;
                        return (
                          <View
                            key={item.code}
                            style={[
                              styles.savedChip,
                              active && styles.savedChipActive,
                              { flexDirection: isRTL ? 'row-reverse' : 'row' },
                            ]}
                          >
                            <Pressable
                              onPress={() => handleSelectSavedChild(item)}
                              style={[styles.savedChipMain, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}
                              accessibilityRole="button"
                            >
                              <Text style={styles.savedEmoji}>{getMobileAvatarEmoji(item.avatarPreset, '⭐')}</Text>
                              <Text style={[styles.savedLabel, active && styles.savedLabelActive]} numberOfLines={1}>
                                {item.name || item.code}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => void handleRemoveSavedChild(item.code)}
                              style={styles.savedRemoveBtn}
                              accessibilityRole="button"
                              accessibilityLabel={locale === 'ar' ? `حذف ${item.name || item.code}` : `Remove ${item.name || item.code}`}
                            >
                              <X size={14} color={active ? colors.emeraldDark : colors.textTertiary} />
                            </Pressable>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ) : null}

                <View style={styles.field}>
                  <Text style={[styles.label, { textAlign: align }]}>
                    {locale === 'ar' ? 'كود دخول الطفل' : 'Child Login Code'}
                  </Text>
                  <View style={[styles.inputWrap, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <KeyRound size={18} color={colors.emerald} />
                    <TextInput
                      value={childCode}
                      onChangeText={(txt) => setChildCode(txt.toUpperCase())}
                      placeholder="WN-KID-XXXXXX"
                      placeholderTextColor={colors.textTertiary}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      style={[styles.input, { textAlign: 'left' }]}
                    />
                  </View>
                </View>

                <View style={styles.field}>
                  <Text style={[styles.label, { textAlign: align }]}>
                    {locale === 'ar' ? 'الرمز السري للطفل (4–6 أرقام)' : 'Child PIN (4–6 digits)'}
                  </Text>
                  <View style={[styles.inputWrap, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
                    <Lock size={18} color={colors.emerald} />
                    <TextInput
                      ref={pinInputRef}
                      value={childPin}
                      onChangeText={(txt) => setChildPin(txt.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••"
                      placeholderTextColor={colors.textTertiary}
                      keyboardType="number-pad"
                      secureTextEntry={!showChildPin}
                      maxLength={6}
                      style={[styles.input, { textAlign: 'left', letterSpacing: 4 }]}
                    />
                    <Pressable
                      onPress={() => setShowChildPin((v) => !v)}
                      style={styles.eyeBtn}
                      accessibilityRole="button"
                      accessibilityLabel={
                        showChildPin
                          ? (locale === 'ar' ? 'إخفاء الرمز السري' : 'Hide PIN')
                          : (locale === 'ar' ? 'إظهار الرمز السري' : 'Show PIN')
                      }
                    >
                      {showChildPin ? (
                        <EyeOff size={18} color={colors.textTertiary} />
                      ) : (
                        <Eye size={18} color={colors.textTertiary} />
                      )}
                    </Pressable>
                  </View>
                </View>
              </>
            )}

            <PrimaryButton
              label={submitting ? t.auth.loggingIn : t.auth.loginBtn}
              onPress={handleSubmit}
              loading={submitting}
              style={styles.submitBtn}
            />

            <View style={[styles.footerRow, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
              <Text style={styles.footerText}>{t.auth.noAccount}</Text>
              <Link href="/(auth)/register" asChild>
                <Pressable style={styles.linkTouch} accessibilityRole="link">
                  <Text style={styles.linkText}>{t.auth.createAccountLink}</Text>
                </Pressable>
              </Link>
            </View>

            <Pressable
              onPress={() => router.replace('/guest')}
              style={styles.guestBrowseBtn}
              accessibilityRole="button"
            >
              <Text style={styles.guestBrowseText}>{t.auth.browseAsGuest}</Text>
            </Pressable>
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
  langPill: {
    minHeight: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.45)',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  langText: { color: colors.goldBright, fontSize: 13, fontFamily: fonts.bold },
  brandCenter: { alignItems: 'center', gap: 8, paddingTop: spacing.xs, paddingBottom: spacing.sm },
  logoFrame: {
    width: 92,
    height: 92,
    borderRadius: radius.pill,
    borderWidth: 2.5,
    borderColor: colors.gold,
    overflow: 'hidden',
    backgroundColor: colors.emeraldDeep,
    ...shadows.gold,
  },
  logo: { width: '100%', height: '100%' },
  brandTitle: { color: colors.textInverse, fontSize: 23, fontFamily: fonts.extraBold },
  subtitlePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(212, 175, 107, 0.16)',
  },
  brandSubtitle: { color: colors.goldBright, fontSize: 12, fontFamily: fonts.bold },
  card: {
    marginTop: -22,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.xl,
    gap: spacing.lg,
    ...shadows.elevated,
  },
  cardHeader: { gap: 4 },
  modeRow: {
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: 4,
    gap: 6,
  },
  modeTab: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  modeTabActive: {
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: colors.emerald,
  },
  modeTabText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary },
  modeTabTextActive: { color: colors.emeraldDark },
  heading: { fontSize: 20, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  desc: { fontSize: 13, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 21 },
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
  eyeBtn: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savedWrap: { gap: spacing.xs },
  savedTitle: { fontSize: 12, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  savedRow: { flexWrap: 'wrap', gap: spacing.xs },
  savedChip: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderMint,
    backgroundColor: colors.ivory,
    alignItems: 'center',
    paddingStart: spacing.sm,
    paddingEnd: 4,
    maxWidth: '100%',
  },
  savedChipActive: {
    borderColor: colors.emerald,
    backgroundColor: colors.emeraldSoft,
  },
  savedChipMain: {
    minHeight: TOUCH_MIN,
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 4,
    flexShrink: 1,
  },
  savedEmoji: { fontSize: 16 },
  savedLabel: { fontSize: 13, fontFamily: fonts.bold, color: colors.textPrimary, flexShrink: 1 },
  savedLabelActive: { color: colors.emeraldDark },
  savedRemoveBtn: {
    minWidth: 34,
    minHeight: TOUCH_MIN,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtn: { marginTop: spacing.xs },
  footerRow: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  footerText: { fontSize: 13, fontFamily: fonts.regular, color: colors.textSecondary },
  linkTouch: { minHeight: TOUCH_MIN, justifyContent: 'center', paddingHorizontal: 4 },
  linkText: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.emerald },
  forgotRow: { flexDirection: 'row', marginTop: 2 },
  forgotTouch: { paddingVertical: 4, paddingHorizontal: 2 },
  forgotText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emerald },
  guestBrowseBtn: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderMint,
    backgroundColor: colors.emeraldSoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  guestBrowseText: { fontSize: 13, fontFamily: fonts.bold, color: colors.emeraldDark },
});
