// Background speech-to-text: uploads return 202 at once, this queue does the
// work. Up to 3 attempts per answer, pauses between them, 429 → Retry-After.
import PQueue from 'p-queue';
import type { Types } from 'mongoose';
import { Answer, type SttStatus } from '../models/Answer.js';
import { UsageLog } from '../models/UsageLog.js';
import type { AudioStorage } from '../storage/audio.js';
import { SttError, type SttProvider, type SttResult } from '../providers/stt/types.js';
import { emptyReason } from './hallucinations.js';

export const MAX_ATTEMPTS = 3;
/** Less speech than this (measured by the client) is silence: Whisper is not asked. */
export const MIN_SPEECH_MS = 400;

export interface SttQueueOptions {
  provider: SttProvider;
  /** Tried once when the main provider is unavailable after every attempt. */
  fallback?: SttProvider;
  /** The answer reached a final status (done / empty / failed). */
  onSettled?: (sessionId: string) => void;
  storage: AudioStorage;
  pricePerSec: number;
  concurrency?: number;
  /** Pause before attempt n (1-based, n ≥ 2). Tests pass 0. */
  backoffMs?: (attempt: number) => number;
  /** Upper bound for a Retry-After wait. */
  maxRetryAfterMs?: number;
  log?: (msg: string) => void;
}

/** An answer that has just been uploaded and is still in memory. */
export interface FreshUpload {
  answer: InstanceType<typeof Answer>;
  audio: Buffer;
}

/** An answer with its final transcription status. */
export interface SettledAnswer {
  answerId: string;
  sessionId: string;
  part: string;
  questionId: string;
  questionText: string;
  status: SttStatus;
  text: string;
}

type AnswerFields = Omit<SettledAnswer, 'sessionId' | 'status' | 'text'> & {
  sessionId: Types.ObjectId;
};
const settled = (a: AnswerFields, status: SttStatus, text = ''): SettledAnswer => ({
  answerId: a.answerId,
  sessionId: String(a.sessionId),
  part: a.part,
  questionId: a.questionId,
  questionText: a.questionText,
  status,
  text,
});

const EXT_MIME: Record<string, string> = { webm: 'audio/webm', ogg: 'audio/ogg', mp4: 'audio/mp4' };

