// Everything we store about the anonymous user.
import { Router } from 'express';
import { deleteSessions } from '../history/delete.js';
import { TestSession } from '../models/TestSession.js';
import type { AudioStorage } from '../storage/audio.js';
import { requireUser, wrap } from './http.js';
import { forgetOwners } from './tests.js';

export function meRouter({ storage }: { storage: AudioStorage }): Router {
  const r = Router();
  r.use(requireUser);

  r.delete(
    '/',
    wrap(async (req, res) => {
      const sessions = await TestSession.find({ userId: req.userId }, { _id: 1 }).lean();
      const ids = sessions.map((s) => s._id);
      forgetOwners(ids.map(String));
      const deleted = await deleteSessions(ids, storage, { keepLimit: true });
      res.json({ deleted: deleted.sessions });
    }),
  );

  return r;
}
