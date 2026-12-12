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
import { createScorer, type Scorer } from '../src/scoring/runner.js';
import { createFollowupDecider } from '../src/followup/decide.js';
import { FOLLOWUPS } from '../src/followup/list.js';
import { FOLLOWUPS as CLIENT_FOLLOWUPS } from '../../client/src/engine/followups.js';
import { ScoreResult } from '../src/models/ScoreResult.js';
import { createSttQueue, type SttQueue } from '../src/stt/queue.js';
import { emptyReason } from '../src/stt/hallucinations.js';
import { SttError, type SttProvider, type SttResult } from '../src/providers/stt/types.js';
import type { LlmRequest, LlmResult } from '../src/providers/llm/types.js';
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

/** Answers both scoring calls for whatever answers are in the prompt. */
async function fakeLlm(req: LlmRequest): Promise<LlmResult> {
  const c = (band: number) => ({ band, rationale: 'You speak.', evidence: ['near the sea'] });
  const refs = [...req.user.matchAll(/^\[(A\d+)\]/gm)].map((m) => m[1]);
  const body = req.system.includes('certified')
    ? { FC: c(6), LR: c(6), GRA: c(5) }
    : {
        answers: refs.map((ref) => ({
          ref,
          mistakes: [{ quote: 'a small town', type: 'vocabulary', fix: 'a tiny town', note: '' }],
          feedback: 'Good.',
          better: 'Better.',
        })),
      };
  return {
    text: JSON.stringify(body),
    usage: {
      model: req.model,
      provider: 'Fake',
      tokensIn: 100,
      tokensOut: 10,
      tokensCached: 0,
      costUsd: 0.001,
    },
  };
}

let mongo: MongoMemoryServer;
let dir: string;
let provider: { transcribe: ReturnType<typeof vi.fn> };
let fallback: { transcribe: ReturnType<typeof vi.fn> };
let llm: { complete: ReturnType<typeof vi.fn> };
let scorer: Scorer;
let stt: SttQueue;
let app: ReturnType<typeof createApp>;

