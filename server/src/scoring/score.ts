// Turns the transcripts of one finished test into bands and feedback.
// No database here: usage is reported through a callback.
import { z } from 'zod';
import type { LlmProvider, LlmRequest, LlmUsage } from '../providers/llm/types.js';
import {
  computeMetrics,
  isFiller,
  type AnswerInput,
  type PartId,
  type TestMetrics,
} from './metrics.js';
import {
  estimatePronunciation,
  type PronunciationResult,
  type SegmentInput,
} from './pronunciation.js';
import {
  CRITERIA_SYSTEM,
  PROMPT_VERSION,
  REVIEW_SYSTEM,
  criteriaUser,
  reviewUser,
  type PromptAnswer,
} from './prompt.js';
import { findQuote } from './quotes.js';
import { median, overallBand } from './rounding.js';
import { MISTAKE_TAGS, type MistakeTag } from './tags.js';

export type TestMode = 'full' | PartId;
/** Seconds of speech needed for a fair band. */
export const MIN_SPEECH_SEC: Record<TestMode, number> = { full: 90, p1: 40, p2: 45, p3: 60 };
export const MIN_ANSWERED_SHARE = 0.4;

export interface ScoreAnswer extends AnswerInput {
  questionText: string;
  segments: SegmentInput[];
}

// The model gives a fine score (one decimal): where the candidate sits inside
// a band. It is rounded to the whole band; a plain "band" is accepted too.
const criterionSchema = z
  .object({
    score: z.number().min(0).max(9).optional(),
    band: z.number().int().min(0).max(9).optional(),
    rationale: z.string().trim().min(1),
    evidence: z.array(z.string()),
  })
  .refine((c) => c.score !== undefined || c.band !== undefined, 'score is missing')
  .transform(({ score, band, ...rest }) => ({
    ...rest,
    band: score !== undefined ? Math.round(score) : band!,
  }));
const criteriaSchema = z.object({
  FC: criterionSchema,
  LR: criterionSchema,
  GRA: criterionSchema,
});
type Criteria = z.infer<typeof criteriaSchema>;
export type CriterionKey = keyof Criteria;
const CRITERIA: CriterionKey[] = ['FC', 'LR', 'GRA'];

const MISTAKE_TYPES = ['grammar', 'vocabulary', 'filler', 'pronunciation'] as const;
export const reviewSchema = z.object({
  answers: z.array(
    z.object({
      ref: z.string(),
      mistakes: z.array(
        z.object({
          quote: z.string(),
          type: z.enum(MISTAKE_TYPES),
          // A tag outside the list is not worth a second, paid reply.
          tag: z.enum(MISTAKE_TAGS).catch('other'),
          fix: z.string().nullish(),
          note: z.string().nullish(),
        }),
      ),
      upgrades: z
        .array(z.object({ quote: z.string(), better: z.string(), note: z.string().nullish() }))
        .nullish(),
      feedback: z.string().trim().min(1),
      better: z.string().trim().min(1),
    }),
  ),
});
type RawReview = z.infer<typeof reviewSchema>['answers'][number];
type RawMistake = RawReview['mistakes'][number];

export interface CriterionResult {
  band: number;
  rationale: string;
  evidence: string[];
}
export interface Mistake {
  /** Exact substring of the transcript. */
  quote: string;
  type: (typeof MISTAKE_TYPES)[number];
  /** Missing in results scored before Stage 7. */
  tag?: MistakeTag;
  fix: string;
  note: string;
}
/** Correct, but could be stronger. */
export interface Upgrade {
  /** Exact substring of the transcript. */
  quote: string;
  better: string;
  note: string;
}
export interface AnswerReview {
  answerId: string;
  mistakes: Mistake[];
  upgrades: Upgrade[];
  feedback: string;
  better: string;
}

