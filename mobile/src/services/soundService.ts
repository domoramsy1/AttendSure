// AttendSure Mobile - Sound & Schedule Alarm Service
// File: D:\AttendSure\mobile\src\services\soundService.ts

/**
 * AttendSure - Audio, Haptic & Schedule Alarm Service
 * Delegates short UI/scanner feedback to the bundled offline soundFeedback
 * engine while preserving recurring schedule alarm chimes & vibrations.
 */

import { Vibration, Platform } from 'react-native';
import {
  playSoundFeedback,
  preloadSoundEffects,
  useSoundEffectsSetting,
  type SoundFeedbackEvent,
} from '../utils/soundFeedback';

export {
  playSoundFeedback,
  preloadSoundEffects,
  useSoundEffectsSetting,
  type SoundFeedbackEvent,
};

export const playScanSuccessSound = async (): Promise<void> => {
  await playSoundFeedback('qr_success');
};

export const playScanWarningSound = async (): Promise<void> => {
  await playSoundFeedback('qr_duplicate');
};

export const playScanErrorSound = async (): Promise<void> => {
  await playSoundFeedback('qr_error');
};

export const playTeacherCheckInSuccessSound = async (): Promise<void> => {
  await playSoundFeedback('checkin_success');
};

export const playTeacherCheckInErrorSound = async (): Promise<void> => {
  await playSoundFeedback('checkin_error');
};

export const playAlertChimeSound = async (): Promise<void> => {
  await playSoundFeedback('alert');
};

export const playSyncCompleteSound = async (): Promise<void> => {
  await playSoundFeedback('sync_complete');
};

export type AlarmToneKind = 'TIME_IN' | 'TIME_OUT' | 'CLASS_PERIOD';

interface MinimalOscillator {
  type: string;
  frequency: {
    setValueAtTime: (frequency: number, startTime: number) => void;
  };
  connect: (destination: unknown) => void;
  start: (when?: number) => void;
  stop: (when?: number) => void;
}

interface MinimalGainNode {
  gain: {
    setValueAtTime: (value: number, startTime: number) => void;
    exponentialRampToValueAtTime: (value: number, endTime: number) => void;
  };
  connect: (destination: unknown) => void;
}

interface MinimalAudioContext {
  currentTime: number;
  destination: unknown;
  createOscillator: () => MinimalOscillator;
  createGain: () => MinimalGainNode;
  close?: () => Promise<void> | void;
}

type AudioContextCtor = new () => MinimalAudioContext;

const ALARM_TONE_PROFILES: Record<
  AlarmToneKind,
  { notes: number[]; durationSec: number; wave: string; vibrate: number[] }
> = {
  TIME_IN: {
    notes: [587.33, 739.99, 880, 1174.66],
    durationSec: 0.16,
    wave: 'triangle',
    vibrate: [0, 450, 180, 450, 180, 650],
  },
  TIME_OUT: {
    notes: [1046.5, 880, 783.99, 523.25],
    durationSec: 0.17,
    wave: 'sine',
    vibrate: [0, 500, 220, 500, 220, 500],
  },
  CLASS_PERIOD: {
    notes: [880, 1108.73, 880, 1318.51, 1318.51],
    durationSec: 0.15,
    wave: 'triangle',
    vibrate: [0, 350, 150, 350, 150, 350, 150, 600],
  },
};

let activeAlarmTimer: ReturnType<typeof setInterval> | null = null;

function playWebAlarmNotes(kind: AlarmToneKind): void {
  if (Platform.OS !== 'web') return;
  try {
    const scope = globalThis as unknown as {
      AudioContext?: AudioContextCtor;
      webkitAudioContext?: AudioContextCtor;
    };
    const Ctor = scope.AudioContext || scope.webkitAudioContext;
    if (!Ctor) return;

    const ctx = new Ctor();
    const profile = ALARM_TONE_PROFILES[kind] || ALARM_TONE_PROFILES.CLASS_PERIOD;
    let offset = ctx.currentTime + 0.02;

    for (const freq of profile.notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = profile.wave;
      osc.frequency.setValueAtTime(freq, offset);

      gain.gain.setValueAtTime(0.22, offset);
      gain.gain.exponentialRampToValueAtTime(0.001, offset + profile.durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(offset);
      osc.stop(offset + profile.durationSec);
      offset += profile.durationSec + 0.05;
    }

    const totalMs = Math.ceil((profile.notes.length * (profile.durationSec + 0.05) + 0.15) * 1000);
    setTimeout(() => {
      try {
        ctx.close?.();
      } catch {}
    }, totalMs);
  } catch {}
}

export const playScheduleAlarmOnce = (kind: AlarmToneKind): void => {
  const profile = ALARM_TONE_PROFILES[kind] || ALARM_TONE_PROFILES.CLASS_PERIOD;
  if (Platform.OS === 'web') {
    playWebAlarmNotes(kind);
    return;
  }
  void playSoundFeedback('alert', { skipHaptics: true });
  try {
    Vibration.vibrate(profile.vibrate, false);
  } catch {}
};

export const startScheduleAlarmLoop = (kind: AlarmToneKind): void => {
  stopScheduleAlarmLoop();
  const profile = ALARM_TONE_PROFILES[kind] || ALARM_TONE_PROFILES.CLASS_PERIOD;
  if (Platform.OS === 'web') {
    playWebAlarmNotes(kind);
    activeAlarmTimer = setInterval(() => {
      playWebAlarmNotes(kind);
    }, 3400);
    return;
  }
  void playSoundFeedback('alert', { skipHaptics: true });
  try {
    Vibration.vibrate(profile.vibrate, true);
  } catch {}
};

export const stopScheduleAlarmLoop = (): void => {
  if (activeAlarmTimer) {
    clearInterval(activeAlarmTimer);
    activeAlarmTimer = null;
  }
  if (Platform.OS !== 'web') {
    try {
      Vibration.cancel();
    } catch {}
  }
};
