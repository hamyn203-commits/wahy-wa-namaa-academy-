import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import { ensureMediaCacheDir } from './cache';
import { API_BASE_URL, APP_AUDIENCE, APP_VERSION, CLIENT_PLATFORM, SITE_URL } from './config';
import { resolveAudioFileExtension } from './contracts';
import { secureStorage } from './secureStorage';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64UrlAscii(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  let buffer = 0;
  let bits = 0;
  let out = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === '=') break;
    const val = BASE64_CHARS.indexOf(ch);
    if (val < 0) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return out;
}

function isJwtExpiringSoon(token: string | null | undefined, bufferSeconds = 180): boolean {
  if (!token) return true;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(decodeBase64UrlAscii(parts[1])) as { exp?: unknown };
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
    return payload.exp * 1000 <= Date.now() + bufferSeconds * 1000;
  } catch {
    return false;
  }
}

const AUTHORITATIVE_FORBIDDEN_CODES = new Set([
  'ACCOUNT_DEACTIVATED',
  'TEACHER_SUSPENDED',
  'TEACHER_REJECTED',
  'TEACHER_NOT_APPROVED',
  'TEACHER_ACCOUNT_DISABLED',
]);

function isAuthoritativeSessionForbidden(data: Record<string, unknown>): boolean {
  const code = typeof data.code === 'string' ? data.code : '';
  return AUTHORITATIVE_FORBIDDEN_CODES.has(code);
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = typeof data.code === 'string' ? data.code : undefined;
    this.data = data;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  headers?: Record<string, string>;
  timeoutMs?: number;
  _retried?: boolean;
}

class TeacherApiClient {
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private lastRefreshAt = 0;
  private sessionEpoch = 0;
  private onUnauthorized: (() => void) | null = null;
  private refreshInFlight: Promise<string | null> | null = null;

  setAccessToken(token: string | null) {
    this.accessToken = token;
  }

  getAccessToken() {
    return this.accessToken;
  }

  setRefreshToken(token: string | null) {
    this.refreshToken = token;
  }

  clearTokensInMemory() {
    this.sessionEpoch += 1;
    this.accessToken = null;
    this.refreshToken = null;
    this.lastRefreshAt = 0;
    this.refreshInFlight = null;
  }

  setUnauthorizedHandler(handler: (() => void) | null) {
    this.onUnauthorized = handler;
  }

  async hydrateToken(): Promise<string | null> {
    let candidate = this.accessToken;
    if (!candidate) {
      candidate = await secureStorage.getAccessToken();
      if (candidate) {
        this.accessToken = candidate;
      }
    }

    if (candidate && !isJwtExpiringSoon(candidate, 180)) {
      return candidate;
    }

    const storedRefresh = this.refreshToken || (await secureStorage.getRefreshToken());
    if (storedRefresh) {
      this.refreshToken = storedRefresh;
      try {
        const refreshed = await this.refreshAccessToken();
        if (refreshed) return refreshed;
      } catch (error) {
        if (candidate && !isJwtExpiringSoon(candidate, 5)) {
          return candidate;
        }
        throw error;
      }
    }

    return candidate;
  }

  async refreshAccessToken(): Promise<string | null> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    if (
      this.accessToken
      && Date.now() - this.lastRefreshAt < 5000
      && !isJwtExpiringSoon(this.accessToken, 60)
    ) {
      return this.accessToken;
    }

    const startEpoch = this.sessionEpoch;

    const runner = (async (): Promise<string | null> => {
      const storedRefresh = this.refreshToken || (await secureStorage.getRefreshToken());
      if (!storedRefresh) {
        return null;
      }
      this.refreshToken = storedRefresh;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35000);
      try {
        const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
          method: 'POST',
          credentials: 'omit',
          headers: this.buildHeaders(null, false, {}, true),
          body: JSON.stringify({ refreshToken: storedRefresh }),
          signal: controller.signal,
        });

        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

        // If clearTokensInMemory / logout occurred while refresh was in flight, discard result.
        if (this.sessionEpoch !== startEpoch) {
          return null;
        }

        if (response.ok && typeof data.accessToken === 'string' && data.accessToken) {
          this.accessToken = data.accessToken;
          this.lastRefreshAt = Date.now();
          if (typeof data.refreshToken === 'string' && data.refreshToken) {
            this.refreshToken = data.refreshToken;
          }
          await secureStorage.setAccessToken(data.accessToken);
          if (typeof data.refreshToken === 'string' && data.refreshToken) {
            await secureStorage.setRefreshToken(data.refreshToken);
          }
          return data.accessToken;
        }

        if (response.status === 401 || (response.status === 403 && isAuthoritativeSessionForbidden(data))) {
          this.clearTokensInMemory();
          await secureStorage.clearAuthTokens();
          this.onUnauthorized?.();
          return null;
        }

