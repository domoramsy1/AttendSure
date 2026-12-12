// AttendSure Mobile - Centralized Offline Sound & Haptic Feedback Utility
// File: D:\AttendSure\mobile\src\utils\soundFeedback.ts

/**
 * Plays crisp, zero-lag bundled offline audio chimes paired with subtle phone
 * haptics across QR scanning, teacher Time-In/Time-Out, in-app alerts, and
 * offline sync completion. All audio clips are bundled locally inside the app
 * with zero internet or CDN dependency.
 */

import { useCallback, useEffect, useState } from 'react';
import { DeviceEventEmitter, Platform, Vibration } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type * as ExpoAudioType from 'expo-audio';
import type * as ExpoHapticsType from 'expo-haptics';

export type SoundFeedbackEvent =
  | 'qr_success'
  | 'qr_duplicate'
  | 'qr_error'
  | 'checkin_success'
  | 'checkin_error'
  | 'alert'
  | 'sync_complete';

export const SOUND_EFFECTS_STORAGE_KEY = 'attendsure_sound_effects_enabled';
const SOUND_PREF_CHANGED_EVENT = 'attendsure:sound-effects-changed';
const EVENT_DEBOUNCE_MS = 120;

const SOUND_ASSETS: Record<SoundFeedbackEvent, number> = {
  qr_success: require('../../assets/sounds/qr_success.wav') as number,
  qr_duplicate: require('../../assets/sounds/qr_duplicate.wav') as number,
  qr_error: require('../../assets/sounds/qr_error.wav') as number,
  checkin_success: require('../../assets/sounds/checkin_success.wav') as number,
  checkin_error: require('../../assets/sounds/checkin_error.wav') as number,
  alert: require('../../assets/sounds/alert_chime.wav') as number,
  sync_complete: require('../../assets/sounds/sync_complete.wav') as number,
};

const SOUND_VOLUMES: Record<SoundFeedbackEvent, number> = {
  qr_success: 0.9,
  qr_duplicate: 0.85,
  qr_error: 0.85,
  checkin_success: 0.95,
  checkin_error: 0.9,
  alert: 0.75,
  sync_complete: 0.8,
};

const WEB_TONE_PROFILES: Record<
  SoundFeedbackEvent,
  { notes: Array<{ freq: number; dur: number; gap: number }>; wave: OscillatorType; vol: number }
> = {
  qr_success: {
    wave: 'sine',
    vol: 0.12,
    notes: [
      { freq: 880, dur: 0.09, gap: 0.02 },
      { freq: 1318.5, dur: 0.14, gap: 0 },
    ],
  },
  qr_duplicate: {
    wave: 'triangle',
    vol: 0.11,
    notes: [
      { freq: 523.25, dur: 0.09, gap: 0.045 },
      { freq: 523.25, dur: 0.1, gap: 0 },
    ],
  },
  qr_error: {
    wave: 'sawtooth',
    vol: 0.08,
    notes: [
      { freq: 329.6, dur: 0.11, gap: 0.03 },
      { freq: 246.9, dur: 0.16, gap: 0 },
    ],
  },
  checkin_success: {
    wave: 'sine',
    vol: 0.13,
    notes: [
      { freq: 523.25, dur: 0.08, gap: 0.015 },
      { freq: 659.25, dur: 0.08, gap: 0.015 },
      { freq: 783.99, dur: 0.09, gap: 0.015 },
      { freq: 1046.5, dur: 0.2, gap: 0 },
    ],
  },
  checkin_error: {
    wave: 'sawtooth',
    vol: 0.09,
    notes: [
      { freq: 293.66, dur: 0.13, gap: 0.04 },
      { freq: 220, dur: 0.2, gap: 0 },
    ],
  },
  alert: {
    wave: 'sine',
    vol: 0.09,
    notes: [
      { freq: 783.99, dur: 0.09, gap: 0.025 },
      { freq: 987.77, dur: 0.14, gap: 0 },
    ],
  },
  sync_complete: {
    wave: 'sine',
    vol: 0.1,
    notes: [
      { freq: 698.46, dur: 0.075, gap: 0.015 },
      { freq: 880, dur: 0.075, gap: 0.015 },
      { freq: 1046.5, dur: 0.14, gap: 0 },
    ],
  },
};

let expoAudioMod: typeof ExpoAudioType | null | undefined;
let expoHapticsMod: typeof ExpoHapticsType | null | undefined;
let audioModeConfigured = false;
let preloadPromise: Promise<void> | null = null;
const playerPool = new Map<SoundFeedbackEvent, ExpoAudioType.AudioPlayer>();
const lastPlayedAt = new Map<SoundFeedbackEvent, number>();

