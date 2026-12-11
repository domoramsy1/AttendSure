// AttendSure Web - Tokens
// File: D:\AttendSure\web\src\theme\tokens.ts

/**
 * ============================================================================
 * ATTENDSURE - CENTRAL DESIGN TOKENS, REUSABLE STYLES & INPUT SAFETY
 * File: web/src/theme/tokens.ts
 * ============================================================================
 */

import type React from 'react';

export type ThemeMode = 'light' | 'dark' | 'high-contrast';

export const FONTS = {
  sans: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  display: "'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  size: {
    xs: '0.68rem',
    sm: '0.76rem',
    base: '0.84rem',
    md: '0.96rem',
    lg: '1.15rem',
    xl: '1.55rem',
  },
  weight: {
    normal: 400,
    medium: 500,
    semibold: 600,
    bold: 700,
    extrabold: 800,
    black: 900,
  },
};

export const RADIUS = {
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  pill: 9999,
};

export interface BrandColors {
  primary: string;
  primarySoft: string;
  buttonBg: string;
  buttonHover: string;
  secondary: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
  accentPurple: string;
}

export const BRAND_COLORS: Record<ThemeMode, BrandColors> = {
  light: {
    primary: '#0B2D63',
    primarySoft: '#E6F2FF',
    buttonBg: '#0B2D63',
    buttonHover: '#0052B4',
    secondary: '#007BFF',
    accent: '#0052B4',
    success: '#059669',
    warning: '#d97706',
    danger: '#dc2626',
    accentPurple: '#7c3aed',
  },
  dark: {
    primary: '#4DA3FF',
    primarySoft: 'rgba(0, 123, 255, 0.18)',
    buttonBg: '#007BFF',
    buttonHover: '#0052B4',
    secondary: '#38BDF8',
    accent: '#007BFF',
    success: '#10b981',
    warning: '#f59e0b',
    danger: '#f87171',
    accentPurple: '#a78bfa',
  },
  'high-contrast': {
    primary: '#071E42',
    primarySoft: '#DCEBFF',
    buttonBg: '#071E42',
    buttonHover: '#0B2D63',
    secondary: '#0052B4',
    accent: '#0052B4',
    success: '#047857',
    warning: '#b45309',
    danger: '#b91c1c',
    accentPurple: '#6d28d9',
  },
};

export interface ThemeTokens {
  bgApp: string;
  bgCanvas: string;
  bgSurface: string;
  bgSurfaceSubtle: string;
  bgSurfaceHover: string;
  bgInput: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  onPrimary: string;
  darkSurface: string;
  darkSurfaceElevated: string;
  darkBorder: string;
  darkText: string;
  darkMuted: string;
  borderSubtle: string;
  borderInput: string;
  borderStrong: string;
  primaryLight: string;
  success: string;
  warning: string;
  danger: string;
  successBg: string;
  warningBg: string;
  dangerBg: string;
  accentPurpleBg: string;
  neutralBg: string;
  neutralBorder: string;
  successLight: string;
  warningLight: string;
  dangerLight: string;
  infoLight: string;
  heroBgStart: string;
  heroBgEnd: string;
  porcelainBg: string;
  porcelainEnd: string;
  cardShadow: string;
}

