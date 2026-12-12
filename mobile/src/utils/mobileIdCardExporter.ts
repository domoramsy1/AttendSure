// AttendSure Mobile - 1080p+ High-Quality Single & Bulk ID Card Exporter (.png/.jpeg/.jpg/.webp/.bmp + ZIP + Print)
// File: D:\AttendSure\mobile\src\utils\mobileIdCardExporter.ts

import { Platform } from 'react-native';
import { DEPED_ID_CARD_COLORS, DEPED_STUDENT_ID_COLORS, QR_COLORS } from '../theme/tokens';
import { resolveMediaUrl } from './helpers';
import { getServerBaseUrl } from '../services/configService';
import { ENDPOINTS } from '../api/endpoints';
import {
  downloadMobileAuthenticatedExport,
  escapeHtml,
  exportMobileStructuredDocument,
  fetchMobileSchoolBranding,
  mobileLogoUrlToDataUri,
  printMobileHtml,
  sanitizeFilenameBase,
  triggerWebBlobDownload,
  type MobileSchoolBranding,
} from './mobileExport';
import { buildMobileQrSvgDataUri, generateMobileQrMatrix } from './mobileQrMatrix';
import { detectDepEdIdVariant, type DepEdIdCardVariant } from '../components/common/DepEdTeacherIdCard';

export type MobileIdImageFormat = 'png' | 'jpeg' | 'jpg' | 'webp' | 'bmp';
export type MobileIdCaptureLayout = 'combined' | 'separate';

export interface MobileIdImageFormatMeta {
  key: MobileIdImageFormat;
  label: string;
  ext: string;
  badge: string;
  note: string;
}

export const MOBILE_ID_IMAGE_FORMATS: ReadonlyArray<MobileIdImageFormatMeta> = [
  { key: 'png', label: 'PNG', ext: '.png', badge: '1080p+ Lossless', note: 'Best for crisp PVC printing' },
  { key: 'jpeg', label: 'JPEG', ext: '.jpeg', badge: '1080p+ HD', note: 'High-quality photo print' },
  { key: 'jpg', label: 'JPG', ext: '.jpg', badge: '1080p+ HD', note: 'Universal print shop format' },
  { key: 'webp', label: 'WEBP', ext: '.webp', badge: '1080p+ Compact', note: 'Small file, sharp detail' },
  { key: 'bmp', label: 'BMP', ext: '.bmp', badge: '1080p+ 300 DPI', note: 'Uncompressed PVC thermal print' },
];

export interface MobileStudentIdPayload {
  id?: number;
  lrn: string;
  fullName: string;
  sectionLabel: string;
  photoUrl?: string | null;
  qrValue: string;
  guardianName?: string | null;
  guardianContact?: string | null;
  studentAddress?: string | null;
}

export interface MobileTeacherIdPayload {
  id?: number;
  employeeId: string;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  suffix?: string | null;
  fullName: string;
  position: string;
  department?: string | null;
  contactNumber?: string | null;
  photoUrl?: string | null;
  qrValue: string;
  variant?: DepEdIdCardVariant;
}

const SIDE_W = 1200; // True 1080p+ short side (>= 1080px) at CR80 54x86mm proportion
const SIDE_H = 1920; // True 1080p+ long side (= 1920px)
const COMBINED_PAD = 36;
const COMBINED_GAP = 48;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

const crc32 = (data: Uint8Array): number => {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const encodeAsciiUtf8 = (str: string): Uint8Array => {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return new Uint8Array(out);
};

interface ZipEntry {
  filename: string;
  data: Uint8Array;
}

function buildMobileZipBlob(entries: ZipEntry[]): Blob {
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encodeAsciiUtf8(entry.filename);
    const data = entry.data;
    const sum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localChunks.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralChunks.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  let centralSize = 0;
  for (const c of centralChunks) centralSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  // Zero-copy Blob assembly avoids duplicating 1080p image buffers in RAM
  const blobParts: BlobPart[] = [
    ...(localChunks as unknown as BlobPart[]),
    ...(centralChunks as unknown as BlobPart[]),
    eocd as unknown as BlobPart,
  ];
  return new Blob(blobParts, { type: 'application/zip' });
}

const yieldMobileFrame = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

const releaseMobileCanvas = (canvas: HTMLCanvasElement | null | undefined): void => {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
};

async function encodeCanvasToBmp24Async(canvas: HTMLCanvasElement): Promise<Blob> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not read canvas image data.');
  const w = canvas.width;
  const h = canvas.height;
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const rowStride = Math.ceil((w * 3) / 4) * 4;
  const pixelSize = rowStride * h;
  const buf = new ArrayBuffer(54 + pixelSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  view.setUint8(0, 0x42);
  view.setUint8(1, 0x4d);
  view.setUint32(2, 54 + pixelSize, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, w, true);
  view.setInt32(22, h, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, pixelSize, true);
  view.setInt32(38, 11811, true);
  view.setInt32(42, 11811, true);

  const rowByteWidth = w * 4;
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * rowByteWidth;
    let d = 54 + y * rowStride;
    for (let x = 0; x < w; x++) {
      const s = srcRow + (x << 2);
      const a = rgba[s + 3];
      if (a === 255) {
        bytes[d++] = rgba[s + 2];
        bytes[d++] = rgba[s + 1];
        bytes[d++] = rgba[s];
      } else if (a === 0) {
        bytes[d++] = 255;
        bytes[d++] = 255;
        bytes[d++] = 255;
      } else {
        const inv = 255 - a;
        bytes[d++] = (rgba[s + 2] * a + 255 * inv + 127) >> 8;
        bytes[d++] = (rgba[s + 1] * a + 255 * inv + 127) >> 8;
        bytes[d++] = (rgba[s] * a + 255 * inv + 127) >> 8;
      }
    }
    if (y > 0 && (y & 511) === 0) {
      await yieldMobileFrame();
    }
  }
  return new Blob([buf], { type: 'image/bmp' });
}

