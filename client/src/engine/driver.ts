// Runs the pure machine in real time: owns the virtual clock (speed, pause),
// ticks it, and turns state transitions into side effects (speech, recording,
// persistence). No React and no browser APIs — effects are injected, so the
// whole flow is testable with fake timers.
import type { AnswerEndedBy } from '@shared/index';
import {
  reduce,
  upcomingLines,
  type EngineEvent,
  type EngineState,
  type FollowupChoice,
} from './machine';
import type { Line } from './script';

/** Events as sent by callers — the driver stamps `now` itself. */
type WithoutNow<E> = E extends { now: number } ? Omit<E, 'now'> : E;
export type DriverEvent = WithoutNow<EngineEvent>;

export interface RecordingMedia {
  mimeType: string;
  durationMs: number;
  /** Epoch ms */
  startedAt: number;
  /** Time above the speech threshold; undefined if the level was not measured. */
  speechMs?: number;
}

export interface EngineEffects {
  /** Speak one line. Resolves when done, rejects if speech is unavailable. */
  speak(line: Line): Promise<void>;
  /** Hint: these lines come next — fetch their audio ahead of time. */
  preload?(lines: Line[]): void;
  cancelSpeech(): void;
  /** Start recording `answerId`. Resolves false if the mic could not start. */
  startRecording(answerId: string, opts: { autoStopOnSilence: boolean }): Promise<boolean>;
  /** Stop; with keep=true store the audio and resolve its media info. */
  stopRecording(answerId: string, keep: boolean): Promise<RecordingMedia | null>;
  /** Speech in the running recording so far. */
  speechMs?(): number | undefined;
  /** Part 1: the transcript of this answer, if the server has it in time. */
  readTranscript?(state: EngineState, answerId: string): Promise<string | null>;
  /** Part 3: ask the server what to do after this answer. null = no choice. */
  chooseFollowup?(state: EngineState, answerId: string): Promise<FollowupChoice | null>;
  pauseRecording(): void;
  resumeRecording(): void;
  /** Called after every change except clock ticks. */
  persist(state: EngineState): void;
}

export interface DriverOptions {
  effects: EngineEffects;
  /** Virtual-clock multiplier (dev ?speed=10). */
  speed?: number;
  tickMs?: number;
  /** Real-time source in ms (Date.now; faked in tests). */
  now?: () => number;
}

export interface Driver {
  getState(): EngineState;
  dispatch(ev: DriverEvent): void;
  subscribe(fn: (s: EngineState, prev: EngineState) => void): () => void;
  /** Called by the recorder's VAD: auto-stop on silence. */
  stopAnswer(endedBy: Exclude<AnswerEndedBy, 'timeLimit'>): void;
  pause(): void;
  resume(): void;
  /** Stop timers, speech and recording (recording discarded). State stays as is. */
  dispose(): void;
}

