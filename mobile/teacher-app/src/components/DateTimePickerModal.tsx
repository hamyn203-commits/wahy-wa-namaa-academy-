import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Calendar, Clock, Minus, Plus, X } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { colors, fonts, radius, spacing } from '../theme/tokens';
import { PrimaryButton } from './PrimaryButton';

interface DateTimePickerModalProps {
  visible: boolean;
  initialValue?: string; // YYYY-MM-DDTHH:MM
  title: string;
  isRTL?: boolean;
  allowPast?: boolean;
  onClose: () => void;
  onConfirm: (formatted: string) => void;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function DateTimePickerModal({
  visible,
  initialValue,
  title,
  isRTL = true,
  allowPast = false,
  onClose,
  onConfirm,
}: DateTimePickerModalProps) {
  const { palette, isDark } = useTheme();
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [openSeed, setOpenSeed] = useState(0);
  const [selectedDayOffset, setSelectedDayOffset] = useState(0);
  const [hour, setHour] = useState(12);
  const [minute, setMinute] = useState(0);

  // Recompute dayOptions and sync initial state every time modal opens
  useEffect(() => {
    if (!visible) return;
    setOpenSeed((s) => s + 1);

    let target = new Date(Date.now() + 2 * 60 * 60 * 1000);
    target.setMinutes(0, 0, 0);
    if (initialValue && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(initialValue)) {
      const parsed = new Date(initialValue);
      if (!Number.isNaN(parsed.getTime())) {
        target = parsed;
      }
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tDay = new Date(target);
    tDay.setHours(0, 0, 0, 0);
    const diffDays = Math.round((tDay.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
    setSelectedDayOffset(Math.max(0, Math.min(13, diffDays)));
    setHour(target.getHours());
    setMinute(Math.floor(target.getMinutes() / 15) * 15);
  }, [visible, initialValue]);

  const dayOptions = useMemo(() => {
    void openSeed;
    const base = new Date();
    base.setHours(0, 0, 0, 0);
    return Array.from({ length: 14 }).map((_, offset) => {
      const d = new Date(base.getTime() + offset * 24 * 60 * 60 * 1000);
      const label =
        offset === 0
          ? isRTL ? 'اليوم' : 'Today'
          : offset === 1
            ? isRTL ? 'غداً' : 'Tomorrow'
            : d.toLocaleDateString(isRTL ? 'ar-EG' : 'en-US', {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              });
      return { offset, date: d, label };
    });
  }, [isRTL, openSeed]);

  const applyQuickPlus = (hoursAhead: number) => {
    void Haptics.selectionAsync().catch(() => {});
    const target = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tDay = new Date(target);
    tDay.setHours(0, 0, 0, 0);
    const diffDays = Math.max(0, Math.round((tDay.getTime() - today.getTime()) / (24 * 60 * 60 * 1000)));
    setSelectedDayOffset(Math.min(13, diffDays));
    setHour(target.getHours());
    setMinute(Math.ceil(target.getMinutes() / 15) * 15 >= 60 ? 45 : Math.ceil(target.getMinutes() / 15) * 15);
  };

  const adjustHour = (delta: number) => {
    void Haptics.selectionAsync().catch(() => {});
    setHour((prev) => (prev + delta + 24) % 24);
  };

  const adjustMinute = (delta: number) => {
    void Haptics.selectionAsync().catch(() => {});
    setMinute((prev) => (prev + delta + 60) % 60);
  };

  const selectedDate = dayOptions[selectedDayOffset]?.date || new Date();
  const formattedResult = `${formatDateKey(selectedDate)}T${pad(hour)}:${pad(minute)}`;

  const handleConfirm = () => {
    if (!allowPast) {
      const candidate = new Date(selectedDate);
      candidate.setHours(hour, minute, 0, 0);
      if (candidate.getTime() < Date.now() - 60 * 1000) {
        Alert.alert(
          isRTL ? 'موعد غير صالح' : 'Invalid Time',
          isRTL
            ? 'لا يمكن اختيار وقت قد مضى — يرجى اختيار موعد مستقبلي.'
            : 'Please select a future date and time.'
        );
        return;
      }
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onConfirm(formattedResult);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.head, { flexDirection: rowDir }]}>
            <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel={isRTL ? 'إغلاق' : 'Close'}
            >
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          {/* Quick Presets */}
          <View style={[styles.quickRow, { flexDirection: rowDir }]}>
            {[
              { label: isRTL ? 'بعد ساعة' : '+1h', h: 1 },
              { label: isRTL ? 'بعد ساعتين' : '+2h', h: 2 },
              { label: isRTL ? 'بعد 4 ساعات' : '+4h', h: 4 },
            ].map((q) => (
              <Pressable
                key={q.h}
                onPress={() => applyQuickPlus(q.h)}
                style={[
                  styles.quickChip,
                  { backgroundColor: palette.goldSoft, borderColor: isDark ? palette.gold : colors.sand },
                ]}
              >
                <Text style={[styles.quickText, { color: isDark ? palette.gold : colors.goldDark }]}>{q.label}</Text>
              </Pressable>
            ))}
          </View>

          {/* Day Horizontal Strip */}
          <View style={[styles.subHead, { flexDirection: rowDir }]}>
            <Calendar size={15} color={palette.emerald} />
            <Text style={[styles.subLabel, { color: palette.text }]}>{isRTL ? 'اختر اليوم' : 'Select Day'}</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.daysRow, { flexDirection: rowDir }]}
          >
            {dayOptions.map((d) => {
              const active = selectedDayOffset === d.offset;
              return (
                <Pressable
                  key={d.offset}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    setSelectedDayOffset(d.offset);
                  }}
                  style={[
                    styles.dayChip,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                    active && styles.dayChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.dayChipText,
                      { color: palette.textSecondary },
                      active && styles.dayChipTextActive,
                    ]}
                  >
                    {d.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Time Steppers */}
          <View style={[styles.subHead, { flexDirection: rowDir }]}>
            <Clock size={15} color={palette.emerald} />
            <Text style={[styles.subLabel, { color: palette.text }]}>
              {isRTL ? 'اختر الساعة والدقيقة' : 'Select Time'}
            </Text>
          </View>
          <View style={styles.timeRow}>
            <View style={styles.stepperBox}>
              <Text style={[styles.stepperTitle, { color: palette.textSecondary }]}>
                {isRTL ? 'الساعة' : 'Hour'}
              </Text>
              <View
                style={[
                  styles.stepperControls,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                ]}
              >
                <Pressable onPress={() => adjustHour(-1)} style={[styles.stepBtn, { backgroundColor: palette.emeraldSoft }]}>
                  <Minus size={18} color={palette.emerald} />
                </Pressable>
                <Text style={[styles.stepVal, { color: palette.text }]}>{pad(hour)}</Text>
                <Pressable onPress={() => adjustHour(1)} style={[styles.stepBtn, { backgroundColor: palette.emeraldSoft }]}>
                  <Plus size={18} color={palette.emerald} />
                </Pressable>
              </View>
            </View>

            <Text style={[styles.colon, { color: palette.emerald }]}>:</Text>

            <View style={styles.stepperBox}>
              <Text style={[styles.stepperTitle, { color: palette.textSecondary }]}>
                {isRTL ? 'الدقيقة' : 'Min'}
              </Text>
              <View
                style={[
                  styles.stepperControls,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                ]}
              >
                <Pressable onPress={() => adjustMinute(-15)} style={[styles.stepBtn, { backgroundColor: palette.emeraldSoft }]}>
                  <Minus size={18} color={palette.emerald} />
                </Pressable>
                <Text style={[styles.stepVal, { color: palette.text }]}>{pad(minute)}</Text>
                <Pressable onPress={() => adjustMinute(15)} style={[styles.stepBtn, { backgroundColor: palette.emeraldSoft }]}>
                  <Plus size={18} color={palette.emerald} />
                </Pressable>
              </View>
            </View>
          </View>

          <View style={[styles.previewBox, { backgroundColor: palette.emeraldSoft }]}>
            <Text style={[styles.previewText, { color: palette.emerald }]}>
              {formattedResult.replace('T', '  •  ')}
            </Text>
          </View>

          <PrimaryButton
            label={isRTL ? 'اعتماد هذا الموعد' : 'Confirm Date & Time'}
            onPress={handleConfirm}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 39, 29, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
  },
  head: { alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  quickRow: { gap: spacing.sm },
  quickChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickText: { fontSize: 12, fontFamily: fonts.bold },
  subHead: { alignItems: 'center', gap: 6 },
  subLabel: { fontSize: 13, fontFamily: fonts.bold },
  daysRow: { gap: spacing.xs, paddingVertical: 2 },
  dayChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  dayChipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  dayChipText: { fontSize: 12, fontFamily: fonts.bold },
  dayChipTextActive: { color: colors.white },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  stepperBox: { flex: 1, alignItems: 'center', gap: 6 },
  stepperTitle: { fontSize: 12, fontFamily: fonts.semiBold },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 6,
  },
  stepBtn: {
    width: 42,
    height: 42,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepVal: {
    minWidth: 38,
    textAlign: 'center',
    fontSize: 20,
    fontFamily: fonts.extraBold,
  },
  colon: { fontSize: 24, fontFamily: fonts.extraBold, marginTop: 18 },
  previewBox: {
    borderRadius: radius.md,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  previewText: { fontSize: 14, fontFamily: fonts.extraBold },
});
