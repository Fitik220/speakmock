// Read-only views of the engine state for screens.
import { TIMING, type EngineState, type Stage } from './machine';

export const ROUTE_OF_STAGE: Record<Stage, string> = {
  intro: '/part1',
  p1: '/part1',
  p2intro: '/part2/prep',
  p2prep: '/part2/prep',
  p2speak: '/part2/speak',
  p2roundoff: '/part2/speak',
  p3intro: '/part3',
  p3: '/part3',
  finished: '/results',
};

export const TEST_ROUTES = ['/part1', '/part2/prep', '/part2/speak', '/part3'];

export function partNumber(stage: Stage): 1 | 2 | 3 {
  if (stage === 'intro' || stage === 'p1') return 1;
  if (stage === 'p3intro' || stage === 'p3') return 3;
  return 2;
}

export const partLabel = (s: EngineState) => `Part ${partNumber(s.stage)}`;

/** Part time in ms (virtual clock). */
export const partElapsedMs = (s: EngineState) => Math.max(0, s.clock - s.partStartedAt);
export const partNominalMs = (s: EngineState) =>
  partNumber(s.stage) !== 1
    ? TIMING.P3_NOMINAL_MS
    : s.plan.length === 'full'
      ? TIMING.P1_NOMINAL_FULL_MS
      : TIMING.P1_NOMINAL_MS;

export const examinerSpeaking = (s: EngineState) => s.turn.type === 'examiner' && !s.turn.fallback;

/** Line the examiner is saying now (or the lines waiting for "Continue"). */
export function examinerText(s: EngineState): string | null {
  const t = s.turn;
  if (t.type !== 'examiner') return null;
  return t.fallback
    ? t.lines
        .slice(t.index)
        .map((l) => l.text)
        .join(' ')
    : t.lines[t.index].text;
}

export const canRepeat = (s: EngineState) =>
  !!s.question?.repeatable &&
  s.repeatsUsed < 1 &&
  !s.paused &&
  (s.turn.type === 'waiting' || s.turn.type === 'answering');

/** Elapsed answer time in ms (virtual clock), 0 when not recording. */
export const answerElapsedMs = (s: EngineState) =>
  s.turn.type === 'answering' ? Math.max(0, s.clock - s.turn.startedAt) : 0;

/** Overall test length so far (virtual). */
export const testDurationMs = (s: EngineState) => s.clock;
