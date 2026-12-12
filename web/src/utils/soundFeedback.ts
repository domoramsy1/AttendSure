// AttendSure Web & Desktop - Centralized Offline Sound Feedback Utility
// File: D:\AttendSure\web\src\utils\soundFeedback.ts

/**
 * Pure Web Audio API synthesized sound feedback for AttendSure Web Portal
 * and Electron Desktop App. Works 100% offline with zero external asset
 * fetches, respects browser autoplay policies cleanly, and persists the
 * teacher's Sound Effects preference in localStorage.
 */

import { useCallback, useEffect, useState } from 'react';

export type SoundFeedbackEvent =
  | 'qr_success'
  | 'qr_duplicate'
  | 'qr_error'
  | 'checkin_success'
  | 'checkin_error'
  | 'alert'
  | 'sync_complete';

export const SOUND_EFFECTS_STORAGE_KEY = 'attendsure_sound_effects_enabled';
const SOUND_PREF_EVENT = 'attendsure:sound-effects-changed';
const EVENT_DEBOUNCE_MS = 120;

interface ToneStep {
  freq: number;
  duration: number;
  gap: number;
}

interface SoundProfile {
  wave: OscillatorType;
  volume: number;
  harmonicGain?: number;
  notes: ToneStep[];
}

const SOUND_PROFILES: Record<SoundFeedbackEvent, SoundProfile> = {
  // Crisp bright two-note ascending chime (A5 -> E6)
  qr_success: {
    wave: 'sine',
    volume: 0.13,
    harmonicGain: 0.15,
    notes: [
      { freq: 880, duration: 0.095, gap: 0.02 },
      { freq: 1318.51, duration: 0.15, gap: 0 },
    ],
  },
  // Distinct soft double mid-tone (C5 -> C5)
  qr_duplicate: {
    wave: 'triangle',
    volume: 0.11,
    notes: [
      { freq: 523.25, duration: 0.095, gap: 0.045 },
      { freq: 523.25, duration: 0.11, gap: 0 },
    ],
  },
  // Gentle low descending error tone (E4 -> B3)
  qr_error: {
    wave: 'sawtooth',
    volume: 0.075,
    notes: [
      { freq: 329.63, duration: 0.12, gap: 0.03 },
      { freq: 246.94, duration: 0.18, gap: 0 },
    ],
  },
  // Celebratory triad + octave chime (C5 -> E5 -> G5 -> C6)
  checkin_success: {
    wave: 'sine',
    volume: 0.13,
    harmonicGain: 0.12,
    notes: [
      { freq: 523.25, duration: 0.085, gap: 0.015 },
      { freq: 659.25, duration: 0.085, gap: 0.015 },
      { freq: 783.99, duration: 0.09, gap: 0.015 },
      { freq: 1046.5, duration: 0.21, gap: 0 },
    ],
  },
  // Clear alert double-low tone (D4 -> A3)
  checkin_error: {
    wave: 'sawtooth',
    volume: 0.085,
    notes: [
      { freq: 293.66, duration: 0.14, gap: 0.04 },
      { freq: 220, duration: 0.22, gap: 0 },
    ],
  },
  // Subtle gentle notification bell (G5 -> B5)
  alert: {
    wave: 'sine',
    volume: 0.09,
    harmonicGain: 0.12,
    notes: [
      { freq: 783.99, duration: 0.1, gap: 0.025 },
      { freq: 987.77, duration: 0.16, gap: 0 },
    ],
  },
  // Light uplifting sync completion chime (F5 -> A5 -> C6)
  sync_complete: {
    wave: 'sine',
    volume: 0.1,
    harmonicGain: 0.12,
    notes: [
      { freq: 698.46, duration: 0.08, gap: 0.015 },
      { freq: 880, duration: 0.08, gap: 0.015 },
      { freq: 1046.5, duration: 0.15, gap: 0 },
    ],
  },
};

