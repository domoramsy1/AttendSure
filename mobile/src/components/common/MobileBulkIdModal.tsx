// AttendSure Mobile - Bulk & Single 1080p+ ID Card Download (.png/.jpeg/.jpg/.webp/.bmp) & Print UI
// File: D:\AttendSure\mobile\src\components\common\MobileBulkIdModal.tsx

import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import { DEPED_ID_CARD_COLORS, type ThemePalette } from '../../theme/tokens';
import { showNotice } from '../../utils/helpers';
import type { DepEdIdCardVariant } from './DepEdTeacherIdCard';
import type { MobileSchoolBranding } from '../../utils/mobileExport';
import {
  MOBILE_ID_IMAGE_FORMATS,
  exportMobileStudentIdImages1080p,
  exportMobileTeacherIdImages1080p,
  printMobileStudentIdCards,
  printMobileTeacherIdCards,
  type MobileIdCaptureLayout,
  type MobileIdImageFormat,
  type MobileStudentIdPayload,
  type MobileTeacherIdPayload,
} from '../../utils/mobileIdCardExporter';

export interface MobileSingleIdImageBarProps {
  kind: 'student' | 'teacher';
  student?: MobileStudentIdPayload | null;
  teacher?: MobileTeacherIdPayload | null;
  school?: MobileSchoolBranding | null;
}

