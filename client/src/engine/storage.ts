// IndexedDB persistence (idb-keyval): the engine state of the session in
// progress, the last finished session, and every answer's audio Blob.
import { clear, createStore, del, delMany, get, keys, set } from 'idb-keyval';
import type { EngineState } from './machine';

const store = createStore('speakmock', 'kv');
/** Shared with the upload queue (uploads.ts). */
export const idbStore = store;

const CURRENT = 'session:current';
const LAST = 'session:last';
export const blobKey = (answerId: string) => `blob:${answerId}`;

/** Unfinished sessions older than this are not offered for resume. */
export const RESUME_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface SavedSession {
  state: EngineState;
  /** Epoch ms of the last save. */
  savedAt: number;
}

/** Writes are serialized so an older snapshot never overwrites a newer one. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

const safe = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await p;
  } catch {
    return fallback; // private mode / storage disabled: the test still runs, just isn't saved
  }
};

export function saveCurrent(state: EngineState): Promise<void> {
  return serial(() =>
    safe(set(CURRENT, { state, savedAt: Date.now() } satisfies SavedSession, store), undefined),
  );
}

export async function loadCurrent(): Promise<SavedSession | null> {
  const s = await safe(get<SavedSession>(CURRENT, store), undefined);
  if (!s || s.state?.v !== 1) return null;
  return s;
}

/** Drop the unfinished session and its recordings. */
export function discardCurrent(): Promise<void> {
  return serial(async () => {
    const s = await safe(get<SavedSession>(CURRENT, store), undefined);
    await safe(del(CURRENT, store), undefined);
    if (s) await deleteBlobsOf(s.state.sessionId);
  });
}

/** Session finished: it becomes "last" (for Results); the previous one's audio is removed. */
export function saveFinished(state: EngineState): Promise<void> {
  return serial(async () => {
    const prev = await safe(get<SavedSession>(LAST, store), undefined);
    await safe(set(LAST, { state, savedAt: Date.now() } satisfies SavedSession, store), undefined);
    await safe(del(CURRENT, store), undefined);
    if (prev && prev.state.sessionId !== state.sessionId) await deleteBlobsOf(prev.state.sessionId);
  });
}

export async function loadLast(): Promise<SavedSession | null> {
  const s = await safe(get<SavedSession>(LAST, store), undefined);
  return s && s.state?.v === 1 ? s : null;
}

/** The last finished session was deleted: its state, recordings and upload records. */
export function forgetLast(sessionId: string): Promise<void> {
  return serial(async () => {
    const s = await safe(get<SavedSession>(LAST, store), undefined);
    if (s?.state.sessionId === sessionId) await safe(del(LAST, store), undefined);
    await deleteBlobsOf(sessionId);
  });
}

/** "Delete all my data". */
export function clearStorage(): Promise<void> {
  return serial(() => safe(clear(store), undefined));
}

export function saveBlob(answerId: string, blob: Blob): Promise<void> {
  return safe(set(blobKey(answerId), blob, store), undefined);
}

export function loadBlob(key: string): Promise<Blob | undefined> {
  return safe(get<Blob>(key, store), undefined);
}

/** Recordings, upload jobs and the server-id record of a session. */
async function deleteBlobsOf(sessionId: string): Promise<void> {
  const all = await safe(keys<string>(store), [] as string[]);
  const prefixes = [blobKey(`${sessionId}-`), `upload:${sessionId}-`];
  const mine = all.filter(
    (k) =>
      typeof k === 'string' && (prefixes.some((p) => k.startsWith(p)) || k === `srv:${sessionId}`),
  );
  if (mine.length) await safe(delMany(mine, store), undefined);
}
