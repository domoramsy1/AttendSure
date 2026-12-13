// AttendSure Mobile - Background & Sleeping GPS Location + Native Geofencing + Telemetry Service
// File: D:\AttendSure\mobile\src\services\backgroundLocation.ts

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Battery from 'expo-battery';
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import * as TaskManager from 'expo-task-manager';
import { AppState, Linking, Platform } from 'react-native';
import {
  clearStoredAuthTokens,
  getValidAccessToken,
  hasStoredJwtSession,
  isJwtString,
  notifyAuthExpired,
  refreshAccessTokenDetailed,
} from '../api/client';
import { getServerBaseUrl, cleanUrl, SERVER_URL_STORAGE_KEY } from './configService';
import { getOrCreateDeviceUuid } from './deviceService';
import { TeacherGpsJumpFilter } from './gpsJumpFilter';
import {
  formatManilaIsoTimestamp,
  getServerNowMs,
  toServerSyncedTimestampMs,
} from '../utils/formatters';
import { calculateDistanceMeters } from '../utils/helpers';
import {
  enqueueOfflineHeartbeat,
  flushUnifiedOfflineGpsPings,
} from './offlineQueue';
import type { PhoneAppStateType, PhoneNetworkType } from '../types';

export const TEACHER_DUTY_LOCATION_TASK = 'ATTENDSURE_TEACHER_DUTY_GPS_TASK';
export const TEACHER_DUTY_GEOFENCE_TASK = 'ATTENDSURE_TEACHER_DUTY_GEOFENCE_TASK';
export const TEACHER_ON_DUTY_KEY = 'attendsure_teacher_on_duty';
export const GEOFENCE_CACHE_KEY = 'attendsure_cached_geofence';
const NATIVE_GEOFENCE_REGION_ID = 'ATTENDSURE_CAMPUS_BOUNDARY';
const MAX_INDOOR_DRIFT_BUFFER_METERS = 35;

const BACKGROUND_TIME_INTERVAL_MS = 150000; // 2.5 minutes (battery-saving background telemetry)
const MIN_BACKGROUND_PING_GAP_MS = 145000; // 5s jitter tolerance below 2.5-minute schedule
const BG_RATE_LIMIT_BACKOFF_MS = 60000;
const BG_TRACKING_CONFIG_KEY = 'attendsure_bg_tracking_config_ver';
const BG_TRACKING_CONFIG_VERSION = '150s_v1';
const NATIVE_GEOFENCE_REGION_SIG_KEY = 'attendsure_native_geofence_region_sig';
const GEOFENCE_SAME_EVENT_COOLDOWN_MS = 30_000;

let bgLocationInFlight = false;
let lastBgPingAttemptMs = 0;
let bgRateLimitedUntilMs = 0;
let uiForegroundMounted = false;
let lastGeofenceEventType: Location.GeofencingEventType | null = null;
let lastGeofenceEventMs = 0;

const bgGpsJumpFilter = new TeacherGpsJumpFilter({
  maxReadingAgeMs: 600_000, // Match server's 10-minute background GPS freshness window
});

export interface CachedBoundaryCoords {
  latitude: number;
  longitude: number;
  radius_meters: number;
}

export interface BackgroundTrackingReadiness {
  foregroundGranted: boolean;
  backgroundGranted: boolean;
  gpsEnabled: boolean;
  isTrackingActive: boolean;
  isGeofencingActive: boolean;
  isLowPowerMode: boolean;
  allLocationReady: boolean;
}

export interface PhoneTelemetryPayload {
  client_ping_uuid: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  speed_mps: number | null;
  gps_timestamp_ms: number;
  zone_status: 'INSIDE' | 'OUTSIDE' | 'UNKNOWN';
  device_id: string;
  device_model: string | null;
  battery_percent: number | null;
  is_charging: boolean | null;
  is_low_power_mode: boolean | null;
  network_type: PhoneNetworkType;
  is_gps_enabled: boolean;
  is_mock_location: boolean;
  app_state: PhoneAppStateType;
  ping_source: 'FOREGROUND' | 'BACKGROUND_TASK' | 'OFFLINE_QUEUE';
  recorded_at: string;
}

