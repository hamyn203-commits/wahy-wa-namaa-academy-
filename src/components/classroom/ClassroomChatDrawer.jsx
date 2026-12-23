import { useState, useEffect, useRef } from 'react';
import { MessageSquare, Send, X, Pin, Shield, AlertTriangle, Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n';
import { inspectMessage } from './ChatSafetyFilter';
import { resolveIntlLocale } from '../../lib/locale';
import useModalFocusTrap from './useModalFocusTrap';
import {
  classroomActionErrorMessage,
  normalizeClassroomActionError,
} from './classroomActionError';

const DEFAULT_TEACHER_CHIPS_EN = [
  'MashaAllah, blessed recitation 🌟',
  'Please repeat the verse calmly',
  'Watch Madd and Ghunnah timing',
  'Go ahead and begin, audio is clear',
];

const DEFAULT_STUDENT_CHIPS_EN = [
  'Audio is clear, teacher',
  'May I ask a question after reciting?',
  'Jazakum Allahu khayran',
];

/**
 * Synced classroom chat drawer — localized across all 9 locales with safety filter.
 */
export default function ClassroomChatDrawer({
  isOpen,
  onClose,
  mode = 'sheet',
  isHost = false,
  isObserver = false,
  currentUserId = '',
  chatMode = 'teacher_only',
  pinnedNotice = '',
  messages = [],
  onSendMessage,
  onUpdatePinnedNotice,
  locale: propLocale,
  dir: propDir,
}) {
  const { locale: ctxLocale, dir: ctxDir, t } = useI18n();
  const locale = propLocale || ctxLocale || 'en';
  const resolvedDir = propDir || ctxDir || 'ltr';
  const cd = t.live?.chatDrawer || {};

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [safetyWarning, setSafetyWarning] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [editingPin, setEditingPin] = useState(false);
  const [pinDraft, setPinDraft] = useState(pinnedNotice || '');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinCanRetry, setPinCanRetry] = useState(false);
  const bottomRef = useRef(null);
  const roomLabels = t.live?.room || {};

  useEffect(() => {
    setPinDraft(pinnedNotice || '');
  }, [pinnedNotice]);

  useEffect(() => {
    if (isOpen || mode === 'sidebar') {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, mode, messages.length]);

  const sheetDialogRef = useModalFocusTrap(Boolean(isOpen && mode === 'sheet'), onClose);

  if (mode === 'sheet' && !isOpen) return null;

  const cleanMe = String(currentUserId || '').replace(/^student:/, '');
  const isLockedForLearner = !isHost && chatMode === 'locked';

  const submitText = async (textToSend) => {
    const clean = String(textToSend || '').trim();
    if (!clean || isObserver || isLockedForLearner || sending) return;

    const check = inspectMessage(clean);
    if (!check.isSafe) {
      const reasonText = check.reasonKey ? t.live?.chatSafety?.[check.reasonKey] : '';
      const warnText = t.live?.chatSafety?.[check.warningKey] || check.warning;
      setSafetyWarning(reasonText ? `${reasonText} — ${warnText}` : warnText);
      return;
    }

    setSafetyWarning('');
    setErrorMsg('');
    setSending(true);
    try {
      await onSendMessage?.(clean);
      setDraft('');
    } catch (err) {
      setErrorMsg(err?.message || t.live?.room?.chatSendError || 'Could not send message right now.');
    } finally {
      setSending(false);
    }
  };

  const savePinnedNotice = async (rawValue) => {
    if (!isHost || pinSaving) return;
    const cleanPin = String(rawValue ?? '').trim();
    if (cleanPin) {
      const check = inspectMessage(cleanPin);
      if (!check.isSafe) {
        setSafetyWarning(t.live?.chatSafety?.[check.warningKey] || check.warning);
        return;
      }
    }
    setPinSaving(true);
    setPinError('');
    setPinCanRetry(false);
    try {
      const result = await onUpdatePinnedNotice?.(cleanPin);
      if (result && result.ok === false) {
        const info = normalizeClassroomActionError(result.error || {}, 'Could not save the pinned notice.');
        setPinCanRetry(info.autoRetryable !== false && !info.statusUnknown);
        setPinError(
          classroomActionErrorMessage(info, roomLabels, roomLabels.actionFailed || 'Could not save the pinned notice.')
        );
        return;
      }
      setEditingPin(false);
    } catch (error) {
      const info = normalizeClassroomActionError(error, 'Could not save the pinned notice.');
      setPinCanRetry(info.autoRetryable !== false && !info.statusUnknown);
      setPinError(
        classroomActionErrorMessage(info, roomLabels, roomLabels.actionFailed || 'Could not save the pinned notice.')
      );
    } finally {
      setPinSaving(false);
    }
  };

  const handleSavePin = async (e) => {
    e.preventDefault();
    await savePinnedNotice(pinDraft);
  };

  const teacherChips = Array.isArray(cd.teacherQuickChips) && cd.teacherQuickChips.length > 0
    ? cd.teacherQuickChips
    : DEFAULT_TEACHER_CHIPS_EN;
  const studentChips = Array.isArray(cd.studentQuickChips) && cd.studentQuickChips.length > 0
    ? cd.studentQuickChips
    : DEFAULT_STUDENT_CHIPS_EN;
  const quickChips = isHost ? teacherChips : (!isObserver && !isLockedForLearner ? studentChips : []);

  const panelContent = (
    <div className={`wn-classroom-chat ${mode === 'sidebar' ? 'is-sidebar' : 'is-sheet'}`} dir={resolvedDir}>
      <div className="wn-classroom-chat__head">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <MessageSquare size={16} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
            <h3 className="font-bold text-sm text-[var(--wn-heading)] truncate">
              {cd.title || t.live?.chat || 'Circle Chat'}
            </h3>
          </div>
          <p className="text-xs text-[var(--wn-text-secondary)] truncate mt-0.5">
            {chatMode === 'locked'
              ? (cd.modeLockedDesc || '🔒 Chat is currently locked for recitation focus')
              : chatMode === 'teacher_only'
                ? (cd.modeTeacherOnlyDesc || '🛡️ Student messages go privately to the tutor')
                : (cd.modeEveryoneDesc || 'Open to tutor and students')}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isHost && (
            <button
              type="button"
              onClick={() => setEditingPin((v) => !v)}
              className="wn-chat-icon-btn"
              title={cd.pinNoticeTitle || 'Pin today’s passage or note above chat'}
              aria-label={cd.pinNoticeAria || 'Pin message'}
            >
              <Pin size={15} aria-hidden="true" />
            </button>
          )}
          {mode === 'sheet' && (
            <button
              type="button"
              onClick={onClose}
              className="wn-chat-icon-btn"
              aria-label={t.common?.close || 'Close'}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Host pin notice form */}
      {isHost && editingPin && (
        <form onSubmit={handleSavePin} className="p-2.5 bg-[var(--wn-gold-soft)] border-b border-[var(--wn-border)] space-y-1.5">
          <div className="flex gap-1.5">
            <input
              type="text"
              value={pinDraft}
              onChange={(e) => {
                setPinDraft(e.target.value);
                if (pinError) setPinError('');
              }}
              disabled={pinSaving}
              placeholder={cd.pinPlaceholder || 'e.g., Today’s passage: Surah Al-Mulk 1–15...'}
              className="flex-1 min-h-[40px] px-2.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs text-[var(--wn-text-primary)]"
            />
            <button
              type="submit"
              disabled={pinSaving}
              className="min-h-[40px] px-3 rounded-lg bg-[var(--wn-emerald)] text-[var(--wn-white)] text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {pinSaving ? (t.common?.submitting || 'Saving…') : (cd.pinSaveBtn || 'Pin')}
            </button>
            {pinnedNotice && (
              <button
                type="button"
                disabled={pinSaving}
                onClick={() => savePinnedNotice('')}
                className="min-h-[40px] px-2.5 rounded-lg bg-[var(--wn-surface)] border border-[var(--wn-border)] text-xs font-bold text-[var(--wn-text-danger)] cursor-pointer disabled:opacity-50"
              >
                {cd.pinClearBtn || 'Clear'}
              </button>
            )}
          </div>
          {pinError && (
            <div
              role="alert"
              data-testid="chat-pin-error"
              className="rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--wn-status-danger-text)] flex flex-wrap items-center gap-2"
            >
              <span>{pinError}</span>
              {pinCanRetry && (
                <button
                  type="button"
                  onClick={() => savePinnedNotice(pinDraft)}
                  disabled={pinSaving}
                  className="min-h-[32px] px-2 rounded-md border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] cursor-pointer disabled:opacity-50"
                >
                  {t.common?.retry || 'Retry'}
                </button>
              )}
            </div>
          )}
        </form>
      )}

      {/* Pinned teacher notice */}
      {pinnedNotice && !editingPin && (
        <div className="px-3 py-2 bg-[var(--wn-gold-soft)] border-b border-[var(--wn-gold)] flex items-start gap-2 text-xs text-[var(--wn-badge-gold-text)]">
          <Pin size={13} className="shrink-0 mt-0.5" aria-hidden="true" />
          <p className="font-bold leading-relaxed flex-1 min-w-0 break-words">{pinnedNotice}</p>
        </div>
      )}

      {/* Message history */}
      <div className="wn-classroom-chat__messages">
        {messages.length === 0 ? (
          <div className="wn-classroom-chat__empty">
            <Shield size={28} className="text-[var(--wn-emerald)] opacity-60" aria-hidden="true" />
            <p className="text-xs font-semibold text-[var(--wn-text-secondary)]">
              {cd.emptyMessages || t.live?.noMessages || 'No messages yet — chat is dedicated to recitation questions.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = Boolean(msg.isMe || (cleanMe && String(msg.senderId) === cleanMe));
            const fromTeacher = msg.senderRole === 'teacher' || msg.senderRole === 'admin';
            const timeLabel =
              msg.timestamp ||
              (msg.createdAt
                ? new Date(msg.createdAt).toLocaleTimeString(resolveIntlLocale(locale), {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '');

            return (
              <div
                key={msg.id}
                className={`wn-chat-bubble ${isMine ? 'is-mine' : fromTeacher ? 'is-teacher' : 'is-peer'}`}
              >
                <div className="wn-chat-bubble__meta">
                  <span className="font-bold inline-flex items-center gap-1">
                    {fromTeacher && <Sparkles size={11} aria-hidden="true" />}
                    <span>{isMine ? (t.live?.room?.meSender || 'Me') : msg.senderName || msg.sender}</span>
                    {msg.recipientScope === 'teacher_only' && !fromTeacher && (
                      <span className="opacity-75">{cd.privateToTeacherBadge || '• Private to tutor'}</span>
                    )}
                  </span>
                  <span className="opacity-70">{timeLabel}</span>
                </div>
                <p className="wn-chat-bubble__text">{msg.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Safety or send errors */}
      {safetyWarning && (
        <div role="alert" className="px-3 py-2 bg-[var(--wn-danger-soft)] border-t border-[var(--wn-border)] text-[var(--wn-text-danger)] text-xs flex items-start gap-2">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
          <p className="flex-1 min-w-0 leading-snug">{safetyWarning}</p>
          <button
            type="button"
            onClick={() => setSafetyWarning('')}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center cursor-pointer"
            aria-label={t.live?.chatSafetyDismiss || 'Dismiss alert'}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="px-3 py-1.5 bg-[var(--wn-danger-soft)] border-t border-[var(--wn-border)] text-[var(--wn-text-danger)] text-xs">
          {errorMsg}
        </div>
      )}

      {/* One-tap quick replies */}
      {quickChips.length > 0 && (
        <div className="px-2.5 py-2 border-t border-[var(--wn-border)] bg-[var(--wn-surface-soft)] flex flex-wrap items-center gap-1.5 shrink-0">
          {quickChips.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={sending}
              onClick={() => submitText(chip)}
              className="min-h-[38px] px-3 py-1 rounded-full border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] hover:bg-[var(--wn-mint)] text-[var(--wn-badge-emerald-text)] text-xs font-semibold cursor-pointer transition"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Composer */}
      {!isObserver && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitText(draft);
          }}
          className="wn-classroom-chat__form"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (safetyWarning) setSafetyWarning('');
              if (errorMsg) setErrorMsg('');
            }}
            disabled={isLockedForLearner || sending}
            placeholder={
              isLockedForLearner
                ? (cd.lockedInputPlaceholder || '🔒 Chat is currently locked')
                : (cd.inputPlaceholder || t.live?.room?.chatPlaceholder || 'Write a respectful note...')
            }
            className="wn-classroom-chat__input"
          />
          <button
            type="submit"
            disabled={isLockedForLearner || sending || !draft.trim()}
            className="wn-classroom-chat__send"
            aria-label={t.live?.chatSend || 'Send'}
          >
            <Send size={16} aria-hidden="true" />
          </button>
        </form>
      )}
    </div>
  );

  if (mode === 'sidebar') {
    return panelContent;
  }

  return (
    <div
      ref={sheetDialogRef}
      className="wn-classroom-chat-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={cd.title || t.live?.chat || 'Circle Chat'}
    >
      <div className="wn-classroom-chat-sheet-wrap" onClick={(e) => e.stopPropagation()}>
        {panelContent}
      </div>
    </div>
  );
}
