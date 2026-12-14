import React, { useCallback, useEffect, useState } from 'react';
import { Alert, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Activity,
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Clock,
  MessageCircle,
  Send,
  Shield,
  Sparkles,
  Star,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import {
  buildWeeklyFamilyDigest,
  getSessionEvaluation,
  getTrialLevelLabel,
  getTrialTrackLabel,
  normalizeStudentSummary,
} from '../../src/lib/contracts';
import { formatDateTime } from '../../src/lib/formatters';
import { StudentSummaryResponse } from '../../src/types/teacher';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { SkeletonDashboard } from '../../src/components/SkeletonCard';
import { StateView } from '../../src/components/StateView';
import { StatTile } from '../../src/components/StatTile';
import { colors, fonts, radius, shadows, spacing } from '../../src/theme/tokens';

export default function StudentDetailScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { studentId } = useLocalSearchParams<{ studentId: string }>();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [rawSummary, setRawSummary] = useState<StudentSummaryResponse | null>(null);
  const [openingChat, setOpeningChat] = useState<'student' | 'guardian' | null>(null);
  const [sendingDigest, setSendingDigest] = useState(false);

  const loadSummary = useCallback(
    async (isRefresh = false) => {
      if (!studentId) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const res = await api.get<StudentSummaryResponse>(
          `/api/teachers/dashboard/students/${encodeURIComponent(String(studentId))}/summary`,
          { auth: true }
        );
        setRawSummary(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [studentId, t.common.errorGeneric]
  );

  useEffect(() => {
    void loadSummary(false);
  }, [loadSummary]);

  const data = normalizeStudentSummary(rawSummary);
  const student = data.student;
  const brief = rawSummary?.pedagogyBrief || null;

  const openChatThread = async (mode: 'student' | 'guardian') => {
    if (!studentId || openingChat) return;
    setOpeningChat(mode);
    try {
      const payload =
        mode === 'guardian' && data.guardian?.userId
          ? {
              type: 'guardian_teacher',
              studentId: String(studentId),
              guardianUserId: data.guardian.userId,
            }
          : {
              type: 'direct',
              studentId: String(studentId),
            };
      const res = await api.post<{ conversationId?: string }>('/api/chat/conversations/open', payload, { auth: true });
      if (res?.conversationId) {
        router.push(`/chat/${encodeURIComponent(res.conversationId)}` as never);
      }
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setOpeningChat(null);
    }
  };

  const handleSendWeeklyDigest = async () => {
    if (!brief || sendingDigest) return;
    const digestText = buildWeeklyFamilyDigest({
      studentName: student?.name || '',
      teacherName: user?.name || '',
      brief,
      locale,
    });

    if (data.guardian?.userId && studentId) {
      setSendingDigest(true);
      try {
        const openRes = await api.post<{ conversationId?: string }>(
          '/api/chat/conversations/open',
          {
            type: 'guardian_teacher',
            studentId: String(studentId),
            guardianUserId: data.guardian.userId,
          },
          { auth: true }
        );
        if (openRes?.conversationId) {
          await api.post(
            `/api/chat/conversations/${encodeURIComponent(openRes.conversationId)}/messages`,
            {
              kind: 'text',
              text: digestText,
              clientId: `digest_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              lang: locale,
            },
            { auth: true }
          );
          Alert.alert(
            ar ? 'تم إرسال النشرة الأسبوعية!' : 'Weekly Digest Sent!',
            ar
              ? `وصل الملخص الأسبوعي مباشرة إلى محادثة ولي الأمر (${data.guardian.name}).`
              : `Weekly digest delivered to ${data.guardian.name}'s chat.`,
            [
              {
                text: ar ? 'مشاركة على واتساب أيضاً' : 'Also Share',
                onPress: () => void Share.share({ message: digestText }).catch(() => {}),
              },
              { text: ar ? 'حسناً' : 'OK', style: 'cancel' },
            ]
          );
          return;
        }
      } catch (err) {
        Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
        return;
      } finally {
        setSendingDigest(false);
      }
    }

    await Share.share({ message: digestText }).catch(() => {});
  };

  const subtitleParts = [
    student?.preferredTrack ? getTrialTrackLabel(student.preferredTrack, locale) : '',
    student?.currentLevel ? getTrialLevelLabel(student.currentLevel, locale) : '',
    student?.age ? (ar ? `${student.age} سنوات` : `Age ${student.age}`) : '',
  ].filter(Boolean);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={student?.name || t.students.viewSummary}
        subtitle={subtitleParts.join(' • ') || undefined}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void loadSummary(true)} tintColor={palette.emerald} />
        }
      >
        {loading ? (
          <SkeletonDashboard />
        ) : error ? (
          <StateView
            mode="error"
            title={t.common.errorTitle}
            description={error}
            actionLabel={t.common.retry}
            onAction={() => void loadSummary(false)}
          />
        ) : (
          <>
            {/* Family-First T08 Managed Child / Guardian Banner */}
            {(student?.isManagedChild || data.guardian) ? (
              <View
                style={[
                  styles.guardianBanner,
                  {
                    flexDirection: rowDir,
                    backgroundColor: palette.goldSoft,
                    borderColor: isDark ? palette.border : colors.sand,
                  },
                ]}
              >
                <Shield size={18} color={isDark ? palette.gold : colors.goldDark} />
                <View style={styles.flex}>
                  <Text style={[styles.guardianTitle, { textAlign: align, color: isDark ? palette.gold : colors.goldDark }]}>
                    {student?.isManagedChild
                      ? (ar ? 'ملف طفل مُدار عبر ولي الأمر' : 'Managed Child Profile')
                      : (ar ? 'مرتبط بحساب ولي أمر' : 'Linked Guardian Account')}
                  </Text>
                  {data.guardian?.name ? (
                    <Text style={[styles.guardianSub, { textAlign: align, color: palette.textSecondary }]}>
                      {ar ? `ولي الأمر: ${data.guardian.name}` : `Guardian: ${data.guardian.name}`}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : null}

            {/* Real Backend KPI Grid */}
            <View style={styles.statsGrid}>
              <StatTile
                label={t.students.sessionsCompleted}
                value={data.completedSessions}
                accent="emerald"
                isRTL={isRTL}
                icon={<CheckCircle2 size={18} color={palette.emerald} />}
              />
              <StatTile
                label={t.sessions.scoreMemorization}
                value={data.avgMemorization !== null ? `${data.avgMemorization.toFixed(1)}/5` : '—'}
                accent="gold"
                isRTL={isRTL}
                icon={<Star size={18} color={isDark ? palette.gold : colors.goldDark} />}
              />
              <StatTile
                label={t.sessions.scoreTajweed}
                value={data.avgTajweed !== null ? `${data.avgTajweed.toFixed(1)}/5` : '—'}
                accent="teal"
                isRTL={isRTL}
                icon={<Sparkles size={18} color={colors.teal} />}
              />
              <StatTile
                label={ar ? 'واجبات للتصحيح / معلقة' : 'Homework (Sub/Pend)'}
                value={`${data.submittedHomework} / ${data.pendingHomework}`}
                accent="gold"
                isRTL={isRTL}
                icon={<ClipboardList size={18} color={isDark ? palette.gold : colors.goldDark} />}
              />
            </View>

            {/* Wave 5: Spaced-Repetition Hifz Staleness Alert + Suggested 3-Part Wird */}
            {brief ? (
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.iconHeadRow, { flexDirection: rowDir }]}>
                  <Sparkles size={17} color={palette.gold} />
                  <Text style={[styles.sectionTitle, { color: palette.text }]}>
                    {ar ? 'خطة الورد الثلاثي ومنبّه الحفظ' : '3-Part Wird & Revision Memory'}
                  </Text>
                </View>

                <View style={[styles.wirdCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
                  <Text style={[styles.itemSub, { textAlign: align, color: palette.text }]}>
                    🟢 {ar ? 'جديد: ' : 'New: '}{ar ? brief.suggestedWird.newHifz.ar : brief.suggestedWird.newHifz.en}
                  </Text>
                  <Text style={[styles.itemSub, { textAlign: align, color: palette.textSecondary }]}>
                    🔵 {ar ? 'ربط قريب: ' : 'Near: '}{ar ? brief.suggestedWird.nearReview.ar : brief.suggestedWird.nearReview.en}
                  </Text>
                  <Text style={[styles.itemSub, { textAlign: align, color: palette.textSecondary }]}>
                    🟠 {ar ? 'مراجعة بعيدة: ' : 'Far: '}{ar ? brief.suggestedWird.farReview.ar : brief.suggestedWird.farReview.en}
                  </Text>
                </View>

                {brief.staleSurahs.length > 0 ? (
                  <View
                    style={[
                      styles.staleAlert,
                      {
                        backgroundColor: isDark ? '#332410' : colors.warningSoft,
                        borderColor: isDark ? '#704D1C' : '#F5D08A',
                      },
                    ]}
                  >
                    <View style={[styles.iconHeadRow, { flexDirection: rowDir }]}>
                      <Clock size={14} color={colors.warning} />
                      <Text style={[styles.staleTitle, { color: isDark ? colors.goldBright : colors.warning }]}>
                        {ar ? 'سور تحتاج تثبيتاً (تفلّت الحفظ):' : 'Surahs due for revision:'}
                      </Text>
                    </View>
                    {brief.staleSurahs.slice(0, 3).map((st) => (
                      <Text key={st.surahName} style={[styles.itemSub, { textAlign: align, color: palette.text }]}>
                        • {st.surahName} —{' '}
                        {ar ? `لم تُراجع منذ ${st.daysSince} يوماً` : `${st.daysSince} days since last review`}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {/* Tajweed Weak-Spot Radar */}
                {brief.tajweedRadar.totalNotes > 0 ? (
                  <View style={styles.radarWrap}>
                    <View style={[styles.iconHeadRow, { flexDirection: rowDir }]}>
                      <Activity size={15} color={palette.emerald} />
                      <Text style={[styles.radarHead, { color: palette.text }]}>
                        {ar
                          ? `رادار نقاط الضعف (${brief.tajweedRadar.openNotesCount} مفتوحة من ${brief.tajweedRadar.totalNotes})`
                          : `Weak-Spot Radar (${brief.tajweedRadar.openNotesCount} open / ${brief.tajweedRadar.totalNotes})`}
                      </Text>
                    </View>
                    {brief.tajweedRadar.dominantWeakSpot ? (
                      <Text style={[styles.itemSub, { textAlign: align, color: palette.emerald }]}>
                        {ar
                          ? `أكثر مجال يحتاج تركيزاً: ${brief.tajweedRadar.dominantWeakSpot.ar} (${brief.tajweedRadar.dominantWeakSpot.pct}%)`
                          : `Top focus area: ${brief.tajweedRadar.dominantWeakSpot.en} (${brief.tajweedRadar.dominantWeakSpot.pct}%)`}
                      </Text>
                    ) : null}
                    {(
                      [
                        { key: 'tajweed', ar: 'تجويد ومخارج', en: 'Tajweed', color: colors.emerald, val: brief.tajweedRadar.breakdown.tajweed },
                        { key: 'memorization', ar: 'تثبيت الحفظ', en: 'Hifz', color: colors.danger, val: brief.tajweedRadar.breakdown.memorization },
                        { key: 'tashkeel', ar: 'تشكيل وحركات', en: 'Tashkeel', color: colors.warning, val: brief.tajweedRadar.breakdown.tashkeel },
                      ] as const
                    ).map((bar) => (
                      <View key={bar.key} style={[styles.barRow, { flexDirection: rowDir }]}>
                        <Text style={[styles.barLabel, { textAlign: align, color: palette.textSecondary }]}>
                          {ar ? bar.ar : bar.en}
                        </Text>
                        <View style={[styles.barTrack, { backgroundColor: palette.surfaceAlt }]}>
                          <View style={[styles.barFill, { width: `${bar.val.pct}%`, backgroundColor: bar.color }]} />
                        </View>
                        <Text style={[styles.barPct, { color: palette.text }]}>{bar.val.pct}%</Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                <PrimaryButton
                  label={
                    data.guardian?.userId
                      ? ar
                        ? '📨 إرسال النشرة الأسبوعية لولي الأمر'
                        : '📨 Send Weekly Family Digest'
                      : ar
                        ? '📨 مشاركة النشرة الأسبوعية عبر واتساب'
                        : '📨 Share Weekly Digest'
                  }
                  variant="secondary"
                  loading={sendingDigest}
                  onPress={() => void handleSendWeeklyDigest()}
                  icon={<Send size={15} color={isDark ? palette.emerald : colors.emeraldDark} />}
                />
              </View>
            ) : null}

            {/* Recited Surahs & Active Circles */}
            {(data.recitedSurahs.length > 0 || data.circles.length > 0 || data.lastRecitation?.surahRecited) ? (
              <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                  {ar ? 'ملخص المسار القرآني' : 'Quran Learning Summary'}
                </Text>
                {data.lastRecitation?.surahRecited ? (
                  <Text style={[styles.itemTitle, { textAlign: align, color: palette.emerald }]}>
                    📖 {ar ? 'آخر تسميع:' : 'Latest:'} {data.lastRecitation.surahRecited}
                    {data.lastRecitation.fromAyah
                      ? ` (${data.lastRecitation.fromAyah} - ${data.lastRecitation.toAyah || ''})`
                      : ''}
                  </Text>
                ) : null}
                {data.lastRecitation?.nextHomework ? (
                  <Text style={[styles.itemSub, { textAlign: align, color: palette.textSecondary }]}>
                    📝 {ar ? 'الورد القادم:' : 'Next target:'} {data.lastRecitation.nextHomework}
                  </Text>
                ) : null}
                {data.recitedSurahs.length > 0 ? (
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {data.recitedSurahs.slice(0, 10).map((surah) => (
                      <View
                        key={surah}
                        style={[styles.chip, { backgroundColor: palette.emeraldSoft, borderColor: palette.border }]}
                      >
                        <Text style={[styles.chipText, { color: isDark ? palette.text : colors.emeraldDark }]}>{surah}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {data.circles.length > 0 ? (
                  <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                    {data.circles.map((c) => (
                      <View
                        key={c._id}
                        style={[styles.chip, { flexDirection: rowDir, backgroundColor: palette.goldSoft, borderColor: palette.border }]}
                      >
                        <Users size={12} color={isDark ? palette.gold : colors.goldDark} />
                        <Text style={[styles.chipText, { color: isDark ? palette.gold : colors.goldDark }]}>{c.name}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Direct Teacher Actions */}
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <View style={[styles.btnRow, { flexDirection: rowDir }]}>
                <PrimaryButton
                  label={ar ? 'مراسلة الطالب' : 'Message Student'}
                  variant="secondary"
                  loading={openingChat === 'student'}
                  onPress={() => void openChatThread('student')}
                  icon={<MessageCircle size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
                  style={styles.flex}
                />
                {data.guardian?.userId ? (
                  <PrimaryButton
                    label={ar ? 'مراسلة ولي الأمر' : 'Message Parent'}
                    variant="gold"
                    loading={openingChat === 'guardian'}
                    onPress={() => void openChatThread('guardian')}
                    icon={<Shield size={16} color={colors.emeraldDeep} />}
                    style={styles.flex}
                  />
                ) : null}
              </View>

              <PrimaryButton
                label={ar ? '📖 مصحف التصحيح وخريطة الختمة (30 جزءاً)' : '📖 Mushaf Board & 30-Juz Map'}
                onPress={() =>
                  router.push({
                    pathname: '/mushaf-board',
                    params: { studentId: String(studentId || ''), studentName: student?.name || '' },
                  })
                }
                icon={<BookOpen size={17} color={colors.textInverse} />}
              />
              <PrimaryButton
                label={ar ? '🏅 إرسال بطاقة إنجاز وتكريم لولي الأمر' : '🏅 Send Award Card to Parent'}
                variant="gold"
                onPress={() =>
                  router.push({
                    pathname: '/achievement-card',
                    params: {
                      studentId: String(studentId || ''),
                      studentName: student?.name || '',
                      surah: data.currentSurah || (ar ? 'القرآن الكريم' : 'Holy Quran'),
                    },
                  })
                }
                icon={<Award size={17} color={colors.emeraldDeep} />}
              />
            </View>

            {/* Recent Sessions & Evaluations */}
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                {ar ? 'آخر الحصص والتقييمات' : 'Recent Sessions'}
              </Text>
              {data.sessions.length === 0 ? (
                <Text style={[styles.emptyLine, { textAlign: align, color: palette.textSecondary }]}>
                  {t.sessions.emptyCompleted}
                </Text>
              ) : (
                data.sessions.slice(0, 10).map((sess) => {
                  const ev = getSessionEvaluation(sess);
                  const rep = sess.progressReport;
                  const surahText = rep?.surahRecited || ev?.surahRecited || '';
                  const fromA = rep?.fromAyah ?? ev?.fromAyah;
                  const toA = rep?.toAyah ?? ev?.toAyah;
                  const notesText = rep?.notes || ev?.overallNotes || '';
                  return (
                    <View key={sess._id} style={[styles.rowItem, { borderTopColor: palette.border }]}>
                      <Text style={[styles.itemTitle, { textAlign: align, color: palette.emerald }]}>
                        {formatDateTime(sess.scheduledAt, locale)}
                        {sess.circle?.name ? ` • ${sess.circle.name}` : ''}
                      </Text>
                      {surahText ? (
                        <Text style={[styles.itemSub, { textAlign: align, color: palette.text }]}>
                          📖 {surahText}
                          {fromA ? ` (${fromA} - ${toA || ''})` : ''}
                        </Text>
                      ) : null}
                      {notesText ? (
                        <Text style={[styles.itemSub, { textAlign: align, color: palette.textSecondary }]}>
                          {notesText}
                        </Text>
                      ) : null}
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
  flex: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  guardianBanner: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  guardianTitle: { fontSize: 13, fontFamily: fonts.extraBold },
  guardianSub: { fontSize: 12, fontFamily: fonts.medium, marginTop: 2 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  iconHeadRow: { alignItems: 'center', gap: 6 },
  wirdCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: 5,
  },
  staleAlert: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: 4,
  },
  staleTitle: { fontSize: 12, fontFamily: fonts.extraBold },
  radarWrap: { gap: 6 },
  radarHead: { fontSize: 13, fontFamily: fonts.extraBold },
  barRow: { alignItems: 'center', gap: spacing.sm },
  barLabel: { width: 88, fontSize: 11, fontFamily: fonts.bold },
  barTrack: { flex: 1, height: 10, borderRadius: radius.pill, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: radius.pill },
  barPct: { width: 34, fontSize: 11, fontFamily: fonts.extraBold, textAlign: 'center' },
  btnRow: { gap: spacing.sm },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 11, fontFamily: fonts.bold },
  sectionTitle: { fontSize: 16, fontFamily: fonts.extraBold },
  emptyLine: { fontSize: 13, fontFamily: fonts.regular },
  rowItem: {
    borderTopWidth: 1,
    paddingTop: spacing.sm,
    gap: 3,
  },
  itemTitle: { fontSize: 13, fontFamily: fonts.bold },
  itemSub: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
});
