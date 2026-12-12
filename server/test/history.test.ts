// History, recordings, deletion. Who may see what is the main point here.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { QuestionBank } from '../../shared/src/index.js';
import { createApp, type AppDeps } from '../src/app.js';
import { recurringIssues, type IssueSource } from '../src/history/issues.js';
import { part1TopicOf } from '../src/history/topics.js';
import { Answer } from '../src/models/Answer.js';
import { ScoreResult } from '../src/models/ScoreResult.js';
import { SpentTest } from '../src/models/SpentTest.js';
import { TestSession } from '../src/models/TestSession.js';
import { UsageLog } from '../src/models/UsageLog.js';
import { LocalDiskStorage } from '../src/storage/audio.js';
import { inputKey } from '../src/scoring/runner.js';

const AUDIO = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
let mongo: MongoMemoryServer;
let dir: string;
let storage: LocalDiskStorage;
let app: ReturnType<typeof createApp>;

function build(over: Partial<AppDeps> = {}) {
  const idle = { enqueue: async () => {}, score: async () => {}, decide: async () => null };
  app = createApp({
    storage,
    stt: idle as unknown as AppDeps['stt'],
    scorer: idle as unknown as AppDeps['scorer'],
    followups: idle as unknown as AppDeps['followups'],
    maxTestsPerDay: 50,
    allowedOrigins: ['http://localhost:5173'],
    ...over,
  });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('history'));
  dir = await mkdtemp(join(tmpdir(), 'speakmock-history-'));
  storage = new LocalDiskStorage(dir);
}, 120_000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await Promise.all(
    [TestSession, Answer, ScoreResult, UsageLog, SpentTest].map((m) =>
      (m as typeof TestSession).deleteMany({}),
    ),
  );
  build();
});

const as = (userId: string) => ({
  get: (path: string) => request(app).get(path).set('X-User-Id', userId),
  post: (path: string, body = {}) => request(app).post(path).set('X-User-Id', userId).send(body),
  del: (path: string) => request(app).delete(path).set('X-User-Id', userId),
});

type Bands = [number, number, number, number];
let minute = 0;
/** A finished, scored test with one recording. Later calls are later tests. */
async function seed(
  userId: string,
  o: {
    mode?: string;
    bands?: Bands | null;
    card?: string;
    questions?: string[];
    tag?: string;
  } = {},
) {
  const startedAt = new Date(Date.now() - 3_600_000 + ++minute * 1000);
  const s = await TestSession.create({
    clientSessionId: `s${randomUUID().slice(0, 12)}`,
    userId,
    ip: '10.0.0.1',
    mode: (o.mode ?? 'full') as 'full',
    part2CardId: o.card ?? 'p2-uniform',
    status: 'finished',
    startedAt,
    finishedAt: new Date(startedAt.getTime() + 600_000),
  });
  const answerId = `${s.clientSessionId}-a1`;
  const audioPath = await storage.save(s.id, answerId, 'webm', AUDIO);
  const questions = o.questions ?? ['p1-maps-1', 'p2-uniform-r1'];
  for (const [i, questionId] of questions.entries()) {
    await Answer.create({
      answerId: i ? `${answerId}x${i}` : answerId,
      sessionId: s._id,
      part: questionId.slice(0, 2) as 'p1',
      questionId,
      questionText: 'Q',
      audioPath: i ? '' : audioPath,
      mimeType: i ? '' : 'audio/webm;codecs=opus',
      noResponse: i > 0,
      stt: { status: i ? 'empty' : 'done', text: 'he go home' },
    });
  }
  if (o.bands !== null) {
    const [FC, LR, GRA, PR] = (o.bands ?? [6, 6, 6, 6]).map((band) => ({ band, rationale: '' }));
    const mistakes = [
      { quote: 'he go', type: 'grammar', tag: o.tag ?? 'subject-verb', fix: 'he goes', note: '' },
    ];
    await ScoreResult.create({
      sessionId: s._id,
      status: 'done',
      criteria: { FC, LR, GRA, PR },
      reviews: [{ answerId, mistakes, upgrades: [], feedback: '', better: '' }],
      inputKey: inputKey(await Answer.find({ sessionId: s._id })),
    });
  }
  await UsageLog.create({ sessionId: s._id, kind: 'stt', model: 'm', costUsd: 0.001 });
  return { id: s.id as string, answerId, audio: `/api/tests/${s.id}/answers/${answerId}/audio` };
}

