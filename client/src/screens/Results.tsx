import { useState } from 'react';
import { overallBand, type PartId } from '@shared/index';
import { Header } from '../components/Header';
import { Button, ButtonLink } from '../components/Button';
import { CriterionCard } from '../components/CriterionCard';
import { MetricTile } from '../components/MetricTile';
import { Tabs } from '../components/Tabs';
import { AnswerCard } from '../components/AnswerCard';
import { mockAnswers, mockCriteria, mockMetrics, mockTestDuration } from '../data/mock';
import s from './Results.module.css';

const TABS: { id: PartId; label: string }[] = [
  { id: 'p1', label: 'Part 1' },
  { id: 'p2', label: 'Part 2' },
  { id: 'p3', label: 'Part 3' },
];

export default function Results() {
  const [tab, setTab] = useState<PartId>('p1');
  const overall = overallBand(mockCriteria.map((c) => c.score));
  const whole = Math.floor(overall);
  const half = overall !== whole;

  return (
    <div className="page">
      <Header>
        <div className={s.actions}>
          {/* PDF via window.print + print styles — later stage. */}
          <Button variant="secondary">Download report</Button>
          <ButtonLink to="/">Retake test</ButtonLink>
        </div>
      </Header>

      <main className={s.main}>
        <div className={s.titleBlock}>
          <span className="eyebrow">Test complete · {mockTestDuration}</span>
          <h1 className={s.h1}>Your Speaking results</h1>
        </div>

        <section className={s.scoreRow}>
          <div className={s.overall}>
            <span className={s.overallLabel}>Estimated overall band</span>
            <span className={s.overallScore}>{overall.toFixed(1)}</span>
            <div className={s.scaleBlock}>
              <div className={s.scale} aria-hidden="true">
                {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
                  <span
                    key={n}
                    className={`${s.seg} ${n <= whole ? s.segOn : half && n === whole + 1 ? s.segHalf : ''}`}
                  />
                ))}
              </div>
              <span className={s.overallNote}>
                Average of the four criteria, rounded down to the nearest 0.5. An AI estimate — not
                an official IELTS score.
              </span>
            </div>
          </div>

          <div className={s.criteria}>
            {mockCriteria.map((c) => (
              <CriterionCard key={c.name} {...c} />
            ))}
          </div>
        </section>

        <section className={s.metrics} aria-label="Speech metrics">
          {mockMetrics.map((m) => (
            <MetricTile key={m.label} {...m} />
          ))}
        </section>

        <section className={s.answers}>
          <div className={s.answersHead}>
            <h2 className={s.h2}>Your answers</h2>
            <Tabs tabs={TABS} value={tab} onChange={setTab} idPrefix="answers" />
          </div>
          <div className={s.legend}>
            <span>
              <span className={s.swatch} style={{ background: 'var(--c-hl-grammar)' }} />
              Grammar mistake
            </span>
            <span>
              <span className={s.swatch} style={{ background: 'var(--c-hl-lexis)' }} />
              Weak word choice
            </span>
            <span>
              <span className={s.swatch} style={{ background: 'var(--c-hl-filler)' }} />
              Filler / long pause
            </span>
          </div>
          <div
            className={s.panel}
            role="tabpanel"
            id="answers-panel"
            aria-labelledby={`answers-tab-${tab}`}
          >
            {mockAnswers[tab].map((a) => (
              <AnswerCard key={a.question} {...a} />
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
