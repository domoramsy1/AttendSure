// AttendSure Web - Use Page Setup Hook
// File: D:\AttendSure\web\src\hooks\usePageSetup.ts

import { useState, useEffect, useCallback } from 'react';
import { DEFAULT_PAGE_SETUP, MARGIN_PRESETS, PAPER_SIZES } from '../types/pageSetup';
import type {
  HeaderRepeatMode,
  LayoutMode,
  MarginPresetKey,
  PageOrientation,
  PageSetupConfig,
  PaperSizeKey,
} from '../types/pageSetup';

const GLOBAL_DEFAULT_KEY = 'attendsure_page_setup_default';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const clampMargin = (val: unknown, fallback: number): number => {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || num > 4) return fallback;
  return num;
};

const sanitizePageSetup = (raw: unknown, fallback: PageSetupConfig = DEFAULT_PAGE_SETUP): PageSetupConfig => {
  if (!raw || typeof raw !== 'object') return fallback;
  const r = raw as Partial<PageSetupConfig>;

  const layoutMode: LayoutMode =
    r.layoutMode === 'pages' || r.layoutMode === 'pageless'
      ? r.layoutMode
      : fallback.layoutMode;

  const orientation: PageOrientation =
    r.orientation === 'portrait' || r.orientation === 'landscape'
      ? r.orientation
      : fallback.orientation;

  const paperSize: PaperSizeKey =
    r.paperSize && r.paperSize in PAPER_SIZES
      ? r.paperSize
      : fallback.paperSize;

  const marginPreset: MarginPresetKey =
    r.marginPreset && r.marginPreset in MARGIN_PRESETS
      ? r.marginPreset
      : fallback.marginPreset;

  const headerRepeat: HeaderRepeatMode =
    r.headerRepeat === 'all_pages' || r.headerRepeat === 'first_page_only'
      ? r.headerRepeat
      : fallback.headerRepeat;

  const pageColor =
    typeof r.pageColor === 'string' && HEX_COLOR_RE.test(r.pageColor.trim())
      ? r.pageColor.trim()
      : fallback.pageColor;

  const rawMargins = r.margins || fallback.margins;
  const margins = {
    top: clampMargin(rawMargins.top, fallback.margins.top),
    bottom: clampMargin(rawMargins.bottom, fallback.margins.bottom),
    left: clampMargin(rawMargins.left, fallback.margins.left),
    right: clampMargin(rawMargins.right, fallback.margins.right),
  };

  return {
    layoutMode,
    orientation,
    paperSize,
    pageColor,
    marginPreset,
    margins,
    headerRepeat,
  };
};

export const usePageSetup = (
  reportKey: string = 'general',
  fallbackConfig: PageSetupConfig = DEFAULT_PAGE_SETUP
) => {
  const specificKey = `attendsure_page_setup_${reportKey}`;

  const loadInitial = useCallback((): PageSetupConfig => {
    try {
      const specific = localStorage.getItem(specificKey);
      if (specific) return sanitizePageSetup(JSON.parse(specific), fallbackConfig);

      const globalDefault = localStorage.getItem(GLOBAL_DEFAULT_KEY);
      if (globalDefault) return sanitizePageSetup(JSON.parse(globalDefault), fallbackConfig);
    } catch {
      // Ignore malformed storage values
    }
    return fallbackConfig;
  }, [specificKey, fallbackConfig]);

  const [config, setConfig] = useState<PageSetupConfig>(loadInitial);

  useEffect(() => {
    setConfig(loadInitial());
  }, [loadInitial]);

  // Sync state if localStorage changes from another tab/window
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === specificKey || e.key === GLOBAL_DEFAULT_KEY) {
        setConfig(loadInitial());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [specificKey, loadInitial]);

  const saveConfig = useCallback(
    (newConfig: PageSetupConfig, setAsGlobalDefault: boolean = false) => {
      const safe = sanitizePageSetup(newConfig, fallbackConfig);
      setConfig(safe);
      try {
        localStorage.setItem(specificKey, JSON.stringify(safe));
        if (setAsGlobalDefault) {
          localStorage.setItem(GLOBAL_DEFAULT_KEY, JSON.stringify(safe));
        }
      } catch {
        // Ignore storage quota issues
      }
    },
    [specificKey, fallbackConfig]
  );

  return { config, setConfig, saveConfig };
};
