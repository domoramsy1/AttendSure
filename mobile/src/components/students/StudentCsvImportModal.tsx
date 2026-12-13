// AttendSure Mobile - Bulk Student CSV Import Modal (100% Web Parity)
// File: D:\AttendSure\mobile\src\components\students\StudentCsvImportModal.tsx

import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { apiClient } from '../../api/client';
import { ENDPOINTS } from '../../api/endpoints';
import { useThemeMode } from '../../context/ThemeContext';
import { getFriendlyErrorMessage, type ThemePalette } from '../../constants/theme';
import { showNotice } from '../../utils/helpers';
import { exportMobileStructuredDocument } from '../../utils/mobileExport';
import ChipRow from '../common/ChipRow';

export interface CsvImportSectionOption {
  id: number;
  name: string;
  grade_level_name?: string;
}

export interface MobileCsvImportSummary {
  message: string;
  created: number;
  updated: number;
  skipped: number;
  error_count: number;
  errors: Array<{ row: number; lrn?: string; error: string }>;
}

interface PickedCsvFile {
  uri: string;
  name: string;
  size?: number;
  mimeType?: string;
  webFile?: File;
}

export interface StudentCsvImportModalProps {
  visible: boolean;
  onClose: () => void;
  sections: CsvImportSectionOption[];
  defaultSectionId?: number | 'ALL';
  onImported: () => void | Promise<void>;
}

const MAX_CSV_BYTES = 5 * 1024 * 1024;