export const MobileSingleIdImageBar: React.FC<MobileSingleIdImageBarProps> = ({
  kind,
  student,
  teacher,
  school,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const [layout, setLayout] = useState<MobileIdCaptureLayout>('combined');
  const [busyFmt, setBusyFmt] = useState<MobileIdImageFormat | null>(null);

  const handleDownload = async (fmt: MobileIdImageFormat) => {
    if (busyFmt) return;
    setBusyFmt(fmt);
    try {
      if (kind === 'student' && student) {
        await exportMobileStudentIdImages1080p([student], { format: fmt, layout, school });
      } else if (kind === 'teacher' && teacher) {
        await exportMobileTeacherIdImages1080p([teacher], { format: fmt, layout, school });
      }
    } catch {
      showNotice('Image Download Failed', `Could not save the 1080p .${fmt.toUpperCase()} ID image.`);
    } finally {
      setBusyFmt(null);
    }
  };

  return (
    <View style={styles.singleBarBox}>
      <View style={styles.singleBarTop}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Ionicons name="image-outline" size={14} color={palette.primary} />
          <Text style={styles.singleBarTitle}>Download 1080p+ ID Image</Text>
        </View>
        <View style={styles.layoutToggle}>
          <TouchableOpacity
            style={[styles.layoutPill, layout === 'combined' && styles.layoutPillActive]}
            onPress={() => setLayout('combined')}
            disabled={Boolean(busyFmt)}
          >
            <Text style={[styles.layoutPillText, layout === 'combined' && styles.layoutPillTextActive]}>
              Front + Back
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.layoutPill, layout === 'separate' && styles.layoutPillActive]}
            onPress={() => setLayout('separate')}
            disabled={Boolean(busyFmt)}
          >
            <Text style={[styles.layoutPillText, layout === 'separate' && styles.layoutPillTextActive]}>
              Separate PVC
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.fmtRow}>
        {MOBILE_ID_IMAGE_FORMATS.map((fmt) => {
          const loading = busyFmt === fmt.key;
          return (
            <TouchableOpacity
              key={fmt.key}
              style={styles.fmtChip}
              disabled={Boolean(busyFmt)}
              onPress={() => void handleDownload(fmt.key)}
              activeOpacity={0.8}
            >
              {loading ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : (
                <Text style={styles.fmtChipText}>{fmt.ext.toUpperCase()}</Text>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

export interface MobileBulkIdModalProps {
  visible: boolean;
  onClose: () => void;
  kind: 'students' | 'teachers';
  filteredStudents?: MobileStudentIdPayload[];
  allStudents?: MobileStudentIdPayload[];
  filteredTeachers?: MobileTeacherIdPayload[];
  allTeachers?: MobileTeacherIdPayload[];
  school?: MobileSchoolBranding | null;
}

export const MobileBulkIdModal: React.FC<MobileBulkIdModalProps> = ({
  visible,
  onClose,
  kind,
  filteredStudents = [],
  allStudents = [],
  filteredTeachers = [],
  allTeachers = [],
  school,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const isStudents = kind === 'students';
  const filteredCount = isStudents ? filteredStudents.length : filteredTeachers.length;
  const allCount = isStudents ? allStudents.length : allTeachers.length;

  const [scope, setScope] = useState<'filtered' | 'all'>('filtered');
  const [format, setFormat] = useState<MobileIdImageFormat>('png');
  const [layout, setLayout] = useState<MobileIdCaptureLayout>('combined');
  const [variantMode, setVariantMode] = useState<'auto' | DepEdIdCardVariant>('auto');
  const [busy, setBusy] = useState(false);
  const [statusLabel, setStatusLabel] = useState('');

  const targetCount = scope === 'all' && allCount > 0 ? allCount : filteredCount;

  const handleBulkDownload = async () => {
    if (busy || targetCount === 0) return;
    setBusy(true);
    setStatusLabel('Preparing 1080p ID cards...');
    try {
      if (isStudents) {
        const list = scope === 'all' && allStudents.length > 0 ? allStudents : filteredStudents;
        const exported = await exportMobileStudentIdImages1080p(list, {
          format,
          layout,
          school,
          onProgress: (_done, _total, lbl) => setStatusLabel(lbl),
        });
        showNotice(
          'Bulk 1080p IDs Ready',
          `Exported ${exported} high-resolution 1080p .${format.toUpperCase()} Student ID image(s).`
        );
      } else {
        const list = scope === 'all' && allTeachers.length > 0 ? allTeachers : filteredTeachers;
        const exported = await exportMobileTeacherIdImages1080p(list, {
          format,
          layout,
          school,
          variantOverride: variantMode === 'auto' ? undefined : variantMode,
          onProgress: (_done, _total, lbl) => setStatusLabel(lbl),
        });
        showNotice(
          'Bulk 1080p IDs Ready',
          `Exported ${exported} high-resolution 1080p .${format.toUpperCase()} Employee ID image(s).`
        );
      }
    } catch {
      showNotice('Bulk Download Failed', 'Could not package the 1080p ID image batch.');
    } finally {
      setBusy(false);
      setStatusLabel('');
    }
  };

  const handleBulkPrint = async () => {
    if (busy || targetCount === 0) return;
    setBusy(true);
    setStatusLabel('Building Front & Back print sheet...');
    try {
      if (isStudents) {
        const list = scope === 'all' && allStudents.length > 0 ? allStudents : filteredStudents;
        await printMobileStudentIdCards(list, school);
      } else {
        const list = scope === 'all' && allTeachers.length > 0 ? allTeachers : filteredTeachers;
        await printMobileTeacherIdCards(
          list,
          school,
          variantMode === 'auto' ? undefined : variantMode
        );
      }
    } catch {
      showNotice('Bulk Print Failed', 'Could not prepare the bulk ID print sheet.');
    } finally {
      setBusy(false);
      setStatusLabel('');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>
                {isStudents
                  ? 'Bulk Student IDs (DepEd Region X)'
                  : 'Bulk Employee IDs (DepEd DO 31)'}
              </Text>
              <Text style={styles.subtitle}>
                True 1080p+ (1200×1920 px per PVC side) image ZIP &amp; Front+Back printing
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} disabled={busy}>
              <Ionicons name="close" size={22} color={palette.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingBottom: 10 }}>
            {/* 1. Scope */}
            <View style={styles.sectionBox}>
              <Text style={styles.sectionTitle}>1. Select ID Batch</Text>
              <View style={styles.pillRow}>
                <TouchableOpacity
                  style={[styles.choiceBtn, scope === 'filtered' && styles.choiceBtnActive]}
                  onPress={() => setScope('filtered')}
                  disabled={busy}
                >
                  <Text style={[styles.choiceText, scope === 'filtered' && styles.choiceTextActive]}>
                    Current Filtered ({filteredCount})
                  </Text>
                </TouchableOpacity>
                {allCount > 0 && (
                  <TouchableOpacity
                    style={[styles.choiceBtn, scope === 'all' && styles.choiceBtnActive]}
                    onPress={() => setScope('all')}
                    disabled={busy}
                  >
                    <Text style={[styles.choiceText, scope === 'all' && styles.choiceTextActive]}>
                      All Loaded ({allCount})
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* 2. Image Format */}
            <View style={styles.sectionBox}>
              <Text style={styles.sectionTitle}>2. Image Format (1080p+ High Quality)</Text>
              <View style={styles.pillRow}>
                {MOBILE_ID_IMAGE_FORMATS.map((f) => {
                  const active = format === f.key;
                  return (
                    <TouchableOpacity
                      key={f.key}
                      style={[styles.choiceBtn, active && styles.choiceBtnActive]}
                      onPress={() => setFormat(f.key)}
                      disabled={busy}
                    >
                      <Text style={[styles.choiceText, active && styles.choiceTextActive]}>
                        {f.ext.toUpperCase()}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={styles.hintText}>
                {MOBILE_ID_IMAGE_FORMATS.find((x) => x.key === format)?.badge} —{' '}
                {MOBILE_ID_IMAGE_FORMATS.find((x) => x.key === format)?.note}
              </Text>
            </View>

            {/* 3. PVC Layout */}
            <View style={styles.sectionBox}>
              <Text style={styles.sectionTitle}>3. PVC Print Layout</Text>
              <View style={styles.pillRow}>
                <TouchableOpacity
                  style={[styles.choiceBtn, layout === 'combined' && styles.choiceBtnActive]}
                  onPress={() => setLayout('combined')}
                  disabled={busy}
                >
                  <Text style={[styles.choiceText, layout === 'combined' && styles.choiceTextActive]}>
                    Front + Back Sheet (2520×1992)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.choiceBtn, layout === 'separate' && styles.choiceBtnActive]}
                  onPress={() => setLayout('separate')}
                  disabled={busy}
                >
                  <Text style={[styles.choiceText, layout === 'separate' && styles.choiceTextActive]}>
                    Separate Front &amp; Back (1200×1920)
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* 4. DO 31 Color Tier for Employees */}
            {!isStudents && (
              <View style={styles.sectionBox}>
                <Text style={styles.sectionTitle}>4. DepEd DO 31 Color Tier</Text>
                <View style={styles.pillRow}>
                  {(
                    [
                      { key: 'auto', label: 'Auto by Position', dot: null },
                      { key: 'red', label: 'Red', dot: DEPED_ID_CARD_COLORS.redTop },
                      { key: 'blue', label: 'Blue', dot: DEPED_ID_CARD_COLORS.blueTop },
                      { key: 'yellow', label: 'Yellow', dot: DEPED_ID_CARD_COLORS.yellowTop },
                    ] as const
                  ).map((opt) => {
                    const active = variantMode === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[styles.choiceBtn, active && styles.choiceBtnActive]}
                        onPress={() => setVariantMode(opt.key)}
                        disabled={busy}
                      >
                        {opt.dot ? (
                          <View style={[styles.colorDot, { backgroundColor: opt.dot }]} />
                        ) : null}
                        <Text style={[styles.choiceText, active && styles.choiceTextActive]}>
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}

            {busy && statusLabel ? (
              <View style={styles.progressBox}>
                <ActivityIndicator size="small" color={palette.primary} />
                <Text style={styles.progressText}>{statusLabel}</Text>
              </View>
            ) : null}

            <View style={styles.actionCol}>
              <TouchableOpacity
                style={[styles.primaryBtn, (busy || targetCount === 0) && styles.btnDisabled]}
                disabled={busy || targetCount === 0}
                onPress={() => void handleBulkDownload()}
                activeOpacity={0.85}
              >
                <Ionicons name="download-outline" size={16} color={palette.onPrimary} />
                <Text style={styles.primaryBtnText}>
                  Download {targetCount} ID(s) as 1080p .{format.toUpperCase()}
                  {targetCount > 1 ? ' ZIP' : ''}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.secondaryBtn, (busy || targetCount === 0) && styles.btnDisabled]}
                disabled={busy || targetCount === 0}
                onPress={() => void handleBulkPrint()}
                activeOpacity={0.85}
              >
                <Ionicons name="print-outline" size={16} color={palette.primary} />
                <Text style={styles.secondaryBtnText}>Print All {targetCount} ID(s) (Front + Back)</Text>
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
    singleBarBox: {
      width: '100%',
      padding: 10,
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 8,
    },
    singleBarTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    singleBarTitle: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    layoutToggle: {
      flexDirection: 'row',
      backgroundColor: palette.surface,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      padding: 2,
    },
    layoutPill: {
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: 99,
    },
    layoutPillActive: {
      backgroundColor: palette.buttonBg,
    },
    layoutPillText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.bold,
      color: palette.textSecondary,
    },
    layoutPillTextActive: {
      color: palette.onPrimary,
    },
    fmtRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    fmtChip: {
      flex: 1,
      minWidth: 54,
      paddingVertical: 7,
      paddingHorizontal: 6,
      borderRadius: 8,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    fmtChipText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(7, 19, 38, 0.56)',
      justifyContent: 'flex-end',
    },
    sheet: {
      maxHeight: '88%',
      backgroundColor: palette.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 16,
      gap: 12,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 10,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
      paddingBottom: 10,
    },
    title: {
      fontSize: fonts.md,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    subtitle: {
      fontSize: fonts.xs,
      color: palette.textMuted,
      marginTop: 2,
    },
    sectionBox: {
      padding: 10,
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 8,
    },
    sectionTitle: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
      textTransform: 'uppercase',
    },
    pillRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    choiceBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: 99,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    choiceBtnActive: {
      backgroundColor: palette.primarySoft,
      borderColor: palette.primary,
    },
    choiceText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.textSecondary,
    },
    choiceTextActive: {
      color: palette.primary,
    },
    colorDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    hintText: {
      fontSize: fonts.xxs,
      color: palette.textMuted,
    },
    progressBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.primarySoft,
    },
    progressText: {
      flex: 1,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.primary,
    },
    actionCol: {
      gap: 8,
      marginTop: 2,
    },
    primaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: palette.buttonBg,
      paddingVertical: 12,
      borderRadius: 10,
    },
    primaryBtnText: {
      color: palette.onPrimary,
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
    },
    secondaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: palette.surface,
      borderWidth: 1.5,
      borderColor: palette.primary,
      paddingVertical: 11,
      borderRadius: 10,
    },
    secondaryBtnText: {
      color: palette.primary,
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
    },
    btnDisabled: {
      opacity: 0.5,
    },
  });

export default MobileBulkIdModal;
