import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { TestLength } from '../engine/plan';

export type RecordingQuality = 'standard' | 'high';
export const SPEECH_RATES = [0.85, 1, 1.15] as const;
export type SpeechRate = (typeof SPEECH_RATES)[number];

/** Sentinel for "let the browser pick" — never sent as an exact deviceId constraint. */
export const DEFAULT_DEVICE_ID = 'default';

export interface Settings {
  /** Selected microphone (deviceId from enumerateDevices) or DEFAULT_DEVICE_ID. */
  deviceId: string;
  quality: RecordingQuality;
  /** Pre-rendered examiner voice (public/audio/{id}): 'harry' (male) | 'emily' (female). */
  examinerVoice: string;
  /** Fallback browser voice (SpeechSynthesisVoice.voiceURI), null = first English voice. */
  voiceURI: string | null;
  rate: SpeechRate;
  /** 0–1 */
  volume: number;
  showQuestionText: boolean;
  autoStopOnSilence: boolean;
  /** Recording starts by itself when the examiner finishes the question. */
  autoStartAnswer: boolean;
  hotkeys: boolean;
  /** Start screen: Quick (~10 min) or Full exam (11–14 min). */
  testLength: TestLength;
}

interface SettingsStore extends Settings {
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}

export const DEFAULT_SETTINGS: Settings = {
  deviceId: DEFAULT_DEVICE_ID,
  quality: 'standard',
  examinerVoice: 'harry',
  voiceURI: null,
  rate: 1,
  volume: 1,
  showQuestionText: true,
  autoStopOnSilence: true,
  autoStartAnswer: false,
  hotkeys: true,
  testLength: 'quick',
};

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      set: (key, value) => set({ [key]: value } as Partial<Settings>),
    }),
    {
      name: 'speakmock.settings',
      version: 1,
      // localStorage may throw (private mode, blocked storage) — fall back to memory.
      storage: createJSONStorage(() => {
        try {
          const k = '__sm_probe__';
          localStorage.setItem(k, k);
          localStorage.removeItem(k);
          return localStorage;
        } catch {
          const mem = new Map<string, string>();
          return {
            getItem: (k) => mem.get(k) ?? null,
            setItem: (k, v) => void mem.set(k, v),
            removeItem: (k) => void mem.delete(k),
          };
        }
      }),
      partialize: (s): Settings => {
        const out = { ...DEFAULT_SETTINGS };
        for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
          (out as Record<string, unknown>)[k] = s[k];
        }
        return out;
      },
    },
  ),
);
