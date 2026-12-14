import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../context/ThemeContext';
import { colors, fonts, radius, spacing } from '../theme/tokens';

export interface LiveRosterStudent {
  userId: string;
  name: string;
}

interface LiveRosterModerationModalProps {
  visible: boolean;
  roster: LiveRosterStudent[];
  waitingQueue: Array<{ studentId: string; studentName: string }>;
  activeReciterId?: string;
  activeReciterName?: string;
  timerPaused?: boolean;
  mutedStudentIds: string[];
  removedStudentIds: string[];
  onClose: () => void;
  onStartReciter: (studentId: string, studentName: string) => Promise<void> | void;
  onEndRecitation: () => Promise<void> | void;
  onToggleTurnPause: () => Promise<void> | void;
  onExtendTurn60s: () => Promise<void> | void;
  onToggleMuteStudent: (studentId: string, studentName: string, nextMuted: boolean) => Promise<void> | void;
  onToggleRemoveStudent: (studentId: string, studentName: string, restore: boolean) => Promise<void> | void;
}

export function LiveRosterModerationModal({
  visible,
  roster,
  waitingQueue,
  activeReciterId,
  activeReciterName,
  timerPaused,
  mutedStudentIds,
  removedStudentIds,
  onClose,
  onStartReciter,
  onEndRecitation,
  onToggleTurnPause,
  onExtendTurn60s,
  onToggleMuteStudent,
  onToggleRemoveStudent,
}: LiveRosterModerationModalProps) {
  const { locale, isRTL } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const [busyId, setBusyId] = useState('');

  // Merge roster + waiting queue into a single unique participant list
  const mergedMap = new Map<string, { userId: string; name: string; inQueue: boolean }>();
  for (const q of waitingQueue) {
    if (q.studentId) {
      mergedMap.set(q.studentId, { userId: q.studentId, name: q.studentName, inQueue: true });
    }
  }
  for (const r of roster) {
    if (r.userId && !mergedMap.has(r.userId)) {
      mergedMap.set(r.userId, { userId: r.userId, name: r.name, inQueue: false });
    }
  }
  const participants = Array.from(mergedMap.values());

  const runAction = async (key: string, fn: () => Promise<void> | void) => {
    if (busyId) return;
    setBusyId(key);
    try {
      await fn();
    } finally {
      setBusyId('');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: palette.surface }]}>
          <View style={[styles.header, { flexDirection: rowDir }]}>
            <View style={[styles.titleRow, { flexDirection: rowDir }]}>
              <Users size={18} color={palette.emerald} />
              <Text style={[styles.title, { color: palette.text }]}>
                {ar ? 'إدارة الطلاب ودور التسميع' : 'Students & Reciter Control'}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            {/* Active Reciter Control Card */}
            <View style={[styles.activeBox, { backgroundColor: palette.emeraldSoft, borderColor: palette.border }]}>
              <Text style={[styles.activeLabel, { textAlign: align, color: palette.emerald }]}>
                {activeReciterName
                  ? (ar ? `🎙️ يقرأ الآن: ${activeReciterName}` : `🎙️ Currently Reciting: ${activeReciterName}`)
                  : (ar ? 'لا يوجد قارئ محدد حالياً — اختر طالباً من القائمة أدناه' : 'No active reciter — select a student below')}
              </Text>
              {activeReciterId ? (
                <View style={[styles.turnBtns, { flexDirection: rowDir }]}>
                  <Pressable
                    onPress={() => void runAction('pause', onToggleTurnPause)}
                    style={[styles.turnChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    {timerPaused ? <Play size={13} color={palette.emerald} /> : <Pause size={13} color={palette.emerald} />}
                    <Text style={[styles.turnChipText, { color: palette.text }]}>
                      {timerPaused ? (ar ? 'استئناف' : 'Resume') : (ar ? 'إيقاف مؤقت' : 'Pause')}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void runAction('extend', onExtendTurn60s)}
                    style={[styles.turnChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Plus size={13} color={palette.emerald} />
                    <Text style={[styles.turnChipText, { color: palette.text }]}>
                      {ar ? '+1 دقيقة' : '+1 min'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void runAction('end', onEndRecitation)}
                    style={[styles.turnChip, { backgroundColor: colors.danger, borderColor: colors.danger }]}
                  >
                    <Square size={12} color={colors.white} />
                    <Text style={[styles.turnChipText, { color: colors.white }]}>
                      {ar ? 'إنهاء الدور' : 'End Turn'}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>

            {/* Roster & Per-Student Moderation */}
            {participants.length === 0 ? (
              <Text style={[styles.empty, { color: palette.textSecondary }]}>
                {ar ? 'لم ينضم طلاب للقائمة بعد.' : 'No students in roster yet.'}
              </Text>
            ) : (
              participants.map((p) => {
                const isReciter = Boolean(activeReciterId && activeReciterId === p.userId);
                const isMuted = mutedStudentIds.includes(p.userId);
                const isRemoved = removedStudentIds.includes(p.userId);
                return (
                  <View
                    key={p.userId}
                    style={[
                      styles.studentRow,
                      {
                        flexDirection: rowDir,
                        backgroundColor: isReciter ? palette.emeraldSoft : palette.surfaceAlt,
                        borderColor: isReciter ? colors.emerald : palette.border,
                      },
                    ]}
                  >
                    <View style={styles.flex}>
                      <Text style={[styles.studentName, { textAlign: align, color: palette.text }]} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={[styles.studentMeta, { textAlign: align, color: palette.textSecondary }]}>
                        {isRemoved
                          ? (ar ? 'مُستبعد من الغرفة' : 'Removed')
                          : isReciter
                            ? (ar ? 'صاحب الدور الحالي' : 'Active Reciter')
                            : p.inQueue
                              ? (ar ? 'رافع يده في الطابور' : 'Raised hand in queue')
                              : (ar ? 'مسجّل في الحصة' : 'In roster')}
                        {isMuted ? (ar ? ' • مكتوم' : ' • Muted') : ''}
                      </Text>
                    </View>

                    <View style={[styles.actions, { flexDirection: rowDir }]}>
                      {!isRemoved ? (
                        <Pressable
                          disabled={Boolean(busyId) || isReciter}
                          onPress={() => void runAction(`rec_${p.userId}`, () => onStartReciter(p.userId, p.name))}
                          style={[
                            styles.smallBtn,
                            { backgroundColor: isReciter ? colors.emerald : palette.surface, borderColor: palette.border },
                          ]}
                        >
                          <UserCheck size={14} color={isReciter ? colors.white : palette.emerald} />
                          <Text style={[styles.smallBtnText, { color: isReciter ? colors.white : palette.emerald }]}>
                            {isReciter ? (ar ? 'يقرأ' : 'Active') : (ar ? 'دوره' : 'Pick')}
                          </Text>
                        </Pressable>
                      ) : null}

                      {!isRemoved ? (
                        <Pressable
                          disabled={Boolean(busyId)}
                          onPress={() =>
                            void runAction(`mute_${p.userId}`, () => onToggleMuteStudent(p.userId, p.name, !isMuted))
                          }
                          style={[
                            styles.iconBtn,
                            {
                              backgroundColor: isMuted ? colors.warning : palette.surface,
                              borderColor: isMuted ? colors.warning : palette.border,
                            },
                          ]}
                          accessibilityLabel={isMuted ? (ar ? 'فك الكتم' : 'Unmute') : (ar ? 'كتم الطالب' : 'Mute')}
                        >
                          {isMuted ? (
                            <MicOff size={15} color={colors.white} />
                          ) : (
                            <Mic size={15} color={palette.text} />
                          )}
                        </Pressable>
                      ) : null}

                      <Pressable
                        disabled={Boolean(busyId)}
                        onPress={() => {
                          if (isRemoved) {
                            void runAction(`rem_${p.userId}`, () => onToggleRemoveStudent(p.userId, p.name, true));
                            return;
                          }
                          Alert.alert(
                            ar ? `إخراج ${p.name}؟` : `Remove ${p.name}?`,
                            ar
                              ? 'يمكنك السماح له بالعودة في أي وقت من نفس القائمة.'
                              : 'You can restore them to the classroom at any time from this list.',
                            [
                              { text: ar ? 'إلغاء' : 'Cancel', style: 'cancel' },
                              {
                                text: ar ? 'إخراج' : 'Remove',
                                style: 'destructive',
                                onPress: () =>
                                  void runAction(`rem_${p.userId}`, () => onToggleRemoveStudent(p.userId, p.name, false)),
                              },
                            ]
                          );
                        }}
                        style={[
                          styles.iconBtn,
                          {
                            backgroundColor: isRemoved ? palette.emeraldSoft : palette.surface,
                            borderColor: isRemoved ? colors.emerald : palette.border,
                          },
                        ]}
                        accessibilityLabel={isRemoved ? (ar ? 'إعادة الطالب' : 'Restore') : (ar ? 'إخراج الطالب' : 'Remove')}
                      >
                        {isRemoved ? (
                          <RotateCcw size={15} color={palette.emerald} />
                        ) : (
                          <UserMinus size={15} color={colors.danger} />
                        )}
                      </Pressable>
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.6)', justifyContent: 'flex-end' },
  card: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    maxHeight: '84%',
    gap: spacing.md,
  },
  header: { alignItems: 'center', justifyContent: 'space-between' },
  titleRow: { alignItems: 'center', gap: spacing.xs },
  title: { fontSize: 16, fontFamily: fonts.extraBold },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  body: { gap: spacing.sm, paddingBottom: spacing.xl },
  activeBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  activeLabel: { fontSize: 13, fontFamily: fonts.extraBold },
  turnBtns: { gap: spacing.xs, flexWrap: 'wrap' },
  turnChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  turnChipText: { fontSize: 12, fontFamily: fonts.bold },
  empty: { textAlign: 'center', paddingVertical: spacing.lg, fontSize: 13, fontFamily: fonts.medium },
  studentRow: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  studentName: { fontSize: 14, fontFamily: fonts.bold },
  studentMeta: { fontSize: 11, fontFamily: fonts.medium },
  actions: { alignItems: 'center', gap: 6 },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  smallBtnText: { fontSize: 12, fontFamily: fonts.bold },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
