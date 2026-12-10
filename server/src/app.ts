import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { healthRouter } from './routes/health.js';
import { historyRouter } from './routes/history.js';
import { HttpError } from './routes/http.js';
import { meRouter } from './routes/me.js';
import { testsRouter, type TestsRouterDeps } from './routes/tests.js';

export interface AppDeps extends TestsRouterDeps {
  clientOrigin: string;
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

  app.use('/api', healthRouter);
  app.use('/api/tests', testsRouter(deps));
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
