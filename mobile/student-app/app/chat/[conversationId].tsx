import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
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
  Shield,
  Star,
  Trash2,
  X,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { API_BASE_URL, SITE_URL } from '../../src/lib/config';
import { uploadChatAudioDirect, uploadChatMediaDirect } from '../../src/lib/directUpload';
import { IslamicHero } from '../../src/components/IslamicHero';
import { StateView } from '../../src/components/StateView';
import { colors, fonts, radius, spacing, TOUCH_MIN } from '../../src/theme/tokens';

const SPEEDS = [1, 1.5, 2];
const REACTIONS = ['🌟', '✅', '🤲', '❤️', '👍'];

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
  replyTo?: {
    messageId: string;
    senderName: string;
    textSnippet: string;
  } | null;
  audio?: {
    url: string;
    durationSeconds: number;
    waveform?: number[];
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
  editedAt?: string | null;
  createdAt: string;
  _optimistic?: boolean;
}

function fmtSec(sec = 0): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function StudentChatThreadScreen() {
  const router = useRouter();
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const convId = String(conversationId || '');
  const userId = String(user?._id || user?.id || '');

  const [title, setTitle] = useState(locale === 'ar' ? 'المحادثة' : 'Conversation');
  const [myRole, setMyRole] = useState('student');
  const [canSend, setCanSend] = useState(true);
  const [teacherId, setTeacherId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [pinnedBanner, setPinnedBanner] = useState<string>('');

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMsg | null>(null);
  const [selectedMsgMenu, setSelectedMsgMenu] = useState<ChatMsg | null>(null);

  // Voice Recording & Playback
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [playingId, setPlayingId] = useState('');
  const [speedIdx, setSpeedIdx] = useState(0);
  const [lightboxUri, setLightboxUri] = useState<string | null>(null);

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

  const loadMetaAndMessages = useCallback(async (deltaOnly = false) => {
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
          setTitle((locale === 'ar' ? tObj?.ar : tObj?.en) || tObj?.ar || 'المحادثة');
          setMyRole(String(found.myRole || 'student'));
          setCanSend(Boolean(found.canSend ?? true));
          setTeacherId(String(found.teacherId || ''));
          setStudentId(String(found.studentId || ''));
        }
      }

      const q = deltaOnly && lastSeqRef.current > 0
        ? `?afterSeq=${lastSeqRef.current}&lang=${locale}`
        : `?lang=${locale}`;
      const res = await api.get<{
        messages?: ChatMsg[];
        lastSeq?: number;
        myRole?: string;
        canSend?: boolean;
        pinnedMessages?: Array<{ textSnippet?: string }>;
      }>(`/api/chat/conversations/${encodeURIComponent(convId)}/messages${q}`, { auth: true });

      if (res.myRole) setMyRole(res.myRole);
      if (typeof res.canSend === 'boolean') setCanSend(res.canSend);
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
          const maxSeq = sorted.reduce((acc, m) => Math.max(acc, m.seq || 0), 0);
          lastSeqRef.current = maxSeq;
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
    void loadMetaAndMessages(false);
    const poll = setInterval(() => void loadMetaAndMessages(true), 3500);
    return () => clearInterval(poll);
  }, [loadMetaAndMessages]);

  const sendText = async (overrideText?: string) => {
    const clean = (overrideText ?? text).trim();
    if (!clean || !convId || sending || !canSend) return;

    const clientId = `smob_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    const optimistic: ChatMsg = {
      _id: `opt_${clientId}`,
      seq: (lastSeqRef.current || 0) + 0.1,
      clientId,
      sender: userId,
      senderRole: 'student',
      senderName: user?.name || '',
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
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    }
  };

  const startVoice = async () => {
    if (!canSend || sending) return;
    try {
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t.brandShort, t.homework.micDenied);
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
      const clientId = `smob_voc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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
      await loadMetaAndMessages(true);
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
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
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      const token = await api.hydrateToken();
      const { sound } = await Audio.Sound.createAsync(
        {
          uri: `${API_BASE_URL}${msg.audio.url}`,
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Origin: SITE_URL },
        },
        { shouldPlay: true, rate: SPEEDS[speedIdx], shouldCorrectPitch: true, positionMillis: seekSec * 1000 },
        (status) => {
          if (status.isLoaded && status.didJustFinish) {
            setPlayingId('');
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

  const pickAttachment = () => {
    Alert.alert(
      locale === 'ar' ? 'إرفاق ملف في المحادثة' : 'Attach File',
      locale === 'ar' ? 'اختر نوع المرفق:' : 'Select attachment type:',
      [
        {
          text: locale === 'ar' ? 'صورة أو فيديو من المعرض' : 'Photo or Video',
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
          text: locale === 'ar' ? 'ملف PDF (مصحف / ملزمة)' : 'PDF Document',
          onPress: async () => {
            const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf' });
            if (!res.canceled && res.assets?.[0]) {
              const a = res.assets[0];
              await sendFileAsset(a.uri, a.name || 'document.pdf', 'application/pdf', a.size);
            }
          },
        },
        { text: t.common.cancel, style: 'cancel' },
      ]
    );
  };

  const sendFileAsset = async (uri: string, filename: string, mimeType: string, fileSize?: number | null) => {
    setSending(true);
    const clientId = `smob_att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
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
      await loadMetaAndMessages(true);
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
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

  const toggleStar = async (msgId: string) => {
    setSelectedMsgMenu(null);
    try {
      const res = await api.post<{ isStarred?: boolean }>(
        `/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msgId}/star`,
        {},
        { auth: true }
      );
      setMessages((prev) => prev.map((m) => (m._id === msgId ? { ...m, isStarred: res.isStarred } : m)));
    } catch { /* ignore */ }
  };

  const deleteOwnMessage = async (msgId: string) => {
    setSelectedMsgMenu(null);
    try {
      await api.delete(`/api/chat/conversations/${encodeURIComponent(convId)}/messages/${msgId}`, { auth: true });
      setMessages((prev) => prev.map((m) => (m._id === msgId ? { ...m, isDeleted: true, text: '' } : m)));
    } catch { /* ignore */ }
  };

  const openGuardianDirect = async () => {
    if (!teacherId || !studentId) return;
    try {
      const res = await api.post<{ conversationId?: string }>(
        '/api/chat/conversations/open',
        { type: 'guardian_teacher', teacherId, studentId },
        { auth: true }
      );
      if (res.conversationId) {
        router.replace(`/chat/${encodeURIComponent(res.conversationId)}` as never);
      }
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    }
  };

  const openMediaExternal = async (msg: ChatMsg) => {
    if (!msg.attachment?.url) return;
    try {
      const res = await api.get<{ url?: string }>(`${msg.attachment.url}?mode=json`, { auth: true });
      if (res?.url) {
        if (msg.kind === 'image') setLightboxUri(res.url);
        else await Linking.openURL(res.url);
      }
    } catch { /* ignore */ }
  };

  const isObserver = myRole === 'guardian_observer';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <IslamicHero
        title={title}
        subtitle={isObserver ? '🛡️ وضع متابعة ولي الأمر (قراءة فقط)' : undefined}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
        rightSlot={
          <Pressable onPress={() => void cycleSpeed()} style={styles.speedHeaderBtn}>
            <Text style={styles.speedHeaderText}>{SPEEDS[speedIdx]}x</Text>
          </Pressable>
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

      {isObserver ? (
        <View style={[styles.observerStrip, { flexDirection: rowDir }]}>
          <Shield size={15} color={colors.emeraldDark} />
          <Text style={[styles.observerText, { textAlign: align }]}>
            {locale === 'ar' ? 'تشاهد محادثة ابنك للاطمئنان' : 'Observer Mode'}
          </Text>
          <Pressable onPress={() => void openGuardianDirect()} style={styles.guardianDirectBtn}>
            <Text style={styles.guardianDirectText}>
              {locale === 'ar' ? 'مراسلة الشيخ مباشرة' : 'Message Tutor'}
            </Text>
          </Pressable>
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
                title={locale === 'ar' ? 'ابدأ المحادثة مع معلمك' : 'Start chatting with your tutor'}
                description={
                  locale === 'ar'
                    ? 'يمكنك إرسال الرسائل النصية، مقاطع التسميع الصوتية، الصور، وملفات PDF على مدار الساعة.'
                    : 'Send voice recitations, text questions, photos, or PDFs anytime.'
                }
              />
            }
            renderItem={({ item }) => {
              const isMe = item.isMe;
              const isPlaying = playingId === item._id;

              return (
                <Pressable
                  onLongPress={() => !item.isDeleted && !isObserver && setSelectedMsgMenu(item)}
                  style={[styles.bubbleRow, isMe ? styles.rowMe : styles.rowPeer]}
                >
                  <View style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubblePeer]}>
                    {!isMe && item.senderName ? (
                      <Text style={[styles.senderName, { textAlign: align }]}>{item.senderName}</Text>
                    ) : null}

                    {item.replyTo ? (
                      <View style={[styles.replyBox, isMe ? styles.replyBoxMe : styles.replyBoxPeer]}>
                        <Text style={styles.replySender} numberOfLines={1}>{item.replyTo.senderName}</Text>
                        <Text style={styles.replySnippet} numberOfLines={1}>{item.replyTo.textSnippet}</Text>
                      </View>
                    ) : null}

                    {item.isDeleted ? (
                      <Text style={styles.deletedText}>
                        {locale === 'ar' ? '🚫 تم حذف هذه الرسالة' : '🚫 Message deleted'}
                      </Text>
                    ) : (
                      <>
                        {item.kind === 'voice' && item.audio ? (
                          <View style={styles.voiceWrap}>
                            <Pressable
                              onPress={() => void playVoice(item, 0)}
                              style={[styles.voiceBtn, isMe ? styles.voiceBtnMe : styles.voiceBtnPeer]}
                            >
                              {isPlaying ? (
                                <Pause size={16} color={isMe ? colors.emeraldDark : colors.white} />
                              ) : (
                                <Play size={16} color={isMe ? colors.emeraldDark : colors.white} />
                              )}
                              <Text style={[styles.voiceDuration, isMe && { color: colors.white }]}>
                                🎤 {fmtSec(item.audio.durationSeconds)}
                              </Text>
                            </Pressable>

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
                          <Pressable onPress={() => void openMediaExternal(item)} style={styles.attachCard}>
                            <FileText size={16} color={colors.emeraldDark} />
                            <Text style={styles.attachName} numberOfLines={1}>
                              {item.attachment.name || 'مرفق'}
                            </Text>
                          </Pressable>
                        ) : null}

                        {item.kind === 'ayah_card' && item.ayahCard ? (
                          <View style={styles.ayahBox}>
                            <Text style={styles.ayahHeader}>
                              📖 {item.ayahCard.surahNameAr || `سورة ${item.ayahCard.surahNumber}`} ({item.ayahCard.fromAyah}-{item.ayahCard.toAyah})
                            </Text>
                            {item.ayahCard.uthmaniText ? (
                              <Text style={styles.ayahUthmani}>﴿ {item.ayahCard.uthmaniText} ﴾</Text>
                            ) : null}
                            {item.ayahCard.note ? <Text style={styles.ayahNote}>💡 {item.ayahCard.note}</Text> : null}
                          </View>
                        ) : null}

                        {item.text ? (
                          <Text style={[styles.msgText, isMe && styles.msgTextMe, { textAlign: align }]}>
                            {item.translation || item.text}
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

        {!isObserver && canSend ? (
          <View style={[styles.composer, { flexDirection: rowDir }]}>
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
                  placeholder={locale === 'ar' ? 'اكتب رسالتك هنا...' : 'Message...'}
                  placeholderTextColor={colors.textTertiary}
                  multiline
                  style={[styles.input, { textAlign: align }]}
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
        ) : null}
      </KeyboardAvoidingView>

      {/* Long-Press Message Action Sheet */}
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
              <Text style={styles.sheetItemText}>{locale === 'ar' ? '↩️ الرد على الرسالة' : '↩️ Reply'}</Text>
            </Pressable>

            <Pressable
              onPress={() => selectedMsgMenu && void toggleStar(selectedMsgMenu._id)}
              style={styles.sheetItem}
            >
              <Text style={styles.sheetItemText}>
                {selectedMsgMenu?.isStarred
                  ? (locale === 'ar' ? '⭐ إزالة من كشكول الفوائد' : '⭐ Unstar')
                  : (locale === 'ar' ? '⭐ حفظ في كشكول الفوائد' : '⭐ Star message')}
              </Text>
            </Pressable>

            {selectedMsgMenu?.isMe ? (
              <Pressable
                onPress={() => selectedMsgMenu && void deleteOwnMessage(selectedMsgMenu._id)}
                style={styles.sheetItem}
              >
                <Text style={[styles.sheetItemText, { color: colors.danger }]}>
                  {locale === 'ar' ? '🗑️ حذف الرسالة للجميع' : '🗑️ Delete for everyone'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Pressable>
      </Modal>

      {/* Image Lightbox */}
      <Modal visible={Boolean(lightboxUri)} transparent animationType="fade" onRequestClose={() => setLightboxUri(null)}>
        <Pressable style={styles.lightbox} onPress={() => setLightboxUri(null)}>
          {lightboxUri ? <Image source={{ uri: lightboxUri }} style={styles.lightboxImg} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.ivory },
  flex: { flex: 1 },
  speedHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldDark,
  },
  speedHeaderText: { fontFamily: fonts.bold, fontSize: 12, color: colors.goldBright },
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
  observerStrip: {
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 8,
  },
  observerText: { flex: 1, fontFamily: fonts.bold, fontSize: 12, color: colors.emeraldDark },
  guardianDirectBtn: {
    backgroundColor: colors.emerald,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  guardianDirectText: { fontFamily: fonts.bold, fontSize: 11, color: colors.white },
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
  bubblePeer: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  senderName: { fontFamily: fonts.bold, fontSize: 11, color: colors.emeraldDark },
  replyBox: { borderRadius: radius.sm, padding: 6, borderLeftWidth: 3 },
  replyBoxMe: { backgroundColor: colors.emeraldDark, borderLeftColor: colors.gold },
  replyBoxPeer: { backgroundColor: colors.ivory, borderLeftColor: colors.emerald },
  replySender: { fontFamily: fonts.bold, fontSize: 11, color: colors.goldBright },
  replySnippet: { fontFamily: fonts.regular, fontSize: 11, color: colors.textSecondary },
  deletedText: { fontFamily: fonts.regular, fontSize: 12, fontStyle: 'italic', color: colors.textTertiary },
  msgText: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 21, color: colors.textPrimary },
  msgTextMe: { color: colors.white },
  voiceWrap: { gap: 6, minWidth: 190 },
  voiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  voiceBtnMe: { backgroundColor: colors.emeraldDark },
  voiceBtnPeer: { backgroundColor: colors.emerald },
  voiceDuration: { fontFamily: fonts.bold, fontSize: 13, color: colors.white },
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
  ayahBox: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.md,
    padding: 10,
    gap: 4,
  },
  ayahHeader: { fontFamily: fonts.bold, fontSize: 12, color: colors.emeraldDark },
  ayahUthmani: { fontFamily: fonts.quran, fontSize: 18, lineHeight: 30, color: colors.textPrimary, textAlign: 'center' },
  ayahNote: { fontFamily: fonts.medium, fontSize: 11, color: colors.textSecondary },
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
  replyComposerBar: {
    backgroundColor: colors.emeraldSoft,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 8,
  },
  replyComposerText: { flex: 1, fontFamily: fonts.medium, fontSize: 12, color: colors.emeraldDark },
  composer: {
    backgroundColor: colors.white,
    padding: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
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
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    fontFamily: fonts.medium,
    fontSize: 14,
    color: colors.textPrimary,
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
    gap: 6,
  },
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
  lightbox: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: { width: '94%', height: '82%' },
});
