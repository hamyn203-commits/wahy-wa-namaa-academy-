import { useEffect, useState } from 'react';
import { BookmarkPlus, BookOpen, Calendar, CheckCircle2, Clock, Headphones, Loader2, MessageSquare, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import api from '../../lib/api';
import { useToast } from '../../context/ToastProvider';
import { resolveIntlLocale } from '../../lib/locale';
import { TeacherVoiceFeedbackRecorder } from '../../components/homework/VoiceFeedbackControls';
import EmptyState from '../../components/shared/EmptyState';

const WEB_FEEDBACK_PRESETS_AR = [
  'أحسنت بارك الله فيك، تلاوة متقنة ومخارج صافية 🌟',
  'ممتاز في الحفظ، راجع أحكام الغنة والمدود 🎙️',
  'يرجى إعادة التسجيل بصوت أوضح وببطء أكثر 🔄',
];
const WEB_FEEDBACK_PRESETS_EN = [
  'Excellent recitation and clear articulation! 🌟',
  'Great memorization — review Ghunnah & Madd lengths 🎙️',
  'Please re-record a bit slower and clearer 🔄',
];

function formatMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v ?? '')),
    String(template || '')
  );
}

export default function TeacherHomeworkPanel({
  tasks,
  submittedTasks,
  taskTypeLabel,
  homeworkAudio,
  playHomeworkSubmission,
  taskReview,
  setTaskReview,
  taskFeedbackAudio,
  setTaskFeedbackAudio,
  reviewingTaskId,
  reviewTask,
  onOpenNewTask,
  onMessageStudent,
  locale,
  t,
}) {
  const tp = t?.teacherPortal || {};
  const hw = tp.homework || {};
  const intlLocale = resolveIntlLocale(locale);
  const toast = useToast();
  const isAr = locale === 'ar';
  const presets = isAr ? WEB_FEEDBACK_PRESETS_AR : WEB_FEEDBACK_PRESETS_EN;

  const [analyzingId, setAnalyzingId] = useState('');
  const [snippets, setSnippets] = useState([]);
  const [savingSnippetFor, setSavingSnippetFor] = useState('');

  useEffect(() => {
    let active = true;
    api
      .get('/api/teachers/dashboard/feedback-snippets', { auth: true })
      .then((res) => {
        if (active && Array.isArray(res?.snippets)) setSnippets(res.snippets);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const analyzeHomeworkAudio = async (task) => {
    if (analyzingId) return;
    setAnalyzingId(task._id);
    try {
      const res = await api.post(
        '/api/ai/homework-recitation-analyze',
        { taskId: task._id, locale },
        { auth: true }
      );
      if (res?.suggestedFeedback) {
        setTaskReview((current) => ({
          ...current,
          [task._id]: current[task._id] ? `${current[task._id]}\n${res.suggestedFeedback}` : res.suggestedFeedback,
        }));
        toast.success(isAr ? 'تم تحليل تلاوة الطالب وإدراج الملاحظات المقترحة' : 'AI recitation analysis inserted');
      }
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر تحليل التسجيل الصوتي' : 'Failed to analyze recitation'));
    } finally {
      setAnalyzingId('');
    }
  };

  const saveSnippetFromTask = async (taskId) => {
    const text = String(taskReview[taskId] || '').trim();
    if (!text || savingSnippetFor) return;
    setSavingSnippetFor(taskId);
    try {
      const res = await api.post(
        '/api/teachers/dashboard/feedback-snippets',
        { title: text.slice(0, 34), text, category: 'tajweed' },
        { auth: true }
      );
      if (Array.isArray(res?.snippets)) setSnippets(res.snippets);
      toast.success(isAr ? 'تم حفظ الملاحظة في مكتبتك الجاهزة' : 'Saved to your snippet library');
    } catch (err) {
      toast.error(err?.message || (isAr ? 'تعذر حفظ الملاحظة' : 'Failed to save snippet'));
    } finally {
      setSavingSnippetFor('');
    }
  };

  const removeSnippet = async (snippetId) => {
    try {
      const res = await api.delete(`/api/teachers/dashboard/feedback-snippets/${encodeURIComponent(snippetId)}`, { auth: true });
      if (Array.isArray(res?.snippets)) setSnippets(res.snippets);
    } catch {
      // Ignore transient delete error
    }
  };

  return (
    <div className="wn-teacher-homework">
      <div className="wn-teacher-homework__intro">
        <div>
          <span>{hw.eyebrow || 'متابعة الواجبات'}</span>
          <h3>{hw.title || 'الواجبات والتسجيلات الصوتية'}</h3>
          <p>{hw.subtitle || 'استمع لتسليم الطالب، اكتب ملاحظتك، ثم اعتمد الواجب أو اطلب إعادة التسجيل.'}</p>
        </div>
        <div className="wn-teacher-homework__actions">
          {submittedTasks.length > 0 ? (
            <b>{formatMsg(hw.needsReviewCount || '{count} تحتاج مراجعة', { count: submittedTasks.length })}</b>
          ) : null}
          <button
            type="button"
            onClick={onOpenNewTask}
            className="wn-teacher-primary-action min-h-[44px]"
          >
            <Plus size={16} aria-hidden="true" /> {hw.newTaskBtn || 'واجب جديد'}
          </button>
        </div>
      </div>

      {tasks.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={hw.emptyTitle || 'لا توجد واجبات بعد'}
          description={hw.emptyDesc || 'أنشئ واجبًا لطالب نشط ليظهر هنا.'}
        />
      ) : (
        <div className="wn-teacher-homework-list">
          {tasks.map((task) => {
            const isLoadingAudio = homeworkAudio.loading && homeworkAudio.taskId === task._id;
            const isReviewing = reviewingTaskId === task._id;
            const feedbackId = `task-feedback-${task._id}`;

            return (
              <article key={task._id} className={'wn-teacher-homework-card is-' + task.status}>
                <div className="wn-teacher-homework-card__top">
                  <span className="wn-teacher-homework-card__icon"><BookOpen size={18} aria-hidden="true" /></span>
                  <div>
                    <span>{taskTypeLabel(task.type)}</span>
                    <h4>{task.title}</h4>
                    <p>{task.student?.name || tp.requests?.studentFallback || 'طالب'}</p>
                    {task.circle?.name ? (
                      <small className="block text-xs text-[var(--wn-badge-emerald-text)] font-semibold">
                        {task.circle.name}
                      </small>
                    ) : null}
                  </div>
                  <span className="wn-teacher-homework-status">
                    {task.status === 'done'
                      ? (hw.statusDone || 'معتمد')
                      : task.status === 'submitted'
                        ? (hw.statusSubmitted || 'جاهز للمراجعة')
                        : (hw.statusPending || 'بانتظار الطالب')}
                  </span>
                </div>

                {onMessageStudent && task.student?._id ? (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => onMessageStudent(task.student._id)}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <MessageSquare size={14} aria-hidden="true" />
                      <span>{locale === 'ar' ? 'مراسلة الطالب' : 'Message Student'}</span>
                    </button>
                  </div>
                ) : null}

                {task.description ? <p className="wn-teacher-homework-card__description">{task.description}</p> : null}

                <div className="wn-teacher-homework-card__meta">
                  <span>
                    <Calendar size={14} aria-hidden="true" />{' '}
                    {task.dueDate ? new Date(task.dueDate).toLocaleDateString(intlLocale) : (hw.noDueDate || 'بدون موعد')}
                  </span>
                  <span>
                    <Clock size={14} aria-hidden="true" />{' '}
                    {formatMsg(hw.createdAt || 'أُنشئ {date}', {
                      date: new Date(task.createdAt).toLocaleDateString(intlLocale),
                    })}
                  </span>
                </div>

                {task.status === 'submitted' && (
                  <div className="wn-teacher-homework-review">
                    <div className="wn-teacher-homework-audio">
                      <button
                        type="button"
                        onClick={() => playHomeworkSubmission(task)}
                        disabled={isLoadingAudio}
                        className="min-h-[44px] inline-flex items-center gap-2"
                      >
                        {isLoadingAudio ? (
                          <Loader2 size={17} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Headphones size={17} aria-hidden="true" />
                        )}
                        <span>{isLoadingAudio ? (hw.loadingAudio || 'جاري التحميل…') : (hw.listenSubmission || 'استماع لتسجيل الطالب')}</span>
                      </button>
                      {task.submissionFile && (
                        <button
                          type="button"
                          onClick={() => analyzeHomeworkAudio(task)}
                          disabled={Boolean(analyzingId)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-gold)]/55 bg-[var(--wn-gold-soft)] px-3 py-1.5 text-xs font-bold text-[var(--wn-badge-gold-text)] hover:opacity-90 disabled:opacity-50"
                        >
                          {analyzingId === task._id ? (
                            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <Sparkles size={15} aria-hidden="true" />
                          )}
                          <span>
                            {analyzingId === task._id
                              ? (isAr ? 'جاري التحليل…' : 'Analyzing…')
                              : (isAr ? 'تحليل التلاوة بالذكاء الاصطناعي' : 'AI Recitation Analysis')}
                          </span>
                        </button>
                      )}
                      {homeworkAudio.taskId === task._id && homeworkAudio.url ? (
                        <audio src={homeworkAudio.url} controls preload="metadata" />
                      ) : null}
                    </div>

                    {/* Wave 10B: Saved Teacher Snippets + Quick Feedback Presets */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {snippets.map((snip) => (
                        <span
                          key={snip._id}
                          className="inline-flex items-center gap-1 rounded-full border border-[var(--wn-gold)]/50 bg-[var(--wn-gold-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-badge-gold-text)]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setTaskReview((cur) => ({
                                ...cur,
                                [task._id]: cur[task._id] ? `${cur[task._id]} ${snip.text}` : snip.text,
                              }))
                            }
                          >
                            ★ {snip.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSnippet(snip._id)}
                            aria-label={isAr ? 'حذف الملاحظة' : 'Delete snippet'}
                            className="opacity-70 hover:opacity-100"
                          >
                            <X size={11} aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                      {presets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            setTaskReview((cur) => ({
                              ...cur,
                              [task._id]: cur[task._id] ? `${cur[task._id]} ${preset}` : preset,
                            }))
                          }
                          className="rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--wn-badge-emerald-text)] hover:opacity-90"
                        >
                          + {preset.slice(0, 32)}…
                        </button>
                      ))}
                    </div>

                    <label htmlFor={feedbackId} className="sr-only">
                      {hw.feedbackPlaceholder || 'ملاحظة للطالب'}
                    </label>
                    <textarea
                      id={feedbackId}
                      rows={2}
                      className="input-field w-full"
                      placeholder={hw.feedbackPlaceholder || 'ملاحظة للطالب — مثال: ممتاز، راجع أحكام النون الساكنة في الآية 6'}
                      value={taskReview[task._id] || ''}
                      onChange={(event) => setTaskReview((current) => ({ ...current, [task._id]: event.target.value }))}
                    />

                    {String(taskReview[task._id] || '').trim().length >= 6 && (
                      <button
                        type="button"
                        disabled={Boolean(savingSnippetFor)}
                        onClick={() => saveSnippetFromTask(task._id)}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-emerald)] hover:underline disabled:opacity-50"
                      >
                        <BookmarkPlus size={14} aria-hidden="true" />
                        <span>{isAr ? 'حفظ هذه الملاحظة في مكتبتي الجاهزة' : 'Save to My Snippet Library'}</span>
                      </button>
                    )}

                    <TeacherVoiceFeedbackRecorder
                      value={taskFeedbackAudio[task._id] || null}
                      onChange={(val) => setTaskFeedbackAudio((current) => ({ ...current, [task._id]: val }))}
                      disabled={isReviewing}
                    />

                    <div className="wn-teacher-homework-review__actions">
                      <button
                        type="button"
                        disabled={isReviewing}
                        onClick={() => reviewTask(task, 'approve')}
                        className="is-approve min-h-[44px] inline-flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        {isReviewing ? (
                          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 size={16} aria-hidden="true" />
                        )}
                        <span>{isReviewing ? (hw.savingBtn || 'جاري الحفظ…') : (hw.approveBtn || 'اعتماد الواجب')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isReviewing}
                        onClick={() => reviewTask(task, 'request-revision')}
                        className="is-revision min-h-[44px] inline-flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        {isReviewing ? (
                          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <RotateCcw size={16} aria-hidden="true" />
                        )}
                        <span>{hw.requestRevisionBtn || 'يحتاج إعادة'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {task.teacherFeedback ? (
                  <div className="wn-teacher-homework-feedback">
                    <MessageSquare size={15} aria-hidden="true" />
                    <div>
                      <strong>{hw.yourNote || 'ملاحظتك'}</strong>
                      <p>{task.teacherFeedback}</p>
                    </div>
                  </div>
                ) : null}
                {task.hasTeacherFeedbackAudio ? (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                    <Headphones size={13} aria-hidden="true" /> {hw.voiceFeedbackAttached || 'مرفق توجيه صوتي للطالب'}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
