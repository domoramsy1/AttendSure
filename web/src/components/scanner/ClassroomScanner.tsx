// AttendSure Web - Classroom Scanner Component
// File: D:\AttendSure\web\src\components\scanner\ClassroomScanner.tsx

/**
 * AttendSure - Built-In Browser/Webcam Continuous QR Scanner & Real-Time Sync
 * File: web/src/components/scanner/ClassroomScanner.tsx
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import jsQR from 'jsqr';
import apiClient, { invalidateApiCache, peekApiCache } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import { isSafeImageUrl } from '../../theme/tokens';
import { formatDayOfWeekLabel, periodRunsToday } from '../../utils/scheduleAlarms';
import { formatTime12h, getManilaParts, getServerNow } from '../../utils/timeFormat';
import {
  playSoundFeedback,
  unlockSoundEffectsAudio,
  useSoundEffectsSetting,
} from '../../utils/soundFeedback';
import {
  enqueueDesktopOfflineScan,
  generateClientEventId,
  loadCachedDesktopClassLists,
  refreshDesktopClassListCache,
  useDesktopSyncStatus,
  verifyDesktopQrLocallyOffline,
  type CachedDesktopClassPeriod,
} from '../../utils/offlineSync';
import { ProfileAvatar } from '../common/ProfileAvatar';
import { ControlSwitch } from '../ui/ControlSwitch';
import { getCurrentUserFromStorage, isSchoolLeader } from '../../utils/permissions';
import {
  Camera,
  QrCode,
  Volume2,
  VolumeX,
  CheckCircle2,
  Info,
  X,
  CloudUpload,
  RefreshCw,
  ClipboardList,
} from 'lucide-react';

export interface ScannedStudent {
  student_id: number;
  student_name: string;
  lrn: string;
  section: string;
  status: string;
  scanned_at: string;
  photo_url?: string | null;
  is_duplicate?: boolean;
}

interface ClassPeriodOption {
  id: number;
  schedule_id?: number | null;
  section_id?: number | null;
  is_homeroom_fallback?: boolean;
  name: string;
  grade_level: string;
  subject_code: string;
  subject_title: string;
  time_display: string;
  day_of_week?: string;
}

const getPeriodOptionKey = (p: ClassPeriodOption): string =>
  p.is_homeroom_fallback ? `hr-${p.id}` : `cp-${p.schedule_id ?? p.id}`;

const prioritizePeriodsForToday = (list: ClassPeriodOption[], jsDay: number): ClassPeriodOption[] => {
  const todayList: ClassPeriodOption[] = [];
  const otherDaysList: ClassPeriodOption[] = [];
  for (const period of list) {
    if (periodRunsToday(period.day_of_week, jsDay)) {
      todayList.push(period);
    } else {
      otherDaysList.push(period);
    }
  }
  return [...todayList, ...otherDaysList];
};

const formatScannerPeriodOptionLabel = (period: ClassPeriodOption, runsToday: boolean): string => {
  const dayTag = formatDayOfWeekLabel(period.day_of_week);
  const timePart = period.time_display || 'Active';
  const scheduleTag = runsToday
    ? period.day_of_week && period.day_of_week !== 'ALL_WEEKDAYS'
      ? `${timePart} • ${dayTag}`
      : timePart
    : `${timePart} • ${dayTag} (Off-Day)`;
  return `${period.grade_level} - ${period.name} • ${period.subject_code || period.subject_title} (${scheduleTag})`;
};

export interface ClassroomScannerProps {
  onClose?: () => void;
  onOpenClassList?: () => void;
  isModal?: boolean;
  isServerOnline?: boolean;
}

const SCAN_CANVAS_WIDTH = 400;
const SCAN_CANVAS_HEIGHT = 300;
const SCAN_INTERVAL_MS = 66; // ~15 FPS continuous auto-scanner
const PREFERRED_CAMERA_KEY = 'attendsure_preferred_camera_id';

const MAX_QR_INPUT_LENGTH = 256;
const sanitizeQrInput = (raw: string): string =>
  String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .slice(0, MAX_QR_INPUT_LENGTH);

export const ClassroomScanner: React.FC<ClassroomScannerProps> = ({
  onClose,
  onOpenClassList,
  isModal = false,
  isServerOnline = true,
}) => {
  const { tokens, brand, fonts, ui } = useTheme();
  const { showAlert } = useAlert();
  const { isOnline, isSyncing: syncingOffline, pendingCount, syncNow } = useDesktopSyncStatus(isServerOnline);

  const currentUser = useMemo(() => getCurrentUserFromStorage(), []);
  const canSwitchScope = isSchoolLeader(currentUser);
  const [scannerScope, setScannerScope] = useState<'MY_CLASSES' | 'ALL_CLASSES'>('MY_CLASSES');
  const todayJsDay = useMemo(() => getManilaParts(getServerNow()).dayOfWeek, []);

  const warmPeriods = useMemo(() => {
    const localCached = loadCachedDesktopClassLists();
    const apiCached = peekApiCache<ClassPeriodOption[]>(API_ROUTES.attendance.classes);
    const summaryCached = peekApiCache<ClassPeriodOption[]>(API_ROUTES.attendance.classes, { summary: 1 });
    const source: ClassPeriodOption[] =
      localCached.length > 0
        ? localCached
        : Array.isArray(apiCached) && apiCached.length > 0
          ? apiCached
          : Array.isArray(summaryCached)
            ? summaryCached
            : [];
    const valid = source.filter((p) => p.id > 0);
    return prioritizePeriodsForToday(valid, todayJsDay);
  }, [todayJsDay]);

  const { soundEffectsEnabled: soundEnabled, toggleSoundEffects } = useSoundEffectsSetting();
  const [loading, setLoading] = useState(false);
  const [manualQrInput, setManualQrInput] = useState('');
  const [cameraRestartKey, setCameraRestartKey] = useState(0);
  const [availableCameras, setAvailableCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>(() => {
    try {
      return localStorage.getItem(PREFERRED_CAMERA_KEY) || '';
    } catch {
      return '';
    }
  });
  const [activeCameraId, setActiveCameraId] = useState<string>('');

  const [periods, setPeriods] = useState<ClassPeriodOption[]>(() => warmPeriods);
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string>(() =>
    warmPeriods.length > 0 ? getPeriodOptionKey(warmPeriods[0]) : ''
  );
  const selectedPeriod = useMemo(
    () => periods.find((p) => getPeriodOptionKey(p) === selectedPeriodKey) || null,
    [periods, selectedPeriodKey]
  );
  const selectedPeriodId = useMemo<number | null>(() => {
    if (!selectedPeriod || selectedPeriod.is_homeroom_fallback) return null;
    const rawId = selectedPeriod.schedule_id ?? selectedPeriod.id;
    return rawId && rawId > 0 ? rawId : null;
  }, [selectedPeriod]);
  const selectedSectionId = useMemo<number | null>(() => {
    if (!selectedPeriod) return null;
    const secId = Number(selectedPeriod.section_id || 0);
    return secId > 0 ? secId : null;
  }, [selectedPeriod]);
  const [activeStudent, setActiveStudent] = useState<ScannedStudent | null>(null);
  const [sessionList, setSessionList] = useState<ScannedStudent[]>([]);
  const [cameraMessage, setCameraMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const lastFrameDecodeTsRef = useRef(0);
  const recentScansMapRef = useRef<Map<string, number>>(new Map());
  const inFlightSetRef = useRef<Set<string>>(new Set());
  const processScanRef = useRef<(rawCode: string) => Promise<void>>(async () => {});
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    refreshDesktopClassListCache(controller.signal, {
      mode: canSwitchScope && scannerScope === 'ALL_CLASSES' ? 'all' : 'mine',
    })
      .then((cachedList: CachedDesktopClassPeriod[]) => {
        if (controller.signal.aborted || !mountedRef.current) return;
        const validList = prioritizePeriodsForToday(
          cachedList.filter((p) => p.id > 0),
          todayJsDay
        );
        setPeriods(validList);
        setSelectedPeriodKey((prev) =>
          prev && validList.some((p) => getPeriodOptionKey(p) === prev)
            ? prev
            : validList.length > 0
              ? getPeriodOptionKey(validList[0])
              : ''
        );
      })
      .catch(() => {});
    return () => controller.abort();
  }, [todayJsDay, canSwitchScope, scannerScope]);

  const syncOfflineScans = useCallback(async () => {
    const res = await syncNow();
    if (!mountedRef.current) return;
    if (res.offline) {
      showAlert({
        title: 'Still Offline',
        message: 'Saved scans remain safe on this computer and will upload automatically once internet returns.',
        type: 'warning',
      });
      return;
    }
    const summaryParts: string[] = [];
    if (res.syncedCount > 0) summaryParts.push(`${res.syncedCount} new scan(s) uploaded`);
    if (res.alreadySyncedCount > 0) summaryParts.push(`${res.alreadySyncedCount} already synced`);
    if (res.rejectedCount > 0) {
      summaryParts.push(
        `${res.rejectedCount} rejected${res.firstRejectionReason ? ` (${res.firstRejectionReason})` : ''}`
      );
    }
    showAlert({
      title: 'Offline Scans Synced',
      message: summaryParts.length > 0 ? summaryParts.join(' • ') + '.' : 'All attendance records are up to date.',
      type: res.rejectedCount > 0 && res.syncedCount === 0 ? 'warning' : 'success',
    });
  }, [syncNow, showAlert]);

  const handleProcessScan = useCallback(
    async (rawCode: string) => {
      const clean = sanitizeQrInput(rawCode).trim();
      if (!clean) return;

      const now = Date.now();
      recentScansMapRef.current.forEach((ts, k) => {
        if (now - ts > 10000) recentScansMapRef.current.delete(k);
      });
      if (
        now - (recentScansMapRef.current.get(clean) || 0) < 3000 ||
        inFlightSetRef.current.has(clean)
      ) {
        return;
      }

      recentScansMapRef.current.set(clean, now);
      inFlightSetRef.current.add(clean);
      setLoading(true);

      const scanUuid = generateClientEventId();
      const saveLocallyOffline = () => {
        const localCheck = verifyDesktopQrLocallyOffline(
          clean,
          selectedPeriodId && selectedPeriodId > 0 ? selectedPeriodId : null,
          selectedSectionId
        );
        if (!localCheck.ok) {
          playSoundFeedback('qr_error');
          showAlert({
            title: 'Could Not Verify QR Card Offline',
            message: localCheck.reason || 'Please scan an official AttendSure student QR ID.',
            type: 'warning',
          });
          return;
        }

        const scannedAtIso = getServerNow().toISOString();
        const matched = localCheck.matchedStudent;
        const queued = enqueueDesktopOfflineScan({
          client_event_id: scanUuid,
          qr_token: clean,
          period_id: selectedPeriodId && selectedPeriodId > 0 ? selectedPeriodId : null,
          student_lrn: matched?.lrn,
          student_name: matched?.full_name,
          section_name: localCheck.matchedSectionName,
          scanned_at: scannedAtIso,
        });

        const offlineStudent: ScannedStudent = {
          student_id: matched?.student_id || 0,
          student_name: matched?.full_name || 'Saved on This Device',
          lrn: matched?.lrn || 'Offline',
          section: localCheck.matchedSectionName || 'Selected Class',
          status: 'SAVED OFFLINE',
          scanned_at: queued.entry.scanned_at,
          photo_url: isSafeImageUrl(matched?.photo_url) ? matched?.photo_url : null,
          is_duplicate: queued.alreadyQueued,
        };

        setActiveStudent(offlineStudent);
        if (!queued.alreadyQueued) {
          setSessionList((prev) => [
            offlineStudent,
            ...prev.filter((p) => p.lrn !== offlineStudent.lrn || offlineStudent.lrn === 'Offline'),
          ]);
        }
        playSoundFeedback(queued.alreadyQueued ? 'qr_duplicate' : 'qr_success');
      };

      try {
        if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          saveLocallyOffline();
          return;
        }

        const res = await apiClient.post(API_ROUTES.attendance.scan, {
          qr_text: clean,
          period_id: selectedPeriodId && selectedPeriodId > 0 ? selectedPeriodId : undefined,
          client_event_id: scanUuid,
          client_scan_uuid: scanUuid,
        });
        if (!mountedRef.current) return;

        const d = res.data || {};
        const item: ScannedStudent = {
          student_id: d.student_id,
          student_name: d.student_name,
          lrn: d.lrn,
          section: d.section,
          status: d.status || 'PRESENT',
          scanned_at: d.scanned_at,
          photo_url: isSafeImageUrl(d.photo_url) ? d.photo_url : null,
          is_duplicate: Boolean(d.is_duplicate),
        };

        setActiveStudent(item);
        invalidateApiCache();
        window.dispatchEvent(new CustomEvent('attendsure:attendance-updated', { detail: item }));

        playSoundFeedback(item.is_duplicate ? 'qr_duplicate' : 'qr_success');
        if (!item.is_duplicate) {
          setSessionList((prev) => [item, ...prev.filter((p) => p.lrn !== item.lrn)]);
        }
      } catch (err: unknown) {
        const netErr = err as { name?: string; code?: string; response?: unknown };
        if (
          !mountedRef.current ||
          netErr?.name === 'CanceledError' ||
          netErr?.name === 'AbortError' ||
          netErr?.code === 'ERR_CANCELED'
        ) {
          return;
        }
        if (!netErr?.response) {
          saveLocallyOffline();
        } else {
          playSoundFeedback('qr_error');
          showAlert({ title: 'Could Not Verify QR Card', message: extractApiError(err), type: 'warning' });
        }
      } finally {
        inFlightSetRef.current.delete(clean);
        if (mountedRef.current) {
          setLoading(inFlightSetRef.current.size > 0);
          setManualQrInput('');
        }
      }
    },
    [selectedPeriodId, selectedSectionId, showAlert, isOnline]
  );

  useEffect(() => {
    processScanRef.current = handleProcessScan;
  }, [handleProcessScan]);

  useEffect(() => {
    setCameraMessage(null);

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const portSuffix = window.location.port ? `:${window.location.port}` : '';
      setCameraMessage(
        `Browser camera access requires HTTPS or localhost (${window.location.origin}). Open http://localhost${portSuffix} to enable your built-in camera, or verify a signed QR string below.`
      );
      return;
    }

    let active = true;
    const startCameraStream = async () => {
      let stream: MediaStream;
      const preferredConstraints: MediaTrackConstraints = selectedCameraId
        ? { deviceId: { exact: selectedCameraId }, width: { ideal: 640 }, height: { ideal: 480 } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } };
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: preferredConstraints,
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      if (!active) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      // Refresh available webcams after permission is granted so teachers can switch built-in vs USB cameras
      if (navigator.mediaDevices?.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            if (!active) return;
            const cams = devices.filter((d) => d.kind === 'videoinput');
            setAvailableCameras(cams);
            if (cams.length > 0) {
              const activeTrackDeviceId = stream.getVideoTracks()[0]?.getSettings?.().deviceId || '';
              if (activeTrackDeviceId && cams.some((c) => c.deviceId === activeTrackDeviceId)) {
                setActiveCameraId(activeTrackDeviceId);
              }
            }
          })
          .catch(() => {});
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      canvas.width = SCAN_CANVAS_WIDTH;
      canvas.height = SCAN_CANVAS_HEIGHT;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const scanFrame = (timestamp: number) => {
        if (!active) return;
        const video = videoRef.current;
        if (
          timestamp - lastFrameDecodeTsRef.current >= SCAN_INTERVAL_MS &&
          video &&
          ctx &&
          video.readyState >= video.HAVE_ENOUGH_DATA &&
          video.videoWidth > 0 &&
          video.videoHeight > 0
        ) {
          lastFrameDecodeTsRef.current = timestamp;
          ctx.drawImage(video, 0, 0, SCAN_CANVAS_WIDTH, SCAN_CANVAS_HEIGHT);
          const imageData = ctx.getImageData(0, 0, SCAN_CANVAS_WIDTH, SCAN_CANVAS_HEIGHT);
          const decoded = jsQR(imageData.data, SCAN_CANVAS_WIDTH, SCAN_CANVAS_HEIGHT, {
            inversionAttempts: 'attemptBoth',
          });

          if (decoded?.data) {
            void processScanRef.current(decoded.data);
          }
        }
        if (active) {
          frameRef.current = requestAnimationFrame(scanFrame);
        }
      };

      frameRef.current = requestAnimationFrame(scanFrame);
    };

    startCameraStream().catch((err: unknown) => {
      if (!active) return;
      const errName = (err as { name?: string })?.name || '';
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setCameraMessage('No built-in camera was detected on this device.');
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setCameraMessage(
          'Your camera is currently in use by another app. Close the other app and click Retry Camera.'
        );
      } else {
        setCameraMessage(
          window.attendSureDesktop?.isDesktopApp
            ? 'Camera permission was blocked. Allow camera access in Windows Privacy & Security settings, then click Retry Camera.'
            : 'Camera permission was blocked. Allow camera access in your browser address bar, then click Retry Camera.'
        );
      }
    });

    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    };
  }, [cameraRestartKey, selectedCameraId]);

  return (
    <div
      style={
        isModal
          ? {
              position: 'fixed',
              inset: 0,
              zIndex: 9999,
              backgroundColor: 'rgba(15,23,42,0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 16,
            }
          : { width: '100%' }
      }
    >
      <div style={{ ...ui.card, padding: 0, overflow: 'hidden', width: '100%', maxWidth: isModal ? 900 : '100%' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            padding: '12px 18px',
            borderBottom: `1px solid ${tokens.borderSubtle}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                padding: '6px 12px',
                borderRadius: 8,
                backgroundColor: tokens.primaryLight,
                color: brand.primary,
                fontSize: '0.78rem',
                fontWeight: 800,
              }}
            >
              <Camera size={15} />
              <span>Auto QR Scanner</span>
            </div>

            {canSwitchScope && (
              <ControlSwitch<'MY_CLASSES' | 'ALL_CLASSES'>
                options={[
                  { value: 'MY_CLASSES', label: 'My Classes' },
                  { value: 'ALL_CLASSES', label: 'All Classes' },
                ]}
                value={scannerScope}
                onChange={setScannerScope}
                size="sm"
                ariaLabel="Scanner Class Scope"
              />
            )}

            {periods.length > 0 ? (
              <select
                aria-label="Select class period"
                value={selectedPeriodKey}
                onChange={(e) => setSelectedPeriodKey(e.target.value)}
                style={{ ...ui.input, width: 'auto', minWidth: 0, maxWidth: '100%', padding: '6px 10px' }}
              >
                {(() => {
                  const todayPeriods = periods.filter((p) => periodRunsToday(p.day_of_week, todayJsDay));
                  const otherDayPeriods = periods.filter((p) => !periodRunsToday(p.day_of_week, todayJsDay));
                  if (todayPeriods.length > 0 && otherDayPeriods.length > 0) {
                    return (
                      <>
                        <optgroup label="Scheduled Today">
                          {todayPeriods.map((p) => {
                            const optKey = getPeriodOptionKey(p);
                            return (
                              <option key={optKey} value={optKey}>
                                {formatScannerPeriodOptionLabel(p, true)}
                              </option>
                            );
                          })}
                        </optgroup>
                        <optgroup label="Other Days (Make-Up)">
                          {otherDayPeriods.map((p) => {
                            const optKey = getPeriodOptionKey(p);
                            return (
                              <option key={optKey} value={optKey}>
                                {formatScannerPeriodOptionLabel(p, false)}
                              </option>
                            );
                          })}
                        </optgroup>
                      </>
                    );
                  }
                  return periods.map((p) => {
                    const optKey = getPeriodOptionKey(p);
                    return (
                      <option key={optKey} value={optKey}>
                        {formatScannerPeriodOptionLabel(p, periodRunsToday(p.day_of_week, todayJsDay))}
                      </option>
                    );
                  });
                })()}
              </select>
            ) : (
              <span style={{ fontSize: '0.78rem', color: tokens.textMuted, fontWeight: 600 }}>
                {canSwitchScope && scannerScope === 'MY_CLASSES'
                  ? 'No personal classes assigned — switch to All Classes to scan school sections.'
                  : 'No assigned class periods found for your account.'}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {availableCameras.length > 1 && (
              <select
                aria-label="Select camera"
                value={selectedCameraId || activeCameraId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedCameraId(nextId);
                  setActiveCameraId(nextId);
                  try {
                    localStorage.setItem(PREFERRED_CAMERA_KEY, nextId);
                  } catch {
                    // Ignore storage quota or private-mode errors
                  }
                }}
                style={{ ...ui.input, width: 'auto', maxWidth: 190, padding: '6px 10px', fontSize: '0.76rem' }}
                title="Switch between built-in and external webcam"
              >
                {availableCameras.map((cam, idx) => (
                  <option key={cam.deviceId || idx} value={cam.deviceId}>
                    {cam.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}

            {pendingCount > 0 && (
              <button type="button" onClick={syncOfflineScans} disabled={syncingOffline} style={ui.btnPrimary}>
                <CloudUpload size={14} />{' '}
                {syncingOffline ? `Syncing ${pendingCount}...` : `Sync Offline (${pendingCount})`}
              </button>
            )}

            {onOpenClassList && (
              <button
                type="button"
                onClick={onOpenClassList}
                style={ui.btnSecondary}
                title="Mark attendance manually if a student forgot their QR ID card"
              >
                <ClipboardList size={14} color={brand.primary} /> Manual Class List
              </button>
            )}

            <button
              type="button"
              onClick={() => setCameraRestartKey((k) => k + 1)}
              style={ui.btnSecondary}
              title="Restart built-in camera"
            >
              <RefreshCw size={14} /> Retry Camera
            </button>

            <button
              type="button"
              onClick={() => {
                unlockSoundEffectsAudio();
                const willEnable = !soundEnabled;
                toggleSoundEffects();
                if (willEnable) playSoundFeedback('qr_success', { force: true });
              }}
              style={ui.btnSecondary}
              title={soundEnabled ? 'Mute scanner sound effects' : 'Unmute scanner sound effects'}
              aria-label={soundEnabled ? 'Mute scanner sound effects' : 'Unmute scanner sound effects'}
            >
              {soundEnabled ? <Volume2 size={14} color={brand.primary} /> : <VolumeX size={14} />}
              {soundEnabled ? 'Sound On' : 'Muted'}
            </button>

            {onClose && (
              <button
                type="button"
                aria-label="Close scanner"
                onClick={onClose}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: tokens.textMuted }}
              >
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
            gap: 16,
            padding: 'clamp(12px, 2.5vw, 18px)',
            backgroundColor: tokens.bgCanvas,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={ui.card}>
              {cameraMessage ? (
                <div style={{ ...ui.subtleBox, color: brand.warning, lineHeight: 1.5, fontSize: '0.80rem', fontWeight: 600 }}>
                  {cameraMessage}
                </div>
              ) : (
                <div
                  style={{
                    position: 'relative',
                    height: 270,
                    backgroundColor: tokens.darkSurface,
                    borderRadius: 10,
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <video ref={videoRef} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <div
                    style={{
                      position: 'absolute',
                      width: 185,
                      height: 185,
                      border: `3px solid ${loading ? brand.success : brand.primary}`,
                      borderRadius: 14,
                      pointerEvents: 'none',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 10,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      backgroundColor: 'rgba(15,23,42,0.78)',
                      color: tokens.darkText,
                      padding: '4px 12px',
                      borderRadius: 999,
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    Auto-Scanner Active • Place QR ID in frame
                  </div>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleProcessScan(manualQrInput);
                }}
                style={{ display: 'flex', gap: 8, marginTop: 12 }}
              >
                <input
                  type="text"
                  maxLength={MAX_QR_INPUT_LENGTH}
                  value={manualQrInput}
                  onChange={(e) => setManualQrInput(sanitizeQrInput(e.target.value))}
                  placeholder="Or paste signed student QR code..."
                  style={{ ...ui.input, fontFamily: fonts.mono, fontSize: '0.78rem' }}
                />
                <button type="submit" disabled={loading || !manualQrInput.trim()} style={ui.btnPrimary}>
                  {loading ? '...' : 'Verify'}
                </button>
              </form>
            </div>

            {/* Scanned Student Card: Student Photo + Name (Status) + ONLY Timestamp below */}
            {activeStudent ? (
              <div
                style={{
                  ...ui.card,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 14,
                  backgroundColor: activeStudent.is_duplicate ? tokens.warningLight : tokens.successLight,
                  borderColor: activeStudent.is_duplicate ? brand.warning : brand.success,
                  borderWidth: 1.5,
                }}
              >
                <ProfileAvatar
                  photoUrl={activeStudent.photo_url}
                  name={activeStudent.student_name}
                  size={54}
                  iconSize={24}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: '0.98rem',
                      fontWeight: 900,
                      color: activeStudent.is_duplicate ? brand.warning : brand.success,
                    }}
                  >
                    {activeStudent.student_name} (
                    {activeStudent.is_duplicate ? `${activeStudent.status} • ALREADY SCANNED` : activeStudent.status})
                  </div>
                  <div
                    style={{
                      fontSize: '0.82rem',
                      fontWeight: 800,
                      color: tokens.textPrimary,
                      fontFamily: fonts.mono,
                      marginTop: 3,
                    }}
                  >
                    {formatTime12h(activeStudent.scanned_at, { includeSeconds: true })}
                  </div>
                </div>
              </div>
            ) : (
              <div
                style={{
                  ...ui.card,
                  borderStyle: 'dashed',
                  borderColor: tokens.borderStrong,
                  textAlign: 'center',
                  padding: 24,
                }}
              >
                <QrCode size={30} color={tokens.textMuted} style={{ margin: '0 auto 6px', display: 'block' }} />
                <div style={{ fontSize: '0.80rem', fontWeight: 700, color: tokens.textSecondary }}>
                  Auto-Scanner Ready — Hold Student QR ID in Front of Camera
                </div>
              </div>
            )}
          </div>

          <div style={{ ...ui.card, padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                padding: '12px 16px',
                borderBottom: `1px solid ${tokens.borderSubtle}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <strong style={{ fontSize: '0.82rem', color: tokens.textPrimary }}>SESSION SCANS ({sessionList.length})</strong>
              {sessionList.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSessionList([])}
                  style={{ background: 'none', border: 'none', color: brand.danger, fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer' }}
                >
                  Clear
                </button>
              )}
            </div>
            <div style={{ height: 340, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {sessionList.length === 0 ? (
                <div style={{ margin: 'auto', textAlign: 'center', color: tokens.textMuted, fontSize: '0.78rem', maxWidth: 260, lineHeight: 1.5 }}>
                  <Info size={22} style={{ margin: '0 auto 6px', display: 'block' }} />
                  No students scanned for this period yet. Hold a student QR ID in front of your camera to begin.
                </div>
              ) : (
                sessionList.map((item, idx) => (
                  <div
                    key={`${item.lrn}-${idx}`}
                    style={{ ...ui.subtleBox, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <ProfileAvatar photoUrl={item.photo_url} name={item.student_name} size={36} iconSize={16} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: '0.82rem', color: tokens.textPrimary }}>
                          {item.student_name}
                        </div>
                        <div style={{ fontSize: '0.72rem', fontFamily: fonts.mono, color: tokens.textSecondary, marginTop: 2 }}>
                          {formatTime12h(item.scanned_at, { includeSeconds: true })}
                        </div>
                      </div>
                    </div>
                    <span style={ui.badge(tokens.successLight, brand.success)}>
                      <CheckCircle2 size={11} /> {item.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ClassroomScanner;
