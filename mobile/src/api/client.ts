// AttendSure - Mobile API Client with JWT Refresh & Automated Failover
// File: D:\AttendSure\mobile\src\api\client.ts

import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { Buffer } from 'buffer';
import { DeviceEventEmitter, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type * as SecureStoreType from 'expo-secure-store';
import {
  getServerBaseUrl,
  resolveFastestServer,
  invalidateServerCache,
  markServerReachable,
  cleanUrl,
} from '../services/configService';
import { syncServerClockFromHeaders, syncServerClockFromMs } from '../utils/formatters';

let cachedSecureStore: typeof SecureStoreType | null | undefined;
const getSecureStore = (): typeof SecureStoreType | null => {
  if (cachedSecureStore !== undefined) return cachedSecureStore;
  if (Platform.OS === 'web') {
    cachedSecureStore = null;
    return null;
  }
  try {
    cachedSecureStore = require('expo-secure-store') as typeof SecureStoreType;
  } catch {
    cachedSecureStore = null;
  }
  return cachedSecureStore;
};

export const AUTH_TOKEN_KEY = 'attendsure_auth_token';
export const REFRESH_TOKEN_KEY = 'attendsure_refresh_token';
const LEGACY_TOKEN_KEYS = ['user_token', 'attendsure_token'];
const ACCESS_REFRESH_WINDOW_SECONDS = 60;
const NATIVE_SECURE_STORAGE_REQUIRED_MESSAGE =
  'Secure device storage is required on this phone to keep your sign-in session safe. Please make sure your phone lock screen is enabled, restart AttendSure, and try again.';

type AuthExpiredListener = () => void;
const authExpiredListeners = new Set<AuthExpiredListener>();

export function onAuthExpired(listener: AuthExpiredListener): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

export function notifyAuthExpired(): void {
  authExpiredListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

function sanitizeToken(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[\r\n]/g, '');
  return cleaned.length > 0 ? cleaned : null;
}

export function isJwtString(token: string | null | undefined): boolean {
  const clean = sanitizeToken(token);
  return Boolean(clean && clean.split('.').length === 3);
}

export function isJwtExpiringSoon(
  token: string | null | undefined,
  bufferSeconds: number = ACCESS_REFRESH_WINDOW_SECONDS
): boolean {
  const clean = sanitizeToken(token);
  if (!clean) return true;
  const parts = clean.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = (4 - (base64.length % 4)) % 4;
    const decoded = Buffer.from(base64 + '='.repeat(pad), 'base64').toString('utf8');
    const payload = JSON.parse(decoded) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    const nowSeconds = Math.floor(Date.now() / 1000);
    return payload.exp - nowSeconds <= bufferSeconds;
  } catch {
    return false;
  }
}

async function secureRead(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return sanitizeToken(await AsyncStorage.getItem(key));
    } catch {
      return null;
    }
  }

  const store = getSecureStore();
  if (!store) {
    return null;
  }

  let val: string | null = null;
  try {
    val = await store.getItemAsync(key);
  } catch {
    return null;
  }

  const clean = sanitizeToken(val);
  if (clean) {
    // Clean up any stale plaintext token left over from older app installs
    await AsyncStorage.removeItem(key).catch(() => {});
    return clean;
  }

  // One-time upgrade: migrate any legacy AsyncStorage JWT into SecureStore, or fail closed.
  const legacyPlain = sanitizeToken(await AsyncStorage.getItem(key).catch(() => null));
  if (legacyPlain) {
    try {
      await store.setItemAsync(key, legacyPlain, {
        keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      });
      await AsyncStorage.removeItem(key).catch(() => {});
      return legacyPlain;
    } catch {
      // Never silently downgrade back to plaintext AsyncStorage on native phones
      return null;
    }
  }

  return null;
}

async function secureWrite(key: string, value: string): Promise<void> {
  const clean = sanitizeToken(value);
  if (!clean) return;

  if (Platform.OS === 'web') {
    await AsyncStorage.setItem(key, clean).catch(() => {});
    return;
  }

  const store = getSecureStore();
  if (!store) {
    await AsyncStorage.removeItem(key).catch(() => {});
    throw new Error(NATIVE_SECURE_STORAGE_REQUIRED_MESSAGE);
  }

  try {
    await store.setItemAsync(key, clean, {
      keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    });
  } catch {
    // Fail closed: never store JWTs in plaintext AsyncStorage on native phones
    throw new Error(NATIVE_SECURE_STORAGE_REQUIRED_MESSAGE);
  }

  // Keep AsyncStorage clean of raw JWTs on native devices
  await AsyncStorage.removeItem(key).catch(() => {});
}

