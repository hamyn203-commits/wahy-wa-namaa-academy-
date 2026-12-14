import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { colors, radius, shadows, spacing } from '../theme/tokens';

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  const { palette, isDark } = useTheme();
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 750, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.45, duration: 750, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  const barColor = isDark ? palette.surfaceAlt : colors.ivoryDeep;

  return (
    <Animated.View
      style={[styles.card, { opacity, backgroundColor: palette.surface, borderColor: palette.border }]}
    >
      <View style={[styles.titleBar, { backgroundColor: barColor }]} />
      {Array.from({ length: lines }).map((_, idx) => (
        <View
          key={idx}
          style={[
            styles.line,
            { backgroundColor: barColor },
            idx === lines - 1 && styles.shortLine,
          ]}
        />
      ))}
    </Animated.View>
  );
}

export function SkeletonDashboard() {
  return (
    <View style={styles.stack}>
      <SkeletonCard lines={3} />
      <View style={styles.grid}>
        <View style={styles.half}><SkeletonCard lines={1} /></View>
        <View style={styles.half}><SkeletonCard lines={1} /></View>
      </View>
      <SkeletonCard lines={2} />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  grid: { flexDirection: 'row', gap: spacing.md },
  half: { flex: 1 },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.xl,
    gap: spacing.md,
    ...shadows.card,
  },
  titleBar: {
    height: 16,
    width: '55%',
    borderRadius: radius.pill,
    alignSelf: 'flex-end',
  },
  line: {
    height: 12,
    width: '100%',
    borderRadius: radius.pill,
  },
  shortLine: {
    width: '68%',
    alignSelf: 'flex-end',
  },
});
