import type { CueCard as CueCardData } from '@shared/index';
import s from './CueCard.module.css';

export function CueCard({ card, variant }: { card: CueCardData; variant: 'full' | 'compact' }) {
  if (variant === 'compact') {
    return (
      <article className={s.compact}>
        <span className={s.compactLabel}>Cue card</span>
        <h2 className={s.compactTitle}>{card.title}</h2>
        <ul className={s.compactList}>
          {card.points.map((p) => (
            <li key={p}>— {p}</li>
          ))}
          <li>— {card.explainShort}</li>
        </ul>
      </article>
    );
  }
  return (
    <article className={s.full}>
      <h1 className={s.fullTitle}>{card.title}</h1>
      <div className={s.say}>
        <span className={s.sayLabel}>You should say:</span>
        <ul className={s.fullList}>
          {card.points.map((p) => (
            <li key={p}>
              <span className={s.dash}>—</span>
              {p}
            </li>
          ))}
        </ul>
        <span className={s.explain}>{card.explain}</span>
      </div>
    </article>
  );
}
