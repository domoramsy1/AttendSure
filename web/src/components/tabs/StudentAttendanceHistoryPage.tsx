// AttendSure Web - All-Students Attendance History (School-Wide / Class-List & Per-Student Timeline)
// File: D:\AttendSure\web\src\components\tabs\StudentAttendanceHistoryPage.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import apiClient, { peekApiCache } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import { formatSchoolYearLabel, sortSchoolYears } from '../../utils/academicSort';
import {
  downloadAuthenticatedExport,
  type CanonicalExportFormat,
} from '../../utils/downloadExport';
import { exportStructuredDocument } from '../../utils/reportExporters';
import { getManilaParts, getServerNow } from '../../utils/timeFormat';
import {
  DepEdStandardFooter,
  DepEdStandardLetterhead,
} from '../reports/DepEdReportHeaderFooter';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { AcademicFilterBar, type AcademicFilterMetadata } from '../common/AcademicFilterBar';
import { StatsCard } from '../common/StatsCard';
import { StatusBadge } from '../common/StatusBadge';
import { ProfileAvatar } from '../common/ProfileAvatar';
import { Pagination, ALL_ROWS_SIZE } from '../common/Pagination';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  List,
  Loader2,
  Percent,
  Users,
  XCircle,
} from 'lucide-react';

interface StudentSummaryRow {
  student_id: number;
  lrn: string;
  full_name: string;
  sex: string;
  photo_url?: string | null;
  section_label: string;
  school_year_label: string;
  adviser_name: string;
  first_recorded_date: string | null;
  total_days: number;
  present_count: number;
  late_count: number;
  absent_count: number;
  excused_count: number;
  attendance_rate: number;
}

interface DailyLogRow {
  id: number;
  date: string;
  date_display: string;
  day_of_week: string;
  school_year_label: string;
  student_id: number;
  lrn: string;
  full_name: string;
  sex: string;
  section_label: string;
  time_in: string;
  status: string;
  status_label: string;
  recorded_by: string;
  remarks: string;
}

interface HistoryListResponse {
  school: {
    school_id: string;
    school_name: string;
    school_logo?: string | null;
    left_logo?: string | null;
    principal_name?: string;
    principal_title?: string;
  };
  view_mode: 'summary' | 'daily';
  filters: {
    date_range_label: string;
    section_label: string;
    status: string;
  };
  summary: {
    first_recorded_display: string;
    total_students: number;
    total_logs: number;
    present_count: number;
    late_count: number;
    absent_count: number;
    excused_count: number;
    attendance_rate: number;
  };
  signatories: {
    prepared_by_name: string;
    prepared_by_title: string;
    approved_by_name: string;
    approved_by_title: string;
  };
  generated_at: string;
  count: number;
  total_pages: number;
  current_page: number;
  page_size: number;
  student_summaries: StudentSummaryRow[];
  daily_logs: DailyLogRow[];
}

interface TimelineMonthGroup {
  group_header: string;
  school_year_label: string;
  month_label: string;
  section_label: string;
  present_count: number;
  late_count: number;
  absent_count: number;
  excused_count: number;
  total_days: number;
  records: Array<{
    id: number;
    date_display: string;
    day_of_week: string;
    section_label: string;
    time_in: string;
    status: string;
    status_label: string;
    recorded_by: string;
    remarks: string;
  }>;
}

interface IndividualTimelineResponse {
  school: {
    school_id: string;
    school_name: string;
    school_logo?: string | null;
    left_logo?: string | null;
  };
  student: {
    id: number;
    lrn: string;
    full_name: string;
    sex: string;
    photo_url?: string | null;
    section_label: string;
    adviser_name: string;
  };
  filters: {
    date_range_label: string;
    status: string;
  };
  summary: {
    first_recorded_display: string;
    total_days_logged: number;
    present_count: number;
    late_count: number;
    absent_count: number;
    excused_count: number;
    attendance_rate: number;
  };
  grouped_timeline: TimelineMonthGroup[];
  signatories: {
    prepared_by_name: string;
    prepared_by_title: string;
    approved_by_name: string;
    approved_by_title: string;
  };
  generated_at: string;
}

export interface StudentAttendanceHistoryPageProps {
  initialStudentId?: number | null;
  onConsumeInitialStudent?: () => void;
}

