import { Readable } from 'node:stream';
import type { Multipart } from '@fastify/multipart';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError, invalid } from '../../core/errors';
import { requireOrgContext } from '../../tenancy/context';
import type { IdCrypto } from '../guests/crypto';
import { newStorageKey } from './local-storage';
import { SIGNATURES, safeName } from './upload';

const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/** A signed link to an identity document lives for a minute: long enough to load it, short enough not to be passed around. */
const VIEW_LINK_SECONDS = 60;

/** Receives one image or PDF of an identity document and stores it encrypted. `check` looks at the other form fields first. */
export async function receiveEncrypted(app: FastifyInstance, request: FastifyRequest, crypto: IdCrypto, check?: (fields: Record<string, Multipart | Multipart[] | undefined>) => void) {
  const maxBytes = Math.floor(app.env.MAX_UPLOAD_MB * 1024 * 1024);
  const part = await request.file({ limits: { fileSize: maxBytes, files: 1 } });
  if (!part) throw invalid({ file: 'Choose a file to upload' });
  check?.(part.fields);
  const sniff = SIGNATURES[part.mimetype];
  if (!sniff || !TYPES.includes(part.mimetype)) throw new AppError('unsupported_media_type', 'That file type is not accepted here');
  const plain = await part.toBuffer();
  if (part.file.truncated) throw new AppError('payload_too_large', 'The upload is too large');
  if (!sniff(plain.subarray(0, 16))) throw new AppError('unsupported_media_type', 'The file content does not match its type');
  const storageKey = newStorageKey(requireOrgContext().orgId);
  const blob = crypto.encrypt(plain);
  await app.storage.put(storageKey, Readable.from([blob]), { maxBytes: blob.length + 1 });
  return { storageKey, mimeType: part.mimetype, size: plain.length, name: safeName(part.filename) };
}

/** The short-lived link to a document. `purpose` keeps links of one kind from opening another. */
export function signViewLink(app: FastifyInstance, purpose: string, id: string, path: string, mimeType: string) {
  const expires = Date.now() + VIEW_LINK_SECONDS * 1000;
  return { url: `${app.env.API_URL}${path}?expires=${expires}&signature=${app.tokens.sign(purpose, `${id}.${expires}`)}`, expiresAt: new Date(expires).toISOString(), mimeType };
}
export function isViewLink(app: FastifyInstance, purpose: string, id: string, { expires, signature }: { expires?: string; signature?: string }): boolean {
  const at = Number(expires);
  return Boolean(signature) && Number.isFinite(at) && at >= Date.now() && app.tokens.verifySignature(purpose, `${id}.${expires}`, signature!);
}

export async function sendDecrypted(app: FastifyInstance, reply: FastifyReply, crypto: IdCrypto, file: { storageKey: string; mimeType: string }) {
  const chunks: Buffer[] = [];
  for await (const chunk of (await app.storage.read(file.storageKey)) as AsyncIterable<Buffer>) chunks.push(chunk);
  const plain = crypto.decrypt(Buffer.concat(chunks));
  return reply.header('content-type', file.mimeType).header('content-length', plain.length).header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store').send(plain);
}
