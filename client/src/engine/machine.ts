// The test as a pure state machine: (state, event) → state. No timers, no
// audio, no DOM — time arrives in events (`now`, a virtual clock in ms) and the
// driver (driver.ts) turns state changes into speech / recording side effects.
//
//   intro → p1 → p2intro → p2prep → p2speak → p2roundoff → p3intro → p3 → finished
//
// Single-part modes run only their part (Part 3 alone uses the chosen cue card
// as its topic, without the long turn).
import type {
  Answer,
  AnswerEndedBy,
  Part1Question,
  PartId,
  TestMode,
  WhyFollowup,
} from '@shared/index';
import { FOLLOWUPS } from './followups';
import { textHash } from './lines';
import { OCCUPATION_Q, occupationOf, type TestPlan } from './plan';
import { SCRIPT, type Line } from './script';

// ── exam timing (virtual ms) ────────────────────────────────────────────
export const TIMING = {
  /** Part 1: a new topic is started only before 4:30 of part time. */
  P1_NEW_TOPIC_BEFORE_MS: 270_000,
  /** Part 1: no new question at all after 5:00 (even mid-topic). */
  P1_HARD_STOP_MS: 300_000,
  P1_ANSWER_LIMIT_MS: 45_000,
  P2_PREP_MS: 60_000,
  P2_SPEAK_MS: 120_000,
  P2_ROUNDOFF_LIMIT_MS: 45_000,
  P3_ANSWER_LIMIT_MS: 90_000,
  /** Part 3: no new question after 4:30. */
  P3_NEW_QUESTION_BEFORE_MS: 270_000,
  /** Less speech than this is silence: nothing to follow up (as on the server). */
  MIN_SPEECH_MS: 400,
  /** Part 1: "Why?" after an answer shorter than this. */
  P1_WHY_BELOW_MS: 6_000,
  P1_WHY_MAX: 2,
  /** Part 3: how long after the answer the examiner waits for the server's choice. */
  P3_DECISION_MS: 4_000,
  /** Part 1: how long after "Do you work…?" the examiner waits for its transcript. */
  BRANCH_WAIT_MS: 3_000,
  /** Part 3 without the server: a follow-up after an answer shorter than this. */
  P3_SHORT_ANSWER_MS: 15_000,
  /** Nominal part length shown in the header ("/ ~5:00"). */
  P1_NOMINAL_MS: 180_000,
  P1_NOMINAL_FULL_MS: 300_000,
  P3_NOMINAL_MS: 300_000,
} as const;

export type Stage =
  'intro' | 'p1' | 'p2intro' | 'p2prep' | 'p2speak' | 'p2roundoff' | 'p3intro' | 'p3' | 'finished';

/** What happens after the examiner has finished the current lines. */
export type AfterSpeech = 'answer' | 'next' | 'prep' | 'speak' | 'finish' | 'decide';

export type Turn =
  | {
      type: 'examiner';
      lines: Line[];
      index: number;
      /** Voice failed — UI shows the text and a Continue button. */
      fallback: boolean;
      then: AfterSpeech;
    }
  /** Candidate's turn, mic not started yet. The answer limit is already running. */
  | { type: 'waiting'; deadline: number }
  | {
      type: 'answering';
      answerId: string;
      /** Virtual clock when recording started. */
      startedAt: number;
      /** Epoch ms when recording started. */
      startedAtEpoch: number;
      deadline: number;
    }
  | { type: 'prep'; endsAt: number }
  /** Part 3: "Okay." has been said, the choice of a follow-up has not arrived yet. */
  | { type: 'deciding' }
  | { type: 'done' };

export interface AskedQuestion {
  id: string;
  text: string;
  part: PartId;
  /** "Introduction", "your hometown", subtopic title… */
  topic: string;
  /** 0-based position inside its topic / block. */
  index: number;
  blockSize: number;
  /** Repeat question is allowed (Parts 1 and 3). */
  repeatable: boolean;
  limitMs: number;
  whyFollowup?: WhyFollowup;
  /** Follow-ups only: the question they belong to, and their audio line. */
  parentId?: string;
  lineId?: string;
}

