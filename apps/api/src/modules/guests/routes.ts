import { Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ID_SIDES,
  MAX_GUEST_TAGS,
  MERGE_FIELDS,
  blacklistSchema,
  createGuestSchema,
  mergeGuestsSchema,
  normalizeIdNumber,
  normalizePhone,
  updateGuestSchema,
} from '@resort/shared';
import type { DuplicateGroup, DuplicateReason, GuestFields, IdSide } from '@resort/shared';
import { hasPermission } from '../../auth/access';
import { AppError, forbidden, invalid, notFound } from '../../core/errors';
import { ok } from '../../core/envelope';
import { parseListQuery } from '../../core/list';
import type { ListConfig } from '../../core/list';
import { requireOrgContext, runAsSystem } from '../../tenancy/context';
import { softDeleteDoc } from '../../tenancy/plugin';
import { diffChanges, writeAudit } from '../audit/service';
import { SIGNATURES } from '../files/upload';
import { newStorageKey } from '../files/local-storage';
import { createIdCrypto } from './crypto';
import { Guest, GuestDocument } from './models';
import type { GuestDoc, GuestDocumentDoc } from './models';
import { REASON_FIELD, matchKeys, maskIdNumber, toGuestRecord } from './service';

type Lean<T> = T & { _id: Types.ObjectId };

const listConfig: ListConfig = {
  sortable: ['lastName', 'firstName', 'createdAt', 'stayCount', 'totalSpend', 'nationality'],
  filterable: { nationality: 'string', vip: 'boolean', blacklisted: 'boolean', tags: 'string', idType: 'string', company: 'string' },
  defaultSort: 'lastName:asc',
};

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A signed ID-image link lives for a minute: long enough to load the image, short enough not to be passed around. */
const VIEW_LINK_SECONDS = 60;

const oid = (id: string): Types.ObjectId => {
  if (!Types.ObjectId.isValid(id) || id.length !== 24) throw notFound('Guest');
  return new Types.ObjectId(id);
};

