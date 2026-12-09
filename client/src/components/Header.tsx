import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MicIcon } from './icons';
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

/** Right-side cluster for test screens: optional timer + Settings gear + Exit. */
export function TestHeaderActions({ timer }: { timer?: ReactNode }) {
  return (
    <div className={s.right}>
      {timer}
      <SettingsButton />
      <Link to="/" className={s.exit}>
        Exit
      </Link>
    </div>
  );
}
