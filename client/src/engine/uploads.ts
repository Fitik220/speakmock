// Upload queue, persisted in IndexedDB: every answer goes to the server right
// after it is recorded; failures are retried with a pause and when the browser
// comes back online. The test never waits for it.
//
// Keys: upload:<answerId> (answers), upload:<sessionId>-finish, srv:<sessionId>
// (server id + how to create the session if the first attempt was offline).
import { create } from 'zustand';
import { get, keys, set, update } from 'idb-keyval';
import type { Answer } from '@shared/index';
import { api, ApiError, type CreateTestBody } from '../api/client';
import { idbStore, loadBlob } from './storage';

export type UploadState = 'queued' | 'uploading' | 'done' | 'failed';

interface JobBase {
  key: string;
  clientSessionId: string;
  createdAt: number;
  attempts: number;
  state: UploadState;
  error: string;
}
interface AnswerJob extends JobBase {
  kind: 'answer';
  answer: Answer;
}
interface FinishJob extends JobBase {
  kind: 'finish';
  /** Test time without pauses. */
  durationMs?: number;
}
type Job = AnswerJob | FinishJob;

interface ServerSessionRecord {
  serverId: string | null;
  create: CreateTestBody;
  /** Creating it failed for good (e.g. daily limit) — uploads cannot proceed. */
  error?: string;
}

/** Pause before the next try: 2 s, 5 s, 15 s, 30 s, then every 60 s. */
const BACKOFF_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

// ── UI state ────────────────────────────────────────────────────────────
interface UploadsStore {
  /** answerId → state */
  byAnswer: Record<string, { state: UploadState; error: string }>;
}
export const useUploads = create<UploadsStore>(() => ({ byAnswer: {} }));

function show(job: Job) {
  if (job.kind !== 'answer') return;
  useUploads.setState((s) => ({
    byAnswer: { ...s.byAnswer, [job.answer.id]: { state: job.state, error: job.error } },
  }));
}

