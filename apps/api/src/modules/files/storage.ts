import type { Readable } from 'node:stream';

export interface PutResult {
  size: number;
  sha256: string;
}

/**
 * Where file bytes live. The app only ever talks to this interface, so the local disk adapter can be
 * swapped for S3 (signed GET/PUT URLs) without touching routes.
 */
export interface FileStorage {
  put(key: string, body: Readable, options: { maxBytes: number }): Promise<PutResult>;
  read(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}
