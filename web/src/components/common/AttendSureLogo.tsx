// AttendSure Web - Shared Brand Logo Component
// File: D:\AttendSure\web\src\components\common\AttendSureLogo.tsx

/**
 * AttendSure - Reusable Brand Logo & Two-Tone Wordmark Lockup
 * File: web/src/components/common/AttendSureLogo.tsx
 *
 * Uses the transparent PNG icon mark (icon-only, no baked-in text) paired with
 * two-tone Attend + Sure typography in Plus Jakarta Sans. On dark surfaces,
 * automatically protects contrast with a clean light surface badge so deep
 * navy edges stay crisp and legible.
 */

import React, { memo } from 'react';
import attendsureLogoPng from '../../assets/attendsure-logo.png';
import { useTheme } from '../../context/ThemeContext';
import { sanitizeText, SEAL_COLORS } from '../../theme/tokens';

export type AttendSureLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type AttendSureLogoSurface = 'light' | 'dark' | 'auto';

export interface AttendSureLogoProps {
  /** Named preset size or explicit icon box pixel size */
  size?: AttendSureLogoSize | number;
  /** Background surface behind the logo; 'auto' adapts to the active theme */
  surface?: AttendSureLogoSurface;
  /** Show two-tone "AttendSure" wordmark beside or below the icon mark */
  showWordmark?: boolean;
  /** Optional subtitle below the wordmark; pass true for default text or a custom string */
  showSubtitle?: boolean | string;
  /** Horizontal lockup for headers/cards or stacked centered lockup for splash views */
  layout?: 'horizontal' | 'stacked';
  /** Badge framing: 'auto' wraps only on dark surfaces; 'always' wraps on any surface; 'none' stays frameless */
  framed?: 'auto' | 'always' | 'none';
  /** Container corner shape when framed */
  shape?: 'squircle' | 'circle';
  /** Accessible image alt text */
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
}

interface SizeMetrics {
  markPx: number;
  wordmarkSize: string;
  subtitleSize: string;
  gap: number;
}

const SIZE_MAP: Record<AttendSureLogoSize, SizeMetrics> = {
  xs: { markPx: 26, wordmarkSize: '0.96rem', subtitleSize: '0.62rem', gap: 8 },
  sm: { markPx: 34, wordmarkSize: '1.08rem', subtitleSize: '0.69rem', gap: 9 },
  md: { markPx: 44, wordmarkSize: '1.26rem', subtitleSize: '0.75rem', gap: 11 },
  lg: { markPx: 58, wordmarkSize: '1.62rem', subtitleSize: '0.82rem', gap: 13 },
  xl: { markPx: 84, wordmarkSize: '2.02rem', subtitleSize: '0.90rem', gap: 15 },
};

const resolveMetrics = (size: AttendSureLogoSize | number): SizeMetrics => {
  if (typeof size === 'number' && Number.isFinite(size)) {
    const clamped = Math.min(280, Math.max(16, Math.round(size)));
    return {
      markPx: clamped,
      wordmarkSize: `${Math.max(0.85, clamped * 0.028).toFixed(2)}rem`,
      subtitleSize: `${Math.max(0.62, clamped * 0.015).toFixed(2)}rem`,
      gap: Math.max(6, Math.round(clamped * 0.24)),
    };
  }
  return SIZE_MAP[size as AttendSureLogoSize] ?? SIZE_MAP.md;
};

export const ATTENDSURE_LOGO_SRC = attendsureLogoPng;

