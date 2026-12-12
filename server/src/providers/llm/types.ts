export interface LlmRequest {
  /** Stable prefix (instructions + descriptors): cached by the provider. */
  system: string;
  user: string;
  model: string;
  maxTokens: number;
  /** Let the model think first: better judgement, slower. */
  reasoning: boolean;
  /** How long to think, when reasoning. Default: the model's own. */
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** Default: the provider setting (60 s). */
  timeoutMs?: number;
}

export interface LlmUsage {
  model: string;
  provider: string;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  /** Reported by OpenRouter; null if missing. */
  costUsd: number | null;
}

export interface LlmResult {
  text: string;
  usage: LlmUsage;
}

/** Returns the raw JSON text (temperature 0, json_object). */
export interface LlmProvider {
  complete(req: LlmRequest): Promise<LlmResult>;
}

/** status 0 = network error or timeout. */
export class LlmError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
