// AttendSure Web - Mobile App-Style Bottom Navigation & Slide-Over Drawer (< 768px)
// File: D:\AttendSure\web\src\components\layout\MobileBottomNav.tsx

import React, { useMemo } from 'react';
import {
  LayoutDashboard,
  QrCode,
  BookOpen,
  MapPin,
  Menu,
  X,
  Globe,
  LayoutGrid,
  GraduationCap,
  FileText,
  ClipboardList,
  Users,
  Calendar,
  CalendarDays,
  Ticket,
  Clock,
  History,
  FileSpreadsheet,
  UserCheck,
  Settings,
  HelpCircle,
  Info,
  MessageSquarePlus,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { canViewTab } from '../../utils/permissions';
import type { NavItemKey } from './Sidebar';
import type { TabBadgeCounts } from './Header';
import type { UserSession } from '../../types/section';

export interface MobileBottomNavProps {
  activeTab: NavItemKey;
  onSelectTab: (tab: NavItemKey) => void;
  onPrefetchTab?: (tab: NavItemKey) => void;
  session: UserSession | null;
  canTeach: boolean;
  allowedTabs?: NavItemKey[];
  badgeCounts?: TabBadgeCounts;
  isMenuOpen: boolean;
  onToggleMenu: (open: boolean) => void;
  onOpenManual?: () => void;
  onOpenAbout?: () => void;
  onOpenFeedback?: () => void;
}

interface DrawerNavItem {
  key: NavItemKey;
  label: string;
  section: string;
  icon: React.ReactNode;
}

const formatCount = (count?: number): string => {
  if (!count || count <= 0) return '';
  return count > 99 ? '99+' : String(count);
};

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  onPrefetchTab,
  session,
  canTeach,
  allowedTabs,
  badgeCounts = {},
  isMenuOpen,
  onToggleMenu,
  onOpenManual,
  onOpenAbout,
  onOpenFeedback,
}) => {
  const { tokens, brand } = useTheme();
  const role = String(session?.role || 'TEACHER').toUpperCase();

  const isAllowed = useMemo(() => {
    const allowedSet = allowedTabs ? new Set(allowedTabs) : null;
    return (key: NavItemKey): boolean => {
      if (allowedSet) return allowedSet.has(key);
      return canViewTab({ role, can_handle_classes: canTeach, can_teach: canTeach }, key);
    };
  }, [allowedTabs, role, canTeach]);

  const primaryTabs = useMemo(() => {
    const items: Array<{ key: NavItemKey; label: string; icon: React.ReactNode }> = [];
    if (isAllowed('dashboard')) {
      items.push({ key: 'dashboard', label: 'Home', icon: <LayoutDashboard size={20} /> });
    }
    if (isAllowed('classroom-scanner')) {
      items.push({ key: 'classroom-scanner', label: 'Scan QR', icon: <QrCode size={20} /> });
    } else if (isAllowed('dtr')) {
      items.push({ key: 'dtr', label: 'DTR', icon: <Clock size={20} /> });
    }
    if (isAllowed('my-classes')) {
      items.push({ key: 'my-classes', label: 'Class List', icon: <BookOpen size={20} /> });
    } else if (isAllowed('students')) {
      items.push({ key: 'students', label: 'Students', icon: <GraduationCap size={20} /> });
    }
    if (isAllowed('geofence')) {
      items.push({ key: 'geofence', label: 'Geofence', icon: <MapPin size={20} /> });
    } else if (isAllowed('gate-passes')) {
      items.push({ key: 'gate-passes', label: 'Passes', icon: <Ticket size={20} /> });
    }
    return items.slice(0, 4);
  }, [isAllowed]);

  const allDrawerItems: DrawerNavItem[] = useMemo(
    () =>
      (
        [
          { key: 'dashboard', label: 'Dashboard', section: 'Overview', icon: <LayoutDashboard size={18} /> },
          { key: 'impact', label: 'SARDO & Safety', section: 'Overview', icon: <Globe size={18} /> },
          { key: 'calendar', label: 'School Calendar', section: 'Overview', icon: <Calendar size={18} /> },
          { key: 'classroom-scanner', label: 'QR Scanner', section: 'Classroom', icon: <QrCode size={18} /> },
          { key: 'my-classes', label: 'My Classes', section: 'Classroom', icon: <BookOpen size={18} /> },
          { key: 'advisory-monitor', label: 'Advisory Matrix', section: 'Classroom', icon: <LayoutGrid size={18} /> },
          { key: 'students', label: 'Students', section: 'Classroom', icon: <GraduationCap size={18} /> },
          { key: 'academic-records', label: 'Academic Records', section: 'Classroom', icon: <FileText size={18} /> },
          {
            key: 'student-attendance-history',
            label: 'Student Attendance',
            section: 'Classroom',
            icon: <ClipboardList size={18} />,
          },
          { key: 'teachers', label: 'Teachers', section: 'Classroom', icon: <Users size={18} /> },
          { key: 'schedules', label: 'Academic Setup', section: 'Classroom', icon: <CalendarDays size={18} /> },
          { key: 'geofence', label: 'Geofence & Loafing', section: 'Monitoring', icon: <MapPin size={18} /> },
          { key: 'gate-passes', label: 'Exit & Travel Passes', section: 'Monitoring', icon: <Ticket size={18} /> },
          { key: 'dtr', label: 'CSC Form 48 DTR', section: 'Monitoring', icon: <Clock size={18} /> },
          {
            key: 'my-attendance-history',
            label: 'My Attendance History',
            section: 'Monitoring',
            icon: <History size={18} />,
          },
          { key: 'reports', label: 'DepEd Reports (SF1/SF2/SF4)', section: 'Reports & Admin', icon: <FileSpreadsheet size={18} /> },
          { key: 'users', label: 'Staff Accounts', section: 'Reports & Admin', icon: <UserCheck size={18} /> },
          { key: 'settings', label: 'School Settings', section: 'Reports & Admin', icon: <Settings size={18} /> },
        ] as DrawerNavItem[]
      ).filter((item) => isAllowed(item.key)),
    [isAllowed]
  );

  const primaryKeySet = useMemo(() => new Set(primaryTabs.map((t) => t.key)), [primaryTabs]);

  const moreBadgeTotal = useMemo(
    () =>
      allDrawerItems
        .filter((it) => !primaryKeySet.has(it.key))
        .reduce((sum, it) => sum + Number(badgeCounts[it.key] || 0), 0),
    [allDrawerItems, primaryKeySet, badgeCounts]
  );

  const isMoreActive = isMenuOpen || !primaryKeySet.has(activeTab);

  const groupedDrawer = useMemo(() => {
    const groups = new Map<string, DrawerNavItem[]>();
    allDrawerItems.forEach((it) => {
      const bucket = groups.get(it.section) || [];
      bucket.push(it);
      groups.set(it.section, bucket);
    });
    return Array.from(groups.entries());
  }, [allDrawerItems]);

  return (
    <>
      {isMenuOpen && (
        <div
          className="no-print as-mobile-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="More navigation menu"
          onClick={() => onToggleMenu(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9950,
            backgroundColor: 'rgba(15, 23, 42, 0.56)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: 560,
              maxHeight: '82vh',
              backgroundColor: tokens.bgSurface,
              color: tokens.textPrimary,
              borderTopLeftRadius: 20,
              borderTopRightRadius: 20,
              borderTop: `1px solid ${tokens.borderStrong}`,
              boxShadow: tokens.cardShadow,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              paddingBottom: 'calc(12px + env(safe-area-inset-bottom, 0px))',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 18px',
                borderBottom: `1px solid ${tokens.borderSubtle}`,
                backgroundColor: tokens.bgSurfaceSubtle,
              }}
            >
              <div>
                <div style={{ fontSize: '0.96rem', fontWeight: 800, color: tokens.textPrimary }}>
                  All Tools &amp; Modules
                </div>
                <div style={{ fontSize: '0.72rem', color: tokens.textSecondary }}>
                  {session?.teacher_name || session?.username} &bull; {role}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => onToggleMenu(false)}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  borderRadius: 12,
                  border: `1px solid ${tokens.borderSubtle}`,
                  backgroundColor: tokens.bgSurface,
                  color: tokens.textPrimary,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={20} />
              </button>
            </div>

            <div style={{ overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {groupedDrawer.map(([sectionTitle, items]) => (
                <div key={sectionTitle} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      color: tokens.textMuted,
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      paddingLeft: 4,
                    }}
                  >
                    {sectionTitle}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
                    {items.map((item) => {
                      const active = activeTab === item.key;
                      const badge = formatCount(badgeCounts[item.key]);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onPointerEnter={() => onPrefetchTab?.(item.key)}
                          onClick={() => {
                            onSelectTab(item.key);
                            onToggleMenu(false);
                          }}
                          style={{
                            minHeight: 48,
                            padding: '10px 12px',
                            borderRadius: 12,
                            border: `1px solid ${active ? brand.primary : tokens.borderSubtle}`,
                            backgroundColor: active ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                            color: active ? brand.primary : tokens.textPrimary,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            fontWeight: active ? 800 : 600,
                            fontSize: '0.82rem',
                            textAlign: 'left',
                            cursor: 'pointer',
                            position: 'relative',
                          }}
                        >
                          <span style={{ flexShrink: 0, display: 'inline-flex' }}>{item.icon}</span>
                          <span style={{ flex: 1, minWidth: 0, lineHeight: 1.25 }}>{item.label}</span>
                          {badge && (
                            <span
                              style={{
                                padding: '2px 6px',
                                borderRadius: 999,
                                backgroundColor: brand.danger,
                                color: tokens.onPrimary,
                                fontSize: '0.68rem',
                                fontWeight: 800,
                              }}
                            >
                              {badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {onOpenManual && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleMenu(false);
                    onOpenManual();
                  }}
                  style={{
                    minHeight: 46,
                    padding: '10px 14px',
                    borderRadius: 12,
                    border: `1px solid ${tokens.borderSubtle}`,
                    backgroundColor: tokens.bgSurfaceSubtle,
                    color: brand.primary,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    fontWeight: 800,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                  }}
                >
                  <HelpCircle size={18} />
                  <span>Open User Manual &amp; Guide</span>
                </button>
              )}

              {(onOpenAbout || onOpenFeedback) && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {onOpenAbout && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleMenu(false);
                        onOpenAbout();
                      }}
                      style={{
                        minHeight: 44,
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: `1px solid ${tokens.borderSubtle}`,
                        backgroundColor: tokens.bgSurfaceSubtle,
                        color: tokens.textPrimary,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 7,
                        fontWeight: 700,
                        fontSize: '0.80rem',
                        cursor: 'pointer',
                      }}
                    >
                      <Info size={16} color={brand.primary} />
                      <span>About App</span>
                    </button>
                  )}
                  {onOpenFeedback && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleMenu(false);
                        onOpenFeedback();
                      }}
                      style={{
                        minHeight: 44,
                        padding: '10px 12px',
                        borderRadius: 12,
                        border: `1px solid ${tokens.borderSubtle}`,
                        backgroundColor: tokens.bgSurfaceSubtle,
                        color: tokens.textPrimary,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 7,
                        fontWeight: 700,
                        fontSize: '0.80rem',
                        cursor: 'pointer',
                      }}
                    >
                      <MessageSquarePlus size={16} color={brand.primary} />
                      <span>Send Feedback</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <nav
        className="no-print as-mobile-bottom-nav"
        aria-label="Mobile primary navigation"
        style={{
          position: 'fixed',
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 9900,
          backgroundColor: tokens.bgSurface,
          borderTop: `1px solid ${tokens.borderStrong}`,
          boxShadow: tokens.cardShadow,
          paddingTop: 6,
          paddingBottom: 'calc(6px + env(safe-area-inset-bottom, 0px))',
          paddingLeft: 6,
          paddingRight: 6,
          display: 'grid',
          gridTemplateColumns: `repeat(${primaryTabs.length + 1}, minmax(0, 1fr))`,
          gap: 4,
        }}
      >
        {primaryTabs.map((tab) => {
          const active = !isMenuOpen && activeTab === tab.key;
          const badge = formatCount(badgeCounts[tab.key]);
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                onToggleMenu(false);
                onSelectTab(tab.key);
              }}
              style={{
                minHeight: 48,
                padding: '5px 4px',
                borderRadius: 12,
                border: 'none',
                backgroundColor: active ? tokens.primaryLight : 'transparent',
                color: active ? brand.primary : tokens.textSecondary,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                cursor: 'pointer',
                position: 'relative',
              }}
            >
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                {tab.icon}
                {badge && (
                  <span
                    style={{
                      position: 'absolute',
                      top: -5,
                      right: -10,
                      padding: '1px 5px',
                      borderRadius: 999,
                      backgroundColor: brand.danger,
                      color: tokens.onPrimary,
                      fontSize: '0.60rem',
                      fontWeight: 800,
                      lineHeight: 1.2,
                    }}
                  >
                    {badge}
                  </span>
                )}
              </span>
              <span
                style={{
                  fontSize: '0.67rem',
                  fontWeight: active ? 800 : 600,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: '100%',
                }}
              >
                {tab.label}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => onToggleMenu(!isMenuOpen)}
          style={{
            minHeight: 48,
            padding: '5px 4px',
            borderRadius: 12,
            border: 'none',
            backgroundColor: isMoreActive ? tokens.primaryLight : 'transparent',
            color: isMoreActive ? brand.primary : tokens.textSecondary,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 3,
            cursor: 'pointer',
            position: 'relative',
          }}
        >
          <span style={{ position: 'relative', display: 'inline-flex' }}>
            <Menu size={20} />
            {moreBadgeTotal > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: -5,
                  right: -10,
                  padding: '1px 5px',
                  borderRadius: 999,
                  backgroundColor: brand.danger,
                  color: tokens.onPrimary,
                  fontSize: '0.60rem',
                  fontWeight: 800,
                  lineHeight: 1.2,
                }}
              >
                {formatCount(moreBadgeTotal)}
              </span>
            )}
          </span>
          <span style={{ fontSize: '0.67rem', fontWeight: isMoreActive ? 800 : 600 }}>More</span>
        </button>
      </nav>
    </>
  );
};

export default MobileBottomNav;
