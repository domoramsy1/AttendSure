// AttendSure Web & Desktop - Cloudflare Tunnel & Local LAN Server Connection Modal
// File: D:\AttendSure\web\src\components\modals\ServerConnectionModal.tsx

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Globe,
  RefreshCw,
  Server,
  Wifi,
  XCircle,
} from 'lucide-react';
import {
  clearSavedServerOverride,
  getConfiguredCloudflareUrl,
  getConfiguredLocalWebUrl,
  getSavedServerOverride,
  resolveBaseUrl,
  setSavedServerOverride,
  testWebServerConnection,
} from '../../api/client';
import { useTheme } from '../../context/ThemeContext';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

export interface ServerConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged?: (resolvedUrl: string) => void;
}

export const ServerConnectionModal: React.FC<ServerConnectionModalProps> = ({
  isOpen,
  onClose,
  onChanged,
}) => {
  const { tokens, brand, fonts, radius, ui } = useTheme();
  const [inputUrl, setInputUrl] = useState<string>('');
  const [testing, setTesting] = useState<boolean>(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const configuredCloudflareUrl = getConfiguredCloudflareUrl();
  const configuredLocalUrl = getConfiguredLocalWebUrl();

  useEffect(() => {
    if (!isOpen) return;
    setInputUrl(getSavedServerOverride() || resolveBaseUrl());
    setStatus(null);
  }, [isOpen]);

  const handleTest = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const res = await testWebServerConnection(inputUrl);
      setStatus({ ok: res.ok, text: res.message });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setTesting(true);
    setStatus(null);
    try {
      const saved = setSavedServerOverride(inputUrl);
      if (!saved.ok || !saved.normalized) {
        setStatus({ ok: false, text: saved.error || 'Please enter a valid school server URL.' });
        return;
      }
      const check = await testWebServerConnection(saved.normalized);
      setStatus({ ok: check.ok, text: check.message });
      onChanged?.(saved.normalized);
      if (check.ok) {
        setTimeout(() => onClose(), 550);
      }
    } finally {
      setTesting(false);
    }
  };

  const handleResetAuto = async () => {
    setTesting(true);
    setStatus(null);
    try {
      clearSavedServerOverride();
      const autoUrl = resolveBaseUrl();
      setInputUrl(autoUrl);
      const check = await testWebServerConnection(autoUrl);
      setStatus({
        ok: check.ok,
        text: check.ok
          ? `Reset to automatic connection (${autoUrl}) — ${check.pingMs} ms`
          : `Reset to automatic connection (${autoUrl}). ${check.message}`,
      });
      onChanged?.(autoUrl);
    } finally {
      setTesting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="School Server Connection (Cloudflare HTTPS & Local LAN)"
      maxWidth="540px"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontFamily: fonts.sans }}>
        <p style={{ margin: 0, fontSize: fonts.size.sm, color: tokens.textSecondary, lineHeight: 1.5 }}>
          Connect from any Windows, macOS, Linux, Android, or iOS device using either a{' '}
          <strong style={{ color: tokens.textPrimary }}>Cloudflare Tunnel HTTPS address</strong>{' '}
          (for remote access anywhere) or your{' '}
          <strong style={{ color: tokens.textPrimary }}>Local School Wi-Fi address</strong>{' '}
          (when on campus).
        </p>

        {/* Quick Presets */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            disabled={testing}
            onClick={() => setInputUrl(configuredCloudflareUrl)}
            style={{
              ...ui.btnSecondary,
              padding: '6px 12px',
              fontSize: fonts.size.xs,
              borderColor: brand.secondary,
              color: brand.secondary,
            }}
          >
            <Cloud size={13} />
            <span>Remote HTTPS (attendsure.app)</span>
          </button>
          {configuredLocalUrl && (
            <button
              type="button"
              disabled={testing}
              onClick={() => setInputUrl(configuredLocalUrl)}
              style={{
                ...ui.btnSecondary,
                padding: '6px 12px',
                fontSize: fonts.size.xs,
              }}
            >
              <Wifi size={13} />
              <span>School Wi-Fi (LAN)</span>
            </button>
          )}
          <button
            type="button"
            disabled={testing}
            onClick={() => setInputUrl('http://127.0.0.1:8000')}
            style={{
              ...ui.btnSecondary,
              padding: '6px 12px',
              fontSize: fonts.size.xs,
            }}
          >
            <Wifi size={13} />
            <span>This Computer (Localhost :8000)</span>
          </button>
        </div>

        {/* URL Input */}
        <div>
          <label
            htmlFor="attendsure-server-url-input"
            style={{
              display: 'block',
              fontSize: fonts.size.xs,
              fontWeight: fonts.weight.extrabold,
              color: tokens.textPrimary,
              marginBottom: 6,
            }}
          >
            Server Address
          </label>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              border: `1.5px solid ${tokens.borderStrong}`,
              borderRadius: radius.md,
              backgroundColor: tokens.bgSurfaceSubtle,
              padding: '0 10px',
            }}
          >
            <Server size={15} color={tokens.textMuted} />
            <input
              id="attendsure-server-url-input"
              type="url"
              value={inputUrl}
              disabled={testing}
              onChange={(e) => setInputUrl(e.target.value)}
              placeholder="https://attendsure.app or http://192.168.100.9:8000"
              style={{
                width: '100%',
                border: 'none',
                outline: 'none',
                background: 'transparent',
                color: tokens.textPrimary,
                fontFamily: fonts.mono,
                fontSize: fonts.size.sm,
                padding: '10px 0',
              }}
            />
          </div>
          <div style={{ marginTop: 5, fontSize: fonts.size.xs, color: tokens.textMuted }}>
            Active server right now: <code style={{ fontFamily: fonts.mono }}>{resolveBaseUrl()}</code>
          </div>
        </div>

        {/* Live Status Banner */}
        {status && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '9px 12px',
              borderRadius: radius.md,
              backgroundColor: status.ok ? tokens.successLight : tokens.dangerLight,
              border: `1px solid ${status.ok ? brand.success : brand.danger}`,
              color: status.ok ? brand.success : brand.danger,
              fontSize: fonts.size.xs,
              fontWeight: fonts.weight.bold,
            }}
          >
            {status.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
            <span>{status.text}</span>
          </div>
        )}

        {/* Action Row */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            paddingTop: 6,
            borderTop: `1px solid ${tokens.borderSubtle}`,
          }}
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={testing}
            onClick={() => void handleResetAuto()}
            icon={<RefreshCw size={13} />}
          >
            Reset to Auto
          </Button>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button
              variant="secondary"
              size="sm"
              loading={testing}
              onClick={() => void handleTest()}
              icon={<Globe size={13} />}
            >
              Test Connection
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={testing}
              onClick={() => void handleSave()}
            >
              Save &amp; Apply
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ServerConnectionModal;
