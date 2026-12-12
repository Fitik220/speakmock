// Recordings are kept AUDIO_RETENTION_DAYS; transcripts and bands stay.
import { Answer } from '../models/Answer.js';
import type { AudioStorage } from '../storage/audio.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export async function deleteOldAudio(
  storage: AudioStorage,
  days: number,
  now = Date.now(),
): Promise<number> {
  const old = await Answer.find(
    { audioPath: { $ne: '' }, createdAt: { $lt: new Date(now - days * DAY_MS) } },
    { audioPath: 1 },
  ).lean();
  let n = 0;
  for (const a of old) {
    await storage.delete(a.audioPath);
    await Answer.updateOne(
      { _id: a._id },
      { $set: { audioPath: '', audioDeletedAt: new Date(now) } },
    );
    n++;
  }
  return n;
}

/** At start, then once a day. Returns a stop function. */
export function scheduleAudioRetention(
  storage: AudioStorage,
  days: number,
  log: (m: string) => void = (m) => console.log(`[retention] ${m}`),
): () => void {
  const run = () =>
    deleteOldAudio(storage, days)
      .then((n) => n && log(`deleted ${n} recordings older than ${days} days`))
      .catch((e: Error) => log(`failed: ${e.message}`));
  void run();
  const timer = setInterval(() => void run(), DAY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
