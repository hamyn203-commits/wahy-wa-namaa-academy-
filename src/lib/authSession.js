import { API_BASE_URL } from '../config';

let accessToken = null;
let lastInjectedMobileToken = null;
let refreshPromise = null;

const AUTH_SYNC_CHANNEL = 'wn_auth_sync';
let authSyncChannel = null;

function broadcastTokenRefreshed(token) {
  try {
    if (typeof BroadcastChannel === 'function' && token) {
      const ch = authSyncChannel || new BroadcastChannel(AUTH_SYNC_CHANNEL);
      ch.postMessage({ type: 'TOKEN_REFRESHED', token, at: Date.now() });
      if (!authSyncChannel) ch.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel environments.
  }
}

if (typeof window !== 'undefined' && typeof BroadcastChannel === 'function') {
  try {
    authSyncChannel = new BroadcastChannel(AUTH_SYNC_CHANNEL);
    authSyncChannel.onmessage = (event) => {
      const payload = event?.data;
      if (payload?.type === 'TOKEN_REFRESHED' && typeof payload.token === 'string' && payload.token.trim()) {
        accessToken = payload.token.trim();
      } else if (payload?.type === 'LOGOUT') {
        accessToken = null;
      }
    };
  } catch {
    authSyncChannel = null;
  }
}

function getMobileWebViewToken() {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem('wwn_mobile_token');
    if (!raw) return null;
    const trimmed = raw.trim();
    return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed) ? trimmed : null;
  } catch {
    return null;
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('wwn:mobile-token', (event) => {
    const nextToken = event?.detail?.token;
    if (typeof nextToken === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(nextToken.trim())) {
      const clean = nextToken.trim();
      lastInjectedMobileToken = clean;
      accessToken = clean;
    }
  });
}

export function getAccessToken() {
  const mobileToken = getMobileWebViewToken();
  if (mobileToken && mobileToken !== lastInjectedMobileToken) {
    lastInjectedMobileToken = mobileToken;
    accessToken = mobileToken;
    return mobileToken;
  }
  if (accessToken) return accessToken;
  if (mobileToken) {
    accessToken = mobileToken;
    return mobileToken;
  }
  return null;
}

export function setAccessToken(token) {
  accessToken = token || null;
  return accessToken;
}

export function clearAccessToken() {
  accessToken = null;
  lastInjectedMobileToken = null;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem('wwn_mobile_token');
    }
  } catch {
    // Storage can be unavailable in private or embedded contexts.
  }
}

async function performSingleRefresh(tokenBeforeLock) {
  // If another tab completed a refresh while we waited on the cross-tab lock
  // and synced the new token via BroadcastChannel, adopt it without re-sending
  // the already-rotated HttpOnly refresh cookie (prevents REFRESH_TOKEN_REUSED).
  if (accessToken && accessToken !== tokenBeforeLock) {
    return accessToken;
  }

  const latestMobileToken = getMobileWebViewToken();
  if (latestMobileToken && latestMobileToken !== accessToken) {
    lastInjectedMobileToken = latestMobileToken;
    accessToken = latestMobileToken;
    return latestMobileToken;
  }

  const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });

  if (!response.ok) {
    clearAccessToken();
    throw new Error('Failed to refresh session');
  }

  const data = await response.json();
  if (!data.accessToken) {
    clearAccessToken();
    throw new Error('Refresh response did not include an access token');
  }

  setAccessToken(data.accessToken);
  broadcastTokenRefreshed(data.accessToken);
  return data.accessToken;
}

export async function refreshAccessToken() {
  if (refreshPromise) return refreshPromise;

  const tokenBeforeLock = accessToken;
  refreshPromise = (async () => {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
    if (locks && typeof locks.request === 'function') {
      return locks.request('wn_auth_refresh_lock', () => performSingleRefresh(tokenBeforeLock));
    }
    return performSingleRefresh(tokenBeforeLock);
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

export function clearLegacyAuthStorage() {
  ['token', 'accessToken', 'refreshToken', 'user'].forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore storage access failures.
    }
  });
}
