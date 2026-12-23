import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AlertTriangle,
  BookOpen,
  BookOpenCheck,
  Clock,
  Sparkles,
  Video,
  X,
} from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/I18nProvider';
import { api } from '../lib/api';
import { getSessionJoinGate } from '../lib/contracts';
import { PreClassBriefResponse, TeacherSession } from '../types/teacher';
import { PrimaryButton } from './PrimaryButton';
import { StateView } from './StateView';
import { colors, fonts, radius, spacing } from '../theme/tokens';

interface PreClassBriefModalProps {
  session: TeacherSession | null;
  onClose: () => void;
  onEnterRoom?: (session: TeacherSession) => void;
}

export function PreClassBriefModal({ session, onClose, onEnterRoom }: PreClassBriefModalProps) {
  const { palette, isDark } = useTheme();
  const { locale, isRTL, t } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<PreClassBriefResponse | null>(null);

  useEffect(() => {
    if (!session?._id) {
      setData(null);
      setError('');
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    void api
      .get<PreClassBriefResponse>(
        `/api/teachers/dashboard/sessions/${encodeURIComponent(session._id)}/pre-class-brief`,
        { auth: true }
      )
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : t.common.errorGeneric);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?._id, t.common.errorGeneric]);

  const joinGate = session
    ? getSessionJoinGate(session, locale, {
        openLabel: ar ? 'دخول القاعة الآن' : 'Enter Classroom Now',
      })
    : null;

  return (
    <Modal visible={Boolean(session)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.head, { flexDirection: rowDir }]}>
            <View style={[styles.titleRow, { flexDirection: rowDir }]}>
              <BookOpenCheck size={19} color={palette.emerald} />
              <Text style={[styles.title, { color: palette.text }]}>
                {ar ? 'بطاقة التحضير الفوري للحصة' : 'Pre-Class Pedagogy Brief'}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel={t.common.close}
            >
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={palette.emerald} />
              <Text style={[styles.loadingText, { color: palette.textSecondary }]}>
                {ar ? 'جاري تجميع الورد وأخطاء المصحف...' : 'Preparing recitation brief...'}
              </Text>
            </View>
          ) : error ? (
            <StateView mode="error" title={t.common.errorTitle} description={error} />
          ) : (
            <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
              {(data?.learners || []).length === 0 ? (
                <StateView
                  mode="empty"
                  title={ar ? 'لا توجد بيانات سابقة بعد' : 'No prior recitation history yet'}
                  description={
                    ar
                      ? 'هذه أول حصة — ابدأ بتقييم مستوى التلاوة وتحديد نقطة الانطلاق.'
                      : 'First session — assess recitation level and set starting point.'
                  }
                />
              ) : (
                (data?.learners || []).map((entry) => {
                  const { student, brief } = entry;
                  const radar = brief.tajweedRadar;

                  return (
                    <View
                      key={student._id}
                      style={[styles.learnerCard, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                    >
                      <View style={[styles.head, { flexDirection: rowDir }]}>
                        <Text style={[styles.learnerName, { color: palette.text }]}>
                          {student.name}
                          {student.isManagedChild ? (ar ? ' (طفل)' : ' (Child)') : ''}
                        </Text>
                        {brief.churnRisk.level !== 'low' ? (
                          <View style={[styles.riskBadge, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}>
                            <AlertTriangle size={11} color={colors.danger} />
                            <Text style={styles.riskText}>
                              {ar ? 'يحتاج متابعة' : 'Needs Follow-up'}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      {/* Last Recitation */}
                      {brief.lastRecitation?.surahRecited ? (
                        <View style={[styles.infoRow, { flexDirection: rowDir }]}>
                          <BookOpen size={14} color={palette.emerald} />
                          <Text style={[styles.infoText, { textAlign: align, color: palette.text }]}>
                            {ar ? 'آخر تسميع: ' : 'Last recited: '}
                            <Text style={{ fontFamily: fonts.extraBold }}>
                              {brief.lastRecitation.surahRecited}
                              {brief.lastRecitation.fromAyah && brief.lastRecitation.toAyah
                                ? ` (${brief.lastRecitation.fromAyah}–${brief.lastRecitation.toAyah})`
                                : ''}
                            </Text>
                          </Text>
                        </View>
                      ) : null}

                      {/* Suggested 3-Part Wird */}
                      <View style={[styles.wirdBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                        <View style={[styles.infoRow, { flexDirection: rowDir }]}>
                          <Sparkles size={13} color={palette.gold} />
                          <Text style={[styles.subHead, { color: palette.gold }]}>
                            {ar ? 'الورد المقترح لحصة اليوم' : "Suggested Today's 3-Part Wird"}
                          </Text>
                        </View>
                        <Text style={[styles.wirdLine, { textAlign: align, color: palette.text }]}>
                          • {ar ? 'جديد: ' : 'New: '}{ar ? brief.suggestedWird.newHifz.ar : brief.suggestedWird.newHifz.en}
                        </Text>
                        <Text style={[styles.wirdLine, { textAlign: align, color: palette.textSecondary }]}>
                          • {ar ? 'ربط قريب: ' : 'Near: '}{ar ? brief.suggestedWird.nearReview.ar : brief.suggestedWird.nearReview.en}
                        </Text>
                        <Text style={[styles.wirdLine, { textAlign: align, color: palette.textSecondary }]}>
                          • {ar ? 'مراجعة بعيدة: ' : 'Far: '}{ar ? brief.suggestedWird.farReview.ar : brief.suggestedWird.farReview.en}
                        </Text>
                      </View>

                      {/* Spaced-Repetition Hifz Staleness Alert */}
                      {brief.staleSurahs.length > 0 ? (
                        <View
                          style={[
                            styles.staleBox,
                            {
                              backgroundColor: isDark ? '#332410' : colors.warningSoft,
                              borderColor: isDark ? '#704D1C' : '#F5D08A',
                            },
                          ]}
                        >
                          <View style={[styles.infoRow, { flexDirection: rowDir }]}>
                            <Clock size={13} color={colors.warning} />
                            <Text style={[styles.staleTitle, { color: isDark ? colors.goldBright : colors.warning }]}>
                              {ar ? 'منبّه تفلّت الحفظ (تحتاج مراجعة):' : 'Spaced-Repetition Alert:'}
                            </Text>
                          </View>
                          {brief.staleSurahs.slice(0, 2).map((st) => (
                            <Text
                              key={st.surahName}
                              style={[styles.staleLine, { textAlign: align, color: palette.text }]}
                            >
                              • {st.surahName} —{' '}
                              {ar ? `منذ ${st.daysSince} يوماً` : `${st.daysSince} days ago`}
                            </Text>
                          ))}
                        </View>
                      ) : null}

                      {/* Tajweed Weak-Spot Radar + Open Mushaf Notes */}
                      {radar.totalNotes > 0 ? (
                        <View style={[styles.wirdBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                          <Text style={[styles.subHead, { textAlign: align, color: palette.emerald }]}>
                            {ar
                              ? `رادار المصحف (${radar.openNotesCount} تنبيه مفتوح)`
                              : `Mushaf Radar (${radar.openNotesCount} open notes)`}
                          </Text>
                          {radar.dominantWeakSpot ? (
                            <Text style={[styles.radarHint, { textAlign: align, color: palette.textSecondary }]}>
                              {ar
                                ? `التركيز الأكبر: ${radar.dominantWeakSpot.ar} (${radar.dominantWeakSpot.pct}%)`
                                : `Top focus: ${radar.dominantWeakSpot.en} (${radar.dominantWeakSpot.pct}%)`}
                            </Text>
                          ) : null}
                          {radar.topOpenNotes.slice(0, 3).map((note) => (
                            <Text
                              key={note._id}
                              style={[styles.noteLine, { textAlign: align, color: palette.text }]}
                              numberOfLines={2}
                            >
                              {note.type === 'tajweed' ? '🟢' : note.type === 'memorization' ? '🔴' : '🟡'}{' '}
                              {note.surahName} ({note.ayahNumber}){note.wordText ? ` «${note.wordText}»` : ''}
                              {note.note ? `: ${note.note}` : ''}
                            </Text>
                          ))}
                        </View>
                      ) : null}

                      {/* Homework Snapshot */}
                      <Text style={[styles.hwFoot, { textAlign: align, color: palette.textTertiary }]}>
                        {ar
                          ? `الواجبات: ${brief.homeworkSnapshot.submittedCount} مسلّم للمراجعة • ${brief.homeworkSnapshot.pendingCount} قيد الانتظار`
                          : `Homework: ${brief.homeworkSnapshot.submittedCount} submitted • ${brief.homeworkSnapshot.pendingCount} pending`}
                      </Text>
                    </View>
                  );
                })
              )}
            </ScrollView>
          )}

          {session && onEnterRoom && joinGate ? (
            <>
              <PrimaryButton
                label={joinGate.label}
                disabled={!joinGate.canJoin}
                onPress={() => {
                  onClose();
                  onEnterRoom(session);
                }}
                icon={<Video size={16} color={colors.textInverse} />}
              />
              {!joinGate.canJoin ? (
                <Text style={[styles.joinHint, { textAlign: align, color: palette.textSecondary }]}>
                  {joinGate.hint}
                </Text>
              ) : null}
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.58)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    padding: spacing.xl,
    maxHeight: '88%',
    gap: spacing.md,
  },
  head: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  titleRow: { alignItems: 'center', gap: 7, flex: 1 },
  title: { fontSize: 16, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  center: { paddingVertical: spacing.xxl, alignItems: 'center', gap: spacing.sm },
  loadingText: { fontSize: 13, fontFamily: fonts.medium },
  joinHint: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 18 },
  scroll: { gap: spacing.md, paddingBottom: spacing.md },
  learnerCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  learnerName: { fontSize: 15, fontFamily: fonts.extraBold },
  riskBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  riskText: { fontSize: 10, fontFamily: fonts.bold, color: colors.danger },
  infoRow: { alignItems: 'center', gap: 6 },
  infoText: { flex: 1, fontSize: 13, fontFamily: fonts.medium },
  wirdBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 4,
  },
  subHead: { fontSize: 12, fontFamily: fonts.extraBold },
  wirdLine: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
  staleBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 3,
  },
  staleTitle: { fontSize: 12, fontFamily: fonts.extraBold },
  staleLine: { fontSize: 12, fontFamily: fonts.semiBold },
  radarHint: { fontSize: 12, fontFamily: fonts.bold },
  noteLine: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 18 },
  hwFoot: { fontSize: 11, fontFamily: fonts.semiBold },
});
