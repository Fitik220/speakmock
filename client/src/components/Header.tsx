import { useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { exitTest, test, useSession } from '../engine/session';
import { useSettings } from '../store/settings';
import { ConfirmDialog } from './ConfirmDialog';
import { MicIcon, PauseIcon, PlayIcon } from './icons';
import { SettingsButton } from './SettingsButton';
import s from './Header.module.css';

interface HeaderProps {
  /** Start screen uses a slightly taller header (18px vs 14px padding). */
  roomy?: boolean;
  /** Middle slot — usually <PartStepper />. */
  center?: ReactNode;
  /** Right slot. */
  children?: ReactNode;
}

export function Header({ roomy, center, children }: HeaderProps) {
  return (
    <header className={`${s.header} ${roomy ? s.roomy : ''}`}>
      <Link to="/" className={s.brand} aria-label="SpeakMock home">
        <span className={s.logo}>
          <MicIcon />
        </span>
        <span className={s.name}>SpeakMock</span>
      </Link>
      {center}
      {children}
    </header>
  );
}

export const HistoryLink = () => (
  <Link to="/history" className={s.exit}>
    History
  </Link>
);

/** Right-side cluster for test screens: timer, Pause (practice mode), Settings gear, Exit. */
export function TestHeaderActions({ timer }: { timer?: ReactNode }) {
  const navigate = useNavigate();
  const running = useSession((st) => !!st.state && st.state.stage !== 'finished');
  const paused = useSession((st) => !!st.state?.paused);
  const practice = useSettings((st) => st.showQuestionText);
  const [confirm, setConfirm] = useState(false);
  const pausedBefore = useRef(false);

  const onExit = () => {
    if (!running) return navigate('/');
    pausedBefore.current = paused;
    test.pause(); // nothing runs on while the question is open
    setConfirm(true);
  };

  return (
    <div className={s.right}>
      {timer}
      {running && (practice || paused) && (
        <button
          type="button"
          className={s.exit}
          aria-pressed={paused}
          onClick={() => (paused ? test.resume() : test.pause())}
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
          <span className={s.pauseText}>{paused ? 'Resume' : 'Pause'}</span>
        </button>
      )}
      <SettingsButton />
      <button type="button" className={s.exit} onClick={onExit}>
        Exit
      </button>
      <ConfirmDialog
        open={confirm}
        title="Leave the test?"
        confirmLabel="Exit test"
        cancelLabel="Keep going"
        onCancel={() => {
          setConfirm(false);
          if (!pausedBefore.current) test.resume();
        }}
        onConfirm={() => {
          setConfirm(false);
          exitTest();
          navigate('/');
        }}
      >
        Your progress will be saved. You can resume from the start screen within 24 hours — the
        current question will be asked again.
      </ConfirmDialog>
    </div>
  );
}
