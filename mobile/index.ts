// AttendSure Mobile - Application Entry Point
// File: D:\AttendSure\mobile\index.ts

import { Platform } from 'react-native';
import { Buffer } from 'buffer';
import * as ExpoSplashScreen from 'expo-splash-screen';
import { registerRootComponent } from 'expo';
// Register headless background GPS task before React mounts so sleeping wakeups always fire
import './src/services/backgroundLocation';
import App from './App';

if (typeof globalThis !== 'undefined' && !(globalThis as { Buffer?: typeof Buffer }).Buffer) {
  (globalThis as { Buffer?: typeof Buffer }).Buffer = Buffer;
}

if (Platform.OS !== 'web') {
  ExpoSplashScreen.preventAutoHideAsync().catch(() => {});

  // Prevent transient non-fatal JS errors (e.g., offline background timers/promises)
  // from terminating the installed Android/iOS Activity unexpectedly.
  if (!__DEV__) {
    const errorUtils = (
      globalThis as unknown as {
        ErrorUtils?: {
          getGlobalHandler?: () => ((err: unknown, isFatal?: boolean) => void) | undefined;
          setGlobalHandler?: (handler: (err: unknown, isFatal?: boolean) => void) => void;
        };
      }
    ).ErrorUtils;

    if (errorUtils && typeof errorUtils.setGlobalHandler === 'function') {
      const previousHandler =
        typeof errorUtils.getGlobalHandler === 'function'
          ? errorUtils.getGlobalHandler()
          : undefined;
      errorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
        if (!isFatal) {
          return;
        }
        // Only swallow known transient network/SQLite/background errors so the app stays open;
        // let React ErrorBoundary recover render errors cleanly.
        const msg = String(
          error && typeof error === 'object' && 'message' in error
            ? (error as { message?: unknown }).message
            : error || ''
        ).toLowerCase();
        const isTransientOfflineOrBgError =
          msg.includes('network') ||
          msg.includes('offline') ||
          msg.includes('timeout') ||
          msg.includes('abort') ||
          msg.includes('sqlite') ||
          msg.includes('foregroundservice') ||
          msg.includes('location') ||
          msg.includes('netinfo');
        if (isTransientOfflineOrBgError) {
          return;
        }
        if (typeof previousHandler === 'function') {
          try {
            previousHandler(error, isFatal);
          } catch {}
        }
      });
    }
  }
}

registerRootComponent(App);
