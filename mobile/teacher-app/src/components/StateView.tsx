import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, Inbox } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';
import { PrimaryButton } from './PrimaryButton';

interface StateViewProps {
  mode: 'loading' | 'empty' | 'error';
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function StateView({ mode, title, description, actionLabel, onAction }: StateViewProps) {
  const { palette, isDark } = useTheme();

  return (
    <View style={[styles.box, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      {mode === 'loading' ? (
        <ActivityIndicator size="large" color={palette.emerald} />
      ) : mode === 'error' ? (
        <View style={[styles.iconWrap, { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft }]}>
          <AlertCircle size={28} color={colors.danger} />
        </View>
      ) : (
        <View style={[styles.iconWrap, { backgroundColor: palette.emeraldSoft }]}>
          <Inbox size={28} color={palette.emerald} />
        </View>
      )}
      <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
      {description ? <Text style={[styles.desc, { color: palette.textSecondary }]}>{description}</Text> : null}
      {actionLabel && onAction ? (
        <PrimaryButton
          label={actionLabel}
          onPress={onAction}
          variant={mode === 'error' ? 'primary' : 'secondary'}
          style={styles.btn}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    ...shadows.card,
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontFamily: fonts.bold,
    textAlign: 'center',
  },
  desc: {
    fontSize: 13,
    fontFamily: fonts.regular,
    textAlign: 'center',
    lineHeight: 21,
  },
  btn: {
    marginTop: spacing.xs,
    minWidth: 170,
  },
});
