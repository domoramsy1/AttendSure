// AttendSure Mobile - My Assigned Classes & Class List Screen (100% Web Parity)
// File: D:\AttendSure\mobile\src\screens\MyAssignedClassesScreen.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  DeviceEventEmitter,
  Modal,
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
import { useAuth } from '../context/AuthContext';
import { useOfflineSync } from '../context/OfflineSyncContext';
import { useThemeMode } from '../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { canScanStudentQr, isSchoolLeader } from '../utils/permissions';
import { confirmAction, isCanceledError, resolveMediaUrl, showNotice } from '../utils/helpers';
import { getManilaDateString, getServerNow } from '../utils/formatters';
import { getServerBaseUrl } from '../services/configService';
import {
  cacheMobileClassLists,
  getCachedMobileClassLists,
  queueOfflineAction,
  type CachedMobileClassPeriod,
} from '../services/offlineQueue';
import { CachedImage } from '../components/common/CachedImage';
import ChipRow from '../components/common/ChipRow';
import MobileExportBar from '../components/common/MobileExportBar';
import { DepEdStudentIdCard } from '../components/common/DepEdStudentIdCard';
import { MobileSingleIdImageBar } from '../components/common/MobileBulkIdModal';
import {
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../utils/mobileExport';
import {
  printMobileStudentIdCards,
  type MobileStudentIdPayload,
} from '../utils/mobileIdCardExporter';

interface ClassStudentItem {
  id: number;
  lrn: string;
  name: string;
  gender: string;
  guardian_contact: string;
  qr_token: string | null;
  qr_payload?: string | null;
  photo_url?: string | null;
  attendance_status: string;
  attendance_record_id?: number | null;
}

interface AssignedClassItem {
  schedule_id: number | null;
  is_homeroom_fallback?: boolean;
  section_id: number;
  section_name: string;
  grade_level: string;
  subject_code: string;
  subject_title: string;
  time_display: string;
  day_of_week: string;
  room_name?: string;
  teacher_name?: string;
  students: ClassStudentItem[];
}

export interface MyAssignedClassesScreenProps {
  onOpenScanner?: () => void;
}

const STATUS_FILTER_OPTIONS = [
  { key: 'ALL', label: 'All' },
  { key: 'PRESENT', label: 'Present' },
  { key: 'LATE', label: 'Late' },
  { key: 'EXCUSED', label: 'Excused' },
  { key: 'CUTTING', label: 'Absent / Cutting' },
  { key: 'UNSCANNED', label: 'Not Scanned' },
];

const MANUAL_STATUS_CHOICES: Array<{ key: string; label: string }> = [
  { key: 'PRESENT', label: 'Present' },
  { key: 'LATE', label: 'Late' },
  { key: 'EXCUSED', label: 'Excused' },
  { key: 'ABSENT', label: 'Absent' },
];

function formatStatusLabel(rawStatus: string): string {
  const upper = String(rawStatus || 'UNSCANNED').toUpperCase();
  if (upper === 'UNSCANNED') return 'NOT SCANNED';
  return upper;
}

function normalizeAssignedClasses(raw: unknown): AssignedClassItem[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { results?: unknown[] })?.results)
      ? (raw as { results: unknown[] }).results
      : [];

  return list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => {
      const rawScheduleId = Number(item.schedule_id ?? (item.is_homeroom_fallback ? 0 : item.id) ?? 0);
      const isHomeroomFallback = Boolean(item.is_homeroom_fallback) || rawScheduleId <= 0;
      const rawStudents = Array.isArray(item.students) ? item.students : [];
      return {
        schedule_id: isHomeroomFallback ? null : rawScheduleId,
        is_homeroom_fallback: isHomeroomFallback,
        section_id: Number(item.section_id || 0),
        section_name: String(item.section_name || item.name || 'Section'),
        grade_level: String(item.grade_level || item.grade_level_name || ''),
        subject_code: String(item.subject_code || (isHomeroomFallback ? 'ADV' : 'CLASS')),
        subject_title: String(
          item.subject_title || item.subject_name || (isHomeroomFallback ? 'Homeroom Advisory' : 'Class')
        ),
        time_display: String(item.time_display || ''),
        day_of_week: String(item.day_of_week || 'ALL_WEEKDAYS'),
        room_name: item.room_name ? String(item.room_name) : undefined,
        teacher_name: item.teacher_name ? String(item.teacher_name) : undefined,
        students: rawStudents.map((stRaw) => {
          const st = (stRaw && typeof stRaw === 'object' ? stRaw : {}) as Record<string, unknown>;
          return {
            id: Number(st.student_id ?? st.id ?? 0),
            lrn: String(st.lrn || ''),
            name: String(st.full_name || st.name || 'Student'),
            gender: String(st.gender || st.sex || '—'),
            guardian_contact: String(st.guardian_contact || ''),
            qr_token: st.qr_token ? String(st.qr_token) : null,
            qr_payload: st.qr_payload ? String(st.qr_payload) : null,
            photo_url: st.photo_url ? String(st.photo_url) : null,
            attendance_status: String(st.attendance_status || 'UNSCANNED').toUpperCase(),
            attendance_record_id: st.attendance_record_id ? Number(st.attendance_record_id) : null,
          };
        }),
      };
    });
}