export interface ScoredResult {
  status: 'done';
  overall: number;
  criteria: Record<CriterionKey, CriterionResult> & { PR: PronunciationResult };
  metrics: TestMetrics;
  reviews: AnswerReview[];
  /** Parts whose review failed: bands stand, feedback is missing. */
  failedReviews: PartId[];
  /** Bands of every run of call A (2 or 3) — how stable the model was. */
  runs: Record<CriterionKey, number>[];
  model: string;
  promptVersion: string;
}
export interface InsufficientResult {
  status: 'insufficient';
  reason: 'speech' | 'answers' | 'technical';
  minSpeechSec: number;
  metrics: TestMetrics;
  promptVersion: string;
}

export interface ScoreDeps {
  /** Call A (bands). */
  llm: LlmProvider;
  model: string;
  fallbackModel: string;
  /** Call A thinking: off, or how long. Default: on, the model's own length. */
  reasoning?: 'off' | 'on' | 'low' | 'medium' | 'high';
  /** Calls B (feedback per part): a faster model is enough. Default: the same as A. */
  feedback?: { llm?: LlmProvider; model: string };
  /** The feedback is ready (bands may still be on the way). */
  onReviews?: (reviews: AnswerReview[], failedReviews: PartId[]) => Promise<void> | void;
  onUsage: (u: LlmUsage) => void;
  log?: (msg: string) => void;
}

/** Why there is not enough speech to judge, or null. */
export function insufficiency(
  m: TestMetrics,
  minSpeechSec = MIN_SPEECH_SEC.full,
): InsufficientResult['reason'] | null {
  const s = m.summary;
  const enoughAnswers = s.answers > 0 && s.withText / s.answers >= MIN_ANSWERED_SHARE;
  if (enoughAnswers && m.total.speechSec >= minSpeechSec) return null;
  // Our failure, not the candidate's: some transcripts were lost.
  if (s.failed > 0) return 'technical';
  return enoughAnswers ? 'speech' : 'answers';
}

class InvalidReply extends Error {}

const parseJson = (text: string): unknown =>
  JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));

/**
 * One validated call. Invalid JSON → one repeat with the reason, without
 * reasoning (the usual cause is thinking until the token limit); a provider
 * failure, or a second invalid reply → the fallback model, once.
 */
async function ask<T>(
  deps: ScoreDeps,
  name: string,
  req: {
    system: string;
    user: string;
    maxTokens: number;
    reasoning: boolean;
    reasoningEffort?: LlmRequest['reasoningEffort'];
  },
  parse: (json: unknown) => T,
): Promise<{ value: T; model: string }> {
  const once = async (
    model: string,
    user: string,
    reasoning = req.reasoning,
  ): Promise<{ value: T; model: string }> => {
    const r = await deps.llm.complete({ ...req, user, model, reasoning });
    deps.onUsage(r.usage); // paid for even if the reply is useless
    try {
      return { value: parse(parseJson(r.text)), model };
    } catch (e) {
      throw new InvalidReply((e as Error).message.slice(0, 400));
    }
  };
  const note = (e: unknown) => deps.log?.(`${name}: ${(e as Error).message.slice(0, 200)}`);
  try {
    return await once(deps.model, req.user);
  } catch (e) {
    note(e);
    if (e instanceof InvalidReply) {
      try {
        return await once(
          deps.model,
          `${req.user}\n\n# Note\nYour previous reply was rejected: ${e.message}\nReturn only the JSON object in the required format.`,
          false,
        );
      } catch (e2) {
        note(e2);
      }
    }
    return once(deps.fallbackModel, req.user);
  }
}

