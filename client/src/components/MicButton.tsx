import type { ReactNode } from 'react';
import { MicIcon } from './icons';
import s from './MicButton.module.css';

interface MicButtonProps {
  recording: boolean;
  onToggle: () => void;
  /** Elapsed answer time shown while recording, e.g. "0:14". */
  elapsed: string;
  /** Gap between children (design: 18px in Part 1, 16px in Part 3). */
  gap?: number;
  /** Rendered above the button (Part 1 puts the waveform / spacer here). */
  above?: ReactNode;
  /** Mic locked (examiner speaking) — shows `disabledLabel` instead of the hint. */
  disabled?: boolean;
  disabledLabel?: string;
}

export function MicButton({
  recording,
  onToggle,
  elapsed,
  gap = 18,
  above,
  disabled,
  disabledLabel,
}: MicButtonProps) {
  return (
    <div className={s.wrap} style={{ gap }}>
      {above}
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-label={recording ? 'Stop answering' : 'Start answering'}
        aria-pressed={recording}
        className={`${s.btn} ${recording ? s.recording : s.idle}`}
      >
        {recording ? <span className={s.stop} /> : <MicIcon size={40} />}
      </button>
      {recording ? (
        <div className={s.recHint} role="status">
          <span className={s.dot} />
          Recording · {elapsed} — tap to finish
        </div>
      ) : (
        <span className={s.hint} role="status">
          {disabled ? disabledLabel : 'Tap to answer'}
        </span>
      )}
    </div>
  );
}
