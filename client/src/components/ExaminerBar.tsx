import { SpeakerIcon } from './icons';
import s from './ExaminerBar.module.css';

interface ExaminerBarProps {
  label: string;
  /** Omit to hide "Repeat question" (Part 2 round-off). */
  onRepeat?: () => void;
  /** Used up (once per question) or not available right now. */
  repeatDisabled?: boolean;
}

export function ExaminerBar({ label, onRepeat, repeatDisabled }: ExaminerBarProps) {
  return (
    <div className={s.bar}>
      <div className={s.avatar}>
        <SpeakerIcon />
      </div>
      <span className={s.label} aria-live="polite">
        {label}
      </span>
      {onRepeat && (
        <button
          type="button"
          className={s.repeat}
          onClick={onRepeat}
          disabled={repeatDisabled}
          title={repeatDisabled ? 'You can ask for a repeat once per question' : 'Shortcut: R'}
        >
          Repeat question
        </button>
      )}
    </div>
  );
}
