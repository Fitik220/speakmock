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
import { createSession, rewind, TIMING, type EngineState } from './machine';
import { buildPlan } from './plan';
import { examiner } from './examiner';
import { api, ApiError, type CreateTestBody } from '../api/client';
import {
  useUploads,
  withUploadsHeld,
  enqueueAnswer,
  enqueueFinish,
  initUploads,
  onServerSession,
  registerSession,
} from './uploads';
import {
  clearStorage,
  discardCurrent,
  forgetLast,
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

/** Opened with ?devtest: tests from this page load are marked isDev on the server. */
const DEV_TEST =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('devtest');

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
      speechMs: entry.vad?.speechMs,
    };
  },

  speechMs: () => active?.vad?.speechMs,

  readTranscript: (state, answerId) =>
    state.serverSessionId
      ? api
          .transcript(state.serverSessionId, answerId, TIMING.BRANCH_WAIT_MS / SPEED)
          .then((r) => (r.status === 'done' ? r.text : null))
      : Promise.resolve(null),

  // Sent while the audio is still uploading: the server waits for it.
  chooseFollowup: (state, answerId) =>
    state.serverSessionId
      ? api.followup(state.serverSessionId, answerId, TIMING.P3_DECISION_MS / SPEED)
      : Promise.resolve(null),

  pauseRecording: () => {
    active?.vad?.setPaused(true);
    void active?.rec.then((r) => r?.pause());
  },
  resumeRecording: () => {
    active?.vad?.setPaused(false);
    void active?.rec.then((r) => r?.resume());
  },

  persist(state) {
    queueUploads(state);
    if (state.stage === 'finished') {
      void saveFinished(state);
      setStore({ last: state });
    } else void saveCurrent(state);
  },
};

// ── uploads ─────────────────────────────────────────────────────────────
const queued = new Set<string>();
let finishedQueued: string | null = null;

/** Send every complete answer (audio saved, or "no answer") and, at the end, finish. */
function queueUploads(state: EngineState) {
  for (const a of state.answers) {
    if (queued.has(a.id) || !(a.noResponse || a.durationMs > 0)) continue;
    queued.add(a.id);
    void enqueueAnswer(a);
  }
  if (state.stage === 'finished' && finishedQueued !== state.sessionId) {
    finishedQueued = state.sessionId;
    void enqueueFinish(state.sessionId, state.clock);
  }
}

function createBody(state: Pick<EngineState, 'sessionId' | 'mode' | 'plan'>): CreateTestBody {
  const st = useSettings.getState();
  return {
    clientSessionId: state.sessionId,
    mode: state.mode,
    practiceMode: st.showQuestionText,
    part2CardId: state.plan.card.id,
    voice: st.examinerVoice,
    ...(DEV_TEST && { devTest: true }),
  };
}

// A session started offline got its server id later.
onServerSession((clientSessionId, id) => {
  if (driver?.getState().sessionId === clientSessionId)
    driver.dispatch({ type: 'SERVER_SESSION', id });
  const last = useSession.getState().last;
  if (last?.sessionId === clientSessionId) {
    const next = { ...last, serverSessionId: id };
    setStore({ last: next });
    void saveFinished(next);
  }
});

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
    void initUploads();
  })();
  return hydrating;
}

export interface StartOptions {
  mode: TestMode;
  cardId: string;
}

/**
 * Creates the session on the server first: a daily-limit refusal (429) is
 * thrown before the test starts. If the server can't be reached the test
 * starts anyway — the upload queue creates the session later.
 */
export async function startTest({ mode, cardId }: StartOptions): Promise<EngineState> {
  const sessionId = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // Topics of earlier tests are not repeated. Unknown (offline) → a random plan.
  const used = await api.usedTopics().catch(() => undefined);
  const plan = buildPlan(cardId, { used, length: useSettings.getState().testLength });
  const body = createBody({ sessionId, mode, plan });
  let serverSessionId: string | null = null;
  try {
    serverSessionId = (await api.createTest(body)).id;
  } catch (e) {
    // Offline: start anyway, the upload queue creates the session later. Refused: stop here.
    const refused = e instanceof ApiError && (e.status === 429 || e.code === 'capacity');
    if (!(e instanceof ApiError) || !e.retryable || refused) throw e;
  }
  await registerSession(sessionId, body, serverSessionId);

  if (useSession.getState().saved) void discardCurrent();
  const state = createSession({
    sessionId,
    serverSessionId,
    mode,
    plan,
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
  const state = {
    ...rewind(saved.state),
    serverSessionId: saved.state.serverSessionId ?? null,
    autoStart: useSettings.getState().autoStartAnswer,
  };
  void registerSession(state.sessionId, createBody(state), state.serverSessionId);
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

// ── deleting ────────────────────────────────────────────────────────────
/** Throws ApiError if the server could not delete it; then nothing is deleted here either. */
export async function deleteAttempt(serverId: string | null, sessionId?: string): Promise<void> {
  const { last, state } = useSession.getState();
  const local = [state, last].find(
    (x) =>
      x?.stage === 'finished' &&
      (x.sessionId === sessionId || (!!serverId && x.serverSessionId === serverId)),
  );
  await withUploadsHeld(async () => {
    if (serverId) {
      await api.deleteTest(serverId).catch((e) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e; // already gone
      });
    }
    if (!local) return;
    await forgetLast(local.sessionId);
    closeFinished();
    setStore({ last: null });
  });
}

/** "Delete all my data": on the server, then in this browser. */
export async function deleteAllData(): Promise<void> {
  await withUploadsHeld(async () => {
    await api.deleteMe();
    driver?.dispose();
    driver = null;
    await clearStorage();
    useUploads.setState({ byAnswer: {} });
    setStore({ state: null, saved: null, last: null, noInput: false });
  });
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
