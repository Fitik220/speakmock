import { useEffect, useRef, useState } from 'react';
import { TEST_RECORDING_MS } from '../audio/constants';
import { acquireMic, useMic } from '../audio/micManager';
import { useElapsed } from '../audio/useLevel';
import { useRecorder, type RecordingResult } from '../audio/useRecorder';
import { formatTime } from '../engine/format';
import { PauseIcon, PlayIcon } from './icons';
import s from './MicTest.module.css';

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

/** "Record 5-second test" → play it back. Used on Start and in Settings. */
export function MicTest({ onRecord }: { onRecord?: () => void } = {}) {
  const requesting = useMic((st) => st.requesting);
  // Only this button's own permission request changes its label.
  const [asking, setAsking] = useState(false);
  const rec = useRecorder();
  const elapsed = useElapsed(rec.startedAt, 200);
  const [result, setResult] = useState<RecordingResult | null>(null);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);

  const cleanup = () => {
    audio.current?.pause();
    audio.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setPlaying(false);
  };
  useEffect(() => cleanup, []);

  // Fixed-length recording. The mic stays open while it runs.
  const { recording, stop } = rec;
  useEffect(() => (recording ? acquireMic() : undefined), [recording]);
  useEffect(() => {
    if (!recording) return;
    const id = window.setTimeout(() => {
      void stop().then(setResult);
    }, TEST_RECORDING_MS);
    return () => window.clearTimeout(id);
  }, [recording, stop]);

  const record = async () => {
    cleanup();
    setResult(null);
    onRecord?.();
    setAsking(!useMic.getState().stream);
    await rec.start();
    setAsking(false);
  };

  const togglePlay = () => {
    if (!result) return;
    if (playing) {
      audio.current?.pause();
      return;
    }
    if (!audio.current) {
      url.current = URL.createObjectURL(result.blob);
      const a = new Audio(url.current);
      a.onended = () => setPlaying(false);
      a.onpause = () => setPlaying(false);
      a.onplay = () => setPlaying(true);
      audio.current = a;
    }
    audio.current.currentTime = 0;
    void audio.current.play().catch(() => setPlaying(false));
  };

  if (rec.recording || rec.state === 'stopping') {
    const left = Math.max(0, TEST_RECORDING_MS - elapsed);
    return (
      <div className={s.wrap}>
        <div className={s.row}>
          <button
            type="button"
            className={`${s.btn} ${s.rec}`}
            onClick={() => void stop().then(setResult)}
          >
            <span className={s.dot} />
            Recording… {Math.ceil(left / 1000)} s — tap to stop
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={s.wrap}>
      <div className={s.row}>
        {result ? (
          <>
            <button
              type="button"
              className={s.btn}
              onClick={togglePlay}
              aria-label={playing ? 'Pause test recording' : 'Play test recording'}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
              {playing ? 'Pause' : 'Play'} · {formatTime(result.durationMs / 1000)}
            </button>
            <button
              type="button"
              className={s.link}
              onClick={() => void record()}
              disabled={requesting}
            >
              Record again
            </button>
          </>
        ) : (
          <button
            type="button"
            className={s.btn}
            onClick={() => void record()}
            disabled={requesting}
          >
            {asking && requesting ? 'Waiting for microphone permission…' : 'Record 5-second test'}
          </button>
        )}
      </div>
      {result && (
        <span className={s.meta}>
          {result.mimeType} · {(result.durationMs / 1000).toFixed(1)} s · {kb(result.blob.size)}
        </span>
      )}
      {rec.error && <span className={s.error}>{rec.error}</span>}
    </div>
  );
}
