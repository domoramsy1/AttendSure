// AttendSure Mobile - Gate Pass Issue & Edit Modal
// File: D:\AttendSure\mobile\src\components\gatepass\GatePassIssueModal.tsx

import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import ChipRow from '../common/ChipRow';
import {
  STUDENT_PASS_TYPES,
  TEACHER_PASS_TYPES,
  extractFilenameFromUrl,
  formatFileSize,
  isPdfReference,
  type ExitPassItem,
  type GatePassFormState,
  type PendingProofSelection,
  type StudentChoice,
  type TeacherChoice,
} from './gatePassShared';

export interface GatePassIssueModalProps {
  visible: boolean;
  onClose: () => void;
  editingPass: ExitPassItem | null;
  allowStudentPass: boolean;
  isLeader: boolean;
  passScope: 'STUDENT' | 'TEACHER';
  onChangePassScope: (scope: 'STUDENT' | 'TEACHER') => void;
  form: GatePassFormState;
  setForm: React.Dispatch<React.SetStateAction<GatePassFormState>>;
  studentPickerSearch: string;
  setStudentPickerSearch: (value: string) => void;
  filteredStudentChoices: StudentChoice[];
  teacherChoices: TeacherChoice[];
  pendingProof: PendingProofSelection | null;
  resolvedExistingProof: string | null;
  pickingProof: boolean;
  submitting: boolean;
  onPickFromCamera: () => void;
  onPickFromGallery: () => void;
  onPickDocument: () => void;
  onRemoveProof: () => void;
  onOpenExternalDocument: (url: string | null) => void;
  onSubmit: () => void;
}

