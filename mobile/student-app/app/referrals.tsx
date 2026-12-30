import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import {
  Award,
  CheckCircle2,
  Clock,
  Copy,
  Gift,
  Share2,
  Sparkles,
  Users,
} from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { api } from '../src/lib/api';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

interface ReferralItem {
  _id: string;
  status: 'pending' | 'active' | 'rewarded';
  createdAt?: string;
  referee?: { name?: string; createdAt?: string } | null;
}

interface RewardItem {
  _id: string;
  type?: string;
  points: number;
  description?: string;
  createdAt?: string;
}

interface ReferralHubPayload {
  code?: string | null;
  link?: string | null;
  freeTrialLink?: string | null;
  giftSessions?: {
    pointsPerGiftSession: number;
    earnedGiftSessions: number;
    pointsIntoCurrentGift: number;
    pointsToNextGift: number;
    progressPercent: number;
  };
  shareCopy?: { ar?: string; en?: string };
  stats?: {
    totalInvites: number;
    active: number;
    pending: number;
    totalPoints: number;
    earnedGiftSessions?: number;
  };
  referrals?: ReferralItem[];
  rewards?: RewardItem[];
}

export default function ReferralsScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [data, setData] = useState<ReferralHubPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadHub = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true);
    else setLoading(true);
    setLoadError(false);
    try {
      const res = await api.get<ReferralHubPayload>('/api/referrals/my', { auth: true });
      setData(res);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadHub(false);
  }, [loadHub]);

  const inviteUrl = data?.freeTrialLink || data?.link || '';
  const code = data?.code || '';
  const gift = data?.giftSessions || {
    pointsPerGiftSession: 150,
    earnedGiftSessions: Math.floor((data?.stats?.totalPoints || 0) / 150),
    pointsIntoCurrentGift: (data?.stats?.totalPoints || 0) % 150,
    pointsToNextGift: 150 - ((data?.stats?.totalPoints || 0) % 150),
    progressPercent: Math.round((((data?.stats?.totalPoints || 0) % 150) / 150) * 100),
  };

  const handleCopy = async (value: string, successAr: string, successEn: string) => {
    if (!value) return;
    await Clipboard.setStringAsync(value);
    Alert.alert(t.brandShort, locale === 'ar' ? successAr : successEn);
  };

  const handleShareInvite = async () => {
    const message =
      (locale === 'ar' ? data?.shareCopy?.ar : data?.shareCopy?.en)
      || (locale === 'ar'
        ? `🌿 اهدِ قريبك حصة تقييم قرآنية مجانية في أكاديمية وَحْيٌ وَنَمَاء:\n${inviteUrl}`
        : `🌿 Gift a friend a free 1-on-1 Quran assessment at Wahy Wa Namaa Academy:\n${inviteUrl}`);
    try {
      await Share.share({ message, ...(inviteUrl ? { url: inviteUrl } : {}) });
    } catch {
      // User dismissed share sheet
    }
  };

  const steps = locale === 'ar'
    ? [
        '١. شارك رابط الحصة المجانية الخاص بك مع قريب أو صديق.',
        '٢. يحجز صديقك حصته التجريبية المجانية في 30 ثانية بدون كلمة مرور.',
        '٣. عند إتمامه أول حصة، تحصل على 150 نقطة = حصة قرآنية هدية مجانية!',
      ]
    : [
        '1. Share your personal free-trial link with family or friends.',
        '2. They book a free 1-on-1 Quran assessment in 30 seconds.',
        '3. When they complete their first class, you earn 150 points = 1 Gift Session!',
      ];

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <IslamicHero
        title={locale === 'ar' ? 'اهدِ حصة مجانية واحصل على هدية' : 'Gift a Free Trial, Earn a Class'}
        subtitle={
          locale === 'ar'
            ? 'الدال على الخير كفاعله — شارك رحلة القرآن مع من تحب واكسب حصصاً هدية.'
            : 'Share the Quran journey with loved ones and unlock complimentary gift sessions.'
        }
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => loadHub(true)} tintColor={colors.emerald} />
        }
      >
        {loading ? (
          <SkeletonCard lines={4} />
        ) : loadError || !data ? (
          <StateView
            mode="error"
            title={locale === 'ar' ? 'تعذّر تحميل برنامج الهدايا' : 'Could not load referral hub'}
            description={locale === 'ar' ? 'تأكد من اتصالك بالإنترنت وحاول مرة أخرى.' : 'Check your connection and try again.'}
            actionLabel={locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}
            onAction={() => void loadHub(false)}
          />
        ) : (
          <>
            {/* Sovereign Gift Session Meter */}
            <View style={styles.heroCard}>
              <View style={[styles.heroTop, { flexDirection: rowDir }]}>
                <View style={styles.giftIconWrap}>
                  <Gift size={24} color={colors.emeraldNight} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.heroKicker, { textAlign: align }]}>
                    {locale === 'ar' ? 'رصيدك من حصص الهدايا' : 'Earned Gift Sessions'}
                  </Text>
                  <Text style={[styles.heroCount, { textAlign: align }]}>
                    {gift.earnedGiftSessions}{' '}
                    {locale === 'ar' ? 'حصة هدية' : gift.earnedGiftSessions === 1 ? 'Gift Session' : 'Gift Sessions'}
                  </Text>
                </View>
              </View>

              <View style={styles.meterWrap}>
                <View style={styles.meterTrack}>
                  <View style={[styles.meterFill, { width: `${Math.max(6, gift.progressPercent)}%` }]} />
                </View>
                <Text style={[styles.meterText, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `${gift.pointsIntoCurrentGift} / ${gift.pointsPerGiftSession} نقطة — متبقٍّ ${gift.pointsToNextGift} نقطة على الحصة الهدية القادمة`
                    : `${gift.pointsIntoCurrentGift} / ${gift.pointsPerGiftSession} pts — ${gift.pointsToNextGift} pts to next gift session`}
                </Text>
              </View>

              <View style={[styles.statsStrip, { flexDirection: rowDir }]}>
                <View style={styles.statPill}>
                  <Text style={styles.statPillVal}>{data.stats?.totalInvites || 0}</Text>
                  <Text style={styles.statPillLbl}>{locale === 'ar' ? 'دعوات' : 'Invites'}</Text>
                </View>
                <View style={styles.statPill}>
                  <Text style={styles.statPillVal}>{data.stats?.active || 0}</Text>
                  <Text style={styles.statPillLbl}>{locale === 'ar' ? 'مكتملة' : 'Completed'}</Text>
                </View>
                <View style={styles.statPill}>
                  <Text style={styles.statPillVal}>{data.stats?.totalPoints || 0}</Text>
                  <Text style={styles.statPillLbl}>{locale === 'ar' ? 'نقطة' : 'Points'}</Text>
                </View>
              </View>
            </View>

            {/* Share & Code Card */}
            <View style={styles.card}>
              <View style={[styles.cardHead, { flexDirection: rowDir }]}>
                <Sparkles size={18} color={colors.goldDark} />
                <Text style={[styles.cardTitle, { textAlign: align }]}>
                  {locale === 'ar' ? 'رابط الدعوة الشخصي (حصة مجانية مباشرة)' : 'Your Personal Free-Trial Invite Link'}
                </Text>
              </View>

              <View style={[styles.codeBox, { flexDirection: rowDir }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.codeLabel, { textAlign: align }]}>
                    {locale === 'ar' ? 'رمز الدعوة الخاص بك' : 'Your Invite Code'}
                  </Text>
                  <Text style={[styles.codeValue, { textAlign: align }]}>{code || '—'}</Text>
                </View>
                <Pressable
                  onPress={() => void handleCopy(code, 'تم نسخ رمز الدعوة', 'Invite code copied')}
                  style={[styles.copyChip, { flexDirection: rowDir }]}
                  accessibilityRole="button"
                >
                  <Copy size={14} color={colors.emerald} />
                  <Text style={styles.copyChipText}>{locale === 'ar' ? 'نسخ الرمز' : 'Copy Code'}</Text>
                </Pressable>
              </View>

              <PrimaryButton
                label={locale === 'ar' ? 'مشاركة رابط الحصة المجانية عبر واتساب' : 'Share Free Trial Link on WhatsApp'}
                variant="gold"
                onPress={() => void handleShareInvite()}
                icon={<Share2 size={16} color={colors.emeraldNight} />}
              />

              <PrimaryButton
                label={locale === 'ar' ? 'نسخ الرابط الكامل' : 'Copy Direct Invite Link'}
                variant="secondary"
                onPress={() => void handleCopy(inviteUrl, 'تم نسخ رابط الدعوة بنجاح', 'Invite link copied')}
                icon={<Copy size={15} color={colors.emerald} />}
              />
            </View>

            {/* How it works */}
            <View style={styles.card}>
              <Text style={[styles.cardTitle, { textAlign: align }]}>
                {locale === 'ar' ? 'كيف تحصل على حصتك الهدية؟' : 'How Gift Sessions Work'}
              </Text>
              {steps.map((line) => (
                <Text key={line} style={[styles.stepLine, { textAlign: align }]}>
                  {line}
                </Text>
              ))}
            </View>

            {/* Invited Friends Ledger */}
            <View style={styles.card}>
              <View style={[styles.cardHead, { flexDirection: rowDir }]}>
                <Users size={18} color={colors.emerald} />
                <Text style={[styles.cardTitle, { textAlign: align }]}>
                  {locale === 'ar' ? 'سجل الدعوات والمكافآت' : 'Invites & Rewards History'}
                </Text>
              </View>

              {(data.referrals || []).length === 0 ? (
                <Text style={[styles.emptyText, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'لم يسجّل أحد عبر رابطك بعد — ابدأ بمشاركة رابط الحصة المجانية مع أسرتك وأصدقائك!'
                    : 'No invites yet — share your free trial link with family and friends to start earning!'}
                </Text>
              ) : (
                (data.referrals || []).map((item) => {
                  const done = item.status === 'rewarded' || item.status === 'active';
                  return (
                    <View key={item._id} style={[styles.historyRow, { flexDirection: rowDir }]}>
                      {done ? (
                        <CheckCircle2 size={17} color={colors.emerald} />
                      ) : (
                        <Clock size={17} color={colors.goldDark} />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.historyName, { textAlign: align }]}>
                          {item.referee?.name || (locale === 'ar' ? 'مدعو جديد' : 'Invited Learner')}
                        </Text>
                        <Text style={[styles.historyStatus, { textAlign: align }]}>
                          {item.status === 'rewarded'
                            ? (locale === 'ar' ? 'مكافأة مضافة ✅' : 'Reward Credited ✅')
                            : item.status === 'active'
                              ? (locale === 'ar' ? 'حساب نشط' : 'Active Account')
                              : (locale === 'ar' ? 'بانتظار إتمام أول حصة' : 'Awaiting First Class')}
                        </Text>
                      </View>
                    </View>
                  );
                })
              )}

              {(data.rewards || []).length > 0 ? (
                <View style={styles.rewardsBox}>
                  {(data.rewards || []).slice(0, 6).map((rw) => (
                    <View key={rw._id} style={[styles.rewardRow, { flexDirection: rowDir }]}>
                      <Award size={15} color={colors.goldDark} />
                      <Text style={[styles.rewardDesc, { textAlign: align }]} numberOfLines={1}>
                        {rw.description || (locale === 'ar' ? 'مكافأة إحالة' : 'Referral Reward')}
                      </Text>
                      <Text style={styles.rewardPts}>+{rw.points}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  scroll: { flex: 1, backgroundColor: colors.ivory },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  heroCard: {
    backgroundColor: colors.emeraldNight,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.gold,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  heroTop: { alignItems: 'center', gap: spacing.md },
  giftIconWrap: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroKicker: { color: colors.mint, fontSize: 12, fontFamily: fonts.semiBold },
  heroCount: { color: colors.white, fontSize: 22, fontFamily: fonts.extraBold },
  meterWrap: { gap: 6 },
  meterTrack: {
    height: 9,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  meterFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: colors.gold,
  },
  meterText: { color: colors.goldBright, fontSize: 11, fontFamily: fonts.bold },
  statsStrip: { gap: spacing.sm },
  statPill: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  statPillVal: { color: colors.white, fontSize: 16, fontFamily: fonts.extraBold },
  statPillLbl: { color: colors.mint, fontSize: 10, fontFamily: fonts.semiBold },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderMint,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  cardHead: { alignItems: 'center', gap: spacing.sm },
  cardTitle: { flex: 1, fontSize: 15, fontFamily: fonts.extraBold, color: colors.textPrimary },
  codeBox: {
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.sand,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  codeLabel: { fontSize: 11, fontFamily: fonts.medium, color: colors.textSecondary },
  codeValue: { fontSize: 20, fontFamily: fonts.extraBold, color: colors.emeraldDeep, letterSpacing: 1.5 },
  copyChip: {
    backgroundColor: colors.white,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.emerald,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 5,
  },
  copyChipText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emerald },
  stepLine: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary, lineHeight: 22 },
  emptyText: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary, lineHeight: 20 },
  historyRow: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMint,
  },
  historyName: { fontSize: 14, fontFamily: fonts.bold, color: colors.textPrimary },
  historyStatus: { fontSize: 11, fontFamily: fonts.medium, color: colors.textSecondary },
  rewardsBox: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.sand,
    gap: spacing.xs,
  },
  rewardRow: { alignItems: 'center', gap: spacing.sm },
  rewardDesc: { flex: 1, fontSize: 12, fontFamily: fonts.medium, color: colors.textSecondary },
  rewardPts: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emerald },
});
