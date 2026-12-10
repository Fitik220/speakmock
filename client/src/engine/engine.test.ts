import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestMode } from '@shared/index';
import { createDriver, type Driver, type EngineEffects } from './driver';
import { createSession, reduce, rewind, TIMING, type EngineState, type Stage } from './machine';
import { bank, buildPlan, OPENING_TOPICS, RANDOM_CARD, type TestPlan } from './plan';
import { MAX_LINE_CHARS, SCRIPT, type Line } from './script';
import { allLines } from './lines';

/** Expected examiner lines, matched by text: L(SCRIPT.thanks, 'And where…'). */
const L = (...xs: (string | Line | readonly Line[])[]) =>
  xs
    .flatMap((x) => (typeof x === 'string' ? [x] : 'text' in x ? [x.text] : x.map((l) => l.text)))
    .map((text) => ({ text }));
const T = (...xs: (string | Line | readonly Line[])[]) => L(...xs).map((l) => l.text);

const SPEECH_MS = 1000; // fake examiner: every line takes 1 s
const S = 1000;

/** Deterministic plan: first topic, given card. */
const plan = (cardId = 'p2-beautiful-city') => buildPlan(cardId, { rnd: () => 0 });

function fakeEffects(opts: { speechFails?: boolean } = {}) {
  const log: string[] = [];
  const spoken: string[] = [];
  const fx: EngineEffects = {
    speak: vi.fn(
      ({ text: line }: Line) =>
        new Promise<void>((res, rej) => {
          spoken.push(line);
          setTimeout(() => (opts.speechFails ? rej(new Error('no voices')) : res()), SPEECH_MS);
        }),
    ),
    cancelSpeech: vi.fn(),
    startRecording: vi.fn(async (id: string) => {
      log.push(`start ${id}`);
      return true;
    }),
    stopRecording: vi.fn(async (id: string, keep: boolean) => {
      log.push(`stop ${id} keep=${keep}`);
      return keep ? { mimeType: 'audio/webm', durationMs: 1234, startedAt: 1 } : null;
    }),
    pauseRecording: vi.fn(),
    resumeRecording: vi.fn(),
    persist: vi.fn(),
  };
  return { fx, log, spoken };
}

function start(
  mode: TestMode,
  o: { autoStart?: boolean; speechFails?: boolean; speed?: number; plan?: TestPlan } = {},
) {
  const f = fakeEffects(o);
  const s0 = createSession({
    sessionId: 's1',
    mode,
    plan: o.plan ?? plan(),
    autoStart: o.autoStart ?? false,
    createdAt: 0,
  });
  const d = createDriver(s0, { effects: f.fx, now: () => Date.now(), tickMs: 100, speed: o.speed });
  return { d, ...f };
}

const st = (d: Driver) => d.getState();
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** Wait until the examiner finishes and it's the candidate's turn. */
async function untilTurn(d: Driver, types: string[], maxMs = 60 * S) {
  for (let t = 0; t < maxMs && !types.includes(st(d).turn.type); t += 100) await tick(100);
  expect(types).toContain(st(d).turn.type);
}

