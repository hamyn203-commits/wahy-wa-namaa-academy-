import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { MessageSquare, Send, Star, X } from 'lucide-react-native';
import { useI18n } from '../src/i18n/I18nProvider';
import { useTheme } from '../src/context/ThemeContext';
import { api } from '../src/lib/api';
import { resolveTeacherReviewSummary, ReviewCategoryAverages } from '../src/lib/contracts';
import { formatShortDate } from '../src/lib/formatters';
import { TeacherReviewItem } from '../src/types/teacher';
import { IslamicHero } from '../src/components/IslamicHero';
import { PrimaryButton } from '../src/components/PrimaryButton';
import { SkeletonCard } from '../src/components/SkeletonCard';
import { StateView } from '../src/components/StateView';
import { colors, fonts, radius, shadows, spacing } from '../src/theme/tokens';

type RatingFilter = 'all' | '5' | '4' | 'low';

export default function TeacherReviewsScreen() {
  const router = useRouter();
  const { locale, isRTL, t } = useI18n();
  const { palette } = useTheme();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [average, setAverage] = useState(0);
  const [total, setTotal] = useState(0);
  const [reviews, setReviews] = useState<TeacherReviewItem[]>([]);
  const [breakdown, setBreakdown] = useState<Record<number, number>>({ 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 });
  const [categoryAvgs, setCategoryAvgs] = useState<ReviewCategoryAverages>({
    teaching: 0,
    patience: 0,
    communication: 0,
    punctuality: 0,
  });
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');

  // Teacher Reply Modal
  const [replyTarget, setReplyTarget] = useState<TeacherReviewItem | null>(null);
  const [replyText, setReplyText] = useState('');
  const [savingReply, setSavingReply] = useState(false);

  const loadReviews = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await api.get<{
        reviews?: TeacherReviewItem[];
        averageRating?: number;
        totalReviews?: number;
        ratingBreakdown?: Record<string, number> | null;
        categoryAverages?: Partial<ReviewCategoryAverages> | null;
      }>('/api/teachers/dashboard/reviews', { auth: true });
      const summary = resolveTeacherReviewSummary(res);
      setReviews(res.reviews || []);
      setAverage(summary.averageRating);
      setTotal(summary.totalReviews);
      setBreakdown(summary.ratingBreakdown);
      setCategoryAvgs(summary.categoryAverages);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [t.common.errorGeneric]);

  useEffect(() => {
    void loadReviews(false);
  }, [loadReviews]);

  const filteredReviews = useMemo(() => {
    if (ratingFilter === 'all') return reviews;
    if (ratingFilter === '5') return reviews.filter((r) => Math.round(r.rating) === 5);
    if (ratingFilter === '4') return reviews.filter((r) => Math.round(r.rating) === 4);
    return reviews.filter((r) => Math.round(r.rating) <= 3);
  }, [ratingFilter, reviews]);

  const submitReply = async () => {
    if (!replyTarget || savingReply) return;
    const clean = replyText.trim();
    if (!clean) {
      Alert.alert(t.common.errorTitle, ar ? 'اكتب ردك أولاً.' : 'Write a reply first.');
      return;
    }
    setSavingReply(true);
    try {
      const res = await api.post<{ review?: TeacherReviewItem }>(
        `/api/teachers/dashboard/reviews/${encodeURIComponent(replyTarget._id)}/reply`,
        { text: clean },
        { auth: true }
      );
      if (res?.review) {
        setReviews((prev) => prev.map((r) => (r._id === replyTarget._id ? { ...r, teacherReply: res.review!.teacherReply } : r)));
      }
      setReplyTarget(null);
      setReplyText('');
    } catch (err) {
      Alert.alert(t.common.errorTitle, err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setSavingReply(false);
    }
  };

  const renderReview = useCallback(
    ({ item }: { item: TeacherReviewItem }) => {
      const displayName = item.isAnonymous
        ? ar ? 'طالب مجهول' : 'Anonymous Student'
        : item.student?.name || t.common.studentFallback;

      return (
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
            <Text style={[styles.studentName, { color: palette.text }]}>{displayName}</Text>
            <View style={[styles.starRow, { backgroundColor: palette.goldSoft }]}>
              <Star size={14} color={palette.gold} fill={palette.gold} />
              <Text style={[styles.ratingVal, { color: palette.gold }]}>{Number(item.rating || 0).toFixed(1)}</Text>
            </View>
          </View>
          {item.comment ? (
            <Text style={[styles.comment, { textAlign: align, color: palette.textSecondary }]}>{item.comment}</Text>
          ) : null}

          {item.categories && Object.values(item.categories).some((v) => Number(v) > 0) ? (
            <View style={[styles.catRow, { flexDirection: rowDir }]}>
              {item.categories.teaching ? (
                <Text style={[styles.catBadge, { backgroundColor: palette.surfaceAlt, color: palette.textSecondary }]}>
                  {ar ? `التدريس ${item.categories.teaching}/5` : `Teaching ${item.categories.teaching}/5`}
                </Text>
              ) : null}
              {item.categories.patience ? (
                <Text style={[styles.catBadge, { backgroundColor: palette.surfaceAlt, color: palette.textSecondary }]}>
                  {ar ? `الصبر ${item.categories.patience}/5` : `Patience ${item.categories.patience}/5`}
                </Text>
              ) : null}
              {item.categories.communication ? (
                <Text style={[styles.catBadge, { backgroundColor: palette.surfaceAlt, color: palette.textSecondary }]}>
                  {ar ? `التواصل ${item.categories.communication}/5` : `Comm ${item.categories.communication}/5`}
                </Text>
              ) : null}
              {item.categories.punctuality ? (
                <Text style={[styles.catBadge, { backgroundColor: palette.surfaceAlt, color: palette.textSecondary }]}>
                  {ar ? `الالتزام ${item.categories.punctuality}/5` : `Punctuality ${item.categories.punctuality}/5`}
                </Text>
              ) : null}
            </View>
          ) : null}

          {item.teacherReply?.text ? (
            <View style={[styles.replyBox, { backgroundColor: palette.emeraldSoft, borderColor: palette.border }]}>
              <Text style={[styles.replyHeading, { textAlign: align, color: palette.emerald }]}>
                {ar ? 'ردّك الرسمي:' : 'Your Reply:'}
              </Text>
              <Text style={[styles.comment, { textAlign: align, color: palette.text }]}>
                {item.teacherReply.text}
              </Text>
            </View>
          ) : null}

          <View style={[styles.rowBetween, { flexDirection: rowDir, marginTop: 4 }]}>
            <Text style={[styles.dateText, { color: palette.textTertiary }]}>
              {formatShortDate(item.createdAt, locale)}
            </Text>
            <Pressable
              onPress={() => {
                setReplyTarget(item);
                setReplyText(item.teacherReply?.text || '');
              }}
              style={[styles.replyBtn, { flexDirection: rowDir, backgroundColor: palette.emeraldSoft }]}
            >
              <MessageSquare size={12} color={palette.emerald} />
              <Text style={[styles.replyBtnText, { color: palette.emerald }]}>
                {item.teacherReply?.text
                  ? (ar ? 'تعديل الرد' : 'Edit Reply')
                  : (ar ? 'رد شكر' : 'Reply')}
              </Text>
            </Pressable>
          </View>
        </View>
      );
    },
    [align, ar, locale, palette, rowDir, t.common.studentFallback]
  );

  const hasCatData = Object.values(categoryAvgs).some((v) => v > 0);
  const breakdownTotal = [5, 4, 3, 2, 1].reduce((sum, star) => sum + (breakdown[star] || 0), 0);
  // Bars use the all-time denominator (server total), never just the paged list.
  const maxStarCount = Math.max(1, total, breakdownTotal);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.bg }]} edges={['top', 'bottom']}>
      <IslamicHero
        title={t.reviews.title}
        subtitle={t.reviews.subtitle}
        isRTL={isRTL}
        onBack={() => router.back()}
        compact
      />

      {loading ? (
        <View style={styles.pad}>
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </View>
      ) : error ? (
        <View style={styles.pad}>
          <StateView
            mode="error"
            title={t.common.errorTitle}
            description={error}
            actionLabel={t.common.retry}
            onAction={() => void loadReviews(false)}
          />
        </View>
      ) : (
        <FlatList
          data={filteredReviews}
          keyExtractor={(item) => item._id}
          renderItem={renderReview}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => void loadReviews(true)} tintColor={palette.emerald} />
          }
          ListHeaderComponent={
            <View style={{ gap: spacing.md }}>
              <View style={styles.summaryCard}>
                <Star size={30} color={colors.gold} fill={colors.gold} />
                <Text style={styles.bigAvg}>{average.toFixed(1)} / 5.0</Text>
                <Text style={styles.totalLabel}>{total} {t.reviews.totalReviews}</Text>

                {/* 5★–1★ Distribution Bars */}
                <View style={styles.distWrap}>
                  {[5, 4, 3, 2, 1].map((star) => {
                    const cnt = breakdown[star] || 0;
                    const pct = Math.round((cnt / maxStarCount) * 100);
                    return (
                      <View key={star} style={[styles.distRow, { flexDirection: rowDir }]}>
                        <Text style={styles.distLabel}>{star}★</Text>
                        <View style={styles.distTrack}>
                          <View style={[styles.distFill, { width: `${pct}%` }]} />
                        </View>
                        <Text style={styles.distCount}>{cnt}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* Category Sub-Rating Averages */}
              {hasCatData ? (
                <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <Text style={[styles.studentName, { textAlign: align, color: palette.text }]}>
                    {ar ? 'متوسط معايير التقييم الأربعة' : 'Category Sub-Ratings'}
                  </Text>
                  <View style={[styles.catGrid, { flexDirection: rowDir }]}>
                    {(
                      [
                        { key: 'teaching', ar: 'التدريس', en: 'Teaching', val: categoryAvgs.teaching },
                        { key: 'patience', ar: 'الصبر', en: 'Patience', val: categoryAvgs.patience },
                        { key: 'communication', ar: 'التواصل', en: 'Comm.', val: categoryAvgs.communication },
                        { key: 'punctuality', ar: 'الالتزام', en: 'Punctuality', val: categoryAvgs.punctuality },
                      ] as const
                    ).map((c) => (
                      <View
                        key={c.key}
                        style={[styles.catTile, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                      >
                        <Text style={{ fontSize: 15, fontFamily: fonts.extraBold, color: palette.emerald }}>
                          {c.val > 0 ? c.val.toFixed(1) : '—'}
                        </Text>
                        <Text style={{ fontSize: 11, fontFamily: fonts.bold, color: palette.textSecondary }}>
                          {ar ? c.ar : c.en}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}

              {/* Rating Filter Chips */}
              <View style={[styles.filterRow, { flexDirection: rowDir }]}>
                {(
                  [
                    { key: 'all', ar: 'الكل', en: 'All' },
                    { key: '5', ar: '5★', en: '5★' },
                    { key: '4', ar: '4★', en: '4★' },
                    { key: 'low', ar: '3★ فأقل', en: '≤3★' },
                  ] as const
                ).map((f) => {
                  const active = ratingFilter === f.key;
                  return (
                    <Pressable
                      key={f.key}
                      onPress={() => setRatingFilter(f.key)}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? colors.emerald : palette.surface,
                          borderColor: active ? colors.emerald : palette.border,
                        },
                      ]}
                    >
                      <Text style={{ fontSize: 12, fontFamily: fonts.bold, color: active ? colors.white : palette.textSecondary }}>
                        {ar ? f.ar : f.en}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          }
          ListEmptyComponent={<StateView mode="empty" title={t.reviews.empty} />}
        />
      )}

      {/* Teacher Reply Modal */}
      <Modal visible={Boolean(replyTarget)} transparent animationType="slide" onRequestClose={() => setReplyTarget(null)}>
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface }]}>
            <View style={[styles.rowBetween, { flexDirection: rowDir }]}>
              <Text style={[styles.studentName, { color: palette.text }]}>
                {ar ? 'الرد على تقييم الطالب' : 'Reply to Student Review'}
              </Text>
              <Pressable onPress={() => setReplyTarget(null)} style={styles.closeBtn}>
                <X size={20} color={palette.textSecondary} />
              </Pressable>
            </View>
            <TextInput
              style={[
                styles.replyInput,
                { textAlign: align, backgroundColor: palette.surfaceAlt, borderColor: palette.border, color: palette.text },
              ]}
              value={replyText}
              onChangeText={setReplyText}
              placeholder={ar ? 'جزاكم الله خيراً على ثقتكم الكريمة...' : 'Thank you for your kind feedback...'}
              placeholderTextColor={palette.textTertiary}
              multiline
              maxLength={500}
            />
            <PrimaryButton
              label={ar ? 'حفظ ونشر الرد' : 'Post Reply'}
              loading={savingReply}
              onPress={() => void submitReply()}
              icon={<Send size={15} color={colors.textInverse} />}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  pad: { padding: spacing.lg, gap: spacing.md },
  listContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  summaryCard: {
    backgroundColor: colors.emeraldDeep,
    borderRadius: radius.xl,
    padding: spacing.xl,
    alignItems: 'center',
    gap: 6,
    ...shadows.elevated,
  },
  bigAvg: { color: colors.goldBright, fontSize: 28, fontFamily: fonts.extraBold },
  totalLabel: { color: colors.mint, fontSize: 13, fontFamily: fonts.semiBold },
  distWrap: { width: '100%', gap: 4, marginTop: spacing.sm },
  distRow: { alignItems: 'center', gap: 8 },
  distLabel: { width: 28, color: colors.goldBright, fontSize: 11, fontFamily: fonts.bold, textAlign: 'center' },
  distTrack: { flex: 1, height: 7, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.14)', overflow: 'hidden' },
  distFill: { height: '100%', backgroundColor: colors.goldBright, borderRadius: radius.pill },
  distCount: { width: 26, color: colors.mint, fontSize: 11, fontFamily: fonts.bold, textAlign: 'center' },
  catGrid: { flexWrap: 'wrap', gap: spacing.sm, marginTop: 4 },
  catTile: {
    flex: 1,
    minWidth: '21%',
    borderRadius: radius.md,
    borderWidth: 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    gap: 2,
  },
  filterRow: { gap: spacing.xs, flexWrap: 'wrap' },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.xs,
    ...shadows.card,
  },
  rowBetween: { alignItems: 'center', justifyContent: 'space-between' },
  studentName: { fontSize: 15, fontFamily: fonts.extraBold },
  starRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  ratingVal: { fontSize: 12, fontFamily: fonts.extraBold },
  comment: { fontSize: 13, fontFamily: fonts.regular, lineHeight: 21 },
  catRow: { flexWrap: 'wrap', gap: 5, marginTop: 2 },
  catBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    fontSize: 11,
    fontFamily: fonts.bold,
  },
  replyBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 2,
    marginTop: 4,
  },
  replyHeading: { fontSize: 11, fontFamily: fonts.extraBold },
  replyBtn: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  replyBtnText: { fontSize: 11, fontFamily: fonts.bold },
  dateText: { fontSize: 11, fontFamily: fonts.medium },
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.6)', justifyContent: 'flex-end' },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.xl,
    gap: spacing.md,
  },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  replyInput: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    minHeight: 96,
    textAlignVertical: 'top',
    fontSize: 14,
    fontFamily: fonts.medium,
  },
});
