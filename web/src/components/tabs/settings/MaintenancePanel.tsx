// AttendSure Web - Maintenance Panel
// File: D:\AttendSure\web\src\components\tabs\settings\MaintenancePanel.tsx

/**
 * AttendSure - Self-Service Maintenance & Health Diagnostics Panel
 * File: web/src/components/tabs/settings/MaintenancePanel.tsx
 */

import React, { useState } from 'react';
import apiClient, { isLocalOrLanHost, resolveBaseUrl } from '../../../api/client';
import { API_ROUTES } from '../../../api/routes';
import { useTheme } from '../../../context/ThemeContext';
import type { ThemeMode } from '../../../theme/tokens';
import { Button } from '../../ui/Button';
import { ServerConnectionModal } from '../../modals/ServerConnectionModal';
import {
  Contrast,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  Moon,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import type { MaintenanceHealthStatus } from './types';

interface MaintenancePanelProps {
  health: MaintenanceHealthStatus;
  actionLoading: string | null;
  onRefreshDiagnostics: () => void;
  onRunAction: (
    actionKey: string,
    title: string,
    description: string,
    apiCall: () => Promise<unknown>
  ) => void;
}

export const MaintenancePanel: React.FC<MaintenancePanelProps> = ({
  health,
  actionLoading,
  onRefreshDiagnostics,
  onRunAction,
}) => {
  const { tokens, brand, mode, setThemeMode } = useTheme();
  const [serverModalOpen, setServerModalOpen] = useState<boolean>(false);
  const [activeServerOrigin, setActiveServerOrigin] = useState<string>(() => resolveBaseUrl());
  const isRemoteHttps = (() => {
    try {
      const parsed = new URL(activeServerOrigin);
      const host = parsed.hostname.toLowerCase();
      return (
        parsed.protocol === 'https:' &&
        (host.endsWith('.trycloudflare.com') || !isLocalOrLanHost(host) || host === 'macasandig.attendsure.com.ph')
      );
    } catch {
      return (
        typeof window !== 'undefined' &&
        window.location.protocol === 'https:' &&
        !isLocalOrLanHost(window.location.hostname)
      );
    }
  })();
  const accessModeLabel = isRemoteHttps
    ? 'Remote HTTPS (Cloudflare Tunnel)'
    : 'Local School Network (LAN)';

  const cardStyle: React.CSSProperties = {
    backgroundColor: tokens.bgSurface,
    borderRadius: 14,
    padding: '18px 22px',
    border: `1px solid ${tokens.borderSubtle}`,
    boxShadow: tokens.cardShadow,
  };

  const statBoxStyle: React.CSSProperties = {
    backgroundColor: tokens.bgSurfaceSubtle,
    borderRadius: 8,
    padding: '10px 12px',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  };

  const actionCardStyle: React.CSSProperties = {
    backgroundColor: tokens.bgSurface,
    borderRadius: 12,
    border: `1px solid ${tokens.borderSubtle}`,
    padding: '16px 18px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    boxShadow: tokens.cardShadow,
  };

  const actionBtnStyle = (color: string): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: '8px 14px',
    borderRadius: 8,
    border: 'none',
    backgroundColor: color,
    color: tokens.onPrimary,
    fontSize: '0.78rem',
    fontWeight: 700,
    cursor: 'pointer',
    transition: 'opacity 0.15s ease',
    width: '100%',
  });

  const actionItems = [
    {
      key: 'RUN_LOAFING_AUDIT',
      title: 'Run Student Cutting Audit',
      subtitle: 'Checks student cutting classes and overdue exit passes',
      description:
        "Scans today's period attendance and active exit passes to flag students cutting a later class period without an exit pass.",
      confirmDesc: 'Checks all active sections today for student cutting alerts and overdue exit passes.',
      btnLabel: 'Run Cutting Audit Now',
      busyLabel: 'Running Audit...',
      iconBg: tokens.warningLight,
      iconColor: brand.warning,
      btnColor: brand.buttonBg,
      Icon: ShieldAlert,
      call: () => apiClient.post(API_ROUTES.reports.systemStatus, { action: 'RUN_LOAFING_AUDIT' }),
    },
    {
      key: 'FLUSH_CACHE',
      title: 'Clean System Memory',
      subtitle: 'Clears saved cache and speeds up screens',
      description:
        'If class lists appear outdated or the portal feels slow, click to clear temporary server memory and refresh data immediately without restarting.',
      confirmDesc:
        'This safely empties temporary cache files so fresh records load from the database.',
      btnLabel: 'Clean Memory & Refresh',
      busyLabel: 'Cleaning...',
      iconBg: tokens.primaryLight,
      iconColor: brand.primary,
      btnColor: brand.buttonBg,
      Icon: RefreshCw,
      BtnIcon: HardDrive,
      call: () => apiClient.post(API_ROUTES.health.flushCache),
    },
    {
      key: 'VERIFY_STATION',
      title: 'Check Camera QR & Campus GPS',
      subtitle: 'Checks built-in camera QR and Teacher Time In / Out status',
      description:
        'Verifies that classroom built-in camera QR scanning and teacher Phone Fingerprint / Biometric & Campus GPS Time In / Time Out are online and syncing cleanly.',
      confirmDesc:
        'Checks connectivity for classroom camera QR attendance and teacher mobile GPS Time In / Time Out services.',
      btnLabel: 'Check Attendance Services',
      busyLabel: 'Checking...',
      iconBg: tokens.successLight,
      iconColor: brand.success,
      btnColor: brand.success,
      Icon: Radio,
      call: () => apiClient.get(API_ROUTES.reports.systemStatus, { params: { nocache: 1 } }),
    },
    {
      key: 'UNLOCK_ACCOUNTS',
      title: 'Unlock Teacher Accounts',
      subtitle: 'Unfreezes accounts locked by wrong passwords',
      description:
        'If a teacher or administrator is locked out after entering the wrong password 5 times, click here to clear failed attempts so they can sign in right away.',
      confirmDesc:
        'This resets failed login attempts and clears temporary lockouts for locked accounts across the school.',
      btnLabel:
        health.lockedAccountsCount > 0
          ? `Unlock ${health.lockedAccountsCount} Locked Account${health.lockedAccountsCount === 1 ? '' : 's'}`
          : 'Unlock Teacher Accounts',
      busyLabel: 'Unlocking...',
      iconBg: tokens.infoLight,
      iconColor: brand.secondary,
      btnColor: brand.buttonBg,
      Icon: KeyRound,
      call: () => apiClient.post(API_ROUTES.accounts.unlockAccounts),
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div
        style={{
          ...cardStyle,
          borderLeft: `4px solid ${health.database === 'ONLINE' ? brand.success : brand.danger}`,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  backgroundColor: health.database === 'ONLINE' ? brand.success : brand.danger,
                  boxShadow: `0 0 8px ${health.database === 'ONLINE' ? brand.success : brand.danger}`,
                }}
              />
              <strong style={{ fontSize: '0.94rem', color: tokens.textPrimary }}>
                {health.database === 'ONLINE'
                  ? 'System Database is Healthy & Online'
                  : 'Attention: Database Disconnected'}
              </strong>
            </div>
            <span style={{ fontSize: '0.72rem', color: tokens.textSecondary, marginTop: 3, display: 'block' }}>
              Response time: {health.dbLatencyMs}ms &bull; Last checked at {health.lastChecked || 'Just now'}
            </span>
          </div>

          <Button
            variant="secondary"
            size="sm"
            type="button"
            onClick={onRefreshDiagnostics}
            icon={<RefreshCw size={13} />}
          >
            Check Status Now
          </Button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
            gap: 10,
            marginTop: 14,
            paddingTop: 12,
            borderTop: `1px solid ${tokens.borderSubtle}`,
          }}
        >
          <div style={statBoxStyle}>
            <span style={{ fontSize: '0.66rem', color: tokens.textMuted, fontWeight: 700 }}>
              DATABASE HEALTH
            </span>
            <div
              style={{
                fontSize: '1.05rem',
                fontWeight: 800,
                color: health.database === 'ONLINE' ? brand.success : brand.danger,
              }}
            >
              {health.database === 'ONLINE' ? 'Active (Connected)' : 'Disconnected'}
            </div>
          </div>

          <div style={statBoxStyle}>
            <span style={{ fontSize: '0.66rem', color: tokens.textMuted, fontWeight: 700 }}>
              TEACHERS ON CAMPUS
            </span>
            <div
              style={{
                fontSize: '1.05rem',
                fontWeight: 800,
                color: health.teachersOnline > 0 ? brand.primary : brand.warning,
              }}
            >
              {health.teachersOnline} of {health.teachersTotal} Timed In
            </div>
          </div>

          <div style={statBoxStyle}>
            <span style={{ fontSize: '0.66rem', color: tokens.textMuted, fontWeight: 700 }}>
              OPEN LOAFING &amp; CUTTING ALERTS
            </span>
            <div
              style={{
                fontSize: '1.05rem',
                fontWeight: 800,
                color: health.openLoafingIncidents > 0 ? brand.danger : brand.success,
              }}
            >
              {health.openLoafingIncidents} Open
            </div>
          </div>

          <div style={statBoxStyle}>
            <span style={{ fontSize: '0.66rem', color: tokens.textMuted, fontWeight: 700 }}>
              ACTIVE EXIT PASSES
            </span>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: brand.primary }}>
              {health.activeExitPasses} Approved
            </div>
          </div>

          <div style={statBoxStyle}>
            <span style={{ fontSize: '0.66rem', color: tokens.textMuted, fontWeight: 700 }}>
              ACTIVE STUDENTS &amp; SECTIONS
            </span>
            <div style={{ fontSize: '1.05rem', fontWeight: 800, color: tokens.textPrimary }}>
              {health.activeStudents} Students &bull; {health.activeSections} Sections
            </div>
          </div>

          <div style={statBoxStyle}>
            <span style={{ fontSize: '0.66rem', color: tokens.textMuted, fontWeight: 700 }}>
              LOCKED STAFF ACCOUNTS
            </span>
            <div
              style={{
                fontSize: '1.05rem',
                fontWeight: 800,
                color: health.lockedAccountsCount > 0 ? brand.danger : brand.success,
              }}
            >
              {health.lockedAccountsCount > 0 ? `${health.lockedAccountsCount} Locked` : '0 Locked'}
            </div>
          </div>
        </div>
      </div>

      {/* Native Server Connection & Appearance Preferences */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
          gap: 14,
        }}
      >
        <div style={cardStyle}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 8,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} color={brand.primary} />
              <strong style={{ fontSize: '0.88rem', color: tokens.textPrimary }}>
                Server Connection (Local LAN &amp; Cloudflare)
              </strong>
            </div>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              onClick={() => setServerModalOpen(true)}
            >
              Switch Server
            </Button>
          </div>
          <div style={{ fontSize: '0.74rem', color: tokens.textSecondary, lineHeight: 1.55 }}>
            <div>
              <strong>Access Mode:</strong> {accessModeLabel}
            </div>
            <div>
              <strong>Active Server:</strong>{' '}
              <code style={{ fontFamily: 'monospace', color: tokens.textPrimary }}>
                {activeServerOrigin}
              </code>
            </div>
            <div>
              <strong>Active Campus:</strong> {health.campusName || 'Main Campus'} ({health.campusRadiusMeters || 150}m radius)
            </div>
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Sun size={16} color={brand.primary} />
            <strong style={{ fontSize: '0.88rem', color: tokens.textPrimary }}>
              Display Theme &amp; Accessibility Mode
            </strong>
          </div>
          <p style={{ margin: '0 0 10px', fontSize: '0.72rem', color: tokens.textSecondary }}>
            Pick the display theme that feels clearest for your classroom or office lighting.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(
              [
                { key: 'light' as ThemeMode, label: 'Light', icon: <Sun size={13} /> },
                { key: 'dark' as ThemeMode, label: 'Dark', icon: <Moon size={13} /> },
                { key: 'high-contrast' as ThemeMode, label: 'High Contrast', icon: <Contrast size={13} /> },
              ] as const
            ).map((opt) => {
              const active = mode === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setThemeMode(opt.key)}
                  style={{
                    flex: '1 1 90px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: `1px solid ${active ? brand.primary : tokens.borderSubtle}`,
                    backgroundColor: active ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                    color: active ? brand.primary : tokens.textSecondary,
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
          gap: 14,
        }}
      >
        {actionItems.map((item) => {
          const HeaderIcon = item.Icon;
          const ActionIcon = item.BtnIcon || item.Icon;
          const isBusy = actionLoading === item.key;
          return (
            <div key={item.key} style={actionCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 10,
                    backgroundColor: item.iconBg,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <HeaderIcon size={18} color={item.iconColor} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '0.88rem', fontWeight: 800, color: tokens.textPrimary }}>
                    {item.title}
                  </h3>
                  <span style={{ fontSize: '0.68rem', color: tokens.textMuted }}>{item.subtitle}</span>
                </div>
              </div>
              <p style={{ margin: '8px 0 14px 0', fontSize: '0.74rem', color: tokens.textSecondary, lineHeight: 1.4 }}>
                {item.description}
              </p>
              <button
                type="button"
                disabled={actionLoading !== null}
                onClick={() => onRunAction(item.key, item.title, item.confirmDesc, item.call)}
                style={actionBtnStyle(item.btnColor)}
              >
                {isBusy ? <Loader2 className="animate-spin" size={14} /> : <ActionIcon size={14} />}
                <span>{isBusy ? item.busyLabel : item.btnLabel}</span>
              </button>
            </div>
          );
        })}
      </div>
      <ServerConnectionModal
        isOpen={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        onChanged={(nextUrl) => {
          setActiveServerOrigin(nextUrl);
          onRefreshDiagnostics();
        }}
      />
    </div>
  );
};
