export type TestMode = 'full' | 'p1' | 'p2' | 'p3';
export type PartId = 'p1' | 'p2' | 'p3';

// ── Question bank ────────────────────────────────────────────────────
/** One examiner question. ids are stable — answers and history refer to them. */
export interface BankQuestion {
  id: string;
  text: string;
}

/** "Why?" also fits a negative answer; "Why not?" only fits a "no". */
export type WhyFollowup = 'why' | 'whynot' | null;

export interface Part1Question extends BankQuestion {
  /** Asked if the answer is very short: yes/no questions and preferences. */
  whyFollowup?: WhyFollowup;
}

export interface Part1Topic {
  id: string;
  /** Spoken in the topic intro: "Let's talk about {title}." */
  title: string;
  questions: Part1Question[];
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
  /** Bank id, "card:<id>" (long turn) or "followup:<id>". */
  questionId: string;
  questionText: string;
  /** For follow-ups: the question they belong to. */
  parentQuestionId?: string;
  blobKey: string;
  mimeType: string;
  durationMs: number;
  /** Time the level was above the speech threshold (VAD). */
  speechMs?: number;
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

// ── Score ────────────────────────────────────────────────────────────
// Mirrors server/src/scoring (score.ts, metrics.ts): what GET /api/tests/:id returns.

export interface CriterionScore {
  /** Whole band 0–9. */
  band: number;
  rationale: string;
}

/** Same list as server/src/scoring/tags.ts. */
export type MistakeTag =
  | 'past-tense'
  | 'present-perfect'
  | 'articles'
  | 'subject-verb'
  | 'plurals'
  | 'prepositions'
  | 'word-order'
  | 'comparatives'
  | 'word-choice'
  | 'collocation'
  | 'filler-overuse'
  | 'other';

export interface Mistake {
  /** Exact substring of the transcript. */
  quote: string;
  type: 'grammar' | 'vocabulary' | 'filler' | 'pronunciation';
  /** Missing in results scored before Stage 7. */
  tag?: MistakeTag;
  /** Empty for fillers. */
  fix: string;
  note: string;
}

/** Correct, but could be stronger. */
export interface Upgrade {
  /** Exact substring of the transcript. */
  quote: string;
  better: string;
  note: string;
}

export interface AnswerReview {
  answerId: string;
  mistakes: Mistake[];
  /** Missing in results scored before Stage 6. */
  upgrades?: Upgrade[];
  feedback: string;
  /** "Band 7+ version" */
  better: string;
}

export interface SpeechMetrics {
  speechSec: number;
  /** null: too few words. */
  wpm: number | null;
  longPauses: number;
  fillers: number;
}

export interface TestMetrics {
  total: SpeechMetrics;
  parts: (SpeechMetrics & { part: PartId })[];
  summary: {
    answers: number;
    withText: number;
    /** Answers the filler count is based on. */
    fillersReliableAnswers: number;
    topFillers: string[];
    part2Monologue: { sec: number; short: boolean } | null;
  };
}

export interface TestScore {
  status: 'pending' | 'done' | 'insufficient' | 'failed';
  /** For "insufficient". */
  reason?: 'speech' | 'answers' | 'technical' | '';
  /** For "insufficient": seconds of speech this mode needs. */
  minSpeechSec?: number | null;
  /** Mean of the four criteria, to the nearest 0.5 (.25 and .75 go up). */
  overall: number | null;
  criteria: Record<'FC' | 'LR' | 'GRA' | 'PR', CriterionScore> | null;
  metrics: TestMetrics | null;
  reviews: AnswerReview[];
  /** Parts without feedback because their review failed. */
  failedReviews: PartId[];
}

// ── History ──────────────────────────────────────────────────────────
// Mirrors server/src/routes/history.ts.

export interface Bands {
  overall: number;
  criteria: Record<'FC' | 'LR' | 'GRA' | 'PR', number>;
}

export interface HistoryTest {
  id: string;
  startedAt: string;
  mode: TestMode;
  status: 'active' | 'finished' | 'abandoned';
  durationMs: number | null;
  /** Empty for Part 1 alone. */
  part2CardId: string;
  scoreStatus: TestScore['status'] | null;
  overall: Bands['overall'] | null;
  criteria: Bands['criteria'] | null;
}

export interface RecurringIssue {
  tag: MistakeTag;
  count: number;
  tests: number;
  /** The user's own words. No fix for fillers. */
  example: { quote: string; fix: string };
}

export interface TestHistory {
  /** Newest first. */
  tests: HistoryTest[];
  issues: RecurringIssue[];
}

/** Most recently used first. */
export interface UsedTopics {
  part1Topics: string[];
  part2Cards: string[];
}
