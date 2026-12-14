import React, { useEffect, useState } from 'react';
import {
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
import { Check, Flag, Minus, Plus, X } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../context/ThemeContext';
import { buildQuickMistakePinPatch } from '../lib/contracts';
import { PrimaryButton } from './PrimaryButton';
import { colors, fonts, radius, spacing } from '../theme/tokens';

export interface LivePinnedMistakeItem {
  id: string;
  surahNumber: number;
  surahName?: string;
  ayahNumber: number;
  wordText?: string;
  type: 'memorization' | 'tajweed' | 'tashkeel';
  note?: string;
  studentId?: string;
  studentName?: string;
}

interface LiveQuickMistakeModalProps {
  visible: boolean;
  surahNumber: number;
  surahName: string;
  maxAyahs: number;
  initialAyah: number;
  studentId?: string;
  studentName?: string;
  pinnedMistakes: LivePinnedMistakeItem[];
  onClose: () => void;
  onPinMistake: (patch: Record<string, unknown>, feedbackText: string) => Promise<void> | void;
  onResolveMistake: (mistakeId: string) => Promise<void> | void;
}

const QUICK_NOTES_AR: Record<'memorization' | 'tajweed' | 'tashkeel', string[]> = {
  tajweed: ['غنة ناقصة', 'مد طبيعي/متصل', 'قلقلة', 'إدغام', 'تفخيم وترقيق', 'وقف وابتداء'],
  memorization: ['تردد في الحفظ', 'تبديل كلمة', 'نسيان رأس آية', 'تشابه آيات'],
  tashkeel: ['حركة آخر الكلمة', 'ضم/فتح', 'تشديد حرف', 'سكون'],
};

const QUICK_NOTES_EN: Record<'memorization' | 'tajweed' | 'tashkeel', string[]> = {
  tajweed: ['Ghunnah', 'Madd length', 'Qalqalah', 'Idgham', 'Tafkheem', 'Waqf / Stop'],
  memorization: ['Hesitation', 'Word swap', 'Missed ayah head', 'Mutashabihat'],
  tashkeel: ['Ending harakah', 'Fatha/Damma', 'Shaddah', 'Sukoon'],
};

export function LiveQuickMistakeModal({
  visible,
  surahNumber,
  surahName,
  maxAyahs,
  initialAyah,
  studentId,
  studentName,
  pinnedMistakes,
  onClose,
  onPinMistake,
  onResolveMistake,
}: LiveQuickMistakeModalProps) {
  const { locale, isRTL } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [type, setType] = useState<'memorization' | 'tajweed' | 'tashkeel'>('tajweed');
  const [ayahNumber, setAyahNumber] = useState(initialAyah || 1);
  const [wordText, setWordText] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (visible) {
      setAyahNumber(Math.max(1, Math.min(maxAyahs || 286, initialAyah || 1)));
      setWordText('');
      setNote('');
    }
  }, [visible, initialAyah, maxAyahs]);

  const typeMeta = {
    tajweed: { ar: 'تجويد', en: 'Tajweed', color: colors.emerald },
    memorization: { ar: 'حفظ', en: 'Hifz', color: colors.danger },
    tashkeel: { ar: 'تشكيل', en: 'Tashkeel', color: colors.warning },
  };

  const handlePin = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const patch = buildQuickMistakePinPatch({
        surahNumber,
        surahName,
        ayahNumber,
        maxAyahs,
        type,
        wordText,
        note,
        studentId,
        studentName,
      });
      await onPinMistake(
        patch,
        ar
          ? `تم تثبيت ملاحظة ${typeMeta[type].ar} في آية ${ayahNumber} 📌`
          : `Pinned ${typeMeta[type].en} note on Ayah ${ayahNumber} 📌`
      );
      setWordText('');
      setNote('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const presets = ar ? QUICK_NOTES_AR[type] : QUICK_NOTES_EN[type];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={[styles.card, { backgroundColor: palette.surface }]}>
          <View style={[styles.header, { flexDirection: rowDir }]}>
            <View style={[styles.titleRow, { flexDirection: rowDir }]}>
              <Flag size={18} color={colors.danger} />
              <Text style={[styles.title, { color: palette.text }]}>
                {ar ? 'تثبيت خطأ تلاوة حي' : 'Pin Live Recitation Note'}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            <Text style={[styles.sub, { textAlign: align, color: palette.textSecondary }]}>
              {ar
                ? `${surahName}${studentName ? ` • الطالب: ${studentName}` : ''} — تُرحَّل تلقائياً لتقييم نهاية الحصة`
                : `${surahName}${studentName ? ` • ${studentName}` : ''} — auto-harvested into post-lesson eval`}
            </Text>

            {/* Type Selector */}
            <View style={[styles.row, { flexDirection: rowDir }]}>
              {(['tajweed', 'memorization', 'tashkeel'] as const).map((k) => {
                const active = type === k;
                const meta = typeMeta[k];
                return (
                  <Pressable
                    key={k}
                    onPress={() => setType(k)}
                    style={[
                      styles.typeChip,
                      {
                        backgroundColor: active ? meta.color : palette.surfaceAlt,
                        borderColor: active ? meta.color : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.typeChipText, { color: active ? colors.white : palette.text }]}>
                      {ar ? meta.ar : meta.en}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Ayah Stepper */}
            <View style={[styles.ayahRow, { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
              <Text style={[styles.label, { color: palette.text }]}>
                {ar ? `رقم الآية (1 – ${maxAyahs})` : `Ayah (1 – ${maxAyahs})`}
              </Text>
              <View style={[styles.stepper, { flexDirection: rowDir }]}>
                <Pressable
                  onPress={() => setAyahNumber((a) => Math.max(1, a - 1))}
                  style={[styles.stepBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <Minus size={16} color={palette.text} />
                </Pressable>
                <Text style={[styles.ayahVal, { color: palette.emerald }]}>{ayahNumber}</Text>
                <Pressable
                  onPress={() => setAyahNumber((a) => Math.min(maxAyahs || 286, a + 1))}
                  style={[styles.stepBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <Plus size={16} color={palette.text} />
                </Pressable>
              </View>
            </View>

            {/* 1-Tap Preset Chips */}
            <View style={[styles.presetsWrap, { flexDirection: rowDir }]}>
              {presets.map((preset) => {
                const active = note === preset;
                return (
                  <Pressable
                    key={preset}
                    onPress={() => setNote(active ? '' : preset)}
                    style={[
                      styles.presetChip,
                      {
                        backgroundColor: active ? colors.emerald : palette.emeraldSoft,
                        borderColor: active ? colors.emerald : palette.border,
                      },
                    ]}
                  >
                    <Text style={[styles.presetText, { color: active ? colors.white : palette.emerald }]}>
                      {preset}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              value={wordText}
              onChangeText={setWordText}
              placeholder={ar ? 'الكلمة (اختياري)...' : 'Word (optional)...'}
              placeholderTextColor={palette.textTertiary}
              maxLength={100}
            />
            <TextInput
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              value={note}
              onChangeText={setNote}
              placeholder={ar ? 'ملاحظة مختصرة للمراجعة...' : 'Short note for revision...'}
              placeholderTextColor={palette.textTertiary}
              maxLength={140}
            />

            <PrimaryButton
              label={ar ? 'تثبيت الملاحظة في المصحف الحي' : 'Pin Note on Live Mushaf'}
              onPress={() => void handlePin()}
              loading={submitting}
            />

            {/* Active Pinned Mistakes in Room */}
            {pinnedMistakes.length > 0 ? (
              <View style={styles.listSection}>
                <Text style={[styles.label, { textAlign: align, color: palette.text }]}>
                  {ar ? `الملاحظات المثبتة في هذه الحصة (${pinnedMistakes.length}):` : `Pinned in this lesson (${pinnedMistakes.length}):`}
                </Text>
                {pinnedMistakes.map((m) => (
                  <View
                    key={m.id}
                    style={[styles.pinnedRow, { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                  >
                    <View style={styles.flex}>
                      <Text style={[styles.pinnedTitle, { textAlign: align, color: palette.text }]}>
                        {m.surahName || `#${m.surahNumber}`} • {ar ? `آية ${m.ayahNumber}` : `Ayah ${m.ayahNumber}`}
                        {m.wordText ? ` «${m.wordText}»` : ''}
                      </Text>
                      {m.note ? (
                        <Text style={[styles.pinnedNote, { textAlign: align, color: palette.textSecondary }]}>
                          {m.note}
                        </Text>
                      ) : null}
                    </View>
                    <Pressable
                      onPress={() => void onResolveMistake(m.id)}
                      style={[styles.resolveBtn, { backgroundColor: palette.emeraldSoft }]}
                    >
                      <Check size={14} color={palette.emerald} />
                      <Text style={[styles.resolveText, { color: palette.emerald }]}>
                        {ar ? 'أُتقِن' : 'Fixed'}
                      </Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.6)', justifyContent: 'flex-end' },
  card: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    maxHeight: '86%',
    gap: spacing.md,
  },
  header: { alignItems: 'center', justifyContent: 'space-between' },
  titleRow: { alignItems: 'center', gap: spacing.xs },
  title: { fontSize: 16, fontFamily: fonts.extraBold },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  sub: { fontSize: 12, fontFamily: fonts.medium },
  row: { gap: spacing.sm },
  typeChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
  },
  typeChipText: { fontSize: 13, fontFamily: fonts.bold },
  ayahRow: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: { fontSize: 13, fontFamily: fonts.bold },
  stepper: { alignItems: 'center', gap: spacing.md },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ayahVal: { fontSize: 18, fontFamily: fonts.extraBold, minWidth: 36, textAlign: 'center' },
  presetsWrap: { flexWrap: 'wrap', gap: 6 },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  presetText: { fontSize: 12, fontFamily: fonts.bold },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: fonts.medium,
  },
  listSection: { gap: spacing.xs, marginTop: spacing.xs },
  pinnedRow: {
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  pinnedTitle: { fontSize: 12, fontFamily: fonts.bold },
  pinnedNote: { fontSize: 11, fontFamily: fonts.medium },
  resolveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  resolveText: { fontSize: 11, fontFamily: fonts.bold },
});
