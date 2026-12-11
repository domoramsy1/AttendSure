// AttendSure Mobile - Unified 5-Format Export Utility (.pdf, .xls, .csv, .doc, .json + Print)
// File: D:\AttendSure\mobile\src\utils\mobileExport.ts

import { Platform, Share } from 'react-native';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { getServerBaseUrl } from '../services/configService';
import { cleanText } from '../constants/theme';
import { resolveMediaUrl, showNotice } from './helpers';

export type CanonicalExportFormat = 'pdf' | 'xls' | 'csv' | 'doc' | 'json';

export interface MobileExportFormatMeta {
  key: CanonicalExportFormat;
  label: string;
  ext: string;
  mime: string;
  icon: 'document-text-outline' | 'grid-outline' | 'list-outline' | 'document-outline' | 'code-slash-outline';
}

export const MOBILE_EXPORT_FORMATS: MobileExportFormatMeta[] = [
  {
    key: 'pdf',
    label: 'PDF Document',
    ext: '.pdf',
    mime: 'application/pdf',
    icon: 'document-text-outline',
  },
  {
    key: 'xls',
    label: 'Excel Worksheet',
    ext: '.xls',
    mime: 'application/vnd.ms-excel;charset=utf-8',
    icon: 'grid-outline',
  },
  {
    key: 'csv',
    label: 'CSV Spreadsheet',
    ext: '.csv',
    mime: 'text/csv;charset=utf-8',
    icon: 'list-outline',
  },
  {
    key: 'doc',
    label: 'Word Document',
    ext: '.doc',
    mime: 'application/msword;charset=utf-8',
    icon: 'document-outline',
  },
  {
    key: 'json',
    label: 'JSON Data',
    ext: '.json',
    mime: 'application/json;charset=utf-8',
    icon: 'code-slash-outline',
  },
];

export interface MobileSchoolBranding {
  school_id?: string | null;
  school_name?: string | null;
  region?: string | null;
  division?: string | null;
  district?: string | null;
  address?: string | null;
  contact_number?: string | null;
  email?: string | null;
  principal_name?: string | null;
  principal_title?: string | null;
  academic_year?: string | null;
  school_logo?: string | null;
  left_logo?: string | null;
  right_logo?: string | null;
}

let cachedBranding: MobileSchoolBranding | null = null;
let cachedBrandingAt = 0;

const MAX_MOBILE_EXPORT_CACHE = 20;
const MOBILE_EXPORT_CACHE_TTL_MS = 60_000;
const MAX_MOBILE_LOGO_CACHE = 32;

interface CachedMobileExportEntry {
  filename: string;
  blob?: Blob;
  text?: string;
  expiresAt: number;
}

const mobileExportCache = new Map<string, CachedMobileExportEntry>();
const inflightMobileExports = new Map<string, Promise<CachedMobileExportEntry>>();
const mobileLogoDataUriCache = new Map<string, string>();
const mobileLogoInflight = new Map<string, Promise<string>>();

export const clearMobileExportCache = (): void => {
  mobileExportCache.clear();
  inflightMobileExports.clear();
  mobileLogoDataUriCache.clear();
  mobileLogoInflight.clear();
  cachedBranding = null;
  cachedBrandingAt = 0;
};

