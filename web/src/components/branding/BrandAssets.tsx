// AttendSure Web - Brand Assets Compatibility Exports
// File: D:\AttendSure\web\src\components\branding\BrandAssets.tsx

/**
 * AttendSure - Centralized Brand Asset Exports (delegating to AttendSureLogo)
 * File: web/src/components/branding/BrandAssets.tsx
 */

import React from 'react';
import {
  ATTENDSURE_LOGO_SRC,
  AttendSureLogo,
} from '../common/AttendSureLogo';

export const BRAND_ASSETS = {
  attendsureLogo: ATTENDSURE_LOGO_SRC,
} as const;

export interface AssetImageProps {
  size?: number;
  width?: number;
  height?: number;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
}

export const AttendSureLogoAsset: React.FC<AssetImageProps> = ({
  size = 32,
  width,
  height,
  alt = 'AttendSure',
  className,
  style,
}) => (
  <img
    src={ATTENDSURE_LOGO_SRC}
    alt={alt}
    decoding="async"
    draggable={false}
    className={className}
    style={{
      width: width ?? size,
      height: height ?? size,
      objectFit: 'contain',
      display: 'block',
      ...style,
    }}
  />
);

export interface AttendSureBrandBadgeProps {
  size?: number;
  shape?: 'squircle' | 'circle';
  mode?: 'light' | 'dark' | 'high-contrast';
  style?: React.CSSProperties;
}

export const AttendSureBrandBadge: React.FC<AttendSureBrandBadgeProps> = ({
  size = 40,
  shape = 'squircle',
  mode = 'light',
  style,
}) => (
  <AttendSureLogo
    size={size}
    surface={mode === 'dark' ? 'dark' : 'light'}
    shape={shape}
    framed={shape === 'circle' ? 'always' : 'auto'}
    style={style}
  />
);
