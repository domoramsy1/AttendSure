// AttendSure Mobile - Shared Asia/Manila 12-Hour Time, Server Clock Sync & Distance Formatters
// File: D:\AttendSure\mobile\src\utils\formatters.ts

import AsyncStorage from '@react-native-async-storage/async-storage';

export interface FormatTimeOptions {
  includeSeconds?: boolean;
  fallback?: string;
}

export interface FormatDateTimeOptions extends FormatTimeOptions {
  includeYear?: boolean;
}

export interface FormatTimeRangeOptions extends FormatTimeOptions {
  separator?: string;
}

export interface ManilaDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  dayOfWeek: number; // 0 (Sun) - 6 (Sat)
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

export const MANILA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PURE_TIME_24H_RE = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const PURE_TIME_12H_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i;
const SPACE_DATETIME_12H_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i;
const NAIVE_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;
const HAS_TZ_SUFFIX_RE = /(Z|[+-]\d{2}:?\d{2})$/i;

const pad2 = (n: number): string => String(n).padStart(2, '0');

const SERVER_CLOCK_OFFSET_KEY = 'attendsure_server_clock_offset_ms';
let serverClockOffsetMs = 0;
let hasServerClockSync = false;
let lastPersistedOffsetMs = 0;
let lastPersistedOffsetAt = 0;
let clockHydrated = false;

/**
 * Loads the last known school server clock offset from local storage so
 * offline app restarts keep QR scan and GPS timestamps aligned with the server.
 */
export async function hydratePersistedServerClockOffset(): Promise<void> {
  if (clockHydrated) return;
  clockHydrated = true;
  try {
    const raw = await AsyncStorage.getItem(SERVER_CLOCK_OFFSET_KEY);
    if (!raw || hasServerClockSync) return;
    const parsed = Number(raw);
    // Sanity bound: ignore corrupted offsets larger than 10 years
    if (Number.isFinite(parsed) && Math.abs(parsed) <= 10 * 365 * 86_400_000) {
      serverClockOffsetMs = Math.round(parsed);
      lastPersistedOffsetMs = serverClockOffsetMs;
    }
  } catch {}
}

/**
 * Syncs the app's reference clock offset to the school server so displayed times,
 * dates, GPS timestamps, and Time In signatures stay accurate even if the phone clock drifts.
 */
export function syncServerClockFromMs(serverTimeMs: unknown): void {
  const parsed = Number(serverTimeMs);
  if (!Number.isFinite(parsed) || parsed < 1_577_836_800_000) return;
  const nextOffset = parsed - Date.now();
  if (!hasServerClockSync || Math.abs(nextOffset - serverClockOffsetMs) >= 2000) {
    serverClockOffsetMs = Math.round(nextOffset);
  } else {
    serverClockOffsetMs = Math.round(serverClockOffsetMs * 0.7 + nextOffset * 0.3);
  }
  hasServerClockSync = true;
  const now = Date.now();
  if (
    Math.abs(serverClockOffsetMs - lastPersistedOffsetMs) >= 5000 ||
    now - lastPersistedOffsetAt >= 120_000
  ) {
    lastPersistedOffsetMs = serverClockOffsetMs;
    lastPersistedOffsetAt = now;
    void AsyncStorage.setItem(SERVER_CLOCK_OFFSET_KEY, String(serverClockOffsetMs)).catch(() => {});
  }
}

export function syncServerClockFromHeaders(
  headers?: Record<string, unknown> | { get?: (name: string) => string | null } | null
): void {
  if (!headers) return;
  let rawMs: unknown;
  let rawDate: unknown;

  if (typeof (headers as { get?: unknown }).get === 'function') {
    const getter = (headers as { get: (name: string) => string | null }).get.bind(headers);
    rawMs = getter('x-server-time-ms') ?? getter('X-Server-Time-Ms');
    rawDate = getter('date') ?? getter('Date');
  } else {
    const rec = headers as Record<string, unknown>;
    rawMs = rec['x-server-time-ms'] ?? rec['X-Server-Time-Ms'];
    rawDate = rec['date'] ?? rec['Date'];
  }

  if (rawMs !== undefined && rawMs !== null && String(rawMs).trim() !== '') {
    syncServerClockFromMs(rawMs);
    return;
  }
  if (typeof rawDate === 'string' && rawDate.trim()) {
    const parsedMs = Date.parse(rawDate);
    if (Number.isFinite(parsedMs)) {
      syncServerClockFromMs(parsedMs);
    }
  }
}

