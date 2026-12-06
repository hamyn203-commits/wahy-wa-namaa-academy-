import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, Award, X, Sparkles, BookOpen, Trophy, CheckCircle2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import { SPIRITUAL_BADGES, SESSION_RITUALS } from './classroomGamesData';
import { fmtTpl } from './classroomQuranContent';
import useModalFocusTrap from './useModalFocusTrap';

/**
 * Floating spiritual badges, attentive listener alerts, and opening/closing Dua rituals.
 * Localized across all 9 locales while preserving authentic Arabic Duas.
 */
export default function LiveEncouragementOverlay({
  isTeacher = false,
  hideTeacherToolbar = false,
  engagement,
  tajweedLabState,
  pinnedMistakes = [],
  onSendReaction,
  onRewardListener,
  onClearListeners,
  onTriggerRitual,
  dir,
}) {
  const { t, isRTL } = useI18n();
  const ov = t.live?.overlay || {};
  const resolvedDir = dir || (isRTL ? 'rtl' : 'ltr');

  const [floatingBadge, setFloatingBadge] = useState(null);
  const [dismissedRitualType, setDismissedRitualType] = useState('');
  const lastSeenReactionIdRef = useRef('');
  const hideTimerRef = useRef(null);

  const lastReaction = engagement?.lastReaction || null;
  const listenerAlerts = Array.isArray(engagement?.activeListenerAlerts) ? engagement.activeListenerAlerts : [];
  const visitedPages = Array.isArray(engagement?.visitedPages) ? engagement.visitedPages : [1];
  const totalStars = engagement?.totalStars || 0;
  const resolvedMistakesCount = Number(engagement?.resolvedMistakesCount) || 0;
  const ritualType = tajweedLabState?.ritualType || 'none';

  useEffect(() => {
    setDismissedRitualType('');
  }, [ritualType]);

  useEffect(
    () => () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    },
    []
  );

  useEffect(() => {
    if (!lastReaction?.id || lastReaction.id === lastSeenReactionIdRef.current) return;
    if (Date.now() - (lastReaction.timestamp || 0) > 12000) {
      lastSeenReactionIdRef.current = lastReaction.id;
      return;
    }
    lastSeenReactionIdRef.current = lastReaction.id;
    setFloatingBadge(lastReaction);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      setFloatingBadge(null);
      hideTimerRef.current = null;
    }, 4000);
  }, [lastReaction]);

  const ritualData =
    ritualType !== dismissedRitualType
      ? (ritualType === 'opening'
          ? SESSION_RITUALS.opening
          : ritualType === 'closing'
            ? SESSION_RITUALS.closing
            : null)
      : null;

  const handleCloseRitual = useCallback(() => {
    setDismissedRitualType(ritualType);
    if (isTeacher) {
      onTriggerRitual?.('none');
    }
  }, [ritualType, isTeacher, onTriggerRitual]);

  const ritualDialogRef = useModalFocusTrap(Boolean(ritualData), handleCloseRitual);

  const triggerOrToggleRitual = (targetType) => {
    if (ritualType === targetType && dismissedRitualType !== targetType) {
      setDismissedRitualType(targetType);
      onTriggerRitual?.('none');
      return;
    }
    setDismissedRitualType('');
    onTriggerRitual?.(targetType);
  };

  const localizedBadgeText = floatingBadge
    ? (ov.badges?.[floatingBadge.badgeKey] || floatingBadge.label)
    : '';

  const ritualTitleText = ritualData
    ? (ritualType === 'opening'
        ? (ov.openingTitle || ritualData.titleEn)
        : (ov.closingTitle || ritualData.titleEn))
    : '';

  const ritualNoteText = ritualData
    ? (ritualType === 'opening'
        ? (ov.openingNote || 'Renew your sincere intention to learn and listen attentively to the Book of Allah.')
        : (ov.closingNote || 'May Allah bless your effort and make what you recited a light for you.'))
    : '';

  return (
    <>
      {/* Floating spiritual praise badge */}
      <AnimatePresence>
        {floatingBadge && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 28, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -24, scale: 0.94 }}
            style={{ zIndex: 240 }}
            className="fixed top-28 inset-x-0 pointer-events-none flex justify-center px-4"
            dir={resolvedDir}
          >
            <div className="px-5 py-3 rounded-2xl border-2 border-[var(--wn-gold)] bg-[var(--wn-surface)] text-[var(--wn-heading)] shadow-2xl flex items-center gap-3 max-w-sm">
              <span className="text-2xl sm:text-3xl shrink-0">{floatingBadge.emoji}</span>
              <div className="min-w-0">
                <p className="font-bold text-sm sm:text-base text-[var(--wn-heading)] truncate">
                  {localizedBadgeText}
                </p>
                {floatingBadge.targetName && (
                  <p className="text-xs text-[var(--wn-badge-gold-text)] font-semibold truncate">
                    {floatingBadge.targetName}
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Non-intrusive attentive listener banner for host */}
      {isTeacher && listenerAlerts.length > 0 && (
        <div
          style={{ zIndex: 235 }}
          className="fixed top-12 inset-x-0 pointer-events-none flex justify-center px-3"
          dir={resolvedDir}
        >
          <div className="pointer-events-auto max-w-2xl px-3.5 py-2 rounded-2xl bg-[var(--wn-gold-soft)] border-2 border-[var(--wn-gold)] shadow-xl flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--wn-badge-gold-text)]">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <Bell size={15} className="shrink-0" aria-hidden="true" />
              <span className="font-bold">{ov.attentiveListener || 'Attentive listener:'}</span>
              {listenerAlerts.slice(0, 4).map((al) => (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => onRewardListener?.(al.id)}
                  className="min-h-[40px] px-3 py-1 rounded-xl bg-[var(--wn-surface)] border border-[var(--wn-gold)] text-[var(--wn-heading)] font-bold inline-flex items-center gap-1 cursor-pointer"
                  title={ov.rewardListenerTitle || 'Click to award an Attentive Listener star'}
                >
                  <span>
                    {fmtTpl(ov.listenerStudentPage || '{name} ({abbr} {page})', {
                      name: al.studentName,
                      abbr: t.live?.mushaf?.pageAbbr || 'p.',
                      page: al.page,
                    })}
                  </span>
                  <Award size={13} className="text-[var(--wn-text-gold)]" aria-hidden="true" />
                  <span>+⭐</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClearListeners}
              className="min-h-[40px] px-3 rounded-xl hover:bg-[var(--wn-surface)] font-bold cursor-pointer"
            >
              {ov.clearBtn || 'Clear'}
            </button>
          </div>
        </div>
      )}

      {/* Optional desktop teacher toolbar */}
      {isTeacher && !hideTeacherToolbar && (
        <div
          className="hidden md:flex px-3 py-1.5 bg-[var(--wn-surface-dark)] border-b border-white/10 items-center justify-between gap-2 overflow-x-auto scrollbar-hide shrink-0"
          dir={resolvedDir}
        >
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-bold text-[var(--wn-mint)] me-1 inline-flex items-center gap-1">
              <Sparkles size={12} aria-hidden="true" />
              {ov.instantPraise || 'Instant praise:'}
            </span>
            {SPIRITUAL_BADGES.map((b) => {
              const bLabel = ov.badges?.[b.key] || b.labelEn;
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() =>
                    onSendReaction?.({
                      badgeKey: b.key,
                      label: bLabel,
                      emoji: b.emoji,
                      starsDelta: b.stars,
                    })
                  }
                  className="min-h-[36px] px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-[var(--wn-text-inverse)] text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
                >
                  <span>{b.emoji}</span>
                  <span>{bLabel}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => triggerOrToggleRitual('opening')}
              className={`min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap transition ${
                ritualType === 'opening' && ritualData
                  ? 'bg-[var(--wn-gold)] text-[var(--wn-emerald-deep)]'
                  : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200'
              }`}
            >
              {ov.openingDuaBtn || '🤲 Opening Dua'}
            </button>
            <button
              type="button"
              onClick={() => triggerOrToggleRitual('closing')}
              className={`min-h-[36px] px-2.5 py-1 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap transition ${
                ritualType === 'closing' && ritualData
                  ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                  : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-100'
              }`}
            >
              {ov.closingHarvestBtn || '📜 Harvest & Closing Dua'}
            </button>
          </div>
        </div>
      )}

      {/* Opening / Closing Dua & Harvest modal */}
      <AnimatePresence>
        {ritualData && (
          <motion.div
            ref={ritualDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={ritualTitleText}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            style={{ zIndex: 260 }}
            onClick={handleCloseRitual}
            className="fixed inset-0 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-sm"
            dir={resolvedDir}
          >
            <motion.div
              initial={{ scale: 0.95, y: 12 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[86dvh] overflow-y-auto rounded-2xl border-2 border-[var(--wn-gold)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] p-5 sm:p-6 space-y-4 text-center shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]">
                  {ov.etiquetteBadge || 'Quran Circle Etiquette'}
                </span>
                <button
                  type="button"
                  onClick={handleCloseRitual}
                  className="min-w-[44px] min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] hover:bg-[var(--wn-danger-soft)] hover:text-[var(--wn-text-danger)] inline-flex items-center justify-center cursor-pointer transition"
                  aria-label={ov.closeDuaAria || t.common?.close || 'Close'}
                  title={ov.closeDuaTitle || 'Close and return to session'}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>

              <h3 className="text-lg sm:text-xl font-bold text-[var(--wn-heading)]">{ritualTitleText}</h3>
              <p
                className="p-4 rounded-2xl bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] font-serif text-lg sm:text-xl leading-loose text-[var(--wn-heading)]"
                dir="rtl"
              >
                {ritualData.duaAr}
              </p>
              <p className="text-xs text-[var(--wn-text-secondary)]">{ritualNoteText}</p>

              {ritualType === 'closing' && (
                <div className="p-3.5 rounded-2xl bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] grid grid-cols-3 gap-2 text-center">
                  <div>
                    <BookOpen size={16} className="mx-auto text-[var(--wn-emerald)] mb-1" aria-hidden="true" />
                    <div className="text-base font-bold text-[var(--wn-heading)]">{visitedPages.length}</div>
                    <div className="text-[11px] text-[var(--wn-text-secondary)]">
                      {ov.studiedPages || 'Pages studied'}
                    </div>
                  </div>
                  <div>
                    <Trophy size={16} className="mx-auto text-[var(--wn-text-gold)] mb-1" aria-hidden="true" />
                    <div className="text-base font-bold text-[var(--wn-heading)]">{totalStars} ⭐</div>
                    <div className="text-[11px] text-[var(--wn-text-secondary)]">
                      {ov.excellenceStars || 'Excellence stars'}
                    </div>
                  </div>
                  <div>
                    <Sparkles size={16} className="mx-auto text-[var(--wn-emerald)] mb-1" aria-hidden="true" />
                    <div className="text-base font-bold text-[var(--wn-heading)]">
                      {resolvedMistakesCount > 0 ? resolvedMistakesCount : pinnedMistakes.length}
                    </div>
                    <div className="text-[11px] text-[var(--wn-text-secondary)]">
                      {resolvedMistakesCount > 0 || pinnedMistakes.length === 0
                        ? (ov.resolvedNotes || 'Mastered notes')
                        : (ov.reviewNotes || 'Notes to review')}
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-1 flex flex-col sm:flex-row items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleCloseRitual}
                  className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-white)] text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                >
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <span>
                    {isTeacher
                      ? ritualType === 'opening'
                        ? (ov.amenStartBtn || 'Ameen — Begin session & open Mushaf')
                        : (ov.amenCloseBtn || 'Ameen — Close card & return to room')
                      : (ov.amenFollowBtn || 'Ameen — Continue to Mushaf')}
                  </span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