export function setUiForegroundMounted(mounted: boolean): void {
  uiForegroundMounted = mounted;
}

export function noteForegroundHeartbeatSent(sentAtMs: number = Date.now()): void {
  if (Number.isFinite(sentAtMs) && sentAtMs > lastBgPingAttemptMs) {
    lastBgPingAttemptMs = sentAtMs;
  }
}

export function generatePingUuid(): string {
  try {
    if (typeof Crypto.randomUUID === 'function') {
      return Crypto.randomUUID();
    }
  } catch {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getPhoneModelLabel(): string | null {
  if (Platform.OS === 'android') {
    const constants = Platform.constants as unknown as Record<string, unknown>;
    const brand =
      typeof constants?.Brand === 'string'
        ? constants.Brand
        : typeof constants?.brand === 'string'
          ? constants.brand
          : '';
    const model =
      typeof constants?.Model === 'string'
        ? constants.Model
        : typeof constants?.model === 'string'
          ? constants.model
          : '';
    const full = `${brand} ${model}`.trim();
    return full.length > 0 ? full : 'Android Phone';
  }
  if (Platform.OS === 'ios') return 'Apple iOS Device';
  return null;
}

function mapNetworkType(
  netType: Network.NetworkStateType | undefined,
  isConnected: boolean | undefined
): PhoneNetworkType {
  if (isConnected === false || netType === Network.NetworkStateType.NONE) {
    return 'NONE';
  }
  if (netType === Network.NetworkStateType.WIFI) return 'WIFI';
  if (netType === Network.NetworkStateType.CELLULAR) return 'CELLULAR';
  return 'UNKNOWN';
}

function mapAppState(source: PhoneTelemetryPayload['ping_source']): PhoneAppStateType {
  const current = AppState.currentState;
  if (!uiForegroundMounted && source === 'BACKGROUND_TASK' && current !== 'active') {
    return 'CLOSED';
  }
  if (current === 'active') return 'ACTIVE';
  if (current === 'background' || current === 'inactive') return 'BACKGROUND';
  return source === 'BACKGROUND_TASK' && !uiForegroundMounted ? 'CLOSED' : 'UNKNOWN';
}

export async function readCachedCampusBoundary(): Promise<CachedBoundaryCoords | null> {
  try {
    const raw = await AsyncStorage.getItem(GEOFENCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const lat = Number(parsed?.latitude ?? parsed?.center_latitude);
    const lng = Number(parsed?.longitude ?? parsed?.center_longitude);
    const radius = Number(parsed?.radius_meters);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      !Number.isFinite(radius) ||
      radius <= 0
    ) {
      return null;
    }
    return {
      latitude: lat,
      longitude: lng,
      radius_meters: radius,
    };
  } catch {
    return null;
  }
}

export function computeLocalZoneStatus(
  latitude: number,
  longitude: number,
  accuracyMeters: number | null,
  boundary: CachedBoundaryCoords | null
): 'INSIDE' | 'OUTSIDE' | 'UNKNOWN' {
  if (!boundary) return 'UNKNOWN';
  const dist = calculateDistanceMeters(latitude, longitude, boundary.latitude, boundary.longitude);
  const driftBuffer = Math.min(
    Math.max(typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) ? accuracyMeters : 0, 0),
    MAX_INDOOR_DRIFT_BUFFER_METERS
  );
  return dist <= boundary.radius_meters + driftBuffer ? 'INSIDE' : 'OUTSIDE';
}

async function readResolvedServerBase(): Promise<string | null> {
  try {
    const base = await getServerBaseUrl();
    if (base && /^https?:\/\//i.test(base)) {
      return cleanUrl(base);
    }
  } catch {}
  const saved = await AsyncStorage.getItem(SERVER_URL_STORAGE_KEY).catch(() => null);
  if (saved && /^https?:\/\//i.test(saved)) {
    return cleanUrl(saved);
  }
  return null;
}

export async function collectPhoneTelemetry(
  location: Location.LocationObject,
  source: PhoneTelemetryPayload['ping_source'] = 'BACKGROUND_TASK'
): Promise<PhoneTelemetryPayload> {
  const [powerState, netState, servicesEnabled, deviceId, cachedBoundary] = await Promise.all([
    Battery.getPowerStateAsync().catch(() => null),
    Network.getNetworkStateAsync().catch(() => null),
    Location.hasServicesEnabledAsync().catch(() => true),
    getOrCreateDeviceUuid().catch(() => ''),
    readCachedCampusBoundary().catch(() => null),
  ]);

  const rawBattery = powerState?.batteryLevel;
  const batteryPercent =
    typeof rawBattery === 'number' && rawBattery >= 0 && Number.isFinite(rawBattery)
      ? Math.min(100, Math.max(0, Math.round(rawBattery * 100)))
      : null;

  const isCharging =
    powerState?.batteryState === Battery.BatteryState.CHARGING ||
    powerState?.batteryState === Battery.BatteryState.FULL
      ? true
      : powerState?.batteryState === Battery.BatteryState.UNPLUGGED
        ? false
        : null;

  const isLowPowerMode =
    typeof powerState?.lowPowerMode === 'boolean' ? powerState.lowPowerMode : null;

  const rawSpeed = location.coords.speed;
  const speedMps =
    typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed >= 0
      ? Math.round(rawSpeed * 100) / 100
      : null;

  const gpsTimestampMs = toServerSyncedTimestampMs(location.timestamp || Date.now());
  const lat = Number(location.coords.latitude.toFixed(6));
  const lng = Number(location.coords.longitude.toFixed(6));
  const accuracyMeters =
    typeof location.coords.accuracy === 'number' && Number.isFinite(location.coords.accuracy)
      ? Math.round(location.coords.accuracy * 10) / 10
      : null;

  return {
    client_ping_uuid: generatePingUuid(),
    latitude: lat,
    longitude: lng,
    accuracy_meters: accuracyMeters,
    speed_mps: speedMps,
    gps_timestamp_ms: gpsTimestampMs,
    zone_status: computeLocalZoneStatus(lat, lng, accuracyMeters, cachedBoundary),
    device_id: deviceId,
    device_model: getPhoneModelLabel(),
    battery_percent: batteryPercent,
    is_charging: isCharging,
    is_low_power_mode: isLowPowerMode,
    network_type: mapNetworkType(netState?.type, netState?.isConnected),
    is_gps_enabled: Boolean(servicesEnabled),
    is_mock_location: Boolean(location.mocked),
    app_state: mapAppState(source),
    ping_source: source,
    recorded_at: formatManilaIsoTimestamp(gpsTimestampMs),
  };
}

type PostOutcome = 'OK' | 'OFF_DUTY' | 'DROP' | 'AUTH_EXPIRED' | 'RATE_LIMITED' | 'RETRY';

async function postSinglePing(
  apiBaseUrl: string,
  accessToken: string,
  payload: PhoneTelemetryPayload
): Promise<PostOutcome> {
  const cleanBase = cleanUrl(apiBaseUrl);
  if (!/^https?:\/\//i.test(cleanBase)) return 'RETRY';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${cleanBase}/api/v1/campus/ping/`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
        'X-Device-ID': payload.device_id,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (response.ok) {
      const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (
        data &&
        typeof data === 'object' &&
        (data.is_clocked_in === false ||
          (data.zone_status === 'OFF_DUTY' &&
            !data.in_grace_period &&
            data.is_clocked_in !== true))
      ) {
        return 'OFF_DUTY';
      }
      return 'OK';
    }
    if (response.status === 401) return 'AUTH_EXPIRED';
    if (response.status === 429) return 'RATE_LIMITED';
    if (
      response.status === 400 ||
      response.status === 403 ||
      response.status === 404 ||
      response.status === 409
    ) {
      return 'DROP';
    }
    return 'RETRY';
  } catch {
    return 'RETRY';
  } finally {
    clearTimeout(timer);
  }
}

export async function flushQueuedTeacherPings(): Promise<void> {
  await flushUnifiedOfflineGpsPings();
}

async function handleIncomingLocation(
  location: Location.LocationObject,
  options?: { bypassGap?: boolean }
): Promise<void> {
  const now = Date.now();
  if (bgLocationInFlight) return;
  if (!options?.bypassGap && now < bgRateLimitedUntilMs) return;
  if (
    !options?.bypassGap &&
    lastBgPingAttemptMs !== 0 &&
    now - lastBgPingAttemptMs < MIN_BACKGROUND_PING_GAP_MS
  ) {
    return;
  }

  bgLocationInFlight = true;

  try {
    const isOnDuty = await isTeacherOnDutyStored();
    if (!isOnDuty) {
      await stopTeacherBackgroundTracking();
      return;
    }

    // Never transmit or queue mocked / fake GPS fixes or sudden unconfirmed indoor GPS jumps
    if (location.mocked) return;
    if (typeof location.coords.accuracy === 'number' && location.coords.accuracy > 250) {
      return;
    }
    const jumpDecision = bgGpsJumpFilter.checkReading(
      {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        accuracyMeters:
          typeof location.coords.accuracy === 'number' && Number.isFinite(location.coords.accuracy)
            ? location.coords.accuracy
            : 25,
        recordedAtMs: toServerSyncedTimestampMs(
          typeof location.timestamp === 'number' && Number.isFinite(location.timestamp)
            ? location.timestamp
            : undefined
        ),
      },
      getServerNowMs()
    );
    if (!jumpDecision.allowSend) {
      return;
    }

    // Start the 2.5-minute ping gap only after the GPS reading passes all validity & jump checks
    lastBgPingAttemptMs = Date.now();

    const payload = await collectPhoneTelemetry(location, 'BACKGROUND_TASK');

    // When Wi-Fi and mobile data are off, save directly to durable local queue — NEVER touch auth tokens!
    if (payload.network_type === 'NONE') {
      await enqueueOfflineHeartbeat({ ...payload, ping_source: 'OFFLINE_QUEUE' });
      return;
    }

    const [apiBaseUrl, authToken] = await Promise.all([
      readResolvedServerBase(),
      getValidAccessToken(false),
    ]);

    if (!apiBaseUrl || !authToken || !isJwtString(authToken)) {
      const stillHasSession = await hasStoredJwtSession().catch(() => true);
      if (stillHasSession) {
        await enqueueOfflineHeartbeat({ ...payload, ping_source: 'OFFLINE_QUEUE' });
      }
      return;
    }

    let outcome = await postSinglePing(apiBaseUrl, authToken, payload);
    let sessionRevoked = false;
    if (outcome === 'AUTH_EXPIRED') {
      const refreshResult = await refreshAccessTokenDetailed(authToken, {
        fromUnauthorizedResponse: true,
      });
      if (
        refreshResult.accessToken &&
        isJwtString(refreshResult.accessToken) &&
        refreshResult.accessToken !== authToken
      ) {
        outcome = await postSinglePing(apiBaseUrl, refreshResult.accessToken, payload);
      } else if (refreshResult.rejectedByServer) {
        sessionRevoked = true;
      } else {
        // Network/offline error during refresh: preserve session and save ping locally
        await enqueueOfflineHeartbeat({ ...payload, ping_source: 'OFFLINE_QUEUE' });
        return;
      }
    }

    if (sessionRevoked) {
      // Refresh token was explicitly rejected by Django (password reset / account disabled):
      // stop background GPS loop cleanly without wiping unsynced offline queues.
      await clearStoredAuthTokens({ preserveOfflineQueues: true }).catch(() => {});
      await setTeacherOnDutyFlag(false).catch(() => {});
      notifyAuthExpired();
      return;
    }

    if (outcome === 'RATE_LIMITED') {
      bgRateLimitedUntilMs = Date.now() + BG_RATE_LIMIT_BACKOFF_MS;
      return;
    }

    if (outcome === 'OFF_DUTY') {
      await setTeacherOnDutyFlag(false);
      return;
    }

    if (outcome === 'OK') {
      await flushUnifiedOfflineGpsPings();
      return;
    }

    if (outcome === 'RETRY') {
      await enqueueOfflineHeartbeat({ ...payload, ping_source: 'OFFLINE_QUEUE' });
    }
  } catch {
    // Never let a background GPS ping error reject unhandled inside Android ExpoTaskManager
  } finally {
    bgLocationInFlight = false;
  }
}

// Top-level periodic background location task (runs even when minimized or closed)
if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(TEACHER_DUTY_LOCATION_TASK)) {
  TaskManager.defineTask(TEACHER_DUTY_LOCATION_TASK, async ({ data, error }) => {
    try {
      if (error || !data) return;
      const { locations } = data as { locations?: Location.LocationObject[] };
      if (!locations || locations.length === 0) return;

      const latestLocation = locations[locations.length - 1];
      if (!latestLocation || !latestLocation.coords) return;
      await handleIncomingLocation(latestLocation);
    } catch {
      // Keep headless Android/iOS location task crash-proof offline and online
    }
  });
}

