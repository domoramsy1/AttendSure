// AttendSure Mobile - Gate Pass Shared Types, Constants & Helpers
// File: D:\AttendSure\mobile\src\components\gatepass\gatePassShared.ts

export const PASSES_CACHE_KEY = 'attendsure_cached_exit_passes_v5';
export const MAX_PROOF_BYTES = 2 * 1024 * 1024;
export const ALLOWED_PROOF_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);
export const ALLOWED_PROOF_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export interface ExitPassItem {
  id: number;
  pass_number: string;
  pass_scope: 'STUDENT' | 'TEACHER';
  student?: number | null;
  teacher?: number | null;
  person_name: string;
  section_name?: string;
  pass_type?: string;
  destination: string;
  reason: string;
  attachment?: string | null;
  attachment_url?: string | null;
  issued_by?: number | null;
  issued_by_name?: string;
  is_approved?: boolean;
  approved_by?: number | null;
  approved_by_name?: string;
  approved_at?: string | null;
  issued_at: string;
  valid_until: string;
  returned_at?: string | null;
  is_cancelled?: boolean;
  pass_status: 'PENDING_APPROVAL' | 'ACTIVE' | 'RETURNED' | 'OVERDUE' | 'CANCELLED';
}

export interface StudentChoice {
  id: number;
  lrn: string;
  full_name: string;
  section_name?: string;
}

export interface TeacherChoice {
  id: number;
  employee_id: string;
  full_name: string;
  department?: string;
}

export interface PendingProofSelection {
  kind: 'image' | 'pdf';
  name: string;
  mimeType: string;
  sizeBytes?: number;
  dataUrl?: string;
  nativeUri?: string;
  webFile?: File;
}

export interface GatePassFormState {
  student_id: string;
  teacher_id: string;
  pass_type: string;
  destination: string;
  reason: string;
  duration_hours: string;
}

export const STUDENT_PASS_TYPES = [
  'Written Excuse Letter',
  'Clinic / Medical Clearance',
  'Early Dismissal',
  'Official Activity',
  'Emergency Leave',
] as const;

export const TEACHER_PASS_TYPES = [
  'Official Travel Order',
  'Division Seminar',
  'Official Errand',
  'DepEd Meeting',
] as const;

export const STATUS_FILTER_OPTIONS = [
  { key: 'PENDING_APPROVAL', label: 'Pending Approval' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'OVERDUE', label: 'Overdue' },
  { key: 'RETURNED', label: 'Returned' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'ALL', label: 'All' },
] as const;

export const formatPassStatusLabel = (st: ExitPassItem['pass_status']): string => {
  if (st === 'PENDING_APPROVAL') return 'PENDING APPROVAL';
  return st;
};

export const isPdfReference = (urlOrName?: string | null, mimeType?: string | null): boolean => {
  const mime = String(mimeType || '').trim().toLowerCase();
  if (mime === 'application/pdf') return true;
  const raw = String(urlOrName || '').trim().toLowerCase();
  if (!raw) return false;
  if (raw.startsWith('data:application/pdf')) return true;
  return raw.split('?')[0].split('#')[0].endsWith('.pdf');
};

export const extractFilenameFromUrl = (raw?: string | null): string => {
  if (!raw) return 'Attached Document';
  if (raw.startsWith('data:')) {
    return raw.startsWith('data:application/pdf') ? 'excuse_letter.pdf' : 'proof_image.jpg';
  }
  const clean = raw.split('?')[0].split('#')[0];
  const seg = clean.substring(clean.lastIndexOf('/') + 1);
  try {
    return decodeURIComponent(seg || 'Attached Document');
  } catch {
    return seg || 'Attached Document';
  }
};

export const formatFileSize = (bytes?: number): string => {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

export const estimateBase64Bytes = (rawBase64: string): number => {
  const clean = rawBase64.replace(/\s+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
};

export const getLowerExtension = (nameOrUri?: string | null): string => {
  const clean = String(nameOrUri || '').trim().toLowerCase().split('?')[0].split('#')[0];
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
};

export const readFileAsDataUrlWeb = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected file.'));
      }
    };
    reader.readAsDataURL(file);
  });
