import { useMemo } from 'react';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  MessageSquare,
  Shield,
  Sliders,
  Sparkles,
  Users,
  Video,
  VideoOff,
  Wifi,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { fmtTpl } from '../../components/classroom/classroomQuranContent';
import { resolveActiveStepInfo } from '../../components/classroom/roomProfile';

const STEP_FALLBACK_EN = {
  opening: 'Opening',
  recitation: 'Recitation',
  coaching: 'Coaching',
  harvest: 'Harvest',
  major_review: 'Major Review',
  new_recitation: 'New Recitation',
  tajweed_stop: 'Tajweed Stop',
  sibling_turns: 'Sibling Turns',
  shared_coaching: 'Shared Coaching',
  family_challenge: 'Family Challenge',
  circle_turns: 'Circle Turns',
  group_coaching: 'Group Coaching',
  circle_challenge: 'Circle Challenge',
  welcome: 'Welcome',
  reading_check: 'Reading Check',
  hifz_tajweed_check: 'Hifz & Tajweed',
  placement: 'Placement',
  summon_welcome: 'Welcome',
  tools_walkthrough: 'Tools Tour',
  practice_handoff: 'Practice Role',
  readiness_signoff: 'Readiness',
};

const PLAN_FALLBACK_EN = {
  private: '1-on-1 Session',
  private_intensive: 'Intensive 1-on-1',
  family_mini: 'Family Circle',
  group_focused: 'Focused Circle',
  trial: 'Trial Assessment',
  teacher_training: 'Teacher Training',
};

