import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Audio } from 'expo-av';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import {
  BookOpen,
  Check,
  CheckCheck,
  ClipboardCheck,
  Clock,
  FileText,
  Image as ImageIcon,
  Mic,
  Paperclip,
  Pause,
  Pin,
  Play,
  Reply,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { swrCache } from '../../src/lib/cache';
import {
  canAutoScrollChatToLatest,
  mergeChatMessages,
  normalizeDigits,
  resolveChatScrollAnchor,
  resolveOlderChatPageMeta,
  shouldDeferChatMergeForOlderPage,
} from '../../src/lib/contracts';
import { uploadChatAudioDirect, uploadChatMediaDirect } from '../../src/lib/directUpload';
import { SurahMeta } from '../../src/lib/surahs';
import { IslamicHero } from '../../src/components/IslamicHero';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { StateView } from '../../src/components/StateView';
import { SurahPickerModal } from '../../src/components/SurahPickerModal';
import { colors, fonts, radius, spacing, TOUCH_MIN } from '../../src/theme/tokens';

const SPEEDS = [1, 1.5, 2];
const REACTIONS = ['🌟', '✅', '🤲', '❤️', '👍'];
const QUICK_CHIPS_AR = [
  'ما شاء الله، تلاوة متقنة 🌟',
  'أحسنت، بارك الله فيك 🤲',
  'أعد المقطع الأخير مع مراعاة المد والغنة',
  'أرسل تسميع الورد هنا صوتياً عندما تجهز 🎙️',
];
const QUICK_CHIPS_EN = [
  'Mashallah, excellent recitation 🌟',
  'Well done, keep it up 🤲',
  'Please repeat the last section with Madd & Ghunnah',
  'Send your audio recitation here when ready 🎙️',
];

interface TimestampNote {
  _id: string;
  second: number;
  authorName: string;
  text: string;
}

interface ChatMsg {
  _id: string;
  seq: number;
  clientId: string;
  sender: string;
  senderRole: string;
  senderName: string;
  recipientScope?: string;
  isMe: boolean;
  kind: string;
  isDeleted?: boolean;
  text: string;
  translation?: string;
  editedAt?: string | null;
  replyTo?: {
    messageId: string;
    senderName: string;
    textSnippet: string;
  } | null;
  audio?: {
    url: string;
    durationSeconds: number;
    isListened?: boolean;
    timestampNotes?: TimestampNote[];
  } | null;
  attachment?: {
    url: string;
    name: string;
    contentType: string;
  } | null;
  ayahCard?: {
    surahNumber: number;
    surahNameAr?: string;
    fromAyah: number;
    toAyah: number;
    uthmaniText?: string;
    note?: string;
  } | null;
  activityCard?: {
    title?: string;
    subtitle?: string;
    summary?: string;
    badge?: string;
    surah?: string;
    score?: number;
  } | null;
  reactions?: { emoji: string; user: string }[];
  isStarred?: boolean;
  deliveryStatus?: 'sent' | 'delivered' | 'read';
  createdAt: string;
  _optimistic?: boolean;
}

function fmtSec(sec = 0): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function TeacherChatThreadScreen() {
  const router = useRouter();
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { palette, isDark } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const convId = String(conversationId || '');
  const userId = String(user?._id || user?.id || '');

  const [title, setTitle] = useState(ar ? 'محادثة الطالب' : 'Student Chat');
  const [convType, setConvType] = useState('direct');
  const [chatPolicy, setChatPolicy] = useState<'everyone' | 'teacher_only' | 'locked'>('everyone');
  const [pinnedBanner, setPinnedBanner] = useState('');

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [initialError, setInitialError] = useState('');
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [selectedMsgMenu, setSelectedMsgMenu] = useState<ChatMsg | null>(null);

  // Edit Message Modal
  const [editingMsg, setEditingMsg] = useState<ChatMsg | null>(null);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Ayah Card Composer Modal
  const [ayahModalOpen, setAyahModalOpen] = useState(false);
  const [surahPickerOpen, setSurahPickerOpen] = useState(false);
  const [ayahSurah, setAyahSurah] = useState<SurahMeta>({
    number: 1,
    nameAr: 'الفاتحة',
    nameEn: 'Al-Fatihah',
    ayahs: 7,
    startPage: 1,
    juz: 1,
  });
  const [ayahFrom, setAyahFrom] = useState('1');
  const [ayahTo, setAyahTo] = useState('7');
  const [ayahNote, setAyahNote] = useState('');

  // Shared Media Gallery Modal
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [sharedMediaTab, setSharedMediaTab] = useState<'voices' | 'media' | 'files' | 'ayahs'>('voices');
  const [sharedMedia, setSharedMedia] = useState<{
    voices: ChatMsg[];
    media: ChatMsg[];
    files: ChatMsg[];
    ayahs: ChatMsg[];
  }>({ voices: [], media: [], files: [], ayahs: [] });

  // Image Lightbox Modal
  const [lightboxUri, setLightboxUri] = useState('');
  const [lightboxTitle, setLightboxTitle] = useState('');
  const [openingMediaId, setOpeningMediaId] = useState('');

  // Voice Note & Timestamped Tajweed Note Modal
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [playingId, setPlayingId] = useState('');
  const [playPositionSec, setPlayPositionSec] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [tajweedNoteTarget, setTajweedNoteTarget] = useState<{ msgId: string; second: number } | null>(null);
  const [tajweedNoteText, setTajweedNoteText] = useState('');

  const recRef = useRef<Audio.Recording | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recSecRef = useRef(0);
  const soundRef = useRef<Audio.Sound | null>(null);
  const listRef = useRef<FlatList<ChatMsg>>(null);
  const lastSeqRef = useRef(0);
  const olderCursorRef = useRef<number | null>(null);
  const hasMoreOlderRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const olderErrorRef = useRef('');
  const olderRequestRef = useRef(0);
  const contentHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const pendingScrollAdjustRef = useRef<{ height: number } | null>(null);
  const pendingAnchorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoScrollGuardUntilRef = useRef(0);
  const scrollToLatestTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendingTextRef = useRef(false);
  const pollTickRef = useRef(0);
  const appStateRef = useRef(AppState.currentState);

  // Programmatic scroll-to-bottom must not be mistaken for the teacher reaching the top,
  // otherwise opening/flinging a thread would immediately request an older page.
  const scrollToLatest = useCallback((animated: boolean, delayMs = 80) => {
    const settleMs = animated ? 900 : 300;
    autoScrollGuardUntilRef.current = Date.now() + delayMs + settleMs;
    if (scrollToLatestTimerRef.current) clearTimeout(scrollToLatestTimerRef.current);
    scrollToLatestTimerRef.current = setTimeout(() => {
      scrollToLatestTimerRef.current = null;
      // Never yank the reader to the bottom while an older page is loading or anchored.
      if (
        !canAutoScrollChatToLatest({
          loadingOlder: loadingOlderRef.current,
          pendingScrollAnchor: pendingScrollAdjustRef.current !== null,
        })
      ) {
        return;
      }
      autoScrollGuardUntilRef.current = Math.max(autoScrollGuardUntilRef.current, Date.now() + settleMs);
      listRef.current?.scrollToEnd({ animated });
    }, delayMs);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      appStateRef.current = next;
    });
    return () => {
      sub.remove();
      if (scrollToLatestTimerRef.current) clearTimeout(scrollToLatestTimerRef.current);
      if (pendingAnchorTimerRef.current) clearTimeout(pendingAnchorTimerRef.current);
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (recRef.current) void recRef.current.stopAndUnloadAsync().catch(() => {});
      if (soundRef.current) void soundRef.current.unloadAsync().catch(() => {});
    };
  }, []);

  const loadThread = useCallback(
    async (mode: 'initial' | 'delta' | 'syncWindow' = 'initial') => {
      if (!convId) return;
      if (mode !== 'initial' && appStateRef.current !== 'active') return;
      if (mode === 'initial') {
        setLoading(true);
        setInitialError('');
        // Fresh thread/window load: invalidate in-flight older-page requests and their cursor.
        lastSeqRef.current = 0;
        olderRequestRef.current += 1;
        olderCursorRef.current = null;
        hasMoreOlderRef.current = false;
        loadingOlderRef.current = false;
        olderErrorRef.current = '';
        contentHeightRef.current = 0;
        scrollOffsetRef.current = 0;
        pendingScrollAdjustRef.current = null;
        if (pendingAnchorTimerRef.current) {
          clearTimeout(pendingAnchorTimerRef.current);
          pendingAnchorTimerRef.current = null;
        }
        if (scrollToLatestTimerRef.current) {
          clearTimeout(scrollToLatestTimerRef.current);
          scrollToLatestTimerRef.current = null;
        }
        setHasMoreOlder(false);
        setLoadingOlder(false);
        setOlderError('');
      }
      try {
        if (mode === 'initial') {
          const inbox = await api.get<{ conversations?: Array<Record<string, unknown>> }>(
            '/api/chat/conversations?ensure=false',
            { auth: true }
          );
          const found = (inbox.conversations || []).find((c) => String(c._id) === convId);
          if (found) {
            const tObj = found.title as { ar?: string; en?: string } | undefined;
            setTitle((ar ? tObj?.ar : tObj?.en) || tObj?.ar || (ar ? 'محادثة' : 'Chat'));
            setConvType(String(found.type || 'direct'));
            if (found.chatPolicy) setChatPolicy(found.chatPolicy as 'everyone' | 'teacher_only' | 'locked');
          }
        }

        const q =
          mode === 'delta' && lastSeqRef.current > 0
            ? `?afterSeq=${lastSeqRef.current}&lang=${locale}`
            : `?lang=${locale}`;
        const res = await api.get<{
          messages?: ChatMsg[];
          lastSeq?: number;
          hasMore?: boolean;
          nextBeforeSeq?: number | null;
          chatPolicy?: 'everyone' | 'teacher_only' | 'locked';
          pinnedMessages?: Array<{ textSnippet?: string }>;
        }>(`/api/chat/conversations/${encodeURIComponent(convId)}/messages${q}`, { auth: true });

        if (res.chatPolicy) setChatPolicy(res.chatPolicy);
        setPinnedBanner(res.pinnedMessages?.[0]?.textSnippet || '');
        // A successful load (including a background poll) proves the thread is reachable again.
        setInitialError('');

        const incoming = res.messages || [];
        const prevMaxSeq = lastSeqRef.current;

        if (mode === 'initial') {
          // Only the initial latest-page response seeds older pagination; delta/syncWindow
          // polling must never reset a cursor that has already walked further back.
          const meta = resolveOlderChatPageMeta({
            hasMore: res.hasMore,
            nextBeforeSeq: res.nextBeforeSeq,
            messages: incoming,
          });
          olderCursorRef.current = meta.nextBeforeSeq;
          hasMoreOlderRef.current = meta.hasMore;
          setHasMoreOlder(meta.hasMore);
        }

        // Do not apply live/delta rows while an older page is loading or its prepend is
        // waiting for layout: appended growth would otherwise inflate the scroll-anchor delta.
        // Skipping leaves lastSeqRef untouched so the next delta poll re-fetches the same rows.
        const deferLiveMerge = shouldDeferChatMergeForOlderPage({
          mode,
          loadingOlder: loadingOlderRef.current,
          pendingScrollAnchor: pendingScrollAdjustRef.current !== null,
        });
        if (!deferLiveMerge && (incoming.length > 0 || mode === 'initial')) {
          setMessages((prev) => {
            const merged = mergeChatMessages(prev, incoming, { replace: mode === 'initial' });
            lastSeqRef.current = merged.reduce((acc, m) => Math.max(acc, Number(m.seq) || 0), 0);
            return merged;
          });
          const hasNewSeq = incoming.some((m) => (m.seq || 0) > prevMaxSeq);
          if (mode === 'initial' || hasNewSeq) {
            scrollToLatest(mode !== 'initial', 80);
          }
        }

        if (res.lastSeq && res.lastSeq > 0) {
          await api
            .put(`/api/chat/conversations/${encodeURIComponent(convId)}/read`, { seq: res.lastSeq }, { auth: true })
            .catch(() => {});
        }
      } catch (err) {
        // Polling failures with already-loaded messages stay non-destructive; only the
        // latest-page initial load owns the blocking error + Retry state.
        if (mode === 'initial') {
          setInitialError(err instanceof Error && err.message ? err.message : t.common.errorGeneric);
        }
      } finally {
        if (mode === 'initial') setLoading(false);
      }
    },
    [ar, convId, locale, scrollToLatest, t.common.errorGeneric]
  );

  const loadOlder = useCallback(
    async (auto = false) => {
      if (!convId) return;
      // A failed page must be retried deliberately from the header, not on every scroll tick.
      if (auto && olderErrorRef.current) return;
      const cursor = olderCursorRef.current;
      if (!hasMoreOlderRef.current || loadingOlderRef.current || cursor === null) return;

      // A queued scroll-to-bottom must not fight the older-page anchor we are about to take.
      if (scrollToLatestTimerRef.current) {
        clearTimeout(scrollToLatestTimerRef.current);
        scrollToLatestTimerRef.current = null;
      }
      loadingOlderRef.current = true;
      const requestId = olderRequestRef.current + 1;
      olderRequestRef.current = requestId;
      setLoadingOlder(true);
      olderErrorRef.current = '';
      setOlderError('');

      try {
        const res = await api.get<{
          messages?: ChatMsg[];
          hasMore?: boolean;
          nextBeforeSeq?: number | null;
        }>(
          `/api/chat/conversations/${encodeURIComponent(convId)}/messages?beforeSeq=${cursor}&limit=50&lang=${locale}`,
          { auth: true }
        );
        if (requestId !== olderRequestRef.current) return;

        const incoming = Array.isArray(res.messages) ? res.messages : [];
        const meta = resolveOlderChatPageMeta({
          hasMore: res.hasMore,
          nextBeforeSeq: res.nextBeforeSeq,
          messages: incoming,
          requestedBeforeSeq: cursor,
        });
        olderCursorRef.current = meta.nextBeforeSeq;
        hasMoreOlderRef.current = meta.hasMore;
        setHasMoreOlder(meta.hasMore);

        if (incoming.length > 0) {
          // Anchor the viewport before the list grows; onContentSizeChange restores the offset.
          if (scrollToLatestTimerRef.current) {
            clearTimeout(scrollToLatestTimerRef.current);
            scrollToLatestTimerRef.current = null;
          }
          const anchor = { height: contentHeightRef.current };
          pendingScrollAdjustRef.current = anchor;
          if (pendingAnchorTimerRef.current) clearTimeout(pendingAnchorTimerRef.current);
          // Safety net: if the native layout event never arrives, release the deferred
          // polling/scroll guards instead of leaving the chat frozen.
          pendingAnchorTimerRef.current = setTimeout(() => {
            pendingAnchorTimerRef.current = null;
            if (pendingScrollAdjustRef.current === anchor) pendingScrollAdjustRef.current = null;
          }, 1200);
          setMessages((prev) => mergeChatMessages(prev, incoming));
        }
      } catch (err) {
        if (requestId !== olderRequestRef.current) return;
        const message = err instanceof Error ? err.message : t.common.errorGeneric;
        olderErrorRef.current = message;
        setOlderError(message);
      } finally {
        if (requestId === olderRequestRef.current) {
          loadingOlderRef.current = false;
          setLoadingOlder(false);
        }
      }
    },
    [convId, locale, t.common.errorGeneric]
  );

  const handleThreadScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize } = event.nativeEvent;
    scrollOffsetRef.current = contentOffset.y;
    contentHeightRef.current = contentSize.height;
    if (contentOffset.y <= 24 && Date.now() >= autoScrollGuardUntilRef.current) {
      void loadOlder(true);
    }
  };

  const handleContentSizeChange = useCallback((_width: number, height: number) => {
    const anchor = resolveChatScrollAnchor({
      anchorHeight: pendingScrollAdjustRef.current ? pendingScrollAdjustRef.current.height : null,
      nextContentHeight: height,
      currentOffset: scrollOffsetRef.current,
    });
    contentHeightRef.current = height;
    if (anchor.clearAnchor) {
      pendingScrollAdjustRef.current = null;
      if (pendingAnchorTimerRef.current) {
        clearTimeout(pendingAnchorTimerRef.current);
        pendingAnchorTimerRef.current = null;
      }
    }
    if (anchor.offset !== null) {
      // Keep the previously visible message under the reader's eye after older rows are prepended.
      listRef.current?.scrollToOffset({ offset: anchor.offset, animated: false });
    }
  }, []);

  useEffect(() => {
    if (!convId) return undefined;
    let active = true;
    void swrCache.get<string>(`chat_draft_${convId}`, 7 * 24 * 60 * 60 * 1000).then((savedDraft) => {
      if (active && savedDraft) setText((prev) => prev || savedDraft);
    });
    return () => {
      active = false;
    };
  }, [convId]);

  useEffect(() => {
    if (!convId) return undefined;
    const handle = setTimeout(() => {
      if (text.trim()) {
        void swrCache.set(`chat_draft_${convId}`, text);
      } else {
        void swrCache.clear(`chat_draft_${convId}`);
      }
    }, 350);
    return () => clearTimeout(handle);
  }, [convId, text]);

  const openSharedMediaGallery = async () => {
    if (!convId) return;
    setMediaModalOpen(true);
    setLoadingMedia(true);
    try {
      const res = await api.get<{
        voices?: ChatMsg[];
        media?: ChatMsg[];
        files?: ChatMsg[];
        ayahs?: ChatMsg[];
      }>(`/api/chat/conversations/${encodeURIComponent(convId)}/shared-media?lang=${locale}`, { auth: true });
      setSharedMedia({
        voices: res.voices || [],
        media: res.media || [],
        files: res.files || [],
        ayahs: res.ayahs || [],
      });
    } catch {
      setSharedMedia({ voices: [], media: [], files: [], ayahs: [] });
    } finally {
      setLoadingMedia(false);
    }
  };

  const sendAyahCard = async () => {
    if (!convId || sending) return;
    const fromNum = Math.max(1, Math.min(ayahSurah.ayahs, Number.parseInt(normalizeDigits(ayahFrom), 10) || 1));
    const toNum = Math.max(fromNum, Math.min(ayahSurah.ayahs, Number.parseInt(normalizeDigits(ayahTo), 10) || fromNum));
    setSending(true);
    try {
      const clientId = `tayh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await api.post<{ message?: ChatMsg }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages`,
        {
          kind: 'ayah_card',
          clientId,
          lang: locale,
          text: ayahNote.trim() || `سورة ${ayahSurah.nameAr} (${fromNum}-${toNum})`,
          ayahCard: {
            surahNumber: ayahSurah.number,
            surahNameAr: ayahSurah.nameAr,
            fromAyah: fromNum,
            toAyah: toNum,
            note: ayahNote.trim().slice(0, 300),
          },
        },
        { auth: true }
      );
      if (res.message) {
        setMessages((prev) => [...prev, res.message!]);
        lastSeqRef.current = Math.max(lastSeqRef.current, res.message.seq || 0);
      }
      setAyahModalOpen(false);
      setAyahNote('');
      scrollToLatest(true, 80);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    void loadThread('initial');
    const poll = setInterval(() => {
      if (appStateRef.current !== 'active') return;
      pollTickRef.current += 1;
      // Every 4th tick (~14s) refresh window so edits/deletes/reactions/read receipts stay in sync
      const mode = pollTickRef.current % 4 === 0 ? 'syncWindow' : 'delta';
      void loadThread(mode);
    }, 3500);
    return () => clearInterval(poll);
  }, [loadThread]);

  const sendText = async (overrideText?: string) => {
    const clean = (overrideText ?? text).trim();
    if (!clean || !convId || sending || sendingTextRef.current) return;

    sendingTextRef.current = true;
    setSending(true);
    const clientId = `tmob_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const optimistic: ChatMsg = {
      _id: `opt_${clientId}`,
      seq: (lastSeqRef.current || 0) + 0.1,
      clientId,
      sender: userId,
      senderRole: 'teacher',
      senderName: user?.name || (ar ? 'المعلم' : 'Teacher'),
      isMe: true,
      kind: 'text',
      text: clean,
      replyTo: replyTo ? { messageId: replyTo._id, senderName: replyTo.senderName, textSnippet: replyTo.text } : null,
      createdAt: new Date().toISOString(),
      _optimistic: true,
    };

    if (!overrideText) {
      setText('');
      void swrCache.clear(`chat_draft_${convId}`);
    }
    const activeReplyId = replyTo?._id;
    setReplyTo(null);
    setMessages((prev) => [...prev, optimistic]);
    scrollToLatest(true, 60);

    try {
      const res = await api.post<{ message?: ChatMsg }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages`,
        { kind: 'text', text: clean, clientId, lang: locale, replyToId: activeReplyId },
        { auth: true }
      );
      void Haptics.selectionAsync().catch(() => {});
      if (res.message) {
        setMessages((prev) => prev.map((m) => (m._id === optimistic._id ? res.message! : m)));
        lastSeqRef.current = Math.max(lastSeqRef.current, res.message.seq || 0);
      }
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m._id !== optimistic._id));
      if (!overrideText) setText(clean);
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      sendingTextRef.current = false;
      setSending(false);
    }
  };

  const startVoice = async () => {
    if (sending || recording) return;
    try {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          t.common.errorTitle,
          ar ? 'يرجى السماح بصلاحية الميكروفون لإرسال التوجيه الصوتي.' : 'Please grant microphone permission.'
        );
        return;
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording: created } = await Audio.Recording.createAsync(
        Audio.RecordingOptionsPresets.HIGH_QUALITY
      );
      recRef.current = created;
      recSecRef.current = 0;
      setRecordSec(0);
      setRecording(true);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      void api
        .post(`/api/chat/conversations/${encodeURIComponent(convId)}/typing`, { mode: 'recording_audio' }, { auth: true })
        .catch(() => {});
      recTimerRef.current = setInterval(() => {
        recSecRef.current += 1;
        setRecordSec(recSecRef.current);
        if (recSecRef.current >= 300) {
          void finishVoice(true);
        }
      }, 1000);
    } catch {
      setRecording(false);
    }
  };

  const finishVoice = async (shouldSend: boolean) => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    const active = recRef.current;
    recRef.current = null;
    setRecording(false);
    if (!active) return;

    try {
      await active.stopAndUnloadAsync();
      const uri = active.getURI();
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      if (!shouldSend || !uri) return;

      setSending(true);
      const clientId = `tmob_voc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const dur = Math.max(1, recSecRef.current);
      try {
        const storageFile = await uploadChatAudioDirect({ uri, ownerId: userId });
        await api.post(
          `/api/chat/conversations/${encodeURIComponent(convId)}/messages`,
          { kind: 'voice', clientId, storageFile, durationSeconds: dur, lang: locale, replyToId: replyTo?._id },
          { auth: true }
        );
      } catch {
        const form = new FormData();
        form.append('audio', { uri, name: `voice-${Date.now()}.m4a`, type: 'audio/mp4' } as unknown as Blob);
        form.append('clientId', clientId);
        form.append('durationSeconds', String(dur));
        await api.uploadMultipart(`/api/chat/conversations/${encodeURIComponent(convId)}/multipart-voice`, form);
      }
      setReplyTo(null);
      await loadThread('delta');
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSending(false);
    }
  };

  const playVoice = async (msg: ChatMsg, seekSec = 0) => {
    if (!msg.audio?.url) return;
    if (playingId === msg._id && seekSec === 0) {
      await soundRef.current?.stopAsync().catch(() => {});
      await soundRef.current?.unloadAsync().catch(() => {});
      soundRef.current = null;
      setPlayingId('');
      setPlayPositionSec(0);
      return;
    }

    try {
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      if (soundRef.current) {
        await soundRef.current.unloadAsync().catch(() => {});
        soundRef.current = null;
      }
      // Stable cacheKey avoids re-downloading the same voice note when tapping multiple timestamp notes
      const localUri = await api.downloadAuthenticatedFile(
        msg.audio.url,
        `chat-${msg._id}.m4a`,
        false,
        `chat-voice-${msg._id}`
      );
      const { sound } = await Audio.Sound.createAsync(
        { uri: localUri },
        { shouldPlay: true, rate: SPEEDS[speedIdx], shouldCorrectPitch: true, positionMillis: seekSec * 1000 },
        (status) => {
          if (status.isLoaded) {
            setPlayPositionSec(Math.floor((status.positionMillis || 0) / 1000));
            if (status.didJustFinish) {
              setPlayingId('');
              setPlayPositionSec(0);
              void sound.unloadAsync().catch(() => {});
              if (soundRef.current === sound) {
                soundRef.current = null;
              }
            }
          }
        }
      );
      soundRef.current = sound;
      setPlayingId(msg._id);
      if (!msg.isMe) {
        void api
          .post(`/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msg._id}/listen`, {}, { auth: true })
          .catch(() => {});
      }
    } catch (err) {
      setPlayingId('');
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const cycleSpeed = async () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (soundRef.current) {
      await soundRef.current.setRateAsync(SPEEDS[next], true).catch(() => {});
    }
  };

  const openAttachment = async (item: ChatMsg) => {
    if (!item.attachment?.url || openingMediaId) return;
    setOpeningMediaId(item._id);
    try {
      const resolved = await api
        .get<{ url?: string }>(`${item.attachment.url}?mode=json`, { auth: true })
        .catch(() => null);

      if (item.kind === 'image') {
        if (resolved?.url) {
          setLightboxTitle(item.attachment.name || '');
          setLightboxUri(resolved.url);
          return;
        }
        const localImg = await api.downloadAuthenticatedFile(
          item.attachment.url,
          item.attachment.name || `img-${item._id}.jpg`,
          false,
          `chat-img-${item._id}`
        );
        setLightboxTitle(item.attachment.name || '');
        setLightboxUri(localImg);
        return;
      }

      if (resolved?.url) {
        await Linking.openURL(resolved.url);
        return;
      }

      Alert.alert(
        t.common.errorTitle,
        ar
          ? 'تعذر فتح رابط المرفق مباشرة حالياً. يمكنك عرضه من لوحة الويب أو إعادة المحاولة.'
          : 'Unable to open this attachment link right now.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setOpeningMediaId('');
    }
  };

  const submitTajweedTimestampNote = async () => {
    if (!tajweedNoteTarget || !tajweedNoteText.trim()) return;
    try {
      const res = await api.post<{ timestampNotes?: TimestampNote[] }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${tajweedNoteTarget.msgId}/timestamp-notes`,
        { second: tajweedNoteTarget.second, text: tajweedNoteText.trim() },
        { auth: true }
      );
      setMessages((prev) =>
        prev.map((m) =>
          m._id === tajweedNoteTarget.msgId && m.audio
            ? { ...m, audio: { ...m.audio, timestampNotes: res.timestampNotes } }
            : m
        )
      );
      setTajweedNoteTarget(null);
      setTajweedNoteText('');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const submitEditMessage = async () => {
    if (!editingMsg || savingEdit) return;
    const clean = editText.trim();
    if (!clean) return;
    setSavingEdit(true);
    try {
      const res = await api.patch<{ message?: ChatMsg }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${editingMsg._id}`,
        { text: clean },
        { auth: true }
      );
      if (res.message) {
        setMessages((prev) => prev.map((m) => (m._id === editingMsg._id ? { ...m, ...res.message! } : m)));
      } else {
        setMessages((prev) =>
          prev.map((m) => (m._id === editingMsg._id ? { ...m, text: clean, editedAt: new Date().toISOString() } : m))
        );
      }
      setEditingMsg(null);
      setEditText('');
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingEdit(false);
    }
  };

  const cycleCirclePolicy = async () => {
    const order: Array<'teacher_only' | 'everyone' | 'locked'> = ['teacher_only', 'everyone', 'locked'];
    const next = order[(order.indexOf(chatPolicy) + 1) % order.length];
    try {
      await api.patch(
        `/api/chat/conversations/${encodeURIComponent(convId)}/preferences`,
        { chatPolicy: next },
        { auth: true }
      );
      setChatPolicy(next);
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const pickAttachment = () => {
    Alert.alert(
      ar ? 'إرسال مرفق تعليمي' : 'Attach Study Material',
      ar ? 'اختر نوع الملف:' : 'Select file type:',
      [
        {
          text: ar ? 'صورة أو فيديو توضيحي' : 'Photo or Video',
          onPress: async () => {
            const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
            if (!perm.granted) return;
            const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.8 });
            if (!res.canceled && res.assets?.[0]) {
              const a = res.assets[0];
              await sendFileAsset(a.uri, a.fileName || 'media.jpg', a.mimeType || 'image/jpeg', a.fileSize);
            }
          },
        },
        {
          text: ar ? 'ملزمة PDF / متن تجويد' : 'PDF Worksheet',
          onPress: async () => {
            const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf' });
            if (!res.canceled && res.assets?.[0]) {
              const a = res.assets[0];
              await sendFileAsset(a.uri, a.name || 'tajweed.pdf', 'application/pdf', a.size);
            }
          },
        },
        { text: t.common.cancel, style: 'cancel' },
      ]
    );
  };

  const sendFileAsset = async (uri: string, filename: string, mimeType: string, fileSize?: number | null) => {
    setSending(true);
    const clientId = `tmob_att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      try {
        const uploaded = await uploadChatMediaDirect({ uri, ownerId: userId, filename, mimeType, fileSize });
        await api.post(
          `/api/chat/conversations/${encodeURIComponent(convId)}/messages`,
          { kind: uploaded.kind, clientId, storageFile: uploaded, text: text.trim() || '', lang: locale },
          { auth: true }
        );
      } catch {
        const form = new FormData();
        form.append('media', { uri, name: filename, type: mimeType } as unknown as Blob);
        form.append('clientId', clientId);
        if (text.trim()) form.append('text', text.trim());
        await api.uploadMultipart(`/api/chat/conversations/${encodeURIComponent(convId)}/multipart-media`, form);
      }
      setText('');
      await loadThread('delta');
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSending(false);
    }
  };

  const toggleReaction = async (msgId: string, emoji: string) => {
    setSelectedMsgMenu(null);
    try {
      const res = await api.post<{ reactions?: ChatMsg['reactions'] }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msgId}/reactions`,
        { emoji },
        { auth: true }
      );
      setMessages((prev) => prev.map((m) => (m._id === msgId ? { ...m, reactions: res.reactions } : m)));
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const toggleStarMessage = async (msgId: string) => {
    setSelectedMsgMenu(null);
    try {
      const res = await api.post<{ isStarred?: boolean }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msgId}/star`,
        {},
        { auth: true }
      );
      setMessages((prev) =>
        prev.map((m) => (m._id === msgId ? { ...m, isStarred: Boolean(res.isStarred) } : m))
      );
      void Haptics.selectionAsync().catch(() => {});
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const togglePinMessage = async (msgId: string) => {
    setSelectedMsgMenu(null);
    try {
      const res = await api.post<{ pinnedMessages?: Array<{ textSnippet?: string }> }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msgId}/pin`,
        {},
        { auth: true }
      );
      setPinnedBanner(res.pinnedMessages?.[0]?.textSnippet || '');
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const confirmDeleteMessage = (msg: ChatMsg) => {
    setSelectedMsgMenu(null);
    Alert.alert(
      ar ? 'حذف الرسالة؟' : 'Delete message?',
      ar ? 'سيتم حذف الرسالة للجميع مع الاحتفاظ بسجل الأمان الإداري.' : 'This message will be deleted for everyone.',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.delete,
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await api.delete(`/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msg._id}`, {
                  auth: true,
                });
                setMessages((prev) =>
                  prev.map((m) => (m._id === msg._id ? { ...m, isDeleted: true, text: '' } : m))
                );
              } catch (err) {
                Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
              }
            })();
          },
        },
      ]
    );
  };

  const policyLabel =
    chatPolicy === 'teacher_only'
      ? ar ? '🛡️ تسميع خاص للمعلم' : '🛡️ Teacher-only'
      : chatPolicy === 'locked'
        ? ar ? '🔒 مغلقة مؤقتاً' : '🔒 Locked'
        : ar ? '🌐 مفتوحة للحلقة' : '🌐 Open Circle';

  const quickChips = ar ? QUICK_CHIPS_AR : QUICK_CHIPS_EN;

  const canEditSelected = Boolean(
    selectedMsgMenu
    && selectedMsgMenu.isMe
    && selectedMsgMenu.kind === 'text'
    && !selectedMsgMenu._optimistic
    && Date.now() - new Date(selectedMsgMenu.createdAt).getTime() <= 30 * 60 * 1000
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={title}
        subtitle={convType === 'group_circle' ? policyLabel : undefined}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
        rightSlot={
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Pressable
              onPress={() => void openSharedMediaGallery()}
              style={styles.headerChip}
              accessibilityLabel={ar ? 'الوسائط المشتركة' : 'Shared Media'}
            >
              <ImageIcon size={14} color={colors.goldBright} />
            </Pressable>
            {convType === 'group_circle' ? (
              <Pressable onPress={() => void cycleCirclePolicy()} style={styles.headerChip}>
                <Text style={styles.headerChipText}>{policyLabel}</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => void cycleSpeed()} style={styles.headerChip}>
              <Text style={styles.headerChipText}>{SPEEDS[speedIdx]}x</Text>
            </Pressable>
          </View>
        }
      />

      {pinnedBanner ? (
        <View
          style={[
            styles.pinBanner,
            { flexDirection: rowDir, backgroundColor: palette.goldSoft, borderBottomColor: palette.gold },
          ]}
        >
          <Pin size={14} color={palette.gold} />
          <Text style={[styles.pinText, { textAlign: align, color: palette.text }]} numberOfLines={1}>
            {pinnedBanner}
          </Text>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {loading ? (
          <StateView mode="loading" title={t.common.loading} />
        ) : initialError && messages.length === 0 ? (
          <View style={styles.threadErrorWrap}>
            <StateView
              mode="error"
              title={ar ? 'تعذر تحميل المحادثة' : 'Could not load conversation'}
              description={initialError}
              actionLabel={t.common.retry}
              onAction={() => void loadThread('initial')}
            />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item._id}
            contentContainerStyle={styles.list}
            onScroll={handleThreadScroll}
            scrollEventThrottle={16}
            onContentSizeChange={handleContentSizeChange}
            ListHeaderComponent={
              <View style={styles.olderWrap}>
                {loadingOlder ? (
                  <View style={[styles.olderStatusRow, { flexDirection: rowDir }]}>
                    <ActivityIndicator size="small" color={palette.emerald} />
                    <Text style={[styles.olderStatusText, { color: palette.textSecondary }]}>
                      {ar ? 'جارٍ تحميل رسائل أقدم...' : 'Loading older messages...'}
                    </Text>
                  </View>
                ) : olderError ? (
                  <View style={[styles.olderErrorBox, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Text style={[styles.olderErrorTitle, { color: colors.danger }]}>
                      {ar ? 'تعذر تحميل الرسائل الأقدم' : 'Could not load older messages'}
                    </Text>
                    <Text style={[styles.olderErrorSub, { color: palette.textSecondary }]}>{olderError}</Text>
                    <PrimaryButton
                      label={t.common.retry}
                      variant="secondary"
                      onPress={() => void loadOlder(false)}
                      style={styles.olderBtn}
                    />
                  </View>
                ) : hasMoreOlder ? (
                  <PrimaryButton
                    label={ar ? 'تحميل رسائل أقدم' : 'Load older messages'}
                    variant="secondary"
                    onPress={() => void loadOlder(false)}
                    style={styles.olderBtn}
                  />
                ) : messages.length > 0 ? (
                  <Text style={[styles.olderStartText, { color: palette.textTertiary }]}>
                    {ar ? 'بداية المحادثة' : 'Beginning of conversation'}
                  </Text>
                ) : null}
              </View>
            }
            ListEmptyComponent={
              <StateView
                mode="empty"
                title={ar ? 'ابدأ توجيه الطالب هنا' : 'Start guiding your student'}
              />
            }
            renderItem={({ item }) => {
              const isMe = item.isMe;
              const isPlaying = playingId === item._id;
              const alignRow = isMe
                ? (isRTL ? 'flex-start' : 'flex-end')
                : (isRTL ? 'flex-end' : 'flex-start');

              return (
                <Pressable
                  onLongPress={() => !item.isDeleted && !item._optimistic && setSelectedMsgMenu(item)}
                  style={[styles.bubbleRow, { alignItems: alignRow }]}
                >
                  <View
                    style={[
                      styles.bubble,
                      isMe
                        ? styles.bubbleMe
                        : { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border },
                    ]}
                  >
                    {!isMe && item.senderName ? (
                      <Text style={[styles.senderName, { textAlign: align, color: palette.emerald }]}>
                        {item.senderName}{' '}
                        {item.recipientScope === 'teacher_only' ? (ar ? '• 🛡️ خاص لك' : '• 🛡️ Private') : ''}
                      </Text>
                    ) : null}

                    {item.replyTo ? (
                      <View
                        style={[
                          styles.replyBox,
                          isMe
                            ? styles.replyBoxMe
                            : { backgroundColor: palette.surfaceAlt, borderStartColor: palette.emerald },
                        ]}
                      >
                        <Text style={[styles.replySender, { textAlign: align }]} numberOfLines={1}>
                          {item.replyTo.senderName}
                        </Text>
                        <Text
                          style={[
                            styles.replySnippet,
                            { textAlign: align, color: isMe ? colors.mint : palette.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {item.replyTo.textSnippet}
                        </Text>
                      </View>
                    ) : null}

                    {item.isDeleted ? (
                      <Text style={[styles.deletedText, { color: isMe ? colors.mint : palette.textTertiary }]}>
                        {ar ? '🚫 تم حذف الرسالة' : '🚫 Message deleted'}
                      </Text>
                    ) : (
                      <>
                        {/* Voice Note + Timestamped Tajweed Notes */}
                        {item.kind === 'voice' && item.audio ? (
                          <View style={styles.voiceWrap}>
                            <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 8 }}>
                              <Pressable
                                onPress={() => void playVoice(item, 0)}
                                style={[styles.voiceBtn, isMe ? styles.voiceBtnMe : styles.voiceBtnPeer]}
                              >
                                {isPlaying ? (
                                  <Pause size={15} color={colors.white} />
                                ) : (
                                  <Play size={15} color={colors.white} />
                                )}
                                <Text style={styles.voiceDuration}>
                                  🎤 {fmtSec(isPlaying ? playPositionSec : item.audio.durationSeconds)}
                                </Text>
                              </Pressable>

                              <Pressable
                                onPress={() => {
                                  setTajweedNoteTarget({
                                    msgId: item._id,
                                    second: isPlaying ? playPositionSec : 0,
                                  });
                                  setTajweedNoteText('');
                                }}
                                style={[styles.addPinBtn, { backgroundColor: palette.goldSoft }]}
                              >
                                <Text style={[styles.addPinBtnText, { color: isDark ? palette.gold : colors.emeraldDark }]}>
                                  + {ar ? 'ملاحظة' : 'Note'} {fmtSec(isPlaying ? playPositionSec : 0)}
                                </Text>
                              </Pressable>
                            </View>

                            {(item.audio.timestampNotes || []).map((n) => (
                              <Pressable
                                key={n._id}
                                onPress={() => void playVoice(item, n.second)}
                                style={[styles.timestampPin, { backgroundColor: palette.goldSoft }]}
                              >
                                <Text style={[styles.timestampPinText, { textAlign: align, color: palette.text }]}>
                                  📌 [{fmtSec(n.second)}] {n.text}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        ) : null}

                        {/* Rich Ayah Card */}
                        {item.kind === 'ayah_card' && item.ayahCard ? (
                          <View style={[styles.ayahCard, { backgroundColor: palette.goldSoft, borderColor: palette.gold }]}>
                            <View style={[styles.cardBadgeRow, { flexDirection: rowDir }]}>
                              <BookOpen size={14} color={palette.gold} />
                              <Text style={[styles.ayahHeader, { color: isDark ? palette.gold : colors.emeraldDeep }]}>
                                {item.ayahCard.surahNameAr || `سورة ${item.ayahCard.surahNumber}`} ({item.ayahCard.fromAyah}–{item.ayahCard.toAyah})
                              </Text>
                            </View>
                            {item.ayahCard.uthmaniText ? (
                              <Text style={[styles.ayahBody, { color: palette.text }]}>
                                {item.ayahCard.uthmaniText}
                              </Text>
                            ) : null}
                            {item.ayahCard.note ? (
                              <Text style={[styles.ayahNote, { textAlign: align, color: palette.textSecondary }]}>
                                {item.ayahCard.note}
                              </Text>
                            ) : null}
                          </View>
                        ) : null}

                        {/* Homework & Session Summary Activity Cards */}
                        {(item.kind === 'homework_card' || item.kind === 'session_summary') && item.activityCard ? (
                          <View
                            style={[
                              styles.activityCard,
                              { backgroundColor: palette.emeraldSoft, borderColor: palette.emerald },
                            ]}
                          >
                            <View style={[styles.cardBadgeRow, { flexDirection: rowDir }]}>
                              <ClipboardCheck size={14} color={palette.emerald} />
                              <Text style={[styles.activityTitle, { color: palette.text }]} numberOfLines={2}>
                                {item.activityCard.title ||
                                  (item.kind === 'homework_card'
                                    ? ar ? 'واجب قرآني' : 'Homework Task'
                                    : ar ? 'ملخص الحصة' : 'Session Summary')}
                              </Text>
                            </View>
                            {item.activityCard.subtitle || item.activityCard.surah ? (
                              <Text style={[styles.activitySub, { textAlign: align, color: palette.textSecondary }]}>
                                {item.activityCard.subtitle || item.activityCard.surah}
                              </Text>
                            ) : null}
                            {item.activityCard.summary ? (
                              <Text style={[styles.activitySummary, { textAlign: align, color: palette.text }]}>
                                {item.activityCard.summary}
                              </Text>
                            ) : null}
                          </View>
                        ) : null}

                        {/* Attachment Card (Image Lightbox / Video / PDF) */}
                        {['image', 'video', 'pdf'].includes(item.kind) && item.attachment ? (
                          <Pressable
                            onPress={() => void openAttachment(item)}
                            disabled={openingMediaId === item._id}
                            style={[
                              styles.attachCard,
                              {
                                flexDirection: rowDir,
                                backgroundColor: isMe ? colors.emeraldDark : palette.surfaceAlt,
                              },
                            ]}
                          >
                            {openingMediaId === item._id ? (
                              <ActivityIndicator size="small" color={isMe ? colors.goldBright : palette.emerald} />
                            ) : item.kind === 'image' ? (
                              <ImageIcon size={16} color={isMe ? colors.goldBright : palette.emerald} />
                            ) : (
                              <FileText size={16} color={isMe ? colors.goldBright : palette.emerald} />
                            )}
                            <Text
                              style={[
                                styles.attachName,
                                { textAlign: align, color: isMe ? colors.white : palette.text },
                              ]}
                              numberOfLines={1}
                            >
                              {item.attachment.name}
                            </Text>
                          </Pressable>
                        ) : null}

                        {item.text ? (
                          <Text
                            style={[
                              styles.msgText,
                              isMe ? styles.msgTextMe : { color: palette.text },
                              { textAlign: align },
                            ]}
                          >
                            {item.text}
                          </Text>
                        ) : null}

                        {/* Automatic Translation Bubble */}
                        {item.translation && item.translation.trim() && item.translation.trim() !== item.text.trim() ? (
                          <View
                            style={[
                              styles.translationBox,
                              {
                                borderTopColor: isMe ? 'rgba(255,255,255,0.22)' : palette.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.translationText,
                                { textAlign: align, color: isMe ? colors.mint : palette.textSecondary },
                              ]}
                            >
                              🌐 {item.translation}
                            </Text>
                          </View>
                        ) : null}
                      </>
                    )}

                    <View style={styles.metaFoot}>
                      {item.isStarred ? <Star size={11} color={colors.gold} fill={colors.gold} /> : null}
                      {item.editedAt && !item.isDeleted ? (
                        <Text style={[styles.timeText, { color: isMe ? colors.mint : palette.textTertiary }]}>
                          {ar ? '(معدّلة)' : '(edited)'}
                        </Text>
                      ) : null}
                      <Text style={[styles.timeText, { color: isMe ? colors.mint : palette.textTertiary }]}>
                        {new Date(item.createdAt).toLocaleTimeString(ar ? 'ar-EG' : 'en-US', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </Text>
                      {isMe && !item.isDeleted ? (
                        item._optimistic ? (
                          <Clock size={11} color={colors.mint} />
                        ) : item.deliveryStatus === 'read' ? (
                          <CheckCheck size={13} color={colors.goldBright} />
                        ) : item.deliveryStatus === 'delivered' ? (
                          <CheckCheck size={13} color={colors.mint} />
                        ) : (
                          <Check size={12} color={colors.mint} />
                        )
                      ) : null}
                    </View>
                  </View>

                  {(item.reactions || []).length > 0 ? (
                    <View style={styles.reactionsRow}>
                      {(item.reactions || []).map((r, i) => (
                        <Text
                          key={`${r.user}-${r.emoji}-${i}`}
                          style={[
                            styles.reactionPill,
                            { backgroundColor: palette.surface, borderColor: palette.border },
                          ]}
                        >
                          {r.emoji}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </Pressable>
              );
            }}
          />
        )}

        {/* Teacher Quick Tajweed & Encouragement Chips */}
        {!recording ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.quickBar, { flexDirection: rowDir, backgroundColor: palette.bg }]}
          >
            {quickChips.map((chip) => (
              <Pressable
                key={chip}
                onPress={() => setText((prev) => (prev.trim() ? `${prev.trim()} ${chip}` : chip))}
                disabled={sending}
                style={[
                  styles.quickChip,
                  { backgroundColor: palette.emeraldSoft, borderColor: palette.border },
                ]}
              >
                <Text style={[styles.quickChipText, { color: isDark ? palette.text : colors.emeraldDark }]}>
                  + {chip}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {replyTo ? (
          <View
            style={[
              styles.replyComposerBar,
              { flexDirection: rowDir, backgroundColor: palette.emeraldSoft },
            ]}
          >
            <Reply size={15} color={palette.emerald} />
            <Text style={[styles.replyComposerText, { textAlign: align, color: palette.text }]} numberOfLines={1}>
              {replyTo.senderName}: {replyTo.text || '🎤'}
            </Text>
            <Pressable onPress={() => setReplyTo(null)} style={styles.iconTouch}>
              <X size={16} color={palette.textSecondary} />
            </Pressable>
          </View>
        ) : null}

        <View
          style={[
            styles.composer,
            { flexDirection: rowDir, backgroundColor: palette.surface, borderTopColor: palette.border },
          ]}
        >
          {recording ? (
            <>
              <Pressable onPress={() => void finishVoice(false)} style={styles.cancelRecBtn}>
                <Trash2 size={18} color={colors.danger} />
              </Pressable>
              <View style={[styles.recPill, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}>
                <Text style={styles.recLabel}>🎙️ {fmtSec(recordSec)}</Text>
              </View>
              <Pressable onPress={() => void finishVoice(true)} style={styles.sendBtn}>
                <Send size={18} color={colors.white} />
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                onPress={pickAttachment}
                disabled={sending}
                style={[styles.attachBtn, { backgroundColor: palette.emeraldSoft }]}
                accessibilityLabel={ar ? 'إرفاق ملف' : 'Attach file'}
              >
                <Paperclip size={18} color={palette.emerald} />
              </Pressable>
              <Pressable
                onPress={() => setAyahModalOpen(true)}
                disabled={sending}
                style={[styles.attachBtn, { backgroundColor: palette.goldSoft }]}
                accessibilityLabel={ar ? 'إرسال بطاقة آية' : 'Send Ayah card'}
              >
                <BookOpen size={17} color={palette.gold} />
              </Pressable>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={ar ? 'اكتب توجيهك أو ملاحظتك للطالب...' : 'Message student...'}
                placeholderTextColor={palette.textTertiary}
                multiline
                style={[
                  styles.input,
                  {
                    textAlign: align,
                    backgroundColor: palette.surfaceAlt,
                    borderColor: palette.border,
                    color: palette.text,
                  },
                ]}
              />
              {text.trim() ? (
                <Pressable onPress={() => void sendText()} disabled={sending} style={styles.sendBtn}>
                  {sending ? (
                    <ActivityIndicator size="small" color={colors.white} />
                  ) : (
                    <Send size={18} color={colors.white} />
                  )}
                </Pressable>
              ) : (
                <Pressable onPress={() => void startVoice()} disabled={sending} style={styles.sendBtn}>
                  <Mic size={19} color={colors.white} />
                </Pressable>
              )}
            </>
          )}
        </View>
      </KeyboardAvoidingView>

      {/* Timestamped Tajweed Feedback Modal */}
      <Modal
        visible={Boolean(tajweedNoteTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setTajweedNoteTarget(null)}
      >
        <KeyboardAvoidingView
          style={styles.sheetBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.actionSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.modalHeading, { textAlign: align, color: palette.text }]}>
              {ar
                ? `📌 ملاحظة تجويد عند الثانية [${fmtSec(tajweedNoteTarget?.second || 0)}]`
                : `📌 Tajweed note at [${fmtSec(tajweedNoteTarget?.second || 0)}]`}
            </Text>
            <TextInput
              value={tajweedNoteText}
              onChangeText={setTajweedNoteText}
              placeholder={ar ? 'مثال: انتبه لزمن الإخفاء والغنة هنا...' : 'e.g. Watch Ghunnah length here...'}
              placeholderTextColor={palette.textTertiary}
              style={[
                styles.noteModalInput,
                {
                  textAlign: align,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                  color: palette.text,
                },
              ]}
            />
            <View style={{ flexDirection: rowDir, gap: 8 }}>
              <Pressable onPress={() => void submitTajweedTimestampNote()} style={[styles.modalSaveBtn, { flex: 1 }]}>
                <Text style={styles.modalSaveText}>{ar ? 'حفظ الملاحظة للطالب' : 'Save Note'}</Text>
              </Pressable>
              <Pressable
                onPress={() => setTajweedNoteTarget(null)}
                style={[styles.modalCancelBtn, { backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={[styles.modalCancelText, { color: palette.textSecondary }]}>{t.common.cancel}</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Edit Message Modal */}
      <Modal
        visible={Boolean(editingMsg)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingMsg(null)}
      >
        <KeyboardAvoidingView
          style={styles.sheetBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={[styles.actionSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.modalHeading, { textAlign: align, color: palette.text }]}>
              {ar ? '✏️ تعديل الرسالة' : '✏️ Edit Message'}
            </Text>
            <TextInput
              value={editText}
              onChangeText={setEditText}
              multiline
              placeholderTextColor={palette.textTertiary}
              style={[
                styles.noteModalInput,
                {
                  textAlign: align,
                  backgroundColor: palette.surfaceAlt,
                  borderColor: palette.border,
                  color: palette.text,
                  minHeight: 80,
                  textAlignVertical: 'top',
                },
              ]}
            />
            <View style={{ flexDirection: rowDir, gap: 8 }}>
              <Pressable
                onPress={() => void submitEditMessage()}
                disabled={savingEdit}
                style={[styles.modalSaveBtn, { flex: 1 }]}
              >
                <Text style={styles.modalSaveText}>
                  {savingEdit ? t.common.loading : ar ? 'حفظ التعديل' : 'Save Edit'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setEditingMsg(null)}
                style={[styles.modalCancelBtn, { backgroundColor: palette.surfaceAlt }]}
              >
                <Text style={[styles.modalCancelText, { color: palette.textSecondary }]}>{t.common.cancel}</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Image Lightbox Modal */}
      <Modal
        visible={Boolean(lightboxUri)}
        transparent
        animationType="fade"
        onRequestClose={() => setLightboxUri('')}
      >
        <View style={styles.lightboxBackdrop}>
          <SafeAreaView style={styles.lightboxSafe} edges={['top', 'bottom']}>
            <View style={[styles.lightboxTop, { flexDirection: rowDir }]}>
              <Text style={styles.lightboxTitle} numberOfLines={1}>
                {lightboxTitle || (ar ? 'معاينة الصورة' : 'Image Preview')}
              </Text>
              <Pressable onPress={() => setLightboxUri('')} style={styles.lightboxClose}>
                <X size={22} color={colors.white} />
              </Pressable>
            </View>
            {lightboxUri ? (
              <Image source={{ uri: lightboxUri }} style={styles.lightboxImg} resizeMode="contain" />
            ) : null}
          </SafeAreaView>
        </View>
      </Modal>

      {/* Long-press Action Menu */}
      <Modal
        visible={Boolean(selectedMsgMenu)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedMsgMenu(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSelectedMsgMenu(null)}>
          <View style={[styles.actionSheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.emojiBar}>
              {REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => selectedMsgMenu && void toggleReaction(selectedMsgMenu._id, emoji)}
                  style={[styles.emojiBtn, { backgroundColor: palette.surfaceAlt }]}
                >
                  <Text style={{ fontSize: 22 }}>{emoji}</Text>
                </Pressable>
              ))}
            </ScrollView>

            <Pressable
              onPress={() => {
                if (selectedMsgMenu) setReplyTo(selectedMsgMenu);
                setSelectedMsgMenu(null);
              }}
              style={[styles.sheetItem, { borderTopColor: palette.border }]}
            >
              <Text style={[styles.sheetItemText, { textAlign: align, color: palette.text }]}>
                {ar ? '↩️ الرد بالاقتباس' : '↩️ Reply'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => selectedMsgMenu && void toggleStarMessage(selectedMsgMenu._id)}
              style={[styles.sheetItem, { borderTopColor: palette.border }]}
            >
              <Text style={[styles.sheetItemText, { textAlign: align, color: palette.text }]}>
                {selectedMsgMenu?.isStarred
                  ? ar ? '⭐ إزالة النجمة من كشكول الفوائد' : '⭐ Remove Star'
                  : ar ? '⭐ تمييز بنجمة (كشكول الفوائد)' : '⭐ Star Message'}
              </Text>
            </Pressable>

            {canEditSelected ? (
              <Pressable
                onPress={() => {
                  if (selectedMsgMenu) {
                    setEditingMsg(selectedMsgMenu);
                    setEditText(selectedMsgMenu.text);
                  }
                  setSelectedMsgMenu(null);
                }}
                style={[styles.sheetItem, { borderTopColor: palette.border }]}
              >
                <Text style={[styles.sheetItemText, { textAlign: align, color: palette.text }]}>
                  {ar ? '✏️ تعديل نص الرسالة' : '✏️ Edit Message'}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => selectedMsgMenu && void togglePinMessage(selectedMsgMenu._id)}
              style={[styles.sheetItem, { borderTopColor: palette.border }]}
            >
              <Text style={[styles.sheetItemText, { textAlign: align, color: palette.text }]}>
                {ar ? '📌 تثبيت / إلغاء تثبيت أعلى المحادثة' : '📌 Pin / Unpin Message'}
              </Text>
            </Pressable>

            {selectedMsgMenu?.isMe || convType === 'group_circle' ? (
              <Pressable
                onPress={() => selectedMsgMenu && confirmDeleteMessage(selectedMsgMenu)}
                style={[styles.sheetItem, { borderTopColor: palette.border }]}
              >
                <Text style={[styles.sheetItemText, { textAlign: align, color: colors.danger }]}>
                  {ar ? '🗑️ حذف الرسالة للجميع' : '🗑️ Delete for Everyone'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Pressable>
      </Modal>

      {/* Send Ayah Card Modal */}
      <Modal visible={ayahModalOpen} transparent animationType="slide" onRequestClose={() => setAyahModalOpen(false)}>
        <KeyboardAvoidingView style={styles.sheetBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.actionSheet, { backgroundColor: palette.surface, borderColor: palette.border, gap: spacing.md }]}>
            <View style={{ flexDirection: rowDir, alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 16, fontFamily: fonts.extraBold, color: palette.text }}>
                {ar ? '📖 إرسال بطاقة آية / ورد' : '📖 Send Ayah Card'}
              </Text>
              <Pressable onPress={() => setAyahModalOpen(false)} style={styles.iconTouch}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <Pressable
              onPress={() => setSurahPickerOpen(true)}
              style={[
                styles.input,
                { backgroundColor: palette.emeraldSoft, borderColor: palette.border, justifyContent: 'center', minHeight: 44 },
              ]}
            >
              <Text style={{ textAlign: 'center', fontFamily: fonts.bold, color: palette.emerald }}>
                {ar ? `سورة ${ayahSurah.nameAr} (${ayahSurah.ayahs} آية) ▾` : `${ayahSurah.nameEn} (${ayahSurah.ayahs} ayahs) ▾`}
              </Text>
            </Pressable>
            <View style={{ flexDirection: rowDir, gap: spacing.sm }}>
              <TextInput
                style={[styles.input, { flex: 1, textAlign: 'center', backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={ayahFrom}
                onChangeText={setAyahFrom}
                keyboardType="number-pad"
                placeholder={ar ? 'من آية' : 'From'}
                placeholderTextColor={palette.textTertiary}
              />
              <TextInput
                style={[styles.input, { flex: 1, textAlign: 'center', backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
                value={ayahTo}
                onChangeText={setAyahTo}
                keyboardType="number-pad"
                placeholder={ar ? 'إلى آية' : 'To'}
                placeholderTextColor={palette.textTertiary}
              />
            </View>
            <TextInput
              style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              value={ayahNote}
              onChangeText={setAyahNote}
              placeholder={ar ? 'ملاحظة توجيهية (مثلاً: راجع أحكام الإدغام هنا)...' : 'Optional note...'}
              placeholderTextColor={palette.textTertiary}
              maxLength={300}
            />
            <PrimaryButton
              label={ar ? 'إرسال بطاقة الآية' : 'Send Ayah Card'}
              loading={sending}
              onPress={() => void sendAyahCard()}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <SurahPickerModal
        visible={surahPickerOpen}
        isRTL={isRTL}
        onClose={() => setSurahPickerOpen(false)}
        onSelect={(s) => {
          setAyahSurah(s);
          setAyahFrom('1');
          setAyahTo(String(Math.min(10, s.ayahs)));
        }}
      />

      {/* Shared Media Gallery Modal */}
      <Modal visible={mediaModalOpen} transparent animationType="slide" onRequestClose={() => setMediaModalOpen(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={[styles.actionSheet, { backgroundColor: palette.surface, borderColor: palette.border, maxHeight: '80%', gap: spacing.md }]}>
            <View style={{ flexDirection: rowDir, alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 16, fontFamily: fonts.extraBold, color: palette.text }}>
                {ar ? 'الوسائط والآيات المشتركة' : 'Shared Media & Ayahs'}
              </Text>
              <Pressable onPress={() => setMediaModalOpen(false)} style={styles.iconTouch}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <View style={{ flexDirection: rowDir, gap: 6 }}>
              {(
                [
                  { key: 'voices', ar: `صوتيات (${sharedMedia.voices.length})`, en: `Audio (${sharedMedia.voices.length})` },
                  { key: 'media', ar: `وسائط (${sharedMedia.media.length})`, en: `Media (${sharedMedia.media.length})` },
                  { key: 'files', ar: `ملفات (${sharedMedia.files.length})`, en: `Files (${sharedMedia.files.length})` },
                  { key: 'ayahs', ar: `آيات (${sharedMedia.ayahs.length})`, en: `Ayahs (${sharedMedia.ayahs.length})` },
                ] as const
              ).map((tabItem) => {
                const active = sharedMediaTab === tabItem.key;
                return (
                  <Pressable
                    key={tabItem.key}
                    onPress={() => setSharedMediaTab(tabItem.key)}
                    style={[
                      styles.quickChip,
                      {
                        flex: 1,
                        alignItems: 'center',
                        backgroundColor: active ? colors.emerald : palette.surfaceAlt,
                        borderColor: active ? colors.emerald : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: active ? colors.white : palette.textSecondary }} numberOfLines={1}>
                      {ar ? tabItem.ar : tabItem.en}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {loadingMedia ? (
              <ActivityIndicator size="small" color={palette.emerald} style={{ paddingVertical: 20 }} />
            ) : (
              <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 16 }}>
                {(sharedMedia[sharedMediaTab] || []).length === 0 ? (
                  <Text style={{ textAlign: 'center', color: palette.textSecondary, fontFamily: fonts.medium, paddingVertical: 20 }}>
                    {ar ? 'لا توجد عناصر في هذا القسم بعد.' : 'No items in this category yet.'}
                  </Text>
                ) : (
                  (sharedMedia[sharedMediaTab] || []).map((item) => (
                    <Pressable
                      key={item._id}
                      onPress={() => {
                        setMediaModalOpen(false);
                        if (item.kind === 'voice') void playVoice(item);
                        else if (item.attachment?.url) void openAttachment(item);
                      }}
                      style={{
                        padding: 10,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: palette.border,
                        backgroundColor: palette.surfaceAlt,
                      }}
                    >
                      <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: palette.text, textAlign: align }}>
                        {item.kind === 'ayah_card' && item.ayahCard
                          ? `📖 ${item.ayahCard.surahNameAr || `#${item.ayahCard.surahNumber}`} (${item.ayahCard.fromAyah}-${item.ayahCard.toAyah})`
                          : item.kind === 'voice'
                            ? `🎙️ ${item.senderName} (${fmtSec(item.audio?.durationSeconds || 0)})`
                            : `📎 ${item.attachment?.name || item.text || item.kind}`}
                      </Text>
                      {item.text ? (
                        <Text style={{ fontFamily: fonts.medium, fontSize: 11, color: palette.textSecondary, textAlign: align }} numberOfLines={2}>
                          {item.text}
                        </Text>
                      ) : null}
                    </Pressable>
                  ))
                )}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  headerChip: {
    paddingHorizontal: 10,
    minHeight: 34,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerChipText: { fontFamily: fonts.bold, fontSize: 11, color: colors.goldBright },
  pinBanner: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
  },
  pinText: { flex: 1, fontFamily: fonts.bold, fontSize: 12 },
  list: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.lg },
  threadErrorWrap: { padding: spacing.lg },
  olderWrap: { paddingBottom: spacing.xs, gap: spacing.sm },
  olderStatusRow: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  olderStatusText: { fontFamily: fonts.medium, fontSize: 12 },
  olderErrorBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.xs,
    alignItems: 'center',
  },
  olderErrorTitle: { fontFamily: fonts.bold, fontSize: 13, textAlign: 'center' },
  olderErrorSub: { fontFamily: fonts.regular, fontSize: 12, textAlign: 'center', lineHeight: 18 },
  olderBtn: { alignSelf: 'stretch' },
  olderStartText: { fontFamily: fonts.medium, fontSize: 11, textAlign: 'center', paddingVertical: spacing.xs },
  bubbleRow: { width: '100%' },
  bubble: {
    maxWidth: '84%',
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
  },
  bubbleMe: { backgroundColor: colors.emerald },
  senderName: { fontFamily: fonts.bold, fontSize: 11 },
  replyBox: { borderRadius: radius.sm, padding: 6, borderStartWidth: 3 },
  replyBoxMe: { backgroundColor: colors.emeraldDark, borderStartColor: colors.gold },
  replySender: { fontFamily: fonts.bold, fontSize: 11, color: colors.goldBright },
  replySnippet: { fontFamily: fonts.regular, fontSize: 11 },
  deletedText: { fontFamily: fonts.regular, fontSize: 12, fontStyle: 'italic' },
  msgText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 21 },
  msgTextMe: { color: colors.white },
  translationBox: { borderTopWidth: 1, paddingTop: 4, marginTop: 2 },
  translationText: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 19 },
  voiceWrap: { gap: 6, minWidth: 210 },
  voiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: radius.pill,
  },
  voiceBtnMe: { backgroundColor: colors.emeraldDark },
  voiceBtnPeer: { backgroundColor: colors.emerald },
  voiceDuration: { fontFamily: fonts.bold, fontSize: 12, color: colors.white },
  addPinBtn: {
    paddingHorizontal: 9,
    minHeight: 32,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  addPinBtnText: { fontFamily: fonts.bold, fontSize: 10 },
  timestampPin: {
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  timestampPinText: { fontFamily: fonts.bold, fontSize: 11 },
  ayahCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 4,
  },
  cardBadgeRow: { alignItems: 'center', gap: 6 },
  ayahHeader: { fontFamily: fonts.extraBold, fontSize: 12 },
  ayahBody: { fontFamily: fonts.quran, fontSize: 17, lineHeight: 29, textAlign: 'right' },
  ayahNote: { fontFamily: fonts.medium, fontSize: 12 },
  activityCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 4,
  },
  activityTitle: { flex: 1, fontFamily: fonts.extraBold, fontSize: 13 },
  activitySub: { fontFamily: fonts.semiBold, fontSize: 11 },
  activitySummary: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 19 },
  attachCard: {
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.md,
    padding: 9,
  },
  attachName: { flex: 1, fontFamily: fonts.bold, fontSize: 12 },
  metaFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  timeText: { fontFamily: fonts.regular, fontSize: 10 },
  reactionsRow: { flexDirection: 'row', gap: 4, marginTop: 2 },
  reactionPill: {
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 12,
    borderWidth: 1,
  },
  quickBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    gap: 6,
  },
  quickChip: {
    paddingHorizontal: 12,
    minHeight: 34,
    borderRadius: radius.pill,
    borderWidth: 1,
    justifyContent: 'center',
  },
  quickChipText: { fontFamily: fonts.bold, fontSize: 11 },
  replyComposerBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    alignItems: 'center',
    gap: 8,
  },
  replyComposerText: { flex: 1, fontFamily: fonts.medium, fontSize: 12 },
  iconTouch: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  composer: {
    padding: spacing.sm,
    borderTopWidth: 1,
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  attachBtn: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelRecBtn: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    borderRadius: radius.pill,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recPill: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recLabel: { fontFamily: fonts.bold, fontSize: 14, color: colors.danger },
  input: {
    flex: 1,
    minHeight: TOUCH_MIN,
    maxHeight: 110,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    fontFamily: fonts.medium,
    fontSize: 14,
  },
  sendBtn: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    borderRadius: radius.pill,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.48)',
    justifyContent: 'flex-end',
    padding: spacing.md,
  },
  actionSheet: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.md,
    gap: 8,
  },
  modalHeading: { fontFamily: fonts.bold, fontSize: 15 },
  noteModalInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontFamily: fonts.medium,
    fontSize: 14,
  },
  modalSaveBtn: {
    backgroundColor: colors.emerald,
    borderRadius: radius.md,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSaveText: { fontFamily: fonts.bold, fontSize: 13, color: colors.white },
  modalCancelBtn: {
    borderRadius: radius.md,
    paddingHorizontal: 16,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: { fontFamily: fonts.bold, fontSize: 13 },
  emojiBar: { gap: 10, paddingVertical: 8 },
  emojiBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetItem: {
    paddingVertical: 13,
    paddingHorizontal: spacing.sm,
    borderTopWidth: 1,
  },
  sheetItemText: { fontFamily: fonts.bold, fontSize: 14 },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
  },
  lightboxSafe: { flex: 1 },
  lightboxTop: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  lightboxTitle: { flex: 1, color: colors.white, fontFamily: fonts.bold, fontSize: 14 },
  lightboxClose: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: { flex: 1, width: '100%' },
});
