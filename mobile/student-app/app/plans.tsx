import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CheckCircle2, Clock, CreditCard, ShieldAlert, Sparkles, Users, X } from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { api, ApiError } from '../src/lib/api';
import { SITE_URL } from '../src/lib/config';
import {
  getGuardianChildId,
  getGuardianChildName,
  getMobileAvatarEmoji,
} from '../src/lib/childHelpers';
import { IslamicHero } from '../src/components/IslamicHero';
import { OnboardingModal } from '../src/components/OnboardingModal';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../src/theme/tokens';
import {
  GuardianChildSummary,
  GuardianFamilyOverview,
  PlanCatalogItem,
  PlanCatalogResponse,
  SubscriptionItem,
} from '../src/types/academy';

const DEFAULT_PACKS = [4, 8, 12, 24];
const OPEN_SUB_STATUSES = new Set([
  'payment_review',
  'renewal_queued',
  'awaiting_placement',
  'placed',
  'active',
  'paused',
]);

function validateMobileBundle(
  selected: GuardianChildSummary[],
  locale: 'ar' | 'en'
): { valid: boolean; error: string; section: 'men_children' | 'ladies' | null } {
  if (selected.length < 2) return { valid: false, error: '', section: null };
  if (selected.length > 3) {
    return {
      valid: false,
      error: locale === 'ar' ? 'الحد الأقصى 3 إخوة في باقة العيلة.' : 'Maximum 3 siblings in a family bundle.',
      section: null,
    };
  }
  const missingDemo = selected.some((c) => !c.gender || !(Number(c.age ?? c.student?.age) > 0));
  if (missingDemo) {
    return {
      valid: false,
      error: locale === 'ar' ? 'يرجى استكمال العمر والنوع لكل طفل أولاً.' : 'Complete age and gender for each child first.',
      section: null,
    };
  }
  const ages = selected.map((c) => Number(c.age ?? c.student?.age));
  if (ages.some((a) => a < 18) && ages.some((a) => a >= 18)) {
    return {
      valid: false,
      error: locale === 'ar'
        ? 'لا يمكن خلط قاصر (أقل من 18 سنة) مع بالغ في حلقة واحدة.'
        : 'Cannot mix minors (under 18) with adults in one circle.',
      section: null,
    };
  }
  const hasMale = selected.some((c) => c.gender === 'male');
  const hasFemale = selected.some((c) => c.gender === 'female');
  if (hasMale && hasFemale) {
    if (!ages.every((a) => a > 0 && a <= 12)) {
      return {
        valid: false,
        error: locale === 'ar'
          ? 'دمج الذكور والإناث متاح فقط للأطفال حتى سن 12 عاماً. يرجى اختيار حلقة منفصلة.'
          : 'Mixed boys & girls circles are only allowed up to age 12. Please book separate circles.',
        section: null,
      };
    }
    return { valid: true, error: '', section: 'men_children' };
  }
  return { valid: true, error: '', section: hasFemale ? 'ladies' : 'men_children' };
}

const PLAN_HIGHLIGHTS: Record<string, { ar: string[]; en: string[]; popular?: boolean }> = {
  focused: {
    ar: [
      'مجموعة صغيرة مركّزة من 3 إلى 5 طلاب فقط',
      'مدة حصة ثابتة 45 دقيقة وتصحيح دقيق للتلاوة',
      'خصم باقات يصل إلى 24% لباقتَي 12 و24 حصة',
    ],
    en: [
      'Small focused circle of only 3 to 5 learners',
      'Fixed 45-minute live session with generous recitation time',
      'Progressive pack savings on 12 & 24 sessions',
    ],
  },
  mini: {
    ar: [
      'مثالية لأخوين أو 3 إخوة في حلقة عائلية واحدة',
      'تبدأ فوراً للإخوة بدون انتظار اكتمال مجموعة',
      'اهتمام شبه فردي (45 دقيقة) وتوفير حتى 22%',
    ],
    en: [
      'Ideal for 2 or 3 siblings sharing one dedicated tutor',
      'Starts immediately for siblings with zero waiting',
      'Near-individual 45-minute live coaching',
    ],
  },
  private: {
    popular: true,
    ar: [
      'حصة فردية خاصة (1-on-1) مع معلم أو معلمة مخصصة',
      '30 دقيقة مركّزة مثالية للأطفال والحفظ المنتظم',
      'مرونة كاملة بالمواعيد وتوفير يصل إلى 29%',
    ],
    en: [
      'Dedicated 1-on-1 private tutor with undivided attention',
      'Focused 30-minute session ideal for kids & steady Hifz',
      'Immediate start & up to 38% pack savings',
    ],
  },
  private_intensive: {
    ar: [
      'ساعة كاملة فردية خالصة (60 دقيقة 1-on-1)',
      'مخصصة للختم والمراجعة الكبيرة والإجازة بالسند',
      'متابعة فردية مع كبار المعلمين المجازين',
    ],
    en: [
      'Full 60-minute 1-on-1 private session',
      'Designed for intensive revision, Khatmah & Sanad Ijazah',
      'Personalized curriculum with certified scholars',
    ],
  },
  // Legacy fallbacks
  community: {
    ar: ['حلقة جماعية قائمة', 'إشراف معلم مجاز'],
    en: ['Existing community circle', 'Certified teacher supervision'],
  },
  group: {
    ar: ['حلقة جماعية قائمة', 'متابعة أسبوعية للحفظ والمراجعة'],
    en: ['Existing group circle', 'Weekly memorization tracking'],
  },
};

