// AttendSure Mobile - Shared Brand Logo Component
// File: D:\AttendSure\mobile\src\components\common\AttendSureLogo.tsx

/**
 * AttendSure Mobile - Reusable Brand Logo & Two-Tone Wordmark Lockup
 * File: mobile/src/components/common/AttendSureLogo.tsx
 *
 * Uses the transparent PNG icon mark (icon-only, no baked-in text) paired with
 * two-tone Attend + Sure typography. On dark surfaces, wraps the icon in a
 * clean light rounded surface badge so deep navy details stay sharp and legible.
 */

import React, { memo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Platform,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Image } from 'expo-image';
import { useThemeMode } from '../../context/ThemeContext';
import { BRAND_SEAL } from '../../constants/theme';

export const ATTENDSURE_LOGO_ASSET = require('../../../assets/attendsure-logo.png');

export type AttendSureLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type AttendSureLogoSurface = 'light' | 'dark' | 'auto';

export interface AttendSureLogoProps {
  /** Named preset size or explicit icon pixel size */
  size?: AttendSureLogoSize | number;
  /** Background surface behind the logo; 'auto' follows active theme */
  surface?: AttendSureLogoSurface;
  /** Show two-tone "AttendSure" wordmark beside or below the icon */
  showWordmark?: boolean;
  /** Optional subtitle below the wordmark; pass true for default text or a custom string */
  showSubtitle?: boolean | string;
  /** Horizontal lockup for headers or stacked centered lockup for splash/login */
  layout?: 'horizontal' | 'stacked';
  /** Badge framing: 'auto' wraps only on dark surfaces; 'always' wraps on any surface; 'none' stays frameless */
  framed?: 'auto' | 'always' | 'none';
  /** Corner shape when framed */
  shape?: 'squircle' | 'circle';
  style?: StyleProp<ViewStyle>;
}

interface SizeMetrics {
  markPx: number;
  wordmarkPx: number;
  subtitlePx: number;
  gap: number;
}

const SIZE_MAP: Record<AttendSureLogoSize, SizeMetrics> = {
  xs: { markPx: 24, wordmarkPx: 14, subtitlePx: 10.5, gap: 7 },
  sm: { markPx: 34, wordmarkPx: 16.5, subtitlePx: 11.5, gap: 9 },
  md: { markPx: 46, wordmarkPx: 20, subtitlePx: 12.5, gap: 10 },
  lg: { markPx: 64, wordmarkPx: 25, subtitlePx: 13.5, gap: 12 },
  xl: { markPx: 88, wordmarkPx: 28, subtitlePx: 14, gap: 14 },
};

const resolveMetrics = (size: AttendSureLogoSize | number): SizeMetrics => {
  if (typeof size === 'number' && Number.isFinite(size)) {
    const clamped = Math.min(240, Math.max(16, Math.round(size)));
    return {
      markPx: clamped,
      wordmarkPx: Math.max(13, Math.round(clamped * 0.36)),
      subtitlePx: Math.max(10, Math.round(clamped * 0.2)),
      gap: Math.max(6, Math.round(clamped * 0.22)),
    };
  }
  return SIZE_MAP[size as AttendSureLogoSize] ?? SIZE_MAP.md;
};

export const AttendSureLogo: React.FC<AttendSureLogoProps> = memo(
  ({
    size = 'md',
    surface = 'auto',
    showWordmark = false,
    showSubtitle = false,
    layout = 'horizontal',
    framed = 'auto',
    shape = 'squircle',
    style,
  }) => {
    const { isDark, fonts } = useThemeMode();
    const metrics = resolveMetrics(size);
    const isDarkSurface = surface === 'auto' ? isDark : surface === 'dark';
    const shouldFrame =
      framed === 'always' || (framed === 'auto' && isDarkSurface);

    const boxPx = metrics.markPx;
    const imgPx = shouldFrame
      ? Math.round(boxPx * (shape === 'circle' ? 0.68 : 0.76))
      : boxPx;
    const borderRadius =
      shape === 'circle' ? boxPx / 2 : Math.max(8, Math.round(boxPx * 0.26));

    const subtitleText =
      typeof showSubtitle === 'string'
        ? showSubtitle.trim()
        : showSubtitle
          ? 'Geofencing System for Attendance and Loafing Monitoring'
          : '';

    const attendColor = isDarkSurface ? BRAND_SEAL.white : BRAND_SEAL.navy;
    const sureColor = isDarkSurface ? BRAND_SEAL.azureBright : BRAND_SEAL.azure;
    const subtitleColor = isDarkSurface ? BRAND_SEAL.surface : BRAND_SEAL.cobalt;

    const markNode = shouldFrame ? (
      <View
        style={[
          styles.badgeSurface,
          {
            width: boxPx,
            height: boxPx,
            borderRadius,
            backgroundColor: BRAND_SEAL.white,
            borderColor: isDarkSurface ? BRAND_SEAL.darkBorder : BRAND_SEAL.border,
            shadowColor: BRAND_SEAL.navy,
          },
        ]}
      >
        <Image
          source={ATTENDSURE_LOGO_ASSET}
          style={{ width: imgPx, height: imgPx }}
          contentFit="contain"
          priority="high"
          cachePolicy="memory-disk"
          accessibilityLabel="AttendSure"
        />
      </View>
    ) : (
      <Image
        source={ATTENDSURE_LOGO_ASSET}
        style={{ width: imgPx, height: imgPx }}
        contentFit="contain"
        priority="high"
        cachePolicy="memory-disk"
        accessibilityLabel="AttendSure"
      />
    );

    if (!showWordmark && !subtitleText) {
      return <View style={[styles.markOnlyWrap, style]}>{markNode}</View>;
    }

    const isStacked = layout === 'stacked';

    return (
      <View
        style={[
          isStacked ? styles.stackedWrap : styles.horizontalWrap,
          { gap: metrics.gap },
          style,
        ]}
      >
        {markNode}
        <View style={isStacked ? styles.stackedTextWrap : styles.horizontalTextWrap}>
          {showWordmark && (
            <Text
              style={[
                styles.wordmark,
                {
                  fontSize: metrics.wordmarkPx,
                  fontFamily: fonts.display,
                },
              ]}
              numberOfLines={1}
            >
              <Text style={{ color: attendColor }}>Attend</Text>
              <Text style={{ color: sureColor }}>Sure</Text>
            </Text>
          )}
          {subtitleText ? (
            <Text
              style={[
                styles.subtitle,
                {
                  fontSize: metrics.subtitlePx,
                  color: subtitleColor,
                  opacity: isDarkSurface ? 0.85 : 0.78,
                  fontFamily: fonts.sans,
                  textAlign: isStacked ? 'center' : 'left',
                },
              ]}
              numberOfLines={2}
            >
              {subtitleText}
            </Text>
          ) : null}
        </View>
      </View>
    );
  }
);

AttendSureLogo.displayName = 'AttendSureLogo';

const styles = StyleSheet.create({
  markOnlyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  horizontalWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stackedWrap: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  horizontalTextWrap: {
    flexShrink: 1,
  },
  stackedTextWrap: {
    alignItems: 'center',
  },
  badgeSurface: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.14,
        shadowRadius: 8,
      },
      android: { elevation: 3 },
    }),
  },
  wordmark: {
    fontWeight: '900',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontWeight: '600',
    marginTop: 2,
  },
});

export default AttendSureLogo;
