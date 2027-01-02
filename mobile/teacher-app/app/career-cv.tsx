import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import {
  AlertTriangle,
  Award,
  Briefcase,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FileImage,
  GraduationCap,
  Plus,
  QrCode,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { useAuth } from '../src/context/AuthContext';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { API_BASE_URL, SITE_URL } from '../src/lib/config';
import { uploadTeacherPortfolioImageDirect } from '../src/lib/directUpload';
import { IJAZAH_OPTIONS } from '../src/lib/teacherOptions';
import {
  TeacherCareerExperience,
  TeacherEducationAward,
  TeacherIjazahEntry,
  TeacherProfileChangeRequest,
  TeacherProfileData,
} from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { QrCodeSvg } from '../src/components/QrCodeSvg';
import { SkeletonDashboard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

type StudioTab = 'career' | 'ijazah' | 'card';

function resolveDisplayImageUrl(raw?: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) return `${API_BASE_URL}${clean}`;
  return `${API_BASE_URL}/${clean}`;
}

export default function TeacherCareerCvStudioScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [tab, setTab] = useState<StudioTab>('career');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [uploadingCertIdx, setUploadingCertIdx] = useState<number | null>(null);

  const [teacher, setTeacher] = useState<TeacherProfileData | null>(null);
  const [changeReq, setChangeReq] = useState<TeacherProfileChangeRequest | null>(null);

  // Editable Career State
  const [headline, setHeadline] = useState('');
  const [philosophy, setPhilosophy] = useState('');
  const [experiences, setExperiences] = useState<TeacherCareerExperience[]>([]);
  const [ijazahVault, setIjazahVault] = useState<TeacherIjazahEntry[]>([]);
  const [educationAwards, setEducationAwards] = useState<TeacherEducationAward[]>([]);

  // Quick Add / Edit Forms
  const [editingExpIdx, setEditingExpIdx] = useState<number | null>(null);
  const [newExpRole, setNewExpRole] = useState('');
  const [newExpInst, setNewExpInst] = useState('');
  const [newExpStart, setNewExpStart] = useState('');
  const [newExpEnd, setNewExpEnd] = useState('');
  const [newExpCurrent, setNewExpCurrent] = useState(true);
  const [newExpHighlights, setNewExpHighlights] = useState('');

  const [editingIjIdx, setEditingIjIdx] = useState<number | null>(null);
  const [newIjRiwayah, setNewIjRiwayah] = useState('');
  const [newIjSheikh, setNewIjSheikh] = useState('');
  const [newIjYear, setNewIjYear] = useState('');
  const [newIjSanad, setNewIjSanad] = useState('');
  const [newIjCertUrl, setNewIjCertUrl] = useState('');
  const [newIjCertPreview, setNewIjCertPreview] = useState('');

  const [editingEdIdx, setEditingEdIdx] = useState<number | null>(null);
  const [newEdKind, setNewEdKind] = useState<TeacherEducationAward['kind']>('degree');
  const [newEdTitle, setNewEdTitle] = useState('');
  const [newEdIssuer, setNewEdIssuer] = useState('');
  const [newEdYear, setNewEdYear] = useState('');

  const loadData = useCallback(async (isPull = false) => {
    if (isPull) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [profRes, reqRes] = await Promise.all([
        api.get<{ teacher?: TeacherProfileData }>('/api/teachers/dashboard/profile', { auth: true }),
        api.get<{ request?: TeacherProfileChangeRequest | null }>('/api/teachers/dashboard/profile-change', { auth: true }),
      ]);
      const td = profRes.teacher || null;
      const latestReq = reqRes.request || null;
      const pendingCp = latestReq?.status === 'pending' ? latestReq.proposed?.careerProfile : null;
      setTeacher(td);
      setChangeReq(latestReq);

      const cp = td?.careerProfile || {};
      setHeadline(pendingCp?.headline !== undefined ? pendingCp.headline : (cp.headline || ''));
      setPhilosophy(pendingCp?.teachingPhilosophy !== undefined ? pendingCp.teachingPhilosophy : (cp.teachingPhilosophy || ''));
      setExperiences(
        Array.isArray(pendingCp?.experiences)
          ? pendingCp.experiences
          : Array.isArray(cp.experiences)
            ? cp.experiences
            : []
      );
      setIjazahVault(
        Array.isArray(pendingCp?.ijazahVault)
          ? pendingCp.ijazahVault
          : Array.isArray(cp.ijazahVault)
            ? cp.ijazahVault
            : []
      );
      setEducationAwards(
        Array.isArray(pendingCp?.educationAwards)
          ? pendingCp.educationAwards
          : Array.isArray(cp.educationAwards)
            ? cp.educationAwards
            : []
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const hasPending = changeReq?.status === 'pending';
  const adminNote = String(changeReq?.adminNote || changeReq?.reviewNote || '').trim();
  const isFemale = String(teacher?.personalInfo?.gender || '').toLowerCase() === 'female';
  const teacherName = teacher?.personalInfo?.fullName || teacher?.user?.name || user?.name || '';

  const shareUrl = useMemo(() => {
    if (teacher?.slug) {
      return `${SITE_URL}/${locale}/t/${encodeURIComponent(teacher.slug)}?ref=${encodeURIComponent(teacher.slug)}`;
    }
    if (teacher?._id) {
      return `${SITE_URL}/${locale}/teachers/${encodeURIComponent(teacher._id)}`;
    }
    return `${SITE_URL}/${locale}`;
  }, [locale, teacher?._id, teacher?.slug]);

  const printableCvUrl = useMemo(() => {
    if (teacher?.slug) {
      return `${SITE_URL}/${locale}/t/${encodeURIComponent(teacher.slug)}?printCv=1`;
    }
    if (teacher?._id) {
      return `${SITE_URL}/${locale}/teachers/${encodeURIComponent(teacher._id)}?printCv=1`;
    }
    return shareUrl;
  }, [locale, shareUrl, teacher?._id, teacher?.slug]);

  const inputStyle = [
    styles.input,
    {
      textAlign: align as 'left' | 'right',
      backgroundColor: palette.surfaceAlt,
      borderColor: palette.border,
      color: palette.text,
    },
  ];

  const handleAddExperience = () => {
    const role = newExpRole.trim();
    const institution = newExpInst.trim();
    if (!role || !institution) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة المسمى الوظيفي والمؤسسة أو المسجد.' : 'Please enter both role and institution.'
      );
      return;
    }
    const startYear = newExpStart.trim() ? Number(newExpStart.trim()) : undefined;
    const endYear = !newExpCurrent && newExpEnd.trim() ? Number(newExpEnd.trim()) : null;
    const nextItem: TeacherCareerExperience = {
      role,
      institution,
      startYear: Number.isFinite(startYear) ? startYear : undefined,
      endYear: endYear && Number.isFinite(endYear) ? endYear : null,
      current: newExpCurrent,
      highlights: newExpHighlights.trim(),
    };
    setExperiences((prev) => {
      if (editingExpIdx !== null && editingExpIdx >= 0 && editingExpIdx < prev.length) {
        return prev.map((it, idx) => (idx === editingExpIdx ? nextItem : it));
      }
      return [nextItem, ...prev.slice(0, 14)];
    });
    setEditingExpIdx(null);
    setNewExpRole('');
    setNewExpInst('');
    setNewExpStart('');
    setNewExpEnd('');
    setNewExpHighlights('');
  };

  const startEditExperience = (idx: number) => {
    const exp = experiences[idx];
    if (!exp) return;
    setEditingExpIdx(idx);
    setNewExpRole(exp.role || '');
    setNewExpInst(exp.institution || '');
    setNewExpStart(exp.startYear ? String(exp.startYear) : '');
    setNewExpEnd(exp.endYear ? String(exp.endYear) : '');
    setNewExpCurrent(Boolean(exp.current));
    setNewExpHighlights(exp.highlights || '');
  };

  const handlePickIjazahCert = async (existingIndex?: number) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى السماح بالوصول لمعرض الصور لرفع صورة الإجازة.' : 'Please allow photo library access.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    const ownerId = String(user?._id || user?.id || '');
    const targetIdx = typeof existingIndex === 'number' ? existingIndex : -1;
    setUploadingCertIdx(targetIdx);
    try {
      const uploaded = await uploadTeacherPortfolioImageDirect({
        uri: asset.uri,
        ownerId,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
        fileSize: asset.fileSize,
      });
      const uploadedRef = uploaded.url || uploaded.pathname || '';
      if (targetIdx >= 0) {
        setIjazahVault((prev) =>
          prev.map((item, idx) =>
            idx === targetIdx ? { ...item, certificateUrl: uploadedRef, verifiedByAdmin: false } : item
          )
        );
      } else {
        setNewIjCertUrl(uploadedRef);
        setNewIjCertPreview(asset.uri);
      }
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setUploadingCertIdx(null);
    }
  };

  const handleAddIjazah = () => {
    const riwayah = newIjRiwayah.trim();
    const sheikhName = newIjSheikh.trim();
    if (!riwayah || !sheikhName) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة الرواية/نوع الإجازة واسم الشيخ المُجيز.' : 'Please enter Riwayah and certifying Sheikh.'
      );
      return;
    }
    const year = newIjYear.trim() ? Number(newIjYear.trim()) : null;
    const nextItem: TeacherIjazahEntry = {
      riwayah,
      sheikhName,
      year: year && Number.isFinite(year) ? year : null,
      sanadSummary: newIjSanad.trim(),
      certificateUrl: newIjCertUrl,
      verifiedByAdmin: false,
    };
    setIjazahVault((prev) => {
      if (editingIjIdx !== null && editingIjIdx >= 0 && editingIjIdx < prev.length) {
        return prev.map((it, idx) => (idx === editingIjIdx ? nextItem : it));
      }
      return [nextItem, ...prev.slice(0, 11)];
    });
    setEditingIjIdx(null);
    setNewIjRiwayah('');
    setNewIjSheikh('');
    setNewIjYear('');
    setNewIjSanad('');
    setNewIjCertUrl('');
    setNewIjCertPreview('');
  };

  const startEditIjazah = (idx: number) => {
    const ij = ijazahVault[idx];
    if (!ij) return;
    setEditingIjIdx(idx);
    setNewIjRiwayah(ij.riwayah || '');
    setNewIjSheikh(ij.sheikhName || '');
    setNewIjYear(ij.year ? String(ij.year) : '');
    setNewIjSanad(ij.sanadSummary || '');
    setNewIjCertUrl(ij.certificateUrl || '');
    setNewIjCertPreview(resolveDisplayImageUrl(ij.certificateUrl));
  };

  const handleAddEducation = () => {
    const title = newEdTitle.trim();
    if (!title) {
      Alert.alert(
        t.common.errorTitle,
        ar ? 'يرجى كتابة اسم الشهادة أو الجائزة.' : 'Please enter the degree or award title.'
      );
      return;
    }
    const year = newEdYear.trim() ? Number(newEdYear.trim()) : null;
    const nextItem: TeacherEducationAward = {
      kind: newEdKind,
      title,
      issuer: newEdIssuer.trim(),
      year: year && Number.isFinite(year) ? year : null,
    };
    setEducationAwards((prev) => {
      if (editingEdIdx !== null && editingEdIdx >= 0 && editingEdIdx < prev.length) {
        return prev.map((it, idx) => (idx === editingEdIdx ? nextItem : it));
      }
      return [nextItem, ...prev.slice(0, 14)];
    });
    setEditingEdIdx(null);
    setNewEdTitle('');
    setNewEdIssuer('');
    setNewEdYear('');
  };

  const startEditEducation = (idx: number) => {
    const ed = educationAwards[idx];
    if (!ed) return;
    setEditingEdIdx(idx);
    setNewEdKind(ed.kind || 'degree');
    setNewEdTitle(ed.title || '');
    setNewEdIssuer(ed.issuer || '');
    setNewEdYear(ed.year ? String(ed.year) : '');
  };

  const handleSubmitForReview = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await api.post(
        '/api/teachers/dashboard/profile-change',
        {
          changes: {
            careerProfile: {
              headline: headline.trim(),
              teachingPhilosophy: philosophy.trim(),
              experiences,
              ijazahVault,
              educationAwards,
            },
          },
          mergePending: hasPending,
        },
        { auth: true }
      );
      await loadData(true);
      Alert.alert(
        ar ? (hasPending ? 'تم تحديث الطلب المعلّق' : 'تم الإرسال للمراجعة') : (hasPending ? 'Pending Request Updated' : 'Submitted for Review'),
        ar
          ? 'تم إرسال السجل المهني وخزانة الإجازات للإدارة، وسيظهر بختم التوثيق في ملفك العام فور الاعتماد.'
          : 'Your career timeline and Ijazah vault were sent for admin review and will display with a verified seal once approved.'
      );
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawPending = () => {
    Alert.alert(
      ar ? 'سحب الطلب المعلّق؟' : 'Withdraw pending request?',
      ar
        ? 'يمكنك سحب الطلب المعلّق لإجراء تعديلات إضافية وإعادة الإرسال.'
        : 'Withdraw the pending request so you can edit and resubmit.',
      [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: ar ? 'سحب الطلب' : 'Withdraw',
          style: 'destructive',
          onPress: () => {
            if (withdrawing) return;
            setWithdrawing(true);
            void api
              .delete('/api/teachers/dashboard/profile-change/pending', { auth: true })
              .then(() => loadData(true))
              .catch((err) => Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric))
              .finally(() => setWithdrawing(false));
          },
        },
      ]
    );
  };

  const handleCopyLink = async () => {
    await Clipboard.setStringAsync(shareUrl);
    Alert.alert(
      ar ? 'تم النسخ' : 'Copied',
      ar ? 'تم نسخ رابط ملفك المختصر بنجاح.' : 'Your short profile link has been copied.'
    );
  };

  const handleShareProfile = async () => {
    const msg = ar
      ? `تعرّف على السيرة الذاتية الموثّقة والإجازات وتلاوات ${teacherName} في أكاديمية وَحْيٌ وَنَمَاء واحجز حصة تقييم مجانية:\n${shareUrl}`
      : `View ${teacherName}'s verified Quran credentials, recitations & book a free trial on Wahy Wa Namaa Academy:\n${shareUrl}`;
    await Share.share({ message: msg, url: shareUrl });
  };

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadData(true)} />}
          keyboardShouldPersistTaps="handled"
        >
          <IslamicHero
            title={ar ? 'السجل المهني، الإجازات والـ QR' : 'Career, Ijazah Vault & QR'}
            subtitle={
              ar
                ? 'ابنِ سيرتك الموثّقة وشارك بطاقة ملفك الرقمية مع الطلاب وأولياء الأمور'
                : 'Build your verified teaching credentials & share your QR profile card'
            }
            isRTL={isRTL}
            onBack={() => router.back()}
            compact
          />

          <View style={styles.body}>
            {loading ? (
              <SkeletonDashboard />
            ) : error ? (
              <StateView
                mode="error"
                title={t.common.errorTitle}
                description={error}
                actionLabel={t.common.retry}
                onAction={() => void loadData(false)}
              />
            ) : (
              <>
                {/* Moderation Banner */}
                {hasPending ? (
                  <View style={[styles.banner, { backgroundColor: palette.goldSoft, borderColor: palette.gold }]}>
                    <View style={[styles.bannerRow, { flexDirection: rowDir }]}>
                      <Clock size={18} color={colors.goldDark} />
                      <View style={styles.flex}>
                        <Text style={[styles.bannerTitle, { textAlign: align, color: palette.text }]}>
                          {ar ? 'تعديلات ملفك قيد مراجعة الإدارة' : 'Profile update awaiting admin review'}
                        </Text>
                        <Text style={[styles.bannerSub, { textAlign: align, color: palette.textSecondary }]}>
                          {ar
                            ? 'يتم حفظ التغييرات ونشرها بختم التوثيق فور موافقة الإدارة.'
                            : 'Changes publish with a verified seal immediately after approval.'}
                        </Text>
                      </View>
                    </View>
                    <Pressable onPress={handleWithdrawPending} style={styles.withdrawBtn}>
                      <Text style={styles.withdrawBtnText}>
                        {withdrawing ? (ar ? 'جاري السحب...' : 'Withdrawing...') : (ar ? 'سحب الطلب للتعديل' : 'Withdraw to edit')}
                      </Text>
                    </Pressable>
                  </View>
                ) : changeReq?.status === 'rejected' && adminNote ? (
                  <View style={[styles.banner, { backgroundColor: colors.dangerSoft, borderColor: colors.danger }]}>
                    <View style={[styles.bannerRow, { flexDirection: rowDir }]}>
                      <AlertTriangle size={18} color={colors.danger} />
                      <View style={styles.flex}>
                        <Text style={[styles.bannerTitle, { textAlign: align, color: colors.danger }]}>
                          {ar ? 'ملاحظة الإدارة على آخر طلب' : 'Admin note on last request'}
                        </Text>
                        <Text style={[styles.bannerSub, { textAlign: align, color: palette.text }]}>{adminNote}</Text>
                      </View>
                    </View>
                  </View>
                ) : null}

                {/* Segmented Tabs */}
                <View style={[styles.tabsRow, { flexDirection: rowDir, backgroundColor: palette.surface, borderColor: palette.border }]}>
                  {[
                    { id: 'career' as const, ar: 'المسار والخبرات', en: 'Career', icon: Briefcase },
                    { id: 'ijazah' as const, ar: `الإجازات (${ijazahVault.length})`, en: `Ijazahs (${ijazahVault.length})`, icon: Award },
                    { id: 'card' as const, ar: 'بطاقة الـ QR', en: 'QR Card', icon: QrCode },
                  ].map((item) => {
                    const active = tab === item.id;
                    const Icon = item.icon;
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => setTab(item.id)}
                        style={[
                          styles.tabBtn,
                          active && { backgroundColor: palette.emerald },
                        ]}
                      >
                        <Icon size={14} color={active ? '#FFF' : palette.textSecondary} />
                        <Text style={[styles.tabText, { color: active ? '#FFF' : palette.textSecondary }]}>
                          {ar ? item.ar : item.en}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {tab === 'career' ? (
                  <View style={styles.stack}>
                    {/* Headline & Philosophy */}
                    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                      <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                        {ar ? 'العنوان المهني ومنهجية التدريس' : 'Scholar Headline & Philosophy'}
                      </Text>
                      <Text style={[styles.label, { textAlign: align, color: palette.textSecondary }]}>
                        {ar ? 'العنوان التعريفي المختصر (يظهر تحت اسمك للطلاب)' : 'Short Headline (shown under your name)'}
                      </Text>
                      <TextInput
                        value={headline}
                        onChangeText={setHeadline}
                        editable={!submitting}
                        maxLength={160}
                        placeholder={ar ? 'مثال: مُجاز بحفص وشعبة ومعلّم تأسيس وتجويد للأطفال' : 'e.g. Certified Hafs & Kids Tajweed Tutor'}
                        placeholderTextColor={palette.textTertiary}
                        style={inputStyle}
                      />

                      <Text style={[styles.label, { textAlign: align, color: palette.textSecondary }]}>
                        {ar ? 'منهجيتك في التعليم (رسالة مطمئنة لولي الأمر والطالب)' : 'Teaching Philosophy (for parents & students)'}
                      </Text>
                      <TextInput
                        value={philosophy}
                        onChangeText={setPhilosophy}
                        editable={!submitting}
                        maxLength={600}
                        multiline
                        numberOfLines={3}
                        placeholder={ar ? 'مثال: أبدأ بتصحيح المخارج خطوة بخطوة مع خطة حفظ متدرجة وتقارير مستمرة...' : 'Share how you structure lessons...'}
                        placeholderTextColor={palette.textTertiary}
                        style={[inputStyle, styles.textarea]}
                      />
                    </View>

                    {/* Career Timeline */}
                    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                      <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                        {ar ? `الخبرات المهنية (${experiences.length})` : `Teaching Experience (${experiences.length})`}
                      </Text>

                      {experiences.map((exp, idx) => (
                        <View
                          key={`${exp.role}-${idx}`}
                          style={[styles.entryBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                        >
                          <View style={[styles.entryHeader, { flexDirection: rowDir }]}>
                            <View style={styles.flex}>
                              <Text style={[styles.entryTitle, { textAlign: align, color: palette.text }]}>{exp.role}</Text>
                              <Text style={[styles.entrySub, { textAlign: align, color: palette.textSecondary }]}>
                                {exp.institution}
                                {exp.startYear ? ` • ${exp.startYear} – ${exp.current ? (ar ? 'الآن' : 'Present') : (exp.endYear || '…')}` : ''}
                              </Text>
                            </View>
                            <View style={{ flexDirection: rowDir, gap: 4 }}>
                              <Pressable onPress={() => startEditExperience(idx)} style={styles.iconAction}>
                                <Edit3 size={15} color={palette.emerald} />
                              </Pressable>
                              <Pressable
                                onPress={() => {
                                  setExperiences((prev) => prev.filter((_, i) => i !== idx));
                                  if (editingExpIdx === idx) setEditingExpIdx(null);
                                }}
                                style={styles.iconAction}
                              >
                                <Trash2 size={16} color={colors.danger} />
                              </Pressable>
                            </View>
                          </View>
                          {exp.highlights ? (
                            <Text style={[styles.entryDesc, { textAlign: align, color: palette.textSecondary }]}>
                              {exp.highlights}
                            </Text>
                          ) : null}
                        </View>
                      ))}

                      <View style={styles.addBlock}>
                        <Text style={[styles.subHeader, { textAlign: align, color: palette.emerald }]}>
                          {editingExpIdx !== null
                            ? (ar ? 'تعديل الخبرة المحددة' : 'Edit Selected Experience')
                            : (ar ? '+ إضافة خبرة تدريسية جديدة' : '+ Add Experience')}
                        </Text>
                        <TextInput
                          value={newExpRole}
                          onChangeText={setNewExpRole}
                          placeholder={ar ? 'المسمى (مثال: معلّم قرآن وتجويد)' : 'Role (e.g. Quran & Tajweed Tutor)'}
                          placeholderTextColor={palette.textTertiary}
                          style={inputStyle}
                        />
                        <TextInput
                          value={newExpInst}
                          onChangeText={setNewExpInst}
                          placeholder={ar ? 'المؤسسة / الجمعية / المسجد' : 'Institution / Academy / Mosque'}
                          placeholderTextColor={palette.textTertiary}
                          style={inputStyle}
                        />
                        <View style={[styles.twoCols, { flexDirection: rowDir }]}>
                          <TextInput
                            value={newExpStart}
                            onChangeText={setNewExpStart}
                            keyboardType="number-pad"
                            maxLength={4}
                            placeholder={ar ? 'سنة البداية (2020)' : 'Start year'}
                            placeholderTextColor={palette.textTertiary}
                            style={[inputStyle, styles.flex]}
                          />
                          {!newExpCurrent ? (
                            <TextInput
                              value={newExpEnd}
                              onChangeText={setNewExpEnd}
                              keyboardType="number-pad"
                              maxLength={4}
                              placeholder={ar ? 'سنة النهاية' : 'End year'}
                              placeholderTextColor={palette.textTertiary}
                              style={[inputStyle, styles.flex]}
                            />
                          ) : null}
                        </View>
                        <View style={[styles.switchRow, { flexDirection: rowDir }]}>
                          <Text style={[styles.labelInline, { color: palette.text }]}>
                            {ar ? 'ما زلت أعمل في هذا المكان حالياً' : 'I currently work here'}
                          </Text>
                          <Switch value={newExpCurrent} onValueChange={setNewExpCurrent} trackColor={{ true: palette.emerald }} />
                        </View>
                        <TextInput
                          value={newExpHighlights}
                          onChangeText={setNewExpHighlights}
                          placeholder={ar ? 'أبرز الإنجازات (اختياري)' : 'Key highlights (optional)'}
                          placeholderTextColor={palette.textTertiary}
                          style={inputStyle}
                        />
                        <Pressable onPress={handleAddExperience} style={[styles.addBtn, { backgroundColor: palette.emeraldSoft }]}>
                          <Plus size={16} color={palette.emerald} />
                          <Text style={[styles.addBtnText, { color: palette.emerald }]}>
                            {editingExpIdx !== null
                              ? (ar ? 'حفظ تعديل الخبرة' : 'Save Experience Edit')
                              : (ar ? 'إضافة للقائمة' : 'Add to timeline')}
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    {/* Education & Awards */}
                    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                      <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text }]}>
                        {ar ? `الشهادات والجوائز (${educationAwards.length})` : `Degrees & Awards (${educationAwards.length})`}
                      </Text>

                      {educationAwards.map((ed, idx) => (
                        <View
                          key={`${ed.title}-${idx}`}
                          style={[styles.entryBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                        >
                          <View style={[styles.entryHeader, { flexDirection: rowDir }]}>
                            <View style={styles.flex}>
                              <Text style={[styles.entryTitle, { textAlign: align, color: palette.text }]}>{ed.title}</Text>
                              <Text style={[styles.entrySub, { textAlign: align, color: palette.textSecondary }]}>
                                {[ed.issuer, ed.year].filter(Boolean).join(' • ')}
                              </Text>
                            </View>
                            <View style={{ flexDirection: rowDir, gap: 4 }}>
                              <Pressable onPress={() => startEditEducation(idx)} style={styles.iconAction}>
                                <Edit3 size={15} color={palette.emerald} />
                              </Pressable>
                              <Pressable
                                onPress={() => {
                                  setEducationAwards((prev) => prev.filter((_, i) => i !== idx));
                                  if (editingEdIdx === idx) setEditingEdIdx(null);
                                }}
                                style={styles.iconAction}
                              >
                                <Trash2 size={16} color={colors.danger} />
                              </Pressable>
                            </View>
                          </View>
                        </View>
                      ))}

                      <View style={styles.addBlock}>
                        <Text style={[styles.subHeader, { textAlign: align, color: palette.emerald }]}>
                          {editingEdIdx !== null
                            ? (ar ? 'تعديل الشهادة المحددة' : 'Edit Selected Entry')
                            : (ar ? '+ إضافة شهادة أكاديمية أو جائزة' : '+ Add Degree, Course or Award')}
                        </Text>
                        <View style={[styles.kindRow, { flexDirection: rowDir }]}>
                          {[
                            { id: 'degree' as const, ar: 'مؤهل', en: 'Degree' },
                            { id: 'course' as const, ar: 'دورة', en: 'Course' },
                            { id: 'award' as const, ar: 'جائزة', en: 'Award' },
                            { id: 'competition' as const, ar: 'مسابقة', en: 'Competition' },
                          ].map((k) => {
                            const active = newEdKind === k.id;
                            return (
                              <Pressable
                                key={k.id}
                                onPress={() => setNewEdKind(k.id)}
                                style={[
                                  styles.kindChip,
                                  {
                                    backgroundColor: active ? palette.emerald : palette.surfaceAlt,
                                    borderColor: active ? palette.emerald : palette.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.kindChipText, { color: active ? '#FFF' : palette.textSecondary }]}>
                                  {ar ? k.ar : k.en}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                        <TextInput
                          value={newEdTitle}
                          onChangeText={setNewEdTitle}
                          placeholder={ar ? 'اسم الشهادة أو الجائزة (مثال: ليسانس أصول الدين)' : 'Title'}
                          placeholderTextColor={palette.textTertiary}
                          style={inputStyle}
                        />
                        <View style={[styles.twoCols, { flexDirection: rowDir }]}>
                          <TextInput
                            value={newEdIssuer}
                            onChangeText={setNewEdIssuer}
                            placeholder={ar ? 'الجهة المانحة' : 'Issuer'}
                            placeholderTextColor={palette.textTertiary}
                            style={[inputStyle, styles.flex]}
                          />
                          <TextInput
                            value={newEdYear}
                            onChangeText={setNewEdYear}
                            keyboardType="number-pad"
                            maxLength={4}
                            placeholder={ar ? 'السنة' : 'Year'}
                            placeholderTextColor={palette.textTertiary}
                            style={[inputStyle, { width: 92 }]}
                          />
                        </View>
                        <Pressable onPress={handleAddEducation} style={[styles.addBtn, { backgroundColor: palette.emeraldSoft }]}>
                          <Plus size={16} color={palette.emerald} />
                          <Text style={[styles.addBtnText, { color: palette.emerald }]}>
                            {editingEdIdx !== null
                              ? (ar ? 'حفظ تعديل الشهادة' : 'Save Entry Edit')
                              : (ar ? 'إضافة الشهادة' : 'Add entry')}
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <PrimaryButton
                      label={
                        submitting
                          ? (ar ? 'جاري الإرسال...' : 'Submitting...')
                          : hasPending
                            ? (ar ? 'تحديث الطلب المعلّق وإرساله للإدارة' : 'Update Pending Review Request')
                            : (ar ? 'إرسال التعديلات لمراجعة الإدارة' : 'Submit Changes for Admin Review')
                      }
                      onPress={() => void handleSubmitForReview()}
                      loading={submitting}
                      icon={<Send size={17} color="#FFF" />}
                    />
                  </View>
                ) : tab === 'ijazah' ? (
                  <View style={styles.stack}>
                    <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                      <View style={[styles.entryHeader, { flexDirection: rowDir }]}>
                        <Award size={20} color={colors.goldDark} />
                        <Text style={[styles.sectionTitle, { textAlign: align, color: palette.text, flex: 1 }]}>
                          {ar ? 'خزانة الإجازات والأسانيد الموثّقة' : 'Verified Ijazah & Sanad Vault'}
                        </Text>
                      </View>
                      <Text style={[styles.helperText, { textAlign: align, color: palette.textSecondary }]}>
                        {ar
                          ? 'أضف إجازاتك القرآنية وصورة الشهادة (مسموح للمعلمين والمعلمات لأنها وثيقة علمية). ستظهر بختم التوثيق في ملفك والسيرة الذاتية فور مراجعة الإدارة.'
                          : 'Add your Quran Ijazahs and optional certificate scans. Once reviewed by Admin, they appear with a Verified seal on your profile & CV.'}
                      </Text>

                      {ijazahVault.map((ij, idx) => (
                        <View
                          key={`${ij.riwayah}-${idx}`}
                          style={[styles.ijazahBox, { backgroundColor: palette.surfaceAlt, borderColor: palette.gold }]}
                        >
                          <View style={[styles.entryHeader, { flexDirection: rowDir }]}>
                            <View style={styles.flex}>
                              <View style={[styles.badgeRow, { flexDirection: rowDir }]}>
                                <Text style={[styles.entryTitle, { textAlign: align, color: palette.text }]}>{ij.riwayah}</Text>
                                {ij.verifiedByAdmin ? (
                                  <View style={[styles.verifiedChip, { backgroundColor: palette.goldSoft }]}>
                                    <CheckCircle2 size={11} color={colors.goldDark} />
                                    <Text style={styles.verifiedChipText}>{ar ? 'موثّقة' : 'Verified'}</Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={[styles.entrySub, { textAlign: align, color: palette.textSecondary }]}>
                                {ar ? `المُجيز: ${ij.sheikhName}` : `Sheikh: ${ij.sheikhName}`}
                                {ij.year ? ` • ${ij.year}` : ''}
                              </Text>
                            </View>
                            <View style={{ flexDirection: rowDir, gap: 4 }}>
                              <Pressable onPress={() => startEditIjazah(idx)} style={styles.iconAction}>
                                <Edit3 size={15} color={palette.emerald} />
                              </Pressable>
                              <Pressable
                                onPress={() => {
                                  setIjazahVault((prev) => prev.filter((_, i) => i !== idx));
                                  if (editingIjIdx === idx) setEditingIjIdx(null);
                                }}
                                style={styles.iconAction}
                              >
                                <Trash2 size={16} color={colors.danger} />
                              </Pressable>
                            </View>
                          </View>
                          {ij.sanadSummary ? (
                            <Text style={[styles.entryDesc, { textAlign: align, color: palette.textSecondary }]}>
                              {ij.sanadSummary}
                            </Text>
                          ) : null}
                          {ij.certificateUrl ? (
                            <Image
                              source={{ uri: resolveDisplayImageUrl(ij.certificateUrl) }}
                              style={styles.certThumb}
                              resizeMode="cover"
                            />
                          ) : null}
                          <Pressable
                            onPress={() => void handlePickIjazahCert(idx)}
                            style={[styles.certUploadBtn, { borderColor: palette.border }]}
                          >
                            {uploadingCertIdx === idx ? (
                              <ActivityIndicator size="small" color={palette.emerald} />
                            ) : (
                              <>
                                <FileImage size={14} color={palette.emerald} />
                                <Text style={[styles.certUploadText, { color: palette.emerald }]}>
                                  {ij.certificateUrl
                                    ? (ar ? 'تغيير صورة الشهادة' : 'Replace certificate scan')
                                    : (ar ? 'إرفاق صورة الإجازة (اختياري)' : 'Attach certificate scan (optional)')}
                                </Text>
                              </>
                            )}
                          </Pressable>
                        </View>
                      ))}

                      <View style={styles.addBlock}>
                        <Text style={[styles.subHeader, { textAlign: align, color: palette.emerald }]}>
                          {editingIjIdx !== null
                            ? (ar ? 'تعديل الإجازة المحددة' : 'Edit Selected Ijazah')
                            : (ar ? '+ إضافة إجازة قرآنية جديدة' : '+ Add New Ijazah')}
                        </Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                          {IJAZAH_OPTIONS.slice(0, 8).map((opt) => {
                            const active = newIjRiwayah === opt.ar;
                            return (
                              <Pressable
                                key={`cv-ij-${opt.id}`}
                                onPress={() => setNewIjRiwayah(opt.ar)}
                                style={[
                                  styles.kindChip,
                                  {
                                    backgroundColor: active ? palette.emerald : palette.surfaceAlt,
                                    borderColor: active ? palette.emerald : palette.border,
                                  },
                                ]}
                              >
                                <Text style={[styles.kindChipText, { color: active ? '#FFF' : palette.textSecondary }]}>
                                  {ar ? opt.ar : opt.en}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                        <TextInput
                          value={newIjRiwayah}
                          onChangeText={setNewIjRiwayah}
                          placeholder={ar ? 'الرواية أو القراءة (مثال: رواية حفص عن عاصم)' : 'Riwayah (e.g. Hafs an Asim)'}
                          placeholderTextColor={palette.textTertiary}
                          style={inputStyle}
                        />
                        <View style={[styles.twoCols, { flexDirection: rowDir }]}>
                          <TextInput
                            value={newIjSheikh}
                            onChangeText={setNewIjSheikh}
                            placeholder={ar ? 'اسم الشيخ المُجيز' : 'Certifying Sheikh'}
                            placeholderTextColor={palette.textTertiary}
                            style={[inputStyle, styles.flex]}
                          />
                          <TextInput
                            value={newIjYear}
                            onChangeText={setNewIjYear}
                            keyboardType="number-pad"
                            maxLength={4}
                            placeholder={ar ? 'السنة' : 'Year'}
                            placeholderTextColor={palette.textTertiary}
                            style={[inputStyle, { width: 92 }]}
                          />
                        </View>
                        <TextInput
                          value={newIjSanad}
                          onChangeText={setNewIjSanad}
                          multiline
                          placeholder={ar ? 'نبذة مختصرة عن السند أو طريق القراءة (اختياري)' : 'Short Sanad summary (optional)'}
                          placeholderTextColor={palette.textTertiary}
                          style={[inputStyle, styles.textarea]}
                        />
                        <Pressable
                          onPress={() => void handlePickIjazahCert()}
                          style={[styles.certUploadBtn, { borderColor: palette.border }]}
                        >
                          {uploadingCertIdx === -1 ? (
                            <ActivityIndicator size="small" color={palette.emerald} />
                          ) : (
                            <>
                              <FileImage size={15} color={palette.emerald} />
                              <Text style={[styles.certUploadText, { color: palette.emerald }]}>
                                {newIjCertUrl
                                  ? (ar ? 'تم رفع صورة الشهادة ✓ (اضغط للتغيير)' : 'Certificate uploaded ✓ (Tap to replace)')
                                  : (ar ? 'رفع صورة وثيقة الإجازة (اختياري)' : 'Upload Ijazah scan (optional)')}
                              </Text>
                            </>
                          )}
                        </Pressable>
                        {newIjCertPreview ? (
                          <Image source={{ uri: newIjCertPreview }} style={styles.certThumb} resizeMode="cover" />
                        ) : null}
                        <Pressable onPress={handleAddIjazah} style={[styles.addBtn, { backgroundColor: palette.goldSoft }]}>
                          <Plus size={16} color={colors.goldDark} />
                          <Text style={[styles.addBtnText, { color: colors.goldDark }]}>
                            {editingIjIdx !== null
                              ? (ar ? 'حفظ تعديل الإجازة' : 'Save Ijazah Edit')
                              : (ar ? 'إضافة للخزانة' : 'Add to Vault')}
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <PrimaryButton
                      label={
                        submitting
                          ? (ar ? 'جاري الإرسال...' : 'Submitting...')
                          : hasPending
                            ? (ar ? 'تحديث الطلب المعلّق وإرسال الإجازات' : 'Update Pending Request & Ijazahs')
                            : (ar ? 'إرسال خزانة الإجازات للتوثيق' : 'Submit Ijazah Vault for Verification')
                      }
                      onPress={() => void handleSubmitForReview()}
                      loading={submitting}
                      icon={<Send size={17} color="#FFF" />}
                    />
                  </View>
                ) : (
                  /* Digital Sovereign QR & CV Card */
                  <View style={styles.stack}>
                    <View style={styles.sovereignCard}>
                      <View style={[styles.cardTopMeta, { flexDirection: rowDir }]}>
                        <View style={styles.goldSealPill}>
                          <ShieldCheck size={13} color="#041E16" />
                          <Text style={styles.goldSealText}>
                            {isFemale
                              ? (ar ? 'معلّمة معتمدة · قسم السيدات' : 'Certified Female Tutor')
                              : (ar ? 'معلّم قرآن معتمد' : 'Certified Quran Tutor')}
                          </Text>
                        </View>
                        <Text style={styles.brandMini}>
                          {ar ? 'وَحْيٌ وَنَمَاء' : 'WAHY WA NAMAA'}
                        </Text>
                      </View>

                      <Text style={[styles.sovName, { textAlign: align }]}>{teacherName}</Text>
                      {headline ? (
                        <Text style={[styles.sovHeadline, { textAlign: align }]}>{headline}</Text>
                      ) : null}

                      <View style={[styles.sovMetricsRow, { flexDirection: rowDir }]}>
                        <View style={styles.sovMetricChip}>
                          <Sparkles size={12} color="#E7CA7E" />
                          <Text style={styles.sovMetricText}>
                            {ar
                              ? `${teacher?.quranInfo?.teachingExperience || 0}+ سنوات خبرة`
                              : `${teacher?.quranInfo?.teachingExperience || 0}+ yrs`}
                          </Text>
                        </View>
                        <View style={styles.sovMetricChip}>
                          <Award size={12} color="#E7CA7E" />
                          <Text style={styles.sovMetricText}>
                            {ar
                              ? `${Math.max(Number(teacher?.quranInfo?.numberOfIjazat || 0), ijazahVault.length)} إجازات`
                              : `${Math.max(Number(teacher?.quranInfo?.numberOfIjazat || 0), ijazahVault.length)} Ijazahs`}
                          </Text>
                        </View>
                        <View style={styles.sovMetricChip}>
                          <GraduationCap size={12} color="#E7CA7E" />
                          <Text style={styles.sovMetricText}>
                            {ar
                              ? `${teacher?.stats?.totalStudents || 0} طالب`
                              : `${teacher?.stats?.totalStudents || 0} students`}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.qrPanel}>
                        <QrCodeSvg value={shareUrl} size={168} />
                        <Text style={styles.qrHint}>
                          {ar ? 'امسح الكود للاستماع للتلاوات وحجز حصة مجانية' : 'Scan to listen & book a free trial'}
                        </Text>
                        <Text style={styles.qrUrl} numberOfLines={1}>
                          {shareUrl.replace(/^https?:\/\//, '')}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.actionsStack}>
                      <PrimaryButton
                        label={ar ? 'مشاركة رابط ملفي (واتساب / تليجرام)' : 'Share My Portfolio Link'}
                        onPress={() => void handleShareProfile()}
                        icon={<Share2 size={17} color="#FFF" />}
                      />
                      <Pressable
                        onPress={() => void handleCopyLink()}
                        style={[styles.secondaryBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
                      >
                        <Copy size={16} color={palette.emerald} />
                        <Text style={[styles.secondaryBtnText, { color: palette.text }]}>
                          {ar ? 'نسخ الرابط المختصر' : 'Copy Short Link'}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void Linking.openURL(printableCvUrl)}
                        style={[styles.secondaryBtn, { backgroundColor: palette.goldSoft, borderColor: palette.gold }]}
                      >
                        <ExternalLink size={16} color={colors.goldDark} />
                        <Text style={[styles.secondaryBtnText, { color: colors.goldDark }]}>
                          {ar ? 'فتح وتحميل السيرة الذاتية PDF من المتصفح' : 'Open Printable PDF CV in Browser'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  scroll: { paddingBottom: 40 },
  body: { padding: spacing.lg, gap: spacing.md },
  stack: { gap: spacing.md },
  banner: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  bannerRow: { alignItems: 'center', gap: spacing.sm },
  bannerTitle: { fontFamily: fonts.bold, fontSize: 13.5 },
  bannerSub: { fontFamily: fonts.regular, fontSize: 12, marginTop: 2 },
  withdrawBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.goldDark,
  },
  withdrawBtnText: { fontFamily: fonts.bold, fontSize: 12, color: colors.goldDark },
  tabsRow: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: radius.md,
  },
  tabText: { fontFamily: fonts.bold, fontSize: 12 },
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
    ...shadows.card,
  },
  sectionTitle: { fontFamily: fonts.bold, fontSize: 15.5 },
  subHeader: { fontFamily: fonts.bold, fontSize: 13, marginTop: 4 },
  helperText: { fontFamily: fonts.regular, fontSize: 12.5, lineHeight: 19 },
  label: { fontFamily: fonts.semiBold, fontSize: 12.5, marginTop: 4 },
  labelInline: { fontFamily: fonts.semiBold, fontSize: 13, flex: 1 },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: fonts.regular,
    fontSize: 13.5,
  },
  textarea: { minHeight: 78, textAlignVertical: 'top' },
  twoCols: { gap: spacing.sm },
  switchRow: { alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  addBlock: {
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(15, 118, 110, 0.14)',
    gap: spacing.sm,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: radius.md,
  },
  addBtnText: { fontFamily: fonts.bold, fontSize: 13 },
  entryBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 4,
  },
  ijazahBox: {
    borderRadius: radius.lg,
    borderWidth: 1.5,
    padding: spacing.md,
    gap: 6,
  },
  entryHeader: { alignItems: 'center', gap: spacing.sm },
  badgeRow: { alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  entryTitle: { fontFamily: fonts.bold, fontSize: 14 },
  entrySub: { fontFamily: fonts.medium, fontSize: 12 },
  entryDesc: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 18 },
  iconAction: { padding: 6 },
  verifiedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  verifiedChipText: { fontFamily: fonts.bold, fontSize: 10.5, color: colors.goldDark },
  certThumb: { width: '100%', height: 130, borderRadius: radius.md, marginTop: 4 },
  certUploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  certUploadText: { fontFamily: fonts.bold, fontSize: 12 },
  kindRow: { gap: 6, flexWrap: 'wrap' },
  kindChip: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  kindChipText: { fontFamily: fonts.bold, fontSize: 12 },
  sovereignCard: {
    borderRadius: radius.xl,
    backgroundColor: '#063125',
    borderWidth: 2,
    borderColor: '#C8A04B',
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.elevated,
  },
  cardTopMeta: { alignItems: 'center', justifyContent: 'space-between' },
  goldSealPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E7CA7E',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  goldSealText: { fontFamily: fonts.bold, fontSize: 11, color: '#041E16' },
  brandMini: { fontFamily: fonts.bold, fontSize: 12, color: '#E7CA7E' },
  sovName: { fontFamily: fonts.extraBold, fontSize: 22, color: '#FAF7F0', marginTop: 4 },
  sovHeadline: { fontFamily: fonts.semiBold, fontSize: 13, color: '#E7CA7E' },
  sovMetricsRow: { gap: 8, flexWrap: 'wrap', marginTop: 4 },
  sovMetricChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.09)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  sovMetricText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#FAF7F0' },
  qrPanel: {
    marginTop: 8,
    backgroundColor: '#FAF7F0',
    borderRadius: radius.lg,
    padding: spacing.md,
    alignItems: 'center',
    gap: 6,
  },
  qrHint: { fontFamily: fonts.bold, fontSize: 12, color: '#041E16', textAlign: 'center' },
  qrUrl: { fontFamily: fonts.semiBold, fontSize: 11, color: '#0B4F3B' },
  actionsStack: { gap: spacing.sm },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: 13,
    paddingHorizontal: spacing.md,
  },
  secondaryBtnText: { fontFamily: fonts.bold, fontSize: 13.5 },
});
