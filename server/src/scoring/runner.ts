// Runs scoring in the background once a test is finished and every answer has
// a final STT status. Safe to call at any time: it checks whether there is work.
import { createHash } from 'node:crypto';
import { Answer, type AnswerDoc } from '../models/Answer.js';
import { ScoreResult } from '../models/ScoreResult.js';
import { TestSession } from '../models/TestSession.js';
import { UsageLog } from '../models/UsageLog.js';
import type { LlmProvider, LlmUsage } from '../providers/llm/types.js';
import { scoreTest, type ScoreAnswer, type ScoreDeps } from './score.js';

/** A late upload or a retried transcription scores the test again, up to this many runs. */
export const MAX_RUNS = 5;
const RESUME_WITHIN_MS = 24 * 60 * 60 * 1000;

export interface ScorerOptions {
  llm: LlmProvider;
  model: string;
  fallbackModel: string;
  reasoning?: ScoreDeps['reasoning'];
  /** Feedback (calls B); default: the same model as the bands. */
  feedback?: { llm?: LlmProvider; model: string };
  log?: (msg: string) => void;
}

type KeyInput = { answerId: string; stt?: { status?: string | null } | null };

/** Changes when an answer is added or its transcription status changes. */
export function inputKey(answers: KeyInput[]): string {
  const list = answers.map((a) => `${a.answerId}:${a.stt?.status}`).sort();
  return createHash('sha1').update(list.join('|')).digest('hex');
}

