// Deleting tests with everything that belongs to them.
import type { Types } from 'mongoose';
import { Answer } from '../models/Answer.js';
import { ScoreResult } from '../models/ScoreResult.js';
import { SpentTest } from '../models/SpentTest.js';
import { TestSession } from '../models/TestSession.js';
import { UsageLog } from '../models/UsageLog.js';
import type { AudioStorage } from '../storage/audio.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface Deleted {
  sessions: number;
  answers: number;
  audio: number;
  results: number;
  usage: number;
}

export async function deleteSessions(
  ids: Types.ObjectId[],
  storage: AudioStorage,
  opts: {
    /** Also the cost log. Users' deletions keep it: it has no personal data. */
    usage?: boolean;
    /** Keep counting today's tests towards the daily limit. */
    keepLimit?: boolean;
  } = {},
): Promise<Deleted> {
  const of = { sessionId: { $in: ids } };
  // Audio first: if a file cannot be removed, its test stays and can be deleted again.
  const audio = await Answer.countDocuments({ ...of, audioPath: { $ne: '' } });
  for (const id of ids) await storage.deleteSession(String(id));

  if (opts.keepLimit) {
    const recent = await TestSession.find(
      { _id: { $in: ids }, startedAt: { $gte: new Date(Date.now() - DAY_MS) } },
      { _id: 0, userId: 1, ip: 1, startedAt: 1 },
    ).lean();
    if (recent.length) await SpentTest.insertMany(recent);
  }
  // The session goes last: until then a failed deletion can be repeated.
  const answers = await Answer.deleteMany(of);
  const results = await ScoreResult.deleteMany(of);
  const usage = opts.usage ? await UsageLog.deleteMany(of) : null;
  const sessions = await TestSession.deleteMany({ _id: { $in: ids } });
  return {
    sessions: sessions.deletedCount,
    answers: answers.deletedCount,
    audio,
    results: results.deletedCount,
    usage: usage?.deletedCount ?? 0,
  };
}