export const THEME_PALETTES: Record<ThemeMode, ThemeTokens> = {
  light: {
    bgApp: '#EDF2F8',
    bgCanvas: '#F4F7FB',
    bgSurface: '#FFFFFF',
    bgSurfaceSubtle: '#F4F7FB',
    bgSurfaceHover: '#E8EFF8',
    bgInput: '#FFFFFF',
    textPrimary: '#0f172a',
    textSecondary: '#475569',
    textMuted: '#64748b',
    onPrimary: '#FFFFFF',
    darkSurface: '#0B2D63',
    darkSurfaceElevated: '#123A7A',
    darkBorder: '#244A85',
    darkText: '#F4F7FB',
    darkMuted: '#9FB6D9',
    borderSubtle: '#DCE6F2',
    borderInput: '#CBD8E8',
    borderStrong: '#B8C9DF',
    primaryLight: 'rgba(11, 45, 99, 0.08)',
    success: '#059669',
    warning: '#d97706',
    danger: '#dc2626',
    successBg: '#ecfdf5',
    warningBg: '#fffbeb',
    dangerBg: '#fef2f2',
    accentPurpleBg: 'rgba(124, 58, 237, 0.11)',
    neutralBg: 'rgba(100, 116, 139, 0.12)',
    neutralBorder: 'rgba(100, 116, 139, 0.25)',
    successLight: 'rgba(5, 150, 105, 0.11)',
    warningLight: 'rgba(217, 119, 6, 0.12)',
    dangerLight: 'rgba(220, 38, 38, 0.10)',
    infoLight: 'rgba(0, 123, 255, 0.10)',
    heroBgStart: '#0B2D63',
    heroBgEnd: '#0052B4',
    porcelainBg: '#FFFFFF',
    porcelainEnd: '#F4F7FB',
    cardShadow: '0 4px 20px -2px rgba(11, 45, 99, 0.07)',
  },
  dark: {
    bgApp: '#061124',
    bgCanvas: '#091830',
    bgSurface: '#0F2242',
    bgSurfaceSubtle: '#152C52',
    bgSurfaceHover: '#1B3766',
    bgInput: '#0A1A34',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    onPrimary: '#FFFFFF',
    darkSurface: '#061124',
    darkSurfaceElevated: '#152C52',
    darkBorder: '#244170',
    darkText: '#F8FAFC',
    darkMuted: '#94A3B8',
    borderSubtle: '#1E3863',
    borderInput: '#2D4F85',
    borderStrong: '#2D4F85',
    primaryLight: 'rgba(0, 123, 255, 0.16)',
    success: '#10b981',
    warning: '#f59e0b',
    danger: '#f87171',
    successBg: 'rgba(16, 185, 129, 0.16)',
    warningBg: 'rgba(245, 158, 11, 0.16)',
    dangerBg: 'rgba(248, 113, 113, 0.16)',
    accentPurpleBg: 'rgba(167, 139, 250, 0.16)',
    neutralBg: 'rgba(148, 163, 184, 0.14)',
    neutralBorder: 'rgba(148, 163, 184, 0.28)',
    successLight: 'rgba(16, 185, 129, 0.16)',
    warningLight: 'rgba(245, 158, 11, 0.16)',
    dangerLight: 'rgba(248, 113, 113, 0.16)',
    infoLight: 'rgba(77, 163, 255, 0.16)',
    heroBgStart: '#061530',
    heroBgEnd: '#0B2D63',
    porcelainBg: '#FFFFFF',
    porcelainEnd: '#F4F7FB',
    cardShadow: '0 8px 28px -4px rgba(0, 0, 0, 0.55)',
  },
  'high-contrast': {
    bgApp: '#E4ECF5',
    bgCanvas: '#FFFFFF',
    bgSurface: '#FFFFFF',
    bgSurfaceSubtle: '#F4F7FB',
    bgSurfaceHover: '#DCE6F2',
    bgInput: '#FFFFFF',
    textPrimary: '#000000',
    textSecondary: '#0f172a',
    textMuted: '#334155',
    onPrimary: '#FFFFFF',
    darkSurface: '#071E42',
    darkSurfaceElevated: '#0B2D63',
    darkBorder: '#334155',
    darkText: '#FFFFFF',
    darkMuted: '#CBD5E1',
    borderSubtle: '#94A3B8',
    borderInput: '#334155',
    borderStrong: '#334155',
    primaryLight: '#DCEBFF',
    success: '#047857',
    warning: '#b45309',
    danger: '#b91c1c',
    successBg: '#d1fae5',
    warningBg: '#fef3c7',
    dangerBg: '#fee2e2',
    accentPurpleBg: '#ede9fe',
    neutralBg: '#e2e8f0',
    neutralBorder: '#64748b',
    successLight: '#d1fae5',
    warningLight: '#fef3c7',
    dangerLight: '#fee2e2',
    infoLight: '#E6F2FF',
    heroBgStart: '#071E42',
    heroBgEnd: '#0B2D63',
    porcelainBg: '#FFFFFF',
    porcelainEnd: '#F4F7FB',
    cardShadow: '0 0 0 1.5px #0f172a, 0 10px 24px rgba(15, 23, 42, 0.12)',
  },
};

export const SEAL_COLORS = {
  white: '#FFFFFF',
  surface: '#F4F7FB',
  navy: '#0B2D63',
  navyDeep: '#071E42',
  azure: '#007BFF',
  azureBright: '#4DA3FF',
  cobalt: '#0052B4',
  sky: '#007BFF',
  amber: '#d97706',
  gold: '#f59e0b',
  ink: '#0f172a',
  border: '#CBD8E8',
  subtleBorder: '#DCE6F2',
  mutedBorder: '#94a3b8',
  darkBadgeBorder: 'rgba(77, 163, 255, 0.42)',
  darkBadgeShadow: '0 8px 22px -4px rgba(0, 82, 180, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
  lightBadgeShadow: '0 6px 18px -4px rgba(11, 45, 99, 0.14), inset 0 1px 0 #FFFFFF',
} as const;

