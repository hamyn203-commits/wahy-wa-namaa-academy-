import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Award,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Hash,
  Link2,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Target,
  UserPlus,
} from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { api } from '../src/lib/api';
import {
  extractTrackingParamsFromUrl,
  saveGuestTrial,
} from '../src/lib/guestTrials';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { TeacherAvatar } from '../src/components/TeacherAvatar';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../src/theme/tokens';

interface NegotiationMsg {
  _id?: string;
  sender: 'visitor' | 'teacher' | 'admin';
  senderName?: string;
  text: string;
  proposedDay?: string;
  proposedTime?: string;
  proposedSlotIso?: string;
  actionKind?: 'message' | 'slot_proposal' | 'slot_accepted' | 'escalated_alternate_teacher';
  proposalStatus?: '' | 'pending' | 'accepted' | 'declined' | 'superseded';
  createdAt?: string;
}

interface ClosingPlanOption {
  planKey: string;
  name?: { ar?: string; en?: string };
  durationLabel?: { ar?: string; en?: string };
  sessionCount: number;
  currency: string;
  pricePerSessionMinor: number;
  totalAmountMinor: number;
}

interface TrialClosingOffer {
  currency: string;
  region?: string;
  section?: 'men_children' | 'ladies';
  programParam?: string;
  recommendedPlan?: ClosingPlanOption;
  alternativePlan?: ClosingPlanOption;
}

interface TrackedTrial {
  _id: string;
  referenceNumber?: string;
  studentName?: string;
  status?: string;
  scheduleMode?: string;
  preferredDay?: string;
  preferredTimeExact?: string;
  preferredTimeSlot?: string;
  preferredTimezone?: string;
  requestedSlotIso?: string;
  scheduledSession?: {
    scheduledAt?: string;
    duration?: number;
    status?: string;
  } | null;
  assignedTeacher?: {
    _id?: string;
    name?: string;
    fullName?: string;
    gender?: 'male' | 'female';
    country?: string;
    avatar?: string;
    profilePhoto?: string;
    ijazaType?: string;
  } | null;
  assessment?: {
    level?: string;
    recommendedTrack?: string;
    recommendedPlanKey?: string;
    recommendedSessionsPerMonth?: number;
    strengths?: string;
    nextMilestone?: string;
    notes?: string;
    evaluatedAt?: string | null;
  } | null;
  negotiationMessages?: NegotiationMsg[];
}

function formatMinorMoney(minor: number, currency: string, locale: 'ar' | 'en'): string {
  const major = Math.round((Number(minor || 0) / 100) * 100) / 100;
  const cur = String(currency || 'EGP').toUpperCase();
  if (cur === 'EGP') return locale === 'ar' ? `${major} ج.م` : `${major} EGP`;
  if (cur === 'USD') return `$${major}`;
  return `${major} ${cur}`;
}

const LEVEL_AR: Record<string, string> = {
  beginner: 'مبتدئ — تأسيس وتدرّج',
  intermediate: 'متوسط — إتقان وتثبيت',
  advanced: 'متقدم — ضبط وتمكين',
  ijazah: 'مؤهّل لمسار الإجازة بالسند',
};

const TRACK_AR: Record<string, string> = {
  memorization: 'تحفيظ القرآن والمراجعة المتقنة',
  tajweed_ijazah: 'التجويد وتصحيح التلاوة والإجازة',
  kids_foundation: 'تأسيس القراءة والقرآن للأطفال',
};

function formatSlotLabel(
  iso: string | undefined,
  fallbackDay: string | undefined,
  fallbackTime: string | undefined,
  locale: 'ar' | 'en'
): string {
  if (iso) {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) {
      try {
        return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }).format(d);
      } catch {
        return d.toLocaleString();
      }
    }
  }
  if (fallbackDay) {
    return fallbackTime ? `${fallbackDay} · ${fallbackTime}` : fallbackDay;
  }
  return '';
}

