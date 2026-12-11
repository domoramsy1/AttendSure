// AttendSure Mobile - Notifications Center Sheet Modal
// File: D:\AttendSure\mobile\src\components\common\NotificationsSheetModal.tsx

import React, { useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import {
  formatMobileBadgeCount,
  type MobileNotificationItem,
} from '../../types/notifications';

interface NotificationsSheetModalProps {
  visible: boolean;
  items: MobileNotificationItem[];
  totalUnread: number;
  badgeCounts: Record<string, number>;
  categoryLabels?: Record<string, string>;
  onClose: () => void;
  onSelectNotification: (mobileTabKey: string, serverCategory: string) => void;
  onMarkAllSeen: () => void;
}

const DEFAULT_TAB_LABELS: Record<string, string> = {
  dtr: 'Daily Time Record',
  gate_pass: 'Exit Passes',
  geofence: 'Campus Alerts',
  class_list: 'Cutting Monitor',
  sardo_safety: 'SARDO & Risk',
  users: 'User Accounts',
  calendar: 'School Notices',
};

export const NotificationsSheetModal: React.FC<NotificationsSheetModalProps> = ({
  visible,
  items,
  totalUnread,
  badgeCounts,
  categoryLabels = {},
  onClose,
  onSelectNotification,
  onMarkAllSeen,
}) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const panelWidth = Math.min(372, Math.max(280, screenWidth - 24));

  const unreadItems = useMemo(() => items.filter((it) => !it.is_seen), [items]);
  const seenItems = useMemo(() => items.filter((it) => it.is_seen), [items]);

  const summaryChips = useMemo(() => {
    const mobileToCat: Record<string, string> = {
      dtr: 'dtr',
      gate_pass: 'gate-passes',
      geofence: 'geofence',
      class_list: 'advisory-monitor',
      sardo_safety: 'impact',
      users: 'users',
      calendar: 'dashboard',
    };
    return Object.entries(badgeCounts)
      .filter(([, count]) => Number(count || 0) > 0)
      .map(([mobileTab, count]) => {
        const cat = mobileToCat[mobileTab] || mobileTab;
        return {
          mobileTab,
          category: cat,
          count: Number(count || 0),
          label: categoryLabels[cat] || DEFAULT_TAB_LABELS[mobileTab] || 'Updates',
        };
      });
  }, [badgeCounts, categoryLabels]);

  const getSeverityColors = (severity: MobileNotificationItem['severity']) => {
    if (severity === 'danger') {
      return { color: palette.danger, bg: palette.dangerLight, icon: 'alert-circle' as const };
    }
    if (severity === 'warning') {
      return { color: palette.warning, bg: palette.warningLight, icon: 'time' as const };
    }
    if (severity === 'success') {
      return { color: palette.success, bg: palette.successLight, icon: 'checkmark-circle' as const };
    }
    return { color: palette.primary, bg: palette.primarySoft, icon: 'information-circle' as const };
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.backdrop,
          {
            paddingTop: Math.max(insets.top, 10) + 52,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={onClose}
        />
        <View style={[styles.popoverCard, { width: panelWidth }]}>
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <Text style={styles.headerTitle}>Notifications</Text>
              {totalUnread > 0 && (
                <View style={styles.unreadPill}>
                  <Text style={styles.unreadPillText}>
                    {formatMobileBadgeCount(totalUnread)} new
                  </Text>
                </View>
              )}
            </View>
            <View style={styles.headerActions}>
              {totalUnread > 0 && (
                <TouchableOpacity
                  style={styles.markAllBtn}
                  onPress={onMarkAllSeen}
                  activeOpacity={0.75}
                >
                  <Ionicons name="checkmark-done" size={14} color={palette.primary} />
                  <Text style={styles.markAllText}>Mark all seen</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.closeBtn}
                onPress={onClose}
                accessibilityLabel="Close notifications"
              >
                <Ionicons name="close" size={18} color={palette.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          {/* All / Unread Filter Pills (Right-side Notifications style) */}
          <View style={styles.filterPillsRow}>
            <TouchableOpacity
              style={[
                styles.filterPill,
                filterMode === 'all' && styles.filterPillActive,
              ]}
              onPress={() => setFilterMode('all')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.filterPillText,
                  filterMode === 'all' && styles.filterPillTextActive,
                ]}
              >
                All
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.filterPill,
                filterMode === 'unread' && styles.filterPillActive,
              ]}
              onPress={() => setFilterMode('unread')}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.filterPillText,
                  filterMode === 'unread' && styles.filterPillTextActive,
                ]}
              >
                Unread{unreadItems.length > 0 ? ` (${unreadItems.length})` : ''}
              </Text>
            </TouchableOpacity>
          </View>

          {summaryChips.length > 0 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
              style={styles.chipsScroll}
            >
              {summaryChips.map((chip) => (
                <TouchableOpacity
                  key={chip.mobileTab}
                  style={styles.summaryChip}
                  activeOpacity={0.8}
                  onPress={() => onSelectNotification(chip.mobileTab, chip.category)}
                >
                  <Text style={styles.summaryChipLabel}>{chip.label}</Text>
                  <View style={styles.summaryChipCount}>
                    <Text style={styles.summaryChipCountText}>
                      {formatMobileBadgeCount(chip.count)}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))}
            </ScrollView>
          )}

          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {items.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="checkmark-done-circle-outline" size={34} color={palette.success} />
                <Text style={styles.emptyTitle}>All caught up</Text>
                <Text style={styles.emptySub}>
                  No pending approvals or new school notices right now.
                </Text>
              </View>
            ) : filterMode === 'unread' && unreadItems.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="checkmark-circle-outline" size={32} color={palette.success} />
                <Text style={styles.emptyTitle}>No unread notifications</Text>
                <Text style={styles.emptySub}>
                  Switch to All to view earlier notices.
                </Text>
              </View>
            ) : (
              <>
                {unreadItems.length > 0 && (
                  <>
                    <Text style={styles.sectionDivider}>New</Text>
                    {unreadItems.map((item) => {
                      const sev = getSeverityColors(item.severity);
                      return (
                        <TouchableOpacity
                          key={item.id}
                          style={styles.notifCard}
                          activeOpacity={0.8}
                          onPress={() => onSelectNotification(item.mobile_tab_key, item.category)}
                        >
                          <View style={[styles.notifAvatarCircle, { backgroundColor: sev.bg }]}>
                            <Ionicons name={sev.icon} size={19} color={sev.color} />
                          </View>
                          <View style={styles.notifBody}>
                            <Text style={styles.notifTitle} numberOfLines={2}>
                              {item.title}
                            </Text>
                            <Text style={styles.notifMessage} numberOfLines={3}>
                              {item.message}
                            </Text>
                            <View style={styles.notifMetaRow}>
                              <Ionicons name="time-outline" size={12} color={palette.primary} />
                              <Text style={styles.notifTimeUnread}>{item.time_label}</Text>
                            </View>
                          </View>
                          <View style={[styles.unreadDot, { backgroundColor: sev.color }]} />
                        </TouchableOpacity>
                      );
                    })}
                  </>
                )}

                {filterMode === 'all' && seenItems.length > 0 && (
                  <>
                    <Text style={styles.sectionDivider}>Earlier</Text>
                    {seenItems.map((item) => (
                      <TouchableOpacity
                        key={item.id}
                        style={styles.seenCard}
                        activeOpacity={0.8}
                        onPress={() => onSelectNotification(item.mobile_tab_key, item.category)}
                      >
                        <View style={styles.seenAvatarCircle}>
                          <Ionicons
                            name="notifications-outline"
                            size={17}
                            color={palette.textMuted}
                          />
                        </View>
                        <View style={styles.notifBody}>
                          <Text style={styles.seenTitle} numberOfLines={2}>
                            {item.title}
                          </Text>
                          <Text style={styles.seenMessage} numberOfLines={2}>
                            {item.message}
                          </Text>
                          <Text style={styles.notifTime}>{item.time_label}</Text>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </>
                )}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.35)',
      justifyContent: 'flex-start',
      alignItems: 'flex-end',
      paddingHorizontal: 12,
    },
    popoverCard: {
      backgroundColor: palette.surface,
      borderRadius: 16,
      maxHeight: '82%',
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingTop: 14,
      overflow: 'hidden',
      ...Platform.select({
        ios: {
          shadowColor: palette.shadowColor,
          shadowOffset: { width: 0, height: 10 },
          shadowOpacity: 0.24,
          shadowRadius: 20,
        },
        android: { elevation: 12 },
      }),
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingBottom: 8,
    },
    headerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    headerTitle: {
      fontSize: fonts.xl,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    unreadPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.danger,
    },
    unreadPillText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    markAllBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.primarySoft,
    },
    markAllText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
    closeBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: palette.surfaceSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    filterPillsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    filterPill: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: 'transparent',
    },
    filterPillActive: {
      backgroundColor: palette.primarySoft,
    },
    filterPillText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textSecondary,
    },
    filterPillTextActive: {
      color: palette.primary,
    },
    chipsScroll: {
      flexGrow: 0,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
      backgroundColor: palette.surfaceSubtle,
    },
    chipsRow: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      gap: 8,
    },
    summaryChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: palette.dangerLight,
      borderWidth: 1,
      borderColor: palette.danger,
    },
    summaryChipLabel: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.danger,
    },
    summaryChipCount: {
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      paddingHorizontal: 5,
      backgroundColor: palette.danger,
      alignItems: 'center',
      justifyContent: 'center',
    },
    summaryChipCountText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    listScroll: {
      flexGrow: 0,
    },
    listContent: {
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 4,
    },
    emptyBox: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 30,
      paddingHorizontal: 16,
      gap: 6,
    },
    emptyTitle: {
      fontSize: fonts.md,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    emptySub: {
      fontSize: fonts.xs,
      color: palette.textMuted,
      textAlign: 'center',
    },
    notifCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 10,
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
    },
    notifAvatarCircle: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    seenAvatarCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: palette.surfaceSubtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    notifBody: {
      flex: 1,
      gap: 2,
    },
    notifTitle: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    unreadDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
    },
    notifMessage: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      lineHeight: 17,
    },
    notifMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    notifTimeUnread: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
    notifTime: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.bold,
      color: palette.textMuted,
      marginTop: 2,
    },
    sectionDivider: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
      marginTop: 6,
      marginBottom: 2,
      paddingHorizontal: 6,
    },
    seenCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 10,
      borderRadius: 12,
      backgroundColor: 'transparent',
      opacity: 0.85,
    },
    seenTitle: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.bold,
      color: palette.textPrimary,
    },
    seenMessage: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
    },
  });

export default NotificationsSheetModal;
