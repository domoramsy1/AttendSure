// AttendSure Mobile - Unified Offline Queue Service (Student QR + Campus GPS Telemetry)
// File: D:\AttendSure\mobile\src\services\offlineQueue.ts

/**
 * AttendSure - Single Shared Offline Storage & Sync Queue Engine
 * Consolidates foreground and background offline GPS pings into one safe queue
 * with automatic migration from legacy queue keys and full preservation of
 * recorded_at, gps_timestamp_ms, ping_source='OFFLINE_QUEUE', and phone health telemetry.
 * File: mobile/src/services/offlineQueue.ts
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter } from 'react-native';
import {
  apiClient,
  clearStoredAuthTokens,
  getValidAccessToken,
  isJwtString,
  notifyAuthExpired,
  refreshAccessTokenDetailed,
} from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { cleanUrl, getServerBaseUrl, SERVER_URL_STORAGE_KEY } from './configService';
import { getManilaDateString, getServerNowMs, syncServerClockFromHeaders } from '../utils/formatters';
import type { CampusPingSource, PhoneAppStateType, PhoneNetworkType } from '../types';

export const OFFLINE_QUEUE_CHANGED_EVENT = 'attendsure:offline-queue-changed';
const UNIFIED_GPS_QUEUE_KEY = 'attendsure_unified_gps_queue_v3';
const LEGACY_BG_GPS_QUEUE_KEY = 'attendsure_bg_gps_queue_v2';
const OFFLINE_QUEUE_KEY = 'attendsure_offline_queue';
const OFFLINE_QR_SCANS_KEY = 'attendsure_offline_qr_scans';
const OFFLINE_CLASS_LISTS_KEY = 'attendsure_cached_class_lists_v1';

const MAX_RETRY_ATTEMPTS = 8;
const MAX_QR_PERMANENT_RETRIES = 3;
const MAX_QUEUED_GPS_PINGS = 24;
const MAX_GPS_PINGS_PER_FLUSH = 8;
const GPS_RATE_LIMIT_BACKOFF_MS = 60000;
const MAX_HEARTBEAT_AGE_MS = 24 * 60 * 60 * 1000;

let isSyncing = false;
let isSyncingQr = false;
let isFlushingPings = false;
let gpsPingBackoffUntil = 0;
let legacyMigrated = false;

function emitQueueChanged(): void {
  try {
    DeviceEventEmitter.emit(OFFLINE_QUEUE_CHANGED_EVENT);
  } catch {}
}

export interface CachedMobileStudent {
  student_id: number;
  lrn: string;
  full_name: string;
  photo_url?: string | null;
  qr_token?: string;
  qr_payload?: string;
}

export interface CachedMobileClassPeriod {
  schedule_id: number | null;
  is_homeroom_fallback?: boolean;
  section_id?: number;
  section_name: string;
  subject_code: string;
  subject_title: string;
  time_display: string;
  day_of_week?: string;
  students?: CachedMobileStudent[];
}

export interface MobileLocalQrCheckResult {
  ok: boolean;
  reason?: string;
  matchedStudent?: CachedMobileStudent | null;
  matchedSectionName?: string;
  inSelectedPeriod: boolean;
}

export interface QueuedCampusPingPayload {
  device_id?: string | null;
  client_device_id?: string | null;
  device_model?: string | null;
  latitude: number;
  longitude: number;
  accuracy_meters?: number | null;
  accuracy?: number | null;
  speed_mps?: number | null;
  gps_timestamp_ms?: number | null;
  recorded_at?: string | null;
  battery_percent?: number | null;
  is_charging?: boolean | null;
  is_low_power_mode?: boolean | null;
  network_type?: PhoneNetworkType | string | null;
  is_gps_enabled?: boolean | null;
  is_mock_location?: boolean;
  app_state?: PhoneAppStateType | string | null;
  ping_source?: CampusPingSource | string | null;
}

export interface StoredCampusPingRecord {
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  speed_mps: number | null;
  gps_timestamp_ms: number;
  recorded_at: string;
  device_id: string;
  device_model: string | null;
  battery_percent: number | null;
  is_charging: boolean | null;
  is_low_power_mode: boolean | null;
  network_type: PhoneNetworkType;
  is_gps_enabled: boolean;
  is_mock_location: false;
  app_state: PhoneAppStateType;
  ping_source: 'OFFLINE_QUEUE';
}

export interface QueuedQrScan {
  client_event_id?: string;
  client_scan_uuid: string;
  qr_token: string;
  period_id: number | null;
  student_lrn?: string;
  student_name?: string;
  section_name?: string;
  scan_type?: 'CLASS_QR';
  scanned_at: string;
  retryCount?: number;
}

export interface OfflineQueueItem {
  id: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH';
  payload: unknown;
  timestamp: number;
  retryCount?: number;
}

function isAllowedRelativeEndpoint(endpoint?: string | null): endpoint is string {
  if (!endpoint || typeof endpoint !== 'string') return false;
  const trimmed = endpoint.trim();
  if (!trimmed) return false;
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ||
    trimmed.startsWith('//') ||
    trimmed.includes('..') ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return false;
  }
  return true;
}

function isPingEndpoint(endpoint: string): boolean {
  const lower = endpoint.toLowerCase();
  return lower.includes('campus/ping') || lower.includes('campus/check-in');
}

function normalizeNetworkType(raw: unknown): PhoneNetworkType {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'WIFI' || upper === 'CELLULAR' || upper === 'NONE') {
    return upper;
  }
  return 'UNKNOWN';
}

function normalizeAppState(raw: unknown): PhoneAppStateType {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'ACTIVE' || upper === 'BACKGROUND') {
    return upper;
  }
  return 'UNKNOWN';
}

function normalizeStoredPing(
  raw: QueuedCampusPingPayload | null | undefined,
  fallbackTimestampMs?: number
): StoredCampusPingRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.is_mock_location) return null;

  const lat = Number(raw.latitude);
  const lng = Number(raw.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  let tsMs = Number(raw.gps_timestamp_ms);
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    if (raw.recorded_at) {
      const parsedMs = Date.parse(String(raw.recorded_at));
      if (Number.isFinite(parsedMs) && parsedMs > 0) {
        tsMs = parsedMs;
      }
    }
  }
  if (!Number.isFinite(tsMs) || tsMs <= 0) {
    tsMs = fallbackTimestampMs && fallbackTimestampMs > 0 ? fallbackTimestampMs : Date.now();
  }
  tsMs = Math.round(tsMs);

  let recordedAtIso = String(raw.recorded_at || '').trim();
  if (!recordedAtIso || Number.isNaN(Date.parse(recordedAtIso))) {
    recordedAtIso = new Date(tsMs).toISOString();
  }

  const rawAccuracy = raw.accuracy_meters ?? raw.accuracy;
  const accuracyMeters =
    typeof rawAccuracy === 'number' && Number.isFinite(rawAccuracy) && rawAccuracy >= 0
      ? Math.round(rawAccuracy * 10) / 10
      : null;

  const speedMps =
    typeof raw.speed_mps === 'number' && Number.isFinite(raw.speed_mps) && raw.speed_mps >= 0
      ? Math.round(raw.speed_mps * 100) / 100
      : null;

  const batteryPercent =
    typeof raw.battery_percent === 'number' && Number.isFinite(raw.battery_percent)
      ? Math.min(100, Math.max(0, Math.round(raw.battery_percent)))
      : null;

  return {
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
    accuracy_meters: accuracyMeters,
    speed_mps: speedMps,
    gps_timestamp_ms: tsMs,
    recorded_at: recordedAtIso,
    device_id: String(raw.device_id ?? raw.client_device_id ?? '').trim(),
    device_model: raw.device_model ? String(raw.device_model).trim().slice(0, 120) : null,
    battery_percent: batteryPercent,
    is_charging: typeof raw.is_charging === 'boolean' ? raw.is_charging : null,
    is_low_power_mode: typeof raw.is_low_power_mode === 'boolean' ? raw.is_low_power_mode : null,
    network_type: normalizeNetworkType(raw.network_type),
    is_gps_enabled: raw.is_gps_enabled !== false,
    is_mock_location: false,
    app_state: normalizeAppState(raw.app_state),
    ping_source: 'OFFLINE_QUEUE',
  };
}

export function resetOfflineQueueState(): void {
  gpsPingBackoffUntil = 0;
}

function pruneAndSortPings(items: StoredCampusPingRecord[]): StoredCampusPingRecord[] {
  const cutoff = getServerNowMs() - MAX_HEARTBEAT_AGE_MS;
  const dedup = new Map<number, StoredCampusPingRecord>();

  for (const item of items) {
    if (!item || item.gps_timestamp_ms < cutoff) continue;
    dedup.set(item.gps_timestamp_ms, { ...item, ping_source: 'OFFLINE_QUEUE' });
  }

  return Array.from(dedup.values())
    .sort((a, b) => a.gps_timestamp_ms - b.gps_timestamp_ms)
    .slice(-MAX_QUEUED_GPS_PINGS);
}

async function readQueueSafe(): Promise<OfflineQueueItem[]> {
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

async function readQrScansSafe(): Promise<QueuedQrScan[]> {
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_QR_SCANS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is QueuedQrScan => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const eventId = String(item.client_event_id || item.client_scan_uuid || '').trim();
        return {
          ...item,
          client_event_id: eventId,
          client_scan_uuid: eventId,
          scan_type: 'CLASS_QR' as const,
        };
      })
      .filter((item) => Boolean(item.client_scan_uuid && item.qr_token));
  } catch {
    return [];
  }
}

export async function getCachedMobileClassLists(): Promise<CachedMobileClassPeriod[]> {
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_CLASS_LISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as
      | { periods?: CachedMobileClassPeriod[] }
      | CachedMobileClassPeriod[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.periods)
        ? parsed.periods
        : [];
    return list.filter(
      (p) =>
        p &&
        (Number(p.schedule_id) > 0 ||
          (Boolean(p.is_homeroom_fallback) && Number(p.section_id) > 0))
    );
  } catch {
    return [];
  }
}

export async function cacheMobileClassLists(periods: CachedMobileClassPeriod[]): Promise<void> {
  try {
    const cleaned = periods.filter(
      (p) =>
        p &&
        (Number(p.schedule_id) > 0 ||
          (Boolean(p.is_homeroom_fallback) && Number(p.section_id) > 0))
    );
    await AsyncStorage.setItem(
      OFFLINE_CLASS_LISTS_KEY,
      JSON.stringify({
        cached_at: new Date().toISOString(),
        periods: cleaned,
      })
    );
  } catch {}
}

export async function refreshMobileClassListCache(): Promise<CachedMobileClassPeriod[]> {
  try {
    const res = await apiClient.get(ENDPOINTS.ATTENDANCE_CLASSES, { timeout: 8000 });
    const raw = Array.isArray(res.data) ? res.data : res.data?.results || [];
    const mapped: CachedMobileClassPeriod[] = raw
      .filter((item: any) => {
        if (!item) return false;
        const hasPeriodId = Number(item.schedule_id || item.id) > 0;
        const isHomeroomFallback =
          Boolean(item.is_homeroom_fallback) ||
          (item.subject_code === 'ADV' && !hasPeriodId);
        return hasPeriodId || (isHomeroomFallback && Number(item.section_id) > 0);
      })
      .map((item: any) => {
        const rawSchedId = Number(item.schedule_id ?? (item.is_homeroom_fallback ? 0 : item.id) ?? 0);
        const isFallback = Boolean(item.is_homeroom_fallback) || rawSchedId <= 0;
        return {
          schedule_id: isFallback ? null : rawSchedId,
          is_homeroom_fallback: isFallback,
          section_id: Number(item.section_id || 0),
          section_name: String(item.section_name || item.name || 'Section'),
          subject_code: String(item.subject_code || (isFallback ? 'ADV' : 'CLASS')),
          subject_title: String(item.subject_title || item.subject_name || (isFallback ? 'Homeroom' : 'Class')),
          time_display: String(item.time_display || ''),
          day_of_week: String(item.day_of_week || 'ALL_WEEKDAYS'),
          students: Array.isArray(item.students)
            ? item.students.map((st: any) => ({
                student_id: Number(st.student_id || st.id || 0),
                lrn: String(st.lrn || ''),
                full_name: String(st.full_name || st.name || 'Student'),
                photo_url: st.photo_url ?? null,
                qr_token: st.qr_token ? String(st.qr_token) : undefined,
                qr_payload: st.qr_payload ? String(st.qr_payload) : undefined,
              }))
            : [],
        };
      });
    await cacheMobileClassLists(mapped);
    return mapped;
  } catch {
    return getCachedMobileClassLists();
  }
}

export async function verifyMobileQrLocallyOffline(
  rawQr: string,
  selectedPeriodId: number | null,
  cachedPeriodsInput?: CachedMobileClassPeriod[],
  selectedSectionId?: number | null
): Promise<MobileLocalQrCheckResult> {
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

  const extractedLrn = body.slice(0, pipeIdx).trim();
  const cachedPeriods = cachedPeriodsInput ?? (await getCachedMobileClassLists());
  if (cachedPeriods.length === 0) {
    return {
      ok: true,
      matchedStudent: extractedLrn
        ? { student_id: 0, lrn: extractedLrn, full_name: `Student (LRN ${extractedLrn})` }
        : null,
      inSelectedPeriod: true,
    };
  }

  const matchInPeriod = (period: CachedMobileClassPeriod): CachedMobileStudent | null => {
    const list = Array.isArray(period.students) ? period.students : [];
    return (
      list.find(
        (st) =>
          (st.qr_payload && st.qr_payload === clean) ||
          (st.lrn && st.qr_token && body.startsWith(`${st.lrn}|${st.qr_token}:`))
      ) || null
    );
  };

  if (selectedPeriodId && selectedPeriodId > 0) {
    const selected = cachedPeriods.find(
      (p) => !p.is_homeroom_fallback && Number(p.schedule_id) === selectedPeriodId
    );
    if (selected) {
      const matched = matchInPeriod(selected);
      if (matched) {
        return {
          ok: true,
          matchedStudent: matched,
          matchedSectionName: selected.section_name,
          inSelectedPeriod: true,
        };
      }
    }
  } else if (selectedSectionId && selectedSectionId > 0) {
    const selected = cachedPeriods.find((p) => Number(p.section_id) === selectedSectionId);
    if (selected) {
      const matched = matchInPeriod(selected);
      if (matched) {
        return {
          ok: true,
          matchedStudent: matched,
          matchedSectionName: selected.section_name,
          inSelectedPeriod: true,
        };
      }
    }
  }

  for (const period of cachedPeriods) {
    const matched = matchInPeriod(period);
    if (matched) {
      const mismatchedPeriod = Boolean(selectedPeriodId && selectedPeriodId > 0);
      const mismatchedSection = Boolean(
        !mismatchedPeriod &&
          selectedSectionId &&
          selectedSectionId > 0 &&
          Number(period.section_id || 0) !== selectedSectionId
      );
      if (mismatchedPeriod || mismatchedSection) {
        return {
          ok: false,
          matchedStudent: matched,
          matchedSectionName: period.section_name,
          inSelectedPeriod: false,
          reason: `${matched.full_name} belongs to ${period.section_name}, not the selected class period.`,
        };
      }
      return {
        ok: true,
        matchedStudent: matched,
        matchedSectionName: period.section_name,
        inSelectedPeriod: true,
      };
    }
  }

  return {
    ok: true,
    matchedStudent: extractedLrn
      ? { student_id: 0, lrn: extractedLrn, full_name: `Student (LRN ${extractedLrn})` }
      : null,
    inSelectedPeriod: true,
  };
}

async function readRawUnifiedPings(): Promise<StoredCampusPingRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(UNIFIED_GPS_QUEUE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const normalized: StoredCampusPingRecord[] = [];
    for (const entry of parsed) {
      const clean = normalizeStoredPing(entry as QueuedCampusPingPayload);
      if (clean) normalized.push(clean);
    }
    return pruneAndSortPings(normalized);
  } catch {
    return [];
  }
}

async function writeUnifiedPings(items: StoredCampusPingRecord[]): Promise<void> {
  const cleaned = pruneAndSortPings(items);
  await AsyncStorage.setItem(UNIFIED_GPS_QUEUE_KEY, JSON.stringify(cleaned));
}

/**
 * Safely drains any leftover pings from both old keys (`attendsure_bg_gps_queue_v2`
 * and ping entries inside `attendsure_offline_queue`) into the single unified queue.
 */
