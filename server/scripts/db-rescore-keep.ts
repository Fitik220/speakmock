// Scores the finished tests of the people in KEEP_USER_IDS again with the
// current prompt (mistake tags, new calibration). Transcripts are not touched;
// the old result is replaced. Shows the list and asks first.
//
//   npm run db:rescore-keep -w server
import { createInterface } from 'node:readline/promises';
import { config } from '../src/config.js';
import { connectDb } from '../src/db.js';
import { bandsOf } from '../src/history/summary.js';
import { ScoreResult } from '../src/models/ScoreResult.js';
import { TestSession } from '../src/models/TestSession.js';
import { createOpenRouterLlm } from '../src/providers/llm/openrouter.js';
import { PROMPT_VERSION } from '../src/scoring/prompt.js';
import { createScorer } from '../src/scoring/runner.js';

const bandsText = (c: Parameters<typeof bandsOf>[0]) => {
  const b = bandsOf(c);
  return b
    ? `${b.criteria.FC}/${b.criteria.LR}/${b.criteria.GRA}/${b.criteria.PR} → ${b.overall}`
    : '—';
};

async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Closed input (no console) is a "no".
  const closed = new Promise<string>((r) => rl.once('close', () => r('')));
  const reply = await Promise.race([rl.question(`${question} Type "yes" to go on: `), closed]);
  rl.close();
  return reply.trim() === 'yes';
}

if (!config.keepUserIds.length) throw new Error('KEEP_USER_IDS is empty.');
const disconnect = await connectDb();
try {
  const sessions = await TestSession.find({
    userId: { $in: config.keepUserIds },
    status: 'finished',
  }).lean();
  const before = await ScoreResult.find({ sessionId: { $in: sessions.map((s) => s._id) } }).lean();
  console.log(`Finished tests of KEEP_USER_IDS (to be scored with prompt ${PROMPT_VERSION}):`);
  for (const s of sessions) {
    const r = before.find((x) => x.sessionId.equals(s._id));
    console.log(
      `  ${String(s._id)}  ${s.startedAt.toISOString().slice(0, 16)}  ${s.mode.padEnd(4)}  ` +
        `${bandsText(r?.criteria)}  (prompt ${r?.promptVersion || '—'})`,
    );
  }
  if (!sessions.length || !(await confirm(`Score these ${sessions.length} tests again?`))) {
    console.log('Nothing changed.');
  } else {
    const llm = createOpenRouterLlm({
      apiKey: config.openrouterKey,
      providers: config.llmProviders,
      timeoutMs: config.llmTimeoutMs,
    });
    // Same split as the server: bands on the main model, feedback on the fast one.
    const fastLlm = createOpenRouterLlm({
      apiKey: config.openrouterKey,
      providers: config.followupProviders,
    });
    const scorer = createScorer({
      llm,
      model: config.llmModel,
      fallbackModel: config.llmFallbackModel,
      feedback: { llm: fastLlm, model: config.feedbackModel },
      reasoning: config.llmReasoning,
    });
    for (const s of sessions) {
      await scorer.score(String(s._id), { force: true });
      const r = await ScoreResult.findOne({ sessionId: s._id }).lean();
      const tags = (r?.reviews ?? []).flatMap((x) => x.mistakes).filter((m) => m.tag).length;
      console.log(
        `  ${String(s._id)}: ${r?.status} ${bandsText(r?.criteria)}, ${tags} tagged mistakes, ` +
          `$${(r?.costUsd ?? 0).toFixed(4)}`,
      );
    }
  }
} finally {
  await disconnect();
}
