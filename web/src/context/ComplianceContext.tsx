// AttendSure Web - School Terminology & Compliance Context (Pure Simple English)
// File: D:\AttendSure\web\src\context\ComplianceContext.tsx

/**
 * AttendSure - School Terminology Context (Pure Simple English Only)
 * File: web/src/context/ComplianceContext.tsx
 */

import React, { createContext, useContext, useMemo, useCallback, useEffect } from 'react';

export type ComplianceMode = 'DEPED_PH';

const ENGLISH_LABELS: Record<string, string> = {
  nav_dashboard: 'Dashboard',
  nav_impact: 'SARDO & Safety',
  nav_calendar: 'School Calendar',
  nav_scanner: 'QR Scanner',
  nav_my_classes: 'My Classes',
  nav_advisory: 'Advisory',
  nav_students: 'Students',
  nav_academic_records: 'Academic Records',
  nav_student_att_history: 'Student Attendance',
  nav_my_att_history: 'My Attendance',
  nav_teachers: 'Teachers',
  nav_schedules: 'Academic Setup',
  nav_gate_passes: 'Exit & Travel Passes',
  nav_dtr_deped: 'DTR',
  nav_my_dtr: 'My DTR',
  nav_geofence: 'Geofence & Loafing',
  nav_reports_deped: 'DepEd Reports',
  nav_users: 'User Accounts',
  nav_settings: 'System Settings',
  group_overview: 'OVERVIEW',
  group_classroom: 'CLASSROOM',
  group_monitoring: 'GEOFENCING & PASSES',
  group_admin: 'ADMINISTRATION',
  sign_in: 'Sign In',
  hero_badge: 'SCHOOL ATTENDANCE & CAMPUS GEOFENCING',
  hero_title: 'Every Teacher On Duty. Every Student Accounted For.',
  hero_subtitle:
    'Simple, pure-software school attendance and campus monitoring using built-in classroom cameras, campus GPS boundaries, phone lock check-ins, and ready-to-print DepEd SF1, SF2, SF4, and CSC Form 48 reports.',
};

interface ComplianceContextValue {
  complianceMode: ComplianceMode;
  isGlobalMode: boolean;
  t: (key: string, fallback?: string) => string;
  term: (altLabel: string, depedLabel: string) => string;
}

const ComplianceContext = createContext<ComplianceContextValue | undefined>(undefined);

export const ComplianceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const complianceMode: ComplianceMode = 'DEPED_PH';

  useEffect(() => {
    try {
      localStorage.removeItem('attendsure_locale');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const t = useCallback((key: string, fallback?: string): string => {
    return ENGLISH_LABELS[key] || fallback || key;
  }, []);

  const term = useCallback((_altLabel: string, depedLabel: string): string => {
    return depedLabel;
  }, []);

  const value = useMemo<ComplianceContextValue>(
    () => ({
      complianceMode,
      isGlobalMode: false,
      t,
      term,
    }),
    [t, term]
  );

  return <ComplianceContext.Provider value={value}>{children}</ComplianceContext.Provider>;
};

export const useCompliance = (): ComplianceContextValue => {
  const ctx = useContext(ComplianceContext);
  if (!ctx) {
    throw new Error('useCompliance must be used within a ComplianceProvider');
  }
  return ctx;
};

export default ComplianceContext;
