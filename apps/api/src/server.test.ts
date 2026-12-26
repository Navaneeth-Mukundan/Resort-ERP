import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterEach, expect, it, vi } from 'vitest';
import { TEST_SECRET } from './test/helpers';

/** Runs the real server.ts as its own process: what kills a process cannot be tested inside the test runner. */
let child: ChildProcess | undefined;
let mongo: MongoMemoryServer | undefined;

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
  await mongo?.stop();
});

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

// On SIGUSR2 the server gets a promise nobody handles and an error thrown from a timer.
const FAULTS = `data:text/javascript,${encodeURIComponent(`process.on('SIGUSR2', () => {
  Promise.reject(new Error('stray rejection'));
  setTimeout(() => { throw new Error('stray exception'); });
});`)}`;

it('stays up without a database, connects when it appears, survives stray errors and still stops on SIGTERM', async () => {
  const [port, dbPort] = [await freePort(), await freePort()];
  let log = '';
  child = spawn(process.execPath, ['--import', 'tsx', '--import', FAULTS, 'src/server.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, NODE_ENV: 'development', API_HOST: '127.0.0.1', API_PORT: String(port), JWT_SECRET: TEST_SECRET, MONGODB_URI: `mongodb://127.0.0.1:${dbPort}/server-test` },
  });
  child.stdout!.on('data', (c: Buffer) => (log += c.toString()));
  child.stderr!.on('data', (c: Buffer) => (log += c.toString()));
  const health = () => fetch(`http://127.0.0.1:${port}/api/v1/health`).then((r) => r.status, () => 0);
  const alive = () => expect(child!.exitCode, log).toBeNull();

  await vi.waitFor(() => expect(log).toContain('ECONNREFUSED'), { timeout: 20_000, interval: 100 });
  await new Promise((r) => setTimeout(r, 500));
  alive();
  expect(await health()).toBe(503);
  const signIn = await fetch(`http://127.0.0.1:${port}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@example.test', password: 'x' }) });
  expect(signIn.status).toBe(503);

  mongo = await MongoMemoryServer.create({ instance: { port: dbPort } });
  await vi.waitFor(async () => expect(await health()).toBe(200), { timeout: 20_000, interval: 200 });

  child.kill('SIGUSR2');
  await vi.waitFor(() => {
    expect(log).toContain('stray rejection');
    expect(log).toContain('stray exception');
  }, { timeout: 5_000 });
  await new Promise((r) => setTimeout(r, 500));
  alive();
  expect(await health()).toBe(200);

  child.kill('SIGTERM');
  const [code] = (await once(child, 'exit')) as [number | null];
  expect(code).toBe(0);
}, 60_000);
