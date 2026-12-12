// AttendSure Web - Client
// File: D:\AttendSure\web\src\api\client.ts

/**
 * AttendSure Web API Client - Strict /api/v1/ Enforcement, Request Deduplication & JWT Layer
 * File: web/src/api/client.ts
 */

import axios, {
  AxiosError,
  CanceledError,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { API_ROUTES } from './routes';
import { canViewTab, type PermissionUser } from '../utils/permissions';
import {
  getServerNowMs,
  syncServerClockFromHeaders,
  syncServerClockFromMs,
} from '../utils/timeFormat';
import {
  clearPrivateOfflineStore,
  getOfflineRecord,
  setOfflineRecord,
} from '../utils/offlineStore';

const FRESH_TTL_MS = 25_000;
const STALE_TTL_MS = 120_000;
const MAX_CACHE_ENTRIES = 150;

interface CacheEntry {
  freshUntil: number;
  staleUntil: number;
  response: AxiosResponse;
}

type CacheListener = (data: unknown) => void;

const responseCache = new Map<string, CacheEntry>();
const inflightGetMap = new Map<string, Promise<AxiosResponse>>();
const cacheListeners = new Map<string, Set<CacheListener>>();
const cacheClearHooks = new Set<() => void>();
let cacheGeneration = 0;
const warmupTimers: Array<ReturnType<typeof setTimeout>> = [];

export const registerApiCacheClearListener = (fn: () => void): (() => void) => {
  cacheClearHooks.add(fn);
  return () => {
    cacheClearHooks.delete(fn);
  };
};

const runCacheClearHooks = (): void => {
  cacheClearHooks.forEach((fn) => {
    try {
      fn();
    } catch {
      // Isolate listener errors
    }
  });
};

const clearWarmupTimers = (): void => {
  while (warmupTimers.length > 0) {
    const id = warmupTimers.pop();
    if (id !== undefined) clearTimeout(id);
  }
};

const notifyCacheListeners = (key: string, data: unknown): void => {
  const listeners = cacheListeners.get(key);
  if (!listeners) return;
  listeners.forEach((fn) => {
    try {
      fn(data);
    } catch {
      // Isolate listener errors
    }
  });
};

const pruneCacheIfNeeded = (): void => {
  if (responseCache.size <= MAX_CACHE_ENTRIES) return;
  const oldestKey = responseCache.keys().next().value;
  if (oldestKey) responseCache.delete(oldestKey);
};

export const clearApiClientCache = (): void => {
  cacheGeneration += 1;
  responseCache.clear();
  inflightGetMap.clear();
  lastWarmupUser = '';
  clearWarmupTimers();
  runCacheClearHooks();
};

export const invalidateApiCache = (): void => {
  cacheGeneration += 1;
  responseCache.clear();
  inflightGetMap.clear();
  runCacheClearHooks();
};

const invalidateCacheForPath = (pathFragment: string): void => {
  for (const key of Array.from(responseCache.keys())) {
    if (key.includes(pathFragment)) {
      responseCache.delete(key);
    }
  }
  for (const key of Array.from(inflightGetMap.keys())) {
    if (key.includes(pathFragment)) {
      inflightGetMap.delete(key);
    }
  }
};

const isTelemetryOrReadStatePost = (reqUrl: string): boolean =>
  reqUrl.includes('/accounts/notifications/mark-seen/') ||
  reqUrl.includes('/reports/audit-logs/');

export const isLocalOrLanHost = (hostname: string): boolean => {
  const cleanHost = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    cleanHost === 'localhost' ||
    cleanHost === '127.0.0.1' ||
    cleanHost === '::1' ||
    cleanHost === 'macasandig.attendsure.com.ph' ||
    cleanHost.startsWith('192.168.') ||
    cleanHost.startsWith('10.') ||
    cleanHost.endsWith('.local') ||
    cleanHost.endsWith('.lan') ||
    cleanHost.endsWith('.localdomain')
  ) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(cleanHost);
  if (m172) {
    const secondOctet = Number(m172[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }
  return false;
};

const isLocalSchoolDevOrigin = (protocol: string, hostname: string): boolean =>
  protocol === 'http:' && hostname.toLowerCase() === 'macasandig.attendsure.com.ph';

export const DESKTOP_SERVER_STORAGE_KEY = 'attendsure_desktop_server_url';
export const PRODUCTION_DESKTOP_API_URL = 'https://attendsure.app';

const normalizeConfiguredOrigin = (rawUrl?: string | null): string => {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed.replace(/\/+$/, '').replace(/\/api(\/v1)?$/i, '');
};

export interface WebServerUrlValidation {
  ok: boolean;
  normalized?: string;
  mode?: 'remote' | 'local';
  error?: string;
}

export const validateWebServerUrl = (rawUrl?: string | null): WebServerUrlValidation => {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      ok: false,
      error:
        'Enter a Cloudflare Tunnel HTTPS link (e.g., https://attendsure.app) or local school Wi-Fi address (e.g., http://192.168.100.9:8000).',
    };
  }
  const trimmed = rawUrl.trim();
  if (/\s/.test(trimmed) || /^(javascript|data|file|vbscript|blob):/i.test(trimmed)) {
    return { ok: false, error: 'That server address format is not allowed.' };
  }
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : isLocalOrLanHost(trimmed.split(':')[0].split('/')[0])
      ? `http://${trimmed}`
      : `https://${trimmed}`;

  const cleaned = normalizeConfiguredOrigin(withScheme);
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return {
      ok: false,
      error: 'Please enter a valid web address such as https://attendsure.app or http://192.168.100.9:8000.',
    };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only https:// (Cloudflare / remote) and http:// (local school LAN) are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Server address cannot contain credentials.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLan = isLocalOrLanHost(host);
  if (parsed.protocol === 'http:' && !isLan) {
    return {
      ok: false,
      error: 'Remote internet addresses must use https:// (Cloudflare Tunnel). Use http:// only for local school LAN IPs.',
    };
  }
  const portPart =
    parsed.port &&
    !((parsed.protocol === 'http:' && parsed.port === '80') || (parsed.protocol === 'https:' && parsed.port === '443'))
      ? `:${parsed.port}`
      : '';
  return {
    ok: true,
    normalized: `${parsed.protocol}//${host}${portPart}`,
    mode: isLan ? 'local' : 'remote',
  };
};

