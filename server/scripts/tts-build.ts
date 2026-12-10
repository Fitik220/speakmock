// Stage 3.5: render every examiner line with the chosen voices.
//
//   npm run tts:build -w server            only new / changed lines
//   npm run tts:build -w server -- --force  everything again
//
// Output: client/public/audio/{voiceId}/{lineId}.mp3 (mono, 64 kbit/s) and
// client/public/audio/manifest.json (lineId → file, duration, text hash).
// A line is re-rendered when its text hash changes.
import { mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mp3Encoder } from '@breezystack/lamejs';
import type { QuestionBank } from '../../shared/src/index.ts';
import { allLines, textHash, type AudioManifest } from '../../client/src/engine/lines.ts';
import type { Line } from '../../client/src/engine/script.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const AUDIO = join(ROOT, 'client/public/audio');
const MANIFEST = join(AUDIO, 'manifest.json');
const API = 'https://openrouter.ai/api/v1';

const MODEL = 'microsoft/mai-voice-2.1';
const VOICES: AudioManifest['voices'] = {
  harry: { label: 'Male · Harry (British)', model: MODEL, voice: 'en-GB-Harry:MAI-Voice-2.1' },
  emily: { label: 'Female · Emily (British)', model: MODEL, voice: 'en-GB-Emily:MAI-Voice-2.1' },
};
const INSTRUCTIONS =
  'Calm, neutral British English IELTS examiner. Clear, moderate pace, friendly but professional. Short natural pause after commas.';
const BITRATE_KBPS = 64;
const CONCURRENCY = 3;
/** About −40 dB. */
const SILENCE_LEVEL = 300;
const RETRIES = 4;

const force = process.argv.includes('--force');
const key = process.env.OPENROUTER_API_KEY;
if (!key) {
  console.error('OPENROUTER_API_KEY is not set (put it in server/.env).');
  process.exit(1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/**
 * Short lines ("Okay.") come padded with silence to ~1.8 s, and the examiner
 * would be late with the next question. Keep only a natural edge.
 */
function trimSilence(pcm: Buffer, rate: number): Buffer {
  const at = (i: number) => Math.abs(pcm.readInt16LE(i * 2));
  const total = Math.floor(pcm.length / 2);
  let first = 0;
  while (first < total && at(first) < SILENCE_LEVEL) first++;
  let last = total - 1;
  while (last > first && at(last) < SILENCE_LEVEL) last--;
  if (first >= last) return pcm;
  const from = Math.max(0, first - Math.round(rate * 0.04));
  const to = Math.min(total, last + Math.round(rate * 0.2));
  return pcm.subarray(from * 2, to * 2);
}

/** Raw 16-bit PCM → MP3 (mono, BITRATE_KBPS). */
function encodeMp3(pcm: Buffer, sampleRate: number): Buffer {
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const enc = new Mp3Encoder(1, sampleRate, BITRATE_KBPS);
  const parts: Uint8Array[] = [];
  for (let i = 0; i < samples.length; i += 1152) {
    const chunk = enc.encodeBuffer(samples.subarray(i, i + 1152));
    if (chunk.length) parts.push(chunk);
  }
  const end = enc.flush();
  if (end.length) parts.push(end);
  return Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.length)));
}

/** POST /audio/speech with retries on rate limits, 5xx and network errors. */
async function render(line: Line, voice: string): Promise<{ pcm: Buffer; rate: number }> {
  let lastErr = '';
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt) await sleep(1000 * 2 ** (attempt - 1));
    try {
      const res = await fetch(`${API}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'X-Title': 'SpeakMock TTS build',
        },
        body: JSON.stringify({
          model: MODEL,
          voice,
          input: line.text,
          instructions: INSTRUCTIONS,
          response_format: 'pcm',
        }),
      });
      if (!res.ok) {
        lastErr = `${res.status} ${(await res.text()).slice(0, 200)}`;
        if (res.status === 429 || res.status >= 500) continue;
        throw new Error(lastErr);
      }
      const type = res.headers.get('content-type') ?? '';
      const rate = Number(/rate=(\d+)/.exec(type)?.[1] ?? 24000);
      if (/channels=(\d+)/.exec(type)?.[1] && !/channels=1\b/.test(type)) {
        throw new Error(`expected mono PCM, got ${type}`);
      }
      const pcm = Buffer.from(await res.arrayBuffer());
      if (pcm.length < 1000) throw new Error(`suspiciously short audio (${pcm.length} bytes)`);
      return { pcm, rate };
    } catch (e) {
      lastErr = (e as Error).message;
      if (lastErr.startsWith('4') && !lastErr.startsWith('429')) break;
    }
  }
  throw new Error(`"${line.id}" failed: ${lastErr}`);
}

async function main() {
  const bank = JSON.parse(
    await readFile(join(ROOT, 'client/src/data/questions.json'), 'utf8'),
  ) as QuestionBank;
  const lines = allLines(bank);
  const models = (await (await fetch(`${API}/models?output_modalities=speech`)).json()) as {
    data: { id: string; pricing: { prompt: string } }[];
  };
  const pricePerChar = Number(models.data.find((m) => m.id === MODEL)?.pricing.prompt ?? 0);

  const manifest: AudioManifest = (await exists(MANIFEST))
    ? JSON.parse(await readFile(MANIFEST, 'utf8'))
    : { version: 1, voices: {}, lines: {} };
  manifest.voices = VOICES;

  // Work list: lines that are new, changed, or whose file is missing.
  const jobs: { voiceId: string; line: Line }[] = [];
  for (const voiceId of Object.keys(VOICES)) {
    await mkdir(join(AUDIO, voiceId), { recursive: true });
    const have = (manifest.lines[voiceId] ??= {});
    // Drop lines that no longer exist.
    const ids = new Set(lines.map((l) => l.id));
    for (const id of Object.keys(have)) {
      if (!ids.has(id)) {
        await rm(join(AUDIO, have[id].file), { force: true });
        delete have[id];
      }
    }
    for (const line of lines) {
      const cur = have[line.id];
      const ok = cur && cur.hash === textHash(line.text) && (await exists(join(AUDIO, cur.file)));
      if (force || !ok) jobs.push({ voiceId, line });
    }
  }
  console.log(
    `${lines.length} lines × ${Object.keys(VOICES).length} voices — ${jobs.length} to render`,
  );

  let done = 0;
  let chars = 0;
  const failures: string[] = [];
  const save = () => writeFile(MANIFEST, JSON.stringify(manifest, null, 1) + '\n');

  async function worker() {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { voiceId, line } = job;
      try {
        const { pcm: raw, rate } = await render(line, VOICES[voiceId].voice);
        const pcm = trimSilence(raw, rate);
        const mp3 = encodeMp3(pcm, rate);
        const file = `${voiceId}/${line.id}.mp3`;
        await writeFile(join(AUDIO, file), mp3);
        manifest.lines[voiceId][line.id] = {
          file,
          durationMs: Math.round((pcm.length / 2 / rate) * 1000),
          hash: textHash(line.text),
        };
        chars += line.text.length;
        if (++done % 25 === 0) {
          await save();
          console.log(`  ${done} done`);
        }
      } catch (e) {
        failures.push((e as Error).message);
        console.warn(`  ! ${voiceId}: ${(e as Error).message}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await save();

  console.log(`\nRendered ${done} files, ${chars} characters.`);
  console.log(`Cost: $${(chars * pricePerChar).toFixed(4)} (${MODEL}, $${pricePerChar}/char)`);
  if (failures.length) {
    console.error(`${failures.length} failed — run again to retry them.`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
