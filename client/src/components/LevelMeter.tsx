import { useRef } from 'react';
import { MIC_OK_RMS } from '../audio/constants';
import { rmsToLevel } from '../audio/levels';
import { useLevelSamples } from '../audio/useLevel';
import s from './LevelMeter.module.css';

const BARS = 24;
const MIN_H = 6;
const MAX_H = 32;

/** Scrolling mic level history (newest on the right). Real AnalyserNode data. */
export function LevelMeter({ live }: { live: boolean }) {
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const history = useRef<number[]>(new Array(BARS).fill(0));

  useLevelSamples((rms) => {
    const h = history.current;
    h.shift();
    h.push(rms);
    h.forEach((v, i) => {
      const el = bars.current[i];
      if (!el) return;
      const loud = v >= MIC_OK_RMS / 2;
      el.style.height = `${loud ? Math.round(MIN_H + rmsToLevel(v) * (MAX_H - MIN_H)) : MIN_H}px`;
      el.style.background = loud ? 'var(--c-accent)' : 'var(--c-border-input)';
    });
  }, live);

  return (
    <div className={s.meter} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <span
          key={i}
          className={s.bar}
          ref={(el) => {
            bars.current[i] = el;
          }}
        />
      ))}
    </div>
  );
}