/** The server's choice after a Part 3 answer. */
export interface FollowupChoice {
  action: 'followup' | 'next';
  followupId: string | null;
}

export interface PendingDecision {
  answerId: string;
  speechMs: number;
  /** Virtual clock: decide without the server from here on. */
  deadline: number;
  /** null = still waiting. */
  result: FollowupChoice | 'unavailable' | null;
}

/** Waiting for the transcript of "Do you work…?". result: null = not yet, '' = none. */
export interface PendingBranch {
  answerId: string;
  deadline: number;
  result: string | null;
}

export interface Checkpoint {
  clock: number;
  turn: Turn;
}

export interface EngineState {
  v: 1;
  sessionId: string;
  /** TestSession id on the server (null until it has been created). */
  serverSessionId: string | null;
  mode: TestMode;
  plan: TestPlan;
  stage: Stage;
  turn: Turn;
  /** Bumped every time `turn` is replaced — lets the driver tell turns apart. */
  turnSeq: number;
  /** Virtual clock, ms since the session started (frozen while paused). */
  clock: number;
  paused: boolean;
  /** Virtual clock when the current part started. */
  partStartedAt: number;
  /** Part 1: index into plan.topics, -1 = introduction block. Part 3: subtopic index. */
  block: number;
  question: AskedQuestion | null;
  /** Number of questions asked in the current part (for the progress line). */
  askedInPart: number;
  repeatsUsed: number;
  /** "Why?" / "Why not?" asked so far. Missing in sessions saved before Stage 6. */
  whyAsked?: number;
  /** Set between a Part 3 answer and what the examiner asks next. */
  decision?: PendingDecision | null;
  /** Set between "Do you work…?" and the first Part 1 topic. */
  branch?: PendingBranch | null;
  /** "Start of the current question" — where a resumed session restarts. */
  checkpoint: Checkpoint;
  answers: Answer[];
  answerSeq: number;
  notes: string;
  autoStart: boolean;
  /** Epoch ms */
  createdAt: number;
  finishedAt: number | null;
}

export type EngineEvent =
  | { type: 'TICK'; now: number }
  /** Current examiner line finished. */
  | { type: 'SPEECH_DONE'; now: number }
  | { type: 'SPEECH_FAILED'; now: number }
  /** "Continue" in the no-voice fallback: skip the remaining lines. */
  | { type: 'CONTINUE'; now: number }
  | { type: 'ANSWER_START'; now: number; at: number }
  | {
      type: 'ANSWER_STOP';
      now: number;
      endedBy: Exclude<AnswerEndedBy, 'timeLimit'>;
      /** Speech in this answer so far; undefined if the level was not measured. */
      speechMs?: number;
    }
  /** The server's choice, or null if it could not make one. */
  | { type: 'FOLLOWUP'; now: number; answerId: string; choice: FollowupChoice | null }
  /** The transcript of "Do you work…?", or null if there is none. */
  | { type: 'BRANCH'; now: number; answerId: string; text: string | null }
  /** Recording could not start (mic missing) — back to waiting. */
  | { type: 'ANSWER_ABORTED'; now: number; answerId: string }
  /** Audio saved — fills in the media fields (or drops the answer if nothing was recorded). */
  | {
      type: 'ANSWER_MEDIA';
      answerId: string;
      media: {
        mimeType: string;
        durationMs: number;
        startedAt: number;
        speechMs?: number;
      } | null;
    }
  | { type: 'READY'; now: number }
  | { type: 'REPEAT'; now: number }
  | { type: 'PAUSE'; now: number }
  | { type: 'RESUME'; now: number }
  | { type: 'NOTES'; notes: string }
  /** The server session was created (possibly late, after an offline start). */
  | { type: 'SERVER_SESSION'; id: string }
  | { type: 'SET_AUTOSTART'; value: boolean };

