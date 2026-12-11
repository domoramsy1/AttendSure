// AttendSure Web - Vite & Desktop Preload Type Definitions
// File: D:\AttendSure\web\src\vite-env.d.ts

/// <reference types="vite/client" />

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
  interface Window {
    readonly attendSureDesktop?: AttendSureDesktopBridge;
  }
}
