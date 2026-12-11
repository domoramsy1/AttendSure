// AttendSure Web - Gate Passes Tab
// File: D:\AttendSure\web\src\components\tabs\GatePassesTab.tsx

/**
 * AttendSure - Campus Exit & Official Travel Passes (Strict 3NF Lifecycle)
 * File: web/src/components/tabs/GatePassesTab.tsx
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import apiClient, { peekApiCache, resolveMediaUrl } from '../../api/client';
import { API_ROUTES, escapeHtml, extractApiError } from '../../api/routes';
import { notifyNotificationsUpdated } from '../../types/notifications';
import { useSchool } from '../../context/SchoolContext';
import { useTheme } from '../../context/ThemeContext';
import { SEAL_COLORS } from '../../theme/tokens';
import { ModuleTableLayout } from './ModuleTableLayout';
import { Pagination } from '../common/Pagination';
import { QrCodeSvg, buildQrSvgDataUri } from '../common/QrCodeSvg';
import { DEFAULT_PAGE_SETUP } from '../../types/pageSetup';
import {
  exportStructuredDocument,
  printHtmlWithPageSetup,
  resolveDmosLogoUrls,
} from '../../utils/reportExporters';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { StatusBadge } from '../common/StatusBadge';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { useAlert } from '../../context/AlertContext';
import {
  canApproveOrCancelLocatorSlip,
  canIssueStudentExitPass,
  getCurrentUserFromStorage,
} from '../../utils/permissions';
import {
  formatDateTime12h,
  getServerNow,
  getServerNowMs,
  manilaDateTimeInputToIso,
  toManilaDateTimeInputValue,
} from '../../utils/timeFormat';
import { CheckCircle2, ShieldCheck, QrCode, FileText, Plus, ExternalLink, Edit2, Trash2, XCircle } from 'lucide-react';

interface ExitPassItem {
  id: number;
  pass_number: string;
  pass_scope: 'STUDENT' | 'TEACHER';
  enrollment?: number | null;
  student?: number | null;
  student_id?: number | null;
  student_name?: string;
  student_lrn?: string;
  teacher?: number | null;
  teacher_name?: string;
  teacher_employee_id?: string;
  pass_type: string;
  reason: string;
  destination?: string;
  issued_at: string;
  valid_until: string;
  returned_at?: string | null;
  is_cancelled?: boolean;
  is_approved?: boolean;
  approved_by_name?: string;
  approved_at?: string | null;
  pass_status: 'PENDING_APPROVAL' | 'ACTIVE' | 'RETURNED' | 'OVERDUE' | 'CANCELLED';
  status?: 'PENDING_APPROVAL' | 'ACTIVE' | 'RETURNED' | 'OVERDUE' | 'CANCELLED';
  attachment_url?: string | null;
  issued_by?: number | null;
  issued_by_name?: string;
}

const PASS_STATUS_LABELS: Record<string, string> = {
  ALL: 'All',
  PENDING_APPROVAL: 'Pending Approval',
  ACTIVE: 'Active',
  RETURNED: 'Returned',
  OVERDUE: 'Overdue',
  CANCELLED: 'Cancelled',
};

interface StudentOption {
  id: number;
  lrn: string;
  full_name: string;
}

interface TeacherOption {
  id: number;
  employee_id?: string;
  full_name: string;
  department?: string;
}

const sanitizeInput = (raw: string, maxLength = 250): string =>
  String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLength);

const isSafeProofUrl = (url?: string | null): boolean => {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  return trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('/media/');
};

export const GatePassesTab: React.FC = () => {
  const { school } = useSchool();
  const { showAlert, showConfirm } = useAlert();
  const { tokens, brand, ui } = useTheme();

  const currentUser = getCurrentUserFromStorage();
  const isLeader = canApproveOrCancelLocatorSlip(currentUser);
  const canIssueStudentPass = canIssueStudentExitPass(currentUser);

  const [passes, setPasses] = useState<ExitPassItem[]>(() => {
    const cached = peekApiCache<any>(API_ROUTES.attendance.exitPasses);
    return cached?.results ?? (Array.isArray(cached) ? cached : []);
  });
  const [loading, setLoading] = useState<boolean>(() => !peekApiCache(API_ROUTES.attendance.exitPasses));
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [totalCount, setTotalCount] = useState<number>(() => {
    const cached = peekApiCache<any>(API_ROUTES.attendance.exitPasses);
    return Number(cached?.count ?? (Array.isArray(cached) ? cached.length : 0));
  });
  const [totalPages, setTotalPages] = useState<number>(() => {
    const cached = peekApiCache<any>(API_ROUTES.attendance.exitPasses);
    return Number(cached?.total_pages ?? 1);
  });

  const [selectedPass, setSelectedPass] = useState<ExitPassItem | null>(null);
  const [editingPass, setEditingPass] = useState<ExitPassItem | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyPassId, setBusyPassId] = useState<number | null>(null);

  const [students, setStudents] = useState<StudentOption[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [loadingTeachers, setLoadingTeachers] = useState(false);
  const [passScope, setPassScope] = useState<'STUDENT' | 'TEACHER'>('STUDENT');

  const [formData, setFormData] = useState({
    student_id: '',
    teacher_id: '',
    pass_type: 'Clinic / Medical Clearance',
    destination: '',
    reason: '',
    valid_until: '',
  });
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [clearExistingProof, setClearExistingProof] = useState(false);

  const passesAbortRef = useRef<AbortController | null>(null);
  const studentsAbortRef = useRef<AbortController | null>(null);
  const teachersAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(sanitizeInput(search, 80));
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    return () => {
      passesAbortRef.current?.abort();
      studentsAbortRef.current?.abort();
      teachersAbortRef.current?.abort();
    };
  }, []);

  const fetchPasses = useCallback(
    async (bypassCache = false) => {
      passesAbortRef.current?.abort();
      const controller = new AbortController();
      passesAbortRef.current = controller;

      const baseParams = {
        search: debouncedSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        page,
        page_size: pageSize,
      };
      const cached = !bypassCache ? peekApiCache<any>(API_ROUTES.attendance.exitPasses, baseParams) : undefined;
      if (cached) {
        const cachedList = cached?.results ?? (Array.isArray(cached) ? cached : []);
        setPasses(cachedList);
        setTotalCount(Number(cached?.count ?? cachedList.length));
        setTotalPages(Number(cached?.total_pages ?? Math.max(1, Math.ceil((Number(cached?.count ?? cachedList.length) || 0) / pageSize))));
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await apiClient.get<any>(API_ROUTES.attendance.exitPasses, {
          params: {
            ...baseParams,
            ...(bypassCache ? { nocache: 1 } : {}),
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const list = res.data?.results ?? (Array.isArray(res.data) ? res.data : []);
        const count = Number(res.data?.count ?? list.length);
        setPasses(list);
        setTotalCount(count);
        setTotalPages(Number(res.data?.total_pages ?? Math.max(1, Math.ceil((count || 0) / pageSize))));
      } catch (err: unknown) {
        const anyErr = err as { name?: string; code?: string };
        if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
          return;
        }
        setError(extractApiError(err, 'Failed to fetch exit passes.'));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [debouncedSearch, statusFilter, page, pageSize]
  );

  useEffect(() => {
    void fetchPasses(false);
  }, [fetchPasses]);

  const fetchStudents = async () => {
    studentsAbortRef.current?.abort();
    const controller = new AbortController();
    studentsAbortRef.current = controller;

    const cached = peekApiCache<any>(API_ROUTES.students.dropdown);
    if (cached) {
      setStudents(cached?.results ?? (Array.isArray(cached) ? cached : []));
      setLoadingStudents(false);
    } else {
      setLoadingStudents(true);
    }

    try {
      const res = await apiClient.get<any>(API_ROUTES.students.dropdown, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setStudents(res.data?.results ?? (Array.isArray(res.data) ? res.data : []));
    } catch {
      if (!controller.signal.aborted) setStudents([]);
    } finally {
      if (!controller.signal.aborted) setLoadingStudents(false);
    }
  };

  const fetchTeachers = async () => {
    teachersAbortRef.current?.abort();
    const controller = new AbortController();
    teachersAbortRef.current = controller;

    const cached = peekApiCache<any>(API_ROUTES.accounts.teachersDropdown);
    if (cached) {
      setTeachers(cached?.results ?? (Array.isArray(cached) ? cached : []));
      setLoadingTeachers(false);
    } else {
      setLoadingTeachers(true);
    }

    try {
      const res = await apiClient.get<any>(API_ROUTES.accounts.teachersDropdown, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setTeachers(res.data?.results ?? (Array.isArray(res.data) ? res.data : []));
    } catch {
      if (!controller.signal.aborted) setTeachers([]);
    } finally {
      if (!controller.signal.aborted) setLoadingTeachers(false);
    }
  };

  const toInputDate = (d: Date) => toManilaDateTimeInputValue(d);

  const handleOpenCreateModal = (scope: 'STUDENT' | 'TEACHER') => {
    setEditingPass(null);
    setPassScope(scope);
    const now = getServerNow();
    const defaultTeacherId =
      scope === 'TEACHER' && isLeader && currentUser.teacher_id
        ? String(currentUser.teacher_id)
        : '';
    setFormData({
      student_id: '',
      teacher_id: defaultTeacherId,
      pass_type: scope === 'STUDENT' ? 'Clinic / Medical Clearance' : 'Official Travel Order',
      destination: '',
      reason: '',
      valid_until: toInputDate(new Date(now.getTime() + 4 * 3600000)),
    });
    setAttachedFile(null);
    setClearExistingProof(false);
    if (scope === 'STUDENT') void fetchStudents();
    if (scope === 'TEACHER' && isLeader) void fetchTeachers();
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (pass: ExitPassItem) => {
    const linkedStudentId = pass.student ?? pass.student_id;
    const resolvedScope: 'STUDENT' | 'TEACHER' = pass.pass_scope || (linkedStudentId ? 'STUDENT' : 'TEACHER');
    setEditingPass(pass);
    setPassScope(resolvedScope);
    const toDt = pass.valid_until ? new Date(pass.valid_until) : new Date(getServerNowMs() + 4 * 3600000);
    setFormData({
      student_id: linkedStudentId ? String(linkedStudentId) : '',
      teacher_id: pass.teacher ? String(pass.teacher) : '',
      pass_type: pass.pass_type || '',
      destination: pass.destination || '',
      reason: pass.reason || '',
      valid_until: isNaN(toDt.getTime()) ? toInputDate(new Date(getServerNowMs() + 4 * 3600000)) : toInputDate(toDt),
    });
    setAttachedFile(null);
    setClearExistingProof(false);
    if (resolvedScope === 'STUDENT') void fetchStudents();
    if (resolvedScope === 'TEACHER' && isLeader) void fetchTeachers();
    setIsModalOpen(true);
  };

  const handleSubmitPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (attachedFile && attachedFile.size > 2 * 1024 * 1024) {
      showAlert({ title: 'File Too Large', message: 'Attachment must be 2 MB or smaller.', type: 'warning' });
      return;
    }

    setSubmitting(true);
    try {
      const cleanPassType = sanitizeInput(formData.pass_type, 60);
      const cleanReason = sanitizeInput(formData.reason, 500);
      const cleanDest = sanitizeInput(formData.destination, 200);
      if (!cleanPassType || !cleanReason) {
        showAlert({ title: 'Details Required', message: 'Please enter a valid pass type and reason.', type: 'warning' });
        setSubmitting(false);
        return;
      }

      const payload = new FormData();
      payload.append('pass_scope', passScope);
      payload.append('pass_type', cleanPassType);
      payload.append('destination', cleanDest);
      payload.append('reason', cleanReason);
      payload.append('valid_until', manilaDateTimeInputToIso(formData.valid_until));
      if (attachedFile) {
        payload.append('attachment', attachedFile);
      } else if (editingPass && clearExistingProof) {
        payload.append('clear_proof', 'true');
      }

      if (passScope === 'STUDENT') {
        if (!formData.student_id) {
          showAlert({ title: 'Student Required', message: 'Please select a student.', type: 'warning' });
          setSubmitting(false);
          return;
        }
        payload.append('student_id', formData.student_id);
      } else if (isLeader) {
        if (!formData.teacher_id) {
          showAlert({
            title: 'Teacher Required',
            message: 'Please select an active teacher for this official locator slip.',
            type: 'warning',
          });
          setSubmitting(false);
          return;
        }
        payload.append('teacher', formData.teacher_id);
      }

      if (editingPass) {
        await apiClient.patch(`${API_ROUTES.attendance.exitPasses}${editingPass.id}/`, payload, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        showAlert({ title: 'Pass Updated', message: `Exit pass #${editingPass.pass_number} updated.`, type: 'success' });
      } else {
        const res = await apiClient.post(API_ROUTES.attendance.exitPasses, payload, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
        const pendingApproval =
          passScope === 'TEACHER' &&
          (res.data?.pass_status === 'PENDING_APPROVAL' ||
            res.data?.is_approved === false ||
            !isLeader);
        showAlert({
          title:
            passScope === 'TEACHER'
              ? pendingApproval
                ? 'Locator Slip Submitted for Approval'
                : 'Teacher Travel Pass Issued'
              : 'Student Exit Pass Issued',
          message: pendingApproval
            ? 'Your official locator slip was sent to your school leader for approval. Campus boundary exemption begins once approved.'
            : 'Pass saved and active. Campus checks will automatically recognize this approved departure until the scheduled return time.',
          type: 'success',
        });
      }

      setIsModalOpen(false);
      setEditingPass(null);
      await fetchPasses(true);
      notifyNotificationsUpdated();
    } catch (err: unknown) {
      showAlert({ title: 'Submission Error', message: extractApiError(err, 'Unable to save exit pass.'), type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkReturned = async (passId: number) => {
    if (busyPassId !== null) return;
    setBusyPassId(passId);
    try {
      await apiClient.post(`${API_ROUTES.attendance.exitPasses}${passId}/mark-returned/`);
      if (selectedPass?.id === passId) setSelectedPass(null);
      showAlert({ title: 'Return Recorded', message: 'Welcome back — return to campus has been recorded.', type: 'success' });
      await fetchPasses(true);
      notifyNotificationsUpdated();
    } catch (err: unknown) {
      showAlert({ title: 'Notice', message: extractApiError(err, 'Failed to mark pass as returned.'), type: 'warning' });
    } finally {
      setBusyPassId(null);
    }
  };

  const handleApprovePass = async (pass: ExitPassItem) => {
    if (!isLeader || busyPassId !== null) return;
    setBusyPassId(pass.id);
    try {
      await apiClient.post(`${API_ROUTES.attendance.exitPasses}${pass.id}/approve/`);
      if (selectedPass?.id === pass.id) setSelectedPass(null);
      showAlert({
        title: 'Locator Slip Approved',
        message: `Official Locator Slip #${pass.pass_number} approved.`,
        type: 'success',
      });
      await fetchPasses(true);
      notifyNotificationsUpdated();
    } catch (err: unknown) {
      showAlert({ title: 'Approval Failed', message: extractApiError(err, 'Failed to approve locator slip.'), type: 'error' });
    } finally {
      setBusyPassId(null);
    }
  };

  const handleCancelPass = (pass: ExitPassItem) => {
    showConfirm({
      title: 'Cancel Exit Pass',
      message: `Cancel pass #${pass.pass_number}?`,
      confirmLabel: 'Cancel Pass',
      isDestructive: true,
      onConfirm: async () => {
        setBusyPassId(pass.id);
        try {
          await apiClient.post(`${API_ROUTES.attendance.exitPasses}${pass.id}/cancel/`);
          if (selectedPass?.id === pass.id) setSelectedPass(null);
          showAlert({ title: 'Pass Cancelled', message: `Pass #${pass.pass_number} cancelled.`, type: 'info' });
          await fetchPasses(true);
          notifyNotificationsUpdated();
        } catch (err: unknown) {
          showAlert({ title: 'Error', message: extractApiError(err, 'Failed to cancel pass.'), type: 'error' });
        } finally {
          setBusyPassId(null);
        }
      },
    });
  };

  const handleDeletePass = (pass: ExitPassItem) => {
    showConfirm({
      title: 'Delete Exit Pass',
      message: `Permanently delete pass #${pass.pass_number}?`,
      confirmLabel: 'Delete',
      isDestructive: true,
      onConfirm: async () => {
        setBusyPassId(pass.id);
        try {
          await apiClient.delete(`${API_ROUTES.attendance.exitPasses}${pass.id}/`);
          const shouldStepBack = passes.length <= 1 && page > 1;
          setPasses((prev) => prev.filter((item) => item.id !== pass.id));
          if (selectedPass?.id === pass.id) setSelectedPass(null);
          if (editingPass?.id === pass.id) {
            setEditingPass(null);
            setIsModalOpen(false);
          }
          showAlert({ title: 'Pass Deleted', message: `Pass #${pass.pass_number} removed.`, type: 'success' });
          if (shouldStepBack) {
            setPage(page - 1);
          } else {
            await fetchPasses(true);
          }
          notifyNotificationsUpdated();
        } catch (err: unknown) {
          showAlert({ title: 'Delete Failed', message: extractApiError(err, 'Could not delete pass.'), type: 'error' });
        } finally {
          setBusyPassId(null);
        }
      },
    });
  };

  const resolveStatus = (p: ExitPassItem) => p.pass_status || p.status || 'ACTIVE';
  const [exportingPassFmt, setExportingPassFmt] = useState<string | null>(null);
  const passLogos = resolveDmosLogoUrls(school);

  const handleExportPassTable = async (fmt: CanonicalExportFormat | 'print') => {
    if (passes.length === 0) {
      showAlert({ title: 'Empty Export', message: 'No exit passes available to export.', type: 'info' });
      return;
    }
    setExportingPassFmt(fmt);
    try {
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Exit_Passes_${statusFilter.toLowerCase()}`,
        formCode: 'EXITPASS',
        title: 'Official Campus Exit & Travel Passes Log',
        subtitle: `Filter: ${PASS_STATUS_LABELS[statusFilter] || statusFilter} | Records: ${passes.length}`,
        headers: ['Pass #', 'Scope', 'Bearer Name', 'LRN / Emp ID', 'Category', 'Destination', 'Reason', 'Issued By', 'Valid Until', 'Status'],
        rows: passes.map((p) => [
          p.pass_number,
          p.pass_scope,
          p.pass_scope === 'STUDENT' ? p.student_name || '—' : p.teacher_name || '—',
          p.pass_scope === 'STUDENT' ? p.student_lrn || '—' : p.teacher_employee_id || '—',
          p.pass_type,
          p.destination || '—',
          p.reason,
          p.issued_by_name || 'School Staff',
          formatDateTime12h(p.valid_until),
          PASS_STATUS_LABELS[resolveStatus(p)] || resolveStatus(p),
        ]),
        school,
        jsonPayload: passes,
        landscape: true,
      });
    } catch (err) {
      showAlert({ title: 'Export Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingPassFmt(null);
    }
  };

  const handleExportSingleSlip = async (pass: ExitPassItem, fmt: CanonicalExportFormat) => {
    const statusCode = resolveStatus(pass);
    const statusLabel = PASS_STATUS_LABELS[statusCode] || statusCode;
    const bearerName = pass.pass_scope === 'STUDENT' ? pass.student_name || '—' : pass.teacher_name || '—';
    const bearerId =
      pass.pass_scope === 'STUDENT'
        ? pass.student_lrn || '—'
        : pass.teacher_employee_id || '—';
    setExportingPassFmt(fmt);
    try {
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Exit_Slip_${pass.pass_number}`,
        formCode: 'EXITSLIP',
        title: 'Official Campus Exit Clearance Slip',
        subtitle: `Pass #: ${pass.pass_number} | Status: ${statusLabel}`,
        headers: ['Field', 'Details'],
        rows: [
          ['Pass Number', pass.pass_number],
          ['Pass Scope', pass.pass_scope],
          ['Bearer Name', bearerName],
          [pass.pass_scope === 'STUDENT' ? 'LRN' : 'Employee ID', bearerId],
          ['Category', pass.pass_type],
          ['Destination', pass.destination || '—'],
          ['Reason', pass.reason],
          ['Issued By', pass.issued_by_name || 'School Staff'],
          ...(pass.pass_scope === 'TEACHER' && pass.approved_by_name ? [['Approved By', pass.approved_by_name]] : []),
          ['Valid Until', formatDateTime12h(pass.valid_until)],
          ['Status', statusLabel],
          ['QR Verification Code', `ATTENDSURE-PASS:${pass.pass_number}`],
        ],
        school,
        jsonPayload: pass,
        landscape: false,
      });
    } catch (err) {
      showAlert({ title: 'Export Failed', message: extractApiError(err), type: 'error' });
    } finally {
      setExportingPassFmt(null);
    }
  };

  const handlePrintSlip = (pass: ExitPassItem) => {
    const statusCode = resolveStatus(pass);
    const statusLabel = PASS_STATUS_LABELS[statusCode] || statusCode;
    const bearerName = pass.pass_scope === 'STUDENT' ? pass.student_name || '—' : pass.teacher_name || '—';
    const bearerId =
      pass.pass_scope === 'STUDENT'
        ? `LRN: ${pass.student_lrn || '—'}`
        : `Emp ID: ${pass.teacher_employee_id || '—'}`;
    const qrUri = buildQrSvgDataUri(`ATTENDSURE-PASS:${pass.pass_number}`, 140);
    const leftLogoTag = passLogos.left
      ? `<img src="${escapeHtml(passLogos.left)}" alt="DepEd Seal" style="width:32px;height:32px;object-fit:contain;" />`
      : '<div style="width:32px;"></div>';
    const rightLogoTag = passLogos.right
      ? `<img src="${escapeHtml(passLogos.right)}" alt="DepEd Logo" style="width:36px;height:28px;object-fit:contain;" />`
      : '<div style="width:32px;"></div>';
    const footLogoTag = passLogos.footer
      ? `<img src="${escapeHtml(passLogos.footer)}" alt="School Emblem" style="width:22px;height:22px;object-fit:contain;" />`
      : '';
    const bodyHtml = `
      <div style="display:flex;justify-content:center;padding:12px;">
        <div class="id-pass-card" style="width:340px;background:${SEAL_COLORS.white};border:2px solid ${SEAL_COLORS.ink};border-radius:8px;padding:16px;text-align:center;color:${SEAL_COLORS.ink};">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
            ${leftLogoTag}
            <div style="flex:1;text-align:center;">
              <div style="font-size:9px;font-weight:800;color:${SEAL_COLORS.mutedBorder};">DEPARTMENT OF EDUCATION</div>
              <div style="font-size:13px;font-weight:900;color:${SEAL_COLORS.ink};margin-top:1px;">${escapeHtml(school.school_name || 'ATTENDSURE CAMPUS')}</div>
              <div style="font-size:10.5px;font-weight:800;color:${SEAL_COLORS.navy};margin-top:2px;">OFFICIAL EXIT CLEARANCE SLIP</div>
            </div>
            ${rightLogoTag}
          </div>
          <div style="font-size:10px;color:${SEAL_COLORS.mutedBorder};font-family:monospace;margin-top:2px;">Pass #: ${escapeHtml(pass.pass_number)}</div>
          <div style="border-top:1px dashed ${SEAL_COLORS.border};border-bottom:1px dashed ${SEAL_COLORS.border};padding:10px 0;margin:10px 0;">
            <div style="font-size:10px;color:${SEAL_COLORS.mutedBorder};">Bearer Name</div>
            <div style="font-size:15px;font-weight:800;color:${SEAL_COLORS.ink};">${escapeHtml(bearerName)}</div>
            <div style="font-size:10px;color:${SEAL_COLORS.mutedBorder};margin-top:2px;">${escapeHtml(bearerId)}</div>
            ${pass.destination ? `<div style="font-size:11px;color:${SEAL_COLORS.navy};font-weight:700;margin-top:4px;">Destination: ${escapeHtml(pass.destination)}</div>` : ''}
            <div style="font-size:11px;color:${SEAL_COLORS.ink};margin-top:4px;"><strong>Category:</strong> ${escapeHtml(pass.pass_type)}</div>
            <div style="font-size:11px;color:${SEAL_COLORS.ink};margin-top:2px;"><strong>Reason:</strong> ${escapeHtml(pass.reason)}</div>
          </div>
          <div style="margin:8px auto;">
            <img src="${qrUri}" width="136" height="136" alt="Exit Pass QR" style="display:block;margin:0 auto;" />
          </div>
          <div style="font-size:10px;color:${SEAL_COLORS.ink};text-align:left;border-top:1px solid ${SEAL_COLORS.subtleBorder};padding-top:8px;line-height:1.5;">
            <div><strong>Issued By:</strong> ${escapeHtml(pass.issued_by_name || 'School Staff')}</div>
            ${pass.pass_scope === 'TEACHER' && pass.approved_by_name ? `<div><strong>Approved By:</strong> ${escapeHtml(pass.approved_by_name)}</div>` : ''}
            <div><strong>Valid Until:</strong> ${escapeHtml(formatDateTime12h(pass.valid_until))}</div>
            <div><strong>Status:</strong> <strong>${escapeHtml(statusLabel)}</strong></div>
          </div>
          ${footLogoTag ? `<div style="margin-top:8px;padding-top:6px;border-top:1px solid ${SEAL_COLORS.subtleBorder};display:flex;align-items:center;justify-content:center;gap:6px;font-size:9px;color:${SEAL_COLORS.mutedBorder};">${footLogoTag}<span>${escapeHtml(school.school_name || 'AttendSure')}</span></div>` : ''}
        </div>
      </div>`;

    printHtmlWithPageSetup({
      title: `Exit Pass ${pass.pass_number}`,
      bodyHtml,
      pageConfig: {
        ...DEFAULT_PAGE_SETUP,
        orientation: 'portrait',
        paperSize: 'a4',
      },
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 'clamp(14px, 2.5vw, 24px)', boxSizing: 'border-box', width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, backgroundColor: tokens.bgSurface, padding: 14, borderRadius: 12, border: `1px solid ${tokens.borderSubtle}` }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {['ALL', 'PENDING_APPROVAL', 'ACTIVE', 'RETURNED', 'OVERDUE', 'CANCELLED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              style={{
                padding: '6px 14px',
                borderRadius: 20,
                fontSize: '0.74rem',
                fontWeight: 700,
                cursor: 'pointer',
                border: `1px solid ${statusFilter === st ? brand.buttonBg : tokens.borderStrong}`,
                backgroundColor: statusFilter === st ? brand.buttonBg : tokens.bgSurfaceSubtle,
                color: statusFilter === st ? tokens.onPrimary : tokens.textSecondary,
              }}
            >
              {PASS_STATUS_LABELS[st] || st}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <ExportFormatMenu
            onExport={(fmt) => void handleExportPassTable(fmt)}
            onPrint={() => void handleExportPassTable('print')}
            loadingFormat={exportingPassFmt}
            disabled={passes.length === 0}
            label="Export Passes"
          />
          <Button variant="secondary" size="md" type="button" onClick={() => handleOpenCreateModal('TEACHER')}>
            <FileText size={15} style={{ marginRight: 6 }} /> Request Locator Slip
          </Button>
          {canIssueStudentPass && (
            <Button variant="primary" size="md" type="button" onClick={() => handleOpenCreateModal('STUDENT')}>
              <Plus size={15} style={{ marginRight: 6 }} /> Issue Student Exit Pass
            </Button>
          )}
        </div>
      </div>

      <ModuleTableLayout
        title="Exit & Official Travel Passes"
        subtitle="Authorized departures for students and teachers. Active passes prevent false teacher loafing and student cutting alerts."
        searchPlaceholder="Search pass #, student, teacher, destination, reason..."
        searchValue={search}
        onSearchChange={setSearch}
        loading={loading}
        error={error}
        data={passes}
        keyExtractor={(p) => p.id}
        pagination={
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            totalCount={totalCount}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
            itemLabel="passes"
            disabled={loading}
          />
        }
        columns={[
          {
            header: 'Pass Reference #',
            render: (p) => (
              <div>
                <strong style={{ fontFamily: 'monospace', color: brand.primary }}>{p.pass_number}</strong>
                <div style={{ fontSize: '0.68rem', color: tokens.textMuted }}>{p.pass_scope} PASS</div>
              </div>
            ),
          },
          {
            header: 'Authorized Bearer',
            render: (p) => (
              <div>
                <strong style={{ color: tokens.textPrimary, fontSize: '0.86rem' }}>
                  {p.pass_scope === 'STUDENT' ? p.student_name : p.teacher_name}
                </strong>
                <div style={{ fontSize: '0.68rem', color: tokens.textSecondary }}>
                  {p.pass_scope === 'STUDENT' ? `LRN: ${p.student_lrn || '—'}` : `Emp ID: ${p.teacher_employee_id || '—'}`}
                </div>
              </div>
            ),
          },
          {
            header: 'Issued By',
            render: (p) => (
              <div style={{ fontSize: '0.78rem', color: tokens.textPrimary }}>
                <strong>{p.issued_by_name || 'School Staff'}</strong>
                {p.pass_scope === 'TEACHER' && p.is_approved && p.approved_by_name && (
                  <div style={{ fontSize: '0.66rem', color: brand.success, fontWeight: 700 }}>
                    Approved by: {p.approved_by_name}
                  </div>
                )}
                <div style={{ fontSize: '0.66rem', color: tokens.textMuted }}>
                  Until: {formatDateTime12h(p.valid_until)}
                </div>
              </div>
            ),
          },
          {
            header: 'Destination & Reason',
            render: (p) => (
              <div style={{ maxWidth: 240 }}>
                <span style={{ fontWeight: 700, fontSize: '0.76rem', color: tokens.textPrimary }}>{p.pass_type}</span>
                {p.destination && (
                  <div style={{ fontSize: '0.70rem', color: brand.primary, fontWeight: 700 }}>{p.destination}</div>
                )}
                <p style={{ margin: '2px 0 0 0', fontSize: '0.72rem', color: tokens.textSecondary }}>{p.reason}</p>
                {isSafeProofUrl(p.attachment_url) && (
                  <a
                    href={resolveMediaUrl(p.attachment_url) || p.attachment_url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: '0.70rem', color: brand.primary, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 4 }}
                  >
                    <ExternalLink size={11} /> View Attachment
                  </a>
                )}
              </div>
            ),
          },
          {
            header: 'Status',
            render: (p) => <StatusBadge status={resolveStatus(p)} />,
          },
          {
            header: 'Actions',
            align: 'right',
            render: (p) => {
              const st = resolveStatus(p);
              const isTeacherSlip = p.pass_scope === 'TEACHER';
              const currentUserId = Number(localStorage.getItem('attendsure_user_id') || 0);
              const isIssuer =
                currentUserId > 0 &&
                p.issued_by !== undefined &&
                p.issued_by !== null &&
                Number(p.issued_by) === currentUserId;
              const isSelfBearer =
                isTeacherSlip &&
                (isIssuer ||
                  (currentUser.teacher_id != null &&
                    p.teacher != null &&
                    Number(p.teacher) === Number(currentUser.teacher_id)));
              const canApproveThis =
                isLeader &&
                isTeacherSlip &&
                st === 'PENDING_APPROVAL' &&
                (Boolean(currentUser.is_superuser) || !isSelfBearer);
              const canReturnThis =
                (st === 'ACTIVE' || st === 'OVERDUE') &&
                (isLeader || (isTeacherSlip ? isSelfBearer : canIssueStudentPass));
              const canCancelThis = isTeacherSlip
                ? isLeader
                : isLeader || (canIssueStudentPass && isIssuer);
              const isOwnPendingSlip = isTeacherSlip && st === 'PENDING_APPROVAL' && isIssuer;
              const canEditThis =
                st !== 'CANCELLED' &&
                st !== 'RETURNED' &&
                (isLeader ||
                  isOwnPendingSlip ||
                  (!isTeacherSlip && canIssueStudentPass && isIssuer));
              const canDeleteThis =
                isLeader ||
                isOwnPendingSlip ||
                (!isTeacherSlip && canIssueStudentPass && isIssuer && st !== 'RETURNED');
              return (
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    onClick={() => setSelectedPass(p)}
                    title="View Pass Slip"
                    style={{ backgroundColor: tokens.bgSurfaceSubtle, border: `1px solid ${tokens.borderStrong}`, borderRadius: 6, padding: '6px 8px', cursor: 'pointer' }}
                  >
                    <QrCode size={14} color={brand.primary} />
                  </button>

                  {canApproveThis && (
                    <button
                      type="button"
                      disabled={busyPassId === p.id}
                      onClick={() => void handleApprovePass(p)}
                      title="Approve Official Locator Slip"
                      style={{ backgroundColor: tokens.primaryLight, border: `1px solid ${brand.primary}`, borderRadius: 6, padding: '6px 8px', cursor: busyPassId === p.id ? 'not-allowed' : 'pointer', opacity: busyPassId === p.id ? 0.6 : 1 }}
                    >
                      <ShieldCheck size={14} color={brand.primary} />
                    </button>
                  )}

                  {(st === 'ACTIVE' || st === 'OVERDUE' || st === 'PENDING_APPROVAL') && (
                    <>
                      {canReturnThis && (
                        <button
                          type="button"
                          disabled={busyPassId === p.id}
                          onClick={() => void handleMarkReturned(p.id)}
                          title="Mark Returned"
                          style={{ backgroundColor: tokens.successLight, border: `1px solid ${brand.success}`, borderRadius: 6, padding: '6px 8px', cursor: busyPassId === p.id ? 'not-allowed' : 'pointer', opacity: busyPassId === p.id ? 0.6 : 1 }}
                        >
                          <CheckCircle2 size={14} color={brand.success} />
                        </button>
                      )}
                      {canCancelThis && (
                        <button
                          type="button"
                          disabled={busyPassId === p.id}
                          onClick={() => handleCancelPass(p)}
                          title="Cancel Pass"
                          style={{ backgroundColor: tokens.warningLight, border: `1px solid ${brand.warning}`, borderRadius: 6, padding: '6px 8px', cursor: busyPassId === p.id ? 'not-allowed' : 'pointer', opacity: busyPassId === p.id ? 0.6 : 1 }}
                        >
                          <XCircle size={14} color={brand.warning} />
                        </button>
                      )}
                    </>
                  )}

                  {canEditThis && (
                    <button
                      type="button"
                      onClick={() => handleOpenEditModal(p)}
                      title="Edit Pass"
                      style={{ backgroundColor: tokens.bgSurfaceSubtle, border: `1px solid ${tokens.borderStrong}`, borderRadius: 6, padding: '6px 8px', cursor: 'pointer' }}
                    >
                      <Edit2 size={14} color={brand.primary} />
                    </button>
                  )}

                  {canDeleteThis && (
                    <button
                      type="button"
                      onClick={() => handleDeletePass(p)}
                      title="Delete Pass"
                      style={{ backgroundColor: tokens.dangerLight, border: `1px solid ${brand.danger}`, borderRadius: 6, padding: '6px 8px', cursor: 'pointer' }}
                    >
                      <Trash2 size={14} color={brand.danger} />
                    </button>
                  )}
                </div>
              );
            },
          },
        ]}
      />

      <Modal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingPass(null);
        }}
        title={
          editingPass
            ? `Edit Exit Pass #${editingPass.pass_number}`
            : passScope === 'TEACHER'
              ? 'Issue Official Teacher Travel Pass'
              : 'Issue Student Exit Pass'
        }
      >
        <form onSubmit={handleSubmitPass} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {passScope === 'STUDENT' ? (
            <>
              <div style={{ padding: 10, backgroundColor: tokens.bgSurfaceSubtle, borderRadius: 8, fontSize: '0.74rem', color: tokens.textSecondary }}>
                <strong>Student Exit Pass Clearance:</strong> Verify the student&rsquo;s written excuse letter or clinic/school clearance before issuing this Student Exit Pass. Optionally attach a photo or PDF scan below.
              </div>
              <div>
                <label style={ui.label}>Select Student *</label>
                {loadingStudents ? (
                  <div style={{ fontSize: '0.74rem', color: tokens.textMuted, padding: '8px 0' }}>Loading student list...</div>
                ) : (
                  <select required value={formData.student_id} onChange={(e) => setFormData({ ...formData, student_id: e.target.value })} style={ui.input}>
                    <option value="">-- Choose Student --</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name} (LRN: {s.lrn})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </>
          ) : (
            <>
              <div style={{ padding: 10, backgroundColor: tokens.bgSurfaceSubtle, borderRadius: 8, fontSize: '0.74rem', color: tokens.textSecondary }}>
                <strong>Campus Boundary Protection:</strong>{' '}
                {isLeader
                  ? 'Approved official locator slips mark the teacher as Authorized Off-Campus until the scheduled return time.'
                  : 'Your locator slip starts as Pending Approval. Campus boundary exemption begins once a school leader approves it.'}
              </div>
              {isLeader && (
                <div>
                  <label style={ui.label}>Select Teacher *</label>
                  {loadingTeachers ? (
                    <div style={{ fontSize: '0.74rem', color: tokens.textMuted, padding: '8px 0' }}>Loading teacher list...</div>
                  ) : (
                    <select
                      required
                      value={formData.teacher_id}
                      onChange={(e) => setFormData({ ...formData, teacher_id: e.target.value })}
                      style={ui.input}
                    >
                      <option value="">-- Choose Teacher --</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.full_name}
                          {t.employee_id ? ` (${t.employee_id})` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </>
          )}

          <div>
            <label style={ui.label}>Pass Category *</label>
            <input type="text" required maxLength={60} value={formData.pass_type} onChange={(e) => setFormData({ ...formData, pass_type: e.target.value })} style={ui.input} />
          </div>

          <div>
            <label style={ui.label}>Destination</label>
            <input type="text" maxLength={200} value={formData.destination} onChange={(e) => setFormData({ ...formData, destination: e.target.value })} placeholder="e.g. DepEd Division Office / Health Clinic" style={ui.input} />
          </div>

          <div>
            <label style={ui.label}>Reason *</label>
            <textarea required rows={3} maxLength={500} value={formData.reason} onChange={(e) => setFormData({ ...formData, reason: e.target.value })} placeholder="State purpose of travel or exit..." style={ui.input} />
          </div>

          <div>
            <label style={ui.label}>Valid Until (Expected Return) *</label>
            <input type="datetime-local" required value={formData.valid_until} onChange={(e) => setFormData({ ...formData, valid_until: e.target.value })} style={ui.input} />
            {formData.valid_until && (
              <div style={{ marginTop: 4, fontSize: '0.70rem', color: tokens.textMuted, fontWeight: 700 }}>
                Return time: {formatDateTime12h(formData.valid_until)}
              </div>
            )}
          </div>

          <div>
            <label style={ui.label}>
              {passScope === 'STUDENT'
                ? 'Written Excuse / Clearance Proof (Photo or PDF, up to 2 MB)'
                : 'Travel Order / Supporting Proof (Photo or PDF, up to 2 MB)'}
            </label>
            <input
              type="file"
              accept=".pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => {
                setAttachedFile(e.target.files?.[0] || null);
                setClearExistingProof(false);
              }}
              style={{ fontSize: '0.76rem', color: tokens.textPrimary }}
            />
            {editingPass && isSafeProofUrl(editingPass.attachment_url) && !attachedFile && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, fontSize: '0.72rem' }}>
                {!clearExistingProof ? (
                  <>
                    <a
                      href={resolveMediaUrl(editingPass.attachment_url) || editingPass.attachment_url!}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: brand.primary, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <ExternalLink size={12} /> View Current Proof
                    </a>
                    <button
                      type="button"
                      onClick={() => setClearExistingProof(true)}
                      style={{
                        border: `1px solid ${brand.danger}`,
                        backgroundColor: tokens.dangerLight,
                        color: brand.danger,
                        borderRadius: 6,
                        padding: '2px 8px',
                        fontSize: '0.68rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      Remove Proof
                    </button>
                  </>
                ) : (
                  <span style={{ color: brand.warning, fontWeight: 700 }}>
                    Current proof will be removed when you save.{' '}
                    <button
                      type="button"
                      onClick={() => setClearExistingProof(false)}
                      style={{
                        border: 'none',
                        backgroundColor: 'transparent',
                        color: brand.primary,
                        fontWeight: 700,
                        cursor: 'pointer',
                        textDecoration: 'underline',
                        padding: 0,
                      }}
                    >
                      Keep it
                    </button>
                  </span>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <Button variant="secondary" size="md" type="button" onClick={() => { setIsModalOpen(false); setEditingPass(null); }}>
              Cancel
            </Button>
            <Button variant="primary" size="md" type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : editingPass ? 'Save Changes' : 'Issue Pass'}
            </Button>
          </div>
        </form>
      </Modal>

      {selectedPass && (
        <Modal isOpen={Boolean(selectedPass)} onClose={() => setSelectedPass(null)} title="Official Campus Exit Slip">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
            <div style={{ width: 320, backgroundColor: SEAL_COLORS.white, border: `2px solid ${SEAL_COLORS.ink}`, borderRadius: 8, padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                <div style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
                  {passLogos.left && (
                    <img src={passLogos.left} alt="DepEd Seal" crossOrigin="anonymous" style={{ maxWidth: 32, maxHeight: 32, objectFit: 'contain' }} />
                  )}
                </div>
                <div style={{ flex: 1, textAlign: 'center' }}>
                  <div style={{ fontSize: '0.60rem', fontWeight: 800, color: SEAL_COLORS.mutedBorder }}>DEPARTMENT OF EDUCATION</div>
                  <div style={{ fontSize: '0.86rem', fontWeight: 900, color: SEAL_COLORS.ink, marginTop: 1 }}>
                    {school.school_name || 'ATTENDSURE CAMPUS'}
                  </div>
                  <div style={{ fontSize: '0.70rem', fontWeight: 800, color: SEAL_COLORS.navy, marginTop: 1 }}>
                    OFFICIAL EXIT CLEARANCE SLIP
                  </div>
                </div>
                <div style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                  {passLogos.right && (
                    <img src={passLogos.right} alt="DepEd Logo" crossOrigin="anonymous" style={{ maxWidth: 34, maxHeight: 28, objectFit: 'contain' }} />
                  )}
                </div>
              </div>
              <div style={{ fontSize: '0.66rem', color: SEAL_COLORS.mutedBorder, fontFamily: 'monospace' }}>Pass #: {selectedPass.pass_number}</div>

              <div style={{ borderTop: `1px dashed ${SEAL_COLORS.border}`, borderBottom: `1px dashed ${SEAL_COLORS.border}`, padding: '8px 0', margin: '8px 0' }}>
                <div style={{ fontSize: '0.70rem', color: SEAL_COLORS.mutedBorder }}>Bearer Name</div>
                <div style={{ fontSize: '0.98rem', fontWeight: 800, color: SEAL_COLORS.ink }}>
                  {selectedPass.pass_scope === 'STUDENT' ? selectedPass.student_name : selectedPass.teacher_name}
                </div>
                <div style={{ fontSize: '0.68rem', color: SEAL_COLORS.mutedBorder, marginTop: 1 }}>
                  {selectedPass.pass_scope === 'STUDENT'
                    ? `LRN: ${selectedPass.student_lrn || '—'}`
                    : `Emp ID: ${selectedPass.teacher_employee_id || '—'}`}
                </div>
                {selectedPass.destination && (
                  <div style={{ fontSize: '0.72rem', color: SEAL_COLORS.navy, fontWeight: 700, marginTop: 2 }}>
                    Destination: {selectedPass.destination}
                  </div>
                )}
                <div style={{ fontSize: '0.72rem', color: SEAL_COLORS.ink, marginTop: 2 }}>
                  <strong>Category:</strong> {selectedPass.pass_type}
                </div>
                <div style={{ fontSize: '0.72rem', color: SEAL_COLORS.ink, marginTop: 2 }}>
                  <strong>Reason:</strong> {selectedPass.reason}
                </div>
              </div>

              <div style={{ margin: '8px auto', width: 130, height: 130, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <QrCodeSvg value={`ATTENDSURE-PASS:${selectedPass.pass_number}`} size={130} label={`Exit Pass QR code for ${selectedPass.pass_number}`} />
              </div>

              <div style={{ fontSize: '0.66rem', color: SEAL_COLORS.ink, textAlign: 'left', borderTop: `1px solid ${SEAL_COLORS.subtleBorder}`, paddingTop: 6 }}>
                <div><strong>Issued By:</strong> {selectedPass.issued_by_name || 'School Staff'}</div>
                {selectedPass.pass_scope === 'TEACHER' && selectedPass.approved_by_name && (
                  <div><strong>Approved By:</strong> {selectedPass.approved_by_name}</div>
                )}
                <div><strong>Valid Until:</strong> {formatDateTime12h(selectedPass.valid_until)}</div>
                <div>
                  <strong>Status:</strong>{' '}
                  <span style={{ fontWeight: 800, color: resolveStatus(selectedPass) === 'ACTIVE' ? brand.success : brand.warning }}>
                    {PASS_STATUS_LABELS[resolveStatus(selectedPass)] || resolveStatus(selectedPass)}
                  </span>
                </div>
                {isSafeProofUrl(selectedPass.attachment_url) && (
                  <div style={{ marginTop: 6, paddingTop: 5, borderTop: `1px dashed ${SEAL_COLORS.border}` }}>
                    <a
                      href={resolveMediaUrl(selectedPass.attachment_url) || selectedPass.attachment_url!}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: '0.66rem', color: SEAL_COLORS.navy, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <ExternalLink size={11} /> Open Attached Proof Document
                    </a>
                  </div>
                )}
              </div>
              {passLogos.footer && (
                <div style={{ marginTop: 8, paddingTop: 6, borderTop: `1px solid ${SEAL_COLORS.subtleBorder}`, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: '0.64rem', color: SEAL_COLORS.mutedBorder }}>
                  <img src={passLogos.footer} alt="School Emblem" crossOrigin="anonymous" style={{ width: 20, height: 20, objectFit: 'contain' }} />
                  <span>{school.school_name || 'AttendSure'}</span>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Button variant="secondary" size="md" type="button" onClick={() => setSelectedPass(null)}>Close</Button>
              <ExportFormatMenu
                onExport={(fmt) => void handleExportSingleSlip(selectedPass, fmt)}
                onPrint={() => handlePrintSlip(selectedPass)}
                loadingFormat={exportingPassFmt}
                label="Export Slip"
                variant="primary"
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default GatePassesTab;
