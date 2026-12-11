// AttendSure Mobile - Brand Logos Compatibility Exports
// File: D:\AttendSure\mobile\src\branding\BrandLogos.tsx

/**
 * AttendSure Mobile - Centralized Brand Logo Components
 * File: mobile/src/branding/BrandLogos.tsx
 */

import React from 'react';
import { View, Text, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useThemeMode } from '../context/ThemeContext';
import {
  ATTENDSURE_LOGO_ASSET,
  AttendSureLogo,
  type AttendSureLogoProps,
} from '../components/common/AttendSureLogo';

export { ATTENDSURE_LOGO_ASSET, AttendSureLogo, type AttendSureLogoProps };

export interface TechBlazerLogoProps {
  width?: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

export const TechBlazerLogo: React.FC<TechBlazerLogoProps> = ({ style }) => {
  const { palette } = useThemeMode();

  return (
    <View style={[styles.wordmarkWrap, style]}>
      <Text style={[styles.wordmarkText, { color: palette.textPrimary }]}>TechBlazer</Text>
    </View>
  );
};

export interface TechBlazerSignatureProps {
  size?: number;
  style?: StyleProp<ViewStyle>;
}

export const TechBlazerSignature: React.FC<TechBlazerSignatureProps> = ({
  size = 22,
  style,
}) => {
  const { palette } = useThemeMode();

  return (
    <View style={[styles.signatureContainer, style]}>
      <Text style={[styles.fromText, { color: palette.textMuted }]}>from</Text>
      <View style={styles.brandRow}>
        <Text style={[styles.brandText, { fontSize: size, color: palette.textPrimary }]}>
          TECHBLAZER
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wordmarkWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmarkText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  signatureContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fromText: {
    fontSize: 11,
    marginBottom: 3,
    textTransform: 'lowercase',
    letterSpacing: 0.5,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandText: {
    fontWeight: '800',
    letterSpacing: 2.5,
  },
});

export default {
  AttendSureLogo,
  TechBlazerLogo,
  TechBlazerSignature,
};
