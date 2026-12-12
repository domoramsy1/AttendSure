// AttendSure Web - Desktop Offline QR Queue, Local Class List Cache & Auto-Sync Engine
// File: D:\AttendSure\web\src\utils\offlineSync.ts

import { useEffect, useState } from 'react';
import apiClient, { invalidateApiCache, resolveMediaUrl } from '../api/client';
import { API_ROUTES } from '../api/routes';
import { getManilaDateString, getServerNow } from './timeFormat';
import { playSoundFeedback } from './soundFeedback';
import { cacheMultipleMediaUrls, type OfflineMediaScope } from './offlineStore';
import { canScanStudents, canViewTab, getCurrentUserFromStorage } from './permissions';

export const DESKTOP_OFFLINE_QUEUE_KEY = 'attendsure_offline_qr_queue';
export const DESKTOP_CLASS_LIST_CACHE_KEY = 'attendsure_cached_class_lists_v1';
const DESKTOP_REJECTED_SCANS_KEY = 'attendsure_rejected_qr_scans_v1';
const SYNC_EVENT_NAME = 'attendsure:desktop-sync-changed';
const SYNC_ERROR_EVENT_NAME = 'attendsure:desktop-sync-error';
const MAX_BATCH_SIZE = 500;
const AUTO_RETRY_INTERVAL_MS = 15000;
const AUTH_OR_CLIENT_ERROR_PAUSE_MS = 5 * 60 * 1000;

function getUserScope(): string {
  try {
    const uid = localStorage.getItem('attendsure_user_id')?.trim();
    if (uid) return uid;
    const uname = localStorage.getItem('attendsure_username')?.trim();
    if (uname) return uname;
  } catch {
    // ignore storage access issues
  }
  return 'guest';
}

function getScopedQueueKey(): string {
  return `${DESKTOP_OFFLINE_QUEUE_KEY}_${getUserScope()}`;
}

function getScopedClassListKey(): string {
  return `${DESKTOP_CLASS_LIST_CACHE_KEY}_${getUserScope()}`;
}

function getScopedRejectedKey(): string {
  return `${DESKTOP_REJECTED_SCANS_KEY}_${getUserScope()}`;
}

export interface CachedDesktopStudent {
  student_id: number;
  lrn: string;
  full_name: string;
  photo_url?: string | null;
  qr_token?: string;
  qr_payload?: string;
}

export interface CachedDesktopClassPeriod {
  id: number;
  schedule_id?: number | null;
  section_id?: number | null;
  name: string;
  section_name?: string;
  grade_level: string;
  subject_code: string;
  subject_title: string;
  time_display: string;
  day_of_week?: string;
  is_homeroom_fallback?: boolean;
  students?: CachedDesktopStudent[];
}

export interface DesktopOfflineScanEntry {
  client_event_id: string;
  client_scan_uuid: string;
  qr_token: string;
  period_id: number | null;
  student_lrn?: string;
  student_name?: string;
  section_name?: string;
  scan_type: 'CLASS_QR';
  scanned_at: string;
}

export interface LocalQrCheckResult {
  ok: boolean;
  reason?: string;
  matchedStudent?: CachedDesktopStudent | null;
  matchedSectionName?: string;
  inSelectedPeriod: boolean;
}

export interface DesktopSyncSummary {
  syncedCount: number;
  alreadySyncedCount: number;
  rejectedCount: number;
  remainingCount: number;
  offline: boolean;
  firstRejectionReason?: string;
}

export interface DesktopSyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
}

let syncInFlight: Promise<DesktopSyncSummary> | null = null;
let lastSyncedTimestamp: string | null = null;
let autoSyncStarted = false;
let retryIntervalId: ReturnType<typeof setInterval> | null = null;
let syncPausedUntil = 0;
let syncPausedUserScope = '';

function isAutoSyncPaused(): boolean {
  const currentScope = getUserScope();
  if (syncPausedUserScope && syncPausedUserScope !== currentScope) {
    syncPausedUntil = 0;
    syncPausedUserScope = '';
    return false;
  }
  return syncPausedUntil > Date.now();
}

export function resetDesktopSyncBackoff(): void {
  syncPausedUntil = 0;
  syncPausedUserScope = '';
}

export function generateClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getLocalDateStamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return getManilaDateString(dt);
}

function emitSyncStateChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT_NAME));
  }
}

function loadQueueByKey(scopedKey: string, allowLegacyMigration = false): DesktopOfflineScanEntry[] {
  try {
    let raw = localStorage.getItem(scopedKey);
    if (!raw && allowLegacyMigration && hasActiveAuthSession()) {
      const legacyRaw = localStorage.getItem(DESKTOP_OFFLINE_QUEUE_KEY);
      if (legacyRaw) {
        raw = legacyRaw;
        localStorage.setItem(scopedKey, legacyRaw);
        localStorage.removeItem(DESKTOP_OFFLINE_QUEUE_KEY);
      }
    }
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const eventId = String(
          item.client_event_id || item.client_scan_uuid || generateClientEventId()
        ).trim();
        return {
          client_event_id: eventId,
          client_scan_uuid: eventId,
          qr_token: String(item.qr_token || '').trim(),
          period_id:
            item.period_id !== null && item.period_id !== undefined && Number(item.period_id) > 0
              ? Number(item.period_id)
              : null,
          student_lrn: item.student_lrn ? String(item.student_lrn) : undefined,
          student_name: item.student_name ? String(item.student_name) : undefined,
          section_name: item.section_name ? String(item.section_name) : undefined,
          scan_type: 'CLASS_QR' as const,
          scanned_at: String(item.scanned_at || getServerNow().toISOString()),
        };
      })
      .filter((item) => Boolean(item.qr_token));
  } catch {
    return [];
  }
}

export function loadDesktopOfflineQueue(): DesktopOfflineScanEntry[] {
  return loadQueueByKey(getScopedQueueKey(), true);
}

function saveQueueByKey(scopedKey: string, entries: DesktopOfflineScanEntry[]): void {
  try {
    if (entries.length > 0) {
      localStorage.setItem(scopedKey, JSON.stringify(entries));
    } else {
      localStorage.removeItem(scopedKey);
    }
  } catch {
    // Storage quota error should never crash the scanner
  }
  emitSyncStateChanged();
}

function saveDesktopOfflineQueue(entries: DesktopOfflineScanEntry[]): void {
  saveQueueByKey(getScopedQueueKey(), entries);
}

