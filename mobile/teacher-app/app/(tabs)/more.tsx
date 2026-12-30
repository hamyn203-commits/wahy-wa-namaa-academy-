import React, { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  Award,
  BarChart3,
  Bell,
  BookOpenCheck,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Film,
  Globe,
  GraduationCap,
  LogOut,
  Megaphone,
  Moon,
  Sparkles,
  Star,
  Sun,
  Timer,
  UserRound,
  Wallet,
  X,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { APP_VERSION } from '../../src/lib/config';
import { parseLiveRoomInviteInput } from '../../src/lib/contracts';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../../src/theme/tokens';

export default function TeacherMoreScreen() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const { isDark, palette, toggleTheme } = useTheme();
  const { isRTL, t, toggleLocale } = useI18n();
  const [trainingModalOpen, setTrainingModalOpen] = useState(false);
  const [trainingLink, setTrainingLink] = useState('');
  const [trainingError, setTrainingError] = useState('');
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const Chevron = isRTL ? ChevronLeft : ChevronRight;

  const tealBg = isDark ? '#123236' : colors.tealSoft;
  const tealFg = isDark ? '#5EEAD4' : colors.teal;
  const infoBg = isDark ? '#142645' : colors.infoSoft;
  const infoFg = isDark ? '#93C5FD' : colors.info;
  const dangerBg = isDark ? '#3B181B' : colors.dangerSoft;

  const menuGroups = [
    {
      id: 'growth',
      title: isRTL ? 'البورتفوليو والنمو الشخصي' : 'Portfolio & Growth',
      items: [
        { key: 'portfolio', label: isRTL ? 'معرض أعمالي ومشاركة ملفي' : 'My Portfolio & Share Link', sub: isRTL ? 'رفع التلاوات والفيديوهات والمنشورات والألبومات' : 'Publish recitations, videos, posts & albums', route: '/portfolio' as const, icon: Film, color: palette.emerald, bg: palette.emeraldSoft },
        { key: 'career-cv', label: isRTL ? 'السجل المهني، الإجازات والـ QR' : 'Career, Ijazah Vault & QR Card', sub: isRTL ? 'المسار المهني + خزانة الإجازات الموثّقة + السيرة PDF' : 'Career timeline, verified Ijazahs & QR CV', route: '/career-cv' as const, icon: Award, color: palette.gold, bg: palette.goldSoft },
        { key: 'profile', label: t.home.profile, route: '/profile' as const, icon: UserRound, color: palette.emerald, bg: palette.emeraldSoft },
        { key: 'reviews', label: t.home.reviews, route: '/reviews' as const, icon: Star, color: palette.gold, bg: palette.goldSoft },
        { key: 'analytics', label: t.home.analytics, route: '/analytics' as const, icon: BarChart3, color: infoFg, bg: infoBg },
      ],
    },
    {
      id: 'teaching',
      title: isRTL ? 'أدوات التدريس والحلقة' : 'Classroom & Teaching Tools',
      items: [
        { key: 'mushaf', label: isRTL ? 'مصحف التصحيح وخريطة الختمة' : 'Mushaf Board & Khatmah', route: '/mushaf-board' as const, icon: BookOpenCheck, color: palette.emerald, bg: palette.emeraldSoft },
        { key: 'queue', label: isRTL ? 'طابور التسميع الحي للحلقة' : 'Live Circle Queue', route: '/circle-queue' as const, icon: Timer, color: tealFg, bg: tealBg },
        { key: 'ai', label: isRTL ? 'مساعد المعلم الذكي (AI)' : 'AI Teacher Copilot', route: '/ai-copilot' as const, icon: Sparkles, color: palette.emerald, bg: palette.emeraldSoft },
        { key: 'award', label: isRTL ? 'بطاقة إنجاز الطالب للواتساب' : 'Student Achievement Card', route: '/achievement-card' as const, icon: Award, color: palette.gold, bg: palette.goldSoft },
      ],
    },
    {
      id: 'operations',
      title: isRTL ? 'الجدول والمالية والتواصل' : 'Schedule, Finance & Updates',
      items: [
        { key: 'schedule', label: t.home.schedule, route: '/schedule' as const, icon: CalendarDays, color: palette.emerald, bg: palette.emeraldSoft },
        { key: 'wallet', label: t.home.wallet, route: '/wallet' as const, icon: Wallet, color: palette.gold, bg: palette.goldSoft },
        { key: 'updates', label: t.home.updates, route: '/updates' as const, icon: Megaphone, color: tealFg, bg: tealBg },
        { key: 'notifications', label: t.home.notifications, route: '/notifications' as const, icon: Bell, color: palette.emerald, bg: palette.emeraldSoft },
      ],
    },
  ];

  const confirmLogout = () => {
    Alert.alert(t.more.logout, t.more.logoutConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      { text: t.more.logout, style: 'destructive', onPress: () => void logout() },
    ]);
  };

  const handleJoinTrainingRoom = () => {
    setTrainingError('');
    const parsed = parseLiveRoomInviteInput(trainingLink);
    if (!parsed || !parsed.roomId.startsWith('training_') || !parsed.invite) {
      setTrainingError(
        isRTL
          ? 'يرجى لصق رابط دعوة غرفة التدريب الكامل المرسل من الإدارة.'
          : 'Please paste the full training invite link sent by management.'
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

  const displayEmail =
    user?.email && !user.email.endsWith('@phone.wahywanamaa.local') ? user.email : user?.phone || '';
  const heroSubtitle = [user?.name, displayEmail].filter(Boolean).join(' • ');

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <IslamicHero
          title={t.more.title}
          subtitle={heroSubtitle}
          isRTL={isRTL}
          compact
        />

        <View style={styles.body}>
          {menuGroups.map((group) => (
            <View key={group.id} style={styles.groupBlock}>
              <Text style={[styles.groupTitle, { textAlign: align, color: palette.textSecondary }]}>
                {group.title}
              </Text>
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                {group.items.map((item, idx) => {
                  const Icon = item.icon;
                  return (
                    <Pressable
                      key={item.key}
                      onPress={() => router.push(item.route)}
                      style={({ pressed }) => [
                        styles.row,
                        { flexDirection: rowDir },
                        idx > 0 && { borderTopWidth: 1, borderTopColor: palette.border },
                        pressed && { backgroundColor: palette.surfaceAlt },
                      ]}
                      accessibilityRole="button"
                    >
                      <View style={[styles.iconBox, { backgroundColor: item.bg }]}>
                        <Icon size={20} color={item.color} />
                      </View>
                      <View style={styles.flex}>
                        <Text style={[styles.rowLabel, { textAlign: align, color: palette.text }]}>{item.label}</Text>
                        {'sub' in item && item.sub ? (
                          <Text style={[styles.rowSub, { textAlign: align, color: palette.textSecondary }]}>
                            {item.sub}
                          </Text>
                        ) : null}
                      </View>
                      <Chevron size={18} color={palette.textTertiary} />
                    </Pressable>
                  );
                })}
                {group.id === 'teaching' ? (
                  <Pressable
                    onPress={() => {
                      setTrainingError('');
                      setTrainingModalOpen(true);
                    }}
                    style={({ pressed }) => [
                      styles.row,
                      { flexDirection: rowDir, borderTopWidth: 1, borderTopColor: palette.border },
                      pressed && { backgroundColor: palette.surfaceAlt },
                    ]}
                    accessibilityRole="button"
                  >
                    <View style={[styles.iconBox, { backgroundColor: palette.emeraldSoft }]}>
                      <GraduationCap size={20} color={palette.emerald} />
                    </View>
                    <View style={styles.flex}>
                      <Text style={[styles.rowLabel, { textAlign: align, color: palette.text }]}>
                        {isRTL ? 'دخول غرفة تدريب فورية (برابط دعوة)' : 'Join Instant Training Room (Invite Link)'}
                      </Text>
                      <Text style={[styles.rowSub, { textAlign: align, color: palette.textSecondary }]}>
                        {isRTL ? 'جلسات التأهيل والتدريب العملي مع مدير الأكاديمية' : 'Live onboarding & practice sessions with the director'}
                      </Text>
                    </View>
                    <Chevron size={18} color={palette.textTertiary} />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}

          <View style={styles.groupBlock}>
            <Text style={[styles.groupTitle, { textAlign: align, color: palette.textSecondary }]}>
              {isRTL ? 'الحساب والإعدادات' : 'Account & Preferences'}
            </Text>
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Pressable
              onPress={toggleLocale}
              style={({ pressed }) => [
                styles.row,
                { flexDirection: rowDir },
                pressed && { backgroundColor: palette.surfaceAlt },
              ]}
              accessibilityRole="button"
            >
              <View style={[styles.iconBox, { backgroundColor: tealBg }]}>
                <Globe size={20} color={tealFg} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.rowLabel, { textAlign: align, color: palette.text }]}>{t.more.language}</Text>
                <Text style={[styles.rowSub, { textAlign: align, color: palette.textSecondary }]}>
                  {t.more.switchToOther}
                </Text>
              </View>
              <Chevron size={18} color={palette.textTertiary} />
            </Pressable>

            <Pressable
              onPress={toggleTheme}
              style={({ pressed }) => [
                styles.row,
                { flexDirection: rowDir, borderTopWidth: 1, borderTopColor: palette.border },
                pressed && { backgroundColor: palette.surfaceAlt },
              ]}
              accessibilityRole="button"
            >
              <View style={[styles.iconBox, { backgroundColor: palette.goldSoft }]}>
                {isDark ? <Sun size={20} color={palette.gold} /> : <Moon size={20} color={palette.gold} />}
              </View>
              <View style={styles.flex}>
                <Text style={[styles.rowLabel, { textAlign: align, color: palette.text }]}>
                  {isRTL ? 'مظهر التطبيق' : 'App Theme'}
                </Text>
                <Text style={[styles.rowSub, { textAlign: align, color: palette.textSecondary }]}>
                  {isDark
                    ? isRTL ? 'الوضع الليلي مفعّل — اضغط للنهاري' : 'Dark Mode — Tap for Light'
                    : isRTL ? 'الوضع النهاري — اضغط لليلي' : 'Light Mode — Tap for Dark'}
                </Text>
              </View>
              <Chevron size={18} color={palette.textTertiary} />
            </Pressable>

            <Pressable
              onPress={confirmLogout}
              style={({ pressed }) => [
                styles.row,
                { flexDirection: rowDir, borderTopWidth: 1, borderTopColor: palette.border },
                pressed && { backgroundColor: palette.surfaceAlt },
              ]}
              accessibilityRole="button"
            >
              <View style={[styles.iconBox, { backgroundColor: dangerBg }]}>
                <LogOut size={20} color={colors.danger} />
              </View>
              <Text style={[styles.rowLabel, styles.dangerLabel, { textAlign: align }]}>
                {t.more.logout}
              </Text>
            </Pressable>
            </View>
          </View>

          <Text style={[styles.versionText, { color: palette.textTertiary }]}>
            {t.more.versionLabel}: v{APP_VERSION}
          </Text>
        </View>
      </ScrollView>

      <Modal
        visible={trainingModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTrainingModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
              <View style={[styles.iconBox, { backgroundColor: palette.emeraldSoft }]}>
                <GraduationCap size={20} color={palette.emerald} />
              </View>
              <Text style={[styles.modalTitle, { textAlign: align, color: palette.text }]}>
                {isRTL ? 'الانضمام لغرفة التدريب الفورية' : 'Join Instant Training Room'}
              </Text>
              <Pressable
                onPress={() => setTrainingModalOpen(false)}
                style={styles.modalClose}
                accessibilityRole="button"
                accessibilityLabel={t.common.cancel}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <Text style={[styles.modalDesc, { textAlign: align, color: palette.textSecondary }]}>
              {isRTL
                ? 'الصق رابط الدعوة المرسل من مدير الأكاديمية أو المشرف للدخول مباشرة إلى الغرفة التدريبية.'
                : 'Paste the invite link sent by your academy director or supervisor to join the training room directly.'}
            </Text>

            <TextInput
              value={trainingLink}
              onChangeText={(val) => {
                setTrainingLink(val);
                if (trainingError) setTrainingError('');
              }}
              placeholder={isRTL ? 'https://.../live/training_...?invite=...' : 'https://.../live/training_...?invite=...'}
              placeholderTextColor={palette.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.modalInput,
                {
                  backgroundColor: palette.surfaceAlt,
                  borderColor: trainingError ? colors.danger : palette.border,
                  color: palette.text,
                  textAlign: 'left',
                },
              ]}
            />

            {trainingError ? (
              <Text style={[styles.modalError, { textAlign: align }]}>{trainingError}</Text>
            ) : null}

            <PrimaryButton
              label={isRTL ? 'دخول الغرفة التدريبية' : 'Enter Training Room'}
              onPress={handleJoinTrainingRoom}
              disabled={!trainingLink.trim()}
              icon={<GraduationCap size={18} color={colors.textInverse} />}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { paddingBottom: spacing.xxl },
  body: { padding: spacing.lg, gap: spacing.lg },
  groupBlock: { gap: spacing.xs },
  groupTitle: {
    fontSize: 12,
    fontFamily: fonts.extraBold,
    paddingHorizontal: 4,
  },
  flex: { flex: 1 },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
    ...shadows.card,
  },
  row: {
    minHeight: TOUCH_MIN + 10,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: 'center',
    gap: spacing.md,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    flex: 1,
    fontSize: 15,
    fontFamily: fonts.bold,
  },
  rowSub: {
    fontSize: 12,
    fontFamily: fonts.medium,
  },
  dangerLabel: { color: colors.danger },
  versionText: {
    textAlign: 'center',
    fontSize: 12,
    fontFamily: fonts.semiBold,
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
    ...shadows.card,
  },
  modalHeader: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  modalTitle: {
    flex: 1,
    fontSize: 16,
    fontFamily: fonts.extraBold,
  },
  modalClose: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDesc: {
    fontSize: 13,
    fontFamily: fonts.regular,
    lineHeight: 21,
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 13,
    fontFamily: fonts.regular,
  },
  modalError: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.danger,
  },
});
