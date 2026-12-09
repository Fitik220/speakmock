import { useRef } from 'react';
import { rmsToLevel } from '../audio/levels';
import { useLevelSamples } from '../audio/useLevel';
import s from './Waveform.module.css';

interface WaveformProps {
  /** Bar heights (px) for the static look; also sets bar count and max height. */
  heights: number[];
  boxHeight: number;
  /** Drive bars from the live microphone level. */
  live?: boolean;
}

const MIN_H = 4;

export function Waveform({ heights, boxHeight, live }: WaveformProps) {
  const bars = useRef<(HTMLSpanElement | null)[]>([]);
  const history = useRef<number[]>(new Array(heights.length).fill(0));
  const maxH = Math.max(...heights);

  useLevelSamples((rms) => {
    const h = history.current;
    h.shift();
    h.push(rms);
    h.forEach((v, i) => {
      const el = bars.current[i];
      // Slight per-bar variation so a steady tone still looks like a wave.
      const jitter = 0.75 + 0.25 * Math.abs(Math.sin(i * 1.7));
      if (el) el.style.height = `${Math.round(MIN_H + rmsToLevel(v) * jitter * (maxH - MIN_H))}px`;
    });
  }, !!live);

  return (
    <div className={s.wave} style={{ height: boxHeight }} aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          className={s.bar}
          style={{ height: live ? MIN_H : h }}
          ref={(el) => {
            bars.current[i] = el;
          }}
        />
      ))}
    </div>
  );
}