const serializeMobileCacheValue = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map((v) => serializeMobileCacheValue(v)).join(',')}]`;
  const entries = Object.entries(val as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${serializeMobileCacheValue(v)}`).join(',')}}`;
};

const pruneMobileExportCache = (): void => {
  const now = Date.now();
  for (const [key, entry] of mobileExportCache.entries()) {
    if (entry.expiresAt <= now) {
      mobileExportCache.delete(key);
    }
  }
  while (mobileExportCache.size > MAX_MOBILE_EXPORT_CACHE) {
    const oldestKey = mobileExportCache.keys().next().value;
    if (!oldestKey) break;
    mobileExportCache.delete(oldestKey);
  }
};

export const mobileLogoUrlToDataUri = async (rawUrl: string | null): Promise<string | null> => {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(trimmed)) return trimmed;
  if (Platform.OS !== 'web' || typeof fetch !== 'function' || typeof FileReader === 'undefined') {
    return trimmed;
  }

  const cached = mobileLogoDataUriCache.get(trimmed);
  if (cached) return cached;

  const pending = mobileLogoInflight.get(trimmed);
  if (pending) return pending;

  const loader = (async (): Promise<string> => {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 2500) : null;
      const resp = await fetch(trimmed, {
        mode: 'cors',
        credentials: 'omit',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (timer) clearTimeout(timer);
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.type.startsWith('image/') && !blob.type.includes('svg')) {
          const dataUri = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => resolve('');
            reader.readAsDataURL(blob);
          });
          if (dataUri) {
            mobileLogoDataUriCache.set(trimmed, dataUri);
            while (mobileLogoDataUriCache.size > MAX_MOBILE_LOGO_CACHE) {
              const oldest = mobileLogoDataUriCache.keys().next().value;
              if (!oldest) break;
              mobileLogoDataUriCache.delete(oldest);
            }
            return dataUri;
          }
        }
      }
    } catch {
      // Fallback to direct URL if fetch is blocked
    }
    return trimmed;
  })();

  mobileLogoInflight.set(trimmed, loader);
  try {
    return await loader;
  } finally {
    mobileLogoInflight.delete(trimmed);
  }
};

export const fetchMobileSchoolBranding = async (forceRefresh = false): Promise<MobileSchoolBranding | null> => {
  const now = Date.now();
  if (!forceRefresh && cachedBranding && now - cachedBrandingAt < 120_000) {
    return cachedBranding;
  }
  try {
    const res = await apiClient.get(ENDPOINTS.SCHOOL_PROFILE).catch(() =>
      apiClient.get(ENDPOINTS.PUBLIC_BRANDING)
    );
    const data = res?.data;
    if (data && typeof data === 'object') {
      cachedBranding = {
        school_id: data.school_id || null,
        school_name: data.school_name || null,
        region: data.region || null,
        division: data.division || null,
        district: data.district || null,
        address: data.address || data.school_address || null,
        contact_number: data.contact_number || data.school_contact || null,
        email: data.email || data.school_email || null,
        principal_name: data.principal_name || null,
        principal_title: data.principal_title || null,
        academic_year: data.academic_year || null,
        school_logo: data.school_logo || null,
        left_logo: data.left_logo || null,
        right_logo: data.right_logo || null,
      };
      cachedBrandingAt = now;
      if (Platform.OS === 'web') {
        const scheduleWarm = () => {
          void resolveDmosLogos(cachedBranding).catch(() => {});
        };
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
          (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(
            scheduleWarm,
            { timeout: 1500 }
          );
        } else {
          setTimeout(scheduleWarm, 80);
        }
      }
      return cachedBranding;
    }
  } catch {
    // Non-blocking fallback
  }
  return cachedBranding;
};

export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const FORMULA_PREFIX_RE = /^[=+\-@\t\r\n|]/;

export const sanitizeCsvCell = (value: unknown): string => {
  let raw = String(value ?? '');
  if (FORMULA_PREFIX_RE.test(raw.trimStart())) {
    raw = `'${raw}`;
  }
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
};

export const sanitizeOfficeFormulaCell = (value: unknown): string => {
  const raw = String(value ?? '');
  return FORMULA_PREFIX_RE.test(raw.trimStart()) ? `'${raw}` : raw;
};

