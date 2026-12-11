// AttendSure Web - Shared Asia/Manila 12-Hour Time & Server Clock Sync Utilities
// File: D:\AttendSure\web\src\utils\timeFormat.ts

export interface FormatTimeOptions {
  includeSeconds?: boolean;
  fallback?: string;
}

export interface FormatDateTimeOptions extends FormatTimeOptions {
  includeDate?: boolean;
  monthFormat?: 'short' | 'long';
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
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const PURE_TIME_24H_RE = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const PURE_TIME_12H_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i;
const SPACE_DATETIME_12H_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i;
const NAIVE_ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;
const HAS_TZ_SUFFIX_RE = /(Z|[+-]\d{2}:?\d{2})$/i;

const pad2 = (n: number): string => String(n).padStart(2, '0');

let serverClockOffsetMs = 0;
let hasServerClockSync = false;

/**
 * Records the offset between the school server clock and the local browser clock.
 * Keeps all displayed times and dates accurate even if the PC clock or timezone is off.
 */
export function syncServerClockFromMs(serverTimeMs: unknown): void {
  const parsed = Number(serverTimeMs);
  if (!Number.isFinite(parsed) || parsed < 1_577_836_800_000) return;
  const nextOffset = parsed - Date.now();
  // Smooth small jitter (< 2s) while snapping immediately for larger clock drift
  if (!hasServerClockSync || Math.abs(nextOffset - serverClockOffsetMs) >= 2000) {
    serverClockOffsetMs = nextOffset;
  } else {
    serverClockOffsetMs = Math.round(serverClockOffsetMs * 0.7 + nextOffset * 0.3);
  }
  hasServerClockSync = true;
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
 * Extracts year, month, day, weekday, and 24-hour clock components in fixed Asia/Manila (UTC+8).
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
 * Builds an HTML <input type="datetime-local"> string representing Asia/Manila wall-clock time.
 */
export function toManilaDateTimeInputValue(date: Date = getServerNow()): string {
  const p = getManilaParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}`;
}

/**
 * Converts a Manila wall-clock "YYYY-MM-DDTHH:MM" value from <input type="datetime-local">
 * into a timezone-explicit ISO string (+08:00) so the backend stores the exact intended moment.
 */
export function manilaDateTimeInputToIso(rawValue: string): string {
  const clean = String(rawValue || '').trim();
  if (!clean) return getServerNow().toISOString();
  if (HAS_TZ_SUFFIX_RE.test(clean)) {
    const parsed = new Date(clean);
    return Number.isNaN(parsed.getTime()) ? getServerNow().toISOString() : parsed.toISOString();
  }
  const match = NAIVE_ISO_DATETIME_RE.exec(clean);
  if (match) {
    const isoManila = `${match[1]}-${match[2]}-${match[3]}T${pad2(Number(match[4]))}:${match[5]}:${match[6] || '00'}+08:00`;
    const parsed = new Date(isoManila);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  const fallback = new Date(clean);
  return Number.isNaN(fallback.getTime()) ? getServerNow().toISOString() : fallback.toISOString();
}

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

const parseDateValue = (value: Date | string | number): Date | null => {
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

  // Interpret backend Manila wall-clock strings ("2026-12-02 08:30:12 PM") explicitly in +08:00
  const space12h = SPACE_DATETIME_12H_RE.exec(raw);
  if (space12h) {
    const year = Number(space12h[1]);
    const month = Number(space12h[2]);
    const day = Number(space12h[3]);
    const hour12 = Number(space12h[4]);
    const minute = Number(space12h[5]);
    const second = Number(space12h[6] || 0);
    const meridiem = space12h[7].toUpperCase();
    if (hour12 >= 1 && hour12 <= 12 && minute <= 59 && second <= 59) {
      const hour24 =
        meridiem === 'AM' ? (hour12 === 12 ? 0 : hour12) : hour12 === 12 ? 12 : hour12 + 12;
      const utcMs = Date.UTC(year, month - 1, day, hour24, minute, second) - MANILA_UTC_OFFSET_MS;
      const dt = new Date(utcMs);
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
  }

  // Interpret naive ISO datetime strings without timezone offset as Asia/Manila (+08:00)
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
 * Formats a Date, ISO datetime string, or "HH:MM" / "HH:MM:SS" wall-clock time string
 * into explicit Asia/Manila 12-hour AM/PM format (e.g. "7:30 AM" or "4:45:12 PM").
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

  const parsed = parseDateValue(value);
  if (parsed) {
    const p = getManilaParts(parsed);
    return formatParts12h(p.hour, p.minute, p.second, includeSeconds);
  }

  // Fallback for formatted date+time strings like "Dec 02, 08:53 PM" without losing AM/PM
  if (typeof value === 'string') {
    const embedded12 = /(?:^|[^\d])(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)\b/i.exec(value);
    if (embedded12) {
      const h12 = Number(embedded12[1]);
      const m = Number(embedded12[2]);
      const s = Number(embedded12[3] || 0);
      const mer = embedded12[4].toUpperCase();
      if (h12 >= 1 && h12 <= 12 && m <= 59 && s <= 59) {
        const h24 = mer === 'AM' ? (h12 === 12 ? 0 : h12) : h12 === 12 ? 12 : h12 + 12;
        return formatParts12h(h24, m, s, includeSeconds);
      }
    }
  }

  return fallback;
}

/**
 * Formats a Date or datetime string into readable Asia/Manila date + 12-hour AM/PM time
 * (e.g. "Nov 25, 2026, 7:30 AM").
 */
export function formatDateTime12h(
  value: Date | string | number | null | undefined,
  options: FormatDateTimeOptions = {}
): string {
  const {
    includeSeconds = false,
    includeDate = true,
    monthFormat = 'short',
    fallback = '—',
  } = options;
  if (value === null || value === undefined) return fallback;

  const parsed = parseDateValue(value);
  if (!parsed) {
    if (typeof value === 'string') {
      const maybeTime = formatTime12h(value, { includeSeconds, fallback: '' });
      if (maybeTime) return maybeTime;
    }
    return fallback;
  }

  if (!includeDate) {
    return formatTime12h(parsed, { includeSeconds, fallback });
  }

  const p = getManilaParts(parsed);
  const monthList = monthFormat === 'long' ? MONTHS_LONG : MONTHS_SHORT;
  const monthName = monthList[p.month - 1] || 'Jan';
  const datePart = `${monthName} ${p.day}, ${p.year}`;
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
 * Safely extracts an "HH:MM" string for HTML <input type="time"> controls and API payloads.
 */
export function toTimeInputValue(value: unknown, fallback = ''): string {
  if (value === null || value === undefined || value === '') return fallback;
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
