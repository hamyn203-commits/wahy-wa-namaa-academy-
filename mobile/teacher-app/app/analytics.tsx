import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { BookOpenCheck, CalendarClock, CalendarRange, TrendingUp, Wallet } from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { formatCurrency } from '../src/lib/formatters';
import { TeacherAnalytics } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { SkeletonDashboard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { StatTile } from '../src/components/StatTile';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

function formatMonthLabel(rawMonth: string, locale: 'ar' | 'en'): string {
  const match = /^(\d{4})-(\d{2})$/.exec(String(rawMonth || '').trim());
  if (!match) return rawMonth;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  if (Number.isNaN(date.getTime())) return rawMonth;
  try {
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
      month: 'short',
      year: '2-digit',
    }).format(date);
  } catch {
    return rawMonth;
  }
}

export default function TeacherAnalyticsScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [currency, setCurrency] = useState<'EGP' | 'USD'>('EGP');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<TeacherAnalytics | null>(null);

  const loadAnalytics = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await api.get<TeacherAnalytics>('/api/teachers/dashboard/analytics', { auth: true });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric]);

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  const activeEarnings = data?.earningsByCurrency?.[currency] || {
    daily: currency === 'EGP' ? (data?.earnings?.daily ?? 0) : 0,
    weekly: currency === 'EGP' ? (data?.earnings?.weekly ?? 0) : 0,
    monthly: currency === 'EGP' ? (data?.earnings?.monthly ?? 0) : 0,
  };
  const monthlyRevenue = data?.monthlyRevenueByCurrency?.[currency] || [];
  const maxCount = Math.max(1, ...(data?.monthlySessions || []).map((m) => m.count));
  const maxRevenue = Math.max(1, ...monthlyRevenue.map((m) => m.amount));

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={t.analytics.title}
        subtitle={t.analytics.subtitle}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadAnalytics(true)} tintColor={palette.emerald} />
        }
      >
        {/* Dual-Currency Switcher */}
        <View style={[styles.currencyRow, { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border }]}>
          {(['EGP', 'USD'] as const).map((cur) => {
            const active = currency === cur;
            return (
              <Pressable
                key={cur}
                onPress={() => setCurrency(cur)}
                style={[styles.currencyBtn, active && styles.currencyBtnActive]}
              >
                <Text style={[styles.currencyText, { color: active ? colors.white : palette.textSecondary }]}>
                  {cur === 'EGP' ? (ar ? 'جنيه مصري (EGP)' : 'Egyptian Pound (EGP)') : (ar ? 'دولار أمريكي (USD)' : 'US Dollar (USD)')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {loading ? (
          <SkeletonDashboard />
        ) : error ? (
          <StateView
            mode="error"
            title={t.common.errorTitle}
            description={error}
            actionLabel={t.common.retry}
            onAction={() => void loadAnalytics(false)}
          />
        ) : (
          <>
            <View style={styles.grid}>
              <StatTile
                label={t.analytics.dailyEarn}
                value={formatCurrency(activeEarnings.daily, currency, locale)}
                accent="gold"
                isRTL={isRTL}
                icon={<Wallet size={18} color={palette.gold} />}
              />
              <StatTile
                label={ar ? 'أرباح هذا الأسبوع' : 'Weekly Earnings'}
                value={formatCurrency(activeEarnings.weekly, currency, locale)}
                accent="teal"
                isRTL={isRTL}
                icon={<CalendarRange size={18} color={palette.emerald} />}
              />
              <StatTile
                label={t.analytics.monthlyEarn}
                value={formatCurrency(activeEarnings.monthly, currency, locale)}
                accent="emerald"
                isRTL={isRTL}
                icon={<Wallet size={18} color={palette.emerald} />}
              />
              <StatTile
                label={t.analytics.conversion}
                value={`${data?.trialConversion?.rate ?? 0}%`}
                accent="teal"
                isRTL={isRTL}
                icon={<TrendingUp size={18} color={palette.emerald} />}
              />
              <StatTile
                label={t.analytics.hwRate}
                value={`${data?.homework?.completionRate ?? 0}%`}
                accent="emerald"
                isRTL={isRTL}
                icon={<BookOpenCheck size={18} color={palette.emerald} />}
              />
              <StatTile
                label={t.analytics.upcoming7}
                value={data?.upcomingSevenDays ?? 0}
                accent="gold"
                isRTL={isRTL}
                icon={<CalendarClock size={18} color={palette.gold} />}
              />
            </View>

            {/* Trial-to-Paid Conversion Funnel Breakdown */}
            {data?.trialConversion ? (
              <View style={[styles.chartCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                  {ar ? 'قمع تحويل الحصص التجريبية' : 'Trial-to-Paid Conversion Funnel'}
                </Text>
                <Text style={[styles.emptyLine, { textAlign: align, color: palette.textSecondary }]}>
                  {ar
                    ? `أتممت ${data.trialConversion.completedTrials} حصة تجريبية • استمر منهم ${data.trialConversion.converted} طالب في حصص منتظمة (${data.trialConversion.rate}%)`
                    : `Completed ${data.trialConversion.completedTrials} trials • ${data.trialConversion.converted} converted to ongoing lessons (${data.trialConversion.rate}%)`}
                </Text>
                <View style={[styles.barTrack, { backgroundColor: palette.surfaceAlt }]}>
                  <View
                    style={[
                      styles.barFill,
                      {
                        width: `${Math.max(data.trialConversion.rate > 0 ? 8 : 0, data.trialConversion.rate)}%`,
                        backgroundColor: colors.gold,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            {/* Monthly Revenue Chart (Selected Currency) */}
            <View style={[styles.chartCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                {ar ? `الإيراد الشهري (${currency})` : `Monthly Revenue (${currency})`}
              </Text>
              {monthlyRevenue.length === 0 ? (
                <Text style={[styles.emptyLine, { textAlign: align, color: palette.textSecondary }]}>
                  {ar ? `لا توجد أرباح مسجلة بعملة ${currency} خلال آخر 6 أشهر.` : `No ${currency} revenue recorded in the last 6 months.`}
                </Text>
              ) : (
                monthlyRevenue.map((row) => {
                  const pct = row.amount <= 0 ? 0 : Math.max(8, Math.round((row.amount / maxRevenue) * 100));
                  return (
                    <View key={row.month} style={[styles.barRow, { flexDirection: rowDir }]}>
                      <Text style={[styles.monthText, { color: palette.textSecondary }]} numberOfLines={1}>
                        {formatMonthLabel(row.month, locale)}
                      </Text>
                      <View style={[styles.barTrack, { backgroundColor: palette.surfaceAlt }]}>
                        <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: palette.gold }]} />
                      </View>
                      <Text style={[styles.amountText, { color: palette.gold }]} numberOfLines={1}>
                        {formatCurrency(row.amount, currency, locale)}
                      </Text>
                    </View>
                  );
                })
              )}
            </View>

            {/* Monthly Sessions Chart */}
            <View style={[styles.chartCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                {t.analytics.monthlyChartTitle}
              </Text>
              {(data?.monthlySessions || []).length === 0 ? (
                <Text style={[styles.emptyLine, { textAlign: align, color: palette.textSecondary }]}>
                  {t.sessions.emptyCompleted}
                </Text>
              ) : (
                (data?.monthlySessions || []).map((row) => {
                  const pct = row.count === 0 ? 0 : Math.max(8, Math.round((row.count / maxCount) * 100));
                  return (
                    <View key={row.month} style={[styles.barRow, { flexDirection: rowDir }]}>
                      <Text style={[styles.monthText, { color: palette.textSecondary }]} numberOfLines={1}>
                        {formatMonthLabel(row.month, locale)}
                      </Text>
                      <View style={[styles.barTrack, { backgroundColor: palette.surfaceAlt }]}>
                        <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: palette.emerald }]} />
                      </View>
                      <Text style={[styles.countText, { color: palette.emerald }]}>{row.count}</Text>
                    </View>
                  );
                })
              )}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  currencyRow: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  currencyBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  currencyBtnActive: { backgroundColor: colors.emerald },
  currencyText: { fontSize: 12, fontFamily: fonts.bold },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  chartCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  sectionTitle: { fontSize: 16, fontFamily: fonts.extraBold },
  emptyLine: { fontSize: 13, fontFamily: fonts.regular, lineHeight: 20 },
  barRow: { alignItems: 'center', gap: spacing.sm },
  monthText: { width: 68, fontSize: 12, fontFamily: fonts.bold },
  barTrack: {
    flex: 1,
    height: 12,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: radius.pill },
  countText: { width: 32, fontSize: 13, fontFamily: fonts.extraBold, textAlign: 'center' },
  amountText: { minWidth: 68, fontSize: 11, fontFamily: fonts.extraBold, textAlign: 'center' },
});
