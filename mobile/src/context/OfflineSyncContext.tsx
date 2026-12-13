// AttendSure Mobile - Global Network & Automatic Offline Queue Sync Context
// File: D:\AttendSure\mobile\src\context\OfflineSyncContext.tsx

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter, Platform, type AppStateStatus } from 'react-native';
import * as Network from 'expo-network';
import type NetInfoType from '@react-native-community/netinfo';
import { useAuth, type AuthenticatedUser } from './AuthContext';
import { getValidAccessToken, isDeviceConnected, setDeviceConnectivityHint } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { cleanUrl, getServerBaseUrl } from '../services/configService';
import { canScanStudentQr } from '../utils/permissions';
import {
  hydratePersistedServerClockOffset,
  syncServerClockFromHeaders,
} from '../utils/formatters';
import { playSoundFeedback } from '../utils/soundFeedback';
import { prefetchMobileOfflineBundle } from '../utils/offlineMediaCache';
import {
  getQueuedCampusPings,
  getQueuedQrScans,
  getUnsyncedCount,
  OFFLINE_QUEUE_CHANGED_EVENT,
  refreshMobileClassListCache,
  syncOfflineQrScans,
  syncOfflineQueue,
} from '../services/offlineQueue';

export interface SyncNowResult {
  synced: number;
  alreadySynced: number;
  rejected: number;
  remaining: number;
  errorMessage?: string;
}

interface OfflineSyncContextValue {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  pendingQrCount: number;
  pendingPingCount: number;
  syncNow: (forceAttempt?: boolean) => Promise<SyncNowResult>;
  refreshCounts: () => Promise<void>;
}

const OfflineSyncContext = createContext<OfflineSyncContextValue>({
  isOnline: true,
  isSyncing: false,
  pendingCount: 0,
  pendingQrCount: 0,
  pendingPingCount: 0,
  syncNow: async () => ({ synced: 0, alreadySynced: 0, rejected: 0, remaining: 0 }),
  refreshCounts: async () => {},
});

const RECONNECT_COOLDOWN_MS = 4000;
const CLASS_CACHE_REFRESH_COOLDOWN_MS = 45000;
const FOLLOW_UP_RETRY_DELAYS_MS = [3000, 8000, 16000];
const PERIODIC_RETRY_INTERVAL_MS = 20000;

let cachedNetInfo: typeof NetInfoType | null | undefined;
function getNetInfoModule(): typeof NetInfoType | null {
  if (cachedNetInfo !== undefined) return cachedNetInfo;
  if (Platform.OS === 'web') {
    cachedNetInfo = null;
    return null;
  }
  try {
    const mod = require('@react-native-community/netinfo');
    cachedNetInfo = (mod?.default ?? mod) as typeof NetInfoType;
  } catch {
    cachedNetInfo = null;
  }
  return cachedNetInfo;
}

function evaluateNetworkOnline(state: {
  type?: string | Network.NetworkStateType;
  isConnected?: boolean | null;
}): boolean {
  if (state.type === 'none' || state.type === Network.NetworkStateType.NONE) return false;
  if (state.isConnected === false) return false;
  return Boolean(state.isConnected);
}

