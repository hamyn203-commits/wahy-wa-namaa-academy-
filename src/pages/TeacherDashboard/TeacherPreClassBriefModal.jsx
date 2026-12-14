import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  BookOpenCheck,
  Clock,
  Loader2,
  Sparkles,
  Video,
} from 'lucide-react';
import Modal from '../../components/shared/Modal';
import EmptyState from '../../components/shared/EmptyState';
import api from '../../lib/api';

export default function TeacherPreClassBriefModal({
  session,
  onClose,
  onEnterRoom,
  isRTL = true,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!session?._id) {
      setData(null);
      setError('');
      return undefined;
    }
    let active = true;
    setLoading(true);
    setError('');
    api
      .get(`/api/teachers/dashboard/sessions/${encodeURIComponent(session._id)}/pre-class-brief`, { auth: true })
      .then((res) => {
        if (active) setData(res || null);
      })
      .catch((err) => {
        if (active) setError(err?.message || (isRTL ? 'تعذر تحميل ملخص التحضير' : 'Failed to load brief'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?._id, isRTL]);

  const learners = data?.learners || [];

  return (
    <Modal
      isOpen={Boolean(session)}
      onClose={onClose}
      title={isRTL ? 'بطاقة التحضير الفوري للحصة' : 'Pre-Class Pedagogy Brief'}
      maxWidth="640px"
    >
      <div className="space-y-4">
        {loading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-sm text-[var(--wn-text-secondary)]">
            <Loader2 size={24} className="animate-spin text-[var(--wn-emerald)]" aria-hidden="true" />
            <span>{isRTL ? 'جاري تجميع آخر تسميع والورد المقترح ورادار المصحف…' : 'Preparing recitation brief…'}</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--wn-danger)]/35 bg-[var(--wn-danger-soft)] p-4 text-sm text-[var(--wn-text-danger)]"
          >
            {error}
          </div>
        ) : learners.length === 0 ? (
          <EmptyState
            icon={BookOpenCheck}
            title={isRTL ? 'لا توجد بيانات سابقة بعد' : 'No prior recitation history yet'}
            description={
              isRTL
                ? 'هذه أول حصة لهذا الطالب — ابدأ بتقييم مستوى التلاوة وتحديد نقطة الانطلاق.'
                : 'First session — assess recitation level and set a starting point.'
            }
          />
        ) : (
          <div className="space-y-4 max-h-[62vh] overflow-y-auto pe-1">
            {learners.map((entry) => {
              const { student, brief } = entry;
              const radar = brief?.tajweedRadar || {};
              const wird = brief?.suggestedWird || {};
              const staleSurahs = brief?.staleSurahs || [];
              const hw = brief?.homeworkSnapshot || {};

              return (
                <article
                  key={student._id}
                  className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BookOpenCheck size={17} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                      <strong className="text-sm font-extrabold text-[var(--wn-heading)]">
                        {student.name}
                        {student.isManagedChild ? (isRTL ? ' (طفل)' : ' (Child)') : ''}
                      </strong>
                    </div>
                    {brief?.churnRisk?.level && brief.churnRisk.level !== 'low' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--wn-danger-soft)] border border-[var(--wn-danger)]/30 px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-text-danger)]">
                        <AlertTriangle size={12} aria-hidden="true" />
                        {isRTL ? 'يحتاج متابعة' : 'Needs Follow-up'}
                      </span>
                    ) : null}
                  </div>

                  {brief?.lastRecitation?.surahRecited ? (
                    <div className="flex items-center gap-2 text-xs text-[var(--wn-heading)]">
                      <BookOpen size={14} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                      <span>
                        {isRTL ? 'آخر تسميع: ' : 'Last recited: '}
                        <strong>
                          {brief.lastRecitation.surahRecited}
                          {brief.lastRecitation.fromAyah && brief.lastRecitation.toAyah
                            ? ` (${brief.lastRecitation.fromAyah}–${brief.lastRecitation.toAyah})`
                            : ''}
                        </strong>
                      </span>
                    </div>
                  ) : null}

                  <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3 space-y-1.5 text-xs">
                    <div className="flex items-center gap-1.5 font-extrabold text-[var(--wn-gold)]">
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{isRTL ? 'الورد المقترح لحصة اليوم' : "Suggested Today's 3-Part Wird"}</span>
                    </div>
                    {wird.newHifz ? (
                      <p className="text-[var(--wn-heading)]">
                        • <strong>{isRTL ? 'جديد:' : 'New:'}</strong> {isRTL ? wird.newHifz.ar : wird.newHifz.en}
                      </p>
                    ) : null}
                    {wird.nearReview ? (
                      <p className="text-[var(--wn-text-secondary)]">
                        • <strong>{isRTL ? 'ربط قريب:' : 'Near:'}</strong> {isRTL ? wird.nearReview.ar : wird.nearReview.en}
                      </p>
                    ) : null}
                    {wird.farReview ? (
                      <p className="text-[var(--wn-text-secondary)]">
                        • <strong>{isRTL ? 'مراجعة بعيدة:' : 'Far:'}</strong> {isRTL ? wird.farReview.ar : wird.farReview.en}
                      </p>
                    ) : null}
                  </div>

                  {staleSurahs.length > 0 && (
                    <div className="rounded-xl border border-[var(--wn-gold)]/45 bg-[var(--wn-gold-soft)] p-3 space-y-1 text-xs">
                      <div className="flex items-center gap-1.5 font-bold text-[var(--wn-badge-gold-text)]">
                        <Clock size={13} aria-hidden="true" />
                        <span>{isRTL ? 'منبّه تفلّت الحفظ (تحتاج مراجعة):' : 'Spaced-Repetition Alert:'}</span>
                      </div>
                      {staleSurahs.slice(0, 3).map((item) => (
                        <p key={item.surahName} className="text-[var(--wn-heading)]">
                          • {item.surahName} — {isRTL ? `منذ ${item.daysSince} يومًا` : `${item.daysSince} days ago`}
                        </p>
                      ))}
                    </div>
                  )}

                  {Number(radar.totalNotes || 0) > 0 && (
                    <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-3 space-y-1.5 text-xs">
                      <div className="font-bold text-[var(--wn-emerald)]">
                        {isRTL
                          ? `رادار المصحف (${radar.openNotesCount || 0} تنبيه مفتوح)`
                          : `Mushaf Radar (${radar.openNotesCount || 0} open notes)`}
                      </div>
                      {radar.dominantWeakSpot ? (
                        <p className="text-[var(--wn-text-secondary)]">
                          {isRTL
                            ? `التركيز الأكبر: ${radar.dominantWeakSpot.ar} (${radar.dominantWeakSpot.pct}%)`
                            : `Top focus: ${radar.dominantWeakSpot.en} (${radar.dominantWeakSpot.pct}%)`}
                        </p>
                      ) : null}
                      {(radar.topOpenNotes || []).slice(0, 3).map((note) => (
                        <p key={note._id} className="text-[var(--wn-heading)]">
                          {note.type === 'tajweed' ? '🟢' : note.type === 'memorization' ? '🔴' : '🟡'}{' '}
                          {note.surahName || `#${note.surahNumber}`} ({note.ayahNumber})
                          {note.wordText ? ` «${note.wordText}»` : ''}
                          {note.note ? `: ${note.note}` : ''}
                        </p>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px] font-semibold text-[var(--wn-text-tertiary)]">
                    {isRTL
                      ? `الواجبات: ${hw.submittedCount || 0} مسلّم للمراجعة • ${hw.pendingCount || 0} قيد الانتظار`
                      : `Homework: ${hw.submittedCount || 0} submitted • ${hw.pendingCount || 0} pending`}
                  </p>
                </article>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[var(--wn-border)]">
          <button
            type="button"
            onClick={onClose}
            className="wn-btn wn-btn--secondary min-h-[42px] text-sm"
          >
            {isRTL ? 'إغلاق' : 'Close'}
          </button>
          {session && onEnterRoom && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEnterRoom(session);
              }}
              className="wn-btn wn-btn--primary min-h-[42px] text-sm inline-flex items-center gap-1.5"
            >
              <Video size={16} aria-hidden="true" />
              <span>{isRTL ? 'دخول غرفة الأكاديمية' : 'Enter Classroom'}</span>
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
