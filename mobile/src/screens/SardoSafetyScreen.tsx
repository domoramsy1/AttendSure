// AttendSure Mobile - Sardo Safety Screen
// File: D:\AttendSure\mobile\src\screens\SardoSafetyScreen.tsx

/**
 * AttendSure Mobile - DepEd Campus Safety, SARDO Early-Warning & Emergency Roll-Call
 * File: mobile/src/screens/SardoSafetyScreen.tsx
 *
 * 100% content parity with web EnterpriseSDGWidget:
 * - Emergency Evacuation Campus Roll-Call checklist (live headcount + safe check-off)
 * - DepEd Division Data Export (.JSON / .CSV) with Philippine Data Privacy Act (RA 10173) mask
 * - Live School Operations & Attendance Equity metrics
 * - 30-Day SARDO Dropout Early-Warning Class List with recommended interventions
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  Switch,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { isSchoolLeader } from '../utils/permissions';
import { showNotice } from '../utils/helpers';
import { getManilaDateString, getServerNow } from '../utils/formatters';
import MobileExportBar from '../components/common/MobileExportBar';
import { DepEdMobileBrandBanner } from '../components/reports/DepEdReportHeaderFooter';
import {
  downloadMobileAuthenticatedExport,
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../utils/mobileExport';

interface EmergencyStudent {
  student_id: number;
  lrn: string;
  full_name: string;
  section: string;
  guardian_contact?: string;
}

interface EmergencyRollCallData {
  timestamp: string;
  total_people_on_campus: number;
  students_count: number;
  teachers_count: number;
  students: EmergencyStudent[];
}

export const SardoSafetyScreen: React.FC = () => {
  const { user } = useAuth();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const leader = isSchoolLeader(user);

  const [impactData, setImpactData] = useState<any>(null);
  const [sardoData, setSardoData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [rollCallOpen, setRollCallOpen] = useState(false);
  const [rollCallLoading, setRollCallLoading] = useState(false);
  const [rollCallData, setRollCallData] = useState<EmergencyRollCallData | null>(null);
  const [rollCallSearch, setRollCallSearch] = useState('');
  const [safeStudentIds, setSafeStudentIds] = useState<Record<number, boolean>>({});

  const [maskPersonalIds, setMaskPersonalIds] = useState(true);
  const [divisionDays, setDivisionDays] = useState<30 | 60 | 90>(30);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [exportingSardoFmt, setExportingSardoFmt] = useState<string | null>(null);
  const [exportingRollCallFmt, setExportingRollCallFmt] = useState<string | null>(null);
  const [exportingImpactFmt, setExportingImpactFmt] = useState<string | null>(null);

  const isMounted = useRef(true);

  const loadData = useCallback(async (silent = false) => {
    if (!silent && isMounted.current) setLoading(true);
    try {
      const [impRes, sardoRes] = await Promise.allSettled([
        leader ? apiClient.get(ENDPOINTS.REPORT_SDG_IMPACT) : Promise.resolve(null),
        apiClient.get(ENDPOINTS.REPORT_DROPOUT_RISK),
      ]);
      if (!isMounted.current) return;
      if (leader && impRes.status === 'fulfilled' && impRes.value?.data) {
        setImpactData(impRes.value.data);
      } else if (!leader) {
        setImpactData(null);
      }
      if (sardoRes.status === 'fulfilled' && sardoRes.value?.data) {
        setSardoData(sardoRes.value.data);
      }
    } catch {}
    finally {
      if (isMounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [leader]);

  useEffect(() => {
    isMounted.current = true;
    void loadData(false);
    return () => {
      isMounted.current = false;
    };
  }, [loadData]);

  const handleOpenRollCall = async () => {
    setRollCallOpen(true);
    setRollCallLoading(true);
    setSafeStudentIds({});
    try {
      const res = await apiClient.get<EmergencyRollCallData>(ENDPOINTS.CAMPUS_ROLL_CALL, {
        params: { nocache: 1 },
      });
      if (isMounted.current) {
        setRollCallData(res.data);
      }
    } catch (err: unknown) {
      if (isMounted.current) {
        showNotice('Roll-Call Error', getFriendlyErrorMessage(err, 'Could not load campus headcount.'));
      }
    } finally {
      if (isMounted.current) setRollCallLoading(false);
    }
  };

  const toggleStudentSafe = (studentId: number) => {
    setSafeStudentIds((prev) => ({ ...prev, [studentId]: !prev[studentId] }));
  };

  const handleDivisionExport = async (fmt: CanonicalExportFormat) => {
    if (!leader || exportingFormat) return;
    setExportingFormat(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      const modeTag = maskPersonalIds ? 'privacy_masked' : 'official';
      await downloadMobileAuthenticatedExport({
        method: 'GET',
        endpoint: ENDPOINTS.REPORT_DIVISION_EXPORT,
        format: fmt,
        baseFilename: `attendsure_deped_division_export_${modeTag}_${divisionDays}d_${today}`,
        params: {
          days: divisionDays,
          anonymize: maskPersonalIds ? 1 : 0,
        },
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export DepEd Division report right now.')
      );
    } finally {
      if (isMounted.current) setExportingFormat(null);
    }
  };

  const handleSardoRiskExport = async (fmt: CanonicalExportFormat | 'print') => {
    if (exportingSardoFmt) return;
    setExportingSardoFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      const students = Array.isArray(sardoData?.at_risk_students) ? sardoData.at_risk_students : [];
      if (fmt === 'print') {
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: `AttendSure_SARDO_Risk_List_${today}`,
          title: '30-Day SARDO Dropout Early-Warning Class List',
          subtitle: `Critical SARDO: ${sardoData?.critical_sardo_count ?? 0} • Early Warning: ${sardoData?.early_warning_count ?? 0}`,
          headers: ['LRN', 'Student Name', 'Section', 'Risk Level', 'Score', 'Absent (30d)', 'Cutting (30d)', 'Late (30d)', 'Recommended Action'],
          rows: students.map((st: any) => [
            st.lrn,
            st.full_name,
            st.section,
            st.risk_level,
            `${st.risk_score}%`,
            st.absent_days_30d,
            st.cutting_days_30d,
            st.late_days_30d,
            st.recommended_intervention || '—',
          ]),
          landscape: true,
        });
        return;
      }
      await downloadMobileAuthenticatedExport({
        method: 'GET',
        endpoint: ENDPOINTS.REPORT_DROPOUT_RISK_PDF,
        format: fmt,
        baseFilename: `AttendSure_SARDO_Risk_List_${today}`,
        nativeSummaryBuilder: () =>
          [
            `30-Day SARDO Dropout Early-Warning Class List (${today})`,
            `Critical: ${sardoData?.critical_sardo_count ?? 0} | Watch: ${sardoData?.early_warning_count ?? 0}`,
            '',
            ...students.map(
              (st: any, i: number) =>
                `${i + 1}. ${st.full_name} (LRN: ${st.lrn}, ${st.section}) — ${st.risk_level} (${st.risk_score}%) | A:${st.absent_days_30d} C:${st.cutting_days_30d} L:${st.late_days_30d}`
            ),
          ].join('\n'),
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export the 30-Day SARDO Risk List right now.')
      );
    } finally {
      if (isMounted.current) setExportingSardoFmt(null);
    }
  };

  const handleRollCallExport = async (fmt: CanonicalExportFormat | 'print') => {
    if (!rollCallData || exportingRollCallFmt) return;
    setExportingRollCallFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Emergency_RollCall_${today}`,
        title: 'Emergency Campus Evacuation Roll-Call',
        subtitle: `Snapshot: ${rollCallData.timestamp} | People On Campus: ${rollCallData.total_people_on_campus} (Students: ${rollCallData.students_count}, Staff: ${rollCallData.teachers_count})`,
        headers: ['LRN', 'Student Name', 'Section', 'Guardian Contact', 'Headcount Status'],
        rows: (rollCallData.students || []).map((st) => [
          st.lrn,
          st.full_name,
          st.section,
          st.guardian_contact || '—',
          safeStudentIds[st.student_id] ? 'ACCOUNTED SAFE' : 'UNACCOUNTED',
        ]),
        jsonPayload: {
          ...rollCallData,
          safe_student_ids: Object.keys(safeStudentIds).filter((id) => safeStudentIds[Number(id)]),
        },
        landscape: true,
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export Emergency Campus Roll-Call right now.')
      );
    } finally {
      if (isMounted.current) setExportingRollCallFmt(null);
    }
  };

  const handleImpactSummaryExport = async (fmt: CanonicalExportFormat | 'print') => {
    if (!impactData || exportingImpactFmt) return;
    setExportingImpactFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      const root = impactData?.sdg_metrics || {};
      const rows: Array<Array<string | number>> = [];
      for (const [secKey, secVal] of Object.entries(root)) {
        const cat = secKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        if (secVal && typeof secVal === 'object' && !Array.isArray(secVal)) {
          for (const [mKey, mVal] of Object.entries(secVal as Record<string, unknown>)) {
            if (mVal !== null && typeof mVal !== 'object') {
              rows.push([
                cat,
                mKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                String(mVal),
              ]);
            }
          }
        }
      }
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_School_Impact_Summary_${today}`,
        title: 'AttendSure School Operations & Impact Summary',
        subtitle: `Live School Operations & Compliance Snapshot • Date: ${today}`,
        headers: ['Category', 'Metric', 'Current Value'],
        rows,
        jsonPayload: impactData,
        landscape: false,
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export the School Impact Summary right now.')
      );
    } finally {
      if (isMounted.current) setExportingImpactFmt(null);
    }
  };

  const filteredRollCallStudents = useMemo(() => {
    const list = rollCallData?.students || [];
    const q = rollCallSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        String(s.full_name || '').toLowerCase().includes(q) ||
        String(s.lrn || '').toLowerCase().includes(q) ||
        String(s.section || '').toLowerCase().includes(q)
    );
  }, [rollCallData, rollCallSearch]);

  const safeCount = useMemo(() => {
    if (!rollCallData?.students) return 0;
    return rollCallData.students.filter((s) => Boolean(safeStudentIds[s.student_id])).length;
  }, [rollCallData, safeStudentIds]);

  const metricsRoot = impactData?.sdg_metrics || {};
  const eduMetrics = metricsRoot.sdg_4_quality_education || {};
  const inclusionMetrics = metricsRoot.sdg_5_and_10_equality_and_inclusion || {};
  const workloadMetrics = metricsRoot.sdg_8_decent_work || {};
  const paperlessMetrics = metricsRoot.sdg_12_and_13_climate_and_sustainability || {};
  const governanceMetrics = metricsRoot.sdg_16_accountable_institutions || {};
  const atRiskStudents: any[] = Array.isArray(sardoData?.at_risk_students)
    ? sardoData.at_risk_students
    : [];

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void loadData(true);
            }}
            colors={[palette.primary]}
            tintColor={palette.primary}
          />
        }
      >
        {/* Top Action Banner */}
        <View style={styles.card}>
          <Text style={styles.eyebrow}>DEPED CAMPUS SAFETY &amp; SARDO MONITORING</Text>
          <Text style={styles.title}>
            School Operations, SARDO Early-Warning &amp; Emergency Roll-Call
          </Text>
          <Text style={styles.subtext}>
            Live school metrics under DepEd PH &amp; Philippine Data Privacy Act (RA 10173).
          </Text>

          <TouchableOpacity
            style={styles.emergencyBtn}
            onPress={() => void handleOpenRollCall()}
            activeOpacity={0.85}
          >
            <Ionicons name="alert-circle-outline" size={18} color={palette.onPrimary} />
            <Text style={styles.emergencyBtnText}>Open Emergency Campus Roll-Call</Text>
          </TouchableOpacity>

          {leader && (
            <View style={styles.exportBox}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.exportTitle}>DepEd Division Data Export ({divisionDays} Days)</Text>
                  <Text style={styles.exportSub}>
                    Mask personal IDs under Data Privacy Act (RA 10173)
                  </Text>
                </View>
                <Switch
                  value={maskPersonalIds}
                  onValueChange={setMaskPersonalIds}
                  trackColor={{ false: palette.borderStrong, true: palette.success }}
                  thumbColor={palette.onPrimary}
                />
              </View>

              <View style={{ flexDirection: 'row', gap: 6, marginVertical: 6 }}>
                {([30, 60, 90] as const).map((d) => {
                  const active = divisionDays === d;
                  return (
                    <TouchableOpacity
                      key={d}
                      onPress={() => setDivisionDays(d)}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: active ? palette.primary : palette.borderStrong,
                        backgroundColor: active ? palette.primary : palette.surface,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: fonts.xs,
                          fontWeight: '700',
                          color: active ? palette.onPrimary : palette.textSecondary,
                        }}
                      >
                        Last {d} Days
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <MobileExportBar
                fullWidth
                onExport={(fmt) => void handleDivisionExport(fmt)}
                loadingFormat={exportingFormat}
                exportLabel="Export Division Data (.pdf, .xls, .csv, .doc, .json)"
              />

              {impactData && (
                <View style={{ marginTop: 8 }}>
                  <MobileExportBar
                    compact
                    fullWidth
                    onExport={(fmt) => void handleImpactSummaryExport(fmt)}
                    onPrint={() => void handleImpactSummaryExport('print')}
                    loadingFormat={exportingImpactFmt}
                    exportLabel="Download Operations Summary"
                    printLabel="Print"
                  />
                </View>
              )}
            </View>
          )}
        </View>

        {/* Live KPI Cards Grid (School Leaders Only) */}
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={palette.primary} />
            <Text style={styles.subtext}>Loading live campus operations metrics...</Text>
          </View>
        ) : leader && impactData ? (
          <View style={styles.kpiGrid}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiTag}>CLASSROOM ATTENDANCE &amp; SARDO</Text>
              <Text style={styles.kpiBig}>
                {Number(eduMetrics.verified_classroom_qr_scans ?? 0).toLocaleString()}
              </Text>
              <Text style={styles.kpiSub}>
                Signed QR Scans ({eduMetrics.attendance_rate_today ?? 0}% Present Today)
              </Text>
              <Text style={styles.kpiMeta}>
                Critical SARDO: {sardoData?.critical_sardo_count ?? 0} • Early-Warning:{' '}
                {sardoData?.early_warning_count ?? 0}
              </Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiTag}>LEARNER INCLUSION &amp; 4Ps TRACKING</Text>
              <Text style={styles.kpiBig}>
                {inclusionMetrics.male_attendance_rate_today ?? 0}% M /{' '}
                {inclusionMetrics.female_attendance_rate_today ?? 0}% F
              </Text>
              <Text style={styles.kpiSub}>
                Gender Parity Index: {inclusionMetrics.gender_parity_index ?? '1.00'}
              </Text>
              <Text style={styles.kpiMeta}>
                4Ps Beneficiaries Monitored: {inclusionMetrics.cct_4ps_beneficiaries_monitored ?? 0}
              </Text>
            </View>

            <View style={styles.kpiCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.kpiTag}>TEACHER WORKLOAD &amp; SAVINGS</Text>
                <View style={styles.estimatedPill}>
                  <Text style={styles.estimatedPillText}>ESTIMATED</Text>
                </View>
              </View>
              <Text style={styles.kpiBig}>
                ~{workloadMetrics.teacher_hours_saved_monthly ?? 0} hrs/mo
              </Text>
              <Text style={styles.kpiSub}>
                Estimated clerical time saved on SF1 / SF2 / Form 48 (4 hrs/teacher/mo)
              </Text>
              <Text style={styles.kpiMeta}>
                Est. Hardware Cost Avoided: PHP{' '}
                {Number((workloadMetrics.zero_hardware_capex_saved_usd ?? 0) * 56).toLocaleString()} • Live Class Periods:{' '}
                {workloadMetrics.active_schedules ?? 0}
              </Text>
            </View>

            <View style={styles.kpiCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.kpiTag}>PAPERLESS SCHOOL OPERATIONS</Text>
                <View style={styles.estimatedPill}>
                  <Text style={styles.estimatedPillText}>ESTIMATED</Text>
                </View>
              </View>
              <Text style={[styles.kpiBig, { color: palette.success }]}>
                ~{Number(paperlessMetrics.paper_sheets_saved ?? 0).toLocaleString()} Sheets
              </Text>
              <Text style={styles.kpiSub}>
                Estimated paper class lists saved (~{paperlessMetrics.estimated_co2_reduced_kg ?? 0} kg CO2e)
              </Text>
              <Text style={styles.kpiMeta}>
                Est. Annual Savings: PHP{' '}
                {Number(paperlessMetrics.estimated_annual_savings_php ?? 0).toLocaleString()} • Est. E-Waste Avoided:{' '}
                {paperlessMetrics.hardware_ewaste_avoided_kg ?? 0} kg
              </Text>
            </View>

            <View style={styles.kpiCard}>
              <Text style={styles.kpiTag}>CAMPUS GEOFENCE &amp; AUDIT TRAIL</Text>
              <Text style={styles.kpiBig}>
                {governanceMetrics.teachers_face_gps_verified_today ?? 0} /{' '}
                {governanceMetrics.total_active_teachers ?? 0}
              </Text>
              <Text style={styles.kpiSub}>Teachers Verified via Phone Biometric &amp; GPS Today</Text>
              <Text style={styles.kpiMeta}>
                Open Alerts: {governanceMetrics.open_loafing_incidents ?? 0} • Audit Logs (Month):{' '}
                {governanceMetrics.tamper_evident_audit_logs_this_month ?? 0}
              </Text>
            </View>

            <View style={styles.estimateNoteBox}>
              <Text style={styles.estimateNoteText}>
                {impactData?.estimation_notes?.summary ||
                  'Live counts come directly from school attendance and audit records. Figures marked ESTIMATED are planning projections based on active teacher, section, and scan counts.'}
              </Text>
            </View>
          </View>
        ) : null}

        {/* SARDO Dropout Early-Warning Class List */}
        <View style={styles.card}>
          <View style={{ gap: 8 }}>
            <Text style={styles.title}>
              SARDO Dropout Early-Warning Class List ({atRiskStudents.length})
            </Text>
            <MobileExportBar
              compact
              fullWidth
              onPrint={() => void handleSardoRiskExport('print')}
              onExport={(fmt) => void handleSardoRiskExport(fmt)}
              loadingFormat={exportingSardoFmt}
              disabled={loading}
              exportLabel="Export"
              printLabel="Print"
            />
          </View>
          {atRiskStudents.length === 0 ? (
            <View style={styles.healthyBox}>
              <Ionicons name="checkmark-circle-outline" size={20} color={palette.success} />
              <Text style={styles.healthyText}>
                Zero learners are flagged for SARDO dropout risk over the last 30 days.
              </Text>
            </View>
          ) : (
            atRiskStudents.map((st) => {
              const isCritical = st.risk_level === 'CRITICAL_SARDO';
              return (
                <View key={String(st.student_id)} style={styles.riskRow}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.riskName}>{st.full_name}</Text>
                    <View
                      style={[
                        styles.riskBadge,
                        { backgroundColor: isCritical ? palette.dangerLight : palette.warningLight },
                      ]}
                    >
                      <Text
                        style={[
                          styles.riskBadgeText,
                          { color: isCritical ? palette.danger : palette.warning },
                        ]}
                      >
                        {isCritical ? 'CRITICAL' : 'WATCH'} ({st.risk_score}%)
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.riskMeta}>
                    LRN: {st.lrn} &bull; {st.section}
                    {st.is_4ps_beneficiary ? ' • 4Ps' : ''}
                  </Text>
                  <Text style={styles.riskStats}>
                    {st.absent_days_30d} Absent &bull; {st.cutting_days_30d} Cutting &bull;{' '}
                    {st.late_days_30d} Late
                  </Text>
                  {st.recommended_intervention ? (
                    <Text style={styles.riskAction}>Action: {st.recommended_intervention}</Text>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* Emergency Evacuation Campus Roll-Call Modal */}
      <Modal
        visible={rollCallOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setRollCallOpen(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.rowBetween}>
              <Text style={[styles.title, { color: palette.danger }]}>
                Emergency Campus Roll-Call
              </Text>
              <TouchableOpacity onPress={() => setRollCallOpen(false)}>
                <Ionicons name="close" size={22} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            {rollCallLoading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator size="small" color={palette.danger} />
                <Text style={styles.subtext}>Fetching live campus headcount...</Text>
              </View>
            ) : rollCallData ? (
              <>
                <DepEdMobileBrandBanner
                  title="Emergency Campus Evacuation Roll-Call"
                  subtitle={`Snapshot: ${rollCallData.timestamp}`}
                  showFooterEmblem
                />

                <MobileExportBar
                  fullWidth
                  compact
                  onPrint={() => void handleRollCallExport('print')}
                  onExport={(fmt) => void handleRollCallExport(fmt)}
                  loadingFormat={exportingRollCallFmt}
                  exportLabel="Export Roll-Call"
                  printLabel="Print"
                />

                <Text style={styles.subtext}>
                  Snapshot: {rollCallData.timestamp} &bull; {rollCallData.total_people_on_campus}{' '}
                  people verified on campus
                </Text>

                <View style={styles.rollStatsRow}>
                  <View style={styles.rollStatBox}>
                    <Text style={styles.rollStatVal}>{rollCallData.students_count}</Text>
                    <Text style={styles.rollStatLbl}>Students</Text>
                  </View>
                  <View style={styles.rollStatBox}>
                    <Text style={[styles.rollStatVal, { color: palette.success }]}>{safeCount}</Text>
                    <Text style={styles.rollStatLbl}>Safe</Text>
                  </View>
                  <View style={styles.rollStatBox}>
                    <Text style={[styles.rollStatVal, { color: palette.danger }]}>
                      {Math.max(0, rollCallData.students_count - safeCount)}
                    </Text>
                    <Text style={styles.rollStatLbl}>Unaccounted</Text>
                  </View>
                  <View style={styles.rollStatBox}>
                    <Text style={[styles.rollStatVal, { color: palette.primary }]}>
                      {rollCallData.teachers_count ?? 0}
                    </Text>
                    <Text style={styles.rollStatLbl}>Teachers</Text>
                  </View>
                </View>

                <TextInput
                  style={styles.searchInput}
                  value={rollCallSearch}
                  onChangeText={setRollCallSearch}
                  placeholder="Filter learner by name, LRN, or section..."
                  placeholderTextColor={palette.textMuted}
                />

                <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: 6 }}>
                  {filteredRollCallStudents.length === 0 ? (
                    <Text style={styles.subtext}>No learners currently checked in today.</Text>
                  ) : (
                    filteredRollCallStudents.map((st) => {
                      const isSafe = Boolean(safeStudentIds[st.student_id]);
                      return (
                        <TouchableOpacity
                          key={String(st.student_id)}
                          style={[
                            styles.rollRow,
                            isSafe && {
                              backgroundColor: palette.successLight,
                              borderColor: palette.success,
                            },
                          ]}
                          onPress={() => toggleStudentSafe(st.student_id)}
                        >
                          <Ionicons
                            name={isSafe ? 'checkbox' : 'square-outline'}
                            size={20}
                            color={isSafe ? palette.success : palette.textMuted}
                          />
                          <View style={{ flex: 1 }}>
                            <Text style={styles.riskName}>{st.full_name}</Text>
                            <Text style={styles.riskMeta}>
                              LRN: {st.lrn} &bull; {st.section}
                            </Text>
                          </View>
                          <Text
                            style={[
                              styles.riskBadgeText,
                              { color: isSafe ? palette.success : palette.danger },
                            ]}
                          >
                            {isSafe ? 'SAFE' : 'UNACCOUNTED'}
                          </Text>
                        </TouchableOpacity>
                      );
                    })
                  )}
                </ScrollView>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    scrollContent: { padding: 14, paddingBottom: 120, gap: 12 },
    card: {
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 10,
    },
    eyebrow: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    title: { fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    subtext: { fontSize: fonts.xs, color: palette.textSecondary, lineHeight: 17 },
    emergencyBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 44,
      borderRadius: 12,
      backgroundColor: palette.dangerBg,
    },
    emergencyBtnText: {
      color: palette.onPrimary,
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
    },
    exportBox: {
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 10,
    },
    exportTitle: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    exportSub: { fontSize: fonts.xxs, color: palette.textSecondary },
    exportBtnRow: { flexDirection: 'row', gap: 8 },
    exportBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 38,
      borderRadius: 9,
      backgroundColor: palette.primarySoft,
      borderWidth: 1,
      borderColor: palette.primary,
    },
    exportBtnText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    centerBox: { paddingVertical: 30, alignItems: 'center', gap: 8 },
    kpiGrid: { gap: 10 },
    kpiCard: {
      backgroundColor: palette.surface,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 4,
    },
    kpiTag: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    estimatedPill: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    estimatedPillText: {
      fontSize: 9,
      fontWeight: fonts.weight.extrabold,
      color: palette.textSecondary,
    },
    estimateNoteBox: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: palette.border,
    },
    estimateNoteText: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      lineHeight: 17,
    },
    kpiBig: { fontSize: fonts.xl, fontWeight: fonts.weight.black, color: palette.textPrimary },
    kpiSub: { fontSize: fonts.xs, color: palette.textSecondary },
    kpiMeta: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textMuted, marginTop: 2 },
    healthyBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 10,
      backgroundColor: palette.successLight,
    },
    healthyText: { flex: 1, fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.success },
    riskRow: {
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 3,
    },
    rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    riskName: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    riskBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
    riskBadgeText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold },
    riskMeta: { fontSize: fonts.xs, color: palette.textSecondary },
    riskStats: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.danger },
    riskAction: { fontSize: fonts.xs, color: palette.textPrimary, marginTop: 2 },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.7)',
      justifyContent: 'center',
      padding: 14,
    },
    modalSheet: {
      maxHeight: '88%',
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      gap: 10,
    },
    rollStatsRow: { flexDirection: 'row', gap: 6 },
    rollStatBox: {
      flex: 1,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      alignItems: 'center',
    },
    rollStatVal: { fontSize: fonts.md, fontWeight: fonts.weight.black, color: palette.textPrimary },
    rollStatLbl: { fontSize: fonts.xxs, color: palette.textMuted, fontWeight: fonts.weight.bold },
    searchInput: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 12,
      height: 40,
      fontSize: fonts.sm,
      color: palette.textPrimary,
    },
    rollRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
  });

export default SardoSafetyScreen;