async function probeServerHealthQuick(): Promise<boolean> {
  try {
    const base = cleanUrl(await getServerBaseUrl());
    if (!/^https?:\/\//i.test(base)) return false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${base}/api/${ENDPOINTS.HEALTH_DB}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      syncServerClockFromHeaders(res.headers);
      if (res.ok) {
        setDeviceConnectivityHint(true);
      }
      return res.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

export const OfflineSyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, refreshUser } = useAuth();
  const userId = user?.id ?? null;

  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [pendingQrCount, setPendingQrCount] = useState<number>(0);
  const [pendingPingCount, setPendingPingCount] = useState<number>(0);

  const isMountedRef = useRef<boolean>(true);
  const userRef = useRef<AuthenticatedUser | null>(user);
  userRef.current = user;
  const refreshUserRef = useRef(refreshUser);
  refreshUserRef.current = refreshUser;

  const isOnlineRef = useRef<boolean>(true);
  const syncingRef = useRef<boolean>(false);
  const wasOfflineRef = useRef<boolean>(false);
  const lastReconnectAtRef = useRef<number>(0);
  const lastClassCacheAtRef = useRef<number>(0);
  const followUpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const followUpAttemptRef = useRef<number>(0);

  const refreshCounts = useCallback(async () => {
    try {
      const [total, qrScans, gpsPings] = await Promise.all([
        getUnsyncedCount(),
        getQueuedQrScans(),
        getQueuedCampusPings(),
      ]);
      if (isMountedRef.current) {
        setPendingCount(total);
        setPendingQrCount(qrScans.length);
        setPendingPingCount(gpsPings.length);
      }
    } catch {}
  }, []);

  const syncNow = useCallback(
    async (forceAttempt = false): Promise<SyncNowResult> => {
      if (!userRef.current) {
        return { synced: 0, alreadySynced: 0, rejected: 0, remaining: 0 };
      }
      if (syncingRef.current) {
        const current = await getUnsyncedCount().catch(() => 0);
        return { synced: 0, alreadySynced: 0, rejected: 0, remaining: current };
      }

      syncingRef.current = true;
      if (isMountedRef.current) setIsSyncing(true);

      try {
        const connected = await isDeviceConnected();
        setDeviceConnectivityHint(connected);
        isOnlineRef.current = connected;
        if (isMountedRef.current) setIsOnline(connected);
        if (!connected && !forceAttempt) {
          await refreshCounts();
          const current = await getUnsyncedCount().catch(() => 0);
          return {
            synced: 0,
            alreadySynced: 0,
            rejected: 0,
            remaining: current,
            errorMessage: 'Your phone is currently offline.',
          };
        }

        // Silently refresh the JWT access token FIRST (serialized mutex) before flushing queues
        await getValidAccessToken(false, { forceAttempt }).catch(() => null);

        // 1. Upload queued student QR scans FIRST & independently so GPS pings never block them
        const qrRes = await syncOfflineQrScans({ forceAttempt });

        // 2. Chronologically batch-upload offline GPS telemetry pings & queued duty/pass actions
        const otherRes = await syncOfflineQueue({ skipQrSync: true, forceAttempt }).catch(() => ({
          synced: 0,
          remaining: 0,
          errorMessage: undefined as string | undefined,
        }));

        await refreshCounts();

        if (qrRes.synced > 0 || otherRes.synced > 0) {
          followUpAttemptRef.current = 0;
          setDeviceConnectivityHint(true);
          isOnlineRef.current = true;
          if (isMountedRef.current) setIsOnline(true);
          void playSoundFeedback('sync_complete');
        }

        const latestUnsynced = await getUnsyncedCount().catch(async () =>
          (await getQueuedQrScans().catch(() => [])).length
        );
        return {
          synced: qrRes.synced + otherRes.synced,
          alreadySynced: qrRes.alreadySynced,
          rejected: qrRes.rejected,
          remaining: latestUnsynced,
          errorMessage: qrRes.errorMessage || otherRes.errorMessage,
        };
      } catch {
        const current = await getUnsyncedCount().catch(() => 0);
        return {
          synced: 0,
          alreadySynced: 0,
          rejected: 0,
          remaining: current,
          errorMessage: 'Could not reach the school server yet. Saved records will retry automatically.',
        };
      } finally {
        syncingRef.current = false;
        if (isMountedRef.current) setIsSyncing(false);
      }
    },
    [refreshCounts]
  );

  const scheduleFollowUpSync = useCallback(() => {
    if (followUpTimerRef.current) {
      clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    const attemptIdx = followUpAttemptRef.current;
    if (attemptIdx >= FOLLOW_UP_RETRY_DELAYS_MS.length) {
      return;
    }
    const delayMs = FOLLOW_UP_RETRY_DELAYS_MS[attemptIdx];
    followUpAttemptRef.current = attemptIdx + 1;
    followUpTimerRef.current = setTimeout(() => {
      followUpTimerRef.current = null;
      if (!isMountedRef.current || !userRef.current) return;
      void getUnsyncedCount().then(async (cnt) => {
        if (cnt <= 0 || !isMountedRef.current) {
          followUpAttemptRef.current = 0;
          return;
        }
        const res = await syncNow(true);
        if (res.remaining > 0 && isMountedRef.current) {
          scheduleFollowUpSync();
        } else {
          followUpAttemptRef.current = 0;
        }
      });
    }, delayMs);
  }, [syncNow]);

  const handleReconnect = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser) return;

    const now = Date.now();
    if (now - lastReconnectAtRef.current < RECONNECT_COOLDOWN_MS) {
      const pending = await getUnsyncedCount().catch(() => 0);
      if (pending > 0) {
        scheduleFollowUpSync();
      }
      return;
    }
    lastReconnectAtRef.current = now;
    followUpAttemptRef.current = 0;

    // Quick lightweight server health probe before flushing queues
    const serverReady = await probeServerHealthQuick();
    if (!serverReady) {
      const pending = await getUnsyncedCount().catch(() => 0);
      if (pending > 0 && isMountedRef.current) {
        scheduleFollowUpSync();
      }
      return;
    }

    // Refresh JWT access token FIRST (serialized mutex) so all queued uploads succeed on first try
    await getValidAccessToken(false, { forceAttempt: true }).catch(() => null);
    void refreshUserRef.current();

    if (
      canScanStudentQr(activeUser) &&
      now - lastClassCacheAtRef.current >= CLASS_CACHE_REFRESH_COOLDOWN_MS
    ) {
      lastClassCacheAtRef.current = now;
      void refreshMobileClassListCache();
    }
    void prefetchMobileOfflineBundle(activeUser);

    const pending = await getUnsyncedCount().catch(() => 0);
    if (pending > 0) {
      const firstTry = await syncNow(true);
      if (firstTry.remaining > 0 && isMountedRef.current) {
        scheduleFollowUpSync();
      }
    } else {
      await refreshCounts();
    }
  }, [syncNow, refreshCounts, scheduleFollowUpSync]);

  useEffect(() => {
    isMountedRef.current = true;
    void hydratePersistedServerClockOffset();
    return () => {
      isMountedRef.current = false;
      if (followUpTimerRef.current) {
        clearTimeout(followUpTimerRef.current);
        followUpTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!userId) {
      setPendingCount(0);
      setPendingQrCount(0);
      setPendingPingCount(0);
      lastReconnectAtRef.current = 0;
      lastClassCacheAtRef.current = 0;
      return;
    }

    void refreshCounts();

    void isDeviceConnected()
      .then((onlineNow) => {
        if (!isMountedRef.current) return;
        isOnlineRef.current = onlineNow;
        wasOfflineRef.current = !onlineNow;
        setIsOnline(onlineNow);
        if (onlineNow) {
          const activeUser = userRef.current;
          const now = Date.now();
          if (
            activeUser &&
            canScanStudentQr(activeUser) &&
            now - lastClassCacheAtRef.current >= CLASS_CACHE_REFRESH_COOLDOWN_MS
          ) {
            lastClassCacheAtRef.current = now;
            void refreshMobileClassListCache();
          }
          if (activeUser) {
            void prefetchMobileOfflineBundle(activeUser);
          }
          void getUnsyncedCount().then((cnt) => {
            if (cnt > 0 && isMountedRef.current) {
              void syncNow(false);
            }
          });
        }
      })
      .catch(() => {});

    const handleConnectivityUpdate = (onlineNow: boolean) => {
      if (!isMountedRef.current) return;
      setDeviceConnectivityHint(onlineNow);
      const cameBackOnline = (!isOnlineRef.current || wasOfflineRef.current) && onlineNow;
      isOnlineRef.current = onlineNow;
      wasOfflineRef.current = !onlineNow;
      setIsOnline(onlineNow);
      if (cameBackOnline) {
        void handleReconnect();
      }
    };

    const netInfo = getNetInfoModule();
    let unsubscribeNetInfo: (() => void) | null = null;
    let expoNetSub: { remove: () => void } | null = null;
    if (netInfo && typeof netInfo.addEventListener === 'function') {
      unsubscribeNetInfo = netInfo.addEventListener((state) => {
        handleConnectivityUpdate(evaluateNetworkOnline(state));
      });
    } else {
      expoNetSub = Network.addNetworkStateListener((state) => {
        handleConnectivityUpdate(evaluateNetworkOnline(state));
      });
    }

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active' || !isMountedRef.current) return;
      void isDeviceConnected()
        .then((onlineNow) => {
          if (!isMountedRef.current) return;
          setDeviceConnectivityHint(onlineNow);
          isOnlineRef.current = onlineNow;
          wasOfflineRef.current = !onlineNow;
          setIsOnline(onlineNow);
          if (onlineNow) {
            void handleReconnect();
          } else {
            void refreshCounts();
          }
        })
        .catch(() => {});
    });

    const queueSub = DeviceEventEmitter.addListener(OFFLINE_QUEUE_CHANGED_EVENT, () => {
      void refreshCounts();
    });

    const retryTimer = setInterval(() => {
      if (!isMountedRef.current || syncingRef.current || !userRef.current) {
        return;
      }
      void getUnsyncedCount()
        .then(async (cnt) => {
          if (cnt <= 0 || !isMountedRef.current) return;
          // Always re-check live radio state when unsynced records exist so missed Android
          // reconnect callbacks never leave queued scans or GPS pings stranded offline.
          const onlineNow = await isDeviceConnected();
          if (!isMountedRef.current) return;
          setDeviceConnectivityHint(onlineNow);
          const cameOnline = !isOnlineRef.current && onlineNow;
          isOnlineRef.current = onlineNow;
          wasOfflineRef.current = !onlineNow;
          setIsOnline(onlineNow);
          if (!onlineNow) return;
          if (cameOnline) {
            void handleReconnect();
          } else {
            void syncNow(true);
          }
        })
        .catch(() => {});
    }, PERIODIC_RETRY_INTERVAL_MS);

    return () => {
      unsubscribeNetInfo?.();
      expoNetSub?.remove();
      appStateSub.remove();
      queueSub.remove();
      clearInterval(retryTimer);
      if (followUpTimerRef.current) {
        clearTimeout(followUpTimerRef.current);
        followUpTimerRef.current = null;
      }
    };
  }, [userId, refreshCounts, syncNow, handleReconnect]);

  return (
    <OfflineSyncContext.Provider
      value={{
        isOnline,
        isSyncing,
        pendingCount,
        pendingQrCount,
        pendingPingCount,
        syncNow,
        refreshCounts,
      }}
    >
      {children}
    </OfflineSyncContext.Provider>
  );
};

export function useOfflineSync(): OfflineSyncContextValue {
  return useContext(OfflineSyncContext);
}
