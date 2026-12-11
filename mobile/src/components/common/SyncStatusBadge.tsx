// AttendSure Mobile - Connection & Offline Sync Status Badge
// File: D:\AttendSure\mobile\src\components\common\SyncStatusBadge.tsx

import React, { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import { useOfflineSync } from '../../context/OfflineSyncContext';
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
  const { isOnline, isSyncing, pendingQrCount, syncNow } = useOfflineSync();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const pendingCount = pendingQrCount;

  const isAllSynced = isOnline && !isSyncing && pendingCount === 0;
  const label = isSyncing
    ? `Syncing ${pendingCount} ${pendingCount === 1 ? 'record' : 'records'}...`
    : pendingCount > 0
      ? `Offline — Saved on This Device (${pendingCount} pending)`
      : isOnline
        ? 'Online — All Synced'
        : 'Offline — Saved on This Device (0 pending)';

  const containerColors = isSyncing
    ? { bg: palette.surfaceSubtle, border: palette.primary, text: palette.primary }
    : isAllSynced
      ? { bg: palette.successLight, border: palette.success, text: palette.success }
      : { bg: palette.warningLight, border: palette.warning, text: palette.warning };

  const canTapSync = !isSyncing && (pendingCount > 0 || !isOnline);

  const handlePress = async () => {
    if (!canTapSync) return;
    const res = await syncNow(true);
    onSyncComplete?.(res.synced, res.remaining);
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
          numberOfLines={1}
        >
          {label}
        </Text>
      </View>

      {!isSyncing && pendingCount > 0 && (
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
    },
    labelTextCompact: {
      fontSize: fonts.xs,
    },
    tapChip: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
    },
    tapChipText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
    },
  });

export default SyncStatusBadge;
