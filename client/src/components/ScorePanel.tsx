// The top of Results: progress, bands with metrics, or why there are no bands.
import type { PartId, TestMetrics, TestMode, TestScore } from '@shared/index';
import type { PreviousTest } from '../api/client';
import { CRITERIA, formatDay, formatDelta } from '../engine/history';
import type { ResultsPhase } from '../engine/useServerTest';
import { formatTime } from '../engine/format';
import { Button } from './Button';
import { CriterionCard } from './CriterionCard';
import { MetricTile } from './MetricTile';
import { CheckCircleIcon, InfoIcon } from './icons';
import s from '../screens/Results.module.css';

const CRITERIA_KEYS = ['FC', 'LR', 'GRA', 'PR'] as const;

function Notice({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <section className={s.pending} aria-label="Scores">
      <InfoIcon />
      <div className={s.pendingText}>
        <strong>{title}</strong>
        <span>{text}</span>
        {action && <div className={s.noticeAction}>{action}</div>}
      </div>
    </section>
  );
}

function Progress({ phase }: { phase: Extract<ResultsPhase, { kind: 'progress' }> }) {
  const steps = [
    {
      label: `Transcribing answers ${phase.transcribed}/${phase.total}`,
      state: phase.analysing ? 'done' : 'active',
    },
    ...(phase.feedbackReady
      ? [
          { label: 'Feedback on your answers', state: 'done' },
          { label: 'Rating the four criteria', state: 'active' },
        ]
      : [{ label: 'Analysing your speaking', state: phase.analysing ? 'active' : 'next' }]),
    { label: 'Your results', state: 'next' },
  ];
  return (
    <section className={s.progress} aria-label="Scores">
      <strong className={s.progressTitle}>Preparing your results</strong>
      <ol className={s.steps} role="status">
        {steps.map((st) => (
          <li key={st.label} className={`${s.step} ${s[st.state]}`}>
            {st.state === 'done' && <CheckCircleIcon />}
            {st.state === 'active' && <span className="spinner" aria-hidden="true" />}
            {st.state === 'next' && <span className={s.stepDot} aria-hidden="true" />}
            {st.label}
          </li>
        ))}
      </ol>
      <span className={s.progressNote}>
        {phase.feedbackReady
          ? 'Your feedback is ready below. The bands take a little longer: they appear here by themselves.'
          : 'This usually takes about a minute. You can listen to your recordings below meanwhile.'}
      </span>
    </section>
  );
}

function insufficientText(score: TestScore): string {
  const m = score.metrics;
  const spoke = m ? formatTime(m.total.speechSec) : '0:00';
  switch (score.reason) {
    case 'technical':
      return "Some of your recordings couldn't be transcribed, and the rest is too little to judge fairly. Press Retry on the failed answers below, or retake the test.";
    case 'answers':
      return `You answered ${m?.summary.withText ?? 0} of ${m?.summary.answers ?? 0} questions. We need answers to at least 40% of them to give you a fair band.`;
    default:
      return `We heard ${spoke} of speech and need at least ${formatTime(score.minSpeechSec ?? 90)} to give you a fair band. Try to develop your answers: add a reason and an example.`;
  }
}

const PART_NAME: Record<PartId, string> = { p1: 'Part 1', p2: 'Part 2', p3: 'Part 3' };

/** Where more than half of the long pauses are. */
function pausesHint(m: TestMetrics): string {
  if (!m.total.longPauses) return 'No long pauses between words';
  const most = m.parts.find((p) => p.longPauses * 2 > m.total.longPauses);
  if (!most || m.parts.length < 2) return 'Silence between words';
  return `${most.longPauses === m.total.longPauses ? 'All' : 'Mostly'} in ${PART_NAME[most.part]}`;
}

function fillersHint(m: TestMetrics): string {
  const { fillersReliableAnswers: counted, withText, topFillers } = m.summary;
  if (!counted) return "Couldn't be counted this time";
  const words = topFillers.map((f) => `“${f}”`).join(', ') || 'None heard';
  return counted < withText ? `${words} · in ${counted} of ${withText} answers` : words;
}

function Scores({
  score,
  testMs,
  mode,
  previous,
}: {
  score: TestScore;
  testMs: number;
  mode: TestMode;
  previous: PreviousTest | null;
}) {
  const { criteria, overall, metrics: m } = score;
  if (!criteria || overall === null || !m) return null;
  const whole = Math.floor(overall);
  const half = overall !== whole;
  const delta = formatDelta(overall, previous?.overall);
  return (
    <>
      {mode !== 'full' && (
        <p className={s.partOnly}>
          <InfoIcon />
          Based on {PART_NAME[mode]} only — a full test gives a more reliable score
        </p>
      )}
      <section className={s.scoreRow} aria-label="Scores">
        <div className={s.overall}>
          <span className={s.overallLabel}>Estimated overall band</span>
          <div className={s.overallRow}>
            <span className={s.overallScore}>{overall.toFixed(1)}</span>
            {previous && delta && (
              <span className={s.overallDelta}>
                <strong>{delta}</strong> since {formatDay(previous.startedAt)}
              </span>
            )}
          </div>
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
              Average of the four criteria, rounded up to the nearest 0.5. An AI estimate — not an
              official IELTS score.
            </span>
          </div>
        </div>
        <div className={s.criteria}>
          {CRITERIA_KEYS.map((key) => (
            <CriterionCard
              key={key}
              name={CRITERIA[key]}
              delta={formatDelta(criteria[key].band, previous?.criteria[key])}
              score={criteria[key].band}
              note={criteria[key].rationale}
              badge={key === 'PR' ? 'Estimated' : undefined}
            />
          ))}
        </div>
      </section>

      <section className={s.metrics} aria-label="Speech metrics">
        <MetricTile
          label="Total speaking time"
          value={formatTime(m.total.speechSec)}
          hint={`Out of ${formatTime(testMs / 1000)} test time`}
        />
        <MetricTile
          label="Words per minute"
          value={m.total.wpm === null ? '—' : String(m.total.wpm)}
          hint="Natural range ≈ 120–150"
        />
        <MetricTile
          label="Long pauses (2 s+)"
          value={String(m.total.longPauses)}
          hint={pausesHint(m)}
        />
        <MetricTile
          label="Filler words"
          value={m.summary.fillersReliableAnswers ? String(m.total.fillers) : '—'}
          hint={fillersHint(m)}
        />
      </section>
    </>
  );
}

export function ScorePanel({
  phase,
  testMs,
  mode,
  previous,
  onRetryScore,
  onRetake,
}: {
  phase: ResultsPhase;
  testMs: number;
  mode: TestMode;
  previous: PreviousTest | null;
  onRetryScore: () => void;
  onRetake: () => void;
}) {
  switch (phase.kind) {
    case 'progress':
      return <Progress phase={phase} />;
    case 'done':
      return <Scores score={phase.score} testMs={testMs} mode={mode} previous={previous} />;
    case 'insufficient':
      return (
        <Notice
          title="Not enough speech to score"
          text={insufficientText(phase.score)}
          action={<Button onClick={onRetake}>Retake test</Button>}
        />
      );
    case 'failed':
      return (
        <Notice
          title="We couldn't score this test"
          text="Something went wrong on our side. Your answers are saved."
          action={<Button onClick={onRetryScore}>Try again</Button>}
        />
      );
    case 'unavailable':
      return <Notice title="No scores for this test" text={phase.message} />;
  }
}
