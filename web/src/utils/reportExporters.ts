// AttendSure Web - Report Exporters Utility
// File: D:\AttendSure\web\src\utils\reportExporters.ts

/**
 * AttendSure - Offline-Proof Local PDF, Excel (.xls), CSV, Word (.doc), JSON & Print Export Helpers
 * File: web/src/utils/reportExporters.ts
 */

import apiClient, {
  registerApiCacheClearListener,
  resolveBaseUrl,
  resolveMediaUrl,
} from '../api/client';
import { API_ROUTES, escapeHtml } from '../api/routes';
import { DEPED_ID_CARD_COLORS, DEPED_STUDENT_ID_COLORS, isSafeImageUrl } from '../theme/tokens';
import { formatTime12h, getManilaParts, getServerNow } from './timeFormat';
import {
  DEFAULT_PAGE_SETUP,
  PAPER_SIZES,
  type PageOrientation,
  type PageSetupConfig,
} from '../types/pageSetup';

export interface AuditStampMeta {
  printedAt: string;
  trackingId: string;
}

export interface SchoolBrandingMeta {
  school_id?: string | null;
  deped_school_id?: string | null;
  school_name?: string | null;
  region?: string | null;
  division?: string | null;
  district?: string | null;
  address?: string | null;
  school_address?: string | null;
  contact_number?: string | null;
  school_contact?: string | null;
  email?: string | null;
  school_email?: string | null;
  academic_year?: string | null;
  school_year?: string | null;
  principal_name?: string | null;
  principal_title?: string | null;
  left_logo?: string | null;
  right_logo?: string | null;
  school_logo?: string | null;
}