export const getSavedServerOverride = (): string => {
  // Never honor runtime client-side server overrides in production builds;
  // production builds connect strictly via build-time environment config (.env.production).
  if (!import.meta.env.DEV) {
    return '';
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeConfiguredOrigin(window.localStorage.getItem(DESKTOP_SERVER_STORAGE_KEY));
    }
  } catch {
    // Ignore storage access errors
  }
  return '';
};

export const setSavedServerOverride = (rawUrl: string): WebServerUrlValidation => {
  const checked = validateWebServerUrl(rawUrl);
  if (!checked.ok || !checked.normalized) return checked;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(DESKTOP_SERVER_STORAGE_KEY, checked.normalized);
    }
    clearApiClientCache();
  } catch {
    return { ok: false, error: 'Could not save server address in browser storage.' };
  }
  return checked;
};

export const clearSavedServerOverride = (): void => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(DESKTOP_SERVER_STORAGE_KEY);
    }
    clearApiClientCache();
  } catch {
    // Ignore storage errors
  }
};

export const testWebServerConnection = async (
  rawUrl?: string
): Promise<{ ok: boolean; message: string; pingMs: number; resolvedUrl: string }> => {
  let target = resolveBaseUrl();
  if (rawUrl && rawUrl.trim()) {
    const checked = validateWebServerUrl(rawUrl);
    if (!checked.ok || !checked.normalized) {
      return { ok: false, message: checked.error || 'Invalid server address.', pingMs: 0, resolvedUrl: '' };
    }
    target = checked.normalized;
  }
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${target}/api/v1/health/db/`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const pingMs = Date.now() - started;
    if (res.status >= 200 && res.status < 400) {
      return {
        ok: true,
        message: `Connected to AttendSure server (${pingMs} ms)`,
        pingMs,
        resolvedUrl: target,
      };
    }
    return {
      ok: false,
      message: `Server responded with HTTP ${res.status}.`,
      pingMs,
      resolvedUrl: target,
    };
  } catch {
    return {
      ok: false,
      message: 'Could not reach that server address. Check that the school server or Cloudflare Tunnel is running.',
      pingMs: Date.now() - started,
      resolvedUrl: target,
    };
  } finally {
    clearTimeout(timer);
  }
};

export const getConfiguredCloudflareUrl = (): string =>
  normalizeConfiguredOrigin(import.meta.env.VITE_CLOUDFLARE_TUNNEL_URL) ||
  normalizeConfiguredOrigin(import.meta.env.VITE_DESKTOP_API_URL) ||
  PRODUCTION_DESKTOP_API_URL;

export const getConfiguredLocalWebUrl = (): string =>
  normalizeConfiguredOrigin(import.meta.env.VITE_LOCAL_API_URL);

const resolveDesktopBaseUrl = (): string => {
  const savedDesktopUrl = getSavedServerOverride();
  if (savedDesktopUrl) return savedDesktopUrl;

  const tunnelEnvUrl = normalizeConfiguredOrigin(import.meta.env.VITE_CLOUDFLARE_TUNNEL_URL);
  if (tunnelEnvUrl) return tunnelEnvUrl;

  const desktopEnvUrl = normalizeConfiguredOrigin(import.meta.env.VITE_DESKTOP_API_URL);
  if (desktopEnvUrl) return desktopEnvUrl;

  const localEnvUrl = getConfiguredLocalWebUrl();
  if (localEnvUrl) return localEnvUrl;

  return PRODUCTION_DESKTOP_API_URL;
};

export const resolveBaseUrl = (): string => {
  // Honor explicit manual override saved via ServerConnectionModal across Windows, macOS, Linux Desktop & Web
  const manualOverride = getSavedServerOverride();
  if (manualOverride) {
    return manualOverride;
  }

  const envUrl = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL;
  const normalizedEnvUrl = normalizeConfiguredOrigin(envUrl);
  if (normalizedEnvUrl) {
    return normalizedEnvUrl;
  }

  if (typeof window !== 'undefined') {
    const { protocol, hostname, port } = window.location;
    if (
      protocol === 'app:' ||
      (window.attendSureDesktop?.isDesktopApp &&
        !isLocalOrLanHost(hostname) &&
        !isLocalSchoolDevOrigin(protocol, hostname))
    ) {
      return resolveDesktopBaseUrl();
    }
    // Standard HTTP/HTTPS ports (80/443) are served behind Cloudflare Tunnel, Nginx, or Vite proxy on the same origin.
    if (!port || port === '80' || port === '443') {
      return `${protocol}//${hostname}`;
    }
    if (
      hostname === 'attendsure.app' ||
      hostname.endsWith('.attendsure.app') ||
      hostname.includes('attendsure.ph') ||
      hostname.includes('attendsure.com.ph') ||
      hostname.includes('trycloudflare.com')
    ) {
      return `${protocol}//${hostname}:${port}`;
    }
    if (isLocalOrLanHost(hostname)) {
      return `${protocol}//${hostname}:8000`;
    }
    return `${protocol}//${hostname}:${port}`;
  }

  return 'http://127.0.0.1:8000';
};