export interface StartConfig {
  sessionId: string;
  serverSessionId?: string | null;
  mode: TestMode;
  plan: TestPlan;
  autoStart: boolean;
  /** Epoch ms */
  createdAt: number;
}

// ── helpers ─────────────────────────────────────────────────────────────
const partOfStage: Record<Stage, PartId | null> = {
  intro: 'p1',
  p1: 'p1',
  p2intro: 'p2',
  p2prep: 'p2',
  p2speak: 'p2',
  p2roundoff: 'p2',
  p3intro: 'p3',
  p3: 'p3',
  finished: null,
};
export const stagePart = (stage: Stage) => partOfStage[stage];

const partElapsed = (s: EngineState) => s.clock - s.partStartedAt;

function setTurn(s: EngineState, turn: Turn, checkpoint = false): EngineState {
  const next = { ...s, turn, turnSeq: s.turnSeq + 1 };
  return checkpoint ? { ...next, checkpoint: { clock: s.clock, turn } } : next;
}

function say(s: EngineState, lines: Line[], then: AfterSpeech): EngineState {
  if (!lines.length) return afterSpeech(s, then);
  return setTurn(s, { type: 'examiner', lines, index: 0, fallback: false, then }, true);
}

function ask(s: EngineState, q: AskedQuestion, preface: Line[] = []): EngineState {
  return say(
    { ...s, question: q, repeatsUsed: 0, askedInPart: s.askedInPart + 1 },
    [...preface, questionLine(q)],
    'answer',
  );
}

const questionLine = (q: AskedQuestion): Line => ({ id: q.lineId ?? q.id, text: q.text });

// ── follow-ups ──────────────────────────────────────────────────────────
/** A follow-up keeps the place of its question, so next() goes on from there. */
function askFollowup(s: EngineState, line: Line): EngineState {
  const q = s.question!;
  const followup: AskedQuestion = {
    ...q,
    id: `followup:${line.id}`,
    lineId: line.id,
    text: line.text,
    parentId: q.id,
  };
  return say({ ...s, question: followup, repeatsUsed: 0 }, [questionLine(followup)], 'answer');
}

/** The candidate finished an answer: a follow-up, or on to the next question. */
function afterAnswer(s: EngineState, answerId: string, speechMs: number): EngineState {
  const q = s.question;
  // One follow-up per question; none after silence.
  if (!q || q.parentId || speechMs < TIMING.MIN_SPEECH_MS) return next(s);

  if (s.stage === 'p1' && q.whyFollowup) {
    const asked = s.whyAsked ?? 0;
    const ok =
      speechMs < TIMING.P1_WHY_BELOW_MS &&
      asked < TIMING.P1_WHY_MAX &&
      partElapsed(s) < TIMING.P1_HARD_STOP_MS;
    if (ok) return askFollowup({ ...s, whyAsked: asked + 1 }, SCRIPT[q.whyFollowup]);
  }

  if (s.stage === 'p3' && partElapsed(s) < TIMING.P3_NEW_QUESTION_BEFORE_MS) {
    const deadline = s.clock + TIMING.P3_DECISION_MS;
    const decision = { answerId, speechMs, deadline, result: null };
    return say({ ...s, decision }, [ackFor(answerId)], 'decide');
  }
  return next(s);
}

/** Random, but a pure function of the answer. */
const ackFor = (answerId: string) =>
  SCRIPT.acks[parseInt(textHash(answerId), 16) % SCRIPT.acks.length];

