// AttendSure Mobile - Edit Campus Boundary Modal
// File: D:\AttendSure\mobile\src\components\geofence\EditBoundaryModal.tsx

import React, { useMemo } from 'react';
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
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import { formatTime12h } from '../../utils/formatters';
import type { BoundaryFormState } from './geofenceShared';

export interface EditBoundaryModalProps {
  visible: boolean;
  onClose: () => void;
  boundaryForm: BoundaryFormState;
  setBoundaryForm: React.Dispatch<React.SetStateAction<BoundaryFormState>>;
  liveCoords: { latitude: number; longitude: number } | null;
  saving: boolean;
  onSave: () => void;
}

export const EditBoundaryModal: React.FC<EditBoundaryModalProps> = ({
  visible,
  onClose,
  boundaryForm,
  setBoundaryForm,
  liveCoords,
  saving,
  onSave,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <ScrollView style={{ maxHeight: '88%' }} contentContainerStyle={{ justifyContent: 'center' }}>
          <View style={[styles.card, { borderColor: palette.borderStrong }]}>
            <View style={styles.cardRowBetween}>
              <Text style={[styles.alertTitle, { fontSize: fonts.lg }]}>
                Edit School Boundary Circle
              </Text>
              <TouchableOpacity onPress={onClose}>
                <Ionicons name="close" size={22} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={[styles.alertSub, { marginTop: 4 }]}>Campus Name</Text>
            <TextInput
              style={styles.modalInput}
              value={boundaryForm.campus_name}
              onChangeText={(v) => setBoundaryForm((p) => ({ ...p, campus_name: v }))}
              placeholder="School Campus Name"
              placeholderTextColor={palette.textMuted}
            />
            <Text style={[styles.alertSub, { marginTop: 6 }]}>Center Latitude (°N)</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="decimal-pad"
              value={boundaryForm.latitude}
              onChangeText={(v) => setBoundaryForm((p) => ({ ...p, latitude: v }))}
              placeholder="8.4858"
              placeholderTextColor={palette.textMuted}
            />
            <Text style={[styles.alertSub, { marginTop: 6 }]}>Center Longitude (°E)</Text>
            <TextInput
              style={styles.modalInput}
              keyboardType="decimal-pad"
              value={boundaryForm.longitude}
              onChangeText={(v) => setBoundaryForm((p) => ({ ...p, longitude: v }))}
              placeholder="124.6567"
              placeholderTextColor={palette.textMuted}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.alertSub, { marginTop: 6 }]}>Radius (Meters)</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="number-pad"
                  value={boundaryForm.radius_meters}
                  onChangeText={(v) => setBoundaryForm((p) => ({ ...p, radius_meters: v }))}
                  placeholder="150"
                  placeholderTextColor={palette.textMuted}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.alertSub, { marginTop: 6 }]}>Grace Minutes</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="number-pad"
                  value={boundaryForm.loafing_grace_minutes}
                  onChangeText={(v) =>
                    setBoundaryForm((p) => ({
                      ...p,
                      loafing_grace_minutes: v.replace(/\D/g, ''),
                    }))
                  }
                  placeholder="10"
                  placeholderTextColor={palette.textMuted}
                />
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.alertSub, { marginTop: 6 }]}>Duty Start</Text>
                <TextInput
                  style={styles.modalInput}
                  value={boundaryForm.duty_start_time}
                  onChangeText={(v) => setBoundaryForm((p) => ({ ...p, duty_start_time: v }))}
                  placeholder="07:30 or 7:30 AM"
                  placeholderTextColor={palette.textMuted}
                />
                <Text style={[styles.alertSub, { marginTop: 3 }]}>
                  12-hr: {formatTime12h(boundaryForm.duty_start_time)}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.alertSub, { marginTop: 6 }]}>Duty End</Text>
                <TextInput
                  style={styles.modalInput}
                  value={boundaryForm.duty_end_time}
                  onChangeText={(v) => setBoundaryForm((p) => ({ ...p, duty_end_time: v }))}
                  placeholder="16:30 or 4:30 PM"
                  placeholderTextColor={palette.textMuted}
                />
                <Text style={[styles.alertSub, { marginTop: 3 }]}>
                  12-hr: {formatTime12h(boundaryForm.duty_end_time)}
                </Text>
              </View>
            </View>
            {liveCoords && (
              <TouchableOpacity
                style={[styles.secondaryBtn, { marginTop: 8 }]}
                onPress={() =>
                  setBoundaryForm((p) => ({
                    ...p,
                    latitude: liveCoords.latitude.toFixed(6),
                    longitude: liveCoords.longitude.toFixed(6),
                  }))
                }
              >
                <Ionicons name="locate-outline" size={15} color={palette.primary} />
                <Text style={styles.secondaryBtnText}>Use My Current GPS as Center</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.primaryBtn, { marginTop: 10 }, saving && { opacity: 0.65 }]}
              disabled={saving}
              onPress={onSave}
            >
              {saving ? (
                <ActivityIndicator size="small" color={palette.onPrimary} />
              ) : (
                <Text style={styles.primaryBtnText}>Save School Boundary</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.65)',
      justifyContent: 'center',
      padding: 16,
    },
    card: {
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 12,
    },
    cardRowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    alertTitle: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    alertSub: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      marginTop: 2,
    },
    modalInput: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 12,
      height: 42,
      color: palette.textPrimary,
    },
    primaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 46,
      borderRadius: 12,
      backgroundColor: palette.buttonBg,
    },
    primaryBtnText: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    secondaryBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 42,
      borderRadius: 10,
      backgroundColor: palette.primarySoft,
      borderWidth: 1,
      borderColor: palette.border,
    },
    secondaryBtnText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
  });

export default EditBoundaryModal;
