import { BellOff, Megaphone, MessageSquare, Pin, Search, Shield, Users } from 'lucide-react';
import { resolveIntlLocale } from '../../lib/locale';
import Skeleton from '../shared/Skeleton';
import TeacherAvatar from '../shared/TeacherAvatar';
import { formatSmartChatTime } from './messengerCache';

function ConversationTypeBadge({ type, myRole }) {
  if (myRole === 'guardian_observer') {
    return <Shield size={13} className="text-[var(--wn-gold-dark)] shrink-0" aria-hidden="true" />;
  }
  if (type === 'group_circle') {
    return <Users size={13} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />;
  }
  if (type === 'teacher_channel') {
    return <Megaphone size={13} className="text-[var(--wn-gold-dark)] shrink-0" aria-hidden="true" />;
  }
  return null;
}

export default function MessengerSidebar({
  conversations = [],
  activeId = '',
  folder = 'all',
  searchQuery = '',
  loading = false,
  locale = 'ar',
  viewerRole = 'student',
  typingMap = {},
  labels,
  onSelectFolder,
  onSearchChange,
  onSelectConversation,
}) {
  const isAr = locale === 'ar' || locale === 'ur' || locale === 'ku';
  const intlLocale = resolveIntlLocale(locale);
  const totalUnread = conversations.reduce((sum, c) => sum + Number(c.unreadCount || 0), 0);

  const folderItems = [
    { id: 'all', label: labels.folders.all },
    { id: 'unread', label: totalUnread > 0 ? `${labels.folders.unread} (${totalUnread})` : labels.folders.unread },
    { id: 'direct', label: labels.folders.direct },
    { id: 'circle', label: labels.folders.circle },
    { id: 'channel', label: labels.folders.channel },
    ...(viewerRole === 'guardian' || viewerRole === 'teacher'
      ? [{ id: 'guardian', label: labels.folders.guardian }]
      : []),
    { id: 'starred', label: labels.folders.starred },
  ];

  return (
    <aside className="flex flex-col h-full bg-[var(--wn-surface)] border-e border-[var(--wn-border)]">
      {/* Search Header */}
      <div className="p-3 border-b border-[var(--wn-border)] space-y-2.5">
        <div className="relative">
          <Search
            size={16}
            className="absolute top-1/2 -translate-y-1/2 start-3 text-[var(--wn-text-tertiary)] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange?.(e.target.value)}
            placeholder={labels.searchPlaceholder}
            className="w-full min-h-[40px] ps-9 pe-3 rounded-xl bg-[var(--wn-surface-sunken)] border border-[var(--wn-border)] text-xs text-[var(--wn-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]"
          />
        </div>

        {/* Telegram-Style Folder Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {folderItems.map((f) => {
            const active = folder === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onSelectFolder?.(f.id)}
                className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition ${
                  active
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                    : 'bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)] hover:bg-[var(--wn-emerald-soft)]'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Conversations List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--wn-border)]/60">
        {loading && conversations.length === 0 ? (
          <div className="p-3 space-y-3">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : conversations.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <MessageSquare size={28} className="mx-auto text-[var(--wn-emerald)] opacity-60" aria-hidden="true" />
            <p className="text-sm font-bold text-[var(--wn-heading)]">{labels.emptyInboxTitle}</p>
            <p className="text-xs text-[var(--wn-text-secondary)] leading-relaxed">{labels.emptyInboxDesc}</p>
          </div>
        ) : (
          conversations.map((conv) => {
            const selected = String(conv._id) === String(activeId) && folder !== 'starred';
            const titleText = isAr ? conv.title?.ar : (conv.title?.en || conv.title?.ar);
            const subText = isAr ? conv.subtitle?.ar : (conv.subtitle?.en || conv.subtitle?.ar);
            const liveTyping = typingMap[String(conv._id)];
            const timeStr = formatSmartChatTime(conv.lastMessageAt, intlLocale, labels);

            return (
              <button
                key={conv._id}
                type="button"
                onClick={() => onSelectConversation?.(conv._id)}
                className={`w-full text-start p-3 flex items-start gap-3 cursor-pointer transition ${
                  selected
                    ? 'bg-[var(--wn-emerald-soft)]'
                    : 'hover:bg-[var(--wn-surface-soft)]'
                }`}
              >
                {/* Real Teacher / User Avatar */}
                <TeacherAvatar
                  src={conv.avatar}
                  name={titleText}
                  alt={titleText}
                  size="sm"
                  className="w-11 h-11 rounded-full shrink-0 border border-[var(--wn-border-mint)]"
                />

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <ConversationTypeBadge type={conv.type} myRole={conv.myRole} />
                      <strong className="text-sm font-bold text-[var(--wn-text-primary)] truncate">
                        {titleText}
                      </strong>
                    </span>
                    <span className={`text-[10px] shrink-0 ${
                      conv.unreadCount > 0 ? 'font-bold text-[var(--wn-emerald)]' : 'text-[var(--wn-text-tertiary)]'
                    }`}>
                      {timeStr}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 mt-0.5">
                    {viewerRole === 'guardian' && conv.studentName ? (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] shrink-0">
                        {labels.childBadgePrefix} {conv.studentName}
                      </span>
                    ) : null}
                    <p className="text-[11px] text-[var(--wn-text-tertiary)] truncate">{subText}</p>
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-1">
                    {liveTyping ? (
                      <span className="text-xs font-semibold text-[var(--wn-emerald)] truncate">
                        {liveTyping === 'recording_audio' ? `🎙️ ${labels.recordingAudio}` : `✍️ ${labels.typing}`}
                      </span>
                    ) : conv.draftText ? (
                      <span className="text-xs text-[var(--wn-text-danger)] truncate">
                        <strong>{labels.draftPrefix}</strong> {conv.draftText}
                      </span>
                    ) : (
                      <span className={`text-xs truncate ${
                        conv.unreadCount > 0 ? 'font-semibold text-[var(--wn-text-primary)]' : 'text-[var(--wn-text-secondary)]'
                      }`}>
                        {conv.lastMessagePreview?.text || '—'}
                      </span>
                    )}

                    <div className="inline-flex items-center gap-1 shrink-0">
                      {conv.isMuted && <BellOff size={12} className="text-[var(--wn-text-tertiary)]" aria-hidden="true" />}
                      {conv.isPinned && <Pin size={12} className="text-[var(--wn-gold-dark)]" aria-hidden="true" />}
                      {conv.unreadCount > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--wn-emerald)] text-[var(--wn-white)] text-[11px] font-bold inline-flex items-center justify-center">
                          {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
