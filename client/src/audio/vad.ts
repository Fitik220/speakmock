// Voice-activity detection by RMS with an adaptive threshold.
// The first VAD_CALIBRATION_MS of each recording measure the noise floor.
import {
  VAD_CALIBRATION_MS,
  VAD_MAX_THRESHOLD,
  VAD_MIN_THRESHOLD,
  VAD_NOISE_MULTIPLIER,
  VAD_NO_INPUT_MS,
  VAD_SILENCE_MS,
  VAD_SPEECH_MIN_MS,
  VAD_TICK_MS,
} from './constants';
import { readRms } from './levels';

export interface VadCallbacks {
  /** VAD_SILENCE_MS of silence after speech — use for auto-stop. Fires once per speech run. */
  onSilence?: () => void;
  /** No speech for VAD_NO_INPUT_MS since start — "We can't hear you". Fires once. */
  onNoInput?: () => void;
  /** Speech detected (first time and after every silence). */
  onSpeech?: () => void;
}

export interface VadOptions {
  silenceMs?: number;
  noInputMs?: number;
}

export interface VadHandle {
  stop: () => void;
  /** While paused, sound does not count towards speechMs. */
  setPaused: (paused: boolean) => void;
  /** Total time the level was above the speech threshold. */
  readonly speechMs: number;
  /** Current threshold (for debugging / tests). */
  readonly threshold: number;
}

/** Noise floor from calibration samples: the median of the quieter half, so a
 *  user who starts talking immediately doesn't inflate it. */
export function noiseFloor(samples: number[]): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const lower = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
  return lower[Math.floor(lower.length / 2)];
}

export function thresholdFor(floor: number): number {
  return Math.min(VAD_MAX_THRESHOLD, Math.max(VAD_MIN_THRESHOLD, floor * VAD_NOISE_MULTIPLIER));
}

export function createVad(
  analyser: AnalyserNode,
  cb: VadCallbacks,
  opts: VadOptions = {},
): VadHandle {
  const silenceMs = opts.silenceMs ?? VAD_SILENCE_MS;
  const noInputMs = opts.noInputMs ?? VAD_NO_INPUT_MS;
  const start = performance.now();
  const calib: number[] = [];
  let threshold = VAD_MIN_THRESHOLD;
  let calibrated = false;
  let everSpoke = false;
  let speaking = false;
  let aboveSince = 0;
  let belowSince = 0;
  let noInputFired = false;
  let silenceFired = false;
  let speechMs = 0;
  let paused = false;
  let last = start;

  const id = window.setInterval(() => {
    const now = performance.now();
    const t = now - start;
    const rms = readRms(analyser);
    const dt = now - last;
    last = now;

    if (!calibrated) {
      calib.push(rms);
      if (t >= VAD_CALIBRATION_MS) {
        threshold = thresholdFor(noiseFloor(calib));
        calibrated = true;
      }
    }

    // Speech detection works during calibration too (with the minimum threshold).
    if (rms >= threshold) {
      if (!paused) speechMs += dt;
      belowSince = 0;
      if (!aboveSince) aboveSince = now;
      if (!speaking && now - aboveSince >= VAD_SPEECH_MIN_MS) {
        speaking = true;
        everSpoke = true;
        silenceFired = false;
        cb.onSpeech?.();
      }
    } else {
      aboveSince = 0;
      if (!belowSince) belowSince = now;
      if (speaking && now - belowSince >= silenceMs && !silenceFired) {
        speaking = false;
        silenceFired = true;
        cb.onSilence?.();
      }
    }

    if (!everSpoke && !noInputFired && t >= noInputMs) {
      noInputFired = true;
      cb.onNoInput?.();
    }
  }, VAD_TICK_MS);

  return {
    stop: () => window.clearInterval(id),
    setPaused: (p) => {
      paused = p;
    },
    get speechMs() {
      return Math.round(speechMs);
    },
    get threshold() {
      return threshold;
    },
  };
}
