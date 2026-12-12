// Every request body, checked before it reaches a handler.
import { z } from 'zod';
import { HttpError } from '../routes/http.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const clientId = z.string().regex(/^[A-Za-z0-9_-]{6,80}$/);

export const createTestBody = z.object({
  clientSessionId: clientId,
  mode: z.enum(['full', 'p1', 'p2', 'p3']),
  practiceMode: z.boolean().optional(),
  part2CardId: z.string().max(80).optional(),
  voice: z.string().max(40).optional(),
  devTest: z.boolean().optional(),
});

export const answerMeta = z.object({
  answerId: clientId,
  part: z.enum(['p1', 'p2', 'p3']),
  questionId: z.string().min(1).max(120),
  questionText: z.string().max(500).optional(),
  parentQuestionId: z.string().max(120).optional(),
  durationMs: z.number().min(0).max(DAY_MS).optional(),
  speechMs: z.number().min(0).max(DAY_MS).nullish(),
  endedBy: z.enum(['user', 'silence', 'timeLimit']).optional(),
  repeatsUsed: z.number().int().min(0).max(20).optional(),
  noResponse: z.boolean().optional(),
});

export const answerRef = z.object({ answerId: clientId });

export const finishBody = z.object({ durationMs: z.number().min(0).max(DAY_MS).optional() });

/** 400 with the first problem, e.g. "Invalid answerId." */
export function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const field = r.error.issues[0]?.path.join('.');
  throw new HttpError(400, field ? `Invalid ${field}.` : 'Invalid request.');
}
