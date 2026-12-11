// AttendSure Mobile - Geofence Shared Types & Geometry Helpers
// File: D:\AttendSure\mobile\src\components\geofence\geofenceShared.ts

export interface LoafingAlertRow {
  id: number;
  teacher_id?: number | null;
  incident_type: string;
  status: string;
  person_name?: string;
  detected_at: string;
  detected_time?: string;
  remarks?: string;
}

export interface BoundaryFormState {
  campus_name: string;
  latitude: string;
  longitude: string;
  radius_meters: string;
  duty_start_time: string;
  duty_end_time: string;
  loafing_grace_minutes: string;
}

export interface StatusMeta {
  label: string;
  color: string;
  bg: string;
}

export function bearingRadians(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r1 = (lat1 * Math.PI) / 180.0;
  const r2 = (lat2 * Math.PI) / 180.0;
  const dLon = ((lon2 - lon1) * Math.PI) / 180.0;
  const y = Math.sin(dLon) * Math.cos(r2);
  const x = Math.cos(r1) * Math.sin(r2) - Math.sin(r1) * Math.cos(r2) * Math.cos(dLon);
  return Math.atan2(y, x);
}

export function formatDistanceLabel(meters: number | null): string {
  if (meters === null) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}
