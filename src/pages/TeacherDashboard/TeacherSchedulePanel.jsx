import { useState } from 'react';
import {
  AlertTriangle,
  CalendarOff,
  Clock,
  Copy,
  Globe,
  Loader2,
  Moon,
  Plane,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import Skeleton from '../../components/shared/Skeleton';

function formatMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v ?? '')),
    String(template || '')
  );
}

const COMMON_TIMEZONES = [
  'Africa/Cairo',
  'Asia/Riyadh',
  'Asia/Dubai',
  'Asia/Kuwait',
  'Asia/Qatar',
  'Asia/Amman',
  'Africa/Casablanca',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'America/Toronto',
];

const DEFAULT_RULES = {
  bufferMinutes: 10,
  minNoticeHours: 2,
  maxDailySessions: 8,
  autoAcceptReturning: false,
  vacationMode: { enabled: false, from: '', to: '', reason: '' },
};

export default function TeacherSchedulePanel({
  schedule,
  scheduleTimezone,
  setScheduleTimezone,
  scheduleRules,
  setScheduleRules,
  scheduleOverrides = [],
  setScheduleOverrides,
  vacationConflicts = [],
  applySchedulePreset,
  copyDayToWeek,
  scheduleLoading,
  scheduleError,
  scheduleLoaded,
  onRetrySchedule,
  savingSchedule,
  saveSchedule,
  addScheduleSlot,
  updateScheduleSlot,
  removeScheduleSlot,
  isRTL = true,
  t,
}) {
  const tp = t?.teacherPortal || {};
  const sc = tp.schedule || {};
  const errDict = tp.errors || {};
  const an = tp.analytics || {};
  const weekdays = tp.weekdays || {};

  const [overrideDraft, setOverrideDraft] = useState({
    date: '',
    type: 'off',
    startTime: '18:00',
    endTime: '21:00',
    note: '',
  });

  const rules = {
    ...DEFAULT_RULES,
    ...(scheduleRules || {}),
    vacationMode: {
      ...DEFAULT_RULES.vacationMode,
      ...(scheduleRules?.vacationMode || {}),
    },
  };

  const updateRule = (key, value) => {
    setScheduleRules?.((prev) => ({
      ...DEFAULT_RULES,
      ...(prev || {}),
      [key]: value,
    }));
  };

  const updateVacation = (key, value) => {
    setScheduleRules?.((prev) => ({
      ...DEFAULT_RULES,
      ...(prev || {}),
      vacationMode: {
        ...DEFAULT_RULES.vacationMode,
        ...(prev?.vacationMode || {}),
        [key]: value,
      },
    }));
  };

  const handleAddOverride = () => {
    if (!overrideDraft.date || !setScheduleOverrides) return;
    const isOff = overrideDraft.type === 'off';
    const entry = {
      date: overrideDraft.date,
      unavailable: isOff,
      type: overrideDraft.type,
      slots: !isOff && overrideDraft.startTime && overrideDraft.endTime
        ? [{ startTime: overrideDraft.startTime, endTime: overrideDraft.endTime }]
        : [],
      note: overrideDraft.note.trim(),
    };
    setScheduleOverrides((prev) => [
      ...(prev || []).filter((item) => item.date !== entry.date),
      entry,
    ].sort((a, b) => String(a.date).localeCompare(String(b.date))));
    setOverrideDraft({ date: '', type: 'off', startTime: '18:00', endTime: '21:00', note: '' });
  };

  const handleRemoveOverride = (dateStr) => {
    setScheduleOverrides?.((prev) => (prev || []).filter((item) => item.date !== dateStr));
  };

  if (scheduleError && !scheduleLoaded) {
    return (
      <div className="wn-teacher-schedule">
        <div
          role="alert"
          className="rounded-2xl border border-[var(--wn-danger)]/30 bg-[var(--wn-danger-soft)] p-6 text-center space-y-3"
        >
          <AlertTriangle size={28} className="mx-auto text-[var(--wn-text-danger)]" aria-hidden="true" />
          <h3 className="text-base font-bold text-[var(--wn-heading)]">
            {errDict.dashboardLoadFailed || 'تعذر تحميل الجدول الأسبوعي'}
          </h3>
          <p className="text-sm text-[var(--wn-text-secondary)]">
            {an.errorDesc || 'تحقق من الاتصال ثم أعد المحاولة.'}
          </p>
          <button
            type="button"
            onClick={onRetrySchedule}
            className="wn-btn wn-btn--primary min-h-[44px] inline-flex items-center gap-2"
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>{errDict.retry || 'إعادة المحاولة'}</span>
          </button>
        </div>
      </div>
    );
  }

  if (scheduleLoading && !scheduleLoaded) {
    return (
      <div className="wn-teacher-schedule space-y-4" role="status" aria-live="polite">
        <span className="sr-only">{sc.title || 'جدولك الأسبوعي'}</span>
        <Skeleton className="h-24 w-full rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
          <Skeleton className="h-28 rounded-2xl" />
        </div>
      </div>
    );
  }

  const tzOptions = Array.from(new Set([
    scheduleTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo',
    ...COMMON_TIMEZONES,
  ]));

  return (
    <div className="wn-teacher-schedule space-y-6">
      <div className="wn-teacher-schedule__intro">
        <div>
          <span>{sc.eyebrow || 'إدارة التوفر الذكي'}</span>
          <h3>{sc.title || 'جدولك الأسبوعي وقواعد الحجز'}</h3>
          <p>{sc.subtitle || 'تحكم في فترات التوفر، الفاصل بين الحصص، الإجازات، واستثناءات التواريخ بدقة تنعكس فورًا على صفحة حجز الطلاب.'}</p>
        </div>
        <button
          type="button"
          onClick={saveSchedule}
          disabled={savingSchedule || scheduleError || scheduleLoading || !scheduleLoaded}
          className="wn-teacher-primary-action min-h-[44px] inline-flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {savingSchedule && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          <span>{savingSchedule ? (sc.savingBtn || 'جاري الحفظ…') : (sc.saveBtn || 'حفظ التوفر والقواعد')}</span>
        </button>
      </div>

      {/* Vacation conflicts warning banner */}
      {vacationConflicts.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl border border-[var(--wn-danger)]/40 bg-[var(--wn-danger-soft)] p-4 space-y-2"
        >
          <div className="flex items-center gap-2 font-bold text-sm text-[var(--wn-text-danger)]">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>
              {isRTL
                ? `تنبيه: توجد ${vacationConflicts.length} حصة محجوزة تتعارض مع فترة الإجازة المحددة`
                : `Warning: ${vacationConflicts.length} scheduled session(s) overlap your vacation dates`}
            </span>
          </div>
          <p className="text-xs text-[var(--wn-text-secondary)]">
            {isRTL
              ? 'يرجى إعادة جدولة هذه الحصص أو إخطار الطلاب من تبويب الحصص قبل بدء الإجازة:'
              : 'Please reschedule these sessions or notify the students before your vacation starts:'}
          </p>
          <ul className="space-y-1 text-xs font-semibold text-[var(--wn-heading)]">
            {vacationConflicts.slice(0, 6).map((c) => (
              <li key={c.sessionId || c.scheduledAt} className="flex flex-wrap items-center gap-2">
                <span>• {c.studentName || (isRTL ? 'طالب' : 'Student')}</span>
                <span className="text-[var(--wn-text-secondary)]">
                  ({c.scheduledAt ? new Date(c.scheduledAt).toLocaleString(isRTL ? 'ar-EG' : 'en-US') : '—'})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Quick Presets + Timezone Bar */}
      <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-heading)]">
              <Sparkles size={15} className="text-[var(--wn-gold)]" aria-hidden="true" />
              {isRTL ? 'قوالب سريعة:' : 'Quick Presets:'}
            </span>
            <button
              type="button"
              onClick={() => applySchedulePreset?.('morning')}
              className="min-h-[38px] rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-soft)] transition"
            >
              {isRTL ? 'صباحي (8–12)' : 'Morning (8–12)'}
            </button>
            <button
              type="button"
              onClick={() => applySchedulePreset?.('evening')}
              className="min-h-[38px] rounded-full border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-soft)] transition"
            >
              {isRTL ? 'مسائي (4–9)' : 'Evening (4–9)'}
            </button>
            <button
              type="button"
              onClick={() => applySchedulePreset?.('ramadan')}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-gold-text)] hover:opacity-90 transition"
            >
              <Moon size={13} aria-hidden="true" />
              {isRTL ? 'جدول رمضان (فجر + ليل)' : 'Ramadan (Fajr + Night)'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Globe size={15} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
            <label htmlFor="teacher-schedule-tz" className="text-xs font-bold text-[var(--wn-text-secondary)]">
              {isRTL ? 'المنطقة الزمنية:' : 'Timezone:'}
            </label>
            <select
              id="teacher-schedule-tz"
              value={scheduleTimezone || 'Africa/Cairo'}
              onChange={(e) => setScheduleTimezone?.(e.target.value)}
              className="input-field min-h-[38px] text-xs py-1 px-2.5"
              dir="ltr"
            >
              {tzOptions.map((tz) => (
                <option key={tz} value={tz}>{tz}</option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Smart Booking Policy Rules + Vacation Mode */}
      <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-5">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-[var(--wn-emerald)]" aria-hidden="true" />
          <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">
            {isRTL ? 'قواعد الحجز الذكية والراحة بين الحصص' : 'Smart Booking Policy & Buffer Rules'}
          </h4>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="rule-buffer" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'فاصل الراحة بين الحصص' : 'Buffer Between Sessions'}
            </label>
            <select
              id="rule-buffer"
              value={Number(rules.bufferMinutes ?? 10)}
              onChange={(e) => updateRule('bufferMinutes', Number(e.target.value))}
              className="input-field w-full min-h-[42px] text-sm"
            >
              <option value={0}>{isRTL ? 'بدون فاصل (0 دقيقة)' : 'No buffer (0 min)'}</option>
              <option value={5}>{isRTL ? '5 دقائق' : '5 minutes'}</option>
              <option value={10}>{isRTL ? '10 دقائق (موصى به)' : '10 minutes (Recommended)'}</option>
              <option value={15}>{isRTL ? '15 دقيقة' : '15 minutes'}</option>
              <option value={30}>{isRTL ? '30 دقيقة' : '30 minutes'}</option>
            </select>
          </div>

          <div>
            <label htmlFor="rule-notice" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'أقل مهلة قبل الحجز' : 'Minimum Booking Notice'}
            </label>
            <select
              id="rule-notice"
              value={Number(rules.minNoticeHours ?? 2)}
              onChange={(e) => updateRule('minNoticeHours', Number(e.target.value))}
              className="input-field w-full min-h-[42px] text-sm"
            >
              <option value={1}>{isRTL ? 'ساعة واحدة' : '1 hour'}</option>
              <option value={2}>{isRTL ? 'ساعتان (موصى به)' : '2 hours (Recommended)'}</option>
              <option value={4}>{isRTL ? '4 ساعات' : '4 hours'}</option>
              <option value={12}>{isRTL ? '12 ساعة' : '12 hours'}</option>
              <option value={24}>{isRTL ? '24 ساعة (يوم كامل)' : '24 hours'}</option>
              <option value={48}>{isRTL ? '48 ساعة' : '48 hours'}</option>
            </select>
          </div>

          <div>
            <label htmlFor="rule-max-daily" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'الحد الأقصى للحصص يوميًا (0 = مفتوح)' : 'Max Daily Sessions (0 = unlimited)'}
            </label>
            <input
              id="rule-max-daily"
              type="number"
              min={0}
              max={20}
              value={Number(rules.maxDailySessions ?? 8)}
              onChange={(e) => updateRule('maxDailySessions', Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
              className="input-field w-full min-h-[42px] text-sm"
            />
          </div>
        </div>

        <label className="flex items-start gap-3 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface-mint)] p-3.5 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(rules.autoAcceptReturning)}
            onChange={(e) => updateRule('autoAcceptReturning', e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--wn-emerald)]"
          />
          <span className="text-xs leading-relaxed">
            <strong className="block text-[var(--wn-heading)]">
              {isRTL ? 'قبول تلقائي لحجوزات الطلاب المنتظمين السابقين' : 'Auto-accept bookings from returning students'}
            </strong>
            <span className="text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'إذا حجز طالب سبق له إتمام حصة معك داخل أوقات توفرك دون تعارض، يُعتمد الموعد تلقائيًا بدون انتظار.'
                : 'Returning students booking inside your open slots with no conflict are confirmed immediately.'}
            </span>
          </span>
        </label>

        {/* Vacation Mode */}
        <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span className="inline-flex items-center gap-2 text-sm font-bold text-[var(--wn-heading)]">
              <Plane size={16} className="text-[var(--wn-gold)]" aria-hidden="true" />
              {isRTL ? 'وضع الإجازة (إيقاف استقبال حجوزات جديدة مؤقتًا)' : 'Vacation Mode (Pause New Bookings)'}
            </span>
            <input
              type="checkbox"
              checked={Boolean(rules.vacationMode.enabled)}
              onChange={(e) => updateVacation('enabled', e.target.checked)}
              className="h-5 w-5 accent-[var(--wn-emerald)]"
            />
          </label>

          {rules.vacationMode.enabled && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--wn-border)]">
              <div>
                <label htmlFor="vacation-from" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                  {isRTL ? 'من تاريخ' : 'From Date'}
                </label>
                <input
                  id="vacation-from"
                  type="date"
                  value={rules.vacationMode.from || ''}
                  onChange={(e) => updateVacation('from', e.target.value)}
                  className="input-field w-full min-h-[40px] text-xs"
                />
              </div>
              <div>
                <label htmlFor="vacation-to" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                  {isRTL ? 'إلى تاريخ' : 'To Date'}
                </label>
                <input
                  id="vacation-to"
                  type="date"
                  value={rules.vacationMode.to || ''}
                  onChange={(e) => updateVacation('to', e.target.value)}
                  className="input-field w-full min-h-[40px] text-xs"
                />
              </div>
              <div>
                <label htmlFor="vacation-reason" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                  {isRTL ? 'رسالة مختصرة للطلاب (اختياري)' : 'Note for students (optional)'}
                </label>
                <input
                  id="vacation-reason"
                  type="text"
                  maxLength={120}
                  value={rules.vacationMode.reason || ''}
                  onChange={(e) => updateVacation('reason', e.target.value)}
                  placeholder={isRTL ? 'مثال: إجازة عيد الفطر' : 'e.g. Eid break'}
                  className="input-field w-full min-h-[40px] text-xs"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Weekly Recurring Availability Days */}
      <div className="wn-teacher-schedule__days">
        {schedule.map((day, dayIndex) => {
          const dayLabel = weekdays[day.day] || day.label;
          return (
            <section key={day.day} className="wn-teacher-schedule-day">
              <div className="wn-teacher-schedule-day__heading">
                <div>
                  <strong>{dayLabel}</strong>
                  <small>
                    {day.slots.length
                      ? formatMsg(sc.availableSlotCount || '{count} فترة متاحة', { count: day.slots.length })
                      : (sc.unavailable || 'غير متاح')}
                  </small>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {day.slots.length > 0 && copyDayToWeek && (
                    <button
                      type="button"
                      onClick={() => copyDayToWeek(dayIndex)}
                      title={isRTL ? 'نسخ فترات هذا اليوم لجميع أيام الأسبوع' : 'Copy this day to all days'}
                      className="min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2.5 text-xs font-bold text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] hover:border-[var(--wn-emerald)]"
                    >
                      <Copy size={13} aria-hidden="true" />
                      <span>{isRTL ? 'نسخ للأسبوع' : 'Copy to week'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => addScheduleSlot(dayIndex)}
                    className="min-h-[44px]"
                  >
                    <Plus size={15} aria-hidden="true" /> {sc.addSlotBtn || 'إضافة فترة'}
                  </button>
                </div>
              </div>

              {day.slots.length === 0 ? (
                <div className="wn-teacher-schedule-day__off">
                  {sc.noSlotsForDay || 'لا توجد أوقات متاحة في هذا اليوم'}
                </div>
              ) : (
                <div className="wn-teacher-schedule-day__slots">
                  {day.slots.map((slot, slotIndex) => (
                    <div key={`${day.day}-${slotIndex}`}>
                      <Clock size={16} aria-hidden="true" />
                      <input
                        type="time"
                        className="input-field"
                        aria-label={`${dayLabel} — ${sc.startTimeAria || 'وقت البداية'} ${slotIndex + 1}`}
                        value={slot.startTime}
                        onChange={(event) => updateScheduleSlot(dayIndex, slotIndex, 'startTime', event.target.value)}
                      />
                      <span>{sc.toLabel || 'إلى'}</span>
                      <input
                        type="time"
                        className="input-field"
                        aria-label={`${dayLabel} — ${sc.endTimeAria || 'وقت النهاية'} ${slotIndex + 1}`}
                        value={slot.endTime}
                        onChange={(event) => updateScheduleSlot(dayIndex, slotIndex, 'endTime', event.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => removeScheduleSlot(dayIndex, slotIndex)}
                        aria-label={sc.removeSlotAria || 'حذف الفترة'}
                        className="min-h-[44px] min-w-[44px] grid place-items-center"
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Date-Specific Overrides / Exceptions */}
      <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <CalendarOff size={18} className="text-[var(--wn-emerald)]" aria-hidden="true" />
          <div>
            <h4 className="text-sm font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'استثناءات تواريخ محددة (يوم إجازة أو ساعات مختلفة)' : 'Date-Specific Exceptions & Overrides'}
            </h4>
            <p className="text-xs text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'خصّص تاريخًا معينًا دون تعديل جدولك الأسبوعي المعتاد.'
                : 'Block a single day off or set custom hours for a specific date without altering your weekly schedule.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end">
          <div>
            <label htmlFor="override-date" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'التاريخ' : 'Date'}
            </label>
            <input
              id="override-date"
              type="date"
              value={overrideDraft.date}
              onChange={(e) => setOverrideDraft((p) => ({ ...p, date: e.target.value }))}
              className="input-field w-full min-h-[40px] text-xs"
            />
          </div>
          <div>
            <label htmlFor="override-type" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'النوع' : 'Type'}
            </label>
            <select
              id="override-type"
              value={overrideDraft.type}
              onChange={(e) => setOverrideDraft((p) => ({ ...p, type: e.target.value }))}
              className="input-field w-full min-h-[40px] text-xs"
            >
              <option value="off">{isRTL ? 'يوم إجازة بالكامل' : 'Day Off'}</option>
              <option value="custom">{isRTL ? 'ساعات عمل مخصصة' : 'Custom Hours'}</option>
            </select>
          </div>
          {overrideDraft.type === 'custom' ? (
            <>
              <div>
                <label htmlFor="override-start" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                  {isRTL ? 'من' : 'From'}
                </label>
                <input
                  id="override-start"
                  type="time"
                  value={overrideDraft.startTime}
                  onChange={(e) => setOverrideDraft((p) => ({ ...p, startTime: e.target.value }))}
                  className="input-field w-full min-h-[40px] text-xs"
                />
              </div>
              <div>
                <label htmlFor="override-end" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                  {isRTL ? 'إلى' : 'To'}
                </label>
                <input
                  id="override-end"
                  type="time"
                  value={overrideDraft.endTime}
                  onChange={(e) => setOverrideDraft((p) => ({ ...p, endTime: e.target.value }))}
                  className="input-field w-full min-h-[40px] text-xs"
                />
              </div>
            </>
          ) : (
            <div className="lg:col-span-2">
              <label htmlFor="override-note" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
                {isRTL ? 'ملاحظة (اختياري)' : 'Note (optional)'}
              </label>
              <input
                id="override-note"
                type="text"
                maxLength={80}
                value={overrideDraft.note}
                onChange={(e) => setOverrideDraft((p) => ({ ...p, note: e.target.value }))}
                placeholder={isRTL ? 'مثال: ظرف عائلي' : 'Optional note'}
                className="input-field w-full min-h-[40px] text-xs"
              />
            </div>
          )}
          <button
            type="button"
            disabled={!overrideDraft.date}
            onClick={handleAddOverride}
            className="wn-btn wn-btn--secondary min-h-[40px] text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus size={14} aria-hidden="true" />
            <span>{isRTL ? 'إضافة استثناء' : 'Add Override'}</span>
          </button>
        </div>

        {scheduleOverrides.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-[var(--wn-border)]">
            {scheduleOverrides.map((ovItem) => {
              const isDayOff = ovItem.unavailable === true || ovItem.type === 'off' || !(ovItem.slots && ovItem.slots.length > 0);
              return (
              <div
                key={ovItem.date}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3.5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-[var(--wn-heading)]" dir="ltr">{ovItem.date}</strong>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-bold ${
                      isDayOff
                        ? 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)]'
                        : 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                    }`}
                  >
                    {isDayOff
                      ? (isRTL ? 'إجازة' : 'Day Off')
                      : (ovItem.slots || []).map((s) => `${s.startTime}–${s.endTime}`).join(', ')}
                  </span>
                  {ovItem.note ? <span className="text-[var(--wn-text-secondary)]">— {ovItem.note}</span> : null}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveOverride(ovItem.date)}
                  aria-label={isRTL ? 'حذف الاستثناء' : 'Remove override'}
                  className="min-h-[36px] min-w-[36px] grid place-items-center rounded-lg text-[var(--wn-text-danger)] hover:bg-[var(--wn-danger-soft)]"
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