export const AttendSureLogo: React.FC<AttendSureLogoProps> = memo(
  ({
    size = 'md',
    surface = 'auto',
    showWordmark = false,
    showSubtitle = false,
    layout = 'horizontal',
    framed = 'auto',
    shape = 'squircle',
    alt = 'AttendSure',
    className,
    style,
  }) => {
    const { mode, fonts } = useTheme();
    const metrics = resolveMetrics(size);
    const resolvedSurface: 'light' | 'dark' =
      surface === 'auto' ? (mode === 'dark' ? 'dark' : 'light') : surface;
    const isDarkSurface = resolvedSurface === 'dark';

    const shouldFrame =
      framed === 'always' || (framed === 'auto' && isDarkSurface);

    const safeAlt = sanitizeText(alt, 60) || 'AttendSure';
    const subtitleText =
      typeof showSubtitle === 'string'
        ? sanitizeText(showSubtitle, 120)
        : showSubtitle
          ? 'Geofencing System for Attendance and Loafing Monitoring'
          : '';

    const boxPx = metrics.markPx;
    const imgPx = shouldFrame
      ? Math.round(boxPx * (shape === 'circle' ? 0.68 : 0.74))
      : boxPx;
    const radius =
      shape === 'circle'
        ? '50%'
        : `${Math.max(8, Math.round(boxPx * 0.26))}px`;

    const badgeBorderColor = isDarkSurface
      ? SEAL_COLORS.darkBadgeBorder
      : mode === 'high-contrast'
        ? SEAL_COLORS.navyDeep
        : SEAL_COLORS.subtleBorder;

    const badgeShadow = isDarkSurface
      ? SEAL_COLORS.darkBadgeShadow
      : mode === 'high-contrast'
        ? 'none'
        : SEAL_COLORS.lightBadgeShadow;

    const attendColor = isDarkSurface ? SEAL_COLORS.white : SEAL_COLORS.navy;
    const sureColor = isDarkSurface ? SEAL_COLORS.azureBright : SEAL_COLORS.azure;
    const subtitleColor = isDarkSurface ? SEAL_COLORS.surface : SEAL_COLORS.mutedBorder;

    const markNode = shouldFrame ? (
      <div
        style={{
          width: boxPx,
          height: boxPx,
          borderRadius: radius,
          background: `linear-gradient(180deg, ${SEAL_COLORS.white} 0%, ${SEAL_COLORS.surface} 100%)`,
          borderWidth: mode === 'high-contrast' && !isDarkSurface ? 1.5 : 1,
          borderStyle: 'solid',
          borderColor: badgeBorderColor,
          boxShadow: badgeShadow,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          boxSizing: 'border-box',
        }}
      >
        <img
          src={attendsureLogoPng}
          alt={safeAlt}
          width={imgPx}
          height={imgPx}
          decoding="async"
          draggable={false}
          style={{
            width: imgPx,
            height: imgPx,
            objectFit: 'contain',
            display: 'block',
          }}
        />
      </div>
    ) : (
      <img
        src={attendsureLogoPng}
        alt={safeAlt}
        width={imgPx}
        height={imgPx}
        decoding="async"
        draggable={false}
        style={{
          width: imgPx,
          height: imgPx,
          objectFit: 'contain',
          display: 'block',
          flexShrink: 0,
        }}
      />
    );

    if (!showWordmark && !subtitleText) {
      return (
        <span
          className={className}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            userSelect: 'none',
            ...style,
          }}
        >
          {markNode}
        </span>
      );
    }

    const isStacked = layout === 'stacked';

    return (
      <div
        className={className}
        style={{
          display: 'inline-flex',
          flexDirection: isStacked ? 'column' : 'row',
          alignItems: 'center',
          justifyContent: isStacked ? 'center' : 'flex-start',
          textAlign: isStacked ? 'center' : 'left',
          gap: metrics.gap,
          userSelect: 'none',
          minWidth: 0,
          ...style,
        }}
      >
        {markNode}
        <div style={{ minWidth: 0 }}>
          {showWordmark && (
            <div
              style={{
                fontFamily: fonts.display,
                fontSize: metrics.wordmarkSize,
                fontWeight: 900,
                letterSpacing: '-0.025em',
                lineHeight: 1.1,
                whiteSpace: 'nowrap',
              }}
            >
              <span style={{ color: attendColor }}>Attend</span>
              <span style={{ color: sureColor }}>Sure</span>
            </div>
          )}
          {subtitleText && (
            <div
              style={{
                fontFamily: fonts.sans,
                fontSize: metrics.subtitleSize,
                fontWeight: 600,
                color: subtitleColor,
                opacity: isDarkSurface ? 0.86 : 1,
                marginTop: showWordmark ? 3 : 0,
                lineHeight: 1.25,
              }}
            >
              {subtitleText}
            </div>
          )}
        </div>
      </div>
    );
  }
);

AttendSureLogo.displayName = 'AttendSureLogo';

export default AttendSureLogo;