// Top-level native OS geofencing task (wakes app reliably on campus boundary crossing even while sleeping)
if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(TEACHER_DUTY_GEOFENCE_TASK)) {
  TaskManager.defineTask(TEACHER_DUTY_GEOFENCE_TASK, async ({ data, error }) => {
    try {
      if (error || !data) return;
      const payload = data as {
        eventType?: Location.GeofencingEventType;
        region?: Location.LocationRegion;
      };
      if (
        payload.eventType !== Location.GeofencingEventType.Enter &&
        payload.eventType !== Location.GeofencingEventType.Exit
      ) {
        return;
      }

      const nowMs = Date.now();
      if (
        lastGeofenceEventType === payload.eventType &&
        nowMs - lastGeofenceEventMs < GEOFENCE_SAME_EVENT_COOLDOWN_MS
      ) {
        return;
      }
      lastGeofenceEventType = payload.eventType;
      lastGeofenceEventMs = nowMs;

      const isOnDuty = await isTeacherOnDutyStored();
      if (!isOnDuty) {
        await stopTeacherBackgroundTracking();
        return;
      }

      let loc: Location.LocationObject | null = null;
      try {
        loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
      } catch {
        loc = await Location.getLastKnownPositionAsync({
          maxAge: 180_000,
          requiredAccuracy: 250,
        }).catch(() => null);
      }
      if (loc && loc.coords) {
        await handleIncomingLocation(loc, { bypassGap: true });
      }
    } catch {
      // Keep native geofencing wakeup crash-proof offline and online
    }
  });
}

