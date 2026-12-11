// AttendSure Mobile - Campus Alerts & Review Card
// File: D:\AttendSure\mobile\src\components\geofence\CampusAlertsCard.tsx

import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import { formatScanTime } from '../../utils/formatters';
import {
  getCampusAlertStatusLabel,
  getCampusAlertTypeLabel,
  MOBILE_ALERT_FILTER_OPTIONS,
} from '../../utils/alertLabels';
import ChipRow from '../common/ChipRow';
import type { LoafingAlertRow } from './geofenceShared';

export interface CampusAlertsCardProps {
  alerts: LoafingAlertRow[];
  filteredAlerts: LoafingAlertRow[];
  alertStatusFilter: 'ALL' | 'OPEN' | 'RESOLVED';
  onChangeStatusFilter: (val: 'ALL' | 'OPEN' | 'RESOLVED') => void;
  alertTypeFilter: string;
  onChangeTypeFilter: (val: string) => void;
  allowResolveAlerts: boolean;
  currentTeacherId?: number | null;
  isSuperuser?: boolean;
  runningAudit: boolean;
  onRunAudit: () => void;
  resolvingId: number | null;
  reviewRemarksByAlert: Record<number, string>;
  onChangeReviewRemarks: (alertId: number, value: string) => void;
  onResolveAlert: (incidentId: number, nextStatus: 'EXCUSED' | 'CONFIRMED_LOAFING') => void;
}

