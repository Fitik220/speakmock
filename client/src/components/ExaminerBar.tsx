import { SpeakerIcon } from './icons';
import s from './ExaminerBar.module.css';

export function ExaminerBar({ label, onRepeat }: { label: string; onRepeat?: () => void }) {
  return (
    <div className={s.bar}>
      <div className={s.avatar}>
        <SpeakerIcon />
      </div>
      <span className={s.label}>{label}</span>
      <button type="button" className={s.repeat} onClick={onRepeat}>
        Repeat question
      </button>
    </div>
  );
}
