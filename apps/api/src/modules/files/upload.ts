import { Types } from 'mongoose';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AppError, forbidden, invalid } from '../../core/errors';
import { requireOrgContext } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { FileDoc } from './model';
import { UploadTooLargeError, newStorageKey } from './local-storage';

/** Allowed uploads and the leading bytes that prove the content matches the claimed type. */
export const SIGNATURES: Record<string, (head: Buffer) => boolean> = {
  'application/pdf': (h) => h.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff,
  'image/png': (h) => h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (h) => h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP',
};

export const safeName = (name: string): string =>
  [...name]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/"'.includes(ch) ? '_' : ch))
    .join('')
    .replace(/^\.+/, '')
    .slice(0, 200) || 'file';

async function readHead(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    length += chunk.length;
    if (length >= 16) break;
  }
  (stream as { destroy?: () => void }).destroy?.();
  return Buffer.concat(chunks).subarray(0, 16);
}

export interface UploadOptions {
  /** Restrict to some of the allowed types (e.g. images only for avatars). */
  mimeTypes?: readonly string[];
  /** Skip the property field and store the file org-wide (the caller has decided this is allowed). */
  orgWide?: boolean;
  /** Store against this property (already authorised by the route), instead of reading a form field. */
  propertyId?: string;
  auditAction?: string;
  /** Keep it out of the general file routes: whoever may see the record it belongs to gets the link there. */
  restricted?: boolean;
}

/**
 * Receives one multipart file: checks type (and that the bytes match it), size and property access,
 * stores it, records it and writes an audit row. Shared by file uploads and profile photos.
 */
export async function receiveUpload(app: FastifyInstance, request: FastifyRequest, options: UploadOptions = {}) {
  const ctx = requireOrgContext();
  const maxBytes = Math.floor(app.env.MAX_UPLOAD_MB * 1024 * 1024);
  const part = await request.file({ limits: { fileSize: maxBytes, files: 1 } });
  if (!part) throw invalid({ file: 'Choose a file to upload' });

  const mimeType = part.mimetype;
  const sniff = SIGNATURES[mimeType];
  if (!sniff || (options.mimeTypes && !options.mimeTypes.includes(mimeType))) {
    throw new AppError('unsupported_media_type', 'That file type is not accepted here');
  }

  let propertyId: Types.ObjectId | null = null;
  if (options.propertyId) {
    propertyId = new Types.ObjectId(options.propertyId);
  } else if (!options.orgWide) {
    const field = part.fields.propertyId;
    const raw = field && !Array.isArray(field) && 'value' in field ? String(field.value) : '';
    if (raw) {
      if (!Types.ObjectId.isValid(raw) || raw.length !== 24) throw invalid({ propertyId: 'Invalid property' });
      if (ctx.allowedPropertyIds && !ctx.allowedPropertyIds.includes(raw)) throw forbidden();
      propertyId = new Types.ObjectId(raw);
    } else if (ctx.allowedPropertyIds) {
      // A property-limited caller may not create org-wide files.
      throw invalid({ propertyId: 'Choose a property' });
    }
  }

  const key = newStorageKey(ctx.orgId);
  let stored;
  try {
    stored = await app.storage.put(key, part.file, { maxBytes });
  } catch (error) {
    if (error instanceof UploadTooLargeError) throw new AppError('payload_too_large', 'The upload is too large');
    throw error;
  }
  if (part.file.truncated) {
    await app.storage.delete(key);
    throw new AppError('payload_too_large', 'The upload is too large');
  }
  const head = await readHead(await app.storage.read(key));
  if (!sniff(head)) {
    await app.storage.delete(key);
    throw new AppError('unsupported_media_type', 'The file content does not match its type');
  }

  const doc = await FileDoc.create({
    name: safeName(part.filename),
    mimeType,
    size: stored.size,
    sha256: stored.sha256,
    storageKey: key,
    propertyId,
    ...(options.restricted ? { restricted: true } : {}),
  });
  await writeAudit({
    action: options.auditAction ?? 'file.upload',
    entity: 'file',
    entityId: String(doc._id),
    propertyId: propertyId ? String(propertyId) : null,
  });
  return doc;
}