/** Without the server, in turn: the first one not asked yet, never the last one again. */
const FALLBACKS: Line[] = [
  SCRIPT.tellMore,
  ...FOLLOWUPS.filter((f) => f.id === 'fu-why' || f.id === 'fu-example'),
];
function fallbackFollowup(s: EngineState): Line {
  const asked = s.answers.flatMap((a) =>
    a.questionId.startsWith('followup:') ? [a.questionId.slice('followup:'.length)] : [],
  );
  // "Why do you think…?" — "Why do you think that is?"
  const asksWhy = /\bwhy\b/i.test(s.question?.text ?? '');
  const usable = FALLBACKS.filter((l) => l.id !== asked.at(-1) && !(asksWhy && l.id === 'fu-why'));
  // Never asked = -1; otherwise the one asked longest ago.
  return usable.reduce((a, b) => (asked.lastIndexOf(b.id) < asked.lastIndexOf(a.id) ? b : a));
}

function chosenFollowup(s: EngineState, d: PendingDecision): Line | undefined {
  if (partElapsed(s) >= TIMING.P3_NEW_QUESTION_BEFORE_MS) return undefined;
  // Nothing was recorded after all.
  if (!s.answers.some((a) => a.id === d.answerId)) return undefined;
  if (d.result === null || d.result === 'unavailable') {
    return d.speechMs < TIMING.P3_SHORT_ANSWER_MS ? fallbackFollowup(s) : undefined;
  }
  const { action, followupId } = d.result;
  if (action !== 'followup') return undefined;
  if (s.answers.some((a) => a.questionId === `followup:${followupId}`)) return undefined;
  return FOLLOWUPS.find((f) => f.id === followupId);
}

/** After the last introduction question: wait for the job / studies answer, if there is one. */
function startBranch(s: EngineState, preface: Line[]): EngineState {
  const last = s.answers.at(-1);
  const answered = s.question?.id === OCCUPATION_Q && last?.questionId === OCCUPATION_Q;
  if (!s.plan.jobTopic || !answered || last.noResponse) return chooseBranch(s, '', preface);
  const branch = { answerId: last.id, deadline: s.clock + TIMING.BRANCH_WAIT_MS, result: null };
  return say({ ...s, branch }, preface.length ? preface : [ackFor(last.id)], 'decide');
}

function chooseBranch(s: EngineState, text: string, preface: Line[] = []): EngineState {
  const { jobTopic, ...plan } = s.plan;
  const topics =
    jobTopic && occupationOf(text) === 'job' ? [jobTopic, ...plan.topics.slice(1)] : plan.topics;
  return nextTopic({ ...s, plan: { ...plan, topics }, stage: 'p1', branch: null }, 0, preface);
}

/** "Okay." is over: go on if the choice is known or the time is up, else wait. */
function decide(s: EngineState): EngineState {
  const b = s.branch;
  if (b) {
    if (b.result === null && s.clock < b.deadline) {
      return s.turn.type === 'deciding' ? s : setTurn(s, { type: 'deciding' });
    }
    return chooseBranch(s, b.result ?? '');
  }
  const d = s.decision;
  if (!d) return next(s);
  if (d.result === null && s.clock < d.deadline) {
    return s.turn.type === 'deciding' ? s : setTurn(s, { type: 'deciding' });
  }
  const line = chosenFollowup(s, d);
  const done = { ...s, decision: null };
  return line ? askFollowup(done, line) : next(done);
}

/** Lines that may be needed right after the current answer — to load them early. */
export function upcomingLines(s: EngineState): Line[] {
  const jobTopic = s.plan.jobTopic;
  if (jobTopic && (s.branch || (s.turn.type === 'answering' && s.question?.id === OCCUPATION_Q))) {
    const studies = s.plan.topics[0];
    const opening = (t: typeof studies) => [SCRIPT.topicIntro(t), questionLine(p1Of(t, 0))];
    return [...(s.branch ? [] : SCRIPT.acks), ...opening(studies), ...opening(jobTopic)];
  }
  if (s.turn.type === 'answering' && s.question && !s.question.parentId) {
    if (s.stage === 'p3') return [...SCRIPT.acks];
    if (s.stage === 'p1' && s.question.whyFollowup) return [SCRIPT[s.question.whyFollowup]];
  }
  if (s.decision) {
    const t = next({ ...s, decision: null }).turn;
    return [fallbackFollowup(s), ...(t.type === 'examiner' ? t.lines.slice(0, 2) : [])];
  }
  return [];
}

