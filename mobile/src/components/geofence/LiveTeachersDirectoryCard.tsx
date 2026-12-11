// AttendSure Mobile - Live Teachers Campus Directory & Phone Health Card
// File: D:\AttendSure\mobile\src\components\geofence\LiveTeachersDirectoryCard.tsx

import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useThemeMode } from '../../context/ThemeContext';
import { isSafeUrl, type ThemePalette } from '../../constants/theme';
import { formatBatteryLabel, formatNetworkLabel } from '../../utils/alertLabels';
import { formatDistanceLabel } from './geofenceShared';

export interface LiveTeachersDirectoryCardProps {
  liveTeachers: any[];
  serverBase: string;
  allowResetPhone: boolean;
  onResetTeacherPhone: (teacherId: number, teacherName: string) => void;
}

export const LiveTeachersDirectoryCard: React.FC<LiveTeachersDirectoryCardProps> = ({
  liveTeachers,
  serverBase,
  allowResetPhone,
  onResetTeacherPhone,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  if (liveTeachers.length === 0) return null;

  return (
    <View style={styles.card}>
      <Text style={styles.cardLabel}>LIVE TEACHERS ON CAMPUS ({liveTeachers.length})</Text>
      {liveTeachers.map((t) => {
        const rawImg = t.photo_url || t.photo || null;
        const imgCandidate =
          typeof rawImg === 'string' && rawImg.trim()
            ? rawImg.startsWith('http') || rawImg.startsWith('data:')
              ? rawImg.trim()
              : serverBase
                ? `${serverBase.replace(/\/+$/, '')}/${rawImg.replace(/^\/+/, '')}`
                : ''
            : '';
        const avatarUri = isSafeUrl(imgCandidate) ? imgCandidate : null;
        const isSignalLostRow = Boolean(
          t.has_signal_lost || t.status === 'SIGNAL_LOST' || t.zone_status === 'SIGNAL_LOST'
        );
        const inside = !isSignalLostRow && Boolean(t.is_inside);
        const isLoafingRow =
          !isSignalLostRow &&
          (t.zone_status === 'LOAFING_ALERT' || t.status === 'PERIMETER_BREACH');
        const isAuthPassRow =
          !isSignalLostRow &&
          (t.zone_status === 'AUTHORIZED_OUTSIDE' || t.status === 'AUTHORIZED_LEAVE');
        const isAwayOffDuty =
          !isSignalLostRow &&
          !inside &&
          !isLoafingRow &&
          !isAuthPassRow &&
          t.latitude !== null &&
          t.latitude !== undefined;
        const badgeBg = isSignalLostRow
          ? palette.warningLight
          : inside
            ? palette.successLight
            : isLoafingRow
              ? palette.dangerLight
              : isAuthPassRow
                ? palette.infoLight
                : isAwayOffDuty
                  ? palette.warningLight
                  : palette.surfaceSubtle;
        const badgeColor = isSignalLostRow
          ? palette.warning
          : inside
            ? palette.success
            : isLoafingRow
              ? palette.danger
              : isAuthPassRow
                ? palette.info
                : isAwayOffDuty
                  ? palette.warning
                  : palette.textMuted;
        const friendlyStatus = isSignalLostRow
          ? 'SIGNAL LOST'
          : inside
            ? 'ON CAMPUS'
            : isLoafingRow
              ? 'OUTSIDE CAMPUS'
              : isAuthPassRow
                ? 'OFFICIAL EXIT PASS'
                : isAwayOffDuty
                  ? 'OUTSIDE (OFF DUTY)'
                  : 'OFF DUTY';

        const hasPhoneHealth =
          t.battery_percent !== null && t.battery_percent !== undefined
            ? true
            : Boolean(t.network_type && t.network_type !== 'UNKNOWN') || t.is_gps_enabled === false;
        const isLowBattery = typeof t.battery_percent === 'number' && t.battery_percent <= 20;
        const netCode = String(t.network_type || '').toUpperCase();
        const netIcon: keyof typeof Ionicons.glyphMap =
          netCode === 'WIFI'
            ? 'wifi-outline'
            : netCode === 'CELLULAR'
              ? 'cellular-outline'
              : netCode === 'NONE'
                ? 'cloud-offline-outline'
                : 'radio-outline';
        const batteryIcon: keyof typeof Ionicons.glyphMap = t.is_charging
          ? 'battery-charging-outline'
          : isLowBattery
            ? 'battery-dead-outline'
            : 'battery-half-outline';

        return (
          <View key={String(t.teacher_id || t.id)} style={styles.teacherRowCard}>
            <View style={styles.teacherRowTop}>
              <View style={styles.teacherAvatarCircle}>
                {avatarUri ? (
                  <Image
                    source={{ uri: avatarUri }}
                    style={{ width: '100%', height: '100%' }}
                    contentFit="cover"
                  />
                ) : (
                  <Ionicons name="person" size={18} color={palette.primary} />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.alertTitle} numberOfLines={1}>
                  {t.teacher_name || t.full_name || 'Teacher'}
                </Text>
                <Text style={styles.alertSub}>
                  {t.distance_meters !== null && t.distance_meters !== undefined
                    ? `${formatDistanceLabel(t.distance_meters)} away • `
                    : ''}
                  {t.last_seen === 'No ping yet'
                    ? 'Not checked in yet'
                    : t.last_seen || 'Not checked in yet'}
                  {t.is_online ? ' • Online' : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <View style={[styles.statusBadge, { backgroundColor: badgeBg }]}>
                  <Text style={[styles.statusBadgeText, { color: badgeColor }]}>
                    {friendlyStatus}
                  </Text>
                </View>
                {allowResetPhone &&
                  Boolean(t.has_bound_device || t.is_device_bound || t.bound_device_id) && (
                    <TouchableOpacity
                      onPress={() =>
                        onResetTeacherPhone(
                          Number(t.teacher_id || t.id),
                          String(t.teacher_name || t.full_name || 'Teacher')
                        )
                      }
                    >
                      <Text style={styles.resetPhoneText}>Reset Phone</Text>
                    </TouchableOpacity>
                  )}
              </View>
            </View>

            {(Boolean(t.is_clocked_in) || hasPhoneHealth) && (
              <View style={styles.healthPillRow}>
                {typeof t.battery_percent === 'number' && (
                  <View
                    style={[
                      styles.healthPill,
                      {
                        backgroundColor: isLowBattery
                          ? palette.dangerLight
                          : t.is_charging
                            ? palette.successLight
                            : palette.surfaceSubtle,
                        borderColor: isLowBattery ? palette.danger : palette.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={batteryIcon}
                      size={12}
                      color={
                        isLowBattery
                          ? palette.danger
                          : t.is_charging
                            ? palette.success
                            : palette.textSecondary
                      }
                    />
                    <Text
                      style={[
                        styles.healthPillText,
                        {
                          color: isLowBattery
                            ? palette.danger
                            : t.is_charging
                              ? palette.success
                              : palette.textSecondary,
                        },
                      ]}
                    >
                      {formatBatteryLabel(t.battery_percent, t.is_charging)}
                    </Text>
                  </View>
                )}

                {t.network_type && t.network_type !== 'UNKNOWN' && (
                  <View
                    style={[
                      styles.healthPill,
                      {
                        backgroundColor:
                          netCode === 'NONE' ? palette.warningLight : palette.surfaceSubtle,
                        borderColor: netCode === 'NONE' ? palette.warning : palette.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={netIcon}
                      size={12}
                      color={netCode === 'NONE' ? palette.warning : palette.primary}
                    />
                    <Text
                      style={[
                        styles.healthPillText,
                        {
                          color: netCode === 'NONE' ? palette.warning : palette.textSecondary,
                        },
                      ]}
                    >
                      {formatNetworkLabel(t.network_type)}
                    </Text>
                  </View>
                )}

                {typeof t.is_gps_enabled === 'boolean' && (
                  <View
                    style={[
                      styles.healthPill,
                      {
                        backgroundColor: t.is_gps_enabled
                          ? palette.successLight
                          : palette.dangerLight,
                        borderColor: t.is_gps_enabled ? palette.success : palette.danger,
                      },
                    ]}
                  >
                    <Ionicons
                      name={t.is_gps_enabled ? 'location-outline' : 'location-sharp'}
                      size={12}
                      color={t.is_gps_enabled ? palette.success : palette.danger}
                    />
                    <Text
                      style={[
                        styles.healthPillText,
                        { color: t.is_gps_enabled ? palette.success : palette.danger },
                      ]}
                    >
                      {t.is_gps_enabled ? 'GPS On' : 'GPS Off'}
                    </Text>
                  </View>
                )}

                {t.is_low_power_mode === true && (
                  <View
                    style={[
                      styles.healthPill,
                      { backgroundColor: palette.warningLight, borderColor: palette.warning },
                    ]}
                  >
                    <Ionicons name="leaf-outline" size={12} color={palette.warning} />
                    <Text style={[styles.healthPillText, { color: palette.warning }]}>
                      Battery Saver
                    </Text>
                  </View>
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 12,
    },
    cardLabel: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textMuted,
      letterSpacing: 0.5,
    },
    teacherRowCard: {
      paddingVertical: 10,
      borderTopWidth: 1,
      borderTopColor: palette.border,
      gap: 8,
    },
    teacherRowTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    teacherAvatarCircle: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: palette.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    alertTitle: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    alertSub: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      marginTop: 2,
    },
    statusBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
    },
    statusBadgeText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
    },
    resetPhoneText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.bold,
      color: palette.warning,
    },
    healthPillRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingLeft: 46,
    },
    healthPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      borderWidth: 1,
    },
    healthPillText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.bold,
    },
  });

export default LiveTeachersDirectoryCard;