let soundEffectsEnabledCache = true;
let soundEffectsPrefLoaded = false;

function getExpoAudio(): typeof ExpoAudioType | null {
  if (expoAudioMod !== undefined) return expoAudioMod;
  if (Platform.OS === 'web') {
    expoAudioMod = null;
    return null;
  }
  try {
    expoAudioMod = require('expo-audio') as typeof ExpoAudioType;
  } catch {
    expoAudioMod = null;
  }
  return expoAudioMod;
}

function getExpoHaptics(): typeof ExpoHapticsType | null {
  if (expoHapticsMod !== undefined) return expoHapticsMod;
  if (Platform.OS === 'web') {
    expoHapticsMod = null;
    return null;
  }
  try {
    expoHapticsMod = require('expo-haptics') as typeof ExpoHapticsType;
  } catch {
    expoHapticsMod = null;
  }
  return expoHapticsMod;
}

export async function loadSoundEffectsEnabled(): Promise<boolean> {
  if (soundEffectsPrefLoaded) return soundEffectsEnabledCache;
  try {
    const raw = await AsyncStorage.getItem(SOUND_EFFECTS_STORAGE_KEY);
    if (raw === 'false') {
      soundEffectsEnabledCache = false;
    } else if (raw === 'true') {
      soundEffectsEnabledCache = true;
    }
  } catch {
    // Keep default true
  }
  soundEffectsPrefLoaded = true;
  return soundEffectsEnabledCache;
}

export function getSoundEffectsEnabledSync(): boolean {
  return soundEffectsEnabledCache;
}

export async function setSoundEffectsEnabled(enabled: boolean): Promise<boolean> {
  soundEffectsEnabledCache = Boolean(enabled);
  soundEffectsPrefLoaded = true;
  try {
    await AsyncStorage.setItem(
      SOUND_EFFECTS_STORAGE_KEY,
      soundEffectsEnabledCache ? 'true' : 'false'
    );
  } catch {
    // Ignore storage write errors
  }
  DeviceEventEmitter.emit(SOUND_PREF_CHANGED_EVENT, soundEffectsEnabledCache);
  return soundEffectsEnabledCache;
}

