// Stage 8a: budget fuse, rate limits, input validation, audio retention, admin
// stats, and the Part 1 transcript endpoint.
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppDeps } from '../src/app.js';
import { Answer } from '../src/models/Answer.js';
import { ScoreResult } from '../src/models/ScoreResult.js';
import { TestSession } from '../src/models/TestSession.js';
import { UsageLog } from '../src/models/UsageLog.js';
import { LocalDiskStorage } from '../src/storage/audio.js';
import { createBudget, CAPACITY_MESSAGE } from '../src/protect/budget.js';
import { deleteOldAudio } from '../src/protect/retention.js';
import type { SettledAnswer } from '../src/stt/queue.js';

let mongo: MongoMemoryServer;
let dir: string;
let storage: LocalDiskStorage;
let app: ReturnType<typeof createApp>;
let settled: SettledAnswer | null = null;

function build(over: Partial<AppDeps> = {}) {
  const idle = { enqueue: async () => {}, score: async () => {}, decide: async () => null };
  const stt = { ...idle, waitFor: async () => settled };
  app = createApp({
    storage,
    stt: stt as unknown as AppDeps['stt'],
    scorer: idle as unknown as AppDeps['scorer'],
    followups: idle as unknown as AppDeps['followups'],
    maxTestsPerDay: 50,
    allowedOrigins: ['http://localhost:5173'],
    ...over,
  });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('protect'));
  dir = await mkdtemp(join(tmpdir(), 'speakmock-protect-'));
  storage = new LocalDiskStorage(dir);
}, 120_000);
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await Promise.all(
    [TestSession, Answer, ScoreResult, UsageLog].map((m) =>
      (m as typeof TestSession).deleteMany({}),
    ),
  );
  settled = null;
  build();
});

const user = randomUUID();
const create = (body: Record<string, unknown> = {}, who = user) =>
  request(app)
    .post('/api/tests')
    .set('X-User-Id', who)
    .send({ clientSessionId: `c${randomUUID().slice(0, 10)}`, mode: 'full', ...body });

describe('daily budget', () => {
  it('stops new tests once the last 24 hours cost more than the budget', async () => {
    build({ budget: createBudget(2) });
    expect((await request(app).get('/api/status')).body).toEqual({ acceptingTests: true });
    expect((await create()).status).toBe(201);

    await UsageLog.create([
      { kind: 'stt', costUsd: 1.5 },
      { kind: 'llm', costUsd: 0.6 },
      { kind: 'llm', costUsd: 5, createdAt: new Date(Date.now() - 25 * 3_600_000) },
    ]);
    build({ budget: createBudget(2) }); // a fresh cache
    const r = await create();
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ error: CAPACITY_MESSAGE, code: 'capacity' });
    expect((await request(app).get('/api/status')).body).toEqual({ acceptingTests: false });
  });

  it('0 means no limit', async () => {
    await UsageLog.create({ kind: 'llm', costUsd: 100 });
    build({ budget: createBudget(0) });
    expect((await create()).status).toBe(201);
  });
});

describe('input validation', () => {
  it('rejects bad bodies with a short reason', async () => {
    expect((await create({ mode: 'p4' })).body.error).toBe('Invalid mode.');
    expect((await create({ clientSessionId: 'a b' })).body.error).toBe('Invalid clientSessionId.');
    expect((await create({ voice: 'x'.repeat(200) })).status).toBe(400);
    const { id } = (await create()).body as { id: string };
    const meta = { answerId: 'ans-000001', part: 'p1', questionId: 'q', noResponse: true };
    const send = (m: unknown) =>
      request(app)
        .post(`/api/tests/${id}/answers`)
        .set('X-User-Id', user)
        .field('meta', JSON.stringify(m));
    expect((await send({ ...meta, part: 'p9' })).body.error).toBe('Invalid part.');
    expect((await send({ ...meta, durationMs: -1 })).body.error).toBe('Invalid durationMs.');
    expect((await send({ ...meta, endedBy: 'boredom' })).status).toBe(400);
    expect((await send(meta)).status).toBe(202);
    const fin = await request(app)
      .post(`/api/tests/${id}/finish`)
      .set('X-User-Id', user)
      .send({ durationMs: 'long' });
    expect(fin.status).toBe(400);
  });
});

describe('rate limits', () => {
  it('limits new tests per IP', async () => {
    build({ rateLimitScale: 0.05 }); // 1 new test per hour
    expect((await create()).status).toBe(201);
    const r = await create();
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/Too many new tests/);
    expect(r.headers['ratelimit-policy']).toBeDefined();
  });
});

