import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Modal,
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
  Check,
  CheckCheck,
  Clock,
  FileText,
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
import { uploadChatAudioDirect, uploadChatMediaDirect } from '../../src/lib/directUpload';
import { IslamicHero } from '../../src/components/IslamicHero';
import { StateView } from '../../src/components/StateView';
import { colors, fonts, radius, spacing, TOUCH_MIN } from '../../src/theme/tokens';

const SPEEDS = [1, 1.5, 2];
const REACTIONS = ['🌟', '✅', '🤲', '❤️', '👍'];
const QUICK_CHIPS_AR = [
  'ما شاء الله، تلاوة متقنة 🌟',
  'أحسنت، بارك الله فيك 🤲',
  'أعد المقطع الأخير مع مراعاة المد والغنة',
  'أرسل تسميع الورد هنا صوتياً عندما تجهز 🎙️',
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
  const { palette } = useTheme();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const convId = String(conversationId || '');
  const userId = String(user?._id || user?.id || '');

  const [title, setTitle] = useState(locale === 'ar' ? 'محادثة الطالب' : 'Student Chat');
  const [convType, setConvType] = useState('direct');
  const [chatPolicy, setChatPolicy] = useState<'everyone' | 'teacher_only' | 'locked'>('everyone');
  const [pinnedBanner, setPinnedBanner] = useState('');

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [selectedMsgMenu, setSelectedMsgMenu] = useState<ChatMsg | null>(null);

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

  useEffect(() => {
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (recRef.current) void recRef.current.stopAndUnloadAsync().catch(() => {});
      if (soundRef.current) void soundRef.current.unloadAsync().catch(() => {});
    };
  }, []);

  const loadThread = useCallback(async (deltaOnly = false) => {
    if (!convId) return;
    if (!deltaOnly) setLoading(true);
    try {
      if (!deltaOnly) {
        const inbox = await api.get<{ conversations?: Array<Record<string, unknown>> }>(
          '/api/chat/conversations?ensure=false',
          { auth: true }
        );
        const found = (inbox.conversations || []).find((c) => String(c._id) === convId);
        if (found) {
          const tObj = found.title as { ar?: string; en?: string } | undefined;
          setTitle((locale === 'ar' ? tObj?.ar : tObj?.en) || tObj?.ar || 'محادثة');
          setConvType(String(found.type || 'direct'));
          if (found.chatPolicy) setChatPolicy(found.chatPolicy as 'everyone' | 'teacher_only' | 'locked');
        }
      }

      const q = deltaOnly && lastSeqRef.current > 0
        ? `?afterSeq=${lastSeqRef.current}&lang=${locale}`
        : `?lang=${locale}`;
      const res = await api.get<{
        messages?: ChatMsg[];
        lastSeq?: number;
        chatPolicy?: 'everyone' | 'teacher_only' | 'locked';
        pinnedMessages?: Array<{ textSnippet?: string }>;
      }>(`/api/chat/conversations/${encodeURIComponent(convId)}/messages${q}`, { auth: true });

      if (res.chatPolicy) setChatPolicy(res.chatPolicy);
      setPinnedBanner(res.pinnedMessages?.[0]?.textSnippet || '');

      const incoming = res.messages || [];
      if (incoming.length > 0 || !deltaOnly) {
        setMessages((prev) => {
          const base = deltaOnly ? prev.filter((m) => !m._optimistic) : [];
          const map = new Map<string, ChatMsg>();
          for (const item of [...base, ...incoming]) {
            map.set(String(item._id), item);
          }
          const sorted = [...map.values()].sort((a, b) => (a.seq || 0) - (b.seq || 0));
          lastSeqRef.current = sorted.reduce((acc, m) => Math.max(acc, m.seq || 0), 0);
          return sorted;
        });
        if (incoming.length > 0) {
          setTimeout(() => listRef.current?.scrollToEnd({ animated: deltaOnly }), 80);
        }
      }

      if (res.lastSeq && res.lastSeq > 0) {
        await api.put(`/api/chat/conversations/${encodeURIComponent(convId)}/read`, { seq: res.lastSeq }, { auth: true }).catch(() => {});
      }
    } catch {
      // Keep UI responsive
    } finally {
      if (!deltaOnly) setLoading(false);
    }
  }, [convId, locale]);

  useEffect(() => {
    void loadThread(false);
    const poll = setInterval(() => void loadThread(true), 3500);
    return () => clearInterval(poll);
  }, [loadThread]);

  const sendText = async (overrideText?: string) => {
    const clean = (overrideText ?? text).trim();
    if (!clean || !convId || sending) return;

    const clientId = `tmob_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const optimistic: ChatMsg = {
      _id: `opt_${clientId}`,
      seq: (lastSeqRef.current || 0) + 0.1,
      clientId,
      sender: userId,
      senderRole: 'teacher',
      senderName: user?.name || 'المعلم',
      isMe: true,
      kind: 'text',
      text: clean,
      replyTo: replyTo ? { messageId: replyTo._id, senderName: replyTo.senderName, textSnippet: replyTo.text } : null,
      createdAt: new Date().toISOString(),
      _optimistic: true,
    };

    if (!overrideText) setText('');
    const activeReplyId = replyTo?._id;
    setReplyTo(null);
    setMessages((prev) => [...prev, optimistic]);
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 60);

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
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  const startVoice = async () => {
    if (sending) return;
    try {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t.common.errorTitle, 'يرجى السماح بصلاحية الميكروفون لإرسال التوجيه الصوتي.');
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
      void api.post(`/api/chat/conversations/${encodeURIComponent(convId)}/typing`, { mode: 'recording_audio' }, { auth: true }).catch(() => {});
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
      await loadThread(true);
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
      return;
    }

    try {
      if (soundRef.current) {
        await soundRef.current.unloadAsync().catch(() => {});
        soundRef.current = null;
      }
      const localUri = await api.downloadAuthenticatedFile(msg.audio.url, `chat-${msg._id}.m4a`);
      const { sound } = await Audio.Sound.createAsync(
        { uri: localUri },
        { shouldPlay: true, rate: SPEEDS[speedIdx], shouldCorrectPitch: true, positionMillis: seekSec * 1000 },
        (status) => {
          if (status.isLoaded) {
            setPlayPositionSec(Math.floor((status.positionMillis || 0) / 1000));
            if (status.didJustFinish) {
              setPlayingId('');
              setPlayPositionSec(0);
            }
          }
        }
      );
      soundRef.current = sound;
      setPlayingId(msg._id);
      if (!msg.isMe) {
        void api.post(`/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msg._id}/listen`, {}, { auth: true }).catch(() => {});
      }
    } catch {
      setPlayingId('');
    }
  };

  const cycleSpeed = async () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    if (soundRef.current) {
      await soundRef.current.setRateAsync(SPEEDS[next], true).catch(() => {});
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

  const cycleCirclePolicy = async () => {
    const order: Array<'teacher_only' | 'everyone' | 'locked'> = ['teacher_only', 'everyone', 'locked'];
    const next = order[(order.indexOf(chatPolicy) + 1) % order.length];
    try {
      await api.patch(`/api/chat/conversations/${encodeURIComponent(convId)}/preferences`, { chatPolicy: next }, { auth: true });
      setChatPolicy(next);
    } catch { /* ignore */ }
  };

  const pickAttachment = () => {
    Alert.alert(
      locale === 'ar' ? 'إرسال مرفق تعليمي' : 'Attach Study Material',
      locale === 'ar' ? 'اختر نوع الملف:' : 'Select file type:',
      [
        {
          text: locale === 'ar' ? 'صورة أو فيديو توضيحي' : 'Photo or Video',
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
          text: locale === 'ar' ? 'ملزمة PDF / متن تجويد' : 'PDF Worksheet',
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
      await loadThread(true);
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
    } catch { /* ignore */ }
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
    } catch { /* ignore */ }
  };

  const deleteMessage = async (msgId: string) => {
    setSelectedMsgMenu(null);
    try {
      await api.delete(`/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msgId}`, { auth: true });
      setMessages((prev) => prev.map((m) => (m._id === msgId ? { ...m, isDeleted: true, text: '' } : m)));
    } catch { /* ignore */ }
  };

  const policyLabel =
    chatPolicy === 'teacher_only'
      ? '🛡️ تسميع خاص للمعلم'
      : chatPolicy === 'locked'
        ? '🔒 مغلقة مؤقتاً'
        : '🌐 مفتوحة للحلقة';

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
        <View style={[styles.pinBanner, { flexDirection: rowDir }]}>
          <Pin size={14} color={colors.goldDark} />
          <Text style={[styles.pinText, { textAlign: align }]} numberOfLines={1}>
            {pinnedBanner}
          </Text>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {loading ? (
          <StateView mode="loading" title={t.common.loading} />
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item._id}
            contentContainerStyle={styles.list}
            ListEmptyComponent={
              <StateView
                mode="empty"
                title={locale === 'ar' ? 'ابدأ توجيه الطالب هنا' : 'Start guiding your student'}
              />
            }
            renderItem={({ item }) => {
              const isMe = item.isMe;
              const isPlaying = playingId === item._id;

              return (
                <Pressable
                  onLongPress={() => !item.isDeleted && setSelectedMsgMenu(item)}
                  style={[styles.bubbleRow, isMe ? styles.rowMe : styles.rowPeer]}
                >
                  <View style={[styles.bubble, isMe ? styles.bubbleMe : { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}>
                    {!isMe && item.senderName ? (
                      <Text style={[styles.senderName, { textAlign: align }]}>
                        {item.senderName} {item.recipientScope === 'teacher_only' ? '• 🛡️ خاص لك' : ''}
                      </Text>
                    ) : null}

                    {item.replyTo ? (
                      <View style={[styles.replyBox, isMe ? styles.replyBoxMe : styles.replyBoxPeer]}>
                        <Text style={styles.replySender} numberOfLines={1}>{item.replyTo.senderName}</Text>
                        <Text style={styles.replySnippet} numberOfLines={1}>{item.replyTo.textSnippet}</Text>
                      </View>
                    ) : null}

                    {item.isDeleted ? (
                      <Text style={styles.deletedText}>🚫 تم حذف الرسالة</Text>
                    ) : (
                      <>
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
                                style={styles.addPinBtn}
                              >
                                <Text style={styles.addPinBtnText}>
                                  + ملاحظة {fmtSec(isPlaying ? playPositionSec : 0)}
                                </Text>
                              </Pressable>
                            </View>

                            {(item.audio.timestampNotes || []).map((n) => (
                              <Pressable
                                key={n._id}
                                onPress={() => void playVoice(item, n.second)}
                                style={styles.timestampPin}
                              >
                                <Text style={styles.timestampPinText}>
                                  📌 [{fmtSec(n.second)}] {n.text}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        ) : null}

                        {['image', 'video', 'pdf'].includes(item.kind) && item.attachment ? (
                          <Pressable
                            onPress={async () => {
                              const r = await api.get<{ url?: string }>(`${item.attachment!.url}?mode=json`, { auth: true }).catch(() => null);
                              if (r?.url) await Linking.openURL(r.url);
                            }}
                            style={styles.attachCard}
                          >
                            <FileText size={16} color={colors.emeraldDark} />
                            <Text style={styles.attachName} numberOfLines={1}>{item.attachment.name}</Text>
                          </Pressable>
                        ) : null}

                        {item.text ? (
                          <Text style={[styles.msgText, isMe ? styles.msgTextMe : { color: palette.text }, { textAlign: align }]}>
                            {item.text}
                          </Text>
                        ) : null}
                      </>
                    )}

                    <View style={styles.metaFoot}>
                      {item.isStarred ? <Star size={11} color={colors.gold} fill={colors.gold} /> : null}
                      <Text style={[styles.timeText, isMe && { color: colors.mint }]}>
                        {new Date(item.createdAt).toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', {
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
                        <Text key={i} style={styles.reactionPill}>{r.emoji}</Text>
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
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickBar}>
            {QUICK_CHIPS_AR.map((chip) => (
              <Pressable key={chip} onPress={() => void sendText(chip)} style={styles.quickChip}>
                <Text style={styles.quickChipText}>{chip}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {replyTo ? (
          <View style={[styles.replyComposerBar, { flexDirection: rowDir }]}>
            <Reply size={15} color={colors.emerald} />
            <Text style={[styles.replyComposerText, { textAlign: align }]} numberOfLines={1}>
              {replyTo.senderName}: {replyTo.text || '🎤'}
            </Text>
            <Pressable onPress={() => setReplyTo(null)}>
              <X size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}

        <View style={[styles.composer, { flexDirection: rowDir, backgroundColor: palette.surface, borderTopColor: palette.border }]}>
          {recording ? (
            <>
              <Pressable onPress={() => void finishVoice(false)} style={styles.cancelRecBtn}>
                <Trash2 size={18} color={colors.danger} />
              </Pressable>
              <View style={styles.recPill}>
                <Text style={styles.recLabel}>🎙️ {fmtSec(recordSec)}</Text>
              </View>
              <Pressable onPress={() => void finishVoice(true)} style={styles.sendBtn}>
                <Send size={18} color={colors.white} />
              </Pressable>
            </>
          ) : (
            <>
              <Pressable onPress={pickAttachment} disabled={sending} style={styles.attachBtn}>
                <Paperclip size={18} color={colors.emeraldDark} />
              </Pressable>
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={locale === 'ar' ? 'اكتب توجيهك أو ملاحظتك للطالب...' : 'Message student...'}
                placeholderTextColor={palette.textTertiary}
                multiline
                style={[styles.input, { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text }]}
              />
              {text.trim() ? (
                <Pressable onPress={() => void sendText()} disabled={sending} style={styles.sendBtn}>
                  {sending ? <ActivityIndicator size="small" color={colors.white} /> : <Send size={18} color={colors.white} />}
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
      <Modal visible={Boolean(tajweedNoteTarget)} transparent animationType="slide" onRequestClose={() => setTajweedNoteTarget(null)}>
        <KeyboardAvoidingView style={styles.sheetBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.actionSheet}>
            <Text style={[styles.modalHeading, { textAlign: align }]}>
              📌 ملاحظة تجويد عند الثانية [{fmtSec(tajweedNoteTarget?.second || 0)}]
            </Text>
            <TextInput
              value={tajweedNoteText}
              onChangeText={setTajweedNoteText}
              placeholder="مثال: انتبه لزمن الإخفاء والغنة هنا..."
              placeholderTextColor={colors.textTertiary}
              style={[styles.noteModalInput, { textAlign: align }]}
            />
            <View style={{ flexDirection: rowDir, gap: 8 }}>
              <Pressable onPress={() => void submitTajweedTimestampNote()} style={[styles.modalSaveBtn, { flex: 1 }]}>
                <Text style={styles.modalSaveText}>حفظ الملاحظة للطالب</Text>
              </Pressable>
              <Pressable onPress={() => setTajweedNoteTarget(null)} style={styles.modalCancelBtn}>
                <Text style={styles.modalCancelText}>إلغاء</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Long-press Action Menu */}
      <Modal visible={Boolean(selectedMsgMenu)} transparent animationType="fade" onRequestClose={() => setSelectedMsgMenu(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setSelectedMsgMenu(null)}>
          <View style={styles.actionSheet}>
            <ScrollView horizontal contentContainerStyle={styles.emojiBar}>
              {REACTIONS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => selectedMsgMenu && void toggleReaction(selectedMsgMenu._id, emoji)}
                  style={styles.emojiBtn}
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
              style={styles.sheetItem}
            >
              <Text style={styles.sheetItemText}>↩️ الرد بالاقتباس</Text>
            </Pressable>

            <Pressable
              onPress={() => selectedMsgMenu && void togglePinMessage(selectedMsgMenu._id)}
              style={styles.sheetItem}
            >
              <Text style={styles.sheetItemText}>📌 تثبيت / إلغاء تثبيت أعلى المحادثة</Text>
            </Pressable>

            <Pressable
              onPress={() => selectedMsgMenu && void deleteMessage(selectedMsgMenu._id)}
              style={styles.sheetItem}
            >
              <Text style={[styles.sheetItemText, { color: colors.danger }]}>🗑️ حذف الرسالة للجميع</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  headerChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldDark,
  },
  headerChipText: { fontFamily: fonts.bold, fontSize: 11, color: colors.goldBright },
  pinBanner: {
    backgroundColor: colors.goldSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.gold,
  },
  pinText: { flex: 1, fontFamily: fonts.bold, fontSize: 12, color: colors.textPrimary },
  list: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.lg },
  bubbleRow: { width: '100%' },
  rowMe: { alignItems: 'flex-end' },
  rowPeer: { alignItems: 'flex-start' },
  bubble: {
    maxWidth: '84%',
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
  },
  bubbleMe: { backgroundColor: colors.emerald },
  senderName: { fontFamily: fonts.bold, fontSize: 11, color: colors.emeraldDark },
  replyBox: { borderRadius: radius.sm, padding: 6, borderLeftWidth: 3 },
  replyBoxMe: { backgroundColor: colors.emeraldDark, borderLeftColor: colors.gold },
  replyBoxPeer: { backgroundColor: colors.ivory, borderLeftColor: colors.emerald },
  replySender: { fontFamily: fonts.bold, fontSize: 11, color: colors.goldBright },
  replySnippet: { fontFamily: fonts.regular, fontSize: 11, color: colors.textSecondary },
  deletedText: { fontFamily: fonts.regular, fontSize: 12, fontStyle: 'italic', color: colors.textTertiary },
  msgText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 21 },
  msgTextMe: { color: colors.white },
  voiceWrap: { gap: 6, minWidth: 210 },
  voiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  voiceBtnMe: { backgroundColor: colors.emeraldDark },
  voiceBtnPeer: { backgroundColor: colors.emerald },
  voiceDuration: { fontFamily: fonts.bold, fontSize: 12, color: colors.white },
  addPinBtn: {
    backgroundColor: colors.goldSoft,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  addPinBtnText: { fontFamily: fonts.bold, fontSize: 10, color: colors.emeraldDark },
  timestampPin: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  timestampPinText: { fontFamily: fonts.bold, fontSize: 11, color: colors.textPrimary },
  attachCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    padding: 8,
  },
  attachName: { flex: 1, fontFamily: fonts.bold, fontSize: 12, color: colors.emeraldDark },
  metaFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  timeText: { fontFamily: fonts.regular, fontSize: 10, color: colors.textTertiary },
  reactionsRow: { flexDirection: 'row', gap: 4, marginTop: 2 },
  reactionPill: {
    backgroundColor: colors.white,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  quickBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    gap: 6,
    backgroundColor: colors.ivory,
  },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: colors.borderMint,
  },
  quickChipText: { fontFamily: fonts.bold, fontSize: 11, color: colors.emeraldDark },
  replyComposerBar: {
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 8,
  },
  replyComposerText: { flex: 1, fontFamily: fonts.medium, fontSize: 12, color: colors.emeraldDark },
  composer: {
    padding: spacing.sm,
    borderTopWidth: 1,
    alignItems: 'flex-end',
    gap: spacing.sm,
  },
  attachBtn: {
    width: TOUCH_MIN - 4,
    height: TOUCH_MIN - 4,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelRecBtn: {
    width: TOUCH_MIN - 4,
    height: TOUCH_MIN - 4,
    borderRadius: radius.pill,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recPill: {
    flex: 1,
    minHeight: TOUCH_MIN - 4,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recLabel: { fontFamily: fonts.bold, fontSize: 14, color: colors.danger },
  input: {
    flex: 1,
    minHeight: TOUCH_MIN - 4,
    maxHeight: 110,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    fontFamily: fonts.medium,
    fontSize: 14,
  },
  sendBtn: {
    width: TOUCH_MIN - 4,
    height: TOUCH_MIN - 4,
    borderRadius: radius.pill,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
    padding: spacing.md,
  },
  actionSheet: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    padding: spacing.md,
    gap: 8,
  },
  modalHeading: { fontFamily: fonts.bold, fontSize: 15, color: colors.emeraldDark },
  noteModalInput: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.textPrimary,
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
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    paddingHorizontal: 16,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: { fontFamily: fonts.bold, fontSize: 13, color: colors.textSecondary },
  emojiBar: { gap: 10, paddingVertical: 8 },
  emojiBtn: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    backgroundColor: colors.ivory,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetItem: {
    paddingVertical: 12,
    paddingHorizontal: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
  },
  sheetItemText: { fontFamily: fonts.bold, fontSize: 14, color: colors.textPrimary },
});
