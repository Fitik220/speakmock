// "Why?" in Part 1 and live follow-ups in Part 3: what the examiner asks next.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestMode } from '@shared/index';
import { createDriver, type EngineEffects } from './driver';
import {
  createSession,
  reduce,
  rewind,
  TIMING,
  type EngineState,
  type FollowupChoice,
} from './machine';
import { bank, buildPlan } from './plan';
import { SCRIPT } from './script';

const S = 1000;

/** Drives the pure machine by hand. */
function sim(mode: TestMode) {
  let s = createSession({
    sessionId: 's1',
    mode,
    // Every topic, so that setQuestion can reach any question.
    plan: { ...buildPlan('p2-beautiful-city', { rnd: () => 0 }), topics: bank.part1Topics },
    autoStart: false,
    createdAt: 0,
  });
  let now = 0;
  const send = (ev: Record<string, unknown>) => {
    s = reduce(s, { now, ...ev } as Parameters<typeof reduce>[1]);
  };
  const api = {
    get s(): EngineState {
      return s;
    },
    send,
    wait(ms: number) {
      now += ms;
      send({ type: 'TICK' });
    },
    /** The examiner says everything; the candidate talks for `ms` and stops. */
    answer(ms: number, speechMs: number | undefined = ms) {
      if (s.turn.type === 'examiner') send({ type: 'CONTINUE' });
      if (s.turn.type === 'examiner') send({ type: 'CONTINUE' }); // part intro
      expect(s.turn.type).toBe('waiting');
      send({ type: 'ANSWER_START', at: 1 });
      now += ms;
      send({ type: 'ANSWER_STOP', endedBy: 'user', speechMs });
    },
    choice(choice: FollowupChoice | null) {
      send({ type: 'FOLLOWUP', answerId: s.decision!.answerId, choice });
    },
    ackDone: () => send({ type: 'SPEECH_DONE' }),
    said: () => (s.turn.type === 'examiner' ? s.turn.lines.map((l) => l.text) : []),
    setQuestion(id: string) {
      const block = s.plan.topics.findIndex((t) => t.questions.some((q) => q.id === id));
      const list = s.plan.topics[block].questions;
      const index = list.findIndex((q) => q.id === id);
      s = {
        ...s,
        stage: 'p1',
        block,
        question: { ...s.question!, ...list[index], index, blockSize: list.length },
      };
    },
  };
  return api;
}
const followup = (followupId: string): FollowupChoice => ({ action: 'followup', followupId });
const next: FollowupChoice = { action: 'next', followupId: null };

describe('Part 1: "Why?"', () => {
  it('is asked after a short answer and belongs to its question', () => {
    const t = sim('p1');
    t.setQuestion('p1-current-home-2');
    t.answer(3 * S);
    expect(t.said()).toEqual(['Why?']);
    t.answer(10 * S);
    expect(t.s.answers[1]).toMatchObject({
      questionId: 'followup:why',
      questionText: 'Why?',
      parentQuestionId: 'p1-current-home-2',
      part: 'p1',
    });
    // …then the test goes on from the parent's place.
    expect(t.s.question?.id).toBe('p1-current-home-3');
  });

  it('asks "Why not?" where the bank says so', () => {
    const t = sim('p1');
    t.setQuestion('p1-maps-1');
    t.s.question!.whyFollowup = 'whynot';
    t.answer(2 * S);
    expect(t.said()).toEqual(['Why not?']);
  });

  it.each([
    ['6 s of speech or more', 'p1-hometown-3', 6 * S],
    ['silence', 'p1-hometown-3', 300],
    ['a question without the flag', 'p1-hometown-1', 2 * S],
  ])('is not asked after %s', (_, id, speech) => {
    const t = sim('p1');
    t.setQuestion(id);
    t.answer(10 * S, speech);
    expect(t.s.question?.parentId).toBeUndefined();
  });

  it('is asked twice per part at most, and never about a "Why?"', () => {
    const t = sim('p1');
    for (const expected of [1, 2, 2]) {
      t.setQuestion('p1-current-home-2');
      t.s.question!.parentId = undefined;
      t.answer(2 * S);
      if (t.s.question?.parentId) t.answer(2 * S);
      expect(t.s.answers.filter((a) => a.parentQuestionId)).toHaveLength(expected);
    }
  });

  it('uses the length of the answer when the level was not measured', () => {
    const t = sim('p1');
    t.setQuestion('p1-hometown-3');
    t.send({ type: 'CONTINUE' });
    t.send({ type: 'ANSWER_START', at: 1 });
    t.wait(3 * S);
    t.send({ type: 'ANSWER_STOP', endedBy: 'user' });
    expect(t.said()).toEqual(['Why?']);
  });

  it('is set only on Part 1 topic questions', () => {
    const flags = bank.part1Topics.flatMap((x) => x.questions.map((q) => q.whyFollowup ?? null));
    expect(flags.filter((f) => f === 'why').length).toBeGreaterThan(20);
    expect(flags.every((f) => f === null || f === 'why' || f === 'whynot')).toBe(true);
  });
});