function build(
  maxTestsPerDay = 5,
  over: { unlimitedUserIds?: string[]; allowRescore?: boolean } = {},
  feedbackModel?: string,
) {
  const storage = new LocalDiskStorage(dir);
  scorer = createScorer({
    llm,
    model: 'main',
    fallbackModel: 'backup',
    feedback: feedbackModel ? { model: feedbackModel } : undefined,
    log: () => {},
  });
  stt = createSttQueue({
    provider: provider as unknown as SttProvider,
    fallback: fallback as unknown as SttProvider,
    onSettled: (id) => void scorer.score(id),
    storage,
    pricePerSec: 0.000011,
    backoffMs: () => 1,
    log: () => {},
  });
  const followups = createFollowupDecider({
    llm,
    model: 'main',
    stt,
    sttWaitMs: 300,
    log: () => {},
  });
  const deps = { storage, stt, scorer, followups, maxTestsPerDay, allowedOrigins: [ORIGIN] };
  app = createApp({ ...deps, ...over });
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
  await scorer?.onIdle();
  await Promise.all([
    TestSession.deleteMany({}),
    Answer.deleteMany({}),
    UsageLog.deleteMany({}),
    ScoreResult.deleteMany({}),
  ]);
  fallback = { transcribe: vi.fn().mockRejectedValue(new SttError('down', 503)) };
  llm = { complete: vi.fn(fakeLlm) };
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

describe('silence, fallback provider, unlimited users', () => {
  const setup = async () => {
    const u = user();
    return { u, id: (await createTest(u)).body.id as string };
  };

  it('does not transcribe an answer with under 400 ms of speech', async () => {
    const { u, id } = await setup();
    await uploadAnswer(u, id, { answerId: 'quiet-a1', speechMs: 399 });
    await uploadAnswer(u, id, { answerId: 'spoken-a2', speechMs: 400 });
    await uploadAnswer(u, id, { answerId: 'unknown-a3' });
    await stt.onIdle();
    expect(provider.transcribe).toHaveBeenCalledTimes(2);
    const quiet = await Answer.findOne({ answerId: 'quiet-a1' });
    expect(quiet?.stt).toMatchObject({ status: 'empty', text: '', attempts: 0 });
    const spoken = await Answer.findOne({ answerId: 'spoken-a2' });
    expect(spoken?.stt).toMatchObject({ status: 'done', fillersReliable: true });
  });

  it('uses the fallback once, after every attempt; its fillers are not reliable', async () => {
    provider.transcribe.mockRejectedValue(new SttError('down', 503));
    fallback.transcribe.mockResolvedValue(result({ provider: 'deepinfra' }));
    const { u, id } = await setup();
    await uploadAnswer(u, id, { answerId: 'fallback-a1' });
    await stt.onIdle();
    expect(provider.transcribe).toHaveBeenCalledTimes(3);
    expect(fallback.transcribe).toHaveBeenCalledTimes(1);
    const a = await Answer.findOne({ answerId: 'fallback-a1' });
    expect(a?.stt).toMatchObject({ status: 'done', provider: 'deepinfra', fillersReliable: false });
  });

  it('does not limit listed users', async () => {
    const u = user();
    build(1, { unlimitedUserIds: [u] });
    expect((await createTest(u)).status).toBe(201);
    expect((await createTest(u)).status).toBe(201);
    expect((await createTest(user())).status).toBe(429);
  });
});

describe('scoring', () => {
  const text = 'Um, I live in a small town, uh, near the sea.';
  /** 100 s of speech without long gaps. */
  const long = () =>
    result({
      text,
      words: Array.from({ length: 100 }, (_, i) => ({ word: 'word', start: i, end: i + 0.9 })),
    });
  const score = (u: string, id: string) =>
    request(app)
      .get(`/api/tests/${id}`)
      .set('X-User-Id', u)
      .then((r) => r.body.score);
  const post = (u: string, path: string) =>
    request(app).post(`/api/tests/${path}`).set('X-User-Id', u);
  const idle = async () => {
    await stt.onIdle();
    await new Promise((r) => setTimeout(r, 50));
    await scorer.onIdle();
  };
  async function finished(answers = 1) {
    provider.transcribe.mockResolvedValue(long());
    const u = user();
    const id = (await createTest(u)).body.id as string;
    for (let i = 1; i <= answers; i++) await uploadAnswer(u, id, { answerId: `${id}-a${i}` });
    await idle();
    expect(await score(u, id)).toBeNull();
    expect(llm.complete).not.toHaveBeenCalled(); // not before "finish"
    await post(u, `${id}/finish`);
    await idle();
    return { u, id };
  }

  it('scores a finished test by itself and logs the LLM cost', async () => {
    const { u, id } = await finished();
    const s = await score(u, id);
    expect(s).toMatchObject({
      status: 'done',
      criteria: { FC: { band: 6, evidence: ['near the sea'] }, PR: { estimated: true } },
      reviews: [
        {
          answerId: `${id}-a1`,
          mistakes: [{ quote: 'a small town' }, { quote: 'Um' }, { quote: 'uh' }],
        },
      ],
    });
    expect(await UsageLog.countDocuments({ sessionId: id, kind: 'llm' })).toBe(3); // A, A, B
    expect((await ScoreResult.findOne({ sessionId: id }))?.costUsd).toBeCloseTo(0.003);
    await post(u, `${id}/finish`);
    await idle();
    expect(llm.complete).toHaveBeenCalledTimes(3); // not again
  });

  it('shows the feedback (fast model) before the bands (main model)', async () => {
    build(5, {}, 'fast');
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    llm.complete.mockImplementation(async (req: LlmRequest) => {
      if (req.system.includes('certified')) await gate;
      return fakeLlm(req);
    });
    provider.transcribe.mockResolvedValue(long());
    const u = user();
    const id = (await createTest(u)).body.id as string;
    await uploadAnswer(u, id, { answerId: `${id}-a1` });
    await stt.onIdle();
    await post(u, `${id}/finish`);
    await vi.waitFor(async () => expect((await score(u, id)).reviews).toHaveLength(1));
    const early = await score(u, id);
    expect(early).toMatchObject({ status: 'pending', reviews: [{ answerId: `${id}-a1` }] });
    expect(early.criteria).toBeUndefined();
    release();
    await idle();
    expect(await score(u, id)).toMatchObject({ status: 'done', criteria: { FC: { band: 6 } } });
    const models = llm.complete.mock.calls.map(([req]) => [
      req.system.includes('certified'),
      req.model,
    ]);
    expect(models).toEqual(
      expect.arrayContaining([
        [true, 'main'],
        [false, 'fast'],
      ]),
    );
    expect(models).not.toContainEqual([false, 'main']);
  });

  it('waits for transcription and scores when the last one settles', async () => {
    let release!: (r: SttResult) => void;
    provider.transcribe.mockReturnValue(new Promise<SttResult>((r) => (release = r)));
    const u = user();
    const id = (await createTest(u)).body.id as string;
    await uploadAnswer(u, id, { answerId: 'slow-a1' });
    await post(u, `${id}/finish`);
    expect(await score(u, id)).toEqual({ status: 'pending' });
    expect(llm.complete).not.toHaveBeenCalled();
    release(long());
    await idle();
    expect((await score(u, id)).status).toBe('done');
  });

  it('scores again when an answer arrives late', async () => {
    const { u, id } = await finished();
    await uploadAnswer(u, id, { answerId: `${id}-a2` });
    await idle();
    expect((await score(u, id)).reviews).toHaveLength(2);
  });

  it('reports insufficient speech without calling the LLM', async () => {
    const u = user();
    const id = (await createTest(u)).body.id as string;
    await uploadAnswer(u, id, { answerId: 'short-a1' });
    await post(u, `${id}/finish`);
    await idle();
    expect(await score(u, id)).toMatchObject({ status: 'insufficient', reason: 'speech' });
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it('fails cleanly and can be tried again', async () => {
    llm.complete.mockRejectedValue(new Error('down'));
    const { u, id } = await finished();
    expect((await score(u, id)).status).toBe('failed');
    llm.complete.mockImplementation(fakeLlm);
    await post(u, `${id}/score`);
    await idle();
    expect((await score(u, id)).status).toBe('done');
  });

  it('offers /rescore only in development', async () => {
    const a = await finished();
    expect((await post(a.u, `${a.id}/rescore`)).status).toBe(404);
    build(5, { allowRescore: true });
    const before = llm.complete.mock.calls.length;
    const r = await post(a.u, `${a.id}/rescore`);
    expect(r.body.score.status).toBe('done');
    expect(llm.complete.mock.calls.length).toBe(before + 3);
    expect((await post(user(), `${a.id}/rescore`)).status).toBe(404);
  });
});

describe('POST /api/tests/:id/followup', () => {
  const p3 = { part: 'p3', questionId: 'p3-q1', questionText: 'Why do people travel?' };
  const reply = (body: unknown) =>
    llm.complete.mockImplementation(async (req: LlmRequest) => ({
      ...(await fakeLlm(req)),
      text: typeof body === 'string' ? body : JSON.stringify(body),
    }));
  const ask = (u: string, id: string, answerId: string) =>
    request(app).post(`/api/tests/${id}/followup`).set('X-User-Id', u).send({ answerId });
  async function setup(meta: Record<string, unknown> = {}) {
    const u = user();
    const id = (await createTest(u)).body.id as string;
    await uploadAnswer(u, id, { answerId: `${id}-a1`, ...p3, ...meta });
    return { u, id, a1: `${id}-a1` };
  }

  it('offers the same follow-ups as the client has audio for', () => {
    expect(FOLLOWUPS).toEqual(CLIENT_FOLLOWUPS);
  });

  it('returns the choice and logs its cost; a repeated request is free', async () => {
    reply({ action: 'followup', followupId: 'fu-example' });
    const { u, id, a1 } = await setup();
    const r = await ask(u, id, a1);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ action: 'followup', followupId: 'fu-example' });
    const req = llm.complete.mock.calls[0][0] as LlmRequest;
    expect(req).toMatchObject({ reasoning: false, maxTokens: 50 });
    expect(req.user).toContain('Why do people travel?');
    expect(req.user).toContain('near the sea');
    expect((await ask(u, id, a1)).body).toEqual(r.body);
    expect(llm.complete).toHaveBeenCalledTimes(1);
    await vi.waitFor(async () =>
      expect(await UsageLog.countDocuments({ sessionId: id, purpose: 'followup' })).toBe(1),
    );
  });

  it('may be called before the answer has been uploaded', async () => {
    reply({ action: 'next', followupId: null });
    const u = user();
    const id = (await createTest(u)).body.id as string;
    const pending = ask(u, id, `${id}-a1`).then((r) => r);
    await new Promise((r) => setTimeout(r, 50));
    await uploadAnswer(u, id, { answerId: `${id}-a1`, ...p3 });
    expect((await pending).body).toEqual({ action: 'next', followupId: null });
  });

  it.each([
    ['an invented id', { action: 'followup', followupId: 'fu-made-up' }],
    ['no id', { action: 'followup', followupId: null }],
    ['"next" with an id', { action: 'next', followupId: 'fu-why' }],
  ])('%s means "next"', async (_, body) => {
    reply(body);
    const { u, id, a1 } = await setup();
    expect((await ask(u, id, a1)).body).toEqual({ action: 'next', followupId: null });
  });

  it('never repeats a follow-up used in this test', async () => {
    reply({ action: 'followup', followupId: 'fu-why' });
    const { u, id } = await setup({ questionId: 'followup:fu-why', parentQuestionId: 'p3-q1' });
    expect((await Answer.findOne({ answerId: `${id}-a1` }))?.parentQuestionId).toBe('p3-q1');
    await uploadAnswer(u, id, { answerId: `${id}-a2`, ...p3, questionId: 'p3-q2' });
    expect((await ask(u, id, `${id}-a2`)).body.action).toBe('next');
    expect((llm.complete.mock.calls[0][0] as LlmRequest).user).toContain('Already used: fu-why');
  });

  it('does not ask the LLM about follow-ups, other parts or silence', async () => {
    const { u, id, a1 } = await setup({ questionId: 'followup:fu-why' });
    await uploadAnswer(u, id, { answerId: `${id}-a2` });
    await uploadAnswer(u, id, { answerId: `${id}-a3`, ...p3, speechMs: 10 });
    for (const a of [a1, `${id}-a2`, `${id}-a3`]) {
      expect((await ask(u, id, a)).body.action).toBe('next');
    }
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it('answers 503 if there is no transcript in time, the LLM fails or replies nonsense', async () => {
    const u = user();
    const id = (await createTest(u)).body.id as string;
    expect((await ask(u, id, `${id}-a9`)).status).toBe(503);
    reply('not json');
    const b = await setup();
    expect((await ask(b.u, b.id, b.a1)).status).toBe(503);
    llm.complete.mockRejectedValue(new Error('timeout'));
    const c = await setup();
    expect((await ask(c.u, c.id, c.a1)).status).toBe(503);
  });

  it("does not touch other people's tests", async () => {
    const { id, a1 } = await setup();
    expect((await ask(user(), id, a1)).status).toBe(404);
    const u = user();
    const own = (await createTest(u)).body.id as string;
    expect((await ask(u, own, a1)).body.action).toBe('next');
    expect(llm.complete).not.toHaveBeenCalled();
  });
});
