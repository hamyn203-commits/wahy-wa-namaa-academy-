import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloudOff, RefreshCw } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { useTheme } from '../context/ThemeContext';
import { offlineQueue } from '../lib/offlineQueue';
import { colors, fonts, radius, spacing } from '../theme/tokens';

export function OfflineSyncBanner() {
  const insets = useSafeAreaInsets();
  const { isRTL } = useI18n();
  const { isDark, palette } = useTheme();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const runSync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      await offlineQueue.flush();
    } finally {
      setSyncing(false);
    }
  }, [syncing]);

  useEffect(() => {
    const unsub = offlineQueue.subscribe(setPendingCount);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void offlineQueue.flush();
      }
    });
    const timer = setInterval(() => {
      void offlineQueue.getPendingCount().then((c) => {
        if (c > 0) void offlineQueue.flush();
      });
    }, 30000);
    return () => {
      unsub();
      sub.remove();
      clearInterval(timer);
    };
  }, []);

  if (pendingCount <= 0) return null;

  return (
    <View
      style={[
        styles.bar,
        {
          paddingTop: Math.max(8, insets.top),
          backgroundColor: isDark ? '#3B2B0F' : colors.goldSoft,
          borderBottomColor: palette.gold,
          flexDirection: isRTL ? 'row-reverse' : 'row',
        },
      ]}
    >
      <View style={[styles.left, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <CloudOff size={15} color={isDark ? palette.gold : colors.goldDark} />
        <Text style={[styles.text, { color: isDark ? palette.gold : colors.goldDark }]} numberOfLines={1}>
          {isRTL
            ? `بانتظار الاتصال — ${pendingCount} تحديث محفوظ محلياً`
            : `Offline — ${pendingCount} update(s) queued locally`}
        </Text>
      </View>
      <Pressable
        onPress={() => void runSync()}
        disabled={syncing}
        style={[styles.btn, { backgroundColor: palette.emerald }]}
      >
        {syncing ? (
          <ActivityIndicator size="small" color={colors.white} />
        ) : (
          <>
            <RefreshCw size={12} color={colors.white} />
            <Text style={styles.btnText}>{isRTL ? 'مزامنة' : 'Sync'}</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: spacing.md,
    paddingBottom: 8,
    borderBottomWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  left: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  text: {
    fontSize: 11,
    fontFamily: fonts.bold,
    flexShrink: 1,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  btnText: {
    color: colors.white,
    fontSize: 11,
    fontFamily: fonts.bold,
  },
});
