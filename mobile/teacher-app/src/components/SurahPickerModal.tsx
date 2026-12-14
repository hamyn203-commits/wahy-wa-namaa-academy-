import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BookOpen, Compass, Search, X } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { normalizeArabicSearch, normalizeDigits } from '../lib/contracts';
import { getSurahByPage, JUZ_CATALOG, JuzMeta, SURAHS, SurahMeta } from '../lib/surahs';
import { colors, fonts, radius, spacing } from '../theme/tokens';

interface SurahPickerModalProps {
  visible: boolean;
  isRTL?: boolean;
  initialTab?: 'surahs' | 'juz';
  currentPage?: number;
  onClose: () => void;
  onSelect: (surah: SurahMeta) => void;
  onSelectPage?: (page: number, surah: SurahMeta) => void;
}

export function SurahPickerModal({
  visible,
  isRTL = true,
  initialTab = 'surahs',
  currentPage,
  onClose,
  onSelect,
  onSelectPage,
}: SurahPickerModalProps) {
  const { palette, isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<'surahs' | 'juz'>(initialTab);
  const [query, setQuery] = useState('');
  const [pageInput, setPageInput] = useState('');
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const align = isRTL ? 'right' : 'left';

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab);
    }
  }, [visible, initialTab]);

  const filteredSurahs = useMemo(() => {
    const q = normalizeArabicSearch(query);
    if (!q) return SURAHS;
    return SURAHS.filter(
      (s) =>
        normalizeArabicSearch(s.nameAr).includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        String(s.number) === q
    );
  }, [query]);

  const handlePickSurah = useCallback(
    (item: SurahMeta) => {
      if (onSelectPage) {
        onSelectPage(item.startPage, item);
      } else {
        onSelect(item);
      }
      setQuery('');
      onClose();
    },
    [onSelectPage, onSelect, onClose]
  );

  const handlePickJuz = useCallback(
    (item: JuzMeta) => {
      const targetSurah = SURAHS.find((s) => s.number === item.surahNumber) || getSurahByPage(item.startPage);
      if (onSelectPage) {
        onSelectPage(item.startPage, targetSurah);
      } else {
        onSelect(targetSurah);
      }
      onClose();
    },
    [onSelectPage, onSelect, onClose]
  );

  const handleJumpPage = () => {
    const parsed = Number.parseInt(normalizeDigits(pageInput).trim(), 10);
    if (!Number.isFinite(parsed)) return;
    const valid = Math.max(1, Math.min(604, parsed));
    const targetSurah = getSurahByPage(valid);
    if (onSelectPage) {
      onSelectPage(valid, targetSurah);
    } else {
      onSelect(targetSurah);
    }
    setPageInput('');
    onClose();
  };

  const renderSurahItem = useCallback(
    ({ item }: { item: SurahMeta }) => (
      <Pressable
        onPress={() => handlePickSurah(item)}
        style={({ pressed }) => [
          styles.row,
          { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
          pressed && { backgroundColor: palette.emeraldSoft },
        ]}
      >
        <View style={[styles.numBadge, { backgroundColor: palette.emeraldSoft }]}>
          <Text style={[styles.numText, { color: palette.emerald }]}>{item.number}</Text>
        </View>
        <View style={styles.flex}>
          <Text style={[styles.surahAr, { textAlign: align, color: palette.text }]}>
            {isRTL ? `سورة ${item.nameAr}` : `Surah ${item.nameEn}`}
          </Text>
          <Text style={[styles.surahMeta, { textAlign: align, color: palette.textSecondary }]}>
            {isRTL
              ? `${item.nameEn} • ${item.ayahs} آية • الجزء ${item.juz}`
              : `${item.nameAr} • ${item.ayahs} ayahs • Juz ${item.juz}`}
          </Text>
        </View>
        <View style={[styles.pagePill, { backgroundColor: palette.emeraldSoft }]}>
          <Text style={[styles.pagePillText, { color: palette.emerald }]}>
            {isRTL ? `ص ${item.startPage}` : `p.${item.startPage}`}
          </Text>
        </View>
      </Pressable>
    ),
    [align, handlePickSurah, isRTL, palette, rowDir]
  );

  const renderJuzItem = useCallback(
    ({ item }: { item: JuzMeta }) => {
      const targetSurah = SURAHS.find((s) => s.number === item.surahNumber);
      return (
        <Pressable
          onPress={() => handlePickJuz(item)}
          style={({ pressed }) => [
            styles.row,
            { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
            pressed && { backgroundColor: palette.emeraldSoft },
          ]}
        >
          <View style={[styles.numBadge, { backgroundColor: palette.goldSoft }]}>
            <Text style={[styles.juzNumText, { color: isDark ? palette.gold : colors.goldDark }]}>
              {item.juzNumber}
            </Text>
          </View>
          <View style={styles.flex}>
            <Text style={[styles.surahAr, { textAlign: align, color: palette.text }]}>
              {isRTL ? `الجزء ${item.juzNumber}` : `Juz ${item.juzNumber}`}
            </Text>
            <Text style={[styles.surahMeta, { textAlign: align, color: palette.textSecondary }]}>
              {isRTL
                ? `يبدأ من سورة ${item.surahNameAr} (${item.ayahHintAr})`
                : `Starts at Surah ${targetSurah?.nameEn || item.surahNameAr}`}
            </Text>
          </View>
          <View style={[styles.pagePill, { backgroundColor: palette.emeraldSoft }]}>
            <Text style={[styles.pagePillText, { color: palette.emerald }]}>
              {isRTL ? `ص ${item.startPage}` : `p.${item.startPage}`}
            </Text>
          </View>
        </Pressable>
      );
    },
    [align, handlePickJuz, isDark, isRTL, palette, rowDir]
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={[styles.sheet, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.head, { flexDirection: rowDir }]}>
            <Text style={[styles.title, { color: palette.text }]}>
              {isRTL ? 'فهرس السور والأجزاء والصفحات' : 'Surah & Juz Navigator'}
            </Text>
            <Pressable
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel={isRTL ? 'إغلاق' : 'Close'}
            >
              <X size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          {/* Segmented Switcher: 114 Surahs vs 30 Juz */}
          <View
            style={[
              styles.tabBar,
              { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
            ]}
          >
            <Pressable
              onPress={() => setActiveTab('surahs')}
              style={[styles.tabBtn, activeTab === 'surahs' && styles.tabBtnActive]}
            >
              <BookOpen size={14} color={activeTab === 'surahs' ? colors.white : palette.emerald} />
              <Text
                style={[
                  styles.tabText,
                  { color: palette.textSecondary },
                  activeTab === 'surahs' && styles.tabTextActive,
                ]}
              >
                {isRTL ? 'السور (114)' : 'Surahs (114)'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setActiveTab('juz')}
              style={[styles.tabBtn, activeTab === 'juz' && styles.tabBtnActive]}
            >
              <Compass size={14} color={activeTab === 'juz' ? colors.white : palette.emerald} />
              <Text
                style={[
                  styles.tabText,
                  { color: palette.textSecondary },
                  activeTab === 'juz' && styles.tabTextActive,
                ]}
              >
                {isRTL ? 'الأجزاء (30)' : 'Juz (30)'}
              </Text>
            </Pressable>
          </View>

          {activeTab === 'surahs' ? (
            <View
              style={[
                styles.searchBox,
                { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}
            >
              <Search size={17} color={palette.textTertiary} />
              <TextInput
                style={[styles.searchInput, { textAlign: align, color: palette.text }]}
                value={query}
                onChangeText={setQuery}
                placeholder={isRTL ? 'ابحث باسم السورة أو رقمها...' : 'Search surah name or number...'}
                placeholderTextColor={palette.textTertiary}
              />
            </View>
          ) : null}

          {onSelectPage ? (
            <View
              style={[
                styles.pageJumpRow,
                { flexDirection: rowDir, backgroundColor: palette.surfaceAlt, borderColor: palette.border },
              ]}
            >
              <Text style={[styles.pageJumpLabel, { textAlign: align, color: palette.textSecondary }]}>
                {isRTL ? `انتقال لصفحة (${currentPage || 1}/604):` : `Go to page (${currentPage || 1}/604):`}
              </Text>
              <TextInput
                style={[
                  styles.pageJumpInput,
                  { backgroundColor: palette.surface, borderColor: palette.border, color: palette.text },
                ]}
                value={pageInput}
                onChangeText={setPageInput}
                keyboardType="number-pad"
                placeholder="1-604"
                placeholderTextColor={palette.textTertiary}
              />
              <Pressable
                onPress={handleJumpPage}
                disabled={!pageInput.trim()}
                style={[styles.pageJumpBtn, !pageInput.trim() && { opacity: 0.45 }]}
              >
                <Text style={styles.pageJumpBtnText}>{isRTL ? 'فتح' : 'Open'}</Text>
              </Pressable>
            </View>
          ) : null}

          {activeTab === 'surahs' ? (
            <FlatList
              data={filteredSurahs}
              keyExtractor={(item) => String(item.number)}
              style={styles.list}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              renderItem={renderSurahItem}
            />
          ) : (
            <FlatList
              data={JUZ_CATALOG}
              keyExtractor={(item) => String(item.juzNumber)}
              style={styles.list}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              renderItem={renderJuzItem}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.58)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    padding: spacing.lg,
    maxHeight: '86%',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  head: { alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 16, fontFamily: fonts.extraBold },
  closeBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tabBar: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tabBtnActive: { backgroundColor: colors.emerald },
  tabText: { fontSize: 13, fontFamily: fonts.bold },
  tabTextActive: { color: colors.white },
  searchBox: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: fonts.medium,
  },
  pageJumpRow: {
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1,
  },
  pageJumpLabel: { fontSize: 12, fontFamily: fonts.bold, flex: 1 },
  pageJumpInput: {
    width: 78,
    minHeight: 40,
    borderRadius: radius.sm,
    borderWidth: 1,
    paddingHorizontal: 8,
    textAlign: 'center',
    fontSize: 13,
    fontFamily: fonts.bold,
  },
  pageJumpBtn: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.sm,
    backgroundColor: colors.emerald,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageJumpBtnText: { fontSize: 12, fontFamily: fonts.bold, color: colors.white },
  list: { maxHeight: 400 },
  listContent: { gap: spacing.xs, paddingBottom: spacing.lg },
  row: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: 'center',
    gap: spacing.md,
  },
  numBadge: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numText: { fontSize: 12, fontFamily: fonts.extraBold },
  juzNumText: { fontSize: 12, fontFamily: fonts.extraBold },
  surahAr: { fontSize: 15, fontFamily: fonts.bold },
  surahMeta: { fontSize: 11, fontFamily: fonts.medium },
  pagePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  pagePillText: { fontSize: 11, fontFamily: fonts.bold },
});
