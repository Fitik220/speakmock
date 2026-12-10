// Routes + background STT against an in-memory MongoDB. The STT provider is a mock.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { LocalDiskStorage } from '../src/storage/audio.js';
import { createSttQueue, type SttQueue } from '../src/stt/queue.js';
import { emptyReason } from '../src/stt/hallucinations.js';
import { SttError, type SttProvider, type SttResult } from '../src/providers/stt/types.js';
import { Answer } from '../src/models/Answer.js';
import { TestSession } from '../src/models/TestSession.js';
import { UsageLog } from '../src/models/UsageLog.js';

const ORIGIN = 'http://localhost:5173';
const AUDIO = Buffer.alloc(4000, 1);

const result = (over: Partial<SttResult> = {}): SttResult => ({
  text: 'Um, I live in a small town, uh, near the sea.',
  words: [
    { word: 'Um,', start: 0, end: 0.4 },
    { word: 'I', start: 0.6, end: 0.7 },
  ],
  segments: [
    {
      text: 'Um, I live in a small town, uh, near the sea.',
      start: 0,
      end: 3,
      avgLogprob: -0.2,
      noSpeechProb: 0.01,
    },
  ],
  durationSec: 3,
  provider: 'groq',
  model: 'openai/whisper-large-v3-turbo',
  costUsd: 0.000111,
  billedSeconds: 10,
  raw: {},
  ...over,
});

let mongo: MongoMemoryServer;
let dir: string;
let provider: { transcribe: ReturnType<typeof vi.fn> };
let stt: SttQueue;
let app: ReturnType<typeof createApp>;

function build(maxTestsPerDay = 5) {
  const storage = new LocalDiskStorage(dir);
  stt = createSttQueue({
    provider: provider as unknown as SttProvider,
    storage,
    pricePerSec: 0.000011,
    backoffMs: () => 1,
    log: () => {},
  });
  app = createApp({ storage, stt, maxTestsPerDay, clientOrigin: ORIGIN });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('test'));
  dir = await mkdtemp(join(tmpdir(), 'speakmock-uploads-'));
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all([TestSession.deleteMany({}), Answer.deleteMany({}), UsageLog.deleteMany({})]);
  provider = { transcribe: vi.fn().mockResolvedValue(result()) };
  build();
});

const user = () => randomUUID();

async function createTest(userId: string, over: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/tests')
    .set('X-User-Id', userId)
    .send({
      clientSessionId: `s${randomUUID().slice(0, 12)}`,
      mode: 'full',
      practiceMode: true,
      part2CardId: 'journey',
      voice: 'harry',
      ...over,
    });
}

function uploadAnswer(
  userId: string,
  testId: string,
  meta: Record<string, unknown>,
  audio: Buffer | null = AUDIO,
  type = 'audio/webm;codecs=opus',
) {
  const req = request(app)
    .post(`/api/tests/${testId}/answers`)
    .set('X-User-Id', userId)
    .field(
      'meta',
      JSON.stringify({
        part: 'p1',
        questionId: 'p1-intro-name',
        questionText: "What's your full name?",
        durationMs: 3000,
        endedBy: 'user',
        repeatsUsed: 0,
        ...meta,
      }),
    );
  return audio ? req.attach('audio', audio, { filename: 'a.webm', contentType: type }) : req;
}

