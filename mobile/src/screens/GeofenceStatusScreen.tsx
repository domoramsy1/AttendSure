// AttendSure Mobile - Geofence Status Screen
// File: D:\AttendSure\mobile\src\screens\GeofenceStatusScreen.tsx

/**
 * AttendSure Mobile - Live Campus Geofence, Phone Health Telemetry & Alert Monitor
 * Consumes the single shared TeacherDutyLocationContext so no duplicate GPS timers run.
 *
 * Sub-modules under `mobile/src/components/geofence/`:
 * - `geofenceShared.ts`: types and distance/bearing helpers
 * - `CampusRadarCard.tsx`: SVG boundary circle & live position radar
 * - `CampusAlertsCard.tsx`: filterable campus alerts list & leader review tools
 * - `LiveTeachersDirectoryCard.tsx`: live teacher status list & phone health badges
 * - `EditBoundaryModal.tsx`: campus circle center, radius, and duty hours editor
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { useTeacherDutyLocation } from '../context/TeacherDutyLocationContext';
import { getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { canEditGeofence, canResetBoundDevice, canResolveLoafing } from '../utils/permissions';
import { formatTimeRange12h, getManilaDateString, getServerNow, toTimeInputValue } from '../utils/formatters';
import { confirmAction, showNotice } from '../utils/helpers';
import { getServerBaseUrl } from '../services/configService';
import type { TabType } from '../navigation/MainTabNavigator';
import CampusRadarCard from '../components/geofence/CampusRadarCard';
import CampusAlertsCard from '../components/geofence/CampusAlertsCard';
import LiveTeachersDirectoryCard from '../components/geofence/LiveTeachersDirectoryCard';
import EditBoundaryModal from '../components/geofence/EditBoundaryModal';
import BackgroundTrackingSetupCard from '../components/common/BackgroundTrackingSetupCard';
import MobileExportBar from '../components/common/MobileExportBar';
import {
  downloadMobileAuthenticatedExport,
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../utils/mobileExport';
import {
  formatDistanceLabel,
  type BoundaryFormState,
  type LoafingAlertRow,
  type StatusMeta,
} from '../components/geofence/geofenceShared';

interface GeofenceStatusScreenProps {
  onNavigate?: (tab: TabType) => void;
}

export const GeofenceStatusScreen: React.FC<GeofenceStatusScreenProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const { palette, fonts } = useThemeMode();
  const {
    liveCoords,
    boundary,
    liveTeachers,
    isOnDuty: onDuty,
    zoneStatus,
    distanceMeters,
    accuracyMeters,
    mockBlocked,
    gpsError,
    lastPingTime,
    pinging,
    loadingOverview,
    refreshCampusOverview,
    checkCampusNow,
  } = useTeacherDutyLocation();

  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const allowEditBoundary = canEditGeofence(user);
  const allowResolveAlerts = canResolveLoafing(user);
  const allowResetPhone = canResetBoundDevice(user);

  const [campusAuditLogs, setCampusAuditLogs] = useState<any[]>([]);
  const [showAuditHistory, setShowAuditHistory] = useState<boolean>(false);
  const [exportingAlertsFmt, setExportingAlertsFmt] = useState<string | null>(null);
  const [exportingAuditFmt, setExportingAuditFmt] = useState<string | null>(null);
  const [serverBase, setServerBase] = useState<string>('');
  const [editModalOpen, setEditModalOpen] = useState<boolean>(false);
  const [savingBoundary, setSavingBoundary] = useState<boolean>(false);
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [runningAudit, setRunningAudit] = useState<boolean>(false);
  const [alertStatusFilter, setAlertStatusFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('OPEN');
  const [alertTypeFilter, setAlertTypeFilter] = useState<string>('ALL');
  const [reviewRemarksByAlert, setReviewRemarksByAlert] = useState<Record<number, string>>({});
  const [boundaryForm, setBoundaryForm] = useState<BoundaryFormState>({
    campus_name: '',
    latitude: '',
    longitude: '',
    radius_meters: '150',
    duty_start_time: '07:30',
    duty_end_time: '16:30',
    loafing_grace_minutes: '10',
  });
  const [alerts, setAlerts] = useState<LoafingAlertRow[]>([]);
  const [localErrorBanner, setLocalErrorBanner] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const isMountedRef = useRef<boolean>(true);
  const errorBanner = localErrorBanner || gpsError;

  const handleExportLoafingReport = async (fmt: CanonicalExportFormat | 'print') => {
    setExportingAlertsFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      if (fmt === 'print') {
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: `AttendSure_Loafing_Incident_Report_${today}`,
          title: 'Loafing and Campus Monitoring Incident Report',
          subtitle: `Visible Alerts: ${alerts.length}`,
          headers: ['Detected', 'Alert Type', 'Person', 'Details / Remarks', 'Status'],
          rows: alerts.map((a) => [
            a.detected_at || a.detected_time || '—',
            a.incident_type || 'ALERT',
            a.person_name || '—',
            a.remarks || '—',
            a.status || 'OPEN',
          ]),
          landscape: true,
        });
        return;
      }
      await downloadMobileAuthenticatedExport({
        method: 'GET',
        endpoint: ENDPOINTS.REPORT_LOAFING_INCIDENTS_PDF,
        format: fmt,
        baseFilename: `AttendSure_Loafing_Incident_Report_${today}`,
        nativeSummaryBuilder: () =>
          [
            `Loafing and Campus Monitoring Incident Report (${today})`,
            `Total Alerts: ${alerts.length}`,
            '',
            ...alerts.map(
              (a, i) =>
                `${i + 1}. ${a.person_name || 'Unknown'} — ${a.incident_type || 'ALERT'} [${a.status || 'OPEN'}] ${a.remarks || ''}`
            ),
          ].join('\n'),
      });
    } catch (err: unknown) {
      showNotice('Export Failed', getFriendlyErrorMessage(err, 'Could not export campus alerts right now.'));
    } finally {
      if (isMountedRef.current) setExportingAlertsFmt(null);
    }
  };

  const handleExportAuditChecks = async (fmt: CanonicalExportFormat | 'print') => {
    setExportingAuditFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Campus_Location_Checks_${today}`,
        title: 'Campus Geofence Location Check History',
        subtitle: `Records Shown: ${campusAuditLogs.length}`,
        headers: ['Teacher', 'Details / Zone Status', 'Time'],
        rows: campusAuditLogs.map((log: any) => [
          log.teacher_name || 'Location Check',
          log.details || log.zone_status || log.status || 'Checked',
          log.time_only || log.recorded_time || log.timestamp || '—',
        ]),
        jsonPayload: campusAuditLogs,
        landscape: true,
      });
    } catch (err: unknown) {
      showNotice('Export Failed', getFriendlyErrorMessage(err, 'Could not export location checks right now.'));
    } finally {
      if (isMountedRef.current) setExportingAuditFmt(null);
    }
  };

  const loadAlertsAndHistory = useCallback(async () => {
    try {
      const [loafingRes, auditRes, base] = await Promise.allSettled([
        apiClient.get(ENDPOINTS.CAMPUS_LOAFING, { params: { page_size: 80 } }),
        apiClient.get(ENDPOINTS.CAMPUS_AUDIT),
        getServerBaseUrl(),
        refreshCampusOverview(),
      ]);

      if (!isMountedRef.current) return;
      if (base.status === 'fulfilled' && base.value) setServerBase(base.value);

      if (loafingRes.status === 'fulfilled' && loafingRes.value?.data) {
        const raw = Array.isArray(loafingRes.value.data)
          ? loafingRes.value.data
          : loafingRes.value.data?.results || [];
        setAlerts(raw.slice(0, 80));
      }

      if (auditRes.status === 'fulfilled' && auditRes.value?.data) {
        const raw = auditRes.value.data;
        const list = Array.isArray(raw)
          ? raw
          : Array.isArray(raw?.history)
            ? raw.history
            : Array.isArray(raw?.logs)
              ? raw.logs
              : Array.isArray(raw?.results)
                ? raw.results
                : [];
        setCampusAuditLogs(list.slice(0, 20));
      }
      setLocalErrorBanner(null);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setLocalErrorBanner(getFriendlyErrorMessage(err, 'Could not load campus alerts right now.'));
      }
    } finally {
      if (isMountedRef.current) {
        setRefreshing(false);
      }
    }
  }, [refreshCampusOverview]);

  useEffect(() => {
    isMountedRef.current = true;
    void loadAlertsAndHistory();
    return () => {
      isMountedRef.current = false;
    };
  }, [loadAlertsAndHistory]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((al) => {
      const st = String(al.status || 'OPEN').trim().toUpperCase();
      if (alertStatusFilter === 'OPEN' && st !== 'OPEN') return false;
      if (alertStatusFilter === 'RESOLVED' && st === 'OPEN') return false;
      if (
        alertTypeFilter !== 'ALL' &&
        String(al.incident_type || '').trim().toUpperCase() !== alertTypeFilter
      ) {
        return false;
      }
      return true;
    });
  }, [alerts, alertStatusFilter, alertTypeFilter]);

  const statusMeta = useMemo<StatusMeta>(() => {
    if (mockBlocked) {
      return { label: 'MOCK LOCATION ACTIVE', color: palette.danger, bg: palette.dangerLight };
    }
    if (zoneStatus === 'INSIDE') {
      return { label: 'ON CAMPUS', color: palette.success, bg: palette.successLight };
    }
    if (zoneStatus === 'AUTHORIZED_OUTSIDE') {
      return { label: 'OFFICIAL EXIT PASS', color: palette.info, bg: palette.infoLight };
    }
    if (zoneStatus === 'LOAFING_ALERT') {
      return { label: 'OUTSIDE CAMPUS ALERT', color: palette.danger, bg: palette.dangerLight };
    }
    const driftBuffer = Math.min(Math.max(accuracyMeters || 0, 0), 35);
    if (
      !onDuty &&
      distanceMeters !== null &&
      boundary &&
      distanceMeters > boundary.radius_meters + driftBuffer
    ) {
      return { label: 'OUTSIDE CAMPUS (OFF DUTY)', color: palette.warning, bg: palette.warningLight };
    }
    return { label: 'OFF DUTY', color: palette.textMuted, bg: palette.surfaceSubtle };
  }, [mockBlocked, zoneStatus, onDuty, distanceMeters, accuracyMeters, boundary, palette]);

  const openEditBoundaryModal = () => {
    setBoundaryForm({
      campus_name: boundary?.campus_name || 'Main School Campus',
      latitude:
        boundary?.latitude !== null && boundary?.latitude !== undefined
          ? String(boundary.latitude)
          : '',
      longitude:
        boundary?.longitude !== null && boundary?.longitude !== undefined
          ? String(boundary.longitude)
          : '',
      radius_meters: String(boundary?.radius_meters || 150),
      duty_start_time: boundary?.duty_start_time || '07:30',
      duty_end_time: boundary?.duty_end_time || '16:30',
      loafing_grace_minutes: String(boundary?.loafing_grace_minutes ?? 10),
    });
    setEditModalOpen(true);
  };

  const handleSaveBoundary = async () => {
    if (savingBoundary) return;
    const latNum = Number(boundaryForm.latitude);
    const lngNum = Number(boundaryForm.longitude);
    const radNum = Number(boundaryForm.radius_meters);
    const rawGrace = boundaryForm.loafing_grace_minutes.trim();
    const parsedGrace = rawGrace === '' ? 10 : Number(rawGrace);
    const graceNum = Number.isFinite(parsedGrace) ? Math.max(0, Math.min(180, parsedGrace)) : 10;

    if (
      !Number.isFinite(latNum) ||
      latNum < -90 ||
      latNum > 90 ||
      !Number.isFinite(lngNum) ||
      lngNum < -180 ||
      lngNum > 180
    ) {
      showNotice('Invalid Coordinates', 'Enter valid latitude (-90 to 90) and longitude (-180 to 180).');
      return;
    }
    if (!Number.isFinite(radNum) || radNum < 20 || radNum > 5000) {
      showNotice('Invalid Radius', 'Campus radius must be between 20 and 5000 meters.');
      return;
    }
    setSavingBoundary(true);
    try {
      await apiClient.put(ENDPOINTS.CAMPUS_BOUNDARY, {
        campus_name: boundaryForm.campus_name.trim() || 'Main School Campus',
        latitude: Number(latNum.toFixed(6)),
        longitude: Number(lngNum.toFixed(6)),
        radius_meters: Math.round(radNum),
        duty_start_time: toTimeInputValue(boundaryForm.duty_start_time, '07:30'),
        duty_end_time: toTimeInputValue(boundaryForm.duty_end_time, '16:30'),
        loafing_grace_minutes: Math.round(graceNum),
      });
      setEditModalOpen(false);
      showNotice('Updated', 'Campus boundary center, radius, and duty hours saved.');
      await loadAlertsAndHistory();
    } catch (err: unknown) {
      showNotice('Save Failed', getFriendlyErrorMessage(err, 'Could not update campus boundary.'));
    } finally {
      if (isMountedRef.current) setSavingBoundary(false);
    }
  };

  const handleResetTeacherPhone = (teacherId: number, teacherName: string) => {
    confirmAction(
      'Reset Bound Phone',
      `Unlink the 1-to-1 bound phone for ${teacherName}?`,
      'Unlink',
      async () => {
        try {
          await apiClient.post(ENDPOINTS.RESET_DEVICE, { teacher_id: teacherId });
          showNotice(
            'Phone Unlinked',
            `${teacherName} can now pair a new phone on their next Time In.`
          );
          await loadAlertsAndHistory();
        } catch (err: unknown) {
          showNotice('Reset Failed', getFriendlyErrorMessage(err, 'Could not reset bound phone.'));
        }
      }
    );
  };

  const handleRunCampusAudit = async () => {
    if (runningAudit || !allowResolveAlerts) return;
    setRunningAudit(true);
    try {
      const res = await apiClient.post(ENDPOINTS.CAMPUS_LOAFING_RUN_AUDIT, {});
      const data = res.data || {};
      const cuttingCount = Number(data.created_cutting_incidents ?? 0);
      const expiredCount = Number(data.created_expired_pass_incidents ?? 0);
      const signalLostCount = Number(
        data.created_signal_lost_incidents ?? data.created_silent_teacher_incidents ?? 0
      );
      showNotice(
        'Campus Audit Complete',
        `New alerts found — Student Cutting: ${cuttingCount}, Expired Exit Passes: ${expiredCount}, Teacher Phone Signal Lost: ${signalLostCount}.`
      );
      await loadAlertsAndHistory();
    } catch (err: unknown) {
      showNotice('Audit Failed', getFriendlyErrorMessage(err, 'Could not run campus audit right now.'));
    } finally {
      if (isMountedRef.current) setRunningAudit(false);
    }
  };

  const handleResolveAlert = async (
    incidentId: number,
    nextStatus: 'EXCUSED' | 'CONFIRMED_LOAFING'
  ) => {
    if (resolvingId !== null) return;
    setResolvingId(incidentId);
    try {
      const customNote = (reviewRemarksByAlert[incidentId] || '').trim();
      await apiClient.post(`${ENDPOINTS.CAMPUS_LOAFING_INCIDENTS}${incidentId}/resolve/`, {
        status: nextStatus,
        remarks:
          customNote ||
          (nextStatus === 'EXCUSED'
            ? 'Excused by school leader via mobile app.'
            : 'Confirmed via mobile campus monitor.'),
      });
      setReviewRemarksByAlert((prev) => {
        const next = { ...prev };
        delete next[incidentId];
        return next;
      });
      await loadAlertsAndHistory();
    } catch (err: unknown) {
      showNotice('Update Failed', getFriendlyErrorMessage(err, 'Could not update alert status.'));
    } finally {
      if (isMountedRef.current) setResolvingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.headerEyebrow}>CAMPUS GEOFENCE MONITOR</Text>
        <Text style={styles.headerTitle}>{boundary?.campus_name || 'School Campus Boundary'}</Text>
        <Text style={styles.headerSub}>
          Duty Window:{' '}
          {formatTimeRange12h(
            boundary?.duty_start_time || '07:30',
            boundary?.duty_end_time || '16:30',
            { separator: ' – ' }
          )}{' '}
          • Allowed Radius: {boundary?.radius_meters ?? 150}m
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadAlertsAndHistory();
            }}
            colors={[palette.primary]}
            tintColor={palette.primary}
          />
        }
      >
        {errorBanner ? (
          <View style={styles.errorBox}>
            <Ionicons name="warning-outline" size={18} color={palette.danger} />
            <Text style={styles.errorText}>{errorBanner}</Text>
          </View>
        ) : null}

        <CampusRadarCard
          boundary={boundary}
          liveCoords={liveCoords}
          distanceMeters={distanceMeters}
          accuracyMeters={accuracyMeters}
          zoneStatus={zoneStatus}
          statusMeta={statusMeta}
        />

        <BackgroundTrackingSetupCard compact />

        {/* Live Distance & Zone Card */}
        <View style={styles.card}>
          <View style={styles.cardRowBetween}>
            <Text style={styles.cardLabel}>LIVE BOUNDARY METRICS</Text>
            <View style={[styles.statusBadge, { backgroundColor: statusMeta.bg }]}>
              <Text style={[styles.statusBadgeText, { color: statusMeta.color }]}>
                {statusMeta.label}
              </Text>
            </View>
          </View>

          {loadingOverview && !boundary ? (
            <ActivityIndicator size="small" color={palette.primary} style={{ marginVertical: 20 }} />
          ) : (
            <View style={styles.metricRow}>
              <View style={styles.metricCol}>
                <Text style={styles.metricVal}>{formatDistanceLabel(distanceMeters)}</Text>
                <Text style={styles.metricLabel}>Distance to Center</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricCol}>
                <Text style={styles.metricVal}>
                  {boundary ? `${boundary.radius_meters} m` : '—'}
                </Text>
                <Text style={styles.metricLabel}>Campus Radius</Text>
              </View>
              <View style={styles.metricDivider} />
              <View style={styles.metricCol}>
                <Text style={styles.metricVal}>
                  {accuracyMeters !== null ? `±${accuracyMeters}m` : '—'}
                </Text>
                <Text style={styles.metricLabel}>GPS Accuracy</Text>
              </View>
            </View>
          )}

          <View style={styles.heartbeatBanner}>
            <Ionicons name="radio-outline" size={16} color={palette.success} />
            <Text style={styles.heartbeatText}>
              {onDuty
                ? `Campus GPS check is active while you are timed in on duty${lastPingTime ? ` • Last checked ${lastPingTime}` : ''}`
                : `Background GPS tracking is off while you are off duty. Time In to start tracking${lastPingTime ? ` • Last checked ${lastPingTime}` : ''}`}
            </Text>
          </View>

          <TouchableOpacity
            style={[styles.primaryBtn, pinging && { opacity: 0.7 }]}
            onPress={() => void checkCampusNow(true)}
            disabled={pinging}
            activeOpacity={0.85}
          >
            {pinging ? (
              <ActivityIndicator size="small" color={palette.onPrimary} />
            ) : (
              <>
                <Ionicons name="locate-outline" size={17} color={palette.onPrimary} />
                <Text style={styles.primaryBtnText}>Check My Campus Location</Text>
              </>
            )}
          </TouchableOpacity>

          <View style={styles.quickBtnRow}>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => onNavigate?.('scanner')}>
              <Ionicons name="finger-print-outline" size={15} color={palette.primary} />
              <Text style={styles.secondaryBtnText}>Teacher Time In / Out</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} onPress={() => onNavigate?.('gate_pass')}>
              <Ionicons name="clipboard-outline" size={15} color={palette.primary} />
              <Text style={styles.secondaryBtnText}>Exit Passes</Text>
            </TouchableOpacity>
          </View>

          {allowEditBoundary && (
            <TouchableOpacity
              style={[styles.secondaryBtn, { marginTop: 8 }]}
              onPress={openEditBoundaryModal}
              activeOpacity={0.8}
            >
              <Ionicons name="settings-outline" size={15} color={palette.primary} />
              <Text style={styles.secondaryBtnText}>Edit Campus Circle &amp; Center</Text>
            </TouchableOpacity>
          )}
        </View>

        <CampusAlertsCard
          alerts={alerts}
          filteredAlerts={filteredAlerts}
          alertStatusFilter={alertStatusFilter}
          onChangeStatusFilter={setAlertStatusFilter}
          alertTypeFilter={alertTypeFilter}
          onChangeTypeFilter={setAlertTypeFilter}
          allowResolveAlerts={allowResolveAlerts}
          currentTeacherId={user?.teacher_id != null ? Number(user.teacher_id) : null}
          isSuperuser={Boolean(user?.is_superuser)}
          runningAudit={runningAudit}
          onRunAudit={() => void handleRunCampusAudit()}
          resolvingId={resolvingId}
          reviewRemarksByAlert={reviewRemarksByAlert}
          onChangeReviewRemarks={(id, val) =>
            setReviewRemarksByAlert((prev) => ({ ...prev, [id]: val }))
          }
          onResolveAlert={(id, status) => void handleResolveAlert(id, status)}
        />

        {allowResolveAlerts && (
          <View style={[styles.card, { paddingVertical: 12 }]}>
            <View style={{ gap: 8 }}>
              <Text style={styles.cardLabel}>CAMPUS ALERTS REPORT</Text>
              <MobileExportBar
                compact
                fullWidth
                onPrint={() => void handleExportLoafingReport('print')}
                onExport={(fmt) => void handleExportLoafingReport(fmt)}
                loadingFormat={exportingAlertsFmt}
                exportLabel="Export"
                printLabel="Print"
              />
            </View>
          </View>
        )}

        <LiveTeachersDirectoryCard
          liveTeachers={liveTeachers}
          serverBase={serverBase}
          allowResetPhone={allowResetPhone}
          onResetTeacherPhone={handleResetTeacherPhone}
        />

        {/* Campus Location Check History Card */}
        <View style={styles.card}>
          <TouchableOpacity
            style={styles.cardRowBetween}
            onPress={() => setShowAuditHistory((prev) => !prev)}
          >
            <Text style={styles.cardLabel}>
              RECENT CAMPUS LOCATION CHECKS ({campusAuditLogs.length})
            </Text>
            <Ionicons
              name={showAuditHistory ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={palette.textMuted}
            />
          </TouchableOpacity>
          {showAuditHistory && (
            <>
              <MobileExportBar
                fullWidth
                compact
                onPrint={() => void handleExportAuditChecks('print')}
                onExport={(fmt) => void handleExportAuditChecks(fmt)}
                loadingFormat={exportingAuditFmt}
                disabled={campusAuditLogs.length === 0}
                exportLabel="Export Checks"
                printLabel="Print"
              />
              {campusAuditLogs.length === 0 ? (
                <Text style={styles.emptyText}>No campus location checks recorded yet today.</Text>
              ) : (
                campusAuditLogs.map((log: any, idx: number) => (
                  <View key={String(log.id || idx)} style={styles.alertRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.alertTitle}>{log.teacher_name || 'Location Check'}</Text>
                      <Text style={styles.alertSub}>
                        {log.details || `${log.zone_status || log.status || 'Checked'}`}{' '}
                        {log.time_only || log.recorded_time || log.timestamp
                          ? `• ${log.time_only || log.recorded_time || log.timestamp}`
                          : ''}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </>
          )}
        </View>
      </ScrollView>

      <EditBoundaryModal
        visible={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        boundaryForm={boundaryForm}
        setBoundaryForm={setBoundaryForm}
        liveCoords={liveCoords}
        saving={savingBoundary}
        onSave={() => void handleSaveBoundary()}
      />
    </SafeAreaView>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    header: {
      backgroundColor: palette.headerBg,
      paddingHorizontal: 18,
      paddingTop: 12,
      paddingBottom: 18,
      borderBottomLeftRadius: 24,
      borderBottomRightRadius: 24,
    },
    headerEyebrow: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
      opacity: 0.8,
      letterSpacing: 0.8,
    },
    headerTitle: {
      fontSize: fonts.xl,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
      marginTop: 2,
    },
    headerSub: {
      fontSize: fonts.xs,
      color: palette.onPrimary,
      opacity: 0.88,
      marginTop: 4,
    },
    scrollContent: { padding: 16, paddingBottom: 136, gap: 14 },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.dangerLight,
      borderWidth: 1,
      borderColor: palette.danger,
    },
    errorText: {
      flex: 1,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.danger,
    },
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
    statusBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
    },
    statusBadgeText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
    },
    metricRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 12,
      paddingVertical: 14,
      borderWidth: 1,
      borderColor: palette.border,
    },
    metricCol: { flex: 1, alignItems: 'center' },
    metricDivider: { width: 1, height: 28, backgroundColor: palette.borderStrong },
    metricVal: {
      fontSize: fonts.lg,
      fontWeight: fonts.weight.black,
      color: palette.textPrimary,
    },
    metricLabel: {
      fontSize: fonts.xxs,
      color: palette.textSecondary,
      marginTop: 2,
      fontWeight: fonts.weight.semibold,
    },
    heartbeatBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
    heartbeatText: {
      flex: 1,
      fontSize: fonts.xs,
      color: palette.textSecondary,
      lineHeight: 16,
    },
    primaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 46,
      borderRadius: 12,
      backgroundColor: palette.buttonBg,
    },
    primaryBtnText: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    quickBtnRow: { flexDirection: 'row', gap: 10 },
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
  });

export default GeofenceStatusScreen;