export const CampusAlertsCard: React.FC<CampusAlertsCardProps> = ({
  alerts,
  filteredAlerts,
  alertStatusFilter,
  onChangeStatusFilter,
  alertTypeFilter,
  onChangeTypeFilter,
  allowResolveAlerts,
  currentTeacherId = null,
  isSuperuser = false,
  runningAudit,
  onRunAudit,
  resolvingId,
  reviewRemarksByAlert,
  onChangeReviewRemarks,
  onResolveAlert,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  return (
    <View style={styles.card}>
      <View style={styles.cardRowBetween}>
        <Text style={styles.cardLabel}>
          CAMPUS ALERTS ({filteredAlerts.length}
          {alertTypeFilter !== 'ALL' || alertStatusFilter !== 'ALL' ? ` of ${alerts.length}` : ''})
        </Text>
        {allowResolveAlerts && (
          <TouchableOpacity
            style={[styles.auditRunBtn, runningAudit && { opacity: 0.65 }]}
            onPress={onRunAudit}
            disabled={runningAudit}
            activeOpacity={0.85}
          >
            {runningAudit ? (
              <ActivityIndicator size="small" color={palette.onPrimary} />
            ) : (
              <>
                <Ionicons name="shield-checkmark-outline" size={13} color={palette.onPrimary} />
                <Text style={styles.auditRunBtnText}>Run Campus Audit</Text>
              </>
            )}
          </TouchableOpacity>
        )}
      </View>

      <ChipRow<'ALL' | 'OPEN' | 'RESOLVED'>
        options={[
          { key: 'OPEN', label: 'Open' },
          { key: 'RESOLVED', label: 'Resolved' },
          { key: 'ALL', label: 'All Statuses' },
        ]}
        selected={alertStatusFilter}
        onSelect={onChangeStatusFilter}
      />

      <ChipRow
        options={MOBILE_ALERT_FILTER_OPTIONS.map((opt) => ({
          key: opt.key,
          label: opt.label,
        }))}
        selected={alertTypeFilter}
        onSelect={onChangeTypeFilter}
      />

      {filteredAlerts.length === 0 ? (
        <View style={styles.emptyBox}>
          <Ionicons name="shield-checkmark-outline" size={28} color={palette.success} />
          <Text style={styles.emptyText}>
            {alertStatusFilter === 'OPEN' && alertTypeFilter === 'ALL'
              ? 'No open campus alerts right now.'
              : 'No alerts match this filter.'}
          </Text>
        </View>
      ) : (
        filteredAlerts.map((al) => {
          const typeLabel = getCampusAlertTypeLabel(al.incident_type);
          const statusLabel = getCampusAlertStatusLabel(al.status, al.incident_type);
          const isSignalLost =
            String(al.incident_type || '').toUpperCase() === 'TEACHER_SIGNAL_LOST';
          const isOpen = String(al.status || 'OPEN').toUpperCase() === 'OPEN';
          const isOwnIncident =
            !isSuperuser &&
            currentTeacherId != null &&
            al.teacher_id != null &&
            Number(al.teacher_id) === Number(currentTeacherId);
          const badgeBg = !isOpen
            ? palette.successLight
            : isSignalLost
              ? palette.warningLight
              : palette.dangerLight;
          const badgeText = !isOpen
            ? palette.success
            : isSignalLost
              ? palette.warning
              : palette.danger;

          return (
            <View
              key={String(al.id)}
              style={[styles.alertRow, { flexDirection: 'column', alignItems: 'stretch', gap: 8 }]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.alertTitle}>{typeLabel}</Text>
                  <Text style={styles.alertSub}>
                    {al.person_name || 'Alert'} •{' '}
                    {al.detected_time || formatScanTime(al.detected_at)}
                  </Text>
                  {al.remarks ? (
                    <Text style={styles.alertRemarks} numberOfLines={3}>
                      {al.remarks}
                    </Text>
                  ) : null}
                </View>
                <View style={[styles.statusBadge, { backgroundColor: badgeBg }]}>
                  <Text style={[styles.statusBadgeText, { color: badgeText }]}>
                    {statusLabel}
                  </Text>
                </View>
              </View>
              {allowResolveAlerts && isOpen && !isOwnIncident && (
                <View style={{ gap: 8 }}>
                  <TextInput
                    style={styles.reviewRemarksInput}
                    value={reviewRemarksByAlert[al.id] || ''}
                    onChangeText={(val) => onChangeReviewRemarks(al.id, val)}
                    placeholder="Optional review remarks..."
                    placeholderTextColor={palette.textMuted}
                    maxLength={240}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[
                        styles.secondaryBtn,
                        {
                          height: 34,
                          backgroundColor: palette.successLight,
                          borderColor: palette.success,
                        },
                      ]}
                      disabled={resolvingId === al.id}
                      onPress={() => onResolveAlert(al.id, 'EXCUSED')}
                    >
                      <Text style={[styles.secondaryBtnText, { color: palette.success }]}>
                        Excuse
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.secondaryBtn,
                        {
                          height: 34,
                          backgroundColor: palette.dangerLight,
                          borderColor: palette.danger,
                        },
                      ]}
                      disabled={resolvingId === al.id}
                      onPress={() => onResolveAlert(al.id, 'CONFIRMED_LOAFING')}
                    >
                      <Text style={[styles.secondaryBtnText, { color: palette.danger }]}>
                        Confirm
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
              {allowResolveAlerts && isOpen && isOwnIncident && (
                <Text style={styles.alertRemarks}>
                  Another school leader must review and resolve your own campus alert.
                </Text>
              )}
            </View>
          );
        })
      )}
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
    cardRowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    cardLabel: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textMuted,
      letterSpacing: 0.5,
    },
    auditRunBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: palette.buttonBg,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    auditRunBtnText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    emptyBox: {
      alignItems: 'center',
      paddingVertical: 16,
      gap: 6,
    },
    emptyText: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      fontWeight: fonts.weight.semibold,
    },
    alertRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 8,
      borderTopWidth: 1,
      borderTopColor: palette.border,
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
    alertRemarks: {
      fontSize: fonts.xs,
      color: palette.textMuted,
      marginTop: 4,
      lineHeight: 16,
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
    reviewRemarksInput: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 36,
      fontSize: fonts.xs,
      color: palette.textPrimary,
    },
    secondaryBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 42,
      borderRadius: 10,
      backgroundColor: palette.primarySoft,
      borderWidth: 1,
      borderColor: palette.border,
    },
    secondaryBtnText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
  });

export default CampusAlertsCard;