function canvasToImageBlob(canvas: HTMLCanvasElement, format: MobileIdImageFormat): Promise<Blob> {
  if (format === 'bmp') return encodeCanvasToBmp24Async(canvas);
  const mime =
    format === 'png'
      ? 'image/png'
      : format === 'webp'
        ? 'image/webp'
        : 'image/jpeg';
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Could not encode .${format} image.`));
      },
      mime,
      format === 'png' ? undefined : 0.96
    );
  });
}

const MAX_CANVAS_IMAGE_CACHE = 64;
const mobileCanvasImageCache = new Map<string, HTMLImageElement>();
const mobileCanvasImageInflight = new Map<string, Promise<HTMLImageElement | null>>();

const loadCanvasImage = (src?: string | null): Promise<HTMLImageElement | null> => {
  if (!src || typeof Image === 'undefined') return Promise.resolve(null);
  const key = src.trim();
  if (!key) return Promise.resolve(null);

  const cached = mobileCanvasImageCache.get(key);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    mobileCanvasImageCache.delete(key);
    mobileCanvasImageCache.set(key, cached);
    return Promise.resolve(cached);
  }

  const inflight = mobileCanvasImageInflight.get(key);
  if (inflight) return inflight;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 2500);
    img.onload = () => {
      clearTimeout(timer);
      if (img.naturalWidth > 0) {
        mobileCanvasImageCache.set(key, img);
        while (mobileCanvasImageCache.size > MAX_CANVAS_IMAGE_CACHE) {
          const oldest = mobileCanvasImageCache.keys().next().value;
          if (!oldest) break;
          mobileCanvasImageCache.delete(oldest);
        }
      }
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = key;
  }).finally(() => {
    mobileCanvasImageInflight.delete(key);
  });

  mobileCanvasImageInflight.set(key, promise);
  return promise;
};

const drawImageCover = (
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  radius = 0
) => {
  const nw = img.naturalWidth || img.width || 1;
  const nh = img.naturalHeight || img.height || 1;
  const scale = Math.max(dw / nw, dh / nh);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (nw - sw) / 2;
  const sy = Math.max(0, (nh - sh) * 0.18);
  ctx.save();
  if (radius > 0) {
    roundedRectPath(ctx, dx, dy, dw, dh, radius);
    ctx.clip();
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  ctx.restore();
};

const drawImageContain = (
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) => {
  const nw = img.naturalWidth || img.width || 1;
  const nh = img.naturalHeight || img.height || 1;
  const scale = Math.min(dw / nw, dh / nh);
  const w = nw * scale;
  const h = nh * scale;
  ctx.drawImage(img, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h);
};

const roundedRectPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
};

const drawQrOnCanvas = (
  ctx: CanvasRenderingContext2D,
  qrValue: string,
  x: number,
  y: number,
  boxSize: number
) => {
  const matrix = generateMobileQrMatrix(qrValue);
  const quiet = 3;
  const total = matrix.length + quiet * 2;
  const cell = boxSize / total;
  ctx.fillStyle = QR_COLORS.background;
  ctx.fillRect(x, y, boxSize, boxSize);
  ctx.fillStyle = QR_COLORS.foreground;
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix.length; c++) {
      if (matrix[r][c]) {
        ctx.fillRect(
          x + (c + quiet) * cell,
          y + (r + quiet) * cell,
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }
};

const drawWrappedCenteredText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  startY: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2
): number => {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  lines.slice(0, maxLines).forEach((ln, idx) => {
    ctx.fillText(ln, centerX, startY + idx * lineHeight, maxWidth);
  });
  return startY + Math.min(lines.length, maxLines) * lineHeight;
};

const formatSchoolYear = (raw?: string | null): string => {
  const cleaned = String(raw || '').trim();
  if (cleaned) return /^s\.?\s*y\.?/i.test(cleaned) ? cleaned.toUpperCase() : `S.Y. ${cleaned}`;
  const now = new Date();
  const yr = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return `S.Y. ${yr}-${yr + 1}`;
};

const formatDivisionText = (division?: string | null): string => {
  const cleaned = String(division || '').trim();
  if (!cleaned) return 'Schools Division Office';
  if (/^(schools\s+)?division\b/i.test(cleaned)) return cleaned;
  return `Division of ${cleaned}`;
};

const splitEmployeeName = (t: MobileTeacherIdPayload): { lastLine: string; givenLine: string } => {
  const fn = String(t.firstName || '').trim();
  const mn = String(t.middleName || '').trim();
  const ln = String(t.lastName || '').trim();
  const sx = String(t.suffix || '').trim();
  if (ln && fn) {
    const mi = mn ? ` ${mn.charAt(0).toUpperCase()}.` : '';
    return {
      lastLine: `${(sx ? `${ln} ${sx}` : ln).toUpperCase()},`,
      givenLine: `${fn.toUpperCase()}${mi}`,
    };
  }
  const parts = String(t.fullName || 'EMPLOYEE').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    return {
      lastLine: `${last.toUpperCase()},`,
      givenLine: parts.slice(0, -1).join(' ').toUpperCase(),
    };
  }
  return { lastLine: String(t.fullName || 'EMPLOYEE').toUpperCase(), givenLine: '' };
};

const renderStudentSideCanvases = async (
  student: MobileStudentIdPayload,
  school: MobileSchoolBranding | null,
  serverBase: string
): Promise<{ front: HTMLCanvasElement; back: HTMLCanvasElement }> => {
  const c = DEPED_STUDENT_ID_COLORS;
  const topSealUrl =
    resolveMediaUrl(school?.school_logo, serverBase) ||
    resolveMediaUrl(school?.left_logo, serverBase);
  const bottomLogoUrl =
    resolveMediaUrl(school?.right_logo, serverBase) ||
    resolveMediaUrl(school?.left_logo, serverBase);
  const photoUrl = resolveMediaUrl(student.photoUrl, serverBase);

  const [sealImg, bottomImg, photoImg] = await Promise.all([
    loadCanvasImage(topSealUrl),
    loadCanvasImage(bottomLogoUrl),
    loadCanvasImage(photoUrl),
  ]);

  const schoolName = String(school?.school_name || 'Authorized DepEd School').trim();
  const region = (String(school?.region || '').trim() || 'REGION X — NORTHERN MINDANAO').toUpperCase();
  const division = formatDivisionText(school?.division);
  const sy = formatSchoolYear(school?.academic_year);

  // FRONT (1200 x 1920)
  const front = document.createElement('canvas');
  front.width = SIDE_W;
  front.height = SIDE_H;
  const f = front.getContext('2d')!;

  const grad = f.createLinearGradient(0, 0, SIDE_W, SIDE_H);
  grad.addColorStop(0, c.navyTop);
  grad.addColorStop(0.55, c.navyMid);
  grad.addColorStop(1, c.navyDeep);
  f.fillStyle = grad;
  f.fillRect(0, 0, SIDE_W, SIDE_H);

  // Philippine tricolor bar
  f.fillStyle = c.azure;
  f.fillRect(0, 0, SIDE_W / 3, 24);
  f.fillStyle = c.gold;
  f.fillRect(SIDE_W / 3, 0, SIDE_W / 3, 24);
  f.fillStyle = c.crimson;
  f.fillRect((SIDE_W / 3) * 2, 0, SIDE_W / 3, 24);

  // Subtle top geometric facets
  f.fillStyle = c.facetBlue;
  f.globalAlpha = 0.28;
  f.beginPath();
  f.moveTo(0, 24);
  f.lineTo(SIDE_W * 0.65, 24);
  f.lineTo(SIDE_W * 0.3, 420);
  f.lineTo(0, 280);
  f.closePath();
  f.fill();
  f.globalAlpha = 1;

  // School Seal
  const sealBox = 190;
  const sealX = (SIDE_W - sealBox) / 2;
  const sealY = 74;
  f.fillStyle = c.white;
  f.beginPath();
  f.arc(SIDE_W / 2, sealY + sealBox / 2, sealBox / 2 + 8, 0, Math.PI * 2);
  f.fill();
  if (sealImg) {
    drawImageContain(f, sealImg, sealX + 8, sealY + 8, sealBox - 16, sealBox - 16);
  } else {
    f.fillStyle = c.navyTop;
    f.font = '800 54px sans-serif';
    f.textAlign = 'center';
    f.fillText('DepEd', SIDE_W / 2, sealY + 114);
  }

  // Header text
  f.textAlign = 'center';
  f.fillStyle = c.iceText;
  f.font = '700 32px sans-serif';
  f.fillText('REPUBLIC OF THE PHILIPPINES • DEPARTMENT OF EDUCATION', SIDE_W / 2, 324, SIDE_W - 80);

  f.fillStyle = c.goldBright;
  f.font = '800 34px sans-serif';
  f.fillText(region, SIDE_W / 2, 372, SIDE_W - 80);

  f.fillStyle = c.white;
  f.font = '900 50px sans-serif';
  const afterSchoolY = drawWrappedCenteredText(f, schoolName.toUpperCase(), SIDE_W / 2, 438, SIDE_W - 96, 56, 2);

  f.fillStyle = c.iceMuted;
  f.font = '600 30px sans-serif';
  f.fillText(division, SIDE_W / 2, afterSchoolY + 14, SIDE_W - 100);

  // Student portrait box + vertical S.Y.
  const photoW = 520;
  const photoH = 560;
  const photoX = (SIDE_W - photoW) / 2;
  const photoY = 580;

  // Vertical S.Y. on left of portrait
  f.save();
  f.translate(photoX - 78, photoY + photoH / 2);
  f.rotate(-Math.PI / 2);
  f.fillStyle = c.goldBright;
  f.font = '900 44px monospace';
  f.textAlign = 'center';
  f.fillText(sy, 0, 14);
  f.restore();

  // Photo card frame
  roundedRectPath(f, photoX - 12, photoY - 12, photoW + 24, photoH + 24, 44);
  f.fillStyle = c.white;
  f.fill();
  f.lineWidth = 6;
  f.strokeStyle = c.gold;
  f.stroke();

  if (photoImg) {
    drawImageCover(f, photoImg, photoX, photoY, photoW, photoH, 34);
  } else {
    roundedRectPath(f, photoX, photoY, photoW, photoH, 34);
    f.fillStyle = c.avatarBg;
    f.fill();
    f.fillStyle = c.navyTop;
    f.font = '900 180px sans-serif';
    f.textAlign = 'center';
    const initials = student.fullName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'S';
    f.fillText(initials, SIDE_W / 2, photoY + photoH / 2 + 60);
  }

  // Student Name
  f.textAlign = 'center';
  f.fillStyle = c.white;
  f.font = '900 66px sans-serif';
  const afterNameY = drawWrappedCenteredText(
    f,
    student.fullName.toUpperCase(),
    SIDE_W / 2,
    1250,
    SIDE_W - 100,
    76,
    2
  );

  // Grade & Section Gold Pill
  const pillW = 860;
  const pillH = 92;
  const pillX = (SIDE_W - pillW) / 2;
  const pillY = Math.max(1370, afterNameY + 18);
  roundedRectPath(f, pillX, pillY, pillW, pillH, 46);
  f.fillStyle = c.gold;
  f.fill();
  f.fillStyle = c.inkNavy;
  f.font = '900 44px sans-serif';
  f.fillText(student.sectionLabel.toUpperCase(), SIDE_W / 2, pillY + 62, pillW - 48);

  // LRN Band
  const lrnY = pillY + 132;
  roundedRectPath(f, 140, lrnY, SIDE_W - 280, 126, 28);
  f.fillStyle = c.white;
  f.fill();
  f.fillStyle = c.navyMid;
  f.font = '800 30px sans-serif';
  f.fillText('LEARNER REFERENCE NUMBER (LRN)', SIDE_W / 2, lrnY + 46);
  f.fillStyle = c.inkNavy;
  f.font = '900 54px monospace';
  f.fillText(student.lrn || '—', SIDE_W / 2, lrnY + 106);

  // Bottom bar
  f.fillStyle = c.gold;
  f.fillRect(0, SIDE_H - 120, SIDE_W, 8);
  f.fillStyle = c.white;
  f.font = '800 34px sans-serif';
  f.fillText('OFFICIAL STUDENT IDENTIFICATION CARD', SIDE_W / 2, SIDE_H - 46);

  // BACK (1200 x 1920)
  const back = document.createElement('canvas');
  back.width = SIDE_W;
  back.height = SIDE_H;
  const b = back.getContext('2d')!;

  b.fillStyle = c.white;
  b.fillRect(0, 0, SIDE_W, SIDE_H);

  // Back top header
  b.fillStyle = c.navyTop;
  b.fillRect(0, 0, SIDE_W, 190);
  b.fillStyle = c.gold;
  b.fillRect(0, 190, SIDE_W, 14);
  b.textAlign = 'center';
  b.fillStyle = c.white;
  b.font = '900 44px sans-serif';
  b.fillText('IN CASE OF EMERGENCY & ATTENDANCE QR', SIDE_W / 2, 86, SIDE_W - 80);
  b.fillStyle = c.iceText;
  b.font = '700 30px sans-serif';
  b.fillText(`${schoolName.toUpperCase()} • ${sy}`, SIDE_W / 2, 146, SIDE_W - 80);

  // Emergency Details Box
  roundedRectPath(b, 80, 250, SIDE_W - 160, 390, 28);
  b.fillStyle = c.avatarBg;
  b.fill();
  b.lineWidth = 4;
  b.strokeStyle = c.qrBorder;
  b.stroke();

  b.textAlign = 'left';
  const rows: Array<[string, string]> = [
    ['PARENT / GUARDIAN:', student.guardianName || 'On file with School Registrar'],
    ['CONTACT NUMBER:', student.guardianContact || 'On file with School Registrar'],
    ['HOME ADDRESS:', student.studentAddress || school?.address || 'On file with School Registrar'],
  ];
  rows.forEach(([lbl, val], idx) => {
    const ry = 315 + idx * 116;
    b.fillStyle = c.navyMid;
    b.font = '800 28px sans-serif';
    b.fillText(lbl, 120, ry);
    b.fillStyle = c.inkNavy;
    b.font = '700 36px sans-serif';
    b.fillText(String(val).slice(0, 44), 120, ry + 48, SIDE_W - 240);
  });

  // Signed Attendance QR
  const qrSize = 560;
  const qrX = (SIDE_W - qrSize) / 2;
  const qrY = 690;
  roundedRectPath(b, qrX - 24, qrY - 24, qrSize + 48, qrSize + 100, 32);
  b.fillStyle = c.white;
  b.fill();
  b.lineWidth = 5;
  b.strokeStyle = c.navyTop;
  b.stroke();

  drawQrOnCanvas(b, student.qrValue || student.lrn, qrX, qrY, qrSize);
  b.textAlign = 'center';
  b.fillStyle = c.navyTop;
  b.font = '800 30px monospace';
  b.fillText(`SIGNED ATTENDSURE QR • LRN ${student.lrn}`, SIDE_W / 2, qrY + qrSize + 48);

  // Terms of Use + Principal Signatory
  b.fillStyle = c.navyMid;
  b.font = '800 30px sans-serif';
  b.fillText('ID TERMS OF USE', SIDE_W / 2, 1445);
  b.fillStyle = c.inkNavy;
  b.font = '500 28px sans-serif';
  b.fillText('This ID is non-transferable and remains property of the school.', SIDE_W / 2, 1495, SIDE_W - 140);
  b.fillText('Present daily for AttendSure classroom QR attendance scanning.', SIDE_W / 2, 1538, SIDE_W - 140);

  // Principal Signature Line
  b.strokeStyle = c.navyTop;
  b.lineWidth = 4;
  b.beginPath();
  b.moveTo(260, 1710);
  b.lineTo(SIDE_W - 260, 1710);
  b.stroke();
  b.fillStyle = c.inkNavy;
  b.font = '900 36px sans-serif';
  b.fillText((school?.principal_name || 'SCHOOL PRINCIPAL').toUpperCase(), SIDE_W / 2, 1762, SIDE_W - 160);
  b.fillStyle = c.navyMid;
  b.font = '700 28px sans-serif';
  b.fillText(school?.principal_title || 'School Head / Principal', SIDE_W / 2, 1806);

  if (bottomImg) {
    drawImageContain(b, bottomImg, SIDE_W - 190, 1690, 120, 120);
  }

  return { front, back };
};

const renderTeacherSideCanvases = async (
  teacher: MobileTeacherIdPayload,
  school: MobileSchoolBranding | null,
  serverBase: string,
  variantOverride?: DepEdIdCardVariant
): Promise<{ front: HTMLCanvasElement; back: HTMLCanvasElement }> => {
  const c = DEPED_ID_CARD_COLORS;
  const variant = variantOverride || teacher.variant || detectDepEdIdVariant(teacher.position);
  const topBg =
    variant === 'blue' ? c.blueTop : variant === 'yellow' ? c.yellowTop : c.redTop;
  const flameOuter =
    variant === 'blue' ? c.blueFlameOuter : variant === 'yellow' ? c.yellowFlameOuter : c.flameOuter;
  const inkOnTop = variant === 'yellow' ? c.inkBlack : c.white;
  const posInk = variant === 'yellow' ? c.yellowPositionInk : c.white;

  const topSealUrl =
    resolveMediaUrl(school?.left_logo, serverBase) ||
    resolveMediaUrl(school?.school_logo, serverBase);
  const depedLogoUrl = resolveMediaUrl(school?.right_logo, serverBase);
  const photoUrl = resolveMediaUrl(teacher.photoUrl, serverBase);

  const [sealImg, depedImg, photoImg] = await Promise.all([
    loadCanvasImage(topSealUrl),
    loadCanvasImage(depedLogoUrl),
    loadCanvasImage(photoUrl),
  ]);

  const schoolName = String(school?.school_name || 'Authorized DepEd School').trim();
  const region = (String(school?.region || '').trim() || 'REGION X').toUpperCase();
  const division = formatDivisionText(school?.division);
  const { lastLine, givenLine } = splitEmployeeName(teacher);

  // FRONT (1200 x 1920 — DepEd Order No. 31, s. 2019)
  const front = document.createElement('canvas');
  front.width = SIDE_W;
  front.height = SIDE_H;
  const f = front.getContext('2d')!;

  f.fillStyle = c.white;
  f.fillRect(0, 0, SIDE_W, SIDE_H);

  // Top 66% Colored Band
  const bandH = Math.round(SIDE_H * 0.665);
  f.fillStyle = topBg;
  f.fillRect(0, 0, SIDE_W, bandH);

  // Flame swoosh accent
  f.fillStyle = flameOuter;
  f.beginPath();
  f.moveTo(240, 0);
  f.bezierCurveTo(640, 320, 920, 620, SIDE_W, 880);
  f.lineTo(SIDE_W, 0);
  f.closePath();
  f.fill();

  // Official DepEd Circular Seal
  const sealR = 148;
  const sealCx = 250;
  const sealCy = 240;
  f.fillStyle = c.white;
  f.beginPath();
  f.arc(sealCx, sealCy, sealR + 10, 0, Math.PI * 2);
  f.fill();
  if (sealImg) {
    drawImageContain(f, sealImg, sealCx - sealR, sealCy - sealR, sealR * 2, sealR * 2);
  } else {
    f.fillStyle = c.depedBlue;
    f.font = '900 62px sans-serif';
    f.textAlign = 'center';
    f.fillText('DepEd', sealCx, sealCy + 22);
  }

  // Vertical Current Position along right margin (pure canvas rotate -90 deg)
  f.save();
  f.translate(SIDE_W - 96, bandH / 2);
  f.rotate(-Math.PI / 2);
  f.fillStyle = posInk;
  f.font = '900 76px sans-serif';
  f.textAlign = 'center';
  f.fillText((teacher.position || 'TEACHER').toUpperCase(), 0, 26, bandH - 120);
  f.restore();

  // Employee Name & School Name (left column)
  f.textAlign = 'left';
  f.fillStyle = inkOnTop;
  f.font = '900 84px sans-serif';
  f.fillText(lastLine, 68, 560, 880);
  if (givenLine) {
    f.font = '800 62px sans-serif';
    f.fillText(givenLine, 68, 646, 880);
  }

  f.font = '800 44px sans-serif';
  const schoolWords = schoolName.toUpperCase().split(/\s+/);
  let sLine1 = '';
  let sLine2 = '';
  for (const w of schoolWords) {
    if (!sLine2 && f.measureText(`${sLine1} ${w}`.trim()).width <= 840) {
      sLine1 = `${sLine1} ${w}`.trim();
    } else {
      sLine2 = `${sLine2} ${w}`.trim();
    }
  }
  f.fillText(sLine1, 68, 760, 860);
  if (sLine2) f.fillText(sLine2, 68, 818, 860);

  // Full-width uncropped EMPLOYEE NO.
  f.font = '900 54px monospace';
  f.fillText(`EMPLOYEE NO. ${teacher.employeeId || '—'}`, 68, bandH - 44, SIDE_W - 136);

  // Bottom White Area: Left Region / Division / DepEd Logo + Right Unstretched Portrait
  f.fillStyle = c.inkBlack;
  f.font = '900 48px sans-serif';
  f.fillText(region, 68, bandH + 92, 540);
  f.font = '800 38px sans-serif';
  f.fillText(division, 68, bandH + 148, 540);

  if (depedImg) {
    drawImageContain(f, depedImg, 68, SIDE_H - 250, 420, 180);
  } else {
    f.fillStyle = c.depedBlue;
    f.font = '900 96px sans-serif';
    f.fillText('Dep', 68, SIDE_H - 120);
    f.fillStyle = c.depedRed;
    f.fillText('ED', 278, SIDE_H - 120);
  }

  // Portrait Frame (Exact proportional cover crop)
  const pW = 470;
  const pH = 580;
  const pX = SIDE_W - pW - 44;
  const pY = SIDE_H - pH - 24;
  if (photoImg) {
    drawImageCover(f, photoImg, pX, pY, pW, pH, 16);
  } else {
    roundedRectPath(f, pX, pY, pW, pH, 16);
    f.fillStyle = c.avatarBg;
    f.fill();
    f.fillStyle = c.avatarText;
    f.font = '900 150px sans-serif';
    f.textAlign = 'center';
    f.fillText((teacher.fullName || 'T').slice(0, 2).toUpperCase(), pX + pW / 2, pY + pH / 2 + 52);
  }

  // BACK (1200 x 1920 — DepEd Order No. 31 Back with Verification QR)
  const back = document.createElement('canvas');
  back.width = SIDE_W;
  back.height = SIDE_H;
  const b = back.getContext('2d')!;

  b.fillStyle = c.white;
  b.fillRect(0, 0, SIDE_W, SIDE_H);
  b.fillStyle = topBg;
  b.fillRect(0, 0, SIDE_W, 130);
  b.textAlign = 'center';
  b.fillStyle = inkOnTop;
  b.font = '900 42px sans-serif';
  b.fillText('OFFICIAL DEPED EMPLOYEE IDENTIFICATION CARD', SIDE_W / 2, 82, SIDE_W - 80);

  // Employee Details
  b.textAlign = 'left';
  b.strokeStyle = c.boxBorder;
  b.lineWidth = 4;
  roundedRectPath(b, 76, 180, SIDE_W - 152, 430, 20);
  b.stroke();

  const backFields: Array<[string, string]> = [
    ['OFFICE / DEPARTMENT:', teacher.department || 'Teaching & Academic'],
    ['POSITION TITLE:', teacher.position || 'Teacher'],
    ['CONTACT NUMBER:', teacher.contactNumber || 'On file with School HR'],
    ['SCHOOL STATION:', schoolName],
  ];
  backFields.forEach(([k, v], idx) => {
    const y = 248 + idx * 96;
    b.fillStyle = c.inkSubtle;
    b.font = '800 26px sans-serif';
    b.fillText(k, 112, y);
    b.fillStyle = c.inkBlack;
    b.font = '700 34px sans-serif';
    b.fillText(String(v).slice(0, 42), 112, y + 40, SIDE_W - 224);
  });

  // Other Information + AttendSure Verification QR
  roundedRectPath(b, 76, 660, SIDE_W - 152, 710, 20);
  b.stroke();
  b.textAlign = 'center';
  b.fillStyle = c.inkBlack;
  b.font = '900 32px sans-serif';
  b.fillText('OTHER INFORMATION & ATTENDSURE VERIFICATION QR', SIDE_W / 2, 718);

  const qrSize = 510;
  drawQrOnCanvas(b, teacher.qrValue || `ATTENDSURE:TEACHER:${teacher.employeeId}`, (SIDE_W - qrSize) / 2, 750, qrSize);
  b.fillStyle = c.inkSubtle;
  b.font = '800 28px monospace';
  b.fillText(`ID NO. ${teacher.employeeId} • PHONE LOCK & CAMPUS GPS`, SIDE_W / 2, 1322);

  // Approving Authority Signature
  b.strokeStyle = c.inkBlack;
  b.lineWidth = 4;
  b.beginPath();
  b.moveTo(220, 1670);
  b.lineTo(SIDE_W - 220, 1670);
  b.stroke();
  b.fillStyle = c.inkBlack;
  b.font = '900 38px sans-serif';
  b.fillText((school?.principal_name || 'APPROVING AUTHORITY').toUpperCase(), SIDE_W / 2, 1726);
  b.fillStyle = c.inkSubtle;
  b.font = '700 28px sans-serif';
  b.fillText(school?.principal_title || 'School Principal / Head of Office', SIDE_W / 2, 1770);

  return { front, back };
};

const combineSideCanvases = (
  front: HTMLCanvasElement,
  back: HTMLCanvasElement
): HTMLCanvasElement => {
  const sheet = document.createElement('canvas');
  sheet.width = SIDE_W * 2 + COMBINED_GAP + COMBINED_PAD * 2;
  sheet.height = SIDE_H + COMBINED_PAD * 2;
  const ctx = sheet.getContext('2d')!;
  ctx.fillStyle = DEPED_ID_CARD_COLORS.white;
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.drawImage(front, COMBINED_PAD, COMBINED_PAD);
  ctx.drawImage(back, COMBINED_PAD + SIDE_W + COMBINED_GAP, COMBINED_PAD);
  return sheet;
};

export interface MobileBulkImageExportOptions {
  format: MobileIdImageFormat;
  layout: MobileIdCaptureLayout;
  school?: MobileSchoolBranding | null;
  variantOverride?: DepEdIdCardVariant;
  onProgress?: (done: number, total: number, label: string) => void;
}

export const exportMobileStudentIdImages1080p = async (
  students: MobileStudentIdPayload[],
  opts: MobileBulkImageExportOptions
): Promise<number> => {
  if (students.length === 0) return 0;
  const school = opts.school || (await fetchMobileSchoolBranding());
  const serverBase = await getServerBaseUrl().catch(() => '');

  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    const validIds = students
      .map((s) => Number(s.id))
      .filter((id) => Number.isFinite(id) && id > 0);
    const baseName =
      students.length === 1
        ? `DepEd_Student_QR_ID_${students[0].fullName}_${students[0].lrn}`
        : `DepEd_Student_QR_IDs_${students.length}`;
    if (validIds.length > 0) {
      await downloadMobileAuthenticatedExport({
        method: 'POST',
        endpoint: ENDPOINTS.REPORT_PRINT_PACK,
        format: 'pdf',
        baseFilename: baseName,
        data: {
          pack_type: 'QR_ID_CARDS',
          scope: 'SELECTED',
          student_ids: validIds,
          export_format: 'pdf',
          action_mode: 'EXPORT',
          download: 1,
        },
      });
    } else {
      await exportMobileStructuredDocument({
        format: 'pdf',
        baseFilename: baseName,
        title: `Student QR ID Cards (${students.length})`,
        subtitle: school?.school_name || 'AttendSure School IDs',
        headers: ['#', 'Student Name', 'LRN', 'Grade & Section', 'QR Value'],
        rows: students.map((s, idx) => [idx + 1, s.fullName, s.lrn, s.sectionLabel, s.qrValue || s.lrn]),
        school,
      });
    }
    return students.length;
  }

  const entries: ZipEntry[] = [];
  for (let i = 0; i < students.length; i++) {
    const st = students[i];
    opts.onProgress?.(i, students.length, `Rendering 1080p ID ${i + 1}/${students.length}: ${st.fullName}`);
    const { front, back } = await renderStudentSideCanvases(st, school, serverBase);
    const base = sanitizeFilenameBase(
      students.length > 1
        ? `${String(i + 1).padStart(3, '0')}_${st.fullName}_${st.lrn}`
        : `DepEd_RegionX_Student_ID_${st.fullName}_${st.lrn}`,
      `Student_ID_${i + 1}`
    );

    if (opts.layout === 'separate') {
      const [fBlob, bBlob] = await Promise.all([
        canvasToImageBlob(front, opts.format),
        canvasToImageBlob(back, opts.format),
      ]);
      releaseMobileCanvas(front);
      releaseMobileCanvas(back);
      if (students.length === 1) {
        triggerWebBlobDownload(fBlob, `${base}_FRONT_1080p.${opts.format}`);
        setTimeout(() => triggerWebBlobDownload(bBlob, `${base}_BACK_1080p.${opts.format}`), 260);
        return 2;
      }
      entries.push(
        { filename: `${base}_FRONT_1080p.${opts.format}`, data: new Uint8Array(await fBlob.arrayBuffer()) },
        { filename: `${base}_BACK_1080p.${opts.format}`, data: new Uint8Array(await bBlob.arrayBuffer()) }
      );
    } else {
      const combined = combineSideCanvases(front, back);
      releaseMobileCanvas(front);
      releaseMobileCanvas(back);
      const blob = await canvasToImageBlob(combined, opts.format);
      releaseMobileCanvas(combined);
      if (students.length === 1) {
        triggerWebBlobDownload(blob, `${base}_1080p.${opts.format}`);
        return 1;
      }
      entries.push({
        filename: `${base}_1080p.${opts.format}`,
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    await yieldMobileFrame();
  }

  opts.onProgress?.(students.length, students.length, 'Packaging 1080p ZIP archive...');
  const zipBlob = buildMobileZipBlob(entries);
  const schoolSlug = sanitizeFilenameBase(school?.school_name || 'AttendSure', 'AttendSure');
  const layoutTag = opts.layout === 'separate' ? 'PVC_Duplex' : 'FrontBack';
  triggerWebBlobDownload(
    zipBlob,
    `DepEd_RegionX_Student_IDs_${schoolSlug}_${layoutTag}_1080p_${opts.format.toUpperCase()}.zip`
  );
  return entries.length;
};

export const exportMobileTeacherIdImages1080p = async (
  teachers: MobileTeacherIdPayload[],
  opts: MobileBulkImageExportOptions
): Promise<number> => {
  if (teachers.length === 0) return 0;
  const school = opts.school || (await fetchMobileSchoolBranding());
  const serverBase = await getServerBaseUrl().catch(() => '');

  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    const baseName =
      teachers.length === 1
        ? `DepEd_Employee_ID_${teachers[0].fullName}_${teachers[0].employeeId}`
        : `DepEd_Employee_IDs_${teachers.length}`;
    await exportMobileStructuredDocument({
      format: 'pdf',
      baseFilename: baseName,
      title: `DepEd Employee ID Cards (${teachers.length})`,
      subtitle: school?.school_name || 'AttendSure Teacher IDs',
      headers: ['#', 'Teacher Name', 'Employee ID', 'Position', 'Department', 'QR Code'],
      rows: teachers.map((t, idx) => [
        idx + 1,
        t.fullName,
        t.employeeId,
        t.position,
        t.department || '—',
        t.qrValue,
      ]),
      school,
    });
    return teachers.length;
  }

  const entries: ZipEntry[] = [];
  for (let i = 0; i < teachers.length; i++) {
    const t = teachers[i];
    opts.onProgress?.(i, teachers.length, `Rendering 1080p ID ${i + 1}/${teachers.length}: ${t.fullName}`);
    const { front, back } = await renderTeacherSideCanvases(t, school, serverBase, opts.variantOverride);
    const base = sanitizeFilenameBase(
      teachers.length > 1
        ? `${String(i + 1).padStart(3, '0')}_${t.fullName}_${t.employeeId}`
        : `DepEd_DO31_Employee_ID_${t.fullName}_${t.employeeId}`,
      `Employee_ID_${i + 1}`
    );

    if (opts.layout === 'separate') {
      const [fBlob, bBlob] = await Promise.all([
        canvasToImageBlob(front, opts.format),
        canvasToImageBlob(back, opts.format),
      ]);
      releaseMobileCanvas(front);
      releaseMobileCanvas(back);
      if (teachers.length === 1) {
        triggerWebBlobDownload(fBlob, `${base}_FRONT_1080p.${opts.format}`);
        setTimeout(() => triggerWebBlobDownload(bBlob, `${base}_BACK_1080p.${opts.format}`), 260);
        return 2;
      }
      entries.push(
        { filename: `${base}_FRONT_1080p.${opts.format}`, data: new Uint8Array(await fBlob.arrayBuffer()) },
        { filename: `${base}_BACK_1080p.${opts.format}`, data: new Uint8Array(await bBlob.arrayBuffer()) }
      );
    } else {
      const combined = combineSideCanvases(front, back);
      releaseMobileCanvas(front);
      releaseMobileCanvas(back);
      const blob = await canvasToImageBlob(combined, opts.format);
      releaseMobileCanvas(combined);
      if (teachers.length === 1) {
        triggerWebBlobDownload(blob, `${base}_1080p.${opts.format}`);
        return 1;
      }
      entries.push({
        filename: `${base}_1080p.${opts.format}`,
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    await yieldMobileFrame();
  }

  opts.onProgress?.(teachers.length, teachers.length, 'Packaging 1080p ZIP archive...');
  const zipBlob = buildMobileZipBlob(entries);
  const schoolSlug = sanitizeFilenameBase(school?.school_name || 'AttendSure', 'AttendSure');
  const layoutTag = opts.layout === 'separate' ? 'PVC_Duplex' : 'FrontBack';
  triggerWebBlobDownload(
    zipBlob,
    `DepEd_DO31_Employee_IDs_${schoolSlug}_${layoutTag}_1080p_${opts.format.toUpperCase()}.zip`
  );
  return entries.length;
};

export const printMobileStudentIdCards = async (
  students: MobileStudentIdPayload[],
  schoolOverride?: MobileSchoolBranding | null
): Promise<void> => {
  if (students.length === 0) return;
  const school = schoolOverride || (await fetchMobileSchoolBranding());
  const serverBase = await getServerBaseUrl().catch(() => '');

  if (Platform.OS !== 'web') {
    const validIds = students
      .map((s) => Number(s.id))
      .filter((id) => Number.isFinite(id) && id > 0);
    const baseName =
      students.length === 1
        ? `DepEd_Student_QR_ID_${students[0].fullName}_${students[0].lrn}`
        : `DepEd_Student_QR_IDs_${students.length}`;
    if (validIds.length > 0) {
      await downloadMobileAuthenticatedExport({
        method: 'POST',
        endpoint: ENDPOINTS.REPORT_PRINT_PACK,
        format: 'pdf',
        baseFilename: baseName,
        data: {
          pack_type: 'QR_ID_CARDS',
          scope: 'SELECTED',
          student_ids: validIds,
          export_format: 'pdf',
          action_mode: 'EXPORT',
          download: 1,
        },
      });
    } else {
      await exportMobileStructuredDocument({
        format: 'print',
        baseFilename: baseName,
        title: `Student QR ID Cards (${students.length})`,
        subtitle: school?.school_name || 'AttendSure',
        headers: ['#', 'Student Name', 'LRN', 'Grade & Section'],
        rows: students.map((s, i) => [i + 1, s.fullName, s.lrn, s.sectionLabel]),
        school,
      });
    }
    return;
  }

  const c = DEPED_STUDENT_ID_COLORS;
  const rawSealUrl =
    resolveMediaUrl(school?.school_logo, serverBase) ||
    resolveMediaUrl(school?.left_logo, serverBase);
  const sealUrl = (await mobileLogoUrlToDataUri(rawSealUrl)) || rawSealUrl;
  const schoolName = String(school?.school_name || 'Authorized DepEd School').trim();
  const sy = formatSchoolYear(school?.academic_year);

  const cardsHtml = students
    .map((st) => {
      const qrUri = buildMobileQrSvgDataUri(st.qrValue || st.lrn, 160);
      const photoUrl = resolveMediaUrl(st.photoUrl, serverBase);
      return `
        <div class="pair">
          <div class="card front">
            <div class="tricolor"><span style="background:${c.azure}"></span><span style="background:${c.gold}"></span><span style="background:${c.crimson}"></span></div>
            <div class="hdr">
              ${sealUrl ? `<img class="seal" src="${escapeHtml(sealUrl)}" alt="Seal" />` : ''}
              <div class="reg">${escapeHtml((school?.region || 'REGION X — NORTHERN MINDANAO').toUpperCase())}</div>
              <div class="sch">${escapeHtml(schoolName.toUpperCase())}</div>
            </div>
            <div class="photo-row">
              <div class="sy">${escapeHtml(sy)}</div>
              <div class="photo-box">${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="Photo" />` : `<div class="init">${escapeHtml(st.fullName.slice(0, 2).toUpperCase())}</div>`}</div>
            </div>
            <div class="nm">${escapeHtml(st.fullName.toUpperCase())}</div>
            <div class="sec">${escapeHtml(st.sectionLabel.toUpperCase())}</div>
            <div class="lrn">LRN: ${escapeHtml(st.lrn)}</div>
          </div>
          <div class="card back">
            <div class="bhdr">EMERGENCY &amp; ATTENDANCE QR</div>
            <div class="binfo">
              <div><b>Guardian:</b> ${escapeHtml(st.guardianName || 'On file')}</div>
              <div><b>Contact:</b> ${escapeHtml(st.guardianContact || 'On file')}</div>
            </div>
            <div class="qwrap"><img src="${escapeHtml(qrUri)}" alt="QR" /></div>
            <div class="qcap">LRN ${escapeHtml(st.lrn)}</div>
            <div class="sig">${escapeHtml((school?.principal_name || 'School Principal').toUpperCase())}<br/><span>${escapeHtml(school?.principal_title || 'School Principal')}</span></div>
          </div>
        </div>`;
    })
    .join('');

  printMobileHtml(`<!DOCTYPE html><html><head><meta charset="utf-8" /><title>Bulk DepEd Region X Student IDs</title><style>
    @page{size:letter portrait;margin:8mm;}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
    body{margin:0;font-family:Arial,sans-serif;background:${c.white};}
    .pair{display:flex;gap:14px;justify-content:center;margin-bottom:14px;page-break-inside:avoid;}
    .card{width:236px;height:376px;border-radius:12px;overflow:hidden;border:1.5px solid ${c.borderOuter};display:flex;flex-direction:column;}
    .front{background:linear-gradient(160deg,${c.navyTop},${c.navyDeep});color:${c.white};text-align:center;align-items:center;}
    .tricolor{display:flex;width:100%;height:5px;}.tricolor span{flex:1;}
    .hdr{padding:8px 8px 4px;}.seal{width:34px;height:34px;border-radius:50%;background:${c.white};padding:2px;object-fit:contain;}
    .reg{font-size:6.5px;font-weight:800;color:${c.goldBright};margin-top:2px;}.sch{font-size:9px;font-weight:900;margin-top:2px;}
    .photo-row{display:flex;align-items:center;justify-content:center;gap:4px;margin:6px 0;}
    .sy{font-size:8px;font-weight:900;color:${c.goldBright};writing-mode:horizontal-tb;transform:rotate(-90deg);white-space:nowrap;width:18px;}
    .photo-box{width:104px;height:112px;border-radius:10px;border:2.5px solid ${c.gold};background:${c.white};overflow:hidden;display:flex;align-items:center;justify-content:center;}
    .photo-box img{width:100%;height:100%;object-fit:cover;object-position:top center;}
    .init{font-size:32px;font-weight:900;color:${c.navyTop};}
    .nm{font-size:12px;font-weight:900;padding:0 10px;margin-top:4px;}
    .sec{background:${c.gold};color:${c.inkNavy};font-size:8.5px;font-weight:900;padding:3px 10px;border-radius:99px;margin-top:5px;}
    .lrn{background:${c.white};color:${c.inkNavy};font-family:monospace;font-size:10px;font-weight:900;padding:4px 10px;border-radius:6px;margin-top:7px;}
    .back{background:${c.white};color:${c.inkNavy};padding:0;justify-content:space-between;text-align:center;}
    .bhdr{background:${c.navyTop};color:${c.white};font-size:8.5px;font-weight:900;padding:8px;border-bottom:3px solid ${c.gold};}
    .binfo{font-size:8px;text-align:left;padding:6px 10px;background:${c.avatarBg};margin:6px 10px;border-radius:6px;line-height:1.4;}
    .qwrap img{width:120px;height:120px;border:1.5px solid ${c.navyTop};border-radius:6px;padding:3px;}
    .qcap{font-family:monospace;font-size:8px;font-weight:800;}
    .sig{font-size:8.5px;font-weight:900;border-top:1px solid ${c.navyTop};margin:0 24px 10px;padding-top:3px;}
    .sig span{font-weight:600;font-size:7px;}
  </style></head><body>${cardsHtml}</body></html>`);
};

