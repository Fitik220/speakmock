// Calibration: our bands vs an examiner's, on cases in calibration/<case>/.
//   answers.json  { mode, source, note?, wpm?, answers: [{ part, question, text | audio,
//                   longTurn?, followup?, words?, segments?, durationMs?, status?, noResponse? }] }
//   expected.json { FC, LR, GRA, PR, overall, source }  (null = not known)
// Scores with the current prompt; nothing is written to the database.
//
//   npm run calibrate -w server -- [--only a,b] [--label before] [--concurrency 3]
//
// Text-only answers get even word timings (wpm, default 140): the speed and
// pause data the model sees are then made up, and Pronunciation simply follows
// the other three criteria (no recogniser confidence). Audio files are
// transcribed once (OpenRouter, paid) and the transcript is cached next to them.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { createOpenRouterLlm } from '../src/providers/llm/openrouter.js';
import { createOpenRouterStt } from '../src/providers/stt/openrouter.js';
import type { SttResult } from '../src/providers/stt/types.js';
import { PROMPT_VERSION } from '../src/scoring/prompt.js';
import { overallBand } from '../src/scoring/rounding.js';
import { scoreTest, type ScoreAnswer, type TestMode } from '../src/scoring/score.js';

const ROOT = fileURLToPath(new URL('../../calibration/', import.meta.url));
const KEYS = ['FC', 'LR', 'GRA', 'PR'] as const;
type Key = (typeof KEYS)[number];
type Bands = Record<Key, number> & { overall: number };
type Expected = Record<Key | 'overall', number | null> & { source: string };

interface CaseAnswer {
  part: 'p1' | 'p2' | 'p3';
  question: string;
  text?: string;
  audio?: string;
  longTurn?: boolean;
  followup?: boolean;
  words?: { word: string; start: number; end: number }[];
  segments?: { start: number; end: number; avgLogprob?: number | null }[];
  durationMs?: number;
  status?: 'done' | 'empty' | 'failed';
  noResponse?: boolean;
  endedBy?: 'user' | 'silence' | 'timeLimit';
  fillersReliable?: boolean;
}
interface CaseFile {
  mode: TestMode;
  source: string;
  note?: string;
  wpm?: number;
  answers: CaseAnswer[];
}

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const only = arg('only')?.split(',');
const label = arg('label') ?? 'run';
const concurrency = Number(arg('concurrency') ?? 3);

const llm = createOpenRouterLlm({ apiKey: config.openrouterKey, providers: config.llmProviders });
const stt = createOpenRouterStt({
  apiKey: config.openrouterKey,
  model: config.sttModel,
  providers: config.sttProviders,
});
const AUDIO_MIME: Record<string, string> = {
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp4': 'audio/mp4',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

async function transcribe(dir: string, file: string): Promise<SttResult> {
  const cache = join(dir, `${file}.stt.json`);
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8')) as SttResult;
  const r = await stt.transcribe({
    audio: readFileSync(join(dir, file)),
    mimeType: AUDIO_MIME[extname(file).toLowerCase()] ?? 'audio/webm',
    filename: file,
  });
  writeFileSync(cache, JSON.stringify({ ...r, raw: undefined }, null, 2));
  return r;
}

/** Evenly spaced words for a text without timings. */
function timedWords(text: string, wpm: number) {
  const step = 60 / wpm;
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => ({ word, start: i * step, end: i * step + step * 0.8 }));
}

async function inputOf(dir: string, c: CaseFile): Promise<ScoreAnswer[]> {
  const out: ScoreAnswer[] = [];
  for (const [i, a] of c.answers.entries()) {
    let text = a.text ?? '';
    let words = a.words;
    let segments = a.segments ?? [];
    if (a.audio && !a.words) {
      const r = await transcribe(dir, a.audio);
      text = r.text;
      words = r.words;
      segments = r.segments;
    }
    out.push({
      answerId: `c-a${i + 1}`,
      part: a.part,
      questionId: a.longTurn ? 'card:case' : a.followup ? `followup:q${i}` : `q${i}`,
      questionText: a.question,
      endedBy: a.endedBy ?? 'user',
      noResponse: !!a.noResponse,
      status: a.status ?? (text.trim() ? 'done' : 'empty'),
      text,
      words: words ?? timedWords(text, c.wpm ?? 140),
      // Human transcripts keep every um / uh they heard.
      fillersReliable: a.fillersReliable ?? !a.audio,
      segments,
    });
  }
  return out;
}

interface Row {
  id: string;
  mode: TestMode;
  textOnly: boolean;
  expected: Expected;
  ours: Bands | null;
  runs: Record<string, number>[];
  rationales?: Record<string, string>;
  error?: string;
  costUsd: number;
}

