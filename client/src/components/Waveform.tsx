import s from './Waveform.module.css';

/** Static waveform from bar heights (px). Live AnalyserNode data comes in Stage 2. */
export function Waveform({ heights, boxHeight }: { heights: number[]; boxHeight: number }) {
  return (
    <div className={s.wave} style={{ height: boxHeight }} aria-hidden="true">
      {heights.map((h, i) => (
        <span key={i} className={s.bar} style={{ height: h }} />
      ))}
    </div>
  );
}
