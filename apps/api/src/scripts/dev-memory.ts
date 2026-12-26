import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * `pnpm dev:memory`: the API and the web app on a throwaway, freshly seeded MongoDB. Everything is gone when it stops.
 * Variables set here win over .env, so MONGODB_URI from .env is never used. The apps are started without turbo, because
 * turbo drops variables it does not know and the API would then fall back to the .env database.
 */
const root = path.resolve(import.meta.dirname, '../../../..');
const uploads = await mkdtemp(path.join(tmpdir(), 'resort-dev-uploads-'));
const mongo = await MongoMemoryServer.create();
const env: NodeJS.ProcessEnv = {
  ...process.env,
  MONGODB_URI: mongo.getUri('resort-dev'),
  JWT_SECRET: randomBytes(32).toString('hex'),
  UPLOAD_DIR: uploads,
  SEED_OWNER_PASSWORD: process.env.SEED_OWNER_PASSWORD || 'demo-resort-2026',
};

let child: ChildProcess | undefined;
let stopping = false;
// Ctrl+C already reaches the children through the terminal; a plain kill does not, so pass it on.
process.on('SIGINT', () => (stopping = true));
process.on('SIGTERM', () => {
  stopping = true;
  child?.kill('SIGTERM');
});

async function run(args: string[]): Promise<number> {
  child = spawn('pnpm', args, { cwd: root, env, stdio: 'inherit' });
  const [code] = (await once(child, 'exit')) as [number | null];
  return code ?? 1;
}

let code: number;
try {
  code = await run(['--filter', '@resort/api', 'seed']);
  if (code === 0 && !stopping) code = await run(['--parallel', '--filter', './apps/*', 'run', 'dev']);
} finally {
  await mongo.stop();
  await rm(uploads, { recursive: true, force: true });
}
process.exit(stopping ? 0 : code);
