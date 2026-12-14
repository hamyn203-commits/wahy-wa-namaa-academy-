import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { RefreshCw, ShieldCheck, UserRound, Users, X } from 'lucide-react-native';
import { colors, fonts, radius, spacing, TOUCH_MIN } from '../theme/tokens';

interface Props {
  visible: boolean;
  locale: 'ar' | 'en';
  isRTL: boolean;
  onClose: () => void;
  onReturnToParent: () => Promise<void> | void;
  onSwitchChild: () => Promise<void> | void;
}

const makeProblem = () => ({
  a: Math.floor(Math.random() * 14) + 12,
  b: Math.floor(Math.random() * 11) + 7,
});

export function KidParentGateModal({ visible, locale, isRTL, onClose, onReturnToParent, onSwitchChild }: Props) {
  const isAr = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [problem, setProblem] = useState(makeProblem);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [busyAction, setBusyAction] = useState<'parent' | 'child' | null>(null);

  useEffect(() => {
    if (visible) {
      setProblem(makeProblem());
      setAnswer('');
      setError('');
      setUnlocked(false);
      setBusyAction(null);
    }
  }, [visible]);

  const refreshProblem = () => {
    setProblem(makeProblem());
    setAnswer('');
    setError('');
  };

  const verifyAnswer = () => {
    if (Number.parseInt(answer.trim(), 10) === problem.a + problem.b) {
      setError('');
      setUnlocked(true);
      return;
    }
    setError(isAr ? 'الإجابة غير صحيحة، حاول مرة أخرى.' : 'Incorrect answer, please try again.');
    setAnswer('');
  };

  const runAction = async (kind: 'parent' | 'child') => {
    if (busyAction) return;
    setBusyAction(kind);
    try {
      if (kind === 'parent') await onReturnToParent();
      else await onSwitchChild();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.card}>
          <View style={[styles.header, { flexDirection: rowDir }]}>
            <View style={[styles.headTitleWrap, { flexDirection: rowDir }]}>
              <ShieldCheck size={20} color={colors.emerald} />
              <Text style={[styles.title, { textAlign: align }]}>{isAr ? 'بوابة ولي الأمر' : 'Parent Gate'}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel={isAr ? 'إغلاق' : 'Close'}>
              <X size={18} color={colors.textSecondary} />
            </Pressable>
          </View>

          {!unlocked ? (
            <>
              <Text style={[styles.desc, { textAlign: align }]}>
                {isAr ? 'أجب عن المسألة التالية للتأكد من وجود ولي الأمر قبل تبديل الحساب:' : 'Solve this check to confirm a parent is switching accounts:'}
              </Text>
              <View style={[styles.problemRow, { flexDirection: rowDir }]}>
                <Text style={styles.problemText}>{problem.a} + {problem.b} = ?</Text>
                <Pressable onPress={refreshProblem} style={styles.refreshBtn} accessibilityRole="button" accessibilityLabel={isAr ? 'مسألة جديدة' : 'New question'}>
                  <RefreshCw size={15} color={colors.emeraldDark} />
                  <Text style={styles.refreshText}>{isAr ? 'تبديل' : 'New'}</Text>
                </Pressable>
              </View>
              <TextInput
                value={answer}
                onChangeText={(txt) => {
                  setAnswer(txt.replace(/\D/g, '').slice(0, 3));
                  if (error) setError('');
                }}
                placeholder={isAr ? 'اكتب الناتج' : 'Enter total'}
                placeholderTextColor={colors.textTertiary}
                keyboardType="number-pad"
                maxLength={3}
                style={styles.input}
                onSubmitEditing={verifyAnswer}
              />
              {error ? <Text style={styles.errText}>{error}</Text> : null}
              <Pressable onPress={verifyAnswer} style={styles.primaryBtn} accessibilityRole="button">
                <Text style={styles.primaryText}>{isAr ? 'تأكيد' : 'Verify'}</Text>
              </Pressable>
            </>
          ) : (
            <View style={styles.actionsWrap}>
              <Text style={[styles.desc, { textAlign: align }]}>
                {isAr ? 'تم التحقق. اختر الإجراء المطلوب:' : 'Verified. Choose what to do next:'}
              </Text>
              <Pressable
                disabled={Boolean(busyAction)}
                onPress={() => void runAction('parent')}
                style={[styles.primaryBtn, { flexDirection: rowDir }, Boolean(busyAction) && styles.disabled]}
                accessibilityRole="button"
              >
                {busyAction === 'parent' ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <>
                    <UserRound size={17} color={colors.white} />
                    <Text style={styles.primaryText}>{isAr ? 'العودة لحساب ولي الأمر' : 'Return to Parent Account'}</Text>
                  </>
                )}
              </Pressable>
              <Pressable
                disabled={Boolean(busyAction)}
                onPress={() => void runAction('child')}
                style={[styles.secondaryBtn, { flexDirection: rowDir }, Boolean(busyAction) && styles.disabled]}
                accessibilityRole="button"
              >
                {busyAction === 'child' ? (
                  <ActivityIndicator size="small" color={colors.emeraldDark} />
                ) : (
                  <>
                    <Users size={17} color={colors.emeraldDark} />
                    <Text style={styles.secondaryText}>{isAr ? 'تبديل إلى طفل آخر' : 'Switch to Another Child'}</Text>
                  </>
                )}
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.65)', justifyContent: 'center', padding: spacing.lg },
  card: { backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.xl, gap: spacing.md },
  header: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  headTitleWrap: { alignItems: 'center', gap: 8, flex: 1 },
  title: { fontSize: 17, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  closeBtn: { width: TOUCH_MIN, height: TOUCH_MIN, borderRadius: radius.pill, backgroundColor: colors.ivory, alignItems: 'center', justifyContent: 'center' },
  desc: { fontSize: 13, fontFamily: fonts.medium, color: colors.textSecondary, lineHeight: 20 },
  problemRow: { alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.emeraldSoft, borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: 1, borderColor: colors.borderMint },
  problemText: { fontSize: 22, fontFamily: fonts.extraBold, color: colors.emeraldDeep, letterSpacing: 1 },
  refreshBtn: { minHeight: TOUCH_MIN, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.borderMint, flexDirection: 'row', alignItems: 'center', gap: 6 },
  refreshText: { fontSize: 12, fontFamily: fonts.bold, color: colors.emeraldDark },
  input: { minHeight: TOUCH_MIN + 4, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.emerald, backgroundColor: colors.ivory, fontSize: 20, fontFamily: fonts.extraBold, color: colors.emeraldDeep, textAlign: 'center' },
  errText: { fontSize: 12, fontFamily: fonts.bold, color: colors.danger, textAlign: 'center' },
  actionsWrap: { gap: spacing.sm },
  primaryBtn: { minHeight: TOUCH_MIN, borderRadius: radius.md, backgroundColor: colors.emerald, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: spacing.md },
  primaryText: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.white },
  secondaryBtn: { minHeight: TOUCH_MIN, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.emerald, backgroundColor: colors.emeraldSoft, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: spacing.md },
  secondaryText: { fontSize: 14, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  disabled: { opacity: 0.6 },
});
