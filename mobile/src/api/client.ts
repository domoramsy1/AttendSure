// AttendSure - Mobile API Client with JWT Refresh & Automated Failover
// File: D:\AttendSure\mobile\src\api\client.ts

import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { Buffer } from 'buffer';
import { DeviceEventEmitter, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import type * as SecureStoreType from 'expo-secure-store';
import type NetInfoType from '@react-native-community/netinfo';
import { dbClearAllOfflineTables } from '../services/offlineDb';
import {
  getServerBaseUrl,
  resolveFastestServer,
  invalidateServerCache,
  markServerReachable,
  cleanUrl,
} from '../services/configService';
import {
  getServerNowMs,
  syncServerClockFromHeaders,
  syncServerClockFromMs,
} from '../utils/formatters';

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
export const SECURE_USER_PROFILE_KEY = 'attendsure_user_profile_secure';
const LEGACY_TOKEN_KEYS = ['user_token', 'attendsure_token'];
const ACCESS_REFRESH_WINDOW_SECONDS = 60;

let cachedNetInfo: typeof NetInfoType | null | undefined;
function getNetInfoModule(): typeof NetInfoType | null {
  if (cachedNetInfo !== undefined) return cachedNetInfo;
  if (Platform.OS === 'web') {
    cachedNetInfo = null;
    return null;
  }
  try {
    const mod = require('@react-native-community/netinfo');
    cachedNetInfo = (mod?.default ?? mod) as typeof NetInfoType;
  } catch {
    cachedNetInfo = null;
  }
  return cachedNetInfo;
}

let liveConnectedState: boolean | null = null;
let connectivityListenerAttached = false;

export function setDeviceConnectivityHint(connected: boolean): void {
  liveConnectedState = Boolean(connected);
}

function ensureConnectivityListener(): void {
  if (connectivityListenerAttached || Platform.OS === 'web') return;
  connectivityListenerAttached = true;
  let hasPrimaryNetInfo = false;
  try {
    const netInfo = getNetInfoModule();
    if (netInfo && typeof netInfo.addEventListener === 'function') {
      hasPrimaryNetInfo = true;
      netInfo.addEventListener((state) => {
        if (state.type === 'none' || state.isConnected === false) {
          liveConnectedState = false;
        } else if (state.isConnected === true) {
          liveConnectedState = true;
        }
      });
    }
  } catch {}
  if (!hasPrimaryNetInfo) {
    try {
      Network.addNetworkStateListener((state) => {
        if (state.type === Network.NetworkStateType.NONE || state.isConnected === false) {
          liveConnectedState = false;
        } else if (state.isConnected === true) {
          liveConnectedState = true;
        }
      });
    } catch {}
  }
}

/**
 * Checks whether the phone currently has a Wi-Fi or cellular radio link.
 * Never treats transient unknown states as offline, but immediately returns false
 * when Wi-Fi and mobile data are turned off so offline periods never trigger logouts
 * or spawn dead OkHttp network sockets.
 */
export async function isDeviceConnected(): Promise<boolean> {
  ensureConnectivityListener();
  if (Platform.OS === 'web') {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      liveConnectedState = navigator.onLine;
      return navigator.onLine;
    }
    liveConnectedState = true;
    return true;
  }
  try {
    const netInfo = getNetInfoModule();
    if (netInfo && typeof netInfo.fetch === 'function') {
      const state = await netInfo.fetch();
      if (state.type === 'none' || state.isConnected === false) {
        liveConnectedState = false;
        return false;
      }
      if (state.isConnected === true) {
        liveConnectedState = true;
        return true;
      }
    }
  } catch {}
  try {
    const state = await Network.getNetworkStateAsync();
    if (state.type === Network.NetworkStateType.NONE || state.isConnected === false) {
      liveConnectedState = false;
      return false;
    }
    const online = Boolean(state.isConnected);
    liveConnectedState = online;
    return online;
  } catch {
    return liveConnectedState !== false;
  }
}

/**
 * Confirms that a refresh-endpoint failure was a genuine HTTP 401 JSON rejection
 * from the Django JWT refresh endpoint (token invalid, expired, or revoked) —
 * NEVER a network drop, timeout, captive portal HTML page, 403/429 proxy page, or 5xx error.
 */
function isConfirmedRefreshRejection(err: unknown): boolean {
  const response = (err as { response?: { status?: number; data?: unknown } })?.response;
  if (!response || response.status !== 401) {
    return false;
  }
  const data = response.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  const record = data as Record<string, unknown>;
  return (
    'detail' in record ||
    'code' in record ||
    'error' in record ||
    'error_code' in record ||
    'message' in record
  );
}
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
    const nowSeconds = Math.floor(getServerNowMs() / 1000);
    return payload.exp - nowSeconds <= bufferSeconds;
  } catch {
    return false;
  }
}

