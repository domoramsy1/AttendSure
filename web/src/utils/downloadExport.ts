// AttendSure Web - Authenticated Binary Report Download Helper (Cached & Deduplicated)
// File: D:\AttendSure\web\src\utils\downloadExport.ts

import apiClient, { registerApiCacheClearListener } from '../api/client';
import { extractApiError } from '../api/routes';
import { triggerBlobDownload } from './reportExporters';

export type CanonicalExportFormat = 'pdf' | 'xls' | 'csv' | 'doc' | 'json';

export const EXPORT_FORMAT_META: Record<
  CanonicalExportFormat,
  { ext: string; label: string; mime: string }
> = {
  pdf: { ext: 'pdf', label: 'PDF (.pdf)', mime: 'application/pdf' },
  xls: { ext: 'xls', label: 'Excel (.xls)', mime: 'application/vnd.ms-excel' },
  csv: { ext: 'csv', label: 'CSV (.csv)', mime: 'text/csv' },
  doc: { ext: 'doc', label: 'Word (.doc)', mime: 'application/msword' },
  json: { ext: 'json', label: 'JSON (.json)', mime: 'application/json' },
};

const MAX_EXPORT_CACHE_ENTRIES = 25;
const EXPORT_CACHE_TTL_MS = 60_000;

interface CachedExportArtifact {
  blob: Blob;
  filename: string;
  expiresAt: number;
}

const exportBlobCache = new Map<string, CachedExportArtifact>();
const inflightExportMap = new Map<string, Promise<CachedExportArtifact>>();

export const clearDownloadExportCache = (): void => {
  exportBlobCache.clear();
  inflightExportMap.clear();
};

// Automatically clear cached export blobs on logout or any API data mutation
registerApiCacheClearListener(clearDownloadExportCache);

const canonicalSerialize = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalSerialize(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalSerialize(v)}`).join(',')}}`;
};

const buildExportCacheKey = (
  method: string,
  url: string,
  params: Record<string, string | number | boolean>,
  data?: Record<string, unknown>
): string => `${method.toUpperCase()}:${url}?${canonicalSerialize(params)}#${canonicalSerialize(data)}`;

const pruneExportCache = (): void => {
  const now = Date.now();
  for (const [key, entry] of exportBlobCache.entries()) {
    if (entry.expiresAt <= now) {
      exportBlobCache.delete(key);
    }
  }
  while (exportBlobCache.size > MAX_EXPORT_CACHE_ENTRIES) {
    const oldestKey = exportBlobCache.keys().next().value;
    if (!oldestKey) break;
    exportBlobCache.delete(oldestKey);
  }
};