/** Answer the current question for `ms`, stopping by hand. */
async function answer(d: Driver, ms: number) {
  await untilTurn(d, ['waiting', 'answering', 'done']);
  if (st(d).turn.type === 'done') return; // the examiner ended the part instead
  if (st(d).turn.type === 'waiting') d.dispatch({ type: 'ANSWER_START', at: Date.now() });
  await tick(ms);
  if (st(d).turn.type === 'answering') d.dispatch({ type: 'ANSWER_STOP', endedBy: 'user' });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('question bank & script', () => {
  it('has the agreed shape and unique ids', () => {
    expect(bank.part1Intro).toHaveLength(3);
    expect(bank.part1Topics).toHaveLength(30);
    bank.part1Topics.forEach((t) => expect(t.questions).toHaveLength(4));
    expect(bank.cueCards).toHaveLength(47);
    const ids = new Set<string>();
    const all = [
      ...bank.part1Intro,
      ...bank.part1Topics.flatMap((t) => t.questions),
      ...bank.cueCards.flatMap((c) => [...c.roundOff, ...c.part3.flatMap((p) => p.questions)]),
    ];
    all.forEach((q) => ids.add(q.id));
    expect(ids.size).toBe(all.length);
    bank.cueCards.forEach((c) => {
      expect(c.points).toHaveLength(3);
      expect(c.roundOff.length).toBeGreaterThanOrEqual(1);
      expect(c.roundOff.length).toBeLessThanOrEqual(2);
      expect(c.part3).toHaveLength(2);
      c.part3.forEach((p) => expect(p.questions.length).toBeGreaterThanOrEqual(3));
      c.part3.forEach((p) => expect(p.questions.length).toBeLessThanOrEqual(4));
    });
  });

  it('keeps every spoken line short (Chrome cuts long utterances)', () => {
    const lines = allLines(bank).map((l) => l.text);
    expect(lines.length).toBeGreaterThan(700);
    lines.forEach((l) => expect(l.length, l).toBeLessThanOrEqual(MAX_LINE_CHARS));
  });
});

describe('plan', () => {
  it('has 6 questions in Part 1 and 5 in Part 3, in bank order, for every card', () => {
    for (const card of bank.cueCards) {
      for (let i = 0; i < 20; i++) {
        const p = buildPlan(card.id);
        expect(p.intro.length + p.topics.flatMap((t) => t.questions).length).toBe(6);
        expect(p.card.part3.map((x) => x.questions.length)).toEqual([3, 2]);
        const pairs = [
          ...p.topics.map((t) => [t, bank.part1Topics.find((x) => x.id === t.id)!]),
          ...p.card.part3.map((x, n) => [x, card.part3[n]]),
        ];
        for (const [picked, full] of pairs) {
          const at = picked.questions.map((q) => full.questions.findIndex((x) => x.id === q.id));
          expect(at[0]).toBe(0);
          expect(at).toEqual([...new Set(at)].sort((a, b) => a - b));
        }
      }
    }
  });
});

describe('Part 1 topics', () => {
  it('opens with home, job / studies or hometown, then takes a general topic', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const p = buildPlan();
      expect(p.intro.map((q) => q.id)).toEqual(['p1-intro-name', 'p1-intro-from']);
      expect(p.topics).toHaveLength(2);
      expect(OPENING_TOPICS.flat()).toContain(p.topics[0].id);
      expect(OPENING_TOPICS.flat()).not.toContain(p.topics[1].id);
      seen.add(p.topics[0].id);
    }
    expect([...seen].sort()).toEqual(OPENING_TOPICS.flat().sort());
  });

  it('does not repeat topics and cards until all have been used, then takes the oldest', () => {
    const used = { part1Topics: [] as string[], part2Cards: [] as string[] };
    const next = () => {
      const p = buildPlan(RANDOM_CARD, { used });
      const ids = { topics: p.topics.map((t) => t.id), card: p.card.id };
      used.part1Topics = [...new Set([...ids.topics, ...used.part1Topics])];
      used.part2Cards = [...new Set([ids.card, ...used.part2Cards])];
      return ids;
    };
    const tests = Array.from({ length: 60 }, next);
    const opening = tests.map((t) => t.topics[0]);
    const general = tests.map((t) => t.topics[1]);
    const cards = tests.map((t) => t.card);
    expect(new Set(opening.slice(0, 4)).size).toBe(4);
    expect(opening.slice(4, 8)).toEqual(opening.slice(0, 4));
    expect(new Set(general.slice(0, 26)).size).toBe(26);
    expect(general.slice(26, 52)).toEqual(general.slice(0, 26));
    expect(new Set(cards.slice(0, 47)).size).toBe(47);
    expect(cards[47]).toBe(cards[0]);
  });

  it('respects a chosen card and ignores unknown used ids', () => {
    const used = { part1Topics: ['weather', 'p1-maps'], part2Cards: ['journey', 'p2-uniform'] };
    expect(buildPlan('p2-uniform', { used }).card.id).toBe('p2-uniform');
    expect(buildPlan(RANDOM_CARD, { used }).topics).toHaveLength(2);
  });

  it('ignores ids that are no longer in the bank', () => {
    expect(bank.cueCards.map((c) => c.id)).toContain(buildPlan('place-liked').card.id);
    const part1Topics = bank.part1Topics.filter((t) => !OPENING_TOPICS.flat().includes(t.id));
    expect(buildPlan(RANDOM_CARD, { b: { ...bank, part1Topics } }).topics).toHaveLength(1);
  });
});

