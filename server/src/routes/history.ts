// The user's past tests, and what they have already been asked.
import { Router } from 'express';
import { ISSUE_TESTS, recurringIssues } from '../history/issues.js';
import { bandsOf, durationOf } from '../history/summary.js';
import { part1TopicOf } from '../history/topics.js';
import { Answer } from '../models/Answer.js';
import { ScoreResult } from '../models/ScoreResult.js';
import { TestSession } from '../models/TestSession.js';
import { requireUser, wrap } from './http.js';

const MAX_TESTS = 200;
/** Enough to see every topic and card of the bank once. */
const TOPIC_TESTS = 60;

export function historyRouter(): Router {
  const r = Router();
  r.use(requireUser);

  // Newest first.
  r.get(
    '/',
    wrap(async (req, res) => {
      const sessions = await TestSession.find({ userId: req.userId })
        .sort({ startedAt: -1 })
        .limit(MAX_TESTS)
        .lean();
      const scores = await ScoreResult.find(
        { sessionId: { $in: sessions.map((s) => s._id) } },
        { sessionId: 1, status: 1, criteria: 1 },
      ).lean();
      const byId = new Map(scores.map((x) => [String(x.sessionId), x]));

      const tests = sessions.map((s) => {
        const score = byId.get(String(s._id));
        const bands = score?.status === 'done' ? bandsOf(score.criteria) : null;
        return {
          id: String(s._id),
          startedAt: s.startedAt,
          mode: s.mode,
          status: s.status,
          durationMs: durationOf(s),
          // Part 1 alone has no cue card.
          part2CardId: s.mode === 'p1' ? '' : s.part2CardId,
          scoreStatus: score?.status ?? (s.status === 'finished' ? 'pending' : null),
          overall: bands?.overall ?? null,
          criteria: bands?.criteria ?? null,
        };
      });

      const ids = tests
        .filter((t) => t.mode === 'full' && t.overall !== null)
        .slice(0, ISSUE_TESTS)
        .map((t) => t.id);
      const details = await ScoreResult.find(
        { sessionId: { $in: ids } },
        { sessionId: 1, reviews: 1, metrics: 1 },
      ).lean();
      const newestFirst = ids.flatMap((id) => details.filter((d) => String(d.sessionId) === id));
      res.json({ tests, issues: recurringIssues(newestFirst) });
    }),
  );

  // Most recently used first.
  r.get(
    '/used-topics',
    wrap(async (req, res) => {
      const sessions = await TestSession.find({ userId: req.userId }, { part2CardId: 1 })
        .sort({ startedAt: -1 })
        .limit(TOPIC_TESTS)
        .lean();
      const asked = await Answer.find(
        { sessionId: { $in: sessions.map((s) => s._id) } },
        { sessionId: 1, questionId: 1, part: 1 },
      ).lean();
      const topics = new Set<string>();
      const cards = new Set<string>();
      for (const s of sessions) {
        const mine = asked.filter((a) => a.sessionId.equals(s._id));
        for (const a of mine) {
          const topic = part1TopicOf(a.questionId);
          if (topic) topics.add(topic);
        }
        // Left before Part 2: the card has not been used.
        if (s.part2CardId && mine.some((a) => a.part !== 'p1')) cards.add(s.part2CardId);
      }
      res.json({ part1Topics: [...topics], part2Cards: [...cards] });
    }),
  );

  return r;
}
