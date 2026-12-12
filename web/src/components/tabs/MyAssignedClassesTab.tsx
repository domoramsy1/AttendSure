// AttendSure Web - My Assigned Classes Tab
// File: D:\AttendSure\web\src\components\tabs\MyAssignedClassesTab.tsx

/**
 * AttendSure - My Classes & Student Attendance List
 * File: web/src/components/tabs/MyAssignedClassesTab.tsx
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import apiClient, { peekApiCache, resolveMediaUrl } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import { isSafeImageUrl } from '../../theme/tokens';
import { useCopyFeedback } from '../../utils/clipboard';
import {
  getCurrentUserFromStorage,
  isSchoolLeader,
  isTeachingStaff,
} from '../../utils/permissions';
import {
  formatTimeRange12h,
  getManilaDateString,
  getServerNow,
  toTimeInputValue,
} from '../../utils/timeFormat';
import { StatsCard } from '../common/StatsCard';
import { ProfileAvatar } from '../common/ProfileAvatar';
import { DepEdStudentIdCard } from '../common/DepEdStudentIdCard';
import { IdCardImageMenu } from '../common/IdCardImageMenu';
import { buildQrSvgDataUri } from '../common/QrCodeSvg';
import {
  buildStudentQrPassPrintPayload,
  exportStructuredDocument,
  printHtmlWithPageSetup,
} from '../../utils/reportExporters';
import { exportIdCardElementTo1080pPdf } from '../../utils/idCardExporter';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import { ControlSwitch } from '../ui/ControlSwitch';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { PrintableExportModal, type SelectableOption } from '../modals/PrintableExportModal';
import { BulkIdCardsModal, type BulkStudentIdItem } from '../modals/BulkIdCardsModal';
import {
  Search,
  RefreshCw,
  CreditCard,
  Clock,
  Copy,
  Check,
  Phone,
  QrCode,
  MapPin,
  AlertCircle,
  Printer,
  BookOpen,
  UserCheck,
  UserX,
  Trash2,
} from 'lucide-react';

export interface StudentItem {
  id: number;
  lrn: string;
  name: string;
  gender: string;
  photo_url?: string | null;
  attendance_status: string;
  attendance_record_id?: number | null;
  guardian_contact?: string;
  qr_token?: string;
  qr_payload?: string;
}

const sanitizeInput = (raw: string, maxLength = 60): string =>
  String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLength);

export interface AssignedClass {
  schedule_id: number | null;
  is_homeroom_fallback?: boolean;
  section_id: number;
  section_name: string;
  grade_level?: string;
  display_name: string;
  subject_code: string;
  subject_title: string;
  start_time: string;
  end_time: string;
  day_of_week?: string;
  time_display?: string;
  room_number?: string;
  total_students: number;
  students: StudentItem[];
  is_adviser?: boolean;
}

type ViewScope = 'MY_CLASSES' | 'ALL_CLASSES';
type StatusFilter = 'ALL' | 'PRESENT' | 'LATE' | 'CUTTING' | 'UNSCANNED';

const extractGradeLevelText = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return `Grade ${val}`;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const label = obj.name ?? obj.level ?? obj.grade_name ?? obj.grade;
    return label ? String(label).trim() : '';
  }
  return String(val).trim();
};

const maskQrToken = (token?: string): string => {
  const clean = String(token || '').trim();
  if (!clean) return '';
  return clean.length <= 4 ? 'Linked' : `••••${clean.slice(-4)}`;
};

const formatStatusLabel = (status: string): string => {
  const code = status.toUpperCase();
  if (code === 'UNSCANNED') return 'NOT SCANNED';
  return code;
};

export const MyAssignedClassesTab: React.FC = () => {
  const { tokens, brand, fonts, ui } = useTheme();
  const { school } = useSchool();
  const { showAlert, showConfirm } = useAlert();

  const [classes, setClasses] = useState<AssignedClass[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedClass, setSelectedClass] = useState<AssignedClass | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [viewScope, setViewScope] = useState<ViewScope>('MY_CLASSES');
  const { copiedKey: copiedValue, copy } = useCopyFeedback();
  const [badgeStudent, setBadgeStudent] = useState<StudentItem | null>(null);
  const badgeCardRef = useRef<HTMLDivElement>(null);
  const [savingStudentId, setSavingStudentId] = useState<number | null>(null);
  const [markingUnscanned, setMarkingUnscanned] = useState<boolean>(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isBulkIdModalOpen, setIsBulkIdModalOpen] = useState<boolean>(false);

  const currentUser = useMemo(() => getCurrentUserFromStorage(), []);
  const isAdmin = isSchoolLeader(currentUser);
  const canEditAttendance = isSchoolLeader(currentUser) || isTeachingStaff(currentUser);

  const abortRef = useRef<AbortController | null>(null);
  const isInteracting = useRef<boolean>(false);

  useEffect(() => {
    isInteracting.current = Boolean(badgeStudent) || isPrintModalOpen || isBulkIdModalOpen;
  }, [badgeStudent, isPrintModalOpen, isBulkIdModalOpen]);

  const uniqueSectionOptions = useMemo<SelectableOption[]>(() => {
    const map = new Map<number, SelectableOption>();
    classes.forEach((c) => {
      if (c.section_id && !map.has(c.section_id)) {
        map.set(c.section_id, {
          id: c.section_id,
          label: `${c.grade_level ? `${c.grade_level} - ` : ''}${c.section_name}`,
        });
      }
    });
    return Array.from(map.values());
  }, [classes]);

  const toggleStudentSelection = (studentId: number) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const normalizeClassList = useCallback((rawPayload: unknown): AssignedClass[] => {
    const rawData: Record<string, unknown>[] = Array.isArray(rawPayload)
      ? rawPayload
      : Array.isArray((rawPayload as { results?: Record<string, unknown>[] })?.results)
        ? ((rawPayload as { results: Record<string, unknown>[] }).results)
        : [];

    return rawData.map((item, idx) => {
      const rawStudents = Array.isArray(item.students) ? item.students : [];
      const students: StudentItem[] = rawStudents.map((st: Record<string, unknown>) => {
        const rawPhoto = resolveMediaUrl((st.photo_url || st.photo) as string | null | undefined);
        const fullName =
          String(st.name || st.full_name || '').trim() ||
          `${String(st.first_name || '')} ${String(st.last_name || '')}`.trim() ||
          'Student';

        return {
          id: Number(st.id) || 0,
          lrn: String(st.lrn || '—').trim(),
          name: fullName,
          gender: String(st.sex || st.gender || '—').trim(),
          photo_url: isSafeImageUrl(rawPhoto) ? rawPhoto : null,
          attendance_status: String(st.attendance_status || 'UNSCANNED').toUpperCase(),
          attendance_record_id: st.attendance_record_id ? Number(st.attendance_record_id) : null,
          guardian_contact: String(st.guardian_contact || '').trim(),
          qr_token: String(st.qr_token || '').trim(),
          qr_payload: String(st.qr_payload || '').trim() || undefined,
        };
      });

      const sectionName = String(item.section_name || item.name || 'Section').trim();
      const subjectTitle = String(item.subject_title || item.subject_name || 'Homeroom').trim();
      const startTime = toTimeInputValue(item.start_time);
      const endTime = toTimeInputValue(item.end_time);
      const timeDisplay =
        String(item.time_display || '').trim() ||
        (startTime && endTime ? formatTimeRange12h(startTime, endTime) : 'Homeroom');
      const roomVal = String(item.room_number || item.room || '').trim();
      const rawScheduleId = item.schedule_id ?? item.id;
      const numericScheduleId =
        rawScheduleId !== null && rawScheduleId !== undefined && Number(rawScheduleId) > 0
          ? Number(rawScheduleId)
          : null;
      const subjectCode = String(item.subject_code || 'CLASS');
      const isHomeroomFallback = Boolean(
        item.is_homeroom_fallback || numericScheduleId === null
      );

      return {
        schedule_id: isHomeroomFallback ? null : numericScheduleId,
        is_homeroom_fallback: isHomeroomFallback,
        section_id: Number(item.section_id || idx + 1),
        section_name: sectionName,
        grade_level: extractGradeLevelText(item.grade_level),
        display_name: String(item.display_name || `${sectionName} • ${subjectTitle}`),
        subject_code: subjectCode,
        subject_title: subjectTitle,
        start_time: startTime,
        end_time: endTime,
        day_of_week: String(item.day_of_week || 'ALL_WEEKDAYS'),
        time_display: timeDisplay,
        room_number: roomVal || '—',
        total_students: students.length || Number(item.total_students) || 0,
        students,
        is_adviser: Boolean(item.is_adviser),
      };
    });
  }, []);

  const applyNormalizedClasses = useCallback((normalized: AssignedClass[]) => {
    setClasses(normalized);
    setSelectedClass((prev) => {
      if (normalized.length === 0) return null;
      if (!prev) return normalized[0];
      return (
        normalized.find(
          (c) => c.schedule_id === prev.schedule_id && c.section_id === prev.section_id
        ) ||
        normalized.find((c) => c.section_id === prev.section_id) ||
        normalized[0]
      );
    });
  }, []);

  const fetchClasses = useCallback(
    async (silent = false, bypassCache = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const baseParams: Record<string, string | number> =
        viewScope === 'ALL_CLASSES' ? { mode: 'all' } : { mine_only: 1 };

      const cached = !bypassCache
        ? peekApiCache(API_ROUTES.attendance.classes, Object.keys(baseParams).length ? baseParams : undefined)
        : undefined;
      if (cached !== undefined) {
        applyNormalizedClasses(normalizeClassList(cached));
        setLoading(false);
        if (silent) setRefreshing(true);
      } else if (!silent) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);

      try {
        const params: Record<string, string | number> = { ...baseParams };
        if (bypassCache) params.nocache = 1;

        const res = await apiClient.get(API_ROUTES.attendance.classes, {
          params,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        applyNormalizedClasses(normalizeClassList(res.data));
      } catch (err: unknown) {
        const anyErr = err as { name?: string; code?: string };
        if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
          return;
        }
        if (!silent) {
          setError(extractApiError(err, 'Could not load your assigned classes.'));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [viewScope, normalizeClassList, applyNormalizedClasses]
  );

  useEffect(() => {
    void fetchClasses(false, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchClasses]);

  useEffect(() => {
    const handleAttendanceUpdated = () => {
      void fetchClasses(true, true);
    };
    window.addEventListener('attendsure:attendance-updated', handleAttendanceUpdated);
    const liveInterval = setInterval(() => {
      if (!isInteracting.current && document.visibilityState === 'visible') {
        void fetchClasses(true, true);
      }
    }, 15000);
    return () => {
      window.removeEventListener('attendsure:attendance-updated', handleAttendanceUpdated);
      clearInterval(liveInterval);
    };
  }, [fetchClasses]);

  const handleCopy = async (val: string) => {
    if (!val || val === '—') return;
    await copy(val, val);
  };

  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearchQuery(searchQuery), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);
  const cleanSearch = useMemo(() => sanitizeInput(debouncedSearchQuery, 60).toLowerCase(), [debouncedSearchQuery]);

  const filteredStudents = useMemo(() => {
    if (!selectedClass) return [];
    return selectedClass.students.filter((st) => {
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'CUTTING') {
          if (st.attendance_status !== 'CUTTING' && st.attendance_status !== 'ABSENT') return false;
        } else if (st.attendance_status !== statusFilter) {
          return false;
        }
      }
      if (!cleanSearch) return true;
      return st.name.toLowerCase().includes(cleanSearch) || st.lrn.toLowerCase().includes(cleanSearch);
    });
  }, [selectedClass, statusFilter, cleanSearch]);

  const stats = useMemo(() => {
    const studentsList = selectedClass?.students || [];
    const classTotal = studentsList.length;
    const inClassToday = studentsList.filter(
      (s) => s.attendance_status === 'PRESENT' || s.attendance_status === 'LATE'
    ).length;
    const cardsLinked = studentsList.filter((s) => Boolean(s.qr_token)).length;
    const unscannedCount = studentsList.filter(
      (s) => s.attendance_status === 'UNSCANNED'
    ).length;
    return {
      totalClasses: classes.length,
      classTotal,
      inClassToday,
      cardsLinked,
      unscannedCount,
    };
  }, [classes.length, selectedClass]);

  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const handleExportClassList = async (fmt: CanonicalExportFormat | 'print') => {
    if (!selectedClass || filteredStudents.length === 0) return;
    setExportingFormat(fmt);
    try {
      const safeSec = (selectedClass.section_name || 'Section').replace(/[^A-Za-z0-9_-]+/g, '_');
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_ClassList_${safeSec}_${getManilaDateString(getServerNow())}`,
        formCode: 'CLSLIST',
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
        school,
        jsonPayload: { class: selectedClass, students: filteredStudents },
        landscape: true,
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleManualAttendanceChange = async (st: StudentItem, nextStatus: string) => {
    if (!selectedClass || savingStudentId === st.id) return;
    setSavingStudentId(st.id);
    try {
      const periodId = selectedClass.is_homeroom_fallback ? undefined : (selectedClass.schedule_id ?? undefined);
      if (st.attendance_record_id) {
        await apiClient.put(API_ROUTES.attendance.records, {
          id: st.attendance_record_id,
          status: nextStatus,
        });
      } else {
        await apiClient.post(API_ROUTES.attendance.records, {
          student_id: st.id,
          schedule_id: periodId,
          status: nextStatus,
        });
      }
      await fetchClasses(true, true);
    } catch (err: unknown) {
      showAlert({
        title: 'Attendance Update Failed',
        message: extractApiError(err, 'Could not save attendance status.'),
        type: 'error',
      });
    } finally {
      setSavingStudentId(null);
    }
  };

  const handleClearAttendance = (st: StudentItem) => {
    if (!st.attendance_record_id) return;
    showConfirm({
      title: 'Clear Attendance Record',
      message: `Remove today's attendance entry for ${st.name}?`,
      confirmLabel: 'Remove',
      isDestructive: true,
      onConfirm: async () => {
        setSavingStudentId(st.id);
        try {
          await apiClient.delete(API_ROUTES.attendance.records, {
            params: { id: st.attendance_record_id },
          });
          await fetchClasses(true, true);
        } catch (err: unknown) {
          showAlert({
            title: 'Remove Failed',
            message: extractApiError(err, 'Could not remove attendance record.'),
            type: 'error',
          });
        } finally {
          setSavingStudentId(null);
        }
      },
    });
  };

  const handleMarkUnscannedAbsent = () => {
    if (!selectedClass || markingUnscanned || stats.unscannedCount === 0) return;
    const periodId = selectedClass.is_homeroom_fallback ? undefined : (selectedClass.schedule_id ?? undefined);
    showConfirm({
      title: 'Mark Unscanned Students Absent',
      message: `Mark all ${stats.unscannedCount} unscanned student(s) in ${selectedClass.section_name} (${selectedClass.subject_title}) as Absent for today? Students covered by an active exit pass will be marked Excused instead.`,
      confirmLabel: 'Mark Absent',
      isDestructive: true,
      onConfirm: async () => {
        setMarkingUnscanned(true);
        try {
          const res = await apiClient.post(API_ROUTES.attendance.markUnscannedAbsent, {
            ...(periodId ? { schedule_id: periodId } : {}),
            section_id: selectedClass.section_id,
          });
          window.dispatchEvent(new CustomEvent('attendsure:attendance-updated'));
          await fetchClasses(true, true);
          showAlert({
            title: 'Attendance Recorded',
            message: res.data?.message || 'Unscanned students have been recorded.',
            type: 'success',
          });
        } catch (err: unknown) {
          showAlert({
            title: 'Action Failed',
            message: extractApiError(err, 'Could not mark unscanned students absent.'),
            type: 'error',
          });
        } finally {
          setMarkingUnscanned(false);
        }
      },
    });
  };

  const renderStatusPill = (rawStatus: string) => {
    const status = rawStatus.toUpperCase();
    if (status === 'PRESENT') {
      return (
        <span style={statusBadgeStyle(tokens.successLight, brand.success)}>
          PRESENT
        </span>
      );
    }
    if (status === 'LATE') {
      return (
        <span style={statusBadgeStyle(tokens.warningLight, brand.warning)}>
          LATE
        </span>
      );
    }
    if (status === 'EXCUSED') {
      return (
        <span style={statusBadgeStyle(tokens.primaryLight, brand.primary)}>
          EXCUSED
        </span>
      );
    }
    if (status === 'CUTTING' || status === 'ABSENT') {
      return (
        <span style={statusBadgeStyle(tokens.dangerLight, brand.danger)}>
          {status}
        </span>
      );
    }
    return (
      <span style={statusBadgeStyle(tokens.bgSurfaceSubtle, tokens.textMuted)}>
        NOT SCANNED
      </span>
    );
  };

  const activeSchoolName = school.school_name || 'Official School Pass';

  const mapClassStudentToBulkItem = useCallback(
    (st: StudentItem, cls: AssignedClass | null): BulkStudentIdItem => {
      const sectionLabel =
        `${cls?.grade_level ? `${cls.grade_level} - ` : ''}${cls?.section_name || 'Enrolled Learner'}`;
      const candidatePhoto = resolveMediaUrl(st.photo_url || null);
      return {
        id: st.id,
        lrn: st.lrn,
        fullName: st.name,
        sectionLabel,
        photoUrl: isSafeImageUrl(candidatePhoto) ? candidatePhoto : null,
        qrValue: st.qr_payload || st.lrn,
        guardianContact: st.guardian_contact || null,
      };
    },
    []
  );

  const visibleBulkStudents = useMemo<BulkStudentIdItem[]>(
    () => filteredStudents.map((st) => mapClassStudentToBulkItem(st, selectedClass)),
    [filteredStudents, selectedClass, mapClassStudentToBulkItem]
  );

  const handleLoadAllAssignedClassStudents = useCallback(async (): Promise<BulkStudentIdItem[]> => {
    const seen = new Map<number, BulkStudentIdItem>();
    for (const cls of classes) {
      for (const st of cls.students || []) {
        if (!seen.has(st.id)) {
          seen.set(st.id, mapClassStudentToBulkItem(st, cls));
        }
      }
    }
    return Array.from(seen.values());
  }, [classes, mapClassStudentToBulkItem]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 'clamp(12px, 2vw, 20px)' }}>
      {/* 1. Summary KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
        <StatsCard
          label="ASSIGNED CLASSES"
          value={stats.totalClasses}
          helpText="Active class periods in your schedule"
          badge={<BookOpen size={18} color={brand.primary} />}
        />
        <StatsCard
          label="CLASS LIST"
          value={stats.classTotal}
          valueColor={brand.success}
          helpText="Enrolled students in selected class"
          badge={<UserCheck size={18} color={brand.success} />}
        />
        <StatsCard
          label="IN CLASS TODAY"
          value={`${stats.inClassToday} / ${stats.classTotal}`}
          valueColor={brand.primary}
          helpText="Present and late QR scans today"
          badge={<Clock size={18} color={brand.primary} />}
        />
        <StatsCard
          label="QR CARDS LINKED"
          value={`${stats.cardsLinked} / ${stats.classTotal}`}
          valueColor={brand.secondary}
          helpText="Students with active QR ID cards"
          badge={<CreditCard size={18} color={brand.secondary} />}
        />
      </div>

      {/* 2. Class Selector & View Controls */}
      <div
        style={{
          ...ui.card,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
          padding: '12px 16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <select
            aria-label="Select assigned class"
            value={selectedClass ? `${selectedClass.schedule_id ?? 'hr'}:${selectedClass.section_id}` : ''}
            onChange={(e) => {
              const found = classes.find(
                (c) => `${c.schedule_id ?? 'hr'}:${c.section_id}` === e.target.value
              );
              if (found) {
                setSelectedClass(found);
                setSearchQuery('');
                setStatusFilter('ALL');
                setSelectedStudentIds([]);
              }
            }}
            style={{ ...ui.input, width: 'auto', minWidth: 260, fontWeight: 700, cursor: 'pointer' }}
          >
            {classes.length === 0 && <option value="">No classes available</option>}
            {classes.map((c, idx) => (
              <option
                key={`cls-${c.schedule_id ?? 'hr'}-${c.section_id}-${idx}`}
                value={`${c.schedule_id ?? 'hr'}:${c.section_id}`}
              >
                {c.grade_level ? `${c.grade_level} - ` : ''}
                {c.section_name} &bull; {c.subject_title} ({c.total_students}){' '}
                {c.is_adviser ? '★ Adviser' : ''}
              </option>
            ))}
          </select>

          {isAdmin && (
            <ControlSwitch<ViewScope>
              options={[
                { value: 'MY_CLASSES', label: 'My Classes' },
                { value: 'ALL_CLASSES', label: 'All School Classes' },
              ]}
              value={viewScope}
              onChange={setViewScope}
              size="sm"
              ariaLabel="Class Scope"
            />
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {canEditAttendance && selectedClass && stats.unscannedCount > 0 && (
            <button
              type="button"
              onClick={handleMarkUnscannedAbsent}
              disabled={markingUnscanned || loading}
              style={{
                ...ui.btnSecondary,
                borderColor: brand.danger,
                color: brand.danger,
              }}
            >
              <UserX size={14} />
              <span>
                {markingUnscanned
                  ? 'Marking Absent...'
                  : `Mark Unscanned Absent (${stats.unscannedCount})`}
              </span>
            </button>
          )}

          {selectedStudentIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedStudentIds([])}
              style={{
                ...ui.btnSecondary,
                backgroundColor: tokens.primaryLight,
                borderColor: brand.primary,
                color: brand.primary,
              }}
            >
              <span>{selectedStudentIds.length} Selected &times; Clear</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsBulkIdModalOpen(true)}
            disabled={!selectedClass || filteredStudents.length === 0}
            style={{
              ...ui.btnSecondary,
              borderColor: brand.secondary,
              color: brand.secondary,
            }}
          >
            <CreditCard size={14} color={brand.secondary} />
            <span>
              {selectedStudentIds.length > 0
                ? `Bulk Class IDs (${selectedStudentIds.length})`
                : 'Bulk Class IDs (1080p)'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setIsPrintModalOpen(true)}
            disabled={classes.length === 0}
            style={{
              ...ui.btnSecondary,
              borderColor: brand.primary,
              color: brand.primary,
            }}
          >
            <Printer size={14} />
            <span>
              {selectedStudentIds.length > 0
                ? `Print / Download (${selectedStudentIds.length})`
                : 'Download / Print Packet'}
            </span>
          </button>

          <ExportFormatMenu
            onExport={(fmt) => void handleExportClassList(fmt)}
            loadingFormat={exportingFormat}
            disabled={!selectedClass || filteredStudents.length === 0}
            label={`Export (${filteredStudents.length})`}
          />

          <button
            type="button"
            onClick={() => fetchClasses(true, true)}
            disabled={loading || refreshing}
            style={ui.btnPrimary}
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Class List'}</span>
          </button>
        </div>
      </div>

      {/* 3. Main Class List Table Card */}
      <div style={{ ...ui.card, padding: '18px 20px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0, fontSize: fonts.size.lg, fontWeight: 800, color: tokens.textPrimary }}>
                {selectedClass
                  ? `${selectedClass.section_name} • ${selectedClass.subject_title}`
                  : 'Assigned Classes'}
              </h3>
              {selectedClass?.is_adviser && (
                <span style={ui.badge(tokens.primaryLight, brand.primary)}>Class Adviser</span>
              )}
            </div>
            <p style={{ margin: '4px 0 0', fontSize: fonts.size.sm, color: tokens.textSecondary }}>
              {selectedClass
                ? `${selectedClass.grade_level ? `${selectedClass.grade_level} • ` : ''}Room: ${selectedClass.room_number} • Time: ${selectedClass.time_display}`
                : 'View enrolled students, check today’s classroom attendance, and print student QR ID cards.'}
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <ControlSwitch<StatusFilter>
              options={[
                { value: 'ALL', label: 'All' },
                { value: 'PRESENT', label: 'Present' },
                { value: 'LATE', label: 'Late' },
                { value: 'CUTTING', label: 'Absent / Cutting' },
                { value: 'UNSCANNED', label: 'Not Scanned' },
              ]}
              value={statusFilter}
              onChange={setStatusFilter}
              size="sm"
              ariaLabel="Attendance Status Filter"
            />

            <div style={{ position: 'relative', width: '100%', maxWidth: 240 }}>
              <Search
                size={14}
                color={tokens.textMuted}
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                maxLength={60}
                placeholder="Search student or LRN..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ ...ui.input, paddingLeft: 32 }}
              />
            </div>
          </div>
        </div>

        {error && (
          <div
            style={{
              ...ui.subtleBox,
              backgroundColor: tokens.dangerLight,
              borderColor: brand.danger,
              color: brand.danger,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginBottom: 14,
              fontWeight: 600,
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div style={{ padding: '44px 0', textAlign: 'center', color: tokens.textMuted }}>
            <RefreshCw
              size={26}
              className="animate-spin"
              color={brand.primary}
              style={{ margin: '0 auto 8px', display: 'block' }}
            />
            <span style={{ fontSize: fonts.size.base, fontWeight: 600 }}>Loading class list...</span>
          </div>
        ) : classes.length === 0 ? (
          <div style={{ padding: '44px 0', textAlign: 'center' }}>
            <BookOpen size={38} color={tokens.textMuted} style={{ margin: '0 auto 8px', display: 'block' }} />
            <div style={{ fontWeight: 800, color: tokens.textPrimary, fontSize: fonts.size.md }}>
              No Assigned Classes Found
            </div>
            <p style={{ margin: '4px 0 0', fontSize: fonts.size.sm, color: tokens.textMuted }}>
              No class schedules or advisory sections are linked to your profile yet.
            </p>
          </div>
        ) : filteredStudents.length === 0 ? (
          <div style={{ padding: '36px 0', textAlign: 'center', color: tokens.textMuted, fontSize: fonts.size.base }}>
            No students match your current filter. Clear the search box or switch back to All to see the full class list.
          </div>
        ) : (
          <div className="as-scroll-x" style={{ overflowX: 'auto' }}>
            <table className="as-mobile-cards" style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={{ ...ui.th, width: 38, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      aria-label="Select all visible students"
                      checked={
                        filteredStudents.length > 0 &&
                        filteredStudents.every((st) => selectedStudentIds.includes(st.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedStudentIds(filteredStudents.map((st) => st.id).filter(Boolean));
                        } else {
                          setSelectedStudentIds([]);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    />
                  </th>
                  <th style={ui.th}>Student</th>
                  <th style={ui.th}>LRN</th>
                  <th style={ui.th}>Room &amp; Time</th>
                  <th style={ui.th}>QR ID Card</th>
                  <th style={ui.th}>Guardian Contact</th>
                  <th style={ui.th}>Attendance Today</th>
                  <th style={{ ...ui.th, textAlign: 'right' }}>ID Card</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.map((st) => (
                  <tr key={st.id || st.lrn}>
                    <td data-label="Select" style={{ ...ui.td, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${st.name}`}
                        checked={selectedStudentIds.includes(st.id)}
                        onChange={() => toggleStudentSelection(st.id)}
                        style={{ cursor: 'pointer' }}
                      />
                    </td>
                    <td data-label="Student" style={ui.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <ProfileAvatar photoUrl={st.photo_url} name={st.name} size={36} iconSize={17} />
                        <div>
                          <div style={{ fontWeight: 800, color: tokens.textPrimary, fontSize: fonts.size.base }}>
                            {st.name}
                          </div>
                          <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, marginTop: 1 }}>
                            {st.gender}
                            {selectedClass?.grade_level ? ` • ${selectedClass.grade_level}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td data-label="LRN" style={ui.td}>
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '3px 8px',
                          backgroundColor: tokens.bgSurfaceSubtle,
                          borderWidth: 1,
                          borderStyle: 'solid',
                          borderColor: tokens.borderSubtle,
                          borderRadius: 6,
                          fontFamily: fonts.mono,
                          fontSize: fonts.size.sm,
                          fontWeight: 700,
                          color: tokens.textPrimary,
                        }}
                      >
                        <span>{st.lrn}</span>
                        <button
                          type="button"
                          data-compact="true"
                          onClick={() => handleCopy(st.lrn)}
                          title="Copy LRN"
                          aria-label={`Copy LRN ${st.lrn}`}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex' }}
                        >
                          {copiedValue === st.lrn ? (
                            <Check size={12} color={brand.success} />
                          ) : (
                            <Copy size={12} color={tokens.textMuted} />
                          )}
                        </button>
                      </div>
                    </td>

                    <td data-label="Room & Time" style={ui.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: tokens.textPrimary, fontSize: fonts.size.sm }}>
                        <MapPin size={13} color={brand.primary} />
                        <span>{selectedClass?.room_number || '—'}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: fonts.size.xs, color: tokens.textMuted, marginTop: 2 }}>
                        <Clock size={11} />
                        <span>{selectedClass?.time_display || 'Homeroom'}</span>
                      </div>
                    </td>

                    <td data-label="QR ID Card" style={ui.td}>
                      {st.qr_token ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: fonts.size.sm,
                            fontWeight: 700,
                            color: brand.success,
                            fontFamily: fonts.mono,
                          }}
                        >
                          <CreditCard size={13} />
                          <span>{maskQrToken(st.qr_token)}</span>
                        </span>
                      ) : (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: fonts.size.sm,
                            color: tokens.textMuted,
                          }}
                        >
                          <CreditCard size={13} />
                          <span>Not Linked</span>
                        </span>
                      )}
                    </td>

                    <td data-label="Guardian Contact" style={ui.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: fonts.size.sm, color: tokens.textSecondary }}>
                        <Phone size={13} color={tokens.textMuted} />
                        <span>{st.guardian_contact || '—'}</span>
                      </div>
                    </td>

                    <td data-label="Attendance Today" style={ui.td}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {renderStatusPill(st.attendance_status)}
                        {canEditAttendance && (
                          <select
                            aria-label={`Set attendance status for ${st.name}`}
                            disabled={savingStudentId === st.id}
                            value={
                              ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'].includes(st.attendance_status)
                                ? st.attendance_status
                                : ''
                            }
                            onChange={(e) => {
                              if (e.target.value) void handleManualAttendanceChange(st, e.target.value);
                            }}
                            style={{
                              ...ui.input,
                              width: 'auto',
                              padding: '3px 6px',
                              fontSize: '0.70rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <option value="">Mark...</option>
                            <option value="PRESENT">Present</option>
                            <option value="LATE">Late</option>
                            <option value="ABSENT">Absent</option>
                            <option value="EXCUSED">Excused</option>
                          </select>
                        )}
                        {canEditAttendance && st.attendance_record_id && (
                          <button
                            type="button"
                            data-compact="true"
                            disabled={savingStudentId === st.id}
                            onClick={() => handleClearAttendance(st)}
                            title="Clear today's attendance record"
                            aria-label={`Clear attendance record for ${st.name}`}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              color: brand.danger,
                              padding: 2,
                              display: 'inline-flex',
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </td>

                    <td data-label="ID Card" style={{ ...ui.td, textAlign: 'right' }}>
                      <button
                        type="button"
                        onClick={() => setBadgeStudent(st)}
                        title="View or Print Student QR ID Card"
                        aria-label={`Open QR ID card for ${st.name}`}
                        style={{ ...ui.btnSecondary, padding: '6px 8px' }}
                      >
                        <QrCode size={14} color={brand.primary} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 4. Official DepEd Region X Student ID Card Modal */}
      {badgeStudent && (
        <Modal
          isOpen={Boolean(badgeStudent)}
          onClose={() => setBadgeStudent(null)}
          title="Official DepEd Region X Student ID Card"
          maxWidth="760px"
        >
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
            <DepEdStudentIdCard
              cardRef={badgeCardRef}
              studentName={badgeStudent.name}
              lrn={badgeStudent.lrn}
              sectionLabel={`${selectedClass?.grade_level ? `${selectedClass.grade_level} - ` : ''}${selectedClass?.section_name || 'Enrolled Learner'}`}
              schoolName={activeSchoolName}
              schoolYear={school.academic_year}
              school={school}
              photoUrl={badgeStudent.photo_url}
              qrValue={badgeStudent.qr_payload || badgeStudent.lrn}
              guardianContact={badgeStudent.guardian_contact}
              showBack
            />

            <div
              style={{
                width: '100%',
                maxWidth: 664,
                marginTop: 12,
                padding: '8px 14px',
                backgroundColor: tokens.bgSurfaceSubtle,
                border: `1px solid ${tokens.borderSubtle}`,
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: fonts.size.xs,
                color: tokens.textSecondary,
              }}
            >
              <div>
                Card Status:{' '}
                <strong style={{ color: badgeStudent.qr_token ? brand.success : brand.warning }}>
                  {badgeStudent.qr_token ? `Active (${maskQrToken(badgeStudent.qr_token)})` : 'LRN Mode'}
                </strong>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(badgeStudent.lrn)}
                style={{ ...ui.btnSecondary, padding: '4px 9px', fontFamily: fonts.mono }}
                title="Copy LRN"
              >
                <span>LRN: {badgeStudent.lrn}</span>
                {copiedValue === badgeStudent.lrn ? (
                  <Check size={12} color={brand.success} />
                ) : (
                  <Copy size={12} color={tokens.textMuted} />
                )}
              </button>
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button variant="secondary" size="md" type="button" onClick={() => setBadgeStudent(null)}>
                Close
              </Button>
              <IdCardImageMenu
                cardRef={badgeCardRef}
                baseFilename={`DepEd_RegionX_Student_ID_${badgeStudent.name}_${badgeStudent.lrn}`}
                label="Download 1080p Image"
              />
              <ExportFormatMenu
                onExport={async (fmt) => {
                  const sectionText = `${selectedClass?.grade_level ? `${selectedClass.grade_level} - ` : ''}${selectedClass?.section_name || 'Enrolled Learner'}`;
                  setExportingFormat(fmt);
                  try {
                    if (fmt === 'pdf' && badgeCardRef.current) {
                      await exportIdCardElementTo1080pPdf({
                        element: badgeCardRef.current,
                        filename: `DepEd_RegionX_Student_ID_${badgeStudent.lrn}_1080p.pdf`,
                        pageWidthInches: 8.5,
                        pageHeightInches: 11,
                        orientation: 'portrait',
                        marginsInches: [0.45, 0.45, 0.45, 0.45],
                      });
                    } else {
                      await exportStructuredDocument({
                        format: fmt,
                        baseFilename: `DepEd_RegionX_Student_ID_${badgeStudent.lrn}`,
                        formCode: 'STUQR',
                        title: 'Official DepEd Region X Student ID Card',
                        subtitle: `${badgeStudent.name} • LRN: ${badgeStudent.lrn}`,
                        headers: ['Field', 'Details'],
                        rows: [
                          ['Student Full Name', badgeStudent.name],
                          ['12-Digit LRN', badgeStudent.lrn],
                          ['Grade & Section', sectionText],
                          ['School Name', activeSchoolName],
                          ['QR Card Status', badgeStudent.qr_token ? `Active (${maskQrToken(badgeStudent.qr_token)})` : 'LRN Mode'],
                          ['Signed QR Payload', badgeStudent.qr_payload || badgeStudent.lrn],
                        ],
                        school,
                        jsonPayload: badgeStudent,
                        landscape: false,
                      });
                    }
                  } finally {
                    setExportingFormat(null);
                  }
                }}
                onPrint={() => {
                  const sectionText = `${selectedClass?.grade_level ? `${selectedClass.grade_level} - ` : ''}${selectedClass?.section_name || 'Enrolled Learner'}`;
                  printHtmlWithPageSetup(
                    buildStudentQrPassPrintPayload({
                      studentName: badgeStudent.name,
                      lrn: badgeStudent.lrn,
                      sectionLabel: sectionText,
                      schoolName: activeSchoolName,
                      schoolYear: school.academic_year,
                      qrDataUri: buildQrSvgDataUri(badgeStudent.qr_payload || badgeStudent.lrn, 180),
                      photoUrl: badgeStudent.photo_url,
                      statusLabel: badgeStudent.qr_token
                        ? `Active (${maskQrToken(badgeStudent.qr_token)})`
                        : 'LRN Mode',
                      guardianContact: badgeStudent.guardian_contact,
                      school,
                    })
                  );
                }}
                loadingFormat={exportingFormat}
                label="Export Pass"
                variant="primary"
              />
            </div>
          </div>
        </Modal>
      )}
      <BulkIdCardsModal
        isOpen={isBulkIdModalOpen}
        onClose={() => setIsBulkIdModalOpen(false)}
        kind="students"
        schoolName={activeSchoolName}
        visibleStudents={visibleBulkStudents}
        selectedStudentIds={selectedStudentIds}
        onLoadAllStudents={handleLoadAllAssignedClassStudents}
        allScopeLabel="All Students Across My Classes"
      />

      <PrintableExportModal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        title="Download & Print Class Schedule, Class Lists & QR Cards"
        defaultPackType={selectedStudentIds.length > 0 ? 'CLASS_LIST' : 'COMPLETE_TEACHER_PACKET'}
        allowedPackTypes={['COMPLETE_TEACHER_PACKET', 'CLASS_SCHEDULE', 'CLASS_LIST', 'QR_ID_CARDS']}
        initialScope={selectedStudentIds.length > 0 ? 'SELECTED' : 'ALL'}
        preselectedStudentIds={selectedStudentIds}
        preselectedSectionIds={
          selectedStudentIds.length === 0 && selectedClass ? [selectedClass.section_id] : []
        }
        sectionOptions={uniqueSectionOptions}
        isSchoolLeader={isAdmin}
      />
    </div>
  );
};

const statusBadgeStyle = (bg: string, color: string): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  padding: '3px 10px',
  borderRadius: 9999,
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: color,
  backgroundColor: bg,
  color,
  fontSize: '0.68rem',
  fontWeight: 800,
});

export default MyAssignedClassesTab;