async function rateCriteria(deps: ScoreDeps, answers: PromptAnswer[], metrics: TestMetrics) {
  const req = {
    system: CRITERIA_SYSTEM,
    user: criteriaUser(answers, metrics),
    // Flash thinks for 1–2 thousand tokens, Pro for 4–8 thousand; a runaway train of thought stops here.
    maxTokens: 14_000,
    reasoning: deps.reasoning !== 'off',
    reasoningEffort:
      deps.reasoning === 'low' || deps.reasoning === 'medium' || deps.reasoning === 'high'
        ? deps.reasoning
        : undefined,
  };
  const run = (n: number) => ask(deps, `criteria #${n}`, req, (j) => criteriaSchema.parse(j));

  const settled = await Promise.allSettled([run(1), run(2)]);
  const ok = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (!ok.length) throw (settled[0] as PromiseRejectedResult).reason;
  const disagree = (k: CriterionKey) =>
    ok.length === 2 && Math.abs(ok[0].value[k].band - ok[1].value[k].band) > 1;
  if (CRITERIA.some(disagree)) {
    const third = await run(3).catch(() => null);
    if (third) ok.push(third);
  }

  const runs = ok.map((r) => r.value);
  const texts = answers.filter((a) => !a.missing).map((a) => a.text);
  const exact = (quote: string): string[] => {
    for (const t of texts) {
      const q = findQuote(t, quote);
      if (q) return [q];
    }
    return [];
  };
  const result = (k: CriterionKey): CriterionResult => {
    const bands = runs.map((r) => r[k].band);
    // Two close runs: the lower one (a band must be fully met). Three: the median.
    const band = bands.length > 2 ? median(bands) : Math.min(...bands);
    const from = runs[bands.indexOf(band)][k];
    return {
      band,
      rationale: from.rationale,
      evidence: [...new Set(from.evidence.flatMap(exact))].slice(0, 3),
    };
  };
  return {
    criteria: { FC: result('FC'), LR: result('LR'), GRA: result('GRA') },
    runs: runs.map((r) => ({ FC: r.FC.band, LR: r.LR.band, GRA: r.GRA.band })),
    model: ok[0].model,
  };
}

const lettersOnly = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Complaints about the recogniser's text, not about speech. */
const WRITTEN = /spelling|punctuation|comma|semicolon|capital|apostrophe|hyphen/i;

/**
 * Keep only mistakes whose quote is in the answer, once per occurrence, and
 * which can be heard: a "fix" that changes only punctuation is not one.
 * Every um / uh is then added here: the model tends to list only some of them.
 */
export function cleanMistakes(text: string, mistakes: RawMistake[]): Mistake[] {
  const seen = new Map<string, number>();
  const kept = mistakes.flatMap((m): Mistake[] => {
    if (isFiller(m.quote)) return [];
    const key = m.quote.trim().toLowerCase();
    const nth = seen.get(key) ?? 0;
    const quote = findQuote(text, m.quote, nth);
    const fix = (m.fix ?? '').trim();
    if (!quote) return [];
    if (m.type !== 'filler') {
      if (lettersOnly(fix) === lettersOnly(quote) || WRITTEN.test(m.note ?? '')) return [];
    }
    seen.set(key, nth + 1);
    const tag = m.type === 'filler' ? 'filler-overuse' : m.tag;
    return [{ quote, type: m.type, tag, fix, note: (m.note ?? '').trim() }];
  });
  const fillers = (text.match(/\p{L}+/gu) ?? [])
    .filter(isFiller)
    .map((quote): Mistake => ({ quote, type: 'filler', tag: 'filler-overuse', fix: '', note: '' }));
  return [...kept, ...fillers];
}

const MAX_UPGRADES = 3;

/** Upgrades that quote the answer, really change it and do not touch a mistake. */
export function cleanUpgrades(
  text: string,
  upgrades: RawReview['upgrades'],
  mistakes: Mistake[],
): Upgrade[] {
  const wrong = mistakes.filter((m) => m.type !== 'filler').map((m) => m.quote);
  const seen = new Set<string>();
  return (upgrades ?? [])
    .flatMap((u): Upgrade[] => {
      const quote = findQuote(text, u.quote);
      const better = u.better.trim();
      if (!quote || !better || seen.has(quote)) return [];
      if (lettersOnly(better) === lettersOnly(quote) || WRITTEN.test(u.note ?? '')) return [];
      if (wrong.some((w) => findQuote(quote, w) || findQuote(w, quote))) return [];
      seen.add(quote);
      return [{ quote, better, note: (u.note ?? '').trim() }];
    })
    .slice(0, MAX_UPGRADES);
}

