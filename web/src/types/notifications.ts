// AttendSure Web - Notification Types
// File: D:\AttendSure\web\src\types\notifications.ts

import type { NavItemKey } from '../components/layout/Sidebar';

export type NotificationKind = 'APPROVAL' | 'ALERT' | 'UPDATE' | 'NOTICE';
export type NotificationSeverity = 'danger' | 'warning' | 'success' | 'info';

export interface NotificationItem {
  id: string;
  category: string;
  tab_key: NavItemKey;
  mobile_tab_key: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  message: string;
  created_at: string;
  time_label: string;
  count: number;
  is_seen: boolean;
}

export interface NotificationsResponse {
  ok: boolean;
  generated_at: string;
  total_unread: number;
  badges: Partial<Record<NavItemKey, number>>;
  category_labels?: Record<string, string>;
  items: NotificationItem[];
}

export function notifyNotificationsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('attendsure:notifications-updated'));
  }
}
