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
  clientOrigin: string;
  adminToken?: string;
  /** Multiplies every rate limit (tests). */
  rateLimitScale?: number;
}

export function createApp(deps: AppDeps) {
  const app = express();
  // Behind one proxy on hosting (Render/Railway): req.ip = the real client.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: deps.clientOrigin,
      allowedHeaders: ['Content-Type', 'X-User-Id', 'Range'],
      exposedHeaders: ['Retry-After', 'Content-Range', 'Accept-Ranges'],
    }),
  );
  app.use(express.json({ limit: '50kb' }));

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
