import s from './CriterionCard.module.css';

export function CriterionCard({
  name,
  score,
  note,
  badge,
  delta = '',
}: {
  name: string;
  /** Whole band 0–9. */
  score: number;
  note: string;
  badge?: string;
  /** "+1" / "−1" against the previous full test. */
  delta?: string;
}) {
  return (
    <div className={s.card}>
      <div className={s.head}>
        <span className={s.name}>
          {name}
          {badge && <span className={s.badge}>{badge}</span>}
        </span>
        {/* Integer band — no decimals (ROADMAP: criteria are whole numbers). */}
        <span className={s.right}>
          {delta && (
            <span className={`${s.delta} ${delta.startsWith('+') ? s.up : ''}`}>
              <span className="sr-only">Change since the last full test: </span>
              {delta}
            </span>
          )}
          <span className={s.score}>{score}</span>
        </span>
      </div>
      <div
        className={s.track}
        role="meter"
        aria-label={`${name} band`}
        aria-valuemin={0}
        aria-valuemax={9}
        aria-valuenow={score}
      >
        <div className={s.fill} style={{ width: `${Math.round((score / 9) * 100)}%` }} />
      </div>
      <span className={s.note}>{note}</span>
    </div>
  );
}
