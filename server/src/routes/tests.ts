import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { isValidObjectId, Types } from 'mongoose';
import { TestSession } from '../models/TestSession.js';
import { Answer } from '../models/Answer.js';
import type { AudioStorage } from '../storage/audio.js';
import type { SttQueue } from '../stt/queue.js';
import type { FollowupDecider } from '../followup/decide.js';
import { ScoreResult } from '../models/ScoreResult.js';
import { overallBand } from '../scoring/rounding.js';
import { inputKey, MAX_RUNS, type Scorer } from '../scoring/runner.js';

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CLIENT_ID = /^[A-Za-z0-9_-]{6,80}$/;
const MODES = ['full', 'p1', 'p2', 'p3'];
const PARTS = ['p1', 'p2', 'p3'];
const ENDED_BY = ['user', 'silence', 'timeLimit'];

export interface TestsRouterDeps {
  storage: AudioStorage;
  stt: SttQueue;
  scorer: Scorer;
  followups: FollowupDecider;
  maxTestsPerDay: number;
  unlimitedUserIds?: string[];
  /** POST /:id/rescore exists only in development. */
  allowRescore?: boolean;
}

type UserRequest = Request & { userId: string };

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Anonymous user: a UUID the client keeps in localStorage. */
function requireUser(req: Request, res: Response, next: NextFunction) {
  const id = req.get('X-User-Id') ?? '';
  if (!UUID.test(id)) {
    res.status(400).json({ error: 'Missing or invalid X-User-Id header.' });
    return;
  }
  (req as UserRequest).userId = id.toLowerCase();
  next();
}

const wrap =
  (fn: (req: UserRequest, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req as UserRequest, res).catch(next);

async function ownSession(req: UserRequest) {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) throw new HttpError(404, 'Test not found.');
  const s = await TestSession.findById(id);
  if (!s || s.userId !== req.userId) throw new HttpError(404, 'Test not found.');
  return s;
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
  if (!r || r.status === 'pending' || r.inputKey !== inputKey(answers)) {
    return { status: 'pending' as const };
  }
  return {
    status: r.status,
    reason: r.reason,
    minSpeechSec: r.minSpeechSec,
    // From the criteria, so results scored before the rounding changed agree too.
    overall: r.criteria ? overallBand(Object.values(r.criteria).map((c) => c.band)) : r.overall,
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
}: TestsRouterDeps): Router {
  const r = Router();
  r.use(requireUser);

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
    wrap(async (req, res) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const clientSessionId = String(b.clientSessionId ?? '');
      if (!CLIENT_ID.test(clientSessionId)) throw new HttpError(400, 'Invalid clientSessionId.');
      if (!MODES.includes(String(b.mode))) throw new HttpError(400, 'Invalid mode.');

      const existing = await TestSession.findOne({ clientSessionId });
      if (existing) {
        if (existing.userId !== req.userId) throw new HttpError(409, 'Session id already used.');
        res.json({ id: existing.id, status: existing.status });
        return;
      }

      const limit = unlimitedUserIds.includes(req.userId) ? Infinity : maxTestsPerDay;
      const ip = req.ip ?? '';
      const since = new Date(Date.now() - DAY_MS);
      const [byUser, byIp] = await Promise.all([
        TestSession.countDocuments({ userId: req.userId, startedAt: { $gte: since } }),
        ip ? TestSession.countDocuments({ ip, startedAt: { $gte: since } }) : 0,
      ]);
      if (byUser >= limit || byIp >= limit) {
        const oldest = await TestSession.findOne(
          byUser >= limit
            ? { userId: req.userId, startedAt: { $gte: since } }
            : { ip, startedAt: { $gte: since } },
        ).sort({ startedAt: 1 });
        const retryAt = oldest ? oldest.startedAt.getTime() + DAY_MS : Date.now() + DAY_MS;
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
          mode: String(b.mode) as 'full' | 'p1' | 'p2' | 'p3',
          practiceMode: b.practiceMode !== false,
          part2CardId: String(b.part2CardId ?? '').slice(0, 80),
          voice: String(b.voice ?? '').slice(0, 40),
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
    (req, res, next) => upload.single('audio')(req, res, next),
    wrap(async (req, res) => {
      const session = await ownSessionId(req);
      let meta: Record<string, unknown>;
      try {
        meta = JSON.parse(String(req.body?.meta ?? '{}')) as Record<string, unknown>;
      } catch {
        throw new HttpError(400, 'meta must be JSON.');
      }
      const answerId = String(meta.answerId ?? '');
      if (!CLIENT_ID.test(answerId)) throw new HttpError(400, 'Invalid answerId.');
      if (!PARTS.includes(String(meta.part))) throw new HttpError(400, 'Invalid part.');
      if (!meta.questionId) throw new HttpError(400, 'questionId is required.');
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
          part: String(meta.part) as 'p1' | 'p2' | 'p3',
          questionId: String(meta.questionId).slice(0, 120),
          questionText: String(meta.questionText ?? '').slice(0, 500),
          parentQuestionId: String(meta.parentQuestionId ?? '').slice(0, 120),
          audioPath,
          mimeType,
          durationMs: Math.max(0, Number(meta.durationMs) || 0),
          speechMs: typeof meta.speechMs === 'number' && meta.speechMs >= 0 ? meta.speechMs : null,
          endedBy: (ENDED_BY.includes(String(meta.endedBy)) ? String(meta.endedBy) : 'user') as
            'user' | 'silence' | 'timeLimit',
          repeatsUsed: Math.max(0, Number(meta.repeatsUsed) || 0),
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

  // Part 3, live: ask a follow-up or move on? Called right after an answer ends,
  // maybe before its audio has arrived. 503 = no decision in time, the client decides.
  r.post(
    '/:id/followup',
    wrap(async (req, res) => {
      const startedAt = Date.now();
      const session = await ownSessionId(req);
      const answerId = String((req.body as { answerId?: unknown } | undefined)?.answerId ?? '');
      if (!CLIENT_ID.test(answerId)) throw new HttpError(400, 'Invalid answerId.');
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
      res.json({
        score,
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
        },
        answers: answers.map(publicAnswer),
      });
    }),
  );

  // Errors of this router (multer limits, validation) as JSON.
  r.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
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
