import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CheckCircle2, Copy, Share2, Sparkles, X } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../context/ThemeContext';
import { api } from '../lib/api';
import {
  normalizeTrialLevel,
  normalizeTrialTrack,
  TRIAL_LEVEL_OPTIONS,
  TRIAL_TRACK_OPTIONS,
  TrialLevelValue,
  TrialTrackValue,
} from '../lib/contracts';
import { TeacherSession } from '../types/teacher';
import { PrimaryButton } from './PrimaryButton';
import { colors, fonts, radius, spacing } from '../theme/tokens';

interface TrialAssessmentRecord {
  _id: string;
  studentName?: string;
  status?: string;
  preferredTrack?: string;
  currentLevel?: string;
  assessment?: {
    level?: string;
    recommendedTrack?: string;
    recommendedPlanKey?: string;
    recommendedSessionsPerMonth?: number;
    strengths?: string;
    nextMilestone?: string;
    notes?: string;
    evaluatedAt?: string;
  };
}

interface TrialClosingOffer {
  currency?: string;
  region?: string;
  localCurrencyHint?: {
    code?: string;
    ratePerUsd?: number;
    symbolAr?: string;
    symbolEn?: string;
  } | null;
  recommendedPlan?: {
    planKey?: string;
    name?: { ar?: string; en?: string };
    sessionCount?: number;
    currency?: string;
    totalAmountMinor?: number;
  };
}

interface TrialAssessmentModalProps {
  session: TeacherSession | null;
  onClose: () => void;
  onSaved?: () => Promise<void> | void;
}

const PLAN_OPTIONS = [
  { value: 'private', ar: 'فردية 30د (1-on-1)', en: 'Private 30m' },
  { value: 'private_intensive', ar: 'فردية 60د / إجازة', en: 'Intensive / Ijazah' },
  { value: 'mini', ar: 'حلقة إخوة (2–3)', en: 'Siblings Circle' },
  { value: 'focused', ar: 'جماعية مركّزة (3–5)', en: 'Focused Group' },
] as const;

const SESSION_PACK_OPTIONS = [4, 8, 12, 24] as const;

