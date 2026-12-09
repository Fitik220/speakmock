import type { RecordingQuality } from '../store/settings';

export interface QualityPreset {
  sampleRate: number;
  channelCount: number;
  audioBitsPerSecond: number;
  label: string;
  description: string;
}

export const QUALITY_PRESETS: Record<RecordingQuality, QualityPreset> = {
  standard: {
    sampleRate: 16000,
    channelCount: 1,
    audioBitsPerSecond: 32000,
    label: 'Standard',
    description: '16 kHz · mono · 32 kbps — smaller files, faster upload',
  },
  high: {
    sampleRate: 48000,
    channelCount: 1,
    audioBitsPerSecond: 64000,
    label: 'High',
    description: '48 kHz · mono · 64 kbps — clearest sound',
  },
};

/** getUserMedia audio constraints for a preset (+ optional exact device). */
export function audioConstraints(
  quality: RecordingQuality,
  deviceId?: string,
): MediaTrackConstraints {
  const p = QUALITY_PRESETS[quality];
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    // "ideal" — browsers may resample; an exact rate would fail on many devices.
    sampleRate: { ideal: p.sampleRate },
    channelCount: { ideal: p.channelCount },
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
}
