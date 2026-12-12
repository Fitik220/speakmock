// Copies one finished test from the database into calibration/<case>/ (read only:
// no index or collection is created). expected.json is left for a person to fill.
//   npm run calibration:export -w server -- <sessionId> <caseId>
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { config } from '../src/config.js';
import { inTestOrder } from '../src/scoring/runner.js';

const [sessionId, caseId] = process.argv.slice(2);
if (!/^[0-9a-f]{24}$/.test(sessionId ?? '') || !/^[a-z0-9-]{3,60}$/.test(caseId ?? '')) {
  throw new Error('Usage: calibration:export <sessionId> <caseId>');
}
if (!config.mongoUri) throw new Error('MONGODB_URI is not set.');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const hasDbName = !!config.mongoUri.split('?')[0].split('/')[3];
await mongoose.connect(config.mongoUri, hasDbName ? {} : { dbName: 'speakmock' });
const db = mongoose.connection.db!;
const id = new mongoose.Types.ObjectId(sessionId);
const s = await db.collection('testsessions').findOne({ _id: id });
if (!s) throw new Error('Session not found.');
interface RawAnswer {
  answerId: string;
  createdAt: Date;
  part: string;
  questionId: string;
  questionText: string;
  durationMs: number;
  noResponse: boolean;
  endedBy: string;
  stt?: {
    status?: string;
    text?: string;
    words?: unknown[];
    segments?: unknown[];
    fillersReliable?: boolean;
  };
}
const answers = inTestOrder(
  (await db.collection('answers').find({ sessionId: id }).toArray()) as unknown as RawAnswer[],
);
const score = await db.collection('scoreresults').findOne({ sessionId: id });

const dir = join(fileURLToPath(new URL('../../calibration/', import.meta.url)), caseId);
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, 'answers.json'),
  JSON.stringify(
    {
      mode: s.mode,
      source: `SpeakMock session ${sessionId} (${new Date(s.startedAt).toISOString().slice(0, 10)})`,
      answers: answers.map((a) => ({
        part: a.part,
        question: a.questionText,
        text: a.stt?.text ?? '',
        longTurn: String(a.questionId).startsWith('card:') || undefined,
        followup: String(a.questionId).startsWith('followup:') || undefined,
        words: a.stt?.words ?? [],
        segments: a.stt?.segments ?? [],
        durationMs: a.durationMs,
        status: a.stt?.status === 'done' ? 'done' : a.stt?.status === 'failed' ? 'failed' : 'empty',
        noResponse: a.noResponse,
        endedBy: a.endedBy,
        fillersReliable: a.stt?.fillersReliable ?? false,
      })),
    },
    null,
    2,
  ),
);
const expectedFile = join(dir, 'expected.json');
if (!existsSync(expectedFile)) {
  writeFileSync(
    expectedFile,
    JSON.stringify(
      { FC: null, LR: null, GRA: null, PR: null, overall: null, source: 'fill in: who rated it' },
      null,
      2,
    ),
  );
}
const b = score?.criteria;
console.log(`${answers.length} answers → ${dir}`);
if (b)
  console.log(
    `Stored result (prompt ${score.promptVersion}): FC ${b.FC.band}, LR ${b.LR.band}, GRA ${b.GRA.band}, PR ${b.PR.band}`,
  );
await mongoose.disconnect();
