// Removes test sessions made while developing (isDev: true) with their answers,
// audio, results and usage logs. Always shows the list and asks first.
//
//   npm run db:purge-dev -w server                      list, ask, delete
//   npm run db:purge-dev -w server -- --mark id1,id2    mark older sessions as isDev
//   npm run db:purge-dev -w server -- --unmark id1      take the mark back
//
// Users listed in KEEP_USER_IDS are real people: never marked, never deleted.
import { createInterface } from 'node:readline/promises';
import { isValidObjectId } from 'mongoose';
import { config } from '../src/config.js';
import { connectDb } from '../src/db.js';
import { deleteSessions } from '../src/history/delete.js';
import { Answer } from '../src/models/Answer.js';
import { TestSession } from '../src/models/TestSession.js';
import { LocalDiskStorage } from '../src/storage/audio.js';

const args = process.argv.slice(2);
const unknown = args.find((a) => a.startsWith('-') && a !== '--mark' && a !== '--unmark');
if (unknown) throw new Error(`Unknown option ${unknown}`);

function idsAfter(flag: string): string[] | null {
  const i = args.indexOf(flag);
  if (i < 0) return null;
  const ids = (args[i + 1] ?? '').split(',').filter(Boolean);
  const bad = ids.filter((id) => !isValidObjectId(id));
  if (!ids.length || bad.length) throw new Error(`${flag} needs session ids. Invalid: ${bad}`);
  return ids;
}

async function confirm(question: string, word: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Closed input (no console) is a "no".
  const closed = new Promise<string>((r) => rl.once('close', () => r('')));
  const reply = await Promise.race([rl.question(`${question} Type "${word}" to go on: `), closed]);
  rl.close();
  return reply.trim() === word;
}

async function show(filter: object) {
  const list = await TestSession.find(filter).sort({ startedAt: 1 }).lean();
  for (const s of list) {
    const answers = await Answer.countDocuments({ sessionId: s._id });
    console.log(
      `  ${s._id}  ${s.startedAt.toISOString().slice(0, 16)}  user ${s.userId.slice(0, 8)}…  ` +
        `${s.mode.padEnd(4)}  ${s.status.padEnd(9)}  ${answers} answers`,
    );
  }
  return list;
}

const notKept = { userId: { $nin: config.keepUserIds } };

async function setMark(ids: string[], isDev: boolean) {
  const filter = { _id: { $in: ids }, ...(isDev ? notKept : {}) };
  const list = await show(filter);
  const skipped = ids.filter((id) => !list.some((s) => String(s._id) === id));
  if (skipped.length) console.log(`Not found, or of a kept user: ${skipped.join(', ')}`);
  if (!list.length) return;
  if (!(await confirm(`Set isDev = ${isDev} for ${list.length} sessions?`, 'yes'))) {
    console.log('Nothing changed.');
    return;
  }
  const r = await TestSession.updateMany(filter, { $set: { isDev } });
  console.log(`Updated ${r.modifiedCount}.`);
}

async function purge() {
  console.log('Development sessions:');
  const list = await show({ isDev: true, ...notKept });
  if (!list.length) {
    console.log('  none');
    return;
  }
  const question = `Delete these ${list.length} sessions for good, with answers, audio, results and usage logs?`;
  if (!(await confirm(question, `delete ${list.length}`))) {
    console.log('Nothing deleted.');
    return;
  }
  // Exactly the sessions shown, even if new ones have appeared since.
  const d = await deleteSessions(
    list.map((s) => s._id),
    new LocalDiskStorage(config.uploadsDir),
    { usage: true },
  );
  console.log(
    `Deleted: ${d.sessions} sessions, ${d.answers} answers, ${d.audio} recordings, ` +
      `${d.results} results, ${d.usage} usage logs. ` +
      `Sessions left: ${await TestSession.countDocuments()}.`,
  );
}

const mark = idsAfter('--mark');
const unmark = idsAfter('--unmark');
const disconnect = await connectDb();
try {
  if (mark) await setMark(mark, true);
  else if (unmark) await setMark(unmark, false);
  else await purge();
} finally {
  await disconnect();
}