describe('anonymous user', () => {
  it('rejects requests without a valid X-User-Id', async () => {
    const r1 = await request(app)
      .post('/api/tests')
      .send({ clientSessionId: 'sabcdef', mode: 'full' });
    expect(r1.status).toBe(400);
    const r2 = await request(app).post('/api/tests').set('X-User-Id', 'not-a-uuid').send({});
    expect(r2.status).toBe(400);
  });

  it('only shows a test to its owner', async () => {
    const u = user();
    const { body } = await createTest(u);
    expect((await request(app).get(`/api/tests/${body.id}`).set('X-User-Id', user())).status).toBe(
      404,
    );
    expect((await request(app).get(`/api/tests/${body.id}`).set('X-User-Id', u)).status).toBe(200);
  });

  it('sends CORS headers only for the client origin', async () => {
    const ok = await request(app).get('/api/health').set('Origin', ORIGIN);
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
    const other = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(other.headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });
});

describe('POST /api/tests', () => {
  it('creates a session and is idempotent on clientSessionId', async () => {
    const u = user();
    const first = await createTest(u, { clientSessionId: 'sfixed123' });
    expect(first.status).toBe(201);
    const again = await createTest(u, { clientSessionId: 'sfixed123' });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(await TestSession.countDocuments()).toBe(1);
  });

  it('limits tests per day by user → 429 with a readable message', async () => {
    build(2);
    const u = user();
    expect((await createTest(u)).status).toBe(201);
    expect((await createTest(u)).status).toBe(201);
    const r = await createTest(u);
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/all 2 tests for today/);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('limits tests per day by IP as well (new user id, same machine)', async () => {
    build(2);
    await createTest(user());
    await createTest(user());
    expect((await createTest(user())).status).toBe(429);
  });

  it('does not count a repeated create (resume after a network error) against the limit', async () => {
    build(1);
    const u = user();
    expect((await createTest(u, { clientSessionId: 'sretry1' })).status).toBe(201);
    expect((await createTest(u, { clientSessionId: 'sretry1' })).status).toBe(200);
  });
});

describe('POST /api/tests/:id/answers', () => {
  it('accepts audio with 202 and transcribes it in the background', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    const r = await uploadAnswer(u, t.id, { answerId: `${t.id}-a1` });
    expect(r.status).toBe(202);
    expect(r.body.answer.stt.status).toBe('pending');
    await stt.onIdle();

    const { body } = await request(app).get(`/api/tests/${t.id}`).set('X-User-Id', u);
    expect(body.answers).toHaveLength(1);
    expect(body.answers[0].stt).toMatchObject({ status: 'done', provider: 'groq', attempts: 1 });
    expect(body.answers[0].stt.text).toContain('Um,');
    expect(body.answers[0].stt.words[0]).toEqual({ word: 'Um,', start: 0, end: 0.4 });
    expect(body.answers[0].stt.segments[0]).toMatchObject({ avgLogprob: -0.2, noSpeechProb: 0.01 });
    const call = provider.transcribe.mock.calls[0][0];
    expect(call.mimeType).toBe('audio/webm');
    expect(call.audio.equals(AUDIO)).toBe(true);
  });

  it('is idempotent on answerId: a repeated upload is not stored or transcribed twice', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    const [a, b] = await Promise.all([
      uploadAnswer(u, t.id, { answerId: 'sdup-a1' }),
      uploadAnswer(u, t.id, { answerId: 'sdup-a1' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 202]);
    const c = await uploadAnswer(u, t.id, { answerId: 'sdup-a1' });
    expect(c.status).toBe(200);
    expect(c.body.duplicate).toBe(true);
    await stt.onIdle();
    expect(await Answer.countDocuments()).toBe(1);
    expect(provider.transcribe).toHaveBeenCalledTimes(1);
  });

  it('stores a no-response answer without audio and without STT', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    const r = await uploadAnswer(
      u,
      t.id,
      { answerId: 'snone-a1', noResponse: true, durationMs: 0 },
      null,
    );
    expect(r.status).toBe(202);
    expect(r.body.answer).toMatchObject({ noResponse: true, stt: { status: 'empty' } });
    await stt.onIdle();
    expect(provider.transcribe).not.toHaveBeenCalled();
  });

  it('accepts webm, ogg and mp4; rejects other types with 415', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    for (const [i, type] of ['audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].entries()) {
      expect((await uploadAnswer(u, t.id, { answerId: `stype-a${i}` }, AUDIO, type)).status).toBe(
        202,
      );
    }
    const bad = await uploadAnswer(u, t.id, { answerId: 'stype-bad' }, AUDIO, 'audio/mpeg');
    expect(bad.status).toBe(415);
    expect(bad.body.error).toMatch(/Unsupported audio type/);
  });

  it('rejects recordings over 10 MB with 413', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    const r = await uploadAnswer(
      u,
      t.id,
      { answerId: 'sbig-a1' },
      Buffer.alloc(10 * 1024 * 1024 + 1),
    );
    expect(r.status).toBe(413);
    expect(await Answer.countDocuments()).toBe(0);
  });
});

