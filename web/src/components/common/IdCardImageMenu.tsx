// AttendSure Web - 1080p+ High-Resolution ID Card Image Download Menu
// File: D:\AttendSure\web\src\components\common\IdCardImageMenu.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Image as ImageIcon, Loader2 } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import {
  ID_CARD_IMAGE_FORMATS,
  exportIdCardElementToImage,
  type IdCardCaptureLayout,
  type IdCardImageFormat,
} from '../../utils/idCardExporter';

export interface IdCardImageMenuProps {
  cardRef: React.RefObject<HTMLElement | null>;
  baseFilename: string;
  label?: string;
  disabled?: boolean;
}

export const IdCardImageMenu: React.FC<IdCardImageMenuProps> = ({
  cardRef,
  baseFilename,
  label = 'Download 1080p Image',
  disabled = false,
}) => {
  const { tokens, brand, fonts, radius } = useTheme();
  const { showAlert } = useAlert();
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<IdCardCaptureLayout>('combined');
  const [busyFmt, setBusyFmt] = useState<IdCardImageFormat | null>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });

  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const trigger = btnRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const rect = trigger.getBoundingClientRect();
    const menuW = 292;
    const menuH = 310;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < menuH && rect.top > spaceBelow;
    const rawLeft = rect.left;
    const clampedLeft = Math.max(12, Math.min(rawLeft, window.innerWidth - menuW - 12));
    const top = openUp ? Math.max(12, rect.top - menuH - 6) : Math.min(window.innerHeight - 80, rect.bottom + 6);
    setMenuPos({ top, left: clampedLeft, openUp });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!btnRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  const handleSelectFormat = async (fmt: IdCardImageFormat) => {
    if (!cardRef.current || busyFmt) return;
    setBusyFmt(fmt);
    setOpen(false);
    try {
      await exportIdCardElementToImage({
        element: cardRef.current,
        baseFilename,
        format: fmt,
        layout,
      });
    } catch (err) {
      showAlert({
        title: `1080p .${fmt.toUpperCase()} Download Failed`,
        message: err,
        type: 'error',
      });
    } finally {
      setBusyFmt(null);
    }
  };

  const isBusy = Boolean(busyFmt);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled || isBusy}
        onClick={() => setOpen((prev) => !prev)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '7px 12px',
          borderRadius: radius.md,
          border: `1.5px solid ${brand.primary}`,
          backgroundColor: tokens.primaryLight,
          color: brand.primary,
          fontFamily: fonts.sans,
          fontSize: fonts.size.sm,
          fontWeight: fonts.weight.bold,
          cursor: disabled || isBusy ? 'not-allowed' : 'pointer',
          opacity: disabled || isBusy ? 0.65 : 1,
          whiteSpace: 'nowrap',
        }}
      >
        {isBusy ? (
          <Loader2 size={14} className="spin" />
        ) : (
          <ImageIcon size={14} color={brand.primary} />
        )}
        <span>{busyFmt ? `Saving 1080p .${busyFmt.toUpperCase()}...` : label}</span>
        <ChevronDown size={13} />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            role="menu"
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              width: 292,
              zIndex: 10020,
              backgroundColor: tokens.bgSurface,
              border: `1px solid ${tokens.borderStrong}`,
              borderRadius: radius.lg,
              boxShadow: tokens.cardShadow,
              padding: 10,
              fontFamily: fonts.sans,
            }}
          >
            <div
              style={{
                fontSize: fonts.size.xs,
                fontWeight: fonts.weight.extrabold,
                color: tokens.textPrimary,
                marginBottom: 6,
              }}
            >
              1080p+ High-Quality ID Image Output
            </div>

            {/* Combined Sheet vs Separate PVC Duplex Toggle */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 4,
                marginBottom: 8,
                padding: 3,
                borderRadius: radius.md,
                backgroundColor: tokens.bgSurfaceSubtle,
                border: `1px solid ${tokens.borderSubtle}`,
              }}
            >
              <button
                type="button"
                onClick={() => setLayout('combined')}
                style={{
                  padding: '5px 6px',
                  borderRadius: radius.sm,
                  border: 'none',
                  backgroundColor: layout === 'combined' ? brand.buttonBg : 'transparent',
                  color: layout === 'combined' ? tokens.onPrimary : tokens.textSecondary,
                  fontSize: '0.68rem',
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                Front + Back Sheet
              </button>
              <button
                type="button"
                onClick={() => setLayout('separate')}
                style={{
                  padding: '5px 6px',
                  borderRadius: radius.sm,
                  border: 'none',
                  backgroundColor: layout === 'separate' ? brand.buttonBg : 'transparent',
                  color: layout === 'separate' ? tokens.onPrimary : tokens.textSecondary,
                  fontSize: '0.68rem',
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                Separate Front/Back
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {ID_CARD_IMAGE_FORMATS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  role="menuitem"
                  onClick={() => void handleSelectFormat(opt.key)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '7px 9px',
                    borderRadius: radius.md,
                    border: `1px solid ${tokens.borderSubtle}`,
                    backgroundColor: tokens.bgSurfaceSubtle,
                    color: tokens.textPrimary,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: fonts.size.sm, fontWeight: fonts.weight.bold }}>
                      {opt.label}
                    </div>
                    <div style={{ fontSize: '0.66rem', color: tokens.textMuted, marginTop: 1 }}>
                      {opt.detail}
                    </div>
                  </div>
                  <span
                    style={{
                      fontFamily: fonts.mono,
                      fontSize: '0.7rem',
                      fontWeight: fonts.weight.extrabold,
                      color: brand.primary,
                      backgroundColor: tokens.primaryLight,
                      padding: '2px 6px',
                      borderRadius: radius.sm,
                      flexShrink: 0,
                    }}
                  >
                    {opt.ext}
                  </span>
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
