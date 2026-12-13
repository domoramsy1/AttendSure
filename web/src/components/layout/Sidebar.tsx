// AttendSure Web - Sidebar
// File: D:\AttendSure\web\src\components\layout\Sidebar.tsx

/**
 * AttendSure - Compact Collapsible Sidebar Navigation with Hover Prefetch
 * File: web/src/components/layout/Sidebar.tsx
 */

import React, { useEffect, useMemo, useState } from 'react';
import { resolveMediaUrl } from '../../api/client';
import { useTheme } from '../../context/ThemeContext';
import { useCompliance } from '../../context/ComplianceContext';
import { isSafeImageUrl, SEAL_COLORS } from '../../theme/tokens';
import { AttendSureLogo } from '../common/AttendSureLogo';
import { CachedImage } from '../common/CachedImage';
import { canViewTab } from '../../utils/permissions';
import type { UserSession } from '../../types/section';
import type { TabBadgeCounts } from './Header';
import {
  LayoutDashboard,
  Globe,
  Users,
  GraduationCap,
  Calendar,
  CalendarDays,
  FileSpreadsheet,
  Settings,
  Ticket,
  Clock,
  MapPin,
  UserCheck,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  QrCode,
  LayoutGrid,
  HelpCircle,
  Info,
  MessageSquarePlus,
  History,
  FileText,
  ClipboardList,
} from 'lucide-react';

export type NavItemKey =
  | 'dashboard'
  | 'impact'
  | 'calendar'
  | 'classroom-scanner'
  | 'my-classes'
  | 'advisory-monitor'
  | 'students'
  | 'academic-records'
  | 'student-attendance-history'
  | 'my-attendance-history'
  | 'teachers'
  | 'users'
  | 'gate-passes'
  | 'schedules'
  | 'dtr'
  | 'geofence'
  | 'reports'
  | 'settings';

interface SidebarProps {
  activeTab: NavItemKey;
  onSelectTab: (tab: NavItemKey) => void;
  onPrefetchTab?: (tab: NavItemKey) => void;
  session?: UserSession | null;
  userPhoto?: string | null;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  schoolName?: string;
  schoolId?: string;
  schoolLogo?: string | null;
  canTeach?: boolean;
  allowedTabs?: NavItemKey[];
  badgeCounts?: TabBadgeCounts;
  onOpenManual?: () => void;
  onOpenAbout?: () => void;
  onOpenFeedback?: () => void;
}

interface NavItem {
  key: NavItemKey;
  label: string;
  icon: React.ReactNode;
}

interface NavGroup {
  groupTitle: string;
  items: NavItem[];
}

const getSchoolAbbreviation = (name?: string): string => {
  if (!name || !name.trim()) return 'AS';
  const ignore = new Set(['of', 'the', 'and', 'in', 'at', 'for', 'to', 'ng', 'sa']);
  const words = name.trim().split(/\s+/).filter((w) => !ignore.has(w.toLowerCase()));
  return words.length === 1
    ? words[0].slice(0, 4).toUpperCase()
    : words
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 6);
};

