import type { Mistake, Upgrade } from '@shared/index';
import type { TranscriptPart } from '../engine/highlight';
import { PauseIcon, PlayIcon } from './icons';
import s from './AnswerCard.module.css';

export interface AnswerCardProps {
  tag: string;
  question: string;
  length: string;
  parts?: TranscriptPart[];
  /** Correct places that could be stronger. Not marked in the transcript. */
  upgrades?: Upgrade[];
  feedback?: string;
  better?: string;
  onPlay?: () => void;
  playing?: boolean;
  /** No recording (the candidate didn't answer) — no play button. */
  noAudio?: boolean;
  /** Shown under the question it follows. */
  followup?: boolean;
  /** Upload / transcription progress shown instead of the transcript. */
  status?: AnswerStatus;
}

export interface AnswerStatus {
  kind: 'busy' | 'muted' | 'error';
  label: string;
  onRetry?: () => void;
}

const MARK_LABEL: Record<Mistake['type'], string> = {
  grammar: 'Grammar mistake',
  vocabulary: 'Wrong word',
  filler: 'Filler word',
  pronunciation: 'Possibly unclear',
};

const markTitle = (m: Mistake) =>
  [MARK_LABEL[m.type], m.fix && `→ ${m.fix}`, m.note && `(${m.note})`].filter(Boolean).join(' ');

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function AnswerCard({
  tag,
  question,
  length,
  parts,
  upgrades = [],
  feedback,
  better,
  onPlay,
  playing,
  noAudio,
  followup,
  status,
}: AnswerCardProps) {
  // Only what is highlighted: every correction can be found in the text above.
  const fixes = (parts ?? []).flatMap((p) => (p.mistake?.fix ? [p.mistake] : []));
  const said = (parts ?? []).map((p) => p.t).join('');
  return (
    <article className={`${s.card} ${followup ? s.followup : ''}`}>
      <div className={s.top}>
        <div className={s.titles}>
          <span className={s.tag}>{tag}</span>
          <h3 className={s.q}>{question}</h3>
        </div>
        {!noAudio && (
          <button
            type="button"
            className={s.play}
            aria-label={`${playing ? 'Pause' : 'Play'} your recording, ${length}`}
            aria-pressed={playing}
            onClick={onPlay}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
            {length}
          </button>
        )}
      </div>
      {status && (
        <p
          className={`${s.status} ${s[status.kind]}`}
          role={status.kind === 'error' ? 'alert' : 'status'}
        >
          {status.kind === 'busy' && <span className="spinner" aria-hidden="true" />}
          {status.label}
          {status.onRetry && (
            <button type="button" className={s.retry} onClick={status.onRetry}>
              Retry
            </button>
          )}
        </p>
      )}
      {parts && (
        <p className={s.transcript}>
          {parts.map((p, i) =>
            p.mistake ? (
              <mark key={i} className={`${s.hl} ${s[p.mistake.type]}`} title={markTitle(p.mistake)}>
                {p.t}
              </mark>
            ) : (
              <span key={i}>{p.t}</span>
            ),
          )}
        </p>
      )}
      {feedback && better && (
        <div className={s.boxes}>
          <div className={`${s.box} ${s.feedback}`}>
            <span className={s.boxTitle}>Feedback</span>
            <span className={s.boxText}>{feedback}</span>
            {fixes.length > 0 && (
              <ul className={s.fixes}>
                {fixes.map((m, i) => (
                  <li key={i}>
                    “{m.quote}” → <strong>“{m.fix}”</strong>
                    {m.note && <span className={s.fixNote}> {m.note}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className={`${s.box} ${s.better}`}>
            <span className={s.boxTitle}>Band 7+ version</span>
            <span className={s.boxText}>
              {bare(said) === bare(better ?? '') ? 'Your answer is already at this level.' : better}
            </span>
          </div>
        </div>
      )}
      {upgrades.length > 0 && (
        <div className={s.upgrades}>
          <span className={s.boxTitle}>Correct, but could be stronger</span>
          <ul className={s.fixes}>
            {upgrades.map((u, i) => (
              <li key={i}>
                “{u.quote}” → <em>“{u.better}”</em>
                {u.note && <span className={s.fixNote}> {u.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
