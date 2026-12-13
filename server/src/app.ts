import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { healthRouter } from './routes/health.js';
import { historyRouter } from './routes/history.js';
import { HttpError } from './routes/http.js';
import { meRouter } from './routes/me.js';
import { testsRouter, type TestsRouterDeps } from './routes/tests.js';
import { adminRouter } from './routes/admin.js';
import { createLimiters } from './protect/limits.js';

export interface AppDeps extends Omit<TestsRouterDeps, 'limiters'> {
  /** Exact origins, or patterns with "*" for one part of a host name. */
  allowedOrigins: string[];
  /** Proxies in front of the server (express "trust proxy"). */
  trustProxy?: number;
  adminToken?: string;
  /** Multiplies every rate limit (tests). */
  rateLimitScale?: number;
}

const escapeRe = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

/** CORS origin check: exact origins, or "*" standing for one part of a host name. */
export function originMatcher(allowed: string[]): (string | RegExp)[] {
  return allowed
    .map((o) => o.replace(/\/+$/, ''))
    .map((o) =>
      o.includes('*') ? new RegExp(`^${o.split('*').map(escapeRe).join('[a-z0-9-]+')}$`, 'i') : o,
    );
}

export function createApp(deps: AppDeps) {
  const app = express();
  // Behind proxies on hosting (Render, plus the Vercel rewrite): req.ip = the real client.
  app.set('trust proxy', deps.trustProxy ?? 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: originMatcher(deps.allowedOrigins),
      allowedHeaders: ['Content-Type', 'X-User-Id', 'Range'],
      exposedHeaders: ['Retry-After', 'Content-Range', 'Accept-Ranges'],
    }),
  );
  app.use(express.json({ limit: '50kb' }));
  // Per-user data: never kept by a CDN or browser cache (Vercel adds "public" otherwise).
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const limiters = createLimiters(deps.rateLimitScale);
  app.use('/api', limiters.all);
  app.use('/api', healthRouter);
  // Start shows "at capacity" before anyone presses Start.
  app.get('/api/status', (_req, res, next) => {
    (deps.budget?.open() ?? Promise.resolve(true))
      .then((open) => res.json({ acceptingTests: open }))
      .catch(next);
  });
  app.use('/api/tests', testsRouter({ ...deps, limiters }));
  app.use('/api/admin', adminRouter(deps.adminToken ?? ''));
  app.use('/api/history', historyRouter());
  app.use('/api/me', meRouter(deps));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });
  // Last resort: never leak stack traces. (Express needs all 4 arguments.)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (err as { status?: number }).status;
    if (err instanceof HttpError || (status && status >= 400 && status < 500)) {
      res.status(status!).json({ error: (err as Error).message });
      return;
    }
    console.error('[server]', err);
    res.status(500).json({ error: 'Something went wrong on our side.' });
  });
  return app;
}
