import { Mic, Users } from 'lucide-react';
import { getAvatarEmoji } from '../../utils/childDisplay';
import { fmtTpl } from '../../components/classroom/classroomQuranContent';
import { useI18n } from '../../i18n';

function shortChildName(fullName, fallback) {
  const clean = String(fullName || '').trim();
  if (!clean) return fallback;
  return clean.split(/\s+/)[0] || clean;
}

/**
 * Shared family device switcher bar inside the live classroom.
 * Switches the active sibling context for hand-raise, games, chat, and pointer
 * without disconnecting or remounting the shared LiveKit room.
 */
export default function FamilySharedDeviceBar({
  sharedChildren = [],
  activeChildId = '',
  activeReciterId = '',
  onSelectChild,
}) {
  const { t } = useI18n();
  if (!Array.isArray(sharedChildren) || sharedChildren.length < 2) {
    return null;
  }

  const cleanActiveId = String(activeChildId || '').replace(/^student:/, '').trim();
  const cleanReciterId = String(activeReciterId || '').replace(/^student:/, '').trim();
  const sd = t?.live?.sharedDevice || {};
  const fallbackName = sd.childFallbackName || 'Child';
  const switcherLabel = sd.switcherAriaLabel || 'Switch active child on shared device';
  const headerLabel = sd.header || 'Shared family device · Active learner:';
  const groupLabel = sd.groupAriaLabel || 'Choose active sibling';
  const recitingLabel = sd.recitingNow || 'Reciting now';
  const interactAsLabel = (childName, reciting) => fmtTpl(
    reciting
      ? (sd.interactAsReciting || 'Interact as {name} — reciting now')
      : (sd.interactAs || 'Interact as {name}'),
    { name: childName }
  );

  return (
    <div
      role="region"
      aria-label={switcherLabel}
      className="w-full border-b border-[var(--wn-border-mint)] bg-[var(--wn-surface)]/95 backdrop-blur px-3 py-2 flex flex-wrap items-center justify-between gap-2 z-30"
    >
      <div className="flex items-center gap-2 min-w-0 text-xs font-bold text-[var(--wn-heading)]">
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] border border-[var(--wn-border-mint)]"
          aria-hidden="true"
        >
          <Users size={15} />
        </span>
        <span className="truncate">
          {headerLabel}
        </span>
      </div>

      <div
        role="group"
        aria-label={groupLabel}
        className="flex flex-wrap items-center gap-2"
      >
        {sharedChildren.map((child) => {
          const cid = String(child?.id || '').trim();
          const isSelected = Boolean(cid && cid === cleanActiveId);
          const isReciting = Boolean(cid && cleanReciterId && cid === cleanReciterId);
          const label = shortChildName(child?.name, fallbackName);
          const emoji = getAvatarEmoji(child?.avatarPreset, label.charAt(0));

          return (
            <button
              key={cid}
              type="button"
              onClick={() => onSelectChild?.(cid)}
              aria-pressed={isSelected}
              aria-label={interactAsLabel(child?.name || label, isReciting)}
              className={`min-h-[44px] px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)] ${
                isSelected
                  ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)] shadow-sm'
                  : 'bg-[var(--wn-surface-soft)] text-[var(--wn-heading)] border-[var(--wn-border-mint)] hover:bg-[var(--wn-emerald-soft)]'
              }`}
            >
              <span
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-sm ${
                  isSelected
                    ? 'bg-[var(--wn-surface)]/20 text-[var(--wn-text-inverse)]'
                    : 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                }`}
                aria-hidden="true"
              >
                {emoji}
              </span>
              <span className="truncate max-w-[110px]">{label}</span>
              {isReciting ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    isSelected
                      ? 'bg-[var(--wn-gold)] text-[var(--wn-emerald-deep)]'
                      : 'bg-[var(--wn-gold-soft)] text-[var(--wn-text-gold)] border border-[var(--wn-gold)]/40'
                  }`}
                >
                  <Mic size={11} aria-hidden="true" />
                  <span>{recitingLabel}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
