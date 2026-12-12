// AttendSure Mobile - Durable Crash-Safe SQLite Offline Storage Engine
// File: D:\AttendSure\mobile\src\services\offlineDb.ts

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type * as SQLiteType from 'expo-sqlite';

const DB_NAME = 'attendsure_offline_v1.db';
const FALLBACK_PINGS_KEY = 'attendsure_unified_gps_queue_v3';
const FALLBACK_SCANS_KEY = 'attendsure_offline_qr_scans';
const FALLBACK_ACTIONS_KEY = 'attendsure_offline_queue';

export interface OfflinePingRow {
  client_ping_uuid: string;
  gps_timestamp_ms: number;
  payload_json: string;
  created_at: number;
}

export interface OfflineQrScanRow {
  client_scan_uuid: string;
  scanned_at: string;
  payload_json: string;
  retry_count: number;
}

export interface OfflineActionRow {
  id: string;
  created_at: number;
  endpoint: string;
  method: string;
  payload_json: string;
  retry_count: number;
}

let sqliteModule: typeof SQLiteType | null | undefined;
let dbPromise: Promise<SQLiteType.SQLiteDatabase | null> | null = null;

function getSqliteModule(): typeof SQLiteType | null {
  if (sqliteModule !== undefined) return sqliteModule;
  if (Platform.OS === 'web') {
    sqliteModule = null;
    return null;
  }
  try {
    sqliteModule = require('expo-sqlite') as typeof SQLiteType;
  } catch {
    sqliteModule = null;
  }
  return sqliteModule;
}

function handleDbError(err: unknown): void {
  const msg = String(
    err && typeof err === 'object' && 'message' in err
      ? (err as { message?: unknown }).message
      : err || ''
  ).toLowerCase();
  if (
    msg.includes('closed') ||
    msg.includes('null') ||
    msg.includes('corrupt') ||
    msg.includes('invalid')
  ) {
    dbPromise = null;
  }
}

async function getDb(): Promise<SQLiteType.SQLiteDatabase | null> {
  const mod = getSqliteModule();
  if (!mod || typeof mod.openDatabaseAsync !== 'function') return null;

  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const db = await mod.openDatabaseAsync(DB_NAME);
        await db.execAsync(`
          PRAGMA journal_mode = WAL;
          PRAGMA busy_timeout = 5000;
          CREATE TABLE IF NOT EXISTS offline_gps_pings (
            client_ping_uuid TEXT PRIMARY KEY NOT NULL,
            gps_timestamp_ms INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_offline_gps_ts ON offline_gps_pings (gps_timestamp_ms ASC);

          CREATE TABLE IF NOT EXISTS offline_qr_scans (
            client_scan_uuid TEXT PRIMARY KEY NOT NULL,
            scanned_at TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            retry_count INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_offline_qr_scanned ON offline_qr_scans (scanned_at ASC);

          CREATE TABLE IF NOT EXISTS offline_actions (
            id TEXT PRIMARY KEY NOT NULL,
            created_at INTEGER NOT NULL,
            endpoint TEXT NOT NULL,
            method TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            retry_count INTEGER NOT NULL DEFAULT 0
          );
          CREATE INDEX IF NOT EXISTS idx_offline_actions_created ON offline_actions (created_at ASC);

          CREATE TABLE IF NOT EXISTS offline_kv_cache (
            cache_key TEXT PRIMARY KEY NOT NULL,
            scope TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_offline_kv_scope ON offline_kv_cache (scope);
        `);
        return db;
      } catch {
        dbPromise = null;
        return null;
      }
    })();
  }
  return dbPromise;
}

// ---------------------------------------------------------------------------
// Offline GPS Pings Table
// ---------------------------------------------------------------------------

