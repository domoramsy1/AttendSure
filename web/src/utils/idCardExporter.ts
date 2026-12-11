// AttendSure Web - 1080p+ High-Resolution ID Card Image, ZIP & Bulk Print Engine
// File: D:\AttendSure\web\src\utils\idCardExporter.ts

import {
  buildStudentQrPassPrintPayload,
  buildTeacherIdPassPrintPayload,
  imageUrlToDataUri,
  printHtmlWithPageSetup,
  resolveDmosLogoUrls,
  triggerBlobDownload,
  yieldToMainFrame,
  type SchoolBrandingMeta,
  type StudentQrPassPrintInput,
  type TeacherIdPassPrintInput,
} from './reportExporters';
import { DEFAULT_PAGE_SETUP, type PageSetupConfig } from '../types/pageSetup';

let cachedHtml2CanvasPromise: Promise<typeof import('html2canvas')['default']> | null = null;
let cachedJsPdfPromise: Promise<typeof import('jspdf')['jsPDF']> | null = null;
let fontsReadyOncePromise: Promise<void> | null = null;

function getHtml2Canvas() {
  if (!cachedHtml2CanvasPromise) {
    cachedHtml2CanvasPromise = import('html2canvas').then((m) => m.default);
  }
  return cachedHtml2CanvasPromise;
}

function getJsPdf() {
  if (!cachedJsPdfPromise) {
    cachedJsPdfPromise = import('jspdf').then((m) => m.jsPDF);
  }
  return cachedJsPdfPromise;
}

export function preloadIdCardExportEngines(): void {
  void getHtml2Canvas().catch(() => {});
  void getJsPdf().catch(() => {});
}

export function releaseCanvasMemory(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export type IdCardImageFormat = 'png' | 'jpeg' | 'jpg' | 'webp' | 'bmp';
export type IdCardCaptureLayout = 'combined' | 'separate';

export interface IdCardImageFormatOption {
  key: IdCardImageFormat;
  label: string;
  ext: string;
  mime: string;
  detail: string;
}

export const ID_CARD_IMAGE_FORMATS: ReadonlyArray<IdCardImageFormatOption> = [
  {
    key: 'png',
    label: 'PNG Image (1080p+ Lossless)',
    ext: '.png',
    mime: 'image/png',
    detail: 'Lossless sharp edges — best for PVC printing & lamination',
  },
  {
    key: 'jpeg',
    label: 'JPEG Image (1080p+ HD)',
    ext: '.jpeg',
    mime: 'image/jpeg',
    detail: '97% high-quality photo print format',
  },
  {
    key: 'jpg',
    label: 'JPG Image (1080p+ Print Shop)',
    ext: '.jpg',
    mime: 'image/jpeg',
    detail: 'Universal print-shop & ID software .jpg format',
  },
  {
    key: 'webp',
    label: 'WebP Image (1080p+ Compact HD)',
    ext: '.webp',
    mime: 'image/webp',
    detail: 'High-definition lossless-grade web & mobile sharing',
  },
  {
    key: 'bmp',
    label: 'BMP Bitmap (1080p+ Uncompressed)',
    ext: '.bmp',
    mime: 'image/bmp',
    detail: 'Raw 24-bit bitmap for thermal PVC card printers',
  },
];

export function sanitizeIdFilename(raw: string, fallback = 'AttendSure_ID'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

async function waitForImagesInContainer(root: HTMLElement): Promise<void> {
  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const done = () => {
            img.removeEventListener('load', done);
            img.removeEventListener('error', done);
            resolve();
          };
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 4000);
        })
    )
  );
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    if (!fontsReadyOncePromise) {
      fontsReadyOncePromise = document.fonts.ready.then(() => undefined).catch(() => undefined);
    }
    await fontsReadyOncePromise;
  }
}

/**
 * Computes the capture scale needed so every exported ID card is at least 1080p+
 * (minimum 1080px short side and 1920px long side for crisp 300+ DPI PVC card printing).
 */
export function compute1080pCaptureScale(widthPx: number, heightPx: number): number {
  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);
  const shortSide = Math.min(w, h);
  const longSide = Math.max(w, h);
  const needed = Math.max(1080 / shortSide, 1920 / longSide, 3.0);
  return Math.min(5.0, Math.max(2.5, Math.ceil(needed * 100) / 100));
}