        throw new ApiError(
          (typeof data.error === 'string' && data.error) || `HTTP ${response.status}`,
          response.status,
          data
        );
      } catch (error) {
        if (error instanceof ApiError) throw error;
        if (error instanceof Error && error.name === 'AbortError') {
          throw new ApiError('انتهت مهلة تجديد الجلسة — تحقق من الإنترنت وحاول مجدداً.', 408, { code: 'TIMEOUT' });
        }
        throw new ApiError('تعذر الاتصال بالخادم — تحقق من اتصالك بالإنترنت.', 0, { code: 'NETWORK_ERROR' });
      } finally {
        clearTimeout(timer);
      }
    })();

    this.refreshInFlight = runner;
    try {
      return await runner;
    } finally {
      if (this.refreshInFlight === runner) {
        this.refreshInFlight = null;
      }
    }
  }

  private buildHeaders(
    token: string | null,
    auth: boolean,
    extra: Record<string, string> = {},
    jsonBody = false
  ): Record<string, string> {
    const requestHeaders: Record<string, string> = {
      Accept: 'application/json',
      Origin: SITE_URL,
      'X-Client-Platform': CLIENT_PLATFORM,
      'X-App-Audience': APP_AUDIENCE,
      'X-App-Version': APP_VERSION,
      ...extra,
    };

    if (jsonBody) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    if (auth && token) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }
    return requestHeaders;
  }

  async request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!path.startsWith('/') || path.startsWith('//')) {
      throw new ApiError('Invalid API path', 400, { code: 'INVALID_API_PATH' });
    }

    const {
      method = 'GET',
      body,
      auth = false,
      headers = {},
      timeoutMs = 35000,
      _retried = false,
    } = options;

    const token = auth ? await this.hydrateToken() : null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const requestHeaders = this.buildHeaders(token, auth, headers, body !== undefined);

    try {
      const response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        credentials: 'omit',
        headers: requestHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      if (auth && response.status === 403 && isAuthoritativeSessionForbidden(data)) {
        this.clearTokensInMemory();
        await secureStorage.clearAuthTokens();
        this.onUnauthorized?.();
      }

      if (auth && response.status === 401) {
        if (!_retried) {
          if (this.accessToken && this.accessToken !== token && !isJwtExpiringSoon(this.accessToken, 15)) {
            return this.request<T>(path, { ...options, _retried: true });
          }
          const freshToken = await this.refreshAccessToken();
          if (freshToken) {
            return this.request<T>(path, { ...options, _retried: true });
          }
        }
        const remainingRefresh = this.refreshToken || (await secureStorage.getRefreshToken());
        if (!remainingRefresh) {
          this.clearTokensInMemory();
          await secureStorage.clearAuthTokens();
          this.onUnauthorized?.();
        }
      }

      if (!response.ok) {
        const message =
          (typeof data.error === 'string' && data.error)
          || (typeof data.message === 'string' && data.message)
          || `HTTP ${response.status}`;
        throw new ApiError(message, response.status, data);
      }

      return data as T;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ApiError('انتهت مهلة الاتصال بالخادم — تحقق من الإنترنت وحاول مجدداً.', 408, { code: 'TIMEOUT' });
      }
      throw new ApiError('تعذر الاتصال بالخادم — تحقق من اتصالك بالإنترنت.', 0, { code: 'NETWORK_ERROR' });
    } finally {
      clearTimeout(timer);
    }
  }

  async uploadMultipart<T = unknown>(
    path: string,
    formData: FormData,
    options: { auth?: boolean; timeoutMs?: number; _retried?: boolean } = {}
  ): Promise<T> {
    if (!path.startsWith('/') || path.startsWith('//')) {
      throw new ApiError('Invalid API path', 400, { code: 'INVALID_API_PATH' });
    }
    const { auth = true, timeoutMs = 45000, _retried = false } = options;
    const token = auth ? await this.hydrateToken() : null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const requestHeaders = this.buildHeaders(token, auth, {}, false);

    try {
      const response = await fetch(`${API_BASE_URL}${path}`, {
        method: 'POST',
        credentials: 'omit',
        headers: requestHeaders,
        body: formData,
        signal: controller.signal,
      });

      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;

      if (auth && response.status === 401) {
        if (!_retried) {
          if (this.accessToken && this.accessToken !== token && !isJwtExpiringSoon(this.accessToken, 15)) {
            return this.uploadMultipart<T>(path, formData, { ...options, _retried: true });
          }
          const freshToken = await this.refreshAccessToken();
          if (freshToken) {
            return this.uploadMultipart<T>(path, formData, { ...options, _retried: true });
          }
        }
        const remainingRefresh = this.refreshToken || (await secureStorage.getRefreshToken());
        if (!remainingRefresh) {
          this.clearTokensInMemory();
          await secureStorage.clearAuthTokens();
          this.onUnauthorized?.();
        }
      }

      if (!response.ok) {
        const message =
          (typeof data.error === 'string' && data.error)
          || (typeof data.message === 'string' && data.message)
          || `HTTP ${response.status}`;
        throw new ApiError(message, response.status, data);
      }

      return data as T;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ApiError('انتهت مهلة رفع الملف — حاول مجدداً.', 408, { code: 'TIMEOUT' });
      }
      throw new ApiError('تعذر رفع الملف — تحقق من اتصالك بالإنترنت.', 0, { code: 'NETWORK_ERROR' });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Downloads an authenticated private audio/media file to an isolated, wipe-on-logout cache directory.
   * Reuses stable key cache when `cacheKey` is supplied and respects Content-Type extension for expo-av decoding.
   */
  async downloadAuthenticatedFile(
    path: string,
    filename: string,
    _retried = false,
    cacheKey?: string
  ): Promise<string> {
    if (!path.startsWith('/') || path.startsWith('//')) {
      throw new ApiError('Invalid API path', 400, { code: 'INVALID_API_PATH' });
    }
    const token = await this.hydrateToken();
    if (!token) {
      throw new ApiError('يرجى تسجيل الدخول مجدداً', 401, { code: 'UNAUTHORIZED' });
    }

    const mediaDir = await ensureMediaCacheDir();
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const tempUri = `${mediaDir}${cacheKey ? `${cacheKey.replace(/[^a-zA-Z0-9._-]/g, '_')}-` : `${Date.now()}-`}${safeName}`;

    if (cacheKey) {
      const existing = await FileSystem.getInfoAsync(tempUri).catch(() => null);
      if (existing?.exists && 'size' in existing && Number(existing.size || 0) > 100) {
        return tempUri;
      }
    }

    const result = await FileSystem.downloadAsync(`${API_BASE_URL}${path}`, tempUri, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: SITE_URL,
        'X-Client-Platform': CLIENT_PLATFORM,
        'X-App-Audience': APP_AUDIENCE,
        'X-App-Version': APP_VERSION,
      },
    });

    if (result.status === 401 && !_retried) {
      await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
      const freshToken =
        this.accessToken && this.accessToken !== token && !isJwtExpiringSoon(this.accessToken, 15)
          ? this.accessToken
          : await this.refreshAccessToken();
      if (freshToken) {
        return this.downloadAuthenticatedFile(path, filename, true, cacheKey);
      }
      this.onUnauthorized?.();
    }

    if (result.status < 200 || result.status >= 300) {
      await FileSystem.deleteAsync(tempUri, { idempotent: true }).catch(() => {});
      throw new ApiError('تعذر تحميل الملف الصوتي', result.status);
    }

    // Align local extension with actual server Content-Type for audio so iOS/Android expo-av decodes .webm/.wav/.mp3 accurately.
    const respHeaders = result.headers || {};
    const contentType = String(respHeaders['content-type'] || respHeaders['Content-Type'] || '').toLowerCase();
    const isAudioFile =
      contentType.startsWith('audio/')
      || (!contentType && /\.(m4a|mp3|wav|ogg|webm|aac)$/i.test(safeName));
    if (isAudioFile) {
      const properExt = resolveAudioFileExtension(contentType, safeName);
      if (properExt && !tempUri.toLowerCase().endsWith(properExt)) {
        const renamedUri = `${tempUri.replace(/\.[^./]+$/, '')}${properExt}`;
        try {
          await FileSystem.moveAsync({ from: tempUri, to: renamedUri });
          return renamedUri;
        } catch {
          return result.uri;
        }
      }
    }

    return result.uri;
  }

  get<T = unknown>(path: string, opts?: Omit<RequestOptions, 'method' | 'body' | '_retried'>) {
    return this.request<T>(path, { ...opts, method: 'GET' });
  }

  post<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body' | '_retried'>) {
    return this.request<T>(path, { ...opts, method: 'POST', body });
  }

  put<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body' | '_retried'>) {
    return this.request<T>(path, { ...opts, method: 'PUT', body });
  }

  patch<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body' | '_retried'>) {
    return this.request<T>(path, { ...opts, method: 'PATCH', body });
  }

  delete<T = unknown>(path: string, opts?: Omit<RequestOptions, 'method' | 'body' | '_retried'>) {
    return this.request<T>(path, { ...opts, method: 'DELETE' });
  }
}

export const api = new TeacherApiClient();

export async function trackMobileAppVisit(
  screenPath: string,
  options?: { event?: 'app_open' | 'app_screen'; dwellMs?: number }
): Promise<void> {
  try {
    const installId = await secureStorage.getOrCreateInstallId();
    const cachedUser = await secureStorage.getCachedUser<{ name?: string }>().catch(() => null);
    const hasAuth = Boolean(api.getAccessToken());
    await api.post(
      '/api/analytics/app-event',
      {
        installId,
        app: 'teacher',
        event: options?.event || 'app_open',
        screen: screenPath || '/',
        platform: CLIENT_PLATFORM === 'web' ? 'android' : CLIENT_PLATFORM,
        deviceType: 'mobile',
        appVersion: APP_VERSION,
        osVersion: `${Platform.OS} ${String(Platform.Version ?? '')}`.trim(),
        dwellMs: options?.dwellMs || 0,
        displayName: cachedUser?.name || '',
      },
      { auth: hasAuth }
    );
  } catch {
    // Never interrupt UX for non-critical telemetry.
  }
}
