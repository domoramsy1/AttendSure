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
import type { AxiosRequestConfig } from 'axios';
import * as Crypto from 'expo-crypto';
import { DeviceEventEmitter } from 'react-native';
import {
  apiClient,
  clearStoredAuthTokens,
  getValidAccessToken,
  isDeviceConnected,
  isJwtString,
  notifyAuthExpired,
  refreshAccessTokenDetailed,
  setDeviceConnectivityHint,
} from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { cleanUrl, getServerBaseUrl, SERVER_URL_STORAGE_KEY } from './configService';
import {
  formatManilaIsoTimestamp,
  getManilaDateString,
  getServerNowMs,
  syncServerClockFromHeaders,
} from '../utils/formatters';
import {
  dbClearAllOfflineTables,
  dbDeleteActionsById,
  dbDeleteGpsPingsByUuid,
  dbDeleteQrScansByUuid,
  dbInsertAction,
  dbReadActions,
  dbReadGpsPings,
  dbReadQrScans,
  dbUpdateActionRetry,
  dbUpdateQrScanRetry,
  dbUpsertGpsPing,
  dbUpsertQrScan,
  isSqliteAvailable,
} from './offlineDb';
import type { CampusPingSource, PhoneAppStateType, PhoneNetworkType } from '../types';

export const OFFLINE_QUEUE_CHANGED_EVENT = 'attendsure:offline-queue-changed';
const UNIFIED_GPS_QUEUE_KEY = 'attendsure_unified_gps_queue_v3';
const LEGACY_BG_GPS_QUEUE_KEY = 'attendsure_bg_gps_queue_v2';
const OFFLINE_QUEUE_KEY = 'attendsure_offline_queue';
const OFFLINE_QR_SCANS_KEY = 'attendsure_offline_qr_scans';
const OFFLINE_CLASS_LISTS_KEY = 'attendsure_cached_class_lists_v1';

type OfflineAwareRequestConfig = AxiosRequestConfig & {
  _bypassOfflineCheck?: boolean;
};

const MAX_RETRY_ATTEMPTS = 8;
const MAX_QR_PERMANENT_RETRIES = 3;
const MAX_QUEUED_GPS_PINGS = 2000;
const MAX_GPS_PINGS_PER_FLUSH = 200;
const MAX_GPS_FLUSH_ROUNDS = 5;
const GPS_RATE_LIMIT_BACKOFF_MS = 60000;
const MAX_HEARTBEAT_AGE_MS = 24 * 60 * 60 * 1000;

function makeOfflineUuid(): string {
  try {
    if (typeof Crypto.randomUUID === 'function') {
      return Crypto.randomUUID();
    }
  } catch {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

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
  client_ping_uuid?: string | null;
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
  zone_status?: string | null;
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
  client_ping_uuid: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  speed_mps: number | null;
  gps_timestamp_ms: number;
  recorded_at: string;
  zone_status?: string | null;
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
  if (upper === 'ACTIVE' || upper === 'BACKGROUND' || upper === 'CLOSED') {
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
    recordedAtIso = formatManilaIsoTimestamp(tsMs);
  }

  const rawUuid = String(raw.client_ping_uuid || '').trim();
  const clientPingUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rawUuid)
      ? rawUuid
      : makeOfflineUuid();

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
    client_ping_uuid: clientPingUuid,
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
    accuracy_meters: accuracyMeters,
    speed_mps: speedMps,
    gps_timestamp_ms: tsMs,
    recorded_at: recordedAtIso,
    zone_status: raw.zone_status ? String(raw.zone_status).trim().toUpperCase() : null,
    device_id: String(raw.device_id ?? raw.client_device_id ?? '').trim(),
    device_model: raw.device_model
      ? String(raw.device_model).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 100)
      : null,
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
  const dedup = new Map<string, StoredCampusPingRecord>();

  for (const item of items) {
    if (!item || item.gps_timestamp_ms < cutoff) continue;
    dedup.set(item.client_ping_uuid, { ...item, ping_source: 'OFFLINE_QUEUE' });
  }

  return Array.from(dedup.values())
    .sort((a, b) => a.gps_timestamp_ms - b.gps_timestamp_ms)
    .slice(-MAX_QUEUED_GPS_PINGS);
}

