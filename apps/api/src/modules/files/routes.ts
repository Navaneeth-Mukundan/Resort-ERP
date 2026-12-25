import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { MAX_PAGE_SIZE } from '@resort/shared';
import type { SignedFileUrl } from '@resort/shared';
import { AppError, forbidden, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { writeAudit } from '../audit/service';
import { FileDoc, toFileRecord } from './model';
import { UploadTooLargeError, newStorageKey } from './local-storage';

/** Allowed uploads and the leading bytes that prove the content matches the claimed type. */
const SIGNATURES: Record<string, (head: Buffer) => boolean> = {
  'application/pdf': (h) => h.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/jpeg': (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff,
  'image/png': (h) => h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (h) => h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP',
};

const fileListConfig: ListConfig = {
  sortable: ['createdAt', 'name', 'size'],
  filterable: { mimeType: 'string', propertyId: 'objectId', createdAt: 'date' },
  searchable: ['name'],
  defaultSort: 'createdAt:desc',
};

const safeName = (name: string): string =>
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

export function fileRoutes(app: FastifyInstance): void {
  const maxBytes = Math.floor(app.env.MAX_UPLOAD_MB * 1024 * 1024);

  app.post('/api/v1/files', { config: { permission: 'files.upload' } }, async (request, reply) => {
    const ctx = requireOrgContext();
    const part = await request.file({ limits: { fileSize: maxBytes, files: 1 } });
    if (!part) throw invalid({ file: 'Choose a file to upload' });

    const mimeType = part.mimetype;
    const sniff = SIGNATURES[mimeType];
    if (!sniff) throw new AppError('unsupported_media_type', 'Only PDF, JPG, PNG and WebP files are accepted');

    const propertyField = part.fields.propertyId;
    const rawProperty = propertyField && !Array.isArray(propertyField) && 'value' in propertyField ? String(propertyField.value) : '';
    let propertyId: Types.ObjectId | null = null;
    if (rawProperty) {
      if (!Types.ObjectId.isValid(rawProperty) || rawProperty.length !== 24) throw invalid({ propertyId: 'Invalid property' });
      if (ctx.allowedPropertyIds && !ctx.allowedPropertyIds.includes(rawProperty)) throw forbidden();
      propertyId = new Types.ObjectId(rawProperty);
    } else if (ctx.allowedPropertyIds) {
      // A property-limited caller may not create org-wide files.
      throw invalid({ propertyId: 'Choose a property' });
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
    });
    await writeAudit({ action: 'file.upload', entity: 'file', entityId: String(doc._id), propertyId: propertyId ? String(propertyId) : null });
    return reply.status(201).send(ok(toFileRecord(doc)));
  });

  app.get('/api/v1/files', { config: { permission: 'files.view' } }, async (request) => {
    const parsed = parseListQuery(request.query as Record<string, unknown>, fileListConfig);
    const where = { $and: [parsed.filter] };
    const [rows, total] = await Promise.all([
      FileDoc.find(where).sort(parsed.sort).skip(parsed.skip).limit(Math.min(parsed.pageSize, MAX_PAGE_SIZE)).lean(),
      FileDoc.countDocuments(where),
    ]);
    return ok(rows.map(toFileRecord), { page: parsed.page, pageSize: parsed.pageSize, total });
  });

  // Issues a short-lived signed link. Other organizations' ids look exactly like missing ones.
  app.get<{ Params: { id: string } }>('/api/v1/files/:id/url', { config: { permission: 'files.view' } }, async (request) => {
    const { id } = request.params;
    if (!Types.ObjectId.isValid(id)) throw notFound('File');
    const doc = await FileDoc.findById(id).lean();
    if (!doc) throw notFound('File');
    const expires = Date.now() + app.env.FILE_URL_TTL_SECONDS * 1000;
    const signature = app.tokens.sign('file', `${id}.${expires}`);
    const url = `${app.env.API_URL}/api/v1/files/${id}/download?expires=${expires}&signature=${signature}`;
    const body: SignedFileUrl = { url, expiresAt: new Date(expires).toISOString() };
    return ok(body);
  });

  // The signature is the credential here, so the route is public.
  app.get<{ Params: { id: string }; Querystring: { expires?: string; signature?: string } }>(
    '/api/v1/files/:id/download',
    { config: { public: true } },
    async (request, reply) => {
      const { id } = request.params;
      const { expires, signature } = request.query;
      const expiresAt = Number(expires);
      if (
        !signature ||
        !Number.isFinite(expiresAt) ||
        expiresAt < Date.now() ||
        !app.tokens.verifySignature('file', `${id}.${expires}`, signature) ||
        !Types.ObjectId.isValid(id)
      ) {
        throw forbidden('This link is invalid or has expired');
      }
      const doc = await runAsSystem(() => FileDoc.findById(id).lean());
      if (!doc) throw notFound('File');
      const stream = await app.storage.read(doc.storageKey);
      return reply
        .header('content-type', doc.mimeType)
        .header('content-length', doc.size)
        .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, no-store')
        .send(stream);
    },
  );
}
