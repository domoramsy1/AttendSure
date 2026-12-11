// AttendSure Mobile - Global Network & Automatic Offline Queue Sync Context
// File: D:\AttendSure\mobile\src\context\OfflineSyncContext.tsx

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter, type AppStateStatus } from 'react-native';
import * as Network from 'expo-network';
import { useAuth, type AuthenticatedUser } from './AuthContext';
import { getValidAccessToken } from '../api/client';
import { canScanStudentQr } from '../utils/permissions';
import {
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
  syncNow: (forceAttempt?: boolean) => Promise<SyncNowResult>;
  refreshCounts: () => Promise<void>;
}

const OfflineSyncContext = createContext<OfflineSyncContextValue>({
  isOnline: true,
  isSyncing: false,
  pendingCount: 0,
  pendingQrCount: 0,
  syncNow: async () => ({ synced: 0, alreadySynced: 0, rejected: 0, remaining: 0 }),
  refreshCounts: async () => {},
});

const RECONNECT_COOLDOWN_MS = 5000;
const CLASS_CACHE_REFRESH_COOLDOWN_MS = 45000;
const FOLLOW_UP_RETRY_DELAY_MS = 3000;
const PERIODIC_RETRY_INTERVAL_MS = 12000;

/**
 * Evaluates Android & iOS connectivity safely.
 * On Android, `isInternetReachable` often stays `false` or `null` briefly (or indefinitely
 * on some carriers) right after disabling Airplane Mode even though the cellular/Wi-Fi radio
 * can reach the school server. Only treat the device as offline when disconnected or type=NONE.
 */
function evaluateNetworkOnline(state: Network.NetworkState): boolean {
  if (state.type === Network.NetworkStateType.NONE) return false;
  if (state.isConnected === false) return false;
  return Boolean(state.isConnected);
}