export function createSttQueue(opts: SttQueueOptions) {
  const queue = new PQueue({ concurrency: opts.concurrency ?? 3 });
  const backoff = opts.backoffMs ?? ((n: number) => 2000 * 2 ** (n - 2));
  const maxRetryAfter = opts.maxRetryAfterMs ?? 60_000;
  const log = opts.log ?? ((m: string) => console.log(`[stt] ${m}`));
  const queued = new Set<string>();
  const waiters = new Map<string, Set<(a: SettledAnswer) => void>>();
  const notify = (a: SettledAnswer) => waiters.get(a.answerId)?.forEach((fn) => fn(a));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function store(
    a: AnswerFields & { durationMs: number },
    r: SttResult,
    after?: Promise<unknown>,
  ): Promise<void> {
    const { answerId, sessionId } = a;
    const audioSec = r.durationSec || a.durationMs / 1000;
    const empty = emptyReason(r);
    // Before the database write: the live examiner is waiting for this.
    notify(settled(a, empty ? 'empty' : 'done', r.text));
    await after;
    await Answer.updateOne(
      { answerId },
      {
        $set: {
          'stt.status': empty ? 'empty' : 'done',
          'stt.text': r.text,
          'stt.provider': r.provider,
          'stt.fillersReliable': r.provider === 'groq',
          'stt.words': r.words,
          'stt.segments': r.segments,
          'stt.error': empty ? `filtered: ${empty}` : '',
        },
      },
    );
    await UsageLog.create({
      sessionId,
      kind: 'stt',
      audioSeconds: audioSec,
      costUsd: r.costUsd ?? audioSec * opts.pricePerSec,
      costIsEstimate: r.costUsd === null,
      model: r.model,
      provider: r.provider,
    }).catch((e: Error) => log(`${answerId}: usage not logged (${e.message})`)); // never re-transcribe for this
    log(`${answerId}: ${empty ? `empty (${empty})` : 'done'} via ${r.provider}`);
  }

  async function process(answerId: string, fresh?: FreshUpload): Promise<void> {
    const a = fresh?.answer ?? (await Answer.findOne({ answerId }));
    if (!a || a.noResponse || !a.audioPath) return;
    if (a.stt?.status === 'done' || a.stt?.status === 'empty') return;

    if (typeof a.speechMs === 'number' && a.speechMs < MIN_SPEECH_MS) {
      notify(settled(a, 'empty'));
      await Answer.updateOne(
        { answerId },
        { $set: { 'stt.status': 'empty', 'stt.error': 'filtered: silence' } },
      );
      log(`${answerId}: empty (${a.speechMs} ms of speech), not transcribed`);
      return;
    }

    // The disk is gone after a restart on Render Free: say so instead of a file path.
    const audio =
      fresh?.audio ??
      (await opts.storage.get(a.audioPath).catch(() => {
        throw new Error('recording no longer on the server (restart)');
      }));
    const ext = a.audioPath.split('.').pop() ?? 'webm';
    const mimeType = a.mimeType.split(';')[0] || EXT_MIME[ext] || 'audio/webm';

    const input = { audio, mimeType, filename: `${answerId}.${ext}` };

    let lastError = '';
    let unavailable = false;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      // Not awaited before transcribing, but always before the next write.
      const marked = Answer.updateOne(
        { answerId },
        { $set: { 'stt.status': 'processing' }, $inc: { 'stt.attempts': 1 } },
      ).exec();
      marked.catch(() => {}); // reported by the await below
      try {
        await store(a, await opts.provider.transcribe(input), marked);
        return;
      } catch (e) {
        await marked;
        const err = e instanceof SttError ? e : new SttError((e as Error).message, 0);
        lastError = err.message.slice(0, 300);
        log(`${answerId}: attempt ${attempt} failed (${err.status})`);
        // 404 = OpenRouter has no such provider online right now.
        unavailable = err.retryable || err.status === 404;
        if (!err.retryable || attempt === MAX_ATTEMPTS) break;
        const wait =
          err.status === 429 && err.retryAfterMs !== null
            ? Math.min(err.retryAfterMs, maxRetryAfter)
            : backoff(attempt + 1);
        await sleep(wait);
      }
    }
    if (unavailable && opts.fallback) {
      try {
        await store(a, await opts.fallback.transcribe(input));
        return;
      } catch (e) {
        lastError = `${lastError} | fallback: ${(e as Error).message}`.slice(0, 300);
        log(`${answerId}: fallback failed`);
      }
    }
    notify(settled(a, 'failed'));
    await Answer.updateOne(
      { answerId },
      { $set: { 'stt.status': 'failed', 'stt.error': lastError } },
    );
  }

  return {
    /** Queue an answer (no-op if it is already queued). `fresh` saves reading it back. */
    enqueue(answerId: string, fresh?: FreshUpload): Promise<void> {
      if (queued.has(answerId)) return Promise.resolve();
      queued.add(answerId);
      return queue
        .add(() => process(answerId, fresh))
        .catch((e: Error) => {
          log(`${answerId}: ${e.message}`);
          return Answer.updateOne(
            { answerId },
            { $set: { 'stt.status': 'failed', 'stt.error': e.message.slice(0, 300) } },
          ).then(() => undefined);
        })
        .finally(async () => {
          queued.delete(answerId);
          if (!opts.onSettled) return;
          const a = await Answer.findOne({ answerId }, { sessionId: 1 }).lean();
          if (a) opts.onSettled(String(a.sessionId));
        })
        .catch((e: Error) => log(`${answerId}: ${e.message}`));
    },
    /**
     * The answer once its transcript is final, or null after `ms`. The answer
     * may not be uploaded yet when this is called.
     */
    async waitFor(answerId: string, ms: number): Promise<SettledAnswer | null> {
      const list = waiters.get(answerId) ?? new Set();
      waiters.set(answerId, list);
      let resolve!: (a: SettledAnswer | null) => void;
      const result = new Promise<SettledAnswer | null>((r) => (resolve = r));
      list.add(resolve);
      const timer = setTimeout(() => resolve(null), ms);
      // It may have been settled before we started listening.
      Answer.findOne({ answerId })
        .lean()
        .then((a) => {
          const status = a?.stt?.status;
          if (a && (status === 'done' || status === 'empty' || status === 'failed'))
            resolve(settled(a, status, a.stt?.text));
        })
        .catch((e: Error) => log(`${answerId}: ${e.message}`));
      try {
        return await result;
      } finally {
        clearTimeout(timer);
        list.delete(resolve);
        if (!list.size) waiters.delete(answerId);
      }
    },
    /** After a restart: pick up answers that never finished. */
    async resume(): Promise<number> {
      const open = await Answer.find(
        { 'stt.status': { $in: ['pending', 'processing'] }, noResponse: false },
        { answerId: 1 },
      ).lean();
      open.forEach((a) => void this.enqueue(a.answerId));
      return open.length;
    },
    onIdle: () => queue.onIdle(),
  };
}

export type SttQueue = ReturnType<typeof createSttQueue>;
