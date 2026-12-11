// AttendSure Web - Shared Academic Sorting & Grouping Utilities
// File: D:\AttendSure\web\src\utils\academicSort.ts

/**
 * Shared natural sorting & grouping rules matching backend/common/sorting.py:
 * 1. Grade Levels: numeric order (Grade 7 -> Grade 12), grouped JHS (7-10) & SHS (11-12).
 * 2. Sections: grouped by Grade Level (7-12), sorted A-Z with natural numeric tie-breaking.
 * 3. School Years: newest-first in dropdowns, or chronological oldest-first for history.
 * 4. Students: A-Z by Last Name, First Name, Middle Name (or DepEd Male A-Z then Female A-Z).
 */

export interface SortableSchoolYear {
  id: number | string;
  name: string;
  label?: string;
  start_date?: string;
  end_date?: string;
  is_active?: boolean;
}

export interface SortableGradeLevel {
  id: number;
  level_number?: number;
  level_order?: number;
  code?: string;
  name: string;
  stage?: string;
  stage_label?: string;
}

export interface SortableSection {
  id: number;
  name: string;
  code?: string;
  display_label?: string;
  grade_level?: number | { id: number; name: string; level_number?: number };
  grade_level_id?: number | null;
  grade_level_number?: number;
  grade_level_name?: string;
  school_year_id?: number | null;
  school_year_name?: string;
  school_year_label?: string;
  adviser_id?: number | null;
  adviser_name?: string;
  is_active?: boolean;
}

export interface GradeStageGroup {
  stage: string;
  label: string;
  grades: SortableGradeLevel[];
}

export interface SectionGradeGroup<T extends SortableSection = SortableSection> {
  grade_level_id: number | null;
  level_number: number;
  grade_level_name: string;
  stage: string;
  stage_label: string;
  sections: T[];
}

export interface SortableStudent {
  last_name?: string;
  first_name?: string;
  middle_name?: string;
  full_name?: string;
  lrn?: string;
  sex?: string;
  gender?: string;
}

const naturalCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export const naturalCompare = (a: string | null | undefined, b: string | null | undefined): number =>
  naturalCollator.compare(String(a || '').trim(), String(b || '').trim());

export const extractGradeNumber = (
  input: SortableGradeLevel | SortableSection | string | number | null | undefined
): number => {
  if (input === null || input === undefined) return 999;
  if (typeof input === 'number') return Number.isFinite(input) ? input : 999;
  if (typeof input === 'string') {
    const match = /(\d+)/.exec(input);
    return match ? Number(match[1]) : 999;
  }
  const obj = input as unknown as Record<string, unknown>;
  for (const key of ['level_number', 'level_order', 'grade_level_number']) {
    const val = obj[key];
    if (val !== undefined && val !== null && String(val).trim() !== '' && !Number.isNaN(Number(val))) {
      return Number(val);
    }
  }
  if (obj.grade_level && typeof obj.grade_level === 'object') {
    return extractGradeNumber(obj.grade_level as SortableGradeLevel);
  }
  const label = String(obj.grade_level_name || obj.name || obj.code || '');
  const match = /(\d+)/.exec(label);
  return match ? Number(match[1]) : 999;
};

export const getEducationStage = (gradeNumber: number): { stage: string; label: string } => {
  if (gradeNumber >= 7 && gradeNumber <= 10) {
    return { stage: 'JHS', label: 'Junior High School (Grades 7–10)' };
  }
  if (gradeNumber >= 11 && gradeNumber <= 12) {
    return { stage: 'SHS', label: 'Senior High School (Grades 11–12)' };
  }
  return { stage: 'OTHER', label: 'Other Grade Levels' };
};

export const formatSchoolYearLabel = (name?: string | null): string => {
  const clean = String(name || '').trim();
  if (!clean) return '';
  const stripped = clean.toUpperCase().startsWith('SY ') ? clean.slice(3).trim() : clean;
  return `SY ${stripped.replace(/-/g, '–')}`;
};

export const extractSchoolYearStart = (sy?: SortableSchoolYear | string | null): number => {
  if (!sy) return 0;
  if (typeof sy === 'string') {
    const m = /(19\d{2}|20\d{2})/.exec(sy);
    return m ? Number(m[1]) : 0;
  }
  if (sy.start_date) {
    const m = /(19\d{2}|20\d{2})/.exec(sy.start_date);
    if (m) return Number(m[1]);
  }
  const m = /(19\d{2}|20\d{2})/.exec(sy.name || '');
  return m ? Number(m[1]) : 0;
};