describe('GET /api/history', () => {
  it('lists only my tests, newest first, with bands', async () => {
    const [me, other] = [randomUUID(), randomUUID()];
    await seed(other);
    const a = await seed(me, { bands: [5, 6, 6, 6] });
    const b = await seed(me, { mode: 'p1', bands: null });
    const { body } = await as(me).get('/api/history');
    expect(body.tests.map((t: { id: string }) => t.id)).toEqual([b.id, a.id]);
    expect(body.tests[0]).toMatchObject({ mode: 'p1', part2CardId: '', overall: null });
    expect(body.tests[1]).toMatchObject({
      mode: 'full',
      status: 'finished',
      part2CardId: 'p2-uniform',
      durationMs: 600_000,
      overall: 6,
      criteria: { FC: 5, LR: 6, GRA: 6, PR: 6 },
    });
  });

  it('counts recurring issues over the last 5 full tests', async () => {
    const me = randomUUID();
    await seed(me, { tag: 'articles' });
    await seed(me, { tag: 'articles' }); // both too old
    for (let i = 0; i < 5; i++) await seed(me);
    await seed(me, { mode: 'p1', tag: 'plurals' });
    const { body } = await as(me).get('/api/history');
    expect(body.issues).toEqual([
      { tag: 'subject-verb', count: 5, tests: 5, example: { quote: 'he go', fix: 'he goes' } },
    ]);
  });

  it('is empty for a new user', async () => {
    expect((await as(randomUUID()).get('/api/history')).body).toEqual({ tests: [], issues: [] });
    expect((await request(app).get('/api/history')).status).toBe(400);
  });
});

describe('GET /api/history/used-topics', () => {
  it('returns what was really asked, latest first', async () => {
    const me = randomUUID();
    await seed(me, {
      card: 'p2-uniform',
      questions: ['p1-intro-name', 'p1-job-1', 'p1-maps-1', 'p2-x'],
    });
    await seed(me, { card: 'p2-great-party', questions: ['p1-tea-coffee-3'] }); // left in Part 1
    await seed(me, { card: 'p2-long-wait', mode: 'p3', questions: ['p3-long-wait-patience-1'] });
    expect((await as(me).get('/api/history/used-topics')).body).toEqual({
      part1Topics: ['p1-tea-coffee', 'p1-job', 'p1-maps'],
      part2Cards: ['p2-long-wait', 'p2-uniform'],
    });
  });

  it('finds the topic of every Part 1 question in the bank', () => {
    const file = new URL('../../client/src/data/questions.json', import.meta.url);
    const bank = JSON.parse(readFileSync(file, 'utf8')) as QuestionBank;
    for (const t of bank.part1Topics)
      for (const q of t.questions) expect(part1TopicOf(q.id)).toBe(t.id);
    for (const q of bank.part1Intro) expect(part1TopicOf(q.id)).toBeNull();
  });
});

describe('recordings', () => {
  it('are served to the owner, whole or by range', async () => {
    const me = randomUUID();
    const t = await seed(me);
    const whole = await as(me).get(t.audio);
    expect(whole.status).toBe(200);
    expect(whole.headers['content-type']).toBe('audio/webm');
    expect(whole.headers['accept-ranges']).toBe('bytes');
    expect(whole.headers['cache-control']).toContain('no-store');
    expect(Buffer.compare(whole.body, AUDIO)).toBe(0);

    const part = await as(me).get(t.audio).set('Range', 'bytes=100-199');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 100-199/1000');
    expect(Buffer.compare(part.body, AUDIO.subarray(100, 200))).toBe(0);
    const tail = await as(me).get(t.audio).set('Range', 'bytes=-10');
    expect(tail.headers['content-range']).toBe('bytes 990-999/1000');
    expect((await as(me).get(t.audio).set('Range', 'bytes=5000-')).status).toBe(416);
  });

  it('404 for an answer without audio', async () => {
    const me = randomUUID();
    const t = await seed(me);
    expect((await as(me).get(t.audio.replace(t.answerId, `${t.answerId}x1`))).status).toBe(404);
  });
});

describe("somebody else's test", () => {
  it('cannot be seen, played or deleted', async () => {
    const [owner, stranger] = [randomUUID(), randomUUID()];
    const t = await seed(owner);
    const mine = await seed(stranger);
    expect((await as(stranger).get(`/api/tests/${t.id}`)).status).toBe(404);
    const audio = await as(stranger).get(t.audio);
    expect(audio.status).toBe(404);
    expect(audio.headers['content-type']).toContain('json');
    // Not through a test of their own either.
    const mixed = `/api/tests/${mine.id}/answers/${t.answerId}/audio`;
    expect((await as(stranger).get(mixed)).status).toBe(404);
    expect((await request(app).get(t.audio)).status).toBe(400);
    expect((await as(stranger).del(`/api/tests/${t.id}`)).status).toBe(404);
    await as(stranger).del('/api/me');
    expect((await as(owner).get(t.audio)).status).toBe(200);
    expect((await as(owner).get('/api/history')).body.tests).toHaveLength(1);
  });
});