export async function captureIdCardCanvas1080p(
  element: HTMLElement,
  backgroundColor = '#ffffff'
): Promise<HTMLCanvasElement> {
  const html2canvas = await getHtml2Canvas();
  await waitForImagesInContainer(element);

  const rect = element.getBoundingClientRect();
  const baseW = rect.width || element.offsetWidth || 320;
  const baseH = rect.height || element.offsetHeight || 512;
  const scale = compute1080pCaptureScale(baseW, baseH);

  const prevShadow = element.style.boxShadow;
  element.style.boxShadow = 'none';
  try {
    return await html2canvas(element, {
      scale,
      useCORS: true,
      allowTaint: false,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      backgroundColor,
      ignoreElements: (el) => el.classList?.contains('no-print'),
    });
  } finally {
    element.style.boxShadow = prevShadow;
  }
}

/**
 * Encodes an HTMLCanvasElement into a spec-compliant uncompressed 24-bit Windows BMP Blob.
 * Uses a fast integer BGR path for opaque pixels and yields periodically on large canvases
 * so the main thread never freezes during 1080p+ bulk exports.
 */
async function encodeCanvasTo24BitBmpAsync(canvas: HTMLCanvasElement): Promise<Blob> {
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for BMP encoding.');
  }
  const imageData = ctx.getImageData(0, 0, width, height).data;
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelArraySize = rowStride * height;
  const fileSize = 54 + pixelArraySize;

  const buffer = new ArrayBuffer(fileSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // BITMAPFILEHEADER (14 bytes)
  view.setUint8(0, 0x42); // 'B'
  view.setUint8(1, 0x4d); // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive = bottom-up DIB
  view.setUint16(26, 1, true); // color planes
  view.setUint16(28, 24, true); // 24-bit RGB
  view.setUint32(30, 0, true); // BI_RGB uncompressed
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 11811, true); // ~300 DPI horizontal pixels/meter
  view.setInt32(42, 11811, true); // ~300 DPI vertical pixels/meter
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  const rowByteWidth = width * 4;
  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * rowByteWidth;
    let dstOffset = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const idx = srcRow + (x << 2);
      const a = imageData[idx + 3];
      if (a === 255) {
        bytes[dstOffset++] = imageData[idx + 2];
        bytes[dstOffset++] = imageData[idx + 1];
        bytes[dstOffset++] = imageData[idx];
      } else if (a === 0) {
        bytes[dstOffset++] = 255;
        bytes[dstOffset++] = 255;
        bytes[dstOffset++] = 255;
      } else {
        const inv = 255 - a;
        bytes[dstOffset++] = (imageData[idx + 2] * a + 255 * inv + 127) >> 8;
        bytes[dstOffset++] = (imageData[idx + 1] * a + 255 * inv + 127) >> 8;
        bytes[dstOffset++] = (imageData[idx] * a + 255 * inv + 127) >> 8;
      }
    }
    if (y > 0 && (y & 511) === 0 && typeof window !== 'undefined') {
      await yieldToMainFrame();
    }
  }

  return new Blob([buffer], { type: 'image/bmp' });
}

/**
 * Converts a rendered 1080p+ canvas into the requested high-quality image Blob.
 */
export async function canvasToIdImageBlob(
  canvas: HTMLCanvasElement,
  format: IdCardImageFormat
): Promise<Blob> {
  if (format === 'bmp') {
    return encodeCanvasTo24BitBmpAsync(canvas);
  }

  const mime =
    format === 'png'
      ? 'image/png'
      : format === 'webp'
        ? 'image/webp'
        : 'image/jpeg';

  // For opaque formats (JPEG/JPG), ensure a pure white backing canvas
  let targetCanvas = canvas;
  let tempFlat: HTMLCanvasElement | null = null;
  if (mime === 'image/jpeg') {
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const fctx = flat.getContext('2d');
    if (fctx) {
      fctx.fillStyle = '#ffffff';
      fctx.fillRect(0, 0, flat.width, flat.height);
      fctx.drawImage(canvas, 0, 0);
      targetCanvas = flat;
      tempFlat = flat;
    }
  }

  const quality = format === 'png' ? undefined : 0.96;
  try {
    return await new Promise<Blob>((resolve, reject) => {
      targetCanvas.toBlob(
        (blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error(`Could not encode ID card image as .${format}.`));
          }
        },
        mime,
        quality
      );
    });
  } finally {
    releaseCanvasMemory(tempFlat);
  }
}

// ============================================================================
// ZERO-DEPENDENCY PKZIP (STORE) ARCHIVE BUILDER FOR BULK 1080p IMAGE EXPORTS
// ============================================================================

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  filename: string;
  data: Uint8Array;
}

