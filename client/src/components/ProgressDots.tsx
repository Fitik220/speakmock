import s from './ProgressDots.module.css';

/** `done` finished questions, the next one is "current", the rest are pending. */
export function ProgressDots({ total, done }: { total: number; done: number }) {
  return (
    <div className={s.dots} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`${s.dot} ${i < done ? s.done : i === done ? s.current : ''}`} />
      ))}
    </div>
  );
}