async function ensureLegacyGpsQueuesMigrated(): Promise<void> {
  if (legacyMigrated) return;
  legacyMigrated = true;

  try {
    const [existingUnified, legacyBgRaw, legacyGeneral] = await Promise.all([
      readRawUnifiedPings(),
      AsyncStorage.getItem(LEGACY_BG_GPS_QUEUE_KEY).catch(() => null),
      readQueueSafe(),
    ]);

    const migrated: StoredCampusPingRecord[] = [...existingUnified];
    let dirty = false;

    if (legacyBgRaw) {
      try {
        const parsedBg: unknown = JSON.parse(legacyBgRaw);
        if (Array.isArray(parsedBg)) {
          for (const item of parsedBg) {
            const clean = normalizeStoredPing(item as QueuedCampusPingPayload);
            if (clean) {
              migrated.push(clean);
              dirty = true;
            }
          }
        }
      } catch {}
      await AsyncStorage.removeItem(LEGACY_BG_GPS_QUEUE_KEY).catch(() => {});
    }

    const nonPingGeneral: OfflineQueueItem[] = [];
    let removedGeneralPing = false;
    for (const item of legacyGeneral) {
      if (item && isPingEndpoint(item.endpoint || '')) {
        const clean = normalizeStoredPing(
          item.payload as QueuedCampusPingPayload,
          item.timestamp
        );
        if (clean) {
          migrated.push(clean);
          dirty = true;
        }
        removedGeneralPing = true;
      } else {
        nonPingGeneral.push(item);
      }
    }

    if (dirty) {
      await writeUnifiedPings(migrated);
    }
    if (removedGeneralPing) {
      await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(nonPingGeneral)).catch(() => {});
    }
  } catch {
    // Migration failure should never block normal app operation
  }
}