export const StudentCsvImportModal: React.FC<StudentCsvImportModalProps> = ({
  visible,
  onClose,
  sections,
  defaultSectionId = 'ALL',
  onImported,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const [pickedFile, setPickedFile] = useState<PickedCsvFile | null>(null);
  const [fallbackSectionId, setFallbackSectionId] = useState<string>(
    defaultSectionId !== 'ALL' ? String(defaultSectionId) : ''
  );
  const [autoCreateSections, setAutoCreateSections] = useState<boolean>(true);
  const [importing, setImporting] = useState<boolean>(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [summary, setSummary] = useState<MobileCsvImportSummary | null>(null);

  const resetAndClose = () => {
    if (importing) return;
    setPickedFile(null);
    setErrorMsg(null);
    setSummary(null);
    onClose();
  };

  const handleDownloadTemplate = async () => {
    if (downloadingTemplate) return;
    setDownloadingTemplate(true);
    try {
      const firstSec = sections[0];
      await exportMobileStructuredDocument({
        format: 'csv',
        baseFilename: 'AttendSure_ClassList_Import_Template',
        title: 'AttendSure Class List Import Template',
        headers: [
          'lrn',
          'first_name',
          'middle_name',
          'last_name',
          'suffix',
          'sex',
          'birthdate',
          'section_name',
          'grade_level',
          'guardian_contact',
          'barangay',
          'municipality_city',
          'province',
        ],
        rows: [
          [
            '128936000001',
            'FirstName',
            'MiddleName',
            'LastName',
            '',
            'Male',
            '2012-06-15',
            firstSec?.name || 'SectionA',
            firstSec?.grade_level_name || 'Grade 7',
            '09170000000',
            'BarangayName',
            'CityName',
            'ProvinceName',
          ],
        ],
      });
    } catch (err: unknown) {
      showNotice(
        'Template Download Failed',
        getFriendlyErrorMessage(err, 'Could not save the sample CSV template.')
      );
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handlePickCsv = async () => {
    if (importing) return;
    setErrorMsg(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'application/csv', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const doc = result.assets[0];
      const name = String(doc.name || 'students.csv').trim();
      if (!name.toLowerCase().endsWith('.csv')) {
        setErrorMsg('Only .csv spreadsheet files are accepted.');
        return;
      }
      const size = doc.size ?? doc.file?.size;
      if (typeof size === 'number' && size > MAX_CSV_BYTES) {
        setErrorMsg('CSV file must be 5 MB or smaller.');
        return;
      }
      setPickedFile({
        uri: doc.uri,
        name,
        size,
        mimeType: doc.mimeType || 'text/csv',
        webFile: doc.file,
      });
      setSummary(null);
    } catch {
      setErrorMsg('Could not open file picker right now. Please try again.');
    }
  };

  const handleRunImport = async () => {
    if (importing) return;
    setErrorMsg(null);
    setSummary(null);

    if (!pickedFile) {
      setErrorMsg('Please select a .csv class list file first.');
      return;
    }

    setImporting(true);
    try {
      const formData = new FormData();
      if (Platform.OS === 'web' && pickedFile.webFile) {
        formData.append('file', pickedFile.webFile, pickedFile.name);
      } else {
        formData.append('file', {
          uri: pickedFile.uri,
          name: pickedFile.name,
          type: 'text/csv',
        } as unknown as Blob);
      }
      if (fallbackSectionId) {
        formData.append('section_id', fallbackSectionId);
      }
      formData.append('auto_create_sections', String(autoCreateSections));

      const res = await apiClient.post<MobileCsvImportSummary>(
        ENDPOINTS.STUDENTS_BULK_IMPORT,
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 60_000,
        }
      );
      setSummary(res.data);
      await onImported();
    } catch (err: unknown) {
      setErrorMsg(getFriendlyErrorMessage(err, 'Could not import the CSV class list.'));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={resetAndClose}
    >
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Import Class List (CSV)</Text>
            <TouchableOpacity onPress={resetAndClose} disabled={importing}>
              <Ionicons name="close" size={22} color={palette.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
            <View style={styles.infoBox}>
              <Text style={styles.infoTitle}>Bulk Enroll Students from DepEd LIS / SF1 CSV</Text>
              <Text style={styles.infoBody}>
                Required columns: LRN (12 digits), First Name, and Last Name (or Student Name).
                Optional columns: Middle Name, Sex, Birthdate, Grade Level, Section, Guardian
                Contact, and Address. Existing LRNs are updated automatically without duplicates.
              </Text>
              <TouchableOpacity
                style={styles.templateBtn}
                onPress={() => void handleDownloadTemplate()}
                disabled={downloadingTemplate}
                activeOpacity={0.85}
              >
                {downloadingTemplate ? (
                  <ActivityIndicator size="small" color={palette.primary} />
                ) : (
                  <>
                    <Ionicons name="download-outline" size={15} color={palette.primary} />
                    <Text style={styles.templateBtnText}>Download Sample CSV Template</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* File Picker */}
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>CSV Spreadsheet File (.csv, max 5 MB) *</Text>
              <TouchableOpacity
                style={styles.pickerBtn}
                onPress={() => void handlePickCsv()}
                disabled={importing}
                activeOpacity={0.85}
              >
                <Ionicons name="document-attach-outline" size={18} color={palette.primary} />
                <Text style={styles.pickerBtnText} numberOfLines={1}>
                  {pickedFile ? pickedFile.name : 'Tap to Choose .csv File'}
                </Text>
              </TouchableOpacity>
              {pickedFile?.size ? (
                <Text style={styles.helperText}>
                  File size: {Math.max(1, Math.round(pickedFile.size / 1024))} KB
                </Text>
              ) : null}
            </View>

            {/* Fallback Section */}
            <View style={{ gap: 6 }}>
              <Text style={styles.label}>Fallback Section (If CSV Has No Section Column)</Text>
              <ChipRow<string>
                options={[
                  { key: '', label: 'Auto from CSV' },
                  ...sections.map((sec) => ({
                    key: String(sec.id),
                    label: sec.grade_level_name ? `${sec.grade_level_name} - ${sec.name}` : sec.name,
                  })),
                ]}
                selected={fallbackSectionId}
                onSelect={setFallbackSectionId}
              />
            </View>

            {/* Auto-Create Sections Toggle */}
            <View style={styles.switchRow}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.switchLabel}>Auto-Create Missing Grade Levels &amp; Sections</Text>
                <Text style={styles.helperText}>
                  Automatically add new sections found in your CSV file
                </Text>
              </View>
              <Switch
                value={autoCreateSections}
                onValueChange={setAutoCreateSections}
                disabled={importing}
                trackColor={{ false: palette.borderStrong, true: palette.primarySoft }}
                thumbColor={autoCreateSections ? palette.buttonBg : palette.surface}
              />
            </View>

            {errorMsg ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={16} color={palette.danger} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {summary ? (
              <View style={styles.summaryBox}>
                <View style={styles.summaryHeader}>
                  <Ionicons name="checkmark-circle" size={18} color={palette.success} />
                  <Text style={styles.summaryTitle}>{summary.message}</Text>
                </View>
                <View style={styles.summaryCountsRow}>
                  <View style={styles.countChip}>
                    <Text style={[styles.countValue, { color: palette.success }]}>
                      {summary.created}
                    </Text>
                    <Text style={styles.countLabel}>Created</Text>
                  </View>
                  <View style={styles.countChip}>
                    <Text style={[styles.countValue, { color: palette.primary }]}>
                      {summary.updated}
                    </Text>
                    <Text style={styles.countLabel}>Updated</Text>
                  </View>
                  <View style={styles.countChip}>
                    <Text
                      style={[
                        styles.countValue,
                        { color: summary.skipped > 0 ? palette.danger : palette.textMuted },
                      ]}
                    >
                      {summary.skipped}
                    </Text>
                    <Text style={styles.countLabel}>Skipped</Text>
                  </View>
                </View>
                {summary.errors && summary.errors.length > 0 ? (
                  <View style={styles.errorListBox}>
                    {summary.errors.slice(0, 15).map((item, idx) => (
                      <Text key={`${item.row}-${idx}`} style={styles.errorListItem}>
                        Row {item.row}
                        {item.lrn ? ` (${item.lrn})` : ''}: {item.error}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            <View style={styles.footerBtns}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={resetAndClose}
                disabled={importing}
              >
                <Text style={styles.cancelBtnText}>{summary ? 'Done' : 'Cancel'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.importBtn, (!pickedFile || importing) && { opacity: 0.6 }]}
                onPress={() => void handleRunImport()}
                disabled={!pickedFile || importing}
              >
                {importing ? (
                  <ActivityIndicator size="small" color={palette.onPrimary} />
                ) : (
                  <>
                    <Ionicons name="cloud-upload-outline" size={16} color={palette.onPrimary} />
                    <Text style={styles.importBtnText}>Run CSV Import</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: palette.modalBackdrop,
      justifyContent: 'center',
      padding: 14,
    },
    sheet: {
      maxHeight: '90%',
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    title: { fontSize: fonts.lg, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    infoBox: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 6,
    },
    infoTitle: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    infoBody: { fontSize: fonts.xs, color: palette.textSecondary, lineHeight: 17 },
    templateBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      marginTop: 4,
      paddingVertical: 8,
      borderRadius: 9,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.primary,
    },
    templateBtnText: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    label: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textSecondary },
    pickerBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 46,
      borderRadius: 10,
      borderWidth: 1.5,
      borderStyle: 'dashed',
      borderColor: palette.primary,
      backgroundColor: palette.primarySoft,
      paddingHorizontal: 12,
    },
    pickerBtnText: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.primary },
    helperText: { fontSize: fonts.xxs, color: palette.textMuted },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.border,
    },
    switchLabel: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textPrimary },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: palette.dangerLight,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.danger,
    },
    errorText: { flex: 1, fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.danger },
    summaryBox: {
      backgroundColor: palette.successLight,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: palette.success,
      gap: 8,
    },
    summaryHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    summaryTitle: { flex: 1, fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.success },
    summaryCountsRow: { flexDirection: 'row', gap: 8 },
    countChip: {
      flex: 1,
      backgroundColor: palette.surface,
      borderRadius: 8,
      paddingVertical: 6,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: palette.border,
    },
    countValue: { fontSize: fonts.md, fontWeight: fonts.weight.black },
    countLabel: { fontSize: fonts.xxs, fontWeight: fonts.weight.bold, color: palette.textMuted },
    errorListBox: {
      backgroundColor: palette.surface,
      borderRadius: 8,
      padding: 8,
      borderWidth: 1,
      borderColor: palette.danger,
      gap: 3,
    },
    errorListItem: { fontSize: fonts.xxs, color: palette.danger, fontWeight: fonts.weight.semibold },
    footerBtns: { flexDirection: 'row', gap: 8, marginTop: 4 },
    cancelBtn: {
      flex: 1,
      height: 44,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelBtnText: { fontSize: fonts.sm, fontWeight: fonts.weight.bold, color: palette.textSecondary },
    importBtn: {
      flex: 1.5,
      height: 44,
      borderRadius: 10,
      backgroundColor: palette.buttonBg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    importBtnText: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.onPrimary },
  });

export default StudentCsvImportModal;
