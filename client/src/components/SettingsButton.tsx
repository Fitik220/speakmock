import { useRef, useState } from 'react';
import { requestMic } from '../audio/micManager';
import { GearIcon } from './icons';
import { SettingsModal } from './SettingsModal';
import s from './Header.module.css';

/** Gear in the header. Opens SettingsModal and returns focus to itself on close. */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => btn.current?.focus());
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={s.gear}
        aria-label="Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Settings"
        onClick={() => {
          setOpen(true);
          // Opening Settings shows the microphone section first — ask for it now (user action).
          void requestMic();
        }}
      >
        <GearIcon />
      </button>
      <SettingsModal open={open} onClose={close} />
    </>
  );
}
