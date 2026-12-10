// Which questions a session will use. Built once when the test starts (random),
// then stored with the session so a resumed test asks the same questions.
import type { BankQuestion, CueCard, Part1Topic, QuestionBank } from '@shared/index';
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

export function findCard(id: string): CueCard | undefined {
  return bank.cueCards.find((c) => c.id === id);
}

export function buildPlan(
  cardId: string = RANDOM_CARD,
  rnd: () => number = Math.random,
  b: QuestionBank = bank,
): TestPlan {
  const card =
    (cardId !== RANDOM_CARD && b.cueCards.find((c) => c.id === cardId)) || pick(b.cueCards, rnd);
  const opening = OPENING_TOPICS.flat();
  // Topics missing from the bank are skipped.
  const groups = OPENING_TOPICS.map((ids) => b.part1Topics.filter((t) => ids.includes(t.id)));
  const topics = [
    groups.filter((g) => g.length),
    [b.part1Topics.filter((t) => !opening.includes(t.id))],
  ].flatMap((g) => (g.length ? [pick(pick(g, rnd), rnd)] : []));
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
