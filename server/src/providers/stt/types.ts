export interface SttWord {
  word: string;
  start: number;
  end: number;
}

export interface SttSegment {
  text: string;
  start: number;
  end: number;
  avgLogprob?: number;
  noSpeechProb?: number;
}

export interface SttResult {
  text: string;
  words: SttWord[];
  segments: SttSegment[];
  /** Audio length reported by the provider, seconds. */
  durationSec: number;
  provider: string;
  model: string;
  /** Cost reported by OpenRouter (usage.cost), if any. */
  costUsd: number | null;
  /** Seconds OpenRouter billed (Groq rounds up to 10 s). */
  billedSeconds: number | null;
  raw: unknown;
}

export interface SttInput {
  audio: Buffer;
  mimeType: string;
  filename: string;
}

export interface SttProvider {
  transcribe(input: SttInput): Promise<SttResult>;
}

/** HTTP error from the provider; `retryAfterMs` comes from a 429's Retry-After. */
export class SttError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
  /** Worth another attempt: rate limits, server errors, network failures (status 0). */
  get retryable(): boolean {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}
