import { StopwatchIcon } from './icons';
import s from './TimerPill.module.css';

export function TimerPill({ elapsed, total }: { elapsed: string; total: string }) {
  return (
    <span className={s.pill} aria-label={`Part time ${elapsed} of about ${total}`}>
      <StopwatchIcon />
      {elapsed} <span className={s.total}>/ ~{total}</span>
    </span>
  );
}
