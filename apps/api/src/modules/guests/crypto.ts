import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Env } from '../../core/env';

const ALGORITHM = 'aes-256-gcm';

/** Layout of an encrypted blob: 12-byte nonce, 16-byte auth tag, then the ciphertext. */
export interface IdCrypto {
  encrypt(plain: Buffer): Buffer;
  /** Throws if the blob was changed or the key is wrong. */
  decrypt(blob: Buffer): Buffer;
}

/** 32 bytes written as base64 (`openssl rand -base64 32`) or as 64 hex characters (`openssl rand -hex 32`). */
export function parseEncryptionKey(value: string): Buffer {
  const text = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  if (key.length !== 32) throw new Error('ID_ENCRYPTION_KEY must be 32 bytes, written as base64 or as 64 hex characters');
  return key;
}

function keyFrom(env: Env): Buffer {
  if (env.ID_ENCRYPTION_KEY) return parseEncryptionKey(env.ID_ENCRYPTION_KEY);
  if (!env.JWT_SECRET) throw new Error('JWT_SECRET is required');
  return Buffer.from(hkdfSync('sha256', env.JWT_SECRET, 'resort-os', 'guest-id-documents', 32));
}

/** AES-256-GCM for the ID images of guests and the documents of staff: stored files are unreadable without the key and tamper-evident. */
export function createIdCrypto(env: Env): IdCrypto {
  const key = keyFrom(env);
  return {
    encrypt(plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      const body = Buffer.concat([cipher.update(plain), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    decrypt(blob) {
      const decipher = createDecipheriv(ALGORITHM, key, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(12, 28));
      return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
    },
  };
}
