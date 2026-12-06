import { useEffect, useState } from 'react';
import { FolderOpen, Loader2 } from 'lucide-react';
import api from '../../lib/api';
import { resolveIntlLocale } from '../../lib/locale';
import Modal from '../shared/Modal';
import EmptyState from '../shared/EmptyState';
import MessengerVoiceBubble from './MessengerVoiceBubble';
import MessengerAttachmentView, { AyahCardBubble } from './MessengerAttachmentView';

export default function MessengerMediaDrawer({
  isOpen,
  onClose,
  conversationId,
  locale = 'ar',
  labels,
  onJumpToMessage,
}) {
  const [activeTab, setActiveTab] = useState('voices');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState({ voices: [], media: [], files: [], ayahs: [] });
  const intlLocale = resolveIntlLocale(locale);

  useEffect(() => {
    if (!isOpen || !conversationId) return undefined;
    let active = true;
    setLoading(true);
    api.get(`/api/chat/conversations/${conversationId}/shared-media?lang=${encodeURIComponent(locale)}`, { auth: true })
      .then((res) => {
        if (!active) return;
        setData({
          voices: res?.voices || [],
          media: res?.media || [],
          files: res?.files || [],
          ayahs: res?.ayahs || [],
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, conversationId, locale]);

  const tabs = [
    { id: 'voices', label: `${labels.sharedTabs.voices} (${data.voices.length})` },
    { id: 'media', label: `${labels.sharedTabs.media} (${data.media.length})` },
    { id: 'files', label: `${labels.sharedTabs.files} (${data.files.length})` },
    { id: 'ayahs', label: `${labels.sharedTabs.ayahs} (${data.ayahs.length})` },
  ];

  const currentItems = data[activeTab] || [];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={labels.sharedDrawerTitle}
      maxWidth="640px"
      ariaLabel={labels.sharedDrawerTitle}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[var(--wn-border)]">
          {tabs.map((tItem) => {
            const active = activeTab === tItem.id;
            return (
              <button
                key={tItem.id}
                type="button"
                onClick={() => setActiveTab(tItem.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition ${
                  active
                    ? 'bg-[var(--wn-emerald)] text-[var(--wn-white)]'
                    : 'bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)] hover:bg-[var(--wn-emerald-soft)]'
                }`}
              >
                {tItem.label}
              </button>
            );
          })}
        </div>

        <div className="max-h-[60vh] overflow-y-auto space-y-2.5 pe-1">
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--wn-text-secondary)] inline-flex items-center justify-center gap-2 w-full">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span>...</span>
            </div>
          ) : currentItems.length === 0 ? (
            <EmptyState icon={FolderOpen} title={labels.sharedEmpty} />
          ) : (
            <div className={activeTab === 'media' ? 'grid grid-cols-2 gap-2.5' : 'space-y-2.5'}>
              {currentItems.map((item) => (
                <div
                  key={item._id}
                  className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--wn-text-secondary)]">
                    <strong className="truncate text-[var(--wn-heading)]">{item.senderName}</strong>
                    <span>{new Date(item.createdAt).toLocaleDateString(intlLocale)}</span>
                  </div>

                  {item.kind === 'voice' && (
                    <MessengerVoiceBubble
                      conversationId={conversationId}
                      message={{ ...item, isMe: false }}
                      labels={labels}
                    />
                  )}

                  {['image', 'video', 'pdf'].includes(item.kind) && (
                    <MessengerAttachmentView
                      kind={item.kind}
                      attachment={item.attachment}
                      labels={labels}
                    />
                  )}

                  {item.kind === 'ayah_card' && (
                    <AyahCardBubble ayahCard={item.ayahCard} isMe={false} />
                  )}

                  {onJumpToMessage && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onJumpToMessage(item._id);
                      }}
                      className="text-[11px] font-bold text-[var(--wn-emerald)] hover:underline cursor-pointer"
                    >
                      {labels.jumpToContext}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