const formatBadge = (count?: number): string => {
  if (!count || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
};

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onPrefetchTab,
  session,
  userPhoto,
  isCollapsed: controlledCollapsed,
  onToggleCollapse,
  schoolName = '',
  schoolId = '',
  schoolLogo,
  canTeach = false,
  allowedTabs,
  badgeCounts = {},
  onOpenManual,
  onOpenAbout,
  onOpenFeedback,
}) => {
  const { tokens, brand } = useTheme();
  const { t } = useCompliance();
  const [internalCollapsed, setInternalCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('attendsure_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const isCollapsed = controlledCollapsed !== undefined ? controlledCollapsed : internalCollapsed;
  const role = (session?.role || 'TEACHER').toUpperCase();
  const isTeacherOnly = role === 'TEACHER';

  const handleToggle = () => {
    const next = !isCollapsed;
    setInternalCollapsed(next);
    try {
      localStorage.setItem('attendsure_sidebar_collapsed', String(next));
    } catch {
      // Ignore storage quota errors
    }
    onToggleCollapse?.();
  };

  const schoolAbbr = useMemo(() => getSchoolAbbreviation(schoolName), [schoolName]);

  const allGroups: NavGroup[] = useMemo(
    () => [
      {
        groupTitle: t('group_overview', 'OVERVIEW'),
        items: [
          { key: 'dashboard', label: t('nav_dashboard', 'Dashboard'), icon: <LayoutDashboard size={17} /> },
          { key: 'impact', label: t('nav_impact', 'SARDO & Safety'), icon: <Globe size={17} /> },
          { key: 'calendar', label: t('nav_calendar', 'School Calendar'), icon: <Calendar size={17} /> },
        ],
      },
      {
        groupTitle: t('group_classroom', 'CLASSROOM'),
        items: [
          { key: 'classroom-scanner', label: t('nav_scanner', 'QR Scanner'), icon: <QrCode size={17} /> },
          { key: 'my-classes', label: t('nav_my_classes', 'My Classes'), icon: <BookOpen size={17} /> },
          { key: 'advisory-monitor', label: t('nav_advisory', 'Advisory'), icon: <LayoutGrid size={17} /> },
          { key: 'students', label: t('nav_students', 'Students'), icon: <GraduationCap size={17} /> },
          { key: 'academic-records', label: t('nav_academic_records', 'Academic Records'), icon: <FileText size={17} /> },
          {
            key: 'student-attendance-history',
            label: t('nav_student_att_history', 'Student Attendance'),
            icon: <ClipboardList size={17} />,
          },
          { key: 'teachers', label: t('nav_teachers', 'Teachers'), icon: <Users size={17} /> },
          { key: 'schedules', label: t('nav_schedules', 'Academic Setup'), icon: <CalendarDays size={17} /> },
        ],
      },
      {
        groupTitle: t('group_monitoring', 'GEOFENCING & PASSES'),
        items: [
          { key: 'geofence', label: t('nav_geofence', 'Geofence & Loafing'), icon: <MapPin size={17} /> },
          { key: 'gate-passes', label: t('nav_gate_passes', 'Exit & Travel Passes'), icon: <Ticket size={17} /> },
          {
            key: 'dtr',
            label: isTeacherOnly ? t('nav_my_dtr', 'My DTR') : t('nav_dtr_deped', 'DTR'),
            icon: <Clock size={17} />,
          },
          {
            key: 'my-attendance-history',
            label: t('nav_my_att_history', 'My Attendance'),
            icon: <History size={17} />,
          },
        ],
      },
      {
        groupTitle: t('group_admin', 'ADMINISTRATION'),
        items: [
          {
            key: 'reports',
            label: t('nav_reports_deped', 'DepEd Reports'),
            icon: <FileSpreadsheet size={19} />,
          },
          { key: 'users', label: t('nav_users', 'User Accounts'), icon: <UserCheck size={17} /> },
          { key: 'settings', label: t('nav_settings', 'System Settings'), icon: <Settings size={17} /> },
        ],
      },
    ],
    [isTeacherOnly, t]
  );

  const visibleGroups = useMemo(() => {
    const permUser = { role, can_handle_classes: canTeach, can_teach: canTeach };
    return allGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          if (allowedTabs && allowedTabs.length > 0) return allowedTabs.includes(item.key);
          return canViewTab(permUser, item.key);
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [allGroups, allowedTabs, canTeach, role]);

  const [logoFailed, setLogoFailed] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const resolvedLogo = resolveMediaUrl(schoolLogo);
  const resolvedUserPhoto = resolveMediaUrl(userPhoto);

  useEffect(() => {
    setLogoFailed(false);
  }, [resolvedLogo]);

  useEffect(() => {
    setPhotoFailed(false);
  }, [resolvedUserPhoto]);

  const safeLogo = !logoFailed && isSafeImageUrl(resolvedLogo) ? resolvedLogo : null;
  const safeUserPhoto = !photoFailed && isSafeImageUrl(resolvedUserPhoto) ? resolvedUserPhoto : null;

  return (
    <aside
      style={{
        width: isCollapsed ? 64 : 196,
        minWidth: isCollapsed ? 64 : 196,
        height: '100%',
        backgroundColor: tokens.bgSurface,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        boxSizing: 'border-box',
        overflow: 'hidden',
        transition: 'width 0.2s ease',
      }}
    >
      {/* Unified Brand & Active School Header */}
      <div
        style={{
          padding: isCollapsed ? '10px 6px 9px' : '11px 10px 10px',
          borderBottomWidth: 1,
          borderBottomStyle: 'solid',
          borderBottomColor: tokens.borderSubtle,
          display: 'flex',
          flexDirection: 'column',
          alignItems: isCollapsed ? 'center' : 'stretch',
          gap: isCollapsed ? 8 : 9,
          flexShrink: 0,
        }}
      >
        {/* Top Row: AttendSure System Brand + Collapse Toggle */}
        <div
          style={{
            display: 'flex',
            flexDirection: isCollapsed ? 'column' : 'row',
            alignItems: 'center',
            justifyContent: isCollapsed ? 'center' : 'space-between',
            gap: isCollapsed ? 6 : 6,
            paddingLeft: isCollapsed ? 0 : 2,
          }}
        >
          <AttendSureLogo
            size="xs"
            surface="auto"
            showWordmark={!isCollapsed}
          />
          <button
            type="button"
            onClick={handleToggle}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            style={{
              width: 22,
              height: 22,
              borderRadius: 6,
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: tokens.borderSubtle,
              backgroundColor: tokens.bgSurfaceSubtle,
              color: brand.primary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {isCollapsed ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
          </button>
        </div>

        {/* Active School Workspace Card (preserves school DMOS seal) */}
        <div
          title={
            schoolName
              ? `${schoolName}${schoolId ? ` • School ID: ${schoolId}` : ''}`
              : schoolAbbr
          }
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: isCollapsed ? 'center' : 'flex-start',
            gap: 8,
            padding: isCollapsed ? '4px' : '6px 8px',
            borderRadius: 10,
            backgroundColor: tokens.bgSurfaceSubtle,
            borderWidth: 1,
            borderStyle: 'solid',
            borderColor: tokens.borderSubtle,
            minWidth: 0,
          }}
        >
          {safeLogo ? (
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: '50%',
                backgroundColor: SEAL_COLORS.white,
                border: `1.5px solid ${brand.primary}`,
                padding: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                boxSizing: 'border-box',
                flexShrink: 0,
              }}
            >
              <CachedImage
                src={safeLogo}
                alt="School Seal"
                scope="public"
                onError={() => setLogoFailed(true)}
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  width: 'auto',
                  height: 'auto',
                  display: 'block',
                  objectFit: 'contain',
                }}
              />
            </div>
          ) : (
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: '50%',
                backgroundColor: brand.buttonBg,
                color: tokens.onPrimary,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '0.70rem',
                flexShrink: 0,
              }}
            >
              {schoolAbbr.slice(0, 2)}
            </div>
          )}

          {!isCollapsed && (
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 5,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '0.74rem',
                    fontWeight: 900,
                    color: brand.primary,
                    letterSpacing: '-0.01em',
                    flexShrink: 0,
                  }}
                >
                  {schoolAbbr}
                </span>
                {schoolId && (
                  <span
                    style={{
                      fontSize: '0.58rem',
                      fontWeight: 700,
                      color: tokens.textMuted,
                      fontFamily: 'monospace',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    ID: {schoolId}
                  </span>
                )}
              </div>
              {schoolName && (
                <div
                  style={{
                    fontSize: '0.64rem',
                    fontWeight: 600,
                    color: tokens.textSecondary,
                    lineHeight: 1.2,
                    marginTop: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {schoolName}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <nav
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: isCollapsed ? '8px 6px' : '8px 8px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {visibleGroups.map((group) => (
          <div key={group.groupTitle} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {!isCollapsed && (
              <div
                style={{
                  fontSize: '0.60rem',
                  fontWeight: 800,
                  color: tokens.textMuted,
                  padding: '3px 8px',
                  letterSpacing: '0.5px',
                }}
              >
                {group.groupTitle}
              </div>
            )}
            {group.items.map((item) => {
              const active = activeTab === item.key;
              const badge = formatBadge(badgeCounts[item.key]);
              return (
                <button
                  key={item.key}
                  type="button"
                  data-tour={item.key}
                  title={isCollapsed ? item.label : undefined}
                  onMouseEnter={() => onPrefetchTab?.(item.key)}
                  onFocus={() => onPrefetchTab?.(item.key)}
                  onClick={() => onSelectTab(item.key)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: isCollapsed ? 'center' : 'flex-start',
                    gap: 9,
                    height: 36,
                    padding: isCollapsed ? 0 : '0 10px',
                    borderRadius: 9,
                    borderWidth: 0,
                    borderStyle: 'none',
                    backgroundColor: active ? brand.buttonBg : 'transparent',
                    color: active ? tokens.onPrimary : tokens.textSecondary,
                    cursor: 'pointer',
                    position: 'relative',
                  }}
                >
                  <span style={{ display: 'flex', color: active ? tokens.onPrimary : tokens.textMuted }}>{item.icon}</span>
                  {!isCollapsed && (
                    <span
                      style={{
                        fontSize: '0.78rem',
                        fontWeight: active ? 800 : 600,
                        color: active ? tokens.onPrimary : tokens.textPrimary,
                        flex: 1,
                        textAlign: 'left',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.label}
                    </span>
                  )}
                  {badge && (
                    <span
                      aria-label={`${badge} unread notifications`}
                      style={
                        isCollapsed
                          ? {
                              position: 'absolute',
                              top: 2,
                              right: 4,
                              minWidth: 16,
                              height: 16,
                              padding: '0 4px',
                              borderRadius: 9999,
                              backgroundColor: brand.danger,
                              color: tokens.onPrimary,
                              fontSize: '0.56rem',
                              fontWeight: 800,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              lineHeight: 1,
                              border: `1.5px solid ${active ? brand.buttonBg : tokens.bgSurface}`,
                              boxSizing: 'border-box',
                            }
                          : {
                              minWidth: 19,
                              height: 18,
                              padding: '0 6px',
                              borderRadius: 9999,
                              backgroundColor: brand.danger,
                              color: tokens.onPrimary,
                              fontSize: '0.62rem',
                              fontWeight: 800,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              lineHeight: 1,
                              flexShrink: 0,
                              border: active ? `1px solid ${tokens.onPrimary}` : 'none',
                              boxSizing: 'border-box',
                            }
                      }
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {(onOpenManual || onOpenAbout || onOpenFeedback) && (
        <div
          style={{
            padding: isCollapsed ? '4px 6px' : '4px 8px',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          {onOpenManual && (
            <button
              type="button"
              onClick={onOpenManual}
              title="Open User Manual & Guided Tour"
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: isCollapsed ? 'center' : 'flex-start',
                gap: 9,
                height: 32,
                padding: isCollapsed ? 0 : '0 10px',
                borderRadius: 9,
                borderWidth: 1,
                borderStyle: 'solid',
                borderColor: tokens.borderSubtle,
                backgroundColor: tokens.bgSurfaceSubtle,
                color: brand.primary,
                cursor: 'pointer',
                fontSize: '0.74rem',
                fontWeight: 700,
              }}
            >
              <HelpCircle size={15} />
              {!isCollapsed && <span>User Manual</span>}
            </button>
          )}
          {(onOpenAbout || onOpenFeedback) && (
            <div
              style={{
                display: 'flex',
                flexDirection: isCollapsed ? 'column' : 'row',
                gap: 4,
              }}
            >
              {onOpenAbout && (
                <button
                  type="button"
                  onClick={onOpenAbout}
                  title="About AttendSure & Version Info"
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    height: 30,
                    padding: isCollapsed ? 0 : '0 8px',
                    borderRadius: 8,
                    borderWidth: 1,
                    borderStyle: 'solid',
                    borderColor: tokens.borderSubtle,
                    backgroundColor: tokens.bgSurfaceSubtle,
                    color: tokens.textSecondary,
                    cursor: 'pointer',
                    fontSize: '0.70rem',
                    fontWeight: 700,
                  }}
                >
                  <Info size={14} />
                  {!isCollapsed && <span>About</span>}
                </button>
              )}
              {onOpenFeedback && (
                <button
                  type="button"
                  onClick={onOpenFeedback}
                  title="Send Feedback or Report an Issue"
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    height: 30,
                    padding: isCollapsed ? 0 : '0 8px',
                    borderRadius: 8,
                    borderWidth: 1,
                    borderStyle: 'solid',
                    borderColor: tokens.borderSubtle,
                    backgroundColor: tokens.bgSurfaceSubtle,
                    color: tokens.textSecondary,
                    cursor: 'pointer',
                    fontSize: '0.70rem',
                    fontWeight: 700,
                  }}
                >
                  <MessageSquarePlus size={14} />
                  {!isCollapsed && <span>Feedback</span>}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div
        title={
          isCollapsed
            ? `${session?.teacher_name || session?.username || 'Teacher'} • ${role}`
            : undefined
        }
        style={{
          padding: isCollapsed ? '8px 0' : '8px 10px',
          borderTopWidth: 1,
          borderTopStyle: 'solid',
          borderTopColor: tokens.borderSubtle,
          display: 'flex',
          alignItems: 'center',
          justifyContent: isCollapsed ? 'center' : 'flex-start',
          gap: isCollapsed ? 0 : 8,
          minHeight: 47,
          boxSizing: 'border-box',
          transition: 'padding 0.2s ease, gap 0.2s ease',
        }}
      >
        <div
          style={{
            width: 30,
            height: 30,
            borderRadius: '50%',
            overflow: 'hidden',
            backgroundColor: tokens.primaryLight,
            border: `1px solid ${tokens.borderSubtle}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            boxSizing: 'border-box',
          }}
        >
          {safeUserPhoto ? (
            <CachedImage
              src={safeUserPhoto}
              alt={session?.teacher_name || session?.username || 'User'}
              scope="private"
              onError={() => setPhotoFailed(true)}
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              fallback={
                <span style={{ fontWeight: 800, fontSize: '0.78rem', color: brand.primary }}>
                  {(session?.teacher_name || session?.username || 'U').charAt(0).toUpperCase()}
                </span>
              }
            />
          ) : (
            <span style={{ fontWeight: 800, fontSize: '0.78rem', color: brand.primary }}>
              {(session?.teacher_name || session?.username || 'U').charAt(0).toUpperCase()}
            </span>
          )}
        </div>
        <div
          aria-hidden={isCollapsed}
          style={{
            minWidth: 0,
            maxWidth: isCollapsed ? 0 : 138,
            opacity: isCollapsed ? 0 : 1,
            visibility: isCollapsed ? 'hidden' : 'visible',
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            pointerEvents: isCollapsed ? 'none' : 'auto',
            transition: 'max-width 0.2s ease, opacity 0.16s ease',
          }}
        >
          <div
            style={{
              fontSize: '0.75rem',
              fontWeight: 800,
              color: tokens.textPrimary,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {session?.teacher_name || session?.username || 'Teacher'}
          </div>
          <div
            style={{
              fontSize: '0.60rem',
              fontWeight: 700,
              color: tokens.textMuted,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {role}
          </div>
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;
