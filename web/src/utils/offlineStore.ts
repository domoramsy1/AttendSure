// AttendSure Web & Desktop - IndexedDB Offline Data & Media Blob Store
// File: D:\AttendSure\web\src\utils\offlineStore.ts

/**
 * Provides durable, large-capacity local storage in both Web PWA browsers and
 * Electron Desktop using IndexedDB:
 *  - `records` store: role-scoped structured API data (`public` vs `user:<id>`)
 *  - `media` store: school logos (`public`) and authorized teacher/student avatars (`private`)
 *
 * Strips ephemeral `?sig=` query params from canonical image keys so signed
 * `/media/` images load seamlessly offline even after page refreshes, caps
 * storage via LRU eviction (400 images / 50 MB), and wipes ALL private records
 * and private photos on explicit Logout while preserving the public school logo.
 */

import { isSafeImageUrl } from '../theme/tokens';

export type OfflineMediaScope = 'public' | 'private';

export interface OfflineRecordEntry<T = unknown> {
  key: string;
  scope: string; // 'public' | 'user:<id>'
  data: T;
  updatedAt: number;
}

interface OfflineMediaEntry {
  key: string;
  scope: OfflineMediaScope;
  remoteUrl: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  updatedAt: number;
  lastUsedAt: number;
}

const DB_NAME = 'attendsure_offline_store_v1';
const DB_VERSION = 1;
const RECORDS_STORE = 'records';
const MEDIA_STORE = 'media';
const MAX_MEDIA_ENTRIES = 400;
const MAX_MEDIA_BYTES = 50 * 1024 * 1024; // 50 MB LRU cap
const MAX_RECORD_ENTRIES_PER_USER = 120;

let dbPromise: Promise<IDBDatabase | null> | null = null;
const objectUrlCache = new Map<string, { url: string; scope: OfflineMediaScope }>();
const inflightMediaFetches = new Map<string, Promise<string | null>>();

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(RECORDS_STORE)) {
          const recStore = db.createObjectStore(RECORDS_STORE, { keyPath: 'key' });
          recStore.createIndex('scope', 'scope', { unique: false });
          recStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          const mediaStore = db.createObjectStore(MEDIA_STORE, { keyPath: 'key' });
          mediaStore.createIndex('scope', 'scope', { unique: false });
          mediaStore.createIndex('lastUsedAt', 'lastUsedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

export function buildCanonicalMediaKey(rawUrl: string): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://attendsure.app';
    const parsed = new URL(clean, base);
    parsed.searchParams.delete('sig');
    parsed.searchParams.delete('token');
    const qs = parsed.searchParams.toString();
    return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return clean.replace(/([?&])(sig|token)=[^&]*/gi, '').replace(/[?&]+$/, '');
  }
}

function isSensitiveNonCacheableMedia(rawUrl: string): boolean {
  const lower = String(rawUrl || '').toLowerCase();
  return lower.includes('/exit_passes/') || lower.includes('/temp/');
}

// ---------------------------------------------------------------------------
// Structured Offline Records Store (IndexedDB)
// ---------------------------------------------------------------------------

export async function setOfflineRecord<T = unknown>(
  key: string,
  scope: string,
  data: T
): Promise<void> {
  const cleanKey = String(key || '').trim();
  const cleanScope = String(scope || 'private').trim();
  if (!cleanKey) return;
  const db = await openOfflineDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(RECORDS_STORE, 'readwrite');
      const store = tx.objectStore(RECORDS_STORE);
      const entry: OfflineRecordEntry<T> = {
        key: cleanKey,
        scope: cleanScope,
        data,
        updatedAt: Date.now(),
      };
      store.put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  if (cleanScope !== 'public') {
    void pruneUserRecordsIfNeeded(cleanScope);
  }
}