export const sanitizeMobileHtml = (rawHtml: string): string =>
  String(rawHtml || '')
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<(iframe|object|embed|applet)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed|applet)\b[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');

export const sanitizeFilenameBase = (raw: string, fallback = 'AttendSure_Report'): string =>
  cleanText(raw, 90).replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_') || fallback;

export const triggerWebBlobDownload = (blob: Blob, filename: string): void => {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
};

/**
 * Prints HTML cleanly inside a sandboxed hidden iframe on Web,
 * waiting for DMOS logo images to decode before triggering print.
 */
export const printMobileHtml = (rawHtml: string): void => {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return;
  }
  const safeHtml = sanitizeMobileHtml(rawHtml);
  const blob = new Blob([safeHtml], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  const frameId = 'attendsure-mobile-print-frame';
  const existing = document.getElementById(frameId);
  if (existing?.parentNode) existing.parentNode.removeChild(existing);

  const iframe = document.createElement('iframe');
  iframe.id = frameId;
  iframe.setAttribute('sandbox', 'allow-modals allow-same-origin');
  iframe.style.position = 'fixed';
  iframe.style.top = '-10000px';
  iframe.style.left = '-10000px';
  iframe.style.width = '1200px';
  iframe.style.height = '900px';
  iframe.style.border = '0';

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    URL.revokeObjectURL(blobUrl);
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  };
  const safetyTimer = setTimeout(cleanup, 60_000);

  iframe.onerror = () => {
    clearTimeout(safetyTimer);
    cleanup();
  };

  iframe.onload = () => {
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win) {
      clearTimeout(safetyTimer);
      cleanup();
      return;
    }
    const startPrint = () => {
      win.addEventListener(
        'afterprint',
        () => {
          clearTimeout(safetyTimer);
          cleanup();
        },
        { once: true }
      );
      try {
        win.focus();
        win.print();
      } catch {
        clearTimeout(safetyTimer);
        cleanup();
      }
    };

    const imgs = doc ? Array.from(doc.querySelectorAll('img')) : [];
    const pendingImgs = imgs.filter((img) => !img.complete);
    if (pendingImgs.length === 0) {
      startPrint();
      return;
    }
    Promise.race([
      Promise.all(
        pendingImgs.map(
          (img) =>
            new Promise<void>((res) => {
              img.addEventListener('load', () => res(), { once: true });
              img.addEventListener('error', () => res(), { once: true });
            })
        )
      ),
      new Promise<void>((res) => setTimeout(res, 800)),
    ]).finally(startPrint);
  };

  iframe.src = blobUrl;
  document.body.appendChild(iframe);
};

const parseFilenameFromDisposition = (headerValue: unknown, fallback: string): string => {
  const header = String(headerValue || '');
  const utf8Match = header.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/[/\\:*?"<>|]/g, '_');
    } catch {
      // fallback below
    }
  }
  const plainMatch = header.match(/filename="?([^";\r\n]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim().replace(/[/\\:*?"<>|]/g, '_');
  }
  return fallback;
};

export interface MobileAuthenticatedExportOptions {
  method?: 'GET' | 'POST';
  endpoint: string;
  format: CanonicalExportFormat;
  baseFilename: string;
  params?: Record<string, unknown>;
  data?: Record<string, unknown>;
  nativeSummaryBuilder?: (jsonData?: unknown) => string;
}

const shareNativeSafely = async (title: string, rawText: string): Promise<void> => {
  const MAX_SHARE_CHARS = 35_000;
  const text = String(rawText || '').trim();
  if (!text) {
    showNotice('Empty Report', 'No records matched the selected filter.');
    return;
  }
  if (text.length <= MAX_SHARE_CHARS) {
    await Share.share({ title, message: text });
    return;
  }
  const preview = `${text.slice(0, MAX_SHARE_CHARS)}\n\n... [Truncated for mobile share sheet (${text.length.toLocaleString()} total characters). Download the complete file on AttendSure Web or Desktop.]`;
  await Share.share({ title, message: preview });
};

/**
 * Downloads an authenticated export in one of the 5 canonical formats ONLY:
 * `.pdf`, `.xls`, `.csv`, `.doc`, `.json`.
 */
