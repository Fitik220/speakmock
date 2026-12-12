// Where answer recordings live. MVP: local disk; a cloud bucket implements
// the same interface later.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';

export interface AudioStorage {
  /** Stores the file, returns its storage path (relative, used as the key). */
  save(sessionId: string, answerId: string, ext: string, data: Buffer): Promise<string>;
  get(path: string): Promise<Buffer>;
  /** One recording; a missing file is not an error. */
  delete(path: string): Promise<void>;
  /** Every recording of a test. */
  deleteSession(sessionId: string): Promise<void>;
}

const SAFE = /^[A-Za-z0-9_-]{1,100}$/;

export class LocalDiskStorage implements AudioStorage {
  constructor(private readonly root: string) {}

  private resolve(rel: string): string {
    const full = normalize(join(this.root, rel));
    if (!full.startsWith(normalize(this.root) + sep)) throw new Error('bad audio path');
    return full;
  }

  async save(sessionId: string, answerId: string, ext: string, data: Buffer): Promise<string> {
    if (!SAFE.test(sessionId) || !SAFE.test(answerId) || !/^[a-z0-9]{2,5}$/.test(ext)) {
      throw new Error('bad audio name');
    }
    const rel = `${sessionId}/${answerId}.${ext}`;
    const full = this.resolve(rel);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data);
    return rel;
  }

  get(path: string): Promise<Buffer> {
    return readFile(this.resolve(path));
  }

  async delete(path: string): Promise<void> {
    await rm(this.resolve(path), { force: true });
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (!SAFE.test(sessionId)) throw new Error('bad session id');
    await rm(this.resolve(sessionId), { recursive: true, force: true });
  }
}
