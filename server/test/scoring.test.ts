import { describe, expect, it, vi } from 'vitest';
import { LlmError, type LlmRequest } from '../src/providers/llm/types.js';
import {
  reviewSchema,
  cleanMistakes,
  cleanUpgrades,
  MIN_SPEECH_SEC,
  scoreTest,
  type ScoreAnswer,
  type TestMode,
} from '../src/scoring/score.js';
import {
  computeMetrics,
  disfluencies,
  isFiller,
  type AnswerInput,
} from '../src/scoring/metrics.js';
import { clampToMean, estimatePronunciation } from '../src/scoring/pronunciation.js';
import { findQuote } from '../src/scoring/quotes.js';
import { median, overallBand } from '../src/scoring/rounding.js';

/** "I(0.3) like… " → words 0.3 s long, 0.1 s apart; "[2.5]" inserts extra silence. */
function speak(script: string) {
  let t = 0;
  const words: { word: string; start: number; end: number }[] = [];
  for (const tok of script.split(' ')) {
    const pause = /^\[([\d.]+)\]$/.exec(tok);
    if (pause) {
      t += Number(pause[1]) - 0.1;
      continue;
    }
    words.push({ word: tok, start: t, end: t + 0.3 });
    t += 0.4;
  }
  return words;
}
let n = 0;
const answer = (script: string, over: Partial<AnswerInput> = {}): AnswerInput => {
  const words = speak(script);
  return {
    answerId: `a${n++}`,
    part: 'p1',
    questionId: 'q',
    endedBy: 'user',
    noResponse: false,
    status: 'done',
    text: words.map((w) => w.word).join(' '),
    words,
    fillersReliable: true,
    ...over,
  };
};

describe('rounding', () => {
  it('rounds the mean to 0.5, quarters up', () => {
    expect(overallBand([6, 6, 6, 7])).toBe(6.5); // 6.25
    expect(overallBand([6, 6, 7, 7])).toBe(6.5); // 6.5
    expect(overallBand([6, 7, 7, 7])).toBe(7); // 6.75
    expect(overallBand([5, 6, 6, 6])).toBe(6); // 5.75
    expect(overallBand([7, 7, 7, 7])).toBe(7);
  });
  it('takes the median of three', () => expect(median([7, 4, 6])).toBe(6));
});