export function createDriver(initial: EngineState, opts: DriverOptions): Driver {
  const fx = opts.effects;
  const speed = opts.speed ?? 1;
  const realNow = opts.now ?? (() => Date.now());
  const tickMs = opts.tickMs ?? 100;

  let state = initial;
  let disposed = false;
  const listeners = new Set<(s: EngineState, prev: EngineState) => void>();

  // Virtual clock = state.clock at the last sync + real time since × speed.
  let syncReal = realNow();
  let syncVirtual = state.clock;
  const clock = () => (state.paused ? syncVirtual : syncVirtual + (realNow() - syncReal) * speed);
  const resync = () => {
    syncVirtual = clock();
    syncReal = realNow();
  };

  // Speech is keyed by turn + line so each line is spoken exactly once.
  let spokenKey: string | null = null;
  // Recording currently running (answerId), if any.
  let recordingId: string | null = null;

  function dispatch(ev: DriverEvent) {
    if (disposed) return;
    const full = { ...ev, now: clock() } as EngineEvent;
    if (full.type === 'ANSWER_STOP') full.speechMs ??= fx.speechMs?.();
    const prev = state;
    const next = reduce(prev, full);
    if (next === prev) return;
    state = next;
    react(prev, next, ev.type);
    listeners.forEach((l) => l(next, prev));
  }

  function react(prev: EngineState, next: EngineState, type: EngineEvent['type']) {
    // ── recording ──
    const prevRec = prev.turn.type === 'answering' ? prev.turn.answerId : null;
    const nextRec = next.turn.type === 'answering' ? next.turn.answerId : null;
    if (prevRec && prevRec !== nextRec && recordingId === prevRec) {
      recordingId = null;
      const keep = next.answers.some((a) => a.id === prevRec);
      void fx.stopRecording(prevRec, keep).then((media) => {
        if (keep) dispatch({ type: 'ANSWER_MEDIA', answerId: prevRec, media });
      });
    }
    if (nextRec && nextRec !== prevRec) {
      recordingId = nextRec;
      // Long turn: the examiner never cuts in on silence.
      const autoStopOnSilence = next.stage !== 'p2speak';
      void fx.startRecording(nextRec, { autoStopOnSilence }).then((ok) => {
        if (!ok && recordingId === nextRec) {
          recordingId = null;
          dispatch({ type: 'ANSWER_ABORTED', answerId: nextRec });
        }
      });
    }

    // ── Part 3 follow-up ──
    const pending = next.decision;
    if (pending && pending.result === null && pending.answerId !== prev.decision?.answerId) {
      const { answerId } = pending;
      const choice = fx.chooseFollowup?.(next, answerId) ?? Promise.resolve(null);
      void choice
        .catch(() => null)
        .then((c) => dispatch({ type: 'FOLLOWUP', answerId, choice: c }));
    }
    const branch = next.branch;
    if (branch && branch.result === null && branch.answerId !== prev.branch?.answerId) {
      const { answerId } = branch;
      const text = fx.readTranscript?.(next, answerId) ?? Promise.resolve(null);
      void text.catch(() => null).then((t) => dispatch({ type: 'BRANCH', answerId, text: t }));
    }
    if (prev.turnSeq !== next.turnSeq) {
      const soon = upcomingLines(next);
      if (soon.length) fx.preload?.(soon);
    }

    // ── pause ──
    if (!prev.paused && next.paused) {
      fx.cancelSpeech();
      spokenKey = null; // speak the current line again after resuming
      if (recordingId) fx.pauseRecording();
    }
    if (prev.paused && !next.paused && recordingId) fx.resumeRecording();

    // ── speech ──
    const t = next.turn;
    if (t.type === 'examiner' && !t.fallback && !next.paused) {
      const key = `${next.turnSeq}:${t.index}`;
      if (key !== spokenKey) {
        spokenKey = key;
        if (prev.turn.type === 'examiner' && prev.turnSeq !== next.turnSeq) fx.cancelSpeech();
        fx.preload?.(t.lines.slice(t.index + 1, t.index + 3));
        fx.speak(t.lines[t.index]).then(
          () => {
            if (spokenKey === key) dispatch({ type: 'SPEECH_DONE' });
          },
          () => {
            if (spokenKey === key) dispatch({ type: 'SPEECH_FAILED' });
          },
        );
      }
    } else if (prev.turn.type === 'examiner' && t.type !== 'examiner') {
      spokenKey = null;
    }

    if (type !== 'TICK' || prev.stage !== next.stage || prev.turnSeq !== next.turnSeq) {
      fx.persist(next);
    }
  }

  const timer = setInterval(() => dispatch({ type: 'TICK' }), tickMs);

  // Kick off whatever the initial state needs (first line, a running answer).
  react(
    { ...state, turn: { type: 'done' }, turnSeq: -1, paused: false, decision: null, branch: null },
    state,
    'RESUME',
  );

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stopAnswer: (endedBy) => dispatch({ type: 'ANSWER_STOP', endedBy }),
    pause() {
      if (state.paused) return;
      resync();
      dispatch({ type: 'PAUSE' });
      resync(); // frozen from here
    },
    resume() {
      if (!state.paused) return;
      syncReal = realNow();
      syncVirtual = state.clock;
      dispatch({ type: 'RESUME' });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      fx.cancelSpeech();
      if (recordingId) void fx.stopRecording(recordingId, false);
      recordingId = null;
      listeners.clear();
    },
  };
}
