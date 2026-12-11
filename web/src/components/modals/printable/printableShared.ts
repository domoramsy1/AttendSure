// AttendSure Web - Shared Types & Constants for Printable Export Modal
// File: D:\AttendSure\web\src\components\modals\printable\printableShared.ts

import { QR_COLORS } from '../../../theme/tokens';
import { DEFAULT_PAGE_SETUP, type PageSetupConfig } from '../../../types/pageSetup';

export const DEFAULT_PRINT_PACK_PAGE_SETUP: PageSetupConfig = {
  ...DEFAULT_PAGE_SETUP,
  layoutMode: 'pages',
  orientation: 'portrait',
  paperSize: 'a4',
  pageColor: QR_COLORS.background,
  marginPreset: 'compact',
  margins: { top: 0.35, right: 0.35, bottom: 0.35, left: 0.35 },
  headerRepeat: 'first_page_only',
};

export type PrintPackType =
  | 'CLASS_SCHEDULE'
  | 'CLASS_LIST'
  | 'QR_ID_CARDS'
  | 'TEACHER_DIRECTORY'
  | 'COMPLETE_TEACHER_PACKET';

export type PrintPackScope = 'ALL' | 'SELECTED';

export interface SelectableOption {
  id: number;
  label: string;
  sublabel?: string;
}

export interface PrintableExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  defaultPackType: PrintPackType;
  allowedPackTypes: PrintPackType[];
  initialScope?: PrintPackScope;
  preselectedSectionIds?: number[];
  preselectedPeriodIds?: number[];
  preselectedTeacherIds?: number[];
  preselectedStudentIds?: number[];
  sectionOptions?: SelectableOption[];
  teacherOptions?: SelectableOption[];
  isSchoolLeader?: boolean;
}

export interface SchoolMeta {
  school_id?: string;
  school_name?: string;
  region?: string;
  division?: string;
  district?: string;
  school_year?: string;
  principal_name?: string;
  principal_title?: string;
  school_head?: string;
  left_logo?: string | null;
  right_logo?: string | null;
  school_logo?: string | null;
}

export interface PeriodRow {
  id: number;
  schedule_code: string;
  section_id: number;
  section_label: string;
  subject_code: string;
  subject_title: string;
  teacher_name: string;
  employee_id: string;
  day_label: string;
  time_range: string;
  room_name: string;
  weekly_hours: number;
  school_year: string;
}

export interface TeacherScheduleBlock {
  teacher_id: number;
  teacher_name: string;
  employee_id: string;
  position: string;
  department: string;
  advisory_sections: string[];
  total_weekly_hours: number;
  periods: PeriodRow[];
}

export interface ClassListStudentRow {
  row_number: number;
  student_id: number;
  lrn: string;
  full_name: string;
  sex: string;
  birth_date: string;
  guardian_name: string;
  guardian_contact: string;
  qr_status: string;
  today_status: string;
}

export interface ClassListBlock {
  section_id: number;
  grade_level: string;
  section_name: string;
  section_label: string;
  school_year: string;
  room_name: string;
  adviser_name: string;
  male_count: number;
  female_count: number;
  total_count: number;
  males: ClassListStudentRow[];
  females: ClassListStudentRow[];
  students: ClassListStudentRow[];
}

export interface QrCardItem {
  student_id: number;
  lrn: string;
  full_name: string;
  sex: string;
  grade_section: string;
  adviser_name: string;
  school_name: string;
  school_year: string;
  qr_status: string;
  qr_payload: string;
  photo_url?: string | null;
}

export interface TeacherDirectoryRow {
  teacher_id: number;
  employee_id: string;
  full_name: string;
  role: string;
  position: string;
  department: string;
  teaching_status: string;
  advisory_label: string;
  scheduled_periods_count: number;
  weekly_hours: number;
  contact_number: string;
  email: string;
  phone_status: string;
}

export interface CompletePacketBlock extends TeacherScheduleBlock {
  class_lists: ClassListBlock[];
}

export interface PrintPackPayload {
  pack_type: PrintPackType;
  scope: PrintPackScope;
  generated_at: string;
  generated_by: string;
  school: SchoolMeta;
  summary?: Record<string, number>;
  periods?: PeriodRow[];
  teacher_schedules?: TeacherScheduleBlock[];
  class_lists?: ClassListBlock[];
  cards?: QrCardItem[];
  teachers?: TeacherDirectoryRow[];
  packets?: CompletePacketBlock[];
}

export const PACK_LABELS: Record<PrintPackType, string> = {
  CLASS_SCHEDULE: 'Class Schedule',
  CLASS_LIST: 'Class List',
  QR_ID_CARDS: 'Student QR ID Cards',
  TEACHER_DIRECTORY: 'Teacher Directory',
  COMPLETE_TEACHER_PACKET: 'Complete Teaching Packet',
};

export const EMPTY_IDS: number[] = [];
export const EMPTY_OPTIONS: SelectableOption[] = [];