export const GatePassIssueModal: React.FC<GatePassIssueModalProps> = ({
  visible,
  onClose,
  editingPass,
  allowStudentPass,
  isLeader,
  passScope,
  onChangePassScope,
  form,
  setForm,
  studentPickerSearch,
  setStudentPickerSearch,
  filteredStudentChoices,
  teacherChoices,
  pendingProof,
  resolvedExistingProof,
  pickingProof,
  submitting,
  onPickFromCamera,
  onPickFromGallery,
  onPickDocument,
  onRemoveProof,
  onOpenExternalDocument,
  onSubmit,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const passTypePresets = passScope === 'STUDENT' ? STUDENT_PASS_TYPES : TEACHER_PASS_TYPES;
  const hasAnyProofInForm = Boolean(pendingProof || resolvedExistingProof);
  const formProofIsPdf = pendingProof
    ? pendingProof.kind === 'pdf'
    : isPdfReference(resolvedExistingProof);
  const formProofImageUri = pendingProof
    ? pendingProof.kind === 'image'
      ? pendingProof.dataUrl || pendingProof.nativeUri || null
      : null
    : !formProofIsPdf
      ? resolvedExistingProof
      : null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBg}>
        <View style={styles.modalCard}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalHeading}>
              {editingPass ? `Edit Pass ${editingPass.pass_number}` : 'Issue Authorized Exit Pass'}
            </Text>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={22} color={palette.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            {!editingPass && allowStudentPass && (
              <View style={styles.switchRow}>
                <TouchableOpacity
                  style={[styles.switchBtn, passScope === 'STUDENT' && styles.switchBtnActive]}
                  onPress={() => onChangePassScope('STUDENT')}
                >
                  <Text
                    style={[styles.switchText, passScope === 'STUDENT' && styles.switchTextActive]}
                  >
                    Student Exit Pass
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.switchBtn, passScope === 'TEACHER' && styles.switchBtnActive]}
                  onPress={() => onChangePassScope('TEACHER')}
                >
                  <Text
                    style={[styles.switchText, passScope === 'TEACHER' && styles.switchTextActive]}
                  >
                    Official Locator Slip
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {!isLeader && passScope === 'TEACHER' && !editingPass && (
              <View style={styles.infoNoteBanner}>
                <Ionicons name="information-circle-outline" size={16} color={palette.warning} />
                <Text style={styles.infoNoteText}>
                  Teacher Locator Slips start as Pending Approval until approved by a school leader (Admin, Principal, or Department Head).
                </Text>
              </View>
            )}

            {/* Searchable Student Picker */}
            {!editingPass && allowStudentPass && passScope === 'STUDENT' && (
              <>
                <Text style={styles.inputLabel}>Select Student *</Text>
                <TextInput
                  style={styles.inputField}
                  placeholder="Type student name or LRN to filter..."
                  placeholderTextColor={palette.textMuted}
                  value={studentPickerSearch}
                  onChangeText={setStudentPickerSearch}
                />
                <ChipRow
                  options={filteredStudentChoices.map((st) => ({
                    key: String(st.id),
                    label: `${st.full_name} (${st.section_name || st.lrn})`,
                  }))}
                  selected={form.student_id}
                  onSelect={(id) => setForm((p) => ({ ...p, student_id: id }))}
                  contentContainerStyle={{ paddingVertical: 6 }}
                />
              </>
            )}

            {/* Teacher Picker for School Leaders issuing Official Locator Slips */}
            {!editingPass && passScope === 'TEACHER' && isLeader && teacherChoices.length > 0 && (
              <>
                <Text style={styles.inputLabel}>Select Teacher *</Text>
                <ChipRow
                  options={teacherChoices.map((t) => ({
                    key: String(t.id),
                    label: t.full_name,
                  }))}
                  selected={form.teacher_id}
                  onSelect={(id) => setForm((p) => ({ ...p, teacher_id: id }))}
                  contentContainerStyle={{ paddingVertical: 6 }}
                />
              </>
            )}

            <Text style={styles.inputLabel}>Pass Type</Text>
            <ChipRow
              options={passTypePresets.map((pt) => ({ key: pt, label: pt }))}
              selected={form.pass_type}
              onSelect={(pt) => setForm((p) => ({ ...p, pass_type: pt }))}
              contentContainerStyle={{ paddingVertical: 4 }}
            />

            <Text style={styles.inputLabel}>Destination *</Text>
            <TextInput
              style={styles.inputField}
              placeholder="e.g. School Clinic, Division Office"
              placeholderTextColor={palette.textMuted}
              maxLength={160}
              value={form.destination}
              onChangeText={(val) => setForm((p) => ({ ...p, destination: val }))}
            />

            <Text style={styles.inputLabel}>Official Reason *</Text>
            <TextInput
              style={[styles.inputField, { height: 70, textAlignVertical: 'top', paddingTop: 8 }]}
              placeholder="Enter reason for leaving campus..."
              placeholderTextColor={palette.textMuted}
              multiline
              maxLength={300}
              value={form.reason}
              onChangeText={(val) => setForm((p) => ({ ...p, reason: val }))}
            />

            <Text style={styles.inputLabel}>Allowed Duration (Hours, 1 to 12)</Text>
            <TextInput
              style={styles.inputField}
              placeholder="2"
              placeholderTextColor={palette.textMuted}
              keyboardType="numeric"
              maxLength={2}
              value={form.duration_hours}
              onChangeText={(val) => setForm((p) => ({ ...p, duration_hours: val }))}
            />

            {/* Flexible Proof Attachment Picker (Camera, Gallery, or PDF/File) */}
            <View style={styles.proofPickerCard}>
              <Text style={styles.inputLabel}>
                {passScope === 'STUDENT'
                  ? 'Written Excuse / Clearance Proof (Photo or PDF)'
                  : 'Travel Order / Supporting Proof (Photo or PDF)'}
              </Text>
              <Text style={styles.proofHelperText}>
                {passScope === 'STUDENT'
                  ? 'Optional: attach a photo, gallery image, or PDF scan of the written excuse letter or clinic clearance (up to 2 MB).'
                  : 'Optional: attach a photo, gallery image, or PDF of your travel order or memo (up to 2 MB).'}
              </Text>

              {hasAnyProofInForm &&
                (formProofIsPdf ? (
                  <View style={styles.docPreviewCard}>
                    <View style={styles.docBadge}>
                      <Ionicons name="document-text-outline" size={20} color={palette.primary} />
                      <Text style={styles.docBadgeText}>PDF</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.docFileName} numberOfLines={1}>
                        {pendingProof?.name || extractFilenameFromUrl(resolvedExistingProof)}
                      </Text>
                      <Text style={styles.docMetaText}>
                        {pendingProof?.sizeBytes
                          ? `PDF Document • ${formatFileSize(pendingProof.sizeBytes)}`
                          : 'Attached PDF Document'}
                      </Text>
                    </View>
                    {resolvedExistingProof && !pendingProof && (
                      <TouchableOpacity
                        style={styles.openDocSmallBtn}
                        onPress={() => onOpenExternalDocument(resolvedExistingProof)}
                      >
                        <Text style={styles.openDocSmallBtnText}>Open</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : formProofImageUri ? (
                  <View style={styles.imagePreviewWrap}>
                    <Image
                      source={{ uri: formProofImageUri }}
                      style={styles.proofFormImage}
                      contentFit="contain"
                    />
                  </View>
                ) : null)}

              <View style={styles.proofActionRow}>
                {Platform.OS !== 'web' && (
                  <>
                    <TouchableOpacity
                      style={[styles.proofActionBtn, (pickingProof || submitting) && { opacity: 0.6 }]}
                      onPress={onPickFromCamera}
                      disabled={pickingProof || submitting}
                    >
                      <Ionicons name="camera-outline" size={14} color={palette.primary} />
                      <Text style={styles.proofActionBtnText}>Camera</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.proofActionBtn, (pickingProof || submitting) && { opacity: 0.6 }]}
                      onPress={onPickFromGallery}
                      disabled={pickingProof || submitting}
                    >
                      <Ionicons name="images-outline" size={14} color={palette.primary} />
                      <Text style={styles.proofActionBtnText}>Gallery</Text>
                    </TouchableOpacity>
                  </>
                )}
                <TouchableOpacity
                  style={[styles.proofActionBtn, (pickingProof || submitting) && { opacity: 0.6 }]}
                  onPress={onPickDocument}
                  disabled={pickingProof || submitting}
                >
                  <Ionicons name="document-attach-outline" size={14} color={palette.primary} />
                  <Text style={styles.proofActionBtnText}>
                    {Platform.OS === 'web' ? 'Choose Photo or PDF' : 'PDF / File'}
                  </Text>
                </TouchableOpacity>
              </View>

              {hasAnyProofInForm && (
                <TouchableOpacity
                  style={styles.removeProofBtn}
                  onPress={onRemoveProof}
                  disabled={submitting}
                >
                  <Ionicons name="trash-outline" size={14} color={palette.danger} />
                  <Text style={styles.removeProofBtnText}>Remove Attached Proof</Text>
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              style={[styles.submitBtn, submitting && { opacity: 0.65 }]}
              onPress={onSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator size="small" color={palette.onPrimary} />
              ) : (
                <Text style={styles.submitBtnText}>
                  {editingPass
                    ? 'Save Pass Changes'
                    : !isLeader && passScope === 'TEACHER'
                      ? 'Submit Locator Slip for Approval'
                      : 'Issue Exit Pass'}
                </Text>
              )}
            </TouchableOpacity>
          </ScrollView>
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
    switchRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
    switchBtn: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      alignItems: 'center',
    },
    switchBtnActive: { backgroundColor: palette.buttonBg, borderColor: palette.buttonBg },
    switchText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.textSecondary },
    switchTextActive: { color: palette.onPrimary },
    infoNoteBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.warningLight,
      borderWidth: 1,
      borderColor: palette.warning,
      marginBottom: 6,
    },
    infoNoteText: { flex: 1, fontSize: fonts.xxs, color: palette.textPrimary, lineHeight: 15 },
    inputLabel: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.textSecondary,
      marginTop: 8,
      marginBottom: 4,
    },
    inputField: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 12,
      height: 42,
      fontSize: fonts.sm,
      color: palette.textPrimary,
    },
    proofPickerCard: {
      marginTop: 10,
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 8,
    },
    proofHelperText: { fontSize: fonts.xxs, color: palette.textMuted, lineHeight: 15 },
    proofActionRow: { flexDirection: 'row', gap: 6 },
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
    removeProofBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      height: 34,
      borderRadius: 8,
      backgroundColor: palette.dangerLight,
    },
    removeProofBtnText: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.danger },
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
    imagePreviewWrap: {
      borderRadius: 10,
      overflow: 'hidden',
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      padding: 6,
    },
    proofFormImage: { width: '100%', height: 130, borderRadius: 8 },
    submitBtn: {
      backgroundColor: palette.buttonBg,
      height: 46,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 14,
    },
    submitBtnText: { color: palette.onPrimary, fontSize: fonts.sm, fontWeight: fonts.weight.extrabold },
  });

export default GatePassIssueModal;
