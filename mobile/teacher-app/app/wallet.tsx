import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { getRandomBytes } from 'expo-crypto';
import { ArrowDownLeft, ArrowUpRight, Clock, Share2, Target, TrendingUp, Wallet, X } from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import {
  createPayoutIdempotencyKey,
  createPayoutIntentTracker,
  submitPayoutAttempt,
} from '../src/lib/payoutIdempotency';
import { secureStorage } from '../src/lib/secureStorage';
import {
  getFinanceTransactionDisplay,
  normalizeDigits,
  validatePayoutSubmission,
} from '../src/lib/contracts';
import { formatCurrency, formatDateTime } from '../src/lib/formatters';
import {
  FinanceTransaction,
  RetentionRadarResponse,
  TeacherAnalytics,
  TeacherFinanceState,
  TeacherStats,
} from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

const PAYOUT_METHODS = ['vodafone_cash', 'instapay', 'bank_transfer', 'paypal'] as const;

export default function TeacherWalletScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette, isDark } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [currencyTab, setCurrencyTab] = useState<'EGP' | 'USD'>('EGP');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'earnings' | 'payouts'>('all');
  const [monthlyGoalByCur, setMonthlyGoalByCur] = useState<{ EGP: number; USD: number }>({ EGP: 5000, USD: 200 });
  const [goalInput, setGoalInput] = useState('5000');
  const [editingGoal, setEditingGoal] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [finance, setFinance] = useState<TeacherFinanceState>({
    balances: {
      EGP: { available: 0, pending: 0, withdrawn: 0, totalEarned: 0 },
      USD: { available: 0, pending: 0, withdrawn: 0, totalEarned: 0 },
    },
    limits: { minPayoutEGP: 100, minPayoutUSD: 10 },
  });
  const [transactions, setTransactions] = useState<FinanceTransaction[]>([]);
  const [monthlyEarnedByCur, setMonthlyEarnedByCur] = useState<{ EGP: number; USD: number }>({ EGP: 0, USD: 0 });
  const [sessionRateEgp, setSessionRateEgp] = useState(50);
  const [forecast, setForecast] = useState<RetentionRadarResponse['earningsForecast'] | null>(null);
  const [forecastByCur, setForecastByCur] = useState<RetentionRadarResponse['earningsForecastByCurrency'] | null>(null);
  const [unevalCount, setUnevalCount] = useState(0);

  // Payout modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [payoutMethod, setPayoutMethod] = useState<(typeof PAYOUT_METHODS)[number]>('vodafone_cash');
  const [phone, setPhone] = useState('');
  const [ipaAddress, setIpaAddress] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [paypalEmail, setPaypalEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const payoutIntentRef = useRef(createPayoutIntentTracker({
    generateKey: () => createPayoutIdempotencyKey((byteCount) => getRandomBytes(byteCount)),
  }));

  // Any edit to amount/currency/method/details starts a new payout intent.
  useEffect(() => {
    payoutIntentRef.current.invalidate();
  }, [amount, currencyTab, payoutMethod, phone, ipaAddress, bankName, bankAccountNumber, paypalEmail]);

  // Hydrate persistent monthly goals + saved payout account details from SecureStore
  useEffect(() => {
    void Promise.all([
      secureStorage.getSavedMonthlyGoal('EGP'),
      secureStorage.getSavedMonthlyGoal('USD'),
      secureStorage.getSavedPayoutProfile<{
        payoutMethod?: (typeof PAYOUT_METHODS)[number];
        phone?: string;
        ipaAddress?: string;
        bankName?: string;
        bankAccountNumber?: string;
        paypalEmail?: string;
      }>(),
    ]).then(([goalEgp, goalUsd, savedPayout]) => {
      setMonthlyGoalByCur((prev) => ({
        EGP: goalEgp && goalEgp > 0 ? goalEgp : prev.EGP,
        USD: goalUsd && goalUsd > 0 ? goalUsd : prev.USD,
      }));
      if (goalEgp && goalEgp > 0) setGoalInput(String(goalEgp));
      if (savedPayout) {
        if (savedPayout.payoutMethod && PAYOUT_METHODS.includes(savedPayout.payoutMethod)) {
          setPayoutMethod(savedPayout.payoutMethod);
        }
        if (savedPayout.phone) setPhone(savedPayout.phone);
        if (savedPayout.ipaAddress) setIpaAddress(savedPayout.ipaAddress);
        if (savedPayout.bankName) setBankName(savedPayout.bankName);
        if (savedPayout.bankAccountNumber) setBankAccountNumber(savedPayout.bankAccountNumber);
        if (savedPayout.paypalEmail) setPaypalEmail(savedPayout.paypalEmail);
      }
    });
  }, []);

  useEffect(() => {
    setGoalInput(String(monthlyGoalByCur[currencyTab]));
    setEditingGoal(false);
  }, [currencyTab, monthlyGoalByCur]);

  const loadWallet = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [balRes, txRes, analyticsRes, statsRes, radarRes] = await Promise.all([
        api.get<TeacherFinanceState>('/api/finance/teacher/balance', { auth: true }),
        api.get<{ transactions?: FinanceTransaction[] }>('/api/finance/teacher/transactions?limit=100', { auth: true }),
        api.get<TeacherAnalytics>('/api/teachers/dashboard/analytics', { auth: true }).catch(() => null),
        api.get<TeacherStats>('/api/teachers/dashboard/stats', { auth: true }).catch(() => null),
        api.get<RetentionRadarResponse>('/api/teachers/dashboard/retention-radar', { auth: true }).catch(() => null),
      ]);
      if (balRes?.balances) setFinance(balRes);
      setTransactions(txRes.transactions || []);
      if (analyticsRes?.earningsByCurrency) {
        setMonthlyEarnedByCur({
          EGP: Math.max(0, Number(analyticsRes.earningsByCurrency.EGP?.monthly || 0)),
          USD: Math.max(0, Number(analyticsRes.earningsByCurrency.USD?.monthly || 0)),
        });
      } else if (analyticsRes?.earnings && Number.isFinite(analyticsRes.earnings.monthly)) {
        setMonthlyEarnedByCur((prev) => ({ ...prev, EGP: Math.max(0, Number(analyticsRes.earnings!.monthly)) }));
      }
      if (statsRes && Number(statsRes.sessionRate) > 0) {
        setSessionRateEgp(Number(statsRes.sessionRate));
      }
      if (radarRes?.earningsForecast) {
        setForecast(radarRes.earningsForecast);
        setForecastByCur(radarRes.earningsForecastByCurrency || null);
        setUnevalCount(radarRes.unevaluatedSessions?.count || 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric]);

  useEffect(() => {
    void loadWallet(false);
  }, [loadWallet]);

  const activeBalance = finance.balances[currencyTab];
  const minPayout = currencyTab === 'USD' ? finance.limits.minPayoutUSD : finance.limits.minPayoutEGP;
  const canRequestPayout = activeBalance.available >= minPayout;

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const tx of transactions) {
      if ((tx.currency || 'EGP') !== currencyTab) continue;
      const d = new Date(tx.createdAt);
      if (!Number.isNaN(d.getTime())) {
        set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
      }
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [currencyTab, transactions]);

  const formatMonthPill = useCallback(
    (ym: string) => {
      const [yr, mo] = ym.split('-').map(Number);
      if (!yr || !mo) return ym;
      return new Date(yr, mo - 1, 1).toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', {
        year: 'numeric',
        month: 'short',
      });
    },
    [locale]
  );

  const visibleTransactions = useMemo(
    () =>
      transactions.filter((tx) => {
        if ((tx.currency || 'EGP') !== currencyTab) return false;
        if (monthFilter !== 'all') {
          const d = new Date(tx.createdAt);
          const ym = !Number.isNaN(d.getTime())
            ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
            : '';
          if (ym !== monthFilter) return false;
        }
        if (txTypeFilter === 'earnings' && tx.type === 'payout') return false;
        if (txTypeFilter === 'payouts' && tx.type !== 'payout') return false;
        return true;
      }),
    [currencyTab, monthFilter, transactions, txTypeFilter]
  );

  const filteredPeriodSummary = useMemo(() => {
    let earned = 0;
    let payouts = 0;
    for (const tx of visibleTransactions) {
      const amt = Math.abs(Number(tx.amount || 0));
      if (tx.type === 'payout') payouts += amt;
      else earned += amt;
    }
    return { earned, payouts };
  }, [visibleTransactions]);

  const submitPayout = async () => {
    if (submitting) return;
    const validation = validatePayoutSubmission({
      rawAmount: amount,
      currency: currencyTab,
      available: activeBalance.available,
      minPayout,
      payoutMethod,
      phone,
      ipaAddress,
      bankName,
      bankAccountNumber,
      paypalEmail,
      locale,
    });
    if (!validation.valid || validation.amount === undefined || !validation.payoutDetails) {
      Alert.alert(t.common.errorTitle, validation.error || t.common.errorGeneric);
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitPayoutAttempt(
        payoutIntentRef.current,
        {
          amount: validation.amount,
          currency: currencyTab,
          payoutMethod,
          payoutDetails: validation.payoutDetails,
        },
        (path, body, options) => api.post(path, body, { auth: true, headers: options.headers })
      );
      if (!result.ok) {
        Alert.alert(
          t.common.errorTitle,
          result.error instanceof Error ? result.error.message : t.common.errorGeneric
        );
        return;
      }
      // Fresh 201 and `idempotentReplay: true` both settle here once; refresh server truth.
      // Persist preferred payout profile securely so teacher doesn't re-enter details every withdrawal
      void secureStorage.setSavedPayoutProfile({
        payoutMethod,
        phone: phone.trim(),
        ipaAddress: ipaAddress.trim(),
        bankName: bankName.trim(),
        bankAccountNumber: bankAccountNumber.trim(),
        paypalEmail: paypalEmail.trim(),
      });
      setModalOpen(false);
      setAmount('');
      await loadWallet(true);
      Alert.alert(
        locale === 'ar' ? 'تم الإرسال' : 'Request Submitted',
        locale === 'ar'
          ? 'تم تقديم طلب سحب الأرباح بنجاح وجارٍ مراجعته من الإدارة.'
          : 'Your payout request has been submitted and is under admin review.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const methodLabel = (m: (typeof PAYOUT_METHODS)[number]) => {
    if (m === 'vodafone_cash') return t.wallet.methodVodafone;
    if (m === 'instapay') return t.wallet.methodInstapay;
    if (m === 'bank_transfer') return t.wallet.methodBank;
    return t.wallet.methodPaypal;
  };

  const renderTx = useCallback(
    ({ item }: { item: FinanceTransaction }) => {
      const display = getFinanceTransactionDisplay(item, locale);
      const isOut = display.flow === 'out';
      const isPending = display.flow === 'pending';
      const isNeutral = display.flow === 'neutral';
      const iconColor = isOut
        ? colors.warning
        : isPending
          ? (isDark ? palette.gold : colors.goldDark)
          : isNeutral
            ? palette.textTertiary
            : palette.emerald;
      const iconBg = isOut
        ? { backgroundColor: isDark ? '#3B2814' : colors.warningSoft }
        : isPending
          ? { backgroundColor: palette.goldSoft }
          : isNeutral
            ? { backgroundColor: palette.surfaceAlt }
            : { backgroundColor: palette.emeraldSoft };
      const amountColor = display.amountTone === 'negative'
        ? colors.warning
        : display.amountTone === 'positive'
          ? palette.emerald
          : display.amountTone === 'pending'
            ? (isDark ? palette.gold : colors.goldDark)
            : palette.textSecondary;
      return (
        <View
          style={[
            styles.txCard,
            { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <View
            style={[styles.txIcon, iconBg]}
          >
            {isOut ? (
              <ArrowUpRight size={18} color={iconColor} />
            ) : isPending ? (
              <Clock size={18} color={iconColor} />
            ) : isNeutral ? (
              <X size={18} color={iconColor} />
            ) : (
              <ArrowDownLeft size={18} color={iconColor} />
            )}
          </View>
          <View style={styles.flex}>
            <Text style={[styles.txDesc, { textAlign: align, color: palette.text }]} numberOfLines={2}>
              {item.description || display.typeLabel}
            </Text>
            <Text style={[styles.txMeta, { textAlign: align, color: palette.textTertiary }]}>
              {formatDateTime(item.createdAt, locale)} • {display.label}
            </Text>
          </View>
          <Text style={[styles.txAmount, { color: amountColor }]}>
            {display.sign}{formatCurrency(Math.abs(item.amount), item.currency, locale)}
          </Text>
        </View>
      );
    },
    [align, isDark, locale, palette, rowDir]
  );

  const saveGoal = () => {
    const clean = normalizeDigits(goalInput).trim();
    const minVal = currencyTab === 'USD' ? 20 : 500;
    const defVal = currencyTab === 'USD' ? 200 : 5000;
    const num = Math.max(minVal, Math.round(Number(clean) || defVal));
    setMonthlyGoalByCur((prev) => ({ ...prev, [currencyTab]: num }));
    setGoalInput(String(num));
    setEditingGoal(false);
    void secureStorage.setSavedMonthlyGoal(currencyTab, num);
  };

  const activeGoal = monthlyGoalByCur[currencyTab];
  const activeMonthlyEarned = monthlyEarnedByCur[currencyTab];
  const goalPct = Math.min(100, Math.round((activeMonthlyEarned / Math.max(1, activeGoal)) * 100));
  const remainingAmount = Math.max(0, activeGoal - activeMonthlyEarned);
  const estSessionsLeft = Math.ceil(remainingAmount / Math.max(1, sessionRateEgp));

  const activeForecast = forecastByCur?.[currencyTab] || (currencyTab === 'EGP' && forecast
    ? {
        realized: forecast.realizedThisMonthEgp,
        projectedUpcoming: forecast.projectedUpcomingThisMonthEgp,
        unevaluatedPending: forecast.unevaluatedPendingEgp,
        totalForecast: forecast.totalForecastThisMonthEgp,
      }
    : null);

  const shareStatement = () => {
    const periodLabel = monthFilter === 'all'
      ? (locale === 'ar' ? 'كامل السجل' : 'Full History')
      : formatMonthPill(monthFilter);
    const lines = [
      locale === 'ar'
        ? `📊 كشف حساب محفظة المعلم (${currencyTab} — ${periodLabel})`
        : `📊 Teacher Wallet Statement (${currencyTab} — ${periodLabel})`,
      `${locale === 'ar' ? 'مستحقات الفترة' : 'Period Earned'}: +${formatCurrency(filteredPeriodSummary.earned, currencyTab, locale)}`,
      `${locale === 'ar' ? 'مسحوبات الفترة' : 'Period Payouts'}: ${formatCurrency(filteredPeriodSummary.payouts, currencyTab, locale)}`,
      `${locale === 'ar' ? 'المتاح للسحب' : 'Available'}: ${formatCurrency(activeBalance.available, currencyTab, locale)}`,
      `${locale === 'ar' ? 'قيد المعالجة' : 'Pending'}: ${formatCurrency(activeBalance.pending, currencyTab, locale)}`,
      `${locale === 'ar' ? 'إجمالي الأرباح' : 'Total Earned'}: ${formatCurrency(activeBalance.totalEarned, currencyTab, locale)}`,
      `${locale === 'ar' ? 'أرباح هذا الشهر' : 'This Month'}: ${formatCurrency(activeMonthlyEarned, currencyTab, locale)}`,
      '',
      ...visibleTransactions.slice(0, 10).map((tx) => {
        const display = getFinanceTransactionDisplay(tx, locale);
        return `• ${formatDateTime(tx.createdAt, locale)} | ${display.sign}${formatCurrency(Math.abs(tx.amount), tx.currency, locale)} — ${display.label}${tx.description ? ` • ${tx.description}` : ''}`;
      }),
    ];
    void Share.share({ message: lines.join('\n') }).catch(() => {});
  };

  const themedInputStyle = [
    styles.input,
    { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
  ];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={t.wallet.title}
        subtitle={t.wallet.subtitle}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      {loading ? (
        <View style={styles.pad}>
          <SkeletonCard lines={3} />
          <SkeletonCard lines={2} />
        </View>
      ) : error ? (
        <View style={styles.pad}>
          <StateView
            mode="error"
            title={t.common.errorTitle}
            description={error}
            actionLabel={t.common.retry}
            onAction={() => void loadWallet(false)}
          />
        </View>
      ) : (
        <FlatList
          data={visibleTransactions}
          keyExtractor={(item) => item._id}
          renderItem={renderTx}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadWallet(true)} tintColor={palette.emerald} />
          }
          ListHeaderComponent={
            <View style={styles.headerStack}>
              <View
                style={[
                  styles.currBar,
                  { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border },
                ]}
              >
                {(['EGP', 'USD'] as const).map((curr) => (
                  <Pressable
                    key={curr}
                    onPress={() => setCurrencyTab(curr)}
                    style={[styles.currBtn, currencyTab === curr && styles.currBtnActive]}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        styles.currText,
                        { color: palette.textSecondary },
                        currencyTab === curr && styles.currTextActive,
                      ]}
                    >
                      {curr}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.balanceCard}>
                <Text style={styles.balLabel}>{t.wallet.available}</Text>
                <Text style={styles.balValue}>
                  {formatCurrency(activeBalance.available, currencyTab, locale)}
                </Text>

                <View style={[styles.subRow, { flexDirection: rowDir }]}>
                  <View style={styles.subCol}>
                    <Text style={styles.subLabel}>{t.wallet.pending}</Text>
                    <Text style={styles.subVal}>{formatCurrency(activeBalance.pending, currencyTab, locale)}</Text>
                  </View>
                  <View style={styles.subCol}>
                    <Text style={styles.subLabel}>{t.wallet.withdrawn}</Text>
                    <Text style={styles.subVal}>{formatCurrency(activeBalance.withdrawn, currencyTab, locale)}</Text>
                  </View>
                  <View style={styles.subCol}>
                    <Text style={styles.subLabel}>{t.wallet.totalEarned}</Text>
                    <Text style={styles.subVal}>{formatCurrency(activeBalance.totalEarned, currencyTab, locale)}</Text>
                  </View>
                </View>

                <PrimaryButton
                  label={t.wallet.requestPayoutBtn}
                  variant="gold"
                  disabled={!canRequestPayout}
                  onPress={() => {
                    setAmount(String(Math.floor(activeBalance.available * 100) / 100));
                    setModalOpen(true);
                  }}
                  icon={<Wallet size={17} color={colors.emeraldDeep} />}
                />

                {!canRequestPayout ? (
                  <Text style={styles.minWarnText}>
                    {t.wallet.minPayoutNote.replace('{min}', formatCurrency(minPayout, currencyTab, locale))}
                  </Text>
                ) : null}
              </View>

              {/* Monthly Earnings Forecast (Dual-Currency Aware) */}
              {activeForecast ? (
                <View style={[styles.goalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <View style={[styles.modalHead, { flexDirection: rowDir }]}>
                    <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                      <TrendingUp size={17} color={palette.emerald} />
                      <Text style={[styles.sectionTitle, { marginTop: 0, color: palette.text }]}>
                        {isRTL ? `توقّع الدخل (${currencyTab})` : `Monthly Forecast (${currencyTab})`}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 15, fontFamily: fonts.extraBold, color: palette.emerald }}>
                      {formatCurrency(activeForecast.totalForecast, currencyTab, locale)}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, fontFamily: fonts.medium, color: palette.textSecondary, textAlign: align }}>
                    {currencyTab === 'EGP' && forecast
                      ? (isRTL
                          ? `المحقق حتى الآن: ${formatCurrency(activeForecast.realized, 'EGP', locale)} • من ${forecast.remainingSessionsThisMonth} حصة قادمة مؤكدة: +${formatCurrency(activeForecast.projectedUpcoming, 'EGP', locale)}`
                          : `Realized: ${formatCurrency(activeForecast.realized, 'EGP', locale)} • ${forecast.remainingSessionsThisMonth} upcoming: +${formatCurrency(activeForecast.projectedUpcoming, 'EGP', locale)}`)
                      : (isRTL
                          ? `المحقق بعملة ${currencyTab} هذا الشهر: ${formatCurrency(activeForecast.realized, currencyTab, locale)}`
                          : `Realized in ${currencyTab} this month: ${formatCurrency(activeForecast.realized, currencyTab, locale)}`)}
                  </Text>
                  {currencyTab === 'EGP' && unevalCount > 0 ? (
                    <Pressable onPress={() => router.push('/(tabs)/sessions')}>
                      <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: colors.warning, textAlign: align }}>
                        {isRTL
                          ? `⚡ لديك ${unevalCount} حصة منتهية بانتظار التقييم (+${formatCurrency(activeForecast.unevaluatedPending, 'EGP', locale)}) — اضغط للتقييم`
                          : `⚡ ${unevalCount} ended session(s) awaiting evaluation (+${formatCurrency(activeForecast.unevaluatedPending, 'EGP', locale)})`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {/* Monthly Income Goal Tracker — persistent per currency in SecureStore */}
              <View style={[styles.goalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.modalHead, { flexDirection: rowDir }]}>
                  <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                    <Target size={17} color={palette.gold} />
                    <Text style={[styles.sectionTitle, { marginTop: 0, color: palette.text }]}>
                      {isRTL ? `هدف الدخل الشهري (${currencyTab})` : `Monthly Income Goal (${currencyTab})`}
                    </Text>
                  </View>
                  <Pressable onPress={() => setEditingGoal((v) => !v)} style={styles.goalEditBtn}>
                    <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                      {editingGoal ? t.common.cancel : (isRTL ? 'تعديل الهدف' : 'Edit Goal')}
                    </Text>
                  </Pressable>
                </View>

                {editingGoal ? (
                  <View style={{ flexDirection: rowDir, gap: spacing.sm, alignItems: 'center' }}>
                    <TextInput
                      style={[...themedInputStyle, styles.flex]}
                      value={goalInput}
                      onChangeText={setGoalInput}
                      keyboardType="number-pad"
                      placeholder={currencyTab === 'USD' ? '200' : '5000'}
                      placeholderTextColor={palette.textTertiary}
                    />
                    <PrimaryButton label={t.common.save} onPress={saveGoal} />
                  </View>
                ) : (
                  <>
                    <View style={[styles.modalHead, { flexDirection: rowDir }]}>
                      <Text style={{ fontSize: 13, fontFamily: fonts.bold, color: palette.textSecondary }}>
                        {formatCurrency(activeMonthlyEarned, currencyTab, locale)} / {formatCurrency(activeGoal, currencyTab, locale)}
                      </Text>
                      <Text style={{ fontSize: 13, fontFamily: fonts.extraBold, color: palette.gold }}>
                        {goalPct}%
                      </Text>
                    </View>
                    <View style={[styles.goalTrack, { backgroundColor: palette.surfaceAlt }]}>
                      <View style={[styles.goalFill, { width: `${goalPct > 0 ? Math.max(4, goalPct) : 0}%` }]} />
                    </View>
                    <Text style={{ fontSize: 12, fontFamily: fonts.medium, color: palette.textSecondary, textAlign: align }}>
                      {remainingAmount === 0
                        ? (isRTL ? '🎉 مبارك! تجاوزت هدفك الشهري بنجاح.' : '🎉 Congratulations! Monthly goal reached.')
                        : currencyTab === 'EGP'
                          ? (isRTL
                              ? `متبقي تقريباً ${estSessionsLeft} حصة لتحقيق هدف هذا الشهر (بمتوسط ${formatCurrency(sessionRateEgp, 'EGP', locale)}/حصة).`
                              : `Approx. ${estSessionsLeft} sessions left this month (avg ${formatCurrency(sessionRateEgp, 'EGP', locale)}/session).`)
                          : (isRTL
                              ? `متبقي ${formatCurrency(remainingAmount, 'USD', locale)} لتحقيق هدف هذا الشهر.`
                              : `${formatCurrency(remainingAmount, 'USD', locale)} remaining to reach your monthly goal.`)}
                    </Text>
                  </>
                )}
              </View>

              <View style={[styles.modalHead, { flexDirection: rowDir }]}>
                <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text, marginTop: 0 }]}>
                  {t.wallet.transactionsTitle} ({currencyTab})
                </Text>
                <Pressable
                  onPress={shareStatement}
                  style={{ flexDirection: rowDir, alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 8 }}
                >
                  <Share2 size={14} color={palette.emerald} />
                  <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                    {isRTL ? 'مشاركة كشف الحساب' : 'Share Statement'}
                  </Text>
                </Pressable>
              </View>

              {/* Month & Type Filters */}
              {availableMonths.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                  <Pressable
                    onPress={() => setMonthFilter('all')}
                    style={[
                      styles.chip,
                      { backgroundColor: monthFilter === 'all' ? colors.emerald : palette.surface, borderColor: monthFilter === 'all' ? colors.emerald : palette.border },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: monthFilter === 'all' ? colors.textInverse : palette.textSecondary }]}>
                      {isRTL ? 'كل الشهور' : 'All Months'}
                    </Text>
                  </Pressable>
                  {availableMonths.map((ym) => (
                    <Pressable
                      key={ym}
                      onPress={() => setMonthFilter(ym)}
                      style={[
                        styles.chip,
                        { backgroundColor: monthFilter === ym ? colors.emerald : palette.surface, borderColor: monthFilter === ym ? colors.emerald : palette.border },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: monthFilter === ym ? colors.textInverse : palette.textSecondary }]}>
                        {formatMonthPill(ym)}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}

              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {(
                  [
                    { key: 'all', label: isRTL ? 'الكل' : 'All' },
                    { key: 'earnings', label: isRTL ? 'الأرباح فقط' : 'Earnings' },
                    { key: 'payouts', label: isRTL ? 'السحوبات فقط' : 'Payouts' },
                  ] as const
                ).map((opt) => (
                  <Pressable
                    key={opt.key}
                    onPress={() => setTxTypeFilter(opt.key)}
                    style={[
                      styles.chip,
                      { backgroundColor: txTypeFilter === opt.key ? palette.goldSoft : palette.surface, borderColor: txTypeFilter === opt.key ? colors.gold : palette.border },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: palette.text }]}>{opt.label}</Text>
                  </Pressable>
                ))}
              </View>

              {visibleTransactions.length > 0 ? (
                <View style={[styles.modalHead, { flexDirection: rowDir, paddingHorizontal: 2 }]}>
                  <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.emerald }}>
                    {isRTL ? 'أرباح الفترة:' : 'Earned:'} +{formatCurrency(filteredPeriodSummary.earned, currencyTab, locale)}
                  </Text>
                  <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: palette.textSecondary }}>
                    {isRTL ? 'مسحوبات:' : 'Payouts:'} {formatCurrency(filteredPeriodSummary.payouts, currencyTab, locale)}
                  </Text>
                </View>
              ) : null}
            </View>
          }
          ListEmptyComponent={<StateView mode="empty" title={t.wallet.emptyTx} />}
        />
      )}

      {/* Request Payout Modal */}
      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.modalHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {t.wallet.payoutModalTitle} ({currencyTab})
              </Text>
              <Pressable
                onPress={() => setModalOpen(false)}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel={t.common.close}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScroll}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={[styles.hintText, { textAlign: align, color: palette.gold }]}>
                {t.wallet.minPayoutNote.replace('{min}', formatCurrency(minPayout, currencyTab, locale))}
                {' • '}
                {t.wallet.available}: {formatCurrency(activeBalance.available, currencyTab, locale)}
              </Text>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.amountLabel}</Text>
              <TextInput
                style={themedInputStyle}
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                placeholder={String(minPayout)}
                placeholderTextColor={palette.textTertiary}
              />

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.methodLabel}</Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {PAYOUT_METHODS.map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setPayoutMethod(m)}
                    style={[
                      styles.chip,
                      { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                      payoutMethod === m && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        { color: palette.textSecondary },
                        payoutMethod === m && styles.chipTextActive,
                      ]}
                    >
                      {methodLabel(m)}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {payoutMethod === 'vodafone_cash' || payoutMethod === 'instapay' ? (
                <>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.phoneLabel}</Text>
                  <TextInput
                    style={themedInputStyle}
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                    placeholder="010..."
                    placeholderTextColor={palette.textTertiary}
                  />
                </>
              ) : null}

              {payoutMethod === 'instapay' ? (
                <>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.ipaLabel}</Text>
                  <TextInput
                    style={themedInputStyle}
                    value={ipaAddress}
                    onChangeText={setIpaAddress}
                    placeholder="username@instapay"
                    placeholderTextColor={palette.textTertiary}
                    autoCapitalize="none"
                  />
                </>
              ) : null}

              {payoutMethod === 'bank_transfer' ? (
                <>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.bankNameLabel}</Text>
                  <TextInput
                    style={[...themedInputStyle, { textAlign: align }]}
                    value={bankName}
                    onChangeText={setBankName}
                    placeholderTextColor={palette.textTertiary}
                  />
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.bankAccountLabel}</Text>
                  <TextInput
                    style={themedInputStyle}
                    value={bankAccountNumber}
                    onChangeText={setBankAccountNumber}
                    placeholderTextColor={palette.textTertiary}
                  />
                </>
              ) : null}

              {payoutMethod === 'paypal' ? (
                <>
                  <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>{t.wallet.paypalLabel}</Text>
                  <TextInput
                    style={themedInputStyle}
                    value={paypalEmail}
                    onChangeText={setPaypalEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    placeholderTextColor={palette.textTertiary}
                  />
                </>
              ) : null}

              <PrimaryButton
                label={t.wallet.requestPayoutBtn}
                onPress={() => void submitPayout()}
                loading={submitting}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ivory },
  flex: { flex: 1 },
  pad: { padding: spacing.lg, gap: spacing.md },
  listContent: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl },
  headerStack: { gap: spacing.md, marginBottom: spacing.xs },
  currBar: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  currBtn: { flex: 1, minHeight: 42, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  currBtnActive: { backgroundColor: colors.emerald },
  currText: { fontSize: 13, fontFamily: fonts.bold },
  currTextActive: { color: colors.white },
  balanceCard: {
    backgroundColor: colors.emeraldDeep,
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.elevated,
  },
  balLabel: { color: colors.mint, fontSize: 13, fontFamily: fonts.semiBold, textAlign: 'center' },
  balValue: { color: colors.goldBright, fontSize: 30, fontFamily: fonts.extraBold, textAlign: 'center' },
  subRow: { justifyContent: 'space-between', gap: spacing.sm, paddingVertical: spacing.xs },
  subCol: { flex: 1, alignItems: 'center', gap: 2 },
  subLabel: { color: colors.mint, fontSize: 11, fontFamily: fonts.medium },
  subVal: { color: colors.white, fontSize: 13, fontFamily: fonts.bold },
  minWarnText: {
    color: colors.goldBright,
    fontSize: 12,
    fontFamily: fonts.semiBold,
    textAlign: 'center',
  },
  sectionTitle: { fontSize: 16, fontFamily: fonts.extraBold, marginTop: spacing.xs },
  txCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.md,
    ...shadows.card,
  },
  txIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  txDesc: { fontSize: 13, fontFamily: fonts.bold },
  txMeta: { fontSize: 11, fontFamily: fonts.medium },
  txAmount: { fontSize: 14, fontFamily: fonts.extraBold },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.55)', justifyContent: 'flex-end' },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    padding: spacing.xl,
    maxHeight: '88%',
    gap: spacing.md,
  },
  modalHead: { alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  goalEditBtn: { minHeight: 36, paddingHorizontal: 8, justifyContent: 'center' },
  modalScroll: { gap: spacing.sm, paddingBottom: spacing.xl },
  hintText: { fontSize: 12, fontFamily: fonts.semiBold },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold, marginTop: 4 },
  input: {
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
  chipTextActive: { color: colors.white },
  goalCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  goalTrack: {
    height: 10,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  goalFill: {
    height: '100%',
    borderRadius: radius.pill,
    backgroundColor: colors.gold,
  },
});