let sharedAudioContext: AudioContext | null = null;
const lastPlayedAt = new Map<SoundFeedbackEvent, number>();

export function getSoundEffectsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_EFFECTS_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function setSoundEffectsEnabled(enabled: boolean): boolean {
  const next = Boolean(enabled);
  try {
    localStorage.setItem(SOUND_EFFECTS_STORAGE_KEY, next ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<boolean>(SOUND_PREF_EVENT, { detail: next }));
  }
  return next;
}

export function useSoundEffectsSetting(): {
  soundEffectsEnabled: boolean;
  setSoundEffects: (next: boolean) => void;
  toggleSoundEffects: () => void;
} {
  const [enabled, setEnabled] = useState<boolean>(() => getSoundEffectsEnabled());

  useEffect(() => {
    const onCustomChange = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      setEnabled(typeof detail === 'boolean' ? detail : getSoundEffectsEnabled());
    };
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === SOUND_EFFECTS_STORAGE_KEY) {
        setEnabled(getSoundEffectsEnabled());
      }
    };
    window.addEventListener(SOUND_PREF_EVENT, onCustomChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SOUND_PREF_EVENT, onCustomChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setSoundEffects = useCallback((next: boolean) => {
    const saved = setSoundEffectsEnabled(next);
    setEnabled(saved);
  }, []);

  const toggleSoundEffects = useCallback(() => {
    const saved = setSoundEffectsEnabled(!getSoundEffectsEnabled());
    setEnabled(saved);
  }, []);

  return {
    soundEffectsEnabled: enabled,
    setSoundEffects,
    toggleSoundEffects,
  };
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new Ctor();
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
}

/**
 * Unlocks the browser's AudioContext on the first pointer or keyboard gesture
 * so subsequent webcam QR scan chimes play immediately with zero autoplay errors.
 */
export function unlockSoundEffectsAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

function scheduleSoundOnContext(ctx: AudioContext, profile: SoundProfile): void {
  let offset = ctx.currentTime + 0.005;

  for (const step of profile.notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = profile.wave;
    osc.frequency.setValueAtTime(step.freq, offset);

    // Smooth 8ms attack and exponential bell decay to prevent speaker clicks
    gain.gain.setValueAtTime(0.0001, offset);
    gain.gain.linearRampToValueAtTime(profile.volume, offset + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, offset + step.duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(offset);
    osc.stop(offset + step.duration + 0.01);

    if (profile.harmonicGain) {
      const overtone = ctx.createOscillator();
      const overtoneGain = ctx.createGain();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(step.freq * 2, offset);
      overtoneGain.gain.setValueAtTime(0.0001, offset);
      overtoneGain.gain.linearRampToValueAtTime(profile.volume * profile.harmonicGain, offset + 0.008);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0005, offset + step.duration * 0.85);
      overtone.connect(overtoneGain);
      overtoneGain.connect(ctx.destination);
      overtone.start(offset);
      overtone.stop(offset + step.duration + 0.01);
    }

    offset += step.duration + step.gap;
  }
}

/**
 * Plays a standardized offline-ready sound chime on Web Portal and Electron Desktop.
 * Respects the teacher's persistent Sound Effects toggle and never throws.
 */
export function playSoundFeedback(
  event: SoundFeedbackEvent,
  options?: { force?: boolean }
): void {
  if (!options?.force && !getSoundEffectsEnabled()) {
    return;
  }

  const now = Date.now();
  const prevAt = lastPlayedAt.get(event) || 0;
  if (now - prevAt < EVENT_DEBOUNCE_MS) {
    return;
  }
  lastPlayedAt.set(event, now);

  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    const profile = SOUND_PROFILES[event];
    if (!profile) return;

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            scheduleSoundOnContext(ctx, profile);
          }
        })
        .catch(() => {});
      return;
    }

    scheduleSoundOnContext(ctx, profile);
  } catch {
    // Browser autoplay policy or restricted audio device; fail silently
  }
}
