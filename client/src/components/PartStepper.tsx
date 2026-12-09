import { Fragment } from 'react';
import { useSession } from '../engine/session';
import { CheckIcon } from './icons';
import s from './PartStepper.module.css';

const PARTS = [
  { n: 1, label: 'Part 1 · Interview' },
  { n: 2, label: 'Part 2 · Long turn' },
  { n: 3, label: 'Part 3 · Discussion' },
] as const;

export function PartStepper({ current }: { current: 1 | 2 | 3 }) {
  // Single-part modes: earlier parts were skipped, not done.
  const single = useSession((st) => !!st.state && st.state.mode !== 'full');
  const isDone = (n: number) => n < current && !single;
  return (
    <>
      <nav aria-label="Test progress" className={s.nav}>
        {PARTS.map((p, i) => (
          <Fragment key={p.n}>
            {i > 0 && <span className={s.line} />}
            {isDone(p.n) ? (
              <span className={`${s.step} ${s.done}`}>
                <CheckIcon />
                Part {p.n}
              </span>
            ) : (
              <span
                className={`${s.step} ${p.n === current ? s.current : s.todo}`}
                aria-current={p.n === current ? 'step' : undefined}
              >
                {p.label}
              </span>
            )}
          </Fragment>
        ))}
      </nav>
      {/* < 768px: "Part 1 · 2 · 3" */}
      <nav aria-label="Test progress" className={s.compact}>
        <span>Part</span>
        {PARTS.map((p, i) => (
          <Fragment key={p.n}>
            {i > 0 && <span aria-hidden="true">·</span>}
            <span
              className={`${s.cNum} ${p.n === current ? s.cCurrent : isDone(p.n) ? s.cDone : ''}`}
              aria-current={p.n === current ? 'step' : undefined}
            >
              {p.n}
            </span>
          </Fragment>
        ))}
      </nav>
    </>
  );
}
