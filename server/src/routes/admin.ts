// GET /api/admin/stats — for the owner, with the X-Admin-Token header.
// Without ADMIN_TOKEN in the environment the route does not exist.
import { timingSafeEqual } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { Answer } from '../models/Answer.js';
import { ScoreResult } from '../models/ScoreResult.js';
import { TestSession } from '../models/TestSession.js';
import { UsageLog } from '../models/UsageLog.js';
import { bandsOf } from '../history/summary.js';
import { wrap } from './http.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function period(since: Date) {
  const sessions = await TestSession.find(
    { startedAt: { $gte: since } },
    { status: 1, isDev: 1 },
  ).lean();
  const ids = sessions.map((s) => s._id);
  const [cost, scores, sttFailed] = await Promise.all([
    UsageLog.aggregate<{ _id: string; usd: number }>([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$kind', usd: { $sum: '$costUsd' } } },
    ]),
    ScoreResult.find({ sessionId: { $in: ids } }, { status: 1, criteria: 1, error: 1 }).lean(),
    Answer.countDocuments({ createdAt: { $gte: since }, 'stt.status': 'failed' }),
  ]);
  const bands = scores.flatMap((s) => (s.status === 'done' ? [bandsOf(s.criteria)!.overall] : []));
  const usd = (kind?: string) =>
    Math.round(cost.filter((c) => !kind || c._id === kind).reduce((n, c) => n + c.usd, 0) * 1e4) /
    1e4;
  return {
    tests: {
      started: sessions.length,
      finished: sessions.filter((s) => s.status === 'finished').length,
      dev: sessions.filter((s) => s.isDev).length,
    },
    costUsd: { total: usd(), stt: usd('stt'), llm: usd('llm') },
    averageBand: bands.length
      ? Math.round((bands.reduce((a, b) => a + b, 0) / bands.length) * 10) / 10
      : null,
    scored: bands.length,
    errors: {
      scoring: scores.filter((s) => s.status === 'failed').length,
      transcription: sttFailed,
    },
  };
}

export function adminRouter(token: string): Router {
  const r = Router();
  r.use((req: Request, res: Response, next: NextFunction) => {
    if (!token || !sameToken(req.get('X-Admin-Token') ?? '', token)) {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    next();
  });
  r.get(
    '/stats',
    wrap(async (req, res) => {
      const now = Date.now();
      const [day, week] = await Promise.all([
        period(new Date(now - DAY_MS)),
        period(new Date(now - 7 * DAY_MS)),
      ]);
      // yourIp: the address the rate limits see; a proxy's address means TRUST_PROXY is too low.
      // proxyChain: X-Forwarded-For as it arrives, to count the hops for TRUST_PROXY.
      res.json({
        generatedAt: new Date(now),
        yourIp: req.ip,
        proxyChain: req.ips.length ? req.ips : (req.get('X-Forwarded-For') ?? ''),
        forwardedFor: req.get('X-Forwarded-For') ?? '',
        day,
        week,
      });
    }),
  );
  return r;
}