export default function TrialTrackScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ trialId?: string; t?: string; phone?: string }>();
  const { locale, isRTL, t } = useI18n();

  const initialTrialId = String(Array.isArray(params.trialId) ? params.trialId[0] || '' : params.trialId || '').trim();
  const initialToken = String(Array.isArray(params.t) ? params.t[0] || '' : params.t || '').trim();
  const initialPhone = String(Array.isArray(params.phone) ? params.phone[0] || '' : params.phone || '').trim();

  const [trialId, setTrialId] = useState(initialTrialId);
  const [token, setToken] = useState(initialToken);
  const [trial, setTrial] = useState<TrackedTrial | null>(null);
  const [closingOffer, setClosingOffer] = useState<TrialClosingOffer | null>(null);
  const [offerMode, setOfferMode] = useState<'recommended' | 'alternative'>('recommended');
  const [loading, setLoading] = useState(Boolean(initialTrialId && initialToken));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  // Lookup form (for website bookings)
  const [lookupMode, setLookupMode] = useState<'ref' | 'link'>('ref');
  const [refInput, setRefInput] = useState('');
  const [phoneInput, setPhoneInput] = useState(initialPhone);
  const [linkInput, setLinkInput] = useState('');
  const [lookingUp, setLookingUp] = useState(false);

  // Negotiation actions
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [acceptingId, setAcceptingId] = useState('');
  const [escalating, setEscalating] = useState(false);

  const loadTrackedTrial = useCallback(
    async (targetId: string, targetToken: string, isPull = false) => {
      if (!targetId || !targetToken) return;
      if (isPull) setRefreshing(true);
      else setLoading(true);
      setError('');
      try {
        const res = await api.get<{
          success?: boolean;
          trial?: TrackedTrial;
          trackingUrl?: string;
          closingOffer?: TrialClosingOffer | null;
        }>(
          `/api/trials/${encodeURIComponent(targetId)}/track?t=${encodeURIComponent(targetToken)}`
        );
        if (res?.trial) {
          setTrial(res.trial);
          setClosingOffer(res.closingOffer || null);
          void saveGuestTrial({
            trialId: targetId,
            referenceNumber: res.trial.referenceNumber || '',
            completionToken: targetToken,
            trackingUrl: res.trackingUrl || '',
            studentName: res.trial.studentName || '',
            whatsappPhone: phoneInput.trim() || initialPhone,
            teacherName: res.trial.assignedTeacher?.name || res.trial.assignedTeacher?.fullName || '',
            scheduledAt: res.trial.scheduledSession?.scheduledAt || res.trial.requestedSlotIso || '',
          });
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : locale === 'ar'
              ? 'تعذّر تحميل بيانات الحجز الآن.'
              : 'Could not load trial tracking details.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [initialPhone, locale, phoneInput]
  );

  useEffect(() => {
    if (trialId && token) {
      void loadTrackedTrial(trialId, token, false);
    }
  }, [trialId, token, loadTrackedTrial]);

  // Periodic live refresh while trial is still pending negotiation
  useEffect(() => {
    if (!trialId || !token || !trial) return undefined;
    if (trial.status === 'scheduled' || trial.status === 'completed' || trial.status === 'cancelled') {
      return undefined;
    }
    const timer = setInterval(() => {
      void loadTrackedTrial(trialId, token, true);
    }, 15000);
    return () => clearInterval(timer);
  }, [trialId, token, trial, loadTrackedTrial]);

  const handleLookupByRef = async () => {
    setError('');
    const cleanRef = refInput.trim().toUpperCase();
    const cleanPhone = phoneInput.trim();
    if (cleanRef.length < 4 || cleanPhone.replace(/\D/g, '').length < 8) {
      setError(
        locale === 'ar'
          ? 'أدخل رقم الطلب (مثل WN-123456) ورقم الواتساب الذي حجزت به.'
          : 'Enter your booking reference number and WhatsApp phone number.'
      );
      return;
    }
    setLookingUp(true);
    try {
      const res = await api.post<{
        trialId?: string;
        referenceNumber?: string;
        completionToken?: string;
        trackingUrl?: string;
        trial?: TrackedTrial;
      }>('/api/trials/lookup', {
        referenceNumber: cleanRef,
        whatsappPhone: cleanPhone,
        locale,
      });
      if (res?.trialId && res?.completionToken) {
        setTrialId(res.trialId);
        setToken(res.completionToken);
        if (res.trial) setTrial(res.trial);
        await saveGuestTrial({
          trialId: res.trialId,
          referenceNumber: res.referenceNumber || cleanRef,
          completionToken: res.completionToken,
          trackingUrl: res.trackingUrl || '',
          studentName: res.trial?.studentName || '',
          whatsappPhone: cleanPhone,
          teacherName: res.trial?.assignedTeacher?.fullName || '',
          scheduledAt: res.trial?.scheduledSession?.scheduledAt || res.trial?.requestedSlotIso || '',
        });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : locale === 'ar'
            ? 'لم نجد طلبًا مطابقًا لرقم الطلب ورقم الواتساب.'
            : 'No matching trial found for that reference and WhatsApp number.'
      );
    } finally {
      setLookingUp(false);
    }
  };

  const handleLookupByLink = () => {
    setError('');
    const parsed = extractTrackingParamsFromUrl(linkInput);
    if (!parsed.trialId || !parsed.token) {
      setError(
        locale === 'ar'
          ? 'الرابط غير مكتمل — الصق رابط متابعة الحصة الكامل المرسل لك.'
          : 'Incomplete link — paste the full trial tracking URL sent to you.'
      );
      return;
    }
    setTrialId(parsed.trialId);
    setToken(parsed.token);
  };

  const messages = useMemo(
    () => (Array.isArray(trial?.negotiationMessages) ? trial.negotiationMessages : []),
    [trial?.negotiationMessages]
  );

  const pendingProposal = useMemo(
    () =>
      [...messages]
        .reverse()
        .find(
          (m) =>
            m.actionKind === 'slot_proposal'
            && m.proposalStatus === 'pending'
            && (m.sender === 'teacher' || m.sender === 'admin')
        ) || null,
    [messages]
  );

  const handleAcceptProposal = async (proposal: NegotiationMsg) => {
    if (!trialId || !token || acceptingId) return;
    setAcceptingId(String(proposal._id || 'latest'));
    try {
      const res = await api.post<{ trial?: TrackedTrial }>(
        `/api/trials/${encodeURIComponent(trialId)}/negotiate/confirm-slot`,
        { completionToken: token, messageId: proposal._id }
      );
      if (res?.trial) setTrial(res.trial);
      Alert.alert(
        t.common.success,
        locale === 'ar'
          ? 'تم قبول الموعد وتثبيت حصتك التجريبية بنجاح! سيصلك التذكير قبل الموعد.'
          : 'Time slot accepted! Your free trial session is now confirmed.'
      );
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setAcceptingId('');
    }
  };

  const handleSendReply = async () => {
    const clean = replyText.trim();
    if (!clean || !trialId || !token || sendingReply) return;
    setSendingReply(true);
    try {
      const res = await api.post<{ trial?: TrackedTrial }>(
        `/api/trials/${encodeURIComponent(trialId)}/negotiate`,
        { completionToken: token, text: clean }
      );
      if (res?.trial) setTrial(res.trial);
      setReplyText('');
    } catch (err) {
      Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
    } finally {
      setSendingReply(false);
    }
  };

  const handleRequestAlternateTutor = () => {
    if (!trialId || !token || escalating) return;
    Alert.alert(
      locale === 'ar' ? 'طلب ترشيح معلّم آخر؟' : 'Request another tutor?',
      locale === 'ar'
        ? 'سيقوم فريق التنسيق بترشيح معلّم متقن آخر متاح في الموعد المناسب لك.'
        : 'Our academy coordinator will match you with another certified tutor available at your preferred time.',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: locale === 'ar' ? 'نعم، رشّح لي معلّمًا آخر' : 'Yes, match another tutor',
          onPress: () => {
            void (async () => {
              setEscalating(true);
              try {
                const res = await api.post<{ trial?: TrackedTrial }>(
                  `/api/trials/${encodeURIComponent(trialId)}/negotiate/escalate`,
                  {
                    completionToken: token,
                    reason:
                      locale === 'ar'
                        ? 'طلب ولي الأمر ترشيح معلّم آخر متاح في نفس الموعد المقترح.'
                        : 'Visitor requested an alternate tutor available at their preferred time.',
                  }
                );
                if (res?.trial) setTrial(res.trial);
                Alert.alert(
                  t.common.success,
                  locale === 'ar'
                    ? 'تم تحويل طلبك عاجلًا لفريق التنسيق وسنتواصل معك فورًا.'
                    : 'Your request was escalated to our coordinator.'
                );
              } catch (err) {
                Alert.alert(t.brandShort, err instanceof Error ? err.message : t.home.loadError);
              } finally {
                setEscalating(false);
              }
            })();
          },
        },
      ]
    );
  };

  const statusMeta = useMemo(() => {
    const s = trial?.status || 'pending';
    if (s === 'scheduled') {
      return {
        label: locale === 'ar' ? 'حصتك مؤكدة ومجدولة' : 'Confirmed & Scheduled',
        bg: colors.emeraldSoft,
        fg: colors.emeraldDark,
      };
    }
    if (s === 'completed') {
      return {
        label: locale === 'ar' ? 'مكتملة' : 'Completed',
        bg: colors.emeraldSoft,
        fg: colors.emeraldDark,
      };
    }
    if (s === 'cancelled') {
      return {
        label: locale === 'ar' ? 'ملغاة' : 'Cancelled',
        bg: colors.dangerSoft,
        fg: colors.danger,
      };
    }
    if (pendingProposal) {
      return {
        label: locale === 'ar' ? 'المعلّم اقترح موعدًا جديدًا!' : 'Tutor Proposed a Time!',
        bg: colors.goldSoft,
        fg: colors.goldDark,
      };
    }
    return {
      label: locale === 'ar' ? 'بانتظار تأكيد الموعد' : 'Awaiting Confirmation',
      bg: colors.goldSoft,
      fg: colors.goldDark,
    };
  }, [locale, pendingProposal, trial?.status]);

  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const confirmedSlotDisplay = formatSlotLabel(
    trial?.scheduledSession?.scheduledAt || trial?.requestedSlotIso,
    trial?.preferredDay,
    trial?.preferredTimeExact || trial?.preferredTimeSlot,
    locale
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <IslamicHero
          title={locale === 'ar' ? 'متابعة الحصة التجريبية' : 'Track Your Free Trial'}
          subtitle={
            locale === 'ar'
              ? 'تابع حالة حجزك، ردّ المعلّم، وقبول الموعد البديل مباشرة من التطبيق.'
              : 'Track your booking status, teacher replies, and confirm proposed times in-app.'
          }
          isRTL={isRTL}
          onBack={() => router.back()}
          compact
        />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            trialId && token ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void loadTrackedTrial(trialId, token, true)}
                tintColor={colors.emerald}
              />
            ) : undefined
          }
        >
          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.emerald} />
              <Text style={styles.loadingText}>{t.common.loading}</Text>
            </View>
          ) : !trial ? (
            /* 2-Factor Website / Guest Trial Lookup Card */
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={[styles.heading, { textAlign: align }]}>
                  {locale === 'ar' ? 'حجزت من الموقع؟ ابحث عن حصتك' : 'Booked on the website? Find your trial'}
                </Text>
                <Text style={[styles.desc, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'أدخل رقم الطلب ورقم الواتساب الذي سجّلت به، أو الصق رابط المتابعة المرسل لك.'
                    : 'Enter your booking reference and WhatsApp phone, or paste your tracking link.'}
                </Text>
              </View>

              <View style={[styles.modeBar, { flexDirection: rowDir }]}>
                <Pressable
                  onPress={() => { setLookupMode('ref'); setError(''); }}
                  style={[styles.modeBtn, lookupMode === 'ref' && styles.modeBtnActive]}
                >
                  <Hash size={15} color={lookupMode === 'ref' ? colors.emeraldDark : colors.textSecondary} />
                  <Text style={[styles.modeText, lookupMode === 'ref' && styles.modeTextActive]}>
                    {locale === 'ar' ? 'برقم الطلب والواتساب' : 'Ref + WhatsApp'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => { setLookupMode('link'); setError(''); }}
                  style={[styles.modeBtn, lookupMode === 'link' && styles.modeBtnActive]}
                >
                  <Link2 size={15} color={lookupMode === 'link' ? colors.emeraldDark : colors.textSecondary} />
                  <Text style={[styles.modeText, lookupMode === 'link' && styles.modeTextActive]}>
                    {locale === 'ar' ? 'بلصق الرابط' : 'Paste Link'}
                  </Text>
                </Pressable>
              </View>

              {error ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}

              {lookupMode === 'ref' ? (
                <>
                  <View style={styles.field}>
                    <Text style={[styles.label, { textAlign: align }]}>
                      {locale === 'ar' ? 'رقم الطلب المرجعي' : 'Reference Number'}
                    </Text>
                    <View style={[styles.inputWrap, { flexDirection: rowDir }]}>
                      <Hash size={17} color={colors.emerald} />
                      <TextInput
                        value={refInput}
                        onChangeText={(txt) => setRefInput(txt.toUpperCase())}
                        placeholder="WN-123456"
                        placeholderTextColor={colors.textTertiary}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        style={[styles.input, { textAlign: 'left' }]}
                      />
                    </View>
                  </View>

                  <View style={styles.field}>
                    <Text style={[styles.label, { textAlign: align }]}>
                      {locale === 'ar' ? 'رقم الواتساب المسجّل في الحجز' : 'WhatsApp Number Used in Booking'}
                    </Text>
                    <View style={[styles.inputWrap, { flexDirection: rowDir }]}>
                      <Phone size={17} color={colors.emerald} />
                      <TextInput
                        value={phoneInput}
                        onChangeText={setPhoneInput}
                        placeholder="+2010xxxxxxxx"
                        placeholderTextColor={colors.textTertiary}
                        keyboardType="phone-pad"
                        style={[styles.input, { textAlign: 'left' }]}
                      />
                    </View>
                  </View>

                  <PrimaryButton
                    label={
                      lookingUp
                        ? (locale === 'ar' ? 'جاري البحث...' : 'Searching...')
                        : (locale === 'ar' ? 'عرض حالة الحصة التجريبية' : 'Open My Trial Status')
                    }
                    onPress={() => void handleLookupByRef()}
                    loading={lookingUp}
                  />
                </>
              ) : (
                <>
                  <View style={styles.field}>
                    <Text style={[styles.label, { textAlign: align }]}>
                      {locale === 'ar' ? 'رابط المتابعة السحري' : 'Magic Tracking URL'}
                    </Text>
                    <View style={[styles.inputWrap, { flexDirection: rowDir }]}>
                      <Link2 size={17} color={colors.emerald} />
                      <TextInput
                        value={linkInput}
                        onChangeText={setLinkInput}
                        placeholder="https://wahywanamaa.com/ar/trial-track/..."
                        placeholderTextColor={colors.textTertiary}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[styles.input, { textAlign: 'left' }]}
                      />
                    </View>
                  </View>

                  <PrimaryButton
                    label={locale === 'ar' ? 'فتح المتابعة داخل التطبيق' : 'Open In-App Tracker'}
                    onPress={handleLookupByLink}
                  />
                </>
              )}
            </View>
          ) : (
            /* Live Trial Details & Negotiation Thread */
            <View style={styles.stack}>
              {/* Header Status Card */}
              <View style={styles.card}>
                <View style={[styles.topStatusRow, { flexDirection: rowDir }]}>
                  <View style={[styles.statusBadge, { backgroundColor: statusMeta.bg }]}>
                    <Text style={[styles.statusBadgeText, { color: statusMeta.fg }]}>{statusMeta.label}</Text>
                  </View>
                  <Pressable
                    onPress={() => void loadTrackedTrial(trialId, token, true)}
                    style={styles.refreshPill}
                    accessibilityRole="button"
                  >
                    <RefreshCw size={14} color={colors.emeraldDark} />
                    <Text style={styles.refreshText}>{t.common.refresh}</Text>
                  </Pressable>
                </View>

                <Text style={[styles.trialHeading, { textAlign: align }]}>
                  {trial.studentName || (locale === 'ar' ? 'طلب حصة تجريبية' : 'Free Trial Request')}
                </Text>
                {trial.referenceNumber ? (
                  <Text style={[styles.refSub, { textAlign: align }]}>
                    {locale === 'ar' ? `رقم الطلب: ${trial.referenceNumber}` : `Reference: ${trial.referenceNumber}`}
                  </Text>
                ) : null}

                {confirmedSlotDisplay ? (
                  <View style={[styles.slotRow, { flexDirection: rowDir }]}>
                    <CalendarClock size={16} color={colors.emerald} />
                    <Text style={[styles.slotText, { textAlign: align }]}>{confirmedSlotDisplay}</Text>
                  </View>
                ) : null}

                {(trial.assignedTeacher?.name || trial.assignedTeacher?.fullName) ? (
                  <View style={[styles.teacherRow, { flexDirection: rowDir }]}>
                    <TeacherAvatar
                      name={trial.assignedTeacher.name || trial.assignedTeacher.fullName || ''}
                      uri={
                        trial.assignedTeacher.gender === 'female'
                          ? ''
                          : (trial.assignedTeacher.avatar || trial.assignedTeacher.profilePhoto || '')
                      }
                      size={44}
                    />
                    <View style={styles.flex}>
                      <Text style={[styles.teacherLabel, { textAlign: align }]}>
                        {locale === 'ar' ? 'المعلّم المرشّح لك' : 'Assigned Tutor'}
                      </Text>
                      <Text style={[styles.teacherName, { textAlign: align }]}>
                        {trial.assignedTeacher.name || trial.assignedTeacher.fullName}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </View>

              {/* Post-Trial Assessment Report & 1-Tap Subscribe Closing Card */}
              {(trial.status === 'completed' || Boolean(trial.assessment?.evaluatedAt)) ? (() => {
                const ar = locale === 'ar';
                const activeOpt = offerMode === 'alternative' && closingOffer?.alternativePlan
                  ? closingOffer.alternativePlan
                  : closingOffer?.recommendedPlan;
                return (
                  <View style={styles.reportCard}>
                    <View style={[styles.proposalHead, { flexDirection: rowDir }]}>
                      <CheckCircle2 size={18} color={colors.emerald} />
                      <Text style={[styles.reportHeading, { textAlign: align }]}>
                        {ar ? 'تقرير التقييم وخطة الانطلاق المقترحة' : 'Post-Trial Assessment & Plan'}
                      </Text>
                    </View>

                    <View style={styles.reportBadgesRow}>
                      <View style={styles.reportMetricBox}>
                        <View style={[styles.proposalHead, { flexDirection: rowDir }]}>
                          <Award size={14} color={colors.goldDark} />
                          <Text style={styles.reportMetricLabel}>{ar ? 'المستوى' : 'Level'}</Text>
                        </View>
                        <Text style={[styles.reportMetricVal, { textAlign: align }]}>
                          {ar
                            ? (LEVEL_AR[trial.assessment?.level || 'beginner'] || trial.assessment?.level || 'مبتدئ')
                            : (trial.assessment?.level || 'beginner')}
                        </Text>
                      </View>
                      <View style={styles.reportMetricBox}>
                        <View style={[styles.proposalHead, { flexDirection: rowDir }]}>
                          <BookOpenCheck size={14} color={colors.emerald} />
                          <Text style={styles.reportMetricLabel}>{ar ? 'المسار' : 'Track'}</Text>
                        </View>
                        <Text style={[styles.reportMetricVal, { textAlign: align }]}>
                          {ar
                            ? (TRACK_AR[trial.assessment?.recommendedTrack || 'memorization'] || 'تحفيظ القرآن')
                            : (trial.assessment?.recommendedTrack || 'memorization')}
                        </Text>
                      </View>
                    </View>

                    {trial.assessment?.nextMilestone ? (
                      <View style={styles.milestoneBox}>
                        <View style={[styles.proposalHead, { flexDirection: rowDir }]}>
                          <Target size={14} color={colors.emeraldDark} />
                          <Text style={styles.reportMetricLabel}>
                            {ar ? 'هدف الشهر الأول' : 'First 30-Day Goal'}
                          </Text>
                        </View>
                        <Text style={[styles.reportBodyText, { textAlign: align }]}>
                          {trial.assessment.nextMilestone}
                        </Text>
                      </View>
                    ) : null}

                    {trial.assessment?.notes ? (
                      <View style={styles.milestoneBox}>
                        <Text style={[styles.reportMetricLabel, { textAlign: align }]}>
                          {ar ? 'ملاحظة المعلّم' : 'Tutor Notes'}
                        </Text>
                        <Text style={[styles.reportBodyText, { textAlign: align }]}>
                          {trial.assessment.notes}
                        </Text>
                      </View>
                    ) : null}

                    {closingOffer && activeOpt ? (
                      <View style={styles.offerDarkBox}>
                        <View style={[styles.offerTopRow, { flexDirection: rowDir }]}>
                          <Text style={[styles.offerTitle, { textAlign: align }]}>
                            {activeOpt.name?.[ar ? 'ar' : 'en'] || activeOpt.planKey}
                          </Text>
                          {closingOffer.alternativePlan ? (
                            <Pressable
                              onPress={() => setOfferMode((m) => (m === 'recommended' ? 'alternative' : 'recommended'))}
                              style={styles.offerSwitchPill}
                            >
                              <Text style={styles.offerSwitchText}>
                                {offerMode === 'recommended'
                                  ? (ar ? 'خيار اقتصادي' : 'Value Option')
                                  : (ar ? 'الترشيح الأساسي' : 'Recommended')}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>

                        <Text style={[styles.offerPrice, { textAlign: align }]}>
                          {formatMinorMoney(activeOpt.totalAmountMinor, activeOpt.currency, locale)}
                          {'  '}
                          <Text style={styles.offerSessions}>
                            / {activeOpt.sessionCount} {ar ? 'حصص شهرياً' : 'sessions/mo'}
                          </Text>
                        </Text>
                        <Text style={[styles.offerSub, { textAlign: align }]}>
                          {formatMinorMoney(activeOpt.pricePerSessionMinor, activeOpt.currency, locale)}{' '}
                          {ar ? 'للحصة الواحدة' : 'per session'}
                          {activeOpt.durationLabel?.[ar ? 'ar' : 'en'] ? ` · ${activeOpt.durationLabel[ar ? 'ar' : 'en']}` : ''}
                        </Text>

                        <PrimaryButton
                          label={ar ? 'أكمل الاشتراك الآن مع نفس المعلّم' : 'Subscribe Now & Continue'}
                          onPress={() =>
                            router.push({
                              pathname: '/plans',
                              params: {
                                section: closingOffer.section === 'ladies' ? 'ladies' : 'men_children',
                                plan: activeOpt.planKey,
                                sessions: String(activeOpt.sessionCount || 8),
                                fromTrial: '1',
                              },
                            })
                          }
                          variant="gold"
                          icon={<CreditCard size={16} color={colors.emeraldNight} />}
                        />
                      </View>
                    ) : null}
                  </View>
                );
              })() : null}

              {/* Highlighted Teacher Proposed Slot Banner (1-Tap Accept!) */}
              {pendingProposal && trial.status === 'pending' ? (
                <View style={styles.proposalCard}>
                  <View style={[styles.proposalHead, { flexDirection: rowDir }]}>
                    <Sparkles size={16} color={colors.goldDark} />
                    <Text style={[styles.proposalTitle, { textAlign: align }]}>
                      {locale === 'ar' ? 'موعد مقترح من المعلّم' : 'Proposed Time from Tutor'}
                    </Text>
                  </View>
                  <Text style={[styles.proposalSlot, { textAlign: align }]}>
                    {formatSlotLabel(
                      pendingProposal.proposedSlotIso,
                      pendingProposal.proposedDay,
                      pendingProposal.proposedTime,
                      locale
                    ) || pendingProposal.text}
                  </Text>
                  {pendingProposal.text ? (
                    <Text style={[styles.proposalMsg, { textAlign: align }]}>{pendingProposal.text}</Text>
                  ) : null}
                  <PrimaryButton
                    label={
                      acceptingId
                        ? (locale === 'ar' ? 'جاري تثبيت الموعد...' : 'Confirming...')
                        : (locale === 'ar' ? 'قبول هذا الموعد وتثبيت الحصة' : 'Accept This Time & Confirm')
                    }
                    onPress={() => void handleAcceptProposal(pendingProposal)}
                    loading={Boolean(acceptingId)}
                    variant="gold"
                  />
                </View>
              ) : null}

              {/* Safe Schedule Negotiation Thread */}
              <View style={styles.card}>
                <View style={[styles.threadHead, { flexDirection: rowDir }]}>
                  <MessageSquare size={17} color={colors.emerald} />
                  <Text style={[styles.sectionTitle, { textAlign: align }]}>
                    {locale === 'ar' ? 'رسائل تنسيق الموعد مع المعلّم' : 'Schedule Coordination Messages'}
                  </Text>
                </View>

                {messages.length === 0 ? (
                  <Text style={[styles.emptyMsg, { textAlign: align }]}>
                    {locale === 'ar'
                      ? 'لا توجد رسائل بعد. يمكنك كتابة الموعد المناسب لك أدناه ليصل فورًا إلى المعلّم ومنسق الأكاديمية.'
                      : 'No messages yet. Write your preferred time below to notify your tutor and coordinator.'}
                  </Text>
                ) : (
                  <View style={styles.msgList}>
                    {messages.map((m, idx) => {
                      const isVisitor = m.sender === 'visitor';
                      const senderTitle = isVisitor
                        ? (locale === 'ar' ? 'أنت' : 'You')
                        : m.sender === 'teacher'
                          ? (m.senderName || (locale === 'ar' ? 'المعلّم' : 'Tutor'))
                          : (locale === 'ar' ? 'منسق الأكاديمية' : 'Academy Coordinator');
                      return (
                        <View
                          key={m._id || String(idx)}
                          style={[styles.msgBubble, isVisitor ? styles.msgVisitor : styles.msgOther]}
                        >
                          <Text style={[styles.msgSender, { textAlign: align }]}>{senderTitle}</Text>
                          <Text style={[styles.msgText, { textAlign: align }]}>{m.text}</Text>
                          {m.actionKind === 'slot_accepted' ? (
                            <View style={[styles.acceptedChip, { flexDirection: rowDir }]}>
                              <CheckCircle2 size={13} color={colors.emeraldDark} />
                              <Text style={styles.acceptedChipText}>
                                {locale === 'ar' ? 'تم تثبيت الموعد' : 'Slot confirmed'}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                )}

                {trial.status === 'pending' ? (
                  <View style={styles.composerWrap}>
                    <View style={[styles.composerRow, { flexDirection: rowDir }]}>
                      <TextInput
                        value={replyText}
                        onChangeText={setReplyText}
                        placeholder={
                          locale === 'ar'
                            ? 'اكتب موعدًا مناسبًا لك أو ردًا للمعلّم...'
                            : 'Suggest another time or reply to the tutor...'
                        }
                        placeholderTextColor={colors.textTertiary}
                        multiline
                        style={[styles.composerInput, { textAlign: align }]}
                      />
                      <Pressable
                        onPress={() => void handleSendReply()}
                        disabled={sendingReply || !replyText.trim()}
                        style={[
                          styles.sendBtn,
                          (!replyText.trim() || sendingReply) && styles.sendBtnDisabled,
                        ]}
                        accessibilityRole="button"
                      >
                        {sendingReply ? (
                          <ActivityIndicator size="small" color={colors.textInverse} />
                        ) : (
                          <Send size={17} color={colors.textInverse} />
                        )}
                      </Pressable>
                    </View>

                    <Pressable
                      onPress={handleRequestAlternateTutor}
                      disabled={escalating}
                      style={[styles.escalateBtn, { flexDirection: rowDir }]}
                      accessibilityRole="button"
                    >
                      <AlertTriangle size={15} color={colors.goldDark} />
                      <Text style={styles.escalateText}>
                        {escalating
                          ? (locale === 'ar' ? 'جاري التحويل...' : 'Escalating...')
                          : (locale === 'ar' ? 'المواعيد غير مناسبة؟ رشّح لي معلّمًا آخر' : 'Times not matching? Request another tutor')}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>

              {/* Seamless Account Activation Card */}
              <View style={styles.activateCard}>
                <Text style={[styles.activateTitle, { textAlign: align }]}>
                  {locale === 'ar' ? 'تفعيل حسابك بكلمة مرور (ربط تلقائي)' : 'Activate your account (Auto-links trial)'}
                </Text>
                <Text style={[styles.activateDesc, { textAlign: align }]}>
                  {locale === 'ar'
                    ? 'عند إنشاء حساب بنفس رقم الواتساب تُربط حصتك التجريبية تلقائيًا وتدخل الحلقة المباشرة من داخل التطبيق.'
                    : 'Creating an account with the same WhatsApp number automatically links this trial to your dashboard.'}
                </Text>
                <View style={[styles.activateActions, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: '/(auth)/register',
                        params: {
                          name: trial.studentName || '',
                          phone: phoneInput.trim() || initialPhone,
                        },
                      })
                    }
                    style={styles.activateBtn}
                    accessibilityRole="button"
                  >
                    <UserPlus size={15} color={colors.textInverse} />
                    <Text style={styles.activateBtnText}>
                      {locale === 'ar' ? 'إنشاء حساب وربط حصتي' : 'Create Account & Link'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setTrial(null);
                      setTrialId('');
                      setToken('');
                      setError('');
                    }}
                    style={styles.switchLookupBtn}
                    accessibilityRole="button"
                  >
                    <Search size={15} color={colors.emeraldDark} />
                    <Text style={styles.switchLookupText}>
                      {locale === 'ar' ? 'طلب آخر' : 'Other Trial'}
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.emeraldNight },
  flex: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    backgroundColor: colors.ivory,
    padding: spacing.lg,
    paddingBottom: spacing.xxl + 16,
  },
  centerBox: { paddingVertical: 60, alignItems: 'center', gap: spacing.sm },
  loadingText: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary },
  stack: { gap: spacing.md },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.card,
  },
  cardHeader: { gap: 4 },
  heading: { fontSize: 18, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  desc: { fontSize: 13, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 20 },
  modeBar: {
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: 4,
    gap: 6,
  },
  modeBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  modeBtnActive: {
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: colors.emerald,
  },
  modeText: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary },
  modeTextActive: { color: colors.emeraldDark },
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#F3B8B2',
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { color: colors.danger, fontSize: 13, fontFamily: fonts.semiBold, textAlign: 'center' },
  field: { gap: 6 },
  label: { fontSize: 13, fontFamily: fonts.bold, color: colors.textPrimary },
  inputWrap: {
    minHeight: TOUCH_MIN + 2,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    fontSize: 14,
    fontFamily: fonts.medium,
    color: colors.textPrimary,
    paddingVertical: spacing.sm,
  },
  topStatusRow: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  statusBadge: { borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5 },
  statusBadgeText: { fontSize: 12, fontFamily: fonts.extraBold },
  refreshPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldSoft,
  },
  refreshText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  trialHeading: { fontSize: 19, fontFamily: fonts.extraBold, color: colors.textPrimary },
  refSub: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary },
  slotRow: {
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.borderMint,
  },
  slotText: { flex: 1, fontSize: 13, fontFamily: fonts.bold, color: colors.emeraldDark },
  teacherRow: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.borderSoft,
  },
  teacherLabel: { fontSize: 11, fontFamily: fonts.medium, color: colors.textSecondary },
  teacherName: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.textPrimary },
  proposalCard: {
    backgroundColor: colors.goldSoft,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  proposalHead: { alignItems: 'center', gap: 6 },
  proposalTitle: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.goldDark },
  proposalSlot: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  proposalMsg: { fontSize: 13, fontFamily: fonts.regular, color: colors.textPrimary, lineHeight: 20 },
  threadHead: { alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  emptyMsg: { fontSize: 13, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 20 },
  msgList: { gap: spacing.sm },
  msgBubble: { borderRadius: radius.md, padding: spacing.md, gap: 4 },
  msgVisitor: {
    backgroundColor: colors.emeraldSoft,
    borderWidth: 1,
    borderColor: colors.borderMint,
  },
  msgOther: {
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.borderSoft,
  },
  msgSender: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  msgText: { fontSize: 13, fontFamily: fonts.regular, color: colors.textPrimary, lineHeight: 20 },
  acceptedChip: {
    alignItems: 'center',
    gap: 4,
    marginTop: 4,
  },
  acceptedChipText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
  composerWrap: { gap: spacing.sm, paddingTop: spacing.xs },
  composerRow: { alignItems: 'flex-end', gap: spacing.sm },
  composerInput: {
    flex: 1,
    minHeight: TOUCH_MIN,
    maxHeight: 110,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: 14,
    fontFamily: fonts.regular,
    color: colors.textPrimary,
  },
  sendBtn: {
    width: TOUCH_MIN + 2,
    height: TOUCH_MIN + 2,
    borderRadius: radius.md,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { opacity: 0.45 },
  escalateBtn: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'rgba(181, 137, 46, 0.4)',
    backgroundColor: colors.goldSoft,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
  },
  escalateText: { fontSize: 12, fontFamily: fonts.bold, color: colors.goldDark },
  activateCard: {
    backgroundColor: colors.cream,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  activateTitle: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  activateDesc: { fontSize: 12, fontFamily: fonts.regular, color: colors.textSecondary, lineHeight: 20 },
  activateActions: { gap: spacing.sm, marginTop: spacing.xs },
  activateBtn: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.emerald,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
  },
  activateBtnText: { fontSize: 12, fontFamily: fonts.bold, color: colors.textInverse },
  switchLookupBtn: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.borderMint,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: spacing.md,
  },
  switchLookupText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  reportCard: {
    backgroundColor: colors.white,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadows.elevated,
  },
  reportHeading: { flex: 1, fontSize: 15.5, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  reportBadgesRow: { gap: spacing.sm },
  reportMetricBox: {
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: spacing.md,
    gap: 4,
  },
  reportMetricLabel: { fontSize: 11.5, fontFamily: fonts.bold, color: colors.textSecondary },
  reportMetricVal: { fontSize: 13.5, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  milestoneBox: {
    backgroundColor: colors.emeraldSoft,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderMint,
    padding: spacing.md,
    gap: 4,
  },
  reportBodyText: { fontSize: 13, fontFamily: fonts.regular, color: colors.textPrimary, lineHeight: 20 },
  offerDarkBox: {
    backgroundColor: colors.emeraldDeep,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  offerTopRow: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  offerTitle: { flex: 1, fontSize: 15, fontFamily: fonts.extraBold, color: colors.ivory },
  offerSwitchPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.goldBright,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  offerSwitchText: { fontSize: 11, fontFamily: fonts.bold, color: colors.goldBright },
  offerPrice: { fontSize: 22, fontFamily: fonts.extraBold, color: colors.goldBright },
  offerSessions: { fontSize: 12.5, fontFamily: fonts.bold, color: colors.mint },
  offerSub: { fontSize: 12, fontFamily: fonts.medium, color: colors.mint, marginBottom: 4 },
});