export const OfflineSyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, refreshUser } = useAuth();
  const userId = user?.id ?? null;

  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [pendingQrCount, setPendingQrCount] = useState<number>(0);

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

  const refreshCounts = useCallback(async () => {
    try {
      const [total, qrScans] = await Promise.all([getUnsyncedCount(), getQueuedQrScans()]);
      if (isMountedRef.current) {
        setPendingCount(total);
        setPendingQrCount(qrScans.length);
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
        const netState = await Network.getNetworkStateAsync().catch(() => null);
        if (netState) {
          const connected = evaluateNetworkOnline(netState);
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
        }

        // Silently ensure JWT access token is fresh before uploading offline scans
        await getValidAccessToken(false).catch(() => null);

        // 1. Upload queued student QR scans FIRST & independently so GPS pings never block them
        const qrRes = await syncOfflineQrScans();

        // 2. Await general actions / GPS pings flush so spinners and reconnect retries track full queue state
        const otherRes = await syncOfflineQueue({ skipQrSync: true }).catch(() => ({
          synced: 0,
          failed: 0,
          remaining: 0,
        }));

        await refreshCounts();

        if (qrRes.synced > 0 || otherRes.synced > 0) {
          isOnlineRef.current = true;
          if (isMountedRef.current) setIsOnline(true);
        }

        const latestUnsynced = await getUnsyncedCount().catch(async () =>
          (await getQueuedQrScans().catch(() => [])).length
        );
        return {
          synced: qrRes.synced + otherRes.synced,
          alreadySynced: qrRes.alreadySynced,
          rejected: qrRes.rejected,
          remaining: latestUnsynced,
          errorMessage: qrRes.errorMessage,
        };
      } catch {
        const current = await getUnsyncedCount().catch(() => 0);
        return {
          synced: 0,
          alreadySynced: 0,
          rejected: 0,
          remaining: current,
          errorMessage: 'Could not reach the school server yet. Saved scans will retry automatically.',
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
    followUpTimerRef.current = setTimeout(() => {
      followUpTimerRef.current = null;
      if (!isMountedRef.current || !userRef.current) return;
      void getUnsyncedCount().then((cnt) => {
        if (cnt > 0 && isMountedRef.current) {
          void syncNow(true);
        }
      });
    }, FOLLOW_UP_RETRY_DELAY_MS);
  }, [syncNow]);

  const handleReconnect = useCallback(async () => {
    const activeUser = userRef.current;
    if (!activeUser) return;

    const now = Date.now();
    if (now - lastReconnectAtRef.current < RECONNECT_COOLDOWN_MS) {
      // Still allow pending sync to retry cleanly after radio stabilizes
      const pending = await getUnsyncedCount().catch(() => 0);
      if (pending > 0) {
        scheduleFollowUpSync();
      }
      return;
    }
    lastReconnectAtRef.current = now;

    await getValidAccessToken(false).catch(() => null);
    void refreshUserRef.current();

    if (
      canScanStudentQr(activeUser) &&
      now - lastClassCacheAtRef.current >= CLASS_CACHE_REFRESH_COOLDOWN_MS
    ) {
      lastClassCacheAtRef.current = now;
      void refreshMobileClassListCache();
    }

    const pending = await getUnsyncedCount().catch(() => 0);
    if (pending > 0) {
      const firstTry = await syncNow(true);
      // On Android, cellular DNS/TLS can take 2-3 seconds after turning Airplane Mode off
      if (firstTry.remaining > 0 && isMountedRef.current) {
        scheduleFollowUpSync();
      }
    } else {
      await refreshCounts();
    }
  }, [syncNow, refreshCounts, scheduleFollowUpSync]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (followUpTimerRef.current) {
        clearTimeout(followUpTimerRef.current);
        followUpTimerRef.current = null;
      }
    };
  }, []);

  // Run only when the signed-in userId changes — NEVER re-run on identical user object refreshes
  useEffect(() => {
    if (!userId) {
      setPendingCount(0);
      setPendingQrCount(0);
      lastReconnectAtRef.current = 0;
      lastClassCacheAtRef.current = 0;
      return;
    }

    void refreshCounts();

    void Network.getNetworkStateAsync()
      .then((state) => {
        if (!isMountedRef.current) return;
        const onlineNow = evaluateNetworkOnline(state);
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
          void getUnsyncedCount().then((cnt) => {
            if (cnt > 0 && isMountedRef.current) {
              void syncNow(false);
            }
          });
        }
      })
      .catch(() => {});

    const netSub = Network.addNetworkStateListener((state) => {
      if (!isMountedRef.current) return;
      const onlineNow = evaluateNetworkOnline(state);
      const cameBackOnline = (!isOnlineRef.current || wasOfflineRef.current) && onlineNow;
      isOnlineRef.current = onlineNow;
      wasOfflineRef.current = !onlineNow;
      setIsOnline(onlineNow);

      if (cameBackOnline) {
        void handleReconnect();
      }
    });

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState !== 'active' || !isMountedRef.current) return;
      void Network.getNetworkStateAsync()
        .then((state) => {
          if (!isMountedRef.current) return;
          const onlineNow = evaluateNetworkOnline(state);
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

    // Periodic safety poll: checks live network state fresh and flushes any pending offline scans
    const retryTimer = setInterval(() => {
      if (!isMountedRef.current || syncingRef.current || !userRef.current) return;
      void getUnsyncedCount().then(async (cnt) => {
        if (cnt <= 0 || !isMountedRef.current) return;
        const freshState = await Network.getNetworkStateAsync().catch(() => null);
        if (!isMountedRef.current) return;
        if (freshState) {
          const onlineNow = evaluateNetworkOnline(freshState);
          isOnlineRef.current = onlineNow;
          wasOfflineRef.current = !onlineNow;
          setIsOnline(onlineNow);
          if (!onlineNow) return;
        }
        void syncNow(false);
      });
    }, PERIODIC_RETRY_INTERVAL_MS);

    return () => {
      netSub.remove();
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