export async function saveAuthTokens(
  accessToken: string,
  refreshToken?: string | null
): Promise<void> {
  await secureWrite(AUTH_TOKEN_KEY, accessToken);
  if (refreshToken && sanitizeToken(refreshToken)) {
    await secureWrite(REFRESH_TOKEN_KEY, refreshToken);
  }
}

export async function readStoredAccessToken(): Promise<string | null> {
  const primary = await secureRead(AUTH_TOKEN_KEY);
  if (primary) return primary;

  if (Platform.OS !== 'web') {
    // Clean up obsolete legacy plaintext token keys without trusting them
    await AsyncStorage.multiRemove(LEGACY_TOKEN_KEYS).catch(() => {});
    return null;
  }

  for (const legacyKey of LEGACY_TOKEN_KEYS) {
    const legacy = sanitizeToken(await AsyncStorage.getItem(legacyKey).catch(() => null));
    if (legacy) return legacy;
  }
  return null;
}

export async function readStoredRefreshToken(): Promise<string | null> {
  return secureRead(REFRESH_TOKEN_KEY);
}

const OFFLINE_QUEUE_CHANGED_EVENT = 'attendsure:offline-queue-changed';

const USER_SCOPED_STATIC_CACHE_KEYS = [
  'attendsure_user_data',
  'attendsure_cached_sections',
  'attendsure_cached_dtr',
  'attendsure_cached_menu_stats',
  'attendsure_cached_advisory_class_list_v2',
  'attendsure_cached_report_sections',
  'attendsure_cached_geofence',
  'attendsure_cached_class_lists_v1',
  'attendsure_offline_qr_scans',
  'attendsure_unified_gps_queue_v3',
  'attendsure_bg_gps_queue_v2',
  'attendsure_offline_queue',
];

const USER_SCOPED_PREFIXES = [
  'attendsure_dtr_menu_',
  'attendsure_report_',
  'attendsure_mobile_dismissed_alarms_',
  'attendsure_cached_teacher_profile_',
  'attendsure_cached_settings_profile_',
  'attendsure_cached_exit_passes_v5_',
];

const OFFLINE_QUEUE_KEYS = new Set([
  'attendsure_offline_qr_scans',
  'attendsure_unified_gps_queue_v3',
  'attendsure_bg_gps_queue_v2',
  'attendsure_offline_queue',
]);

export async function clearUserScopedStorageCaches(
  options: { preserveOfflineQueues?: boolean } = {}
): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    const dynamicKeys = allKeys.filter((k) =>
      USER_SCOPED_PREFIXES.some((prefix) => k.startsWith(prefix))
    );
    const staticKeys = options.preserveOfflineQueues
      ? USER_SCOPED_STATIC_CACHE_KEYS.filter((k) => !OFFLINE_QUEUE_KEYS.has(k))
      : USER_SCOPED_STATIC_CACHE_KEYS;
    const toRemove = Array.from(new Set([...staticKeys, ...dynamicKeys]));
    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove).catch(() => {});
    }
    DeviceEventEmitter.emit(OFFLINE_QUEUE_CHANGED_EVENT);
  } catch {}
}

export async function clearStoredAuthTokens(
  options: { preserveOfflineQueues?: boolean } = {}
): Promise<void> {
  await AsyncStorage.multiRemove([
    AUTH_TOKEN_KEY,
    REFRESH_TOKEN_KEY,
    'user_token',
    'attendsure_token',
    'attendsure_user_profile',
    'attendsure_user',
    'attendsure_role',
    'attendsure_teacher_on_duty',
  ]).catch(() => {});

  await clearUserScopedStorageCaches({
    preserveOfflineQueues: Boolean(options.preserveOfflineQueues),
  });

  const store = getSecureStore();
  if (store) {
    try {
      await store.deleteItemAsync(AUTH_TOKEN_KEY);
    } catch {}
    try {
      await store.deleteItemAsync(REFRESH_TOKEN_KEY);
    } catch {}
  }
}