describe('the whole bank', () => {
  it.each(['full', 'p1', 'p2', 'p3'] as const)('%s: every card plays through', (mode) => {
    const rendered = new Map(allLines(bank).map((l) => [l.id, l.text]));
    for (const card of bank.cueCards) {
      let s = createSession({
        sessionId: 'x',
        mode,
        plan: buildPlan(card.id),
        autoStart: false,
        createdAt: 0,
      });
      let now = 0;
      for (let i = 0; i < 200 && s.stage !== 'finished'; i++) {
        const t = s.turn;
        now += 1000;
        if (t.type === 'examiner') {
          t.lines.forEach((l) => expect(rendered.get(l.id), l.id).toBe(l.text));
          s = reduce(s, { type: 'CONTINUE', now });
        } else if (t.type === 'prep') s = reduce(s, { type: 'READY', now });
        else if (t.type === 'waiting') s = reduce(s, { type: 'ANSWER_START', now, at: 1 });
        else if (t.type === 'answering') {
          // Short answers: "Why?" and the follow-ups are asked too.
          s = reduce(s, { type: 'ANSWER_STOP', now, endedBy: 'user', speechMs: 3000 });
        } else s = reduce(s, { type: 'TICK', now });
      }
      expect(s.stage).toBe('finished');
      const asked = s.answers.filter((a) => !a.parentQuestionId);
      expect(asked).toHaveLength({ full: 13, p1: 6, p2: 2, p3: 5 }[mode]);
    }
  });
});

describe('full test', () => {
  it('runs every stage in order and records every answer', async () => {
    const { d, log } = start('full');
    const stages: Stage[] = [st(d).stage];
    d.subscribe((s, p) => {
      if (s.stage !== p.stage) stages.push(s.stage);
    });

    // Part 1: 20 s answers until the examiner moves to Part 2.
    while (st(d).stage === 'intro' || st(d).stage === 'p1') await answer(d, 20 * S);
    // Part 2: prep runs out by itself, then a 90 s long turn, then the round-off.
    await untilTurn(d, ['answering'], 120 * S);
    expect(st(d).stage).toBe('p2speak');
    await tick(90 * S);
    d.dispatch({ type: 'ANSWER_STOP', endedBy: 'user' });
    await answer(d, 10 * S);
    // Part 3 until the end.
    while (st(d).stage !== 'finished') await answer(d, 30 * S);
    await tick(10);

    expect(stages).toEqual([
      'intro',
      'p1',
      'p2intro',
      'p2prep',
      'p2speak',
      'p2roundoff',
      'p3intro',
      'p3',
      'finished',
    ]);
    const s = st(d);
    expect(s.answers.every((a) => a.durationMs === 1234 && a.mimeType === 'audio/webm')).toBe(true);
    expect(s.answers.filter((a) => a.part === 'p2').map((a) => a.questionId)).toEqual([
      'card:p2-beautiful-city',
      s.plan.roundOff.id,
    ]);
    expect(s.answers.filter((a) => a.part === 'p1' && !a.parentQuestionId)).toHaveLength(6);
    expect(s.answers.filter((a) => a.part === 'p3' && !a.parentQuestionId)).toHaveLength(5);
    expect(log.filter((l) => l.startsWith('start')).length).toBe(s.answers.length);
    d.dispose();
  });
});

