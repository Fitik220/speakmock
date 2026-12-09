import { formatTime } from '../engine/format';
import s from './TimerRing.module.css';

const R = 88;
const CIRC = 2 * Math.PI * R; // ≈ 553

/** Circular countdown. remaining/total in seconds. */
export function TimerRing({ remaining, total }: { remaining: number; total: number }) {
  const offset = Math.round(CIRC * (1 - remaining / total));
  return (
    <div
      className={s.ring}
      role="timer"
      aria-label={`${formatTime(remaining)} left of ${formatTime(total)}`}
    >
      <svg aria-hidden="true" width="200" height="200" viewBox="0 0 200 200">
        <circle cx="100" cy="100" r={R} fill="none" stroke="#E9EDFC" strokeWidth="12" />
        <circle
          cx="100"
          cy="100"
          r={R}
          fill="none"
          stroke="#2448D8"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={Math.round(CIRC)}
          strokeDashoffset={offset}
          transform="rotate(-90 100 100)"
        />
      </svg>
      <div className={s.center}>
        <span className={s.time}>{formatTime(remaining)}</span>
        <span className={s.caption}>left of {formatTime(total)}</span>
      </div>
    </div>
  );
}
