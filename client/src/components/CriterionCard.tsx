import type { CriterionBand } from '@shared/index';
import s from './CriterionCard.module.css';

export function CriterionCard({
  name,
  score,
  note,
}: {
  name: string;
  score: CriterionBand;
  note: string;
}) {
  return (
    <div className={s.card}>
      <div className={s.head}>
        <span className={s.name}>{name}</span>
        {/* Integer band — no decimals (ROADMAP: criteria are whole numbers). */}
        <span className={s.score}>{score}</span>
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