export const resolveMediaUrl = (rawUrl?: string | null): string | null => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const activeBase = resolveBaseUrl();

  if (trimmed.startsWith('http://')) {
    const lower = trimmed.toLowerCase();
    const isTunnelHost =
      lower.includes('.trycloudflare.com/') ||
      lower.startsWith('http://attendsure.app/') ||
      lower.startsWith('http://www.attendsure.app/') ||
      lower.includes('.attendsure.app/');
    try {
      const parsed = new URL(trimmed);
      const parsedHost = parsed.hostname.toLowerCase();
      // Rewrite loopback http://127.0.0.1:8000/media/... onto active Cloudflare HTTPS origin
      if (
        (parsedHost === '127.0.0.1' || parsedHost === 'localhost') &&
        parsed.pathname.startsWith('/media/') &&
        activeBase.toLowerCase().startsWith('https://')
      ) {
        return `${activeBase}${parsed.pathname}${parsed.search}`;
      }
      if (typeof window !== 'undefined' && window.location.protocol === 'https:') {
        if (parsed.host.toLowerCase() === window.location.host.toLowerCase()) {
          return `https://${trimmed.slice('http://'.length)}`;
        }
      }
    } catch {
      // Fall through
    }
    if (isTunnelHost) {
      return `https://${trimmed.slice('http://'.length)}`;
    }
  }
  if (trimmed.startsWith('/media/') && typeof window !== 'undefined') {
    const manualOverride = getSavedServerOverride();
    if (
      manualOverride ||
      window.location.protocol === 'app:' ||
      window.attendSureDesktop?.isDesktopApp
    ) {
      return `${activeBase}${trimmed}`;
    }
  }
  return trimmed;
};

