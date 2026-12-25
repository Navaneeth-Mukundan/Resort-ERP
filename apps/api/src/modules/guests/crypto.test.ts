import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseEncryptionKey } from './crypto';

describe('parseEncryptionKey', () => {
  const raw = randomBytes(32);
  it('reads a base64 key and a hex key as the same 32 bytes', () => {
    expect(parseEncryptionKey(raw.toString('base64')).equals(raw)).toBe(true);
    expect(parseEncryptionKey(raw.toString('hex')).equals(raw)).toBe(true);
    expect(parseEncryptionKey(` ${raw.toString('hex').toUpperCase()}\n`).equals(raw)).toBe(true);
  });
  it('rejects keys of the wrong length', () => {
    expect(() => parseEncryptionKey(randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey('short')).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey(randomBytes(48).toString('hex'))).toThrow(/32 bytes/);
  });
});