// In-memory session cache backed by hardware SecureStore to avoid hammering Android KeyStore
// on every API request and protect against transient Samsung/Android Keymaster read glitches.
let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;
let authSessionGeneration = 0;

function extractBearerToken(headers: unknown): string | null {
  if (!headers || typeof headers !== 'object') return null;
  let raw: unknown;
  if (typeof (headers as { get?: unknown }).get === 'function') {
    const getter = (headers as { get: (name: string) => unknown }).get.bind(headers);
    raw = getter('Authorization') ?? getter('authorization');
  } else {
    const rec = headers as Record<string, unknown>;
    raw = rec.Authorization ?? rec.authorization;
  }
  if (typeof raw !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? sanitizeToken(match[1]) : null;
}

function setAuthorizationHeader(headers: unknown, token: string): void {
  if (!headers || typeof headers !== 'object') return;
  const bearer = `Bearer ${token}`;
  if (typeof (headers as { set?: unknown }).set === 'function') {
    (headers as { set: (name: string, value: string) => void }).set('Authorization', bearer);
    return;
  }
  const rec = headers as Record<string, unknown>;
  delete rec.authorization;
  rec.Authorization = bearer;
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
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      val = await store.getItemAsync(key);
      break;
    } catch {
      if (attempt === 1) {
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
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
  const cleanAccess = sanitizeToken(accessToken);
  const cleanRefresh = sanitizeToken(refreshToken);
  if (!cleanAccess) return;

  await secureWrite(AUTH_TOKEN_KEY, cleanAccess);
  if (cleanRefresh) {
    await secureWrite(REFRESH_TOKEN_KEY, cleanRefresh);
  }

  memoryAccessToken = cleanAccess;
  if (cleanRefresh) {
    memoryRefreshToken = cleanRefresh;
  }
  authSessionGeneration += 1;
}

export async function readStoredAccessToken(): Promise<string | null> {
  if (memoryAccessToken) {
    return memoryAccessToken;
  }

  const primary = await secureRead(AUTH_TOKEN_KEY);
  if (primary) {
    memoryAccessToken = primary;
    return primary;
  }

  if (Platform.OS !== 'web') {
    // Clean up obsolete legacy plaintext token keys without trusting them
    await AsyncStorage.multiRemove(LEGACY_TOKEN_KEYS).catch(() => {});
    return null;
  }

  for (const legacyKey of LEGACY_TOKEN_KEYS) {
    const legacy = sanitizeToken(await AsyncStorage.getItem(legacyKey).catch(() => null));
    if (legacy) {
      memoryAccessToken = legacy;
      return legacy;
    }
  }
  return null;
}

export async function readStoredRefreshToken(): Promise<string | null> {
  if (memoryRefreshToken) {
    return memoryRefreshToken;
  }
  const stored = await secureRead(REFRESH_TOKEN_KEY);
  if (stored) {
    memoryRefreshToken = stored;
  }
  return stored;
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

export async function saveCachedUserProfileSecure(serializedUserJson: string): Promise<void> {
  if (!serializedUserJson) return;
  await AsyncStorage.setItem('attendsure_user_profile', serializedUserJson).catch(() => {});
  if (Platform.OS === 'web') return;
  const store = getSecureStore();
  if (!store) return;
  try {
    // SecureStore handles small payloads cleanly; skip if oversized (e.g. long data URLs)
    if (serializedUserJson.length <= 1800) {
      await store.setItemAsync(SECURE_USER_PROFILE_KEY, serializedUserJson, {
        keychainAccessible: store.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      });
    }
  } catch {}
}

export async function readCachedUserProfileSecure(): Promise<string | null> {
  const primary = await AsyncStorage.getItem('attendsure_user_profile').catch(() => null);
  if (primary) return primary;
  if (Platform.OS === 'web') return null;
  const store = getSecureStore();
  if (!store) return null;
  try {
    const backup = await store.getItemAsync(SECURE_USER_PROFILE_KEY);
    if (backup) {
      await AsyncStorage.setItem('attendsure_user_profile', backup).catch(() => {});
      return backup;
    }
  } catch {}
  return null;
}

export async function clearUserScopedStorageCaches(
  options: { preserveOfflineQueues?: boolean } = {}
): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    const dynamicKeys = allKeys.filter((k) =>
      USER_SCOPED_PREFIXES.some((prefix) => k.startsWith(prefix)) ||
      k.startsWith('attendsure_cached_report_sections_')
    );
    const staticKeys = options.preserveOfflineQueues
      ? USER_SCOPED_STATIC_CACHE_KEYS.filter((k) => !OFFLINE_QUEUE_KEYS.has(k))
      : USER_SCOPED_STATIC_CACHE_KEYS;
    const toRemove = Array.from(new Set([...staticKeys, ...dynamicKeys]));
    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove).catch(() => {});
    }
    if (!options.preserveOfflineQueues) {
      await dbClearAllOfflineTables().catch(() => {});
    }
    DeviceEventEmitter.emit(OFFLINE_QUEUE_CHANGED_EVENT);
  } catch {}
}