/**
 * Builds a standard uncompressed (STORE) PKZIP Blob from named byte arrays.
 * Opens natively in Windows Explorer, macOS, Linux, and PVC card printing software.
 */
export function buildZipBlob(entries: ZipEntryInput[]): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.filename);
    const data = entry.data;
    const checksum = crc32(data);

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhv = new DataView(localHeader.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true); // version needed 2.0
    lhv.setUint16(6, 0x0800, true); // UTF-8 flag
    lhv.setUint16(8, 0, true); // STORE (no compression)
    lhv.setUint16(10, dosTime, true);
    lhv.setUint16(12, dosDate, true);
    lhv.setUint32(14, checksum, true);
    lhv.setUint32(18, data.length, true);
    lhv.setUint32(22, data.length, true);
    lhv.setUint16(26, nameBytes.length, true);
    lhv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    // Central Directory Header (46 bytes + filename)
    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdHeader.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, dosTime, true);
    cdv.setUint16(14, dosDate, true);
    cdv.setUint32(16, checksum, true);
    cdv.setUint32(20, data.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);

    centralParts.push(cdHeader);
    offset += localHeader.length + data.length;
  }

  let cdSize = 0;
  for (const part of centralParts) cdSize += part.length;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  // Zero-copy Blob assembly directly from Uint8Array views (prevents 2x RAM spikes on large ZIP packs)
  const blobParts: BlobPart[] = [
    ...(localParts as unknown as BlobPart[]),
    ...(centralParts as unknown as BlobPart[]),
    eocd as unknown as BlobPart,
  ];

  return new Blob(blobParts, { type: 'application/zip' });
}

/**
 * Exports a single rendered ID card element (Front+Back sheet or separate Front & Back duplex files)
 * in 1080p+ high quality (.png, .jpeg, .jpg, .webp, or .bmp).
 */
export async function exportIdCardElementToImage(opts: {
  element: HTMLElement;
  baseFilename: string;
  format: IdCardImageFormat;
  layout?: IdCardCaptureLayout;
}): Promise<{ width: number; height: number; fileCount: number }> {
  const safeBase = sanitizeIdFilename(opts.baseFilename);
  const layout = opts.layout || 'combined';

  if (layout === 'separate') {
    const frontEl = opts.element.querySelector('[data-id-side="front"]') as HTMLElement | null;
    const backEl = opts.element.querySelector('[data-id-side="back"]') as HTMLElement | null;
    if (frontEl && backEl) {
      const frontCanvas = await captureIdCardCanvas1080p(frontEl);
      const backCanvas = await captureIdCardCanvas1080p(backEl);
      const width = frontCanvas.width;
      const height = frontCanvas.height;
      const [frontBlob, backBlob] = await Promise.all([
        canvasToIdImageBlob(frontCanvas, opts.format),
        canvasToIdImageBlob(backCanvas, opts.format),
      ]);
      releaseCanvasMemory(frontCanvas);
      releaseCanvasMemory(backCanvas);
      const [frontBytes, backBytes] = await Promise.all([
        frontBlob.arrayBuffer().then((b) => new Uint8Array(b)),
        backBlob.arrayBuffer().then((b) => new Uint8Array(b)),
      ]);
      const zipBlob = buildZipBlob([
        { filename: `${safeBase}_FRONT_1080p.${opts.format}`, data: frontBytes },
        { filename: `${safeBase}_BACK_1080p.${opts.format}`, data: backBytes },
      ]);
      triggerBlobDownload(zipBlob, `${safeBase}_PVC_Duplex_1080p_${opts.format.toUpperCase()}.zip`);
      return { width, height, fileCount: 2 };
    }
  }

  const canvas = await captureIdCardCanvas1080p(opts.element);
  const width = canvas.width;
  const height = canvas.height;
  const blob = await canvasToIdImageBlob(canvas, opts.format);
  releaseCanvasMemory(canvas);
  triggerBlobDownload(blob, `${safeBase}_1080p.${opts.format}`);
  return { width, height, fileCount: 1 };
}

/**
 * Captures a single rendered ID card element at 1080p+ and embeds it into a crisp print-ready PDF.
 */
