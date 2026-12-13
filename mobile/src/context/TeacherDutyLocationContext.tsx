// AttendSure Mobile - Single Shared Teacher Duty GPS Context
// File: D:\AttendSure\mobile\src\context\TeacherDutyLocationContext.tsx

/**
 * Runs one shared GPS watcher and one heartbeat timer for the whole app.
 * Saves phone battery, blocks sudden indoor GPS jumps, and keeps
 * Dashboard, Geofence, and Scanner screens in sync.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, DeviceEventEmitter, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { apiClient, isDeviceConnected } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from './AuthContext';
import { getFriendlyErrorMessage } from '../constants/theme';
import { calculateDistanceMeters } from '../utils/helpers';
import {
  getManilaDateString,
  getServerNow,
  getServerNowMs,
  toServerSyncedTimestampMs,
  toTimeInputValue,
} from '../utils/formatters';
import {
  GEOFENCE_CACHE_KEY,
  isTeacherOnDutyStored,
  setTeacherOnDutyFlag,
  setUiForegroundMounted,
  startTeacherBackgroundTracking,
  stopTeacherBackgroundTracking,
  syncNativeCampusGeofenceRegion,
} from '../services/backgroundLocation';
import {
  ADAPTIVE_PING_INTERVAL_MS,
  format12HourTime,
  sendLiveHeartbeat,
} from '../services/telemetryService';
import { teacherGpsJumpFilter } from '../services/gpsJumpFilter';
import type { TeacherPhoneHealthFields } from '../utils/alertLabels';

export interface LiveGpsCoords {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  mocked: boolean;
  timestampMs: number;
  timestamp: string;
}

export interface CampusBoundarySnapshot {
  today_date?: string;
  campus_name: string;
  latitude: number | null;
  longitude: number | null;
  radius_meters: number;
  loafing_grace_minutes: number;
  duty_start_time: string;
  duty_end_time: string;
}

export interface LiveTeacherOverviewRow extends TeacherPhoneHealthFields {
  id?: number;
  teacher_id?: number;
  user_id?: number;
  employee_id?: string;
  teacher_name?: string;
  full_name?: string;
  department?: string;
  photo?: string | null;
  photo_url?: string | null;
  is_clocked_in?: boolean;
  has_timed_out?: boolean;
  time_in?: string | null;
  time_out?: string | null;
  is_inside?: boolean;
  is_online?: boolean;
  has_signal_lost?: boolean;
  zone_status?: string;
  status?: string;
  distance_meters?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  last_seen?: string;
  has_bound_device?: boolean;
  is_device_bound?: boolean;
  bound_device_id?: string | null;
}

export interface TeacherDutyLocationValue {
  liveCoords: LiveGpsCoords | null;
  boundary: CampusBoundarySnapshot | null;
  liveTeachers: LiveTeacherOverviewRow[];
  isOnDuty: boolean;
  hasTimedOutToday: boolean;
  zoneStatus: string;
  distanceMeters: number | null;
  isInsideCampus: boolean | null;
  accuracyMeters: number | null;
  mockBlocked: boolean;
  gpsError: string | null;
  lastPingTime: string;
  pinging: boolean;
  loadingOverview: boolean;
  refreshCampusOverview: (force?: boolean) => Promise<boolean>;
  checkCampusNow: (force?: boolean) => Promise<void>;
  setLocalOnDuty: (nextOnDuty: boolean) => Promise<void>;
}

type HeartbeatServerReply = {
  ignored?: boolean;
  saved?: boolean;
  isQueuedOffline?: boolean;
  distance_meters?: number | null;
  zone_status?: string;
  is_clocked_in?: boolean;
  in_grace_period?: boolean;
  message?: string;
};

const OVERVIEW_DEDUPE_MS = 2500;
const LAST_KNOWN_MAX_AGE_MS = 60_000;
const LAST_KNOWN_MAX_ACCURACY_METERS = 250;

const TeacherDutyLocationContext = createContext<TeacherDutyLocationValue | undefined>(undefined);

const getLocalTodayStr = (): string => getManilaDateString(getServerNow());

const parseBoundarySnapshot = (raw: Record<string, unknown>): CampusBoundarySnapshot => {
  const lat = raw.latitude !== null && raw.latitude !== undefined ? Number(raw.latitude) : null;
  const lon = raw.longitude !== null && raw.longitude !== undefined ? Number(raw.longitude) : null;
  const radius = Number(raw.radius_meters);
  const grace = Number(raw.loafing_grace_minutes);

  return {
    today_date: typeof raw.today_date === 'string' ? raw.today_date : undefined,
    campus_name:
      (typeof raw.campus_name === 'string' && raw.campus_name.trim()) ||
      (typeof raw.name === 'string' && raw.name.trim()) ||
      'Main School Campus',
    latitude: lat !== null && Number.isFinite(lat) ? lat : null,
    longitude: lon !== null && Number.isFinite(lon) ? lon : null,
    radius_meters: Number.isFinite(radius) && radius > 0 ? radius : 150,
    loafing_grace_minutes: Number.isFinite(grace) && grace >= 0 ? grace : 10,
    duty_start_time: toTimeInputValue(
      typeof raw.duty_start_time === 'string' ? raw.duty_start_time : undefined,
      '07:30'
    ),
    duty_end_time: toTimeInputValue(
      typeof raw.duty_end_time === 'string' ? raw.duty_end_time : undefined,
      '16:30'
    ),
  };
};

const toLiveCoords = (position: Location.LocationObject): LiveGpsCoords => ({
  latitude: position.coords.latitude,
  longitude: position.coords.longitude,
  accuracy:
    typeof position.coords.accuracy === 'number' && Number.isFinite(position.coords.accuracy)
      ? position.coords.accuracy
      : null,
  speed:
    typeof position.coords.speed === 'number' &&
    Number.isFinite(position.coords.speed) &&
    position.coords.speed >= 0
      ? position.coords.speed
      : null,
  mocked: Boolean(position.mocked),
  timestampMs: Math.round(position.timestamp || Date.now()),
  timestamp: format12HourTime(getServerNow()),
});

export const TeacherDutyLocationProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const userRef = useRef(user);
  userRef.current = user;

  const [liveCoords, setLiveCoords] = useState<LiveGpsCoords | null>(null);
  const [boundary, setBoundary] = useState<CampusBoundarySnapshot | null>(null);
  const [liveTeachers, setLiveTeachers] = useState<LiveTeacherOverviewRow[]>([]);
  const [isOnDuty, setIsOnDuty] = useState<boolean>(false);
  const [hasTimedOutToday, setHasTimedOutToday] = useState<boolean>(false);
  const [zoneStatus, setZoneStatus] = useState<string>('OFF_DUTY');
  const [serverDistanceMeters, setServerDistanceMeters] = useState<number | null>(null);
  const [mockBlocked, setMockBlocked] = useState<boolean>(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [lastPingTime, setLastPingTime] = useState<string>('');
  const [pinging, setPinging] = useState<boolean>(false);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(true);
  const [isAppActive, setIsAppActive] = useState<boolean>(
    (AppState.currentState || 'active') === 'active'
  );

  const isMountedRef = useRef<boolean>(true);
  const appStateRef = useRef<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null | undefined) || 'active'
  );
  const isOnDutyRef = useRef<boolean>(false);
  isOnDutyRef.current = isOnDuty;
  const boundaryRef = useRef<CampusBoundarySnapshot | null>(null);
  boundaryRef.current = boundary;

  const anchorCoordsRef = useRef<LiveGpsCoords | null>(null);
  const lastHeartbeatSentRef = useRef<number>(0);
  const heartbeatPromiseRef = useRef<Promise<void> | null>(null);
  const overviewAbortRef = useRef<AbortController | null>(null);
  const overviewInFlightRef = useRef<Promise<boolean> | null>(null);
  const lastOverviewFetchRef = useRef<number>(0);
  const lastOverviewSuccessRef = useRef<number>(0);

  const applyStationaryFilter = useCallback((raw: LiveGpsCoords): LiveGpsCoords => {
    const anchor = anchorCoordsRef.current;
    if (!anchor) {
      anchorCoordsRef.current = raw;
      return raw;
    }

    const displacement = calculateDistanceMeters(
      anchor.latitude,
      anchor.longitude,
      raw.latitude,
      raw.longitude
    );

    if (displacement < 6) {
      const anchorAcc =
        anchor.accuracy !== null && anchor.accuracy !== undefined && Number.isFinite(anchor.accuracy)
          ? anchor.accuracy
          : null;
      const rawAcc =
        raw.accuracy !== null && raw.accuracy !== undefined && Number.isFinite(raw.accuracy)
          ? raw.accuracy
          : null;
      const incomingIsMuchSharper =
        rawAcc !== null &&
        (anchorAcc === null || rawAcc <= anchorAcc - 3 || rawAcc < anchorAcc * 0.8);

      const stabilized: LiveGpsCoords = incomingIsMuchSharper
        ? raw
        : {
            ...raw,
            latitude: anchor.latitude,
            longitude: anchor.longitude,
            accuracy: rawAcc ?? anchorAcc,
          };
      // Advance stored anchor timestamp/metadata while keeping sharpest coordinates
      anchorCoordsRef.current = stabilized;
      return stabilized;
    }

    anchorCoordsRef.current = raw;
    return raw;
  }, []);

  /**
   * Checks a raw GPS reading for fake/mock GPS and sudden indoor jumps.
   * Returns stabilized coordinates if trusted, or null if the reading should be ignored.
   */
  const acceptSafeGpsReading = useCallback(
    (raw: LiveGpsCoords, showWaitNote = false): LiveGpsCoords | null => {
      if (raw.mocked) {
        if (isMountedRef.current) {
          setMockBlocked(true);
          setGpsError(
            'A mock location app or setting is turned on. Turn it off in your phone settings to update your campus status.'
          );
        }
        return null;
      }

      const jumpDecision = teacherGpsJumpFilter.checkReading(
        {
          latitude: raw.latitude,
          longitude: raw.longitude,
          accuracyMeters: raw.accuracy ?? 50,
          recordedAtMs: toServerSyncedTimestampMs(raw.timestampMs),
        },
        getServerNowMs()
      );

      if (!jumpDecision.allowSend) {
        if (isMountedRef.current && showWaitNote) {
          setGpsError(jumpDecision.message);
        }
        return null;
      }

      const stabilized = applyStationaryFilter(raw);
      if (isMountedRef.current) {
        setLiveCoords(stabilized);
        setMockBlocked(false);
        setGpsError(null);
      }
      return stabilized;
    },
    [applyStationaryFilter]
  );

  const setLocalOnDuty = useCallback(async (nextOnDuty: boolean) => {
    isOnDutyRef.current = nextOnDuty;
    if (!nextOnDuty) {
      teacherGpsJumpFilter.reset();
    }
    if (isMountedRef.current) {
      setIsOnDuty(nextOnDuty);
      if (!nextOnDuty) {
        setZoneStatus('OFF_DUTY');
      }
    }
    // Persist duty state immediately; run background location permission/task setup asynchronously
    // so Android background-location dialogs never block Time In / Time Out completion.
    await AsyncStorage.setItem('attendsure_teacher_on_duty', nextOnDuty ? 'true' : 'false').catch(
      () => {}
    );
    const currentBoundary = boundaryRef.current;
    void setTeacherOnDutyFlag(
      nextOnDuty,
      currentBoundary && currentBoundary.latitude !== null && currentBoundary.longitude !== null
        ? {
            latitude: currentBoundary.latitude,
            longitude: currentBoundary.longitude,
            radius_meters: currentBoundary.radius_meters,
          }
        : null
    ).catch(() => {});
  }, []);

  const transmitDutyHeartbeat = useCallback(
    async (coords?: LiveGpsCoords | null, force = false): Promise<void> => {
      if (!isMountedRef.current || !userRef.current) return;
      if (!force && (!isOnDutyRef.current || appStateRef.current !== 'active')) {
        return;
      }
      if (heartbeatPromiseRef.current) {
        if (!force) {
          return;
        }
        await heartbeatPromiseRef.current.catch(() => {});
        if (!isMountedRef.current || !userRef.current) return;
      }

      const startedAt = Date.now();
      const cooldownToleranceMs = Math.max(0, ADAPTIVE_PING_INTERVAL_MS - 5000);
      if (
        !force &&
        lastHeartbeatSentRef.current !== 0 &&
        startedAt - lastHeartbeatSentRef.current < cooldownToleranceMs
      ) {
        return;
      }

      let runPromise: Promise<void> | null = null;
      runPromise = (async () => {
        try {
          let activeCoords = coords || anchorCoordsRef.current;
          const isCoordsStale =
            !activeCoords || Math.abs(Date.now() - activeCoords.timestampMs) > 60_000;

          if (force || isCoordsStale) {
            try {
              const { status } = await Location.requestForegroundPermissionsAsync();
              if (!isMountedRef.current) return;
              if (status !== 'granted') {
                setGpsError('Location permission is needed to check the school boundary.');
                return;
              }
              let loc: Location.LocationObject | null = null;
              try {
                loc = await Location.getCurrentPositionAsync({
                  accuracy: force ? Location.Accuracy.High : Location.Accuracy.Balanced,
                });
              } catch {
                loc = await Location.getLastKnownPositionAsync({
                  maxAge: 90_000,
                  requiredAccuracy: 250,
                }).catch(() => null);
              }
              if (!isMountedRef.current) return;

              if (loc) {
                const safeCoords = acceptSafeGpsReading(toLiveCoords(loc), force);
                if (!safeCoords) {
                  // Keep the last trusted reading only if still fresh; never send a bad jump
                  if (force) return;
                  if (!activeCoords || Math.abs(Date.now() - activeCoords.timestampMs) > 90_000) return;
                } else {
                  activeCoords = safeCoords;
                }
              } else if (!activeCoords || Math.abs(Date.now() - activeCoords.timestampMs) > 90_000) {
                return;
              }
            } catch (err: unknown) {
              if (isMountedRef.current && force) {
                setGpsError(getFriendlyErrorMessage(err, 'Waiting for GPS signal...'));
              }
              if (!activeCoords || Math.abs(Date.now() - activeCoords.timestampMs) > 90_000) return;
            }
          }

          if (!activeCoords) return;

          if (activeCoords.mocked) {
            if (isMountedRef.current) {
              setMockBlocked(true);
              setGpsError(
                'A mock location app or setting is turned on. Turn it off in your phone settings to update your campus status.'
              );
            }
            return;
          }

          if (!isOnDutyRef.current) {
            if (isMountedRef.current) {
              setZoneStatus('OFF_DUTY');
              setLastPingTime(format12HourTime(getServerNow()));
            }
            return;
          }

          const rawRes = await sendLiveHeartbeat(
            {
              latitude: activeCoords.latitude,
              longitude: activeCoords.longitude,
              accuracy: activeCoords.accuracy,
              speed: activeCoords.speed,
              mocked: false,
              timestampMs: activeCoords.timestampMs,
            },
            force
          );

          if (!isMountedRef.current) return;
          const res = rawRes as HeartbeatServerReply;

          // Stamp lastHeartbeatSentRef when accepted by server OR saved offline so we always keep the 2.5-min pace
          if (res.zone_status !== 'THROTTLED') {
            lastHeartbeatSentRef.current = startedAt;
            if (!res.isQueuedOffline) {
              setLastPingTime(format12HourTime(getServerNow()));
            }
          }

          // Do not overwrite duty or zone state when the server ignored a sudden GPS jump
          if (res.ignored) {
            if (force && res.message) {
              setGpsError(res.message);
            }
            return;
          }

          if (typeof res.distance_meters === 'number' && Number.isFinite(res.distance_meters)) {
            setServerDistanceMeters(Math.round(res.distance_meters));
          }

          if (res.zone_status && res.zone_status !== 'THROTTLED') {
            setZoneStatus(res.zone_status);
            const serverEndedDuty =
              res.is_clocked_in === false ||
              (res.zone_status === 'OFF_DUTY' && !res.in_grace_period && res.is_clocked_in !== true);
            if (serverEndedDuty) {
              await setLocalOnDuty(false);
            }
          }
        } catch (err: unknown) {
          if (!isMountedRef.current) return;
          const msg = getFriendlyErrorMessage(
            err,
            'Could not check your campus location right now.'
          );
          const lower = msg.toLowerCase();
          if (
            force ||
            lower.includes('lock') ||
            lower.includes('mismatch') ||
            lower.includes('permission') ||
            lower.includes('mock') ||
            lower.includes('jump')
          ) {
            setGpsError(msg);
          }
        } finally {
          if (heartbeatPromiseRef.current === runPromise) {
            heartbeatPromiseRef.current = null;
          }
        }
      })();

      heartbeatPromiseRef.current = runPromise;
      await runPromise;
    },
    [acceptSafeGpsReading, setLocalOnDuty]
  );

  const checkCampusNow = useCallback(
    async (force = true): Promise<void> => {
      if (!isMountedRef.current) return;
      setPinging(true);
      setGpsError(null);
      try {
        await transmitDutyHeartbeat(null, force);
      } finally {
        if (isMountedRef.current) setPinging(false);
      }
    },
    [transmitDutyHeartbeat]
  );

  const refreshCampusOverview = useCallback(async (force = false): Promise<boolean> => {
    const activeUser = userRef.current;
    if (!activeUser) return false;

    const online = await isDeviceConnected();
    if (!online) {
      const storedDuty = await isTeacherOnDutyStored().catch(() => isOnDutyRef.current);
      if (isMountedRef.current) {
        isOnDutyRef.current = storedDuty;
        setIsOnDuty(storedDuty);
        setLoadingOverview(false);
      }
      return storedDuty;
    }

    const now = Date.now();
    if (overviewInFlightRef.current && now - lastOverviewFetchRef.current < OVERVIEW_DEDUPE_MS) {
      return overviewInFlightRef.current;
    }
    if (!force && lastOverviewFetchRef.current > 0 && now - lastOverviewFetchRef.current < OVERVIEW_DEDUPE_MS) {
      return isOnDutyRef.current;
    }
    if (
      !force &&
      lastOverviewSuccessRef.current > 0 &&
      now - lastOverviewSuccessRef.current < OVERVIEW_DEDUPE_MS
    ) {
      return isOnDutyRef.current;
    }

    overviewAbortRef.current?.abort();
    const controller = new AbortController();
    overviewAbortRef.current = controller;
    lastOverviewFetchRef.current = now;

    let requestPromise: Promise<boolean> | null = null;
    requestPromise = (async (): Promise<boolean> => {
      try {
        const [overviewRes, storedDuty] = await Promise.all([
          apiClient.get(ENDPOINTS.CAMPUS_OVERVIEW, { signal: controller.signal }).catch(() => null),
          isTeacherOnDutyStored(),
        ]);

        if (!isMountedRef.current || controller.signal.aborted) return storedDuty;

        let effectiveDuty = storedDuty;
        if (overviewRes?.data && typeof overviewRes.data === 'object') {
          lastOverviewSuccessRef.current = Date.now();
          const d = overviewRes.data as Record<string, unknown>;
          const nextBoundary = parseBoundarySnapshot(d);
          setBoundary((prev) => {
            if (
              prev &&
              prev.today_date === nextBoundary.today_date &&
              prev.campus_name === nextBoundary.campus_name &&
              prev.latitude === nextBoundary.latitude &&
              prev.longitude === nextBoundary.longitude &&
              prev.radius_meters === nextBoundary.radius_meters &&
              prev.loafing_grace_minutes === nextBoundary.loafing_grace_minutes &&
              prev.duty_start_time === nextBoundary.duty_start_time &&
              prev.duty_end_time === nextBoundary.duty_end_time
            ) {
              return prev;
            }
            return nextBoundary;
          });
          AsyncStorage.setItem(GEOFENCE_CACHE_KEY, JSON.stringify(d)).catch(() => {});

          const rows: LiveTeacherOverviewRow[] = Array.isArray(d.teacher_list)
            ? (d.teacher_list as LiveTeacherOverviewRow[])
            : [];
          setLiveTeachers(rows);

          const todayStr = getLocalTodayStr();
          const isToday = !nextBoundary.today_date || nextBoundary.today_date === todayStr;
          if (isToday) {
            const ownRow =
              rows.find(
                (t) =>
                  (activeUser.teacher_id &&
                    (Number(t.teacher_id) === Number(activeUser.teacher_id) ||
                      Number(t.id) === Number(activeUser.teacher_id))) ||
                  (activeUser.id && t.user_id && Number(t.user_id) === Number(activeUser.id)) ||
                  (activeUser.employee_id &&
                    t.employee_id &&
                    String(t.employee_id).toLowerCase() === String(activeUser.employee_id).toLowerCase())
              ) ||
              (rows.length === 1 && String(activeUser.role || '').toUpperCase() === 'TEACHER'
                ? rows[0]
                : undefined);

            if (ownRow) {
              const timedOut = Boolean(ownRow.has_timed_out || (ownRow.time_in && ownRow.time_out));
              const clockedIn =
                !timedOut && Boolean(ownRow.is_clocked_in || (ownRow.time_in && !ownRow.time_out));
              effectiveDuty = clockedIn;
              setHasTimedOutToday(timedOut);
              if (ownRow.zone_status) {
                setZoneStatus(ownRow.zone_status);
              }
            }
          }
        }

        const wasOnDuty = isOnDutyRef.current;
        isOnDutyRef.current = effectiveDuty;
        setIsOnDuty(effectiveDuty);
        if (effectiveDuty) {
          await AsyncStorage.setItem('attendsure_teacher_on_duty', 'true').catch(() => {});
          if (!wasOnDuty) {
            void setTeacherOnDutyFlag(true).catch(() => {});
          } else {
            void syncNativeCampusGeofenceRegion().catch(() => {});
          }
        } else if (overviewRes?.data) {
          // Only turn off local duty state when the server explicitly confirmed off-duty;
          // if the phone is offline (overviewRes is null), preserve storedDuty!
          await stopTeacherBackgroundTracking().catch(() => {});
        }
        return effectiveDuty;
      } finally {
        if (overviewInFlightRef.current === requestPromise) {
          overviewInFlightRef.current = null;
        }
        if (isMountedRef.current) setLoadingOverview(false);
      }
    })();

    overviewInFlightRef.current = requestPromise;
    return requestPromise;
  }, []);

  // Clean up pending requests when unmounted
  useEffect(() => {
    isMountedRef.current = true;
    setUiForegroundMounted(true);
    return () => {
      isMountedRef.current = false;
      setUiForegroundMounted(false);
      overviewAbortRef.current?.abort();
    };
  }, []);

  // Load saved boundary, sync live duty state, and wipe local data on sign-out
  useEffect(() => {
    if (!userId) {
      isOnDutyRef.current = false;
      boundaryRef.current = null;
      anchorCoordsRef.current = null;
      lastHeartbeatSentRef.current = 0;
      lastOverviewSuccessRef.current = 0;
      teacherGpsJumpFilter.reset();
      setIsOnDuty(false);
      setHasTimedOutToday(false);
      setLiveCoords(null);
      setLiveTeachers([]);
      setBoundary(null);
      setServerDistanceMeters(null);
      setZoneStatus('OFF_DUTY');
      setGpsError(null);
      setMockBlocked(false);
      void AsyncStorage.removeItem(GEOFENCE_CACHE_KEY).catch(() => {});
      void stopTeacherBackgroundTracking().catch(() => {});
      return;
    }

    void Promise.all([
      AsyncStorage.getItem(GEOFENCE_CACHE_KEY).catch(() => null),
      isTeacherOnDutyStored(),
    ]).then(([cached, storedDuty]) => {
      if (!isMountedRef.current) return;
      let cachedSnap: CampusBoundarySnapshot | null = null;
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed && typeof parsed === 'object') {
            cachedSnap = parseBoundarySnapshot(parsed as Record<string, unknown>);
            setBoundary(cachedSnap);
          }
        } catch {}
      }
      // Restore on-duty state and native foreground/geofence tracking right away (even offline or after reboot)
      if (storedDuty) {
        isOnDutyRef.current = true;
        setIsOnDuty(true);
        const coordsOverride =
          cachedSnap && cachedSnap.latitude !== null && cachedSnap.longitude !== null
            ? {
                latitude: cachedSnap.latitude,
                longitude: cachedSnap.longitude,
                radius_meters: cachedSnap.radius_meters,
              }
            : null;
        if (appStateRef.current === 'active') {
          void startTeacherBackgroundTracking(coordsOverride).catch(() => {});
        }
      }
    });

    void refreshCampusOverview().then((onDutyNow) => {
      if (onDutyNow && isMountedRef.current && appStateRef.current === 'active') {
        void transmitDutyHeartbeat(null, false);
      }
    });

    const appSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const wasInactive = appStateRef.current !== 'active';
      appStateRef.current = nextState;
      const activeNow = nextState === 'active';
      setIsAppActive(activeNow);
      if (wasInactive && activeNow && isMountedRef.current) {
        void refreshCampusOverview().then((onDutyNow) => {
          if (onDutyNow && isMountedRef.current) {
            // Respect the 2.5-minute interval so pulling down quick settings never bursts pings
            void transmitDutyHeartbeat(null, false);
          }
        });
      }
    });

    const attSub = DeviceEventEmitter.addListener(
      'attendsure:attendance-updated',
      (payload?: { teacherCheckIn?: unknown }) => {
        if (payload?.teacherCheckIn) {
          void refreshCampusOverview(true);
        }
      }
    );

    return () => {
      appSub.remove();
      attSub.remove();
    };
  }, [userId, refreshCampusOverview, transmitDutyHeartbeat]);

  // Single foreground GPS watcher with fast initial lock and jump filtering
  useEffect(() => {
    if (!userId || !isAppActive) return;

    let subscription: Location.LocationSubscription | null = null;
    let active = true;

    const startWatcher = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (!active) return;
        if (status !== 'granted') {
          setGpsError('Location access is needed for Teacher Time In / Time Out.');
          return;
        }

        const servicesOn = await Location.hasServicesEnabledAsync();
        if (!active) return;
        if (!servicesOn) {
          setGpsError('Phone GPS is turned off.');
          return;
        }

        setGpsError(null);

        // Show a recent accurate phone fix right away for faster startup
        const quickFix = await Location.getLastKnownPositionAsync({
          maxAge: LAST_KNOWN_MAX_AGE_MS,
          requiredAccuracy: LAST_KNOWN_MAX_ACCURACY_METERS,
        }).catch(() => null);
        if (!active) return;
        if (quickFix) {
          acceptSafeGpsReading(toLiveCoords(quickFix), false);
        }

        // Follow up with a balanced battery-friendly initial fix (Time In/Out acquires high precision on demand)
        const initial = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }).catch(() => null);
        if (!active) return;
        if (initial) {
          acceptSafeGpsReading(toLiveCoords(initial), false);
        }

        if (!active) return;
        const sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: ADAPTIVE_PING_INTERVAL_MS,
            distanceInterval: 25,
          },
          (position) => {
            if (!active) return;
            acceptSafeGpsReading(toLiveCoords(position), false);
          }
        );

        if (!active) {
          sub.remove();
          return;
        }
        subscription = sub;
      } catch (err: unknown) {
        if (active) {
          setGpsError(getFriendlyErrorMessage(err, 'Searching for GPS signal...'));
        }
      }
    };

    void startWatcher();

    return () => {
      active = false;
      if (subscription) {
        subscription.remove();
        subscription = null;
      }
    };
  }, [userId, isAppActive, acceptSafeGpsReading]);

  // Single adaptive foreground heartbeat timer (runs only while on duty and app is open)
  useEffect(() => {
    if (!userId || !isOnDuty || !isAppActive) return;

    const timer = setInterval(() => {
      if (isMountedRef.current && isOnDutyRef.current && appStateRef.current === 'active') {
        void transmitDutyHeartbeat(anchorCoordsRef.current, false);
      }
    }, ADAPTIVE_PING_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [userId, isOnDuty, isAppActive, transmitDutyHeartbeat]);

  const localDistanceMeters = useMemo(() => {
    if (!liveCoords || boundary?.latitude === null || boundary?.longitude === null || !boundary) {
      return serverDistanceMeters;
    }
    return calculateDistanceMeters(
      liveCoords.latitude,
      liveCoords.longitude,
      boundary.latitude,
      boundary.longitude
    );
  }, [liveCoords, boundary, serverDistanceMeters]);

  const isInsideCampus = useMemo(() => {
    if (localDistanceMeters === null || !boundary?.radius_meters) return null;
    const driftBuffer = Math.min(Math.max(liveCoords?.accuracy || 0, 0), 35);
    return localDistanceMeters <= boundary.radius_meters + driftBuffer;
  }, [localDistanceMeters, boundary?.radius_meters, liveCoords?.accuracy]);

  const accuracyMeters = useMemo(
    () =>
      liveCoords?.accuracy !== null && liveCoords?.accuracy !== undefined
        ? Math.round(liveCoords.accuracy)
        : null,
    [liveCoords?.accuracy]
  );

  const value = useMemo<TeacherDutyLocationValue>(
    () => ({
      liveCoords,
      boundary,
      liveTeachers,
      isOnDuty,
      hasTimedOutToday,
      zoneStatus,
      distanceMeters: localDistanceMeters,
      isInsideCampus,
      accuracyMeters,
      mockBlocked,
      gpsError,
      lastPingTime,
      pinging,
      loadingOverview,
      refreshCampusOverview,
      checkCampusNow,
      setLocalOnDuty,
    }),
    [
      liveCoords,
      boundary,
      liveTeachers,
      isOnDuty,
      hasTimedOutToday,
      zoneStatus,
      localDistanceMeters,
      isInsideCampus,
      accuracyMeters,
      mockBlocked,
      gpsError,
      lastPingTime,
      pinging,
      loadingOverview,
      refreshCampusOverview,
      checkCampusNow,
      setLocalOnDuty,
    ]
  );

  return (
    <TeacherDutyLocationContext.Provider value={value}>
      {children}
    </TeacherDutyLocationContext.Provider>
  );
};

export function useTeacherDutyLocation(): TeacherDutyLocationValue {
  const ctx = useContext(TeacherDutyLocationContext);
  if (!ctx) {
    throw new Error('useTeacherDutyLocation must be used within TeacherDutyLocationProvider');
  }
  return ctx;
}

export default TeacherDutyLocationContext;