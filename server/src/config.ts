import { fileURLToPath } from 'node:url';
// Environment, read once. Secrets (OPENROUTER_API_KEY, MONGODB_URI) are never logged.
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) ? n : fallback;
};
const str = (v: string | undefined, fallback: string) => (v?.trim() ? v.trim() : fallback);
const list = (v: string | undefined, fallback: string) =>
  str(v, fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  port: num(process.env.SERVER_PORT || process.env.PORT, 3001),
  isProduction: process.env.NODE_ENV === 'production',
  /** Set by `npm run dev` (.env.development). Unset NODE_ENV is NOT development. */
  isDevelopment: process.env.NODE_ENV === 'development',
  clientOrigin: str(process.env.CLIENT_ORIGIN, 'http://localhost:5173'),
  mongoUri: process.env.MONGODB_URI?.trim() ?? '',
  openrouterKey: process.env.OPENROUTER_API_KEY?.trim() ?? '',
  sttModel: str(process.env.STT_MODEL, 'openai/whisper-large-v3-turbo'),
  sttProviders: list(process.env.STT_PROVIDERS, 'groq'),
  /** Tried once, only after every attempt on sttProviders failed. */
  sttFallbackProviders: list(process.env.STT_FALLBACK_PROVIDERS, 'deepinfra'),
  sttPricePerSec: num(process.env.STT_PRICE_PER_SEC, 0.000011),
  llmModel: str(process.env.LLM_MODEL, 'deepseek/deepseek-v4.1-flash'),
  llmFallbackModel: str(process.env.LLM_FALLBACK_MODEL, 'deepseek/deepseek-v4-flash'),
  /** Preferred order: a steady provider keeps the prompt cache and the bands stable. */
  llmProviders: list(process.env.LLM_PROVIDERS, 'fireworks,deepinfra,together'),
  maxTestsPerDay: num(process.env.MAX_TESTS_PER_DAY, 5),
  /** User ids the daily limit does not apply to. */
  unlimitedUserIds: list(process.env.DEV_UNLIMITED_USER_IDS, '').map((s) => s.toLowerCase()),
  /** Real people who use a development server: never marked or purged as isDev. */
  keepUserIds: list(process.env.KEEP_USER_IDS, '').map((s) => s.toLowerCase()),
  /** No new tests once the last 24 hours cost more than this (UsageLog). 0 = no limit. */
  dailyBudgetUsd: num(process.env.DAILY_BUDGET_USD, 2),
  /** Recordings are deleted after this many days; transcripts and bands stay. */
  audioRetentionDays: num(process.env.AUDIO_RETENTION_DAYS, 30),
  /** GET /api/admin/stats needs it in X-Admin-Token. Empty = no admin route. */
  adminToken: process.env.ADMIN_TOKEN?.trim() ?? '',
  uploadsDir: str(process.env.UPLOADS_DIR, fileURLToPath(new URL('../uploads', import.meta.url))),
};
