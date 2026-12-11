// AttendSure Web - Manual Time Logs Panel (Pending Department Head Approval)
// File: D:\AttendSure\web\src\components\tabs\ManualTimeLogPanel.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { notifyNotificationsUpdated } from '../../types/notifications';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import { getManilaDateString, getServerNow } from '../../utils/timeFormat';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import {
  CheckCircle2,
  Clock,
  FilePlus2,
  Loader2,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';

export interface ManualTimeLogItem {
  id: number;
  teacher_id: number;
  teacher_name: string;
  employee_id: string;
  department: string;
  attendance_date: string;
  time_in: string;
  time_out: string;
  time_in_display: string;
  time_out_display: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  status_label: string;
  submitted_by_name: string;
  reviewed_by_name: string;
  review_remarks: string;
  created_at: string;
  reviewed_at: string;
  can_review: boolean;
  can_cancel: boolean;
}

interface ManualTimeLogPanelProps {
  month: number;
  year: number;
  teacherId?: number | null;
  teacherName?: string;
  isLeader: boolean;
  isDtrApproved: boolean;
  enabled?: boolean;
  openModalSignal?: { nonce: number; prefillDate?: string } | null;
  onChanged: () => void;
}

const sanitizePlainText = (raw: string, maxLen = 400): string =>
  String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .slice(0, maxLen);