describe('Part 3: follow-ups', () => {
  const acks = SCRIPT.acks.map((l) => l.text);

  it('says "Okay." at once, then asks the chosen follow-up', () => {
    const t = sim('p3');
    t.answer(8 * S);
    const parent = t.s.question!.id;
    expect(acks).toContain(t.said()[0]);
    t.choice(followup('fu-example')); // arrives while "Okay." is being said
    expect(acks).toContain(t.said()[0]);
    t.ackDone();
    expect(t.said()).toEqual(['Can you give me an example?']);
    t.answer(8 * S);
    expect(t.s.answers[1]).toMatchObject({
      questionId: 'followup:fu-example',
      parentQuestionId: parent,
      part: 'p3',
    });
    // One follow-up per question: no new decision.
    expect(t.s.decision).toBeNull();
    expect(t.s.question).toMatchObject({ index: 1 });
    expect(t.s.question?.parentId).toBeUndefined();
  });

  it('waits after "Okay." and goes on as soon as the choice arrives', () => {
    const t = sim('p3');
    t.answer(40 * S);
    t.ackDone();
    expect(t.s.turn.type).toBe('deciding');
    t.wait(1 * S);
    expect(t.s.turn.type).toBe('deciding');
    t.choice(next);
    expect(t.s.question).toMatchObject({ index: 1 });
  });

  it.each([
    ['short answer → "Can you tell me a bit more?"', 14 * S, 'followup:tell-more'],
    ['15 s or more → next question', 15 * S, undefined],
  ])('decides by itself after 4 s: %s', (_, ms, id) => {
    const t = sim('p3');
    t.answer(ms);
    t.ackDone();
    t.wait(TIMING.P3_DECISION_MS - 1);
    expect(t.s.turn.type).toBe('deciding');
    const late = t.s.decision!.answerId;
    t.wait(1);
    expect(t.s.turn.type).toBe('examiner');
    if (id) expect(t.s.question?.id).toBe(id);
    else expect(t.s.question).toMatchObject({ index: 1 });
    // A late reply changes nothing.
    const before = t.s;
    t.send({ type: 'FOLLOWUP', answerId: late, choice: followup('fu-why') });
    expect(t.s.question).toEqual(before.question);
    expect(t.s.turn).toEqual(before.turn);
  });

  it('does not wait 4 s when the server says it cannot decide', () => {
    const t = sim('p3');
    t.answer(5 * S);
    t.choice(null);
    t.ackDone();
    expect(t.said()).toEqual([SCRIPT.tellMore.text]);
  });

  it('takes turns without the server and never repeats itself at once', () => {
    const t = sim('p3');
    const asked: string[] = [];
    while (asked.length < 5 && t.s.stage !== 'finished') {
      if (t.s.question) t.s.question.text = 'What do people like?';
      t.answer(5 * S);
      t.choice(null);
      t.ackDone();
      asked.push(t.s.question!.id);
      t.answer(5 * S);
    }
    expect(asked).toEqual([
      'followup:tell-more',
      'followup:fu-why',
      'followup:fu-example',
      'followup:tell-more',
      'followup:fu-why',
    ]);
  });

  it('does not answer a "Why…?" question with "Why do you think that is?"', () => {
    const t = sim('p3');
    t.answer(5 * S);
    t.choice(null);
    t.ackDone();
    t.answer(5 * S);
    t.s.question!.text = 'Why is it so?';
    t.answer(5 * S);
    t.choice(null);
    t.ackDone();
    expect(t.said()).toEqual(['Can you give me an example?']);
  });

  it('treats unknown and used ids as "next"', () => {
    const t = sim('p3');
    t.answer(5 * S);
    t.choice(followup('made-up'));
    t.ackDone();
    expect(t.s.question).toMatchObject({ index: 1 });
    t.answer(5 * S);
    t.choice(followup('fu-why'));
    t.ackDone();
    t.answer(5 * S);
    t.answer(5 * S);
    t.choice(followup('fu-why'));
    t.ackDone();
    expect(t.s.question?.parentId).toBeUndefined();
  });

  it('asks nothing about silence', () => {
    const t = sim('p3');
    t.answer(5 * S, 100);
    expect(t.s.decision).toBeFalsy();
    expect(t.s.question).toMatchObject({ index: 1 });
  });

  it('asks nothing after 4:30', () => {
    const t = sim('p3');
    t.answer(5 * S);
    t.choice(next);
    t.ackDone();
    t.send({ type: 'CONTINUE' });
    const left = TIMING.P3_NEW_QUESTION_BEFORE_MS - (t.s.clock - t.s.partStartedAt);

    // The answer ends after 4:30: no decision at all.
    const late = sim('p3');
    late.wait(TIMING.P3_NEW_QUESTION_BEFORE_MS - 2 * S);
    late.answer(3 * S);
    expect(late.s.decision).toBeFalsy();
    expect(late.said()).toEqual(SCRIPT.endPart(3).map((l) => l.text));

    // The choice arrives after 4:30: ignored.
    t.wait(left - 2 * S);
    t.answer(1 * S);
    expect(t.s.decision).toBeTruthy();
    t.ackDone();
    t.wait(1 * S);
    t.choice(followup('fu-why'));
    expect(t.said()).toEqual(SCRIPT.endPart(3).map((l) => l.text));
  });

  it('keeps the choice while paused', () => {
    const t = sim('p3');
    t.answer(5 * S);
    t.ackDone();
    t.send({ type: 'PAUSE' });
    t.choice(followup('fu-why'));
    expect(t.s.turn.type).toBe('deciding');
    t.send({ type: 'RESUME' });
    t.wait(100);
    expect(t.said()).toEqual(['Why do you think that is?']);
  });

  it('skips "Okay." without a Continue button if there is no voice', () => {
    const t = sim('p3');
    t.answer(5 * S);
    t.send({ type: 'SPEECH_FAILED' });
    expect(t.s.turn.type).toBe('deciding');
  });
});

