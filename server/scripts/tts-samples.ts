// Stage 3.5, step 1: render one examiner line with several TTS models/voices
// via OpenRouter, so we can pick the examiner voice by ear.
//
//   npm run tts:samples -w server
//
// Output: samples/tts/{model}-{voice}.mp3 + samples/tts/README.md (table with cost).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'samples/tts');
const API = 'https://openrouter.ai/api/v1';

const TEXT =
  "Good afternoon. Now, in Part 2, I'm going to give you a topic, and I'd like you to talk about it for one to two minutes.";
const INSTRUCTIONS =
  'Calm, neutral British English IELTS examiner. Clear, moderate pace, friendly but professional. Short natural pause after commas.';

/**
 * Candidates. OpenRouter has no OpenAI TTS model (checked via
 * GET /models?output_modalities=speech), so Microsoft MAI-Voice — which has
 * en-GB voices — stands in for it. Voices are validated against the live list.
 */
const CANDIDATES: { model: string; voices: string[]; format?: 'mp3' | 'wav' }[] = [
  {
    model: 'microsoft/mai-voice-2.1',
    voices: ['en-GB-Emily:MAI-Voice-2.1', 'en-GB-Harry:MAI-Voice-2.1'],
  },
  // ElevenLabs premade voices with a British accent.
  { model: 'elevenlabs/eleven-v3', voices: ['george', 'daniel', 'alice'] },
  { model: 'elevenlabs/eleven-flash-v2.5', voices: ['george'] },
  { model: 'google/gemini-3.8-flash-tts', voices: ['Charon', 'Kore'], format: 'wav' }, // Gemini: pcm/wav only,
];

interface ModelInfo {
  id: string;
  pricing: { prompt: string; completion: string };
  supported_voices?: string[];
}

const key = process.env.OPENROUTER_API_KEY;
if (!key) {
  console.error('OPENROUTER_API_KEY is not set (put it in server/.env).');
  process.exit(1);
}
const headers = {
  Authorization: `Bearer ${key}`,
  'Content-Type': 'application/json',
  'X-Title': 'SpeakMock TTS samples',
};

const safeName = (s: string) => s.replace(/[^a-z0-9.-]+/gi, '_');

/** Actual cost from OpenRouter's generation record, if it exposes one. */
async function generationCost(id: string | null): Promise<number | null> {
  if (!id) return null;
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 1500)); // record appears with a delay
    const r = await fetch(`${API}/generation?id=${encodeURIComponent(id)}`, { headers });
    if (r.ok) {
      const j = (await r.json()) as { data?: { total_cost?: number } };
      if (typeof j.data?.total_cost === 'number') return j.data.total_cost;
    }
  }
  return null;
}

async function main() {
  const list = (await (await fetch(`${API}/models?output_modalities=speech`)).json()) as {
    data: ModelInfo[];
  };
  const models = new Map(list.data.map((m) => [m.id, m]));
  await mkdir(OUT, { recursive: true });

  const rows: string[] = [];
  let total = 0;
  // Optional filter: npm run tts:samples -w server -- gemini
  const only = process.argv[2];
  for (const c of CANDIDATES.filter((x) => !only || x.model.includes(only))) {
    const info = models.get(c.model);
    if (!info) {
      console.warn(`skip ${c.model}: not in the OpenRouter speech list`);
      continue;
    }
    for (const voice of c.voices) {
      if (info.supported_voices && !info.supported_voices.includes(voice)) {
        console.warn(`skip ${c.model} ${voice}: voice not supported`);
        continue;
      }
      const file = `${safeName(c.model.split('/')[1])}-${safeName(voice.split(':')[0])}.${c.format ?? 'mp3'}`;
      process.stdout.write(`${c.model} · ${voice} … `);
      const res = await fetch(`${API}/audio/speech`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: c.model,
          voice,
          input: TEXT,
          instructions: INSTRUCTIONS,
          response_format: c.format ?? 'mp3',
        }),
      });
      if (!res.ok) {
        const err = (await res.text()).slice(0, 300);
        console.log(`failed ${res.status}: ${err}`);
        rows.push(`| — | ${c.model} | ${voice} | failed: ${res.status} |`);
        continue;
      }
      const audio = Buffer.from(await res.arrayBuffer());
      await writeFile(join(OUT, file), audio);
      // Price list: per input character for these models.
      const estimate = Number(info.pricing.prompt) * TEXT.length;
      const actual = await generationCost(res.headers.get('x-generation-id'));
      const cost = actual ?? estimate;
      total += cost;
      console.log(
        `${(audio.length / 1024).toFixed(0)} KB, $${cost.toFixed(5)}${actual === null ? ' (estimate)' : ''}`,
      );
      rows.push(
        `| [${file}](${file}) | ${c.model} | ${voice} | $${cost.toFixed(5)}${actual === null ? ' (est.)' : ''} |`,
      );
    }
  }

  // Keep rows of files rendered by earlier (filtered) runs.
  const prev = await readFile(join(OUT, 'README.md'), 'utf8').catch(() => '');
  const fileOf = (row: string) => row.match(/^\| \[([^\]]+)\]/)?.[1];
  const fresh = new Set(rows.map(fileOf));
  const kept = prev.split('\n').filter((r) => r.startsWith('| [') && !fresh.has(fileOf(r)));
  for (const r of kept) total += Number(r.match(/\$([\d.]+)/)?.[1] ?? 0);
  rows.unshift(...kept);
  const md = [
    '# TTS samples',
    '',
    `Text (${TEXT.length} chars): "${TEXT}"`,
    '',
    `Instructions: "${INSTRUCTIONS}"`,
    '',
    '| File | Model | Voice | Cost |',
    '|---|---|---|---|',
    ...rows,
    '',
    `Total: $${total.toFixed(4)}`,
    '',
  ].join('\n');
  await writeFile(join(OUT, 'README.md'), md);
  console.log(`\nTotal $${total.toFixed(4)} → ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
