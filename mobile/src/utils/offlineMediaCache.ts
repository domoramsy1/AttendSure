// AttendSure Mobile - Persistent Offline Media & Role-Scoped Data Prefetch Cache
// File: D:\AttendSure\mobile\src\utils\offlineMediaCache.ts

/**
 * Downloads and stores school logos (public scope) and authorized teacher &
 * assigned student avatars (private scope) in durable app storage via
 * expo-file-system so images load cleanly with zero broken icons when offline.
 *
 * Enforces an LRU storage cap, strips ephemeral `?sig=` tokens from canonical
 * cache keys so re-signed URLs still hit local disk offline, and wipes all
 * private photos & records on explicit Logout while keeping the public school logo.
 */

import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import type * as FileSystemType from 'expo-file-system';
import { apiClient, getValidAccessToken, isDeviceConnected } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { getServerBaseUrl } from '../services/configService';
import {
  dbClearPrivateCachedJson,
  dbGetCachedJson,
  dbSetCachedJson,
} from '../services/offlineDb';
import { refreshMobileClassListCache } from '../services/offlineQueue';
import { canScanStudentQr, canViewClassList } from './permissions';
import { isSafeUrl } from '../constants/theme';
import { resolveMediaUrl } from './helpers';

export type OfflineMediaScope = 'public' | 'private';

interface CachedMediaIndexEntry {
  key: string;
  localUri: string;
  remoteUrl: string;
  scope: OfflineMediaScope;
  sizeBytes: number;
  updatedAt: number;
  lastUsedAt: number;
}

const INDEX_STORAGE_KEY = 'attendsure_offline_media_index_v1';
const CACHE_ROOT_FOLDER = 'attendsure_media_cache';
const MAX_PRIVATE_FILES = 350;
const MAX_TOTAL_BYTES = 45 * 1024 * 1024; // 45 MB cap
const PREFETCH_COOLDOWN_MS = 60_000;

let fsModCache: typeof FileSystemType | null | undefined;
let indexMap = new Map<string, CachedMediaIndexEntry>();
let indexLoaded = false;
let indexLoadPromise: Promise<void> | null = null;
const inflightDownloads = new Map<string, Promise<string | null>>();
let lastPrefetchAtMs = 0;
let lastPrefetchUserId = 0;
let prefetchInFlight: Promise<void> | null = null;

function getFileSystemModule(): typeof FileSystemType | null {
  if (fsModCache !== undefined) return fsModCache;
  if (Platform.OS === 'web') {
    fsModCache = null;
    return null;
  }
  try {
    fsModCache = require('expo-file-system') as typeof FileSystemType;
  } catch {
    fsModCache = null;
  }
  return fsModCache;
}

/**
 * Normalizes a remote image URL to a stable canonical key by removing
 * ephemeral `?sig=` query tokens while preserving path and file revisions.
 */
export function buildCanonicalMediaKey(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    parsed.searchParams.delete('sig');
    parsed.searchParams.delete('token');
    const qs = parsed.searchParams.toString();
    return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return clean.replace(/([?&])(sig|token)=[^&]*/gi, '').replace(/[?&]+$/, '');
  }
}

function inferImageExtension(rawUrl: string): string {
  const pathOnly = buildCanonicalMediaKey(rawUrl).split('?')[0].toLowerCase();
  if (pathOnly.endsWith('.png')) return '.png';
  if (pathOnly.endsWith('.webp')) return '.webp';
  if (pathOnly.endsWith('.gif')) return '.gif';
  if (pathOnly.endsWith('.jpeg')) return '.jpeg';
  return '.jpg';
}

function isSensitiveNonCacheableMedia(rawUrl: string): boolean {
  const lower = String(rawUrl || '').toLowerCase();
  return lower.includes('/exit_passes/') || lower.includes('/temp/');
}

async function ensureIndexLoaded(): Promise<void> {
  if (indexLoaded) return;
  if (!indexLoadPromise) {
    indexLoadPromise = (async () => {
      try {
        const raw = await AsyncStorage.getItem(INDEX_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as CachedMediaIndexEntry[];
          if (Array.isArray(parsed)) {
            const nextMap = new Map<string, CachedMediaIndexEntry>();
            for (const entry of parsed) {
              if (entry && entry.key && entry.localUri) {
                nextMap.set(entry.key, entry);
              }
            }
            indexMap = nextMap;
          }
        }
      } catch {
        indexMap = new Map();
      }
      indexLoaded = true;
    })();
  }
  await indexLoadPromise;
}

let persistIndexTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleIndexPersist(): void {
  if (persistIndexTimer) return;
  persistIndexTimer = setTimeout(() => {
    persistIndexTimer = null;
    const entries = Array.from(indexMap.values());
    AsyncStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(entries)).catch(() => {});
  }, 400);
}

async function persistIndexNow(): Promise<void> {
  if (persistIndexTimer) {
    clearTimeout(persistIndexTimer);
    persistIndexTimer = null;
  }
  const entries = Array.from(indexMap.values());
  await AsyncStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(entries)).catch(() => {});
}

function getScopeDirectory(scope: OfflineMediaScope): FileSystemType.Directory | null {
  const FS = getFileSystemModule();
  if (!FS || !FS.Paths?.document) return null;
  try {
    const dir = new FS.Directory(FS.Paths.document, CACHE_ROOT_FOLDER, scope);
    if (!dir.exists) {
      dir.create({ idempotent: true, intermediates: true });
    }
    return dir;
  } catch {
    return null;
  }
}

function verifyLocalFileExists(localUri: string): { exists: boolean; size: number } {
  const FS = getFileSystemModule();
  if (!FS || !localUri) return { exists: false, size: 0 };
  try {
    const file = new FS.File(localUri);
    const exists = Boolean(file.exists);
    const size = exists ? Number(file.size || 0) : 0;
    return { exists: exists && size > 0, size };
  } catch {
    return { exists: false, size: 0 };
  }
}

async function pruneMediaCacheIfNeeded(): Promise<void> {
  const FS = getFileSystemModule();
  if (!FS) return;

  const privateEntries = Array.from(indexMap.values())
    .filter((e) => e.scope === 'private')
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt);

  let totalBytes = 0;
  for (const e of indexMap.values()) {
    totalBytes += Number(e.sizeBytes || 0);
  }

  let privateCount = privateEntries.length;
  let removedAny = false;

  for (const entry of privateEntries) {
    if (privateCount <= MAX_PRIVATE_FILES && totalBytes <= MAX_TOTAL_BYTES) {
      break;
    }
    try {
      const f = new FS.File(entry.localUri);
      if (f.exists) {
        f.delete();
      }
    } catch {}
    indexMap.delete(entry.key);
    privateCount -= 1;
    totalBytes = Math.max(0, totalBytes - Number(entry.sizeBytes || 0));
    removedAny = true;
  }

  if (removedAny) {
    scheduleIndexPersist();
  }
}

/**
 * Instant synchronous lookup from the loaded in-memory index (returns local
 * `file://` URI immediately if previously downloaded, else null).
 */
export function getCachedLocalMediaUriSync(remoteUrl?: string | null): string | null {
  if (!remoteUrl || Platform.OS === 'web') return null;
  if (!indexLoaded) return null;
  const key = buildCanonicalMediaKey(remoteUrl);
  const hit = indexMap.get(key);
  if (!hit) return null;
  hit.lastUsedAt = Date.now();
  return hit.localUri;
}

/**
 * Resolves a remote image URL to its locally cached disk file if present,
 * otherwise returns null when offline or triggers a background/awaited download.
 */
export async function getCachedLocalMediaUri(remoteUrl?: string | null): Promise<string | null> {
  if (!remoteUrl || Platform.OS === 'web') return null;
  await ensureIndexLoaded();
  const key = buildCanonicalMediaKey(remoteUrl);
  const hit = indexMap.get(key);
  if (!hit) return null;

  const check = verifyLocalFileExists(hit.localUri);
  if (!check.exists) {
    indexMap.delete(key);
    scheduleIndexPersist();
    return null;
  }

  hit.lastUsedAt = Date.now();
  return hit.localUri;
}

/**
 * Downloads an authorized image or public school logo to persistent phone storage
 * and returns the local `file://` URI. Deduplicates parallel downloads and never throws.
 */
