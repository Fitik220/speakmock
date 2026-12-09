export type TestMode = 'full' | 'p1' | 'p2' | 'p3';
export type PartId = 'p1' | 'p2' | 'p3';

export interface Question {
  id: string;
  part: PartId;
  topic: string;
  text: string;
}

export interface CueCardQuestion extends Question {
  part: 'p2';
  points: string[];
  /** Last line of the card, e.g. "and explain why you liked this place so much." */
  explain: string;
  /** Short form for the compact card while speaking, e.g. "and explain why you liked it". */
  explainShort: string;
}

export interface Answer {
  questionId: string;
  part: PartId;
  durationSec: number;
  transcript?: string;
}

export interface TestSession {
  id: string;
  mode: TestMode;
  startedAt: string;
  answers: Answer[];
}

/** Integer band 0–9 per criterion. */
export type CriterionBand = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface ScoreResult {
  fluency: CriterionBand;
  lexical: CriterionBand;
  grammar: CriterionBand;
  pronunciation: CriterionBand;
  /** Mean of the four criteria, rounded down to 0.5. */
  overall: number;
}

/** IELTS rule: average rounded DOWN to the nearest 0.5. */
export const overallBand = (scores: number[]): number =>
  Math.floor((scores.reduce((a, b) => a + b, 0) / scores.length) * 2) / 2;