export const normalizeApiPath = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (/^(javascript|vbscript|data):/i.test(trimmed)) {
    throw new Error('Blocked unsafe URL protocol.');
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }

  let clean = trimmed
    .replace(/^\/+/, '')
    .replace(/\.\.\//g, '')
    .replace(/^(api\/)+/i, '');

  if (!clean.startsWith('v1/')) {
    clean = `v1/${clean}`;
  }

  return `/api/${clean}`;
};

const serializeParams = (params?: Record<string, unknown>): string => {
  if (!params || typeof params !== 'object') return '';
  const entries = Object.entries(params)
    .filter(([k, v]) => v !== undefined && v !== '' && k !== 'nocache' && k !== '_t' && k !== 'silent')
    .sort(([a], [b]) => a.localeCompare(b));
  return entries.length > 0 ? JSON.stringify(entries) : '';
};

export const buildApiCacheKey = (url: string, params?: Record<string, unknown>): string => {
  const normUrl = normalizeApiPath(url);
  const userScope =
    localStorage.getItem('attendsure_user_id') ||
    localStorage.getItem('attendsure_username') ||
    'guest';
  return `${userScope}:${normUrl}?${serializeParams(params)}`;
};

export function peekApiCache<T = unknown>(url: string, params?: Record<string, unknown>): T | undefined {
  const key = buildApiCacheKey(url, params);
  const hit = responseCache.get(key);
  if (!hit || hit.staleUntil <= Date.now()) return undefined;
  return hit.response.data as T;
}

export const subscribeApiCache = (
  url: string,
  params: Record<string, unknown> | undefined,
  listener: CacheListener
): (() => void) => {
  const key = buildApiCacheKey(url, params);
  let set = cacheListeners.get(key);
  if (!set) {
    set = new Set();
    cacheListeners.set(key, set);
  }
  set.add(listener);
  return () => {
    const current = cacheListeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) cacheListeners.delete(key);
  };
};

const clearStoredAuth = (): void => {
  const keys = [
    'attendsure_access',
    'attendsure_refresh',
    'attendsure_token',
    'auth_token',
    'token',
    'attendsure_username',
    'attendsure_teacher_name',
    'attendsure_teacher_id',
    'attendsure_role',
    'attendsure_user_id',
    'attendsure_user_photo',
    'attendsure_can_teach',
    'attendsure_is_superuser',
  ];
  keys.forEach((k) => localStorage.removeItem(k));
  lastWarmupUser = '';
  clearApiClientCache();
  void clearPrivateOfflineStore();
};

const apiClient = axios.create({
  timeout: Number(import.meta.env.VITE_API_TIMEOUT_MS) || 10000,
  headers: { 'Content-Type': 'application/json' },
});

interface RefreshOutcome {
  access: string | null;
  fatal: boolean;
}

let refreshPromise: Promise<RefreshOutcome> | null = null;

