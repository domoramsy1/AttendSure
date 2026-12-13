// AttendSure Mobile - Connection & Offline Sync Status Badge
// File: D:\AttendSure\mobile\src\components\common\SyncStatusBadge.tsx

import React, { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import { useOfflineSync } from '../../context/OfflineSyncContext';
import { showNotice } from '../../utils/helpers';
import type { ThemePalette } from '../../constants/theme';

export interface SyncStatusBadgeProps {
  compact?: boolean;
  onSyncComplete?: (synced: number, remaining: number) => void;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({
  compact = false,
  onSyncComplete,
}) => {
  const { palette, fonts } = useThemeMode();
  const { isOnline, isSyncing, pendingCount, syncNow } = useOfflineSync();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const isAllSynced = isOnline && !isSyncing && pendingCount === 0;
  const label = isSyncing
    ? `Syncing ${pendingCount} saved ${pendingCount === 1 ? 'record' : 'records'}...`
    : !isOnline
      ? compact
        ? `Offline Mode${pendingCount > 0 ? ` (${pendingCount} saved)` : ' — Saved data'}`
        : pendingCount > 0
          ? `Offline Mode — Showing saved data on this device (${pendingCount} queued). Changes will sync automatically when internet returns`
          : 'Offline Mode — Showing saved data on this device. Changes will sync automatically when internet returns'
      : pendingCount > 0
        ? `Online — ${pendingCount} saved ${pendingCount === 1 ? 'record' : 'records'} ready to sync`
        : 'Online — All Synced';

  const containerColors = isSyncing
    ? { bg: palette.surfaceSubtle, border: palette.primary, text: palette.primary }
    : isAllSynced
      ? { bg: palette.successLight, border: palette.success, text: palette.success }
      : { bg: palette.warningLight, border: palette.warning, text: palette.warning };

  const canTapSync = !isSyncing && (pendingCount > 0 || !isOnline);

  const handlePress = async () => {
    if (!canTapSync) return;
    const hadPending = pendingCount > 0;
    const res = await syncNow(true);
    if (onSyncComplete) {
      onSyncComplete(res.synced, res.remaining);
      return;
    }
    if (res.synced > 0) {
      showNotice(
        'Saved Data Uploaded',
        `Uploaded ${res.synced} saved ${res.synced === 1 ? 'record' : 'records'} to the school server.${res.remaining > 0 ? ` Remaining on phone: ${res.remaining}.` : ''}`
      );
    } else if (res.errorMessage && (hadPending || res.remaining > 0)) {
      showNotice('Offline Sync Status', res.errorMessage);
    }
  };

  return (
    <TouchableOpacity
      style={[
        styles.banner,
        compact && styles.bannerCompact,
        {
          backgroundColor: containerColors.bg,
          borderColor: containerColors.border,
        },
      ]}
      onPress={() => void handlePress()}
      disabled={!canTapSync}
      activeOpacity={0.78}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={styles.leftRow}>
        {isSyncing ? (
          <ActivityIndicator size="small" color={containerColors.text} />
        ) : (
          <Ionicons
            name={isAllSynced ? 'cloud-done-outline' : 'cloud-offline-outline'}
            size={compact ? 15 : 17}
            color={containerColors.text}
          />
        )}
        <Text
          style={[styles.labelText, compact && styles.labelTextCompact, { color: containerColors.text }]}
          numberOfLines={compact ? 1 : 2}
        >
          {label}
        </Text>
      </View>

      {!isSyncing && pendingCount > 0 && isOnline && (
        <View style={[styles.tapChip, { backgroundColor: palette.surface, borderColor: containerColors.border }]}>
          <Text style={[styles.tapChipText, { color: containerColors.text }]}>Sync Now</Text>
        </View>
      )}
    </TouchableOpacity>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingVertical: 9,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
    },
    bannerCompact: {
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: 10,
    },
    leftRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    labelText: {
      flex: 1,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      lineHeight: 16,
    },
    labelTextCompact: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
    },
    tapChip: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
    },
    tapChipText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
    },
  });

export default SyncStatusBadge;
