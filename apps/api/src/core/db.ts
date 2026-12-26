import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import mongoose from 'mongoose';

export async function connectDb(uri: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
}

const RETRY_MS = 5000;

/** For the server: tries until the database answers, so an outage or a blocked network at startup does not stop the API. */
export async function connectDbWithRetry(uri: string, log: FastifyBaseLogger): Promise<void> {
  for (;;) {
    try {
      await connectDb(uri);
      return log.info('database connected');
    } catch (err) {
      log.error({ reason: err instanceof Error ? err.message : String(err), retryInMs: RETRY_MS }, 'database connection failed, trying again');
      await sleep(RETRY_MS);
    }
  }
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

export interface DbPing {
  ok: boolean;
  latencyMs?: number;
}

/** Round-trip ping used by the health check. Never throws. */
export async function pingDb(timeoutMs = 2000): Promise<DbPing> {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !db) return { ok: false };
  const started = performance.now();
  try {
    await Promise.race([
      db.admin().ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('ping timeout')), timeoutMs).unref()),
    ]);
    return { ok: true, latencyMs: Math.round(performance.now() - started) };
  } catch {
    return { ok: false };
  }
}
