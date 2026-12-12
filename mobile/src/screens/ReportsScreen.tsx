// AttendSure Mobile - Reports Screen
// File: D:\AttendSure\mobile\src\screens\ReportsScreen.tsx

/**
 * AttendSure Mobile - School Forms & Official Attendance Reports
 * Modularized with ReportPageSetupModal, ReportPackScopeFilter, and ReportScheduleClassListPreview.
 * File: mobile/src/screens/ReportsScreen.tsx
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Platform,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { canViewReports, canViewSf4, canViewTeacherDirectory } from '../utils/permissions';
import { isCanceledError, showNotice } from '../utils/helpers';
import { getManilaParts, getServerNow } from '../utils/formatters';
import ChipRow from '../components/common/ChipRow';

import DTRReportView from '../components/reports/DTRReportView';
import SF1ReportView from '../components/reports/SF1ReportView';
import SF2ReportView from '../components/reports/SF2ReportView';
import SF4ReportView from '../components/reports/SF4ReportView';
import ReportPageSetupModal, {
  applyMobilePageSetupToHtml,
  type MobilePageSetup,
} from '../components/reports/ReportPageSetupModal';
import ReportPackScopeFilter, {
  type AssignedSectionOption,
  type MobilePrintPackTab,
  type PackScope,
  type SelectableTeacherOption,
} from '../components/reports/ReportPackScopeFilter';
import {
  ReportClassListPreview,
  ReportSchedulePreview,
} from '../components/reports/ReportScheduleClassListPreview';
import MobileExportBar from '../components/common/MobileExportBar';
import {
  downloadMobileAuthenticatedExport,
  printMobileHtml,
  type CanonicalExportFormat,
} from '../utils/mobileExport';

type ReportType =
  | 'SCHEDULE'
  | 'CLASS_LIST'
  | 'QR_ID_CARDS'
  | 'TEACHER_DIRECTORY'
  | 'COMPLETE_TEACHER_PACKET'
  | 'DTR'
  | 'SF1'
  | 'SF2'
  | 'SF4';

const PRINT_PACK_TABS = new Set<ReportType>([
  'SCHEDULE',
  'CLASS_LIST',
  'QR_ID_CARDS',
  'TEACHER_DIRECTORY',
  'COMPLETE_TEACHER_PACKET',
]);

const isPrintPackTab = (tab: ReportType): tab is MobilePrintPackTab =>
  PRINT_PACK_TABS.has(tab);

interface ReportsScreenProps {
  embedded?: boolean;
}

const SECTIONS_CACHE_KEY = 'attendsure_cached_report_sections';

const FULL_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export const ReportsScreen: React.FC<ReportsScreenProps> = ({ embedded = false }) => {
  const navigation = useNavigation();
  const { user } = useAuth();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const manilaNow = useMemo(() => getManilaParts(getServerNow()), []);
  const isMounted = useRef<boolean>(true);
  const sectionsAbortRef = useRef<AbortController | null>(null);
  const reportAbortRef = useRef<AbortController | null>(null);
  const monthScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  const currentUser = user as Record<string, any> | null;
  const sectionsCacheKey = currentUser?.id
    ? `${SECTIONS_CACHE_KEY}_u${currentUser.id}`
    : SECTIONS_CACHE_KEY;
  const isAdmin = canViewSf4(user);
  const allowDtrSwitcher = canViewTeacherDirectory(user);
  const canSeeClassReports = canViewReports(user);

  const availableTabs = useMemo(() => {
    const tabs: Array<{ key: ReportType; label: string; icon: keyof typeof Ionicons.glyphMap }> = [];
    if (canSeeClassReports) {
      tabs.push({
        key: 'SCHEDULE',
        label: isAdmin ? 'Schedules' : 'My Schedule',
        icon: 'calendar-number-outline',
      });
      tabs.push({ key: 'CLASS_LIST', label: 'Class Lists', icon: 'list-outline' });
      tabs.push({ key: 'QR_ID_CARDS', label: 'QR ID Cards', icon: 'qr-code-outline' });
      if (isAdmin) {
        tabs.push({ key: 'TEACHER_DIRECTORY', label: 'Teachers', icon: 'people-circle-outline' });
      }
      tabs.push({
        key: 'COMPLETE_TEACHER_PACKET',
        label: 'Full Packet',
        icon: 'folder-open-outline',
      });
    }
    tabs.push({ key: 'DTR', label: 'DTR', icon: 'time-outline' });
    if (canSeeClassReports) {
      tabs.push({ key: 'SF1', label: 'SF1', icon: 'people-outline' });
      tabs.push({ key: 'SF2', label: 'SF2', icon: 'calendar-outline' });
    }
    if (isAdmin) {
      tabs.push({ key: 'SF4', label: 'SF4', icon: 'stats-chart-outline' });
    }
    return tabs;
  }, [isAdmin, canSeeClassReports]);

  const [selectedTab, setSelectedTab] = useState<ReportType>(() =>
    canSeeClassReports ? 'SCHEDULE' : 'DTR'
  );
  const [selectedMonth, setSelectedMonth] = useState<number>(manilaNow.month);
  const [selectedYear, setSelectedYear] = useState<number>(manilaNow.year);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [sections, setSections] = useState<AssignedSectionOption[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [teachersList, setTeachersList] = useState<SelectableTeacherOption[]>([]);
  const [selectedDtrTeacherId, setSelectedDtrTeacherId] = useState<number | null>(null);
  const [packScope, setPackScope] = useState<PackScope>('ALL');
  const [pickedSectionIds, setPickedSectionIds] = useState<number[]>([]);
  const [pickedTeacherIds, setPickedTeacherIds] = useState<number[]>([]);

  const [scheduleData, setScheduleData] = useState<any>(null);
  const [classListData, setClassListData] = useState<any>(null);
  const [packSummaryData, setPackSummaryData] = useState<any>(null);
  const [dtrData, setDtrData] = useState<any>(null);
  const [sf1Data, setSf1Data] = useState<any>(null);
  const [sf2Data, setSf2Data] = useState<any>(null);
  const [sf4Data, setSf4Data] = useState<any>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [reportError, setReportError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [submittingDtr, setSubmittingDtr] = useState<boolean>(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [showPageSetup, setShowPageSetup] = useState<boolean>(false);
  const [pageSetup, setPageSetup] = useState<MobilePageSetup>({
    paperSize: 'legal',
    orientation: 'landscape',
    marginPreset: 'compact',
  });

  useEffect(() => {
    const isCurrentTabAllowed = availableTabs.some((t) => t.key === selectedTab);
    if (!isCurrentTabAllowed && availableTabs.length > 0) {
      setSelectedTab(availableTabs[0].key);
    }
    if (!canSeeClassReports) {
      setScheduleData(null);
      setClassListData(null);
      setSf1Data(null);
      setSf2Data(null);
      setSf4Data(null);
    }
  }, [availableTabs, selectedTab, canSeeClassReports]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (monthScrollRef.current && selectedMonth > 3) {
        monthScrollRef.current.scrollTo({
          x: Math.max(0, (selectedMonth - 2) * 82),
          animated: true,
        });
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [selectedMonth, selectedTab]);

  const loadSections = useCallback(async () => {
    sectionsAbortRef.current?.abort();
    const controller = new AbortController();
    sectionsAbortRef.current = controller;

    try {
      const cached = await AsyncStorage.getItem(sectionsCacheKey);
      if (cached && isMounted.current && !controller.signal.aborted) {
        const parsed: AssignedSectionOption[] = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setSections(parsed);
          setSelectedSectionId((prev) => prev ?? parsed[0].section_id);
        }
      }
    } catch {}

    try {
      const [classListRes, secRes, teacherRes] = await Promise.allSettled([
        isAdmin
          ? Promise.resolve(null)
          : apiClient.get(ENDPOINTS.ATTENDANCE_CLASSES, { signal: controller.signal }),
        apiClient.get(ENDPOINTS.SECTIONS, {
          params: { page_size: 'ALL' },
          signal: controller.signal,
        }),
        isAdmin || allowDtrSwitcher
          ? apiClient.get(ENDPOINTS.TEACHERS_DROPDOWN, { signal: controller.signal })
          : Promise.resolve(null),
      ]);

      if (!isMounted.current || controller.signal.aborted) return;

      const map = new Map<number, AssignedSectionOption>();
      if (!isAdmin && classListRes.status === 'fulfilled' && classListRes.value) {
        const rawClasses = Array.isArray(classListRes.value?.data)
          ? classListRes.value.data
          : classListRes.value?.data?.classes || classListRes.value?.data?.results || [];
        rawClasses.forEach((item: any) => {
          const secId = item?.section_id ?? item?.section?.id;
          const secName = item?.section_name ?? item?.section?.name;
          if (secId && !map.has(secId)) {
            map.set(secId, { section_id: secId, section_name: secName || `Section ${secId}` });
          }
        });
      }

      if ((isAdmin || map.size === 0) && secRes.status === 'fulfilled' && secRes.value) {
        const raw = Array.isArray(secRes.value?.data)
          ? secRes.value.data
          : secRes.value?.data?.results || [];
        raw.forEach((s: any) => {
          if (s?.id && !map.has(s.id)) {
            map.set(s.id, {
              section_id: s.id,
              section_name: s.name,
              grade_level: s.grade_level_name || s.grade_level,
            });
          }
        });
      }

      if ((isAdmin || allowDtrSwitcher) && teacherRes.status === 'fulfilled' && teacherRes.value) {
        const rawTeachers = Array.isArray(teacherRes.value.data)
          ? teacherRes.value.data
          : teacherRes.value.data?.results || [];
        const normalizedTeachers: SelectableTeacherOption[] = rawTeachers
          .filter((t: any) => t?.id)
          .map((t: any) => ({
            id: Number(t.id),
            full_name: String(t.full_name || t.name || `Teacher #${t.id}`),
            employee_id: t.employee_id ? String(t.employee_id) : undefined,
          }));
        setTeachersList(normalizedTeachers);
      }

      const list = Array.from(map.values());
      setSections(list);
      AsyncStorage.setItem(sectionsCacheKey, JSON.stringify(list)).catch(() => {});
      if (list.length > 0) {
        setSelectedSectionId((prev) => prev ?? list[0].section_id);
      }
    } catch (err: unknown) {
      if (isCanceledError(err)) return;
    }
  }, [isAdmin, allowDtrSwitcher, sectionsCacheKey]);

  const buildPrintPackBody = useCallback(
    (
      tabKey: MobilePrintPackTab,
      exportFormat: 'json' | 'html' | 'csv' | 'pdf' | 'xls' | 'doc',
      actionMode: 'PRINT' | 'EXPORT' = 'EXPORT',
      forDownload = false
    ) => {
      const packTypeMap: Record<MobilePrintPackTab, string> = {
        SCHEDULE: 'CLASS_SCHEDULE',
        CLASS_LIST: 'CLASS_LIST',
        QR_ID_CARDS: 'QR_ID_CARDS',
        TEACHER_DIRECTORY: 'TEACHER_DIRECTORY',
        COMPLETE_TEACHER_PACKET: 'COMPLETE_TEACHER_PACKET',
      };
      const body: Record<string, unknown> = {
        pack_type: packTypeMap[tabKey],
        scope: packScope,
        export_format: exportFormat,
        action_mode: actionMode,
      };
      if (exportFormat === 'html') body.wrap_json = true;
      if (forDownload || (exportFormat !== 'json' && exportFormat !== 'html')) body.download = 1;
      if (packScope === 'SELECTED') {
        if (pickedSectionIds.length > 0 && tabKey !== 'TEACHER_DIRECTORY') {
          body.section_ids = pickedSectionIds;
        }
        if (
          isAdmin &&
          pickedTeacherIds.length > 0 &&
          (tabKey === 'SCHEDULE' ||
            tabKey === 'TEACHER_DIRECTORY' ||
            tabKey === 'COMPLETE_TEACHER_PACKET')
        ) {
          body.teacher_ids = pickedTeacherIds;
        }
      }
      return body;
    },
    [packScope, pickedSectionIds, pickedTeacherIds, isAdmin]
  );

  const hasPackSelection = useCallback(
    (tabKey: MobilePrintPackTab) => {
      const hasTeachers =
        isAdmin &&
        pickedTeacherIds.length > 0 &&
        (tabKey === 'SCHEDULE' ||
          tabKey === 'TEACHER_DIRECTORY' ||
          tabKey === 'COMPLETE_TEACHER_PACKET');
      const hasSections = tabKey !== 'TEACHER_DIRECTORY' && pickedSectionIds.length > 0;
      return hasSections || hasTeachers;
    },
    [isAdmin, pickedSectionIds.length, pickedTeacherIds.length]
  );

  const loadReportData = useCallback(async () => {
    reportAbortRef.current?.abort();
    const controller = new AbortController();
    reportAbortRef.current = controller;

    if (isPrintPackTab(selectedTab) && packScope === 'SELECTED' && !hasPackSelection(selectedTab)) {
      if (selectedTab === 'SCHEDULE') setScheduleData(null);
      else if (selectedTab === 'CLASS_LIST') setClassListData(null);
      else setPackSummaryData(null);
      if (isMounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
      return;
    }

    if (isMounted.current) {
      setLoading(true);
      setReportError(null);
    }
    const monthName = FULL_MONTHS[selectedMonth - 1] || 'October';
    const dtrScopeKey = selectedTab === 'DTR' ? `t${selectedDtrTeacherId || 'self'}` : `s${selectedSectionId || 'all'}`;
    const cacheKey = `attendsure_report_${selectedTab}_${dtrScopeKey}_${packScope}_${selectedMonth}_${selectedYear}`;

    const setActiveTabData = (value: any) => {
      if (selectedTab === 'SCHEDULE') setScheduleData(value);
      else if (selectedTab === 'CLASS_LIST') setClassListData(value);
      else if (isPrintPackTab(selectedTab)) setPackSummaryData(value);
      else if (selectedTab === 'DTR') setDtrData(value);
      else if (selectedTab === 'SF1') setSf1Data(value);
      else if (selectedTab === 'SF2') setSf2Data(value);
      else if (selectedTab === 'SF4') setSf4Data(value);
    };

    try {
      const cached = await AsyncStorage.getItem(cacheKey);
      if (isMounted.current && !controller.signal.aborted) {
        if (cached) {
          setActiveTabData(JSON.parse(cached));
        } else {
          // Clear stale data from previous section/teacher/month on cache miss
          setActiveTabData(null);
        }
      }
    } catch {
      if (isMounted.current && !controller.signal.aborted) {
        setActiveTabData(null);
      }
    }

    try {
      if (isPrintPackTab(selectedTab) && canSeeClassReports) {
        const res = await apiClient.post(
          ENDPOINTS.REPORT_PRINT_PACK,
          buildPrintPackBody(selectedTab, 'json', 'EXPORT'),
          { signal: controller.signal }
        );
        if (isMounted.current && !controller.signal.aborted) {
          setActiveTabData(res.data || null);
          if (res.data && packScope === 'ALL') {
            AsyncStorage.setItem(cacheKey, JSON.stringify(res.data)).catch(() => {});
          }
        }
      } else if (selectedTab === 'DTR') {
        const dtrParams: Record<string, number> = { month: selectedMonth, year: selectedYear };
        if (allowDtrSwitcher && selectedDtrTeacherId) {
          dtrParams.teacher_id = selectedDtrTeacherId;
        }
        const res = await apiClient.get<any>(ENDPOINTS.EMPLOYEE_DTR, {
          params: dtrParams,
          signal: controller.signal,
        });
        if (isMounted.current && !controller.signal.aborted) {
          setDtrData(res.data || null);
          if (res.data) AsyncStorage.setItem(cacheKey, JSON.stringify(res.data)).catch(() => {});
        }
      } else if (selectedTab === 'SF1' && selectedSectionId && canSeeClassReports) {
        const encodedId = encodeURIComponent(String(selectedSectionId));
        const res = await apiClient.get(`${ENDPOINTS.REPORT_SF1}${encodedId}/`, {
          signal: controller.signal,
        });
        if (isMounted.current && !controller.signal.aborted) {
          setSf1Data(res.data || null);
          if (res.data) AsyncStorage.setItem(cacheKey, JSON.stringify(res.data)).catch(() => {});
        }
      } else if (selectedTab === 'SF2' && selectedSectionId && canSeeClassReports) {
        const encodedId = encodeURIComponent(String(selectedSectionId));
        const res = await apiClient.get(`${ENDPOINTS.REPORT_SF2}${encodedId}/`, {
          params: { month: monthName, year: selectedYear },
          signal: controller.signal,
        });
        if (isMounted.current && !controller.signal.aborted) {
          setSf2Data(res.data || null);
          if (res.data) AsyncStorage.setItem(cacheKey, JSON.stringify(res.data)).catch(() => {});
        }
      } else if (selectedTab === 'SF4' && isAdmin) {
        const res = await apiClient.get(ENDPOINTS.REPORT_SF4, {
          params: { month: monthName, year: selectedYear },
          signal: controller.signal,
        });
        if (isMounted.current && !controller.signal.aborted) {
          setSf4Data(res.data || null);
          if (res.data) AsyncStorage.setItem(cacheKey, JSON.stringify(res.data)).catch(() => {});
        }
      }
    } catch (err: unknown) {
      if (isCanceledError(err)) return;
      if (isMounted.current && !controller.signal.aborted) {
        setReportError(
          getFriendlyErrorMessage(err, `Could not load ${selectedTab.replace('_', ' ')} right now.`)
        );
      }
    } finally {
      if (isMounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [
    selectedTab,
    selectedMonth,
    selectedYear,
    selectedSectionId,
    selectedDtrTeacherId,
    isAdmin,
    allowDtrSwitcher,
    canSeeClassReports,
    packScope,
    pickedSectionIds,
    pickedTeacherIds,
    buildPrintPackBody,
  ]);

  useEffect(() => {
    isMounted.current = true;
    void loadSections();
    return () => {
      isMounted.current = false;
      sectionsAbortRef.current?.abort();
      reportAbortRef.current?.abort();
    };
  }, [loadSections]);

  useEffect(() => {
    void loadReportData();
  }, [loadReportData]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void loadReportData();
  }, [loadReportData]);

  const handleSubmitDtr = async (action: 'SUBMIT_DTR' | 'APPROVE_DEPT_HEAD' = 'SUBMIT_DTR') => {
    if (!dtrData || submittingDtr) return;
    setSubmittingDtr(true);
    try {
      const teacherId = dtrData.teacher_id || currentUser?.teacher_id;
      if (!teacherId) {
        showNotice('Notice', 'Could not determine teacher profile ID. Pull down to refresh and try again.');
        return;
      }
      const encodedTeacherId = encodeURIComponent(String(teacherId));
      const payload = {
        action,
        teacher_id: teacherId,
        month: dtrData.month_number || selectedMonth,
        year: dtrData.year || selectedYear,
        regular_days_hours:
          dtrData.regular_days_hours || '7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM',
        saturdays_hours: dtrData.saturdays_hours || 'As Required',
      };

      await apiClient
        .post(`${ENDPOINTS.EMPLOYEE_DTR}${encodedTeacherId}/`, payload)
        .catch((err: any) => {
          const status = err?.response?.status;
          if (status === 404 || status === 405) {
            return apiClient.post(ENDPOINTS.EMPLOYEE_DTR, payload);
          }
          throw err;
        });

      if (!isMounted.current) return;
      showNotice(
        action === 'APPROVE_DEPT_HEAD' ? 'Approved' : 'Submitted',
        action === 'APPROVE_DEPT_HEAD'
          ? 'Daily Time Record approved and verified.'
          : 'Your Daily Time Record has been sent to your Department Head.'
      );
      await loadReportData();
    } catch (err: unknown) {
      if (!isMounted.current) return;
      showNotice('Error', getFriendlyErrorMessage(err, 'Could not update Daily Time Record.'));
    } finally {
      if (isMounted.current) setSubmittingDtr(false);
    }
  };

  const buildOfficialExportBody = (
    exportFormat: CanonicalExportFormat | 'html',
    actionMode: 'PRINT' | 'EXPORT'
  ) => {
    const monthName = FULL_MONTHS[selectedMonth - 1] || 'October';
    return {
      report_type: selectedTab,
      section_id: selectedTab === 'SF4' || selectedTab === 'DTR' ? undefined : selectedSectionId || undefined,
      teacher_id:
        selectedTab === 'DTR' && allowDtrSwitcher && selectedDtrTeacherId
          ? selectedDtrTeacherId
          : undefined,
      month: selectedTab === 'DTR' ? selectedMonth : monthName,
      year: selectedYear,
      export_format: exportFormat,
      action_mode: actionMode,
    };
  };

  const isDtrLockedForExport = selectedTab === 'DTR' && !dtrData?.dept_head_approved;

  const buildNativeReportSummary = (): string => {
    const monthName = FULL_MONTHS[selectedMonth - 1] || '';
    if (selectedTab === 'SCHEDULE') {
      const blocks = Array.isArray(scheduleData?.teacher_schedules)
        ? scheduleData.teacher_schedules
        : [];
      const lines: string[] = [
        `AttendSure Official Class Schedule (${scheduleData?.school?.school_name || 'School'})`,
        `School Year: ${scheduleData?.school?.school_year || 'Current'}`,
        '',
      ];
      blocks.forEach((ts: any) => {
        lines.push(`${ts.teacher_name} (${ts.employee_id}) — ${ts.total_weekly_hours} hrs/wk`);
        (ts.periods || []).forEach((p: any) => {
          lines.push(
            `• ${p.time_range} (${p.day_label}) | ${p.subject_code} | ${p.section_label} | ${p.room_name}`
          );
        });
        lines.push('');
      });
      return lines.join('\n');
    }
    if (selectedTab === 'CLASS_LIST') {
      const lists = Array.isArray(classListData?.class_lists) ? classListData.class_lists : [];
      const lines: string[] = [
        `AttendSure Official Class Lists (${classListData?.school?.school_name || 'School'})`,
        '',
      ];
      lists.forEach((cl: any) => {
        lines.push(`${cl.section_label} — Adviser: ${cl.adviser_name} (${cl.total_count} students)`);
        (cl.students || []).forEach((st: any, idx: number) => {
          lines.push(`${idx + 1}. ${st.full_name} (LRN: ${st.lrn}) [${st.sex}]`);
        });
        lines.push('');
      });
      return lines.join('\n');
    }
    if (selectedTab === 'DTR' && dtrData) {
      const lines: string[] = [
        `Civil Service Form No. 48 — Daily Time Record`,
        `Teacher: ${dtrData.teacher_name || '—'} (${dtrData.employee_id || '—'})`,
        `Period: ${dtrData.month || monthName} ${dtrData.year || selectedYear}`,
        `Status: ${dtrData.dept_head_approved ? 'APPROVED' : 'DRAFT'}`,
        '',
      ];
      (dtrData.rows || []).forEach((r: any) => {
        if (r.am_arrival || r.am_departure || r.pm_arrival || r.pm_departure) {
          lines.push(
            `Day ${r.day}: AM ${r.am_arrival || '—'}-${r.am_departure || '—'} | PM ${r.pm_arrival || '—'}-${r.pm_departure || '—'} | UT ${r.undertime_hours || 0}h ${r.undertime_minutes || 0}m`
          );
        }
      });
      if (dtrData.has_complete_totals) {
        lines.push(
          '',
          `TOTAL UNDERTIME: ${dtrData.total_undertime_hours ?? 0} hr(s) ${dtrData.total_undertime_minutes ?? 0} min(s)`
        );
      }
      return lines.join('\n');
    }
    if (selectedTab === 'SF1' && sf1Data) {
      const learners = sf1Data.learners || sf1Data.students || [];
      const lines: string[] = [
        `DepEd School Form 1 (SF1) — ${sf1Data.school_name || 'School'}`,
        `Grade & Section: ${sf1Data.grade_level || ''} - ${sf1Data.section_name || ''} | SY: ${sf1Data.school_year || sf1Data.academic_year || ''}`,
        `Total Enrolled: ${learners.length} (Male: ${sf1Data.total_male ?? 0}, Female: ${sf1Data.total_female ?? 0})`,
        '',
      ];
      learners.forEach((st: any, idx: number) => {
        lines.push(`${idx + 1}. ${st.name} | LRN: ${st.lrn} | ${st.sex} | ${st.remarks || ''}`);
      });
      return lines.join('\n');
    }
    if (selectedTab === 'SF2' && sf2Data) {
      const all = [...(sf2Data.males || []), ...(sf2Data.females || []), ...(sf2Data.learners || [])];
      const lines: string[] = [
        `DepEd School Form 2 (SF2) — ${sf2Data.school_name || 'School'}`,
        `Section: ${sf2Data.grade_level || ''} - ${sf2Data.section_name || ''} | ${sf2Data.month || monthName} ${sf2Data.year || selectedYear}`,
        '',
      ];
      all.forEach((st: any, idx: number) => {
        lines.push(
          `${idx + 1}. ${st.name} (LRN: ${st.lrn}) | Absent: ${st.total_absent ?? 0} | Tardy: ${st.total_tardy ?? 0}`
        );
      });
      return lines.join('\n');
    }
    if (selectedTab === 'SF4' && sf4Data) {
      const lines: string[] = [
        `DepEd School Form 4 (SF4) — ${sf4Data.school_name || 'School'}`,
        `Period: ${sf4Data.month || monthName} ${sf4Data.year || selectedYear}`,
        '',
      ];
      (sf4Data.grade_groups || []).forEach((g: any) => {
        lines.push(`${g.grade_level}: ${(g.sections || []).length} section(s)`);
        (g.sections || []).forEach((s: any) => {
          lines.push(
            `• ${s.section_name} (${s.adviser_name || '—'}): Reg=${s.registered_end?.total ?? 0}, ADA=${s.daily_average?.total ?? 0}, %=${s.attendance_percentage?.total ?? 0}%`
          );
        });
      });
      return lines.join('\n');
    }
    return `AttendSure ${selectedTab} Official Report (${monthName} ${selectedYear})`;
  };

  const validateReportSelection = (): boolean => {
    if (isDtrLockedForExport) {
      showNotice(
        'DTR Approval Required',
        'A Department Head, Principal, or Admin must approve this Daily Time Record before printing or exporting.'
      );
      return false;
    }
    if ((selectedTab === 'SF1' || selectedTab === 'SF2') && !selectedSectionId) {
      showNotice('Required', 'Please select a class section first.');
      return false;
    }
    if (isPrintPackTab(selectedTab) && packScope === 'SELECTED' && !hasPackSelection(selectedTab)) {
      showNotice('Selection Needed', 'Select at least one section or teacher, or switch to All.');
      return false;
    }
    return true;
  };

  const handlePrint = async () => {
    if (!validateReportSelection()) return;

    setExportingFormat('print');
    try {
      if (isPrintPackTab(selectedTab)) {
        if (Platform.OS === 'web') {
          const res = await apiClient.post(
            ENDPOINTS.REPORT_PRINT_PACK,
            buildPrintPackBody(selectedTab, 'html', 'PRINT')
          );
          const html = typeof res.data === 'string' ? res.data : res.data?.html || '';
          if (html) {
            printMobileHtml(applyMobilePageSetupToHtml(html, pageSetup));
          }
        } else {
          const docTitle = `AttendSure_${selectedTab.toLowerCase()}_${packScope.toLowerCase()}`;
          await downloadMobileAuthenticatedExport({
            method: 'POST',
            endpoint: ENDPOINTS.REPORT_PRINT_PACK,
            format: 'pdf',
            baseFilename: docTitle,
            data: buildPrintPackBody(selectedTab, 'pdf', 'EXPORT', true),
          });
        }
        return;
      }

      const monthName = FULL_MONTHS[selectedMonth - 1] || '';

      if (Platform.OS === 'web') {
        const res = await apiClient.post(
          ENDPOINTS.REPORT_EXPORT,
          buildOfficialExportBody('html', 'PRINT')
        );
        const html = typeof res.data === 'string' ? res.data : res.data?.html || '';
        if (html) {
          printMobileHtml(applyMobilePageSetupToHtml(html, pageSetup));
        }
      } else {
        await downloadMobileAuthenticatedExport({
          method: 'POST',
          endpoint: ENDPOINTS.REPORT_EXPORT,
          format: 'pdf',
          baseFilename: `AttendSure_${selectedTab}_${monthName || 'Report'}_${selectedYear}`,
          data: buildOfficialExportBody('pdf', 'EXPORT'),
        });
      }
    } catch (err: unknown) {
      if (!isMounted.current) return;
      showNotice('Notice', getFriendlyErrorMessage(err, 'Could not prepare this document for printing.'));
    } finally {
      if (isMounted.current) setExportingFormat(null);
    }
  };

  const handleExportReport = async (format: CanonicalExportFormat) => {
    if (!validateReportSelection()) return;

    setExportingFormat(format);
    try {
      const monthName = FULL_MONTHS[selectedMonth - 1] || '';
      if (isPrintPackTab(selectedTab)) {
        const docTitle = `AttendSure_${selectedTab.toLowerCase()}_${packScope.toLowerCase()}`;
        await downloadMobileAuthenticatedExport({
          method: 'POST',
          endpoint: ENDPOINTS.REPORT_PRINT_PACK,
          format,
          baseFilename: docTitle,
          data: buildPrintPackBody(selectedTab, format, 'EXPORT', true),
          nativeSummaryBuilder: buildNativeReportSummary,
        });
        return;
      }

      const baseName = `AttendSure_${selectedTab}_${monthName || 'Report'}_${selectedYear}`;
      await downloadMobileAuthenticatedExport({
        method: 'POST',
        endpoint: ENDPOINTS.REPORT_EXPORT,
        format,
        baseFilename: baseName,
        data: buildOfficialExportBody(format, 'EXPORT'),
        nativeSummaryBuilder: buildNativeReportSummary,
      });
    } catch (err: unknown) {
      if (!isMounted.current) return;
      showNotice('Notice', getFriendlyErrorMessage(err, 'Could not export this report right now.'));
    } finally {
      if (isMounted.current) setExportingFormat(null);
    }
  };

  const cleanSearch = cleanText(searchQuery, 80).toLowerCase();

  const filteredSf1 = useMemo(() => {
    const raw = sf1Data?.learners || sf1Data?.students || [];
    if (!cleanSearch) return raw;
    return raw.filter(
      (st: any) =>
        String(st.name || '').toLowerCase().includes(cleanSearch) ||
        String(st.lrn || '').toLowerCase().includes(cleanSearch)
    );
  }, [sf1Data, cleanSearch]);

  const filteredSf2 = useMemo(() => {
    if (!sf2Data) return [];
    const raw = [
      ...(Array.isArray(sf2Data.males) ? sf2Data.males : []),
      ...(Array.isArray(sf2Data.females) ? sf2Data.females : []),
      ...(Array.isArray(sf2Data.learners) ? sf2Data.learners : []),
    ];
    const seen = new Set();
    const unique = raw.filter((i) => {
      const k = i.id || i.lrn || i.name;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (!cleanSearch) return unique;
    return unique.filter(
      (st: any) =>
        String(st.name || '').toLowerCase().includes(cleanSearch) ||
        String(st.lrn || '').toLowerCase().includes(cleanSearch)
    );
  }, [sf2Data, cleanSearch]);

  const filteredSf4 = useMemo(() => {
    const groups = sf4Data?.grade_groups || [];
    if (!cleanSearch) return groups;
    return groups.filter((g: any) =>
      String(g.grade_level || '').toLowerCase().includes(cleanSearch)
    );
  }, [sf4Data, cleanSearch]);

  const renderActionButtons = () => (
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <TouchableOpacity
        style={[styles.btnSec, embedded && { flex: 1 }]}
        onPress={() => setShowPageSetup(true)}
        activeOpacity={0.8}
      >
        <Ionicons name="options-outline" size={15} color={palette.primary} />
        <Text style={styles.btnSecText} numberOfLines={1}>
          Page Setup
        </Text>
      </TouchableOpacity>

      <MobileExportBar
        onPrint={() => void handlePrint()}
        onExport={(fmt) => void handleExportReport(fmt)}
        loadingFormat={exportingFormat}
        disabled={loading || isDtrLockedForExport}
        exportLabel={isDtrLockedForExport ? 'Locked' : 'Export'}
        printLabel={isDtrLockedForExport ? 'Locked' : 'Print'}
      />

      <ReportPageSetupModal
        visible={showPageSetup}
        pageSetup={pageSetup}
        onChange={setPageSetup}
        onClose={() => setShowPageSetup(false)}
      />
    </View>
  );

  const content = (
    <>
      {!embedded ? (
        <View style={styles.topHeader}>
          <View style={styles.standaloneTitleRow}>
            {navigation.canGoBack() && (
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => navigation.goBack()}
                accessibilityLabel="Go back"
              >
                <Ionicons name="arrow-back" size={19} color={palette.textPrimary} />
              </TouchableOpacity>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.screenTitle}>School Reports</Text>
              <Text style={styles.screenSub}>Print &amp; Export Records</Text>
            </View>
          </View>
          {renderActionButtons()}
        </View>
      ) : (
        <View style={styles.embeddedActionBar}>
          <Text style={styles.embeddedHint}>Select a form to view, print, or share</Text>
          {renderActionButtons()}
        </View>
      )}

      {/* Role-Filtered Tab Switcher */}
      <View style={styles.tabBarContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.tabScrollWrap}
          contentContainerStyle={styles.tabRow}
        >
          {availableTabs.map((tab) => {
            const active = selectedTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabBtn, active && styles.tabBtnActive]}
                onPress={() => {
                  setSelectedTab(tab.key);
                  setSearchQuery('');
                }}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={tab.icon}
                  size={14}
                  color={active ? palette.onPrimary : palette.textSecondary}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.tabBtnText, active && styles.tabBtnTextActive]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <ScrollView
        style={styles.bodyScroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[palette.primary]}
            tintColor={palette.primary}
          />
        }
      >
        {isPrintPackTab(selectedTab) && (
          <ReportPackScopeFilter
            selectedTab={selectedTab}
            isAdmin={isAdmin}
            packScope={packScope}
            onChangeScope={setPackScope}
            sections={sections}
            pickedSectionIds={pickedSectionIds}
            onToggleSection={(sectionId) =>
              setPickedSectionIds((prev) =>
                prev.includes(sectionId)
                  ? prev.filter((id) => id !== sectionId)
                  : [...prev, sectionId]
              )
            }
            teachersList={teachersList}
            pickedTeacherIds={pickedTeacherIds}
            onToggleTeacher={(teacherId) =>
              setPickedTeacherIds((prev) =>
                prev.includes(teacherId)
                  ? prev.filter((id) => id !== teacherId)
                  : [...prev, teacherId]
              )
            }
          />
        )}

        {(selectedTab === 'DTR' || selectedTab === 'SF2' || selectedTab === 'SF4') && (
          <View style={{ gap: 8 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                backgroundColor: palette.surface,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: palette.border,
                paddingHorizontal: 10,
                paddingVertical: 6,
              }}
            >
              <TouchableOpacity
                onPress={() => setSelectedYear((y) => Math.max(2020, y - 1))}
                style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                accessibilityLabel="Previous Year"
              >
                <Ionicons name="chevron-back" size={18} color={palette.primary} />
              </TouchableOpacity>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '800',
                  color: palette.textPrimary,
                }}
              >
                Calendar Year: {selectedYear}
              </Text>
              <TouchableOpacity
                onPress={() => setSelectedYear((y) => Math.min(manilaNow.year + 2, y + 1))}
                style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                accessibilityLabel="Next Year"
              >
                <Ionicons name="chevron-forward" size={18} color={palette.primary} />
              </TouchableOpacity>
            </View>
            <ScrollView
              ref={monthScrollRef}
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              style={styles.monthStrip}
              contentContainerStyle={styles.monthStripContent}
            >
              {SHORT_MONTHS.map((mName, idx) => {
                const mNum = idx + 1;
                const active = selectedMonth === mNum;
                return (
                  <TouchableOpacity
                    key={mName}
                    style={[styles.monthChip, active && styles.monthChipActive]}
                    onPress={() => setSelectedMonth(mNum)}
                  >
                    <Text style={[styles.monthChipText, active && styles.monthChipTextActive]}>
                      {mName} {selectedYear}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {(selectedTab === 'SF1' || selectedTab === 'SF2') && (
          <View style={styles.card}>
            <Text style={styles.sectionHeaderTitle}>CLASS SECTION</Text>
            {sections.length === 0 ? (
              <Text style={styles.emptyText}>No assigned sections found.</Text>
            ) : (
              <ChipRow<number>
                options={sections.map((sec) => ({
                  key: sec.section_id,
                  label: sec.section_name,
                }))}
                selected={selectedSectionId ?? -1}
                onSelect={setSelectedSectionId}
              />
            )}
          </View>
        )}

        {selectedTab !== 'DTR' && (
          <View style={styles.searchBox}>
            <Ionicons name="search-outline" size={16} color={palette.textMuted} />
            <TextInput
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={
                selectedTab === 'SF4' ? 'Filter grade level...' : 'Search student name or LRN...'
              }
              placeholderTextColor={palette.textMuted}
              maxLength={80}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Ionicons name="close-circle" size={16} color={palette.textMuted} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {selectedTab === 'DTR' && allowDtrSwitcher && teachersList.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.sectionHeaderTitle}>INSPECT TEACHER DTR</Text>
            <ScrollView
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              style={styles.monthStrip}
              contentContainerStyle={styles.monthStripContent}
            >
              <TouchableOpacity
                style={[styles.monthChip, selectedDtrTeacherId === null && styles.monthChipActive]}
                onPress={() => setSelectedDtrTeacherId(null)}
              >
                <Text
                  style={[
                    styles.monthChipText,
                    selectedDtrTeacherId === null && styles.monthChipTextActive,
                  ]}
                >
                  My DTR
                </Text>
              </TouchableOpacity>
              {teachersList.map((t) => {
                const active = selectedDtrTeacherId === t.id;
                return (
                  <TouchableOpacity
                    key={t.id}
                    style={[styles.monthChip, active && styles.monthChipActive]}
                    onPress={() => setSelectedDtrTeacherId(t.id)}
                  >
                    <Text style={[styles.monthChipText, active && styles.monthChipTextActive]}>
                      {t.full_name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}

        {reportError && !loading && (
          <View style={styles.errorBanner}>
            <Ionicons name="alert-circle-outline" size={18} color={palette.danger} />
            <Text style={styles.errorBannerText}>{reportError}</Text>
            <TouchableOpacity style={styles.retryPillBtn} onPress={() => void loadReportData()}>
              <Text style={styles.retryPillText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {loading ? (
          <View style={styles.card}>
            <ActivityIndicator size="small" color={palette.primary} style={{ marginVertical: 24 }} />
            <Text style={styles.loadingText}>
              Loading {selectedTab.replace('_', ' ')} records...
            </Text>
          </View>
        ) : selectedTab === 'SCHEDULE' ? (
          <ReportSchedulePreview
            packScope={packScope}
            isAdmin={isAdmin}
            pickedSectionIds={pickedSectionIds}
            pickedTeacherIds={pickedTeacherIds}
            scheduleData={scheduleData}
            cleanSearch={cleanSearch}
          />
        ) : selectedTab === 'CLASS_LIST' ? (
          <ReportClassListPreview
            packScope={packScope}
            pickedSectionIds={pickedSectionIds}
            classListData={classListData}
            cleanSearch={cleanSearch}
          />
        ) : selectedTab === 'QR_ID_CARDS' ||
          selectedTab === 'TEACHER_DIRECTORY' ||
          selectedTab === 'COMPLETE_TEACHER_PACKET' ? (
          <View style={styles.card}>
            <Text style={styles.sectionHeaderTitle}>
              {selectedTab === 'QR_ID_CARDS'
                ? 'STUDENT QR ID CARDS PACK'
                : selectedTab === 'TEACHER_DIRECTORY'
                  ? 'SCHOOL TEACHERS DIRECTORY PACK'
                  : 'COMPLETE TEACHER SCHEDULE & CLASS LIST PACKET'}
            </Text>
            <Text style={styles.emptyText}>
              {selectedTab === 'QR_ID_CARDS'
                ? `Ready to export ${packSummaryData?.summary?.total_cards ?? 0} official signed Student QR ID card(s) across ${packSummaryData?.summary?.total_sections ?? 0} section(s). Use Print or Export above to save as .pdf, .xls, .csv, .doc, or .json.`
                : selectedTab === 'TEACHER_DIRECTORY'
                  ? `Ready to export ${packSummaryData?.summary?.total_teachers ?? 0} teacher & staff record(s) (${packSummaryData?.summary?.teaching_staff ?? 0} teaching, ${packSummaryData?.summary?.bound_phones ?? 0} bound phone(s)). Use Print or Export above.`
                  : `Ready to export ${packSummaryData?.summary?.total_packets ?? 0} complete teacher packet(s) (${packSummaryData?.summary?.total_periods ?? 0} class periods, ${packSummaryData?.summary?.total_sections ?? 0} sections, ${packSummaryData?.summary?.total_students ?? 0} students). Use Print or Export above.`}
            </Text>
          </View>
        ) : selectedTab === 'DTR' ? (
          <>
            {dtrData?.can_approve_dept &&
              !dtrData.dept_head_approved &&
              (Boolean(user?.is_superuser) ||
                user?.teacher_id == null ||
                Number(dtrData.teacher_id) !== Number(user.teacher_id)) && (
                <TouchableOpacity
                  style={[styles.approveDtrBtn, submittingDtr && { opacity: 0.65 }]}
                  disabled={submittingDtr}
                  onPress={() => void handleSubmitDtr('APPROVE_DEPT_HEAD')}
                >
                  <Ionicons name="shield-checkmark-outline" size={16} color={palette.onPrimary} />
                  <Text style={styles.btnPriText}>Approve DTR (Dept Head / Principal)</Text>
                </TouchableOpacity>
              )}
            <DTRReportView
              data={dtrData}
              selectedMonth={selectedMonth}
              selectedYear={selectedYear}
              onMonthChange={(m, y) => {
                setSelectedMonth(m);
                setSelectedYear(y);
              }}
              submitting={submittingDtr}
              onSubmit={() => void handleSubmitDtr('SUBMIT_DTR')}
              onRefreshNeeded={() => void loadReportData()}
            />
          </>
        ) : selectedTab === 'SF1' ? (
          <SF1ReportView data={sf1Data} learners={filteredSf1} />
        ) : selectedTab === 'SF2' ? (
          <SF2ReportView data={sf2Data} learners={filteredSf2} />
        ) : selectedTab === 'SF4' ? (
          <SF4ReportView data={sf4Data} gradeGroups={filteredSf4} />
        ) : null}
      </ScrollView>
    </>
  );

  if (embedded) {
    return <View style={styles.container}>{content}</View>;
  }

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      {content}
    </SafeAreaView>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    topHeader: {
      flexShrink: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: palette.surface,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
      gap: 10,
    },
    standaloneTitleRow: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 10 },
    backBtn: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    embeddedActionBar: {
      flexShrink: 0,
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: palette.surface,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
      gap: 8,
    },
    embeddedHint: { fontSize: fonts.xs, color: palette.textSecondary, fontWeight: fonts.weight.semibold },
    screenTitle: { fontSize: fonts.lg, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    screenSub: { fontSize: fonts.xs, color: palette.textSecondary, marginTop: 1 },
    btnPri: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: palette.buttonBg,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 8,
      gap: 5,
      minHeight: 36,
      minWidth: 74,
      justifyContent: 'center',
    },
    btnPriText: { color: palette.onPrimary, fontSize: fonts.xs, fontWeight: fonts.weight.extrabold },
    btnSec: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: palette.primarySoft,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 5,
      minHeight: 36,
      minWidth: 70,
      justifyContent: 'center',
    },
    btnSecText: { color: palette.primary, fontSize: fonts.xs, fontWeight: fonts.weight.extrabold },
    tabBarContainer: {
      flexGrow: 0,
      flexShrink: 0,
      width: '100%',
      backgroundColor: palette.surface,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    tabScrollWrap: { flexGrow: 0, flexShrink: 0 },
    tabRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 10,
      gap: 8,
    },
    tabBtn: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: 38,
      paddingVertical: 8,
      paddingHorizontal: 13,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 6,
    },
    tabBtnActive: { backgroundColor: palette.buttonBg, borderColor: palette.buttonBg },
    tabBtnText: {
      fontSize: fonts.xs,
      lineHeight: 16,
      fontWeight: fonts.weight.extrabold,
      color: palette.textSecondary,
      includeFontPadding: false,
      textAlignVertical: 'center',
    },
    tabBtnTextActive: { color: palette.onPrimary },
    bodyScroll: { flex: 1 },
    scrollContent: { padding: 14, paddingBottom: 140, gap: 10 },
    monthStrip: { flexGrow: 0, flexShrink: 0, marginBottom: 2 },
    monthStripContent: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2 },
    monthChip: {
      minHeight: 34,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: 9,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      marginRight: 6,
    },
    monthChipActive: { backgroundColor: palette.buttonBg, borderColor: palette.buttonBg },
    monthChipText: {
      fontSize: fonts.xs,
      lineHeight: 16,
      fontWeight: fonts.weight.bold,
      color: palette.textSecondary,
      includeFontPadding: false,
      textAlignVertical: 'center',
    },
    monthChipTextActive: { color: palette.onPrimary },
    card: {
      backgroundColor: palette.surface,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: palette.border,
    },
    sectionHeaderTitle: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
      letterSpacing: 0.4,
      marginBottom: 8,
    },
    searchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: palette.surface,
      borderRadius: 10,
      paddingHorizontal: 12,
      height: 42,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      gap: 8,
    },
    searchInput: { flex: 1, fontSize: fonts.sm, color: palette.textPrimary },
    loadingText: { fontSize: fonts.xs, color: palette.textSecondary, textAlign: 'center' },
    emptyText: { fontSize: fonts.xs, color: palette.textMuted, textAlign: 'center', paddingVertical: 8 },
    errorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.dangerLight,
      borderWidth: 1,
      borderColor: palette.danger,
    },
    errorBannerText: {
      flex: 1,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.danger,
    },
    retryPillBtn: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: palette.buttonBg,
    },
    retryPillText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    approveDtrBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 40,
      borderRadius: 10,
      backgroundColor: palette.success,
    },
  });

export default ReportsScreen;
