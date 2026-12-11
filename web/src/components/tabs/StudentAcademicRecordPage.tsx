// AttendSure Web - Student Academic Profile, Enrollment Load Slip & Multi-Year SF10 History
// File: D:\AttendSure\web\src\components\tabs\StudentAcademicRecordPage.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import apiClient, { peekApiCache } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import {
  downloadAuthenticatedExport,
  type CanonicalExportFormat,
} from '../../utils/downloadExport';
import { exportStructuredDocument } from '../../utils/reportExporters';
import {
  DepEdStandardFooter,
  DepEdStandardLetterhead,
} from '../reports/DepEdReportHeaderFooter';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { AcademicFilterBar, type AcademicFilterMetadata } from '../common/AcademicFilterBar';
import { Pagination, ALL_ROWS_SIZE } from '../common/Pagination';
import { ProfileAvatar } from '../common/ProfileAvatar';
import { StatusBadge } from '../common/StatusBadge';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  GraduationCap,
  History,
  Loader2,
} from 'lucide-react';

interface DirectoryStudentItem {
  student_id: number;
  lrn: string;
  full_name: string;
  sex: string;
  age: number | null;
  photo_url?: string | null;
  education_level: string;
  grade_level_name: string;
  section_name: string;
  section_label: string;
  school_year_label: string;
  adviser_name: string;
  shs_track?: string;
  shs_strand_or_cluster?: string;
  enrollment_status: string;
  enrollment_status_label: string;
  enrolled_subjects_count: number;
  school_years_count: number;
}

interface SubjectLoadRow {
  row_number: number;
  subject_id: number;
  subject_code: string;
  subject_title: string;
  subject_type: string;
  section_name: string;
  room_name: string;
  days_label: string;
  time_range: string;
  days_time_room: string;
  teacher_name: string;
  term_code: string;
  term_label: string;
  school_year_term?: string;
  final_remark_code: string;
  final_remark: string;
  remarks: string;
}

interface AcademicHistoryGroup {
  enrollment_id: number;
  school_year_id: number;
  school_year_name: string;
  school_year_label: string;
  grade_level_name: string;
  education_level: string;
  is_shs: boolean;
  curriculum_label: string;
  shs_track: string;
  shs_strand_or_cluster: string;
  section_name: string;
  section_label: string;
  adviser_name: string;
  term_code: string;
  term_label: string;
  group_header: string;
  enrollment_status: string;
  enrollment_status_label: string;
  overall_remark: string;
  total_subjects: number;
  subjects: SubjectLoadRow[];
}

interface StudentAcademicDetail {
  school: {
    school_id: string;
    school_name: string;
    region: string;
    division: string;
    district: string;
    school_year: string;
    school_logo?: string | null;
    left_logo?: string | null;
    right_logo?: string | null;
    principal_name?: string;
    principal_title?: string;
  };
  student: {
    id: number;
    lrn: string;
    full_name: string;
    sex: string;
    birth_date: string;
    birth_date_display: string;
    age: number | null;
    home_address: string;
    contact_number: string;
    photo_url?: string | null;
  };
  available_school_years: Array<{
    school_year_id: number;
    school_year_name: string;
    school_year_label: string;
    grade_level_name: string;
    section_name: string;
    is_active: boolean;
  }>;
  current_enrollment: {
    enrollment_id: number;
    school_year_id: number;
    school_year_label: string;
    education_level: string;
    is_shs: boolean;
    grade_level_name: string;
    section_name: string;
    section_label: string;
    adviser_name: string;
    curriculum_type: string;
    curriculum_label: string;
    shs_track: string;
    shs_strand_or_cluster_label: string;
    shs_strand_or_cluster: string;
    semester_code: string;
    semester_label: string;
    available_semesters: Array<{ code: string; label: string }>;
    enrollment_status: string;
    enrollment_status_label: string;
    promotion_status_label: string;
    subjects: SubjectLoadRow[];
    total_subjects: number;
  } | null;
  academic_history: AcademicHistoryGroup[];
  history_order: 'asc' | 'desc';
  total_terms: number;
  total_history_subjects: number;
  signatories: {
    prepared_by_name: string;
    prepared_by_title: string;
    approved_by_name: string;
    approved_by_title: string;
  };
  generated_at: string;
  lrn_reference_code: string;
}

