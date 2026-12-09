import { LEVEL_MAX_DB, LEVEL_MIN_DB } from './constants';

const buffers = new WeakMap<AnalyserNode, Float32Array<ArrayBuffer>>();

/** Root-mean-square amplitude of the current analyser frame (0–1). */
export function readRms(analyser: AnalyserNode): number {
  let buf = buffers.get(analyser);
  if (!buf || buf.length !== analyser.fftSize) {
    buf = new Float32Array(analyser.fftSize);
    buffers.set(analyser, buf);
  }
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

/** RMS → 0–1 on a dB scale, for meters. */
export function rmsToLevel(rms: number): number {
  if (rms <= 0) return 0;
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db - LEVEL_MIN_DB) / (LEVEL_MAX_DB - LEVEL_MIN_DB)));
}