async function readQueueSafe(): Promise<OfflineQueueItem[]> {
  try {
    const dbRows = await dbReadActions();
    if (dbRows !== null) {
      return dbRows
        .map((row): OfflineQueueItem | null => {
          try {
            return {
              id: row.id,
              endpoint: row.endpoint,
              method: (row.method as OfflineQueueItem['method']) || 'POST',
              payload: JSON.parse(row.payload_json),
              timestamp: row.created_at,
              retryCount: row.retry_count,
            };
          } catch {
            return null;
          }
        })
        .filter((x): x is OfflineQueueItem => x !== null);
    }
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
    const dbRows = await dbReadQrScans();
    if (dbRows !== null) {
      return dbRows
        .map((row): QueuedQrScan | null => {
          try {
            const parsed = JSON.parse(row.payload_json) as QueuedQrScan;
            const eventId = String(
              row.client_scan_uuid || parsed.client_event_id || parsed.client_scan_uuid || ''
            ).trim();
            if (!eventId || !parsed.qr_token) return null;
            return {
              ...parsed,
              client_event_id: eventId,
              client_scan_uuid: eventId,
              scan_type: 'CLASS_QR' as const,
              retryCount: row.retry_count,
            };
          } catch {
            return null;
          }
        })
        .filter((x): x is QueuedQrScan => x !== null);
    }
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

export async function refreshMobileClassListCache(
  options?: { mode?: 'mine' | 'all' }
): Promise<CachedMobileClassPeriod[]> {
  try {
    const reqParams: Record<string, string | number> =
      options?.mode === 'all' ? { mode: 'all' } : { mine_only: 1 };
    const res = await apiClient.get(ENDPOINTS.ATTENDANCE_CLASSES, {
      params: reqParams,
      timeout: 8000,
    });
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
    // Strict offline cache isolation: only persist the logged-in user's assigned classes on phone
    if (options?.mode !== 'all') {
      await cacheMobileClassLists(mapped);
    }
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

  const cachedPeriods = cachedPeriodsInput ?? (await getCachedMobileClassLists());
  if (cachedPeriods.length === 0) {
    return {
      ok: false,
      reason:
        'Your assigned class list is not saved on this phone yet. Connect to the internet once to load your assigned classes before scanning offline.',
      inSelectedPeriod: false,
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
    ok: false,
    inSelectedPeriod: false,
    reason: 'This student is not enrolled in the selected assigned class list.',
  };
}

async function readRawUnifiedPings(): Promise<StoredCampusPingRecord[]> {
  try {
    const cutoff = getServerNowMs() - MAX_HEARTBEAT_AGE_MS;
    const dbRows = await dbReadGpsPings(cutoff, MAX_QUEUED_GPS_PINGS);
    if (dbRows !== null) {
      const normalized: StoredCampusPingRecord[] = [];
      for (const row of dbRows) {
        try {
          const parsed = JSON.parse(row.payload_json) as QueuedCampusPingPayload;
          const clean = normalizeStoredPing({
            ...parsed,
            client_ping_uuid: row.client_ping_uuid,
            gps_timestamp_ms: row.gps_timestamp_ms,
          });
          if (clean) normalized.push(clean);
        } catch {}
      }
      return pruneAndSortPings(normalized);
    }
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
  if (await isSqliteAvailable()) {
    for (const item of cleaned) {
      await dbUpsertGpsPing(item.client_ping_uuid, item.gps_timestamp_ms, JSON.stringify(item));
    }
    return;
  }
  await AsyncStorage.setItem(UNIFIED_GPS_QUEUE_KEY, JSON.stringify(cleaned));
}

/**
 * Safely migrates any legacy AsyncStorage queues (`attendsure_unified_gps_queue_v3`,
 * `attendsure_bg_gps_queue_v2`, `attendsure_offline_qr_scans`, `attendsure_offline_queue`)
 * into durable SQLite tables on Android/iOS (or keeps normalized AsyncStorage on Web).
 */
async function ensureLegacyGpsQueuesMigrated(): Promise<void> {
  if (legacyMigrated) return;
  legacyMigrated = true;

  try {
    const useSqlite = await isSqliteAvailable();
    const [legacyUnifiedRaw, legacyBgRaw, legacyQrRaw, legacyActionsRaw] = await Promise.all([
      AsyncStorage.getItem(UNIFIED_GPS_QUEUE_KEY).catch(() => null),
      AsyncStorage.getItem(LEGACY_BG_GPS_QUEUE_KEY).catch(() => null),
      AsyncStorage.getItem(OFFLINE_QR_SCANS_KEY).catch(() => null),
      AsyncStorage.getItem(OFFLINE_QUEUE_KEY).catch(() => null),
    ]);

    const migratedPings: StoredCampusPingRecord[] = [];
    const parsePingArray = (raw: string | null) => {
      if (!raw) return;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const clean = normalizeStoredPing(item as QueuedCampusPingPayload);
            if (clean) migratedPings.push(clean);
          }
        }
      } catch {}
    };

    if (useSqlite) {
      parsePingArray(legacyUnifiedRaw);
    }
    parsePingArray(legacyBgRaw);

    const nonPingActions: OfflineQueueItem[] = [];
    let hadLegacyActions = false;
    if (legacyActionsRaw) {
      try {
        const parsed: unknown = JSON.parse(legacyActionsRaw);
        if (Array.isArray(parsed)) {
          for (const item of parsed as OfflineQueueItem[]) {
            if (item && isPingEndpoint(item.endpoint || '')) {
              const clean = normalizeStoredPing(
                item.payload as QueuedCampusPingPayload,
                item.timestamp
              );
              if (clean) migratedPings.push(clean);
              hadLegacyActions = true;
            } else if (item && isAllowedRelativeEndpoint(item.endpoint)) {
              nonPingActions.push(item);
              hadLegacyActions = true;
            }
          }
        }
      } catch {}
    }

    if (useSqlite) {
      for (const ping of pruneAndSortPings(migratedPings)) {
        await dbUpsertGpsPing(ping.client_ping_uuid, ping.gps_timestamp_ms, JSON.stringify(ping));
      }
      if (legacyQrRaw) {
        try {
          const parsedQr: unknown = JSON.parse(legacyQrRaw);
          if (Array.isArray(parsedQr)) {
            for (const item of parsedQr as QueuedQrScan[]) {
              const eventId = String(item?.client_event_id || item?.client_scan_uuid || '').trim();
              if (!eventId || !item?.qr_token) continue;
              const entry: QueuedQrScan = {
                ...item,
                client_event_id: eventId,
                client_scan_uuid: eventId,
                scan_type: 'CLASS_QR',
                retryCount: item.retryCount ?? 0,
              };
              await dbUpsertQrScan(
                eventId,
                entry.scanned_at || formatManilaIsoTimestamp(),
                JSON.stringify(entry),
                entry.retryCount ?? 0
              );
            }
          }
        } catch {}
      }
      for (const act of nonPingActions) {
        await dbInsertAction({
          id: act.id,
          created_at: act.timestamp || Date.now(),
          endpoint: act.endpoint,
          method: act.method || 'POST',
          payload_json: JSON.stringify(act.payload),
          retry_count: act.retryCount ?? 0,
        });
      }
      await AsyncStorage.multiRemove([
        UNIFIED_GPS_QUEUE_KEY,
        LEGACY_BG_GPS_QUEUE_KEY,
        OFFLINE_QR_SCANS_KEY,
        OFFLINE_QUEUE_KEY,
      ]).catch(() => {});
    } else {
      if (migratedPings.length > 0) {
        const existingUnified = await readRawUnifiedPings();
        await writeUnifiedPings([...existingUnified, ...migratedPings]);
      }
      if (legacyBgRaw) {
        await AsyncStorage.removeItem(LEGACY_BG_GPS_QUEUE_KEY).catch(() => {});
      }
      if (hadLegacyActions) {
        await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(nonPingActions)).catch(() => {});
      }
    }
  } catch {
    // Migration failure should never block normal app operation
  }
}

export async function getQueuedQrScans(): Promise<QueuedQrScan[]> {
  await ensureLegacyGpsQueuesMigrated();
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
    await ensureLegacyGpsQueuesMigrated();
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
    const savedInDb = await dbUpsertQrScan(
      eventId,
      normalizedEntry.scanned_at || formatManilaIsoTimestamp(),
      JSON.stringify(normalizedEntry),
      normalizedEntry.retryCount ?? 0
    );
    if (!savedInDb) {
      current.push(normalizedEntry);
      await AsyncStorage.setItem(OFFLINE_QR_SCANS_KEY, JSON.stringify(current));
      // Allow the next SQLite read/sync to re-import this fallback record once SQLite recovers
      legacyMigrated = false;
    }
    emitQueueChanged();
    return { count: savedInDb ? current.length + 1 : current.length, alreadyQueued: false, entry: normalizedEntry };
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

export async function syncOfflineQrScans(options?: { forceAttempt?: boolean }): Promise<{
  synced: number;
  alreadySynced: number;
  rejected: number;
  remaining: number;
  errorMessage?: string;
}> {
  const forceAttempt = Boolean(options?.forceAttempt);
  if (isSyncingQr) {
    const current = await readQrScansSafe();
    return { synced: 0, alreadySynced: 0, rejected: 0, remaining: current.length };
  }

  await ensureLegacyGpsQueuesMigrated();
  const scans = await readQrScansSafe();
  if (scans.length === 0) {
    return { synced: 0, alreadySynced: 0, rejected: 0, remaining: 0 };
  }
  if (!forceAttempt && !(await isDeviceConnected())) {
    return {
      synced: 0,
      alreadySynced: 0,
      rejected: 0,
      remaining: scans.length,
      errorMessage: 'Offline Mode — Saved on this phone. Will sync automatically when internet returns.',
    };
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
    const reqConfig: OfflineAwareRequestConfig = {
      timeout: 15000,
      ...(forceAttempt ? { _bypassOfflineCheck: true } : {}),
    };
    const res = await apiClient.post<ServerOfflineSyncPayload>(
      ENDPOINTS.ATTENDANCE_OFFLINE_SYNC,
      { scans: apiScans },
      reqConfig
    );
    setDeviceConnectivityHint(true);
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
    const uuidsToDelete: string[] = [];
    const retryUpdates: QueuedQrScan[] = [];

    for (const item of latest) {
      const id = item.client_event_id || item.client_scan_uuid;
      if (confirmedIds.has(id)) {
        uuidsToDelete.push(id);
        continue;
      }
      if (rejectedIds.has(id)) {
        const nextRetry = (item.retryCount || 0) + 1;
        if (nextRetry < MAX_QR_PERMANENT_RETRIES) {
          const updated = { ...item, retryCount: nextRetry };
          stillPending.push(updated);
          retryUpdates.push(updated);
        } else {
          uuidsToDelete.push(id);
        }
        continue;
      }
      stillPending.push(item);
    }

    if (await isSqliteAvailable()) {
      await dbDeleteQrScansByUuid(uuidsToDelete);
      for (const updated of retryUpdates) {
        const id = updated.client_event_id || updated.client_scan_uuid;
        await dbUpdateQrScanRetry(id, updated.retryCount || 0, JSON.stringify(updated));
      }
    } else {
      await AsyncStorage.setItem(OFFLINE_QR_SCANS_KEY, JSON.stringify(stillPending));
    }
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
    const errObj = err as { code?: string; response?: { status?: number } };
    const status = errObj?.response?.status;

    if (status === 401 || errObj?.code === 'ERR_AUTH_REQUIRED') {
      return {
        synced: 0,
        alreadySynced: 0,
        rejected: 0,
        remaining: scans.length,
        errorMessage:
          'Your sign-in session needs to be refreshed. Sign in again to upload your saved scans — all saved records remain safe on this phone.',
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

      if (await isSqliteAvailable()) {
        const dropIds: string[] = [];
        for (const item of latest) {
          const id = item.client_event_id || item.client_scan_uuid;
          if (!snapshotIds.has(id)) continue;
          const nextRetry = (item.retryCount || 0) + 1;
          if (nextRetry < MAX_QR_PERMANENT_RETRIES) {
            await dbUpdateQrScanRetry(
              id,
              nextRetry,
              JSON.stringify({ ...item, retryCount: nextRetry })
            );
          } else {
            dropIds.push(id);
          }
        }
        await dbDeleteQrScansByUuid(dropIds);
      } else {
        await AsyncStorage.setItem(OFFLINE_QR_SCANS_KEY, JSON.stringify(nextQueue));
      }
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
    const savedInDb = await dbUpsertGpsPing(
      normalized.client_ping_uuid,
      normalized.gps_timestamp_ms,
      JSON.stringify(normalized)
    );
    if (!savedInDb) {
      const current = await readRawUnifiedPings();
      const next = pruneAndSortPings([...current, normalized]);
      await AsyncStorage.setItem(UNIFIED_GPS_QUEUE_KEY, JSON.stringify(next));
      legacyMigrated = false;
      emitQueueChanged();
      return next.length;
    }
    emitQueueChanged();
    const after = await readRawUnifiedPings();
    return after.length;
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

interface OfflinePingBatchItemResult {
  client_ping_uuid?: string | null;
  status?: 'synced' | 'already_synced' | 'rejected';
  error_code?: string;
  reason?: string;
}

interface OfflinePingBatchResponse {
  synced_count?: number;
  already_synced_count?: number;
  rejected_count?: number;
  is_clocked_in?: boolean | null;
  results?: OfflinePingBatchItemResult[];
}

type BatchPingOutcome =
  | {
      kind: 'DONE';
      synced: number;
      confirmedUuids: Set<string>;
      isClockedIn: boolean | null;
    }
  | { kind: 'BAD_BATCH' | 'FORBIDDEN'; detail?: string }
  | { kind: 'AUTH_EXPIRED' | 'RATE_LIMITED' | 'NOT_FOUND' | 'RETRY' };

async function extractFetchErrorDetail(response: Response): Promise<string | undefined> {
  try {
    const data = (await response.json()) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return undefined;
    const raw = data.message || data.detail || data.error;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function postBatchPingsFetch(
  apiBaseUrl: string,
  accessToken: string,
  pings: StoredCampusPingRecord[]
): Promise<BatchPingOutcome> {
  const cleanBase = cleanUrl(apiBaseUrl);
  if (!/^https?:\/\//i.test(cleanBase) || pings.length === 0) return { kind: 'RETRY' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const primaryDeviceId = pings.find((p) => p.device_id)?.device_id || '';
    const response = await fetch(`${cleanBase}/api/v1/campus/pings/offline-sync/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
        ...(primaryDeviceId ? { 'X-Device-ID': primaryDeviceId } : {}),
      },
      body: JSON.stringify({
        pings: pings.map((p) => ({ ...p, ping_source: 'OFFLINE_QUEUE' })),
      }),
      signal: controller.signal,
    });

    syncServerClockFromHeaders(response.headers);

    if (response.ok) {
      setDeviceConnectivityHint(true);
      const data = (await response.json().catch(() => null)) as OfflinePingBatchResponse | null;
      const results = Array.isArray(data?.results) ? data.results : [];
      if (results.length === 0) {
        return { kind: 'RETRY' };
      }
      const confirmedUuids = new Set<string>();
      for (const item of results) {
        const id = String(item.client_ping_uuid || '').trim();
        if (!id) continue;
        // Clear confirmed, already_synced, and permanently rejected pings (e.g. stale/spoofed/bad clock)
        if (
          item.status === 'synced' ||
          item.status === 'already_synced' ||
          item.status === 'rejected'
        ) {
          confirmedUuids.add(id);
        }
      }
      const synced = Number(data?.synced_count ?? 0) + Number(data?.already_synced_count ?? 0);
      return {
        kind: 'DONE',
        synced,
        confirmedUuids,
        isClockedIn: typeof data?.is_clocked_in === 'boolean' ? data.is_clocked_in : null,
      };
    }

    if (response.status === 401) return { kind: 'AUTH_EXPIRED' };
    if (response.status === 429) return { kind: 'RATE_LIMITED' };
    if (response.status === 404) return { kind: 'NOT_FOUND' };
    if (response.status === 400) {
      return { kind: 'BAD_BATCH', detail: await extractFetchErrorDetail(response) };
    }
    if (response.status === 403) {
      return { kind: 'FORBIDDEN', detail: await extractFetchErrorDetail(response) };
    }
    return { kind: 'RETRY' };
  } catch {
    return { kind: 'RETRY' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Chronologically batch-flushes queued offline campus GPS pings while preserving
 * `client_ping_uuid`, `ping_source: 'OFFLINE_QUEUE'`, original `recorded_at`,
 * `gps_timestamp_ms`, and every phone health field.
 */
export async function flushUnifiedOfflineGpsPings(options?: { forceAttempt?: boolean }): Promise<{
  synced: number;
  remaining: number;
  errorMessage?: string;
}> {
  const forceAttempt = Boolean(options?.forceAttempt);
  if (isFlushingPings || (!forceAttempt && Date.now() < gpsPingBackoffUntil)) {
    const current = await readRawUnifiedPings();
    return { synced: 0, remaining: current.length };
  }

  await ensureLegacyGpsQueuesMigrated();
  const initialQueue = await readRawUnifiedPings();
  if (initialQueue.length === 0) {
    return { synced: 0, remaining: 0 };
  }

  if (!forceAttempt && !(await isDeviceConnected())) {
    return { synced: 0, remaining: initialQueue.length };
  }

  isFlushingPings = true;
  let syncedCount = 0;
  let errorMessage: string | undefined;

  try {
    const [apiBaseUrl, initialToken] = await Promise.all([
      resolveBackgroundServerBase(),
      getValidAccessToken(false, { forceAttempt }),
    ]);

    if (!apiBaseUrl || !initialToken || !isJwtString(initialToken)) {
      return {
        synced: 0,
        remaining: initialQueue.length,
        errorMessage: !apiBaseUrl
          ? 'Could not resolve the school server address yet.'
          : 'Your sign-in session expired. Sign in again to upload your saved location checks.',
      };
    }

    let currentToken = initialToken;
    let dutyStopped = false;

    for (let round = 0; round < MAX_GPS_FLUSH_ROUNDS; round += 1) {
      const queue = await readRawUnifiedPings();
      if (queue.length === 0) break;

      const processedUuids = new Set<string>();
      const flushBatch = queue.slice(0, MAX_GPS_PINGS_PER_FLUSH);

      // Primary path: single chronological batch POST to /api/v1/campus/pings/offline-sync/
      let batchOutcome = await postBatchPingsFetch(apiBaseUrl, currentToken, flushBatch);
      if (batchOutcome.kind === 'AUTH_EXPIRED') {
        const refreshResult = await refreshAccessTokenDetailed(currentToken, {
          forceAttempt,
          fromUnauthorizedResponse: true,
        });
        if (
          refreshResult.accessToken &&
          isJwtString(refreshResult.accessToken) &&
          refreshResult.accessToken !== currentToken
        ) {
          currentToken = refreshResult.accessToken;
          batchOutcome = await postBatchPingsFetch(apiBaseUrl, currentToken, flushBatch);
        } else if (refreshResult.rejectedByServer) {
          await clearStoredAuthTokens({ preserveOfflineQueues: true }).catch(() => {});
          try {
            const { stopTeacherBackgroundTracking } = await import('./backgroundLocation');
            await stopTeacherBackgroundTracking();
          } catch {
            await AsyncStorage.setItem('attendsure_teacher_on_duty', 'false').catch(() => {});
          }
          notifyAuthExpired();
          return {
            synced: syncedCount,
            remaining: queue.length,
            errorMessage:
              'Your sign-in session expired. Sign in again to upload your saved records — all records remain safe on this phone.',
          };
        } else {
          errorMessage = 'Could not refresh your sign-in session right now. Saved records will retry automatically.';
          break;
        }
      }

      if (batchOutcome.kind === 'DONE') {
        syncedCount += batchOutcome.synced;
        batchOutcome.confirmedUuids.forEach((id) => processedUuids.add(id));
        if (batchOutcome.isClockedIn === false && !dutyStopped) {
          dutyStopped = true;
          try {
            const { stopTeacherBackgroundTracking } = await import('./backgroundLocation');
            await stopTeacherBackgroundTracking();
          } catch {
            await AsyncStorage.setItem('attendsure_teacher_on_duty', 'false').catch(() => {});
          }
        }
      } else if (batchOutcome.kind === 'RATE_LIMITED') {
        gpsPingBackoffUntil = Date.now() + GPS_RATE_LIMIT_BACKOFF_MS;
        errorMessage = 'The school server is busy right now. Saved location checks will retry automatically.';
        break;
      } else if (batchOutcome.kind === 'FORBIDDEN') {
        errorMessage =
          batchOutcome.detail ||
          'Could not upload saved campus location checks for this account right now.';
        break;
      } else if (batchOutcome.kind === 'NOT_FOUND' || batchOutcome.kind === 'BAD_BATCH') {
        // Fallback for older servers OR a batch containing one malformed item:
        // submit individually in chronological order so valid pings still upload and only bad ones are dropped.
        const singleSlice = flushBatch.slice(0, 20);
        for (let i = 0; i < singleSlice.length; i += 1) {
          const ping: StoredCampusPingRecord = {
            ...singleSlice[i],
            ping_source: 'OFFLINE_QUEUE',
          };

          let outcome = await postQueuedPingFetch(apiBaseUrl, currentToken, ping);

          if (outcome === 'AUTH_EXPIRED') {
            const refreshResult = await refreshAccessTokenDetailed(currentToken, {
              forceAttempt,
              fromUnauthorizedResponse: true,
            });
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
              errorMessage =
                'Your sign-in session expired. Sign in again to upload your saved records.';
              break;
            }
          }

          if (outcome === 'OK') {
            setDeviceConnectivityHint(true);
            syncedCount += 1;
            processedUuids.add(ping.client_ping_uuid);
            continue;
          }

          if (outcome === 'OFF_DUTY') {
            setDeviceConnectivityHint(true);
            syncedCount += 1;
            processedUuids.add(ping.client_ping_uuid);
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
            processedUuids.add(ping.client_ping_uuid);
            continue;
          }

          if (outcome === 'RATE_LIMITED') {
            gpsPingBackoffUntil = Date.now() + GPS_RATE_LIMIT_BACKOFF_MS;
            errorMessage =
              'The school server is busy right now. Saved location checks will retry automatically.';
            break;
          }

          break;
        }
      } else {
        errorMessage = 'Could not reach the school server yet. Saved records will retry automatically.';
        break;
      }

      if (processedUuids.size === 0) {
        break;
      }

      if (await isSqliteAvailable()) {
        await dbDeleteGpsPingsByUuid(Array.from(processedUuids));
      } else {
        const latest = await readRawUnifiedPings();
        const stillPending = latest.filter((item) => !processedUuids.has(item.client_ping_uuid));
        await AsyncStorage.setItem(UNIFIED_GPS_QUEUE_KEY, JSON.stringify(stillPending));
      }
      emitQueueChanged();

      if (queue.length <= flushBatch.length) {
        break;
      }
    }

    const finalRemaining = (await readRawUnifiedPings()).length;
    return {
      synced: syncedCount,
      remaining: finalRemaining,
      errorMessage: syncedCount === 0 ? errorMessage : undefined,
    };
  } catch {
    const current = await readRawUnifiedPings();
    return {
      synced: syncedCount,
      remaining: current.length,
      errorMessage: 'Could not reach the school server yet. Saved records will retry automatically.',
    };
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
    await ensureLegacyGpsQueuesMigrated();
    const item: OfflineQueueItem = {
      id: makeOfflineUuid(),
      endpoint: safeEndpoint,
      method,
      payload,
      timestamp: Date.now(),
      retryCount: 0,
    };
    const savedInDb = await dbInsertAction({
      id: item.id,
      created_at: item.timestamp,
      endpoint: item.endpoint,
      method: item.method,
      payload_json: JSON.stringify(item.payload),
      retry_count: 0,
    });
    if (!savedInDb) {
      const queue = await readQueueSafe();
      queue.push(item);
      await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
      legacyMigrated = false;
    }
    emitQueueChanged();
  } catch {}
}

export async function syncOfflineQueue(options?: {
  skipQrSync?: boolean;
  forceAttempt?: boolean;
}): Promise<{
  synced: number;
  alreadySynced?: number;
  rejected?: number;
  remaining: number;
  errorMessage?: string;
}> {
  const forceAttempt = Boolean(options?.forceAttempt);
  if (isSyncing) {
    return { synced: 0, remaining: await getUnsyncedCount() };
  }

  if (!forceAttempt && !(await isDeviceConnected())) {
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
      : await syncOfflineQrScans({ forceAttempt });
    totalSynced += qrResult.synced;

    // 2. Chronologically batch-flush the unified offline GPS ping queue
    const pingResult = await flushUnifiedOfflineGpsPings({ forceAttempt });
    totalSynced += pingResult.synced;

    // 3. Sync general non-ping queued actions
    const queue = await readQueueSafe();
    if (queue.length === 0) {
      return {
        synced: totalSynced,
        alreadySynced: qrResult.alreadySynced,
        rejected: qrResult.rejected,
        remaining: qrResult.remaining + pingResult.remaining,
        errorMessage: qrResult.errorMessage || pingResult.errorMessage,
      };
    }

    const snapshotIds = new Set(queue.map((item) => item.id));
    const remaining: OfflineQueueItem[] = [];
    const doneIds: string[] = [];
    const retryUpdates: Array<{ id: string; retryCount: number }> = [];
    let actionErrorMessage: string | undefined;
    let syncedAttendanceActions = 0;

    const actionReqConfig: OfflineAwareRequestConfig = {
      timeout: 12000,
      ...(forceAttempt ? { _bypassOfflineCheck: true } : {}),
    };

    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (!isAllowedRelativeEndpoint(item?.endpoint)) {
        doneIds.push(item.id);
        continue;
      }
      if (isPingEndpoint(item.endpoint)) {
        await enqueueOfflineHeartbeat(item.payload as QueuedCampusPingPayload);
        doneIds.push(item.id);
        continue;
      }

      try {
        if (item.method === 'PUT') {
          await apiClient.put(item.endpoint, item.payload, actionReqConfig);
        } else if (item.method === 'PATCH') {
          await apiClient.patch(item.endpoint, item.payload, actionReqConfig);
        } else {
          await apiClient.post(item.endpoint, item.payload, actionReqConfig);
        }
        setDeviceConnectivityHint(true);
        totalSynced += 1;
        if (item.endpoint.toLowerCase().includes('attendance/')) {
          syncedAttendanceActions += 1;
        }
        doneIds.push(item.id);
      } catch (err: unknown) {
        const errObj = err as { code?: string; response?: { status?: number } };
        const status = errObj?.response?.status;
        if (status === 401 || errObj?.code === 'ERR_AUTH_REQUIRED') {
          actionErrorMessage =
            'Your sign-in session expired. Sign in again to upload your saved records.';
          remaining.push(...queue.slice(i));
          break;
        }
        if (status === 400 || status === 403 || status === 404 || status === 409) {
          doneIds.push(item.id);
          continue;
        }

        actionErrorMessage =
          'Could not reach the school server yet. Saved records will retry automatically.';
        const nextRetry = (item.retryCount || 0) + 1;
        if (nextRetry < MAX_RETRY_ATTEMPTS) {
          remaining.push({ ...item, retryCount: nextRetry });
          retryUpdates.push({ id: item.id, retryCount: nextRetry });
        } else {
          doneIds.push(item.id);
        }
      }
    }

    if (syncedAttendanceActions > 0) {
      DeviceEventEmitter.emit('attendsure:attendance-updated', {
        syncedCount: syncedAttendanceActions,
      });
    }

    if (await isSqliteAvailable()) {
      await dbDeleteActionsById(doneIds);
      for (const upd of retryUpdates) {
        await dbUpdateActionRetry(upd.id, upd.retryCount);
      }
      const leftActions = (await readQueueSafe()).length;
      emitQueueChanged();
      return {
        synced: totalSynced,
        alreadySynced: qrResult.alreadySynced,
        rejected: qrResult.rejected,
        remaining: leftActions + qrResult.remaining + pingResult.remaining,
        errorMessage: qrResult.errorMessage || pingResult.errorMessage || actionErrorMessage,
      };
    }

    const latestQueue = await readQueueSafe();
    const newlyAdded = latestQueue.filter((item) => !snapshotIds.has(item.id));
    const nextQueue = [...remaining, ...newlyAdded];

    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(nextQueue));
    emitQueueChanged();
    return {
      synced: totalSynced,
      alreadySynced: qrResult.alreadySynced,
      rejected: qrResult.rejected,
      remaining: nextQueue.length + qrResult.remaining + pingResult.remaining,
      errorMessage: qrResult.errorMessage || pingResult.errorMessage || actionErrorMessage,
    };
  } catch {
    return { synced: totalSynced, remaining: await getUnsyncedCount() };
  } finally {
    isSyncing = false;
  }
}

export async function clearOfflineQueue(): Promise<void> {
  try {
    await dbClearAllOfflineTables();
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
    await dbClearAllOfflineTables();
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
