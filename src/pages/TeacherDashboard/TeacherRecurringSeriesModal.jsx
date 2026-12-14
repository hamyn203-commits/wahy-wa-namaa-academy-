import { useState } from 'react';
import { CalendarDays, Loader2 } from 'lucide-react';
import Modal from '../../components/shared/Modal';
import api from '../../lib/api';
import { useToast } from '../../context/ToastProvider';

const WEEKDAYS = [
  { id: 'saturday', ar: 'السبت', en: 'Sat' },
  { id: 'sunday', ar: 'الأحد', en: 'Sun' },
  { id: 'monday', ar: 'الإثنين', en: 'Mon' },
  { id: 'tuesday', ar: 'الثلاثاء', en: 'Tue' },
  { id: 'wednesday', ar: 'الأربعاء', en: 'Wed' },
  { id: 'thursday', ar: 'الخميس', en: 'Thu' },
  { id: 'friday', ar: 'الجمعة', en: 'Fri' },
];

export default function TeacherRecurringSeriesModal({
  student,
  defaultTimezone = 'Africa/Cairo',
  onClose,
  onCreated,
  isRTL = true,
}) {
  const toast = useToast();
  const [daysOfWeek, setDaysOfWeek] = useState(['sunday', 'wednesday']);
  const [time, setTime] = useState('18:00');
  const [weeks, setWeeks] = useState(4);
  const [duration, setDuration] = useState(60);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const toggleDay = (id) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(id)) return prev.length > 1 ? prev.filter((d) => d !== id) : prev;
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!student || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.post(
        '/api/sessions/recurring-series',
        {
          studentId: student._id,
          daysOfWeek,
          time,
          weeks: Number(weeks),
          duration: Number(duration),
          timezone: defaultTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo',
          notes: notes.trim(),
        },
        { auth: true }
      );
      const count = Number(res?.createdCount || 0);
      const skipped = Array.isArray(res?.skippedConflicts) ? res.skippedConflicts.length : 0;
      toast.success(
        isRTL
          ? `تم تثبيت ${count} حصص أسبوعية لـ ${student.name}${skipped > 0 ? ` (تخطّى ${skipped} موعد متعارض)` : ''}`
          : `Scheduled ${count} weekly sessions for ${student.name}${skipped > 0 ? ` (${skipped} conflict(s) skipped)` : ''}`
      );
      onClose();
      onCreated?.();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذر إنشاء السلسلة الأسبوعية' : 'Failed to create weekly series'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(student)}
      onClose={onClose}
      title={isRTL ? `جدول أسبوعي ثابت — ${student?.name || ''}` : `Fixed Weekly Series — ${student?.name || ''}`}
      maxWidth="520px"
      disableClose={submitting}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs leading-relaxed text-[var(--wn-text-secondary)]">
          {isRTL
            ? 'اختر من يوم إلى 3 أيام أسبوعيًا؛ يتحقق النظام تلقائيًا من رصيد اشتراك الطالب، الإجازات، وعدم تعارض الحلقات.'
            : 'Pick 1–3 weekdays; the system checks subscription credits, vacations, and group circle overlaps automatically.'}
        </p>

        <div>
          <span className="block text-xs font-bold text-[var(--wn-heading)] mb-1.5">
            {isRTL ? 'أيام الأسبوع (1–3 أيام)' : 'Weekdays (1–3 days)'}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => {
              const active = daysOfWeek.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => toggleDay(d.id)}
                  className={`min-h-[36px] rounded-full border px-3 text-xs font-bold transition ${
                    active
                      ? 'bg-[var(--wn-emerald)] border-[var(--wn-emerald)] text-[var(--wn-text-inverse)]'
                      : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-heading)]'
                  }`}
                >
                  {isRTL ? d.ar : d.en}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="recurring-time" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'الوقت' : 'Time'}
            </label>
            <input
              id="recurring-time"
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="input-field w-full min-h-[40px] text-xs"
            />
          </div>
          <div>
            <label htmlFor="recurring-duration" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'المدة' : 'Duration'}
            </label>
            <select
              id="recurring-duration"
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
              className="input-field w-full min-h-[40px] text-xs"
            >
              <option value={30}>{isRTL ? '30 دقيقة' : '30 min'}</option>
              <option value={45}>{isRTL ? '45 دقيقة' : '45 min'}</option>
              <option value={60}>{isRTL ? '60 دقيقة' : '60 min'}</option>
            </select>
          </div>
          <div>
            <label htmlFor="recurring-weeks" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
              {isRTL ? 'عدد الأسابيع' : 'Weeks'}
            </label>
            <select
              id="recurring-weeks"
              value={weeks}
              onChange={(e) => setWeeks(Number(e.target.value))}
              className="input-field w-full min-h-[40px] text-xs"
            >
              <option value={2}>{isRTL ? 'أسبوعان' : '2 weeks'}</option>
              <option value={4}>{isRTL ? '4 أسابيع (شهر)' : '4 weeks (1 month)'}</option>
              <option value={6}>{isRTL ? '6 أسابيع' : '6 weeks'}</option>
              <option value={8}>{isRTL ? '8 أسابيع (شهران)' : '8 weeks (2 months)'}</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="recurring-notes" className="block text-xs font-bold text-[var(--wn-text-secondary)] mb-1">
            {isRTL ? 'ملاحظات الخطة (اختياري)' : 'Plan notes (optional)'}
          </label>
          <input
            id="recurring-notes"
            type="text"
            maxLength={300}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={isRTL ? 'مثال: خطة حفظ نصف وجه ومراجعة سورة سابقة…' : 'Optional weekly plan note…'}
            className="input-field w-full min-h-[40px] text-xs"
          />
        </div>

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="wn-btn wn-btn--secondary min-h-[42px] text-xs"
          >
            {isRTL ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="wn-btn wn-btn--primary min-h-[42px] text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <CalendarDays size={14} aria-hidden="true" />}
            <span>{isRTL ? 'تثبيت الجدول الأسبوعي' : 'Confirm Weekly Series'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