/** In the order asked: the number at the end of answerId, else upload time. */
export function inTestOrder<T extends { answerId: string; createdAt: Date; part: string }>(
  list: T[],
): T[] {
  const seq = (a: T) => Number(/-a(\d+)$/.exec(a.answerId)?.[1] ?? 0);
  return [...list].sort(
    (a, b) =>
      a.part.localeCompare(b.part) ||
      seq(a) - seq(b) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

const toInput = (a: AnswerDoc): ScoreAnswer => ({
  answerId: a.answerId,
  part: a.part,
  questionId: a.questionId,
  questionText: a.questionText,
  endedBy: a.endedBy,
  noResponse: a.noResponse,
  status: a.stt?.status === 'done' ? 'done' : a.stt?.status === 'failed' ? 'failed' : 'empty',
  text: a.stt?.text ?? '',
  words: (a.stt?.words ?? []).map((w) => ({
    word: w.word ?? '',
    start: w.start ?? 0,
    end: w.end ?? 0,
  })),
  fillersReliable: a.stt?.fillersReliable ?? false,
  segments: (a.stt?.segments ?? []).map((s) => ({
    start: s.start ?? 0,
    end: s.end ?? 0,
    avgLogprob: s.avgLogprob,
  })),
});

const BLANK = {
  reason: '',
  minSpeechSec: null,
  overall: null,
  criteria: null,
  metrics: null,
  reviews: [],
  failedReviews: [],
  runs: [],
  model: '',
};

export function createScorer(opts: ScorerOptions) {
  const log = opts.log ?? ((m: string) => console.log(`[score] ${m}`));
  const running = new Map<string, Promise<void>>();

  async function run(sessionId: string, force: boolean): Promise<void> {
    const session = await TestSession.findById(sessionId);
    if (session?.status !== 'finished') return;
    const answers = await Answer.find({ sessionId: session._id });
    if (answers.some((a) => a.stt?.status === 'pending' || a.stt?.status === 'processing')) return;

    const key = inputKey(answers);
    const of = { sessionId: session._id };
    const prev = await ScoreResult.findOne(of).lean();
    if (prev && !force) {
      if (prev.inputKey === key && prev.status !== 'pending') return;
      if (prev.runCount >= MAX_RUNS) {
        // Keep the last result and accept it for the current answers.
        const set =
          prev.status === 'pending'
            ? { inputKey: key, status: 'failed' as const, error: 'run limit reached' }
            : { inputKey: key };
        await ScoreResult.updateOne(of, { $set: set });
        return;
      }
    }

    const startedAt = new Date();
    await ScoreResult.updateOne(
      of,
      {
        // Feedback from an earlier run would not match the current answers.
        $set: {
          status: 'pending',
          inputKey: key,
          error: '',
          startedAt,
          reviews: [],
          failedReviews: [],
        },
        $inc: { runCount: 1 },
      },
      { upsert: true },
    );
    // Deleted in the meantime: leave nothing behind.
    if (!(await TestSession.exists({ _id: session._id }))) {
      await ScoreResult.deleteOne(of);
      return;
    }

    let costUsd = 0;
    const logs: Promise<unknown>[] = [];
    const onUsage = (u: LlmUsage) => {
      costUsd += u.costUsd ?? 0;
      logs.push(
        UsageLog.create({
          sessionId: session._id,
          kind: 'llm',
          purpose: 'score',
          tokensIn: u.tokensIn,
          tokensOut: u.tokensOut,
          tokensCached: u.tokensCached,
          costUsd: u.costUsd ?? 0,
          costIsEstimate: u.costUsd === null,
          model: u.model,
          provider: u.provider,
        }).catch((e: Error) => log(`${sessionId}: usage not logged (${e.message})`)),
      );
    };

    const result = await scoreTest(
      inTestOrder(answers.map((a) => a.toObject() as AnswerDoc)).map(toInput),
      {
        llm: opts.llm,
        model: opts.model,
        fallbackModel: opts.fallbackModel,
        feedback: opts.feedback,
        reasoning: opts.reasoning,
        // Shown on Results while the bands are still on the way.
        onReviews: async (reviews, failedReviews) => {
          await ScoreResult.updateOne(
            { ...of, status: 'pending', inputKey: key },
            { $set: { reviews, failedReviews } },
          );
          const sec = ((Date.now() - startedAt.getTime()) / 1000).toFixed(1);
          log(`${sessionId}: feedback in ${sec} s`);
        },
        onUsage,
        log,
      },
      session.mode,
    ).catch((e: Error) => ({ status: 'failed' as const, error: e.message.slice(0, 300) }));
    await Promise.all(logs);
    await ScoreResult.updateOne(of, {
      $set: { ...BLANK, ...result, costUsd, finishedAt: new Date() },
    });
    const sec = ((Date.now() - startedAt.getTime()) / 1000).toFixed(1);
    log(`${sessionId}: ${result.status} in ${sec} s, $${costUsd.toFixed(5)}`);
  }

  /** `force` scores again even if nothing changed. Runs for one test never overlap. */
  function score(sessionId: string, { force = false } = {}): Promise<void> {
    const next: Promise<void> = (running.get(sessionId) ?? Promise.resolve())
      .then(() => run(sessionId, force))
      .catch((e: Error) => log(`${sessionId}: ${e.message}`))
      .finally(() => {
        if (running.get(sessionId) === next) running.delete(sessionId);
      });
    running.set(sessionId, next);
    return next;
  }

  return {
    score,
    isRunning: (sessionId: string) => running.has(sessionId),
    onIdle: async () => {
      while (running.size) await Promise.all(running.values());
    },
    /** After a restart: interrupted runs, and recent tests that were never scored. */
    async resume(): Promise<void> {
      const interrupted = await ScoreResult.find({ status: 'pending' }, { sessionId: 1 }).lean();
      const recent = await TestSession.find(
        { status: 'finished', finishedAt: { $gte: new Date(Date.now() - RESUME_WITHIN_MS) } },
        { _id: 1 },
      ).lean();
      const ids = [...interrupted.map((s) => s.sessionId), ...recent.map((s) => s._id)];
      new Set(ids.map(String)).forEach((id) => void score(id));
    },
  };
}

export type Scorer = ReturnType<typeof createScorer>;