export async function dbUpsertGpsPing(
  clientPingUuid: string,
  gpsTimestampMs: number,
  payloadJson: string
): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    await db.runAsync(
      `INSERT OR REPLACE INTO offline_gps_pings (client_ping_uuid, gps_timestamp_ms, payload_json, created_at)
       VALUES (?, ?, ?, ?)`,
      [clientPingUuid, Math.round(gpsTimestampMs), payloadJson, Date.now()]
    );
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbReadGpsPings(cutoffMs: number, maxRows: number): Promise<OfflinePingRow[] | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    if (cutoffMs > 0) {
      await db.runAsync(`DELETE FROM offline_gps_pings WHERE gps_timestamp_ms < ?`, [
        Math.round(cutoffMs),
      ]);
    }
    const rows = await db.getAllAsync<OfflinePingRow>(
      `SELECT client_ping_uuid, gps_timestamp_ms, payload_json, created_at
       FROM offline_gps_pings
       ORDER BY gps_timestamp_ms ASC`
    );
    if (rows.length > maxRows) {
      const excess = rows.length - maxRows;
      const dropUuids = rows.slice(0, excess).map((r) => r.client_ping_uuid);
      await dbDeleteGpsPingsByUuid(dropUuids);
      return rows.slice(excess);
    }
    return rows;
  } catch (err) {
    handleDbError(err);
    return null;
  }
}

export async function dbDeleteGpsPingsByUuid(uuids: string[]): Promise<boolean> {
  if (uuids.length === 0) return true;
  try {
    const db = await getDb();
    if (!db) return false;
    const chunkSize = 100;
    for (let i = 0; i < uuids.length; i += chunkSize) {
      const chunk = uuids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      await db.runAsync(
        `DELETE FROM offline_gps_pings WHERE client_ping_uuid IN (${placeholders})`,
        chunk
      );
    }
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbCountGpsPings(): Promise<number | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const row = await db.getFirstAsync<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM offline_gps_pings`
    );
    return Number(row?.cnt ?? 0);
  } catch (err) {
    handleDbError(err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Offline Student QR Scans Table
// ---------------------------------------------------------------------------

export async function dbUpsertQrScan(
  clientScanUuid: string,
  scannedAt: string,
  payloadJson: string,
  retryCount = 0
): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    await db.runAsync(
      `INSERT OR REPLACE INTO offline_qr_scans (client_scan_uuid, scanned_at, payload_json, retry_count)
       VALUES (?, ?, ?, ?)`,
      [clientScanUuid, scannedAt, payloadJson, retryCount]
    );
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbReadQrScans(): Promise<OfflineQrScanRow[] | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    return await db.getAllAsync<OfflineQrScanRow>(
      `SELECT client_scan_uuid, scanned_at, payload_json, retry_count
       FROM offline_qr_scans
       ORDER BY scanned_at ASC`
    );
  } catch (err) {
    handleDbError(err);
    return null;
  }
}

export async function dbDeleteQrScansByUuid(uuids: string[]): Promise<boolean> {
  if (uuids.length === 0) return true;
  try {
    const db = await getDb();
    if (!db) return false;
    const chunkSize = 100;
    for (let i = 0; i < uuids.length; i += chunkSize) {
      const chunk = uuids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      await db.runAsync(
        `DELETE FROM offline_qr_scans WHERE client_scan_uuid IN (${placeholders})`,
        chunk
      );
    }
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbUpdateQrScanRetry(clientScanUuid: string, retryCount: number, payloadJson: string): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    await db.runAsync(
      `UPDATE offline_qr_scans SET retry_count = ?, payload_json = ? WHERE client_scan_uuid = ?`,
      [retryCount, payloadJson, clientScanUuid]
    );
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Offline Actions Table (General Queued Duty / Exit Pass Mutations)
// ---------------------------------------------------------------------------

export async function dbInsertAction(row: OfflineActionRow): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    await db.runAsync(
      `INSERT OR REPLACE INTO offline_actions (id, created_at, endpoint, method, payload_json, retry_count)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, Math.round(row.created_at), row.endpoint, row.method, row.payload_json, row.retry_count]
    );
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbReadActions(): Promise<OfflineActionRow[] | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    return await db.getAllAsync<OfflineActionRow>(
      `SELECT id, created_at, endpoint, method, payload_json, retry_count
       FROM offline_actions
       ORDER BY created_at ASC`
    );
  } catch (err) {
    handleDbError(err);
    return null;
  }
}

