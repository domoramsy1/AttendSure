// AttendSure Web - Unified 5-Format Export Menu (.pdf, .xls, .csv, .doc, .json + Print)
// File: D:\AttendSure\web\src\components\ui\ExportFormatMenu.tsx

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Printer,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { Button } from './Button';
import type { CanonicalExportFormat } from '../../utils/downloadExport';

export interface ExportFormatMenuProps {
  onExport: (format: CanonicalExportFormat) => void | Promise<void>;
  onPrint?: () => void | Promise<void>;
  loadingFormat?: string | null;
  disabled?: boolean;
  label?: string;
  size?: 'sm' | 'md';
  variant?: 'primary' | 'secondary' | 'ghost';
  align?: 'left' | 'right';
}

const FORMAT_ITEMS: Array<{
  key: CanonicalExportFormat;
  label: string;
  ext: string;
  icon: 'pdf' | 'xls' | 'csv' | 'doc' | 'json';
}> = [
  { key: 'pdf', label: 'PDF Document', ext: '.pdf', icon: 'pdf' },
  { key: 'xls', label: 'Excel Worksheet', ext: '.xls', icon: 'xls' },
  { key: 'csv', label: 'CSV Spreadsheet', ext: '.csv', icon: 'csv' },
  { key: 'doc', label: 'Word Document', ext: '.doc', icon: 'doc' },
  { key: 'json', label: 'JSON Data', ext: '.json', icon: 'json' },
];

const VIEWPORT_PAD = 8;
const MENU_GAP = 6;
const DEFAULT_MENU_WIDTH = 216;
const DEFAULT_MENU_HEIGHT = 236;

export const ExportFormatMenu: React.FC<ExportFormatMenuProps> = ({
  onExport,
  onPrint,
  loadingFormat = null,
  disabled = false,
  label = 'Export',
  size = 'sm',
  variant = 'secondary',
  align = 'right',
}) => {
  const { tokens, fonts, radius, brand } = useTheme();
  const [open, setOpen] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || DEFAULT_MENU_WIDTH;
    const menuHeight = menuRef.current?.offsetHeight || DEFAULT_MENU_HEIGHT;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const rawLeft = align === 'right' ? rect.right - menuWidth : rect.left;
    const maxLeft = Math.max(VIEWPORT_PAD, vw - menuWidth - VIEWPORT_PAD);
    const left = Math.min(Math.max(VIEWPORT_PAD, rawLeft), maxLeft);

    const spaceBelow = vh - rect.bottom - VIEWPORT_PAD;
    const spaceAbove = rect.top - VIEWPORT_PAD;
    let top: number;
    if (spaceBelow >= menuHeight + MENU_GAP) {
      top = rect.bottom + MENU_GAP;
    } else if (spaceAbove >= menuHeight + MENU_GAP) {
      top = rect.top - menuHeight - MENU_GAP;
    } else if (spaceAbove > spaceBelow) {
      top = Math.max(VIEWPORT_PAD, rect.top - menuHeight - MENU_GAP);
    } else {
      top = Math.max(VIEWPORT_PAD, Math.min(rect.bottom + MENU_GAP, vh - menuHeight - VIEWPORT_PAD));
    }

    setMenuPos({ top: Math.round(top), left: Math.round(left) });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      setHoveredKey(null);
      return;
    }
    updatePosition();
    const rafId = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handleOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', handleOutside, true);
    document.addEventListener('mousedown', handleOutside, true);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      document.removeEventListener('pointerdown', handleOutside, true);
      document.removeEventListener('mousedown', handleOutside, true);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  const busy = Boolean(loadingFormat);

  const renderIcon = (kind: 'pdf' | 'xls' | 'csv' | 'doc' | 'json') => {
    if (kind === 'xls') return <FileSpreadsheet size={14} />;
    if (kind === 'json') return <FileCode2 size={14} />;
    if (kind === 'csv') return <Download size={14} />;
    return <FileText size={14} />;
  };

  const portalMenu =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Export file formats"
            className="no-print"
            style={{
              position: 'fixed',
              top: menuPos ? menuPos.top : -9999,
              left: menuPos ? menuPos.left : -9999,
              visibility: menuPos ? 'visible' : 'hidden',
              minWidth: DEFAULT_MENU_WIDTH,
              maxWidth: 'calc(100vw - 16px)',
              backgroundColor: tokens.bgSurface,
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: tokens.borderStrong,
              borderRadius: radius.md,
              boxShadow: tokens.cardShadow,
              padding: 6,
              zIndex: 9999,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <div
              style={{
                padding: '4px 8px 6px',
                fontSize: fonts.size.xs,
                fontWeight: 800,
                color: tokens.textMuted,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                borderBottomWidth: 1,
                borderBottomStyle: 'solid',
                borderBottomColor: tokens.borderSubtle,
                marginBottom: 4,
              }}
            >
              Download Format
            </div>
            {FORMAT_ITEMS.map((item) => {
              const isLoading = loadingFormat === item.key;
              const isHovered = hoveredKey === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  disabled={disabled || busy}
                  onMouseEnter={() => setHoveredKey(item.key)}
                  onMouseLeave={() => setHoveredKey(null)}
                  onClick={() => {
                    setOpen(false);
                    void onExport(item.key);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    width: '100%',
                    padding: '8px 10px',
                    border: 'none',
                    borderRadius: radius.sm,
                    backgroundColor: isLoading
                      ? tokens.primaryLight
                      : isHovered
                        ? tokens.bgSurfaceSubtle
                        : 'transparent',
                    color: isLoading ? brand.primary : tokens.textPrimary,
                    fontSize: fonts.size.xs,
                    fontWeight: 700,
                    cursor: disabled || busy ? 'not-allowed' : 'pointer',
                    textAlign: 'left',
                    transition: 'background-color 0.12s ease',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {renderIcon(item.icon)}
                    <span>{item.label}</span>
                  </span>
                  <span
                    style={{
                      fontFamily: fonts.mono,
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: tokens.textMuted,
                    }}
                  >
                    {item.ext}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  return (
    <div
      ref={wrapRef}
      className="no-print"
      style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
    >
      {onPrint ? (
        <Button
          type="button"
          size={size}
          variant="secondary"
          disabled={disabled || busy}
          loading={loadingFormat === 'print'}
          onClick={() => void onPrint()}
          icon={<Printer size={14} />}
        >
          Print
        </Button>
      ) : null}

      <div ref={triggerRef} style={{ display: 'inline-flex' }}>
        <Button
          type="button"
          size={size}
          variant={variant}
          disabled={disabled || busy}
          loading={busy && loadingFormat !== 'print'}
          onClick={() => setOpen((prev) => !prev)}
          icon={<Download size={14} />}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>{busy && loadingFormat !== 'print' ? `Exporting .${loadingFormat}...` : label}</span>
            <ChevronDown size={13} />
          </span>
        </Button>
      </div>

      {portalMenu}
    </div>
  );
};
