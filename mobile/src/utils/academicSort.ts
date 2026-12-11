// AttendSure Mobile - Shared Academic Sorting & Grouping Utilities
// File: D:\AttendSure\mobile\src\utils\academicSort.ts

export interface MobileSchoolYear {
  id: number;
  name: string;
  label?: string;
  start_date?: string;
  end_date?: string;
  is_active?: boolean;
}

export interface MobileGradeLevel {
  id: number;
  level_number?: number;
  code?: string;
  name: string;
  stage?: string;
  stage_label?: string;
}

export interface MobileSection {
  id: number;
  name: string;
  code?: string;
  grade_level_id?: number | null;
  grade_level_number?: number;
  grade_level_name?: string;
  school_year_id?: number | null;
  school_year_name?: string;
  school_year_label?: string;
  display_label?: string;
  adviser_name?: string;
}

const naturalChunkCompare = (a: string, b: string): number => {
  const aParts = String(a || '').trim().toLowerCase().split(/(\d+)/);
  const bParts = String(b || '').trim().toLowerCase().split(/(\d+)/);
  const maxLen = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < maxLen; i += 1) {
    const ap = aParts[i] ?? '';
    const bp = bParts[i] ?? '';
    if (ap === bp) continue;
    const aNum = /^\d+$/.test(ap) ? Number(ap) : null;
    const bNum = /^\d+$/.test(bp) ? Number(bp) : null;
    if (aNum !== null && bNum !== null) {
      return aNum - bNum;
    }
    return ap < bp ? -1 : 1;
  }
  return 0;
};

export const extractGradeNumber = (item: MobileGradeLevel | MobileSection | string | null | undefined): number => {
  if (!item) return 999;
  if (typeof item === 'string') {
    const m = /(\d+)/.exec(item);
    return m ? Number(m[1]) : 999;
  }
  const rec = item as unknown as Record<string, unknown>;
  for (const key of ['level_number', 'grade_level_number']) {
    const val = rec[key];
    if (val !== undefined && val !== null && !Number.isNaN(Number(val))) {
      return Number(val);
    }
  }
  const label = String(rec.grade_level_name || rec.name || rec.code || '');
  const m = /(\d+)/.exec(label);
  return m ? Number(m[1]) : 999;
};

export const extractSchoolYearStart = (sy: MobileSchoolYear | string | null | undefined): number => {
  if (!sy) return 0;
  const text = typeof sy === 'string' ? sy : sy.start_date || sy.name || '';
  const m = /(19\d{2}|20\d{2})/.exec(text);
  return m ? Number(m[1]) : 0;
};

export const sortSchoolYears = <T extends MobileSchoolYear>(items: ReadonlyArray<T>, newestFirst = true): T[] => {
  return [...items].sort((a, b) => {
    const diff = extractSchoolYearStart(a) - extractSchoolYearStart(b);
    if (diff !== 0) return newestFirst ? -diff : diff;
    const cmp = naturalChunkCompare(a.name, b.name);
    return newestFirst ? -cmp : cmp;
  });
};

export const sortGradeLevels = <T extends MobileGradeLevel>(items: ReadonlyArray<T>): T[] => {
  return [...items].sort((a, b) => {
    const diff = extractGradeNumber(a) - extractGradeNumber(b);
    if (diff !== 0) return diff;
    return naturalChunkCompare(a.name, b.name);
  });
};

export const sortSections = <T extends MobileSection>(items: ReadonlyArray<T>): T[] => {
  return [...items].sort((a, b) => {
    const gDiff = extractGradeNumber(a) - extractGradeNumber(b);
    if (gDiff !== 0) return gDiff;
    return naturalChunkCompare(a.name, b.name);
  });
};
