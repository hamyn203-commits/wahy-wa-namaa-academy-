import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { useAuth } from '../../hooks/useAuth.jsx';
import Modal from '../shared/Modal';
import AcademyMessenger from '../messenger/AcademyMessenger';
import { getMessengerLabels } from '../messenger/messengerI18n';

export default function SessionChatModal({ session, onClose, viewerRole = 'student' }) {
  const { locale } = useI18n();
  const { user } = useAuth();
  const labels = getMessengerLabels(locale);
  const sessionId = session?._id;
  const [conversationId, setConversationId] = useState('');
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    let active = true;
    if (!sessionId) {
      setConversationId('');
      return undefined;
    }

    setResolving(true);
    api
      .get(`/api/chat/conversations/by-session/${encodeURIComponent(sessionId)}`, { auth: true })
      .then((res) => {
        if (active && res?.conversationId) {
          setConversationId(String(res.conversationId));
        }
      })
      .catch(() => {
        if (active) setConversationId('');
      })
      .finally(() => {
        if (active) setResolving(false);
      });

    return () => {
      active = false;
    };
  }, [sessionId]);

  const effectiveUser = user || { role: viewerRole };

  return (
    <Modal
      isOpen={Boolean(session)}
      onClose={onClose}
      title={labels.hubTitle}
      maxWidth="760px"
      ariaLabel={labels.hubTitle}
    >
      {resolving ? (
        <div className="h-80 flex items-center justify-center text-[var(--wn-emerald)]">
          <Loader2 size={26} className="animate-spin" aria-hidden="true" />
        </div>
      ) : (
        <AcademyMessenger
          user={effectiveUser}
          initialConversationId={conversationId}
          compactModal={Boolean(conversationId)}
        />
      )}
    </Modal>
  );
}