describe('STT queue', () => {
  async function oneAnswer() {
    const u = user();
    const { body: t } = await createTest(u);
    await uploadAnswer(u, t.id, { answerId: `${t.id}-a1` });
    await stt.onIdle();
    return { u, t, a: (await Answer.findOne({ answerId: `${t.id}-a1` }))! };
  }

  it('retries server errors and succeeds on the 3rd attempt', async () => {
    provider.transcribe
      .mockRejectedValueOnce(new SttError('502 bad gateway', 502))
      .mockRejectedValueOnce(new SttError('network: reset', 0))
      .mockResolvedValueOnce(result());
    const { a } = await oneAnswer();
    expect(a.stt).toMatchObject({ status: 'done', attempts: 3 });
  });

  it('waits Retry-After on 429', async () => {
    provider.transcribe
      .mockRejectedValueOnce(new SttError('429 rate limited', 429, 30))
      .mockResolvedValueOnce(result());
    const t0 = Date.now();
    const { a } = await oneAnswer();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(25);
    expect(a.stt).toMatchObject({ status: 'done', attempts: 2 });
  });

  it('gives up after 3 attempts → failed; retry endpoint queues it again', async () => {
    provider.transcribe.mockRejectedValue(new SttError('503 unavailable', 503));
    const { u, t, a } = await oneAnswer();
    expect(a.stt).toMatchObject({ status: 'failed', attempts: 3 });
    expect(a.stt?.error).toMatch(/503/);

    provider.transcribe.mockResolvedValue(result());
    const r = await request(app)
      .post(`/api/tests/${t.id}/answers/${a.answerId}/retry`)
      .set('X-User-Id', u);
    expect(r.status).toBe(202);
    await stt.onIdle();
    expect((await Answer.findById(a._id))!.stt).toMatchObject({ status: 'done', attempts: 1 });
  });

  it('does not retry client errors (400)', async () => {
    provider.transcribe.mockRejectedValue(new SttError('400 bad audio', 400));
    const { a } = await oneAnswer();
    expect(a.stt).toMatchObject({ status: 'failed', attempts: 1 });
  });

  it('marks hallucinations as empty', async () => {
    provider.transcribe.mockResolvedValue(
      result({
        text: ' Thank you for watching!',
        durationSec: 2,
        segments: [{ text: 'Thank you for watching!', start: 0, end: 2, noSpeechProb: 0.3 }],
      }),
    );
    const { a } = await oneAnswer();
    expect(a.stt).toMatchObject({ status: 'empty', error: 'filtered: knownPhrase' });
  });

  it('logs usage: reported cost, or an estimate from STT_PRICE_PER_SEC', async () => {
    await oneAnswer();
    provider.transcribe.mockResolvedValue(result({ costUsd: null, durationSec: 20 }));
    await oneAnswer();
    const logs = await UsageLog.find().sort({ createdAt: 1 }).lean();
    expect(logs.map((l) => [l.kind, l.costUsd, l.costIsEstimate])).toEqual([
      ['stt', 0.000111, false],
      ['stt', 20 * 0.000011, true],
    ]);
  });

  it('picks up unfinished answers after a restart', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    provider.transcribe.mockImplementation(() => new Promise(() => {})); // "server died" mid-request
    await uploadAnswer(u, t.id, { answerId: 'srestart-a1' });
    provider.transcribe = vi.fn().mockResolvedValue(result());
    build(); // new process, new queue
    expect(await stt.resume()).toBe(1);
    await stt.onIdle();
    expect((await Answer.findOne({ answerId: 'srestart-a1' }))!.stt?.status).toBe('done');
  });
});

describe('finish', () => {
  it('marks the session finished', async () => {
    const u = user();
    const { body: t } = await createTest(u);
    const r = await request(app).post(`/api/tests/${t.id}/finish`).set('X-User-Id', u);
    expect(r.body.status).toBe('finished');
    expect((await TestSession.findById(t.id))!.finishedAt).toBeInstanceOf(Date);
  });
});

describe('hallucination filter', () => {
  const seg = (noSpeechProb: number, text = 'x') => ({ text, start: 0, end: 1, noSpeechProb });
  it.each([
    ['', [], 'blank'],
    ['  ...  ', [], 'blank'],
    ['I like it.', [seg(0.9), seg(0.7)], 'noSpeech'],
    ['Thanks for watching.', [seg(0.1)], 'knownPhrase'],
    ['you', [seg(0.1)], 'knownPhrase'],
    ['Thank you.', [seg(0)], 'knownPhrase'], // real Groq result for silence (3 s and 12 s)
    ['Thank you. Thank you.', [seg(0, 'Thank you.'), seg(0, ' Thank you.')], 'knownPhrase'],
  ])('"%s" is empty', (text, segments, reason) => {
    expect(emptyReason({ text, segments })).toBe(reason);
  });
  it.each([
    ['I like it.', [seg(0.9), seg(0.1)]],
    ['Um, I think, uh, yes.', [seg(0.2)]],
    ['I live by the sea. Thank you.', [seg(0, 'I live by the sea.'), seg(0, 'Thank you.')]],
  ])('"%s" stays', (text, segments) => {
    expect(emptyReason({ text, segments })).toBeNull();
  });
});
