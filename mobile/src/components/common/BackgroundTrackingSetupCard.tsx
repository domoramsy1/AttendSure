// AttendSure Mobile - Always-On Background Location & Battery Setup Card
// File: D:\AttendSure\mobile\src\components\common\BackgroundTrackingSetupCard.tsx

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import {
  getBackgroundTrackingReadiness,
  openPhoneLocationAndBatterySettings,
  requestAlwaysLocationPermission,
  type BackgroundTrackingReadiness,
} from '../../services/backgroundLocation';
import { showNotice } from '../../utils/helpers';

interface BackgroundTrackingSetupCardProps {
  compact?: boolean;
}

export const BackgroundTrackingSetupCard: React.FC<BackgroundTrackingSetupCardProps> = ({
  compact = false,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const [readiness, setReadiness] = useState<BackgroundTrackingReadiness | null>(null);
  const [requesting, setRequesting] = useState(false);

  const checkReadiness = useCallback(async () => {
    const state = await getBackgroundTrackingReadiness().catch(() => null);
    if (state) setReadiness(state);
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void checkReadiness();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        void checkReadiness();
      }
    });
    return () => sub.remove();
  }, [checkReadiness]);

  if (Platform.OS === 'web' || !readiness) return null;
  if (compact && readiness.allLocationReady && !readiness.isLowPowerMode) {
    return null;
  }

  const handleRequestAlways = async () => {
    if (requesting) return;
    setRequesting(true);
    try {
      const result = await requestAlwaysLocationPermission();
      await checkReadiness();
      if (!result.granted) {
        showNotice('Allow Always-On Location', result.message);
      }
    } finally {
      setRequesting(false);
    }
  };

  const allReady = readiness.allLocationReady && !readiness.isLowPowerMode;

  return (
    <View
      style={[
        styles.card,
        {
          borderColor: allReady ? palette.success : palette.warning,
          backgroundColor: allReady ? palette.surface : palette.warningLight,
        },
      ]}
    >
      <View style={styles.headerRow}>
        <View
          style={[
            styles.iconWrap,
            { backgroundColor: allReady ? palette.successLight : palette.surface },
          ]}
        >
          <Ionicons
            name={allReady ? 'shield-checkmark-outline' : 'navigate-circle-outline'}
            size={18}
            color={allReady ? palette.success : palette.warning}
          />
        </View>
        <View style={styles.headerTextWrap}>
          <Text style={styles.title}>
            {allReady
              ? 'Always-On Campus Tracking Ready'
              : 'Keep Campus Tracking Active While on Duty'}
          </Text>
          <Text style={styles.subtitle}>
            {allReady
              ? 'Location access is set to Allow all the time. Campus checks stay active even when minimized, locked, or offline.'
              : 'Set Location to "Allow all the time" and Battery to "Unrestricted" so campus checks keep working when minimized, closed, or offline.'}
          </Text>
        </View>
      </View>

      <View style={styles.checkList}>
        <View style={styles.checkRow}>
          <Ionicons
            name={readiness.backgroundGranted ? 'checkmark-circle' : 'alert-circle'}
            size={15}
            color={readiness.backgroundGranted ? palette.success : palette.warning}
          />
          <Text style={styles.checkLabel}>
            Location Permission:{' '}
            <Text style={styles.checkStrong}>
              {readiness.backgroundGranted ? 'Allow all the time' : 'Needs "Allow all the time"'}
            </Text>
          </Text>
        </View>

        <View style={styles.checkRow}>
          <Ionicons
            name={readiness.gpsEnabled ? 'checkmark-circle' : 'alert-circle'}
            size={15}
            color={readiness.gpsEnabled ? palette.success : palette.danger}
          />
          <Text style={styles.checkLabel}>
            Phone GPS:{' '}
            <Text style={styles.checkStrong}>
              {readiness.gpsEnabled ? 'Turned On' : 'Turned Off'}
            </Text>
          </Text>
        </View>

        {Platform.OS === 'android' ? (
          <View style={styles.checkRow}>
            <Ionicons
              name={readiness.isLowPowerMode ? 'battery-dead-outline' : 'battery-charging-outline'}
              size={15}
              color={readiness.isLowPowerMode ? palette.warning : palette.primary}
            />
            <Text style={styles.checkLabel}>
              Battery Saver:{' '}
              <Text style={styles.checkStrong}>
                {readiness.isLowPowerMode
                  ? 'Battery Saver is ON (set AttendSure to Unrestricted)'
                  : 'Set AttendSure Battery to Unrestricted in Phone Settings'}
              </Text>
            </Text>
          </View>
        ) : null}
      </View>

      <View style={styles.actionsRow}>
        {!readiness.backgroundGranted ? (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => void handleRequestAlways()}
            disabled={requesting}
            activeOpacity={0.85}
          >
            <Ionicons name="location-outline" size={14} color={palette.onPrimary} />
            <Text style={styles.primaryBtnText}>
              {requesting ? 'Checking...' : 'Allow All the Time'}
            </Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          style={styles.secondaryBtn}
          onPress={() => void openPhoneLocationAndBatterySettings()}
          activeOpacity={0.85}
        >
          <Ionicons name="settings-outline" size={14} color={palette.primary} />
          <Text style={styles.secondaryBtnText}>
            {Platform.OS === 'android' ? 'Battery & App Settings' : 'Open Phone Settings'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    card: {
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      gap: 10,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
    },
    iconWrap: {
      width: 34,
      height: 34,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    headerTextWrap: {
      flex: 1,
      gap: 3,
    },
    title: {
      fontSize: fonts.sm,
      fontWeight: fonts.weight.extrabold,
      color: palette.textPrimary,
    },
    subtitle: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      lineHeight: 16,
    },
    checkList: {
      gap: 6,
      paddingTop: 2,
    },
    checkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    checkLabel: {
      flex: 1,
      fontSize: fonts.xs,
      color: palette.textSecondary,
      lineHeight: 16,
    },
    checkStrong: {
      fontWeight: fonts.weight.bold,
      color: palette.textPrimary,
    },
    actionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingTop: 2,
    },
    primaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: palette.buttonBg,
    },
    primaryBtnText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    secondaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
    },
    secondaryBtnText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.primary,
    },
  });

export default BackgroundTrackingSetupCard;
