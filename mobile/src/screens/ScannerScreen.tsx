// AttendSure Mobile - Scanner Screen
// File: D:\AttendSure\mobile\src\screens\ScannerScreen.tsx

/**
 * AttendSure Mobile - Dual-Mode Attendance & Verification Screen
 * Mode 1: Continuous Automatic Student QR Scanner (Built-In Back Camera) + Offline Queue Sync
 * Mode 2: On-Device Phone Lock + Ed25519 Asymmetric Phone Key Signature + Anti-Fake Campus GPS
 * File: mobile/src/screens/ScannerScreen.tsx
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  AppState,
  DeviceEventEmitter,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import * as Location from 'expo-location';
import * as Crypto from 'expo-crypto';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { useOfflineSync } from '../context/OfflineSyncContext';
import { useTeacherDutyLocation } from '../context/TeacherDutyLocationContext';
import { getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { canScanStudentQr, isSchoolLeader } from '../utils/permissions';
import { isCanceledError, resolveMediaUrl, showNotice } from '../utils/helpers';
import { getServerBaseUrl } from '../services/configService';
import { getOrCreateDeviceUuid } from '../services/deviceService';
import {
  enqueueOfflineQrScanDetailed,
  getCachedMobileClassLists,
  refreshMobileClassListCache,
  verifyMobileQrLocallyOffline,
} from '../services/offlineQueue';
import {
  playSoundFeedback,
  preloadSoundEffects,
  useSoundEffectsSetting,
} from '../utils/soundFeedback';
import { format12HourTime, getRealDeviceModel } from '../services/telemetryService';
import { acquirePreciseCampusLocation } from '../services/gpsPrecision';
import {
  cancelPhoneLockPrompt,
  checkPhoneLockCapability,
  verifyTeacherBiometricProof,
  type PhoneLockCapability,
} from '../services/biometricService';
import {
  getManilaParts,
  getServerNow,
  getServerNowMs,
  syncServerClockFromMs,
  toServerSyncedTimestampMs,
} from '../utils/formatters';
import { periodRunsOnJsDay } from '../services/scheduleAlarmService';
import StudentQrScannerMode, {
  type ClassOption,
  type ScanCardResult,
} from '../components/scanner/StudentQrScannerMode';
import TeacherCheckInMode, {
  type CheckInAction,
  type CheckInStep,
} from '../components/scanner/TeacherCheckInMode';

export const ATTENDANCE_UPDATED_EVENT = 'attendsure:attendance-updated';

export interface ScannerScreenProps {
  onBack?: () => void;
}

type ScannerMode = 'STUDENT_QR' | 'TEACHER_CHECKIN';

const makeUuid = (): string => {
  if (typeof Crypto.randomUUID === 'function') {
    return Crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

const withLocationTimeout = <T,>(promise: Promise<T>, timeoutMs: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('GPS_TIMEOUT')), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });

export const ScannerScreen: React.FC<ScannerScreenProps> = ({ onBack }) => {
  const insets = useSafeAreaInsets();
  const { user, refreshUser } = useAuth();
  const { palette, fonts } = useThemeMode();
  const { soundEffectsEnabled, toggleSoundEffects } = useSoundEffectsSetting();
  const { isOnline, isSyncing: syncingQr, pendingQrCount: queuedQrCount, syncNow } = useOfflineSync();
  const { liveCoords, setLocalOnDuty } = useTeacherDutyLocation();
  const liveCoordsRef = useRef(liveCoords);
  liveCoordsRef.current = liveCoords;
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const [permission, requestPermission] = useCameraPermissions();

  const allowStudentQr = canScanStudentQr(user);
  const canSwitchScannerScope = isSchoolLeader(user);
  const [scannerScope, setScannerScope] = useState<'MY_CLASSES' | 'ALL_CLASSES'>('MY_CLASSES');
  const [mode, setMode] = useState<ScannerMode>(allowStudentQr ? 'STUDENT_QR' : 'TEACHER_CHECKIN');
  const [serverBase, setServerBase] = useState<string>('');
  const [scanPhotoFailed, setScanPhotoFailed] = useState<boolean>(false);

  useEffect(() => {
    if (!allowStudentQr && mode === 'STUDENT_QR') {
      setMode('TEACHER_CHECKIN');
    }
  }, [allowStudentQr, mode]);

  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string | null>(null);
  const selectedClass = useMemo(
    () => classes.find((c) => c.period_key === selectedPeriodKey) || null,
    [classes, selectedPeriodKey]
  );
  const [qrBusy, setQrBusy] = useState<boolean>(false);
  const [lastScan, setLastScan] = useState<ScanCardResult | null>(null);

  const [checkInAction, setCheckInAction] = useState<CheckInAction>('TIME_IN');
  const [submittingCheckIn, setSubmittingCheckIn] = useState<boolean>(false);
  const [checkInStep, setCheckInStep] = useState<CheckInStep>('IDLE');
  const [lockCapability, setLockCapability] = useState<PhoneLockCapability | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Confirm with your phone lock inside the school boundary to record your Time In or Time Out. Zero face photos or fingerprint data are ever saved on the server.'
  );
  const [statusIsError, setStatusIsError] = useState<boolean>(false);
  const [lastCheckInTime, setLastCheckInTime] = useState<string | null>(null);

  const isMountedRef = useRef<boolean>(true);
  const abortRef = useRef<AbortController | null>(null);
  const recentQrMapRef = useRef<Map<string, number>>(new Map());
  const inFlightQrSetRef = useRef<Set<string>>(new Set());

  const phoneModelLabel = useMemo(() => getRealDeviceModel() || 'This Phone', []);

  const loadAssignedClasses = useCallback(async () => {
    const applyMappedList = (
      rawList: Array<{
        schedule_id: number | null;
        section_id?: number;
        is_homeroom_fallback?: boolean;
        section_name: string;
        subject_code: string;
        subject_title: string;
        time_display: string;
        day_of_week?: string;
      }>
    ) => {
      const todayJsDay = getManilaParts(getServerNow()).dayOfWeek;
      const mapped: ClassOption[] = rawList.map((item, idx) => {
        const isFallback = Boolean(item.is_homeroom_fallback || !item.schedule_id);
        const schedId = isFallback ? null : Number(item.schedule_id);
        const secId = Number(item.section_id || 0);
        return {
          period_key: isFallback ? `hr-${secId || idx}` : `cp-${schedId}`,
          schedule_id: schedId,
          section_id: secId || undefined,
          is_homeroom_fallback: isFallback,
          section_name: String(item.section_name || 'Section'),
          subject_code: String(item.subject_code || (isFallback ? 'ADV' : 'CLASS')),
          subject_title: String(item.subject_title || (isFallback ? 'Homeroom' : 'Class')),
          time_display: String(item.time_display || ''),
          day_of_week: String(item.day_of_week || 'ALL_WEEKDAYS'),
        };
      });
      const ordered: ClassOption[] = [
        ...mapped.filter((c) => periodRunsOnJsDay(c.day_of_week, todayJsDay)),
        ...mapped.filter((c) => !periodRunsOnJsDay(c.day_of_week, todayJsDay)),
      ];
      setClasses(ordered);
      setSelectedPeriodKey((prev) =>
        prev && ordered.some((c) => c.period_key === prev) ? prev : ordered[0]?.period_key || null
      );
    };

    const reqMode = canSwitchScannerScope && scannerScope === 'ALL_CLASSES' ? 'all' : 'mine';

    // Load locally cached class lists immediately so Airplane Mode shows assigned periods right away
    const [cachedPeriods, base] = await Promise.all([
      reqMode === 'mine' ? getCachedMobileClassLists().catch(() => []) : Promise.resolve([]),
      getServerBaseUrl().catch(() => ''),
    ]);
    if (!isMountedRef.current) return;
    if (base) setServerBase(base);
    if (cachedPeriods.length > 0) {
      applyMappedList(cachedPeriods);
    }

    // Refresh class lists + signed QR cache when online (always apply so removed assignments clear)
    const freshPeriods = await refreshMobileClassListCache({ mode: reqMode });
    if (!isMountedRef.current) return;
    applyMappedList(freshPeriods);
  }, [canSwitchScannerScope, scannerScope]);

  const refreshPhoneLockCapability = useCallback(() => {
    checkPhoneLockCapability()
      .then((info) => {
        if (isMountedRef.current) setLockCapability(info);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    if (allowStudentQr) {
      void loadAssignedClasses();
    } else {
      getServerBaseUrl()
        .then((base) => {
          if (isMountedRef.current && base) setServerBase(base);
        })
        .catch(() => {});
    }

    refreshPhoneLockCapability();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshPhoneLockCapability();
      }
    });

    return () => {
      isMountedRef.current = false;
      appStateSub.remove();
      abortRef.current?.abort();
      void cancelPhoneLockPrompt();
    };
  }, [loadAssignedClasses, allowStudentQr, refreshPhoneLockCapability]);

  useEffect(() => {
    void preloadSoundEffects();
  }, []);

  useEffect(() => {
    if (mode === 'TEACHER_CHECKIN') {
      refreshPhoneLockCapability();
    }
  }, [mode, refreshPhoneLockCapability]);

  useEffect(() => {
    if (mode === 'STUDENT_QR' && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [mode, permission, requestPermission]);

  const handleSyncQueuedScans = async () => {
    if (syncingQr) return;
    const res = await syncNow(true);
    if (!isMountedRef.current) return;
    showNotice(
      res.synced > 0 ? 'Saved Scans Uploaded' : 'Offline Sync Status',
      res.synced > 0
        ? `Uploaded ${res.synced} saved student scan(s). Remaining on phone: ${res.remaining}.`
        : res.errorMessage ||
            'Your phone is still offline. Saved scans remain safe on your phone and will sync automatically.'
    );
  };

  const handleStudentQrScanned = async (event: BarcodeScanningResult) => {
    if (mode !== 'STUDENT_QR') return;
    const rawQr = String(event.data || '').trim();
    if (!rawQr) return;

    const now = Date.now();
    recentQrMapRef.current.forEach((ts, key) => {
      if (now - ts > 10000) recentQrMapRef.current.delete(key);
    });

    const prevScanTs = recentQrMapRef.current.get(rawQr) || 0;
    if (now - prevScanTs < 3000 || inFlightQrSetRef.current.has(rawQr)) {
      return;
    }

    if (!selectedClass) {
      recentQrMapRef.current.set(rawQr, now);
      setLastScan({
        ok: false,
        studentName: 'Select a Class Period First',
        statusLabel: '',
        timestamp: format12HourTime(getServerNow()),
        photoUrl: null,
        errorDetail: 'Tap your active class pill above before scanning.',
      });
      void playSoundFeedback('qr_error');
      return;
    }

    const activePeriodId = selectedClass.is_homeroom_fallback ? null : selectedClass.schedule_id;
    const activeSectionId = selectedClass.section_id ?? null;

    recentQrMapRef.current.set(rawQr, now);
    inFlightQrSetRef.current.add(rawQr);
    setQrBusy(true);

    const scanUuid = makeUuid();
    const saveOfflineScanLocally = async () => {
      const offlineTime = format12HourTime(getServerNow());
      const localCheck = await verifyMobileQrLocallyOffline(
        rawQr,
        activePeriodId,
        undefined,
        activeSectionId
      );
      if (!isMountedRef.current) return;

      if (!localCheck.ok) {
        setScanPhotoFailed(false);
        setLastScan({
          ok: false,
          studentName: 'Card Could Not Be Verified',
          statusLabel: '',
          timestamp: offlineTime,
          photoUrl: null,
          errorDetail:
            localCheck.reason ||
            'Please scan an official AttendSure student QR ID for the selected class.',
        });
        void playSoundFeedback('qr_error');
        return;
      }

      const matched = localCheck.matchedStudent;
      const queued = await enqueueOfflineQrScanDetailed({
        client_event_id: scanUuid,
        client_scan_uuid: scanUuid,
        qr_token: rawQr,
        period_id: activePeriodId,
        student_lrn: matched?.lrn,
        student_name: matched?.full_name,
        section_name: localCheck.matchedSectionName,
        scan_type: 'CLASS_QR',
        scanned_at: getServerNow().toISOString(),
      });
      if (!isMountedRef.current) return;

      const resolvedPhoto = resolveMediaUrl(matched?.photo_url, serverBase);
      setScanPhotoFailed(false);
      setLastScan({
        ok: true,
        isDuplicate: queued.alreadyQueued,
        studentName: matched?.full_name || 'Saved on This Device',
        statusLabel: 'SAVED OFFLINE',
        timestamp: queued.alreadyQueued
          ? `${offlineTime} • Already saved on this phone`
          : `${offlineTime} • Saved on this phone — will sync automatically`,
        photoUrl: resolvedPhoto,
      });
      if (queued.alreadyQueued) {
        void playSoundFeedback('qr_duplicate');
      } else {
        void playSoundFeedback('qr_success');
      }
    };

    try {
      // Fast offline path in Airplane Mode: zero waiting for network timeouts
      if (!isOnline) {
        await saveOfflineScanLocally();
        return;
      }

      const scanPayload: Record<string, unknown> = {
        qr_text: rawQr,
        period_id: activePeriodId,
        client_event_id: scanUuid,
        client_scan_uuid: scanUuid,
      };
      const liveFix = liveCoordsRef.current;
      if (liveFix) {
        const liveFixAgeMs = Math.abs(
          getServerNowMs() - toServerSyncedTimestampMs(liveFix.timestampMs)
        );
        if (liveFixAgeMs <= 60_000) {
          scanPayload.latitude = Number(liveFix.latitude.toFixed(6));
          scanPayload.longitude = Number(liveFix.longitude.toFixed(6));
          if (liveFix.accuracy !== null && liveFix.accuracy !== undefined && Number.isFinite(liveFix.accuracy)) {
            scanPayload.accuracy = Number(liveFix.accuracy.toFixed(1));
          }
          scanPayload.is_mock_location = liveFix.mocked === true;
        }
      }
      const res = await apiClient.post(ENDPOINTS.ATTENDANCE_SCAN, scanPayload);
      if (!isMountedRef.current) return;

      const d = res.data || {};
      const resolvedPhoto = resolveMediaUrl(d.photo_url, serverBase);
      const scanTimestamp = String(d.scanned_at || '').trim() || format12HourTime(getServerNow());
      const duplicate = Boolean(d.is_duplicate);

      setScanPhotoFailed(false);
      setLastScan({
        ok: true,
        isDuplicate: duplicate,
        studentName: String(d.student_name || 'Student'),
        statusLabel: String(d.status || 'PRESENT'),
        timestamp: scanTimestamp,
        photoUrl: resolvedPhoto,
      });

      if (duplicate) {
        void playSoundFeedback('qr_duplicate');
      } else {
        void playSoundFeedback('qr_success');
      }

      DeviceEventEmitter.emit(ATTENDANCE_UPDATED_EVENT, {
        studentId: d.student_id,
        periodId: d.period_id || activePeriodId,
        status: d.status || 'PRESENT',
        scannedAt: scanTimestamp,
      });
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      const httpStatus = (err as { response?: { status?: number } })?.response?.status;
      const offlineTime = format12HourTime(getServerNow());

      // Save locally if offline OR if server is momentarily busy (429 / 5xx) so zero scans are ever lost
      if (!httpStatus || httpStatus === 429 || httpStatus >= 500) {
        await saveOfflineScanLocally();
      } else {
        setLastScan({
          ok: false,
          studentName: 'Card Could Not Be Verified',
          statusLabel: '',
          timestamp: offlineTime,
          photoUrl: null,
          errorDetail: getFriendlyErrorMessage(
            err,
            'We could not verify this QR card. Please ask the student for their official AttendSure QR ID.'
          ),
        });
        void playSoundFeedback('qr_error');
      }
    } finally {
      inFlightQrSetRef.current.delete(rawQr);
      if (isMountedRef.current) {
        setQrBusy(inFlightQrSetRef.current.size > 0);
      }
    }
  };

  const handleCancelTeacherCheckIn = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    void cancelPhoneLockPrompt();
    if (isMountedRef.current) {
      setSubmittingCheckIn(false);
      setCheckInStep('IDLE');
      setStatusIsError(false);
      setStatusMessage('Verification cancelled. Tap the button whenever you are ready to try again.');
    }
  }, []);

  // Mode 2: On-Device Lock + Ed25519 Asymmetric Signature + Challenge Nonce + Anti-Fake Campus GPS
  const handleTeacherBiometricCheckIn = async () => {
    if (submittingCheckIn) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSubmittingCheckIn(true);
    setStatusIsError(false);
    setCheckInStep('BIOMETRIC');
    setStatusMessage(
      lockCapability?.hasBiometric
        ? 'Step 1 of 3: Confirm your identity using your phone fingerprint or face lock...'
        : 'Step 1 of 3: Confirm your identity using your phone screen lock (PIN, Pattern, or Password)...'
    );

    try {
      // Request a mandatory short-lived single-use server challenge nonce and sync school server clock
      let serverChallengeNonce = '';
      try {
        const challengeRes = await apiClient.get<{ nonce?: string; server_time_ms?: number }>(
          ENDPOINTS.CAMPUS_CHECK_IN_CHALLENGE,
          { signal: controller.signal, timeout: 6000 }
        );
        if (challengeRes.data?.server_time_ms) {
          syncServerClockFromMs(challengeRes.data.server_time_ms);
        }
        if (challengeRes.data?.nonce) {
          serverChallengeNonce = String(challengeRes.data.nonce).trim();
        }
      } catch (challengeErr: unknown) {
        if (!isMountedRef.current || controller.signal.aborted) return;
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(
          getFriendlyErrorMessage(
            challengeErr,
            'Could not get a check-in security code from the school server. Check your internet connection and try again.'
          )
        );
        void playSoundFeedback('checkin_error');
        return;
      }

      if (!serverChallengeNonce) {
        if (!isMountedRef.current || controller.signal.aborted) return;
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(
          'Could not get a check-in security code from the school server. Please try again.'
        );
        void playSoundFeedback('checkin_error');
        return;
      }

      if (!isMountedRef.current || controller.signal.aborted) return;

      const userId = user?.id ?? user?.username ?? 'teacher';
      // Let biometricService sample synced getServerNowMs() AFTER the user completes phone unlock
      // so unlock wait time never consumes the server's 2-minute proof freshness window.
      const bioProof = await verifyTeacherBiometricProof(
        userId,
        checkInAction,
        serverChallengeNonce
      );
      if (!isMountedRef.current || controller.signal.aborted) return;

      if (!bioProof.ok || !bioProof.keyId || !bioProof.publicKeyHex || !bioProof.signatureHex) {
        const errMsg =
          bioProof.error ||
          'No screen lock is set on this phone. Please go to your phone Settings -> Lock screen and set a PIN, Pattern, or Fingerprint first.';
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(errMsg);
        void playSoundFeedback('checkin_error');
        showNotice('Phone Lock Verification Needed', errMsg);
        return;
      }

      setCheckInStep('GPS');
      setStatusMessage('Step 2 of 3: Checking live campus GPS signal...');

      // Check existing foreground permission first to avoid re-opening an OS permission dialog
      // right as the Android lock screen activity finishes.
      let permStatus = (
        await withLocationTimeout(Location.getForegroundPermissionsAsync(), 4000).catch(() => null)
      )?.status;
      if (permStatus !== 'granted') {
        permStatus = (
          await withLocationTimeout(Location.requestForegroundPermissionsAsync(), 10000).catch(
            () => null
          )
        )?.status;
      }
      if (!isMountedRef.current || controller.signal.aborted) return;

      if (permStatus !== 'granted') {
        const msg = 'Location permission is required to verify you are inside campus.';
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(msg);
        void playSoundFeedback('checkin_error');
        showNotice('Location Needed', 'Allow location access to verify school campus boundaries.');
        return;
      }

      // Reuse a shared GPS reading ONLY when it is both very fresh (<= 25s) and already sharp (<= 25m).
      // Otherwise run multi-sample BestForNavigation stabilization for maximum Time In / Time Out precision.
      const sharedFix = liveCoordsRef.current;
      const sharedFixAgeMs =
        sharedFix && sharedFix.timestampMs
          ? Math.abs(getServerNowMs() - toServerSyncedTimestampMs(sharedFix.timestampMs))
          : Infinity;

      let resolvedLat: number;
      let resolvedLon: number;
      let resolvedAcc: number | null;
      let resolvedSpeed: number | null;
      let resolvedMocked: boolean;
      let resolvedRawTimestampMs: number;

      if (
        sharedFix &&
        !sharedFix.mocked &&
        sharedFixAgeMs <= 25_000 &&
        sharedFix.accuracy !== null &&
        sharedFix.accuracy !== undefined &&
        sharedFix.accuracy <= 25
      ) {
        resolvedLat = sharedFix.latitude;
        resolvedLon = sharedFix.longitude;
        resolvedAcc = sharedFix.accuracy;
        resolvedSpeed = sharedFix.speed;
        resolvedMocked = false;
        resolvedRawTimestampMs = sharedFix.timestampMs;
      } else {
        const loc = await acquirePreciseCampusLocation();
        if (!isMountedRef.current || controller.signal.aborted) return;
        resolvedLat = loc.coords.latitude;
        resolvedLon = loc.coords.longitude;
        resolvedAcc =
          loc.coords.accuracy !== null &&
          loc.coords.accuracy !== undefined &&
          Number.isFinite(loc.coords.accuracy)
            ? loc.coords.accuracy
            : null;
        resolvedSpeed =
          loc.coords.speed !== null && loc.coords.speed !== undefined && loc.coords.speed >= 0
            ? loc.coords.speed
            : null;
        resolvedMocked = loc.mocked === true;
        resolvedRawTimestampMs = Math.round(loc.timestamp || Date.now());
      }

      if (resolvedMocked) {
        const msg =
          'A mock location setting is turned on. Please turn it off in phone Settings, then try again.';
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(msg);
        void playSoundFeedback('checkin_error');
        showNotice('Mock Location Active', msg);
        return;
      }

      const syncedFixTimestampMs = toServerSyncedTimestampMs(resolvedRawTimestampMs);
      const fixAgeSec = Math.abs(getServerNowMs() - syncedFixTimestampMs) / 1000;
      if (fixAgeSec > 90) {
        const msg =
          'Your GPS signal needs a quick refresh. Step near a window or outdoors and tap again.';
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(msg);
        void playSoundFeedback('checkin_error');
        showNotice('Refresh GPS Signal', msg);
        return;
      }

      if (resolvedAcc !== null && resolvedAcc > 250) {
        const msg =
          'Your GPS signal is weak right now. Step near a window or outdoors and try again.';
        setCheckInStep('IDLE');
        setStatusIsError(true);
        setStatusMessage(msg);
        void playSoundFeedback('checkin_error');
        showNotice('Weak GPS Signal', msg);
        return;
      }

      setCheckInStep('SAVING');
      setStatusMessage('Step 3 of 3: Verifying signed proof and saving your attendance...');

      const deviceId = await getOrCreateDeviceUuid();
      if (!isMountedRef.current || controller.signal.aborted) return;
      const deviceModel = getRealDeviceModel() || 'AttendSure Mobile';

      const res = await apiClient.post(
        ENDPOINTS.CAMPUS_CHECK_IN,
        {
          action: checkInAction,
          latitude: Number(resolvedLat.toFixed(6)),
          longitude: Number(resolvedLon.toFixed(6)),
          accuracy_meters: resolvedAcc !== null ? Number(resolvedAcc.toFixed(1)) : null,
          speed_mps: resolvedSpeed !== null ? Number(resolvedSpeed.toFixed(2)) : null,
          gps_timestamp_ms: syncedFixTimestampMs,
          device_id: deviceId,
          device_model: deviceModel,
          biometric_verified_on_device: true,
          biometric_key_id: bioProof.keyId,
          biometric_public_key: bioProof.publicKeyHex,
          biometric_key_algorithm: bioProof.keyAlgorithm || 'ED25519',
          biometric_signature: bioProof.signatureHex,
          ...(bioProof.nonce ? { biometric_nonce: bioProof.nonce } : {}),
          biometric_proof: bioProof.proofHash || bioProof.signatureHex.slice(0, 64),
          biometric_method: bioProof.biometricMethod || 'BIOMETRIC',
          biometric_timestamp_ms: bioProof.timestampMs || Math.round(getServerNowMs()),
          is_mock_location: false,
        },
        { signal: controller.signal, timeout: 12000 }
      );

      if (!isMountedRef.current || controller.signal.aborted) return;

      await setLocalOnDuty(checkInAction === 'TIME_IN');
      void playSoundFeedback('checkin_success');
      void refreshUser();

      const recordedAt = String(res.data?.recorded_at || '').trim() || format12HourTime(getServerNow());
      setLastCheckInTime(recordedAt);
      setCheckInStep('DONE');
      setStatusIsError(false);

      DeviceEventEmitter.emit(ATTENDANCE_UPDATED_EVENT, {
        teacherCheckIn: checkInAction,
        recordedAt,
      });

      const replyMsg =
        typeof res.data?.message === 'string' && res.data.message.trim()
          ? res.data.message.trim()
          : checkInAction === 'TIME_IN'
            ? bioProof.biometricMethod === 'BIOMETRIC'
              ? 'Time In verified: Phone fingerprint signature & campus GPS confirmed.'
              : 'Time In verified: Phone screen lock signature & campus GPS confirmed.'
            : 'Time Out verified. Campus GPS tracking paused.';

      setStatusMessage(replyMsg);
      showNotice(checkInAction === 'TIME_IN' ? 'Timed In' : 'Timed Out', replyMsg);
    } catch (err: unknown) {
      if (!isMountedRef.current || isCanceledError(err)) return;
      void playSoundFeedback('checkin_error');
      const friendly = getFriendlyErrorMessage(
        err,
        'Move closer to a window or step inside the school boundary with your paired phone to complete Time In / Out.'
      );
      setCheckInStep('IDLE');
      setStatusIsError(true);
      setStatusMessage(friendly);
      showNotice('Could Not Complete Check-In', friendly);
    } finally {
      if (isMountedRef.current) {
        setSubmittingCheckIn(false);
      }
    }
  };

  const hasBiometricSensor = Boolean(lockCapability?.hasBiometric);
  const stepActiveLabel =
    checkInStep === 'BIOMETRIC'
      ? hasBiometricSensor
        ? 'Confirming on Your Phone...'
        : 'Confirming Phone Screen Lock...'
      : checkInStep === 'GPS'
        ? 'Checking School Boundary...'
        : checkInStep === 'SAVING'
          ? 'Verifying Signed Attendance...'
          : checkInStep === 'DONE'
            ? `Saved at ${lastCheckInTime || format12HourTime(getServerNow())}`
            : lockCapability && !lockCapability.ready
              ? 'Screen Lock Not Set'
              : hasBiometricSensor
                ? 'Ready for Private Time In / Out'
                : lockCapability
                  ? 'Ready — Screen Lock Active'
                  : 'Checking Phone Security Lock...';

  const verifyButtonLabel = hasBiometricSensor
    ? checkInAction === 'TIME_IN'
      ? 'Verify Fingerprint & Time In'
      : 'Verify Fingerprint & Time Out'
    : checkInAction === 'TIME_IN'
      ? 'Verify Phone Lock & Time In'
      : 'Verify Phone Lock & Time Out';

  return (
    <View style={styles.container}>
      {/* Header + Dual-Tab Mode Switch */}
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
        <View style={styles.headerRow}>
          {onBack && (
            <TouchableOpacity
              style={styles.backCircle}
              onPress={onBack}
              activeOpacity={0.75}
              accessibilityLabel="Go back"
            >
              <Ionicons name="arrow-back" size={20} color={palette.onPrimary} />
            </TouchableOpacity>
          )}
          <View style={{ flex: 1, marginLeft: onBack ? 10 : 0 }}>
            <Text style={styles.headerEyebrow}>
              {mode === 'STUDENT_QR'
                ? 'AUTO QR SCANNER MODE'
                : hasBiometricSensor
                  ? 'PHONE BIOMETRIC + CAMPUS GPS'
                  : 'PHONE LOCK + CAMPUS GPS'}
            </Text>
            <Text style={styles.headerTitle}>
              {mode === 'STUDENT_QR' ? 'Student Camera QR Scan' : 'Teacher Time In / Out'}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.soundToggleBtn}
            onPress={() => void toggleSoundEffects()}
            activeOpacity={0.78}
            accessibilityRole="button"
            accessibilityLabel={
              soundEffectsEnabled ? 'Mute scanner sound effects' : 'Unmute scanner sound effects'
            }
          >
            <Ionicons
              name={soundEffectsEnabled ? 'volume-high-outline' : 'volume-mute-outline'}
              size={18}
              color={palette.onPrimary}
            />
          </TouchableOpacity>
        </View>

        {allowStudentQr && (
          <View style={styles.segmentWrap}>
            <TouchableOpacity
              style={[styles.segmentBtn, mode === 'STUDENT_QR' && styles.segmentBtnActive]}
              onPress={() => setMode('STUDENT_QR')}
              activeOpacity={0.85}
            >
              <Ionicons
                name="qr-code-outline"
                size={15}
                color={mode === 'STUDENT_QR' ? palette.primary : palette.onPrimary}
              />
              <Text
                style={[styles.segmentText, mode === 'STUDENT_QR' && styles.segmentTextActive]}
              >
                Student QR
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.segmentBtn, mode === 'TEACHER_CHECKIN' && styles.segmentBtnActive]}
              onPress={() => setMode('TEACHER_CHECKIN')}
              activeOpacity={0.85}
            >
              <Ionicons
                name="finger-print-outline"
                size={16}
                color={mode === 'TEACHER_CHECKIN' ? palette.primary : palette.onPrimary}
              />
              <Text
                style={[
                  styles.segmentText,
                  mode === 'TEACHER_CHECKIN' && styles.segmentTextActive,
                ]}
              >
                Teacher Time In / Out
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {mode === 'STUDENT_QR' ? (
        <StudentQrScannerMode
          bottomInset={insets.bottom}
          classes={classes}
          selectedPeriodKey={selectedPeriodKey}
          onSelectPeriod={setSelectedPeriodKey}
          canSwitchScope={canSwitchScannerScope}
          scannerScope={scannerScope}
          onChangeScope={setScannerScope}
          queuedQrCount={queuedQrCount}
          syncingQr={syncingQr}
          onSyncQueuedScans={() => void handleSyncQueuedScans()}
          cameraGranted={Boolean(permission?.granted)}
          onRequestCameraPermission={() => void requestPermission()}
          qrBusy={qrBusy}
          onBarcodeScanned={(res) => void handleStudentQrScanned(res)}
          lastScan={lastScan}
          scanPhotoFailed={scanPhotoFailed}
          onScanPhotoError={() => setScanPhotoFailed(true)}
        />
      ) : (
        <TeacherCheckInMode
          bottomInset={insets.bottom}
          checkInAction={checkInAction}
          onSelectAction={(act) => {
            setCheckInAction(act);
            if (checkInStep === 'DONE') setCheckInStep('IDLE');
          }}
          submittingCheckIn={submittingCheckIn}
          checkInStep={checkInStep}
          lockCapability={lockCapability}
          statusMessage={statusMessage}
          statusIsError={statusIsError}
          stepActiveLabel={stepActiveLabel}
          verifyButtonLabel={verifyButtonLabel}
          isPhoneBound={Boolean(user?.has_bound_device || user?.bound_device_id)}
          isBiometricLocked={Boolean(user?.has_biometric_enrolled)}
          hasAsymmetricKey={Boolean(user?.has_asymmetric_key)}
          phoneModelLabel={phoneModelLabel}
          onVerifyAndSubmit={() => void handleTeacherBiometricCheckIn()}
          onCancelCheckIn={handleCancelTeacherCheckIn}
        />
      )}
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    header: {
      backgroundColor: palette.headerBg,
      paddingHorizontal: 16,
      paddingBottom: 14,
      borderBottomLeftRadius: 24,
      borderBottomRightRadius: 24,
      gap: 10,
      flexShrink: 0,
    },
    headerRow: { flexDirection: 'row', alignItems: 'center' },
    backCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: palette.headerSurface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    soundToggleBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: palette.headerSurface,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 8,
    },
    headerEyebrow: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
      opacity: 0.8,
      letterSpacing: 0.8,
    },
    headerTitle: {
      fontSize: fonts.lg,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
      marginTop: 1,
    },
    segmentWrap: {
      flexDirection: 'row',
      backgroundColor: palette.headerSurface,
      borderRadius: 12,
      padding: 4,
      gap: 4,
    },
    segmentBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 8,
      borderRadius: 9,
    },
    segmentBtnActive: { backgroundColor: palette.surface },
    segmentText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    segmentTextActive: { color: palette.primary },
  });

export default ScannerScreen;
