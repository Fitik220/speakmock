// Requests per IP. Generous for one person taking tests; tight where a request
// costs money (a new test, an upload = transcription, a live LLM decision).
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

const MIN = 60_000;

const limiter = (limit: number, windowMs: number, error: string): RequestHandler =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res, _next, opts) => {
      res.status(opts.statusCode).json({ error });
    },
  });

const SLOW_DOWN = 'Too many requests. Please wait a minute and try again.';

export interface Limiters {
  all: RequestHandler;
  createTest: RequestHandler;
  answers: RequestHandler;
  live: RequestHandler;
}

/** `scale` multiplies every limit (tests use a large one). */
export function createLimiters(scale = 1): Limiters {
  const n = (x: number) => Math.max(1, Math.round(x * scale));
  return {
    // A results page loads every recording: ~30 requests at once.
    all: limiter(n(600), 10 * MIN, SLOW_DOWN),
    createTest: limiter(n(20), 60 * MIN, 'Too many new tests from your network. Try again later.'),
    // A full exam has up to ~35 answers.
    answers: limiter(n(150), 15 * MIN, SLOW_DOWN),
    // Follow-up and transcript decisions: a few per test.
    live: limiter(n(60), 10 * MIN, SLOW_DOWN),
  };
}
