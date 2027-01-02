import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { api, ApiError, trackMobileAppVisit } from '../lib/api';
import { secureStorage } from '../lib/secureStorage';
import { registerForPushNotificationsAsync } from '../lib/notifications';
import { AcademyUser } from '../types/academy';
import { useI18n } from '../i18n/I18nProvider';

interface RegisterInput {
  name: string;
  email?: string;
  password: string;
  phone?: string;
  role: 'student' | 'guardian';
}

interface AuthContextValue {
  user: AcademyUser | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  childLogin: (childLoginCode: string, pin: string) => Promise<AcademyUser | null>;
  childQrLogin: (qrToken: string) => Promise<AcademyUser | null>;
  register: (input: RegisterInput) => Promise<void>;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const ALLOWED_LEARNER_ROLES = new Set(['student', 'guardian']);
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [user, setUser] = useState<AcademyUser | null>(null);
  const [loading, setLoading] = useState(true);

  const assertLearnerRole = useCallback(
    (candidate: AcademyUser | null | undefined) => {
      if (!candidate) return;
      if (ALLOWED_LEARNER_ROLES.has(candidate.role)) return;
      const msg = candidate.role === 'teacher' ? t.auth.wrongAppTeacher : t.auth.wrongAppAdmin;
      throw new ApiError(msg, 403, { code: 'WRONG_APP_AUDIENCE' });
    },
    [t.auth.wrongAppAdmin, t.auth.wrongAppTeacher]
  );

