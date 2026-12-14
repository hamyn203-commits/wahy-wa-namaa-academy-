import { useEffect, useState } from 'react';
import { Award, BookOpen, CheckCircle2, Flag } from 'lucide-react';
import api from '../../lib/api';

const JUZ_LIST = Array.from({ length: 30 }, (_, idx) => idx + 1);

/**
 * Displays the student's 30-Juz Khatmah Mastery Grid and Teacher Mushaf Notes
 * synced directly from `GET /api/mushaf-progress/my` (student) or
 * `GET /api/mushaf-progress/student/:studentId` (guardian/teacher).
 */
export default function MushafKhatmahBoardCard({ studentId = null, studentName = '', locale = 'ar' }) {
  const isAr = String(locale || 'ar').toLowerCase().startsWith('ar');
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    let active = true;
    const endpoint = studentId
      ? `/api/mushaf-progress/student/${encodeURIComponent(studentId)}`
      : '/api/mushaf-progress/my';

    setLoading(true);
    api
      .get(endpoint, { auth: true })
      .then((res) => {
        if (active && res) setProgress(res);
      })
      .catch(() => {
        if (active) setProgress(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 animate-pulse space-y-3">
        <div className="h-4 w-48 rounded bg-[var(--wn-surface-soft)]" />
        <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5">
          {JUZ_LIST.slice(0, 10).map((n) => (
            <div key={n} className="h-9 rounded-lg bg-[var(--wn-surface-soft)]" />
          ))}
        </div>
      </div>
    );
  }

  if (!progress) return null;

  const juzMap = new Map(
    (Array.isArray(progress.khatmahJuz) ? progress.khatmahJuz : []).map((item) => [
      Number(item.juzNumber),
      item,
    ])
  );
  const annotations = Array.isArray(progress.annotations) ? progress.annotations : [];
  const openAnnotations = annotations.filter((a) => !a.resolved).slice(0, 6);
  const resolvedCount = annotations.filter((a) => a.resolved).length;

  let masteredCount = 0;
  let memorizedCount = 0;
  let inProgressCount = 0;
  for (const j of juzMap.values()) {
    if (j.status === 'mastered') masteredCount += 1;
    else if (j.status === 'memorized') memorizedCount += 1;
    else if (j.status === 'in_progress') inProgressCount += 1;
  }
  const completedJuz = masteredCount + memorizedCount;
  const pct = Math.round((completedJuz / 30) * 100);

  const juzStyle = (status) => {
    if (status === 'mastered') {
      return 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-gold)]';
    }
    if (status === 'memorized') {
      return 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border-[var(--wn-border-mint)]';
    }
    if (status === 'in_progress') {
      return 'bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)] border-[var(--wn-border-strong)]';
    }
    return 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-tertiary)] border-[var(--wn-border)]';
  };

  const typeBadge = (type) => {
    if (type === 'memorization') {
      return {
        label: isAr ? 'حفظ' : 'Hifz',
        cls: 'bg-[var(--wn-danger-soft)] text-[var(--wn-text-danger)]',
      };
    }
    if (type === 'tajweed') {
      return {
        label: isAr ? 'تجويد' : 'Tajweed',
        cls: 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]',
      };
    }
    return {
      label: isAr ? 'تشكيل' : 'Tashkeel',
      cls: 'bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)]',
    };
  };

  return (
    <section className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald)]">
            <BookOpen size={18} aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-[var(--wn-heading)]">
              {isAr
                ? `خريطة الختمة ومصحف التصحيح${studentName ? ` — ${studentName}` : ''}`
                : `30-Juz Khatmah & Mushaf Board${studentName ? ` — ${studentName}` : ''}`}
            </h3>
            <p className="text-xs text-[var(--wn-text-secondary)]">
              {isAr
                ? `${masteredCount} جزء متقن • ${memorizedCount} محفوظ • ${inProgressCount} قيد الحفظ`
                : `${masteredCount} mastered • ${memorizedCount} memorized • ${inProgressCount} in progress`}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-text-gold)]">
          <Award size={14} aria-hidden="true" />
          <span>{completedJuz} / 30 ({pct}%)</span>
        </span>
      </div>

      {/* 30-Juz Visual Progress Bar */}
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-soft)]">
        <div
          className="h-full rounded-full bg-[var(--wn-emerald)] transition-all"
          style={{ width: `${Math.max(pct, completedJuz > 0 ? 4 : 0)}%` }}
        />
      </div>

      {/* 30-Juz Grid */}
      <div className="grid grid-cols-6 sm:grid-cols-10 gap-1.5">
        {JUZ_LIST.map((num) => {
          const item = juzMap.get(num);
          const status = item?.status || 'not_started';
          return (
            <div
              key={num}
              title={
                isAr
                  ? `الجزء ${num} — ${status === 'mastered' ? 'متقن' : status === 'memorized' ? 'محفوظ' : status === 'in_progress' ? 'جاري' : 'لم يبدأ'}`
                  : `Juz ${num} — ${status}`
              }
              className={`rounded-lg border px-1.5 py-2 text-center text-xs font-extrabold ${juzStyle(status)}`}
            >
              <span>{num}</span>
              {status === 'mastered' ? <span className="ms-0.5">★</span> : null}
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-[var(--wn-text-secondary)]">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-[var(--wn-emerald)]" />
          {isAr ? 'متقن ★' : 'Mastered ★'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)]" />
          {isAr ? 'محفوظ' : 'Memorized'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm bg-[var(--wn-gold-soft)] border border-[var(--wn-border-strong)]" />
          {isAr ? 'قيد الحفظ' : 'In progress'}
        </span>
        {resolvedCount > 0 && (
          <span className="inline-flex items-center gap-1 text-[var(--wn-badge-emerald-text)] ms-auto">
            <CheckCircle2 size={13} aria-hidden="true" />
            {isAr ? `${resolvedCount} ملاحظة تم إتقانها` : `${resolvedCount} notes mastered`}
          </span>
        )}
      </div>

      {/* Latest Open Teacher Mushaf Notes */}
      {openAnnotations.length > 0 && (
        <div className="space-y-2 border-t border-[var(--wn-border)] pt-3">
          <p className="text-xs font-extrabold text-[var(--wn-heading)] flex items-center gap-1.5">
            <Flag size={13} className="text-[var(--wn-danger)]" aria-hidden="true" />
            <span>
              {isAr
                ? `ملاحظات المعلم الحالية للمراجعة (${openAnnotations.length})`
                : `Active Teacher Notes to Review (${openAnnotations.length})`}
            </span>
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            {openAnnotations.map((note) => {
              const badge = typeBadge(note.type);
              return (
                <div
                  key={note._id || `${note.surahNumber}_${note.ayahNumber}_${note.wordText}`}
                  className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--wn-heading)]">
                      {note.surahName || (isAr ? `سورة #${note.surahNumber}` : `Surah #${note.surahNumber}`)} •{' '}
                      {isAr ? `آية ${note.ayahNumber}` : `Ayah ${note.ayahNumber}`}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </div>
                  {note.wordText ? (
                    <p className="font-bold text-[var(--wn-emerald)]">«{note.wordText}»</p>
                  ) : null}
                  {note.note ? (
                    <p className="text-[var(--wn-text-secondary)]">{note.note}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