export default function ClassroomWorkflowBar({
  roomProfile,
  workflow,
  isHost = false,
  isObserver = false,
  isTrainingRoom = false,
  isEmbeddedMobile = false,
  isChildParticipant = false,
  participantName = '',
  currentSurahName = '',
  currentPageNum = 1,
  allowIndependent = false,
  elapsedFormatted = '00:00',
  totalStars = 0,
  observerPresent = false,
  roomLocked = false,
  studentPointerAllowed = false,
  hasLiveKitMedia = false,
  lowDataMode = false,
  poorConnection = false,
  videoPipCollapsed = false,
  isGameActive = false,
  isQariPlaying = false,
  waitingCount = 0,
  unreadCount = 0,
  rosterStudents = [],
  activeReciterId = '',
  activeMenu = '',
  activeResume = null,
  resumeDismissed = false,
  canOpenHarvest = false,
  onOpenSurahIndex,
  onSelectStep,
  onOpenHarvest,
  onToggleMenu,
  onOpenChat,
  onToggleLowData,
  onToggleVideoPip,
  onSwitchSibling,
  onJumpToResume,
  onDismissResume,
}) {
  const { t, dir, isRTL } = useI18n();
  const wf = useMemo(() => t?.live?.workflow || {}, [t]);
  const stepInfo = useMemo(
    () => resolveActiveStepInfo(roomProfile, workflow),
    [roomProfile, workflow]
  );

  const getStepLabel = (stepId) => wf.steps?.[stepId] || STEP_FALLBACK_EN[stepId] || stepId;
  const planLabel =
    wf.plans?.[roomProfile?.profileKey] ||
    PLAN_FALLBACK_EN[roomProfile?.profileKey] ||
    PLAN_FALLBACK_EN.private;

  const showSiblingPills = Boolean(
    isHost && roomProfile?.features?.siblingSwitcher && Array.isArray(rosterStudents) && rosterStudents.length >= 2
  );

  const circleMenuLabel = roomProfile?.features?.siblingSwitcher
    ? (wf.menuFamily || 'Siblings')
    : roomProfile?.features?.turnQueue
      ? (wf.menuCircle || 'Circle')
      : (wf.menuStudent || 'Student');

  const showResumeRibbon = Boolean(
    isHost &&
      !isTrainingRoom &&
      !resumeDismissed &&
      stepInfo.isFirstStep &&
      activeResume &&
      (Number(activeResume.page) > 1 || activeResume.lastHomework || Number(activeResume.openMistakesCount) > 0)
  );

  const PrevIcon = isRTL ? ChevronRight : ChevronLeft;
  const NextIcon = isRTL ? ChevronLeft : ChevronRight;

  const handleAdvanceOrHarvest = () => {
    if (!isHost) return;
    if (!stepInfo.isLastStep && stepInfo.nextStepId) {
      onSelectStep?.(stepInfo.nextStepId);
      if (
        canOpenHarvest &&
        (stepInfo.nextStepId === 'harvest' || stepInfo.nextStepId === 'placement')
      ) {
        onOpenHarvest?.();
      }
      return;
    }
    if (canOpenHarvest) {
      onOpenHarvest?.();
    }
  };

  return (
    <div className="wn-workflow-shell" dir={dir}>
      <header className="wn-workflow-bar">
        {/* 1. Identity & Surah/Page Trigger */}
        <div className="wn-workflow-identity">
          {!isEmbeddedMobile && (
            <span className="wn-whisper-emblem hidden sm:inline-flex" aria-hidden="true">
              {isRTL ? String.fromCharCode(0x0648) : 'W'}
            </span>
          )}

          <button
            type="button"
            disabled={!isHost && !allowIndependent}
            onClick={onOpenSurahIndex}
            className="wn-whisper-surah-btn min-h-[44px]"
            title={isHost ? t?.live?.mushaf?.surahIndexTitle : undefined}
          >
            <BookOpen size={13} className="shrink-0 opacity-80 hidden sm:inline" aria-hidden="true" />
            <span className="truncate max-w-[122px] sm:max-w-[210px]">
              {t?.live?.mushaf?.surahPrefix} {currentSurahName} • {t?.live?.mushaf?.pageAbbr} {currentPageNum}
            </span>
            {(isHost || allowIndependent) && <span className="opacity-60">▾</span>}
          </button>

          {!isEmbeddedMobile && (
            <span className="wn-whisper-timer hidden sm:inline">{elapsedFormatted}</span>
          )}
          {!isTrainingRoom && (
            <span className="wn-whisper-stars" aria-label="stars">
              ★ {totalStars}
            </span>
          )}
          <span className="wn-workflow-plan-pill hidden xl:inline-flex">{planLabel}</span>

          {isChildParticipant && participantName && (
            <span role="status" className="wn-workflow-status-chip is-mint">
              <Shield size={12} aria-hidden="true" />
              <span className="truncate max-w-[130px]">{participantName}</span>
            </span>
          )}

          {isObserver && (
            <span role="status" className="wn-workflow-status-chip is-observer">
              <Eye size={12} aria-hidden="true" />
              <span>{t?.live?.room?.roleObserver || 'Observer / Guardian'}</span>
            </span>
          )}

          {isHost && observerPresent && (
            <span
              className="wn-workflow-status-chip"
              role="status"
              title={t?.live?.dock?.guardianWatchingTitle || 'A parent/guardian is silently observing'}
            >
              <Eye size={12} aria-hidden="true" />
              <span className="hidden md:inline">
                {t?.live?.dock?.guardianWatchingBadge || 'Guardian'}
              </span>
            </span>
          )}

          {isHost && roomLocked && (
            <span
              className="wn-workflow-status-chip"
              title={t?.live?.dock?.roomLockedTitle || 'Room is locked'}
            >
              <Lock size={12} aria-hidden="true" />
            </span>
          )}

          {!isHost && !isObserver && studentPointerAllowed && (
            <span className="wn-workflow-status-chip hidden sm:inline-flex">
              {t?.live?.room?.pointerAvailablePill || 'Pointer'}
            </span>
          )}
        </div>

        {/* 2. Plan-Aware Lesson Stepper */}
        <nav
          className="wn-workflow-stepper"
          aria-label={wf.stepperAria || 'Lesson steps'}
        >
          {/* Phone (<768px): Compact current step + Prev/Next */}
          <div className="wn-step-mobile-cluster">
            {isHost && !stepInfo.isFirstStep && (
              <button
                type="button"
                onClick={() => stepInfo.prevStepId && onSelectStep?.(stepInfo.prevStepId)}
                className="wn-step-icon-btn"
                aria-label={wf.prevStep || 'Previous step'}
              >
                <PrevIcon size={15} aria-hidden="true" />
              </button>
            )}

            <span className="wn-step-current-badge" role="status">
              <span className="wn-step-counter">
                {fmtTpl(wf.stepCounter || '{current}/{total}', {
                  current: stepInfo.activeIndex + 1,
                  total: stepInfo.totalSteps,
                })}
              </span>
              <span className="truncate max-w-[110px]">
                {getStepLabel(stepInfo.activeStepId)}
              </span>
            </span>

            {isHost && (!stepInfo.isLastStep || canOpenHarvest) && (
              <button
                type="button"
                onClick={handleAdvanceOrHarvest}
                className="wn-step-advance-btn"
              >
                <span>
                  {stepInfo.isLastStep
                    ? (wf.finishHarvest || 'Harvest')
                    : (wf.nextStep || 'Next')}
                </span>
                <NextIcon size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Tablet & Laptop (>=768px): Full plan-specific step pills */}
          <div className="wn-step-desktop-track">
            {stepInfo.steps.map((stepId, idx) => {
              const isActive = stepId === stepInfo.activeStepId;
              const isDone =
                idx < stepInfo.activeIndex || stepInfo.completedStepIds.includes(stepId);
              return (
                <button
                  key={stepId}
                  type="button"
                  disabled={!isHost}
                  onClick={() => {
                    if (!isHost) return;
                    onSelectStep?.(stepId);
                    if (canOpenHarvest && (stepId === 'harvest' || stepId === 'placement')) {
                      onOpenHarvest?.();
                    }
                  }}
                  className={`wn-step-pill ${isActive ? 'is-active' : ''} ${
                    isDone && !isActive ? 'is-done' : ''
                  }`}
                  aria-current={isActive ? 'step' : undefined}
                >
                  <span className="wn-step-pill__num">
                    {isDone && !isActive ? <Check size={11} aria-hidden="true" /> : idx + 1}
                  </span>
                  <span>{getStepLabel(stepId)}</span>
                </button>
              );
            })}

            {isHost && (!stepInfo.isLastStep || canOpenHarvest) && (
              <button
                type="button"
                onClick={handleAdvanceOrHarvest}
                className="wn-step-advance-btn"
              >
                <span>
                  {stepInfo.isLastStep
                    ? (wf.finishHarvest || 'Harvest')
                    : (wf.nextStep || 'Next')}
                </span>
                <NextIcon size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </nav>

        {/* 3. Single-Active-Menu Triggers + Family Sibling Switcher + Audio-First */}
        <div className="wn-workflow-actions">
          {showSiblingPills && (
            <div
              className="wn-sibling-quick-bar hidden md:inline-flex"
              role="group"
              aria-label={wf.menuFamily || 'Siblings'}
            >
              {rosterStudents.slice(0, 4).map((sib) => {
                const sibId = String(sib?.userId || sib?.id || '').replace(/^student:/, '');
                if (!sibId) return null;
                const isReciting = Boolean(activeReciterId && sibId === activeReciterId);
                const shortName = String(sib?.name || '').trim().split(/\s+/)[0] || '•';
                return (
                  <button
                    key={sibId}
                    type="button"
                    onClick={() => onSwitchSibling?.(sib)}
                    className={`wn-sibling-pill ${isReciting ? 'is-active' : ''}`}
                    title={wf.switchSiblingHint || 'Switch active sibling and jump to saved Mushaf page'}
                  >
                    <span className="truncate max-w-[78px]">{shortName}</span>
                    {sib?.resume?.page > 1 && (
                      <span className="wn-sibling-pill__page">{sib.resume.page}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {hasLiveKitMedia && !lowDataMode && (
            <button
              type="button"
              onClick={onToggleVideoPip}
              className={`wn-menu-trigger is-icon-only ${videoPipCollapsed ? 'is-muted' : ''}`}
              title={videoPipCollapsed ? (wf.videoShow || 'Show video') : (wf.videoHide || 'Minimize video')}
              aria-label={videoPipCollapsed ? (wf.videoShow || 'Show video') : (wf.videoHide || 'Minimize video')}
            >
              {videoPipCollapsed ? <VideoOff size={15} aria-hidden="true" /> : <Video size={15} aria-hidden="true" />}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleLowData}
            className={`wn-menu-trigger is-audio-first ${lowDataMode ? 'is-selected' : ''} ${
              poorConnection && !lowDataMode ? 'is-warn' : ''
            }`}
            title={
              poorConnection
                ? (wf.weakNetHint || 'Weak connection detected — enable Audio-First mode')
                : (wf.audioFirst || 'Audio-First mode')
            }
            aria-pressed={lowDataMode}
          >
            <Wifi size={14} aria-hidden="true" />
            <span className="hidden lg:inline">
              {lowDataMode ? (wf.audioFirstOn || 'Audio-First ✓') : (wf.audioFirst || 'Audio-First')}
            </span>
          </button>

          {/* Menu 1: Mushaf & Reading Comfort (available to Host, Student & Guardian) */}
          <button
            type="button"
            onClick={() => onToggleMenu?.('mushaf')}
            aria-label={wf.menuMushaf || 'Mushaf'}
            aria-expanded={activeMenu === 'mushaf'}
            className={`wn-menu-trigger ${activeMenu === 'mushaf' ? 'is-open' : ''}`}
          >
            <Sliders size={14} aria-hidden="true" />
            <span className="hidden sm:inline">{wf.menuMushaf || 'Mushaf'}</span>
          </button>

          {/* Menu 2: Teaching Tools (Host only) */}
          {isHost && (
            <button
              type="button"
              onClick={() => onToggleMenu?.('tools')}
              aria-label={wf.menuTools || 'Tools'}
              aria-expanded={activeMenu === 'tools'}
              className={`wn-menu-trigger is-gold ${activeMenu === 'tools' ? 'is-open' : ''}`}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span className="hidden sm:inline">{wf.menuTools || 'Tools'}</span>
              {(isGameActive || isQariPlaying) && (
                <span className="wn-compass-ping" aria-hidden="true" />
              )}
            </button>
          )}

          {/* Menu 3: Plan-specific Student / Siblings / Circle menu (Host only) */}
          {isHost && (
            <button
              type="button"
              onClick={() => onToggleMenu?.('circle')}
              aria-label={wf.menuCircle || 'Circle'}
              aria-expanded={activeMenu === 'circle'}
              className={`wn-menu-trigger ${activeMenu === 'circle' ? 'is-open' : ''}`}
            >
              <Users size={14} aria-hidden="true" />
              <span className="hidden sm:inline">{circleMenuLabel}</span>
              {waitingCount > 0 && roomProfile?.features?.turnQueue && (
                <span className="wn-menu-badge">{waitingCount}</span>
              )}
            </button>
          )}

          {/* Learner quick chat button when not observer */}
          {!isHost && !isObserver && onOpenChat && (
            <button
              type="button"
              onClick={onOpenChat}
              className="wn-menu-trigger relative"
              aria-label={t?.live?.dock?.openChatAria || 'Open chat'}
            >
              <MessageSquare size={14} aria-hidden="true" />
              {unreadCount > 0 && <span className="wn-menu-badge is-alert">{unreadCount}</span>}
            </button>
          )}
        </div>
      </header>

      {/* Auto-Resume Memory Ribbon (Step 1 only, dismissible) */}
      {showResumeRibbon && (
        <div className="wn-resume-ribbon" role="region" aria-label={wf.resumePrefix || 'Last session memory'}>
          <div className="wn-resume-ribbon__info">
            <span className="wn-resume-ribbon__tag">{wf.resumePrefix || 'Last stop:'}</span>
            {activeResume.surahName && (
              <span className="font-bold text-[var(--wn-sand)]">
                {activeResume.surahName}
                {activeResume.page ? ` (${t?.live?.mushaf?.pageAbbr || 'p.'} ${activeResume.page})` : ''}
              </span>
            )}
            {activeResume.lastHomework && (
              <span className="hidden md:inline truncate max-w-[320px] opacity-85">
                • {wf.resumeHomework || 'HW:'} {activeResume.lastHomework}
              </span>
            )}
            {Number(activeResume.openMistakesCount) > 0 && (
              <span className="wn-resume-mistakes-pill hidden sm:inline-flex">
                {fmtTpl(wf.resumeMistakes || '{count} past notes', {
                  count: activeResume.openMistakesCount,
                })}
              </span>
            )}
          </div>

          <div className="wn-resume-ribbon__actions">
            {Number(activeResume.page) > 0 && Number(activeResume.page) !== Number(currentPageNum) && (
              <button
                type="button"
                onClick={() => onJumpToResume?.(activeResume)}
                className="wn-resume-jump-btn"
              >
                {wf.jumpToResume || 'Jump to page'}
              </button>
            )}
            <button
              type="button"
              onClick={onDismissResume}
              className="wn-resume-close-btn"
              aria-label={wf.dismissResume || t?.common?.close || 'Dismiss'}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
