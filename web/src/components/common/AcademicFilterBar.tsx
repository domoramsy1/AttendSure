// AttendSure Web - Reusable Academic Filter Bar (Sorted Grades 7-12 & Grade-Grouped A-Z Sections)
// File: D:\AttendSure\web\src\components\common\AcademicFilterBar.tsx

import React, { useEffect, useMemo } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { getManilaParts, getServerNow } from '../../utils/timeFormat';
import {
  formatSchoolYearLabel,
  getSectionGradeId,
  groupGradesByStage,
  groupSectionsByGrade,
  sortSchoolYears,
  sortSections,
  type SortableGradeLevel,
  type SortableSchoolYear,
  type SortableSection,
} from '../../utils/academicSort';
import { Calendar, Filter, RotateCcw, Search } from 'lucide-react';

export interface AcademicFilterMetadata {
  is_school_leader?: boolean;
  can_view_students?: boolean;
  school_years: SortableSchoolYear[];
  grade_levels: SortableGradeLevel[];
  sections: SortableSection[];
}

export interface AcademicFilterBarProps {
  metadata: AcademicFilterMetadata | null;
  schoolYearId: string;
  onSchoolYearChange: (value: string) => void;
  gradeLevelId: string;
  onGradeLevelChange: (value: string) => void;
  sectionId: string;
  onSectionChange: (value: string) => void;
  showDateControls?: boolean;
  rangePreset?: string;
  onRangePresetChange?: (value: string) => void;
  startDate?: string;
  onStartDateChange?: (value: string) => void;
  endDate?: string;
  onEndDateChange?: (value: string) => void;
  selectedMonth?: string;
  onSelectedMonthChange?: (value: string) => void;
  selectedYear?: string;
  onSelectedYearChange?: (value: string) => void;
  selectedQuarter?: string;
  onSelectedQuarterChange?: (value: string) => void;
  showStatusFilter?: boolean;
  statusOptions?: Array<{ value: string; label: string }>;
  statusValue?: string;
  onStatusChange?: (value: string) => void;
  showSortToggle?: boolean;
  sortMode?: 'az' | 'deped_sex';
  onSortModeChange?: (value: 'az' | 'deped_sex') => void;
  showSearch?: boolean;
  searchQuery?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  onResetFilters?: () => void;
  rightSlot?: React.ReactNode;
}

