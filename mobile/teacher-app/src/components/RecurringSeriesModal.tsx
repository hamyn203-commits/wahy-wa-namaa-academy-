import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CalendarClock, X } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../context/ThemeContext';
import { api } from '../lib/api';
import { ActiveStudent } from '../types/teacher';
import { PrimaryButton } from './PrimaryButton';
import { colors, fonts, radius, spacing } from '../theme/tokens';

const WEEKDAY_ITEMS = [
  { id: 'saturday', ar: 'السبت', en: 'Sat' },
  { id: 'sunday', ar: 'الأحد', en: 'Sun' },
  { id: 'monday', ar: 'الإثنين', en: 'Mon' },
  { id: 'tuesday', ar: 'الثلاثاء', en: 'Tue' },
  { id: 'wednesday', ar: 'الأربعاء', en: 'Wed' },
  { id: 'thursday', ar: 'الخميس', en: 'Thu' },
  { id: 'friday', ar: 'الجمعة', en: 'Fri' },
];

interface RecurringSeriesModalProps {
  student: ActiveStudent | null;
  onClose: () => void;
  onCreated?: () => void;
}

export function RecurringSeriesModal({ student, onClose, onCreated }: RecurringSeriesModalProps) {
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [daysOfWeek, setDaysOfWeek] = useState<string[]>(['sunday', 'wednesday']);
  const [time, setTime] = useState('18:00');
  const [weeks, setWeeks] = useState(4);
  const [duration, setDuration] = useState(60);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const toggleDay = (id: string) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(id)) return prev.length > 1 ? prev.filter((d) => d !== id) : prev;
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  };

  const handleSubmit = async () => {
    if (!student || submitting) return;
    if (!/^\d{2}:\d{2}$/.test(time.trim())) {
      Alert.alert(t.common.errorTitle, ar ? 'أدخل الوقت بصيغة HH:MM مثل 18:00' : 'Use HH:MM time format (e.g. 18:00)');
      return;
    }
    setSubmitting(true);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo';
      const res = await api.post<{
        createdCount?: number;
        skippedConflicts?: Array<{ dateTime: string; reason: string }>;
        cappedByCredits?: boolean;
      }>(
        '/api/sessions/recurring-series',
        {
          studentId: student._id,
          daysOfWeek,
          time: time.trim(),
          weeks,
          duration,
          timezone: tz,
          notes: notes.trim(),
        },
        { auth: true }
      );
      const createdCount = Number(res?.createdCount || 0);
      const skippedCount = Array.isArray(res?.skippedConflicts) ? res.skippedConflicts.length : 0;
      Alert.alert(
        ar ? 'تم تثبيت الجدول الأسبوعي ✓' : 'Weekly Schedule Created ✓',
        ar
          ? `تمت جدولة ${createdCount} حصص ثابتة للطالب ${student.name} وإشعار الطالب وولي الأمر.${skippedCount > 0 ? `\nتم تخطي ${skippedCount} موعد لوجود تعارض أو إجازة.` : ''}${res?.cappedByCredits ? '\nتم التوقف عند رصيد الاشتراك المتاح.' : ''}`
          : `Scheduled ${createdCount} recurring sessions for ${student.name}.${skippedCount > 0 ? `\nSkipped ${skippedCount} conflicting slot(s).` : ''}`
      );
      onClose();
      onCreated?.();
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={Boolean(student)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.sheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.head, { flexDirection: rowDir }]}>
            <View style={[styles.titleRow, { flexDirection: rowDir }]}>
              <CalendarClock size={18} color={palette.emerald} />
              <Text style={[styles.title, { color: palette.text }]}>
                {ar ? `جدول أسبوعي ثابت — ${student?.name || ''}` : `Fixed Weekly Series — ${student?.name || ''}`}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            <Text style={[styles.hint, { textAlign: align, color: palette.textSecondary }]}>
              {ar
                ? 'اختر من يوم إلى 3 أيام أسبوعياً؛ يتحقق النظام تلقائياً من رصيد الاشتراك، الإجازات، وعدم تعارض الحلقات.'
                : 'Pick 1–3 weekdays; the system checks subscription credits, vacations, and circle conflicts automatically.'}
            </Text>

            <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
              {ar ? 'أيام الأسبوع (1–3 أيام)' : 'Weekdays (1–3 days)'}
            </Text>
            <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
              {WEEKDAY_ITEMS.map((d) => {
                const active = daysOfWeek.includes(d.id);
                return (
                  <Pressable
                    key={d.id}
                    onPress={() => toggleDay(d.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.emerald : palette.surfaceAlt,
                        borderColor: active ? palette.emerald : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: active ? colors.white : palette.text }]}>
                      {ar ? d.ar : d.en}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.twoCol, { flexDirection: rowDir }]}>
              <View style={styles.flex}>
                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                  {ar ? 'الوقت (24 ساعة)' : 'Time (24h)'}
                </Text>
                <TextInput
                  value={time}
                  onChangeText={setTime}
                  placeholder="18:00"
                  placeholderTextColor={palette.textTertiary}
                  style={[styles.input, { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                  {ar ? 'المدة (دقيقة)' : 'Duration (min)'}
                </Text>
                <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
                  {[30, 45, 60].map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => setDuration(m)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: duration === m ? palette.emerald : palette.surfaceAlt,
                          borderColor: duration === m ? palette.emerald : palette.border,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: duration === m ? colors.white : palette.text }]}>{m}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            </View>

            <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
              {ar ? 'عدد الأسابيع القادمة' : 'Number of Weeks'}
            </Text>
            <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
              {[2, 4, 6, 8].map((w) => (
                <Pressable
                  key={w}
                  onPress={() => setWeeks(w)}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: weeks === w ? palette.gold : palette.surfaceAlt,
                      borderColor: weeks === w ? palette.gold : palette.border,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: weeks === w ? colors.emeraldDeep : palette.text }]}>
                    {ar ? `${w} أسابيع` : `${w} wks`}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
              {ar ? 'ملاحظات (اختياري)' : 'Notes (optional)'}
            </Text>
            <TextInput
              value={notes}
              onChangeText={setNotes}
              placeholder={ar ? 'مثال: خطة حفظ نصف وجه في كل حصة...' : 'e.g. Half page per session...'}
              placeholderTextColor={palette.textTertiary}
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
            />
          </ScrollView>

          <PrimaryButton
            label={ar ? 'تثبيت الجدول الأسبوعي للطالب' : 'Confirm Recurring Series'}
            loading={submitting}
            onPress={() => void handleSubmit()}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
    maxHeight: '85%',
  },
  head: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  titleRow: { flex: 1, alignItems: 'center', gap: 6 },
  title: { fontSize: 15, fontFamily: fonts.extraBold, flexShrink: 1 },
  closeBtn: { padding: 6 },
  body: { gap: spacing.sm, paddingBottom: spacing.sm },
  hint: { fontSize: 12, fontFamily: fonts.medium, lineHeight: 19 },
  label: { fontSize: 12, fontFamily: fonts.bold, marginTop: 4 },
  chipWrap: { flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1 },
  chipText: { fontSize: 12, fontFamily: fonts.bold },
  twoCol: { gap: spacing.sm },
  flex: { flex: 1 },
  input: {
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 13,
    fontFamily: fonts.medium,
  },
});
