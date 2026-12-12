// AttendSure Desktop - Electron Main Process
// File: D:\AttendSure\web\electron\main.cjs

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  session,
  shell,
  systemPreferences,
} = require('electron');

const APP_SCHEME = 'app';
const APP_HOST = 'attendsure';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const APP_ENTRY_URL = `${APP_ORIGIN}/`;
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const MAX_PRINT_HTML_BYTES = 8 * 1024 * 1024;

const ALLOWED_CAMERA_ORIGINS = new Set([
  APP_ORIGIN,
  'https://attendsure.app',
  'https://www.attendsure.app',
  'http://macasandig.attendsure.com.ph',
  'https://macasandig.attendsure.com.ph',
  'http://localhost',
  'http://127.0.0.1',
]);

const LOCAL_DEV_HOSTS = new Set([
  'macasandig.attendsure.com.ph',
  'localhost',
  '127.0.0.1',
]);

// Register app://attendsure as a standard, secure custom scheme before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

// Enforce single-instance lock so shortcuts focus the open AttendSure window
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow = null;
const pendingPrintDocuments = new Map();

const TRUSTED_REMOTE_SUFFIXES = [
  '.attendsure.app',
  '.trycloudflare.com',
  '.attendsure.com.ph',
  '.attendsure.ph',
];

function isTrustedRemoteHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  if (TRUSTED_REMOTE_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))) {
    return true;
  }
  // Allow valid custom HTTPS school domains (e.g., Cloudflare Named Tunnel on school.edu.ph)
  return /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host);
}

function resolveDevUrl() {
  const raw = String(
    process.env.ELECTRON_DEV_URL ||
      process.env.ELECTRON_REMOTE_URL ||
      process.env.CLOUDFLARE_TUNNEL_URL ||
      ''
  ).trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    const hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'http:' && (LOCAL_DEV_HOSTS.has(hostname) || isPrivateOrLocalHost(hostname))) {
      return parsed.toString();
    }
    if (parsed.protocol === 'https:' && isTrustedRemoteHost(hostname)) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

const DEV_SERVER_URL = resolveDevUrl();
const ACTIVE_APP_ORIGIN = DEV_SERVER_URL ? new URL(DEV_SERVER_URL).origin : APP_ORIGIN;

function extractOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === `${APP_SCHEME}:`) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (
    host === 'macasandig.attendsure.com.ph' ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.localdomain')
  ) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function isSafeExternalUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      isPrivateOrLocalHost(parsed.hostname) &&
      parsed.pathname.startsWith('/media/')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isAllowedAppOrigin(rawUrl) {
  const origin = extractOrigin(rawUrl);
  return origin === APP_ORIGIN || origin === ACTIVE_APP_ORIGIN;
}

function isAllowedCameraOrigin(rawUrl) {
  const origin = extractOrigin(rawUrl);
  if (ALLOWED_CAMERA_ORIGINS.has(origin) || origin === ACTIVE_APP_ORIGIN) return true;
  try {
    const parsed = new URL(rawUrl);
    const hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'http:' && (LOCAL_DEV_HOSTS.has(hostname) || isPrivateOrLocalHost(hostname))) {
      return true;
    }
    if (parsed.protocol === 'https:' && isTrustedRemoteHost(hostname)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function openExternalSafely(rawUrl) {
  if (!isSafeExternalUrl(rawUrl)) return false;
  void shell.openExternal(rawUrl);
  return true;
}

function resolveWindowIcon() {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(__dirname, '..', 'build', 'icon.ico'),
          path.join(__dirname, '..', 'build', 'icon.png'),
          path.join(DIST_DIR, 'icon-512.png'),
        ]
      : [
          path.join(__dirname, '..', 'build', 'icon.png'),
          path.join(DIST_DIR, 'icon-512.png'),
        ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      if (candidate.endsWith('.ico') && process.platform === 'win32') {
        return candidate;
      }
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) {
        return img;
      }
      return candidate;
    }
  }
  return undefined;
}

