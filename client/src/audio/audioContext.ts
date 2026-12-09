// One AudioContext for the whole app. Browsers start it "suspended" until a
// user gesture, so we resume it on the first pointer/key event.
import { create } from 'zustand';

let ctx: AudioContext | null = null;

export const useAudioContextState = create<{ state: AudioContextState | 'none' }>(() => ({
  state: 'none',
}));

export function getAudioContext(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const sync = () => useAudioContextState.setState({ state: ctx!.state });
    ctx.addEventListener('statechange', sync);
    sync();
  }
  return ctx;
}

/** Call from a user-gesture handler. Safe to call any time. */
export async function resumeAudioContext(): Promise<void> {
  const c = getAudioContext();
  if (c.state === 'suspended') {
    try {
      await c.resume();
    } catch {
      /* not allowed yet — next gesture will retry */
    }
  }
}

/** Installs a global capture listener that resumes the context on any gesture. */
export function installAudioUnlock(): void {
  const onGesture = () => {
    void resumeAudioContext();
  };
  window.addEventListener('pointerdown', onGesture, { capture: true });
  window.addEventListener('keydown', onGesture, { capture: true });
}