export const downloadMobileAuthenticatedExport = async (
  opts: MobileAuthenticatedExportOptions
): Promise<void> => {
  const method = opts.method || 'GET';
  const meta =
    MOBILE_EXPORT_FORMATS.find((item) => item.key === opts.format) || MOBILE_EXPORT_FORMATS[0];
  const safeBase = sanitizeFilenameBase(opts.baseFilename);
  const fallbackFilename = `${safeBase}${meta.ext}`;

  if (Platform.OS === 'web') {
    const reqParams = method === 'GET' ? { ...(opts.params || {}), export_format: opts.format } : opts.params;
    const reqData = method === 'POST' ? { ...(opts.data || {}), export_format: opts.format } : undefined;
    const cacheKey = `web:${method}:${opts.endpoint}?${serializeMobileCacheValue(reqParams)}#${serializeMobileCacheValue(reqData)}`;

    const cached = mobileExportCache.get(cacheKey);
    if (cached && cached.blob && cached.expiresAt > Date.now()) {
      mobileExportCache.delete(cacheKey);
      mobileExportCache.set(cacheKey, cached);
      triggerWebBlobDownload(cached.blob, cached.filename);
      return;
    }

    const existing = inflightMobileExports.get(cacheKey);
    if (existing) {
      const shared = await existing;
      if (shared.blob) {
        triggerWebBlobDownload(shared.blob, shared.filename);
      }
      return;
    }

    const loader = (async (): Promise<CachedMobileExportEntry> => {
      const res = await apiClient.request<Blob>({
        method,
        url: opts.endpoint,
        params: reqParams,
        data: reqData,
        responseType: 'blob',
      });

      const blob = res.data;
      const contentType = String(res.headers?.['content-type'] || blob?.type || '').toLowerCase();

      // Detect unexpected JSON API error payload when downloading binary/text formats
      if (opts.format !== 'json' && contentType.includes('application/json')) {
        const errText = await blob.text();
        let msg = 'The server could not generate this export.';
        try {
          const parsed = JSON.parse(errText);
          msg = parsed.detail || parsed.error || parsed.message || msg;
        } catch {
          // use default message
        }
        throw new Error(msg);
      }

      const finalName = parseFilenameFromDisposition(
        res.headers?.['content-disposition'],
        fallbackFilename
      );
      const entry: CachedMobileExportEntry = {
        filename: finalName,
        blob,
        expiresAt: Date.now() + MOBILE_EXPORT_CACHE_TTL_MS,
      };
      mobileExportCache.set(cacheKey, entry);
      pruneMobileExportCache();
      return entry;
    })();

    inflightMobileExports.set(cacheKey, loader);
    try {
      const result = await loader;
      if (result.blob) {
        triggerWebBlobDownload(result.blob, result.filename);
      }
    } finally {
      inflightMobileExports.delete(cacheKey);
    }
    return;
  }

  // Native iOS / Android: fetch accurate CSV or JSON from the backend with bounded short-TTL cache
  if (opts.format === 'csv' || opts.format === 'json') {
    const reqParams = method === 'GET' ? { ...(opts.params || {}), export_format: opts.format } : opts.params;
    const reqData = method === 'POST' ? { ...(opts.data || {}), export_format: opts.format } : undefined;
    const cacheKey = `native:${method}:${opts.endpoint}?${serializeMobileCacheValue(reqParams)}#${serializeMobileCacheValue(reqData)}`;

    const cached = mobileExportCache.get(cacheKey);
    if (cached && cached.text !== undefined && cached.expiresAt > Date.now()) {
      mobileExportCache.delete(cacheKey);
      mobileExportCache.set(cacheKey, cached);
      await shareNativeSafely(cached.filename, cached.text);
      return;
    }

    const existing = inflightMobileExports.get(cacheKey);
    if (existing) {
      const shared = await existing;
      if (shared.text !== undefined) {
        await shareNativeSafely(shared.filename, shared.text);
      }
      return;
    }

    const loader = (async (): Promise<CachedMobileExportEntry> => {
      const res = await apiClient.request({
        method,
        url: opts.endpoint,
        params: reqParams,
        data: reqData,
        responseType: opts.format === 'csv' ? 'text' : 'json',
      });
      const text =
        opts.format === 'csv'
          ? String(res.data || '')
          : typeof res.data === 'string'
            ? res.data
            : JSON.stringify(res.data, null, 2);
      const entry: CachedMobileExportEntry = {
        filename: fallbackFilename,
        text,
        expiresAt: Date.now() + MOBILE_EXPORT_CACHE_TTL_MS,
      };
      mobileExportCache.set(cacheKey, entry);
      pruneMobileExportCache();
      return entry;
    })();

    inflightMobileExports.set(cacheKey, loader);
    try {
      const result = await loader;
      await shareNativeSafely(result.filename, result.text || '');
    } finally {
      inflightMobileExports.delete(cacheKey);
    }
    return;
  }

  // For binary Office/PDF formats on Native (where expo-file-system is not bundled),
  // fetch live JSON data so the shared output contains full accurate records, never a stub.
  let nativeMessage = opts.nativeSummaryBuilder ? opts.nativeSummaryBuilder() : '';
  if (!nativeMessage) {
    try {
      const reqParams = method === 'GET' ? { ...(opts.params || {}), export_format: 'json' } : opts.params;
      const reqData = method === 'POST' ? { ...(opts.data || {}), export_format: 'json' } : undefined;
      const res = await apiClient.request({
        method,
        url: opts.endpoint,
        params: reqParams,
        data: reqData,
      });
      nativeMessage = opts.nativeSummaryBuilder
        ? opts.nativeSummaryBuilder(res.data)
        : JSON.stringify(res.data, null, 2);
    } catch {
      nativeMessage = `${fallbackFilename}\nDownload the formatted ${meta.ext} file on AttendSure Web or Desktop.`;
    }
  }
  await shareNativeSafely(
    fallbackFilename,
    `${nativeMessage}\n\n[Tip: Download the formatted ${meta.ext.toUpperCase()} file directly on AttendSure Web or Desktop.]`
  );
};

