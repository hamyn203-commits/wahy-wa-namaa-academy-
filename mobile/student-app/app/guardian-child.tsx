import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check, CreditCard, Link2, Sparkles, UserPlus, Users, X } from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { api } from '../src/lib/api';
import { GuardianChildControls } from '../src/components/GuardianChildControls';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { WeeklyMilestoneCard } from '../src/components/WeeklyMilestoneCard';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../src/theme/tokens';
import { GuardianChildSummary, GuardianFamilyOverview, GuardianInvitation } from '../src/types/academy';

interface ReportHistoryItem {
  sessionId?: string;
  scheduledAt?: string;
  teacherName?: string;
  memorizationScore?: number;
  tajweedScore?: number;
  surahRecited?: string;
  fromAyah?: number;
  toAyah?: number;
  nextHomework?: string;
  notes?: string;
}

interface ChildReportPayload {
  reportsCount?: number;
  reports?: ReportHistoryItem[];
}

function getChildId(child: GuardianChildSummary | undefined): string {
  if (!child) return '';
  return String(child.studentId || child.student?._id || '');
}

function getChildName(child: GuardianChildSummary | undefined, fallback: string): string {
  return child?.name || child?.student?.name || fallback;
}

export default function GuardianChildScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ studentId?: string }>();
  const { locale, isRTL, t } = useI18n();

  const [children, setChildren] = useState<GuardianChildSummary[]>([]);
  const [invitations, setInvitations] = useState<GuardianInvitation[]>([]);
  const paramStudentId = String(Array.isArray(params.studentId) ? params.studentId[0] || '' : params.studentId || '').trim();
  const [selectedId, setSelectedId] = useState<string>(paramStudentId);
  const lastAppliedParamRef = useRef<string>(paramStudentId);
  const [report, setReport] = useState<ChildReportPayload | null>(null);
  const [studentCode, setStudentCode] = useState('');
  const [showLinkCodeSection, setShowLinkCodeSection] = useState(false);

  // Family-First Add Child (Ages 4–17, no email/phone needed)
  const [newChildName, setNewChildName] = useState('');
  const [newChildAge, setNewChildAge] = useState('');
  const [newChildGender, setNewChildGender] = useState<'male' | 'female'>('male');
  const [creatingChild, setCreatingChild] = useState(false);

  // Quick Trial
  const [bookingTrial, setBookingTrial] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [linking, setLinking] = useState(false);

  const loadGuardianData = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true);
    else setLoading(true);
    try {
      const [famRes, invRes] = await Promise.allSettled([
        api.get<GuardianFamilyOverview>('/api/guardian/family-overview', { auth: true }),
        api.get<{ invitations?: GuardianInvitation[] }>('/api/guardian/invitations', { auth: true }),
      ]);
      if (famRes.status === 'fulfilled') {
        const list = famRes.value.children ?? [];
        setChildren(list);
        const firstId = getChildId(list[0]);
        if ((!selectedId || !list.some((item) => getChildId(item) === selectedId)) && firstId) {
          setSelectedId(firstId);
        }
      }
      if (invRes.status === 'fulfilled') {
        setInvitations(invRes.value.invitations ?? []);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadGuardianData(false);
  }, [loadGuardianData]);

  useEffect(() => {
    if (!paramStudentId || lastAppliedParamRef.current === paramStudentId) return;
    lastAppliedParamRef.current = paramStudentId;
    setSelectedId(paramStudentId);
  }, [paramStudentId]);

  useEffect(() => {
    if (!selectedId) {
      setReport(null);
      return;
    }
    let active = true;
    void api
      .get<ChildReportPayload>(`/api/guardian/reports/${encodeURIComponent(selectedId)}`, { auth: true })
      .then((res) => {
        if (active) setReport(res);
      })
      .catch(() => {
        if (active) setReport(null);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  const handleCreateChild = async () => {
    const cleanName = newChildName.trim();
    const numericAge = Number(newChildAge);
    if (cleanName.length < 2) {
      Alert.alert(t.brandShort, locale === 'ar' ? 'أدخل اسم الطفل (حرفان على الأقل).' : 'Enter child name (at least 2 characters).');
      return;
    }
    if (!Number.isInteger(numericAge) || numericAge < 4 || numericAge > 17) {
      Alert.alert(t.brandShort, locale === 'ar' ? 'عمر الطفل يجب أن يكون بين 4 و 17 سنة.' : 'Child age must be between 4 and 17.');
      return;
    }
    setCreatingChild(true);
    try {
      const res = await api.post<{ child?: { studentId?: string; name?: string } }>(
        '/api/guardian/children',
        {
          name: cleanName,
          age: numericAge,
          gender: newChildGender,
          preferredTrack: numericAge <= 9 ? 'kids_foundation' : 'memorization',
          currentLevel: 'beginner',
          avatarPreset: 'star',
        },
        { auth: true }
      );
      setNewChildName('');
      setNewChildAge('');
      if (res.child?.studentId) {
        setSelectedId(String(res.child.studentId));
      }
      Alert.alert(
        t.common.success,
        locale === 'ar'
          ? `تم إنشاء ملف ${res.child?.name || cleanName} وربطه بحسابك بنجاح!`
          : `Created ${res.child?.name || cleanName}'s profile!`
      );
      await loadGuardianData(true);
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setCreatingChild(false);
    }
  };

  const handleBookQuickTrial = async (child: GuardianChildSummary) => {
    const cid = getChildId(child);
    if (!cid || bookingTrial) return;
    setBookingTrial(true);
    try {
      const res = await api.post<{ message?: string }>(
        `/api/guardian/children/${encodeURIComponent(cid)}/trial`,
        { preferredTimeSlot: 'evening' },
        { auth: true }
      );
      Alert.alert(
        t.common.success,
        res.message
          || (locale === 'ar'
            ? 'تم استلام طلب الحصة التجريبية المجانية، سنتواصل معك عبر واتساب لتأكيد الموعد.'
            : 'Free trial request received! We will confirm via WhatsApp.')
      );
      await loadGuardianData(true);
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setBookingTrial(false);
    }
  };

  const handleLinkChild = async () => {
    const clean = studentCode.trim().toUpperCase();
    if (!clean) {
      Alert.alert(t.brandShort, t.auth.missingFields);
      return;
    }
    setLinking(true);
    try {
      const res = await api.post<{ message?: string }>(
        '/api/guardian/link-child',
        { studentCode: clean },
        { auth: true }
      );
      setStudentCode('');
      Alert.alert(t.common.success, res.message || (locale === 'ar' ? 'تم ربط الطالب بنجاح!' : 'Child linked successfully!'));
      void loadGuardianData(true);
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setLinking(false);
    }
  };

  const respondInvitation = async (id: string, action: 'accept' | 'reject') => {
    try {
      await api.post(`/api/guardian/invitations/${encodeURIComponent(id)}/respond`, { action }, { auth: true });
      void loadGuardianData(true);
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    }
  };

  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const selectedChild = children.find((item) => getChildId(item) === selectedId) || children[0] || null;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <IslamicHero
        title={locale === 'ar' ? 'بوابة الأسرة والأبناء' : 'Family & Children Hub'}
        subtitle={locale === 'ar' ? 'أضف أطفالك بدون إيميل أو هاتف وتابع حلقاتهم وتقاريرهم.' : 'Add your children without email/phone and track their Quran progress.'}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => loadGuardianData(true)} tintColor={colors.emerald} />}
      >
        {/* Family-First: Create Managed Child (Ages 4–17) */}
        <View style={styles.card}>
          <View style={[styles.headRow, { flexDirection: rowDir }]}>
            <UserPlus size={18} color={colors.emerald} />
            <Text style={styles.cardTitle}>
              {locale === 'ar' ? 'إضافة طفل جديد (بدون إيميل أو هاتف)' : 'Add New Child (No Email/Phone)'}
            </Text>
          </View>

          <TextInput
            value={newChildName}
            onChangeText={setNewChildName}
            placeholder={locale === 'ar' ? 'اسم الطفل (مثال: عمر أحمد)' : "Child's full name"}
            placeholderTextColor={colors.textTertiary}
            style={[styles.textInput, { textAlign: align }]}
          />

          <View style={[styles.inlineRow, { flexDirection: rowDir }]}>
            <TextInput
              value={newChildAge}
              onChangeText={(txt) => setNewChildAge(txt.replace(/\D/g, '').slice(0, 2))}
              placeholder={locale === 'ar' ? 'العمر (4–17)' : 'Age (4–17)'}
              placeholderTextColor={colors.textTertiary}
              keyboardType="number-pad"
              style={[styles.textInput, styles.ageInput, { textAlign: align }]}
            />
            <View style={[styles.genderRow, { flexDirection: rowDir }]}>
              {(['male', 'female'] as const).map((g) => (
                <Pressable
                  key={g}
                  onPress={() => setNewChildGender(g)}
                  style={[styles.genderBtn, newChildGender === g && styles.genderBtnActive]}
                >
                  <Text style={[styles.genderText, newChildGender === g && styles.genderTextActive]}>
                    {g === 'male' ? (locale === 'ar' ? 'ولد' : 'Boy') : (locale === 'ar' ? 'بنت' : 'Girl')}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <PrimaryButton
            label={locale === 'ar' ? 'حفظ ملف الطفل' : 'Create Child Profile'}
            loading={creatingChild}
            onPress={() => void handleCreateChild()}
          />

          <Pressable onPress={() => setShowLinkCodeSection((v) => !v)} style={styles.toggleLink}>
            <Link2 size={14} color={colors.textSecondary} />
            <Text style={styles.toggleLinkText}>
              {locale === 'ar' ? 'لديّ ابن بالغ أنشأ حسابه بنفسه (ربط بكود الطالب)' : 'Link existing adult student via code'}
            </Text>
          </Pressable>

          {showLinkCodeSection ? (
            <View style={styles.linkSubBox}>
              <TextInput
                value={studentCode}
                onChangeText={setStudentCode}
                placeholder="WN-XXXXXXXX"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="characters"
                style={styles.codeInput}
              />
              <PrimaryButton
                label={locale === 'ar' ? 'ربط الطالب الآن' : 'Link Student Now'}
                loading={linking}
                onPress={() => void handleLinkChild()}
              />
            </View>
          ) : null}
        </View>

        {/* Pending Invitations */}
        {invitations.length > 0 ? (
          <View style={styles.card}>
            <Text style={[styles.cardTitle, { textAlign: align }]}>
              {locale === 'ar' ? 'دعوات الربط المعلقة' : 'Pending Invitations'}
            </Text>
            {invitations.map((inv) => (
              <View key={inv._id} style={styles.invRow}>
                <Text style={[styles.invName, { textAlign: align }]}>
                  {inv.student?.name || inv.student?.email || t.common.student}
                </Text>
                <View style={[styles.invActions, { flexDirection: rowDir }]}>
                  <Pressable onPress={() => void respondInvitation(inv._id, 'accept')} style={styles.acceptBtn}>
                    <Check size={15} color={colors.white} />
                    <Text style={styles.acceptText}>{locale === 'ar' ? 'قبول' : 'Accept'}</Text>
                  </Pressable>
                  <Pressable onPress={() => void respondInvitation(inv._id, 'reject')} style={styles.rejectBtn}>
                    <X size={15} color={colors.danger} />
                    <Text style={styles.rejectText}>{locale === 'ar' ? 'رفض' : 'Decline'}</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {/* Linked Children Selector, Kid Access & Reports */}
        {loading ? (
          <SkeletonCard lines={3} />
        ) : children.length > 0 ? (
          <View style={styles.card}>
            <View style={[styles.headRow, { flexDirection: rowDir }]}>
              <Users size={18} color={colors.emerald} />
              <Text style={styles.cardTitle}>{locale === 'ar' ? 'أبنائي وتقاريرهم' : 'My Children & Reports'}</Text>
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {children.map((c, idx) => {
                const cid = getChildId(c) || `child-${idx}`;
                const active = selectedId === cid;
                return (
                  <Pressable
                    key={cid}
                    onPress={() => setSelectedId(cid)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {getChildName(c, t.common.student)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {selectedChild ? (
              <View style={styles.reportBox}>
                <Text style={[styles.reportLine, { textAlign: align }]}>
                  {locale === 'ar'
                    ? `الحصص القادمة: ${selectedChild.upcomingSessions ?? selectedChild.stats?.upcomingSessions ?? 0} • واجبات مطلوبة: ${selectedChild.pendingHomework ?? selectedChild.stats?.pendingHomework ?? 0}`
                    : `Upcoming: ${selectedChild.upcomingSessions ?? 0} • Pending HW: ${selectedChild.pendingHomework ?? 0}`}
                </Text>
                {selectedChild.subscription ? (
                  <Text style={[styles.reportLine, { textAlign: align }]}>
                    {locale === 'ar'
                      ? `رصيد الباقة المتبقي: ${selectedChild.subscription.sessionsRemaining ?? 0} حصة`
                      : `Package balance: ${selectedChild.subscription.sessionsRemaining ?? 0} sessions`}
                  </Text>
                ) : selectedChild.nextAction?.code === 'book_trial' ? (
                  <Pressable
                    onPress={() => void handleBookQuickTrial(selectedChild)}
                    disabled={bookingTrial}
                    style={[styles.secondaryActionBtn, { flexDirection: rowDir }]}
                  >
                    <Sparkles size={15} color={colors.white} />
                    <Text style={styles.secondaryActionText}>
                      {bookingTrial
                        ? (locale === 'ar' ? 'جاري حجز الحصة التجريبية…' : 'Booking trial…')
                        : (locale === 'ar' ? 'حجز الحصة التجريبية المجانية' : 'Book Free Trial Lesson')}
                    </Text>
                  </Pressable>
                ) : null}

                {(!selectedChild.subscription || Number(selectedChild.subscription.sessionsRemaining ?? 0) <= 2) ? (
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: '/plans',
                        params: {
                          studentId: getChildId(selectedChild),
                          childName: getChildName(selectedChild, t.common.student),
                          section: selectedChild.gender === 'female' ? 'ladies' : 'men_children',
                        },
                      })
                    }
                    style={[styles.planActionBtn, { flexDirection: rowDir }]}
                    accessibilityRole="button"
                  >
                    <CreditCard size={15} color={colors.emeraldDeep} />
                    <Text style={styles.planActionText}>
                      {locale === 'ar'
                        ? `اختيار باقة اشتراك لـ ${getChildName(selectedChild, t.common.student)}`
                        : `Choose subscription plan for ${getChildName(selectedChild, t.common.student)}`}
                    </Text>
                  </Pressable>
                ) : null}

                {selectedChild.canManageChild ? (
                  <GuardianChildControls
                    child={selectedChild}
                    locale={locale}
                    isRTL={isRTL}
                    onRefreshFamily={() => loadGuardianData(true)}
                  />
                ) : null}
              </View>
            ) : null}

            {selectedId ? <WeeklyMilestoneCard studentId={selectedId} /> : null}

            {report?.reports && report.reports.length > 0 ? (
              <View style={styles.reportsList}>
                {report.reports.slice(0, 5).map((item, index) => (
                  <View key={item.sessionId || `rep-${index}`} style={styles.reportCard}>
                    <Text style={[styles.reportCardTitle, { textAlign: align }]}>
                      {item.surahRecited
                        ? (locale === 'ar' ? `سورة ${item.surahRecited}` : `Surah ${item.surahRecited}`)
                        : (locale === 'ar' ? 'حلقة تسميع' : 'Recitation Session')}
                    </Text>
                    <Text style={[styles.reportCardMeta, { textAlign: align }]}>
                      {locale === 'ar'
                        ? `الحفظ: ${item.memorizationScore ?? '—'}/10 • التجويد: ${item.tajweedScore ?? '—'}/10`
                        : `Memorization: ${item.memorizationScore ?? '—'}/10 • Tajweed: ${item.tajweedScore ?? '—'}/10`}
                    </Text>
                    {item.notes ? (
                      <Text style={[styles.reportCardNotes, { textAlign: align }]}>{item.notes}</Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  scroll: { flex: 1, backgroundColor: colors.ivory },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.card,
  },
  headRow: { alignItems: 'center', gap: spacing.sm },
  cardTitle: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  textInput: {
    minHeight: TOUCH_MIN + 2,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    color: colors.textPrimary,
  },
  inlineRow: { gap: spacing.sm, alignItems: 'center' },
  ageInput: { flex: 1 },
  genderRow: { flex: 1.3, gap: spacing.xs },
  genderBtn: {
    flex: 1,
    minHeight: TOUCH_MIN + 2,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  genderBtnActive: { borderColor: colors.emerald, backgroundColor: colors.emeraldSoft },
  genderText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary },
  genderTextActive: { color: colors.emeraldDark },
  toggleLink: {
    minHeight: TOUCH_MIN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  toggleLinkText: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary },
  linkSubBox: { gap: spacing.sm },
  codeInput: {
    minHeight: TOUCH_MIN + 2,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 18,
    fontFamily: fonts.extraBold,
    letterSpacing: 2,
    color: colors.emeraldDark,
    textAlign: 'center',
  },
  invRow: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.cream,
    gap: spacing.sm,
  },
  invName: { fontSize: 15, fontFamily: fonts.bold, color: colors.textPrimary },
  invActions: { gap: spacing.sm },
  acceptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.emerald,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
  },
  acceptText: { color: colors.white, fontSize: 13, fontFamily: fonts.bold },
  rejectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
  },
  rejectText: { color: colors.danger, fontSize: 13, fontFamily: fonts.bold },
  chips: { gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.ivory,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  chipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  chipText: { fontSize: 13, fontFamily: fonts.bold, color: colors.textSecondary },
  chipTextActive: { color: colors.textInverse },
  reportBox: {
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 8,
  },
  reportLine: { fontSize: 14, fontFamily: fonts.bold, color: colors.emeraldDark },
  secondaryActionBtn: {
    minHeight: TOUCH_MIN,
    backgroundColor: colors.emerald,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
  },
  secondaryActionText: { color: colors.white, fontSize: 13, fontFamily: fonts.bold },
  planActionBtn: {
    minHeight: TOUCH_MIN,
    backgroundColor: colors.goldBright,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
  },
  planActionText: { color: colors.emeraldDeep, fontSize: 13, fontFamily: fonts.extraBold },
  reportsList: { gap: spacing.sm },
  reportCard: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    gap: 4,
  },
  reportCardTitle: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  reportCardMeta: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary },
  reportCardNotes: { fontSize: 12, fontFamily: fonts.regular, color: colors.textPrimary, lineHeight: 18 },
});
