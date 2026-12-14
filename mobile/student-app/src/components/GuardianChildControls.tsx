import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Check, Copy, Edit3, KeyRound, RefreshCw, Share2, Smartphone } from 'lucide-react-native';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { getGuardianChildId, getGuardianChildName, MOBILE_AVATAR_EMOJI_MAP } from '../lib/childHelpers';
import { saveTabletChild } from '../lib/savedTabletChildren';
import { colors, fonts, radius, spacing, TOUCH_MIN } from '../theme/tokens';
import { GuardianChildSummary } from '../types/academy';

interface Props {
  child: GuardianChildSummary;
  locale: 'ar' | 'en';
  isRTL: boolean;
  onRefreshFamily: () => Promise<void> | void;
}

const AVATAR_KEYS = Object.keys(MOBILE_AVATAR_EMOJI_MAP);

function isWeakPinLocal(pin: string): boolean {
  if (!/^\d{4,6}$/.test(pin) || new Set(pin.split('')).size === 1) return true;
  const d = pin.split('').map(Number);
  return d.every((v, i) => i === 0 || v === d[i - 1] + 1) || d.every((v, i) => i === 0 || v === d[i - 1] - 1);
}

function generateSafePin(): string {
  for (let i = 0; i < 30; i += 1) {
    const candidate = String(Math.floor(1000 + Math.random() * 9000));
    if (!isWeakPinLocal(candidate)) return candidate;
  }
  return '4829';
}