export async function exportIdCardElementTo1080pPdf(opts: {
  element: HTMLElement;
  filename: string;
  pageWidthInches?: number;
  pageHeightInches?: number;
  orientation?: 'portrait' | 'landscape';
  marginsInches?: [number, number, number, number];
}): Promise<void> {
  const [jsPDF, canvas] = await Promise.all([
    getJsPdf(),
    captureIdCardCanvas1080p(opts.element),
  ]);
  const jpegBlob = await canvasToIdImageBlob(canvas, 'jpeg');
  const imgBytes = new Uint8Array(await jpegBlob.arrayBuffer());

  const orientation = opts.orientation || 'portrait';
  const pageW = opts.pageWidthInches || (orientation === 'landscape' ? 11 : 8.5);
  const pageH = opts.pageHeightInches || (orientation === 'landscape' ? 8.5 : 11);
  const [mTop, mRight, mBottom, mLeft] = opts.marginsInches || [0.45, 0.45, 0.45, 0.45];

  const availW = Math.max(1, pageW - mLeft - mRight);
  const availH = Math.max(1, pageH - mTop - mBottom);
  const aspect = canvas.width / Math.max(1, canvas.height);
  releaseCanvasMemory(canvas);

  let renderW = availW;
  let renderH = renderW / aspect;
  if (renderH > availH) {
    renderH = availH;
    renderW = renderH * aspect;
  }

  const x = mLeft + (availW - renderW) / 2;
  const y = mTop;

  const doc = new jsPDF({
    orientation,
    unit: 'in',
    format: [pageW, pageH],
    compress: true,
  });
  doc.addImage(imgBytes, 'JPEG', x, y, renderW, renderH, undefined, 'FAST');
  const finalName = opts.filename.endsWith('.pdf') ? opts.filename : `${opts.filename}.pdf`;
  doc.save(finalName);
}

export interface StreamingBulkIdPdf {
  addCanvas: (canvas: HTMLCanvasElement) => Promise<void>;
  save: (filename: string) => void;
  getCount: () => number;
}

/**
 * Streams 1080p+ ID card canvases directly into a multi-page Letter PDF (2 Front+Back pairs/page)
 * one card at a time and immediately frees canvas memory so 200+ ID exports use constant O(1) RAM.
 */
export async function createStreamingBulkIdPdf(): Promise<StreamingBulkIdPdf> {
  const jsPDF = await getJsPdf();
  const pageW = 8.5;
  const pageH = 11.0;
  const marginX = 0.42;
  const marginY = 0.4;
  const gapY = 0.28;
  const slotsPerPage = 2;
  const slotW = pageW - marginX * 2;
  const slotH = (pageH - marginY * 2 - gapY) / slotsPerPage;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'in',
    format: 'letter',
    compress: true,
  });
  let count = 0;

  return {
    async addCanvas(canvas: HTMLCanvasElement) {
      const slotIdx = count % slotsPerPage;
      if (count > 0 && slotIdx === 0) {
        doc.addPage('letter', 'portrait');
      }
      const aspect = canvas.width / Math.max(1, canvas.height);
      let drawW = slotW;
      let drawH = drawW / aspect;
      if (drawH > slotH) {
        drawH = slotH;
        drawW = drawH * aspect;
      }
      const x = marginX + (slotW - drawW) / 2;
      const y = marginY + slotIdx * (slotH + gapY) + (slotH - drawH) / 2;
      const jpegBlob = await canvasToIdImageBlob(canvas, 'jpeg');
      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      releaseCanvasMemory(canvas);
      doc.addImage(jpegBytes, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');
      count += 1;
    },
    save(filename: string) {
      if (count === 0) return;
      const finalName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
      doc.save(finalName);
    },
    getCount: () => count,
  };
}

/**
 * Adds a batch of 1080p+ rendered ID card canvases into one print-ready multi-page PDF
 * (2 Front+Back ID card pairs per Letter portrait page for clean cutting & laminating).
 */
export async function saveBulkIdCanvasesToPdf(
  canvases: HTMLCanvasElement[],
  filename: string
): Promise<void> {
  if (canvases.length === 0) return;
  const stream = await createStreamingBulkIdPdf();
  for (const canvas of canvases) {
    await stream.addCanvas(canvas);
    await yieldToMainFrame();
  }
  stream.save(filename);
}