  const clearSession = useCallback(async () => {
    api.clearTokensInMemory();
    await secureStorage.clearAuthTokens();
    setUser(null);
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

    if (storedAccess) {
      api.setAccessToken(storedAccess);
    }
    if (storedRefresh) {
      api.setRefreshToken(storedRefresh);
    }

    try {
      const response = await api.get<{ user?: AcademyUser } & AcademyUser>('/api/auth/me', { auth: true });
      const resolved = response.user ?? response;
      assertLearnerRole(resolved);
      setUser(resolved);
      await secureStorage.setCachedUser(resolved as unknown as Record<string, unknown>);
      void registerForPushNotificationsAsync().catch(() => {});
    } catch (error) {
      // Only clear session on explicit auth/role rejection.
      // Never log the student out on transient network/offline/WAF errors or server hiccups!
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
        const remainingRefresh = await secureStorage.getRefreshToken();
        if (!remainingRefresh || error.status === 403) {
          await clearSession();
        }
      }
    }
  }, [assertLearnerRole, clearSession]);

  const lastForegroundWarmupRef = useRef(0);

  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      setUser(null);
    });
    let mounted = true;
    (async () => {
      try {
        // Hydrate cached user immediately so OTA reloads & app restarts never flash the login screen.
        const [cachedUser, storedAccess, storedRefresh] = await Promise.all([
          secureStorage.getCachedUser<AcademyUser>(),
          secureStorage.getAccessToken(),
          secureStorage.getRefreshToken(),
        ]);
        if (storedAccess) api.setAccessToken(storedAccess);
        if (storedRefresh) api.setRefreshToken(storedRefresh);
        if (mounted && cachedUser && ALLOWED_LEARNER_ROLES.has(cachedUser.role) && (storedAccess || storedRefresh)) {
          setUser(cachedUser);
          setLoading(false);
        } else if (cachedUser && !ALLOWED_LEARNER_ROLES.has(cachedUser.role)) {
          await clearSession();
        }
        await refreshUser();
        void trackMobileAppVisit('/app/launch', { event: 'app_open' });
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && Date.now() - lastForegroundWarmupRef.current > 90 * 1000) {
        lastForegroundWarmupRef.current = Date.now();
        void api.hydrateToken().catch(() => {});
        void trackMobileAppVisit('/app/resume', { event: 'app_open' });
      }
    });

    return () => {
      mounted = false;
      sub.remove();
      api.setUnauthorizedHandler(null);
    };
  }, [refreshUser]);

  const login = useCallback(
    async (identifier: string, password: string) => {
      const trimmed = identifier.trim();
      const isPhone = /^\+?[\d\s()-]{7,}$/.test(trimmed) && !trimmed.includes('@');
      const response = await api.post<{
        accessToken?: string;
        refreshToken?: string;
        user?: AcademyUser;
      }>('/api/auth/login', {
        ...(isPhone ? { phone: trimmed } : { email: trimmed.toLowerCase() }),
        password,
        portal: 'learner',
      });

      const loggedUser = response.user;
      assertLearnerRole(loggedUser);

      if (response.accessToken) {
        api.setAccessToken(response.accessToken);
        await secureStorage.setAccessToken(response.accessToken);
      }
      if (response.refreshToken) {
        api.setRefreshToken(response.refreshToken);
        await secureStorage.setRefreshToken(response.refreshToken);
      }
      if (loggedUser) {
        await secureStorage.setCachedUser(loggedUser as unknown as Record<string, unknown>);
      }
      setUser(loggedUser ?? null);
    },
    [assertLearnerRole]
  );

  const childLogin = useCallback(
    async (childLoginCode: string, pin: string) => {
      const response = await api.post<{
        accessToken?: string;
        refreshToken?: string;
        user?: AcademyUser;
      }>('/api/auth/child-login', {
        childLoginCode: childLoginCode.trim().toUpperCase(),
        pin: pin.trim(),
      });

      const loggedUser = response.user;
      assertLearnerRole(loggedUser);

      if (response.accessToken) {
        api.setAccessToken(response.accessToken);
        await secureStorage.setAccessToken(response.accessToken);
      }
      if (response.refreshToken) {
        api.setRefreshToken(response.refreshToken);
        await secureStorage.setRefreshToken(response.refreshToken);
      }
      if (loggedUser) {
        await secureStorage.setCachedUser(loggedUser as unknown as Record<string, unknown>);
      }
      setUser(loggedUser ?? null);
      return loggedUser ?? null;
    },
    [assertLearnerRole]
  );

  const childQrLogin = useCallback(
    async (qrToken: string) => {
      const response = await api.post<{
        accessToken?: string;
        refreshToken?: string;
        user?: AcademyUser;
      }>('/api/auth/child-login', {
        qrToken: qrToken.trim(),
      });

      const loggedUser = response.user;
      assertLearnerRole(loggedUser);

      if (response.accessToken) {
        api.setAccessToken(response.accessToken);
        await secureStorage.setAccessToken(response.accessToken);
      }
      if (response.refreshToken) {
        api.setRefreshToken(response.refreshToken);
        await secureStorage.setRefreshToken(response.refreshToken);
      }
      if (loggedUser) {
        await secureStorage.setCachedUser(loggedUser as unknown as Record<string, unknown>);
      }
      setUser(loggedUser ?? null);
      return loggedUser ?? null;
    },
    [assertLearnerRole]
  );

  const register = useCallback(
    async (input: RegisterInput) => {
      const cleanEmail = input.email?.trim().toLowerCase() || undefined;
      const cleanPhone = input.phone?.trim() || undefined;
      const response = await api.post<{
        accessToken?: string;
        refreshToken?: string;
        user?: AcademyUser;
      }>('/api/auth/register', {
        name: input.name.trim(),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        password: input.password,
        role: input.role,
        portal: 'learner',
      });

      const createdUser = response.user;
      assertLearnerRole(createdUser);

      if (response.accessToken) {
        api.setAccessToken(response.accessToken);
        await secureStorage.setAccessToken(response.accessToken);
      }
      if (response.refreshToken) {
        api.setRefreshToken(response.refreshToken);
        await secureStorage.setRefreshToken(response.refreshToken);
      }
      if (createdUser) {
        await secureStorage.setCachedUser(createdUser as unknown as Record<string, unknown>);
      }
      setUser(createdUser ?? null);
    },
    [assertLearnerRole]
  );

  const logout = useCallback(async () => {
    try {
      const storedRefresh = await secureStorage.getRefreshToken();
      await api.post(
        '/api/auth/logout',
        storedRefresh ? { refreshToken: storedRefresh } : {},
        { auth: true }
      );
    } catch {
      // Clear local credentials even if offline.
    } finally {
      await clearSession();
    }
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      login,
      childLogin,
      childQrLogin,
      register,
      refreshUser,
      logout,
    }),
    [user, loading, login, childLogin, childQrLogin, register, refreshUser, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
