// AttendSure Web - Printable Export Controls & Action Toolbar
// File: D:\AttendSure\web\src\components\modals\printable\PrintableControlsBar.tsx

import React from 'react';
import { useTheme } from '../../../context/ThemeContext';
import { Button } from '../../ui/Button';
import { PAPER_SIZES, type PageSetupConfig } from '../../../types/pageSetup';
import {
  Printer,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  CheckSquare,
  Square,
  SlidersHorizontal,
} from 'lucide-react';
import {
  PACK_LABELS,
  type PrintPackScope,
  type PrintPackType,
  type SelectableOption,
} from './printableShared';

interface PrintableControlsBarProps {
  packType: PrintPackType;
  allowedPackTypes: PrintPackType[];
  onSelectPackType: (type: PrintPackType) => void;
  scope: PrintPackScope;
  onSelectScope: (scope: PrintPackScope) => void;
  selectedSummaryText: string;
  showSectionPicker: boolean;
  sectionOptions: SelectableOption[];
  pickedSectionIds: number[];
  onToggleSection: (id: number) => void;
  showTeacherPicker: boolean;
  teacherOptions: SelectableOption[];
  pickedTeacherIds: number[];
  onToggleTeacher: (id: number) => void;
  pageConfig: PageSetupConfig;
  onOpenPageSetup: () => void;
  canExport: boolean;
  loading: boolean;
  exporting: string | null;
  onPrint: () => void;
  onExportPdf: () => void;
  onExportExcel: () => void;
  onExportWord: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onRefreshPreview: () => void;
}

export const PrintableControlsBar: React.FC<PrintableControlsBarProps> = ({
  packType,
  allowedPackTypes,
  onSelectPackType,
  scope,
  onSelectScope,
  selectedSummaryText,
  showSectionPicker,
  sectionOptions,
  pickedSectionIds,
  onToggleSection,
  showTeacherPicker,
  teacherOptions,
  pickedTeacherIds,
  onToggleTeacher,
  pageConfig,
  onOpenPageSetup,
  canExport,
  loading,
  exporting,
  onPrint,
  onExportPdf,
  onExportExcel,
  onExportWord,
  onExportCsv,
  onExportJson,
  onRefreshPreview,
}) => {
  const { tokens, brand, fonts, radius, ui } = useTheme();
  const actionsDisabled = !canExport || exporting !== null;

  return (
    <>
      {/* 1. Document Type & Scope Controls */}
      <div
        style={{
          ...ui.subtleBox,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: '12px 14px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {allowedPackTypes.map((type) => {
              const active = packType === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => onSelectPackType(type)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderStyle: 'solid',
                    borderColor: active ? brand.primary : tokens.borderStrong,
                    backgroundColor: active ? brand.buttonBg : tokens.bgSurface,
                    color: active ? tokens.onPrimary : tokens.textPrimary,
                    fontSize: fonts.size.xs,
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {PACK_LABELS[type]}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => onSelectScope('ALL')}
              style={{
                padding: '6px 12px',
                borderRadius: radius.sm,
                borderWidth: 1,
                borderStyle: 'solid',
                borderColor: scope === 'ALL' ? brand.primary : tokens.borderStrong,
                backgroundColor: scope === 'ALL' ? tokens.primaryLight : tokens.bgSurface,
                color: scope === 'ALL' ? brand.primary : tokens.textSecondary,
                fontSize: fonts.size.xs,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              All Accessible
            </button>
            <button
              type="button"
              onClick={() => onSelectScope('SELECTED')}
              style={{
                padding: '6px 12px',
                borderRadius: radius.sm,
                borderWidth: 1,
                borderStyle: 'solid',
                borderColor: scope === 'SELECTED' ? brand.primary : tokens.borderStrong,
                backgroundColor: scope === 'SELECTED' ? tokens.primaryLight : tokens.bgSurface,
                color: scope === 'SELECTED' ? brand.primary : tokens.textSecondary,
                fontSize: fonts.size.xs,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Selected Only{selectedSummaryText ? ` (${selectedSummaryText})` : ''}
            </button>
          </div>
        </div>

        {showSectionPicker && (
          <div>
            <div style={{ fontSize: fonts.size.xs, fontWeight: 800, color: tokens.textSecondary, marginBottom: 6 }}>
              Select Class Sections ({pickedSectionIds.length} selected):
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 100, overflowY: 'auto' }}>
              {sectionOptions.map((sec) => {
                const checked = pickedSectionIds.includes(sec.id);
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => onToggleSection(sec.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 9px',
                      borderRadius: radius.sm,
                      borderWidth: 1,
                      borderStyle: 'solid',
                      borderColor: checked ? brand.primary : tokens.borderSubtle,
                      backgroundColor: checked ? tokens.primaryLight : tokens.bgSurface,
                      color: checked ? brand.primary : tokens.textSecondary,
                      fontSize: fonts.size.xs,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {checked ? <CheckSquare size={12} /> : <Square size={12} />}
                    <span>{sec.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {showTeacherPicker && (
          <div>
            <div style={{ fontSize: fonts.size.xs, fontWeight: 800, color: tokens.textSecondary, marginBottom: 6 }}>
              Select Teachers ({pickedTeacherIds.length} selected):
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 100, overflowY: 'auto' }}>
              {teacherOptions.map((t) => {
                const checked = pickedTeacherIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onToggleTeacher(t.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '4px 9px',
                      borderRadius: radius.sm,
                      borderWidth: 1,
                      borderStyle: 'solid',
                      borderColor: checked ? brand.primary : tokens.borderSubtle,
                      backgroundColor: checked ? tokens.primaryLight : tokens.bgSurface,
                      color: checked ? brand.primary : tokens.textSecondary,
                      fontSize: fonts.size.xs,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {checked ? <CheckSquare size={12} /> : <Square size={12} />}
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. Export & Print Action Toolbar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={onOpenPageSetup}
            icon={<SlidersHorizontal size={14} />}
          >
            Page Setup ({(PAPER_SIZES[pageConfig.paperSize]?.name || 'A4').split(' ')[0]} &bull;{' '}
            {pageConfig.orientation === 'landscape' ? 'Landscape' : 'Portrait'})
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="button"
            disabled={actionsDisabled}
            loading={exporting === 'PRINT'}
            onClick={onPrint}
            icon={<Printer size={14} />}
          >
            Print
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={actionsDisabled}
            loading={exporting === 'PDF'}
            onClick={onExportPdf}
            icon={<FileText size={14} />}
          >
            Save PDF
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={actionsDisabled}
            loading={exporting === 'EXCEL'}
            onClick={onExportExcel}
            icon={<FileSpreadsheet size={14} />}
          >
            Excel (.xls)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={actionsDisabled}
            loading={exporting === 'WORD'}
            onClick={onExportWord}
            icon={<FileText size={14} />}
          >
            Word (.doc)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={actionsDisabled}
            loading={exporting === 'CSV'}
            onClick={onExportCsv}
            icon={<Download size={14} />}
          >
            CSV (.csv)
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={actionsDisabled}
            loading={exporting === 'JSON'}
            onClick={onExportJson}
            icon={<FileCode2 size={14} />}
          >
            JSON (.json)
          </Button>
        </div>

        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={loading}
          onClick={onRefreshPreview}
          icon={<RefreshCw size={13} />}
        >
          Refresh Preview
        </Button>
      </div>
    </>
  );
};