describe('Part 1', () => {
  it('starts with the greeting and the name question', () => {
    const s = createSession({
      sessionId: 'x',
      mode: 'p1',
      plan: plan(),
      autoStart: false,
      createdAt: 0,
    });
    expect(s.stage).toBe('intro');
    expect(s.turn).toMatchObject({
      type: 'examiner',
      lines: L(...SCRIPT.greeting, bank.part1Intro[0].text),
    });
  });

  it('cuts an answer at 45 s with "Thank you." (endedBy timeLimit)', async () => {
    const { d, spoken } = start('p1');
    await untilTurn(d, ['waiting']);
    d.dispatch({ type: 'ANSWER_START', at: Date.now() });
    await tick(TIMING.P1_ANSWER_LIMIT_MS - 200);
    expect(st(d).turn.type).toBe('answering');
    await tick(300);
    expect(st(d).answers[0]).toMatchObject({
      endedBy: 'timeLimit',
      autoStopped: true,
      questionId: 'p1-intro-name',
    });
    expect(st(d).turn).toMatchObject({
      type: 'examiner',
      lines: L(SCRIPT.thanks, bank.part1Intro[1].text),
    });
    await tick(SPEECH_MS);
    expect(spoken.slice(-2)).toEqual(T(SCRIPT.thanks, bank.part1Intro[1].text));
    d.dispose();
  });

  it('keeps the server session id, also after the test has finished', () => {
    const s = createSession({
      sessionId: 'x',
      mode: 'p1',
      plan: buildPlan(RANDOM_CARD, { rnd: () => 0 }),
      autoStart: false,
      createdAt: 0,
    });
    expect(s.serverSessionId).toBeNull();
    const r = reduce(s, { type: 'SERVER_SESSION', id: 'srv1' });
    expect(r.serverSessionId).toBe('srv1');
    expect(
      reduce({ ...r, stage: 'finished' }, { type: 'SERVER_SESSION', id: 'srv2' }).serverSessionId,
    ).toBe('srv2');
  });

  it('counts the limit from the end of the question, also with no answer at all', async () => {
    const { d } = start('p1');
    await untilTurn(d, ['waiting']);
    await tick(TIMING.P1_ANSWER_LIMIT_MS + 100);
    // Saved as "no answer": no audio, but the question stays in the record.
    expect(st(d).answers).toEqual([
      expect.objectContaining({
        questionId: 'p1-intro-name',
        noResponse: true,
        durationMs: 0,
        blobKey: '',
        endedBy: 'timeLimit',
      }),
    ]);
    expect(st(d).question?.id).toBe('p1-intro-from');
    d.dispose();
  });

  it('records endedBy "user" and "silence"', async () => {
    const { d } = start('p1');
    await answer(d, 5 * S);
    await untilTurn(d, ['waiting']);
    d.dispatch({ type: 'ANSWER_START', at: Date.now() });
    await tick(3 * S);
    d.stopAnswer('silence');
    await tick(10);
    expect(st(d).answers.map((a) => a.endedBy)).toEqual(['user', 'silence']);
    expect(st(d).answers[0].autoStopped).toBe(false);
    d.dispose();
  });

  it('takes new topics only before 4:30, then ends the part', async () => {
    // More topics than a real plan has: the time limit must still hold.
    const { d } = start('p1', { plan: { ...plan(), topics: bank.part1Topics } });
    const topicStarts: number[] = [];
    d.subscribe((s, p) => {
      if (s.block !== p.block && s.stage === 'p1') topicStarts.push(s.clock - s.partStartedAt);
    });
    while (st(d).stage !== 'finished') await answer(d, 25 * S);
    expect(topicStarts.length).toBeGreaterThanOrEqual(2);
    topicStarts.forEach((t) => expect(t).toBeLessThan(TIMING.P1_NEW_TOPIC_BEFORE_MS));
    // Ended with "That is the end of Part 1."
    expect(st(d).checkpoint.turn).toMatchObject({ lines: L(SCRIPT.endPart(1)) });
    d.dispose();
  });

  it('starts answering automatically when the setting is on', async () => {
    const { d, log } = start('p1', { autoStart: true });
    await untilTurn(d, ['answering', 'waiting']);
    expect(st(d).turn.type).toBe('answering');
    await tick(10);
    expect(log).toEqual(['start s1-a1']);
    d.dispose();
  });
});