function enterPart(s: EngineState, stage: Stage): EngineState {
  return { ...s, stage, partStartedAt: s.clock, askedInPart: 0, block: 0, question: null };
}

const p1Of = (t: { questions: Part1Question[] }, i: number): AskedQuestion =>
  ({ id: t.questions[i].id, text: t.questions[i].text }) as AskedQuestion;

function p1Question(s: EngineState, block: number, index: number): AskedQuestion {
  const intro = block < 0;
  const list: Part1Question[] = intro ? s.plan.intro : s.plan.topics[block].questions;
  const q = list[index];
  return {
    id: q.id,
    text: q.text,
    part: 'p1',
    topic: intro ? 'Introduction' : s.plan.topics[block].title,
    index,
    blockSize: list.length,
    repeatable: true,
    limitMs: TIMING.P1_ANSWER_LIMIT_MS,
    whyFollowup: q.whyFollowup ?? null,
  };
}

function p3Question(s: EngineState, block: number, index: number): AskedQuestion {
  const sub = s.plan.card.part3[block];
  const q = sub.questions[index];
  return {
    id: q.id,
    text: q.text,
    part: 'p3',
    topic: sub.title,
    index,
    blockSize: sub.questions.length,
    repeatable: true,
    limitMs: TIMING.P3_ANSWER_LIMIT_MS,
  };
}

function finish(s: EngineState, preface: Line[] = []): EngineState {
  const end =
    s.mode === 'full'
      ? SCRIPT.endFull
      : SCRIPT.endPart(s.mode === 'p1' ? 1 : s.mode === 'p2' ? 2 : 3);
  // "Thank you." is already in the ending — don't say it twice.
  const lines = [...preface.filter((l) => l.id !== SCRIPT.thanks.id), ...end];
  return say({ ...s, question: null }, lines, 'finish');
}

function startPart2(s: EngineState, preface: Line[] = []): EngineState {
  const p = enterPart(s, 'p2intro');
  return say(p, [...preface, ...SCRIPT.part2Intro, SCRIPT.part2Topic(s.plan.card)], 'prep');
}

function startPart3(s: EngineState, preface: Line[] = []): EngineState {
  const p = enterPart(s, 'p3intro');
  const intro =
    s.mode === 'p3' ? SCRIPT.part3IntroOnly(s.plan.card) : SCRIPT.part3Intro(s.plan.card);
  return say(p, [...preface, ...intro], 'next');
}

/** Move on after a question (or a transition) is over. `preface` = "Thank you." after a cut. */
function next(s: EngineState, preface: Line[] = []): EngineState {
  switch (s.stage) {
    case 'intro': {
      const i = (s.question?.index ?? -1) + 1;
      if (i < s.plan.intro.length) return ask(s, p1Question(s, -1, i), preface);
      return startBranch(s, preface);
    }
    case 'p1': {
      const q = s.question;
      if (q && q.index + 1 < q.blockSize && partElapsed(s) < TIMING.P1_HARD_STOP_MS) {
        return ask(s, p1Question(s, s.block, q.index + 1), preface);
      }
      return nextTopic(s, q ? s.block + 1 : s.block, preface);
    }
    case 'p2speak':
      return ask(
        { ...s, stage: 'p2roundoff' },
        {
          id: s.plan.roundOff.id,
          text: s.plan.roundOff.text,
          part: 'p2',
          topic: s.plan.card.topic,
          index: 0,
          blockSize: 1,
          repeatable: false,
          limitMs: TIMING.P2_ROUNDOFF_LIMIT_MS,
        },
        preface,
      );
    case 'p2roundoff':
      if (s.mode === 'full') return startPart3(s, [SCRIPT.thanks]);
      return finish(s, preface);
    case 'p3intro':
      return ask({ ...s, stage: 'p3', block: 0 }, p3Question(s, 0, 0), [
        ...preface,
        SCRIPT.subtopicIntro(s.plan.card, s.plan.card.part3[0]),
      ]);
    case 'p3': {
      const q = s.question;
      if (!q || partElapsed(s) >= TIMING.P3_NEW_QUESTION_BEFORE_MS) return finish(s, preface);
      if (q.index + 1 < q.blockSize) return ask(s, p3Question(s, s.block, q.index + 1), preface);
      const block = s.block + 1;
      if (block < s.plan.card.part3.length) {
        return ask({ ...s, block }, p3Question(s, block, 0), [
          ...preface,
          SCRIPT.subtopicIntro(s.plan.card, s.plan.card.part3[block]),
        ]);
      }
      return finish(s, preface);
    }
    default:
      return s;
  }
}

