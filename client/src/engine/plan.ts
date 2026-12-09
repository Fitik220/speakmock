// Which questions a session will use. Built once when the test starts (random),
// then stored with the session so a resumed test asks the same questions.
import type { BankQuestion, CueCard, Part1Topic, QuestionBank } from '@shared/index';
import bankJson from '../data/questions.json';

export const bank = bankJson as unknown as QuestionBank;

export interface TestPlan {
  intro: BankQuestion[];
  /** Shuffled; Part 1 takes them in order while time allows. */
  topics: Part1Topic[];
  card: CueCard;
  roundOff: BankQuestion;
}

export const RANDOM_CARD = 'random';

function shuffle<T>(items: readonly T[], rnd: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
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
  return {
    intro: b.part1Intro,
    topics: shuffle(b.part1Topics, rnd),
    card,
    roundOff: card.roundOff[Math.floor(rnd() * card.roundOff.length)],
  };
}
