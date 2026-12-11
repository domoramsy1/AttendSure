// AttendSure Mobile - Helpers
// File: D:\AttendSure\mobile\src\utils\helpers.ts

/**
 * AttendSure Mobile - Centralized Helpers (Alerts, Confirmations, Media URLs, GPS & Initials)
 * File: mobile/src/utils/helpers.ts
 */

import { Alert, Platform } from 'react-native';
import { isSafeUrl } from '../constants/theme';

export const isCanceledError = (err: unknown): boolean => {
  const e = err as { code?: string; name?: string };
  return e?.code === 'ERR_CANCELED' || e?.name === 'CanceledError' || e?.name === 'AbortError';
};

export const showNotice = (title: string, message: string): void => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(`${title}: ${message}`);
  } else {
    Alert.alert(title, message);
  }
};

export const confirmAction = (
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
  isDestructive = true
): void => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) {
      onConfirm();
    }
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: confirmLabel,
      style: isDestructive ? 'destructive' : 'default',
      onPress: onConfirm,
    },
  ]);
};

export const resolveMediaUrl = (
  raw: string | null | undefined,
  serverBase: string
): string | null => {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let candidate =
    trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')
      ? trimmed
      : serverBase
        ? `${serverBase.replace(/\/+$/, '')}/${trimmed.replace(/^\/+/, '')}`
        : '';

  // Rewrite local loopback media URLs onto the active remote Cloudflare HTTPS origin when needed
  if (
    candidate.startsWith('http://') &&
    serverBase &&
    serverBase.toLowerCase().startsWith('https://')
  ) {
    try {
      const mediaParsed = new URL(candidate);
      const mediaHost = mediaParsed.hostname.toLowerCase();
      if (
        (mediaHost === '127.0.0.1' || mediaHost === 'localhost') &&
        mediaParsed.pathname.startsWith('/media/')
      ) {
        candidate = `${serverBase.replace(/\/+$/, '')}${mediaParsed.pathname}${mediaParsed.search}`;
      }
    } catch {
      // Fall through to standard upgrade check below
    }
  }

  // Upgrade http:// media URLs to https:// when connected over Cloudflare Tunnel or an HTTPS server
  if (candidate.startsWith('http://')) {
    const lower = candidate.toLowerCase();
    const isTunnelHost =
      lower.includes('.trycloudflare.com/') || lower.includes('.ts.net/');
    let matchesHttpsServer = false;
    if (serverBase && serverBase.toLowerCase().startsWith('https://')) {
      try {
        const mediaParsed = new URL(candidate);
        const baseParsed = new URL(serverBase);
        matchesHttpsServer = mediaParsed.host.toLowerCase() === baseParsed.host.toLowerCase();
      } catch {
        matchesHttpsServer = false;
      }
    }
    if (isTunnelHost || matchesHttpsServer) {
      candidate = `https://${candidate.slice('http://'.length)}`;
    }
  }

  return isSafeUrl(candidate) ? candidate : null;
};

export const calculateDistanceMeters = (
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number => {
  const R = 6371000.0;
  const dLat = ((lat2 - lat1) * Math.PI) / 180.0;
  const dLon = ((lon2 - lon1) * Math.PI) / 180.0;
  const radLat1 = (lat1 * Math.PI) / 180.0;
  const radLat2 = (lat2 * Math.PI) / 180.0;
  const rawA =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(radLat1) * Math.cos(radLat2);
  const clampedA = Math.min(1, Math.max(0, rawA));
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
  return Math.round(R * c * 10) / 10;
};

export const formatDistanceMeters = (meters: number): string => {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${Math.round(meters)} m`;
};

export const getInitials = (name: string | null | undefined, fallback = 'S'): string => {
  const clean = String(name || '')
    .replace(/,/g, ' ')
    .trim();
  if (!clean) return fallback;
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return parts[0].slice(0, 2).toUpperCase();
};