// Minimal zero-dependency valid PDF-1.4 writer for client-side mobile exports on Web
const escapePdfLiteral = (text: string): string =>
  String(text || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');

const buildSimplePdfBlob = (
  title: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  school?: MobileSchoolBranding | null
): Blob => {
  const lines: string[] = [];
  if (school?.school_name) lines.push(String(school.school_name).toUpperCase());
  const office = [school?.region, school?.division].filter(Boolean).join(' | ');
  if (office) lines.push(office);
  lines.push(title);
  if (subtitle) lines.push(subtitle);
  lines.push('-'.repeat(86));
  if (headers.length > 0) {
    lines.push(headers.join(' | '));
    lines.push('-'.repeat(86));
  }
  rows.forEach((row) => {
    const joined = row.map((cell) => String(cell ?? '')).join(' | ');
    // Wrap long lines cleanly at 92 chars
    for (let i = 0; i < joined.length; i += 92) {
      lines.push(joined.slice(i, i + 92));
    }
  });
  const footerLine = [
    school?.address ? `Address: ${school.address}` : '',
    school?.contact_number ? `Contact: ${school.contact_number}` : '',
    school?.email ? `Email: ${school.email}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  if (footerLine) {
    lines.push('-'.repeat(86));
    lines.push(footerLine);
  }

  const linesPerPage = 48;
  const pageChunks: string[][] = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pageChunks.push(lines.slice(i, i + linesPerPage));
  }
  if (pageChunks.length === 0) pageChunks.push([title]);

  const objects: string[] = [];
  const addObj = (body: string): number => {
    objects.push(body);
    return objects.length;
  };

  const fontObjId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pagesObjId = addObj(''); // placeholder
  const pageIds: number[] = [];

  pageChunks.forEach((chunk, idx) => {
    const cmds: string[] = ['BT', '/F1 9 Tf', '40 756 Td', '14 TL'];
    chunk.forEach((line, lineIdx) => {
      const escaped = escapePdfLiteral(line);
      if (lineIdx === 0) cmds.push(`(${escaped}) Tj`);
      else cmds.push(`T* (${escaped}) Tj`);
    });
    cmds.push(`T* (Page ${idx + 1} of ${pageChunks.length}) Tj`, 'ET');
    const stream = cmds.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  });

  objects[pagesObjId - 1] = `<< /Type /Pages /Kids [${pageIds
    .map((id) => `${id} 0 R`)
    .join(' ')}] /Count ${pageIds.length} >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`);

  const pdfChunks: string[] = ['%PDF-1.4\n'];
  let byteLen = pdfChunks[0].length;
  const offsets: number[] = [0];
  objects.forEach((obj, i) => {
    offsets.push(byteLen);
    const chunk = `${i + 1} 0 obj\n${obj}\nendobj\n`;
    pdfChunks.push(chunk);
    byteLen += chunk.length;
  });
  const xrefPos = byteLen;
  pdfChunks.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objects.length; i += 1) {
    pdfChunks.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pdfChunks.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
  return new Blob(pdfChunks, { type: 'application/pdf' });
};

const resolveDmosLogos = async (
  school?: MobileSchoolBranding | null
): Promise<{ left: string | null; right: string | null; footer: string | null }> => {
  const base = await getServerBaseUrl().catch(() => '');
  const leftUrl = resolveMediaUrl(school?.left_logo || school?.school_logo, base);
  const rightUrl = resolveMediaUrl(school?.right_logo, base);
  const footerUrl = resolveMediaUrl(school?.school_logo, base);
  const [left, right, footer] = await Promise.all([
    mobileLogoUrlToDataUri(leftUrl),
    mobileLogoUrlToDataUri(rightUrl),
    mobileLogoUrlToDataUri(footerUrl),
  ]);
  return { left, right, footer };
};

export interface MobileStructuredExportOptions {
  format: CanonicalExportFormat | 'print';
  baseFilename: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  school?: MobileSchoolBranding | null;
  jsonPayload?: unknown;
  landscape?: boolean;
}

/**
 * Exports client-side Mobile documents (Emergency Roll-Call, Exit Pass, ID Pass)
 * across all 5 canonical formats (.pdf, .xls, .csv, .doc, .json) + Print with DMOS 3 logos.
 */
export const exportMobileStructuredDocument = async (
  opts: MobileStructuredExportOptions
): Promise<void> => {
  const school = opts.school || (await fetchMobileSchoolBranding());
  const safeBase = sanitizeFilenameBase(opts.baseFilename);

  if (opts.format === 'csv') {
    const csvLines = [
      opts.headers.map(sanitizeCsvCell).join(','),
      ...opts.rows.map((r) => r.map(sanitizeCsvCell).join(',')),
    ].join('\r\n');
    if (Platform.OS === 'web') {
      triggerWebBlobDownload(
        new Blob([`\uFEFF${csvLines}`], { type: 'text/csv;charset=utf-8;' }),
        `${safeBase}.csv`
      );
    } else {
      await shareNativeSafely(`${safeBase}.csv`, csvLines);
    }
    return;
  }

  if (opts.format === 'json') {
    const payload =
      opts.jsonPayload !== undefined
        ? opts.jsonPayload
        : {
            title: opts.title,
            subtitle: opts.subtitle || '',
            school_name: school?.school_name || '',
            total_records: opts.rows.length,
            columns: opts.headers,
            records: opts.rows.map((r) => {
              const obj: Record<string, unknown> = {};
              opts.headers.forEach((h, idx) => {
                obj[h] = r[idx] ?? '';
              });
              return obj;
            }),
          };
    const jsonText = JSON.stringify(payload, null, 2);
    if (Platform.OS === 'web') {
      triggerWebBlobDownload(
        new Blob([jsonText], { type: 'application/json;charset=utf-8;' }),
        `${safeBase}.json`
      );
    } else {
      await shareNativeSafely(`${safeBase}.json`, jsonText);
    }
    return;
  }

  if (Platform.OS !== 'web') {
    const lines = [
      school?.school_name ? `${school.school_name}` : 'AttendSure School Report',
      opts.title,
      opts.subtitle || '',
      '',
      opts.headers.join(' | '),
      ...opts.rows.map((r) => r.map((v) => String(v ?? '')).join(' | ')),
    ].filter((line, idx) => idx < 4 || line !== '');
    await shareNativeSafely(`${safeBase}.${opts.format === 'print' ? 'txt' : opts.format}`, lines.join('\n'));
    return;
  }

  if (opts.format === 'pdf') {
    const pdfBlob = buildSimplePdfBlob(opts.title, opts.subtitle || '', opts.headers, opts.rows, school);
    triggerWebBlobDownload(pdfBlob, `${safeBase}.pdf`);
    return;
  }

  // Build consistent DMOS 3-logo HTML for Print, .xls, and .doc
  const logos = await resolveDmosLogos(school);
  const leftImg = logos.left
    ? `<img src="${escapeHtml(logos.left)}" alt="DepEd Seal" width="54" height="54" style="width:54px;height:54px;object-fit:contain;display:block;" />`
    : '';
  const rightImg = logos.right
    ? `<img src="${escapeHtml(logos.right)}" alt="DepEd Logo" width="68" height="44" style="width:68px;height:44px;object-fit:contain;display:block;margin-left:auto;" />`
    : '';
  const footerImg = logos.footer
    ? `<img src="${escapeHtml(logos.footer)}" alt="School Emblem" width="42" height="42" style="width:42px;height:42px;object-fit:contain;display:block;" />`
    : '';

  const isXls = opts.format === 'xls';
  const fmtCell = (val: unknown) =>
    escapeHtml(isXls ? sanitizeOfficeFormulaCell(val) : String(val ?? ''));

  const headerHtml = `
    <table style="width:100%;border-collapse:collapse;border:none;border-bottom:2px solid #0f172a;margin-bottom:10px;">
      <tr>
        <td style="width:76px;border:none;text-align:left;vertical-align:middle;">${leftImg}</td>
        <td style="border:none;text-align:center;vertical-align:middle;">
          <div style="font-size:10pt;font-weight:700;font-family:Georgia,serif;">Republic of the Philippines</div>
          <div style="font-size:13pt;font-weight:800;font-family:Georgia,serif;">Department of Education</div>
          ${school?.region ? `<div style="font-size:8.5pt;font-weight:700;">${escapeHtml(String(school.region).toUpperCase())}</div>` : ''}
          ${school?.division ? `<div style="font-size:8.5pt;font-weight:700;">${escapeHtml(String(school.division).toUpperCase())}</div>` : ''}
          ${school?.school_name ? `<div style="font-size:9.5pt;font-weight:800;margin-top:2px;">${escapeHtml(String(school.school_name).toUpperCase())}</div>` : ''}
          <div style="font-size:11pt;font-weight:800;margin-top:4px;text-transform:uppercase;">${escapeHtml(opts.title)}</div>
          ${opts.subtitle ? `<div style="font-size:8.5pt;color:#475569;margin-top:2px;">${escapeHtml(opts.subtitle)}</div>` : ''}
        </td>
        <td style="width:76px;border:none;text-align:right;vertical-align:middle;">${rightImg}</td>
      </tr>
    </table>`;

  const tableHtml = `
    <table style="width:100%;border-collapse:collapse;margin-top:8px;">
      <thead>
        <tr>${opts.headers
          .map(
            (h) =>
              `<th style="background:#004B87;color:#ffffff;font-weight:700;border:1px solid #94a3b8;padding:5px 6px;font-size:8.5pt;text-align:left;">${fmtCell(h)}</th>`
          )
          .join('')}</tr>
      </thead>
      <tbody>
        ${
          opts.rows.length > 0
            ? opts.rows
                .map(
                  (row, idx) =>
                    `<tr style="background:${idx % 2 === 1 ? '#f8fafc' : '#ffffff'};">${opts.headers
                      .map(
                        (_, cIdx) =>
                          `<td style="border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;color:#0f172a;">${fmtCell(row[cIdx])}</td>`
                      )
                      .join('')}</tr>`
                )
                .join('')
            : `<tr><td colspan="${Math.max(1, opts.headers.length)}" style="border:1px solid #cbd5e1;padding:10px;text-align:center;color:#64748b;">No records available.</td></tr>`
        }
      </tbody>
    </table>`;

  const footerHtml = `
    <table style="width:100%;border-collapse:collapse;border:none;border-top:1.5px solid #0f172a;margin-top:14px;padding-top:6px;">
      <tr>
        <td style="width:52px;border:none;vertical-align:middle;">${footerImg}</td>
        <td style="border:none;font-size:8pt;color:#334155;vertical-align:middle;">
          <strong>Address:</strong> ${escapeHtml(school?.address || '—')}<br/>
          <strong>Contact No.:</strong> ${escapeHtml(school?.contact_number || '—')} &bull; <strong>Email:</strong> ${escapeHtml(school?.email || '—')}
        </td>
      </tr>
    </table>`;

  const body = `${headerHtml}${tableHtml}${footerHtml}`;

  if (opts.format === 'print') {
    const orient = opts.landscape === false ? 'portrait' : 'landscape';
    printMobileHtml(
      `<!DOCTYPE html><html><head><meta charset="utf-8" /><title>${escapeHtml(opts.title)}</title><style>@page{size:A4 ${orient};margin:12mm;}body{font-family:Arial,sans-serif;color:#0f172a;background:#ffffff;margin:0;}</style></head><body>${body}</body></html>`
    );
    return;
  }

  if (opts.format === 'xls') {
    const wsName = escapeHtml(safeBase.replace(/[[\]*?/\\:'"]/g, '').slice(0, 31) || 'Report');
    const xlsDoc = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>${wsName}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--><style>body{font-family:Calibri,Arial,sans-serif;font-size:10pt;color:#000000;background:#ffffff;}table{border-collapse:collapse;}</style></head><body>${body}</body></html>`;
    triggerWebBlobDownload(
      new Blob([xlsDoc], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
      `${safeBase}.xls`
    );
    return;
  }

  const pageDecl =
    opts.landscape === false
      ? 'size: 210mm 297mm; margin: 14mm;'
      : 'size: 297mm 210mm; mso-page-orientation: landscape; margin: 12mm;';
  const wordDoc = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><title>${escapeHtml(opts.title)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]--><style>@page Section1 { ${pageDecl} } div.Section1 { page: Section1; } body{font-family:Arial,Helvetica,sans-serif;font-size:9pt;color:#000000;background:#ffffff;}table{border-collapse:collapse;width:100%;}</style></head><body><div class="Section1">${body}</div></body></html>`;
  triggerWebBlobDownload(
    new Blob([wordDoc], { type: 'application/msword;charset=utf-8;' }),
    `${safeBase}.doc`
  );
};
