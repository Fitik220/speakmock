import { useCallback, useEffect, useState } from 'react';
import { useSettings } from '../store/settings';
import { useMic } from './micManager';
import { useRecorder, type RecordingResult } from './useRecorder';
import { createVad } from './vad';
import { useLatest } from './useLatest';

/**
 * Mic button behaviour for Part 1 / Part 3: record one answer, auto-stop on
 * silence (if enabled in settings) and flag "We can't hear you".
 * Where the answer goes next is the test engine's job (Stage 3).
 */
export function useAnswerRecording(onDone?: (r: RecordingResult | null) => void) {
  const rec = useRecorder();
  const analyser = useMic((s) => s.analyser);
  const autoStop = useSettings((s) => s.autoStopOnSilence);
  const [noInput, setNoInput] = useState(false);
  const [lastResult, setLastResult] = useState<RecordingResult | null>(null);
  const done = useLatest(onDone);

  const stop = useCallback(async () => {
    const r = await rec.stop();
    setNoInput(false);
    setLastResult(r);
    done.current?.(r);
  }, [rec, done]);

  const stopRef = useLatest(stop);

  useEffect(() => {
    if (!rec.recording || !analyser) return;
    const vad = createVad(analyser, {
      onNoInput: () => setNoInput(true),
      onSpeech: () => setNoInput(false),
      onSilence: () => {
        if (autoStop) void stopRef.current();
      },
    });
    return () => vad.stop();
  }, [rec.recording, analyser, autoStop, stopRef]);

  const toggle = useCallback(() => {
    if (rec.recording) void stop();
    else if (rec.state === 'idle') {
      setNoInput(false);
      void rec.start();
    }
  }, [rec, stop]);

  return { ...rec, toggle, stop, noInput, lastResult };
}
