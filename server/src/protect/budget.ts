// Global daily fuse: once the money spent in the last 24 hours (UsageLog) passes
// DAILY_BUDGET_USD, no new tests start. Tests already running are finished.
import { UsageLog } from '../models/UsageLog.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 60_000;

export const CAPACITY_MESSAGE = "We're at capacity today, please try again tomorrow.";

export async function spentLastDay(now = Date.now()): Promise<number> {
  const [row] = await UsageLog.aggregate<{ usd: number }>([
    { $match: { createdAt: { $gte: new Date(now - DAY_MS) } } },
    { $group: { _id: null, usd: { $sum: '$costUsd' } } },
  ]);
  return row?.usd ?? 0;
}

export function createBudget(dailyUsd: number) {
  let cached: { at: number; usd: number } | null = null;
  return {
    dailyUsd,
    /** true = new tests may start. Read at most once a minute. */
    async open(): Promise<boolean> {
      if (!(dailyUsd > 0) || !Number.isFinite(dailyUsd)) return true;
      const now = Date.now();
      if (!cached || now - cached.at > CACHE_MS) cached = { at: now, usd: await spentLastDay(now) };
      return cached.usd < dailyUsd;
    },
    forget() {
      cached = null;
    },
  };
}

export type Budget = ReturnType<typeof createBudget>;
