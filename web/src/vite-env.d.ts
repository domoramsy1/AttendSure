// AttendSure Web - Vite & Desktop Preload Type Definitions
// File: D:\AttendSure\web\src\vite-env.d.ts

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_API_PORT?: string;
  readonly VITE_API_TIMEOUT_MS?: string;
  readonly VITE_CLOUDFLARE_TUNNEL_URL?: string;
  readonly VITE_DESKTOP_API_URL?: string;
  readonly VITE_LOCAL_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

export interface AttendSureDesktopPrintResult {
  ok: boolean;
  reason?: string;
}

export interface AttendSureDesktopBridge {
  readonly isDesktopApp: boolean;
  readonly platform: string;
  readonly appVersion: string;
  readonly printPage: () => Promise<AttendSureDesktopPrintResult>;
  readonly printHtml: (html: string) => Promise<AttendSureDesktopPrintResult>;
}

declare global {
  const __ATTENDSURE_APP_VERSION__: string;
  interface Window {
    readonly attendSureDesktop?: AttendSureDesktopBridge;
  }
}