const MONTH_OPTIONS = [
  { value: '1', label: 'January' },
  { value: '2', label: 'February' },
  { value: '3', label: 'March' },
  { value: '4', label: 'April' },
  { value: '5', label: 'May' },
  { value: '6', label: 'June' },
  { value: '7', label: 'July' },
  { value: '8', label: 'August' },
  { value: '9', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

export const AcademicFilterBar: React.FC<AcademicFilterBarProps> = ({
  metadata,
  schoolYearId,
  onSchoolYearChange,
  gradeLevelId,
  onGradeLevelChange,
  sectionId,
  onSectionChange,
  showDateControls = false,
  rangePreset = 'all_time',
  onRangePresetChange,
  startDate = '',
  onStartDateChange,
  endDate = '',
  onEndDateChange,
  selectedMonth,
  onSelectedMonthChange,
  selectedYear,
  onSelectedYearChange,
  selectedQuarter = '1',
  onSelectedQuarterChange,
  showStatusFilter = false,
  statusOptions = [],
  statusValue = 'ALL',
  onStatusChange,
  showSortToggle = false,
  sortMode = 'az',
  onSortModeChange,
  showSearch = true,
  searchQuery = '',
  onSearchChange,
  searchPlaceholder = 'Search student name or 12-digit LRN...',
  onResetFilters,
  rightSlot,
}) => {
  const { tokens, brand, fonts, ui } = useTheme();
  const manilaNow = useMemo(() => getManilaParts(getServerNow()), []);
  const effectiveSelectedMonth = selectedMonth || String(manilaNow.month);
  const effectiveSelectedYear = selectedYear || String(manilaNow.year);

  const orderedSchoolYears = useMemo(
    () => sortSchoolYears(metadata?.school_years || [], true),
    [metadata?.school_years]
  );

  const groupedGrades = useMemo(
    () => groupGradesByStage(metadata?.grade_levels || []),
    [metadata?.grade_levels]
  );

  // Filter sections by chosen School Year first
  const syScopedSections = useMemo(() => {
    const raw = metadata?.sections || [];
    if (!schoolYearId || schoolYearId === 'ALL') return sortSections(raw);
    return sortSections(
      raw.filter((sec) => String(sec.school_year_id ?? '') === String(schoolYearId))
    );
  }, [metadata?.sections, schoolYearId]);

  // Dynamically filter sections when a specific Grade Level is selected
  const gradeFilteredSections = useMemo(() => {
    if (!gradeLevelId || gradeLevelId === 'ALL') return syScopedSections;
    return sortSections(
      syScopedSections.filter((sec) => String(getSectionGradeId(sec) ?? '') === String(gradeLevelId))
    );
  }, [syScopedSections, gradeLevelId]);

  // Grouped A-Z sections by Grade Level when "All Grade Levels" is selected
  const groupedSections = useMemo(
    () => groupSectionsByGrade(syScopedSections),
    [syScopedSections]
  );

  // Auto-reset section if it does not belong to the newly selected Grade Level or School Year
  useEffect(() => {
    if (!sectionId || sectionId === 'ALL') return;
    const stillValid = gradeFilteredSections.some((sec) => String(sec.id) === String(sectionId));
    if (!stillValid && metadata) {
      onSectionChange('ALL');
    }
  }, [sectionId, gradeFilteredSections, metadata, onSectionChange]);

  const currentYear = manilaNow.year;
  const yearChoices = useMemo(
    () => Array.from({ length: 6 }, (_, i) => String(currentYear + 1 - i)),
    [currentYear]
  );

  const selectControlStyle: React.CSSProperties = {
    ...ui.input,
    width: 'auto',
    minWidth: 165,
    fontWeight: 600,
    cursor: 'pointer',
    fontSize: fonts.size.sm,
    padding: '7px 10px',
  };

  return (
    <div
      className="no-print"
      style={{
        ...ui.card,
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: 1 }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: fonts.size.xs,
              fontWeight: 800,
              color: tokens.textMuted,
              textTransform: 'uppercase',
              letterSpacing: '0.4px',
            }}
          >
            <Filter size={13} color={brand.primary} /> Filters
          </span>

          {/* 1. School Year (Newest First + All School Years) */}
          <select
            aria-label="Filter by School Year"
            value={schoolYearId}
            onChange={(e) => onSchoolYearChange(e.target.value)}
            style={selectControlStyle}
          >
            <option value="ALL">All School Years (Start to Present)</option>
            {orderedSchoolYears.map((sy) => (
              <option key={sy.id} value={String(sy.id)}>
                {sy.label || formatSchoolYearLabel(sy.name)}
                {sy.is_active ? ' (Active)' : ''}
              </option>
            ))}
          </select>

          {/* 2. Grade Level (Numeric Order 7-12, Grouped JHS & SHS) */}
          <select
            aria-label="Filter by Grade Level"
            value={gradeLevelId}
            onChange={(e) => {
              const nextGrade = e.target.value;
              onGradeLevelChange(nextGrade);
              if (nextGrade !== 'ALL' && sectionId !== 'ALL') {
                const match = syScopedSections.find((s) => String(s.id) === String(sectionId));
                if (!match || String(getSectionGradeId(match) ?? '') !== String(nextGrade)) {
                  onSectionChange('ALL');
                }
              }
            }}
            style={selectControlStyle}
          >
            <option value="ALL">All Grade Levels</option>
            {groupedGrades.map((grp) => (
              <optgroup key={grp.stage} label={grp.label}>
                {grp.grades.map((g) => (
                  <option key={g.id} value={String(g.id)}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          {/* 3. Section (Grouped by Grade A-Z when All Grades; Cascading A-Z when specific grade chosen) */}
          <select
            aria-label="Filter by Section"
            value={sectionId}
            onChange={(e) => onSectionChange(e.target.value)}
            style={{ ...selectControlStyle, minWidth: 195 }}
          >
            <option value="ALL">
              {gradeLevelId === 'ALL' ? 'All Sections (Grouped by Grade)' : 'All Sections in Selected Grade'}
            </option>
            {gradeLevelId === 'ALL'
              ? groupedSections.map((grp) => (
                  <optgroup key={`${grp.level_number}-${grp.grade_level_name}`} label={grp.grade_level_name}>
                    {grp.sections.map((sec) => (
                      <option key={sec.id} value={String(sec.id)}>
                        {sec.name}
                        {schoolYearId === 'ALL' && sec.school_year_label
                          ? ` (${sec.school_year_label})`
                          : ''}
                      </option>
                    ))}
                  </optgroup>
                ))
              : gradeFilteredSections.map((sec) => (
                  <option key={sec.id} value={String(sec.id)}>
                    {sec.name}
                    {schoolYearId === 'ALL' && sec.school_year_label
                      ? ` (${sec.school_year_label})`
                      : ''}
                  </option>
                ))}
          </select>

          {showStatusFilter && statusOptions.length > 0 && onStatusChange && (
            <select
              aria-label="Filter by Status"
              value={statusValue}
              onChange={(e) => onStatusChange(e.target.value)}
              style={{ ...selectControlStyle, minWidth: 140 }}
            >
              {statusOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {showSortToggle && onSortModeChange && (
            <select
              aria-label="Student Sort Order"
              value={sortMode}
              onChange={(e) => onSortModeChange(e.target.value as 'az' | 'deped_sex')}
              style={{ ...selectControlStyle, minWidth: 175 }}
            >
              <option value="az">Sort: A–Z (Last, First)</option>
              <option value="deped_sex">Sort: DepEd Male → Female (A–Z)</option>
            </select>
          )}

          {showSearch && onSearchChange && (
            <div style={{ position: 'relative', minWidth: 220, flex: '1 1 220px', maxWidth: 320 }}>
              <Search
                size={14}
                color={tokens.textMuted}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  pointerEvents: 'none',
                }}
              />
              <input
                type="text"
                maxLength={80}
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={searchPlaceholder}
                style={{ ...ui.input, paddingLeft: 32, paddingTop: 7, paddingBottom: 7, fontSize: fonts.size.sm }}
              />
            </div>
          )}

          {onResetFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              title="Reset all filters"
              style={{ ...ui.btnSecondary, padding: '7px 10px' }}
            >
              <RotateCcw size={13} />
              <span>Reset</span>
            </button>
          )}
        </div>

        {rightSlot && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>{rightSlot}</div>}
      </div>

      {/* Optional Date Range Controls Row */}
      {showDateControls && onRangePresetChange && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            paddingTop: 8,
            borderTopWidth: 1,
            borderTopStyle: 'solid',
            borderTopColor: tokens.borderSubtle,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: fonts.size.xs,
              fontWeight: 800,
              color: tokens.textMuted,
              textTransform: 'uppercase',
            }}
          >
            <Calendar size={13} color={brand.primary} /> Period
          </span>

          {[
            { id: 'all_time', label: 'All Time (Start – Today)' },
            { id: 'school_year', label: 'School Year' },
            { id: 'quarter', label: 'Quarter' },
            { id: 'month', label: 'Month' },
            { id: 'custom', label: 'Custom Range' },
          ].map((preset) => {
            const active = rangePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onRangePresetChange(preset.id)}
                style={{
                  ...ui.btnSecondary,
                  padding: '5px 10px',
                  fontSize: fonts.size.xs,
                  backgroundColor: active ? brand.buttonBg : tokens.bgSurfaceSubtle,
                  color: active ? tokens.onPrimary : tokens.textPrimary,
                  borderColor: active ? brand.buttonBg : tokens.borderStrong,
                }}
              >
                {preset.label}
              </button>
            );
          })}

          {rangePreset === 'quarter' && onSelectedQuarterChange && (
            <select
              aria-label="Select Quarter"
              value={selectedQuarter}
              onChange={(e) => onSelectedQuarterChange(e.target.value)}
              style={{ ...selectControlStyle, minWidth: 130 }}
            >
              <option value="1">1st Quarter (Jun–Aug)</option>
              <option value="2">2nd Quarter (Sep–Nov)</option>
              <option value="3">3rd Quarter (Dec–Feb)</option>
              <option value="4">4th Quarter (Mar–May)</option>
            </select>
          )}

          {rangePreset === 'month' && onSelectedMonthChange && onSelectedYearChange && (
            <>
              <select
                aria-label="Select Month"
                value={effectiveSelectedMonth}
                onChange={(e) => onSelectedMonthChange(e.target.value)}
                style={{ ...selectControlStyle, minWidth: 125 }}
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select Year"
                value={effectiveSelectedYear}
                onChange={(e) => onSelectedYearChange(e.target.value)}
                style={{ ...selectControlStyle, minWidth: 95 }}
              >
                {yearChoices.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </>
          )}

          {rangePreset === 'custom' && onStartDateChange && onEndDateChange && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <input
                type="date"
                aria-label="Start date"
                value={startDate}
                onChange={(e) => onStartDateChange(e.target.value)}
                style={{ ...ui.input, width: 145, padding: '6px 8px', fontSize: fonts.size.sm }}
              />
              <span style={{ fontSize: fonts.size.xs, color: tokens.textMuted, fontWeight: 700 }}>to</span>
              <input
                type="date"
                aria-label="End date"
                value={endDate}
                onChange={(e) => onEndDateChange(e.target.value)}
                style={{ ...ui.input, width: 145, padding: '6px 8px', fontSize: fonts.size.sm }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AcademicFilterBar;
