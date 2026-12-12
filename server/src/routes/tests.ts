import {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { TestSession } from '../models/TestSession.js';
import { Answer } from '../models/Answer.js';
import type { AudioStorage } from '../storage/audio.js';
import type { SttQueue } from '../stt/queue.js';
import type { FollowupDecider } from '../followup/decide.js';
import { ScoreResult } from '../models/ScoreResult.js';
import { inputKey, MAX_RUNS, type Scorer } from '../scoring/runner.js';
import { SpentTest } from '../models/SpentTest.js';
import { deleteSessions } from '../history/delete.js';
import { bandsOf, durationOf, previousFull } from '../history/summary.js';
import { HttpError, ownSession, requireUser, wrap, type UserRequest } from './http.js';
import { answerMeta, answerRef, createTestBody, finishBody, parse } from '../protect/schemas.js';
import { CAPACITY_MESSAGE, type Budget } from '../protect/budget.js';
import type { Limiters } from '../protect/limits.js';

export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
/** Accepted containers (codecs parameter ignored) → file extension. */
export const AUDIO_TYPES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
};
/** Sessions left "active" for this long count as abandoned. */
const ABANDON_AFTER_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The client gives up 3 s after the answer. */
export const TRANSCRIPT_WAIT_MS = 2_700;

export interface TestsRouterDeps {
  storage: AudioStorage;
  stt: SttQueue;
  scorer: Scorer;
  followups: FollowupDecider;
  maxTestsPerDay: number;
  unlimitedUserIds?: string[];
  /** POST /:id/rescore exists only in development. */
  allowRescore?: boolean;
  /** Mark new sessions as isDev (removed by `npm run db:purge-dev`). */
  markDev?: boolean;
  /** Real people who use a development server: their tests are never isDev. */
  keepUserIds?: string[];
  /** Daily money fuse: no new tests once it is spent. */
  budget?: Budget;
  limiters?: Partial<Limiters>;
}

/**
 * Who owns a test never changes, so it is remembered: uploads and follow-ups
 * happen while the candidate waits, and every trip to the database counts.
 */
const owners = new Map<string, string>();
const MAX_OWNERS = 5000;
function rememberOwner(s: { id: string; userId: string }) {
  if (owners.size >= MAX_OWNERS) owners.delete(owners.keys().next().value!);
  owners.set(s.id, s.userId);
}
export function forgetOwners(ids: string[]) {
  ids.forEach((id) => owners.delete(id));
}
async function ownSessionId(req: UserRequest): Promise<{ id: string; _id: Types.ObjectId }> {
  const id = String(req.params.id).toLowerCase();
  if (owners.get(id) !== req.userId) rememberOwner(await ownSession(req));
  return { id, _id: new Types.ObjectId(id) };
}

function publicAnswer(a: InstanceType<typeof Answer>) {
  return {
    answerId: a.answerId,
    part: a.part,
    questionId: a.questionId,
    questionText: a.questionText,
    parentQuestionId: a.parentQuestionId,
    mimeType: a.mimeType,
    durationMs: a.durationMs,
    endedBy: a.endedBy,
    repeatsUsed: a.repeatsUsed,
    noResponse: a.noResponse,
    /** The recording was removed after AUDIO_RETENTION_DAYS. */
    audioDeleted: !!a.audioDeletedAt,
    stt: {
      status: a.stt?.status,
      text: a.stt?.text,
      provider: a.stt?.provider,
      words: a.stt?.words,
      segments: a.stt?.segments,
      error: a.stt?.error,
      attempts: a.stt?.attempts,
    },
  };
}

const plural = (n: number) => `${n} test${n === 1 ? '' : 's'}`;

/** What Results needs. A result that does not cover the current answers is "pending". */
async function publicScore(
  session: InstanceType<typeof TestSession>,
  answers: InstanceType<typeof Answer>[],
) {
  if (session.status !== 'finished') return null;
  const r = await ScoreResult.findOne({ sessionId: session._id }).lean();
  if (!r || r.inputKey !== inputKey(answers)) return { status: 'pending' as const };
  if (r.status === 'pending') {
    // The feedback can be ready before the bands.
    return { status: 'pending' as const, reviews: r.reviews, failedReviews: r.failedReviews };
  }
  return {
    status: r.status,
    reason: r.reason,
    minSpeechSec: r.minSpeechSec,
    overall: bandsOf(r.criteria)?.overall ?? null,
    criteria: r.criteria,
    metrics: r.metrics,
    reviews: r.reviews,
    failedReviews: r.failedReviews,
    promptVersion: r.promptVersion,
  };
}