async function resolveInlinedSchoolBranding(
  school?: SchoolBrandingMeta | null
): Promise<SchoolBrandingMeta | null | undefined> {
  if (!school) return school;
  const urls = resolveDmosLogoUrls(school);
  const [leftUri, rightUri, footerUri] = await Promise.all([
    urls.left ? imageUrlToDataUri(urls.left).catch(() => '') : Promise.resolve(''),
    urls.right ? imageUrlToDataUri(urls.right).catch(() => '') : Promise.resolve(''),
    urls.footer ? imageUrlToDataUri(urls.footer).catch(() => '') : Promise.resolve(''),
  ]);
  return {
    ...school,
    left_logo: leftUri || school.left_logo,
    right_logo: rightUri || school.right_logo,
    school_logo: footerUri || school.school_logo,
  };
}

/**
 * Prints ALL Student IDs (DepEd Region X Front + Back) cleanly paginated (2 Front+Back pairs per sheet)
 * with pre-inlined cached school seals so the print preview opens without network lag.
 */
export async function printBulkStudentIdCards(
  items: StudentQrPassPrintInput[],
  title = 'Bulk Official DepEd Region X Student ID Cards'
): Promise<void> {
  if (items.length === 0) return;
  const inlinedSchool = await resolveInlinedSchoolBranding(items[0].school);
  const firstPayload = buildStudentQrPassPrintPayload({ ...items[0], school: inlinedSchool });
  const innerSheets = items.map((item) => {
    const built = buildStudentQrPassPrintPayload({ ...item, school: inlinedSchool || item.school });
    return `<div class="bulk-id-pair-wrap">${built.bodyHtml}</div>`;
  });

  const pages: string[] = [];
  for (let i = 0; i < innerSheets.length; i += 2) {
    const chunk = innerSheets.slice(i, i + 2).join('');
    pages.push(`<div class="bulk-id-print-page">${chunk}</div>`);
  }

  const pageConfig: PageSetupConfig = {
    ...DEFAULT_PAGE_SETUP,
    layoutMode: 'pages',
    orientation: 'portrait',
    paperSize: 'letter',
    marginPreset: 'narrow',
    margins: { top: 0.35, right: 0.35, bottom: 0.35, left: 0.35 },
    headerRepeat: 'first_page_only',
  };

  printHtmlWithPageSetup({
    title,
    pageConfig,
    bodyHtml: pages.join(''),
    extraCss: `
      ${firstPayload.extraCss}
      .bulk-id-print-page {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        gap: 14px;
        page-break-after: always;
        break-after: page;
      }
      .bulk-id-print-page:last-child {
        page-break-after: auto;
        break-after: auto;
      }
      .bulk-id-pair-wrap {
        transform: scale(0.88);
        transform-origin: top center;
        margin-bottom: -58px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
    `,
  });
}

/**
 * Prints ALL Employee / Teacher IDs (DepEd Order No. 31, s. 2019 Front + Back) cleanly paginated (2 pairs per sheet)
 * with pre-inlined cached school seals so the print dialog opens immediately.
 */
export async function printBulkTeacherIdCards(
  items: TeacherIdPassPrintInput[],
  title = 'Bulk Official DepEd Employee ID Cards (DO 31, s. 2019)'
): Promise<void> {
  if (items.length === 0) return;
  const inlinedSchool = await resolveInlinedSchoolBranding(items[0].school);
  const firstPayload = buildTeacherIdPassPrintPayload({ ...items[0], school: inlinedSchool });
  const innerSheets = items.map((item) => {
    const built = buildTeacherIdPassPrintPayload({ ...item, school: inlinedSchool || item.school });
    return `<div class="bulk-id-pair-wrap">${built.bodyHtml}</div>`;
  });

  const pages: string[] = [];
  for (let i = 0; i < innerSheets.length; i += 2) {
    const chunk = innerSheets.slice(i, i + 2).join('');
    pages.push(`<div class="bulk-id-print-page">${chunk}</div>`);
  }

  const pageConfig: PageSetupConfig = {
    ...DEFAULT_PAGE_SETUP,
    layoutMode: 'pages',
    orientation: 'portrait',
    paperSize: 'letter',
    marginPreset: 'narrow',
    margins: { top: 0.35, right: 0.35, bottom: 0.35, left: 0.35 },
    headerRepeat: 'first_page_only',
  };

  printHtmlWithPageSetup({
    title,
    pageConfig,
    bodyHtml: pages.join(''),
    extraCss: `
      ${firstPayload.extraCss}
      .bulk-id-print-page {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        gap: 14px;
        page-break-after: always;
        break-after: page;
      }
      .bulk-id-print-page:last-child {
        page-break-after: auto;
        break-after: auto;
      }
      .bulk-id-pair-wrap {
        transform: scale(0.88);
        transform-origin: top center;
        margin-bottom: -58px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
    `,
  });
}