const STATIC_MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const DESKTOP_APP_CSP =
  "default-src 'self' app://attendsure; " +
  "script-src 'self' 'unsafe-inline' app://attendsure; " +
  "style-src 'self' 'unsafe-inline' app://attendsure https://fonts.googleapis.com; " +
  "img-src 'self' app://attendsure data: blob: https://attendsure.app https://www.attendsure.app https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://server.arcgisonline.com https://unpkg.com; " +
  "font-src 'self' app://attendsure data: https://fonts.gstatic.com; " +
  "connect-src 'self' app://attendsure https://attendsure.app https://www.attendsure.app https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://server.arcgisonline.com; " +
  "media-src 'self' app://attendsure blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self';";

async function serveLocalDistFile(filePath) {
  const upstream = await net.fetch(pathToFileURL(filePath).toString());
  const ext = path.extname(filePath).toLowerCase();
  const explicitMime = STATIC_MIME_TYPES[ext];
  const headers = new Headers(upstream.headers);
  if (explicitMime) {
    headers.set('Content-Type', explicitMime);
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  if (ext === '.html') {
    headers.set('Content-Security-Policy', DESKTOP_APP_CSP);
  }
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    let parsed;
    try {
      parsed = new URL(request.url);
    } catch {
      return new Response('Bad Request', { status: 400 });
    }

    if (parsed.hostname.toLowerCase() !== APP_HOST) {
      return new Response('Forbidden', { status: 403 });
    }

    // Serve one-time sanitized print HTML documents for native desktop printing
    if (parsed.pathname.startsWith('/__print/')) {
      const token = parsed.pathname.slice('/__print/'.length).trim();
      const html = pendingPrintDocuments.get(token);
      if (!html) {
        return new Response('Print document not found.', { status: 404 });
      }
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data: blob: app:; font-src 'self' https: data:;",
        },
      });
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(parsed.pathname);
    } catch {
      return new Response('Bad Request', { status: 400 });
    }

    if (decodedPath.includes('\0')) {
      return new Response('Forbidden', { status: 403 });
    }

    const relativeRequestPath = decodedPath.replace(/^\/+/, '');
    const requestedPath = path.resolve(DIST_DIR, relativeRequestPath || 'index.html');
    const relativeToDist = path.relative(DIST_DIR, requestedPath);

    // Block path traversal strictly outside web/dist/
    if (relativeToDist.startsWith('..') || path.isAbsolute(relativeToDist)) {
      return new Response('Forbidden', { status: 403 });
    }

    try {
      const stat = await fs.promises.stat(requestedPath);
      if (stat.isFile()) {
        return await serveLocalDistFile(requestedPath);
      }
    } catch {
      // Fall through to SPA index.html fallback when file does not exist
    }

    const indexPath = path.join(DIST_DIR, 'index.html');
    try {
      const indexStat = await fs.promises.stat(indexPath);
      if (indexStat.isFile()) {
        return await serveLocalDistFile(indexPath);
      }
    } catch {
      return new Response(
        'AttendSure web files were not found. Run "npm run build" before launching desktop preview.',
        {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        }
      );
    }

    return new Response('Not Found', { status: 404 });
  });
}

function configurePermissionsAndDownloads() {
  const defaultSession = session.defaultSession;

  // Allow built-in webcam, campus geolocation, and desktop notifications ONLY for AttendSure's own app origin
  const ALLOWED_DESKTOP_PERMISSIONS = new Set(['media', 'geolocation', 'notifications']);

  defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    if (!ALLOWED_DESKTOP_PERMISSIONS.has(permission)) return false;
    const candidateOrigin = requestingOrigin || (webContents ? webContents.getURL() : '');
    return isAllowedCameraOrigin(candidateOrigin);
  });

  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!ALLOWED_DESKTOP_PERMISSIONS.has(permission)) {
      callback(false);
      return;
    }
    const candidateOrigin =
      (details && details.requestingUrl) || (webContents ? webContents.getURL() : '');
    callback(isAllowedCameraOrigin(candidateOrigin));
  });

  // Ensure report/export downloads use clean suggested filenames in the user's Downloads folder
  defaultSession.on('will-download', (_event, item) => {
    const rawName = String(item.getFilename() || 'AttendSure-Download')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim();
    const safeFilename = rawName || 'AttendSure-Download';
    const downloadsDir = app.getPath('downloads');
    item.setSaveDialogOptions({
      title: 'Save AttendSure File',
      defaultPath: path.join(downloadsDir, safeFilename),
    });
  });
}

