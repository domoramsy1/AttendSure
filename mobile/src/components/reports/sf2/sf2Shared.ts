// AttendSure Mobile - SF2 Shared Types, Column Geometry & Tally Helpers
// File: D:\AttendSure\mobile\src\components\reports\sf2\sf2Shared.ts

export interface SchoolDay {
  dateNumber: number;
  dayOfWeek: 'M' | 'T' | 'W' | 'TH' | 'F';
  fullDate?: string;
  isFuture?: boolean;
}

export interface SF2Learner {
  id: number;
  lrn: string;
  name: string;
  sex: 'M' | 'F';
  attendance: { [dayNumber: number]: string | number };
  total_absent: number;
  total_tardy: number;
  remarks?: string;
}

export interface SF2ReportViewProps {
  data: any;
  learners?: any[];
  sectionId?: number | string;
  month?: string;
  year?: number;
}

export interface SF2TotalsSummary {
  maleAbsent: number;
  maleTardy: number;
  femaleAbsent: number;
  femaleTardy: number;
  combinedAbsent: number;
  combinedTardy: number;
}

export interface SF2DailyTotals {
  males: number[];
  females: number[];
  combined: number[];
}

// Single source of truth for SF2 table widths (header & data rows align cleanly)
export const SF2_COL_NUM = 26;
export const SF2_COL_NAME = 175;
export const SF2_DAY_COUNT = 25;
export const SF2_DAY_CELL_WIDTH = 21;
export const SF2_DAYS_TOTAL_WIDTH = SF2_DAY_COUNT * SF2_DAY_CELL_WIDTH; // 525
export const SF2_COL_ABSENT = 35;
export const SF2_COL_TARDY = 35;
export const SF2_COL_MONTH_TOTAL = SF2_COL_ABSENT + SF2_COL_TARDY; // 70
export const SF2_COL_REMARKS = 155;
export const SF2_TALLY_LABEL_WIDTH = SF2_COL_NUM + SF2_COL_NAME; // 201
export const SF2_TABLE_INNER_WIDTH =
  SF2_COL_NUM + SF2_COL_NAME + SF2_DAYS_TOTAL_WIDTH + SF2_COL_MONTH_TOTAL + SF2_COL_REMARKS; // 951
export const SF2_TABLE_WIDTH = SF2_TABLE_INNER_WIDTH + 2; // 953 (includes 1px left/right border)
export const SF2_CANVAS_WIDTH = SF2_TABLE_WIDTH + 12; // 965 (includes 6px horizontal padding)

export const formatEnrolmentPct = (val: unknown): string =>
  val === null || val === undefined || val === '' || Number.isNaN(Number(val))
    ? 'N/A'
    : `${Number(val).toFixed(1)}%`;

export const isAttendedValue = (value: unknown): boolean => {
  const raw = String(value ?? '').toLowerCase().trim();
  return (
    raw === 'present' ||
    raw === 'p' ||
    raw === 'tardy' ||
    raw === 'late' ||
    raw === 't' ||
    raw === 'cutting' ||
    raw === 'cc' ||
    raw === 'c' ||
    raw === 'excused' ||
    raw === '0' ||
    raw === '2' ||
    raw === '3'
  );
};

export const buildStandardSchoolDays = (schoolDays: SchoolDay[]): SchoolDay[] => {
  const list: SchoolDay[] = [];
  const daysCycle: Array<'M' | 'T' | 'W' | 'TH' | 'F'> = ['M', 'T', 'W', 'TH', 'F'];
  for (let i = 0; i < SF2_DAY_COUNT; i++) {
    if (schoolDays[i]) {
      list.push(schoolDays[i]);
    } else {
      list.push({
        dateNumber: i + 1,
        dayOfWeek: daysCycle[i % 5],
      });
    }
  }
  return list;
};

export const computeSf2Totals = (
  males: SF2Learner[],
  females: SF2Learner[]
): SF2TotalsSummary => {
  const maleAbsent = males.reduce((acc, cur) => acc + (Number(cur.total_absent) || 0), 0);
  const maleTardy = males.reduce((acc, cur) => acc + (Number(cur.total_tardy) || 0), 0);
  const femaleAbsent = females.reduce((acc, cur) => acc + (Number(cur.total_absent) || 0), 0);
  const femaleTardy = females.reduce((acc, cur) => acc + (Number(cur.total_tardy) || 0), 0);

  return {
    maleAbsent,
    maleTardy,
    femaleAbsent,
    femaleTardy,
    combinedAbsent: maleAbsent + femaleAbsent,
    combinedTardy: maleTardy + femaleTardy,
  };
};

export const computeSf2DailyTotals = (
  standardSchoolDays: SchoolDay[],
  realDayCount: number,
  males: SF2Learner[],
  females: SF2Learner[]
): SF2DailyTotals => {
  const malesCount: number[] = new Array(SF2_DAY_COUNT).fill(0);
  const femalesCount: number[] = new Array(SF2_DAY_COUNT).fill(0);
  const combinedCount: number[] = new Array(SF2_DAY_COUNT).fill(0);

  standardSchoolDays.forEach((day, idx) => {
    if (idx >= SF2_DAY_COUNT || idx >= realDayCount || day.isFuture) return;
    let mPresent = 0;
    let fPresent = 0;

    males.forEach((m) => {
      if (isAttendedValue(m.attendance?.[day.dateNumber])) {
        mPresent++;
      }
    });

    females.forEach((f) => {
      if (isAttendedValue(f.attendance?.[day.dateNumber])) {
        fPresent++;
      }
    });

    malesCount[idx] = mPresent;
    femalesCount[idx] = fPresent;
    combinedCount[idx] = mPresent + fPresent;
  });

  return { males: malesCount, females: femalesCount, combined: combinedCount };
};