export interface TokenRefreshResult {
  accessToken: string | null;
  rejectedByServer: boolean;
  offline: boolean;
}

let inFlightRefreshPromise: Promise<TokenRefreshResult> | null = null;

/**
 * Exchanges the stored JWT refresh token for a fresh JWT access token.
 * Distinguishes server rejection (HTTP 400/401/403) from offline/network errors
 * so Airplane Mode or temporary signal drops never log the teacher out.
 */
export async function refreshAccessTokenDetailed(): Promise<TokenRefreshResult> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = (async (): Promise<TokenRefreshResult> => {
    const refreshToken = await readStoredRefreshToken();
    if (!refreshToken) {
      return { accessToken: null, rejectedByServer: true, offline: false };
    }

    try {
      const baseUrl = cleanUrl(await getServerBaseUrl());
      if (!/^https?:\/\//i.test(baseUrl)) {
        return { accessToken: null, rejectedByServer: false, offline: true };
      }

      const res = await axios.post<{ access?: string; refresh?: string }>(
        `${baseUrl}/api/v1/accounts/token/refresh/`,
        { refresh: refreshToken },
        {
          timeout: 8000,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
        }
      );

      const nextAccess = sanitizeToken(res.data?.access);
      const nextRefresh = sanitizeToken(res.data?.refresh) || refreshToken;
      if (!nextAccess) {
        return { accessToken: null, rejectedByServer: true, offline: false };
      }

      await saveAuthTokens(nextAccess, nextRefresh);
      return { accessToken: nextAccess, rejectedByServer: false, offline: false };
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 400 || status === 401 || status === 403) {
        return { accessToken: null, rejectedByServer: true, offline: false };
      }
      return { accessToken: null, rejectedByServer: false, offline: true };
    } finally {
      inFlightRefreshPromise = null;
    }
  })();

  return inFlightRefreshPromise;
}

/**
 * Exchanges the stored JWT refresh token for a fresh JWT access token.
 * Deduplicates concurrent callers so only one refresh request runs at a time.
 */
export async function refreshAccessToken(): Promise<string | null> {
  const result = await refreshAccessTokenDetailed();
  return result.accessToken;
}

/**
 * Returns a valid JWT access token, silently refreshing when expiring soon.
 * Falls back to the stored token while offline so Airplane Mode never wipes the session.
 */
export async function getValidAccessToken(forceRefresh = false): Promise<string | null> {
  const access = await readStoredAccessToken();
  if (!forceRefresh && access && isJwtString(access) && !isJwtExpiringSoon(access)) {
    return access;
  }
  const refreshed = await refreshAccessTokenDetailed();
  if (refreshed.accessToken) return refreshed.accessToken;
  if (refreshed.rejectedByServer) {
    await clearStoredAuthTokens({ preserveOfflineQueues: true }).catch(() => {});
    notifyAuthExpired();
    return null;
  }
  if (access && isJwtString(access)) return access;
  return null;
}

export async function hasStoredJwtSession(): Promise<boolean> {
  const [access, refresh] = await Promise.all([readStoredAccessToken(), readStoredRefreshToken()]);
  return isJwtString(access) || isJwtString(refresh);
}