const getDefaultDateForMonth = (month: number, year: number, todayIso: string): string => {
  const paddedMonth = String(month).padStart(2, '0');
  if (todayIso.startsWith(`${year}-${paddedMonth}-`)) {
    return todayIso;
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  const lastDayIso = `${year}-${paddedMonth}-${String(daysInMonth).padStart(2, '0')}`;
  return lastDayIso <= todayIso ? lastDayIso : todayIso;
};

export const ManualTimeLogPanel: React.FC<ManualTimeLogPanelProps> = ({
  month,
  year,
  teacherId,
  teacherName,
  isLeader,
  isDtrApproved,
  enabled = true,
  openModalSignal,
  onChanged,
}) => {
  const { tokens, brand, ui } = useTheme();
  const { showAlert, showConfirm } = useAlert();

  const [logs, setLogs] = useState<ManualTimeLogItem[]>([]);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING'>('ALL');
  const fetchAbortRef = useRef<AbortController | null>(null);
  const autoExpandedScopeRef = useRef<string | null>(null);
  const [expanded, setExpanded] = useState<boolean>(false);

  // Submit modal state
  const [isSubmitOpen, setIsSubmitOpen] = useState<boolean>(false);
  const [attendanceDate, setAttendanceDate] = useState<string>(() =>
    getManilaDateString(getServerNow())
  );
  const [timeIn, setTimeIn] = useState<string>('');
  const [timeOut, setTimeOut] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Review modal state
  const [reviewTarget, setReviewTarget] = useState<{
    item: ManualTimeLogItem;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState<string>('');
  const [reviewing, setReviewing] = useState<boolean>(false);

  const todayManila = getManilaDateString(getServerNow());

  const fetchLogs = useCallback(
    async (silent = false, bypassCache = false) => {
      if (!enabled) return;
      fetchAbortRef.current?.abort();
      const controller = new AbortController();
      fetchAbortRef.current = controller;
      if (!silent) setLoading(true);
      setFetchError(null);
      try {
        const params: Record<string, string | number> = {
          month,
          year,
        };
        if (bypassCache) {
          params.nocache = 1;
        }
        if (statusFilter === 'PENDING') {
          params.status = 'PENDING';
        }
        if (isLeader && teacherId && statusFilter !== 'PENDING') {
          params.teacher_id = teacherId;
        }
        const res = await apiClient.get<{
          results?: ManualTimeLogItem[];
          pending_count?: number;
        }>(API_ROUTES.campus.manualTimeLogs, { params, signal: controller.signal });
        if (controller.signal.aborted) return;
        const list = Array.isArray(res.data?.results) ? res.data.results : [];
        setLogs(list);
        const pending = Number(res.data?.pending_count ?? list.filter((x) => x.status === 'PENDING').length);
        setPendingCount(pending);
        const scopeKey = `${year}-${month}-${teacherId ?? 'self'}-${statusFilter}`;
        const hasVisiblePending =
          statusFilter === 'PENDING' ? pending > 0 : list.some((x) => x.status === 'PENDING');
        if (hasVisiblePending && autoExpandedScopeRef.current !== scopeKey) {
          autoExpandedScopeRef.current = scopeKey;
          setExpanded(true);
        }
      } catch (err: unknown) {
        const anyErr = err as { name?: string; code?: string };
        if (controller.signal.aborted || anyErr?.name === 'CanceledError' || anyErr?.code === 'ERR_CANCELED') {
          return;
        }
        setLogs([]);
        setFetchError(extractApiError(err, 'Could not load manual time logs.'));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [enabled, month, year, teacherId, isLeader, statusFilter]
  );

  useEffect(() => {
    void fetchLogs();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [fetchLogs]);

  useEffect(() => {
    if (!openModalSignal) return;
    setAttendanceDate(openModalSignal.prefillDate || getManilaDateString(getServerNow()));
    setTimeIn('');
    setTimeOut('');
    setReason('');
    setIsSubmitOpen(true);
    setExpanded(true);
  }, [openModalSignal]);

  const handleOpenSubmit = () => {
    setAttendanceDate(getDefaultDateForMonth(month, year, getManilaDateString(getServerNow())));
    setTimeIn('');
    setTimeOut('');
    setReason('');
    setIsSubmitOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cleanReason = sanitizePlainText(reason, 450).trim();
    if (!attendanceDate) {
      showAlert({ title: 'Date Required', message: 'Please pick the attendance date.', type: 'warning' });
      return;
    }
    if (!timeIn && !timeOut) {
      showAlert({
        title: 'Time Required',
        message: 'Enter at least Arrival (Time In) or Departure (Time Out).',
        type: 'warning',
      });
      return;
    }
    if (timeIn && timeOut && timeOut <= timeIn) {
      showAlert({
        title: 'Invalid Time Range',
        message: 'Departure (Time Out) must be later than Arrival (Time In).',
        type: 'warning',
      });
      return;
    }
    if (cleanReason.length < 5) {
      showAlert({
        title: 'Reason Required',
        message: 'Please explain why the system did not record your attendance (at least 5 characters).',
        type: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        attendance_date: attendanceDate,
        time_in: timeIn || null,
        time_out: timeOut || null,
        reason: cleanReason,
      };
      if (isLeader && teacherId) {
        payload.teacher_id = teacherId;
      }
      const res = await apiClient.post(API_ROUTES.campus.manualTimeLogs, payload);
      showAlert({
        title: 'Waiting for Dept Head Approval',
        message:
          res.data?.message ||
          'Manual time log submitted. It will reflect on the DTR once approved by the Department Head.',
        type: 'success',
      });
      setIsSubmitOpen(false);
      setExpanded(true);
      await fetchLogs(true, true);
      onChanged();
      notifyNotificationsUpdated();
    } catch (err) {
      showAlert({
        title: 'Submission Failed',
        message: extractApiError(err, 'Could not submit manual time log.'),
        type: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReview = async () => {
    if (!reviewTarget || reviewing) return;
    const cleanRemarks = sanitizePlainText(reviewRemarks, 450).trim();
    if (reviewTarget.decision === 'REJECT' && cleanRemarks.length < 3) {
      showAlert({
        title: 'Remarks Required',
        message: 'Please enter a short reason before rejecting this manual time log.',
        type: 'warning',
      });
      return;
    }

    setReviewing(true);
    try {
      const actionPath = reviewTarget.decision === 'APPROVE' ? 'approve' : 'reject';
      const res = await apiClient.post(
        `${API_ROUTES.campus.manualTimeLogs}${reviewTarget.item.id}/${actionPath}/`,
        { remarks: cleanRemarks }
      );
      showAlert({
        title: reviewTarget.decision === 'APPROVE' ? 'Manual Time Log Approved' : 'Manual Time Log Rejected',
        message:
          res.data?.message ||
          (reviewTarget.decision === 'APPROVE'
            ? 'Approved and applied to the teacher DTR.'
            : 'Manual time log rejected.'),
        type: 'success',
      });
      setReviewTarget(null);
      setReviewRemarks('');
      await fetchLogs(true, true);
      onChanged();
      notifyNotificationsUpdated();
    } catch (err) {
      showAlert({
        title: 'Action Failed',
        message: extractApiError(err, 'Could not update manual time log.'),
        type: 'error',
      });
    } finally {
      setReviewing(false);
    }
  };

  const handleCancelPending = (item: ManualTimeLogItem) => {
    showConfirm({
      title: 'Cancel Pending Time Log?',
      message: `Remove the pending manual time log for ${item.attendance_date}?`,
      confirmLabel: 'Cancel Request',
      onConfirm: async () => {
        try {
          await apiClient.delete(`${API_ROUTES.campus.manualTimeLogs}${item.id}/`);
          showAlert({
            title: 'Cancelled',
            message: 'Pending manual time log has been cancelled.',
            type: 'success',
          });
          await fetchLogs(true, true);
          onChanged();
          notifyNotificationsUpdated();
        } catch (err) {
          showAlert({
            title: 'Could Not Cancel',
            message: extractApiError(err, 'Unable to cancel this request.'),
            type: 'error',
          });
        }
      },
    });
  };

  const renderStatusPill = (status: ManualTimeLogItem['status']) => {
    const palette =
      status === 'APPROVED'
        ? { bg: tokens.successLight, fg: brand.success, label: 'Approved' }
        : status === 'REJECTED'
          ? { bg: tokens.dangerLight, fg: brand.danger, label: 'Rejected' }
          : { bg: tokens.warningLight, fg: brand.warning, label: 'Pending Dept Head' };

    return (
      <span
        style={{
          display: 'inline-block',
          padding: '2px 8px',
          borderRadius: 999,
          fontSize: '0.70rem',
          fontWeight: 800,
          backgroundColor: palette.bg,
          color: palette.fg,
          border: `1px solid ${palette.fg}`,
          whiteSpace: 'nowrap',
        }}
      >
        {palette.label}
      </span>
    );
  };

  return (
    <div className="no-print" style={{ ...ui.card, padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Clock size={16} color={brand.primary} />
          <span style={{ fontSize: '0.84rem', fontWeight: 800, color: tokens.textPrimary }}>
            Manual Time Logs
          </span>
          {pendingCount > 0 && (
            <span
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: '0.70rem',
                fontWeight: 800,
                backgroundColor: tokens.warningLight,
                color: brand.warning,
                border: `1px solid ${brand.warning}`,
              }}
            >
              {pendingCount} Pending Approval
            </span>
          )}
          <span style={{ fontSize: '0.74rem', color: tokens.textSecondary }}>
            Every manual Arrival/Departure waits for Department Head approval before reflecting on DTR.
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? 'Hide Requests' : `View Requests (${logs.length})`}
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="button"
            disabled={isDtrApproved}
            title={
              isDtrApproved
                ? 'This month DTR is already approved and locked'
                : 'Submit a manual Arrival or Departure time log'
            }
            onClick={handleOpenSubmit}
          >
            <FilePlus2 size={14} />
            <span>Add Manual Time Log</span>
          </Button>
        </div>
      </div>

      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {fetchError && (
            <div
              style={{
                ...ui.subtleBox,
                backgroundColor: tokens.dangerLight,
                borderColor: brand.danger,
                color: brand.danger,
                fontSize: '0.76rem',
                fontWeight: 600,
              }}
            >
              {fetchError}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['ALL', 'PENDING'] as const).map((tab) => {
                const active = statusFilter === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setStatusFilter(tab)}
                    style={{
                      ...ui.btnSecondary,
                      padding: '4px 10px',
                      fontSize: '0.74rem',
                      backgroundColor: active ? brand.buttonBg : tokens.bgSurfaceSubtle,
                      color: active ? tokens.onPrimary : tokens.textPrimary,
                      borderColor: active ? brand.buttonBg : tokens.borderStrong,
                    }}
                  >
                    {tab === 'ALL' ? 'All This Month' : `Pending Approval (${pendingCount})`}
                  </button>
                );
              })}
            </div>

            <Button variant="secondary" size="sm" type="button" onClick={() => void fetchLogs(false, true)} disabled={loading}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </Button>
          </div>

          {loading ? (
            <div style={{ fontSize: '0.78rem', color: tokens.textSecondary, padding: '8px 0' }}>
              Loading manual time logs...
            </div>
          ) : logs.length === 0 ? (
            <div style={{ ...ui.subtleBox, fontSize: '0.76rem', color: tokens.textSecondary }}>
              No manual time log requests for this month.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                <thead>
                  <tr style={{ backgroundColor: tokens.bgSurfaceSubtle, textAlign: 'left' }}>
                    {isLeader && <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Teacher</th>}
                    <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Date</th>
                    <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Arrival</th>
                    <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Departure</th>
                    <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Reason</th>
                    <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Status</th>
                    <th style={{ padding: '7px 8px', color: tokens.textMuted }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((item) => (
                    <tr key={item.id} style={{ borderTop: `1px solid ${tokens.borderSubtle}` }}>
                      {isLeader && (
                        <td style={{ padding: '8px', fontWeight: 700, color: tokens.textPrimary }}>
                          {item.teacher_name}
                        </td>
                      )}
                      <td style={{ padding: '8px', fontWeight: 700, color: tokens.textPrimary, whiteSpace: 'nowrap' }}>
                        {item.attendance_date}
                      </td>
                      <td style={{ padding: '8px', color: tokens.textPrimary, whiteSpace: 'nowrap' }}>
                        {item.time_in_display || '—'}
                      </td>
                      <td style={{ padding: '8px', color: tokens.textPrimary, whiteSpace: 'nowrap' }}>
                        {item.time_out_display || '—'}
                      </td>
                      <td style={{ padding: '8px', color: tokens.textSecondary, maxWidth: 260 }}>
                        <div>{item.reason}</div>
                        {item.review_remarks && (
                          <div style={{ fontSize: '0.70rem', color: tokens.textMuted, marginTop: 2 }}>
                            Review ({item.reviewed_by_name || 'Leader'}): {item.review_remarks}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '8px' }}>{renderStatusPill(item.status)}</td>
                      <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                          {item.can_review && (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                type="button"
                                onClick={() => {
                                  setReviewRemarks('');
                                  setReviewTarget({ item, decision: 'APPROVE' });
                                }}
                              >
                                <CheckCircle2 size={13} />
                                <span>Approve</span>
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                onClick={() => {
                                  setReviewRemarks('');
                                  setReviewTarget({ item, decision: 'REJECT' });
                                }}
                                style={{ color: brand.danger, borderColor: brand.danger }}
                              >
                                <XCircle size={13} />
                                <span>Reject</span>
                              </Button>
                            </>
                          )}
                          {item.can_cancel && (
                            <Button
                              variant="secondary"
                              size="sm"
                              type="button"
                              onClick={() => handleCancelPending(item)}
                              title="Cancel pending manual time log"
                            >
                              <Trash2 size={13} />
                              <span>Cancel</span>
                            </Button>
                          )}
                          {!item.can_review && !item.can_cancel && (
                            <span style={{ fontSize: '0.70rem', color: tokens.textMuted }}>
                              {item.reviewed_by_name ? `By ${item.reviewed_by_name}` : '—'}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Submit Manual Time Log Modal */}
      <Modal
        isOpen={isSubmitOpen}
        onClose={() => setIsSubmitOpen(false)}
        title="Submit Manual Time Log"
        maxWidth="460px"
      >
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ ...ui.subtleBox, fontSize: '0.76rem', color: tokens.textSecondary, lineHeight: 1.45 }}>
            {isLeader && teacherName ? (
              <div style={{ marginBottom: 4, color: tokens.textPrimary }}>
                <strong>Submitting for:</strong> {teacherName}
              </div>
            ) : null}
            Use this when the system could not record Arrival or Departure (such as dead phone battery or GPS drop).
            This entry will stay <strong>Pending</strong> until approved by the Department Head before appearing on the DTR.
          </div>

          <div>
            <label style={ui.label}>Attendance Date *</label>
            <input
              type="date"
              required
              max={todayManila}
              value={attendanceDate}
              onChange={(e) => setAttendanceDate(e.target.value)}
              style={ui.input}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={ui.label}>Arrival (Time In)</label>
              <input
                type="time"
                value={timeIn}
                onChange={(e) => setTimeIn(e.target.value)}
                style={ui.input}
              />
            </div>
            <div>
              <label style={ui.label}>Departure (Time Out)</label>
              <input
                type="time"
                value={timeOut}
                onChange={(e) => setTimeOut(e.target.value)}
                style={ui.input}
              />
            </div>
          </div>

          <div>
            <label style={ui.label}>Reason *</label>
            <textarea
              required
              rows={3}
              maxLength={450}
              placeholder="Example: Phone battery ran out before 5:00 PM Time Out while finishing class reports."
              value={reason}
              onChange={(e) => setReason(sanitizePlainText(e.target.value, 450))}
              style={{ ...ui.input, resize: 'vertical', minHeight: 74 }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <Button variant="secondary" size="md" type="button" onClick={() => setIsSubmitOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="md" type="submit" disabled={submitting}>
              {submitting ? <Loader2 size={14} className="animate-spin" /> : <FilePlus2 size={14} />}
              <span>Submit for Approval</span>
            </Button>
          </div>
        </form>
      </Modal>

      {/* Approve / Reject Review Modal */}
      {reviewTarget && (
        <Modal
          isOpen={Boolean(reviewTarget)}
          onClose={() => setReviewTarget(null)}
          title={
            reviewTarget.decision === 'APPROVE'
              ? 'Approve Manual Time Log'
              : 'Reject Manual Time Log'
          }
          maxWidth="460px"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ ...ui.subtleBox, fontSize: '0.78rem', lineHeight: 1.5, color: tokens.textPrimary }}>
              <div>
                <strong>Teacher:</strong> {reviewTarget.item.teacher_name} ({reviewTarget.item.employee_id})
              </div>
              <div>
                <strong>Date:</strong> {reviewTarget.item.attendance_date}
              </div>
              <div>
                <strong>Requested Time:</strong> Arrival {reviewTarget.item.time_in_display || '—'} • Departure{' '}
                {reviewTarget.item.time_out_display || '—'}
              </div>
              <div>
                <strong>Reason:</strong> {reviewTarget.item.reason}
              </div>
            </div>

            <div>
              <label style={ui.label}>
                {reviewTarget.decision === 'APPROVE' ? 'Approval Remarks (Optional)' : 'Reason for Rejection *'}
              </label>
              <textarea
                rows={3}
                maxLength={450}
                placeholder={
                  reviewTarget.decision === 'APPROVE'
                    ? 'Optional note (e.g., Verified teacher present in school).'
                    : 'Explain why this manual time log cannot be approved.'
                }
                value={reviewRemarks}
                onChange={(e) => setReviewRemarks(sanitizePlainText(e.target.value, 450))}
                style={{ ...ui.input, resize: 'vertical', minHeight: 72 }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <Button variant="secondary" size="md" type="button" onClick={() => setReviewTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="md"
                type="button"
                disabled={reviewing}
                onClick={() => void handleConfirmReview()}
                style={
                  reviewTarget.decision === 'REJECT'
                    ? { backgroundColor: brand.danger, borderColor: brand.danger }
                    : { backgroundColor: brand.success, borderColor: brand.success }
                }
              >
                {reviewing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : reviewTarget.decision === 'APPROVE' ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <XCircle size={14} />
                )}
                <span>
                  {reviewTarget.decision === 'APPROVE' ? 'Approve & Apply to DTR' : 'Confirm Reject'}
                </span>
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default ManualTimeLogPanel;