export function useSoundEffectsSetting(): {
  soundEffectsEnabled: boolean;
  setSoundEffects: (next: boolean) => Promise<void>;
  toggleSoundEffects: () => Promise<void>;
} {
  const [enabled, setEnabled] = useState<boolean>(() => getSoundEffectsEnabledSync());

  useEffect(() => {
    let active = true;
    void loadSoundEffectsEnabled().then((val) => {
      if (active) setEnabled(val);
    });
    const sub = DeviceEventEmitter.addListener(SOUND_PREF_CHANGED_EVENT, (nextVal: boolean) => {
      if (active) setEnabled(Boolean(nextVal));
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const setSoundEffects = useCallback(async (next: boolean) => {
    const saved = await setSoundEffectsEnabled(next);
    setEnabled(saved);
  }, []);

  const toggleSoundEffects = useCallback(async () => {
    const saved = await setSoundEffectsEnabled(!getSoundEffectsEnabledSync());
    setEnabled(saved);
  }, []);

  return {
    soundEffectsEnabled: enabled,
    setSoundEffects,
    toggleSoundEffects,
  };
}

async function ensureAudioModeConfigured(): Promise<void> {
  if (audioModeConfigured || Platform.OS === 'web') return;
  const Audio = getExpoAudio();
  if (!Audio || typeof Audio.setAudioModeAsync !== 'function') return;
  audioModeConfigured = true;
  try {
    await Audio.setAudioModeAsync({
      playsInSilentMode: false,
      shouldPlayInBackground: false,
      interruptionMode: 'mixWithOthers',
    });
  } catch {
    // Ignore audio session configuration failures on unsupported devices
  }
}

function getOrCreatePlayer(event: SoundFeedbackEvent): ExpoAudioType.AudioPlayer | null {
  const existing = playerPool.get(event);
  if (existing) return existing;
  const Audio = getExpoAudio();
  if (!Audio || typeof Audio.createAudioPlayer !== 'function') return null;
  try {
    const player = Audio.createAudioPlayer(SOUND_ASSETS[event], {
      updateInterval: 500,
      keepAudioSessionActive: false,
    });
    player.volume = SOUND_VOLUMES[event];
    playerPool.set(event, player);
    return player;
  } catch {
    return null;
  }
}

/**
 * Preloads all local bundled sound clips once so rapid back-to-back QR scans
 * play with zero lag even when the phone is completely offline.
 */
export function preloadSoundEffects(): Promise<void> {
  if (preloadPromise) return preloadPromise;
  preloadPromise = (async () => {
    await loadSoundEffectsEnabled();
    if (Platform.OS === 'web') return;
    await ensureAudioModeConfigured();
    const Audio = getExpoAudio();
    if (!Audio) return;

    const events = Object.keys(SOUND_ASSETS) as SoundFeedbackEvent[];
    for (const ev of events) {
      try {
        if (typeof Audio.preload === 'function') {
          await Audio.preload(SOUND_ASSETS[ev]).catch(() => {});
        }
        getOrCreatePlayer(ev);
      } catch {
        // Never crash app startup if audio hardware is unavailable
      }
    }
  })().catch(() => {});
  return preloadPromise;
}

function triggerHapticForEvent(event: SoundFeedbackEvent): void {
  if (Platform.OS === 'web') return;
  const Haptics = getExpoHaptics();
  if (Haptics) {
    try {
      switch (event) {
        case 'qr_success':
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          return;
        case 'qr_duplicate':
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          return;
        case 'qr_error':
        case 'checkin_error':
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
          return;
        case 'checkin_success':
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
            .then(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
            .catch(() => {});
          return;
        case 'alert':
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          return;
        case 'sync_complete':
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          return;
      }
    } catch {
      // Fall through to Vibration fallback
    }
  }

  try {
    if (event === 'qr_error' || event === 'checkin_error') {
      Vibration.vibrate([0, 140, 70, 140]);
    } else if (event === 'qr_duplicate') {
      Vibration.vibrate([0, 70, 50, 70]);
    } else if (event === 'checkin_success') {
      Vibration.vibrate([0, 60, 40, 90]);
    } else {
      Vibration.vibrate(50);
    }
  } catch {
    // Ignore devices without vibration support
  }
}

function playWebFallbackTone(event: SoundFeedbackEvent): void {
  if (Platform.OS !== 'web') return;
  try {
    const scope = globalThis as unknown as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const Ctor = scope.AudioContext || scope.webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const profile = WEB_TONE_PROFILES[event];
    let offset = ctx.currentTime + 0.005;
    for (const note of profile.notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = profile.wave;
      osc.frequency.setValueAtTime(note.freq, offset);
      gain.gain.setValueAtTime(profile.vol, offset);
      gain.gain.exponentialRampToValueAtTime(0.001, offset + note.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(offset);
      osc.stop(offset + note.dur);
      offset += note.dur + note.gap;
    }
    const totalMs = Math.ceil((offset - ctx.currentTime + 0.1) * 1000);
    setTimeout(() => {
      try {
        void ctx.close();
      } catch {}
    }, totalMs);
  } catch {
    // Ignore blocked web audio
  }
}

/**
 * Plays a standardized sound effect and matching haptic tap for an app event.
 * Works 100% offline, respects the teacher's Sound Effects setting, and never throws.
 */
export async function playSoundFeedback(
  event: SoundFeedbackEvent,
  options?: { hapticOnlyWhenMuted?: boolean; skipHaptics?: boolean }
): Promise<void> {
  const now = Date.now();
  const prevAt = lastPlayedAt.get(event) || 0;
  if (now - prevAt < EVENT_DEBOUNCE_MS) {
    return;
  }
  lastPlayedAt.set(event, now);

  const enabled = await loadSoundEffectsEnabled();

  if (!options?.skipHaptics && (enabled || options?.hapticOnlyWhenMuted)) {
    triggerHapticForEvent(event);
  }

  if (!enabled) {
    return;
  }

  if (Platform.OS === 'web') {
    playWebFallbackTone(event);
    return;
  }

  try {
    await ensureAudioModeConfigured();
    const player = getOrCreatePlayer(event);
    if (!player) return;
    player.volume = SOUND_VOLUMES[event];
    try {
      await player.seekTo(0);
    } catch {
      // Initial playback before load completes does not need seekTo(0)
    }
    player.play();
  } catch {
    // Never interrupt scanning or check-in if native audio fails
  }
}

export function releaseSoundFeedbackPlayers(): void {
  playerPool.forEach((player) => {
    try {
      player.remove();
    } catch {}
  });
  playerPool.clear();
  preloadPromise = null;
}
