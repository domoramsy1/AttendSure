// AttendSure Mobile - Unified 5-Format Export Action Bar (.pdf, .xls, .csv, .doc, .json + Print)
// File: D:\AttendSure\mobile\src\components\common\MobileExportBar.tsx

import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import {
  MOBILE_EXPORT_FORMATS,
  type CanonicalExportFormat,
} from '../../utils/mobileExport';

export interface MobileExportBarProps {
  onExport: (format: CanonicalExportFormat) => void | Promise<void>;
  onPrint?: () => void | Promise<void>;
  loadingFormat?: string | null;
  disabled?: boolean;
  exportLabel?: string;
  printLabel?: string;
  compact?: boolean;
  fullWidth?: boolean;
}

export const MobileExportBar: React.FC<MobileExportBarProps> = ({
  onExport,
  onPrint,
  loadingFormat = null,
  disabled = false,
  exportLabel = 'Export',
  printLabel = 'Print',
  compact = false,
  fullWidth = false,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts, compact), [palette, fonts, compact]);
  const [modalOpen, setModalOpen] = useState(false);
  const tapGuardRef = useRef<boolean>(false);

  const busy = Boolean(loadingFormat);
  const isDisabled = disabled || busy;

  const runGuarded = (fn: () => void | Promise<void>) => {
    if (isDisabled || tapGuardRef.current) return;
    tapGuardRef.current = true;
    Promise.resolve(fn()).finally(() => {
      tapGuardRef.current = false;
    });
  };

  return (
    <>
      <View style={[styles.row, fullWidth && { width: '100%' }]}>
        {onPrint ? (
          <TouchableOpacity
            style={[styles.btnSec, fullWidth && { flex: 1 }, isDisabled && styles.btnDisabled]}
            onPress={() => runGuarded(() => onPrint())}
            disabled={isDisabled}
            activeOpacity={0.8}
          >
            {loadingFormat === 'print' ? (
              <ActivityIndicator size="small" color={palette.primary} />
            ) : (
              <>
                <Ionicons name="print-outline" size={compact ? 14 : 15} color={palette.primary} />
                <Text style={styles.btnSecText} numberOfLines={1}>
                  {printLabel}
                </Text>
              </>
            )}
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={[styles.btnPri, fullWidth && { flex: 1 }, isDisabled && styles.btnDisabled]}
          onPress={() => setModalOpen(true)}
          disabled={isDisabled}
          activeOpacity={0.8}
        >
          {busy && loadingFormat !== 'print' ? (
            <>
              <ActivityIndicator size="small" color={palette.onPrimary} />
              <Text style={styles.btnPriText} numberOfLines={1}>
                .{loadingFormat}
              </Text>
            </>
          ) : (
            <>
              <Ionicons name="download-outline" size={compact ? 14 : 15} color={palette.onPrimary} />
              <Text style={styles.btnPriText} numberOfLines={1}>
                {exportLabel}
              </Text>
              <Ionicons name="chevron-down" size={13} color={palette.onPrimary} />
            </>
          )}
        </TouchableOpacity>
      </View>

      <Modal
        visible={modalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setModalOpen(false)}
      >
        <TouchableOpacity
          style={styles.overlay}
          activeOpacity={1}
          onPress={() => setModalOpen(false)}
        >
          <View
            style={styles.sheet}
            onStartShouldSetResponder={() => true}
          >
            <View style={styles.sheetHeader}>
              <View>
                <Text style={styles.sheetTitle}>Choose Export Format</Text>
                <Text style={styles.sheetSub}>Supported formats: .pdf, .xls, .csv, .doc, .json</Text>
              </View>
              <TouchableOpacity onPress={() => setModalOpen(false)}>
                <Ionicons name="close" size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <View style={styles.formatList}>
              {MOBILE_EXPORT_FORMATS.map((fmt) => (
                <TouchableOpacity
                  key={fmt.key}
                  style={styles.formatRow}
                  activeOpacity={0.8}
                  onPress={() => {
                    setModalOpen(false);
                    runGuarded(() => onExport(fmt.key));
                  }}
                >
                  <View style={styles.formatLeft}>
                    <View style={styles.iconBox}>
                      <Ionicons name={fmt.icon} size={17} color={palette.primary} />
                    </View>
                    <Text style={styles.formatLabel}>{fmt.label}</Text>
                  </View>
                  <View style={styles.extBadge}>
                    <Text style={styles.extText}>{fmt.ext}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </TouchableOpacity>
      </Modal>
    </>
  );
};

const createStyles = (
  palette: ThemePalette,
  fonts: ReturnType<typeof useThemeMode>['fonts'],
  compact: boolean
) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    btnPri: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.buttonBg,
      paddingVertical: compact ? 6 : 8,
      paddingHorizontal: compact ? 10 : 12,
      borderRadius: 8,
      gap: 5,
      minHeight: compact ? 32 : 36,
    },
    btnPriText: {
      color: palette.onPrimary,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
    },
    btnSec: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.primarySoft,
      paddingVertical: compact ? 6 : 8,
      paddingHorizontal: compact ? 10 : 12,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 5,
      minHeight: compact ? 32 : 36,
    },
    btnSecText: {
      color: palette.primary,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
    },
    btnDisabled: {
      opacity: 0.55,
    },
    overlay: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.7)',
      justifyContent: 'center',
      padding: 18,
    },
    sheet: {
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      gap: 12,
    },
    sheetHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    sheetTitle: {
      fontSize: fonts.md,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    sheetSub: {
      fontSize: fonts.xxs,
      color: palette.textSecondary,
      marginTop: 2,
    },
    formatList: {
      gap: 8,
    },
    formatRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
    formatLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    iconBox: {
      width: 32,
      height: 32,
      borderRadius: 8,
      backgroundColor: palette.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    formatLabel: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.bold,
      color: palette.textPrimary,
    },
    extBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    extText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
  });

export default MobileExportBar;
