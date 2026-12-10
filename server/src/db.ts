// MongoDB connection. Without MONGODB_URI (development) a local mongod is
// started by mongodb-memory-server, with its data kept in server/.data.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { config } from './config.js';

export async function connectDb(): Promise<() => Promise<void>> {
  let uri = config.mongoUri;
  let stopLocal: (() => Promise<unknown>) | null = null;
  if (!uri) {
    if (config.isProduction) throw new Error('MONGODB_URI is required in production.');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const dbPath = fileURLToPath(new URL('../.data/mongo', import.meta.url));
    await mkdir(dbPath, { recursive: true });
    const local = await MongoMemoryServer.create({
      instance: { dbPath, storageEngine: 'wiredTiger', port: 27027 },
    });
    uri = local.getUri('speakmock');
    stopLocal = () => local.stop({ doCleanup: false });
    console.log('[db] MONGODB_URI is empty — using a local MongoDB (server/.data/mongo)');
  }
  // Atlas connection strings usually have no database name; the default would be "test".
  const hasDbName = !!uri.split('?')[0].split('/')[3];
  await mongoose.connect(uri, hasDbName ? {} : { dbName: 'speakmock' });
  console.log('[db] connected');
  return async () => {
    await mongoose.disconnect();
    await stopLocal?.();
  };
}