const isPublicOrAuthRoute = (reqUrl: string): boolean =>
  reqUrl.includes('/login/') ||
  reqUrl.includes('/logout/') ||
  reqUrl.includes('/token/') ||
  reqUrl.includes('/public-branding/') ||
  reqUrl.includes('/health/db/') ||
  reqUrl.includes('/demo-status/') ||
  reqUrl.includes('/demo-login/');

const isJwtExpiringSoon = (token: string, bufferSeconds = 60): boolean => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 - getServerNowMs() < bufferSeconds * 1000;
  } catch {
    return false;
  }
};

const isConfirmedRefreshRejection = (err: unknown): boolean => {
  const response = (err as AxiosError)?.response;
  if (!response || response.status !== 401) return false;
  const data = response.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const rec = data as Record<string, unknown>;
  return 'detail' in rec || 'code' in rec || 'error' in rec || 'error_code' in rec || 'message' in rec;
};

const executeTokenRefreshLocked = async (failedAccessToken?: string): Promise<RefreshOutcome> => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { access: null, fatal: false };
  }

  const initialRefresh = localStorage.getItem('attendsure_refresh')?.trim();
  if (!initialRefresh) return { access: null, fatal: true };

  // Re-check if another tab just rotated the token while we waited for the lock
  const currentAccess = localStorage.getItem('attendsure_access')?.trim() || '';
  if (
    currentAccess &&
    currentAccess !== failedAccessToken &&
    !isJwtExpiringSoon(currentAccess, 30)
  ) {
    return { access: currentAccess, fatal: false };
  }

  try {
    const res = await axios.post(
      `${resolveBaseUrl()}/api/v1/accounts/token/refresh/`,
      { refresh: initialRefresh },
      { timeout: 6000 }
    );
    const nextAccess = res.data?.access as string | undefined;
    const nextRefresh = res.data?.refresh as string | undefined;
    if (nextAccess) {
      // Do not clobber auth state if user logged out or switched account mid-refresh
      if (localStorage.getItem('attendsure_refresh')?.trim() === initialRefresh) {
        localStorage.setItem('attendsure_access', nextAccess);
        if (nextRefresh) localStorage.setItem('attendsure_refresh', nextRefresh);
        return { access: nextAccess, fatal: false };
      }
      const latestAccess = localStorage.getItem('attendsure_access')?.trim() || '';
      if (
        latestAccess &&
        latestAccess !== failedAccessToken &&
        !isJwtExpiringSoon(latestAccess, 30)
      ) {
        return { access: latestAccess, fatal: false };
      }
      return { access: null, fatal: false };
    }
    return { access: null, fatal: false };
  } catch (err) {
    const latestRefresh = localStorage.getItem('attendsure_refresh')?.trim() || '';
    if (latestRefresh && latestRefresh !== initialRefresh) {
      const latestAccess = localStorage.getItem('attendsure_access')?.trim() || '';
      if (
        latestAccess &&
        latestAccess !== failedAccessToken &&
        !isJwtExpiringSoon(latestAccess, 30)
      ) {
        return { access: latestAccess, fatal: false };
      }
      return { access: null, fatal: false };
    }
    // Only treat confirmed 401 JSON rejections from Django as fatal; preserve session offline or on proxy/5xx errors
    const fatal = isConfirmedRefreshRejection(err);
    return { access: null, fatal };
  }
};

