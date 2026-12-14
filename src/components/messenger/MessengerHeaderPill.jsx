import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';

export function useUnreadChatCount(enabled = true) {
  const [unreadCount, setUnreadCount] = useState(0);
  const fetchingRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!enabled || fetchingRef.current || !api.getToken()) return;
    fetchingRef.current = true;
    try {
      const res = await api.get('/api/chat/unread-count', { auth: true });
      setUnreadCount(Math.max(0, Number(res?.totalUnread || 0)));
    } catch {
      // Fail silently on transient network glitches
    } finally {
      fetchingRef.current = false;
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const initTimer = window.setTimeout(() => {
      refresh();
    }, 0);

    const onRealtime = (ev) => {
      const type = ev?.detail?.type;
      if (type === 'chat:message' || type === 'chat:receipt') {
        refresh();
      }
    };
    const onUnreadChanged = (ev) => {
      if (typeof ev?.detail?.totalUnread === 'number') {
        setUnreadCount(Math.max(0, ev.detail.totalUnread));
      } else {
        refresh();
      }
    };
    const onFocus = () => {
      if (document.visibilityState === 'visible') refresh();
    };

    window.addEventListener('wn:chat-realtime', onRealtime);
    window.addEventListener('wn:chat-unread-changed', onUnreadChanged);
    window.addEventListener('wn:notifications-changed', refresh);
    window.addEventListener('focus', onFocus);
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 30000);

    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener('wn:chat-realtime', onRealtime);
      window.removeEventListener('wn:chat-unread-changed', onUnreadChanged);
      window.removeEventListener('wn:notifications-changed', refresh);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(poll);
    };
  }, [enabled, refresh]);

  return { unreadCount, refreshUnreadChatCount: refresh };
}

function resolveMessagesHref(role, locale) {
  if (role === 'student') return `${localizedPath('/student/dashboard', locale)}?tab=messages`;
  if (role === 'teacher') return `${localizedPath('/teacher/dashboard', locale)}?tab=messages`;
  if (role === 'guardian') return `${localizedPath('/guardian/dashboard', locale)}?tab=messages`;
  return localizedPath('/messages', locale);
}

export default function MessengerHeaderPill({ user }) {
  const { locale, isRTL } = useI18n();
  const isManagedKid = Boolean(user?.isManagedChild || user?.managedByGuardian);
  const enabled = Boolean(!isManagedKid && user && ['student', 'teacher', 'guardian', 'admin'].includes(user.role));
  const { unreadCount } = useUnreadChatCount(enabled);

  if (!enabled) return null;

  const label = isRTL ? 'المحادثات' : 'Messages';
  const href = resolveMessagesHref(user?.role, locale);

  return (
    <Link
      to={href}
      title={label}
      aria-label={unreadCount > 0 ? `${label} (${unreadCount})` : label}
      className="relative min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--wn-text-secondary)] hover:text-[var(--wn-link)] hover:bg-[var(--wn-surface-soft)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
    >
      <MessageCircle size={21} aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="absolute -top-1 -end-1 bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] text-xs rounded-full min-w-[20px] h-5 px-1 flex items-center justify-center font-bold shadow-xs">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </Link>
  );
}
