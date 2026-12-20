import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Trophy, Play, Eye, RotateCcw, Clock, CheckCircle2, Sparkles, Zap } from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  CLASSROOM_GAME_MODES,
  createBankRoundPayload,
  createPageRoundPayload,
} from './classroomGamesData';
import { fmtTpl } from './classroomQuranContent';
import {
  classroomActionErrorMessage,
  normalizeClassroomActionError,
} from './classroomActionError';

/**
 * Live Quran Challenge Arena (6 game modes + open-page instant challenge).
 * UI chrome localized across all 9 locales while preserving Arabic Quranic verses.
 */
export default function LiveQuranGameArena({
  isTeacher = false,
  isObserver = false,
  currentUserId = '',
  activeGame,
  engagement,
  currentPageData = null,
  onLaunchGame,
  onRevealGame,
  onResetGame,
  onSubmitAnswer,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const g = t.live?.gameArena || {};
  const roomLabels = useMemo(() => t.live?.room || {}, [t]);
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');

  const [selectedMode, setSelectedMode] = useState('ayah_puzzle');
  const [selectedTier, setSelectedTier] = useState('all');
  const [durationSec, setDurationSec] = useState(25);
  const [pickedWords, setPickedWords] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [localResult, setLocalResult] = useState(null);
  const [submitError, setSubmitError] = useState('');
  const [failedOption, setFailedOption] = useState(null);
  const [hostAction, setHostAction] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const runHostActionRef = useRef(null);

  const roundId = activeGame?.roundId || '';
  const status = activeGame?.status || 'idle';

  useEffect(() => {
    setPickedWords([]);
    setLocalResult(null);
    setSubmitError('');
    setFailedOption(null);
    setHostAction(null);
  }, [roundId]);

  const runHostAction = useCallback(
    async (kind, run) => {
      if (!isTeacher) return { ok: false, error: null };
      setHostAction({ pending: true, kind, message: '', error: null, retry: null });
      try {
        const result = await run();
        if (result && result.ok === false) {
          const info = normalizeClassroomActionError(
            result.error || {},
            'Could not save the game action.'
          );
          const message = classroomActionErrorMessage(
            info,
            roomLabels,
            roomLabels.actionFailed || 'Could not save the game action.'
          );
          // Launch/reset/reveal are relative operations: never auto-replay after
          // a conflict reconciliation or an ambiguous network failure.
          const canRetry = info.autoRetryable !== false && !info.statusUnknown;
          setHostAction({
            pending: false,
            kind,
            message,
            error: info,
            retry: canRetry ? () => runHostActionRef.current?.(kind, run) : null,
          });
          return result;
        }
        setHostAction(null);
        return result || { ok: true };
      } catch (error) {
        const info = normalizeClassroomActionError(error, 'Could not save the game action.');
        const message = classroomActionErrorMessage(
          info,
          roomLabels,
          roomLabels.actionFailed || 'Could not save the game action.'
        );
        const canRetry = info.autoRetryable !== false && !info.statusUnknown;
        setHostAction({
          pending: false,
          kind,
          message,
          error: info,
          retry: canRetry ? () => runHostActionRef.current?.(kind, run) : null,
        });
        return { ok: false, error: info };
      }
    },
    [isTeacher, roomLabels]
  );

  useEffect(() => {
    runHostActionRef.current = runHostAction;
  }, [runHostAction]);

  useEffect(() => {
    if (status !== 'active' || !activeGame?.startedAt) {
      setSecondsLeft(0);
      return undefined;
    }
    const updateRemaining = () => {
      const elapsed = Math.floor((Date.now() - activeGame.startedAt) / 1000);
      const rem = Math.max(0, (activeGame.durationSec || 25) - elapsed);
      setSecondsLeft(rem);
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 500);
    return () => clearInterval(timer);
  }, [status, activeGame?.startedAt, activeGame?.durationSec]);

  const submissions = Array.isArray(activeGame?.submissions) ? activeGame.submissions : [];
  const mySubmission = submissions.find((s) => String(s.studentId) === String(currentUserId)) || null;
  const isTimeExpired = status === 'active' && Boolean(activeGame?.startedAt) && secondsLeft <= 0;

  const launchFromBank = useCallback(
    (modeId) => {
      if (!isTeacher || !onLaunchGame) return;
      return runHostAction('launch', () => onLaunchGame(createBankRoundPayload(modeId, selectedTier, durationSec)));
    },
    [isTeacher, onLaunchGame, selectedTier, durationSec, runHostAction]
  );

  const launchFromCurrentPage = useCallback(
    (modeId = 'ayah_puzzle') => {
      if (!isTeacher || !onLaunchGame) return;
      const payload = createPageRoundPayload({ currentPageData, modeId, durationSec });
      if (payload) return runHostAction('launch', () => onLaunchGame(payload));
    },
    [isTeacher, onLaunchGame, currentPageData, durationSec, runHostAction]
  );

  const handleOptionSelect = async (optionValue) => {
    if (isTeacher || isObserver || submitting || mySubmission || status !== 'active' || isTimeExpired) return;
    setSubmitting(true);
    setSubmitError('');
    setFailedOption(null);
    try {
      const result = await onSubmitAnswer?.(optionValue);
      if (!result) {
        throw Object.assign(new Error(g.submitExpiredError || 'Could not submit answer.'), {
          status: 502,
          code: 'UNCONFIRMED_GAME_SUBMISSION',
        });
      }
      setLocalResult(result);
    } catch (err) {
      const info = normalizeClassroomActionError(err, g.submitExpiredError || 'Could not submit answer.');
      setSubmitError(
        classroomActionErrorMessage(
          info,
          roomLabels,
          g.submitExpiredError || 'Could not submit answer — round time may have expired.'
        )
      );
      setFailedOption(info.autoRetryable === false ? null : optionValue);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleWordIndex = (idx) => {
    if (isTeacher || isObserver || mySubmission || status !== 'active' || isTimeExpired) return;
    setPickedWords((prev) => (prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]));
  };

  const handleSubmitPuzzle = async () => {
    if (!activeGame?.words?.length || pickedWords.length === 0) return;
    const composed = pickedWords.map((i) => activeGame.words[i]).join(' ');
    await handleOptionSelect(composed);
  };

  const totalStars = engagement?.totalStars || 0;
  const hostBusy = Boolean(hostAction?.pending);
  const activeModeMeta = CLASSROOM_GAME_MODES.find((m) => m.id === activeGame?.mode);
  const activeModeLabel =
    g.modes?.[activeGame?.mode]?.label || activeModeMeta?.labelEn || g.challengeBadgeFallback || 'Quran Challenge';

  return (
    <div className="w-full h-full flex flex-col gap-4 overflow-y-auto p-3 md:p-5 text-[var(--wn-text-primary)]" dir={resolvedDir}>
      {/* Arena header & star counter */}
      <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] flex items-center justify-center text-lg sm:text-xl font-bold shrink-0">
            🎮
          </div>
          <div className="min-w-0">
            <h3 className="font-bold text-sm sm:text-base text-[var(--wn-heading)] truncate">
              {g.title || t.live?.room?.gamesTab || 'Live Quran Challenge Arena'}
            </h3>
            <p className="hidden sm:block text-xs text-[var(--wn-text-secondary)]">
              {g.subtitle || 'Music-free interactive challenges to reinforce Hifz, Tajweed, and Mutashabihat'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3.5 py-2 rounded-xl bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] text-xs font-bold inline-flex items-center gap-1.5 border border-[var(--wn-gold)]">
            <Trophy size={15} aria-hidden="true" />
            <span>{fmtTpl(g.sessionStars || 'Session stars: {count} ⭐', { count: totalStars })}</span>
          </span>
          {isTeacher && status !== 'idle' && (
            <button
              type="button"
              disabled={hostBusy}
              onClick={() => runHostAction('reset', onResetGame)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>{g.newChallengeBtn || 'New challenge'}</span>
            </button>
          )}
        </div>
      </div>

      {/* US-008 host actions: sending state, truthful error, and in-place retry */}
      {isTeacher && hostAction && (
        <div
          role={hostAction.pending ? 'status' : 'alert'}
          aria-live={hostAction.pending ? 'polite' : 'assertive'}
          data-testid="game-host-feedback"
          className={`rounded-xl border px-3 py-2 text-xs font-bold flex flex-wrap items-center gap-2 ${
            hostAction.pending
              ? 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'
              : 'border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)]'
          }`}
        >
          {hostAction.pending ? (
            <span>{roomLabels.actionSending || 'Saving…'}</span>
          ) : (
            <>
              <span>{hostAction.message}</span>
              {hostAction.retry && (
                <button
                  type="button"
                  onClick={() => hostAction.retry?.()}
                  disabled={hostBusy}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer disabled:opacity-50"
                >
                  {t.common?.retry || 'Retry'}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Host launcher when idle */}
      {status === 'idle' && isTeacher && (
        <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3 sm:p-5 space-y-3 sm:space-y-5 shadow-sm">
          {currentPageData?.verses?.length > 0 && (
            <div className="p-3 sm:p-4 rounded-2xl bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] flex flex-wrap items-center justify-between gap-2.5">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
                  <Zap size={14} aria-hidden="true" />
                  <span>
                    {fmtTpl(
                      g.pageGeneratorTitle || 'Instant smart challenge from open Mushaf page ({surah})!',
                      { surah: currentPageData.surahName }
                    )}
                  </span>
                </div>
                <p className="hidden sm:block text-xs text-[var(--wn-text-secondary)]">
                  {g.pageGeneratorDesc || 'Quiz learners directly on the verses currently open before you:'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={hostBusy}
                  onClick={() => launchFromCurrentPage('ayah_puzzle')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {g.pageOrderBtn || '🧩 Order verse from this page'}
                </button>
                <button
                  type="button"
                  disabled={hostBusy}
                  onClick={() => launchFromCurrentPage('missing_word')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--wn-surface)] border border-[var(--wn-emerald)] text-[var(--wn-heading)] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {g.pageMissingWordBtn || '🎯 Complete word from this page'}
                </button>
                {currentPageData.verses.length >= 2 && (
                  <button
                    type="button"
                    disabled={hostBusy}
                    onClick={() => launchFromCurrentPage('next_ayah')}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[var(--wn-surface)] border border-[var(--wn-emerald)] text-[var(--wn-heading)] text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {g.pageNextAyahBtn || '🔗 What is the next verse?'}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {g.levelLabel || 'Level:'}
              </span>
              {[
                { id: 'all', label: g.tierAll || 'All levels' },
                { id: 'beginner', label: g.tierBeginner || 'Beginner (Juz Amma)' },
                { id: 'intermediate', label: g.tierIntermediate || 'Intermediate (Tabarak)' },
                { id: 'advanced', label: g.tierAdvanced || 'Advanced (Long Surahs)' },
              ].map((tOpt) => (
                <button
                  key={tOpt.id}
                  type="button"
                  onClick={() => setSelectedTier(tOpt.id)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    selectedTier === tOpt.id
                      ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] border-[var(--wn-emerald)]'
                      : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                  }`}
                >
                  {tOpt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {g.timerLabel || 'Timer:'}
              </span>
              {[15, 25, 40].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDurationSec(sec)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    durationSec === sec
                      ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border-[var(--wn-gold)]'
                      : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                  }`}
                >
                  {fmtTpl(g.secondsPreset || '{s}s', { s: sec })}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
            {CLASSROOM_GAME_MODES.map((m) => {
              const modeLabel = g.modes?.[m.id]?.label || m.labelEn;
              const modeDesc = g.modes?.[m.id]?.desc || m.labelEn;
              return (
                <article
                  key={m.id}
                  onClick={() => setSelectedMode(m.id)}
                  className={`p-3 sm:p-4 rounded-2xl border text-start transition flex flex-col justify-between gap-2.5 ${
                    selectedMode === m.id
                      ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]'
                      : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)]'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="text-base sm:text-lg font-bold text-[var(--wn-heading)] flex items-center gap-2">
                      <span>{m.icon}</span>
                      <span>{modeLabel}</span>
                    </div>
                    <p className="text-xs text-[var(--wn-text-secondary)]">{modeDesc}</p>
                  </div>
                  <button
                    type="button"
                    disabled={hostBusy}
                    onClick={() => {
                      setSelectedMode(m.id);
                      launchFromBank(m.id);
                    }}
                    className="min-h-[40px] sm:min-h-[44px] w-full rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Play size={14} aria-hidden="true" />
                    <span>{g.launchRoundBtn || 'Launch round now'}</span>
                  </button>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Learner waiting screen */}
      {status === 'idle' && !isTeacher && (
        <div className="flex-1 rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-8 flex flex-col items-center justify-center text-center gap-3">
          <Sparkles size={42} className="text-[var(--wn-text-gold)]" aria-hidden="true" />
          <h4 className="text-lg font-bold text-[var(--wn-heading)]">
            {g.studentIdleTitle || 'Get ready for the live Quran challenge!'}
          </h4>
          <p className="text-sm text-[var(--wn-text-secondary)] max-w-md">
            {g.studentIdleDesc ||
              'Your tutor will launch an interactive round (verse order, missing word, Tajweed hunter, or Mutashabihat sprint) and it will appear here immediately.'}
          </p>
        </div>
      )}

      {/* Active or revealed round */}
      {status !== 'idle' && (
        <div className="rounded-2xl border-2 border-[var(--wn-gold)] bg-[var(--wn-surface)] p-4 md:p-6 space-y-5 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wn-border)] pb-3">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]">
                {activeModeLabel}
              </span>
              {activeGame.surahName && (
                <span className="text-xs font-bold text-[var(--wn-text-secondary)]">
                  {activeGame.surahName}{' '}
                  {activeGame.ayahNumber
                    ? `• ${fmtTpl(g.ayahNumberLabel || 'Ayah {num}', { num: activeGame.ayahNumber })}`
                    : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {status === 'active' ? (
                <span className="px-3 py-1.5 rounded-xl bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] font-mono font-bold text-sm inline-flex items-center gap-1.5">
                  <Clock size={15} aria-hidden="true" />
                  <span>{secondsLeft}s</span>
                </span>
              ) : (
                <span className="px-3 py-1.5 rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] font-bold text-xs inline-flex items-center gap-1">
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>{g.answerRevealedBadge || 'Answer revealed'}</span>
                </span>
              )}

              {isTeacher && status === 'active' && (
                <button
                  type="button"
                  disabled={hostBusy}
                  onClick={() => runHostAction('reveal', onRevealGame)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Eye size={15} aria-hidden="true" />
                  <span>{g.revealAnswerBtn || 'Reveal answer & results'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Prompt */}
          <div className="p-5 rounded-2xl bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] text-center" dir="rtl">
            <p className="text-xl md:text-2xl font-serif font-bold leading-loose text-[var(--wn-heading)]">
              {activeGame.prompt}
            </p>
          </div>

          {/* Ayah word-ordering puzzle */}
          {activeGame.mode === 'ayah_puzzle' && Array.isArray(activeGame.words) && activeGame.words.length > 0 && (
            <div className="space-y-4">
              {!isTeacher && !isObserver && (
                <div
                  className="min-h-[60px] p-3 rounded-xl border-2 border-dashed border-[var(--wn-border-strong)] bg-[var(--wn-surface-soft)] flex flex-wrap items-center justify-center gap-2"
                  dir="rtl"
                >
                  {pickedWords.length === 0 ? (
                    <span className="text-xs text-[var(--wn-text-tertiary)]" dir={resolvedDir}>
                      {g.puzzleTapHint || 'Tap the words below in the right Quranic order…'}
                    </span>
                  ) : (
                    pickedWords.map((wIdx, pos) => (
                      <button
                        key={`${wIdx}-${pos}`}
                        type="button"
                        disabled={Boolean(mySubmission) || status !== 'active' || isTimeExpired}
                        onClick={() => handleToggleWordIndex(wIdx)}
                        className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[var(--wn-emerald)] text-[var(--wn-white)] font-serif text-lg font-bold cursor-pointer"
                      >
                        {activeGame.words[wIdx]}
                      </button>
                    ))
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2.5" dir="rtl">
                {activeGame.words.map((word, idx) => {
                  const chosen = pickedWords.includes(idx);
                  return (
                    <button
                      key={`${word}-${idx}`}
                      type="button"
                      disabled={isTeacher || isObserver || Boolean(mySubmission) || status !== 'active' || isTimeExpired}
                      onClick={() => handleToggleWordIndex(idx)}
                      className={`min-h-[46px] px-4 py-2 rounded-xl font-serif text-lg font-bold border transition cursor-pointer disabled:cursor-default ${
                        chosen
                          ? 'opacity-35 bg-[var(--wn-surface-sunken)] border-[var(--wn-border)]'
                          : 'bg-[var(--wn-surface)] border-[var(--wn-border-strong)] hover:border-[var(--wn-emerald)] text-[var(--wn-text-primary)] shadow-xs'
                      }`}
                    >
                      {word}
                    </button>
                  );
                })}
              </div>

              {!isTeacher && !isObserver && !mySubmission && status === 'active' && !isTimeExpired && (
                <div className="flex justify-center gap-2 pt-2">
                  <button
                    type="button"
                    disabled={pickedWords.length !== activeGame.words.length || submitting}
                    onClick={handleSubmitPuzzle}
                    className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] font-bold text-sm disabled:opacity-45 cursor-pointer"
                  >
                    {g.confirmOrderBtn || 'Confirm verse order ✅'}
                  </button>
                  {pickedWords.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setPickedWords([])}
                      className="min-h-[46px] px-4 py-2.5 rounded-xl border border-[var(--wn-border)] text-xs font-bold cursor-pointer"
                    >
                      {g.clearOrderBtn || 'Reset order'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Multiple-choice options */}
          {Array.isArray(activeGame.options) && activeGame.options.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" dir="rtl">
              {activeGame.options.map((opt) => {
                const isMyPick = mySubmission?.answer === opt;
                const isCorrectOpt = status === 'revealed' && activeGame.correctAnswer === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={isTeacher || isObserver || Boolean(mySubmission) || status !== 'active' || submitting || isTimeExpired}
                    onClick={() => handleOptionSelect(opt)}
                    className={`min-h-[54px] p-3.5 rounded-xl border-2 font-serif text-base md:text-lg font-bold text-center transition cursor-pointer disabled:cursor-default ${
                      isCorrectOpt
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                        : isMyPick
                          ? 'border-[var(--wn-gold)] bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                          : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] hover:border-[var(--wn-emerald)] text-[var(--wn-text-primary)]'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          )}

          {/* Time expired / submit error */}
          {isTimeExpired && !mySubmission && (
            <div
              role="status"
              aria-live="polite"
              className="p-3 rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] text-[var(--wn-status-warn-text)] text-center text-xs font-bold"
            >
              {isTeacher
                ? (g.timeUpTeacherNotice || '⏳ Time is up — click “Reveal answer & results” to show the solution.')
                : (g.timeUpStudentNotice || '⏳ Round time ended — waiting for your tutor to reveal the answer.')}
            </div>
          )}

          {submitting && !isTeacher && !isObserver && (
            <div
              role="status"
              aria-live="polite"
              data-testid="game-answer-pending"
              className="p-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] text-center text-xs font-bold"
            >
              {roomLabels.actionSending || 'Sending…'}
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] text-center text-xs font-bold flex flex-wrap items-center justify-center gap-2"
            >
              <span>{submitError}</span>
              {failedOption !== null && (
                <button
                  type="button"
                  onClick={() => handleOptionSelect(failedOption)}
                  disabled={submitting}
                  className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer disabled:opacity-50"
                >
                  {t.common?.retry || 'Retry'}
                </button>
              )}
            </div>
          )}

          {/* Immediate student result */}
          {(localResult || mySubmission) && (
            <div
              className={`p-3.5 rounded-xl border text-center text-sm font-bold ${
                (localResult?.isCorrect ?? mySubmission?.isCorrect)
                  ? 'bg-[var(--wn-emerald-soft)] border-[var(--wn-emerald)] text-[var(--wn-badge-emerald-text)]'
                  : 'bg-[var(--wn-gold-soft)] border-[var(--wn-gold)] text-[var(--wn-badge-gold-text)]'
              }`}
            >
              {(localResult?.isCorrect ?? mySubmission?.isCorrect)
                ? fmtTpl(g.correctFeedback || 'MashaAllah! Correct answer 🌟 (+{stars} stars)', {
                    stars: localResult?.starsAwarded ?? mySubmission?.starsAwarded ?? 2,
                  })
                : (g.attemptRecordedFeedback || 'Your attempt is recorded — review the explanation when your tutor reveals the answer.')}
            </div>
          )}

          {/* Revealed explanation card */}
          {status === 'revealed' && (
            <div className="p-4 rounded-2xl bg-[var(--wn-emerald-soft)] border border-[var(--wn-emerald)] space-y-1.5">
              <p className="text-sm font-bold text-[var(--wn-heading)]">
                {g.correctAnswerPrefix || '✅ Correct answer:'}{' '}
                <span className="font-serif text-base" dir="rtl">{activeGame.correctAnswer}</span>
              </p>
              {activeGame.explanation && (
                <p className="text-xs text-[var(--wn-text-secondary)]">
                  {g.benefitPrefix || '💡 Note:'} <span dir="rtl">{activeGame.explanation}</span>
                </p>
              )}
            </div>
          )}

          {/* Live student submissions list */}
          {(isTeacher || status === 'revealed') && (
            <div className="pt-2 border-t border-[var(--wn-border)] space-y-2">
              <p className="text-xs font-bold text-[var(--wn-text-secondary)]">
                {fmtTpl(g.studentResponsesTitle || 'Student responses in this round ({count}):', {
                  count: submissions.length,
                })}
              </p>
              {submissions.length === 0 ? (
                <p className="text-xs text-[var(--wn-text-tertiary)]">
                  {g.waitingForAnswers || 'Waiting for student answers…'}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {submissions.map((sub) => (
                    <span
                      key={`${sub.studentId}-${sub.submittedAt}`}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                        sub.isCorrect
                          ? 'bg-[var(--wn-emerald-soft)] border-[var(--wn-emerald)] text-[var(--wn-badge-emerald-text)]'
                          : 'bg-[var(--wn-surface-soft)] border-[var(--wn-border)] text-[var(--wn-text-secondary)]'
                      }`}
                    >
                      {sub.studentName} {sub.isCorrect ? '✅' : '•'} ({(sub.timeMs / 1000).toFixed(1)}s)
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