const parseFilenameFromDisposition = (headerValue: unknown, fallback: string): string => {
  const raw = String(headerValue || '');
  const match = /filename="?([^";\r\n]+)"?/i.exec(raw);
  if (match && match[1]) {
    return match[1].replace(/[\\/:*?"<>|]+/g, '_').trim() || fallback;
  }
  return fallback;
};

const parseReadableBlobError = async (
  blob: Blob,
  fallback = 'Could not download the file right now. Please try again.'
): Promise<string> => {
  try {
    const text = (await blob.text()).trim();
    if (!text) return fallback;
    try {
      const parsed = JSON.parse(text) as { message?: string; error?: string; detail?: string };
      const msg = parsed.message || parsed.error || parsed.detail;
      if (typeof msg === 'string' && msg.trim()) {
        return msg.trim().slice(0, 220);
      }
    } catch {
      if (!/<[a-z][\s\S]*>/i.test(text) && !/traceback|exception|file ".*\.py"/i.test(text)) {
        return text.slice(0, 220);
      }
    }
  } catch {
    // Ignore read failures
  }
  return fallback;
};

/**
 * Downloads a .pdf, .xls, .csv, .doc, or .json file directly from an authenticated /api/v1/
 * endpoint without truncating pagination. Uses a bounded 60-second client cache (auto-cleared on
 * logout/mutations) and deduplicates rapid double-clicks.
 */
export const downloadAuthenticatedExport = async (opts: {
  url: string;
  params?: Record<string, string | number | boolean | undefined | null>;
  fallbackFilename: string;
  expectedContentType?: string;
  method?: 'get' | 'post';
  data?: Record<string, unknown>;
  bypassCache?: boolean;
}): Promise<void> => {
  const method = opts.method === 'post' ? 'post' : 'get';
  const cleanParams: Record<string, string | number | boolean> = {};
  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v !== undefined && v !== null && v !== '') {
        cleanParams[k] = v;
      }
    }
  }

  const cacheKey = buildExportCacheKey(method, opts.url, cleanParams, opts.data);
  if (!opts.bypassCache) {
    const cached = exportBlobCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      // Refresh LRU recency and trigger instant save
      exportBlobCache.delete(cacheKey);
      exportBlobCache.set(cacheKey, cached);
      triggerBlobDownload(cached.blob, cached.filename);
      return;
    }
  }

  const existingInflight = inflightExportMap.get(cacheKey);
  if (existingInflight) {
    const shared = await existingInflight;
    triggerBlobDownload(shared.blob, shared.filename);
    return;
  }

  const fetchPromise = (async (): Promise<CachedExportArtifact> => {
    let response;
    try {
      if (method === 'post') {
        response = await apiClient.post<Blob>(opts.url, opts.data ?? {}, {
          params: cleanParams,
          responseType: 'blob',
          timeout: 60000,
        });
      } else {
        response = await apiClient.get<Blob>(opts.url, {
          params: cleanParams,
          responseType: 'blob',
          timeout: 60000,
        });
      }
    } catch (err: unknown) {
      const anyErr = err as { response?: { data?: unknown; status?: number } };
      if (anyErr?.response?.data instanceof Blob) {
        const msg = await parseReadableBlobError(
          anyErr.response.data,
          anyErr.response.status === 403
            ? 'You do not have permission to download this report.'
            : 'Could not download the report right now. Please try again.'
        );
        throw new Error(msg, { cause: err });
      }
      throw new Error(
        extractApiError(err, 'Could not download the report right now. Please try again.'),
        { cause: err }
      );
    }

    const blob = response.data;
    const contentType = String(response.headers?.['content-type'] || '').toLowerCase();
    const lowerFallback = opts.fallbackFilename.toLowerCase();
    const wantsJson =
      (opts.expectedContentType && opts.expectedContentType.toLowerCase().includes('application/json')) ||
      lowerFallback.endsWith('.json');
    const wantsPdf =
      (opts.expectedContentType && opts.expectedContentType.toLowerCase().includes('application/pdf')) ||
      lowerFallback.endsWith('.pdf');
    const wantsOfficeDoc =
      lowerFallback.endsWith('.xls') ||
      lowerFallback.endsWith('.doc') ||
      (opts.expectedContentType &&
        (opts.expectedContentType.toLowerCase().includes('ms-excel') ||
          opts.expectedContentType.toLowerCase().includes('msword')));

    if (!(blob instanceof Blob) || blob.size === 0) {
      throw new Error('The downloaded file was empty. Please try again.');
    }

    // Reject unexpected HTML responses (unless intentionally downloading Word/Excel HTML office format)
    if (!wantsOfficeDoc && contentType.includes('text/html')) {
      const msg = await parseReadableBlobError(
        blob,
        'The server returned an unexpected response instead of the report file. Please try again.'
      );
      throw new Error(msg);
    }

    // Reject JSON error payloads when caller expects non-JSON file, OR if JSON payload is an API error object
    if (contentType.includes('application/json')) {
      if (!wantsJson) {
        const msg = await parseReadableBlobError(
          blob,
          'The server returned an unexpected response instead of the report file. Please try again.'
        );
        throw new Error(msg);
      }
      try {
        const parsed = JSON.parse(await blob.text()) as {
          ok?: boolean;
          error_code?: string;
          detail?: string;
          error?: string;
        };
        if (parsed && (parsed.ok === false || (parsed.error_code && (parsed.error || parsed.detail)))) {
          throw new Error(String(parsed.error || parsed.detail || 'Could not download JSON report.'));
        }
      } catch (e) {
        if (e instanceof Error && !/JSON/i.test(e.message)) {
          throw e;
        }
        throw new Error('The server did not return a valid JSON document. Please try again.', {
          cause: e,
        });
      }
    }

    if (wantsPdf) {
      const headerText = await blob.slice(0, 4).text();
      if (!contentType.includes('application/pdf') || headerText !== '%PDF') {
        const fallbackMsg = await parseReadableBlobError(
          blob,
          'The server did not return a valid PDF document. Please try again.'
        );
        throw new Error(fallbackMsg);
      }
    }

    const filename = parseFilenameFromDisposition(
      response.headers?.['content-disposition'],
      opts.fallbackFilename
    );
    const artifact: CachedExportArtifact = {
      blob,
      filename,
      expiresAt: Date.now() + EXPORT_CACHE_TTL_MS,
    };
    exportBlobCache.set(cacheKey, artifact);
    pruneExportCache();
    return artifact;
  })();

  inflightExportMap.set(cacheKey, fetchPromise);
  try {
    const result = await fetchPromise;
    triggerBlobDownload(result.blob, result.filename);
  } finally {
    inflightExportMap.delete(cacheKey);
  }
};