export async function isTeacherOnDutyStored(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(TEACHER_ON_DUTY_KEY)) === 'true';
  } catch {
    return false;
  }
}

export async function syncNativeCampusGeofenceRegion(
  boundaryOverride?: CachedBoundaryCoords | null
): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const isOnDuty = await isTeacherOnDutyStored();
    if (!isOnDuty) return false;

    const bgPerm = await Location.getBackgroundPermissionsAsync().catch(() => null);
    if (bgPerm?.status !== 'granted') return false;

    const boundary = boundaryOverride ?? (await readCachedCampusBoundary());
    if (!boundary) return false;

    const region: Location.LocationRegion = {
      identifier: NATIVE_GEOFENCE_REGION_ID,
      latitude: boundary.latitude,
      longitude: boundary.longitude,
      // Android/iOS native geofences work reliably at >= 50m radius
      radius: Math.max(50, Math.round(boundary.radius_meters)),
      notifyOnEnter: true,
      notifyOnExit: true,
    };

    const nextRegionSig = `${region.latitude.toFixed(6)},${region.longitude.toFixed(6)},${region.radius}`;
    const [alreadyActive, storedRegionSig] = await Promise.all([
      Location.hasStartedGeofencingAsync(TEACHER_DUTY_GEOFENCE_TASK).catch(() => false),
      AsyncStorage.getItem(NATIVE_GEOFENCE_REGION_SIG_KEY).catch(() => null),
    ]);
    if (alreadyActive && storedRegionSig === nextRegionSig) {
      return true;
    }
    if (alreadyActive) {
      await Location.stopGeofencingAsync(TEACHER_DUTY_GEOFENCE_TASK).catch(() => {});
    }

    await Location.startGeofencingAsync(TEACHER_DUTY_GEOFENCE_TASK, [region]);
    await AsyncStorage.setItem(NATIVE_GEOFENCE_REGION_SIG_KEY, nextRegionSig).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export async function startTeacherBackgroundTracking(
  boundaryOverride?: CachedBoundaryCoords | null
): Promise<{
  started: boolean;
  geofencingStarted?: boolean;
  reason?: string;
}> {
  if (Platform.OS === 'web') {
    return { started: false, reason: 'Background GPS tracking runs on Android and iOS phones.' };
  }

  try {
    const fgExisting = await Location.getForegroundPermissionsAsync().catch(() => null);
    let fg = fgExisting;
    if (fg?.status !== 'granted') {
      if (AppState.currentState !== 'active') {
        return { started: false, reason: 'Open AttendSure to grant location permission.' };
      }
      fg = await Location.requestForegroundPermissionsAsync();
    }
    if (fg?.status !== 'granted') {
      return { started: false, reason: 'Location permission is required while on duty.' };
    }

    const bgExisting = await Location.getBackgroundPermissionsAsync().catch(() => null);
    let bg = bgExisting;
    if (bg?.status !== 'granted') {
      if (AppState.currentState !== 'active') {
        return { started: false, reason: 'Open AttendSure to allow background location.' };
      }
      bg = await Location.requestBackgroundPermissionsAsync();
    }
    if (bg?.status !== 'granted') {
      return {
        started: false,
        reason:
          'Please set Location permission to "Allow all the time" so campus checks keep running when your screen is locked or the app is closed.',
      };
    }

    await AsyncStorage.setItem(TEACHER_ON_DUTY_KEY, 'true').catch(() => {});

    const [alreadyRunning, storedConfigVer] = await Promise.all([
      Location.hasStartedLocationUpdatesAsync(TEACHER_DUTY_LOCATION_TASK).catch(() => false),
      AsyncStorage.getItem(BG_TRACKING_CONFIG_KEY).catch(() => null),
    ]);

    // If upgrading from an older interval (e.g., 60s -> 150s), re-register so Android applies the new battery-saving timer
    if (alreadyRunning && storedConfigVer !== BG_TRACKING_CONFIG_VERSION) {
      await Location.stopLocationUpdatesAsync(TEACHER_DUTY_LOCATION_TASK).catch(() => {});
    }

    if (!alreadyRunning || storedConfigVer !== BG_TRACKING_CONFIG_VERSION) {
      // Android 12-15 throws ForegroundServiceStartNotAllowedException if a location
      // foreground service is started while the app is not actively in the foreground.
      if (Platform.OS === 'android' && AppState.currentState !== 'active') {
        const geofencingStarted = await syncNativeCampusGeofenceRegion(boundaryOverride);
        return {
          started: alreadyRunning,
          geofencingStarted,
          reason: 'Deferred foreground service start until app returns to foreground.',
        };
      }

      await Location.startLocationUpdatesAsync(TEACHER_DUTY_LOCATION_TASK, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: BACKGROUND_TIME_INTERVAL_MS,
        distanceInterval: 0,
        deferredUpdatesInterval: BACKGROUND_TIME_INTERVAL_MS,
        deferredUpdatesDistance: 0,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: 'AttendSure',
          notificationBody: 'AttendSure — Campus location check is active while on duty',
          killServiceOnDestroy: false,
        },
      });
      await AsyncStorage.setItem(BG_TRACKING_CONFIG_KEY, BG_TRACKING_CONFIG_VERSION).catch(() => {});
    }

    const geofencingStarted = await syncNativeCampusGeofenceRegion(boundaryOverride);
    return { started: true, geofencingStarted };
  } catch {
    return {
      started: false,
      reason: 'Could not start background location service right now. Will retry when app is active.',
    };
  }
}

