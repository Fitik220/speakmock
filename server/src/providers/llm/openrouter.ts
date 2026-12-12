import { LlmError, type LlmProvider, type LlmRequest, type LlmResult } from './types.js';

const URL_ = 'https://openrouter.ai/api/v1/chat/completions';

interface RawResponse {
  model?: string;
  provider?: string;
  error?: { message?: string; code?: number };
  choices?: { message?: { content?: string | null }; error?: { message?: string } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
}

export interface OpenRouterLlmOptions {
  apiKey: string;
  /** Preferred providers, in order; others are used only if these are down. */
  providers: string[];
  timeoutMs?: number;
  /** Only providers that keep no prompts and do not train on them (OpenRouter ZDR). Default true. */
  privateOnly?: boolean;
  fetch?: typeof fetch;
}

export function createOpenRouterLlm(opts: OpenRouterLlmOptions): LlmProvider {
  const doFetch = opts.fetch ?? fetch;
  return {
    async complete(req: LlmRequest): Promise<LlmResult> {
      if (!opts.apiKey) throw new LlmError('OPENROUTER_API_KEY is not set', 401);
      let raw: RawResponse;
      try {
        const res = await doFetch(URL_, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${opts.apiKey}`,
            'Content-Type': 'application/json',
            'X-Title': 'SpeakMock',
          },
          body: JSON.stringify({
            model: req.model,
            temperature: 0,
            max_tokens: req.maxTokens,
            response_format: { type: 'json_object' },
            reasoning:
              req.reasoning && req.reasoningEffort
                ? { effort: req.reasoningEffort }
                : { enabled: req.reasoning },
            usage: { include: true },
            provider: {
              order: opts.providers,
              allow_fallbacks: true,
              require_parameters: true,
              ...(opts.privateOnly === false ? {} : { data_collection: 'deny', zdr: true }),
            },
            messages: [
              { role: 'system', content: req.system },
              { role: 'user', content: req.user },
            ],
          }),
          signal: AbortSignal.timeout(req.timeoutMs ?? opts.timeoutMs ?? 60_000),
        });
        // The timeout covers the body too: OpenRouter sends headers early.
        const body = await res.text();
        if (!res.ok) throw new LlmError(`${res.status} ${body.slice(0, 300)}`, res.status);
        raw = JSON.parse(body) as RawResponse;
      } catch (e) {
        if (e instanceof LlmError) throw e;
        throw new LlmError(`network: ${(e as Error).message}`, 0);
      }
      const error = raw.error ?? raw.choices?.[0]?.error;
      if (error) throw new LlmError(`provider: ${error.message ?? 'unknown error'}`, 502);
      const u = raw.usage ?? {};
      return {
        text: raw.choices?.[0]?.message?.content ?? '',
        usage: {
          model: raw.model ?? req.model,
          provider: raw.provider ?? '',
          tokensIn: u.prompt_tokens ?? 0,
          tokensOut: u.completion_tokens ?? 0,
          tokensCached: u.prompt_tokens_details?.cached_tokens ?? 0,
          costUsd: typeof u.cost === 'number' ? u.cost : null,
        },
      };
    },
  };
}
