import { config } from './config.js';
import { connectDb } from './db.js';
import { createApp } from './app.js';
import { LocalDiskStorage } from './storage/audio.js';
import { createOpenRouterStt } from './providers/stt/openrouter.js';
import { createSttQueue } from './stt/queue.js';

const storage = new LocalDiskStorage(config.uploadsDir);
const stt = createSttQueue({
  provider: createOpenRouterStt({
    apiKey: config.openrouterKey,
    model: config.sttModel,
    providers: config.sttProviders,
  }),
  storage,
  pricePerSec: config.sttPricePerSec,
});

if (!config.openrouterKey) console.warn('[server] OPENROUTER_API_KEY is not set — STT will fail');

const disconnect = await connectDb();
const resumed = await stt.resume();
if (resumed) console.log(`[stt] resumed ${resumed} unfinished transcriptions`);

const app = createApp({
  storage,
  stt,
  maxTestsPerDay: config.maxTestsPerDay,
  clientOrigin: config.clientOrigin,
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