function mapCachedToAssigned(cached: CachedMobileClassPeriod[]): AssignedClassItem[] {
  return cached.map((p) => ({
    schedule_id: p.schedule_id,
    is_homeroom_fallback: p.is_homeroom_fallback,
    section_id: Number(p.section_id || 0),
    section_name: p.section_name,
    grade_level: '',
    subject_code: p.subject_code,
    subject_title: p.subject_title,
    time_display: p.time_display,
    day_of_week: p.day_of_week || 'ALL_WEEKDAYS',
    students: (p.students || []).map((st) => ({
      id: st.student_id,
      lrn: st.lrn,
      name: st.full_name,
      gender: '—',
      guardian_contact: '',
      qr_token: st.qr_token || null,
      qr_payload: st.qr_payload || null,
      photo_url: st.photo_url || null,
      attendance_status: 'UNSCANNED',
      attendance_record_id: null,
    })),
  }));
}

export const MyAssignedClassesScreen: React.FC<MyAssignedClassesScreenProps> = ({
  onOpenScanner,
}) => {
  const { user } = useAuth();
  const { isOnline } = useOfflineSync();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const isLeader = isSchoolLeader(user);
  const allowQrScan = canScanStudentQr(user);

  const [serverBase, setServerBase] = useState<string>('');
  const [viewScope, setViewScope] = useState<'MY_CLASSES' | 'ALL_CLASSES'>('MY_CLASSES');
  const [classes, setClasses] = useState<AssignedClassItem[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [offlineFallbackUsed, setOfflineFallbackUsed] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [savingStudentId, setSavingStudentId] = useState<number | null>(null);
  const [markingUnscanned, setMarkingUnscanned] = useState<boolean>(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const [passStudent, setPassStudent] = useState<ClassStudentItem | null>(null);
  const [exportingPassFmt, setExportingPassFmt] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);

  const makeClassKey = (cls: AssignedClassItem): string =>
    `${cls.schedule_id ?? 'hr'}:${cls.section_id}`;

  useEffect(() => {
    mountedRef.current = true;
    void getServerBaseUrl()
      .then((base) => {
        if (mountedRef.current && base) setServerBase(base);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const applyClasses = useCallback((nextList: AssignedClassItem[]) => {
    setClasses(nextList);
    setSelectedKey((prev) => {
      if (nextList.length === 0) return '';
      if (prev && nextList.some((c) => makeClassKey(c) === prev)) return prev;
      return makeClassKey(nextList[0]);
    });
  }, []);

  const fetchClasses = useCallback(
    async (silent = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);

      try {
        const params: Record<string, string | number> =
          viewScope === 'ALL_CLASSES' ? { mode: 'all' } : { mine_only: 1 };
        const res = await apiClient.get(ENDPOINTS.ATTENDANCE_CLASSES, {
          params,
          signal: controller.signal,
        });
        if (controller.signal.aborted || !mountedRef.current) return;

        const normalized = normalizeAssignedClasses(res.data);
        applyClasses(normalized);
        setOfflineFallbackUsed(false);

        if (viewScope === 'MY_CLASSES') {
          const cachePayload: CachedMobileClassPeriod[] = normalized.map((c) => ({
            schedule_id: c.schedule_id,
            is_homeroom_fallback: c.is_homeroom_fallback,
            section_id: c.section_id,
            section_name: c.section_name,
            subject_code: c.subject_code,
            subject_title: c.subject_title,
            time_display: c.time_display,
            day_of_week: c.day_of_week,
            students: c.students.map((st) => ({
              student_id: st.id,
              lrn: st.lrn,
              full_name: st.name,
              photo_url: st.photo_url,
              qr_token: st.qr_token || undefined,
              qr_payload: st.qr_payload || undefined,
            })),
          }));
          void cacheMobileClassLists(cachePayload);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted || !mountedRef.current || isCanceledError(err)) return;

        if (viewScope === 'MY_CLASSES') {
          const cached = await getCachedMobileClassLists().catch(() => []);
          if (cached.length > 0 && mountedRef.current) {
            applyClasses(mapCachedToAssigned(cached));
            setOfflineFallbackUsed(true);
            setError(null);
            return;
          }
        }
        setError(getFriendlyErrorMessage(err, 'Could not load your assigned classes right now.'));
      } finally {
        if (mountedRef.current && !controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [viewScope, applyClasses]
  );

  useEffect(() => {
    void fetchClasses(false);
  }, [fetchClasses]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('attendsure:attendance-updated', () => {
      void fetchClasses(true);
    });
    return () => sub.remove();
  }, [fetchClasses]);

  const selectedClass = useMemo(
    () => classes.find((c) => makeClassKey(c) === selectedKey) || classes[0] || null,
    [classes, selectedKey]
  );

  const cleanSearch = useMemo(() => cleanText(searchQuery, 60).toLowerCase(), [searchQuery]);

  const filteredStudents = useMemo(() => {
    if (!selectedClass) return [];
    return selectedClass.students.filter((st) => {
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'CUTTING') {
          if (st.attendance_status !== 'CUTTING' && st.attendance_status !== 'ABSENT') {
            return false;
          }
        } else if (st.attendance_status !== statusFilter) {
          return false;
        }
      }
      if (!cleanSearch) return true;
      return (
        st.name.toLowerCase().includes(cleanSearch) || st.lrn.toLowerCase().includes(cleanSearch)
      );
    });
  }, [selectedClass, statusFilter, cleanSearch]);

  const stats = useMemo(() => {
    const list = selectedClass?.students || [];
    const classTotal = list.length;
    const inClassToday = list.filter(
      (s) => s.attendance_status === 'PRESENT' || s.attendance_status === 'LATE'
    ).length;
    const cardsLinked = list.filter((s) => Boolean(s.qr_token)).length;
    const unscannedCount = list.filter((s) => s.attendance_status === 'UNSCANNED').length;
    return {
      totalClasses: classes.length,
      classTotal,
      inClassToday,
      cardsLinked,
      unscannedCount,
    };
  }, [classes.length, selectedClass]);

  const handleManualAttendanceChange = async (st: ClassStudentItem, nextStatus: string) => {
    if (!selectedClass || savingStudentId === st.id) return;
    setSavingStudentId(st.id);
    const periodId = selectedClass.is_homeroom_fallback
      ? undefined
      : (selectedClass.schedule_id ?? undefined);
    const todayDate = getManilaDateString(getServerNow());
    const activeClassKey = makeClassKey(selectedClass);

    const saveManualOffline = async () => {
      await queueOfflineAction(
        ENDPOINTS.ATTENDANCE_LOGS,
        {
          student_id: st.id,
          ...(periodId ? { schedule_id: periodId } : {}),
          status: nextStatus,
          attendance_date: todayDate,
        },
        'POST'
      );
      if (!mountedRef.current) return;
      setClasses((prev) =>
        prev.map((cls) =>
          makeClassKey(cls) !== activeClassKey
            ? cls
            : {
                ...cls,
                students: cls.students.map((item) =>
                  item.id === st.id ? { ...item, attendance_status: nextStatus } : item
                ),
              }
        )
      );
      showNotice(
        'Saved Offline',
        `${st.name} was marked ${nextStatus} on this phone. It will sync automatically when internet returns.`
      );
    };

    try {
      if (!isOnline) {
        await saveManualOffline();
        return;
      }
      if (st.attendance_record_id) {
        await apiClient.put(ENDPOINTS.ATTENDANCE_LOGS, {
          id: st.attendance_record_id,
          status: nextStatus,
        });
      } else {
        await apiClient.post(ENDPOINTS.ATTENDANCE_LOGS, {
          student_id: st.id,
          schedule_id: periodId,
          status: nextStatus,
          attendance_date: todayDate,
        });
      }
      DeviceEventEmitter.emit('attendsure:attendance-updated');
      await fetchClasses(true);
    } catch (err: unknown) {
      const httpStatus = (err as { response?: { status?: number } })?.response?.status;
      if (!httpStatus || httpStatus === 429 || httpStatus >= 500) {
        await saveManualOffline();
        return;
      }
      showNotice(
        'Attendance Update Failed',
        getFriendlyErrorMessage(err, 'Could not save attendance status right now.')
      );
    } finally {
      if (mountedRef.current) setSavingStudentId(null);
    }
  };

  const handleClearAttendance = (st: ClassStudentItem) => {
    if (!st.attendance_record_id) return;
    confirmAction(
      'Clear Attendance Record',
      `Remove today's attendance entry for ${st.name}?`,
      'Remove',
      async () => {
        setSavingStudentId(st.id);
        try {
          await apiClient.delete(ENDPOINTS.ATTENDANCE_LOGS, {
            params: { id: st.attendance_record_id },
          });
          DeviceEventEmitter.emit('attendsure:attendance-updated');
          await fetchClasses(true);
        } catch (err: unknown) {
          showNotice(
            'Remove Failed',
            getFriendlyErrorMessage(err, 'Could not remove attendance record right now.')
          );
        } finally {
          if (mountedRef.current) setSavingStudentId(null);
        }
      }
    );
  };

  const handleMarkUnscannedAbsent = () => {
    if (!selectedClass || markingUnscanned || stats.unscannedCount === 0) return;
    const periodId = selectedClass.is_homeroom_fallback
      ? undefined
      : (selectedClass.schedule_id ?? undefined);
    confirmAction(
      'Mark Unscanned Students Absent',
      `Mark all ${stats.unscannedCount} unscanned student(s) in ${selectedClass.section_name} (${selectedClass.subject_title}) as Absent for today? Students covered by an active exit pass will be marked Excused instead.`,
      'Mark Absent',
      async () => {
        setMarkingUnscanned(true);
        try {
          const res = await apiClient.post(ENDPOINTS.ATTENDANCE_MARK_UNSCANNED_ABSENT, {
            ...(periodId ? { schedule_id: periodId } : {}),
            section_id: selectedClass.section_id,
          });
          DeviceEventEmitter.emit('attendsure:attendance-updated');
          await fetchClasses(true);
          showNotice(
            'Attendance Recorded',
            res.data?.message || 'Unscanned students have been recorded.'
          );
        } catch (err: unknown) {
          showNotice(
            'Action Failed',
            getFriendlyErrorMessage(err, 'Could not mark unscanned students absent right now.')
          );
        } finally {
          if (mountedRef.current) setMarkingUnscanned(false);
        }
      }
    );
  };

  const handleExportClassList = async (fmt: CanonicalExportFormat | 'print') => {
    if (!selectedClass || filteredStudents.length === 0) return;
    setExportingFormat(fmt);
    try {
      const safeSec = (selectedClass.section_name || 'Section').replace(/[^A-Za-z0-9_-]+/g, '_');
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_ClassList_${safeSec}_${getManilaDateString(getServerNow())}`,
        title: 'Official Class Section Attendance List',
        subtitle: `${selectedClass.grade_level ? `${selectedClass.grade_level} - ` : ''}${selectedClass.section_name} • ${selectedClass.subject_title} | Students: ${filteredStudents.length}`,
        headers: [
          'LRN',
          'Student Name',
          'Sex',
          'Section',
          'Subject',
          'QR Card Status',
          'Guardian Contact',
          'Attendance Today',
        ],
        rows: filteredStudents.map((st) => [
          st.lrn,
          st.name,
          st.gender,
          selectedClass.section_name,
          selectedClass.subject_title,
          st.qr_token ? 'Linked' : 'Not Linked',
          st.guardian_contact || '',
          formatStatusLabel(st.attendance_status),
        ]),
        jsonPayload: { class: selectedClass, students: filteredStudents },
        landscape: true,
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export this class list right now.')
      );
    } finally {
      if (mountedRef.current) setExportingFormat(null);
    }
  };

  const mapStudentToIdPayload = useCallback(
    (st: ClassStudentItem): MobileStudentIdPayload => ({
      id: st.id,
      lrn: st.lrn,
      fullName: st.name,
      sectionLabel: `${selectedClass?.grade_level ? `${selectedClass.grade_level} - ` : ''}${selectedClass?.section_name || 'Enrolled Learner'}`,
      photoUrl: st.photo_url || null,
      qrValue: st.qr_payload || st.lrn,
      guardianContact: st.guardian_contact || null,
    }),
    [selectedClass]
  );

  const handleExportPass = async (fmt: CanonicalExportFormat | 'print') => {
    if (!passStudent) return;
    setExportingPassFmt(fmt);
    try {
      if (fmt === 'print') {
        await printMobileStudentIdCards([mapStudentToIdPayload(passStudent)]);
        return;
      }
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Student_ID_Pass_${passStudent.lrn || passStudent.id}`,
        title: 'Official Student QR ID Pass',
        subtitle: `${passStudent.name} • LRN: ${passStudent.lrn}`,
        headers: ['Field', 'Value'],
        rows: [
          ['Student Name', passStudent.name],
          ['LRN', passStudent.lrn],
          ['Sex', passStudent.gender || '—'],
          ['Class / Section', selectedClass?.section_name || '—'],
          ['Guardian Contact', passStudent.guardian_contact || '—'],
          ['Attendance Today', formatStatusLabel(passStudent.attendance_status)],
          ['QR Payload', passStudent.qr_payload || passStudent.lrn],
        ],
        jsonPayload: passStudent,
        landscape: false,
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export Student QR ID Pass.')
      );
    } finally {
      if (mountedRef.current) setExportingPassFmt(null);
    }
  };

  const getStatusStyle = (rawStatus: string) => {
    const upper = String(rawStatus || 'UNSCANNED').toUpperCase();
    if (upper === 'PRESENT') return { bg: palette.successLight, text: palette.success };
    if (upper === 'LATE') return { bg: palette.warningLight, text: palette.warning };
    if (upper === 'EXCUSED') return { bg: palette.primarySoft, text: palette.primary };
    if (upper === 'ABSENT' || upper === 'CUTTING') {
      return { bg: palette.dangerLight, text: palette.danger };
    }
    return { bg: palette.surfaceSubtle, text: palette.textMuted };
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void fetchClasses(true)}
            colors={[palette.primary]}
            tintColor={palette.primary}
          />
        }
      >
        {/* KPI Metrics Strip */}
        <View style={styles.metricsBar}>
          <View style={styles.metricCell}>
            <Text style={styles.metricValue}>{stats.totalClasses}</Text>
            <Text style={styles.metricLabel}>Classes</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCell}>
            <Text style={[styles.metricValue, { color: palette.success }]}>
              {stats.inClassToday}/{stats.classTotal}
            </Text>
            <Text style={styles.metricLabel}>In Class</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCell}>
            <Text style={styles.metricValue}>{stats.unscannedCount}</Text>
            <Text style={styles.metricLabel}>Unscanned</Text>
          </View>
          <View style={styles.metricDivider} />
          <View style={styles.metricCell}>
            <Text style={styles.metricValue}>{stats.cardsLinked}</Text>
            <Text style={styles.metricLabel}>QR Linked</Text>
          </View>
        </View>

        {offlineFallbackUsed && (
          <View style={styles.offlineBanner}>
            <Ionicons name="cloud-offline-outline" size={16} color={palette.warning} />
            <Text style={styles.offlineBannerText}>
              Showing your saved offline class list. Connect to the internet to update live attendance marks.
            </Text>
          </View>
        )}

        {/* Scope & Class Selector Card */}
        <View style={styles.card}>
          {isLeader && (
            <View style={styles.scopeRow}>
              <TouchableOpacity
                style={[styles.scopeBtn, viewScope === 'MY_CLASSES' && styles.scopeBtnActive]}
                onPress={() => setViewScope('MY_CLASSES')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.scopeBtnText,
                    viewScope === 'MY_CLASSES' && styles.scopeBtnTextActive,
                  ]}
                >
                  My Classes
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.scopeBtn, viewScope === 'ALL_CLASSES' && styles.scopeBtnActive]}
                onPress={() => setViewScope('ALL_CLASSES')}
                activeOpacity={0.85}
              >
                <Text
                  style={[
                    styles.scopeBtnText,
                    viewScope === 'ALL_CLASSES' && styles.scopeBtnTextActive,
                  ]}
                >
                  All School Classes
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {classes.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={styles.microLabel}>SELECT CLASS PERIOD</Text>
              <ChipRow<string>
                options={classes.map((cls) => ({
                  key: makeClassKey(cls),
                  label: `${cls.section_name} • ${cls.subject_code}${cls.time_display ? ` (${cls.time_display})` : ''}`,
                }))}
                selected={selectedClass ? makeClassKey(selectedClass) : ''}
                onSelect={(key) => {
                  setSelectedKey(key);
                  setSearchQuery('');
                  setStatusFilter('ALL');
                }}
              />
            </View>
          ) : null}

          {selectedClass && (
            <View style={styles.classMetaBox}>
              <View style={styles.classMetaTop}>
                <Text style={styles.classTitle}>
                  {selectedClass.grade_level ? `${selectedClass.grade_level} - ` : ''}
                  {selectedClass.section_name}
                </Text>
                <View style={styles.codeBadge}>
                  <Text style={styles.codeBadgeText}>{selectedClass.subject_code}</Text>
                </View>
              </View>
              <Text style={styles.classSub}>{selectedClass.subject_title}</Text>
              <Text style={styles.metaText}>
                {selectedClass.time_display || 'Homeroom Advisory'}
                {selectedClass.room_name ? ` • Room ${selectedClass.room_name}` : ''}
                {selectedClass.teacher_name ? ` • ${selectedClass.teacher_name}` : ''}
              </Text>
            </View>
          )}

          {/* Action Buttons */}
          <View style={styles.actionRow}>
            {allowQrScan && onOpenScanner && (
              <TouchableOpacity
                style={styles.primaryActionBtn}
                onPress={onOpenScanner}
                activeOpacity={0.85}
              >
                <Ionicons name="qr-code-outline" size={16} color={palette.onPrimary} />
                <Text style={styles.primaryActionText}>Scan QR</Text>
              </TouchableOpacity>
            )}
            {selectedClass && stats.unscannedCount > 0 && !offlineFallbackUsed && (
              <TouchableOpacity
                style={[styles.dangerActionBtn, markingUnscanned && { opacity: 0.65 }]}
                onPress={handleMarkUnscannedAbsent}
                disabled={markingUnscanned}
                activeOpacity={0.85}
              >
                {markingUnscanned ? (
                  <ActivityIndicator size="small" color={palette.danger} />
                ) : (
                  <>
                    <Ionicons name="alert-circle-outline" size={16} color={palette.danger} />
                    <Text style={styles.dangerActionText}>
                      Mark Unscanned Absent ({stats.unscannedCount})
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </View>

          {selectedClass && (
            <MobileExportBar
              fullWidth
              compact
              onPrint={() => void handleExportClassList('print')}
              onExport={(fmt) => void handleExportClassList(fmt)}
              loadingFormat={exportingFormat}
              disabled={filteredStudents.length === 0}
              exportLabel="Export Class List"
              printLabel="Print"
            />
          )}
        </View>

        {/* Search & Status Filter */}
        {selectedClass && (
          <View style={styles.card}>
            <View style={styles.searchWrap}>
              <Ionicons name="search-outline" size={16} color={palette.textMuted} />
              <TextInput
                style={styles.searchInput}
                placeholder="Search student name or 12-digit LRN..."
                placeholderTextColor={palette.textMuted}
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {searchQuery ? (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Ionicons name="close-circle" size={16} color={palette.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            <ChipRow<string>
              options={STATUS_FILTER_OPTIONS}
              selected={statusFilter}
              onSelect={setStatusFilter}
            />
          </View>
        )}

        {error ? (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle-outline" size={18} color={palette.danger} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {loading && classes.length === 0 ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={palette.primary} />
            <Text style={styles.mutedText}>Loading assigned classes...</Text>
          </View>
        ) : !selectedClass ? (
          <View style={styles.card}>
            <View style={styles.centerBox}>
              <Ionicons name="book-outline" size={32} color={palette.textMuted} />
              <Text style={styles.emptyText}>
                No assigned classes found for your account yet.
              </Text>
            </View>
          </View>
        ) : filteredStudents.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.emptyText}>No students matched your current filter.</Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {filteredStudents.map((st) => {
              const avatarUri = resolveMediaUrl(st.photo_url, serverBase);
              const badge = getStatusStyle(st.attendance_status);
              const isSaving = savingStudentId === st.id;

              return (
                <View key={st.id} style={styles.card}>
                  <View style={styles.studentTopRow}>
                    <View style={styles.avatarBox}>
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
                        {st.name}
                      </Text>
                      <Text style={styles.metaText}>
                        LRN: {st.lrn} • {st.gender}
                      </Text>
                      {st.guardian_contact ? (
                        <Text style={styles.metaText}>Guardian: {st.guardian_contact}</Text>
                      ) : null}
                    </View>

                    <View style={{ alignItems: 'flex-end', gap: 6 }}>
                      <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.statusBadgeText, { color: badge.text }]}>
                          {formatStatusLabel(st.attendance_status)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.qrPassBtn}
                        onPress={() => setPassStudent(st)}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="qr-code-outline" size={14} color={palette.primary} />
                        <Text style={styles.qrPassBtnText}>QR Pass</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Quick Manual Attendance Marking Strip */}
                  {!offlineFallbackUsed && (
                    <View style={styles.markRow}>
                      {MANUAL_STATUS_CHOICES.map((choice) => {
                        const active = st.attendance_status === choice.key;
                        return (
                          <TouchableOpacity
                            key={choice.key}
                            style={[
                              styles.markChip,
                              active && styles.markChipActive,
                              isSaving && { opacity: 0.6 },
                            ]}
                            disabled={isSaving}
                            onPress={() => void handleManualAttendanceChange(st, choice.key)}
                            activeOpacity={0.8}
                          >
                            <Text
                              style={[
                                styles.markChipText,
                                active && styles.markChipTextActive,
                              ]}
                            >
                              {choice.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                      {st.attendance_record_id ? (
                        <TouchableOpacity
                          style={[styles.clearChip, isSaving && { opacity: 0.6 }]}
                          disabled={isSaving}
                          onPress={() => handleClearAttendance(st)}
                          activeOpacity={0.8}
                        >
                          <Ionicons name="trash-outline" size={13} color={palette.danger} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Student QR ID Pass Preview Modal */}
      <Modal
        visible={Boolean(passStudent)}
        transparent
        animationType="slide"
        onRequestClose={() => setPassStudent(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Student QR ID Pass</Text>
              <TouchableOpacity onPress={() => setPassStudent(null)}>
                <Ionicons name="close" size={22} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
            {passStudent && (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ alignItems: 'center', gap: 10, paddingBottom: 12 }}
              >
                <DepEdStudentIdCard
                  studentName={passStudent.name}
                  lrn={passStudent.lrn}
                  sectionLabel={`${selectedClass?.grade_level ? `${selectedClass.grade_level} - ` : ''}${selectedClass?.section_name || 'Enrolled Learner'}`}
                  photoUrl={passStudent.photo_url}
                  qrValue={passStudent.qr_payload || passStudent.lrn}
                  guardianContact={passStudent.guardian_contact}
                />

                <MobileSingleIdImageBar
                  kind="student"
                  student={mapStudentToIdPayload(passStudent)}
                />

                <View style={{ width: '100%' }}>
                  <MobileExportBar
                    fullWidth
                    compact
                    onPrint={() => void handleExportPass('print')}
                    onExport={(fmt) => void handleExportPass(fmt)}
                    loadingFormat={exportingPassFmt}
                    exportLabel="Export Pass"
                    printLabel="Print Pass"
                  />
                </View>

                <TouchableOpacity
                  style={styles.closeModalBtn}
                  onPress={() => setPassStudent(null)}
                >
                  <Text style={styles.closeModalBtnText}>Close</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: palette.background },
    scrollContent: { padding: 14, paddingBottom: 120, gap: 10 },
    metricsBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
    },
    metricCell: { flex: 1, alignItems: 'center' },
    metricDivider: { width: 1, height: 24, backgroundColor: palette.border },
    metricValue: { fontSize: fonts.md, fontWeight: fonts.weight.black, color: palette.primary },
    metricLabel: { fontSize: fonts.xxs, color: palette.textMuted, fontWeight: fonts.weight.bold },
    offlineBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: palette.warningLight,
      borderRadius: 12,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.warning,
    },
    offlineBannerText: {
      flex: 1,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.warning,
    },
    card: {
      backgroundColor: palette.surface,
      borderRadius: 14,
      padding: 13,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 10,
    },
    scopeRow: {
      flexDirection: 'row',
      gap: 6,
      backgroundColor: palette.surfaceSubtle,
      padding: 4,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.border,
    },
    scopeBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
    scopeBtnActive: { backgroundColor: palette.buttonBg },
    scopeBtnText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.textSecondary },
    scopeBtnTextActive: { color: palette.onPrimary },
    microLabel: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textMuted,
      letterSpacing: 0.4,
    },
    classMetaBox: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 3,
    },
    classMetaTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    classTitle: { fontSize: fonts.md, fontWeight: fonts.weight.black, color: palette.textPrimary },
    classSub: { fontSize: fonts.sm, fontWeight: fonts.weight.bold, color: palette.primary },
    codeBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 99,
      backgroundColor: palette.primarySoft,
    },
    codeBadgeText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    primaryActionBtn: {
      flex: 1,
      minWidth: 120,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 40,
      borderRadius: 10,
      backgroundColor: palette.buttonBg,
      paddingHorizontal: 12,
    },
    primaryActionText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.onPrimary },
    dangerActionBtn: {
      flex: 1,
      minWidth: 160,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 40,
      borderRadius: 10,
      backgroundColor: palette.dangerLight,
      borderWidth: 1,
      borderColor: palette.danger,
      paddingHorizontal: 10,
    },
    dangerActionText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.danger },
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
    studentTopRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    avatarBox: {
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
    avatarImg: { width: '100%', height: '100%' },
    studentName: { fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    metaText: { fontSize: fonts.xs, color: palette.textSecondary, marginTop: 1 },
    statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
    statusBadgeText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold },
    qrPassBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      backgroundColor: palette.primarySoft,
    },
    qrPassBtnText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    markRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: palette.border,
    },
    markChip: {
      flex: 1,
      paddingVertical: 7,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
    markChipActive: { backgroundColor: palette.buttonBg, borderColor: palette.buttonBg },
    markChipText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.textSecondary },
    markChipTextActive: { color: palette.onPrimary },
    clearChip: {
      width: 32,
      height: 30,
      borderRadius: 8,
      backgroundColor: palette.dangerLight,
      alignItems: 'center',
      justifyContent: 'center',
    },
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
    modalOverlay: {
      flex: 1,
      backgroundColor: palette.modalBackdrop,
      justifyContent: 'center',
      padding: 14,
    },
    modalSheet: {
      maxHeight: '90%',
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    modalTitle: { fontSize: fonts.lg, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    closeModalBtn: {
      width: '100%',
      backgroundColor: palette.buttonBg,
      borderRadius: 10,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 6,
    },
    closeModalBtnText: { color: palette.onPrimary, fontSize: fonts.sm, fontWeight: fonts.weight.extrabold },
  });

export default MyAssignedClassesScreen;
