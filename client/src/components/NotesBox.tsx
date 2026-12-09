import s from './NotesBox.module.css';

type NotesBoxProps =
  { mode: 'edit'; value: string; onChange: (v: string) => void } | { mode: 'read'; value: string };

export function NotesBox(props: NotesBoxProps) {
  if (props.mode === 'read') {
    return (
      <div className={s.read}>
        <span className={s.readLabel}>Your notes</span>
        <p className={`${s.readText} ${props.value.trim() ? '' : s.empty}`}>
          {props.value.trim() || 'No notes'}
        </p>
      </div>
    );
  }
  return (
    <label className={s.label}>
      Your notes{' '}
      <span className={s.sub}>Only you see these — they stay on screen while you speak</span>
      <textarea
        className={s.textarea}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  );
}
