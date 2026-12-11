// AttendSure Mobile - High-Precision GNSS Multi-Sample Stabilization Helper
// File: D:\AttendSure\mobile\src\services\gpsPrecision.ts

import * as Location from 'expo-location';
import { calculateDistanceMeters } from '../utils/helpers';

export type GpsPrecisionTier = 'HIGH' | 'GOOD' | 'FAIR' | 'WEAK' | 'POOR' | 'UNKNOWN';

export interface GpsPrecisionSummary {
  tier: GpsPrecisionTier;
  label: string;
}

const SHARP_FIX_THRESHOLD_METERS = 15;
const WEIGHTED_MERGE_MAX_GAP_METERS = 25;
const WEIGHTED_MERGE_MAX_ACCURACY_METERS = 45;
const MAX_ALLOWED_ACCURACY_METERS = 250;

export const classifyGpsPrecision = (
  accuracyMeters: number | null | undefined
): GpsPrecisionSummary => {
  if (
    accuracyMeters === null ||
    accuracyMeters === undefined ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters < 0
  ) {
    return { tier: 'UNKNOWN', label: 'Checking GPS...' };
  }
  if (accuracyMeters <= 15) return { tier: 'HIGH', label: `Exact Lock (±${Math.round(accuracyMeters)}m)` };
  if (accuracyMeters <= 35) return { tier: 'GOOD', label: `Good Lock (±${Math.round(accuracyMeters)}m)` };
  if (accuracyMeters <= 100) return { tier: 'FAIR', label: `Fair Signal (±${Math.round(accuracyMeters)}m)` };
  if (accuracyMeters <= MAX_ALLOWED_ACCURACY_METERS) {
    return { tier: 'WEAK', label: `Weak Signal (±${Math.round(accuracyMeters)}m)` };
  }
  return { tier: 'POOR', label: `Too Weak (±${Math.round(accuracyMeters)}m)` };
};

const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number): Promise<T> =>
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

const waitMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const safeAccuracy = (loc: Location.LocationObject): number => {
  const acc = loc.coords.accuracy;
  if (typeof acc === 'number' && Number.isFinite(acc) && acc >= 0) {
    return acc;
  }
  return 100;
};

/**
 * Combines 2+ close, high-accuracy GNSS fixes using inverse-variance weighting
 * (weight = 1 / max(accuracy, 3)^2) to reduce indoor multipath scatter while
 * keeping mocked readings strictly unmasked.
 */
export const mergePreciseGpsSamples = (
  samples: Location.LocationObject[]
): Location.LocationObject => {
  const mocked = samples.find((s) => s.mocked === true);
  if (mocked) return mocked;

  const sorted = [...samples].sort((a, b) => safeAccuracy(a) - safeAccuracy(b));
  const best = sorted[0];
  if (sorted.length === 1) return best;

  const bestAcc = safeAccuracy(best);
  const closeHighAccuracy = sorted.filter((sample) => {
    const acc = safeAccuracy(sample);
    if (acc > WEIGHTED_MERGE_MAX_ACCURACY_METERS) return false;
    const gap = calculateDistanceMeters(
      best.coords.latitude,
      best.coords.longitude,
      sample.coords.latitude,
      sample.coords.longitude
    );
    return gap <= WEIGHTED_MERGE_MAX_GAP_METERS;
  });

  if (closeHighAccuracy.length < 2) {
    return best;
  }

  let weightSum = 0;
  let latSum = 0;
  let lonSum = 0;
  let latestTimestamp = best.timestamp;

  for (const s of closeHighAccuracy) {
    const effectiveSigma = Math.max(safeAccuracy(s), 3);
    const weight = 1 / (effectiveSigma * effectiveSigma);
    weightSum += weight;
    latSum += s.coords.latitude * weight;
    lonSum += s.coords.longitude * weight;
    if (s.timestamp > latestTimestamp) {
      latestTimestamp = s.timestamp;
    }
  }

  if (weightSum <= 0) return best;

  // Combined variance sigma = 1 / sqrt(sum(1/sigma_i^2)), floored at 3m
  const combinedAcc = Math.max(3, Math.min(bestAcc, Math.round((1 / Math.sqrt(weightSum)) * 10) / 10));

  return {
    ...best,
    timestamp: latestTimestamp,
    coords: {
      ...best.coords,
      latitude: Number((latSum / weightSum).toFixed(6)),
      longitude: Number((lonSum / weightSum).toFixed(6)),
      accuracy: combinedAcc,
    },
  };
};

/**
 * Acquires the sharpest possible campus GPS reading for Time In / Time Out:
 * - Requests BestForNavigation accuracy first.
 * - Returns immediately if a sharp <= 15m fix arrives on the first sample.
 * - Otherwise collects up to 3 quick samples within a bounded 4.2s window and
 *   combines close high-accuracy readings via inverse-variance weighting.
 * - Falls back cleanly to High -> Balanced -> recent lastKnown when indoors.
 */
export const acquirePreciseCampusLocation = async (): Promise<Location.LocationObject> => {
  const samples: Location.LocationObject[] = [];
  const deadlineMs = Date.now() + 4200;

  try {
    const first = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.BestForNavigation }),
      2800
    );
    if (first.mocked === true) return first;
    samples.push(first);

    // Return right away when GNSS already achieved an exact <= 15m lock
    if (safeAccuracy(first) <= SHARP_FIX_THRESHOLD_METERS) {
      return first;
    }

    // Take up to 2 quick stabilization samples while budget remains
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 700) break;
      await waitMs(300);
      try {
        const next = await withTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.BestForNavigation }),
          Math.min(1400, Math.max(500, deadlineMs - Date.now()))
        );
        if (next.mocked === true) return next;
        samples.push(next);
        if (safeAccuracy(next) <= SHARP_FIX_THRESHOLD_METERS) {
          break;
        }
      } catch {
        break;
      }
    }

    return mergePreciseGpsSamples(samples);
  } catch {
    if (samples.length > 0) {
      return mergePreciseGpsSamples(samples);
    }
  }

  // Indoor fallback ladder (High -> Balanced -> fresh lastKnown)
  try {
    return await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      4000
    );
  } catch {
    try {
      return await withTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        3500
      );
    } catch {
      const lastKnown = await withTimeout(
        Location.getLastKnownPositionAsync({
          maxAge: 45_000,
          requiredAccuracy: 150,
        }),
        2500
      ).catch(() => null);
      if (lastKnown) return lastKnown;
      throw new Error(
        'Could not get a clear GPS reading indoors. Step near a window or open hallway and try again.'
      );
    }
  }
};