export function getServerClockOffsetMs(): number {
  return serverClockOffsetMs;
}

export function getServerNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

export function getServerNow(): Date {
  return new Date(getServerNowMs());
}

/**
 * Adjusts a device-local epoch timestamp (such as a GPS reading timestamp) into school server time
 * while preserving the exact measured age of the reading.
 */
export function toServerSyncedTimestampMs(deviceTimestampMs?: number | null): number {
  const localNow = Date.now();
  const serverNow = localNow + serverClockOffsetMs;
  if (
    typeof deviceTimestampMs !== 'number' ||
    !Number.isFinite(deviceTimestampMs) ||
    deviceTimestampMs <= 0
  ) {
    return Math.round(serverNow);
  }
  const serverDeltaMs = serverNow - deviceTimestampMs;
  const localDeltaMs = localNow - deviceTimestampMs;
  // When the phone clock is noticeably drifted, Android/iOS GNSS hardware timestamps are often
  // already true UTC closer to serverNow than localNow — do not apply serverClockOffsetMs twice.
  if (
    Math.abs(serverClockOffsetMs) > 10_000 &&
    Math.abs(serverDeltaMs) < Math.abs(localDeltaMs) &&
    serverDeltaMs >= -15_000 &&
    serverDeltaMs <= 86_400_000
  ) {
    return Math.round(serverDeltaMs < 0 ? serverNow : deviceTimestampMs);
  }
  // Preserve realistic reading age (up to 24h for offline queued fixes), clamp tiny future jitter
  if (localDeltaMs >= -5000 && localDeltaMs <= 86_400_000) {
    return Math.round(serverNow - Math.max(0, localDeltaMs));
  }
  return Math.round(deviceTimestampMs + serverClockOffsetMs);
}

/**
 * Extracts year, month, day, weekday, and 24-hour clock components in fixed Asia/Manila (UTC+8).
 * Pure UTC+8 arithmetic works identically across Hermes, Android, iOS, and Web regardless of phone timezone.
 */
