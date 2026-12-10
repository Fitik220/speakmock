// Shared by every router: the anonymous user, async handlers, errors.
import type { NextFunction, Request, Response } from 'express';
import { isValidObjectId } from 'mongoose';
import { TestSession } from '../models/TestSession.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type UserRequest = Request & { userId: string };

/** Sent to the client as is (app.ts). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Anonymous user: a UUID the client keeps in localStorage. */
export function requireUser(req: Request, res: Response, next: NextFunction) {
  const id = req.get('X-User-Id') ?? '';
  if (!UUID.test(id)) {
    res.status(400).json({ error: 'Missing or invalid X-User-Id header.' });
    return;
  }
  (req as UserRequest).userId = id.toLowerCase();
  next();
}

export const wrap =
  (fn: (req: UserRequest, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req as UserRequest, res).catch(next);

/** The test in the URL, if it belongs to this user. Someone else's test is a plain 404. */
export async function ownSession(req: UserRequest) {
  const id = String(req.params.id);
  if (!isValidObjectId(id)) throw new HttpError(404, 'Test not found.');
  const s = await TestSession.findById(id);
  if (!s || s.userId !== req.userId) throw new HttpError(404, 'Test not found.');
  return s;
}