function printWebContents(targetWebContents) {
  return new Promise((resolve) => {
    targetWebContents.print(
      {
        silent: false,
        printBackground: true,
      },
      (success, failureReason) => {
        if (success) {
          resolve({ ok: true });
        } else {
          resolve({ ok: false, reason: failureReason || 'cancelled' });
        }
      }
    );
  });
}

async function printSanitizedHtmlDocument(html) {
  const token = crypto.randomUUID();
  const safeHtml = String(html)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '');
  pendingPrintDocuments.set(token, safeHtml);

  const printWindow = new BrowserWindow({
    show: false,
    paintWhenInitiallyHidden: true,
    width: 1024,
    height: 768,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const expectedPrintUrl = `${APP_ORIGIN}/__print/${token}`;
  printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  printWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl !== expectedPrintUrl) {
      event.preventDefault();
    }
  });

  try {
    await printWindow.loadURL(expectedPrintUrl);
    // Resolve immediately when embedded base64 logos and fonts are already ready (180ms max cap)
    await printWindow.webContents
      .executeJavaScript(
        `Promise.race([
          Promise.all([
            document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve(),
            ...Array.from(document.images || [])
              .filter((img) => !img.complete)
              .map((img) => new Promise((r) => {
                img.addEventListener('load', r, { once: true });
                img.addEventListener('error', r, { once: true });
              }))
          ]),
          new Promise((r) => setTimeout(r, 180))
        ]).then(() => true);`,
        true
      )
      .catch(() => {});
    return await printWebContents(printWindow.webContents);
  } finally {
    pendingPrintDocuments.delete(token);
    if (!printWindow.isDestroyed()) {
      printWindow.close();
    }
  }
}

function registerIpcHandlers() {
  ipcMain.handle('attendsure:print-page', async (event) => {
    const senderUrl = (event.senderFrame && event.senderFrame.url) || event.sender.getURL();
    if (!isAllowedAppOrigin(senderUrl)) {
      return { ok: false, reason: 'unauthorized_origin' };
    }
    return printWebContents(event.sender);
  });

  ipcMain.handle('attendsure:print-html', async (event, html) => {
    const senderUrl = (event.senderFrame && event.senderFrame.url) || event.sender.getURL();
    if (!isAllowedAppOrigin(senderUrl)) {
      return { ok: false, reason: 'unauthorized_origin' };
    }
    if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html, 'utf8') > MAX_PRINT_HTML_BYTES) {
      return { ok: false, reason: 'invalid_document' };
    }
    return printSanitizedHtmlDocument(html);
  });
}

function createMainWindow() {
  const win = new BrowserWindow({
    title: 'AttendSure: Geofencing System for Attendance and Loafing Monitoring',
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#F4F7FB',
    autoHideMenuBar: true,
    show: false,
    icon: resolveWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      additionalArguments: [`--attendsure-app-version=${app.getVersion()}`],
    },
  });

  if (app.isPackaged) {
    win.webContents.on('devtools-opened', () => {
      win.webContents.closeDevTools();
    });
  }

  win.setMenuBarVisibility(false);

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  // Block popup windows; open only validated https:// URLs in the user's default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafely(url);
    return { action: 'deny' };
  });

  // Prevent navigation away from AttendSure's own app origin
  win.webContents.on('will-navigate', (event, url) => {
    if (isAllowedAppOrigin(url)) return;
    event.preventDefault();
    openExternalSafely(url);
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  const targetUrl = DEV_SERVER_URL || APP_ENTRY_URL;
  void win.loadURL(targetUrl);

  mainWindow = win;
  return win;
}

// Defense-in-depth for any created webContents
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
});

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createMainWindow();
  }
});

if (gotSingleInstanceLock) {
  if (process.platform === 'win32') {
    app.setAppUserModelId('ph.attendsure.desktop');
  }

  app.whenReady().then(() => {
    if (process.platform === 'darwin') {
      // macOS requires a standard Edit/App menu so Cmd+C / Cmd+V / Cmd+A / Cmd+Q work in inputs
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          { role: 'appMenu' },
          { role: 'editMenu' },
          { role: 'windowMenu' },
        ])
      );
      if (systemPreferences && typeof systemPreferences.askForMediaAccess === 'function') {
        void systemPreferences.askForMediaAccess('camera').catch(() => {});
      }
    }
    registerAppProtocol();
    configurePermissionsAndDownloads();
    registerIpcHandlers();
    createMainWindow();
  });
}
