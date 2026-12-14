import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  CalendarOff,
  Check,
  Clock,
  Globe,
  MoonStar,
  Plane,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import {
  buildRamadanSchedulePreset,
  COMMON_TIMEZONES,
  copyDaySlotsToWeek,
  getEstimatedPrayerWindows,
  suggestNextSlot,
  validateAvailabilitySlots,
  validateDateOverrides,
} from '../src/lib/contracts';
import {
  AvailabilityDateOverride,
  AvailabilityDay,
  AvailabilitySlot,
  TeacherAvailabilityRules,
  VacationConflictItem,
} from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

const WEEK_DAYS: Array<{ id: AvailabilityDay['day']; ar: string; en: string }> = [
  { id: 'saturday', ar: 'السبت', en: 'Saturday' },
  { id: 'sunday', ar: 'الأحد', en: 'Sunday' },
  { id: 'monday', ar: 'الإثنين', en: 'Monday' },
  { id: 'tuesday', ar: 'الثلاثاء', en: 'Tuesday' },
  { id: 'wednesday', ar: 'الأربعاء', en: 'Wednesday' },
  { id: 'thursday', ar: 'الخميس', en: 'Thursday' },
  { id: 'friday', ar: 'الجمعة', en: 'Friday' },
];

const BUFFER_OPTIONS = [0, 10, 15, 30] as const;
const NOTICE_OPTIONS = [0, 2, 4, 12, 24] as const;
const DAILY_CAP_OPTIONS = [0, 4, 6, 8, 10] as const;

type KeyedSlot = AvailabilitySlot & { _key: string };

const DEFAULT_RULES: TeacherAvailabilityRules = {
  bufferMinutes: 0,
  minNoticeHours: 0,
  maxDailySessions: 0,
  autoAcceptReturning: false,
  vacationMode: { enabled: false, from: '', to: '', reason: '' },
};

function formatOffsetDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function TeacherScheduleScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette, isDark } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const slotKeyCounter = useRef(0);
  const nextSlotKey = () => {
    slotKeyCounter.current += 1;
    return `slot_${slotKeyCounter.current}`;
  };

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [timezone, setTimezone] = useState('Africa/Cairo');
  const [tzModalOpen, setTzModalOpen] = useState(false);
  const [slotsByDay, setSlotsByDay] = useState<Record<string, KeyedSlot[]>>({});
  const [rules, setRules] = useState<TeacherAvailabilityRules>(DEFAULT_RULES);
  const [overrides, setOverrides] = useState<AvailabilityDateOverride[]>([]);
  const [vacationConflicts, setVacationConflicts] = useState<VacationConflictItem[]>([]);

  // Add Override Modal state
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [ovDate, setOvDate] = useState(formatOffsetDate(1));
  const [ovUnavailable, setOvUnavailable] = useState(true);
  const [ovStart, setOvStart] = useState('17:00');
  const [ovEnd, setOvEnd] = useState('20:00');
  const [ovNote, setOvNote] = useState('');

  const deviceTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  }, []);

  const timezoneOptions = useMemo(() => {
    const list: Array<{ value: string; ar: string; en: string }> = [...COMMON_TIMEZONES];
    if (deviceTimezone && !list.some((item) => item.value === deviceTimezone)) {
      list.unshift({
        value: deviceTimezone,
        ar: `توقيت جهازك (${deviceTimezone})`,
        en: `Device Timezone (${deviceTimezone})`,
      });
    }
    if (timezone && !list.some((item) => item.value === timezone)) {
      list.unshift({ value: timezone, ar: timezone, en: timezone });
    }
    return list;
  }, [deviceTimezone, timezone]);

  const activeTimezoneLabel = useMemo(() => {
    const match = timezoneOptions.find((item) => item.value === timezone);
    if (!match) return timezone;
    return ar ? `${match.ar} — ${match.value}` : `${match.en} — ${match.value}`;
  }, [ar, timezone, timezoneOptions]);

  const prayerWindows = useMemo(() => getEstimatedPrayerWindows(timezone), [timezone]);

  const loadSchedule = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const res = await api.get<{
          availability?: AvailabilityDay[];
          timezone?: string;
          rules?: TeacherAvailabilityRules;
          overrides?: AvailabilityDateOverride[];
          vacationConflicts?: VacationConflictItem[];
        }>('/api/teachers/dashboard/availability', { auth: true });
        if (res.timezone) setTimezone(res.timezone);
        if (res.rules) {
          setRules({
            ...DEFAULT_RULES,
            ...res.rules,
            vacationMode: { ...DEFAULT_RULES.vacationMode, ...(res.rules.vacationMode || {}) },
          });
        }
        setOverrides(Array.isArray(res.overrides) ? res.overrides : []);
        setVacationConflicts(Array.isArray(res.vacationConflicts) ? res.vacationConflicts : []);
        const mapped: Record<string, KeyedSlot[]> = {};
        for (const item of res.availability || []) {
          mapped[item.day] = (item.slots || []).map((slot) => ({
            ...slot,
            _key: nextSlotKey(),
          }));
        }
        setSlotsByDay(mapped);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t.common.errorGeneric]
  );

  useEffect(() => {
    void loadSchedule(false);
  }, [loadSchedule]);

  const addSlot = (dayId: string) => {
    setSlotsByDay((prev) => {
      const existing = prev[dayId] || [];
      const suggested = suggestNextSlot(existing);
      return {
        ...prev,
        [dayId]: [...existing, { ...suggested, _key: nextSlotKey() }],
      };
    });
  };

  const updateSlot = (dayId: string, slotKey: string, field: 'startTime' | 'endTime', value: string) => {
    setSlotsByDay((prev) => ({
      ...prev,
      [dayId]: (prev[dayId] || []).map((slot) =>
        slot._key === slotKey ? { ...slot, [field]: value } : slot
      ),
    }));
  };

  const removeSlot = (dayId: string, slotKey: string) => {
    setSlotsByDay((prev) => ({
      ...prev,
      [dayId]: (prev[dayId] || []).filter((slot) => slot._key !== slotKey),
    }));
  };

  const addDateOverride = () => {
    const candidate: AvailabilityDateOverride = {
      date: ovDate.trim(),
      unavailable: ovUnavailable,
      note: ovNote.trim(),
      slots: ovUnavailable ? [] : [{ startTime: ovStart.trim(), endTime: ovEnd.trim() }],
    };
    const check = validateDateOverrides([candidate], locale);
    if (!check.valid || !check.normalized?.[0]) {
      Alert.alert(t.common.errorTitle, check.error || t.common.errorGeneric);
      return;
    }
    const clean = check.normalized[0];
    setOverrides((prev) => {
      const filtered = prev.filter((item) => item.date !== clean.date);
      return [...filtered, clean].sort((a, b) => a.date.localeCompare(b.date));
    });
    setOvNote('');
    setOverrideModalOpen(false);
  };

  const removeDateOverride = (dateKey: string) => {
    setOverrides((prev) => prev.filter((item) => item.date !== dateKey));
  };

  const handleSave = async () => {
    if (saving) return;
    const weeklyCheck = validateAvailabilitySlots(slotsByDay, locale);
    if (!weeklyCheck.valid || !weeklyCheck.normalized) {
      Alert.alert(t.common.errorTitle, weeklyCheck.error || t.common.errorGeneric);
      return;
    }
    const ovCheck = validateDateOverrides(overrides, locale);
    if (!ovCheck.valid || !ovCheck.normalized) {
      Alert.alert(t.common.errorTitle, ovCheck.error || t.common.errorGeneric);
      return;
    }
    if (
      rules.vacationMode.enabled
      && rules.vacationMode.from
      && rules.vacationMode.to
      && rules.vacationMode.to < rules.vacationMode.from
    ) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'تاريخ نهاية الإجازة يجب أن يكون بعد تاريخ البداية.' : 'Vacation end date must be after start date.'
      );
      return;
    }

    setSaving(true);
    try {
      const availability: AvailabilityDay[] = WEEK_DAYS.map((day) => ({
        day: day.id,
        slots: weeklyCheck.normalized?.[day.id] || [],
      })).filter((d) => d.slots.length > 0);

      const res = await api.put<{
        availability?: AvailabilityDay[];
        rules?: TeacherAvailabilityRules;
        overrides?: AvailabilityDateOverride[];
        vacationConflicts?: VacationConflictItem[];
      }>(
        '/api/teachers/dashboard/availability',
        {
          availability,
          timezone,
          rules,
          overrides: ovCheck.normalized,
        },
        { auth: true }
      );

      const synced: Record<string, KeyedSlot[]> = {};
      for (const day of res.availability || availability) {
        synced[day.day] = day.slots.map((slot) => ({ ...slot, _key: nextSlotKey() }));
      }
      setSlotsByDay(synced);
      if (res.rules) setRules(res.rules);
      if (res.overrides) setOverrides(res.overrides);
      const conflicts = Array.isArray(res.vacationConflicts) ? res.vacationConflicts : [];
      setVacationConflicts(conflicts);

      if (conflicts.length > 0) {
        Alert.alert(
          ar ? 'تم الحفظ مع تنبيه حصص متعارضة' : 'Saved with Vacation Conflicts',
          ar
            ? `تم حفظ جدولك، لكن لديك ${conflicts.length} حصة محجوزة مسبقاً تقع داخل فترة الإجازة. يرجى مراجعتها وإعادة جدولتها من شاشة الحصص.`
            : `Your schedule was saved, but ${conflicts.length} existing session(s) fall inside your vacation dates. Please reschedule them from Sessions.`,
          [
            { text: ar ? 'حسناً' : 'OK', style: 'cancel' },
            { text: ar ? 'مراجعة الحصص' : 'Review Sessions', onPress: () => router.push('/(tabs)/sessions') },
          ]
        );
      } else {
        Alert.alert(ar ? 'تم الحفظ' : 'Saved', t.schedule.savedSuccess);
      }
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={ar ? 'جدول التفرغ الذكي' : 'Smart Availability'}
        subtitle={`${t.schedule.subtitle} (${timezone})`}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadSchedule(true)}
              tintColor={palette.emerald}
            />
          }
        >
          {loading ? (
            <>
              <SkeletonCard lines={2} />
              <SkeletonCard lines={3} />
            </>
          ) : error ? (
            <StateView
              mode="error"
              title={t.common.errorTitle}
              description={error}
              actionLabel={t.common.retry}
              onAction={() => void loadSchedule(false)}
            />
          ) : (
            <>
              {/* 1. Timezone Selector */}
              <Pressable
                onPress={() => setTzModalOpen(true)}
                style={[
                  styles.tzCard,
                  { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border },
                ]}
                accessibilityRole="button"
              >
                <View style={[styles.tzIcon, { backgroundColor: palette.emeraldSoft }]}>
                  <Globe size={18} color={palette.emerald} />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.tzLabel, { textAlign: align, color: palette.textSecondary }]}>
                    {ar ? 'المنطقة الزمنية للجدول' : 'Schedule Timezone'}
                  </Text>
                  <Text style={[styles.tzValue, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                    {activeTimezoneLabel}
                  </Text>
                </View>
                <Text style={[styles.tzChange, { color: palette.emerald }]}>{ar ? 'تغيير' : 'Change'}</Text>
              </Pressable>

              {/* 2. Prayer-Time Reference Guide */}
              <View style={[styles.prayerCard, { backgroundColor: palette.goldSoft, borderColor: isDark ? palette.gold : colors.sand }]}>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <View style={[styles.iconTitleRow, { flexDirection: rowDir }]}>
                    <MoonStar size={15} color={isDark ? palette.gold : colors.goldDark} />
                    <Text style={[styles.prayerTitle, { color: isDark ? palette.gold : colors.goldDark }]}>
                      {ar ? 'دليل أوقات الصلاة التقريبي لمنطقتك' : 'Approx. Salah Reference Times'}
                    </Text>
                  </View>
                </View>
                <View style={[styles.prayerGrid, { flexDirection: rowDir }]}>
                  {prayerWindows.map((p) => (
                    <View
                      key={p.key}
                      style={[styles.prayerPill, { backgroundColor: palette.surface, borderColor: palette.border }]}
                    >
                      <Text style={[styles.prayerName, { color: palette.textSecondary }]}>{ar ? p.ar : p.en}</Text>
                      <Text style={[styles.prayerTime, { color: palette.text }]}>{p.time}</Text>
                    </View>
                  ))}
                </View>
              </View>

              {/* 3. Smart Booking Protection Rules */}
              <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.iconTitleRow, { flexDirection: rowDir }]}>
                  <ShieldCheck size={18} color={palette.emerald} />
                  <Text style={[styles.sectionTitle, { color: palette.text }]}>
                    {ar ? 'قواعد حماية وقت المعلم' : 'Smart Booking Protection'}
                  </Text>
                </View>

                <Text style={[styles.ruleLabel, { textAlign: align, color: palette.textSecondary }]}>
                  {ar ? 'فترة راحة تلقائية بين كل حصتين (دقيقة)' : 'Buffer between sessions (min)'}
                </Text>
                <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                  {BUFFER_OPTIONS.map((mins) => {
                    const active = rules.bufferMinutes === mins;
                    return (
                      <Pressable
                        key={mins}
                        onPress={() => setRules((r) => ({ ...r, bufferMinutes: mins }))}
                        style={[
                          styles.ruleChip,
                          { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                          active && styles.ruleChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.ruleChipText,
                            { color: palette.textSecondary },
                            active && styles.ruleChipTextActive,
                          ]}
                        >
                          {mins === 0 ? (ar ? 'بدون' : 'None') : `${mins} ${ar ? 'د' : 'm'}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={[styles.ruleLabel, { textAlign: align, color: palette.textSecondary }]}>
                  {ar ? 'الحد الأدنى للإشعار قبل حجز حصة جديدة' : 'Minimum advance notice before booking'}
                </Text>
                <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                  {NOTICE_OPTIONS.map((hrs) => {
                    const active = rules.minNoticeHours === hrs;
                    return (
                      <Pressable
                        key={hrs}
                        onPress={() => setRules((r) => ({ ...r, minNoticeHours: hrs }))}
                        style={[
                          styles.ruleChip,
                          { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                          active && styles.ruleChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.ruleChipText,
                            { color: palette.textSecondary },
                            active && styles.ruleChipTextActive,
                          ]}
                        >
                          {hrs === 0 ? (ar ? 'فوري' : 'Any') : `${hrs} ${ar ? 'س' : 'h'}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={[styles.ruleLabel, { textAlign: align, color: palette.textSecondary }]}>
                  {ar ? 'الحد الأقصى لعدد الحصص في اليوم الواحد' : 'Maximum sessions per day'}
                </Text>
                <View style={[styles.chipRow, { flexDirection: rowDir }]}>
                  {DAILY_CAP_OPTIONS.map((cap) => {
                    const active = rules.maxDailySessions === cap;
                    return (
                      <Pressable
                        key={cap}
                        onPress={() => setRules((r) => ({ ...r, maxDailySessions: cap }))}
                        style={[
                          styles.ruleChip,
                          { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                          active && styles.ruleChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.ruleChipText,
                            { color: palette.textSecondary },
                            active && styles.ruleChipTextActive,
                          ]}
                        >
                          {cap === 0 ? (ar ? 'مفتوح' : 'No cap') : `${cap}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={[styles.switchRow, { flexDirection: rowDir, borderTopColor: palette.border }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.switchTitle, { textAlign: align, color: palette.text }]}>
                      {ar ? 'قبول فوري تلقائي لطلابي الحاليين' : 'Auto-accept returning students'}
                    </Text>
                    <Text style={[styles.switchSub, { textAlign: align, color: palette.textSecondary }]}>
                      {ar
                        ? 'تُؤكد الحصة تلقائياً داخل أوقات تفرغك دون انتظار موافقتك اليدوية.'
                        : 'Confirm returning student bookings instantly inside your free slots.'}
                    </Text>
                  </View>
                  <Switch
                    value={rules.autoAcceptReturning}
                    onValueChange={(val) => setRules((r) => ({ ...r, autoAcceptReturning: val }))}
                    trackColor={{ false: palette.border, true: colors.emerald }}
                    thumbColor={colors.white}
                  />
                </View>
              </View>

              {/* 4. Vacation Mode Card */}
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: rules.vacationMode.enabled
                      ? (isDark ? '#332410' : colors.warningSoft)
                      : palette.surface,
                    borderColor: rules.vacationMode.enabled
                      ? (isDark ? '#704D1C' : '#F5D08A')
                      : palette.border,
                  },
                ]}
              >
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <View style={[styles.iconTitleRow, { flexDirection: rowDir, flex: 1 }]}>
                    <Plane size={18} color={rules.vacationMode.enabled ? colors.warning : palette.emerald} />
                    <View style={styles.flex}>
                      <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                        {ar ? 'وضع الإجازة المؤقتة' : 'Vacation Mode'}
                      </Text>
                      <Text style={[styles.switchSub, { textAlign: align, color: palette.textSecondary }]}>
                        {ar
                          ? 'يُخفي مواعيدك من الحجز الجديد تلقائياً دون مسح جدولك الأسبوعي.'
                          : 'Pauses new bookings without erasing your weekly slots.'}
                      </Text>
                    </View>
                  </View>
                  <Switch
                    value={rules.vacationMode.enabled}
                    onValueChange={(val) =>
                      setRules((r) => ({
                        ...r,
                        vacationMode: {
                          ...r.vacationMode,
                          enabled: val,
                          from: val && !r.vacationMode.from ? formatOffsetDate(0) : r.vacationMode.from,
                        },
                      }))
                    }
                    trackColor={{ false: palette.border, true: colors.warning }}
                    thumbColor={colors.white}
                  />
                </View>

                {rules.vacationMode.enabled ? (
                  <View style={styles.vacInputs}>
                    <View style={[styles.slotRow, { flexDirection: rowDir }]}>
                      <View style={styles.flex}>
                        <Text style={[styles.miniLabel, { textAlign: align, color: palette.textSecondary }]}>
                          {ar ? 'من تاريخ' : 'From (YYYY-MM-DD)'}
                        </Text>
                        <TextInput
                          style={[
                            styles.timeInput,
                            { backgroundColor: palette.surface, borderColor: palette.border, color: palette.text },
                          ]}
                          value={rules.vacationMode.from}
                          onChangeText={(v) =>
                            setRules((r) => ({ ...r, vacationMode: { ...r.vacationMode, from: v } }))
                          }
                          placeholder="2026-12-20"
                          placeholderTextColor={palette.textTertiary}
                          maxLength={10}
                        />
                      </View>
                      <View style={styles.flex}>
                        <Text style={[styles.miniLabel, { textAlign: align, color: palette.textSecondary }]}>
                          {ar ? 'إلى تاريخ (اختياري)' : 'To (optional)'}
                        </Text>
                        <TextInput
                          style={[
                            styles.timeInput,
                            { backgroundColor: palette.surface, borderColor: palette.border, color: palette.text },
                          ]}
                          value={rules.vacationMode.to}
                          onChangeText={(v) =>
                            setRules((r) => ({ ...r, vacationMode: { ...r.vacationMode, to: v } }))
                          }
                          placeholder="2026-12-27"
                          placeholderTextColor={palette.textTertiary}
                          maxLength={10}
                        />
                      </View>
                    </View>
                    <TextInput
                      style={[
                        styles.noteInput,
                        {
                          textAlign: align,
                          backgroundColor: palette.surface,
                          borderColor: palette.border,
                          color: palette.text,
                        },
                      ]}
                      value={rules.vacationMode.reason}
                      onChangeText={(v) =>
                        setRules((r) => ({ ...r, vacationMode: { ...r.vacationMode, reason: v } }))
                      }
                      placeholder={ar ? 'سبب مختصر (مثلاً: سفر أو إجازة عيد)...' : 'Short note (e.g. travel)...'}
                      placeholderTextColor={palette.textTertiary}
                      maxLength={200}
                    />
                    {vacationConflicts.length > 0 ? (
                      <View
                        style={{
                          marginTop: 6,
                          padding: 10,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: colors.warning,
                          backgroundColor: palette.surface,
                          gap: 6,
                        }}
                      >
                        <Text style={[styles.miniLabel, { textAlign: align, color: colors.warning, fontFamily: fonts.bold }]}>
                          {ar
                            ? `⚠ توجد ${vacationConflicts.length} حصة محجوزة تقع ضمن فترة الإجازة:`
                            : `⚠ ${vacationConflicts.length} existing session(s) overlap this vacation:`}
                        </Text>
                        {vacationConflicts.slice(0, 4).map((c) => (
                          <Text key={c._id} style={{ fontSize: 12, fontFamily: fonts.medium, color: palette.text, textAlign: align }}>
                            • {c.studentName || (ar ? 'طالب' : 'Student')} — {c.localDate} ({c.status})
                          </Text>
                        ))}
                        <PrimaryButton
                          label={ar ? 'إدارة وإعادة جدولة هذه الحصص' : 'Manage & Reschedule Sessions'}
                          variant="secondary"
                          onPress={() => router.push('/(tabs)/sessions')}
                        />
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>

              {/* 5. Specific Date Overrides */}
              <View style={[styles.sectionCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
                  <View style={[styles.iconTitleRow, { flexDirection: rowDir }]}>
                    <CalendarOff size={18} color={palette.gold} />
                    <Text style={[styles.sectionTitle, { color: palette.text }]}>
                      {ar ? 'استثناءات تواريخ محددة' : 'Specific Date Overrides'}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      setOvDate(formatOffsetDate(1));
                      setOvUnavailable(true);
                      setOvNote('');
                      setOverrideModalOpen(true);
                    }}
                    style={[
                      styles.addChip,
                      { flexDirection: rowDir, backgroundColor: palette.emeraldSoft, borderColor: palette.border },
                    ]}
                    accessibilityRole="button"
                  >
                    <Plus size={14} color={palette.emerald} />
                    <Text style={[styles.addChipText, { color: palette.emerald }]}>
                      {ar ? 'إضافة استثناء' : 'Add Date'}
                    </Text>
                  </Pressable>
                </View>

                {overrides.length === 0 ? (
                  <Text style={[styles.noSlots, { textAlign: align, color: palette.textTertiary }]}>
                    {ar
                      ? 'يمكنك إغلاق يوم معيّن أو تخصيص ساعات مختلفة ليوم واحد (مثل رمضان أو ظروف خاصة) دون تعديل جدولك الأسبوعي.'
                      : 'Block a single date or set special hours for one date without touching your weekly template.'}
                  </Text>
                ) : (
                  overrides.map((ov) => (
                    <View
                      key={ov.date}
                      style={[
                        styles.ovRow,
                        { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                      ]}
                    >
                      <View style={styles.flex}>
                        <Text style={[styles.ovDate, { textAlign: align, color: palette.text }]}>
                          📅 {ov.date}{' '}
                          {ov.unavailable
                            ? ar ? '— إجازة بالكامل' : '— Unavailable'
                            : `— ${ov.slots.map((s) => `${s.startTime}-${s.endTime}`).join(', ')}`}
                        </Text>
                        {ov.note ? (
                          <Text style={[styles.ovNote, { textAlign: align, color: palette.textSecondary }]}>
                            {ov.note}
                          </Text>
                        ) : null}
                      </View>
                      <Pressable
                        onPress={() => removeDateOverride(ov.date)}
                        style={[styles.delBtn, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}
                        accessibilityRole="button"
                        accessibilityLabel={t.common.delete}
                      >
                        <Trash2 size={15} color={colors.danger} />
                      </Pressable>
                    </View>
                  ))
                )}
              </View>

              {/* 6. Weekly Recurring Availability */}
              <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 4 }]}>
                <View style={[styles.iconTitleRow, { flexDirection: rowDir }]}>
                  <Clock size={17} color={palette.emerald} />
                  <Text style={[styles.sectionTitle, { color: palette.text }]}>
                    {ar ? 'الأوقات الأسبوعية الثابتة' : 'Weekly Recurring Hours'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    Alert.alert(
                      ar ? 'تطبيق قالب رمضان؟' : 'Apply Ramadan Preset?',
                      ar
                        ? 'سيتم ضبط أوقاتك الأسبوعية تلقائياً على فترتي الفجر (05:00–07:00) وما بعد التراويح (21:30–23:30) من السبت للخميس. يمكنك التعديل قبل الحفظ.'
                        : 'Set weekly hours to post-Fajr (05:00–07:00) & post-Taraweeh (21:30–23:30) Sat–Thu. You can customize before saving.',
                      [
                        { text: t.common.cancel, style: 'cancel' },
                        {
                          text: ar ? 'تطبيق القالب' : 'Apply Preset',
                          onPress: () => {
                            const preset = buildRamadanSchedulePreset();
                            const mapped: Record<string, KeyedSlot[]> = {};
                            for (const [dayKey, list] of Object.entries(preset)) {
                              mapped[dayKey] = list.map((s) => ({ ...s, _key: nextSlotKey() }));
                            }
                            setSlotsByDay(mapped);
                          },
                        },
                      ]
                    );
                  }}
                  style={[
                    styles.addChip,
                    { flexDirection: rowDir, backgroundColor: palette.goldSoft, borderColor: palette.gold },
                  ]}
                >
                  <Text style={[styles.addChipText, { color: isDark ? palette.gold : colors.goldDark }]}>
                    {ar ? '🌙 قالب رمضان' : '🌙 Ramadan Mode'}
                  </Text>
                </Pressable>
              </View>

              {WEEK_DAYS.map((day) => {
                const slots = slotsByDay[day.id] || [];
                return (
                  <View
                    key={day.id}
                    style={[styles.dayCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <View style={[styles.dayHead, { flexDirection: rowDir }]}>
                      <Text style={[styles.dayName, { color: palette.text }]}>{ar ? day.ar : day.en}</Text>
                      <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 6 }}>
                        {slots.length > 0 ? (
                          <Pressable
                            onPress={() => {
                              const copied = copyDaySlotsToWeek(slots);
                              const mapped: Record<string, KeyedSlot[]> = {};
                              for (const [dKey, list] of Object.entries(copied)) {
                                mapped[dKey] = list.map((s) => ({ ...s, _key: nextSlotKey() }));
                              }
                              setSlotsByDay(mapped);
                              Alert.alert(
                                ar ? 'تم النسخ' : 'Copied',
                                ar ? `تم نسخ أوقات ${day.ar} إلى جميع أيام الأسبوع.` : `Copied ${day.en} slots to all days.`
                              );
                            }}
                            style={[
                              styles.addChip,
                              { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                            ]}
                          >
                            <Text style={[styles.addChipText, { color: palette.textSecondary }]}>
                              {ar ? 'نسخ للأسبوع' : 'Copy All'}
                            </Text>
                          </Pressable>
                        ) : null}
                        {slots.length > 0 ? (
                          <Pressable
                            onPress={() => setSlotsByDay((prev) => ({ ...prev, [day.id]: [] }))}
                            style={[styles.delBtn, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}
                            accessibilityLabel={ar ? 'مسح اليوم' : 'Clear day'}
                          >
                            <Trash2 size={13} color={colors.danger} />
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => addSlot(day.id)}
                          style={[
                            styles.addChip,
                            {
                              flexDirection: rowDir,
                              backgroundColor: palette.emeraldSoft,
                              borderColor: palette.border,
                            },
                          ]}
                          accessibilityRole="button"
                        >
                          <Plus size={14} color={palette.emerald} />
                          <Text style={[styles.addChipText, { color: palette.emerald }]}>{t.schedule.addSlot}</Text>
                        </Pressable>
                      </View>
                    </View>

                    {slots.length === 0 ? (
                      <Text style={[styles.noSlots, { textAlign: align, color: palette.textTertiary }]}>
                        {t.schedule.noSlots}
                      </Text>
                    ) : (
                      slots.map((slot) => (
                        <View key={slot._key} style={[styles.slotRow, { flexDirection: rowDir }]}>
                          <TextInput
                            style={[
                              styles.timeInput,
                              {
                                backgroundColor: palette.surfaceAlt,
                                borderColor: palette.border,
                                color: palette.text,
                              },
                            ]}
                            value={slot.startTime}
                            onChangeText={(val) => updateSlot(day.id, slot._key, 'startTime', val)}
                            placeholder="16:00"
                            placeholderTextColor={palette.textTertiary}
                            maxLength={5}
                            keyboardType="numbers-and-punctuation"
                          />
                          <Text style={[styles.dash, { color: palette.textTertiary }]}>{isRTL ? '←' : '→'}</Text>
                          <TextInput
                            style={[
                              styles.timeInput,
                              {
                                backgroundColor: palette.surfaceAlt,
                                borderColor: palette.border,
                                color: palette.text,
                              },
                            ]}
                            value={slot.endTime}
                            onChangeText={(val) => updateSlot(day.id, slot._key, 'endTime', val)}
                            placeholder="20:00"
                            placeholderTextColor={palette.textTertiary}
                            maxLength={5}
                            keyboardType="numbers-and-punctuation"
                          />
                          <Pressable
                            onPress={() => removeSlot(day.id, slot._key)}
                            style={[
                              styles.delBtn,
                              { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft },
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={t.common.delete}
                          >
                            <Trash2 size={16} color={colors.danger} />
                          </Pressable>
                        </View>
                      ))
                    )}
                  </View>
                );
              })}

              <PrimaryButton
                label={t.schedule.saveSchedule}
                onPress={() => void handleSave()}
                loading={saving}
                icon={<Save size={17} color={colors.textInverse} />}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Date Override Modal */}
      <Modal
        visible={overrideModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setOverrideModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.dayHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {ar ? 'إضافة استثناء ليوم محدد' : 'Add Date Override'}
              </Text>
              <Pressable onPress={() => setOverrideModalOpen(false)} style={styles.closeBtn}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>

            <View style={[styles.chipRow, { flexDirection: rowDir }]}>
              {[
                { label: ar ? 'اليوم' : 'Today', d: formatOffsetDate(0) },
                { label: ar ? 'غداً' : 'Tomorrow', d: formatOffsetDate(1) },
                { label: ar ? 'بعد يومين' : '+2 days', d: formatOffsetDate(2) },
                { label: ar ? 'بعد أسبوع' : '+7 days', d: formatOffsetDate(7) },
              ].map((q) => (
                <Pressable
                  key={q.d}
                  onPress={() => setOvDate(q.d)}
                  style={[
                    styles.ruleChip,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                    ovDate === q.d && styles.ruleChipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.ruleChipText,
                      { color: palette.textSecondary },
                      ovDate === q.d && styles.ruleChipTextActive,
                    ]}
                  >
                    {q.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={[styles.miniLabel, { textAlign: align, color: palette.textSecondary }]}>
              {ar ? 'التاريخ (YYYY-MM-DD)' : 'Date (YYYY-MM-DD)'}
            </Text>
            <TextInput
              style={[
                styles.timeInput,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
              ]}
              value={ovDate}
              onChangeText={setOvDate}
              placeholder="2026-12-20"
              placeholderTextColor={palette.textTertiary}
              maxLength={10}
            />

            <View style={[styles.modeRow, { flexDirection: rowDir }]}>
              <Pressable
                onPress={() => setOvUnavailable(true)}
                style={[
                  styles.modeBtn,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                  ovUnavailable && styles.modeBtnActive,
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    { color: palette.textSecondary },
                    ovUnavailable && styles.modeTextActive,
                  ]}
                >
                  {ar ? 'إغلاق اليوم بالكامل' : 'Block Full Day'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setOvUnavailable(false)}
                style={[
                  styles.modeBtn,
                  { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                  !ovUnavailable && styles.modeBtnActive,
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    { color: palette.textSecondary },
                    !ovUnavailable && styles.modeTextActive,
                  ]}
                >
                  {ar ? 'ساعات خاصة لهذا اليوم' : 'Custom Hours'}
                </Text>
              </Pressable>
            </View>

            {!ovUnavailable ? (
              <View style={[styles.slotRow, { flexDirection: rowDir }]}>
                <TextInput
                  style={[
                    styles.timeInput,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
                  ]}
                  value={ovStart}
                  onChangeText={setOvStart}
                  placeholder="17:00"
                  placeholderTextColor={palette.textTertiary}
                  maxLength={5}
                />
                <Text style={[styles.dash, { color: palette.textTertiary }]}>{isRTL ? '←' : '→'}</Text>
                <TextInput
                  style={[
                    styles.timeInput,
                    { backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
                  ]}
                  value={ovEnd}
                  onChangeText={setOvEnd}
                  placeholder="20:00"
                  placeholderTextColor={palette.textTertiary}
                  maxLength={5}
                />
              </View>
            ) : null}

            <TextInput
              style={[
                styles.noteInput,
                {
                  textAlign: align,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                  color: palette.text,
                },
              ]}
              value={ovNote}
              onChangeText={setOvNote}
              placeholder={ar ? 'ملاحظة اختيارية (مثلاً: ارتباط عائلي)...' : 'Optional note...'}
              placeholderTextColor={palette.textTertiary}
              maxLength={160}
            />

            <PrimaryButton label={ar ? 'إضافة للجدول (تذكر الحفظ)' : 'Add Override'} onPress={addDateOverride} />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Timezone Picker Modal */}
      <Modal visible={tzModalOpen} transparent animationType="slide" onRequestClose={() => setTzModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={[styles.dayHead, { flexDirection: rowDir }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {ar ? 'اختر المنطقة الزمنية' : 'Select Timezone'}
              </Text>
              <Pressable
                onPress={() => setTzModalOpen(false)}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel={t.common.close}
              >
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.tzList} showsVerticalScrollIndicator={false}>
              {timezoneOptions.map((item) => {
                const selected = item.value === timezone;
                return (
                  <Pressable
                    key={item.value}
                    onPress={() => {
                      setTimezone(item.value);
                      setTzModalOpen(false);
                    }}
                    style={[
                      styles.tzItem,
                      {
                        flexDirection: rowDir,
                        backgroundColor: selected ? palette.emeraldSoft : palette.surfaceAlt,
                        borderColor: selected ? palette.emerald : palette.border,
                      },
                    ]}
                  >
                    <View style={styles.flex}>
                      <Text style={[styles.tzItemTitle, { textAlign: align, color: palette.text }]}>
                        {ar ? item.ar : item.en}
                      </Text>
                      <Text style={[styles.tzItemSub, { textAlign: align, color: palette.textTertiary }]}>
                        {item.value}
                      </Text>
                    </View>
                    {selected ? <Check size={18} color={palette.emerald} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  iconTitleRow: { alignItems: 'center', gap: 7 },
  tzCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.md,
    ...shadows.card,
  },
  tzIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tzLabel: { fontSize: 11, fontFamily: fonts.semiBold },
  tzValue: { fontSize: 14, fontFamily: fonts.bold },
  tzChange: { fontSize: 12, fontFamily: fonts.extraBold, paddingHorizontal: 6 },
  prayerCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  prayerTitle: { fontSize: 12, fontFamily: fonts.extraBold },
  prayerGrid: { flexWrap: 'wrap', gap: 6 },
  prayerPill: {
    flex: 1,
    minWidth: '18%',
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  prayerName: { fontSize: 10, fontFamily: fonts.bold },
  prayerTime: { fontSize: 12, fontFamily: fonts.extraBold },
  sectionCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  sectionTitle: { fontSize: 15, fontFamily: fonts.extraBold },
  ruleLabel: { fontSize: 12, fontFamily: fonts.bold, marginTop: 4 },
  chipRow: { flexWrap: 'wrap', gap: spacing.xs },
  ruleChip: {
    paddingHorizontal: spacing.md,
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ruleChipActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  ruleChipText: { fontSize: 12, fontFamily: fonts.bold },
  ruleChipTextActive: { color: colors.white },
  switchRow: {
    alignItems: 'center',
    gap: spacing.md,
    paddingTop: spacing.sm,
    marginTop: spacing.xs,
    borderTopWidth: 1,
  },
  switchTitle: { fontSize: 13, fontFamily: fonts.bold },
  switchSub: { fontSize: 11, fontFamily: fonts.medium, lineHeight: 17 },
  vacInputs: { gap: spacing.sm, marginTop: 4 },
  miniLabel: { fontSize: 11, fontFamily: fonts.bold, marginBottom: 4 },
  noteInput: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    fontSize: 13,
    fontFamily: fonts.medium,
  },
  ovRow: {
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
  },
  ovDate: { fontSize: 13, fontFamily: fonts.bold },
  ovNote: { fontSize: 11, fontFamily: fonts.medium },
  dayCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.card,
  },
  dayHead: { alignItems: 'center', justifyContent: 'space-between' },
  dayName: { fontSize: 15, fontFamily: fonts.extraBold },
  addChip: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  addChipText: { fontSize: 12, fontFamily: fonts.bold },
  noSlots: { fontSize: 12, fontFamily: fonts.regular, lineHeight: 19 },
  slotRow: { alignItems: 'center', gap: spacing.sm },
  timeInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    textAlign: 'center',
    fontSize: 14,
    fontFamily: fonts.bold,
  },
  dash: { fontSize: 15, fontFamily: fonts.bold },
  delBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeRow: { gap: spacing.sm },
  modeBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeBtnActive: { backgroundColor: colors.emerald, borderColor: colors.emerald },
  modeText: { fontSize: 12, fontFamily: fonts.bold },
  modeTextActive: { color: colors.white },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.55)', justifyContent: 'flex-end' },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    padding: spacing.xl,
    maxHeight: '84%',
    gap: spacing.md,
  },
  modalTitle: { fontSize: 17, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tzList: { gap: spacing.sm, paddingBottom: spacing.xl },
  tzItem: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  tzItemTitle: { fontSize: 14, fontFamily: fonts.bold },
  tzItemSub: { fontSize: 11, fontFamily: fonts.medium },
});