describe('previous result', () => {
  it('is the last scored full test before this one', async () => {
    const me = randomUUID();
    const first = await seed(me, { bands: [5, 5, 5, 5] });
    await seed(me, { mode: 'p1', bands: [9, 9, 9, 9] });
    await seed(me, { bands: null });
    const last = await seed(me, { bands: [6, 5, 5, 6] });
    expect((await as(me).get(`/api/tests/${first.id}`)).body.previous).toBeNull();
    expect((await as(me).get(`/api/tests/${last.id}`)).body).toMatchObject({
      score: { status: 'done', overall: 5.5 },
      previous: { overall: 5, criteria: { FC: 5, PR: 5 } },
    });
  });
});

describe('deleting', () => {
  it('removes one attempt with its answers, audio and result', async () => {
    const me = randomUUID();
    const [a, b] = [await seed(me), await seed(me)];
    expect((await as(me).del(`/api/tests/${a.id}`)).status).toBe(200);
    expect((await as(me).get(`/api/tests/${a.id}`)).status).toBe(404);
    expect((await as(me).get(b.audio)).status).toBe(200);
    expect(await Answer.countDocuments({ sessionId: a.id })).toBe(0);
    expect(await ScoreResult.countDocuments()).toBe(1);
    expect(await readdir(dir)).not.toContain(a.id);
  });

  it('removes everything of the user, and only of the user', async () => {
    const [me, other] = [randomUUID(), randomUUID()];
    const mine = [await seed(me), await seed(me)];
    const theirs = await seed(other);
    expect((await as(me).del('/api/me')).body).toEqual({ deleted: 2 });
    expect((await as(me).get('/api/history')).body.tests).toEqual([]);
    const files = await readdir(dir);
    mine.forEach((t) => expect(files).not.toContain(t.id));
    expect(files).toContain(theirs.id);
    expect(await Answer.countDocuments()).toBe(2);
  });

  it('does not give the day’s tests back', async () => {
    build({ maxTestsPerDay: 2 });
    const me = randomUUID();
    await seed(me);
    await seed(me);
    await as(me).del('/api/me');
    const r = await as(me).post('/api/tests', { clientSessionId: 'snew12345', mode: 'full' });
    expect(r.status).toBe(429);
  });
});

describe('isDev', () => {
  const create = async (body = {}, userId: string = randomUUID()) => {
    const clientSessionId = `s${randomUUID().slice(0, 12)}`;
    await as(userId).post('/api/tests', { clientSessionId, mode: 'full', ...body });
    return (await TestSession.findOne({ clientSessionId }))!.isDev;
  };
  it('is set on a development server or with ?devtest, never for kept users', async () => {
    expect(await create()).toBe(false);
    expect(await create({ devTest: true })).toBe(true);
    const real = randomUUID();
    build({ markDev: true, keepUserIds: [real] });
    expect(await create()).toBe(true);
    expect(await create({ devTest: true }, real)).toBe(false);
  });
});

describe('recurringIssues', () => {
  type Tagged = [tag: string | undefined, quote: string, type?: string];
  const test = (items: Tagged[], fillers = 0, per100 = 0): IssueSource =>
    ({
      reviews: [
        {
          mistakes: items.map(([tag, quote, type = 'grammar']) => ({ tag, quote, type, fix: 'f' })),
        },
      ],
      metrics: { total: { fillers, fillersPer100: per100 }, summary: { topFillers: ['um', 'uh'] } },
    }) as unknown as IssueSource;

  it('takes the top 3 with the latest example', () => {
    const r = recurringIssues([
      test([
        ['articles', 'new'],
        ['plurals', 'p'],
        ['plurals', 'p'],
        ['past-tense', 't'],
      ]),
      test([
        ['articles', 'old'],
        ['articles', 'old'],
        ['past-tense', 't'],
        ['word-order', 'w'],
      ]),
      test([
        ['word-choice', 'c'],
        ['word-choice', 'c'],
      ]),
    ]);
    expect(r.map((x) => [x.tag, x.count, x.tests])).toEqual([
      ['articles', 3, 2],
      ['past-tense', 2, 2],
      ['plurals', 2, 1],
    ]);
    expect(r[0].example.quote).toBe('new');
  });

  it('skips untagged, "other", pronunciation and single mistakes', () => {
    const items: Tagged[] = [
      [undefined, 'x'],
      ['other', 'x'],
      ['word-choice', 'x', 'pronunciation'],
    ];
    expect(recurringIssues([test([...items, ...items, ['articles', 'once']])])).toEqual([]);
  });

  it('counts fillers only where there were too many', () => {
    expect(recurringIssues([test([['filler-overuse', 'um', 'filler']], 12, 3)])).toEqual([]);
    expect(recurringIssues([test([], 40, 9)])[0]).toMatchObject({
      tag: 'filler-overuse',
      count: 40,
      example: { quote: 'um, uh' },
    });
  });
});
