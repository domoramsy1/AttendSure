// AttendSure Mobile - Student Academic Records & Multi-Year SF10 History Screen
// File: D:\AttendSure\mobile\src\screens\StudentAcademicRecordScreen.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useThemeMode } from '../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { isCanceledError, resolveMediaUrl, showNotice } from '../utils/helpers';
import { getServerBaseUrl } from '../services/configService';
import { dbGetCachedJson, dbSetCachedJson } from '../services/offlineDb';
import { CachedImage } from '../components/common/CachedImage';
import ChipRow from '../components/common/ChipRow';
import MobileExportBar from '../components/common/MobileExportBar';
import { DepEdMobileBrandBanner } from '../components/reports/DepEdReportHeaderFooter';
import {
  downloadMobileAuthenticatedExport,
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../utils/mobileExport';
import {
  sortGradeLevels,
  sortSchoolYears,
  sortSections,
  type MobileGradeLevel,
  type MobileSchoolYear,
  type MobileSection,
} from '../utils/academicSort';

interface FilterMetadataResponse {
  school_years: MobileSchoolYear[];
  grade_levels: MobileGradeLevel[];
  sections: MobileSection[];
}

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

const ENROLLMENT_STATUS_CHIPS = [
  { key: 'ALL', label: 'All Statuses' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'ENROLLED', label: 'Enrolled' },
  { key: 'TRANSFERRED_IN', label: 'Transferred In' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'TRANSFERRED_OUT', label: 'Transferred Out' },
  { key: 'DROPPED', label: 'Dropped' },
];

const SEMESTER_CHIPS = [
  { key: 'ALL', label: 'All Semesters' },
  { key: 'FIRST_SEM', label: '1st Sem' },
  { key: 'SECOND_SEM', label: '2nd Sem' },
  { key: 'FULL_YEAR', label: 'Full Year' },
];

export const StudentAcademicRecordScreen: React.FC = () => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const [serverBase, setServerBase] = useState<string>('');
  const [meta, setMeta] = useState<FilterMetadataResponse | null>(null);
  const [schoolYearId, setSchoolYearId] = useState<string>('ALL');
  const [gradeLevelId, setGradeLevelId] = useState<string>('ALL');
  const [sectionId, setSectionId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sortMode, setSortMode] = useState<'az' | 'deped_sex'>('az');
  const [searchText, setSearchText] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  const [students, setStudents] = useState<DirectoryStudentItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [listLoading, setListLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  // Student Detail state
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [activeDocTab, setActiveDocTab] = useState<'SLIP' | 'HISTORY'>('SLIP');
  const [slipSchoolYearId, setSlipSchoolYearId] = useState<string>('');
  const [slipSemester, setSlipSemester] = useState<string>('ALL');
  const [historyOrder, setHistoryOrder] = useState<'asc' | 'desc'>('asc');
  const [detail, setDetail] = useState<StudentAcademicDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    void getServerBaseUrl()
      .then((base) => {
        if (mountedRef.current && base) setServerBase(base);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(cleanText(searchText, 80));
      setPage(1);
    }, 260);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get<FilterMetadataResponse>(ENDPOINTS.FILTER_METADATA, {
        params: { include_historical: 1 },
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted && mountedRef.current && res.data) {
          setMeta(res.data);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const orderedYears = useMemo(
    () => sortSchoolYears(meta?.school_years || [], true),
    [meta?.school_years]
  );
  const orderedGrades = useMemo(
    () => sortGradeLevels(meta?.grade_levels || []),
    [meta?.grade_levels]
  );
  const visibleSections = useMemo(() => {
    let list = meta?.sections || [];
    if (schoolYearId !== 'ALL') {
      list = list.filter((s) => String(s.school_year_id ?? '') === schoolYearId);
    }
    if (gradeLevelId !== 'ALL') {
      list = list.filter((s) => String(s.grade_level_id ?? '') === gradeLevelId);
    }
    return sortSections(list);
  }, [meta?.sections, schoolYearId, gradeLevelId]);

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

  const loadDirectory = useCallback(
    async (targetPage = 1, append = false, isRefresh = false) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      const cacheScope = `${schoolYearId}_${gradeLevelId}_${sectionId}_${statusFilter}_${sortMode}`;
      if (!append && !isRefresh && !debouncedSearch) {
        try {
          const cached = await dbGetCachedJson<{
            results: DirectoryStudentItem[];
            count: number;
          }>('academic_records_dir', cacheScope);
          if (cached?.data && mountedRef.current && !controller.signal.aborted) {
            setStudents(Array.isArray(cached.data.results) ? cached.data.results : []);
            setTotalCount(Number(cached.data.count || 0));
            setListLoading(false);
          }
        } catch {}
      }

      if (append) {
        setLoadingMore(true);
      } else if (isRefresh) {
        setRefreshing(true);
      } else {
        setListLoading(true);
      }
      setListError(null);

      try {
        const res = await apiClient.get<{
          results?: DirectoryStudentItem[];
          count?: number;
        }>(ENDPOINTS.STUDENT_ACADEMIC_RECORDS, {
          params: {
            ...buildDirectoryParams(),
            page: targetPage,
            page_size: 25,
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted || !mountedRef.current) return;

        const rows = Array.isArray(res.data?.results) ? res.data.results : [];
        const count = Number(res.data?.count ?? rows.length);
        setStudents((prev) => (append ? [...prev, ...rows] : rows));
        setTotalCount(count);
        setPage(targetPage);

        if (targetPage === 1 && !debouncedSearch) {
          void dbSetCachedJson('academic_records_dir', cacheScope, {
            results: rows,
            count,
          });
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || !mountedRef.current || isCanceledError(err)) return;
        setListError(
          getFriendlyErrorMessage(err, 'Could not load student academic records right now.')
        );
      } finally {
        if (mountedRef.current && !controller.signal.aborted) {
          setListLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [
      buildDirectoryParams,
      schoolYearId,
      gradeLevelId,
      sectionId,
      statusFilter,
      sortMode,
      debouncedSearch,
    ]
  );

  useEffect(() => {
    void loadDirectory(1, false, false);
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
        `${ENDPOINTS.STUDENT_ACADEMIC_RECORDS}${encodeURIComponent(String(selectedStudentId))}/`,
        { params, signal: controller.signal }
      );
      if (controller.signal.aborted || !mountedRef.current) return;
      setDetail(res.data);
    } catch (err: unknown) {
      if (controller.signal.aborted || !mountedRef.current || isCanceledError(err)) return;
      setDetailError(getFriendlyErrorMessage(err, 'Could not load student academic record.'));
      setDetail(null);
    } finally {
      if (mountedRef.current && !controller.signal.aborted) {
        setDetailLoading(false);
      }
    }
  }, [selectedStudentId, slipSchoolYearId, slipSemester, historyOrder]);

  useEffect(() => {
    void loadStudentDetail();
  }, [loadStudentDetail]);

  const handleBulkExport = async (fmt: CanonicalExportFormat) => {
    setExportingFormat(fmt);
    try {
      await downloadMobileAuthenticatedExport({
        endpoint: ENDPOINTS.STUDENT_ACADEMIC_RECORDS,
        format: fmt,
        params: buildDirectoryParams(),
        baseFilename: 'AttendSure_Academic_Directory',
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export student academic records right now.')
      );
    } finally {
      if (mountedRef.current) setExportingFormat(null);
    }
  };

  const handleBulkPrint = async () => {
    if (totalCount === 0 && students.length === 0) return;
    setExportingFormat('print');
    try {
      const res = await apiClient.get<{ results?: DirectoryStudentItem[] }>(
        ENDPOINTS.STUDENT_ACADEMIC_RECORDS,
        { params: { ...buildDirectoryParams(), page: 1, page_size: 'ALL' } }
      );
      const allRows = Array.isArray(res.data?.results) ? res.data.results : students;
      await exportMobileStructuredDocument({
        format: 'print',
        baseFilename: 'AttendSure_Academic_Directory',
        title: 'Student Academic Records & Enrollment Directory',
        subtitle: `Total Students: ${allRows.length}`,
        headers: [
          'LRN',
          'Student Full Name',
          'Sex',
          'Grade & Section',
          'School Year',
          'Homeroom Adviser',
          'Subjects',
          'Status',
        ],
        rows: allRows.map((s) => [
          s.lrn,
          s.full_name,
          s.sex,
          `${s.section_label} (${s.education_level})`,
          s.school_year_label,
          s.adviser_name,
          s.enrolled_subjects_count,
          s.enrollment_status_label,
        ]),
        landscape: true,
      });
    } catch (err: unknown) {
      showNotice('Print Failed', getFriendlyErrorMessage(err, 'Could not prepare print document.'));
    } finally {
      if (mountedRef.current) setExportingFormat(null);
    }
  };

  const handleDetailExport = async (fmt: CanonicalExportFormat) => {
    if (!selectedStudentId || !detail) return;
    setExportingFormat(fmt);
    const sectionParam = activeDocTab === 'SLIP' ? 'slip' : 'history';
    try {
      await downloadMobileAuthenticatedExport({
        endpoint: `${ENDPOINTS.STUDENT_ACADEMIC_RECORDS}${encodeURIComponent(String(selectedStudentId))}/`,
        format: fmt,
        params: {
          ...(slipSchoolYearId ? { school_year_id: slipSchoolYearId } : {}),
          semester: slipSemester,
          history_order: historyOrder,
          section: sectionParam,
        },
        baseFilename: `Academic_Record_${detail.student.lrn}_${sectionParam}`,
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export this academic record right now.')
      );
    } finally {
      if (mountedRef.current) setExportingFormat(null);
    }
  };

  const handleDetailPrint = async () => {
    if (!detail) return;
    setExportingFormat('print');
    try {
      const stu = detail.student;
      const curr = detail.current_enrollment;
      if (activeDocTab === 'SLIP') {
        const subjRows = (curr?.subjects || []).map((subj) => [
          subj.row_number,
          subj.subject_code,
          subj.subject_title,
          subj.subject_type,
          subj.section_name,
          subj.days_time_room,
          subj.teacher_name,
        ]);
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: `Enrollment_Load_Slip_${stu.lrn}`,
          title: 'Student Enrollment & Class Load Record',
          subtitle: `${stu.full_name} (LRN: ${stu.lrn}) • ${curr?.section_label || ''} • ${curr?.school_year_label || ''}`,
          headers: ['#', 'Code', 'Subject Title', 'Type', 'Section', 'Schedule & Room', 'Teacher'],
          rows: subjRows,
          school: detail.school,
          landscape: true,
        });
      } else {
        const histRows: Array<Array<string | number>> = [];
        for (const grp of detail.academic_history) {
          for (const subj of grp.subjects) {
            histRows.push([
              grp.school_year_label,
              grp.grade_level_name,
              grp.section_name,
              subj.subject_code,
              subj.subject_title,
              subj.teacher_name,
              subj.final_remark,
            ]);
          }
        }
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: `Academic_History_SF10_${stu.lrn}`,
          title: 'Student Multi-Year Academic History (SF10-Aligned)',
          subtitle: `${stu.full_name} (LRN: ${stu.lrn}) • Terms Recorded: ${detail.total_terms}`,
          headers: ['School Year', 'Grade', 'Section', 'Code', 'Subject Title', 'Teacher', 'Remark'],
          rows: histRows,
          school: detail.school,
          landscape: true,
        });
      }
    } catch (err: unknown) {
      showNotice('Print Failed', getFriendlyErrorMessage(err, 'Could not prepare print document.'));
    } finally {
      if (mountedRef.current) setExportingFormat(null);
    }
  };

  const getStatusBadgeColors = (rawStatus: string) => {
    const upper = String(rawStatus || '').toUpperCase();
    if (upper === 'ENROLLED' || upper === 'TRANSFERRED_IN' || upper === 'PASSED' || upper === 'PROMOTED' || upper === 'COMPLETED') {
      return { bg: palette.successLight, text: palette.success };
    }
    if (upper === 'DROPPED' || upper === 'FAILED' || upper === 'RETAINED') {
      return { bg: palette.dangerLight, text: palette.danger };
    }
    if (upper === 'TRANSFERRED_OUT') {
      return { bg: palette.warningLight, text: palette.warning };
    }
    return { bg: palette.primarySoft, text: palette.primary };
  };

  // =========================================================================
  // STUDENT DETAIL VIEW (ENROLLMENT & CLASS LOAD SLIP + MULTI-YEAR SF10)
  // =========================================================================
  if (selectedStudentId !== null) {
    const curr = detail?.current_enrollment || null;
    const stu = detail?.student || null;
    const avatarUri = stu ? resolveMediaUrl(stu.photo_url, serverBase) : null;

    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={detailLoading}
            onRefresh={() => void loadStudentDetail()}
            colors={[palette.primary]}
            tintColor={palette.primary}
          />
        }
      >
        {/* Top Back + Doc Switcher Card */}
        <View style={styles.card}>
          <View style={styles.detailTopRow}>
            <TouchableOpacity
              style={styles.backBtn}
              activeOpacity={0.8}
              onPress={() => {
                setSelectedStudentId(null);
                setDetail(null);
                setActiveDocTab('SLIP');
                setSlipSchoolYearId('');
                setSlipSemester('ALL');
              }}
            >
              <Ionicons name="arrow-back" size={16} color={palette.primary} />
              <Text style={styles.backBtnText}>Back to Directory</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.segmentWrap}>
            <TouchableOpacity
              style={[styles.segmentBtn, activeDocTab === 'SLIP' && styles.segmentBtnActive]}
              onPress={() => setActiveDocTab('SLIP')}
              activeOpacity={0.85}
            >
              <Ionicons
                name="book-outline"
                size={15}
                color={activeDocTab === 'SLIP' ? palette.onPrimary : palette.textSecondary}
              />
              <Text
                style={[styles.segmentText, activeDocTab === 'SLIP' && styles.segmentTextActive]}
                numberOfLines={1}
              >
                Class Load Slip
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.segmentBtn, activeDocTab === 'HISTORY' && styles.segmentBtnActive]}
              onPress={() => setActiveDocTab('HISTORY')}
              activeOpacity={0.85}
            >
              <Ionicons
                name="time-outline"
                size={15}
                color={activeDocTab === 'HISTORY' ? palette.onPrimary : palette.textSecondary}
              />
              <Text
                style={[styles.segmentText, activeDocTab === 'HISTORY' && styles.segmentTextActive]}
                numberOfLines={1}
              >
                SF10 History ({detail?.total_terms ?? 0})
              </Text>
            </TouchableOpacity>
          </View>

          {/* School Year & Semester Controls */}
          {activeDocTab === 'SLIP' && detail && detail.available_school_years.length > 1 && (
            <View style={{ gap: 4 }}>
              <Text style={styles.microLabel}>SCHOOL YEAR</Text>
              <ChipRow<string>
                options={detail.available_school_years.map((sy) => ({
                  key: String(sy.school_year_id),
                  label: `${sy.school_year_label} (${sy.grade_level_name})`,
                }))}
                selected={slipSchoolYearId || String(curr?.school_year_id || '')}
                onSelect={(nextSy) => {
                  setSlipSchoolYearId(nextSy);
                  setSlipSemester('ALL');
                }}
              />
            </View>
          )}

          {activeDocTab === 'SLIP' && curr?.is_shs && (
            <View style={{ gap: 4 }}>
              <Text style={styles.microLabel}>SENIOR HIGH SEMESTER</Text>
              <ChipRow<string>
                options={SEMESTER_CHIPS}
                selected={slipSemester}
                onSelect={setSlipSemester}
              />
            </View>
          )}

          {activeDocTab === 'HISTORY' && (
            <TouchableOpacity
              style={styles.sortToggleBtn}
              onPress={() => setHistoryOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              activeOpacity={0.8}
            >
              <Ionicons name="swap-vertical-outline" size={15} color={palette.primary} />
              <Text style={styles.sortToggleText}>
                Order: {historyOrder === 'asc' ? 'Oldest to Newest' : 'Newest to Oldest'}
              </Text>
            </TouchableOpacity>
          )}

          <MobileExportBar
            fullWidth
            compact
            onPrint={() => void handleDetailPrint()}
            onExport={(fmt) => void handleDetailExport(fmt)}
            loadingFormat={exportingFormat}
            disabled={!detail || detailLoading}
            exportLabel="Export Record"
            printLabel="Print"
          />
        </View>

        {detailError ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle-outline" size={18} color={palette.danger} />
            <Text style={styles.errorText}>{detailError}</Text>
          </View>
        ) : null}

        {detailLoading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={palette.primary} />
            <Text style={styles.mutedText}>Loading official student academic record...</Text>
          </View>
        ) : detail && stu ? (
          <>
            <DepEdMobileBrandBanner
              title={
                activeDocTab === 'SLIP'
                  ? 'STUDENT ENROLLMENT & CLASS LOAD RECORD'
                  : 'STUDENT MULTI-YEAR ACADEMIC HISTORY (SF10)'
              }
              subtitle={curr?.school_year_label || detail.school?.school_year || ''}
            />

            {/* Student Profile Summary Card */}
            <View style={styles.card}>
              <View style={styles.studentHeaderRow}>
                <View style={styles.avatarLg}>
                  {avatarUri ? (
                    <CachedImage
                      uri={avatarUri}
                      scope="private"
                      style={styles.avatarImg}
                      contentFit="cover"
                      fallback={<Ionicons name="person" size={24} color={palette.primary} />}
                    />
                  ) : (
                    <Ionicons name="person" size={24} color={palette.primary} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.studentNameLg}>{stu.full_name}</Text>
                  <Text style={styles.lrnText}>LRN: {stu.lrn}</Text>
                  <Text style={styles.metaText}>
                    {stu.sex}
                    {stu.age !== null ? ` • ${stu.age} yrs old` : ''}
                    {stu.birth_date_display ? ` • Born ${stu.birth_date_display}` : ''}
                  </Text>
                </View>
              </View>

              <View style={styles.infoList}>
                {[
                  ['Home Address', stu.home_address || '—'],
                  ['Contact Number', stu.contact_number || '—'],
                  ...(curr
                    ? [
                        ['Education Level', curr.education_level || '—'],
                        ['Grade & Section', curr.section_label || '—'],
                        ['Homeroom Adviser', curr.adviser_name || '—'],
                        ['Enrollment Status', curr.enrollment_status_label || '—'],
                        ...(curr.is_shs
                          ? [
                              [
                                'SHS Track & Curriculum',
                                `${curr.curriculum_label} • ${curr.shs_track}`,
                              ],
                              [
                                curr.shs_strand_or_cluster_label || 'Strand',
                                `${curr.shs_strand_or_cluster} • ${curr.semester_label}`,
                              ],
                            ]
                          : []),
                      ]
                    : []),
                ].map(([label, val]) => (
                  <View key={label} style={styles.infoRow}>
                    <Text style={styles.infoKey}>{label}</Text>
                    <Text style={styles.infoVal}>{val}</Text>
                  </View>
                ))}
              </View>
            </View>

            {/* TAB 1: ENROLLMENT & CLASS LOAD SLIP */}
            {activeDocTab === 'SLIP' && (
              <View style={styles.card}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={styles.sectionTitle}>Enrolled Subjects &amp; Schedule</Text>
                  <View style={[styles.countPill, { backgroundColor: palette.primarySoft }]}>
                    <Text style={[styles.countPillText, { color: palette.primary }]}>
                      {curr?.total_subjects ?? 0} Subject(s)
                    </Text>
                  </View>
                </View>

                {curr && curr.subjects.length > 0 ? (
                  curr.subjects.map((subj) => (
                    <View
                      key={`${subj.subject_id}-${subj.term_code}-${subj.row_number}`}
                      style={styles.subjectCard}
                    >
                      <View style={styles.subjectTopRow}>
                        <Text style={styles.subjectCode}>{subj.subject_code}</Text>
                        <Text style={styles.subjectType}>{subj.subject_type}</Text>
                      </View>
                      <Text style={styles.subjectTitle}>{subj.subject_title}</Text>
                      <Text style={styles.subjectMeta}>
                        {subj.days_time_room} • {subj.section_name}
                      </Text>
                      <Text style={styles.subjectTeacher}>Teacher: {subj.teacher_name}</Text>
                    </View>
                  ))
                ) : (
                  <Text style={styles.emptyText}>
                    No class schedule periods have been assigned to this student&apos;s section yet.
                  </Text>
                )}
              </View>
            )}

            {/* TAB 2: MULTI-YEAR SF10 ACADEMIC HISTORY */}
            {activeDocTab === 'HISTORY' && (
              <View style={{ gap: 10 }}>
                {detail.academic_history.length === 0 ? (
                  <View style={styles.card}>
                    <Text style={styles.emptyText}>
                      No multi-year academic enrollment history recorded for this student yet.
                    </Text>
                  </View>
                ) : (
                  detail.academic_history.map((grp) => {
                    const grpBadge = getStatusBadgeColors(grp.enrollment_status);
                    return (
                      <View key={`${grp.enrollment_id}-${grp.term_code}`} style={styles.card}>
                        <View style={styles.historyBanner}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.historyTitle}>{grp.group_header}</Text>
                            <Text style={styles.historySub}>
                              Section: {grp.section_name} • Adviser: {grp.adviser_name}
                              {grp.is_shs && grp.shs_track
                                ? ` • ${grp.shs_track} (${grp.shs_strand_or_cluster})`
                                : ''}
                            </Text>
                          </View>
                          <View style={[styles.statusBadge, { backgroundColor: grpBadge.bg }]}>
                            <Text style={[styles.statusBadgeText, { color: grpBadge.text }]}>
                              {grp.overall_remark}
                            </Text>
                          </View>
                        </View>

                        {grp.subjects.length > 0 ? (
                          grp.subjects.map((subj) => {
                            const rBadge = getStatusBadgeColors(subj.final_remark_code);
                            return (
                              <View
                                key={`${grp.enrollment_id}-${subj.subject_id}-${subj.row_number}`}
                                style={styles.subjectCard}
                              >
                                <View style={styles.subjectTopRow}>
                                  <Text style={styles.subjectCode}>{subj.subject_code}</Text>
                                  <View style={[styles.statusBadge, { backgroundColor: rBadge.bg }]}>
                                    <Text style={[styles.statusBadgeText, { color: rBadge.text }]}>
                                      {subj.final_remark}
                                    </Text>
                                  </View>
                                </View>
                                <Text style={styles.subjectTitle}>{subj.subject_title}</Text>
                                <Text style={styles.subjectTeacher}>
                                  Teacher: {subj.teacher_name} • {subj.school_year_term || grp.term_label}
                                </Text>
                              </View>
                            );
                          })
                        ) : (
                          <Text style={styles.emptyText}>No subject records linked to this term.</Text>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            )}

            {/* Official Signatories Footer */}
            <View style={styles.card}>
              <Text style={styles.microLabel}>OFFICIAL SIGNATORIES &amp; REFERENCE</Text>
              <View style={styles.infoRow}>
                <Text style={styles.infoKey}>Prepared / Verified By</Text>
                <Text style={styles.infoVal}>
                  {detail.signatories?.prepared_by_name || '—'} ({detail.signatories?.prepared_by_title || 'Adviser'})
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoKey}>Approved By</Text>
                <Text style={styles.infoVal}>
                  {detail.signatories?.approved_by_name || '—'} ({detail.signatories?.approved_by_title || 'Principal'})
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoKey}>Reference Code</Text>
                <Text style={styles.infoVal}>{detail.lrn_reference_code || stu.lrn}</Text>
              </View>
            </View>
          </>
        ) : null}
      </ScrollView>
    );
  }

  // =========================================================================
  // DIRECTORY LIST VIEW
  // =========================================================================
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void loadDirectory(1, false, true)}
          colors={[palette.primary]}
          tintColor={palette.primary}
        />
      }
    >
      {/* Search & Export Card */}
      <View style={styles.card}>
        <View style={styles.searchWrap}>
          <Ionicons name="search-outline" size={16} color={palette.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search student name or 12-digit LRN..."
            placeholderTextColor={palette.textMuted}
            value={searchText}
            onChangeText={setSearchText}
          />
          {searchText ? (
            <TouchableOpacity onPress={() => setSearchText('')}>
              <Ionicons name="close-circle" size={16} color={palette.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.filterHeaderRow}>
          <Text style={styles.summaryText}>
            Showing {students.length} of {totalCount} student record(s)
          </Text>
          <TouchableOpacity
            style={styles.sortPill}
            onPress={() => setSortMode((prev) => (prev === 'az' ? 'deped_sex' : 'az'))}
            activeOpacity={0.8}
          >
            <Ionicons name="swap-vertical-outline" size={13} color={palette.primary} />
            <Text style={styles.sortPillText}>
              {sortMode === 'az' ? 'Sort: A-Z' : 'Sort: DepEd Sex'}
            </Text>
          </TouchableOpacity>
        </View>

        <MobileExportBar
          fullWidth
          compact
          onPrint={() => void handleBulkPrint()}
          onExport={(fmt) => void handleBulkExport(fmt)}
          loadingFormat={exportingFormat}
          disabled={totalCount === 0 && students.length === 0}
          exportLabel="Export Directory"
          printLabel="Print List"
        />
      </View>

      {/* Filter Chips Card */}
      <View style={styles.card}>
        {orderedYears.length > 0 && (
          <View style={{ gap: 4 }}>
            <Text style={styles.microLabel}>SCHOOL YEAR</Text>
            <ChipRow<string>
              options={[
                { key: 'ALL', label: 'All Years' },
                ...orderedYears.map((sy) => ({
                  key: String(sy.id),
                  label: sy.name || sy.label || `SY #${sy.id}`,
                })),
              ]}
              selected={schoolYearId}
              onSelect={(val) => {
                setSchoolYearId(val);
                setSectionId('ALL');
              }}
            />
          </View>
        )}

        {orderedGrades.length > 0 && (
          <View style={{ gap: 4 }}>
            <Text style={styles.microLabel}>GRADE LEVEL</Text>
            <ChipRow<string>
              options={[
                { key: 'ALL', label: 'All Grades' },
                ...orderedGrades.map((g) => ({
                  key: String(g.id),
                  label: g.name,
                })),
              ]}
              selected={gradeLevelId}
              onSelect={(val) => {
                setGradeLevelId(val);
                setSectionId('ALL');
              }}
            />
          </View>
        )}

        {visibleSections.length > 0 && (
          <View style={{ gap: 4 }}>
            <Text style={styles.microLabel}>CLASS SECTION</Text>
            <ChipRow<string>
              options={[
                { key: 'ALL', label: 'All Sections' },
                ...visibleSections.map((sec) => ({
                  key: String(sec.id),
                  label: sec.grade_level_name ? `${sec.grade_level_name} - ${sec.name}` : sec.name,
                })),
              ]}
              selected={sectionId}
              onSelect={setSectionId}
            />
          </View>
        )}

        <View style={{ gap: 4 }}>
          <Text style={styles.microLabel}>ENROLLMENT STATUS</Text>
          <ChipRow<string>
            options={ENROLLMENT_STATUS_CHIPS}
            selected={statusFilter}
            onSelect={setStatusFilter}
          />
        </View>
      </View>

      {listError ? (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={18} color={palette.danger} />
          <Text style={styles.errorText}>{listError}</Text>
        </View>
      ) : null}

      {listLoading && students.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="small" color={palette.primary} />
          <Text style={styles.mutedText}>Loading student academic records...</Text>
        </View>
      ) : students.length === 0 ? (
        <View style={styles.card}>
          <View style={styles.centerBox}>
            <Ionicons name="school-outline" size={32} color={palette.textMuted} />
            <Text style={styles.emptyText}>No student academic records matched your filters.</Text>
          </View>
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {students.map((item) => {
            const avatarUri = resolveMediaUrl(item.photo_url, serverBase);
            const badge = getStatusBadgeColors(item.enrollment_status);
            return (
              <TouchableOpacity
                key={item.student_id}
                style={styles.card}
                activeOpacity={0.85}
                onPress={() => {
                  setSelectedStudentId(item.student_id);
                  setActiveDocTab('SLIP');
                  setSlipSchoolYearId('');
                  setSlipSemester('ALL');
                }}
              >
                <View style={styles.studentRow}>
                  <View style={styles.avatarSm}>
                    {avatarUri ? (
                      <CachedImage
                        uri={avatarUri}
                        scope="private"
                        style={styles.avatarImg}
                        contentFit="cover"
                        fallback={<Ionicons name="person" size={18} color={palette.primary} />}
                      />
                    ) : (
                      <Ionicons name="person" size={18} color={palette.primary} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.studentName} numberOfLines={1}>
                      {item.full_name}
                    </Text>
                    <Text style={styles.metaText}>
                      LRN: {item.lrn} • {item.sex}
                    </Text>
                    <Text style={styles.sectionSubText} numberOfLines={1}>
                      {item.section_label} • {item.school_year_label}
                    </Text>
                    <Text style={styles.metaText} numberOfLines={1}>
                      Adviser: {item.adviser_name} • {item.enrolled_subjects_count} subject(s)
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 6 }}>
                    <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: badge.text }]}>
                        {item.enrollment_status_label}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
                  </View>
                </View>
              </TouchableOpacity>
            );
          })}

          {students.length < totalCount && (
            <TouchableOpacity
              style={[styles.loadMoreBtn, loadingMore && { opacity: 0.65 }]}
              disabled={loadingMore}
              onPress={() => void loadDirectory(page + 1, true, false)}
              activeOpacity={0.85}
            >
              {loadingMore ? (
                <ActivityIndicator size="small" color={palette.onPrimary} />
              ) : (
                <Text style={styles.loadMoreText}>
                  Load More Students ({students.length} / {totalCount})
                </Text>
              )}
            </TouchableOpacity>
          )}
        </View>
      )}
    </ScrollView>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: palette.background },
    scrollContent: { padding: 14, paddingBottom: 120, gap: 10 },
    card: {
      backgroundColor: palette.surface,
      borderRadius: 14,
      padding: 13,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 10,
    },
    searchWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 10,
      height: 42,
    },
    searchInput: { flex: 1, fontSize: fonts.sm, color: palette.textPrimary },
    filterHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    summaryText: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textSecondary },
    sortPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: palette.primarySoft,
    },
    sortPillText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    microLabel: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textMuted,
      letterSpacing: 0.4,
    },
    studentRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    avatarSm: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: palette.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: palette.border,
    },
    avatarLg: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: palette.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      borderWidth: 1.5,
      borderColor: palette.primary,
    },
    avatarImg: { width: '100%', height: '100%' },
    studentName: { fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    studentNameLg: { fontSize: fonts.lg, fontWeight: fonts.weight.black, color: palette.textPrimary },
    lrnText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary, marginTop: 2 },
    sectionSubText: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.primary, marginTop: 1 },
    metaText: { fontSize: fonts.xs, color: palette.textSecondary, marginTop: 1 },
    statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
    statusBadgeText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold },
    detailTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    backBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 9,
      backgroundColor: palette.primarySoft,
    },
    backBtnText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    segmentWrap: {
      flexDirection: 'row',
      gap: 6,
      backgroundColor: palette.surfaceSubtle,
      padding: 4,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
    },
    segmentBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 8,
      borderRadius: 8,
    },
    segmentBtnActive: { backgroundColor: palette.buttonBg },
    segmentText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.textSecondary },
    segmentTextActive: { color: palette.onPrimary },
    sortToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 8,
      borderRadius: 9,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
    sortToggleText: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.primary },
    studentHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    infoList: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 6,
    },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 10,
      paddingVertical: 4,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    infoKey: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textMuted },
    infoVal: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.semibold,
      color: palette.textPrimary,
      flex: 1,
      textAlign: 'right',
    },
    sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    sectionTitle: { fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    countPill: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 99 },
    countPillText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold },
    subjectCard: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 3,
    },
    subjectTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    subjectCode: { fontSize: fonts.xs, fontWeight: fonts.weight.black, color: palette.primary },
    subjectType: { fontSize: fonts.xxs, fontWeight: fonts.weight.bold, color: palette.textMuted },
    subjectTitle: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    subjectMeta: { fontSize: fonts.xs, color: palette.textSecondary },
    subjectTeacher: { fontSize: fonts.xs, color: palette.textMuted, fontWeight: fonts.weight.semibold },
    historyBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      backgroundColor: palette.primarySoft,
      borderRadius: 10,
      padding: 10,
    },
    historyTitle: { fontSize: fonts.sm, fontWeight: fonts.weight.black, color: palette.primary },
    historySub: { fontSize: fonts.xs, color: palette.textSecondary, marginTop: 2 },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: palette.dangerLight,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: palette.danger,
    },
    errorText: { flex: 1, fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.danger },
    centerBox: { paddingVertical: 32, alignItems: 'center', gap: 8 },
    mutedText: { fontSize: fonts.sm, color: palette.textMuted },
    emptyText: { fontSize: fonts.sm, color: palette.textMuted, textAlign: 'center', paddingVertical: 12 },
    loadMoreBtn: {
      height: 44,
      borderRadius: 12,
      backgroundColor: palette.buttonBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    loadMoreText: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.onPrimary },
  });

export default StudentAcademicRecordScreen;