const MANILA_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const buildAuditStamp = (formCode: string, schoolId?: string): AuditStampMeta => {
  const now = getServerNow();
  const manila = getManilaParts(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  const monthLabel = MANILA_MONTH_NAMES[manila.month - 1] || String(manila.month);
  const dateFormatted = `${monthLabel} ${manila.day}, ${manila.year}`;
  const timeFormatted = formatTime12h(now, { includeSeconds: true });
  const dateStamp = `${manila.year}${pad(manila.month)}${pad(manila.day)}`;
  const timeCode = `${pad(manila.hour)}${pad(manila.minute)}${pad(manila.second)}`;
  return {
    printedAt: `${dateFormatted} at ${timeFormatted}`,
    trackingId: `DOC-${formCode.toUpperCase()}-${schoolId || 'SCH'}-${dateStamp}-${timeCode}`,
  };
};

export const logOfficialReportAudit = async (params: {
  reportName: string;
  trackingId: string;
  printedAt: string;
  action: 'VIEW' | 'PRINT' | 'PDF' | 'EXCEL' | 'WORD' | 'CSV' | 'JSON';
  sectionId?: string | number;
}): Promise<void> => {
  try {
    await apiClient.post(API_ROUTES.reports.auditLogs, {
      report_name: params.reportName,
      document_tracking_id: params.trackingId,
      section_id: params.sectionId || undefined,
      action: params.action,
      printed_at: params.printedAt,
      timestamp: getServerNow().toISOString(),
    });
  } catch {
    // Non-blocking when offline
  }
};

export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const saveBlobWithOptionalPicker = async (
  blob: Blob,
  suggestedName: string,
  mimeType: string,
  extension: string,
  description: string
): Promise<void> => {
  if ('showSaveFilePicker' in window) {
    try {
      const picker = (
        window as unknown as {
          showSaveFilePicker: (opts: unknown) => Promise<{
            createWritable: () => Promise<{
              write: (b: Blob) => Promise<void>;
              close: () => Promise<void>;
            }>;
          }>;
        }
      ).showSaveFilePicker;
      const handle = await picker({
        suggestedName,
        types: [{ description, accept: { [mimeType]: [`.${extension}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return;
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') return;
    }
  }
  triggerBlobDownload(blob, suggestedName);
};

/**
 * Resolves canonical DMOS 3-logo URLs (top-left: left_logo fallback school_logo,
 * top-right: right_logo, footer bottom-left: school_logo).
 */
export const resolveDmosLogoUrls = (
  school?: SchoolBrandingMeta | null
): { left: string | null; right: string | null; footer: string | null } => {
  const pick = (...vals: Array<string | null | undefined>): string | null => {
    for (const raw of vals) {
      const resolved = resolveMediaUrl(raw);
      if (resolved && isSafeImageUrl(resolved)) return resolved;
    }
    return null;
  };
  return {
    left: pick(school?.left_logo, school?.school_logo),
    right: pick(school?.right_logo),
    footer: pick(school?.school_logo),
  };
};

/**
 * Converts an image URL (including `/media/...` or CORS URLs) to an offline-safe PNG/JPEG data URI
 * so downloaded .doc and .xls files render crisp logos in MS Word / MS Excel / LibreOffice offline.
 */
const imageUrlToDataUriCache = new Map<string, string>();
const imageUrlInflight = new Map<string, Promise<string>>();

export const clearReportLogoCache = (): void => {
  imageUrlToDataUriCache.clear();
  imageUrlInflight.clear();
};

registerApiCacheClearListener(clearReportLogoCache);

export const imageUrlToDataUri = async (rawSrc: string): Promise<string> => {
  const src = String(rawSrc || '').trim();
  if (!src) return '';
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(src)) {
    return src;
  }
  const cached = imageUrlToDataUriCache.get(src);
  if (cached) return cached;

  const inflight = imageUrlInflight.get(src);
  if (inflight) return inflight;

  const resolved = resolveMediaUrl(src) || src;
  if (!isSafeImageUrl(resolved)) return '';

  const loader = (async (): Promise<string> => {
    // Fast-path SVG data URIs directly into the canvas rasterizer (skips wasted fetch() round-trip)
    if (!resolved.startsWith('data:image/svg+xml')) {
      // Try direct fetch first (fast and preserves PNG transparency cleanly)
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const resp = await fetch(resolved, { mode: 'cors', credentials: 'omit', signal: controller.signal });
        clearTimeout(timer);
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
              imageUrlToDataUriCache.set(src, dataUri);
              return dataUri;
            }
          }
        }
      } catch {
        // Fallback to Image + canvas rasterization
      }
    }

    // Fallback via Image + canvas (handles data:image/svg+xml and cached images)
    return await new Promise<string>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => resolve(''), 2000);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const w = Math.max(1, img.naturalWidth || img.width || 120);
          const h = Math.max(1, img.naturalHeight || img.height || 120);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve('');
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const uri = canvas.toDataURL('image/png');
          canvas.width = 0;
          canvas.height = 0;
          imageUrlToDataUriCache.set(src, uri);
          resolve(uri);
        } catch {
          resolve('');
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve('');
      };
      img.src = resolved;
    });
  })();

  imageUrlInflight.set(src, loader);
  try {
    return await loader;
  } finally {
    imageUrlInflight.delete(src);
  }
};

const svgElementToPngDataUri = async (svgEl: SVGElement): Promise<string> => {
  try {
    const cloned = svgEl.cloneNode(true) as SVGElement;
    if (!cloned.getAttribute('xmlns')) {
      cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }
    const rect = svgEl.getBoundingClientRect();
    const w = Math.max(
      16,
      Math.round(rect.width || Number(cloned.getAttribute('width')) || 128)
    );
    const h = Math.max(
      16,
      Math.round(rect.height || Number(cloned.getAttribute('height')) || 128)
    );
    cloned.setAttribute('width', String(w));
    cloned.setAttribute('height', String(h));
    const serialized = new XMLSerializer().serializeToString(cloned);
    const cacheKey = `svg:${w}x${h}:${serialized}`;
    const cached = imageUrlToDataUriCache.get(cacheKey);
    if (cached) return cached;
    const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
    return await new Promise<string>((resolve) => {
      const img = new Image();
      const timer = setTimeout(() => resolve(''), 2500);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = w * 2;
          canvas.height = h * 2;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve('');
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUri = canvas.toDataURL('image/png');
          canvas.width = 0;
          canvas.height = 0;
          imageUrlToDataUriCache.set(cacheKey, dataUri);
          resolve(dataUri);
        } catch {
          resolve('');
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve('');
      };
      img.src = svgDataUri;
    });
  } catch {
    return '';
  }
};

const resolveSf2SvgMarkFallback = (altText: string): { symbol: string; color: string } => {
  const lower = altText.toLowerCase();
  if (lower.includes('absent')) return { symbol: 'X', color: '#b91c1c' };
  if (lower.includes('cutting')) return { symbol: 'C', color: '#b45309' };
  if (lower.includes('late') || lower.includes('tardy')) return { symbol: 'L', color: '#0369a1' };
  if (lower.includes('excused')) return { symbol: 'E', color: '#047857' };
  return { symbol: 'P', color: '#0f172a' };
};

/**
 * Detects whether a captured canvas slice contains visible non-background ink
 * so completely blank trailing slices are never added as empty PDF pages.
 */
const canvasHasVisibleInk = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bgRgb: [number, number, number]
): boolean => {
  if (width <= 0 || height <= 0) return false;
  try {
    const sampleStepX = Math.max(1, Math.floor(width / 120));
    const sampleStepY = Math.max(1, Math.floor(height / 120));
    const data = ctx.getImageData(0, 0, width, height).data;
    let nonBgCount = 0;
    for (let y = 0; y < height; y += sampleStepY) {
      for (let x = 0; x < width; x += sampleStepX) {
        const idx = (y * width + x) * 4;
        const a = data[idx + 3];
        if (a < 10) continue;
        const dr = Math.abs(data[idx] - bgRgb[0]);
        const dg = Math.abs(data[idx + 1] - bgRgb[1]);
        const db = Math.abs(data[idx + 2] - bgRgb[2]);
        if (dr + dg + db > 24) {
          nonBgCount += 1;
          if (nonBgCount >= 6) return true;
        }
      }
    }
    return false;
  } catch {
    return true;
  }
};

const hexToRgbTuple = (hex?: string): [number, number, number] => {
  const clean = String(hex || '#ffffff').replace('#', '').trim();
  const parseChannel = (chunk: string): number => {
    const v = parseInt(chunk, 16);
    return Number.isNaN(v) ? 255 : v;
  };
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseChannel(clean[0] + clean[0]),
      parseChannel(clean[1] + clean[1]),
      parseChannel(clean[2] + clean[2]),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseChannel(clean.slice(0, 2)),
      parseChannel(clean.slice(2, 4)),
      parseChannel(clean.slice(4, 6)),
    ];
  }
  return [255, 255, 255];
};

const fillPdfPageBackground = (
  doc: { setFillColor: (r: number, g: number, b: number) => void; rect: (x: number, y: number, w: number, h: number, style: string) => void },
  wIn: number,
  hIn: number,
  bgRgb: [number, number, number]
) => {
  if (bgRgb[0] === 255 && bgRgb[1] === 255 && bgRgb[2] === 255) return;
  doc.setFillColor(bgRgb[0], bgRgb[1], bgRgb[2]);
  doc.rect(0, 0, wIn, hIn, 'F');
};

let exportLibsPreloaded = false;

/**
 * Cooperatively yields control back to the browser event loop so loading spinners,
 * progress bars, and Cancel buttons stay at 60 FPS during multi-page exports.
 */
export const yieldToMainFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });

/**
 * Encodes a canvas into JPEG bytes off the synchronous main thread using canvas.toBlob,
 * falling back cleanly to toDataURL if toBlob is unavailable.
 */
const canvasToJpegBytesAsync = async (
  canvas: HTMLCanvasElement,
  quality = 0.94
): Promise<Uint8Array | string> => {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (blob) {
      return new Uint8Array(await blob.arrayBuffer());
    }
  }
  return canvas.toDataURL('image/jpeg', quality);
};

/**
 * Lazily warms heavy export libraries (jsPDF, html2canvas) and the 3 DMOS school seals
 * during browser idle time so the very first Download or Print click reacts instantly.
 */
export const preloadExportDependencies = (school?: SchoolBrandingMeta | null): void => {
  if (typeof window === 'undefined') return;
  const runWarmup = () => {
    if (!exportLibsPreloaded) {
      exportLibsPreloaded = true;
      void import('jspdf').catch(() => {});
      void import('html2canvas').catch(() => {});
    }
    if (school) {
      const urls = resolveDmosLogoUrls(school);
      [urls.left, urls.right, urls.footer].forEach((u) => {
        if (u) void imageUrlToDataUri(u).catch(() => {});
      });
    }
  };
  const win = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(runWarmup, { timeout: 2500 });
  } else {
    setTimeout(runWarmup, 900);
  }
};

const waitForElementImages = async (root: HTMLElement, timeoutMs = 1000): Promise<void> => {
  const imgs = Array.from(root.querySelectorAll('img'));
  if (imgs.length === 0) return;
  const pending = imgs.filter((img) => !(img.complete && img.naturalWidth > 0));
  if (pending.length === 0) return;
  await Promise.race([
    Promise.all(
      pending.map(
        (img) =>
          new Promise<void>((res) => {
            img.addEventListener('load', () => res(), { once: true });
            img.addEventListener('error', () => res(), { once: true });
          })
      )
    ),
    new Promise<void>((res) => setTimeout(res, timeoutMs)),
  ]);
};

/**
 * Generates a crisp, zero-cut, zero-blank-page PDF locally using html2canvas + jsPDF.
 * - Pre-paginated official DepEd / CSC sheets (`.sf1-sheet-page`, `.sf2-sheet-page`, `.sf4-sheet-page`, `.csc-print-page`)
 *   ALWAYS scale cleanly onto 1 uncut page per sheet so statutory forms are never sliced mid-row.
 * - Generic printable packs (`.print-pack-page`) or unpaginated tables that fit within 1.25x target height
 *   fit onto 1 crisp sheet; tall multi-row directories (> 1.25x height) slice cleanly across multiple pages.
 * - Pageless mode exports one seamless continuous sheet sized to content height.
 */
export const exportElementToLocalPdf = async (opts: {
  element: HTMLElement;
  filename: string;
  pageWidthInches: number;
  pageHeightInches: number;
  orientation: PageOrientation;
  pageColor?: string;
  pageless?: boolean;
  marginsInches?: [number, number, number, number];
  usePicker?: boolean;
}): Promise<void> => {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  await waitForElementImages(opts.element);

  const finalName = opts.filename.endsWith('.pdf') ? opts.filename : `${opts.filename}.pdf`;
  const [mTop, mRight, mBottom, mLeft] = opts.marginsInches || [0, 0, 0, 0];
  const pageBg = opts.pageColor || '#ffffff';
  const bgRgb = hexToRgbTuple(pageBg);
  const availW = Math.max(1, opts.pageWidthInches - mLeft - mRight);
  const availH = Math.max(1, opts.pageHeightInches - mTop - mBottom);

  const captureNode = async (node: HTMLElement): Promise<HTMLCanvasElement> => {
    const prevShadow = node.style.boxShadow;
    const prevBorder = node.style.border;
    const prevMarginBottom = node.style.marginBottom;
    const prevRadius = node.style.borderRadius;
    node.style.boxShadow = 'none';
    node.style.border = 'none';
    node.style.marginBottom = '0px';
    node.style.borderRadius = '0px';
    try {
      const captureW = Math.max(node.scrollWidth, node.offsetWidth, 1);
      const captureH = Math.max(node.scrollHeight, node.offsetHeight, 1);
      return await html2canvas(node, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        logging: false,
        width: captureW,
        height: captureH,
        windowWidth: Math.max(captureW, document.documentElement.clientWidth || captureW),
        scrollX: 0,
        scrollY: 0,
        backgroundColor: pageBg,
        ignoreElements: (el) => el.classList?.contains('no-print'),
      });
    } finally {
      node.style.boxShadow = prevShadow;
      node.style.border = prevBorder;
      node.style.marginBottom = prevMarginBottom;
      node.style.borderRadius = prevRadius;
    }
  };

  const addCanvasSlicedToDoc = async (
    doc: InstanceType<typeof jsPDF>,
    canvas: HTMLCanvasElement,
    isFirstPageRef: { added: number },
    forceSinglePage = false,
    maxUniformDrawW?: number
  ) => {
    const pxPerInch = canvas.width / availW;
    const sliceHeightPx = Math.max(100, Math.floor(availH * pxPerInch));

    // Official pre-paginated DepEd/CSC sheets ALWAYS fit cleanly onto 1 uncut page per sheet
    // and share a consistent target width so Page 1, Page 2, ... Page N never render with mismatched table sizes.
    if (forceSinglePage || canvas.height <= sliceHeightPx * 1.25) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx && !canvasHasVisibleInk(ctx, canvas.width, canvas.height, bgRgb)) return;
      if (isFirstPageRef.added > 0) {
        doc.addPage([opts.pageWidthInches, opts.pageHeightInches], opts.orientation);
      }
      fillPdfPageBackground(doc, opts.pageWidthInches, opts.pageHeightInches, bgRgb);
      const targetW =
        typeof maxUniformDrawW === 'number' && maxUniformDrawW > 0
          ? Math.min(availW, maxUniformDrawW)
          : availW;
      const scale = Math.min(targetW / canvas.width, availH / canvas.height);
      const drawW = canvas.width * scale;
      const drawH = canvas.height * scale;
      const offsetX = mLeft + Math.max(0, (availW - drawW) / 2);
      const jpegData = await canvasToJpegBytesAsync(canvas, 0.94);
      doc.addImage(jpegData, 'JPEG', offsetX, mTop, drawW, drawH, undefined, 'FAST');
      isFirstPageRef.added += 1;
      return;
    }

    // Tall multi-row non-statutory sheet -> slice cleanly across readable pages without blocking UI
    let yOffset = 0;
    const sliceCanvas = document.createElement('canvas');
    sliceCanvas.width = canvas.width;
    while (yOffset < canvas.height) {
      const remaining = canvas.height - yOffset;
      if (remaining < 14) break;
      const currentSliceH = Math.min(sliceHeightPx, remaining);
      sliceCanvas.height = currentSliceH;
      const sliceCtx = sliceCanvas.getContext('2d', { willReadFrequently: true });
      if (!sliceCtx) break;
      sliceCtx.fillStyle = pageBg;
      sliceCtx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
      sliceCtx.drawImage(
        canvas,
        0,
        yOffset,
        canvas.width,
        currentSliceH,
        0,
        0,
        canvas.width,
        currentSliceH
      );
      if (canvasHasVisibleInk(sliceCtx, sliceCanvas.width, sliceCanvas.height, bgRgb)) {
        if (isFirstPageRef.added > 0) {
          doc.addPage([opts.pageWidthInches, opts.pageHeightInches], opts.orientation);
        }
        fillPdfPageBackground(doc, opts.pageWidthInches, opts.pageHeightInches, bgRgb);
        const drawHIn = currentSliceH / pxPerInch;
        const sliceJpeg = await canvasToJpegBytesAsync(sliceCanvas, 0.94);
        doc.addImage(
          sliceJpeg,
          'JPEG',
          mLeft,
          mTop,
          availW,
          Math.min(availH, drawHIn),
          undefined,
          'FAST'
        );
        isFirstPageRef.added += 1;
      }
      yOffset += currentSliceH;
      await yieldToMainFrame();
    }
    sliceCanvas.width = 0;
    sliceCanvas.height = 0;
  };

  const officialFixedSelector =
    '.sf1-sheet-page, .sf2-sheet-page, .sf4-sheet-page, .csc-print-page';
  const discreteSelector =
    '[data-print-page="true"], .sf1-sheet-page, .sf2-sheet-page, .sf4-sheet-page, .csc-print-page, .print-pack-page';
  const rawNodes = opts.element.matches(discreteSelector)
    ? [opts.element]
    : Array.from(opts.element.querySelectorAll<HTMLElement>(discreteSelector));
  const pageNodes = rawNodes.filter((el) => el.offsetHeight > 8 && el.offsetWidth > 8);

  let doc: InstanceType<typeof jsPDF>;

  if (opts.pageless) {
    const canvas = await captureNode(opts.element);
    const naturalHIn = canvas.width > 0 ? (canvas.height / canvas.width) * availW : availH;
    const totalPageH = Math.max(opts.pageHeightInches, naturalHIn + mTop + mBottom);
    const orientation: PageOrientation = opts.pageWidthInches >= totalPageH ? 'landscape' : 'portrait';
    doc = new jsPDF({
      unit: 'in',
      orientation,
      format: [opts.pageWidthInches, totalPageH],
      compress: true,
    });
    fillPdfPageBackground(doc, opts.pageWidthInches, totalPageH, bgRgb);
    const imgData = await canvasToJpegBytesAsync(canvas, 0.94);
    doc.addImage(imgData, 'JPEG', mLeft, mTop, availW, naturalHIn, undefined, 'FAST');
    canvas.width = 0;
    canvas.height = 0;
  } else {
    doc = new jsPDF({
      unit: 'in',
      orientation: opts.orientation,
      format: [opts.pageWidthInches, opts.pageHeightInches],
      compress: true,
    });
    const pageTracker = { added: 0 };
    if (pageNodes.length > 0) {
      // Pre-compute a uniform maximum draw width across all official pre-paginated sheets
      // (without holding multiple canvases in RAM) so multi-page SF1/SF2/SF4/DTR exports
      // ALWAYS have identical table width and typography across every page.
      const officialNodes = pageNodes.filter((n) => n.matches(officialFixedSelector));
      let uniformOfficialDrawW = availW;
      if (officialNodes.length > 1) {
        for (const n of officialNodes) {
          const w = Math.max(1, n.scrollWidth, n.offsetWidth);
          const h = Math.max(1, n.scrollHeight, n.offsetHeight);
          const pageDrawW = Math.min(availW, availH * (w / h));
          if (pageDrawW < uniformOfficialDrawW) {
            uniformOfficialDrawW = pageDrawW;
          }
        }
      }

      for (const node of pageNodes) {
        await yieldToMainFrame();
        const canvas = await captureNode(node);
        if (canvas.width <= 2 || canvas.height <= 2) {
          canvas.width = 0;
          canvas.height = 0;
          continue;
        }
        const isFixedOfficialSheet = node.matches(officialFixedSelector);
        await addCanvasSlicedToDoc(
          doc,
          canvas,
          pageTracker,
          isFixedOfficialSheet,
          isFixedOfficialSheet ? uniformOfficialDrawW : undefined
        );
        canvas.width = 0;
        canvas.height = 0;
      }
    } else {
      const fullCanvas = await captureNode(opts.element);
      await addCanvasSlicedToDoc(doc, fullCanvas, pageTracker, false);
      fullCanvas.width = 0;
      fullCanvas.height = 0;
    }
  }

  if (opts.usePicker) {
    const pdfBlob = doc.output('blob');
    await saveBlobWithOptionalPicker(
      pdfBlob,
      finalName,
      'application/pdf',
      'pdf',
      'PDF Document (*.pdf)'
    );
  } else {
    doc.save(finalName);
  }
};

/**
 * Opens a clean hidden iframe print dialog respecting PageSetupConfig paper size,
 * orientation, margins, and paper tint, waiting for all logos/images to decode first.
 */
export const printHtmlWithPageSetup = (opts: {
  title: string;
  bodyHtml: string;
  pageConfig: PageSetupConfig;
  extraCss?: string;
  auditFooter?: AuditStampMeta;
}): void => {
  const paper = PAPER_SIZES[opts.pageConfig.paperSize] || PAPER_SIZES.a4;
  const isLandscape = opts.pageConfig.orientation === 'landscape';
  const widthIn = isLandscape ? paper.height : paper.width;
  const heightIn = isLandscape ? paper.width : paper.height;
  const { top, right, bottom, left } = opts.pageConfig.margins;
  const rawBg = String(opts.pageConfig.pageColor || '').trim();
  const pageBg = /^#[0-9a-fA-F]{3,6}$/.test(rawBg) ? rawBg : '#ffffff';

  const footerHtml = opts.auditFooter
    ? `<div class="print-audit-foot">Document ID: ${escapeHtml(opts.auditFooter.trackingId)} &bull; Printed: ${escapeHtml(opts.auditFooter.printedAt)}</div>`
    : '';

  const resolvedPrintOrigin =
    typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)
      ? window.location.origin
      : typeof window !== 'undefined' && window.location.protocol === 'app:'
        ? resolveBaseUrl().replace(/\/+$/, '')
        : '';
  const baseHrefTag = resolvedPrintOrigin
    ? `<base href="${escapeHtml(resolvedPrintOrigin)}/" />`
    : '';

  const fullHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  ${baseHrefTag}
  <title>${escapeHtml(opts.title)}</title>
  <style>
    @page {
      size: ${widthIn}in ${heightIn}in;
      margin: ${top}in ${right}in ${bottom}in ${left}in;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: ${pageBg};
      color: #000000;
      font-family: Arial, Helvetica, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    * { box-sizing: border-box; }
    .no-print { display: none !important; }
    table { width: 100%; border-collapse: collapse; page-break-inside: auto; }
    thead { display: table-header-group; }
    tr, .qr-card-item, .sig-block, .id-pass-card { break-inside: avoid; page-break-inside: avoid; }
    .print-pack-page, [data-print-page="true"] {
      width: 100% !important;
      min-height: 0 !important;
      padding: 0 !important;
      margin: 0 !important;
      border: none !important;
      box-shadow: none !important;
      background: ${pageBg} !important;
    }
    .print-pack-page:not(:last-child), [data-print-page="true"]:not(:last-child) {
      page-break-after: always;
      break-after: page;
    }
    .print-pack-page:last-child, [data-print-page="true"]:last-child {
      page-break-after: avoid;
      break-after: avoid;
    }
    .print-audit-foot {
      margin-top: 8px;
      font-size: 8.5px;
      color: #475569;
      text-align: right;
      break-inside: avoid;
    }
    ${opts.extraCss || ''}
  </style>
</head>
<body>
  ${opts.bodyHtml}
  ${footerHtml}
</body>
</html>`;

  const openIframePrintFallback = () => {
    const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.src = blobUrl;

    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      URL.revokeObjectURL(blobUrl);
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
      const triggerPrint = () => {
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
        triggerPrint();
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
      ]).finally(triggerPrint);
    };
    document.body.appendChild(iframe);
  };

  if (typeof window !== 'undefined' && window.attendSureDesktop?.printHtml) {
    void Promise.resolve(window.attendSureDesktop.printHtml(fullHtml))
      .then((res) => {
        if (!res?.ok && res?.reason !== 'cancelled') {
          openIframePrintFallback();
        }
      })
      .catch(() => {
        openIframePrintFallback();
      });
    return;
  }

  openIframePrintFallback();
};

const EXCEL_FORMULA_PREFIX_RE = /^[=+\-@\t\r\n|]/;

export const sanitizeOfficeFormulaCell = (val: unknown): string => {
  const raw = String(val ?? '');
  return EXCEL_FORMULA_PREFIX_RE.test(raw.trimStart()) ? `'${raw}` : raw;
};

/**
 * Prepares a DOM clone for offline-safe MS Excel (.xls) or MS Word (.doc) export:
 * - Removes `.no-print`, scripts, and embeds.
 * - Converts `data:image/svg+xml` SF2 marks to readable Excel symbols (`X`/`L`/`C`/`P`) or PNGs in Word.
 * - Rasterizes inline `<svg>` (QR codes) into embedded PNG data URIs.
 * - Inlines all `<img src="...">` school logos/photos into offline-safe base64 data URIs.
 * - Neutralizes Excel formula injection in all `<td>` / `<th>` cells when `mode === 'xls'`.
 */
const prepareCloneForOffice = async (
  element: HTMLElement,
  mode: 'xls' | 'doc'
): Promise<{ html: string; hasTrackingStamp: boolean }> => {
  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, iframe, object, embed, .no-print').forEach((n) => n.remove());

  // 1. Rasterize inline <svg> elements (QR codes, icons) using the live DOM for accurate bounds
  const origSvgs = Array.from(element.querySelectorAll('svg'));
  const cloneSvgs = Array.from(clone.querySelectorAll('svg'));
  for (let i = 0; i < cloneSvgs.length; i += 1) {
    const targetSvg = cloneSvgs[i];
    const sourceSvg = origSvgs[i] || targetSvg;
    const isQrSvg =
      targetSvg.getAttribute('role') === 'img' ||
      Boolean(targetSvg.closest('[data-qr-svg="true"], .qr-box')) ||
      (sourceSvg.getBoundingClientRect().width >= 48 && sourceSvg.getBoundingClientRect().height >= 48);
    if (isQrSvg) {
      const pngUri = await svgElementToPngDataUri(sourceSvg);
      if (pngUri) {
        const img = document.createElement('img');
        const rect = sourceSvg.getBoundingClientRect();
        const w = Math.max(48, Math.round(rect.width || 110));
        const h = Math.max(48, Math.round(rect.height || 110));
        img.src = pngUri;
        img.alt = targetSvg.getAttribute('aria-label') || 'QR Code';
        img.width = w;
        img.height = h;
        img.style.width = `${w}px`;
        img.style.height = `${h}px`;
        img.style.display = 'block';
        targetSvg.replaceWith(img);
        continue;
      }
    }
    // Remove decorative small UI icons in Office exports to avoid broken SVG artifacts
    targetSvg.remove();
  }

  // 2. Convert <img> elements (including SF2 data:image/svg+xml attendance icons and school logos)
  // Lock explicit pixel width/height attributes from the live DOM so Word/Excel never blows up high-res logos!
  const origImgs = Array.from(element.querySelectorAll('img'));
  const imgs = Array.from(clone.querySelectorAll('img'));
  await Promise.all(
    imgs.map(async (img, idx) => {
      const liveImg = origImgs[idx];
      const rawSrc = img.getAttribute('src') || '';
      const alt = img.getAttribute('alt') || '';
      if (rawSrc.startsWith('data:image/svg+xml')) {
        const mark = resolveSf2SvgMarkFallback(alt);
        if (mode === 'xls') {
          const span = document.createElement('span');
          span.textContent = mark.symbol;
          span.style.fontWeight = '700';
          span.style.color = mark.color;
          img.replaceWith(span);
          return;
        }
        const pngUri = await imageUrlToDataUri(rawSrc);
        if (pngUri) {
          img.setAttribute('src', pngUri);
          img.setAttribute('width', '14');
          img.setAttribute('height', '14');
          img.style.width = '14px';
          img.style.height = '14px';
          return;
        }
        const span = document.createElement('span');
        span.textContent = mark.symbol;
        span.style.fontWeight = '700';
        span.style.color = mark.color;
        img.replaceWith(span);
        return;
      }

      if (liveImg) {
        const liveRect = liveImg.getBoundingClientRect();
        const w = Math.round(liveImg.offsetWidth || liveRect.width || 0);
        const h = Math.round(liveImg.offsetHeight || liveRect.height || 0);
        if (w > 4 && h > 4) {
          img.setAttribute('width', String(w));
          img.setAttribute('height', String(h));
          img.style.width = `${w}px`;
          img.style.height = `${h}px`;
        }
      }

      if (rawSrc && !/^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(rawSrc)) {
        const dataUri = await imageUrlToDataUri(rawSrc);
        if (dataUri) {
          img.setAttribute('src', dataUri);
        }
      }
    })
  );

  // 3. Neutralize formula injection for Excel cells
  if (mode === 'xls') {
    clone.querySelectorAll('td, th').forEach((cell) => {
      const text = cell.textContent ?? '';
      const trimmed = text.trimStart();
      if (trimmed && EXCEL_FORMULA_PREFIX_RE.test(trimmed)) {
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        let firstNonEmpty: Text | null = null;
        let node = walker.nextNode();
        while (node) {
          if ((node.textContent || '').trim().length > 0) {
            firstNonEmpty = node as Text;
            break;
          }
          node = walker.nextNode();
        }
        if (firstNonEmpty && firstNonEmpty.textContent) {
          firstNonEmpty.textContent = `'${firstNonEmpty.textContent}`;
        }
      }
    });
  }

  const hasTrackingStamp = /TRACKING ID/i.test(clone.textContent || '');
  return { html: clone.innerHTML, hasTrackingStamp };
};

export const exportElementToExcel = async (
  element: HTMLElement,
  baseFilename: string,
  audit: AuditStampMeta,
  usePicker = false,
  omitStamp = false
): Promise<void> => {
  const { html: safeInnerHtml, hasTrackingStamp } = await prepareCloneForOffice(element, 'xls');
  const wsName = escapeHtml(baseFilename.replace(/[[\]*?/\\:'"]/g, '').slice(0, 31) || 'Report');
  const stampHtml =
    omitStamp || hasTrackingStamp
      ? ''
      : `<br/><p style="font-size:8pt;font-family:Arial,sans-serif;color:#334155;"><strong>DOCUMENT TRACKING ID:</strong> ${escapeHtml(audit.trackingId)} &bull; <strong>PRINTED:</strong> ${escapeHtml(audit.printedAt)}</p>`;
  const html = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>${wsName}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--><style>body{font-family:Calibri,Arial,sans-serif;font-size:10pt;color:#000000;background:#ffffff;}table{border-collapse:collapse;width:100%;}td,th{vertical-align:middle;}</style></head><body>${safeInnerHtml}${stampHtml}</body></html>`;
  const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const name = `${baseFilename}.xls`;
  if (usePicker) {
    await saveBlobWithOptionalPicker(
      blob,
      name,
      'application/vnd.ms-excel',
      'xls',
      'Excel Worksheet (*.xls)'
    );
  } else {
    triggerBlobDownload(blob, name);
  }
};

export const exportElementToWord = async (
  element: HTMLElement,
  baseFilename: string,
  audit: AuditStampMeta,
  usePicker = false,
  landscape = false,
  omitStamp = false
): Promise<void> => {
  const { html: safeInnerHtml, hasTrackingStamp } = await prepareCloneForOffice(element, 'doc');
  const pageDecl = landscape
    ? 'size: 297mm 210mm; mso-page-orientation: landscape; margin: 12mm;'
    : 'size: 210mm 297mm; margin: 14mm;';
  const stampHtml =
    omitStamp || hasTrackingStamp
      ? ''
      : `<br/><p style="font-size:8pt;font-family:Arial,sans-serif;color:#334155;"><strong>DOCUMENT TRACKING ID:</strong> ${escapeHtml(audit.trackingId)} &bull; <strong>PRINTED:</strong> ${escapeHtml(audit.printedAt)}</p>`;
  const html = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><title>${escapeHtml(baseFilename)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]--><style>@page Section1 { ${pageDecl} } div.Section1 { page: Section1; } body{font-family:Arial,Helvetica,sans-serif;font-size:9.5pt;color:#000000;background:#ffffff;}table{border-collapse:collapse;width:100%;}td,th{vertical-align:middle;}</style></head><body><div class="Section1">${safeInnerHtml}${stampHtml}</div></body></html>`;
  const blob = new Blob([html], { type: 'application/msword;charset=utf-8;' });
  const name = `${baseFilename}.doc`;
  if (usePicker) {
    await saveBlobWithOptionalPicker(
      blob,
      name,
      'application/msword',
      'doc',
      'Word Document (*.doc)'
    );
  } else {
    triggerBlobDownload(blob, name);
  }
};

export const exportReportJson = async (
  baseFilename: string,
  audit: AuditStampMeta,
  reportData: unknown,
  usePicker = false
): Promise<void> => {
  const payload = {
    tracking_id: audit.trackingId,
    date_and_time_printed: audit.printedAt,
    report_data: reportData,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' });
  const name = `${baseFilename}.json`;
  if (usePicker) {
    await saveBlobWithOptionalPicker(
      blob,
      name,
      'application/json',
      'json',
      'JSON Document (*.json)'
    );
  } else {
    triggerBlobDownload(blob, name);
  }
};

/**
 * Builds canonical DMOS 3-logo HTML header & footer (with offline-safe embedded base64 logos)
 * for client-side Print, PDF, Excel (.xls), and Word (.doc) exports.
 */
export const buildDmosDocumentHtmlParts = async (opts: {
  school?: SchoolBrandingMeta | null;
  title: string;
  subtitle?: string;
  audit?: AuditStampMeta;
  inlineLogos?: boolean;
}): Promise<{ headerHtml: string; footerHtml: string }> => {
  const meta = opts.school || {};
  const urls = resolveDmosLogoUrls(meta);
  const [leftSrc, rightSrc, footerSrc] = opts.inlineLogos
    ? await Promise.all([
        urls.left ? imageUrlToDataUri(urls.left).then((u) => u || urls.left || '') : Promise.resolve(''),
        urls.right ? imageUrlToDataUri(urls.right).then((u) => u || urls.right || '') : Promise.resolve(''),
        urls.footer ? imageUrlToDataUri(urls.footer).then((u) => u || urls.footer || '') : Promise.resolve(''),
      ])
    : [urls.left || '', urls.right || '', urls.footer || ''];

  const orgLine = [meta.region, meta.division, meta.district]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .map((v) => escapeHtml(v))
    .join(' &bull; ');
  const schoolName = escapeHtml(String(meta.school_name || 'AttendSure School').trim());
  const schoolId = String(meta.school_id || '').trim();
  const sy = String(meta.school_year || meta.academic_year || '').trim();
  const idSy = [
    schoolId ? `School ID: <strong>${escapeHtml(schoolId)}</strong>` : '',
    sy ? `School Year: <strong>${escapeHtml(sy)}</strong>` : '',
  ]
    .filter(Boolean)
    .join(' &nbsp;|&nbsp; ');

  const headerHtml = `
    <table style="width:100%;border-collapse:collapse;border:none;margin-bottom:8px;">
      <tr>
        <td style="width:86px;border:none;vertical-align:middle;text-align:left;padding:2px;">
          ${leftSrc ? `<img src="${escapeHtml(leftSrc)}" alt="DepEd Seal" width="60" height="60" style="width:60px;height:60px;object-fit:contain;display:block;" />` : ''}
        </td>
        <td style="border:none;vertical-align:middle;text-align:center;padding:2px 8px;">
          <div style="font-size:8.5pt;font-weight:700;text-transform:uppercase;color:#1e293b;">Republic of the Philippines</div>
          <div style="font-size:11.5pt;font-weight:800;text-transform:uppercase;color:#004B87;">Department of Education</div>
          ${orgLine ? `<div style="font-size:8pt;color:#334155;">${orgLine}</div>` : ''}
          <div style="font-size:10.5pt;font-weight:800;color:#0f172a;margin-top:2px;">${schoolName}</div>
          ${idSy ? `<div style="font-size:8pt;color:#475569;margin-top:1px;">${idSy}</div>` : ''}
        </td>
        <td style="width:94px;border:none;vertical-align:middle;text-align:right;padding:2px;">
          ${rightSrc ? `<img src="${escapeHtml(rightSrc)}" alt="DepEd Logo" width="84" height="54" style="width:84px;height:54px;object-fit:contain;display:block;margin-left:auto;" />` : ''}
        </td>
      </tr>
    </table>
    <div style="background:#004B87;color:#ffffff;text-align:center;padding:6px 10px;font-size:10.5pt;font-weight:800;text-transform:uppercase;letter-spacing:0.4px;margin-bottom:6px;">
      ${escapeHtml(opts.title)}
    </div>
    ${opts.subtitle ? `<div style="text-align:center;font-size:8.5pt;color:#334155;font-weight:600;margin-bottom:8px;">${escapeHtml(opts.subtitle)}</div>` : ''}
  `;

  const addr = String(meta.address || meta.school_address || '').trim();
  const contact = String(meta.contact_number || meta.school_contact || '').trim();
  const email = String(meta.email || meta.school_email || '').trim();
  const detailLines: string[] = [];
  if (addr) detailLines.push(`<strong>Address:</strong> ${escapeHtml(addr)}`);
  const cBits = [
    contact ? `<strong>Contact No.:</strong> ${escapeHtml(contact)}` : '',
    email ? `<strong>Email:</strong> ${escapeHtml(email)}` : '',
  ].filter(Boolean);
  if (cBits.length) detailLines.push(cBits.join(' &nbsp;|&nbsp; '));

  const stamp = opts.audit
    ? `Document ID: ${escapeHtml(opts.audit.trackingId)} &bull; Printed: ${escapeHtml(opts.audit.printedAt)}`
    : 'AttendSure Official School Export';

  const footerHtml = `
    <table style="width:100%;border-collapse:collapse;border-top:1.5px solid #004B87;margin-top:12px;">
      <tr>
        ${footerSrc ? `<td style="width:42px;border:none;vertical-align:middle;padding:6px 6px 2px 0;"><img src="${escapeHtml(footerSrc)}" alt="School Emblem" width="36" height="36" style="width:36px;height:36px;object-fit:contain;display:block;" /></td>` : ''}
        <td style="border:none;vertical-align:middle;text-align:left;padding:6px 4px 2px 0;font-size:8pt;color:#334155;">
          ${detailLines.length ? detailLines.join('<br/>') : `<strong>${schoolName}</strong>`}
        </td>
        <td style="border:none;vertical-align:middle;text-align:right;padding:6px 0 2px 8px;font-size:7.5pt;color:#64748b;">
          ${stamp}
        </td>
      </tr>
    </table>
  `;

  return { headerHtml, footerHtml };
};

export interface StructuredDocumentExportOptions {
  format: 'pdf' | 'xls' | 'csv' | 'doc' | 'json' | 'print';
  baseFilename: string;
  formCode: string;
  title: string;
  subtitle?: string;
  headers: string[];
  rows: Array<Array<string | number | boolean | null | undefined>>;
  footerRow?: Array<string | number>;
  school?: SchoolBrandingMeta | null;
  jsonPayload?: unknown;
  landscape?: boolean;
  preparedBy?: string;
  preparedTitle?: string;
}

/**
 * Unified 5-format + Print exporter for any structured table/directory/log/pass on Web.
 * Outputs ONLY .pdf, .xls, .csv, .doc, .json (+ direct Print) with consistent DMOS 3-logo branding.
 */
export const exportStructuredDocument = async (
  opts: StructuredDocumentExportOptions
): Promise<void> => {
  const safeBase =
    opts.baseFilename.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'AttendSure_Export';
  const audit = buildAuditStamp(opts.formCode, opts.school?.school_id || undefined);
  const actionMap: Record<StructuredDocumentExportOptions['format'], 'PRINT' | 'PDF' | 'EXCEL' | 'WORD' | 'CSV' | 'JSON'> = {
    print: 'PRINT',
    pdf: 'PDF',
    xls: 'EXCEL',
    csv: 'CSV',
    doc: 'WORD',
    json: 'JSON',
  };
  void logOfficialReportAudit({
    reportName: opts.title.slice(0, 80),
    trackingId: audit.trackingId,
    printedAt: audit.printedAt,
    action: actionMap[opts.format],
  });

  if (opts.format === 'csv') {
    const csvCell = (val: unknown): string => {
      const safe = sanitizeOfficeFormulaCell(val);
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
      opts.headers.map(csvCell).join(','),
      ...opts.rows.map((r) => r.map(csvCell).join(',')),
    ];
    if (opts.footerRow && opts.footerRow.length) {
      lines.push(opts.footerRow.map(csvCell).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    triggerBlobDownload(blob, `${safeBase}.csv`);
    return;
  }

  if (opts.format === 'json') {
    const structuredData =
      opts.jsonPayload !== undefined
        ? opts.jsonPayload
        : {
            title: opts.title,
            subtitle: opts.subtitle || '',
            school: {
              school_id: opts.school?.school_id || '',
              school_name: opts.school?.school_name || '',
              region: opts.school?.region || '',
              division: opts.school?.division || '',
              district: opts.school?.district || '',
            },
            total_records: opts.rows.length,
            columns: opts.headers,
            records: opts.rows.map((r) => {
              const obj: Record<string, unknown> = {};
              opts.headers.forEach((h, i) => {
                obj[h] = r[i] ?? '';
              });
              return obj;
            }),
          };
    await exportReportJson(safeBase, audit, structuredData, false);
    return;
  }

  // Always inline cached base64 logos (including Print) so win.print() triggers instantly with zero network stalls
  const { headerHtml, footerHtml } = await buildDmosDocumentHtmlParts({
    school: opts.school,
    title: opts.title,
    subtitle: opts.subtitle,
    audit,
    inlineLogos: true,
  });

  const isExcel = opts.format === 'xls';
  const cellFmt = (v: unknown) =>
    escapeHtml(isExcel ? sanitizeOfficeFormulaCell(v) : String(v ?? '')).replace(/\n/g, '<br/>');

  const theadHtml = `<thead><tr>${opts.headers
    .map(
      (h) =>
        `<th style="background:#004B87;color:#ffffff;font-weight:700;border:1px solid #94a3b8;padding:5px 6px;font-size:8.5pt;text-align:left;">${cellFmt(h)}</th>`
    )
    .join('')}</tr></thead>`;

  const tbodyRows =
    opts.rows.length > 0
      ? opts.rows
          .map(
            (r, idx) =>
              `<tr style="background:${idx % 2 === 1 ? '#f8fafc' : '#ffffff'};">${opts.headers
                .map(
                  (_, cIdx) =>
                    `<td style="border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;color:#0f172a;">${cellFmt(r[cIdx])}</td>`
                )
                .join('')}</tr>`
          )
          .join('')
      : `<tr><td colspan="${Math.max(1, opts.headers.length)}" style="border:1px solid #cbd5e1;padding:12px;text-align:center;color:#64748b;font-style:italic;">No records matched the selected filters.</td></tr>`;

  const footerRowHtml =
    opts.footerRow && opts.footerRow.length
      ? `<tr>${opts.headers
          .map(
            (_, cIdx) =>
              `<td style="border:1px solid #94a3b8;padding:5px 6px;font-size:8.5pt;font-weight:700;background:#e2e8f0;color:#0f172a;">${cellFmt(opts.footerRow?.[cIdx] ?? '')}</td>`
          )
          .join('')}</tr>`
      : '';

  const sigHtml =
    opts.preparedBy || opts.school?.principal_name
      ? `<table style="width:100%;border-collapse:collapse;border:none;margin-top:18px;">
          <tr>
            <td style="width:48%;border:none;font-size:8pt;color:#475569;padding-bottom:20px;">Prepared by:</td>
            <td style="width:4%;border:none;"></td>
            <td style="width:48%;border:none;font-size:8pt;color:#475569;padding-bottom:20px;">Noted / Approved by:</td>
          </tr>
          <tr>
            <td style="border:none;border-bottom:1px solid #0f172a;text-align:center;font-weight:700;font-size:9pt;text-transform:uppercase;">${escapeHtml(opts.preparedBy || '')}</td>
            <td style="border:none;"></td>
            <td style="border:none;border-bottom:1px solid #0f172a;text-align:center;font-weight:700;font-size:9pt;text-transform:uppercase;">${escapeHtml(opts.school?.principal_name || '')}</td>
          </tr>
          <tr>
            <td style="border:none;text-align:center;font-size:7.8pt;color:#475569;padding-top:2px;">${escapeHtml(opts.preparedTitle || 'Prepared By')}</td>
            <td style="border:none;"></td>
            <td style="border:none;text-align:center;font-size:7.8pt;color:#475569;padding-top:2px;">${escapeHtml(opts.school?.principal_title || 'School Principal')}</td>
          </tr>
        </table>`
      : '';

  const contentHtml = `${headerHtml}<table style="width:100%;border-collapse:collapse;margin-top:6px;">${theadHtml}<tbody>${tbodyRows}${footerRowHtml}</tbody></table>${sigHtml}${footerHtml}`;

  if (opts.format === 'print') {
    printHtmlWithPageSetup({
      title: opts.title,
      bodyHtml: `<div style="background:#ffffff;color:#0f172a;">${contentHtml}</div>`,
      pageConfig: {
        ...DEFAULT_PAGE_SETUP,
        orientation: opts.landscape === false ? 'portrait' : 'landscape',
        paperSize: 'a4',
      },
    });
    return;
  }

  if (opts.format === 'xls') {
    const wsName = escapeHtml(safeBase.replace(/[[\]*?/\\:'"]/g, '').slice(0, 31) || 'Report');
    const xlsDoc = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>${wsName}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--><style>body{font-family:Calibri,Arial,sans-serif;font-size:10pt;color:#000000;background:#ffffff;}table{border-collapse:collapse;}</style></head><body>${contentHtml}</body></html>`;
    triggerBlobDownload(
      new Blob([xlsDoc], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
      `${safeBase}.xls`
    );
    return;
  }

  if (opts.format === 'doc') {
    const isLand = opts.landscape !== false;
    const pageDecl = isLand
      ? 'size: 297mm 210mm; mso-page-orientation: landscape; margin: 12mm;'
      : 'size: 210mm 297mm; margin: 14mm;';
    const wordDoc = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><title>${escapeHtml(opts.title)}</title><!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]--><style>@page Section1 { ${pageDecl} } div.Section1 { page: Section1; } body{font-family:Arial,Helvetica,sans-serif;font-size:9pt;color:#000000;background:#ffffff;}table{border-collapse:collapse;width:100%;}</style></head><body><div class="Section1">${contentHtml}</div></body></html>`;
    triggerBlobDownload(
      new Blob([wordDoc], { type: 'application/msword;charset=utf-8;' }),
      `${safeBase}.doc`
    );
    return;
  }

  // Native Vector PDF via jsPDF — 30x-60x faster than html2canvas DOM rasterization with crisp selectable text
  const { jsPDF } = await import('jspdf');
  const isLand = opts.landscape !== false;
  const pageW = isLand ? 297 : 210; // A4 mm
  const pageH = isLand ? 210 : 297;
  const marginX = 11;
  const marginTop = 10;
  const marginBottom = 16;
  const contentW = pageW - marginX * 2;

  const doc = new jsPDF({
    orientation: isLand ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const meta = opts.school || {};
  const logoUrls = resolveDmosLogoUrls(meta);
  const [leftUri, rightUri, footerUri] = await Promise.all([
    logoUrls.left ? imageUrlToDataUri(logoUrls.left) : Promise.resolve(''),
    logoUrls.right ? imageUrlToDataUri(logoUrls.right) : Promise.resolve(''),
    logoUrls.footer ? imageUrlToDataUri(logoUrls.footer) : Promise.resolve(''),
  ]);

  const tryAddDataUriLogo = (uri: string, x: number, y: number, w: number, h: number) => {
    if (!uri || !uri.startsWith('data:image/')) return;
    const fmt = uri.startsWith('data:image/jpeg') || uri.startsWith('data:image/jpg') ? 'JPEG' : 'PNG';
    try {
      doc.addImage(uri, fmt, x, y, w, h, undefined, 'FAST');
    } catch {
      // Non-blocking fallback if an image format is unsupported
    }
  };

  const orgLine = [meta.region, meta.division, meta.district]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' • ');
  const schoolName = String(meta.school_name || 'AttendSure School').trim();
  const schoolId = String(meta.school_id || '').trim();
  const sy = String(meta.school_year || meta.academic_year || '').trim();
  const idSyLine = [schoolId ? `School ID: ${schoolId}` : '', sy ? `School Year: ${sy}` : '']
    .filter(Boolean)
    .join('  |  ');

  const drawHeader = (): number => {
    let y = marginTop;
    tryAddDataUriLogo(leftUri, marginX, y, 16, 16);
    tryAddDataUriLogo(rightUri, pageW - marginX - 22, y + 1, 22, 14);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text('REPUBLIC OF THE PHILIPPINES', pageW / 2, y + 3.5, { align: 'center' });

    doc.setFontSize(11);
    doc.setTextColor(11, 45, 99);
    doc.text('DEPARTMENT OF EDUCATION', pageW / 2, y + 8, { align: 'center' });

    let subY = y + 11.8;
    if (orgLine) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text(orgLine, pageW / 2, subY, { align: 'center', maxWidth: contentW - 48 });
      subY += 3.6;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(schoolName, pageW / 2, subY, { align: 'center', maxWidth: contentW - 48 });
    subY += 3.5;

    if (idSyLine) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(idSyLine, pageW / 2, subY, { align: 'center' });
      subY += 3.2;
    }

    y = Math.max(y + 18, subY + 1);
    doc.setFillColor(11, 45, 99);
    doc.rect(marginX, y, contentW, 7.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(opts.title.toUpperCase(), pageW / 2, y + 4.9, { align: 'center', maxWidth: contentW - 8 });
    y += 8.6;

    if (opts.subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      doc.text(opts.subtitle, pageW / 2, y + 2.4, { align: 'center', maxWidth: contentW - 4 });
      y += 5.4;
    }
    return y;
  };

  const colCount = Math.max(1, opts.headers.length);
  // Estimate proportional column widths from header + sample row lengths
  const sampleRows = opts.rows.slice(0, 60);
  const rawWeights = opts.headers.map((h, cIdx) => {
    let maxLen = Math.max(6, Math.min(28, String(h || '').length));
    for (const r of sampleRows) {
      const len = String(r[cIdx] ?? '').length;
      if (len > maxLen) maxLen = Math.min(36, len);
    }
    return maxLen;
  });
  const totalWeight = rawWeights.reduce((acc, w) => acc + w, 0) || colCount;
  const colWidths = rawWeights.map((w) => (w / totalWeight) * contentW);

  const fontSize = colCount >= 10 ? 6.8 : colCount >= 7 ? 7.5 : 8.2;
  const lineHeightMm = fontSize * 0.44;
  const cellPadX = 1.6;
  const cellPadY = 1.5;

  const drawTableHeader = (startY: number): number => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fontSize);
    const wrapped = opts.headers.map((h, i) =>
      doc.splitTextToSize(String(h ?? ''), Math.max(6, colWidths[i] - cellPadX * 2)) as string[]
    );
    const maxLines = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = Math.max(6.2, maxLines * lineHeightMm + cellPadY * 2);

    let x = marginX;
    for (let i = 0; i < colCount; i++) {
      doc.setFillColor(11, 45, 99);
      doc.setDrawColor(148, 163, 184);
      doc.rect(x, startY, colWidths[i], rowH, 'FD');
      doc.setTextColor(255, 255, 255);
      doc.text(wrapped[i], x + cellPadX, startY + cellPadY + lineHeightMm * 0.78);
      x += colWidths[i];
    }
    return startY + rowH;
  };

  let curY = drawTableHeader(drawHeader());
  const maxBodyY = pageH - marginBottom;

  const drawRow = (cells: Array<string | number | boolean | null | undefined>, rowIdx: number, isFooter = false) => {
    doc.setFont('helvetica', isFooter ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    const wrapped = opts.headers.map((_, i) =>
      doc.splitTextToSize(String(cells[i] ?? ''), Math.max(6, colWidths[i] - cellPadX * 2)) as string[]
    );
    const maxLines = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = Math.max(5.2, maxLines * lineHeightMm + cellPadY * 2);

    if (curY + rowH > maxBodyY) {
      doc.addPage('a4', isLand ? 'landscape' : 'portrait');
      curY = drawTableHeader(marginTop);
      doc.setFont('helvetica', isFooter ? 'bold' : 'normal');
      doc.setFontSize(fontSize);
    }

    let x = marginX;
    for (let i = 0; i < colCount; i++) {
      if (isFooter) {
        doc.setFillColor(226, 232, 240);
      } else if (rowIdx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
      } else {
        doc.setFillColor(255, 255, 255);
      }
      doc.setDrawColor(203, 213, 225);
      doc.rect(x, curY, colWidths[i], rowH, 'FD');
      doc.setTextColor(15, 23, 42);
      doc.text(wrapped[i], x + cellPadX, curY + cellPadY + lineHeightMm * 0.78);
      x += colWidths[i];
    }
    curY += rowH;
  };

  if (opts.rows.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.setDrawColor(203, 213, 225);
    doc.rect(marginX, curY, contentW, 9, 'D');
    doc.text('No records matched the selected filters.', pageW / 2, curY + 5.8, { align: 'center' });
    curY += 9;
  } else {
    for (let rIdx = 0; rIdx < opts.rows.length; rIdx++) {
      drawRow(opts.rows[rIdx], rIdx, false);
      if (rIdx > 0 && rIdx % 80 === 0) {
        await yieldToMainFrame();
      }
    }
    if (opts.footerRow && opts.footerRow.length) {
      drawRow(opts.footerRow, opts.rows.length, true);
    }
  }

  // Optional Signatory Block
  if (opts.preparedBy || meta.principal_name) {
    if (curY + 22 > maxBodyY) {
      doc.addPage('a4', isLand ? 'landscape' : 'portrait');
      curY = marginTop + 4;
    } else {
      curY += 7;
    }
    const halfW = contentW * 0.44;
    const rightX = marginX + contentW - halfW;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Prepared by:', marginX, curY);
    doc.text('Noted / Approved by:', rightX, curY);
    curY += 9;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(String(opts.preparedBy || '').toUpperCase(), marginX + halfW / 2, curY, { align: 'center' });
    doc.text(String(meta.principal_name || '').toUpperCase(), rightX + halfW / 2, curY, { align: 'center' });
    doc.setDrawColor(15, 23, 42);
    doc.line(marginX, curY + 1.2, marginX + halfW, curY + 1.2);
    doc.line(rightX, curY + 1.2, rightX + halfW, curY + 1.2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(71, 85, 105);
    doc.text(opts.preparedTitle || 'Prepared By', marginX + halfW / 2, curY + 4.5, { align: 'center' });
    doc.text(meta.principal_title || 'School Principal', rightX + halfW / 2, curY + 4.5, { align: 'center' });
  }

  // Stamp DMOS footer + Page X of Y on every page
  const totalPages = doc.getNumberOfPages();
  const addrLine = [
    String(meta.address || meta.school_address || '').trim(),
    String(meta.contact_number || meta.school_contact || '').trim(),
    String(meta.email || meta.school_email || '').trim(),
  ]
    .filter(Boolean)
    .join('  |  ');

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    const fy = pageH - 11.5;
    doc.setDrawColor(11, 45, 99);
    doc.setLineWidth(0.35);
    doc.line(marginX, fy, pageW - marginX, fy);
    let textStartX = marginX;
    if (footerUri) {
      tryAddDataUriLogo(footerUri, marginX, fy + 1.2, 7.5, 7.5);
      textStartX = marginX + 9.5;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(51, 65, 85);
    doc.text(addrLine || schoolName, textStartX, fy + 4.4, { maxWidth: contentW * 0.56 });
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Document ID: ${audit.trackingId}  •  Page ${p} of ${totalPages}`,
      pageW - marginX,
      fy + 4.4,
      { align: 'right' }
    );
  }

  doc.save(`${safeBase}.pdf`);
};

export type DepEdPrintCardVariant = 'red' | 'blue' | 'yellow';

export interface TeacherIdPassPrintInput {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  suffix?: string | null;
  fullName: string;
  employeeId: string;
  position: string;
  department: string;
  contactNumber?: string | null;
  schoolName: string;
  qrDataUri: string;
  photoUrl?: string | null;
  phoneStatus: string;
  variant?: DepEdPrintCardVariant;
  school?: SchoolBrandingMeta | null;
}

const detectPrintDepEdVariant = (position?: string | null): DepEdPrintCardVariant => {
  const pos = String(position || '').toLowerCase();
  if (
    /\b(undersecretary|assistant secretary|regional director|schools division superintendent|\bsds\b|\basesc\b|\busec\b|deped secretary)\b/i.test(
      pos
    )
  ) {
    return 'blue';
  }
  if (/\b(contract|cos|job order|\bjo\b|consultant|volunteer|\blsb\b)\b/i.test(pos)) {
    return 'yellow';
  }
  return 'red';
};

const splitPrintEmployeeName = (
  input: Pick<TeacherIdPassPrintInput, 'firstName' | 'middleName' | 'lastName' | 'suffix' | 'fullName'>
): { lastNameLine: string; firstNameLine: string; initials: string } => {
  const clean = (v?: string | null) => String(v || '').trim();
  const fn = clean(input.firstName);
  const mn = clean(input.middleName);
  const ln = clean(input.lastName);
  const sx = clean(input.suffix);
  const full = clean(input.fullName);

  if (ln && fn) {
    const mid = mn ? `${mn.charAt(0).toUpperCase()}.` : '';
    const lastPart = sx ? `${ln} ${sx}` : ln;
    return {
      lastNameLine: `${lastPart.toUpperCase()},`,
      firstNameLine: `${fn.toUpperCase()}${mid ? ` ${mid}` : ''}`,
      initials: `${fn.charAt(0)}${ln.charAt(0)}`.toUpperCase(),
    };
  }
  if (full.includes(',')) {
    const [leftRaw, rightRaw] = full.split(',', 2);
    const left = leftRaw.trim();
    const right = (rightRaw || '').trim();
    return {
      lastNameLine: `${left.toUpperCase()},`,
      firstNameLine: right.toUpperCase(),
      initials: `${(right || left).charAt(0)}${left.charAt(0)}`.toUpperCase(),
    };
  }
  const tokens = full.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const suffixRe = /^(JR\.?|SR\.?|II|III|IV|V)$/i;
    let suffixToken = '';
    if (tokens.length >= 3 && suffixRe.test(tokens[tokens.length - 1])) {
      suffixToken = tokens.pop() || '';
    }
    const lastToken = tokens.pop() || '';
    const lastPart = suffixToken ? `${lastToken} ${suffixToken}` : lastToken;
    return {
      lastNameLine: `${lastPart.toUpperCase()},`,
      firstNameLine: tokens.join(' ').toUpperCase(),
      initials: `${(tokens[0] || lastToken).charAt(0)}${lastToken.charAt(0)}`.toUpperCase(),
    };
  }
  const fallback = (full || 'EMPLOYEE').toUpperCase();
  return { lastNameLine: fallback, firstNameLine: '', initials: fallback.slice(0, 2) };
};

export const buildTeacherIdPassPrintPayload = (
  input: TeacherIdPassPrintInput
): { title: string; bodyHtml: string; pageConfig: PageSetupConfig; extraCss: string } => {
  const c = DEPED_ID_CARD_COLORS;
  const variant = input.variant || detectPrintDepEdVariant(input.position);
  const vp =
    variant === 'blue'
      ? {
          top: c.blueTop,
          bottom: c.blueBottom,
          flameOuter: c.blueFlameOuter,
          flameInner: c.blueFlameInner,
          text: c.white,
          posText: c.white,
          idPrefix: 'EMPLOYEE NO.',
        }
      : variant === 'yellow'
        ? {
            top: c.yellowTop,
            bottom: c.yellowBottom,
            flameOuter: c.yellowFlameOuter,
            flameInner: c.yellowFlameInner,
            text: c.inkBlack,
            posText: c.yellowPositionInk,
            idPrefix: 'ID NO.',
          }
        : {
            top: c.redTop,
            bottom: c.redBottom,
            flameOuter: c.flameOuter,
            flameInner: c.flameInner,
            text: c.white,
            posText: c.white,
            idPrefix: 'EMPLOYEE NO.',
          };

  const { lastNameLine, firstNameLine, initials } = splitPrintEmployeeName(input);
  const safeLast = escapeHtml(lastNameLine);
  const safeFirst = escapeHtml(firstNameLine);
  const safeInitials = escapeHtml(initials);
  const safeFullName = escapeHtml((input.fullName || 'Employee').trim());
  const safeEmpId = escapeHtml((input.employeeId || '—').trim().toUpperCase());
  const cleanPos = (input.position || 'Teacher').trim();
  const safePosition = escapeHtml(cleanPos);
  const safeSchool = escapeHtml(
    (input.schoolName || input.school?.school_name || 'Authorized School Campus').trim().toUpperCase()
  );
  const rawRegion = String(input.school?.region || '').trim();
  const safeRegion = escapeHtml((rawRegion || 'DEPED REGION').toUpperCase());
  const rawDivision = String(input.school?.division || '').trim();
  const formattedDivision = !rawDivision
    ? 'Schools Division Office'
    : /^division\b/i.test(rawDivision) || /^schools\s+division\b/i.test(rawDivision)
      ? rawDivision
      : `Division of ${rawDivision}`;
  const safeDivision = escapeHtml(formattedDivision);

  const safeAddress = escapeHtml(
    String(input.school?.address || '').trim() || 'DepEd Complex, Meralco Avenue, Pasig City'
  );
  const safeContactWeb = escapeHtml(
    String(input.school?.email || '').trim() ||
      String(input.school?.contact_number || '').trim() ||
      'www.deped.gov.ph'
  );
  const safeSignatory = escapeHtml(
    (String(input.school?.principal_name || '').trim() || 'SCHOOL HEAD / PRINCIPAL').toUpperCase()
  );
  const safeSignatoryTitle = escapeHtml(
    String(input.school?.principal_title || '').trim() || 'Principal / Authorized Signatory'
  );
  const safeEmergency = escapeHtml(
    String(input.contactNumber || '').trim() ||
      String(input.school?.contact_number || '').trim() ||
      '09XX-XXX-XXXX'
  );
  const safeDept = escapeHtml(String(input.department || '').trim());
  const safeSchoolId = escapeHtml(
    String(input.school?.school_id || input.school?.deped_school_id || '').trim()
  );

  const resolvedPhoto = resolveMediaUrl(input.photoUrl);
  const safePhoto = isSafeImageUrl(resolvedPhoto) ? resolvedPhoto : null;
  const rawQrUri = String(input.qrDataUri || '').trim();
  const safeQrUri = /^data:image\/(svg\+xml|png|jpeg|webp)[;,]/i.test(rawQrUri)
    ? escapeHtml(rawQrUri)
    : '';

  const logos = resolveDmosLogoUrls(input.school);
  const sealUrl = logos.left || logos.footer;
  const bottomLogoUrl = logos.right || (logos.footer && logos.footer !== sealUrl ? logos.footer : null);

  const sealHtml = sealUrl
    ? `<img src="${escapeHtml(sealUrl)}" alt="DepEd Seal" class="deped-seal-img" />`
    : `<div class="deped-seal-fallback">DepEd</div>`;

  const bottomLogoHtml = bottomLogoUrl
    ? `<img src="${escapeHtml(bottomLogoUrl)}" alt="DepEd Logo" class="deped-bottom-logo" />`
    : `<div class="deped-wordmark">
         <div class="deped-wordmark-main"><span style="color:${c.depedBlue};">Dep</span><span style="color:${c.depedRed};">ED</span></div>
         <div class="deped-wordmark-sub">DEPARTMENT OF EDUCATION</div>
       </div>`;

  const photoMarkup = safePhoto
    ? `<img src="${escapeHtml(safePhoto)}" alt="${safeFullName}" class="deped-photo-img" />`
    : `<div class="deped-photo-fallback"><div class="deped-photo-circle">${safeInitials}</div><div class="deped-photo-caption">ID PHOTO</div></div>`;

  const posFontPx =
    cleanPos.length <= 14 ? 21 : cleanPos.length <= 20 ? 17.5 : cleanPos.length <= 26 ? 14.5 : 12;
  const lastFontPx = lastNameLine.length <= 12 ? 22 : lastNameLine.length <= 17 ? 18.5 : 15.5;
  const firstFontPx = firstNameLine.length <= 16 ? 16.5 : firstNameLine.length <= 22 ? 14 : 12;
  const empLineText = `${vp.idPrefix} ${safeEmpId}`;
  const empFontPx = empLineText.length <= 24 ? 12.2 : empLineText.length <= 30 ? 10.6 : 9.4;

  const bodyHtml = `
    <div class="print-pack-page" data-print-page="true" style="display:flex;justify-content:center;align-items:flex-start;padding-top:16px;">
      <div class="deped-do31-sheet">
        <div class="deped-side-col">
          <div class="deped-side-label">FRONT</div>
          <div class="deped-id-card">
            <div class="deped-id-top" style="background:linear-gradient(165deg, ${vp.top} 0%, ${vp.bottom} 100%);">
              <svg class="deped-flame-svg" viewBox="0 0 320 334" preserveAspectRatio="none" aria-hidden="true">
                <path d="M 88,0 C 122,48 258,100 286,204 C 304,268 254,316 196,334 L 22,334 C 76,268 186,220 198,142 C 206,86 154,36 112,0 Z" fill="${vp.flameOuter}" opacity="0.72" />
                <path d="M 0,184 C 74,118 176,126 196,76 C 208,46 192,20 172,0 L 224,0 C 266,54 320,104 320,184 L 320,334 L 116,334 C 156,286 210,234 198,176 C 186,118 82,164 0,248 Z" fill="${vp.flameInner}" opacity="0.58" />
                <path d="M 18,46 C 72,72 138,118 128,186 C 118,244 46,282 0,320 L 0,256 C 48,224 92,190 88,146 C 84,104 42,74 18,46 Z" fill="${vp.flameOuter}" opacity="0.46" />
              </svg>
              <div class="deped-pos-strip">
                <span class="deped-pos-text" style="font-size:${posFontPx}px;color:${vp.posText};">${safePosition}</span>
              </div>
              <div class="deped-top-content">
                <div class="deped-seal-wrap">${sealHtml}</div>
                <div class="deped-name-block">
                  <div class="deped-last-name" style="font-size:${lastFontPx}px;color:${vp.text};">${safeLast}</div>
                  ${safeFirst ? `<div class="deped-given-name" style="font-size:${firstFontPx}px;color:${vp.text};">${safeFirst}</div>` : ''}
                </div>
                <div class="deped-school-name" style="color:${vp.text};">${safeSchool}</div>
              </div>
              <div class="deped-emp-no" style="font-size:${empFontPx}px;color:${vp.text};">${empLineText}</div>
            </div>

            <div class="deped-id-bottom">
              <div>
                <div class="deped-region">${safeRegion}</div>
                <div class="deped-division">${safeDivision}</div>
              </div>
              <div class="deped-front-logo-wrap">${bottomLogoHtml}</div>
            </div>

            <div class="deped-photo-box">${photoMarkup}</div>
          </div>
        </div>

        <div class="deped-fold-line"></div>

        <div class="deped-side-col">
          <div class="deped-side-label">BACK</div>
          <div class="deped-id-card deped-back-card">
            <div>
              <div class="back-dept">DEPARTMENT OF EDUCATION</div>
              <div class="back-addr">${safeAddress}</div>
              <div class="back-web">${safeContactWeb}</div>
            </div>

            <div class="back-sig-block">
              <div class="back-sig-line"></div>
              <div class="back-sig-name">${safeSignatory}</div>
              <div class="back-sig-title">(${safeSignatoryTitle})</div>
            </div>

            <div class="back-box">
              <div class="back-box-title">In case of emergency, please contact:</div>
              <div class="back-emergency-num">${safeEmergency}</div>
            </div>

            <div class="back-box back-other-box">
              <div class="back-box-title">Other Information</div>
              <div class="back-qr-box">
                ${safeQrUri ? `<img src="${safeQrUri}" alt="Employee Verification QR Code" />` : ''}
              </div>
              <div class="back-meta">
                <div class="back-meta-id">${empLineText}${safeSchoolId ? ` &middot; SCHOOL ID: ${safeSchoolId}` : ''}</div>
                ${safeDept ? `<div>Dept: ${safeDept}</div>` : ''}
              </div>
            </div>

            <div class="back-emp-sig">
              <div class="back-emp-name">${safeFullName}</div>
              <div class="back-emp-rule"></div>
              <div class="back-emp-caption">Name and Signature of Employee</div>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  const extraCss = `
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; box-sizing: border-box; }
    .deped-do31-sheet { display: flex; align-items: stretch; justify-content: center; gap: 16px; font-family: 'Plus Jakarta Sans', 'Inter', 'Segoe UI', Arial, sans-serif; }
    .deped-side-col { display: flex; flex-direction: column; align-items: center; gap: 5px; }
    .deped-side-label { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; color: ${c.inkSubtle}; text-transform: uppercase; }
    .deped-fold-line { width: 0; border-left: 1px dashed ${c.foldDash}; margin-top: 20px; }
    .deped-id-card { position: relative; width: 320px; height: 512px; border: 1.5px solid ${c.borderDark}; border-radius: 6px; overflow: hidden; background: ${c.white}; text-align: left; }
    .deped-id-top { position: relative; height: 334px; background: linear-gradient(165deg, ${vp.top} 0%, ${vp.bottom} 100%); overflow: hidden; }
    .deped-flame-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .deped-pos-strip { position: absolute; top: 14px; right: 8px; bottom: 34px; width: 34px; display: flex; align-items: center; justify-content: center; z-index: 2; overflow: visible; }
    .deped-pos-text { display: inline-block; width: 280px; text-align: center; transform: rotate(-90deg); transform-origin: center center; color: ${vp.posText}; font-weight: 900; line-height: 1.05; letter-spacing: 0.3px; white-space: nowrap; }
    .deped-top-content { position: relative; z-index: 2; padding: 18px 50px 10px 16px; }
    .deped-seal-wrap { width: 96px; height: 96px; border-radius: 50%; background: ${c.white}; padding: 4px; margin-left: 6px; display: flex; align-items: center; justify-content: center; }
    .deped-seal-img { max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; border-radius: 50%; }
    .deped-seal-fallback { font-size: 16px; font-weight: 900; color: ${c.depedBlue}; }
    .deped-name-block { margin-top: 14px; }
    .deped-last-name { color: ${vp.text}; font-weight: 900; line-height: 1.05; letter-spacing: -0.2px; }
    .deped-given-name { color: ${vp.text}; font-weight: 800; line-height: 1.12; margin-top: 2px; }
    .deped-school-name { margin-top: 10px; color: ${vp.text}; font-weight: 800; font-size: 12.2px; line-height: 1.24; max-width: 234px; }
    .deped-emp-no { position: absolute; left: 16px; right: 16px; bottom: 8px; z-index: 2; color: ${vp.text}; font-family: 'JetBrains Mono', Consolas, monospace; font-weight: 700; letter-spacing: 0.4px; white-space: nowrap; }
    .deped-id-bottom { position: relative; height: 178px; background: ${c.white}; padding: 10px 132px 14px 14px; display: flex; flex-direction: column; justify-content: space-between; }
    .deped-region { color: ${c.inkBlack}; font-weight: 900; font-size: 13.5px; line-height: 1.1; text-transform: uppercase; }
    .deped-division { color: ${c.inkBlack}; font-weight: 800; font-size: 10.8px; line-height: 1.2; margin-top: 2px; }
    .deped-front-logo-wrap { display: flex; align-items: center; justify-content: flex-start; }
    .deped-bottom-logo { max-width: 148px; max-height: 62px; width: auto; height: auto; object-fit: contain; display: block; }
    .deped-wordmark { line-height: 1; }
    .deped-wordmark-main { font-weight: 900; font-size: 28px; letter-spacing: -0.8px; }
    .deped-wordmark-sub { font-size: 7.4px; font-weight: 800; color: ${c.depedBlue}; margin-top: 2px; letter-spacing: 0.35px; }
    .deped-photo-box { position: absolute; right: 10px; bottom: 12px; width: 112px; height: 144px; z-index: 3; border-radius: 8px; overflow: hidden; border: 1.5px solid ${c.qrBorder}; background: ${c.avatarBg}; display: flex; align-items: center; justify-content: center; }
    .deped-photo-img { width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block; }
    .deped-photo-fallback { display: flex; flex-direction: column; align-items: center; gap: 6px; }
    .deped-photo-circle { width: 52px; height: 52px; border-radius: 50%; background: ${c.white}; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 20px; color: ${c.avatarText}; }
    .deped-photo-caption { font-size: 8.2px; font-weight: 700; color: ${c.inkSubtle}; letter-spacing: 0.4px; }
    .deped-back-card { padding: 18px 18px 14px; display: flex; flex-direction: column; justify-content: space-between; text-align: center; color: ${c.inkBlack}; }
    .back-dept { font-weight: 900; font-size: 12.2px; letter-spacing: 0.35px; }
    .back-addr { font-size: 9.2px; font-weight: 600; color: ${c.inkSubtle}; line-height: 1.32; margin-top: 3px; }
    .back-web { font-size: 8.8px; font-weight: 600; color: ${c.inkSubtle}; margin-top: 1px; }
    .back-sig-block { margin-top: 14px; }
    .back-sig-line { width: 76%; height: 18px; margin: 0 auto 3px; border-bottom: 1px solid ${c.boxBorder}; }
    .back-sig-name { font-weight: 900; font-size: 11.5px; letter-spacing: 0.2px; }
    .back-sig-title { font-size: 8.8px; font-weight: 600; color: ${c.inkSubtle}; margin-top: 1px; }
    .back-box { margin-top: 10px; border: 1.2px solid ${c.boxBorder}; border-radius: 3px; padding: 7px 10px; }
    .back-box-title { font-size: 9.2px; font-weight: 800; }
    .back-emergency-num { font-family: 'JetBrains Mono', Consolas, monospace; font-size: 11.2px; font-weight: 800; margin-top: 3px; }
    .back-other-box { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: space-between; padding: 8px 10px 9px; }
    .back-qr-box { width: 112px; height: 112px; padding: 4px; background: ${c.white}; border: 1px solid ${c.qrBorder}; border-radius: 5px; }
    .back-qr-box img { width: 100%; height: 100%; display: block; }
    .back-meta { font-size: 8.1px; line-height: 1.35; color: ${c.inkSubtle}; font-weight: 600; }
    .back-meta-id { font-family: 'JetBrains Mono', Consolas, monospace; font-weight: 700; color: ${c.inkBlack}; }
    .back-emp-sig { margin-top: 12px; }
    .back-emp-name { font-size: 9.5px; font-weight: 800; text-transform: uppercase; min-height: 13px; }
    .back-emp-rule { width: 86%; margin: 2px auto 3px; border-bottom: 1.2px solid ${c.inkBlack}; }
    .back-emp-caption { font-size: 8.6px; font-weight: 700; }
  `;

  return {
    title: `DepEd Employee ID (DO 31, s. 2019) - ${input.fullName || input.employeeId}`,
    bodyHtml,
    pageConfig: {
      ...DEFAULT_PAGE_SETUP,
      layoutMode: 'pages',
      orientation: 'portrait',
      paperSize: 'letter',
      marginPreset: 'narrow',
      margins: { top: 0.5, right: 0.5, bottom: 0.5, left: 0.5 },
      headerRepeat: 'first_page_only',
    },
    extraCss,
  };
};

export interface StudentQrPassPrintInput {
  studentName: string;
  lrn: string;
  sectionLabel: string;
  schoolName: string;
  schoolYear?: string | null;
  qrDataUri: string;
  photoUrl?: string | null;
  statusLabel?: string;
  guardianName?: string | null;
  guardianContact?: string | null;
  studentAddress?: string | null;
  school?: SchoolBrandingMeta | null;
}

export const buildStudentQrPassPrintPayload = (
  input: StudentQrPassPrintInput
): { title: string; bodyHtml: string; pageConfig: PageSetupConfig; extraCss: string } => {
  const c = DEPED_STUDENT_ID_COLORS;
  const cleanName = (input.studentName || 'Student').trim();
  const safeName = escapeHtml(cleanName);
  const safeLrn = escapeHtml((input.lrn || '—').trim());
  const cleanSec = (input.sectionLabel || 'Enrolled Learner').trim().toUpperCase();
  const safeSection = escapeHtml(cleanSec);
  const safeSchool = escapeHtml(
    (input.schoolName || input.school?.school_name || 'Authorized DepEd School').trim()
  );
  const safeRegion = escapeHtml(
    (String(input.school?.region || '').trim() || 'REGION X — NORTHERN MINDANAO').toUpperCase()
  );
  const rawDiv = String(input.school?.division || '').trim();
  const safeDivision = escapeHtml(
    !rawDiv
      ? 'Schools Division Office'
      : /^division\b/i.test(rawDiv) || /^schools\s+division\b/i.test(rawDiv)
        ? rawDiv
        : `Division of ${rawDiv}`
  );
  const safeSchoolAddr = escapeHtml(String(input.school?.address || '').trim());
  const safeSchoolId = escapeHtml(
    String(input.school?.school_id || input.school?.deped_school_id || '').trim()
  );
  const rawSy = String(input.schoolYear || input.school?.academic_year || '').trim();
  const now = new Date();
  const fallbackYr = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  const safeSy = escapeHtml(
    rawSy
      ? /^s\.?\s*y\.?/i.test(rawSy)
        ? rawSy.toUpperCase()
        : `S.Y. ${rawSy}`
      : `S.Y. ${fallbackYr}-${fallbackYr + 1}`
  );

  const safeGuardian = escapeHtml(
    String(input.guardianName || '').trim() || 'Parent / Legal Guardian'
  );
  const safeEmergencyAddr = escapeHtml(
    String(input.studentAddress || '').trim() ||
      String(input.school?.address || '').trim() ||
      'Registered Home Address'
  );
  const safeEmergencyPhone = escapeHtml(
    String(input.guardianContact || '').trim() ||
      String(input.school?.contact_number || '').trim() ||
      '09XX-XXX-XXXX'
  );
  const safePrincipal = escapeHtml(
    String(input.school?.principal_name || '').trim() || 'School Principal'
  );
  const safePrincipalTitle = escapeHtml(
    String(input.school?.principal_title || '').trim() || 'High School Principal'
  );

  const resolvedPhoto = resolveMediaUrl(input.photoUrl);
  const safePhoto = isSafeImageUrl(resolvedPhoto) ? resolvedPhoto : null;
  const rawQrUri = String(input.qrDataUri || '').trim();
  const safeQrUri = /^data:image\/(svg\+xml|png|jpeg|webp)[;,]/i.test(rawQrUri)
    ? escapeHtml(rawQrUri)
    : '';
  const nameTokens = cleanName.split(/\s+/).filter(Boolean);
  const initials = escapeHtml(
    nameTokens.length >= 2
      ? `${nameTokens[0].charAt(0)}${nameTokens[nameTokens.length - 1].charAt(0)}`.toUpperCase()
      : (nameTokens[0] || 'S').slice(0, 2).toUpperCase()
  );

  const logos = resolveDmosLogoUrls(input.school);
  const topSeal = logos.footer || logos.left;
  const bottomLogo = logos.right || (logos.left && logos.left !== topSeal ? logos.left : null);

  const topSealHtml = topSeal
    ? `<img src="${escapeHtml(topSeal)}" alt="School Seal" class="r10-stu-seal-img" />`
    : `<span class="r10-stu-seal-fb">X</span>`;
  const bottomLogoHtml = bottomLogo
    ? `<div class="r10-stu-deped-pill"><img src="${escapeHtml(bottomLogo)}" alt="DepEd Logo" /></div>`
    : `<div class="r10-stu-r10-tag">DEPED REGION X</div>`;
  const photoMarkup = safePhoto
    ? `<img src="${escapeHtml(safePhoto)}" alt="${safeName}" class="r10-stu-photo-img" />`
    : `<div class="r10-stu-photo-fb"><div class="r10-stu-photo-init">${initials}</div><div class="r10-stu-photo-cap">LEARNER PHOTO</div></div>`;

  const namePx = cleanName.length <= 16 ? 21 : cleanName.length <= 23 ? 17.5 : cleanName.length <= 30 ? 15 : 13;
  const secPx = cleanSec.length <= 22 ? 12.2 : 10.5;

  const bodyHtml = `
    <div class="print-pack-page" data-print-page="true" style="display:flex;justify-content:center;align-items:flex-start;padding-top:16px;">
      <div class="r10-stu-sheet">
        <div class="r10-stu-col">
          <div class="r10-stu-lbl">FRONT</div>
          <div class="r10-stu-card">
            <svg class="r10-stu-bg" viewBox="0 0 320 512" preserveAspectRatio="none" aria-hidden="true">
              <rect x="-38" y="148" width="126" height="126" rx="10" transform="rotate(45 25 211)" fill="${c.facetBlue}" opacity="0.34" />
              <rect x="212" y="262" width="136" height="136" rx="10" transform="rotate(45 280 330)" fill="${c.facetSoft}" opacity="0.22" />
              <rect x="36" y="296" width="86" height="86" rx="8" transform="rotate(45 79 339)" fill="${c.facetBlue}" opacity="0.28" />
              <path d="M 0,432 L 156,466 L 320,446 L 320,512 L 0,512 Z" fill="${c.horizonMid}" opacity="0.58" />
              <path d="M 0,456 L 198,482 L 320,466 L 320,512 L 0,512 Z" fill="${c.horizonLight}" opacity="0.45" />
            </svg>
            <div class="r10-stu-tricolor"><div style="flex:2;background:${c.azure};"></div><div style="flex:2;background:${c.gold};"></div><div style="flex:1;background:${c.crimson};"></div></div>
            <div class="r10-stu-head">
              <div class="r10-stu-seal">${topSealHtml}</div>
              <div class="r10-stu-head-txt">
                <div class="r10-stu-rep">Republic of the Philippines</div>
                <div class="r10-stu-deped">Department of Education</div>
                <div class="r10-stu-reg">${safeRegion}</div>
                <div class="r10-stu-div">${safeDivision}</div>
                <div class="r10-stu-sch">${safeSchool}</div>
              </div>
            </div>
            <div class="r10-stu-mid">
              <div class="r10-stu-photo">${photoMarkup}</div>
              <div class="r10-stu-sy-wrap"><span class="r10-stu-sy">${safeSy}</span></div>
            </div>
            <div class="r10-stu-ident">
              <div class="r10-stu-lrn"><span>LRN:</span> ${safeLrn}</div>
              <div class="r10-stu-name" style="font-size:${namePx}px;">${safeName}</div>
              <div class="r10-stu-sec" style="font-size:${secPx}px;">${safeSection}</div>
            </div>
            <div class="r10-stu-foot">
              <div class="r10-stu-foot-left">
                <div class="r10-stu-schid">${safeSchoolId ? `SCHOOL ID: ${safeSchoolId}` : 'OFFICIAL LEARNER ID'}</div>
                ${safeSchoolAddr ? `<div class="r10-stu-addr">${safeSchoolAddr}</div>` : ''}
              </div>
              ${bottomLogoHtml}
            </div>
          </div>
        </div>

        <div class="r10-stu-fold"></div>

        <div class="r10-stu-col">
          <div class="r10-stu-lbl">BACK (ATTENDANCE QR)</div>
          <div class="r10-stu-card">
            <svg class="r10-stu-bg" viewBox="0 0 320 512" preserveAspectRatio="none" aria-hidden="true">
              <path d="M 0,0 L 320,0 L 320,96 L 0,124 Z" fill="${c.horizonMid}" opacity="0.45" />
              <rect x="216" y="322" width="126" height="126" rx="10" transform="rotate(45 279 385)" fill="${c.facetBlue}" opacity="0.28" />
            </svg>
            <div class="r10-stu-tricolor"><div style="flex:2;background:${c.azure};"></div><div style="flex:2;background:${c.gold};"></div><div style="flex:1;background:${c.crimson};"></div></div>
            <div class="r10-stu-back-body">
              <div>
                <div class="r10-stu-em-lbl">In case of emergency, please contact:</div>
                <div class="r10-stu-em-name">${safeGuardian}</div>
                <div class="r10-stu-em-addr">${safeEmergencyAddr}</div>
                <div class="r10-stu-em-phone">${safeEmergencyPhone}</div>
              </div>
              <div class="r10-stu-qr-card">
                ${safeQrUri ? `<img src="${safeQrUri}" alt="Student QR Code" />` : ''}
                <div class="r10-stu-qr-cap">SIGNED ATTENDANCE QR &middot; ${safeLrn}</div>
              </div>
              <div class="r10-stu-terms">
                <div class="r10-stu-terms-title">ID Terms of Use</div>
                <div>&bull; This ID is valid only for the current school year.</div>
                <div>&bull; This ID is non-transferable and must be used only by the student named on the card.</div>
                <div>&bull; This ID must be worn at all times while inside the school premises.</div>
              </div>
              <div class="r10-stu-sig">
                <div class="r10-stu-sig-line"></div>
                <div class="r10-stu-sig-name">${safePrincipal}</div>
                <div class="r10-stu-sig-title">${safePrincipalTitle}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;

  const extraCss = `
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; box-sizing: border-box; }
    .r10-stu-sheet { display: flex; align-items: stretch; justify-content: center; gap: 16px; font-family: 'Plus Jakarta Sans', 'Inter', 'Segoe UI', Arial, sans-serif; }
    .r10-stu-col { display: flex; flex-direction: column; align-items: center; gap: 5px; }
    .r10-stu-lbl { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; color: ${c.inkNavy}; text-transform: uppercase; }
    .r10-stu-fold { width: 0; border-left: 1px dashed ${c.foldDash}; margin-top: 20px; }
    .r10-stu-card { position: relative; width: 320px; height: 512px; border: 1.5px solid ${c.borderOuter}; border-radius: 10px; overflow: hidden; background: linear-gradient(168deg, ${c.navyTop} 0%, ${c.navyMid} 54%, ${c.navyDeep} 100%); color: ${c.white}; display: flex; flex-direction: column; justify-content: space-between; }
    .r10-stu-bg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .r10-stu-tricolor { display: flex; height: 4px; width: 100%; position: relative; z-index: 2; }
    .r10-stu-head { position: relative; z-index: 2; padding: 13px 14px 4px; display: flex; align-items: center; gap: 11px; text-align: left; }
    .r10-stu-seal { width: 66px; height: 66px; border-radius: 50%; background: ${c.white}; border: 2.5px solid ${c.gold}; padding: 4px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .r10-stu-seal-img { max-width: 100%; max-height: 100%; width: auto; height: auto; object-fit: contain; border-radius: 50%; }
    .r10-stu-seal-fb { font-size: 22px; font-weight: 900; color: ${c.inkNavy}; }
    .r10-stu-head-txt { flex: 1; min-width: 0; }
    .r10-stu-rep { font-size: 7.2px; font-weight: 700; letter-spacing: 0.7px; color: ${c.iceMuted}; text-transform: uppercase; }
    .r10-stu-deped { font-size: 11.4px; font-weight: 800; color: ${c.white}; line-height: 1.15; margin-top: 1px; }
    .r10-stu-reg { font-size: 8.2px; font-weight: 800; color: ${c.goldBright}; letter-spacing: 0.25px; margin-top: 2px; }
    .r10-stu-div { font-size: 8.2px; font-weight: 600; color: ${c.iceText}; margin-top: 1px; }
    .r10-stu-sch { font-size: 10.6px; font-weight: 900; color: ${c.white}; line-height: 1.18; margin-top: 3px; text-transform: uppercase; }
    .r10-stu-mid { position: relative; z-index: 2; display: flex; align-items: center; justify-content: center; margin-top: 6px; padding: 0 8px 0 18px; }
    .r10-stu-photo { width: 144px; height: 144px; border-radius: 16px; border: 4px solid ${c.white}; overflow: hidden; background: ${c.avatarBg}; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .r10-stu-photo-img { width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block; }
    .r10-stu-photo-fb { display: flex; flex-direction: column; align-items: center; gap: 4px; }
    .r10-stu-photo-init { width: 60px; height: 60px; border-radius: 50%; background: ${c.white}; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 24px; color: ${c.inkNavy}; }
    .r10-stu-photo-cap { font-size: 8.5px; font-weight: 800; color: ${c.inkNavy}; letter-spacing: 0.5px; }
    .r10-stu-sy-wrap { width: 30px; height: 144px; margin-left: 6px; display: flex; align-items: center; justify-content: center; overflow: visible; flex-shrink: 0; }
    .r10-stu-sy { display: inline-block; width: 152px; text-align: center; transform: rotate(-90deg); transform-origin: center center; color: ${c.white}; font-weight: 900; font-size: 16.5px; letter-spacing: 0.8px; white-space: nowrap; }
    .r10-stu-ident { position: relative; z-index: 2; padding: 8px 16px 6px; text-align: center; }
    .r10-stu-lrn { font-family: 'JetBrains Mono', Consolas, monospace; font-size: 12px; font-weight: 800; letter-spacing: 0.5px; color: ${c.white}; }
    .r10-stu-lrn span { color: ${c.goldBright}; }
    .r10-stu-name { font-weight: 900; color: ${c.white}; line-height: 1.15; margin-top: 5px; }
    .r10-stu-sec { display: inline-block; margin-top: 7px; padding: 3px 14px; border-radius: 999px; border: 1.2px solid ${c.gold}; background: ${c.navyMid}; color: ${c.goldBright}; font-weight: 900; letter-spacing: 0.6px; }
    .r10-stu-foot { position: relative; z-index: 2; padding: 8px 14px 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .r10-stu-foot-left { text-align: left; min-width: 0; }
    .r10-stu-schid { font-size: 7.8px; font-family: 'JetBrains Mono', Consolas, monospace; font-weight: 700; color: ${c.iceText}; }
    .r10-stu-addr { font-size: 7.3px; color: ${c.iceMuted}; margin-top: 1px; max-width: 205px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .r10-stu-deped-pill { background: ${c.white}; border-radius: 5px; padding: 2px 5px; flex-shrink: 0; }
    .r10-stu-deped-pill img { max-width: 66px; max-height: 24px; width: auto; height: auto; object-fit: contain; display: block; }
    .r10-stu-r10-tag { font-size: 9px; font-weight: 900; color: ${c.goldBright}; letter-spacing: 0.4px; flex-shrink: 0; }
    .r10-stu-back-body { position: relative; z-index: 2; flex: 1; padding: 14px 18px; display: flex; flex-direction: column; justify-content: space-between; text-align: center; }
    .r10-stu-em-lbl { font-size: 9.8px; font-weight: 600; color: ${c.iceText}; }
    .r10-stu-em-name { font-size: 15.5px; font-weight: 900; color: ${c.white}; margin-top: 4px; line-height: 1.15; }
    .r10-stu-em-addr { font-size: 8.6px; color: ${c.iceMuted}; margin-top: 3px; }
    .r10-stu-em-phone { font-size: 10.8px; font-family: 'JetBrains Mono', Consolas, monospace; font-weight: 800; color: ${c.goldBright}; margin-top: 3px; }
    .r10-stu-qr-card { margin: 8px auto; padding: 8px 14px 7px; background: ${c.white}; border: 2px solid ${c.gold}; border-radius: 12px; display: inline-flex; flex-direction: column; align-items: center; gap: 4px; }
    .r10-stu-qr-card img { width: 112px; height: 112px; display: block; }
    .r10-stu-qr-cap { font-family: 'JetBrains Mono', Consolas, monospace; font-size: 7.8px; font-weight: 800; color: ${c.inkNavy}; letter-spacing: 0.35px; }
    .r10-stu-terms { text-align: left; padding: 0 4px; font-size: 8.8px; line-height: 1.32; color: ${c.iceText}; display: flex; flex-direction: column; gap: 4px; }
    .r10-stu-terms-title { font-size: 11.5px; font-weight: 900; color: ${c.goldBright}; text-align: center; margin-bottom: 4px; }
    .r10-stu-sig { margin-top: 8px; }
    .r10-stu-sig-line { width: 66%; height: 16px; margin: 0 auto 4px; border-bottom: 1.2px solid ${c.iceMuted}; }
    .r10-stu-sig-name { font-size: 12.2px; font-weight: 900; color: ${c.white}; }
    .r10-stu-sig-title { font-size: 9px; font-weight: 600; color: ${c.iceMuted}; margin-top: 1px; }
  `;

  return {
    title: `DepEd Region X Student ID - ${cleanName || safeLrn}`,
    bodyHtml,
    pageConfig: {
      ...DEFAULT_PAGE_SETUP,
      layoutMode: 'pages',
      orientation: 'portrait',
      paperSize: 'letter',
      marginPreset: 'narrow',
      margins: { top: 0.5, right: 0.5, bottom: 0.5, left: 0.5 },
      headerRepeat: 'first_page_only',
    },
    extraCss,
  };
};
