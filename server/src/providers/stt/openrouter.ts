// Speech-to-text through OpenRouter (OpenAI-style multipart):
// POST https://openrouter.ai/api/v1/audio/transcriptions
import { SttError, type SttInput, type SttProvider, type SttResult } from './types.js';

const URL_ = 'https://openrouter.ai/api/v1/audio/transcriptions';

/**
 * Keeps hesitations in the transcript: without it Whisper "cleans up" the
 * speech and drops um/uh, which the fluency score needs.
 */
export const FILLER_PROMPT = 'Um, uh, er, hmm. Well, I mean, you know, like... I think, uh, yes.';

interface RawResponse {
  text?: string;
  language?: string;
  duration?: number;
  usage?: { seconds?: number; cost?: number };
  segments?: {
    text?: string;
    start?: number;
    end?: number;
    avg_logprob?: number;
    no_speech_prob?: number;
  }[];
  words?: { word?: string; start?: number; end?: number }[];
}

export interface OpenRouterSttOptions {
  apiKey: string;
  model: string;
  /** Allowed providers, in order. No others are used. */
  providers: string[];
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * OpenRouter does not say which provider served an STT request (no header,
 * and /generation does not know STT ids), so it is inferred from the response:
 * Groq names the language ("English"), DeepInfra gives the code and keeps the
 * leading space on words.
 */
function guessProvider(r: RawResponse, order: string[]): string {
  if (order.length === 1) return order[0]; // fallbacks are off: it can only be this one
  if (r.language && r.language.length > 3) return order.includes('groq') ? 'groq' : 'unknown';
  if (r.words?.[0]?.word?.startsWith(' ')) return 'deepinfra';
  return 'unknown';
}

export function createOpenRouterStt(opts: OpenRouterSttOptions): SttProvider {
  const doFetch = opts.fetch ?? fetch;
  return {
    async transcribe({ audio, mimeType, filename }: SttInput): Promise<SttResult> {
      if (!opts.apiKey) throw new SttError('OPENROUTER_API_KEY is not set', 401);
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), filename);
      fd.append('model', opts.model);
      fd.append('language', 'en');
      fd.append('temperature', '0');
      fd.append('response_format', 'verbose_json');
      fd.append('timestamp_granularities[]', 'word');
      fd.append('timestamp_granularities[]', 'segment');
      fd.append('prompt', FILLER_PROMPT);
      fd.append('provider', JSON.stringify({ order: opts.providers, allow_fallbacks: false }));

      let res: Response;
      try {
        res = await doFetch(URL_, {
          method: 'POST',
          headers: { Authorization: `Bearer ${opts.apiKey}`, 'X-Title': 'SpeakMock' },
          body: fd,
          signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
        });
      } catch (e) {
        throw new SttError(`network: ${(e as Error).message}`, 0);
      }
      if (!res.ok) {
        const body = (await res.text().catch(() => '')).slice(0, 300);
        const ra = Number(res.headers.get('retry-after'));
        throw new SttError(
          `${res.status} ${body}`,
          res.status,
          Number.isFinite(ra) && ra > 0 ? ra * 1000 : null,
        );
      }
      const raw = (await res.json()) as RawResponse;
      return {
        text: (raw.text ?? '').trim(),
        words: (raw.words ?? []).map((w) => ({
          word: (w.word ?? '').trim(),
          start: w.start ?? 0,
          end: w.end ?? 0,
        })),
        segments: (raw.segments ?? []).map((s) => ({
          text: (s.text ?? '').trim(),
          start: s.start ?? 0,
          end: s.end ?? 0,
          avgLogprob: s.avg_logprob,
          noSpeechProb: s.no_speech_prob,
        })),
        durationSec: raw.duration ?? raw.usage?.seconds ?? 0,
        provider: guessProvider(raw, opts.providers),
        model: opts.model,
        costUsd: typeof raw.usage?.cost === 'number' ? raw.usage.cost : null,
        billedSeconds: raw.usage?.seconds ?? null,
        raw,
      };
    },
  };
}