export const QR_COLORS = {
  foreground: '#0B2D63',
  background: '#FFFFFF',
} as const;

export const DEPED_ID_CARD_COLORS = {
  // DepEd Order No. 31, s. 2019 — Red (Plantilla / Regular Positions)
  redTop: '#E62936',
  redBottom: '#DD2C37',
  flameOuter: '#EE5D55',
  flameInner: '#E54247',
  // DepEd Order No. 31, s. 2019 — Blue (3rd-Level Presidential Appointees)
  blueTop: '#1D438A',
  blueBottom: '#163570',
  blueFlameOuter: '#3560A8',
  blueFlameInner: '#284E96',
  // DepEd Order No. 31, s. 2019 — Yellow (Contract-of-Service & Consultants)
  yellowTop: '#ECEB58',
  yellowBottom: '#DFDD46',
  yellowFlameOuter: '#F5F48C',
  yellowFlameInner: '#E8E663',
  yellowPositionInk: '#8C8B24',
  // Shared Neutral & Print Surfaces
  white: '#FFFFFF',
  inkBlack: '#0A0A0A',
  inkSubtle: '#334155',
  borderDark: '#1E293B',
  boxBorder: '#334155',
  foldDash: '#94A3B8',
  qrBorder: '#CBD5E1',
  avatarBg: '#F1F5F9',
  avatarText: '#0B2D63',
  depedBlue: '#1B4F9C',
  depedRed: '#E31E2D',
  shadow: '0 10px 26px rgba(15, 23, 42, 0.2)',
  photoShadow: '0 -2px 10px rgba(15, 23, 42, 0.16)',
} as const;

export const DEPED_STUDENT_ID_COLORS = {
  // DepEd Region X (Northern Mindanao) Official Navy, Gold & Azure Palette
  navyTop: '#0B2D63',
  navyMid: '#08204B',
  navyDeep: '#051533',
  facetBlue: '#15438B',
  facetSoft: '#1D57B3',
  horizonMid: '#0F3878',
  horizonLight: '#174A9A',
  gold: '#F4B41A',
  goldBright: '#FACC15',
  crimson: '#D92B3A',
  azure: '#007BFF',
  white: '#FFFFFF',
  iceText: '#DBEAFE',
  iceMuted: '#BFDBFE',
  inkNavy: '#0B2D63',
  borderOuter: '#0F254A',
  foldDash: '#94A3B8',
  qrBorder: '#CBD5E1',
  avatarBg: '#EBF2FC',
  shadow: '0 10px 26px rgba(5, 21, 51, 0.26)',
} as const;

export const PAPER_PRESET_COLORS = [
  { label: 'Standard White', value: '#ffffff' },
  { label: 'Soft Ivory', value: '#fdfbf7' },
  { label: 'Clean Surface', value: '#F4F7FB' },
  { label: 'Document Cream', value: '#fffdf5' },
] as const;

export const MAP_STATUS_COLORS = {
  inside: '#059669',
  authorizedOutside: '#007BFF',
  loafingAlert: '#dc2626',
  offDuty: '#64748b',
  perimeterStroke: '#0B2D63',
  perimeterFill: '#007BFF',
  pinRing: '#FFFFFF',
} as const;

