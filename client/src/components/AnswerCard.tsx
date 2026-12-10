import { PauseIcon, PlayIcon } from './icons';
import s from './AnswerCard.module.css';

export type MarkType = 'grammar' | 'lexis' | 'filler';
export interface TranscriptPart {
  t: string;
  mark?: MarkType;
}

export interface AnswerCardProps {
  tag: string;
  question: string;
  length: string;
  /** Transcript and feedback arrive with scoring (Stage 5). */
  parts?: TranscriptPart[];
  feedback?: string;
  better?: string;
  onPlay?: () => void;
  playing?: boolean;
  /** No recording (the candidate didn't answer) — no play button. */
  noAudio?: boolean;
  /** Upload / transcription progress shown instead of the transcript. */
  status?: AnswerStatus;
}

export interface AnswerStatus {
  kind: 'busy' | 'muted' | 'error';
  label: string;
  onRetry?: () => void;
}

const MARK_LABEL: Record<MarkType, string> = {
  grammar: 'Grammar mistake',
  lexis: 'Weak word choice',
  filler: 'Filler or long pause',
};

export function AnswerCard({
  tag,
  question,
  length,
  parts,
  feedback,
  better,
  onPlay,
  playing,
  noAudio,
  status,
}: AnswerCardProps) {
  return (
    <article className={s.card}>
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
            p.mark ? (
              <mark key={i} className={`${s.hl} ${s[p.mark]}`} title={MARK_LABEL[p.mark]}>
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
          </div>
          <div className={`${s.box} ${s.better}`}>
            <span className={s.boxTitle}>Band 7+ version</span>
            <span className={s.boxText}>{better}</span>
          </div>
        </div>
      )}
    </article>
  );
}