export async function stopTeacherBackgroundTracking(): Promise<void> {
  bgGpsJumpFilter.reset();
  lastBgPingAttemptMs = 0;
  bgRateLimitedUntilMs = 0;
  lastGeofenceEventType = null;
  lastGeofenceEventMs = 0;
  await AsyncStorage.multiRemove([NATIVE_GEOFENCE_REGION_SIG_KEY]).catch(() => {});
  await AsyncStorage.setItem(TEACHER_ON_DUTY_KEY, 'false').catch(() => {});
  if (Platform.OS === 'web') return;

  const isRunning = await Location.hasStartedLocationUpdatesAsync(
    TEACHER_DUTY_LOCATION_TASK
  ).catch(() => false);
  if (isRunning) {
    await Location.stopLocationUpdatesAsync(TEACHER_DUTY_LOCATION_TASK).catch(() => {});
  }

  const isGeofencing = await Location.hasStartedGeofencingAsync(
    TEACHER_DUTY_GEOFENCE_TASK
  ).catch(() => false);
  if (isGeofencing) {
    await Location.stopGeofencingAsync(TEACHER_DUTY_GEOFENCE_TASK).catch(() => {});
  }
}

export async function setTeacherOnDutyFlag(
  onDuty: boolean,
  boundaryOverride?: CachedBoundaryCoords | null
): Promise<void> {
  await AsyncStorage.setItem(TEACHER_ON_DUTY_KEY, onDuty ? 'true' : 'false').catch(() => {});
  if (onDuty) {
    await startTeacherBackgroundTracking(boundaryOverride).catch(() => {});
  } else {
    await stopTeacherBackgroundTracking().catch(() => {});
  }
}

