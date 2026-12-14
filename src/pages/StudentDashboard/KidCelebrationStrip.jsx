import { Headphones, Mic, Sparkles, Star, Trophy } from 'lucide-react';
import { StudentVoiceFeedbackPlayer } from '../../components/homework/VoiceFeedbackControls';

const COPY = {
  ar: {
    progressTitle: 'تقدمك نحو المستوى التالي',
    levelBadge: 'المستوى {level}',
    starsCount: '{points} نجمة',
    remainingStars: 'تبقّى {remaining} نجمة للمستوى القادم!',
    feedbackTitle: 'اسمع تشجيع شيخك',
    feedbackDesc: 'آخر رسالة صوتية من معلمك على واجبك:',
    feedbackEmpty: 'سجّل واجبك الصوتي القادم لتستمع إلى تشجيع شيخك هنا مباشرة!',
    recordNowBtn: 'سجّل واجبك الصوتي الآن',
    allBadgesBtn: 'لوحة أوسمتي',
  },
  en: {
    progressTitle: 'Progress to next level',
    levelBadge: 'Level {level}',
    starsCount: '{points} Stars',
    remainingStars: '{remaining} more stars to level up!',
    feedbackTitle: "Listen to your tutor's encouragement",
    feedbackDesc: 'Latest voice note from your tutor:',
    feedbackEmpty: 'Record your next voice homework to hear your tutor encourage you right here!',
    recordNowBtn: 'Record your voice homework now',
    allBadgesBtn: 'My badges',
  },
};

export default function KidCelebrationStrip({
  points = 0,
  level = 1,
  homework = [],
  locale = 'ar',
  isRTL = true,
  onOpenRecorder,
  onGoHomework,
  onGoAchievements,
}) {
  const copy = isRTL ? COPY.ar : COPY.en;
  const safePoints = Math.max(0, Number(points) || 0);
  const safeLevel = Math.max(1, Number(level) || 1);
  const stepSize = 100;
  const currentStepPoints = safePoints % stepSize;
  const progressPct = Math.min(100, Math.max(6, Math.round((currentStepPoints / stepSize) * 100)));
  const remaining = stepSize - currentStepPoints;

  const list = Array.isArray(homework) ? homework : [];
  const latestFeedbackTask = list.find((item) => item?.hasTeacherFeedbackAudio);
  const firstPendingTask = list.find((item) => item?.status === 'pending');

  return (
    <section className="rounded-2xl border-2 border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 shadow-sm flex flex-col justify-between gap-4">
      {/* Stars & Level progress strip */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)]">
              <Star size={18} aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-black text-[var(--wn-heading)]">{copy.progressTitle}</h3>
              <p className="text-[11px] font-semibold text-[var(--wn-text-secondary)]">
                {copy.remainingStars.replace('{remaining}', String(remaining))}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-xs font-black text-[var(--wn-badge-emerald-text)]">
              {copy.levelBadge.replace('{level}', String(safeLevel))}
            </span>
            <span className="rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-1 text-xs font-black text-[var(--wn-text-gold)]">
              {copy.starsCount.replace('{points}', String(safePoints))}
            </span>
          </div>
        </div>

        <div
          role="progressbar"
          aria-label={copy.progressTitle}
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-3 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)] border border-[var(--wn-border)]"
        >
          <div
            className="h-full rounded-full bg-[var(--wn-emerald)] transition-all"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Sheikh voice encouragement mini-card */}
      <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/55 p-3.5 space-y-2">
        <div className="flex items-center gap-2">
          <Headphones size={16} className="text-[var(--wn-badge-emerald-text)] shrink-0" aria-hidden="true" />
          <h4 className="text-sm font-black text-[var(--wn-heading)]">{copy.feedbackTitle}</h4>
        </div>
        {latestFeedbackTask ? (
          <div>
            <p className="text-xs font-semibold text-[var(--wn-text-secondary)]">
              {copy.feedbackDesc}{' '}
              <strong className="text-[var(--wn-heading)]">{latestFeedbackTask.title}</strong>
            </p>
            <StudentVoiceFeedbackPlayer
              taskId={latestFeedbackTask._id}
              duration={latestFeedbackTask.teacherFeedbackDuration || 0}
              locale={locale}
            />
          </div>
        ) : (
          <p className="text-xs leading-5 text-[var(--wn-text-secondary)]">
            <Sparkles size={13} className="inline me-1 text-[var(--wn-text-gold)]" aria-hidden="true" />
            {copy.feedbackEmpty}
          </p>
        )}
      </div>

      {/* Quick action */}
      {firstPendingTask ? (
        <button
          type="button"
          onClick={() => (onOpenRecorder ? onOpenRecorder(firstPendingTask) : onGoHomework?.())}
          className="min-h-[52px] w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-sm font-black text-[var(--wn-text-inverse)] shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
        >
          <Mic size={18} aria-hidden="true" />
          <span>{copy.recordNowBtn}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={onGoAchievements}
          className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-4 text-xs font-bold text-[var(--wn-heading)] hover:bg-[var(--wn-emerald-soft)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
        >
          <Trophy size={16} aria-hidden="true" />
          <span>{copy.allBadgesBtn}</span>
        </button>
      )}
    </section>
  );
}
