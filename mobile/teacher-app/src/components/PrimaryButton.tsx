import React, { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/I18nProvider';
import { colors, fonts, radius, shadows, spacing, TOUCH_MIN } from '../theme/tokens';

interface PrimaryButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'gold' | 'danger' | 'ghost';
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: ViewStyle;
}

export function PrimaryButton({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
}: PrimaryButtonProps) {
  const { palette, isDark } = useTheme();
  const { isRTL } = useI18n();
  const isDisabled = disabled || loading;

  const variantBg: ViewStyle =
    variant === 'primary'
      ? styles.primary
      : variant === 'gold'
        ? styles.gold
        : variant === 'secondary'
          ? { backgroundColor: palette.emeraldSoft, borderWidth: 1, borderColor: isDark ? palette.border : colors.borderMint }
          : variant === 'danger'
            ? { backgroundColor: isDark ? '#3B181B' : colors.dangerSoft, borderWidth: 1, borderColor: isDark ? '#7F1D1D' : '#F3B8B2' }
            : { backgroundColor: 'transparent', borderWidth: 1, borderColor: palette.border };

  const labelColor =
    variant === 'primary'
      ? colors.textInverse
      : variant === 'gold'
        ? colors.emeraldDeep
        : variant === 'danger'
          ? colors.danger
          : variant === 'secondary'
            ? (isDark ? palette.text : colors.emeraldDark)
            : (isDark ? palette.text : colors.emeraldDark);

  const spinnerColor =
    variant === 'danger'
      ? colors.danger
      : variant === 'secondary' || variant === 'ghost'
        ? palette.emerald
        : variant === 'gold'
          ? colors.emeraldDeep
          : colors.textInverse;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        variantBg,
        variant === 'primary' && shadows.card,
        variant === 'gold' && shadows.gold,
        pressed && !isDisabled && styles.pressed,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={spinnerColor} />
      ) : (
        <View style={[styles.inner, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
          {icon}
          <Text style={[styles.label, { color: labelColor }]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  inner: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  primary: {
    backgroundColor: colors.emerald,
  },
  gold: {
    backgroundColor: colors.gold,
  },
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.985 }],
  },
  disabled: {
    opacity: 0.55,
  },
  label: {
    fontSize: 14,
    fontFamily: fonts.bold,
    textAlign: 'center',
  },
});