async function reviewPart(
  deps: ScoreDeps,
  part: PartId,
  answers: (PromptAnswer & { answerId: string })[],
): Promise<AnswerReview[]> {
  const { value } = await ask(
    deps,
    `review ${part}`,
    { system: REVIEW_SYSTEM, user: reviewUser(answers), maxTokens: 12_000, reasoning: false },
    (j) => {
      const r = reviewSchema.parse(j);
      const missing = answers.filter((a) => !r.answers.some((x) => x.ref === a.ref));
      if (missing.length)
        throw new Error(`missing answers: ${missing.map((a) => a.ref).join(', ')}`);
      return r;
    },
  );
  return answers.map((a) => {
    const r = value.answers.find((x) => x.ref === a.ref)!;
    const mistakes = cleanMistakes(a.text, r.mistakes);
    return {
      answerId: a.answerId,
      mistakes,
      upgrades: cleanUpgrades(a.text, r.upgrades, mistakes),
      feedback: r.feedback,
      better: r.better,
    };
  });
}

function missingReason(a: ScoreAnswer): PromptAnswer['missing'] {
  if (a.noResponse) return 'no answer';
  if (a.status === 'empty') return 'nothing audible';
  return a.status === 'failed' ? 'technical failure' : undefined;
}

/** Throws only if the criteria could not be rated at all. */
export async function scoreTest(
  input: ScoreAnswer[],
  deps: ScoreDeps,
  mode: TestMode = 'full',
): Promise<ScoredResult | InsufficientResult> {
  const metrics = computeMetrics(input);
  const minSpeechSec = MIN_SPEECH_SEC[mode];
  const reason = insufficiency(metrics, minSpeechSec);
  if (reason) {
    const promptVersion = PROMPT_VERSION;
    return { status: 'insufficient', reason, minSpeechSec, metrics, promptVersion };
  }

  const answers = input.map((a, i) => ({
    ref: `A${i + 1}`,
    answerId: a.answerId,
    part: a.part,
    question: a.questionText,
    longTurn: a.questionId.startsWith('card:'),
    followup: a.questionId.startsWith('followup:'),
    text: a.text,
    missing: missingReason(a),
  }));
  const ofPart = (p: PartId) => answers.filter((a) => a.part === p && !a.missing);
  const parts = (['p1', 'p2', 'p3'] as const).filter((p) => ofPart(p).length);

  const fb = deps.feedback;
  const feedbackDeps: ScoreDeps = fb ? { ...deps, llm: fb.llm ?? deps.llm, model: fb.model } : deps;
  const rating = rateCriteria(deps, answers, metrics);
  // Keep a failure of A from going unhandled while B is still running.
  rating.catch(() => {});
  const reviewed = await Promise.allSettled(
    parts.map((p) => reviewPart(feedbackDeps, p, ofPart(p))),
  );
  const reviews = reviewed.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  const failedReviews = parts.filter((_, i) => reviewed[i].status === 'rejected');
  await Promise.resolve(deps.onReviews?.(reviews, failedReviews)).catch((e: Error) =>
    deps.log?.(`feedback not saved early: ${e.message}`),
  );
  const { criteria, runs, model } = await rating;

  const reviewedIds = new Set(reviews.map((r) => r.answerId));
  const otherBands = CRITERIA.map((k) => criteria[k].band);
  const PR = estimatePronunciation({
    segments: input.filter((a) => a.status === 'done').flatMap((a) => a.segments),
    words: metrics.answers
      .filter((m) => reviewedIds.has(m.answerId))
      .reduce((n, m) => n + m.words, 0),
    unclearPlaces: reviews.flatMap((r) => r.mistakes).filter((m) => m.type === 'pronunciation')
      .length,
    otherBands,
  });

  return {
    status: 'done',
    overall: overallBand([...otherBands, PR.band]),
    criteria: { ...criteria, PR },
    metrics,
    reviews,
    failedReviews,
    runs,
    model,
    promptVersion: PROMPT_VERSION,
  };
}
