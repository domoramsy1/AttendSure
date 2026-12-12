// AttendSure PWA Service Worker (App Shell Only — NEVER Caches Live APIs, Sessions, or Protected Media)
// File: D:\AttendSure\web\public\sw.js

const SHELL_CACHE = 'attendsure-pwa-shell-v4';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
];

const STATIC_EXT_RE = /\.(?:js|mjs|css|png|jpg|jpeg|webp|svg|ico|woff|woff2|ttf|webmanifest)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== SHELL_CACHE).map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Never intercept authenticated requests carrying Authorization headers
  if (request.headers && request.headers.has('Authorization')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;

  // STRICT SECURITY RULE: Never cache or intercept API responses, protected media, admin, or dev modules
  const path = url.pathname;
  if (
    path.startsWith('/api/') ||
    path.startsWith('/media/') ||
    path.startsWith('/_protected_media/') ||
    path.startsWith('/admin/') ||
    path.startsWith('/@') ||
    path.startsWith('/src/') ||
    path.startsWith('/node_modules/')
  ) {
    return;
  }

  // Cache-first for immutable hashed Vite static bundles (/assets/*)
  if (path.startsWith('/assets/') && STATIC_EXT_RE.test(path)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((networkRes) => {
          if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
            const clone = networkRes.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, clone))
              .catch(() => {});
          }
          return networkRes;
        });
      })
    );
    return;
  }

  // Network-first for navigation HTML and public shell icons/manifest
  if (request.mode === 'navigate' || STATIC_EXT_RE.test(path)) {
    event.respondWith(
      fetch(request)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
            const clone = networkRes.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, clone))
              .catch(() => {});
          }
          return networkRes;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            const fallbackRoot = (await caches.match('/')) || (await caches.match('/index.html'));
            if (fallbackRoot) return fallbackRoot;
          }
          throw new Error('Offline and app shell resource not cached');
        })
    );
  }
});
