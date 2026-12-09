// MediaRecorder without React — used by the test engine (one answer at a time).
// useRecorder (Start / Settings mic test) keeps its own hook version.
import { useSettings } from '../store/settings';
import { QUALITY_PRESETS } from './quality';
import { pickMimeType, type RecordingResult } from './useRecorder';

export interface Recording {
  stop(): Promise<RecordingResult | null>;
  pause(): void;
  resume(): void;
  /** Resolves when the recording ended by itself (stream ended). */
  readonly ended: Promise<void>;
}

export function startRecording(stream: MediaStream): Recording | null {
  const mimeType = pickMimeType();
  const { quality } = useSettings.getState();
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      audioBitsPerSecond: QUALITY_PRESETS[quality].audioBitsPerSecond,
    });
  } catch {
    return null;
  }
  const chunks: Blob[] = [];
  const startedAt = Date.now();
  let t0 = performance.now();
  let pausedMs = 0;
  let pausedAt = 0;
  let result: RecordingResult | null = null;
  let endedResolve!: () => void;
  const ended = new Promise<void>((r) => (endedResolve = r));

  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  rec.onstop = () => {
    if (pausedAt) pausedMs += performance.now() - pausedAt;
    const type = rec.mimeType || mimeType || 'audio/webm';
    result = chunks.length
      ? {
          blob: new Blob(chunks, { type }),
          mimeType: type,
          durationMs: Math.round(performance.now() - t0 - pausedMs),
          startedAt,
        }
      : null;
    endedResolve();
  };
  rec.start(250); // timeslice → partial data survives an abrupt stream end
  t0 = performance.now();

  return {
    ended,
    async stop() {
      if (rec.state !== 'inactive') rec.stop();
      await ended;
      return result;
    },
    pause() {
      if (rec.state === 'recording') {
        rec.pause();
        pausedAt = performance.now();
      }
    },
    resume() {
      if (rec.state === 'paused') {
        rec.resume();
        pausedMs += performance.now() - pausedAt;
        pausedAt = 0;
      }
    },
  };
}
