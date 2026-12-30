import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Award, Flame, Gift, Share2, Sparkles, Star } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { api } from '../lib/api';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';

interface WeeklyMilestonePayload {
  milestone?: {
    studentId: string;
    studentName: string;
    periodLabelAr: string;
    periodLabelEn: string;
    sessionsThisWeek: number;
    memorizedJuz: number;
    masteredJuz: number;
    latestSurah: string;
    latestAyahRange: string;
    avgMemorizationScore: number;
    avgTajweedScore: number;
    streakDays: number;
    teacherNote: string;
    badgeTitleAr: string;
    badgeTitleEn: string;
  };
  referral?: {
    code: string;
    freeTrialLink: string;
  };
  shareTextAr?: string;
  shareTextEn?: string;
}

interface WeeklyMilestoneCardProps {
  studentId?: string;
  showReferralShortcut?: boolean;
}

export function WeeklyMilestoneCard({
  studentId,
  showReferralShortcut = true,
}: WeeklyMilestoneCardProps) {
  const router = useRouter();
  const { locale, isRTL } = useI18n();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [data, setData] = useState<WeeklyMilestonePayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
    api
      .get<WeeklyMilestonePayload>(`/api/referrals/weekly-milestone${qs}`, { auth: true })
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [studentId]);

  if (loading) {
    return (
      <View style={styles.loadingCard}>
        <ActivityIndicator size="small" color={colors.gold} />
        <Text style={styles.loadingText}>
          {locale === 'ar' ? 'جارٍ تجهيز بطاقة إنجاز الأسبوع...' : 'Preparing weekly milestone card...'}
        </Text>
      </View>
    );
  }

  if (!data?.milestone) return null;

  const m = data.milestone;
  const shareMessage = locale === 'ar' ? (data.shareTextAr || '') : (data.shareTextEn || data.shareTextAr || '');
  const freeTrialLink = data.referral?.freeTrialLink || '';

  const handleShare = async () => {
    if (!shareMessage) return;
    try {
      await Share.share({
        message: shareMessage,
        ...(freeTrialLink ? { url: freeTrialLink } : {}),
      });
    } catch {
      // User dismissed native share sheet
    }
  };

  return (
    <View style={styles.card}>
      <View style={[styles.topRow, { flexDirection: rowDir }]}>
        <View style={[styles.badgePill, { flexDirection: rowDir }]}>
          <Sparkles size={13} color={colors.emeraldNight} />
          <Text style={styles.badgeText}>
            {locale === 'ar' ? 'بطاقة إنجاز الأسبوع' : 'Weekly Milestone Card'}
          </Text>
        </View>
        <Text style={styles.periodText}>
          {locale === 'ar' ? m.periodLabelAr : m.periodLabelEn}
        </Text>
      </View>

      <Text style={[styles.studentTitle, { textAlign: align }]} numberOfLines={1}>
        {m.studentName}
      </Text>
      <View style={[styles.crestRow, { flexDirection: rowDir }]}>
        <Award size={15} color={colors.goldBright} />
        <Text style={[styles.crestText, { textAlign: align }]}>
          {locale === 'ar' ? m.badgeTitleAr : m.badgeTitleEn}
        </Text>
      </View>

      <View style={[styles.statsRow, { flexDirection: rowDir }]}>
        <View style={styles.statTile}>
          <Text style={styles.statVal}>{m.sessionsThisWeek}</Text>
          <Text style={styles.statLabel}>
            {locale === 'ar' ? 'حصص الأسبوع' : 'Sessions'}
          </Text>
        </View>
        <View style={styles.statTile}>
          <Text style={styles.statVal}>{m.memorizedJuz}/30</Text>
          <Text style={styles.statLabel}>
            {locale === 'ar' ? 'الأجزاء' : 'Juz'}
          </Text>
        </View>
        <View style={styles.statTile}>
          <View style={styles.statValInline}>
            {m.avgMemorizationScore > 0 ? (
              <>
                <Star size={14} color={colors.goldBright} fill={colors.goldBright} />
                <Text style={styles.statVal}>{m.avgMemorizationScore}</Text>
              </>
            ) : (
              <>
                <Flame size={14} color={colors.goldBright} />
                <Text style={styles.statVal}>{m.streakDays}</Text>
              </>
            )}
          </View>
          <Text style={styles.statLabel}>
            {m.avgMemorizationScore > 0
              ? (locale === 'ar' ? 'الإتقان /5' : 'Mastery /5')
              : (locale === 'ar' ? 'أيام التزام' : 'Day Streak')}
          </Text>
        </View>
      </View>

      {m.latestSurah ? (
        <View style={styles.surahBanner}>
          <Text style={[styles.surahText, { textAlign: align }]} numberOfLines={2}>
            📖 {locale === 'ar' ? 'آخر تسميع:' : 'Latest recitation:'} {m.latestSurah}
            {m.latestAyahRange ? ` (${m.latestAyahRange})` : ''}
          </Text>
        </View>
      ) : null}

      <View style={[styles.actionsRow, { flexDirection: rowDir }]}>
        <Pressable
          onPress={() => void handleShare()}
          style={[styles.shareBtn, { flexDirection: rowDir }]}
          accessibilityRole="button"
        >
          <Share2 size={16} color={colors.emeraldNight} />
          <Text style={styles.shareBtnText}>
            {locale === 'ar' ? 'مشاركة البطاقة على واتساب' : 'Share Card on WhatsApp'}
          </Text>
        </Pressable>

        {showReferralShortcut ? (
          <Pressable
            onPress={() => router.push('/referrals')}
            style={[styles.giftBtn, { flexDirection: rowDir }]}
            accessibilityRole="button"
          >
            <Gift size={15} color={colors.goldBright} />
            <Text style={styles.giftBtnText}>
              {locale === 'ar' ? 'حصص هدية' : 'Gift Sessions'}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingCard: {
    backgroundColor: colors.emeraldNight,
    borderRadius: radius.xl,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  loadingText: {
    color: colors.mint,
    fontSize: 12,
    fontFamily: fonts.medium,
  },
  card: {
    backgroundColor: colors.emeraldNight,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.elevated,
  },
  topRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  badgePill: {
    backgroundColor: colors.gold,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    alignItems: 'center',
    gap: 5,
  },
  badgeText: {
    color: colors.emeraldNight,
    fontSize: 11,
    fontFamily: fonts.extraBold,
  },
  periodText: {
    color: colors.mint,
    fontSize: 11,
    fontFamily: fonts.semiBold,
  },
  studentTitle: {
    color: colors.white,
    fontSize: 19,
    fontFamily: fonts.extraBold,
    marginTop: 2,
  },
  crestRow: {
    alignItems: 'center',
    gap: 6,
  },
  crestText: {
    color: colors.goldBright,
    fontSize: 12,
    fontFamily: fonts.bold,
  },
  statsRow: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  statTile: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(214, 179, 106, 0.28)',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    alignItems: 'center',
    gap: 2,
  },
  statValInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statVal: {
    color: colors.white,
    fontSize: 16,
    fontFamily: fonts.extraBold,
  },
  statLabel: {
    color: colors.mint,
    fontSize: 10,
    fontFamily: fonts.semiBold,
  },
  surahBanner: {
    backgroundColor: 'rgba(10, 92, 68, 0.45)',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  surahText: {
    color: colors.ivory,
    fontSize: 12,
    fontFamily: fonts.semiBold,
    lineHeight: 19,
  },
  actionsRow: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  shareBtn: {
    flex: 1,
    minHeight: 44,
    backgroundColor: colors.gold,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    gap: 6,
  },
  shareBtnText: {
    color: colors.emeraldNight,
    fontSize: 12,
    fontFamily: fonts.extraBold,
  },
  giftBtn: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  giftBtnText: {
    color: colors.goldBright,
    fontSize: 12,
    fontFamily: fonts.bold,
  },
});
