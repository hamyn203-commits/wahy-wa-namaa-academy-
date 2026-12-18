import {
  Sparkles,
  BookOpen,
  FileText,
  PenTool,
  Gamepad2,
  Video,
  Users,
  Shield,
  Volume2,
  VolumeX,
  Eye,
  Wifi,
  PhoneOff,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { SPIRITUAL_BADGES, QARI_OPTIONS } from './classroomGamesData';
import { fmtTpl } from './classroomQuranContent';
import useModalFocusTrap from './useModalFocusTrap';

/**
 * Smart Circle Compass (⌘K / Ctrl+K) — localized across all 9 locales.
 */
export default function ClassroomCompassModal({
  isOpen = false,
  onClose,
  roomProfile = null,
  isHost = false,
  canEndRoom,
  isTrainingRoom = false,
  isObserver = false,
  isChildMode = false,
  isEmbeddedMobile = false,
  hasLiveKitMedia = false,
  activeTab = 'mushaf',
  displayMode = 'stream',
  hifzVeilMode = 'none',
  allowIndependent = false,
  lowDataMode = false,
  selectedReciter = 'Husary_Muallim_128kbps',
  isAudioPlaying = false,
  pauseForStudentRepeat = false,
  currentAyahLabel = '',
  waitingCount = 0,
  isGameActive = false,
  onSelectStageAndStyle,
  onChangeVeilMode,
  onToggleIndependent,
  onChangeReciter,
  onPlayQari,
  onStopQari,
  onToggleRepeatPause,
  onOpenSurahIndex,
  onOpenTajweedLab,
  onOpenPermissions,
  onSendReaction,
  onTriggerRitual,
  onToggleLowData,
  mushafFontScale = 'normal',
  learnerSurfaceTone = 'auto',
  qariVolume = 1,
  onChangeFontScale,
  onChangeSurfaceTone,
  onChangeQariVolume,
  onEndOrLeave,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const c = t.live?.compass || {};
  const tr = t.live?.trainingRoom || {};
  const resolvedCanEndRoom = canEndRoom !== undefined ? Boolean(canEndRoom) : Boolean(isHost);
  const showEndButton = resolvedCanEndRoom && (!isTrainingRoom || isHost);
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');
  const dialogRef = useModalFocusTrap(isOpen, onClose);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

  if (!isOpen) return null;

  const canSwitchTabs = isHost;
  const canSwitchDisplayStyle = isHost || allowIndependent;
  const features = roomProfile?.features || {};

  return (
    <div
      ref={dialogRef}
      className="wn-compass-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={c.dialogAria || 'Circle compass and controls'}
      dir={resolvedDir}
    >
      <div className="wn-compass-panel" onClick={(e) => e.stopPropagation()}>
        <div className="wn-compass-head">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="wn-compass-orb" aria-hidden="true">✦</span>
            <div className="min-w-0">
              <h3 className="wn-compass-title">{c.title || 'Smart Circle Compass'}</h3>
              <p className="wn-compass-sub">
                {c.subtitle || 'All recitation and stage tools in one touch without cluttering the Mushaf'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="wn-compass-close"
            aria-label={c.closeAria || t.common?.close || 'Close'}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="wn-compass-body">
          {/* 1. Recitation world & stage selector */}
          {!isChildMode && (
          <section className="wn-compass-section">
            <div className="wn-compass-label">{c.stageSectionLabel || 'Recitation & Stage Views'}</div>
            <div className="wn-compass-grid">
              <button
                type="button"
                disabled={!canSwitchDisplayStyle && displayMode !== 'stream'}
                onClick={() => {
                  onSelectStageAndStyle?.('mushaf', 'stream');
                  onClose?.();
                }}
                className={`wn-compass-card ${activeTab === 'mushaf' && displayMode === 'stream' ? 'is-active' : ''} ${!canSwitchDisplayStyle && displayMode !== 'stream' ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <Sparkles size={17} aria-hidden="true" />
                <div>
                  <div className="wn-compass-card__title">{c.streamTitle || 'Living Ayah Stream'}</div>
                  <div className="wn-compass-card__desc">{c.streamDesc || 'Focused verse & crescent circle'}</div>
                </div>
              </button>

              <button
                type="button"
                disabled={!canSwitchDisplayStyle && displayMode !== 'manuscript'}
                title={!canSwitchDisplayStyle ? (t.live?.mushaf?.syncedWithTeacher || 'Synced with tutor') : undefined}
                onClick={() => {
                  if (!canSwitchDisplayStyle) return;
                  onSelectStageAndStyle?.('mushaf', 'manuscript');
                  onClose?.();
                }}
                className={`wn-compass-card ${activeTab === 'mushaf' && displayMode === 'manuscript' ? 'is-active' : ''} ${!canSwitchDisplayStyle && displayMode !== 'manuscript' ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <FileText size={17} aria-hidden="true" />
                <div>
                  <div className="wn-compass-card__title">{c.manuscriptTitle || 'Samarkand Manuscript'}</div>
                  <div className="wn-compass-card__desc">
                    {!canSwitchDisplayStyle
                      ? (t.live?.mushaf?.syncedWithTeacher || 'Synced with tutor')
                      : (c.manuscriptDesc || 'Full page & gilded marginalia')}
                  </div>
                </div>
              </button>

              {canSwitchTabs && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectStageAndStyle?.('whiteboard');
                      onClose?.();
                    }}
                    className={`wn-compass-card ${activeTab === 'whiteboard' ? 'is-active' : ''}`}
                  >
                    <PenTool size={17} aria-hidden="true" />
                    <div>
                      <div className="wn-compass-card__title">{c.whiteboardTitle || 'Quran Whiteboard'}</div>
                      <div className="wn-compass-card__desc">{c.whiteboardDesc || 'Syllable breakdown & student boards'}</div>
                    </div>
                  </button>

                  {features.games !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectStageAndStyle?.('games');
                      onClose?.();
                    }}
                    className={`wn-compass-card ${activeTab === 'games' ? 'is-active' : ''}`}
                  >
                    <Gamepad2 size={17} aria-hidden="true" />
                    <div>
                      <div className="wn-compass-card__title">
                        {c.gamesTitle || 'Challenge Arena'} {isGameActive ? (c.activeSuffix || '• Live') : ''}
                      </div>
                      <div className="wn-compass-card__desc">{c.gamesDesc || 'Memorization & Mutashabihat quizzes'}</div>
                    </div>
                  </button>
                  )}

                  {features.turnQueue !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectStageAndStyle?.('circle');
                      onClose?.();
                    }}
                    className={`wn-compass-card ${activeTab === 'circle' ? 'is-active' : ''}`}
                  >
                    <Users size={17} aria-hidden="true" />
                    <div>
                      <div className="wn-compass-card__title">
                        {c.turnsTitle || 'Turn Queue'} {waitingCount > 0 ? `(${waitingCount})` : ''}
                      </div>
                      <div className="wn-compass-card__desc">{c.turnsDesc || 'Recitation timers & circle order'}</div>
                    </div>
                  </button>
                  )}

                  {hasLiveKitMedia && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectStageAndStyle?.('video');
                        onClose?.();
                      }}
                      className={`wn-compass-card ${activeTab === 'video' ? 'is-active' : ''}`}
                    >
                      <Video size={17} aria-hidden="true" />
                      <div>
                        <div className="wn-compass-card__title">{c.videoTitle || 'Video Stage'}</div>
                        <div className="wn-compass-card__desc">{c.videoDesc || 'Cameras & screen share'}</div>
                      </div>
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              {(isHost || allowIndependent) && (
                <button
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onOpenSurahIndex?.();
                  }}
                  className="wn-compass-chip"
                >
                  <BookOpen size={14} aria-hidden="true" />
                  <span>{c.surahIndexChip || 'Surah, Juz & Page Index (114 Surahs)'}</span>
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onOpenTajweedLab?.();
                  }}
                  className="wn-compass-chip is-gold"
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>{c.tajweedLabChip || 'Tajweed Lab & Makharij Mirror'}</span>
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  onClick={() => {
                    onClose?.();
                    onOpenPermissions?.();
                  }}
                  className="wn-compass-chip"
                >
                  <Shield size={14} aria-hidden="true" />
                  <span>{c.permissionsChip || 'Mic, Camera & Screen Permissions'}</span>
                </button>
              )}
            </div>
          </section>
          )}

          {/* 2. Memory veil & synced Qari audio (Host only) */}
          {isHost && (
            <section className="wn-compass-section">
              <div className="wn-compass-label">{c.veilAndQariLabel || 'Memory Veil & Synced Qari'}</div>
              {features.hifzVeil !== false && (
              <div className="flex flex-wrap items-center gap-1.5 mb-2.5">
                {[
                  { id: 'none', label: c.veilNone || 'Full text' },
                  { id: 'heads', label: c.veilHeads || 'Verse openings only' },
                  { id: 'alternating', label: c.veilAlternating || 'Alternating 50%' },
                  { id: 'full', label: c.veilFull || 'Full memory test (3s peek)' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onChangeVeilMode?.(m.id)}
                    className={`wn-compass-pill ${hifzVeilMode === m.id ? 'is-selected' : ''}`}
                  >
                    <Eye size={13} aria-hidden="true" />
                    <span>{m.label}</span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={onToggleIndependent}
                  className={`wn-compass-pill ${allowIndependent ? 'is-selected' : ''}`}
                >
                  <span>
                    {allowIndependent
                      ? (c.independentOpenBtn || '🔓 Independent browsing on')
                      : (c.independentLockedBtn || '🔒 Lock student Mushaf')}
                  </span>
                </button>
              </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={c.selectQariAria || 'Select master Qari'}
                  value={selectedReciter}
                  onChange={(e) => onChangeReciter?.(e.target.value)}
                  className="wn-compass-select"
                >
                  {QARI_OPTIONS.map((q) => (
                    <option key={q.id} value={q.id}>
                      {c.qariNames?.[q.id] || q.labelEn}
                    </option>
                  ))}
                </select>

                {isAudioPlaying ? (
                  <button type="button" onClick={onStopQari} className="wn-compass-pill is-danger">
                    <VolumeX size={14} aria-hidden="true" />
                    <span>{c.stopRecitationBtn || 'Stop audio'}</span>
                  </button>
                ) : (
                  <>
                    <button type="button" onClick={() => onPlayQari?.(1)} className="wn-compass-pill is-selected">
                      <Volume2 size={14} aria-hidden="true" />
                      <span>
                        {fmtTpl(c.playAyahBtn || 'Play {ayah}', {
                          ayah: currentAyahLabel || c.ayahFallback || 'verse',
                        })}
                      </span>
                    </button>
                    <button type="button" onClick={() => onPlayQari?.(3)} className="wn-compass-pill">
                      <span>{c.repeat3xBtn || 'Repeat 3x'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleRepeatPause}
                      className={`wn-compass-pill ${pauseForStudentRepeat ? 'is-selected' : ''}`}
                      title={c.repeatPauseTitle || 'Leaves a pause after each recitation so the student can repeat'}
                    >
                      <span>
                        {pauseForStudentRepeat
                          ? (c.repeatPauseActiveBtn || '🎙️ Repeat pause ✓')
                          : (c.repeatPauseBtn || '🎙️ Student repeat pause')}
                      </span>
                    </button>
                  </>
                )}
              </div>
              {!isEmbeddedMobile && (
                <div className="hidden md:flex mt-2.5 flex-wrap items-center gap-2 text-[11px] text-[var(--wn-text-secondary)]">
                  <span className="font-bold text-[var(--wn-heading)]">
                    {c.hotkeysHeading || 'Tutor shortcuts:'}
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded border border-[var(--wn-border)]" dir="ltr">Space</kbd>{' '}
                    {c.hotkeySpace || 'Play verse'}
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded border border-[var(--wn-border)]" dir="ltr">1 / 2 / 3</kbd>{' '}
                    {c.hotkeyStamps || 'Stamp Hifz/Tajweed/Tashkeel'}
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded border border-[var(--wn-border)]" dir="ltr">V</kbd>{' '}
                    {c.hotkeyVeil || 'Memory veil'}
                  </span>
                  <span>
                    <kbd className="px-1.5 py-0.5 rounded border border-[var(--wn-border)]" dir="ltr">N</kbd>{' '}
                    {c.hotkeyNext || 'Next student'}
                  </span>
                </div>
              )}
            </section>
          )}

          {/* 3. Spiritual praise badges & circle etiquette */}
          {isHost && (
            <section className="wn-compass-section">
              <div className="wn-compass-label">{c.praiseSectionLabel || 'Instant Praise & Circle Etiquette'}</div>
              <div className="flex flex-wrap items-center gap-1.5 mb-2">
                {SPIRITUAL_BADGES.map((b) => {
                  const localizedBadgeLabel = c.badges?.[b.key] || t.live?.overlay?.badges?.[b.key] || b.labelEn;
                  return (
                    <button
                      key={b.key}
                      type="button"
                      onClick={() => {
                        onSendReaction?.({
                          badgeKey: b.key,
                          label: localizedBadgeLabel,
                          emoji: b.emoji,
                          starsDelta: b.stars,
                        });
                        onClose?.();
                      }}
                      className="wn-compass-pill"
                    >
                      <span>{b.emoji}</span>
                      <span>{localizedBadgeLabel}</span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onTriggerRitual?.('opening');
                    onClose?.();
                  }}
                  className="wn-compass-chip is-gold"
                >
                  <span>{c.openingDuaChip || '🤲 Opening Supplication'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onTriggerRitual?.('closing');
                    onClose?.();
                  }}
                  className="wn-compass-chip is-gold"
                >
                  <span>{c.closingHarvestChip || '📜 Session Harvest & Closing Dua'}</span>
                </button>
              </div>
            </section>
          )}

          {/* 3-B. Reading comfort & local Qari volume */}
          <section className="wn-compass-section">
            <div className="wn-compass-label">{c.comfortSectionLabel || 'Reading Comfort & Local Audio'}</div>
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              {[
                { id: 'normal', label: c.fontNormal || 'Normal font' },
                { id: 'large', label: c.fontLarge || 'Large font' },
                { id: 'xlarge', label: c.fontXLarge || 'Extra-large clear font' },
              ].map((sz) => (
                <button
                  key={sz.id}
                  type="button"
                  onClick={() => onChangeFontScale?.(sz.id)}
                  className={`wn-compass-pill ${mushafFontScale === sz.id ? 'is-selected' : ''}`}
                >
                  <span>{sz.label}</span>
                </button>
              ))}

              {!isHost &&
                [
                  { id: 'auto', label: c.toneAuto || 'Auto lighting' },
                  { id: 'parchment', label: c.toneParchment || 'Warm parchment' },
                  { id: 'night', label: c.toneNight || 'Calm night sanctuary' },
                ].map((tn) => (
                  <button
                    key={tn.id}
                    type="button"
                    onClick={() => onChangeSurfaceTone?.(tn.id)}
                    className={`wn-compass-pill ${learnerSurfaceTone === tn.id ? 'is-selected' : ''}`}
                  >
                    <span>{tn.label}</span>
                  </button>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { val: 1, label: c.volFull || '🔊 Qari 100%' },
                { val: 0.4, label: c.volSoft || '🔉 Soft 40%' },
                { val: 0, label: c.volMute || '🔇 Mute Qari locally' },
              ].map((vol) => (
                <button
                  key={String(vol.val)}
                  type="button"
                  onClick={() => onChangeQariVolume?.(vol.val)}
                  className={`wn-compass-pill ${Number(qariVolume) === vol.val ? 'is-selected' : ''}`}
                >
                  <span>{vol.label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* 4. Bandwidth mode & End / Leave */}
          <div className="wn-compass-footer">
            {hasLiveKitMedia ? (
              <button type="button" onClick={onToggleLowData} className="wn-compass-pill">
                <Wifi size={14} aria-hidden="true" />
                <span>
                  {lowDataMode
                    ? (c.lowDataOffBtn || 'Disable low-data mode ✓')
                    : (c.lowDataOnBtn || 'Low-data mode (Audio + Mushaf)')}
                </span>
              </button>
            ) : !isChildMode && !isEmbeddedMobile ? (
              <span className="hidden md:inline text-xs text-[var(--wn-text-secondary)]">
                {c.quickOpenHintPrefix || 'Quick open:'}{' '}
                <kbd className="px-1.5 py-0.5 rounded border border-[var(--wn-border)]" dir="ltr">{isMac ? '⌘K' : 'Ctrl+K'}</kbd>
              </span>
            ) : <span />}

            {!isObserver && onEndOrLeave && (
              <button
                type="button"
                onClick={() => {
                  onClose?.();
                  onEndOrLeave();
                }}
                className="wn-compass-end-btn"
              >
                {showEndButton ? <CheckCircle2 size={15} aria-hidden="true" /> : <PhoneOff size={15} aria-hidden="true" />}
                <span>
                  {showEndButton
                    ? (isTrainingRoom ? (tr.endTrainingBtn || c.endAndEvaluateBtn || 'End training') : (c.endAndEvaluateBtn || t.live?.room?.endAndEvaluate || 'End & Evaluate'))
                    : (isTrainingRoom ? (tr.leaveTrainingBtn || c.leaveCircleBtn || 'Leave training') : (c.leaveCircleBtn || t.live?.leave || 'Leave circle'))}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
