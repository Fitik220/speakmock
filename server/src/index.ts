import express from 'express';
import { healthRouter } from './routes/health.js';

const app = express();
const port = Number(process.env.SERVER_PORT || process.env.PORT || 3001);

app.use(express.json());
app.use('/api', healthRouter);

app.listen(port, () => {
  console.log(`[server] listening on http://localhost:${port}`);
});