export async function cacheRemoteMediaToDisk(
  remoteUrl?: string | null,
  scope: OfflineMediaScope = 'private'
): Promise<string | null> {
  if (!remoteUrl || Platform.OS === 'web') return null;
  if (!isSafeUrl(remoteUrl) || isSensitiveNonCacheableMedia(remoteUrl)) return null;
  if (remoteUrl.startsWith('file://') || remoteUrl.startsWith('data:')) {
    return remoteUrl;
  }

  const FS = getFileSystemModule();
  if (!FS) return null;

  await ensureIndexLoaded();
  const key = buildCanonicalMediaKey(remoteUrl);
  if (!key) return null;

  const existing = indexMap.get(key);
  if (existing) {
    const check = verifyLocalFileExists(existing.localUri);
    if (check.exists) {
      existing.lastUsedAt = Date.now();
      return existing.localUri;
    }
    indexMap.delete(key);
  }

  const inflight = inflightDownloads.get(key);
  if (inflight) return inflight;

  const run = (async (): Promise<string | null> => {
    try {
      const connected = await isDeviceConnected();
      if (!connected) return null;

      const dir = getScopeDirectory(scope);
      if (!dir) return null;

      const hash = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        `${scope}:${key}`
      );
      const ext = inferImageExtension(remoteUrl);
      const targetFile = new FS.File(dir, `${hash.slice(0, 32)}${ext}`);

      const headers: Record<string, string> = {};
      if (scope === 'private') {
        const token = await getValidAccessToken(false).catch(() => null);
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const downloaded = await FS.File.downloadFileAsync(remoteUrl, targetFile, {
        idempotent: true,
        headers,
      });

      const check = verifyLocalFileExists(downloaded.uri);
      if (!check.exists) {
        try {
          if (downloaded.exists) downloaded.delete();
        } catch {}
        return null;
      }

      const now = Date.now();
      indexMap.set(key, {
        key,
        localUri: downloaded.uri,
        remoteUrl,
        scope,
        sizeBytes: check.size,
        updatedAt: now,
        lastUsedAt: now,
      });
      scheduleIndexPersist();
      void pruneMediaCacheIfNeeded();
      return downloaded.uri;
    } catch {
      return null;
    } finally {
      inflightDownloads.delete(key);
    }
  })();

  inflightDownloads.set(key, run);
  return run;
}

/**
 * Deletes ALL private cached teacher & student photos from disk and index on
 * explicit Logout, while keeping public school logos intact for the Login screen.
 */
export async function clearPrivateOfflineMedia(): Promise<void> {
  await ensureIndexLoaded();
  inflightDownloads.clear();
  lastPrefetchAtMs = 0;
  lastPrefetchUserId = 0;

  const FS = getFileSystemModule();
  if (FS && FS.Paths?.document) {
    try {
      const privateDir = new FS.Directory(FS.Paths.document, CACHE_ROOT_FOLDER, 'private');
      if (privateDir.exists) {
        privateDir.delete();
      }
    } catch {
      // Fallback: delete individual files
      for (const entry of indexMap.values()) {
        if (entry.scope === 'private') {
          try {
            const f = new FS.File(entry.localUri);
            if (f.exists) f.delete();
          } catch {}
        }
      }
    }
  }

  for (const [k, entry] of Array.from(indexMap.entries())) {
    if (entry.scope === 'private') {
      indexMap.delete(k);
    }
  }

  await persistIndexNow();
  await dbClearPrivateCachedJson().catch(() => {});
}