const refreshJwtAccessToken = (failedAccessToken?: string): Promise<RefreshOutcome> => {
  const refreshToken = localStorage.getItem('attendsure_refresh')?.trim();
  if (!refreshToken) return Promise.resolve({ access: null, fatal: true });
  if (!refreshPromise) {
    const run = async (): Promise<RefreshOutcome> => {
      const webLocks =
        typeof navigator !== 'undefined'
          ? (navigator as Navigator & {
              locks?: {
                request: <T>(name: string, callback: () => Promise<T>) => Promise<T>;
              };
            }).locks
          : undefined;
      if (webLocks && typeof webLocks.request === 'function') {
        return webLocks.request('attendsure-jwt-refresh', () =>
          executeTokenRefreshLocked(failedAccessToken)
        );
      }
      return executeTokenRefreshLocked(failedAccessToken);
    };
    refreshPromise = run().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    config.baseURL = resolveBaseUrl();
    config.url = normalizeApiPath(config.url || '');

    const method = (config.method || 'get').toLowerCase();
    const reqUrl = config.url || '';
    if (method !== 'get') {
      if (reqUrl.includes('/accounts/notifications/mark-seen/')) {
        invalidateCacheForPath('/api/v1/accounts/notifications/');
      } else if (!isTelemetryOrReadStatePost(reqUrl)) {
        invalidateApiCache();
      }
    }

    const skipAuth = isPublicOrAuthRoute(reqUrl);

    if (config.headers && !config.headers.Authorization && !skipAuth) {
      let jwtAccess = localStorage.getItem('attendsure_access')?.trim().replace(/[\r\n]/g, '') || '';
      if (jwtAccess && isJwtExpiringSoon(jwtAccess)) {
        const refreshed = await refreshJwtAccessToken();
        if (refreshed.access) {
          jwtAccess = refreshed.access;
        }
      }
      if (jwtAccess && jwtAccess.split('.').length === 3) {
        config.headers.Authorization = `Bearer ${jwtAccess}`;
      }
    }

    return config;
  },
  (error) => Promise.reject(error)
);

type RetriableConfig = InternalAxiosRequestConfig & {
  _jwtRetried?: boolean;
};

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
    const method = (response.config.method || 'get').toLowerCase();
    const respUrl = response.config.url || '';
    if (method !== 'get') {
      if (respUrl.includes('/accounts/notifications/mark-seen/')) {
        invalidateCacheForPath('/api/v1/accounts/notifications/');
      } else if (!isTelemetryOrReadStatePost(respUrl)) {
        invalidateApiCache();
      }
    }
    return response;
  },
  async (error: AxiosError) => {
    if (error.response?.headers) {
      syncServerClockFromHeaders(error.response.headers as Record<string, unknown>);
    }
    const originalRequest = error.config as RetriableConfig | undefined;
    const reqUrl = originalRequest?.url || '';
    const skipAuth = isPublicOrAuthRoute(reqUrl);

    if (error.response?.status === 401 && originalRequest && !skipAuth) {
      const refreshToken = localStorage.getItem('attendsure_refresh')?.trim();
      let shouldForceLogout = !refreshToken;
      if (refreshToken && !originalRequest._jwtRetried) {
        originalRequest._jwtRetried = true;
        const authHeader =
          (typeof originalRequest.headers?.get === 'function'
            ? originalRequest.headers.get('Authorization')
            : undefined) ??
          originalRequest.headers?.Authorization ??
          originalRequest.headers?.authorization;
        const failedAccessToken =
          typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
            ? authHeader.slice('Bearer '.length).trim()
            : undefined;
        const outcome = await refreshJwtAccessToken(failedAccessToken);
        if (outcome.access) {
          originalRequest.headers.Authorization = `Bearer ${outcome.access}`;
          return apiClient(originalRequest);
        }
        shouldForceLogout = outcome.fatal;
      } else if (originalRequest._jwtRetried) {
        shouldForceLogout = true;
      }

      if (shouldForceLogout && !(typeof navigator !== 'undefined' && navigator.onLine === false)) {
        clearStoredAuth();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('attendsure:auth-expired'));
        }
      }
    }

    return Promise.reject(error);
  }
);

export const revokeCurrentDeviceSession = async (): Promise<void> => {
  const refresh = localStorage.getItem('attendsure_refresh')?.trim();
  if (!refresh) return;
  try {
    await axios.post(
      `${resolveBaseUrl()}/api/v1/accounts/logout/`,
      { refresh },
      { timeout: 5000 }
    );
  } catch {
    // Best-effort server-side refresh blacklist
  }
};