const ATTENDANCE_STATUS_OPTIONS = [
  { value: 'ALL', label: 'All Attendance Statuses' },
  { value: 'PRESENT', label: 'Present' },
  { value: 'LATE', label: 'Late' },
  { value: 'ABSENT', label: 'Absent' },
  { value: 'EXCUSED', label: 'Excused' },
];

export const StudentAttendanceHistoryPage: React.FC<StudentAttendanceHistoryPageProps> = ({
  initialStudentId = null,
  onConsumeInitialStudent,
}) => {
  const { tokens, brand, fonts, ui } = useTheme();
  const { school: schoolCtx } = useSchool();
  const { showAlert } = useAlert();

  const [metadata, setMetadata] = useState<AcademicFilterMetadata | null>(null);
  const [viewMode, setViewMode] = useState<'summary' | 'daily'>('summary');
  const [schoolYearId, setSchoolYearId] = useState<string>('ALL');
  const [gradeLevelId, setGradeLevelId] = useState<string>('ALL');
  const [sectionId, setSectionId] = useState<string>('ALL');
  const [rangePreset, setRangePreset] = useState<string>('all_time');
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    String(getManilaParts(getServerNow()).month)
  );
  const [selectedYear, setSelectedYear] = useState<string>(() =>
    String(getManilaParts(getServerNow()).year)
  );
  const [selectedQuarter, setSelectedQuarter] = useState<string>('1');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortMode, setSortMode] = useState<'az' | 'deped_sex'>('az');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [data, setData] = useState<HistoryListResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  // View 2: Individual Student Timeline state
  const [timelineStudentId, setTimelineStudentId] = useState<number | null>(initialStudentId);
  const [timelineStatus, setTimelineStatus] = useState<string>('ALL');
  const [timelineSchoolYearId, setTimelineSchoolYearId] = useState<string>('ALL');
  const [timelineData, setTimelineData] = useState<IndividualTimelineResponse | null>(null);
  const [timelineLoading, setTimelineLoading] = useState<boolean>(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const timelineAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (initialStudentId) {
      setTimelineStudentId(initialStudentId);
      setTimelineStatus('ALL');
      setTimelineSchoolYearId('ALL');
      onConsumeInitialStudent?.();
    }
  }, [initialStudentId, onConsumeInitialStudent]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim().slice(0, 80));
      setCurrentPage(1);
    }, 260);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    const metaParams = { include_historical: 1 };
    const cachedMeta = peekApiCache<AcademicFilterMetadata>(
      API_ROUTES.reports.filterMetadata,
      metaParams
    );
    if (cachedMeta) {
      setMetadata(cachedMeta);
    }
    apiClient
      .get<AcademicFilterMetadata>(API_ROUTES.reports.filterMetadata, {
        params: metaParams,
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted && res.data) {
          setMetadata(res.data);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const buildListParams = useCallback((): Record<string, string | number> => {
    const params: Record<string, string | number> = {
      view_mode: viewMode,
      range_preset: rangePreset,
      status: statusFilter,
      sort_mode: sortMode,
    };
    if (schoolYearId !== 'ALL') params.school_year_id = schoolYearId;
    if (gradeLevelId !== 'ALL') params.grade_level_id = gradeLevelId;
    if (sectionId !== 'ALL') params.section_id = sectionId;
    if (debouncedSearch) params.search = debouncedSearch;
    if (rangePreset === 'month') {
      params.month = selectedMonth;
      params.year = selectedYear;
    } else if (rangePreset === 'quarter') {
      params.quarter = selectedQuarter;
    } else if (rangePreset === 'custom') {
      if (startDate) params.start_date = startDate;
      if (endDate) params.end_date = endDate;
    }
    return params;
  }, [
    viewMode,
    rangePreset,
    statusFilter,
    sortMode,
    schoolYearId,
    gradeLevelId,
    sectionId,
    debouncedSearch,
    selectedMonth,
    selectedYear,
    selectedQuarter,
    startDate,
    endDate,
  ]);

  const loadList = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    const isAll = pageSize >= ALL_ROWS_SIZE;
    const reqParams: Record<string, string | number> = {
      ...buildListParams(),
      page: isAll ? 1 : currentPage,
      page_size: isAll ? 'ALL' : pageSize,
    };
    const cached = peekApiCache<HistoryListResponse>(
      API_ROUTES.reports.studentAttendanceHistory,
      reqParams
    );
    if (cached) {
      setData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const res = await apiClient.get<HistoryListResponse>(
        API_ROUTES.reports.studentAttendanceHistory,
        {
          params: reqParams,
          signal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;
      setData(res.data);
    } catch (err: unknown) {
      const anyErr = err as { name?: string; code?: string };
      if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
        return;
      }
      setError(extractApiError(err, 'Could not load student attendance history.'));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [buildListParams, currentPage, pageSize]);

  useEffect(() => {
    if (timelineStudentId === null) {
      void loadList();
    }
    return () => listAbortRef.current?.abort();
  }, [timelineStudentId, loadList]);

  const loadTimeline = useCallback(async () => {
    if (!timelineStudentId) {
      setTimelineData(null);
      return;
    }
    timelineAbortRef.current?.abort();
    const controller = new AbortController();
    timelineAbortRef.current = controller;
    setTimelineLoading(true);
    setTimelineError(null);

    try {
      const res = await apiClient.get<IndividualTimelineResponse>(
        `${API_ROUTES.reports.studentAttendanceHistory}${timelineStudentId}/`,
        {
          params: {
            status: timelineStatus,
            school_year_id: timelineSchoolYearId !== 'ALL' ? timelineSchoolYearId : undefined,
          },
          signal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;
      setTimelineData(res.data);
    } catch (err: unknown) {
      const anyErr = err as { name?: string; code?: string };
      if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
        return;
      }
      setTimelineError(extractApiError(err, 'Could not load student attendance timeline.'));
      setTimelineData(null);
    } finally {
      if (!controller.signal.aborted) setTimelineLoading(false);
    }
  }, [timelineStudentId, timelineStatus, timelineSchoolYearId]);

  useEffect(() => {
    void loadTimeline();
    return () => timelineAbortRef.current?.abort();
  }, [loadTimeline]);

  const handleListExport = async (fmt: CanonicalExportFormat) => {
    setExportingFormat(fmt);
    try {
      await downloadAuthenticatedExport({
        url: API_ROUTES.reports.studentAttendanceHistory,
        params: { ...buildListParams(), export_format: fmt },
        fallbackFilename: `Student_Attendance_History_${viewMode}.${fmt}`,
      });
    } catch (err) {
      showAlert({ title: 'Download Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleListPrintFull = async () => {
    if (!data) return;
    setExportingFormat('print');
    try {
      const res = await apiClient.get<HistoryListResponse>(
        API_ROUTES.reports.studentAttendanceHistory,
        { params: { ...buildListParams(), page: 1, page_size: 'ALL' } }
      );
      const full = res.data;
      const isDaily = full.view_mode === 'daily';
      await exportStructuredDocument({
        format: 'print',
        baseFilename: `Student_Attendance_History_${full.view_mode}`,
        formCode: 'STUATT',
        title: 'Student Attendance History Report (SF2-Aligned)',
        subtitle: `Section: ${full.filters.section_label} • Period: ${full.filters.date_range_label} • Status: ${full.filters.status}`,
        headers: isDaily
          ? ['Date', 'Day', 'LRN', 'Student Name', 'Sex', 'Grade & Section', 'Time In', 'Status', 'Recorded By', 'Remarks']
          : ['LRN', 'Student Full Name', 'Sex', 'Grade & Section', 'School Year', 'Days', 'Present', 'Late', 'Absent', 'Excused', 'Rate (%)'],
        rows: isDaily
          ? (full.daily_logs || []).map((r) => [
              r.date_display,
              r.day_of_week,
              r.lrn,
              r.full_name,
              r.sex,
              r.section_label,
              r.time_in,
              r.status_label,
              r.recorded_by,
              r.remarks,
            ])
          : (full.student_summaries || []).map((r) => [
              r.lrn,
              r.full_name,
              r.sex,
              r.section_label,
              r.school_year_label,
              r.total_days,
              r.present_count,
              r.late_count,
              r.absent_count,
              r.excused_count,
              `${r.attendance_rate}%`,
            ]),
        school: { ...schoolCtx, ...(full.school || {}) },
        preparedBy: full.signatories?.prepared_by_name || '',
        preparedTitle: full.signatories?.prepared_by_title || 'Homeroom Adviser',
        landscape: true,
      });
    } catch (err) {
      showAlert({ title: 'Print Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleTimelineExport = async (fmt: CanonicalExportFormat) => {
    if (!timelineStudentId || !timelineData) return;
    setExportingFormat(fmt);
    try {
      await downloadAuthenticatedExport({
        url: `${API_ROUTES.reports.studentAttendanceHistory}${timelineStudentId}/`,
        params: {
          status: timelineStatus,
          school_year_id: timelineSchoolYearId !== 'ALL' ? timelineSchoolYearId : undefined,
          export_format: fmt,
        },
        fallbackFilename: `Student_Timeline_${timelineData.student.lrn}.${fmt}`,
      });
    } catch (err) {
      showAlert({ title: 'Download Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleResetFilters = () => {
    setSchoolYearId('ALL');
    setGradeLevelId('ALL');
    setSectionId('ALL');
    setRangePreset('all_time');
    setStartDate('');
    setEndDate('');
    setStatusFilter('ALL');
    setSortMode('az');
    setSearchQuery('');
    setCurrentPage(1);
  };

  // ============================================================================
  // VIEW 2: INDIVIDUAL STUDENT FULL ATTENDANCE TIMELINE (START -> PRESENT)
  // ============================================================================
  if (timelineStudentId !== null) {
    const tStu = timelineData?.student;
    const tSum = timelineData?.summary;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 'clamp(12px, 2vw, 20px)' }}>
        <div
          className="no-print"
          style={{
            ...ui.card,
            padding: '12px 16px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                setTimelineStudentId(null);
                setTimelineData(null);
                setTimelineStatus('ALL');
                setTimelineSchoolYearId('ALL');
              }}
              style={ui.btnSecondary}
            >
              <ArrowLeft size={14} />
              <span>Back to All Students</span>
            </button>

            <select
              aria-label="Filter timeline school year"
              value={timelineSchoolYearId}
              onChange={(e) => setTimelineSchoolYearId(e.target.value)}
              style={{ ...ui.input, width: 'auto', minWidth: 210, padding: '6px 10px', fontSize: fonts.size.sm, fontWeight: 600 }}
            >
              <option value="ALL">All School Years (Start to Present)</option>
              {sortSchoolYears(metadata?.school_years || []).map((sy) => (
                <option key={sy.id} value={String(sy.id)}>
                  {sy.label || formatSchoolYearLabel(sy.name)}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter timeline status"
              value={timelineStatus}
              onChange={(e) => setTimelineStatus(e.target.value)}
              style={{ ...ui.input, width: 'auto', minWidth: 165, padding: '6px 10px', fontSize: fonts.size.sm, fontWeight: 600 }}
            >
              {ATTENDANCE_STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <ExportFormatMenu
              onExport={handleTimelineExport}
              onPrint={() => {
                if (window.attendSureDesktop?.printPage) {
                  void window.attendSureDesktop.printPage();
                } else {
                  window.print();
                }
              }}
              loadingFormat={exportingFormat}
              disabled={!timelineData || timelineLoading}
              variant="primary"
              label="Export"
            />
          </div>
        </div>

        {timelineError && (
          <div
            className="no-print"
            style={{
              ...ui.subtleBox,
              backgroundColor: tokens.dangerLight,
              borderColor: brand.danger,
              color: brand.danger,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontWeight: 700,
            }}
          >
            <AlertCircle size={16} />
            <span>{timelineError}</span>
          </div>
        )}

        {timelineLoading ? (
          <div style={{ ...ui.card, padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <Loader2 size={26} className="animate-spin" color={brand.primary} style={{ margin: '0 auto 8px', display: 'block' }} />
            <span>Loading student attendance timeline...</span>
          </div>
        ) : timelineData && tStu && tSum ? (
          <div className="official-print-sheet" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="print-only">
              <DepEdStandardLetterhead
                title="Individual Student Attendance Timeline"
                subtitle={`${tStu.full_name} (LRN: ${tStu.lrn}) • ${tStu.section_label} • ${timelineData.filters.date_range_label}`}
                schoolOverride={timelineData.school}
                compact
              />
            </div>
            {/* Student Banner Card */}
            <div style={{ ...ui.card, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <ProfileAvatar photoUrl={tStu.photo_url} name={tStu.full_name} size={46} iconSize={20} />
                <div>
                  <div style={{ fontSize: fonts.size.md, fontWeight: 900, color: tokens.textPrimary }}>
                    {tStu.full_name}
                  </div>
                  <div style={{ fontSize: fonts.size.sm, color: tokens.textSecondary, fontWeight: 600 }}>
                    LRN: <strong style={{ fontFamily: fonts.mono }}>{tStu.lrn}</strong> • {tStu.section_label} • Adviser: {tStu.adviser_name}
                  </div>
                  <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, marginTop: 2 }}>
                    First Recorded Scan: <strong>{tSum.first_recorded_display}</strong> • Range: {timelineData.filters.date_range_label}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <StatusBadge status="PRESENT" label={`Present: ${tSum.present_count}`} />
                <StatusBadge status="LATE" label={`Late: ${tSum.late_count}`} />
                <StatusBadge status="ABSENT" label={`Absent: ${tSum.absent_count}`} />
                <StatusBadge status="EXCUSED" label={`Excused: ${tSum.excused_count}`} />
                <StatusBadge status="ACTIVE" label={`Rate: ${tSum.attendance_rate}%`} />
              </div>
            </div>

            {timelineData.grouped_timeline.length === 0 ? (
              <div style={{ ...ui.card, padding: 36, textAlign: 'center', color: tokens.textMuted }}>
                No attendance logs found for this student in the selected filter.
              </div>
            ) : (
              timelineData.grouped_timeline.map((grp) => (
                <div key={grp.group_header} style={{ ...ui.card, padding: 0, overflow: 'hidden' }}>
                  <div
                    style={{
                      padding: '10px 14px',
                      backgroundColor: tokens.primaryLight,
                      borderBottomWidth: 1,
                      borderBottomStyle: 'solid',
                      borderBottomColor: tokens.borderSubtle,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <div style={{ fontWeight: 900, color: brand.primary, fontSize: fonts.size.base }}>
                      {grp.group_header}
                    </div>
                    <div style={{ fontSize: fonts.size.xs, fontWeight: 700, color: tokens.textSecondary }}>
                      Present: {grp.present_count} • Late: {grp.late_count} • Absent: {grp.absent_count} • Excused: {grp.excused_count}
                    </div>
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                      <thead>
                        <tr>
                          <th style={ui.th}>Date</th>
                          <th style={ui.th}>Day</th>
                          <th style={ui.th}>Section</th>
                          <th style={ui.th}>Time In</th>
                          <th style={ui.th}>Status</th>
                          <th style={ui.th}>Recorded By</th>
                          <th style={ui.th}>Remarks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {grp.records.map((rec) => (
                          <tr key={rec.id}>
                            <td style={{ ...ui.td, fontWeight: 800 }}>{rec.date_display}</td>
                            <td style={ui.td}>{rec.day_of_week}</td>
                            <td style={ui.td}>{rec.section_label}</td>
                            <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 700 }}>{rec.time_in}</td>
                            <td style={ui.td}>
                              <StatusBadge status={rec.status} label={rec.status_label} />
                            </td>
                            <td style={ui.td}>{rec.recorded_by}</td>
                            <td style={{ ...ui.td, fontSize: fonts.size.sm, color: tokens.textSecondary }}>{rec.remarks}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            )}
            <div className="print-only">
              <DepEdStandardFooter
                schoolOverride={timelineData.school}
                generatedAt={timelineData.generated_at}
                referenceCode={`LRN-${tStu.lrn}`}
              />
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ============================================================================
  // VIEW 1: CLASS-LIST & SCHOOL-WIDE STUDENT ATTENDANCE HISTORY
  // ============================================================================
  const sum = data?.summary;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 'clamp(12px, 2vw, 20px)' }}>
      <AcademicFilterBar
        metadata={metadata}
        schoolYearId={schoolYearId}
        onSchoolYearChange={(val) => {
          setSchoolYearId(val);
          setCurrentPage(1);
        }}
        gradeLevelId={gradeLevelId}
        onGradeLevelChange={(val) => {
          setGradeLevelId(val);
          setCurrentPage(1);
        }}
        sectionId={sectionId}
        onSectionChange={(val) => {
          setSectionId(val);
          setCurrentPage(1);
        }}
        showDateControls
        rangePreset={rangePreset}
        onRangePresetChange={(val) => {
          setRangePreset(val);
          setCurrentPage(1);
        }}
        selectedMonth={selectedMonth}
        onSelectedMonthChange={(val) => {
          setSelectedMonth(val);
          setCurrentPage(1);
        }}
        selectedYear={selectedYear}
        onSelectedYearChange={(val) => {
          setSelectedYear(val);
          setCurrentPage(1);
        }}
        selectedQuarter={selectedQuarter}
        onSelectedQuarterChange={(val) => {
          setSelectedQuarter(val);
          setCurrentPage(1);
        }}
        startDate={startDate}
        onStartDateChange={(val) => {
          setStartDate(val);
          setCurrentPage(1);
        }}
        endDate={endDate}
        onEndDateChange={(val) => {
          setEndDate(val);
          setCurrentPage(1);
        }}
        showStatusFilter
        statusOptions={ATTENDANCE_STATUS_OPTIONS}
        statusValue={statusFilter}
        onStatusChange={(val) => {
          setStatusFilter(val);
          setCurrentPage(1);
        }}
        showSortToggle
        sortMode={sortMode}
        onSortModeChange={(val) => {
          setSortMode(val);
          setCurrentPage(1);
        }}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onResetFilters={handleResetFilters}
        rightSlot={
          <ExportFormatMenu
            onExport={handleListExport}
            onPrint={handleListPrintFull}
            loadingFormat={exportingFormat}
            disabled={loading || !data}
            variant="primary"
            label="Export"
          />
        }
      />

      {/* Summary Cards */}
      <div
        className="no-print"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))',
          gap: 10,
        }}
      >
        <StatsCard
          label="STUDENTS IN SCOPE"
          value={(sum?.total_students ?? 0).toLocaleString()}
          helpText={`First log: ${sum?.first_recorded_display || '—'}`}
          badge={<Users size={17} color={brand.primary} />}
        />
        <StatsCard
          label="PRESENT LOGS"
          value={(sum?.present_count ?? 0).toLocaleString()}
          valueColor={brand.success}
          helpText={`Total logs: ${(sum?.total_logs ?? 0).toLocaleString()}`}
          badge={<CheckCircle2 size={17} color={brand.success} />}
        />
        <StatsCard
          label="LATE LOGS"
          value={(sum?.late_count ?? 0).toLocaleString()}
          valueColor={brand.warning}
          helpText="Recorded tardy arrivals"
          badge={<Clock size={17} color={brand.warning} />}
        />
        <StatsCard
          label="ABSENT LOGS"
          value={(sum?.absent_count ?? 0).toLocaleString()}
          valueColor={brand.danger}
          helpText={`Excused: ${(sum?.excused_count ?? 0).toLocaleString()}`}
          badge={<XCircle size={17} color={brand.danger} />}
        />
        <StatsCard
          label="ATTENDANCE RATE"
          value={`${sum?.attendance_rate ?? 0}%`}
          valueColor={brand.primary}
          helpText={data?.filters?.date_range_label || 'All Time'}
          badge={<Percent size={17} color={brand.primary} />}
        />
      </div>

      {/* View Switcher Bar */}
      <div
        className="no-print"
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
      >
        <div
          style={{
            display: 'inline-flex',
            backgroundColor: tokens.bgSurface,
            borderRadius: 10,
            padding: 4,
            borderWidth: 1,
            borderStyle: 'solid',
            borderColor: tokens.borderSubtle,
          }}
        >
          <button
            type="button"
            onClick={() => {
              setViewMode('summary');
              setCurrentPage(1);
            }}
            style={{
              ...ui.btnSecondary,
              borderWidth: 0,
              backgroundColor: viewMode === 'summary' ? brand.buttonBg : 'transparent',
              color: viewMode === 'summary' ? tokens.onPrimary : tokens.textSecondary,
            }}
          >
            <Users size={14} />
            <span>Per-Student Totals (Click Student for Timeline)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('daily');
              setCurrentPage(1);
            }}
            style={{
              ...ui.btnSecondary,
              borderWidth: 0,
              backgroundColor: viewMode === 'daily' ? brand.buttonBg : 'transparent',
              color: viewMode === 'daily' ? tokens.onPrimary : tokens.textSecondary,
            }}
          >
            <List size={14} />
            <span>Daily Attendance Logs</span>
          </button>
        </div>
      </div>

      {/* Official Print + Table Container */}
      <div className="official-print-sheet" style={{ ...ui.card, padding: 0, overflow: 'hidden' }}>
        <div className="print-only" style={{ padding: '10px 14px 4px' }}>
          <DepEdStandardLetterhead
            title="Student Attendance History Report (SF2-Aligned)"
            subtitle={`Section: ${data?.filters?.section_label || 'All'} • Period: ${data?.filters?.date_range_label || 'All Time'} • Status: ${data?.filters?.status || 'ALL'}`}
            schoolOverride={data?.school}
            compact
          />
        </div>

        {error && (
          <div
            className="no-print"
            style={{
              ...ui.subtleBox,
              margin: 14,
              backgroundColor: tokens.dangerLight,
              borderColor: brand.danger,
              color: brand.danger,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontWeight: 700,
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <Loader2 size={26} className="animate-spin" color={brand.primary} style={{ margin: '0 auto 8px', display: 'block' }} />
            <span>Loading student attendance history...</span>
          </div>
        ) : viewMode === 'summary' ? (
          !data || data.student_summaries.length === 0 ? (
            <div style={{ padding: 48, textAlign: 'center', color: tokens.textMuted }}>
              <Calendar size={34} style={{ margin: '0 auto 8px', display: 'block' }} />
              <div style={{ fontWeight: 800, color: tokens.textPrimary }}>No Student Attendance Records Found</div>
              <div style={{ fontSize: fonts.size.sm, marginTop: 3 }}>Try broadening the School Year, Grade, Section, or Date Range filter.</div>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr>
                    <th style={ui.th}>Student</th>
                    <th style={ui.th}>LRN</th>
                    <th style={ui.th}>Grade &amp; Section</th>
                    <th style={{ ...ui.th, textAlign: 'center' }}>Days Logged</th>
                    <th style={{ ...ui.th, textAlign: 'center' }}>Present</th>
                    <th style={{ ...ui.th, textAlign: 'center' }}>Late</th>
                    <th style={{ ...ui.th, textAlign: 'center' }}>Absent</th>
                    <th style={{ ...ui.th, textAlign: 'center' }}>Excused</th>
                    <th style={{ ...ui.th, textAlign: 'center' }}>Rate</th>
                    <th className="no-print" style={{ ...ui.th, textAlign: 'right' }}>Timeline</th>
                  </tr>
                </thead>
                <tbody>
                  {data.student_summaries.map((row) => (
                    <tr
                      key={row.student_id}
                      onClick={() => {
                        setTimelineStudentId(row.student_id);
                        setTimelineStatus('ALL');
                        setTimelineSchoolYearId('ALL');
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={ui.td}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <ProfileAvatar photoUrl={row.photo_url} name={row.full_name} size={32} iconSize={15} />
                          <div>
                            <div style={{ fontWeight: 800, color: tokens.textPrimary }}>{row.full_name}</div>
                            <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted }}>{row.sex}</div>
                          </div>
                        </div>
                      </td>
                      <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 700, fontSize: fonts.size.sm }}>
                        {row.lrn}
                      </td>
                      <td style={ui.td}>
                        <div style={{ fontWeight: 700 }}>{row.section_label}</div>
                        <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted }}>{row.adviser_name}</div>
                      </td>
                      <td style={{ ...ui.td, textAlign: 'center', fontWeight: 700 }}>{row.total_days}</td>
                      <td style={{ ...ui.td, textAlign: 'center', fontWeight: 800, color: brand.success }}>{row.present_count}</td>
                      <td style={{ ...ui.td, textAlign: 'center', fontWeight: 800, color: brand.warning }}>{row.late_count}</td>
                      <td style={{ ...ui.td, textAlign: 'center', fontWeight: 800, color: brand.danger }}>{row.absent_count}</td>
                      <td style={{ ...ui.td, textAlign: 'center', fontWeight: 700, color: brand.secondary }}>{row.excused_count}</td>
                      <td style={{ ...ui.td, textAlign: 'center', fontWeight: 900, color: brand.primary }}>
                        {row.attendance_rate}%
                      </td>
                      <td className="no-print" style={{ ...ui.td, textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTimelineStudentId(row.student_id);
                            setTimelineStatus('ALL');
                            setTimelineSchoolYearId('ALL');
                          }}
                          style={{ ...ui.btnSecondary, padding: '5px 10px', fontSize: fonts.size.xs }}
                        >
                          View Timeline
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : !data || data.daily_logs.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <Calendar size={34} style={{ margin: '0 auto 8px', display: 'block' }} />
            <div style={{ fontWeight: 800, color: tokens.textPrimary }}>No Daily Attendance Logs Found</div>
            <div style={{ fontSize: fonts.size.sm, marginTop: 3 }}>No daily records matched your current filter selection.</div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 880, borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={ui.th}>Date</th>
                  <th style={ui.th}>LRN</th>
                  <th style={ui.th}>Student Name</th>
                  <th style={ui.th}>Grade &amp; Section</th>
                  <th style={ui.th}>Time In</th>
                  <th style={ui.th}>Status</th>
                  <th style={ui.th}>Recorded By</th>
                  <th style={ui.th}>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {data.daily_logs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => {
                      setTimelineStudentId(log.student_id);
                      setTimelineStatus('ALL');
                      setTimelineSchoolYearId('ALL');
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <td style={{ ...ui.td, fontWeight: 700 }}>
                      {log.date_display} <span style={{ color: tokens.textMuted, fontWeight: 600 }}>({log.day_of_week})</span>
                    </td>
                    <td style={{ ...ui.td, fontFamily: fonts.mono, fontSize: fonts.size.sm }}>{log.lrn}</td>
                    <td style={{ ...ui.td, fontWeight: 800, color: brand.primary }}>{log.full_name}</td>
                    <td style={ui.td}>{log.section_label}</td>
                    <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 700 }}>{log.time_in}</td>
                    <td style={ui.td}>
                      <StatusBadge status={log.status} label={log.status_label} />
                    </td>
                    <td style={{ ...ui.td, fontSize: fonts.size.sm }}>{log.recorded_by}</td>
                    <td style={{ ...ui.td, fontSize: fonts.size.sm, color: tokens.textSecondary }}>{log.remarks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Print-Only Official Signatory Block */}
        {data && (
          <div className="print-only" style={{ padding: '18px 14px 8px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 32 }}>
              <div>
                <div style={{ fontSize: '0.72rem' }}>Prepared / Verified by:</div>
                <div style={{ marginTop: 22, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: tokens.textPrimary, fontWeight: 800 }}>
                  {data.signatories.prepared_by_name ? data.signatories.prepared_by_name.toUpperCase() : '\u00A0'}
                </div>
                <div style={{ fontSize: '0.72rem', marginTop: 2 }}>{data.signatories.prepared_by_title}</div>
              </div>
              <div>
                <div style={{ fontSize: '0.72rem' }}>Noted / Approved by:</div>
                <div style={{ marginTop: 22, borderBottomWidth: 1, borderBottomStyle: 'solid', borderBottomColor: tokens.textPrimary, fontWeight: 800 }}>
                  {data.signatories.approved_by_name ? data.signatories.approved_by_name.toUpperCase() : '\u00A0'}
                </div>
                <div style={{ fontSize: '0.72rem', marginTop: 2 }}>{data.signatories.approved_by_title}</div>
              </div>
            </div>
            <DepEdStandardFooter
              schoolOverride={data.school}
              generatedAt={data.generated_at}
              referenceCode={`ATT-${viewMode.toUpperCase()}`}
            />
          </div>
        )}

        <div className="no-print">
          <Pagination
            currentPage={currentPage}
            totalPages={data?.total_pages || 1}
            totalCount={data?.count || 0}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setCurrentPage(1);
            }}
            itemLabel={viewMode === 'daily' ? 'attendance logs' : 'students'}
          />
        </div>
      </div>
    </div>
  );
};

export default StudentAttendanceHistoryPage;