export function TrialAssessmentModal({ session, onClose, onSaved }: TrialAssessmentModalProps) {
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [trial, setTrial] = useState<TrialAssessmentRecord | null>(null);
  const [level, setLevel] = useState<TrialLevelValue>('beginner');
  const [recommendedTrack, setRecommendedTrack] = useState<TrialTrackValue>('memorization');
  const [recommendedPlanKey, setRecommendedPlanKey] = useState<string>('private');
  const [recommendedSessionsPerMonth, setRecommendedSessionsPerMonth] = useState<number>(8);
  const [strengths, setStrengths] = useState('');
  const [nextMilestone, setNextMilestone] = useState('');
  const [notes, setNotes] = useState('');
  const [reportUrl, setReportUrl] = useState('');
  const [whatsappSummary, setWhatsappSummary] = useState('');
  const [closingOffer, setClosingOffer] = useState<TrialClosingOffer | null>(null);

  useEffect(() => {
    if (!session?._id) return;
    let active = true;
    setLoading(true);
    setLoadError('');
    setTrial(null);
    setReportUrl('');
    setWhatsappSummary('');
    setClosingOffer(null);

    void (async () => {
      try {
        const res = await api.get<{
          trial?: TrialAssessmentRecord;
          trialRequest?: TrialAssessmentRecord;
          reportUrl?: string;
          whatsappSummary?: string;
          closingOffer?: TrialClosingOffer | null;
        }>(`/api/trials/by-session/${encodeURIComponent(session._id)}`, { auth: true });
        if (!active) return;
        const tr = res.trial || res.trialRequest || null;
        if (!tr?._id) {
          setLoadError(
            locale === 'ar'
              ? 'لا يوجد طلب تجريبي مرتبط بهذه الحصة.'
              : 'No trial request is linked to this session.'
          );
          return;
        }
        setTrial(tr);
        setLevel(normalizeTrialLevel(tr.assessment?.level || tr.currentLevel));
        setRecommendedTrack(normalizeTrialTrack(tr.assessment?.recommendedTrack || tr.preferredTrack));
        setRecommendedPlanKey(tr.assessment?.recommendedPlanKey || 'private');
        const pack = Number(tr.assessment?.recommendedSessionsPerMonth || 8);
        setRecommendedSessionsPerMonth([4, 8, 12, 24].includes(pack) ? pack : 8);
        setStrengths(tr.assessment?.strengths || '');
        setNextMilestone(tr.assessment?.nextMilestone || '');
        setNotes(tr.assessment?.notes || '');
        if (res.reportUrl) setReportUrl(res.reportUrl);
        if (res.whatsappSummary) setWhatsappSummary(res.whatsappSummary);
        if (res.closingOffer) setClosingOffer(res.closingOffer);
      } catch (err) {
        if (!active) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : (locale === 'ar' ? 'تعذّر تحميل بيانات التقييم التجريبي.' : 'Failed to load trial assessment.')
        );
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [session?._id, locale]);

  const handleShare = async (summaryText = whatsappSummary, url = reportUrl) => {
    const message = summaryText
      || (url
        ? (locale === 'ar'
            ? `تقرير تقييم الحصة التجريبية وخطة الاشتراك المباشر:\n${url}`
            : `Trial Assessment Report & Direct Subscribe Link:\n${url}`)
        : '');
    if (!message) return;
    try {
      await Share.share({ message, ...(url ? { url } : {}) });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleCopyLink = async () => {
    if (!reportUrl) return;
    await Clipboard.setStringAsync(reportUrl);
    Alert.alert(
      locale === 'ar' ? 'تم النسخ' : 'Copied',
      locale === 'ar'
        ? 'تم نسخ رابط التقرير والاشتراك الفوري.'
        : 'Direct report & checkout link copied.'
    );
  };

  const handleSave = async () => {
    if (!trial?._id || saving) return;
    setSaving(true);
    try {
      const res = await api.put<{
        trial?: TrialAssessmentRecord;
        reportUrl?: string;
        whatsappSummary?: string;
        closingOffer?: TrialClosingOffer | null;
      }>(
        `/api/trials/${encodeURIComponent(trial._id)}/assess`,
        {
          level,
          recommendedTrack,
          recommendedPlanKey,
          recommendedSessionsPerMonth,
          strengths: strengths.trim(),
          nextMilestone: nextMilestone.trim(),
          notes: notes.trim(),
        },
        { auth: true }
      );
      if (res.trial) setTrial(res.trial);
      const nextUrl = res.reportUrl || reportUrl;
      const nextSummary = res.whatsappSummary || whatsappSummary;
      if (nextUrl) setReportUrl(nextUrl);
      if (nextSummary) setWhatsappSummary(nextSummary);
      if (res.closingOffer) setClosingOffer(res.closingOffer);

      if (onSaved) await onSaved();

      Alert.alert(
        locale === 'ar' ? 'تم اعتماد تقرير التجريبية 🌟' : 'Trial Report Saved 🌟',
        locale === 'ar'
          ? 'تم حفظ التقييم وإرسال إشعار تلقائي لولي الأمر برابط التقرير والاشتراك المباشر. هل تود مشاركته على واتساب الآن أيضاً؟'
          : 'Assessment saved and delivered to the parent with their direct checkout link. Share on WhatsApp too?',
        [
          {
            text: locale === 'ar' ? 'مشاركة على واتساب' : 'Share on WhatsApp',
            onPress: () => void handleShare(nextSummary, nextUrl),
          },
          { text: locale === 'ar' ? 'تم' : 'Done', style: 'cancel' },
        ]
      );
    } catch (err) {
      Alert.alert(
        t.common.errorTitle,
        err instanceof Error
          ? err.message
          : (locale === 'ar' ? 'تعذّر حفظ تقرير التقييم.' : 'Failed to save assessment.')
      );
    } finally {
      setSaving(false);
    }
  };

  const hasSavedAssessment = Boolean(trial?.assessment?.evaluatedAt);

  return (
    <Modal visible={Boolean(session)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={[styles.card, { backgroundColor: palette.surface }]}>
          <View style={[styles.header, { flexDirection: rowDir }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'تقرير تقييم الحصة التجريبية' : 'Post-Trial Assessment Report'}
              </Text>
              <Text style={[styles.subtitle, { textAlign: align, color: palette.textSecondary }]} numberOfLines={1}>
                {trial?.studentName || session?.student?.name || ''}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityLabel={t.common.close}>
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          {loading ? (
            <View style={styles.centerState}>
              <ActivityIndicator size="large" color={palette.emerald} />
              <Text style={[styles.hint, { color: palette.textSecondary }]}>
                {locale === 'ar' ? 'جارٍ تحميل بيانات التقييم...' : 'Loading trial assessment...'}
              </Text>
            </View>
          ) : loadError ? (
            <View style={styles.centerState}>
              <Text style={[styles.hint, { color: colors.danger, textAlign: 'center' }]}>{loadError}</Text>
              <PrimaryButton label={t.common.close} variant="ghost" onPress={onClose} />
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
              {hasSavedAssessment && (whatsappSummary || reportUrl) ? (
                <View style={[styles.readyBanner, { backgroundColor: palette.emeraldSoft, borderColor: palette.border }]}>
                  <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={16} color={palette.emerald} />
                    <Text style={[styles.readyTitle, { textAlign: align, color: palette.emerald }]}>
                      {locale === 'ar'
                        ? 'التقرير معتمد وجاهز للاشتراك المباشر'
                        : 'Report published & ready for direct checkout'}
                    </Text>
                  </View>
                  {closingOffer?.recommendedPlan ? (() => {
                    const rec = closingOffer.recommendedPlan;
                    const totalMajor = Number(rec.totalAmountMinor || 0) / 100;
                    const fmtNum = Number.isInteger(totalMajor) ? String(totalMajor) : totalMajor.toFixed(2);
                    const cur = String(rec.currency || closingOffer.currency || 'EGP').toUpperCase();
                    const hint = closingOffer.localCurrencyHint;
                    const approxText = cur === 'USD' && hint && Number(hint.ratePerUsd) > 0
                      ? (locale === 'ar'
                          ? ` (≈ ${Math.round(totalMajor * Number(hint.ratePerUsd))} ${hint.symbolAr || hint.code})`
                          : ` (~${Math.round(totalMajor * Number(hint.ratePerUsd))} ${hint.symbolEn || hint.code})`)
                      : '';
                    const priceStr = cur === 'EGP'
                      ? `${fmtNum} ج.م`
                      : (cur === 'USD' ? `$${fmtNum} USD${approxText}` : `${fmtNum} ${cur}`);
                    return (
                      <Text style={[styles.offerLine, { textAlign: align, color: palette.text }]}>
                        {locale === 'ar'
                          ? `الباقة المقترحة: ${rec.name?.ar || rec.planKey} (${rec.sessionCount} حصص) — ${priceStr}`
                          : `Recommended: ${rec.name?.en || rec.planKey} (${rec.sessionCount} sessions) — ${priceStr}`}
                      </Text>
                    );
                  })() : null}
                  <PrimaryButton
                    label={locale === 'ar' ? 'مشاركة التقرير ورابط الاشتراك الآن' : 'Share Report & Subscribe Link'}
                    variant="gold"
                    onPress={() => void handleShare()}
                    icon={<Share2 size={15} color={colors.emeraldDeep} />}
                  />
                  {reportUrl ? (
                    <PrimaryButton
                      label={locale === 'ar' ? 'نسخ رابط التقرير والاشتراك' : 'Copy Direct Checkout Link'}
                      variant="secondary"
                      onPress={() => void handleCopyLink()}
                      icon={<Copy size={15} color={palette.emerald} />}
                    />
                  ) : null}
                </View>
              ) : null}

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'المستوى المحدّد للطالب' : 'Assessed Level'}
              </Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {TRIAL_LEVEL_OPTIONS.map((opt) => {
                  const active = level === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => setLevel(opt.value)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                          borderColor: active ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                        {locale === 'ar' ? opt.ar : opt.en}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'المسار القرآني الأنسب' : 'Recommended Track'}
              </Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {TRIAL_TRACK_OPTIONS.map((opt) => {
                  const active = recommendedTrack === opt.value;
                  return (
                    <Pressable
                      key={opt.value}
                      onPress={() => setRecommendedTrack(opt.value)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                          borderColor: active ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                        {locale === 'ar' ? opt.ar : opt.en}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'الباقة المقترحة للاشتراك' : 'Recommended Plan'}
              </Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {PLAN_OPTIONS.map((pl) => {
                  const active = recommendedPlanKey === pl.value;
                  return (
                    <Pressable
                      key={pl.value}
                      onPress={() => {
                        setRecommendedPlanKey(pl.value);
                        if (!pl.value.startsWith('private') && recommendedSessionsPerMonth === 4) {
                          setRecommendedSessionsPerMonth(8);
                        }
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? colors.goldDark : palette.surfaceAlt,
                          borderColor: active ? colors.goldDark : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                        {locale === 'ar' ? pl.ar : pl.en}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'عدد الحصص الشهري المقترح' : 'Recommended Monthly Sessions'}
              </Text>
              <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                {(recommendedPlanKey.startsWith('private') ? SESSION_PACK_OPTIONS : ([8, 12, 24] as const)).map((count) => {
                  const active = recommendedSessionsPerMonth === count;
                  return (
                    <Pressable
                      key={count}
                      onPress={() => setRecommendedSessionsPerMonth(count)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? colors.goldDark : palette.surfaceAlt,
                          borderColor: active ? colors.goldDark : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: active ? colors.white : palette.textSecondary }]}>
                        {locale === 'ar' ? `${count} حصص` : `${count} sessions`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'نقاط القوة والتميّز (تظهر في التقرير)' : 'Observed Strengths'}
              </Text>
              <TextInput
                style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={strengths}
                onChangeText={setStrengths}
                maxLength={400}
                placeholder={locale === 'ar' ? 'مثال: صوت هادئ، سرعة حفظ ممتازة، التزام بالإنصات' : 'e.g. Calm tone, quick memorization, strong focus'}
                placeholderTextColor={palette.textTertiary}
              />

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'هدف الشهر الأول للطالب' : 'First 30-Day Goal'}
              </Text>
              <TextInput
                style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={nextMilestone}
                onChangeText={setNextMilestone}
                maxLength={300}
                placeholder={locale === 'ar' ? 'مثال: إتمام جزء عمّ مع تصحيح المخارج' : 'e.g. Complete Juz Amma with Tajweed accuracy'}
                placeholderTextColor={palette.textTertiary}
              />

              <Text style={[styles.fieldLabel, { textAlign: align, color: palette.text }]}>
                {locale === 'ar' ? 'ملاحظة المعلّم لولي الأمر والطالب' : 'Tutor Evaluation Notes'}
              </Text>
              <TextInput
                style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={notes}
                onChangeText={setNotes}
                maxLength={2000}
                multiline
                placeholder={locale === 'ar' ? 'اكتب كلمة مشجعة وخلاصة الأداء في التلاوة...' : 'Encouraging feedback and recitation summary...'}
                placeholderTextColor={palette.textTertiary}
              />

              <PrimaryButton
                label={
                  hasSavedAssessment
                    ? (locale === 'ar' ? 'تحديث تقرير التقييم' : 'Update Assessment Report')
                    : (locale === 'ar' ? 'اعتماد وإرسال التقرير ورابط الاشتراك' : 'Publish & Send Assessment Report')
                }
                loading={saving}
                onPress={() => void handleSave()}
                icon={<Sparkles size={16} color={colors.textInverse} />}
              />
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 39, 29, 0.58)',
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    maxHeight: '92%',
    gap: spacing.md,
  },
  header: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { fontSize: 17, fontFamily: fonts.extraBold },
  subtitle: { fontSize: 12, fontFamily: fonts.medium },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  centerState: { paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.md },
  hint: { fontSize: 13, fontFamily: fonts.medium },
  scrollBody: { gap: spacing.md, paddingBottom: spacing.xl },
  readyBanner: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  readyTitle: { flex: 1, fontSize: 13, fontFamily: fonts.extraBold },
  offerLine: { fontSize: 12, fontFamily: fonts.bold, lineHeight: 19 },
  fieldLabel: { fontSize: 13, fontFamily: fonts.bold },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
  input: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  textArea: {
    minHeight: 84,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
});
