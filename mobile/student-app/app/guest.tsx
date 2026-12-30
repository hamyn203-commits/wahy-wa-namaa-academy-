import React, { useCallback, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  BookMarked,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Globe,
  GraduationCap,
  KeyRound,
  LogIn,
  Search,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { IslamicHero } from '../src/components/IslamicHero';
import { ActiveOfferBanner } from '../src/components/ActiveOfferBanner';
import { ListenToTutorsStrip } from '../src/components/ListenToTutorsStrip';
import { PrimaryButton } from '../src/components/PrimaryButton';
import {
  loadSavedGuestTrials,
  removeSavedGuestTrial,
  SavedGuestTrial,
} from '../src/lib/guestTrials';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../src/theme/tokens';

export default function GuestHomeScreen() {
  const router = useRouter();
  const { isAuthenticated, loading } = useAuth();
  const { locale, isRTL, t, setLocale } = useI18n();
  const [guestTrials, setGuestTrials] = useState<SavedGuestTrial[]>([]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadSavedGuestTrials().then((list) => {
        if (active) setGuestTrials(list);
      });
      return () => {
        active = false;
      };
    }, [])
  );

  if (!loading && isAuthenticated) {
    return <Redirect href="/(tabs)" />;
  }

  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const Chevron = isRTL ? ChevronLeft : ChevronRight;
  const g = t.guest;

  const handleOpenTracking = (tr: SavedGuestTrial) => {
    router.push({
      pathname: '/trial-track',
      params: {
        ...(tr.trialId ? { trialId: tr.trialId } : {}),
        ...(tr.completionToken ? { t: tr.completionToken } : {}),
        ...(tr.whatsappPhone ? { phone: tr.whatsappPhone } : {}),
      },
    });
  };

  const handleDismissTrial = async (key: string) => {
    const next = await removeSavedGuestTrial(key);
    setGuestTrials(next);
  };

  const exploreCards = [
    {
      key: 'mushaf',
      title: g.cardMushafTitle,
      sub: g.cardMushafSub,
      badge: g.freeBadge,
      icon: BookMarked,
      accent: colors.emerald,
      bg: colors.emeraldSoft,
      onPress: () => router.push('/mushaf'),
    },
    {
      key: 'teachers',
      title: g.cardTeachersTitle,
      sub: g.cardTeachersSub,
      badge: g.noLoginBadge,
      icon: Users,
      accent: colors.goldDark,
      bg: colors.goldSoft,
      onPress: () => router.push('/teachers'),
    },
    {
      key: 'plans',
      title: g.cardPlansTitle,
      sub: g.cardPlansSub,
      badge: g.transparentBadge,
      icon: CreditCard,
      accent: colors.emeraldDark,
      bg: colors.emeraldSoft,
      onPress: () => router.push('/plans'),
    },
    {
      key: 'courses',
      title: g.cardCoursesTitle,
      sub: g.cardCoursesSub,
      badge: g.browseBadge,
      icon: GraduationCap,
      accent: colors.goldDark,
      bg: colors.goldSoft,
      onPress: () => router.push('/courses'),
    },
  ];

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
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
                source={require('../assets/icon.png')}
                style={styles.logo}
                resizeMode="cover"
                accessibilityLabel={t.brand}
              />
            </View>
            <Text style={styles.brandTitle}>{t.brand}</Text>
            <View style={styles.subtitlePill}>
              <Sparkles size={13} color={colors.goldBright} />
              <Text style={styles.brandSubtitle}>{g.heroTagline}</Text>
            </View>
            <Text style={styles.heroAyah}>
              {locale === 'ar'
                ? '﴿وَلَقَدْ يَسَّرْنَا الْقُرْآنَ لِلذِّكْرِ فَهَلْ مِن مُّدَّكِرٍ﴾'
                : '"And We have certainly made the Quran easy for remembrance."'}
            </Text>
          </View>
        </IslamicHero>

        {/* Primary Welcome & Fast Entry Card */}
        <View style={styles.mainCard}>
          <View style={styles.cardHeader}>
            <Text style={[styles.heading, { textAlign: align }]}>{g.welcomeHeading}</Text>
            <Text style={[styles.desc, { textAlign: align }]}>{g.welcomeSubtitle}</Text>
          </View>

          <PrimaryButton
            label={g.bookFreeTrialBtn}
            onPress={() => router.push({ pathname: '/teachers', params: { tab: 'trial' } })}
            variant="gold"
          />

          <View style={[styles.quickAuthRow, { flexDirection: rowDir }]}>
            <Pressable
              onPress={() => router.push('/(auth)/login')}
              style={({ pressed }) => [styles.quickAuthBtn, styles.quickAuthPrimary, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <LogIn size={16} color={colors.emeraldDark} />
              <Text style={styles.quickAuthPrimaryText} numberOfLines={1}>
                {g.signInBtn}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => router.push({ pathname: '/(auth)/login', params: { mode: 'child' } })}
              style={({ pressed }) => [styles.quickAuthBtn, styles.quickAuthKid, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <KeyRound size={16} color={colors.goldDark} />
              <Text style={styles.quickAuthKidText} numberOfLines={1}>
                {g.kidQuickLoginBtn}
              </Text>
            </Pressable>
          </View>

          <Pressable
            onPress={() => router.push('/trial-track')}
            style={({ pressed }) => [
              styles.webTrialLookupBtn,
              { flexDirection: rowDir },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
          >
            <Search size={15} color={colors.emeraldDark} />
            <Text style={styles.webTrialLookupText}>
              {locale === 'ar'
                ? 'حجزت حصة من الموقع؟ تتبّع موعدك برقم الطلب'
                : 'Booked on our website? Track your trial here'}
            </Text>
          </Pressable>
        </View>

        {/* Saved Guest Trial Requests (Booked without password!) */}
        {guestTrials.length > 0 ? (
          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { textAlign: align }]}>{g.savedTrialTitle}</Text>
            <View style={styles.stack}>
              {guestTrials.map((tr) => {
                const key = tr.trialId || tr.referenceNumber;
                return (
                  <View key={key} style={styles.trialCard}>
                    <View style={[styles.trialTopRow, { flexDirection: rowDir }]}>
                      <View style={[styles.trialBadge, { flexDirection: rowDir }]}>
                        <CalendarClock size={14} color={colors.emeraldDark} />
                        <Text style={styles.trialBadgeText}>
                          {tr.referenceNumber || g.trialPendingBadge}
                        </Text>
                      </View>
                      <Pressable
                        onPress={() => void handleDismissTrial(key)}
                        style={styles.dismissBtn}
                        accessibilityRole="button"
                        accessibilityLabel={t.common.close}
                      >
                        <X size={15} color={colors.textTertiary} />
                      </Pressable>
                    </View>

                    <Text style={[styles.trialName, { textAlign: align }]}>
                      {tr.studentName || g.guestLearnerFallback}
                    </Text>
                    {tr.teacherName ? (
                      <Text style={[styles.trialMeta, { textAlign: align }]}>
                        {locale === 'ar' ? `المعلّم المختار: ${tr.teacherName}` : `Selected teacher: ${tr.teacherName}`}
                      </Text>
                    ) : null}

                    <View style={[styles.trialActionsRow, { flexDirection: rowDir }]}>
                      <Pressable
                        onPress={() => handleOpenTracking(tr)}
                        style={({ pressed }) => [styles.trackBtn, pressed && styles.pressed]}
                        accessibilityRole="button"
                      >
                        <CalendarClock size={14} color={colors.textInverse} />
                        <Text style={styles.trackBtnText}>{g.trackTrialBtn}</Text>
                      </Pressable>

                      <Pressable
                        onPress={() =>
                          router.push({
                            pathname: '/(auth)/register',
                            params: {
                              ...(tr.studentName ? { name: tr.studentName } : {}),
                              ...(tr.whatsappPhone ? { phone: tr.whatsappPhone } : {}),
                            },
                          })
                        }
                        style={({ pressed }) => [styles.activateBtn, pressed && styles.pressed]}
                        accessibilityRole="button"
                      >
                        <UserPlus size={14} color={colors.emeraldDark} />
                        <Text style={styles.activateBtnText}>{g.activateAccountBtn}</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Live Active Campaign Offer Spotlight (managed from Admin CMS) */}
        <View style={styles.section}>
          <ActiveOfferBanner mode="guest" />
        </View>

        {/* Wave 3: Listen to Our Certified Tutors (Instant Audio/Video Discovery) */}
        <View style={styles.section}>
          <ListenToTutorsStrip />
        </View>

        {/* Free Exploration Grid (Works 100% without Login!) */}
        <View style={styles.section}>
          <View style={[styles.sectionHeadRow, { flexDirection: rowDir }]}>
            <Text style={[styles.sectionTitle, { textAlign: align }]}>{g.exploreSectionTitle}</Text>
            <View style={[styles.guestPill, { flexDirection: rowDir }]}>
              <ShieldCheck size={13} color={colors.emeraldDark} />
              <Text style={styles.guestPillText}>{g.noPasswordNeeded}</Text>
            </View>
          </View>

          <View style={styles.grid}>
            {exploreCards.map((card) => {
              const Icon = card.icon;
              return (
                <Pressable
                  key={card.key}
                  onPress={card.onPress}
                  style={({ pressed }) => [styles.exploreCard, pressed && styles.pressed]}
                  accessibilityRole="button"
                >
                  <View style={[styles.exploreTop, { flexDirection: rowDir }]}>
                    <View style={[styles.exploreIconBox, { backgroundColor: card.bg }]}>
                      <Icon size={22} color={card.accent} />
                    </View>
                    <View style={[styles.miniBadge, { backgroundColor: card.bg }]}>
                      <Text style={[styles.miniBadgeText, { color: card.accent }]}>{card.badge}</Text>
                    </View>
                  </View>
                  <Text style={[styles.exploreTitle, { textAlign: align }]}>{card.title}</Text>
                  <Text style={[styles.exploreSub, { textAlign: align }]} numberOfLines={2}>
                    {card.sub}
                  </Text>
                  <View style={[styles.exploreFoot, { flexDirection: rowDir }]}>
                    <Text style={styles.exploreLink}>{g.openNow}</Text>
                    <Chevron size={15} color={colors.emerald} />
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Bottom Create Account / Website Sync Reassurance Card */}
        <View style={styles.section}>
          <View style={styles.syncCard}>
            <Text style={[styles.syncTitle, { textAlign: align }]}>{g.syncCardTitle}</Text>
            <Text style={[styles.syncDesc, { textAlign: align }]}>{g.syncCardDesc}</Text>
            <View style={[styles.syncActions, { flexDirection: rowDir }]}>
              <Pressable
                onPress={() => router.push('/(auth)/register')}
                style={({ pressed }) => [styles.syncPrimaryBtn, pressed && styles.pressed]}
                accessibilityRole="button"
              >
                <UserPlus size={15} color={colors.textInverse} />
                <Text style={styles.syncPrimaryText}>{t.auth.createAccountLink}</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push('/(auth)/login')}
                style={({ pressed }) => [styles.syncSecondaryBtn, pressed && styles.pressed]}
                accessibilityRole="button"
              >
                <LogIn size={15} color={colors.emeraldDark} />
                <Text style={styles.syncSecondaryText}>{t.auth.signInLink}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  scrollContent: { flexGrow: 1, backgroundColor: colors.ivory, paddingBottom: spacing.xxl + 12 },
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
    width: 84,
    height: 84,
    borderRadius: radius.pill,
    borderWidth: 2.5,
    borderColor: colors.gold,
    overflow: 'hidden',
    backgroundColor: colors.emeraldDeep,
    ...shadows.gold,
  },
  logo: { width: '100%', height: '100%' },
  brandTitle: { color: colors.textInverse, fontSize: 22, fontFamily: fonts.extraBold },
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
  heroAyah: {
    color: 'rgba(249, 245, 236, 0.88)',
    fontSize: 14,
    fontFamily: fonts.quran,
    textAlign: 'center',
    marginTop: 4,
    paddingHorizontal: spacing.md,
  },
  mainCard: {
    marginTop: -22,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderMint,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  cardHeader: { gap: 4 },
  heading: { fontSize: 19, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  desc: { fontSize: 13, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 21 },
  quickAuthRow: { gap: spacing.sm },
  quickAuthBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
  },
  quickAuthPrimary: {
    backgroundColor: colors.emeraldSoft,
    borderColor: colors.borderMint,
  },
  quickAuthPrimaryText: {
    fontSize: 13,
    fontFamily: fonts.bold,
    color: colors.emeraldDark,
  },
  quickAuthKid: {
    backgroundColor: colors.goldSoft,
    borderColor: 'rgba(181, 137, 46, 0.35)',
  },
  quickAuthKidText: {
    fontSize: 13,
    fontFamily: fonts.bold,
    color: colors.goldDark,
  },
  webTrialLookupBtn: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderMint,
    backgroundColor: colors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: spacing.md,
  },
  webTrialLookupText: {
    fontSize: 12,
    fontFamily: fonts.bold,
    color: colors.emeraldDark,
  },
  section: {
    marginTop: spacing.xl,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  sectionHeadRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  sectionTitle: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  guestPill: {
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  guestPillText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  stack: { gap: spacing.sm },
  trialCard: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1.2,
    borderColor: colors.emerald,
    padding: spacing.lg,
    gap: spacing.xs,
    ...shadows.card,
  },
  trialTopRow: { alignItems: 'center', justifyContent: 'space-between' },
  trialBadge: {
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  trialBadgeText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  dismissBtn: { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  trialName: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.textPrimary, marginTop: 2 },
  trialMeta: { fontSize: 12, fontFamily: fonts.medium, color: colors.textSecondary },
  trialActionsRow: { gap: spacing.sm, marginTop: spacing.sm, flexWrap: 'wrap' },
  trackBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    backgroundColor: colors.emerald,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
  },
  trackBtnText: { fontSize: 12, fontFamily: fonts.bold, color: colors.textInverse },
  activateBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: colors.borderMint,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
  },
  activateBtnText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  exploreCard: {
    width: '47%',
    flexGrow: 1,
    minWidth: 148,
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    gap: 8,
    ...shadows.card,
  },
  exploreTop: { alignItems: 'center', justifyContent: 'space-between' },
  exploreIconBox: {
    width: 42,
    height: 42,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniBadge: {
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  miniBadgeText: { fontSize: 10, fontFamily: fonts.bold },
  exploreTitle: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.textPrimary },
  exploreSub: { fontSize: 12, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 18 },
  exploreFoot: { alignItems: 'center', gap: 4, marginTop: 2 },
  exploreLink: { fontSize: 12, fontFamily: fonts.bold, color: colors.emerald },
  syncCard: {
    backgroundColor: colors.cream,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  syncTitle: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  syncDesc: { fontSize: 12, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 20 },
  syncActions: { gap: spacing.sm, marginTop: spacing.xs },
  syncPrimaryBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.emerald,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  syncPrimaryText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textInverse },
  syncSecondaryBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.borderMint,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  syncSecondaryText: { fontSize: 13, fontFamily: fonts.bold, color: colors.emeraldDark },
  pressed: { opacity: 0.88, transform: [{ scale: 0.99 }] },
});
