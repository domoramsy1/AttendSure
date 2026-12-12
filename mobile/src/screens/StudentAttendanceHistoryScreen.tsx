// AttendSure Mobile - Student Attendance History Screen (Class Lists & Per-Student Timeline)
// File: D:\AttendSure\mobile\src\screens\StudentAttendanceHistoryScreen.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useThemeMode } from '../context/ThemeContext';
import { getFriendlyErrorMessage } from '../constants/theme';
import { isCanceledError, showNotice } from '../utils/helpers';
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

interface StudentSummaryItem {
  student_id: number;
  lrn: string;
  full_name: string;
  sex: string;
  section_label: string;
  total_days: number;
  present_count: number;
  late_count: number;
  absent_count: number;
  excused_count: number;
  attendance_rate: number;
}

interface StudentHistoryListResponse {
  summary: {
    total_students: number;
    present_count: number;
    late_count: number;
    absent_count: number;
    excused_count: number;
    attendance_rate: number;
  };
  count: number;
  total_pages: number;
  current_page: number;
  student_summaries: StudentSummaryItem[];
}

interface StudentTimelineResponse {
  student: {
    id: number;
    lrn: string;
    full_name: string;
    section_label: string;
    adviser_name: string;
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
  grouped_timeline: Array<{
    group_header: string;
    present_count: number;
    late_count: number;
    absent_count: number;
    excused_count: number;
    records: Array<{
      id: number;
      date_display: string;
      day_short: string;
      time_in: string;
      status: string;
      status_label: string;
      remarks: string;
    }>;
  }>;
}

export const StudentAttendanceHistoryScreen: React.FC = () => {
  const { palette, ui, fonts } = useThemeMode();

  const [meta, setMeta] = useState<FilterMetadataResponse | null>(null);
  const [schoolYearId, setSchoolYearId] = useState<string>('ALL');
  const [gradeLevelId, setGradeLevelId] = useState<string>('ALL');
  const [sectionId, setSectionId] = useState<string>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');

  const [listData, setListData] = useState<StudentHistoryListResponse | null>(null);
  const [students, setStudents] = useState<StudentSummaryItem[]>([]);
  const [page, setPage] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [timeline, setTimeline] = useState<StudentTimelineResponse | null>(null);
  const [timelineLoading, setTimelineLoading] = useState<boolean>(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const listAbortRef = useRef<AbortController | null>(null);
  const timelineAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchText.trim().slice(0, 60)), 280);
    return () => clearTimeout(t);
  }, [searchText]);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get<FilterMetadataResponse>(ENDPOINTS.FILTER_METADATA, {
        params: { include_historical: 1 },
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted && res.data) {
          setMeta(res.data);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const orderedYears = useMemo(() => sortSchoolYears(meta?.school_years || [], true), [meta?.school_years]);
  const orderedGrades = useMemo(() => sortGradeLevels(meta?.grade_levels || []), [meta?.grade_levels]);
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

  useEffect(() => {
    if (sectionId === 'ALL') return;
    if (!visibleSections.some((s) => String(s.id) === sectionId)) {
      setSectionId('ALL');
    }
  }, [sectionId, visibleSections]);

  const loadList = useCallback(
    async (targetPage: number, append: boolean, isRefresh = false) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      if (isRefresh) setRefreshing(true);
      else if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const params: Record<string, string | number> = {
          view_mode: 'summary',
          range_preset: 'all_time',
          page: targetPage,
          page_size: 25,
        };
        if (schoolYearId !== 'ALL') params.school_year_id = schoolYearId;
        if (gradeLevelId !== 'ALL') params.grade_level_id = gradeLevelId;
        if (sectionId !== 'ALL') params.section_id = sectionId;
        if (debouncedSearch) params.search = debouncedSearch;

        const res = await apiClient.get<StudentHistoryListResponse>(
          ENDPOINTS.STUDENT_ATTENDANCE_HISTORY,
          { params, signal: controller.signal }
        );
        if (controller.signal.aborted) return;
        setListData(res.data);
        setPage(res.data.current_page || targetPage);
        const incoming = Array.isArray(res.data.student_summaries) ? res.data.student_summaries : [];
        setStudents((prev) => {
          if (!append) return incoming;
          const seen = new Set(prev.map((item) => item.student_id));
          return [...prev, ...incoming.filter((item) => !seen.has(item.student_id))];
        });
      } catch (err: unknown) {
        if (isCanceledError(err) || controller.signal.aborted) return;
        setError(getFriendlyErrorMessage(err, 'Could not load student attendance history.'));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    [schoolYearId, gradeLevelId, sectionId, debouncedSearch]
  );

  useEffect(() => {
    if (selectedStudentId === null) {
      void loadList(1, false, false);
    }
    return () => listAbortRef.current?.abort();
  }, [selectedStudentId, loadList]);

  useEffect(() => {
    if (!selectedStudentId) {
      setTimeline(null);
      return;
    }
    timelineAbortRef.current?.abort();
    const controller = new AbortController();
    timelineAbortRef.current = controller;
    setTimelineLoading(true);

    apiClient
      .get<StudentTimelineResponse>(`${ENDPOINTS.STUDENT_ATTENDANCE_HISTORY}${selectedStudentId}/`, {
        params: schoolYearId !== 'ALL' ? { school_year_id: schoolYearId } : undefined,
        signal: controller.signal,
      })
      .then((res) => {
        if (!controller.signal.aborted) setTimeline(res.data);
      })
      .catch((err) => {
        if (!isCanceledError(err) && !controller.signal.aborted) {
          setError(getFriendlyErrorMessage(err, 'Could not load student timeline.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setTimelineLoading(false);
      });
    return () => controller.abort();
  }, [selectedStudentId, schoolYearId]);

  const badgeColors = (statusCode: string) => {
    const up = String(statusCode || '').toUpperCase();
    if (up === 'PRESENT' || up === 'EXCUSED') return { bg: palette.successLight, fg: palette.success };
    if (up === 'LATE') return { bg: palette.warningLight, fg: palette.warning };
    return { bg: palette.dangerLight, fg: palette.danger };
  };

  const buildFilterParams = (): Record<string, string | number> => {
    const params: Record<string, string | number> = {
      view_mode: 'summary',
      range_preset: 'all_time',
    };
    if (schoolYearId !== 'ALL') params.school_year_id = schoolYearId;
    if (gradeLevelId !== 'ALL') params.grade_level_id = gradeLevelId;
    if (sectionId !== 'ALL') params.section_id = sectionId;
    if (debouncedSearch) params.search = debouncedSearch;
    return params;
  };

  const handleExportList = async (fmt: CanonicalExportFormat | 'print') => {
    setExportingFormat(fmt);
    try {
      const params = buildFilterParams();
      if (fmt === 'print') {
        const res = await apiClient.get<StudentHistoryListResponse>(
          ENDPOINTS.STUDENT_ATTENDANCE_HISTORY,
          { params: { ...params, page: 1, page_size: 'ALL' } }
        );
        const rows = res.data?.student_summaries || [];
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: 'Student_Attendance_History',
          title: 'Student Attendance History Summary',
          subtitle: `Total Students: ${rows.length} • Overall Attendance Rate: ${res.data?.summary?.attendance_rate ?? 0}%`,
          headers: ['LRN', 'Student Name', 'Sex', 'Section', 'Total Days', 'Present', 'Late', 'Absent', 'Excused', 'Rate'],
          rows: rows.map((st) => [
            st.lrn,
            st.full_name,
            st.sex,
            st.section_label,
            st.total_days,
            st.present_count,
            st.late_count,
            st.absent_count,
            st.excused_count,
            `${st.attendance_rate}%`,
          ]),
          landscape: true,
        });
        return;
      }

      await downloadMobileAuthenticatedExport({
        method: 'GET',
        endpoint: ENDPOINTS.STUDENT_ATTENDANCE_HISTORY,
        format: fmt,
        baseFilename: 'Student_Attendance_History',
        params,
        nativeSummaryBuilder: () =>
          [
            `Student Attendance History Summary`,
            `Students: ${listData?.summary?.total_students ?? students.length} | Overall Rate: ${listData?.summary?.attendance_rate ?? 0}%`,
            '',
            ...students.map(
              (st, idx) =>
                `${idx + 1}. ${st.full_name} (LRN: ${st.lrn}, ${st.section_label}) — ${st.attendance_rate}% (P:${st.present_count} L:${st.late_count} A:${st.absent_count})`
            ),
          ].join('\n'),
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export student attendance history right now.')
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const handleExportTimeline = async (fmt: CanonicalExportFormat | 'print') => {
    if (!selectedStudentId || !timeline) return;
    setExportingFormat(fmt);
    try {
      const endpoint = `${ENDPOINTS.STUDENT_ATTENDANCE_HISTORY}${selectedStudentId}/`;
      const params = schoolYearId !== 'ALL' ? { school_year_id: schoolYearId } : undefined;
      const safeName = `Student_Attendance_Timeline_${timeline.student.lrn || selectedStudentId}`;
      if (fmt === 'print') {
        const flatRows: Array<Array<string | number>> = [];
        timeline.grouped_timeline.forEach((grp) => {
          grp.records.forEach((rec) => {
            flatRows.push([
              grp.group_header,
              rec.date_display,
              rec.day_short,
              rec.time_in,
              rec.status_label,
              rec.remarks || '—',
            ]);
          });
        });
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: safeName,
          title: `Individual Student Attendance Timeline — ${timeline.student.full_name}`,
          subtitle: `LRN: ${timeline.student.lrn} • ${timeline.student.section_label} • Rate: ${timeline.summary.attendance_rate}%`,
          headers: ['Period', 'Date', 'Day', 'Time In', 'Status', 'Remarks'],
          rows: flatRows,
          landscape: false,
        });
        return;
      }

      await downloadMobileAuthenticatedExport({
        method: 'GET',
        endpoint,
        format: fmt,
        baseFilename: safeName,
        params,
        nativeSummaryBuilder: () => {
          const lines = [
            `Student Attendance Timeline — ${timeline.student.full_name} (LRN: ${timeline.student.lrn})`,
            `Section: ${timeline.student.section_label} | Rate: ${timeline.summary.attendance_rate}%`,
            '',
          ];
          timeline.grouped_timeline.forEach((grp) => {
            lines.push(grp.group_header);
            grp.records.forEach((rec) => {
              lines.push(`• ${rec.date_display} (${rec.day_short}): ${rec.status_label} (${rec.time_in})`);
            });
            lines.push('');
          });
          return lines.join('\n');
        },
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export this student attendance timeline right now.')
      );
    } finally {
      setExportingFormat(null);
    }
  };

  // VIEW 2: INDIVIDUAL STUDENT TIMELINE
  if (selectedStudentId !== null) {
    return (
      <ScrollView
        style={ui.screen}
        contentContainerStyle={{ padding: 16, paddingBottom: 120, gap: 12 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={[ui.rowBetween, { flexWrap: 'wrap', gap: 8 }]}>
          <TouchableOpacity
            style={[ui.buttonSecondary, { alignSelf: 'flex-start' }]}
            onPress={() => {
              setSelectedStudentId(null);
              setTimeline(null);
            }}
          >
            <Ionicons name="arrow-back" size={16} color={palette.primary} />
            <Text style={ui.buttonSecondaryText}>Back to Class List</Text>
          </TouchableOpacity>
          {timeline ? (
            <MobileExportBar
              compact
              onPrint={() => void handleExportTimeline('print')}
              onExport={(fmt) => void handleExportTimeline(fmt)}
              loadingFormat={exportingFormat}
            />
          ) : null}
        </View>

        {timelineLoading ? (
          <View style={{ paddingVertical: 40, alignItems: 'center', gap: 8 }}>
            <ActivityIndicator size="small" color={palette.primary} />
            <Text style={ui.subtext}>Loading student timeline...</Text>
          </View>
        ) : timeline ? (
          <>
            <DepEdMobileBrandBanner
              title="Individual Student Attendance Timeline"
              subtitle={`${timeline.student.full_name} (LRN: ${timeline.student.lrn})`}
              showFooterEmblem
            />
            <View style={[ui.card, { marginBottom: 0, gap: 4 }]}>
              <Text style={ui.heading}>{timeline.student.full_name}</Text>
              <Text style={ui.subtext}>
                LRN: {timeline.student.lrn} • {timeline.student.section_label}
              </Text>
              <Text style={ui.subtext}>
                Adviser: {timeline.student.adviser_name} • First Log: {timeline.summary.first_recorded_display}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.success }}>
                  Present: {timeline.summary.present_count}
                </Text>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.warning }}>
                  Late: {timeline.summary.late_count}
                </Text>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.danger }}>
                  Absent: {timeline.summary.absent_count}
                </Text>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary }}>
                  Rate: {timeline.summary.attendance_rate}%
                </Text>
              </View>
            </View>

            {timeline.grouped_timeline.length === 0 ? (
              <View style={[ui.card, { alignItems: 'center', paddingVertical: 24, marginBottom: 0 }]}>
                <Text style={ui.subtext}>No attendance logs recorded for this student yet.</Text>
              </View>
            ) : (
              timeline.grouped_timeline.map((grp) => (
                <View key={grp.group_header} style={[ui.card, { marginBottom: 0, gap: 8 }]}>
                  <Text style={{ fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.primary }}>
                    {grp.group_header}
                  </Text>
                  <Text style={ui.subtext}>
                    Present: {grp.present_count} • Late: {grp.late_count} • Absent: {grp.absent_count} • Excused: {grp.excused_count}
                  </Text>
                  {grp.records.map((rec) => {
                    const colors = badgeColors(rec.status);
                    return (
                      <View
                        key={rec.id}
                        style={[
                          ui.rowBetween,
                          { paddingTop: 8, borderTopWidth: 1, borderTopColor: palette.border },
                        ]}
                      >
                        <View>
                          <Text style={{ fontSize: fonts.sm, fontWeight: fonts.weight.bold, color: palette.textPrimary }}>
                            {rec.date_display} ({rec.day_short})
                          </Text>
                          <Text style={ui.subtext}>Time In: {rec.time_in}</Text>
                        </View>
                        <View
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                            borderRadius: 999,
                            backgroundColor: colors.bg,
                          }}
                        >
                          <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: colors.fg }}>
                            {rec.status_label}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ))
            )}
          </>
        ) : null}
      </ScrollView>
    );
  }

  // VIEW 1: CLASS-LIST & SCHOOL-WIDE STUDENT SUMMARY
  const sum = listData?.summary;
  const hasMore = Boolean(listData && page < (listData.total_pages || 1));

  return (
    <ScrollView
      style={ui.screen}
      contentContainerStyle={{ padding: 16, paddingBottom: 120, gap: 12 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void loadList(1, false, true)}
          colors={[palette.primary]}
          tintColor={palette.primary}
        />
      }
    >
      <DepEdMobileBrandBanner
        title="Student Attendance History"
        subtitle="Class-List & School-Wide Attendance Records"
        showFooterEmblem
      />

      <View style={[ui.card, { marginBottom: 0 }]}>
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>EXPORT OR PRINT CLASS HISTORY</Text>
          <MobileExportBar
            compact
            fullWidth
            onPrint={() => void handleExportList('print')}
            onExport={(fmt) => void handleExportList(fmt)}
            loadingFormat={exportingFormat}
            disabled={loading}
          />
        </View>
      </View>

      {/* Sorted School Year, Grade Level (7-12) & Cascading A-Z Section Filters */}
      <View style={[ui.card, { marginBottom: 0, gap: 10 }]}>
        <TextInput
          value={searchText}
          onChangeText={setSearchText}
          placeholder="Search student name or 12-digit LRN..."
          placeholderTextColor={palette.textMuted}
          style={ui.input}
        />

        <Text style={ui.label}>SCHOOL YEAR</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <TouchableOpacity
            onPress={() => setSchoolYearId('ALL')}
            style={{
              paddingHorizontal: 11,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: schoolYearId === 'ALL' ? palette.buttonBg : palette.surfaceSubtle,
              borderWidth: 1,
              borderColor: schoolYearId === 'ALL' ? palette.buttonBg : palette.border,
            }}
          >
            <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: schoolYearId === 'ALL' ? palette.onPrimary : palette.textPrimary }}>
              All School Years
            </Text>
          </TouchableOpacity>
          {orderedYears.map((sy) => {
            const active = schoolYearId === String(sy.id);
            return (
              <TouchableOpacity
                key={sy.id}
                onPress={() => setSchoolYearId(String(sy.id))}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: active ? palette.buttonBg : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: active ? palette.buttonBg : palette.border,
                }}
              >
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: active ? palette.onPrimary : palette.textPrimary }}>
                  {sy.label || sy.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <Text style={ui.label}>GRADE LEVEL (7–12)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <TouchableOpacity
            onPress={() => setGradeLevelId('ALL')}
            style={{
              paddingHorizontal: 11,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: gradeLevelId === 'ALL' ? palette.primarySoft : palette.surfaceSubtle,
              borderWidth: 1,
              borderColor: gradeLevelId === 'ALL' ? palette.primary : palette.border,
            }}
          >
            <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: gradeLevelId === 'ALL' ? palette.primary : palette.textSecondary }}>
              All Grades
            </Text>
          </TouchableOpacity>
          {orderedGrades.map((g) => {
            const active = gradeLevelId === String(g.id);
            return (
              <TouchableOpacity
                key={g.id}
                onPress={() => setGradeLevelId(String(g.id))}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: active ? palette.primarySoft : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: active ? palette.primary : palette.border,
                }}
              >
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: active ? palette.primary : palette.textSecondary }}>
                  {g.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <Text style={ui.label}>SECTION (A–Z)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <TouchableOpacity
            onPress={() => setSectionId('ALL')}
            style={{
              paddingHorizontal: 11,
              paddingVertical: 6,
              borderRadius: 999,
              backgroundColor: sectionId === 'ALL' ? palette.primarySoft : palette.surfaceSubtle,
              borderWidth: 1,
              borderColor: sectionId === 'ALL' ? palette.primary : palette.border,
            }}
          >
            <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: sectionId === 'ALL' ? palette.primary : palette.textSecondary }}>
              All Sections
            </Text>
          </TouchableOpacity>
          {visibleSections.map((sec) => {
            const active = sectionId === String(sec.id);
            return (
              <TouchableOpacity
                key={sec.id}
                onPress={() => setSectionId(String(sec.id))}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: active ? palette.primarySoft : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: active ? palette.primary : palette.border,
                }}
              >
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: active ? palette.primary : palette.textSecondary }}>
                  {gradeLevelId === 'ALL' ? `${sec.grade_level_name || ''} - ${sec.name}` : sec.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Summary Bar */}
      {sum && (
        <View style={[ui.card, { marginBottom: 0, flexDirection: 'row', justifyContent: 'space-between', padding: 12 }]}>
          <View style={{ alignItems: 'center', flex: 1 }}>
            <Text style={ui.label}>STUDENTS</Text>
            <Text style={{ fontSize: 16, fontWeight: fonts.weight.black, color: palette.primary }}>{sum.total_students}</Text>
          </View>
          <View style={{ alignItems: 'center', flex: 1 }}>
            <Text style={ui.label}>PRESENT</Text>
            <Text style={{ fontSize: 16, fontWeight: fonts.weight.black, color: palette.success }}>{sum.present_count}</Text>
          </View>
          <View style={{ alignItems: 'center', flex: 1 }}>
            <Text style={ui.label}>ABSENT</Text>
            <Text style={{ fontSize: 16, fontWeight: fonts.weight.black, color: palette.danger }}>{sum.absent_count}</Text>
          </View>
          <View style={{ alignItems: 'center', flex: 1 }}>
            <Text style={ui.label}>RATE</Text>
            <Text style={{ fontSize: 16, fontWeight: fonts.weight.black, color: palette.primary }}>{sum.attendance_rate}%</Text>
          </View>
        </View>
      )}

      {error && (
        <View style={[ui.card, { borderColor: palette.danger, backgroundColor: palette.dangerLight, marginBottom: 0 }]}>
          <Text style={{ color: palette.danger, fontWeight: fonts.weight.bold, fontSize: fonts.sm }}>{error}</Text>
        </View>
      )}

      {loading ? (
        <View style={{ paddingVertical: 40, alignItems: 'center', gap: 8 }}>
          <ActivityIndicator size="small" color={palette.primary} />
          <Text style={ui.subtext}>Loading class list attendance history...</Text>
        </View>
      ) : students.length === 0 ? (
        <View style={[ui.card, { alignItems: 'center', paddingVertical: 28, marginBottom: 0 }]}>
          <Ionicons name="people-outline" size={32} color={palette.textMuted} />
          <Text style={[ui.heading, { marginTop: 8 }]}>No Students Matched</Text>
          <Text style={[ui.subtext, { marginTop: 4 }]}>Try selecting a different Grade, Section, or search term.</Text>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          {students.map((st) => (
            <TouchableOpacity
              key={st.student_id}
              style={[ui.card, { marginBottom: 0, padding: 12, gap: 6 }]}
              onPress={() => setSelectedStudentId(st.student_id)}
              activeOpacity={0.8}
            >
              <View style={ui.rowBetween}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary }}>
                    {st.full_name}
                  </Text>
                  <Text style={ui.subtext}>
                    LRN: {st.lrn} • {st.section_label}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontSize: fonts.md, fontWeight: fonts.weight.black, color: palette.primary }}>
                    {st.attendance_rate}%
                  </Text>
                  <Text style={{ fontSize: fonts.xxs, color: palette.textMuted }}>{st.total_days} days</Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 12, paddingTop: 6, borderTopWidth: 1, borderTopColor: palette.border }}>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.success }}>
                  Present: {st.present_count}
                </Text>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.warning }}>
                  Late: {st.late_count}
                </Text>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.danger }}>
                  Absent: {st.absent_count}
                </Text>
                <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textMuted, marginLeft: 'auto' }}>
                  Tap for timeline →
                </Text>
              </View>
            </TouchableOpacity>
          ))}

          {hasMore && (
            <TouchableOpacity
              style={[ui.buttonSecondary, loadingMore && { opacity: 0.65 }]}
              disabled={loadingMore}
              onPress={() => void loadList(page + 1, true, false)}
            >
              {loadingMore ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : (
                <Text style={ui.buttonSecondaryText}>Load More Students</Text>
              )}
            </TouchableOpacity>
          )}
        </View>
      )}
    </ScrollView>
  );
};

export default StudentAttendanceHistoryScreen;