/** Guest CRM: list, profile, ID documents (encrypted, every view logged), duplicates, merge and blacklist. */
export function guestRoutes(app: FastifyInstance): void {
  if (!app.env.ID_ENCRYPTION_KEY) {
    app.log.warn('ID_ENCRYPTION_KEY is not set: guest ID images are encrypted with a key derived from JWT_SECRET. This is allowed only outside production.');
  }
  const idCrypto = createIdCrypto(app.env);
  type P = { Params: { id: string } };

  const canSeeIds = (request: FastifyRequest): boolean => (request.auth ? hasPermission(request.auth, 'guests.idDocuments.view') : false);

  async function documentsFor(ids: Types.ObjectId[]): Promise<Map<string, Lean<GuestDocumentDoc>[]>> {
    const rows = ids.length ? await GuestDocument.find({ guestId: { $in: ids } }).sort({ createdAt: 1 }).lean<Lean<GuestDocumentDoc>[]>() : [];
    const map = new Map<string, Lean<GuestDocumentDoc>[]>();
    for (const row of rows) map.set(String(row.guestId), [...(map.get(String(row.guestId)) ?? []), row]);
    return map;
  }

  async function records(rows: Lean<GuestDoc>[], request: FastifyRequest) {
    const docs = await documentsFor(rows.map((r) => r._id));
    const see = canSeeIds(request);
    return rows.map((r) => toGuestRecord(r, docs.get(String(r._id)) ?? [], see));
  }

  async function load(id: string) {
    const doc = await Guest.findOne({ _id: oid(id) });
    if (!doc) throw notFound('Guest');
    return doc;
  }

  const snapshot = (doc: Lean<GuestDoc> | GuestDoc): Record<string, unknown> => ({ ...(doc as unknown as { toObject?: () => object }).toObject?.() ?? doc });

  // ------------------------------------------------------------------ list and facets
  app.get('/api/v1/guests', { config: { permission: 'guests.view' } }, async (request) => {
    const query = { ...(request.query as Record<string, unknown>) };
    const q = typeof query.q === 'string' ? query.q.trim() : '';
    delete query.q;
    const repeat = query['filter[repeat]'];
    delete query['filter[repeat]'];
    const parsed = parseListQuery(query, listConfig);
    const and: QueryFilter<GuestDoc>[] = [parsed.filter as QueryFilter<GuestDoc>];
    if (repeat === 'true') and.push({ stayCount: { $gte: 2 } });
    else if (repeat === 'false') and.push({ stayCount: { $lt: 2 } });
    else if (repeat !== undefined && repeat !== '') throw invalid({ 'filter[repeat]': 'Expected true or false' });

    // Every word of the search must match somewhere, so "aisha khan" finds Aisha Khan.
    const see = canSeeIds(request);
    for (const word of q.split(/\s+/).filter(Boolean).slice(0, 5)) {
      const rx = new RegExp(escapeRegex(word), 'i');
      const digits = word.replace(/\D/g, '');
      const fields: QueryFilter<GuestDoc>[] = [{ firstName: rx }, { lastName: rx }, { email: rx }, { company: rx }, { tags: rx }];
      if (see) fields.push({ idNumber: rx });
      if (digits.length >= 3 && digits.length === word.replace(/[\s\-+()]/g, '').length) fields.push({ phone: new RegExp(escapeRegex(digits.replace(/^0+/, '')), 'i') });
      and.push({ $or: fields });
    }
    const where = { $and: and };
    const [rows, total] = await Promise.all([
      Guest.find(where).sort(parsed.sort).skip(parsed.skip).limit(parsed.pageSize).lean<Lean<GuestDoc>[]>(),
      Guest.countDocuments(where),
    ]);
    return ok(await records(rows, request), { page: parsed.page, pageSize: parsed.pageSize, total });
  });

  app.get('/api/v1/guests/tags', { config: { permission: 'guests.view' } }, async () => {
    const tags = (await Guest.distinct('tags')) as string[];
    return ok(tags.sort((a, b) => a.localeCompare(b)));
  });

  // ------------------------------------------------------------------ duplicates
  type Keys = ReturnType<typeof matchKeys>;
  const orClauses = (keys: Keys): QueryFilter<GuestDoc>[] => [
    ...(keys.idNumberKey ? [{ idNumberKey: keys.idNumberKey }] : []),
    ...(keys.phone ? [{ phone: keys.phone }] : []),
    ...(keys.email ? [{ email: keys.email }] : []),
  ];
  const reasonsFor = (keys: Keys, other: GuestDoc): DuplicateReason[] => [
    ...(keys.idNumberKey && other.idNumberKey === keys.idNumberKey ? (['idNumber'] as const) : []),
    ...(keys.phone && other.phone === keys.phone ? (['phone'] as const) : []),
    ...(keys.email && other.email === keys.email ? (['email'] as const) : []),
  ];

  // Candidates for a form that is being filled in (or an existing guest): anyone sharing an ID number, phone or email.
  app.get('/api/v1/guests/duplicate-check', { config: { permission: 'guests.view' } }, async (request) => {
    const q = request.query as { idNumber?: string; phone?: string; email?: string; excludeId?: string };
    const keys = matchKeys({ idNumber: q.idNumber ?? '', phone: normalizePhone(q.phone ?? '') ?? '', email: q.email ?? '' });
    const clauses = orClauses(keys);
    if (clauses.length === 0) return ok([]);
    const exclude = q.excludeId && Types.ObjectId.isValid(q.excludeId) ? [new Types.ObjectId(q.excludeId)] : [];
    const rows = await Guest.find({ $or: clauses, _id: { $nin: exclude } }).limit(10).lean<Lean<GuestDoc>[]>();
    const recs = await records(rows, request);
    return ok(recs.map((guest, i) => ({ guest, reasons: reasonsFor(keys, rows[i]!) })));
  });

  app.get('/api/v1/guests/duplicates', { config: { permission: 'guests.view' } }, async (request) => {
    const rows = await Guest.find({}).select('idNumberKey phone email').limit(5000).lean<Lean<GuestDoc>[]>();
    const groups: { reason: DuplicateReason; value: string; ids: Types.ObjectId[] }[] = [];
    for (const reason of ['idNumber', 'phone', 'email'] as const) {
      const field = REASON_FIELD[reason];
      const byValue = new Map<string, Types.ObjectId[]>();
      for (const r of rows) {
        const v = r[field];
        if (v) byValue.set(v, [...(byValue.get(v) ?? []), r._id]);
      }
      for (const [value, ids] of byValue) if (ids.length > 1) groups.push({ reason, value, ids });
    }
    const wanted = [...new Set(groups.flatMap((g) => g.ids.map(String)))].map((id) => new Types.ObjectId(id));
    const full = wanted.length ? await Guest.find({ _id: { $in: wanted } }).lean<Lean<GuestDoc>[]>() : [];
    const recs = new Map((await records(full, request)).map((r) => [r.id, r]));
    const out: DuplicateGroup[] = groups.slice(0, 100).map((g) => ({
      reason: g.reason,
      value: g.reason === 'idNumber' ? maskIdNumber(g.value) : g.value,
      guests: g.ids.map((id) => recs.get(String(id))!).filter(Boolean),
    }));
    return ok(out);
  });

  app.get<P>('/api/v1/guests/:id/duplicates', { config: { permission: 'guests.view' } }, async (request) => {
    const doc = await load(request.params.id);
    const keys = matchKeys(doc);
    const clauses = orClauses(keys);
    if (clauses.length === 0) return ok([]);
    const rows = await Guest.find({ $or: clauses, _id: { $ne: doc._id } }).limit(10).lean<Lean<GuestDoc>[]>();
    const recs = await records(rows, request);
    return ok(recs.map((guest, i) => ({ guest, reasons: reasonsFor(keys, rows[i]!) })));
  });

  // ------------------------------------------------------------------ CRUD
  app.get<P>('/api/v1/guests/:id', { config: { permission: 'guests.view' } }, async (request) => {
    const doc = await Guest.findOne({ _id: oid(request.params.id) }).lean<Lean<GuestDoc>>();
    if (!doc) throw notFound('Guest');
    return ok((await records([doc], request))[0]);
  });

  app.post('/api/v1/guests', { config: { permission: 'guests.manage' } }, async (request, reply) => {
    const body = createGuestSchema.parse(request.body);
    const doc = await Guest.create({ ...body, idNumberKey: normalizeIdNumber(body.idNumber ?? '') });
    await writeAudit({ action: 'guest.create', entity: 'guest', entityId: String(doc._id) });
    return reply.status(201).send(ok((await records([doc.toObject() as Lean<GuestDoc>], request))[0]));
  });

  app.patch<P>('/api/v1/guests/:id', { config: { permission: 'guests.manage' } }, async (request) => {
    const body = updateGuestSchema.parse(request.body);
    const doc = await load(request.params.id);
    const before = snapshot(doc);
    // A person who cannot see ID numbers cannot overwrite one they were shown masked.
    if (body.idNumber !== undefined && !canSeeIds(request)) delete body.idNumber;
    doc.set({ ...body, ...(body.idNumber !== undefined ? { idNumberKey: normalizeIdNumber(body.idNumber) } : {}) });
    await doc.save();
    await writeAudit({
      action: 'guest.update',
      entity: 'guest',
      entityId: String(doc._id),
      changes: diffChanges(before, snapshot(doc), Object.keys(body).filter((k) => k !== 'idNumber' && k !== 'notes' && k !== 'preferences')),
    });
    return ok((await records([doc.toObject() as Lean<GuestDoc>], request))[0]);
  });

  app.delete<P>('/api/v1/guests/:id', { config: { permission: 'guests.manage' } }, async (request, reply) => {
    const doc = await load(request.params.id);
    await softDeleteDoc(doc);
    await writeAudit({ action: 'guest.delete', entity: 'guest', entityId: String(doc._id) });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ blacklist
  app.post<P>('/api/v1/guests/:id/blacklist', { config: { permission: 'guests.manage' } }, async (request) => {
    const { reason } = blacklistSchema.parse(request.body);
    const doc = await load(request.params.id);
    doc.set({ blacklisted: true, blacklistReason: reason, blacklistedAt: new Date() });
    await doc.save();
    await writeAudit({ action: 'guest.blacklist', entity: 'guest', entityId: String(doc._id), changes: [{ field: 'blacklistReason', from: null, to: reason }] });
    return ok((await records([doc.toObject() as Lean<GuestDoc>], request))[0]);
  });

  app.delete<P>('/api/v1/guests/:id/blacklist', { config: { permission: 'guests.manage' } }, async (request) => {
    const doc = await load(request.params.id);
    const was = doc.blacklistReason;
    doc.set({ blacklisted: false, blacklistReason: '', blacklistedAt: null });
    await doc.save();
    await writeAudit({ action: 'guest.unblacklist', entity: 'guest', entityId: String(doc._id), changes: [{ field: 'blacklistReason', from: was, to: null }] });
    return ok((await records([doc.toObject() as Lean<GuestDoc>], request))[0]);
  });

  // ------------------------------------------------------------------ ID documents (encrypted at rest)
  app.post<P>('/api/v1/guests/:id/documents', { config: { permission: 'guests.manage' } }, async (request, reply) => {
    const guest = await load(request.params.id);
    const maxBytes = Math.floor(app.env.MAX_UPLOAD_MB * 1024 * 1024);
    const part = await request.file({ limits: { fileSize: maxBytes, files: 1 } });
    if (!part) throw invalid({ file: 'Choose a file to upload' });
    const field = part.fields.side;
    const rawSide = field && !Array.isArray(field) && 'value' in field ? String(field.value) : '';
    if (!(ID_SIDES as readonly string[]).includes(rawSide)) throw invalid({ side: 'Choose front or back' });
    const side = rawSide as IdSide;
    const sniff = SIGNATURES[part.mimetype];
    if (!sniff || !(IMAGE_TYPES as readonly string[]).includes(part.mimetype)) throw new AppError('unsupported_media_type', 'That file type is not accepted here');
    const plain = await part.toBuffer();
    if (part.file.truncated) throw new AppError('payload_too_large', 'The upload is too large');
    if (!sniff(plain.subarray(0, 16))) throw new AppError('unsupported_media_type', 'The file content does not match its type');

    const ctx = requireOrgContext();
    const key = newStorageKey(ctx.orgId);
    const blob = idCrypto.encrypt(plain);
    await app.storage.put(key, Readable.from([blob]), { maxBytes: blob.length + 1 });
    // A new scan of the same side replaces the old one.
    const old = await GuestDocument.find({ guestId: guest._id, side });
    for (const o of old) await softDeleteDoc(o);
    const doc = await GuestDocument.create({ guestId: guest._id, side, mimeType: part.mimetype, size: plain.length, storageKey: key });
    await writeAudit({ action: 'guest.id_upload', entity: 'guest', entityId: String(guest._id), changes: [{ field: 'document', from: null, to: `${side}:${String(doc._id)}` }] });
    const guestLean = guest.toObject() as Lean<GuestDoc>;
    return reply.status(201).send(ok((await records([guestLean], request))[0]));
  });

  app.delete<{ Params: { id: string; docId: string } }>('/api/v1/guests/:id/documents/:docId', { config: { permission: 'guests.manage' } }, async (request) => {
    const guest = await load(request.params.id);
    const doc = await GuestDocument.findOne({ _id: oid(request.params.docId), guestId: guest._id });
    if (!doc) throw notFound('Document');
    await softDeleteDoc(doc);
    await writeAudit({ action: 'guest.id_delete', entity: 'guest', entityId: String(guest._id), changes: [{ field: 'document', from: `${doc.side}:${String(doc._id)}`, to: null }] });
    return ok((await records([guest.toObject() as Lean<GuestDoc>], request))[0]);
  });

  // Asking to see an ID image is what gets logged: one audit row per request, naming the person and the document.
  app.get<{ Params: { id: string; docId: string } }>('/api/v1/guests/:id/documents/:docId/url', { config: { permission: 'guests.idDocuments.view' } }, async (request) => {
    const guest = await load(request.params.id);
    const doc = await GuestDocument.findOne({ _id: oid(request.params.docId), guestId: guest._id }).lean<Lean<GuestDocumentDoc>>();
    if (!doc) throw notFound('Document');
    await writeAudit({ action: 'guest.id_view', entity: 'guest', entityId: String(guest._id), changes: [{ field: 'document', from: null, to: `${doc.side}:${String(doc._id)}` }] });
    const expires = Date.now() + VIEW_LINK_SECONDS * 1000;
    const signature = app.tokens.sign('guestdoc', `${doc._id}.${expires}`);
    return ok({
      url: `${app.env.API_URL}/api/v1/guest-documents/${String(doc._id)}/download?expires=${expires}&signature=${signature}`,
      expiresAt: new Date(expires).toISOString(),
      mimeType: doc.mimeType,
    });
  });

  app.get<{ Params: { docId: string }; Querystring: { expires?: string; signature?: string } }>(
    '/api/v1/guest-documents/:docId/download',
    { config: { public: true } },
    async (request, reply) => {
      const { docId } = request.params;
      const { expires, signature } = request.query;
      const expiresAt = Number(expires);
      if (!signature || !Number.isFinite(expiresAt) || expiresAt < Date.now() || !Types.ObjectId.isValid(docId) || !app.tokens.verifySignature('guestdoc', `${docId}.${expires}`, signature)) {
        throw forbidden('This link is invalid or has expired');
      }
      const doc = await runAsSystem(() => GuestDocument.findById(docId).lean<Lean<GuestDocumentDoc>>());
      if (!doc) throw notFound('Document');
      const chunks: Buffer[] = [];
      for await (const chunk of (await app.storage.read(doc.storageKey)) as AsyncIterable<Buffer>) chunks.push(chunk);
      const plain = idCrypto.decrypt(Buffer.concat(chunks));
      return reply
        .header('content-type', doc.mimeType)
        .header('content-length', plain.length)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'private, no-store')
        .send(plain);
    },
  );

  // ------------------------------------------------------------------ merge
  app.post('/api/v1/guests/merge', { config: { permission: 'guests.manage' } }, async (request) => {
    const body = mergeGuestsSchema.parse(request.body);
    if (body.duplicateIds.includes(body.primaryId)) throw invalid({ duplicateIds: 'The guest to keep cannot also be merged away' });
    const ids = [body.primaryId, ...new Set(body.duplicateIds)];
    const found = await Guest.find({ _id: { $in: ids.map((i) => new Types.ObjectId(i)) } });
    if (found.length !== ids.length) throw notFound('Guest');
    const byId = new Map(found.map((g) => [String(g._id), g]));
    const primary = byId.get(body.primaryId)!;
    const dups = body.duplicateIds.map((i) => byId.get(i)!);
    const all = [primary, ...dups];
    const before = snapshot(primary);

    const set: Record<string, unknown> = {};
    for (const f of MERGE_FIELDS) {
      const chosen = body.choices[f];
      if (chosen !== undefined && !byId.has(chosen)) throw invalid({ [`choices.${f}`]: 'Choose one of the guests being merged' });
      const pick = chosen ? byId.get(chosen)! : all.find((g) => g.get(f) !== '' && g.get(f) !== undefined) ?? primary;
      set[f] = pick.get(f) ?? '';
    }
    set.idNumberKey = normalizeIdNumber(String(set.idNumber ?? ''));
    set.tags = [...new Set(all.flatMap((g) => g.tags))].slice(0, MAX_GUEST_TAGS);
    set.vip = all.some((g) => g.vip);
    set.marketingConsent = all.some((g) => g.marketingConsent);
    const joined = (field: 'notes' | 'preferences', max: number) => [...new Set(all.map((g) => g[field].trim()).filter(Boolean))].join('\n\n').slice(0, max);
    set.notes = joined('notes', 2000);
    set.preferences = joined('preferences', 1000);
    const flagged = all.find((g) => g.blacklisted);
    set.blacklisted = Boolean(flagged);
    set.blacklistReason = flagged?.blacklistReason ?? '';
    set.blacklistedAt = flagged?.blacklistedAt ?? null;
    set.stayCount = all.reduce((n, g) => n + g.stayCount, 0);
    set.totalSpend = all.reduce((n, g) => n + g.totalSpend, 0);
    primary.set(set);
    await primary.save();

    // ID images: one per side, taken from the guest whose ID number was kept, else the first guest that has one.
    const docs = await GuestDocument.find({ guestId: { $in: all.map((g) => g._id) } }).sort({ createdAt: -1 });
    const preferred = String(body.choices.idNumber ?? primary._id);
    for (const side of ID_SIDES) {
      const ofSide = docs.filter((d) => d.side === side);
      const keep = ofSide.find((d) => String(d.guestId) === preferred) ?? ofSide.find((d) => String(d.guestId) === String(primary._id)) ?? ofSide[0];
      for (const d of ofSide) {
        if (d === keep) {
          if (String(d.guestId) !== String(primary._id)) await GuestDocument.updateOne({ _id: d._id }, { $set: { guestId: primary._id } });
        } else {
          await softDeleteDoc(d);
        }
      }
    }
    for (const d of dups) {
      d.set({ mergedIntoId: primary._id });
      await d.save();
      await softDeleteDoc(d);
      await writeAudit({ action: 'guest.merged_away', entity: 'guest', entityId: String(d._id), changes: [{ field: 'mergedInto', from: null, to: String(primary._id) }] });
    }
    await writeAudit({
      action: 'guest.merge',
      entity: 'guest',
      entityId: String(primary._id),
      changes: [...diffChanges(before, snapshot(primary), [...MERGE_FIELDS, 'tags', 'vip', 'blacklisted', 'stayCount', 'totalSpend'].filter((f) => f !== 'idNumber')), { field: 'merged', from: dups.map((d) => String(d._id)), to: null }],
    });
    const fresh = await Guest.findOne({ _id: primary._id }).lean<Lean<GuestDoc>>();
    return ok((await records([fresh!], request))[0]);
  });
}

export type { GuestFields };