export async function getBackgroundTrackingReadiness(): Promise<BackgroundTrackingReadiness> {
  if (Platform.OS === 'web') {
    return {
      foregroundGranted: true,
      backgroundGranted: true,
      gpsEnabled: true,
      isTrackingActive: false,
      isGeofencingActive: false,
      isLowPowerMode: false,
      allLocationReady: true,
    };
  }
  const [fg, bg, gpsEnabled, isTrackingActive, isGeofencingActive, powerState] = await Promise.all([
    Location.getForegroundPermissionsAsync().catch(() => null),
    Location.getBackgroundPermissionsAsync().catch(() => null),
    Location.hasServicesEnabledAsync().catch(() => false),
    Location.hasStartedLocationUpdatesAsync(TEACHER_DUTY_LOCATION_TASK).catch(() => false),
    Location.hasStartedGeofencingAsync(TEACHER_DUTY_GEOFENCE_TASK).catch(() => false),
    Battery.getPowerStateAsync().catch(() => null),
  ]);
  const foregroundGranted = fg?.status === 'granted';
  const backgroundGranted = bg?.status === 'granted';
  return {
    foregroundGranted,
    backgroundGranted,
    gpsEnabled: Boolean(gpsEnabled),
    isTrackingActive: Boolean(isTrackingActive),
    isGeofencingActive: Boolean(isGeofencingActive),
    isLowPowerMode: Boolean(powerState?.lowPowerMode),
    allLocationReady: foregroundGranted && backgroundGranted && Boolean(gpsEnabled),
  };
}

