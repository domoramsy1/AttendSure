// AttendSure Mobile - Manual Time Logs Modal (Pending Department Head Approval)
// File: D:\AttendSure\mobile\src\components\reports\ManualTimeLogModal.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../api/client';
import { ENDPOINTS } from '../../api/endpoints';
import { useThemeMode } from '../../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage } from '../../constants/theme';
import { confirmAction, isCanceledError, showNotice } from '../../utils/helpers';
import { getManilaDateString, getServerNow } from '../../utils/formatters';

const getDefaultDateForMonth = (month: number, year: number, todayIso: string): string => {
  const paddedMonth = String(month).padStart(2, '0');
  if (todayIso.startsWith(`${year}-${paddedMonth}-`)) {
    return todayIso;
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  const lastDayIso = `${year}-${paddedMonth}-${String(daysInMonth).padStart(2, '0')}`;
  return lastDayIso <= todayIso ? lastDayIso : todayIso;
};

export interface MobileManualTimeLogItem {
  id: number;
  teacher_id: number;
  teacher_name: string;
  employee_id: string;
  attendance_date: string;
  time_in: string;
  time_out: string;
  time_in_display: string;
  time_out_display: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  status_label: string;
  reviewed_by_name: string;
  review_remarks: string;
  can_review: boolean;
  can_cancel: boolean;
}

interface ManualTimeLogModalProps {
  visible: boolean;
  onClose: () => void;
  month: number;
  year: number;
  teacherId?: number;
  isLeader: boolean;
  isDtrApproved: boolean;
  prefillDate?: string;
  onChanged?: () => void;
}

const TIME_24H_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export const ManualTimeLogModal: React.FC<ManualTimeLogModalProps> = ({
  visible,
  onClose,
  month,
  year,
  teacherId,
  isLeader,
  isDtrApproved,
  prefillDate,
  onChanged,
}) => {
  const { palette } = useThemeMode();

  const [mode, setMode] = useState<'LIST' | 'SUBMIT'>('LIST');
  const [leaderScope, setLeaderScope] = useState<'THIS_TEACHER' | 'ALL_PENDING'>('THIS_TEACHER');
  const [logs, setLogs] = useState<MobileManualTimeLogItem[]>([]);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      fetchAbortRef.current?.abort();
    };
  }, []);

  // Submit form state
  const [attendanceDate, setAttendanceDate] = useState(() =>
    getDefaultDateForMonth(month, year, getManilaDateString(getServerNow()))
  );
  const [timeIn, setTimeIn] = useState('');
  const [timeOut, setTimeOut] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Review state
  const [reviewItem, setReviewItem] = useState<{
    item: MobileManualTimeLogItem;
    decision: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [reviewRemarks, setReviewRemarks] = useState('');
  const [reviewing, setReviewing] = useState(false);

  const fetchLogs = useCallback(async () => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    if (isMountedRef.current) {
      setLoading(true);
      setFetchError(null);
    }
    try {
      const params: Record<string, string | number> = { month, year, nocache: 1 };
      if (isLeader && leaderScope === 'ALL_PENDING') {
        params.status = 'PENDING';
      } else if (isLeader && teacherId) {
        params.teacher_id = teacherId;
      }
      const res = await apiClient.get<{
        results?: MobileManualTimeLogItem[];
        pending_count?: number;
      }>(ENDPOINTS.CAMPUS_MANUAL_TIME_LOGS, { params, signal: controller.signal });
      if (!isMountedRef.current || controller.signal.aborted) return;
      const list = Array.isArray(res.data?.results) ? res.data.results : [];
      setLogs(list);
      setPendingCount(
        Number(res.data?.pending_count ?? list.filter((x) => x.status === 'PENDING').length)
      );
    } catch (err: unknown) {
      if (controller.signal.aborted || isCanceledError(err) || !isMountedRef.current) return;
      setLogs([]);
      setFetchError(getFriendlyErrorMessage(err, 'Could not load manual time logs.'));
    } finally {
      if (isMountedRef.current && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [month, year, isLeader, teacherId, leaderScope]);

  useEffect(() => {
    if (!visible) return;
    setAttendanceDate(
      prefillDate || getDefaultDateForMonth(month, year, getManilaDateString(getServerNow()))
    );
    setTimeIn('');
    setTimeOut('');
    setReason('');
    setReviewItem(null);
    setLeaderScope('THIS_TEACHER');
    setMode(!isLeader && prefillDate && !isDtrApproved ? 'SUBMIT' : 'LIST');
  }, [visible, prefillDate, isDtrApproved, month, year, teacherId, isLeader]);

  useEffect(() => {
    if (!visible) return;
    setLogs([]);
    setFetchError(null);
    void fetchLogs();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [visible, fetchLogs]);

  const handleSubmit = async () => {
    if (submitting || isDtrApproved) return;
    const cleanDate = cleanText(attendanceDate, 10);
    const cleanIn = cleanText(timeIn, 5);
    const cleanOut = cleanText(timeOut, 5);
    const cleanReason = cleanText(reason, 400);

    if (!DATE_ISO_RE.test(cleanDate)) {
      showNotice('Invalid Date', 'Enter the date as YYYY-MM-DD (for example, 2026-12-09).');
      return;
    }
    const [yy, mm, dd] = cleanDate.split('-').map((n) => Number(n));
    const parsedDate = new Date(Date.UTC(yy, mm - 1, dd));
    if (
      parsedDate.getUTCFullYear() !== yy ||
      parsedDate.getUTCMonth() !== mm - 1 ||
      parsedDate.getUTCDate() !== dd
    ) {
      showNotice('Invalid Calendar Date', `${cleanDate} is not a real calendar date.`);
      return;
    }
    if (!cleanIn && !cleanOut) {
      showNotice('Time Required', 'Enter Arrival (HH:MM) or Departure (HH:MM), or both.');
      return;
    }
    if (cleanIn && !TIME_24H_RE.test(cleanIn)) {
      showNotice('Invalid Arrival', 'Use 24-hour HH:MM format (for example, 07:30).');
      return;
    }
    if (cleanOut && !TIME_24H_RE.test(cleanOut)) {
      showNotice('Invalid Departure', 'Use 24-hour HH:MM format (for example, 17:00).');
      return;
    }
    if (cleanIn && cleanOut && cleanOut <= cleanIn) {
      showNotice('Invalid Time Range', 'Departure must be later than Arrival.');
      return;
    }
    if (cleanReason.length < 5) {
      showNotice('Reason Required', 'Please explain why attendance was not recorded (at least 5 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        attendance_date: cleanDate,
        time_in: cleanIn || null,
        time_out: cleanOut || null,
        reason: cleanReason,
      };
      if (isLeader && teacherId) {
        payload.teacher_id = teacherId;
      }
      const res = await apiClient.post(ENDPOINTS.CAMPUS_MANUAL_TIME_LOGS, payload);
      if (!isMountedRef.current) return;
      showNotice(
        'Waiting for Approval',
        res.data?.message ||
          'Manual time log submitted. Waiting for Department Head approval before it reflects on your DTR.'
      );
      setMode('LIST');
      setTimeIn('');
      setTimeOut('');
      setReason('');
      await fetchLogs();
      if (isMountedRef.current) onChanged?.();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      showNotice(
        'Could Not Submit',
        getFriendlyErrorMessage(err, 'Could not submit manual time log.')
      );
    } finally {
      if (isMountedRef.current) setSubmitting(false);
    }
  };

  const handleConfirmReview = async () => {
    if (!reviewItem || reviewing) return;
    const cleanRemarks = cleanText(reviewRemarks, 400);
    if (reviewItem.decision === 'REJECT' && cleanRemarks.length < 3) {
      showNotice('Reason Required', 'Please enter a short reason before rejecting.');
      return;
    }
    setReviewing(true);
    try {
      const actionPath = reviewItem.decision === 'APPROVE' ? 'approve' : 'reject';
      const res = await apiClient.post(
        `${ENDPOINTS.CAMPUS_MANUAL_TIME_LOGS}${reviewItem.item.id}/${actionPath}/`,
        { remarks: cleanRemarks }
      );
      if (!isMountedRef.current) return;
      showNotice(
        reviewItem.decision === 'APPROVE' ? 'Approved' : 'Rejected',
        res.data?.message ||
          (reviewItem.decision === 'APPROVE'
            ? 'Manual time log approved and applied to the DTR.'
            : 'Manual time log rejected.')
      );
      setReviewItem(null);
      setReviewRemarks('');
      await fetchLogs();
      if (isMountedRef.current) onChanged?.();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      showNotice(
        'Unable to Update',
        getFriendlyErrorMessage(err, 'Could not update manual time log.')
      );
    } finally {
      if (isMountedRef.current) setReviewing(false);
    }
  };

  const handleCancel = (item: MobileManualTimeLogItem) => {
    confirmAction(
      'Cancel Pending Time Log?',
      `Remove the pending manual time log for ${item.attendance_date}?`,
      'Cancel Request',
      () => {
        void (async () => {
          try {
            await apiClient.delete(`${ENDPOINTS.CAMPUS_MANUAL_TIME_LOGS}${item.id}/`);
            showNotice('Cancelled', 'Pending manual time log cancelled.');
            await fetchLogs();
            onChanged?.();
          } catch (err: unknown) {
            showNotice('Notice', getFriendlyErrorMessage(err, 'Could not cancel request.'));
          }
        })();
      },
      true
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <View style={[styles.header, { borderBottomColor: palette.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: palette.textPrimary }]}>Manual Time Logs</Text>
              <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
                Waiting for Department Head approval before reflecting on DTR
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={palette.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={[styles.tabRow, { backgroundColor: palette.surfaceSubtle, borderColor: palette.border }]}>
            <TouchableOpacity
              style={[styles.tabBtn, mode === 'LIST' && { backgroundColor: palette.buttonBg }]}
              onPress={() => setMode('LIST')}
            >
              <Text style={[styles.tabText, { color: mode === 'LIST' ? palette.onPrimary : palette.textSecondary }]}>
                Requests ({logs.length}){pendingCount > 0 ? ` • ${pendingCount} Pending` : ''}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.tabBtn,
                mode === 'SUBMIT' && { backgroundColor: palette.buttonBg },
                isDtrApproved && { opacity: 0.45 },
              ]}
              disabled={isDtrApproved}
              onPress={() => setMode('SUBMIT')}
            >
              <Text style={[styles.tabText, { color: mode === 'SUBMIT' ? palette.onPrimary : palette.textSecondary }]}>
                + Add Time Log
              </Text>
            </TouchableOpacity>
          </View>

          {isLeader && mode === 'LIST' && !reviewItem && (
            <View style={styles.scopeRow}>
              <TouchableOpacity
                style={[
                  styles.scopeChip,
                  {
                    backgroundColor:
                      leaderScope === 'THIS_TEACHER' ? palette.primarySoft : palette.surfaceSubtle,
                    borderColor:
                      leaderScope === 'THIS_TEACHER' ? palette.primary : palette.border,
                  },
                ]}
                onPress={() => setLeaderScope('THIS_TEACHER')}
              >
                <Text
                  style={[
                    styles.scopeChipText,
                    { color: leaderScope === 'THIS_TEACHER' ? palette.primary : palette.textSecondary },
                  ]}
                >
                  This Teacher
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.scopeChip,
                  {
                    backgroundColor:
                      leaderScope === 'ALL_PENDING' ? palette.warningLight : palette.surfaceSubtle,
                    borderColor:
                      leaderScope === 'ALL_PENDING' ? palette.warning : palette.border,
                  },
                ]}
                onPress={() => setLeaderScope('ALL_PENDING')}
              >
                <Text
                  style={[
                    styles.scopeChipText,
                    { color: leaderScope === 'ALL_PENDING' ? palette.warning : palette.textSecondary },
                  ]}
                >
                  All Pending ({pendingCount})
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {reviewItem ? (
            <View style={styles.bodyPad}>
              <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                {reviewItem.decision === 'APPROVE' ? 'Approve Manual Time Log' : 'Reject Manual Time Log'}
              </Text>
              <Text style={[styles.metaLine, { color: palette.textSecondary }]}>
                {reviewItem.item.teacher_name} • {reviewItem.item.attendance_date}
              </Text>
              <Text style={[styles.metaLine, { color: palette.textPrimary }]}>
                Arrival: {reviewItem.item.time_in_display || '—'} • Departure: {reviewItem.item.time_out_display || '—'}
              </Text>
              <Text style={[styles.metaLine, { color: palette.textSecondary }]}>
                Reason: {reviewItem.item.reason}
              </Text>

              <TextInput
                style={[
                  styles.textArea,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.borderStrong,
                    color: palette.textPrimary,
                  },
                ]}
                multiline
                value={reviewRemarks}
                onChangeText={setReviewRemarks}
                placeholder={
                  reviewItem.decision === 'APPROVE'
                    ? 'Optional approval note...'
                    : 'Enter reason for rejection...'
                }
                placeholderTextColor={palette.textMuted}
              />

              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={[styles.btn, { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong }]}
                  onPress={() => setReviewItem(null)}
                >
                  <Text style={[styles.btnText, { color: palette.textPrimary }]}>Back</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.btn,
                    {
                      backgroundColor: reviewItem.decision === 'APPROVE' ? palette.success : palette.danger,
                      borderColor: reviewItem.decision === 'APPROVE' ? palette.success : palette.danger,
                    },
                  ]}
                  disabled={reviewing}
                  onPress={() => void handleConfirmReview()}
                >
                  {reviewing ? (
                    <ActivityIndicator size="small" color={palette.onPrimary} />
                  ) : (
                    <Text style={[styles.btnText, { color: palette.onPrimary }]}>
                      {reviewItem.decision === 'APPROVE' ? 'Approve & Apply' : 'Confirm Reject'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          ) : mode === 'SUBMIT' ? (
            <ScrollView contentContainerStyle={styles.bodyPad}>
              <Text style={[styles.label, { color: palette.textSecondary }]}>Attendance Date (YYYY-MM-DD)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong, color: palette.textPrimary }]}
                value={attendanceDate}
                onChangeText={setAttendanceDate}
                placeholder="2026-12-09"
                placeholderTextColor={palette.textMuted}
              />

              <View style={styles.twoCol}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>Arrival (24h HH:MM)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong, color: palette.textPrimary }]}
                    value={timeIn}
                    onChangeText={setTimeIn}
                    placeholder="07:30"
                    placeholderTextColor={palette.textMuted}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>Departure (24h HH:MM)</Text>
                  <TextInput
                    style={[styles.input, { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong, color: palette.textPrimary }]}
                    value={timeOut}
                    onChangeText={setTimeOut}
                    placeholder="17:00"
                    placeholderTextColor={palette.textMuted}
                  />
                </View>
              </View>

              <Text style={[styles.label, { color: palette.textSecondary }]}>Reason *</Text>
              <TextInput
                style={[styles.textArea, { backgroundColor: palette.surfaceSubtle, borderColor: palette.borderStrong, color: palette.textPrimary }]}
                multiline
                value={reason}
                onChangeText={setReason}
                placeholder="Example: Phone battery ran out before 5:00 PM Time Out."
                placeholderTextColor={palette.textMuted}
              />

              <TouchableOpacity
                style={[styles.submitBtn, { backgroundColor: palette.buttonBg }]}
                disabled={submitting}
                onPress={() => void handleSubmit()}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={palette.onPrimary} />
                ) : (
                  <Text style={[styles.btnText, { color: palette.onPrimary }]}>
                    Submit for Dept Head Approval
                  </Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          ) : (
            <ScrollView contentContainerStyle={styles.bodyPad}>
              {loading ? (
                <ActivityIndicator size="small" color={palette.primary} style={{ marginVertical: 20 }} />
              ) : fetchError ? (
                <View style={styles.errorBox}>
                  <Text style={[styles.emptyText, { color: palette.danger, paddingVertical: 6 }]}>
                    {fetchError}
                  </Text>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: palette.buttonBg }]}
                    onPress={() => void fetchLogs()}
                  >
                    <Text style={[styles.smallBtnText, { color: palette.onPrimary }]}>Try Again</Text>
                  </TouchableOpacity>
                </View>
              ) : logs.length === 0 ? (
                <Text style={[styles.emptyText, { color: palette.textSecondary }]}>
                  No manual time log requests for this month.
                </Text>
              ) : (
                logs.map((item) => {
                  const statusColor =
                    item.status === 'APPROVED'
                      ? palette.success
                      : item.status === 'REJECTED'
                        ? palette.danger
                        : palette.warning;
                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.logCard,
                        { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
                      ]}
                    >
                      <View style={styles.logHeader}>
                        <Text style={[styles.logDate, { color: palette.textPrimary }]}>
                          {isLeader ? `${item.teacher_name} • ` : ''}
                          {item.attendance_date}
                        </Text>
                        <Text style={[styles.statusBadge, { color: statusColor, borderColor: statusColor }]}>
                          {item.status === 'PENDING' ? 'Pending Dept Head' : item.status}
                        </Text>
                      </View>
                      <Text style={[styles.metaLine, { color: palette.textPrimary }]}>
                        Arrival: {item.time_in_display || '—'}   •   Departure: {item.time_out_display || '—'}
                      </Text>
                      <Text style={[styles.metaLine, { color: palette.textSecondary }]}>
                        {item.reason}
                      </Text>
                      {item.review_remarks ? (
                        <Text style={[styles.metaLine, { color: palette.textMuted }]}>
                          Review ({item.reviewed_by_name || 'Leader'}): {item.review_remarks}
                        </Text>
                      ) : null}

                      {(item.can_review || item.can_cancel) && (
                        <View style={styles.actionRow}>
                          {item.can_review && (
                            <>
                              <TouchableOpacity
                                style={[styles.smallBtn, { backgroundColor: palette.success }]}
                                onPress={() => {
                                  setReviewRemarks('');
                                  setReviewItem({ item, decision: 'APPROVE' });
                                }}
                              >
                                <Text style={[styles.smallBtnText, { color: palette.onPrimary }]}>Approve</Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.smallBtn, { backgroundColor: palette.danger }]}
                                onPress={() => {
                                  setReviewRemarks('');
                                  setReviewItem({ item, decision: 'REJECT' });
                                }}
                              >
                                <Text style={[styles.smallBtnText, { color: palette.onPrimary }]}>Reject</Text>
                              </TouchableOpacity>
                            </>
                          )}
                          {item.can_cancel && (
                            <TouchableOpacity
                              style={[
                                styles.smallBtn,
                                { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.borderStrong },
                              ]}
                              onPress={() => handleCancel(item)}
                            >
                              <Text style={[styles.smallBtnText, { color: palette.textPrimary }]}>Cancel</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', padding: 16, backgroundColor: 'rgba(15, 23, 42, 0.55)' },
  card: { borderRadius: 16, borderWidth: 1, maxHeight: '85%', overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', padding: 14, borderBottomWidth: 1 },
  title: { fontSize: 16, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  closeBtn: { padding: 4 },
  tabRow: { flexDirection: 'row', margin: 12, marginBottom: 4, borderRadius: 10, borderWidth: 1, padding: 3 },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  tabText: { fontSize: 12.5, fontWeight: '700' },
  scopeRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 4 },
  scopeChip: { flex: 1, borderWidth: 1, borderRadius: 8, paddingVertical: 6, alignItems: 'center' },
  scopeChipText: { fontSize: 11.5, fontWeight: '700' },
  errorBox: { alignItems: 'center', gap: 8, paddingVertical: 14 },
  bodyPad: { padding: 14, gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '800' },
  label: { fontSize: 12, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13.5 },
  textArea: { borderWidth: 1, borderRadius: 10, padding: 10, minHeight: 74, textAlignVertical: 'top', fontSize: 13 },
  twoCol: { flexDirection: 'row', gap: 10 },
  submitBtn: { borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  emptyText: { textAlign: 'center', fontSize: 13, paddingVertical: 20 },
  logCard: { borderWidth: 1, borderRadius: 12, padding: 11, gap: 5 },
  logHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  logDate: { fontSize: 13, fontWeight: '800', flex: 1 },
  statusBadge: { fontSize: 10.5, fontWeight: '800', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  metaLine: { fontSize: 12, lineHeight: 17 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  btn: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  btnText: { fontSize: 13, fontWeight: '800' },
  smallBtn: { borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7 },
  smallBtnText: { fontSize: 12, fontWeight: '700' },
});

export default ManualTimeLogModal;
