import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError, trackMobileAppVisit } from '../lib/api';
import { clearDownloadedMediaCache, swrCache } from '../lib/cache';
import { offlineQueue } from '../lib/offlineQueue';
import { normalizeDigits } from '../lib/contracts';
import { registerForPushNotificationsAsync } from '../lib/notifications';
import { cancelAllTeacherReminders } from '../lib/reminders';
import { secureStorage } from '../lib/secureStorage';
import { TeacherUser } from '../types/teacher';
import { useI18n } from '../i18n/I18nProvider';

interface AuthContextValue {
  user: TeacherUser | null;
  loading: boolean;
  isAuthenticated: boolean;
  isApprovedTeacher: boolean;
  login: (email: string, password: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { locale, t } = useI18n();
  const [user, setUser] = useState<TeacherUser | null>(null);
  const [loading, setLoading] = useState(true);

  const assertTeacherRole = useCallback(
    (candidate: TeacherUser | null | undefined) => {
      if (!candidate) return;
      if (candidate.role === 'teacher') return;
      const msg = candidate.role === 'admin' ? t.auth.wrongAppAdmin : t.auth.wrongAppLearner;
      throw new ApiError(msg, 403, { code: 'WRONG_APP_AUDIENCE' });
    },
    [t.auth.wrongAppAdmin, t.auth.wrongAppLearner]
  );

  const clearSession = useCallback(async () => {
    api.clearTokensInMemory();
    setUser(null);
    await Promise.allSettled([
      secureStorage.clearAuthTokens(),
      swrCache.clearAll(),
      offlineQueue.clear(),
      clearDownloadedMediaCache(),
      cancelAllTeacherReminders(),
    ]);
  }, []);

  const refreshUser = useCallback(async () => {
    const [storedAccess, storedRefresh] = await Promise.all([
      secureStorage.getAccessToken(),
      secureStorage.getRefreshToken(),
    ]);

    if (!storedAccess && !storedRefresh) {
      setUser(null);
      return;
    }

    if (storedAccess) api.setAccessToken(storedAccess);
    if (storedRefresh) api.setRefreshToken(storedRefresh);

    try {
      const response = await api.get<{ user?: TeacherUser } & TeacherUser>('/api/auth/me', { auth: true });
      const resolved = response.user ?? response;
      assertTeacherRole(resolved);
      setUser(resolved);
      await secureStorage.setCachedUser(resolved as unknown as Record<string, unknown>);
      void registerForPushNotificationsAsync(locale).catch(() => {});
    } catch (error) {
      if (
        error instanceof ApiError
        && (
          error.status === 401
          || (
            error.status === 403
            && (
              error.code === 'WRONG_APP_AUDIENCE'
              || error.code === 'WRONG_PORTAL_ROLE'
              || error.code === 'ACCOUNT_DEACTIVATED'
            )
          )
        )
      ) {
        await clearSession();
      }
    }
  }, [assertTeacherRole, clearSession, locale]);

  const lastForegroundWarmupRef = useRef(0);

  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      void clearSession();
    });
    let mounted = true;
    (async () => {
      try {
        const [cachedUser, storedAccess, storedRefresh] = await Promise.all([
          secureStorage.getCachedUser<TeacherUser>(),
          secureStorage.getAccessToken(),
          secureStorage.getRefreshToken(),
        ]);
        if (storedAccess) api.setAccessToken(storedAccess);
        if (storedRefresh) api.setRefreshToken(storedRefresh);
        if (mounted && cachedUser && cachedUser.role === 'teacher' && (storedAccess || storedRefresh)) {
          setUser(cachedUser);
          setLoading(false);
        }
        await refreshUser();
        void trackMobileAppVisit('/app/launch', { event: 'app_open' });
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && Date.now() - lastForegroundWarmupRef.current > 180 * 1000) {
        lastForegroundWarmupRef.current = Date.now();
        void refreshUser().catch(() => {});
        void trackMobileAppVisit('/app/resume', { event: 'app_open' });
      }
    });

    return () => {
      mounted = false;
      sub.remove();
      api.setUnauthorizedHandler(null);
    };
  }, [clearSession, refreshUser]);

  const login = useCallback(
    async (rawIdentifier: string, rawPassword: string) => {
      const stripBidi = (s: string) => s.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
      const cleanedRaw = normalizeDigits(rawIdentifier).trim();
      const identifier = cleanedRaw.includes('@')
        ? cleanedRaw.toLowerCase()
        : cleanedRaw.replace(/\s+/g, '');
      const password = stripBidi(rawPassword);

      let response: {
        accessToken?: string;
        refreshToken?: string;
        user?: TeacherUser;
      };
      try {
        response = await api.post(
          '/api/auth/login',
          {
            identifier,
            email: identifier,
            password,
            portal: 'teacher',
          },
          { timeoutMs: 45000 }
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && /invalid (email|credentials)/i.test(err.message)) {
          throw new ApiError(t.auth.invalidCredentials, 401, err.data);
        }
        throw err;
      }

      const loggedUser = response.user;
      assertTeacherRole(loggedUser);

      if (!response.accessToken) {
        throw new ApiError(
          locale === 'ar' ? 'تعذر استلام رمز الدخول.' : 'Unable to receive login token.',
          500
        );
      }

      api.setAccessToken(response.accessToken);
      if (response.refreshToken) {
        api.setRefreshToken(response.refreshToken);
      }

      let finalUser: TeacherUser | null = null;
      if (loggedUser && typeof loggedUser.teacherApproved === 'boolean') {
        finalUser = loggedUser;
      } else {
        try {
          const me = await api.get<{ user?: TeacherUser } & TeacherUser>('/api/auth/me', { auth: true });
          const resolved = me.user ?? me;
          assertTeacherRole(resolved);
          finalUser = resolved;
        } catch {
          if (loggedUser) {
            finalUser = loggedUser;
          }
        }
      }

      if (!finalUser || finalUser.role !== 'teacher') {
        await clearSession();
        throw new ApiError(
          locale === 'ar' ? 'تعذر التحقق من حساب المعلم — حاول مجدداً.' : 'Unable to verify teacher profile.',
          403
        );
      }

      await secureStorage.setAccessToken(response.accessToken);
      if (response.refreshToken) {
        await secureStorage.setRefreshToken(response.refreshToken);
      }
      setUser(finalUser);
      await secureStorage.setCachedUser(finalUser as unknown as Record<string, unknown>);
      void registerForPushNotificationsAsync(locale).catch(() => {});
    },
    [assertTeacherRole, clearSession, locale, t.auth.invalidCredentials]
  );

  const logout = useCallback(async () => {
    try {
      const [refreshToken, currentAccess] = await Promise.all([
        secureStorage.getRefreshToken(),
        Promise.resolve(api.getAccessToken()),
      ]);
      // Best-effort unregister push token before revoking session on shared devices
      if (currentAccess) {
        await api
          .delete('/api/notifications/push-token', {
            auth: false,
            headers: { Authorization: `Bearer ${currentAccess}` },
            timeoutMs: 4000,
          })
          .catch(() => {});
      }
      // Avoid triggering token refresh during logout; pass existing access token header directly if available.
      await api.post(
        '/api/auth/logout',
        refreshToken ? { refreshToken } : {},
        {
          auth: false,
          headers: currentAccess ? { Authorization: `Bearer ${currentAccess}` } : {},
          timeoutMs: 10000,
        }
      );
    } catch {
      // Clear local session regardless of network availability.
    } finally {
      await clearSession();
    }
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      isApprovedTeacher: Boolean(user && user.role === 'teacher' && user.teacherApproved === true),
      login,
      refreshUser,
      logout,
    }),
    [user, loading, login, refreshUser, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
