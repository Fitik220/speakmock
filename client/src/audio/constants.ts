// All audio thresholds in one place. RMS values are linear amplitude (0–1)
// from AnalyserNode.getFloatTimeDomainData.

/** Analyser FFT size — 2048 samples ≈ 43 ms at 48 kHz. */
export const ANALYSER_FFT_SIZE = 2048;

/** Level meter: dB range mapped to 0–1. */
export const LEVEL_MIN_DB = -60;
export const LEVEL_MAX_DB = -10;

/** "Microphone is working" on Start: a sound above this RMS within the window. */
export const MIC_OK_RMS = 0.02;
export const MIC_OK_WINDOW_MS = 3000;

/** Meter/waveform history sampling interval. */
export const LEVEL_SAMPLE_MS = 80;

// ── VAD ────────────────────────────────────────────────────────────────
/** How often the VAD samples the analyser (setInterval keeps running in background tabs). */
export const VAD_TICK_MS = 50;
/** Noise-floor calibration window at the start of a recording. */
export const VAD_CALIBRATION_MS = 500;
/** Speech threshold = noise floor × this multiplier… */
export const VAD_NOISE_MULTIPLIER = 3;
/** …but never below / above these limits. */
export const VAD_MIN_THRESHOLD = 0.012;
export const VAD_MAX_THRESHOLD = 0.06;
/** Sound must stay above threshold this long to count as speech (ignores clicks). */
export const VAD_SPEECH_MIN_MS = 150;
/** Auto-stop: silence after speech. */
export const VAD_SILENCE_MS = 4000;
/** "We can't hear you": no speech since the recording started. */
export const VAD_NO_INPUT_MS = 5000;

/** Keep the mic open briefly after the last consumer leaves (avoids flicker on route change). */
export const MIC_RELEASE_GRACE_MS = 400;

/** Test recording length on Start / in Settings. */
export const TEST_RECORDING_MS = 5000;
