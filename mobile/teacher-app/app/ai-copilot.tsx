import React, { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import {
  BookOpenCheck,
  FileText,
  GraduationCap,
  Send,
  Share2,
  Sparkles,
} from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { CopilotTab, formatAiCopilotOutput } from '../src/lib/contracts';
import { ActiveStudent, TeacherCircle } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { StateView } from '../src/components/StateView';
import { SurahPickerModal } from '../src/components/SurahPickerModal';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

const QUICK_PROMPTS_AR = [
  'خطة تحفيظ ممتعة لطفل عمره 7 سنوات في جزء عمّ',
  'كيف أشرح أحكام الإدغام والإخفاء ببساطة لمبتدئ؟',
  'خطة مراجعة مكثفة لطالب ينسى سورة البقرة',
];

const QUICK_PROMPTS_EN = [
  'Fun Juz Amma memorization plan for a 7-year-old',
  'Simple way to explain Idgham & Ikhfa rules to a beginner',
  'Structured revision schedule for a student forgetting Surah Al-Baqarah',
];

export default function TeacherAiCopilotScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { isDark, palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [tab, setTab] = useState<CopilotTab>('homework');
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState<'beginner' | 'intermediate' | 'advanced'>('beginner');
  const [period, setPeriod] = useState<'weekly' | 'monthly'>('monthly');
  const [students, setStudents] = useState<ActiveStudent[]>([]);
  const [circles, setCircles] = useState<TeacherCircle[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [selectedCircleId, setSelectedCircleId] = useState('');
  const [surahModalOpen, setSurahModalOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [outputText, setOutputText] = useState('');

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const [sRes, cRes] = await Promise.all([
          api.get<{ students?: ActiveStudent[] }>('/api/teachers/dashboard/active-students', { auth: true }),
          api.get<{ circles?: TeacherCircle[] }>('/api/teachers/dashboard/circles', { auth: true }),
        ]);
        if (!mounted) return;
        const list = sRes.students || [];
        setStudents(list);
        if (list[0]?._id) setSelectedStudentId(list[0]._id);
        setCircles(cRes.circles || []);
      } catch {
        // Non-blocking
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const selectedStudent = students.find((s) => s._id === selectedStudentId);

  const handleGenerate = async () => {
    if (loading) return;
    if (tab !== 'report' && !topic.trim()) {
      Alert.alert(t.common.errorTitle, isRTL ? 'اكتب الموضوع أو اختر سورة أولاً.' : 'Enter a topic or pick a Surah first.');
      return;
    }
    if (tab === 'report' && !selectedStudentId) {
      Alert.alert(t.common.errorTitle, isRTL ? 'اختر طالباً أولاً.' : 'Please select a student first.');
      return;
    }

    setLoading(true);
    setOutputText('');
    try {
      let res: unknown;
      if (tab === 'homework') {
        res = await api.post('/api/ai/homework-generate', { topic: topic.trim(), level, count: 4, locale }, { auth: true, timeoutMs: 40000 });
      } else if (tab === 'exam') {
        res = await api.post('/api/ai/exam-generate', { topic: topic.trim(), questionCount: 5, locale }, { auth: true, timeoutMs: 40000 });
      } else if (tab === 'report') {
        res = await api.post('/api/ai/reports-generate', { studentId: selectedStudentId, period, locale }, { auth: true, timeoutMs: 40000 });
      } else {
        res = await api.post('/api/ai/teacher-assistant', { prompt: topic.trim(), locale }, { auth: true, timeoutMs: 40000 });
      }
      const formatted = formatAiCopilotOutput(tab, res, locale, selectedStudent?.name || '');
      setOutputText(formatted || (isRTL ? 'تم التوليد بنجاح.' : 'Generated successfully.'));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  };

  const handleAssignGeneratedHomework = async () => {
    if (!outputText.trim() || assigning) return;
    if (!selectedStudentId && !selectedCircleId) {
      Alert.alert(t.common.errorTitle, isRTL ? 'اختر طالباً أو حلقة لإسناد الواجب.' : 'Pick a student or circle first.');
      return;
    }
    setAssigning(true);
    try {
      const prefix = tab === 'exam' ? (locale === 'ar' ? 'اختبار' : 'Quiz') : (locale === 'ar' ? 'واجب' : 'Homework');
      await api.post(
        '/api/teachers/dashboard/tasks',
        {
          ...(selectedCircleId ? { circleId: selectedCircleId } : { studentId: selectedStudentId }),
          type: tab === 'exam' ? 'test' : 'memorization',
          title: `${prefix}: ${topic.trim().slice(0, 120) || (locale === 'ar' ? 'قرآن كريم' : 'Holy Quran')}`,
          description: outputText.slice(0, 1450),
        },
        { auth: true }
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      Alert.alert(
        isRTL ? 'تم الإسناد بنجاح' : 'Assigned',
        isRTL ? 'تم إرسال الواجب وإشعار الطالب وولي الأمر.' : 'Homework assigned and notifications sent.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setAssigning(false);
    }
  };

  const handleShare = async () => {
    if (!outputText.trim()) return;
    const footer = locale === 'ar' ? '— أكاديمية وحي ونماء للقرآن الكريم' : '— Wahy Wa Namaa Quran Academy';
    await Share.share({ message: `${outputText}\n\n${footer}` }).catch(() => {});
  };

  const tabs: Array<{ key: CopilotTab; label: string; icon: typeof Sparkles }> = [
    { key: 'homework', label: isRTL ? 'توليد واجب' : 'Homework', icon: BookOpenCheck },
    { key: 'exam', label: isRTL ? 'توليد اختبار' : 'Exam', icon: GraduationCap },
    { key: 'report', label: isRTL ? 'تقرير ولي أمر' : 'Parent Report', icon: FileText },
    { key: 'assistant', label: isRTL ? 'مساعد تربوي' : 'Assistant', icon: Sparkles },
  ];

  const chipStyle = (active: boolean) => [
    styles.chip,
    {
      backgroundColor: active ? colors.emerald : palette.surfaceAlt,
      borderColor: active ? colors.emerald : palette.border,
    },
  ];
  const chipTextStyle = (active: boolean) => [
    styles.chipText,
    { color: active ? colors.white : palette.textSecondary },
  ];

  const quickPrompts = locale === 'ar' ? QUICK_PROMPTS_AR : QUICK_PROMPTS_EN;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={isRTL ? 'مساعد المعلم الذكي (AI)' : 'AI Teacher Copilot'}
        subtitle={isRTL ? 'ولّد واجبات واختبارات وتقارير لولي الأمر بضغطة زر' : 'Generate homework, exams & parent reports in one tap'}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Mode Selector */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.tabRow, { flexDirection: rowDir }]}>
            {tabs.map((item) => {
              const active = tab === item.key;
              const Icon = item.icon;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    setTab(item.key);
                    setOutputText('');
                  }}
                  style={[
                    styles.tabPill,
                    { backgroundColor: active ? colors.emerald : palette.surface, borderColor: active ? colors.emerald : palette.border },
                  ]}
                >
                  <Icon size={15} color={active ? colors.white : palette.textSecondary} />
                  <Text style={[styles.tabText, { color: active ? colors.white : palette.textSecondary }]}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            {tab === 'report' ? (
              students.length === 0 ? (
                <StateView
                  mode="empty"
                  title={t.students.emptyStudents}
                  description={isRTL ? 'عند ارتباط طلاب بحصصك يمكنك توليد تقارير أولياء الأمور هنا.' : 'Active students will appear here.'}
                />
              ) : (
                <>
                  <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                    {isRTL ? 'اختر الطالب لتوليد تقرير ولي الأمر' : 'Select Student'}
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, { flexDirection: rowDir }]}>
                    {students.map((st) => {
                      const active = selectedStudentId === st._id;
                      return (
                        <Pressable
                          key={st._id}
                          onPress={() => setSelectedStudentId(st._id)}
                          style={chipStyle(active)}
                        >
                          <Text style={chipTextStyle(active)}>{st.name}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                    {isRTL ? 'الفترة الزمنية' : 'Period'}
                  </Text>
                  <View style={[styles.chipWrapRow, { flexDirection: rowDir }]}>
                    {(['weekly', 'monthly'] as const).map((p) => (
                      <Pressable key={p} onPress={() => setPeriod(p)} style={chipStyle(period === p)}>
                        <Text style={chipTextStyle(period === p)}>
                          {p === 'weekly' ? (isRTL ? 'أسبوعي' : 'Weekly') : (isRTL ? 'شهري' : 'Monthly')}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )
            ) : (
              <>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <Text style={[styles.label, { color: palette.text }]}>
                    {tab === 'assistant'
                      ? (isRTL ? 'سؤالك للمساعد التربوي' : 'Ask your teaching assistant')
                      : (isRTL ? 'السورة أو موضوع التجويد' : 'Surah or Tajweed Topic')}
                  </Text>
                  {tab !== 'assistant' ? (
                    <Pressable
                      onPress={() => setSurahModalOpen(true)}
                      style={[styles.pickSurahBtn, { backgroundColor: palette.emeraldSoft }]}
                    >
                      <Text style={[styles.pickSurahText, { color: isDark ? palette.text : colors.emeraldDark }]}>
                        {isRTL ? 'اختر سورة 📖' : 'Pick Surah 📖'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <TextInput
                  style={[styles.textArea, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                  value={topic}
                  onChangeText={setTopic}
                  multiline
                  placeholder={
                    tab === 'assistant'
                      ? (isRTL ? 'مثال: خطة مراجعة لطفل عمره 8 سنوات...' : 'e.g. Fun revision plan for an 8-year-old...')
                      : (isRTL ? 'مثال: سورة الملك الآيات 1-15 مع أحكام الإدغام' : 'e.g. Surah Al-Mulk 1-15 with Idgham')
                  }
                  placeholderTextColor={palette.textTertiary}
                />

                {tab === 'assistant' ? (
                  <View style={styles.quickPrompts}>
                    {quickPrompts.map((q) => (
                      <Pressable
                        key={q}
                        onPress={() => setTopic(q)}
                        style={[
                          styles.quickPromptChip,
                          { backgroundColor: palette.goldSoft, borderColor: isDark ? palette.border : colors.sand },
                        ]}
                      >
                        <Text style={[styles.quickPromptText, { textAlign: align, color: isDark ? palette.gold : colors.goldDark }]}>
                          ✨ {q}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {tab === 'homework' ? (
                  <>
                    <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                      {isRTL ? 'مستوى الطالب' : 'Student Level'}
                    </Text>
                    <View style={[styles.chipWrapRow, { flexDirection: rowDir }]}>
                      {(['beginner', 'intermediate', 'advanced'] as const).map((lvl) => (
                        <Pressable key={lvl} onPress={() => setLevel(lvl)} style={chipStyle(level === lvl)}>
                          <Text style={chipTextStyle(level === lvl)}>
                            {lvl === 'beginner' ? (isRTL ? 'مبتدئ' : 'Beginner') : lvl === 'intermediate' ? (isRTL ? 'متوسط' : 'Intermediate') : (isRTL ? 'متقدم' : 'Advanced')}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                ) : null}
              </>
            )}

            {(tab !== 'report' || students.length > 0) ? (
              <PrimaryButton
                label={isRTL ? 'توليد بالذكاء الاصطناعي' : 'Generate with AI'}
                onPress={() => void handleGenerate()}
                loading={loading}
                icon={<Sparkles size={17} color={colors.textInverse} />}
              />
            ) : null}
          </View>

          {outputText ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.resultTitle, { textAlign: align, color: palette.emerald }]}>
                {isRTL ? 'النتيجة الجاهزة:' : 'Generated Result:'}
              </Text>
              <Text style={[styles.resultBody, { textAlign: align, color: palette.text }]} selectable>
                {outputText}
              </Text>

              {(tab === 'homework' || tab === 'exam') && (students.length > 0 || circles.length > 0) ? (
                <View style={styles.assignBox}>
                  <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                    {isRTL ? 'إسناد فوري لطالب أو حلقة:' : 'Assign immediately:'}
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.chipRow, { flexDirection: rowDir }]}>
                    {students.map((st) => {
                      const active = selectedStudentId === st._id && !selectedCircleId;
                      return (
                        <Pressable
                          key={st._id}
                          onPress={() => {
                            setSelectedStudentId(st._id);
                            setSelectedCircleId('');
                          }}
                          style={chipStyle(active)}
                        >
                          <Text style={chipTextStyle(active)}>{st.name}</Text>
                        </Pressable>
                      );
                    })}
                    {circles.map((c) => {
                      const active = selectedCircleId === c._id;
                      return (
                        <Pressable
                          key={c._id}
                          onPress={() => {
                            setSelectedCircleId(c._id);
                            setSelectedStudentId('');
                          }}
                          style={chipStyle(active)}
                        >
                          <Text style={chipTextStyle(active)}>👥 {c.name}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  <PrimaryButton
                    label={isRTL ? 'إسناد الواجب الآن' : 'Assign Now'}
                    variant="gold"
                    loading={assigning}
                    onPress={() => void handleAssignGeneratedHomework()}
                    icon={<Send size={16} color={colors.emeraldDeep} />}
                  />
                </View>
              ) : null}

              <PrimaryButton
                label={isRTL ? 'مشاركة لولي الأمر / واتساب' : 'Share to WhatsApp / Parent'}
                variant="secondary"
                onPress={() => void handleShare()}
                icon={<Share2 size={16} color={isDark ? palette.emerald : colors.emeraldDark} />}
              />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <SurahPickerModal
        visible={surahModalOpen}
        isRTL={isRTL}
        onClose={() => setSurahModalOpen(false)}
        onSelect={(s) =>
          setTopic(
            locale === 'ar'
              ? `سورة ${s.nameAr} (من آية 1 إلى ${Math.min(10, s.ayahs)})`
              : `Surah ${s.nameEn} (Ayah 1 to ${Math.min(10, s.ayahs)})`
          )
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  tabRow: { gap: spacing.xs, paddingBottom: 4 },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  tabText: { fontSize: 12, fontFamily: fonts.bold },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 13, fontFamily: fonts.bold },
  pickSurahBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  pickSurahText: { fontSize: 12, fontFamily: fonts.bold },
  textArea: {
    minHeight: 88,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    fontSize: 14,
    fontFamily: fonts.medium,
    textAlignVertical: 'top',
  },
  quickPrompts: { gap: spacing.xs },
  quickPromptChip: {
    padding: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  quickPromptText: { fontSize: 12, fontFamily: fonts.semiBold },
  chipRow: { gap: spacing.xs, paddingVertical: 2 },
  chipWrapRow: { flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
  resultTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  resultBody: { fontSize: 14, fontFamily: fonts.medium, lineHeight: 24 },
  assignBox: { gap: spacing.sm, paddingTop: spacing.xs },
});
