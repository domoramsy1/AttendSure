// AttendSure Web & Desktop - About Metadata & Version Highlights
// File: D:\AttendSure\web\src\components\help\aboutContent.ts

export const OFFICIAL_SYSTEM_TITLE =
  'AttendSure: Geofencing System for Attendance and Loafing Monitoring';
export const OFFICIAL_SYSTEM_SHORT_NAME = 'AttendSure';
export const OFFICIAL_SYSTEM_SUBTITLE =
  'Geofencing System for Attendance and Loafing Monitoring';

export function getWebAppVersion(): string {
  if (typeof window !== 'undefined' && window.attendSureDesktop?.appVersion) {
    return window.attendSureDesktop.appVersion;
  }
  if (typeof __ATTENDSURE_APP_VERSION__ === 'string' && __ATTENDSURE_APP_VERSION__.trim()) {
    return __ATTENDSURE_APP_VERSION__.trim();
  }
  return '1.0.1';
}

export function getWebPlatformCode(): 'DESKTOP' | 'WEB' {
  if (typeof window !== 'undefined' && window.attendSureDesktop?.isDesktopApp) {
    return 'DESKTOP';
  }
  return 'WEB';
}

export function getWebPlatformLabel(): string {
  if (typeof window !== 'undefined' && window.attendSureDesktop?.isDesktopApp) {
    const os = window.attendSureDesktop.platform || 'Desktop';
    const prettyOs =
      os === 'win32'
        ? 'Windows'
        : os === 'darwin'
          ? 'macOS'
          : os === 'linux'
            ? 'Linux'
            : os;
    return `Desktop App (${prettyOs})`;
  }
  return 'Web Portal (PWA)';
}

export const ABOUT_CORE_CAPABILITIES = [
  {
    title: 'Pure-Software Classroom QR Attendance',
    detail:
      'Built-in laptop webcams and teacher phone cameras scan signed student QR IDs with offline queue saving and automatic sync.',
  },
  {
    title: 'Teacher Phone Lock & Campus GPS Boundary',
    detail:
      'Teachers check in on their own bound phone with on-device screen lock and campus boundary checks—no raw face photos stored on the server.',
  },
  {
    title: 'Official DepEd & CSC School Forms',
    detail:
      'Live-database DepEd SF1, SF2, SF4, SARDO early-warning monitoring, and CSC Form 48 Daily Time Records with clean PDF, Excel, Word, CSV, and JSON exports.',
  },
  {
    title: 'Data Privacy & Role-Based Security',
    detail:
      'Aligned with Republic Act No. 10173 (Data Privacy Act of 2012) with strict 5-role school staff access control, signed media URLs, and full audit logs.',
  },
] as const;

export const WHATS_NEW_ITEMS = [
  'Added About AttendSure and Send Feedback with direct Admin & Principal review replies.',
  'Added instant offline sound feedback and full local caching of school logos, photos, and assigned class lists.',
  'Optimized mobile campus GPS tracking to a battery-saving 2.5-minute interval with crash-safe offline stability.',
  'Enforced strict per-teacher, adviser, and department head class list access control across Web, Desktop, and Mobile.',
] as const;
