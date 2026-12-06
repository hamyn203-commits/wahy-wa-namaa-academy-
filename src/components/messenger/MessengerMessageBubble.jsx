import { useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  Pin,
  Reply,
  SmilePlus,
  Star,
  Trash2,
} from 'lucide-react';
import { resolveIntlLocale } from '../../lib/locale';
import MessengerVoiceBubble from './MessengerVoiceBubble';
import MessengerAttachmentView, { ActivityCardBubble, AyahCardBubble } from './MessengerAttachmentView';

const REACTION_EMOJIS = ['🌟', '✅', '🤲', '❤️', '👍', '👏'];

function DeliveryTick({ status, optimistic }) {
  if (optimistic) {
    return <Clock size={12} className="opacity-75" aria-hidden="true" />;
  }
  if (status === 'read') {
    return <CheckCheck size={14} className="text-[var(--wn-gold)] drop-shadow-sm" aria-hidden="true" />;
  }
  if (status === 'delivered') {
    return <CheckCheck size={14} className="opacity-85" aria-hidden="true" />;
  }
  return <Check size={13} className="opacity-80" aria-hidden="true" />;
}

export default function MessengerMessageBubble({
  conversationId,
  message,
  locale = 'ar',
  labels,
  canInteract = true,
  canPin = false,
  canModerate = false,
  canAddTimestampNote = false,
  highlighted = false,
  autoPlayTriggerId,
  onEndedAutoNext,
  onReply,
  onReact,
  onToggleStar,
  onPin,
  onEdit,
  onDelete,
  onJumpToMessage,
  onJumpToContext,
  onActionFocusComposer,
  onAddTimestampNote,
}) {
  const [showReactions, setShowReactions] = useState(false);
  const isMe = Boolean(message.isMe);
  const isDeleted = Boolean(message.isDeleted);

  const groupedReactions = (message.reactions || []).reduce((acc, r) => {
    acc[r.emoji] = (acc[r.emoji] || 0) + 1;
    return acc;
  }, {});

  const copyText = () => {
    if (message.text && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(message.text).catch(() => {});
    }
  };

  const canEditOwn =
    isMe &&
    !isDeleted &&
    message.kind === 'text';

  return (
    <div
      id={`wn-msg-${message._id}`}
      className={`group flex flex-col ${isMe ? 'items-start' : 'items-end'} transition-colors ${
        highlighted ? 'bg-[var(--wn-gold-soft)]/60 rounded-2xl p-1' : ''
      }`}
    >
      <div className="relative max-w-[86%] sm:max-w-[74%]">
        <div
          className={`rounded-2xl px-3.5 py-2.5 shadow-sm transition ${
            isDeleted
              ? 'bg-[var(--wn-surface-sunken)] text-[var(--wn-text-tertiary)] italic border border-[var(--wn-border)]'
              : isMe
                ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)] rounded-ss-sm'
                : 'bg-[var(--wn-surface)] text-[var(--wn-text-primary)] border border-[var(--wn-border)] rounded-se-sm'
          }`}
        >
          {/* Sender Header */}
          <div className="flex items-center justify-between gap-3 mb-1 text-[11px]">
            <span className={`font-bold ${isMe ? 'text-[var(--wn-mint)]' : 'text-[var(--wn-heading)]'}`}>
              {isMe ? labels.you : message.senderName}
            </span>
            {message.recipientScope === 'teacher_only' && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]">
                {labels.privateToTeacher}
              </span>
            )}
          </div>

          {/* Quoted Reply Preview */}
          {!isDeleted && message.replyTo?.messageId && (
            <button
              type="button"
              onClick={() => onJumpToMessage?.(message.replyTo.messageId)}
              className={`w-full text-start mb-2 rounded-lg px-2.5 py-1.5 border-s-4 text-xs cursor-pointer block ${
                isMe
                  ? 'bg-[var(--wn-emerald-dark)] border-[var(--wn-gold)] text-[var(--wn-white)]'
                  : 'bg-[var(--wn-surface-sunken)] border-[var(--wn-emerald)] text-[var(--wn-text-primary)]'
              }`}
            >
              <strong className="block truncate text-[11px]">{message.replyTo.senderName || labels.replyingTo}</strong>
              <span className="block truncate opacity-85">{message.replyTo.textSnippet}</span>
            </button>
          )}

          {/* Body */}
          {isDeleted ? (
            <p className="text-xs py-0.5">{labels.deletedMsg}</p>
          ) : (
            <>
              {message.kind === 'voice' && (
                <MessengerVoiceBubble
                  conversationId={conversationId}
                  message={message}
                  canAddTimestampNote={canAddTimestampNote}
                  labels={labels}
                  onAddTimestampNote={onAddTimestampNote}
                  onEndedAutoNext={onEndedAutoNext}
                  autoPlayTriggerId={autoPlayTriggerId}
                />
              )}

              {['image', 'video', 'pdf'].includes(message.kind) && (
                <MessengerAttachmentView
                  kind={message.kind}
                  attachment={message.attachment}
                  labels={labels}
                />
              )}

              {message.kind === 'ayah_card' && (
                <AyahCardBubble ayahCard={message.ayahCard} isMe={isMe} labels={labels} />
              )}

              {['session_summary', 'homework_card'].includes(message.kind) && (
                <ActivityCardBubble
                  kind={message.kind}
                  activityCard={message.activityCard}
                  isMe={isMe}
                  labels={labels}
                  onActionFocusComposer={onActionFocusComposer}
                />
              )}

              {message.text ? (
                <div className="mt-0.5">
                  <p className="text-sm whitespace-pre-wrap leading-relaxed break-words">
                    {message.translation || message.text}
                  </p>
                  {message.translation && message.translation !== message.text && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[11px] opacity-80">
                        {labels.originalText}
                      </summary>
                      <p className="text-xs mt-0.5 opacity-85 whitespace-pre-wrap">{message.text}</p>
                    </details>
                  )}
                </div>
              ) : null}
            </>
          )}

          {/* Timestamp + Star + Edited + Read Receipt */}
          <div className={`mt-1.5 flex items-center justify-between gap-2 text-[10px] ${
            isMe ? 'text-[var(--wn-mint)]' : 'text-[var(--wn-text-tertiary)]'
          }`}>
            {!canInteract && onJumpToContext ? (
              <button
                type="button"
                onClick={() => onJumpToContext(message)}
                className="font-bold underline cursor-pointer"
              >
                {labels.jumpToContext}
              </button>
            ) : <span />}

            <span className="inline-flex items-center gap-1.5">
              {message.isStarred && <Star size={11} className="fill-[var(--wn-gold)] text-[var(--wn-gold)]" aria-hidden="true" />}
              {message.editedAt && !isDeleted && <span>({labels.edited})</span>}
              <span>
                {new Date(message.createdAt).toLocaleTimeString(resolveIntlLocale(locale), {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
              {isMe && !isDeleted && (
                <DeliveryTick status={message.deliveryStatus} optimistic={message._optimistic} />
              )}
            </span>
          </div>
        </div>

        {/* Reactions Pills */}
        {!isDeleted && Object.keys(groupedReactions).length > 0 && (
          <div className={`flex flex-wrap gap-1 mt-1 ${isMe ? 'justify-start' : 'justify-end'}`}>
            {Object.entries(groupedReactions).map(([emoji, count]) => (
              <button
                key={emoji}
                type="button"
                onClick={() => canInteract && onReact?.(message._id, emoji)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs bg-[var(--wn-surface)] border border-[var(--wn-border)] shadow-xs cursor-pointer hover:border-[var(--wn-emerald)]"
              >
                <span>{emoji}</span>
                {count > 1 && <span className="font-bold text-[10px] text-[var(--wn-text-secondary)]">{count}</span>}
              </button>
            ))}
          </div>
        )}

        {/* Hover / Focus Quick Action Toolbar */}
        {!isDeleted && canInteract && !message._optimistic && (
          <div
            className={`mt-1 flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity ${
              isMe ? 'justify-start' : 'justify-end'
            }`}
          >
            <button
              type="button"
              onClick={() => onReply?.(message)}
              title={labels.actions.reply}
              aria-label={labels.actions.reply}
              className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-emerald)] inline-flex items-center justify-center cursor-pointer"
            >
              <Reply size={13} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setShowReactions((v) => !v)}
              title={labels.actions.react}
              aria-label={labels.actions.react}
              className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-emerald)] inline-flex items-center justify-center cursor-pointer"
            >
              <SmilePlus size={13} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onToggleStar?.(message._id)}
              title={message.isStarred ? labels.actions.unstar : labels.actions.star}
              aria-label={labels.actions.star}
              className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-gold-dark)] inline-flex items-center justify-center cursor-pointer"
            >
              <Star size={13} className={message.isStarred ? 'fill-[var(--wn-gold)] text-[var(--wn-gold-dark)]' : ''} aria-hidden="true" />
            </button>

            {canPin && message.recipientScope !== 'teacher_only' && (
              <button
                type="button"
                onClick={() => onPin?.(message._id)}
                title={labels.actions.pin}
                aria-label={labels.actions.pin}
                className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-emerald)] inline-flex items-center justify-center cursor-pointer"
              >
                <Pin size={13} aria-hidden="true" />
              </button>
            )}

            {message.text && (
              <button
                type="button"
                onClick={copyText}
                title={labels.actions.copy}
                aria-label={labels.actions.copy}
                className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-emerald)] inline-flex items-center justify-center cursor-pointer"
              >
                <Copy size={12} aria-hidden="true" />
              </button>
            )}

            {canEditOwn && (
              <button
                type="button"
                onClick={() => onEdit?.(message)}
                title={labels.actions.edit}
                aria-label={labels.actions.edit}
                className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-emerald)] inline-flex items-center justify-center cursor-pointer"
              >
                <Edit3 size={12} aria-hidden="true" />
              </button>
            )}

            {(isMe || canModerate) && (
              <button
                type="button"
                onClick={() => onDelete?.(message._id)}
                title={labels.actions.delete}
                aria-label={labels.actions.delete}
                className="w-7 h-7 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-danger)] hover:bg-[var(--wn-danger-soft)] inline-flex items-center justify-center cursor-pointer"
              >
                <Trash2 size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {/* Emoji Reaction Picker Popover */}
        {showReactions && (
          <div className={`mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border-strong)] shadow-lg ${
            isMe ? 'ms-0' : 'me-0'
          }`}>
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  setShowReactions(false);
                  onReact?.(message._id, emoji);
                }}
                className="w-8 h-8 rounded-full hover:bg-[var(--wn-emerald-soft)] text-base inline-flex items-center justify-center cursor-pointer transition-transform hover:scale-110"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
