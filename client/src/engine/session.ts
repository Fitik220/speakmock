// The running test: wires the driver to real effects (speechSynthesis,
// MediaRecorder + VAD, IndexedDB) and exposes it to React through zustand.
// Components only read state and send events — no test logic lives in them.
import { create } from 'zustand';
import type { AnswerEndedBy, TestMode } from '@shared/index';
import { useMic, requestMic } from '../audio/micManager';
import { startRecording as startMediaRecorder, type Recording } from '../audio/recorder';
import { createVad, type VadHandle } from '../audio/vad';
import { VAD_NO_INPUT_MS, VAD_SILENCE_MS } from '../audio/constants';
import { useSettings } from '../store/settings';
import { createDriver, type Driver, type DriverEvent, type EngineEffects } from './driver';
import { createSession, rewind, type EngineState } from './machine';
import { buildPlan } from './plan';
import { examiner } from './examiner';
import {
  discardCurrent,
  loadCurrent,
  loadLast,
  RESUME_MAX_AGE_MS,
  saveBlob,
  saveCurrent,
  saveFinished,
  type SavedSession,
} from './storage';

/** Dev only: ?speed=10 runs every engine timer 10× faster. */
export const SPEED: number = (() => {
  if (!import.meta.env.DEV || typeof location === 'undefined') return 1;
  const v = Number(new URLSearchParams(location.search).get('speed'));
  return v > 0 ? v : 1;
})();

interface SessionStore {
  /** IndexedDB has been read (guards wait for this). */
  hydrated: boolean;
  /** The running test, or null. */
  state: EngineState | null;
  /** Unfinished session (< 24 h) offered on Start. */
  saved: SavedSession | null;
  /** Last finished session — what Results shows. */
  last: EngineState | null;
  /** "We can't hear you" for the answer being recorded. */
  noInput: boolean;
}

export const useSession = create<SessionStore>(() => ({
  hydrated: false,
  state: null,
  saved: null,
  last: null,
  noInput: false,
}));

const setStore = useSession.setState;
let driver: Driver | null = null;

// ── effects ─────────────────────────────────────────────────────────────
interface ActiveRecording {
  id: string;
  rec: Promise<Recording | null>;
  vad: VadHandle | null;
}
let active: ActiveRecording | null = null;

const effects: EngineEffects = {
  speak: (line) => examiner.speak(line),
  preload: (lines) => examiner.preload(lines),
  cancelSpeech: () => examiner.cancel(),

  async startRecording(answerId, { autoStopOnSilence }) {
    const entry: ActiveRecording = { id: answerId, rec: Promise.resolve(null), vad: null };
    active = entry;
    entry.rec = (async () => {
      let stream = useMic.getState().stream;
      if (!stream) {
        const result = await requestMic();
        stream = useMic.getState().stream;
        if (result !== 'granted' || !stream) return null;
      }
      if (active !== entry) return null; // stopped while the mic was opening
      return startMediaRecorder(stream);
    })();
    const rec = await entry.rec;
    if (!rec || active !== entry) return !!rec;

    setStore({ noInput: false });
    const analyser = useMic.getState().analyser;
    if (analyser) {
      entry.vad = createVad(
        analyser,
        {
          onNoInput: () => setStore({ noInput: true }),
          onSpeech: () => setStore({ noInput: false }),
          onSilence: () => {
            if (autoStopOnSilence && useSettings.getState().autoStopOnSilence && active === entry) {
              driver?.stopAnswer('silence');
            }
          },
        },
        { silenceMs: VAD_SILENCE_MS / SPEED, noInputMs: VAD_NO_INPUT_MS / SPEED },
      );
    }
    return true;
  },

  async stopRecording(answerId, keep) {
    const entry = active?.id === answerId ? active : null;
    if (!entry) return null;
    active = null;
    entry.vad?.stop();
    setStore({ noInput: false });
    const rec = await entry.rec;
    const result = await rec?.stop();
    if (!keep || !result) return null;
    await saveBlob(answerId, result.blob);
    return {
      mimeType: result.mimeType,
      durationMs: result.durationMs,
      startedAt: result.startedAt,
    };
  },

  pauseRecording: () => void active?.rec.then((r) => r?.pause()),
  resumeRecording: () => void active?.rec.then((r) => r?.resume()),

  persist(state) {
    if (state.stage === 'finished') {
      void saveFinished(state);
      setStore({ last: state });
    } else void saveCurrent(state);
  },
};