async function cacheUrlsInBatches(
  urls: Array<{ url: string; scope: OfflineMediaScope }>,
  concurrency = 4
): Promise<void> {
  const deduped: Array<{ url: string; scope: OfflineMediaScope }> = [];
  const seen = new Set<string>();
  for (const item of urls) {
    const key = buildCanonicalMediaKey(item.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  for (let i = 0; i < deduped.length; i += concurrency) {
    const connected = await isDeviceConnected().catch(() => false);
    if (!connected) break;
    const batch = deduped.slice(i, i + concurrency);
    await Promise.allSettled(batch.map((item) => cacheRemoteMediaToDisk(item.url, item.scope)));
  }
}

export interface PrefetchUserHint {
  id: number;
  role?: string;
  system_role?: string;
  can_handle_classes?: boolean;
  can_teach?: boolean;
  photo?: string | null;
  photo_url?: string | null;
}

/**
 * Background offline bundle prefetcher: runs quietly after sign-in and whenever
 * connectivity returns. Strictly role-scoped — only caches school public branding,
 * the signed-in user's profile photo, assigned class lists + enrolled student photos,
 * school holidays, and active exit passes.
 */
export async function prefetchMobileOfflineBundle(
  user: PrefetchUserHint | null,
  options?: { force?: boolean }
): Promise<void> {
  if (!user || !user.id) return;
  const now = Date.now();
  if (
    !options?.force &&
    lastPrefetchUserId === user.id &&
    now - lastPrefetchAtMs < PREFETCH_COOLDOWN_MS
  ) {
    return;
  }
  if (prefetchInFlight) return prefetchInFlight;

  prefetchInFlight = (async () => {
    try {
      const connected = await isDeviceConnected();
      if (!connected) return;

      await ensureIndexLoaded();
      const base = await getServerBaseUrl();
      const userScope = `user:${user.id}`;
      const mediaQueue: Array<{ url: string; scope: OfflineMediaScope }> = [];

      // 1. User's own avatar (private scope)
      const userAvatar = resolveMediaUrl(user.photo_url || user.photo, base);
      if (userAvatar) {
        mediaQueue.push({ url: userAvatar, scope: 'private' });
      }

      // 2. Public school branding, logos, and holidays (public scope)
      const [brandingRes, holidaysRes] = await Promise.allSettled([
        apiClient.get(ENDPOINTS.PUBLIC_BRANDING, { timeout: 8000 }),
        apiClient.get(ENDPOINTS.HOLIDAYS, { timeout: 8000 }),
      ]);

      if (brandingRes.status === 'fulfilled' && brandingRes.value?.data) {
        const b = brandingRes.value.data as Record<string, unknown>;
        await dbSetCachedJson('school_public_branding', 'public', b);
        await AsyncStorage.setItem('attendsure_cached_school_profile', JSON.stringify(b)).catch(
          () => {}
        );
        for (const rawLogo of [b.school_logo, b.left_logo, b.right_logo]) {
          const resolved = resolveMediaUrl(typeof rawLogo === 'string' ? rawLogo : null, base);
          if (resolved) mediaQueue.push({ url: resolved, scope: 'public' });
        }
      }

      if (holidaysRes.status === 'fulfilled' && holidaysRes.value?.data) {
        await dbSetCachedJson('school_holidays', 'public', holidaysRes.value.data);
      }

      // 3. Assigned class lists & enrolled student photos (strictly mine_only / role-scoped)
      if (canScanStudentQr(user) || canViewClassList(user)) {
        const assignedClasses = await refreshMobileClassListCache({ mode: 'mine' }).catch(() => []);
        if (assignedClasses.length > 0) {
          await dbSetCachedJson('assigned_class_lists', userScope, assignedClasses);
          for (const cls of assignedClasses) {
            const students = Array.isArray(cls.students) ? cls.students : [];
            for (const st of students) {
              const stPhoto = resolveMediaUrl(st.photo_url, base);
              if (stPhoto) {
                mediaQueue.push({ url: stPhoto, scope: 'private' });
              }
            }
          }
        }
      }

      // 4. Active exit passes & advisory snapshot (role-scoped on server)
      const [passesRes] = await Promise.allSettled([
        apiClient.get(ENDPOINTS.EXIT_PASSES, { timeout: 8000 }),
      ]);
      if (passesRes.status === 'fulfilled' && passesRes.value?.data) {
        await dbSetCachedJson('exit_passes', userScope, passesRes.value.data);
      }

      // 5. Download collected logos & avatars quietly in small batches
      if (mediaQueue.length > 0) {
        await cacheUrlsInBatches(mediaQueue, 4);
      }

      lastPrefetchAtMs = Date.now();
      lastPrefetchUserId = user.id;
    } catch {
      // Background prefetch must never block or error the UI
    } finally {
      prefetchInFlight = null;
    }
  })();

  return prefetchInFlight;
}

export async function readCachedPublicSchoolBranding<T = Record<string, unknown>>(): Promise<T | null> {
  const hit = await dbGetCachedJson<T>('school_public_branding', 'public');
  return hit ? hit.data : null;
}