function getPlanImageUri(planKey: string, isFemale: boolean): string {
  if (planKey === 'private_intensive') {
    return isFemale
      ? `${SITE_URL}/images/plans/women-private.jpg`
      : `${SITE_URL}/images/programs/program-ijazah.jpg`;
  }
  const validKeys = new Set(['community', 'group', 'focused', 'mini', 'private']);
  const safeKey = validKeys.has(planKey) ? planKey : 'focused';
  const prefix = isFemale ? 'women' : 'men';
  return `${SITE_URL}/images/plans/${prefix}-${safeKey}.jpg`;
}

function formatMinorNumber(minorUnits: number): string {
  const major = Number(minorUnits || 0) / 100;
  if (!Number.isFinite(major)) return '0';
  if (Number.isInteger(major)) return String(major);
  return major.toFixed(2).replace(/0$/, '');
}

function formatMoneyLabel(minorUnits: number, currency = 'EGP', locale: 'ar' | 'en' = 'ar'): string {
  const num = formatMinorNumber(minorUnits);
  if (currency === 'USD') return `$${num}`;
  return locale === 'ar' ? `${num} ج.م` : `${num} EGP`;
}

function getAllowedPacksForPlan(plan: PlanCatalogItem | null, catalog: PlanCatalogResponse | null): number[] {
  if (plan?.allowedSessionPacks?.length) return plan.allowedSessionPacks;
  if (plan && (plan.key === 'focused' || plan.key === 'mini')) return [8, 12, 24];
  if (catalog?.sessionPacks?.length) return catalog.sessionPacks;
  if (catalog?.allowedSessionCounts?.length) return catalog.allowedSessionCounts;
  return DEFAULT_PACKS;
}

function getPlanMinorForPack(plan: PlanCatalogItem, count: number): number {
  const packOverride = plan.packPricesMinor?.[String(count)];
  if (packOverride != null && Number.isFinite(Number(packOverride)) && Number(packOverride) > 0) {
    return Number(packOverride);
  }
  if (plan.pricePerSessionMinor != null && Number(plan.pricePerSessionMinor) > 0) {
    return Number(plan.pricePerSessionMinor);
  }
  return Math.round(Number(plan.pricePerSession || 0) * 100);
}

function getPlanAnchorMinor(plan: PlanCatalogItem): number {
  if (plan.basePricePerSessionMinor != null && Number(plan.basePricePerSessionMinor) > 0) {
    return Number(plan.basePricePerSessionMinor);
  }
  if (plan.packPricesMinor && typeof plan.packPricesMinor === 'object') {
    const vals = Object.values(plan.packPricesMinor).map(Number).filter((v) => Number.isFinite(v) && v > 0);
    if (vals.length > 0) return Math.max(...vals);
  }
  return getPlanMinorForPack(plan, 8);
}