describe('Part 1 transcript', () => {
  it('waits for the transcript of an answer of this test', async () => {
    const { id } = (await create()).body as { id: string };
    const ask = () =>
      request(app)
        .post(`/api/tests/${id}/transcript`)
        .set('X-User-Id', user)
        .send({ answerId: 'occ-0001' });
    expect((await ask()).body).toEqual({ status: 'timeout', text: '' });
    settled = {
      answerId: 'occ-0001',
      sessionId: id,
      part: 'p1',
      questionId: 'p1-intro-occupation',
      questionText: '',
      status: 'done',
      text: 'I work in a bank.',
    };
    expect((await ask()).body).toEqual({ status: 'done', text: 'I work in a bank.' });
    settled = { ...settled, sessionId: new mongoose.Types.ObjectId().toString() };
    expect((await ask()).status).toBe(404);
    const other = await request(app)
      .post(`/api/tests/${id}/transcript`)
      .set('X-User-Id', randomUUID())
      .send({ answerId: 'occ-0001' });
    expect(other.status).toBe(404);
  });
});

describe('audio retention', () => {
  it('deletes recordings older than the limit, keeps transcripts and bands', async () => {
    const s = await TestSession.create({ clientSessionId: 'ret-0001', userId: user, mode: 'p1' });
    const day = 24 * 3_600_000;
    const mk = async (answerId: string, ageDays: number) =>
      Answer.create({
        answerId,
        sessionId: s._id,
        part: 'p1',
        questionId: 'q',
        audioPath: await storage.save(s.id, answerId, 'webm', Buffer.alloc(2000)),
        mimeType: 'audio/webm',
        createdAt: new Date(Date.now() - ageDays * day),
        stt: { status: 'done', text: 'hello there' },
      });
    await mk('old-00001', 31);
    await mk('new-00001', 2);
    expect(await deleteOldAudio(storage, 30)).toBe(1);
    expect(await readdir(join(dir, s.id))).toEqual(['new-00001.webm']);
    const old = await Answer.findOne({ answerId: 'old-00001' }).lean();
    expect(old).toMatchObject({ audioPath: '', stt: { text: 'hello there' } });
    expect(old?.audioDeletedAt).toBeInstanceOf(Date);
    const r = await request(app)
      .get(`/api/tests/${s.id}/answers/old-00001/audio`)
      .set('X-User-Id', user);
    expect(r.status).toBe(410);
    expect(r.body.error).toBe('Recording no longer available.');
    expect(await deleteOldAudio(storage, 30)).toBe(0);
  });

  it('answers 410 when the file is gone with the disk (restart on Render Free)', async () => {
    const s = await TestSession.create({ clientSessionId: 'ret-0002', userId: user, mode: 'p1' });
    await Answer.create({
      answerId: 'lost-0001',
      sessionId: s._id,
      part: 'p1',
      questionId: 'q',
      audioPath: `${s.id}/lost-0001.webm`, // never written
      mimeType: 'audio/webm',
      stt: { status: 'done', text: 'hello there' },
    });
    const r = await request(app)
      .get(`/api/tests/${s.id}/answers/lost-0001/audio`)
      .set('X-User-Id', user);
    expect(r.status).toBe(410);
  });
});

describe('CORS origins', () => {
  it('lets in exact origins and "*" patterns, nothing else', async () => {
    // Pasted with a trailing slash: still matches the browser's Origin.
    build({ allowedOrigins: ['https://speakmock.vercel.app/', 'https://speakmock-*.vercel.app'] });
    const from = async (origin: string) =>
      (await request(app).get('/api/health').set('Origin', origin)).headers[
        'access-control-allow-origin'
      ];
    expect(await from('https://speakmock.vercel.app')).toBe('https://speakmock.vercel.app');
    expect(await from('https://speakmock-git-dev-me.vercel.app')).toBe(
      'https://speakmock-git-dev-me.vercel.app',
    );
    expect(await from('https://evil.example')).toBeUndefined();
    expect(await from('https://speakmock-x.vercel.app.evil.example')).toBeUndefined();
  });
});

describe('admin stats', () => {
  it('needs the token, and is absent without one', async () => {
    expect((await request(app).get('/api/admin/stats')).status).toBe(404);
    build({ adminToken: 'secret-token' });
    expect((await request(app).get('/api/admin/stats').set('X-Admin-Token', 'nope')).status).toBe(
      404,
    );

    const s = await TestSession.create({
      clientSessionId: 'adm-0001',
      userId: user,
      mode: 'full',
      status: 'finished',
    });
    const c = (band: number) => ({ band, rationale: '' });
    await ScoreResult.create({
      sessionId: s._id,
      status: 'done',
      criteria: { FC: c(6), LR: c(6), GRA: c(5), PR: c(6) },
    });
    await TestSession.create({
      clientSessionId: 'adm-0002',
      userId: user,
      mode: 'p1',
      startedAt: new Date(Date.now() - 3 * 86_400_000),
    });
    await UsageLog.create([
      { kind: 'stt', costUsd: 0.01 },
      { kind: 'llm', costUsd: 0.02 },
    ]);
    const r = await request(app).get('/api/admin/stats').set('X-Admin-Token', 'secret-token');
    expect(r.status).toBe(200);
    expect(r.body.day).toMatchObject({
      tests: { started: 1, finished: 1 },
      costUsd: { total: 0.03, stt: 0.01, llm: 0.02 },
      averageBand: 6,
      errors: { scoring: 0, transcription: 0 },
    });
    expect(r.body.week.tests.started).toBe(2);
  });
});
