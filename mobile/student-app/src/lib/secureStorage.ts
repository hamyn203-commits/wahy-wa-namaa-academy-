import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const ACCESS_TOKEN_KEY = 'wn_learner_access_token';
const REFRESH_TOKEN_KEY = 'wn_learner_refresh_token';
const USER_CACHE_KEY = 'wn_learner_user_cache';
const LOCALE_KEY = 'wn_learner_locale';
const INSTALL_ID_KEY = 'wn_learner_install_id';

const memoryFallback = new Map<string, string>();

async function safeGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return memoryFallback.get(key) ?? null;
  }
  try {
    const value = await SecureStore.getItemAsync(key);
    if (value !== null) {
      memoryFallback.set(key, value);
      return value;
    }
    return memoryFallback.get(key) ?? null;
  } catch {
    return memoryFallback.get(key) ?? null;
  }
}

async function safeSet(key: string, value: string): Promise<void> {
  memoryFallback.set(key, value);
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
    });
  } catch {
    try {
      await SecureStore.setItemAsync(key, value);
    } catch {
      // Memory fallback preserves active session if hardware keystore is temporarily locked.
    }
  }
}

async function safeDelete(key: string): Promise<void> {
  memoryFallback.delete(key);
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore storage cleanup failure.
  }
}

function compactUserSnapshot<T extends Record<string, unknown>>(user: T): string {
  const safe = {
    _id: user._id,
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    gender: user.gender,
    age: user.age,
    enrollmentSection: user.enrollmentSection,
    onboarding: user.onboarding,
    guardianLinkCode: user.guardianLinkCode,
    guardianContact: user.guardianContact,
    learningTrack: user.learningTrack,
    avatar: typeof user.avatar === 'string' && user.avatar.length <= 320 ? user.avatar : undefined,
    avatarPreset: typeof user.avatarPreset === 'string' ? user.avatarPreset : undefined,
    isManagedChild: user.isManagedChild === true ? true : undefined,
    managedByGuardian: user.managedByGuardian ?? undefined,
    hasRealEmail: typeof user.hasRealEmail === 'boolean' ? user.hasRealEmail : undefined,
    emailVerified: user.emailVerified,
    isActive: user.isActive,
  };
  return JSON.stringify(safe);
}

export const secureStorage = {
  getAccessToken: () => safeGet(ACCESS_TOKEN_KEY),
  setAccessToken: (token: string) => safeSet(ACCESS_TOKEN_KEY, token),
  getRefreshToken: () => safeGet(REFRESH_TOKEN_KEY),
  setRefreshToken: (token: string) => safeSet(REFRESH_TOKEN_KEY, token),
  getCachedUser: async <T = Record<string, unknown>>(): Promise<T | null> => {
    const raw = await safeGet(USER_CACHE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as T) : null;
    } catch {
      return null;
    }
  },
  setCachedUser: async <T extends Record<string, unknown>>(user: T | null): Promise<void> => {
    if (!user) {
      await safeDelete(USER_CACHE_KEY);
      return;
    }
    try {
      await safeSet(USER_CACHE_KEY, compactUserSnapshot(user));
    } catch {
      // Non-critical cache failure.
    }
  },
  clearAuthTokens: async () => {
    await Promise.all([
      safeDelete(ACCESS_TOKEN_KEY),
      safeDelete(REFRESH_TOKEN_KEY),
      safeDelete(USER_CACHE_KEY),
    ]);
  },
  getLocale: () => safeGet(LOCALE_KEY),
  setLocale: (locale: string) => safeSet(LOCALE_KEY, locale),
  getOrCreateInstallId: async (): Promise<string> => {
    const existing = await safeGet(INSTALL_ID_KEY);
    if (existing) return existing;
    const generated = `inst_l_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    await safeSet(INSTALL_ID_KEY, generated);
    return generated;
  },
};
