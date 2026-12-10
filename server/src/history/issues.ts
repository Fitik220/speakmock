// "Your recurring issues": mistakes of the last full tests, counted by tag. No LLM.
import type { TestMetrics } from '../scoring/metrics.js';
import type { AnswerReview } from '../scoring/score.js';
import type { MistakeTag } from '../scoring/tags.js';

export const ISSUE_TESTS = 5;
const TOP = 3;
/** Once is not recurring. */
const MIN_COUNT = 2;
/** Everybody says "um": it is an issue only above this many per 100 words. */
export const FILLERS_PER_100 = 5;

export interface RecurringIssue {
  tag: MistakeTag;
  count: number;
  /** In how many of the tests. */
  tests: number;
  /** The user's own words, from the latest test with this mistake. */
  example: { quote: string; fix: string };
}

export interface IssueSource {
  reviews: AnswerReview[];
  metrics: {
    total: Pick<TestMetrics['total'], 'fillers' | 'fillersPer100'>;
    summary: Pick<TestMetrics['summary'], 'topFillers'>;
  } | null;
}

/** `results`: newest first. */
export function recurringIssues(results: IssueSource[]): RecurringIssue[] {
  const found = new Map<MistakeTag, RecurringIssue>();
  for (const r of results) {
    const seen = new Set<MistakeTag>();
    const add = (tag: MistakeTag, n: number, example: RecurringIssue['example']) => {
      const i = found.get(tag) ?? { tag, count: 0, tests: 0, example };
      i.count += n;
      if (!seen.has(tag)) i.tests++;
      seen.add(tag);
      found.set(tag, i);
    };
    for (const m of r.reviews.flatMap((x) => x.mistakes)) {
      // Results scored before tags existed have none. "other" tells the user nothing,
      // a misheard word is not a language mistake, and fillers are counted below.
      if (!m.tag || m.tag === 'other' || m.tag === 'filler-overuse') continue;
      if (m.type === 'pronunciation') continue;
      add(m.tag, 1, { quote: m.quote, fix: m.fix });
    }
    if (r.metrics && (r.metrics.total.fillersPer100 ?? 0) > FILLERS_PER_100) {
      const words = r.metrics.summary.topFillers.slice(0, 3).join(', ') || 'um';
      add('filler-overuse', r.metrics.total.fillers, { quote: words, fix: '' });
    }
  }
  return [...found.values()]
    .filter((i) => i.count >= MIN_COUNT)
    .sort((a, b) => b.count - a.count || b.tests - a.tests)
    .slice(0, TOP);
}