export async function requestAlwaysLocationPermission(): Promise<{
  granted: boolean;
  needsSettings: boolean;
  message: string;
}> {
  if (Platform.OS === 'web') {
    return { granted: true, needsSettings: false, message: 'Ready.' };
  }
  const fg = await Location.requestForegroundPermissionsAsync().catch(() => null);
  if (fg?.status !== 'granted') {
    return {
      granted: false,
      needsSettings: true,
      message:
        'Please turn on Location access in your phone settings so AttendSure can check campus presence.',
    };
  }
  const bg = await Location.requestBackgroundPermissionsAsync().catch(() => null);
  if (bg?.status === 'granted') {
    const onDuty = await isTeacherOnDutyStored();
    if (onDuty) {
      await startTeacherBackgroundTracking().catch(() => {});
    }
    return {
      granted: true,
      needsSettings: false,
      message: 'Always-on campus location access is now enabled.',
    };
  }
  return {
    granted: false,
    needsSettings: true,
    message:
      'Open Phone Settings → Permissions → Location and choose "Allow all the time" so tracking keeps running while on duty.',
  };
}

export async function openPhoneLocationAndBatterySettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {}
}

export const startContinuousGpsHeartbeat = startTeacherBackgroundTracking;
export const stopContinuousGpsHeartbeat = stopTeacherBackgroundTracking;
export const stopPassivePresenceTracking = stopTeacherBackgroundTracking;
