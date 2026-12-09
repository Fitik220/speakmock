import { useEffect } from 'react';
import { useSettings } from '../store/settings';
import { useLatest } from '../audio/useLatest';

/** Elements where Space / R must keep their normal meaning (typing notes etc.). */
function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    (el.tagName === 'INPUT' &&
      !['checkbox', 'radio', 'button', 'range'].includes((el as HTMLInputElement).type))
  );
}

/**
 * Test hotkeys (Settings → Keyboard shortcuts): Space starts/stops the answer,
 * R repeats the question. Ignored while typing and while a dialog is open.
 */
export function useTestHotkeys(handlers: { onSpace?: () => void; onRepeat?: () => void }) {
  const enabled = useSettings((s) => s.hotkeys);
  const h = useLatest(handlers);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      const space = e.code === 'Space' || e.key === ' ';
      const r = e.key === 'r' || e.key === 'R';
      if (space && h.current.onSpace) {
        // Also stops a focused button from being "clicked" by the same key.
        e.preventDefault();
        if (e.type === 'keydown' && !e.repeat) h.current.onSpace();
      } else if (r && e.type === 'keydown' && !e.repeat && h.current.onRepeat) {
        e.preventDefault();
        h.current.onRepeat();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
    };
  }, [enabled, h]);
}
