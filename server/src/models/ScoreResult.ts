import { Schema, model, type Types } from 'mongoose';
import type { AnswerReview, ScoredResult } from '../scoring/score.js';
import type { TestMetrics } from '../scoring/metrics.js';

export const SCORE_STATUSES = ['pending', 'done', 'insufficient', 'failed'] as const;

export interface ScoreResultDoc {
  sessionId: Types.ObjectId;
  status: (typeof SCORE_STATUSES)[number];
  /** Which answers (and STT statuses) this result covers: a change makes it stale. */
  inputKey: string;
  /** How many times scoring ran: caps the cost of one test. */
  runCount: number;
  /** For "insufficient": speech | answers | technical. */
  reason: string;
  /** For "insufficient": how much speech this mode needs. */
  minSpeechSec: number | null;
  overall: number | null;
  criteria: ScoredResult['criteria'] | null;
  metrics: TestMetrics | null;
  reviews: AnswerReview[];
  failedReviews: string[];
  runs: ScoredResult['runs'];
  model: string;
  promptVersion: string;
  /** LLM cost of the last run. */
  costUsd: number;
  error: string;
  startedAt: Date;
  finishedAt: Date | null;
}

// Nested results are validated by zod or built by our own code: stored as is.
const scoreResultSchema = new Schema<ScoreResultDoc>(
  {
    sessionId: { type: Schema.Types.ObjectId, ref: 'TestSession', required: true, unique: true },
    status: { type: String, enum: SCORE_STATUSES, default: 'pending', index: true },
    inputKey: { type: String, default: '' },
    runCount: { type: Number, default: 0 },
    reason: { type: String, default: '' },
    minSpeechSec: { type: Number, default: null },
    overall: { type: Number, default: null },
    criteria: { type: Schema.Types.Mixed, default: null },
    metrics: { type: Schema.Types.Mixed, default: null },
    reviews: { type: Schema.Types.Mixed, default: [] },
    failedReviews: { type: [String], default: [] },
    runs: { type: Schema.Types.Mixed, default: [] },
    model: { type: String, default: '' },
    promptVersion: { type: String, default: '' },
    costUsd: { type: Number, default: 0 },
    error: { type: String, default: '' },
    startedAt: { type: Date, default: () => new Date() },
    finishedAt: { type: Date, default: null },
  },
  { versionKey: false, minimize: false },
);

export const ScoreResult = model<ScoreResultDoc>('ScoreResult', scoreResultSchema);
