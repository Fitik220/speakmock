// Which questions a session will use. Built once when the test starts (random),
// then stored with the session so a resumed test asks the same questions.
import type { BankQuestion, CueCard, Part1Topic, QuestionBank, UsedTopics } from '@shared/index';
import bankJson from '../data/questions.json';

export const bank = bankJson as unknown as QuestionBank;

export interface TestPlan {
  intro: BankQuestion[];
  /** Part 1 after the first questions: an opening topic and a general one, shortened. */
  topics: Part1Topic[];
  card: CueCard;
  roundOff: BankQuestion;
}

export const RANDOM_CARD = 'random';

/**
 * As in the exam, Part 1 opens with the candidate's home, work or studies, or
 * hometown: one group at random, then a random topic of that group.
 */
export const OPENING_TOPICS = [['p1-current-home'], ['p1-job', 'p1-studies'], ['p1-hometown']];
/** Name and "where are you from". "Do you work or study?" would clash with a random job / studies. */
const INTRO_SKIPPED = 'p1-intro-occupation';
/** Part 1: 2 first questions + 2 opening + 2 general = 6, "Why?" not counted. */
export const P1_TOPIC_QUESTIONS = 2;
export const P1_QUESTIONS = 6;
/** Part 3: questions per subtopic, 5 in all, follow-ups not counted. */
export const P3_QUESTIONS = [3, 2] as const;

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
}

/** A card the user chose is taken even if they have had it. */
export function buildPlan(
  cardId: string = RANDOM_CARD,
  { rnd = Math.random, b = bank, used }: PlanOptions = {},
): TestPlan {
  const card =
    (cardId !== RANDOM_CARD && b.cueCards.find((c) => c.id === cardId)) ||
    pickFresh(b.cueCards, used?.part2Cards ?? [], rnd);

  const usedTopics = used?.part1Topics ?? [];
  const openingIds = OPENING_TOPICS.flat();
  const opening = b.part1Topics.filter((t) => openingIds.includes(t.id));
  const general = b.part1Topics.filter((t) => !openingIds.includes(t.id));
  // Topics missing from the bank are skipped.
  const groups = OPENING_TOPICS.map((ids) =>
    opening.filter((t) => ids.includes(t.id) && !usedTopics.includes(t.id)),
  ).filter((g) => g.length);
  const topics = [groups.length ? pick(groups, rnd) : opening, general]
    .filter((list) => list.length)
    .map((list) => pickFresh(list, usedTopics, rnd));
  const [first, second] = card.part3;
  return {
    intro: b.part1Intro.filter((q) => q.id !== INTRO_SKIPPED),
    topics: topics.map((t) => ({
      ...t,
      questions: pickQuestions(t.questions, P1_TOPIC_QUESTIONS, rnd),
    })),
    card: {
      ...card,
      part3: [
        { ...first, questions: pickQuestions(first.questions, P3_QUESTIONS[0], rnd) },
        { ...second, questions: pickQuestions(second.questions, P3_QUESTIONS[1], rnd) },
      ],
    },
    roundOff: pick(card.roundOff, rnd),
  };
}