describe('Repeat question', () => {
  it('works once per question and discards a started answer', async () => {
    const { d, log } = start('p1');
    await untilTurn(d, ['waiting']);
    d.dispatch({ type: 'ANSWER_START', at: Date.now() });
    await tick(2 * S);
    d.dispatch({ type: 'REPEAT' });
    expect(st(d).turn).toMatchObject({ type: 'examiner', lines: L(bank.part1Intro[0].text) });
    expect(st(d).repeatsUsed).toBe(1);
    await tick(10);
    expect(log).toEqual(['start s1-a1', 'stop s1-a1 keep=false']);

    await untilTurn(d, ['waiting']);
    const seq = st(d).turnSeq;
    d.dispatch({ type: 'REPEAT' }); // second time: ignored
    expect(st(d).turnSeq).toBe(seq);
    await answer(d, 1 * S);
    expect(st(d).answers[0]).toMatchObject({ repeatsUsed: 1, endedBy: 'user' });
    d.dispose();
  });

  it('is not available for the Part 2 round-off question', () => {
    let s = createSession({
      sessionId: 'x',
      mode: 'p2',
      plan: plan(),
      autoStart: false,
      createdAt: 0,
    });
    // Fast-forward through Part 2 with plain events.
    const e = (ev: Parameters<typeof reduce>[1]) => (s = reduce(s, ev));
    e({ type: 'CONTINUE', now: 1 }); // intro lines
    e({ type: 'READY', now: 2 });
    e({ type: 'CONTINUE', now: 3 }); // "Please start speaking now." → recording
    e({ type: 'ANSWER_STOP', now: 70_000, endedBy: 'user' });
    e({ type: 'CONTINUE', now: 70_001 }); // round-off asked
    expect(s.stage).toBe('p2roundoff');
    const before = s;
    e({ type: 'REPEAT', now: 70_002 });
    expect(s.turn).toEqual(before.turn);
  });
});

describe('Part 2', () => {
  it('prep 1:00 → recording starts by itself → hard stop at 2:00 → one round-off question', async () => {
    const { d, log } = start('p2');
    expect(st(d).stage).toBe('p2intro');
    await untilTurn(d, ['prep']);
    expect(st(d).stage).toBe('p2prep');
    await tick(TIMING.P2_PREP_MS - 500);
    expect(st(d).stage).toBe('p2prep');
    await tick(600);
    expect(st(d).stage).toBe('p2speak');
    await untilTurn(d, ['answering']); // after "Please start speaking now."
    await tick(10);
    expect(log).toEqual(['start s1-a1']);
    await tick(TIMING.P2_SPEAK_MS + 200);
    expect(st(d).answers[0]).toMatchObject({
      endedBy: 'timeLimit',
      questionId: 'card:p2-beautiful-city',
      part: 'p2',
    });
    expect(st(d).stage).toBe('p2roundoff');
    expect(st(d).turn).toMatchObject({ lines: L(SCRIPT.thanks, st(d).plan.roundOff.text) });
    await answer(d, 5 * S);
    await untilTurn(d, ['done']);
    expect(st(d).stage).toBe('finished');
    expect(st(d).answers).toHaveLength(2);
    d.dispose();
  });

  it('"I\'m ready" skips the rest of the preparation; notes are kept', async () => {
    const { d } = start('p2');
    await untilTurn(d, ['prep']);
    d.dispatch({ type: 'NOTES', notes: 'Samarkand' });
    await tick(10 * S);
    d.dispatch({ type: 'READY' });
    expect(st(d).stage).toBe('p2speak');
    expect(st(d).notes).toBe('Samarkand');
    d.dispose();
  });

  it('does not auto-stop the long turn on silence', async () => {
    const { d, fx } = start('p2');
    await untilTurn(d, ['prep']);
    d.dispatch({ type: 'READY' });
    await untilTurn(d, ['answering']);
    expect(fx.startRecording).toHaveBeenLastCalledWith('s1-a1', { autoStopOnSilence: false });
    d.dispose();
  });
});

describe('Part 3', () => {
  it('Part 3 alone uses the chosen card as context, without the long turn', () => {
    const s = createSession({
      sessionId: 'x',
      mode: 'p3',
      plan: plan('book-film'),
      autoStart: false,
      createdAt: 0,
    });
    expect(s.stage).toBe('p3intro');
    expect(s.turn).toMatchObject({ lines: L(SCRIPT.part3IntroOnly(s.plan.card)) });
  });

  it('cuts answers at 90 s and asks nothing new after 4:30', async () => {
    const { d } = start('p3');
    await answer(d, 5 * S);
    await untilTurn(d, ['waiting']);
    d.dispatch({ type: 'ANSWER_START', at: Date.now() });
    await tick(TIMING.P3_ANSWER_LIMIT_MS + 200);
    expect(st(d).answers[1].endedBy).toBe('timeLimit');

    const askedAt: number[] = [];
    d.subscribe((s, p) => {
      if (s.question && s.question !== p.question) askedAt.push(s.clock - s.partStartedAt);
    });
    while (st(d).stage !== 'finished') await answer(d, 80 * S);
    askedAt.forEach((t) => expect(t).toBeLessThan(TIMING.P3_NEW_QUESTION_BEFORE_MS));
    expect(st(d).checkpoint.turn).toMatchObject({ lines: L(SCRIPT.endPart(3)) });
    d.dispose();
  });
});