export async function getQueuedQrScans(): Promise<QueuedQrScan[]> {
  return readQrScansSafe();
}

export async function getQueuedCampusPings(): Promise<StoredCampusPingRecord[]> {
  await ensureLegacyGpsQueuesMigrated();
  return readRawUnifiedPings();
}

export async function getUnsyncedCount(): Promise<number> {
  await ensureLegacyGpsQueuesMigrated();
  const [items, qrScans, gpsPings] = await Promise.all([
    readQueueSafe(),
    readQrScansSafe(),
    readRawUnifiedPings(),
  ]);
  return items.length + qrScans.length + gpsPings.length;
}

function getLocalScanDayStamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return getManilaDateString(dt);
}

export async function enqueueOfflineQrScanDetailed(
  scan: QueuedQrScan
): Promise<{ count: number; alreadyQueued: boolean; entry: QueuedQrScan }> {
  try {
    const current = await readQrScansSafe();
    const eventId = String(scan.client_event_id || scan.client_scan_uuid).trim();
    const scanDay = getLocalScanDayStamp(scan.scanned_at);

    const duplicate = current.find(
      (s) =>
        s.client_scan_uuid === eventId ||
        s.client_event_id === eventId ||
        (s.qr_token === scan.qr_token &&
          s.period_id === scan.period_id &&
          getLocalScanDayStamp(s.scanned_at) === scanDay)
    );
    if (duplicate) {
      return { count: current.length, alreadyQueued: true, entry: duplicate };
    }

    const normalizedEntry: QueuedQrScan = {
      ...scan,
      client_event_id: eventId,
      client_scan_uuid: eventId,
      scan_type: 'CLASS_QR',
      retryCount: scan.retryCount ?? 0,
    };
    current.push(normalizedEntry);
    await AsyncStorage.setItem(OFFLINE_QR_SCANS_KEY, JSON.stringify(current));
    emitQueueChanged();
    return { count: current.length, alreadyQueued: false, entry: normalizedEntry };
  } catch {
    return { count: 0, alreadyQueued: false, entry: scan };
  }
}

