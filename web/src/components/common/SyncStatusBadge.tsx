// AttendSure Web - Connection & Offline Sync Status Badge
// File: D:\AttendSure\web\src\components\common\SyncStatusBadge.tsx

import React, { useEffect, useRef } from 'react';
import { CloudCheck, CloudOff, RefreshCw } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { canScanStudents, getCurrentUserFromStorage } from '../../utils/permissions';
import { refreshDesktopClassListCache, useDesktopSyncStatus } from '../../utils/offlineSync';

export interface SyncStatusBadgeProps {
  isSystemOnline?: boolean;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({ isSystemOnline = true }) => {
  const { tokens, brand } = useTheme();
  const { isOnline, isSyncing, pendingCount, syncNow } = useDesktopSyncStatus(isSystemOnline);
  const warmedCacheRef = useRef(false);

  useEffect(() => {
    if (!isOnline || warmedCacheRef.current) return;
    const currentUser = getCurrentUserFromStorage();
    if (!currentUser || !canScanStudents(currentUser)) return;
    warmedCacheRef.current = true;
    void refreshDesktopClassListCache();
  }, [isOnline]);

  const label = isSyncing
    ? `Syncing ${pendingCount} ${pendingCount === 1 ? 'record' : 'records'}...`
    : pendingCount > 0
      ? `Offline — Saved on This Device (${pendingCount} pending)`
      : isOnline
        ? 'Online — All Synced'
        : 'Offline — Saved on This Device (0 pending)';

  const isSyncedClean = isOnline && !isSyncing && pendingCount === 0;
  const bgColor = isSyncing
    ? tokens.primaryLight
    : isSyncedClean
      ? tokens.successLight
      : tokens.warningLight;
  const borderColor = isSyncing
    ? brand.primary
    : isSyncedClean
      ? brand.success
      : brand.warning;
  const textColor = isSyncing
    ? brand.primary
    : isSyncedClean
      ? brand.success
      : brand.warning;

  const canClickToSync = !isSyncing && pendingCount > 0;

  return (
    <button
      type="button"
      onClick={() => {
        if (canClickToSync) {
          void syncNow();
        }
      }}
      disabled={!canClickToSync}
      title={
        canClickToSync
          ? 'Click to upload pending offline scans now'
          : isSyncedClean
            ? 'Connected to the school server with all attendance records synced'
            : 'Scans taken while offline stay safely stored on this computer and upload automatically once connected'
      }
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '5px 11px',
        borderRadius: 999,
        border: `1px solid ${borderColor}`,
        backgroundColor: bgColor,
        color: textColor,
        fontSize: '0.73rem',
        fontWeight: 800,
        cursor: canClickToSync ? 'pointer' : 'default',
        whiteSpace: 'nowrap',
      }}
    >
      {isSyncing ? (
        <RefreshCw size={13} className="animate-spin" />
      ) : isSyncedClean ? (
        <CloudCheck size={13} />
      ) : (
        <CloudOff size={13} />
      )}
      <span>{label}</span>
    </button>
  );
};

export default SyncStatusBadge;