export async function getOfflineRecord<T = unknown>(
  key: string
): Promise<OfflineRecordEntry<T> | null> {
  const cleanKey = String(key || '').trim();
  if (!cleanKey) return null;
  const db = await openOfflineDb();
  if (!db) return null;

  return new Promise<OfflineRecordEntry<T> | null>((resolve) => {
    try {
      const tx = db.transaction(RECORDS_STORE, 'readonly');
      const store = tx.objectStore(RECORDS_STORE);
      const req = store.get(cleanKey);
      req.onsuccess = () => {
        const result = req.result as OfflineRecordEntry<T> | undefined;
        resolve(result && typeof result === 'object' ? result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function pruneUserRecordsIfNeeded(scope: string): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;

  try {
    const entries = await new Promise<Array<{ key: string; updatedAt: number }>>((resolve) => {
      const tx = db.transaction(RECORDS_STORE, 'readonly');
      const index = tx.objectStore(RECORDS_STORE).index('scope');
      const req = index.getAll(IDBKeyRange.only(scope));
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? req.result : [];
        resolve(list.map((r: OfflineRecordEntry) => ({ key: r.key, updatedAt: r.updatedAt || 0 })));
      };
      req.onerror = () => resolve([]);
    });

    if (entries.length <= MAX_RECORD_ENTRIES_PER_USER) return;
    entries.sort((a, b) => a.updatedAt - b.updatedAt);
    const toDrop = entries.slice(0, entries.length - MAX_RECORD_ENTRIES_PER_USER);

    await new Promise<void>((resolve) => {
      const tx = db.transaction(RECORDS_STORE, 'readwrite');
      const store = tx.objectStore(RECORDS_STORE);
      toDrop.forEach((item) => store.delete(item.key));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore pruning failures
  }
}

// ---------------------------------------------------------------------------
// Media Blob Cache (School Logos = public; Teacher & Student Photos = private)
// ---------------------------------------------------------------------------

function registerObjectUrl(key: string, scope: OfflineMediaScope, blob: Blob): string {
  const existing = objectUrlCache.get(key);
  if (existing) {
    return existing.url;
  }
  const objectUrl = URL.createObjectURL(blob);
  objectUrlCache.set(key, { url: objectUrl, scope });
  return objectUrl;
}

function isTrustedLocalBlobUrl(rawUrl: string): boolean {
  if (!rawUrl.startsWith('blob:')) return false;
  if (typeof window === 'undefined') return false;
  const origin = window.location.origin;
  return Boolean(origin && origin !== 'null' && rawUrl.startsWith(`blob:${origin}/`));
}

export function getCachedMediaUrlSync(remoteUrl?: string | null): string | null {
  if (!remoteUrl) return null;
  if (isTrustedLocalBlobUrl(remoteUrl)) return remoteUrl;
  if (!isSafeImageUrl(remoteUrl)) return null;
  if (remoteUrl.startsWith('data:')) {
    return remoteUrl;
  }
  const key = buildCanonicalMediaKey(remoteUrl);
  if (!key) return null;
  return objectUrlCache.get(key)?.url || null;
}

export async function getCachedMediaBlobUrl(remoteUrl?: string | null): Promise<string | null> {
  if (!remoteUrl) return null;
  if (isTrustedLocalBlobUrl(remoteUrl)) return remoteUrl;
  if (!isSafeImageUrl(remoteUrl)) return null;
  if (remoteUrl.startsWith('data:')) {
    return remoteUrl;
  }
  const key = buildCanonicalMediaKey(remoteUrl);
  if (!key) return null;

  const memHit = objectUrlCache.get(key);
  if (memHit) return memHit.url;

  const db = await openOfflineDb();
  if (!db) return null;

  const entry = await new Promise<OfflineMediaEntry | null>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, 'readonly');
      const req = tx.objectStore(MEDIA_STORE).get(key);
      req.onsuccess = () => {
        const res = req.result as OfflineMediaEntry | undefined;
        resolve(res && res.blob instanceof Blob ? res : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!entry) return null;

  // Touch lastUsedAt quietly for LRU ordering
  try {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).put({ ...entry, lastUsedAt: Date.now() });
  } catch {
    // Ignore touch failure
  }

  return registerObjectUrl(key, entry.scope, entry.blob);
}

async function pruneMediaBlobsIfNeeded(): Promise<void> {
  const db = await openOfflineDb();
  if (!db) return;

  try {
    const allMeta = await new Promise<
      Array<{ key: string; scope: OfflineMediaScope; sizeBytes: number; lastUsedAt: number }>
    >((resolve) => {
      const tx = db.transaction(MEDIA_STORE, 'readonly');
      const req = tx.objectStore(MEDIA_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as OfflineMediaEntry[]) : [];
        resolve(
          list.map((e) => ({
            key: e.key,
            scope: e.scope,
            sizeBytes: Number(e.sizeBytes || e.blob?.size || 0),
            lastUsedAt: Number(e.lastUsedAt || e.updatedAt || 0),
          }))
        );
      };
      req.onerror = () => resolve([]);
    });

    let totalBytes = allMeta.reduce((acc, item) => acc + item.sizeBytes, 0);
    const privateList = allMeta
      .filter((m) => m.scope === 'private')
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);

    let totalCount = allMeta.length;
    const dropKeys: string[] = [];

    for (const item of privateList) {
      if (totalCount <= MAX_MEDIA_ENTRIES && totalBytes <= MAX_MEDIA_BYTES) break;
      dropKeys.push(item.key);
      totalCount -= 1;
      totalBytes = Math.max(0, totalBytes - item.sizeBytes);
    }

    if (dropKeys.length === 0) return;

    await new Promise<void>((resolve) => {
      const tx = db.transaction(MEDIA_STORE, 'readwrite');
      const store = tx.objectStore(MEDIA_STORE);
      dropKeys.forEach((k) => {
        store.delete(k);
        const obj = objectUrlCache.get(k);
        if (obj) {
          try {
            URL.revokeObjectURL(obj.url);
          } catch {
            // Ignore revoke failure
          }
          objectUrlCache.delete(k);
        }
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Never crash on storage pruning
  }
}

/**
 * Fetches an image URL while online, saves its Blob into IndexedDB under the
 * requested privacy scope (`public` for school logos, `private` for teacher &
 * student photos), and returns an instant offline-safe `blob:` URL.
 */
export async function cacheMediaUrlToIndexedDb(
  remoteUrl?: string | null,
  scope: OfflineMediaScope = 'private'
): Promise<string | null> {
  if (!remoteUrl) return null;
  if (isTrustedLocalBlobUrl(remoteUrl)) return remoteUrl;
  if (!isSafeImageUrl(remoteUrl)) return null;
  if (isSensitiveNonCacheableMedia(remoteUrl)) return null;
  if (remoteUrl.startsWith('data:')) {
    return remoteUrl;
  }

  const key = buildCanonicalMediaKey(remoteUrl);
  if (!key) return null;

  const existingBlobUrl = await getCachedMediaBlobUrl(remoteUrl);
  if (existingBlobUrl) return existingBlobUrl;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  const inflight = inflightMediaFetches.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<string | null> => {
    try {
      const headers: Record<string, string> = {};
      if (scope === 'private') {
        const token = localStorage.getItem('attendsure_access')?.trim();
        if (token && !remoteUrl.includes('sig=')) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const res = await fetch(remoteUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        headers,
      });
      if (!res.ok) return null;

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) return null;

      const blob = await res.blob();
      if (!blob || blob.size === 0 || blob.size > 6 * 1024 * 1024) return null;

      const db = await openOfflineDb();
      if (db) {
        const now = Date.now();
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(MEDIA_STORE, 'readwrite');
            const entry: OfflineMediaEntry = {
              key,
              scope,
              remoteUrl,
              blob,
              mimeType: blob.type || contentType,
              sizeBytes: blob.size,
              updatedAt: now,
              lastUsedAt: now,
            };
            tx.objectStore(MEDIA_STORE).put(entry);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
          } catch {
            resolve();
          }
        });
        void pruneMediaBlobsIfNeeded();
      }

      return registerObjectUrl(key, scope, blob);
    } catch {
      return null;
    } finally {
      inflightMediaFetches.delete(key);
    }
  })();

  inflightMediaFetches.set(key, task);
  return task;
}

/**
 * Clean Logout Privacy Wipe: removes ALL user-scoped structured data records
 * and ALL private teacher/student photo Blobs from IndexedDB & memory, while
 * keeping public school branding & school logos intact for the Login screen.
 */
export async function clearPrivateOfflineStore(): Promise<void> {
  inflightMediaFetches.clear();

  // Revoke all private in-memory Object URLs immediately
  for (const [k, entry] of Array.from(objectUrlCache.entries())) {
    if (entry.scope === 'private') {
      try {
        URL.revokeObjectURL(entry.url);
      } catch {
        // Ignore revoke error
      }
      objectUrlCache.delete(k);
    }
  }

  const db = await openOfflineDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([RECORDS_STORE, MEDIA_STORE], 'readwrite');
      const recStore = tx.objectStore(RECORDS_STORE);
      const mediaStore = tx.objectStore(MEDIA_STORE);

      const recCursorReq = recStore.openCursor();
      recCursorReq.onsuccess = () => {
        const cursor = recCursorReq.result;
        if (cursor) {
          const val = cursor.value as OfflineRecordEntry;
          if (val && val.scope !== 'public') {
            cursor.delete();
          }
          cursor.continue();
        }
      };

      const mediaCursorReq = mediaStore.openCursor();
      mediaCursorReq.onsuccess = () => {
        const cursor = mediaCursorReq.result;
        if (cursor) {
          const val = cursor.value as OfflineMediaEntry;
          if (val && val.scope !== 'public') {
            cursor.delete();
          }
          cursor.continue();
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function cacheMultipleMediaUrls(
  items: Array<{ url: string | null | undefined; scope: OfflineMediaScope }>,
  concurrency = 4
): Promise<void> {
  const deduped: Array<{ url: string; scope: OfflineMediaScope }> = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.url || !isSafeImageUrl(item.url)) continue;
    const key = buildCanonicalMediaKey(item.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push({ url: item.url, scope: item.scope });
  }

  for (let i = 0; i < deduped.length; i += concurrency) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) break;
    const batch = deduped.slice(i, i + concurrency);
    await Promise.allSettled(
      batch.map((entry) => cacheMediaUrlToIndexedDb(entry.url, entry.scope))
    );
  }
}
