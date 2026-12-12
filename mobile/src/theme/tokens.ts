// AttendSure Mobile - Tokens
// File: D:\AttendSure\mobile\src\theme\tokens.ts

/**
 * AttendSure Mobile - Centralized Design Tokens (Synchronized with web/src/theme/tokens.ts)
 * File: mobile/src/theme/tokens.ts
 */

import { Platform } from 'react-native';

export type ThemeMode = 'light' | 'dark' | 'high-contrast';

const FONT_SIZES = {
  xxs: 10,
  xs: 11,
  sm: 12.5,
  base: 13.5,
  md: 14.5,
  lg: 17,
  xl: 22,
  xxl: 26,
};

const FONT_WEIGHTS = {
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  semiBold: '600' as const,
  bold: '700' as const,
  extrabold: '800' as const,
  extraBold: '800' as const,
  black: '900' as const,
};

// Supports both `fonts.xxs` AND `fonts.size.xxs`, plus `fonts.weight` AND `fonts.weights`
export const FONTS = {
  ...FONT_SIZES,
  size: FONT_SIZES,
  sizes: FONT_SIZES,
  sans: Platform.select({
    web: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    default: undefined,
  }),
  display: Platform.select({
    web: "'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    default: undefined,
  }),
  mono: Platform.select({
    ios: 'Menlo',
    android: 'monospace',
    web: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    default: 'monospace',
  }),
  weight: FONT_WEIGHTS,
  weights: FONT_WEIGHTS,
};

export const SPACING = { xs: 4, sm: 8, md: 14, lg: 20, xl: 28 };
export const RADIUS = { sm: 8, md: 12, lg: 16, xl: 24, full: 9999 };

export interface ThemePalette {
  mode: ThemeMode;
  isDark: boolean;
  primary: string;
  primaryDark: string;
  primarySoft: string;
  buttonBg: string;
  dangerBg: string;
  onPrimary: string;
  secondary: string;
  accent: string;
  background: string;
  surface: string;
  surfaceSubtle: string;
  headerBg: string;
  headerSurface: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  success: string;
  successLight: string;
  warning: string;
  warningLight: string;
  warningHighlight: string;
  danger: string;
  dangerLight: string;
  info: string;
  infoLight: string;
  shadowColor: string;
  modalBackdrop: string;
}

export const PALETTES: Record<ThemeMode, ThemePalette> = {
  light: {
    mode: 'light',
    isDark: false,
    primary: '#0B2D63',
    primaryDark: '#071E42',
    primarySoft: '#E6F2FF',
    buttonBg: '#0B2D63',
    dangerBg: '#dc2626',
    onPrimary: '#FFFFFF',
    secondary: '#007BFF',
    accent: '#0052B4',
    background: '#F4F7FB',
    surface: '#FFFFFF',
    surfaceSubtle: '#F4F7FB',
    headerBg: '#0B2D63',
    headerSurface: 'rgba(255, 255, 255, 0.18)',
    textPrimary: '#0f172a',
    textSecondary: '#475569',
    textMuted: '#64748b',
    border: '#DCE6F2',
    borderStrong: '#CBD8E8',
    success: '#059669',
    successLight: '#dcfce7',
    warning: '#d97706',
    warningLight: '#fef3c7',
    warningHighlight: '#fef08a',
    danger: '#dc2626',
    dangerLight: '#fee2e2',
    info: '#007BFF',
    infoLight: '#E6F2FF',
    shadowColor: '#0B2D63',
    modalBackdrop: 'rgba(15, 23, 42, 0.6)',
  },
  dark: {
    mode: 'dark',
    isDark: true,
    primary: '#4DA3FF',
    primaryDark: '#0052B4',
    primarySoft: 'rgba(0, 123, 255, 0.18)',
    buttonBg: '#007BFF',
    dangerBg: '#dc2626',
    onPrimary: '#FFFFFF',
    secondary: '#38BDF8',
    accent: '#007BFF',
    background: '#071326',
    surface: '#0F2242',
    surfaceSubtle: '#152C52',
    headerBg: '#0B2D63',
    headerSurface: 'rgba(255, 255, 255, 0.14)',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    border: '#1E3863',
    borderStrong: '#2D4F85',
    success: '#10b981',
    successLight: 'rgba(16, 185, 129, 0.18)',
    warning: '#f59e0b',
    warningLight: 'rgba(245, 158, 11, 0.18)',
    warningHighlight: '#fef08a',
    danger: '#f87171',
    dangerLight: 'rgba(239, 68, 68, 0.2)',
    info: '#4DA3FF',
    infoLight: 'rgba(0, 123, 255, 0.18)',
    shadowColor: '#000000',
    modalBackdrop: 'rgba(7, 19, 38, 0.72)',
  },
  'high-contrast': {
    mode: 'high-contrast',
    isDark: false,
    primary: '#071E42',
    primaryDark: '#04122B',
    primarySoft: '#DCEBFF',
    buttonBg: '#071E42',
    dangerBg: '#b91c1c',
    onPrimary: '#FFFFFF',
    secondary: '#0052B4',
    accent: '#0052B4',
    background: '#FFFFFF',
    surface: '#FFFFFF',
    surfaceSubtle: '#F4F7FB',
    headerBg: '#071E42',
    headerSurface: 'rgba(255, 255, 255, 0.25)',
    textPrimary: '#000000',
    textSecondary: '#0f172a',
    textMuted: '#334155',
    border: '#0f172a',
    borderStrong: '#000000',
    success: '#047857',
    successLight: '#d1fae5',
    warning: '#b45309',
    warningLight: '#fef3c7',
    warningHighlight: '#fef08a',
    danger: '#b91c1c',
    dangerLight: '#fee2e2',
    info: '#0052B4',
    infoLight: '#DCEBFF',
    shadowColor: '#000000',
    modalBackdrop: 'rgba(0, 0, 0, 0.72)',
  },
};

export const BRAND_SEAL = {
  white: '#FFFFFF',
  surface: '#F4F7FB',
  navy: '#0B2D63',
  azure: '#007BFF',
  azureBright: '#4DA3FF',
  cobalt: '#0052B4',
  border: '#DCE6F2',
  darkBorder: 'rgba(77, 163, 255, 0.45)',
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
} as const;

export const SCANNER_OVERLAY_COLORS = {
  surface: '#071326',
  reticle: '#007BFF',
  activeRing: '#22c55e',
  hintText: '#FFFFFF',
} as const;