function extractQrToken(res: { qrToken?: string; qrLoginPath?: string | null; qrLoginUrl?: string | null }): string {
  if (res.qrToken && res.qrToken.trim()) return res.qrToken.trim();
  const pathStr = String(res.qrLoginPath || res.qrLoginUrl || '');
  const match = pathStr.match(/[?&]qr=([^&]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export function GuardianChildControls({ child, locale, isRTL, onRefreshFamily }: Props) {
  const router = useRouter();
  const { childQrLogin } = useAuth();
  const isAr = locale === 'ar';
  const childId = getGuardianChildId(child);
  const childName = getGuardianChildName(child, isAr ? 'الطفل' : 'Child');
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [pinInput, setPinInput] = useState('');
  const [issuedCode, setIssuedCode] = useState(child.childLoginCode || '');
  const [issuedPin, setIssuedPin] = useState<string | null>(null);
  const [savingAccess, setSavingAccess] = useState(false);
  const [copied, setCopied] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [handingOver, setHandingOver] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState(childName);
  const [editAge, setEditAge] = useState(child.age != null ? String(child.age) : '');
  const [editAvatar, setEditAvatar] = useState(child.avatarPreset || 'star');
  const [savingProfile, setSavingProfile] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);

  useEffect(() => {
    setPinInput('');
    setIssuedPin(null);
    setCopied(false);
    setEditOpen(false);
    setHandoverOpen(false);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [childId]);

  useEffect(() => {
    setIssuedCode(child.childLoginCode || '');
    setEditName(child.name || child.student?.name || '');
    setEditAge(child.age != null ? String(child.age) : '');
    setEditAvatar(child.avatarPreset || 'star');
  }, [child.childLoginCode, child.name, child.student?.name, child.age, child.avatarPreset]);

  const activeCode = issuedCode || child.childLoginCode || '';

  const shareText = () =>
    (isAr
      ? [
          `بطاقة دخول ${childName} — أكاديمية وَحْيٌ وَنَمَاء`,
          activeCode ? `كود الدخول: ${activeCode}` : '',
          issuedPin ? `الرمز السري (PIN): ${issuedPin}` : '',
          'للدخول من «دخول الأبناء» بدون بريد أو هاتف.',
        ]
      : [
          `${childName}'s Login Card — Wahy Wa Namaa Academy`,
          activeCode ? `Login Code: ${activeCode}` : '',
          issuedPin ? `PIN: ${issuedPin}` : '',
          'Use under "Children sign-in" — no email or phone needed.',
        ]
    ).filter(Boolean).join('\n');

  const handleSavePin = async () => {
    if (!childId || savingAccess) return;
    const cleanPin = pinInput.trim();
    if (cleanPin && isWeakPinLocal(cleanPin)) {
      Alert.alert(
        isAr ? 'رمز سري ضعيف' : 'Weak PIN',
        isAr ? 'اختر 4–6 أرقام غير متكررة أو متتابعة (تجنب 1234 أو 0000).' : 'Use 4–6 non-repeated, non-sequential digits (avoid 1234/0000).'
      );
      return;
    }
    setSavingAccess(true);
    try {
      const res = await api.post<{ childLoginCode?: string; pin?: string | null }>(
        `/api/guardian/children/${encodeURIComponent(childId)}/kid-access`,
        { ...(cleanPin ? { pin: cleanPin } : {}), createQr: false },
        { auth: true }
      );
      setIssuedCode(res.childLoginCode || activeCode);
      setIssuedPin(res.pin || cleanPin || null);
      setPinInput('');
      Alert.alert(isAr ? 'تم التحديث' : 'Updated', isAr ? 'تم حفظ بيانات دخول تابلت الطفل.' : 'Child tablet login saved.');
      await onRefreshFamily();
    } catch (err) {
      Alert.alert(isAr ? 'تعذر الحفظ' : 'Save failed', err instanceof Error ? err.message : (isAr ? 'حاول مجدداً' : 'Try again'));
    } finally {
      setSavingAccess(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!childId || savingProfile) return;
    const cleanName = editName.trim();
    const numAge = Number(editAge);
    if (cleanName.length < 2 || !Number.isInteger(numAge) || numAge < 4 || numAge > 17) {
      Alert.alert(
        isAr ? 'تحقق من البيانات' : 'Invalid details',
        isAr ? 'أدخل اسماً صحيحاً وعمراً بين 4 و 17 سنة.' : 'Enter a valid name and age between 4 and 17.'
      );
      return;
    }
    setSavingProfile(true);
    try {
      await api.patch(
        `/api/guardian/children/${encodeURIComponent(childId)}`,
        { name: cleanName, age: numAge, avatarPreset: editAvatar },
        { auth: true }
      );
      setEditOpen(false);
      Alert.alert(isAr ? 'تم الحفظ' : 'Saved', isAr ? 'تم تحديث بيانات الطفل بنجاح.' : 'Child profile updated.');
      await onRefreshFamily();
    } catch (err) {
      Alert.alert(isAr ? 'تعذر التحديث' : 'Update failed', err instanceof Error ? err.message : (isAr ? 'حاول مجدداً' : 'Try again'));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleConfirmHandover = async () => {
    if (!childId || handingOver) return;
    setHandingOver(true);
    try {
      const res = await api.post<{
        childLoginCode?: string;
        qrToken?: string;
        qrLoginPath?: string | null;
        qrLoginUrl?: string | null;
      }>(`/api/guardian/children/${encodeURIComponent(childId)}/kid-access`, { createQr: true }, { auth: true });
      const qrToken = extractQrToken(res);
      if (!qrToken) {
        throw new Error(isAr ? 'تعذر توليد رمز الدخول الفوري للطفل.' : 'Could not issue instant child login token.');
      }
      const loggedUser = await childQrLogin(qrToken);
      const codeToSave = res.childLoginCode || activeCode;
      if (codeToSave) {
        await saveTabletChild({
          code: codeToSave,
          name: loggedUser?.name || childName,
          avatarPreset: loggedUser?.avatarPreset || child.avatarPreset || '',
        });
      }
      setHandoverOpen(false);
      router.replace('/(tabs)');
    } catch (err) {
      Alert.alert(isAr ? 'تعذر فتح المساحة' : 'Handover failed', err instanceof Error ? err.message : (isAr ? 'حاول مجدداً' : 'Try again'));
    } finally {
      setHandingOver(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.section}>
        <View style={[styles.row, { flexDirection: rowDir }]}>
          <KeyRound size={15} color={colors.emeraldDark} />
          <Text style={styles.title}>{isAr ? 'دخول تابلت الطفل والرمز السري' : 'Child Tablet Login & PIN'}</Text>
        </View>

        {activeCode ? (
          <View style={styles.codeBox}>
            <Text style={styles.codeValue}>{activeCode}{issuedPin ? `  •  PIN: ${issuedPin}` : ''}</Text>
            <View style={[styles.btnRow, { flexDirection: rowDir }]}>
              <Pressable
                onPress={() => {
                  void Clipboard.setStringAsync(shareText());
                  setCopied(true);
                  if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
                  copiedTimerRef.current = setTimeout(() => {
                    copiedTimerRef.current = null;
                    setCopied(false);
                  }, 1800);
                }}
                style={styles.outlineBtn}
              >
                {copied ? <Check size={14} color={colors.emerald} /> : <Copy size={14} color={colors.emeraldDark} />}
                <Text style={styles.outlineText}>{copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ' : 'Copy')}</Text>
              </Pressable>
              <Pressable onPress={() => void Share.share({ message: shareText() }).catch(() => {})} style={styles.outlineBtn}>
                <Share2 size={14} color={colors.emeraldDark} />
                <Text style={styles.outlineText}>{isAr ? 'مشاركة' : 'Share'}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <View style={[styles.pinRow, { flexDirection: rowDir }]}>
          <TextInput
            value={pinInput}
            onChangeText={(txt) => setPinInput(txt.replace(/\D/g, '').slice(0, 6))}
            placeholder={isAr ? 'رمز سري (4–6 أرقام)' : 'New PIN (4–6 digits)'}
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            maxLength={6}
            style={[styles.input, { flex: 1, textAlign: align }]}
          />
          <Pressable onPress={() => setPinInput(generateSafePin())} style={styles.randomBtn} accessibilityRole="button">
            <RefreshCw size={14} color={colors.emeraldDark} />
            <Text style={styles.randomText}>{isAr ? 'رقم آمن' : 'Safe PIN'}</Text>
          </Pressable>
        </View>

        <Pressable onPress={() => void handleSavePin()} disabled={savingAccess} style={[styles.primaryBtn, savingAccess && styles.disabled]}>
          <Text style={styles.primaryText}>
            {savingAccess ? (isAr ? 'جاري الحفظ…' : 'Saving…') : (isAr ? 'حفظ / إعادة تعيين الرمز السري (PIN)' : 'Save / Reset PIN')}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setHandoverOpen(true)}
          style={[styles.handoverBtn, { flexDirection: rowDir }]}
          accessibilityRole="button"
        >
          <Smartphone size={15} color={colors.emeraldDeep} />
          <Text style={styles.handoverText}>
            {isAr ? `افتح مساحة ${childName} على هذا الهاتف الآن` : `Open ${childName}'s space on this phone now`}
          </Text>
        </Pressable>
      </View>

      <View style={styles.section}>
        <Pressable onPress={() => setEditOpen((v) => !v)} style={[styles.outlineBtn, { flexDirection: rowDir }]}>
          <Edit3 size={14} color={colors.emeraldDark} />
          <Text style={styles.outlineText}>
            {editOpen ? (isAr ? 'إغلاق تعديل الطفل' : 'Close Editor') : (isAr ? 'تعديل اسم وعمر وصورة الطفل' : 'Edit Child Profile')}
          </Text>
        </Pressable>

        {editOpen ? (
          <View style={styles.editForm}>
            <TextInput value={editName} onChangeText={setEditName} placeholder={isAr ? 'اسم الطفل' : 'Name'} placeholderTextColor={colors.textTertiary} style={[styles.input, { textAlign: align }]} />
            <TextInput value={editAge} onChangeText={(t) => setEditAge(t.replace(/\D/g, '').slice(0, 2))} placeholder={isAr ? 'العمر (4–17)' : 'Age (4–17)'} placeholderTextColor={colors.textTertiary} keyboardType="number-pad" maxLength={2} style={[styles.input, { textAlign: align }]} />
            <View style={[styles.avatarGrid, { flexDirection: rowDir }]}>
              {AVATAR_KEYS.map((key) => (
                <Pressable key={key} onPress={() => setEditAvatar(key)} style={[styles.avatarChip, editAvatar === key && styles.avatarActive]}>
                  <Text style={styles.avatarEmoji}>{MOBILE_AVATAR_EMOJI_MAP[key]}</Text>
                </Pressable>
              ))}
            </View>
            <Pressable onPress={() => void handleSaveProfile()} disabled={savingProfile} style={[styles.primaryBtn, savingProfile && styles.disabled]}>
              <Text style={styles.primaryText}>{savingProfile ? (isAr ? 'جاري التحديث…' : 'Updating…') : (isAr ? 'حفظ تعديلات الطفل' : 'Save Profile')}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <Modal visible={handoverOpen} transparent animationType="fade" onRequestClose={() => !handingOver && setHandoverOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={[styles.modalTitle, { textAlign: align }]}>
              {isAr ? `فتح مساحة ${childName} على هذا الهاتف` : `Open ${childName}'s space on this phone`}
            </Text>
            <Text style={[styles.modalDesc, { textAlign: align }]}>
              {isAr
                ? 'سيتم تبديل الجلسة الحالية إلى حساب الطفل مباشرة بدون إدخال رمز سري. يمكنك العودة لحساب ولي الأمر في أي وقت عبر «بوابة ولي الأمر» في ملف الطفل.'
                : 'This switches the app directly to your child’s space without typing a PIN. You can return to the parent account anytime via the Parent Gate in Profile.'}
            </Text>
            <View style={[styles.btnRow, { flexDirection: rowDir }]}>
              <Pressable disabled={handingOver} onPress={() => setHandoverOpen(false)} style={styles.outlineBtn} accessibilityRole="button">
                <Text style={styles.outlineText}>{isAr ? 'إلغاء' : 'Cancel'}</Text>
              </Pressable>
              <Pressable disabled={handingOver} onPress={() => void handleConfirmHandover()} style={[styles.primaryBtn, { flex: 1 }, handingOver && styles.disabled]} accessibilityRole="button">
                {handingOver ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={styles.primaryText}>{isAr ? 'نعم، افتح الآن' : 'Yes, open now'}</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm, marginTop: 4 },
  section: { paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.borderSoft, gap: 8 },
  row: { alignItems: 'center', gap: 6 },
  title: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  codeBox: { backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderMint, padding: spacing.sm, gap: 8 },
  codeValue: { fontSize: 15, fontFamily: fonts.extraBold, color: colors.emeraldDark, textAlign: 'center', letterSpacing: 1 },
  btnRow: { gap: spacing.xs },
  pinRow: { gap: spacing.xs, alignItems: 'center' },
  input: { minHeight: TOUCH_MIN, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.white, paddingHorizontal: spacing.md, fontSize: 13, fontFamily: fonts.bold, color: colors.textPrimary },
  randomBtn: { minHeight: TOUCH_MIN, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.gold, backgroundColor: colors.goldSoft, flexDirection: 'row', alignItems: 'center', gap: 5 },
  randomText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  primaryBtn: { minHeight: TOUCH_MIN, borderRadius: radius.md, backgroundColor: colors.emerald, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  primaryText: { fontSize: 13, fontFamily: fonts.bold, color: colors.white },
  outlineBtn: { flex: 1, minHeight: TOUCH_MIN, borderRadius: radius.md, borderWidth: 1, borderColor: colors.emerald, backgroundColor: colors.white, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.sm },
  outlineText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  editForm: { gap: 8, marginTop: 4 },
  avatarGrid: { flexWrap: 'wrap', gap: 6 },
  avatarChip: { width: TOUCH_MIN, height: TOUCH_MIN, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  avatarActive: { borderColor: colors.emerald, backgroundColor: colors.emeraldSoft, borderWidth: 2 },
  avatarEmoji: { fontSize: 20 },
  handoverBtn: { minHeight: TOUCH_MIN, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.gold, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.md },
  handoverText: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emeraldDeep, flexShrink: 1, textAlign: 'center' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.65)', justifyContent: 'center', padding: spacing.lg },
  modalCard: { backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.xl, gap: spacing.md },
  modalTitle: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  modalDesc: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary, lineHeight: 20 },
  disabled: { opacity: 0.6 },
});
