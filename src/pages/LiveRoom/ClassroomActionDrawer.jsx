import { useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Eye,
  FileText,
  Gamepad2,
  MessageSquare,
  Mic,
  PenTool,
  Shield,
  SkipForward,
  Sparkles,
  Users,
  Video,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { SPIRITUAL_BADGES, QARI_OPTIONS } from '../../components/classroom/classroomGamesData';
import { fmtTpl } from '../../components/classroom/classroomQuranContent';
import useModalFocusTrap from '../../components/classroom/useModalFocusTrap';
import {
  classroomActionErrorMessage,
  normalizeClassroomActionError,
} from '../../components/classroom/classroomActionError';

export default function ClassroomActionDrawer({
  activeMenu = '',
  onClose,
  roomProfile,
  isHost = false,
  isObserver = false,
  hasLiveKitMedia = false,
  activeTab = 'mushaf',
  displayMode = 'stream',
  hifzVeilMode = 'none',
  allowIndependent = false,
  studentPointerAllowed = false,
  micPolicy = 'open',
  lowDataMode = false,
  selectedReciter = 'Husary_Muallim_128kbps',
  isAudioPlaying = false,
  pauseForStudentRepeat = false,
  currentAyahLabel = '',
  isGameActive = false,
  waitingCount = 0,
  unreadCount = 0,
  rosterStudents = [],
  activeReciterId = '',
  pinnedMistakes = [],
  totalStars = 0,
  canOpenHarvest = false,
  mushafFontScale = 'normal',
  learnerSurfaceTone = 'auto',
  qariVolume = 1,
  onSelectStageAndStyle,
  onOpenSurahIndex,
  onToggleIndependent,
  onTogglePointerAllowed,
  onChangeVeilMode,
  onChangeReciter,
  onPlayQari,
  onStopQari,
  onToggleRepeatPause,
  onOpenTajweedModal,
  onSendReaction,
  onSwitchSibling,
  onHostQueueAction,
  onToggleMicPolicy,
  onOpenPermissions,
  onOpenChat,
  onOpenHarvest,
  onToggleLowData,
  onChangeFontScale,
  onChangeSurfaceTone,
  onChangeQariVolume,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const wf = useMemo(() => t?.live?.workflow || {}, [t]);
  const c = useMemo(() => t?.live?.compass || {}, [t]);
  const roomLabels = useMemo(() => t?.live?.room || {}, [t]);
  const isOpen = Boolean(activeMenu);
  const dialogRef = useModalFocusTrap(isOpen, onClose);
  const [actionPending, setActionPending] = useState(false);
  const [actionFailure, setActionFailure] = useState(null);
  const actionPendingRef = useRef(false);
  const runAndCloseRef = useRef(null);
  const failureState = (error) => {
    const info = normalizeClassroomActionError(error, 'Could not complete the action.');
    // Relative/queue actions must never be replayed automatically after a 409
    // conflict or a lost response; the drawer stays open so the tutor can
    // explicitly reapply against the refreshed state.
    const canRetry = info.autoRetryable !== false && !info.statusUnknown;
    return {
      message: classroomActionErrorMessage(info, roomLabels, roomLabels.actionFailed),
      retry: canRetry ? () => runAndCloseRef.current?.() : null,
    };
  };

  const features = roomProfile?.features || {};
  const canSwitchDisplayStyle = isHost || allowIndependent;

  const mistakesByStudent = useMemo(() => {
    const counts = {};
    for (const m of Array.isArray(pinnedMistakes) ? pinnedMistakes : []) {
      const sid = String(m?.studentId || '').replace(/^student:/, '');
      if (sid) {
        counts[sid] = (counts[sid] || 0) + 1;
      }
    }
    return counts;
  }, [pinnedMistakes]);

  if (!isOpen) return null;

  const menuTitle =
    activeMenu === 'tools'
      ? (wf.menuTools || 'Teaching Tools')
      : activeMenu === 'circle'
        ? features.siblingSwitcher
          ? (wf.menuFamily || 'Family Siblings')
          : features.turnQueue
            ? (wf.menuCircle || 'Circle & Turns')
            : (wf.menuStudent || 'Student Controls')
        : (wf.menuMushaf || 'Mushaf & Reading Comfort');

  const runAndClose = (fn) => {
    if (typeof fn !== 'function') {
      onClose?.();
      return;
    }
    if (actionPendingRef.current) return;
    runAndCloseRef.current = () => runAndClose(fn);
    setActionFailure(null);
    let output;
    try {
      output = fn();
    } catch (error) {
      setActionFailure(failureState(error));
      return;
    }
    if (output && typeof output.then === 'function') {
      actionPendingRef.current = true;
      setActionPending(true);
      output
        .then((result) => {
          if (result && result.ok === false) {
            const info = normalizeClassroomActionError(result.error || {}, 'Could not complete the action.');
            const canRetry = info.autoRetryable !== false && !info.statusUnknown;
            setActionFailure({
              message: classroomActionErrorMessage(info, roomLabels, roomLabels.actionFailed),
              retry: canRetry ? () => runAndCloseRef.current?.() : null,
            });
          } else {
            setActionFailure(null);
            onClose?.();
          }
        })
        .catch((error) => {
          setActionFailure(failureState(error));
        })
        .finally(() => {
          actionPendingRef.current = false;
          setActionPending(false);
        });
      return;
    }
    if (output && output.ok === false) {
      const info = normalizeClassroomActionError(output.error || {}, 'Could not complete the action.');
      const canRetry = info.autoRetryable !== false && !info.statusUnknown;
      setActionFailure({
        message: classroomActionErrorMessage(info, roomLabels, roomLabels.actionFailed),
        retry: canRetry ? () => runAndCloseRef.current?.() : null,
      });
      return;
    }
    onClose?.();
  };

  return (
    <>
      <div
        className="wn-adaptive-drawer-backdrop"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className="wn-adaptive-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={menuTitle}
        dir={resolvedDir}
        data-menu={activeMenu}
      >
        <div className="wn-adaptive-drawer__grabber" aria-hidden="true" />

        <header className="wn-adaptive-drawer__head">
          <h3 className="wn-adaptive-drawer__title">{menuTitle}</h3>
          <button
            type="button"
            onClick={onClose}
            className="wn-adaptive-drawer__close"
            aria-label={c.closeAria || t?.common?.close || 'Close'}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        {(actionPending || actionFailure) && (
          <div className="px-3 pt-2 space-y-1.5">
            {actionPending && (
              <div
                role="status"
                aria-live="polite"
                data-testid="drawer-action-pending"
                className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-3 py-1.5 text-xs font-bold text-[var(--wn-text-secondary)]"
              >
                {roomLabels.actionSending || t?.common?.submitting || 'Saving…'}
              </div>
            )}
            {actionFailure && (
              <div
                role="alert"
                data-testid="drawer-action-error"
                className="rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] px-3 py-2 text-xs font-bold text-[var(--wn-status-danger-text)] flex flex-wrap items-center gap-2"
              >
                <span>{actionFailure.message}</span>
                {actionFailure.retry && (
                  <button
                    type="button"
                    onClick={() => actionFailure.retry?.()}
                    disabled={actionPending}
                    className="min-h-[36px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer disabled:opacity-50"
                  >
                    {t?.common?.retry || 'Retry'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="wn-adaptive-drawer__body">
          {/* ─── MENU 1: MUSHAF & READING COMFORT ─── */}
          {activeMenu === 'mushaf' && (
            <>
              <section className="wn-drawer-section">
                <div className="wn-compass-label">
                  {c.stageSectionLabel || 'Mushaf Display Mode'}
                </div>
                <div className="wn-drawer-grid">
                  <button
                    type="button"
                    disabled={!canSwitchDisplayStyle && displayMode !== 'stream'}
                    onClick={() => runAndClose(() => onSelectStageAndStyle?.('mushaf', 'stream'))}
                    className={`wn-compass-card min-h-[44px] ${
                      activeTab === 'mushaf' && displayMode === 'stream' ? 'is-active' : ''
                    }`}
                  >
                    <Sparkles size={16} aria-hidden="true" />
                    <div>
                      <div className="wn-compass-card__title">
                        {c.streamTitle || 'Living Ayah Stream'}
                      </div>
                      <div className="wn-compass-card__desc">
                        {c.streamDesc || 'Focused verse view'}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={!canSwitchDisplayStyle && displayMode !== 'manuscript'}
                    onClick={() => {
                      if (!canSwitchDisplayStyle) return;
                      runAndClose(() => onSelectStageAndStyle?.('mushaf', 'manuscript'));
                    }}
                    className={`wn-compass-card min-h-[44px] ${
                      activeTab === 'mushaf' && displayMode === 'manuscript' ? 'is-active' : ''
                    }`}
                  >
                    <FileText size={16} aria-hidden="true" />
                    <div>
                      <div className="wn-compass-card__title">
                        {c.manuscriptTitle || 'Samarkand Manuscript'}
                      </div>
                      <div className="wn-compass-card__desc">
                        {c.manuscriptDesc || 'Full page & marginalia'}
                      </div>
                    </div>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-2.5">
                  {(isHost || allowIndependent) && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onOpenSurahIndex?.())}
                      className="wn-compass-chip is-gold"
                    >
                      <BookOpen size={14} aria-hidden="true" />
                      <span>{c.surahIndexChip || 'Surah, Juz & Page Index (114)'}</span>
                    </button>
                  )}

                  {isHost && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onToggleIndependent?.())}
                      className={`wn-compass-pill ${allowIndependent ? 'is-selected' : ''}`}
                    >
                      <span>
                        {allowIndependent
                          ? (c.independentOpenBtn || 'Independent browsing ON')
                          : (c.independentLockedBtn || 'Lock student Mushaf')}
                      </span>
                    </button>
                  )}
                </div>
              </section>

              <section className="wn-drawer-section is-last">
                <div className="wn-compass-label">
                  {c.comfortHeading || 'Reading Comfort & Audio'}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  {[
                    { id: 'normal', label: c.fontNormal || 'Normal font' },
                    { id: 'large', label: c.fontLarge || 'Large font' },
                    { id: 'xlarge', label: c.fontXLarge || 'Extra-large' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => runAndClose(() => onChangeFontScale?.(opt.id))}
                      aria-pressed={mushafFontScale === opt.id}
                      className={`wn-compass-pill ${mushafFontScale === opt.id ? 'is-selected' : ''}`}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                  {[
                    { id: 'auto', label: c.toneAuto || 'Default theme' },
                    { id: 'parchment', label: c.toneParchment || 'Warm parchment' },
                    { id: 'night', label: c.toneNight || 'Calm night' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => runAndClose(() => onChangeSurfaceTone?.(opt.id))}
                      aria-pressed={learnerSurfaceTone === opt.id}
                      className={`wn-compass-pill ${learnerSurfaceTone === opt.id ? 'is-selected' : ''}`}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onToggleLowData?.())}
                    aria-pressed={lowDataMode}
                    className={`wn-compass-pill ${lowDataMode ? 'is-selected' : ''}`}
                  >
                    <Wifi size={14} aria-hidden="true" />
                    <span>
                      {lowDataMode
                        ? (wf.audioFirstOn || 'Audio-First ON')
                        : (wf.audioFirst || 'Audio-First mode')}
                    </span>
                  </button>

                  {!isObserver && (
                    <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--wn-text-secondary)]">
                      <Volume2 size={13} aria-hidden="true" />
                      <input
                        type="range"
                        min="0.1"
                        max="1"
                        step="0.05"
                        value={qariVolume}
                        onChange={(e) => onChangeQariVolume?.(Number.parseFloat(e.target.value))}
                        aria-label={c.qariVolumeLabel || 'Qari volume'}
                        className="w-20 accent-[var(--wn-emerald)] cursor-pointer"
                      />
                    </label>
                  )}
                </div>
              </section>
            </>
          )}

          {/* ─── MENU 2: TEACHING TOOLS (PLAN-FILTERED, HOST ONLY) ─── */}
          {activeMenu === 'tools' && isHost && (
            <>
              <section className="wn-drawer-section">
                <div className="wn-compass-label">
                  {c.stageSectionLabel || 'Interactive Stages'}
                </div>
                <div className="wn-drawer-grid">
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onSelectStageAndStyle?.('whiteboard'))}
                    className={`wn-compass-card min-h-[44px] ${activeTab === 'whiteboard' ? 'is-active' : ''}`}
                  >
                    <PenTool size={16} aria-hidden="true" />
                    <div>
                      <div className="wn-compass-card__title">
                        {c.whiteboardTitle || 'Quran Whiteboard'}
                      </div>
                      <div className="wn-compass-card__desc">
                        {c.whiteboardDesc || 'Syllables & boards'}
                      </div>
                    </div>
                  </button>

                  {features.games !== false && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onSelectStageAndStyle?.('games'))}
                      className={`wn-compass-card min-h-[44px] ${activeTab === 'games' ? 'is-active' : ''}`}
                    >
                      <Gamepad2 size={16} aria-hidden="true" />
                      <div>
                        <div className="wn-compass-card__title">
                          {c.gamesTitle || 'Challenge Arena'}{' '}
                          {isGameActive ? (c.activeSuffix || '• Live') : ''}
                        </div>
                        <div className="wn-compass-card__desc">
                          {c.gamesDesc || 'Quick Hifz quiz'}
                        </div>
                      </div>
                    </button>
                  )}

                  {hasLiveKitMedia && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onSelectStageAndStyle?.('video'))}
                      className={`wn-compass-card min-h-[44px] ${activeTab === 'video' ? 'is-active' : ''}`}
                    >
                      <Video size={16} aria-hidden="true" />
                      <div>
                        <div className="wn-compass-card__title">
                          {c.videoTitle || 'Video Stage'}
                        </div>
                        <div className="wn-compass-card__desc">
                          {c.videoDesc || 'Full camera view'}
                        </div>
                      </div>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                  {features.makharij !== false && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onOpenTajweedModal?.('makharij'))}
                      className="wn-compass-chip is-gold"
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>{c.tajweedLabChip || 'Makharij Lab'}</span>
                    </button>
                  )}
                  {features.metronome !== false && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onOpenTajweedModal?.('metronome'))}
                      className="wn-compass-chip"
                    >
                      <span>{t?.live?.tajweedLab?.tabMetronome || 'Madd Metronome'}</span>
                    </button>
                  )}
                  {features.qaida !== false && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onOpenTajweedModal?.('qaida'))}
                      className="wn-compass-chip"
                    >
                      <span>{t?.live?.tajweedLab?.tabQaida || 'Noorani Qaida'}</span>
                    </button>
                  )}
                </div>
              </section>

              {features.hifzVeil !== false && (
                <section className="wn-drawer-section">
                  <div className="wn-compass-label">
                    {c.veilAndQariLabel || 'Memory Veil'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { id: 'none', label: c.veilNone || 'Full text' },
                      { id: 'heads', label: c.veilHeads || 'Verse heads' },
                      { id: 'alternating', label: c.veilAlternating || '50% Veil' },
                      { id: 'full', label: c.veilFull || 'Full memory test' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => runAndClose(() => onChangeVeilMode?.(m.id))}
                        className={`wn-compass-pill ${hifzVeilMode === m.id ? 'is-selected' : ''}`}
                      >
                        <Eye size={13} aria-hidden="true" />
                        <span>{m.label}</span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {features.qariAudio !== false && (
                <section className="wn-drawer-section">
                  <div className="wn-compass-label">
                    {c.selectQariAria || 'Synced Master Qari'}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label={c.selectQariAria || 'Select master Qari'}
                      value={selectedReciter}
                      onChange={(e) => onChangeReciter?.(e.target.value)}
                      className="wn-compass-select min-h-[44px]"
                    >
                      {QARI_OPTIONS.map((q) => (
                        <option key={q.id} value={q.id}>
                          {c.qariNames?.[q.id] || q.labelEn}
                        </option>
                      ))}
                    </select>

                    {isAudioPlaying ? (
                      <button
                        type="button"
                        onClick={() => runAndClose(() => onStopQari?.())}
                        className="wn-compass-pill is-danger"
                      >
                        <VolumeX size={14} aria-hidden="true" />
                        <span>{c.stopRecitationBtn || 'Stop'}</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => runAndClose(() => onPlayQari?.(1))}
                          className="wn-compass-pill is-selected"
                        >
                          <Volume2 size={14} aria-hidden="true" />
                          <span>
                            {fmtTpl(c.playAyahBtn || 'Play {ayah}', {
                              ayah: currentAyahLabel || c.ayahFallback || 'verse',
                            })}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => runAndClose(() => onPlayQari?.(3))}
                          className="wn-compass-pill"
                        >
                          <span>{c.repeat3xBtn || 'Repeat 3x'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => runAndClose(onToggleRepeatPause)}
                          aria-pressed={pauseForStudentRepeat}
                          className={`wn-compass-pill ${pauseForStudentRepeat ? 'is-selected' : ''}`}
                        >
                          <span>
                            {pauseForStudentRepeat
                              ? (c.repeatPauseActiveBtn || 'Repeat pause ✓')
                              : (c.repeatPauseBtn || 'Repeat pause')}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </section>
              )}

              <section className="wn-drawer-section is-last">
                <div className="wn-compass-label">
                  {c.praiseSectionLabel || 'Instant Praise Badges'}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {SPIRITUAL_BADGES.map((b) => {
                    const localizedBadgeLabel =
                      c.badges?.[b.key] || t?.live?.overlay?.badges?.[b.key] || b.labelEn;
                    return (
                      <button
                        key={b.key}
                        type="button"
                        onClick={() =>
                          runAndClose(() =>
                            onSendReaction?.({
                              badgeKey: b.key,
                              label: localizedBadgeLabel,
                              emoji: b.emoji,
                              starsDelta: b.stars,
                            })
                          )
                        }
                        className="wn-compass-pill"
                      >
                        <span aria-hidden="true">{b.emoji}</span>
                        <span>{localizedBadgeLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {/* ─── MENU 3: STUDENT / FAMILY SIBLINGS / CIRCLE TURNS (HOST ONLY) ─── */}
          {activeMenu === 'circle' && isHost && (
            <>
              {/* A. FAMILY MINI: Sibling Cards with 1-tap switch + saved page jump */}
              {features.siblingSwitcher ? (
                <section className="wn-drawer-section">
                  <div className="wn-compass-label">
                    {wf.switchSiblingHint || 'Tap a sibling to switch active reciter & jump to their saved page'}
                  </div>
                  <div className="flex flex-col gap-2">
                    {rosterStudents.map((sib) => {
                      const sibId = String(sib?.userId || sib?.id || '').replace(/^student:/, '');
                      if (!sibId) return null;
                      const isActive = Boolean(activeReciterId && sibId === activeReciterId);
                      const mistakeCount =
                        (mistakesByStudent[sibId] || 0) + Number(sib?.resume?.openMistakesCount || 0);
                      return (
                        <button
                          key={sibId}
                          type="button"
                          onClick={() => runAndClose(() => onSwitchSibling?.(sib))}
                          className={`wn-drawer-student-row ${isActive ? 'is-active' : ''}`}
                        >
                          <div className="min-w-0 text-start">
                            <div className="font-extrabold text-xs flex items-center gap-1.5">
                              <span className="truncate">{sib.name}</span>
                              {isActive && (
                                <span className="wn-drawer-tag is-mint">
                                  {wf.activeSiblingBadge || 'Reciting'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] opacity-80 mt-0.5">
                              {sib?.resume?.surahName
                                ? `${sib.resume.surahName} • ${t?.live?.mushaf?.pageAbbr || 'p.'} ${sib.resume.page}`
                                : `${t?.live?.mushaf?.pageAbbr || 'p.'} ${sib?.resume?.page || 1}`}
                              {mistakeCount > 0
                                ? ` • ${fmtTpl(wf.mistakesCountBadge || '{count} notes', { count: mistakeCount })}`
                                : ''}
                            </div>
                          </div>
                          <SkipForward size={15} className="shrink-0 opacity-75" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : features.turnQueue ? (
                /* B. GROUP FOCUSED / TRAINING: Turn Queue & Mic Policy */
                <section className="wn-drawer-section">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="wn-compass-label mb-0">
                      {c.turnsTitle || 'Circle Turns'} {waitingCount > 0 ? `(${waitingCount})` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onHostQueueAction?.({ nextInQueue: true }))}
                      className="wn-compass-pill is-selected"
                    >
                      <SkipForward size={13} aria-hidden="true" />
                      <span>{t?.live?.circle?.nextTurnBtn || 'Next turn'}</span>
                    </button>
                  </div>

                  <div className="flex flex-col gap-1.5 mb-2.5">
                    {rosterStudents.slice(0, 6).map((st) => {
                      const sid = String(st?.userId || st?.id || '').replace(/^student:/, '');
                      if (!sid) return null;
                      const isActive = Boolean(activeReciterId && sid === activeReciterId);
                      return (
                        <button
                          key={sid}
                          type="button"
                          onClick={() =>
                            runAndClose(() =>
                              onHostQueueAction?.(
                                isActive
                                  ? { endRecitation: { markCompleted: true } }
                                  : { startReciter: { studentId: sid, studentName: st.name } }
                              )
                            )
                          }
                          className={`wn-drawer-student-row ${isActive ? 'is-active' : ''}`}
                        >
                          <span className="font-bold text-xs truncate">{st.name}</span>
                          <span className="wn-drawer-tag">
                            {isActive
                              ? (t?.live?.dock?.completedPill || 'Finish ✓')
                              : (t?.live?.dock?.startTurnPill || 'Start')}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onSelectStageAndStyle?.('circle'))}
                      className="wn-compass-chip"
                    >
                      <Users size={13} aria-hidden="true" />
                      <span>{c.turnsTitle || 'Full Turn Manager'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => runAndClose(() => onToggleMicPolicy?.())}
                      className={`wn-compass-pill ${micPolicy === 'reciter_only' ? 'is-selected' : ''}`}
                    >
                      <Mic size={13} aria-hidden="true" />
                      <span>
                        {micPolicy === 'reciter_only'
                          ? (t?.live?.dock?.micForTurnLabel || 'Reciter mic only')
                          : (t?.live?.permissions?.openMicsLabel || 'All mics open')}
                      </span>
                    </button>
                  </div>
                </section>
              ) : (
                /* C. 1-ON-1 PRIVATE / INTENSIVE / TRIAL: Clean Single-Learner Summary (NO turn queue!) */
                <section className="wn-drawer-section">
                  {rosterStudents[0] && (
                    <div className="wn-drawer-student-row is-active mb-2.5 cursor-default">
                      <div className="min-w-0 text-start">
                        <div className="font-extrabold text-xs truncate">{rosterStudents[0].name}</div>
                        <div className="text-[11px] opacity-80 mt-0.5">
                          ★ {totalStars} •{' '}
                          {pinnedMistakes.length > 0
                            ? fmtTpl(wf.mistakesCountBadge || '{count} notes', {
                                count: pinnedMistakes.length,
                              })
                            : (wf.noMistakesYet || 'Clean recitation so far')}
                        </div>
                      </div>
                      <Award size={16} className="shrink-0 text-[var(--wn-gold)]" aria-hidden="true" />
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => runAndClose(() => onTogglePointerAllowed?.())}
                    className={`wn-compass-pill ${studentPointerAllowed ? 'is-selected' : ''}`}
                  >
                    <span>{t?.live?.room?.pointerAvailablePill || 'Allow student word pointer'}</span>
                  </button>
                </section>
              )}

              {/* Shared Quick Actions: Chat, Permissions & 1-Tap Harvest */}
              <section className="wn-drawer-section is-last">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => runAndClose(() => onOpenChat?.())}
                    className="wn-compass-chip relative"
                  >
                    <MessageSquare size={14} aria-hidden="true" />
                    <span>{t?.live?.dock?.circleChatLabel || t?.live?.chat || 'Chat'}</span>
                    {unreadCount > 0 && <span className="wn-menu-badge is-alert">{unreadCount}</span>}
                  </button>

                  <button
                    type="button"
                    onClick={() => runAndClose(() => onOpenPermissions?.())}
                    className="wn-compass-chip"
                  >
                    <Shield size={14} aria-hidden="true" />
                    <span>{c.permissionsChip || 'Permissions'}</span>
                  </button>

                  {canOpenHarvest && (
                    <button
                      type="button"
                      onClick={() => runAndClose(() => onOpenHarvest?.())}
                      className="wn-compass-chip is-gold"
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>{wf.finishHarvest || 'Session Harvest & Complete'}</span>
                    </button>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </>
  );
}