export function clearDesktopClassListCache(): void {
  try {
    localStorage.removeItem(getScopedClassListKey());
    localStorage.removeItem(DESKTOP_CLASS_LIST_CACHE_KEY);
    // Remove any leftover scoped class list cache entries so another user cannot read cached rosters
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${DESKTOP_CLASS_LIST_CACHE_KEY}_`)) {
        localStorage.removeItem(k);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function enqueueDesktopOfflineScan(params: {
  qr_token: string;
  period_id: number | null;
  student_lrn?: string;
  student_name?: string;
  section_name?: string;
  scanned_at?: string;
  client_event_id?: string;
}): { entry: DesktopOfflineScanEntry; queue: DesktopOfflineScanEntry[]; alreadyQueued: boolean } {
  const current = loadDesktopOfflineQueue();
  const scannedAt = params.scanned_at || getServerNow().toISOString();
  const scanDay = getLocalDateStamp(scannedAt);
  const eventId = (params.client_event_id || generateClientEventId()).trim();

  const normalizedPeriodId = params.period_id && params.period_id > 0 ? params.period_id : null;

  const existingDuplicate = current.find(
    (item) =>
      item.client_event_id === eventId ||
      (item.qr_token === params.qr_token &&
        item.period_id === normalizedPeriodId &&
        getLocalDateStamp(item.scanned_at) === scanDay)
  );

  if (existingDuplicate) {
    return { entry: existingDuplicate, queue: current, alreadyQueued: true };
  }

  const nextEntry: DesktopOfflineScanEntry = {
    client_event_id: eventId,
    client_scan_uuid: eventId,
    qr_token: params.qr_token,
    period_id: normalizedPeriodId,
    student_lrn: params.student_lrn,
    student_name: params.student_name,
    section_name: params.section_name,
    scan_type: 'CLASS_QR',
    scanned_at: scannedAt,
  };

  const nextQueue = [...current, nextEntry];
  saveDesktopOfflineQueue(nextQueue);
  return { entry: nextEntry, queue: nextQueue, alreadyQueued: false };
}

export function loadCachedDesktopClassLists(): CachedDesktopClassPeriod[] {
  try {
    const raw = localStorage.getItem(getScopedClassListKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { periods?: CachedDesktopClassPeriod[] } | CachedDesktopClassPeriod[];
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.periods) ? parsed.periods : [];
    return list.filter((p) => p && Number(p.id) > 0);
  } catch {
    return [];
  }
}

export function cacheDesktopClassLists(periods: CachedDesktopClassPeriod[]): void {
  try {
    const cleaned = periods.filter((p) => p && Number(p.id) > 0);
    localStorage.setItem(
      getScopedClassListKey(),
      JSON.stringify({
        cached_at: getServerNow().toISOString(),
        periods: cleaned,
      })
    );
  } catch {
    // Keep going safely if browser storage is full
  }
}

export async function refreshDesktopClassListCache(
  signal?: AbortSignal,
  options?: { mode?: 'mine' | 'all' }
): Promise<CachedDesktopClassPeriod[]> {
  try {
    const reqParams: Record<string, string | number> =
      options?.mode === 'all' ? { mode: 'all' } : { mine_only: 1 };
    const res = await apiClient.get<CachedDesktopClassPeriod[]>(API_ROUTES.attendance.classes, {
      params: reqParams,
      signal,
      timeout: 8000,
    });
    const rawList = Array.isArray(res.data) ? res.data : [];
    const valid = rawList.filter((p) => p && Number(p.id) > 0);
    // Only persist the user's own assigned classes in local offline cache (strict offline isolation)
    if (options?.mode !== 'all') {
      cacheDesktopClassLists(valid);
      // Quietly cache assigned students' avatars in IndexedDB so offline scans & class lists show photos
      const studentPhotoItems: Array<{ url: string | null | undefined; scope: OfflineMediaScope }> = [];
      for (const period of valid) {
        const classStudents = Array.isArray(period.students) ? period.students : [];
        for (const st of classStudents) {
          if (st.photo_url) {
            studentPhotoItems.push({ url: resolveMediaUrl(st.photo_url), scope: 'private' });
          }
        }
      }
      if (studentPhotoItems.length > 0) {
        void cacheMultipleMediaUrls(studentPhotoItems, 4);
      }
    }
    return valid;
  } catch {
    return loadCachedDesktopClassLists();
  }
}

let webPrefetchInFlight: Promise<void> | null = null;
let lastWebPrefetchAt = 0;
let lastWebPrefetchScope = '';

/**
 * Quietly pre-caches school branding/logos, holidays, user avatar, assigned
 * class lists + student avatars, and active exit passes right after sign-in
 * and when coming back online. Strictly obeys role & assignment boundaries.
 */
export function prefetchWebOfflineBundle(options?: { force?: boolean }): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return Promise.resolve();
  }
  const hasToken = Boolean(localStorage.getItem('attendsure_access'));
  if (!hasToken) return Promise.resolve();

  const scope = getUserScope();
  const now = Date.now();
  if (
    !options?.force &&
    lastWebPrefetchScope === scope &&
    now - lastWebPrefetchAt < 60_000
  ) {
    return Promise.resolve();
  }
  if (webPrefetchInFlight) return webPrefetchInFlight;

  webPrefetchInFlight = (async () => {
    try {
      const currentUser = getCurrentUserFromStorage();
      const mediaQueue: Array<{ url: string | null | undefined; scope: OfflineMediaScope }> = [];

      const savedUserPhoto = localStorage.getItem('attendsure_user_photo');
      if (savedUserPhoto) {
        mediaQueue.push({ url: resolveMediaUrl(savedUserPhoto), scope: 'private' });
      }

      const [brandingRes, , , studentsRes] = await Promise.allSettled([
        apiClient.get<Record<string, unknown>>(API_ROUTES.school.publicBranding),
        apiClient.get(API_ROUTES.school.holidays),
        apiClient.get(API_ROUTES.attendance.exitPasses),
        currentUser && canViewTab(currentUser, 'students')
          ? apiClient.get<{ results?: Array<{ photo_url?: string | null; photo?: string | null }> }>(
              API_ROUTES.students.list,
              { params: { page: 1, page_size: 25 } }
            )
          : Promise.resolve({ data: null }),
        apiClient.get(API_ROUTES.reports.dashboard),
        currentUser && canViewTab(currentUser, 'advisory-monitor')
          ? apiClient.get(API_ROUTES.attendance.adviserMatrix)
          : Promise.resolve({ data: null }),
      ]);

      if (brandingRes.status === 'fulfilled' && brandingRes.value?.data) {
        const b = brandingRes.value.data;
        for (const rawLogo of [b.school_logo, b.left_logo, b.right_logo]) {
          if (typeof rawLogo === 'string' && rawLogo.trim()) {
            mediaQueue.push({ url: resolveMediaUrl(rawLogo), scope: 'public' });
          }
        }
      }

      if (studentsRes.status === 'fulfilled' && studentsRes.value?.data) {
        const rawStu = studentsRes.value.data;
        const stuList = Array.isArray(rawStu)
          ? rawStu
          : Array.isArray(rawStu?.results)
            ? rawStu.results
            : [];
        for (const st of stuList) {
          const p = st?.photo_url || st?.photo;
          if (typeof p === 'string' && p.trim()) {
            mediaQueue.push({ url: resolveMediaUrl(p), scope: 'private' });
          }
        }
      }

      if (currentUser && canScanStudents(currentUser)) {
        const periods = await refreshDesktopClassListCache(undefined, { mode: 'mine' });
        for (const p of periods) {
          const students = Array.isArray(p.students) ? p.students : [];
          for (const st of students) {
            if (st.photo_url) {
              mediaQueue.push({ url: resolveMediaUrl(st.photo_url), scope: 'private' });
            }
          }
        }
      }

      if (mediaQueue.length > 0) {
        await cacheMultipleMediaUrls(mediaQueue, 4);
      }

      lastWebPrefetchAt = Date.now();
      lastWebPrefetchScope = scope;
    } catch {
      // Never block UI during background prefetch
    } finally {
      webPrefetchInFlight = null;
    }
  })();

  return webPrefetchInFlight;
}

/**
 * Validates a scanned QR payload offline against AttendSure's signed format
 * and the teacher's locally cached assigned class lists.
 * Strictly rejects students who are not enrolled in the selected assigned class.
 */
export function verifyDesktopQrLocallyOffline(
  rawQr: string,
  selectedPeriodId: number | null,
  selectedSectionId?: number | null
): LocalQrCheckResult {
  const clean = String(rawQr || '').trim();
  if (!clean.startsWith('ATTENDSURE:')) {
    return {
      ok: false,
      reason: 'This is not an official AttendSure student QR ID.',
      inSelectedPeriod: false,
    };
  }

  const body = clean.slice('ATTENDSURE:'.length);
  const pipeIdx = body.indexOf('|');
  const colonIdx = body.lastIndexOf(':');
  if (pipeIdx <= 0 || colonIdx <= pipeIdx + 1 || colonIdx >= body.length - 4) {
    return {
      ok: false,
      reason: 'This student QR ID appears damaged or incomplete.',
      inSelectedPeriod: false,
    };
  }

  const cachedPeriods = loadCachedDesktopClassLists();
  if (cachedPeriods.length === 0) {
    return {
      ok: false,
      reason:
        'Your assigned class list is not saved on this device yet. Connect to the internet once to load your assigned classes before scanning offline.',
      inSelectedPeriod: false,
    };
  }

  const findStudentInPeriod = (period: CachedDesktopClassPeriod): CachedDesktopStudent | null => {
    const students = Array.isArray(period.students) ? period.students : [];
    return (
      students.find(
        (st) =>
          (st.qr_payload && st.qr_payload === clean) ||
          (st.lrn && st.qr_token && body.startsWith(`${st.lrn}|${st.qr_token}:`))
      ) || null
    );
  };

  if (selectedPeriodId && selectedPeriodId > 0) {
    const activePeriod = cachedPeriods.find(
      (p) => Number(p.id) === selectedPeriodId || Number(p.schedule_id) === selectedPeriodId
    );
    if (activePeriod) {
      const directMatch = findStudentInPeriod(activePeriod);
      if (directMatch) {
        return {
          ok: true,
          matchedStudent: directMatch,
          matchedSectionName: activePeriod.section_name || activePeriod.name,
          inSelectedPeriod: true,
        };
      }
    }
  } else if (selectedSectionId && selectedSectionId > 0) {
    const activeSecPeriod = cachedPeriods.find((p) => Number(p.section_id) === selectedSectionId);
    if (activeSecPeriod) {
      const directMatch = findStudentInPeriod(activeSecPeriod);
      if (directMatch) {
        return {
          ok: true,
          matchedStudent: directMatch,
          matchedSectionName: activeSecPeriod.section_name || activeSecPeriod.name,
          inSelectedPeriod: true,
        };
      }
    }
  }

  for (const period of cachedPeriods) {
    const otherMatch = findStudentInPeriod(period);
    if (otherMatch) {
      const otherSection = period.section_name || period.name || 'another class list';
      if (
        (selectedPeriodId && selectedPeriodId > 0) ||
        (selectedSectionId && selectedSectionId > 0 && Number(period.section_id || 0) !== selectedSectionId)
      ) {
        return {
          ok: false,
          matchedStudent: otherMatch,
          matchedSectionName: otherSection,
          inSelectedPeriod: false,
          reason: `${otherMatch.full_name} belongs to ${otherSection}, not the selected class period.`,
        };
      }
      return {
        ok: true,
        matchedStudent: otherMatch,
        matchedSectionName: otherSection,
        inSelectedPeriod: true,
      };
    }
  }

  return {
    ok: false,
    inSelectedPeriod: false,
    reason: 'This student is not enrolled in the selected assigned class list.',
  };
}

interface ServerOfflineItemResult {
  client_event_id?: string | null;
  client_scan_uuid?: string | null;
  status?: 'synced' | 'already_synced' | 'rejected';
  reason?: string;
}

interface ServerOfflineSyncResponse {
  synced_count?: number;
  already_synced_count?: number;
  duplicate_count?: number;
  rejected_count?: number;
  synced_at?: string;
  results?: ServerOfflineItemResult[];
}

function hasActiveAuthSession(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return Boolean(
    localStorage.getItem('attendsure_access') || localStorage.getItem('attendsure_token')
  );
}

export async function checkDesktopServerHealth(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  try {
    const res = await apiClient.get<{ ok?: boolean; status?: string; database?: string }>(
      API_ROUTES.health.db,
      { params: { nocache: 1 }, timeout: 5000 }
    );
    const healthy =
      res.status >= 200 &&
      res.status < 300 &&
      (res.data?.ok === true || res.data?.status === 'CONNECTED' || res.data?.database === 'CONNECTED');
    if (healthy && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('attendsure:server-online'));
    }
    return healthy;
  } catch {
    return false;
  }
}

export async function syncDesktopOfflineQueue(options?: { manual?: boolean }): Promise<DesktopSyncSummary> {
  if (options?.manual) {
    resetDesktopSyncBackoff();
  }
  if (syncInFlight) return syncInFlight;

  // Snapshot the active user's storage keys BEFORE awaiting the network response so a logout
  // or account switch mid-sync can never corrupt or leak scans across teacher accounts.
  const capturedQueueKey = getScopedQueueKey();
  const capturedRejectedKey = getScopedRejectedKey();
  const initialQueue = loadQueueByKey(capturedQueueKey, true);
  if (initialQueue.length === 0) {
    return {
      syncedCount: 0,
      alreadySyncedCount: 0,
      rejectedCount: 0,
      remainingCount: 0,
      offline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
    };
  }

  if (!hasActiveAuthSession() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return {
      syncedCount: 0,
      alreadySyncedCount: 0,
      rejectedCount: 0,
      remainingCount: initialQueue.length,
      offline: true,
    };
  }

  syncInFlight = (async () => {
    emitSyncStateChanged();
    const batch = initialQueue.slice(0, MAX_BATCH_SIZE);
    const payloadScans = batch.map((entry) => ({
      client_event_id: entry.client_event_id,
      client_scan_uuid: entry.client_event_id,
      qr_token: entry.qr_token,
      period_id: entry.period_id,
      student_lrn: entry.student_lrn,
      scan_type: entry.scan_type,
      scanned_at: entry.scanned_at,
    }));

    try {
      const res = await apiClient.post<ServerOfflineSyncResponse>(
        API_ROUTES.attendance.offlineSync,
        { scans: payloadScans },
        { timeout: 10000 }
      );
      resetDesktopSyncBackoff();
      const data = res.data || {};
      const itemResults = Array.isArray(data.results) ? data.results : [];

      const confirmedIds = new Set<string>();
      const rejectedIds = new Set<string>();
      const rejectedRecords: Array<{ entry: DesktopOfflineScanEntry; reason: string; rejected_at: string }> = [];
      let firstRejectionReason: string | undefined;
      const batchById = new Map(batch.map((b) => [b.client_event_id, b]));

      if (itemResults.length > 0) {
        for (const item of itemResults) {
          const id = String(item.client_event_id || item.client_scan_uuid || '').trim();
          if (!id) continue;
          if (item.status === 'synced' || item.status === 'already_synced') {
            confirmedIds.add(id);
          } else if (item.status === 'rejected') {
            rejectedIds.add(id);
            const reason = item.reason || 'Scan rejected by server.';
            if (!firstRejectionReason && item.reason) {
              firstRejectionReason = item.reason;
            }
            const original = batchById.get(id);
            if (original) {
              rejectedRecords.push({
                entry: original,
                reason,
                rejected_at: getServerNow().toISOString(),
              });
            }
          }
        }
      } else {
        // Never drop queued scans if the server response omitted per-item confirmation
        const pendingCount = loadQueueByKey(capturedQueueKey, false).length;
        return {
          syncedCount: 0,
          alreadySyncedCount: 0,
          rejectedCount: 0,
          remainingCount: pendingCount,
          offline: false,
          firstRejectionReason:
            'Server did not confirm individual offline scans. Kept all saved scans safely in the queue.',
        };
      }

      if (rejectedRecords.length > 0) {
        try {
          const existingRaw = localStorage.getItem(capturedRejectedKey);
          const existing = existingRaw ? (JSON.parse(existingRaw) as unknown[]) : [];
          const merged = [...(Array.isArray(existing) ? existing : []), ...rejectedRecords].slice(-100);
          localStorage.setItem(capturedRejectedKey, JSON.stringify(merged));
        } catch {
          // ignore storage quota errors
        }
        if (typeof window !== 'undefined' && getScopedRejectedKey() === capturedRejectedKey) {
          window.dispatchEvent(
            new CustomEvent('attendsure:desktop-sync-rejected', {
              detail: {
                rejectedCount: rejectedRecords.length,
                firstRejectionReason,
              },
            })
          );
        }
      }

      const removableIds = new Set<string>([...confirmedIds, ...rejectedIds]);
      const latestQueue = loadQueueByKey(capturedQueueKey, false);
      const stillPending = latestQueue.filter((entry) => !removableIds.has(entry.client_event_id));
      saveQueueByKey(capturedQueueKey, stillPending);

      const syncedCount = Number(data.synced_count ?? 0);
      const alreadySyncedCount = Number(data.already_synced_count ?? data.duplicate_count ?? 0);
      const rejectedCount = Number(data.rejected_count ?? rejectedIds.size);

      if (syncedCount > 0 || alreadySyncedCount > 0) {
        lastSyncedTimestamp = data.synced_at || getServerNow().toISOString();
        invalidateApiCache();
        window.dispatchEvent(new CustomEvent('attendsure:attendance-updated'));
        if (syncedCount > 0) {
          playSoundFeedback('sync_complete');
        }
      }

      return {
        syncedCount,
        alreadySyncedCount,
        rejectedCount,
        remainingCount: stillPending.length,
        offline: false,
        firstRejectionReason,
      };
    } catch (err) {
      const isSameAccount = getScopedQueueKey() === capturedQueueKey;
      const currentCount = loadQueueByKey(capturedQueueKey, false).length;
      const errResponse = (
        err as {
          response?: {
            status?: number;
            data?: { error?: string; detail?: string; message?: string };
          };
        }
      )?.response;
      const httpStatus = errResponse?.status;
      const hasHttpResponse = Boolean(errResponse);
      let firstRejectionReason: string | undefined;

      if (isSameAccount && (httpStatus === 400 || httpStatus === 401 || httpStatus === 403)) {
        const serverMsg =
          errResponse?.data?.error ||
          errResponse?.data?.detail ||
          errResponse?.data?.message ||
          '';
        firstRejectionReason =
          serverMsg ||
          (httpStatus === 401
            ? 'Your sign-in session expired. Sign in again to resume syncing saved offline scans.'
            : httpStatus === 403
              ? 'Your account does not have permission to sync these offline scans.'
              : 'Saved offline scans could not be synced due to a request error.');
        syncPausedUntil = Date.now() + AUTH_OR_CLIENT_ERROR_PAUSE_MS;
        syncPausedUserScope = getUserScope();

        if (typeof window !== 'undefined') {
          const detail = {
            status: httpStatus,
            rejectedCount: currentCount,
            remainingCount: currentCount,
            firstRejectionReason,
            reason: firstRejectionReason,
            pausedUntil: syncPausedUntil,
          };
          window.dispatchEvent(new CustomEvent(SYNC_ERROR_EVENT_NAME, { detail }));
          window.dispatchEvent(new CustomEvent('attendsure:desktop-sync-rejected', { detail }));
        }
      }

      return {
        syncedCount: 0,
        alreadySyncedCount: 0,
        rejectedCount: 0,
        remainingCount: currentCount,
        offline: !hasHttpResponse,
        firstRejectionReason,
      };
    } finally {
      syncInFlight = null;
      emitSyncStateChanged();
    }
  })();

  return syncInFlight;
}

export function startDesktopAutoSync(): void {
  if (autoSyncStarted || typeof window === 'undefined') return;
  autoSyncStarted = true;

  const attemptHealthyAutoSync = async (refreshLists = false) => {
    if (!navigator.onLine || !hasActiveAuthSession() || isAutoSyncPaused()) return;
    const healthy = await checkDesktopServerHealth();
    if (!healthy) return;
    if (loadDesktopOfflineQueue().length > 0 && !syncInFlight && !isAutoSyncPaused()) {
      await syncDesktopOfflineQueue();
    }
    if (refreshLists) {
      void refreshDesktopClassListCache();
    }
  };

  const handleOnline = () => {
    emitSyncStateChanged();
    void attemptHealthyAutoSync(true);
  };

  const handleOffline = () => {
    emitSyncStateChanged();
  };

  const handleStorage = (event: StorageEvent) => {
    if (
      event.key === 'attendsure_access' ||
      event.key === 'attendsure_user_id' ||
      event.key === 'attendsure_username'
    ) {
      resetDesktopSyncBackoff();
      emitSyncStateChanged();
      return;
    }
    if (event.key === getScopedQueueKey() || event.key === DESKTOP_OFFLINE_QUEUE_KEY) {
      emitSyncStateChanged();
    }
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  window.addEventListener('storage', handleStorage);

  if (retryIntervalId) clearInterval(retryIntervalId);
  retryIntervalId = setInterval(() => {
    if (navigator.onLine && !isAutoSyncPaused() && loadDesktopOfflineQueue().length > 0 && !syncInFlight) {
      void attemptHealthyAutoSync(false);
    }
  }, AUTO_RETRY_INTERVAL_MS);

  if (navigator.onLine && !isAutoSyncPaused() && loadDesktopOfflineQueue().length > 0) {
    void attemptHealthyAutoSync(false);
  }
}

export function useDesktopSyncStatus(serverOnlineHint = true): DesktopSyncStatus & {
  syncNow: () => Promise<DesktopSyncSummary>;
} {
  const [browserOnline, setBrowserOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingCount, setPendingCount] = useState<number>(() => loadDesktopOfflineQueue().length);
  const [isSyncing, setIsSyncing] = useState<boolean>(() => Boolean(syncInFlight));
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(() => lastSyncedTimestamp);

  useEffect(() => {
    startDesktopAutoSync();

    const syncUi = () => {
      setBrowserOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
      setPendingCount(loadDesktopOfflineQueue().length);
      setIsSyncing(Boolean(syncInFlight));
      setLastSyncedAt(lastSyncedTimestamp);
    };

    syncUi();
    window.addEventListener(SYNC_EVENT_NAME, syncUi);
    window.addEventListener('online', syncUi);
    window.addEventListener('offline', syncUi);
    return () => {
      window.removeEventListener(SYNC_EVENT_NAME, syncUi);
      window.removeEventListener('online', syncUi);
      window.removeEventListener('offline', syncUi);
    };
  }, []);

  return {
    isOnline: browserOnline && serverOnlineHint,
    isSyncing,
    pendingCount,
    lastSyncedAt,
    syncNow: () => syncDesktopOfflineQueue({ manual: true }),
  };
}
