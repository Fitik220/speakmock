import { MicOffIcon } from './icons';
import s from './NoInputWarning.module.css';

export function NoInputWarning() {
  return (
    <div className={s.chip} role="alert">
      <MicOffIcon />
      We can't hear you — check your microphone
    </div>
  );
}