async function runCase(id: string): Promise<Row> {
  const dir = join(ROOT, id);
  const c = JSON.parse(readFileSync(join(dir, 'answers.json'), 'utf8')) as CaseFile;
  const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Expected;
  const textOnly = c.answers.every((a) => !a.audio && !a.segments?.length);
  let costUsd = 0;
  const row: Row = { id, mode: c.mode, textOnly, expected, ours: null, runs: [], costUsd: 0 };
  try {
    const r = await scoreTest(
      await inputOf(dir, c),
      {
        llm,
        model: config.llmModel,
        fallbackModel: config.llmFallbackModel,
        onUsage: (u) => (costUsd += u.costUsd ?? 0),
        log: (m) => console.log(`  [${id}] ${m}`),
      },
      c.mode,
    );
    if (r.status === 'done') {
      const b = Object.fromEntries(KEYS.map((k) => [k, r.criteria[k].band])) as Record<Key, number>;
      row.ours = { ...b, overall: overallBand(Object.values(b)) };
      row.runs = r.runs;
      row.rationales = Object.fromEntries(KEYS.map((k) => [k, r.criteria[k].rationale]));
    } else row.error = `insufficient (${r.reason})`;
  } catch (e) {
    row.error = (e as Error).message.slice(0, 120);
  }
  row.costUsd = costUsd;
  console.log(`${id}: ${row.ours ? JSON.stringify(row.ours) : row.error}`);
  return row;
}

const fmt = (n: number | null | undefined) => (n === null || n === undefined ? '–' : String(n));
const sign = (n: number) => (n > 0 ? `+${n}` : String(n));
const r2 = (n: number) => Math.round(n * 100) / 100;

function summary(rows: Row[]) {
  const ok = rows.filter((r) => r.ours);
  const stat = (k: Key | 'overall') => {
    const d = ok.flatMap((r) => (r.expected[k] === null ? [] : [r.ours![k] - r.expected[k]!]));
    if (!d.length) return null;
    return {
      n: d.length,
      mae: r2(d.reduce((a, x) => a + Math.abs(x), 0) / d.length),
      bias: r2(d.reduce((a, x) => a + x, 0) / d.length),
    };
  };
  const same3 = ok.filter((r) => r.ours!.FC === r.ours!.LR && r.ours!.LR === r.ours!.GRA);
  const same4 = same3.filter((r) => r.ours!.PR === r.ours!.FC);
  const spread =
    ok.reduce(
      (a, r) =>
        a +
        Math.max(r.ours!.FC, r.ours!.LR, r.ours!.GRA) -
        Math.min(r.ours!.FC, r.ours!.LR, r.ours!.GRA),
      0,
    ) / (ok.length || 1);
  return {
    cases: rows.length,
    scored: ok.length,
    stats: Object.fromEntries((['overall', ...KEYS] as const).map((k) => [k, stat(k)])),
    halo4: ok.length ? r2(same4.length / ok.length) : null,
    halo3: ok.length ? r2(same3.length / ok.length) : null,
    meanSpread: r2(spread),
    costUsd: r2(rows.reduce((a, r) => a + r.costUsd, 0) * 1000) / 1000,
  };
}

function table(rows: Row[], s: ReturnType<typeof summary>): string {
  const out = [
    `# Calibration — prompt ${PROMPT_VERSION} (${label}), ${new Date().toISOString().slice(0, 16)}`,
    '',
    '| case | mode | expected FC/LR/GRA/PR → overall | ours FC/LR/GRA/PR → overall | Δ overall |',
    '|---|---|---|---|---|',
  ];
  for (const r of rows) {
    const e = r.expected;
    const o = r.ours;
    const exp = `${KEYS.map((k) => fmt(e[k])).join('/')} → ${fmt(e.overall)}`;
    const ours = o ? `${KEYS.map((k) => o[k]).join('/')} → ${o.overall}` : (r.error ?? '');
    const d = o && e.overall !== null ? sign(r2(o.overall - e.overall)) : '–';
    out.push(`| ${r.id}${r.textOnly ? ' (text)' : ''} | ${r.mode} | ${exp} | ${ours} | ${d} |`);
  }
  out.push('', '| | n | MAE | bias (+ = we score higher) |', '|---|---|---|---|');
  for (const [k, v] of Object.entries(s.stats)) {
    out.push(`| ${k} | ${v?.n ?? 0} | ${v ? v.mae : '–'} | ${v ? sign(v.bias) : '–'} |`);
  }
  out.push(
    '',
    `Halo: all 4 criteria equal in ${Math.round((s.halo4 ?? 0) * 100)}% of cases; FC = LR = GRA in ${Math.round((s.halo3 ?? 0) * 100)}%.`,
    `Mean spread of FC/LR/GRA: ${s.meanSpread} bands. Cost: $${s.costUsd}.`,
    'In text-only cases Pronunciation follows the other criteria (no audio).',
  );
  return out.join('\n');
}

async function main() {
  if (!existsSync(ROOT)) throw new Error(`No calibration folder: ${ROOT}`);
  const ids = readdirSync(ROOT, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() &&
        !d.name.startsWith('_') &&
        existsSync(join(ROOT, d.name, 'answers.json')),
    )
    .map((d) => d.name)
    .filter((id) => !only || only.includes(id))
    .sort();
  console.log(`${ids.length} cases, prompt ${PROMPT_VERSION}, model ${config.llmModel}`);
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += concurrency) {
    rows.push(...(await Promise.all(ids.slice(i, i + concurrency).map(runCase))));
  }
  const s = summary(rows);
  const md = table(rows, s);
  console.log(`\n${md}`);
  mkdirSync(join(ROOT, '_results'), { recursive: true });
  const base = join(ROOT, '_results', `${PROMPT_VERSION}-${label}`);
  writeFileSync(
    `${base}.json`,
    JSON.stringify({ promptVersion: PROMPT_VERSION, label, rows, summary: s }, null, 2),
  );
  writeFileSync(`${base}.md`, md);
  console.log(`\nSaved ${base}.md`);
}

await main();
