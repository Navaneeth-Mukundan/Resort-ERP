import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalDiskStorage, UploadTooLargeError, newStorageKey } from './local-storage';

let root: string;
let storage: LocalDiskStorage;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'resort-storage-'));
  storage = new LocalDiskStorage(root);
});
afterAll(() => rm(root, { recursive: true, force: true }));

const read = async (key: string) => {
  const chunks: Buffer[] = [];
  for await (const c of await storage.read(key)) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString();
};

describe('LocalDiskStorage', () => {
  it('stores, reads, checks and deletes', async () => {
    const key = newStorageKey('64b000000000000000000001');
    const result = await storage.put(key, Readable.from(['hello ', 'world']), { maxBytes: 100 });
    expect(result.size).toBe(11);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await read(key)).toBe('hello world');
    expect(await storage.exists(key)).toBe(true);
    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
  });

  it('aborts and cleans up when the limit is exceeded', async () => {
    const key = newStorageKey('64b000000000000000000001');
    await expect(storage.put(key, Readable.from([Buffer.alloc(50), Buffer.alloc(60)]), { maxBytes: 100 })).rejects.toBeInstanceOf(
      UploadTooLargeError,
    );
    expect(await storage.exists(key)).toBe(false);
  });

  it('refuses keys that escape the root', async () => {
    await expect(storage.put('../escape', Readable.from(['x']), { maxBytes: 10 })).rejects.toThrow(/Invalid storage key/);
    await expect(storage.read('../../etc/passwd')).rejects.toThrow(/Invalid storage key/);
  });

  it('never builds keys from client input', () => {
    expect(newStorageKey('abc', new Date('2026-03-05T00:00:00Z'))).toMatch(/^abc\/2026-03\/[0-9a-f-]{36}$/);
  });
});
