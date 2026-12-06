import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { BookOpen, Compass, Search, X } from 'lucide-react-native';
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
    const q = query.trim().toLowerCase();
    if (!q) return SURAHS;
    return SURAHS.filter(
      (s) =>
        s.nameAr.includes(q) ||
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
    const parsed = Number.parseInt(pageInput.trim(), 10);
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
        style={({ pressed }) => [styles.row, { flexDirection: rowDir }, pressed && styles.pressed]}
      >
        <View style={styles.numBadge}>
          <Text style={styles.numText}>{item.number}</Text>
        </View>
        <View style={styles.flex}>
          <Text style={[styles.surahAr, { textAlign: align }]}>سورة {item.nameAr}</Text>
          <Text style={[styles.surahMeta, { textAlign: align }]}>
            {item.nameEn} • {item.ayahs} {isRTL ? 'آية' : 'ayahs'} • {isRTL ? `الجزء ${item.juz}` : `Juz ${item.juz}`}
          </Text>
        </View>
        <View style={styles.pagePill}>
          <Text style={styles.pagePillText}>{isRTL ? `ص ${item.startPage}` : `p.${item.startPage}`}</Text>
        </View>
      </Pressable>
    ),
    [align, handlePickSurah, isRTL, rowDir]
  );

  const renderJuzItem = useCallback(
    ({ item }: { item: JuzMeta }) => (
      <Pressable
        onPress={() => handlePickJuz(item)}
        style={({ pressed }) => [styles.row, { flexDirection: rowDir }, pressed && styles.pressed]}
      >
        <View style={[styles.numBadge, styles.juzBadge]}>
          <Text style={styles.juzNumText}>{item.juzNumber}</Text>
        </View>
        <View style={styles.flex}>
          <Text style={[styles.surahAr, { textAlign: align }]}>
            {isRTL ? `الجزء ${item.juzNumber}` : `Juz ${item.juzNumber}`}
          </Text>
          <Text style={[styles.surahMeta, { textAlign: align }]}>
            {isRTL ? `يبدأ من سورة ${item.surahNameAr} (${item.ayahHintAr})` : `Surah ${item.surahNameAr}`}
          </Text>
        </View>
        <View style={styles.pagePill}>
          <Text style={styles.pagePillText}>{isRTL ? `ص ${item.startPage}` : `p.${item.startPage}`}</Text>
        </View>
      </Pressable>
    ),
    [align, handlePickJuz, isRTL, rowDir]
  );

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={[styles.head, { flexDirection: rowDir }]}>
            <Text style={styles.title}>
              {isRTL ? 'فهرس السور والأجزاء والصفحات' : 'Surah & Juz Navigator'}
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn} accessibilityRole="button">
              <X size={20} color={colors.textSecondary} />
            </Pressable>
          </View>

          {/* Segmented Switcher: 114 Surahs vs 30 Juz */}
          <View style={[styles.tabBar, { flexDirection: rowDir }]}>
            <Pressable
              onPress={() => setActiveTab('surahs')}
              style={[styles.tabBtn, activeTab === 'surahs' && styles.tabBtnActive]}
            >
              <BookOpen size={14} color={activeTab === 'surahs' ? colors.white : colors.emeraldDark} />
              <Text style={[styles.tabText, activeTab === 'surahs' && styles.tabTextActive]}>
                {isRTL ? 'السور (114)' : 'Surahs (114)'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setActiveTab('juz')}
              style={[styles.tabBtn, activeTab === 'juz' && styles.tabBtnActive]}
            >
              <Compass size={14} color={activeTab === 'juz' ? colors.white : colors.emeraldDark} />
              <Text style={[styles.tabText, activeTab === 'juz' && styles.tabTextActive]}>
                {isRTL ? 'الأجزاء (30)' : 'Juz (30)'}
              </Text>
            </Pressable>
          </View>

          {activeTab === 'surahs' ? (
            <View style={[styles.searchBox, { flexDirection: rowDir }]}>
              <Search size={17} color={colors.textTertiary} />
              <TextInput
                style={[styles.searchInput, { textAlign: align }]}
                value={query}
                onChangeText={setQuery}
                placeholder={isRTL ? 'ابحث باسم السورة أو رقمها...' : 'Search surah name or number...'}
                placeholderTextColor={colors.textTertiary}
              />
            </View>
          ) : null}

          {onSelectPage ? (
            <View style={[styles.pageJumpRow, { flexDirection: rowDir }]}>
              <Text style={styles.pageJumpLabel}>
                {isRTL ? `انتقال لصفحة (${currentPage || 1}/604):` : 'Go to page (1-604):'}
              </Text>
              <TextInput
                style={styles.pageJumpInput}
                value={pageInput}
                onChangeText={setPageInput}
                keyboardType="number-pad"
                placeholder="1-604"
                placeholderTextColor={colors.textTertiary}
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
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 39, 29, 0.58)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    padding: spacing.lg,
    maxHeight: '86%',
    gap: spacing.sm,
  },
  flex: { flex: 1 },
  head: { alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.emeraldDeep },
  closeBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  tabBar: {
    backgroundColor: colors.cream,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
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
  tabText: { fontSize: 13, fontFamily: fonts.bold, color: colors.emeraldDark },
  tabTextActive: { color: colors.white },
  searchBox: {
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cream,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: fonts.medium,
    color: colors.textPrimary,
  },
  pageJumpRow: {
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.ivory,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.borderSoft,
  },
  pageJumpLabel: { fontSize: 12, fontFamily: fonts.bold, color: colors.textSecondary, flex: 1 },
  pageJumpInput: {
    width: 78,
    minHeight: 38,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    paddingHorizontal: 8,
    textAlign: 'center',
    fontSize: 13,
    fontFamily: fonts.bold,
    color: colors.textPrimary,
  },
  pageJumpBtn: {
    minHeight: 38,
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
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    alignItems: 'center',
    gap: spacing.md,
  },
  pressed: { backgroundColor: colors.emeraldSoft },
  numBadge: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    backgroundColor: colors.emeraldSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  juzBadge: { backgroundColor: colors.goldSoft },
  numText: { fontSize: 12, fontFamily: fonts.extraBold, color: colors.emeraldDark },
  juzNumText: { fontSize: 12, fontFamily: fonts.extraBold, color: colors.goldDark },
  surahAr: { fontSize: 15, fontFamily: fonts.bold, color: colors.textPrimary },
  surahMeta: { fontSize: 11, fontFamily: fonts.medium, color: colors.textSecondary },
  pagePill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.sm,
    backgroundColor: colors.emeraldSoft,
  },
  pagePillText: { fontSize: 11, fontFamily: fonts.bold, color: colors.emeraldDark },
});
