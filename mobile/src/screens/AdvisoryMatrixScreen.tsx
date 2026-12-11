// AttendSure Mobile - Advisory Matrix Screen
// File: D:\AttendSure\mobile\src\screens\AdvisoryMatrixScreen.tsx

/**
 * AttendSure Mobile - Class List & Attendance Monitor
 * File: mobile/src/screens/AdvisoryMatrixScreen.tsx
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  DeviceEventEmitter,
  Platform,
  Share,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useThemeMode } from '../context/ThemeContext';
import { getServerBaseUrl } from '../services/configService';
import {
  cleanText,
  getFriendlyErrorMessage,
} from '../constants/theme';
import { confirmAction, getInitials, isCanceledError, resolveMediaUrl, showNotice } from '../utils/helpers';
import { getManilaDateString, getManilaParts, getServerNowMs } from '../utils/formatters';
import ChipRow from '../components/common/ChipRow';
import MobileExportBar from '../components/common/MobileExportBar';
import {
  downloadMobileAuthenticatedExport,
  printMobileHtml,
  type CanonicalExportFormat,
} from '../utils/mobileExport';

const CLASS_LIST_CACHE_KEY = 'attendsure_cached_advisory_class_list_v2';

interface AvailableSectionOption {
  id: number;
  name: string;
  grade_level?: string;
  is_adviser?: boolean;
}

interface SchedulePeriodOption {
  schedule_id: number;
  subject_code: string;
  subject_name?: string;
  teacher_name?: string;
  time_window?: string;
}

interface SubjectStatus {
  schedule_id: number;
  subject_code: string;
  status: 'PRESENT' | 'LATE' | 'EXCUSED' | 'ABSENT' | 'CUTTING' | 'UNVERIFIED' | 'UNSCANNED';
  time: string;
}

interface AdviseeRow {
  number: number;
  student_id: number;
  student_name: string;
  lrn: string;
  photo_url?: string | null;
  campus_status?: string;
  presence_state?: 'IN' | 'OUT' | 'NONE';
  attended_count: number;
  cutting_count: number;
  total_subjects: number;
  compliance_rate: number;
  subjects: SubjectStatus[];
}

interface CachedClassListPayload {
  date?: string;
  has_advisory_class: boolean;
  section_id?: number | null;
  section_name: string;
  grade_level: string;
  available_sections?: AvailableSectionOption[];
  schedules?: SchedulePeriodOption[];
  matrix: AdviseeRow[];
}

const formatIsoDateOffset = (daysDelta: number): string => {
  return getManilaDateString(new Date(getServerNowMs() + daysDelta * 86_400_000));
};

const getPreviousSchoolDayIso = (): string => {
  const baseMs = getServerNowMs();
  for (let offset = -1; offset >= -7; offset -= 1) {
    const candidate = new Date(baseMs + offset * 86_400_000);
    const dow = getManilaParts(candidate).dayOfWeek; // 0=Sun, 6=Sat
    if (dow !== 0 && dow !== 6) {
      return getManilaDateString(candidate);
    }
  }
  return formatIsoDateOffset(-1);
};

export const AdvisoryMatrixScreen: React.FC = () => {
  const { palette, ui, fonts } = useThemeMode();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'CUTTING'>('ALL');
  const [dateMode, setDateMode] = useState<'TODAY' | 'PREVIOUS'>('TODAY');
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);
  const [availableSections, setAvailableSections] = useState<AvailableSectionOption[]>([]);
  const [schedules, setSchedules] = useState<SchedulePeriodOption[]>([]);
  const [selectedPeriodId, setSelectedPeriodId] = useState<number | null>(null);
  const [markingAbsent, setMarkingAbsent] = useState(false);
  const [hasAdvisoryClass, setHasAdvisoryClass] = useState(false);
  const [sectionName, setSectionName] = useState('');
  const [gradeLevel, setGradeLevel] = useState('');
  const [activeDateStr, setActiveDateStr] = useState<string>(() => formatIsoDateOffset(0));
  const [matrix, setMatrix] = useState<AdviseeRow[]>([]);
  const [serverBase, setServerBase] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const selectedSectionIdRef = useRef<number | null>(null);
  selectedSectionIdRef.current = selectedSectionId;

  const previousSchoolDayStr = useMemo(() => getPreviousSchoolDayIso(), [dateMode]);

  const targetDateStr = useMemo(
    () => (dateMode === 'PREVIOUS' ? previousSchoolDayStr : formatIsoDateOffset(0)),
    [dateMode, previousSchoolDayStr]
  );

  const fetchClassListData = useCallback(
    async (
      fromCacheFirst = false,
      sectionOverride?: number | null,
      dateOverride?: string
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const reqSectionId =
        sectionOverride !== undefined ? sectionOverride : selectedSectionIdRef.current;
      const reqDate = dateOverride || targetDateStr;

      if (fromCacheFirst && !reqSectionId && dateMode === 'TODAY') {
        try {
          const [cachedStr, base] = await Promise.all([
            AsyncStorage.getItem(CLASS_LIST_CACHE_KEY),
            getServerBaseUrl(),
          ]);
          if (isMountedRef.current && !controller.signal.aborted) {
            if (base) setServerBase(base);
            if (cachedStr) {
              const parsed: CachedClassListPayload = JSON.parse(cachedStr);
              setHasAdvisoryClass(Boolean(parsed.has_advisory_class));
              setSectionName(parsed.section_name || '');
              setGradeLevel(parsed.grade_level || '');
              if (parsed.section_id) {
                selectedSectionIdRef.current = parsed.section_id;
                setSelectedSectionId(parsed.section_id);
              }
              if (Array.isArray(parsed.available_sections)) {
                setAvailableSections(parsed.available_sections);
              }
              if (Array.isArray(parsed.schedules)) {
                setSchedules(parsed.schedules);
              }
              setMatrix(Array.isArray(parsed.matrix) ? parsed.matrix : []);
            }
          }
        } catch {}
      }

      try {
        const params: Record<string, string | number> = { date: reqDate };
        if (reqSectionId) params.section_id = reqSectionId;
        const res = await apiClient.get<CachedClassListPayload>(ENDPOINTS.ADVISER_MATRIX, {
          params,
          signal: controller.signal,
        });
        if (!isMountedRef.current || controller.signal.aborted) return;

        setErrorMsg(null);
        const avail = Array.isArray(res.data?.available_sections) ? res.data.available_sections : [];
        const scheds = Array.isArray(res.data?.schedules) ? res.data.schedules : [];
        setAvailableSections(avail);
        setSchedules(scheds);
        if (res.data?.date) setActiveDateStr(res.data.date);
        if (scheds.length > 0) {
          setSelectedPeriodId((prev) =>
            prev && scheds.some((s) => s.schedule_id === prev) ? prev : scheds[0].schedule_id
          );
        } else {
          setSelectedPeriodId(null);
        }

        if (res.data?.has_advisory_class) {
          const resolvedSectionId = res.data.section_id ?? reqSectionId ?? avail[0]?.id ?? null;
          const payload: CachedClassListPayload = {
            date: res.data.date || reqDate,
            has_advisory_class: true,
            section_id: resolvedSectionId,
            section_name: res.data.section_name || '',
            grade_level: res.data.grade_level || '',
            available_sections: avail,
            schedules: scheds,
            matrix: Array.isArray(res.data.matrix) ? res.data.matrix : [],
          };
          setHasAdvisoryClass(true);
          if (resolvedSectionId) {
            selectedSectionIdRef.current = resolvedSectionId;
            setSelectedSectionId(resolvedSectionId);
          }
          setSectionName(payload.section_name);
          setGradeLevel(payload.grade_level);
          setMatrix(payload.matrix);
          if (dateMode === 'TODAY') {
            AsyncStorage.setItem(CLASS_LIST_CACHE_KEY, JSON.stringify(payload)).catch(() => {});
          }
        } else {
          setHasAdvisoryClass(false);
          setMatrix([]);
        }
      } catch (err: unknown) {
        if (!isMountedRef.current || isCanceledError(err)) return;
        setErrorMsg(getFriendlyErrorMessage(err, 'Could not load your class list right now.'));
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [targetDateStr, dateMode]
  );

  const handleMarkUnscannedAbsent = () => {
    const activeSection = selectedSectionId || availableSections[0]?.id || null;
    if (!activeSection) {
      showNotice('No Section Selected', 'Select a class section before marking unscanned students absent.');
      return;
    }
    const chosenPeriod = schedules.find((s) => s.schedule_id === selectedPeriodId) || schedules[0];
    const targetLabel = chosenPeriod
      ? `${chosenPeriod.subject_code} (${activeDateStr})`
      : `${[gradeLevel, sectionName].filter(Boolean).join(' - ')} (${activeDateStr})`;

    confirmAction(
      'Mark Unscanned Absent',
      `Mark all unscanned students in ${targetLabel} as Absent? Students with an approved Exit Pass will be marked Excused automatically.`,
      'Mark Absent',
      async () => {
        setMarkingAbsent(true);
        try {
          const body: Record<string, string | number> = {
            section_id: activeSection,
            attendance_date: activeDateStr || targetDateStr,
          };
          if (chosenPeriod?.schedule_id) {
            body.schedule_id = chosenPeriod.schedule_id;
          }
          const res = await apiClient.post(ENDPOINTS.ATTENDANCE_MARK_UNSCANNED_ABSENT, body);
          const data = res.data || {};
          const summary =
            data.message ||
            `Marked ${Number(data.marked_absent_count ?? 0)} absent and ${Number(data.marked_excused_count ?? 0)} excused.`;
          showNotice('Attendance Updated', summary);
          DeviceEventEmitter.emit('attendsure:attendance-updated');
          await fetchClassListData(false, activeSection, activeDateStr || targetDateStr);
        } catch (err: unknown) {
          showNotice(
            'Could Not Update',
            getFriendlyErrorMessage(err, 'Could not mark unscanned students absent right now.')
          );
        } finally {
          if (isMountedRef.current) setMarkingAbsent(false);
        }
      },
      false
    );
  };

  useEffect(() => {
    isMountedRef.current = true;
    void fetchClassListData(true);
    const sub = DeviceEventEmitter.addListener('attendsure:attendance-updated', () => {
      if (isMountedRef.current) {
        void fetchClassListData(false);
      }
    });
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
      sub.remove();
    };
  }, [fetchClassListData]);

  const cleanSearch = cleanText(search, 80).toLowerCase();

  const filteredMatrix = useMemo(() => {
    return matrix.filter((row) => {
      const matchSearch =
        !cleanSearch ||
        String(row.student_name || '').toLowerCase().includes(cleanSearch) ||
        String(row.lrn || '').toLowerCase().includes(cleanSearch);
      if (!matchSearch) return false;
      return filterMode === 'CUTTING' ? row.cutting_count > 0 : true;
    });
  }, [matrix, cleanSearch, filterMode]);

  const cuttingTotal = useMemo(
    () => matrix.filter((m) => m.cutting_count > 0).length,
    [matrix]
  );

  const toggleStudentPick = (studentId: number) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const handleExportAdvisoryPack = async (
    packType: 'CLASS_LIST' | 'CLASS_SCHEDULE',
    mode: CanonicalExportFormat | 'print'
  ) => {
    setExportingKey(`${packType}:${mode}`);
    try {
      const useSelectedStudents = packType === 'CLASS_LIST' && selectedStudentIds.length > 0;
      const activeSectionId = selectedSectionId ?? availableSections[0]?.id ?? null;
      const useActiveSection = !useSelectedStudents && Boolean(activeSectionId);
      const selectedDate = activeDateStr || targetDateStr;

      const body: Record<string, unknown> = {
        pack_type: packType,
        scope: useSelectedStudents || useActiveSection ? 'SELECTED' : 'ALL',
        export_format: mode === 'print' ? (Platform.OS === 'web' ? 'html' : 'json') : mode,
        action_mode: mode === 'print' ? 'PRINT' : 'EXPORT',
        attendance_date: selectedDate,
      };
      if (mode === 'print' && Platform.OS === 'web') body.wrap_json = true;
      if (mode !== 'print') body.download = 1;
      if (useSelectedStudents) {
        body.student_ids = selectedStudentIds;
      } else if (useActiveSection && activeSectionId) {
        body.section_ids = [activeSectionId];
      }

      const buildNativeSummary = (rawData?: any): string => {
        if (packType === 'CLASS_LIST') {
          const lists = Array.isArray(rawData?.class_lists) ? rawData.class_lists : [];
          const lines: string[] = [
            `AttendSure Class List — ${[gradeLevel, sectionName].filter(Boolean).join(' - ')} (${selectedDate})`,
            '',
          ];
          if (lists.length > 0) {
            lists.forEach((cl: any) => {
              (cl.students || []).forEach((st: any, idx: number) => {
                lines.push(`${idx + 1}. ${st.full_name} (LRN: ${st.lrn}) [${st.today_status}]`);
              });
            });
          } else {
            const rows = useSelectedStudents
              ? matrix.filter((r) => selectedStudentIds.includes(r.student_id))
              : matrix;
            rows.forEach((r, idx) => {
              lines.push(`${idx + 1}. ${r.student_name} (LRN: ${r.lrn}) [${r.campus_status || 'ENROLLED'}]`);
            });
          }
          return lines.join('\n');
        }
        const periods = Array.isArray(rawData?.periods) ? rawData.periods : [];
        return [
          `AttendSure Class Schedule — ${[gradeLevel, sectionName].filter(Boolean).join(' - ')}`,
          '',
          ...periods.map(
            (p: any) =>
              `• ${p.time_range} (${p.day_label}) | ${p.subject_code} | ${p.section_label} | ${p.room_name}`
          ),
        ].join('\n');
      };

      if (mode === 'print') {
        const res = await apiClient.post(ENDPOINTS.REPORT_PRINT_PACK, body);
        if (Platform.OS === 'web') {
          const html = typeof res.data === 'string' ? res.data : res.data?.html || '';
          if (html) printMobileHtml(html);
        } else {
          await Share.share({
            title: `${packType}_${sectionName || 'Advisory'}_${selectedDate}`,
            message: buildNativeSummary(res.data),
          });
        }
        return;
      }

      await downloadMobileAuthenticatedExport({
        method: 'POST',
        endpoint: ENDPOINTS.REPORT_PRINT_PACK,
        format: mode,
        baseFilename: `AttendSure_${packType.toLowerCase()}_${sectionName || 'advisory'}_${selectedDate}`,
        data: body,
        nativeSummaryBuilder: buildNativeSummary,
      });
    } catch (err: unknown) {
      const msg = getFriendlyErrorMessage(err, 'Could not prepare this document right now.');
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        setErrorMsg(msg);
      } else {
        Alert.alert('Export Error', msg);
      }
    } finally {
      if (isMountedRef.current) setExportingKey(null);
    }
  };

  if (loading && matrix.length === 0) {
    return (
      <View style={[ui.screen, ui.centerBox]}>
        <ActivityIndicator size="small" color={palette.primary} />
        <Text style={[ui.subtitle, { marginTop: 8 }]}>Loading class list...</Text>
      </View>
    );
  }

  if (!hasAdvisoryClass) {
    return (
      <SafeAreaView style={[ui.screen, ui.centerBox]} edges={['top']}>
        <Ionicons name="information-circle-outline" size={44} color={palette.textMuted} />
        <Text style={[ui.title, { marginTop: 8 }]}>No Assigned Advisory Class</Text>
        <Text style={[ui.subtitle, { textAlign: 'center', marginTop: 4 }]}>
          {errorMsg || 'Your teacher account is not assigned as a Class Adviser yet.'}
        </Text>
        <TouchableOpacity
          style={[ui.buttonPrimary, { marginTop: 16, paddingHorizontal: 20 }]}
          onPress={() => {
            setLoading(true);
            void fetchClassListData(false);
          }}
        >
          <Ionicons name="refresh-outline" size={16} color={palette.onPrimary} />
          <Text style={ui.buttonPrimaryText}>Refresh</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={ui.screen} edges={['top']}>
      {/* Header */}
      <View
        style={{
          padding: 14,
          backgroundColor: palette.surface,
          borderBottomWidth: 1,
          borderBottomColor: palette.border,
        }}
      >
        <View style={[ui.rowBetween, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text style={ui.title}>Class List</Text>
            <Text style={ui.subtitle}>
              {[gradeLevel, sectionName].filter(Boolean).join(' - ')} • {matrix.length} Students
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <MobileExportBar
              compact
              onPrint={() => void handleExportAdvisoryPack('CLASS_SCHEDULE', 'print')}
              onExport={(fmt) => void handleExportAdvisoryPack('CLASS_SCHEDULE', fmt)}
              loadingFormat={
                exportingKey?.startsWith('CLASS_SCHEDULE:')
                  ? exportingKey.split(':')[1]
                  : null
              }
              disabled={exportingKey !== null}
              printLabel="Sched"
              exportLabel="Sched"
            />
            <MobileExportBar
              compact
              onPrint={() => void handleExportAdvisoryPack('CLASS_LIST', 'print')}
              onExport={(fmt) => void handleExportAdvisoryPack('CLASS_LIST', fmt)}
              loadingFormat={
                exportingKey?.startsWith('CLASS_LIST:')
                  ? exportingKey.split(':')[1]
                  : null
              }
              disabled={exportingKey !== null}
              printLabel="Print"
              exportLabel={
                selectedStudentIds.length > 0 ? `List (${selectedStudentIds.length})` : 'List'
              }
            />
          </View>
        </View>

        {/* Section Switcher (visible when leader or teacher handles multiple sections) */}
        {availableSections.length > 1 && (
          <View style={{ marginTop: 8 }}>
            <ChipRow<string>
              options={availableSections.map((sec) => ({
                key: String(sec.id),
                label: sec.grade_level ? `${sec.grade_level} - ${sec.name}` : sec.name,
              }))}
              selected={String(selectedSectionId ?? availableSections[0]?.id ?? '')}
              onSelect={(val) => {
                const nextId = Number(val);
                if (Number.isFinite(nextId) && nextId > 0) {
                  selectedSectionIdRef.current = nextId;
                  setSelectedSectionId(nextId);
                  setSelectedStudentIds([]);
                  void fetchClassListData(false, nextId, targetDateStr);
                }
              }}
            />
          </View>
        )}

        {/* Date Toggle & Mark Unscanned Absent Row */}
        <View style={[ui.rowBetween, { marginTop: 8, gap: 8, flexWrap: 'wrap' }]}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <TouchableOpacity
              onPress={() => setDateMode('TODAY')}
              style={[
                ui.badge,
                {
                  backgroundColor:
                    dateMode === 'TODAY' ? palette.primarySoft : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: dateMode === 'TODAY' ? palette.primary : palette.border,
                  paddingVertical: 5,
                  paddingHorizontal: 10,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  color: dateMode === 'TODAY' ? palette.primary : palette.textSecondary,
                }}
              >
                Today
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setDateMode('PREVIOUS')}
              style={[
                ui.badge,
                {
                  backgroundColor:
                    dateMode === 'PREVIOUS' ? palette.primarySoft : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: dateMode === 'PREVIOUS' ? palette.primary : palette.border,
                  paddingVertical: 5,
                  paddingHorizontal: 10,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  color: dateMode === 'PREVIOUS' ? palette.primary : palette.textSecondary,
                }}
              >
                Prev School Day ({previousSchoolDayStr})
              </Text>
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            onPress={handleMarkUnscannedAbsent}
            disabled={markingAbsent || matrix.length === 0}
            style={[
              ui.badge,
              {
                backgroundColor: palette.warningLight,
                borderWidth: 1,
                borderColor: palette.warning,
                paddingVertical: 5,
                paddingHorizontal: 10,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                opacity: markingAbsent || matrix.length === 0 ? 0.6 : 1,
              },
            ]}
          >
            {markingAbsent ? (
              <ActivityIndicator size="small" color={palette.warning} />
            ) : (
              <>
                <Ionicons name="checkmark-done-outline" size={13} color={palette.warning} />
                <Text
                  style={{
                    fontSize: fonts.size.xs,
                    fontWeight: fonts.weight.extrabold,
                    color: palette.warning,
                  }}
                >
                  Mark Unscanned Absent
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>

        {schedules.length > 1 && (
          <View style={{ marginTop: 6 }}>
            <ChipRow<string>
              options={schedules.map((sc) => ({
                key: String(sc.schedule_id),
                label: sc.time_window ? `${sc.subject_code} (${sc.time_window})` : sc.subject_code,
              }))}
              selected={String(selectedPeriodId ?? schedules[0]?.schedule_id ?? '')}
              onSelect={(val) => {
                const pid = Number(val);
                if (Number.isFinite(pid)) setSelectedPeriodId(pid);
              }}
            />
          </View>
        )}

        <View style={[ui.rowCenter, { marginTop: 10, flexWrap: 'wrap' }]}>
          <TouchableOpacity
            onPress={() => setFilterMode('ALL')}
            style={[
              ui.badge,
              {
                backgroundColor:
                  filterMode === 'ALL' ? palette.buttonBg : palette.surfaceSubtle,
                borderWidth: 1,
                borderColor: filterMode === 'ALL' ? palette.buttonBg : palette.border,
                paddingVertical: 6,
                paddingHorizontal: 12,
              },
            ]}
          >
            <Text
              style={{
                fontSize: fonts.size.xs,
                fontWeight: fonts.weight.bold,
                color: filterMode === 'ALL' ? palette.onPrimary : palette.textSecondary,
              }}
            >
              All ({matrix.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setFilterMode('CUTTING')}
            style={[
              ui.badge,
              {
                backgroundColor:
                  filterMode === 'CUTTING' ? palette.dangerBg : palette.surfaceSubtle,
                borderWidth: 1,
                borderColor: filterMode === 'CUTTING' ? palette.dangerBg : palette.border,
                paddingVertical: 6,
                paddingHorizontal: 12,
              },
            ]}
          >
            <Text
              style={{
                fontSize: fonts.size.xs,
                fontWeight: fonts.weight.bold,
                color: filterMode === 'CUTTING' ? palette.onPrimary : palette.textSecondary,
              }}
            >
              Cutting Class ({cuttingTotal})
            </Text>
          </TouchableOpacity>

          {selectedStudentIds.length > 0 && (
            <TouchableOpacity
              onPress={() => setSelectedStudentIds([])}
              style={[
                ui.badge,
                {
                  backgroundColor: palette.primarySoft,
                  borderWidth: 1,
                  borderColor: palette.primary,
                  paddingVertical: 6,
                  paddingHorizontal: 10,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  color: palette.primary,
                }}
              >
                {selectedStudentIds.length} Selected × Clear
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {errorMsg ? (
        <View
          style={{
            marginHorizontal: 12,
            marginTop: 10,
            padding: 10,
            borderRadius: 10,
            backgroundColor: palette.warningLight,
            borderWidth: 1,
            borderColor: palette.warning,
          }}
        >
          <Text style={{ fontSize: fonts.xs, color: palette.textPrimary, fontWeight: fonts.weight.semibold }}>
            {errorMsg}
          </Text>
        </View>
      ) : null}

      {/* Search Bar */}
      <View style={{ paddingHorizontal: 12, paddingTop: 10 }}>
        <View style={[ui.input, ui.rowCenter, { height: 42 }]}>
          <Ionicons name="search" size={16} color={palette.textMuted} />
          <TextInput
            style={{ flex: 1, fontSize: fonts.size.sm, color: palette.textPrimary }}
            placeholder="Search student name or LRN..."
            placeholderTextColor={palette.textMuted}
            value={search}
            onChangeText={setSearch}
            maxLength={80}
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={18} color={palette.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Class List */}
      <FlatList
        data={filteredMatrix}
        keyExtractor={(item) => String(item.student_id)}
        contentContainerStyle={{ padding: 12, paddingBottom: 115 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void fetchClassListData(false);
            }}
            colors={[palette.primary]}
            tintColor={palette.primary}
          />
        }
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 20 }}>
            <Ionicons name="people-outline" size={38} color={palette.textMuted} />
            <Text style={[ui.heading, { marginTop: 8, textAlign: 'center' }]}>
              No matching students
            </Text>
            <Text style={[ui.subtitle, { textAlign: 'center' }]}>
              {filterMode === 'CUTTING'
                ? 'No students are cutting class right now.'
                : 'Try clearing your search or pulling down to refresh.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isCutting = item.cutting_count > 0;
          const isPicked = selectedStudentIds.includes(item.student_id);
          const safePhoto = resolveMediaUrl(item.photo_url, serverBase);

          return (
            <View
              style={[
                ui.card,
                isPicked && { borderColor: palette.primary },
                isCutting && { borderColor: palette.danger },
              ]}
            >
              <View style={ui.rowBetween}>
                <View style={[ui.rowCenter, { flex: 1 }]}>
                  <TouchableOpacity
                    onPress={() => toggleStudentPick(item.student_id)}
                    accessibilityLabel={`Select ${item.student_name}`}
                    style={{ padding: 2 }}
                  >
                    <Ionicons
                      name={isPicked ? 'checkbox' : 'square-outline'}
                      size={20}
                      color={isPicked ? palette.primary : palette.textMuted}
                    />
                  </TouchableOpacity>

                  <View style={[ui.subtleBox, { paddingVertical: 3, paddingHorizontal: 7 }]}>
                    <Text
                      style={{
                        fontSize: fonts.size.xs,
                        fontWeight: fonts.weight.extrabold,
                        color: palette.textSecondary,
                      }}
                    >
                      {item.number}
                    </Text>
                  </View>

                  <View
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 19,
                      backgroundColor: palette.primarySoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    {safePhoto ? (
                      <Image source={{ uri: safePhoto }} style={{ width: 38, height: 38 }} contentFit="cover" />
                    ) : (
                      <Text
                        style={{
                          fontSize: fonts.size.sm,
                          fontWeight: fonts.weight.extrabold,
                          color: palette.primary,
                        }}
                      >
                        {getInitials(item.student_name)}
                      </Text>
                    )}
                  </View>

                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: fonts.size.md,
                        fontWeight: fonts.weight.extrabold,
                        color: palette.textPrimary,
                      }}
                      numberOfLines={1}
                    >
                      {item.student_name}
                    </Text>
                    <Text style={ui.subtitle}>LRN: {item.lrn}</Text>
                  </View>
                </View>

                <View style={{ alignItems: 'flex-end' }}>
                  <Text
                    style={{
                      fontSize: fonts.size.md,
                      fontWeight: fonts.weight.extrabold,
                      color: item.compliance_rate >= 80 ? palette.success : palette.danger,
                    }}
                  >
                    {item.attended_count}/{item.total_subjects}
                  </Text>
                  <Text style={ui.subtitle}>{item.compliance_rate}%</Text>
                </View>
              </View>

              {/* Subject Status Pills */}
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 6,
                  marginTop: 10,
                  paddingTop: 8,
                  borderTopWidth: 1,
                  borderTopColor: palette.border,
                }}
              >
                {(Array.isArray(item.subjects) ? item.subjects : []).map((sub) => {
                  const sColor =
                    sub.status === 'PRESENT'
                      ? palette.success
                      : sub.status === 'LATE'
                      ? palette.warning
                      : sub.status === 'EXCUSED'
                      ? palette.primary
                      : sub.status === 'CUTTING' || sub.status === 'ABSENT'
                      ? palette.danger
                      : palette.textMuted;
                  const sBg =
                    sub.status === 'PRESENT'
                      ? palette.successLight
                      : sub.status === 'LATE'
                      ? palette.warningLight
                      : sub.status === 'EXCUSED'
                      ? palette.primarySoft
                      : sub.status === 'CUTTING' || sub.status === 'ABSENT'
                      ? palette.dangerLight
                      : palette.surfaceSubtle;
                  return (
                    <View key={sub.schedule_id} style={[ui.badge, { backgroundColor: sBg }]}>
                      <Text
                        style={{
                          fontSize: fonts.size.xxs,
                          fontWeight: fonts.weight.extrabold,
                          color: sColor,
                        }}
                      >
                        {sub.subject_code}: {sub.status === 'UNSCANNED' ? '—' : sub.status}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
};

export default AdvisoryMatrixScreen;
