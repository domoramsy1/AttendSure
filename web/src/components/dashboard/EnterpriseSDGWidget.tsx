// AttendSure Web - Enterprise Sdg Widget Component
// File: D:\AttendSure\web\src\components\dashboard\EnterpriseSDGWidget.tsx

/**
 * AttendSure - DepEd Campus Safety, SARDO Early-Warning, Division Data Export & Emergency Roll-Call
 * File: web/src/components/dashboard/EnterpriseSDGWidget.tsx
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Briefcase,
  CheckCircle2,
  Leaf,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import apiClient from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useApiResource } from '../../hooks/useApiResource';
import { useAlert } from '../../context/AlertContext';
import { useSchool } from '../../context/SchoolContext';
import { useTheme } from '../../context/ThemeContext';
import { sanitizeText } from '../../theme/tokens';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import {
  downloadAuthenticatedExport,
  type CanonicalExportFormat,
} from '../../utils/downloadExport';
import { exportStructuredDocument } from '../../utils/reportExporters';
import { getManilaDateString, getServerNow } from '../../utils/timeFormat';
import { getCurrentUserFromStorage, isSchoolLeader, isTeachingStaff } from '../../utils/permissions';

interface EmergencyStudent {
  student_id: number;
  lrn: string;
  full_name: string;
  section: string;
  guardian_contact?: string;
}

interface EmergencyTeacher {
  teacher_id: number;
  employee_id: string;
  full_name: string;
  department: string;
  position?: string;
}

interface EmergencyRollCallData {
  timestamp: string;
  total_people_on_campus: number;
  students_count: number;
  teachers_count: number;
  students: EmergencyStudent[];
  teachers: EmergencyTeacher[];
}

export const EnterpriseSDGWidget: React.FC = () => {
  const { tokens, brand, ui } = useTheme();
  const { school } = useSchool();
  const { showAlert } = useAlert();
  const currentUser = getCurrentUserFromStorage();
  const isLeader = isSchoolLeader(currentUser);
  const canDownloadSardoPdf = isLeader || isTeachingStaff(currentUser);

  const { data: impactData, loading: loadingImpact, reload: reloadImpact } = useApiResource<any>(
    API_ROUTES.reports.sdgImpact,
    null
  );
  const { data: sardoData, loading: loadingSardo, reload: reloadSardo } = useApiResource<any>(
    API_ROUTES.reports.dropoutRisk,
    null
  );
  const { data: gradesRaw } = useApiResource<any>(API_ROUTES.school.gradeLevels, null, { page_size: 200 });
  const { data: sectionsRaw } = useApiResource<any>(API_ROUTES.school.sections, null, { page_size: 300 });

  const [showAtRiskList, setShowAtRiskList] = useState<boolean>(true);
  const [showAllSardo, setShowAllSardo] = useState<boolean>(false);
  const [sardoGradeFilter, setSardoGradeFilter] = useState<string>('ALL');
  const [sardoSectionFilter, setSardoSectionFilter] = useState<string>('ALL');
  const [sardoRiskFilter, setSardoRiskFilter] = useState<string>('ALL');
  const [sardoSearch, setSardoSearch] = useState<string>('');
  const [exportingSardoFmt, setExportingSardoFmt] = useState<string | null>(null);
  const [exportingRollCallFmt, setExportingRollCallFmt] = useState<string | null>(null);
  const [exportingImpactFmt, setExportingImpactFmt] = useState<string | null>(null);
  const [divisionDays, setDivisionDays] = useState<number>(30);
  const [rollCallOpen, setRollCallOpen] = useState<boolean>(false);
  const [rollCallLoading, setRollCallLoading] = useState<boolean>(false);
  const [rollCallError, setRollCallError] = useState<string | null>(null);
  const [rollCallData, setRollCallData] = useState<EmergencyRollCallData | null>(null);
  const [rollCallSearch, setRollCallSearch] = useState<string>('');
  const [safeStudentIds, setSafeStudentIds] = useState<Record<number, boolean>>({});
  const [exportingFormat, setExportingFormat] = useState<CanonicalExportFormat | null>(null);
  const [maskPersonalIds, setMaskPersonalIds] = useState<boolean>(true);
  const [exportStatus, setExportStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const rollCallAbortRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      rollCallAbortRef.current?.abort();
      exportAbortRef.current?.abort();
    };
  }, []);

  const loading = loadingImpact || loadingSardo;

  const handleRefresh = () => {
    void reloadImpact(false, true);
    void reloadSardo(false, true);
  };

  const handleOpenEmergencyRollCall = async () => {
    rollCallAbortRef.current?.abort();
    const controller = new AbortController();
    rollCallAbortRef.current = controller;

    setRollCallOpen(true);
    setRollCallLoading(true);
    setRollCallError(null);
    setSafeStudentIds({});
    try {
      const res = await apiClient.get(API_ROUTES.campus.rollCall, {
        params: { nocache: 1 },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setRollCallData(res.data);
    } catch (err: unknown) {
      const anyErr = err as { name?: string; code?: string };
      if (
        controller.signal.aborted ||
        anyErr?.name === 'CanceledError' ||
        anyErr?.name === 'AbortError' ||
        anyErr?.code === 'ERR_CANCELED'
      ) {
        return;
      }
      setRollCallData(null);
      setRollCallError(extractApiError(err, 'Could not load live campus headcount. Please try again.'));
    } finally {
      if (!controller.signal.aborted) {
        setRollCallLoading(false);
      }
    }
  };

  const handleCloseEmergencyRollCall = () => {
    rollCallAbortRef.current?.abort();
    setRollCallOpen(false);
  };

  const toggleStudentSafe = (studentId: number) => {
    setSafeStudentIds((prev) => ({
      ...prev,
      [studentId]: !prev[studentId],
    }));
  };

  const handleDivisionExport = async (exportFmt: CanonicalExportFormat) => {
    setExportingFormat(exportFmt);
    setExportStatus(null);
    try {
      const today = getManilaDateString(getServerNow());
      const modeTag = maskPersonalIds ? 'masked' : 'standard';
      await downloadAuthenticatedExport({
        url: API_ROUTES.reports.divisionExport,
        params: {
          days: divisionDays,
          anonymize: maskPersonalIds ? 1 : 0,
          export_format: exportFmt,
        },
        fallbackFilename: `attendsure_deped_division_export_${modeTag}_${divisionDays}d_${today}.${exportFmt}`,
      });
      setExportStatus({
        type: 'success',
        message: `Downloaded DepEd Division Data Export (.${exportFmt.toUpperCase()} • ${divisionDays} Days • ${
          maskPersonalIds ? 'Privacy-Masked' : 'Full Official'
        }).`,
      });
    } catch (err: unknown) {
      setExportStatus({
        type: 'error',
        message: extractApiError(
          err,
          'DepEd Division Data Export requires School Leadership permissions (Admin / Principal / Department Head).'
        ),
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleExportImpactSummary = async (fmt: CanonicalExportFormat | 'print') => {
    if (!impactData) return;
    setExportingImpactFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      const metricsRoot = impactData?.sdg_metrics || {};
      const rows: Array<Array<string | number>> = [];
      for (const [sectionKey, sectionVal] of Object.entries(metricsRoot)) {
        const category = sectionKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        if (sectionVal && typeof sectionVal === 'object' && !Array.isArray(sectionVal)) {
          for (const [metricKey, metricVal] of Object.entries(sectionVal as Record<string, unknown>)) {
            if (metricVal !== null && typeof metricVal !== 'object') {
              rows.push([
                category,
                metricKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                String(metricVal),
              ]);
            }
          }
        }
      }
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_School_Impact_Summary_${today}`,
        formCode: 'IMPACTSUM',
        title: 'AttendSure School Operations & Impact Summary',
        subtitle: `Live School Operations & Compliance Snapshot • Date: ${today}`,
        headers: ['Category', 'Metric', 'Current Value'],
        rows,
        school,
        jsonPayload: impactData,
        landscape: false,
      });
    } catch (err) {
      showAlert({ title: 'Export Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingImpactFmt(null);
    }
  };

  const handleRollCallExport = async (fmt: CanonicalExportFormat | 'print') => {
    if (!rollCallData) return;
    setExportingRollCallFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      const headers = ['Category', 'ID / LRN', 'Full Name', 'Section / Department', 'Contact / Position', 'Headcount Status'];
      const studentRows = (rollCallData.students || []).map((s) => [
        'Student',
        s.lrn,
        s.full_name,
        s.section,
        s.guardian_contact || '—',
        safeStudentIds[s.student_id] ? 'ACCOUNTED SAFE' : 'ON CAMPUS',
      ]);
      const teacherRows = (rollCallData.teachers || []).map((t) => [
        'Teacher / Staff',
        t.employee_id,
        t.full_name,
        t.department || '—',
        t.position || '—',
        'VERIFIED ON CAMPUS',
      ]);
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Emergency_RollCall_${today}`,
        formCode: 'ROLLCALL',
        title: 'Emergency Campus Evacuation Roll-Call',
        subtitle: `Snapshot: ${rollCallData.timestamp} | People On Campus: ${rollCallData.total_people_on_campus} (Students: ${rollCallData.students_count}, Staff: ${rollCallData.teachers_count})`,
        headers,
        rows: [...studentRows, ...teacherRows],
        school,
        jsonPayload: rollCallData,
        landscape: true,
      });
    } catch (err) {
      showAlert({ title: 'Export Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingRollCallFmt(null);
    }
  };

  const filteredRollCallStudents = useMemo(() => {
    const list = rollCallData?.students || [];
    const q = rollCallSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.lrn.toLowerCase().includes(q) ||
        s.section.toLowerCase().includes(q)
    );
  }, [rollCallData, rollCallSearch]);

  const safeCount = useMemo(() => {
    if (!rollCallData?.students) return 0;
    return rollCallData.students.filter((s) => Boolean(safeStudentIds[s.student_id])).length;
  }, [rollCallData, safeStudentIds]);

  const eduMetrics = impactData?.sdg_metrics?.sdg_4_quality_education;
  const inclusionMetrics = impactData?.sdg_metrics?.sdg_5_and_10_equality_and_inclusion;
  const workloadMetrics = impactData?.sdg_metrics?.sdg_8_decent_work;
  const paperlessMetrics = impactData?.sdg_metrics?.sdg_12_and_13_climate_and_sustainability;
  const governanceMetrics = impactData?.sdg_metrics?.sdg_16_accountable_institutions;
  const atRiskStudents = useMemo(
    () => (Array.isArray(sardoData?.at_risk_students) ? sardoData.at_risk_students : []),
    [sardoData?.at_risk_students]
  );

  const gradeOptions = useMemo(() => {
    const rawList = Array.isArray(gradesRaw)
      ? gradesRaw
      : Array.isArray(gradesRaw?.results)
        ? gradesRaw.results
        : [];
    return [...rawList].sort((a: any, b: any) => Number(a.level_number || 0) - Number(b.level_number || 0));
  }, [gradesRaw]);

  const sectionOptions = useMemo(() => {
    const rawList = Array.isArray(sectionsRaw)
      ? sectionsRaw
      : Array.isArray(sectionsRaw?.results)
        ? sectionsRaw.results
        : [];
    return rawList.filter((sec: any) => {
      if (sardoGradeFilter === 'ALL') return true;
      const glId = typeof sec.grade_level === 'object' ? sec.grade_level?.id : sec.grade_level;
      return String(glId ?? sec.grade_level_id ?? '') === sardoGradeFilter;
    });
  }, [sectionsRaw, sardoGradeFilter]);

  const filteredAtRiskStudents = useMemo(() => {
    const cleanQ = sardoSearch.trim().toLowerCase();
    return atRiskStudents.filter((st: any) => {
      if (sardoGradeFilter !== 'ALL' && String(st.grade_level_id ?? '') !== sardoGradeFilter) {
        return false;
      }
      if (sardoSectionFilter !== 'ALL' && String(st.section_id ?? '') !== sardoSectionFilter) {
        return false;
      }
      if (sardoRiskFilter !== 'ALL' && String(st.risk_level ?? '').toUpperCase() !== sardoRiskFilter) {
        return false;
      }
      if (cleanQ) {
        const hay = `${st.full_name || ''} ${st.lrn || ''} ${st.section || ''} ${st.adviser_name || ''}`.toLowerCase();
        if (!hay.includes(cleanQ)) return false;
      }
      return true;
    });
  }, [atRiskStudents, sardoGradeFilter, sardoSectionFilter, sardoRiskFilter, sardoSearch]);

  const handleExportSardo = async (fmt: CanonicalExportFormat) => {
    if (!canDownloadSardoPdf || exportingSardoFmt) return;
    setExportingSardoFmt(fmt);
    try {
      const todayStamp = getManilaDateString(getServerNow());
      await downloadAuthenticatedExport({
        url: API_ROUTES.reports.dropoutRiskPdf,
        params: {
          grade_level_id: sardoGradeFilter !== 'ALL' ? sardoGradeFilter : undefined,
          section_id: sardoSectionFilter !== 'ALL' ? sardoSectionFilter : undefined,
          risk_level: sardoRiskFilter !== 'ALL' ? sardoRiskFilter : undefined,
          search: sanitizeText(sardoSearch, 80) || undefined,
          export_format: fmt,
        },
        fallbackFilename: `AttendSure_30Day_SARDO_Risk_List_${todayStamp}.${fmt}`,
      });
    } catch (err: unknown) {
      showAlert({
        title: 'Export Failed',
        message: extractApiError(err, 'Could not download the 30-Day SARDO Risk List. Please try again.'),
        type: 'error',
      });
    } finally {
      setExportingSardoFmt(null);
    }
  };

  const handlePrintSardo = async () => {
    if (!canDownloadSardoPdf || exportingSardoFmt) return;
    setExportingSardoFmt('print');
    try {
      const todayStamp = getManilaDateString(getServerNow());
      await exportStructuredDocument({
        format: 'print',
        baseFilename: `AttendSure_30Day_SARDO_Risk_List_${todayStamp}`,
        formCode: 'SARDO',
        title: '30-Day SARDO Risk List',
        subtitle: `Flagged Students: ${filteredAtRiskStudents.length}`,
        headers: ['#', 'LRN', 'Student Full Name', 'Grade & Section', 'Adviser', '30d Absences', '30d Late', 'Consec. Absences', 'Risk Score', 'Risk Status'],
        rows: filteredAtRiskStudents.map((st: any, idx: number) => [
          idx + 1,
          st.lrn || '',
          st.full_name || '',
          st.section || st.section_label || '',
          st.adviser_name || 'Unassigned',
          st.absences_30d ?? 0,
          st.lates_30d ?? 0,
          st.consecutive_absences ?? 0,
          `${st.risk_score ?? 0}/100`,
          st.risk_level || '',
        ]),
        school,
        landscape: true,
      });
    } catch (err) {
      showAlert({ title: 'Print Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingSardoFmt(null);
    }
  };

  return (
    <div style={{ ...containerStyle, backgroundColor: tokens.bgSurface, borderColor: tokens.borderSubtle }}>
      <div style={headerBarStyle}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ ...badgePillStyle, backgroundColor: tokens.primaryLight, color: brand.primary }}>
              <ShieldAlert size={13} /> DEPED CAMPUS SAFETY &amp; SARDO MONITORING
            </span>
            <span style={{ ...privacyPillStyle, backgroundColor: tokens.successLight, color: brand.success }}>
              <ShieldCheck size={13} /> DepEd PH &bull; Data Privacy Act (RA 10173) &bull; Pure Software
            </span>
          </div>
          <h3 style={{ margin: '4px 0 0', fontSize: '1.08rem', fontWeight: 900, color: tokens.textPrimary }}>
            School Operations, SARDO Early-Warning &amp; Emergency Campus Roll-Call
          </h3>
          <p style={{ margin: 0, fontSize: '0.78rem', color: tokens.textSecondary }}>
            Live school data from Built-In Camera QR Scans, Teacher Phone Fingerprint / Biometric &amp; Campus GPS Time In / Time Out, and Campus Geofence Loafing Audits
          </p>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleOpenEmergencyRollCall}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 13px',
              borderRadius: 8,
              border: 'none',
              backgroundColor: brand.danger,
              color: tokens.onPrimary,
              fontSize: '0.76rem',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <ShieldAlert size={14} /> Emergency Campus Roll-Call
          </button>

          {isLeader && (
            <>
              <select
                aria-label="Division export window in days"
                value={divisionDays}
                onChange={(e) => setDivisionDays(Number(e.target.value) || 30)}
                style={{
                  padding: '6px 9px',
                  borderRadius: 8,
                  border: `1px solid ${tokens.borderStrong}`,
                  backgroundColor: tokens.bgSurfaceSubtle,
                  color: tokens.textPrimary,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <option value={30}>Last 30 Days</option>
                <option value={60}>Last 60 Days</option>
                <option value={90}>Last 90 Days</option>
              </select>

              <label
                title="Replaces personal learner and teacher identifiers with privacy-safe codes under the Philippine Data Privacy Act (RA 10173)"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: `1px solid ${tokens.borderStrong}`,
                  backgroundColor: tokens.bgSurfaceSubtle,
                  color: tokens.textPrimary,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={maskPersonalIds}
                  onChange={(e) => setMaskPersonalIds(e.target.checked)}
                  style={{ accentColor: brand.success }}
                />
                <Lock size={12} color={brand.success} /> Privacy Mask (RA 10173)
              </label>

              <ExportFormatMenu
                onExport={handleDivisionExport}
                loadingFormat={exportingFormat}
                label="DepEd Division Export"
                variant="secondary"
              />

              {impactData && (
                <ExportFormatMenu
                  onExport={(fmt) => void handleExportImpactSummary(fmt)}
                  onPrint={() => void handleExportImpactSummary('print')}
                  loadingFormat={exportingImpactFmt}
                  label="Export Impact Summary"
                  variant="secondary"
                />
              )}
            </>
          )}

          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            style={{
              ...secondaryBtnStyle,
              backgroundColor: tokens.bgSurfaceSubtle,
              borderColor: tokens.borderStrong,
              color: tokens.textPrimary,
            }}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> {loading ? 'Updating...' : 'Refresh'}
          </button>
        </div>
      </div>

      {exportStatus && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '8px 12px',
            borderRadius: 8,
            backgroundColor: exportStatus.type === 'error' ? tokens.dangerLight : tokens.successLight,
            color: exportStatus.type === 'error' ? brand.danger : brand.success,
            fontSize: '0.76rem',
            fontWeight: 700,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {exportStatus.type === 'error' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}{' '}
            {exportStatus.message}
          </span>
          <button
            type="button"
            onClick={() => setExportStatus(null)}
            style={{
              background: 'none',
              border: 'none',
              color: exportStatus.type === 'error' ? brand.danger : brand.success,
              cursor: 'pointer',
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {rollCallOpen && (
        <div
          style={{
            backgroundColor: tokens.bgSurfaceSubtle,
            border: `2px solid ${brand.danger}`,
            borderRadius: 10,
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <div style={{ fontSize: '0.95rem', fontWeight: 800, color: brand.danger, display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShieldAlert size={18} /> EMERGENCY EVACUATION CAMPUS ROLL-CALL
              </div>
              <div style={{ fontSize: '0.76rem', color: tokens.textSecondary }}>
                {rollCallData
                  ? `Snapshot as of ${rollCallData.timestamp} • ${rollCallData.total_people_on_campus} People Verified on Campus`
                  : 'Loading live campus headcount...'}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {rollCallData && (
                <ExportFormatMenu
                  onExport={(fmt) => void handleRollCallExport(fmt)}
                  onPrint={() => void handleRollCallExport('print')}
                  loadingFormat={exportingRollCallFmt}
                  label="Export Roll-Call"
                  variant="secondary"
                />
              )}
              <button
                type="button"
                onClick={handleCloseEmergencyRollCall}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '5px 10px',
                  borderRadius: 6,
                  border: `1px solid ${tokens.borderSubtle}`,
                  backgroundColor: tokens.bgSurface,
                  color: brand.danger,
                  fontWeight: 700,
                  fontSize: '0.75rem',
                  cursor: 'pointer',
                }}
              >
                <X size={14} /> Close Roll-Call
              </button>
            </div>
          </div>

          {rollCallLoading ? (
            <div style={{ fontSize: '0.82rem', color: tokens.textSecondary, fontWeight: 700 }}>
              Fetching active learner and teacher headcount...
            </div>
          ) : rollCallError ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 8,
                backgroundColor: tokens.dangerLight,
                color: brand.danger,
                fontSize: '0.8rem',
                fontWeight: 700,
              }}
            >
              <span>{rollCallError}</span>
              <button
                type="button"
                onClick={() => void handleOpenEmergencyRollCall()}
                style={{
                  padding: '5px 10px',
                  borderRadius: 6,
                  border: `1px solid ${brand.danger}`,
                  backgroundColor: tokens.bgSurface,
                  color: brand.danger,
                  fontWeight: 800,
                  fontSize: '0.74rem',
                  cursor: 'pointer',
                }}
              >
                Retry
              </button>
            </div>
          ) : rollCallData ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                <div style={{ backgroundColor: tokens.bgSurface, padding: 10, borderRadius: 8, border: `1px solid ${tokens.borderSubtle}` }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 800, color: tokens.textMuted }}>LEARNERS ON CAMPUS</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 800, color: tokens.textPrimary }}>{rollCallData.students_count}</div>
                </div>
                <div style={{ backgroundColor: tokens.bgSurface, padding: 10, borderRadius: 8, border: `1px solid ${tokens.borderSubtle}` }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 800, color: brand.success }}>CHECKED SAFE AT ASSEMBLY</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 800, color: brand.success }}>{safeCount}</div>
                </div>
                <div style={{ backgroundColor: tokens.bgSurface, padding: 10, borderRadius: 8, border: `1px solid ${tokens.borderSubtle}` }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 800, color: brand.danger }}>UNACCOUNTED FOR</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 800, color: brand.danger }}>
                    {Math.max(0, rollCallData.students_count - safeCount)}
                  </div>
                </div>
                <div style={{ backgroundColor: tokens.bgSurface, padding: 10, borderRadius: 8, border: `1px solid ${tokens.borderSubtle}` }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: 800, color: brand.primary }}>TEACHERS ON CAMPUS</div>
                  <div style={{ fontSize: '1.3rem', fontWeight: 800, color: brand.primary }}>{rollCallData.teachers_count ?? 0}</div>
                </div>
              </div>

              <input
                type="text"
                maxLength={80}
                value={rollCallSearch}
                onChange={(e) => setRollCallSearch(e.target.value.replace(/[\u0000-\u001F\u007F<>]/g, ''))}
                placeholder="Filter learner class list by name, 12-digit LRN, or section..."
                style={{
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: `1px solid ${tokens.borderStrong}`,
                  backgroundColor: tokens.bgSurface,
                  color: tokens.textPrimary,
                  fontSize: '0.82rem',
                }}
              />

              <div style={{ maxHeight: 240, overflowY: 'auto', backgroundColor: tokens.bgSurface, borderRadius: 8, border: `1px solid ${tokens.borderSubtle}` }}>
                {filteredRollCallStudents.length === 0 ? (
                  <div style={{ padding: 12, fontSize: '0.8rem', color: tokens.textMuted }}>
                    No learners currently checked in on campus today.
                  </div>
                ) : (
                  filteredRollCallStudents.map((st) => {
                    const isSafe = Boolean(safeStudentIds[st.student_id]);
                    return (
                      <label
                        key={st.student_id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '8px 12px',
                          borderBottom: `1px solid ${tokens.borderSubtle}`,
                          backgroundColor: isSafe ? tokens.successLight : tokens.bgSurface,
                          cursor: 'pointer',
                          fontSize: '0.8rem',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <input
                            type="checkbox"
                            checked={isSafe}
                            onChange={() => toggleStudentSafe(st.student_id)}
                            style={{ width: 16, height: 16, accentColor: brand.success }}
                          />
                          <div>
                            <strong style={{ color: tokens.textPrimary }}>{st.full_name}</strong>
                            <span style={{ color: tokens.textSecondary, marginLeft: 8 }}>
                              LRN: {st.lrn} &bull; {st.section}
                            </span>
                          </div>
                        </div>
                        <span
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            color: isSafe ? brand.success : brand.danger,
                          }}
                        >
                          {isSafe ? 'SAFE' : 'UNACCOUNTED'}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </>
          ) : null}
        </div>
      )}

      <div style={cardsGridStyle}>
        <div style={{ ...cardStyle, backgroundColor: tokens.bgSurfaceSubtle, borderColor: tokens.borderSubtle }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ ...pillTagStyle, backgroundColor: tokens.dangerLight, color: brand.danger }}>
              CLASSROOM ATTENDANCE &amp; SARDO
            </span>
            <Award size={18} color={brand.danger} />
          </div>
          <div style={{ ...metricValueStyle, color: tokens.textPrimary }}>
            {loading ? '...' : (eduMetrics?.verified_classroom_qr_scans ?? 0).toLocaleString()}
          </div>
          <div style={{ ...metricSubStyle, color: tokens.textMuted }}>
            Verified Signed Classroom QR Scans ({eduMetrics?.attendance_rate_today ?? 0}% Present Today)
          </div>
          <div style={{ ...dividerStyle, backgroundColor: tokens.borderSubtle }} />
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Critical SARDO Risk:</span>
            <strong style={{ color: brand.danger }}>{sardoData?.critical_sardo_count ?? 0} Learners</strong>
          </div>
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Early-Warning Watch:</span>
            <strong style={{ color: brand.warning }}>{sardoData?.early_warning_count ?? 0} Learners</strong>
          </div>
        </div>

        <div style={{ ...cardStyle, backgroundColor: tokens.bgSurfaceSubtle, borderColor: tokens.borderSubtle }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ ...pillTagStyle, backgroundColor: tokens.infoLight, color: brand.secondary }}>
              LEARNER INCLUSION &amp; 4Ps TRACKING
            </span>
            <Users size={18} color={brand.secondary} />
          </div>
          <div style={{ ...metricValueStyle, color: tokens.textPrimary }}>
            {loading
              ? '...'
              : `${inclusionMetrics?.male_attendance_rate_today ?? 0}% M / ${inclusionMetrics?.female_attendance_rate_today ?? 0}% F`}
          </div>
          <div style={{ ...metricSubStyle, color: tokens.textMuted }}>
            Live Gender Parity Index: {inclusionMetrics?.gender_parity_index ?? '1.00'}
          </div>
          <div style={{ ...dividerStyle, backgroundColor: tokens.borderSubtle }} />
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Enrolled Male / Female:</span>
            <strong style={{ color: tokens.textPrimary }}>
              {inclusionMetrics?.male_learners ?? 0} M &bull; {inclusionMetrics?.female_learners ?? 0} F
            </strong>
          </div>
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>4Ps / CCT Beneficiaries:</span>
            <strong style={{ color: brand.secondary }}>{inclusionMetrics?.cct_4ps_beneficiaries_monitored ?? 0} Learners</strong>
          </div>
        </div>

        <div style={{ ...cardStyle, backgroundColor: tokens.bgSurfaceSubtle, borderColor: tokens.borderSubtle }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ ...pillTagStyle, backgroundColor: tokens.warningLight, color: brand.warning }}>
                TEACHER WORKLOAD &amp; SAVINGS
              </span>
              <span
                title={
                  workloadMetrics?.estimation_note ||
                  'Estimated projection based on active teachers and avoided hardware costs.'
                }
                style={{
                  ...pillTagStyle,
                  backgroundColor: tokens.bgSurface,
                  color: tokens.textSecondary,
                  border: `1px solid ${tokens.borderStrong}`,
                }}
              >
                ESTIMATED
              </span>
            </div>
            <Briefcase size={18} color={brand.warning} />
          </div>
          <div style={{ ...metricValueStyle, color: tokens.textPrimary }}>
            {loading ? '...' : `~${workloadMetrics?.teacher_hours_saved_monthly ?? 0} hrs/mo`}
          </div>
          <div style={{ ...metricSubStyle, color: tokens.textMuted }}>
            Estimated Teacher Clerical Time Saved on SF1/SF2/DTR (4 hrs/teacher/mo)
          </div>
          <div style={{ ...dividerStyle, backgroundColor: tokens.borderSubtle }} />
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Est. Hardware Cost Avoided:</span>
            <strong style={{ color: brand.success }}>
              ~PHP {((workloadMetrics?.zero_hardware_capex_saved_usd ?? 0) * 56).toLocaleString()}
            </strong>
          </div>
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Active Class Schedules (Live):</span>
            <strong style={{ color: tokens.textPrimary }}>{workloadMetrics?.active_schedules ?? 0} Periods</strong>
          </div>
        </div>

        <div style={{ ...cardStyle, backgroundColor: tokens.bgSurfaceSubtle, borderColor: tokens.borderSubtle }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ ...pillTagStyle, backgroundColor: tokens.successLight, color: brand.success }}>
                PAPERLESS SCHOOL OPERATIONS
              </span>
              <span
                title={
                  paperlessMetrics?.estimation_note ||
                  'Estimated projection based on live attendance scans, active sections, and active teachers.'
                }
                style={{
                  ...pillTagStyle,
                  backgroundColor: tokens.bgSurface,
                  color: tokens.textSecondary,
                  border: `1px solid ${tokens.borderStrong}`,
                }}
              >
                ESTIMATED
              </span>
            </div>
            <Leaf size={18} color={brand.success} />
          </div>
          <div style={{ ...metricValueStyle, color: brand.success }}>
            {loading ? '...' : `~${(paperlessMetrics?.paper_sheets_saved ?? 0).toLocaleString()} Sheets`}
          </div>
          <div style={{ ...metricSubStyle, color: tokens.textMuted }}>
            Estimated Paper Class Lists Saved (~{paperlessMetrics?.estimated_co2_reduced_kg ?? 0} kg CO2e reduced)
          </div>
          <div style={{ ...dividerStyle, backgroundColor: tokens.borderSubtle }} />
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Est. Hardware Waste Avoided:</span>
            <strong style={{ color: tokens.textPrimary }}>~{paperlessMetrics?.hardware_ewaste_avoided_kg ?? 0} kg</strong>
          </div>
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Est. Annual Savings:</span>
            <strong style={{ color: brand.success }}>
              ~PHP {(paperlessMetrics?.estimated_annual_savings_php ?? 0).toLocaleString()}
            </strong>
          </div>
        </div>

        <div style={{ ...cardStyle, backgroundColor: tokens.bgSurfaceSubtle, borderColor: tokens.borderSubtle }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ ...pillTagStyle, backgroundColor: tokens.accentPurpleBg, color: brand.accentPurple }}>
              CAMPUS GEOFENCE &amp; AUDIT TRAIL
            </span>
            <Smartphone size={18} color={brand.accentPurple} />
          </div>
          <div style={{ ...metricValueStyle, color: tokens.textPrimary }}>
            {loading
              ? '...'
              : `${governanceMetrics?.teachers_face_gps_verified_today ?? 0} / ${governanceMetrics?.total_active_teachers ?? 0}`}
          </div>
          <div style={{ ...metricSubStyle, color: tokens.textMuted }}>
            Teachers Verified via Phone Fingerprint / Biometric &amp; Campus GPS Today
          </div>
          <div style={{ ...dividerStyle, backgroundColor: tokens.borderSubtle }} />
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Open Loafing &amp; Cutting Alerts:</span>
            <strong style={{ color: tokens.textPrimary }}>
              {(governanceMetrics?.open_loafing_incidents ?? 0).toLocaleString()} Active
            </strong>
          </div>
          <div style={{ ...metaRowStyle, color: tokens.textSecondary }}>
            <span>Audit Logs (Month):</span>
            <strong style={{ color: tokens.textPrimary }}>
              {(governanceMetrics?.tamper_evident_audit_logs_this_month ?? 0).toLocaleString()} Records
            </strong>
          </div>
        </div>
      </div>

      <div
        style={{
          fontSize: '0.72rem',
          color: tokens.textSecondary,
          backgroundColor: tokens.bgSurfaceSubtle,
          border: `1px solid ${tokens.borderSubtle}`,
          borderRadius: 8,
          padding: '8px 12px',
          lineHeight: 1.45,
        }}
      >
        <strong style={{ color: tokens.textPrimary }}>Data Transparency Note:</strong>{' '}
        {impactData?.estimation_notes?.summary ||
          'Attendance counts, gender parity, SARDO flags, GPS check-ins, and audit logs come directly from the live school database. Time, cost, paper, e-waste, and carbon savings marked ESTIMATED are planning projections based on active school counts.'}
      </div>

      <div style={{ ...sardoBoxStyle, backgroundColor: tokens.bgSurfaceSubtle, borderColor: tokens.borderSubtle }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={17} color={filteredAtRiskStudents.length > 0 ? brand.danger : brand.success} />
            <span style={{ fontSize: '0.88rem', fontWeight: 800, color: tokens.textPrimary }}>
              SARDO Dropout Early-Warning Class List (Last 30 Days: {filteredAtRiskStudents.length} Flagged)
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {canDownloadSardoPdf && (
              <ExportFormatMenu
                onExport={handleExportSardo}
                onPrint={handlePrintSardo}
                loadingFormat={exportingSardoFmt}
                label="Export Risk List"
                variant="primary"
              />
            )}
            {filteredAtRiskStudents.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAtRiskList(!showAtRiskList)}
                style={{
                  ...toggleBtnStyle,
                  backgroundColor: tokens.bgSurface,
                  borderColor: tokens.borderStrong,
                  color: tokens.textPrimary,
                }}
              >
                {showAtRiskList ? 'Hide Class List' : 'Show Class List'}
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <select
            aria-label="Filter SARDO list by grade level"
            value={sardoGradeFilter}
            onChange={(e) => {
              setSardoGradeFilter(e.target.value);
              setSardoSectionFilter('ALL');
            }}
            style={{ ...ui.input, width: 'auto', padding: '5px 9px', fontSize: '0.74rem' }}
          >
            <option value="ALL">All Grades</option>
            {gradeOptions.map((g: any) => (
              <option key={g.id} value={String(g.id)}>
                {g.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter SARDO list by section"
            value={sardoSectionFilter}
            onChange={(e) => setSardoSectionFilter(e.target.value)}
            style={{ ...ui.input, width: 'auto', padding: '5px 9px', fontSize: '0.74rem' }}
          >
            <option value="ALL">All Sections</option>
            {sectionOptions.map((sec: any) => (
              <option key={sec.id} value={String(sec.id)}>
                {sec.display_label || `${sec.grade_level_name ? `${sec.grade_level_name} - ` : ''}${sec.name}`}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter SARDO list by risk level"
            value={sardoRiskFilter}
            onChange={(e) => setSardoRiskFilter(e.target.value)}
            style={{ ...ui.input, width: 'auto', padding: '5px 9px', fontSize: '0.74rem' }}
          >
            <option value="ALL">All Risk Levels</option>
            <option value="CRITICAL_SARDO">Critical SARDO</option>
            <option value="EARLY_WARNING">Early Warning</option>
          </select>

          <input
            type="text"
            aria-label="Search SARDO class list"
            maxLength={80}
            value={sardoSearch}
            onChange={(e) => setSardoSearch(e.target.value.replace(/[\u0000-\u001F\u007F<>]/g, '').slice(0, 80))}
            placeholder="Search student, LRN, or adviser..."
            style={{ ...ui.input, width: 210, padding: '5px 9px', fontSize: '0.74rem' }}
          />
        </div>

        {filteredAtRiskStudents.length === 0 ? (
          <div style={{ ...healthyBannerStyle, backgroundColor: tokens.successLight, color: brand.success }}>
            <CheckCircle2 size={16} color={brand.success} />
            <span>
              {atRiskStudents.length === 0
                ? 'Zero learners are currently flagged for SARDO dropout risk over the last 30 days. All class lists have healthy attendance.'
                : 'No students match the selected SARDO filters.'}
            </span>
          </div>
        ) : (
          showAtRiskList && (
            <div style={{ overflowX: 'auto', marginTop: 10 }}>
              <table style={{ ...tableStyle, backgroundColor: tokens.bgSurface }}>
                <thead>
                  <tr style={{ backgroundColor: tokens.bgSurfaceSubtle, textAlign: 'left' }}>
                    <th style={{ ...thStyle, color: tokens.textMuted }}>Learner Name &amp; LRN</th>
                    <th style={{ ...thStyle, color: tokens.textMuted }}>Grade &amp; Section</th>
                    <th style={{ ...thStyle, color: tokens.textMuted }}>30-Day Attendance</th>
                    <th style={{ ...thStyle, color: tokens.textMuted }}>SARDO Risk Score</th>
                    <th style={{ ...thStyle, color: tokens.textMuted }}>Recommended Intervention</th>
                  </tr>
                </thead>
                <tbody>
                  {(showAllSardo ? filteredAtRiskStudents : filteredAtRiskStudents.slice(0, 12)).map((st: any) => {
                    const isCritical = st.risk_level === 'CRITICAL_SARDO';
                    return (
                      <tr key={st.student_id} style={{ borderTop: `1px solid ${tokens.borderSubtle}` }}>
                        <td style={tdStyle}>
                          <div style={{ fontWeight: 800, color: tokens.textPrimary }}>{st.full_name}</div>
                          <div style={{ fontSize: '0.7rem', color: tokens.textMuted }}>
                            LRN: {st.lrn} {st.is_4ps_beneficiary ? '• 4Ps Beneficiary' : ''}
                          </div>
                        </td>
                        <td style={{ ...tdStyle, color: tokens.textPrimary }}>{st.section}</td>
                        <td style={tdStyle}>
                          <span style={{ color: brand.danger, fontWeight: 700 }}>{st.absent_days_30d} Absent</span>
                          {' • '}
                          <span style={{ color: brand.warning, fontWeight: 700 }}>{st.cutting_days_30d} Cutting</span>
                          {' • '}
                          <span style={{ color: tokens.textMuted }}>{st.late_days_30d} Late</span>
                        </td>
                        <td style={tdStyle}>
                          <span
                            style={{
                              padding: '3px 8px',
                              borderRadius: 10,
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              backgroundColor: isCritical ? tokens.dangerLight : tokens.warningLight,
                              color: isCritical ? brand.danger : brand.warning,
                              border: `1px solid ${isCritical ? brand.danger : brand.warning}`,
                            }}
                          >
                            {isCritical ? 'CRITICAL SARDO' : 'EARLY WARNING'} ({st.risk_score}%)
                          </span>
                        </td>
                        <td style={{ ...tdStyle, fontSize: '0.74rem', color: tokens.textSecondary }}>
                          {st.recommended_intervention}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredAtRiskStudents.length > 12 && (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8 }}>
                  <button
                    type="button"
                    onClick={() => setShowAllSardo((prev) => !prev)}
                    style={{
                      ...toggleBtnStyle,
                      backgroundColor: tokens.bgSurface,
                      borderColor: tokens.borderStrong,
                      color: brand.primary,
                    }}
                  >
                    {showAllSardo
                      ? 'Show Top 12'
                      : `Show All ${filteredAtRiskStudents.length} Flagged Students`}
                  </button>
                </div>
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
};

const containerStyle: React.CSSProperties = {
  borderRadius: 12,
  borderWidth: 1,
  borderStyle: 'solid',
  padding: 18,
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
  marginBottom: 16,
};

const headerBarStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  flexWrap: 'wrap',
  gap: 12,
};

const badgePillStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '3px 10px',
  borderRadius: 12,
  fontSize: '0.68rem',
  fontWeight: 800,
};

const privacyPillStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '3px 10px',
  borderRadius: 12,
  fontSize: '0.68rem',
  fontWeight: 700,
};

const secondaryBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '7px 12px',
  borderRadius: 8,
  borderWidth: 1,
  borderStyle: 'solid',
  fontSize: '0.76rem',
  fontWeight: 700,
  cursor: 'pointer',
};

const cardsGridStyle: React.CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))',
  gap: 12,
};

const cardStyle: React.CSSProperties = {
  borderRadius: 10,
  borderWidth: 1,
  borderStyle: 'solid',
  padding: 14,
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const pillTagStyle: React.CSSProperties = {
  fontSize: '0.64rem',
  fontWeight: 900,
  padding: '3px 8px',
  borderRadius: 999,
  letterSpacing: '0.04em',
};

const metricValueStyle: React.CSSProperties = {
  fontSize: '1.35rem',
  fontWeight: 900,
  marginTop: 4,
};

const metricSubStyle: React.CSSProperties = {
  fontSize: '0.72rem',
  lineHeight: 1.35,
};

const dividerStyle: React.CSSProperties = {
  height: 1,
  margin: '4px 0',
};

const metaRowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  fontSize: '0.72rem',
};

const sardoBoxStyle: React.CSSProperties = {
  borderRadius: 10,
  borderWidth: 1,
  borderStyle: 'solid',
  padding: 14,
};

const toggleBtnStyle: React.CSSProperties = {
  padding: '5px 10px',
  borderRadius: 6,
  borderWidth: 1,
  borderStyle: 'solid',
  fontSize: '0.72rem',
  fontWeight: 700,
  cursor: 'pointer',
};

const healthyBannerStyle: React.CSSProperties = {
  marginTop: 10,
  padding: '10px 12px',
  borderRadius: 8,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: '0.78rem',
  fontWeight: 700,
};

const tableStyle: React.CSSProperties = {
  width: '100%',
  borderCollapse: 'collapse',
  borderRadius: 8,
  overflow: 'hidden',
};

const thStyle: React.CSSProperties = {
  padding: '8px 10px',
  fontSize: '0.68rem',
  fontWeight: 800,
  textTransform: 'uppercase',
};

const tdStyle: React.CSSProperties = {
  padding: '9px 10px',
  fontSize: '0.78rem',
  verticalAlign: 'middle',
};

export default EnterpriseSDGWidget;
