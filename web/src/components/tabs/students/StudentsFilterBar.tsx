// AttendSure Web - Students Filter & Action Bar
// File: D:\AttendSure\web\src\components\tabs\students\StudentsFilterBar.tsx

import React, { useMemo } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import { groupSectionsByGrade } from '../../../utils/academicSort';
import { ExportFormatMenu } from '../../ui/ExportFormatMenu';
import type { CanonicalExportFormat } from '../../../utils/downloadExport';
import { CreditCard, Plus, Printer, Search, Upload } from 'lucide-react';
import type { SectionItem } from './types';

interface StudentsFilterBarProps {
  sections: SectionItem[];
  selectedSectionFilter: string;
  onSectionFilterChange: (value: string) => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  selectedStudentCount: number;
  onClearSelection: () => void;
  totalCount: number;
  exportingFormat: string | null;
  canBulkImport: boolean;
  canAddStudent: boolean;
  onOpenPrintModal: () => void;
  onOpenBulkIds?: () => void;
  onExportFormat: (format: CanonicalExportFormat | 'print') => void;
  onOpenCsvImport: () => void;
  onOpenCreate: () => void;
}

export const StudentsFilterBar: React.FC<StudentsFilterBarProps> = ({
  sections,
  selectedSectionFilter,
  onSectionFilterChange,
  searchQuery,
  onSearchQueryChange,
  selectedStudentCount,
  onClearSelection,
  totalCount,
  exportingFormat,
  canBulkImport,
  canAddStudent,
  onOpenPrintModal,
  onOpenBulkIds,
  onExportFormat,
  onOpenCsvImport,
  onOpenCreate,
}) => {
  const { tokens, brand, ui } = useTheme();
  const groupedSections = useMemo(() => groupSectionsByGrade(sections), [sections]);

  return (
    <div
      style={{
        ...ui.card,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 12,
        padding: '12px 16px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <select
          aria-label="Filter by class section"
          value={selectedSectionFilter}
          onChange={(e) => onSectionFilterChange(e.target.value)}
          style={{ ...ui.input, width: 'auto', minWidth: 220, fontWeight: 700, cursor: 'pointer' }}
        >
          <option value="ALL">All Class Sections (Grouped by Grade)</option>
          {groupedSections.map((grp) => (
            <optgroup key={`${grp.level_number}-${grp.grade_level_name}`} label={grp.grade_level_name}>
              {grp.sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <div style={{ position: 'relative', width: 250 }}>
          <Search
            size={14}
            color={tokens.textMuted}
            style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            type="text"
            maxLength={60}
            placeholder="Search student name or LRN..."
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            style={{ ...ui.input, paddingLeft: 32 }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {selectedStudentCount > 0 && (
          <button
            type="button"
            onClick={onClearSelection}
            style={{
              ...ui.btnSecondary,
              backgroundColor: tokens.primaryLight,
              borderColor: brand.primary,
              color: brand.primary,
            }}
          >
            <span>{selectedStudentCount} Selected &times; Clear</span>
          </button>
        )}

        {onOpenBulkIds && (
          <button
            type="button"
            onClick={onOpenBulkIds}
            disabled={totalCount === 0}
            style={{ ...ui.btnSecondary, borderColor: brand.secondary, color: brand.secondary }}
          >
            <CreditCard size={14} color={brand.secondary} />
            <span>
              {selectedStudentCount > 0
                ? `Bulk Student IDs (${selectedStudentCount})`
                : 'Bulk Student IDs (1080p)'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenPrintModal}
          disabled={totalCount === 0}
          style={{ ...ui.btnSecondary, borderColor: brand.primary, color: brand.primary }}
        >
          <Printer size={14} color={brand.primary} />
          <span>
            {selectedStudentCount > 0
              ? `Print Class List & QR (${selectedStudentCount})`
              : 'Print / Export Class List & QR'}
          </span>
        </button>

        <ExportFormatMenu
          onExport={(fmt) => onExportFormat(fmt)}
          loadingFormat={exportingFormat}
          disabled={totalCount === 0}
          label={
            selectedStudentCount > 0
              ? `Export Selected (${selectedStudentCount})`
              : `Export (${totalCount.toLocaleString()})`
          }
        />

        {canBulkImport && (
          <button type="button" onClick={onOpenCsvImport} style={ui.btnSecondary}>
            <Upload size={14} color={brand.primary} />
            <span>Import CSV Class List</span>
          </button>
        )}

        {canAddStudent && (
          <button type="button" onClick={onOpenCreate} style={ui.btnPrimary}>
            <Plus size={15} />
            <span>Add Student</span>
          </button>
        )}
      </div>
    </div>
  );
};

export default StudentsFilterBar;