describe('metrics', () => {
  it('recognises fillers but not real words', () => {
    for (const w of ['Um,', 'uh', 'Uhm…', 'er', 'erm', 'Hmm.', 'eh', 'mm'])
      expect(isFiller(w)).toBe(true);
    for (const w of ['her', 'am', 'error', 'a', 'I', 'hum', 'me', 'ham'])
      expect(isFiller(w)).toBe(false);
  });

  it('counts words per minute without fillers, pauses included', () => {
    // 6 words + 1 filler: 7 tokens → span 2.7 s
    const m = computeMetrics([answer('Um, I live in a small town.')]).total;
    expect(m.words).toBe(6);
    expect(m.spanSec).toBe(2.7);
    expect(m.wpm).toBe(Math.round(6 / (2.7 / 60)));
  });

  it('separates long pauses from pauses inside a sentence', () => {
    const m = computeMetrics([answer('I like [1.5] it. [2.5] The [3] sea is nice.')]).total;
    expect(m.longPauses).toBe(2); // 2.5 after the full stop, 3 mid-sentence
    expect(m.midPauses).toBe(2); // 1.5 and 3
    expect(m.speechSec).toBeCloseTo(m.spanSec - 7, 1);
  });

  it('finds pauses hidden in a stretched word (real Groq timings)', () => {
    const words = [
      { word: 'is,', start: 0, end: 0.3 },
      { word: 'uh,', start: 0.5, end: 0.9 },
      { word: 'famous', start: 0.9, end: 3.6 },
      { word: 'food.', start: 3.7, end: 4.9 }, // just slow: no pause
    ];
    const m = computeMetrics([answer('', { words, text: 'is, uh, famous food.' })]).total;
    expect(m).toMatchObject({ longPauses: 1, midPauses: 1, spanSec: 4.9 });
    expect(m.speechSec).toBeCloseTo(2.7, 1);
  });

  it('finds repetitions and self-corrections, not emphasis or "I think I"', () => {
    const d = (s: string) => disfluencies(s.split(' '));
    expect(d('I- I think')).toEqual({ repetitions: 1, selfCorrections: 0 });
    expect(d('I, uh, I think')).toEqual({ repetitions: 1, selfCorrections: 0 });
    expect(d('in the in the morning')).toEqual({ repetitions: 1, selfCorrections: 0 });
    expect(d('he go he goes home')).toEqual({ repetitions: 0, selfCorrections: 1 });
    expect(d('we wen- walked')).toEqual({ repetitions: 0, selfCorrections: 1 });
    expect(d('it was very very nice, I think I like it. It is good')).toEqual({
      repetitions: 0,
      selfCorrections: 0,
    });
  });

  it('counts fillers only where the transcript keeps them', () => {
    const m = computeMetrics([
      answer('um yes I um like this one'),
      answer('um no I do not', { fillersReliable: false }),
    ]);
    expect(m.total.fillers).toBe(2);
    expect(m.total.fillersPer100).toBe(40); // 2 per 5 reliable words
    expect(m.summary.fillersReliableAnswers).toBe(1);
    expect(m.summary.withText).toBe(2);
    expect(
      computeMetrics([answer('yes', { fillersReliable: false })]).total.fillersPer100,
    ).toBeNull();
  });

  it('summarises parts, missing answers, endings and a short Part 2', () => {
    const m = computeMetrics([
      answer('one two three'),
      answer('one two three four five', { endedBy: 'timeLimit' }),
      answer('', { noResponse: true, status: 'empty', words: [], text: '' }),
      answer('', { status: 'empty', words: [], text: '', endedBy: 'silence' }),
      answer('a long [61] turn', { part: 'p2', questionId: 'card:x' }),
    ]);
    expect(m.parts.map((p) => [p.part, p.answers, p.avgAnswerWords])).toEqual([
      ['p1', 2, 4],
      ['p2', 1, 3],
    ]);
    expect(m.summary).toMatchObject({
      answers: 5,
      withText: 3,
      noResponse: 1,
      empty: 1,
      endedBy: { user: 2, silence: 1, timeLimit: 1 },
      part2Monologue: { short: false },
    });
    const short = computeMetrics([answer('a b', { part: 'p2', questionId: 'card:x' })]);
    expect(short.summary.part2Monologue?.short).toBe(true);
  });

  it('survives an empty test', () => {
    expect(computeMetrics([]).total).toMatchObject({ speechSec: 0, wpm: null });
  });
});

describe('quotes', () => {
  const text = 'This is fine. People is friendly, and I don’t like “big” roads, um, and um…';
  it('returns the exact substring despite case, quotes and end punctuation', () => {
    expect(findQuote(text, 'people is friendly')).toBe('People is friendly');
    expect(findQuote(text, '"I don\'t like"')).toBe('I don’t like');
    expect(findQuote(text, 'People is friendly.')).toBe('People is friendly');
  });
  it('matches whole words only', () => {
    expect(findQuote('This was', 'is')).toBeNull();
    expect(findQuote('This is', 'is')).toBe('is');
  });
  it('rejects invented or empty quotes and counts occurrences', () => {
    expect(findQuote(text, 'people are friendly')).toBeNull();
    expect(findQuote(text, '…')).toBeNull();
    expect(findQuote(text, 'um', 1)).toBe('um');
    expect(findQuote(text, 'um', 2)).toBeNull();
  });
});

describe('pronunciation', () => {
  const seg = (avgLogprob: number) => ({ start: 0, end: 10, avgLogprob });
  it('gives whole bands within ±1 of the mean', () => {
    expect(clampToMean(8, 5.33)).toBe(6);
    expect(clampToMean(3, 6.67)).toBe(6);
    expect(clampToMean(9, 6)).toBe(7);
  });
  it('falls with unsure segments and unclear places', () => {
    const est = (lp: number, unclearPlaces: number) =>
      estimatePronunciation({
        segments: [seg(lp)],
        words: 100,
        unclearPlaces,
        otherBands: [6, 6, 6],
      });
    expect(est(-0.25, 0).band).toBe(7);
    expect(est(-0.4, 0).band).toBe(6);
    expect(est(-0.4, 2).band).toBe(5);
    expect(est(-0.9, 5)).toMatchObject({ band: 5, estimated: true, signals: { unsureShare: 1 } });
  });
  it('falls back to the other criteria without logprobs', () => {
    expect(
      estimatePronunciation({ segments: [], words: 50, unclearPlaces: 0, otherBands: [6, 6, 7] })
        .band,
    ).toBe(6);
  });
});

