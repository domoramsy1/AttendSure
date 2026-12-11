// AttendSure Mobile - Gate Pass Detail Modal
// File: D:\AttendSure\mobile\src\components\gatepass\GatePassDetailModal.tsx

import React, { useMemo, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import QRCode from 'react-native-qrcode-svg';
import { useThemeMode } from '../../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage, QR_COLORS, type ThemePalette } from '../../constants/theme';
import { formatDateTime12h } from '../../utils/formatters';
import { resolveMediaUrl, showNotice } from '../../utils/helpers';
import MobileExportBar from '../common/MobileExportBar';
import { DepEdMobileBrandBanner } from '../reports/DepEdReportHeaderFooter';
import {
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../../utils/mobileExport';
import {
  extractFilenameFromUrl,
  formatPassStatusLabel,
  isPdfReference,
  type ExitPassItem,
} from './gatePassShared';

export interface GatePassDetailModalProps {
  selectedPass: ExitPassItem | null;
  onClose: () => void;
  serverBase: string;
  currentUserId?: number | string;
  currentTeacherId?: number | string | null;
  isSuperuser?: boolean;
  isLeader: boolean;
  allowStudentPass: boolean;
  actionBusy: boolean;
  onOpenExternalDocument: (url: string | null) => void;
  onMarkReturned: (pass: ExitPassItem) => void;
  onApprove: (pass: ExitPassItem) => void;
  onEdit: (pass: ExitPassItem) => void;
  onCancel: (pass: ExitPassItem) => void;
  onDelete: (pass: ExitPassItem) => void;
}

export const GatePassDetailModal: React.FC<GatePassDetailModalProps> = ({
  selectedPass,
  onClose,
  serverBase,
  currentUserId,
  currentTeacherId,
  isSuperuser = false,
  isLeader,
  allowStudentPass,
  actionBusy,
  onOpenExternalDocument,
  onMarkReturned,
  onApprove,
  onEdit,
  onCancel,
  onDelete,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const selectedPassProofUrl = selectedPass
    ? resolveMediaUrl(selectedPass.attachment_url || selectedPass.attachment, serverBase)
    : null;
  const selectedPassProofIsPdf = isPdfReference(selectedPassProofUrl);

  const handleExportPassSlip = async (fmt: CanonicalExportFormat | 'print') => {
    if (!selectedPass) return;
    setExportingFormat(fmt);
    try {
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `Exit_Pass_${selectedPass.pass_number || selectedPass.id}`,
        title:
          selectedPass.pass_scope === 'TEACHER'
            ? 'Official Teacher Locator / Exit Pass Slip'
            : 'Official Student Exit Pass Slip',
        subtitle: `Pass No.: ${selectedPass.pass_number} • Status: ${formatPassStatusLabel(selectedPass.pass_status)}`,
        headers: ['Field', 'Details'],
        rows: [
          ['Pass Number', selectedPass.pass_number],
          ['Pass Scope', selectedPass.pass_scope],
          ['Holder', selectedPass.person_name],
          ['Pass Type', selectedPass.pass_type || 'Official Pass'],
          ['Destination', selectedPass.destination || '—'],
          ['Reason', selectedPass.reason || '—'],
          ['Valid Until', formatDateTime12h(selectedPass.valid_until)],
          ['Status', formatPassStatusLabel(selectedPass.pass_status)],
          ['Issued / Requested By', selectedPass.issued_by_name || '—'],
          ['Approved By', selectedPass.approved_by_name || 'Pending'],
          ['QR Verification Code', `ATTENDSURE-PASS:${cleanText(selectedPass.pass_number, 64)}`],
        ],
        jsonPayload: selectedPass,
        landscape: false,
      });
    } catch (err: unknown) {
      showNotice('Export Failed', getFriendlyErrorMessage(err, 'Could not export this exit pass right now.'));
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <Modal visible={Boolean(selectedPass)} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBg}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalHeading}>Exit Pass Details</Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={22} color={palette.textPrimary} />
            </TouchableOpacity>
          </View>

          {selectedPass && (
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={{ marginBottom: 10, gap: 8 }}>
                <DepEdMobileBrandBanner
                  title={
                    selectedPass.pass_scope === 'TEACHER'
                      ? 'Official Teacher Locator Slip'
                      : 'Official Student Exit Pass'
                  }
                  subtitle={`Pass No.: ${selectedPass.pass_number}`}
                  showFooterEmblem
                />
                <MobileExportBar
                  fullWidth
                  compact
                  onPrint={() => void handleExportPassSlip('print')}
                  onExport={(fmt) => void handleExportPassSlip(fmt)}
                  loadingFormat={exportingFormat}
                  exportLabel="Export Slip"
                  printLabel="Print Slip"
                />
              </View>

              <View style={styles.qrArea}>
                <View style={styles.qrQuietZone}>
                  <QRCode
                    value={`ATTENDSURE-PASS:${cleanText(selectedPass.pass_number, 64)}`}
                    size={155}
                    color={QR_COLORS.foreground}
                    backgroundColor={QR_COLORS.background}
                  />
                </View>
                <Text style={styles.qrHint}>
                  {selectedPass.pass_status === 'PENDING_APPROVAL'
                    ? 'Waiting for a school leader (Admin, Principal, or Department Head) to approve this locator slip.'
                    : selectedPass.pass_scope === 'STUDENT'
                      ? 'Official student exit pass issued by school staff after verifying written excuse or clearance.'
                      : 'Approved official locator slip protecting the teacher from false alerts until the scheduled return time.'}
                </Text>
              </View>

              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Pass Number:</Text>
                <Text style={styles.infoVal}>{selectedPass.pass_number}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Holder:</Text>
                <Text style={styles.infoVal}>{selectedPass.person_name}</Text>
              </View>
              {selectedPass.pass_type ? (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Pass Type:</Text>
                  <Text style={styles.infoVal}>{selectedPass.pass_type}</Text>
                </View>
              ) : null}
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Destination:</Text>
                <Text style={styles.infoVal}>{selectedPass.destination}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Reason:</Text>
                <Text style={styles.infoVal}>{selectedPass.reason}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Valid Until:</Text>
                <Text style={styles.infoVal}>{formatDateTime12h(selectedPass.valid_until)}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Status:</Text>
                <Text style={styles.infoVal}>{formatPassStatusLabel(selectedPass.pass_status)}</Text>
              </View>
              {selectedPass.issued_by_name ? (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Issued / Requested By:</Text>
                  <Text style={styles.infoVal}>{selectedPass.issued_by_name}</Text>
                </View>
              ) : null}
              {selectedPass.approved_by_name ? (
                <View style={styles.infoRow}>
                  <Text style={styles.infoLabel}>Approved By:</Text>
                  <Text style={styles.infoVal}>{selectedPass.approved_by_name}</Text>
                </View>
              ) : null}

              {selectedPassProofUrl ? (
                <View style={styles.proofBox}>
                  <Text style={styles.infoLabel}>
                    {selectedPass.pass_scope === 'STUDENT'
                      ? 'Attached Hardcopy Excuse Letter / Proof:'
                      : 'Attached Supporting Proof Document:'}
                  </Text>
                  {selectedPassProofIsPdf ? (
                    <View style={styles.docPreviewCard}>
                      <View style={styles.docBadge}>
                        <Ionicons name="document-text-outline" size={20} color={palette.primary} />
                        <Text style={styles.docBadgeText}>PDF</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.docFileName} numberOfLines={1}>
                          {extractFilenameFromUrl(selectedPassProofUrl)}
                        </Text>
                        <Text style={styles.docMetaText}>PDF Proof Document</Text>
                      </View>
                      <TouchableOpacity
                        style={styles.openDocSmallBtn}
                        onPress={() => onOpenExternalDocument(selectedPassProofUrl)}
                      >
                        <Text style={styles.openDocSmallBtnText}>Open / View</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <>
                      <Image
                        source={{ uri: selectedPassProofUrl }}
                        style={styles.proofImage}
                        contentFit="contain"
                      />
                      <TouchableOpacity
                        style={[styles.proofActionBtn, { marginTop: 4 }]}
                        onPress={() => onOpenExternalDocument(selectedPassProofUrl)}
                      >
                        <Ionicons name="open-outline" size={14} color={palette.primary} />
                        <Text style={styles.proofActionBtnText}>Open Full Image</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              ) : null}

              {(selectedPass.pass_status === 'ACTIVE' || selectedPass.pass_status === 'OVERDUE') && (
                <TouchableOpacity
                  style={[styles.confirmExitBtn, actionBusy && { opacity: 0.6 }]}
                  onPress={() => onMarkReturned(selectedPass)}
                  disabled={actionBusy}
                >
                  <Ionicons name="checkmark-circle" size={16} color={palette.onPrimary} />
                  <Text style={styles.confirmExitBtnText}>Mark Returned to Campus</Text>
                </TouchableOpacity>
              )}

              {(() => {
                const isOwnTeacherSlip =
                  selectedPass.pass_scope === 'TEACHER' &&
                  ((currentTeacherId != null &&
                    selectedPass.teacher != null &&
                    Number(selectedPass.teacher) === Number(currentTeacherId)) ||
                    (currentUserId !== undefined &&
                      selectedPass.issued_by != null &&
                      Number(selectedPass.issued_by) === Number(currentUserId)));
                const isPendingTeacherSlip =
                  selectedPass.pass_scope === 'TEACHER' &&
                  selectedPass.pass_status === 'PENDING_APPROVAL';
                if (!isLeader || !isPendingTeacherSlip) return null;
                if (!isSuperuser && isOwnTeacherSlip) {
                  return (
                    <Text
                      style={{
                        marginTop: 8,
                        fontSize: fonts.xs,
                        fontWeight: fonts.weight.bold,
                        color: palette.textMuted,
                        textAlign: 'center',
                      }}
                    >
                      Waiting for another school leader to approve your locator slip.
                    </Text>
                  );
                }
                return (
                  <TouchableOpacity
                    style={[
                      styles.confirmExitBtn,
                      { backgroundColor: palette.success, marginTop: 8 },
                      actionBusy && { opacity: 0.6 },
                    ]}
                    onPress={() => onApprove(selectedPass)}
                    disabled={actionBusy}
                  >
                    <Ionicons name="shield-checkmark-outline" size={16} color={palette.onPrimary} />
                    <Text style={styles.confirmExitBtnText}>Approve Official Locator Slip</Text>
                  </TouchableOpacity>
                );
              })()}

              {(() => {
                const isIssuer =
                  currentUserId !== undefined &&
                  selectedPass.issued_by !== undefined &&
                  selectedPass.issued_by !== null &&
                  Number(selectedPass.issued_by) === Number(currentUserId);
                const isOwnStudentPass =
                  allowStudentPass && selectedPass.pass_scope === 'STUDENT' && isIssuer;
                const isOwnPendingTeacherSlip =
                  selectedPass.pass_scope === 'TEACHER' &&
                  selectedPass.pass_status === 'PENDING_APPROVAL' &&
                  isIssuer;
                const canEditOrDelete =
                  isLeader ||
                  isOwnPendingTeacherSlip ||
                  (isOwnStudentPass && selectedPass.pass_status !== 'RETURNED');
                const canEditSelected =
                  canEditOrDelete &&
                  selectedPass.pass_status !== 'CANCELLED' &&
                  selectedPass.pass_status !== 'RETURNED';
                const canCancelSelected =
                  (selectedPass.pass_status === 'PENDING_APPROVAL' ||
                    selectedPass.pass_status === 'ACTIVE' ||
                    selectedPass.pass_status === 'OVERDUE') &&
                  (isLeader || isOwnStudentPass);
                if (!canEditOrDelete && !canCancelSelected) return null;
                return (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                    {canEditSelected && (
                      <TouchableOpacity
                        style={[
                          styles.confirmExitBtn,
                          { flex: 1, marginTop: 0, backgroundColor: palette.primarySoft },
                        ]}
                        onPress={() => onEdit(selectedPass)}
                        disabled={actionBusy}
                      >
                        <Ionicons name="create-outline" size={15} color={palette.primary} />
                        <Text style={[styles.confirmExitBtnText, { color: palette.primary }]}>
                          Edit
                        </Text>
                      </TouchableOpacity>
                    )}
                    {canCancelSelected && (
                      <TouchableOpacity
                        style={[
                          styles.confirmExitBtn,
                          { flex: 1, marginTop: 0, backgroundColor: palette.warning },
                        ]}
                        onPress={() => onCancel(selectedPass)}
                        disabled={actionBusy}
                      >
                        <Text style={styles.confirmExitBtnText}>Cancel Pass</Text>
                      </TouchableOpacity>
                    )}
                    {canEditOrDelete && (
                      <TouchableOpacity
                        style={[
                          styles.confirmExitBtn,
                          { width: 46, marginTop: 0, backgroundColor: palette.danger },
                        ]}
                        onPress={() => onDelete(selectedPass)}
                        disabled={actionBusy}
                        accessibilityLabel="Delete Exit Pass"
                      >
                        <Ionicons name="trash-outline" size={16} color={palette.onPrimary} />
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })()}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    modalBg: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.72)',
      justifyContent: 'center',
      padding: 16,
    },
    modalCard: {
      backgroundColor: palette.surface,
      borderRadius: 18,
      padding: 16,
      maxHeight: '88%',
      borderWidth: 1,
      borderColor: palette.border,
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 10,
    },
    modalHeading: { fontSize: fonts.lg, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    qrArea: { alignItems: 'center', marginBottom: 12 },
    qrQuietZone: {
      backgroundColor: QR_COLORS.background,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.border,
      marginBottom: 8,
    },
    qrHint: { fontSize: fonts.xs, color: palette.textSecondary, textAlign: 'center' },
    infoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 7,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
      gap: 10,
    },
    infoLabel: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textMuted },
    infoVal: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
      flex: 1,
      textAlign: 'right',
    },
    proofBox: {
      marginTop: 10,
      gap: 6,
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
    proofImage: { width: '100%', height: 150, borderRadius: 8 },
    docPreviewCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    docBadge: {
      width: 44,
      height: 44,
      borderRadius: 10,
      backgroundColor: palette.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    docBadgeText: { fontSize: 9, fontWeight: fonts.weight.black, color: palette.primary },
    docFileName: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    docMetaText: { fontSize: fonts.xxs, color: palette.textSecondary, marginTop: 1 },
    openDocSmallBtn: {
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: palette.buttonBg,
    },
    openDocSmallBtnText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold, color: palette.onPrimary },
    proofActionBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      height: 38,
      borderRadius: 9,
      backgroundColor: palette.primarySoft,
      borderWidth: 1,
      borderColor: palette.primary,
      paddingHorizontal: 8,
    },
    proofActionBtnText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    confirmExitBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 42,
      borderRadius: 10,
      backgroundColor: palette.buttonBg,
      marginTop: 12,
    },
    confirmExitBtnText: {
      color: palette.onPrimary,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
    },
  });

export default GatePassDetailModal;
