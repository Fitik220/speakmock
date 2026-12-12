import { config } from './config.js';
import { connectDb } from './db.js';
import { createApp } from './app.js';
import { LocalDiskStorage } from './storage/audio.js';
import { createOpenRouterStt } from './providers/stt/openrouter.js';
import { createSttQueue } from './stt/queue.js';
import { createOpenRouterLlm } from './providers/llm/openrouter.js';
import { createScorer } from './scoring/runner.js';
import { createFollowupDecider } from './followup/decide.js';
import { createBudget } from './protect/budget.js';
import { scheduleAudioRetention } from './protect/retention.js';

const storage = new LocalDiskStorage(config.uploadsDir);
const llm = createOpenRouterLlm({
  apiKey: config.openrouterKey,
  providers: config.llmProviders,
  timeoutMs: config.llmTimeoutMs,
});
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
const sttVia = (providers: string[]) =>
  createOpenRouterStt({ apiKey: config.openrouterKey, model: config.sttModel, providers });
const stt = createSttQueue({
  provider: sttVia(config.sttProviders),
  fallback: sttVia(config.sttFallbackProviders),
  onSettled: (sessionId) => void scorer.score(sessionId),
  storage,
  pricePerSec: config.sttPricePerSec,
});

const followups = createFollowupDecider({ llm: fastLlm, model: config.followupModel, stt });

if (!config.openrouterKey)
  console.warn('[server] OPENROUTER_API_KEY is not set — STT and scoring will fail');

const disconnect = await connectDb();
const resumed = await stt.resume();
if (resumed) console.log(`[stt] resumed ${resumed} unfinished transcriptions`);
await scorer.resume();
scheduleAudioRetention(storage, config.audioRetentionDays);

const app = createApp({
  storage,
  stt,
  scorer,
  followups,
  maxTestsPerDay: config.isDevelopment ? Infinity : config.maxTestsPerDay,
  unlimitedUserIds: config.unlimitedUserIds,
  allowRescore: config.isDevelopment,
  markDev: config.isDevelopment,
  keepUserIds: config.keepUserIds,
  allowedOrigins: config.allowedOrigins,
  trustProxy: config.trustProxy,
  budget: createBudget(config.dailyBudgetUsd),
  adminToken: config.adminToken,
});
const server = app.listen(config.port, () => {
  console.log(`[server] listening on http://localhost:${config.port}`);
});

const shutdown = () => {
  server.close();
  void disconnect().finally(() => process.exit(0));
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