function isSameServerOrigin(requestUrl: string, baseUrl: string): boolean {
  if (!requestUrl.startsWith('http://') && !requestUrl.startsWith('https://')) {
    return true;
  }
  try {
    return new URL(requestUrl).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

function isAuthLifecyclePath(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('/login') ||
    lower.includes('/logout') ||
    lower.includes('/token/refresh')
  );
}

export const apiClient = axios.create({
  timeout: 8000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    // 1. Resolve and sanitize base URL (guarantees no trailing slashes or /api)
    const rawBaseUrl = await getServerBaseUrl();
    const resolvedBase = cleanUrl(rawBaseUrl);
    config.baseURL = resolvedBase;

    // 2. Prevent duplicate /api/ prefixes and path traversal
    const requestPath = config.url || '';
    const isAbsoluteUrl = requestPath.startsWith('http://') || requestPath.startsWith('https://');
    if (!isAbsoluteUrl) {
      const sanitized = requestPath
        .replace(/^\/+/, '')
        .replace(/\.\.\//g, '')
        .replace(/^(api\/)+/i, '');
      config.url = `/api/${sanitized}`;
    }

    // 2B. Let Axios / React Native set the multipart boundary automatically for FormData uploads
    if (typeof FormData !== 'undefined' && config.data instanceof FormData && config.headers) {
      if (typeof (config.headers as { delete?: (name: string) => void }).delete === 'function') {
        (config.headers as { delete: (name: string) => void }).delete('Content-Type');
        (config.headers as { delete: (name: string) => void }).delete('content-type');
      } else {
        delete (config.headers as Record<string, unknown>)['Content-Type'];
        delete (config.headers as Record<string, unknown>)['content-type'];
      }
    }

    // 3. Attach JWT Bearer token ONLY to requests targeting our own AttendSure server
    const resolvedPath = String(config.url || '');
    if (
      isSameServerOrigin(requestPath, resolvedBase) &&
      !isAuthLifecyclePath(resolvedPath) &&
      config.headers &&
      !config.headers.Authorization
    ) {
      const token = await getValidAccessToken(false);
      if (token && isJwtString(token)) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }

    return config;
  },
  (error) => Promise.reject(error)
);

apiClient.interceptors.response.use(
  (response) => {
    syncServerClockFromHeaders(response.headers as Record<string, unknown>);
    if (
      response.data &&
      typeof response.data === 'object' &&
      'server_time_ms' in response.data
    ) {
      syncServerClockFromMs((response.data as { server_time_ms?: unknown }).server_time_ms);
    }
    markServerReachable(response.config?.baseURL);
    return response;
  },
  async (error: AxiosError) => {
    if (error.response?.headers) {
      syncServerClockFromHeaders(error.response.headers as Record<string, unknown>);
    }
    // Never retry or invalidate server cache when a request was intentionally cancelled on unmount
    if (axios.isCancel(error) || error.code === 'ERR_CANCELED') {
      return Promise.reject(error);
    }

    const originalRequest = error.config as
      | (InternalAxiosRequestConfig & {
          _retryCount?: number;
          _authRefreshed?: boolean;
        })
      | undefined;

    // Silent JWT refresh on 401 Unauthorized (except login/logout/refresh endpoints)
    if (error.response?.status === 401 && originalRequest) {
      const reqUrl = String(originalRequest.url || '');
      if (!isAuthLifecyclePath(reqUrl)) {
        if (!originalRequest._authRefreshed) {
          originalRequest._authRefreshed = true;
          const refreshOutcome = await refreshAccessTokenDetailed();
          if (refreshOutcome.accessToken) {
            originalRequest.headers = originalRequest.headers || {};
            originalRequest.headers.Authorization = `Bearer ${refreshOutcome.accessToken}`;
            return apiClient(originalRequest);
          }
          // Only sign out if the server explicitly rejected the refresh token — never on offline/network drop.
          // Preserve unsynced offline QR scans so signing back in uploads them safely without data loss.
          if (refreshOutcome.rejectedByServer) {
            await clearStoredAuthTokens({ preserveOfflineQueues: true });
            notifyAuthExpired();
          }
          return Promise.reject(error);
        }

        await clearStoredAuthTokens({ preserveOfflineQueues: true });
        notifyAuthExpired();
      }
      return Promise.reject(error);
    }

    // Automated failover if network times out or drops (safe idempotent requests only unless explicitly opted in)
    const isNetworkError =
      !error.response ||
      error.code === 'ECONNABORTED' ||
      error.message?.includes('Network Error') ||
      error.message?.includes('timeout');

    const reqMethod = String(originalRequest?.method || 'get').toUpperCase();
    const isSafeRetryMethod =
      reqMethod === 'GET' ||
      reqMethod === 'HEAD' ||
      reqMethod === 'OPTIONS' ||
      Boolean((originalRequest as { _allowNetworkRetry?: boolean } | undefined)?._allowNetworkRetry);

    if (isNetworkError && originalRequest && isSafeRetryMethod) {
      originalRequest._retryCount = originalRequest._retryCount || 0;

      if (originalRequest._retryCount < 1) {
        originalRequest._retryCount += 1;
        invalidateServerCache();

        try {
          const newBaseUrl = await resolveFastestServer();
          originalRequest.baseURL = cleanUrl(newBaseUrl);
          return apiClient(originalRequest);
        } catch (discoveryError) {
          return Promise.reject(discoveryError);
        }
      }
    }

    return Promise.reject(error);
  }
);

export default apiClient;