export interface StudentAcademicRecordPageProps {
  initialStudentId?: number | null;
  onConsumeInitialStudent?: () => void;
}

const ENROLLMENT_STATUS_OPTIONS = [
  { value: 'ALL', label: 'All Enrollment Statuses' },
  { value: 'ACTIVE', label: 'Active (Enrolled & Transferred In)' },
  { value: 'ENROLLED', label: 'Enrolled' },
  { value: 'TRANSFERRED_IN', label: 'Transferred In' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'TRANSFERRED_OUT', label: 'Transferred Out' },
  { value: 'DROPPED', label: 'Dropped' },
];

export const StudentAcademicRecordPage: React.FC<StudentAcademicRecordPageProps> = ({
  initialStudentId = null,
  onConsumeInitialStudent,
}) => {
  const { tokens, brand, fonts, ui } = useTheme();
  const { school: schoolCtx } = useSchool();
  const { showAlert } = useAlert();

  const [metadata, setMetadata] = useState<AcademicFilterMetadata | null>(null);
  const [schoolYearId, setSchoolYearId] = useState<string>('ALL');
  const [gradeLevelId, setGradeLevelId] = useState<string>('ALL');
  const [sectionId, setSectionId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortMode, setSortMode] = useState<'az' | 'deped_sex'>('az');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  const [students, setStudents] = useState<DirectoryStudentItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [listLoading, setListLoading] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  // Selected student detail state
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(initialStudentId);
  const [activeDocTab, setActiveDocTab] = useState<'SLIP' | 'HISTORY'>('SLIP');
  const [slipSchoolYearId, setSlipSchoolYearId] = useState<string>('');
  const [slipSemester, setSlipSemester] = useState<string>('ALL');
  const [historyOrder, setHistoryOrder] = useState<'asc' | 'desc'>('asc');
  const [detail, setDetail] = useState<StudentAcademicDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (initialStudentId) {
      setSelectedStudentId(initialStudentId);
      setActiveDocTab('SLIP');
      setSlipSchoolYearId('');
      setSlipSemester('ALL');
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

  // Load sorted & role-scoped filter metadata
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

  const buildDirectoryParams = useCallback((): Record<string, string | number> => {
    const params: Record<string, string | number> = {
      sort_mode: sortMode,
      status: statusFilter,
    };
    if (schoolYearId !== 'ALL') params.school_year_id = schoolYearId;
    if (gradeLevelId !== 'ALL') params.grade_level_id = gradeLevelId;
    if (sectionId !== 'ALL') params.section_id = sectionId;
    if (debouncedSearch) params.search = debouncedSearch;
    return params;
  }, [schoolYearId, gradeLevelId, sectionId, statusFilter, sortMode, debouncedSearch]);

  const loadDirectory = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    const isAll = pageSize >= ALL_ROWS_SIZE;
    const reqParams: Record<string, string | number> = {
      ...buildDirectoryParams(),
      page: isAll ? 1 : currentPage,
      page_size: isAll ? 'ALL' : pageSize,
    };
    const cached = peekApiCache<{ results?: DirectoryStudentItem[]; count?: number }>(
      API_ROUTES.reports.studentAcademicRecords,
      reqParams
    );
    if (cached) {
      setStudents(Array.isArray(cached.results) ? cached.results : []);
      setTotalCount(Number(cached.count || 0));
      setListLoading(false);
    } else {
      setListLoading(true);
    }
    setListError(null);

    try {
      const res = await apiClient.get(API_ROUTES.reports.studentAcademicRecords, {
        params: reqParams,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setStudents(Array.isArray(res.data?.results) ? res.data.results : []);
      setTotalCount(Number(res.data?.count || 0));
    } catch (err: unknown) {
      const anyErr = err as { name?: string; code?: string };
      if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
        return;
      }
      setListError(extractApiError(err, 'Could not load student academic records.'));
    } finally {
      if (!controller.signal.aborted) setListLoading(false);
    }
  }, [buildDirectoryParams, currentPage, pageSize]);

  useEffect(() => {
    void loadDirectory();
    return () => listAbortRef.current?.abort();
  }, [loadDirectory]);

  const loadStudentDetail = useCallback(async () => {
    if (!selectedStudentId) {
      setDetail(null);
      return;
    }
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setDetailLoading(true);
    setDetailError(null);

    try {
      const params: Record<string, string | number> = {
        semester: slipSemester,
        history_order: historyOrder,
      };
      if (slipSchoolYearId) params.school_year_id = slipSchoolYearId;
      const res = await apiClient.get<StudentAcademicDetail>(
        `${API_ROUTES.reports.studentAcademicRecords}${selectedStudentId}/`,
        { params, signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setDetail(res.data);
    } catch (err: unknown) {
      const anyErr = err as { name?: string; code?: string };
      if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
        return;
      }
      setDetailError(extractApiError(err, 'Could not load student academic record.'));
      setDetail(null);
    } finally {
      if (!controller.signal.aborted) setDetailLoading(false);
    }
  }, [selectedStudentId, slipSchoolYearId, slipSemester, historyOrder]);

  useEffect(() => {
    void loadStudentDetail();
    return () => detailAbortRef.current?.abort();
  }, [loadStudentDetail]);

  const handleBulkExport = async (fmt: CanonicalExportFormat) => {
    setExportingFormat(fmt);
    try {
      await downloadAuthenticatedExport({
        url: API_ROUTES.reports.studentAcademicRecords,
        params: { ...buildDirectoryParams(), export_format: fmt },
        fallbackFilename: `AttendSure_Academic_Directory.${fmt}`,
      });
    } catch (err) {
      showAlert({ title: 'Download Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleBulkPrint = async () => {
    if (totalCount === 0) return;
    setExportingFormat('print');
    try {
      const res = await apiClient.get<{ results?: DirectoryStudentItem[] }>(
        API_ROUTES.reports.studentAcademicRecords,
        { params: { ...buildDirectoryParams(), page: 1, page_size: 'ALL' } }
      );
      const allStudents = res.data?.results || [];
      await exportStructuredDocument({
        format: 'print',
        baseFilename: 'AttendSure_Academic_Directory',
        formCode: 'ACADDIR',
        title: 'Student Academic Records & Enrollment Directory',
        subtitle: `Total Students: ${allStudents.length}`,
        headers: ['LRN', 'Student Full Name', 'Sex', 'Level / Grade & Section', 'School Year', 'Homeroom Adviser', 'Subjects', 'Status'],
        rows: allStudents.map((s) => [
          s.lrn,
          s.full_name,
          s.sex,
          `${s.section_label} (${s.education_level})`,
          s.school_year_label,
          s.adviser_name,
          s.enrolled_subjects_count,
          s.enrollment_status_label,
        ]),
        school: schoolCtx,
        landscape: true,
      });
    } catch (err) {
      showAlert({ title: 'Print Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleDetailExport = async (fmt: CanonicalExportFormat) => {
    if (!selectedStudentId || !detail) return;
    setExportingFormat(fmt);
    const sectionParam = activeDocTab === 'SLIP' ? 'slip' : 'history';
    try {
      await downloadAuthenticatedExport({
        url: `${API_ROUTES.reports.studentAcademicRecords}${selectedStudentId}/`,
        params: {
          school_year_id: slipSchoolYearId || undefined,
          semester: slipSemester,
          history_order: historyOrder,
          section: sectionParam,
          export_format: fmt,
        },
        fallbackFilename: `Academic_Record_${detail.student.lrn}_${sectionParam}.${fmt}`,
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
    setStatusFilter('ALL');
    setSortMode('az');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const totalPages = pageSize >= ALL_ROWS_SIZE ? 1 : Math.max(1, Math.ceil(totalCount / pageSize));

  // ============================================================================
  // DETAIL VIEW: OFFICIAL ENROLLMENT & CLASS LOAD SLIP + MULTI-YEAR SF10 HISTORY
  // ============================================================================
  if (selectedStudentId !== null) {
    const curr = detail?.current_enrollment || null;
    const stu = detail?.student || null;
    const school = detail?.school;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 'clamp(12px, 2vw, 20px)' }}>
        {/* Top Action Toolbar (Hidden in Print) */}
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
                setSelectedStudentId(null);
                setDetail(null);
                setActiveDocTab('SLIP');
                setSlipSchoolYearId('');
                setSlipSemester('ALL');
              }}
              style={ui.btnSecondary}
            >
              <ArrowLeft size={14} />
              <span>Back to Class List</span>
            </button>

            <div
              style={{
                display: 'inline-flex',
                backgroundColor: tokens.bgSurfaceSubtle,
                borderRadius: 8,
                padding: 3,
                borderWidth: 1,
                borderStyle: 'solid',
                borderColor: tokens.borderSubtle,
              }}
            >
              <button
                type="button"
                onClick={() => setActiveDocTab('SLIP')}
                style={{
                  ...ui.btnSecondary,
                  borderWidth: 0,
                  backgroundColor: activeDocTab === 'SLIP' ? brand.buttonBg : 'transparent',
                  color: activeDocTab === 'SLIP' ? tokens.onPrimary : tokens.textSecondary,
                }}
              >
                <BookOpen size={14} />
                <span>Enrollment &amp; Class Load Slip</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveDocTab('HISTORY')}
                style={{
                  ...ui.btnSecondary,
                  borderWidth: 0,
                  backgroundColor: activeDocTab === 'HISTORY' ? brand.buttonBg : 'transparent',
                  color: activeDocTab === 'HISTORY' ? tokens.onPrimary : tokens.textSecondary,
                }}
              >
                <History size={14} />
                <span>Multi-Year Academic History ({detail?.total_terms ?? 0})</span>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {activeDocTab === 'SLIP' && detail && detail.available_school_years.length > 1 && (
              <select
                aria-label="Select School Year for Enrollment Slip"
                value={slipSchoolYearId || String(curr?.school_year_id || '')}
                onChange={(e) => {
                  setSlipSchoolYearId(e.target.value);
                  setSlipSemester('ALL');
                }}
                style={{ ...ui.input, width: 'auto', minWidth: 160, padding: '6px 10px', fontSize: fonts.size.sm }}
              >
                {detail.available_school_years.map((sy) => (
                  <option key={sy.school_year_id} value={String(sy.school_year_id)}>
                    {sy.school_year_label} ({sy.grade_level_name})
                  </option>
                ))}
              </select>
            )}

            {activeDocTab === 'SLIP' && curr && curr.is_shs && (
              <select
                aria-label="Filter Semester"
                value={slipSemester}
                onChange={(e) => setSlipSemester(e.target.value)}
                style={{ ...ui.input, width: 'auto', minWidth: 135, padding: '6px 10px', fontSize: fonts.size.sm }}
              >
                <option value="ALL">All Semesters</option>
                <option value="FIRST_SEM">1st Semester</option>
                <option value="SECOND_SEM">2nd Semester</option>
                <option value="FULL_YEAR">Full Year</option>
              </select>
            )}

            {activeDocTab === 'HISTORY' && (
              <button
                type="button"
                onClick={() => setHistoryOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                style={ui.btnSecondary}
              >
                <ArrowUpDown size={14} />
                <span>{historyOrder === 'asc' ? 'Oldest → Newest' : 'Newest → Oldest'}</span>
              </button>
            )}

            <ExportFormatMenu
              onExport={handleDetailExport}
              onPrint={() => {
                if (window.attendSureDesktop?.printPage) {
                  void window.attendSureDesktop.printPage();
                } else {
                  window.print();
                }
              }}
              loadingFormat={exportingFormat}
              disabled={!detail || detailLoading}
              variant="primary"
              label="Export"
            />
          </div>
        </div>

        {detailError && (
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
            <span>{detailError}</span>
          </div>
        )}

        {detailLoading ? (
          <div style={{ ...ui.card, padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <Loader2 size={26} className="animate-spin" color={brand.primary} style={{ margin: '0 auto 8px', display: 'block' }} />
            <span>Loading official student academic record...</span>
          </div>
        ) : detail && stu ? (
          <div
            className="official-print-sheet"
            style={{
              ...ui.card,
              padding: '22px 26px',
              maxWidth: 1080,
              width: '100%',
              margin: '0 auto',
              backgroundColor: tokens.bgSurface,
            }}
          >
            {/* Official DepEd DMOS 3-Logo Document Header */}
            <DepEdStandardLetterhead
              title={
                activeDocTab === 'SLIP'
                  ? 'STUDENT ENROLLMENT & CLASS LOAD RECORD'
                  : 'STUDENT MULTI-YEAR ACADEMIC HISTORY (SF10-ALIGNED)'
              }
              subtitle={curr?.school_year_label || (school?.school_year ? `SY ${school.school_year}` : '')}
              schoolOverride={school}
            />

            {/* Student General Information Grid */}
            <div
              className="print-avoid-break"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: 8,
                padding: 12,
                borderRadius: 8,
                backgroundColor: tokens.bgSurfaceSubtle,
                borderWidth: 1,
                borderStyle: 'solid',
                borderColor: tokens.borderSubtle,
                marginBottom: 16,
              }}
            >
              <div>
                <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>LEARNER REFERENCE NUMBER (LRN)</div>
                <div style={{ fontFamily: fonts.mono, fontWeight: 900, fontSize: fonts.size.base, color: brand.primary }}>{stu.lrn}</div>
              </div>
              <div>
                <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>FULL NAME</div>
                <div style={{ fontWeight: 800, fontSize: fonts.size.base, color: tokens.textPrimary }}>{stu.full_name}</div>
              </div>
              <div>
                <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>SEX &amp; AGE</div>
                <div style={{ fontWeight: 700, color: tokens.textPrimary }}>
                  {stu.sex} {stu.age !== null ? `• ${stu.age} years old` : ''}
                </div>
              </div>
              <div>
                <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>DATE OF BIRTH</div>
                <div style={{ fontWeight: 600, color: tokens.textPrimary }}>{stu.birth_date_display}</div>
              </div>
              <div>
                <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>HOME ADDRESS</div>
                <div style={{ fontWeight: 600, color: tokens.textPrimary }}>{stu.home_address}</div>
              </div>
              <div>
                <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>CONTACT NUMBER</div>
                <div style={{ fontWeight: 600, color: tokens.textPrimary }}>{stu.contact_number}</div>
              </div>

              {curr && (
                <>
                  <div>
                    <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>EDUCATION LEVEL</div>
                    <div style={{ fontWeight: 700, color: tokens.textPrimary }}>{curr.education_level}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>GRADE LEVEL &amp; SECTION</div>
                    <div style={{ fontWeight: 800, color: tokens.textPrimary }}>{curr.section_label}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>HOMEROOM ADVISER</div>
                    <div style={{ fontWeight: 700, color: tokens.textPrimary }}>{curr.adviser_name}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>ENROLLMENT STATUS</div>
                    <div style={{ marginTop: 2 }}>
                      <StatusBadge status={curr.enrollment_status} label={curr.enrollment_status_label} />
                    </div>
                  </div>

                  {curr.is_shs && (
                    <>
                      <div>
                        <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>SHS CURRICULUM &amp; TRACK</div>
                        <div style={{ fontWeight: 700, color: tokens.textPrimary }}>
                          {curr.curriculum_label} • {curr.shs_track}
                        </div>
                      </div>
                      <div>
                        <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>
                          {curr.shs_strand_or_cluster_label.toUpperCase()} &amp; SEMESTER
                        </div>
                        <div style={{ fontWeight: 700, color: tokens.textPrimary }}>
                          {curr.shs_strand_or_cluster} • {curr.semester_label}
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            {/* TAB 1: CURRENT ENROLLMENT & CLASS LOAD SLIP */}
            {activeDocTab === 'SLIP' && (
              <div>
                <div style={{ fontSize: fonts.size.base, fontWeight: 800, color: brand.primary, marginBottom: 8 }}>
                  Enrolled Subjects &amp; Class Schedule
                  {curr ? ` — ${curr.school_year_label} (${curr.semester_label})` : ''}
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                      <tr>
                        <th style={{ ...ui.th, width: 36, textAlign: 'center' }}>#</th>
                        <th style={ui.th}>Subject Code</th>
                        <th style={ui.th}>Learning Area / Subject Title</th>
                        <th style={ui.th}>Subject Type</th>
                        <th style={ui.th}>Section</th>
                        <th style={ui.th}>Days &amp; Time / Room</th>
                        <th style={ui.th}>Subject Teacher</th>
                      </tr>
                    </thead>
                    <tbody>
                      {curr && curr.subjects.length > 0 ? (
                        curr.subjects.map((subj) => (
                          <tr key={`${subj.subject_id}-${subj.term_code}-${subj.row_number}`}>
                            <td style={{ ...ui.td, textAlign: 'center', fontWeight: 700 }}>{subj.row_number}</td>
                            <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 800, color: brand.primary }}>
                              {subj.subject_code}
                            </td>
                            <td style={{ ...ui.td, fontWeight: 700 }}>{subj.subject_title}</td>
                            <td style={ui.td}>{subj.subject_type}</td>
                            <td style={ui.td}>{subj.section_name}</td>
                            <td style={{ ...ui.td, fontSize: fonts.size.sm }}>{subj.days_time_room}</td>
                            <td style={ui.td}>{subj.teacher_name}</td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={7} style={{ ...ui.td, textAlign: 'center', color: tokens.textMuted, padding: 20 }}>
                            No class schedule periods have been assigned to this student&apos;s section yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot>
                      <tr style={{ backgroundColor: tokens.bgSurfaceSubtle }}>
                        <td colSpan={6} style={{ ...ui.td, fontWeight: 800, textAlign: 'right' }}>
                          TOTAL ENROLLED SUBJECTS:
                        </td>
                        <td style={{ ...ui.td, fontWeight: 900, color: brand.primary }}>
                          {curr?.total_subjects ?? 0} Subject(s)
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 2: MULTI-YEAR ACADEMIC HISTORY (SF10-ALIGNED) */}
            {activeDocTab === 'HISTORY' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {detail.academic_history.length === 0 ? (
                  <div style={{ padding: 28, textAlign: 'center', color: tokens.textMuted }}>
                    No multi-year academic enrollment history recorded for this student yet.
                  </div>
                ) : (
                  detail.academic_history.map((grp) => (
                    <div
                      key={`${grp.enrollment_id}-${grp.term_code}`}
                      style={{
                        borderWidth: 1,
                        borderStyle: 'solid',
                        borderColor: tokens.borderSubtle,
                        borderRadius: 10,
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        style={{
                          padding: '9px 14px',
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
                        <div>
                          <div style={{ fontWeight: 900, color: brand.primary, fontSize: fonts.size.base }}>
                            {grp.group_header}
                          </div>
                          <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, fontWeight: 600 }}>
                            Section: {grp.section_name} • Adviser: {grp.adviser_name}
                            {grp.is_shs && grp.shs_track ? ` • ${grp.shs_track} (${grp.shs_strand_or_cluster})` : ''}
                          </div>
                        </div>
                        <StatusBadge status={grp.enrollment_status} label={grp.overall_remark} />
                      </div>

                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                          <thead>
                            <tr>
                              <th style={{ ...ui.th, width: 36, textAlign: 'center' }}>#</th>
                              <th style={ui.th}>School Year &amp; Term</th>
                              <th style={ui.th}>Subject Code</th>
                              <th style={ui.th}>Learning Area / Subject Title</th>
                              <th style={ui.th}>Section</th>
                              <th style={ui.th}>Subject Teacher</th>
                              <th style={ui.th}>Final Remark / Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {grp.subjects.length > 0 ? (
                              grp.subjects.map((subj) => (
                                <tr key={`${grp.enrollment_id}-${subj.subject_id}-${subj.row_number}`}>
                                  <td style={{ ...ui.td, textAlign: 'center', fontWeight: 700 }}>{subj.row_number}</td>
                                  <td style={{ ...ui.td, fontSize: fonts.size.sm }}>{subj.school_year_term}</td>
                                  <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 800, color: brand.primary }}>
                                    {subj.subject_code}
                                  </td>
                                  <td style={{ ...ui.td, fontWeight: 700 }}>{subj.subject_title}</td>
                                  <td style={ui.td}>{subj.section_name}</td>
                                  <td style={ui.td}>{subj.teacher_name}</td>
                                  <td style={ui.td}>
                                    <StatusBadge status={subj.final_remark_code} label={subj.final_remark} />
                                  </td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan={7} style={{ ...ui.td, textAlign: 'center', color: tokens.textMuted }}>
                                  No subject records linked to this term.
                                </td>
                              </tr>
                            )}
                          </tbody>
                          <tfoot>
                            <tr style={{ backgroundColor: tokens.bgSurfaceSubtle }}>
                              <td colSpan={5} style={{ ...ui.td, fontWeight: 700 }}>
                                Total Subjects: <strong>{grp.total_subjects}</strong>
                              </td>
                              <td colSpan={2} style={{ ...ui.td, textAlign: 'right', fontWeight: 800, color: brand.primary }}>
                                Term Remark: {grp.overall_remark}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Official Signatory Block (Always visible for official print & reference) */}
            <div
              className="print-avoid-break"
              style={{
                marginTop: 26,
                paddingTop: 14,
                borderTopWidth: 1,
                borderTopStyle: 'solid',
                borderTopColor: tokens.borderSubtle,
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 36 }}>
                <div>
                  <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>
                    Prepared / Verified by:
                  </div>
                  <div
                    style={{
                      marginTop: 28,
                      borderBottomWidth: 1,
                      borderBottomStyle: 'solid',
                      borderBottomColor: tokens.textPrimary,
                      paddingBottom: 3,
                      fontWeight: 900,
                      fontSize: fonts.size.base,
                      color: tokens.textPrimary,
                    }}
                  >
                    {detail.signatories.prepared_by_name ? detail.signatories.prepared_by_name.toUpperCase() : '\u00A0'}
                  </div>
                  <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, marginTop: 3 }}>
                    {detail.signatories.prepared_by_title}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>
                    Noted / Approved by:
                  </div>
                  <div
                    style={{
                      marginTop: 28,
                      borderBottomWidth: 1,
                      borderBottomStyle: 'solid',
                      borderBottomColor: tokens.textPrimary,
                      paddingBottom: 3,
                      fontWeight: 900,
                      fontSize: fonts.size.base,
                      color: tokens.textPrimary,
                    }}
                  >
                    {detail.signatories.approved_by_name ? detail.signatories.approved_by_name.toUpperCase() : '\u00A0'}
                  </div>
                  <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, marginTop: 3 }}>
                    {detail.signatories.approved_by_title}
                  </div>
                </div>
              </div>

              <DepEdStandardFooter
                schoolOverride={school}
                generatedAt={detail.generated_at}
                referenceCode={detail.lrn_reference_code}
              />
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // ============================================================================
  // DIRECTORY VIEW: SEARCH, FILTER & SELECT ANY STUDENT OR BULK EXPORT
  // ============================================================================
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
        showStatusFilter
        statusOptions={ENROLLMENT_STATUS_OPTIONS}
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
            onExport={handleBulkExport}
            onPrint={handleBulkPrint}
            loadingFormat={exportingFormat}
            disabled={totalCount === 0}
            variant="primary"
            label={`Export (${totalCount.toLocaleString()})`}
          />
        }
      />

      <div style={{ ...ui.card, padding: 0, overflow: 'hidden' }}>
        {listError && (
          <div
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
            <span>{listError}</span>
          </div>
        )}

        {listLoading ? (
          <div style={{ padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <Loader2 size={26} className="animate-spin" color={brand.primary} style={{ margin: '0 auto 8px', display: 'block' }} />
            <span>Loading student academic directory...</span>
          </div>
        ) : students.length === 0 ? (
          <div style={{ padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <GraduationCap size={36} style={{ margin: '0 auto 8px', display: 'block' }} />
            <div style={{ fontWeight: 800, color: tokens.textPrimary }}>No Matching Student Records</div>
            <div style={{ fontSize: fonts.size.sm, marginTop: 3 }}>
              Adjust the School Year, Grade Level, Section, or Search filter above.
            </div>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 820, borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={ui.th}>Student</th>
                  <th style={ui.th}>LRN</th>
                  <th style={ui.th}>Level &amp; Section</th>
                  <th style={ui.th}>School Year</th>
                  <th style={ui.th}>Homeroom Adviser</th>
                  <th style={{ ...ui.th, textAlign: 'center' }}>Subjects</th>
                  <th style={{ ...ui.th, textAlign: 'center' }}>Years Logged</th>
                  <th style={ui.th}>Status</th>
                  <th style={{ ...ui.th, textAlign: 'right' }}>Records</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st) => (
                  <tr key={st.student_id}>
                    <td style={ui.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <ProfileAvatar photoUrl={st.photo_url} name={st.full_name} size={34} iconSize={16} />
                        <div>
                          <div style={{ fontWeight: 800, color: tokens.textPrimary }}>{st.full_name}</div>
                          <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted }}>
                            {st.sex} {st.age !== null ? `• Age ${st.age}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 700, fontSize: fonts.size.sm }}>
                      {st.lrn}
                    </td>
                    <td style={ui.td}>
                      <div style={{ fontWeight: 700, color: tokens.textPrimary }}>{st.section_label}</div>
                      <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted }}>
                        {st.education_level}
                        {st.shs_track ? ` • ${st.shs_track}` : ''}
                      </div>
                    </td>
                    <td style={ui.td}>{st.school_year_label}</td>
                    <td style={ui.td}>{st.adviser_name}</td>
                    <td style={{ ...ui.td, textAlign: 'center', fontWeight: 800, color: brand.primary }}>
                      {st.enrolled_subjects_count}
                    </td>
                    <td style={{ ...ui.td, textAlign: 'center', fontWeight: 700 }}>
                      {st.school_years_count}
                    </td>
                    <td style={ui.td}>
                      <StatusBadge status={st.enrollment_status} label={st.enrollment_status_label} />
                    </td>
                    <td style={{ ...ui.td, textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStudentId(st.student_id);
                            setActiveDocTab('SLIP');
                            setSlipSchoolYearId('');
                            setSlipSemester('ALL');
                          }}
                          style={{ ...ui.btnPrimary, padding: '5px 10px', fontSize: fonts.size.xs }}
                        >
                          <BookOpen size={13} />
                          <span>Load Slip</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedStudentId(st.student_id);
                            setActiveDocTab('HISTORY');
                            setSlipSchoolYearId('');
                            setSlipSemester('ALL');
                          }}
                          style={{ ...ui.btnSecondary, padding: '5px 10px', fontSize: fonts.size.xs }}
                        >
                          <History size={13} />
                          <span>SF10 History</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalCount={totalCount}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setCurrentPage(1);
          }}
          itemLabel="students"
        />
      </div>
    </div>
  );
};

export default StudentAcademicRecordPage;
