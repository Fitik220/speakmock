// Which questions a session will use. Built once when the test starts (random),
// then stored with the session so a resumed test asks the same questions.
import type { BankQuestion, CueCard, Part1Topic, QuestionBank } from '@shared/index';
import bankJson from '../data/questions.json';

export const bank = bankJson as unknown as QuestionBank;

export interface TestPlan {
  intro: BankQuestion[];
  /** Part 1 after the introduction: one random topic, shortened. */
  topics: Part1Topic[];
  card: CueCard;
  roundOff: BankQuestion;
}

export const RANDOM_CARD = 'random';

/** Part 1: the introduction (3) + one topic (3) = 6 questions, "Why?" not counted. */
export const P1_TOPIC_QUESTIONS = 3;
export const P1_QUESTIONS = bank.part1Intro.length + P1_TOPIC_QUESTIONS;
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

export function findCard(id: string): CueCard | undefined {
  return bank.cueCards.find((c) => c.id === id);
}

export function buildPlan(
  cardId: string = RANDOM_CARD,
  rnd: () => number = Math.random,
  b: QuestionBank = bank,
): TestPlan {
  const card =
    (cardId !== RANDOM_CARD && b.cueCards.find((c) => c.id === cardId)) ||
    b.cueCards[Math.floor(rnd() * b.cueCards.length)];
  const topic = b.part1Topics[Math.floor(rnd() * b.part1Topics.length)];
  const [first, second] = card.part3;
  return {
    intro: b.part1Intro,
    topics: [{ ...topic, questions: pickQuestions(topic.questions, P1_TOPIC_QUESTIONS, rnd) }],
    card: {
      ...card,
      part3: [
        { ...first, questions: pickQuestions(first.questions, P3_QUESTIONS[0], rnd) },
        { ...second, questions: pickQuestions(second.questions, P3_QUESTIONS[1], rnd) },
      ],
    },
    roundOff: card.roundOff[Math.floor(rnd() * card.roundOff.length)],
  };
}