function nextTopic(s: EngineState, block: number, preface: Line[]): EngineState {
  if (block < s.plan.topics.length && partElapsed(s) < TIMING.P1_NEW_TOPIC_BEFORE_MS) {
    const topic = s.plan.topics[block];
    return ask({ ...s, block }, p1Question(s, block, 0), [...preface, SCRIPT.topicIntro(topic)]);
  }
  // Part 1 is over.
  if (s.mode === 'full') return startPart2(s, preface);
  return finish(s, preface);
}

/** The examiner finished every line of the current turn. */
function afterSpeech(s: EngineState, then: AfterSpeech): EngineState {
  switch (then) {
    case 'answer': {
      const deadline = s.clock + (s.question?.limitMs ?? TIMING.P1_ANSWER_LIMIT_MS);
      // Setting "Start answering automatically after the question".
      if (s.autoStart) {
        return setTurn(s, {
          type: 'answering',
          answerId: answerIdFor(s),
          startedAt: s.clock,
          startedAtEpoch: 0,
          deadline,
        });
      }
      return setTurn(s, { type: 'waiting', deadline });
    }
    case 'next':
      return next(s);
    case 'decide':
      return decide(s);
    case 'prep': {
      const p = { ...s, stage: 'p2prep' as const };
      return setTurn(p, { type: 'prep', endsAt: s.clock + TIMING.P2_PREP_MS }, true);
    }
    case 'speak':
      // Recording starts by itself — no waiting for the mic button.
      return setTurn(s, {
        type: 'answering',
        answerId: answerIdFor(s),
        startedAt: s.clock,
        startedAtEpoch: 0,
        deadline: s.clock + TIMING.P2_SPEAK_MS,
      });
    case 'finish':
      return setTurn({ ...s, stage: 'finished', question: null }, { type: 'done' });
  }
}

const answerIdFor = (s: EngineState) => `${s.sessionId}-a${s.answerSeq + 1}`;

/** Close the current answer and record it. Media fields arrive later (ANSWER_MEDIA). */
function closeAnswer(s: EngineState, endedBy: AnswerEndedBy, speechMs?: number): EngineState {
  if (s.turn.type !== 'answering') return s;
  const longTurn = s.stage === 'p2speak';
  const card = s.plan.card;
  const answer: Answer = {
    id: s.turn.answerId,
    sessionId: s.sessionId,
    part: longTurn ? 'p2' : (s.question?.part ?? 'p1'),
    questionId: longTurn ? `card:${card.id}` : (s.question?.id ?? ''),
    questionText: longTurn ? card.title : (s.question?.text ?? ''),
    parentQuestionId: longTurn ? undefined : s.question?.parentId,
    blobKey: `blob:${s.turn.answerId}`,
    mimeType: '',
    durationMs: 0,
    speechMs,
    startedAt: s.turn.startedAtEpoch,
    repeatsUsed: s.repeatsUsed,
    autoStopped: endedBy !== 'user',
    endedBy,
  };
  return { ...s, answers: [...s.answers, answer], answerSeq: s.answerSeq + 1 };
}

