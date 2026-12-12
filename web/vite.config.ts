// AttendSure Web - Vite Build Configuration
// File: D:\AttendSure\web\vite.config.ts

import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import type { IncomingMessage, ServerResponse } from 'http';
import type { ProxyOptions } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webPkgJson = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, './package.json'), 'utf8')
) as { version?: string };
const APP_VERSION = String(webPkgJson.version || '1.0.0');

/**
 * Exposes the active Vite dev server on companion local ports (default 80 and 5173,
 * plus any ports in ATTENDSURE_EXTRA_PORTS) using raw TCP pass-through so HTTP,
 * /api + /media proxies, and WebSocket HMR all work simultaneously across ports.
 */
function multiPortBridgePlugin(companionPorts: number[]): Plugin {
  return {
    name: 'attendsure-multi-port-bridge',
    configureServer(server) {
      const httpServer = server.httpServer;
      if (!httpServer) return;

      const bridges: net.Server[] = [];
      const activeSockets = new Set<net.Socket>();

      const closeBridges = () => {
        for (const sock of activeSockets) {
          if (!sock.destroyed) sock.destroy();
        }
        activeSockets.clear();
        while (bridges.length > 0) {
          const bridge = bridges.pop();
          if (bridge) {
            try {
              bridge.close();
            } catch {
              // Ignore close errors during reload/shutdown
            }
          }
        }
      };

      httpServer.once('close', closeBridges);

      httpServer.once('listening', () => {
        const addr = httpServer.address();
        if (!addr || typeof addr === 'string') return;

        const targetPort = addr.port;
        const targetHost =
          addr.family === 'IPv6' && addr.address !== '::'
            ? addr.address
            : '127.0.0.1';

        const extraFromEnv = String(process.env.ATTENDSURE_EXTRA_PORTS || '')
          .split(',')
          .map((value) => Number(value.trim()))
          .filter((portNum) => Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535);

        const portsToBridge = Array.from(
          new Set([...companionPorts, ...extraFromEnv])
        ).filter((portNum) => portNum !== targetPort);

        for (const bridgePort of portsToBridge) {
          const startBridge = (listenHost: '::' | '0.0.0.0') => {
            const bridge = net.createServer((clientSocket) => {
              const upstream = net.connect({ port: targetPort, host: targetHost });
              activeSockets.add(clientSocket);
              activeSockets.add(upstream);

              const cleanupSocket = (sock: net.Socket) => {
                activeSockets.delete(sock);
              };
              const destroyBoth = () => {
                if (!clientSocket.destroyed) clientSocket.destroy();
                if (!upstream.destroyed) upstream.destroy();
              };

              clientSocket.on('error', destroyBoth);
              upstream.on('error', destroyBoth);
              clientSocket.on('close', () => {
                cleanupSocket(clientSocket);
                if (!upstream.destroyed) upstream.end();
              });
              upstream.on('close', () => {
                cleanupSocket(upstream);
                if (!clientSocket.destroyed) clientSocket.end();
              });

              clientSocket.pipe(upstream);
              upstream.pipe(clientSocket);
            });

            bridge.on('error', (err: NodeJS.ErrnoException) => {
              if (
                listenHost === '::' &&
                (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL')
              ) {
                startBridge('0.0.0.0');
                return;
              }
              if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') {
                server.config.logger.warn(
                  `[AttendSure] Companion port ${bridgePort} skipped: ${err.message}`
                );
              }
            });

            const listenOptions =
              listenHost === '::'
                ? { port: bridgePort, host: '::', ipv6Only: false }
                : { port: bridgePort, host: '0.0.0.0' };

            bridge.listen(listenOptions, () => {
              bridges.push(bridge);
              const label =
                bridgePort === 80
                  ? 'http://macasandig.attendsure.com.ph/ (and http://localhost/)'
                  : `http://localhost:${bridgePort}/`;
              server.config.logger.info(`  ➜  AttendSure: ${label}`);
            });
          };

          startBridge('::');
        }
      });
    },
  };
}

const BACKEND_PROXY_TARGET =
  String(process.env.VITE_BACKEND_PROXY_TARGET || 'http://127.0.0.1:8000').trim() ||
  'http://127.0.0.1:8000';

