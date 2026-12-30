import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { colors } from '../theme/tokens';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ACADEMY_LOGO_AVATAR = require('../../assets/icon.png');

const FALLBACK_URL_PATTERNS = [
  '/default-teacher.png',
  '/assets/logo.png',
  '/brand-logo-wn.png',
];

function hasUsableRemoteAvatar(uri?: string | null): uri is string {
  const clean = String(uri || '').trim();
  if (!clean || clean === 'not-provided') return false;
  const lower = clean.toLowerCase();
  return !FALLBACK_URL_PATTERNS.some((marker) => lower.endsWith(marker));
}

interface TeacherAvatarProps {
  uri?: string | null;
  name: string;
  size?: number;
  highlight?: boolean;
  isFemale?: boolean;
}

export function TeacherAvatar({
  uri,
  name,
  size = 56,
  highlight = true,
  isFemale = false,
}: TeacherAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  const radius = size / 2;
  const innerSize = Math.max(16, size - 4);
  const showRemote = !isFemale && hasUsableRemoteAvatar(uri) && !failed;

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={name || 'أكاديمية وحي ونماء'}
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
          borderColor: highlight ? colors.gold : colors.borderStrong,
          borderWidth: highlight ? 2 : 1.5,
        },
      ]}
    >
      {showRemote ? (
        <Image
          source={{ uri }}
          style={{ width: innerSize, height: innerSize, borderRadius: radius }}
          resizeMode="cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <Image
          source={ACADEMY_LOGO_AVATAR}
          style={{ width: innerSize, height: innerSize, borderRadius: radius }}
          resizeMode="cover"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.emeraldDeep,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