interface GenericAbortSignal {
  readonly aborted: boolean;
  addEventListener?: (type: string, listener: () => void, options?: { once?: boolean }) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

const withCallerAbort = <R>(promise: Promise<R>, signal?: GenericAbortSignal): Promise<R> => {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new CanceledError('canceled'));
  }
  return new Promise<R>((resolve, reject) => {
    const onAbort = () => reject(new CanceledError('canceled'));
    signal.addEventListener?.('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener?.('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener?.('abort', onAbort);
        reject(err);
      }
    );
  });
};

const rawGet = apiClient.get.bind(apiClient);

const isPublicOfflineGetUrl = (normUrl: string): boolean =>
  normUrl.includes('/school/public-branding/') || normUrl.includes('/school/holidays/');

const isOfflinePersistableGetUrl = (normUrl: string): boolean => {
  if (
    normUrl.includes('/health/') ||
    normUrl.includes('/login/') ||
    normUrl.includes('/logout/') ||
    normUrl.includes('/token/') ||
    normUrl.includes('/challenge/') ||
    normUrl.includes('/export/') ||
    normUrl.includes('/print-pack/') ||
    normUrl.includes('/check-availability/')
  ) {
    return false;
  }
  return true;
};

const getOfflineRecordScopeForUrl = (normUrl: string): string => {
  if (isPublicOfflineGetUrl(normUrl)) return 'public';
  const uid =
    localStorage.getItem('attendsure_user_id')?.trim() ||
    localStorage.getItem('attendsure_username')?.trim() ||
    'guest';
  return `user:${uid}`;
};

const fetchAndPopulateCache = <T = unknown, D = unknown>(
  url: string,
  key: string,
  config?: AxiosRequestConfig<D>,
  forceNetwork = false
): Promise<AxiosResponse<T>> => {
  if (!forceNetwork) {
    const existing = inflightGetMap.get(key);
    if (existing) return existing as Promise<AxiosResponse<T>>;
  }

  const normUrl = normalizeApiPath(url);
  const canPersistOffline = isOfflinePersistableGetUrl(normUrl);
  const persistKey = isPublicOfflineGetUrl(normUrl)
    ? `public:${normUrl}?${serializeParams((config?.params || undefined) as Record<string, unknown> | undefined)}`
    : key;
  const persistScope = getOfflineRecordScopeForUrl(normUrl);

  const buildOfflineCachedResponse = (cachedData: T): AxiosResponse<T> =>
    ({
      data: cachedData,
      status: 200,
      statusText: 'OK (Offline Cache)',
      headers: { 'x-attendsure-offline-cache': '1' },
      config: (config || {}) as InternalAxiosRequestConfig<D>,
    }) as AxiosResponse<T>;

  // Instant IndexedDB fallback when browser reports offline so views render with zero timeout lag
  if (canPersistOffline && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return getOfflineRecord<T>(persistKey).then((hit) => {
      if (hit && hit.data !== undefined) {
        const offlineRes = buildOfflineCachedResponse(hit.data);
        responseCache.set(key, {
          freshUntil: Date.now() + 5_000,
          staleUntil: Date.now() + STALE_TTL_MS,
          response: offlineRes,
        });
        return offlineRes;
      }
      return rawGet<T, AxiosResponse<T>, D>(url, { ...(config || {}), signal: undefined });
    });
  }

  const reqGen = cacheGeneration;
  const sharedConfig: AxiosRequestConfig<D> = { ...(config || {}), signal: undefined };
  const req = rawGet<T, AxiosResponse<T>, D>(url, sharedConfig)
    .then((res) => {
      if (reqGen === cacheGeneration) {
        const now = Date.now();
        pruneCacheIfNeeded();
        responseCache.set(key, {
          freshUntil: now + FRESH_TTL_MS,
          staleUntil: now + STALE_TTL_MS,
          response: res,
        });
        notifyCacheListeners(key, res.data);
        if (canPersistOffline && res.status === 200 && res.data !== undefined) {
          void setOfflineRecord(persistKey, persistScope, res.data);
        }
      }
      return res;
    })
    .catch(async (err: unknown) => {
      const axiosErr = err as AxiosError;
      const isNetworkFailure =
        !axiosErr?.response &&
        axiosErr?.name !== 'CanceledError' &&
        axiosErr?.code !== 'ERR_CANCELED';
      if (canPersistOffline && isNetworkFailure) {
        const hit = await getOfflineRecord<T>(persistKey);
        if (hit && hit.data !== undefined) {
          const offlineRes = buildOfflineCachedResponse(hit.data);
          responseCache.set(key, {
            freshUntil: Date.now() + 5_000,
            staleUntil: Date.now() + STALE_TTL_MS,
            response: offlineRes,
          });
          return offlineRes;
        }
      }
      throw err;
    })
    .finally(() => {
      if (inflightGetMap.get(key) === req) {
        inflightGetMap.delete(key);
      }
    });

  inflightGetMap.set(key, req);
  return req;
};