export function getManilaParts(date: Date = getServerNow()): ManilaDateParts {
  const shifted = new Date(date.getTime() + MANILA_UTC_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    dayOfWeek: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/**
 * Returns the YYYY-MM-DD calendar date in Asia/Manila (never UTC toISOString()).
 */
export function getManilaDateString(date: Date = getServerNow()): string {
  const p = getManilaParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/**
 * Formats a timestamp or Date as an exact Asia/Manila ISO-8601 string (YYYY-MM-DDTHH:mm:ss+08:00).
 */
export function formatManilaIsoTimestamp(value: number | Date = getServerNow()): string {
  const dateObj = value instanceof Date ? value : new Date(value);
  const safeDate = Number.isNaN(dateObj.getTime()) ? getServerNow() : dateObj;
  const p = getManilaParts(safeDate);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}+08:00`;
}

/**
 * Pure-math 12-hour formatter that never relies on Android/iOS device 24-hour locale settings.
 */
const formatParts12h = (
  hour24: number,
  minute: number,
  second: number,
  includeSeconds: boolean
): string => {
  const safeHour = ((hour24 % 24) + 24) % 24;
  const meridiem = safeHour >= 12 ? 'PM' : 'AM';
  const hour12 = safeHour % 12 || 12;
  if (includeSeconds) {
    return `${hour12}:${pad2(minute)}:${pad2(second)} ${meridiem}`;
  }
  return `${hour12}:${pad2(minute)} ${meridiem}`;
};

const parseMobileDate = (value: Date | string | number): Date | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const raw = String(value).trim();
  if (!raw || raw === '—' || raw === '-' || raw === '--' || raw.toLowerCase() === 'n/a') {
    return null;
  }

  const space12 = SPACE_DATETIME_12H_RE.exec(raw);
  if (space12) {
    const year = Number(space12[1]);
    const month = Number(space12[2]);
    const day = Number(space12[3]);
    const h12 = Number(space12[4]);
    const minute = Number(space12[5]);
    const second = Number(space12[6] || 0);
    const mer = space12[7].toUpperCase();
    if (h12 >= 1 && h12 <= 12 && minute <= 59 && second <= 59) {
      const h24 = mer === 'AM' ? (h12 === 12 ? 0 : h12) : h12 === 12 ? 12 : h12 + 12;
      const utcMs = Date.UTC(year, month - 1, day, h24, minute, second) - MANILA_UTC_OFFSET_MS;
      const dt = new Date(utcMs);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }

  // Interpret naive ISO strings without timezone suffix as Asia/Manila (+08:00)
  if (!HAS_TZ_SUFFIX_RE.test(raw)) {
    const naiveMatch = NAIVE_ISO_DATETIME_RE.exec(raw);
    if (naiveMatch) {
      const year = Number(naiveMatch[1]);
      const month = Number(naiveMatch[2]);
      const day = Number(naiveMatch[3]);
      const hour = Number(naiveMatch[4]);
      const minute = Number(naiveMatch[5]);
      const second = Number(naiveMatch[6] || 0);
      const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - MANILA_UTC_OFFSET_MS;
      const dt = new Date(utcMs);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }

  const normalized =
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw) && !raw.includes('T')
      ? raw.replace(' ', 'T')
      : raw;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Formats a Date, ISO string, or "HH:MM" / "HH:MM:SS" time string into explicit Asia/Manila
 * 12-hour AM/PM format (e.g. "7:30 AM", "4:45:12 PM") independent of phone timezone/clock settings.
 */
export function formatTime12h(
  value: Date | string | number | null | undefined,
  options: FormatTimeOptions = {}
): string {
  const { includeSeconds = false, fallback = '—' } = options;
  if (value === null || value === undefined) return fallback;

  if (typeof value === 'string') {
    const raw = value.trim();
    if (!raw || raw === '—' || raw === '-' || raw === '--') return fallback;

    const match12 = PURE_TIME_12H_RE.exec(raw);
    if (match12) {
      const h12 = Number(match12[1]);
      const m = Number(match12[2]);
      const s = Number(match12[3] || 0);
      const mer = match12[4].toUpperCase();
      if (h12 >= 1 && h12 <= 12 && m <= 59 && s <= 59) {
        const h24 = mer === 'AM' ? (h12 === 12 ? 0 : h12) : h12 === 12 ? 12 : h12 + 12;
        return formatParts12h(h24, m, s, includeSeconds);
      }
      return fallback;
    }

    const match24 = PURE_TIME_24H_RE.exec(raw);
    if (match24) {
      const h24 = Number(match24[1]);
      const m = Number(match24[2]);
      const s = Number(match24[3] || 0);
      if (h24 >= 0 && h24 <= 23 && m <= 59 && s <= 59) {
        return formatParts12h(h24, m, s, includeSeconds);
      }
      return fallback;
    }
  }

  const parsed = parseMobileDate(value);
  if (parsed) {
    const p = getManilaParts(parsed);
    return formatParts12h(p.hour, p.minute, p.second, includeSeconds);
  }

  // Fallback regex for unusual runtime timestamp strings — always preserves AM/PM if present
  if (typeof value === 'string') {
    const fallbackMatch = value.match(/(?:^|[^\d])(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?/i);
    if (fallbackMatch) {
      const rawH = Number(fallbackMatch[1]);
      const m = Number(fallbackMatch[2]);
      const s = Number(fallbackMatch[3] || 0);
      const mer = fallbackMatch[4] ? fallbackMatch[4].toUpperCase() : null;
      if (mer && rawH >= 1 && rawH <= 12 && m <= 59 && s <= 59) {
        const h24 = mer === 'AM' ? (rawH === 12 ? 0 : rawH) : rawH === 12 ? 12 : rawH + 12;
        return formatParts12h(h24, m, s, includeSeconds);
      }
      if (!mer && rawH >= 0 && rawH <= 23 && m <= 59 && s <= 59) {
        return formatParts12h(rawH, m, s, includeSeconds);
      }
    }
  }

  return fallback;
}

/**
 * Formats a Date or datetime string into explicit Asia/Manila date + 12-hour AM/PM time
 * (e.g. "Nov 25, 2026, 7:30 AM").
 */
export function formatDateTime12h(
  value: Date | string | number | null | undefined,
  options: FormatDateTimeOptions = {}
): string {
  const { includeSeconds = false, includeYear = true, fallback = '—' } = options;
  if (value === null || value === undefined) return fallback;

  const parsed = parseMobileDate(value);
  if (!parsed) {
    if (typeof value === 'string') {
      const timeOnly = formatTime12h(value, { includeSeconds, fallback: '' });
      if (timeOnly) return timeOnly;
    }
    return fallback;
  }

  const p = getManilaParts(parsed);
  const monthName = MONTHS_SHORT[p.month - 1] || 'Jan';
  const datePart = includeYear ? `${monthName} ${p.day}, ${p.year}` : `${monthName} ${p.day}`;
  const timePart = formatParts12h(p.hour, p.minute, p.second, includeSeconds);
  return `${datePart}, ${timePart}`;
}

/**
 * Formats a start/end time pair into a 12-hour AM/PM range (e.g. "7:30 AM - 8:30 AM").
 */
export function formatTimeRange12h(
  startValue: Date | string | number | null | undefined,
  endValue: Date | string | number | null | undefined,
  options: FormatTimeRangeOptions = {}
): string {
  const { includeSeconds = false, separator = ' - ', fallback = '—' } = options;
  const startStr = formatTime12h(startValue, { includeSeconds, fallback: '' });
  const endStr = formatTime12h(endValue, { includeSeconds, fallback: '' });
  if (startStr && endStr) return `${startStr}${separator}${endStr}`;
  return startStr || endStr || fallback;
}

/**
 * Safely extracts an "HH:MM" 24-hour API value from a backend time string or 12-hour input.
 */
export function toTimeInputValue(value: string | null | undefined, fallback = ''): string {
  if (!value) return fallback;
  const raw = String(value).trim();
  const match24 = PURE_TIME_24H_RE.exec(raw);
  if (match24) {
    const h = Number(match24[1]);
    const m = Number(match24[2]);
    if (h >= 0 && h <= 23 && m <= 59) {
      return `${pad2(h)}:${pad2(m)}`;
    }
  }
  const match12 = PURE_TIME_12H_RE.exec(raw);
  if (match12) {
    const h12 = Number(match12[1]);
    const m = Number(match12[2]);
    const mer = match12[4].toUpperCase();
    if (h12 >= 1 && h12 <= 12 && m <= 59) {
      const h24 = mer === 'AM' ? (h12 === 12 ? 0 : h12) : h12 === 12 ? 12 : h12 + 12;
      return `${pad2(h24)}:${pad2(m)}`;
    }
  }
  return fallback;
}

/**
 * Safely parses Django ISO, UTC, or SQLite date strings into human-readable 12-hour Manila time.
 */
export function formatScanTime(rawDate?: string | null): string {
  return formatTime12h(rawDate, { fallback: '--:--' });
}

/**
 * Formats distance with appropriate units (meters vs kilometers).
 */
export function formatDistance(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || Number.isNaN(meters)) {
    return 'Determining distance...';
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(2)} km`;
}
