import { useState, useEffect, useCallback, useRef, createContext, useContext } from 'react';
import { API_BASE_URL } from '../config';
import api from '../lib/api';
import { clearTranslateCache } from '../lib/translateApi';
import { clearStudentTeacherLockCache } from './useStudentTeacherLock';
import { getVisitorIdentity } from '../lib/analytics';
import {
  getAccessToken,
  setAccessToken,
  clearAccessToken,
  refreshAccessToken,
  clearLegacyAuthStorage,
  setImpersonationSession,
  clearImpersonationSession,
  getImpersonationMeta,
  isImpersonationActive,
} from '../lib/authSession';

const AUTH_CHANNEL_NAME = 'wn_auth_sync';

function broadcastAuthLogout() {
  try {
    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.postMessage({ type: 'LOGOUT', at: Date.now() });
      channel.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel environments.
  }
}

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [impersonation, setImpersonation] = useState(() => getImpersonationMeta());
  const [manualLogoutTarget, setManualLogoutTarget] = useState(null);
  const manualLogoutTimerRef = useRef(null);

  const clearManualLogoutTarget = useCallback(() => {
    if (manualLogoutTimerRef.current) {
      window.clearTimeout(manualLogoutTimerRef.current);
      manualLogoutTimerRef.current = null;
    }
    setManualLogoutTarget(null);
  }, []);

  useEffect(() => () => {
    if (manualLogoutTimerRef.current) {
      window.clearTimeout(manualLogoutTimerRef.current);
      manualLogoutTimerRef.current = null;
    }
  }, []);

  const clearSessionState = useCallback(() => {
    setUser(null);
    setIsAuthenticated(false);
    setImpersonation(null);
    clearAccessToken();
    clearLegacyAuthStorage();
    clearTranslateCache();
    clearStudentTeacherLockCache();
    try {
      localStorage.removeItem('teacher_registration_draft');
      sessionStorage.removeItem('teacher_registration_draft');
      sessionStorage.removeItem('teacher_application_status_token');
    } catch {
      // Ignore storage access failures.
    }
  }, []);

  const exitTeacherSupportSession = useCallback(async () => {
    const previousTeacherId = impersonation?.teacherId || getImpersonationMeta()?.teacherId || '';
    clearImpersonationSession();
    setImpersonation(null);
    clearStudentTeacherLockCache();
    try {
      await refreshAccessToken();
      const data = await api.get('/api/auth/me?fresh=' + Date.now(), { auth: true });
      setUser(data.user || null);
      setIsAuthenticated(Boolean(data.user));
      return { restored: Boolean(data.user), teacherId: previousTeacherId };
    } catch {
      clearSessionState();
      return { restored: false, teacherId: previousTeacherId };
    }
  }, [clearSessionState, impersonation?.teacherId]);

  const startTeacherSupportSession = useCallback(async (teacherId) => {
    if (!teacherId) throw new Error('Teacher ID is required');
    const res = await api.post(
      `/api/admin/teachers/${encodeURIComponent(teacherId)}/impersonate`,
      {},
      { auth: true }
    );
    if (!res?.accessToken || !res?.user) {
      throw new Error('Failed to start support session');
    }
    clearManualLogoutTarget();
    setImpersonationSession(res.accessToken, res.impersonation || null);
    setUser(res.user);
    setIsAuthenticated(true);
    setImpersonation(res.impersonation || null);
    return res;
  }, [clearManualLogoutTarget]);

  const logout = useCallback(async (options = {}) => {
    // Inside an audited teacher support session, exiting should restore the admin session
    // cleanly without clearing the admin's HttpOnly refresh cookie.
    if (isImpersonationActive()) {
      await exitTeacherSupportSession();
      return;
    }
    const isPreserveRedirect = Boolean(options && typeof options === 'object' && options.preserveRedirect);
    const redirectTo = typeof options === 'string'
      ? options
      : (typeof options?.redirectTo === 'string' ? options.redirectTo : '');
    if (!isPreserveRedirect) {
      if (manualLogoutTimerRef.current) {
        window.clearTimeout(manualLogoutTimerRef.current);
        manualLogoutTimerRef.current = null;
      }
      setManualLogoutTarget(redirectTo);
    }
    try {
      const currentToken = getAccessToken();
      await fetch(`${API_BASE_URL}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: currentToken ? { Authorization: `Bearer ${currentToken}` } : undefined,
      });
    } catch {
      // Clear client state even when the network is unavailable.
    } finally {
      clearSessionState();
      broadcastAuthLogout();
      if (!isPreserveRedirect) {
        manualLogoutTimerRef.current = window.setTimeout(() => {
          manualLogoutTimerRef.current = null;
          setManualLogoutTarget(null);
        }, 1500);
      }
    }
  }, [clearSessionState, exitTeacherSupportSession]);

  useEffect(() => {
    if (typeof BroadcastChannel !== 'function') return undefined;
    let channel;
    try {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.onmessage = (event) => {
        if (event?.data?.type === 'LOGOUT') {
          clearSessionState();
        }
      };
    } catch {
      return undefined;
    }
    return () => {
      try {
        channel?.close();
      } catch {
        // Ignore close errors.
      }
    };
  }, [clearSessionState]);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      // Remove tokens left by older versions. Authentication restores from the
      // HttpOnly refresh cookie or an injected in-app mobile session token.
      clearLegacyAuthStorage();

      try {
        if (isImpersonationActive()) {
          try {
            const impData = await api.get('/api/auth/me?fresh=' + Date.now(), { auth: true });
            if (!cancelled && impData?.user) {
              clearManualLogoutTarget();
              setUser(impData.user);
              setIsAuthenticated(true);
              setImpersonation(impData.impersonation || getImpersonationMeta());
              return;
            }
          } catch {
            // Support session expired or revoked — seamlessly restore real admin session via refresh cookie
            clearImpersonationSession();
            if (!cancelled) setImpersonation(null);
          }
        }

        const preloadedToken = getAccessToken();
        if (!preloadedToken) {
          await refreshAccessToken();
        }
        let data;
        try {
          data = await api.get('/api/auth/me?fresh=' + Date.now(), { auth: true });
        } catch (meError) {
          if (preloadedToken) {
            await refreshAccessToken();
            data = await api.get('/api/auth/me?fresh=' + Date.now(), { auth: true });
          } else {
            throw meError;
          }
        }

        if (!cancelled) {
          if (data.user) clearManualLogoutTarget();
          setUser(data.user || null);
          setIsAuthenticated(Boolean(data.user));
          setImpersonation(data.impersonation || null);
        }
      } catch {
        if (!cancelled) {
          setUser(null);
          setIsAuthenticated(false);
          setImpersonation(null);
          clearAccessToken();
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    bootstrap();

    const handleMobileTokenInjected = async (event) => {
      const injected = typeof event?.detail?.token === 'string' ? event.detail.token.trim() : '';
      if (!injected || cancelled) return;
      setAccessToken(injected);
      try {
        const data = await api.get('/api/auth/me?fresh=' + Date.now(), { auth: true });
        if (!cancelled && data?.user) {
          clearManualLogoutTarget();
          setUser(data.user);
          setIsAuthenticated(true);
          setIsLoading(false);
        }
      } catch {
        // Leave existing auth state unchanged if mobile token is invalid
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('wwn:mobile-token', handleMobileTokenInjected);
    }

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('wwn:mobile-token', handleMobileTokenInjected);
      }
    };
  }, [clearManualLogoutTarget]);

  const saveAuthenticatedSession = useCallback((data) => {
    if (!data?.user || !data?.accessToken) {
      throw new Error('Authentication response is incomplete');
    }

    clearManualLogoutTarget();
    setAccessToken(data.accessToken);
    setUser(data.user);
    setIsAuthenticated(true);
    clearLegacyAuthStorage();
  }, [clearManualLogoutTarget]);

  const login = useCallback(async (email, password, options = {}) => {
    try {
      const portal = typeof options?.portal === 'string' && options.portal.trim()
        ? options.portal.trim().toLowerCase()
        : 'learner';
      const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Portal': portal,
        },
        body: JSON.stringify({ email, password, portal }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          success: false,
          error: data.error || 'Login failed',
          code: data.code || null,
          allowedPortal: data.allowedPortal || null,
          applicationStatus: data.applicationStatus || null,
        };
      }

      saveAuthenticatedSession(data);
      return { success: true, user: data.user };
    } catch (error) {
      const isNetworkError = error instanceof TypeError || /failed to fetch|networkerror/i.test(String(error?.message || ''));
      return {
        success: false,
        error: isNetworkError
          ? 'تعذر الاتصال بالخادم حالياً. تأكد من تشغيل الخادم أو تحديث الصفحة ثم حاول مرة أخرى.'
          : error.message,
        code: isNetworkError ? 'NETWORK_ERROR' : null,
        allowedPortal: null,
        applicationStatus: null,
      };
    }
  }, [saveAuthenticatedSession]);

  const childLogin = useCallback(async ({ childLoginCode, pin, qrToken } = {}) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/child-login`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ childLoginCode, pin, qrToken }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          success: false,
          error: data.error || 'Child login failed',
          code: data.code || null,
          retryAfterSeconds: data.retryAfterSeconds || null,
        };
      }
      saveAuthenticatedSession(data);
      return { success: true, user: data.user };
    } catch (error) {
      const isNetworkError = error instanceof TypeError || /failed to fetch|networkerror/i.test(String(error?.message || ''));
      return {
        success: false,
        error: isNetworkError
          ? 'تعذر الاتصال بالخادم حالياً. تأكد من الاتصال ثم حاول مرة أخرى.'
          : error.message,
        code: isNetworkError ? 'NETWORK_ERROR' : null,
      };
    }
  }, [saveAuthenticatedSession]);

  const googleLogin = useCallback(async (credential, role = 'student', context = 'signin', enrollmentSection, portal = 'learner') => {
    try {
      const activePortal = String(portal || 'learner').trim().toLowerCase();
      const response = await fetch(`${API_BASE_URL}/api/auth/google`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Portal': activePortal,
        },
        body: JSON.stringify({
          credential,
          role,
          context,
          portal: activePortal,
          ...(context === 'signup' && role === 'student' && enrollmentSection ? { enrollmentSection } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Google sign-in failed');
      saveAuthenticatedSession(data);
      return { success: true, user: data.user };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }, [saveAuthenticatedSession]);

  const register = useCallback(async (userData) => {
    let response;
    try {
      const currentToken = getAccessToken();
      response = await fetch(`${API_BASE_URL}/api/auth/register`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Auth-Portal': 'learner',
          ...(currentToken ? { Authorization: `Bearer ${currentToken}` } : {}),
        },
        // Visitor identity lets analytics link the new account to its ad campaign.
        body: JSON.stringify({ ...userData, portal: 'learner', ...getVisitorIdentity() }),
      });
    } catch (error) {
      // fetch only rejects on network failure (offline, DNS, server unreachable).
      return { success: false, status: 0, code: 'NETWORK_ERROR', error: error.message };
    }

    // Proxies and rate limiters may answer with HTML or an empty body.
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        success: false,
        status: response.status,
        code: data.code || null,
        error: data.error || 'Registration failed',
      };
    }

    try {
      saveAuthenticatedSession(data);
      return { success: true, user: data.user };
    } catch (error) {
      return { success: false, status: response.status, code: 'SESSION_SAVE_FAILED', error: error.message };
    }
  }, [saveAuthenticatedSession]);

  const refreshUser = useCallback(async () => {
    const data = await api.get('/api/auth/me?fresh=' + Date.now(), { auth: true });
    setUser(data.user);
    return data.user;
  }, []);

  const saveOnboarding = useCallback(async (updates) => {
    const data = await api.patch('/api/auth/onboarding', updates, { auth: true });
    if (!data?.user) throw new Error('لم يتم تأكيد حفظ البيانات');
    setUser(data.user);
    return data.user;
  }, []);

  const saveLearningTrack = useCallback(async (track) => {
    const data = await api.patch('/api/auth/learning-track', { track }, { auth: true });
    if (!data?.user) throw new Error('لم يتم تأكيد حفظ المسار');
    setUser(data.user);
    setIsAuthenticated(true);
    return data.user;
  }, []);

  const updateProfile = useCallback(async (updates) => {
    try {
      const data = await api.patch('/api/auth/me', updates, { auth: true });
      setUser(data.user);
      setIsAuthenticated(Boolean(data.user));
      return { success: true, user: data.user };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }, []);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    try {
      await api.post('/api/auth/change-password', { currentPassword, newPassword }, { auth: true });
      clearSessionState();
      broadcastAuthLogout();
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }, [clearSessionState]);

  const forgotPassword = useCallback(async (email) => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Request failed');
      return { success: true, message: data.message };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }, []);

  const authFetch = useCallback(async (url, options = {}) => {
    const resolved = new URL(String(url || ''), window.location.origin);
    const allowedOrigins = new Set([window.location.origin]);
    if (API_BASE_URL) {
      try {
        allowedOrigins.add(new URL(API_BASE_URL, window.location.origin).origin);
      } catch {
        // Ignore malformed optional API_BASE_URL
      }
    }
    if (!allowedOrigins.has(resolved.origin)) {
      throw new Error('Refusing to send authentication token to untrusted origin');
    }

    const makeRequest = async (token) => fetch(resolved.toString(), {
      ...options,
      credentials: options.credentials || 'include',
      headers: {
        ...options.headers,
        Authorization: `Bearer ${token}`,
      },
    });

    let token = getAccessToken();
    if (!token) token = await refreshAccessToken();

    let response = await makeRequest(token);

    if (response.status === 401) {
      const data = await response.clone().json().catch(() => ({}));

      if (data.code === 'TOKEN_EXPIRED') {
        try {
          token = await refreshAccessToken();
          response = await makeRequest(token);
          return response;
        } catch {
          await logout({ preserveRedirect: true });
          throw new Error('Session expired');
        }
      }

      await logout({ preserveRedirect: true });
      throw new Error('Session expired');
    }

    return response;
  }, [logout]);

  const value = {
    user,
    isAuthenticated,
    isLoading,
    impersonation,
    startTeacherSupportSession,
    exitTeacherSupportSession,
    manualLogoutTarget,
    clearManualLogoutTarget,
    accessToken: getAccessToken(),
    login,
    activateSession: saveAuthenticatedSession,
    childLogin,
    googleLogin,
    register,
    logout,
    updateProfile,
    refreshUser,
    saveOnboarding,
    saveLearningTrack,
    changePassword,
    forgotPassword,
    authFetch,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