export const sortSchoolYears = <T extends SortableSchoolYear>(
  schoolYears: ReadonlyArray<T>,
  newestFirst = true
): T[] => {
  return [...schoolYears].sort((a, b) => {
    const diff = extractSchoolYearStart(a) - extractSchoolYearStart(b);
    if (diff !== 0) return newestFirst ? -diff : diff;
    const cmp = naturalCompare(a.name, b.name);
    return newestFirst ? -cmp : cmp;
  });
};

export const sortGradeLevels = <T extends SortableGradeLevel>(grades: ReadonlyArray<T>): T[] => {
  return [...grades].sort((a, b) => {
    const numDiff = extractGradeNumber(a) - extractGradeNumber(b);
    if (numDiff !== 0) return numDiff;
    return naturalCompare(a.name, b.name);
  });
};

export const groupGradesByStage = <T extends SortableGradeLevel>(
  grades: ReadonlyArray<T>
): GradeStageGroup[] => {
  const ordered = sortGradeLevels(grades);
  const map = new Map<string, GradeStageGroup>();
  for (const g of ordered) {
    const { stage, label } = getEducationStage(extractGradeNumber(g));
    if (!map.has(stage)) {
      map.set(stage, { stage, label, grades: [] });
    }
    map.get(stage)!.grades.push(g);
  }
  const priority: Record<string, number> = { JHS: 0, SHS: 1, OTHER: 2 };
  return Array.from(map.values()).sort(
    (a, b) => (priority[a.stage] ?? 9) - (priority[b.stage] ?? 9)
  );
};

export const getSectionGradeId = (sec: SortableSection): number | null => {
  if (sec.grade_level_id !== undefined && sec.grade_level_id !== null) {
    return Number(sec.grade_level_id);
  }
  if (typeof sec.grade_level === 'number') return sec.grade_level;
  if (sec.grade_level && typeof sec.grade_level === 'object') return Number(sec.grade_level.id);
  return null;
};

export const sortSections = <T extends SortableSection>(sections: ReadonlyArray<T>): T[] => {
  return [...sections].sort((a, b) => {
    const gDiff = extractGradeNumber(a) - extractGradeNumber(b);
    if (gDiff !== 0) return gDiff;
    const nameDiff = naturalCompare(a.name, b.name);
    if (nameDiff !== 0) return nameDiff;
    return extractSchoolYearStart(b.school_year_name) - extractSchoolYearStart(a.school_year_name);
  });
};

export const groupSectionsByGrade = <T extends SortableSection>(
  sections: ReadonlyArray<T>
): SectionGradeGroup<T>[] => {
  const ordered = sortSections(sections);
  const groups = new Map<string, SectionGradeGroup<T>>();

  for (const sec of ordered) {
    const num = extractGradeNumber(sec);
    const gradeId = getSectionGradeId(sec);
    const gradeName =
      sec.grade_level_name ||
      (typeof sec.grade_level === 'object' && sec.grade_level?.name) ||
      (num < 999 ? `Grade ${num}` : 'Unassigned Grade');
    const { stage, label } = getEducationStage(num);
    const key = `${num}::${gradeId ?? 'none'}::${gradeName}`;
    if (!groups.has(key)) {
      groups.set(key, {
        grade_level_id: gradeId,
        level_number: num,
        grade_level_name: gradeName,
        stage,
        stage_label: label,
        sections: [],
      });
    }
    groups.get(key)!.sections.push(sec);
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (a.level_number !== b.level_number) return a.level_number - b.level_number;
    return naturalCompare(a.grade_level_name, b.grade_level_name);
  });
};

export const sortStudents = <T extends SortableStudent>(
  students: ReadonlyArray<T>,
  groupBySex = false
): T[] => {
  const sexRank = (s: SortableStudent): number => {
    const raw = String(s.sex || s.gender || '').trim().toLowerCase();
    return raw.startsWith('f') ? 1 : 0;
  };
  return [...students].sort((a, b) => {
    if (groupBySex) {
      const sDiff = sexRank(a) - sexRank(b);
      if (sDiff !== 0) return sDiff;
    }
    const lastCmp = naturalCompare(a.last_name || a.full_name, b.last_name || b.full_name);
    if (lastCmp !== 0) return lastCmp;
    const firstCmp = naturalCompare(a.first_name, b.first_name);
    if (firstCmp !== 0) return firstCmp;
    const midCmp = naturalCompare(a.middle_name, b.middle_name);
    if (midCmp !== 0) return midCmp;
    return naturalCompare(a.lrn, b.lrn);
  });
};
