// Which questions a session will use. Built once when the test starts (random),
// then stored with the session so a resumed test asks the same questions.
import type { BankQuestion, CueCard, Part1Topic, QuestionBank, UsedTopics } from '@shared/index';
import bankJson from '../data/questions.json';

export const bank = bankJson as unknown as QuestionBank;

export type TestLength = 'quick' | 'full';

export interface TestPlan {
  /** Missing in sessions saved before Stage 8: quick. */
  length?: TestLength;
  intro: BankQuestion[];
  /**
   * Part 1 after the introduction. With a job / studies branch the first topic
   * is "your studies" until the answer to "Do you work…?" says otherwise.
   */
  topics: Part1Topic[];
  /** Replaces topics[0] if the candidate works. Gone once the branch is decided. */
  jobTopic?: Part1Topic;
  card: CueCard;
  roundOff: BankQuestion;
}

export const RANDOM_CARD = 'random';

/** "Do you work, or are you a student?" — the answer picks the first topic. */
export const OCCUPATION_Q = 'p1-intro-occupation';
export const BRANCH_TOPICS = { job: 'p1-job', studies: 'p1-studies' } as const;

/**
 * Quick: name, occupation, 2 job / studies questions, 2 of one general topic = 6;
 * Part 3 = 3 + 2. Full: also "where are you from", 2 general topics of 4;
 * Part 3 = every question until 4:30. "Why?" and follow-ups are not counted.
 */
export const LENGTHS = {
  quick: { introSkip: ['p1-intro-from'], branch: 2, general: 1, perGeneral: 2, part3: [3, 2] },
  full: { introSkip: [], branch: 2, general: 2, perGeneral: 4, part3: [Infinity, Infinity] },
} as const;
export const P1_QUESTIONS: Record<TestLength, number> = { quick: 6, full: 13 };

function shuffle<T>(items: readonly T[], rnd: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** `n` random questions in bank order. The first one opens the topic, so it always stays. */
function pickQuestions<T>(questions: readonly T[], n: number, rnd: () => number): T[] {
  const rest = shuffle(questions.slice(1), rnd).slice(0, n - 1);
  return questions.filter((q, i) => i === 0 || rest.includes(q));
}

const pick = <T>(items: readonly T[], rnd: () => number): T =>
  items[Math.floor(rnd() * items.length)];

/**
 * A random item the user has not had yet. When there is none left, start over
 * with the one used longest ago. `used`: ids, most recent first.
 */
function pickFresh<T extends { id: string }>(
  items: readonly T[],
  used: readonly string[],
  rnd: () => number,
): T {
  const fresh = items.filter((x) => !used.includes(x.id));
  if (fresh.length) return pick(fresh, rnd);
  return items.reduce((a, b) => (used.indexOf(b.id) > used.indexOf(a.id) ? b : a));
}

export function findCard(id: string): CueCard | undefined {
  return bank.cueCards.find((c) => c.id === id);
}

interface PlanOptions {
  rnd?: () => number;
  b?: QuestionBank;
  /** What the user has had in earlier tests. */
  used?: UsedTopics;
  length?: TestLength;
}

/** A card the user chose is taken even if they have had it. Topics missing from the bank are skipped. */
export function buildPlan(
  cardId: string = RANDOM_CARD,
  { rnd = Math.random, b = bank, used, length = 'quick' }: PlanOptions = {},
): TestPlan {
  const len = LENGTHS[length];
  const card =
    (cardId !== RANDOM_CARD && b.cueCards.find((c) => c.id === cardId)) ||
    pickFresh(b.cueCards, used?.part2Cards ?? [], rnd);
  const usedTopics = used?.part1Topics ?? [];
  const shorten = (t: Part1Topic, n: number) => ({
    ...t,
    questions: pickQuestions(t.questions, n, rnd),
  });

  const job = b.part1Topics.find((t) => t.id === BRANCH_TOPICS.job);
  const studies = b.part1Topics.find((t) => t.id === BRANCH_TOPICS.studies);
  const branch = !!job && !!studies && b.part1Intro.some((q) => q.id === OCCUPATION_Q);
  const branchIds: string[] = Object.values(BRANCH_TOPICS);
  const pool = b.part1Topics.filter((t) => !branchIds.includes(t.id));
  const general: Part1Topic[] = [];
  while (general.length < Math.min(len.general, pool.length)) {
    general.push(
      pickFresh(
        pool.filter((t) => !general.includes(t)),
        usedTopics,
        rnd,
      ),
    );
  }

  return {
    length,
    intro: b.part1Intro.filter(
      (q) =>
        !(len.introSkip as readonly string[]).includes(q.id) && (branch || q.id !== OCCUPATION_Q),
    ),
    topics: [
      ...(branch ? [shorten(studies, len.branch)] : []),
      ...general.map((t) => shorten(t, len.perGeneral)),
    ],
    jobTopic: branch ? shorten(job, len.branch) : undefined,
    card: {
      ...card,
      part3: card.part3.map((sub, i) => ({
        ...sub,
        questions: pickQuestions(sub.questions, len.part3[i] ?? 2, rnd),
      })) as CueCard['part3'],
    },
    roundOff: pick(card.roundOff, rnd),
  };
}

const STUDY = /\b(?:stud(?:y|ies|ying|ied|ent|ents)|school|university|uni|college)\b/;
const WORK = /\b(?:work(?:s|ing|ed)?|job|jobs|company|office)\b/;
const ANY = '(?:work\\w*|jobs?|stud\\w*|school|university|uni|college)';
const NEGATED = new RegExp(
  `\\b(?:don't|do not|doesn't|didn't|not|never|no longer|isn't|aren't)\\s+(?:\\w+\\s+){0,2}?${ANY}`,
  'g',
);
const FINISHED =
  /\b(?:finished|graduated(?: from)?|left)\s+(?:\w+\s+){0,2}?(?:school|university|uni|college|stud\w*)/g;
/** The question said back: "Do I work or am I a student? …" */
const ECHO = /\bwork,? or (?:am i |i'm )?(?:an? )?(?:student|study)\w*/g;

/**
 * Job or studies, from the transcript of the answer. Words about study win over
 * none, the first mention wins over a later one; not recognised → studies.
 */
export function occupationOf(text: string): 'job' | 'studies' {
  const t = text
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(ECHO, ' ')
    .replace(NEGATED, ' ')
    .replace(FINISHED, ' ');
  const w = t.search(WORK);
  const st = t.search(STUDY);
  if (w < 0) return 'studies';
  return st >= 0 && st < w ? 'studies' : 'job';
}
