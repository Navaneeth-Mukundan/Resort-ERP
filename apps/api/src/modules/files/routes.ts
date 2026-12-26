import { Types } from 'mongoose';
import type { FastifyInstance } from 'fastify';
import { MAX_PAGE_SIZE } from '@resort/shared';
import type { SignedFileUrl } from '@resort/shared';
import { forbidden, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { runAsSystem } from '../../tenancy/context';
import { FileDoc, toFileRecord } from './model';
import { signFileUrl } from './signing';
import { receiveUpload } from './upload';

const fileListConfig: ListConfig = {
  sortable: ['createdAt', 'name', 'size'],
  filterable: { mimeType: 'string', propertyId: 'objectId', createdAt: 'date' },
  searchable: ['name'],
  defaultSort: 'createdAt:desc',
};

export function fileRoutes(app: FastifyInstance): void {
  app.post('/api/v1/files', { config: { permission: 'files.upload' } }, async (request, reply) => {
    const doc = await receiveUpload(app, request);
    return reply.status(201).send(ok(toFileRecord(doc)));
  });

  app.get('/api/v1/files', { config: { permission: 'files.view' } }, async (request) => {
    const parsed = parseListQuery(request.query as Record<string, unknown>, fileListConfig);
    const where = { $and: [parsed.filter, { restricted: { $ne: true } }] };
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
    const doc = await FileDoc.findOne({ _id: id, restricted: { $ne: true } }).lean();
    if (!doc) throw notFound('File');
    const body: SignedFileUrl = signFileUrl(app, id);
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
