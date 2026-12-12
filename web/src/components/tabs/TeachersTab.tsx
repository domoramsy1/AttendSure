// AttendSure Web - Teachers Tab
// File: D:\AttendSure\web\src\components\tabs\TeachersTab.tsx

/**
 * AttendSure - Teachers & Staff Directory and 1-to-1 Phone Binding Manager
 * File: web/src/components/tabs/TeachersTab.tsx
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import apiClient, { peekApiCache } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import { StatsCard } from '../common/StatsCard';
import { STAFF_DEPARTMENTS_LIST, STAFF_SUFFIX_OPTIONS } from '../common/staffConstants';
import { Pagination, ALL_ROWS_SIZE } from '../common/Pagination';
import { Button } from '../ui/Button';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { exportStructuredDocument } from '../../utils/reportExporters';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import { PrintableExportModal, type SelectableOption } from '../modals/PrintableExportModal';
import { BulkIdCardsModal, type BulkTeacherIdItem } from '../modals/BulkIdCardsModal';
import { useCopyFeedback } from '../../utils/clipboard';
import { formatTime12h, getManilaDateString, getServerNow } from '../../utils/timeFormat';
import { useFieldAvailability } from '../../hooks/useFieldAvailability';
import {
  canManageTeachers as canManageTeachersPerm,
  canResetBoundDevice,
  getCurrentUserFromStorage,
} from '../../utils/permissions';
import { TeachersFilterBar } from './teachers/TeachersFilterBar';
import { TeacherFormModal } from './teachers/TeacherFormModal';
import { TeacherIdPassModal } from './teachers/TeacherIdPassModal';
import {
  DEFAULT_POSITION_GROUPS,
  INITIAL_FORM_DATA,
  cleanInput,
  getInitials,
  getSafeAvatarUrl,
  type PaginatedResponse,
  type StatusFilter,
  type Teacher,
  type TeacherFormState,
} from './teachers/types';
import {
  Users,
  Plus,
  QrCode,
  Pencil,
  Trash2,
  Copy,
  Check,
  Loader2,
  RefreshCw,
  Smartphone,
  ShieldCheck,
  Building2,
  RotateCcw,
  AlertCircle,
  BookOpen,
  Printer,
  CreditCard,
} from 'lucide-react';

export type { Teacher };

const TEACHERS_ENDPOINT = API_ROUTES.accounts.teachers;
const TEACHERS_DROPDOWN_ENDPOINT = API_ROUTES.accounts.teachersDropdown;
const CACHE_STORAGE_KEY = 'attendsure_teachers_directory_cache';
const DEFAULT_DEPARTMENTS = STAFF_DEPARTMENTS_LIST;

const getUserScopedCacheKey = (): string => {
  const scope =
    localStorage.getItem('attendsure_user_id') ||
    localStorage.getItem('attendsure_username') ||
    'default';
  return `${CACHE_STORAGE_KEY}_${scope}`;
};

const readCachedTeacherList = (): { items: Teacher[]; count: number } | null => {
  try {
    const raw = localStorage.getItem(getUserScopedCacheKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { items?: Teacher[]; count?: number };
    if (!Array.isArray(parsed.items)) return null;
    return {
      items: parsed.items,
      count: typeof parsed.count === 'number' ? parsed.count : parsed.items.length,
    };
  } catch {
    return null;
  }
};

const writeCachedTeacherList = (items: Teacher[], count: number): void => {
  try {
    const compact = items.slice(0, 100).map((item) => ({
      ...item,
      photo: item.photo && item.photo.length > 500 ? null : item.photo,
    }));
    localStorage.setItem(
      getUserScopedCacheKey(),
      JSON.stringify({ items: compact, count, savedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota restrictions
  }
};

export const TeachersTab: React.FC = () => {
  const { showAlert, showConfirm } = useAlert();
  const { tokens, brand, fonts, radius, ui } = useTheme();
  const { school, refreshSchool } = useSchool();

  const currentUser = useMemo(() => getCurrentUserFromStorage(), []);
  const canManageTeachers = canManageTeachersPerm(currentUser);
  const canResetPhoneLock = canResetBoundDevice(currentUser);

  const initialCache = useMemo(() => {
    const apiHit = peekApiCache<PaginatedResponse<Teacher> | Teacher[]>(TEACHERS_ENDPOINT, {
      page: 1,
      page_size: 25,
    });
    if (apiHit) {
      if ('results' in apiHit && Array.isArray(apiHit.results)) {
        return { items: apiHit.results, count: apiHit.count };
      }
      if (Array.isArray(apiHit)) {
        return { items: apiHit, count: apiHit.length };
      }
    }
    return readCachedTeacherList();
  }, []);

  const [teacherList, setTeacherList] = useState<Teacher[]>(() => initialCache?.items || []);
  const [directoryDepartments, setDirectoryDepartments] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(() => !initialCache);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const [search, setSearch] = useState<string>('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(() => initialCache?.count || 0);
  const [serverTotalUnfilteredCount, setServerTotalUnfilteredCount] = useState<number | null>(
    () => (typeof initialCache?.count === 'number' ? initialCache.count : null)
  );
  const [serverActiveCount, setServerActiveCount] = useState<number | null>(null);
  const [serverBoundCount, setServerBoundCount] = useState<number | null>(null);

  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingTeacher, setEditingTeacher] = useState<Teacher | null>(null);
  const [inspectingTeacher, setInspectingTeacher] = useState<Teacher | null>(null);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<number[]>([]);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isBulkIdModalOpen, setIsBulkIdModalOpen] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [resettingDeviceId, setResettingDeviceId] = useState<number | null>(null);
  const [formData, setFormData] = useState<TeacherFormState>(INITIAL_FORM_DATA);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [allTeachersDropdown, setAllTeachersDropdown] = useState<Teacher[]>([]);
  const { copiedKey, copy } = useCopyFeedback();

  const teacherOptions = useMemo<SelectableOption[]>(() => {
    const source = allTeachersDropdown.length > 0 ? allTeachersDropdown : teacherList;
    return source.map((t) => ({
      id: t.id,
      label: `${t.full_name || `${t.first_name} ${t.last_name}`} (${t.employee_id})`,
    }));
  }, [allTeachersDropdown, teacherList]);

  const toggleTeacherSelection = (teacherId: number) => {
    setSelectedTeacherIds((prev) =>
      prev.includes(teacherId) ? prev.filter((id) => id !== teacherId) : [...prev, teacherId]
    );
  };

  const mountedRef = useRef<boolean>(true);
  const activeAbortRef = useRef<AbortController | null>(null);
  const prevSearchRef = useRef<string>(search);
  const hasLoadedItemsRef = useRef<boolean>((initialCache?.items.length || 0) > 0);
  const isInteractingRef = useRef<boolean>(false);

  useEffect(() => {
    isInteractingRef.current =
      isModalOpen || Boolean(inspectingTeacher) || isPrintModalOpen || isBulkIdModalOpen;
  }, [isModalOpen, inspectingTeacher, isPrintModalOpen, isBulkIdModalOpen]);

  const handleCopy = useCallback(
    async (text: string, key: string) => {
      const cleanValue = cleanInput(text, 120);
      if (!cleanValue) return;
      await copy(cleanValue, key);
    },
    [copy]
  );

  const loadTeacherList = useCallback(
    async (
      page = 1,
      size = 25,
      query = '',
      deptVal = '',
      statusVal: StatusFilter = 'ALL',
      silent = false,
      bypassCache = false
    ) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;

      const cleanQuery = cleanInput(query, 80);
      const cleanDept = cleanInput(deptVal, 100);
      const isAll = size >= ALL_ROWS_SIZE;

      try {
        if (!silent) {
          if (!hasLoadedItemsRef.current) setLoading(true);
          setRefreshing(true);
        }
        setErrorMessage(null);

        const [listOutcome, dropdownOutcome] = await Promise.allSettled([
          apiClient.get<PaginatedResponse<Teacher> | Teacher[]>(TEACHERS_ENDPOINT, {
            params: {
              page,
              page_size: isAll ? 'ALL' : size,
              search: cleanQuery || undefined,
              department: cleanDept || undefined,
              status: statusVal !== 'ALL' ? statusVal : undefined,
              ...(bypassCache ? { nocache: 1 } : {}),
            },
            signal: controller.signal,
          }),
          apiClient.get<Teacher[]>(TEACHERS_DROPDOWN_ENDPOINT, {
            params: { include_all: 1 },
            signal: controller.signal,
          }),
        ]);

        if (controller.signal.aborted) return;

        if (listOutcome.status === 'fulfilled') {
          const payload = listOutcome.value.data;
          if (payload && !Array.isArray(payload) && Array.isArray(payload.results)) {
            setTeacherList(payload.results);
            hasLoadedItemsRef.current = payload.results.length > 0;
            setTotalCount(payload.count);
            setServerTotalUnfilteredCount(
              typeof payload.total_unfiltered_count === 'number'
                ? payload.total_unfiltered_count
                : statusVal === 'ALL'
                  ? payload.count
                  : null
            );
            setTotalPages(
              payload.total_pages || Math.max(1, Math.ceil(payload.count / (isAll ? 500 : size)))
            );
            setCurrentPage(payload.current_page || page);
            setServerActiveCount(
              typeof payload.active_count === 'number' ? payload.active_count : null
            );
            setServerBoundCount(
              typeof payload.bound_count === 'number' ? payload.bound_count : null
            );
            if (!cleanQuery && !cleanDept && statusVal === 'ALL' && page === 1) {
              writeCachedTeacherList(payload.results, payload.count);
            }
          } else if (Array.isArray(payload)) {
            setTeacherList(payload);
            hasLoadedItemsRef.current = payload.length > 0;
            setTotalCount(payload.length);
            setServerTotalUnfilteredCount(statusVal === 'ALL' ? payload.length : null);
            setTotalPages(1);
            setCurrentPage(1);
            setServerActiveCount(null);
            setServerBoundCount(null);
            if (!cleanQuery && !cleanDept && statusVal === 'ALL') {
              writeCachedTeacherList(payload, payload.length);
            }
          }
          setLastUpdated(formatTime12h(getServerNow()));
        } else {
          const reason = listOutcome.reason as { name?: string; code?: string };
          if (
            reason?.name === 'CanceledError' ||
            reason?.name === 'AbortError' ||
            reason?.code === 'ERR_CANCELED'
          ) {
            return;
          }
          if (!silent) {
            setErrorMessage(
              extractApiError(
                listOutcome.reason,
                'Could not load the teacher directory right now. Please check your connection and try again.'
              )
            );
          }
        }

        if (dropdownOutcome.status === 'fulfilled' && Array.isArray(dropdownOutcome.value.data)) {
          setAllTeachersDropdown(dropdownOutcome.value.data);
          const foundDepts = Array.from(
            new Set(
              dropdownOutcome.value.data
                .map((item) => cleanInput(item.department || '', 100))
                .filter(Boolean)
            )
          ).sort((a, b) => a.localeCompare(b));
          setDirectoryDepartments(foundDepts);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeAbortRef.current?.abort();
    };
  }, []);

  const cleanEmpCheck = cleanInput(formData.employee_id, 50);
  const empAvail = useFieldAvailability({
    enabled: isModalOpen,
    field: 'employee_id',
    value: cleanEmpCheck,
    minLength: 2,
    fallbackMessage: 'This Employee ID is already assigned.',
    excludeId: editingTeacher?.id,
    excludeTeacherId: editingTeacher?.id,
  });

  const cleanEmailCheck = cleanInput(formData.email, 150).toLowerCase();
  const emailFormatErr =
    cleanEmailCheck && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmailCheck)
      ? 'Please enter a valid email address.'
      : '';
  const emailAvail = useFieldAvailability({
    enabled: isModalOpen && Boolean(cleanEmailCheck),
    field: 'email',
    value: cleanEmailCheck,
    formatError: emailFormatErr,
    fallbackMessage: 'This email address is already in use.',
    excludeTeacherId: editingTeacher?.id,
    excludeUserId: editingTeacher?.user,
  });

  const cleanPhoneCheck = cleanInput(formData.contact_number, 30);
  const phoneAvail = useFieldAvailability({
    enabled: isModalOpen && cleanPhoneCheck.replace(/\D/g, '').length >= 10,
    field: 'contact_number',
    value: cleanPhoneCheck,
    minLength: 10,
    fallbackMessage: 'This mobile number is already assigned to another teacher account.',
    excludeId: editingTeacher?.id,
    excludeTeacherId: editingTeacher?.id,
  });

  const liveErrors = {
    employee_id: empAvail.error || undefined,
    email: emailAvail.error || undefined,
    contact_number: phoneAvail.error || undefined,
  };
  const fieldVerified = {
    employee_id: empAvail.verified,
    email: emailAvail.verified,
    contact_number: phoneAvail.verified,
  };
  const checkingCount =
    (empAvail.checking ? 1 : 0) + (emailAvail.checking ? 1 : 0) + (phoneAvail.checking ? 1 : 0);
  const hasLiveErrors = Boolean(
    liveErrors.employee_id || liveErrors.email || liveErrors.contact_number
  );

  useEffect(() => {
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;
    const delay = searchChanged ? 280 : 0;
    const timer = setTimeout(() => {
      setCurrentPage(1);
      void loadTeacherList(1, pageSize, search, departmentFilter, statusFilter, false, false);
    }, delay);
    return () => clearTimeout(timer);
  }, [search, departmentFilter, statusFilter, pageSize, loadTeacherList]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible' && !isInteractingRef.current) {
        void loadTeacherList(currentPage, pageSize, search, departmentFilter, statusFilter, true, true);
      }
    }, 15000);
    return () => clearInterval(intervalId);
  }, [currentPage, pageSize, search, departmentFilter, statusFilter, loadTeacherList]);

  const departmentOptions = useMemo(() => {
    const combined = new Set<string>(DEFAULT_DEPARTMENTS);
    directoryDepartments.forEach((d) => combined.add(d));
    teacherList.forEach((t) => {
      if (t.department?.trim()) combined.add(t.department.trim());
    });
    if (formData.department.trim()) combined.add(formData.department.trim());
    return Array.from(combined).sort((a, b) => a.localeCompare(b));
  }, [directoryDepartments, teacherList, formData.department]);

  const positionGroups = useMemo(() => {
    const knownRanks = new Set(DEFAULT_POSITION_GROUPS.flatMap((g) => g.ranks));
    const currentPos = formData.position.trim();
    if (!currentPos || knownRanks.has(currentPos)) {
      return DEFAULT_POSITION_GROUPS;
    }
    return [{ category: 'Current Assignment', ranks: [currentPos] }, ...DEFAULT_POSITION_GROUPS];
  }, [formData.position]);

  const displayedTeachers = useMemo(() => {
    return teacherList.filter((item) => {
      if (statusFilter === 'ACTIVE') return item.is_active;
      if (statusFilter === 'INACTIVE') return !item.is_active;
      if (statusFilter === 'BOUND') return Boolean(item.bound_device_id);
      if (statusFilter === 'UNBOUND') return !item.bound_device_id;
      return true;
    });
  }, [teacherList, statusFilter]);

  const activeTeachersCount = useMemo(
    () => serverActiveCount ?? teacherList.filter((t) => t.is_active).length,
    [serverActiveCount, teacherList]
  );

  const boundPhonesCount = useMemo(
    () =>
      serverBoundCount ??
      teacherList.filter((t) => Boolean(t.bound_device_id && t.bound_device_id.trim())).length,
    [serverBoundCount, teacherList]
  );

  const uniqueDepartmentCount = useMemo(() => {
    const source =
      directoryDepartments.length > 0 ? directoryDepartments : teacherList.map((t) => t.department);
    return new Set(source.filter(Boolean)).size;
  }, [directoryDepartments, teacherList]);

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage > totalPages) return;
    setCurrentPage(nextPage);
    void loadTeacherList(nextPage, pageSize, search, departmentFilter, statusFilter, false, false);
  };

  const handlePageSizeChange = (nextSize: number) => {
    if (nextSize === pageSize) return;
    setPageSize(nextSize);
    setCurrentPage(1);
  };

  const handleManualRefresh = () => {
    void refreshSchool();
    void loadTeacherList(currentPage, pageSize, search, departmentFilter, statusFilter, false, true);
  };

  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const handleExportTeachers = async (fmt: CanonicalExportFormat | 'print') => {
    setExportingFormat(fmt);
    try {
      const cleanQuery = cleanInput(search, 80);
      const cleanDept = cleanInput(departmentFilter, 100);
      let allMatching: Teacher[] = [];
      let exportPage = 1;
      let maxPages = 1;
      while (exportPage <= maxPages && exportPage <= 50) {
        const res = await apiClient.get<PaginatedResponse<Teacher> | Teacher[]>(TEACHERS_ENDPOINT, {
          params: {
            page: exportPage,
            page_size: 500,
            search: cleanQuery || undefined,
            department: cleanDept || undefined,
            status: statusFilter !== 'ALL' ? statusFilter : undefined,
          },
        });
        const payload = res.data;
        if (Array.isArray(payload)) {
          allMatching.push(...payload);
          break;
        }
        const batch = Array.isArray(payload?.results) ? payload.results : [];
        allMatching.push(...batch);
        const reportedPages = Number(payload?.total_pages || 0);
        const reportedCount = Number(payload?.count || allMatching.length);
        maxPages = reportedPages > 0 ? reportedPages : Math.max(1, Math.ceil(reportedCount / 500));
        if (batch.length === 0 || exportPage >= maxPages) break;
        exportPage += 1;
      }
      if (selectedTeacherIds.length > 0) {
        const picked = new Set(selectedTeacherIds);
        allMatching = allMatching.filter((t) => picked.has(t.id));
      }
      if (allMatching.length === 0) {
        showAlert({
          title: 'Nothing to Export',
          message: 'There are no teacher records matching your current filters.',
          type: 'info',
        });
        return;
      }

      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Teachers_${getManilaDateString(getServerNow())}`,
        formCode: 'TCHDIR',
        title: 'Official School Teachers & Staff Directory',
        subtitle: `Total Records: ${allMatching.length}`,
        headers: [
          'Employee ID',
          'Full Name',
          'Position',
          'Department',
          'Handles Classes',
          'Email',
          'Phone Number',
          'Linked Mobile Device',
          'Status',
        ],
        rows: allMatching.map((t) => [
          t.employee_id,
          t.full_name,
          t.position,
          t.department,
          t.can_handle_classes ?? t.can_teach ? 'YES' : 'NO',
          t.email || '',
          t.contact_number || '',
          t.bound_device_id ? t.device_model || 'Linked Phone' : 'Not Linked',
          t.is_active ? 'ACTIVE' : 'INACTIVE',
        ]),
        school,
        jsonPayload: allMatching,
        landscape: true,
      });
    } catch (err) {
      showAlert({
        title: 'Export Failed',
        message: extractApiError(err, 'Could not export teacher records right now.'),
        type: 'error',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const handleOpenCreate = () => {
    setEditingTeacher(null);
    setFormData(INITIAL_FORM_DATA);
    setPhotoPreview(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (teacher: Teacher) => {
    setEditingTeacher(teacher);
    setFormData({
      employee_id: teacher.employee_id || '',
      first_name: teacher.first_name || '',
      middle_name: teacher.middle_name || '',
      last_name: teacher.last_name || '',
      suffix: teacher.suffix || '',
      position: teacher.position || 'Teacher I',
      department: teacher.department || 'Junior High School',
      contact_number: teacher.contact_number || '',
      email: teacher.email || '',
      can_handle_classes: teacher.can_handle_classes ?? teacher.can_teach ?? true,
      is_active: teacher.is_active ?? true,
      photo: null,
    });
    setPhotoPreview(getSafeAvatarUrl(teacher));
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || checkingCount > 0) return;

    if (hasLiveErrors) {
      showAlert({
        title: 'Duplicate Information Found',
        message:
          liveErrors.employee_id ||
          liveErrors.email ||
          liveErrors.contact_number ||
          'Please fix the highlighted fields before saving.',
        type: 'warning',
      });
      return;
    }

    const cleanEmployeeId = cleanInput(formData.employee_id, 50).toUpperCase();
    const cleanFirstName = cleanInput(formData.first_name, 100);
    const cleanMiddleName = cleanInput(formData.middle_name, 100);
    const cleanLastName = cleanInput(formData.last_name, 100);
    const cleanSuffix = (STAFF_SUFFIX_OPTIONS as readonly string[]).includes(formData.suffix)
      ? formData.suffix
      : '';
    const cleanEmail = cleanInput(formData.email, 150).toLowerCase();
    const cleanPhone = cleanInput(formData.contact_number, 30)
      .replace(/[^\d+\-()\s]/g, '')
      .replace(/[\s()-]/g, '');

    if (!cleanEmployeeId || !cleanFirstName || !cleanLastName) {
      showAlert({
        title: 'Missing Information',
        message: 'Please enter the Employee ID, First Name, and Last Name.',
        type: 'warning',
      });
      return;
    }

    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      showAlert({
        title: 'Invalid Email Address',
        message: 'Please enter a valid email address or leave the email box blank.',
        type: 'warning',
      });
      return;
    }

    setSaving(true);

    const payload: Record<string, unknown> = {
      employee_id: cleanEmployeeId,
      first_name: cleanFirstName,
      middle_name: cleanMiddleName,
      last_name: cleanLastName,
      suffix: cleanSuffix,
      position: cleanInput(formData.position, 100),
      department: cleanInput(formData.department, 100),
      email: cleanEmail,
      contact_number: cleanPhone,
      can_handle_classes: Boolean(formData.can_handle_classes),
      is_active: Boolean(formData.is_active),
    };

    if (formData.photo !== null) {
      if (formData.photo === '') {
        payload.photo = null;
        payload.remove_photo = true;
      } else {
        payload.photo = formData.photo;
      }
    }

    try {
      if (editingTeacher) {
        const res = await apiClient.put<Teacher>(
          `${TEACHERS_ENDPOINT}${editingTeacher.id}/`,
          payload
        );
        setTeacherList((prev) => prev.map((t) => (t.id === editingTeacher.id ? res.data : t)));
        showAlert({
          title: 'Profile Saved',
          message: `Updated details for ${cleanFirstName} ${cleanLastName}.`,
          type: 'success',
        });
      } else {
        const res = await apiClient.post<Teacher>(TEACHERS_ENDPOINT, payload);
        setTeacherList((prev) => [res.data, ...prev]);
        showAlert({
          title: 'Teacher Added',
          message: `${cleanFirstName} ${cleanLastName} has been added to the directory.`,
          type: 'success',
        });
      }
      setIsModalOpen(false);
      void loadTeacherList(currentPage, pageSize, search, departmentFilter, statusFilter, true, true);
    } catch (err: unknown) {
      showAlert({
        title: 'Could Not Save',
        message: extractApiError(
          err,
          'Unable to save this teacher record. Please check the details and try again.'
        ),
        type: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetDeviceBinding = (teacher: Teacher) => {
    showConfirm({
      title: 'Reset Phone Lock',
      message: `Unlink the current mobile phone and signing key lock for ${teacher.full_name}? Their next Phone Lock & Campus GPS Time In will automatically pair their new phone.`,
      confirmLabel: 'Reset Phone Lock',
      isDestructive: false,
      onConfirm: async () => {
        setResettingDeviceId(teacher.id);
        try {
          const res = await apiClient.post<{ message?: string }>(
            `${TEACHERS_ENDPOINT}${teacher.id}/reset-device/`,
            { teacher_id: teacher.id }
          );
          setTeacherList((prev) =>
            prev.map((item) =>
              item.id === teacher.id
                ? { ...item, bound_device_id: null, device_model: null, device_bound_at: null }
                : item
            )
          );
          if (teacher.bound_device_id) {
            setServerBoundCount((prev) => (typeof prev === 'number' ? Math.max(0, prev - 1) : prev));
          }
          if (inspectingTeacher?.id === teacher.id) {
            setInspectingTeacher((prev) =>
              prev
                ? { ...prev, bound_device_id: null, device_model: null, device_bound_at: null }
                : null
            );
          }
          showAlert({
            title: 'Phone Lock Cleared',
            message: res.data?.message || `Cleared the bound phone for ${teacher.full_name}.`,
            type: 'success',
          });
        } catch (err: unknown) {
          showAlert({
            title: 'Reset Failed',
            message: extractApiError(err, 'Could not reset the phone lock for this teacher.'),
            type: 'error',
          });
        } finally {
          setResettingDeviceId(null);
        }
      },
    });
  };

  const promptDelete = (teacher: Teacher) => {
    showConfirm({
      title: 'Remove Teacher',
      message: `Permanently remove ${teacher.full_name || teacher.first_name} (${teacher.employee_id}) from the AttendSure teacher directory?`,
      confirmLabel: 'Remove Teacher',
      isDestructive: true,
      onConfirm: async () => {
        try {
          await apiClient.delete(`${TEACHERS_ENDPOINT}${teacher.id}/`);
          const nextPage = teacherList.length <= 1 && currentPage > 1 ? currentPage - 1 : currentPage;
          setTeacherList((prev) => prev.filter((t) => t.id !== teacher.id));
          setSelectedTeacherIds((prev) => prev.filter((id) => id !== teacher.id));
          if (inspectingTeacher?.id === teacher.id) setInspectingTeacher(null);
          if (nextPage !== currentPage) setCurrentPage(nextPage);
          showAlert({
            title: 'Teacher Removed',
            message: `Removed ${teacher.full_name || teacher.first_name} from the directory.`,
            type: 'info',
          });
          void loadTeacherList(nextPage, pageSize, search, departmentFilter, statusFilter, true, true);
        } catch (err: unknown) {
          showAlert({
            title: 'Could Not Remove',
            message: extractApiError(err, 'Unable to remove this teacher record right now.'),
            type: 'error',
          });
        }
      },
    });
  };

  const actionBtnStyle: React.CSSProperties = {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tokens.borderSubtle,
    backgroundColor: tokens.bgSurfaceSubtle,
    color: tokens.textSecondary,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  };

  const activeSchoolName = school.school_name?.trim() || 'AttendSure School Campus';

  const mapTeacherToBulkIdItem = useCallback((t: Teacher): BulkTeacherIdItem => {
    const fullName =
      t.full_name ||
      [t.first_name, t.middle_name, t.last_name, t.suffix].filter(Boolean).join(' ').trim();
    return {
      id: t.id,
      employeeId: t.employee_id,
      firstName: t.first_name,
      middleName: t.middle_name,
      lastName: t.last_name,
      suffix: t.suffix,
      fullName,
      position: t.position || 'Teacher',
      department: t.department || '',
      contactNumber: t.contact_number || null,
      photoUrl: getSafeAvatarUrl(t),
      qrValue: `ATTENDSURE:TEACHER:${t.employee_id}`,
      phoneStatus: t.bound_device_id
        ? `Bound (${t.device_model || 'Verified Phone'})`
        : 'Phone Lock & Campus GPS Active',
    };
  }, []);

  const visibleBulkTeachers = useMemo<BulkTeacherIdItem[]>(
    () => teacherList.map(mapTeacherToBulkIdItem),
    [teacherList, mapTeacherToBulkIdItem]
  );

  const handleLoadAllTeachersForBulkIds = useCallback(async (): Promise<BulkTeacherIdItem[]> => {
    const allList: Teacher[] = [];
    let page = 1;
    let maxPages = 1;
    while (page <= maxPages && page <= 50) {
      const res = await apiClient.get<PaginatedResponse<Teacher> | Teacher[]>(TEACHERS_ENDPOINT, {
        params: { page, page_size: 500, status: 'ACTIVE' },
      });
      if (Array.isArray(res.data)) {
        allList.push(...res.data);
        break;
      }
      const batch = Array.isArray(res.data?.results) ? res.data.results : [];
      allList.push(...batch);
      const reportedPages = Number(res.data?.total_pages || 0);
      const reportedCount = Number(res.data?.count || allList.length);
      maxPages = reportedPages > 0 ? reportedPages : Math.max(1, Math.ceil(reportedCount / 500));
      if (batch.length === 0 || page >= maxPages) break;
      page += 1;
    }
    const activeOnly = allList.filter((t) => t.is_active !== false);
    return activeOnly.map(mapTeacherToBulkIdItem);
  }, [mapTeacherToBulkIdItem]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
        padding: 'clamp(12px, 2.2vw, 20px)',
        maxWidth: 1400,
        margin: '0 auto',
        fontFamily: fonts.sans,
      }}
    >
      <div
        style={{
          ...ui.card,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          
          <div style={{ minWidth: 0 }}>
            <h2
              style={{
                margin: 0,
                fontSize: fonts.size.lg,
                fontWeight: fonts.weight.extrabold,
                color: tokens.textPrimary,
                fontFamily: fonts.display,
              }}
            >
              Teachers Directory
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: fonts.size.xs, color: tokens.textSecondary }}>
              Manage teacher profiles, class list assignments, and 1-to-1 mobile Time In / Out phone bindings.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {lastUpdated && (
            <span style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontFamily: fonts.mono }}>
              Synced {lastUpdated}
            </span>
          )}
          {selectedTeacherIds.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => setSelectedTeacherIds([])}>
              {selectedTeacherIds.length} Selected &times; Clear
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={handleManualRefresh}
            loading={refreshing}
            icon={<RefreshCw size={13} />}
          >
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setIsBulkIdModalOpen(true)}
            disabled={totalCount === 0}
            icon={<CreditCard size={13} />}
          >
            {selectedTeacherIds.length > 0
              ? `Bulk Employee IDs (${selectedTeacherIds.length})`
              : 'Bulk Employee IDs (1080p)'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setIsPrintModalOpen(true)}
            icon={<Printer size={13} />}
          >
            {selectedTeacherIds.length > 0
              ? `Print / Export (${selectedTeacherIds.length})`
              : 'Print / Export Schedules & Directory'}
          </Button>
          <ExportFormatMenu
            onExport={(fmt) => void handleExportTeachers(fmt)}
            loadingFormat={exportingFormat}
            label={selectedTeacherIds.length > 0 ? `Export (${selectedTeacherIds.length})` : 'Export'}
          />
          {canManageTeachers && (
            <Button variant="primary" size="sm" onClick={handleOpenCreate} icon={<Plus size={14} />}>
              Add Teacher
            </Button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: '10px 14px',
            borderRadius: radius.lg,
            backgroundColor: tokens.dangerLight,
            border: `1px solid ${brand.danger}`,
            color: brand.danger,
            fontSize: fonts.size.sm,
            fontWeight: fonts.weight.bold,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertCircle size={16} />
            {errorMessage}
          </span>
          <Button variant="secondary" size="sm" onClick={handleManualRefresh}>
            Try Again
          </Button>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 205px), 1fr))',
          gap: 12,
        }}
      >
        <StatsCard
          label="Total Teachers"
          value={(serverTotalUnfilteredCount ?? (totalCount || teacherList.length)).toLocaleString()}
          helpText="Registered classroom & school teachers"
          badge={<Users size={17} color={brand.primary} />}
        />
        <StatsCard
          label="Active Teachers"
          value={activeTeachersCount.toLocaleString()}
          valueColor={brand.success}
          helpText="Cleared for daily mobile GPS Time In / Out"
          badge={<ShieldCheck size={17} color={brand.success} />}
        />
        <StatsCard
          label="Mobile Phones Linked"
          value={`${boundPhonesCount} / ${(serverTotalUnfilteredCount ?? (totalCount || teacherList.length)).toLocaleString()}`}
          valueColor={brand.primary}
          helpText="1-to-1 bound for Phone Lock & Campus GPS"
          badge={<Smartphone size={17} color={brand.primary} />}
        />
        <StatsCard
          label="Departments"
          value={uniqueDepartmentCount.toLocaleString()}
          valueColor={brand.secondary}
          helpText="Active school academic units"
          badge={<Building2 size={17} color={brand.secondary} />}
        />
      </div>

      <TeachersFilterBar
        search={search}
        onSearchChange={setSearch}
        departmentFilter={departmentFilter}
        onDepartmentFilterChange={setDepartmentFilter}
        departmentOptions={departmentOptions}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        displayedCount={displayedTeachers.length}
        totalCount={totalCount || teacherList.length}
        pillTotalCount={serverTotalUnfilteredCount ?? totalCount ?? teacherList.length}
        activeTeachersCount={activeTeachersCount}
        boundPhonesCount={boundPhonesCount}
      />

      <div style={{ ...ui.card, padding: 0, overflow: 'hidden' }}>
        <div className="as-scroll-x" style={{ overflowX: 'auto' }}>
          <table className="as-mobile-cards" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr>
                <th style={{ ...ui.th, width: 38, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    aria-label="Select all visible teachers"
                    checked={
                      displayedTeachers.length > 0 &&
                      displayedTeachers.every((t) => selectedTeacherIds.includes(t.id))
                    }
                    onChange={(e) => {
                      const pageIds = displayedTeachers.map((t) => t.id);
                      if (e.target.checked) {
                        setSelectedTeacherIds((prev) => Array.from(new Set([...prev, ...pageIds])));
                      } else {
                        setSelectedTeacherIds((prev) => prev.filter((id) => !pageIds.includes(id)));
                      }
                    }}
                    style={{ cursor: 'pointer' }}
                  />
                </th>
                <th style={{ ...ui.th, width: 54 }}>Photo</th>
                <th style={ui.th}>Employee ID</th>
                <th style={ui.th}>Full Name</th>
                <th style={ui.th}>Position &amp; Department</th>
                <th style={ui.th}>Contact Details</th>
                <th style={ui.th}>Mobile Time In / Out Phone</th>
                <th style={ui.th}>Status</th>
                <th style={{ ...ui.th, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && teacherList.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: 44, textAlign: 'center', color: tokens.textMuted }}>
                    <Loader2
                      className="animate-spin"
                      size={24}
                      style={{ margin: '0 auto 8px', display: 'block', color: brand.primary }}
                    />
                    <span style={{ fontSize: fonts.size.sm, fontWeight: fonts.weight.semibold }}>
                      Loading teacher directory...
                    </span>
                  </td>
                </tr>
              ) : displayedTeachers.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: 44, textAlign: 'center', color: tokens.textMuted }}>
                    <Users size={26} style={{ margin: '0 auto 8px', display: 'block', opacity: 0.6 }} />
                    <div style={{ fontSize: fonts.size.base, fontWeight: fonts.weight.bold, color: tokens.textPrimary }}>
                      No teachers found
                    </div>
                    <div style={{ fontSize: fonts.size.xs, marginTop: 4 }}>
                      Try clearing your search or switching the department filter.
                    </div>
                  </td>
                </tr>
              ) : (
                displayedTeachers.map((teacher) => {
                  const avatarUrl = getSafeAvatarUrl(teacher);
                  const isPhoneLinked = Boolean(teacher.bound_device_id && teacher.bound_device_id.trim());
                  return (
                    <tr key={teacher.id}>
                      <td data-label="Select" style={{ ...ui.td, textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${teacher.full_name}`}
                          checked={selectedTeacherIds.includes(teacher.id)}
                          onChange={() => toggleTeacherSelection(teacher.id)}
                          style={{ cursor: 'pointer' }}
                        />
                      </td>
                      <td data-label="Photo" style={ui.td}>
                        <div
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: '50%',
                            overflow: 'hidden',
                            backgroundColor: tokens.primaryLight,
                            color: brand.primary,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: `1px solid ${tokens.borderSubtle}`,
                            fontWeight: fonts.weight.extrabold,
                            fontSize: fonts.size.xs,
                            flexShrink: 0,
                          }}
                        >
                          {avatarUrl ? (
                            <img
                              src={avatarUrl}
                              alt={teacher.full_name}
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            />
                          ) : (
                            getInitials(teacher.full_name || teacher.first_name)
                          )}
                        </div>
                      </td>

                      <td data-label="Employee ID" style={ui.td}>
                        <button
                          type="button"
                          data-compact="true"
                          onClick={() => void handleCopy(teacher.employee_id, `emp-${teacher.id}`)}
                          title="Copy Employee ID"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '3px 8px',
                            borderRadius: radius.sm,
                            border: `1px solid ${tokens.borderSubtle}`,
                            backgroundColor: tokens.bgSurfaceSubtle,
                            color: tokens.textPrimary,
                            fontFamily: fonts.mono,
                            fontSize: fonts.size.xs,
                            fontWeight: fonts.weight.bold,
                            cursor: 'pointer',
                          }}
                        >
                          {copiedKey === `emp-${teacher.id}` ? (
                            <Check size={11} color={brand.success} />
                          ) : (
                            <Copy size={11} color={tokens.textMuted} />
                          )}
                          <span>{teacher.employee_id}</span>
                        </button>
                      </td>

                      <td data-label="Full Name" style={ui.td}>
                        <div style={{ fontWeight: fonts.weight.bold, color: tokens.textPrimary }}>
                          {teacher.full_name}
                        </div>
                        {(teacher.can_handle_classes ?? teacher.can_teach) && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              marginTop: 3,
                              fontSize: '0.66rem',
                              fontWeight: fonts.weight.bold,
                              color: brand.secondary,
                            }}
                          >
                            <BookOpen size={10} /> Handles Class Lists
                          </span>
                        )}
                      </td>

                      <td data-label="Position & Dept" style={ui.td}>
                        <div style={{ fontWeight: fonts.weight.semibold, color: tokens.textPrimary }}>
                          {teacher.position || 'Teacher'}
                        </div>
                        <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, marginTop: 2 }}>
                          {teacher.department || 'Unassigned Department'}
                        </div>
                      </td>

                      <td data-label="Contact" style={ui.td}>
                        <div style={{ fontSize: fonts.size.sm, color: tokens.textPrimary }}>
                          {teacher.email || '—'}
                        </div>
                        <div style={{ fontSize: fonts.size.xs, color: tokens.textMuted, marginTop: 2 }}>
                          {teacher.contact_number || '—'}
                        </div>
                      </td>

                      <td data-label="Mobile Phone" style={ui.td}>
                        {isPhoneLinked ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={ui.badge(tokens.primaryLight, brand.primary)}>
                              <Smartphone size={11} />
                              {teacher.device_model || 'Phone Linked'}
                            </span>
                            {canResetPhoneLock && (
                              <button
                                type="button"
                                data-compact="true"
                                disabled={resettingDeviceId === teacher.id}
                                onClick={() => handleResetDeviceBinding(teacher)}
                                title="Unlink current phone so teacher can pair a replacement phone"
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 3,
                                  padding: '3px 7px',
                                  borderRadius: radius.sm,
                                  border: `1px solid ${tokens.borderStrong}`,
                                  backgroundColor: tokens.bgSurfaceSubtle,
                                  color: tokens.textSecondary,
                                  fontSize: '0.66rem',
                                  fontWeight: fonts.weight.bold,
                                  cursor: 'pointer',
                                }}
                              >
                                <RotateCcw size={10} />
                                {resettingDeviceId === teacher.id ? 'Resetting...' : 'Reset Lock'}
                              </button>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: fonts.size.xs, color: tokens.textMuted }}>
                            Pairs on first mobile Time In
                          </span>
                        )}
                      </td>

                      <td data-label="Status" style={ui.td}>
                        <span
                          style={ui.badge(
                            teacher.is_active ? tokens.successLight : tokens.dangerLight,
                            teacher.is_active ? brand.success : brand.danger
                          )}
                        >
                          {teacher.is_active ? 'ACTIVE' : 'INACTIVE'}
                        </span>
                      </td>

                      <td data-label="Actions" style={{ ...ui.td, textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => setInspectingTeacher(teacher)}
                            style={actionBtnStyle}
                            title="View Digital Teacher Pass"
                            aria-label={`View digital pass for ${teacher.full_name}`}
                          >
                            <QrCode size={14} />
                          </button>

                          {canManageTeachers && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(teacher)}
                                style={actionBtnStyle}
                                title="Edit Teacher Profile"
                                aria-label={`Edit ${teacher.full_name}`}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => promptDelete(teacher)}
                                style={{ ...actionBtnStyle, color: brand.danger }}
                                title="Remove Teacher"
                                aria-label={`Remove ${teacher.full_name}`}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          totalCount={totalCount}
          pageSize={pageSize}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
          itemLabel="teachers"
          style={{
            backgroundColor: tokens.bgSurface,
            borderTop: `1px solid ${tokens.borderSubtle}`,
          }}
        />
      </div>

      <TeacherFormModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        editingTeacher={editingTeacher}
        formData={formData}
        onChangeForm={setFormData}
        photoPreview={photoPreview}
        onPhotoPreviewChange={setPhotoPreview}
        departmentOptions={departmentOptions}
        positionGroups={positionGroups}
        liveErrors={liveErrors}
        fieldVerified={fieldVerified}
        checkingCount={checkingCount}
        hasLiveErrors={hasLiveErrors}
        saving={saving}
        onSubmit={handleSubmit}
        onPhotoValidationError={(msg) =>
          showAlert({ title: 'Invalid Image', message: msg, type: 'error' })
        }
      />

      <TeacherIdPassModal
        teacher={inspectingTeacher}
        schoolName={activeSchoolName}
        canResetPhoneLock={canResetPhoneLock}
        resettingDeviceId={resettingDeviceId}
        onResetDeviceBinding={handleResetDeviceBinding}
        onClose={() => setInspectingTeacher(null)}
      />

      <BulkIdCardsModal
        isOpen={isBulkIdModalOpen}
        onClose={() => setIsBulkIdModalOpen(false)}
        kind="teachers"
        schoolName={activeSchoolName}
        visibleTeachers={visibleBulkTeachers}
        selectedTeacherIds={selectedTeacherIds}
        onLoadAllTeachers={handleLoadAllTeachersForBulkIds}
      />

      <PrintableExportModal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        title="Print & Download Teacher Directory, Schedules & Packets"
        defaultPackType="TEACHER_DIRECTORY"
        allowedPackTypes={['TEACHER_DIRECTORY', 'CLASS_SCHEDULE', 'COMPLETE_TEACHER_PACKET']}
        initialScope={selectedTeacherIds.length > 0 ? 'SELECTED' : 'ALL'}
        preselectedTeacherIds={selectedTeacherIds}
        teacherOptions={teacherOptions}
        isSchoolLeader={true}
      />
    </div>
  );
};

export default TeachersTab;