apiClient.get = function swrGet<T = any, R = AxiosResponse<T>, D = any>(
  url: string,
  config?: AxiosRequestConfig<D>
): Promise<R> {
  // Never mix binary/text/blob downloads with JSON SWR cache entries
  if (config?.responseType && config.responseType !== 'json') {
    return rawGet<T, R, D>(url, config) as unknown as Promise<R>;
  }

  const paramsObj = (config?.params || undefined) as Record<string, unknown> | undefined;
  const forceNetwork = Boolean(paramsObj?._t || paramsObj?.nocache);
  const key = buildApiCacheKey(url, paramsObj);
  const now = Date.now();

  if (!forceNetwork) {
    const hit = responseCache.get(key);
    if (hit && hit.freshUntil > now) {
      return withCallerAbort(
        Promise.resolve(hit.response as unknown as R),
        config?.signal as GenericAbortSignal
      );
    }
    if (hit && hit.staleUntil > now) {
      void fetchAndPopulateCache<T, D>(url, key, config).catch(() => {});
      return withCallerAbort(
        Promise.resolve(hit.response as unknown as R),
        config?.signal as GenericAbortSignal
      );
    }
  }

  return withCallerAbort(
    fetchAndPopulateCache<T, D>(url, key, config, forceNetwork) as unknown as Promise<R>,
    config?.signal as GenericAbortSignal
  );
};

export const prefetchApiGet = (url: string, params?: Record<string, unknown>): void => {
  const hasToken = Boolean(localStorage.getItem('attendsure_access'));
  if (!hasToken) return;
  const key = buildApiCacheKey(url, params);
  const hit = responseCache.get(key);
  if (hit && hit.freshUntil > Date.now()) return;
  void fetchAndPopulateCache(url, key, { params }).catch(() => {});
};

let lastWarmupUser = '';

export const warmupRoleEndpoints = (role: string, canHandleClasses: boolean): void => {
  const userScope = localStorage.getItem('attendsure_username') || '';
  if (!userScope || lastWarmupUser === userScope) return;
  clearWarmupTimers();
  lastWarmupUser = userScope;

  const upper = role.toUpperCase();
  const isLeader = ['ADMIN', 'PRINCIPAL', 'DEPT_HEAD'].includes(upper);
  const permUser: PermissionUser = { role: upper, can_handle_classes: canHandleClasses };

  // Warm only lightweight shell/dashboard metadata on sign-in.
  // Heavy tabs (classes, loafing, SARDO, reports) load smoothly on demand via hover prefetch + SWR.
  const queue: Array<[string, Record<string, unknown>?]> = [
    [API_ROUTES.reports.dashboard, undefined],
  ];

  if (canViewTab(permUser, 'classroom-scanner')) {
    queue.push([API_ROUTES.attendance.classes, { summary: 1 }]);
  }

  if (isLeader) {
    queue.push([API_ROUTES.school.settings, undefined]);
  }

  queue.forEach(([endpoint, params], index) => {
    const timer = setTimeout(() => prefetchApiGet(endpoint, params), 250 + index * 350);
    warmupTimers.push(timer);
  });
};

export default apiClient;