export async function enqueueOfflineQrScan(scan: QueuedQrScan): Promise<number> {
  const result = await enqueueOfflineQrScanDetailed(scan);
  return result.count;
}

interface ServerOfflineItemResult {
  client_event_id?: string | null;
  client_scan_uuid?: string | null;
  status?: 'synced' | 'already_synced' | 'rejected';
  reason?: string;
}

interface ServerOfflineSyncPayload {
  synced_count?: number;
  already_synced_count?: number;
  duplicate_count?: number;
  rejected_count?: number;
  results?: ServerOfflineItemResult[];
}

export async function syncOfflineQrScans(): Promise<{
  synced: number;
  alreadySynced: number;
  rejected: number;
  remaining: number;
  errorMessage?: string;
}> {
  if (isSyncingQr) {
    const current = await readQrScansSafe();
    return { synced: 0, alreadySynced: 0, rejected: 0, remaining: current.length };
  }

  const scans = await readQrScansSafe();
  if (scans.length === 0) {
    return { synced: 0, alreadySynced: 0, rejected: 0, remaining: 0 };
  }

  isSyncingQr = true;
  const batch = scans.slice(0, 500);
  const apiScans = batch.map((s) => {
    const eventId = s.client_event_id || s.client_scan_uuid;
    return {
      client_event_id: eventId,
      client_scan_uuid: eventId,
      qr_token: s.qr_token,
      period_id: s.period_id,
      student_lrn: s.student_lrn,
      scan_type: s.scan_type || 'CLASS_QR',
      scanned_at: s.scanned_at,
    };
  });

  try {
    const res = await apiClient.post<ServerOfflineSyncPayload>(
      ENDPOINTS.ATTENDANCE_OFFLINE_SYNC,
      { scans: apiScans },
      { timeout: 15000 }
    );
    const data = res.data || {};
    const itemResults = Array.isArray(data.results) ? data.results : [];

    // Only clear items explicitly confirmed by the Django server as synced or already_synced
    const confirmedIds = new Set<string>();
    const rejectedIds = new Set<string>();
    let firstRejectReason: string | undefined;

    if (itemResults.length > 0) {
      for (const item of itemResults) {
        const id = String(item.client_event_id || item.client_scan_uuid || '').trim();
        if (!id) continue;
        if (item.status === 'synced' || item.status === 'already_synced') {
          confirmedIds.add(id);
        } else if (item.status === 'rejected') {
          rejectedIds.add(id);
          if (!firstRejectReason && item.reason) {
            firstRejectReason = item.reason;
          }
        }
      }
    } else {
      // Never drop queued scans when the server response omits per-item confirmation
      const latest = await readQrScansSafe();
      return {
        synced: 0,
        alreadySynced: 0,
        rejected: 0,
        remaining: latest.length,
        errorMessage:
          'Server did not confirm individual offline scans. Kept all saved scans safely on this phone.',
      };
    }

    const latest = await readQrScansSafe();
    const stillPending: QueuedQrScan[] = [];
    for (const item of latest) {
      const id = item.client_event_id || item.client_scan_uuid;
      if (confirmedIds.has(id)) {
        continue;
      }
      if (rejectedIds.has(id)) {
        const nextRetry = (item.retryCount || 0) + 1;
        if (nextRetry < MAX_QR_PERMANENT_RETRIES) {
          stillPending.push({ ...item, retryCount: nextRetry });
        }
        continue;
      }
      stillPending.push(item);
    }

    await AsyncStorage.setItem(OFFLINE_QR_SCANS_KEY, JSON.stringify(stillPending));
    emitQueueChanged();

    const syncedCount = Number(data.synced_count ?? 0);
    const alreadySyncedCount = Number(data.already_synced_count ?? data.duplicate_count ?? 0);
    const rejectedCount = Number(data.rejected_count ?? rejectedIds.size);

    if (syncedCount > 0 || alreadySyncedCount > 0) {
      DeviceEventEmitter.emit('attendsure:attendance-updated', {
        syncedCount: syncedCount + alreadySyncedCount,
      });
    }

    return {
      synced: syncedCount + alreadySyncedCount,
      alreadySynced: alreadySyncedCount,
      rejected: rejectedCount,
      remaining: stillPending.length,
      errorMessage:
        syncedCount === 0 && alreadySyncedCount === 0 && firstRejectReason
          ? firstRejectReason
          : undefined,
    };
  } catch (err: unknown) {
    const status = (err as { response?: { status?: number } })?.response?.status;

    if (status === 401) {
      return {
        synced: 0,
        alreadySynced: 0,
        rejected: 0,
        remaining: scans.length,
        errorMessage: 'Session needs refresh before syncing. Retrying shortly.',
      };
    }

    if (status === 429) {
      return {
        synced: 0,
        alreadySynced: 0,
        rejected: 0,
        remaining: scans.length,
        errorMessage: 'The school server is busy right now. Your saved scans will retry automatically in a few seconds.',
      };
    }

    if (status === 503 || (status && status >= 500)) {
      return {
        synced: 0,
        alreadySynced: 0,
        rejected: 0,
        remaining: scans.length,
        errorMessage: 'The school server is momentarily busy. Your saved scans are safe and will retry automatically.',
      };
    }

    if (status === 400 || status === 403) {
      const snapshotIds = new Set(batch.map((s) => s.client_event_id || s.client_scan_uuid));
      const latest = await readQrScansSafe();
      const nextQueue: QueuedQrScan[] = [];
      let droppedCount = 0;

      for (const item of latest) {
        const id = item.client_event_id || item.client_scan_uuid;
        if (!snapshotIds.has(id)) {
          nextQueue.push(item);
          continue;
        }
        const nextRetry = (item.retryCount || 0) + 1;
        if (nextRetry < MAX_QR_PERMANENT_RETRIES) {
          nextQueue.push({ ...item, retryCount: nextRetry });
        } else {
          droppedCount += 1;
        }
      }

      if (droppedCount > 0) {
        console.warn(
          `[AttendSure] Removed ${droppedCount} unrecoverable offline QR scan(s) after HTTP ${status} (${MAX_QR_PERMANENT_RETRIES} tries).`
        );
      }

      await AsyncStorage.setItem(OFFLINE_QR_SCANS_KEY, JSON.stringify(nextQueue));
      emitQueueChanged();
      return {
        synced: 0,
        alreadySynced: 0,
        rejected: droppedCount,
        remaining: nextQueue.length,
        errorMessage:
          status === 403
            ? 'Your account does not have permission to sync scans for that class list.'
            : 'Saved scans could not be accepted by the server.',
      };
    }

    return {
      synced: 0,
      alreadySynced: 0,
      rejected: 0,
      remaining: scans.length,
      errorMessage: 'Your phone is still offline or reconnecting. Saved scans will upload automatically.',
    };
  } finally {
    isSyncingQr = false;
  }
}

