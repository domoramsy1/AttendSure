// AttendSure Web - Attend Sure Badge Component
// File: D:\AttendSure\web\src\components\branding\AttendSureBadge.tsx

/**
 * AttendSure - Theme-Adaptive Brand Emblem Badge
 * File: web/src/components/branding/AttendSureBadge.tsx
 */

import React, { memo } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { sanitizeText, type ThemeMode } from '../../theme/tokens';
import { AttendSureLogo } from '../common/AttendSureLogo';

export interface AttendSureBadgeProps {
  size?: number;
  animate?: boolean;
  shape?: 'circle' | 'squircle';
  mode?: ThemeMode;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
}

const MIN_BADGE_PX = 16;
const MAX_BADGE_PX = 320;

const clampBadgeSize = (rawSize?: number): number => {
  const parsed = Number(rawSize);
  if (!Number.isFinite(parsed)) return 96;
  return Math.min(MAX_BADGE_PX, Math.max(MIN_BADGE_PX, Math.round(parsed)));
};

export const AttendSureBadge: React.FC<AttendSureBadgeProps> = memo(
  ({
    size = 96,
    animate = false,
    shape = 'circle',
    mode: overrideMode,
    alt = 'AttendSure',
    className,
    style,
  }) => {
    const { mode: contextMode } = useTheme();
    const activeMode = overrideMode || contextMode;
    const safeSize = clampBadgeSize(size);
    const safeAlt = sanitizeText(alt, 60) || 'AttendSure';

    return (
      <div
        className={className}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          animation: animate ? 'attendsure-badge-pulse 2.6s ease-in-out infinite' : 'none',
          flexShrink: 0,
          ...style,
        }}
      >
        <AttendSureLogo
          size={safeSize}
          surface={activeMode === 'dark' ? 'dark' : 'light'}
          shape={shape}
          framed="always"
          alt={safeAlt}
        />

        {animate && (
          <style>{`
            @keyframes attendsure-badge-pulse {
              0%, 100% { transform: scale(1); }
              50% { transform: scale(1.035); }
            }
            @media (prefers-reduced-motion: reduce) {
              * { animation: none !important; }
            }
          `}</style>
        )}
      </div>
    );
  }
);

AttendSureBadge.displayName = 'AttendSureBadge';

export default AttendSureBadge;
