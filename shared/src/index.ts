export type TestMode = 'full' | 'p1' | 'p2' | 'p3';
export type PartId = 'p1' | 'p2' | 'p3';

// ── Question bank ────────────────────────────────────────────────────
/** One examiner question. ids are stable — answers and history refer to them. */
export interface BankQuestion {
  id: string;
  text: string;
}

export interface Part1Topic {
  id: string;
  /** Spoken in the topic intro: "Let's talk about {title}." */
  title: string;
  questions: BankQuestion[];
}

export interface Part3Subtopic {
  id: string;
  title: string;
  questions: BankQuestion[];
}

export interface CueCard {
  id: string;
  /** Theme shared with Part 3, e.g. "Travel and tourism". */
  topic: string;
  /** "Describe a place you visited that you really liked." */
  title: string;
  /** Exactly three "You should say" points. */
  points: [string, string, string];
  /** "and explain why you liked this place so much." */
  explain: string;
  /** Short form for the compact card: "and explain why you liked it". */
  explainShort: string;
  /** 1–2 short follow-up questions after the long turn. */
  roundOff: BankQuestion[];
  /** Two discussion subtopics for Part 3. */
  part3: [Part3Subtopic, Part3Subtopic];
}

export interface QuestionBank {
  version: number;
  part1Intro: BankQuestion[];
  part1Topics: Part1Topic[];
  cueCards: CueCard[];
}

// ── Test session ─────────────────────────────────────────────────────
export type AnswerEndedBy = 'user' | 'silence' | 'timeLimit';

/** One recorded answer. The audio Blob is stored separately under blobKey. */
export interface Answer {
  id: string;
  sessionId: string;
  part: PartId;
  questionId: string;
  questionText: string;
  blobKey: string;
  mimeType: string;
  durationMs: number;
  /** Epoch ms */
  startedAt: number;
  repeatsUsed: number;
  autoStopped: boolean;
  endedBy: AnswerEndedBy;
  /** The candidate never started answering before the limit — no audio. */
  noResponse?: boolean;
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