// ── lifecycle ───────────────────────────────────────────────────────────
function run(state: EngineState) {
  driver?.dispose();
  examiner.resetAvailability();
  const d = createDriver(state, { effects, speed: SPEED });
  driver = d;
  setStore({ state: d.getState(), saved: null });
  d.subscribe((s) => {
    if (driver === d) setStore({ state: s });
  });
}

let hydrating: Promise<void> | null = null;
/** Read IndexedDB once at startup. */
export function hydrateSession(): Promise<void> {
  hydrating ??= (async () => {
    const [current, last] = await Promise.all([loadCurrent(), loadLast()]);
    const fresh = current && Date.now() - current.savedAt < RESUME_MAX_AGE_MS ? current : null;
    if (current && !fresh) void discardCurrent();
    setStore({ hydrated: true, saved: fresh, last: last?.state ?? null });
  })();
  return hydrating;
}

export interface StartOptions {
  mode: TestMode;
  cardId: string;
}

export function startTest({ mode, cardId }: StartOptions): EngineState {
  if (useSession.getState().saved) void discardCurrent();
  const state = createSession({
    sessionId: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    mode,
    plan: buildPlan(cardId),
    autoStart: useSettings.getState().autoStartAnswer,
    createdAt: Date.now(),
  });
  run(state);
  return state;
}

/** Continue the saved session from the start of its current question. */
export function resumeSaved(): EngineState | null {
  const saved = useSession.getState().saved;
  if (!saved) return null;
  const state = { ...rewind(saved.state), autoStart: useSettings.getState().autoStartAnswer };
  run(state);
  return state;
}

export function discardSaved(): void {
  void discardCurrent();
  setStore({ saved: null });
}

/** Exit mid-test: stop everything, keep the progress for Resume. */
export function exitTest(): void {
  const d = driver;
  if (!d) return;
  const state = d.getState();
  d.dispose();
  driver = null;
  if (state.stage === 'finished') {
    setStore({ state: null, noInput: false });
    return;
  }
  void saveCurrent(state);
  setStore({ state: null, noInput: false, saved: { state, savedAt: Date.now() } });
}

/** Leave Results / start over: forget the running (finished) driver. */
export function closeFinished(): void {
  if (driver?.getState().stage === 'finished') {
    driver.dispose();
    driver = null;
    setStore({ state: null });
  }
}

// ── commands for the UI ─────────────────────────────────────────────────
export const test = {
  send: (ev: DriverEvent) => driver?.dispatch(ev),
  startAnswer: () => driver?.dispatch({ type: 'ANSWER_START', at: Date.now() }),
  stopAnswer: (endedBy: Exclude<AnswerEndedBy, 'timeLimit'> = 'user') =>
    driver?.stopAnswer(endedBy),
  repeat: () => driver?.dispatch({ type: 'REPEAT' }),
  ready: () => driver?.dispatch({ type: 'READY' }),
  continue: () => driver?.dispatch({ type: 'CONTINUE' }),
  setNotes: (notes: string) => driver?.dispatch({ type: 'NOTES', notes }),
  pause: () => driver?.pause(),
  resume: () => driver?.resume(),
};

// The "auto-start" setting applies to the running test too.
useSettings.subscribe((s, prev) => {
  if (s.autoStartAnswer !== prev.autoStartAnswer) {
    driver?.dispatch({ type: 'SET_AUTOSTART', value: s.autoStartAnswer });
  }
});
