import { fileURLToPath } from 'node:url';
// Environment, read once. Secrets (OPENROUTER_API_KEY, MONGODB_URI) are never logged.
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isFinite(n) ? n : fallback;
};
const str = (v: string | undefined, fallback: string) => (v?.trim() ? v.trim() : fallback);

export const config = {
  port: num(process.env.SERVER_PORT || process.env.PORT, 3001),
  isProduction: process.env.NODE_ENV === 'production',
  clientOrigin: str(process.env.CLIENT_ORIGIN, 'http://localhost:5173'),
  mongoUri: process.env.MONGODB_URI?.trim() ?? '',
  openrouterKey: process.env.OPENROUTER_API_KEY?.trim() ?? '',
  sttModel: str(process.env.STT_MODEL, 'openai/whisper-large-v3-turbo'),
  sttProviders: str(process.env.STT_PROVIDERS, 'groq,deepinfra')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  sttPricePerSec: num(process.env.STT_PRICE_PER_SEC, 0.000011),
  llmModel: str(process.env.LLM_MODEL, 'deepseek/deepseek-v4.1-flash'),
  maxTestsPerDay: num(process.env.MAX_TESTS_PER_DAY, 5),
  uploadsDir: str(process.env.UPLOADS_DIR, fileURLToPath(new URL('../uploads', import.meta.url))),
};
