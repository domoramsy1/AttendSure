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
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  DeviceEventEmitter,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CachedImage } from '../components/common/CachedImage';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { isSchoolLeader } from '../utils/permissions';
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
  can_view_all_sections?: boolean;
  scope?: 'MY_ADVISORY' | 'ALL_SECTIONS';
  empty_message?: string;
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
  const { user } = useAuth();
  const { palette, ui, fonts } = useThemeMode();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'LIST' | 'MATRIX'>('LIST');
  const [filterMode, setFilterMode] = useState<'ALL' | 'CUTTING'>('ALL');
  const [dateMode, setDateMode] = useState<'TODAY' | 'PREVIOUS'>('TODAY');
  const [advisoryScope, setAdvisoryScope] = useState<'MY_ADVISORY' | 'ALL_SECTIONS'>('MY_ADVISORY');
  const [canViewAllSections, setCanViewAllSections] = useState<boolean>(() => isSchoolLeader(user));
  const [emptyMessage, setEmptyMessage] = useState<string>(
    'You are not assigned as a homeroom class adviser for any active section.'
  );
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
      dateOverride?: string,
      scopeOverride?: 'MY_ADVISORY' | 'ALL_SECTIONS'
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const reqSectionId =
        sectionOverride !== undefined ? sectionOverride : selectedSectionIdRef.current;
      const reqDate = dateOverride || targetDateStr;
      const reqScope = scopeOverride ?? advisoryScope;

      if (fromCacheFirst && !reqSectionId && dateMode === 'TODAY' && reqScope === 'MY_ADVISORY') {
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
        if (reqScope === 'ALL_SECTIONS') params.scope = 'all';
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
        if (typeof res.data?.can_view_all_sections === 'boolean') {
          setCanViewAllSections(res.data.can_view_all_sections);
        }
        if (typeof res.data?.empty_message === 'string' && res.data.empty_message.trim()) {
          setEmptyMessage(res.data.empty_message.trim());
        }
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
          if (dateMode === 'TODAY' && reqScope === 'MY_ADVISORY') {
            AsyncStorage.setItem(CLASS_LIST_CACHE_KEY, JSON.stringify(payload)).catch(() => {});
          }
        } else {
          setHasAdvisoryClass(false);
          selectedSectionIdRef.current = null;
          setSelectedSectionId(null);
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
    [targetDateStr, dateMode, advisoryScope]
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

      if (mode === 'print') {
        if (Platform.OS === 'web') {
          const res = await apiClient.post(ENDPOINTS.REPORT_PRINT_PACK, body);
          const html = typeof res.data === 'string' ? res.data : res.data?.html || '';
          if (html) printMobileHtml(html);
        } else {
          await downloadMobileAuthenticatedExport({
            method: 'POST',
            endpoint: ENDPOINTS.REPORT_PRINT_PACK,
            format: 'pdf',
            baseFilename: `AttendSure_${packType.toLowerCase()}_${sectionName || 'advisory'}_${selectedDate}`,
            data: { ...body, export_format: 'pdf', action_mode: 'EXPORT', download: 1 },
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
      <SafeAreaView style={[ui.screen, ui.centerBox, { paddingHorizontal: 24 }]} edges={['top']}>
        <Ionicons name="information-circle-outline" size={44} color={palette.textMuted} />
        <Text style={[ui.title, { marginTop: 8, textAlign: 'center' }]}>No Assigned Advisory Class</Text>
        <Text style={[ui.subtitle, { textAlign: 'center', marginTop: 6, lineHeight: 20 }]}>
          {errorMsg || emptyMessage}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
          {canViewAllSections && advisoryScope !== 'ALL_SECTIONS' && (
            <TouchableOpacity
              style={[ui.buttonPrimary, { paddingHorizontal: 18 }]}
              onPress={() => {
                setLoading(true);
                setAdvisoryScope('ALL_SECTIONS');
                void fetchClassListData(false, null, targetDateStr, 'ALL_SECTIONS');
              }}
            >
              <Ionicons name="layers-outline" size={16} color={palette.onPrimary} />
              <Text style={ui.buttonPrimaryText}>View All Sections</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[
              canViewAllSections && advisoryScope !== 'ALL_SECTIONS' ? ui.buttonSecondary : ui.buttonPrimary,
              { paddingHorizontal: 18 },
            ]}
            onPress={() => {
              setLoading(true);
              void fetchClassListData(false);
            }}
          >
            <Ionicons
              name="refresh-outline"
              size={16}
              color={
                canViewAllSections && advisoryScope !== 'ALL_SECTIONS'
                  ? palette.primary
                  : palette.onPrimary
              }
            />
            <Text
              style={
                canViewAllSections && advisoryScope !== 'ALL_SECTIONS'
                  ? ui.buttonSecondaryText
                  : ui.buttonPrimaryText
              }
            >
              Refresh
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={ui.screen} edges={['top']}>
      {/* Header */}
      <View
        style={{
          paddingHorizontal: 14,
          paddingVertical: 12,
          backgroundColor: palette.surface,
          borderBottomWidth: 1,
          borderBottomColor: palette.border,
          gap: 10,
        }}
      >
        <View style={{ width: '100%', gap: 2 }}>
          <View style={[ui.rowBetween, { gap: 8 }]}>
            <Text
              style={[ui.title, { flex: 1, lineHeight: 24 }]}
              numberOfLines={1}
            >
              Class List &amp; Matrix
            </Text>
            <View
              style={{
                flexDirection: 'row',
                backgroundColor: palette.surfaceSubtle,
                borderRadius: 10,
                padding: 2,
                borderWidth: 1,
                borderColor: palette.border,
              }}
            >
              <TouchableOpacity
                onPress={() => setViewMode('LIST')}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: viewMode === 'LIST' ? palette.primary : 'transparent',
                }}
              >
                <Text
                  style={{
                    fontSize: fonts.size.xs,
                    fontWeight: fonts.weight.extrabold,
                    color: viewMode === 'LIST' ? palette.onPrimary : palette.textSecondary,
                  }}
                >
                  Class List
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setViewMode('MATRIX')}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 8,
                  backgroundColor: viewMode === 'MATRIX' ? palette.primary : 'transparent',
                }}
              >
                <Text
                  style={{
                    fontSize: fonts.size.xs,
                    fontWeight: fonts.weight.extrabold,
                    color: viewMode === 'MATRIX' ? palette.onPrimary : palette.textSecondary,
                  }}
                >
                  Matrix
                </Text>
              </TouchableOpacity>
            </View>
          </View>
          <Text style={[ui.subtitle, { lineHeight: 18 }]}>
            {[gradeLevel, sectionName].filter(Boolean).join(' - ')} &bull; {matrix.length} Students
          </Text>
        </View>

        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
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
            printLabel="Print Sched"
            exportLabel="Schedule"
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
            printLabel="Print List"
            exportLabel={
              selectedStudentIds.length > 0 ? `List (${selectedStudentIds.length})` : 'Class List'
            }
          />
        </View>

        {canViewAllSections && (
          <View style={{ marginTop: 6 }}>
            <ChipRow<'MY_ADVISORY' | 'ALL_SECTIONS'>
              options={[
                { key: 'MY_ADVISORY', label: 'My Advisory' },
                { key: 'ALL_SECTIONS', label: 'All Sections' },
              ]}
              selected={advisoryScope}
              onSelect={(nextScope) => {
                setAdvisoryScope(nextScope);
                selectedSectionIdRef.current = null;
                setSelectedSectionId(null);
                setSelectedStudentIds([]);
                void fetchClassListData(false, null, targetDateStr, nextScope);
              }}
            />
          </View>
        )}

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

      {/* Class List OR Horizontally Scrollable Attendance Matrix */}
      {viewMode === 'MATRIX' ? (
        <ScrollView
          style={{ flex: 1 }}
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
        >
          {filteredMatrix.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 20 }}>
              <Ionicons name="grid-outline" size={38} color={palette.textMuted} />
              <Text style={[ui.heading, { marginTop: 8, textAlign: 'center' }]}>
                No matching students
              </Text>
              <Text style={[ui.subtitle, { textAlign: 'center' }]}>
                {filterMode === 'CUTTING'
                  ? 'No students are cutting class right now.'
                  : 'Try clearing your search or pulling down to refresh.'}
              </Text>
            </View>
          ) : (
            <View
              style={{
                backgroundColor: palette.surface,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: palette.border,
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  backgroundColor: palette.surfaceSubtle,
                  borderBottomWidth: 1,
                  borderBottomColor: palette.border,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text
                  style={{
                    fontSize: fonts.size.xs,
                    fontWeight: fonts.weight.extrabold,
                    color: palette.textSecondary,
                  }}
                >
                  ATTENDANCE MATRIX ({activeDateStr})
                </Text>
                <Text style={{ fontSize: fonts.size.xxs, color: palette.textMuted }}>
                  Swipe left/right &rarr;
                </Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator>
                <View>
                  {/* Matrix Table Header */}
                  <View
                    style={{
                      flexDirection: 'row',
                      backgroundColor: palette.primarySoft,
                      borderBottomWidth: 1,
                      borderBottomColor: palette.border,
                    }}
                  >
                    <View style={{ width: 38, paddingVertical: 10, paddingHorizontal: 6, justifyContent: 'center' }}>
                      <Text style={{ fontSize: fonts.size.xs, fontWeight: fonts.weight.extrabold, color: palette.primary }}>
                        #
                      </Text>
                    </View>
                    <View style={{ width: 175, paddingVertical: 10, paddingHorizontal: 8, justifyContent: 'center' }}>
                      <Text style={{ fontSize: fonts.size.xs, fontWeight: fonts.weight.extrabold, color: palette.primary }}>
                        Student Name &amp; LRN
                      </Text>
                    </View>
                    <View style={{ width: 72, paddingVertical: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ fontSize: fonts.size.xs, fontWeight: fonts.weight.extrabold, color: palette.primary }}>
                        Rate
                      </Text>
                    </View>
                    {(schedules.length > 0
                      ? schedules
                      : (filteredMatrix[0]?.subjects || []).map((s) => ({
                          schedule_id: s.schedule_id,
                          subject_code: s.subject_code,
                        }))
                    ).map((col) => (
                      <View
                        key={col.schedule_id}
                        style={{
                          width: 96,
                          paddingVertical: 10,
                          paddingHorizontal: 6,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderLeftWidth: 1,
                          borderLeftColor: palette.border,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: fonts.size.xs,
                            fontWeight: fonts.weight.extrabold,
                            color: palette.primary,
                            textAlign: 'center',
                          }}
                          numberOfLines={1}
                        >
                          {col.subject_code}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {/* Matrix Table Rows */}
                  {filteredMatrix.map((row, rIdx) => {
                    const colDefs =
                      schedules.length > 0
                        ? schedules
                        : (row.subjects || []).map((s) => ({
                            schedule_id: s.schedule_id,
                            subject_code: s.subject_code,
                          }));
                    const subBySchedule = new Map(
                      (Array.isArray(row.subjects) ? row.subjects : []).map((s) => [s.schedule_id, s])
                    );
                    return (
                      <View
                        key={row.student_id}
                        style={{
                          flexDirection: 'row',
                          backgroundColor: rIdx % 2 === 1 ? palette.surfaceSubtle : palette.surface,
                          borderBottomWidth: 1,
                          borderBottomColor: palette.border,
                          alignItems: 'center',
                        }}
                      >
                        <View style={{ width: 38, paddingVertical: 10, paddingHorizontal: 6 }}>
                          <Text style={{ fontSize: fonts.size.xs, fontWeight: fonts.weight.bold, color: palette.textSecondary }}>
                            {row.number}
                          </Text>
                        </View>
                        <View style={{ width: 175, paddingVertical: 8, paddingHorizontal: 8 }}>
                          <Text
                            style={{
                              fontSize: fonts.size.sm,
                              fontWeight: fonts.weight.extrabold,
                              color: palette.textPrimary,
                              lineHeight: 18,
                            }}
                            numberOfLines={1}
                          >
                            {row.student_name}
                          </Text>
                          <Text style={{ fontSize: fonts.size.xxs, color: palette.textMuted, marginTop: 1 }}>
                            LRN: {row.lrn}
                          </Text>
                        </View>
                        <View style={{ width: 72, paddingVertical: 8, paddingHorizontal: 6, alignItems: 'center' }}>
                          <Text
                            style={{
                              fontSize: fonts.size.xs,
                              fontWeight: fonts.weight.extrabold,
                              color: row.compliance_rate >= 80 ? palette.success : palette.danger,
                            }}
                          >
                            {row.attended_count}/{row.total_subjects}
                          </Text>
                          <Text style={{ fontSize: fonts.size.xxs, color: palette.textMuted }}>
                            {row.compliance_rate}%
                          </Text>
                        </View>
                        {colDefs.map((col) => {
                          const cell = subBySchedule.get(col.schedule_id);
                          const st = cell?.status || 'UNSCANNED';
                          const sColor =
                            st === 'PRESENT'
                              ? palette.success
                              : st === 'LATE'
                              ? palette.warning
                              : st === 'EXCUSED'
                              ? palette.primary
                              : st === 'CUTTING' || st === 'ABSENT'
                              ? palette.danger
                              : palette.textMuted;
                          const sBg =
                            st === 'PRESENT'
                              ? palette.successLight
                              : st === 'LATE'
                              ? palette.warningLight
                              : st === 'EXCUSED'
                              ? palette.primarySoft
                              : st === 'CUTTING' || st === 'ABSENT'
                              ? palette.dangerLight
                              : palette.surfaceSubtle;
                          return (
                            <View
                              key={col.schedule_id}
                              style={{
                                width: 96,
                                paddingVertical: 8,
                                paddingHorizontal: 6,
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderLeftWidth: 1,
                                borderLeftColor: palette.border,
                              }}
                            >
                              <View style={[ui.badge, { backgroundColor: sBg, paddingHorizontal: 7, paddingVertical: 3 }]}>
                                <Text
                                  style={{
                                    fontSize: fonts.size.xxs,
                                    fontWeight: fonts.weight.extrabold,
                                    color: sColor,
                                  }}
                                  numberOfLines={1}
                                >
                                  {st === 'UNSCANNED' ? '—' : st}
                                </Text>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            </View>
          )}
        </ScrollView>
      ) : (
        <FlatList
          data={filteredMatrix}
          keyExtractor={(item) => String(item.student_id)}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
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
                      <CachedImage
                        uri={safePhoto}
                        scope="private"
                        style={{ width: 38, height: 38 }}
                        contentFit="cover"
                      />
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
      )}
    </SafeAreaView>
  );
};

export default AdvisoryMatrixScreen;