export default function PlansScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    studentId?: string;
    childName?: string;
    section?: string;
    plan?: string;
    sessions?: string;
    fromTrial?: string;
  }>();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const isGuardian = user?.role === 'guardian';
  const paramStudentId = String(Array.isArray(params.studentId) ? params.studentId[0] || '' : params.studentId || '').trim();
  const paramSection = String(Array.isArray(params.section) ? params.section[0] || '' : params.section || '').trim();
  const paramPlan = String(Array.isArray(params.plan) ? params.plan[0] || '' : params.plan || '').trim();
  const paramSessions = Number(Array.isArray(params.sessions) ? params.sessions[0] || '' : params.sessions || '');
  const isFromTrial = String(Array.isArray(params.fromTrial) ? params.fromTrial[0] || '' : params.fromTrial || '') === '1';

  const [catalog, setCatalog] = useState<PlanCatalogResponse | null>(null);
  const [subscriptions, setSubscriptions] = useState<SubscriptionItem[]>([]);
  const [familyChildren, setFamilyChildren] = useState<GuardianChildSummary[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>(paramStudentId);
  const appliedParamRef = useRef<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Selected plan checkout sheet state
  const [checkoutPlan, setCheckoutPlan] = useState<PlanCatalogItem | null>(null);
  const [sessionCount, setSessionCount] = useState<number>(12);
  const [checkoutMode, setCheckoutMode] = useState<'single' | 'bundle'>('single');
  const [bundleChildIds, setBundleChildIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Onboarding modal state
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [pendingAfterOnboarding, setPendingAfterOnboarding] = useState<{ plan: PlanCatalogItem; count: number } | null>(null);

  const selectedChild = isGuardian
    ? (familyChildren.find((c) => getGuardianChildId(c) === selectedChildId) || familyChildren[0] || null)
    : null;
  const selectedChildName = selectedChild
    ? getGuardianChildName(selectedChild, t.common.student)
    : String(Array.isArray(params.childName) ? params.childName[0] || '' : params.childName || '').trim();
  const isFemale = isGuardian
    ? (selectedChild ? selectedChild.gender === 'female' : paramSection === 'ladies')
    : (user?.enrollmentSection === 'ladies' || user?.gender === 'female');
  const needsOnboarding = user?.role === 'student' && user?.onboarding?.required === true && user?.onboarding?.completed !== true;

  const loadPlans = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true);
    else setLoading(true);
    try {
      const [plansRes, subRes, familyRes] = await Promise.allSettled([
        api.get<PlanCatalogResponse>('/api/subscriptions/plans'),
        user?.role === 'student'
          ? api.get<{ subscriptions?: SubscriptionItem[] }>('/api/subscriptions/me', { auth: true })
          : Promise.resolve({ subscriptions: [] as SubscriptionItem[] }),
        isGuardian
          ? api.get<GuardianFamilyOverview>('/api/guardian/family-overview', { auth: true })
          : Promise.resolve({ children: [] as GuardianChildSummary[] }),
      ]);
      if (plansRes.status === 'fulfilled') {
        setCatalog(plansRes.value);
      }
      if (subRes.status === 'fulfilled') {
        setSubscriptions(subRes.value.subscriptions ?? []);
      }
      if (isGuardian && familyRes.status === 'fulfilled') {
        const list = familyRes.value.children ?? [];
        setFamilyChildren(list);
        setSelectedChildId((current) => {
          if (
            paramStudentId
            && appliedParamRef.current !== paramStudentId
            && list.some((c) => getGuardianChildId(c) === paramStudentId)
          ) {
            appliedParamRef.current = paramStudentId;
            return paramStudentId;
          }
          if (current && list.some((c) => getGuardianChildId(c) === current)) {
            return current;
          }
          return getGuardianChildId(list[0]);
        });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.role, isGuardian, paramStudentId]);

  useFocusEffect(
    useCallback(() => {
      void loadPlans(false);
    }, [loadPlans])
  );

  const openPlanCheckout = (plan: PlanCatalogItem) => {
    if (!user) {
      Alert.alert(
        locale === 'ar' ? 'ابدأ بتجربة مجانية أو سجّل دخولك' : 'Start with a Free Trial or Sign In',
        locale === 'ar'
          ? 'يمكنك حجز حصة تقييم مجانية أولاً بدون حساب، أو إنشاء حساب الآن لتفعيل هذه الباقة.'
          : 'Book a free assessment lesson first with no account, or create an account now to activate this package.',
        [
          {
            text: locale === 'ar' ? 'احجز حصة مجانية أولاً' : 'Book Free Trial First',
            onPress: () => router.push({ pathname: '/teachers', params: { tab: 'trial' } }),
          },
          {
            text: locale === 'ar' ? 'إنشاء حساب / دخول' : 'Create Account / Sign In',
            onPress: () => router.push('/(auth)/register'),
          },
          { text: t.common.cancel, style: 'cancel' },
        ]
      );
      return;
    }
    if (isGuardian && !selectedChild) {
      router.push('/guardian-child');
      return;
    }
    const planPacks = getAllowedPacksForPlan(plan, catalog);
    const preferredCount = Number.isFinite(paramSessions) && planPacks.includes(paramSessions)
      ? paramSessions
      : (planPacks.includes(12) ? 12 : planPacks[0]);
    setSessionCount(preferredCount);
    const canBundle = isGuardian && plan.key === 'mini' && familyChildren.length >= 2;
    setCheckoutMode('single');
    if (canBundle) {
      const eligibleIds = familyChildren
        .filter((c) => !OPEN_SUB_STATUSES.has(String(c.subscription?.status || '')))
        .map((c) => getGuardianChildId(c))
        .filter(Boolean);
      const currentId = getGuardianChildId(selectedChild);
      const initial = currentId && eligibleIds.includes(currentId) ? [currentId] : [];
      setBundleChildIds(initial);
    } else {
      setBundleChildIds([]);
    }
    setCheckoutPlan(plan);
  };

  const toggleBundleChild = (cid: string) => {
    setBundleChildIds((prev) => {
      if (prev.includes(cid)) return prev.filter((id) => id !== cid);
      if (prev.length >= 3) return prev;
      return [...prev, cid];
    });
  };

  const currency = catalog?.currency || 'EGP';

  const confirmPlanSubscription = async (plan: PlanCatalogItem, count: number, skipOnboardingCheck = false) => {
    if (needsOnboarding && !skipOnboardingCheck) {
      setCheckoutPlan(null);
      setPendingAfterOnboarding({ plan, count });
      setOnboardingOpen(true);
      return;
    }
    if (isGuardian && !selectedChild) {
      setCheckoutPlan(null);
      router.push('/guardian-child');
      return;
    }

    const isMiniBundle = isGuardian && plan.key === 'mini' && checkoutMode === 'bundle' && familyChildren.length >= 2;
    if (isMiniBundle) {
      const picked = familyChildren.filter((c) => bundleChildIds.includes(getGuardianChildId(c)));
      const check = validateMobileBundle(picked, locale);
      if (!check.valid) {
        Alert.alert(
          t.brandShort,
          check.error || (locale === 'ar' ? 'اختر أخوين أو 3 إخوة للمتابعة.' : 'Select 2 or 3 siblings to continue.')
        );
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.post<{ familyBundleId?: string; section?: string }>(
          '/api/subscriptions/select-family-bundle',
          { planKey: 'mini', studentIds: bundleChildIds, sessionCount: count },
          { auth: true }
        );
        setCheckoutPlan(null);
        if (res.familyBundleId) {
          router.push({
            pathname: '/manual-payment',
            params: {
              bundleId: res.familyBundleId,
              section: res.section || check.section || 'men_children',
            },
          });
        } else {
          void loadPlans(true);
        }
      } catch (err) {
        Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const targetStudentId = isGuardian ? getGuardianChildId(selectedChild) : '';
      const section = isGuardian
        ? (selectedChild?.gender === 'female' ? 'ladies' : 'men_children')
        : (user?.enrollmentSection === 'ladies' || user?.gender === 'female' ? 'ladies' : 'men_children');
      const res = await api.post<{ subscription?: SubscriptionItem }>(
        '/api/subscriptions/select',
        {
          planKey: plan.key,
          section,
          sessionCount: count,
          ...(isGuardian && targetStudentId ? { studentId: targetStudentId } : {}),
        },
        { auth: true }
      );
      setCheckoutPlan(null);
      const createdSub = res.subscription;
      const fallbackMinor = getPlanMinorForPack(plan, count) * count;
      const totalMajor = formatMinorNumber(createdSub?.totalAmountMinor ?? fallbackMinor);
      const planTitle = locale === 'ar' ? plan.name?.ar || plan.key : plan.name?.en || plan.key;

      if (createdSub?._id) {
        router.push({
          pathname: '/manual-payment',
          params: {
            subscriptionId: createdSub._id,
            planName: selectedChildName ? `${planTitle} — ${selectedChildName}` : planTitle,
            sessionCount: String(count),
            totalAmount: totalMajor,
            currency: createdSub.currency || plan.currency || currency,
            section,
          },
        });
      } else {
        void loadPlans(true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ONBOARDING_REQUIRED') {
        setCheckoutPlan(null);
        setPendingAfterOnboarding({ plan, count });
        setOnboardingOpen(true);
        return;
      }
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setSubmitting(false);
    }
  };

  const activeSub = subscriptions.find((s) => s.status === 'active') || subscriptions[0] || null;
  const plans = catalog?.plans ?? [];
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const checkoutPacks = getAllowedPacksForPlan(checkoutPlan, catalog);
  const effectiveCheckoutCount = checkoutPacks.includes(sessionCount) ? sessionCount : (checkoutPacks[0] || 12);
  const checkoutMinor = checkoutPlan ? getPlanMinorForPack(checkoutPlan, effectiveCheckoutCount) : 0;
  const checkoutAnchorMinor = checkoutPlan ? Math.max(checkoutMinor, getPlanAnchorMinor(checkoutPlan)) : 0;
  const canToggleBundleInSheet = isGuardian && checkoutPlan?.key === 'mini' && familyChildren.length >= 2;
  const isBundleActive = canToggleBundleInSheet && checkoutMode === 'bundle';
  const selectedBundleChildren = isBundleActive
    ? familyChildren.filter((c) => bundleChildIds.includes(getGuardianChildId(c)))
    : [];
  const bundleValidation = isBundleActive
    ? validateMobileBundle(selectedBundleChildren, locale)
    : { valid: true, error: '', section: null };
  const perStudentTotalMinor = checkoutMinor * effectiveCheckoutCount;
  const checkoutTotalMinor = isBundleActive
    ? perStudentTotalMinor * selectedBundleChildren.length
    : perStudentTotalMinor;
  const checkoutSavedMinor = Math.max(
    0,
    (checkoutAnchorMinor - checkoutMinor) * effectiveCheckoutCount * (isBundleActive ? Math.max(1, selectedBundleChildren.length) : 1)
  );
  const checkoutSavePct = checkoutAnchorMinor > checkoutMinor
    ? Math.round(((checkoutAnchorMinor - checkoutMinor) / checkoutAnchorMinor) * 100)
    : 0;
  const checkoutCurrency = checkoutPlan?.currency || currency;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <IslamicHero
        title={locale === 'ar' ? 'الباقات والحلقات' : 'Plans & Circles'}
        subtitle={
          locale === 'ar'
            ? 'حلقات مركّزة وحصص فردية بخصومات تصل إلى 29% على الباقات الشهرية.'
            : 'Focused circles & 1-on-1 private plans with progressive pack discounts.'
        }
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => loadPlans(true)} tintColor={colors.emerald} />}
      >
        {isFromTrial ? (
          <View style={styles.onboardingCard}>
            <View style={[styles.headRow, { flexDirection: rowDir }]}>
              <Sparkles size={19} color={colors.goldDark} />
              <Text style={styles.onboardingTitle}>
                {locale === 'ar'
                  ? 'الباقة المقترحة من تقرير تقييمك التجريبي جاهزة'
                  : 'Your recommended plan from the trial report is ready'}
              </Text>
            </View>
            <Text style={[styles.onboardingSub, { textAlign: align }]}>
              {locale === 'ar'
                ? 'اضغط على الباقة المرشّحة أدناه لإتمام الاشتراك والمتابعة مع معلّمك مباشرة.'
                : 'Tap your highlighted plan below to subscribe and continue with your tutor.'}
            </Text>
            {paramPlan && catalog?.plans?.find((p) => p.key === paramPlan) ? (
              <PrimaryButton
                label={locale === 'ar' ? 'فتح الباقة المقترحة الآن' : 'Open Recommended Plan Now'}
                variant="gold"
                onPress={() => {
                  const target = catalog.plans?.find((p) => p.key === paramPlan);
                  if (target) openPlanCheckout(target);
                }}
              />
            ) : null}
          </View>
        ) : null}

        {isGuardian ? (
          familyChildren.length > 0 ? (
            <View style={styles.guardianChildCard}>
              <Text style={[styles.guardianChildHeading, { textAlign: align }]}>
                {locale === 'ar' ? 'اختر الابن المطلوب الاشتراك له:' : 'Select child to subscribe:'}
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.guardianChildRow}>
                {familyChildren.map((child) => {
                  const cid = getGuardianChildId(child);
                  const active = cid === getGuardianChildId(selectedChild);
                  return (
                    <Pressable
                      key={cid}
                      onPress={() => setSelectedChildId(cid)}
                      style={[styles.childChip, active && styles.childChipActive]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.childChipText, active && styles.childChipTextActive]}>
                        {getMobileAvatarEmoji(child.avatarPreset, '⭐')} {getGuardianChildName(child, t.common.student)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : !loading ? (
            <View style={styles.onboardingCard}>
              <Text style={[styles.onboardingTitle, { textAlign: align }]}>
                {locale === 'ar' ? 'أضف طفلك أولاً لاختيار باقة له' : 'Add a child first to choose a plan'}
              </Text>
              <PrimaryButton
                label={locale === 'ar' ? 'إضافة طفل الآن' : 'Add Child Now'}
                variant="gold"
                onPress={() => router.push('/guardian-child')}
              />
            </View>
          ) : null
        ) : null}

        {needsOnboarding ? (
          <View style={styles.onboardingCard}>
            <View style={[styles.headRow, { flexDirection: rowDir }]}>
              <ShieldAlert size={19} color={colors.goldDark} />
              <Text style={styles.onboardingTitle}>
                {locale === 'ar' ? 'استكمل بيانات حسابك أولاً' : 'Complete Your Account First'}
              </Text>
            </View>
            <Text style={[styles.onboardingSub, { textAlign: align }]}>
              {locale === 'ar'
                ? 'أدخل العمر والنوع ورقم الهاتف مرة واحدة فقط لفتح الاشتراك الفوري.'
                : 'Add your age, gender and phone once to unlock subscriptions.'}
            </Text>
            <PrimaryButton
              label={locale === 'ar' ? 'استكمال البيانات الآن (30 ثانية)' : 'Complete Setup Now'}
              variant="gold"
              onPress={() => setOnboardingOpen(true)}
            />
          </View>
        ) : null}

        {activeSub ? (
          <View style={styles.activeCard}>
            <View style={[styles.headRow, { flexDirection: rowDir }]}>
              <CreditCard size={18} color={colors.goldBright} />
              <Text style={styles.activeTitle}>{t.home.subscriptionCardTitle}</Text>
            </View>
            <Text style={[styles.activeName, { textAlign: align }]}>
              {locale === 'ar'
                ? activeSub.pricingSnapshot?.nameAr || activeSub.planKey
                : activeSub.pricingSnapshot?.nameEn || activeSub.planKey}
            </Text>
            <Text style={[styles.activeMeta, { textAlign: align }]}>
              {activeSub.status === 'pending_payment'
                ? (locale === 'ar'
                  ? `بانتظار التحويل ورفع الإيصال • ${activeSub.sessionCount} حصص`
                  : `Awaiting transfer proof • ${activeSub.sessionCount} sessions`)
                : activeSub.status === 'payment_review'
                  ? (locale === 'ar'
                    ? 'تم رفع الإيصال — قيد مراجعة الإدارة والتسكين ⏳'
                    : 'Receipt uploaded — Under Admin Review ⏳')
                  : (locale === 'ar'
                    ? `المتبقي ${activeSub.sessionsRemaining} من ${activeSub.sessionCount} حصة • الحالة: ${activeSub.status}`
                    : `${activeSub.sessionsRemaining} of ${activeSub.sessionCount} sessions left • ${activeSub.status}`)}
            </Text>
            {activeSub.status === 'pending_payment' ? (
              <PrimaryButton
                label={locale === 'ar' ? 'إتمام التحويل ورفع الإيصال الآن' : 'Complete Transfer & Upload Receipt'}
                variant="gold"
                onPress={() =>
                  router.push({
                    pathname: '/manual-payment',
                    params: {
                      subscriptionId: activeSub._id,
                      planName:
                        locale === 'ar'
                          ? activeSub.pricingSnapshot?.nameAr || activeSub.planKey
                          : activeSub.pricingSnapshot?.nameEn || activeSub.planKey,
                      sessionCount: String(activeSub.sessionCount),
                      totalAmount: formatMinorNumber(activeSub.totalAmountMinor || 0),
                      currency: activeSub.currency || currency,
                      section: activeSub.section || (isFemale ? 'ladies' : 'men_children'),
                    },
                  })
                }
                style={{ marginTop: spacing.xs }}
              />
            ) : null}
          </View>
        ) : null}

        {loading ? (
          <View style={{ gap: spacing.md }}>
            <SkeletonCard lines={3} />
            <SkeletonCard lines={3} />
          </View>
        ) : plans.length === 0 ? (
          <StateView
            mode="empty"
            title={locale === 'ar' ? 'تعذر تحميل الباقات حالياً' : 'Plans unavailable right now'}
            actionLabel={t.common.retry}
            onAction={() => void loadPlans(false)}
          />
        ) : (
          plans.map((plan) => {
            const planCurrency = plan.currency || currency;
            const minMinor = Number(plan.pricePerSessionMinor || 0);
            const anchorMinor = getPlanAnchorMinor(plan);
            const maxSave = plan.maxSavingsPercent ?? (
              anchorMinor > minMinor && minMinor > 0
                ? Math.round(((anchorMinor - minMinor) / anchorMinor) * 100)
                : 0
            );
            const fallback = PLAN_HIGHLIGHTS[plan.key];
            const isPopular = Boolean(plan.popular || fallback?.popular);
            const apiFeatures = Array.isArray(plan.features)
              ? plan.features
              : (locale === 'ar' ? plan.features?.ar : plan.features?.en) ?? [];
            const featureList = apiFeatures.length
              ? apiFeatures
              : (locale === 'ar' ? fallback?.ar : fallback?.en) ?? [];

            const capacityLabel =
              plan.maxStudents === 1
                ? (locale === 'ar' ? 'فردية (طالب واحد 1-on-1)' : '1-on-1 Private')
                : plan.minStudents && plan.maxStudents
                  ? (locale === 'ar'
                    ? `${plan.minStudents}–${plan.maxStudents} طلاب`
                    : `${plan.minStudents}–${plan.maxStudents} students`)
                  : '';

            const durationLabel =
              locale === 'ar'
                ? plan.durationLabel?.ar || ''
                : plan.durationLabel?.en || '';

            return (
              <View key={plan.key} style={[styles.planCard, isPopular && styles.planCardPopular]}>
                <View style={styles.imageBanner}>
                  <Image
                    source={{ uri: getPlanImageUri(plan.key, isFemale) }}
                    style={styles.planImage}
                    resizeMode="cover"
                  />
                  <View style={styles.imageScrim} />
                  {isPopular ? (
                    <View style={[styles.popularPill, isRTL ? { right: 12 } : { left: 12 }]}>
                      <Sparkles size={12} color={colors.emeraldDeep} />
                      <Text style={styles.popularText}>
                        {locale === 'ar' ? 'الأكثر طلباً • يبدأ فوراً' : 'Most Popular • Instant Start'}
                      </Text>
                    </View>
                  ) : null}
                  <View style={[styles.imageMetaRow, { flexDirection: rowDir }]}>
                    {capacityLabel ? (
                      <View style={styles.imgChip}>
                        <Users size={12} color={colors.goldBright} />
                        <Text style={styles.imgChipText}>{capacityLabel}</Text>
                      </View>
                    ) : null}
                    {durationLabel ? (
                      <View style={styles.imgChip}>
                        <Clock size={12} color={colors.goldBright} />
                        <Text style={styles.imgChipText}>{durationLabel}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>

                <View style={styles.planBody}>
                  <Text style={[styles.planName, { textAlign: align }]}>
                    {locale === 'ar' ? plan.name?.ar || plan.key : plan.name?.en || plan.key}
                  </Text>

                  {maxSave > 0 ? (
                    <View style={[styles.savingsRow, { flexDirection: rowDir }]}>
                      <Text style={styles.anchorText}>
                        {formatMoneyLabel(anchorMinor, planCurrency, locale)}
                      </Text>
                      <View style={styles.saveBadge}>
                        <Text style={styles.saveBadgeText}>
                          {locale === 'ar' ? `وفّر حتى ${maxSave}%` : `Save up to ${maxSave}%`}
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  <View style={[styles.priceRow, { flexDirection: rowDir }]}>
                    <Text style={styles.priceText}>
                      {locale === 'ar' ? 'تبدأ من ' : 'From '}
                      {minMinor > 0 ? formatMoneyLabel(minMinor, planCurrency, locale) : '—'}
                    </Text>
                    <View style={styles.perSessionBadge}>
                      <Text style={styles.perSessionText}>
                        {locale === 'ar' ? 'للحصة الواحدة' : 'per session'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.featuresWrap}>
                    {featureList.slice(0, 3).map((feat, i) => (
                      <View key={i} style={[styles.featRow, { flexDirection: rowDir }]}>
                        <CheckCircle2 size={15} color={colors.emerald} />
                        <Text style={[styles.featText, { textAlign: align }]}>{feat}</Text>
                      </View>
                    ))}
                  </View>

                  <PrimaryButton
                    label={locale === 'ar' ? 'اختيار عدد الحصص والاشتراك' : 'Choose Sessions & Subscribe'}
                    variant={isPopular ? 'gold' : 'primary'}
                    onPress={() => openPlanCheckout(plan)}
                    style={{ marginTop: spacing.xs }}
                  />
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Step 2: Choose Session Count & Live Volume-Discount Checkout Sheet */}
      <Modal
        visible={Boolean(checkoutPlan)}
        transparent
        animationType="slide"
        onRequestClose={() => setCheckoutPlan(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: spacing.md }}>
            <View style={[styles.modalHeader, { flexDirection: rowDir }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { textAlign: align }]}>
                  {checkoutPlan
                    ? (locale === 'ar' ? checkoutPlan.name?.ar || checkoutPlan.key : checkoutPlan.name?.en || checkoutPlan.key)
                    : ''}
                  {isGuardian && !isBundleActive && selectedChildName ? ` • ${selectedChildName}` : ''}
                </Text>
                <Text style={[styles.modalSub, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `سعر الحصة المختارة: ${formatMoneyLabel(checkoutMinor, checkoutCurrency, locale)}`
                    : `Selected rate: ${formatMoneyLabel(checkoutMinor, checkoutCurrency, locale)} / session`}
                </Text>
              </View>
              <Pressable onPress={() => setCheckoutPlan(null)} style={styles.modalCloseBtn} accessibilityRole="button">
                <X size={20} color={colors.textSecondary} />
              </Pressable>
            </View>

            {canToggleBundleInSheet ? (
              <View style={styles.bundleBlock}>
                <View style={[styles.modeToggleRow, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() => setCheckoutMode('single')}
                    style={[styles.modeToggleBtn, checkoutMode === 'single' && styles.modeToggleBtnActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: checkoutMode === 'single' }}
                  >
                    <Text style={[styles.modeToggleText, checkoutMode === 'single' && styles.modeToggleTextActive]}>
                      {locale === 'ar' ? 'طالب واحد' : 'Single Student'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setCheckoutMode('bundle')}
                    style={[styles.modeToggleBtn, checkoutMode === 'bundle' && styles.modeToggleBtnActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: checkoutMode === 'bundle' }}
                  >
                    <Text style={[styles.modeToggleText, checkoutMode === 'bundle' && styles.modeToggleTextActive]}>
                      {locale === 'ar' ? 'باقة الإخوة (2–3 معاً)' : 'Siblings Bundle (2–3)'}
                    </Text>
                  </Pressable>
                </View>

                {isBundleActive ? (
                  <View style={styles.bundlePickWrap}>
                    <Text style={[styles.packHeading, { textAlign: align }]}>
                      {locale === 'ar' ? 'اختر 2 إلى 3 إخوة لحلقة مشتركة:' : 'Pick 2–3 siblings for one circle:'}
                    </Text>
                    <View style={[styles.bundleChipsWrap, { flexDirection: rowDir }]}>
                      {familyChildren.map((child) => {
                        const cid = getGuardianChildId(child);
                        const checked = bundleChildIds.includes(cid);
                        const hasOpenSub = OPEN_SUB_STATUSES.has(String(child.subscription?.status || ''));
                        const disabled = hasOpenSub || (!checked && bundleChildIds.length >= 3);
                        return (
                          <Pressable
                            key={cid}
                            disabled={disabled}
                            onPress={() => toggleBundleChild(cid)}
                            style={[
                              styles.childChip,
                              checked && styles.childChipActive,
                              disabled && styles.chipDisabled,
                            ]}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked, disabled }}
                          >
                            <Text style={[styles.childChipText, checked && styles.childChipTextActive]}>
                              {getMobileAvatarEmoji(child.avatarPreset, '⭐')} {getGuardianChildName(child, t.common.student)}
                              {hasOpenSub ? (locale === 'ar' ? ' (مشترك)' : ' (Active)') : ''}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {bundleValidation.error ? (
                      <View style={styles.bundleErrBox}>
                        <Text style={[styles.bundleErrText, { textAlign: align }]}>{bundleValidation.error}</Text>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}

            <Text style={[styles.packHeading, { textAlign: align }]}>
              {locale === 'ar' ? 'اختر الباقة الشهرية (كلما زاد العدد زاد التوفير):' : 'Select your monthly pack:'}
            </Text>

            <View style={styles.packGrid}>
              {checkoutPacks.map((cnt) => {
                const active = effectiveCheckoutCount === cnt;
                const packMinor = checkoutPlan ? getPlanMinorForPack(checkoutPlan, cnt) : 0;
                const packTotalMinor = packMinor * cnt;
                const packSavePct = checkoutAnchorMinor > packMinor && packMinor > 0
                  ? Math.round(((checkoutAnchorMinor - packMinor) / checkoutAnchorMinor) * 100)
                  : 0;
                const recommended = cnt === 12;
                return (
                  <Pressable
                    key={cnt}
                    onPress={() => setSessionCount(cnt)}
                    style={[styles.packOption, active && styles.packOptionActive]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                  >
                    {recommended ? (
                      <View style={styles.recPill}>
                        <Text style={styles.recPillText}>
                          {locale === 'ar' ? 'الأكثر توفيراً ⭐' : 'Best Value ⭐'}
                        </Text>
                      </View>
                    ) : packSavePct > 0 ? (
                      <View style={styles.recPill}>
                        <Text style={styles.recPillText}>
                          {locale === 'ar' ? `وفّر ${packSavePct}%` : `Save ${packSavePct}%`}
                        </Text>
                      </View>
                    ) : null}
                    <Text style={[styles.packCount, active && styles.packCountActive]}>
                      {cnt} {locale === 'ar' ? (cnt === 12 ? 'حصة' : 'حصص') : 'sessions'}
                    </Text>
                    <Text style={[styles.packPrice, active && styles.packPriceActive]}>
                      {formatMoneyLabel(packTotalMinor, checkoutCurrency, locale)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.summaryBox}>
              <View style={[styles.summaryRow, { flexDirection: rowDir }]}>
                <Text style={styles.summaryLabel}>{locale === 'ar' ? 'سعر الحصة' : 'Per Session'}</Text>
                <Text style={styles.summaryVal}>
                  {formatMoneyLabel(checkoutMinor, checkoutCurrency, locale)}
                </Text>
              </View>
              <View style={[styles.summaryRow, { flexDirection: rowDir }]}>
                <Text style={styles.summaryLabel}>{locale === 'ar' ? 'عدد الحصص المختار' : 'Selected Sessions'}</Text>
                <Text style={styles.summaryVal}>
                  {effectiveCheckoutCount} {locale === 'ar' ? (effectiveCheckoutCount === 12 ? 'حصة' : 'حصص') : 'sessions'}
                </Text>
              </View>
              {isBundleActive ? (
                <View style={[styles.summaryRow, { flexDirection: rowDir }]}>
                  <Text style={styles.summaryLabel}>{locale === 'ar' ? 'حساب باقة العيلة' : 'Bundle Breakdown'}</Text>
                  <Text style={styles.summaryVal}>
                    {formatMoneyLabel(perStudentTotalMinor, checkoutCurrency, locale)} × {selectedBundleChildren.length}
                  </Text>
                </View>
              ) : null}
              {checkoutSavedMinor > 0 ? (
                <View style={[styles.summaryRow, { flexDirection: rowDir }]}>
                  <Text style={styles.savedLabel}>
                    {locale === 'ar' ? `قيمة التوفير (${checkoutSavePct}%)` : `Your Savings (${checkoutSavePct}%)`}
                  </Text>
                  <Text style={styles.savedVal}>
                    -{formatMoneyLabel(checkoutSavedMinor, checkoutCurrency, locale)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.summaryDivider} />
              <View style={[styles.summaryRow, { flexDirection: rowDir }]}>
                <Text style={styles.totalLabel}>{locale === 'ar' ? 'الإجمالي المطلوب' : 'Total Amount'}</Text>
                <Text style={styles.totalVal}>
                  {formatMoneyLabel(checkoutTotalMinor, checkoutCurrency, locale)}
                </Text>
              </View>
            </View>

            {checkoutPlan ? (
              <PrimaryButton
                label={
                  isBundleActive && !bundleValidation.valid
                    ? (locale === 'ar' ? 'اختر 2–3 إخوة متوافقين للمتابعة' : 'Select 2–3 compatible siblings')
                    : (locale === 'ar'
                      ? `تأكيد الاشتراك — ${formatMoneyLabel(checkoutTotalMinor, checkoutCurrency, locale)}`
                      : `Confirm Subscription — ${formatMoneyLabel(checkoutTotalMinor, checkoutCurrency, locale)}`)
                }
                variant="gold"
                disabled={isBundleActive && !bundleValidation.valid}
                loading={submitting}
                onPress={() => void confirmPlanSubscription(checkoutPlan, effectiveCheckoutCount)}
              />
            ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <OnboardingModal
        visible={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onCompleted={() => {
          if (pendingAfterOnboarding) {
            const { plan, count } = pendingAfterOnboarding;
            setPendingAfterOnboarding(null);
            setTimeout(() => {
              void confirmPlanSubscription(plan, count, true);
            }, 350);
          }
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  scroll: { flex: 1, backgroundColor: colors.ivory },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  onboardingCard: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  onboardingTitle: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  onboardingSub: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary, lineHeight: 20 },
  guardianChildCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderMint,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadows.card,
  },
  guardianChildHeading: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  guardianChildRow: { gap: spacing.xs },
  childChip: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  childChipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  childChipText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary },
  childChipTextActive: { color: colors.textInverse },
  activeCard: {
    backgroundColor: colors.emeraldDeep,
    borderRadius: radius.xl,
    padding: spacing.xl,
    gap: 6,
    ...shadows.elevated,
  },
  activeTitle: { fontSize: 13, fontFamily: fonts.bold, color: colors.goldBright },
  activeName: { fontSize: 19, fontFamily: fonts.extraBold, color: colors.textInverse },
  activeMeta: { fontSize: 13, fontFamily: fonts.medium, color: colors.mint },
  planCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    overflow: 'hidden',
    ...shadows.card,
  },
  planCardPopular: { borderWidth: 2, borderColor: colors.gold, ...shadows.elevated },
  imageBanner: {
    height: 158,
    width: '100%',
    backgroundColor: colors.emeraldDeep,
    position: 'relative',
    justifyContent: 'flex-end',
  },
  planImage: { ...StyleSheet.absoluteFillObject, width: '100%', height: '100%' },
  imageScrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(7, 53, 40, 0.34)' },
  popularPill: {
    position: 'absolute',
    top: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.gold,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  popularText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.emeraldDeep },
  imageMetaRow: { padding: spacing.md, gap: spacing.xs, flexWrap: 'wrap' },
  imgChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(5, 39, 29, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 107, 0.4)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  imgChipText: { fontSize: 11, fontFamily: fonts.bold, color: colors.textInverse },
  planBody: { padding: spacing.lg, gap: spacing.sm },
  headRow: { alignItems: 'center', gap: spacing.sm },
  planName: { fontSize: 18, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  savingsRow: { alignItems: 'center', gap: spacing.xs, marginTop: 2 },
  anchorText: {
    fontSize: 13,
    fontFamily: fonts.bold,
    color: colors.textTertiary,
    textDecorationLine: 'line-through',
  },
  saveBadge: {
    backgroundColor: colors.goldSoft,
    borderWidth: 1,
    borderColor: colors.gold,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  saveBadgeText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.goldDark },
  priceRow: { alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  priceText: { fontSize: 24, fontFamily: fonts.extraBold, color: colors.emerald },
  perSessionBadge: {
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  perSessionText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  featuresWrap: { gap: 6, marginTop: 2 },
  featRow: { alignItems: 'center', gap: spacing.sm },
  featText: { flex: 1, fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 39, 29, 0.62)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    maxHeight: '90%',
  },
  bundleBlock: { gap: spacing.sm },
  modeToggleRow: {
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: 4,
    gap: 6,
  },
  modeToggleBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  modeToggleBtnActive: { backgroundColor: colors.emerald },
  modeToggleText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary },
  modeToggleTextActive: { color: colors.white },
  bundlePickWrap: { gap: spacing.xs },
  bundleChipsWrap: { flexWrap: 'wrap', gap: spacing.xs },
  chipDisabled: { opacity: 0.45 },
  bundleErrBox: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  bundleErrText: { fontSize: 12, fontFamily: fonts.bold, color: colors.danger, lineHeight: 18 },
  modalHeader: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  modalTitle: { fontSize: 19, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  modalSub: { fontSize: 13, fontFamily: fonts.semiBold, color: colors.emerald },
  modalCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  packHeading: { fontSize: 14, fontFamily: fonts.bold, color: colors.textPrimary },
  packGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  packOption: {
    width: '47.5%',
    flexGrow: 1,
    backgroundColor: colors.cream,
    borderRadius: radius.lg,
    borderWidth: 1.4,
    borderColor: colors.borderStrong,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    gap: 4,
    position: 'relative',
  },
  packOptionActive: {
    backgroundColor: colors.emerald,
    borderColor: colors.emeraldDeep,
    ...shadows.card,
  },
  recPill: {
    backgroundColor: colors.gold,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    marginBottom: 2,
  },
  recPillText: { fontSize: 10, fontFamily: fonts.extraBold, color: colors.emeraldDeep },
  packCount: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  packCountActive: { color: colors.white },
  packPrice: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary },
  packPriceActive: { color: colors.goldBright },
  summaryBox: {
    backgroundColor: colors.ivory,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    gap: 8,
  },
  summaryRow: { alignItems: 'center', justifyContent: 'space-between' },
  summaryLabel: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary },
  summaryVal: { fontSize: 13, fontFamily: fonts.bold, color: colors.textPrimary },
  savedLabel: { fontSize: 13, fontFamily: fonts.bold, color: colors.emerald },
  savedVal: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emerald },
  summaryDivider: { height: 1, backgroundColor: colors.border },
  totalLabel: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  totalVal: { fontSize: 20, fontFamily: fonts.extraBold, color: colors.emerald },
});