function parseExtraAllowedHosts(): string[] {
  const hosts: string[] = [];
  const rawList = String(process.env.VITE_ALLOWED_HOSTS || '');
  for (const item of rawList.split(',')) {
    const trimmed = item.trim();
    if (trimmed) hosts.push(trimmed);
  }
  const tunnelUrl = String(process.env.CLOUDFLARE_TUNNEL_URL || '').trim();
  if (tunnelUrl) {
    try {
      const parsed = new URL(tunnelUrl.includes('://') ? tunnelUrl : `https://${tunnelUrl}`);
      if (parsed.hostname) hosts.push(parsed.hostname);
    } catch {
      // Ignore malformed tunnel URL env
    }
  }
  return hosts;
}

const ALLOWED_WEB_HOSTS = Array.from(
  new Set([
    'attendsure.app',
    'www.attendsure.app',
    '.attendsure.app',
    'macasandig.attendsure.com.ph',
    '.attendsure.com.ph',
    '.attendsure.ph',
    '.trycloudflare.com',
    '.local',
    '.lan',
    '.localdomain',
    'localhost',
    '127.0.0.1',
    ...parseExtraAllowedHosts(),
  ])
);

const IS_WINDOWS = process.platform === 'win32';
const DEFAULT_DEV_PORT =
  Number(process.env.VITE_PORT) || (IS_WINDOWS ? 80 : 5173);
const COMPANION_BRIDGE_PORTS = IS_WINDOWS ? [80, 5173] : [5173];

function detectForwardedProto(req: IncomingMessage): string {
  const cfVisitor = String(req.headers['cf-visitor'] || '');
  if (cfVisitor.includes('"https"')) return 'https';
  const existingProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (existingProto === 'https' || existingProto === 'http') {
    return existingProto;
  }
  return 'http';
}

function attachForwardedHeaders(
  proxyReq: { setHeader: (name: string, value: string) => void },
  req: IncomingMessage
): void {
  const proto = detectForwardedProto(req);
  proxyReq.setHeader('X-Forwarded-Proto', proto);
  if (req.headers.host) {
    proxyReq.setHeader('X-Forwarded-Host', String(req.headers.host));
  }
  const cfIp = String(req.headers['cf-connecting-ip'] || '').trim();
  if (cfIp) {
    proxyReq.setHeader('CF-Connecting-IP', cfIp);
  }
  const remoteIp = req.socket?.remoteAddress || '';
  const existingXff = String(req.headers['x-forwarded-for'] || '').trim();
  if (existingXff) {
    proxyReq.setHeader('X-Forwarded-For', existingXff);
  } else if (remoteIp) {
    proxyReq.setHeader('X-Forwarded-For', remoteIp);
  }
}

function buildBackendProxy(): Record<string, ProxyOptions> {
  return {
    '/api': {
      target: BACKEND_PROXY_TARGET,
      changeOrigin: false,
      secure: false,
      timeout: 15000,
      configure: (proxy) => {
        proxy.on('proxyReq', (proxyReq, req) => {
          attachForwardedHeaders(proxyReq, req);
        });
        proxy.on('error', (_err, _req, res) => {
          if (res && 'writeHead' in res && typeof res.writeHead === 'function') {
            const httpRes = res as ServerResponse;
            if (!httpRes.headersSent) {
              httpRes.writeHead(502, { 'Content-Type': 'application/json' });
              httpRes.end(
                JSON.stringify({
                  error: 'The school server is temporarily unavailable. Please try again shortly.',
                })
              );
            }
          }
        });
      },
    },
    '/media': {
      target: BACKEND_PROXY_TARGET,
      changeOrigin: false,
      secure: false,
      configure: (proxy) => {
        proxy.on('proxyReq', (proxyReq, req) => {
          attachForwardedHeaders(proxyReq, req);
          proxyReq.setHeader('X-AttendSure-Direct', '1');
        });
      },
    },
  };
}

export default defineConfig({
  base: '/',
  define: {
    __ATTENDSURE_APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  plugins: [react(), multiPortBridgePlugin(COMPANION_BRIDGE_PORTS)],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: DEFAULT_DEV_PORT,
    host: true,
    strictPort: false,
    allowedHosts: ALLOWED_WEB_HOSTS,
    fs: {
      allow: [path.resolve(__dirname, '..')],
    },
    proxy: buildBackendProxy(),
  },
  preview: {
    port: 4173,
    host: true,
    strictPort: false,
    allowedHosts: ALLOWED_WEB_HOSTS,
    proxy: buildBackendProxy(),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules')) {
            if (id.includes('leaflet')) {
              return 'vendor-maps';
            }
            if (id.includes('jsqr')) {
              return 'vendor-qr';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('axios')) {
              return 'vendor-network';
            }
            if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler')) {
              return 'vendor-react';
            }
          }
        },
      },
    },
  },
});
