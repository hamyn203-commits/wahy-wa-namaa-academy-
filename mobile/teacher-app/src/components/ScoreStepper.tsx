import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { colors, fonts, radius, spacing } from '../theme/tokens';

interface ScoreStepperProps {
  label: string;
  value: number;
  onChange: (next: number) => void;
  isRTL?: boolean;
}

const SCORES = [1, 2, 3, 4, 5] as const;

export function ScoreStepper({ label, value, onChange, isRTL = true }: ScoreStepperProps) {
  const { palette } = useTheme();

  return (
    <View style={styles.wrap}>
      <View style={[styles.header, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        <Text style={[styles.label, { color: palette.text }]}>{label}</Text>
        <Text style={[styles.badge, { color: palette.emerald }]}>{value} / 5</Text>
      </View>
      <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        {SCORES.map((num) => {
          const active = value === num;
          return (
            <Pressable
              key={num}
              onPress={() => onChange(num)}
              style={[
                styles.pill,
                { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
                active && styles.pillActive,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${num}`}
            >
              <Text
                style={[
                  styles.pillText,
                  { color: palette.textSecondary },
                  active && styles.pillTextActive,
                ]}
              >
                {num}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  header: { alignItems: 'center', justifyContent: 'space-between' },
  label: {
    fontSize: 13,
    fontFamily: fonts.bold,
  },
  badge: {
    fontSize: 12,
    fontFamily: fonts.extraBold,
  },
  row: { gap: spacing.xs },
  pill: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillActive: {
    backgroundColor: colors.emerald,
    borderColor: colors.emerald,
  },
  pillText: {
    fontSize: 14,
    fontFamily: fonts.bold,
  },
  pillTextActive: {
    color: colors.white,
  },
});