describe('scoreTest', () => {
  const sentence = 'People is very friendly in my small town near the sea and I like it.';
  const input = (
    part: 'p1' | 'p2' | 'p3' = 'p1',
    over: Partial<ScoreAnswer> = {},
  ): ScoreAnswer => ({
    ...answer(Array(20).fill(sentence).join(' '), { part }), // 300 words, 120 s
    questionText: 'Q?',
    segments: [{ start: 0, end: 100, avgLogprob: -0.4 }],
    ...over,
  });
  const usage = {
    model: 'm',
    provider: 'p',
    tokensIn: 1,
    tokensOut: 1,
    tokensCached: 0,
    costUsd: 0.01,
  };
  const criteria = (FC: number, LR = 6, GRA = 6) => {
    const c = (band: number) => ({
      band,
      rationale: `You got ${band}.`,
      evidence: ['people is very friendly', 'never said this'],
    });
    return JSON.stringify({ FC: c(FC), LR: c(LR), GRA: c(GRA) });
  };
  const review = (req: LlmRequest) =>
    JSON.stringify({
      answers: [...req.user.matchAll(/^\[(A\d+)\]/gm)].map((m) => ({
        ref: m[1],
        mistakes: [
          { quote: 'People is', type: 'grammar', fix: 'People are', note: 'agreement' },
          { quote: 'invented', type: 'grammar', fix: 'x', note: '' },
        ],
        feedback: 'f',
        better: 'b',
      })),
    });
  function run(answers: ScoreAnswer[], a: string[], b: (r: LlmRequest) => string = review) {
    const queue = [...a];
    const complete = vi.fn(async (req: LlmRequest) => {
      const text = req.system.includes('certified') ? queue.shift()! : b(req);
      if (text === 'ERR') throw new LlmError('down', 503);
      return { text, usage };
    });
    const onUsage = vi.fn();
    const out = scoreTest(answers, {
      llm: { complete },
      model: 'main',
      fallbackModel: 'backup',
      onUsage,
    });
    return { out, complete, onUsage };
  }

  it('runs criteria twice, reviews each part, drops invented quotes', async () => {
    const { out, complete, onUsage } = run(
      [input('p1'), input('p2'), input('p3')],
      [criteria(6), criteria(7)],
    );
    const r = await out;
    if (r.status !== 'done') throw new Error(r.status);
    expect(complete).toHaveBeenCalledTimes(5);
    expect(onUsage).toHaveBeenCalledTimes(5);
    expect(r.criteria.FC).toEqual({
      band: 6,
      rationale: 'You got 6.',
      evidence: ['People is very friendly'],
    });
    expect(r.reviews).toHaveLength(3);
    expect(r.reviews[0].mistakes.map((m) => m.quote)).toEqual(['People is']);
    expect(r.overall).toBe(6);
  });

  it('takes the median of three when two runs differ by more than one band', async () => {
    const r = await run([input()], [criteria(4), criteria(7), criteria(6)]).out;
    expect(r).toMatchObject({ criteria: { FC: { band: 6, rationale: 'You got 6.' } } });
    expect(r).toHaveProperty('runs.length', 3);
  });

  it('repeats once on invalid JSON, then uses the fallback model', async () => {
    const bad = JSON.stringify({ FC: { band: 6.5 } });
    const t = run([input()], ['not json', criteria(6), criteria(6)]);
    expect((await t.out).status).toBe('done');
    const f = run([input()], ['x', 'x', bad, bad, criteria(5), criteria(5)]);
    expect((await f.out).status).toBe('done');
    expect(f.complete.mock.calls.filter(([r]) => r.model === 'backup')).toHaveLength(2);
  });

  it('goes straight to the fallback model when the provider fails', async () => {
    const t = run([input()], ['ERR', 'ERR', criteria(5), criteria(5)]);
    expect((await t.out).status).toBe('done');
    expect(t.complete.mock.calls.filter(([r]) => r.model === 'backup')).toHaveLength(2);
  });

  it('keeps the bands if a review fails, throws if the criteria fail', async () => {
    const r = await run([input()], [criteria(6), criteria(6)], () => 'ERR').out;
    expect(r).toMatchObject({ status: 'done', reviews: [], failedReviews: ['p1'] });
    await expect(run([input()], ['ERR', 'ERR', 'ERR', 'ERR']).out).rejects.toThrow('down');
  });

  it('needs 90 s of speech and text in 40% of the answers', async () => {
    const short = { ...answer('too short to judge'), questionText: '', segments: [] };
    const none = input('p1', { noResponse: true, status: 'empty', text: '', words: [] });
    const lost = input('p1', { status: 'failed', text: '', words: [] });
    expect(await run([short], []).out).toMatchObject({ status: 'insufficient', reason: 'speech' });
    expect(await run([input(), none, none], []).out).toMatchObject({ reason: 'answers' });
    expect(await run([input(), lost, lost], []).out).toMatchObject({ reason: 'technical' });
    expect(await run([], []).out).toMatchObject({ status: 'insufficient' });
  });

  it('drops complaints about spelling and punctuation', () => {
    const g = (quote: string, fix: string, note = '') => ({
      quote,
      type: 'grammar' as const,
      fix,
      note,
    });
    const text = 'They care less, they approach it differently. I realized he go.';
    const kept = cleanMistakes(text, [
      g('care less, they', 'care less; they'),
      g('I realized', 'I realised', 'British spelling preferred'),
      g('he go', 'he goes', 'agreement'),
    ]);
    expect(kept.map((m) => m.quote)).toEqual(['he go']);
  });

  it('tags every mistake from the fixed list', () => {
    const m = { type: 'grammar', fix: 'f', note: '' };
    const parsed = reviewSchema.parse({
      answers: [
        {
          ref: 'A1',
          mistakes: [
            { ...m, quote: 'he go', tag: 'subject-verb' },
            { ...m, quote: 'in Monday', tag: 'made-up' },
            { ...m, quote: 'two friend' },
          ],
          feedback: 'f',
          better: 'b',
        },
      ],
    });
    const kept = cleanMistakes('Um, he go in Monday with two friend.', parsed.answers[0].mistakes);
    expect(Object.fromEntries(kept.map((x) => [x.quote, x.tag]))).toEqual({
      'he go': 'subject-verb',
      'in Monday': 'other',
      'two friend': 'other',
      Um: 'filler-overuse',
    });
  });

  it('marks every um / uh itself', () => {
    const llm = { quote: 'Um', type: 'filler' as const, fix: '', note: 'x' };
    expect(cleanMistakes('Um, yes... uh, um.', [llm]).map((m) => m.quote)).toEqual([
      'Um',
      'uh',
      'um',
    ]);
  });

  it('needs less speech in the single-part modes', async () => {
    const sec = (n: number) => [
      input('p2', {
        words: Array.from({ length: n }, (_, i) => ({ word: 'word', start: i, end: i + 1 })),
      }),
    ];
    const status = async (n: number, mode: TestMode) =>
      scoreTest(
        sec(n),
        {
          llm: {
            complete: async (r) => ({
              text: r.system.includes('certified') ? criteria(6) : review(r),
              usage,
            }),
          },
          model: 'main',
          fallbackModel: 'backup',
          onUsage: () => {},
        },
        mode,
      );
    for (const [mode, need] of Object.entries(MIN_SPEECH_SEC) as [TestMode, number][]) {
      expect(await status(need - 1, mode)).toMatchObject({ reason: 'speech', minSpeechSec: need });
      expect(await status(need, mode)).toMatchObject({ status: 'done' });
    }
    expect(MIN_SPEECH_SEC).toEqual({ full: 90, p1: 40, p2: 45, p3: 60 });
  });

  it('keeps upgrades apart from mistakes', () => {
    const text = 'The food is very good and he go there. I bump into friends.';
    const wrong = [{ quote: 'he go', type: 'grammar' as const, fix: 'he goes', note: '' }];
    const u = (quote: string, better: string, note = '') => ({ quote, better, note });
    const kept = cleanUpgrades(
      text,
      [
        u('the food is very good', 'the food is out of this world'),
        u('he go there', 'he frequents it'), // a mistake, not an upgrade
        u('never said', 'x'),
        u('I bump into friends', 'I bump into friends!'),
        u('friends', 'friends', 'comma'),
      ],
      wrong,
    );
    expect(kept.map((x) => x.quote)).toEqual(['The food is very good']);
    expect(cleanUpgrades(text, null, [])).toEqual([]);
  });

  it('matches repeated quotes to separate places', () => {
    const um = { quote: 'um', type: 'filler' as const, fix: '', note: '' };
    const no = { ...um, quote: 'no', type: 'vocabulary' as const, fix: 'not' };
    expect(cleanMistakes('no, yes, no', [no, no, no])).toHaveLength(2);
  });
});