// ── server session id ───────────────────────────────────────────────────
type SessionListener = (clientSessionId: string, serverId: string) => void;
const listeners = new Set<SessionListener>();
/** Called when a session created late (after an offline start) gets its server id. */
export function onServerSession(fn: SessionListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const srvKey = (clientSessionId: string) => `srv:${clientSessionId}`;

export async function registerSession(
  clientSessionId: string,
  body: CreateTestBody,
  serverId: string | null,
): Promise<void> {
  // Keeps a server id found earlier (Resume of a session created late).
  await safe(
    update<ServerSessionRecord>(
      srvKey(clientSessionId),
      (old) => ({ serverId: serverId ?? old?.serverId ?? null, create: body }),
      idbStore,
    ),
  );
}

/** Server id for a client session; creates the session if the first try failed. */
async function serverIdFor(clientSessionId: string): Promise<string> {
  const rec = await safe(get<ServerSessionRecord>(srvKey(clientSessionId), idbStore));
  if (!rec) throw new ApiError('Unknown test session.', 404);
  if (rec.serverId) return rec.serverId;
  if (rec.error) throw new ApiError(rec.error, 409);
  try {
    const { id } = await api.createTest(rec.create);
    await safe(set(srvKey(clientSessionId), { ...rec, serverId: id }, idbStore));
    listeners.forEach((fn) => fn(clientSessionId, id));
    return id;
  } catch (e) {
    // The daily limit won't clear in a minute: show it instead of retrying forever.
    if (e instanceof ApiError && (!e.retryable || e.status === 429)) {
      await safe(set(srvKey(clientSessionId), { ...rec, error: e.message }, idbStore));
      throw new ApiError(e.message, 409);
    }
    throw e;
  }
}

// ── queue ───────────────────────────────────────────────────────────────
const safe = async <T>(p: Promise<T>): Promise<T | undefined> => {
  try {
    return await p;
  } catch {
    return undefined;
  }
};

async function putIfAbsent(job: Job): Promise<boolean> {
  let added = false;
  await safe(
    update<Job>(
      job.key,
      (old) => {
        if (old) return old;
        added = true;
        return job;
      },
      idbStore,
    ),
  );
  return added;
}

async function save(job: Job) {
  await safe(set(job.key, job, idbStore));
  show(job);
}

/** Queue an answer (idempotent: the same answer is queued once). */
export async function enqueueAnswer(answer: Answer): Promise<void> {
  const job: AnswerJob = {
    kind: 'answer',
    key: `upload:${answer.id}`,
    clientSessionId: answer.sessionId,
    createdAt: Date.now(),
    attempts: 0,
    state: 'queued',
    error: '',
    answer,
  };
  if (await putIfAbsent(job)) show(job);
  void pump();
}

/** Tell the server the test is over (after the answers queued before it). */
export async function enqueueFinish(clientSessionId: string, durationMs: number): Promise<void> {
  await putIfAbsent({
    kind: 'finish',
    key: `upload:${clientSessionId}-finish`,
    clientSessionId,
    createdAt: Date.now(),
    attempts: 0,
    state: 'queued',
    error: '',
    durationMs,
  });
  void pump();
}

/** "Failed — retry" for an upload. */
export async function retryUpload(answerId: string): Promise<void> {
  const job = await safe(get<Job>(`upload:${answerId}`, idbStore));
  if (!job || job.state !== 'failed') return;
  const srv = await safe(get<ServerSessionRecord>(srvKey(job.clientSessionId), idbStore));
  if (srv?.error)
    await safe(set(srvKey(job.clientSessionId), { ...srv, error: undefined }, idbStore));
  await save({ ...job, state: 'queued', attempts: 0, error: '' });
  void pump();
}

async function run(job: Job): Promise<void> {
  const testId = await serverIdFor(job.clientSessionId);
  if (job.kind === 'finish') {
    await api.finish(testId, job.durationMs);
    return;
  }
  const a = job.answer;
  const noResponse = !!a.noResponse;
  let blob: Blob | null = null;
  if (!noResponse) {
    blob = (await loadBlob(a.blobKey)) ?? null;
    if (!blob) throw new ApiError('The recording is no longer on this device.', 410);
  }
  await api.uploadAnswer(
    testId,
    {
      answerId: a.id,
      part: a.part,
      questionId: a.questionId,
      questionText: a.questionText,
      parentQuestionId: a.parentQuestionId,
      durationMs: a.durationMs,
      speechMs: a.speechMs,
      endedBy: a.endedBy,
      repeatsUsed: a.repeatsUsed,
      noResponse,
    },
    blob,
    a.mimeType || blob?.type || 'audio/webm',
  );
}

let pumping: Promise<void> | null = null;
let retryTimer: number | undefined;
/** pump() was called while a pass was running: that pass may have missed the new job. */
let pumpAgain = false;
/** Deleting data: nothing may be sent or written back meanwhile. */
let held = 0;

/** Runs `fn` with the queue stopped (after the request in progress, if any). */
export async function withUploadsHeld<T>(fn: () => Promise<T>): Promise<T> {
  held++;
  try {
    await pumping;
    return await fn();
  } finally {
    held--;
    void pump();
  }
}

/** Work through the queue, oldest first, one request at a time. */
export function pump(): Promise<void> {
  if (held) return pumping ?? Promise.resolve();
  if (pumping) {
    pumpAgain = true;
    return pumping;
  }
  pumpAgain = false;
  window.clearTimeout(retryTimer);
  pumping = (async () => {
    while (!held) {
      const all = (await safe(keys<string>(idbStore))) ?? [];
      const jobs: Job[] = [];
      for (const k of all) {
        if (typeof k !== 'string' || !k.startsWith('upload:')) continue;
        const j = await safe(get<Job>(k, idbStore));
        if (j?.state === 'queued' || j?.state === 'uploading') jobs.push(j);
      }
      if (!jobs.length) return;
      jobs.sort((a, b) => a.createdAt - b.createdAt);
      const job = jobs[0];
      await save({ ...job, state: 'uploading' });
      try {
        await run(job);
        await save({ ...job, state: 'done', error: '' });
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError((e as Error).message, 0);
        const attempts = job.attempts + 1;
        if (!err.retryable) {
          await save({ ...job, state: 'failed', attempts, error: err.message });
          continue; // next job
        }
        // Keep the order: wait and try this job again (or sooner, when online).
        await save({ ...job, state: 'queued', attempts, error: err.message });
        const wait = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
        retryTimer = window.setTimeout(() => void pump(), wait);
        return;
      }
    }
  })().finally(() => {
    pumping = null;
    if (pumpAgain) void pump();
  });
  return pumping;
}

/** Startup: show the state of stored jobs and continue unfinished ones. */
export async function initUploads(): Promise<void> {
  const all = (await safe(keys<string>(idbStore))) ?? [];
  for (const k of all) {
    if (typeof k !== 'string' || !k.startsWith('upload:')) continue;
    const j = await safe(get<Job>(k, idbStore));
    if (j) show(j.state === 'uploading' ? { ...j, state: 'queued' } : j);
  }
  void pump();
}

/** Server id of a client session, if it has one yet. */
export async function knownServerId(clientSessionId: string): Promise<string | null> {
  const rec = await safe(get<ServerSessionRecord>(srvKey(clientSessionId), idbStore));
  return rec?.serverId ?? null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void pump());
}