export const createStyles = (tokens: ThemeTokens, brand: BrandColors) => ({
  card: {
    backgroundColor: tokens.bgSurface,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tokens.borderSubtle,
    boxShadow: tokens.cardShadow,
    padding: '16px 18px',
  } as React.CSSProperties,

  subtleBox: {
    backgroundColor: tokens.bgSurfaceSubtle,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tokens.borderSubtle,
    padding: '12px 14px',
  } as React.CSSProperties,

  label: {
    display: 'block',
    fontSize: FONTS.size.sm,
    fontWeight: FONTS.weight.bold,
    color: tokens.textSecondary,
    marginBottom: 4,
  } as React.CSSProperties,

  input: {
    width: '100%',
    padding: '8px 12px',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tokens.borderStrong,
    backgroundColor: tokens.bgSurface,
    color: tokens.textPrimary,
    fontSize: FONTS.size.base,
    fontFamily: FONTS.sans,
    outline: 'none',
    boxSizing: 'border-box',
  } as React.CSSProperties,

  th: {
    padding: '9px 12px',
    fontSize: FONTS.size.xs,
    fontWeight: FONTS.weight.extrabold,
    color: tokens.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
    backgroundColor: tokens.bgSurfaceSubtle,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.borderSubtle,
  } as React.CSSProperties,

  td: {
    padding: '10px 12px',
    fontSize: FONTS.size.base,
    color: tokens.textPrimary,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.borderSubtle,
    verticalAlign: 'middle',
  } as React.CSSProperties,

  btnSecondary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 12px',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tokens.borderStrong,
    backgroundColor: tokens.bgSurfaceSubtle,
    color: tokens.textPrimary,
    fontSize: FONTS.size.sm,
    fontWeight: FONTS.weight.bold,
    cursor: 'pointer',
  } as React.CSSProperties,

  btnPrimary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 14px',
    borderRadius: RADIUS.md,
    borderWidth: 0,
    borderStyle: 'none',
    borderColor: 'transparent',
    backgroundColor: brand.buttonBg,
    color: tokens.onPrimary,
    fontSize: FONTS.size.sm,
    fontWeight: FONTS.weight.bold,
    cursor: 'pointer',
  } as React.CSSProperties,

  btnDanger: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 14px',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: brand.danger,
    backgroundColor: brand.danger,
    color: tokens.onPrimary,
    fontSize: FONTS.size.sm,
    fontWeight: FONTS.weight.bold,
    cursor: 'pointer',
  } as React.CSSProperties,

  badge: (bg: string, color: string): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '3px 9px',
    borderRadius: RADIUS.pill,
    fontSize: FONTS.size.xs,
    fontWeight: FONTS.weight.extrabold,
    backgroundColor: bg,
    color,
  }),
});

const SAFE_RASTER_DATA_URI = /^data:image\/(png|jpeg|jpg|webp);base64,/i;

export const isSafeImageUrl = (url?: string | null): boolean => {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  const clean = trimmed.toLowerCase();
  if (!clean || clean === 'null' || clean === 'undefined' || clean === 'none') return false;
  if (
    clean.startsWith('javascript:') ||
    clean.startsWith('vbscript:') ||
    clean.startsWith('file:') ||
    clean.startsWith('blob:') ||
    clean.startsWith('data:text/') ||
    clean.startsWith('data:image/svg')
  ) {
    return false;
  }
  if (clean.startsWith('data:')) {
    return SAFE_RASTER_DATA_URI.test(trimmed);
  }
  if (clean.startsWith('/media/')) {
    return !clean.includes('..');
  }
  if (clean.startsWith('/')) {
    return !clean.startsWith('//') && !clean.includes('..');
  }
  return clean.startsWith('http://') || clean.startsWith('https://');
};

export const sanitizeText = (text: string, maxLength = 150): string => {
  return String(text || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLength);
};

export const theme = {
  colors: {
    primary: 'var(--brand-button-bg, #0B2D63)',
    primaryHover: '#0052B4',
    primaryLight: 'rgba(11, 45, 99, 0.10)',
    secondary: '#007BFF',
    accent: '#0052B4',
    success: 'var(--brand-success, #059669)',
    successLight: 'rgba(16, 185, 129, 0.12)',
    warning: 'var(--brand-warning, #d97706)',
    warningLight: 'rgba(245, 158, 11, 0.12)',
    danger: 'var(--brand-danger, #dc2626)',
    dangerLight: 'rgba(239, 68, 68, 0.12)',
    surface: 'var(--bg-surface, #FFFFFF)',
    surfaceSubtle: 'var(--bg-surface-subtle, #F4F7FB)',
    background: 'var(--bg-app, #EDF2F8)',
    textPrimary: 'var(--text-primary, #0f172a)',
    textSecondary: 'var(--text-secondary, #475569)',
    textMuted: 'var(--text-muted, #64748b)',
    textWhite: '#FFFFFF',
    border: 'var(--border-strong, #B8C9DF)',
    borderLight: 'var(--border-subtle, #DCE6F2)',
  },
  radius: { sm: '6px', md: '8px', lg: '12px', xl: '16px', full: '9999px' },
  shadows: {
    sm: '0 2px 4px rgba(0,0,0,0.06)',
    md: '0 4px 12px rgba(0,0,0,0.08)',
    lg: '0 10px 25px rgba(0,0,0,0.12)',
  },
};
