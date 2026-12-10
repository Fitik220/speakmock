// One past test in numbers: for the history list and for "+0.5 since last time".
import type { Types } from 'mongoose';
import { ScoreResult, type ScoreResultDoc } from '../models/ScoreResult.js';
import { TestSession, type TestSessionDoc } from '../models/TestSession.js';
import { overallBand } from '../scoring/rounding.js';

export interface Bands {
  overall: number;
  criteria: Record<'FC' | 'LR' | 'GRA' | 'PR', number>;
}

/** Overall always comes from the criteria: old results follow the current rounding. */
export function bandsOf(c: ScoreResultDoc['criteria'] | undefined): Bands | null {
  if (!c) return null;
  const criteria = { FC: c.FC.band, LR: c.LR.band, GRA: c.GRA.band, PR: c.PR.band };
  return { overall: overallBand(Object.values(criteria)), criteria };
}

/** Test time without pauses; for older tests, from start to finish. */
export const durationOf = (
  s: Pick<TestSessionDoc, 'durationMs' | 'startedAt' | 'finishedAt'>,
): number | null =>
  s.durationMs ?? (s.finishedAt ? s.finishedAt.getTime() - s.startedAt.getTime() : null);

/** The user's last scored full test before this one. */
export async function previousFull(s: {
  userId: string;
  startedAt: Date;
}): Promise<(Bands & { startedAt: Date }) | null> {
  const before = await TestSession.find(
    { userId: s.userId, mode: 'full', status: 'finished', startedAt: { $lt: s.startedAt } },
    { startedAt: 1 },
  )
    .sort({ startedAt: -1 })
    .lean<{ _id: Types.ObjectId; startedAt: Date }[]>();
  const scores = await ScoreResult.find(
    { sessionId: { $in: before.map((x) => x._id) }, status: 'done' },
    { sessionId: 1, criteria: 1 },
  ).lean();
  for (const b of before) {
    const bands = bandsOf(scores.find((x) => x.sessionId.equals(b._id))?.criteria);
    if (bands) return { ...bands, startedAt: b.startedAt };
  }
  return null;
}
