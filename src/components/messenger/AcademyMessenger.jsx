import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Bell,
  BellOff,
  FolderOpen,
  Loader2,
  Lock,
  MessageSquare,
  Pin,
  Search,
  Shield,
  Sparkles,
  Star,
} from 'lucide-react';
import api from '../../lib/api';
import { uploadFileDirect } from '../../lib/fileUpload';
import { useI18n } from '../../i18n';
import { resolveIntlLocale } from '../../lib/locale';
import { useToast } from '../../context/ToastProvider';
import EmptyState from '../shared/EmptyState';
import Modal from '../shared/Modal';
import TeacherAvatar from '../shared/TeacherAvatar';
import MessengerSidebar from './MessengerSidebar';
import MessengerMessageBubble from './MessengerMessageBubble';
import MessengerComposer from './MessengerComposer';
import MessengerMediaDrawer from './MessengerMediaDrawer';
import { getMessengerLabels } from './messengerI18n';
import {
  enqueueOfflineMessage,
  formatChatDayHeader,
  getChatDayKey,
  mergeSortedMessages,
  readCachedInbox,
  readCachedMessages,
  readOfflineOutbox,
  removeOfflineMessage,
  writeCachedInbox,
  writeCachedMessages,
} from './messengerCache';

export default function AcademyMessenger({
  user,
  initialConversationId = '',
  filterStudentId = '',
  initialDraftPrompt = '',
  compactModal = false,
}) {
  const { locale, dir, isRTL } = useI18n();
  const intlLocale = resolveIntlLocale(locale);
  const toast = useToast();
  const labels = useMemo(() => getMessengerLabels(locale), [locale]);
  const userId = String(user?._id || user?.id || '');
  const userRole = user?.role || 'student';
  const BackArrow = isRTL ? ArrowRight : ArrowLeft;

  const [conversations, setConversations] = useState(() => readCachedInbox(userId));
  const [activeId, setActiveId] = useState(initialConversationId || '');
  const [folder, setFolder] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inChatSearch, setInChatSearch] = useState('');
  const [showInChatSearch, setShowInChatSearch] = useState(false);
  const [loadingInbox, setLoadingInbox] = useState(true);

  const [messages, setMessages] = useState([]);
  const [starredMessages, setStarredMessages] = useState([]);
  const [nextBeforeSeq, setNextBeforeSeq] = useState(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [highlightedId, setHighlightedId] = useState('');
  const [autoPlayVoiceId, setAutoPlayVoiceId] = useState('');
  const [typingMap, setTypingMap] = useState({});

  // UX Polish States: Unread Divider, Floating Scroll-Down, Drag-Drop, Delete Confirm, Shared Media Drawer
  const [unreadFloorSeq, setUnreadFloorSeq] = useState(0);
  const [newBelowCount, setNewBelowCount] = useState(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [droppedFile, setDroppedFile] = useState(null);
  const [deleteTargetId, setDeleteTargetId] = useState('');
  const [mediaDrawerOpen, setMediaDrawerOpen] = useState(false);
  const [composerFocusNonce, setComposerFocusNonce] = useState(0);
  const [pendingJumpMsgId, setPendingJumpMsgId] = useState('');

  const timelineRef = useRef(null);
  const bottomRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const lastSeqRef = useRef(0);
  const draftSaveTimerRef = useRef(null);

  const visibleConversations = useMemo(() => {
    if (!filterStudentId) return conversations;
    return conversations.filter(
      (c) => !c.studentId || String(c.studentId) === String(filterStudentId)
    );
  }, [conversations, filterStudentId]);

  const activeConversation = useMemo(
    () => conversations.find((c) => String(c._id) === String(activeId)) || null,
    [conversations, activeId]
  );

  const broadcastTotalUnread = useCallback((list) => {
    const totalUnread = (list || []).reduce((sum, c) => sum + Number(c.unreadCount || 0), 0);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('wn:chat-unread-changed', { detail: { totalUnread } }));
    }
  }, []);

  const loadInbox = useCallback(async ({ silent = false } = {}) => {
    if (!userId) return;
    if (!silent) setLoadingInbox(true);
    try {
      const q = new URLSearchParams();
      if (folder !== 'all' && folder !== 'starred') q.set('folder', folder);
      if (searchQuery.trim()) q.set('q', searchQuery.trim());
      const res = await api.get(`/api/chat/conversations?${q.toString()}`, { auth: true });
      const list = res.conversations || [];
      setConversations(list);
      if (folder === 'all' && !searchQuery.trim()) {
        writeCachedInbox(userId, list);
        broadcastTotalUnread(list);
      }
      const candidates = filterStudentId
        ? list.filter((c) => !c.studentId || String(c.studentId) === String(filterStudentId))
        : list;
      if (!activeId && !compactModal && candidates.length > 0 && window.innerWidth >= 768) {
        setActiveId(String(candidates[0]._id));
      }
    } catch {
      // Cached inbox remains visible
    } finally {
      if (!silent) setLoadingInbox(false);
    }
  }, [userId, folder, searchQuery, activeId, compactModal, filterStudentId, broadcastTotalUnread]);

  useEffect(() => {
    if (initialConversationId) setActiveId(String(initialConversationId));
  }, [initialConversationId]);

  // If guardian switches selected child in top bar, ensure active conversation matches child
  useEffect(() => {
    if (!filterStudentId || !activeConversation?.studentId) return;
    if (String(activeConversation.studentId) !== String(filterStudentId)) {
      const match = visibleConversations[0];
      setActiveId(match ? String(match._id) : '');
    }
  }, [filterStudentId, activeConversation, visibleConversations]);

  useEffect(() => {
    loadInbox();
  }, [loadInbox]);

  useEffect(() => {
    if (folder !== 'starred') return;
    api.get(`/api/chat/starred?lang=${encodeURIComponent(locale)}`, { auth: true })
      .then((res) => setStarredMessages(res.messages || []))
      .catch(() => {});
  }, [folder, locale]);

  const scrollToLatest = useCallback((behavior = 'smooth') => {
    setNewBelowCount(0);
    setShowScrollBottom(false);
    isNearBottomRef.current = true;
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior }));
  }, []);

  const handleTimelineScroll = () => {
    const el = timelineRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 130;
    isNearBottomRef.current = near;
    setShowScrollBottom(!near);
    if (near && newBelowCount > 0) {
      setNewBelowCount(0);
    }
  };

  const markConversationRead = useCallback(async (convId, seq) => {
    if (!convId || !seq) return;
    setConversations((prev) => {
      const next = prev.map((c) =>
        String(c._id) === String(convId) ? { ...c, unreadCount: 0, lastReadSeq: seq } : c
      );
      broadcastTotalUnread(next);
      return next;
    });
    await api.put(`/api/chat/conversations/${convId}/read`, { seq }, { auth: true }).catch(() => {});
    window.dispatchEvent(new Event('wn:notifications-changed'));
  }, [broadcastTotalUnread]);

  const jumpToMessage = useCallback((targetId) => {
    const el = document.getElementById(`wn-msg-${targetId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedId(String(targetId));
      setTimeout(() => setHighlightedId(''), 2400);
    }
  }, []);

  const syncMessages = useCallback(async ({ deltaOnly = false } = {}) => {
    if (!activeId) return;
    try {
      const params = new URLSearchParams({ lang: locale });
      if (deltaOnly && lastSeqRef.current > 0 && !inChatSearch.trim()) {
        params.set('afterSeq', String(lastSeqRef.current));
      } else if (inChatSearch.trim()) {
        params.set('q', inChatSearch.trim());
      }
      const res = await api.get(`/api/chat/conversations/${activeId}/messages?${params.toString()}`, { auth: true });
      const incoming = res.messages || [];

      setMessages((prev) => {
        const next = deltaOnly && !inChatSearch.trim()
          ? mergeSortedMessages(prev, incoming)
          : mergeSortedMessages([], incoming);
        if (!inChatSearch.trim()) writeCachedMessages(activeId, next);
        const maxSeq = next.reduce((m, item) => Math.max(m, Number(item.seq || 0)), 0);
        lastSeqRef.current = maxSeq;
        return next;
      });

      if (!deltaOnly) {
        setNextBeforeSeq(res.nextBeforeSeq || null);
        scrollToLatest('auto');
      } else if (incoming.length > 0) {
        if (isNearBottomRef.current) {
          scrollToLatest('smooth');
        } else {
          setNewBelowCount((c) => c + incoming.length);
        }
      }

      if (res.lastSeq > 0 && document.visibilityState === 'visible') {
        markConversationRead(activeId, res.lastSeq);
      }
    } catch {
      // Local-first cache stays visible offline
    }
  }, [activeId, locale, inChatSearch, markConversationRead, scrollToLatest]);

  // Open conversation in 0ms from Local-First Cache, record unread divider floor, then sync
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.__wnActiveChatConversationId = activeId || '';
    }
    if (!activeId) {
      setMessages([]);
      setUnreadFloorSeq(0);
      setNewBelowCount(0);
      lastSeqRef.current = 0;
      return () => {
        if (typeof window !== 'undefined') window.__wnActiveChatConversationId = '';
      };
    }

    const convSummary = conversations.find((c) => String(c._id) === String(activeId));
    if (convSummary && convSummary.unreadCount > 0 && convSummary.lastReadSeq >= 0) {
      setUnreadFloorSeq(Number(convSummary.lastReadSeq) + 1);
    } else {
      setUnreadFloorSeq(0);
    }

    const cached = readCachedMessages(activeId);
    setMessages(cached);
    lastSeqRef.current = cached.reduce((m, item) => Math.max(m, Number(item.seq || 0)), 0);
    setReplyTo(null);
    setEditingMessage(null);
    setNewBelowCount(0);
    isNearBottomRef.current = true;
    syncMessages({ deltaOnly: false });

    return () => {
      if (typeof window !== 'undefined') window.__wnActiveChatConversationId = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, syncMessages]);

  useEffect(() => {
    if (pendingJumpMsgId && messages.some((m) => String(m._id) === String(pendingJumpMsgId))) {
      const target = pendingJumpMsgId;
      setPendingJumpMsgId('');
      setTimeout(() => jumpToMessage(target), 120);
    }
  }, [messages, pendingJumpMsgId, jumpToMessage]);

  // Flush offline outbox when network reconnects
  useEffect(() => {
    const flushOutbox = async () => {
      if (!userId || !navigator.onLine) return;
      const queued = readOfflineOutbox(userId);
      for (const item of queued) {
        try {
          await api.post(`/api/chat/conversations/${item.conversationId}/messages`, item.payload, { auth: true });
          removeOfflineMessage(userId, item.clientId);
        } catch {
          break;
        }
      }
      if (queued.length > 0) syncMessages({ deltaOnly: true });
    };
    window.addEventListener('online', flushOutbox);
    flushOutbox();
    return () => window.removeEventListener('online', flushOutbox);
  }, [userId, syncMessages]);

  // LiveKit sub-100ms Realtime Event Stream + resilient fallback
  useEffect(() => {
    const onRealtime = (ev) => {
      const event = ev?.detail;
      if (!event?.type) return;
      const cid = String(event.conversationId || '');

      if (event.type === 'chat:typing') {
        if (String(event.userId) === userId) return;
        setTypingMap((prev) => ({
          ...prev,
          [cid]: event.mode === 'idle' ? '' : (event.mode || 'typing'),
        }));
        setTimeout(() => {
          setTypingMap((prev) => ({ ...prev, [cid]: '' }));
        }, 4200);
        return;
      }

      if (event.type === 'chat:message' && event.message) {
        const msg = {
          ...event.message,
          isMe: String(event.message.sender) === userId,
        };
        if (cid === String(activeId)) {
          setMessages((prev) => {
            const merged = mergeSortedMessages(prev, [msg]);
            writeCachedMessages(cid, merged);
            lastSeqRef.current = Math.max(lastSeqRef.current, Number(msg.seq || 0));
            return merged;
          });
          setTypingMap((prev) => ({ ...prev, [cid]: '' }));
          if (isNearBottomRef.current || msg.isMe) {
            scrollToLatest('smooth');
          } else {
            setNewBelowCount((c) => c + 1);
          }
          if (!msg.isMe && document.visibilityState === 'visible') {
            markConversationRead(cid, msg.seq);
          }
        }
        loadInbox({ silent: true });
        return;
      }

      if (cid === String(activeId)) {
        if (event.type === 'chat:receipt') {
          setMessages((prev) =>
            prev.map((m) => {
              if (!m.isMe) return m;
              if (event.readSeq >= m.seq) return { ...m, deliveryStatus: 'read' };
              if (event.deliveredSeq >= m.seq && m.deliveryStatus === 'sent') return { ...m, deliveryStatus: 'delivered' };
              return m;
            })
          );
        } else if (event.type === 'chat:reactions') {
          setMessages((prev) => prev.map((m) => (String(m._id) === String(event.messageId) ? { ...m, reactions: event.reactions } : m)));
        } else if (event.type === 'chat:message-updated') {
          setMessages((prev) => prev.map((m) => (String(m._id) === String(event.messageId) ? { ...m, text: event.text, editedAt: event.editedAt } : m)));
        } else if (event.type === 'chat:message-deleted') {
          setMessages((prev) => prev.map((m) => (String(m._id) === String(event.messageId) ? { ...m, isDeleted: true, text: '' } : m)));
        } else if (event.type === 'chat:voice-listened') {
          setMessages((prev) =>
            prev.map((m) => (String(m._id) === String(event.messageId) && m.audio ? { ...m, audio: { ...m.audio, isListened: true } } : m))
          );
        } else if (event.type === 'chat:timestamp-notes') {
          setMessages((prev) =>
            prev.map((m) => (String(m._id) === String(event.messageId) && m.audio ? { ...m, audio: { ...m.audio, timestampNotes: event.timestampNotes } } : m))
          );
        } else if (event.type === 'chat:pins' || event.type === 'chat:policy') {
          loadInbox({ silent: true });
        }
      }
    };

    window.addEventListener('wn:chat-realtime', onRealtime);
    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        syncMessages({ deltaOnly: true });
        loadInbox({ silent: true });
      }
    }, 20000);

    return () => {
      window.removeEventListener('wn:chat-realtime', onRealtime);
      window.clearInterval(fallbackTimer);
    };
  }, [activeId, userId, loadInbox, syncMessages, markConversationRead, scrollToLatest]);

  const loadOlder = async () => {
    if (!activeId || !nextBeforeSeq || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const res = await api.get(
        `/api/chat/conversations/${activeId}/messages?beforeSeq=${nextBeforeSeq}&lang=${encodeURIComponent(locale)}`,
        { auth: true }
      );
      setMessages((prev) => mergeSortedMessages(res.messages || [], prev));
      setNextBeforeSeq(res.nextBeforeSeq || null);
    } finally {
      setLoadingOlder(false);
    }
  };

  const sendText = async (cleanText) => {
    if (!activeId || !cleanText) return { ok: false };
    const clientId = `web_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const optimistic = {
      _id: `opt_${clientId}`,
      conversation: activeId,
      seq: (lastSeqRef.current || 0) + 0.1,
      clientId,
      sender: userId,
      senderRole: userRole,
      senderName: user?.name || '',
      isMe: true,
      kind: 'text',
      text: cleanText,
      replyTo: replyTo
        ? { messageId: replyTo._id, senderName: replyTo.senderName, textSnippet: replyTo.text }
        : null,
      reactions: [],
      createdAt: new Date().toISOString(),
      _optimistic: true,
    };

    const payload = {
      kind: 'text',
      text: cleanText,
      clientId,
      lang: locale,
      replyToId: replyTo?._id || undefined,
    };

    const prevReply = replyTo;
    setReplyTo(null);
    setUnreadFloorSeq(0);
    setMessages((prev) => [...prev, optimistic]);
    scrollToLatest('smooth');

    try {
      const res = await api.post(`/api/chat/conversations/${activeId}/messages`, payload, { auth: true });
      if (res?.message) {
        setMessages((prev) => {
          const merged = mergeSortedMessages(prev, [res.message]);
          writeCachedMessages(activeId, merged);
          lastSeqRef.current = Math.max(lastSeqRef.current, Number(res.message.seq || 0));
          return merged;
        });
        loadInbox({ silent: true });
      }
      return { ok: true };
    } catch (err) {
      if (!navigator.onLine) {
        enqueueOfflineMessage(userId, { conversationId: activeId, clientId, payload });
        return { ok: true };
      }
      setMessages((prev) => prev.filter((m) => m._id !== optimistic._id));
      if (prevReply) setReplyTo(prevReply);
      return { ok: false, error: err?.message || 'تعذر إرسال الرسالة' };
    }
  };

  const sendVoice = async (blob, durationSeconds, waveform) => {
    if (!activeId || !blob) return false;
    setSending(true);
    const clientId = `web_voc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const mime = blob.type || 'audio/webm';
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    try {
      let res;
      try {
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: mime.split(';')[0] });
        const storageFile = await uploadFileDirect(file, 'chat-audio');
        res = await api.post(
          `/api/chat/conversations/${activeId}/messages`,
          { kind: 'voice', clientId, storageFile, durationSeconds, waveform, lang: locale, replyToId: replyTo?._id },
          { auth: true }
        );
      } catch {
        const form = new FormData();
        form.append('audio', blob, `voice-${Date.now()}.${ext}`);
        form.append('clientId', clientId);
        form.append('durationSeconds', String(durationSeconds));
        form.append('waveform', JSON.stringify(waveform || []));
        res = await api.post(`/api/chat/conversations/${activeId}/multipart-voice`, form, { auth: true });
      }
      setReplyTo(null);
      if (res?.message) {
        setMessages((prev) => mergeSortedMessages(prev, [res.message]));
        scrollToLatest('smooth');
        loadInbox({ silent: true });
      }
      return true;
    } catch (err) {
      toast.error(err.message || 'تعذر إرسال التسجيل الصوتي');
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendAttachment = async (file, caption = '') => {
    if (!activeId || !file) return false;
    setSending(true);
    const clientId = `web_att_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const resolvedKind = file.type === 'application/pdf' ? 'pdf' : file.type.startsWith('video/') ? 'video' : 'image';
    try {
      let res;
      try {
        const storageFile = await uploadFileDirect(file, 'chat-media');
        res = await api.post(
          `/api/chat/conversations/${activeId}/messages`,
          { kind: resolvedKind, text: caption, clientId, storageFile, lang: locale },
          { auth: true }
        );
      } catch {
        const form = new FormData();
        form.append('media', file, file.name);
        form.append('clientId', clientId);
        if (caption) form.append('text', caption);
        res = await api.post(`/api/chat/conversations/${activeId}/multipart-media`, form, { auth: true });
      }
      if (res?.message) {
        setMessages((prev) => mergeSortedMessages(prev, [res.message]));
        scrollToLatest('smooth');
        loadInbox({ silent: true });
      }
      return true;
    } catch (err) {
      toast.error(err.message || 'تعذر رفع الملف المرفق');
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendAyahCard = async (ayahCard) => {
    if (!activeId) return;
    setSending(true);
    try {
      const res = await api.post(
        `/api/chat/conversations/${activeId}/messages`,
        { kind: 'ayah_card', ayahCard, lang: locale },
        { auth: true }
      );
      if (res?.message) {
        setMessages((prev) => mergeSortedMessages(prev, [res.message]));
        scrollToLatest('smooth');
        loadInbox({ silent: true });
      }
    } catch (err) {
      toast.error(err.message || 'تعذر إرسال بطاقة الآية');
    } finally {
      setSending(false);
    }
  };

  const handleSaveEdit = async (messageId, nextText) => {
    try {
      const res = await api.patch(
        `/api/chat/conversations/${activeId}/messages/${messageId}`,
        { text: nextText },
        { auth: true }
      );
      setEditingMessage(null);
      if (res?.message) {
        setMessages((prev) => prev.map((m) => (String(m._id) === String(messageId) ? res.message : m)));
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'تعذر تعديل الرسالة' };
    }
  };

  const confirmDeleteNow = async () => {
    const messageId = deleteTargetId;
    if (!messageId || !activeId) return;
    setDeleteTargetId('');
    try {
      await api.delete(`/api/chat/conversations/${activeId}/messages/${messageId}`, { auth: true });
      setMessages((prev) => prev.map((m) => (String(m._id) === String(messageId) ? { ...m, isDeleted: true, text: '' } : m)));
    } catch (err) {
      toast.error(err.message || 'تعذر حذف الرسالة');
    }
  };

  const handleReact = async (messageId, emoji) => {
    try {
      const res = await api.post(`/api/chat/conversations/${activeId}/messages/${messageId}/reactions`, { emoji }, { auth: true });
      setMessages((prev) => prev.map((m) => (String(m._id) === String(messageId) ? { ...m, reactions: res.reactions } : m)));
    } catch { /* ignore */ }
  };

  const handleToggleStar = async (messageId) => {
    try {
      const res = await api.post(`/api/chat/conversations/${activeId}/messages/${messageId}/star`, {}, { auth: true });
      setMessages((prev) => prev.map((m) => (String(m._id) === String(messageId) ? { ...m, isStarred: res.isStarred } : m)));
    } catch { /* ignore */ }
  };

  const handlePinMessage = async (messageId) => {
    try {
      const res = await api.post(`/api/chat/conversations/${activeId}/messages/${messageId}/pin`, {}, { auth: true });
      setConversations((prev) =>
        prev.map((c) => (String(c._id) === String(activeId) ? { ...c, pinnedMessages: res.pinnedMessages } : c))
      );
    } catch (err) {
      toast.error(err.message || 'تعذر تثبيت الرسالة');
    }
  };

  const handleAddTimestampNote = async (messageId, second, noteText) => {
    try {
      const res = await api.post(
        `/api/chat/conversations/${activeId}/messages/${messageId}/timestamp-notes`,
        { second, text: noteText },
        { auth: true }
      );
      setMessages((prev) =>
        prev.map((m) => (String(m._id) === String(messageId) && m.audio ? { ...m, audio: { ...m.audio, timestampNotes: res.timestampNotes } } : m))
      );
    } catch (err) {
      toast.error(err.message || 'تعذر حفظ الملاحظة');
    }
  };

  const updatePreference = async (patch) => {
    if (!activeId) return;
    await api.patch(`/api/chat/conversations/${activeId}/preferences`, patch, { auth: true }).catch(() => {});
    loadInbox({ silent: true });
  };

  const handleDraftChange = (draftVal) => {
    if (!activeId) return;
    if (draftSaveTimerRef.current) window.clearTimeout(draftSaveTimerRef.current);
    draftSaveTimerRef.current = window.setTimeout(() => {
      api.patch(`/api/chat/conversations/${activeId}/preferences`, { draftText: draftVal }, { auth: true }).catch(() => {});
    }, 900);
  };

  const handleVoiceEnded = (finishedId) => {
    const idx = messages.findIndex((m) => String(m._id) === String(finishedId));
    if (idx < 0) return;
    const nextVoice = messages.slice(idx + 1).find((m) => m.kind === 'voice' && !m.isDeleted);
    if (nextVoice) {
      setAutoPlayVoiceId(String(nextVoice._id));
    }
  };

  const openGuardianDirectThread = async () => {
    if (!activeConversation?.teacherId || !activeConversation?.studentId) return;
    try {
      const res = await api.post(
        '/api/chat/conversations/open',
        {
          type: 'guardian_teacher',
          teacherId: activeConversation.teacherId,
          studentId: activeConversation.studentId,
        },
        { auth: true }
      );
      if (res?.conversationId) {
        await loadInbox({ silent: true });
        setActiveId(res.conversationId);
      }
    } catch (err) {
      toast.error(err.message || 'تعذر فتح محادثة ولي الأمر');
    }
  };

  const handleStageDrop = (e) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && activeId && activeConversation?.canSend) {
      setDroppedFile(file);
    }
  };

  const isAr = locale === 'ar' || locale === 'ur' || locale === 'ku';
  const activeTitle = activeConversation
    ? (isAr ? activeConversation.title?.ar : activeConversation.title?.en || activeConversation.title?.ar)
    : '';
  const activeTyping = activeId ? typingMap[String(activeId)] : '';
  const latestPin = activeConversation?.pinnedMessages?.[0] || null;
  const isObserver = activeConversation?.myRole === 'guardian_observer';
  const isTeacherOrAdmin = activeConversation?.myRole === 'teacher' || activeConversation?.myRole === 'admin';
  const effectiveInitialDraft = initialDraftPrompt || activeConversation?.draftText || '';

  return (
    <section
      dir={dir}
      className={`rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] overflow-hidden shadow-sm flex ${
        compactModal ? 'h-[min(660px,80vh)]' : 'h-[min(760px,82vh)] min-h-[540px]'
      }`}
    >
      {/* Sidebar Pane */}
      {!compactModal && (
        <div className={`w-full md:w-[330px] lg:w-[360px] shrink-0 h-full ${activeId && folder !== 'starred' ? 'hidden md:block' : 'block'}`}>
          <MessengerSidebar
            conversations={visibleConversations}
            activeId={activeId}
            folder={folder}
            searchQuery={searchQuery}
            loading={loadingInbox}
            locale={locale}
            viewerRole={userRole}
            typingMap={typingMap}
            labels={labels}
            onSelectFolder={(f) => {
              setFolder(f);
              if (f === 'starred') setActiveId('');
            }}
            onSearchChange={setSearchQuery}
            onSelectConversation={(id) => {
              if (folder === 'starred') setFolder('all');
              setActiveId(String(id));
            }}
          />
        </div>
      )}

      {/* Main Conversation Stage */}
      <div
        onDragOver={(e) => {
          if (!activeId || isObserver) return;
          e.preventDefault();
          if (!dragActive) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleStageDrop}
        className={`relative flex-1 flex flex-col min-w-0 h-full bg-[var(--wn-surface-canvas)] ${
          !compactModal && !activeId && folder !== 'starred' ? 'hidden md:flex' : 'flex'
        }`}
      >
        {/* Drag-and-Drop Overlay */}
        {dragActive && (
          <div className="absolute inset-3 z-30 rounded-2xl border-2 border-dashed border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]/90 flex items-center justify-center p-6 text-center pointer-events-none">
            <p className="text-sm font-bold text-[var(--wn-heading)]">{labels.dropFilesHint}</p>
          </div>
        )}

        {folder === 'starred' ? (
          <div className="flex-1 flex flex-col h-full">
            <header className="px-4 py-3 bg-[var(--wn-surface)] border-b border-[var(--wn-border)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Star size={18} className="text-[var(--wn-gold-dark)] fill-[var(--wn-gold)]" aria-hidden="true" />
                <h3 className="font-bold text-sm text-[var(--wn-heading)]">{labels.starredTitle}</h3>
              </div>
              <button
                type="button"
                onClick={() => setFolder('all')}
                className="text-xs font-bold text-[var(--wn-emerald)] cursor-pointer"
              >
                {labels.folders.all}
              </button>
            </header>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {starredMessages.length === 0 ? (
                <EmptyState icon={Star} title={labels.starredTitle} description={labels.starredEmpty} />
              ) : (
                starredMessages.map((msg) => (
                  <MessengerMessageBubble
                    key={msg._id}
                    conversationId={msg.conversation}
                    message={msg}
                    locale={locale}
                    labels={labels}
                    canInteract={false}
                    onJumpToContext={(m) => {
                      setFolder('all');
                      setPendingJumpMsgId(String(m._id));
                      setActiveId(String(m.conversation));
                    }}
                  />
                ))
              )}
            </div>
          </div>
        ) : !activeConversation && !compactModal ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <EmptyState icon={MessageSquare} title={labels.selectChatTitle} description={labels.selectChatDesc} />
          </div>
        ) : (
          <>
            {/* Active Conversation Header */}
            <header className="px-3.5 py-2.5 bg-[var(--wn-surface)] border-b border-[var(--wn-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {!compactModal && (
                  <button
                    type="button"
                    onClick={() => setActiveId('')}
                    aria-label="Back"
                    className="md:hidden w-9 h-9 rounded-full hover:bg-[var(--wn-surface-sunken)] inline-flex items-center justify-center cursor-pointer"
                  >
                    <BackArrow size={18} aria-hidden="true" />
                  </button>
                )}

                <TeacherAvatar
                  src={activeConversation?.avatar}
                  name={activeTitle}
                  alt={activeTitle}
                  size="sm"
                  className="w-10 h-10 rounded-full shrink-0 border border-[var(--wn-border-mint)]"
                />

                <div className="min-w-0">
                  <h3 className="font-bold text-sm text-[var(--wn-text-primary)] truncate">{activeTitle}</h3>
                  <p className="text-xs truncate text-[var(--wn-text-secondary)]">
                    {activeTyping ? (
                      <span className="text-[var(--wn-emerald)] font-semibold">
                        {activeTyping === 'recording_audio' ? `🎙️ ${labels.recordingAudio}` : `✍️ ${labels.typing}`}
                      </span>
                    ) : (
                      isAr ? activeConversation?.subtitle?.ar : activeConversation?.subtitle?.en
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {isTeacherOrAdmin && activeConversation?.type === 'group_circle' && (
                  <select
                    value={activeConversation.chatPolicy || 'teacher_only'}
                    onChange={(e) => updatePreference({ chatPolicy: e.target.value })}
                    aria-label="Chat policy"
                    className="min-h-[34px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] px-2 text-xs font-semibold text-[var(--wn-heading)]"
                  >
                    <option value="teacher_only">{labels.policyLabels.teacher_only}</option>
                    <option value="everyone">{labels.policyLabels.everyone}</option>
                    <option value="locked">{labels.policyLabels.locked}</option>
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => setMediaDrawerOpen(true)}
                  title={labels.sharedDrawerBtn}
                  aria-label={labels.sharedDrawerBtn}
                  className="w-9 h-9 rounded-lg hover:bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)] inline-flex items-center justify-center cursor-pointer"
                >
                  <FolderOpen size={16} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowInChatSearch((v) => !v)}
                  title={labels.actions.searchInChat}
                  aria-label={labels.actions.searchInChat}
                  className="w-9 h-9 rounded-lg hover:bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)] inline-flex items-center justify-center cursor-pointer"
                >
                  <Search size={16} aria-hidden="true" />
                </button>

                {!compactModal && activeConversation && (
                  <>
                    <button
                      type="button"
                      onClick={() => updatePreference({ isPinned: !activeConversation.isPinned })}
                      title={activeConversation.isPinned ? labels.actions.unpinChat : labels.actions.pinChat}
                      aria-label={labels.actions.pinChat}
                      className={`w-9 h-9 rounded-lg hover:bg-[var(--wn-surface-sunken)] inline-flex items-center justify-center cursor-pointer ${
                        activeConversation.isPinned ? 'text-[var(--wn-gold-dark)]' : 'text-[var(--wn-text-secondary)]'
                      }`}
                    >
                      <Pin size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updatePreference({ muted: !activeConversation.isMuted })}
                      title={activeConversation.isMuted ? labels.actions.unmute : labels.actions.mute}
                      aria-label={labels.actions.mute}
                      className="w-9 h-9 rounded-lg hover:bg-[var(--wn-surface-sunken)] text-[var(--wn-text-secondary)] inline-flex items-center justify-center cursor-pointer"
                    >
                      {activeConversation.isMuted ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}
                    </button>
                  </>
                )}
              </div>
            </header>

            {/* In-Chat Search Bar */}
            {showInChatSearch && (
              <div className="px-3 py-2 bg-[var(--wn-surface-soft)] border-b border-[var(--wn-border)]">
                <input
                  type="search"
                  value={inChatSearch}
                  onChange={(e) => setInChatSearch(e.target.value)}
                  placeholder={labels.searchPlaceholder}
                  className="w-full min-h-[36px] rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs text-[var(--wn-text-primary)]"
                />
              </div>
            )}

            {/* Pinned Message Banner (Telegram Style) */}
            {latestPin && (
              <button
                type="button"
                onClick={() => jumpToMessage(latestPin.message)}
                className="w-full text-start px-3.5 py-2 bg-[var(--wn-gold-soft)] border-b border-[var(--wn-gold)]/40 flex items-center gap-2 text-xs cursor-pointer"
              >
                <Pin size={14} className="text-[var(--wn-gold-dark)] shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <strong className="block text-[10px] text-[var(--wn-badge-gold-text)]">{labels.pinnedHeader}</strong>
                  <span className="block truncate text-[var(--wn-text-primary)] font-medium">{latestPin.textSnippet}</span>
                </div>
              </button>
            )}

            {/* Guardian Observer Safeguarding Banner */}
            {isObserver && (
              <div className="px-3.5 py-2 bg-[var(--wn-emerald-soft)] border-b border-[var(--wn-border-mint)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[var(--wn-heading)] font-semibold">
                  <Shield size={14} aria-hidden="true" />
                  <span>{labels.observerBanner}</span>
                </span>
                <button
                  type="button"
                  onClick={openGuardianDirectThread}
                  className="px-3 py-1 rounded-full bg-[var(--wn-emerald)] text-[var(--wn-white)] font-bold cursor-pointer"
                >
                  {labels.openGuardianDirect}
                </button>
              </div>
            )}

            {/* Calm Reassurance Strip for Students in 1-on-1 Tutor Thread */}
            {userRole === 'student' && activeConversation?.type === 'direct' && (
              <div className="px-3.5 py-1.5 bg-[var(--wn-surface-soft)] border-b border-[var(--wn-border)] text-[11px] text-[var(--wn-text-secondary)]">
                {labels.tutorReassurance}
              </div>
            )}

            {/* Messages Timeline */}
            <div
              ref={timelineRef}
              onScroll={handleTimelineScroll}
              className="relative flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5"
            >
              {nextBeforeSeq && (
                <div className="text-center pb-2">
                  <button
                    type="button"
                    disabled={loadingOlder}
                    onClick={loadOlder}
                    className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-heading)] cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {loadingOlder && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}
                    <span>{labels.loadOlder}</span>
                  </button>
                </div>
              )}

              {messages.map((msg, idx) => {
                const prevMsg = idx > 0 ? messages[idx - 1] : null;
                const dayKey = getChatDayKey(msg.createdAt);
                const prevDayKey = prevMsg ? getChatDayKey(prevMsg.createdAt) : '';
                const showDayHeader = Boolean(dayKey && dayKey !== prevDayKey);

                const showUnreadDivider =
                  unreadFloorSeq > 0 &&
                  !msg.isMe &&
                  Number(msg.seq || 0) >= unreadFloorSeq &&
                  (!prevMsg || Number(prevMsg.seq || 0) < unreadFloorSeq);

                return (
                  <Fragment key={msg._id}>
                    {showDayHeader && (
                      <div className="flex justify-center my-2">
                        <span className="px-3 py-0.5 rounded-full text-[11px] font-bold bg-[var(--wn-surface)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)] shadow-2xs">
                          {formatChatDayHeader(msg.createdAt, intlLocale, labels)}
                        </span>
                      </div>
                    )}

                    {showUnreadDivider && (
                      <div className="flex items-center gap-2 my-2">
                        <span className="h-px flex-1 bg-[var(--wn-gold)]/50" />
                        <span className="inline-flex items-center gap-1 px-3 py-0.5 rounded-full text-[11px] font-bold bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border border-[var(--wn-gold)]">
                          <Sparkles size={11} aria-hidden="true" />
                          <span>{labels.unreadDivider}</span>
                        </span>
                        <span className="h-px flex-1 bg-[var(--wn-gold)]/50" />
                      </div>
                    )}

                    <MessengerMessageBubble
                      conversationId={activeId}
                      message={msg}
                      locale={locale}
                      labels={labels}
                      canInteract={!isObserver}
                      canPin={isTeacherOrAdmin || activeConversation?.type === 'direct'}
                      canModerate={isTeacherOrAdmin}
                      canAddTimestampNote={isTeacherOrAdmin}
                      highlighted={highlightedId === String(msg._id)}
                      autoPlayTriggerId={autoPlayVoiceId}
                      onEndedAutoNext={handleVoiceEnded}
                      onReply={(m) => { setEditingMessage(null); setReplyTo(m); }}
                      onReact={handleReact}
                      onToggleStar={handleToggleStar}
                      onPin={handlePinMessage}
                      onEdit={(m) => { setReplyTo(null); setEditingMessage(m); }}
                      onDelete={(id) => setDeleteTargetId(String(id))}
                      onJumpToMessage={jumpToMessage}
                      onActionFocusComposer={() => setComposerFocusNonce((n) => n + 1)}
                      onAddTimestampNote={handleAddTimestampNote}
                    />
                  </Fragment>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {/* Floating Scroll-to-Bottom Pill (WhatsApp / Telegram Style) */}
            {(showScrollBottom || newBelowCount > 0) && (
              <div className="absolute bottom-20 end-4 z-20">
                <button
                  type="button"
                  onClick={() => scrollToLatest('smooth')}
                  aria-label={labels.scrollToBottom}
                  className="px-3 h-10 rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border-strong)] shadow-lg text-xs font-bold text-[var(--wn-heading)] inline-flex items-center gap-1.5 cursor-pointer hover:border-[var(--wn-emerald)]"
                >
                  <ArrowDown size={15} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                  {newBelowCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[var(--wn-emerald)] text-[var(--wn-white)] text-[11px]">
                      {newBelowCount}
                    </span>
                  )}
                </button>
              </div>
            )}

            {/* Composer or Locked Notice */}
            {isObserver ? null : activeConversation && !activeConversation.canSend ? (
              <div className="p-3 bg-[var(--wn-surface)] border-t border-[var(--wn-border)] text-center text-xs font-semibold text-[var(--wn-text-secondary)] flex items-center justify-center gap-1.5">
                <Lock size={14} aria-hidden="true" />
                <span>{labels.lockedBanner}</span>
              </div>
            ) : (
              <MessengerComposer
                conversationId={activeId}
                canSend={Boolean(activeConversation?.canSend ?? true)}
                myRole={activeConversation?.myRole || userRole}
                initialDraft={effectiveInitialDraft}
                replyTo={replyTo}
                editingMessage={editingMessage}
                droppedFile={droppedFile}
                onConsumeDroppedFile={() => setDroppedFile(null)}
                focusTrigger={composerFocusNonce}
                sending={sending}
                labels={labels}
                onClearReply={() => setReplyTo(null)}
                onCancelEdit={() => setEditingMessage(null)}
                onSendText={sendText}
                onSaveEdit={handleSaveEdit}
                onSendVoice={sendVoice}
                onSendAttachment={sendAttachment}
                onSendAyahCard={sendAyahCard}
                onTypingSignal={(mode) => {
                  if (activeId) {
                    api.post(`/api/chat/conversations/${activeId}/typing`, { mode }, { auth: true }).catch(() => {});
                  }
                }}
                onDraftChange={handleDraftChange}
              />
            )}
          </>
        )}
      </div>

      {/* Confirm Before Delete Modal */}
      <Modal
        isOpen={Boolean(deleteTargetId)}
        onClose={() => setDeleteTargetId('')}
        title={labels.confirmDeleteTitle}
        maxWidth="400px"
        ariaLabel={labels.confirmDeleteTitle}
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--wn-text-secondary)] leading-relaxed">{labels.confirmDeleteDesc}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={confirmDeleteNow}
              className="flex-1 min-h-[42px] rounded-xl bg-[var(--wn-danger)] text-[var(--wn-white)] text-xs font-bold cursor-pointer"
            >
              {labels.confirmDeleteBtn}
            </button>
            <button
              type="button"
              onClick={() => setDeleteTargetId('')}
              className="px-4 min-h-[42px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] text-xs font-bold text-[var(--wn-text-secondary)] cursor-pointer"
            >
              {labels.cancel}
            </button>
          </div>
        </div>
      </Modal>

      {/* Shared Recitations, Photos & PDFs Drawer */}
      <MessengerMediaDrawer
        isOpen={mediaDrawerOpen}
        onClose={() => setMediaDrawerOpen(false)}
        conversationId={activeId}
        locale={locale}
        labels={labels}
        onJumpToMessage={jumpToMessage}
      />
    </section>
  );
}