/**
 * Enqueues a campus GPS ping with ALL phone health and timestamp fields preserved.
 * Used identically by both foreground telemetry and the background location task.
 */
export async function enqueueOfflineHeartbeat(payload: QueuedCampusPingPayload): Promise<number> {
  const normalized = normalizeStoredPing(payload);
  if (!normalized) return 0;

  try {
    await ensureLegacyGpsQueuesMigrated();
    const current = await readRawUnifiedPings();
    const next = pruneAndSortPings([...current, normalized]);
    await writeUnifiedPings(next);
    emitQueueChanged();
    return next.length;
  } catch {
    return 0;
  }
}

async function resolveBackgroundServerBase(): Promise<string | null> {
  try {
    const base = await getServerBaseUrl();
    if (base && /^https?:\/\//i.test(base)) {
      return cleanUrl(base);
    }
  } catch {}
  const saved = await AsyncStorage.getItem(SERVER_URL_STORAGE_KEY).catch(() => null);
  if (saved && /^https?:\/\//i.test(saved)) {
    return cleanUrl(saved);
  }
  return null;
}

type PingPostOutcome = 'OK' | 'OFF_DUTY' | 'DROP' | 'AUTH_EXPIRED' | 'RATE_LIMITED' | 'RETRY';

async function postQueuedPingFetch(
  apiBaseUrl: string,
  accessToken: string,
  ping: StoredCampusPingRecord
): Promise<PingPostOutcome> {
  const cleanBase = cleanUrl(apiBaseUrl);
  if (!/^https?:\/\//i.test(cleanBase)) return 'RETRY';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${cleanBase}/api/v1/campus/ping/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'X-Device-ID': ping.device_id,
      },
      body: JSON.stringify({ ...ping, ping_source: 'OFFLINE_QUEUE' }),
      signal: controller.signal,
    });

    syncServerClockFromHeaders(response.headers);

    if (response.ok) {
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (
        data &&
        typeof data === 'object' &&
        (data.is_clocked_in === false ||
          (data.zone_status === 'OFF_DUTY' &&
            !data.in_grace_period &&
            data.is_clocked_in !== true))
      ) {
        return 'OFF_DUTY';
      }
      return 'OK';
    }
    if (response.status === 401) return 'AUTH_EXPIRED';
    if (response.status === 429) return 'RATE_LIMITED';
    if (
      response.status === 400 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 409
    ) {
      return 'DROP';
    }
    return 'RETRY';
  } catch {
    return 'RETRY';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Flushes queued offline campus GPS pings chronologically while preserving
 * `ping_source: 'OFFLINE_QUEUE'`, original `recorded_at`, `gps_timestamp_ms`,
 * and every phone health field. Capped per pass with 429 backoff so GPS telemetry
 * never floods the server or delays student QR attendance sync.
 */
export async function flushUnifiedOfflineGpsPings(): Promise<{
  synced: number;
  remaining: number;
}> {
  if (isFlushingPings || Date.now() < gpsPingBackoffUntil) {
    const current = await readRawUnifiedPings();
    return { synced: 0, remaining: current.length };
  }

  isFlushingPings = true;
  let syncedCount = 0;

  try {
    await ensureLegacyGpsQueuesMigrated();
    const queue = await readRawUnifiedPings();
    if (queue.length === 0) {
      return { synced: 0, remaining: 0 };
    }

    const [apiBaseUrl, initialToken] = await Promise.all([
      resolveBackgroundServerBase(),
      getValidAccessToken(false),
    ]);

    if (!apiBaseUrl || !initialToken || !isJwtString(initialToken)) {
      return { synced: 0, remaining: queue.length };
    }

    let currentToken = initialToken;
    let dutyStopped = false;
    const processedTimestamps = new Set<number>();
    const flushBatch = queue.slice(0, MAX_GPS_PINGS_PER_FLUSH);

    for (let i = 0; i < flushBatch.length; i += 1) {
      const ping: StoredCampusPingRecord = {
        ...flushBatch[i],
        ping_source: 'OFFLINE_QUEUE',
      };

      let outcome = await postQueuedPingFetch(apiBaseUrl, currentToken, ping);

      if (outcome === 'AUTH_EXPIRED') {
        const refreshResult = await refreshAccessTokenDetailed();
        if (
          refreshResult.accessToken &&
          isJwtString(refreshResult.accessToken) &&
          refreshResult.accessToken !== currentToken
        ) {
          currentToken = refreshResult.accessToken;
          outcome = await postQueuedPingFetch(apiBaseUrl, currentToken, ping);
        } else if (refreshResult.rejectedByServer) {
          await clearStoredAuthTokens({ preserveOfflineQueues: true }).catch(() => {});
          if (!dutyStopped) {
            dutyStopped = true;
            try {
              const { stopTeacherBackgroundTracking } = await import('./backgroundLocation');
              await stopTeacherBackgroundTracking();
            } catch {
              await AsyncStorage.setItem('attendsure_teacher_on_duty', 'false').catch(() => {});
            }
          }
          notifyAuthExpired();
          break;
        }
      }

      if (outcome === 'OK') {
        syncedCount += 1;
        processedTimestamps.add(ping.gps_timestamp_ms);
        continue;
      }

      if (outcome === 'OFF_DUTY') {
        syncedCount += 1;
        processedTimestamps.add(ping.gps_timestamp_ms);
        if (!dutyStopped) {
          dutyStopped = true;
          try {
            const { stopTeacherBackgroundTracking } = await import('./backgroundLocation');
            await stopTeacherBackgroundTracking();
          } catch {
            await AsyncStorage.setItem('attendsure_teacher_on_duty', 'false').catch(() => {});
          }
        }
        continue;
      }

      if (outcome === 'DROP') {
        processedTimestamps.add(ping.gps_timestamp_ms);
        continue;
      }

      if (outcome === 'RATE_LIMITED') {
        gpsPingBackoffUntil = Date.now() + GPS_RATE_LIMIT_BACKOFF_MS;
        break;
      }

      // Stop on transient error or unrecoverable auth expiry; keep remaining items ordered
      break;
    }

    if (processedTimestamps.size === 0) {
      return { synced: 0, remaining: queue.length };
    }

    const latest = await readRawUnifiedPings();
    const stillPending = latest.filter((item) => !processedTimestamps.has(item.gps_timestamp_ms));
    await writeUnifiedPings(stillPending);
    emitQueueChanged();

    return { synced: syncedCount, remaining: stillPending.length };
  } catch {
    const current = await readRawUnifiedPings();
    return { synced: syncedCount, remaining: current.length };
  } finally {
    isFlushingPings = false;
  }
}

export async function queueOfflineAction(
  endpoint: string,
  payload: unknown,
  method: 'POST' | 'PUT' | 'PATCH' = 'POST'
): Promise<void> {
  if (!isAllowedRelativeEndpoint(endpoint)) return;
  const safeEndpoint = endpoint.trim();

  if (isPingEndpoint(safeEndpoint) && payload && typeof payload === 'object') {
    await enqueueOfflineHeartbeat(payload as QueuedCampusPingPayload);
    return;
  }

  try {
    const queue = await readQueueSafe();
    queue.push({
      id: `${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      endpoint: safeEndpoint,
      method,
      payload,
      timestamp: Date.now(),
      retryCount: 0,
    });
    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {}
}

export async function syncOfflineQueue(options?: { skipQrSync?: boolean }): Promise<{
  synced: number;
  alreadySynced?: number;
  rejected?: number;
  remaining: number;
  errorMessage?: string;
}> {
  if (isSyncing) {
    return { synced: 0, remaining: await getUnsyncedCount() };
  }

  isSyncing = true;
  let totalSynced = 0;

  try {
    await ensureLegacyGpsQueuesMigrated();

    // 1. Batch-sync any queued offline student QR scans (unless caller already synced them)
    const qrResult = options?.skipQrSync
      ? {
          synced: 0,
          alreadySynced: 0,
          rejected: 0,
          remaining: (await readQrScansSafe()).length,
          errorMessage: undefined as string | undefined,
        }
      : await syncOfflineQrScans();
    totalSynced += qrResult.synced;

    // 2. Chronologically flush the unified offline GPS ping queue
    const pingResult = await flushUnifiedOfflineGpsPings();
    totalSynced += pingResult.synced;

    // 3. Sync general non-ping queued actions
    const queue = await readQueueSafe();
    if (queue.length === 0) {
      return {
        synced: totalSynced,
        alreadySynced: qrResult.alreadySynced,
        rejected: qrResult.rejected,
        remaining: qrResult.remaining + pingResult.remaining,
        errorMessage: qrResult.errorMessage,
      };
    }

    const snapshotIds = new Set(queue.map((item) => item.id));
    const remaining: OfflineQueueItem[] = [];

    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (!isAllowedRelativeEndpoint(item?.endpoint)) continue;
      if (isPingEndpoint(item.endpoint)) {
        await enqueueOfflineHeartbeat(item.payload as QueuedCampusPingPayload);
        continue;
      }

      try {
        if (item.method === 'PUT') {
          await apiClient.put(item.endpoint, item.payload, { timeout: 7000 });
        } else if (item.method === 'PATCH') {
          await apiClient.patch(item.endpoint, item.payload, { timeout: 7000 });
        } else {
          await apiClient.post(item.endpoint, item.payload, { timeout: 7000 });
        }
        totalSynced += 1;
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 401) {
          remaining.push(...queue.slice(i));
          break;
        }
        if (status === 400 || status === 403 || status === 404 || status === 409) continue;

        const nextRetry = (item.retryCount || 0) + 1;
        if (nextRetry < MAX_RETRY_ATTEMPTS) {
          remaining.push({ ...item, retryCount: nextRetry });
        }
      }
    }

    const latestQueue = await readQueueSafe();
    const newlyAdded = latestQueue.filter((item) => !snapshotIds.has(item.id));
    const nextQueue = [...remaining, ...newlyAdded];

    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(nextQueue));
    return {
      synced: totalSynced,
      alreadySynced: qrResult.alreadySynced,
      rejected: qrResult.rejected,
      remaining: nextQueue.length + qrResult.remaining + pingResult.remaining,
      errorMessage: qrResult.errorMessage,
    };
  } catch {
    return { synced: totalSynced, remaining: await getUnsyncedCount() };
  } finally {
    isSyncing = false;
  }
}

export async function clearOfflineQueue(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      UNIFIED_GPS_QUEUE_KEY,
      LEGACY_BG_GPS_QUEUE_KEY,
      OFFLINE_QUEUE_KEY,
      OFFLINE_QR_SCANS_KEY,
    ]);
    emitQueueChanged();
  } catch {}
}

export async function clearAllOfflineQueuesAndCaches(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      UNIFIED_GPS_QUEUE_KEY,
      LEGACY_BG_GPS_QUEUE_KEY,
      OFFLINE_QUEUE_KEY,
      OFFLINE_QR_SCANS_KEY,
      OFFLINE_CLASS_LISTS_KEY,
    ]);
    emitQueueChanged();
  } catch {}
}
