import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const ACCESS_TOKEN_KEY = 'wn_teacher_access_token';
const REFRESH_TOKEN_KEY = 'wn_teacher_refresh_token';
const USER_CACHE_KEY = 'wn_teacher_user_cache';
const LOCALE_KEY = 'wn_teacher_locale';
const PAYOUT_PROFILE_KEY = 'wn_teacher_payout_profile';
const MONTHLY_GOAL_KEY_PREFIX = 'wn_teacher_monthly_goal_';
const INSTALL_ID_KEY = 'wn_teacher_install_id';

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
      keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  } catch {
    try {
      await SecureStore.setItemAsync(key, value, {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
      });
    } catch {
      try {
        await SecureStore.setItemAsync(key, value);
      } catch {
        // Memory fallback preserves active session if keystore is temporarily locked.
      }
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
  const rawChanges = Array.isArray(user.teacherRequestedChanges) ? user.teacherRequestedChanges : [];
  const cappedChanges = rawChanges.slice(0, 8).map((item) => {
    if (!item || typeof item !== 'object') return null;
    const o = item as Record<string, unknown>;
    return {
      key: String(o.key || '').slice(0, 40),
      label: String(o.label || '').slice(0, 80),
      note: o.note ? String(o.note).slice(0, 100) : undefined,
    };
  }).filter(Boolean);

  const safe = {
    _id: user._id,
    id: user.id,
    name: typeof user.name === 'string' ? user.name.slice(0, 100) : undefined,
    email: typeof user.email === 'string' ? user.email.slice(0, 120) : undefined,
    phone: typeof user.phone === 'string' ? user.phone.slice(0, 32) : undefined,
    role: user.role,
    teacherApproved: user.teacherApproved,
    teacherApprovalStatus: user.teacherApprovalStatus,
    teacherReviewNote: typeof user.teacherReviewNote === 'string' ? user.teacherReviewNote.slice(0, 260) : undefined,
    teacherRequestedChanges: cappedChanges.length > 0 ? cappedChanges : undefined,
    onboarding: user.onboarding,
    avatar: typeof user.avatar === 'string' && user.avatar.length <= 240 ? user.avatar : undefined,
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
    const generated = `inst_t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    await safeSet(INSTALL_ID_KEY, generated);
    return generated;
  },
  getSavedPayoutProfile: async <T = Record<string, string>>(): Promise<T | null> => {
    const raw = await safeGet(PAYOUT_PROFILE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as T) : null;
    } catch {
      return null;
    }
  },
  setSavedPayoutProfile: (profile: Record<string, string>) =>
    safeSet(PAYOUT_PROFILE_KEY, JSON.stringify(profile)),
  getSavedMonthlyGoal: async (currency: 'EGP' | 'USD'): Promise<number | null> => {
    const raw = await safeGet(`${MONTHLY_GOAL_KEY_PREFIX}${currency}`);
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  },
  setSavedMonthlyGoal: (currency: 'EGP' | 'USD', amount: number) =>
    safeSet(`${MONTHLY_GOAL_KEY_PREFIX}${currency}`, String(amount)),
};