/** Time ran out before the candidate pressed the mic: an answer without audio. */
function recordNoResponse(s: EngineState): EngineState {
  const q = s.question;
  if (!q) return s;
  const id = answerIdFor(s);
  const answer: Answer = {
    id,
    sessionId: s.sessionId,
    part: q.part,
    questionId: q.id,
    questionText: q.text,
    parentQuestionId: q.parentId,
    blobKey: '',
    mimeType: '',
    durationMs: 0,
    startedAt: 0,
    repeatsUsed: s.repeatsUsed,
    autoStopped: true,
    endedBy: 'timeLimit',
    noResponse: true,
  };
  return { ...s, answers: [...s.answers, answer], answerSeq: s.answerSeq + 1 };
}

// ── public API ──────────────────────────────────────────────────────────
export function createSession(cfg: StartConfig): EngineState {
  const base: EngineState = {
    v: 1,
    sessionId: cfg.sessionId,
    serverSessionId: cfg.serverSessionId ?? null,
    mode: cfg.mode,
    plan: cfg.plan,
    stage: 'intro',
    turn: { type: 'done' },
    turnSeq: 0,
    clock: 0,
    paused: false,
    partStartedAt: 0,
    block: -1,
    question: null,
    askedInPart: 0,
    repeatsUsed: 0,
    whyAsked: 0,
    decision: null,
    branch: null,
    checkpoint: { clock: 0, turn: { type: 'done' } },
    answers: [],
    answerSeq: 0,
    notes: '',
    autoStart: cfg.autoStart,
    createdAt: cfg.createdAt,
    finishedAt: null,
  };
  switch (cfg.mode) {
    case 'p2':
      return startPart2(base);
    case 'p3':
      return startPart3(base);
    default: {
      const s = { ...enterPart(base, 'intro'), block: -1 };
      return ask(s, p1Question(s, -1, 0), [...SCRIPT.greeting]);
    }
  }
}