describe('driver', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const effects = (over: Partial<EngineEffects>): EngineEffects => ({
    speak: () => new Promise((r) => setTimeout(r, 500)),
    cancelSpeech: vi.fn(),
    startRecording: async () => true,
    stopRecording: async () => ({ mimeType: 'audio/webm', durationMs: 5000, startedAt: 1 }),
    pauseRecording: vi.fn(),
    resumeRecording: vi.fn(),
    persist: vi.fn(),
    ...over,
  });

  it('asks the server once per answer, and again after a resume', async () => {
    const t = sim('p3');
    t.send({ type: 'CONTINUE' });
    t.send({ type: 'CONTINUE' });
    const chooseFollowup = vi.fn(() => new Promise<FollowupChoice | null>(() => {}));
    const d = createDriver(t.s, {
      effects: effects({ chooseFollowup, speechMs: () => 4321 }),
      now: () => Date.now(),
    });
    d.dispatch({ type: 'ANSWER_START', at: 1 });
    await vi.advanceTimersByTimeAsync(5000);
    d.stopAnswer('user');
    await vi.advanceTimersByTimeAsync(1000);
    expect(d.getState().decision?.speechMs).toBe(4321);
    expect(chooseFollowup).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(JSON.stringify(d.getState())) as EngineState;
    d.dispose();

    const again = vi.fn(async () => followup('fu-why'));
    const d2 = createDriver(rewind(saved), {
      effects: effects({ chooseFollowup: again }),
      now: () => Date.now(),
    });
    await vi.advanceTimersByTimeAsync(600);
    expect(again).toHaveBeenCalledTimes(1);
    expect(d2.getState().question?.id).toBe('followup:fu-why');
    d2.dispose();
  });

  it('falls back when the request fails', async () => {
    const t = sim('p3');
    t.send({ type: 'CONTINUE' });
    t.send({ type: 'CONTINUE' });
    const chooseFollowup = () => Promise.reject(new Error('offline'));
    const d = createDriver(t.s, { effects: effects({ chooseFollowup }), now: () => Date.now() });
    d.dispatch({ type: 'ANSWER_START', at: 1 });
    await vi.advanceTimersByTimeAsync(5000);
    d.stopAnswer('user');
    await vi.advanceTimersByTimeAsync(600);
    expect(d.getState().question?.id).toBe('followup:tell-more');
    d.dispose();
  });
});