export function testsRouter({
  storage,
  stt,
  scorer,
  followups,
  maxTestsPerDay,
  unlimitedUserIds = [],
  allowRescore = false,
  markDev = false,
  keepUserIds = [],
  budget,
  limiters = {},
}: TestsRouterDeps): Router {
  const r = Router();
  r.use(requireUser);
  const pass: RequestHandler = (_req, _res, next) => next();
  const { createTest = pass, answers: answersLimit = pass, live = pass } = limiters;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_AUDIO_BYTES, files: 1, fields: 20 },
    fileFilter: (_req, file, cb) => {
      const base = file.mimetype.split(';')[0].trim().toLowerCase();
      if (AUDIO_TYPES[base]) cb(null, true);
      else cb(new HttpError(415, `Unsupported audio type "${base}". Use webm, ogg or mp4.`));
    },
  });

  // Create a session on "Start test" (idempotent on clientSessionId).
  r.post(
    '/',
    createTest,
    wrap(async (req, res) => {
      const b = parse(createTestBody, req.body);
      const { clientSessionId } = b;

      const existing = await TestSession.findOne({ clientSessionId });
      if (existing) {
        if (existing.userId !== req.userId) throw new HttpError(409, 'Session id already used.');
        res.json({ id: existing.id, status: existing.status });
        return;
      }

      if (budget && !(await budget.open())) {
        res.status(503).json({ error: CAPACITY_MESSAGE, code: 'capacity' });
        return;
      }

      const limit = unlimitedUserIds.includes(req.userId) ? Infinity : maxTestsPerDay;
      const ip = req.ip ?? '';
      const since = new Date(Date.now() - DAY_MS);
      // Deleted tests count too, or deleting would reset the limit.
      const startsOf = async (who: { userId: string } | { ip: string }) => {
        const q = { ...who, startedAt: { $gte: since } };
        const lists = await Promise.all([
          TestSession.find(q, { startedAt: 1 }).lean(),
          SpentTest.find(q, { startedAt: 1 }).lean(),
        ]);
        return lists.flat().map((x) => x.startedAt.getTime());
      };
      const [byUser, byIp] = await Promise.all([
        startsOf({ userId: req.userId }),
        ip ? startsOf({ ip }) : [],
      ]);
      if (byUser.length >= limit || byIp.length >= limit) {
        const oldest = Math.min(Date.now(), ...(byUser.length >= limit ? byUser : byIp));
        const retryAt = oldest + DAY_MS;
        const hours = Math.max(1, Math.ceil((retryAt - Date.now()) / 3_600_000));
        res.set('Retry-After', String(Math.ceil((retryAt - Date.now()) / 1000)));
        res.status(429).json({
          error: `You've used all ${plural(limit)} for today. You can start a new one in about ${hours} h.`,
          retryAt: new Date(retryAt).toISOString(),
        });
        return;
      }

      // Older sessions of this user that never finished are abandoned.
      await TestSession.updateMany(
        {
          userId: req.userId,
          status: 'active',
          startedAt: { $lt: new Date(Date.now() - ABANDON_AFTER_MS) },
        },
        { $set: { status: 'abandoned' } },
      );

      try {
        const s = await TestSession.create({
          clientSessionId,
          userId: req.userId,
          ip,
          mode: b.mode,
          practiceMode: b.practiceMode !== false,
          part2CardId: b.part2CardId ?? '',
          voice: b.voice ?? '',
          isDev: (markDev || b.devTest === true) && !keepUserIds.includes(req.userId),
        });
        rememberOwner({ id: s.id, userId: s.userId });
        res.status(201).json({ id: s.id, status: s.status });
      } catch (e) {
        // Two concurrent creates with the same clientSessionId.
        if ((e as { code?: number }).code !== 11000) throw e;
        const s = await TestSession.findOne({ clientSessionId });
        res.json({ id: s!.id, status: s!.status });
      }
    }),
  );

  // One answer: audio + metadata. Idempotent on answerId; STT runs in the background.
  r.post(
    '/:id/answers',
    answersLimit,
    (req, res, next) => upload.single('audio')(req, res, next),
    wrap(async (req, res) => {
      const session = await ownSessionId(req);
      let raw: unknown;
      try {
        raw = JSON.parse(String((req.body as { meta?: unknown } | undefined)?.meta ?? '{}'));
      } catch {
        throw new HttpError(400, 'meta must be JSON.');
      }
      const meta = parse(answerMeta, raw);
      const { answerId } = meta;
      const noResponse = meta.noResponse === true;
      const file = req.file;
      if (!noResponse && !file) throw new HttpError(400, 'audio file is required.');
      if (noResponse && file) throw new HttpError(400, 'A no-response answer has no audio.');

      let audioPath = '';
      let mimeType = '';
      if (file) {
        mimeType = file.mimetype;
        const ext = AUDIO_TYPES[file.mimetype.split(';')[0].trim().toLowerCase()];
        audioPath = await storage.save(session.id, answerId, ext, file.buffer);
      }

      let doc;
      try {
        doc = await Answer.create({
          answerId,
          sessionId: session._id,
          part: meta.part,
          questionId: meta.questionId,
          questionText: meta.questionText ?? '',
          parentQuestionId: meta.parentQuestionId ?? '',
          audioPath,
          mimeType,
          durationMs: meta.durationMs ?? 0,
          speechMs: meta.speechMs ?? null,
          endedBy: meta.endedBy ?? 'user',
          repeatsUsed: meta.repeatsUsed ?? 0,
          noResponse,
          stt: { status: noResponse ? 'empty' : 'pending' },
        });
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        // Sent twice (the unique index on answerId noticed): keep the first one.
        const first = await Answer.findOne({ answerId });
        if (!first?.sessionId.equals(session._id))
          throw new HttpError(409, 'answerId already used.');
        res.status(200).json({ answer: publicAnswer(first), duplicate: true });
        return;
      }
      if (file) void stt.enqueue(answerId, { answer: doc, audio: file.buffer });
      else void scorer.score(session.id); // may arrive after "finish"
      res.status(202).json({ answer: publicAnswer(doc) });
    }),
  );

  // Part 1: the transcript of "Do you work, or are you a student?" picks the next
  // topic. Called right after the answer, maybe before its audio has arrived.
  r.post(
    '/:id/transcript',
    live,
    wrap(async (req, res) => {
      const session = await ownSessionId(req);
      const { answerId } = parse(answerRef, req.body);
      const a = await stt.waitFor(answerId, TRANSCRIPT_WAIT_MS);
      if (a && a.sessionId !== session.id) throw new HttpError(404, 'Answer not found.');
      res.json(
        a
          ? { status: a.status, text: a.status === 'done' ? a.text : '' }
          : { status: 'timeout', text: '' },
      );
    }),
  );

  // Part 3, live: ask a follow-up or move on? Called right after an answer ends,
  // maybe before its audio has arrived. 503 = no decision in time, the client decides.
  r.post(
    '/:id/followup',
    live,
    wrap(async (req, res) => {
      const startedAt = Date.now();
      const session = await ownSessionId(req);
      const { answerId } = parse(answerRef, req.body);
      const decision = await followups.decide(session.id, answerId, startedAt);
      if (!decision) throw new HttpError(503, 'No decision in time.');
      res.json(decision);
    }),
  );

  // "Failed — retry" on Results.
  r.post(
    '/:id/answers/:answerId/retry',
    wrap(async (req, res) => {
      const session = await ownSession(req);
      const a = await Answer.findOne({
        answerId: String(req.params.answerId),
        sessionId: session._id,
      });
      if (!a) throw new HttpError(404, 'Answer not found.');
      if (a.stt?.status === 'failed') {
        await Answer.updateOne(
          { _id: a._id },
          { $set: { 'stt.status': 'pending', 'stt.error': '', 'stt.attempts': 0 } },
        );
        void stt.enqueue(a.answerId);
      }
      res.status(202).json({ ok: true });
    }),
  );

  r.post(
    '/:id/finish',
    wrap(async (req, res) => {
      const s = await ownSession(req);
      if (s.status !== 'finished') {
        s.status = 'finished';
        s.finishedAt = new Date();
        const { durationMs } = parse(finishBody, req.body);
        if (durationMs !== undefined) s.durationMs = Math.round(durationMs);
        await s.save();
      }
      void scorer.score(s.id);
      res.json({ id: s.id, status: s.status, finishedAt: s.finishedAt });
    }),
  );

  // "Try again" after a scoring failure. Does nothing for a test that has a result.
  r.post(
    '/:id/score',
    wrap(async (req, res) => {
      const s = await ownSession(req);
      await ScoreResult.updateOne(
        { sessionId: s._id, status: 'failed', runCount: { $lt: MAX_RUNS } },
        { $set: { status: 'pending' } },
      );
      void scorer.score(s.id);
      res.status(202).json({ ok: true });
    }),
  );

  if (allowRescore) {
    r.post(
      '/:id/rescore',
      wrap(async (req, res) => {
        const s = await ownSession(req);
        if (s.status !== 'finished') throw new HttpError(409, 'The test is not finished.');
        await scorer.score(s.id, { force: true });
        const score = await ScoreResult.findOne({ sessionId: s._id }, { _id: 0 }).lean();
        res.json({ score });
      }),
    );
  }

  r.get(
    '/:id',
    wrap(async (req, res) => {
      const s = await ownSession(req);
      const answers = await Answer.find({ sessionId: s._id }).sort({ createdAt: 1 });
      const score = await publicScore(s, answers);
      // Self-healing: a finished test without a result gets one when it is opened.
      if (score?.status === 'pending' && !scorer.isRunning(s.id)) void scorer.score(s.id);
      const compare = s.mode === 'full' && score?.status === 'done';
      res.json({
        score,
        // For a scored full test: the full test before it.
        previous: compare ? await previousFull(s) : null,
        session: {
          id: s.id,
          clientSessionId: s.clientSessionId,
          mode: s.mode,
          practiceMode: s.practiceMode,
          part2CardId: s.part2CardId,
          voice: s.voice,
          status: s.status,
          startedAt: s.startedAt,
          finishedAt: s.finishedAt,
          durationMs: durationOf(s),
        },
        answers: answers.map(publicAnswer),
      });
    }),
  );

  // The recording. Supports Range, so a player can seek.
  r.get(
    '/:id/answers/:answerId/audio',
    wrap(async (req, res) => {
      const session = await ownSession(req);
      const a = await Answer.findOne({
        answerId: String(req.params.answerId),
        sessionId: session._id,
      }).lean();
      if (!a || (!a.audioPath && !a.audioDeletedAt))
        throw new HttpError(404, 'Recording not found.');
      const audio = a.audioDeletedAt ? null : await storage.get(a.audioPath).catch(() => null);
      // Deleted after the retention period, or lost with the disk (a restart on Render Free).
      if (!audio) throw new HttpError(410, 'Recording no longer available.');

      const base = a.mimeType.split(';')[0].trim().toLowerCase();
      res.set({
        'Content-Type': AUDIO_TYPES[base] ? base : 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        // Somebody's voice: no copies in caches, so nothing is left after it is deleted.
        'Cache-Control': 'private, no-store',
      });
      const ranges = req.range(audio.length);
      if (ranges === -1) {
        res.status(416).set('Content-Range', `bytes */${audio.length}`).end();
        return;
      }
      // No range, several at once or a malformed header: the whole file is a valid reply.
      if (!Array.isArray(ranges) || ranges.type !== 'bytes' || ranges.length !== 1) {
        res.set('Content-Length', String(audio.length)).end(audio);
        return;
      }
      const { start, end } = ranges[0];
      res.status(206).set({
        'Content-Range': `bytes ${start}-${end}/${audio.length}`,
        'Content-Length': String(end - start + 1),
      });
      res.end(audio.subarray(start, end + 1));
    }),
  );

  r.delete(
    '/:id',
    wrap(async (req, res) => {
      const s = await ownSession(req);
      forgetOwners([s.id]);
      await deleteSessions([s._id], storage, { keepLimit: true });
      res.json({ ok: true });
    }),
  );

  // Upload errors (multer) as JSON.
  r.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res
        .status(tooBig ? 413 : 400)
        .json({ error: tooBig ? 'Recording is larger than 10 MB.' : err.message });
      return;
    }
    next(err);
  });

  return r;
}