describe('pause, speed, voice failure, resume', () => {
  it('Pause freezes timers and speech; Resume continues', async () => {
    const { d, fx } = start('p1');
    await untilTurn(d, ['waiting']);
    const deadline = (st(d).turn as { deadline: number }).deadline;
    d.pause();
    expect(fx.cancelSpeech).toHaveBeenCalled();
    await tick(10 * 60 * S);
    expect(st(d).turn.type).toBe('waiting');
    d.dispatch({ type: 'ANSWER_START', at: 0 }); // ignored while paused
    expect(st(d).turn.type).toBe('waiting');
    d.resume();
    await tick(deadline - st(d).clock - 300);
    expect(st(d).turn.type).toBe('waiting');
    await tick(500);
    expect(st(d).turn.type).toBe('examiner');
    d.dispose();
  });

  it('re-speaks the interrupted line after Resume', async () => {
    const { d, spoken } = start('p1');
    await tick(500); // in the middle of "Good morning."
    d.pause();
    d.resume();
    expect(spoken).toEqual(T(SCRIPT.greeting[0], SCRIPT.greeting[0]));
    d.dispose();
  });

  it('speed multiplies the virtual clock', async () => {
    const { d } = start('p2', { speed: 10 });
    await untilTurn(d, ['prep']); // examiner lines are real-time
    await tick(TIMING.P2_PREP_MS / 10 + 200);
    expect(st(d).stage).toBe('p2speak');
    d.dispose();
  });

  it('falls back to text + Continue when speech fails', async () => {
    const { d } = start('p1', { speechFails: true });
    await tick(SPEECH_MS + 10);
    expect(st(d).turn).toMatchObject({ type: 'examiner', fallback: true, index: 0 });
    await tick(30 * S); // nothing happens on its own
    expect(st(d).turn.type).toBe('examiner');
    d.dispatch({ type: 'CONTINUE' });
    expect(st(d).turn.type).toBe('waiting');
    d.dispose();
  });

  it('rewinds to the start of the current question', async () => {
    const { d } = start('full');
    await answer(d, 5 * S);
    await untilTurn(d, ['waiting']);
    d.dispatch({ type: 'ANSWER_START', at: 0 });
    await tick(20 * S);
    const saved: EngineState = JSON.parse(JSON.stringify(st(d)));
    d.dispose();

    const r = rewind(saved);
    expect(r.question?.id).toBe('p1-intro-from');
    expect(r.turn).toMatchObject({ type: 'examiner', index: 0 });
    expect(r.clock).toBe(saved.checkpoint.clock);
    expect(r.clock).toBeLessThan(saved.clock);
    expect(r.answers).toHaveLength(1);

    const f = fakeEffects();
    const d2 = createDriver(r, { effects: f.fx, now: () => Date.now() });
    expect(f.spoken).toEqual([(r.turn as { lines: Line[] }).lines[0].text]);
    d2.dispose();
  });

  it('rewinds an interrupted long turn to "Please start speaking now."', async () => {
    const { d } = start('p2');
    await untilTurn(d, ['prep']);
    d.dispatch({ type: 'NOTES', notes: 'n' });
    d.dispatch({ type: 'READY' });
    await untilTurn(d, ['answering']);
    await tick(30 * S);
    const r = rewind(JSON.parse(JSON.stringify(st(d))));
    d.dispose();
    expect(r.stage).toBe('p2speak');
    expect(r.notes).toBe('n');
    expect(r.turn).toMatchObject({ type: 'examiner', lines: L(SCRIPT.part2Resume), then: 'speak' });
  });
});