export const printMobileTeacherIdCards = async (
  teachers: MobileTeacherIdPayload[],
  schoolOverride?: MobileSchoolBranding | null,
  variantOverride?: DepEdIdCardVariant
): Promise<void> => {
  if (teachers.length === 0) return;
  const school = schoolOverride || (await fetchMobileSchoolBranding());
  const serverBase = await getServerBaseUrl().catch(() => '');

  if (Platform.OS !== 'web') {
    await exportMobileStructuredDocument({
      format: 'print',
      baseFilename: `DepEd_Employee_IDs_${teachers.length}`,
      title: `DepEd Employee IDs (${teachers.length})`,
      subtitle: school?.school_name || 'AttendSure',
      headers: ['#', 'Teacher Name', 'Employee ID', 'Position'],
      rows: teachers.map((t, i) => [i + 1, t.fullName, t.employeeId, t.position]),
      school,
    });
    return;
  }

  const c = DEPED_ID_CARD_COLORS;
  const rawSealUrl =
    resolveMediaUrl(school?.left_logo, serverBase) ||
    resolveMediaUrl(school?.school_logo, serverBase);
  const sealUrl = (await mobileLogoUrlToDataUri(rawSealUrl)) || rawSealUrl;
  const schoolName = String(school?.school_name || 'Authorized DepEd School').trim();

  const cardsHtml = teachers
    .map((t) => {
      const v = variantOverride || t.variant || detectDepEdIdVariant(t.position);
      const topBg = v === 'blue' ? c.blueTop : v === 'yellow' ? c.yellowTop : c.redTop;
      const ink = v === 'yellow' ? c.inkBlack : c.white;
      const { lastLine, givenLine } = splitEmployeeName(t);
      const qrUri = buildMobileQrSvgDataUri(t.qrValue || `ATTENDSURE:TEACHER:${t.employeeId}`, 150);
      const photoUrl = resolveMediaUrl(t.photoUrl, serverBase);
      return `
        <div class="pair">
          <div class="card front">
            <div class="top" style="background:${topBg};color:${ink};">
              ${sealUrl ? `<img class="seal" src="${escapeHtml(sealUrl)}" alt="Seal" />` : ''}
              <div class="pos" style="color:${v === 'yellow' ? c.yellowPositionInk : c.white};">${escapeHtml(t.position.toUpperCase())}</div>
              <div class="ln">${escapeHtml(lastLine)}</div>
              <div class="gn">${escapeHtml(givenLine)}</div>
              <div class="sch">${escapeHtml(schoolName.toUpperCase())}</div>
              <div class="emp">EMPLOYEE NO. ${escapeHtml(t.employeeId)}</div>
            </div>
            <div class="bot">
              <div class="loc"><b>${escapeHtml((school?.region || 'REGION X').toUpperCase())}</b><br/>${escapeHtml(formatDivisionText(school?.division))}</div>
              <div class="pbox">${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="Photo" />` : `<div class="init">${escapeHtml(t.fullName.slice(0, 2).toUpperCase())}</div>`}</div>
            </div>
          </div>
          <div class="card back">
            <div class="bhdr" style="background:${topBg};color:${ink};">DEPED EMPLOYEE ID • BACK</div>
            <div class="binfo">
              <div><b>Dept:</b> ${escapeHtml(t.department || 'Teaching')}</div>
              <div><b>Position:</b> ${escapeHtml(t.position || 'Teacher')}</div>
              <div><b>Contact:</b> ${escapeHtml(t.contactNumber || 'On file')}</div>
            </div>
            <div class="qwrap"><img src="${escapeHtml(qrUri)}" alt="QR" /></div>
            <div class="qcap">ID NO. ${escapeHtml(t.employeeId)}</div>
            <div class="sig">${escapeHtml((school?.principal_name || 'Approving Authority').toUpperCase())}<br/><span>${escapeHtml(school?.principal_title || 'School Principal')}</span></div>
          </div>
        </div>`;
    })
    .join('');

  printMobileHtml(`<!DOCTYPE html><html><head><meta charset="utf-8" /><title>Bulk DepEd Employee IDs</title><style>
    @page{size:letter portrait;margin:8mm;}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
    body{margin:0;font-family:Arial,sans-serif;background:${c.white};}
    .pair{display:flex;gap:14px;justify-content:center;margin-bottom:14px;page-break-inside:avoid;}
    .card{width:236px;height:376px;border-radius:10px;overflow:hidden;border:1.5px solid ${c.borderDark};display:flex;flex-direction:column;background:${c.white};}
    .top{height:248px;padding:12px 34px 10px 12px;position:relative;display:flex;flex-direction:column;justify-content:flex-end;}
    .seal{position:absolute;top:10px;left:12px;width:54px;height:54px;border-radius:50%;background:${c.white};padding:2px;object-fit:contain;}
    .pos{position:absolute;right:-66px;top:110px;width:190px;text-align:center;transform:rotate(-90deg);font-size:13px;font-weight:900;white-space:nowrap;}
    .ln{font-size:16px;font-weight:900;line-height:1.08;}.gn{font-size:12px;font-weight:800;margin-top:2px;}
    .sch{font-size:8.5px;font-weight:800;margin-top:6px;line-height:1.2;}
    .emp{font-family:monospace;font-size:10px;font-weight:900;margin-top:8px;}
    .bot{flex:1;display:flex;align-items:flex-end;justify-content:space-between;padding:8px 10px;}
    .loc{font-size:8px;color:${c.inkBlack};line-height:1.3;max-width:118px;}
    .pbox{width:88px;height:108px;border-radius:6px;overflow:hidden;background:${c.avatarBg};display:flex;align-items:center;justify-content:center;}
    .pbox img{width:100%;height:100%;object-fit:cover;object-position:top center;}
    .init{font-size:26px;font-weight:900;color:${c.avatarText};}
    .back{justify-content:space-between;text-align:center;}
    .bhdr{font-size:8.5px;font-weight:900;padding:8px;}
    .binfo{font-size:8px;text-align:left;padding:6px 10px;border:1px solid ${c.boxBorder};margin:6px 10px;border-radius:6px;line-height:1.45;}
    .qwrap img{width:116px;height:116px;border:1px solid ${c.qrBorder};border-radius:6px;padding:3px;}
    .qcap{font-family:monospace;font-size:8px;font-weight:800;color:${c.inkSubtle};}
    .sig{font-size:8.5px;font-weight:900;border-top:1px solid ${c.inkBlack};margin:0 24px 10px;padding-top:3px;}
    .sig span{font-weight:600;font-size:7px;color:${c.inkSubtle};}
  </style></head><body>${cardsHtml}</body></html>`);
};
