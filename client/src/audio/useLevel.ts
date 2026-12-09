import { useEffect, useRef, useState } from 'react';
import { LEVEL_SAMPLE_MS, MIC_OK_RMS, MIC_OK_WINDOW_MS } from './constants';
import { subscribeLevel } from './micManager';
import { useLatest } from './useLatest';

/**
 * Calls `onSample(rms)` every LEVEL_SAMPLE_MS with the peak RMS of that slice.
 * Drives meters/waveforms via refs (no React re-render per frame).
 */
export function useLevelSamples(onSample: (peakRms: number) => void, enabled = true): void {
  const cb = useLatest(onSample);
  useEffect(() => {
    if (!enabled) return;
    let peak = 0;
    let last = performance.now();
    return subscribeLevel((rms) => {
      peak = Math.max(peak, rms);
      const now = performance.now();
      if (now - last >= LEVEL_SAMPLE_MS) {
        cb.current(peak);
        peak = 0;
        last = now;
      }
    });
  }, [enabled, cb]);
}

/** True if a sound above MIC_OK_RMS was heard within the last MIC_OK_WINDOW_MS. */
export function useRecentSound(enabled: boolean): boolean {
  const [heard, setHeard] = useState(false);
  const lastLoud = useRef(0);
  useLevelSamples((rms) => {
    if (rms >= MIC_OK_RMS) lastLoud.current = performance.now();
  }, enabled);
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => {
      setHeard(lastLoud.current > 0 && performance.now() - lastLoud.current <= MIC_OK_WINDOW_MS);
    }, 250);
    return () => window.clearInterval(id);
  }, [enabled]);
  return enabled && heard;
}

/** Re-renders every `ms` while `since` is set; returns elapsed ms. */
export function useElapsed(since: number | null, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since == null) return;
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [since, ms]);
  return since == null ? 0 : Math.max(0, now - since);
}
