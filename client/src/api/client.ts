// Server API. The anonymous user is a UUID kept in localStorage and sent as
// X-User-Id with every request.
import type {
  AnswerEndedBy,
  Bands,
  PartId,
  TestHistory,
  TestMode,
  TestScore,
  UsedTopics,
} from '@shared/index';
import type { FollowupChoice } from '../engine/machine';

const USER_KEY = 'speakmock:userId';

function makeUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Older Safari: RFC 4122 v4 from getRandomValues.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function userId(): string {
  try {
    let id = localStorage.getItem(USER_KEY);
    if (!id) {
      id = makeUuid();
      localStorage.setItem(USER_KEY, id);
    }
    return id;
  } catch {
    return (memoryId ??= makeUuid()); // storage disabled: one id per page load
  }
}
let memoryId: string | undefined;

export class ApiError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 = network error / server unreachable. */
    readonly status: number,
    /** Machine-readable reason, e.g. "capacity" (the daily budget is spent). */
    readonly code?: string,
  ) {
    super(message);
  }
  /** Worth trying again later. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

const offline = () => new ApiError("Can't reach the server. Check your connection.", 0);

async function send(path: string, init: RequestInit = {}, timeoutMs = 60_000): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'X-User-Id': userId(), ...(init.headers ?? {}) },
    });
  } catch {
    throw offline();
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null;
  throw new ApiError(body?.error ?? `Server error (${res.status}).`, res.status, body?.code);
}

async function call<T>(path: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const res = await send(path, init, timeoutMs);
  return (await res.json().catch(() => null)) as T;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export interface CreateTestBody {
  clientSessionId: string;
  mode: TestMode;
  practiceMode: boolean;
  part2CardId: string;
  voice: string;
  /** Opened with ?devtest: the session is marked isDev. */
  devTest?: boolean;
}

export type SttStatus = 'pending' | 'processing' | 'done' | 'failed' | 'empty';

export interface ServerAnswer {
  answerId: string;
  part: PartId;
  questionId: string;
  questionText: string;
  parentQuestionId: string;
  mimeType: string;
  durationMs: number;
  endedBy: AnswerEndedBy;
  repeatsUsed: number;
  noResponse: boolean;
  stt: {
    status: SttStatus;
    text: string;
    words: { word: string; start: number; end: number }[];
    error: string;
  };
}

export interface ServerTest {
  session: {
    id: string;
    mode: TestMode;
    status: string;
    startedAt: string;
    durationMs: number | null;
  };
  answers: ServerAnswer[];
  /** null until the test is finished. */
  score: TestScore | null;
  /** The full test before this one (full tests only). */
  previous: PreviousTest | null;
}

export type PreviousTest = Bands & { startedAt: string };

export interface AnswerMeta {
  answerId: string;
  part: string;
  questionId: string;
  questionText: string;
  parentQuestionId?: string;
  durationMs: number;
  speechMs?: number;
  endedBy: string;
  repeatsUsed: number;
  noResponse: boolean;
}

export const api = {
  /** false = the daily budget is spent: no new tests today. */
  status: () => call<{ acceptingTests: boolean }>('/status', {}, 5_000),

  createTest: (body: CreateTestBody) => call<{ id: string }>('/tests', json(body), 8_000),

  uploadAnswer(testId: string, meta: AnswerMeta, audio: Blob | null, mimeType: string) {
    const fd = new FormData();
    fd.append('meta', JSON.stringify(meta));
    if (audio) {
      const ext = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
      // The Blob's own type can be empty in some browsers — label it explicitly.
      fd.append('audio', new Blob([audio], { type: mimeType }), `${meta.answerId}.${ext}`);
    }
    return call<{ answer: ServerAnswer }>(`/tests/${testId}/answers`, { method: 'POST', body: fd });
  },

  /** Part 3: follow up on this answer or go on? */
  followup: (testId: string, answerId: string, timeoutMs: number) =>
    call<FollowupChoice>(`/tests/${testId}/followup`, json({ answerId }), timeoutMs),

  /** Part 1: the transcript of an answer, once it is ready (the server waits a little). */
  transcript: (testId: string, answerId: string, timeoutMs: number) =>
    call<{ status: SttStatus | 'timeout'; text: string }>(
      `/tests/${testId}/transcript`,
      json({ answerId }),
      timeoutMs,
    ),

  finish: (testId: string, durationMs?: number) =>
    call<{ status: string }>(`/tests/${testId}/finish`, json({ durationMs })),

  getTest: (testId: string) => call<ServerTest>(`/tests/${testId}`),

  /** The recording. Fetched here because <audio src> cannot send X-User-Id. */
  audio: async (testId: string, answerId: string): Promise<Blob> => {
    const res = await send(`/tests/${testId}/answers/${answerId}/audio`);
    return res.blob().catch(() => {
      throw offline();
    });
  },

  history: () => call<TestHistory>('/history'),
  /** Asked on "Start test": a slow reply must not hold the test up. */
  usedTopics: () => call<UsedTopics>('/history/used-topics', {}, 3_000),

  deleteTest: (testId: string) => call<{ ok: true }>(`/tests/${testId}`, { method: 'DELETE' }),
  /** Everything stored for this user. */
  deleteMe: () => call<{ deleted: number }>('/me', { method: 'DELETE' }),

  /** Try again after scoring failed. */
  retryScore: (testId: string) => call<{ ok: true }>(`/tests/${testId}/score`, { method: 'POST' }),

  retryStt: (testId: string, answerId: string) =>
    call<{ ok: true }>(`/tests/${testId}/answers/${answerId}/retry`, { method: 'POST' }),
};