export async function clearStoredAuthTokens(
  options: { preserveOfflineQueues?: boolean } = {}
): Promise<void> {
  memoryAccessToken = null;
  memoryRefreshToken = null;
  authSessionGeneration += 1;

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
    try {
      await store.deleteItemAsync(SECURE_USER_PROFILE_KEY);
    } catch {}
  }
}

export interface TokenRefreshResult {
  accessToken: string | null;
  rejectedByServer: boolean;
  offline: boolean;
}

let inFlightRefreshPromise: Promise<TokenRefreshResult> | null = null;

export interface TokenRefreshOptions {
  forceAttempt?: boolean;
  fromUnauthorizedResponse?: boolean;
}

/**
 * Exchanges the stored JWT refresh token for a fresh JWT access token.
 * Distinguishes server rejection (HTTP 401) from offline/network errors
 * so Airplane Mode or temporary signal drops never log the teacher out.
 * When online and Django explicitly returned HTTP 401 while no refresh token
 * exists anywhere on the device, marks the session expired (preserving offline queues)
 * so the app never stays stuck in an unauthenticated 401 loop.
 */
export async function refreshAccessTokenDetailed(
  failedAccessToken?: string | null,
  options: TokenRefreshOptions = {}
): Promise<TokenRefreshResult> {
  const { forceAttempt = false, fromUnauthorizedResponse = false } = options;
  const cleanFailedAccess = sanitizeToken(failedAccessToken);
  if (cleanFailedAccess) {
    const currentAccess = await readStoredAccessToken();
    if (
      currentAccess &&
      currentAccess !== cleanFailedAccess &&
      isJwtString(currentAccess) &&
      !isJwtExpiringSoon(currentAccess)
    ) {
      return { accessToken: currentAccess, rejectedByServer: false, offline: false };
    }
  }

  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  const refreshStartGeneration = authSessionGeneration;

  inFlightRefreshPromise = (async (): Promise<TokenRefreshResult> => {
    // Never attempt remote token refresh while Wi-Fi and mobile data are off unless explicitly forced
    const connected = forceAttempt ? true : await isDeviceConnected();
    if (!connected) {
      return { accessToken: null, rejectedByServer: false, offline: true };
    }

    let refreshToken = await readStoredRefreshToken();
    if (!refreshToken) {
      // Retry once after brief pause in case Android KeyStore was waking up from screen lock
      await new Promise((resolve) => setTimeout(resolve, 80));
      refreshToken = await readStoredRefreshToken();
    }
    if (!refreshToken) {
      if (fromUnauthorizedResponse) {
        // Server confirmed 401 while online and no refresh token exists to recover the session
        return { accessToken: null, rejectedByServer: true, offline: false };
      }
      // Never auto-logout on a transient KeyStore read miss without a live 401 confirmation
      return { accessToken: null, rejectedByServer: false, offline: true };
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

      syncServerClockFromHeaders(res.headers as Record<string, unknown>);
      setDeviceConnectivityHint(true);

      // Never overwrite tokens if the user signed out or switched accounts while refresh was in flight
      if (authSessionGeneration !== refreshStartGeneration) {
        const latestAccess = await readStoredAccessToken();
        return {
          accessToken: latestAccess && isJwtString(latestAccess) ? latestAccess : null,
          rejectedByServer: false,
          offline: false,
        };
      }

      const nextAccess = sanitizeToken(res.data?.access);
      const nextRefresh = sanitizeToken(res.data?.refresh) || refreshToken;
      if (!nextAccess) {
        // Malformed or proxy-rewritten 200 response: treat as offline/retryable, never wipe session
        return { accessToken: null, rejectedByServer: false, offline: true };
      }

      await saveAuthTokens(nextAccess, nextRefresh);
      return { accessToken: nextAccess, rejectedByServer: false, offline: false };
    } catch (err: unknown) {
      if (authSessionGeneration !== refreshStartGeneration) {
        const latestAccess = await readStoredAccessToken();
        return {
          accessToken: latestAccess && isJwtString(latestAccess) ? latestAccess : null,
          rejectedByServer: false,
          offline: false,
        };
      }
      if (isConfirmedRefreshRejection(err)) {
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
export async function getValidAccessToken(
  forceRefresh = false,
  options: TokenRefreshOptions = {}
): Promise<string | null> {
  const startGeneration = authSessionGeneration;
  const access = await readStoredAccessToken();
  if (!forceRefresh && access && isJwtString(access) && !isJwtExpiringSoon(access)) {
    return access;
  }
  const refreshed = await refreshAccessTokenDetailed(forceRefresh ? null : access, options);
  if (refreshed.accessToken) return refreshed.accessToken;
  if (refreshed.rejectedByServer && authSessionGeneration === startGeneration) {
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

function isPublicUnauthenticatedPath(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    isAuthLifecyclePath(lower) ||
    lower.includes('/health/db') ||
    lower.includes('/public-branding') ||
    lower.includes('/demo-status') ||
    lower.includes('/demo-login')
  );
}

apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const extConfig = config as InternalAxiosRequestConfig & {
      _bypassOfflineCheck?: boolean;
    };

    // 0. Fast-fail cleanly when Wi-Fi and mobile data are off so background timers
    // never open dead OkHttp sockets, DNS threads, or 8-second hangs while offline.
    // Manual "Sync Now" / forced reconnect attempts may bypass stale NetInfo cache.
    if (!extConfig._bypassOfflineCheck) {
      const onlineNow = liveConnectedState === true ? true : await isDeviceConnected();
      if (!onlineNow) {
        return Promise.reject(
          new AxiosError(
            'Offline mode — phone has no active internet connection.',
            'ERR_OFFLINE',
            config
          )
        );
      }
    }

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
      const token = await getValidAccessToken(false, {
        forceAttempt: Boolean(extConfig._bypassOfflineCheck),
      });
      if (token && isJwtString(token)) {
        config.headers.Authorization = `Bearer ${token}`;
      } else if (!isPublicUnauthenticatedPath(resolvedPath)) {
        // Guard against zombie unauthenticated 401 request storms when tokens were already
        // revoked/cleared (e.g., by a background task). Retry KeyStore once before failing cleanly.
        await new Promise((resolve) => setTimeout(resolve, 80));
        const hasSession = await hasStoredJwtSession().catch(() => false);
        if (!hasSession) {
          notifyAuthExpired();
          return Promise.reject(
            new AxiosError(
              'Your sign-in session expired. Please sign in again — all saved offline records remain safe on this phone.',
              'ERR_AUTH_REQUIRED',
              config
            )
          );
        }
      }
    }

    return config;
  },
  (error) => Promise.reject(error)
);

apiClient.interceptors.response.use(
  (response) => {
    setDeviceConnectivityHint(true);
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
    // Never retry or invalidate server cache when a request was intentionally cancelled
    // on unmount or short-circuited while the phone is offline or unauthenticated.
    if (
      axios.isCancel(error) ||
      error.code === 'ERR_CANCELED' ||
      error.code === 'ERR_OFFLINE' ||
      error.code === 'ERR_AUTH_REQUIRED'
    ) {
      return Promise.reject(error);
    }

    const originalRequest = error.config as
      | (InternalAxiosRequestConfig & {
          _retryCount?: number;
          _authRefreshed?: boolean;
          _bypassOfflineCheck?: boolean;
        })
      | undefined;

    // Silent JWT refresh on 401 Unauthorized (except login/logout/refresh endpoints)
    if (error.response?.status === 401 && originalRequest) {
      const reqUrl = String(originalRequest.url || '');
      if (!isAuthLifecyclePath(reqUrl)) {
        const failedAccessToken = extractBearerToken(originalRequest.headers);
        const startGeneration = authSessionGeneration;

        if (!originalRequest._authRefreshed) {
          originalRequest._authRefreshed = true;
          const refreshOutcome = await refreshAccessTokenDetailed(failedAccessToken, {
            forceAttempt: Boolean(originalRequest._bypassOfflineCheck),
            fromUnauthorizedResponse: true,
          });
          if (refreshOutcome.accessToken) {
            originalRequest.headers = originalRequest.headers || ({} as InternalAxiosRequestConfig['headers']);
            setAuthorizationHeader(originalRequest.headers, refreshOutcome.accessToken);
            return apiClient(originalRequest);
          }
          // Only sign out if the server explicitly rejected the refresh token (or no refresh token
          // exists to recover a live server 401) for the CURRENT session — never on offline drops.
          // Preserve unsynced offline QR scans & GPS pings so signing back in uploads them safely.
          if (refreshOutcome.rejectedByServer && authSessionGeneration === startGeneration) {
            await clearStoredAuthTokens({ preserveOfflineQueues: true });
            notifyAuthExpired();
          }
          return Promise.reject(error);
        }

        // Never clear tokens on a second 401 without an explicit HTTP 401 JSON rejection
        // from the refresh endpoint (offline drops or transient 401 races must preserve the session).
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
      // Never probe or retry dead requests while the phone has no Wi-Fi or mobile data
      const stillOnline = await isDeviceConnected().catch(() => false);
      if (!stillOnline) {
        return Promise.reject(error);
      }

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