export function reduce(state: EngineState, ev: EngineEvent): EngineState {
  if (ev.type === 'SERVER_SESSION') {
    return state.serverSessionId === ev.id ? state : { ...state, serverSessionId: ev.id };
  }
  if (state.stage === 'finished')
    return state.turn.type === 'done' && ev.type === 'ANSWER_MEDIA' ? media(state, ev) : state;

  // Every timed event moves the clock (the driver freezes it while paused).
  const s =
    'now' in ev && !state.paused ? { ...state, clock: Math.max(state.clock, ev.now) } : state;
  const t = s.turn;

  switch (ev.type) {
    case 'TICK': {
      if (s.paused) return state;
      if (t.type === 'prep' && s.clock >= t.endsAt) return startSpeaking(s);
      if (t.type === 'waiting' && s.clock >= t.deadline) {
        return next(recordNoResponse(s), [SCRIPT.thanks]);
      }
      if (t.type === 'answering' && s.clock >= t.deadline) {
        return next(closeAnswer(s, 'timeLimit'), [SCRIPT.thanks]);
      }
      if (t.type === 'deciding') return decide(s);
      return s;
    }

    case 'SPEECH_DONE': {
      if (t.type !== 'examiner' || s.paused) return s;
      if (t.index + 1 < t.lines.length) return { ...s, turn: { ...t, index: t.index + 1 } };
      return afterSpeech(s, t.then);
    }

    case 'SPEECH_FAILED':
      if (t.type !== 'examiner' || t.fallback) return s;
      // "Okay." is not worth a Continue button.
      if (t.then === 'decide') return decide(s);
      return { ...s, turn: { ...t, fallback: true } };

    case 'CONTINUE':
      if (t.type !== 'examiner') return s;
      return afterSpeech(s, t.then);

    case 'ANSWER_START':
      if (t.type !== 'waiting' || s.paused) return s;
      return setTurn(s, {
        type: 'answering',
        answerId: answerIdFor(s),
        startedAt: s.clock,
        startedAtEpoch: ev.at,
        deadline: t.deadline,
      });

    case 'ANSWER_STOP':
      if (t.type !== 'answering') return s;
      // The candidate finished early — no "Thank you." needed.
      return afterAnswer(
        closeAnswer(s, ev.endedBy, ev.speechMs),
        t.answerId,
        ev.speechMs ?? s.clock - t.startedAt,
      );

    case 'FOLLOWUP': {
      if (s.decision?.answerId !== ev.answerId || s.decision.result !== null) return s;
      const known = {
        ...s,
        decision: { ...s.decision, result: ev.choice ?? 'unavailable' } as const,
      };
      // Still saying "Okay.", or paused: applied when that is over.
      return t.type === 'deciding' && !s.paused ? decide(known) : known;
    }

    case 'BRANCH': {
      const b = s.branch;
      if (b?.answerId !== ev.answerId || b.result !== null) return s;
      const known = { ...s, branch: { ...b, result: ev.text ?? '' } };
      return t.type === 'deciding' && !s.paused ? decide(known) : known;
    }

    case 'ANSWER_ABORTED':
      if (t.type !== 'answering' || t.answerId !== ev.answerId) return s;
      // Long turn: the clock keeps running; the (empty) answer is dropped at the end.
      if (s.stage === 'p2speak') return s;
      return setTurn(s, { type: 'waiting', deadline: t.deadline });

    case 'ANSWER_MEDIA':
      return media(s, ev);

    case 'READY':
      if (t.type !== 'prep') return s;
      return startSpeaking(s);

    case 'REPEAT': {
      const q = s.question;
      if (!q?.repeatable || s.repeatsUsed >= 1 || s.paused) return s;
      if (t.type !== 'waiting' && t.type !== 'answering') return s;
      // A started answer is discarded: the question is asked again from the top.
      return setTurn(
        { ...s, repeatsUsed: s.repeatsUsed + 1 },
        {
          type: 'examiner',
          lines: [questionLine(q)],
          index: 0,
          fallback: false,
          then: 'answer',
        },
      );
    }

    case 'PAUSE':
      return s.paused ? s : { ...s, paused: true };

    case 'RESUME': {
      if (!state.paused) return s;
      // Clock stayed frozen: shift it to "now" without counting the pause.
      return { ...state, paused: false };
    }

    case 'NOTES':
      return { ...s, notes: ev.notes };

    case 'SET_AUTOSTART':
      return { ...s, autoStart: ev.value };
  }
}

function startSpeaking(s: EngineState): EngineState {
  return say({ ...s, stage: 'p2speak', question: null }, [...SCRIPT.part2Start], 'speak');
}

function media(s: EngineState, ev: Extract<EngineEvent, { type: 'ANSWER_MEDIA' }>): EngineState {
  if (!s.answers.some((a) => a.id === ev.answerId)) return s;
  if (!ev.media) return { ...s, answers: s.answers.filter((a) => a.id !== ev.answerId) };
  const m = ev.media;
  return {
    ...s,
    answers: s.answers.map((a) =>
      a.id === ev.answerId
        ? {
            ...a,
            mimeType: m.mimeType,
            durationMs: m.durationMs,
            startedAt: m.startedAt,
            speechMs: m.speechMs,
          }
        : a,
    ),
  };
}

/**
 * Resume after a reload / exit: back to the start of the current question
 * (examiner asks it again; part clock rewinds to that moment). An answer in
 * progress is lost — its recording never reached storage.
 */
export function rewind(s: EngineState): EngineState {
  if (s.stage === 'finished') return s;
  let turn = s.checkpoint.turn;
  if (turn.type === 'examiner') turn = { ...turn, index: 0, fallback: false };
  // Long turn interrupted: candidate keeps the card and notes, starts speaking again.
  if (s.stage === 'p2speak') {
    turn = {
      type: 'examiner',
      lines: [...SCRIPT.part2Resume],
      index: 0,
      fallback: false,
      then: 'speak',
    };
  }
  return {
    ...s,
    clock: s.checkpoint.clock,
    paused: false,
    turn,
    turnSeq: s.turnSeq + 1,
  };
}
