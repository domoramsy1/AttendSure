// AttendSure Web - Header Component
// File: D:\AttendSure\web\src\components\layout\Header.tsx

/**
 * AttendSure - Top Navigation Header & Official Teacher ID Pass Modal
 * File: web/src/components/layout/Header.tsx
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import apiClient, { peekApiCache } from '../../api/client';
import { API_ROUTES } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import { QR_COLORS } from '../../theme/tokens';
import { canViewTab, getCurrentUserFromStorage } from '../../utils/permissions';
import { useCopyFeedback } from '../../utils/clipboard';
import { ProfileAvatar } from '../common/ProfileAvatar';
import {
  DEPED_ID_VARIANT_OPTIONS,
  DepEdTeacherIdCard,
  detectDepEdIdVariant,
  type DepEdIdCardVariant,
} from '../common/DepEdTeacherIdCard';
import { IdCardImageMenu } from '../common/IdCardImageMenu';
import { buildQrSvgDataUri } from '../common/QrCodeSvg';
import { PageSetupModal } from '../common/PageSetupModal';
import { usePageSetup } from '../../hooks/usePageSetup';
import { SyncStatusBadge } from '../common/SyncStatusBadge';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import {
  buildTeacherIdPassPrintPayload,
  exportStructuredDocument,
  printHtmlWithPageSetup,
} from '../../utils/reportExporters';
import { exportIdCardElementTo1080pPdf } from '../../utils/idCardExporter';
import {
  DEFAULT_PAGE_SETUP,
  PAPER_SIZES,
  type PageSetupConfig,
} from '../../types/pageSetup';
import {
  requestBrowserAlertPermission,
  type AlarmKind,
} from '../../utils/scheduleAlarms';
import {
  playSoundFeedback,
  unlockSoundEffectsAudio,
  useSoundEffectsSetting,
} from '../../utils/soundFeedback';
import type { NavItemKey } from './Sidebar';
import type { UserSession } from '../../types/section';
import type { NotificationItem } from '../../types/notifications';
import {
  Sun,
  Moon,
  Contrast,
  Bell,
  BellOff,
  AlarmClock,
  Volume2,
  QrCode,
  SlidersHorizontal,
  Copy,
  Check,
  CheckCheck,
  AlertTriangle,
  CheckCircle2,
  Info,
  MessageSquarePlus,
  Clock,
  User,
  Settings,
  LogOut,
  ChevronDown,
  BookOpen,
  HelpCircle,
  Play,
  X,
} from 'lucide-react';

export type TabBadgeCounts = Partial<Record<NavItemKey, number>>;

export interface HeaderProps {
  title: string;
  isSystemOnline: boolean;
  isMobileViewport?: boolean;
  isSidebarCollapsed?: boolean;
  session: UserSession | null;
  userPhoto?: string | null;
  schoolName?: string;
  schoolId?: string;
  schoolLogo?: string | null;
  badgeCounts?: TabBadgeCounts;
  notifications?: NotificationItem[];
  notificationTotalUnread?: number;
  notificationCategoryLabels?: Record<string, string>;
  onMarkNotificationSeen?: (categoryOrAll: string) => void;
  onRefreshNotifications?: () => void;
  alarmsEnabled?: boolean;
  onToggleAlarms?: (next: boolean) => void;
  onTestAlarm?: (kind: AlarmKind) => void;
  onLogout: () => void;
  onNavigateTab: (tab: NavItemKey) => void;
  onOpenProfile: () => void;
  onOpenManual?: () => void;
  onStartTour?: () => void;
  onOpenAbout?: () => void;
  onOpenFeedback?: () => void;
}

interface CurrentUserAccountData {
  id?: number;
  username?: string;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  suffix?: string | null;
  employee_id?: string | null;
  position?: string | null;
  department?: string | null;
  contact_number?: string | null;
  has_bound_device?: boolean;
  device_model?: string | null;
  qr_payload?: string | null;
}

const sanitizePlainText = (raw: unknown, maxLen = 100): string =>
  String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim()
    .slice(0, maxLen);

export const Header: React.FC<HeaderProps> = ({
  title,
  isSystemOnline,
  isMobileViewport = false,
  isSidebarCollapsed = false,
  session,
  userPhoto,
  schoolName,
  schoolId,
  badgeCounts = {},
  notifications = [],
  notificationTotalUnread = 0,
  notificationCategoryLabels = {},
  onMarkNotificationSeen,
  onRefreshNotifications,
  alarmsEnabled = true,
  onToggleAlarms,
  onTestAlarm,
  onLogout,
  onNavigateTab,
  onOpenProfile,
  onOpenManual,
  onStartTour,
  onOpenAbout,
  onOpenFeedback,
}) => {
  const { mode, setThemeMode, tokens, brand, fonts, ui } = useTheme();
  const { soundEffectsEnabled, setSoundEffects } = useSoundEffectsSetting();
  const { showAlert } = useAlert();
  const { school } = useSchool();
  const [exportingPassFmt, setExportingPassFmt] = useState<string | null>(null);

  const handleToggleTheme = useCallback(() => {
    const nextMode: 'light' | 'dark' | 'high-contrast' =
      mode === 'light' ? 'dark' : mode === 'dark' ? 'high-contrast' : 'light';
    setThemeMode(nextMode);
  }, [mode, setThemeMode]);

  const themeToggleInfo = useMemo(() => {
    if (mode === 'dark') {
      return {
        label: 'Theme: Dark Mode — click to switch to High-Contrast Mode',
        icon: <Moon size={15} color={brand.primary} />,
      };
    }
    if (mode === 'high-contrast') {
      return {
        label: 'Theme: High-Contrast Mode — click to switch to Light Mode',
        icon: <Contrast size={15} color={tokens.textPrimary} />,
      };
    }
    return {
      label: 'Theme: Light Mode — click to switch to Dark Mode',
      icon: <Sun size={15} color={brand.warning} />,
    };
  }, [mode, brand.primary, brand.warning, tokens.textPrimary]);

  const [isPassModalOpen, setIsPassModalOpen] = useState<boolean>(false);
  const [isPassPageSetupOpen, setIsPassPageSetupOpen] = useState<boolean>(false);
  const [savingPassPdf, setSavingPassPdf] = useState<boolean>(false);
  const [passCardVariant, setPassCardVariant] = useState<DepEdIdCardVariant>('red');
  const defaultTeacherPassSetup = useMemo<PageSetupConfig>(
    () => ({
      ...DEFAULT_PAGE_SETUP,
      layoutMode: 'pages',
      orientation: 'portrait',
      paperSize: 'letter',
      pageColor: QR_COLORS.background,
      marginPreset: 'narrow',
      margins: { top: 0.5, right: 0.5, bottom: 0.5, left: 0.5 },
      headerRepeat: 'first_page_only',
    }),
    []
  );
  const {
    config: passPageConfig,
    setConfig: setPassPageConfig,
    saveConfig: savePassPageConfig,
  } = usePageSetup('teacher_id_pass', defaultTeacherPassSetup);
  const passCardRef = useRef<HTMLDivElement>(null);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState<boolean>(false);
  const [isAlarmMenuOpen, setIsAlarmMenuOpen] = useState<boolean>(false);
  const [isNotifMenuOpen, setIsNotifMenuOpen] = useState<boolean>(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');
  const [notifPanelTop, setNotifPanelTop] = useState<number>(64);
  const [alertPermState, setAlertPermState] = useState<string>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return window.Notification.permission;
  });
  const { copied: copiedId, copy } = useCopyFeedback();

  const cachedMe = peekApiCache<CurrentUserAccountData>(API_ROUTES.accounts.me);
  const [accountMeta, setAccountMeta] = useState<CurrentUserAccountData | null>(cachedMe || null);

  const userMenuRef = useRef<HTMLDivElement>(null);
  const alarmMenuRef = useRef<HTMLDivElement>(null);
  const notifMenuRef = useRef<HTMLDivElement>(null);
  const notifPanelRef = useRef<HTMLDivElement>(null);

  const roleUpper = useMemo(
    () =>
      sanitizePlainText(session?.role || localStorage.getItem('attendsure_role') || 'TEACHER', 30).toUpperCase(),
    [session?.role]
  );

  const canOpenSettings = canViewTab(
    { ...getCurrentUserFromStorage(), role: roleUpper },
    'settings'
  );

  useEffect(() => {
    if (!session?.token) return;
    const controller = new AbortController();
    apiClient
      .get<CurrentUserAccountData>(API_ROUTES.accounts.me, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res.data) {
          setAccountMeta(res.data);
          setPassCardVariant(detectDepEdIdVariant(res.data.position));
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
    };
  }, [session?.token]);

  const updateNotifPanelPosition = useCallback(() => {
    const triggerEl = notifMenuRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    const nextTop = Math.max(56, Math.min(rect.bottom + 10, window.innerHeight - 220));
    setNotifPanelTop(nextTop);
  }, []);

  useEffect(() => {
    if (!isNotifMenuOpen) return;
    updateNotifPanelPosition();
    window.addEventListener('resize', updateNotifPanelPosition);
    window.addEventListener('scroll', updateNotifPanelPosition, true);
    return () => {
      window.removeEventListener('resize', updateNotifPanelPosition);
      window.removeEventListener('scroll', updateNotifPanelPosition, true);
    };
  }, [isNotifMenuOpen, updateNotifPanelPosition]);

  useEffect(() => {
    if (!isUserMenuOpen && !isAlarmMenuOpen && !isNotifMenuOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setIsUserMenuOpen(false);
      }
      if (alarmMenuRef.current && !alarmMenuRef.current.contains(target)) {
        setIsAlarmMenuOpen(false);
      }
      const insideNotifTrigger = Boolean(notifMenuRef.current?.contains(target));
      const insideNotifPanel = Boolean(notifPanelRef.current?.contains(target));
      if (!insideNotifTrigger && !insideNotifPanel) {
        setIsNotifMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsUserMenuOpen(false);
        setIsAlarmMenuOpen(false);
        setIsNotifMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isUserMenuOpen, isAlarmMenuOpen, isNotifMenuOpen]);

  const unreadItems = useMemo(
    () => notifications.filter((item) => !item.is_seen),
    [notifications]
  );
  const seenItems = useMemo(
    () => notifications.filter((item) => item.is_seen),
    [notifications]
  );
  const unreadSummaryChips = useMemo(() => {
    const entries = Object.entries(badgeCounts) as Array<[NavItemKey, number | undefined]>;
    return entries
      .filter(([, count]) => typeof count === 'number' && count > 0)
      .map(([tabKey, count]) => ({
        tabKey,
        count: Number(count || 0),
        label:
          notificationCategoryLabels[tabKey] ||
          (tabKey === 'dtr'
            ? 'Daily Time Record'
            : tabKey === 'gate-passes'
              ? 'Exit Passes'
              : tabKey === 'geofence'
                ? 'Campus Alerts'
                : tabKey === 'impact'
                  ? 'SARDO & Risk'
                  : tabKey === 'advisory-monitor'
                    ? 'Cutting Monitor'
                    : tabKey === 'users'
                      ? 'User Accounts'
                      : 'Notices'),
      }));
  }, [badgeCounts, notificationCategoryLabels]);

  const badgeText =
    notificationTotalUnread > 99
      ? '99+'
      : notificationTotalUnread > 0
        ? String(notificationTotalUnread)
        : '';

  const displaySchoolName = sanitizePlainText(schoolName, 140) || 'AttendSure Campus';
  const displaySchoolId = sanitizePlainText(schoolId, 30);
  const displayUserName =
    sanitizePlainText(session?.teacher_name || session?.username, 100) || 'Teacher';
  const showHeaderUserDetails = !isMobileViewport && isSidebarCollapsed;

  const badgeIdValue = useMemo(() => {
    const empId = sanitizePlainText(accountMeta?.employee_id, 40);
    if (empId) return empId;
    const uname = sanitizePlainText(accountMeta?.username || session?.username, 40);
    return uname || `STAFF-${session?.user_id || 1}`;
  }, [accountMeta, session?.username, session?.user_id]);

  const qrBadgeValue = useMemo(() => {
    const signed = sanitizePlainText(accountMeta?.qr_payload, 240);
    if (signed) return signed;
    return `ATTENDSURE:TEACHER:${badgeIdValue}`;
  }, [accountMeta?.qr_payload, badgeIdValue]);

  const handleCopyIdentifier = async () => {
    if (!badgeIdValue) return;
    await copy(badgeIdValue, 'id');
  };

  const cleanHeaderTitle = useMemo(() => {
    const prefix = displaySchoolName ? `${displaySchoolName} • ` : '';
    return title.startsWith(prefix) ? title.slice(prefix.length) : title;
  }, [title, displaySchoolName]);

  return (
    <>
      <header
        className={isMobileViewport ? 'no-print as-header as-header--mobile' : 'no-print as-header'}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: isMobileViewport ? 8 : 12,
          padding: isMobileViewport
            ? 'calc(8px + env(safe-area-inset-top, 0px)) 12px 8px 12px'
            : '10px 20px',
          backgroundColor: tokens.bgSurface,
          borderBottom: `1px solid ${tokens.borderSubtle}`,
          flexShrink: 0,
          flexWrap: isMobileViewport ? 'nowrap' : 'wrap',
          position: isMobileViewport ? 'sticky' : 'relative',
          top: 0,
          zIndex: 40,
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <h1
            style={{
              margin: 0,
              fontSize: isMobileViewport ? '0.96rem' : '1.05rem',
              fontWeight: 800,
              color: tokens.textPrimary,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {cleanHeaderTitle}
          </h1>
          <div
            style={{
              fontSize: '0.72rem',
              color: tokens.textSecondary,
              marginTop: 2,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexWrap: isMobileViewport ? 'nowrap' : 'wrap',
              overflow: 'hidden',
            }}
          >
            <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {displaySchoolName}
            </span>
            {!isMobileViewport && (
              <>
                <span>&bull;</span>
                <span>School ID: {displaySchoolId || '—'}</span>
              </>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: isMobileViewport ? 6 : 8, flexWrap: isMobileViewport ? 'nowrap' : 'wrap', flexShrink: 0 }}>
          {!isMobileViewport && <SyncStatusBadge isSystemOnline={isSystemOnline} />}

          <button
            type="button"
            onClick={() => setIsPassModalOpen(true)}
            title="My ID Pass"
            aria-label="My ID Pass"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              padding: isMobileViewport ? '0' : '5px 11px',
              width: isMobileViewport ? 40 : undefined,
              height: isMobileViewport ? 40 : undefined,
              borderRadius: isMobileViewport ? 10 : 8,
              border: `1px solid ${tokens.borderStrong}`,
              backgroundColor: tokens.bgSurfaceSubtle,
              color: brand.primary,
              fontSize: '0.75rem',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <QrCode size={isMobileViewport ? 17 : 14} />
            {!isMobileViewport && <span>My ID Pass</span>}
          </button>

          {onOpenManual && !isMobileViewport && (
            <button
              type="button"
              data-tour="help-manual"
              onClick={onOpenManual}
              title="Open searchable User Manual and Animated Guide"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 11px',
                borderRadius: 8,
                border: `1px solid ${tokens.borderStrong}`,
                backgroundColor: tokens.bgSurfaceSubtle,
                color: tokens.textPrimary,
                fontSize: '0.75rem',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              <HelpCircle size={14} color={brand.primary} />
              <span>Help</span>
            </button>
          )}
          
          <div ref={alarmMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              aria-label="Schedule and Time In / Out alarms"
              title="Schedule & Teacher Time In / Out Alarms"
              onClick={() => {
                setIsNotifMenuOpen(false);
                setIsUserMenuOpen(false);
                setIsAlarmMenuOpen((prev) => !prev);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                height: 34,
                padding: '0 10px',
                borderRadius: 8,
                border: `1px solid ${alarmsEnabled ? brand.primary : tokens.borderStrong}`,
                backgroundColor: alarmsEnabled ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                color: alarmsEnabled ? brand.primary : tokens.textMuted,
                fontSize: '0.73rem',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {alarmsEnabled ? <AlarmClock size={14} /> : <BellOff size={14} />}
              <span>{alarmsEnabled ? 'Alarms On' : 'Muted'}</span>
            </button>

            {isAlarmMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  right: 0,
                  width: 268,
                  padding: 12,
                  borderRadius: 12,
                  backgroundColor: tokens.bgSurface,
                  border: `1px solid ${tokens.borderStrong}`,
                  boxShadow: tokens.cardShadow,
                  zIndex: 60,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 900, color: tokens.textPrimary }}>
                      Sound Effects
                    </div>
                    <div style={{ fontSize: '0.68rem', color: tokens.textSecondary }}>
                      Offline chimes for QR scans, alerts &amp; sync
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={soundEffectsEnabled}
                    onClick={() => {
                      unlockSoundEffectsAudio();
                      const next = !soundEffectsEnabled;
                      setSoundEffects(next);
                      if (next) playSoundFeedback('qr_success', { force: true });
                    }}
                    style={{
                      padding: '4px 9px',
                      borderRadius: 999,
                      border: `1px solid ${soundEffectsEnabled ? brand.success : tokens.borderStrong}`,
                      backgroundColor: soundEffectsEnabled ? tokens.successLight : tokens.bgSurfaceSubtle,
                      color: soundEffectsEnabled ? brand.success : tokens.textSecondary,
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {soundEffectsEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div style={{ height: 1, backgroundColor: tokens.borderSubtle }} />

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: '0.8rem', fontWeight: 900, color: tokens.textPrimary }}>
                      Alarm Sound &amp; Popups
                    </div>
                    <div style={{ fontSize: '0.68rem', color: tokens.textSecondary }}>
                      Teacher Time In/Out &amp; Class Periods
                    </div>
                  </div>
                  {onToggleAlarms && (
                    <button
                      type="button"
                      onClick={() => onToggleAlarms(!alarmsEnabled)}
                      style={{
                        padding: '4px 9px',
                        borderRadius: 999,
                        border: `1px solid ${alarmsEnabled ? brand.success : tokens.borderStrong}`,
                        backgroundColor: alarmsEnabled ? tokens.successLight : tokens.bgSurfaceSubtle,
                        color: alarmsEnabled ? brand.success : tokens.textSecondary,
                        fontSize: '0.68rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      {alarmsEnabled ? 'ON' : 'OFF'}
                    </button>
                  )}
                </div>

                {alertPermState !== 'unsupported' && (
                  <button
                    type="button"
                    onClick={async () => {
                      const nextPerm = await requestBrowserAlertPermission();
                      setAlertPermState(nextPerm);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      width: '100%',
                      padding: '7px 10px',
                      borderRadius: 8,
                      border: `1px solid ${tokens.borderSubtle}`,
                      backgroundColor:
                        alertPermState === 'granted' ? tokens.successLight : tokens.bgSurfaceSubtle,
                      color: alertPermState === 'granted' ? brand.success : tokens.textPrimary,
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <Bell size={13} />
                    <span>
                      {alertPermState === 'granted'
                        ? 'Desktop Popup Alerts Allowed'
                        : alertPermState === 'denied'
                          ? 'Desktop Popups Blocked in Browser'
                          : 'Allow Desktop Popup Alerts'}
                    </span>
                  </button>
                )}

                {onTestAlarm && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div
                      style={{
                        fontSize: '0.66rem',
                        fontWeight: 800,
                        color: tokens.textMuted,
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                      }}
                    >
                      Test Device Sound &amp; Popup
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAlarmMenuOpen(false);
                        onTestAlarm('TIME_IN');
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        width: '100%',
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: `1px solid ${tokens.borderSubtle}`,
                        backgroundColor: tokens.successLight,
                        color: brand.success,
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      <Volume2 size={14} />
                      <span>Test Teacher TIME IN Alarm</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAlarmMenuOpen(false);
                        onTestAlarm('TIME_OUT');
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        width: '100%',
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: `1px solid ${tokens.borderSubtle}`,
                        backgroundColor: tokens.warningLight,
                        color: brand.warning,
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      <Volume2 size={14} />
                      <span>Test Teacher TIME OUT Alarm</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAlarmMenuOpen(false);
                        onTestAlarm('CLASS_PERIOD');
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        width: '100%',
                        padding: '7px 10px',
                        borderRadius: 8,
                        border: `1px solid ${tokens.borderSubtle}`,
                        backgroundColor: tokens.primaryLight,
                        color: brand.primary,
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      <Volume2 size={14} />
                      <span>Test Class Period Alarm</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            title={themeToggleInfo.label}
            aria-label={themeToggleInfo.label}
            onClick={handleToggleTheme}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 36,
              height: 36,
              borderRadius: '50%',
              border: `1px solid ${tokens.borderStrong}`,
              backgroundColor: tokens.bgSurfaceSubtle,
              color: tokens.textPrimary,
              cursor: 'pointer',
            }}
          >
            {themeToggleInfo.icon}
          </button>

          {/* Top-right circular Notification Bell directly beside the User Profile Avatar */}
          <div ref={notifMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              aria-label={
                notificationTotalUnread > 0
                  ? `Notifications (${notificationTotalUnread} unread)`
                  : 'Notifications'
              }
              aria-expanded={isNotifMenuOpen}
              aria-haspopup="dialog"
              title={
                notificationTotalUnread > 0
                  ? `${notificationTotalUnread} unread notifications & pending approvals`
                  : 'Notifications & Approvals'
              }
              onClick={() => {
                setIsAlarmMenuOpen(false);
                setIsUserMenuOpen(false);
                setIsNotifMenuOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    updateNotifPanelPosition();
                    onRefreshNotifications?.();
                  }
                  return next;
                });
              }}
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 38,
                height: 38,
                borderRadius: '50%',
                border: `1px solid ${
                  isNotifMenuOpen
                    ? brand.primary
                    : notificationTotalUnread > 0
                      ? brand.danger
                      : tokens.borderStrong
                }`,
                backgroundColor: isNotifMenuOpen
                  ? tokens.primaryLight
                  : notificationTotalUnread > 0
                    ? tokens.dangerLight
                    : tokens.bgSurfaceSubtle,
                color: isNotifMenuOpen
                  ? brand.primary
                  : notificationTotalUnread > 0
                    ? brand.danger
                    : tokens.textPrimary,
                cursor: 'pointer',
                transition: 'background-color 0.15s ease, border-color 0.15s ease',
              }}
            >
              <Bell size={17} />
              {badgeText && (
                <span
                  style={{
                    position: 'absolute',
                    top: -4,
                    right: -4,
                    minWidth: 19,
                    height: 19,
                    padding: '0 5px',
                    borderRadius: 9999,
                    backgroundColor: brand.danger,
                    color: tokens.onPrimary,
                    border: `2px solid ${tokens.bgSurface}`,
                    fontSize: '0.62rem',
                    fontWeight: 900,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    lineHeight: 1,
                  }}
                >
                  {badgeText}
                </span>
              )}
            </button>
          </div>

          <div ref={userMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              title={`${displayUserName} • ${roleUpper}`}
              aria-label={`Account menu for ${displayUserName} (${roleUpper})`}
              aria-expanded={isUserMenuOpen}
              aria-haspopup="menu"
              onClick={() => {
                setIsNotifMenuOpen(false);
                setIsAlarmMenuOpen(false);
                setIsUserMenuOpen((prev) => !prev);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: showHeaderUserDetails ? 8 : 0,
                height: 38,
                minWidth: 38,
                padding: showHeaderUserDetails ? '3px 10px 3px 4px' : '3px',
                borderRadius: 999,
                border: `1px solid ${
                  isUserMenuOpen
                    ? brand.primary
                    : showHeaderUserDetails
                      ? tokens.borderSubtle
                      : tokens.borderStrong
                }`,
                backgroundColor: isUserMenuOpen ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                cursor: 'pointer',
                boxSizing: 'border-box',
                transition: 'padding 0.2s ease, gap 0.2s ease, border-color 0.15s ease, background-color 0.15s ease',
              }}
            >
              <ProfileAvatar photoUrl={userPhoto} name={displayUserName} size={30} iconSize={15} />
              <div
                aria-hidden={!showHeaderUserDetails}
                style={{
                  textAlign: 'left',
                  lineHeight: 1.2,
                  maxWidth: showHeaderUserDetails ? 180 : 0,
                  opacity: showHeaderUserDetails ? 1 : 0,
                  visibility: showHeaderUserDetails ? 'visible' : 'hidden',
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  transition: 'max-width 0.2s ease, opacity 0.16s ease',
                }}
              >
                <div
                  style={{
                    fontSize: '0.78rem',
                    fontWeight: 800,
                    color: tokens.textPrimary,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {displayUserName}
                </div>
                <div
                  style={{
                    fontSize: '0.64rem',
                    fontWeight: 700,
                    color: tokens.textMuted,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {roleUpper}
                </div>
              </div>
              {showHeaderUserDetails && (
                <ChevronDown size={13} color={tokens.textMuted} style={{ flexShrink: 0 }} />
              )}
            </button>

            {isUserMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 'calc(100% + 6px)',
                  zIndex: 60,
                  minWidth: 200,
                  backgroundColor: tokens.bgSurface,
                  border: `1px solid ${tokens.borderStrong}`,
                  borderRadius: 10,
                  boxShadow: tokens.cardShadow,
                  padding: 6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                {!showHeaderUserDetails && (
                  <>
                    <div style={{ padding: '6px 10px 4px', textAlign: 'left' }}>
                      <div
                        style={{
                          fontSize: '0.80rem',
                          fontWeight: 800,
                          color: tokens.textPrimary,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {displayUserName}
                      </div>
                      <div style={{ fontSize: '0.66rem', fontWeight: 700, color: tokens.textMuted }}>
                        {roleUpper}
                      </div>
                    </div>
                    <div style={{ height: 1, backgroundColor: tokens.borderSubtle, margin: '2px 0 4px' }} />
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onOpenProfile();
                  }}
                  style={{
                    ...ui.btnSecondary,
                    border: 'none',
                    justifyContent: 'flex-start',
                    backgroundColor: 'transparent',
                  }}
                >
                  <User size={14} color={brand.primary} />
                  <span>My Profile</span>
                </button>

                {onOpenManual && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenManual();
                    }}
                    style={{
                      ...ui.btnSecondary,
                      border: 'none',
                      justifyContent: 'flex-start',
                      backgroundColor: 'transparent',
                    }}
                  >
                    <BookOpen size={14} color={brand.primary} />
                    <span>User Manual &amp; Help</span>
                  </button>
                )}

                {onStartTour && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onStartTour();
                    }}
                    style={{
                      ...ui.btnSecondary,
                      border: 'none',
                      justifyContent: 'flex-start',
                      backgroundColor: 'transparent',
                    }}
                  >
                    <Play size={14} color={brand.success} />
                    <span>Replay Animated Guide</span>
                  </button>
                )}

                {onOpenAbout && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenAbout();
                    }}
                    style={{
                      ...ui.btnSecondary,
                      border: 'none',
                      justifyContent: 'flex-start',
                      backgroundColor: 'transparent',
                    }}
                  >
                    <Info size={14} color={brand.primary} />
                    <span>About AttendSure</span>
                  </button>
                )}

                {onOpenFeedback && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onOpenFeedback();
                    }}
                    style={{
                      ...ui.btnSecondary,
                      border: 'none',
                      justifyContent: 'flex-start',
                      backgroundColor: 'transparent',
                    }}
                  >
                    <MessageSquarePlus size={14} color={brand.primary} />
                    <span>Send Feedback</span>
                  </button>
                )}

                {canOpenSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onNavigateTab('settings');
                    }}
                    style={{
                      ...ui.btnSecondary,
                      border: 'none',
                      justifyContent: 'flex-start',
                      backgroundColor: 'transparent',
                    }}
                  >
                    <Settings size={14} color={tokens.textSecondary} />
                    <span>System Settings</span>
                  </button>
                )}

                <div style={{ height: 1, backgroundColor: tokens.borderSubtle, margin: '4px 0' }} />

                <button
                  type="button"
                  onClick={() => {
                    setIsUserMenuOpen(false);
                    onLogout();
                  }}
                  style={{
                    ...ui.btnSecondary,
                    border: 'none',
                    justifyContent: 'flex-start',
                    backgroundColor: 'transparent',
                    color: brand.danger,
                  }}
                >
                  <LogOut size={14} />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <Modal
        isOpen={isPassModalOpen}
        onClose={() => setIsPassModalOpen(false)}
        title="Official DepEd Employee ID (DO 31, s. 2019)"
        maxWidth="760px"
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
          }}
        >
          {/* DepEd Order No. 31, s. 2019 Color Tier Selector */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              justifyContent: 'center',
              marginBottom: 12,
            }}
          >
            {DEPED_ID_VARIANT_OPTIONS.map((opt) => {
              const active = passCardVariant === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.hint}
                  onClick={() => setPassCardVariant(opt.value)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 10px',
                    borderRadius: 999,
                    border: `1.5px solid ${active ? brand.primary : tokens.borderStrong}`,
                    backgroundColor: active ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                    color: active ? brand.primary : tokens.textSecondary,
                    fontSize: fonts.size.xs,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      backgroundColor: opt.swatch,
                      border: `1px solid ${tokens.borderStrong}`,
                    }}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <DepEdTeacherIdCard
            cardRef={passCardRef}
            firstName={accountMeta?.first_name}
            middleName={accountMeta?.middle_name}
            lastName={accountMeta?.last_name}
            suffix={accountMeta?.suffix}
            fullName={displayUserName}
            employeeId={badgeIdValue}
            position={accountMeta?.position || roleUpper}
            department={accountMeta?.department}
            contactNumber={accountMeta?.contact_number}
            schoolName={displaySchoolName}
            school={school}
            photoUrl={userPhoto}
            qrValue={qrBadgeValue}
            variant={passCardVariant}
            showBack
          />

          <div
            style={{
              width: '100%',
              maxWidth: 664,
              marginTop: 12,
              padding: '8px 14px',
              backgroundColor: tokens.bgSurfaceSubtle,
              border: `1px solid ${tokens.borderSubtle}`,
              borderRadius: 10,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: '0.72rem',
            }}
          >
            <div style={{ textAlign: 'left', minWidth: 0 }}>
              <div style={{ fontFamily: fonts.mono, fontWeight: 800, color: tokens.textPrimary }}>
                Employee No. {badgeIdValue}
              </div>
              <div style={{ color: tokens.textSecondary, marginTop: 2 }}>
                Phone Lock &amp; Campus GPS:{' '}
                <strong style={{ color: brand.success }}>
                  {accountMeta?.has_bound_device
                    ? accountMeta.device_model || 'Linked Phone Active'
                    : 'Active'}
                </strong>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyIdentifier()}
              title="Copy Employee Number"
              style={{
                backgroundColor: tokens.bgSurface,
                border: `1px solid ${tokens.borderStrong}`,
                borderRadius: 7,
                padding: '5px 8px',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: '0.7rem',
                fontWeight: 700,
                color: copiedId ? brand.success : tokens.textPrimary,
                flexShrink: 0,
              }}
            >
              {copiedId ? <Check size={13} color={brand.success} /> : <Copy size={13} color={tokens.textMuted} />}
              <span>{copiedId ? 'Copied' : 'Copy ID'}</span>
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => setIsPassPageSetupOpen(true)}
              icon={<SlidersHorizontal size={13} />}
            >
              Page Setup
            </Button>
            <IdCardImageMenu
              cardRef={passCardRef}
              baseFilename={`DepEd_Employee_ID_${displayUserName}_${badgeIdValue}`}
              label="Download 1080p Image"
            />
            <ExportFormatMenu
              onExport={async (fmt: CanonicalExportFormat) => {
                const safeName = displayUserName.replace(/[^a-zA-Z0-9]/g, '_') || 'Teacher';
                setExportingPassFmt(fmt);
                setSavingPassPdf(fmt === 'pdf');
                try {
                  if (fmt === 'pdf' && passCardRef.current) {
                    const p = PAPER_SIZES[passPageConfig.paperSize] || PAPER_SIZES.letter;
                    const isLand = passPageConfig.orientation === 'landscape';
                    await exportIdCardElementTo1080pPdf({
                      element: passCardRef.current,
                      filename: `DepEd_Employee_ID_${safeName}_1080p.pdf`,
                      pageWidthInches: isLand ? p.height : p.width,
                      pageHeightInches: isLand ? p.width : p.height,
                      orientation: passPageConfig.orientation,
                      marginsInches: [
                        passPageConfig.margins.top,
                        passPageConfig.margins.right,
                        passPageConfig.margins.bottom,
                        passPageConfig.margins.left,
                      ],
                    });
                  } else {
                    await exportStructuredDocument({
                      format: fmt,
                      baseFilename: `DepEd_Employee_ID_${safeName}`,
                      formCode: 'MYPASS',
                      title: 'Official DepEd Employee ID Pass (DO 31, s. 2019)',
                      subtitle: `${displayUserName} • Employee No. ${badgeIdValue}`,
                      headers: ['Field', 'Details'],
                      rows: [
                        ['Full Name', displayUserName],
                        ['Current Position', accountMeta?.position || roleUpper],
                        ['Card Tier (DO 31, s. 2019)', passCardVariant.toUpperCase()],
                        ['Department', accountMeta?.department || '—'],
                        ['School Name', displaySchoolName],
                        ['Region', school.region || '—'],
                        ['Division', school.division || '—'],
                        ['Employee No.', badgeIdValue],
                        ['Emergency Contact', accountMeta?.contact_number || school.contact_number || '—'],
                        ['Verification Status', 'Phone Lock & Campus GPS Active'],
                        ['Verification QR Payload', qrBadgeValue],
                      ],
                      school,
                      jsonPayload: {
                        name: displayUserName,
                        position: accountMeta?.position || roleUpper,
                        card_variant: passCardVariant,
                        department: accountMeta?.department || '',
                        school_name: displaySchoolName,
                        region: school.region || '',
                        division: school.division || '',
                        employee_id: badgeIdValue,
                        qr_payload: qrBadgeValue,
                      },
                      landscape: false,
                    });
                  }
                } catch (err) {
                  showAlert({ title: 'Export Failed', message: err, type: 'error' });
                } finally {
                  setExportingPassFmt(null);
                  setSavingPassPdf(false);
                }
              }}
              onPrint={() => {
                const qrUri = buildQrSvgDataUri(qrBadgeValue, 180);
                const payload = buildTeacherIdPassPrintPayload({
                  firstName: accountMeta?.first_name,
                  middleName: accountMeta?.middle_name,
                  lastName: accountMeta?.last_name,
                  suffix: accountMeta?.suffix,
                  fullName: displayUserName,
                  employeeId: badgeIdValue,
                  position: accountMeta?.position || roleUpper,
                  department: accountMeta?.department || '',
                  contactNumber: accountMeta?.contact_number,
                  schoolName: displaySchoolName,
                  qrDataUri: qrUri,
                  photoUrl: userPhoto,
                  phoneStatus: accountMeta?.has_bound_device
                    ? accountMeta.device_model || 'Linked Phone Active'
                    : 'Phone Lock & Campus GPS Active',
                  variant: passCardVariant,
                  school,
                });
                printHtmlWithPageSetup({
                  ...payload,
                  pageConfig: passPageConfig,
                });
              }}
              loadingFormat={exportingPassFmt}
              disabled={savingPassPdf}
              label="Export Pass"
              variant="primary"
            />
            <Button variant="secondary" size="sm" type="button" onClick={() => setIsPassModalOpen(false)}>
              Close
            </Button>
          </div>
        </div>

        <PageSetupModal
          isOpen={isPassPageSetupOpen}
          onClose={() => setIsPassPageSetupOpen(false)}
          currentConfig={passPageConfig}
          onLiveChange={setPassPageConfig}
          onApply={savePassPageConfig}
          reportTitle="DepEd Employee ID Pass"
        />
      </Modal>

      {/* Right-Side Top-Anchored Notifications Popover Modal (Portal-rendered so never clipped) */}
      {isNotifMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={notifPanelRef}
            role="dialog"
            aria-label="Notifications"
            className="no-print"
            style={{
              position: 'fixed',
              top: notifPanelTop,
              right: 16,
              width: 380,
              maxWidth: 'calc(100vw - 24px)',
              maxHeight: `calc(100vh - ${Math.max(notifPanelTop + 16, 80)}px)`,
              borderRadius: 14,
              backgroundColor: tokens.bgSurface,
              border: `1px solid ${tokens.borderStrong}`,
              boxShadow: tokens.cardShadow,
              zIndex: 9998,
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Top Title Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '14px 16px 10px',
                backgroundColor: tokens.bgSurface,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    fontSize: '1.08rem',
                    fontWeight: 900,
                    color: tokens.textPrimary,
                    letterSpacing: '-0.01em',
                  }}
                >
                  Notifications
                </span>
                {notificationTotalUnread > 0 && (
                  <span
                    style={{
                      padding: '2px 8px',
                      borderRadius: 999,
                      backgroundColor: brand.danger,
                      color: tokens.onPrimary,
                      fontSize: '0.67rem',
                      fontWeight: 800,
                    }}
                  >
                    {notificationTotalUnread} new
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {notificationTotalUnread > 0 && onMarkNotificationSeen && (
                  <button
                    type="button"
                    onClick={() => onMarkNotificationSeen('all')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '5px 9px',
                      borderRadius: 999,
                      border: 'none',
                      backgroundColor: tokens.primaryLight,
                      color: brand.primary,
                      fontSize: '0.7rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <CheckCheck size={13} />
                    <span>Mark all seen</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Close notifications"
                  onClick={() => setIsNotifMenuOpen(false)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    border: 'none',
                    backgroundColor: tokens.bgSurfaceSubtle,
                    color: tokens.textSecondary,
                    cursor: 'pointer',
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* All / Unread Pill Tabs (Facebook right-side notifications pattern) */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '0 16px 10px',
                borderBottom: `1px solid ${tokens.borderSubtle}`,
                backgroundColor: tokens.bgSurface,
              }}
            >
              <button
                type="button"
                onClick={() => setNotifFilter('all')}
                style={{
                  padding: '6px 14px',
                  borderRadius: 999,
                  border: 'none',
                  backgroundColor:
                    notifFilter === 'all' ? tokens.primaryLight : 'transparent',
                  color: notifFilter === 'all' ? brand.primary : tokens.textSecondary,
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setNotifFilter('unread')}
                style={{
                  padding: '6px 14px',
                  borderRadius: 999,
                  border: 'none',
                  backgroundColor:
                    notifFilter === 'unread' ? tokens.primaryLight : 'transparent',
                  color: notifFilter === 'unread' ? brand.primary : tokens.textSecondary,
                  fontSize: '0.76rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                }}
              >
                Unread{unreadItems.length > 0 ? ` (${unreadItems.length})` : ''}
              </button>
            </div>

            {/* Category Quick-Jump Chips */}
            {unreadSummaryChips.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 6,
                  padding: '8px 14px',
                  borderBottom: `1px solid ${tokens.borderSubtle}`,
                  backgroundColor: tokens.bgSurfaceSubtle,
                }}
              >
                {unreadSummaryChips.map((chip) => (
                  <button
                    key={chip.tabKey}
                    type="button"
                    onClick={() => {
                      setIsNotifMenuOpen(false);
                      onMarkNotificationSeen?.(chip.tabKey);
                      onNavigateTab(chip.tabKey);
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '3px 9px',
                      borderRadius: 999,
                      border: `1px solid ${brand.danger}`,
                      backgroundColor: tokens.dangerLight,
                      color: brand.danger,
                      fontSize: '0.68rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    <span>{chip.label}</span>
                    <span
                      style={{
                        minWidth: 16,
                        height: 16,
                        padding: '0 4px',
                        borderRadius: 999,
                        backgroundColor: brand.danger,
                        color: tokens.onPrimary,
                        fontSize: '0.62rem',
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {chip.count > 99 ? '99+' : chip.count}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Scrollable Notifications List */}
            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                padding: '8px 10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              {notifications.length === 0 ? (
                <div
                  style={{
                    padding: '34px 16px',
                    textAlign: 'center',
                    color: tokens.textMuted,
                    fontSize: '0.8rem',
                    fontWeight: 600,
                  }}
                >
                  All caught up! No pending approvals or school notices right now.
                </div>
              ) : notifFilter === 'unread' && unreadItems.length === 0 ? (
                <div
                  style={{
                    padding: '34px 16px',
                    textAlign: 'center',
                    color: tokens.textMuted,
                    fontSize: '0.8rem',
                    fontWeight: 600,
                  }}
                >
                  No unread notifications right now.
                </div>
              ) : (
                <>
                  {unreadItems.length > 0 && (
                    <>
                      <div
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 800,
                          color: tokens.textPrimary,
                          padding: '4px 8px 2px',
                        }}
                      >
                        New
                      </div>
                      {unreadItems.map((item) => {
                        const sevColor =
                          item.severity === 'danger'
                            ? brand.danger
                            : item.severity === 'warning'
                              ? brand.warning
                              : item.severity === 'success'
                                ? brand.success
                                : brand.primary;
                        const sevBg =
                          item.severity === 'danger'
                            ? tokens.dangerLight
                            : item.severity === 'warning'
                              ? tokens.warningLight
                              : item.severity === 'success'
                                ? tokens.successLight
                                : tokens.primaryLight;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setIsNotifMenuOpen(false);
                              onMarkNotificationSeen?.(item.category);
                              onNavigateTab(item.tab_key);
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 11,
                              padding: '10px 10px',
                              borderRadius: 10,
                              border: 'none',
                              backgroundColor: tokens.bgSurfaceSubtle,
                              cursor: 'pointer',
                            }}
                          >
                            <span
                              style={{
                                width: 40,
                                height: 40,
                                borderRadius: '50%',
                                backgroundColor: sevBg,
                                color: sevColor,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              {item.severity === 'danger' || item.severity === 'warning' ? (
                                <AlertTriangle size={18} />
                              ) : item.severity === 'success' ? (
                                <CheckCircle2 size={18} />
                              ) : (
                                <Info size={18} />
                              )}
                            </span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div
                                style={{
                                  fontSize: '0.78rem',
                                  fontWeight: 800,
                                  color: tokens.textPrimary,
                                  lineHeight: 1.3,
                                }}
                              >
                                {item.title}
                              </div>
                              <div
                                style={{
                                  fontSize: '0.73rem',
                                  color: tokens.textSecondary,
                                  marginTop: 2,
                                  lineHeight: 1.35,
                                }}
                              >
                                {item.message}
                              </div>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontSize: '0.66rem',
                                  fontWeight: 800,
                                  color: brand.primary,
                                  marginTop: 4,
                                }}
                              >
                                <Clock size={11} />
                                <span>{item.time_label}</span>
                              </div>
                            </div>
                            <span
                              style={{
                                width: 10,
                                height: 10,
                                borderRadius: '50%',
                                backgroundColor: sevColor,
                                flexShrink: 0,
                              }}
                            />
                          </button>
                        );
                      })}
                    </>
                  )}

                  {notifFilter === 'all' && seenItems.length > 0 && (
                    <>
                      <div
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 800,
                          color: tokens.textPrimary,
                          padding: '10px 8px 2px',
                        }}
                      >
                        Earlier
                      </div>
                      {seenItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setIsNotifMenuOpen(false);
                            onNavigateTab(item.tab_key);
                          }}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 11,
                            padding: '9px 10px',
                            borderRadius: 10,
                            border: 'none',
                            backgroundColor: 'transparent',
                            cursor: 'pointer',
                            opacity: 0.85,
                          }}
                        >
                          <span
                            style={{
                              width: 38,
                              height: 38,
                              borderRadius: '50%',
                              backgroundColor: tokens.bgSurfaceSubtle,
                              color: tokens.textMuted,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <Bell size={16} />
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: '0.76rem',
                                fontWeight: 700,
                                color: tokens.textPrimary,
                                lineHeight: 1.3,
                              }}
                            >
                              {item.title}
                            </div>
                            <div
                              style={{
                                fontSize: '0.71rem',
                                color: tokens.textSecondary,
                                marginTop: 2,
                                lineHeight: 1.3,
                              }}
                            >
                              {item.message}
                            </div>
                            <div
                              style={{
                                fontSize: '0.64rem',
                                color: tokens.textMuted,
                                marginTop: 3,
                              }}
                            >
                              {item.time_label}
                            </div>
                          </div>
                        </button>
                      ))}
                    </>
                  )}
                </>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default Header;