export async function dbDeleteActionsById(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  try {
    const db = await getDb();
    if (!db) return false;
    const chunkSize = 100;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      await db.runAsync(`DELETE FROM offline_actions WHERE id IN (${placeholders})`, chunk);
    }
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbUpdateActionRetry(id: string, retryCount: number): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    await db.runAsync(`UPDATE offline_actions SET retry_count = ? WHERE id = ?`, [retryCount, id]);
    return true;
  } catch (err) {
    handleDbError(err);
    return false;
  }
}

export async function dbSetCachedJson(
  cacheKey: string,
  scope: string,
  value: unknown
): Promise<boolean> {
  const cleanKey = String(cacheKey || '').trim();
  const cleanScope = String(scope || 'private').trim();
  if (!cleanKey) return false;
  const serialized = JSON.stringify(value);
  const now = Date.now();
  try {
    const db = await getDb();
    if (db) {
      await db.runAsync(
        `INSERT OR REPLACE INTO offline_kv_cache (cache_key, scope, payload_json, updated_at)
         VALUES (?, ?, ?, ?)`,
        [cleanKey, cleanScope, serialized, now]
      );
      return true;
    }
  } catch {}
  try {
    await AsyncStorage.setItem(
      `attendsure_kv_${cleanScope}_${cleanKey}`,
      JSON.stringify({ updated_at: now, data: value })
    );
    return true;
  } catch {
    return false;
  }
}

export async function dbGetCachedJson<T = unknown>(
  cacheKey: string,
  scope: string
): Promise<{ data: T; updatedAt: number } | null> {
  const cleanKey = String(cacheKey || '').trim();
  const cleanScope = String(scope || 'private').trim();
  if (!cleanKey) return null;
  try {
    const db = await getDb();
    if (db) {
      const row = await db.getFirstAsync<{ payload_json: string; updated_at: number }>(
        `SELECT payload_json, updated_at FROM offline_kv_cache WHERE cache_key = ? AND scope = ?`,
        [cleanKey, cleanScope]
      );
      if (row && row.payload_json) {
        return {
          data: JSON.parse(row.payload_json) as T,
          updatedAt: Number(row.updated_at || 0),
        };
      }
      return null;
    }
  } catch {}
  try {
    const raw = await AsyncStorage.getItem(`attendsure_kv_${cleanScope}_${cleanKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { updated_at?: number; data?: T };
    if (parsed && 'data' in parsed) {
      return { data: parsed.data as T, updatedAt: Number(parsed.updated_at || 0) };
    }
  } catch {}
  return null;
}

export async function dbClearPrivateCachedJson(): Promise<void> {
  try {
    const db = await getDb();
    if (db) {
      await db.runAsync(`DELETE FROM offline_kv_cache WHERE scope != 'public'`);
    }
  } catch {}
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const privateKvKeys = allKeys.filter(
      (k) => k.startsWith('attendsure_kv_') && !k.startsWith('attendsure_kv_public_')
    );
    if (privateKvKeys.length > 0) {
      await AsyncStorage.multiRemove(privateKvKeys);
    }
  } catch {}
}

export async function dbClearAllOfflineTables(): Promise<void> {
  try {
    const db = await getDb();
    if (db) {
      await db.execAsync(`
        DELETE FROM offline_gps_pings;
        DELETE FROM offline_qr_scans;
        DELETE FROM offline_actions;
        DELETE FROM offline_kv_cache WHERE scope != 'public';
      `);
    }
  } catch {}
  await dbClearPrivateCachedJson().catch(() => {});
  await AsyncStorage.multiRemove([
    FALLBACK_PINGS_KEY,
    FALLBACK_SCANS_KEY,
    FALLBACK_ACTIONS_KEY,
  ]).catch(() => {});
}

export async function isSqliteAvailable(): Promise<boolean> {
  const db = await getDb();
  return db !== null;
}
