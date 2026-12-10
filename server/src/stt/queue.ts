// Background speech-to-text: uploads return 202 at once, this queue does the
// work. Up to 3 attempts per answer, pauses between them, 429 → Retry-After.
import PQueue from 'p-queue';
import type { Types } from 'mongoose';
import { Answer } from '../models/Answer.js';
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

const EXT_MIME: Record<string, string> = { webm: 'audio/webm', ogg: 'audio/ogg', mp4: 'audio/mp4' };

export function createSttQueue(opts: SttQueueOptions) {
  const queue = new PQueue({ concurrency: opts.concurrency ?? 3 });
  const backoff = opts.backoffMs ?? ((n: number) => 2000 * 2 ** (n - 2));
  const maxRetryAfter = opts.maxRetryAfterMs ?? 60_000;
  const log = opts.log ?? ((m: string) => console.log(`[stt] ${m}`));
  const queued = new Set<string>();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function store(
    answerId: string,
    sessionId: Types.ObjectId,
    recordedSec: number,
    r: SttResult,
  ): Promise<void> {
    const audioSec = r.durationSec || recordedSec;
    const empty = emptyReason(r);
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

  async function process(answerId: string): Promise<void> {
    const a = await Answer.findOne({ answerId });
    if (!a || a.noResponse || !a.audioPath) return;
    if (a.stt?.status === 'done' || a.stt?.status === 'empty') return;

    if (typeof a.speechMs === 'number' && a.speechMs < MIN_SPEECH_MS) {
      await Answer.updateOne(
        { answerId },
        { $set: { 'stt.status': 'empty', 'stt.error': 'filtered: silence' } },
      );
      log(`${answerId}: empty (${a.speechMs} ms of speech), not transcribed`);
      return;
    }

    const audio = await opts.storage.get(a.audioPath);
    const ext = a.audioPath.split('.').pop() ?? 'webm';
    const mimeType = a.mimeType.split(';')[0] || EXT_MIME[ext] || 'audio/webm';

    const input = { audio, mimeType, filename: `${answerId}.${ext}` };
    const sessionId = a.sessionId;
    const fallbackSec = a.durationMs / 1000;

    let lastError = '';
    let unavailable = false;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await Answer.updateOne(
        { answerId },
        { $set: { 'stt.status': 'processing' }, $inc: { 'stt.attempts': 1 } },
      );
      try {
        await store(answerId, sessionId, fallbackSec, await opts.provider.transcribe(input));
        return;
      } catch (e) {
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
        await store(answerId, sessionId, fallbackSec, await opts.fallback.transcribe(input));
        return;
      } catch (e) {
        lastError = `${lastError} | fallback: ${(e as Error).message}`.slice(0, 300);
        log(`${answerId}: fallback failed`);
      }
    }
    await Answer.updateOne(
      { answerId },
      { $set: { 'stt.status': 'failed', 'stt.error': lastError } },
    );
  }

  return {
    /** Queue an answer (no-op if it is already queued). */
    enqueue(answerId: string): Promise<void> {
      if (queued.has(answerId)) return Promise.resolve();
      queued.add(answerId);
      return queue
        .add(() => process(answerId))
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
