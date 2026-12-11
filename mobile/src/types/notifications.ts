// AttendSure Mobile - Notification Types & Category Mapping
// File: D:\AttendSure\mobile\src\types\notifications.ts

export type MobileNotificationKind = 'APPROVAL' | 'ALERT' | 'UPDATE' | 'NOTICE';
export type MobileNotificationSeverity = 'danger' | 'warning' | 'success' | 'info';

export interface MobileNotificationItem {
  id: string;
  category: string;
  tab_key: string;
  mobile_tab_key: string;
  kind: MobileNotificationKind;
  severity: MobileNotificationSeverity;
  title: string;
  message: string;
  created_at: string;
  time_label: string;
  count: number;
  is_seen: boolean;
}

export interface MobileNotificationsResponse {
  ok: boolean;
  generated_at: string;
  total_unread: number;
  badges: Record<string, number>;
  category_labels?: Record<string, string>;
  items: MobileNotificationItem[];
}

export const SERVER_CATEGORY_TO_MOBILE_TAB: Record<string, string> = {
  dtr: 'dtr',
  'gate-passes': 'gate_pass',
  geofence: 'geofence',
  'advisory-monitor': 'class_list',
  impact: 'sardo_safety',
  users: 'users',
  dashboard: 'calendar',
};

export const MOBILE_TAB_TO_SERVER_CATEGORY: Record<string, string> = {
  dtr: 'dtr',
  gate_pass: 'gate-passes',
  geofence: 'geofence',
  class_list: 'advisory-monitor',
  sardo_safety: 'impact',
  users: 'users',
  calendar: 'dashboard',
};

export const formatMobileBadgeCount = (count?: number): string => {
  if (!count || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
};
