import { useCallback, useEffect, useRef, useState } from 'react';
import { useSettings } from '../store/settings';
import { resumeAudioContext } from './audioContext';
import { requestMic, useMic } from './micManager';
import { QUALITY_PRESETS } from './quality';

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  /** Epoch ms */
  startedAt: number;
}

export type RecorderState = 'idle' | 'recording' | 'stopping';

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** First supported container: webm/opus (Chrome, Edge, Firefox) → ogg/opus → mp4 (Safari). */
export function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  return MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

/**
 * One answer = one Blob. start() is a user action: if the mic is not open yet it
 * asks for permission first (browser prompt), then records from the live stream.
 * If the stream ends mid-recording (device unplugged / switched), the recording
 * is finalized with what was captured.
 */
export function useRecorder() {
  const stream = useMic((s) => s.stream);
  const quality = useSettings((s) => s.quality);
  const [state, setState] = useState<RecorderState>('idle');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recRef = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const t0 = useRef(0);
  const pending = useRef<((r: RecordingResult | null) => void) | null>(null);
  const lastResolved = useRef<RecordingResult | null>(null);

  const requesting = useRef(false);

  const start = useCallback(async (): Promise<boolean> => {
    if (recRef.current || requesting.current) return false;
    void resumeAudioContext(); // inside the click — browsers need a gesture
    let stream = useMic.getState().stream;
    if (!stream) {
      requesting.current = true;
      const result = await requestMic();
      requesting.current = false;
      stream = useMic.getState().stream;
      if (result !== 'granted' || !stream) return false; // UI shows the blocked state / error
    }
    const mimeType = pickMimeType();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        audioBitsPerSecond: QUALITY_PRESETS[quality].audioBitsPerSecond,
      });
    } catch {
      setError('Recording is not supported in this browser.');
      return false;
    }
    chunks.current = [];
    lastResolved.current = null;
    const started = Date.now();
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.current.push(e.data);
    };
    rec.onstop = () => {
      const durationMs = Math.round(performance.now() - t0.current);
      const type = rec.mimeType || mimeType || 'audio/webm';
      const result: RecordingResult | null = chunks.current.length
        ? {
            blob: new Blob(chunks.current, { type }),
            mimeType: type,
            durationMs,
            startedAt: started,
          }
        : null;
      recRef.current = null;
      lastResolved.current = result;
      setState('idle');
      setStartedAt(null);
      pending.current?.(result);
      pending.current = null;
    };
    recRef.current = rec;
    t0.current = performance.now();
    rec.start(250); // timeslice → partial data survives an abrupt stream end
    setError(null);
    setStartedAt(started);
    setState('recording');
    return true;
  }, [quality]);

  const stop = useCallback((): Promise<RecordingResult | null> => {
    const rec = recRef.current;
    if (!rec) return Promise.resolve(lastResolved.current);
    return new Promise((resolve) => {
      pending.current = resolve;
      if (rec.state !== 'inactive') {
        setState('stopping');
        rec.stop();
      }
    });
  }, []);

  // Stream replaced/closed under us → finalize.
  useEffect(() => {
    const rec = recRef.current;
    if (rec && rec.stream !== stream && rec.state !== 'inactive') rec.stop();
  }, [stream]);

  // Unmount: stop without keeping the result.
  useEffect(
    () => () => {
      const rec = recRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.onstop = null;
        rec.stop();
      }
      recRef.current = null;
    },
    [],
  );

  return { state, recording: state === 'recording', startedAt, error, start, stop };
}
